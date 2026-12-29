// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import { PimConflictError, TextFileChangedError, VaultFileNotFoundError, type DeletionConfirmation, type IVaultAdapter } from "@plainva/core";
import { ConflictAwareVaultAdapter } from "../../../../packages/core/src/vault/ConflictAwareVaultAdapter";
import { SyncStateRepository } from "../../../../packages/core/src/vault/SyncStateRepository";
import { realSqlite } from "../../../../packages/core/test/helpers/realSqlite";

/**
 * What happens to a mutation an auxiliary window hands over (multi-window P0/P1).
 *
 * The claim this file exists to keep honest: a delegated write goes through the
 * SAME adapter chain as the central window's own save — backup snapshot, sync
 * queue, conflict-aware merge — and lands in the index right away. A second
 * window writing past that chain would quietly undo the July 2026 sync
 * hardening, and nobody would notice until a file came back wrong.
 */

import { RemoteVaultAdapter } from "../adapters/RemoteVaultAdapter";
import { withPendingWrite } from "./pendingWrites";

const focusedWindows: string[] = [];
let shownMain = false;
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    // The three calls the owner makes (`bringWindowForward`): a minimised or
    // hidden central window has to come back before focusing it means
    // anything (issue #210). A focus that was not preceded by a show is not
    // counted as bringing it forward.
    async unminimize() {},
    async show() {
      shownMain = true;
    },
    async setFocus() {
      if (shownMain) focusedWindows.push("main");
      shownMain = false;
    },
  }),
}));
/** Labels the fake backend knows — `getByLabel` answers with a focusable window for these. */
const knownWindows = new Set<string>();
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  WebviewWindow: class {
    label: string;
    constructor(label: string) {
      this.label = label;
    }
    async onCloseRequested() {
      return () => {};
    }
    static async getByLabel(label: string) {
      if (!knownWindows.has(label)) return null;
      return {
        async unminimize() {},
        async show() {},
        async setFocus() {
          focusedWindows.push(label);
        },
      };
    }
  },
}));

const drafts: Array<{ kind: string; notePath: string; revision?: number }> = [];
vi.mock("./draftJournal", () => ({
  recordDraft: async (_v: string, notePath: string, _t: string, revision: number) => {
    drafts.push({ kind: "record", notePath, revision });
  },
  clearDraft: async (_v: string, notePath: string, upToRevision: number) => {
    drafts.push({ kind: "clear", notePath, revision: upToRevision });
  },
  relocateDrafts: async (_v: string, moves: Array<{ from: string; to: string }>) => {
    for (const move of moves) drafts.push({ kind: "relocate", notePath: `${move.from}->${move.to}` });
  },
}));

const flushed: string[] = [];
vi.mock("./saveFlush", () => ({
  requestSaveFlush: async (path: string) => {
    flushed.push(path);
  },
}));

let busForTest: any = null;
vi.mock("./windowBus", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./windowBus")>();
  return { ...actual, getWindowBus: async () => busForTest };
});

import { createWindowBus, OWNER_LABEL, type BusTransport } from "./windowBus";
import { readFullTextDamage } from "@plainva/core";
import { isFirstPullPending, syncStatusStore } from "./syncStatusStore";
import { applyMirroredSyncStatus, askSyncStatus, installOwnerAppBus, installOwnerBus, installSyncStatusMirror } from "./ownerBus";
import { stampPathChange } from "./pathChangeOrder";
import { resetVaultRuntimes, setHolderVault } from "./vaultRuntimes";
import { noteChainRelocated } from "./fileMoved";
import { consumePendingTreeReveal } from "@plainva/ui";
import {
  findWindowForContent,
  listAuxWindows,
  openAuxWindow,
  resetWindowRegistryForTest,
  setOwnerOpenContents,
} from "./windowManager";

function createWire() {
  const listeners = new Map<string, Set<{ label: string; fn: (p: unknown) => void }>>();
  return (label: string): BusTransport => ({
    label,
    async emit(event, payload) {
      for (const e of listeners.get(event) ?? []) e.fn(payload);
    },
    async emitTo(target, event, payload) {
      for (const e of listeners.get(event) ?? []) if (e.label === target) e.fn(payload);
    },
    async listen(event, handler) {
      const entry = { label, fn: handler };
      const set = listeners.get(event) ?? new Set();
      set.add(entry);
      listeners.set(event, set);
      return () => set.delete(entry);
    },
  });
}

/** Records the order in which the chain was touched. */
function createAdapter(calls: string[]): IVaultAdapter {
  return {
    initialize: async () => {},
    dispose: async () => {},
    readTextFile: async () => "",
    writeTextFile: async (path: string) => {
      calls.push("write:" + path);
    },
    readBinaryFile: async () => new Uint8Array(),
    writeBinaryFile: async (path: string) => {
      calls.push("write-binary:" + path);
    },
    deleteItem: async (path: string, recursive?: boolean, confirmation?: DeletionConfirmation) => {
      if (confirmation?.confirmed) calls.push("confirmed:" + path);
      calls.push("delete:" + path + ":" + (recursive ? "recursive" : "single"));
    },
    renameItem: async (from: string, to: string) => {
      calls.push("rename:" + from + "->" + to);
    },
    createDir: async (path: string) => {
      calls.push("mkdir:" + path);
    },
    exists: async () => true,
    listDir: async () => [],
    getFileInfo: async (path: string) => {
      calls.push("getFileInfo:" + path);
      return { path, name: path, isDirectory: false, mtime: 4711, size: 3 };
    },
  } as unknown as IVaultAdapter;
}

/** An adapter with real file contents -- bookmarks are read-modify-write. */
function createFileAdapter(files: Map<string, string>): IVaultAdapter {
  return {
    initialize: async () => {},
    dispose: async () => {},
    readTextFile: async (path: string) => {
      const found = files.get(path);
      if (found === undefined) throw new VaultFileNotFoundError(path);
      return found;
    },
    writeTextFile: async (path: string, content: string) => {
      files.set(path, content);
    },
    deleteItem: async (path: string) => { files.delete(path); },
    exists: async (path: string) => files.has(path),
    listDir: async () => [],
    createDir: async () => {},
    getFileInfo: async (path: string) => ({ path, name: path, isDirectory: false, mtime: 1, size: 0 }),
  } as unknown as IVaultAdapter;
}

/** A provider target that records what it was asked to do. */
function createPimTarget(calls: string[], opts: { conflict?: boolean } = {}) {
  return {
    provider: "caldav" as const,
    async createEvent(calendarId: string) {
      calls.push("createEvent:" + calendarId);
      return { uid: "new-uid", etag: "e1" };
    },
    async updateEvent() {
      if (opts.conflict) throw new PimConflictError();
      calls.push("updateEvent");
      return { etag: "e2" };
    },
    async deleteEvent() {
      calls.push("deleteEvent");
    },
    async respondToEvent(_ref: unknown, response: string) {
      calls.push("respond:" + response);
    },
    async eventExists(ref: { uid: string }, asked?: { afterDelete?: boolean }) {
      calls.push(`eventExists:${ref.uid}:${asked?.afterDelete ? "after delete" : "plain"}`);
      return true;
    },
  } as never;
}

