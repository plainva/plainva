import { describe, expect, it, beforeEach } from "vitest";
import { ACCOUNT_CACHE_TABLES, PimCacheRepository, type PimAccountCacheSnapshot } from "../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { PimEvent } from "../src/pim/types.ts";

/**
 * One account's snapshot (`snapshotAccount`) is what a confirmed account repair restores when it is undone, and what
 * the phone carries when an account moves with its vault (`accountVaultTransfer.ts`). It copies the columns named in
 * `ACCOUNT_CACHE_TABLES`, so a column the schema gained without that list was lost on every restore: until the next
 * full refresh inside the window, for good before it. Seven columns of `pim_events` and one of `pim_tasks` were.
 */

const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = this.db.prepare(sql).all(...(params as never[])) as T[];
    return rows[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

/**
 * Columns a table has that its snapshot deliberately leaves out, each with the reason. Empty: everything a table holds
 * for an account is that account's state. A column added to the schema and to neither list turns the guard red.
 */
const LEFT_OUT: Readonly<Record<string, Readonly<Record<string, string>>>> = {};

let db: NodeSqliteAdapter;
let repo: PimCacheRepository;
beforeEach(async () => {
  db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
  await initializeSchema(db);
  repo = new PimCacheRepository(db);
  await repo.upsertAccount({ id: "acc1", provider: "google", label: "Work", config: {}, enabled: true });
  await repo.replaceCalendars("acc1", [{ id: "cal1", name: "Work", color: "#00aa00" }]);
});

describe("the account snapshot carries every column of its tables", () => {
  it("lists, for each table, exactly the columns the schema gives it", async () => {
    expect.hasAssertions();
    for (const table of ACCOUNT_CACHE_TABLES) {
      const schema = (await db.query<{ name: string }>(`PRAGMA table_info(${table.name})`)).map((r) => r.name);
      expect(schema.length, table.name).toBeGreaterThan(0);
      const leftOut = Object.keys(LEFT_OUT[table.name] ?? {});
      expect([...table.columns, ...leftOut].sort(), table.name).toEqual([...schema].sort());
    }
  });

  it("brings back reminders, free/busy, the meeting link, categories, the status kind, the working location, the blocks, the zone a time was read in and a task's recurrence", async () => {
    expect.hasAssertions();
    const event: PimEvent = {
      uid: "e1",
      calendarId: "cal1",
      title: "Standup",
      start: { ts: Date.parse("2026-08-01T10:00:00Z") },
      end: { ts: Date.parse("2026-08-01T11:00:00Z") },
      allDay: false,
      reminders: [10, 0],
      busy: "free",
      meetingUrl: "https://meet.example.org/abc",
      categories: ["Team", "Daily"],
      statusKind: "workingLocation",
      workingLocation: "Office",
      blocks: [{ accountId: "acc2", calendarId: "cal9", uid: "x1", mode: "busy" }],
      wallZone: "Europe/Berlin",
    };
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [event]);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Tasks" }]);
    await repo.replaceTasks("acc1", "l1", [{ uid: "t1", listId: "l1", title: "T", completed: false, recurring: true }]);
    const before = { events: await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z")), tasks: await repo.listTasks("acc1", "l1") };
    expect(before.events[0]).toMatchObject({ reminders: [10, 0], busy: "free", workingLocation: "Office", wallZone: "Europe/Berlin" });
    expect(before.tasks[0]).toMatchObject({ recurring: true });

    const snapshot = await repo.snapshotAccount("acc1");
    await repo.deleteAccount("acc1");
    await repo.restoreAccount(snapshot);

    expect(await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"))).toEqual(before.events);
    expect(await repo.listTasks("acc1", "l1")).toEqual(before.tasks);
  });

  it("still restores a snapshot taken before the columns travelled: their keys are absent and read as NULL", async () => {
    expect.hasAssertions();
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [
      { uid: "e1", calendarId: "cal1", title: "Old", start: { ts: Date.parse("2026-08-01T10:00:00Z") }, end: { ts: Date.parse("2026-08-01T11:00:00Z") }, allDay: false, busy: "free", reminders: [5] },
    ]);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Tasks" }]);
    await repo.replaceTasks("acc1", "l1", [{ uid: "t1", listId: "l1", title: "T", completed: false, recurring: true }]);
    const snapshot = await repo.snapshotAccount("acc1");
    // The form version 1 had: the same tables, without the keys of the columns it did not carry.
    const old: PimAccountCacheSnapshot = {
      ...snapshot,
      tables: {
        ...snapshot.tables,
        pim_events: snapshot.tables.pim_events.map(({ blocks: _b, reminders: _r, busy: _bu, meeting_url: _m, categories: _c, status_kind: _s, working_loc: _w, wall_zone: _z, ...row }) => row),
        pim_tasks: snapshot.tables.pim_tasks.map(({ recurring: _r, ...row }) => row),
      },
    };
    expect(old.version).toBe(1);
    await repo.deleteAccount("acc1");
    await repo.restoreAccount(old);

    const [row] = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(row).toMatchObject({ uid: "e1", title: "Old" });
    expect(row!.busy).toBeUndefined();
    expect(row!.reminders).toBeUndefined();
    const [task] = await repo.listTasks("acc1", "l1");
    expect(task).toMatchObject({ uid: "t1", title: "T" });
    expect(task!.recurring).toBeUndefined();
    const raw = await db.query<Record<string, unknown>>("SELECT busy, reminders, working_loc, wall_zone FROM pim_events WHERE uid = 'e1'");
    // A row restored without its zone is one stored before the cache knew it: not judged until read again.
    expect(raw).toEqual([{ busy: null, reminders: null, working_loc: null, wall_zone: null }]);
  });
});
