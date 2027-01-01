import { afterEach, describe, expect, it } from "vitest";
import {
  CalDavPimTarget,
  GooglePimTarget,
  GraphPimTarget,
  PimCacheRepository,
  PimWorker,
  initializeSchema,
  type FetchFn,
  type IDatabaseAdapter,
  type IPimTarget,
} from "@plainva/core";
import { entryEventWindow, readEntryEvents, runEntryEventSync } from "@plainva/ui";

/**
 * An entry's link to its appointment goes only with a proof that the appointment is deleted
 * (anker-loeschurteil-ohne-beleg, 2026-12-30). The 36 cases of the finding at the real worker, the real targets over
 * a played server and the real reconcile: an appointment moved out of the window keeps its link and the entry gets
 * the new day; a deleted one loses its link at the first proof (a deletion the delta reports, or the provider's
 * answer about that one event), and the entry's date stays. Plus Google and Microsoft over played servers.
 */

const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const HOME = process.env.TZ;
afterEach(() => {
  process.env.TZ = HOME;
});

const { DatabaseSync } = (await import("node:sqlite")) as { DatabaseSync: new (path: string) => unknown };
class Db implements IDatabaseAdapter {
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
const p2 = (n: number) => String(n).padStart(2, "0");

type Kind = "floating" | "allday" | "utc";
interface Obj {
  kind: Kind;
  /** `YYYY-MM-DD` or `YYYY-MM-DD HH:MM` (UTC for "utc", the wall clock otherwise). */
  wall: string;
  v: number;
}
function icsOf(uid: string, o: Obj): string {
  const compact = o.wall.replace(/[-:]/g, "").replace(" ", "T");
  const day = o.wall.slice(0, 10);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10).replace(/-/g, "");
  const endWall = `${compact.slice(0, 9)}${p2(Number(o.wall.slice(11, 13)) + 1)}${compact.slice(11)}`;
  const lines =
    o.kind === "allday"
      ? [`DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next}`]
      : o.kind === "floating"
        ? [`DTSTART:${compact}00`, `DTEND:${endWall}00`]
        : [`DTSTART:${compact}00Z`, `DTEND:${endWall}00Z`];
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "DTSTAMP:20261201T000000Z", ...lines, "SUMMARY:a", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
}
/** The server reads floating and DATE values in UTC (sabre without a calendar zone). */
function serverSpan(o: Obj): [number, number] {
  const s = o.kind === "allday" ? Date.parse(`${o.wall.slice(0, 10)}T00:00:00Z`) : Date.parse(`${o.wall.replace(" ", "T")}:00Z`);
  return [s, s + (o.kind === "allday" ? DAY : H)];
}

interface Server {
  objects: Map<string, Obj>;
  snapshots: Map<string, number>[];
  /** Requests that ask about one event (a CalDAV query by UID, a read at an event's address). */
  lookups: number;
}

