// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import {
  PimCacheRepository,
  PimConflictError,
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
  endTaskDeletionSession,
  KEPT_DELETION_GRACE_MS,
  KEPT_DELETION_TICK_MS,
  __setTaskDeletionSessionStartForTest,
  initTaskDeletion,
  pendingTaskDeletions,
  recordConfirmedTaskDeletions,
  requestTaskDeletion,
  resolveTaskDeletion,
  runTaskSync,
  taskDeletionsInFlight,
  toast,
  type TaskDeletionDetail,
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

const TASK_DB_DUE = TASK_DB.replace("views:", `  note.due:
    plainva:
      input: date
views:`);

const DELETED = "Aufgaben/Deleted.md";
const task = (uid: string, title: string, etag: string | undefined = `"${uid}"`, extra: Partial<PimTask> = {}): PimTask => ({ listId: "l1", uid, title, completed: false, ...(etag ? { etag } : {}), ...extra });

/** A provider that deletes what it holds and answers a deletion of a task it no longer holds as done, like Graph, Google and CalDAV. */
function provider(opts: { update?: () => { etag?: string; task?: PimTask }; refuse?: boolean; id?: "google" | "caldav" } = {}) {
  const deleted: PimTaskRef[] = [];
  const boom = async () => { throw new Error("not under test"); };
  const target: IPimTarget = {
    provider: opts.id ?? "google", listCalendars: boom, pullEvents: boom, listTaskLists: boom, pullTasks: boom,
    createEvent: boom, updateEvent: boom, deleteEvent: boom, createTask: boom,
    updateTask: async () => (opts.update ? opts.update() : { etag: '"pushed"' }),
    deleteTask: async (ref) => {
      deleted.push(ref);
      // A provider that refuses because the task changed since (412).
      if (opts.refuse) throw new PimConflictError();
    },
  } as IPimTarget;
  return { target, deleted };
}

async function world(opts: { etags?: boolean; db?: NodeSqliteAdapter; taskDb?: string } = {}) {
  const db = opts.db ?? new NodeSqliteAdapter();
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  const etags = opts.etags ?? true;
  await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
  await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
  await cache.setTaskListSelected("a1", "l1", true);
  await cache.replaceTasks("a1", "l1", etags ? [task("u1", "Keep"), task("u2", "Deleted")] : [task("u1", "Keep", ""), task("u2", "Deleted", "")]);
  const files = new Map<string, string>([["Aufgaben.base", opts.taskDb ?? TASK_DB]]);
  /** How often the reconcile asked whether a file exists. */
  const reads = { paths: [] as string[] };
  const adapter = {
    readTextFile: async (p: string) => { const c = files.get(p); if (c === undefined) throw new Error("not found: " + p); return c; },
    writeTextFile: async (p: string, c: string) => { files.set(p, c); },
    updateTextFile: async (p: string, change: (t: string) => string | null) => {
      const before = files.get(p);
      if (before === undefined) throw Object.assign(new Error("not found"), { code: "ENOENT" });
      const next = change(before);
      if (next !== null) files.set(p, next);
      return { changed: next !== null && next !== before, before, text: next ?? before };
    },
    exists: async (p: string) => { reads.paths.push(p); return files.has(p); },
    createDir: async () => {},
  } as unknown as TaskSyncAdapter;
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
  const details: TaskDeletionDetail[] = [];
  const base = (target: IPimTarget | null, over: Partial<TaskSyncOptions> = {}): TaskSyncOptions => ({
    adapter, cache, buildTarget: async () => target, taskDbPath: "Aufgaben.base", noteType: "Task",
    allNotePaths: [...files.keys()].filter((p) => p.endsWith(".md")),
    anchorsByUid: anchors(),
    // What both shells pass, every run.
    pendingDeletions: pendingTaskDeletions(),
    deletionsInFlight: taskDeletionsInFlight(),
    onDeletionResolved: (o, outcome, detail) => {
      outcomes.push(outcome);
      if (detail) details.push(detail);
      resolveTaskDeletion(o as TaskDeletionOrder, outcome, detail);
    },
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
    requestTaskDeletion(collectTaskAnchors([{ path: DELETED, content: files.get(DELETED) ?? deletedNote }]));
    files.delete(DELETED);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
  };
  /** The app ends and starts again: memory gone, the vault's database kept. */
  /**
   * The app starts again. By default its session began long enough ago for a
   * kept deletion to go out (`KEPT_DELETION_GRACE_MS`); `settled: false` is
   * the moment right after the start.
   */
  const restart = (vault = "V1", { settled = true }: { settled?: boolean } = {}) => {
    __resetTaskDeletionsForTest();
    start(vault);
    if (settled) __setTaskDeletionSessionStartForTest(Date.now() - KEPT_DELETION_GRACE_MS);
  };
  const row = async (uid = "u2") => (await cache.getTaskStates("a1", "l1")).find((s) => s.uid === uid);
  return { db, cache, files, deletedNote, sync, confirm, restart, start, row, outcomes, details, reads };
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
    // A listing behind the own write is CalDAV's (iCloud, issue 119); it deletes only at the version given.
    const w = await world();
    await w.confirm();
    // Pushed by this device just before: the provider lists its own write late.
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, remoteEtag: '"u2-pushed"', baseFields: { ...st.baseFields!, pushedOver: ['"u2"'], pushedOn: Date.now() } });
    const { target, deleted } = provider({ id: "caldav" });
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
    w.restart();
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

