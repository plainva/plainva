// What a full refresh and a delta keep when the device's zone changes between two pulls (review 2026-12-29, H2),
// and the exact edges of the cache's two arms for an object read and one not read (the same review, F-2).
//
// A DATE and a floating time are stored as the device zone of the pull that wrote them read them. The next pull may
// run in another zone: after a flight east, an unchanged all-day occurrence that reached into the window by its
// stored instants ends before the window by the new reading. The cache clears it as one of a read object that
// reaches in; the pull must write it back, so it expands from a wall-clock spread before the window
// (`CalDavPimTarget`, `expansionStart`). The cases are the reviewer's ("travel"), with both directions and both paths.
import { afterEach, describe, expect, it } from "vitest";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { WALL_CLOCK_SPREAD_MS } from "../src/pim/wallClockSpread.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { PimEvent } from "../src/pim/types.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";

const DAY = 86_400_000;
const H = 3_600_000;
const SPAN = 460 * DAY;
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

async function emptyCache() {
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "x", config: {}, enabled: true });
  return { adapter, cache };
}
const rowsOf = async (a: NodeSqliteAdapter) =>
  a.query<{ uid: string; title: string; start_ts: number; end_ts: number; href: string | null }>(
    `SELECT uid, title, start_ts, end_ts, href FROM pim_events WHERE NOT (recurrence IS NOT NULL AND series_master IS NULL) ORDER BY uid`
  );

