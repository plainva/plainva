import type { BookmarkEntry } from "@plainva/ui";
import type { AiSettingsIntent } from "@plainva/ui/ai";
/**
 * The window bus (multi-window P0).
 *
 * Plainva runs every window in ONE process: the central window owns the
 * background services and all write paths, auxiliary windows read the vault
 * and the index directly and hand mutations over. This module is the wire
 * between them — two directions, deliberately narrow:
 *
 * - **Broadcast** (owner to everyone): "the index changed", "this file
 *   changed", "sync status", "a setting changed". Fire-and-forget, no reply.
 * - **RPC** (aux to owner): write/rename/delete/mkdir and the cross-window
 *   flows. Correlated by id, with a timeout and a real error path, because a
 *   silently dropped write is the one failure this design must not have.
 *
 * The 89 existing `plainva-*` DOM CustomEvents stay window-local. Only the
 * classes above get a bridge — a big-bang port of the event system would be a
 * much larger surface than the feature needs. Rule from P0 on: whoever adds a
 * new `plainva-*` event decides in the same commit whether it stays local or
 * needs a bridge; the coupling surface nearly doubled in one month and drifts
 * if nobody decides.
 *
 * The transport is injectable so the aux shell can be exercised in a browser
 * (Playwright, vitest) without a second OS window, and so nothing here calls
 * into `@tauri-apps/api` while the module is still loading (C20).
 */

import type { CommentPathMove, CommentStoreState, PimEventCreate, PimEventDraft, PimEventRef } from "@plainva/core";
import type { WorkspaceCapability, WorkspaceCommentRecord, WorkspacePolicyMember, WorkspaceRevisionRecord } from "@plainva/core/workspace";
import type { WorkspaceSecurityPublicStatus } from "./workspaceSecurity/workspaceKeychain";
import type { PublicationCommentEntry } from "../contexts/VaultContext";
import type { MailDraftRequest, MailSendRequest } from "./mail/sendQueue";
import type { ComposeSnapshot } from "./mail/composeHandoff";
import { currentWindowParams } from "./windowContext";
import { keptForAWhile } from "./keptForAWhile";
import { SnapshotBeforeDeleteError, isSnapshotBeforeDeleteError } from "@plainva/core";
import type { CommentOperation, CommentOperationInput, CommentOperationPhase, CommentPostInput } from "@plainva/core";
import { loadPart } from "@plainva/ui/partLoad";

/** Label of the window that owns the services. Tauri's own default label. */
export const OWNER_LABEL = "main";

/** The transport the bus rides on — Tauri events in the app, a fake in tests. */
export interface BusTransport {
  /** Label of the window this transport runs in. */
  label: string;
  /** Sends to every window (including, in Tauri, the sender itself). */
  emit(event: string, payload: unknown): Promise<void>;
  /** Sends to one window by label. */
  emitTo(target: string, event: string, payload: unknown): Promise<void>;
  /** Subscribes; resolves to an unsubscribe function. */
  listen(event: string, handler: (payload: unknown) => void): Promise<() => void>;
}

/** Payloads the owner broadcasts. Extend here, not with a second channel. */
export interface BroadcastMap {
  /** Paths the index just took in; `structural` when the tree shape changed. */
  "index-changed": { paths: string[]; structural: boolean };
  /** A file on disk changed — feeds the aux editor's external-update logic. */
  "file-changed": { path: string };
  "bookmarks-changed": { entries: BookmarkEntry[] };
  /**
   * A note's BODY was saved. Separate from index-changed on purpose: a pure
   * prose edit deliberately skips the tree bump (fix C, 2026-07-08), so a
   * pinboard `.base` in another window would keep showing the old card text.
   */
  "note-saved": { path: string };
  /**
   * A remark was posted, arrived, resolved or retracted in the owner
   * (Vorschlagsmodus, V7). The owner bridges its local event; a client
   * re-dispatches it, so the editor code stays identical in both windows.
   */
  "comments-changed": { path: string };
  "comment-operation-changed": { path: string; operationId: string };
  /** The owner's workspace security status moved; a client asks for it again (V7). */
  "workspace-security-changed": Record<string, never>;
  /**
   * The owner's sync status, mirrored into every other window (C3).
   *
   * Carries the fields the status bar actually draws: without `provider` a
   * client cannot tell "no sync configured" from "sync running elsewhere", and
   * it would honestly but wrongly say "local" for a synced vault.
   */
  "sync-status": {
    status: string;
    message?: string | null;
    provider?: string | null;
    retryAt?: number | null;
    /** Mirrors core's SyncProgress verbatim — see services/syncStatusStore.ts. */
    progress?: { phase: "pull" | "push"; current: number; total: number } | null;
    /**
     * The owner's worker and its first cycle (O8): `false` while it runs,
     * `true` after it, null without a worker. Without it a second window of an
     * empty synced vault said "being loaded" for ever (second review of O8).
     */
    firstPullDone?: boolean | null;
    /** The first pull failed once since the vault was opened (third review of O8). */
    firstPullFailed?: boolean | null;
    /** The worker's reason beside the status: `stalled` keeps "being loaded" (fourth review of O8). */
    reason?: string | null;
  };
  /** Calendar/task data changed (PIM worker cycle finished). */
  "pim-changed": Record<string, never>;
  /**
   * The owner's chain turned a file's line ends — a carriage return of its own
   * — into `eol` (ADR 0003, paragraph of 2026-10-22). A save from an auxiliary
   * window goes through that chain too, and the window has a toast host of its
   * own: a client says it there (`sayLineEndsConverted`).
   */
  "line-ends-converted": { path: string; eol: "\n" | "\r\n" };
  /**
   * A move, rename or removal landed through the owner's chain, whoever asked
   * for it (issue #209): a client's tabs and editors on the old path follow
   * (`tellPathChange`), as the owner's do.
   */
  "path-changed": import("./pathChangeOrder").PathChangeMessage;
  /** A setting the other windows must re-apply (theme, density, font, zoom). */
  "settings-changed": { domain: string };
  /**
   * Which vaults the process currently has open (stage D).
   *
   * App-scoped on purpose: it is a fact ABOUT the process, not about a vault.
   * A client window knows only its own, and there is one thing it needs the
   * whole picture for — whether to put the vault name into its window title.
   * With one vault that would be noise on every taskbar entry; with two it is
   * the only thing telling two identically named windows apart.
   */
  "vaults-open": { paths: string[] };
  /**
   * The central window is on another vault now (C5). One process holds one open
   * vault (plan E7), so this is not an invitation: a client that stayed behind
   * would be showing a tree that is no longer there, over services pointing at
   * a vault nobody has open. `null` means the owner closed the vault.
   */
  /** Who has what open — the owner keeps the global open-registry from this. */
  "tab-registry": { label: string; contents: string[] };
  /** Owner to one window: bring this content forward (dedup / focus routing). */
  "focus-content": { label: string; path: string };
  /** Owner to one window: show this content instead of what it has open. */
  /** `term`: where in the note to land — a checkbox reminder opens its note at its line. */
  "set-content": { label: string; path: string | null; term?: string };
  /**
   * Owner to one FULL window: select this path in your file tree and come
   * forward (finding 2026-09-07). The answer to "reveal in tree" from a window
   * that has no tree, when the vault is shown by a second full window rather
   * than by the central one. With `tag` instead of `path` the window opens
   * its tag pane on that tag (a tag clicked in a note, finding 2026-09-19).
   */
  "reveal-path": { label: string; path?: string; tag?: string };
  /**
   * Owner to one window: your close was asked for, and you had said you hold
   * unsaved work — say whether you still do (finding 2026-10-09). The window
   * answers with `window-close-hold` and, when it holds something, asks the
   * person. The owner does not send this to a window that never reported any.
   */
  "close-requested": { label: string };
  /**
   * Owner to the windows named (`null`: every one): write the draft snapshots
   * you have buffered now — this window, or the app, is about to go (A7). Each
   * named window answers with `drafts-flushed` once its snapshots reached the
   * owner; the owner waits for that, never longer than a moment.
   */
  "drafts-flush": { id: string; labels: string[] | null };
  /**
   * The central page (re)started and handles the other windows now (review of
   * 2026-12-20, F10): after a reload it has adopted the windows an earlier
   * page opened, and knows nothing of them yet. Each says again what it is
   * (`window-adopt`), which vault it shows, what it has open and whether it
   * holds work, over the requests it already uses (`ownerReady.ts`).
   */
  "owner-ready": Record<string, never>;
}