/**
 * The scenarios of the first review round (review H1, H2, F1): the state the
 * person deleted the task at is the task as the cache listed it when the
 * window closed, not the row's base - which keeps an older value for a field
 * the note cannot hold, and no etag then. Each ends as on `main` where `main`
 * deleted, and a real change at the provider after the confirmation is still
 * refused, with etags and without.
 */
describe("the state a deletion is confirmed at is the task as listed then (review round 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.useRealTimers();
  });

  it("S1: a due date set at the provider, a database without a date column, deleted a day later: deleted", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider();
    await w.sync(target);
    // The note cannot hold the date: the row keeps no etag and the old date.
    expect((await w.row())?.remoteEtag).toBeNull();
    vi.setSystemTime(Date.now() + 24 * 3600_000);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", etag: '"u2b"' })]);
  });

  it("S1, then a real change at the provider after the confirmation: refused", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider();
    await w.sync(target);
    await w.confirm();
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2c"', { due: "2027-01-05" })]);
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
  });

  it("a new etag after the confirmation with the same three fields (a change the note does not show): refused", async () => {
    const w = await world();
    const { target, deleted } = provider();
    await w.confirm();
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2-notes-edited"')]);
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
  });

  it("S1b: the same with a date column: deleted", async () => {
    const w = await world({ taskDb: TASK_DB_DUE });
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider();
    await w.sync(target);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toHaveLength(1);
  });

  it("S2: listed at a new etag with the same fields, deleted before a reconcile ran: deleted", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2-moved"')]);
    const { target, deleted } = provider();
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"u2-moved"' })]);
  });

  it("S3: a repeating reminder ticked, moved on inside the save, deleted before the next cycle merged: deleted", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const moved = task("u2", "Deleted", '"v2"', { due: "2026-12-29", recurring: true } as Partial<PimTask>);
    const { target, deleted } = provider({ update: () => ({ etag: '"v2"', task: moved }) });
    await w.sync(target);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), moved]);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toHaveLength(1);
  });

  it("S4a: ticked, pushed, the listing caught up, deleted: deleted", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const { target, deleted } = provider();
    await w.sync(target);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"pushed"', { completed: true })]);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("S4b: ticked, pushed, listed late (5 min), deleted: deleted at the etag the provider holds", async () => {
    // A listing behind the own write is CalDAV's (iCloud, issue 119); it deletes only at the version given.
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const { target, deleted } = provider({ id: "caldav" });
    await w.sync(target);
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("S4b, then the listing catches up after the confirmation: still the own write, deleted", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const { target, deleted } = provider();
    await w.sync(target);
    await w.confirm();
    w.restart();
    vi.setSystemTime(Date.now() + 60 * 60_000);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"pushed"', { completed: true })]);
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("S4c: listed late past the hold (20 min): asked at the listed etag, as on main", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const { target, deleted } = provider();
    await w.sync(target);
    vi.setSystemTime(Date.now() + 20 * 60_000);
    await w.confirm();
    await w.sync(target);
    // Past the hold an etag pushed away from is no proof of the own write any more (MB).
    expect(deleted).toEqual([expect.objectContaining({ etag: '"u2"' })]);
  });

  it("S4d: the title changed in the note, pushed, deleted at once (listed late): deleted", async () => {
    // A listing behind the own write is CalDAV's (iCloud, issue 119); it deletes only at the version given.
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    const { target, deleted } = provider({ id: "caldav" });
    await w.sync(target);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("S6: a provider without etags, a due date set there, a database without a date column: deleted", async () => {
    const w = await world({ etags: false });
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), task("u2", "Deleted", "", { due: "2026-12-30" })]);
    const { target, deleted } = provider({ update: () => ({}) });
    await w.sync(target);
    await w.confirm();
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toHaveLength(1);
  });

  it("S6, then a real change at the provider after the confirmation: refused", async () => {
    const w = await world({ etags: false });
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), task("u2", "Deleted", "", { due: "2026-12-30" })]);
    const { target, deleted } = provider({ update: () => ({}) });
    await w.sync(target);
    await w.confirm();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), task("u2", "Deleted elsewhere", "", { due: "2026-12-30" })]);
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
  });
});

