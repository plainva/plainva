// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { NOT_SHOWN_YET_MS, PimCacheRepository, initializeSchema, type IDatabaseAdapter, type IPimTarget, type PimTask } from "@plainva/core";
import { runTaskSync, type TaskSyncAdapter } from "./taskSync";

/**
 * Tasks against providers whose etags behave differently (issue 119, re-add,
 * review 1): what a push and a delete remember must never stop a task's sync.
 *
 *  - an etag per version that never comes again (CalDAV with SEQUENCE /
 *    LAST-MODIFIED, Google's etag, Microsoft's @odata.etag, EventKit `m<ms>`),
 *  - a field hash (a server whose etag is a hash of the content: a task set
 *    back to an earlier value is listed at an earlier etag),
 *  - a version that does not move (EventKit `m0` where no date is given),
 *  - no etag at all.
 *
 * `order` is the listing the next pull lays into the cache; the default is the
 * provider's current state. Invented data only.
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
type Fields = { title: string; due: string | null; completed: boolean };

function provider(etagOf: (t: Fields) => string | undefined) {
  const current = new Map<string, PimTask>();
  const target = {
    provider: "caldav",
    updateTask: vi.fn(async (ref: { uid: string; etag?: string }, draft: { title: string; due?: string; completed: boolean }) => {
      const held = current.get(ref.uid)!;
      if (ref.etag && held.etag !== ref.etag) throw new Error("caldav update 412");
      const next = { ...held, title: draft.title, due: draft.due ?? null, completed: draft.completed } as PimTask;
      next.etag = etagOf(next as Fields);
      current.set(ref.uid, next);
      return { etag: next.etag };
    }),
    deleteTask: vi.fn(async (ref: { uid: string }) => void current.delete(ref.uid)),
    createTask: vi.fn(async () => ({ uid: "x" })),
  } as unknown as IPimTarget & { updateTask: ReturnType<typeof vi.fn> };
  const add = (uid: string, title: string, due: string, etag?: string) => {
    const t = { listId: LIST, uid, title, due, completed: false, href: `${LIST}${uid}.ics` } as PimTask;
    t.etag = etag ?? etagOf(t as Fields);
    current.set(uid, t);
  };
  /** A change made at the provider (another app). */
  const changeThere = (uid: string, change: Partial<Fields>, etag?: string) => {
    const next = { ...current.get(uid)!, ...change } as PimTask;
    next.etag = etag ?? etagOf(next as Fields);
    current.set(uid, next);
  };
  return { current, target, add, changeThere };
}

async function setup(etagOf: (t: Fields) => string | undefined) {
  const db = new NodeSqliteAdapter();
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Probe", config: {}, enabled: true });
  await cache.replaceTaskLists("a1", [{ id: LIST, name: "Tasks" }]);
  await cache.setTaskListSelected("a1", LIST, true);
  const p = provider(etagOf);
  const files = new Map<string, string>([["Tasks.base", TASK_DB]]);
  const adapter: TaskSyncAdapter = {
    readTextFile: async (path) => {
      const c = files.get(path);
      if (c === undefined) throw new Error("not found: " + path);
      return c;
    },
    writeTextFile: async (path, c) => void files.set(path, c),
    exists: async (path) => files.has(path),
    createDir: async () => {},
  };
  const notes = () => [...files.keys()].filter((path) => path.startsWith("Tasks/") && path.endsWith(".md"));
  const cycle = async (listing: PimTask[] = [...p.current.values()], extra: Record<string, unknown> = {}) => {
    await cache.replaceTasks("a1", LIST, listing);
    const anchorsByUid = new Map<string, Array<{ path: string; uid: string; list: string; ctime: number; provider: string }>>();
    for (const path of notes()) {
      const uid = /uid: ?"?([^"\n]*)"?/.exec(files.get(path)!)?.[1];
      if (uid) anchorsByUid.set(uid, [{ path, uid, list: LIST, ctime: 1000, provider: "caldav" }]);
    }
    return runTaskSync({ adapter, cache, buildTarget: async () => p.target, taskDbPath: "Tasks.base", noteType: "Task", allNotePaths: notes(), anchorsByUid, ...extra } as never);
  };
  const due = (path: string) => /due: ?(\S+)/.exec(files.get(path)!)![1];
  const setDue = (path: string, value: string) => files.set(path, files.get(path)!.replace(/due: ?\S+/, `due: ${value}`));
  return { cache, p, files, notes, cycle, due, setDue };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-07T08:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

