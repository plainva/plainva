// Rows stored before the cache knew the zone of their times (`wall_zone` NULL) are read again by the worker, a few
// objects per calendar and cycle, and written back in this zone (H2 of the first review of anker-nach-zonenwechsel):
// no pull writes a row before the window again, so without this they would never be judged.
import { afterEach, describe, expect, it } from "vitest";
import { CalDavPimTarget, expandIcsEvents } from "../src/pim/CalDavPimTarget.ts";
import { PimCacheRepository, WALL_ZONE_ASK_AGAIN } from "../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";
import type { PimEvent } from "../src/pim/types.ts";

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

const BASE = "https://dav.example.org/";
const CAL = "https://dav.example.org/cal/";
const NOW = Date.parse("2027-04-15T10:00:00Z");
const DAY = 86_400_000;
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cal = (uid: string, ...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", ...lines, "SUMMARY:a", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

interface Server {
  objects: Map<string, string>;
  multigets: string[][];
  failMultiget?: boolean;
}
/** A CalDAV server holding `objects` (uid -> ics) at `/cal/<uid>.ics`: listings, sync-collection and multiget. */
function server(st: Server): FetchFn {
  const resp = (u: string, data: boolean) =>
    `<d:response><d:href>/cal/${u}.ics</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag>${data ? `<c:calendar-data>${xml(st.objects.get(u)!)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_u, init) => {
    const body = String(init?.body ?? "");
    if (body.includes("sync-collection")) return new Response(wrap("", "tok"), { status: 207 });
    if (body.includes("calendar-multiget")) {
      const hrefs = [...body.matchAll(/<d:href>[^<]*\/cal\/([^<]+)\.ics<\/d:href>/g)].map((m) => m[1]!);
      st.multigets.push(hrefs);
      if (st.failMultiget) return new Response("no", { status: 503 });
      const inner = hrefs
        .map((u) => (st.objects.has(u) ? resp(u, true) : `<d:response><d:href>/cal/${u}.ics</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`))
        .join("");
      return new Response(wrap(inner), { status: 207 });
    }
    // calendar-query: the window holds none of these objects (they all lie before it).
    return new Response(wrap(""), { status: 207 });
  };
}

async function setup(st: Server) {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "acc", provider: "caldav", label: "x", config: {}, enabled: true });
  const real = new CalDavPimTarget({ url: BASE, user: "u", pass: "p" }, server(st), undefined, { onDiagnostic: () => {} });
  Object.assign(real, {
    listCalendars: async () => [{ id: CAL, name: "Cal" }],
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
  });
  const worker = new PimWorker({ cache, buildTarget: async () => real, now: () => NOW });
  return { db, cache, worker };
}

/** Rows as a cache before the column held them: read in Berlin, stored without their zone. */
async function legacyRows(cache: PimCacheRepository, st: Server, uids: string[]) {
  process.env.TZ = "Europe/Berlin";
  const rows: PimEvent[] = [];
  for (const u of uids) {
    if (!st.objects.has(u)) continue;
    rows.push(...expandIcsEvents(st.objects.get(u)!, CAL, `${CAL}${u}.ics`, '"1"', NOW - 400 * DAY, NOW - 60 * DAY).map((e) => ({ ...e, wallZone: null })));
  }
  await cache.replaceEventWindow("acc", CAL, NOW - 400 * DAY, NOW - 60 * DAY, rows);
}
async function legacyGone(db: NodeSqliteAdapter, uid: string) {
  await db.execute(
    `INSERT INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts, all_day, href, wall_zone) VALUES ('acc', ?, ?, 'gone', ?, ?, 0, ?, NULL)`,
    [CAL, uid, Date.parse("2027-01-10T19:00:00Z"), Date.parse("2027-01-10T20:00:00Z"), `${CAL}${uid}.ics`]
  );
}
const zones = (db: NodeSqliteAdapter) =>
  db.query<{ uid: string; start_ts: number; wall_zone: string | null }>(`SELECT uid, start_ts, wall_zone FROM pim_events ORDER BY uid`);

