import { loadDesktopBookmarks, publishBookmarks, bindBookmarkVault, retargetDesktopBookmarks } from "./bookmarks";
import { CommentOperationError, noteFullTextDamageFound, PimConflictError, type CommentOperationService, type IVaultAdapter, type VaultFileInfo } from "@plainva/core";
import { applyIndexChanges, type RenameReindexer } from "./fileActions";
import { requestSaveFlush } from "./saveFlush";
import { getWindowBus, OWNER_LABEL, type BroadcastMap, type RpcMap, type WindowBus } from "./windowBus";
// The send queue loads with the first message handed over (performance plan L5); until then nothing waits in it.
let sendQueue: typeof import("./mail/sendQueue") | null = null;
const loadSendQueue = async () => (sendQueue ??= await loadPart(() => import("./mail/sendQueue")));
import { readComposeDraft } from "./mail/composeHandoff";
import { mailAccessTokenFor } from "@plainva/ui/mail";
import { parkTreeReveal, toggleBookmarkOnDisk, setBookmarkOnDisk, removeBookmarksOnDisk, renameBookmarksOnDisk, moveBookmarkOnDisk } from "@plainva/ui";
import {
  findWindowForContent,
  focusAuxWindow,
  listAuxWindows,
  noteWindowBounds,
  noteWindowContent,
  noteWindowContents,
  noteWindowAlwaysOnTop,
  noteWindowCloseHold,
  noteAdoptedWindow,
  openComposeWindow,
  openOrFocusContent,
  noteWindowVault,
} from "./windowManager";
import { holdersOf, setHolderVault } from "./vaultRuntimes";
import { clearDraft, recordDraft, relocateDrafts } from "./draftJournal";
import { takeChainRelocated } from "./fileMoved";
import { pathChangeCount, pathUntouchedSince } from "./pathChangeOrder";
import { noteDraftWindow, noteDraftsFlushed } from "./windowDraftFlush";
import { syncStatusStore, type SyncStatusSnapshot } from "./syncStatusStore";
import type { PimRuntime } from "./pim/pimRuntime";
import { withPendingWrite } from "./pendingWrites";
import { runQuickCapture } from "./quickCapture";
import { loadPart } from "@plainva/ui/partLoad";
import { bringWindowForward } from "./windowForward";

/**
 * The owner half of the window bus (multi-window P0).
 *
 * Auxiliary windows read the vault themselves but hand every mutation here, and
 * this is where those mutations join the ordinary owner path: the SAME adapter
 * chain the central window's own editor writes through (backup snapshot, sync
 * queue, conflict-aware merge, pending-write serialization), followed by the
 * SAME incremental index update. That is the whole point of the delegation — a
 * second window writing past the chain would quietly undo the July sync
 * hardening, and nobody would notice until a file came back wrong.
 *
 * The handlers are adapter-level on purpose. `rename` renames a file; it does
 * not rewrite the links pointing at it, exactly like `IVaultAdapter.renameItem`
 * in the owner. Note-level operations ("rename this note and fix its links")
 * are a different, higher-level request and get their own RPC when a window
 * actually needs one.
 */
/**
 * What the owner answers about remarks (Vorschlagsmodus, V7). The same
 * functions the owner's own editor calls, reached through a ref in
 * VaultContext so a re-installed bus never holds yesterday's closures.
 */
export interface OwnerCommentDeps {
  vaultPath?: string | null;
  operations?: CommentOperationService | null;
  capabilities: (path: string) => Promise<RpcMap["comment-capabilities"]["result"]>;
  list: (path: string) => Promise<RpcMap["comment-list"]["result"]>;
  listPublication: (path: string) => Promise<RpcMap["comment-list-publication"]["result"]>;
  members: () => Promise<RpcMap["comment-members"]["result"]>;
  selfId: () => Promise<string | null>;
  post: (args: RpcMap["comment-post"]["args"]) => Promise<void>;
  resolve: (args: RpcMap["comment-resolve"]["args"]) => Promise<void>;
  retract: (args: RpcMap["comment-retract"]["args"]) => Promise<void>;
  retry: (outboxId: string) => Promise<void>;
  discard: (outboxId: string) => Promise<void>;
  status: () => Promise<RpcMap["workspace-status"]["result"]>;
  state: () => Promise<RpcMap["comment-state"]["result"]>;
  move: (args: RpcMap["comment-move"]["args"]) => Promise<void>;
}

/**
 * What the owner answers about a workspace note's revisions (finding
 * 2026-09-07): the version history of a popped-out note in an encrypted
 * workspace. Same reason as the comments — the runtime is here.
 */
export interface OwnerWorkspaceHistoryDeps {
  list: (path: string) => Promise<RpcMap["workspace-revisions"]["result"]>;
  read: (revisionId: string) => Promise<Uint8Array>;
}

