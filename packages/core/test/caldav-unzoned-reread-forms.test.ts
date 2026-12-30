// The reread of rows stored without their zone (anker-nach-zonenwechsel), at the real CalDavPimTarget,
// PimCacheRepository (node:sqlite, real schema) and PimWorker against a played CalDAV server: the forms of the second
// review (2026-12-30), each with what the reread must do.
import { afterEach, describe, expect, it } from "vitest";
import { CalDavPimTarget, expandIcsEvents, hrefKey } from "../src/pim/CalDavPimTarget.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { within } from "./helpers/timeBudget.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { PimEvent } from "../src/pim/types.ts";


const { DatabaseSync } = (await import("node:sqlite")) as { DatabaseSync: new (path: string) => any };
/** An adapter with a real transaction (BEGIN/COMMIT/ROLLBACK) and a switch that makes matching statements fail. */
class TxAdapter implements IDatabaseAdapter {
  failOn: RegExp | null = null;
  statements: string[] = [];
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.statements.push(sql);
    if (this.failOn && this.failOn.test(sql)) throw new Error("injected failure");
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return ((this.db.prepare(sql).all(...(params as never[])) as T[])[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (a: IDatabaseAdapter) => Promise<T>): Promise<T> {
    this.db.exec("BEGIN");
    try {
      const r = await fn(this);
      this.db.exec("COMMIT");
      return r;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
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

const ORIGIN = "https://dav.example.org";
const BASE = `${ORIGIN}/`;
const CAL = `${ORIGIN}/cal/`;
const NOW = Date.parse("2027-04-15T10:00:00Z");
const DAY = 86_400_000;
const H = 3_600_000;
const WIN_START = NOW - 60 * DAY;
const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const vcal = (...vevents: string[][]) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//az2//EN", ...vevents.flatMap((v) => ["BEGIN:VEVENT", ...v, "END:VEVENT"]), "END:VCALENDAR", ""].join("\r\n");
const ev = (uid: string, ...lines: string[]) => vcal([`UID:${uid}`, "DTSTAMP:20261201T000000Z", ...lines, `SUMMARY:${uid}`]);

interface Obj {
  /** The path the server lists it under (as it writes it in a calendar-query). */
  path: string;
  ics: string;
  inWindow?: boolean;
}
interface Srv {
  objs: Obj[];
  /** What the multiget answers, per asked href (absolute or path as sent): a response element, or "" for none. */
  multiget?: (asked: string[], srv: Srv) => Response | string;
  /** Everything else: refuse (401), net, or a status for every request. */
  all?: "refused" | "net" | number;
  calls: { kind: string; hrefs?: string[] }[];
  syncChanged?: string[];
  /** A sync-collection named changes: the multiget that follows is the delta's, not the reread. */
  deltaPending?: boolean;
  rev: number;
}
const okResp = (href: string, o: Obj, etag = '"1"') =>
  `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${etag}</d:getetag><c:calendar-data>${xmlEsc(o.ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
const statusResp = (href: string, status: string) => `<d:response><d:href>${href}</d:href><d:status>HTTP/1.1 ${status}</d:status></d:response>`;
const wrap = (inner: string, token?: string) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>${token}</d:sync-token>` : ""}</d:multistatus>`;
const pathOf = (asked: string) => (asked.startsWith("http") ? new URL(asked).pathname : asked);
/** The default multiget: answers each asked object by the path it was asked for, 404 for what it does not hold. */
const defaultMultiget = (asked: string[], srv: Srv) =>
  asked.map((a) => {
    const o = srv.objs.find((x) => x.path === pathOf(a));
    return o ? okResp(o.path, o) : statusResp(pathOf(a), "404 Not Found");
  }).join("");

function serverFetch(srv: Srv) {
  return async (_url: unknown, init?: { body?: unknown }) => {
    const body = String(init?.body ?? "");
    if (srv.all === "net") {
      srv.calls.push({ kind: "net" });
      throw new TypeError("Failed to fetch");
    }
    if (srv.all === "refused") {
      srv.calls.push({ kind: "refused" });
      return new Response("", { status: 401 });
    }
    if (typeof srv.all === "number") {
      srv.calls.push({ kind: `status${srv.all}` });
      return new Response("", { status: srv.all });
    }
    if (body.includes("sync-collection")) {
      srv.calls.push({ kind: "sync" });
      const has = /<d:sync-token>([^<]+)<\/d:sync-token>/.exec(body);
      const changed = has ? srv.syncChanged ?? [] : [];
      srv.syncChanged = [];
      srv.deltaPending = changed.length > 0;
      const inner = changed.map((p) => `<d:response><d:href>${p}</d:href><d:propstat><d:prop><d:getetag>"2"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("");
      return new Response(wrap(inner, `tok${++srv.rev}`), { status: 207 });
    }
    if (body.includes("calendar-multiget")) {
      const hrefs = [...body.matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => m[1]!.replace(/&amp;/g, "&"));
      const isReread = !srv.deltaPending;
      srv.deltaPending = false;
      srv.calls.push({ kind: isReread ? "reread" : "multiget", hrefs });
      const answer = isReread && srv.multiget ? srv.multiget(hrefs, srv) : defaultMultiget(hrefs, srv);
      return typeof answer === "string" ? new Response(wrap(answer), { status: 207 }) : answer;
    }
    srv.calls.push({ kind: "query" });
    return new Response(wrap(srv.objs.filter((o) => o.inWindow).map((o) => okResp(o.path, o)).join("")), { status: 207 });
  };
}

