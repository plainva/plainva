// How often the worker asks about an event lookup that gets no answer, and what a provider's pause does to it (first
// review of anker-loeschurteil-ohne-beleg, H1, F1, F4, F6): counted over days at a two-minute timer, through the real
// targets at played servers, the real worker and a real cache (`node:sqlite`). The reconcile puts every question down
// again in every run, as `runEntryEventSync` does while an anchor has no row.
import { describe, expect, it, vi } from "vitest";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.ts";
import { GooglePimTarget } from "../src/pim/GooglePimTarget.ts";
import { GraphPimTarget } from "../src/pim/GraphPimTarget.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { LOOKUP_DAY_PAUSE_MS, LOOKUP_FIRST_PAUSE_MS, LOOKUP_WEEK_PAUSE_MS, PimWorker, lookupPauseMs } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { EventLookupResult, IPimTarget, PimAuthProvider, PimEvent } from "../src/pim/types.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";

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

const auth = (): PimAuthProvider => ({ getAccessToken: vi.fn(async () => "tok") });
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const NOW = Date.parse("2027-04-15T10:00:00Z");
const MIN = 60_000;
const DAY = 1440 * MIN;
const TICK = 2 * MIN;
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const DAV = "https://dav.example.org/";
const CAL = "https://dav.example.org/cal/";
const ms = (inner: string) => `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}</d:multistatus>`;
const davObject = (href: string, data: string) =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${xmlEsc(data)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const askedUid = (body: string) => /<c:text-match[^>]*>([^<]*)<\/c:text-match>/.exec(body)?.[1] ?? "";
const isUidQuery = (init?: RequestInit) => String(init?.body ?? "").includes('prop-filter name="UID"');

/** The pulls and listings stubbed: only lookups reach the played server. */
function onlyLookups(t: IPimTarget, calendars: string[]): IPimTarget {
  return Object.assign(t, {
    listCalendars: async () => calendars.map((id) => ({ id, name: id })),
    pullEvents: async () => ({ events: [] }),
    pullEventsDelta: undefined,
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
  });
}

async function harness(provider: "google" | "microsoft" | "caldav", build: () => IPimTarget) {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:") as never);
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider, label: "x", config: {}, enabled: true });
  let clock = NOW;
  const target = build();
  const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => clock });
  return { db, cache, worker, now: () => clock, tick: (n: number) => (clock += n) };
}

type Lage = "google-otherId" | "google-429" | "graph-429" | "caldav-unreadable" | "caldav-503";
const LAGEN: Lage[] = ["google-otherId", "google-429", "graph-429", "caldav-unreadable", "caldav-503"];

/** The review's five cases (Q3b): ten questions nobody answers, or a provider that throttles with `Retry-After: 3600`. */
function lage(mode: Lage) {
  const counter = { lookups: 0 };
  const fetchFn: FetchFn = async (_input, init) => {
    if (mode.startsWith("google") || mode.startsWith("graph")) {
      counter.lookups++;
      if (mode === "google-otherId") return json({ id: "different", status: "confirmed", summary: "x", start: { dateTime: "2029-01-01T09:00:00Z" }, end: { dateTime: "2029-01-01T10:00:00Z" } });
      return json({ error: { code: 429 } }, 429, { "Retry-After": "3600" });
    }
    if (!isUidQuery(init)) return new Response(ms(""), { status: 207 });
    counter.lookups++;
    if (mode === "caldav-503") return new Response("busy", { status: 503, headers: { "Retry-After": "3600" } });
    const uid = askedUid(String(init?.body ?? ""));
    // An object with the UID whose expansion brings no row (an unreadable start): neither found nor proof.
    return new Response(ms(davObject(`/cal/${uid}.ics`, `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:garbage\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`)), { status: 207 });
  };
  const provider = mode.startsWith("google") ? ("google" as const) : mode.startsWith("graph") ? ("microsoft" as const) : ("caldav" as const);
  const calId = provider === "caldav" ? CAL : "c1";
  const build = () =>
    onlyLookups(
      provider === "google" ? new GooglePimTarget(auth(), fetchFn) : provider === "microsoft" ? new GraphPimTarget(auth(), fetchFn) : new CalDavPimTarget({ url: DAV, user: "u", pass: "p" }, fetchFn, undefined, { onDiagnostic: () => {} } as never),
      [calId]
    );
  return { counter, provider, calId, build };
}