export type BroadcastChannel = keyof BroadcastMap;

/**
 * One calendar write, as data (multi-window P2).
 *
 * The shape mirrors `IPimTarget`'s write methods rather than inventing a
 * vocabulary: whatever the aux window would have called on a target, it sends
 * as this and the owner calls it there.
 */
export type PimWriteOp =
  | { kind: "createEvent"; calendarId: string; draft: PimEventCreate }
  | { kind: "updateEvent"; ref: PimEventRef; draft: PimEventDraft }
  | { kind: "deleteEvent"; ref: PimEventRef }
  | { kind: "respondToEvent"; ref: PimEventRef; response: "accepted" | "declined" | "tentative" }
  /**
   * Whether the provider holds an event this window created or deleted (issue
   * 119); `exists` stays out where it cannot be asked. `opts` is passed on as
   * the window gave it: after a delete the provider is asked at the event's
   * address alone, never through the listing that may lag.
   */
  | { kind: "eventExists"; ref: PimEventRef; opts?: { afterDelete?: boolean } };

/**
 * Requests an auxiliary window sends to the owner.
 *
 * P0 covered the vault write subset plus the two cross-window flows the write
 * paths already depend on; P2 added the calendar writes. `mail-send` joins in
 * P3 — the shape is the same, only the handler moves with the feature.
 */