export interface OwnerBusDeps {
  db?: import("@plainva/core").IDatabaseAdapter;
  /** Absolute path of the open vault — auxiliary windows belong to one vault. */
  vaultPath: string;
  /** The comment surface for auxiliary windows (V7); absent only in tests that never ask. */
  comments?: OwnerCommentDeps;
  /** The workspace revision history for auxiliary windows; absent only in tests that never ask. */
  workspaceHistory?: OwnerWorkspaceHistoryDeps;
  /** The full owner chain — never the raw adapter. */
  vaultAdapter: IVaultAdapter;
  /** The owner's indexer, so a delegated write lands in the index at once. */
  indexer: (RenameReindexer & { indexFile: (info: VaultFileInfo) => Promise<boolean> }) | null;
  /** The calendar runtime — only this window may talk to a provider. */
  pimRuntime: PimRuntime | null;
  /** Refresh the owner's own views (VaultContext.triggerFileTreeUpdate). */
  refresh: (paths?: string[]) => void;
  /** Re-read the vault (the cheap reconcile) — a client asks for it (C1). */
  refreshVault: () => Promise<unknown>;
  /** Drop every indexed row and parse the vault again — likewise (C1). */
  rebuildIndex: () => Promise<unknown>;
  /**
   * The one sync worker of this vault, or null when none is configured (C3).
   * A client shows its status and asks for "sync now" / "retry" through here.
   */
  syncWorker: {
    triggerImmediate: () => void;
    retryFailed: () => void;
  } | null;
}

/** Path separator on either platform — the note name is the window title. */
const SEP = /[/\\]/;

/** Encodes bytes for the wire — the inverse of `base64ToBytes`, chunked so a large revision does not blow the call stack. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Decodes the base64 an auxiliary window sends binary content as. */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/**
 * Tells the other windows that the index moved. Called from the owner's single
 * refresh funnel, so no write path can forget it.
 */
export function broadcastIndexChanged(paths: string[], structural: boolean, vaultPath: string): void {
  void getWindowBus()
    .then((bus) => bus.broadcast("index-changed", { paths, structural }, vaultPath))
    .catch(() => {
      /* no bus (browser/test): a single window needs no broadcast */
    });
}


/**
 * Forwards two of the owner's own window events onto the bus.
 *
 * Both are LOCAL events with several dispatchers — a note save fires from the
 * editor, from two base views and from a delegated write; an external change
 * fires from the watcher, from the index.md regeneration and from a version
 * restore. Bridging the event instead of calling out from each site means a
 * seventh dispatcher is covered the day it is written, rather than the day
 * somebody notices the other window went stale.
 *
 * Only the owner installs this, so a re-dispatched broadcast in a client
 * cannot bounce back.
 */
function installEventBridges(vaultPath: string): () => void {
  const bridges: Array<[string, "note-saved" | "file-changed" | "comments-changed"]> = [
    ["plainva-note-saved", "note-saved"],
    ["plainva-external-update", "file-changed"],
    // Every place that posts, resolves, retracts or receives a remark dispatches
    // this (V7) - the bridge is what keeps a client's column current.
    ["plainva-workspace-comments-changed", "comments-changed"],
  ];
  const offs = bridges.map(([local, channel]) => {
    const handler = (e: Event) => {
      const eventVault = (e as CustomEvent).detail?.vaultPath;
      if (eventVault && eventVault !== vaultPath) return;
      const path = (e as CustomEvent).detail?.path;
      if (typeof path !== "string") return;
      void getWindowBus()
        .then((bus) => bus.broadcast(channel, { path }, vaultPath))
        .catch(() => {});
    };
    window.addEventListener(local, handler);
    return () => window.removeEventListener(local, handler);
  });
  // The security status has no path: a client re-asks the owner for it (V7).
  const onSecurity = () => {
    void getWindowBus()
      .then((bus) => bus.broadcast("workspace-security-changed", {}, vaultPath))
      .catch(() => {});
  };
  window.addEventListener("plainva-workspace-security-changed", onSecurity);
  const onOperation = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.vaultPath !== vaultPath || !detail.operation?.operationId) return;
    void getWindowBus().then((bus) => bus.broadcast("comment-operation-changed", {
      path: detail.path ?? detail.operation.notePath, operationId: detail.operation.operationId,
    }, vaultPath)).catch(() => {});
  };
  window.addEventListener("plainva-comment-operation-changed", onOperation);
  return () => {
    for (const off of offs) off();
    window.removeEventListener("plainva-workspace-security-changed", onSecurity);
    window.removeEventListener("plainva-comment-operation-changed", onOperation);
  };
}

/** The owner's status as the other windows receive it. */
export function syncStatusPayload(s: SyncStatusSnapshot): BroadcastMap["sync-status"] {
  return {
    status: s.status,
    message: s.message,
    provider: s.provider,
    retryAt: s.retryAt ?? null,
    progress: s.progress ?? null,
    firstPullDone: s.firstPullDone ?? null,
    firstPullFailed: s.firstPullFailed ?? null,
    reason: s.reason ?? null,
  };
}

/**
 * What a window that does not own the vault makes of the owner's mirrored
 * status — filed under the vault the owner named. Every field the start of a
 * vault reads travels, `firstPullDone` and `firstPullFailed` included (second
 * and third review of O8).
 */
