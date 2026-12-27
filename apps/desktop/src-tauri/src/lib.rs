use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

mod acp;
mod ai_egress;
mod ai_web;
mod mcp;
mod mcp_client;
mod app_identity;
mod at_once;
mod atomic_write;
mod checked_fs;
mod backup;
mod db_batch;
mod db_tx;
mod index_read;
mod embedding;
mod linux_appimage;
#[cfg(target_os = "macos")]
mod macos_spellcheck;
mod macos_eventkit;
#[cfg(target_os = "linux")]
mod linux_spellcheck;
mod leave;
mod device_clock;
mod header_lines;
mod mail_imap;
mod mail_pool;
mod clipboard_read;
mod mail_smtp;
mod mail_sieve;
mod model_store;
mod note_links;
mod print_native;
mod sync_upload;
mod tray;
mod unzip;
mod vault_walk;
mod vault_watch;
mod window_state;
mod window_retire;

mod secure_store;
mod session;

// --- Google OAuth loopback redirect listener (ADR 0006, phase 5.1 G2) ---
//
// NOTE (maintainer): NOT compiled or run in the AI harness (no cargo). The PKCE/token
// logic lives in @plainva/core (DriveAuth, G1, unit-tested); this only receives the
// browser redirect on 127.0.0.1. Flow: the frontend calls `oauth_loopback_start` to bind
// an ephemeral port and build redirect_uri = http://127.0.0.1:<port>, opens the system
// browser to the auth URL, then calls `oauth_loopback_wait` which accepts a single
// connection, extracts ?code=&state=, replies with a small HTML page and returns them.
// Verify natively (single-connection accept, timeout, URL-decoding of the code).

/// Native OAuth loopback state.
///
/// `listener` holds the bound socket between `oauth_loopback_start` and
/// `oauth_loopback_wait`. `cancel` is the abort flag of the CURRENT (or most
/// recently started) wait loop: setting it to `true` makes the accept-loop
/// return early instead of idling until the timeout. This lets a NEW
/// authorization attempt tear down a previous, abandoned one (e.g. the user
/// closed the browser tab without granting access) so its port and blocking
/// thread are released — otherwise a fixed-port provider (Dropbox) would stay
/// unreachable for the full timeout.
struct OAuthLoopback {
    listener: Mutex<Option<TcpListener>>,
    cancel: Mutex<Option<Arc<AtomicBool>>>,
}

