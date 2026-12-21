import { closeWaitNoteName, parkClosingSyncPlace, waitForClosingVault, waitWithDeadline } from "@plainva/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import ts from "typescript";
import { holdVaultSync, syncReleased, vaultSyncHeld } from "./syncHolds";
import { isCalledOffError } from "@plainva/core";
import { createRequire } from "node:module";
import { CommentActionNotStartedError } from "@plainva/core";
import { keepTextBeside, type CommentEditorSnapshot } from "@plainva/ui";
import { BackupVaultAdapter, createVaultCallOff, ConflictAwareVaultAdapter, ConflictError, QueueingVaultAdapter, SyncQueue, SyncStateRepository, isNotTextFileError, mergeEditorText, containsTextChanges, applyTextShape, editorTextOf, DEFAULT_TEXT_SHAPE, type IDatabaseAdapter } from "@plainva/core";
import { LocalVaultAdapter } from "../../../../packages/core/src/vault/LocalVaultAdapter";
import { realSqlite } from "../../../../packages/core/test/helpers/realSqlite";
import { createSaveCoordinator, type SaveCoordinator } from "../../../../packages/ui/src/lib/saveCoordinator";
import { createSaveFailureTeller, saveFailureReason } from "../../../../packages/ui/src/lib/saveRetry";
import { writeEditorSave } from "../../../../packages/ui/src/lib/editorSave";
import type { MobileVault } from "./vaultService";
import { vaultEntryName } from "./vaultEntryName";
import { retiredBoot } from "./bootRetirement";

// CodeMirror belongs to the shared UI package; load that exact installed copy.
type TestChange = { changes: { from: number; to: number; insert: string } };
interface TestEditorState { doc: { length: number; toString(): string }; update(spec: TestChange): { state: TestEditorState } }
const { EditorState } = createRequire(resolve("../../packages/ui/package.json"))("@codemirror/state") as {
  EditorState: { create(spec: { doc: string }): TestEditorState };
};

// Run the actual factory, note-save method and vault lifecycle functions.
// Only native boot/registry/notifications are replaced; files, conflict
// detection, backup layer, queued writes and SQLite are the real components.
const source = readFileSync(resolve("src/services/vaultService.ts"), "utf8");
const file = ts.createSourceFile("vaultService.ts", source, ts.ScriptTarget.Latest, true);
const parts: string[] = [];
let saveMethod = "", saverInit = "";
function visit(node: ts.Node) {
  if (ts.isFunctionDeclaration(node) && node.name &&
      ["inScreenTransitions", "leaveScreen", "backOnScreen", "clearScreen", "screenTransition", "drainedOnce", "savesOf", "removeVaultAndData", "switchVault", "switchTo", "settleBeforeClosing", "leaveVault", "closingKeys", "closingAt", "resumeOnScreen", "offerReload", "reloadActiveMobileVault", "retireBoot", "retiredStart", "runtimeOnScreen", "deleteVault", "rememberPersistedText", "rememberCommentWrite", "getLastPersistedText"].includes(node.name.text)) {
    parts.push(node.getText(file).replace(/^export /, ""));
  }
  if (ts.isMethodDeclaration(node) && node.name.getText(file) === "save") saveMethod = node.getText(file);
  if (ts.isVariableDeclaration(node) && node.name.getText(file) === "noteSaver") saverInit = node.initializer!.getText(file);
  ts.forEachChild(node, visit);
}
visit(file);
if (!saveMethod || !saverInit || parts.length !== 24) throw new Error("mobile save/lifecycle definitions missing");
const compiled = ts.transpileModule(
  "let screenTransitions = Promise.resolve(); let bootPromise = Promise.resolve(vault); let screen = { state: 'open', of: bootPromise, runtime: vault }; let bootSettled = true; let bootAbort = null; let bootEntry = null; let deferredReload = null; let bootEntryAnswer = Promise.resolve(null); let previousVaultId = null; let switching = null; const RELOAD_STEP = 'vault-reload'; const ABANDON_BOOT_AFTER_MS = 2000; const closingVaults = new Map(); const lastPersistedText = new Map(); const goneUnder = new Set(); const editorBaseText = new Map(); const editorTextShape = new Map(); const keptTexts = new Map();\n" +
  "const vaultOps = {" + saveMethod + "}; const noteSaver = " + saverInit + ";\n" + parts.join("\n"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  },
).outputText;