export interface RpcMap {
  "suggestion-park-write": { args: import("@plainva/core").ParkedSuggestion; result: void };
  "suggestion-park-clear": { args: { path: string }; result: void };
  "tab-transfer-begin": { args: import("./tabTransfer").TabTransfer; result: import("./tabTransfer").TransferResult };
  "tab-transfer-status": { args: { id: string }; result: import("./tabTransfer").TransferResult };
  "tab-transfer-cancel": { args: { id: string }; result: import("./tabTransfer").TransferResult };
  write: { args: { path: string; content: string }; result: void };
  /** An auxiliary window met a damaged full-text index: the owner notes it, so its next open makes it anew (`watchFullTextDamage`). */
  "full-text-damaged": { args: { reading: import("@plainva/core").FullTextDamageReading }; result: boolean };
  "editor-write": { args: { path: string; content: string; baseText: string | null }; result: import("@plainva/core").EditorWriteResult };
  /** The two halves of a change of a file where it lies (`RemoteVaultAdapter.updateTextFile`): what the file is … */
  "update-read": { args: { path: string }; result: import("@plainva/core").TextFileState };
  /**
   * The owner's sync status as it is now — asked once by a window that opens
   * while nothing changes: the mirror only sends changes, and a window opened
   * during a first pull showed the first-note prompt (third review of O8).
   */
  "sync-status-now": { args: Record<string, never>; result: BroadcastMap["sync-status"] };
  /** How many path changes the owner told for the vault so far: a window that began to listen late goes on from there (`pathChangeOrder.ts`). */
  "path-change-count": { args: Record<string, never>; result: import("./pathChangeOrder").PathChangeCount };
  /** Whether no change the owner told since number `n` of load `epoch` touched `path`: a write across a gap in a window's record goes out only then. */
  "path-untouched-since": { args: { path: string; epoch: string; n: number }; result: boolean };
  /** … and the change made of it, written only if the file still is that. `null`: it is not, read again. */
  "update-write": { args: { path: string; expected: import("@plainva/core").TextFileState; next: import("@plainva/core").TextFileChange }; result: import("@plainva/core").TextFileUpdate | null };
  "conflict-read": { args: { path: string }; result: import("@plainva/core").ConflictEditSession | null };
  "conflict-list": { args: Record<string, never>; result: import("@plainva/core").ConflictEditSession[] };
  "conflict-diagnostics": { args: Record<string, never>; result: import("@plainva/core").ConflictDiagnostic[] };
  "conflict-preserve": { args: { path: string; content: string; writer: import("@plainva/core").PreservingConflictWriter }; result: import("@plainva/core").ConflictEditSession };
  "conflict-resolve": { args: { path: string; resolution: import("@plainva/core").ConflictResolution }; result: void };
  /** The way out of an open conflict whose file is no text any more: byte for byte (`resolveConflictBytes`). */
  "conflict-resolve-bytes": { args: { path: string; resolution: import("@plainva/core").ConflictBytesResolution }; result: void };
  "write-binary": { args: { path: string; base64: string }; result: void };
  rename: { args: { from: string; to: string }; result: void };
  delete: { args: { path: string; recursive?: boolean; confirmation?: import("@plainva/core").DeletionConfirmation }; result: void };
  mkdir: { args: { path: string }; result: void };
  /** Is this content open somewhere? Returns true when another window took it. */
  "focus-content": { args: { path: string }; result: boolean };
  /** Waits for a foreign editor's pending save before a write path touches it. */
  "flush-pending": { args: { path: string }; result: void };
  /**
   * The comment surface of an auxiliary window (Vorschlagsmodus, V7).
   *
   * A client opens the vault read-mostly: it has neither the workspace runtime
   * (keys, policy, object store) nor the sideband bundle, so every question the
   * editor asks about remarks - who may comment, which threads exist, post,
   * resolve, retract - is answered by the owner. The shapes mirror
   * VaultContext one to one; the client's context hands the calls over and
   * the editor never learns which window it runs in. Finding 2026-09-03: a note
   * in its own window could neither comment nor suggest.
   */
  "comment-capabilities": { args: { path: string }; result: WorkspaceCapability[] | null };
  "comment-list": { args: { path: string }; result: WorkspaceCommentRecord[] };
  "comment-list-publication": { args: { path: string }; result: PublicationCommentEntry[] };
  "comment-members": { args: Record<string, never>; result: WorkspacePolicyMember[] };
  "comment-self": { args: Record<string, never>; result: string | null };
  "comment-post": {
    args: CommentPostInput;
    result: void;
  };
  "comment-operation-prepare": { args: CommentOperationInput; result: CommentOperation };
  "comment-operation-run": { args: { operation: CommentOperation }; result:
    { ok: true; operation: CommentOperation } | { ok: false; operationId: string; phase: CommentOperationPhase; reason: "storage" | "context" | "needs-review" } };
  "comment-operation-pending": { args: { path?: string }; result: CommentOperation[] };
  "comment-operation-read": { args: { operationId: string }; result: CommentOperation | null };
  "comment-resolve": { args: { path: string; commentId: string; suggestionOutcome: "applied" | "declined" | null }; result: void };
  "comment-retract": { args: { path: string; commentId: string }; result: void };
  "comment-retry": { args: { outboxId: string }; result: void };
  "comment-discard": { args: { outboxId: string }; result: void };
  /** Which store serves the vault and how it can hold comments right now (N0/N3). */
  "comment-state": { args: Record<string, never>; result: CommentStoreState | null };
  /** A rename or move done in a client window: the owner keeps the remarks with the note (N1). */
  "comment-move": { args: { moves: CommentPathMove[] }; result: void };
  /** The owner's public workspace security status - what gates the comment surface. */
  "workspace-status": { args: Record<string, never>; result: WorkspaceSecurityPublicStatus | null };
  /**
   * The revision history of a workspace note, from the owner's runtime
   * (finding 2026-09-07: the version history in an auxiliary window).
   *
   * File backups a client reads itself, through the vault adapter. Workspace
   * revisions live behind the runtime — keys, state store, object store — and
   * that exists in exactly one window. Same shape as the comment surface: the
   * client's context hands the two calls over, the modal never learns which
   * window it runs in. Bytes travel base64: a Uint8Array does not survive JSON.
   */
  "workspace-revisions": { args: { path: string }; result: WorkspaceRevisionRecord[] | null };
  "workspace-revision-read": { args: { revisionId: string }; result: { base64: string } };
  /** Draft snapshot of an unsaved buffer — the owner owns the journal on disk. */
  "draft-record": { args: { vaultPath: string; notePath: string; text: string; revision: number; sessionId?: string }; result: void };
  /** Clears a journal entry; `upToRevision: null` forces (Infinity over JSON). */
  "draft-clear": { args: { vaultPath: string; notePath: string; upToRevision: number | null; sessionId?: string }; result: void };
  /** Journal entries follow a move or rename made in the app (issue 113). */
  "draft-relocate": { args: { vaultPath: string; moves: Array<{ from: string; to: string }> }; result: void };
  /** The answer to `drafts-flush`: what this window had buffered has reached the owner. */
  /** `cut`: the window's own wait ran out before it was done (its writes kept coming, or one hung). */
  "drafts-flushed": { args: { id: string; cut?: boolean }; result: void };
  /**
   * Another window listens for `drafts-flush` (A7): the way out of the app asks
   * it before going and waits for its answer. A window that never said so — a
   * start that failed, a page loading again — is not waited for.
   */
  "leave-listening": { args: Record<string, never>; result: void };
  /**
   * Open this content wherever it belongs: the owner focuses the window that
   * already has it, otherwise it tells the caller to show it itself. `where`
   * says what happened, so the caller does not guess.
   */
  "open-content": {
    args: { path: string; newWindow?: boolean; from?: string };
    result: { where: "focused" | "caller" | "owner" };
  };
  /**
   * A calendar write executed BY THE OWNER (multi-window P2).
   *
   * Not because the rules live there — those are shared (`eventWrite.ts`) and
   * run in whichever window the user clicked in. The provider call is what
   * must not be duplicated: since cloud accounts stage B, ONE refresh token
   * serves files, calendar and mail of an account, and two windows refreshing
   * it in parallel invalidate the account as a whole. So the aux window keeps
   * the decision and hands over the round trip.
   *
   * `conflict` is a value here, not an exception: `PimConflictError` cannot
   * survive JSON, and the caller re-throws it on its side.
   */
  "pim-write": {
    args: { accountId: string; op: PimWriteOp };
    /** `currentEtag`: what a conflict read back, for "delete anyway" (R2). */
    result: { ok: true; etag?: string; uid?: string; href?: string; exists?: boolean } | { conflict: true; currentEtag?: string };
  };
  /**
   * Toggle a bookmark. The list is owner state — its sidebar renders it — so
   * an auxiliary window asks instead of writing `.plainva/bookmarks.json`
   * from a list it never loaded, which would drop every other entry.
   */
  /**
   * `on`: the state the window asks for, read off what it shows (2026-11-17) —
   * a try that comes twice sets it twice, and a second click asks for the other
   * state. Without it, the star is toggled (a window of an older build).
   */
  "toggle-bookmark": { args: { path: string; type?: BookmarkEntry["type"]; on?: boolean }; result: BookmarkEntry[] };
  "bookmarks-list": { args: Record<string, never>; result: BookmarkEntry[] };
  "remove-bookmarks": { args: { paths: string[] }; result: BookmarkEntry[] };
  /** One entry in front of another, or to the end (`beforeKey` null); keys are `bookmarkKey`s. */
  "move-bookmark": { args: { key: string; beforeKey: string | null }; result: BookmarkEntry[] };
  "rename-bookmarks": { args: { from: string; to: string }; result: BookmarkEntry[] };
  /** Ask the owner's PIM worker for a cycle now (an aux view has no worker). */
  "pim-refresh": { args: { afterWrite?: boolean }; result: void };
  /**
   * Show one of the owner-only surfaces (stage C2).
   *
   * Settings, the import wizard and the sync-error dialog start services, bind
   * credentials or write across the whole vault, so they exist in exactly one
   * window. A full second window keeps the buttons that lead to them — a
   * greyed-out gear explains nothing — and this request brings the central
   * window forward and opens the surface THERE. One request rather than six:
   * the ask is always the same shape, only the target differs.
   *
   * The last three are runs rather than dialogs — the index.md sweep, the
   * manual backup, the vault switcher — and they belong here for the same
   * reason (multi-window C2): they touch the whole vault, and the window that
   * owns the schedulers and the indexer is the one that should be doing it.
   */
  /**
   * "Reveal in file tree" from a window that has no tree (finding 2026-09-07).
   *
   * An auxiliary window shows content and nothing else, so the request goes
   * to the window that shows THIS vault with a tree: the central window when
   * it does, otherwise the full second window that holds the vault (stage D).
   * That window comes forward with the file selected. `none` is the honest
   * answer when no such window exists — a held vault always has one, so this
   * is a guard rather than a path, but the caller says so instead of nothing.
   *
   * The same route carries a TAG (finding 2026-09-19): a tag clicked in a note
   * opens the tag pane, and the tag pane lives in the sidebar an auxiliary
   * window does not have. Exactly one of the two is set.
   */
  "reveal-in-tree": { args: { path?: string; tag?: string }; result: { where: "owner" | "window" | "none" } };
  /**
   * The quick-capture window hands over what was typed; the central window
   * writes it into today's daily note of the vault IT shows. A refusal comes
   * back as a sentence in the app's language — the capture window shows it and
   * keeps the text.
   */
  "journal-capture": { args: { text: string; task: boolean }; result: { ok: true } | { ok: false; message: string } };
  "owner-surface": {
    args: {
      surface:
      | "settings"
      | "import"
      | "sync-error"
      | "update-indexes"
      | "backup"
      | "new-window"
      | "encryption-unlock";
      provider?: string;
      area?: string;
      /** "settings" only: land on THIS cloud account's detail page (D2) —
       *  its own id, or the id of the mail/calendar account it owns. */
      accountId?: string;
      /** "settings" only: the dialog of the AI page to open there — a provider's key, a profile's model (C12). */
      aiIntent?: AiSettingsIntent;
      /** `new-window`: which vault the new window shows (stage D); `encryption-unlock`: which vault to unlock (N3). */
      vaultPath?: string;
    };
    result: void;
  };
  /**
   * A client window says which vault it is looking at (multi-window stage D).
   *
   * The runtimes all live in the central window, so a window that shows vault B
   * has to say so there — otherwise B has no indexer, no watcher and no sync
   * worker, and the window would draw a tree that nobody is keeping current.
   * `null` releases: closing a vault in a second window must let its runtime go
   * when no other window holds it.
   */
  "hold-vault": { args: { label: string; vaultPath: string | null }; result: void };
  /**
   * Send a message the writer composed in a compose window. The delayed-send
   * queue belongs to the owner (plan §12.4): a compose window is the most
   * likely window in the app to be closed while the undo timer runs, and its
   * closing must not decide between sending and losing.
   */
  "mail-send": { args: MailSendRequest; result: void };
  /** Same routing for "save as draft" — one provider round trip, one window. */
  "mail-draft": { args: MailDraftRequest; result: void };
  /**
   * An access token for one mailbox, minted BY THE OWNER (finding 2026-08-23).
   *
   * Reading and writing a mailbox is safe from any window — IMAP was built for
   * several clients, and Graph calls carry a bearer token. Refreshing is not:
   * Microsoft ROTATES the refresh token, so two windows renewing at the same
   * time leave one of them holding a token that no longer works, and the
   * account falls over. The owner is therefore the only refresher; every other
   * window asks here. `force` passes a 401 through, so a stale token is
   * renewed once rather than by each window on its own.
   */
  "mail-token": { args: { vaultPath: string; accountId: string; force: boolean }; result: string };
  /**
   * What this compose window was popped out with. Recipients, subject, body
   * and attachments are handed over here rather than in the URL: attachments
   * are base64.
   */
  "compose-draft": { args: { label: string }; result: ComposeSnapshot | null };
  "compose-popout": { args: { vaultPath: string; snapshot: ComposeSnapshot; title: string }; result: void };
  /** An auxiliary window reports its geometry so a restart can restore it. */
  "window-bounds": {
    args: { label: string; bounds: { x: number; y: number; width: number; height: number } };
    result: void;
  };
  /**
   * Everything an auxiliary window has open (P4). The owner needs the whole
   * list, not just the visible tab: dedup answers "is this note open anywhere",
   * and with tabs the answer is no longer a single field.
   */
  "window-contents": {
    args: { label: string; active: string | null; contents: string[] };
    result: void;
  };
  /** An auxiliary window reports its always-on-top pin so it survives a restart. */
  "window-always-on-top": { args: { label: string; value: boolean }; result: void };
  /**
   * A client window says whether closing it now would lose something
   * (finding 2026-10-09): a message composer whose draft was changed.
   *
   * The owner creates every other window and is the one that destroys it, so
   * it is the one that has to know. The sender's own label is the address —
   * a window speaks for itself, never for another. Sent when the answer
   * changes, and again when the owner asks (`close-requested`), so what the
   * owner acts on is what is true at the moment of the close.
   */
  "window-close-hold": { args: { held: boolean }; result: void };
  /**
   * An auxiliary window answers `owner-ready` (F10): the vault it was opened
   * for, from its own address. The sender is the label. A later `hold-vault`
   * says which vault it shows now.
   */
  "window-adopt": { args: { vaultPath: string | null }; result: void };
  /**
   * Re-read the vault, or rebuild the index from scratch (multi-window C1).
   *
   * The indexer stays with the owner — a client holds a read-only connection to
   * the index by design, and both of these WRITE. `refresh` is the cheap
   * reconcile behind the tree-header button; `rebuild` is the maintenance page's
   * "rebuild index", which drops every row first. Either way the owner
   * broadcasts `index-changed` afterwards, so this window follows without
   * asking again.
   */
  reindex: { args: { scope: "refresh" | "rebuild" }; result: void };
  /**
   * Ask the central window to sync now, or to retry what failed (C3).
   *
   * There is exactly one sync worker per vault, in the owner — that is what the
   * whole July 2026 hardening assumes. A client therefore SHOWS the status and
   * asks for the two things a user can trigger from the status bar; the result
   * comes back as the usual `sync-status` broadcast rather than as a return
   * value, because the run outlives the request.
   */
  /**
   * Sync control from another window (C3). Deletion confirmation instead
   * travels on the delete RPC and is stored with the successful operation.
   */
  "sync-control": { args: { what: "now" | "retry" }; result: void };
}

