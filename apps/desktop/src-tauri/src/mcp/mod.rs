//! Plainva as a read-only MCP server (plan KI-Harness §17.3, P1b; ADR 0022).
//!
//! Other AI tools on this computer — Claude Code, Claude Desktop, editors —
//! start the small helper `plainva-mcp` as a stdio server; the helper connects
//! to this app through a named pipe (Windows) or a Unix socket in a private
//! folder (macOS, Linux). No network port is ever opened. Everything is off
//! until the user switches it on for this device.
//!
//! A client is admitted in two steps: the first contact asks the user in the
//! main window (which client, which program started it, which folders), and
//! the helper then keeps a secret for the next time. Folders are granted per
//! client and vault, deny by default, and every path in a request and in an
//! answer is checked here against them (`paths.rs`). The tools themselves run
//! in the main window, through the same gate as the assistant's tools; this
//! side only forwards, checks and keeps the audit.

pub mod hello;
pub mod paths;
pub mod store;
#[cfg(unix)]
pub mod socket_dir;
mod handler;
mod listener;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rmcp::ServiceExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{broadcast, oneshot, watch};

use hello::{Hello, HelloReply, HELLO_MAX_BYTES, HELLO_VERSION};
use store::{ClientRecord, Store};

/// How long the user has to answer a pairing request.
const PAIR_TIMEOUT: Duration = if cfg!(test) { Duration::from_millis(300) } else { Duration::from_secs(120) };
/// How long one tool call may take in the main window.
const CALL_TIMEOUT: Duration = if cfg!(test) { Duration::from_secs(2) } else { Duration::from_secs(30) };
/// How long a plan may take once its client came back for it: the user may still be answering in Plainva.
const PLAN_TIMEOUT: Duration = if cfg!(test) { Duration::from_secs(2) } else { Duration::from_secs(120) };
/// A client the user turned away is not asked about again for this long.
const DENIED_QUIET: Duration = Duration::from_secs(600);

/// A tool as the web view registers it (the core manifests with surface "mcp").
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: serde_json::Value,
    /// Arguments that name a vault path: checked against the client's folders before the call.
    #[serde(default)]
    pub path_args: Vec<String>,
    /// How the tool is served: to whom, and in how many steps.
    #[serde(default)]
    pub kind: ToolKind,
    /// A plan that takes something away (a deletion): announced to the client as destructive.
    #[serde(default)]
    pub destructive: bool,
}

/// How a tool is served (plan KI-Harness §17.3, stage 2).
///
/// - `Read`: answered at once, for every paired client.
/// - `Propose`: a suggestion on a note or a draft — it changes nothing in the
///   vault and is answered at once, but only for a client the user allowed to
///   propose changes in this vault.
/// - `Plan`: a rename, a move, a deletion. The first call lays the plan before
///   the user in the main window and answers that input is required; nothing
///   is carried out before the client comes back with that request state AND
///   the user said yes in Plainva. What the client itself puts into its
///   answer approves nothing.
#[derive(Deserialize, Serialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum ToolKind {
    #[default]
    Read,
    Propose,
    Plan,
}

/// A prompt as the web view registers it (the core skills of plan P1.5), in the app's language.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PromptSpec {
    pub name: String,
    pub title: String,
    pub description: String,
    /// The message; `{{name}}` of the argument is replaced by its value.
    pub text: String,
    /// The one argument the prompt takes, if any; it is required.
    #[serde(default)]
    pub argument: Option<PromptArgumentSpec>,
}

#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PromptArgumentSpec {
    pub name: String,
    pub description: String,
}

/// The longest argument a prompt takes in: a project's name, not a document.
const PROMPT_ARGUMENT_MAX: usize = 200;

impl PromptSpec {
    /// The message with its argument filled in; an error names what is missing.
    pub fn render(&self, arguments: Option<&serde_json::Map<String, serde_json::Value>>) -> Result<String, String> {
        let Some(argument) = &self.argument else {
            return Ok(self.text.clone());
        };
        let value = arguments
            .and_then(|args| args.get(&argument.name))
            .and_then(|value| value.as_str())
            .map(|raw| raw.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>())
            .map(|clean| clean.trim().chars().take(PROMPT_ARGUMENT_MAX).collect::<String>())
            .filter(|clean| !clean.is_empty())
            .ok_or_else(|| format!("The prompt {} needs the argument {}.", self.name, argument.name))?;
        Ok(self.text.replace(&format!("{{{{{}}}}}", argument.name), &value))
    }
}

#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct VaultBinding {
    /// The web view's stable handle of the open vault (`aiVaultKey`).
    pub key: String,
    pub name: String,
    /// The vault's folder on disk: paths are resolved against it (symlinks, junctions).
    pub root: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CallAnswer {
    pub content: String,
    pub is_error: bool,
    /// Every vault path the answer names: checked against the client's folders.
    pub paths: Vec<String>,
    /// A plan the user is being asked about in the main window (stage 2): the
    /// call did nothing yet, and the client is told that input is required.
    #[serde(default)]
    pub pending: Option<PendingPlan>,
    /// The user — or the client's own user — said no to a plan.
    #[serde(default)]
    pub declined: bool,
}

/// A plan that waits for the user's answer in the main window.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PendingPlan {
    /// What the client brings back with its next call. Opaque to it, and a
    /// handle only: what it stands for is kept in the main window.
    pub handle: String,
    /// One sentence for the client's own user: what waits in Plainva.
    pub message: String,
}

/// What a call brings beside its arguments (stage 2).
#[derive(Default, Clone)]
pub(crate) struct CallExtra {
    /// The client may propose changes in this vault — checked here, at this call.
    pub writes: bool,
    /// The request state of a plan the client comes back with.
    pub handle: Option<String>,
    /// What the client's own user answered to the note that input is required: `accept`, `decline` or `cancel`.
    pub answer: Option<String>,
}

struct PairAnswer {
    allow: bool,
    folders: Vec<String>,
    /// The client may propose changes in this vault; off unless the user ticked it.
    writes: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct PairRequest {
    request_id: String,
    client: String,
    version: String,
    program: String,
    /// Paired before: this asks only for folders of the vault open now.
    known: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CallRequest {
    request_id: String,
    client_id: String,
    client: String,
    /// The vault the connection was admitted for: the main window runs the call only while that vault is open.
    vault_key: String,
    tool: String,
    args: serde_json::Value,
    folders: Vec<String>,
    /// The client may propose changes in this vault (checked natively at this call).
    writes: bool,
    /// The request state of a plan the client comes back with.
    #[serde(skip_serializing_if = "Option::is_none")]
    handle: Option<String>,
    /// What the client's own user answered: `accept`, `decline` or `cancel`.
    #[serde(skip_serializing_if = "Option::is_none")]
    answer: Option<String>,
}

/// What the main window may ask about one call it runs: the vault that call's connection was admitted for and the
/// client's folders at the call.
#[derive(Clone)]
struct Judging {
    root: std::path::PathBuf,
    folders: Vec<String>,
}

#[derive(Default)]
struct Inner {
    enabled: bool,
    listener: Option<tauri::async_runtime::JoinHandle<()>>,
    vault: Option<VaultBinding>,
    tools: Vec<ToolSpec>,
    prompts: Vec<PromptSpec>,
    calls: HashMap<String, oneshot::Sender<CallAnswer>>,
    /// For each call the main window is running: where and for which folders the paths of its answer are judged
    /// (`mcp_judge_paths`). Kept and dropped together with `calls` — never longer than the call waits.
    judging: HashMap<String, Judging>,
    pairing: Option<(String, oneshot::Sender<PairAnswer>)>,
    denied: HashMap<String, Instant>,
    next_id: u64,
    /// Raised when the server stops or the vault changes: the connections of before end (ADR 0022).
    generation: u64,
    /// The encrypted workspace of the vault is not open on this device: nothing of it is answered, on any connection
    /// (`set_locked`).
    locked: Option<Closed>,
    /// Raised each time the workspace locks: a call that was running then answers nothing.
    lock_epoch: u64,
    /// Counts the listeners started: one that ends clears only what is its own.
    listener_run: u64,
    /// The run of the listener that holds the endpoint now; `None` while one waits for it, after it stopped and while
    /// the server is off — what `mcp_status` calls running.
    bound: Option<u64>,
}

pub struct McpState {
    inner: Mutex<Inner>,
    /// Where the pairing store lives when it is not the app's data folder (tests).
    store_dir: Mutex<Option<std::path::PathBuf>>,
    /// What changed in what clients see, for the connections that are open (plan P9-5).
    changes: broadcast::Sender<ListChange>,
    /// The generation now, for the connections that are open: a new one ends those of the old (`Inner::generation`).
    generations: watch::Sender<u64>,
    /// The endpoint, held by one listener at a time: the next one takes it once the one before is gone.
    endpoint: Arc<tokio::sync::Mutex<()>>,
    /// How long a pairing question waits when it is not `PAIR_TIMEOUT` (tests).
    pair_timeout: Mutex<Option<Duration>>,
    /// Held while the pairing store is read and written back as one step (`edit_store`).
    store_edits: Mutex<()>,
}

impl Default for McpState {
    fn default() -> Self {
        Self {
            inner: Mutex::default(),
            store_dir: Mutex::default(),
            changes: broadcast::channel(32).0,
            generations: watch::channel(0).0,
            endpoint: Arc::default(),
            pair_timeout: Mutex::default(),
            store_edits: Mutex::default(),
        }
    }
}

/// What changed in what a client sees (plan P9-5): its list of tools, its
/// list of prompts — for one client, whose grant changed, or for every one,
/// when the app's own lists did.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ListChange {
    pub tools: bool,
    pub prompts: bool,
    /// The client whose grant changed; `None`: every client.
    pub client: Option<String>,
}

impl ListChange {
    /// The tools of one client: its folders, its grant to propose changes, its access.
    pub(crate) fn tools_of(client_id: &str) -> Self {
        Self { tools: true, prompts: false, client: Some(client_id.to_string()) }
    }

    /// Whatever may have changed, for everyone: what a connection that fell behind is told.
    pub(crate) fn everything() -> Self {
        Self { tools: true, prompts: true, client: None }
    }

    /// Whether it is news for this client.
    pub(crate) fn concerns(&self, client_id: &str) -> bool {
        self.client.as_deref().is_none_or(|client| client == client_id)
    }
}

/// What a connection of an earlier vault or setting is told: it answers nothing any more (ADR 0022).
pub(crate) const CHANGED: &str = "Plainva's settings or its open vault changed. Restart the connection.";

/// What a client is told while the encrypted workspace of the vault is locked: nothing of it is answered, and its
/// connection stays — unlocked, the same connection answers again (`McpState::set_locked`).
pub(crate) const LOCKED: &str = "The encrypted workspace of this vault is locked in Plainva. Nothing of it is answered until it is unlocked there; then ask again.";

/// What a client is told while this device holds no key for the encrypted workspace of the vault: it cannot be
/// unlocked here until the workspace is set up on this device (`Closed::NoKey`).
pub(crate) const NO_KEY: &str = "This device holds no key for the encrypted workspace of this vault. Nothing of it is answered until the workspace is set up on this device in Plainva; then ask again.";

/// Why nothing of the vault is answered: its encrypted workspace is not open on this device (wave 2, § 3.2, round 10
/// of the review) — locked, or without a key here. A sync error of an open workspace is neither.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Closed {
    Locked,
    NoKey,
}

impl Closed {
    /// What every request is refused with.
    pub(crate) fn message(self) -> &'static str {
        match self {
            Closed::Locked => LOCKED,
            Closed::NoKey => NO_KEY,
        }
    }

    /// What the helper is told at its hello (`plainva-mcp`).
    pub(crate) fn reason(self) -> &'static str {
        match self {
            Closed::Locked => "locked",
            Closed::NoKey => "no-key",
        }
    }

    /// The window's word for it (`mcp_configure`); anything else is an open workspace.
    fn from_window(word: Option<&str>) -> Option<Self> {
        match word {
            Some("locked") => Some(Closed::Locked),
            Some("no-key") => Some(Closed::NoKey),
            _ => None,
        }
    }
}

/// A call that waits for the main window, let go however the wait ends (R19 of the stability plan): the entry of a
/// call whose future is dropped — its connection's task ended — goes with it, not only one that was answered or
/// ran out of time.
struct Waiting<'a> {
    state: &'a McpState,
    request_id: String,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut inner = self.state.lock();
        inner.calls.remove(&self.request_id);
        inner.judging.remove(&self.request_id);
    }
}

/// Why the end of an admission keeps nobody (`admit`).
enum NotKept {
    /// The vault or the settings changed, or the user removed the client while it was asked again: it starts anew.
    Changed,
    /// The store could not be read or written.
    Store(String),
}

impl From<String> for NotKept {
    fn from(error: String) -> Self {
        NotKept::Store(error)
    }
}

/// The connection a call comes from: its client, and the vault and the generation it was admitted for.
pub(crate) struct CallFrom<'a> {
    pub client: &'a ClientRecord,
    pub vault_key: &'a str,
    pub generation: u64,
    /// The vault that key names on disk: what the paths of the answer are judged against.
    pub root: &'a std::path::Path,
}

/// What a client's list of tools follows from: whether it reads in the vault, and whether it may propose changes there.
fn sees(grants: &store::Grants, client_id: &str) -> (bool, bool) {
    (grants.folders.get(client_id).is_some_and(|folders| !folders.is_empty()), grants.may_write(client_id))
}

/// A question waits in the main window while the user looks at the program
/// that asked. The window says so in the taskbar or the dock; it does not
/// come to the front by itself.
pub(crate) fn hint_at_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.request_user_attention(Some(tauri::UserAttentionType::Informational));
    }
}

pub(crate) fn now_iso() -> String {
    // Seconds since the epoch are enough for ordering and display; the web view formats them.
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    secs.to_string()
}

impl McpState {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn store<R: Runtime>(&self, app: &AppHandle<R>) -> Result<Store, String> {
        if let Some(dir) = self.store_dir.lock().unwrap_or_else(|p| p.into_inner()).clone() {
            return Ok(Store::new(dir));
        }
        let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("mcp");
        Ok(Store::new(dir))
    }

    /// Reads and writes the pairing store as one step: no other change of the clients, the grants or the audit falls
    /// between what an edit read and what it writes back.
    /// Never called with the state's lock held: an edit may look at the state, the state never waits for an edit.
    pub(crate) fn edit_store<R: Runtime, T, E: From<String>>(&self, app: &AppHandle<R>, edit: impl FnOnce(&Store) -> Result<T, E>) -> Result<T, E> {
        let store = self.store(app)?;
        let _edit = self.store_edits.lock().unwrap_or_else(|p| p.into_inner());
        edit(&store)
    }

    pub(crate) fn generation(&self) -> u64 {
        self.lock().generation
    }

    /// Whether the encrypted workspace of the vault is not open on this device now, and why.
    pub(crate) fn locked(&self) -> Option<Closed> {
        self.lock().locked
    }

    /// The encrypted workspace of the vault closed on this device — locked, or without a key here — or open again
    /// (wave 2, § 3.2). Closed, every request of every connection is refused in words (`Closed::message`), a call
    /// waiting for the main window is let go and answers nothing, and a client waiting for the user's yes is not
    /// admitted. The connections stay: open again, they answer again, and every client hears that its lists changed
    /// either way.
    pub(crate) fn set_locked<R: Runtime>(&self, app: &AppHandle<R>, locked: Option<Closed>) {
        let mut inner = self.lock();
        if inner.locked == locked {
            return;
        }
        let closing = inner.locked.is_none();
        inner.locked = locked;
        let mut ended = None;
        if locked.is_some() && closing {
            inner.lock_epoch += 1;
            // What the main window finds for a call now is not handed on (`forward_call`).
            inner.calls.clear();
            inner.judging.clear();
            ended = inner.pairing.take().map(|(request_id, _)| request_id);
        }
        let on = inner.enabled;
        drop(inner);
        if on {
            self.announce(ListChange::everything());
        }
        if let Some(request_id) = ended {
            let _ = app.emit_to("main", "mcp-pair-ended", request_id);
        }
    }

    pub(crate) fn tools(&self) -> Vec<ToolSpec> {
        self.lock().tools.clone()
    }

    pub(crate) fn prompts(&self) -> Vec<PromptSpec> {
        self.lock().prompts.clone()
    }

    /// Tells the connections that are open what changed in what their clients see (plan P9-5). Nobody listening is no error.
    pub(crate) fn announce(&self, change: ListChange) {
        let _ = self.changes.send(change);
    }

    /// The changes from now on, for one connection.
    pub(crate) fn changes(&self) -> broadcast::Receiver<ListChange> {
        self.changes.subscribe()
    }

    /// The generation as it changes, for one connection: a new one ends it.
    pub(crate) fn generation_watch(&self) -> watch::Receiver<u64> {
        self.generations.subscribe()
    }

    /// The main window's settings applied: on or off, the vault it serves, the tools and the prompts. Answers whether a
    /// listener has to be started (`start_listener`). The lists changing while the vault stays are told to the
    /// connections that stay open (plan P9-5); a change of vault — or the server switched off — ends every connection
    /// instead, and a question about a client that waits for the user ends with them: what it would admit belongs to
    /// what is gone. Only the switch stops the listener: it serves the vault that is open when a client comes.
    pub(crate) fn configure<R: Runtime>(&self, app: &AppHandle<R>, enabled: bool, vault: Option<VaultBinding>, tools: Vec<ToolSpec>, prompts: Vec<PromptSpec>) -> bool {
        let mut inner = self.lock();
        let vault_changed = inner.vault != vault;
        let change = ListChange { tools: inner.tools != tools, prompts: inner.prompts != prompts, client: None };
        inner.vault = vault;
        inner.tools = tools;
        inner.prompts = prompts;
        if enabled && !vault_changed && inner.enabled && (change.tools || change.prompts) {
            self.announce(change);
        }
        if !enabled {
            // Off, nothing listens (ADR 0030); the next listener takes the endpoint once this one is gone.
            if let Some(task) = inner.listener.take() {
                task.abort();
            }
            inner.bound = None;
        }
        let mut ended = None;
        if !enabled || vault_changed {
            inner.generation += 1;
            self.generations.send_replace(inner.generation);
            ended = inner.pairing.take().map(|(request_id, _)| request_id);
            // A call that waits for the main window was made for what is gone: its answer is not waited for.
            inner.calls.clear();
            inner.judging.clear();
        }
        inner.enabled = enabled;
        let start = enabled && inner.listener.is_none();
        drop(inner);
        // Said once the state is let go: whoever hears it may ask the state again.
        if let Some(request_id) = ended {
            let _ = app.emit_to("main", "mcp-pair-ended", request_id);
        }
        start
    }