/** Gaps the reviewer's mutants found (MA, MB, MC, ME, MF) and two follow-ups taken along (F3, F5). */
describe("what ends a kept order, and what keeps it (review round 1)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.useRealTimers();
  });

  it("MC: the provider refuses (changed since): the mark goes, no DELETE in the next cycles", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const refusing = provider({ refuse: true });
    const res = await w.sync(refusing.target);
    expect(refusing.deleted).toHaveLength(1);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
    for (let i = 0; i < 3; i++) await w.sync(refusing.target);
    expect(refusing.deleted).toHaveLength(1);
  });

  it("MF: an order of the session waits too while the vault is filling up", async () => {
    const w = await world();
    // No store: an order of the session alone.
    initTaskDeletion({ vault: "V1", writeTextFile: async () => {} });
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
    expect(pendingTaskDeletions()).toHaveLength(1);
    const { target, deleted } = provider();
    await w.sync(target, { mayCreateNotes: false });
    expect(deleted).toEqual([]);
    expect(pendingTaskDeletions()).toHaveLength(1);
  });

  it("MA: the note back at the row's path (renamed before it was deleted), the index lagging: nothing deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, notePath: "Aufgaben/Renamed.md" });
    w.files.set("Aufgaben/Renamed.md", w.deletedNote);
    const { target, deleted } = provider();
    await w.sync(target, { anchorsByUid: new Map() });
    expect(deleted).toEqual([]);
  });

  it("MA: the note back at the session order's path, no mark, the index lagging: nothing deleted", async () => {
    const w = await world();
    initTaskDeletion({ vault: "V1", writeTextFile: async () => {} });
    await w.confirm();
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, notePath: "Aufgaben/Elsewhere.md" });
    w.files.set(DELETED, w.deletedNote);
    const { target, deleted } = provider();
    await w.sync(target, { anchorsByUid: new Map() });
    expect(deleted).toEqual([]);
  });

  it("ME: a row this device already deleted at the provider gets no mark", async () => {
    const w = await world();
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, notePath: null, baseFields: { ...st.baseFields!, deletedOn: Date.now() } });
    await recordConfirmedTaskDeletions(w.cache, [{ uid: "u2", list: "l1", provider: "google", notePath: DELETED }]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("F3: the note back at the mark's path while the row names another, the index lagging: the row follows the note", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    const st = (await w.row())!;
    await w.cache.upsertTaskState({ ...st, notePath: "Aufgaben/Old name.md" });
    w.files.set(DELETED, w.deletedNote);
    const { target, deleted } = provider();
    await w.sync(target, { anchorsByUid: new Map() });
    expect(deleted).toEqual([]);
    const after = await w.row();
    expect(after?.notePath).toBe(DELETED);
    expect(after?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("F5: a mark from the future (the clock set back) lapses: nothing deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    vi.setSystemTime(Date.now() - 2 * 3600_000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
  });
});