export type RpcKind = keyof RpcMap;

/**
 * Which messages are ABOUT a vault, and which are about the app or a window.
 *
 * Stage D opens a second vault in the same process, and from that moment a bus
 * message without an address is a guess: "the index changed" is true of one
 * vault and false of the other, and a window told about the wrong one refreshes
 * a tree that never moved. So every channel and every request kind is
 * classified here, once.
 *
 * The shape is a `Record` over the map keys on purpose: a channel that nobody
 * classified is a compile error, not a runtime surprise. That matters more than
 * it sounds — the local `plainva-*` event surface grew from ~45 to 89 in a
 * month, and the same drift on the bus would reopen exactly this hole.
 */
export const BROADCAST_SCOPE: Record<BroadcastChannel, "vault" | "app"> = {
  "index-changed": "vault",
  "file-changed": "vault",
  "bookmarks-changed": "vault",
  "note-saved": "vault",
  "comments-changed": "vault",
  "comment-operation-changed": "vault",
  "workspace-security-changed": "vault",
  "sync-status": "vault",
  "pim-changed": "vault",
  "line-ends-converted": "vault",
  "path-changed": "vault",
  // App- or window-scoped: appearance is one setting for the process, and the
  // three window channels address a window by label, not a vault by path.
  "settings-changed": "app",
  "vaults-open": "app",
  "tab-registry": "app",
  "focus-content": "app",
  "set-content": "app",
  "reveal-path": "app",
  "close-requested": "app",
  "drafts-flush": "app",
  "owner-ready": "app",
};

