// One cycle of the PIM worker over a CalDAV calendar that holds an object
// which once froze the app (`caldav-expansion-bound.test.ts`) beside an
// ordinary series: the cycle must end, the ordinary series reach the cache
// and the calendar's cursor be stored, so the next start does not pull (and
// freeze) again. A child process, so a search that never ends is ended by the
// test's limit. Prints what the cache holds afterwards.
import { initializeSchema } from "../../src/db/Schema.ts";
import type { IDatabaseAdapter, SqlStatements } from "../../src/db/IDatabaseAdapter.ts";
import { CalDavPimTarget } from "../../src/pim/CalDavPimTarget.ts";
import { PimCacheRepository } from "../../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../../src/pim/PimWorker.ts";
import type { IPimTarget } from "../../src/pim/types.ts";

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
    return ((await this.query<T>(sql, params))[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (tx: SqlStatements) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const BERLIN = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];
const BAD_ZONE = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "END:STANDARD",
  "END:VTIMEZONE",
];
const calendar = (uid: string, zone: string[], start: string, rule: string | null) =>
  [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone,
    "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", `DTSTART${start}`, "DURATION:PT30M", ...(rule ? [`RRULE:${rule}`] : []), "SUMMARY:x", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");

const STUCK: Record<string, string> = {
  // The search ical.js runs in its constructor.
  rule: calendar("stuck", [], ":20200101T090000Z", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;BYHOUR=8"),
  // A single event whose time zone's rule is impossible.
  zone: calendar("stuck", BAD_ZONE, ";TZID=Europe/Berlin:20261222T090000", null),
  // A very large interval with a TZID.
  interval: calendar("stuck", BERLIN, ";TZID=Europe/Berlin:20200101T090000", "FREQ=WEEKLY;INTERVAL=100000"),
};
const stuck = STUCK[process.argv[2] ?? ""];
if (!stuck) throw new Error(`no such form: ${process.argv[2]}`);
const fine = calendar("fine", BERLIN, ";TZID=Europe/Berlin:20261201T090000", "FREQ=DAILY;COUNT=30");

const CAL = "https://dav.example.com/cal/";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const response = (href: string, ics: string) =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${esc(ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const body = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${response("/cal/stuck.ics", stuck)}${response("/cal/fine.ics", fine)}</d:multistatus>`;
const fetchFn = async () => new Response(body, { status: 207, headers: { "Content-Type": "application/xml" } });
const lines: string[] = [];
const caldav = new CalDavPimTarget({ url: CAL, user: "u", pass: "p" }, fetchFn as never, async () => {}, { onDiagnostic: (l) => lines.push(l) });

const none = async () => {
  throw new Error("not under test");
};
// The real pull of the CalDAV target; the sync token stands in for the
// server's, so the worker stores a cursor once the full pull has ended.
const target: IPimTarget = {
  provider: "caldav",
  listCalendars: async () => [{ id: CAL, name: "Cal" }],
  pullEvents: (calId, start, end) => caldav.pullEvents(calId, start, end),
  pullEventsDelta: async () => ({ events: [], deletedUids: [], nextCursor: "token-1" }),
  listTaskLists: async () => [],
  pullTasks: async () => ({ tasks: [] }),
  createEvent: none,
  updateEvent: none,
  deleteEvent: none,
  createTask: none,
  updateTask: none,
  deleteTask: none,
};

const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
await initializeSchema(db);
const cache = new PimCacheRepository(db);
await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
const now = Date.parse("2026-12-21T12:00:00Z");
const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => now });
await worker.triggerImmediate();
const state = await cache.getScopeState("a1", `events:${CAL}`);
const rows = await cache.listEvents(now - 60 * 86_400_000, now + 400 * 86_400_000);
process.stdout.write(
  JSON.stringify({
    cursor: state?.cursor ?? null,
    lastError: state?.lastError ?? null,
    fine: rows.filter((r) => String(r.uid).startsWith("fine#")).length,
    stuck: rows.filter((r) => String(r.uid).startsWith("stuck")).length,
    lines,
  })
);