/** The follow-ups of both review rounds (`aufgaben-loeschung-nachzug`). */
describe("follow-ups of the reviews (aufgaben-loeschung-nachzug)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const renameInNote = (w: Awaited<ReturnType<typeof world>>) =>
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));

  it("F2: a kept order waits for the session to settle after a start, then goes out", async () => {
    const w = await world();
    await w.confirm();
    w.restart("V1", { settled: false });
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    vi.setSystemTime(Date.now() + KEPT_DELETION_GRACE_MS);
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("F2: the note arrives by another sync tool while the session settles: nothing deleted", async () => {
    const w = await world();
    await w.confirm();
    w.restart("V1", { settled: false });
    const { target, deleted } = provider();
    await w.sync(target);
    w.files.set(DELETED, w.deletedNote);
    vi.setSystemTime(Date.now() + KEPT_DELETION_GRACE_MS);
    await w.sync(target, { anchorsByUid: new Map() });
    expect(deleted).toEqual([]);
  });

  it("F2: an order of the session does not wait for that", async () => {
    const w = await world();
    w.restart("V1", { settled: false });
    await w.confirm();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("F6: a kept order that cannot go out reads no file", async () => {
    const w = await world();
    await w.confirm();
    w.restart();
    w.reads.paths.length = 0;
    for (let i = 0; i < 5; i++) await w.sync(null);
    expect(w.reads.paths).not.toContain(DELETED);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("F9: a write that left the row without an etag, the window closed before the next pull, the first try offline: deleted after the pull", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider();
    await w.sync(target);
    renameInNote(w);
    await w.sync(target);
    // The database cannot hold the date: the row keeps no etag.
    expect((await w.row())?.remoteEtag).toBeNull();
    await w.confirm();
    await w.sync(null);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Renamed", '"pushed"', { due: "2026-12-30" })]);
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("F9: a repeating reminder moved on inside the save, the first try offline: deleted after the pull", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("Offen", "Erledigt"));
    const moved = task("u2", "Deleted", '"v2"', { due: "2026-12-29", recurring: true } as Partial<PimTask>);
    const { target, deleted } = provider({ update: () => ({ etag: '"v2"', task: moved }) });
    await w.sync(target);
    await w.confirm();
    await w.sync(null);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), moved]);
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"v2"' })]);
  });

  it("F9: a provider without etags, the title written, the first try offline: deleted after the pull", async () => {
    const w = await world({ etags: false });
    const { target, deleted } = provider({ update: () => ({}) });
    renameInNote(w);
    await w.sync(target);
    await w.confirm();
    await w.sync(null);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), task("u2", "Renamed", "")]);
    const res = await w.sync(target);
    expect(res.errors).toEqual([]);
    expect(deleted).toHaveLength(1);
  });

  it("F9: after the own write somebody else changed the task: refused, and said", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider();
    await w.sync(target);
    renameInNote(w);
    await w.sync(target);
    await w.confirm();
    await w.sync(null);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Renamed elsewhere", '"foreign"', { due: "2026-12-30" })]);
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
    expect(w.details).toEqual([{ why: "changed" }]);
  });

  it("F10: a pull inside the window brought a change the note never showed: refused, and said", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    requestTaskDeletion(collectTaskAnchors([{ path: DELETED, content: w.files.get(DELETED)! }]));
    w.files.delete(DELETED);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Changed elsewhere", '"u2-foreign"')]);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors.join("\n")).toContain("remote changed, not deleted");
    await w.sync(target);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(String(shown.mock.calls[0]![0])).toContain("Deleted");
  });

  it("F10: a new etag inside the window with the same fields is no change: deleted", async () => {
    const w = await world();
    requestTaskDeletion(collectTaskAnchors([{ path: DELETED, content: w.files.get(DELETED)! }]));
    w.files.delete(DELETED);
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2-moved"')]);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"u2-moved"' })]);
  });

  it("F11: a deletion of many tasks of one list reads that list once", async () => {
    const w = await world();
    const states = vi.spyOn(w.cache, "getTaskStates");
    const listed = vi.spyOn(w.cache, "listTasks");
    await recordConfirmedTaskDeletions(w.cache, [
      { uid: "u1", list: "l1", provider: "google", notePath: "Aufgaben/Keep.md" },
      { uid: "u2", list: "l1", provider: "google", notePath: DELETED },
    ]);
    expect(states).toHaveBeenCalledTimes(1);
    expect(listed).toHaveBeenCalledTimes(1);
  });

  it("F12: a clock set back by hours does not end an order of the session", async () => {
    const w = await world();
    await w.confirm();
    vi.setSystemTime(Date.now() - 3 * 3600_000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toHaveLength(1);
  });

  it("F13: a row without an etag, the listing behind the own write: asked at the etag of that write, never at none", async () => {
    // A listing behind the own write is CalDAV's (iCloud, issue 119); it deletes only at the version given.
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2b"', { due: "2026-12-30" })]);
    const { target, deleted } = provider({ id: "caldav" });
    await w.sync(target);
    renameInNote(w);
    await w.sync(target);
    await w.confirm();
    // The listing still at the etag the write moved the task away from.
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"pushed"' })]);
  });

  it("F13: a row of an earlier build, without an etag and without the write's answer, the listing late: asked at the listed etag, never at none", async () => {
    const w = await world();
    const st = (await w.row())!;
    const { pushedAs: _none, ...base } = st.baseFields!;
    await w.cache.upsertTaskState({ ...st, remoteEtag: null, baseFields: { ...base, pushedOver: ['"u2"'], pushedOn: Date.now() } });
    await w.confirm();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ etag: '"u2"' })]);
  });

  it("F4: a second note with the same anchor: not deleted, and the person is told which note", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    w.files.set("Aufgaben/Deleted 2.md", w.deletedNote);
    await w.confirm();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(w.details).toEqual([{ why: "otherNote", path: "Aufgaben/Deleted 2.md" }]);
    // Said once, not again at every reconcile.
    await w.sync(target);
    await w.sync(target);
    expect(shown).toHaveBeenCalledTimes(1);
    expect(String(shown.mock.calls[0]![0])).toContain("Deleted 2");
    // Names that differ are named alone, without the folder (review N1).
    expect(String(shown.mock.calls[0]![0])).not.toContain("Aufgaben/");
  });

  it("B4: the provider refuses (changed since): the person is told", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    await w.confirm();
    const refusing = provider({ refuse: true });
    await w.sync(refusing.target);
    expect(w.details).toEqual([{ why: "changed" }]);
    await w.sync(refusing.target);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  it("a note back at its own path says nothing: the person brought it back", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    await w.confirm();
    w.files.set(DELETED, w.deletedNote);
    await w.sync(provider().target);
    expect(w.details).toEqual([]);
    expect(shown).not.toHaveBeenCalled();
  });

  it("F7: a vault switched while the reconcile ran: the order is resolved in the vault it was confirmed in", async () => {
    const w = await world();
    await w.confirm();
    const [order] = pendingTaskDeletions();
    expect(order).toBeDefined();
    w.start("V2");
    resolveTaskDeletion(order!, "done");
    w.start("V1");
    expect(pendingTaskDeletions()).toEqual([]);
  });
});