function midnightIn(zone: string, day: string): number {
  const guess = Date.parse(`${day}T00:00:00Z`);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const offsetAt = (ts: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - ts;
  };
  return guess - offsetAt(guess - offsetAt(guess));
}
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stamp = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
const cal = (...vevents: string[][]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...vevents.flatMap((v) => ["BEGIN:VEVENT", ...v, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");

interface ServerState {
  objects: Map<string, { etag: string; ics: string }>;
  /** Whether the `time-range` lists the object. */
  lists: (href: string, startTs: number, endTs: number) => boolean;
  /** What a sync-collection from any token reports as changed. */
  changed: string[];
}
/** A CalDAV server: calendar-query by `lists`, sync-collection reporting `changed`, multiget. */
function caldav(state: ServerState): FetchFn {
  const resp = (h: string, etag: string, ics?: string) =>
    `<d:response><d:href>${xml(h)}</d:href><d:propstat><d:prop><d:getetag>${xml(etag)}</d:getetag>${ics !== undefined ? `<c:calendar-data>${xml(ics)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_u, init) => {
    const body = String(init?.body ?? "");
    let text: string;
    if (body.includes("sync-collection")) text = wrap(state.changed.map((h) => resp(h, state.objects.get(h)!.etag)).join(""), "tok-1");
    else if (body.includes("calendar-multiget")) {
      const hrefs = [...body.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((m) => m[1]!);
      text = wrap(hrefs.filter((h) => state.objects.has(h)).map((h) => resp(h, state.objects.get(h)!.etag, state.objects.get(h)!.ics)).join(""));
    } else {
      const range = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(body)!;
      const [s, e] = [stamp(range[1]!), stamp(range[2]!)];
      text = wrap([...state.objects].filter(([h]) => state.lists(h, s, e)).map(([h, o]) => resp(h, o.etag, o.ics)).join(""));
    }
    return new Response(text, { status: 207 });
  };
}
const CAL = "https://dav.example.org/cal/";
const target = (f: FetchFn) => new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, f, undefined, { onDiagnostic: () => {} });

const HOME_TZ = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME_TZ;
});

/**
 * One flight: a full pull in `from` at `firstW`, then a second cycle in `to` at `secondW` (a full refresh, or a
 * delta that reads the object anew, changed or not). The server reads a DATE in UTC (sabre without a
 * calendar-timezone) and lists by its own reading.
 */
async function flight(opts: { from: string; to: string; firstW: number; secondW: number; ics: string; days: string[]; second: "full" | "delta"; changedIcs?: string }) {
  process.env.TZ = opts.from;
  const objects = new Map([["/cal/x.ics", { etag: '"1"', ics: opts.ics }]]);
  const lists = (_h: string, s: number, e: number) => opts.days.some((d) => midnightIn("UTC", d) < e && midnightIn("UTC", d) + DAY > s);
  const state: ServerState = { objects, lists, changed: [] };
  const t = target(caldav(state));
  const { adapter, cache } = await emptyCache();
  const a = await t.pullEvents(CAL, opts.firstW, opts.firstW + SPAN);
  await cache.replaceEventWindow("a1", "c1", opts.firstW, opts.firstW + SPAN, a.events, a.keptHrefs ?? []);
  const before = await rowsOf(adapter);
  process.env.TZ = opts.to;
  const W = opts.secondW;
  if (opts.second === "delta") {
    if (opts.changedIcs) objects.set("/cal/x.ics", { etag: '"2"', ics: opts.changedIcs });
    state.changed = ["/cal/x.ics"];
    const d = await t.pullEventsDelta(CAL, "tok-0", W, W + SPAN);
    await cache.applyEventDelta("a1", "c1", d.events, d.deletedUids, d.deletedHrefs ?? [], { hrefs: d.replacedHrefs ?? [], windowStartTs: W, windowEndTs: W + SPAN });
  } else {
    const b = await t.pullEvents(CAL, W, W + SPAN);
    await cache.replaceEventWindow("a1", "c1", W, W + SPAN, b.events, b.keptHrefs ?? []);
  }
  const after = await rowsOf(adapter);
  /** What a fresh pull in the new zone writes for the object, the reading the cache should now hold for what it rewrote. */
  const fresh = await (async () => {
    const c = await emptyCache();
    const f = await t.pullEvents(CAL, W - SPAN, W + SPAN);
    await c.cache.replaceEventWindow("a1", "c1", W - SPAN, W + SPAN, f.events, f.keptHrefs ?? []);
    return rowsOf(c.adapter);
  })();
  return { before, after, fresh, W };
}

const series = cal(["UID:bday", "DTSTAMP:20261201T000000Z", "DTSTART;VALUE=DATE:20261020", "DTEND;VALUE=DATE:20261021", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:b"]);
const single = (summary: string) => cal(["UID:one", "DTSTAMP:20261201T000000Z", "DTSTART;VALUE=DATE:20261021", "DTEND;VALUE=DATE:20261022", `SUMMARY:${summary}`]);
const floatingSeries = cal(["UID:fl", "DTSTAMP:20261201T000000Z", "DTSTART:20261020T120000", "DTEND:20261020T200000", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:f"]);
const SERIES_DAYS = ["2026-10-20", "2026-10-21", "2026-10-22"];

describe("the device's zone changes between two pulls (review 2026-12-29, H2)", () => {
  // New York to Tokyo: the 21st ends 2026-10-22T04:00Z in New York and 2026-10-21T15:00Z in Tokyo. A window start
  // between the two (20:00Z) is the band where the stored row reaches in and the new reading ends before it.
  const EAST = { from: "America/New_York", to: "Asia/Tokyo", firstW: Date.parse("2026-10-18T00:00:00Z"), secondW: Date.parse("2026-10-21T20:00:00Z") };
  // Tokyo to Los Angeles: every reading moves later, nothing reaching in ends before the window.
  const WEST = { from: "Asia/Tokyo", to: "America/Los_Angeles", firstW: Date.parse("2026-10-18T00:00:00Z"), secondW: Date.parse("2026-10-21T10:00:00Z") };

  for (const [name, way] of [["east", EAST], ["west", WEST]] as const) {
    for (const second of ["full", "delta"] as const) {
      it(`${name}, ${second}: an unchanged all-day series keeps every occurrence, the rewritten ones as the new zone reads them`, async () => {
        const { before, after, fresh, W } = await flight({ ...way, ics: series, days: SERIES_DAYS, second });
        expect(before.map((r) => r.uid)).toEqual(["bday#2026-10-20", "bday#2026-10-21", "bday#2026-10-22"]);
        expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid));
        // Every occurrence that ends after the spread before the window by the new reading is there as the new zone
        // reads it (the pull rewrote it); one that ends before keeps what was stored, as before the window.
        const freshOf = new Map(fresh.map((r) => [r.uid, r]));
        const afterOf = new Map(after.map((r) => [r.uid, r]));
        for (const r of fresh.filter((x) => x.end_ts > W - WALL_CLOCK_SPREAD_MS)) expect(afterOf.get(r.uid), r.uid).toEqual(r);
        if (name === "east") {
          // The band: stored as reaching in, read anew as ending before the window.
          const stored = before.find((r) => r.uid === "bday#2026-10-21")!;
          expect(stored.end_ts).toBeGreaterThan(W);
          expect(freshOf.get("bday#2026-10-21")!.end_ts).toBeLessThanOrEqual(W);
        }
      });

      it(`${name}, ${second}: an unchanged floating series keeps every occurrence`, async () => {
        const { before, after } = await flight({ ...way, ics: floatingSeries, days: SERIES_DAYS, second });
        expect(before).toHaveLength(3);
        expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid));
      });
    }

    it(`${name}, full: an unchanged all-day event stays`, async () => {
      const { before, after } = await flight({ ...way, ics: single("one"), days: ["2026-10-21"], second: "full" });
      expect(before.map((r) => r.uid)).toEqual(["one"]);
      expect(after.map((r) => r.uid)).toEqual(["one"]);
    });

    it(`${name}, delta: a changed all-day event is there in its new version`, async () => {
      const { before, after } = await flight({ ...way, ics: single("one"), changedIcs: single("one renamed"), days: ["2026-10-21"], second: "delta" });
      expect(before.map((r) => r.title)).toEqual(["one"]);
      expect(after.map((r) => `${r.uid}:${r.title}`)).toEqual(["one:one renamed"]);
    });
  }
});

describe("the widest flight: from UTC-12 to UTC+14 (review 2026-12-29, H2)", () => {
  // The 21st ends 2026-10-22T12:00Z in Etc/GMT+12 and 2026-10-21T10:00Z in Pacific/Kiritimati, 26 hours earlier. A
  // window start 25 hours after the new end is still in the band: the pull must write from at least that far back.
  const WIDEST = { from: "Etc/GMT+12", to: "Pacific/Kiritimati", firstW: Date.parse("2026-10-18T00:00:00Z"), secondW: Date.parse("2026-10-22T11:00:00Z") };
  for (const second of ["full", "delta"] as const) {
    it(`${second}: an unchanged all-day series keeps every occurrence`, async () => {
      const { before, after, fresh, W } = await flight({ ...WIDEST, ics: series, days: SERIES_DAYS, second });
      expect(before.find((r) => r.uid === "bday#2026-10-21")!.end_ts).toBeGreaterThan(W);
      expect(fresh.find((r) => r.uid === "bday#2026-10-21")!.end_ts).toBe(W - 25 * H);
      expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid));
      expect(after.find((r) => r.uid === "bday#2026-10-21")).toEqual(fresh.find((r) => r.uid === "bday#2026-10-21"));
    });
  }
});

