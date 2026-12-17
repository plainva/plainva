// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { PimCacheRepository, initializeSchema, type IDatabaseAdapter, type IPimTarget, type PimTask } from "@plainva/core";
import { runTaskSync, type TaskSyncAdapter } from "./taskSync";

/**
 * Tasks against a provider that lists its own writes late (issue 119, the
 * re-add report's class): the next pull after a write still lists the task as
 * it was before it.
 *
 *  - A task deleted at the provider (its note deleted here) was forgotten at
 *    once; the late listing then named a task nobody knew, and it came back as
 *    a new note.
 *  - A task whose note changed was pushed; the late listing named the old
 *    state, which read as a change made elsewhere and set the note back - until
 *    the listing caught up and set it forward again.
 *
 * Invented data only.
 */

class NodeSqliteAdapter implements IDatabaseAdapter {
  private db = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (await this.query<T>(sql, params))[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const TASK_DB = `properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Open
        - value: Doing
        - value: Done
  note.due:
    plainva:
      input: date
views:
  - type: table
    name: Table
    order:
      - file.name
      - note.status
      - note.due
filters:
  and:
    - file.folder == "Tasks"
`;

const LIST = "https://dav.example.org/cal/home/tasks/";
const MIN = 60_000;

/** A task list whose listings show the state of `lagMs` ago; writes are immediate. */
function lateList(lagMs: number) {
  const history: Array<{ at: number; uid: string; task: PimTask | null }> = [];
  const current = new Map<string, PimTask>();
  let rev = 0;
  const put = (task: PimTask | null, uid: string) => {
    if (task) current.set(uid, task);
    else current.delete(uid);
    history.push({ at: Date.now(), uid, task });
  };
  const listed = (): PimTask[] => {
    const out = new Map<string, PimTask>();
    for (const h of history) {
      if (h.at > Date.now() - lagMs) break;
      if (h.task) out.set(h.uid, h.task);
      else out.delete(h.uid);
    }
    return [...out.values()];
  };
  const add = (uid: string, title: string, due: string) =>
    put({ listId: LIST, uid, title, due, completed: false, etag: `"t${++rev}"`, href: `${LIST}${uid}.ics` } as PimTask, uid);
  const target = {
    provider: "caldav",
    updateTask: vi.fn(async (ref: { uid: string; etag?: string }, draft: { title: string; due?: string; completed: boolean }) => {
      const held = current.get(ref.uid);
      if (!held || (ref.etag && held.etag !== ref.etag)) throw new Error("caldav update 412");
      const etag = `"t${++rev}"`;
      put({ ...held, title: draft.title, due: draft.due ?? null, completed: draft.completed, etag } as PimTask, ref.uid);
      return { etag };
    }),
    deleteTask: vi.fn(async (ref: { uid: string; etag?: string }) => {
      const held = current.get(ref.uid);
      if (!held) return;
      if (ref.etag && held.etag !== ref.etag) throw new Error("caldav delete 412");
      put(null, ref.uid);
    }),
    createTask: vi.fn(async () => ({ uid: "x" })),
  } as unknown as IPimTarget & { updateTask: ReturnType<typeof vi.fn>; deleteTask: ReturnType<typeof vi.fn> };
  /** The task put back elsewhere after a delete, under its id. */
  const restore = (uid: string, title: string, due: string) => add(uid, title, due);
  return { add, listed, target, current, restore };
}

function vault(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const adapter: TaskSyncAdapter = {
    readTextFile: async (p) => {
      const c = files.get(p);
      if (c === undefined) throw new Error("not found: " + p);
      return c;
    },
    writeTextFile: async (p, c) => void files.set(p, c),
    exists: async (p) => files.has(p),
    createDir: async () => {},
  };
  return { adapter, files };
}

async function setup(lagMs: number) {
  const db = new NodeSqliteAdapter();
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Probe", config: {}, enabled: true });
  await cache.replaceTaskLists("a1", [{ id: LIST, name: "Tasks" }]);
  await cache.setTaskListSelected("a1", LIST, true);
  const list = lateList(lagMs);
  const v = vault({ "Tasks.base": TASK_DB });
  const notes = () => [...v.files.keys()].filter((p) => p.startsWith("Tasks/") && p.endsWith(".md"));
  /** A worker cycle: the pull lays the listing into the cache, then the task sync runs. */
  const cycle = async (extra: Record<string, unknown> = {}) => {
    await cache.replaceTasks("a1", LIST, list.listed());
    const anchorsByUid = new Map<string, Array<{ path: string; uid: string; list: string; ctime: number; provider: string }>>();
    for (const path of notes()) {
      const uid = /uid: ?"?([^"\n]*)"?/.exec(v.files.get(path)!)?.[1];
      if (uid) anchorsByUid.set(uid, [{ path, uid, list: LIST, ctime: 1000, provider: "caldav" }]);
    }
    return runTaskSync({ adapter: v.adapter, cache, buildTarget: async () => list.target, taskDbPath: "Tasks.base", noteType: "Task", allNotePaths: notes(), anchorsByUid, ...extra } as never);
  };
  return { cache, list, v, notes, cycle };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T08:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("tasks against a late listing (issue 119, re-add)", () => {
  it("a task deleted at the provider does not come back as a new note while the provider still lists it", async () => {
    expect.hasAssertions();
    const s = await setup(5 * MIN);
    s.list.add("paint-1", "Paint the fence", "2026-12-09");
    vi.advanceTimersByTime(5 * MIN);
    await s.cycle();
    const [note] = s.notes();
    expect(note).toBeDefined();
    // The note is deleted here; its deletion reaches the provider in the next cycle.
    s.v.files.delete(note!);
    const order = { uid: "paint-1", list: LIST, provider: "caldav" };
    const done: string[] = [];
    await s.cycle({ pendingDeletions: [order], onDeletionResolved: (_o: unknown, outcome: string) => done.push(outcome) });
    expect(done).toEqual(["done"]);
    expect(s.list.current.has("paint-1")).toBe(false);
    // Pulls while the listing still names the deleted task, and after.
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(2 * MIN);
      await s.cycle();
      expect(s.notes(), `cycle ${i}`).toEqual([]);
    }
    expect(await s.cache.getTaskStates("a1", LIST)).toEqual([]);
  });

  it("a task the provider holds again after the delete (restored under its id) is taken in again", async () => {
    expect.hasAssertions();
    const s = await setup(0);
    s.list.add("paint-2", "Paint the gate", "2026-12-09");
    await s.cycle();
    const [note] = s.notes();
    s.v.files.delete(note!);
    await s.cycle({ pendingDeletions: [{ uid: "paint-2", list: LIST, provider: "caldav" }], onDeletionResolved: () => {} });
    s.list.restore("paint-2", "Paint the gate", "2026-12-09");
    await s.cycle();
    await s.cycle();
    expect(s.notes()).toHaveLength(1);
  });

  it("a note's change pushed to the provider is not set back by the listing that is still behind", async () => {
    expect.hasAssertions();
    const s = await setup(5 * MIN);
    s.list.add("paint-3", "Paint the shed", "2026-12-09");
    vi.advanceTimersByTime(5 * MIN);
    await s.cycle();
    const [note] = s.notes();
    s.v.files.set(note!, s.v.files.get(note!)!.replace("due: 2026-12-09", "due: 2026-12-12"));
    await s.cycle();
    expect(s.list.target.updateTask).toHaveBeenCalledTimes(1);
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      vi.advanceTimersByTime(2 * MIN);
      await s.cycle();
      seen.add(/due: ?(\S+)/.exec(s.v.files.get(note!)!)![1]!);
    }
    expect([...seen]).toEqual(["2026-12-12"]);
    expect(s.list.target.updateTask).toHaveBeenCalledTimes(1);
    expect(s.list.current.get("paint-3")!.due).toBe("2026-12-12");
  });
});