describe("second round of the follow-ups (review aufgaben-loeschung-nachzug-1)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // F1 (review P1): the grace adds up over sessions. Counted from each start
  // anew, sessions of five minutes never reached it and the mark lapsed unsaid.
  it("F1: short sessions add up: the kept deletion goes out once it has waited the grace", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null); // offline at the moment of the deletion
    const { target, deleted } = provider();
    let day = 0;
    for (; day < 10 && deleted.length === 0; day++) {
      vi.setSystemTime(Date.now() + 24 * 3600_000);
      w.restart("V1", { settled: false });
      // Two cycles in a five-minute session.
      await w.sync(target);
      vi.setSystemTime(Date.now() + 5 * 60_000);
      await w.sync(target);
    }
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
    // Five minutes a session: the third reaches 15 minutes, not sooner.
    expect(day).toBe(3);
    expect(KEPT_DELETION_GRACE_MS).toBe(15 * 60_000);
  });

  it("F1: the wait is kept at the mark, and a clock set back counts nothing", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    vi.setSystemTime(Date.now() + 3600_000);
    w.restart("V1", { settled: false });
    const { target, deleted } = provider();
    await w.sync(target);
    vi.setSystemTime(Date.now() + 4 * 60_000);
    await w.sync(target);
    expect((await w.row())?.baseFields?.confirmedDeletion).toMatchObject({ waited: 4 * 60_000 });
    // Back by an hour: no time is counted for it.
    vi.setSystemTime(Date.now() - 3600_000);
    await w.sync(target);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBe(4 * 60_000);
    // Back by a minute behind the last look, still after the start: nothing counted twice.
    vi.setSystemTime(Date.now() + 3600_000 + 2 * 60_000);
    await w.sync(target);
    vi.setSystemTime(Date.now() - 60_000);
    await w.sync(target);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBe(6 * 60_000);
    expect(deleted).toEqual([]);
  });

  // M22: before the shell began the session, nothing is counted and nothing goes.
  it("a session not yet begun lets no kept deletion go", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    __setTaskDeletionSessionStartForTest(null);
    vi.setSystemTime(Date.now() + 3 * 3600_000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBeUndefined();
  });

  // F2 (review P2): the listing back at the etag before the own write after the
  // mark saw a foreign change is a flutter, not the own write lagging.
  it("F2: a listing back at the state before the own write, after a foreign change, deletes nothing", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    const answer = task("u2", "Renamed (moved)", '"e1"');
    await w.sync(provider({ update: () => ({ etag: '"e1"', task: answer }) }).target);
    expect((await w.row())?.remoteEtag).toBeNull();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Foreign", '"e2"')]);
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion?.listed).toMatchObject({ etag: '"e2"' });
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2"')]);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(w.details).toEqual([{ why: "changed" }]);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  // H1 (review P4): a state without an etag proves nothing against a listing with one.
  it("H1: an own write without an etag, then a change the note does not hold: refused and said", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    const own = provider({ update: () => ({}) });
    await w.sync(own.target);
    expect((await w.row())?.remoteEtag).toBeNull();
    expect((await w.row())?.baseFields?.pushedAs).toEqual({ title: "Renamed", due: null, completed: false });
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Renamed", '"e1"')]);
    await w.sync(own.target);
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion?.listed).toMatchObject({ etag: '"e1"' });
    // Somebody edits the description at the provider: new etag, the same three fields.
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Renamed", '"e2-foreign"')]);
    const { target, deleted } = provider();
    const res = await w.sync(target);
    expect(deleted).toEqual([]);
    expect(res.errors).toEqual([expect.stringContaining("remote changed, not deleted")]);
    expect(w.details).toEqual([{ why: "changed" }]);
    expect(shown).toHaveBeenCalledTimes(1);
  });

  // M04: the own write is kept as the provider answered it, not as it was sent.
  it("a provider without etags that changes what it was sent: compared at its answer", async () => {
    const w = await world({ etags: false });
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    await w.sync(provider({ update: () => ({ task: task("u2", "Renamed (as kept)", "") }) }).target);
    expect((await w.row())?.baseFields?.pushedAs).toMatchObject({ title: "Renamed (as kept)" });
    // The window closes on the listing from before the write.
    await w.confirm();
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep", ""), task("u2", "Renamed (as kept)", "")]);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
  });

  // M19: the row's state is the base's fields at the row's etag, not the listing's.
  it("a foreign change in the cache at the window's end, then a listing without etags: refused", async () => {
    const w = await world();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Foreign", '"x"')]);
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion?.listed).toEqual({ etag: '"u2"', title: "Deleted", due: null, completed: false });
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Foreign", "")]);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(w.details).toEqual([{ why: "changed" }]);
  });

  // M10: one listing read per account and list, not per list id alone.
  it("two accounts with the same list id: each order is kept with its own account's listing", async () => {
    const w = await world();
    await w.cache.upsertAccount({ id: "a2", provider: "google", label: "P", config: {}, enabled: true });
    await w.cache.replaceTaskLists("a2", [{ id: "l1", name: "Aufgaben" }]);
    await w.cache.setTaskListSelected("a2", "l1", true);
    await w.cache.replaceTasks("a2", "l1", [task("u9", "Other")]);
    await w.sync(null);
    const other = [...w.files.keys()].find((p) => p.endsWith(".md") && w.files.get(p)!.includes("u9"))!;
    expect(other).toBeDefined();
    requestTaskDeletion(collectTaskAnchors([
      { path: DELETED, content: w.files.get(DELETED)! },
      { path: other, content: w.files.get(other)! },
    ]));
    w.files.delete(DELETED);
    w.files.delete(other);
    await vi.advanceTimersByTimeAsync(UNDO_SEND_MS + 1000);
    expect((await w.cache.getTaskStates("a2", "l1")).find((s) => s.uid === "u9")?.baseFields?.confirmedDeletion).toMatchObject({ listed: { title: "Other" } });
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted.map((d) => d.uid).sort()).toEqual(["u2", "u9"]);
  });

  // F4: where both notes have the same name, the notice names the other by its path.
  it("F4: a second note of the same name in another folder is named by its path", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    w.files.set("Archiv/Deleted.md", w.deletedNote);
    await w.confirm();
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(w.details).toEqual([{ why: "otherNote", path: "Archiv/Deleted.md" }]);
    expect(String(shown.mock.calls[0]![0])).toContain("Archiv/Deleted");
  });
});