describe("rows of a zone not known are read again (H2, anker-nach-zonenwechsel)", () => {
  it("writes them back in this zone, marks what the server no longer has, and asks for nothing twice", async () => {
    expect.hasAssertions();
    const st: Server = {
      objects: new Map([
        ["float", cal("float", "DTSTART:20270120T200000", "DTEND:20270120T210000")],
        ["utc", cal("utc", "DTSTART:20270125T190000Z", "DTEND:20270125T200000Z")],
        ["series", cal("series", "DTSTART:20270101T080000", "DTEND:20270101T090000", "RRULE:FREQ=DAILY;COUNT=3")],
      ]),
      multigets: [],
    };
    const { db, cache, worker } = await setup(st);
    await legacyRows(cache, st, ["float", "utc", "series"]);
    await legacyGone(db, "gone");
    expect((await zones(db)).every((r) => r.wall_zone === null)).toBe(true);

    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate();
    const rows = await zones(db);
    const of = (uid: string) => rows.find((r) => r.uid === uid)!;
    // The floating 20:00 is read again in Tokyo: its instant moves to Tokyo's 20:00, and the row says so.
    expect(of("float")).toEqual({ uid: "float", start_ts: Date.parse("2027-01-20T11:00:00Z"), wall_zone: "Asia/Tokyo" });
    // A fixed instant holds in every zone.
    expect(of("utc")).toEqual({ uid: "utc", start_ts: Date.parse("2027-01-25T19:00:00Z"), wall_zone: "" });
    expect(rows.filter((r) => r.uid.startsWith("series")).map((r) => r.wall_zone)).toEqual(["Asia/Tokyo", "Asia/Tokyo", "Asia/Tokyo", "Asia/Tokyo"]);
    expect(rows.filter((r) => r.uid.startsWith("series#")).map((r) => new Date(r.start_ts).toISOString())).toEqual([
      "2026-12-31T23:00:00.000Z",
      "2027-01-01T23:00:00.000Z",
      "2027-01-02T23:00:00.000Z",
    ]);
    // What the server does not have keeps its row, marked; it is asked again only at the next two full refreshes.
    expect(of("gone")).toMatchObject({ wall_zone: WALL_ZONE_ASK_AGAIN[0] });
    expect(rows.filter((r) => r.wall_zone === null)).toEqual([]);
    expect(st.multigets).toHaveLength(1);

    await worker.triggerImmediate();
    await worker.triggerImmediate();
    expect(st.multigets, "nothing is read twice").toHaveLength(1);
  });

  it("asks for at most fifty objects of a calendar per cycle, the rest in the next", async () => {
    expect.hasAssertions();
    const uids = Array.from({ length: 60 }, (_, i) => `o${String(i).padStart(2, "0")}`);
    const st: Server = { objects: new Map(uids.map((u, i) => [u, cal(u, `DTSTART:202701${String(1 + (i % 28)).padStart(2, "0")}T100000Z`, `DTEND:202701${String(1 + (i % 28)).padStart(2, "0")}T110000Z`)])), multigets: [] };
    const { db, cache, worker } = await setup(st);
    await legacyRows(cache, st, uids);
    process.env.TZ = "Europe/Berlin";
    await worker.triggerImmediate();
    expect(st.multigets.map((g) => g.length)).toEqual([50]);
    expect((await zones(db)).filter((r) => r.wall_zone === null)).toHaveLength(10);
    await worker.triggerImmediate();
    expect(st.multigets.map((g) => g.length)).toEqual([50, 10]);
    expect((await zones(db)).filter((r) => r.wall_zone === null)).toHaveLength(0);
    await worker.triggerImmediate();
    expect(st.multigets).toHaveLength(2);
  });

  it("changes nothing when the request fails, and asks again next cycle", async () => {
    expect.hasAssertions();
    const st: Server = { objects: new Map([["float", cal("float", "DTSTART:20270120T200000", "DTEND:20270120T210000")]]), multigets: [], failMultiget: true };
    const { db, cache, worker } = await setup(st);
    await legacyRows(cache, st, ["float"]);
    const before = await zones(db);
    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate();
    expect(await zones(db)).toEqual(before);
    st.failMultiget = false;
    await worker.triggerImmediate();
    expect(st.multigets).toHaveLength(2);
    expect((await zones(db))[0]).toMatchObject({ wall_zone: "Asia/Tokyo", start_ts: Date.parse("2027-01-20T11:00:00Z") });
  });
});