export function applyMirroredSyncStatus(vault: string, s: BroadcastMap["sync-status"]): void {
  syncStatusStore.set(vault, {
    status: s.status as SyncStatusSnapshot["status"],
    message: s.message ?? null,
    provider: (s.provider ?? null) as SyncStatusSnapshot["provider"],
    // `retryAt` is optional, not nullable: null would type-error and read as
    // "a retry at epoch zero" in the status bar.
    retryAt: s.retryAt ?? undefined,
    progress: s.progress ?? null,
    firstPullDone: s.firstPullDone ?? undefined,
    firstPullFailed: s.firstPullFailed ?? undefined,
    reason: (s.reason ?? undefined) as SyncStatusSnapshot["reason"],
  });
}

/**
 * A window that opens asks the owner once for the status as it is (third
 * review of O8): the mirror sends changes only, so a window opened during a
 * first pull knew nothing of it until the next change and offered a first
 * note. No owner runtime for the vault yet: the mirror brings the first status.
 */
export async function askSyncStatus(bus: Pick<WindowBus, "request">, vault: string): Promise<void> {
  try {
    applyMirroredSyncStatus(vault, await bus.request("sync-status-now", {}, { vaultPath: vault }));
  } catch {
    /* silent: no runtime for this vault (yet) — its mirror sends the first status it reaches */
  }
}

/**
 * Mirrors the owner's sync status into the other windows (C3).
 *
 * Subscribed to the store rather than called at each writer: the worker's
 * status changes, the "idle" set on vault open and the reset on close all
 * converge there, and a mirror that misses one of them shows a client a state
 * the vault left minutes ago.
 */
export function installSyncStatusMirror(vaultPath: string): () => void {
  let last = "";
  // Subscription is process-wide, the read is not: every vault's emit wakes
  // this mirror and it looks only at ITS vault, so a second worker's poll
  // cannot make this one broadcast a status it never reached (stage D).
  return syncStatusStore.subscribe(() => {
    const s = syncStatusStore.get(vaultPath);
    // Cheap equality: the store also emits for fields no other window draws
    // (error history, authRecoverable), and every emit here is an IPC message.
    const key = [s.status, s.message, s.provider, s.retryAt, s.progress?.phase, s.progress?.current, s.progress?.total, s.firstPullDone, s.firstPullFailed, s.reason].join("|");
    if (key === last) return;
    last = key;
    void getWindowBus()
      .then((bus) => bus.broadcast("sync-status", syncStatusPayload(s), vaultPath))
      .catch(() => {});
  });
}

/**
 * Serves the vault-scoped requests of the other windows — one installation per
 * OPEN vault (stage D).
 *
 * Every handler here is bound to `deps.vaultPath`, so a process holding two
 * vaults answers a write with the runtime the caller named. Without that
 * binding both installations would answer the same request and the faster one
 * would win, which on a write path means the wrong vault's adapter chain.
 *
 * The app- and window-scoped requests live in `installOwnerAppBus` instead:
 * they belong to the process, so N runtimes must not answer them N times.
 */