#[derive(serde::Serialize, Debug)]
struct OAuthResult {
    code: String,
    state: Option<String>,
    /// Who the answer says it is from (RFC 9207), where it says so. The
    /// sign-in to an MCP server checks it natively (src/mcp_client/oauth.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    iss: Option<String>,
    /// The provider's error, only for a caller that asked to be told (see
    /// `oauth_loopback_wait`); `code` is empty then.
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

fn url_decode(s: &str) -> String {
    // Byte-based on purpose: slicing the &str (`&s[i+1..i+3]`) would panic on
    // multi-byte UTF-8 directly after a '%'. Query strings are attacker-ish
    // input here (any local process can hit the loopback port).
    let bytes = s.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let decoded = std::str::from_utf8(&bytes[i + 1..i + 3])
                    .ok()
                    .and_then(|h| u8::from_str_radix(h, 16).ok());
                match decoded {
                    Some(b) => {
                        out.push(b);
                        i += 3;
                    }
                    None => {
                        out.push(bytes[i]);
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Extracts a query parameter from the HTTP request's first line
/// ("GET /?code=...&state=... HTTP/1.1").
fn extract_query_param(request: &str, key: &str) -> Option<String> {
    let first_line = request.lines().next()?;
    let path_and_query = first_line.split_whitespace().nth(1)?;
    let query = path_and_query.split('?').nth(1)?;
    for pair in query.split('&') {
        let mut it = pair.splitn(2, '=');
        let k = it.next()?;
        if k == key {
            return Some(url_decode(it.next().unwrap_or("")));
        }
    }
    None
}

/// Binds a loopback listener and returns the bound port so the caller can build
/// `redirect_uri = http://127.0.0.1:<port>` before opening the browser.
///
/// `port` is optional: `None` binds an ephemeral port (Google/Microsoft accept any
/// loopback port). Providers that require an EXACTLY registered redirect URI
/// (Dropbox) pass their fixed port; a bind failure (port already in use) surfaces
/// as an error string for the UI.
#[tauri::command]
fn oauth_loopback_start(
    state: tauri::State<'_, OAuthLoopback>,
    port: Option<u16>,
) -> Result<u16, String> {
    // Abort a previous wait loop that is still running (e.g. an earlier login the
    // user abandoned in the browser). It releases its socket + blocking thread
    // once it observes the flag, which frees a fixed port for a retry.
    if let Some(prev) = state.cancel.lock().map_err(|e| e.to_string())?.take() {
        prev.store(true, Ordering::SeqCst);
    }
    let listener = TcpListener::bind(("127.0.0.1", port.unwrap_or(0))).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    *state.listener.lock().map_err(|e| e.to_string())? = Some(listener);
    *state.cancel.lock().map_err(|e| e.to_string())? = Some(Arc::new(AtomicBool::new(false)));
    Ok(port)
}

/// Aborts a running `oauth_loopback_wait` (N1/S1).
///
/// The flag itself has existed since the freeze fix — `oauth_loopback_start`
/// sets it to release the socket of an abandoned login before it rebinds. What
/// was missing is a way to reach it from OUTSIDE. Without that, closing the
/// consent tab left the app spinning for the full three minutes with no way to
/// stop it: the wait is on a worker thread so the UI stays alive, but the
/// dialog has nothing to say and nothing to offer.
///
/// Idempotent on purpose. Nothing pending is not an error — the redirect may
/// have landed a moment before the user reached for Cancel, and answering that
/// with a failure would put an error in front of a login that just succeeded.
#[tauri::command]
fn oauth_loopback_cancel(state: tauri::State<'_, OAuthLoopback>) -> Result<(), String> {
    abort_oauth_loopback(&state)
}

/// The body of `oauth_loopback_cancel`, free of Tauri's command wrapper so it
/// can be exercised directly.
fn abort_oauth_loopback(state: &OAuthLoopback) -> Result<(), String> {
    if let Some(flag) = state.cancel.lock().map_err(|e| e.to_string())?.take() {
        flag.store(true, Ordering::SeqCst);
    }
    // Drop the listener too: the waiting thread owns its own copy, but a start
    // that never got a wait would otherwise hold the port until the next start.
    state.listener.lock().map_err(|e| e.to_string())?.take();
    Ok(())
}

/// Waits (up to `timeout_secs`) for the single OAuth redirect, returns the code + state.
///
/// `async` on purpose: the accept-loop can block for the whole timeout when the
/// user abandons the browser login. A synchronous command would run that busy
/// wait on the MAIN thread and freeze the entire WebView UI (Tauri runs non-async
/// commands on the main thread) — which reads as a crash. `spawn_blocking` moves
/// the wait onto a blocking worker so the UI stays responsive throughout.
///
/// `report_errors` hands a provider's error redirect back as a RESULT (with
/// its `state` and `iss`) instead of a failure: the sign-in to an MCP server
/// has to check who answered before it believes even an error.
#[tauri::command]
async fn oauth_loopback_wait(
    state: tauri::State<'_, OAuthLoopback>,
    timeout_secs: u64,
    report_errors: Option<bool>,
) -> Result<OAuthResult, String> {
    // Take the listener and clone the cancel flag under short, non-async locks;
    // the std Mutex guards are dropped before the await below (guards are not Send).
    let (listener, cancel) = {
        let listener = {
            let mut guard = state.listener.lock().map_err(|e| e.to_string())?;
            guard.take().ok_or_else(|| "oauth listener not started".to_string())?
        };
        let cancel = state
            .cancel
            .lock()
            .map_err(|e| e.to_string())?
            .clone()
            .unwrap_or_else(|| Arc::new(AtomicBool::new(false)));
        (listener, cancel)
    };
    let report_errors = report_errors.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || {
        wait_for_oauth_redirect_with(listener, timeout_secs, &cancel, report_errors)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The wait as every account sign-in uses it: a provider's error is a failure.
#[cfg(test)]
fn wait_for_oauth_redirect(
    listener: TcpListener,
    timeout_secs: u64,
    cancel: &AtomicBool,
) -> Result<OAuthResult, String> {
    wait_for_oauth_redirect_with(listener, timeout_secs, cancel, false)
}

/// Accept-loop behind `oauth_loopback_wait`, kept free of Tauri state so it is
/// unit-testable. Browsers open SPECULATIVE second connections (preconnect)
/// that never send data, and may request /favicon.ico — the first accepted
/// connection is therefore NOT necessarily the redirect. Every connection
/// without a `code` (or `error`) parameter is answered politely and the loop
/// keeps waiting until the deadline.
fn wait_for_oauth_redirect_with(
    listener: TcpListener,
    timeout_secs: u64,
    cancel: &AtomicBool,
    report_errors: bool,
) -> Result<OAuthResult, String> {
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));
    loop {
        // Torn down by a newer authorization attempt (or an explicit abort):
        // stop waiting instead of holding the port until the timeout.
        if cancel.load(Ordering::SeqCst) {
            return Err("oauth loopback cancelled".to_string());
        }
        match listener.accept() {
            Ok((mut stream, _)) => {
                stream.set_nonblocking(false).ok();
                // A connection that never sends data must not stall the flow
                // until the OVERALL deadline — give it a short read window.
                stream.set_read_timeout(Some(Duration::from_secs(5))).ok();
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]);
                let code = extract_query_param(&request, "code");
                let oauth_state = extract_query_param(&request, "state");
                let oauth_error = extract_query_param(&request, "error");
                let oauth_iss = extract_query_param(&request, "iss");

                if let Some(c) = code {
                    let body = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Plainva</title></head><body style=\"font-family:sans-serif;padding:2rem\">Plainva: Anmeldung abgeschlossen. Du kannst dieses Fenster schliessen.</body></html>";
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();
                    return Ok(OAuthResult { code: c, state: oauth_state, iss: oauth_iss, error: None });
                }

                if let Some(err) = oauth_error {
                    // The provider redirected with an explicit error (e.g. the
                    // user clicked "deny"): fail fast instead of idling until
                    // the timeout.
                    let body = "<!doctype html><html><head><meta charset=\"utf-8\"><title>Plainva</title></head><body style=\"font-family:sans-serif;padding:2rem\">Plainva: Anmeldung abgebrochen. Du kannst dieses Fenster schliessen.</body></html>";
                    let response = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = stream.write_all(response.as_bytes());
                    let _ = stream.flush();
                    if report_errors {
                        return Ok(OAuthResult { code: String::new(), state: oauth_state, iss: oauth_iss, error: Some(err) });
                    }
                    return Err(format!("oauth error in redirect: {err}"));
                }

                // Speculative/preflight connection, favicon request, or an
                // empty read: answer and keep waiting for the real redirect.
                let _ = stream.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n");
                let _ = stream.flush();
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    return Err("oauth loopback timed out".to_string());
                }
                // Short poll so a cancel (checked at the loop top) reacts quickly
                // and the port is freed promptly for a retry.
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

/// JSON-serializable HTTP response for the relayed OAuth token POST.
#[derive(serde::Serialize)]
struct TokenHttpResponse {
    status: u16,
    body: String,
}

/// Performs an OAuth token POST from Rust (reqwest) so NO `Origin` header is attached.
/// The webview `fetch` sends the WebView Origin, which Microsoft's token endpoint rejects
/// for a native client (AADSTS90023: cross-origin token redemption). The frontend routes
/// ONLY the Microsoft token endpoint here; all other requests keep the normal fetch.
#[tauri::command]
async fn oauth_token_request(url: String, body: String) -> Result<TokenHttpResponse, String> {
    let client = reqwest::Client::builder().build().map_err(|e| e.to_string())?;
    let res = client
        .post(&url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .header("Accept", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(TokenHttpResponse { status, body })
}

/// What `set_webview_spellcheck` tells the page after switching the checker
/// on (Linux only): the dictionaries WebKit actually loaded - empty means
/// nothing is checked. The AppImage carries its own relocatable Enchant with
/// the Hunspell provider, so it reads the host's dictionaries like a package.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebviewSpellStatus {
    pub languages: Vec<String>,
}

/// The device switch "Spell checking" for the web view's own checker. Only
/// WebKitGTK needs it (src/linux_spellcheck.rs); WebView2 checks by the page's
/// `spellcheck` attribute alone, and macOS has its process-wide state set once
/// at start (src/macos_spellcheck.rs), so there it does nothing and says
/// nothing (`None`).
#[tauri::command]
async fn set_webview_spellcheck(app: tauri::AppHandle, on: bool) -> Option<WebviewSpellStatus> {
    #[cfg(target_os = "linux")]
    return linux_spellcheck::set_switch(&app, on).await;
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (app, on);
        None
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Before anything loads a graphics library: the AppImage on a Mesa-25 host
    // needs the host's libwayland-client preloaded, which means a re-exec
    // (issue #85, see src/linux_appimage.rs). No-op for deb/rpm and dev runs.
    #[cfg(target_os = "linux")]
    linux_appimage::apply();

    // Before the first web view: WKWebView reads whether to check spelling
    // once, when its text checker starts (issue #135).
    #[cfg(target_os = "macos")]
    macos_spellcheck::enable_continuous_spell_checking();

    let builder = tauri::Builder::default();

    // Single instance, and it has to be registered before every other plugin
    // (the plugin's own requirement). A second launch must not start a second
    // process: both would open the same appData index database and the same
    // sync queue, and `database is locked` is handled in exactly no place.
    // Instead the running window comes forward — including out of the tray,
    // where the close button only hides it (see src/tray.rs).
    #[cfg(desktop)]
    //
    // A note link (`plainva://open?…`, F2) that Windows or Linux start a
    // second process for arrives here as that process's arguments, and goes
    // to the window that is already open (src/note_links.rs).
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        let links = note_links::note_link_args(args);
        // A launch for a note link leaves the focus to the window, which takes
        // it only when it opens the note or asks about it (src/note_links.rs).
        if links.is_empty() {
            if let Some(win) = window_retire::live_window(app, "main") {
                let _ = win.unminimize();
                let _ = win.show();
                let _ = win.set_focus();
            }
        }
        note_links::arrive(app, links);
    }));

    // The global quick capture. The plugin only provides the mechanism: no
    // shortcut exists until the central window registers the one the user
    // chose (services/quickCapture.ts), and it is off by default.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_global_shortcut::Builder::new().build());

    // The embedded WebDriver server of the native smoke on macOS, where no
    // external driver reaches WKWebView (docs/engineering/WebDriver_Smoke.md).
    // It is a full remote control of the app on a local port, so it is
    // compiled in only with the `webdriver-smoke` cargo feature — never in a
    // release and never in a plain debug build. Two guards hold that line:
    // src/webdriverSmokeIsolation.test.ts and the `strings` check of the
    // macOS release binary in release.yml.
    #[cfg(feature = "webdriver-smoke")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(OAuthLoopback {
            listener: Mutex::new(None),
            cancel: Mutex::new(None),
        })
        .manage(atomic_write::WriteRoots::default())
        .manage(vault_watch::VaultWatchers::default())
        .manage(vault_walk::VaultWalks::default())
        .manage(tray::TrayState::default())
        .manage(window_retire::Retiring::default())
        .manage(window_retire::ClosedByPage::default())
        .manage(leave::LeaveState::default())
        .manage(ai_egress::AiEgress::default())
        .manage(mcp::McpState::default())
        .manage(mcp_client::McpClientState::default())
        .manage(acp::AcpState::default())
        .manage(embedding::Embeddings::default())
        .manage(model_store::ModelDownloads::default())
        .manage(window_state::WindowStateStore::default())
        .manage(note_links::NoteLinks::default())
        .manage(db_tx::DbTransactions::default())
        .setup(|app| {
            // Transactions of the index database that nobody ends are rolled
            // back after a while (src/db_tx.rs).
            db_tx::start_reaper(app.handle());
            // The isolated dev build (tauri.dev.conf.json, identifier
            // com.plainva.desktop.dev) and the Labs build of a feature branch
            // (tauri.labs.conf.json, com.plainva.desktop.labs) keep their own
            // state directories beside the release install; label their windows
            // so the three are never confused. Inert in release builds.
            if let Some(title) = app_identity::window_title_for(&app.config().identifier) {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_title(title);
                }
            }
            // The main window where it was at the last close (issue #135),
            // and only then on the screen: it is created hidden.
            window_state::restore(app.handle());
            window_state::show_main(app.handle());
            // Started by a note link (Windows, Linux): it waits until the
            // window takes it (src/note_links.rs).
            note_links::arrive(app.handle(), note_links::note_link_args(std::env::args().skip(1)));
            // The ways out the hold sees, beyond Tauri's own (src/leave.rs).
            #[cfg(target_os = "macos")]
            leave::install_quit_menu(app.handle())?;
            #[cfg(unix)]
            leave::watch_termination(app.handle());
            Ok(())
        })
        // A webview that loads a page has lost the JavaScript that knew its
        // open transactions: they go back (src/db_tx.rs).
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                db_tx::release_owner_later(webview.app_handle(), webview.label().to_string(), "its page loaded");
                // And it no longer listens for the way out (src/leave.rs).
                leave::page_loading(webview.app_handle(), webview.label());
                // And no longer closes the auxiliary windows (src/window_retire.rs).
                window_retire::on_page_loading(webview.app_handle(), webview.label());
                // WebKitGTK checks spelling only while the app has its checker
                // on (src/linux_spellcheck.rs): a new page, a second window's
                // too, takes over the switch as a window last reported it, and
                // never changes it before its own page has read the store.
                #[cfg(target_os = "linux")]
                let _ = webview.with_webview(|platform| linux_spellcheck::on_page_load(&platform.inner()));
            }
        })
        .on_window_event(|window, event| {
            window_state::track(window, event);
            if matches!(event, tauri::WindowEvent::Destroyed) {
                db_tx::release_owner_later(window.app_handle(), window.label().to_string(), "its window was closed");
                window_retire::on_destroyed(window.app_handle(), window.label());
            }
            // Only the central window, and only while a tray icon is actually
            // registered — see src/tray.rs. Every other window closes for real.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if tray::hide_instead_of_quit(window) {
                    api.prevent_close();
                } else if leave::hold_main_close(window) {
                    // The central window closes once every window wrote the
                    // drafts it still buffers, or after a moment (src/leave.rs).
                    api.prevent_close();
                } else if window_retire::close_here(window.app_handle(), window.label(), cfg!(target_os = "macos")) {
                    // On macOS hidden first, destroyed a moment later, every
                    // window whose close no page handles (src/window_retire.rs,
                    // finding 2026-12-19).
                    api.prevent_close();
                    window_retire::retire(window.app_handle(), window.label());
                }
            }
            // The owner window is gone: the programs the assistant started for
            // foreign MCP servers end with it (src/mcp_client), and so do the
            // external agents it hosted (src/acp).
            if matches!(event, tauri::WindowEvent::Destroyed) && window.label() == "main" {
                mcp_client::shutdown(&window.state::<mcp_client::McpClientState>());
                acp::shutdown(&window.state::<acp::AcpState>());
            }
        })
        .invoke_handler(tauri::generate_handler![
            device_clock::device_clock,
            macos_eventkit::device_pim_supported,
            macos_eventkit::device_pim_authorization_status,
            macos_eventkit::device_pim_request_access,
            macos_eventkit::device_pim_open_settings,
            macos_eventkit::device_pim_list_collections,
            macos_eventkit::device_pim_events,
            macos_eventkit::device_pim_event,
            macos_eventkit::device_pim_create_event,
            macos_eventkit::device_pim_update_event,
            macos_eventkit::device_pim_delete_event,
            macos_eventkit::device_pim_reminders,
            macos_eventkit::device_pim_reminder,
            macos_eventkit::device_pim_create_reminder,
            macos_eventkit::device_pim_update_reminder,
            macos_eventkit::device_pim_delete_reminder,
            clipboard_read::read_clipboard_text,
            window_retire::window_retire,
            window_retire::window_retiring,
            window_retire::window_closed_by_page,
            secure_store::keychain_set,
            secure_store::keychain_get,
            secure_store::keychain_delete,
            secure_store::keychain_compare_and_set,
            secure_store::secrets_mark_key,
            ai_egress::ai_http,
            ai_egress::ai_http_cancel,
            ai_web::ai_web_fetch,
            ai_egress::ai_key_set,
            ai_egress::ai_key_present,
            ai_egress::ai_key_delete,
            ai_egress::ai_endpoint_add,
            ai_egress::ai_endpoint_remove,
            ai_egress::ai_local_only_set,
            mcp::mcp_configure,
            mcp::mcp_status,
            mcp::mcp_pair_answer,
            mcp::mcp_call_answer,
            mcp::mcp_judge_paths,
            mcp::mcp_set_folders,
            mcp::mcp_set_writes,
            mcp::mcp_revoke,
            mcp::mcp_write_package,
            mcp_client::registry::mcp_client_servers,
            mcp_client::registry::mcp_client_add_http,
            mcp_client::registry::mcp_client_add_program,
            mcp_client::registry::mcp_client_remove,
            mcp_client::registry::mcp_client_secret_set,
            mcp_client::registry::mcp_client_secret_present,
            mcp_client::registry::mcp_client_secret_delete,
            mcp_client::http::mcp_client_http,
            mcp_client::http::mcp_client_cancel,
            mcp_client::program::mcp_client_start,
            mcp_client::program::mcp_client_write,
            mcp_client::program::mcp_client_stop,
            mcp_client::program::mcp_client_log,
            mcp_client::sandbox::mcp_client_sandbox,
            mcp_client::oauth::mcp_client_oauth_document,
            mcp_client::oauth::mcp_client_oauth_issuer,
            mcp_client::oauth::mcp_client_oauth_begin,
            mcp_client::oauth::mcp_client_oauth_finish,
            mcp_client::oauth::mcp_client_oauth_cancel,
            mcp_client::oauth::mcp_client_oauth_renew,
            mcp_client::oauth::mcp_client_oauth_status,
            mcp_client::oauth::mcp_client_oauth_sign_out,
            acp::registry::acp_agents,
            acp::registry::acp_detect,
            acp::registry::acp_agent_add,
            acp::registry::acp_agent_remove,
            acp::process::acp_start,
            acp::process::acp_write,
            acp::process::acp_stop,
            acp::process::acp_log,
            acp::login::acp_login,
            acp::login::acp_login_cancel,
            model_store::model_status,
            model_store::model_download,
            model_store::model_download_cancel,
            model_store::model_remove,
            model_store::model_read_text,
            model_store::model_free_space,
            model_store::model_memory,
            embedding::embedding_load,
            embedding::embedding_runtime_available,
            embedding::embedding_run,
            embedding::embedding_unload,
            oauth_loopback_start,
            oauth_loopback_wait,
            oauth_loopback_cancel,
            oauth_token_request,
            print_native::print_webview,
            print_native::print_in_progress,
            print_native::smoke_print_to_file,
            print_native::smoke_print_options,
            print_native::smoke_print_release_held,
            print_native::smoke_print_log,
            set_webview_spellcheck,
            tray::tray_enable,
            tray::tray_disable,
            tray::tray_set_next,
            leave::leave_ready,
            leave::leave_armed,
            leave::leave_was_cut,
            leave::leave_mark_cut,
            leave::leave_clear_cut,
            session::desktop_session_kind,
            app_identity::app_updates_managed_by,
            note_links::note_links_take,
            note_links::note_link_forward,
            note_links::note_link_bring_forward,
            atomic_write::register_write_root,
            atomic_write::write_file_atomic,
            checked_fs::checked_path_exists,
            checked_fs::checked_read_text_file,
            checked_fs::checked_read_dir,
            checked_fs::checked_read_binary_file,
            checked_fs::checked_stat,
            checked_fs::checked_rename,
            checked_fs::checked_mkdir,
            checked_fs::checked_remove,
            checked_fs::checked_move_to_trash,
            checked_fs::checked_shell_reads_another_path,
            index_read::read_files_for_index,
            vault_walk::vault_walk,
            vault_walk::vault_walk_cancel,
            vault_watch::vault_watch_start,
            vault_watch::vault_watch_stop,
            atomic_write::set_file_times,
            sync_upload::sync_upload_file,
            sync_upload::sync_file_sha256,
            backup::create_vault_zip,
            db_batch::db_batch,
            db_tx::db_tx_begin,
            db_tx::db_tx_execute,
            db_tx::db_tx_select,
            db_tx::db_tx_batch,
            db_tx::db_tx_commit,
            db_tx::db_tx_rollback,
            db_tx::db_tx_close,
            unzip::extract_archive,
            unzip::discard_extracted_archive,
            mail_imap::mail_check_login,
            mail_imap::mail_list_envelopes,
            mail_imap::mail_fetch_message,
            mail_imap::mail_fetch_raw,
            mail_imap::mail_fetch_attachment,
            mail_imap::mail_fetch_attachments,
            mail_imap::mail_append_draft,
            mail_imap::mail_set_seen,
            mail_imap::mail_set_flagged,
            mail_imap::mail_move_message,
            mail_imap::mail_bulk_action,
            mail_imap::mail_set_junk,
            mail_imap::mail_create_mailbox,
            mail_sieve::mail_sieve_get,
            mail_sieve::mail_sieve_put,
            mail_imap::mail_delete_message,
            mail_imap::mail_search,
            mail_imap::mail_search_envelopes,
            mail_imap::mail_list_flagged_envelopes,
            mail_imap::mail_release_sessions,
            mail_smtp::mail_send
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Quitting from the tray (`app.exit`) closes no window first, so
            // no close request writes the window's place: it is written here.
            // The programs the assistant started end with the process too: the
            // central window sends no `Destroyed` when the app quits while it
            // is open, or while it waits to be destroyed (src/window_retire.rs).
            if let tauri::RunEvent::Exit = &event {
                // Both at once: each waits for its programs to go (F13).
                let mcp = app.state::<mcp_client::McpClientState>();
                let acp = app.state::<acp::AcpState>();
                at_once::beside(|| mcp_client::shutdown(&mcp), || acp::shutdown(&acp));
            }
            if let tauri::RunEvent::ExitRequested { code, api, .. } = &event {
                window_state::flush(app);
                // The same hold as the central window's close: what the
                // windows buffer is written before the process goes.
                if leave::hold_exit(app, *code) {
                    api.prevent_exit();
                }
            }
            // macOS hands a note link to the running process — also the one
            // the link started (src/note_links.rs).
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                note_links::arrive(app, note_links::note_link_args(urls.iter().map(|url| url.to_string())));
            }
        });
}

