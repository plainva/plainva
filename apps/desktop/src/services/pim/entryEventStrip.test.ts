import { afterEach, describe, expect, it } from "vitest";
import {
  CalDavPimTarget,
  PimCacheRepository,
  initializeSchema,
  pimWindowRange,
  PIM_WINDOW_PAST_DAYS,
  type FetchFn,
  type IDatabaseAdapter,
} from "@plainva/core";
import { entryEventWindow, instantText, readEntryEvents, runEntryEventSync } from "@plainva/ui";

/**
 * The entry-event reconcile over rows of the strip before the window (review 2026-12-30, F1). Since the expansion
 * begins `WALL_CLOCK_SPREAD_MS` before the window, a pull also writes occurrences that end in [W - spread, W), and
 * `runEntryEventSync` finds an anchor's row there by uid. Run end to end, as `PimWorker` runs a cycle: a real
 * `CalDavPimTarget` over a server with `sync-collection`, the real cache (`replaceEventWindow`, `applyEventDelta`),
 * then the reconcile over a note that anchors the event, with the window the shells pass.
 *
 * What may be written into the note is the time the server holds now, read in the device's zone, and nothing else;
 * for a floating time after the device changed its zone nothing at all (the wall clock is the same).
 */

const H = 3_600_000;
const DAY = 24 * H;
const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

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

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const stamp = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);
const utc = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const p2 = (n: number) => String(n).padStart(2, "0");
const ics = (...lines: string[]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:u", "DTSTAMP:20261201T000000Z", ...lines, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

/** One object; `listed` says whether the server's `time-range` names it; `sync-collection` reports version changes. */
interface Server {
  version: number;
  ics: string;
  listed: (s: number, e: number) => boolean;
  snapshots: number[];
}
function caldav(st: Server): FetchFn {
  const resp = (withData: boolean) =>
    `<d:response><d:href>/cal/u.ics</d:href><d:propstat><d:prop><d:getetag>"${st.version}"</d:getetag>${withData ? `<c:calendar-data>${xml(st.ics)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>tok-${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_url, init) => {
    const body = String(init?.body ?? "");
    let text: string;
    if (body.includes("sync-collection")) {
      st.snapshots.push(st.version);
      const from = /<d:sync-token>tok-(\d+)<\/d:sync-token>/.exec(body);
      const changed = from !== null && st.snapshots[Number(from[1])] !== st.version;
      text = wrap(changed ? resp(false) : "", String(st.snapshots.length - 1));
    } else if (body.includes("calendar-multiget")) {
      text = wrap(resp(true));
    } else {
      const range = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(body)!;
      text = wrap(st.listed(stamp(range[1]!), stamp(range[2]!)) ? resp(true) : "");
    }
    return new Response(text, { status: 207 });
  };
}

/** The anchor's start as the reconcile writes it, read in the device's zone now. */
const localStart = (ts: number) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
const localDate = (ts: number) => localStart(ts).slice(0, 10);

// The first cycle's window begins at W0, the second's at W1 = W0 + 3 days.
const W0 = Date.parse("2027-01-10T00:00:00Z");
const W1 = W0 + 3 * DAY;
const nowAt = (W: number) => W + PIM_WINDOW_PAST_DAYS * DAY;

interface Scenario {
  name: string;
  tz?: [string, string];
  v1: string;
  v2: string;
  /** Read in the first zone, before the first cycle. */
  anchorStart: () => string;
  /** The instant the anchor keeps (`at`), for an appointment with a fixed instant (anker-wanduhr-je-geraet). */
  anchorAt?: number;
  /** The server's time of version 2 as the note would carry it, read in the second zone. */
  serverStart: () => string;
  listed2: (s: number, e: number) => boolean;
  /** The second cycle's window start. */
  W: number;
  /** Per second step: does the note change? */
  writes: Record<Second, boolean>;
}
type Second = "delta" | "full" | "delta+full";

const timed = (s: number, e: number) => [`DTSTART:${utc(s)}`, `DTEND:${utc(e)}`];
const scenarios: Scenario[] = [
  {
    name: "a single event moved by the server from W0 + 5 days into the strip (ends W1 - 10h)",
    v1: ics(...timed(W0 + 5 * DAY, W0 + 5 * DAY + H), "SUMMARY:a"),
    v2: ics(...timed(W1 - 12 * H, W1 - 10 * H), "SUMMARY:b"),
    anchorStart: () => localStart(W0 + 5 * DAY),
    anchorAt: W0 + 5 * DAY,
    serverStart: () => localStart(W1 - 12 * H),
    listed2: () => false,
    W: W1,
    writes: { delta: true, full: false, "delta+full": true },
  },
  {
    name: "an all-day event moved by the server from W0 + 5 days to the day before W1",
    v1: ics(`DTSTART;VALUE=DATE:${localDate(W0 + 5 * DAY).replace(/-/g, "")}`, "SUMMARY:a"),
    v2: ics(`DTSTART;VALUE=DATE:${localDate(W1 - 20 * H).replace(/-/g, "")}`, "SUMMARY:b"),
    anchorStart: () => localDate(W0 + 5 * DAY),
    serverStart: () => localDate(W1 - 20 * H),
    listed2: () => false,
    W: W1,
    writes: { delta: true, full: false, "delta+full": true },
  },
  {
    name: "a single event at W1 - 12h, changed by the server to W1 - 9h (both in the strip at W1)",
    v1: ics(...timed(W1 - 12 * H, W1 - 11 * H), "SUMMARY:a"),
    v2: ics(...timed(W1 - 9 * H, W1 - 8 * H), "SUMMARY:b"),
    anchorStart: () => localStart(W1 - 12 * H),
    anchorAt: W1 - 12 * H,
    serverStart: () => localStart(W1 - 9 * H),
    listed2: () => false,
    W: W1,
    writes: { delta: true, full: false, "delta+full": true },
  },
  {
    name: "a single event moved by the server from W0 + 5 days to W1 - 40h (before the strip)",
    v1: ics(...timed(W0 + 5 * DAY, W0 + 5 * DAY + H), "SUMMARY:a"),
    v2: ics(...timed(W1 - 40 * H, W1 - 39 * H), "SUMMARY:b"),
    anchorStart: () => localStart(W0 + 5 * DAY),
    anchorAt: W0 + 5 * DAY,
    serverStart: () => localStart(W1 - 40 * H),
    listed2: () => false,
    W: W1,
    writes: { delta: false, full: false, "delta+full": false },
  },
  {
    // 12 January, 20:00 to 23:00 without a zone, anchored in Berlin; the device flies to Tokyo. At the second cycle
    // (W = 13 January 05:00 UTC) the Tokyo reading ends at 14:00 UTC, in the strip; the server still lists it.
    name: "a floating event in the strip, anchored in Berlin, the device flies to Tokyo",
    tz: ["Europe/Berlin", "Asia/Tokyo"],
    v1: ics("DTSTART:20270112T200000", "DTEND:20270112T230000", "SUMMARY:a"),
    v2: ics("DTSTART:20270112T200000", "DTEND:20270112T230000", "SUMMARY:b"),
    anchorStart: () => "2027-01-12 20:00",
    serverStart: () => "2027-01-12 20:00",
    listed2: () => true,
    W: Date.parse("2027-01-13T05:00:00Z"),
    writes: { delta: false, full: false, "delta+full": false },
  },
];

async function run(sc: Scenario, second: Second) {
  if (sc.tz) process.env.TZ = sc.tz[0];
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "acc-1", provider: "caldav", label: "x", config: {}, enabled: true });
  const st: Server = { version: 1, ics: sc.v1, listed: () => true, snapshots: [] };
  const target = new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, caldav(st), undefined, { onDiagnostic: () => {} });
  const CAL = "https://dav.example.org/cal/";
  let cursor: string | null = null;
  const full = async (now: number) => {
    const { startTs, endTs } = pimWindowRange(now);
    cursor = (await target.pullEventsDelta!(CAL, null, startTs, endTs)).nextCursor;
    const r = await target.pullEvents(CAL, startTs, endTs);
    await cache.replaceEventWindow("acc-1", "c1", startTs, endTs, r.events, r.keptHrefs ?? []);
  };
  const delta = async (now: number) => {
    const { startTs, endTs } = pimWindowRange(now);
    const r = await target.pullEventsDelta!(CAL, cursor, startTs, endTs);
    cursor = r.nextCursor;
    await cache.applyEventDelta("acc-1", "c1", r.events, r.deletedUids ?? [], r.deletedHrefs ?? [], { hrefs: r.replacedHrefs ?? [], windowStartTs: startTs, windowEndTs: endTs });
  };

  const anchorStart = sc.anchorStart();
  const note = `---\ndue: ${anchorStart.replace(" ", "T")}\nplainva:\n  events:\n    - uid: u\n      account: acc-1\n      calendar: c1\n      dateField: due\n      start: ${anchorStart}\n${sc.anchorAt === undefined ? "" : `      at: ${instantText(sc.anchorAt)}\n`}---\n\n# Entry\n`;
  const files = new Map<string, string>([["Entry.md", note]]);
  const vault = {
    readTextFile: async (p: string) => {
      const v = files.get(p);
      if (v === undefined) throw new Error("not found");
      return v;
    },
    writeTextFile: async (p: string, text: string) => void files.set(p, text),
  };
  /** Every text the note took, in order. */
  const texts: string[] = [];
  const reconcile = async (now: number) => {
    const namespace = JSON.stringify({ events: readEntryEvents(files.get("Entry.md")!) });
    const before = files.get("Entry.md");
    const r = await runEntryEventSync({
      adapter: vault as never,
      db: { query: async () => [{ path: "Entry.md", value: namespace }] },
      cache,
      window: entryEventWindow(new Date(now)),
    });
    expect(r.errors).toEqual([]);
    if (files.get("Entry.md") !== before) texts.push(files.get("Entry.md")!);
  };

  await full(nowAt(W0));
  await reconcile(nowAt(W0));
  expect(texts, "the first cycle reads the anchor's own time").toEqual([]);

  st.version = 2;
  st.ics = sc.v2;
  st.listed = sc.listed2;
  if (sc.tz) process.env.TZ = sc.tz[1];
  const now = nowAt(sc.W);
  if (second === "full") {
    await full(now);
    await reconcile(now);
  } else {
    await delta(now);
    await reconcile(now);
    if (second === "delta+full") {
      await full(now + H);
      await reconcile(now + H);
    }
  }
  return { texts, serverStart: sc.serverStart() };
}

describe("the entry-event reconcile over rows of the strip before the window (review 2026-12-30, F1)", () => {
  for (const sc of scenarios)
    for (const second of ["delta", "full", "delta+full"] as const)
      it(`${sc.name}, then a ${second}`, async () => {
        const { texts, serverStart } = await run(sc, second);
        // Whatever is written carries the server's time now, in the date column and on the anchor, and nothing else.
        for (const text of texts) {
          const anchors = readEntryEvents(text);
          expect(anchors.map((a) => a.start)).toEqual([serverStart]);
          expect(text).toContain(`due: ${serverStart.includes(" ") ? `${serverStart.replace(" ", "T")}` : serverStart}\n`);
        }
        expect(texts.length, texts.length > 0 ? "written once, then left alone" : "the note is not written").toBe(sc.writes[second] ? 1 : 0);
      });
});