/** Runs `days` days of cycles every `tick`; the lookups per day. */
async function countDays(mode: Lage, days: number, tick = TICK) {
  const l = lage(mode);
  const h = await harness(l.provider, l.build);
  const uids = Array.from({ length: 10 }, (_, i) => `u${i}`);
  const perDay: number[] = [];
  let before = 0;
  const end = NOW + days * DAY;
  let dayEnd = NOW + DAY;
  while (h.now() < end) {
    for (const u of uids) await h.cache.missingEventVerdict("a1", l.calId, u, h.now());
    await h.worker.triggerImmediate();
    h.tick(tick);
    if (h.now() >= dayEnd) {
      perDay.push(l.counter.lookups - before);
      before = l.counter.lookups;
      dayEnd += DAY;
    }
  }
  const rows = await h.db.query<{ verdict: string | null; attempts: number }>(`SELECT verdict, attempts FROM pim_event_lookups`);
  return { perDay, rows };
}

describe("a question's pause (lookupPauseMs)", () => {
  it("ten minutes, doubling, at most a day; at most a week once unanswered for thirty days", () => {
    expect.hasAssertions();
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => lookupPauseMs(n, 0) / MIN)).toEqual([10, 20, 40, 80, 160, 320, 640, 1280, 1440]);
    expect(lookupPauseMs(40, 29 * DAY)).toBe(LOOKUP_DAY_PAUSE_MS);
    expect(lookupPauseMs(40, 30 * DAY)).toBe(LOOKUP_WEEK_PAUSE_MS);
    expect(lookupPauseMs(1000, 400 * DAY)).toBe(LOOKUP_WEEK_PAUSE_MS);
    expect(lookupPauseMs(0, 0)).toBe(LOOKUP_FIRST_PAUSE_MS);
  });
});

const unanswered = (m: Lage) => m === "google-otherId" || m === "caldav-unreadable";

describe("Q3b: ten questions over two days at a two-minute timer", () => {
  for (const mode of LAGEN) {
    it(`${mode}: ${unanswered(mode) ? "eight tries a question on the first day, then one" : "24 requests a day for the whole account under Retry-After: 3600"}`, async () => {
      expect.hasAssertions();
      const { perDay, rows } = await countDays(mode, 2);
      // main asks nothing here; the head before this fix asked 7 200 (unanswered) or 720 (throttled) a day.
      expect(perDay).toEqual(unanswered(mode) ? [80, 10] : [24, 24]);
      expect(rows.every((r) => r.verdict === null)).toBe(true);
    }, 120_000);
  }
});

describe("Q3b: the same over forty days (a ten-minute timer: every pause is a multiple of ten minutes)", () => {
  // Day 31 is the last daily try; the next waits a week (day 38).
  const unansweredDays = [80, ...Array<number>(30).fill(10), 0, 0, 0, 0, 0, 0, 10, 0, 0];
  for (const mode of LAGEN) {
    it(`${mode}: still asked, ${unanswered(mode) ? "once a day, once a week after thirty days" : "at most 24 a day"}; the questions stay`, async () => {
      expect.hasAssertions();
      const { perDay, rows } = await countDays(mode, 40, 10 * MIN);
      expect(perDay).toEqual(unanswered(mode) ? unansweredDays : Array<number>(40).fill(24));
      expect(rows.length).toBe(10);
      expect(rows.every((r) => r.verdict === null)).toBe(true);
    }, 300_000);
  }
});