    /// Starts the listener `configure` asked for, at `endpoint`. It takes the endpoint once the listener before it is
    /// gone — right after the server was switched off, that one may still be closing —, and counts as running only
    /// while it holds it. One that stops by itself (the endpoint taken by something else, a failure of the system) is
    /// no longer counted, and the next settings that keep the server on start another.
    pub(crate) fn start_listener<R: Runtime>(&self, app: &AppHandle<R>, endpoint: String) {
        let mut inner = self.lock();
        if !inner.enabled || inner.listener.is_some() {
            return;
        }
        inner.listener_run += 1;
        let run = inner.listener_run;
        let exclusive = self.endpoint.clone();
        let app2 = app.clone();
        inner.listener = Some(tauri::async_runtime::spawn(async move {
            let held = exclusive.lock_owned().await;
            let app3 = app2.clone();
            let served = listener::serve(app2.clone(), endpoint, held, move || app3.state::<McpState>().mark_bound(run)).await;
            if let Err(error) = served {
                eprintln!("mcp: the listener stopped: {error}");
            }
            let state = app2.state::<McpState>();
            let mut inner = state.lock();
            if inner.listener_run == run {
                inner.listener = None;
                inner.bound = None;
            }
        }));
    }

    /// The listener of `run` holds the endpoint — if it is still the one the server runs.
    fn mark_bound(&self, run: u64) {
        let mut inner = self.lock();
        if inner.listener_run == run && inner.listener.is_some() {
            inner.bound = Some(run);
        }
    }

    /// Whether a listener holds the endpoint now: a client can reach the server.
    pub(crate) fn listening(&self) -> bool {
        self.lock().bound.is_some()
    }

    /// The folders a client reads in the vault open now. Its open connections are told when that changes its tools.
    pub(crate) fn set_folders<R: Runtime>(&self, app: &AppHandle<R>, client_id: &str, folders: &[String]) -> Result<(), String> {
        let vault = self.lock().vault.clone().ok_or("no vault is open")?;
        // A grant is the user's word about one folder on disk: kept as it stands or refused with the request — never
        // trimmed into another folder, never dropped (dropping every entry took the whole grant and the leave to
        // propose changes without a word; review of R19).
        let clean = paths::grant_folders(folders)?;
        let (before, after) = self.edit_store(app, |store| -> Result<_, String> {
            let mut grants = store.grants(&vault.key);
            let before = sees(&grants, client_id);
            if clean.is_empty() {
                // A client that reads nothing proposes nothing.
                grants.forget(client_id);
            } else {
                grants.grant(client_id, clean);
            }
            store.save_grants(&vault.key, &grants)?;
            Ok((before, sees(&grants, client_id)))
        })?;
        if after != before {
            self.announce(ListChange::tools_of(client_id));
        }
        Ok(())
    }

    /// Whether a client may propose changes in the vault open now (stage 2). It holds from the client's next call on;
    /// its open connections are told that its list of tools changed (plan P9-5).
    pub(crate) fn set_writes<R: Runtime>(&self, app: &AppHandle<R>, client_id: &str, allowed: bool) -> Result<(), String> {
        let vault = self.lock().vault.clone().ok_or("no vault is open")?;
        let (before, after) = self.edit_store(app, |store| -> Result<_, String> {
            let mut grants = store.grants(&vault.key);
            let before = sees(&grants, client_id);
            if allowed {
                // Only for a client that reads here: writing without reading is no grant the dialog can give.
                if grants.folders.get(client_id).is_none_or(|folders| folders.is_empty()) {
                    return Err("this client reads nothing in this vault".into());
                }
                grants.writes.insert(client_id.to_string());
            } else {
                grants.writes.remove(client_id);
            }
            store.save_grants(&vault.key, &grants)?;
            Ok((before, sees(&grants, client_id)))
        })?;
        if after != before {
            self.announce(ListChange::tools_of(client_id));
        }
        Ok(())
    }

    /// Takes a client's access back everywhere. Its open connections are told that it has no tools any more.
    pub(crate) fn revoke<R: Runtime>(&self, app: &AppHandle<R>, client_id: &str) -> Result<(), String> {
        self.edit_store(app, |store| store.revoke(client_id))?;
        self.announce(ListChange::tools_of(client_id));
        Ok(())
    }

    /// What a client may do in a vault now: the folders it reads, and whether
    /// it may propose changes there. Read from the store at every request —
    /// what the user changed or took back in Plainva holds at once, also for a
    /// connection that is already open. No folders: the client has no place
    /// in this vault (any more).
    /// What a client may do in a vault at this moment: its folders that still grant something there
    /// (`paths::effective_grant` — a stored entry is checked again at every use), and whether it may propose changes.
    pub(crate) fn grant<R: Runtime>(&self, app: &AppHandle<R>, vault_key: &str, root: &std::path::Path, client_id: &str) -> (Vec<String>, bool) {
        let Ok(store) = self.store(app) else {
            return (Vec::new(), false);
        };
        let grants = store.grants(vault_key);
        let folders = paths::effective_grant(root, grants.folders.get(client_id).map(Vec::as_slice).unwrap_or_default(), grants.as_chosen.contains(client_id));
        let writes = grants.may_write(client_id) && !folders.is_empty();
        (folders, writes)
    }

    fn next_id(&self, prefix: &str) -> String {
        let mut inner = self.lock();
        inner.next_id += 1;
        format!("{prefix}-{}", inner.next_id)
    }

    /// Hands one call to the main window and waits for its answer. The call names the vault its connection was
    /// admitted for, and it is handed on only while the vault and the settings are still those of that admission.
    /// However the wait ends — answered, out of time, the vault changed, or the caller's future dropped — nothing of
    /// it is kept here. A call the client cancels is still waited for: the main window cannot be stopped mid-call,
    /// so whatever it did (a suggestion laid down, a draft) is what the audit records (review of R19, minor 6).
    pub(crate) async fn forward_call<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        from: CallFrom<'_>,
        tool: &str,
        args: serde_json::Value,
        folders: &[String],
        extra: CallExtra,
    ) -> Result<CallAnswer, String> {
        let request_id = self.next_id("call");
        let (tx, rx) = oneshot::channel();
        let epoch;
        {
            let mut inner = self.lock();
            if inner.generation != from.generation {
                return Err(CHANGED.into());
            }
            // Closed, the main window is not asked at all.
            if let Some(closed) = inner.locked {
                return Err(closed.message().into());
            }
            epoch = inner.lock_epoch;
            inner.calls.insert(request_id.clone(), tx);
            inner.judging.insert(request_id.clone(), Judging { root: from.root.to_path_buf(), folders: folders.to_vec() });
        }
        let _waiting = Waiting { state: self, request_id: request_id.clone() };
        let request = CallRequest {
            request_id: request_id.clone(),
            client_id: from.client.id.clone(),
            client: from.client.name.clone(),
            vault_key: from.vault_key.to_string(),
            tool: tool.to_string(),
            args,
            folders: folders.to_vec(),
            writes: extra.writes,
            handle: extra.handle,
            answer: extra.answer,
        };
        // A plan the client comes back for may wait for the user: the app's own delete dialog is theirs to answer.
        let limit = if request.handle.is_some() { PLAN_TIMEOUT } else { CALL_TIMEOUT };
        if app.emit_to("main", "mcp-call", request).is_err() {
            return Err("Plainva could not reach its window.".into());
        }
        let waited = tokio::time::timeout(limit, rx).await;
        // Closed while the main window looked — and open again, maybe —: what it found is not handed on.
        let closed = {
            let inner = self.lock();
            if inner.lock_epoch != epoch {
                Some(inner.locked.unwrap_or(Closed::Locked))
            } else {
                inner.locked
            }
        };
        if let Some(closed) = closed {
            return Err(closed.message().into());
        }
        match waited {
            Ok(Ok(answer)) => Ok(answer),
            // Taken from the calls while it waited: the vault or the settings changed (`configure`).
            Ok(Err(_)) => Err(CHANGED.into()),
            Err(_) => Err("Plainva did not answer in time.".into()),
        }
    }

    /// Asks the user in the main window; one question at a time.
    async fn ask_pairing<R: Runtime>(&self, app: &AppHandle<R>, hello: &Hello, known: bool, generation: u64) -> Result<PairAnswer, &'static str> {
        let request_id = self.next_id("pair");
        let (tx, rx) = oneshot::channel();
        {
            let mut inner = self.lock();
            // Nobody is asked about a vault or settings that are gone already.
            if inner.generation != generation {
                return Err("changed");
            }
            if inner.pairing.is_some() {
                return Err("busy");
            }
            inner.pairing = Some((request_id.clone(), tx));
        }
        let request = PairRequest {
            request_id: request_id.clone(),
            client: hello.client.clone(),
            version: hello.version.clone(),
            program: hello.program.clone(),
            known,
        };
        if app.emit_to("main", "mcp-pair", request).is_err() {
            self.lock().pairing = None;
            return Err("denied");
        }
        hint_at_main(app);
        let limit = self.pair_timeout.lock().unwrap_or_else(|p| p.into_inner()).unwrap_or(PAIR_TIMEOUT);
        let answer = tokio::time::timeout(limit, rx).await;
        let (unanswered, changed) = {
            let mut inner = self.lock();
            let unanswered = inner.pairing.as_ref().is_some_and(|(id, _)| *id == request_id);
            if unanswered {
                inner.pairing = None;
            }
            (unanswered, inner.generation != generation)
        };
        // Nobody answered in time: the question goes from the main window as well — said once the state is let go.
        if unanswered {
            let _ = app.emit_to("main", "mcp-pair-ended", request_id.clone());
        }
        // The vault or the settings changed while it asked: an answer belongs to what is gone.
        if changed {
            return Err("changed");
        }
        match answer {
            Ok(Ok(answer)) => Ok(answer),
            _ => Err("denied"),
        }
    }

    /// Admits a client or says why not (see `HelloReply::reason`).
    /// `vault` and `generation` are the ones the connection is admitted for, read together.
    async fn admit<R: Runtime>(&self, app: &AppHandle<R>, hello: &Hello, vault: &VaultBinding, generation: u64) -> Result<(ClientRecord, Vec<String>, Option<String>), HelloReply> {
        if hello.v != HELLO_VERSION {
            return Err(HelloReply::refuse("version"));
        }
        let store = self.store(app).map_err(|_| HelloReply::refuse("invalid"))?;
        let quiet_key = format!("{}\u{1}{}", hello.client, hello.program);
        {
            let mut inner = self.lock();
            inner.denied.retain(|_, at| at.elapsed() < DENIED_QUIET);
            if inner.denied.contains_key(&quiet_key) {
                return Err(HelloReply::refuse("denied"));
            }
        }
        let known = store.clients().find(&hello.client, hello.secret.as_deref()).cloned();
        if let Some(client) = &known {
            if let Some(folders) = store.grants(&vault.key).folders.get(&client.id).filter(|f| !f.is_empty()).cloned() {
                // When it was last seen — written into the store as it is now, and only that.
                let _ = self.edit_store(app, |store| -> Result<(), String> {
                    let mut clients = store.clients();
                    if let Some(record) = clients.clients.iter_mut().find(|c| c.id == client.id) {
                        record.last_seen = now_iso();
                        store.save_clients(&clients)?;
                    }
                    Ok(())
                });
                return Ok((client.clone(), folders, None));
            }
        }
        let answer = match self.ask_pairing(app, hello, known.is_some(), generation).await {
            Ok(answer) if answer.allow && !answer.folders.is_empty() => answer,
            Ok(_) | Err("denied") => {
                self.lock().denied.insert(quiet_key, Instant::now());
                return Err(HelloReply::refuse("denied"));
            }
            Err(reason) => return Err(HelloReply::refuse(reason)),
        };
        // The folders as the user ticked them, or nobody is admitted: `mcp_pair_answer` refused anything else
        // already, with the reason; a folder renamed into another, or dropped, would be a grant the user never gave.
        let Ok(folders) = paths::grant_folders(&answer.folders) else {
            return Err(HelloReply::refuse("invalid"));
        };
        if folders.is_empty() {
            return Err(HelloReply::refuse("denied"));
        }
        let (client, secret) = match known {
            Some(client) => (client, None),
            None => {
                let secret = store::new_secret().map_err(|_| HelloReply::refuse("invalid"))?;
                let record = ClientRecord {
                    id: store::new_id().map_err(|_| HelloReply::refuse("invalid"))?,
                    name: hello.client.clone(),
                    program: hello.program.clone(),
                    secret_sha256: store::hash_secret(&secret),
                    created_at: now_iso(),
                    last_seen: now_iso(),
                };
                (record, Some(secret))
            }
        };
        let new = secret.is_some();
        // What the store says is read again, as one step with every other change of it: whatever changed while the user
        // was asked — another client removed, its folders taken — stays as it is now, and only this client's part is
        // written.
        let edited = self.edit_store(app, |store| {
            // The client and its grant belong to the vault the question was about: kept only while that vault and those
            // settings hold. A change before this look turns it away; one after it ends its connection right after the
            // ok line, which carries the secret of what was kept (`serve_connection`). The state is held for the look
            // only, never for the files: the main window's commands wait for it.
            if self.generation() != generation {
                return Err(NotKept::Changed);
            }
            let mut clients = store.clients();
            // A client the user removed while it was asked again is not brought back by the answer.
            if !new && !clients.clients.iter().any(|c| c.id == client.id) {
                return Err(NotKept::Changed);
            }
            let mut grants = store.grants(&vault.key);
            let before = sees(&grants, &client.id);
            grants.grant(&client.id, folders.clone());
            // Proposing changes is its own answer in the same dialog, and off unless it was ticked there.
            if answer.writes {
                grants.writes.insert(client.id.clone());
            } else {
                grants.writes.remove(&client.id);
            }
            // Its grant first, then the client: one that is kept always has what it may do, and its secret goes out.
            store.save_grants(&vault.key, &grants)?;
            if new {
                clients.clients.push(client.clone());
                if let Err(error) = store.save_clients(&clients) {
                    // Not kept after all: its grant goes with it, so that nothing names a client nobody is.
                    grants.forget(&client.id);
                    let _ = store.save_grants(&vault.key, &grants);
                    return Err(NotKept::Store(error));
                }
            }
            Ok((before, sees(&grants, &client.id)))
        });
        let (before, after) = edited.map_err(|why| match why {
            NotKept::Changed => HelloReply::refuse("changed"),
            NotKept::Store(error) => {
                eprintln!("mcp: a client could not be kept: {error}");
                HelloReply::refuse("invalid")
            }
        })?;
        // Another connection of the same client — the same app in a second window — sees otherwise now (plan P9-5).
        if after != before {
            self.announce(ListChange::tools_of(&client.id));
        }
        Ok((client, folders, secret))
    }
}

/// One connection: the hello line, admission, then MCP until the client leaves.
pub(crate) async fn serve_connection<R: Runtime, S>(app: AppHandle<R>, stream: S)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let state = app.state::<McpState>();
    // A connection belongs to the settings and the vault of the moment it was accepted, read together: a change of
    // either while its hello is read, while it is admitted or while it is served ends it (ADR 0022).
    let (enabled, vault, generation, locked) = {
        let inner = state.lock();
        (inner.enabled, inner.vault.clone(), inner.generation, inner.locked)
    };
    let mut generations = state.generation_watch();
    let (read_half, mut write_half) = tokio::io::split(stream);
    let mut reader = BufReader::new(read_half);
    let mut line = Vec::new();
    let reply_line = |reply: &HelloReply| format!("{}\n", serde_json::to_string(reply).unwrap_or_else(|_| "{\"ok\":false}".into()));
    let read = tokio::select! {
        biased;
        () = moved_on(&mut generations, generation) => None,
        read = tokio::time::timeout(Duration::from_secs(10), async {
            let mut limited = (&mut reader).take(HELLO_MAX_BYTES as u64);
            limited.read_until(b'\n', &mut line).await
        }) => Some(read),
    };
    let Some(read) = read else {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse("changed")).as_bytes()).await;
        return;
    };
    let hello: Option<Hello> = match read {
        Ok(Ok(n)) if n > 0 => serde_json::from_slice(&line).ok(),
        _ => None,
    };
    let Some(mut hello) = hello else {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse("invalid")).as_bytes()).await;
        return;
    };
    hello.client = hello::clean_label(&hello.client);
    hello.version = hello::clean_label(&hello.version);
    hello.program = hello.program.chars().filter(|c| !c.is_control()).take(512).collect();
    // Accepted after the server was switched off — by the listener that was ending then: nobody is admitted.
    if !enabled {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse("changed")).as_bytes()).await;
        return;
    }
    let Some(vault) = vault else {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse("no-vault")).as_bytes()).await;
        return;
    };
    // The encrypted workspace is not open here: the helper says so to the client that starts it, and nobody is asked.
    if let Some(closed) = locked {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse(closed.reason())).as_bytes()).await;
        return;
    }
    // The folders a client is admitted with are not kept: every request asks what it may do now. A change after its
    // admission ends it before it is served (below).
    let (client, _folders, secret) = match state.admit(&app, &hello, &vault, generation).await {
        Ok(admitted) => admitted,
        Err(reply) => {
            let _ = write_half.write_all(reply_line(&reply).as_bytes()).await;
            return;
        }
    };
    // Closed while it was admitted: it is told now, not at its first request.
    if let Some(closed) = state.locked() {
        let _ = write_half.write_all(reply_line(&HelloReply::refuse(closed.reason())).as_bytes()).await;
        return;
    }
    let ok = HelloReply { ok: true, secret, reason: None };
    if write_half.write_all(reply_line(&ok).as_bytes()).await.is_err() {
        return;
    }
    let vault_key = vault.key.clone();
    let client_id = client.id.clone();
    // Listening from before the handshake on: nothing that changes while it runs is missed.
    let mut changes = state.changes();
    let handler = handler::PlainvaMcp {
        app: app.clone(),
        client,
        vault_key,
        root: std::path::PathBuf::from(&vault.root),
        generation,
        listening: Default::default(),
    };
    let app2 = app.clone();
    let serving = async move {
        let Ok(service) = handler.serve((reader, write_half)).await else {
            return;
        };
        // A session of the earlier revisions hears on its stream what changed in what its client sees (plan P9-5). A
        // client of 2026-07-28 has no session: it asks to hear it (`subscriptions/listen`, in the handler).
        let peer = service.peer().clone();
        let forward = tokio::spawn(async move {
            loop {
                let change = match changes.recv().await {
                    Ok(change) => change,
                    Err(broadcast::error::RecvError::Lagged(_)) => ListChange::everything(),
                    Err(broadcast::error::RecvError::Closed) => break,
                };
                // A connection of an earlier vault or setting answers nothing any more: it hears nothing either.
                if app2.state::<McpState>().generation() != generation {
                    break;
                }
                // Only a session with a handshake hears it here; a client that asked for 2026-07-28 does not, even after an
                // `initialize` of its own.
                if !change.concerns(&client_id) || !peer.peer_info().is_some_and(|info| info.protocol_version.has_initialize()) {
                    continue;
                }
                if change.tools && peer.notify_tool_list_changed().await.is_err() {
                    break;
                }
                if change.prompts && peer.notify_prompt_list_changed().await.is_err() {
                    break;
                }
            }
        });
        let _forward = AbortOnDrop(forward.abort_handle());
        let _ = service.waiting().await;
    };
    // A change of the vault or the settings ends the connection wherever it is — in the handshake, serving, with a
    // subscription open; one that came while it was admitted ends it before anything is served (ADR 0022).
    tokio::select! {
        biased;
        () = moved_on(&mut generations, generation) => {}
        () = serving => {}
    }
}