/**
 * The same classification for requests, and here it decides who ANSWERS.
 *
 * With one runtime per open vault, every runtime installs the same handlers.
 * A vault-scoped request must therefore be served by exactly one of them — the
 * one whose vault the caller named — or two vaults would race to write the same
 * file. App-scoped requests are installed once for the process instead, which
 * is why they cannot be answered N times either.
 */
export const RPC_SCOPE: Record<RpcKind, "vault" | "app"> = {
  "suggestion-park-write": "vault",
  "suggestion-park-clear": "vault",
  "tab-transfer-begin": "app",
  "tab-transfer-status": "app",
  "tab-transfer-cancel": "app",
  write: "vault",
  "editor-write": "vault",
  "update-read": "vault",
  "full-text-damaged": "vault",
  "sync-status-now": "vault",
  "path-change-count": "vault",
  "path-untouched-since": "vault",
  "update-write": "vault",
  "conflict-read": "vault",
  "conflict-list": "vault",
  "conflict-diagnostics": "vault",
  "conflict-preserve": "vault",
  "conflict-resolve": "vault",
  "conflict-resolve-bytes": "vault",
  "write-binary": "vault",
  rename: "vault",
  delete: "vault",
  mkdir: "vault",
  "sync-control": "vault",
  reindex: "vault",
  "pim-write": "vault",
  "pim-refresh": "vault",
  // Touches the bookmark list of one vault, so it is addressed like a write.
  "toggle-bookmark": "vault",
  "bookmarks-list": "vault",
  "remove-bookmarks": "vault",
  "move-bookmark": "vault",
  "rename-bookmarks": "vault",
  // Remarks belong to one vault's workspace or sideband bundle (V7).
  "comment-capabilities": "vault",
  "comment-list": "vault",
  "comment-list-publication": "vault",
  "comment-members": "vault",
  "comment-self": "vault",
  "comment-post": "vault",
  "comment-operation-prepare": "vault",
  "comment-operation-run": "vault",
  "comment-operation-pending": "vault",
  "comment-operation-read": "vault",
  "comment-resolve": "vault",
  "comment-retract": "vault",
  "comment-retry": "vault",
  "comment-discard": "vault",
  "comment-state": "vault",
  "comment-move": "vault",
  "workspace-status": "vault",
  "workspace-revisions": "vault",
  "workspace-revision-read": "vault",
  // Answered once for the process: these route windows, hand over drafts, open
  // owner surfaces or carry their vault in the arguments already.
  "focus-content": "app",
  "open-content": "app",
  "mail-send": "app",
  "mail-draft": "app",
  "mail-token": "app",
  "compose-draft": "app",
  "compose-popout": "app",
  "window-bounds": "app",
  "window-contents": "app",
  "window-always-on-top": "app",
  "window-close-hold": "app",
  "window-adopt": "app",
  // About a WINDOW and the process-wide runtime registry, and it names its
  // vault in the arguments — addressing it by vault would be circular.
  "hold-vault": "app",
  "owner-surface": "app",
  // Routes by the CALLER's vault, like open-content: the tree it wants may
  // belong to a window that is not the central one.
  "reveal-in-tree": "app",
  // The capture window belongs to no vault; the central window decides where it goes.
  "journal-capture": "app",
  "draft-record": "app",
  "draft-clear": "app",
  "draft-relocate": "app",
  "drafts-flushed": "app",
  "leave-listening": "app",
  "flush-pending": "app",
};

const EV_BROADCAST = "pv:broadcast";
const EV_RPC = "pv:rpc";
const EV_RPC_REPLY = "pv:rpc-reply";
/** Owner → caller: "I have your write and am still at it." */
const EV_RPC_ALIVE = "pv:rpc-alive";
/** Caller → owner: "I heard nothing for a while — where is my write?" */
const EV_RPC_ASK = "pv:rpc-ask";

/** How long an aux window waits for the owner before it reports a failure. */
export const RPC_TIMEOUT_MS = 15_000;

/**
 * What each request does to the vault, a provider or the app's state — every
 * kind, so a new one cannot be added without saying (A15; the record's type
 * fails the typecheck otherwise, `windowBus.test.ts` the run):
 *
 *  - `read`: asks, opens or routes; nothing to lose when it fails.
 *  - `write`: changes something, and running it twice lands the same way.
 *  - `once`: changes something a second run would change a second time.
 *
 * `RPC_WRITE_KINDS` and `RPC_ONCE_KINDS` are read off this. Until 2026-11-16
 * the writes were a hand-kept list, and ten of them — resolving, retracting,
 * moving, retrying and discarding remarks, running a remark operation,
 * parking a suggestion, removing, moving and renaming bookmarks — still
 * failed after 15 s while the central window was at them.
 */
export const RPC_EFFECT: Record<RpcKind, "read" | "write" | "once"> = {
  "suggestion-park-write": "write",
  "suggestion-park-clear": "write",
  "tab-transfer-begin": "read",
  "tab-transfer-status": "read",
  "tab-transfer-cancel": "read",
  write: "write",
  "editor-write": "write",
  "update-read": "read",
  "full-text-damaged": "write",
  "update-write": "write",
  "conflict-read": "read",
  "conflict-list": "read",
  "conflict-diagnostics": "read",
  "conflict-preserve": "write",
  "conflict-resolve": "write",
  "conflict-resolve-bytes": "write",
  "write-binary": "write",
  rename: "write",
  delete: "write",
  mkdir: "write",
  "sync-control": "write",
  reindex: "write",
  "pim-write": "once",
  "pim-refresh": "write",
  "toggle-bookmark": "write",
  "bookmarks-list": "read",
  "remove-bookmarks": "write",
  "move-bookmark": "write",
  "rename-bookmarks": "write",
  "comment-capabilities": "read",
  "comment-list": "read",
  "comment-list-publication": "read",
  "comment-members": "read",
  "comment-self": "read",
  "comment-post": "once",
  "comment-operation-prepare": "read",
  "comment-operation-run": "write",
  "comment-operation-pending": "read",
  "comment-operation-read": "read",
  "comment-resolve": "write",
  "comment-retract": "write",
  "comment-retry": "write",
  "comment-discard": "write",
  "comment-state": "read",
  "comment-move": "write",
  "workspace-status": "read",
  "sync-status-now": "read",
  "path-change-count": "read",
  "path-untouched-since": "read",
  "workspace-revisions": "read",
  "workspace-revision-read": "read",
  "focus-content": "read",
  "open-content": "read",
  "mail-send": "once",
  "mail-draft": "once",
  "mail-token": "read",
  "compose-draft": "read",
  "compose-popout": "read",
  "window-bounds": "read",
  "window-contents": "read",
  "window-always-on-top": "read",
  "window-close-hold": "read",
  "window-adopt": "read",
  "hold-vault": "read",
  "owner-surface": "read",
  "reveal-in-tree": "read",
  "journal-capture": "once",
  "draft-record": "write",
  "draft-clear": "write",
  "draft-relocate": "write",
  "drafts-flushed": "read",
  "leave-listening": "read",
  "flush-pending": "write",
};