let rev = 0;
const kinds: Record<string, (t: Fields) => string | undefined> = {
  "a new etag per version": () => `"r${++rev}"`,
  "a field hash": (t) => `h:${t.title}|${t.due}|${t.completed}`,
  "a version that does not move (m0)": () => "m0",
};

describe("a note changed again and again: every change reaches the provider (review 1, F6)", () => {
  for (const [name, etagOf] of Object.entries(kinds)) {
    it(name, async () => {
      expect.hasAssertions();
      const s = await setup(etagOf);
      s.p.add("t1", "Water plants", "2026-12-09");
      await s.cycle();
      const [note] = s.notes();
      for (const value of ["2026-12-10", "2026-12-09", "2026-12-11"]) {
        s.setDue(note!, value);
        vi.advanceTimersByTime(MIN);
        await s.cycle();
        vi.advanceTimersByTime(MIN);
        await s.cycle();
        expect(s.p.current.get("t1")!.due, value).toBe(value);
      }
      expect(s.due(note!)).toBe("2026-12-11");
    });
  }
});

describe("after a push, a later change made at the provider reaches the note (review 1, M3)", () => {
  // Not for a version that does not move: a change there keeps the etag, which
  // no sync told apart before this branch either (`remoteChanged` compares etags).
  for (const [name, etagOf] of Object.entries(kinds).filter(([k]) => !k.includes("m0"))) {
    it(name, async () => {
      expect.hasAssertions();
      const s = await setup(etagOf);
      s.p.add("t2", "Water plants", "2026-12-09");
      await s.cycle();
      const [note] = s.notes();
      s.setDue(note!, "2026-12-10");
      vi.advanceTimersByTime(MIN);
      await s.cycle();
      vi.advanceTimersByTime(MIN);
      await s.cycle();
      // Another app moves it on.
      s.p.changeThere("t2", { due: "2026-12-20" });
      vi.advanceTimersByTime(MIN);
      await s.cycle();
      expect(s.due(note!)).toBe("2026-12-20");
    });
  }
});

describe("three pushes behind a listing that goes back and forth (review 1, M14)", () => {
  it("no listing of a state this device pushed away from sets the note back", async () => {
    expect.hasAssertions();
    rev = 0;
    const s = await setup(() => `"r${++rev}"`);
    s.p.add("t3", "Water plants", "2026-12-09");
    await s.cycle();
    const [note] = s.notes();
    const seen: PimTask[] = [{ ...s.p.current.get("t3")! }];
    for (const value of ["2026-12-10", "2026-12-11", "2026-12-12"]) {
      s.setDue(note!, value);
      vi.advanceTimersByTime(MIN);
      await s.cycle();
      seen.push({ ...s.p.current.get("t3")! });
    }
    expect(s.p.target.updateTask).toHaveBeenCalledTimes(3);
    // A listing from replicas that lag by different amounts: every state the
    // pushes went through, in any order.
    for (const old of [seen[0]!, seen[2]!, seen[1]!, seen[0]!, seen[2]!]) {
      vi.advanceTimersByTime(MIN);
      await s.cycle([old]);
      expect(s.due(note!)).toBe("2026-12-12");
    }
    expect(s.p.current.get("t3")!.due).toBe("2026-12-12");
  });

  it("a later push renews the hold: a listing behind it is skipped within the hold of that push (review 2, N9)", async () => {
    expect.hasAssertions();
    rev = 0;
    const s = await setup(() => `"r${++rev}"`);
    s.p.add("t8", "Water plants", "2026-12-09");
    await s.cycle();
    const [note] = s.notes();
    s.setDue(note!, "2026-12-10");
    vi.advanceTimersByTime(MIN);
    await s.cycle();
    const afterFirst = { ...s.p.current.get("t8")! };
    await s.cycle();
    // A second push much later, from what the first one left.
    vi.advanceTimersByTime(NOT_SHOWN_YET_MS - 2 * MIN);
    s.setDue(note!, "2026-12-11");
    await s.cycle();
    expect(s.p.current.get("t8")!.due).toBe("2026-12-11");
    // A late listing of the state the second push wrote away from, past the
    // first push's hold but within the second's.
    vi.advanceTimersByTime(3 * MIN);
    await s.cycle([afterFirst]);
    expect(s.due(note!)).toBe("2026-12-11");
  });

  it("a listing of a pushed-away state that comes after the hold is the provider's word again", async () => {
    expect.hasAssertions();
    rev = 0;
    const s = await setup(() => `"r${++rev}"`);
    s.p.add("t4", "Water plants", "2026-12-09");
    await s.cycle();
    const [note] = s.notes();
    const before = { ...s.p.current.get("t4")! };
    s.setDue(note!, "2026-12-10");
    vi.advanceTimersByTime(MIN);
    await s.cycle();
    vi.advanceTimersByTime(NOT_SHOWN_YET_MS - MIN);
    await s.cycle([before]);
    expect(s.due(note!)).toBe("2026-12-10");
    vi.advanceTimersByTime(MIN + 1);
    await s.cycle([before]);
    expect(s.due(note!)).toBe("2026-12-09");
  });
});