/** A target whose lookups are played per uid (`answer`), with its calendars and their pulls. */
async function played(opts: { calendars: string[]; answer: (calId: string, uid: string) => EventLookupResult | Promise<EventLookupResult>; pullFails?: (calId: string) => boolean }) {
  const asked: string[] = [];
  const target: IPimTarget = {
    provider: "caldav",
    listCalendars: async () => opts.calendars.map((id) => ({ id, name: id })),
    pullEvents: async (calId: string) => {
      if (opts.pullFails?.(calId)) throw new Error(`caldav REPORT 500 for ${calId}`);
      return { events: [] };
    },
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    lookUpEvents: async (calId: string, uids: readonly string[]) => {
      const out: EventLookupResult = { found: [], gone: [] };
      for (const uid of uids) {
        asked.push(`${calId}/${uid}`);
        const one = await opts.answer(calId, uid);
        out.found.push(...one.found);
        out.gone.push(...one.gone);
      }
      return out;
    },
  } as unknown as IPimTarget;
  const h = await harness("caldav", () => target);
  return { ...h, asked };
}
const ev = (uid: string, calId: string, startIso: string): PimEvent => ({ uid, calendarId: calId, title: uid, start: { ts: Date.parse(startIso) }, end: { ts: Date.parse(startIso) + 3_600_000 }, allDay: false });
const throttled = (retryAfterMs: number | null) => Object.assign(new Error("429"), { status: 429, retryAfterMs });
const BOUNDS = { day: LOOKUP_DAY_PAUSE_MS, week: LOOKUP_WEEK_PAUSE_MS, keep: 30 * DAY };
const verdictOf = async (h: { db: IDatabaseAdapter }, calId: string, uid: string) =>
  (await h.db.queryOne<{ verdict: string | null; attempts: number; next_at: number | null }>(`SELECT verdict, attempts, next_at FROM pim_event_lookups WHERE cal_id = ? AND uid = ?`, [calId, uid])) ?? null;

describe("a provider's pause holds for the whole account", () => {
  it("Retry-After at one calendar: no question of any calendar goes out before it", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1", "cal2"], answer: (calId) => (calId === "cal1" ? Promise.reject(throttled(3_600_000)) : { found: [], gone: [] }) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.cache.missingEventVerdict("a1", "cal2", "q2", h.now() + 1);
    for (let i = 0; i < 30; i++) {
      await h.worker.triggerImmediate();
      h.tick(TICK);
    }
    expect(h.asked).toEqual(["cal1/q1"]);
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal1/q1", "cal1/q1"]);
    // A throttled answer is no failed try of the question.
    expect((await verdictOf(h, "cal1", "q1"))?.attempts).toBe(0);
  });

  it("a pause the worker sets itself without Retry-After: ten minutes, doubling, at most an hour", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => Promise.reject(throttled(null)) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    const at: number[] = [];
    for (let i = 0; i < 120; i++) {
      const n = h.asked.length;
      await h.worker.triggerImmediate();
      if (h.asked.length > n) at.push((h.now() - NOW) / MIN);
      h.tick(TICK);
    }
    expect(at).toEqual([0, 10, 30, 70, 130, 190]);
  });

  it("a 503 without Retry-After is a pause too: the other calendar waits", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1", "cal2"], answer: (calId) => (calId === "cal1" ? Promise.reject(Object.assign(new Error("503"), { status: 503, retryAfterMs: null })) : { found: [], gone: [] }) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.cache.missingEventVerdict("a1", "cal2", "q2", h.now() + 1);
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal1/q1"]);
    expect((await verdictOf(h, "cal1", "q1"))?.attempts).toBe(0);
  });

  it("a Retry-After longer than a day is held to a day", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => Promise.reject(throttled(30 * DAY)) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.worker.triggerImmediate();
    h.tick(DAY - TICK);
    await h.worker.triggerImmediate();
    expect(h.asked).toHaveLength(1);
    h.tick(TICK);
    await h.worker.triggerImmediate();
    expect(h.asked).toHaveLength(2);
  });

  it("the pause is kept with the questions: a new worker (a restart) waits it out too", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => Promise.reject(throttled(3_600_000)) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.worker.triggerImmediate();
    expect((await verdictOf(h, "cal1", "q1"))?.next_at).toBe(NOW + 3_600_000);
    expect((await h.cache.wantedLookups("a1", 10, NOW + 3_600_000 - 1, BOUNDS)).length).toBe(0);
    expect((await h.cache.wantedLookups("a1", 10, NOW + 3_600_000, BOUNDS)).length).toBe(1);
  });

  it("a calendar whose pull waits out its own pause is not asked about; the others are", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1", "cal2"], answer: () => ({ found: [], gone: [] }), pullFails: (calId) => calId === "cal1" });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.cache.missingEventVerdict("a1", "cal2", "q2", h.now());
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal2/q2"]);
  });
});

