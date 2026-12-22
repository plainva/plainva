// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  PimCacheRepository,
  initializeSchema,
  readTaskNoteIdentity,
  type IDatabaseAdapter,
  type IPimTarget,
  type PimTask,
  type PimTaskRef,
  type TaskAnchorRecord,
} from "@plainva/core";
import {
  CONFIRMED_DELETION_KEPT_MS,
  UNDO_SEND_MS,
  __resetTaskDeletionsForTest,
  collectTaskAnchors,
  initTaskDeletion,
  pendingTaskDeletions,
  recordConfirmedTaskDeletions,
  requestTaskDeletion,
  resolveTaskDeletion,
  runTaskSync,
  taskDeletionsInFlight,
  type TaskDeletionOrder,
  type TaskSyncAdapter,
  type TaskSyncOptions,
} from "@plainva/ui";

/**
 * `aufgaben-loeschung-ueber-neustart`: a deletion the person confirmed, whose
 * undo window has closed, was held only in memory. Since a refused sign-in or
 * a device offline holds it for hours or days, quitting, reloading or a crash
 * in between left a tombstone instead: the task stayed at the provider for
 * good, never deleted and never taken in again. The order is now kept on the
 * task's state row in the vault's PIM data and goes out with the first run
 * that reaches the account - unless the note came back, the task changed at
 * the provider since, or the order lapsed.
 *
 * "A restart" here is what it is in the app: the module's memory is gone
 * (`__resetTaskDeletionsForTest`), the vault's database is not.
 */

class NodeSqliteAdapter implements IDatabaseAdapter {
  readonly raw = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> { this.raw.prepare(sql).run(...(params as never[])); }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> { return this.raw.prepare(sql).all(...(params as never[])) as T[]; }
  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> { return ((await this.query<T>(sql, params))[0] ?? null) as T | null; }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> { return fn(this); }
  async initialize(): Promise<void> {}
  async close(): Promise<void> { this.raw.close(); }
}

const TASK_DB = `properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Offen
        - value: Erledigt
views:
  - type: table
    name: Tabelle
filters:
  and:
    - file.folder == "Aufgaben"
`;

const DELETED = "Aufgaben/Deleted.md";
const task = (uid: string, title: string, etag: string | undefined = `"${uid}"`): PimTask => ({ listId: "l1", uid, title, completed: false, ...(etag ? { etag } : {}) });

/** A provider that deletes what it holds and answers a deletion of a task it no longer holds as done, like Graph, Google and CalDAV. */
function provider() {
  const deleted: PimTaskRef[] = [];
  const boom = async () => { throw new Error("not under test"); };
  const target: IPimTarget = {
    provider: "google", listCalendars: boom, pullEvents: boom, listTaskLists: boom, pullTasks: boom,
    createEvent: boom, updateEvent: boom, deleteEvent: boom, createTask: boom,
    updateTask: async () => ({ etag: '"pushed"' }),
    deleteTask: async (ref) => { deleted.push(ref); },
  };
  return { target, deleted };
}

async function world(opts: { etags?: boolean; db?: NodeSqliteAdapter } = {}) {
  const db = opts.db ?? new NodeSqliteAdapter();
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  const etags = opts.etags ?? true;
  await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
  await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
  await cache.setTaskListSelected("a1", "l1", true);
  await cache.replaceTasks("a1", "l1", etags ? [task("u1", "Keep"), task("u2", "Deleted")] : [task("u1", "Keep", ""), task("u2", "Deleted", "")]);
  const files = new Map<string, string>([["Aufgaben.base", TASK_DB]]);
  const adapter: TaskSyncAdapter = {
    readTextFile: async (p) => { const c = files.get(p); if (c === undefined) throw new Error("not found: " + p); return c; },
    writeTextFile: async (p, c) => { files.set(p, c); },
    exists: async (p) => files.has(p),
    createDir: async () => {},
  };
  /** The anchor index as the vault's index would give it. */
  const anchors = () => {
    const m = new Map<string, TaskAnchorRecord[]>();
    for (const [path, content] of files) {
      const id = path.endsWith(".md") ? readTaskNoteIdentity(content) : null;
      if (!id) continue;
      m.set(id.uid, [...(m.get(id.uid) ?? []), { path, ctime: null, ...id }]);
    }
    return m;
  };
  const outcomes: string[] = [];
  const base = (target: IPimTarget | null, over: Partial<TaskSyncOptions> = {}): TaskSyncOptions => ({
    adapter, cache, buildTarget: async () => target, taskDbPath: "Aufgaben.base", noteType: "Task",
    allNotePaths: [...files.keys()].filter((p) => p.endsWith(".md")),
    anchorsByUid: anchors(),
    // What both shells pass, every run.
    pendingDeletions: pendingTaskDeletions(),
    deletionsInFlight: taskDeletionsInFlight(),
    onDeletionResolved: (o, outcome) => { outcomes.push(outcome); resolveTaskDeletion(o as TaskDeletionOrder, outcome); },
    ...over,
  });
  const sync = (target: IPimTarget | null, over: Partial<TaskSyncOptions> = {}) => runTaskSync(base(target, over));
  // The notes come from the cache, without a request.
  await sync(null);
  const deletedNote = files.get(DELETED)!;
  const start = (vault = "V1") =>
    initTaskDeletion({ vault, writeTextFile: async (p, c) => { files.set(p, c); }, recordArmed: (o) => recordConfirmedTaskDeletions(cache, o) });
  start();
  /** The person confirms the deletion of the note and lets the window run out. */
  const confirm = async () => {
    requestTaskDeletion(collectTaskAnchors([{ path: DELETED, content: deletedNote }]));
    files.delete(DELETED);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
  };
  /** The app ends and starts again: memory gone, the vault's database kept. */
  const restart = (vault = "V1") => { __resetTaskDeletionsForTest(); start(vault); };
  const row = async (uid = "u2") => (await cache.getTaskStates("a1", "l1")).find((s) => s.uid === uid);
  return { db, cache, files, deletedNote, sync, confirm, restart, start, row, outcomes };
}