function caldav(st: Server): FetchFn {
  const href = (u: string) => `/cal/${u}.ics`;
  const resp = (u: string, o: Obj, data: boolean) =>
    `<d:response><d:href>${href(u)}</d:href><d:propstat><d:prop><d:getetag>"${o.v}"</d:getetag>${data ? `<c:calendar-data>${xml(icsOf(u, o))}</c:calendar-data>` : ""}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const wrap = (inner: string, token?: string) =>
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${inner}${token ? `<d:sync-token>tok-${token}</d:sync-token>` : ""}</d:multistatus>`;
  return async (_u, init) => {
    const body = String(init?.body ?? "");
    let text: string;
    if (body.includes("sync-collection")) {
      st.snapshots.push(new Map([...st.objects].map(([u, o]) => [u, o.v])));
      const m = /<d:sync-token>tok-(\d+)<\/d:sync-token>/.exec(body);
      let inner = "";
      if (m) {
        const was = st.snapshots[Number(m[1])]!;
        for (const [u, o] of st.objects) if (was.get(u) !== o.v) inner += resp(u, o, false);
        for (const u of was.keys()) if (!st.objects.has(u)) inner += `<d:response><d:href>${href(u)}</d:href><d:status>HTTP/1.1 404 Not Found</d:status></d:response>`;
      }
      text = wrap(inner, String(st.snapshots.length - 1));
    } else if (body.includes("calendar-multiget")) {
      const hs = [...body.matchAll(/<d:href>[^<]*\/cal\/([^<]+)\.ics<\/d:href>/g)].map((x) => x[1]!);
      text = wrap(hs.filter((u) => st.objects.has(u)).map((u) => resp(u, st.objects.get(u)!, true)).join(""));
    } else if (body.includes('prop-filter name="UID"')) {
      st.lookups++;
      const u = /<c:text-match[^>]*>([^<]*)<\/c:text-match>/.exec(body)![1]!;
      text = wrap(st.objects.has(u) ? resp(u, st.objects.get(u)!, true) : "");
    } else {
      const r = /<c:time-range start="([0-9TZ]+)" end="([0-9TZ]+)"/.exec(body)!;
      const [s, e] = [stamp(r[1]!), stamp(r[2]!)];
      text = wrap(
        [...st.objects]
          .filter(([, o]) => {
            const [a, b] = serverSpan(o);
            return a < e && b > s;
          })
          .map(([u, o]) => resp(u, o, true))
          .join("")
      );
    }
    return new Response(text, { status: 207 });
  };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const isoOf = (o: Obj) => (o.kind === "allday" ? null : `${o.wall.replace(" ", "T")}:00Z`);
function googleItem(u: string, o: Obj) {
  const day = o.wall.slice(0, 10);
  const next = new Date(Date.parse(`${day}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
  return {
    id: u,
    status: "confirmed",
    summary: "a",
    etag: `"${o.v}"`,
    start: o.kind === "allday" ? { date: day } : { dateTime: isoOf(o) },
    end: o.kind === "allday" ? { date: next } : { dateTime: new Date(Date.parse(isoOf(o)!) + H).toISOString() },
  };
}
function google(st: Server): FetchFn {
  return async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/events")) {
      const [s, e] = [Date.parse(url.searchParams.get("timeMin")!), Date.parse(url.searchParams.get("timeMax")!)];
      return json({
        items: [...st.objects].filter(([, o]) => {
          const [a, b] = serverSpan(o);
          return a < e && b > s;
        }).map(([u, o]) => googleItem(u, o)),
      });
    }
    st.lookups++;
    const u = decodeURIComponent(url.pathname.split("/").pop()!);
    return st.objects.has(u) ? json(googleItem(u, st.objects.get(u)!)) : json({ error: { code: 410 } }, 410);
  };
}
function graphItem(u: string, o: Obj) {
  const start = o.kind === "allday" ? `${o.wall.slice(0, 10)}T00:00:00.0000000` : `${o.wall.replace(" ", "T")}:00.0000000`;
  const end = new Date(Date.parse(`${start.slice(0, 19)}Z`) + (o.kind === "allday" ? DAY : H)).toISOString().slice(0, 19) + ".0000000";
  return { id: u, subject: "a", isAllDay: o.kind === "allday", start: { dateTime: start, timeZone: "UTC" }, end: { dateTime: end, timeZone: "UTC" }, "@odata.etag": `W/"${o.v}"` };
}
/** Graph: calendarView, calendarView/delta (a deltaLink per snapshot; `@removed` for what left the view or went), events by id. */
function graph(st: Server): FetchFn {
  const views: Array<{ s: number; e: number; seen: Map<string, number> }> = [];
  const inView = (o: Obj, s: number, e: number) => {
    const [a, b] = serverSpan(o);
    return a < e && b > s;
  };
  return async (input) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/calendarView") || url.pathname.endsWith("/calendarView/delta") || url.pathname.endsWith("/deltalink")) {
      let value: unknown[];
      let s: number;
      let e: number;
      if (url.pathname.endsWith("/deltalink")) {
        const was = views[Number(url.searchParams.get("n"))]!;
        ({ s, e } = was);
        value = [];
        for (const [u, o] of st.objects) if (inView(o, s, e) && was.seen.get(u) !== o.v) value.push(graphItem(u, o));
        for (const u of was.seen.keys()) if (!st.objects.has(u) || !inView(st.objects.get(u)!, s, e)) value.push({ id: u, "@removed": { reason: "deleted" } });
      } else {
        s = Date.parse(url.searchParams.get("startDateTime")!);
        e = Date.parse(url.searchParams.get("endDateTime")!);
        value = [...st.objects].filter(([, o]) => inView(o, s, e)).map(([u, o]) => graphItem(u, o));
      }
      views.push({ s, e, seen: new Map([...st.objects].filter(([, o]) => inView(o, s, e)).map(([u, o]) => [u, o.v])) });
      return json({ value, "@odata.deltaLink": `https://graph.microsoft.com/v1.0/deltalink?n=${views.length - 1}` });
    }
    const u = decodeURIComponent(url.pathname.split("/").pop()!);
    // The blocker linkage a delta step reads (`$select=id`) is no question about the event.
    if (!url.search.includes("select=id")) st.lookups++;
    return st.objects.has(u) ? json(graphItem(u, st.objects.get(u)!)) : json({ error: { code: "ErrorItemNotFound" } }, 404);
  };
}

const CAL = "https://dav.example.org/cal/";
async function stack(provider: "caldav" | "google" | "microsoft", st: Server, uid: string, anchor: string) {
  const db = new Db(new DatabaseSync(":memory:") as never);
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "acc", provider, label: "x", config: {}, enabled: true });
  const auth = { getAccessToken: async () => "tok" };
  const calId = provider === "caldav" ? CAL : "c1";
  const target: IPimTarget =
    provider === "caldav"
      ? new CalDavPimTarget({ url: "https://dav.example.org/", user: "u", pass: "p" }, caldav(st), undefined, { onDiagnostic: () => {} })
      : provider === "google"
        ? new GooglePimTarget(auth, google(st))
        : new GraphPimTarget(auth, graph(st));
  Object.assign(target, { listCalendars: async () => [{ id: calId, name: "Cal" }], listTaskLists: async () => [], pullTasks: async () => ({ tasks: [] }) });
  let now = Date.parse("2027-03-01T10:00:00Z");
  const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => now });
  const note = {
    text: `---\ndue: ${anchor.replace(" ", "T")}\nplainva:\n  events:\n    - uid: ${uid}\n      account: acc\n      calendar: ${calId}\n      dateField: due\n      start: ${anchor}\n---\nBody\n`,
  };
  const vault = { readTextFile: async () => note.text, writeTextFile: async (_p: string, t: string) => void (note.text = t) };
  return {
    note,
    /** One cycle as the shells run it: the worker, then the reconcile. */
    async cycle(after: number) {
      now += after;
      await worker.triggerImmediate();
      await runEntryEventSync({
        adapter: vault as never,
        db: { query: async () => [{ path: "n.md", value: JSON.stringify({ events: readEntryEvents(note.text) }) }] },
        cache,
        window: entryEventWindow(new Date(now)),
        zone: "Europe/Berlin",
        now: () => now,
      });
      const ev = readEntryEvents(note.text);
      return { anchor: ev.length ? ev[0]!.start : null, due: /^due: (.*)$/m.exec(note.text)?.[1] };
    },
  };
}

