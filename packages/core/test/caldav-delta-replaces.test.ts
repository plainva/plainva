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
import { expandOne } from "../src/pim/caldavExpansion.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { IPimTarget } from "../src/pim/types.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";
import { forms, NOW, ordinaryCalendar, randomObjects } from "../scripts/perf/caldavExpansionBench.ts";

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

/** The cache after a full pull of `s1` and then a second cycle over `s2`: a delta, or (`full`) a full refresh. */
async function cacheAfter(s1: State, s2: State, second: "delta" | "full"): Promise<Array<Record<string, unknown>>> {
  const adapter = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: true });
  const states = [s1];
  const target = new CalDavPimTarget(CREDS, server(states), undefined, { onDiagnostic: () => {} });
  const wrapper = {
    provider: "caldav",
    listCalendars: async () => [{ id: CAL, name: "Privat" }],
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    pullEvents: (...a: Parameters<CalDavPimTarget["pullEvents"]>) => target.pullEvents(...a),
    pullEventsDelta: (...a: Parameters<CalDavPimTarget["pullEventsDelta"]>) => target.pullEventsDelta(...a),
  } as unknown as IPimTarget;
  const worker = new PimWorker({ cache, buildTarget: async () => wrapper, now: () => NOW });
  await worker.triggerImmediate();
  states.push(s2);
  const scopes = (await adapter.query<{ cursor: string | null }>(`SELECT cursor FROM pim_state WHERE scope LIKE 'events:%'`)).map((r) => r.cursor);
  expect(scopes.length === 1 && scopes[0], "the first cycle stored a cursor").toBeTruthy();
  if (second === "full") await adapter.execute(`UPDATE pim_state SET cursor = NULL WHERE scope LIKE 'events:%'`);
  await worker.triggerImmediate();
  const errors = await adapter.query<{ last_error: string | null }>(`SELECT last_error FROM pim_state WHERE scope LIKE 'events:%'`);
  expect(errors.map((r) => r.last_error)).toEqual([null]);
  worker.stop();
  return adapter.query<Record<string, unknown>>(`SELECT * FROM pim_events ORDER BY href, uid, start_ts`);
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

describe("a CalDAV delta replaces what it read anew", () => {
  it("a weekly series moved from Monday to Tuesday has only its Tuesday occurrences after the delta", async () => {
    const s1: State = new Map([["/cal/w.ics", { etag: '"1"', ics: weekly("w", "20270104T090000Z") }]]);
    const s2: State = new Map([["/cal/w.ics", { etag: '"2"', ics: weekly("w", "20270105T090000Z") }]]);
    const rows = await cacheAfter(s1, s2, "delta");
    // The series master and its three occurrences, all on Tuesdays.
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => new Date(r.start_ts as number).getUTCDay() === 2)).toBe(true);
    expect(rows).toEqual(await cacheAfter(s2, s2, "full"));
  });

  for (const seed of [1, 2, 3]) {
    it(`the oracle: the cache after a delta is the cache of a fresh full pull of the new state, row for row (seed ${seed})`, async () => {
      const [s1, s2] = states(seed);
      const warn = console.warn;
      console.warn = () => {};
      try {
        const delta = await cacheAfter(s1, s2, "delta");
        // What the server holds now, read fully into an empty cache. The one object whose new version cannot be read
        // keeps the rows of its old one after the delta (E1); the fresh cache never had any.
        const unreadable = `${CAL}unreadable.ics`;
        const fresh = await cacheAfter(s2, s2, "full");
        expect(fresh.length).toBeGreaterThan(100);
        const kept = delta.filter((r) => r.href === unreadable);
        expect(kept.length).toBeGreaterThan(0);
        expect(kept.every((r) => r.etag === '"1"')).toBe(true);
        const key = (r: Record<string, unknown>) => JSON.stringify(r);
        const readable = delta.filter((r) => r.href !== unreadable);
        const freshKeys = new Set(fresh.map(key));
        const deltaKeys = new Set(readable.map(key));
        expect({ onlyAfterDelta: readable.filter((r) => !freshKeys.has(key(r))).slice(0, 3), onlyFresh: fresh.filter((r) => !deltaKeys.has(key(r))).slice(0, 3) }).toEqual({ onlyAfterDelta: [], onlyFresh: [] });
        expect(readable).toEqual(fresh);
      } finally {
        console.warn = warn;
      }
    }, 60_000);
  }
});