function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}
let roots: string[], databases: IDatabaseAdapter[], savers: SaveCoordinator<MobileVault>[];
beforeEach(() => { roots = []; databases = []; savers = []; });
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(savers.map((s) => s.flushAll()));
  await Promise.all(databases.map((db) => db.close()));
  await Promise.all(roots.map((root) => rm(root, { recursive: true, force: true })));
});
async function makeVault() {
  const root = await mkdtemp(join(tmpdir(), "plainva-save-recovery-"));
  roots.push(root);
  const raw = new LocalVaultAdapter(root);
  await raw.initialize();
  // An editor saves a note it already opened; creation has its own write path.
  await raw.writeTextFile("Note.md", "");
  const db = await realSqlite();
  databases.push(db);
  const queue = new SyncQueue(db);
  const repo = new SyncStateRepository(db);
  const files = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(new BackupVaultAdapter(raw), queue), repo);
  const vault = { vaultId: root, adapter: raw, files, db, indexer: null, ended: vi.fn(async () => {}), flushOwed: vi.fn(async () => {}), dispose: vi.fn(async () => {}) } as unknown as MobileVault;
  return { vault, raw, db, repo };
}
function harness(vault: MobileVault) {
  const events = new EventTarget();
  const drafts = new Map<string, { text: string; revision: number }>();
  const conflicts: Array<{ path: string; copy: string; vaultId: string }> = [];
  /** What the saver said to the person (its toasts). */
  const said: string[] = [];
  const stopped = vi.fn(async () => {});
  const activated = vi.fn(async () => {});
  const restarted = vi.fn(async (_v: MobileVault) => {});
  const deps = {
    holdVaultSync, syncReleased, vaultSyncHeld,
    isCalledOffError,
    // What `retireBoot` hands a running boot to (bootRetirement.ts), as in the module.
    retiredBoot,
    // The close's deadline (`settleBeforeClosing`), as in the module; its notice and its draft flush are not what is asked here.
    waitWithDeadline, waitForClosingVault, parkClosingSyncPlace, vaultEntryName, closeWaitNoteName, flushDraftsBeforeClosing: async () => {}, getVaultEntry: async () => ({ name: "" }),
    vault, createSaveCoordinator, createSaveFailureTeller, saveFailureReason, writeEditorSave, ConflictError, mergeEditorText, containsTextChanges, applyTextShape, editorTextOf, DEFAULT_TEXT_SHAPE,
    isNotTextFileError, keepTextBeside,
    writeDraft: (v: MobileVault, path: string, text: string, revision: number) =>
      drafts.set(JSON.stringify([v.vaultId, path]), { text, revision }),
    clearDraft: (v: MobileVault, path: string, revision: number) => {
      const key = JSON.stringify([v.vaultId, path]);
      if ((drafts.get(key)?.revision ?? Infinity) <= revision) drafts.delete(key);
    },
    noteConflict: (path: string, copy: string, vaultId: string) => { conflicts.push({ path, copy, vaultId }); },
    conflictCopyPath: () => { throw new Error("actual conflict path required"); },
    syncSoon: () => {}, toast: { warning: (m: string) => { said.push(m); }, error: (m: string) => { said.push(m); } }, i18n: { t: (s: string) => s },
    stopSyncAndDrain: stopped, setActiveVault: activated, reloadMobileSettingsForActiveVault: async () => {},
    // The close takes the sync off at once and drains it after the saves (`detachSync`): here, the stand-in above.
    detachSync: () => ({ drain: () => stopped(), place: null, running: true }),
    startSyncIfConfigured: restarted, foreignInputArmed: () => false, takeScreen: () => true,
    window: events, CustomEvent,
    LOCAL_VAULT_ID: "local",
    getActiveVaultEntry: async () => ({ id: "current", name: "" }),
    // The diagnostics of a failed index step are not what is asked here (stability plan R4).
    reportingTo: () => () => {}, reportBackground: () => {},
    console: { error: () => {}, warn: () => {} },
  };
  const result = new Function(...Object.keys(deps), compiled +
    "\nreturn {noteSaver,switchVault,reloadActiveMobileVault,deleteVault,getLastPersistedText,rememberPersistedText,rememberCommentWrite};")(...Object.values(deps)) as {
      noteSaver: SaveCoordinator<MobileVault>;
      switchVault(id: string): Promise<void>;
      reloadActiveMobileVault(): Promise<void>;
      deleteVault(id: string): Promise<void>;
      getLastPersistedText(v: MobileVault, path: string): string | null;
      rememberPersistedText(v: MobileVault, path: string, text: string): void;
      rememberCommentWrite(v: MobileVault, path: string, text: string): void;
    };
  savers.push(result.noteSaver);
  return { ...result, drafts, conflicts, stopped, activated, restarted, events, said };
}

