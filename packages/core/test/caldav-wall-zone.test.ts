// The device zone a CalDAV row's instants were read in (anker-nach-zonenwechsel, 2026-12-30): which rows record it,
// that the cache keeps it (and "not known" for a row stored before it), and that a change of summer time in the same
// zone does not move a floating time.
import { afterEach, describe, expect, it } from "vitest";
import { expandIcsEvents } from "../src/pim/CalDavPimTarget.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { deviceZone } from "../src/pim/deviceZone.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";

const { DatabaseSync } = (await import("node:sqlite")) as { DatabaseSync: new (path: string) => unknown };
class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: { prepare(sql: string): { run(...p: unknown[]): void; all(...p: unknown[]): unknown[] }; close(): void }) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...params);
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return ((this.db.prepare(sql).all(...params) as T[])[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

const VTZ_BERLIN = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD",
  "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "END:DAYLIGHT",
  "END:VTIMEZONE",
];
const cal = (pre: string[], ...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...pre, "BEGIN:VEVENT", "UID:u", "DTSTAMP:20261201T000000Z", ...lines, "SUMMARY:a", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const FROM = Date.parse("2027-01-01T00:00:00Z");
const TO = Date.parse("2028-01-01T00:00:00Z");
const expand = (ics: string) => expandIcsEvents(ics, "c1", "/cal/u.ics", '"1"', FROM, TO);

describe("which CalDAV rows record the device's zone (anker-nach-zonenwechsel)", () => {
  it("a floating time, single and in a series, and a TZID without its VTIMEZONE record it", () => {
    process.env.TZ = "Asia/Tokyo";
    expect(deviceZone()).toBe("Asia/Tokyo");
    expect(expand(cal([], "DTSTART:20270311T200000", "DTEND:20270311T210000")).map((e) => e.wallZone)).toEqual(["Asia/Tokyo"]);
    const series = expand(cal([], "DTSTART:20270311T200000", "DTEND:20270311T210000", "RRULE:FREQ=DAILY;COUNT=3"));
    expect(series.map((e) => e.wallZone)).toEqual(["Asia/Tokyo", "Asia/Tokyo", "Asia/Tokyo", "Asia/Tokyo"]);
    expect(expand(cal([], "DTSTART;TZID=Europe/Berlin:20270311T200000", "DTEND;TZID=Europe/Berlin:20270311T210000")).map((e) => e.wallZone)).toEqual(["Asia/Tokyo"]);
  });

  it("UTC, a TZID with its VTIMEZONE and an all-day day do not", () => {
    process.env.TZ = "Asia/Tokyo";
    expect(expand(cal([], "DTSTART:20270311T200000Z", "DTEND:20270311T210000Z"))[0]!.wallZone).toBeUndefined();
    expect(expand(cal(VTZ_BERLIN, "DTSTART;TZID=Europe/Berlin:20270311T200000", "DTEND;TZID=Europe/Berlin:20270311T210000"))[0]!.wallZone).toBeUndefined();
    expect(expand(cal([], "DTSTART;VALUE=DATE:20270311", "DTEND;VALUE=DATE:20270312"))[0]!.wallZone).toBeUndefined();
  });

  it("a change of summer time in the same zone does not move a floating time, nor the zone it is read in", () => {
    // Berlin changes to summer time on 28 March 2027: every occurrence reads 20:00 there, before and after.
    process.env.TZ = "Europe/Berlin";
    const zone = deviceZone();
    const rows = expand(cal([], "DTSTART:20270325T200000", "DTEND:20270325T210000", "RRULE:FREQ=DAILY;COUNT=7")).filter((e) => e.seriesMaster);
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      const d = new Date(row.start.ts!);
      expect(`${d.getHours()}:${d.getMinutes()}`, new Date(row.start.ts!).toISOString()).toBe("20:0");
      expect(row.wallZone).toBe(zone);
    }
    // The offsets either side differ, the name the rows and the cursor record does not.
    expect(new Date(rows[0]!.start.ts!).getTimezoneOffset()).not.toBe(new Date(rows[6]!.start.ts!).getTimezoneOffset());
  });
});

describe("the cache keeps the zone a row was read in (anker-nach-zonenwechsel)", () => {
  it("as written, as none for a row that holds in every zone, and as not known for a row stored before the column", async () => {
    const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
    await initializeSchema(adapter);
    const cache = new PimCacheRepository(adapter);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "x", config: {}, enabled: true });
    const base = { calendarId: "c1", title: "t", start: { ts: 1 }, end: { ts: 2 }, allDay: false };
    await cache.applyEventDelta("a1", "c1", [{ ...base, uid: "floating", wallZone: "Asia/Tokyo" }, { ...base, uid: "fixed" }], []);
    await adapter.execute(`INSERT INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts, all_day) VALUES ('a1', 'c1', 'old', 't', 1, 2, 0)`);
    expect((await cache.getEventByUid("a1", "c1", "floating"))!.wallZone).toBe("Asia/Tokyo");
    expect((await cache.getEventByUid("a1", "c1", "fixed"))!.wallZone).toBeUndefined();
    const old = (await cache.getEventByUid("a1", "c1", "old"))!;
    expect(old.wallZone).toBeNull();
    // Written back as read, a row stored before the column stays "not known".
    await cache.applyEventDelta("a1", "c1", [old], []);
    expect((await cache.getEventByUid("a1", "c1", "old"))!.wallZone).toBeNull();
  });
});