/// Ends a task when what started it ends, however that ends.
struct AbortOnDrop(tokio::task::AbortHandle);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// Resolves once the server's generation is no longer `generation` — the vault or the settings changed —, a change
/// before the call included, or once the state that counts it is gone.
async fn moved_on(generations: &mut watch::Receiver<u64>, generation: u64) {
    let _ = generations.wait_for(|now| *now != generation).await;
}

fn only_main(window: &tauri::Window) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("MCP is only available to the main window".into())
    }
}

/// The main window's settings: on/off, the vault it serves, the tools and the prompts, and whether its encrypted
/// workspace is open on this device (`locked`: "locked", "no-key", or none). A command's arguments are what the window
/// sends by name, so they stay one list.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn mcp_configure(
    app: AppHandle,
    window: tauri::Window,
    state: tauri::State<'_, McpState>,
    enabled: bool,
    vault: Option<VaultBinding>,
    tools: Vec<ToolSpec>,
    prompts: Option<Vec<PromptSpec>>,
    locked: Option<String>,
) -> Result<(), String> {
    only_main(&window)?;
    // Fully local (ADR 0030): nothing listens — what an app does with what it reads, nobody here can see. The web
    // view asks for nothing else while the switch is on; this is the same answer once more.
    let enabled = enabled && !crate::ai_egress::local_only();
    // The encrypted workspace closed: closed before anything is served for the new settings, opened only after —
    // nothing of a closed workspace goes in between.
    let closed = Closed::from_window(locked.as_deref());
    if closed.is_some() {
        state.set_locked(&app, closed);
    }
    if state.configure(&app, enabled, vault, tools, prompts.unwrap_or_default()) {
        state.start_listener(&app, hello::endpoint_name(&app.config().identifier));
    }
    if closed.is_none() {
        state.set_locked(&app, None);
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientView {
    id: String,
    name: String,
    program: String,
    created_at: String,
    last_seen: String,
    /// Folders in the vault open now; empty = none.
    folders: Vec<String>,
    /// May propose changes in the vault open now.
    writes: bool,
    /// Stored folders of the vault open now that grant nothing any more (`paths::effective_grant`): the user has to
    /// choose them again.
    stale: usize,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    /// A listener holds the endpoint and a client can reach the server — not merely one started (`Inner::bound`).
    running: bool,
    /// The helper next to the app, for the set-up snippets.
    helper_path: Option<String>,
    identifier: String,
    clients: Vec<ClientView>,
    audit: Vec<store::AuditEntry>,
}

/// The paired clients as the settings show them, for the vault open now: what holds at a call (`grant`) — the stored
/// folders that still grant something, and the leave to propose only with them — and how many stored ones no longer
/// count, so the user is told to choose them again (review of R19, wave 2). Without a vault, none.
fn client_views(clients: Vec<ClientRecord>, grants: &store::Grants, root: Option<&std::path::Path>) -> Vec<ClientView> {
    clients
        .into_iter()
        .map(|c| {
            let stored = grants.folders.get(&c.id).cloned().unwrap_or_default();
            let folders = root.map(|root| paths::effective_grant(root, &stored, grants.as_chosen.contains(&c.id))).unwrap_or_default();
            ClientView {
                writes: grants.may_write(&c.id) && !folders.is_empty(),
                stale: stored.len() - folders.len(),
                folders,
                id: c.id,
                name: c.name,
                program: c.program,
                created_at: c.created_at,
                last_seen: c.last_seen,
            }
        })
        .collect()
}

#[tauri::command]
pub fn mcp_status(app: AppHandle, window: tauri::Window, state: tauri::State<'_, McpState>) -> Result<McpStatus, String> {
    only_main(&window)?;
    let running = state.listening();
    let vault = state.lock().vault.clone();
    let store = state.store(&app)?;
    let grants = vault.as_ref().map(|v| store.grants(&v.key)).unwrap_or_default();
    let root = vault.as_ref().map(|v| std::path::PathBuf::from(&v.root));
    let clients = client_views(store.clients().clients, &grants, root.as_deref());
    let mut audit = vault.as_ref().map(|v| store.audit(&v.key)).unwrap_or_default();
    audit.reverse();
    audit.truncate(100);
    Ok(McpStatus { running, helper_path: listener::helper_path().map(|p| p.to_string_lossy().to_string()), identifier: app.config().identifier.clone(), clients, audit })
}

#[tauri::command]
pub fn mcp_pair_answer(window: tauri::Window, state: tauri::State<'_, McpState>, request_id: String, allow: bool, folders: Vec<String>, writes: Option<bool>) -> Result<(), String> {
    only_main(&window)?;
    // A folder that cannot be granted as it stands is refused here, with the reason, and the question stays open for
    // another answer: nothing the user did not choose is granted (review of R19).
    if allow {
        paths::grant_folders(&folders)?;
    }
    let pending = state.lock().pairing.take();
    match pending {
        Some((id, tx)) if id == request_id => {
            let _ = tx.send(PairAnswer { allow, folders, writes: allow && writes.unwrap_or(false) });
            Ok(())
        }
        other => {
            state.lock().pairing = other;
            Err("no such pairing request".into())
        }
    }
}

#[tauri::command]
pub fn mcp_call_answer(window: tauri::Window, state: tauri::State<'_, McpState>, request_id: String, answer: CallAnswer) -> Result<(), String> {
    only_main(&window)?;
    let tx = state.lock().calls.remove(&request_id);
    if let Some(tx) = tx {
        let _ = tx.send(answer);
    }
    Ok(())
}

/// The most paths one question may name: a page of search hits is 25, a database view a few hundred.
pub const JUDGE_MAX: usize = 4096;

/// The verdicts of the second wall on paths an answer of a running call may name, asked by the main window before
/// anything of them goes into the answer (`answer_path_allowed`; review of R19, wave 2). So the web view and the wall
/// never disagree: a folder link inside a granted folder that leads out of it does not exist for the call, and a
/// withheld answer tells a client nothing of what lies beyond its folders. A call that does not wait any more has no
/// path inside. The disk is looked at off the main thread.
#[tauri::command]
pub async fn mcp_judge_paths(window: tauri::Window, state: tauri::State<'_, McpState>, request_id: String, paths: Vec<String>) -> Result<Vec<bool>, String> {
    only_main(&window)?;
    if paths.len() > JUDGE_MAX {
        return Err("Too many paths for one question.".into());
    }
    let Some(judging) = state.lock().judging.get(&request_id).cloned() else {
        return Ok(vec![false; paths.len()]);
    };
    Ok(judge_paths(judging, paths).await)
}

async fn judge_paths(judging: Judging, paths: Vec<String>) -> Vec<bool> {
    let count = paths.len();
    tauri::async_runtime::spawn_blocking(move || paths.iter().map(|path| paths::answer_path_allowed(&judging.root, path, &judging.folders)).collect())
        .await
        .unwrap_or_else(|_| vec![false; count])
}

#[tauri::command]
pub fn mcp_set_folders(app: AppHandle, window: tauri::Window, state: tauri::State<'_, McpState>, client_id: String, folders: Vec<String>) -> Result<(), String> {
    only_main(&window)?;
    state.set_folders(&app, &client_id, &folders)
}

/// Whether a client may propose changes in the vault open now (stage 2). It
/// holds from the client's next call on, also on a connection that is open,
/// and that connection is told that its list of tools changed (plan P9-5).
#[tauri::command]
pub fn mcp_set_writes(app: AppHandle, window: tauri::Window, state: tauri::State<'_, McpState>, client_id: String, allowed: bool) -> Result<(), String> {
    only_main(&window)?;
    state.set_writes(&app, &client_id, allowed)
}

#[tauri::command]
pub fn mcp_revoke(app: AppHandle, window: tauri::Window, state: tauri::State<'_, McpState>, client_id: String) -> Result<(), String> {
    only_main(&window)?;
    state.revoke(&app, &client_id)
}

/// A package for Claude Desktop (MCPB, manifest v0.3): the helper and a
/// manifest in one zip, written where the user chose.
#[tauri::command]
pub fn mcp_write_package(app: AppHandle, window: tauri::Window, target: String) -> Result<(), String> {
    only_main(&window)?;
    let helper = listener::helper_path().ok_or("the helper program is missing next to Plainva")?;
    let binary = std::fs::read(&helper).map_err(|e| e.to_string())?;
    let file_name = helper.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| "plainva-mcp".into());
    let identifier = app.config().identifier.clone();
    let manifest = serde_json::json!({
        "manifest_version": "0.3",
        "name": "plainva",
        "display_name": "Plainva",
        "version": env!("CARGO_PKG_VERSION"),
        "description": "Access to your Plainva vault: search, read, outlines, backlinks, databases, tasks. Where you allow it in Plainva, it can also propose changes — nothing changes until you accept them there. Plainva must be running.",
        "author": { "name": "Plainva contributors", "url": "https://plainva.com" },
        "homepage": "https://plainva.com",
        "license": "AGPL-3.0-or-later",
        "server": {
            "type": "binary",
            "entry_point": format!("server/{file_name}"),
            "mcp_config": { "command": format!("${{__dirname}}/server/{file_name}"), "args": ["--app", identifier] }
        },
        "tools_generated": true,
        "compatibility": { "platforms": [std::env::consts::OS.replace("macos", "darwin").replace("windows", "win32")] }
    });
    let file = std::fs::File::create(&target).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(file);
    let text = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let exec = text.unix_permissions(0o755);
    use std::io::Write as _;
    zip.start_file("manifest.json", text).map_err(|e| e.to_string())?;
    zip.write_all(serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?.as_bytes()).map_err(|e| e.to_string())?;
    zip.start_file(format!("server/{file_name}"), exec).map_err(|e| e.to_string())?;
    zip.write_all(&binary).map_err(|e| e.to_string())?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}

/// The server end to end over a real byte stream, with Tauri's mock runtime
/// standing in for the app (the gate of plan P1b: an unpaired client gets
/// nothing; paths bounce natively; a result naming a note outside the folders
/// is withheld; a vault change closes older connections).
#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::Listener;
    use tokio::io::DuplexStream;

    fn mock_app(dir: &std::path::Path) -> tauri::App<MockRuntime> {
        let app = mock_builder().manage(McpState::default()).build(mock_context(noop_assets())).unwrap();
        let state = app.state::<McpState>();
        *state.store_dir.lock().unwrap() = Some(dir.join("mcp"));
        let mut inner = state.lock();
        // Switched on, as the settings have it before a client can come.
        inner.enabled = true;
        inner.vault = Some(VaultBinding { key: "vault-key".into(), name: "Vault".into(), root: dir.join("vault").to_string_lossy().to_string() });
        let tool = |name: &str, kind: ToolKind, destructive: bool| ToolSpec {
            name: name.into(),
            description: format!("{name} of a note"),
            input_schema: serde_json::json!({ "type": "object", "properties": { "path": { "type": "string" }, "folder": { "type": "string" } } }),
            path_args: vec!["path".into(), "folder".into()],
            kind,
            destructive,
        };
        inner.tools = vec![
            tool("read_note", ToolKind::Read, false),
            tool("propose_edit", ToolKind::Propose, false),
            tool("rename_note", ToolKind::Plan, false),
            tool("move_note", ToolKind::Plan, false),
            tool("delete_note", ToolKind::Plan, true),
        ];
        inner.prompts = vec![PromptSpec {
            name: "project-status".into(),
            title: "Project status".into(),
            description: "Where a project stands".into(),
            text: "What is the status of the project “{{project}}”?".into(),
            argument: Some(PromptArgumentSpec { name: "project".into(), description: "The project".into() }),
        }];
        drop(inner);
        app
    }

    fn vault(dir: &std::path::Path) {
        std::fs::create_dir_all(dir.join("vault/Projects")).unwrap();
        std::fs::create_dir_all(dir.join("vault/Private")).unwrap();
        std::fs::write(dir.join("vault/Projects/a.md"), "a").unwrap();
        std::fs::write(dir.join("vault/Private/b.md"), "b").unwrap();
    }

    fn pair(dir: &std::path::Path, secret: &str) {
        let store = Store::new(dir.join("mcp"));
        let record = ClientRecord {
            id: "c1".into(),
            name: "Test client".into(),
            program: "test".into(),
            secret_sha256: store::hash_secret(secret),
            created_at: "0".into(),
            last_seen: "0".into(),
        };
        store.save_clients(&store::Clients { clients: vec![record] }).unwrap();
        let mut grants = store::Grants::default();
        grants.folders.insert("c1".into(), vec!["Projects".into()]);
        store.save_grants("vault-key", &grants).unwrap();
    }

    async fn line<S: AsyncRead + Unpin>(stream: &mut S) -> String {
        let mut out = Vec::new();
        let mut byte = [0u8; 1];
        loop {
            let n = tokio::time::timeout(Duration::from_secs(10), stream.read(&mut byte)).await.expect("an answer").unwrap_or(0);
            if n == 0 || byte[0] == b'\n' {
                break;
            }
            out.push(byte[0]);
        }
        String::from_utf8(out).unwrap()
    }

    async fn send<S: AsyncWrite + Unpin>(stream: &mut S, value: serde_json::Value) {
        stream.write_all(format!("{value}\n").as_bytes()).await.unwrap();
    }

    async fn connect(app: &tauri::App<MockRuntime>, secret: Option<&str>) -> (HelloReply, DuplexStream) {
        let (mut client, server) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve_connection(app.handle().clone(), server));
        let hello = Hello { v: HELLO_VERSION, client: "Test client".into(), version: "1".into(), program: "test".into(), secret: secret.map(str::to_string) };
        send(&mut client, serde_json::to_value(&hello).unwrap()).await;
        let reply = serde_json::from_str(&line(&mut client).await).unwrap();
        (reply, client)
    }

    async fn initialize<S: AsyncRead + AsyncWrite + Unpin>(client: &mut S) -> serde_json::Value {
        send(
            client,
            serde_json::json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize", "params": { "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": "Test client", "version": "1" } } }),
        )
        .await;
        let answer: serde_json::Value = serde_json::from_str(&line(client).await).unwrap();
        send(client, serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })).await;
        answer
    }

    async fn call(client: &mut DuplexStream, id: u64, path: &str) -> serde_json::Value {
        send(client, serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": "read_note", "arguments": { "path": path } } })).await;
        serde_json::from_str(&line(client).await).unwrap()
    }

    #[test]
    fn a_prompt_takes_its_argument_clean() {
        let spec = PromptSpec {
            name: "project-status".into(),
            title: "Project status".into(),
            description: "Where a project stands".into(),
            text: "Status of {{project}}.".into(),
            argument: Some(PromptArgumentSpec { name: "project".into(), description: "The project".into() }),
        };
        let args = |value: serde_json::Value| value.as_object().cloned();
        assert_eq!(spec.render(args(serde_json::json!({ "project": "  Offer\n2026 " })).as_ref()).unwrap(), "Status of Offer 2026.");
        assert!(spec.render(args(serde_json::json!({ "project": "   " })).as_ref()).is_err());
        assert!(spec.render(args(serde_json::json!({ "project": 7 })).as_ref()).is_err());
        assert!(spec.render(None).is_err());
        let long = spec.render(args(serde_json::json!({ "project": "x".repeat(500) })).as_ref()).unwrap();
        assert_eq!(long.chars().count(), "Status of .".chars().count() + PROMPT_ARGUMENT_MAX);
        let plain = PromptSpec { argument: None, text: "Today?".into(), ..spec.clone() };
        assert_eq!(plain.render(None).unwrap(), "Today?");
    }

    #[tokio::test]
    async fn an_unpaired_client_gets_nothing() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        let app = mock_app(dir.path());
        // Nobody answers the pairing question: it ends as a refusal.
        let (reply, mut client) = connect(&app, None).await;
        assert_eq!(reply, HelloReply::refuse("denied"));
        // The connection is closed: an MCP request finds no one.
        let _ = client.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}\n").await;
        let mut buf = [0u8; 8];
        let n = tokio::time::timeout(Duration::from_secs(5), client.read(&mut buf)).await.unwrap().unwrap_or(0);
        assert_eq!(n, 0);
        // A refused client is not asked about again for a while, and a wrong secret is no pairing.
        pair(dir.path(), "right");
        let (again, _) = connect(&app, Some("wrong")).await;
        assert_eq!(again, HelloReply::refuse("denied"));
        assert!(Store::new(dir.path().join("mcp")).audit("vault-key").is_empty(), "nothing was read");
    }

    #[tokio::test]
    async fn a_paired_client_reads_its_folders_and_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        // The main window's stand-in: answers every forwarded call, naming what the path argument names.
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            let path = request["args"]["path"].as_str().unwrap_or("").to_string();
            // "Projects/leak.md" plays a broken web-view gate: its answer names a note outside the folders.
            let named = if path == "Projects/leak.md" { "Private/b.md".to_string() } else { path.clone() };
            let answer = CallAnswer { content: format!("text of {path}"), is_error: false, paths: vec![named], pending: None, declined: false };
            let state = handle.state::<McpState>();
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(answer);
            }
        });

        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok && reply.secret.is_none(), "{reply:?}");
        let init = initialize(&mut client).await;
        assert_eq!(init["result"]["serverInfo"]["name"], "plainva");

        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await;
        let tools: serde_json::Value = serde_json::from_str(&line(&mut client).await).unwrap();
        // A client that was only given folders to read sees the tools that read, and no other.
        assert_eq!(names(&tools), vec!["read_note"]);
        assert_eq!(tools["result"]["tools"][0]["annotations"]["readOnlyHint"], true);

        // The core skills as prompts: listed with their argument, filled in, refused without it.
        assert!(init["result"]["capabilities"]["prompts"].is_object(), "{init}");
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 20, "method": "prompts/list" })).await;
        let prompts: serde_json::Value = serde_json::from_str(&line(&mut client).await).unwrap();
        assert_eq!(prompts["result"]["prompts"][0]["name"], "project-status");
        assert_eq!(prompts["result"]["prompts"][0]["arguments"][0]["required"], true);
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 21, "method": "prompts/get", "params": { "name": "project-status", "arguments": { "project": "Offer 2026" } } })).await;
        let prompt: serde_json::Value = serde_json::from_str(&line(&mut client).await).unwrap();
        assert_eq!(prompt["result"]["messages"][0]["content"]["text"], "What is the status of the project “Offer 2026”?");
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 22, "method": "prompts/get", "params": { "name": "project-status" } })).await;
        let missing: serde_json::Value = serde_json::from_str(&line(&mut client).await).unwrap();
        assert!(missing["error"]["message"].as_str().unwrap_or("").contains("needs the argument project"), "{missing}");

        let inside = call(&mut client, 3, "Projects/a.md").await;
        assert_eq!(inside["result"]["isError"], false);
        assert_eq!(inside["result"]["content"][0]["text"], "text of Projects/a.md");

        // Outside the folders: refused here, before the main window sees it.
        let outside = call(&mut client, 4, "Private/b.md").await;
        assert_eq!(outside["result"]["isError"], true);
        assert_eq!(outside["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        let traversal = call(&mut client, 5, "Projects/../Private/b.md").await;
        assert_eq!(traversal["result"]["isError"], true);

        // A result that names a note outside the folders is withheld whole.
        let leak = call(&mut client, 6, "Projects/leak.md").await;
        assert_eq!(leak["result"]["isError"], true);
        assert!(!leak.to_string().contains("text of"), "{leak}");

        // Another vault opened: this connection stops answering.
        app.state::<McpState>().lock().generation += 1;
        let stale = call(&mut client, 7, "Projects/a.md").await;
        assert_eq!(stale["result"]["isError"], true);

        let audit = Store::new(dir.path().join("mcp")).audit("vault-key");
        assert_eq!(audit.iter().filter(|a| a.ok).count(), 1);
        assert!(audit.iter().all(|a| a.client_id == "c1" && a.tool == "read_note"));
    }

    /// The main window asks the second wall's verdict on the paths of a call it runs before it uses them
    /// (`mcp_judge_paths`; review of R19, wave 2): the very check the answer meets, against the vault and the folders
    /// of that call — and only while the call waits. A folder link inside the granted folder that leads out of it is
    /// outside, so an answer built from what passed is never withheld for it.
    #[tokio::test]
    async fn the_main_window_hears_the_walls_verdict_on_a_running_calls_paths_and_only_while_it_runs() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        #[cfg(unix)]
        std::os::unix::fs::symlink(dir.path().join("vault/Private"), dir.path().join("vault/Projects/link")).unwrap();
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        let seen: Arc<Mutex<Option<(String, Judging)>>> = Arc::default();
        let kept = seen.clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            let state = handle.state::<McpState>();
            let judging = state.lock().judging.get(&id).cloned();
            *kept.lock().unwrap() = judging.map(|judging| (id.clone(), judging));
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(CallAnswer { content: "ok".into(), is_error: false, paths: vec!["Projects/a.md".into()], pending: None, declined: false });
            }
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok, "{reply:?}");
        initialize(&mut client).await;
        let answer = call(&mut client, 2, "Projects/a.md").await;
        assert_eq!(answer["result"]["isError"], false, "{answer}");
        let (id, judging) = seen.lock().unwrap().clone().expect("the call could be judged while it ran");
        assert_eq!(judging.folders, vec!["Projects".to_string()]);
        let paths: Vec<String> = ["Projects/a.md", "Projects", "Private/b.md", "projects/a.md", "Projects/link/b.md", " Projects/a.md", "Projects/missing.md"].iter().map(|p| p.to_string()).collect();
        let verdicts = judge_paths(judging, paths).await;
        // Where no link could be made here (Windows without rights), the folder is merely missing: inside.
        // Case-insensitive platforms (Windows, macOS) fold `projects` onto the granted `Projects` (paths.rs).
        let no_link = !cfg!(unix);
        let case_folds = !cfg!(target_os = "linux");
        assert_eq!(verdicts, vec![true, true, false, case_folds, no_link, false, true]);
        // Once the call is answered, nothing of it can be asked any more.
        assert!(!app.state::<McpState>().lock().judging.contains_key(&id));
        assert!(app.state::<McpState>().lock().judging.is_empty());
    }

    /// The settings show what holds at a call, not what the file says (review of R19, wave 2): a stored folder that
    /// grants nothing any more is not shown as granted, the leave to propose goes with the last one, and the user is
    /// told how many no longer count.
    #[test]
    fn the_settings_show_the_folders_that_hold_and_how_many_no_longer_count() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["Notes", " Notes", "Plain"] {
            std::fs::create_dir_all(dir.path().join(name)).unwrap();
        }
        let record = |id: &str| ClientRecord { id: id.into(), name: id.into(), program: "p".into(), secret_sha256: String::new(), created_at: String::new(), last_seen: String::new() };
        let mut grants = store::Grants::default();
        // Written by an older build: `/`, and a `Notes` that may stand for ` Notes`.
        grants.folders.insert("old".into(), vec!["/".into(), "Notes".into(), "Plain".into()]);
        grants.folders.insert("gone".into(), vec!["/".into()]);
        grants.writes.insert("gone".into());
        grants.grant("new", vec!["Notes".into()]);
        let views = client_views(vec![record("old"), record("gone"), record("new")], &grants, Some(dir.path()));
        assert_eq!((views[0].folders.clone(), views[0].stale), (vec!["Plain".to_string()], 2));
        assert_eq!((views[1].folders.clone(), views[1].stale, views[1].writes), (Vec::<String>::new(), 1, false));
        assert_eq!((views[2].folders.clone(), views[2].stale), (vec!["Notes".to_string()], 0));
        assert!(client_views(vec![record("new")], &grants, None)[0].folders.is_empty(), "no vault open, no folders");
    }

    #[tokio::test]
    async fn a_new_client_is_paired_once_and_keeps_its_secret() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        let app = mock_app(dir.path());
        // The main window's stand-in allows the first question with one folder.
        let handle = app.handle().clone();
        app.listen_any("mcp-pair", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            let state = handle.state::<McpState>();
            let pending = state.lock().pairing.take();
            if let Some((pending_id, tx)) = pending {
                assert_eq!(pending_id, id);
                let _ = tx.send(PairAnswer { allow: true, folders: vec!["Projects".into()], writes: false });
            }
        });
        let (reply, _client) = connect(&app, None).await;
        assert!(reply.ok);
        let secret = reply.secret.expect("a new client gets its secret once");
        let store = Store::new(dir.path().join("mcp"));
        let clients = store.clients();
        assert_eq!(clients.clients.len(), 1);
        assert!(!serde_json::to_string(&clients).unwrap().contains(&secret), "only the hash is kept");
        let id = clients.clients[0].id.clone();
        assert_eq!(store.grants("vault-key").folders[&id], vec!["Projects".to_string()], "granted as ticked (an unsafe folder is refused, never dropped: see the pairing test below)");
        assert!(!store.grants("vault-key").may_write(&id), "folders to read are no leave to propose changes");
        // The next start presents the secret: no question, no new secret.
        let (next, _) = connect(&app, Some(&secret)).await;
        assert!(next.ok && next.secret.is_none());
    }

    #[tokio::test]
    async fn the_pairing_answer_grants_proposing_only_when_it_says_so() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        app.listen_any("mcp-pair", move |_event| {
            let state = handle.state::<McpState>();
            let pending = state.lock().pairing.take();
            if let Some((_, tx)) = pending {
                let _ = tx.send(PairAnswer { allow: true, folders: vec!["Projects".into()], writes: true });
            }
        });
        let (reply, _client) = connect(&app, None).await;
        assert!(reply.ok);
        let store = Store::new(dir.path().join("mcp"));
        let id = store.clients().clients[0].id.clone();
        assert!(store.grants("vault-key").may_write(&id));
        assert!(!store.grants("another-vault").may_write(&id), "a grant is this vault's");
    }

    // --- stage 2: a client may propose changes (plan KI-Harness §17.3, P5-5) ---------------------------

    /// The main window's stand-in: keeps what was forwarded, answers a plan as waiting until the client
    /// comes back with the handle and its user's yes, and everything else as done.
    fn stand_in(app: &tauri::App<MockRuntime>) -> Arc<Mutex<Vec<serde_json::Value>>> {
        let seen: Arc<Mutex<Vec<serde_json::Value>>> = Arc::default();
        let log = seen.clone();
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            log.lock().unwrap().push(request.clone());
            let id = request["requestId"].as_str().unwrap().to_string();
            let tool = request["tool"].as_str().unwrap_or("").to_string();
            let path = request["args"]["path"].as_str().unwrap_or("").to_string();
            let plan = matches!(tool.as_str(), "rename_note" | "move_note" | "delete_note");
            let answer = if plan && request["handle"].is_null() {
                let pending = PendingPlan { handle: "h-0123456789abcdef".into(), message: "Confirm in Plainva:\u{7} rename a.".into() };
                CallAnswer { content: String::new(), is_error: false, paths: vec![path], pending: Some(pending), declined: false }
            } else if plan && request["answer"] != "accept" {
                CallAnswer { content: "The user did not allow this.".into(), is_error: true, paths: vec![], pending: None, declined: true }
            } else {
                CallAnswer { content: format!("{tool} done for {path}"), is_error: false, paths: vec![path], pending: None, declined: false }
            };
            let state = handle.state::<McpState>();
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(answer);
            }
        });
        seen
    }

    fn set_writes(dir: &std::path::Path, allowed: bool) {
        let store = Store::new(dir.join("mcp"));
        let mut grants = store.grants("vault-key");
        if allowed {
            grants.writes.insert("c1".into());
        } else {
            grants.writes.remove("c1");
        }
        store.save_grants("vault-key", &grants).unwrap();
    }

    /// A request as a client of the protocol 2026-07-28 sends it: there is no handshake, and what the
    /// client can do rides on every request.
    fn recent(id: u64, method: &str, mut params: serde_json::Value, asks_its_user: bool) -> serde_json::Value {
        let capabilities = if asks_its_user { serde_json::json!({ "elicitation": {} }) } else { serde_json::json!({}) };
        params["_meta"] = serde_json::json!({
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientInfo": { "name": "Test client", "version": "1" },
            "io.modelcontextprotocol/clientCapabilities": capabilities,
        });
        serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params })
    }

    async fn ask(client: &mut DuplexStream, request: serde_json::Value) -> serde_json::Value {
        send(client, request).await;
        serde_json::from_str(&line(client).await).unwrap()
    }

    fn names(list: &serde_json::Value) -> Vec<String> {
        list["result"]["tools"].as_array().map(|tools| tools.iter().map(|t| t["name"].as_str().unwrap_or("").to_string()).collect()).unwrap_or_default()
    }

    /// Sends a request and reads until its answer, past what the server tells meanwhile (a list that changed).
    async fn answer_to(client: &mut DuplexStream, request: serde_json::Value) -> serde_json::Value {
        let id = request["id"].clone();
        send(client, request).await;
        loop {
            let message: serde_json::Value = serde_json::from_str(&line(client).await).unwrap();
            if message["id"] == id {
                return message;
            }
        }
    }

    /// Every request but a call, each refused with `message` (the lists, the prompts, the resource).
    async fn refused_all(client: &mut DuplexStream, first: u64, message: &str) {
        let requests = [
            ("tools/list", serde_json::json!({})),
            ("prompts/list", serde_json::json!({})),
            ("prompts/get", serde_json::json!({ "name": "daily-orientation" })),
            ("resources/list", serde_json::json!({})),
            ("resources/read", serde_json::json!({ "uri": handler::FORMAT_URI })),
        ];
        for (offset, (method, params)) in requests.into_iter().enumerate() {
            let refused = answer_to(client, serde_json::json!({ "jsonrpc": "2.0", "id": first + offset as u64, "method": method, "params": params })).await;
            assert_eq!(refused["error"]["message"], message, "{method}: {refused}");
        }
    }

    /// Since rmcp 3.13 a `tools/call` is refused as invalid parameters (`-32602`) before it reaches Plainva when
    /// its `arguments`, `inputResponses` or `requestState` is `null`, or when it has no `params` at all; an omitted
    /// field or `{}` still goes on. Accepted on purpose (maintainer, 2026-12-18): `null` is not turned into `{}`
    /// here. For a tool with a required argument (`read_note`) a `null` used to reach the main window and come back
    /// as a tool error (`isError`); now it is the same protocol error. Which tools need no argument is held on the
    /// manifests (`mcpBridge.test.ts`); the two here stand in for them.
    #[tokio::test]
    async fn a_call_with_null_arguments_is_refused_and_an_omitted_or_empty_one_goes_on() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        {
            let state = app.state::<McpState>();
            let mut inner = state.lock();
            for name in ["get_recent", "get_tasks"] {
                inner.tools.push(ToolSpec {
                    name: name.into(),
                    description: format!("{name} of the vault"),
                    input_schema: serde_json::json!({ "type": "object", "properties": { "limit": { "type": "integer" } } }),
                    path_args: vec![],
                    kind: ToolKind::Read,
                    destructive: false,
                });
            }
            inner.tools.push(ToolSpec {
                name: "read_note".into(),
                description: "read_note of the vault".into(),
                input_schema: serde_json::json!({ "type": "object", "properties": { "path": { "type": "string" } }, "required": ["path"] }),
                path_args: vec!["path".into()],
                kind: ToolKind::Read,
                destructive: false,
            });
        }
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let mut id = 50;
        for tool in ["get_recent", "get_tasks", "read_note"] {
            for field in ["arguments", "inputResponses", "requestState"] {
                id += 1;
                let mut params = serde_json::json!({ "name": tool });
                params[field] = serde_json::Value::Null;
                send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params })).await;
                let (refused, _) = until_answer(&mut client, id).await;
                assert_eq!(refused["error"]["code"], -32602, "{tool} with null {field}: {refused}");
                assert!(refused["result"].is_null(), "{tool} with null {field}: {refused}");
                assert_eq!(seen.lock().unwrap().len(), 0, "a refused call never reaches the main window");
            }
        }
        id += 1;
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call" })).await;
        let (refused, _) = until_answer(&mut client, id).await;
        assert_eq!(refused["error"]["code"], -32602, "a call without params: {refused}");
        assert_eq!(seen.lock().unwrap().len(), 0, "a refused call never reaches the main window");
        let mut reached = 0;
        for tool in ["get_recent", "get_tasks"] {
            for params in [serde_json::json!({ "name": tool }), serde_json::json!({ "name": tool, "arguments": {} })] {
                id += 1;
                send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": params.clone() })).await;
                let (answer, _) = until_answer(&mut client, id).await;
                // Not refused by the protocol: the call was served (what the stand-in answers is not the point here).
                assert!(answer["error"].is_null() && answer["result"].is_object(), "{params}: {answer}");
                reached += 1;
                assert_eq!(seen.lock().unwrap().len(), reached, "{params} reaches the main window");
                let forwarded = seen.lock().unwrap().last().cloned().unwrap();
                assert_eq!(forwarded["tool"], tool, "{params}");
                assert_eq!(forwarded["args"], serde_json::json!({}), "{params}: no argument reaches the main window as none");
            }
        }
        assert_eq!(seen.lock().unwrap().len(), reached);
    }

    fn old_call(id: u64, tool: &str, path: &str) -> serde_json::Value {
        serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": tool, "arguments": { "path": path } } })
    }

    #[tokio::test]
    async fn a_tool_that_writes_exists_only_for_a_client_the_user_allowed() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;

        // Not allowed: a call by name finds no such tool — in the words of a tool that does not exist —,
        // and nothing reaches the main window.
        let refused = ask(&mut client, old_call(3, "propose_edit", "Projects/a.md")).await;
        assert_eq!(refused["result"]["isError"], true);
        assert_eq!(refused["result"]["content"][0]["text"], "There is no tool called propose_edit.");
        let unknown = ask(&mut client, old_call(4, "nonsense", "Projects/a.md")).await;
        assert_eq!(unknown["result"]["content"][0]["text"], "There is no tool called nonsense.");
        assert!(seen.lock().unwrap().is_empty());

        // Allowed in Plainva: the open connection gets the tool with its next list, and a call goes on with the grant.
        set_writes(dir.path(), true);
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/list" })).await;
        // A client of the older protocol could not come back with an answer: no plan is a tool of it.
        assert_eq!(names(&list), vec!["read_note", "propose_edit"]);
        assert_eq!(list["result"]["tools"][1]["annotations"]["readOnlyHint"], false);
        assert_eq!(list["result"]["tools"][1]["annotations"]["destructiveHint"], false);
        let done = ask(&mut client, old_call(6, "propose_edit", "Projects/a.md")).await;
        assert_eq!(done["result"]["isError"], false, "{done}");
        assert_eq!(done["result"]["content"][0]["text"], "propose_edit done for Projects/a.md");
        {
            let forwarded = seen.lock().unwrap();
            assert_eq!(forwarded.len(), 1);
            assert_eq!(forwarded[0]["writes"], true);
            assert_eq!(forwarded[0]["clientId"], "c1");
        }
        // Outside its folders a note does not exist for writing either.
        let outside = ask(&mut client, old_call(7, "propose_edit", "Private/b.md")).await;
        assert_eq!(outside["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        let plan = ask(&mut client, old_call(8, "rename_note", "Projects/a.md")).await;
        assert_eq!(plan["result"]["content"][0]["text"], "There is no tool called rename_note.");
        assert_eq!(seen.lock().unwrap().len(), 1);

        // Taken back: it holds at the very next call of the connection that is open.
        set_writes(dir.path(), false);
        let after = ask(&mut client, old_call(9, "propose_edit", "Projects/a.md")).await;
        assert_eq!(after["result"]["content"][0]["text"], "There is no tool called propose_edit.");
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    /// The next line a client reads: what the server sent first, a notification or an answer.
    async fn next(client: &mut DuplexStream) -> serde_json::Value {
        serde_json::from_str(&line(client).await).unwrap()
    }

    #[tokio::test]
    async fn a_session_hears_when_what_its_client_sees_changes_and_not_when_another_one_does() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        let init = initialize(&mut client).await;
        assert_eq!(init["result"]["capabilities"]["tools"]["listChanged"], true, "{init}");
        assert_eq!(init["result"]["capabilities"]["prompts"]["listChanged"], true, "{init}");
        let state = app.state::<McpState>();

        // Another client's grant is no news here: the next line is the answer to the next request.
        state.announce(ListChange::tools_of("c2"));
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await;
        assert_eq!(list["id"], 2, "{list}");
        assert!(!names(&list).contains(&"propose_edit".to_string()), "{list}");

        // This client may now propose changes: it hears that its tools changed, and its next list has them.
        state.set_writes(app.handle(), "c1", true).unwrap();
        assert_eq!(next(&mut client).await["method"], "notifications/tools/list_changed");
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/list" })).await;
        assert!(names(&list).contains(&"propose_edit".to_string()), "{list}");

        // The same grant once more changes nothing, and nothing is said; other folders that still read change nothing either.
        state.set_writes(app.handle(), "c1", true).unwrap();
        state.set_folders(app.handle(), "c1", &["Private".to_string()]).unwrap();
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 4, "method": "tools/list" })).await;
        assert_eq!(list["id"], 4, "{list}");

        // No folders left: no tools left, and the client hears it — as it hears its access taken back.
        state.set_folders(app.handle(), "c1", &[]).unwrap();
        assert_eq!(next(&mut client).await["method"], "notifications/tools/list_changed");
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 5, "method": "tools/list" })).await;
        assert!(names(&list).is_empty(), "{list}");
        state.revoke(app.handle(), "c1").unwrap();
        assert_eq!(next(&mut client).await["method"], "notifications/tools/list_changed");

        // The app's own prompts changed: every session hears it.
        state.announce(ListChange { tools: false, prompts: true, client: None });
        assert_eq!(next(&mut client).await["method"], "notifications/prompts/list_changed");
    }

    /// Another app, never paired, connecting while the test goes on: its hello is answered once the user is done.
    async fn connect_another(handle: tauri::AppHandle<MockRuntime>) -> (HelloReply, DuplexStream) {
        let (mut client, server) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve_connection(handle, server));
        let hello = Hello { v: HELLO_VERSION, client: "Another client".into(), version: "1".into(), program: "test".into(), secret: None };
        send(&mut client, serde_json::to_value(&hello).unwrap()).await;
        let reply = serde_json::from_str(&line(&mut client).await).unwrap();
        (reply, client)
    }

    #[tokio::test]
    async fn a_pairing_that_changes_what_a_connected_client_sees_is_told_to_its_other_connections() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let (reply, mut first) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut first).await;
        let state = app.state::<McpState>();
        // The user takes the folders back: the open connection hears it.
        state.set_folders(app.handle(), "c1", &[]).unwrap();
        assert_eq!(next(&mut first).await["method"], "notifications/tools/list_changed");

        // The same app starts a second connection; the user is asked again and allows a folder.
        let handle = app.handle().clone();
        app.listen_any("mcp-pair", move |_event| {
            let state = handle.state::<McpState>();
            let pending = state.lock().pairing.take();
            if let Some((_, tx)) = pending {
                let _ = tx.send(PairAnswer { allow: true, folders: vec!["Projects".into()], writes: false });
            }
        });
        let (second, _second_stream) = connect(&app, Some("s3cret")).await;
        assert!(second.ok);
        // The first connection reads again from its next list on: it is told so.
        assert_eq!(next(&mut first).await["method"], "notifications/tools/list_changed");
    }

    #[tokio::test]
    async fn a_vault_switch_ends_the_open_connections_and_the_question_that_waits() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        // The question waits as long as it does for a user — not the short wait of the other tests.
        *app.state::<McpState>().pair_timeout.lock().unwrap() = Some(Duration::from_secs(60));
        let (reply, mut open) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut open).await;

        // Another app asks; nobody answers yet.
        let asked = Arc::new(Mutex::new(Vec::<String>::new()));
        let ended = Arc::new(Mutex::new(Vec::<String>::new()));
        let (a, e) = (asked.clone(), ended.clone());
        app.listen_any("mcp-pair", move |event| a.lock().unwrap().push(event.payload().to_string()));
        // Whoever hears that the question ended may ask the state again: it is said once the state is let go.
        let handle = app.handle().clone();
        app.listen_any("mcp-pair-ended", move |event| {
            let waits = handle.state::<McpState>().lock().pairing.is_some();
            e.lock().unwrap().push(format!("{} waits:{waits}", event.payload()));
        });
        let waiting = tokio::spawn(connect_another(app.handle().clone()));
        for _ in 0..200 {
            if !asked.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(asked.lock().unwrap().len(), 1, "the question is asked");

        // The main window opens another vault — on a thread of its own: a state still held while the end of the question
        // is said fails the test instead of hanging it.
        let state = app.state::<McpState>();
        let other = VaultBinding { key: "other-key".into(), name: "Other".into(), root: dir.path().join("other").to_string_lossy().to_string() };
        let (tools, prompts) = (state.tools(), state.prompts());
        let handle = app.handle().clone();
        let (done, applied) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            handle.state::<McpState>().configure(&handle, true, Some(other), tools, prompts);
            let _ = done.send(());
        });
        applied.recv_timeout(Duration::from_secs(5)).expect("the settings are applied");

        // The question ends — in the main window too —, the app that asked is turned away, and no grant is kept for it.
        let (refused, _) = waiting.await.unwrap();
        assert!(!refused.ok);
        assert_eq!(refused.reason.as_deref(), Some("changed"));
        let heard = ended.lock().unwrap().clone();
        assert_eq!(heard.len(), 1, "the main window is told the question ended");
        assert!(heard[0].ends_with("waits:false"), "{heard:?}");
        let store = Store::new(dir.path().join("mcp"));
        assert_eq!(store.clients().clients.len(), 1, "nobody new was admitted");
        assert!(store.grants("other-key").folders.is_empty());
        // The connection that was open ends: it belonged to the vault that is gone.
        assert_eq!(line(&mut open).await, "");
    }

    #[tokio::test]
    async fn a_client_of_the_stateless_revision_hears_it_on_the_subscription_it_opened() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        let state = app.state::<McpState>();

        // Without a subscription a client of 2026-07-28 hears nothing: it has no session to hear it on.
        state.set_writes(app.handle(), "c1", true).unwrap();
        let list = ask(&mut client, recent(2, "tools/list", serde_json::json!({}), false)).await;
        assert_eq!(list["id"], 2, "{list}");
        // Since rmcp 3.15 every result to a client of 2026-07-28 says its type, as that revision asks; a client of an
        // earlier revision gets none (`an_answer_that_names_plainvas_folders_in_any_spelling_or_waits_where_no_plan_may_is_withheld`).
        assert_eq!(list["result"]["resultType"], "complete", "{list}");

        // It asks to hear what changes in its tools — and only that.
        send(&mut client, recent(7, "subscriptions/listen", serde_json::json!({ "notifications": { "toolsListChanged": true } }), false)).await;
        let acknowledged = next(&mut client).await;
        assert_eq!(acknowledged["method"], "notifications/subscriptions/acknowledged", "{acknowledged}");
        assert_eq!(acknowledged["params"]["notifications"]["toolsListChanged"], true, "{acknowledged}");
        assert!(acknowledged["params"]["notifications"]["promptsListChanged"].is_null(), "{acknowledged}");

        state.set_writes(app.handle(), "c1", false).unwrap();
        let heard = next(&mut client).await;
        assert_eq!(heard["method"], "notifications/tools/list_changed", "{heard}");
        assert_eq!(heard["params"]["_meta"]["io.modelcontextprotocol/subscriptionId"], 7, "{heard}");

        // What it did not ask for, and another client's change, are not sent: the next line is an answer.
        state.announce(ListChange { tools: false, prompts: true, client: None });
        state.announce(ListChange::tools_of("c2"));
        let list = ask(&mut client, recent(8, "tools/list", serde_json::json!({}), false)).await;
        assert_eq!(list["id"], 8, "{list}");

        // The client ends its subscription; what changes afterwards is not sent — whatever else comes before the next answer.
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": 7 } })).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        state.announce(ListChange::tools_of("c1"));
        send(&mut client, recent(9, "tools/list", serde_json::json!({}), false)).await;
        loop {
            let message = next(&mut client).await;
            assert_ne!(message["method"], "notifications/tools/list_changed", "{message}");
            if message["id"] == 9 {
                break;
            }
        }
    }

    /// A client's hello, as its helper sends it, on a task of its own: the answer comes once the user is done.
    async fn hello_from(handle: tauri::AppHandle<MockRuntime>, client: &str, secret: Option<&str>) -> (HelloReply, DuplexStream) {
        let (mut stream, server) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve_connection(handle, server));
        let hello = Hello { v: HELLO_VERSION, client: client.into(), version: "1".into(), program: "test".into(), secret: secret.map(str::to_string) };
        send(&mut stream, serde_json::to_value(&hello).unwrap()).await;
        let reply = serde_json::from_str(&line(&mut stream).await).unwrap();
        (reply, stream)
    }

    /// Waits until the main window is asked, then answers as the user would: allowed, with one folder.
    async fn allow_when_asked(state: &McpState) {
        for _ in 0..400 {
            if state.lock().pairing.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        let pending = state.lock().pairing.take();
        let (_, tx) = pending.expect("the user is asked");
        let _ = tx.send(PairAnswer { allow: true, folders: vec!["Projects".into()], writes: false });
    }

    #[tokio::test]
    async fn what_the_user_changes_while_another_app_is_asked_stays_as_they_changed_it() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        *app.state::<McpState>().pair_timeout.lock().unwrap() = Some(Duration::from_secs(60));
        let state = app.state::<McpState>();
        // Another app asks to read; while the question waits, the user removes the paired client.
        let waiting = tokio::spawn(hello_from(app.handle().clone(), "Another client", None));
        for _ in 0..400 {
            if state.lock().pairing.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        state.revoke(app.handle(), "c1").unwrap();
        allow_when_asked(&state).await;
        let (reply, _stream) = waiting.await.unwrap();
        assert!(reply.ok, "{reply:?}");
        // The answer brings the new app in, and nothing back that the user took away meanwhile.
        let store = Store::new(dir.path().join("mcp"));
        let names: Vec<String> = store.clients().clients.into_iter().map(|c| c.name).collect();
        assert_eq!(names, ["Another client"]);
        let grants = store.grants("vault-key");
        assert!(!grants.folders.contains_key("c1"), "{:?}", grants.folders);
        assert_eq!(grants.folders.len(), 1);
    }

    #[tokio::test]
    async fn a_client_the_user_removed_while_it_was_asked_again_is_turned_away_and_not_brought_back() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        *app.state::<McpState>().pair_timeout.lock().unwrap() = Some(Duration::from_secs(60));
        let state = app.state::<McpState>();
        // The paired client reads nothing in this vault any more: it is asked again when it comes.
        state.set_folders(app.handle(), "c1", &[]).unwrap();
        let waiting = tokio::spawn(hello_from(app.handle().clone(), "Test client", Some("s3cret")));
        for _ in 0..400 {
            if state.lock().pairing.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        // While it is asked, the user removes it — and then allows the question that was still open.
        state.revoke(app.handle(), "c1").unwrap();
        allow_when_asked(&state).await;
        let (reply, _stream) = waiting.await.unwrap();
        assert_eq!(reply, HelloReply::refuse("changed"));
        let store = Store::new(dir.path().join("mcp"));
        assert!(store.clients().clients.is_empty(), "nobody was brought back");
        assert!(store.grants("vault-key").folders.is_empty());
    }

    #[tokio::test]
    async fn a_vault_switch_ends_a_connection_wherever_it_is() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        // Admitted, and silent since: its handshake has not begun.
        let (reply, mut silent) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        // Serving, with a subscription open.
        let (reply, mut listening) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        send(&mut listening, recent(7, "subscriptions/listen", serde_json::json!({ "notifications": { "toolsListChanged": true } }), false)).await;
        assert_eq!(next(&mut listening).await["method"], "notifications/subscriptions/acknowledged");

        let state = app.state::<McpState>();
        let other = VaultBinding { key: "other-key".into(), name: "Other".into(), root: dir.path().join("other").to_string_lossy().to_string() };
        state.configure(app.handle(), true, Some(other), state.tools(), state.prompts());
        assert_eq!(line(&mut silent).await, "");
        // The subscription is answered as ended, and nothing else comes before the connection closes.
        loop {
            let message = line(&mut listening).await;
            if message.is_empty() {
                break;
            }
            let message: serde_json::Value = serde_json::from_str(&message).unwrap();
            assert_eq!(message["id"], 7, "{message}");
        }
    }

    #[tokio::test]
    async fn a_hello_still_on_its_way_when_the_server_is_switched_off_is_turned_away_and_stays_so() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        // Taken while the server was on; its hello has not arrived.
        let (mut client, server) = tokio::io::duplex(1 << 16);
        tokio::spawn(serve_connection(app.handle().clone(), server));
        tokio::time::sleep(Duration::from_millis(20)).await;
        let here = state.lock().vault.clone();
        state.configure(app.handle(), false, here.clone(), state.tools(), state.prompts());
        // On again with the same vault: the connection belonged to the moment before, and nothing brings that back.
        state.configure(app.handle(), true, here, state.tools(), state.prompts());
        let reply: HelloReply = serde_json::from_str(&line(&mut client).await).unwrap();
        assert_eq!(reply, HelloReply::refuse("changed"));
        assert_eq!(line(&mut client).await, "");
    }

    #[tokio::test]
    async fn a_connection_taken_after_the_server_was_switched_off_admits_nobody() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        // The listener that was ending took one more connection.
        let here = state.lock().vault.clone();
        state.configure(app.handle(), false, here, state.tools(), state.prompts());
        let (reply, _client) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("changed"));
        assert!(Store::new(dir.path().join("mcp")).audit("vault-key").is_empty(), "nothing was read");
    }

    #[tokio::test]
    async fn a_call_names_its_vault_and_one_under_way_when_another_vault_opens_is_answered_by_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let client = ClientRecord { id: "c1".into(), name: "Test client".into(), program: "test".into(), secret_sha256: String::new(), created_at: "0".into(), last_seen: "0".into() };
        let generation = state.generation();
        // The main window hears the call — with the vault it is for — and the user opens another before it answers.
        let named = Arc::new(Mutex::new(Vec::<String>::new()));
        let n = named.clone();
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            n.lock().unwrap().push(request["vaultKey"].as_str().unwrap_or_default().to_string());
            let state = handle.state::<McpState>();
            let other = VaultBinding { key: "other-key".into(), name: "Other".into(), root: "other".into() };
            state.configure(&handle, true, Some(other), state.tools(), state.prompts());
        });
        let extra = || CallExtra { writes: false, handle: None, answer: None };
        let args = serde_json::json!({ "path": "Projects/a.md" });
        let folders = vec!["Projects".to_string()];
        let from = CallFrom { client: &client, vault_key: "vault-key", generation, root: dir.path() };
        let answer = state.forward_call(app.handle(), from, "read_note", args.clone(), &folders, extra()).await;
        assert_eq!(answer.err().as_deref(), Some(CHANGED), "the call is no longer waited for");
        assert_eq!(named.lock().unwrap().as_slice(), ["vault-key"]);
        // A call of that connection after the switch is not handed on at all.
        let from = CallFrom { client: &client, vault_key: "vault-key", generation, root: dir.path() };
        let again = state.forward_call(app.handle(), from, "read_note", args, &folders, extra()).await;
        assert_eq!(again.err().as_deref(), Some(CHANGED));
        assert_eq!(named.lock().unwrap().len(), 1, "the main window never heard of it");
    }

    #[tokio::test]
    async fn what_a_call_found_is_withheld_when_another_vault_opened_while_it_ran() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            let state = handle.state::<McpState>();
            // The main window answers from the vault the call names …
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(CallAnswer { content: "text of Projects/a.md".into(), is_error: false, paths: vec!["Projects/a.md".into()], pending: None, declined: false });
            }
            // … and the user opens another vault before the answer is on its way to the client.
            let other = VaultBinding { key: "other-key".into(), name: "Other".into(), root: "other".into() };
            state.configure(&handle, true, Some(other), state.tools(), state.prompts());
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": { "name": "read_note", "arguments": { "path": "Projects/a.md" } } })).await;
        // Whatever comes before the connection closes, it is not what the call found.
        loop {
            let message = line(&mut client).await;
            if message.is_empty() {
                break;
            }
            assert!(!message.contains("text of"), "{message}");
        }
        let audit = Store::new(dir.path().join("mcp")).audit("vault-key");
        assert_eq!(audit.len(), 1, "{audit:?}");
        assert!(!audit[0].ok, "{audit:?}");
    }

    /// Switches the server off and waits until the listener is gone with its socket: a test leaves nothing behind.
    async fn switched_off(app: &tauri::App<MockRuntime>) {
        let state = app.state::<McpState>();
        let vault = state.lock().vault.clone();
        state.configure(app.handle(), false, vault, state.tools(), state.prompts());
        let _free = state.endpoint.lock().await;
    }

    /// An endpoint for one test alone: no other test and no Plainva running on this computer shares it.
    fn test_endpoint() -> String {
        format!("pv-test-{}", store::new_id().unwrap())
    }

    #[cfg(windows)]
    type Endpoint = tokio::net::windows::named_pipe::NamedPipeClient;
    #[cfg(unix)]
    type Endpoint = tokio::net::UnixStream;

    /// The endpoint as the helper reaches it.
    async fn reach(endpoint: &str) -> Endpoint {
        for _ in 0..200 {
            #[cfg(windows)]
            let attempt = tokio::net::windows::named_pipe::ClientOptions::new().open(format!(r"\\.\pipe\{endpoint}"));
            #[cfg(unix)]
            let attempt = tokio::net::UnixStream::connect(listener::socket_path(endpoint).unwrap()).await;
            if let Ok(stream) = attempt {
                return stream;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("nothing listens at {endpoint}");
    }

    /// The paired client's hello at the endpoint, as the helper sends it.
    async fn hello_at(endpoint: &str) -> (HelloReply, Endpoint) {
        let mut stream = reach(endpoint).await;
        let hello = Hello { v: HELLO_VERSION, client: "Test client".into(), version: "1".into(), program: "test".into(), secret: Some("s3cret".into()) };
        send(&mut stream, serde_json::to_value(&hello).unwrap()).await;
        let reply = serde_json::from_str(&line(&mut stream).await).unwrap();
        (reply, stream)
    }

    /// Waits until a listener holds the endpoint.
    async fn until_listening(state: &McpState) {
        for _ in 0..200 {
            if state.listening() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("no listener took the endpoint");
    }

    #[tokio::test]
    async fn the_server_listens_through_a_vault_switch_and_again_once_it_is_switched_off_and_on() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let endpoint = test_endpoint();
        let (tools, prompts) = (state.tools(), state.prompts());
        let here = state.lock().vault.clone();
        let other = Some(VaultBinding { key: "other-key".into(), name: "Other".into(), root: dir.path().join("other").to_string_lossy().to_string() });
        let configure = |enabled: bool, vault: &Option<VaultBinding>| state.configure(app.handle(), enabled, vault.clone(), tools.clone(), prompts.clone());

        assert!(configure(true, &here), "a listener is due");
        state.start_listener(app.handle(), endpoint.clone());
        until_listening(&state).await;
        let (reply, mut first) = hello_at(&endpoint).await;
        assert!(reply.ok, "{reply:?}");
        initialize(&mut first).await;

        // Another vault: the open connection ends — it was admitted for the vault that is gone —, and the listener stays.
        assert!(!configure(true, &other), "no listener is due: the one there stays");
        assert_eq!(line(&mut first).await, "");
        assert!(state.listening());
        assert!(!configure(true, &here));
        let (reply, mut second) = hello_at(&endpoint).await;
        assert!(reply.ok, "the listener serves the vault open now: {reply:?}");
        initialize(&mut second).await;

        // Switched off and on while that app is connected: its connection ends, and once the app has let go, the server
        // listens again — on Windows the pipe name is free only then.
        assert!(!configure(false, &here));
        assert!(!state.listening());
        assert!(configure(true, &here), "a listener is due again");
        state.start_listener(app.handle(), endpoint.clone());
        assert_eq!(line(&mut second).await, "");
        drop(second);
        until_listening(&state).await;
        let (reply, third) = hello_at(&endpoint).await;
        assert!(reply.ok, "the server listens again: {reply:?}");
        drop(third);
        switched_off(&app).await;
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn the_server_never_serves_beside_another_program_at_its_pipe_name_and_takes_the_name_once_it_is_free() {
        use tokio::net::windows::named_pipe::ServerOptions;
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let endpoint = test_endpoint();
        // Another program holds the name.
        let other_program = ServerOptions::new().first_pipe_instance(true).create(format!(r"\\.\pipe\{endpoint}")).unwrap();
        let here = state.lock().vault.clone();
        assert!(state.configure(app.handle(), true, here, state.tools(), state.prompts()));
        state.start_listener(app.handle(), endpoint.clone());
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(!state.listening(), "nothing is served beside it");
        assert!(state.lock().listener.is_some(), "the listener waits for the name");

        drop(other_program);
        until_listening(&state).await;
        let (reply, client) = hello_at(&endpoint).await;
        assert!(reply.ok, "{reply:?}");
        drop(client);
        switched_off(&app).await;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_listener_that_cannot_take_its_socket_is_not_counted_as_running_and_the_next_settings_start_another() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let endpoint = test_endpoint();
        // Something else lies where the socket goes.
        let path = listener::socket_path(&endpoint).unwrap();
        std::fs::write(&path, "no socket").unwrap();
        let (tools, prompts) = (state.tools(), state.prompts());
        let here = state.lock().vault.clone();
        assert!(state.configure(app.handle(), true, here.clone(), tools.clone(), prompts.clone()));
        state.start_listener(app.handle(), endpoint.clone());
        for _ in 0..200 {
            if state.lock().listener.is_none() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(state.lock().listener.is_none(), "the listener stopped");
        assert!(!state.listening());

        // Once the path is free, the next settings that keep the server on start a listener, and it listens.
        std::fs::remove_file(&path).unwrap();
        assert!(state.configure(app.handle(), true, here, tools, prompts), "a listener is due again");
        state.start_listener(app.handle(), endpoint.clone());
        until_listening(&state).await;
        let (reply, client) = hello_at(&endpoint).await;
        assert!(reply.ok, "{reply:?}");
        drop(client);
        switched_off(&app).await;
        assert!(!path.exists(), "the socket went with its listener");
    }

    #[tokio::test]
    async fn what_the_user_takes_back_holds_on_a_connection_that_is_open() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let inside = call(&mut client, 2, "Projects/a.md").await;
        assert_eq!(inside["result"]["isError"], false, "{inside}");

        // Other folders, chosen in Plainva: the connection reads those from its next call on, and the old ones no more.
        let store = Store::new(dir.path().join("mcp"));
        let mut grants = store.grants("vault-key");
        grants.folders.insert("c1".into(), vec!["Private".into()]);
        store.save_grants("vault-key", &grants).unwrap();
        let old = call(&mut client, 3, "Projects/a.md").await;
        assert_eq!(old["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        let new = call(&mut client, 4, "Private/b.md").await;
        assert_eq!(new["result"]["isError"], false, "{new}");
        assert_eq!(seen.lock().unwrap().last().unwrap()["folders"], serde_json::json!(["Private"]));

        // Revoked: nothing is read any more, nothing reaches the main window, and no tool is listed.
        store.revoke("c1").unwrap();
        let gone = call(&mut client, 5, "Private/b.md").await;
        assert_eq!(gone["result"]["isError"], true);
        assert_eq!(gone["result"]["content"][0]["text"], handler::NO_ACCESS);
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 6, "method": "tools/list" })).await;
        assert!(names(&list).is_empty(), "{list}");
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[tokio::test]
    async fn a_plan_is_carried_out_only_by_the_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        let rename = |state: Option<&str>, responses: Option<serde_json::Value>| {
            let mut params = serde_json::json!({ "name": "rename_note", "arguments": { "path": "Projects/a.md" } });
            if let Some(state) = state {
                params["requestState"] = serde_json::json!(state);
            }
            if let Some(responses) = responses {
                params["inputResponses"] = responses;
            }
            params
        };
        let yes = || Some(serde_json::json!({ "confirm": { "action": "accept", "content": {} } }));

        let list = ask(&mut client, recent(1, "tools/list", serde_json::json!({}), true)).await;
        assert_eq!(names(&list), vec!["read_note", "propose_edit", "rename_note", "move_note", "delete_note"], "{list}");
        assert_eq!(list["result"]["tools"][2]["annotations"]["destructiveHint"], false);
        assert_eq!(list["result"]["tools"][4]["annotations"]["destructiveHint"], true);

        // A client that cannot ask its own user has no way to come back with an answer: no plan is a tool of it.
        let mute = ask(&mut client, recent(2, "tools/list", serde_json::json!({}), false)).await;
        assert_eq!(names(&mute), vec!["read_note", "propose_edit"]);
        let refused = ask(&mut client, recent(3, "tools/call", rename(None, None), false)).await;
        assert_eq!(refused["result"]["content"][0]["text"], "There is no tool called rename_note.");
        assert!(seen.lock().unwrap().is_empty());

        // First call: the user is asked in Plainva, the client is told that input is required — nothing is done.
        let first = ask(&mut client, recent(4, "tools/call", rename(None, None), true)).await;
        assert_eq!(first["result"]["resultType"], "input_required", "{first}");
        assert_eq!(first["result"]["requestState"], "h-0123456789abcdef");
        let note = &first["result"]["inputRequests"]["confirm"];
        assert_eq!(note["method"], "elicitation/create", "{first}");
        // The sentence for the client's own user carries no control character.
        assert_eq!(note["params"]["message"], "Confirm in Plainva:  rename a.");
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert!(seen.lock().unwrap()[0]["handle"].is_null());

        // Coming back with the state alone is not having asked: told again, and the main window hears nothing.
        let bare = ask(&mut client, recent(5, "tools/call", rename(Some("h-0123456789abcdef"), None), true)).await;
        assert_eq!(bare["result"]["resultType"], "input_required", "{bare}");
        assert_eq!(bare["result"]["requestState"], "h-0123456789abcdef");
        assert_eq!(seen.lock().unwrap().len(), 1);

        // A state this side never handed out is none.
        let forged = ask(&mut client, recent(6, "tools/call", rename(Some("../../x"), yes()), true)).await;
        assert_eq!(forged["result"]["content"][0]["text"], handler::NOT_WAITING, "{forged}");
        assert_eq!(seen.lock().unwrap().len(), 1);

        // With its user's answer the call goes on, carrying the handle and the answer — which the main window judges.
        let second = ask(&mut client, recent(7, "tools/call", rename(Some("h-0123456789abcdef"), yes()), true)).await;
        assert_eq!(second["result"]["isError"], false, "{second}");
        assert_eq!(second["result"]["content"][0]["text"], "rename_note done for Projects/a.md");
        {
            let forwarded = seen.lock().unwrap();
            assert_eq!(forwarded.len(), 2);
            assert_eq!(forwarded[1]["handle"], "h-0123456789abcdef");
            assert_eq!(forwarded[1]["answer"], "accept");
        }

        // The client's own user said no: the main window is told, and the audit says so.
        let mut delete = serde_json::json!({ "name": "delete_note", "arguments": { "path": "Projects/a.md" } });
        delete["requestState"] = serde_json::json!("h-0123456789abcdef");
        delete["inputResponses"] = serde_json::json!({ "confirm": { "action": "decline" } });
        let declined = ask(&mut client, recent(8, "tools/call", delete, true)).await;
        assert_eq!(declined["result"]["isError"], true, "{declined}");
        assert_eq!(seen.lock().unwrap()[2]["answer"], "decline");

        // A move names its target: a folder outside the client's is no place, and the vault itself only
        // for a client that was given all of it.
        let to = |folder: &str| serde_json::json!({ "name": "move_note", "arguments": { "path": "Projects/a.md", "folder": folder } });
        let outside = ask(&mut client, recent(9, "tools/call", to("Private"), true)).await;
        assert_eq!(outside["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        let root = ask(&mut client, recent(10, "tools/call", to(""), true)).await;
        assert_eq!(root["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        assert_eq!(seen.lock().unwrap().len(), 3);

        let audit = Store::new(dir.path().join("mcp")).audit("vault-key");
        let said: Vec<(&str, bool, Option<&str>)> = audit.iter().map(|a| (a.tool.as_str(), a.ok, a.note.as_deref())).collect();
        assert!(said.contains(&("rename_note", false, Some("asked"))), "{said:?}");
        assert!(said.contains(&("rename_note", true, None)), "{said:?}");
        assert!(said.contains(&("delete_note", false, Some("declined"))), "{said:?}");
    }

    // --- R19 (stability plan, finding S18): admission, scope, paths, writes and robustness ---------------

    /// The client may read the whole vault: no folder check hides what the path rules decide.
    fn grant_all(dir: &std::path::Path) {
        let store = Store::new(dir.join("mcp"));
        let mut grants = store.grants("vault-key");
        grants.folders.insert("c1".into(), vec![String::new()]);
        store.save_grants("vault-key", &grants).unwrap();
    }

    /// Plainva's own folders in the test vault, with something worth reading in them.
    fn internal_folders(dir: &std::path::Path) {
        for folder in [".plainva/sync", ".agent", ".pvws", ".obsidian", ".trash", "node_modules"] {
            std::fs::create_dir_all(dir.join("vault").join(folder)).unwrap();
        }
        std::fs::write(dir.join("vault/.plainva/sync/keyfile.json"), "key").unwrap();
        std::fs::write(dir.join("vault/.agent/policy.yml"), "write: direct").unwrap();
    }

    /// Records every question about a client, answering none.
    fn questions(app: &tauri::App<MockRuntime>) -> Arc<Mutex<Vec<serde_json::Value>>> {
        let asked: Arc<Mutex<Vec<serde_json::Value>>> = Arc::default();
        let log = asked.clone();
        app.listen_any("mcp-pair", move |event| log.lock().unwrap().push(serde_json::from_str(event.payload()).unwrap()));
        asked
    }

    /// Records every forwarded call, answering none: a main window that has not come back yet.
    fn silent_main(app: &tauri::App<MockRuntime>) -> Arc<Mutex<Vec<serde_json::Value>>> {
        let seen: Arc<Mutex<Vec<serde_json::Value>>> = Arc::default();
        let log = seen.clone();
        app.listen_any("mcp-call", move |event| log.lock().unwrap().push(serde_json::from_str(event.payload()).unwrap()));
        seen
    }

    /// Answers one forwarded call as the main window does (`mcp_call_answer`): a call nobody waits for is no error.
    fn answer_call(app: &tauri::App<MockRuntime>, request_id: &str, answer: CallAnswer) {
        let tx = app.state::<McpState>().lock().calls.remove(request_id);
        if let Some(tx) = tx {
            let _ = tx.send(answer);
        }
    }

    fn text(content: &str, paths: Vec<String>) -> CallAnswer {
        CallAnswer { content: content.into(), is_error: false, paths, pending: None, declined: false }
    }

    /// Reads lines until the answer to `id` comes; returns it and the lines before it (bounded).
    async fn until_answer(client: &mut DuplexStream, id: u64) -> (serde_json::Value, Vec<serde_json::Value>) {
        let mut before = Vec::new();
        for _ in 0..40 {
            let raw = line(client).await;
            assert!(!raw.is_empty(), "the connection ended before the answer to {id}");
            let message: serde_json::Value = serde_json::from_str(&raw).unwrap();
            if message["id"] == id {
                return (message, before);
            }
            before.push(message);
        }
        panic!("no answer to {id}");
    }

    /// Waits, at most `within`, until no call waits for the main window any more.
    async fn until_no_call_waits(state: &McpState, within: Duration) -> bool {
        let start = Instant::now();
        while start.elapsed() < within {
            if state.lock().calls.is_empty() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        state.lock().calls.is_empty()
    }

    /// Waits until the main window heard of `count` calls.
    async fn until_heard(seen: &Arc<Mutex<Vec<serde_json::Value>>>, count: usize) {
        for _ in 0..500 {
            if seen.lock().unwrap().len() >= count {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        panic!("the main window heard of {} calls, not {count}", seen.lock().unwrap().len());
    }

    #[tokio::test]
    async fn a_server_nobody_switched_on_listens_for_nobody_and_admits_nobody() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        // The state as the app starts with it: off (ADR 0030), no vault, no tools.
        let app = mock_builder().manage(McpState::default()).build(mock_context(noop_assets())).unwrap();
        let state = app.state::<McpState>();
        *state.store_dir.lock().unwrap() = Some(dir.path().join("mcp"));
        assert!(!state.listening());
        let (reply, _client) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("changed"), "a paired client is not admitted while the server is off");
        // Settings that keep it off start no listener, whatever vault and tools they name.
        let here = Some(VaultBinding { key: "vault-key".into(), name: "Vault".into(), root: dir.path().join("vault").to_string_lossy().to_string() });
        let tools = mock_app(dir.path()).state::<McpState>().tools();
        assert!(!state.configure(app.handle(), false, here, tools, Vec::new()), "no listener is due");
        assert!(state.lock().listener.is_none());
        assert!(!state.listening());
        let (reply, _client) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("changed"));
        assert!(Store::new(dir.path().join("mcp")).audit("vault-key").is_empty(), "nothing was read");
    }

    #[tokio::test]
    async fn a_wrong_secret_admits_nothing_and_borrows_no_grant() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "right");
        let app = mock_app(dir.path());
        let asked = questions(&app);
        let seen = silent_main(&app);
        // The paired client's name with another secret — and with none: never the paired client, only a question.
        for secret in [Some("wrong"), None] {
            let (reply, mut client) = connect(&app, secret).await;
            assert_eq!(reply, HelloReply::refuse("denied"), "{secret:?}");
            let _ = client.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\"}\n").await;
            assert_eq!(line(&mut client).await, "", "the connection is closed");
        }
        // The first was asked about as a stranger; the second fell into the quiet time after the first refusal.
        {
            let asked = asked.lock().unwrap();
            assert_eq!(asked.len(), 1, "{asked:?}");
            assert_eq!(asked[0]["known"], false);
        }
        let store = Store::new(dir.path().join("mcp"));
        assert_eq!(store.clients().clients.len(), 1, "nobody was added");
        assert_eq!(store.grants("vault-key").folders.len(), 1);
        assert!(seen.lock().unwrap().is_empty());
        assert!(store.audit("vault-key").is_empty());
    }

    #[tokio::test]
    async fn a_client_of_one_vault_reads_nothing_in_another_until_the_user_says_so_there() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        std::fs::create_dir_all(dir.path().join("other/Projects")).unwrap();
        let other = VaultBinding { key: "other-key".into(), name: "Other".into(), root: dir.path().join("other").to_string_lossy().to_string() };
        state.configure(app.handle(), true, Some(other), state.tools(), state.prompts());
        let asked = questions(&app);
        let seen = silent_main(&app);
        let (reply, _client) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("denied"), "its folders are those of the other vault");
        {
            let asked = asked.lock().unwrap();
            assert_eq!(asked.len(), 1);
            assert_eq!(asked[0]["known"], true, "it is asked for folders of the vault open now");
        }
        let store = Store::new(dir.path().join("mcp"));
        assert!(store.grants("other-key").folders.is_empty(), "nothing was granted in the other vault");
        assert_eq!(store.grants("vault-key").folders["c1"], vec!["Projects".to_string()], "its own vault's grant stays");
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn one_question_at_a_time_and_the_next_app_hears_that_plainva_is_busy() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        let app = mock_app(dir.path());
        *app.state::<McpState>().pair_timeout.lock().unwrap() = Some(Duration::from_secs(60));
        let asked = questions(&app);
        let first = tokio::spawn(connect_another(app.handle().clone()));
        for _ in 0..500 {
            if !asked.lock().unwrap().is_empty() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let (reply, _second) = connect(&app, None).await;
        assert_eq!(reply, HelloReply::refuse("busy"));
        // The user says no to the first: it is turned away, and nobody was kept — whatever else the answer names.
        let pending = app.state::<McpState>().lock().pairing.take();
        let (_, tx) = pending.expect("the first question waits");
        let _ = tx.send(PairAnswer { allow: false, folders: vec!["Projects".into()], writes: true });
        let (reply, _) = first.await.unwrap();
        assert_eq!(reply, HelloReply::refuse("denied"));
        assert!(Store::new(dir.path().join("mcp")).clients().clients.is_empty());
    }

    #[tokio::test]
    async fn a_hello_that_is_none_is_turned_away_at_once() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let hello = |v: u32| format!("{}\n", serde_json::json!({ "v": v, "client": "Test client", "version": "1", "program": "test", "secret": "s3cret" }));
        let cases: Vec<(Vec<u8>, &str)> = vec![
            (b"not json\n".to_vec(), "invalid"),
            (b"{\"v\":1}\n".to_vec(), "invalid"),
            (b"\n".to_vec(), "invalid"),
            (hello(HELLO_VERSION + 1).into_bytes(), "version"),
            // A line longer than any hello, without its end: read up to the bound, never further.
            (vec![b'x'; HELLO_MAX_BYTES * 4], "invalid"),
        ];
        for (bytes, reason) in cases {
            let (mut client, server) = tokio::io::duplex(1 << 16);
            tokio::spawn(serve_connection(app.handle().clone(), server));
            let started = Instant::now();
            client.write_all(&bytes).await.unwrap();
            let reply: HelloReply = serde_json::from_str(&line(&mut client).await).unwrap();
            assert_eq!(reply, HelloReply::refuse(reason));
            assert!(started.elapsed() < Duration::from_secs(5), "answered at once");
            assert_eq!(line(&mut client).await, "", "and closed");
        }
        // A client that leaves before its hello is complete leaves nothing behind.
        let (mut client, server) = tokio::io::duplex(1 << 16);
        let served = tokio::spawn(serve_connection(app.handle().clone(), server));
        client.write_all(b"{\"v\":1,").await.unwrap();
        drop(client);
        tokio::time::timeout(Duration::from_secs(5), served).await.expect("the connection ends").unwrap();
        assert!(Store::new(dir.path().join("mcp")).audit("vault-key").is_empty());
    }

    #[tokio::test]
    async fn no_spelling_of_a_path_outside_the_vault_or_into_plainvas_folders_reaches_the_main_window() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        internal_folders(dir.path());
        pair(dir.path(), "s3cret");
        grant_all(dir.path());
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let absolute = dir.path().join("vault/Projects/a.md").to_string_lossy().to_string();
        let mut id = 10;
        for path in [
            ".plainva/sync/keyfile.json", ".Plainva/sync/keyfile.json", ".PLAINVA/sync/keyfile.json", ".plainva./sync/keyfile.json",
            ".plainva /sync/keyfile.json", "PLAINV~1/sync/keyfile.json", ".agent/policy.yml", ".Agent/policy.yml", "AGENT~1/policy.yml",
            ".pvws/genesis", ".obsidian/workspace.json", ".trash/old.md", "node_modules/x.md", "Node_Modules/x.md", "Projects/.agent/policy.yml",
            "../outside.md", "Projects/../../outside.md", "Projects/./a.md", "/etc/passwd", "C:/Windows/win.ini", "C:x.md",
            "\\\\server\\share\\x.md", "Projects\\a.md", "Projects/a.md:hidden", "Projects/a.md::$DATA", "Projects/aux.md", "Projects/NUL",
            // (`Projects/a.md ` is no longer here: white space at either end is trimmed as the web view trims it, and the
            // trimmed spelling is what goes on — `the_main_window_gets_the_very_spelling_the_wall_checked`.)
            "CON", "Projects/a.md.", "Projects/a. /b.md", "", " ", "Projects//a.md", absolute.as_str(),
        ] {
            for tool in ["read_note", "propose_edit", "delete_note"] {
                id += 1;
                let answer = ask(&mut client, old_call(id, tool, path)).await;
                let refused = answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_string();
                assert!(refused == handler::NOT_AVAILABLE || refused == handler::UNUSUAL_NAME || refused.starts_with("There is no tool"), "{tool} {path:?}: {answer}");
                assert_eq!(answer["result"]["isError"], true, "{tool} {path:?}");
            }
        }
        // The same names as the place a note would go.
        for folder in [".plainva", "PLAINV~1", ".agent", "../x", "/tmp", "Projects/aux", "node_modules"] {
            id += 1;
            let request = serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": "propose_edit", "arguments": { "path": "Projects/a.md", "folder": folder } } });
            let answer = ask(&mut client, request).await;
            let refused = answer["result"]["content"][0]["text"].as_str().unwrap_or_default().to_string();
            assert!(refused == handler::NOT_AVAILABLE || refused == handler::UNUSUAL_NAME, "{folder:?}: {answer}");
        }
        // A path that is no text is no path.
        let odd = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 900, "method": "tools/call", "params": { "name": "read_note", "arguments": { "path": 7 } } })).await;
        assert_eq!(odd["result"]["content"][0]["text"], handler::NOT_AVAILABLE, "{odd}");
        assert!(seen.lock().unwrap().is_empty(), "the main window heard of none of them: {:?}", seen.lock().unwrap());
        // The note itself, as the control: it is read.
        let fine = ask(&mut client, old_call(901, "read_note", "Projects/a.md")).await;
        assert_eq!(fine["result"]["isError"], false, "{fine}");
        assert_eq!(seen.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn an_answer_that_names_plainvas_folders_in_any_spelling_or_waits_where_no_plan_may_is_withheld() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        internal_folders(dir.path());
        pair(dir.path(), "s3cret");
        grant_all(dir.path());
        let app = mock_app(dir.path());
        // A broken web-view gate: each path argument stands for what its answer then names.
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            let path = request["args"]["path"].as_str().unwrap_or("").to_string();
            let answer = match path.as_str() {
                "Projects/one.md" => text("secret", vec![".plainva/sync/keyfile.json".into()]),
                "Projects/two.md" => text("secret", vec!["PLAINV~1/sync/keyfile.json".into()]),
                "Projects/three.md" => text("secret", vec!["node_modules/x.md".into()]),
                "Projects/four.md" => text("secret", vec!["../outside.md".into()]),
                // A path an answer names is judged as it stands: a trim does not make ` Projects` the granted folder.
                "Projects/five.md" => text("secret", vec![" Projects/a.md".into()]),
                // A tool that reads cannot wait for the user: a web view that says it does has lost its way.
                _ => CallAnswer { content: "secret".into(), is_error: false, paths: vec![path], pending: Some(PendingPlan { handle: "h-0123456789abcdef".into(), message: "m".into() }), declined: false },
            };
            let state = handle.state::<McpState>();
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(answer);
            }
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        // `PLAINV~1` is Plainva's folder by its second name on Windows; elsewhere nothing has that name, an answer that
        // names it reaches nothing (`real_inside_answer`), and the case is Windows's alone.
        // Grown only on Windows (the short-name case below): elsewhere it stays as it is.
        #[cfg_attr(not(windows), allow(unused_mut, clippy::useless_vec))]
        let mut cases = vec![(2, "Projects/one.md"), (4, "Projects/three.md"), (5, "Projects/four.md"), (6, "Projects/a.md"), (7, "Projects/five.md")];
        // Only where the volume keeps short names (asked, not assumed).
        #[cfg(windows)]
        match paths::tests::short_name(&dir.path().join("vault").join(".plainva")) {
            Some(alias) if alias.eq_ignore_ascii_case("PLAINV~1") => cases.push((3, "Projects/two.md")),
            Some(alias) => eprintln!("skipped: `.plainva` is {alias} here, not PLAINV~1"),
            None => eprintln!("skipped: the volume of the temporary folder keeps no short names"),
        }
        for (id, path) in cases.iter().copied() {
            let answer = call(&mut client, id, path).await;
            assert_eq!(answer["result"]["isError"], true, "{path}: {answer}");
            assert!(!answer.to_string().contains("secret"), "{path}: {answer}");
            assert!(answer["result"]["resultType"].is_null(), "{path}: {answer}");
        }
        let audit = Store::new(dir.path().join("mcp")).audit("vault-key");
        assert_eq!(audit.len(), cases.len());
        assert!(audit.iter().all(|entry| !entry.ok && entry.note.is_none()), "{audit:?}");
    }

    #[tokio::test]
    async fn a_request_state_on_a_tool_that_reads_or_proposes_carries_nothing_to_the_main_window() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        for (id, tool) in [(1, "read_note"), (2, "propose_edit")] {
            let mut params = serde_json::json!({ "name": tool, "arguments": { "path": "Projects/a.md" } });
            params["requestState"] = serde_json::json!("h-0123456789abcdef");
            params["inputResponses"] = serde_json::json!({ "confirm": { "action": "accept" } });
            let answer = ask(&mut client, recent(id, "tools/call", params, true)).await;
            assert_eq!(answer["result"]["isError"], false, "{answer}");
        }
        let forwarded = seen.lock().unwrap();
        assert_eq!(forwarded.len(), 2);
        // Only a plan carries a handle and an answer: a yes the client brings approves nothing of a tool that is none.
        assert!(forwarded.iter().all(|request| request["handle"].is_null() && request["answer"].is_null()), "{forwarded:?}");
        assert_eq!(forwarded[0]["writes"], false, "a tool that reads is forwarded without leave to write");
        assert_eq!(forwarded[1]["writes"], true);
    }

    #[tokio::test]
    async fn messages_that_are_none_are_answered_and_the_connection_goes_on() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let long_name = format!("{{\"jsonrpc\":\"2.0\",\"id\":8,\"method\":\"tools/call\",\"params\":{{\"name\":\"{}\"}}}}", "x".repeat(100_000));
        for garbage in [
            "not json at all",
            "{",
            "[]",
            "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\"}",
            "{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":5}}",
            "{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{\"name\":\"read_note\",\"arguments\":[1,2]}}",
            "{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"no/such/method\"}",
            "{\"jsonrpc\":\"2.0\",\"id\":6,\"method\":\"resources/read\",\"params\":{\"uri\":\"file:///etc/passwd\"}}",
            "{\"jsonrpc\":\"2.0\",\"id\":7,\"method\":\"prompts/get\",\"params\":{\"name\":\"nonsense\"}}",
            long_name.as_str(),
        ] {
            client.write_all(format!("{garbage}\n").as_bytes()).await.unwrap();
        }
        send(&mut client, old_call(99, "read_note", "Projects/a.md")).await;
        let (fine, before) = until_answer(&mut client, 99).await;
        assert_eq!(fine["result"]["isError"], false, "{fine}");
        // What came before it answered a request that was none, or said what was wrong — never a result of the vault.
        assert!(before.iter().all(|message| message["error"].is_object() || message["result"]["isError"] == true), "{before:?}");
        assert!(!before.iter().any(|message| message.to_string().contains("text of")), "{before:?}");
        assert_eq!(seen.lock().unwrap().len(), 1, "only the call that was one reached the main window");
    }

    #[tokio::test]
    async fn a_message_longer_than_the_bound_is_dropped_and_the_connection_goes_on() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        // 17 MiB in one line: more than any message the transport keeps (16 MiB), sent while the answers are read.
        let (mut reading, mut writing) = tokio::io::split(client);
        let writer = tokio::spawn(async move {
            let head = b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"read_note\",\"arguments\":{\"path\":\"";
            writing.write_all(head).await.unwrap();
            let chunk = vec![b'a'; 1 << 20];
            for _ in 0..17 {
                writing.write_all(&chunk).await.unwrap();
            }
            writing.write_all(b"\"}}}\n").await.unwrap();
            send(&mut writing, old_call(3, "read_note", "Projects/a.md")).await;
            writing
        });
        let mut answers = Vec::new();
        loop {
            let raw = line(&mut reading).await;
            assert!(!raw.is_empty(), "the connection ended: {answers:?}");
            let message: serde_json::Value = serde_json::from_str(&raw).unwrap();
            let done = message["id"] == 3;
            answers.push(message);
            if done || answers.len() > 5 {
                break;
            }
        }
        let _writing = writer.await.unwrap();
        let last = answers.last().unwrap();
        assert_eq!(last["id"], 3, "{answers:?}");
        assert_eq!(last["result"]["isError"], false, "{last}");
        assert_eq!(seen.lock().unwrap().len(), 1, "the oversized call never reached the main window");
    }

    #[tokio::test]
    async fn a_call_its_client_cancels_or_leaves_is_seen_through_and_recorded_as_what_it_did() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let seen = silent_main(&app);
        let audit = || Store::new(dir.path().join("mcp")).audit("vault-key");

        // Cancelled by the client while the main window works on it. The main window cannot be stopped mid-call: the
        // call is waited for, and the audit says what it did, not that it was refused.
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        send(&mut client, old_call(2, "read_note", "Projects/a.md")).await;
        until_heard(&seen, 1).await;
        send(&mut client, serde_json::json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": 2 } })).await;
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert_eq!(state.lock().calls.len(), 1, "the cancelled call still waits for what the main window does");
        let first = seen.lock().unwrap()[0]["requestId"].as_str().unwrap().to_string();
        answer_call(&app, &first, text("text of Projects/a.md", vec!["Projects/a.md".into()]));
        assert!(until_no_call_waits(&state, Duration::from_secs(1)).await);
        // The connection goes on.
        send(&mut client, old_call(3, "read_note", "Projects/a.md")).await;
        until_heard(&seen, 2).await;
        let second = seen.lock().unwrap()[1]["requestId"].as_str().unwrap().to_string();
        answer_call(&app, &second, text("text of Projects/a.md", vec!["Projects/a.md".into()]));
        let (answer, _) = until_answer(&mut client, 3).await;
        assert_eq!(answer["result"]["isError"], false, "{answer}");

        // The client goes away while a call waits: the call is seen through as well, and nothing of it is kept.
        send(&mut client, old_call(4, "read_note", "Projects/a.md")).await;
        until_heard(&seen, 3).await;
        drop(client);
        let third = seen.lock().unwrap()[2]["requestId"].as_str().unwrap().to_string();
        answer_call(&app, &third, text("text of Projects/a.md", vec!["Projects/a.md".into()]));
        assert!(until_no_call_waits(&state, Duration::from_secs(1)).await);
        for _ in 0..100 {
            if audit().len() >= 3 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let audit = audit();
        assert_eq!(audit.iter().filter(|entry| entry.ok).count(), 3, "every call that ran is recorded as having run: {audit:?}");
    }

    #[tokio::test]
    async fn a_call_whose_main_window_never_answers_is_let_go_when_its_time_is_up() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let seen = silent_main(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        send(&mut client, old_call(2, "read_note", "Projects/a.md")).await;
        until_heard(&seen, 1).await;
        let (answer, _) = until_answer(&mut client, 2).await;
        assert_eq!(answer["result"]["content"][0]["text"], "Plainva did not answer in time.", "{answer}");
        assert!(state.lock().calls.is_empty());
    }

    #[tokio::test]
    async fn calls_under_way_at_once_each_get_their_own_answer() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        std::fs::write(dir.path().join("vault/Projects/b.md"), "b").unwrap();
        let app = mock_app(dir.path());
        let seen = silent_main(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        send(&mut client, old_call(2, "read_note", "Projects/a.md")).await;
        send(&mut client, old_call(3, "read_note", "Projects/b.md")).await;
        until_heard(&seen, 2).await;
        // The main window answers the second first.
        let requests = seen.lock().unwrap().clone();
        for request in requests.iter().rev() {
            let path = request["args"]["path"].as_str().unwrap().to_string();
            answer_call(&app, request["requestId"].as_str().unwrap(), text(&format!("text of {path}"), vec![path]));
        }
        let mut got = std::collections::BTreeMap::new();
        for _ in 0..2 {
            let message = next(&mut client).await;
            got.insert(message["id"].as_u64().unwrap(), message["result"]["content"][0]["text"].as_str().unwrap().to_string());
        }
        assert_eq!(got[&2], "text of Projects/a.md");
        assert_eq!(got[&3], "text of Projects/b.md");
    }

    /// While the encrypted workspace of the vault is not open on this device, nothing of it goes to any app (wave 2,
    /// § 3.2): every request is refused in words — a list, the prompts, the resource, a call —, locked as locked and
    /// without a key here as that; the main window is not asked; a new connection is told at its hello. A call whose
    /// answer reaches the server after the workspace was locked answers nothing, also where it was unlocked again
    /// before the answer came (round 10 of the review: only the lock's epoch tells that one). Open again, the same
    /// connection answers again, without a restart.
    #[tokio::test]
    async fn a_closed_workspace_answers_nothing_and_the_same_connection_answers_again_once_open() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        let asked = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = asked.clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let state = handle.state::<McpState>();
            let path = request["args"]["path"].as_str().unwrap_or("").to_string();
            // The main window has its answer and hands it in, as `mcp_call_answer` does; the lock comes in between.
            let tx = state.lock().calls.remove(request["requestId"].as_str().unwrap()).expect("a call waits for its answer");
            match count.fetch_add(1, std::sync::atomic::Ordering::SeqCst) {
                0 => state.set_locked(&handle, Some(Closed::Locked)),
                1 => {
                    state.set_locked(&handle, Some(Closed::Locked));
                    state.set_locked(&handle, None);
                }
                _ => {}
            }
            let _ = tx.send(CallAnswer { content: format!("text of {path}"), is_error: false, paths: vec![path], pending: None, declined: false });
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        // 1. Locked after the main window answered, before the answer was handed on.
        let running = answer_to(&mut client, old_call(2, "read_note", "Projects/a.md")).await;
        assert_eq!(running["result"]["content"][0]["text"], LOCKED, "{running}");
        assert_eq!(running["result"]["isError"], true, "{running}");
        refused_all(&mut client, 3, LOCKED).await;
        let again = answer_to(&mut client, old_call(8, "read_note", "Projects/a.md")).await;
        assert_eq!(again["result"]["content"][0]["text"], LOCKED, "{again}");
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 1, "the main window is not asked while it is locked");
        let (reply, _other) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("locked"));
        // 2. No key for the workspace on this device: told as that, not as locked.
        app.state::<McpState>().set_locked(app.handle(), Some(Closed::NoKey));
        refused_all(&mut client, 9, NO_KEY).await;
        let without = answer_to(&mut client, old_call(14, "read_note", "Projects/a.md")).await;
        assert_eq!(without["result"]["content"][0]["text"], NO_KEY, "{without}");
        let (reply, _third) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("no-key"));
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 1);
        // 3. Open again. A call during which it was locked and opened again before its answer came answers nothing.
        app.state::<McpState>().set_locked(app.handle(), None);
        let between = answer_to(&mut client, old_call(15, "read_note", "Projects/a.md")).await;
        assert_eq!(between["result"]["content"][0]["text"], LOCKED, "{between}");
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 2);
        // 4. And the next is answered, on the same connection.
        let list = answer_to(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 16, "method": "tools/list" })).await;
        assert!(names(&list).contains(&"read_note".to_string()), "{list}");
        let open = answer_to(&mut client, old_call(17, "read_note", "Projects/a.md")).await;
        assert_eq!(open["result"]["content"][0]["text"], "text of Projects/a.md", "{open}");
        assert!(app.state::<McpState>().lock().calls.is_empty());
    }

    #[tokio::test]
    async fn a_vault_closed_while_a_call_runs_ends_the_connection_and_the_next_hello_finds_no_vault() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let state = handle.state::<McpState>();
            // The user closes the vault while the main window looks.
            state.configure(&handle, true, None, state.tools(), state.prompts());
            let tx = state.lock().calls.remove(request["requestId"].as_str().unwrap());
            assert!(tx.is_none(), "a call of a vault that closed is not waited for");
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        send(&mut client, old_call(2, "read_note", "Projects/a.md")).await;
        loop {
            let message = line(&mut client).await;
            if message.is_empty() {
                break;
            }
            assert!(!message.contains("text of"), "{message}");
        }
        let (reply, _client) = connect(&app, Some("s3cret")).await;
        assert_eq!(reply, HelloReply::refuse("no-vault"));
        assert!(app.state::<McpState>().lock().calls.is_empty());
    }

    #[tokio::test]
    async fn a_panic_while_the_state_was_held_does_not_take_the_server_down() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        // Something panicked while it held the state and the store's lock: both are poisoned.
        let handle = app.handle().clone();
        let panicked = std::thread::spawn(move || {
            let state = handle.state::<McpState>();
            let _inner = state.inner.lock().unwrap();
            let _edits = state.store_edits.lock().unwrap();
            panic!("a panic while the state was held");
        })
        .join();
        assert!(panicked.is_err());
        let state = app.state::<McpState>();
        assert!(state.inner.is_poisoned() && state.store_edits.is_poisoned());
        // The server goes on: it admits, reads and keeps its audit.
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok, "{reply:?}");
        initialize(&mut client).await;
        let answer = call(&mut client, 2, "Projects/a.md").await;
        assert_eq!(answer["result"]["isError"], false, "{answer}");
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert_eq!(Store::new(dir.path().join("mcp")).audit("vault-key").len(), 1);
    }

    // --- R19 after the independent review: one spelling end to end ---------------------------------------------

    /// A folder link as the platform makes one without rights: a symlink on Unix, a junction on Windows.
    fn link_folder(target: &std::path::Path, link: &std::path::Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        {
            let made = std::process::Command::new("cmd").arg("/C").arg("mklink").arg("/J").arg(link).arg(target).output().unwrap();
            assert!(made.status.success(), "{}", String::from_utf8_lossy(&made.stderr));
        }
    }

    #[tokio::test]
    async fn the_main_window_gets_the_very_spelling_the_wall_checked() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let sent = [
            ("\u{a0}Projects/a.md\u{3000}", "Projects/a.md"),
            ("\u{feff}./Projects/a.md ", "Projects/a.md"),
            ("Projects/Cafe\u{301}.md", "Projects/Caf\u{e9}.md"),
            ("Projects/a.md\r\n", "Projects/a.md"),
        ];
        for (id, (raw, checked)) in sent.iter().enumerate() {
            let answer = ask(&mut client, old_call(10 + id as u64, "propose_edit", raw)).await;
            assert_eq!(answer["result"]["isError"], false, "{raw:?}: {answer}");
            assert_eq!(seen.lock().unwrap().last().unwrap()["args"]["path"], *checked, "{raw:?}");
        }
        // A folder argument the same way.
        let request = serde_json::json!({ "jsonrpc": "2.0", "id": 30, "method": "tools/call", "params": { "name": "propose_edit", "arguments": { "path": "Projects/a.md", "folder": "Projects\u{2009}" } } });
        let answer = ask(&mut client, request).await;
        assert_eq!(answer["result"]["isError"], false, "{answer}");
        assert_eq!(seen.lock().unwrap().last().unwrap()["args"]["folder"], "Projects");
    }

    /// The review's sequence: `Projects` is granted with leave to propose, `Projects/private` is a link to `Private`,
    /// which is not. White space the web view trims made the wall check a place that does not exist.
    #[tokio::test]
    async fn a_folder_named_with_white_space_the_web_view_trims_is_judged_where_it_leads() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        link_folder(&dir.path().join("vault").join("Private"), &dir.path().join("vault").join("Projects").join("private"));
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let mut id = 40;
        for folder in ["Projects/private\u{a0}", "Projects/private\u{3000}", "\u{feff}Projects/private", "Projects/private\u{2028}", " Projects/private", "Projects/private"] {
            id += 1;
            let request = serde_json::json!({ "jsonrpc": "2.0", "id": id, "method": "tools/call", "params": { "name": "propose_edit", "arguments": { "path": "Projects/a.md", "folder": folder } } });
            let answer = ask(&mut client, request).await;
            assert_eq!(answer["result"]["content"][0]["text"], handler::NOT_AVAILABLE, "{folder:?}: {answer}");
        }
        for path in [" .plainva/sync/keyfile.json", "\u{feff}.agent/policy.yml", " node_modules/x.md", "\u{a0}.plainva/sync/keyfile.json"] {
            id += 1;
            let answer = ask(&mut client, old_call(id, "read_note", path)).await;
            assert_eq!(answer["result"]["content"][0]["text"], handler::NOT_AVAILABLE, "{path:?}: {answer}");
        }
        assert!(seen.lock().unwrap().is_empty(), "{:?}", seen.lock().unwrap());
    }

    #[tokio::test]
    async fn a_new_name_of_unusual_shape_is_refused_and_the_client_is_told_why() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let mut id = 60;
        for path in ["Projects/Draft~1/new.md", "Projects/NOTES~2.MD", "Projects/aux.md", "Projects/aux/new.md", "Projects/COM1"] {
            id += 1;
            let answer = ask(&mut client, old_call(id, "propose_edit", path)).await;
            assert_eq!(answer["result"]["content"][0]["text"], handler::UNUSUAL_NAME, "{path}: {answer}");
        }
        // Outside the client's folders the name says nothing: the place is no place.
        let answer = ask(&mut client, old_call(80, "propose_edit", "Private/Draft~1/new.md")).await;
        assert_eq!(answer["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        assert!(seen.lock().unwrap().is_empty());
        // Where the vault holds exactly that name, it is used (on Windows no file can be called so).
        #[cfg(unix)]
        {
            std::fs::create_dir_all(dir.path().join("vault/Projects/Draft~1")).unwrap();
            let answer = ask(&mut client, old_call(81, "propose_edit", "Projects/Draft~1/new.md")).await;
            assert_eq!(answer["result"]["isError"], false, "{answer}");
        }
    }

    /// After a confirmed deletion, rename or move of a note of unusual shape, the answer names the old path: the
    /// client and the audit are told what happened.
    #[tokio::test]
    async fn an_action_on_a_note_of_unusual_shape_that_went_through_is_reported_as_such() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        let app = mock_app(dir.path());
        let handle = app.handle().clone();
        app.listen_any("mcp-call", move |event| {
            let request: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
            let id = request["requestId"].as_str().unwrap().to_string();
            // The note `Projects/a~1.md` was deleted in Plainva; the answer names where it was.
            let answer = text("Deleted Projects/a~1.md.", vec!["Projects/a~1.md".into()]);
            let state = handle.state::<McpState>();
            let tx = state.lock().calls.remove(&id);
            if let Some(tx) = tx {
                let _ = tx.send(answer);
            }
        });
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let answer = call(&mut client, 2, "Projects/a.md").await;
        assert_eq!(answer["result"]["isError"], false, "{answer}");
        assert_eq!(answer["result"]["content"][0]["text"], "Deleted Projects/a~1.md.");
        let audit = Store::new(dir.path().join("mcp")).audit("vault-key");
        assert!(audit.last().is_some_and(|entry| entry.ok), "{audit:?}");
    }

    #[tokio::test]
    async fn a_client_holding_a_list_from_before_the_workspace_was_sealed_is_refused_at_the_call() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok);
        initialize(&mut client).await;
        let list = ask(&mut client, serde_json::json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" })).await;
        assert!(names(&list).contains(&"propose_edit".to_string()));
        // The workspace is sealed: the web view registers only the tools that read (`configureMcp`, sealed).
        let state = app.state::<McpState>();
        let reading: Vec<ToolSpec> = state.tools().into_iter().filter(|tool| tool.kind == ToolKind::Read).collect();
        let here = state.lock().vault.clone();
        state.configure(app.handle(), true, here, reading, state.prompts());
        assert_eq!(next(&mut client).await["method"], "notifications/tools/list_changed");
        let refused = ask(&mut client, old_call(3, "propose_edit", "Projects/a.md")).await;
        assert_eq!(refused["result"]["content"][0]["text"], "There is no tool called propose_edit.", "{refused}");
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_folder_the_rules_refuse_is_refused_with_the_request_and_nothing_is_dropped() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        pair(dir.path(), "s3cret");
        set_writes(dir.path(), true);
        let app = mock_app(dir.path());
        let state = app.state::<McpState>();
        let store = Store::new(dir.path().join("mcp"));
        for folders in [vec!["node_modules".to_string()], vec!["Projects".to_string(), ".plainva".to_string()], vec!["../x".to_string()]] {
            let refused = state.set_folders(app.handle(), "c1", &folders);
            assert!(refused.is_err(), "{folders:?}");
            assert_eq!(store.grants("vault-key").folders["c1"], vec!["Projects".to_string()], "the grant stays as it was");
            assert!(store.grants("vault-key").may_write("c1"), "and so does the leave to propose");
        }
        // A folder whose name a trim would change is not trimmed into another folder: refused as well.
        for folders in [vec![" Private".to_string()], vec!["Private ".to_string()], vec!["Private\u{a0}".to_string()]] {
            assert!(state.set_folders(app.handle(), "c1", &folders).is_err(), "{folders:?}");
            assert_eq!(store.grants("vault-key").folders["c1"], vec!["Projects".to_string()]);
        }
        state.set_folders(app.handle(), "c1", &["Private".to_string()]).unwrap();
        assert_eq!(store.grants("vault-key").folders["c1"], vec!["Private".to_string()]);
    }

    /// The review's sequence for the pairing: the vault has `Notes` and ` Notes`, the user ticks ` Notes`. It must
    /// not become a grant of `Notes`, and a folder that cannot be granted is no silent drop either.
    #[tokio::test]
    async fn a_pairing_answer_with_a_folder_that_cannot_be_granted_as_it_stands_admits_nobody() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        std::fs::create_dir_all(dir.path().join("vault/Notes")).unwrap();
        std::fs::write(dir.path().join("vault/Notes/n.md"), "n").unwrap();
        let app = mock_app(dir.path());
        for ticked in [vec![" Notes".to_string()], vec!["Notes ".to_string()], vec!["Projects".to_string(), ".plainva".to_string()], vec!["Projects".to_string(), "../Evil".to_string()], vec!["Cafe\u{301}".to_string()]] {
            let handle = app.handle().clone();
            let answer = ticked.clone();
            let id = app.listen_any("mcp-pair", move |_event| {
                let state = handle.state::<McpState>();
                let pending = state.lock().pairing.take();
                if let Some((_, tx)) = pending {
                    let _ = tx.send(PairAnswer { allow: true, folders: answer.clone(), writes: true });
                }
            });
            let (reply, _client) = connect_another(app.handle().clone()).await;
            app.unlisten(id);
            assert_eq!(reply, HelloReply::refuse("invalid"), "{ticked:?}");
            let store = Store::new(dir.path().join("mcp"));
            assert!(store.clients().clients.is_empty(), "{ticked:?}: nobody was kept");
            assert!(store.grants("vault-key").folders.is_empty(), "{ticked:?}: nothing was granted");
        }
        // The command the dialog answers through says why (and the question stays open for another answer).
        assert!(paths::grant_folders(&[" Notes".to_string()]).unwrap_err().contains(" Notes"));
    }

    /// A grants file 0.8.7 wrote may name a folder the rules now refuse: it is read as it was written — nothing
    /// lost from the file, nothing widened — and only the folder that can never be named reads nothing.
    #[tokio::test]
    async fn grants_written_by_an_older_build_are_neither_lost_nor_widened() {
        let dir = tempfile::tempdir().unwrap();
        vault(dir.path());
        std::fs::create_dir_all(dir.path().join("vault/node_modules")).unwrap();
        std::fs::write(dir.path().join("vault/node_modules/x.md"), "x").unwrap();
        pair(dir.path(), "s3cret");
        let old = r#"{"folders":{"c1":["Projects","node_modules"," Notes"]},"writes":["c1"]}"#;
        std::fs::write(dir.path().join("mcp").join("grants-vault-key.json"), old).unwrap();
        let app = mock_app(dir.path());
        let seen = stand_in(&app);
        let (reply, mut client) = connect(&app, Some("s3cret")).await;
        assert!(reply.ok, "{reply:?}");
        initialize(&mut client).await;
        let inside = call(&mut client, 2, "Projects/a.md").await;
        assert_eq!(inside["result"]["isError"], false, "{inside}");
        let internal = call(&mut client, 3, "node_modules/x.md").await;
        assert_eq!(internal["result"]["content"][0]["text"], handler::NOT_AVAILABLE);
        let private = call(&mut client, 4, "Private/b.md").await;
        assert_eq!(private["result"]["content"][0]["text"], handler::NOT_AVAILABLE, "no folder widens to another");
        let notes = call(&mut client, 5, " Notes/x.md").await;
        assert_eq!(notes["result"]["content"][0]["text"], handler::NOT_AVAILABLE, "` Notes` is not `Notes`");
        assert_eq!(seen.lock().unwrap().len(), 1);
        let after = std::fs::read_to_string(dir.path().join("mcp").join("grants-vault-key.json")).unwrap();
        assert_eq!(after, old, "the file is as the older build wrote it");
    }
}