/**
 * The requests that change something on disk or at a provider (open-items
 * plan 3.117). For these the deadline measures the OWNER'S SILENCE, not the
 * write: the owner says "still at it" while the write runs (a write can wait
 * well past 15 s for the pool's lock behind a full index run, or for another
 * connection's lock), answers once it landed, and answers again when asked
 * for a reply that went missing. A write the owner never took still fails
 * after the short deadline — then nothing was written. One the owner took and
 * then fell silent on fails with "it may still land" after a second deadline,
 * never with a plain "failed"; and the bus never sends a write twice.
 *
 * Before, a save that took longer than 15 s was "failed" in the window and
 * landed anyway: the window's editor merged its next save against the old
 * text (a conflict copy), the quick capture wrote a line a second time.
 */
export const RPC_WRITE_KINDS: ReadonlySet<RpcKind> = new Set(
  (Object.keys(RPC_EFFECT) as RpcKind[]).filter((kind) => RPC_EFFECT[kind] !== "read"),
);

/**
 * The writes a second run would do a second time (A15): a line appended to
 * the journal, an event created, a comment posted, a mail sent or filed as a
 * draft. (The star asks for a state, `toggle-bookmark`'s `on`.) The others can be repeated — a whole text, a
 * merge against its base, a rename, a deletion land the same way twice.
 *
 * A request of these kinds may carry an attempt (`RequestOptions.attempt`):
 * one action of a person, the same for each try at it. The surface that took
 * the action keeps it until a try succeeded — the person pressing "Add" once
 * more after "may still land" sends the same attempt (`createAttempt`) — and
 * the owner does not run it a second time: the try joins the run still going,
 * or gets the outcome of the one that landed. A run that failed on the
 * owner's side is forgotten there, so its repetition runs, and the outcome
 * of one that landed is given to every further try while it is kept. Without an attempt
 * every request is its own action, however alike: two clicks on the star are
 * two toggles, a second "+1" is a second remark. What a request asks is never
 * taken for which action it is (until 2026-11-17 it was, and a wanted second
 * remark, or the star taken off again, was swallowed).
 */
/**
 * True for a request that failed with "it may still land": the owner took it
 * and fell silent, so whether it was done is not known. Anything else the
 * owner refused, or it never reached the owner.
 */
export function mayStillLand(error: unknown): boolean {
  return error instanceof Error && /; it may still land$/.test(error.message);
}

export const RPC_ONCE_KINDS: ReadonlySet<RpcKind> = new Set(
  (Object.keys(RPC_EFFECT) as RpcKind[]).filter((kind) => RPC_EFFECT[kind] === "once"),
);

/** The longest a caller waits for a write the owner keeps saying it is at — a write that hangs for good. */
export const RPC_WRITE_CEILING_MS = 10 * 60_000;

/** How long the owner keeps the answer to a write, for a caller whose reply went missing. */
const RPC_ANSWER_KEEP_MS = 2 * 60_000;

/**
 * `RPC_ONCE_KINDS`: how long the owner keeps the outcome of a run that landed
 * for the same attempt's next try — also after it loaded again
 * (`keptForAWhile.ts`). Given to every try of that attempt until then.
 */
export const RPC_ONCE_KEEP_MS = 30 * 60_000;

/**
 * The owner-only surfaces, derived from the contract above rather than written
 * out a second time: a client window listing them by hand is how a value gets
 * added on one side and silently ignored on the other.
 */
export type OwnerSurface = RpcMap["owner-surface"]["args"]["surface"];

interface BroadcastEnvelope {
  from: string;
  channel: string;
  /** The vault this concerns; null for the app- and window-scoped channels. */
  vaultPath: string | null;
  payload: unknown;
}

interface RpcEnvelope {
  from: string;
  id: string;
  kind: string;
  /** The vault the CALLER is looking at — this is what picks the runtime. */
  vaultPath: string | null;
  args: unknown;
  /** A write (`RPC_WRITE_KINDS`): how often the owner says it is still at it. */
  aliveMs?: number;
  /** `RPC_ONCE_KINDS`: the caller's attempt (`RequestOptions.attempt`) — one action of a person, the same for each try at it. */
  key?: string;
}

interface RpcReply {
  id: string;
  ok: boolean;
  value?: unknown;
  error?: string;
  /**
   * A deletion the owner did not carry out because it had no net (D1): what
   * the question "Delete without a backup?" needs, so the window that asked
   * for the deletion can put it — an error crosses the bus as its message only.
   */
  noNet?: { path: string; uncovered: string[]; total: number; net: SnapshotBeforeDeleteError["net"]; folder: boolean };
}

/** What a caller adds to a request. */
export interface RequestOptions {
  /** The vault the request is for; by default the one this window shows. */
  vaultPath?: string | null;
  /** `RPC_ONCE_KINDS`: the action this request is a try at (see there). */
  attempt?: string;
}

export interface WindowBus {
  readonly label: string;
  /**
   * Owner side: tell every other window something happened.
   *
   * `vaultPath` is required rather than optional, and that is the whole point:
   * a new emitter cannot compile without deciding which vault its message is
   * about. `null` is a valid answer for the app- and window-scoped channels,
   * but it is an answer, not an omission.
   */
  broadcast<C extends BroadcastChannel>(
    channel: C,
    payload: BroadcastMap[C],
    vaultPath: string | null,
  ): Promise<void>;
  /** Any side: react to a broadcast. Own emissions are filtered out. */
  onBroadcast<C extends BroadcastChannel>(
    channel: C,
    handler: (payload: BroadcastMap[C], from: string, vaultPath: string | null) => void,
  ): Promise<() => void>;
  /** Aux side: ask the owner to do something and wait for the outcome. */
  request<K extends RpcKind>(kind: K, args: RpcMap[K]["args"], opts?: RequestOptions): Promise<RpcMap[K]["result"]>;
  /**
   * Owner side: answer one request kind. Throwing rejects the caller's promise.
   *
   * `opts.vaultPath` binds this handler to one vault: with a runtime per open
   * vault every one of them registers the same kinds, and without the binding
   * they would all answer — the fastest reply would win and it might belong to
   * the wrong vault. The handler also receives the caller's vault, for the few
   * app-scoped kinds that route by it.
   */
  handle<K extends RpcKind>(
    kind: K,
    handler: (
      args: RpcMap[K]["args"],
      from: string,
      vaultPath: string | null,
    ) => Promise<RpcMap[K]["result"]> | RpcMap[K]["result"],
    opts?: { vaultPath?: string | null },
  ): Promise<() => void>;
  /** Drops every subscription this bus made. */
  dispose(): Promise<void>;
}