describe("the exact edges of the two arms (review 2026-12-29, F-2)", () => {
  const W = Date.parse("2027-01-10T00:00:00Z");
  const E = W + SPAN;
  const ev = (uid: string, href: string, startTs: number, endTs: number): PimEvent => ({
    uid, calendarId: "c", title: uid, start: { ts: startTs }, end: { ts: endTs }, allDay: false, href,
  });
  const uids = async (a: NodeSqliteAdapter) => (await a.query<{ uid: string }>(`SELECT uid FROM pim_events ORDER BY uid`)).map((r) => r.uid);

  it("of an object not read, a row reaching in no further than the spread stays, one a moment further goes", async () => {
    const { adapter, cache } = await emptyCache();
    const at = (uid: string, end: number) => ev(uid, `${CAL}${uid}.ics`, W - DAY, end);
    await cache.applyEventDelta("a1", "c1", [
      at("half-short", W + WALL_CLOCK_SPREAD_MS - H / 2),
      at("exactly", W + WALL_CLOCK_SPREAD_MS),
      at("half-over", W + WALL_CLOCK_SPREAD_MS + H / 2),
    ], []);
    await cache.replaceEventWindow("a1", "c1", W, E, [], []);
    expect(await uids(adapter)).toEqual(["exactly", "half-short"]);
  });

  it("the spread in hours: a row 26 hours 59 minutes in stays, one 27 hours 30 minutes in goes", async () => {
    // Pinned in plain numbers, not through the constant: -12:59 against +14:00 is the widest two readings (F-1).
    const { adapter, cache } = await emptyCache();
    const at = (uid: string, end: number) => ev(uid, `${CAL}${uid}.ics`, W - DAY, end);
    await cache.applyEventDelta("a1", "c1", [at("in-reach", W + 26 * H + 59 * 60_000), at("past-reach", W + 27 * H + 30 * 60_000)], []);
    await cache.replaceEventWindow("a1", "c1", W, E, [], []);
    expect(await uids(adapter)).toEqual(["in-reach"]);
  });

  it("of an object read, a row it no longer has goes however far it reaches, also exactly at the spread", async () => {
    // One address per row: an address is cleared whole once any of its rows is found reaching in, so a row on its
    // own is what tests where the search for such rows ends.
    const { adapter, cache } = await emptyCache();
    const gone: Array<[string, number, number]> = [
      ["short", W - DAY, W + H],
      ["exactly", W - DAY, W + WALL_CLOCK_SPREAD_MS],
      ["over", W - DAY, W + WALL_CLOCK_SPREAD_MS + 1],
      ["before", W - 2 * DAY, W],
    ];
    await cache.applyEventDelta("a1", "c1", gone.map(([n, s, e]) => ev(`${n}#old`, `${CAL}${n}.ics`, s, e)), []);
    await cache.replaceEventWindow("a1", "c1", W, E, gone.map(([n]) => ev(`${n}#now`, `${CAL}${n}.ics`, W + DAY, W + DAY + H)), []);
    expect(await uids(adapter)).toEqual(["before#now", "before#old", "exactly#now", "over#now", "short#now"]);
  });

  it("every read address is cleared, also past the first group of statements (more than 80)", async () => {
    const { adapter, cache } = await emptyCache();
    const n = 203;
    const hrefs = Array.from({ length: n }, (_, i) => `${CAL}r${i}.ics`);
    await cache.applyEventDelta("a1", "c1", hrefs.map((h, i) => ev(`r${i}#old`, h, W - DAY, W + H)), []);
    await cache.replaceEventWindow("a1", "c1", W, E, hrefs.map((h, i) => ev(`r${i}#new`, h, W + DAY, W + DAY + H)), []);
    const left = await uids(adapter);
    expect(left.filter((u) => u.endsWith("#old"))).toEqual([]);
    expect(left).toHaveLength(n);
  });
});

