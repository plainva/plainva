import { describe, expect, it } from "vitest";
import {
  CalDavPimTarget,
  GooglePimTarget,
  PimCacheRepository,
  initializeSchema,
  pimWindowRange,
  type FetchFn,
  type IDatabaseAdapter,
  type PimEvent,
} from "@plainva/core";
import { entryEventWindow, runEntryEventSync } from "@plainva/ui";

/**
 * The entry-event reconcile at the edges of the cache's window (review 2026-12-29, F-B), run end to end: a real
 * target over a provider that reads an all-day or floating time in another zone than the device, the real cache
 * written as `PimWorker` writes it (`replaceEventWindow` over `pimWindowRange`), and `runEntryEventSync` over a note
 * that anchors the event. At an edge the provider stops (or has not yet started) listing an event whose day Plainva
 * still places inside the window, and the window's delete clears its row. The event is unchanged on the server: the
 * anchor must stay and the note must not be written. Before this change `entryEventWindow` judged those edge days and
 * removed the anchor from the note.
 *
 * The device zone is the pinned test zone, Europe/Berlin; the cases are built around it.
 */

const H = 3_600_000;
const deviceZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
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

/** A wall clock (`YYYY-MM-DDTHH:MM`) in an IANA zone, as an instant. */
function instantIn(zone: string, wall: string): number {
  const guess = Date.parse(`${wall}:00Z`);
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const offsetAt = (ts: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - ts;
  };
  return guess - offsetAt(guess - offsetAt(guess));
}

const stamp = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const CAL = "https://dav.example.org/cal/";

/** A CalDAV server whose `time-range` judges the object by the instants it gives them itself (its zone). */
function caldav(ics: string, serverStart: number, serverEnd: number): FetchFn {
  return async (_url, init) => {
    const range = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(String(init?.body ?? ""))!;
    const [s, e] = [stamp(range[1]!), stamp(range[2]!)];
    const inner =
      serverStart < e && serverEnd > s
        ? `<d:response><d:href>/cal/e.ics</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${xml(ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
        : "";
    return new Response(`<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}</d:multistatus>`, { status: 207 });
  };
}

/** Google `events.list` with `singleEvents`: an all-day event judged in the calendar's zone. */
function google(date: string, endDate: string, calendarZone: string): FetchFn {
  return async (input) => {
    const url = new URL(String(input));
    const s = Date.parse(url.searchParams.get("timeMin")!);
    const e = Date.parse(url.searchParams.get("timeMax")!);
    const listed = url.searchParams.get("singleEvents") === "true" && instantIn(calendarZone, `${date}T00:00`) < e && instantIn(calendarZone, `${endDate}T00:00`) > s;
    const items = listed ? [{ id: "g-1", summary: "Planned", etag: '"1"', start: { date }, end: { date: endDate } }] : [];
    return new Response(JSON.stringify({ items }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
}

const vevent = (start: string, end: string) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:e-1", "DTSTAMP:20261201T000000Z", start, end, "SUMMARY:Planned", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

interface Case {
  pull: (rangeStartTs: number, rangeEndTs: number) => Promise<PimEvent[]>;
  /** The anchor's start as the reconcile writes it: the day, or the day and `HH:MM`. */
  anchorStart: string;
  /** The moments of the cycles, in order (`now` of the worker). */
  cycles: number[];
}

/**
 * Runs the cycles: each one a full refresh of the window at its `now`, then the reconcile with the window the shells
 * pass. Returns the first cycle at which the note was written, and how many cycles found the row absent.
 */
async function run(c: Case): Promise<{ written: string | null; absent: number; uid: string }> {
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "acc-1", provider: "caldav", label: "x", config: {}, enabled: true });
  // The event as Plainva wrote it when the entry made it: in the cache from a read over a wide range.
  const created = await c.pull(Date.parse("2020-01-01T00:00:00Z"), Date.parse("2035-01-01T00:00:00Z"));
  expect(created).toHaveLength(1);
  const uid = created[0]!.uid;
  await cache.applyEventDelta("acc-1", "primary", created, []);
  const namespace = JSON.stringify({ events: [{ uid, account: "acc-1", calendar: "primary", dateField: "due", start: c.anchorStart }] });
  const note = `---\ndue: ${c.anchorStart.slice(0, 10)}\nplainva:\n  events:\n    - uid: ${uid}\n      account: acc-1\n      calendar: primary\n      dateField: due\n      start: ${c.anchorStart}\n---\n\n# Entry\n`;
  const files = new Map<string, string>([["Entry.md", note]]);
  const vault = {
    readTextFile: async (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error("not found");
      return v;
    },
    writeTextFile: async (p: string, text: string) => void files.set(p, text),
  };
  let absent = 0;
  for (const now of c.cycles) {
    const { startTs, endTs } = pimWindowRange(now);
    await cache.replaceEventWindow("acc-1", "primary", startTs, endTs, await c.pull(startTs, endTs));
    if (!(await cache.getEventByUid("acc-1", "primary", uid))) absent++;
    await runEntryEventSync({
      adapter: vault as never,
      db: { query: async () => [{ path: "Entry.md", value: namespace }] },
      cache,
      window: entryEventWindow(new Date(now)),
    });
    if (files.get("Entry.md") !== note) return { written: new Date(now).toISOString(), absent, uid };
  }
  return { written: null, absent, uid };
}