describe("each answer is stored as it comes (F4)", () => {
  it("a failure ends its calendar's questions for the cycle, the other calendars go on, and what was answered stays", async () => {
    expect.hasAssertions();
    const h = await played({
      calendars: ["cal1", "cal2"],
      answer: (calId, uid) => {
        if (uid === "q2") throw Object.assign(new Error("500"), { status: 500 });
        return { found: [], gone: [uid] };
      },
    });
    for (const [calId, uid, at] of [["cal1", "q1", 0], ["cal1", "q2", 1], ["cal1", "q3", 2], ["cal2", "q4", 3]] as const) await h.cache.missingEventVerdict("a1", calId, uid, NOW + at);
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal1/q1", "cal1/q2", "cal2/q4"]);
    expect((await verdictOf(h, "cal1", "q1"))?.verdict).toBe("gone");
    expect(await verdictOf(h, "cal1", "q2")).toMatchObject({ verdict: null, attempts: 1, next_at: NOW + LOOKUP_FIRST_PAUSE_MS });
    expect(await verdictOf(h, "cal1", "q3")).toMatchObject({ verdict: null, attempts: 0, next_at: null });
    expect((await verdictOf(h, "cal2", "q4"))?.verdict).toBe("gone");
    // The next cycle: q3 first; q2 waits its pause.
    h.tick(TICK);
    await h.worker.triggerImmediate();
    expect(h.asked.slice(3)).toEqual(["cal1/q3"]);
  });

  it("the reconcile asking again keeps a question's tries and pause", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => ({ found: [], gone: [] }) });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.worker.triggerImmediate();
    h.tick(TICK);
    expect(await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now())).toBe("asked");
    expect(await verdictOf(h, "cal1", "q1")).toMatchObject({ attempts: 1, next_at: NOW + LOOKUP_FIRST_PAUSE_MS });
  });

  it("a question no anchor needed for thirty days is dropped; one still needed stays", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => ({ found: [], gone: [] }) });
    await h.cache.missingEventVerdict("a1", "cal1", "kept", h.now());
    await h.cache.missingEventVerdict("a1", "cal1", "left", h.now());
    for (let day = 0; day < 31; day++) {
      await h.cache.missingEventVerdict("a1", "cal1", "kept", h.now());
      await h.worker.triggerImmediate();
      h.tick(DAY);
    }
    await h.worker.triggerImmediate();
    expect((await h.db.query<{ uid: string }>(`SELECT uid FROM pim_event_lookups`)).map((r) => r.uid)).toEqual(["kept"]);
  });
});

describe("questions that get an answer are not slowed", () => {
  for (const [n, cycles] of [[10, 1], [500, 50], [5000, 500]] as const) {
    it(`${n} questions are answered after ${cycles} cycles, at most ten a cycle`, async () => {
      expect.hasAssertions();
      const h = await played({ calendars: ["cal1"], answer: (calId, uid) => ({ found: [{ uid, events: [ev(uid, calId, "2029-01-01T09:00:00Z")] }], gone: [] }) });
      for (let i = 0; i < n; i++) await h.cache.missingEventVerdict("a1", "cal1", `q${i}`, h.now());
      let done = -1;
      for (let c = 0; c < cycles + 2 && done < 0; c++) {
        const before = h.asked.length;
        await h.worker.triggerImmediate();
        expect(h.asked.length - before).toBeLessThanOrEqual(10);
        h.tick(TICK);
        if ((await h.db.queryOne<{ n: number }>(`SELECT COUNT(*) AS n FROM pim_event_lookups`))?.n === 0) done = c + 1;
      }
      expect(done).toBe(cycles);
      expect(h.asked).toHaveLength(n);
    }, 120_000);
  }
});