#[cfg(test)]
mod oauth_tests {
    use super::*;
    use std::net::TcpStream;

    #[test]
    fn url_decode_basics() {
        assert_eq!(url_decode("a%20b"), "a b");
        assert_eq!(url_decode("a+b"), "a b");
        assert_eq!(url_decode("%C3%A4"), "ä");
        assert_eq!(url_decode("abc%"), "abc%");
        assert_eq!(url_decode("%zz"), "%zz");
    }

    #[test]
    fn url_decode_never_panics_on_multibyte_after_percent() {
        // The former &str slicing panicked when a multi-byte char followed '%'
        // at an awkward boundary. Byte-based decoding must survive anything.
        let _ = url_decode("%aä");
        let _ = url_decode("%ä");
        let _ = url_decode("äö%1");
        let _ = url_decode("%🙂x");
    }

    #[test]
    fn extract_query_param_parses_the_request_line() {
        let req = "GET /?code=abc123&state=xyz HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        assert_eq!(extract_query_param(req, "code").as_deref(), Some("abc123"));
        assert_eq!(extract_query_param(req, "state").as_deref(), Some("xyz"));
        assert_eq!(extract_query_param(req, "missing"), None);
        assert_eq!(extract_query_param("GET /favicon.ico HTTP/1.1\r\n\r\n", "code"), None);
    }