export async function installOwnerBus(deps: OwnerBusDeps): Promise<() => void> {
  const unbindBookmarks = bindBookmarkVault(deps.vaultAdapter, deps.vaultPath);
  const bus = await getWindowBus();
  const offs: Array<() => void> = [installEventBridges(deps.vaultPath)];

  const indexAfterWrite = async (path: string) => {
    if (!deps.indexer) return;
    // Same shape as the owner's own save: re-read through the adapter so the
    // index matches what was actually written (the conflict-aware layer may
    // have merged), and pass the real mtime so the watcher's echo detection
    // can skip indexing this write a second time.
    let info: VaultFileInfo;
    try {
      info = await deps.vaultAdapter.getFileInfo(path);
    } catch {
      info = { path, name: path.split(/[/\\]/).pop() ?? path, isDirectory: false, mtime: Date.now(), size: 0 };
    }
    const metaChanged = await deps.indexer.indexFile(info);
    // The pinboard renders note BODIES and listens for this (plan Pinboard P2).
    window.dispatchEvent(new CustomEvent("plainva-note-saved", { detail: { path } }));
    if (metaChanged) deps.refresh([path]);
  };

  /**
   * What follows a write that landed — the index, the bookmarks, the views —
   * cannot turn it into a failure (open-items plan 3.117). The window that
   * asked takes a failure for "not written": its editor merges the next save
   * against the old text (a conflict copy), its quick capture writes the line
   * again. So the fault is said as what it is, and the answer stays "written";
   * the next index pass repairs the derived data. The central window's own
   * editor does the same (`Editor.tsx`).
   */
  const afterLanded = async (what: string, path: string, work: () => Promise<unknown> | unknown) => {
    try {
      await work();
    } catch (error) {
      console.error(`[ownerBus] ${what} of ${path} was written; the index did not follow`, error);
    }
  };

  offs.push(
    await bus.handle("editor-write", ({ path, content, baseText }) => withPendingWrite(deps.vaultPath, path, async () => {
      if (!deps.vaultAdapter.writeEditorText) throw new Error("Conflict-safe editing is unavailable");
      const result = await deps.vaultAdapter.writeEditorText(path, content, baseText);
      await afterLanded("editor-write", path, () => indexAfterWrite(result.session?.workingCopyPath ?? path));
      return result;
    }), { vaultPath: deps.vaultPath }),
    // A change of a file where it lies, from a window that cannot run it
    // inside this window's gate: the file's state goes out, and what the
    // other window made of it is written only if the file still is that.
    // A window that opens asks once for the status as it is (third review of O8).
    await bus.handle("sync-status-now", () => syncStatusPayload(syncStatusStore.get(deps.vaultPath)), { vaultPath: deps.vaultPath }),
    // A window that began to listen after this chain told changes: where its count stands (first review of the follow-up, H1).
    await bus.handle("path-change-count", () => pathChangeCount(deps.vaultPath), { vaultPath: deps.vaultPath }),
    // A write of a window across a gap in its record: whether a change since touched its path (second review of the follow-up, F-A).
    await bus.handle("path-untouched-since", ({ path, epoch, n }) => pathUntouchedSince(deps.vaultPath, path, epoch, n), { vaultPath: deps.vaultPath }),
    // An auxiliary window reads the index only: this window notes the damaged full-text index for it.
    await bus.handle("full-text-damaged", ({ reading }) => (deps.db ? noteFullTextDamageFound(deps.db, reading) : false), { vaultPath: deps.vaultPath }),
    await bus.handle("update-read", ({ path }) => {
      if (!deps.vaultAdapter.readTextFileState) throw new Error("Conflict-safe editing is unavailable");
      return deps.vaultAdapter.readTextFileState(path);
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("update-write", ({ path, expected, next }) => withPendingWrite(deps.vaultPath, path, async () => {
      if (!deps.vaultAdapter.writeTextFileChange) throw new Error("Conflict-safe editing is unavailable");
      const written = await deps.vaultAdapter.writeTextFileChange(path, expected, next);
      await afterLanded("update-write", path, async () => {
        if (written?.changed) await indexAfterWrite(path);
        // The person's own version of a file with an open conflict took the change as well.
        if (written?.conflict?.changed && written.conflict.workingCopyPath !== path) await indexAfterWrite(written.conflict.workingCopyPath);
      });
      return written;
    }), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-read", ({ path }) => deps.vaultAdapter.getConflictSession?.(path) ?? Promise.resolve(null), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-list", () => deps.vaultAdapter.listConflictSessions?.() ?? Promise.resolve([]), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-diagnostics", () => deps.vaultAdapter.listConflictDiagnostics?.() ?? Promise.resolve([]), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-preserve", ({ path, content, writer }) => withPendingWrite(deps.vaultPath, path, async () => {
      if (!deps.vaultAdapter.preserveConflict) throw new Error("Conflict-safe editing is unavailable");
      const session = await deps.vaultAdapter.preserveConflict(path, content, writer);
      await afterLanded("conflict-preserve", path, () => indexAfterWrite(session.workingCopyPath));
      return session;
    }), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-resolve", ({ path, resolution }) => withPendingWrite(deps.vaultPath, path, async () => {
      if (!deps.vaultAdapter.resolveConflict) throw new Error("Conflict-safe editing is unavailable");
      const session = await deps.vaultAdapter.getConflictSession?.(path);
      await deps.vaultAdapter.resolveConflict(path, resolution);
      // The copy that went: the open conflict's working copy, or the copy beside the file it named (§ 3.86 no. 8).
      const gone = resolution.copyPath ?? session?.workingCopyPath;
      await afterLanded("conflict-resolve", path, async () => {
        if (deps.indexer && gone) await applyIndexChanges(deps.indexer, { removed: [gone], added: [path, ...(resolution.keepCopyAs ? [resolution.keepCopyAs] : [])] });
        deps.refresh();
        await indexAfterWrite(path);
      });
    }), { vaultPath: deps.vaultPath }),
    await bus.handle("conflict-resolve-bytes", ({ path, resolution }) => withPendingWrite(deps.vaultPath, path, async () => {
      if (!deps.vaultAdapter.resolveConflictBytes) throw new Error("Conflict-safe editing is unavailable");
      const session = await deps.vaultAdapter.getConflictSession?.(path);
      await deps.vaultAdapter.resolveConflictBytes(path, resolution);
      const gone = resolution.copyPath ?? session?.workingCopyPath;
      await afterLanded("conflict-resolve-bytes", path, async () => {
        if (deps.indexer && gone) await applyIndexChanges(deps.indexer, { removed: [gone], added: [path, ...(resolution.keepCopyAs ? [resolution.keepCopyAs] : [])] });
        deps.refresh();
        await indexAfterWrite(path);
      });
    }), { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("write", async ({ path, content }) => {
      await withPendingWrite(deps.vaultPath, path, async () => {
        await deps.vaultAdapter.writeTextFile(path, content);
        await afterLanded("write", path, () => indexAfterWrite(path));
      });
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("write-binary", async ({ path, base64 }) => {
      await withPendingWrite(deps.vaultPath, path, async () => {
        await deps.vaultAdapter.writeBinaryFile(path, base64ToBytes(base64));
        await afterLanded("write-binary", path, () => indexAfterWrite(path));
      });
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("rename", async ({ from, to }) => {
      await deps.vaultAdapter.renameItem(from, to);
      await afterLanded("rename", from, async () => {
        await retargetDesktopBookmarks(deps.vaultAdapter, from, to);
        if (deps.indexer) await applyIndexChanges(deps.indexer, { moved: [{ from, to }] });
      });
      deps.refresh();
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("delete", async ({ path, recursive, confirmation }) => {
      await deps.vaultAdapter.deleteItem(path, recursive, confirmation);
      await afterLanded("delete", path, async () => {
        if (!deps.indexer) return;
        // A recursive delete takes an unknown number of descendants with it, so
        // the index has to be reconciled rather than patched.
        await applyIndexChanges(deps.indexer, recursive ? { needsFullScan: true } : { removed: [path] });
      });
      deps.refresh();
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("mkdir", async ({ path }) => {
      await deps.vaultAdapter.createDir(path);
      deps.refresh();
    }, { vaultPath: deps.vaultPath }),
  );

  // The comment surface of an auxiliary window (V7): every call lands on the
  // owner's own functions, so a remark from a second window takes exactly the
  // path a remark from the central window takes - outbox, bundle, worker.
  const comments = (): OwnerCommentDeps => {
    if (!deps.comments) throw new Error("comments are not served in this window");
    return deps.comments;
  };
  const scoped = { vaultPath: deps.vaultPath };
  offs.push(await bus.handle("comment-capabilities", ({ path }) => comments().capabilities(path), scoped));
  offs.push(await bus.handle("comment-list", ({ path }) => comments().list(path), scoped));
  offs.push(await bus.handle("comment-list-publication", ({ path }) => comments().listPublication(path), scoped));
  offs.push(await bus.handle("comment-members", () => comments().members(), scoped));
  offs.push(await bus.handle("comment-self", () => comments().selfId(), scoped));
  offs.push(await bus.handle("comment-post", (args) => comments().post(args), scoped));
  const operations = (): CommentOperationService => {
    const service = comments().operations;
    if (!service) throw new Error("Comment operations are unavailable");
    return service;
  };
  offs.push(await bus.handle("comment-operation-prepare", (input) => operations().prepare(input), scoped));
  offs.push(await bus.handle("comment-operation-pending", ({ path }) => operations().pending(path), scoped));
  offs.push(await bus.handle("comment-operation-read", ({ operationId }) => operations().read(operationId), scoped));
  offs.push(await bus.handle("comment-operation-run", async ({ operation }) => {
    try { return { ok: true as const, operation: await operations().run(operation) }; }
    catch (error) {
      if (!(error instanceof CommentOperationError)) throw error;
      return { ok: false as const, operationId: error.operationId, phase: error.phase, reason: error.reason };
    }
  }, scoped));
  offs.push(await bus.handle("comment-resolve", (args) => comments().resolve(args), scoped));
  offs.push(await bus.handle("comment-retract", (args) => comments().retract(args), scoped));
  offs.push(await bus.handle("comment-retry", ({ outboxId }) => comments().retry(outboxId), scoped));
  offs.push(await bus.handle("comment-discard", ({ outboxId }) => comments().discard(outboxId), scoped));
  offs.push(await bus.handle("workspace-status", () => comments().status(), scoped));
  offs.push(await bus.handle("comment-state", () => comments().state(), scoped));
  offs.push(await bus.handle("comment-move", (args) => comments().move(args), scoped));

  // The revision history of a workspace note, for the version history in an
  // auxiliary window (finding 2026-09-07). The runtime is here; the bytes go
  // out base64 because a Uint8Array does not survive the JSON on the wire.
  const history = (): OwnerWorkspaceHistoryDeps => {
    if (!deps.workspaceHistory) throw new Error("workspace revisions are not served in this window");
    return deps.workspaceHistory;
  };
  offs.push(await bus.handle("workspace-revisions", ({ path }) => history().list(path), scoped));
  offs.push(
    await bus.handle("workspace-revision-read", async ({ revisionId }) => ({ base64: bytesToBase64(await history().read(revisionId)) }), scoped),
  );

  offs.push(
    await bus.handle("sync-control", async ({ what }) => {
      // One worker per vault, in this window (C3). The client shows the status
      // and asks for the two things the status bar offers; the outcome comes
      // back as the ordinary status broadcast, not as a return value, because
      // the run outlives this request.
      if (what === "retry") deps.syncWorker?.retryFailed();
      else deps.syncWorker?.triggerImmediate();
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("reindex", async ({ scope }) => {
      // Both of these write to the index, and a client's connection is
      // read-only by design (C1). The toast lands in the central window because
      // that is where the work happens; the broadcast that follows updates
      // every window's tree.
      if (scope === "rebuild") await deps.rebuildIndex();
      else await deps.refreshVault();
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("pim-write", async ({ accountId, op }) => {
      // The provider round trip happens HERE, in the window that owns the token
      // broker. The rules around it (a move is create-then-delete, a moved
      // remote means re-pull) already ran in the window the user clicked in.
      if (!deps.pimRuntime) throw new Error("no calendar runtime in this window");
      const account = (await deps.pimRuntime.cache.listAccounts()).find((a) => a.id === accountId);
      if (!account) throw new Error("unknown calendar account");
      const target = await deps.pimRuntime.buildTarget(account);
      if (!target) throw new Error("no writable target for this account");
      try {
        if (op.kind === "createEvent") {
          const res = await target.createEvent(op.calendarId, op.draft);
          return { ok: true as const, uid: res.uid, etag: res.etag, href: res.href };
        }
        if (op.kind === "updateEvent") {
          const res = await target.updateEvent(op.ref, op.draft);
          return { ok: true as const, etag: res.etag };
        }
        // Both may leave the event with a new etag (R2), which the window
        // that asked lays over its rows.
        if (op.kind === "eventExists") {
          return target.eventExists ? { ok: true as const, exists: await target.eventExists(op.ref, op.opts) } : { ok: true as const };
        }
        if (op.kind === "deleteEvent") {
          const res = await target.deleteEvent(op.ref);
          return { ok: true as const, etag: res ? res.etag : undefined };
        }
        if (!target.respondToEvent) throw new Error("this provider cannot answer invitations");
        const res = await target.respondToEvent(op.ref, op.response);
        return { ok: true as const, etag: res ? res.etag : undefined };
      } catch (err) {
        // A conflict is an ANSWER, not a failure: the caller re-pulls and lets
        // the user edit the fresh state. It travels as a value because
        // `PimConflictError` cannot survive JSON.
        if (err instanceof PimConflictError) return { conflict: true as const, currentEtag: err.currentEtag };
        throw err;
      }
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("pim-refresh", async (args) => {
      // Only this window has a worker; an aux calendar asking for fresh data
      // must not start a second poller on the same cache tables.
      await deps.pimRuntime?.worker.triggerImmediate({ afterWrite: args?.afterWrite === true });
    }, { vaultPath: deps.vaultPath }),
  );

  offs.push(
    await bus.handle("suggestion-park-write", async record => {
      if (!deps.db || !record.path || typeof record.base !== "string" || typeof record.copy !== "string" || typeof record.note !== "string"
        || new TextEncoder().encode(JSON.stringify(record)).length > 16 * 1024 * 1024) throw new Error("Invalid suggestion draft");
      const { writeParkedSuggestion } = await loadPart(async () => {
        const { writeParkedSuggestion } = await import("@plainva/core");
        return { writeParkedSuggestion };
      });
      await writeParkedSuggestion(deps.db, record);
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("suggestion-park-clear", async ({ path }) => {
      if (!deps.db) throw new Error("The suggestion store is unavailable");
      const { clearParkedSuggestion } = await loadPart(async () => {
        const { clearParkedSuggestion } = await import("@plainva/core");
        return { clearParkedSuggestion };
      });
      await clearParkedSuggestion(deps.db, path);
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("bookmarks-list", () => loadDesktopBookmarks(deps.vaultAdapter), { vaultPath: deps.vaultPath }),
    await bus.handle("remove-bookmarks", async ({ paths }) => {
      const bookmarks = await removeBookmarksOnDisk(deps.vaultAdapter, paths);
      publishBookmarks(deps.vaultPath, bookmarks);
      return bookmarks;
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("move-bookmark", async ({ key, beforeKey }) => {
      const bookmarks = await moveBookmarkOnDisk(deps.vaultAdapter, key, beforeKey);
      publishBookmarks(deps.vaultPath, bookmarks);
      return bookmarks;
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("rename-bookmarks", async ({ from, to }) => {
      const entries = await renameBookmarksOnDisk(deps.vaultAdapter, from, to);
      publishBookmarks(deps.vaultPath, entries); return entries;
    }, { vaultPath: deps.vaultPath }),
    await bus.handle("toggle-bookmark", async ({ path, type, on }) => {
      // The write belongs to the vault this handler is bound to, never to the
      // vault the owner window happens to SHOW (multi-window D6). Since stage D
      // the two can differ: an auxiliary window on vault B addresses B's
      // handler while the owner draws A. Doing the read-modify-write here means
      // the star can never land in the wrong vault's list -- and a vault that
      // nobody is looking at still gets it.
      // The state the window asked for, read off what it showed; toggled only for a window that names none.
      const bookmarks = on === undefined ? await toggleBookmarkOnDisk(deps.vaultAdapter, path, type) : await setBookmarkOnDisk(deps.vaultAdapter, path, on, type);
      publishBookmarks(deps.vaultPath, bookmarks);
      return bookmarks;
    }, { vaultPath: deps.vaultPath }),
  );

  return () => {
    unbindBookmarks();
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        /* a listener that is already gone is not a problem */
      }
    }
  };
}

/**
 * Serves the requests that belong to the PROCESS, not to a vault (stage D).
 *
 * Window routing, the compose hand-over, the mail queue, the draft journal and
 * the owner's own surfaces are all app-level: there is one window registry, one
 * send queue, one settings dialog. With a runtime per open vault these must be
 * installed exactly once, or two runtimes would answer the same request and a
 * compose window would be opened twice for one click.
 *
 * Two of them still need to know a vault — "who has this file open" and "open
 * this content" are questions about one vault's tree. They read it from the
 * CALLER, which is the window that asked, rather than from whatever the central
 * window happens to show.
 */
export async function installOwnerAppBus(): Promise<() => void> {
  const bus = await getWindowBus();
  const offs: Array<() => void> = [];
  const { mainTabTransfers } = await loadPart(() => import("./tabTransfer"));
  offs.push(
    await bus.handle("tab-transfer-begin", (snapshot, from, vaultPath) => {
      if (snapshot.vaultPath !== vaultPath) throw new Error("Tab transfer vault mismatch");
      return mainTabTransfers.begin(snapshot, from);
    }),
    await bus.handle("tab-transfer-status", ({ id }, from) => mainTabTransfers.status(id, from)),
    await bus.handle("tab-transfer-cancel", ({ id }, from) => mainTabTransfers.cancel(id, from)),
  );

  offs.push(
    await bus.handle("focus-content", async ({ path }, _from, vaultPath) => {
      // Content is open once, app-wide (plan E2). The owner knows every window,
      // so it answers whether somebody else already has this file — and brings
      // that window forward when it does.
      // The CALLER's vault, not this window's: with two vaults open, asking
      // "who has this file" about the wrong one answers about a different tree.
      if (!vaultPath) return false;
      const win = findWindowForContent(vaultPath, path);
      if (!win) return false;
      return focusAuxWindow(win.label);
    }),
  );

  offs.push(
    await bus.handle("open-content", async ({ path, newWindow, from }, _sender, vaultPath) => {
      // One routing decision for the whole app (plan E2, hard dedup): the owner
      // knows every window, so it answers whether somebody else already has
      // this content — and only when nobody does may the caller draw it.
      if (!vaultPath) throw new Error("open-content needs the calling window's vault");
      const result = await openOrFocusContent({
        vaultPath,
        path,
        newWindow,
        from,
        title: path.split(SEP).pop(),
      });
      if (result.where === "owner") {
        // Bring the central window forward and let App open the tab.
        const { getCurrentWindow } = await loadPart(() => import("@tauri-apps/api/window"));
        // It may sit hidden in the tray: shown, not only focused (issue #210).
        await bringWindowForward(getCurrentWindow()).catch(() => {});
        window.dispatchEvent(new CustomEvent("plainva-window-show-content", { detail: { path } }));
      }
      if (result.where === "caller" && from) noteWindowContent(from, path);
      return { where: result.where };
    }),
  );

  offs.push(
    await bus.handle("mail-send", async (req) => {
      // The queue, the toast and the beforeunload flush all live here — see
      // sendQueue.ts. A compose window hands the message over and closes.
      await (await loadSendQueue()).enqueueSend(req);
    }),
  );

  offs.push(
    await bus.handle("mail-draft", async (req) => {
      await (await loadSendQueue()).appendDraftFor(req);
    }),
  );

  offs.push(
    await bus.handle("mail-token", async ({ vaultPath, accountId, force }) =>
      mailAccessTokenFor(vaultPath, accountId, force),
    ),
    await bus.handle("compose-draft", async ({ label }) => {
      const snapshot = readComposeDraft(label);
      // A message the mail server refused is open again from this moment: its
      // window has it, so the send queue lets go and takes its notice down.
      sendQueue?.releaseRefusedSend(snapshot?.refused);
      return snapshot;
    }),
  );

  offs.push(
    await bus.handle("compose-popout", async ({ vaultPath, snapshot, title }) => {
      // Only this window may create windows (the aux capability withholds it),
      // and only this window keeps the draft until the new one collects it.
      await openComposeWindow({ vaultPath, snapshot, title });
    }),
  );

  offs.push(
    await bus.handle("window-bounds", async ({ label, bounds }) => {
      noteWindowBounds(label, bounds);
    }),
  );

  offs.push(
    await bus.handle("window-contents", async ({ label, active, contents }) => {
      // Dedup asks the registry, so the registry has to know every tab of every
      // window — not just the one in front (P4).
      noteWindowContents(label, active, contents);
    }),
  );

  offs.push(
    await bus.handle("window-always-on-top", async ({ label, value }) => {
      noteWindowAlwaysOnTop(label, value);
    }),
  );

  offs.push(
    await bus.handle("window-close-hold", async ({ held }, from) => {
      // This window destroys the others, so it has to know which of them holds
      // a changed draft before it lets one go. A window reports for ITSELF:
      // the sender is the address, not an argument it could get wrong.
      noteWindowCloseHold(from, held);
    }),
  );

  offs.push(
    await bus.handle("window-adopt", async ({ vaultPath }, from) => {
      // A window an earlier central page opened (F10): it speaks for itself.
      noteAdoptedWindow(from, vaultPath);
    }),
  );

  offs.push(
    await bus.handle("hold-vault", async ({ label, vaultPath }) => {
      // Two things at once, and they have to stay together: the registry decides
      // whether that vault gets a runtime here, and the window record decides
      // which vault's list remembers this window for the next start.
      setHolderVault(vaultPath, label);
      noteWindowVault(label, vaultPath);
    }),
  );

  offs.push(
    await bus.handle("owner-surface", async ({ surface, provider, area, accountId, aiIntent, vaultPath }) => {
      // Bring this window forward first: opening a dialog in a window the user
      // cannot see is the same as doing nothing, only more confusing.
      try {
        const { getCurrentWindow } = await loadPart(() => import("@tauri-apps/api/window"));
        await bringWindowForward(getCurrentWindow());
      } catch {
        /* no backend (browser/test): the dispatch below still works */
      }
      // The event names are the ones the owner's own surfaces already listen
      // for, so a request from another window walks exactly the same path as a
      // click here — there is no second entry point that can drift.
      const events: Record<typeof surface, string> = {
        settings: "plainva-open-sync-settings",
        import: "plainva-open-import-wizard",
        "sync-error": "plainva-show-sync-error",
        "update-indexes": "plainva-update-all-indexes",
        backup: "plainva-backup-now",
        "new-window": "plainva-open-full-window",
        // The unlock prompt lives with the master key, in this window (N3).
        "encryption-unlock": "plainva-encryption-locked",
      };
      // `new-window` carries the vault it should show: since stage D the asking
      // window may be looking at a different one than this window is.
      const detail =
        surface === "settings" ? { provider, area, accountId, aiIntent }
        : surface === "new-window" && vaultPath ? { vaultPath }
        : surface === "encryption-unlock" ? { vaultPath, force: true }
        : undefined;
      window.dispatchEvent(new CustomEvent(events[surface], detail ? { detail } : undefined));
    }),
  );

  offs.push(
    await bus.handle("reveal-in-tree", async ({ path, tag }, _from, vaultPath) => {
      // "Reveal in file tree" from a window without a tree (finding
      // 2026-09-07). The tree that can show this file belongs to the window
      // that shows the CALLER's vault — the central window when it does,
      // otherwise the full second window holding it (stage D). Same reasoning
      // as the reminder routing in showContentInVaultWindow: opening the file
      // centrally would silently switch the vault out from under a window.
      if (!vaultPath || (!path && !tag)) return { where: "none" as const };
      const holders = holdersOf(vaultPath);
      if (holders.includes(OWNER_LABEL)) {
        // The same two steps the owner's own ⋮ entry takes: park the path for
        // a tree that may be unmounted, then raise the event the shell and a
        // mounted tree already listen for. Focus first, as owner-surface does.
        if (path) parkTreeReveal(path);
        try {
          const { getCurrentWindow } = await loadPart(() => import("@tauri-apps/api/window"));
          await bringWindowForward(getCurrentWindow());
        } catch {
          /* no backend (browser/test): the dispatch below still works */
        }
        // A tag (finding 2026-09-19) goes to the tag pane, through the event a
        // click in this window's own editor raises.
        if (tag) window.dispatchEvent(new CustomEvent("plainva-open-tag", { detail: { tag } }));
        else window.dispatchEvent(new CustomEvent("plainva-reveal-folder", { detail: { path } }));
        return { where: "owner" as const };
      }
      const full = listAuxWindows().find((w) => w.role === "full" && holders.includes(w.label));
      if (!full) return { where: "none" as const };
      const focused = await focusAuxWindow(full.label);
      if (!focused) return { where: "none" as const };
      await bus.broadcast("reveal-path", tag ? { label: full.label, tag } : { label: full.label, path }, null);
      return { where: "window" as const };
    }),
  );

  offs.push(
    await bus.handle("draft-record", async ({ vaultPath, notePath, text, revision, sessionId }, from) => {
      // The journal lives on disk next to the owner's own drafts; an auxiliary
      // window has no write access to it (aux capability) and needs none.
      // The sender is remembered: before it (or the app) goes, it is asked to
      // write what it still buffers (A7, `windowDraftFlush.ts`).
      noteDraftWindow(from);
      await recordDraft(vaultPath, notePath, text, revision, sessionId);
    }),
  );

  offs.push(
    await bus.handle("drafts-flushed", ({ id, cut }, from) => {
      noteDraftsFlushed(id, from, cut === true);
    }),
  );

  offs.push(
    await bus.handle("leave-listening", (_args, from) => {
      noteDraftWindow(from);
    }),
  );

  offs.push(
    await bus.handle("draft-clear", async ({ vaultPath, notePath, upToRevision, sessionId }) => {
      await clearDraft(vaultPath, notePath, upToRevision ?? Infinity, sessionId);
    }),
  );

  offs.push(
    await bus.handle("draft-relocate", async ({ vaultPath, moves }) => {
      // A move an auxiliary window made landed through this window's chain,
      // whose port moved the entries already (`noteChainRelocated`); its file
      // operation asks again from there. Moved twice, a late copy could
      // overtake a move back (second review, F4b).
      const untold = moves.filter((move) => !takeChainRelocated(vaultPath, move.from, move.to));
      if (untold.length) await relocateDrafts(vaultPath, untold);
    }),
  );

  offs.push(
    await bus.handle("flush-pending", async ({ path }, _sender, vaultPath) => {
      // An editor in THIS window may hold an unsaved buffer for the file the
      // other window is about to rewrite. Same handshake the restore path uses.
      await requestSaveFlush(path, vaultPath ?? undefined);
    }),
  );

  offs.push(
    // The quick-capture window (plan Journal, J7) holds a text and nothing
    // else: no vault, no write access. The shell with the open vault takes it
    // (services/quickCapture.ts); without one the answer says so and the
    // window keeps the text.
    await bus.handle("journal-capture", ({ text, task }) => runQuickCapture({ text, task })),
  );

  return () => {
    for (const off of offs.splice(0)) {
      try {
        off();
      } catch {
        /* a listener that is already gone is not a problem */
      }
    }
  };
}