describe("a VTIMEZONE apart from the server's zone data of its name (review 2026-12-29, F-1)", () => {
  it("an event its own VTIMEZONE reads 26 hours 59 minutes after the server stays when the server no longer lists it", async () => {
    // TZID Pacific/Kiritimati: +14:00 in the server's zone data; the object's VTIMEZONE says -12:59, the earliest
    // offset ical.js keeps. The server's end is 2027-01-09T20:00Z, Plainva's 2027-01-10T22:59Z.
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
      "BEGIN:VTIMEZONE", "TZID:Pacific/Kiritimati", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:-1259", "TZOFFSETTO:-1259", "END:STANDARD", "END:VTIMEZONE",
      "BEGIN:VEVENT", "UID:vt", "DTSTAMP:20261201T000000Z", "DTSTART;TZID=Pacific/Kiritimati:20270108T100000", "DTEND;TZID=Pacific/Kiritimati:20270110T100000", "SUMMARY:vt", "END:VEVENT",
      "END:VCALENDAR", ""].join("\r\n");
    const serverEnd = Date.parse("2027-01-09T20:00:00Z");
    const state: ServerState = { objects: new Map([["/cal/vt.ics", { etag: '"1"', ics }]]), lists: (_h, s, e) => Date.parse("2027-01-07T20:00:00Z") < e && serverEnd > s, changed: [] };
    const t = target(caldav(state));
    const { adapter, cache } = await emptyCache();
    const W0 = Date.parse("2027-01-01T00:00:00Z");
    const a = await t.pullEvents(CAL, W0, W0 + SPAN);
    await cache.replaceEventWindow("a1", "c1", W0, W0 + SPAN, a.events, a.keptHrefs ?? []);
    const stored = await rowsOf(adapter);
    expect(stored.map((r) => `${r.uid} ${new Date(r.end_ts).toISOString()}`)).toEqual(["vt 2027-01-10T22:59:00.000Z"]);
    for (let W = serverEnd + 60_000; W < stored[0]!.end_ts; W += 15 * 60_000) {
      const b = await t.pullEvents(CAL, W, W + SPAN);
      expect(b.events, new Date(W).toISOString()).toEqual([]);
      await cache.replaceEventWindow("a1", "c1", W, W + SPAN, b.events, b.keptHrefs ?? []);
      expect((await rowsOf(adapter)).map((r) => r.uid), new Date(W).toISOString()).toEqual(["vt"]);
    }
  });
});