    #[test]
    fn redirect_survives_speculative_connections_and_favicon() {
        // Browsers open extra connections that never carry the redirect; the
        // old single-accept implementation aborted the whole login on those.
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();

        let sender = std::thread::spawn(move || {
            // 1. Speculative connection: opened and closed without data.
            let s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            drop(s);
            // 2. A favicon request without any query.
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut sink = Vec::new();
            let _ = s.read_to_end(&mut sink);
            // 3. The real redirect.
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.write_all(b"GET /?code=the-code&state=the-state HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut sink = Vec::new();
            let _ = s.read_to_end(&mut sink);
        });

        let result = wait_for_oauth_redirect(listener, 10, &AtomicBool::new(false)).unwrap();
        sender.join().unwrap();
        assert_eq!(result.code, "the-code");
        assert_eq!(result.state.as_deref(), Some("the-state"));
    }

    #[test]
    fn provider_error_fails_fast_instead_of_waiting_for_the_timeout() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();

        let sender = std::thread::spawn(move || {
            let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
            s.write_all(b"GET /?error=access_denied HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut sink = Vec::new();
            let _ = s.read_to_end(&mut sink);
        });

        let err = wait_for_oauth_redirect(listener, 10, &AtomicBool::new(false)).unwrap_err();
        sender.join().unwrap();
        assert!(err.contains("access_denied"), "unexpected error: {err}");
    }

    #[test]
    fn a_caller_that_asks_is_told_who_answered_even_for_an_error() {
        // The sign-in to an MCP server checks the issuer natively before it
        // believes anything of the answer, an error included (RFC 9207).
        let serve = |request: &'static [u8], report_errors: bool| {
            let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let port = listener.local_addr().unwrap().port();
            let sender = std::thread::spawn(move || {
                let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
                s.write_all(request).unwrap();
                let mut sink = Vec::new();
                let _ = s.read_to_end(&mut sink);
            });
            let result = wait_for_oauth_redirect_with(listener, 10, &AtomicBool::new(false), report_errors);
            sender.join().unwrap();
            result
        };

        let denied = serve(b"GET /callback?error=access_denied&state=s1&iss=https%3A%2F%2Fauth.example.org HTTP/1.1\r\nHost: x\r\n\r\n", true).unwrap();
        assert_eq!((denied.code.as_str(), denied.state.as_deref(), denied.iss.as_deref(), denied.error.as_deref()), ("", Some("s1"), Some("https://auth.example.org"), Some("access_denied")));

        let granted = serve(b"GET /callback?code=c1&state=s1&iss=https%3A%2F%2Fauth.example.org HTTP/1.1\r\nHost: x\r\n\r\n", true).unwrap();
        assert_eq!((granted.code.as_str(), granted.iss.as_deref(), granted.error.as_deref()), ("c1", Some("https://auth.example.org"), None));

        // What every account sign-in gets is what it always got: no new field unless there is something in it.
        let plain = serve(b"GET /?code=c1&state=s1 HTTP/1.1\r\nHost: x\r\n\r\n", false).unwrap();
        assert_eq!(serde_json::to_value(&plain).unwrap(), serde_json::json!({ "code": "c1", "state": "s1" }));
    }

