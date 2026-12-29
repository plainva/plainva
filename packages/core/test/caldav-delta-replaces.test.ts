// A CalDAV delta replaces the rows of every resource it read anew (review 2026-12-28, F3).
//
// Before, `applyEventDelta` only upserted: a weekly series moved from Monday to
// Tuesday kept its Monday occurrences next to the new ones until the next full
// refresh. The oracle here runs the same two server states through the real
// worker, target and cache: a full pull of the old state then a delta, and the
// cache after the delta must be the cache of a full pull of the new state, row
// for row. (A full refresh after a full pull is no reference: it keeps a row of
// the old version that starts before the window and reaches into it, since it
// clears only rows that start in the window; the oracle compares with a fresh
// full pull of the new state instead.) The states come from the measurement corpus (aimed shapes, random
// series, an ordinary calendar) with aimed changes on top: a series moved, cut
// short, given an exception, moved out of the window, turned into a task, an event deleted, an
// object made unreadable (it keeps its rows either way, E1), new objects.
import { describe, expect, it } from "vitest";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.ts";
import { expandOne, inThreadExpander, type CalDavExpander } from "../src/pim/caldavExpansion.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { PIM_WINDOW_FUTURE_DAYS, PIM_WINDOW_PAST_DAYS, PimWorker } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { IPimTarget, PimEvent } from "../src/pim/types.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";
import { forms, NOW, ordinaryCalendar, randomObjects } from "../scripts/perf/caldavExpansionBench.ts";

const DAY = 86_400_000;
/**
 * The window of the last cycle of `cacheAfter`: the moment of the cycle before. A delta does not read an unchanged
 * object, so a full refresh even minutes later would differ by what time alone brought into the window.
 */
const LAST_AT = NOW;
const WINDOW_START = LAST_AT - PIM_WINDOW_PAST_DAYS * DAY;
const WINDOW_END = LAST_AT + PIM_WINDOW_FUTURE_DAYS * DAY;
/** `ms` as an iCalendar UTC time. */
const at = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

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

type State = Map<string, { etag: string; ics: string }>;
const CAL = "https://cloud.example.org/cal/";
const CREDS = { url: "https://cloud.example.org/", user: "u", pass: "p" };
const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** `20261021T080000Z` as a time. */
const stamp = (s: string) => Date.parse(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z`);

/** Whether a server's `time-range` filter lists the object: an instance overlaps the range (RFC 4791 9.9). One it cannot read is listed. */
function listed(href: string, ics: string, startTs: number, endTs: number): boolean {
  const result = expandOne({ ics, calendarId: CAL, href, rangeStartTs: startTs, rangeEndTs: endTs });
  if (!("rows" in result)) return true;
  return result.rows.some((ev) => ev.start.ts < endTs && ev.end.ts > startTs);
}

/**
 * A CalDAV server over a list of states (the last is now): calendar-query with its `time-range`,
 * sync-collection from `tok-<state>` (collection-wide, no filter), multiget.
 */
function server(states: State[]): FetchFn {
  const resp = (href: string, etag: string, ics?: string) =>
    `<d:response><d:href>${xml(href)}</d:href><d:propstat><d:prop><d:getetag>${xml(etag)}</d:getetag>${ics !== undefined ? `<c:calendar-data>${xml(ics)}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_url, init) => {
    const body = String(init?.body ?? "");
    const now = states[states.length - 1]!;
    let text: string;
    if (body.includes("sync-collection")) {
      const from = /<d:sync-token>tok-(\d+)<\/d:sync-token>/.exec(body);
      const token = `tok-${states.length - 1}`;
      if (!from) text = wrap("", token);
      else {
        const was = states[Number(from[1])]!;
        let inner = "";
        for (const [h, o] of now) if (was.get(h)?.etag !== o.etag) inner += resp(h, o.etag);
        for (const h of was.keys()) if (!now.has(h)) inner += `<d:response><d:href>${xml(h)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
        text = wrap(inner, token);
      }
    } else if (body.includes("calendar-multiget")) {
      const hrefs = [...body.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
      text = wrap(hrefs.filter((h) => now.has(h)).map((h) => resp(h, now.get(h)!.etag, now.get(h)!.ics)).join(""));
    } else {
      const range = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(body)!;
      const [startTs, endTs] = [stamp(range[1]!), stamp(range[2]!)];
      text = wrap([...now].filter(([h, o]) => listed(h, o.ics, startTs, endTs)).map(([h, o]) => resp(h, o.etag, o.ics)).join(""));
    }
    return new Response(text, { status: 207, headers: { "Content-Type": "application/xml" } });
  };
}