describe("the column on a cache that predates it, and in an account's snapshot (first review, F2 and F4)", () => {
  async function fresh() {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
    await initializeSchema(db);
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "acc", provider: "caldav", label: "x", config: {}, enabled: true });
    return { db, cache };
  }
  const row = { uid: "e1", calendarId: "c1", title: "a", start: { ts: Date.parse("2027-03-11T19:00:00Z") }, end: { ts: Date.parse("2027-03-11T20:00:00Z") }, allDay: false, href: "/cal/u.ics" };

  it("adds the column to a cache made without it, keeping its rows as not known", async () => {
    expect.hasAssertions();
    const { db, cache } = await fresh();
    await cache.replaceEventWindow("acc", "c1", FROM, TO, [{ ...row, wallZone: "Europe/Berlin" }]);
    await db.execute("ALTER TABLE pim_events DROP COLUMN wall_zone");
    expect((await db.query<{ name: string }>("PRAGMA table_info(pim_events)")).map((c) => c.name)).not.toContain("wall_zone");
    await initializeSchema(db);
    await initializeSchema(db);
    expect((await db.query<{ name: string }>("PRAGMA table_info(pim_events)")).map((c) => c.name)).toContain("wall_zone");
    expect((await cache.getEventByUid("acc", "c1", "e1"))?.wallZone).toBeNull();
  });

  it("travels with a snapshot, and a snapshot taken before it restores as not known", async () => {
    expect.hasAssertions();
    const { cache } = await fresh();
    await cache.replaceEventWindow("acc", "c1", FROM, TO, [{ ...row, wallZone: "Asia/Tokyo" }, { ...row, uid: "e2", wallZone: undefined }]);
    const snapshot = await cache.snapshotAccount("acc");
    await cache.deleteAccount("acc");
    await cache.restoreAccount(snapshot);
    expect((await cache.getEventByUid("acc", "c1", "e1"))?.wallZone).toBe("Asia/Tokyo");
    expect((await cache.getEventByUid("acc", "c1", "e2"))?.wallZone).toBeUndefined();
    const old = { ...snapshot, tables: { ...snapshot.tables, pim_events: snapshot.tables.pim_events.map(({ wall_zone: _z, ...r }) => r) } };
    await cache.deleteAccount("acc");
    await cache.restoreAccount(old);
    expect((await cache.getEventByUid("acc", "c1", "e1"))?.wallZone).toBeNull();
  });
});