const hostFile = ts.createSourceFile("EditorHost.tsx", readFileSync(resolve("src/EditorHost.tsx"), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let captureSource = "", confirmedSource = "";
function visitHost(node: ts.Node) {
  if (ts.isCallExpression(node) && node.expression.getText(hostFile) === "registerCommentEditor") captureSource = node.arguments[2].getText(hostFile);
  if (ts.isVariableDeclaration(node) && node.name.getText(hostFile) === "onSaveConfirmed") confirmedSource = node.initializer!.getText(hostFile);
  ts.forEachChild(node, visitHost);
}
visitHost(hostFile);
if (!captureSource || !confirmedSource) throw new Error("actual editor confirmation callbacks missing");
const hostCompiled = ts.transpileModule(`const capture = ${captureSource}; const confirmed = ${confirmedSource};`, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

function hostHarness(vault: MobileVault, h: ReturnType<typeof harness>, text: string) {
  let state = EditorState.create({ doc: text });
  const session = { view: { get state() { return state; }, dispatch(spec: { changes: { from: number; to: number; insert: string } }) {
    state = state.update(spec).state;
    h.noteSaver.schedule(vault, "Note.md", state.doc.toString());
  } }, applyExternalText(next: string) { state = state.update({ changes: { from: 0, to: state.doc.length, insert: next } }).state; } };
  const sessionRef: { current: typeof session | null } = { current: session };
  const deps = { session, sessionRef, vault, path: "Note.md", noteSaver: h.noteSaver,
    getLastPersistedText: h.getLastPersistedText, rememberPersistedText: h.rememberPersistedText, rememberCommentWrite: h.rememberCommentWrite,
    suggestingRef: { current: false }, window: h.events, CustomEvent, CommentActionNotStartedError };
  const callbacks = new Function(...Object.keys(deps), hostCompiled + "\nreturn {capture,confirmed};")(...Object.values(deps)) as {
    capture(): CommentEditorSnapshot; confirmed(event: Event): void;
  };
  h.events.addEventListener("m-editor-save-confirmed", callbacks.confirmed);
  return { ...callbacks, session, sessionRef };
}

describe("an editor that types into a runtime the close called off (review B2, round 7, S4)", () => {
  it("ends that save at once, keeps its text in the draft journal, says nothing, and holds no later close of the vault up", async () => {
    expect.hasAssertions();
    const a = await makeVault();
    // The runtime a close gave up on: its storage refuses every new call, for good (`createVaultCallOff`).
    const fence = createVaultCallOff();
    const left = { ...a.vault, files: fence.storage(a.vault.files) } as MobileVault;
    fence.callOff();
    const h = harness(left);
    // The editor stays mounted until the switch's event and schedules with its own `vault` (EditorHost: `noteSaver.schedule(vault, …)`).
    const editor = hostHarness(left, h, "");
    editor.session.view.dispatch({ changes: { from: 0, to: 0, insert: "typed as the vault closed" } });
    // Its flush on unmount (`noteSaver.flush(path, vault)`): refused once, by the fence.
    await expect(h.noteSaver.flush("Note.md", left)).rejects.toMatchObject({ name: "CalledOffError" });
    // THE DEFECT: the entry stayed pending for good, and every later close's flush of the vault was refused by it.
    expect(h.noteSaver.hasPending()).toBe(false);
    await expect(h.noteSaver.flushAll(a.vault)).resolves.toBeUndefined();
    // Its text is not lost: the draft journal has it, and offers it when the note opens again.
    expect(h.drafts.get(JSON.stringify([left.vaultId, "Note.md"]))?.text).toBe("typed as the vault closed");
    expect(h.said).toEqual([]);
    // The vault's next runtime saves through itself.
    h.noteSaver.schedule(a.vault, "Note.md", "typed again");
    await h.noteSaver.flush("Note.md", a.vault);
    expect(await a.raw.readTextFile("Note.md")).toBe("typed again");
  });
});

describe("mobile saves through the actual adapter and lifecycle chain", () => {
  it("adopts a confirmed comment write in its captured CodeMirror document", async () => {
    const a = await makeVault(), h = harness(a.vault);
    h.rememberPersistedText(a.vault, "Note.md", "The old sentence.");
    const editor = hostHarness(a.vault, h, "The old sentence.");
    const snapshot = editor.capture();
    await a.raw.writeTextFile("Note.md", "The new sentence.");
    snapshot.adopt("The new sentence.");
    expect(editor.session.view.state.doc.toString()).toBe("The new sentence.");
    expect(h.getLastPersistedText(a.vault, "Note.md")).toBe("The new sentence.");
    expect(h.noteSaver.hasPending()).toBe(false);
  });

  it("keeps input typed during a comment write and confirms the combined note through the real save chain", async () => {
    const a = await makeVault(), h = harness(a.vault);
    const original = "Welcome to the vault!";
    await a.raw.writeTextFile("Note.md", original); h.rememberPersistedText(a.vault, "Note.md", original);
    const editor = hostHarness(a.vault, h, original), snapshot = editor.capture(), release = gate();
    const operation = h.noteSaver.withWriteLock("Note.md", a.vault, async () => {
      await release.promise;
      await a.raw.writeTextFile("Note.md", "Welcome to the garden!");
      snapshot.adopt("Welcome to the garden!");
    });
    editor.session.view.dispatch({ changes: { from: original.length, to: original.length, insert: " More writing." } });
    const saved = h.noteSaver.flush("Note.md", a.vault);
    release.resolve(); await operation; await saved;
    expect(await a.raw.readTextFile("Note.md")).toBe("Welcome to the garden! More writing.");
    expect(editor.session.view.state.doc.toString()).toBe("Welcome to the garden! More writing.");
    expect(h.conflicts).toEqual([]);
    expect(h.drafts.size).toBe(0);
  });

  it("a receipt after navigation cannot overwrite the replacement editor or its base", async () => {
    const a = await makeVault(), h = harness(a.vault);
    h.rememberPersistedText(a.vault, "Note.md", "old");
    const editor = hostHarness(a.vault, h, "old"), snapshot = editor.capture();
    editor.sessionRef.current = null;
    h.rememberPersistedText(a.vault, "Note.md", "replacement session");
    snapshot.adopt("late receipt");
    expect(editor.session.view.state.doc.toString()).toBe("old");
    expect(h.getLastPersistedText(a.vault, "Note.md")).toBe("replacement session");
    expect(snapshot.current()).toBe(false);
  });

  it("a later completed save owns its base even when an older operation receipt arrives", async () => {
    const a = await makeVault(), h = harness(a.vault);
    await a.raw.writeTextFile("Note.md", "old"); h.rememberPersistedText(a.vault, "Note.md", "old");
    const editor = hostHarness(a.vault, h, "old"), snapshot = editor.capture();
    editor.session.view.dispatch({ changes: { from: 0, to: 3, insert: "newer" } });
    await h.noteSaver.flush("Note.md", a.vault);
    snapshot.adopt("older receipt");
    expect(editor.session.view.state.doc.toString()).toBe("newer");
    expect(h.getLastPersistedText(a.vault, "Note.md")).toBe("newer");
  });

  it("writes two vaults with the same path to separate files and SQLite queues", async () => {
    const a = await makeVault(), b = await makeVault();
    const h = harness(a.vault);
    h.noteSaver.schedule(a.vault, "Note.md", "alpha");
    h.noteSaver.schedule(b.vault, "Note.md", "beta");
    await h.noteSaver.flushAll();
    expect(await a.raw.readTextFile("Note.md")).toBe("alpha");
    expect(await b.raw.readTextFile("Note.md")).toBe("beta");
    expect(h.getLastPersistedText(a.vault, "Note.md")).toBe("alpha");
    expect(h.getLastPersistedText(b.vault, "Note.md")).toBe("beta");
    for (const { db } of [a, b]) expect(await db.query("SELECT file_path FROM offline_queue")).toEqual([{ file_path: "Note.md" }]);
    expect(h.drafts.size).toBe(0);
  });

  it.each(["switch", "reload", "delete"] as const)("%s retains the current vault after a failed actual write, then allows retry", async (action) => {
    const a = await makeVault();
    const h = harness(a.vault);
    const realWrite = a.raw.writeTextFile.bind(a.raw);
    vi.spyOn(a.raw, "writeTextFile").mockImplementation(async (path, text) => {
      if (path === "Note.md") throw new Error("disk full");
      await realWrite(path, text);
    });
    h.noteSaver.schedule(a.vault, "Note.md", "keep this");
    const run = () => action === "switch" ? h.switchVault("other") :
      action === "reload" ? h.reloadActiveMobileVault() : h.deleteVault(a.vault.vaultId);
    await expect(run()).rejects.toThrow("disk full");
    if (action === "delete") expect(h.stopped, "the delete's save comes before anything of the vault is stopped").not.toHaveBeenCalled();
    else {
      // The close took the sync off at once (`detachSync`); the switch or reload that failed gives it back once what
      // it took has drained — the vault stays open with its sync, as on `main` (review B2, round 7, S1).
      await vi.waitFor(() => expect(h.restarted).toHaveBeenCalledWith(a.vault));
      expect(h.stopped.mock.invocationCallOrder[0]).toBeLessThan(h.restarted.mock.invocationCallOrder[0]!);
    }
    expect(h.activated).not.toHaveBeenCalled();
    expect(a.vault.dispose).not.toHaveBeenCalled();
    expect(h.noteSaver.hasPending("Note.md", a.vault)).toBe(true);
    expect([...h.drafts.values()]).toEqual([{ text: "keep this", revision: 1 }]);
    vi.mocked(a.raw.writeTextFile).mockImplementation(realWrite);
    if (action === "delete") await h.noteSaver.flushAll();
    else await run();
    expect(await a.raw.readTextFile("Note.md")).toBe("keep this");
    if (action !== "delete") expect(a.vault.dispose).toHaveBeenCalledOnce();
    expect(h.drafts.size).toBe(0);
  });

  // Twenty further saves on real files. Every save after the first takes the
  // same path — one conflict session, one copy, one remembered write per
  // path — so a hundred proved nothing that twenty do not, and under a loaded
  // commit hook the hundred ran past 20 s (Befunde 2026-09-24, Z2; the core's
  // conflict-session test and the desktop's editorSaveRecovery carry the same).
  const SAVES = 20;
  it(`updates one actual conflict copy when typing continues during its first write and ${SAVES} subsequent saves`, async () => {
    const a = await makeVault();
    await a.raw.writeTextFile("Note.md", "foreign");
    await a.repo.updateLocalHashAndBaseText("Note.md", createHash("sha256").update("base").digest("hex"), "base");
    const entered = gate(), release = gate();
    const write = a.raw.writeTextFile.bind(a.raw);
    let first = true;
    vi.spyOn(a.raw, "writeTextFile").mockImplementation(async (path, text) => {
      if (path.includes(".CONFLICT") && first) {
        first = false;
        entered.resolve();
        await release.promise;
      }
      await write(path, text);
    });
    const h = harness(a.vault);
    h.noteSaver.schedule(a.vault, "Note.md", "first local");
    const flushed = h.noteSaver.flushAll();
    await entered.promise;
    h.noteSaver.schedule(a.vault, "Note.md", "newer local");
    release.resolve();
    await flushed;
    expect(h.conflicts).toHaveLength(2);
    expect(h.conflicts[0].copy).toBe(h.conflicts[1].copy);
    expect(await a.raw.readTextFile(h.conflicts[1].copy)).toBe("newer local");
    expect(await a.raw.readTextFile("Note.md")).toBe("foreign");
    expect(h.conflicts.every((c) => c.vaultId === a.vault.vaultId)).toBe(true);
    expect(h.drafts.size).toBe(0);
    expect(h.noteSaver.hasPending()).toBe(false);
    for (let i = 0; i < SAVES; i++) {
      h.noteSaver.schedule(a.vault, "Note.md", `continued ${i}`);
      await h.noteSaver.flushAll();
    }
    expect(new Set(h.conflicts.map(c => c.copy)).size).toBe(1);
    expect(await a.raw.readTextFile(h.conflicts[0].copy)).toBe(`continued ${SAVES - 1}`);
    expect(await a.raw.readTextFile("Note.md")).toBe("foreign");
  });

  it("retains a pulled change when more typing is queued behind a delayed merged save", async () => {
    const a = await makeVault(), h = harness(a.vault);
    h.rememberPersistedText(a.vault, "Note.md", "base\nmiddle\nend");
    await a.raw.writeTextFile("Note.md", "base\nmiddle\nexternal");
    const entered = gate(), release = gate(), write = a.raw.writeTextFile.bind(a.raw);
    let held = false;
    vi.spyOn(a.raw, "writeTextFile").mockImplementation(async (path, text) => {
      if (path === "Note.md" && !held) { held = true; entered.resolve(); await release.promise; }
      await write(path, text);
    });
    h.noteSaver.schedule(a.vault, "Note.md", "first\nmiddle\nend");
    const saving = h.noteSaver.flushAll(); await entered.promise;
    h.noteSaver.schedule(a.vault, "Note.md", "newer\nmiddle\nend");
    release.resolve(); await saving;
    expect(await a.raw.readTextFile("Note.md")).toBe("newer\nmiddle\nexternal");
    expect(h.getLastPersistedText(a.vault, "Note.md")).toBe("newer\nmiddle\nexternal");
    expect(h.drafts.size).toBe(0);
  });

  it("uses the editor base even when the sync index already records the conflicting disk", async () => {
    const a = await makeVault(), h = harness(a.vault);
    h.rememberPersistedText(a.vault, "Note.md", "base");
    await a.raw.writeTextFile("Note.md", "foreign");
    await a.repo.updateLocalHashAndBaseText("Note.md", createHash("sha256").update("foreign").digest("hex"), "foreign");
    h.noteSaver.schedule(a.vault, "Note.md", "local");
    await h.noteSaver.flushAll();
    expect(await a.raw.readTextFile("Note.md")).toBe("foreign");
    expect(await a.raw.readTextFile(h.conflicts[0].copy)).toBe("local");
    expect(h.drafts.size).toBe(0);
  });

  it("retains recovery when a successful native return has an incompatible read-back", async () => {
    const a = await makeVault(), h = harness(a.vault), write = a.raw.writeTextFile.bind(a.raw);
    h.rememberPersistedText(a.vault, "Note.md", "");
    vi.spyOn(a.raw, "writeTextFile").mockImplementation(async (path, text) => {
      await write(path, path === "Note.md" ? "foreign" : text);
    });
    h.noteSaver.schedule(a.vault, "Note.md", "local");
    await expect(h.noteSaver.flushAll()).rejects.toThrow("could not be confirmed");
    expect(h.drafts.size).toBe(1);
    expect(h.noteSaver.hasPending("Note.md", a.vault)).toBe(true);
    h.noteSaver.discard("Note.md", a.vault);
  });
});