interface Run {
  /** Days before `NOW` of a first full pull of `s1`, so the cache holds rows from before today's window (two clocks). */
  earlierDays?: number;
  expander?: CalDavExpander;
  adapter?: NodeSqliteAdapter;
  /** Milliseconds after the cycle before that the second cycle runs: its window has moved by that much. */
  secondAfterMs?: number;
}

/**
 * The cache after a full pull of `s1` and then a second cycle over `s2` at the same moment: a delta, or (`full`) a
 * full refresh over the same cache. With `earlierDays`, a full pull of `s1` that many days earlier comes first, so the
 * window has moved since and the cache holds rows before it, as a device that has run for a while does.
 */
async function cacheAfter(s1: State, s2: State, second: "delta" | "full", run: Run = {}): Promise<{ rows: Array<Record<string, unknown>>; wrote: boolean }> {
  const adapter = run.adapter ?? new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: true });
  const states = [s1];
  const target = new CalDavPimTarget(CREDS, server(states), undefined, { onDiagnostic: () => {}, ...(run.expander ? { expander: run.expander } : {}) });
  const wrapper = {
    provider: "caldav",
    listCalendars: async () => [{ id: CAL, name: "Privat" }],
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    pullEvents: (...a: Parameters<CalDavPimTarget["pullEvents"]>) => target.pullEvents(...a),
    pullEventsDelta: (...a: Parameters<CalDavPimTarget["pullEventsDelta"]>) => target.pullEventsDelta(...a),
  } as unknown as IPimTarget;
  let now = NOW - (run.earlierDays ?? 0) * DAY;
  const seen = { wrote: false };
  const worker = new PimWorker({ cache, buildTarget: async () => wrapper, now: () => now, onCycle: (report) => (seen.wrote = report.wroteData) });
  await worker.triggerImmediate();
  if (run.earlierDays) {
    // The cursor is days old: this cycle is a full refresh over the moved window.
    now = NOW;
    await worker.triggerImmediate();
  }
  states.push(s2);
  const scopes = (await adapter.query<{ cursor: string | null }>(`SELECT cursor FROM pim_state WHERE scope LIKE 'events:%'`)).map((r) => r.cursor);
  expect(scopes.length === 1 && scopes[0], "the cycle before stored a cursor").toBeTruthy();
  if (second === "full") await adapter.execute(`UPDATE pim_state SET cursor = NULL WHERE scope LIKE 'events:%'`);
  seen.wrote = false;
  now = NOW + (run.secondAfterMs ?? 0);
  await worker.triggerImmediate();
  const errors = await adapter.query<{ last_error: string | null }>(`SELECT last_error FROM pim_state WHERE scope LIKE 'events:%'`);
  expect(errors.map((r) => r.last_error)).toEqual([null]);
  worker.stop();
  return { rows: await adapter.query<Record<string, unknown>>(`SELECT * FROM pim_events ORDER BY href, uid, start_ts`), wrote: seen.wrote };
}

const weekly = (uid: string, start: string, body: string[] = []) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", `DTSTART:${start}`, "DURATION:PT1H", "RRULE:FREQ=WEEKLY;COUNT=3", `SUMMARY:${uid}`, "END:VEVENT", ...body, "END:VCALENDAR", ""].join("\r\n");
const single = (uid: string, start: string) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", `DTSTART:${start}`, "DURATION:PT1H", `SUMMARY:${uid}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

/** A UID is unique in a collection (RFC 4791), and the cache keys a row on it: each object's UIDs get its address's key. */
const owned = (ics: string, key: string) => ics.replace(/^UID:(.*)$/gm, `UID:$1@${key}`);