describe("no answer without force is proof (F1: the review's cases)", () => {
  const googleOrGraph: Array<["google" | "microsoft", string, () => Response]> = [
    ["google", "g403", () => json({ error: { code: 403, errors: [{ reason: "forbidden" }] } }, 403)],
    ["google", "g403rate", () => json({ error: { code: 403, errors: [{ reason: "rateLimitExceeded" }] } }, 403)],
    ["google", "g500", () => json({ error: { code: 500 } }, 500)],
    ["microsoft", "g403", () => json({ error: { code: "ErrorAccessDenied" } }, 403)],
    ["microsoft", "g403rate", () => json({ error: { code: "ApplicationThrottled" } }, 403)],
    ["microsoft", "g500", () => json({ error: { code: "x" } }, 500)],
  ];
  for (const [provider, name, answer] of googleOrGraph) {
    it(`${provider} ${name}`, async () => {
      expect.hasAssertions();
      let requests = 0;
      const fetchFn: FetchFn = async () => {
        requests++;
        return answer();
      };
      const h = await harness(provider, () => onlyLookups(provider === "google" ? new GooglePimTarget(auth(), fetchFn, { sleep: async () => {} }) : new GraphPimTarget(auth(), fetchFn, { sleep: async () => {} }), ["c1"]));
      await h.cache.missingEventVerdict("a1", "c1", "e1", h.now());
      await h.worker.triggerImmediate();
      expect(requests).toBeGreaterThan(0);
      expect(await h.cache.missingEventVerdict("a1", "c1", "e1", h.now())).toBe("asked");
      expect((await verdictOf(h, "c1", "e1"))?.verdict).toBeNull();
    });
  }

  const caldav: Record<string, string> = {
    perObject403: ms(`<d:response><d:href>/cal/x.ics</d:href><d:propstat><d:prop><c:calendar-data/></d:prop><d:status>HTTP/1.1 403 Forbidden</d:status></d:propstat></d:response>`),
    perObject500: ms(`<d:response><d:href>/cal/x.ics</d:href><d:status>HTTP/1.1 500 Internal Server Error</d:status></d:response>`),
    perObject404: ms(`<d:response><d:href>/cal/x.ics</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`),
    unreadableIcs: ms(davObject("/cal/x.ics", "BEGIN:VCALENDAR\r\nGARBAGE")),
    unreadableIcsButUidLine: ms(davObject("/cal/x.ics", "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:U\r\nDTSTART:garbage\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n")),
    truncatedPrecondition: ms(`<d:response><d:href>/cal/</d:href><d:status>HTTP/1.1 507 Insufficient Storage</d:status><d:error><d:number-of-matches-within-limits/></d:error></d:response>`),
  };
  for (const [name, body] of Object.entries(caldav)) {
    it(`caldav ${name}`, async () => {
      expect.hasAssertions();
      let requests = 0;
      const fetchFn: FetchFn = async (_u, init) => {
        if (!isUidQuery(init)) return new Response(ms(""), { status: 207 });
        requests++;
        return new Response(body, { status: 207 });
      };
      const h = await harness("caldav", () => onlyLookups(new CalDavPimTarget({ url: DAV, user: "u", pass: "p" }, fetchFn, undefined, { onDiagnostic: () => {} } as never), [CAL]));
      await h.cache.missingEventVerdict("a1", CAL, "U", h.now());
      await h.worker.triggerImmediate();
      expect(requests).toBe(1);
      expect(await h.cache.missingEventVerdict("a1", CAL, "U", h.now())).toBe("asked");
      expect((await verdictOf(h, CAL, "U"))?.verdict).toBeNull();
    });
  }
});