let rpcCounter = 0;

/**
 * @param vaultPathOf Which vault THIS window is looking at. Read per call, not
 *   captured: the central window changes vaults while the bus stays the same.
 */
export function createWindowBus(
  transport: BusTransport,
  timeoutMs = RPC_TIMEOUT_MS,
  vaultPathOf: () => string | null = () => null,
): WindowBus {
  const unlisteners: Array<() => void> = [];
  interface Waiting {
    resolve: (v: unknown) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    /** Writes only: the owner said it has the request. */
    taken: boolean;
    /** Writes only: the deadline that runs out on silence (restarted by every "still at it"). */
    expire?: () => void;
    ceiling?: ReturnType<typeof setTimeout>;
  }
  const pending = new Map<string, Waiting>();
  /** Writes the caller gave up on — a late answer is said, not swallowed. */
  const givenUp = new Map<string, string>();
  let replyListener: Promise<void> | null = null;

  const settle = (id: string): Waiting | undefined => {
    const waiting = pending.get(id);
    if (!waiting) return undefined;
    pending.delete(id);
    clearTimeout(waiting.timer);
    if (waiting.ceiling !== undefined) clearTimeout(waiting.ceiling);
    return waiting;
  };

  /**
   * One reply listener per bus, wired on the first request. Doing it eagerly
   * would make every window subscribe to a channel most of them never use.
   */
  const ensureReplyListener = () => {
    if (replyListener) return replyListener;
    replyListener = Promise.all([
      transport.listen(EV_RPC_REPLY, (raw) => {
        const reply = raw as RpcReply;
        const waiting = settle(reply.id);
        if (!waiting) {
          const kind = givenUp.get(reply.id);
          if (kind !== undefined) {
            givenUp.delete(reply.id);
            console.warn(`[windowBus] "${kind}" answered after the window had given up: ${reply.ok ? "it landed" : reply.error}`);
          }
          return;
        }
        if (reply.ok) waiting.resolve(reply.value);
        else if (reply.noNet) waiting.reject(new SnapshotBeforeDeleteError(reply.noNet.path, reply.noNet.uncovered, reply.noNet.total, reply.noNet.net, reply.noNet.folder));
        else waiting.reject(new Error(reply.error || "window RPC failed"));
      }),
      transport.listen(EV_RPC_ALIVE, (raw) => {
        const waiting = pending.get((raw as { id?: string } | null)?.id ?? "");
        if (!waiting?.expire) return;
        waiting.taken = true;
        clearTimeout(waiting.timer);
        waiting.timer = setTimeout(waiting.expire, timeoutMs);
      }),
    ]).then((uns) => {
      unlisteners.push(...uns);
    });
    return replyListener;
  };

  // Owner side: the writes being run and the answers given (for a caller that asks again).
  const running = new Map<string, string>();
  const answered = new Map<string, RpcReply>();
  /**
   * Owner side, `RPC_ONCE_KINDS`: by caller, kind and key, the run of a request
   * still going, or the value it succeeded with (kept like `answered`).
   */
  const onceRuns = new Map<string, Promise<unknown>>();
  const onceDone = keptForAWhile<{ value: unknown }>(`window-bus.once.${transport.label}`, RPC_ONCE_KEEP_MS);
  let askListener: Promise<void> | null = null;
  const ensureAskListener = () => {
    if (askListener) return askListener;
    askListener = transport
      .listen(EV_RPC_ASK, (raw) => {
        const ask = raw as { id?: string; from?: string } | null;
        if (!ask?.id || !ask.from) return;
        if (running.has(ask.id)) {
          void transport.emitTo(ask.from, EV_RPC_ALIVE, { id: ask.id }).catch(() => {});
          return;
        }
        const reply = answered.get(ask.id);
        // Not ours, or never received: silence, and the caller's deadline says so.
        if (reply) void transport.emitTo(ask.from, EV_RPC_REPLY, reply).catch(() => {});
      })
      .then((un) => {
        unlisteners.push(un);
      });
    return askListener;
  };

  /**
   * Runs a request's handler — once per key for `RPC_ONCE_KINDS` (A15): a
   * repetition joins the run still going, or gets the value the one that
   * landed succeeded with. A run that failed leaves nothing behind.
   */
  const runOnce = (env: RpcEnvelope, run: () => unknown): Promise<unknown> => {
    if (typeof env.key !== "string" || !RPC_ONCE_KINDS.has(env.kind as RpcKind)) return Promise.resolve(run());
    const at = JSON.stringify([env.from, env.kind, env.key]);
    const done = onceDone.get(at);
    // The attempt is one action: as long as its outcome is kept, every further
    // try gets it — the third after two lost answers too. A new action brings
    // a new attempt (`createAttempt`'s `succeeded`, a new form, a new remark).
    if (done) return Promise.resolve(done.value);
    const going = onceRuns.get(at);
    if (going) return going;
    const started = Promise.resolve().then(run);
    onceRuns.set(at, started);
    started.then(
      (value) => {
        onceRuns.delete(at);
        onceDone.set(at, { value });
      },
      () => onceRuns.delete(at),
    );
    return started;
  };

  return {
    label: transport.label,

    async broadcast(channel, payload, vaultPath) {
      const envelope: BroadcastEnvelope = { from: transport.label, channel, vaultPath, payload };
      await transport.emit(EV_BROADCAST, envelope);
    },

    async onBroadcast(channel, handler) {
      const un = await transport.listen(EV_BROADCAST, (raw) => {
        const env = raw as BroadcastEnvelope;
        // Tauri delivers an emit to the sender as well; a window reacting to
        // its own broadcast would double every effect.
        if (!env || env.channel !== channel || env.from === transport.label) return;
        // The address filter, in one place rather than at every subscriber: a
        // window on vault B must not re-query its tree because vault A's index
        // moved. Filtered here so a new subscriber inherits it instead of
        // having to remember it.
        if (BROADCAST_SCOPE[channel] === "vault") {
          const mine = vaultPathOf();
          if (mine && env.vaultPath && env.vaultPath !== mine) return;
        }
        handler(env.payload as never, env.from, env.vaultPath ?? null);
      });
      unlisteners.push(un);
      return un;
    },

    async request(kind, args, opts) {
      const vaultPath = opts?.vaultPath === undefined ? vaultPathOf() : opts.vaultPath;
      await ensureReplyListener();
      rpcCounter += 1;
      const id = `${transport.label}-${rpcCounter}-${Math.random().toString(36).slice(2, 8)}`;
      const write = RPC_WRITE_KINDS.has(kind);
      const envelope: RpcEnvelope = { from: transport.label, id, kind, vaultPath, args };
      if (write) envelope.aliveMs = Math.max(1, Math.floor(timeoutMs / 3));
      // One action of a person, tried again, carries the same attempt (A15);
      // the owner then does not run it twice. Two requests that only look alike
      // are two actions and both run.
      if (opts?.attempt !== undefined && RPC_ONCE_KINDS.has(kind)) envelope.key = opts.attempt;
      const result = new Promise((resolve, reject) => {
        const waiting: Waiting = { resolve, reject, taken: false, timer: undefined as unknown as ReturnType<typeof setTimeout> };
        const timedOut = () => {
          settle(id);
          reject(new Error(`window RPC "${kind}" timed out after ${timeoutMs}ms`));
        };
        if (write) {
          let asked = false;
          waiting.expire = () => {
            // Never taken: the owner did not get it, and nothing was written.
            if (!waiting.taken) return timedOut();
            // Taken, then silence: ask once for the answer before giving up.
            if (!asked) {
              asked = true;
              void transport.emitTo(OWNER_LABEL, EV_RPC_ASK, { id, from: transport.label }).catch(() => {});
              waiting.timer = setTimeout(waiting.expire!, timeoutMs);
              return;
            }
            settle(id);
            givenUp.set(id, kind);
            reject(new Error(`window RPC "${kind}" got no answer after the owner took it; it may still land`));
          };
          waiting.ceiling = setTimeout(() => {
            settle(id);
            givenUp.set(id, kind);
            reject(new Error(`window RPC "${kind}" did not finish within ${RPC_WRITE_CEILING_MS}ms; it may still land`));
          }, RPC_WRITE_CEILING_MS);
          waiting.timer = setTimeout(waiting.expire, timeoutMs);
        } else {
          waiting.timer = setTimeout(timedOut, timeoutMs);
        }
        pending.set(id, waiting);
      });
      await transport.emitTo(OWNER_LABEL, EV_RPC, envelope);
      return (await result) as never;
    },

    async handle(kind, handler, opts) {
      const boundVault = opts?.vaultPath ?? null;
      if (RPC_WRITE_KINDS.has(kind)) await ensureAskListener();
      const un = await transport.listen(EV_RPC, (raw) => {
        const env = raw as RpcEnvelope;
        if (!env || env.kind !== kind || env.from === transport.label) return;
        // Exact match, deliberately including the unaddressed case: a request
        // that names no vault is not something a vault-bound handler may guess
        // at, and answering it would mean one of several runtimes wins a race.
        if (boundVault !== null && env.vaultPath !== boundVault) return;
        // A write: "still at it" now and while it runs, so the caller's
        // deadline measures this window's silence and not the write (3.117).
        const aliveMs = RPC_WRITE_KINDS.has(kind) && typeof env.aliveMs === "number" && env.aliveMs > 0 ? env.aliveMs : null;
        const alive = () => void transport.emitTo(env.from, EV_RPC_ALIVE, { id: env.id }).catch(() => {});
        let beat: ReturnType<typeof setInterval> | null = null;
        if (aliveMs !== null) {
          running.set(env.id, kind);
          alive();
          beat = setInterval(alive, aliveMs);
        }
        void (async () => {
          let reply: RpcReply;
          try {
            const value = await runOnce(env, () => handler(env.args as never, env.from, env.vaultPath ?? null));
            reply = { id: env.id, ok: true, value };
          } catch (e) {
            // The caller gets the message, not a silent no-op: an aux window
            // whose write vanished must be able to say so.
            reply = { id: env.id, ok: false, error: e instanceof Error ? e.message : String(e) };
            if (isSnapshotBeforeDeleteError(e)) reply.noNet = { path: e.path, uncovered: [...e.uncovered], total: e.total, net: e.net, folder: e.folder };
          } finally {
            if (beat !== null) clearInterval(beat);
          }
          if (aliveMs !== null) {
            // Kept for a caller whose reply goes missing on the way: it asks, and gets this one.
            answered.set(env.id, reply);
            running.delete(env.id);
            setTimeout(() => answered.delete(env.id), RPC_ANSWER_KEEP_MS);
          }
          await transport.emitTo(env.from, EV_RPC_REPLY, reply).catch((e) => {
            console.error("[windowBus] could not deliver RPC reply", e);
          });
        })();
      });
      unlisteners.push(un);
      return un;
    },

    async dispose() {
      for (const un of unlisteners.splice(0)) {
        try {
          un();
        } catch {
          /* a listener that is already gone is not a problem */
        }
      }
      for (const waiting of pending.values()) {
        clearTimeout(waiting.timer);
        if (waiting.ceiling !== undefined) clearTimeout(waiting.ceiling);
        waiting.reject(new Error("window bus disposed"));
      }
      pending.clear();
      replyListener = null;
      askListener = null;
    },
  };
}