/** Aimed changes, then a deterministic share of the corpus changed, deleted or replaced, and new objects. */
function states(seed: number): [State, State] {
  const corpus = [...forms(), ...randomObjects(seed, 40), ...ordinaryCalendar(60, seed)];
  const s1: State = new Map(corpus.map((o, i) => [`/cal/${seed}-${i}.ics`, { etag: `"a${i}"`, ics: owned(o.ics, `${seed}-${i}`) }]));
  s1.set("/cal/moved.ics", { etag: '"1"', ics: weekly("moved", "20270104T090000Z") });
  s1.set("/cal/cut.ics", { etag: '"1"', ics: weekly("cut", "20270104T090000Z").replace("COUNT=3", "COUNT=10") });
  s1.set("/cal/exception.ics", { etag: '"1"', ics: weekly("exception", "20270104T090000Z") });
  s1.set("/cal/away.ics", { etag: '"1"', ics: single("away", "20270110T090000Z") });
  s1.set("/cal/gone.ics", { etag: '"1"', ics: single("gone", "20270111T090000Z") });
  // Exactly at the window's edges: one that ends where it starts, one that starts where it ends (strict overlap).
  const edge = (uid: string, start: number, end: number, summary: string) =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", `DTSTART:${at(start)}`, `DTEND:${at(end)}`, `SUMMARY:${summary}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  s1.set("/cal/edge-end.ics", { etag: '"1"', ics: edge("edge-end", WINDOW_START - 3_600_000, WINDOW_START + 3_600_000, "one") });
  s1.set("/cal/edge-start.ics", { etag: '"1"', ics: edge("edge-start", WINDOW_END - 3_600_000, WINDOW_END + 3_600_000, "one") });
  s1.set("/cal/to-task.ics", { etag: '"1"', ics: single("to-task", "20270112T090000Z") });
  s1.set("/cal/unreadable.ics", { etag: '"1"', ics: weekly("unreadable", "20270104T090000Z") });
  const s2: State = new Map(s1);
  s2.set("/cal/moved.ics", { etag: '"2"', ics: weekly("moved", "20270105T090000Z") });
  s2.set("/cal/cut.ics", { etag: '"2"', ics: weekly("cut", "20270104T090000Z") });
  s2.set("/cal/exception.ics", {
    etag: '"2"',
    ics: weekly("exception", "20270104T090000Z", ["BEGIN:VEVENT", "UID:exception", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270111T090000Z", "DTSTART:20270112T140000Z", "DURATION:PT1H", "SUMMARY:moved one", "END:VEVENT"]),
  });
  s2.set("/cal/away.ics", { etag: '"2"', ics: single("away", "20300110T090000Z") });
  s2.delete("/cal/gone.ics");
  s2.set("/cal/edge-end.ics", { etag: '"2"', ics: edge("edge-end", WINDOW_START - 3_600_000, WINDOW_START, "two") });
  s2.set("/cal/edge-start.ics", { etag: '"2"', ics: edge("edge-start", WINDOW_END, WINDOW_END + 3_600_000, "two") });
  // Read, but with no event left in it: its rows go too.
  s2.set("/cal/to-task.ics", { etag: '"2"', ics: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VTODO", "UID:to-task", "DTSTAMP:20261201T000000Z", "SUMMARY:now a task", "END:VTODO", "END:VCALENDAR", ""].join("\r\n") });
  s2.set("/cal/unreadable.ics", { etag: '"2"', ics: "BEGIN:VCALENDAR\r\nnot ics" });
  let x = seed * 2_654_435_761;
  const next = () => ((x = (x * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
  const fresh = randomObjects(seed + 100, 40);
  let f = 0;
  for (const [href, o] of s1) {
    if (!href.startsWith(`/cal/${seed}-`)) continue;
    const r = next();
    if (r < 0.1) s2.delete(href);
    else if (r < 0.3) s2.set(href, { etag: `"b${f}"`, ics: owned(fresh[f++ % fresh.length]!.ics, href.slice(5, -4)) });
    else if (r < 0.35) s2.set(href, { etag: `"t${f++}"`, ics: o.ics }); // a new ETag, the same text
  }
  for (let i = 0; i < 8; i++) s2.set(`/cal/new-${i}.ics`, { etag: '"n"', ics: owned(fresh[(i * 5) % fresh.length]!.ics, `new-${i}`) });
  return [s1, s2];
}

const key = (r: Record<string, unknown>) => JSON.stringify(r);
/** Rows on one side only, a few of each, for a readable failure. */
function apart(a: Array<Record<string, unknown>>, b: Array<Record<string, unknown>>) {
  const inA = new Set(a.map(key));
  const inB = new Set(b.map(key));
  return { onlyFirst: a.filter((r) => !inB.has(key(r))).slice(0, 3), onlySecond: b.filter((r) => !inA.has(key(r))).slice(0, 3) };
}
const quiet = async <T,>(run: () => Promise<T>): Promise<T> => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return await run();
  } finally {
    console.warn = warn;
  }
};

describe("a CalDAV delta replaces what it read anew", () => {
  it("a weekly series moved from Monday to Tuesday has only its Tuesday occurrences after the delta", async () => {
    const s1: State = new Map([["/cal/w.ics", { etag: '"1"', ics: weekly("w", "20270104T090000Z") }]]);
    const s2: State = new Map([["/cal/w.ics", { etag: '"2"', ics: weekly("w", "20270105T090000Z") }]]);
    const { rows, wrote } = await cacheAfter(s1, s2, "delta");
    // The series master and its three occurrences, all on Tuesdays.
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => new Date(r.start_ts as number).getUTCDay() === 2)).toBe(true);
    expect(rows).toEqual((await cacheAfter(s1, s2, "full")).rows);
    expect(wrote).toBe(true);
  });

  it("an exception moved past the window's end stays, as a full refresh keeps it", async () => {
    const start = Date.UTC(2027, 0, 4, 9);
    const moved = start + 7 * DAY;
    const ics = (summary: string) =>
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
        "BEGIN:VEVENT", "UID:m", "DTSTAMP:20261201T000000Z", `DTSTART:${at(start)}`, "DURATION:PT1H", "RRULE:FREQ=WEEKLY;COUNT=3", `SUMMARY:${summary}`, "END:VEVENT",
        "BEGIN:VEVENT", "UID:m", "DTSTAMP:20261201T000000Z", `RECURRENCE-ID:${at(moved)}`, `DTSTART:${at(WINDOW_END + 10 * DAY)}`, "DURATION:PT1H", "SUMMARY:moved far", "END:VEVENT",
        "END:VCALENDAR", ""].join("\r\n");
    const s1: State = new Map([["/cal/m.ics", { etag: '"1"', ics: ics("one") }]]);
    const s2: State = new Map([["/cal/m.ics", { etag: '"2"', ics: ics("two") }]]);
    const { rows } = await cacheAfter(s1, s2, "delta");
    expect(rows.some((r) => (r.start_ts as number) >= WINDOW_END)).toBe(true);
    expect(rows).toEqual((await cacheAfter(s1, s2, "full")).rows);
  });

  // Three corpora: one with a single clock, two with a cache from an earlier window. Each takes tens of seconds
  // under a loaded run, hence the time limit.
  for (const [earlierDays, seed] of [[0, 3], [100, 1], [100, 2]] as const) {
    {
      it(`the oracle: a delta leaves the cache as a full refresh over the same cache does (seed ${seed}, ${earlierDays ? `cache from ${earlierDays} days before` : "one clock"})`, async () => {
        const [s1, s2] = states(seed);
        const { rows: delta } = await quiet(() => cacheAfter(s1, s2, "delta", { earlierDays }));
        const { rows: full } = await quiet(() => cacheAfter(s1, s2, "full", { earlierDays }));
        expect(full.length).toBeGreaterThan(100);
        // A full refresh after a full pull leaves the window as a fresh full pull of the new state does: what reached
        // into the window of an old version (moved, deleted, cut short, also before the window's start) is gone.
        const { rows: fresh } = await quiet(() => cacheAfter(s2, s2, "full"));
        const inWindow = (r: Record<string, unknown>) => {
          const [start, end] = [r.start_ts as number, r.end_ts as number | null];
          const master = r.recurrence !== null && r.series_master === null;
          return !master && r.href !== `${CAL}unreadable.ics` && start < WINDOW_END && (start >= WINDOW_START || (end !== null && end > WINDOW_START));
        };
        expect(apart(full.filter(inWindow), fresh.filter(inWindow))).toEqual({ onlyFirst: [], onlySecond: [] });
        if (earlierDays) expect(full.filter((r) => (r.start_ts as number) < WINDOW_START).length, "rows from before the window").toBeGreaterThan(50);
        // Two kinds of object a full refresh cannot speak for, so they are compared on their own below:
        // - one deleted on the server loses its rows before the window by the delta's 404 (`deletedHrefs`, as before
        //   this change), while a full refresh cannot tell it from absence;
        // - one whose new version has no instance in the window is not listed by the full refresh's `time-range`: the
        //   full refresh keeps what it had of the old one (its master, its rows before the window), the delta reads
        //   the new one. Both keep its rows before the window.
        const abs = (h: string) => `${CAL}${h.slice(5)}`;
        const deleted = new Set([...s1.keys()].filter((h) => !s2.has(h)).map(abs));
        const left = new Set([...s2].filter(([h, o]) => s1.get(h)?.etag !== o.etag && !listed(h, o.ics, WINDOW_START, WINDOW_END)).map(([h]) => abs(h)));
        const spoken = (r: Record<string, unknown>) => !deleted.has(r.href as string) && !left.has(r.href as string);
        expect(apart(delta.filter(spoken), full.filter(spoken))).toEqual({ onlyFirst: [], onlySecond: [] });
        expect(delta.filter(spoken)).toEqual(full.filter(spoken));
        expect(left.size + deleted.size).toBeGreaterThan(0);
        for (const href of left) {
          // A new object with no instance in the window has no old version.
          const oldEtag = s1.get(`/cal/${href.slice(CAL.length)}`)?.etag;
          const rows = delta.filter((r) => r.href === href);
          // Nothing of the old version is left in the window.
          expect(rows.filter((r) => r.etag === oldEtag && (r.start_ts as number) >= WINDOW_START && (r.start_ts as number) < WINDOW_END), href).toEqual([]);
          // What the full refresh kept of it before the window, the delta kept as well (H1).
          const before = (xs: Array<Record<string, unknown>>) => xs.filter((r) => r.href === href && !r.recurrence && (r.start_ts as number) < WINDOW_START).map(key);
          expect(before(delta), href).toEqual(before(full));
        }
        for (const href of deleted) expect(delta.filter((r) => r.href === href), href).toEqual([]);
        // The unreadable new version kept the rows of the old one (E1).
        const kept = delta.filter((r) => r.href === `${CAL}unreadable.ics`);
        expect(kept.length).toBeGreaterThan(0);
        expect(kept.every((r) => r.etag === '"1"')).toBe(true);
      }, 180_000);
    }
  }
});

describe("a delta keeps what lies before its window (review 2026-12-28, H1)", () => {
  // A weekly series that began 150 days before today, read 100 days ago and today: its first weeks lie before
  // today's window. Then it is edited on the server in four ways, and a single event before the window as well.
  const T0 = NOW - 150 * DAY + 9 * 3_600_000;
  const series = (uid: string, summary: string, extra: string[] = [], rule = "COUNT=60") =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", `DTSTART:${at(T0)}`, "DURATION:PT1H", `RRULE:FREQ=WEEKLY;${rule}`, `SUMMARY:${summary}`, ...extra, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const once = (uid: string, start: number, extra: string[] = []) =>
    ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20260101T000000Z", `DTSTART:${at(start)}`, `DTEND:${at(start + 3_600_000)}`, "SUMMARY:Workshop", ...extra, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
  const s1: State = new Map([
    ["/cal/title.ics", { etag: '"1"', ics: series("title", "Team") }],
    ["/cal/split.ics", { etag: '"1"', ics: series("split", "Jour fixe") }],
    ["/cal/exdate.ics", { etag: '"1"', ics: series("exdate", "Standup") }],
    ["/cal/past.ics", { etag: '"1"', ics: once("past", NOW - 80 * DAY) }],
  ]);
  const s2: State = new Map([
    ["/cal/title.ics", { etag: '"2"', ics: series("title", "Team (room 2)") }],
    ["/cal/split.ics", { etag: '"2"', ics: series("split", "Jour fixe", [], `UNTIL=${at(NOW + 7 * DAY)}`) }],
    ["/cal/split-new.ics", { etag: '"1"', ics: series("split-new", "Jour fixe").replace(`DTSTART:${at(T0)}`, `DTSTART:${at(T0 + 22 * 7 * DAY)}`) }],
    ["/cal/exdate.ics", { etag: '"2"', ics: series("exdate", "Standup", [`EXDATE:${at(T0 + 30 * 7 * DAY)}`]) }],
    ["/cal/past.ics", { etag: '"2"', ics: once("past", NOW - 80 * DAY, ["DESCRIPTION:minutes added"]) }],
  ]);

  it("an edited series or event keeps its rows before the window, as a full refresh keeps them", async () => {
    const { rows: delta } = await cacheAfter(s1, s2, "delta", { earlierDays: 100 });
    const { rows: full } = await cacheAfter(s1, s2, "full", { earlierDays: 100 });
    const past = (rows: Array<Record<string, unknown>>, href: string) => rows.filter((r) => r.href === `${CAL}${href}` && (r.start_ts as number) < WINDOW_START).length;
    for (const href of ["title.ics", "split.ics", "exdate.ics"]) expect(past(delta, href), href).toBeGreaterThanOrEqual(10);
    expect(past(delta, "past.ics")).toBe(1);
    expect(delta).toEqual(full);
  }, 60_000);
});

const event = (uid: string, href: string, start: number): PimEvent => ({ uid, calendarId: "c", title: uid, start: { ts: start }, end: { ts: start + 3_600_000 }, allDay: false, href });
async function emptyCache() {
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  for (const id of ["a1", "a2"]) await cache.upsertAccount({ id, provider: "caldav", label: id, config: {}, enabled: true });
  return { adapter, cache };
}
const window = { windowStartTs: WINDOW_START, windowEndTs: WINDOW_END };

describe("what a delta's replacing touches", () => {
  it("only the rows of its account and calendar, under that exact address", async () => {
    const { adapter, cache } = await emptyCache();
    const href = `${CAL}x%40y.ics`;
    await cache.applyEventDelta("a1", "c1", [event("one", href, NOW)], []);
    await cache.applyEventDelta("a1", "c2", [event("two", href, NOW)], []);
    await cache.applyEventDelta("a2", "c1", [event("three", href, NOW)], []);
    await cache.applyEventDelta("a1", "c1", [event("four", `${CAL}x@y.ics`, NOW)], []);
    await cache.applyEventDelta("a1", "c1", [], [], [], { hrefs: [href], ...window });
    const left = await adapter.query<{ uid: string }>(`SELECT uid FROM pim_events ORDER BY uid`);
    expect(left.map((r) => r.uid)).toEqual(["four", "three", "two"]);
  });

  for (const n of [1, 79, 80, 81, 250]) {
    it(`every address of a step, however many (${n}, some named twice)`, async () => {
      const { adapter, cache } = await emptyCache();
      const hrefs = Array.from({ length: n + 3 }, (_, i) => `${CAL}h${i}.ics`);
      await cache.applyEventDelta("a1", "c1", hrefs.flatMap((h, i) => [0, 1, 2].map((k) => event(`h${i}#${k}`, h, NOW + k * DAY))), []);
      const named = hrefs.slice(0, n);
      await cache.applyEventDelta("a1", "c1", named.map((h, i) => event(`h${i}#new`, h, NOW + 9 * DAY)), [], [], { hrefs: [...named, ...named.slice(0, 5)], ...window });
      const left = await adapter.query<{ uid: string }>(`SELECT uid FROM pim_events`);
      expect(left.filter((r) => !r.uid.endsWith("#new"))).toHaveLength(9);
      expect(left).toHaveLength(9 + n);
    });
  }

  it("an object the worker did not read in time or could not read keeps its rows; one read beside it is replaced", async () => {
    const s1: State = new Map(["o", "e", "ok"].map((u) => [`/cal/${u}.ics`, { etag: '"1"', ics: weekly(u, "20270104T090000Z") }]));
    const s2: State = new Map(["o", "e", "ok"].map((u) => [`/cal/${u}.ics`, { etag: '"2"', ics: weekly(u, "20270105T090000Z") }]));
    // The full pull before reads all three; the delta's expander leaves "o" overdue and "e" unreadable.
    let calls = 0;
    const expander: CalDavExpander = {
      async expand(jobs, signal) {
        const results = await inThreadExpander.expand(jobs, signal);
        if (calls++ === 0) return results;
        return results.map((r, i) => (jobs[i]!.href.endsWith("/o.ics") ? { overdue: true as const } : jobs[i]!.href.endsWith("/e.ics") ? { error: "boom" } : r));
      },
    };
    const first = await quiet(() => cacheAfter(s1, s2, "delta", { expander }));
    expect(calls).toBe(2);
    const days = (u: string) => first.rows.filter((r) => r.href === `${CAL}${u}.ics`).map((r) => new Date(r.start_ts as number).getUTCDay()).sort();
    expect(days("o")).toEqual([1, 1, 1, 1]);
    expect(days("e")).toEqual([1, 1, 1, 1]);
    expect(days("ok")).toEqual([2, 2, 2, 2]);
  });

  // What both a full refresh and a delta clear of an address: what the server's `time-range` lists for the window
  // (RFC 4791 9.9), the narrower rule for a master, nothing of another address.
  for (const path of ["delta", "full"] as const) {
    it(`exactly the rows in the window, as the server reads an instance (${path})`, async () => {
      const { adapter, cache } = await emptyCache();
      const named = `${CAL}named.ics`;
      const other = `${CAL}other.ics`;
      const H = 3_600_000;
      const shapes: Record<string, { start: number; end: number; master?: true; of?: string; allDay?: true }> = {
        before: { start: WINDOW_START - 2 * H, end: WINDOW_START - H },
        endsAtStart: { start: WINDOW_START - 2 * DAY, end: WINDOW_START, allDay: true },
        straddle: { start: WINDOW_START - H / 2, end: WINDOW_START + H / 2 },
        straddleDays: { start: WINDOW_START - 2 * DAY, end: WINDOW_START + DAY },
        noEndBefore: { start: WINDOW_START - H, end: WINDOW_START + H },
        noEndInside: { start: NOW, end: NOW + H },
        zeroAtStart: { start: WINDOW_START, end: WINDOW_START },
        start: { start: WINDOW_START, end: WINDOW_START + H },
        inside: { start: NOW, end: NOW + H },
        end: { start: WINDOW_END, end: WINDOW_END + H },
        after: { start: WINDOW_END + DAY, end: WINDOW_END + DAY + H },
        masterStraddle: { start: WINDOW_START - H, end: WINDOW_START + H, master: true },
        masterOccurrence: { start: WINDOW_START - 7 * DAY, end: WINDOW_START - 7 * DAY + H, of: "masterStraddle" },
        masterInside: { start: NOW, end: NOW + H, master: true },
      };
      const rows = (href: string) => {
        const tag = href.slice(CAL.length);
        return Object.entries(shapes).map(([k, x]): PimEvent => ({
          ...event(`${tag}#${k}`, href, x.start),
          end: { ts: x.end },
          ...(x.allDay ? { allDay: true } : {}),
          ...(x.master ? { recurrence: "RRULE:FREQ=WEEKLY" } : {}),
          ...(x.of ? { seriesMaster: `${tag}#${x.of}` } : {}),
        }));
      };
      await cache.applyEventDelta("a1", "c1", [...rows(named), ...rows(other)], []);
      await adapter.execute(`UPDATE pim_events SET end_ts = NULL WHERE uid LIKE '%#noEnd%'`);
      if (path === "delta") await cache.applyEventDelta("a1", "c1", [], [], [], { hrefs: [named], ...window });
      else await cache.replaceEventWindow("a1", "c1", WINDOW_START, WINDOW_END, [], [other]);
      const left = (await adapter.query<{ uid: string }>(`SELECT uid FROM pim_events`)).map((r) => r.uid).sort();
      const stays = ["before", "endsAtStart", "noEndBefore", "end", "after", "masterStraddle", "masterOccurrence"];
      expect(left).toEqual([...stays.map((k) => `named.ics#${k}`), ...Object.keys(shapes).map((k) => `other.ics#${k}`)].sort());
    });
  }

  it("a master before the window goes when no row of its own calendar points at it, also one the step itself wrote", async () => {
    const { adapter, cache } = await emptyCache();
    const href = `${CAL}s.ics`;
    const before = WINDOW_START - 100 * DAY;
    const master = (uid: string): PimEvent => ({ ...event(uid, href, before), recurrence: "RRULE:FREQ=WEEKLY" });
    const occurrence = (of: string, h: string, ts: number): PimEvent => ({ ...event(`${of}#${ts}`, h, ts), seriesMaster: of });
    await cache.applyEventDelta("a1", "c1", [master("kept"), occurrence("kept", href, before + 7 * DAY)], []);
    await cache.applyEventDelta("a1", "c1", [master("elsewhere")], []);
    // Only an occurrence in another calendar points at it: that does not keep it, as in a full refresh.
    await cache.applyEventDelta("a1", "c2", [occurrence("elsewhere", `${CAL}t.ics`, NOW)], []);
    // The step writes a master whose occurrences all fell away: the cleanup runs after its inserts and takes it too.
    await cache.applyEventDelta("a1", "c1", [master("written")], [], [], { hrefs: [href], ...window });
    const left = await adapter.query<{ cal_id: string; uid: string }>(`SELECT cal_id, uid FROM pim_events ORDER BY cal_id, uid`);
    expect(left.map((r) => `${r.cal_id}:${r.uid}`)).toEqual(["c1:kept", `c1:kept#${before + 7 * DAY}`, `c2:elsewhere#${NOW}`]);
  });

  it("a delta minutes after the full refresh keeps what lies between the two windows' starts", async () => {
    // Weekly from a week before the full refresh's window start plus five minutes: its second occurrence starts in
    // that window but before the delta's, 59 minutes later. A full refresh then keeps the old version of it.
    const series = (summary: string) =>
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:edge", "DTSTAMP:20260101T000000Z", `DTSTART:${at(WINDOW_START + 5 * 60_000 - 7 * DAY)}`, "DURATION:PT30M", "RRULE:FREQ=WEEKLY;COUNT=30", `SUMMARY:${summary}`, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    const s1: State = new Map([["/cal/edge.ics", { etag: '"1"', ics: series("A") }]]);
    const s2: State = new Map([["/cal/edge.ics", { etag: '"2"', ics: series("B") }]]);
    const run = { secondAfterMs: 59 * 60_000 };
    const { rows: delta } = await cacheAfter(s1, s2, "delta", run);
    const { rows: full } = await cacheAfter(s1, s2, "full", run);
    const strip = delta.filter((r) => r.start_ts === WINDOW_START + 5 * 60_000);
    expect(strip.map((r) => r.title)).toEqual(["A"]);
    expect(delta).toEqual(full);
  });

  it("a delta that only takes rows away is news: the views redraw", async () => {
    const s1: State = new Map([["/cal/t.ics", { etag: '"1"', ics: weekly("t", "20270104T090000Z") }]]);
    const s2: State = new Map([["/cal/t.ics", { etag: '"2"', ics: ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VTODO", "UID:t", "DTSTAMP:20261201T000000Z", "SUMMARY:now a task", "END:VTODO", "END:VCALENDAR", ""].join("\r\n") }]]);
    const { rows, wrote } = await cacheAfter(s1, s2, "delta");
    expect(rows).toEqual([]);
    expect(wrote).toBe(true);
  });
});