/** Moments every quarter of an hour from `from` to `to`. */
const every15 = (from: number, to: number) => {
  const out: number[] = [];
  for (let t = from; t <= to; t += H / 4) out.push(t);
  return out;
};
const { endTs: farFromNow } = pimWindowRange(0);

describe.skipIf(deviceZone !== "Europe/Berlin")("an anchor at the edge of the cache's window stays while the provider still has its event (review 2026-12-29, F-B)", () => {
  it("at the far edge: a CalDAV server reads a DATE in UTC, the device is in Berlin", async () => {
    // 20 January 2028: Plainva's day begins at 19 January 23:00 UTC, the server's an hour later.
    const ics = vevent("DTSTART;VALUE=DATE:20280120", "DTEND;VALUE=DATE:20280121");
    const target = new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, caldav(ics, Date.parse("2028-01-20T00:00:00Z"), Date.parse("2028-01-21T00:00:00Z")), undefined, { onDiagnostic: () => {} });
    const out = await run({
      pull: async (s, e) => (await target.pullEvents(CAL, s, e)).events,
      anchorStart: "2028-01-20",
      // The window's end passes from 19 January 18:00 to 20 January 06:00 UTC.
      cycles: every15(Date.parse("2028-01-19T18:00:00Z") - farFromNow, Date.parse("2028-01-20T06:00:00Z") - farFromNow),
    });
    expect(out.absent, "the edge cleared the row while the server did not list the event yet").toBeGreaterThan(0);
    expect(out.written).toBeNull();
  });

  it("at the far edge: a Google calendar in New York, the device in Berlin", async () => {
    // Plainva puts the day at midnight UTC; Google begins it five hours later.
    const target = new GooglePimTarget({ getAccessToken: async () => "tok" } as never, google("2028-01-20", "2028-01-21", "America/New_York"));
    const out = await run({
      pull: async (s, e) => (await target.pullEvents("primary", s, e)).events,
      anchorStart: "2028-01-20",
      cycles: every15(Date.parse("2028-01-19T22:00:00Z") - farFromNow, Date.parse("2028-01-20T08:00:00Z") - farFromNow),
    });
    expect(out.absent).toBeGreaterThan(0);
    expect(out.written).toBeNull();
  });

  it("at the near edge: a floating CalDAV time the server reads in Tokyo, the device in Berlin", async () => {
    // 21 October 2026, 10:00 to 11:00 without a zone: 08:00 UTC for Plainva (Berlin summer time), 01:00 for the server.
    const ics = vevent("DTSTART:20261021T100000", "DTEND:20261021T110000");
    const server = caldav(ics, instantIn("Asia/Tokyo", "2026-10-21T10:00"), instantIn("Asia/Tokyo", "2026-10-21T11:00"));
    const target = new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, server, undefined, { onDiagnostic: () => {} });
    const { startTs: back } = pimWindowRange(0);
    const out = await run({
      pull: async (s, e) => (await target.pullEvents(CAL, s, e)).events,
      anchorStart: "2026-10-21 10:00",
      // The window's start passes from 21 October 00:00 to 12:00 UTC.
      cycles: every15(Date.parse("2026-10-21T00:00:00Z") - back, Date.parse("2026-10-21T12:00:00Z") - back),
    });
    expect(out.absent).toBeGreaterThan(0);
    expect(out.written).toBeNull();
  });
});