describe("an account's questions leave and move with the account (F6)", () => {
  it("pruneOrphanedRows drops them, reassignAccountRows moves them", async () => {
    expect.hasAssertions();
    const h = await harness("caldav", () => ({}) as IPimTarget);
    await h.cache.upsertAccount({ id: "a2", provider: "caldav", label: "y", config: {}, enabled: true });
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.cache.missingEventVerdict("a2", "cal1", "q2", h.now());
    await h.cache.missingEventVerdict("gone-account", "cal1", "q3", h.now());
    await h.cache.pruneOrphanedRows();
    expect((await h.db.query<{ uid: string }>(`SELECT uid FROM pim_event_lookups ORDER BY uid`)).map((r) => r.uid)).toEqual(["q1", "q2"]);
    await h.cache.reassignAccountRows("a1", "a2");
    expect(await h.db.query(`SELECT account_id, uid FROM pim_event_lookups ORDER BY uid`)).toEqual([
      { account_id: "a2", uid: "q1" },
      { account_id: "a2", uid: "q2" },
    ]);
  });
});

describe("a clock that ran ahead (second review of anker-loeschurteil-ohne-beleg)", () => {
  const YEAR = 365 * DAY;
  const nextAt = async (h: { db: IDatabaseAdapter }, uid: string) =>
    (await h.db.queryOne<{ next_at: number | null }>(`SELECT next_at FROM pim_event_lookups WHERE uid = ?`, [uid]))?.next_at ?? null;

  it("a question unanswered while the clock was a year ahead is asked once the clock is right, then waits as usual", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => ({ found: [], gone: [] }) });
    const cycle = async () => {
      await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
      await h.worker.triggerImmediate();
    };
    h.tick(YEAR);
    await cycle();
    expect(h.asked).toHaveLength(1);
    expect(await nextAt(h, "q1")).toBe(NOW + YEAR + LOOKUP_FIRST_PAUSE_MS);
    h.tick(-YEAR);
    await cycle();
    expect(h.asked).toHaveLength(2);
    expect(await nextAt(h, "q1")).toBe(NOW + 2 * LOOKUP_FIRST_PAUSE_MS);
    for (let i = 0; i < 9; i++) {
      h.tick(TICK);
      await cycle();
    }
    expect(h.asked).toHaveLength(2);
    h.tick(TICK);
    await cycle();
    expect(h.asked).toHaveLength(3);
  });

  it("a provider's pause set while the clock was ahead does not hold the account once it is right, neither in memory nor in the cache", async () => {
    expect.hasAssertions();
    let throttle = true;
    const h = await played({ calendars: ["cal1"], answer: () => (throttle ? Promise.reject(throttled(3_600_000)) : { found: [], gone: [] }) });
    h.tick(YEAR);
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.worker.triggerImmediate();
    expect(await nextAt(h, "q1")).toBe(NOW + YEAR + 3_600_000);
    throttle = false;
    h.tick(-YEAR);
    await h.cache.missingEventVerdict("a1", "cal1", "q1", h.now());
    await h.worker.triggerImmediate();
    expect(h.asked).toHaveLength(2);
  });

  it("a pause counts as set by a clock ahead only beyond the longest a question waits: a day, a week once unanswered for thirty days", async () => {
    expect.hasAssertions();
    const h = await harness("caldav", () => ({}) as IPimTarget);
    await h.cache.missingEventVerdict("a1", "cal1", "young", NOW - DAY);
    await h.cache.missingEventVerdict("a1", "cal1", "old", NOW - 31 * DAY);
    const due = async () => (await h.cache.wantedLookups("a1", 10, NOW, BOUNDS)).map((w) => w.uid).sort();
    for (const [young, old, expected] of [
      [DAY, 7 * DAY, []],
      [DAY + 1, 7 * DAY, ["young"]],
      [2 * DAY, 7 * DAY + 1, ["old", "young"]],
      [-1, 5 * DAY, ["young"]],
    ] as const) {
      await h.db.execute(`UPDATE pim_event_lookups SET next_at = ? WHERE uid = 'young'`, [NOW + young]);
      await h.db.execute(`UPDATE pim_event_lookups SET next_at = ? WHERE uid = 'old'`, [NOW + old]);
      expect(await due(), `${young} ${old}`).toEqual(expected);
    }
  });

  it("an account's rest replaces a pause a clock ahead set, and keeps a longer one that is not", async () => {
    expect.hasAssertions();
    const h = await harness("caldav", () => ({}) as IPimTarget);
    await h.cache.missingEventVerdict("a1", "cal1", "ahead", NOW);
    await h.cache.missingEventVerdict("a1", "cal1", "longer", NOW);
    await h.db.execute(`UPDATE pim_event_lookups SET next_at = ? WHERE uid = 'ahead'`, [NOW + YEAR]);
    await h.db.execute(`UPDATE pim_event_lookups SET next_at = ? WHERE uid = 'longer'`, [NOW + 20 * 3_600_000]);
    await h.cache.restLookups("a1", NOW + 3_600_000, NOW, BOUNDS);
    expect(await nextAt(h, "ahead")).toBe(NOW + 3_600_000);
    expect(await nextAt(h, "longer")).toBe(NOW + 20 * 3_600_000);
  });

  it("a question last needed when the clock was ahead, and needed by no anchor since, is forgotten", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1"], answer: () => ({ found: [], gone: [] }) });
    await h.cache.missingEventVerdict("a1", "cal1", "stale", NOW + YEAR);
    await h.cache.missingEventVerdict("a1", "cal1", "kept", NOW + 29 * DAY);
    await h.worker.triggerImmediate();
    expect((await h.db.query<{ uid: string }>(`SELECT uid FROM pim_event_lookups ORDER BY uid`)).map((r) => r.uid)).toEqual(["kept"]);
    expect(h.asked).toEqual(["cal1/kept"]);
  });
});