async function setup(opts: { metaChanged?: boolean; auxTimeoutMs?: number; pimConflict?: boolean; indexFails?: boolean; db?: import("@plainva/core").IDatabaseAdapter } = {}) {
  const wire = createWire();
  const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/vault");
  // The aux window belongs to a vault and says so on every message — that is
  // what picks the runtime once a second vault is open (stage D).
  const aux = createWindowBus(wire("aux-1"), opts.auxTimeoutMs, () => "/vault");
  busForTest = owner;

  const calls: string[] = [];
  const refreshed: Array<string[] | undefined> = [];
  const indexed: string[] = [];
  const indexFault = () => {
    if (opts.indexFails) throw new Error("database is locked");
  };
  const indexer = {
    indexFile: async (info: { path: string; mtime: number }) => {
      indexFault();
      indexed.push(info.path + "@" + info.mtime);
      return opts.metaChanged ?? false;
    },
    indexPath: async (path: string) => {
      indexFault();
      calls.push("indexPath:" + path);
      return "ok" as never;
    },
    removePathFromIndex: async (path: string) => {
      indexFault();
      calls.push("removeFromIndex:" + path);
    },
    relocatePathInIndex: async (from: string, to: string) => {
      indexFault();
      calls.push(`relocate:${from}->${to}`);
    },
    indexVaultFull: async () => {
      indexFault();
      calls.push("indexVaultFull");
    },
  };

  const triggered: string[] = [];
  const pimRuntime = {
    cache: { listAccounts: async () => [{ id: "acc-1", provider: "caldav", config: {} }] },
    buildTarget: async () => createPimTarget(calls, { conflict: opts.pimConflict }),
    worker: {
      start: () => {},
      stop: () => {},
      triggerImmediate: async (opts?: { afterWrite?: boolean }) => {
        triggered.push(opts?.afterWrite ? "after write" : "now");
      },
    },
    stop: () => {},
  } as never;

  const reindexed: string[] = [];
  const syncCalls: string[] = [];
  const commentCalls: string[] = [];
  const historyCalls: string[] = [];
  const dispose = await installOwnerBus({
    ...(opts.db ? { db: opts.db } : {}),
    // The workspace revision history (finding 2026-09-07): records the ask,
    // answers with fixed values so the wire's fidelity is what is tested.
    workspaceHistory: {
      list: async (path) => {
        historyCalls.push("list:" + path);
        return [{ revisionId: "r1" }] as never;
      },
      read: async (revisionId) => {
        historyCalls.push("read:" + revisionId);
        return new Uint8Array([104, 105]);
      },
    },
    vaultPath: "/vault",
    vaultAdapter: createAdapter(calls),
    indexer: indexer as never,
    pimRuntime,
    refresh: (paths) => refreshed.push(paths),
    refreshVault: async () => {
      reindexed.push("refresh");
    },
    rebuildIndex: async () => {
      reindexed.push("rebuild");
    },
    syncWorker: {
      triggerImmediate: () => {
        syncCalls.push("now");
      },
      retryFailed: () => {
        syncCalls.push("retry");
      },
    },
    // The comment surface (Vorschlagsmodus, V7): records what the owner was
    // asked, answers with fixed values so the wire's fidelity is what is tested.
    comments: {
      capabilities: async (path) => {
        commentCalls.push("capabilities:" + path);
        return ["comment.read", "comment.create"];
      },
      list: async (path) => {
        commentCalls.push("list:" + path);
        return [];
      },
      listPublication: async (path) => {
        commentCalls.push("publication:" + path);
        return [];
      },
      members: async () => {
        commentCalls.push("members");
        return [];
      },
      selfId: async () => {
        commentCalls.push("self");
        return "m1";
      },
      post: async ({ path, body, batch }) => {
        commentCalls.push("post:" + path + ":" + body + ":" + (batch?.batchId ?? "-"));
      },
      resolve: async ({ commentId, suggestionOutcome }) => {
        commentCalls.push("resolve:" + commentId + ":" + (suggestionOutcome ?? "-"));
      },
      retract: async ({ commentId }) => {
        commentCalls.push("retract:" + commentId);
      },
      retry: async (outboxId) => {
        commentCalls.push("retry:" + outboxId);
      },
      discard: async (outboxId) => {
        commentCalls.push("discard:" + outboxId);
      },
      status: async () => {
        commentCalls.push("status");
        return { phase: "active" } as never;
      },
      state: async () => ({ mode: "workspace" as const, hasOutbox: true }),
      move: async () => {},
    },
  });
  const disposeApp = await installOwnerAppBus();

  return {
    aux,
    wire,
    calls,
    refreshed,
    indexed,
    triggered,
    reindexed,
    syncCalls,
    commentCalls,
    historyCalls,
    dispose: () => {
      dispose();
      disposeApp();
    },
  };
}

beforeEach(() => {
  syncStatusStore.resetAll();
  resetWindowRegistryForTest();
  resetVaultRuntimes();
  knownWindows.clear();
  consumePendingTreeReveal();
  setOwnerOpenContents([]);
  focusedWindows.length = 0;
  drafts.length = 0;
  flushed.length = 0;
});