/** The wall clock an appointment shows in Berlin, as the anchor writes it. */
function berlinWall(o: Obj): string {
  if (o.kind !== "utc") return o.wall;
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Berlin", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
      .formatToParts(new Date(Date.parse(isoOf(o)!)))
      .map((x) => [x.type, x.value])
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

type Change = "past" | "future" | "delete";
// The cycles after the change: a gap of an hour makes the worker refresh fully, two minutes keeps it on the delta.
const PATHS: Array<[string, number[]]> = [
  ["full only", [61 * MIN, 61 * MIN]],
  ["full", [2 * MIN, 61 * MIN]],
  ["delta", [2 * MIN, 2 * MIN, 2 * MIN]],
  ["delta then full", [2 * MIN, 2 * MIN, 61 * MIN, 2 * MIN]],
];
/** Cycles that follow every path: the question about a missing row is asked in the cycle after it went. */
const SETTLE = [2 * MIN, 2 * MIN, 61 * MIN, 2 * MIN];

function caseOf(provider: "caldav" | "google" | "microsoft", kind: Kind, change: Change, steps: number[]) {
  return async () => {
    expect.hasAssertions();
    process.env.TZ = "Europe/Berlin";
    const start: Obj = { kind, wall: kind === "allday" ? "2027-03-10" : "2027-03-10 20:00", v: 1 };
    const st: Server = { objects: new Map([["e1", start]]), snapshots: [], lookups: 0 };
    const s = await stack(provider, st, "e1", berlinWall(start));
    const first = await s.cycle(0);
    expect(first.anchor).toBe(berlinWall(start));
    const moved: Obj = { kind, wall: change === "past" ? (kind === "allday" ? "2026-11-02" : "2026-11-02 20:00") : kind === "allday" ? "2028-06-01" : "2028-06-01 20:00", v: 2 };
    if (change === "delete") st.objects.delete("e1");
    else st.objects.set("e1", moved);
    const seen: Array<{ anchor: string | null; due?: string }> = [];
    for (const gap of [...steps, ...SETTLE]) seen.push(await s.cycle(gap));
    const last = seen[seen.length - 1]!;
    const startDue = berlinWall(start).replace(" ", "T");
    if (change === "delete") {
      // Gone at the first proof, and the entry's date stays: a deleted appointment is not a reason to forget it.
      expect(last).toEqual({ anchor: null, due: startDue });
      expect(seen.every((c) => c.due === startDue)).toBe(true);
    } else {
      // Moved out of the window: the link stays, and the entry gets the day the provider has (never another).
      const there = berlinWall(moved);
      expect(last).toEqual({ anchor: there, due: there.replace(" ", "T") });
      expect(seen.every((c) => c.anchor !== null), "the link never went").toBe(true);
      expect(seen.every((c) => c.anchor === berlinWall(start) || c.anchor === there)).toBe(true);
      // Asked about once, then written into the cache outside the window: no more questions.
      expect(st.lookups).toBe(1);
      for (let i = 0; i < 20; i++) await s.cycle(i % 5 === 4 ? 61 * MIN : 2 * MIN);
      expect(st.lookups, "an appointment that stays outside the window costs one question").toBe(1);
    }
  };
}

describe("an entry loses its link only with a proof that the appointment is deleted (anker-loeschurteil-ohne-beleg)", () => {
  for (const kind of ["allday", "utc", "floating"] as Kind[])
    for (const change of ["past", "future", "delete"] as Change[])
      for (const [name, steps] of PATHS) it(`CalDAV ${kind} ${change} [${name}]`, caseOf("caldav", kind, change, steps));

  for (const provider of ["google", "microsoft"] as const)
    for (const kind of ["allday", "utc"] as Kind[])
      for (const change of ["past", "future", "delete"] as Change[]) it(`${provider} ${kind} ${change}`, caseOf(provider, kind, change, PATHS[1]![1]));
});