describe("the edge of the expansion, to the millisecond (review 2026-12-30)", () => {
  // In UTC, independent of the device: an occurrence ending at X is written iff it ends after W - spread.
  const X = Date.parse("2027-01-08T12:00:00Z");
  const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  for (const d of [-1, 0, 1]) {
    const W = X + WALL_CLOCK_SPREAD_MS + d;
    const written = X > W - WALL_CLOCK_SPREAD_MS;
    it(`full: a series whose first occurrence ends ${-d} ms from W - spread ${written ? "writes" : "leaves"} it`, async () => {
      const ics = cal(["UID:s", "DTSTAMP:20261201T000000Z", `DTSTART:${utc(X - H)}`, `DTEND:${utc(X)}`, "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:s"]);
      const state: ServerState = { objects: new Map([["/cal/s.ics", { etag: '"1"', ics }]]), lists: () => true, changed: [] };
      const { adapter, cache } = await emptyCache();
      const r = await target(caldav(state)).pullEvents(CAL, W, W + SPAN);
      await cache.replaceEventWindow("a1", "c1", W, W + SPAN, r.events, r.keptHrefs ?? []);
      const starts = (await rowsOf(adapter)).map((row) => row.start_ts);
      expect(starts.includes(X - H)).toBe(written);
      expect(starts).toContain(X - H + DAY);
    });
    it(`delta: a changed single event ending ${-d} ms from W - spread ${written ? "is written" : "is left out"}`, async () => {
      const ics = cal(["UID:one", "DTSTAMP:20261201T000000Z", `DTSTART:${utc(X - H)}`, `DTEND:${utc(X)}`, "SUMMARY:B"]);
      const state: ServerState = { objects: new Map([["/cal/one.ics", { etag: '"2"', ics }]]), lists: () => false, changed: ["/cal/one.ics"] };
      const { adapter, cache } = await emptyCache();
      const r = await target(caldav(state)).pullEventsDelta!(CAL, "tok-0", W, W + SPAN);
      await cache.applyEventDelta("a1", "c1", r.events, r.deletedUids ?? [], r.deletedHrefs ?? [], { hrefs: r.replacedHrefs ?? [], windowStartTs: W, windowEndTs: W + SPAN });
      expect((await rowsOf(adapter)).map((row) => row.title)).toEqual(written ? ["B"] : []);
    });
  }
});