describe("a confirmed task deletion outlives the session (aufgaben-loeschung-ueber-neustart)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.useRealTimers();
  });

  it("a restart between the window's end and the cycle: the deletion goes out in the next session", async () => {
    const w = await world();
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion).toMatchObject({ note: DELETED });
    w.restart();
    expect(pendingTaskDeletions()).toEqual([]);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    // Before: no order in memory, so the cycle tombstoned the row and the task stayed at the provider.
    expect(deleted).toEqual([expect.objectContaining({ listId: "l1", uid: "u2", etag: '"u2"' })]);
    expect(res.deletedRemote).toBe(1);
    expect(res.errors).toEqual([]);
    const after = await w.row();
    expect(after?.notePath).toBeNull();
    expect(after?.baseFields?.deletedOn).toBeTypeOf("number");
    expect(after?.baseFields?.confirmedDeletion).toBeUndefined();
    // Nothing goes out twice.
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("a refused account: kept over the restart, 0 requests until the sign-in works, then exactly one deletion", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    await w.cache.setScopeState("a1", "account", { lastError: "google token refresh failed: 400 invalid_grant", lastErrorKind: "fatal", lastErrorVerdict: "rejected" });
    const { target, deleted } = provider();
    const built = vi.fn(async () => target);
    for (let i = 0; i < 20; i++) {
      await w.sync(target, { buildTarget: built });
      w.restart();
    }
    expect(built).not.toHaveBeenCalled();
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeDefined();
    await w.cache.setScopeState("a1", "account", { lastError: null });
    await w.sync(target, { buildTarget: built });
    await w.sync(target, { buildTarget: built });
    expect(deleted).toHaveLength(1);
  });

  it("the note is back at its path: nothing deleted, the order is over, the note is reconciled as before", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    // Restored from a backup or the version history, or brought back by the file sync.
    w.files.set(DELETED, w.deletedNote);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors).toEqual([]);
    const after = await w.row();
    expect(after?.notePath).toBe(DELETED);
    expect(after?.baseFields?.confirmedDeletion).toBeUndefined();
    expect(w.outcomes).toContain("dropped");
  });

  it("the note is back at its path before the index has seen it: nothing deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    w.files.set(DELETED, w.deletedNote);
    const { target, deleted } = provider();
    // The anchor index still lags behind the file that came back.
    await w.sync(target, { anchorsByUid: new Map() });
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("the note is back under another name (same anchor): nothing deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    w.files.set("Aufgaben/Deleted (restored).md", w.deletedNote);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("while the vault is still filling up a note on its way cannot be ruled out: the order waits, nothing is deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target, { mayCreateNotes: false });
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeDefined();
  });

  it("the note is back in the same session: nothing deleted either", async () => {
    const w = await world();
    await w.confirm();
    w.files.set(DELETED, w.deletedNote);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(pendingTaskDeletions()).toEqual([]);
  });

  it("the task changed at the provider since the confirmation: not deleted, reported, the order is over", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted, but edited elsewhere", '"u2-b"')]);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
    // Reported once, not every cycle.
    const again = await w.sync(target);
    expect(again.errors).toEqual([]);
    expect(deleted).toEqual([]);
  });

  it("the task changed at a provider without etags: measured by its fields, not deleted", async () => {
    const w = await world({ etags: false });
    await w.confirm();
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), { ...task("u2", "Deleted", ""), completed: true }]);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
  });

  it("a provider without etags whose task did not change: deleted", async () => {
    const w = await world({ etags: false });
    await w.confirm();
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("the deletion is asked at the etag the person deleted the task at, not the one listed now", async () => {
    const w = await world();
    await w.confirm();
    // Pushed by this device just before: the provider lists its own write late.
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, remoteEtag: '"u2-pushed"', baseFields: { ...st.baseFields!, pushedOver: ['"u2"'], pushedOn: Date.now() } });
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", etag: '"u2-pushed"' })]);
  });

  it("the task is gone at the provider already: the order ends, in the session and on the device", async () => {
    const w = await world();
    await w.confirm();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep")]);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(await w.row()).toBeUndefined();
    expect(pendingTaskDeletions()).toEqual([]);
    expect(w.outcomes).toEqual(["dropped"]);
  });

  it("a second window of the same vault: the deletion goes out once and nobody reports an error", async () => {
    const w = await world();
    await w.confirm();
    const { target, deleted } = provider();
    // Window A carries it out (its order in memory, the mark on the row).
    const a = await w.sync(target);
    // Window B: another module instance, nothing in memory, the same database,
    // a listing that still names the task.
    __resetTaskDeletionsForTest();
    w.start();
    const b = await w.sync(target);
    expect(deleted).toHaveLength(1);
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it("both windows at the same moment: the second finds the task gone, which is done, not an error", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const { target, deleted } = provider();
    const [a, b] = await Promise.all([w.sync(target), w.sync(target)]);
    expect(deleted.length).toBeGreaterThanOrEqual(1);
    expect([...a.errors, ...b.errors]).toEqual([]);
  });

  it("the account removed: its orders go with it", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    await w.cache.deleteAccount("a1");
    // The same account connected again: nothing of the old order is left.
    await w.cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
    await w.cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
    await w.cache.setTaskListSelected("a1", "l1", true);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted")]);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
  });

  it("“Forget this vault”: the order lives in that vault's database and in no other vault", async () => {
    const w = await world();
    await w.confirm();
    // Another vault open in this window: the session's order is not its order.
    w.start("V2");
    expect(pendingTaskDeletions()).toEqual([]);
    expect(taskDeletionsInFlight()).toEqual([]);
    // Forgetting the vault deletes its index database, and the marks with it:
    // a fresh database for the same folder knows no order.
    __resetTaskDeletionsForTest();
    const fresh = await world();
    const { target, deleted } = provider();
    await fresh.sync(target);
    expect(deleted).toEqual([]);
    // The first vault still holds its own.
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeDefined();
  });

  it("an order older than the limit lapses: nothing deleted, the row becomes a tombstone", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    vi.setSystemTime(Date.now() + CONFIRMED_DELETION_KEPT_MS + 60_000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    const after = await w.row();
    expect(after?.notePath).toBeNull();
    expect(after?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("an unreadable store deletes nothing and does not throw into the cycle", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    w.db.raw.prepare(`UPDATE pim_task_state SET base_fields = ? WHERE uid = ?`).run('{"title":"Deleted","confirmedDeletion":', "u2");
    const { target, deleted } = provider();
    await expect(w.sync(target)).resolves.toBeDefined();
    expect(deleted).toEqual([]);
  });

  it("a mark of another shape reads as no order", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, baseFields: { ...st.baseFields!, confirmedDeletion: { on: "yesterday", note: DELETED } as never } });
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
  });

  it("a store that refuses the mark keeps the order for the session, as before", async () => {
    const w = await world();
    initTaskDeletion({ vault: "V1", writeTextFile: async () => {}, recordArmed: async () => { throw new Error("database is locked"); } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await w.confirm();
    warn.mockRestore();
    expect(pendingTaskDeletions()).toHaveLength(1);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("desktop: the app quit after the window's end (`beforeunload`): the deletion goes out after the start", async () => {
    // The desktop's wiring of the "going away" event, on a window of its own
    // (node environment: `node:sqlite` cannot be bundled for jsdom on Node 22).
    const win = new EventTarget();
    vi.stubGlobal("window", win);
    await import("./taskDeletion");
    const w = await world();
    await w.confirm();
    win.dispatchEvent(new Event("beforeunload"));
    vi.unstubAllGlobals();
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("a window that ends with the session is not kept (decision 2)", async () => {
    const w = await world();
    requestTaskDeletion(collectTaskAnchors([{ path: DELETED, content: w.deletedNote }]));
    w.files.delete(DELETED);
    // The shells' "going away": `beforeunload`, `appStateChange`.
    const { cancelInFlightTaskDeletion } = await import("@plainva/ui");
    cancelInFlightTaskDeletion();
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
  });
});