    #[test]
    fn cancel_flag_ends_the_wait_without_a_redirect() {
        // The user abandoned the browser login: no redirect ever arrives. A newer
        // attempt (or an explicit abort) sets the cancel flag; the loop must return
        // promptly instead of blocking a thread/port until the long timeout — which
        // is what used to leave the UI frozen and the fixed Dropbox port occupied.
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let flag = cancel.clone();
        let canceller = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(250));
            flag.store(true, Ordering::SeqCst);
        });

        let started = Instant::now();
        let err = wait_for_oauth_redirect(listener, 30, &cancel).unwrap_err();
        canceller.join().unwrap();
        assert!(err.contains("cancel"), "unexpected error: {err}");
        // Returned via the cancel flag, nowhere near the 30 s timeout.
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "cancel did not short-circuit the wait"
        );
    }

    /// The abort flag has existed since the freeze fix, but only
    /// `oauth_loopback_start` could reach it — so closing the consent tab left
    /// the app waiting for the full three minutes with nothing to offer. This
    /// is the way in from outside (N1/S1).
    #[test]
    fn cancelling_from_outside_ends_a_pending_wait() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let cancel = Arc::new(AtomicBool::new(false));
        let state = OAuthLoopback {
            listener: Mutex::new(None),
            cancel: Mutex::new(Some(cancel.clone())),
        };
        let flag = cancel.clone();
        let waiter = std::thread::spawn(move || wait_for_oauth_redirect(listener, 30, &flag));

        std::thread::sleep(Duration::from_millis(150));
        abort_oauth_loopback(&state).unwrap();

        let started = Instant::now();
        let err = waiter.join().unwrap().unwrap_err();
        assert!(err.contains("cancel"), "unexpected error: {err}");
        assert!(started.elapsed() < Duration::from_secs(5), "the wait did not stop");
    }

    /// Nothing pending is not an error. The redirect may have landed a moment
    /// before the user reached for Cancel, and answering that with a failure
    /// would put an error in front of a sign-in that just succeeded.
    #[test]
    fn cancelling_twice_or_with_nothing_pending_is_fine() {
        let state = OAuthLoopback { listener: Mutex::new(None), cancel: Mutex::new(None) };
        assert!(abort_oauth_loopback(&state).is_ok());

        let state = OAuthLoopback {
            listener: Mutex::new(Some(TcpListener::bind(("127.0.0.1", 0)).unwrap())),
            cancel: Mutex::new(Some(Arc::new(AtomicBool::new(false)))),
        };
        assert!(abort_oauth_loopback(&state).is_ok());
        // The socket is released as well, so a start that never got a wait does
        // not hold its port until the next attempt.
        assert!(state.listener.lock().unwrap().is_none());
        assert!(abort_oauth_loopback(&state).is_ok());
    }
}
