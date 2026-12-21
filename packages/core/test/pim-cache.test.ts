import { describe, expect, it, beforeEach } from "vitest";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { PimEvent } from "../src/pim/types.ts";

/** Real-SQLite integration of the PIM cache (node:sqlite, like the query
 * casing regression) — the windowed replace + the selected/enabled filters
 * are SQL semantics that a recording mock cannot prove. */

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

function ev(uid: string, startIso: string, endIso: string, extra: Partial<PimEvent> = {}): PimEvent {
  return {
    uid,
    calendarId: "cal1",
    title: uid,
    start: { ts: Date.parse(startIso) },
    end: { ts: Date.parse(endIso) },
    allDay: false,
    ...extra,
  };
}

describe("PimCacheRepository", () => {
  let repo: PimCacheRepository;
  let db: NodeSqliteAdapter;

  beforeEach(async () => {
    db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    repo = new PimCacheRepository(db);
    await repo.upsertAccount({ id: "acc1", provider: "caldav", label: "Nextcloud", config: { url: "https://x" }, enabled: true });
    await repo.replaceCalendars("acc1", [{ id: "cal1", name: "Privat", color: "#00aa00" }]);
  });

  it("round-trips accounts with config JSON and deletes them with every cached object", async () => {
    const accounts = await repo.listAccounts();
    expect(accounts).toEqual([{ id: "acc1", provider: "caldav", label: "Nextcloud", config: { url: "https://x" }, enabled: true }]);

    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [ev("e1", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z")]);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Aufgaben" }]);
    await repo.replaceTasks("acc1", "l1", [{ uid: "t1", listId: "l1", title: "T", completed: false }]);
    await repo.setScopeState("acc1", "events:cal1", { lastSyncTs: 5 });

    await repo.deleteAccount("acc1");
    expect(await repo.listAccounts()).toEqual([]);
    expect(await repo.listCalendars()).toEqual([]);
    expect(await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"))).toEqual([]);
    expect(await repo.listTasks("acc1", "l1")).toEqual([]);
    expect(await repo.getScopeState("acc1", "events:cal1")).toBeNull();
  });

  it("adds login revisions to an existing cache without losing its saved failure", async () => {
    await repo.setScopeState("acc1", "account", { lastError: "invalid_grant", lastErrorKind: "fatal" });
    await db.execute("ALTER TABLE pim_state DROP COLUMN auth_revision");
    await initializeSchema(db);
    await initializeSchema(db);
    expect(await repo.getScopeState("acc1", "account")).toMatchObject({ lastError: "invalid_grant", lastErrorKind: "fatal", authRevision: null });
  });

  it("snapshots, removes and restores every local row of one account", async () => {
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [
      ev("e1", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z"),
    ]);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Tasks" }]);
    await repo.replaceTasks("acc1", "l1", [{ uid: "t1", listId: "l1", title: "T", completed: false }]);
    await repo.setScopeState("acc1", "events:cal1", { cursor: "cursor", lastSyncTs: 5, lastError: "invalid_grant", lastErrorKind: "fatal", lastErrorVerdict: "rejected", authRevision: "login-1" });
    await repo.upsertTaskState({
      accountId: "acc1",
      listId: "l1",
      uid: "t1",
      notePath: "Tasks/T.md",
      remoteEtag: "etag",
      baseFields: { title: "T", due: null, completed: false },
    });

    const snapshot = await repo.snapshotAccount("acc1");
    await repo.deleteAccount("acc1");
    expect(await repo.listAccounts()).toEqual([]);

    await repo.restoreAccount(snapshot);
    expect(await repo.listAccounts()).toEqual([
      { id: "acc1", provider: "caldav", label: "Nextcloud", config: { url: "https://x" }, enabled: true },
    ]);
    expect((await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"))).map((row) => row.uid)).toEqual(["e1"]);
    expect((await repo.listTasks("acc1", "l1")).map((row) => row.uid)).toEqual(["t1"]);
    expect(await repo.getScopeState("acc1", "events:cal1")).toEqual({
      cursor: "cursor",
      lastSyncTs: 5,
      lastError: "invalid_grant",
      lastErrorKind: "fatal",
      // The verdict the run kept travels with the row (anmelde-urteil-speichern).
      lastErrorVerdict: "rejected",
      authRevision: "login-1",
    });
    expect(await repo.getTaskStates("acc1", "l1")).toMatchObject([
      { uid: "t1", notePath: "Tasks/T.md", remoteEtag: "etag" },
    ]);
  });

  /**
   * `deleteAccount` is not the only way an account leaves: the settings profile
   * replaces the account list wholesale when it arrives from another device,
   * and a reconnect can mint a new id. A vault was found holding 1918 events
   * from two accounts that were long gone (finding 2026-07-30). They stay
   * invisible only as long as every query filters by account.
   */
  it("sweeps rows of accounts that no longer exist, and only those", async () => {
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [
      ev("keep", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z"),
    ]);
    await repo.setScopeState("acc1", "account", { lastSyncTs: 1 });

    // A second account leaves the way the profile import removes one: its
    // pim_accounts row goes, its cached rows do not.
    await repo.upsertAccount({ id: "gone", provider: "google", label: "old", config: {}, enabled: true });
    await repo.replaceCalendars("gone", [{ id: "c9", name: "Ghost" }]);
    await repo.replaceEventWindow("gone", "c9", 0, Date.parse("2027-01-01T00:00:00Z"), [
      ev("ghost", "2026-08-02T10:00:00Z", "2026-08-02T11:00:00Z"),
    ]);
    await repo.setScopeState("gone", "account", { lastError: "FOREIGN KEY constraint failed" });
    await db.execute("DELETE FROM pim_accounts WHERE id = ?", ["gone"]);

    await repo.pruneOrphanedRows();

    const events = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(events.map((e) => e.uid)).toEqual(["keep"]);
    expect(await repo.getScopeState("gone", "account")).toBeNull();
    expect(await repo.getScopeState("acc1", "account")).not.toBeNull();
    expect((await repo.listCalendars()).map((c) => c.id)).toEqual(["cal1"]);
  });

  it("replaces exactly the window and keeps rows outside it", async () => {
    const aug = [ev("aug1", "2026-08-05T10:00:00Z", "2026-08-05T11:00:00Z")];
    const sep = [ev("sep1", "2026-09-05T10:00:00Z", "2026-09-05T11:00:00Z")];
    await repo.replaceEventWindow("acc1", "cal1", Date.parse("2026-08-01T00:00:00Z"), Date.parse("2026-09-01T00:00:00Z"), aug);
    await repo.replaceEventWindow("acc1", "cal1", Date.parse("2026-09-01T00:00:00Z"), Date.parse("2026-10-01T00:00:00Z"), sep);

    // A fresh August pull no longer contains aug1 (deleted remotely) — the
    // window replace drops it while September stays untouched.
    await repo.replaceEventWindow("acc1", "cal1", Date.parse("2026-08-01T00:00:00Z"), Date.parse("2026-09-01T00:00:00Z"), [
      ev("aug2", "2026-08-06T10:00:00Z", "2026-08-06T11:00:00Z"),
    ]);
    const all = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(all.map((e) => e.uid).sort()).toEqual(["aug2", "sep1"]);
  });

  it("drops a series master before the window once no occurrence points at it, and keeps every other row outside the window", async () => {
    const win = (from: string, to: string) => [Date.parse(from), Date.parse(to)] as const;
    const [a, b] = win("2026-10-01T00:00:00Z", "2027-01-01T00:00:00Z");
    const rows = async () =>
      (await db.query<{ uid: string }>(`SELECT uid FROM pim_events WHERE account_id = 'acc1' AND cal_id = 'cal1' ORDER BY uid`)).map((r) => r.uid);
    // Older cache before the window: a past single, a past occurrence and its master.
    await repo.replaceEventWindow("acc1", "cal1", ...win("2026-08-01T00:00:00Z", "2026-10-01T00:00:00Z"), [
      ev("past", "2026-08-02T10:00:00Z", "2026-08-02T11:00:00Z"),
      ev("old-master", "2026-08-03T09:00:00Z", "2026-08-03T09:30:00Z", { recurrence: "RRULE:FREQ=WEEKLY;COUNT=3" }),
      ev("old-master_1", "2026-08-03T09:00:00Z", "2026-08-03T09:30:00Z", { seriesMaster: "old-master" }),
    ]);
    // The window: two series that started before it, each with an occurrence in it.
    await repo.replaceEventWindow("acc1", "cal1", a, b, [
      ev("gone-master", "2026-09-01T09:00:00Z", "2026-09-01T09:30:00Z", { recurrence: "RRULE:FREQ=WEEKLY" }),
      ev("gone-master_9", "2026-11-03T09:00:00Z", "2026-11-03T09:30:00Z", { seriesMaster: "gone-master" }),
      ev("kept-master", "2026-09-02T09:00:00Z", "2026-09-02T09:30:00Z", { recurrence: "RRULE:FREQ=WEEKLY" }),
      ev("kept-master_9", "2026-11-04T09:00:00Z", "2026-11-04T09:30:00Z", { seriesMaster: "kept-master" }),
    ]);
    await repo.replaceEventWindow("acc1", "cal1", ...win("2027-01-01T00:00:00Z", "2027-03-01T00:00:00Z"), [
      ev("after", "2027-02-01T09:00:00Z", "2027-02-01T10:00:00Z", { recurrence: "RRULE:FREQ=DAILY" }),
    ]);
    expect(await rows()).toEqual(["after", "gone-master", "gone-master_9", "kept-master", "kept-master_9", "old-master", "old-master_1", "past"]);
    // The next pull: "gone-master" has no occurrence left in the window, and
    // the pull of "kept-master" could not read its master (instances alone).
    await repo.replaceEventWindow("acc1", "cal1", a, b, [ev("kept-master_9", "2026-11-04T09:00:00Z", "2026-11-04T09:30:00Z", { seriesMaster: "kept-master" })]);
    // Gone: only the master no row points at. Kept: the master an occurrence
    // in the window still names, the past series with its occurrence, the
    // past single, and a master after the window (only masters before it are cleared).
    expect(await rows()).toEqual(["after", "kept-master", "kept-master_9", "old-master", "old-master_1", "past"]);
  });

  it("listEvents filters deselected calendars, disabled accounts, cancelled events and series masters", async () => {
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [
      ev("plain", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z", { attendees: ["Anna"], etag: '"1"', blockOf: "source-uid" }),
      ev("master", "2026-08-03T09:00:00Z", "2026-08-03T09:15:00Z", { recurrence: "RRULE:FREQ=WEEKLY" }),
      ev("inst", "2026-08-03T09:00:00Z", "2026-08-03T09:15:00Z", { seriesMaster: "master" }),
      ev("gone", "2026-08-04T09:00:00Z", "2026-08-04T10:00:00Z", { status: "cancelled" }),
    ]);
    let rows = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(rows.map((e) => e.uid).sort()).toEqual(["inst", "plain"]);
    expect(rows.find((e) => e.uid === "plain")!.attendees).toEqual(["Anna"]);
    expect(rows.find((e) => e.uid === "plain")!.blockOf).toBe("source-uid");

    await repo.setCalendarSelected("acc1", "cal1", false);
    rows = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(rows).toEqual([]);

    await repo.setCalendarSelected("acc1", "cal1", true);
    await repo.upsertAccount({ id: "acc1", provider: "caldav", label: "Nextcloud", config: {}, enabled: false });
    rows = await repo.listEvents(0, Date.parse("2027-01-01T00:00:00Z"));
    expect(rows).toEqual([]);
  });

  it("getEventByUid returns the MASTER row that listEvents excludes (series-scope actions)", async () => {
    await repo.replaceEventWindow("acc1", "cal1", 0, Date.parse("2027-01-01T00:00:00Z"), [
      ev("master", "2026-08-03T09:00:00Z", "2026-08-03T09:15:00Z", { recurrence: "RRULE:FREQ=WEEKLY", etag: '"m1"', href: "https://x/series.ics" }),
      ev("inst", "2026-08-10T09:00:00Z", "2026-08-10T09:15:00Z", { seriesMaster: "master" }),
    ]);
    const master = await repo.getEventByUid("acc1", "cal1", "master");
    expect(master?.recurrence).toBe("RRULE:FREQ=WEEKLY");
    expect(master?.etag).toBe('"m1"');
    expect(master?.href).toBe("https://x/series.ics");
    expect(await repo.getEventByUid("acc1", "cal1", "missing")).toBeNull();
  });

  it("keeps the user's calendar/tasklist selection across refreshes", async () => {
    await repo.setCalendarSelected("acc1", "cal1", false);
    await repo.replaceCalendars("acc1", [
      { id: "cal1", name: "Privat (umbenannt)" },
      { id: "cal2", name: "Neu" },
    ]);
    const cals = await repo.listCalendars("acc1");
    expect(cals.find((c) => c.id === "cal1")!.selected).toBe(false); // preserved
    expect(cals.find((c) => c.id === "cal2")!.selected).toBe(true); // default on

    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "A" }]);
    expect((await repo.listTaskLists("acc1"))[0].selected).toBe(true); // task lists default ON, like calendars (E4)
    await repo.setTaskListSelected("acc1", "l1", false);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "A2" }]);
    expect((await repo.listTaskLists("acc1"))[0].selected).toBe(false); // preserved
  });

  it("stores tasks and scope state round-trip", async () => {
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Aufgaben" }]);
    await repo.replaceTasks("acc1", "l1", [
      { uid: "t1", listId: "l1", title: "Angebot", due: "2026-08-01", completed: false, etag: "e", updatedTs: 123, notes: "N" },
    ]);
    const tasks = await repo.listTasks("acc1", "l1");
    expect(tasks[0]).toMatchObject({ uid: "t1", title: "Angebot", due: "2026-08-01", completed: false, etag: "e", updatedTs: 123, notes: "N" });

    await repo.setScopeState("acc1", "events:cal1", { cursor: "tok", lastSyncTs: 42, lastError: null });
    expect(await repo.getScopeState("acc1", "events:cal1")).toEqual({
      cursor: "tok",
      authRevision: null,
      lastSyncTs: 42,
      lastError: null,
      lastErrorKind: null,
      lastErrorVerdict: null,
    });
  });

  it("moves the stored note path of every task bound to a renamed note, and nothing else (E12)", async () => {
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Aufgaben" }]);
    const row = (uid: string, notePath: string | null) => ({ accountId: "acc1", listId: "l1", uid, notePath, remoteEtag: null, baseFields: null });
    await repo.upsertTaskState(row("t1", "Aufgaben/Einkaufen — 0123456789abcdef.md"));
    await repo.upsertTaskState(row("t2", "Aufgaben/Anderes.md"));
    await repo.upsertTaskState(row("t3", null));
    await repo.moveTaskNotePath("Aufgaben/Einkaufen — 0123456789abcdef.md", "Aufgaben/Einkaufen.md");
    await repo.moveTaskNotePath("Aufgaben/Einkaufen — 0123456789abcdef.md", "Aufgaben/Einkaufen.md");
    const paths = Object.fromEntries((await repo.getTaskStates("acc1", "l1")).map((s) => [s.uid, s.notePath]));
    expect(paths).toEqual({ t1: "Aufgaben/Einkaufen.md", t2: "Aufgaben/Anderes.md", t3: null });
  });

  it("a delta never deletes from absence — only the named uids go (S18)", async () => {
    const range = Date.parse("2027-01-01T00:00:00Z");
    await repo.replaceEventWindow("acc1", "cal1", 0, range, [
      ev("keep", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z"),
      ev("gone", "2026-08-02T10:00:00Z", "2026-08-02T11:00:00Z"),
      ev("edit", "2026-08-03T10:00:00Z", "2026-08-03T11:00:00Z"),
    ]);

    // One page: "edit" changed, "gone" was removed. "keep" is not mentioned at
    // all — the feed has no way to say "still there", so silence must mean
    // exactly that. Reading it as a deletion would empty a calendar quietly.
    await repo.applyEventDelta(
      "acc1",
      "cal1",
      [ev("edit", "2026-08-03T12:00:00Z", "2026-08-03T13:00:00Z", { title: "Neu" })],
      ["gone"]
    );

    const rows = await repo.listEvents(0, range);
    expect(rows.map((r) => r.uid).sort()).toEqual(["edit", "keep"]);
    expect(rows.find((r) => r.uid === "edit")).toMatchObject({ title: "Neu" });
  });

  it("a delta with nothing to say changes nothing (S18)", async () => {
    const range = Date.parse("2027-01-01T00:00:00Z");
    await repo.replaceEventWindow("acc1", "cal1", 0, range, [
      ev("a", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z"),
    ]);
    await repo.applyEventDelta("acc1", "cal1", [], []);
    expect((await repo.listEvents(0, range)).map((r) => r.uid)).toEqual(["a"]);
  });

  it("keeps a cursor across writes that do not mention one, and drops it on null (S18)", async () => {
    // Eight callers record only an error or a timestamp. If any of them wiped
    // the cursor, an incremental pull would never survive a single cycle — and
    // it would look like it worked, because a full refresh produces the same
    // rows, just slower and every time.
    await repo.setScopeState("acc1", "events:cal1", { cursor: "tok-1" });
    await repo.setScopeState("acc1", "events:cal1", { lastError: "boom", lastErrorKind: "transient" });
    expect((await repo.getScopeState("acc1", "events:cal1"))?.cursor).toBe("tok-1");
    await repo.setScopeState("acc1", "events:cal1", { lastError: null });
    expect((await repo.getScopeState("acc1", "events:cal1"))?.cursor).toBe("tok-1");

    // Explicit null is how a caller says "start over" — the self-healing move
    // after any failure, so a broken cursor can never park the calendar.
    await repo.setScopeState("acc1", "events:cal1", { cursor: null, lastError: "reset" });
    expect((await repo.getScopeState("acc1", "events:cal1"))?.cursor).toBeNull();
  });

  it("round-trips per-event colour and RSVP details, deriving selfResponse", async () => {
    const range = Date.parse("2027-01-01T00:00:00Z");
    await repo.replaceEventWindow("acc1", "cal1", 0, range, [
      ev("e1", "2026-08-01T10:00:00Z", "2026-08-01T11:00:00Z", {
        color: "#f4511e",
        rsvps: [
          { name: "Chef", email: "chef@x.org", status: "accepted", organizer: true },
          { name: "Me", email: "me@x.org", status: "declined", self: true },
        ],
      }),
    ]);
    const [row] = await repo.listEvents(0, range);
    expect(row.color).toBe("#f4511e");
    expect(row.rsvps).toEqual([
      { name: "Chef", email: "chef@x.org", status: "accepted", organizer: true },
      { name: "Me", email: "me@x.org", status: "declined", self: true },
    ]);
    expect(row.selfResponse).toBe("declined");
    const single = await repo.getEventByUid("acc1", "cal1", "e1");
    expect(single?.color).toBe("#f4511e");
    expect(single?.selfResponse).toBe("declined");
  });

  it("round-trips reminders, busy/free, the meeting link and categories (S9)", async () => {
    await repo.replaceEventWindow("acc1", "cal1", Date.parse("2026-08-01T00:00:00Z"), Date.parse("2026-09-01T00:00:00Z"), [
      ev("full", "2026-08-03T09:00:00Z", "2026-08-03T09:30:00Z", {
        reminders: [15, 60],
        busy: "free",
        meetingUrl: "https://meet.example.org/abc",
        categories: ["Kunde", "Reise"],
      }),
      ev("none", "2026-08-03T11:00:00Z", "2026-08-03T11:30:00Z", { reminders: [], busy: "busy" }),
      ev("silent", "2026-08-03T13:00:00Z", "2026-08-03T13:30:00Z"),
    ]);
    const byUid = new Map((await repo.listEvents(Date.parse("2026-08-01T00:00:00Z"), Date.parse("2026-09-01T00:00:00Z"))).map((e) => [e.uid, e]));

    expect(byUid.get("full")).toMatchObject({
      reminders: [15, 60],
      busy: "free",
      meetingUrl: "https://meet.example.org/abc",
      categories: ["Kunde", "Reise"],
    });
    // The distinction the whole field rests on has to survive SQLite: an empty
    // list is the event saying "no reminder", NULL is it saying nothing.
    expect(byUid.get("none")!.reminders).toEqual([]);
    expect(byUid.get("silent")!.reminders).toBeUndefined();
  });

  it("adds the S9 columns to a database that predates them, without losing a row", async () => {
    // The migration must reach both shells' existing databases. Rebuilt here
    // the way one of those looked: the pim_events table WITHOUT the four
    // columns, carrying a row somebody already had.
    const old = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await old.execute(`CREATE TABLE pim_events (
      account_id TEXT NOT NULL, cal_id TEXT NOT NULL, uid TEXT NOT NULL, title TEXT,
      start_ts INTEGER, end_ts INTEGER, start_date TEXT, end_date TEXT, all_day INTEGER DEFAULT 0,
      location TEXT, description TEXT, attendees TEXT, status TEXT, etag TEXT,
      series_master TEXT, recurrence TEXT, href TEXT, color TEXT, rsvps TEXT, block_of TEXT,
      PRIMARY KEY (account_id, cal_id, uid));`);
    await old.execute(`INSERT INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts) VALUES ('acc1','cal1','kept','Zahnarzt',1,2);`);

    await initializeSchema(old);

    const columns = (await old.query<{ name: string }>(`PRAGMA table_info(pim_events)`)).map((c) => c.name);
    expect(columns).toEqual(expect.arrayContaining(["reminders", "busy", "meeting_url", "categories"]));
    const rows = await old.query<{ uid: string; title: string; reminders: unknown }>(`SELECT uid, title, reminders FROM pim_events`);
    // No rebuild: the row is still there, and the new column is simply empty
    // until the next pull fills it.
    expect(rows).toEqual([{ uid: "kept", title: "Zahnarzt", reminders: null }]);
    await old.close();
  });
});