async function setup(srv: Srv, user = "u") {
  const db = new TxAdapter(new DatabaseSync(":memory:"));
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "acc", provider: "caldav", label: "x", config: {}, enabled: true });
  const target = new CalDavPimTarget({ url: BASE, user, pass: "p" }, serverFetch(srv) as never, async () => {}, { onDiagnostic: () => {} });
  Object.assign(target, {
    listCalendars: async () => {
      if (srv.all) await target.pullEvents(CAL, 0, 1);
      return [{ id: CAL, name: "Cal" }];
    },
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
  });
  let now = NOW;
  const worker = new PimWorker({ cache, buildTarget: async () => target as never, now: () => now });
  return { db, cache, target, worker, setNow: (t: number) => (now = t) };
}

/** Rows as a cache of main holds them: read in `zone`, stored with wall_zone NULL, in [from, to). */
async function legacy(cache: PimCacheRepository, objs: Obj[], from = NOW - 400 * DAY, to = WIN_START, zone = "Europe/Berlin") {
  process.env.TZ = zone;
  const rows: PimEvent[] = [];
  for (const o of objs) rows.push(...expandIcsEvents(o.ics, CAL, `${ORIGIN}${o.path}`, '"1"', from, to).map((e) => ({ ...e, wallZone: null })));
  await cache.replaceEventWindow("acc", CAL, from, to, rows);
  return rows.length;
}
const rowsOf = (db: TxAdapter, where = "1=1") =>
  db.query<Record<string, unknown>>(`SELECT * FROM pim_events WHERE ${where} ORDER BY uid`);
const zonesOf = async (db: TxAdapter) => (await rowsOf(db)).map((r) => `${r.uid}=${r.wall_zone === null ? "NULL" : r.wall_zone}`);
const count = (srv: Srv, kind: string) => srv.calls.filter((c) => c.kind === kind).length;
const newSrv = (objs: Obj[], extra: Partial<Srv> = {}): Srv => ({ objs, calls: [], rev: 0, ...extra });

const nulls = async (db: TxAdapter) => (await db.query<{ n: number }>(`SELECT COUNT(*) AS n FROM pim_events WHERE wall_zone IS NULL`))[0]!.n;
const marks = async (db: TxAdapter) => (await db.query<{ uid: string }>(`SELECT uid FROM pim_events WHERE wall_zone LIKE '?%' ORDER BY uid`)).map((r) => r.uid);