describe("delegated mutations", () => {
  it("keeps the same conflict session across auxiliary windows and resolves on its vault owner", async () => {
    const wire = createWire();
    const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/owner-vault");
    const aux = createWindowBus(wire("aux-conflict"), undefined, () => "/owner-vault");
    busForTest = owner;
    const content = new Map([["Note.md", "foreign text"]]);
    const db = await realSqlite();
    const raw = createFileAdapter(content), actual = new ConflictAwareVaultAdapter(raw, new SyncStateRepository(db));
    const stop = await installOwnerBus({ vaultPath: "/owner-vault", vaultAdapter: actual, indexer: null, pimRuntime: null,
      refresh: () => {}, refreshVault: async () => {}, rebuildIndex: async () => {}, syncWorker: null });
    try {
      const remote = new RemoteVaultAdapter(raw, aux, "/owner-vault");
      const first = await remote.writeEditorText("Note.md", "local text", "base text");
      expect(first.session).not.toBeNull();
      const transferred = new RemoteVaultAdapter(raw, aux, "/owner-vault");
      expect((await transferred.getConflictSession("Note.md"))?.workingCopyPath).toBe(first.session!.workingCopyPath);
      for (let i = 0; i < 100; i++) await transferred.writeEditorText("Note.md", `local ${i}`, i ? `local ${i - 1}` : "local text");
      expect(await transferred.listConflictSessions()).toHaveLength(1);
      expect(content.get("Note.md")).toBe("foreign text");
      expect(content.get(first.session!.workingCopyPath)).toBe("local 99");
      await transferred.resolveConflict("Note.md", { originalText: "foreign text", copyText: "local 99", content: "merged text" });
      expect(await transferred.getConflictSession("Note.md")).toBeNull();
      expect(content.get("Note.md")).toBe("merged text");
      expect(content.has(first.session!.workingCopyPath)).toBe(false);
    } finally { stop(); await db.close(); }
  });
  describe("a change of a file where it lies, from an auxiliary window", () => {
    // `updateTextFile` in a window beside the main one: the change is a function and cannot travel,
    // so the owner hands out what the file is and writes what the window made of it — if the file
    // still is that (finding 2026-10-12).
    async function ownerWith(files: Map<string, string>, indexed: string[] = []) {
      const wire = createWire();
      const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/owner-vault");
      const aux = createWindowBus(wire("aux-update"), undefined, () => "/owner-vault");
      busForTest = owner;
      const db = await realSqlite();
      const raw = createFileAdapter(files), chain = new ConflictAwareVaultAdapter(raw, new SyncStateRepository(db));
      const indexer = { indexFile: async (info: { path: string }) => { indexed.push(info.path); return false; } };
      const stop = await installOwnerBus({ vaultPath: "/owner-vault", vaultAdapter: chain, indexer: indexer as never, pimRuntime: null,
        refresh: () => {}, refreshVault: async () => {}, rebuildIndex: async () => {}, syncWorker: null });
      return { aux, raw, chain, remote: new RemoteVaultAdapter(raw, aux, "/owner-vault"), close: async () => { stop(); await db.close(); } };
    }
    const done = (text: string) => text.replace("status: open", "status: done");

    it("starts from the file as the owner's chain finds it — also one somebody changed below the chain", async () => {
      const files = new Map<string, string>(), indexed: string[] = [];
      const { chain, raw, remote, close } = await ownerWith(files, indexed);
      try {
        await chain.writeTextFile("Note.md", "---\nstatus: open\n---\nText.\n");
        await raw.writeTextFile("Note.md", "---\nstatus: waiting\n---\nText, changed by another program.\n");
        const update = await remote.updateTextFile("Note.md", (text) => text.replace("status: waiting", "status: done"));
        expect(update).toEqual({
          before: "---\nstatus: waiting\n---\nText, changed by another program.\n",
          text: "---\nstatus: done\n---\nText, changed by another program.\n",
          changed: true, conflict: null,
        });
        expect(files.get("Note.md")).toBe(update.text);
        expect(await chain.listConflictSessions()).toEqual([]);
        // The owner indexes what it wrote, as for every delegated write.
        expect(indexed).toEqual(["Note.md"]);
        // A change that leaves the file alone writes nothing and indexes nothing.
        expect((await remote.updateTextFile("Note.md", () => null)).changed).toBe(false);
        expect(indexed).toEqual(["Note.md"]);
      } finally { await close(); }
    });

    it("at a note with an open conflict it lands in the note and in the user's own version", async () => {
      const files = new Map<string, string>(), indexed: string[] = [];
      const { chain, raw, remote, close } = await ownerWith(files, indexed);
      try {
        const base = "---\nstatus: open\n---\nText.\n", theirs = base.replace("Text.", "Their text."), mine = base.replace("Text.", "My text.");
        await chain.writeTextFile("Note.md", base);
        await raw.writeTextFile("Note.md", theirs);
        const copy = (await remote.writeEditorText("Note.md", mine, base)).session!.workingCopyPath;
        indexed.length = 0;
        const update = await remote.updateTextFile("Note.md", done);
        expect(update.conflict).toEqual({ workingCopyPath: copy, changed: true });
        expect(files.get("Note.md")).toBe(done(theirs));
        expect(files.get(copy)).toBe(done(mine));
        expect(indexed.sort()).toEqual(["Note.md", copy].sort());
      } finally { await close(); }
    });

    it("is made again from what is there when another writer was faster, and gives up when the file never holds still", async () => {
      const files = new Map<string, string>([["Note.md", "one\n"]]);
      const { aux, raw, remote, close } = await ownerWith(files);
      try {
        // Another writer lands between this window's read and its write: once, then every time.
        let faster = 1, seen = 0;
        const request = aux.request.bind(aux);
        (aux as { request: unknown }).request = async (kind: string, args: unknown, options: unknown) => {
          if (kind === "update-write" && faster-- > 0) await raw.writeTextFile("Note.md", `${files.get("Note.md")}somebody else's line ${++seen}\n`);
          return (request as (...a: unknown[]) => Promise<unknown>)(kind, args, options);
        };
        const calls: string[] = [];
        const update = await remote.updateTextFile("Note.md", (text) => { calls.push(text); return `${text}mine\n`; });
        expect(calls).toEqual(["one\n", "one\nsomebody else's line 1\n"]);
        expect(update.text).toBe("one\nsomebody else's line 1\nmine\n");
        expect(files.get("Note.md")).toBe(update.text);

        faster = Number.POSITIVE_INFINITY;
        const before = files.get("Note.md")!;
        await expect(remote.updateTextFile("Note.md", (text) => `${text}mine again\n`)).rejects.toBeInstanceOf(TextFileChangedError);
        // Four attempts, and nothing of this window's written over anybody.
        expect(files.get("Note.md")).toBe(`${before}somebody else's line 2\nsomebody else's line 3\nsomebody else's line 4\nsomebody else's line 5\n`);
      } finally { await close(); }
    });
  });

  it("waits for a comment operation holding the same physical note's write lane", async () => {
    const { aux, calls, dispose } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const operation = withPendingWrite("/vault", "Note.md", () => gate);
    const writing = aux.request("write", { path: "Note.md", content: "later input" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).not.toContain("write:Note.md");
    release(); await Promise.all([operation, writing]);
    expect(calls.filter((call) => call === "write:Note.md")).toHaveLength(1);
    dispose();
  });

  it("notes a damaged full-text index an auxiliary window met: that window only reads the index", async () => {
    const db = await realSqlite();
    const { aux, dispose } = await setup({ db });
    expect(await readFullTextDamage(db)).toEqual({ state: "none" });
    // A damaged page met while reaching the full-text index, and FTS5's own check finds the index whole: nothing to note.
    expect(await aux.request("full-text-damaged", { reading: "perhaps" })).toBe(false);
    expect((await readFullTextDamage(db)).state).toBe("none");
    expect(await aux.request("full-text-damaged", { reading: "damaged" })).toBe(true);
    expect((await readFullTextDamage(db)).state).toBe("noted");
    dispose();
    await db.close();
  });

  it("writes through the owner's adapter and indexes the result", async () => {
    const { aux, calls, indexed, dispose } = await setup();

    await aux.request("write", { path: "Note.md", content: "hi" });

    expect(calls).toContain("write:Note.md");
    // Re-read AFTER the write, not the content that was sent: the conflict-aware
    // layer may have merged, and the index must match the file on disk.
    expect(calls.indexOf("getFileInfo:Note.md")).toBeGreaterThan(calls.indexOf("write:Note.md"));
    // The real mtime travels along, so the watcher can recognise its own echo.
    expect(indexed).toEqual(["Note.md@4711"]);
    dispose();
  });

  it("refreshes the views only when the metadata actually moved", async () => {
    const quiet = await setup({ metaChanged: false });
    await quiet.aux.request("write", { path: "Body.md", content: "prose" });
    // A pure prose edit deliberately skips the tree bump (fix C, 2026-07-08).
    expect(quiet.refreshed).toEqual([]);
    quiet.dispose();

    const loud = await setup({ metaChanged: true });
    await loud.aux.request("write", { path: "Meta.md", content: "---\ntitle: x\n---\n" });
    expect(loud.refreshed).toEqual([["Meta.md"]]);
    loud.dispose();
  });

  it("tells the other windows about a saved body", async () => {
    const { aux, dispose } = await setup();
    const heard: string[] = [];
    window.addEventListener("plainva-note-saved", (e) => heard.push((e as CustomEvent).detail.path));

    await aux.request("write", { path: "Card.md", content: "text" });

    // A pinboard card renders the BODY; without this it keeps the old text,
    // because a prose edit produces no index change to travel on.
    expect(heard).toEqual(["Card.md"]);
    dispose();
  });

  it("reconciles the whole index after a recursive delete", async () => {
    const { aux, calls, dispose } = await setup();

    await aux.request("delete", { path: "Folder", recursive: true });

    expect(calls).toContain("delete:Folder:recursive");
    // The descendants are unknown here, so patching single paths would leave
    // orphan rows behind.
    expect(calls).toContain("indexVaultFull");
    dispose();
  });

  it("patches just the one path for a single delete", async () => {
    const { aux, calls, dispose } = await setup();
    await aux.request("delete", { path: "Note.md" });
    expect(calls).toContain("removeFromIndex:Note.md");
    expect(calls).not.toContain("indexVaultFull");
    dispose();
  });

  it("moves the index entry with a rename", async () => {
    const { aux, calls, dispose } = await setup();
    await aux.request("rename", { from: "Old.md", to: "New.md" });
    expect(calls).toContain("rename:Old.md->New.md");
    expect(calls).toContain("relocate:Old.md->New.md");
    expect(calls).not.toContain("removeFromIndex:Old.md");
    expect(calls).toContain("indexPath:New.md");
    dispose();
  });

  it("answers a write that landed as written, though the index after it fails (open-items plan 3.117)", async () => {
    // The window's editor takes its text as saved only on a success; a failure
    // here, for a write that is on disk, made the next save merge against the
    // old text (a conflict copy) and a quick capture write its line twice.
    const { aux, calls, dispose } = await setup({ indexFails: true });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(aux.request("write", { path: "Note.md", content: "hi" })).resolves.toBeUndefined();
    await expect(aux.request("write-binary", { path: "Pic.png", base64: "AA==" })).resolves.toBeUndefined();
    await expect(aux.request("rename", { from: "Old.md", to: "New.md" })).resolves.toBeUndefined();
    await expect(aux.request("delete", { path: "Gone.md" })).resolves.toBeUndefined();
    expect(calls).toEqual(expect.arrayContaining(["write:Note.md", "write-binary:Pic.png", "rename:Old.md->New.md", "delete:Gone.md:single"]));
    // Said as what it is: written, and the index did not follow.
    // A write and a binary write say it here; a rename and a deletion are followed by `applyIndexChanges`,
    // which never throws since Sammelplan 3.111 no. 7 and leaves the path to the watcher, saying so itself.
    expect(errors.mock.calls.map(([message]) => String(message)).filter((message) => /written.*index/i.test(message))).toHaveLength(2);
    expect(warnings.mock.calls.map(([message]) => String(message)).filter((message) => /index could not follow/i.test(message)).length).toBeGreaterThanOrEqual(2);
    errors.mockRestore();
    warnings.mockRestore();
    dispose();
  });

  it("keeps the journal on the owner's side of the wire", async () => {
    const { aux, dispose } = await setup();

    await aux.request("draft-record", { vaultPath: "/vault", notePath: "A.md", text: "typed", revision: 7 });
    // An auxiliary window has no write access to app data, so a snapshot it
    // could not store would be a crash-safety promise that is not kept.
    expect(drafts).toEqual([{ kind: "record", notePath: "A.md", revision: 7 }]);

    await aux.request("draft-clear", { vaultPath: "/vault", notePath: "A.md", upToRevision: null });
    // `null` is how Infinity survives JSON — a forced clear, not "revision 0".
    expect(drafts[1]).toEqual({ kind: "clear", notePath: "A.md", revision: Infinity });
    dispose();
  });

  it("moves the journal once for a move an auxiliary window asked for, which the chain already took along (second review, F4b)", async () => {
    expect.hasAssertions();
    const { aux, dispose } = await setup();
    try {
      // The auxiliary window's rename landed through this window's chain, whose
      // port moved the entries (`vaultChainPorts.ts`) - then the auxiliary
      // window's own file operation asks for the same move.
      noteChainRelocated("/vault", "A.md", "B.md");
      await aux.request("draft-relocate", { vaultPath: "/vault", moves: [{ from: "A.md", to: "B.md" }, { from: "C.md", to: "D.md" }] });
      expect(drafts).toEqual([{ kind: "relocate", notePath: "C.md->D.md" }]);
      // A move the chain never told (another vault, or told once already) moves.
      noteChainRelocated("/other", "E.md", "F.md");
      await aux.request("draft-relocate", { vaultPath: "/vault", moves: [{ from: "A.md", to: "B.md" }, { from: "E.md", to: "F.md" }] });
      expect(drafts.slice(1)).toEqual([{ kind: "relocate", notePath: "A.md->B.md" }, { kind: "relocate", notePath: "E.md->F.md" }]);
    } finally {
      dispose();
    }
  });

  it("flushes a pending save in this window before the other one writes", async () => {
    const { aux, dispose } = await setup();
    await aux.request("flush-pending", { path: "Shared.md" });
    expect(flushed).toEqual(["Shared.md"]);
    dispose();
  });
});


describe("calendar writes from another window", () => {
  it("runs the provider call in the owner, with the owner's target", async () => {
    const { aux, calls, dispose } = await setup();

    const res = await aux.request("pim-write", {
      accountId: "acc-1",
      op: { kind: "createEvent", calendarId: "cal-1", draft: { title: "Standup", allDay: false, start: { ts: 1 }, end: { ts: 2 }, createAs: "plainva-standup" } },
    });

    // One refresh token now serves files, calendar and mail of an account
    // (cloud accounts stage B): a second window renewing it in parallel
    // invalidates the whole account, so the round trip belongs here.
    expect(calls).toContain("createEvent:cal-1");
    expect(res).toEqual({ ok: true, uid: "new-uid", etag: "e1", href: undefined });
    dispose();
  });

  it("answers a moved remote with a value instead of an exception", async () => {
    const { aux, dispose } = await setup({ pimConflict: true });

    const res = await aux.request("pim-write", {
      accountId: "acc-1",
      op: { kind: "updateEvent", ref: { calendarId: "cal-1", uid: "u1" }, draft: { title: "x", allDay: false, start: { ts: 1 }, end: { ts: 2 } } },
    });

    // PimConflictError cannot survive JSON, and the caller's instanceof check
    // is what decides between "re-pull and reopen" and "show an error".
    expect(res).toEqual({ conflict: true });
    dispose();
  });

  it("forwards an RSVP", async () => {
    const { aux, calls, dispose } = await setup();
    await aux.request("pim-write", {
      accountId: "acc-1",
      op: { kind: "respondToEvent", ref: { calendarId: "cal-1", uid: "u1" }, response: "accepted" },
    });
    expect(calls).toContain("respond:accepted");
    dispose();
  });

  it("asks whether the provider holds an event the way the window asked: after a delete, at its address alone (issue 119, re-add)", async () => {
    const { aux, calls, dispose } = await setup();
    const plain = await aux.request("pim-write", { accountId: "acc-1", op: { kind: "eventExists", ref: { calendarId: "cal-1", uid: "u1" } } });
    const afterDelete = await aux.request("pim-write", { accountId: "acc-1", op: { kind: "eventExists", ref: { calendarId: "cal-1", uid: "u2" }, opts: { afterDelete: true } } });
    expect(plain).toEqual({ ok: true, exists: true });
    expect(afterDelete).toEqual({ ok: true, exists: true });
    expect(calls.filter((c) => c.startsWith("eventExists"))).toEqual(["eventExists:u1:plain", "eventExists:u2:after delete"]);
    dispose();
  });

  it("refuses an account this vault does not have", async () => {
    const { aux, dispose } = await setup();
    await expect(
      aux.request("pim-write", { accountId: "ghost", op: { kind: "deleteEvent", ref: { calendarId: "c", uid: "u" } } }),
    ).rejects.toThrow(/unknown calendar account/);
    dispose();
  });

  it("hands a refresh to the one worker there is", async () => {
    const { aux, triggered, dispose } = await setup();
    await aux.request("pim-refresh", {});
    // A poller per window would multiply provider traffic and write the same
    // cache tables from several sides.
    expect(triggered).toEqual(["now"]);
    // A refresh after a write in that window keeps saying so (issue 119).
    await aux.request("pim-refresh", { afterWrite: true });
    expect(triggered).toEqual(["now", "after write"]);
    dispose();
  });
});

describe("routing a request for content", () => {
  it("brings the central window forward when a tab holds the content", async () => {
    const { aux, dispose } = await setup();
    setOwnerOpenContents(["Tabbed.md"]);
    const shown: string[] = [];
    window.addEventListener("plainva-window-show-content", (e) =>
      shown.push((e as CustomEvent).detail.path),
    );

    const result = await aux.request("open-content", { path: "Tabbed.md", from: "aux-1" });

    expect(result).toEqual({ where: "owner" });
    expect(focusedWindows).toEqual(["main"]);
    expect(shown).toEqual(["Tabbed.md"]);
    dispose();
  });

  it("lets the asking window draw content nobody has", async () => {
    const { aux, dispose } = await setup();
    const result = await aux.request("open-content", { path: "Fresh.md", from: "aux-1" });
    expect(result).toEqual({ where: "caller" });
    expect(focusedWindows).toEqual([]);
    dispose();
  });
});

describe("the disposer", () => {
  it("stops answering after the vault changes", async () => {
    // A short timeout so the test measures "nobody answers" rather than the
    // production 15 s an auxiliary window is willing to wait.
    const { aux, calls, dispose } = await setup({ auxTimeoutMs: 50 });
    dispose();
    busForTest = null;

    // The handler is gone, so nothing writes through a chain that belongs to a
    // vault which is no longer open.
    await expect(aux.request("write", { path: "Stale.md", content: "x" })).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("what an auxiliary window reports about itself (P4)", () => {
  it("makes its background tabs findable for dedup", async () => {
    const { aux, dispose } = await setup();
    const rec = await openAuxWindow({ role: "aux", vaultPath: "/vault", content: "One.md" });

    await aux.request("window-contents", { label: rec.label, active: "Two.md", contents: ["One.md", "Two.md"] });

    // The registry lives in the central window; without this report it would
    // only ever know the note a window was OPENED with, and every further tab
    // over there would be invisible to the "open once" rule.
    expect(findWindowForContent("/vault", "Two.md")?.label).toBe(rec.label);
    expect(findWindowForContent("/vault", "One.md")?.label).toBe(rec.label);
    dispose();
  });

  it("remembers a pin across a restart", async () => {
    const { aux, dispose } = await setup();
    const rec = await openAuxWindow({ role: "aux", vaultPath: "/vault", content: "Note.md" });

    await aux.request("window-always-on-top", { label: rec.label, value: true });

    // The pin belongs to the window, and the window list is what a restart
    // reads: a pin the central window never heard about would be gone.
    expect(listAuxWindows().find((w) => w.label === rec.label)?.alwaysOnTop).toBe(true);
    dispose();
  });
});

describe("surfaces and runs that belong to the central window", () => {
  /** Every target, and the event the owner's own buttons already dispatch. */
  const targets = [
    ["settings", "plainva-open-sync-settings"],
    ["import", "plainva-open-import-wizard"],
    ["sync-error", "plainva-show-sync-error"],
    ["update-indexes", "plainva-update-all-indexes"],
    ["backup", "plainva-backup-now"],
    ["new-window", "plainva-open-full-window"],
  ] as const;

  for (const [surface, event] of targets) {
    it(`brings the window forward and raises ${surface} there`, async () => {
      const { aux, dispose } = await setup();
      const seen: string[] = [];
      const on = () => seen.push(event);
      window.addEventListener(event, on);

      await aux.request("owner-surface", { surface });

      // Focus first: a dialog in a window the user cannot see is the same as
      // doing nothing, only more confusing.
      expect(focusedWindows).toEqual(["main"]);
      expect(seen).toEqual([event]);
      window.removeEventListener(event, on);
      dispose();
    });
  }

  it("names the vault a new window should show (stage D)", async () => {
    // Since stage D the asking window may be looking at a different vault than
    // this one: without the target the new window would open on the owner's.
    const { aux, dispose } = await setup();
    let detail: unknown = null;
    const on = (e: Event) => { detail = (e as CustomEvent).detail; };
    window.addEventListener("plainva-open-full-window", on);

    await aux.request("owner-surface", { surface: "new-window", vaultPath: "/vaults/B" });

    expect(detail).toEqual({ vaultPath: "/vaults/B" });
    window.removeEventListener("plainva-open-full-window", on);
    dispose();
  });

  it("carries the settings target along", async () => {
    const { aux, dispose } = await setup();
    let detail: unknown = null;
    const on = (e: Event) => (detail = (e as CustomEvent).detail);
    window.addEventListener("plainva-open-sync-settings", on);

    await aux.request("owner-surface", { surface: "settings", provider: "webdav", area: "backup" });

    // Without this a deep link from another window would land on the settings
    // root and leave the user to find the page again.
    expect(detail).toEqual({ provider: "webdav", area: "backup" });
    window.removeEventListener("plainva-open-sync-settings", on);
    dispose();
  });

  it("carries the dialog an AI notice asked for in another window (C12)", async () => {
    const { aux, dispose } = await setup();
    let detail: unknown = null;
    const on = (e: Event) => (detail = (e as CustomEvent).detail);
    window.addEventListener("plainva-open-sync-settings", on);

    await aux.request("owner-surface", { surface: "settings", area: "ai", aiIntent: { kind: "model", profile: "strong" } });

    // The page that opens the dialog is the central window's: without the
    // intent it showed the AI page and nothing on it.
    expect(detail).toMatchObject({ area: "ai", aiIntent: { kind: "model", profile: "strong" } });
    window.removeEventListener("plainva-open-sync-settings", on);
    dispose();
  });
});

describe("re-reading the vault from a client window", () => {
  it("runs the cheap reconcile in the central window", async () => {
    const { aux, reindexed, dispose } = await setup();

    await aux.request("reindex", { scope: "refresh" });

    // The indexer belongs to the owner: a client holds a read-only connection
    // to the index by design, so the button in its tree header asks rather than
    // writes (multi-window C1).
    expect(reindexed).toEqual(["refresh"]);
    dispose();
  });

  it("runs the full rebuild in the central window", async () => {
    const { aux, reindexed, dispose } = await setup();

    await aux.request("reindex", { scope: "rebuild" });

    expect(reindexed).toEqual(["rebuild"]);
    dispose();
  });
});

/**
 * Sync from a second window (multi-window C3).
 *
 * There is one worker per vault and it runs here. A client can therefore only
 * SHOW the status and ASK for the two things the status bar offers — plus the
 * one thing that is not a button at all and is the reason this RPC carries a
 * third case (see below).
 */
describe("sync control from a client window", () => {
  it("passes the two status-bar buttons to the one worker", async () => {
    const { aux, syncCalls, dispose } = await setup();

    await aux.request("sync-control", { what: "now" });
    await aux.request("sync-control", { what: "retry" });

    expect(syncCalls).toEqual(["now", "retry"]);
    dispose();
  });

  it("carries confirmation with the actual delete RPC through the client adapter", async () => {
    const { aux, calls, syncCalls, dispose } = await setup();
    const adapter = new RemoteVaultAdapter(createAdapter([]), aux, "/vault");
    await adapter.deleteItem("Notes/old", true, { confirmed: true });
    expect(calls).toContain("confirmed:Notes/old");
    expect(calls).toContain("delete:Notes/old:recursive");
    expect(syncCalls).toEqual([]);
    dispose();
  });

  it("survives a vault that does not sync", async () => {
    // `syncWorker` is null between vaults and for a local vault; a request that
    // arrives then must be ignored, not throw across the bus.
    const { aux, dispose } = await setup();
    await expect(aux.request("sync-control", { what: "now" })).resolves.toBeUndefined();
    dispose();
  });
});

describe("the sync status the other windows see", () => {
  it("broadcasts every change, and only changes", async () => {
    const { aux, dispose } = await setup();
    const seen: Array<{ status: string; message?: string | null }> = [];
    const off = await aux.onBroadcast("sync-status", (p) => seen.push(p));
    const stop = installSyncStatusMirror("/vault");

    syncStatusStore.set("/vault", { status: "syncing", message: null });
    syncStatusStore.set("/vault", { status: "syncing", message: null });
    syncStatusStore.set("/vault", { status: "error", message: "no route to host" });
    await new Promise((r) => setTimeout(r, 0));

    // The middle set is a no-op for the reader, and the store fires on every
    // write — an unfiltered mirror would put a bus message on the wire for each
    // file of a thousand-file cycle.
    expect(seen.map((s) => s.status)).toEqual(["syncing", "error"]);
    expect(seen[1]?.message).toBe("no route to host");
    stop();
    off();
    dispose();
  });
  it("carries the first pull to a window that does not own the vault (second review of O8)", async () => {
    // The owner files under "/vault"; the client window's own copy is kept apart
    // under "/client" so the test sees only what crossed the bus.
    const { aux, dispose } = await setup();
    const off = await aux.onBroadcast("sync-status", (p) => applyMirroredSyncStatus("/client", p));
    const stop = installSyncStatusMirror("/vault");

    syncStatusStore.set("/vault", { status: "syncing", message: null, provider: "drive", firstPullDone: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(isFirstPullPending(syncStatusStore.get("/client"))).toBe(true);

    // The owner's first cycle ends; the status itself need not change for the mark to travel.
    syncStatusStore.set("/vault", { status: "syncing", message: null, firstPullDone: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(syncStatusStore.get("/client").firstPullDone).toBe(true);
    expect(isFirstPullPending(syncStatusStore.get("/client"))).toBe(false);
    stop();
    off();
    dispose();
  });

  it("says how many path changes it told for the vault, for a window that began to listen late (first review of the follow-up, H1)", async () => {
    const { aux, dispose } = await setup();
    const before = await aux.request("path-change-count", {}, { vaultPath: "/vault" });
    stampPathChange("/vault", { kind: "moved", from: "A.md", to: "B.md" });
    stampPathChange("/vault", { kind: "moved", from: "B.md", to: "C.md" });
    const after = await aux.request("path-change-count", {}, { vaultPath: "/vault" });
    expect(after).toEqual({ epoch: before.epoch, n: before.n + 2 });
    dispose();
  });

  it("says whether a path changes told since a number touched it, for a write across a gap (third review of the follow-up, O1)", async () => {
    const { aux, dispose } = await setup();
    const { epoch, n } = await aux.request("path-change-count", {}, { vaultPath: "/vault" });
    stampPathChange("/vault", { kind: "moved", from: "Doc.md", to: "Archiv.md" });
    const ask = (path: string) => aux.request("path-untouched-since", { path, epoch, n }, { vaultPath: "/vault" });
    expect([await ask("Other.md"), await ask("Doc.md")]).toEqual([true, false]);
    dispose();
  });

  it("a window opened during the first pull asks once and says \"being loaded\" (third review of O8)", async () => {
    // The owner reached its state before the window opened: no change follows to carry it.
    syncStatusStore.set("/vault", { status: "syncing", message: null, provider: "drive", firstPullDone: false });
    const { aux, dispose } = await setup();
    const asked = await aux.request("sync-status-now", {}, { vaultPath: "/vault" });
    expect(asked).toMatchObject({ status: "syncing", provider: "drive", firstPullDone: false });
    // The window files the answer under the vault it holds ("/client" stands for its own copy).
    expect(isFirstPullPending(syncStatusStore.get("/client"))).toBe(false);
    await askSyncStatus({ request: (async () => asked) as never }, "/client");
    expect(isFirstPullPending(syncStatusStore.get("/client"))).toBe(true);
    // No runtime answers: nothing is filed, nothing is thrown.
    await askSyncStatus({ request: (async () => { throw new Error("timeout"); }) as never }, "/other");
    expect(syncStatusStore.get("/other").firstPullDone).toBeUndefined();
    dispose();
  });

  it("carries a failed first pull: the other window shows the vault as it is too (third review of O8)", async () => {
    const { aux, dispose } = await setup();
    const off = await aux.onBroadcast("sync-status", (p) => applyMirroredSyncStatus("/client", p));
    const stop = installSyncStatusMirror("/vault");
    syncStatusStore.set("/vault", { status: "syncing", message: null, provider: "drive", firstPullDone: false });
    syncStatusStore.set("/vault", { status: "retrying", message: "offline", retryAt: 5 });
    syncStatusStore.set("/vault", { status: "syncing", message: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(syncStatusStore.get("/client").firstPullFailed).toBe(true);
    expect(isFirstPullPending(syncStatusStore.get("/client"))).toBe(false);
    stop();
    off();
    dispose();
  });
});

/**
 * Two open vaults, one process (stage D).
 *
 * This is the assertion the whole addressing package exists for: with a runtime
 * per open vault, both of them register `write`, and a write that reached the
 * wrong one would go through the wrong adapter chain — into another vault's
 * backup history, another vault's sync queue, another vault's files.
 */
describe("owner bus with two vaults open", () => {
  it("writes through the chain of the vault the caller named", async () => {
    const wire = createWire();
    const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/A");
    const onB = createWindowBus(wire("full-2"), 200, () => "/B");
    busForTest = owner;

    const callsA: string[] = [];
    const callsB: string[] = [];
    const runtime = (vaultPath: string, calls: string[]) =>
      installOwnerBus({
        vaultPath,
        vaultAdapter: createAdapter(calls),
        indexer: null,
        pimRuntime: null,
        refresh: () => {},
        refreshVault: async () => {},
        rebuildIndex: async () => {},
        syncWorker: null,
      });

    const stopA = await runtime("/A", callsA);
    const stopB = await runtime("/B", callsB);
    try {
      await onB.request("write", { path: "Note.md", content: "from B" });
      expect(callsB).toEqual(["write:Note.md"]);
      expect(callsA).toEqual([]);
    } finally {
      stopA();
      stopB();
    }
  });

  it("stars a note in the vault the request named, not the one the owner is drawing", async () => {
    const wire = createWire();
    // The owner window draws A; the auxiliary window was popped out of B.
    const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/A");
    const onB = createWindowBus(wire("aux-2"), 200, () => "/B");
    busForTest = owner;

    const filesA = new Map<string, string>();
    const filesB = new Map<string, string>();
    const announced: Array<{ vaultPath?: string; bookmarks?: string[] }> = [];
    const onChanged = (e: Event) =>
      announced.push((e as CustomEvent<{ vaultPath?: string; bookmarks?: string[] }>).detail);
    window.addEventListener("plainva-bookmarks-changed", onChanged);

    const runtime = (vaultPath: string, files: Map<string, string>) =>
      installOwnerBus({
        vaultPath,
        vaultAdapter: createFileAdapter(files),
        indexer: null,
        pimRuntime: null,
        refresh: () => {},
        refreshVault: async () => {},
        rebuildIndex: async () => {},
        syncWorker: null,
      });

    const stopA = await runtime("/A", filesA);
    const stopB = await runtime("/B", filesB);
    try {
      await onB.request("toggle-bookmark", { path: "Deep/Note.md" });

      // The star lands in B's list. Until D6 the handler only shouted into the
      // owner's DOM, and the shell of the vault that window was SHOWING answered
      // -- writing a B path into A's bookmarks.
      expect(filesB.get(".plainva/bookmarks.json")).toContain("Deep/Note.md");
      expect(filesA.has(".plainva/bookmarks.json")).toBe(false);
      // And the news carries its address, so a window drawing another vault can
      // tell that it is not meant.
      expect(announced).toEqual([{ vaultPath: "/B", bookmarks: [{ type: "file", path: "Deep/Note.md" }] }]);
    } finally {
      window.removeEventListener("plainva-bookmarks-changed", onChanged);
      stopA();
      stopB();
    }
  });

  it("answers a request from a window whose vault is closed instead of hanging", async () => {
    const wire = createWire();
    const owner = createWindowBus(wire(OWNER_LABEL), undefined, () => "/A");
    const onGone = createWindowBus(wire("full-3"), 120, () => "/gone");
    busForTest = owner;

    const calls: string[] = [];
    const stop = await installOwnerBus({
      vaultPath: "/A",
      vaultAdapter: createAdapter(calls),
      indexer: null,
      pimRuntime: null,
      refresh: () => {},
      refreshVault: async () => {},
      rebuildIndex: async () => {},
      syncWorker: null,
    });
    try {
      // Nobody holds "/gone" any more. The open vault must not stand in for it:
      // a write answered by the wrong runtime is worse than one that fails.
      await expect(onGone.request("write", { path: "N.md", content: "x" })).rejects.toThrow();
      expect(calls).toEqual([]);
    } finally {
      stop();
    }
  });
});

/**
 * A note in its own window could neither comment nor suggest (finding
 * 2026-09-03): the client opens the vault without the workspace runtime and
 * the sideband bundle. Since V7 every question about remarks is answered by
 * the owner, with the functions its own editor calls.
 */
describe("remarks from a client window (Vorschlagsmodus, V7)", () => {
  it("answers who may comment, what was written and the workspace status with the owner's functions", async () => {
    const { aux, commentCalls, dispose } = await setup();
    expect(await aux.request("comment-capabilities", { path: "Note.md" })).toEqual(["comment.read", "comment.create"]);
    expect(await aux.request("comment-list", { path: "Note.md" })).toEqual([]);
    expect(await aux.request("comment-self", {})).toBe("m1");
    expect(await aux.request("workspace-status", {})).toEqual({ phase: "active" });
    expect(commentCalls).toEqual(["capabilities:Note.md", "list:Note.md", "self", "status"]);
    dispose();
  });

  it("posts, resolves and retracts through the owner - one path per remark, the round included", async () => {
    const { aux, commentCalls, dispose } = await setup();
    await aux.request("comment-post", { path: "Note.md", body: "", parentCommentId: null, anchor: null, suggestion: { replacement: "x" }, batch: { batchId: "r1", index: 0, note: null } });
    await aux.request("comment-resolve", { path: "Note.md", commentId: "c1", suggestionOutcome: "applied" });
    await aux.request("comment-retract", { path: "Note.md", commentId: "c1" });
    await aux.request("comment-retry", { outboxId: "o1" });
    expect(commentCalls).toEqual(["post:Note.md::r1", "resolve:c1:applied", "retract:c1", "retry:o1"]);
    dispose();
  });

  it("bridges the owner's comment event to the other windows", async () => {
    const { aux, dispose } = await setup();
    const seen: string[] = [];
    const off = await aux.onBroadcast("comments-changed", ({ path }) => {
      seen.push(path);
    });
    window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path: "Note.md" } }));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(seen).toEqual(["Note.md"]);
    off();
    dispose();
  });
});

describe("reveal in tree from a window without one (finding 2026-09-07)", () => {
  // An auxiliary window shows content and has no tree. Its "reveal in tree"
  // travels here, and the owner routes it to the window that shows the
  // CALLER's vault with a tree — the central window, or a full second one.
  it("parks the path and raises the event in the central window when it shows the vault", async () => {
    const { aux, dispose } = await setup();
    setHolderVault("/vault", OWNER_LABEL);
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail.path);
    window.addEventListener("plainva-reveal-folder", on);

    const result = await aux.request("reveal-in-tree", { path: "Notes/A.md" });

    expect(result).toEqual({ where: "owner" });
    // Focus first (a selection in a window nobody sees is nothing), then the
    // same two steps the owner's own ⋮ entry takes.
    expect(focusedWindows).toEqual(["main"]);
    expect(seen).toEqual(["Notes/A.md"]);
    expect(consumePendingTreeReveal()).toBe("Notes/A.md");
    window.removeEventListener("plainva-reveal-folder", on);
    dispose();
  });

  it("brings the full window holding the vault forward and tells it the path", async () => {
    const { aux, wire, dispose } = await setup();
    // Stage D: the central window shows another vault; a full window holds this one.
    setHolderVault("/other", OWNER_LABEL);
    setHolderVault("/vault", "full-1");
    knownWindows.add("full-1");
    await openAuxWindow({ role: "full", vaultPath: "/vault", label: "full-1" });
    const full = createWindowBus(wire("full-1"), undefined, () => "/vault");
    const told: Array<{ label: string; path?: string; tag?: string }> = [];
    await full.onBroadcast("reveal-path", (payload) => told.push(payload));
    const seenHere: string[] = [];
    const on = (e: Event) => seenHere.push((e as CustomEvent).detail.path);
    window.addEventListener("plainva-reveal-folder", on);

    const result = await aux.request("reveal-in-tree", { path: "Notes/B.md" });

    expect(result).toEqual({ where: "window" });
    expect(focusedWindows).toEqual(["full-1"]);
    expect(told).toEqual([{ label: "full-1", path: "Notes/B.md" }]);
    // Not here: the central window's tree belongs to another vault.
    expect(seenHere).toEqual([]);
    window.removeEventListener("plainva-reveal-folder", on);
    await full.dispose();
    dispose();
  });

  // The same route carries a TAG (finding 2026-09-19): a tag clicked in a note
  // opens the tag pane, and an auxiliary window has no sidebar to open it in.
  it("raises the tag event - not the tree's - in the central window", async () => {
    const { aux, dispose } = await setup();
    setHolderVault("/vault", OWNER_LABEL);
    const tags: string[] = [];
    const trees: unknown[] = [];
    const onTag = (e: Event) => tags.push((e as CustomEvent).detail.tag);
    const onTree = (e: Event) => trees.push((e as CustomEvent).detail);
    window.addEventListener("plainva-open-tag", onTag);
    window.addEventListener("plainva-reveal-folder", onTree);

    const result = await aux.request("reveal-in-tree", { tag: "project/site" });

    expect(result).toEqual({ where: "owner" });
    expect(focusedWindows).toEqual(["main"]);
    expect(tags).toEqual(["project/site"]);
    expect(trees).toEqual([]);
    expect(consumePendingTreeReveal()).toBeNull();
    window.removeEventListener("plainva-open-tag", onTag);
    window.removeEventListener("plainva-reveal-folder", onTree);
    dispose();
  });

  it("tells the full window holding the vault the tag", async () => {
    const { aux, wire, dispose } = await setup();
    setHolderVault("/other", OWNER_LABEL);
    setHolderVault("/vault", "full-1");
    knownWindows.add("full-1");
    await openAuxWindow({ role: "full", vaultPath: "/vault", label: "full-1" });
    const full = createWindowBus(wire("full-1"), undefined, () => "/vault");
    const told: Array<{ label: string; path?: string; tag?: string }> = [];
    await full.onBroadcast("reveal-path", (payload) => told.push(payload));

    const result = await aux.request("reveal-in-tree", { tag: "idea" });

    expect(result).toEqual({ where: "window" });
    expect(told).toEqual([{ label: "full-1", tag: "idea" }]);
    await full.dispose();
    dispose();
  });

  it("answers none to a request that names neither", async () => {
    const { aux, dispose } = await setup();
    setHolderVault("/vault", OWNER_LABEL);
    expect(await aux.request("reveal-in-tree", {})).toEqual({ where: "none" });
    expect(focusedWindows).toEqual([]);
    dispose();
  });

  it("says none when no window with a tree shows the vault", async () => {
    const { aux, dispose } = await setup();
    const seen: string[] = [];
    const on = (e: Event) => seen.push((e as CustomEvent).detail.path);
    window.addEventListener("plainva-reveal-folder", on);

    const result = await aux.request("reveal-in-tree", { path: "Notes/C.md" });

    expect(result).toEqual({ where: "none" });
    expect(focusedWindows).toEqual([]);
    expect(seen).toEqual([]);
    window.removeEventListener("plainva-reveal-folder", on);
    dispose();
  });
});

describe("workspace revisions for an auxiliary window (finding 2026-09-07)", () => {
  it("lists and reads through the owner's runtime, bytes base64 on the wire", async () => {
    const { aux, historyCalls, dispose } = await setup();

    const list = await aux.request("workspace-revisions", { path: "Note.md" });
    const read = await aux.request("workspace-revision-read", { revisionId: "r1" });

    expect(list).toEqual([{ revisionId: "r1" }]);
    // "hi" — a Uint8Array would not have survived the JSON.
    expect(read).toEqual({ base64: "aGk=" });
    expect(historyCalls).toEqual(["list:Note.md", "read:r1"]);
    dispose();
  });

  it("refuses a vault this owner does not serve", async () => {
    const { wire, dispose } = await setup();
    const stranger = createWindowBus(wire("aux-9"), 200, () => "/elsewhere");

    await expect(stranger.request("workspace-revisions", { path: "Note.md" })).rejects.toThrow(/timed out/);
    await stranger.dispose();
    dispose();
  });
});

describe("the quick-capture window hands its text over (plan Journal, J7)", () => {
  it("answers with the shell's verdict, and says so when no vault is open to take it", async () => {
    const { setQuickCaptureSink } = await import("./quickCapture");
    const { wire, dispose } = await setup();
    // The capture window belongs to no vault: its bus names none.
    const capture = createWindowBus(wire("capture-main"), 200, () => null);

    const without = await capture.request("journal-capture", { text: "a thought", task: false });
    expect(without.ok).toBe(false);

    const taken: Array<{ text: string; task: boolean }> = [];
    const off = setQuickCaptureSink(async (input) => { taken.push(input); return { ok: true }; });
    expect(await capture.request("journal-capture", { text: "a thought", task: true })).toEqual({ ok: true });
    expect(taken).toEqual([{ text: "a thought", task: true }]);

    off();
    await capture.dispose();
    dispose();
  });
});