describe("third round of the follow-ups (aufgaben-loeschung-nachzug-2)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
    __resetTaskDeletionsForTest();
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  // Review Q1: a cold start of a minute whose one reconcile runs at +5 s.
  // Counted at reconciles only, each start gave five seconds, and the mark
  // lapsed after 30 days unsaid. Now the time after the reconcile counts too.
  it("Q1: one-minute cold starts with one reconcile each: the deletion goes out well before it lapses", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    const { target, deleted } = provider();
    let day = 0;
    for (; day < 31 && deleted.length === 0; day++) {
      vi.setSystemTime(Date.now() + 24 * 3600_000);
      w.restart("V1", { settled: false });
      await vi.advanceTimersByTimeAsync(5_000);
      await w.sync(target);
      await vi.advanceTimersByTimeAsync(55_000); // the app runs on; then the system ends it
    }
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
    // About 55 s a start: the 17th start reaches 15 minutes after its
    // reconcile, the 18th one's reconcile lets the deletion go.
    expect(day).toBe(18);
    expect(KEPT_DELETION_TICK_MS).toBe(10_000);
  });

  it("Q1b: three-minute starts with two reconciles: the sixth start lets it go", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    const { target, deleted } = provider();
    let day = 0;
    for (; day < 30 && deleted.length === 0; day++) {
      vi.setSystemTime(Date.now() + 24 * 3600_000);
      w.restart("V1", { settled: false });
      await vi.advanceTimersByTimeAsync(5_000);
      await w.sync(target);
      await vi.advanceTimersByTimeAsync(120_000);
      await w.sync(target);
      await vi.advanceTimersByTimeAsync(55_000);
    }
    expect(deleted.length).toBe(1);
    expect(day).toBe(6);
  });

  it("the count between reconciles stops with the mark, and brings none back", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    const { target, deleted } = provider();
    await w.sync(target);
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBe(30_000);
    // The rest of the grace runs; the reconcile then deletes and ends the mark.
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_GRACE_MS);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBeGreaterThanOrEqual(KEPT_DELETION_GRACE_MS);
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  it("a tick never writes over a mark a reconcile changed since it was read", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    const { target } = provider();
    await w.sync(target);
    const mark = (await w.row())!.baseFields!.confirmedDeletion!;
    expect(await w.cache.advanceKeptDeletionWait("a1", "l1", "u2", { waited: 123, seen: mark.seen }, { waited: 999, seen: Date.now() })).toBe(false);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBe(mark.waited);
    expect(await w.cache.advanceKeptDeletionWait("a1", "l1", "u2", { waited: mark.waited, seen: mark.seen }, { waited: 999, seen: Date.now() })).toBe(true);
    expect((await w.row())?.baseFields?.confirmedDeletion?.waited).toBe(999);
    expect(await w.cache.advanceKeptDeletionWait("a1", "l1", "u1", { waited: undefined, seen: undefined }, { waited: 1, seen: 1 })).toBe(false);
    expect((await w.row("u1"))?.baseFields?.confirmedDeletion).toBeUndefined();
  });

  // Review Q1, second half: the lapse is said once, no longer silently.
  it("a kept deletion that lapses is said once", async () => {
    const w = await world();
    const shown = vi.spyOn(toast, "error");
    await w.confirm();
    await w.sync(null);
    vi.setSystemTime(Date.now() + CONFIRMED_DELETION_KEPT_MS + 1000);
    w.restart();
    const { target, deleted } = provider();
    await w.sync(target);
    await w.sync(target);
    expect(deleted).toEqual([]);
    expect(w.details).toEqual([{ why: "lapsed" }]);
    expect(shown).toHaveBeenCalledTimes(1);
    expect((await w.row())?.baseFields?.confirmedDeletion).toBeUndefined();
    // What it says depends on this: the task does not come back into
    // Plainva - the row stays a tombstone, no note is made again - so the
    // notice tells the person to delete it at the provider.
    await w.sync(target);
    expect((await w.row())?.notePath).toBeNull();
    expect([...w.files.keys()].filter((p) => p.endsWith(".md") && w.files.get(p)!.includes("u2"))).toEqual([]);
    expect(String(shown.mock.calls[0]![0])).toMatch(/30/);
  });

  // Review Q4: a row with an etag, the own write left it at e1, a foreign
  // change e2 came after; the listing back at the state before the write.
  const flutter = async (id: "google" | "caldav", foreignListed: boolean) => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    await w.sync(provider({ update: () => ({ etag: '"e1"' }) }).target);
    expect((await w.row())?.remoteEtag).toBe('"e1"');
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", foreignListed ? "Foreign" : "Renamed", foreignListed ? '"e2"' : '"e1"')]);
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion?.listed).toMatchObject({ etag: '"e1"' });
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2"')]);
    const p = provider({ id });
    await w.sync(p.target);
    return { w, deleted: p.deleted };
  };

  it("Q4: a provider that deletes at any version is not asked on a listing back before the own write", async () => {
    for (const foreignListed of [true, false]) {
      const { w, deleted } = await flutter("google", foreignListed);
      expect(deleted).toEqual([]);
      expect(w.details).toEqual([{ why: "changed" }]);
      __resetTaskDeletionsForTest();
    }
  });

  it("Q4: a provider that deletes only at the version given is asked at the own write's", async () => {
    const { deleted } = await flutter("caldav", false);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", etag: '"e1"' })]);
  });

  // Review L4: the mark holds the etag the own write answered, the row none.
  it("a mark at the own write's answer, the listing late: asked at that answer", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    await w.sync(provider({ update: () => ({ etag: '"e1"', task: task("u2", "Renamed (moved)", '"e1"') }) }).target);
    expect((await w.row())?.remoteEtag).toBeNull();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Renamed (moved)", '"e1"')]);
    await w.confirm();
    expect((await w.row())?.baseFields?.confirmedDeletion?.listed).toMatchObject({ etag: '"e1"' });
    w.restart();
    await w.cache.replaceTasks("a1", "l1", [task("u1", "Keep"), task("u2", "Deleted", '"u2"')]);
    const { target, deleted } = provider({ id: "caldav" });
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", etag: '"e1"' })]);
  });

  // Review L5: an order of this session whose mark could not be kept.
  it("an order of this session without a mark, the listing late: asked at the own write's version", async () => {
    const w = await world();
    w.files.set(DELETED, w.files.get(DELETED)!.replace("# Deleted", "# Renamed"));
    await w.sync(provider({ update: () => ({ etag: '"e1"' }) }).target);
    await w.confirm();
    const st = (await w.row())!;
    const { confirmedDeletion: _gone, ...rest } = st.baseFields!;
    await w.cache.upsertTaskState({ ...st, baseFields: rest });
    expect(pendingTaskDeletions()).toHaveLength(1);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2", etag: '"e1"' })]);
  });

  // Review B1 (probe P1): an older mark still in its grace, the note restored
  // and deleted again. The count of the old mark wrote the session's time onto
  // the new one, and the next process let it go at its first reconcile.
  it("B1: deleted again while the old mark counts: the new mark waits its own grace", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    await w.sync(null); // waits, and counts on
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    w.files.set(DELETED, w.deletedNote); // restored from the history
    await w.confirm(); // and deleted again: a fresh mark, an order of this session
    const fresh = (await w.row())!.baseFields!.confirmedDeletion!;
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    expect((await w.row())!.baseFields!.confirmedDeletion).toEqual(fresh);
    await w.sync(null); // offline: the order waits
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    // Its own grace in this process, and it goes.
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_GRACE_MS);
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
  });

  // Review B2 (probe P2): the vault closed, no other opened. Its mark counted
  // on with the old cache, and the same vault opened again let it go at once.
  it("B2: a closed vault's kept deletion counts nothing until it is opened again", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    await w.sync(null);
    const at = (await w.row())!.baseFields!.confirmedDeletion!.waited;
    endTaskDeletionSession(); // the vault is closed
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect((await w.row())!.baseFields!.confirmedDeletion!.waited).toBe(at);
    // A reconcile still on its way when the vault closed lets nothing go.
    const { target, deleted } = provider();
    await w.sync(target);
    expect(deleted).toEqual([]);
    w.start("V1"); // opened again in the same process
    await w.sync(target);
    expect(deleted).toEqual([]);
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_GRACE_MS);
    await w.sync(target);
    expect(deleted).toEqual([expect.objectContaining({ uid: "u2" })]);
  });

  it("B2: a reconcile that outlives its vault's session counts nothing for the next", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    const at = (await w.row())!.baseFields!.confirmedDeletion!;
    const { target, deleted } = provider();
    // The vault closes and another one opens while the reconcile reads its lists.
    const reading = w.cache.getTaskStates.bind(w.cache);
    let switched = false;
    vi.spyOn(w.cache, "getTaskStates").mockImplementation(async (...a) => {
      if (!switched) {
        switched = true;
        endTaskDeletionSession();
        w.start("V2");
        __setTaskDeletionSessionStartForTest(Date.now() - KEPT_DELETION_GRACE_MS);
      }
      return reading(...a);
    });
    await w.sync(target);
    expect(switched).toBe(true);
    expect(deleted).toEqual([]);
    await vi.advanceTimersByTimeAsync(5 * KEPT_DELETION_TICK_MS);
    expect((await w.row())!.baseFields!.confirmedDeletion).toEqual(at);
  });

  it("B2: a vault closed right after the reconcile wrote the wait: nothing counts on", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    const writing = w.cache.upsertTaskState.bind(w.cache);
    let closed = false;
    vi.spyOn(w.cache, "upsertTaskState").mockImplementation(async (row) => {
      await writing(row);
      if (!closed && (row.baseFields as { confirmedDeletion?: { waited?: number } } | null)?.confirmedDeletion?.waited !== undefined) {
        closed = true;
        endTaskDeletionSession();
        w.start("V2");
      }
    });
    await w.sync(null);
    expect(closed).toBe(true);
    const at = (await w.row())!.baseFields!.confirmedDeletion!;
    await vi.advanceTimersByTimeAsync(5 * KEPT_DELETION_TICK_MS);
    expect((await w.row())!.baseFields!.confirmedDeletion).toEqual(at);
  });

  it("B2: a count on its way when the vault closes writes nothing", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    await w.sync(null);
    const at = (await w.row())!.baseFields!.confirmedDeletion!;
    const reading = w.cache.getTaskStates.bind(w.cache);
    let closed = false;
    vi.spyOn(w.cache, "getTaskStates").mockImplementation(async (...a) => {
      const rows = await reading(...a);
      if (!closed) {
        closed = true;
        endTaskDeletionSession();
        w.start("V2");
      }
      return rows;
    });
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_TICK_MS);
    expect(closed).toBe(true);
    await vi.advanceTimersByTimeAsync(5 * KEPT_DELETION_TICK_MS);
    expect((await w.row())!.baseFields!.confirmedDeletion).toEqual(at);
  });

  it("a count whose cache fails ends, and the next reconcile counts on", async () => {
    const w = await world();
    await w.confirm();
    await w.sync(null);
    w.restart("V1", { settled: false });
    await vi.advanceTimersByTimeAsync(5_000);
    await w.sync(null);
    const reading = w.cache.getTaskStates.bind(w.cache);
    let failing = true;
    const reads = vi.spyOn(w.cache, "getTaskStates").mockImplementation(async (...a) => {
      if (failing) throw new Error("database is locked");
      return reading(...a);
    });
    await vi.advanceTimersByTimeAsync(6 * KEPT_DELETION_TICK_MS);
    expect(reads).toHaveBeenCalledTimes(1);
    failing = false;
    await w.sync(null);
    const after = (await w.row())!.baseFields!.confirmedDeletion!.waited!;
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_TICK_MS);
    expect((await w.row())!.baseFields!.confirmedDeletion!.waited).toBe(after + KEPT_DELETION_TICK_MS);
  });
});