/**
 * The real transport. Imported lazily inside the function so nothing from
 * `@tauri-apps/api` runs while this module is loading (C20 — that exact shape
 * shipped a white window twice).
 */
export async function createTauriTransport(): Promise<BusTransport> {
  const [{ emit, emitTo, listen }, { getCurrentWindow }] = await Promise.all([
    loadPart(() => import("@tauri-apps/api/event")),
    loadPart(() => import("@tauri-apps/api/window")),
  ]);
  const label = getCurrentWindow().label;
  return {
    label,
    emit: (event, payload) => emit(event, payload),
    emitTo: (target, event, payload) => emitTo(target, event, payload),
    listen: (event, handler) => listen(event, (e) => handler(e.payload)),
  };
}

let busPromise: Promise<WindowBus> | null = null;

/**
 * Which vault this window is looking at, for the address on every message.
 *
 * A client window is told its vault in the URL and cannot change it, so the
 * default is the honest answer there. The central window shows a vault that
 * changes while the bus stays the same, so it overrides this — read through a
 * function rather than captured, or the bus would keep announcing the vault
 * that was open when it was created.
 */
let vaultResolver: () => string | null = () => currentWindowParams().vaultPath;

/** The central window points this at the vault it currently shows (stage D). */
export function setBusVaultResolver(fn: () => string | null): void {
  vaultResolver = fn;
}

/** The bus of this window. One per window, created on first use. */
export function getWindowBus(): Promise<WindowBus> {
  if (!busPromise)
    busPromise = createTauriTransport().then(
      (t) => createWindowBus(t, RPC_TIMEOUT_MS, () => vaultResolver()),
      // Only a bus that came up is kept (review of B1b, round 4): one whose making failed is let go, and the next use
      // makes it anew.
      (error: unknown) => {
        busPromise = null;
        throw error;
      },
    );
  return busPromise;
}

/** Test seam: install a fake bus (never called by the app). */
export function setWindowBusForTest(bus: WindowBus | null): void {
  busPromise = bus ? Promise.resolve(bus) : null;
}