describe("a push after a change made elsewhere starts what it remembers anew (review 1, T9)", () => {
  it("a field hash: set back at the provider to a state an earlier push left, it reaches the note", async () => {
    expect.hasAssertions();
    const s = await setup(kinds["a field hash"]!);
    s.p.add("t7", "Water plants", "2026-12-09");
    await s.cycle();
    const [note] = s.notes();
    s.setDue(note!, "2026-12-10");
    vi.advanceTimersByTime(MIN);
    await s.cycle();
    // Elsewhere the title changes while the note's date changes here.
    s.p.changeThere("t7", { title: "Water the plants" });
    s.setDue(note!, "2026-12-11");
    vi.advanceTimersByTime(MIN);
    await s.cycle();
    expect(s.p.current.get("t7")).toMatchObject({ title: "Water the plants", due: "2026-12-11" });
    // Then set back elsewhere to what it was before the first push.
    s.p.changeThere("t7", { title: "Water plants", due: "2026-12-09" });
    vi.advanceTimersByTime(MIN);
    await s.cycle();
    expect(s.due(note!)).toBe("2026-12-09");
  });
});

describe("a task deleted here and still listed (review 1, F7, F8)", () => {
  async function deletedHere(s: Awaited<ReturnType<typeof setup>>, uid: string) {
    const [note] = s.notes();
    s.files.delete(note!);
    await s.cycle(undefined, { pendingDeletions: [{ uid, list: LIST, provider: "caldav" }], onDeletionResolved: () => {} });
    expect(s.p.current.has(uid)).toBe(false);
  }

  it("restored with the etag it was deleted at (a trash bin that keeps the object): taken in again after the hold, not before", async () => {
    expect.hasAssertions();
    const s = await setup(() => `"r${++rev}"`);
    s.p.add("t5", "Call plumber", "2026-12-09", '"keep"');
    await s.cycle();
    await deletedHere(s, "t5");
    s.p.add("t5", "Call plumber", "2026-12-09", '"keep"');
    vi.advanceTimersByTime(NOT_SHOWN_YET_MS - MIN);
    await s.cycle();
    expect(s.notes()).toEqual([]);
    vi.advanceTimersByTime(MIN + 1);
    await s.cycle();
    await s.cycle();
    expect(s.notes()).toHaveLength(1);
  });

  it("a provider without etags: listed late, it stays out; still listed after the hold, it is taken in again", async () => {
    expect.hasAssertions();
    const s = await setup(() => undefined);
    s.p.add("t6", "Call plumber", "2026-12-09");
    await s.cycle();
    const listed = [{ ...s.p.current.get("t6")! }];
    await deletedHere(s, "t6");
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(2 * MIN);
      await s.cycle(listed);
      expect(s.notes(), `cycle ${i}`).toEqual([]);
    }
    vi.advanceTimersByTime(NOT_SHOWN_YET_MS);
    await s.cycle(listed);
    await s.cycle(listed);
    expect(s.notes()).toHaveLength(1);
  });
});