describe("the reread at a played server", () => {
  it("an answer without some of the objects marks those, and asks for them again at the next two full refreshes", async () => {
    expect.hasAssertions();
    const objs = ["a", "b", "c"].map((u) => ({ path: `/cal/${u}.ics`, ics: ev(u, "DTSTART:20270120T200000", "DTEND:20270120T210000") }));
    const srv = newSrv(objs, { multiget: (asked, s) => defaultMultiget(asked.filter((a) => !a.endsWith("/c.ics")), s) });
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, objs);
    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate();
    expect(await zonesOf(db)).toEqual(["a=Asia/Tokyo", "b=Asia/Tokyo", "c=?2"]);
    // A delta cycle does not ask; the next full refresh does, and the server answers in full now.
    srv.multiget = undefined;
    setNow(NOW + 2 * 60_000);
    await worker.triggerImmediate();
    expect(count(srv, "reread")).toBe(1);
    setNow(NOW + 61 * 60_000);
    await worker.triggerImmediate();
    expect(count(srv, "reread")).toBe(2);
    expect(await zonesOf(db)).toEqual(["a=Asia/Tokyo", "b=Asia/Tokyo", "c=Asia/Tokyo"]);
  });

  it("a mark becomes final after two more full refreshes without an answer, and is asked no more", async () => {
    expect.hasAssertions();
    const o = { path: "/cal/c.ics", ics: ev("c", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
    const srv = newSrv([o], { multiget: () => "" });
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, [o]);
    process.env.TZ = "Asia/Tokyo";
    const seen: string[] = [];
    for (let hour = 0; hour < 6; hour++) {
      setNow(NOW + hour * 61 * 60_000);
      await worker.triggerImmediate();
      seen.push((await zonesOf(db))[0]!);
    }
    expect(seen).toEqual(["c=?2", "c=?1", "c=?", "c=?", "c=?", "c=?"]);
    expect(count(srv, "reread")).toBe(3);
  });

  it("matches the answer whatever spelling of the href the server uses (F8)", async () => {
    expect.hasAssertions();
    const variants: Record<string, { stored: string; answered: string }> = {
      same: { stored: "/cal/a%40b.ics", answered: "/cal/a%40b.ics" },
      absolute: { stored: "/cal/a%40b.ics", answered: `${ORIGIN}/cal/a%40b.ics` },
      decoded: { stored: "/cal/a%40b.ics", answered: "/cal/a@b.ics" },
      encodedMore: { stored: "/cal/a@b.ics", answered: "/cal/a%40b.ics" },
      escapeCase: { stored: "/cal/x%3Ay.ics", answered: "/cal/x%3ay.ics" },
      trailingSlash: { stored: "/cal/t.ics", answered: "/cal/t.ics/" },
      relative: { stored: "/cal/r.ics", answered: "cal/r.ics" },
      otherHost: { stored: "/cal/h.ics", answered: "https://dav2.example.org/cal/h.ics" },
      spaceRaw: { stored: "/cal/s%20p.ics", answered: "/cal/s p.ics" },
    };
    const zones: Record<string, unknown> = {};
    for (const [name, v] of Object.entries(variants)) {
      const o = { path: v.stored, ics: ev(name, "DTSTART:20270120T200000", "DTEND:20270120T210000") };
      const srv = newSrv([o], { multiget: (asked) => (asked.length ? okResp(v.answered, o) : "") });
      const { db, cache, worker } = await setup(srv);
      await legacy(cache, [o]);
      process.env.TZ = "Asia/Tokyo";
      await worker.triggerImmediate();
      zones[name] = (await rowsOf(db))[0]!.wall_zone;
      // It is asked for by its path, as the server listed it.
      expect(srv.calls.find((c) => c.kind === "reread")?.hrefs, name).toEqual([v.stored]);
    }
    expect(zones).toEqual(Object.fromEntries(Object.keys(variants).map((k) => [k, "Asia/Tokyo"])));
  });

  it("counts as gone only what the server answers 404 or 410 for (N3)", async () => {
    expect.hasAssertions();
    const statuses = ["403 Forbidden", "404 Not Found", "410 Gone", "500 Internal Server Error", "507 Insufficient Storage", "424 Failed Dependency"];
    const gone: Record<string, string[]> = {};
    for (const st of statuses) {
      for (const where of ["response", "propstat"]) {
        const o = { path: "/cal/e.ics", ics: ev("e", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
        const answer = where === "response" ? statusResp("/cal/e.ics", st) : `<d:response><d:href>/cal/e.ics</d:href><d:propstat><d:prop><d:getetag/><c:calendar-data/></d:prop><d:status>HTTP/1.1 ${st}</d:status></d:propstat></d:response>`;
        const srv = newSrv([o], { multiget: () => answer });
        const { target } = await setup(srv);
        const read = await target.readEventObjects!(CAL, [{ href: `${ORIGIN}/cal/e.ics`, rangeStartTs: 0, rangeEndTs: NOW }]);
        expect(read.found).toEqual([]);
        gone[`${st.split(" ")[0]}/${where}`] = read.gone;
      }
    }
    const e = [`${ORIGIN}/cal/e.ics`];
    expect(gone).toEqual({
      "403/response": [], "403/propstat": [], "404/response": e, "404/propstat": e, "410/response": e, "410/propstat": e,
      "500/response": [], "500/propstat": [], "507/response": [], "507/propstat": [], "424/response": [], "424/propstat": [],
    });
  });

  it("a request that fails as a whole changes nothing, and is not repeated every cycle (F6)", async () => {
    expect.hasAssertions();
    const answers: Record<string, () => Response | string> = {
      brokenXml: () => new Response("<d:multistatus xmlns:d='DAV:'><d:response><d:href>/cal/e.ics</d:href><d:propstat>", { status: 207 }),
      notXml: () => new Response("hello", { status: 207 }),
      status403: () => new Response("", { status: 403 }),
      status501: () => new Response("", { status: 501 }),
      status400: () => new Response("", { status: 400 }),
    };
    for (const [name, answer] of Object.entries(answers)) {
      const o = { path: "/cal/e.ics", ics: ev("e", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
      const srv = newSrv([o], { multiget: answer });
      const { db, cache, worker, setNow } = await setup(srv);
      await legacy(cache, [o]);
      const before = JSON.stringify(await rowsOf(db));
      process.env.TZ = "Asia/Tokyo";
      for (let i = 0; i < 30; i++) {
        setNow(NOW + i * 2 * 60_000);
        await worker.triggerImmediate();
      }
      expect(JSON.stringify(await rowsOf(db)), name).toBe(before);
      // An hour of cycles: three tries, then the pause (5 min, 10, 20 …).
      expect(count(srv, "reread"), name).toBeLessThanOrEqual(6);
      expect(count(srv, "reread"), name).toBeGreaterThanOrEqual(4);
      // Alone in its calendar, it is never left out: once the server answers again, after the pause, it is read.
      srv.multiget = undefined;
      setNow(NOW + 7 * H);
      await worker.triggerImmediate();
      expect(await zonesOf(db), name).toEqual(["e=Asia/Tokyo"]);
    }
  });

  it("waits as long as the server's Retry-After says, from the first failure", async () => {
    expect.hasAssertions();
    const o = { path: "/cal/e.ics", ics: ev("e", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
    const srv = newSrv([o], { multiget: () => new Response("", { status: 429, headers: { "Retry-After": "1800" } }) });
    const { cache, worker, setNow } = await setup(srv);
    await legacy(cache, [o]);
    const asked: number[] = [];
    for (let i = 0; i < 20; i++) {
      setNow(NOW + i * 2 * 60_000);
      const before = count(srv, "reread");
      await worker.triggerImmediate();
      if (count(srv, "reread") > before) asked.push(i * 2);
    }
    expect(asked).toEqual([0, 30]);
  });

  it("one object that fails every request it is in does not hold the others back (F6, poison)", async () => {
    expect.hasAssertions();
    const objs = Array.from({ length: 60 }, (_, i) => ({ path: `/cal/p${String(i).padStart(2, "0")}.ics`, ics: ev(`p${i}`, "DTSTART:20270120T200000", "DTEND:20270120T210000") }));
    const srv = newSrv(objs, { multiget: (asked, s) => (asked.some((a) => a.endsWith("/p03.ics")) ? new Response("boom", { status: 500 }) : defaultMultiget(asked, s)) });
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, objs);
    for (let i = 0; i < 48; i++) {
      setNow(NOW + i * 30 * 60_000);
      await worker.triggerImmediate();
    }
    expect(await nulls(db)).toBe(1);
    expect((await db.query<{ uid: string }>(`SELECT uid FROM pim_events WHERE wall_zone IS NULL`)).map((r) => r.uid)).toEqual(["p3"]);
    // Left out once found: it is asked about alone twice, never again.
    expect(srv.calls.filter((c) => c.kind === "reread" && c.hrefs!.length === 1 && c.hrefs![0]!.endsWith("/p03.ics"))).toHaveLength(2);
  });

  it("asks in groups of fifty (N2), and nothing for an empty list", async () => {
    expect.hasAssertions();
    const objs = Array.from({ length: 120 }, (_, i) => ({ path: `/cal/o${i}.ics`, ics: ev(`o${i}`, "DTSTART:20270120T200000", "DTEND:20270120T210000") }));
    const srv = newSrv(objs);
    const { target } = await setup(srv);
    expect(await target.readEventObjects!(CAL, [])).toEqual({ found: [], gone: [] });
    expect(srv.calls).toHaveLength(0);
    const big = await target.readEventObjects!(CAL, objs.map((o) => ({ href: `${ORIGIN}${o.path}`, rangeStartTs: 0, rangeEndTs: NOW })));
    expect(big.found).toHaveLength(120);
    expect(srv.calls.filter((c) => c.kind === "reread").map((c) => c.hrefs!.length)).toEqual([50, 50, 20]);
  });

  it("refused and offline accounts ask nothing; a calendar whose pull failed is not read again (N11)", async () => {
    expect.hasAssertions();
    for (const mode of ["refused", "net"] as const) {
      const o = { path: "/cal/e.ics", ics: ev("e", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
      const srv = newSrv([o], { all: mode });
      const { cache, worker, setNow } = await setup(srv);
      await legacy(cache, [o]);
      for (let i = 0; i < 5; i++) {
        setNow(NOW + i * 2 * 60_000);
        await worker.triggerImmediate().catch(() => {});
      }
      expect(count(srv, "reread"), mode).toBe(0);
    }
    const o = { path: "/cal/e.ics", ics: ev("e", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
    const srv = newSrv([o]);
    const inner = serverFetch(srv);
    const { cache, target, worker } = await setup(srv);
    // The calendar's own pull fails (the window's listing), the multiget would answer.
    Object.assign(target, { fetchFn: async (u: unknown, init?: { body?: unknown }) => (String(init?.body ?? "").includes("calendar-query") ? new Response("", { status: 500 }) : inner(u, init)) });
    await legacy(cache, [o]);
    await worker.triggerImmediate();
    expect(count(srv, "reread")).toBe(0);
  });
});

describe("replaceObjectRows", () => {
  it("is one step: a failing insert leaves every row as it was (N7)", async () => {
    expect.hasAssertions();
    const o = { path: "/cal/s.ics", ics: ev("s", "DTSTART:20270101T080000", "DTEND:20270101T090000", "RRULE:FREQ=DAILY;COUNT=5") };
    const srv = newSrv([o]);
    const { db, cache, worker } = await setup(srv);
    await legacy(cache, [o]);
    const before = JSON.stringify(await rowsOf(db));
    db.failOn = /INSERT OR REPLACE INTO pim_events/;
    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate().catch(() => {});
    db.failOn = null;
    expect(JSON.stringify(await rowsOf(db))).toBe(before);
  });

  it("touches only this object's rows without a zone, only those it brings back; a row with a zone stays (N9, N6)", async () => {
    expect.hasAssertions();
    const a = { path: "/cal/a.ics", ics: ev("a", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
    const b = { path: "/cal/b.ics", ics: ev("b", "DTSTART:20270120T203000", "DTEND:20270120T213000") };
    const srv = newSrv([a, b]);
    const { db, cache } = await setup(srv);
    await legacy(cache, [a, b]);
    await db.execute(`UPDATE pim_events SET wall_zone = 'Europe/Berlin' WHERE uid = 'b'`);
    await db.execute(
      `INSERT INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts, all_day, href, wall_zone) VALUES ('acc', ?, 'a-far', 'far', ?, ?, 0, ?, 'Europe/Berlin')`,
      [CAL, NOW - 300 * DAY, NOW - 300 * DAY + H, `${ORIGIN}/cal/a.ics`]
    );
    await db.execute(
      `INSERT INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts, all_day, href, wall_zone) VALUES ('acc', ?, 'a-old', 'old', ?, ?, 0, ?, NULL)`,
      [CAL, NOW - 70 * DAY, NOW - 70 * DAY + H, `${ORIGIN}/cal/a.ics`]
    );
    const span = await cache.unzonedEventObjects("acc", CAL, 50);
    expect(span.map((s) => s.href)).toEqual([`${ORIGIN}/cal/a.ics`]);
    process.env.TZ = "Asia/Tokyo";
    const { target } = await setup(srv);
    const read = await target.readEventObjects!(CAL, span.map((s) => ({ href: s.href, rangeStartTs: s.firstStartTs - 26 * H, rangeEndTs: s.lastStartTs + 26 * H + 1 })));
    for (const f of read.found) await cache.replaceObjectRows("acc", CAL, f.href, [...f.events, { ...f.events[0]!, uid: "a-new" }]);
    const rows = (await rowsOf(db)).map((r) => `${r.uid}:${r.wall_zone}:${new Date(Number(r.start_ts)).toISOString()}`);
    expect(rows).toEqual([
      "a:Asia/Tokyo:2027-01-20T11:00:00.000Z",
      `a-far:Europe/Berlin:${new Date(NOW - 300 * DAY).toISOString()}`,
      // Not brought back: kept, marked.
      `a-old:?2:${new Date(NOW - 70 * DAY).toISOString()}`,
      "b:Europe/Berlin:2027-01-20T19:30:00.000Z",
    ]);
    // markZoneUnknown alone leaves rows with a zone as they are.
    await cache.markZoneUnknown("acc", CAL, `${ORIGIN}/cal/a.ics`);
    expect(await zonesOf(db)).toEqual(["a=Asia/Tokyo", "a-far=Europe/Berlin", "a-old=?1", "b=Europe/Berlin"]);
  });

  it("a series with a moved occurrence keeps every row, whichever way it moved and whichever way the device went, and none ends marked (H3, 3c)", async () => {
    expect.hasAssertions();
    const cases: Record<string, { zone: string; rid: string; moved: string }> = {
      utcAcrossWindowEarlier: { zone: "utc", rid: "20270218T100000Z", moved: "20270212T100000Z" },
      utcBeforeEarlier2d: { zone: "utc", rid: "20270211T100000Z", moved: "20270209T100000Z" },
      utcBeforeLater4d: { zone: "utc", rid: "20270204T100000Z", moved: "20270208T100000Z" },
      utcFirstEarlier3d: { zone: "utc", rid: "20270107T100000Z", moved: "20270104T100000Z" },
      floatAcrossWindowEarlier: { zone: "float", rid: "20270218T100000", moved: "20270212T100000" },
      floatFirstEarlier3d: { zone: "float", rid: "20270107T100000", moved: "20270104T100000" },
      floatBeforeEarlier6d: { zone: "float", rid: "20270211T100000", moved: "20270205T100000" },
    };
    // The rows were stored in Berlin; the device then reads them again at home, or after a trip west, where floating
    // times lie later in UTC and the last occurrence needs the wall clocks' spread at the end of the span (third
    // review of anker-nach-zonenwechsel, mutant R22).
    for (const travel of ["Europe/Berlin", "America/Los_Angeles", "Pacific/Pago_Pago"])
    for (const [caseName, c] of Object.entries(cases)) {
      const name = `${caseName} in ${travel}`;
      const z = c.zone === "utc" ? "Z" : "";
      const ics = vcal(
        ["UID:s", "DTSTAMP:20261201T000000Z", `DTSTART:20270107T100000${z}`, `DTEND:20270107T110000${z}`, "RRULE:FREQ=WEEKLY;COUNT=10", "SUMMARY:s"],
        ["UID:s", "DTSTAMP:20261201T000000Z", `RECURRENCE-ID:${c.rid}`, `DTSTART:${c.moved}`, `DTEND:${c.moved.replace("T10", "T11")}`, "SUMMARY:s moved"]
      );
      const o = { path: "/cal/s.ics", ics, inWindow: true };
      const srv = newSrv([o]);
      const { db, cache, worker } = await setup(srv);
      await legacy(cache, [o], NOW - 400 * DAY, NOW + 400 * DAY);
      const before = (await rowsOf(db)).map((r) => String(r.uid));
      process.env.TZ = travel;
      await worker.triggerImmediate();
      const after = await rowsOf(db);
      expect(after.map((r) => String(r.uid)), name).toEqual(before);
      expect(after.filter((r) => r.wall_zone === null || String(r.wall_zone).startsWith("?")).map((r) => r.uid), name).toEqual([]);
    }
  });

  it("a moved occurrence in the window, within a day of the last row before it, keeps the row the full pull wrote (H3, 3g)", async () => {
    expect.hasAssertions();
    const cases: Record<string, { z: string; rid: string; moved: string }> = {
      utc: { z: "Z", rid: "20270225T090000Z", moved: "20270214T180000Z" },
      float: { z: "", rid: "20270225T090000", moved: "20270214T190000" },
    };
    for (const [name, c] of Object.entries(cases)) {
      const ics = vcal(
        ["UID:d", "DTSTAMP:20261201T000000Z", `DTSTART:20270201T090000${c.z}`, `DTEND:20270201T100000${c.z}`, "RRULE:FREQ=DAILY;COUNT=60", "SUMMARY:d"],
        ["UID:d", "DTSTAMP:20261201T000000Z", `RECURRENCE-ID:${c.rid}`, `DTSTART:${c.moved}`, `DTEND:${c.moved.replace(/T(\d\d)/, (_m, h) => "T" + String(Number(h) + 1).padStart(2, "0"))}`, "SUMMARY:d moved"]
      );
      const o = { path: "/cal/d.ics", ics, inWindow: true };
      const srv = newSrv([o]);
      const { db, cache, worker, setNow } = await setup(srv);
      await legacy(cache, [o], NOW - 400 * DAY, NOW + 400 * DAY);
      const movedUid = `d#${c.rid.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/, "$1-$2-$3T$4:$5:$6$7")}`;
      const total = (await rowsOf(db)).length;
      process.env.TZ = "Europe/Berlin";
      for (const hrs of [0, 0.05, 1.1, 24]) {
        setNow(NOW + hrs * H);
        await worker.triggerImmediate();
        const rows = await rowsOf(db);
        expect(rows.some((r) => r.uid === movedUid), `${name} at ${hrs} h`).toBe(true);
        expect(rows, `${name} at ${hrs} h`).toHaveLength(total);
      }
    }
  });

  it("a moved last occurrence before the window stays through two days of cycles and full pulls (H3, 3h)", async () => {
    expect.hasAssertions();
    const ics = vcal(
      ["UID:s", "DTSTAMP:20261201T000000Z", "DTSTART:20270107T100000Z", "DTEND:20270107T110000Z", "RRULE:FREQ=WEEKLY;COUNT=10", "SUMMARY:s"],
      ["UID:s", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270211T100000Z", "DTSTART:20270209T100000Z", "DTEND:20270209T110000Z", "SUMMARY:s moved"]
    );
    const ics2 = vcal(
      ["UID:f", "DTSTAMP:20261201T000000Z", "DTSTART:20270107T100000Z", "DTEND:20270107T110000Z", "RRULE:FREQ=WEEKLY;COUNT=4", "SUMMARY:f"],
      ["UID:f", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270128T100000Z", "DTSTART:20270126T100000Z", "DTEND:20270126T110000Z", "SUMMARY:f moved"]
    );
    const objs = [{ path: "/cal/s.ics", ics, inWindow: true }, { path: "/cal/f.ics", ics: ics2 }];
    const srv = newSrv(objs);
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, objs, NOW - 400 * DAY, NOW + 400 * DAY);
    const before = (await rowsOf(db)).map((r) => String(r.uid));
    process.env.TZ = "Europe/Berlin";
    for (const hrs of [0, 0.05, 1.1, 2.2, 6, 24, 48]) {
      setNow(NOW + hrs * H);
      await worker.triggerImmediate();
      expect((await rowsOf(db)).map((r) => String(r.uid)), `at ${hrs} h`).toEqual(before);
    }
    expect(await marks(db)).toEqual([]);
    expect(await nulls(db)).toBe(0);
  });

  it("an object moved to another calendar is marked; all-day rows are not asked for (N13)", async () => {
    expect.hasAssertions();
    const o = { path: "/cal/m.ics", ics: ev("m", "DTSTART:20270120T200000", "DTEND:20270120T210000") };
    const srv = newSrv([]);
    const { db, cache, worker } = await setup(srv);
    await legacy(cache, [o]);
    await worker.triggerImmediate();
    expect(await zonesOf(db)).toEqual(["m=?2"]);
    const ad = { path: "/cal/ad.ics", ics: ev("ad", "DTSTART;VALUE=DATE:20270120", "DTEND;VALUE=DATE:20270121") };
    const srv2 = newSrv([ad]);
    const s2 = await setup(srv2);
    await legacy(s2.cache, [ad]);
    process.env.TZ = "Asia/Tokyo";
    await s2.worker.triggerImmediate();
    expect(count(srv2, "reread")).toBe(0);
    expect(await zonesOf(s2.db)).toEqual(["ad=NULL"]);
  });

  it("every column of a reread row equals the row a full pull writes in the same zone", async () => {
    expect.hasAssertions();
    const lines = [
      "DTSTART:20270120T200000",
      "DTEND:20270120T210000",
      "LOCATION:Room 1",
      "DESCRIPTION:Agenda",
      "COLOR:red",
      "CATEGORIES:Team,Daily",
      "TRANSP:TRANSPARENT",
      "ORGANIZER:mailto:boss@example.org",
      "ATTENDEE;PARTSTAT=ACCEPTED;CN=Me:mailto:me@example.org",
      "ATTENDEE;PARTSTAT=TENTATIVE:mailto:other@example.org",
      "X-PLAINVA-BLOCK-OF:acc2|cal9|x1",
      "CONFERENCE;VALUE=URI;FEATURE=VIDEO:https://meet.example.org/abc",
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-PT15M",
      "END:VALARM",
    ];
    const o = { path: "/cal/f.ics", ics: ev("f", ...lines), inWindow: true };
    process.env.TZ = "Asia/Tokyo";
    const A = await setup(newSrv([o]), "me@example.org");
    await A.worker.triggerImmediate();
    const rowA = (await rowsOf(A.db))[0]!;
    const B = await setup(newSrv([{ ...o, inWindow: false }]), "me@example.org");
    await legacy(B.cache, [o], NOW - 400 * DAY, NOW + 400 * DAY, "Europe/Berlin");
    process.env.TZ = "Asia/Tokyo";
    await B.worker.triggerImmediate();
    const rowB = (await rowsOf(B.db))[0]!;
    expect(Object.keys(rowA).filter((k) => JSON.stringify(rowA[k]) !== JSON.stringify(rowB[k]))).toEqual([]);
  });

  it("an occurrence without a title of its own takes the series' title when read again (N14)", async () => {
    expect.hasAssertions();
    const ics = vcal(
      ["UID:t", "DTSTAMP:20261201T000000Z", "DTSTART:20270101T080000", "DTEND:20270101T090000", "RRULE:FREQ=DAILY;COUNT=3", "SUMMARY:Standup"],
      ["UID:t", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270102T080000", "DTSTART:20270102T100000", "DTEND:20270102T110000"]
    );
    const o = { path: "/cal/t.ics", ics };
    const srv = newSrv([o]);
    const { db, cache, worker } = await setup(srv);
    await legacy(cache, [o]);
    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate();
    const moved = (await rowsOf(db)).find((r) => r.uid === "t#2027-01-02T08:00:00")!;
    expect(moved).toMatchObject({ title: "Standup", wall_zone: "Asia/Tokyo" });
  });
});

describe("hrefKey", () => {
  it("cuts the slashes at the end in linear time, also of an href with very many slashes", () => {
    expect.hasAssertions();
    const many = "/".repeat(200_000);
    // Linear, this is a few milliseconds; the pattern it replaces took 13 s here, beyond the budget on any core.
    within(200, () => {
      expect(hrefKey(`/cal/${many}x.ics`, BASE)).toBe(`/cal/${many}x.ics`);
      expect(hrefKey(`/cal/x${many}`, BASE)).toBe("/cal/x");
      expect(hrefKey(many, BASE)).toBe("");
    });
    expect(hrefKey("https://other.example.org/cal/a%40b.ics/", BASE)).toBe("/cal/a@b.ics");
  });
});

describe("the span an object is read again over", () => {
  it("is its occurrences' and their RECURRENCE-IDs', not the master's DTSTART years back (N10)", async () => {
    expect.hasAssertions();
    const ics = vcal(
      ["UID:y", "DTSTAMP:20261201T000000Z", "DTSTART:20200106T100000Z", "DTEND:20200106T110000Z", "RRULE:FREQ=WEEKLY", "SUMMARY:y"],
      ["UID:y", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270208T100000Z", "DTSTART:20270201T100000Z", "DTEND:20270201T110000Z", "SUMMARY:y moved"]
    );
    const o = { path: "/cal/y.ics", ics };
    const { cache } = await setup(newSrv([o]));
    await legacy(cache, [o], Date.parse("2027-01-15T00:00:00Z"), WIN_START);
    const [span] = await cache.unzonedEventObjects("acc", CAL, 50);
    expect(new Date(span!.firstStartTs).toISOString()).toBe("2027-01-18T10:00:00.000Z");
    // The moved occurrence starts on 1 Feb; its RECURRENCE-ID (8 Feb) widens the span.
    expect(new Date(span!.lastStartTs).toISOString()).toBe("2027-02-08T10:00:00.000Z");
  });
});

describe("a later full pull or delta", () => {
  it("writes the zone over a mark in the window", async () => {
    expect.hasAssertions();
    const inW = { path: "/cal/w.ics", ics: ev("w", "DTSTART:20270420T200000", "DTEND:20270420T210000"), inWindow: true };
    const srv = newSrv([inW], { multiget: () => "" });
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, [inW], NOW - 400 * DAY, NOW + 400 * DAY);
    process.env.TZ = "Asia/Tokyo";
    await worker.triggerImmediate();
    await db.execute(`UPDATE pim_events SET wall_zone = '?' WHERE uid = 'w'`);
    srv.multiget = undefined;
    srv.syncChanged = ["/cal/w.ics"];
    setNow(NOW + 2 * 60_000);
    await worker.triggerImmediate();
    expect(await zonesOf(db)).toEqual(["w=Asia/Tokyo"]);
    await db.execute(`UPDATE pim_events SET wall_zone = '?' WHERE uid = 'w'`);
    setNow(NOW + 2 * H);
    await worker.triggerImmediate();
    expect(await zonesOf(db)).toEqual(["w=Asia/Tokyo"]);
  });

  it("does not ask for objects whose rows are back: five hundred objects in ten cycles, then none", async () => {
    expect.hasAssertions();
    const objs = Array.from({ length: 500 }, (_, i) => ({ path: `/cal/o${String(i).padStart(5, "0")}.ics`, ics: ev(`o${i}`, `DTSTART:202701${String(1 + (i % 28)).padStart(2, "0")}T200000`, `DTEND:202701${String(1 + (i % 28)).padStart(2, "0")}T210000`) }));
    const srv = newSrv(objs);
    const { db, cache, worker, setNow } = await setup(srv);
    await legacy(cache, objs);
    process.env.TZ = "Asia/Tokyo";
    for (let c = 0; c < 12; c++) {
      setNow(NOW + c * 2 * 60_000);
      await worker.triggerImmediate();
    }
    expect(count(srv, "reread")).toBe(10);
    expect(await nulls(db)).toBe(0);
  });
});