describe("a question that may not be asked in this cycle takes no place (second review, H-Verhungern)", () => {
  for (const open of [10, 30, 1000]) {
    it(`cal1's pull fails for good with ${open} open questions: cal2's question goes out in the first cycle it is due, and none of cal1's`, async () => {
      expect.hasAssertions();
      const h = await played({ calendars: ["cal1", "cal2"], answer: (_calId, uid) => ({ found: [], gone: [uid] }), pullFails: (calId) => calId === "cal1" });
      for (let i = 0; i < open; i++) await h.cache.missingEventVerdict("a1", "cal1", `p${i}`, h.now());
      for (let c = 0; c < 5; c++) {
        await h.worker.triggerImmediate();
        h.tick(TICK);
      }
      expect(h.asked).toEqual([]);
      await h.cache.missingEventVerdict("a1", "cal2", "q", h.now());
      await h.worker.triggerImmediate();
      expect(h.asked).toEqual(["cal2/q"]);
      expect((await verdictOf(h, "cal2", "q"))?.verdict).toBe("gone");
    });
  }

  it("cal1's questions fail one by one: each cycle asks one of them, as before, and fills the other places from cal2, ten at most", async () => {
    expect.hasAssertions();
    const h = await played({
      calendars: ["cal1", "cal2"],
      answer: (calId, uid) => {
        if (calId === "cal1") throw Object.assign(new Error("500"), { status: 500 });
        return { found: [], gone: [uid] };
      },
    });
    for (let i = 0; i < 30; i++) await h.cache.missingEventVerdict("a1", "cal1", `p${String(i).padStart(2, "0")}`, NOW + i);
    for (let i = 0; i < 30; i++) await h.cache.missingEventVerdict("a1", "cal2", `q${String(i).padStart(2, "0")}`, NOW + 100 + i);
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal1/p00", ...Array.from({ length: 9 }, (_, i) => `cal2/q0${i}`)]);
    h.tick(TICK);
    await h.worker.triggerImmediate();
    expect(h.asked.slice(10)).toEqual(["cal1/p01", "cal2/q09", ...Array.from({ length: 8 }, (_, i) => `cal2/q1${i}`)]);
  });

  it("Google: a calendar whose pull fails for good with 1 000 open questions holds no other calendar's question back", async () => {
    expect.hasAssertions();
    const asked: string[] = [];
    const fetchFn: FetchFn = async (input) => {
      const url = String(input);
      const m = /calendars\/([^/]+)\/events\/([^/?]+)/.exec(url);
      if (m) asked.push(`${decodeURIComponent(m[1]!)}/${decodeURIComponent(m[2]!)}`);
      return json({ error: { code: 404 } }, 404);
    };
    const target = onlyLookups(new GooglePimTarget(auth(), fetchFn), ["c1", "c2"]);
    target.pullEvents = async (calId: string) => {
      if (calId === "c1") throw Object.assign(new Error("google 500"), { status: 500 });
      return { events: [] };
    };
    const h = await harness("google", () => target);
    for (let i = 0; i < 1000; i++) await h.cache.missingEventVerdict("a1", "c1", `p${i}`, h.now());
    await h.worker.triggerImmediate();
    h.tick(TICK);
    await h.cache.missingEventVerdict("a1", "c2", "q", h.now());
    await h.worker.triggerImmediate();
    expect(asked).toEqual(["c2/q"]);
  });

  it("a question of a calendar the account no longer lists is settled without a request and ends nothing: the others are asked in the same cycle", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal2"], answer: (_calId, uid) => ({ found: [], gone: [uid] }) });
    for (let i = 0; i < 3; i++) await h.cache.missingEventVerdict("a1", "old-cal", `z${i}`, NOW + i);
    await h.cache.missingEventVerdict("a1", "cal2", "q", NOW + 100);
    await h.worker.triggerImmediate();
    expect(h.asked).toEqual(["cal2/q"]);
    expect((await verdictOf(h, "old-cal", "z0"))?.verdict).toBe("gone");
  });

  it("a page that takes no place ends the questions of the cycle, whatever the query brings (the page guard)", async () => {
    expect.hasAssertions();
    const h = await played({ calendars: ["cal1", "cal2"], answer: (_calId, uid) => ({ found: [], gone: [uid] }), pullFails: (calId) => calId === "cal1" });
    // A query that leaves `skip` out: it brings only questions of cal1, whose pull fails, and so are never asked here.
    let calls = 0;
    const spy = vi.spyOn(PimCacheRepository.prototype, "wantedLookups").mockImplementation(async () => {
      calls++;
      if (calls > 50) return [];
      return Array.from({ length: 10 }, (_, k) => ({ calId: "cal1", uid: `s${k}`, attempts: 0, askedAt: NOW }));
    });
    try {
      await h.worker.triggerImmediate();
    } finally {
      spy.mockRestore();
    }
    expect(h.asked).toEqual([]);
    expect(calls).toBeLessThanOrEqual(2);
  });

  it("the places stay ten: a page of questions of a failing calendar is filled from the others up to ten asked, not beyond", async () => {
    expect.hasAssertions();
    const h = await played({
      calendars: ["cal1", "cal2", "cal3"],
      answer: (calId, uid) => {
        if (calId !== "cal3") throw Object.assign(new Error("500"), { status: 500 });
        return { found: [], gone: [uid] };
      },
    });
    for (const calId of ["cal1", "cal2"]) for (let i = 0; i < 20; i++) await h.cache.missingEventVerdict("a1", calId, `${calId}-${i}`, NOW + i);
    for (let i = 0; i < 40; i++) await h.cache.missingEventVerdict("a1", "cal3", `z${String(i).padStart(2, "0")}`, NOW + 1000 + i);
    await h.worker.triggerImmediate();
    expect(h.asked).toHaveLength(10);
    expect(h.asked.filter((a) => a.startsWith("cal1/") || a.startsWith("cal2/"))).toEqual(["cal1/cal1-0", "cal2/cal2-0"]);
  });
});