describe("selection defaults and parked choices (feedback round 2026-09-01, M1)", () => {
  let repo: PimCacheRepository;
  beforeEach(async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    repo = new PimCacheRepository(db);
    await repo.upsertAccount({ id: "acc1", provider: "caldav", label: "N", config: {}, enabled: true });
  });

  it("a task list nobody chose yet is selected by default, like a calendar", async () => {
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "Aufgaben" }]);
    await repo.replaceCalendars("acc1", [{ id: "c1", name: "Kalender" }]);
    expect((await repo.listTaskLists("acc1")).map((l) => l.selected)).toEqual([true]);
    expect((await repo.listCalendars("acc1")).map((c) => c.selected)).toEqual([true]);
  });

  it("a choice the user makes beats a parked one — the parked value is dropped", async () => {
    await repo.upsertAccount({
      id: "acc1", provider: "caldav", label: "N", enabled: true,
      config: { plainvaPendingTaskListSelections: { l1: false, l2: false }, plainvaPendingCalendarSelections: { c1: false } },
    });
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "A" }, { id: "l2", name: "B" }]);
    // The parked `false` applied on the first replace — as intended for a
    // selection imported before the rows existed.
    expect((await repo.listTaskLists("acc1")).map((l) => l.selected)).toEqual([false, false]);
    // Now the user switches l1 on. The parked value for l1 must not come back...
    await repo.setTaskListSelected("acc1", "l1", true);
    await repo.replaceTaskLists("acc1", [{ id: "l1", name: "A" }, { id: "l2", name: "B" }]);
    expect((await repo.listTaskLists("acc1")).map((l) => l.selected)).toEqual([true, false]);
    // ...and the same for a calendar.
    await repo.replaceCalendars("acc1", [{ id: "c1", name: "K" }]);
    await repo.setCalendarSelected("acc1", "c1", true);
    await repo.replaceCalendars("acc1", [{ id: "c1", name: "K" }]);
    expect((await repo.listCalendars("acc1")).map((c) => c.selected)).toEqual([true]);
  });
});
