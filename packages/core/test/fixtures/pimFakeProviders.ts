/**
 * Played Google Calendar/Tasks and Microsoft Graph servers for the calendar
 * fetch: one shared world of calendars, single events, recurring series with
 * exceptions and task lists, served the way each provider serves it — Google
 * expanded (`singleEvents=true`) and as series (`singleEvents=false`), Graph
 * through `calendarView`, `calendarView/delta` with a change log, and single
 * reads with the blocker-link properties.
 *
 * Every request is counted and may be given a latency, a throttling answer
 * (429 with Retry-After, Google's 403 `rateLimitExceeded`) and a cap on
 * concurrent requests the server reports breaches of. Used by the cost
 * measurement and by the regression tests of the targets.
 */
import type { FetchFn } from "../../src/sync/WebDavSyncTarget.ts";
import { GRAPH_BLOCK_OF_PROPERTY_ID } from "../../src/pim/GraphPimTarget.ts";

export interface FakeException {
  title?: string;
  shiftMs?: number;
  cancelled?: boolean;
}
export interface FakeSeries {
  id: string;
  title: string;
  firstStart: number;
  durationMs: number;
  everyMs: number;
  count: number;
  exceptions: Map<number, FakeException>;
  rev: number;
  blockOf?: string;
}
export interface FakeSingle {
  id: string;
  title: string;
  start: number;
  end: number;
  rev: number;
  blockOf?: string;
  description?: string;
}
export interface FakeCalendar {
  id: string;
  name: string;
  singles: Map<string, FakeSingle>;
  series: Map<string, FakeSeries>;
}
export interface FakeTask {
  id: string;
  title: string;
  due?: string;
  completed: boolean;
  rev: number;
}
export interface FakeTaskList {
  id: string;
  name: string;
  tasks: Map<string, FakeTask>;
}

interface Instance {
  id: string;
  seriesId?: string;
  title: string;
  start: number;
  end: number;
  rev: number;
  blockOf?: string;
  description?: string;
}

export class FakeWorld {
  calendars = new Map<string, FakeCalendar>();
  taskLists = new Map<string, FakeTaskList>();
  /** Graph's change log: per calendar, item id -> version of its last change. */
  version = 1;
  changed = new Map<string, Map<string, { v: number; removed: boolean }>>();

  calendar(id: string): FakeCalendar {
    let cal = this.calendars.get(id);
    if (!cal) {
      cal = { id, name: `Calendar ${id}`, singles: new Map(), series: new Map() };
      this.calendars.set(id, cal);
      this.changed.set(id, new Map());
    }
    return cal;
  }

  instancesOf(cal: FakeCalendar): Instance[] {
    const out: Instance[] = [];
    for (const s of cal.singles.values()) out.push({ ...s });
    for (const s of cal.series.values()) {
      for (let i = 0; i < s.count; i++) {
        const ex = s.exceptions.get(i);
        if (ex?.cancelled) continue;
        const start = s.firstStart + i * s.everyMs + (ex?.shiftMs ?? 0);
        out.push({
          id: `${s.id}_${i}`,
          seriesId: s.id,
          title: ex?.title ?? s.title,
          start,
          end: start + s.durationMs,
          rev: s.rev,
          blockOf: s.blockOf,
        });
      }
    }
    out.sort((a, b) => a.start - b.start || (a.id < b.id ? -1 : 1));
    return out;
  }

  /** Records a change for Graph's delta feed; `ids` are item ids as served. */
  touch(calId: string, ids: string[], removed = false): void {
    this.version++;
    const log = this.changed.get(calId)!;
    for (const id of ids) log.set(id, { v: this.version, removed });
  }

  /** The ids a series serves now, for the change log. */
  seriesIds(s: FakeSeries): string[] {
    const ids: string[] = [s.id];
    for (let i = 0; i < s.count; i++) ids.push(`${s.id}_${i}`);
    return ids;
  }
}

/** A small seeded random source (mulberry32), so a run can be replayed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface WorldShape {
  calendars: number;
  singlesPerCalendar: number;
  seriesPerCalendar: number;
  taskLists: number;
  tasksPerList: number;
}

/** A world of the given shape around `now`, deterministic for a seed. */
export function buildWorld(shape: WorldShape, now: number, seed: number): FakeWorld {
  const rnd = seeded(seed);
  const w = new FakeWorld();
  let n = 0;
  for (let c = 0; c < shape.calendars; c++) {
    const cal = w.calendar(`cal${c}`);
    for (let i = 0; i < shape.singlesPerCalendar; i++) {
      const start = now + Math.round((rnd() * 460 - 60) * DAY / HOUR) * HOUR;
      cal.singles.set(`s${c}x${i}`, { id: `s${c}x${i}`, title: `Single ${n++}`, start, end: start + HOUR, rev: 1, blockOf: rnd() < 0.1 ? `blk-${n}` : undefined });
    }
    for (let i = 0; i < shape.seriesPerCalendar; i++) {
      const firstStart = now + Math.round((rnd() * 200 - 120) * DAY / HOUR) * HOUR;
      const everyMs = [DAY, 7 * DAY, 14 * DAY][Math.floor(rnd() * 3)]!;
      cal.series.set(`r${c}x${i}`, {
        id: `r${c}x${i}`,
        title: `Series ${n++}`,
        firstStart,
        durationMs: HOUR / 2,
        everyMs,
        count: 5 + Math.floor(rnd() * 40),
        exceptions: new Map(),
        rev: 1,
        blockOf: rnd() < 0.1 ? `blk-${n}` : undefined,
      });
    }
  }
  for (let l = 0; l < shape.taskLists; l++) {
    const list: FakeTaskList = { id: `list${l}`, name: `List ${l}`, tasks: new Map() };
    for (let t = 0; t < shape.tasksPerList; t++) list.tasks.set(`t${l}x${t}`, { id: `t${l}x${t}`, title: `Task ${n++}`, completed: rnd() < 0.3, rev: 1 });
    w.taskLists.set(list.id, list);
  }
  return w;
}

/**
 * One random change to the world: new, changed, moved and deleted events,
 * series made longer or shorter or shifted, exceptions, tasks. Recorded in
 * the change log as Graph would report it.
 */
export function mutate(w: FakeWorld, rnd: () => number, now: number): string {
  const cals = [...w.calendars.values()];
  const cal = cals[Math.floor(rnd() * cals.length)]!;
  const pick = <T>(m: Map<string, T>): T | undefined => {
    const all = [...m.values()];
    return all.length ? all[Math.floor(rnd() * all.length)] : undefined;
  };
  const r = rnd();
  const id = `m${w.version}x${Math.floor(rnd() * 1e6)}`;
  if (r < 0.15) {
    const start = now + Math.round((rnd() * 470 - 65) * DAY / HOUR) * HOUR;
    cal.singles.set(id, { id, title: `New ${id}`, start, end: start + HOUR, rev: 1, blockOf: rnd() < 0.2 ? `blk-${id}` : undefined });
    w.touch(cal.id, [id]);
    return `add single ${id}`;
  }
  if (r < 0.3) {
    const s = pick(cal.singles);
    if (!s) return "noop";
    s.title = `${s.title}'`;
    s.rev++;
    if (rnd() < 0.5) {
      const shift = Math.round((rnd() * 200 - 100) * DAY / HOUR) * HOUR;
      s.start += shift;
      s.end += shift;
    }
    if (rnd() < 0.3) s.blockOf = s.blockOf ? undefined : `blk-${id}`;
    w.touch(cal.id, [s.id]);
    return `change single ${s.id}`;
  }
  if (r < 0.4) {
    const s = pick(cal.singles);
    if (!s) return "noop";
    cal.singles.delete(s.id);
    w.touch(cal.id, [s.id], true);
    return `delete single ${s.id}`;
  }
  if (r < 0.5) {
    const firstStart = now + Math.round((rnd() * 200 - 100) * DAY / HOUR) * HOUR;
    const s: FakeSeries = { id, title: `New series ${id}`, firstStart, durationMs: HOUR, everyMs: 7 * DAY, count: 3 + Math.floor(rnd() * 30), exceptions: new Map(), rev: 1 };
    cal.series.set(id, s);
    w.touch(cal.id, w.seriesIds(s));
    return `add series ${id}`;
  }
  const s = pick(cal.series);
  if (!s) return "noop";
  const before = w.seriesIds(s);
  if (r < 0.6) {
    s.title = `${s.title}'`;
    s.rev++;
    w.touch(cal.id, w.seriesIds(s));
    return `retitle series ${s.id}`;
  }
  if (r < 0.7) {
    s.firstStart += Math.round((rnd() * 20 - 10) * DAY / HOUR) * HOUR;
    s.rev++;
    w.touch(cal.id, w.seriesIds(s));
    return `move series ${s.id}`;
  }
  if (r < 0.78) {
    const oldCount = s.count;
    s.count = Math.max(1, s.count + Math.floor(rnd() * 20 - 10));
    s.rev++;
    const now_ = w.seriesIds(s);
    w.touch(cal.id, now_);
    const gone = before.filter((x) => !now_.includes(x));
    if (gone.length) w.touch(cal.id, gone, true);
    return `recount series ${s.id} ${oldCount}->${s.count}`;
  }
  if (r < 0.9) {
    const i = Math.floor(rnd() * s.count);
    const kind = rnd();
    const ex: FakeException = kind < 0.4 ? { title: `Exception ${id}` } : kind < 0.75 ? { shiftMs: Math.round(rnd() * 5) * HOUR } : { cancelled: true };
    s.exceptions.set(i, ex);
    w.touch(cal.id, [`${s.id}_${i}`], ex.cancelled === true);
    return `exception ${s.id}_${i}`;
  }
  if (r < 0.95) {
    cal.series.delete(s.id);
    w.touch(cal.id, before, true);
    return `delete series ${s.id}`;
  }
  // tasks
  const lists = [...w.taskLists.values()];
  if (!lists.length) return "noop";
  const list = lists[Math.floor(rnd() * lists.length)]!;
  const t = pick(list.tasks);
  const tr = rnd();
  if (tr < 0.4 || !t) list.tasks.set(id, { id, title: `Task ${id}`, completed: false, rev: 1 });
  else if (tr < 0.8) {
    t.completed = !t.completed;
    t.rev++;
  } else list.tasks.delete(t.id);
  return "task";
}

// ---- the served side ---------------------------------------------------------

export interface Throttle {
  status: 429 | 403;
  retryAfter?: string;
}

export interface ServerOptions {
  latencyMs?: number;
  /** Page size the server uses (also caps what a client asks for). */
  pageSize?: number;
  /** Decides per request whether it is throttled (called with the request index). */
  throttle?: (url: string, index: number) => Throttle | null;
  /** Concurrent requests above this count are recorded as breaches. */
  concurrencyLimit?: number;
  /** Google: series masters this predicate names are NOT listed by `singleEvents=false`. */
  unlistedMaster?: (seriesId: string) => boolean;
}

export class ServerStats {
  requests = 0;
  byKind = new Map<string, number>();
  inFlight = 0;
  maxInFlight = 0;
  breaches = 0;
  throttled = 0;
  writes = 0;
  /** Bytes of the answer bodies. */
  bytes = 0;
  reset(): void {
    this.bytes = 0;
    this.requests = 0;
    this.byKind.clear();
    this.maxInFlight = 0;
    this.breaches = 0;
    this.throttled = 0;
    this.writes = 0;
  }
  count(kind: string): void {
    this.requests++;
    this.byKind.set(kind, (this.byKind.get(kind) ?? 0) + 1);
  }
}

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function serve(
  stats: ServerStats,
  opts: ServerOptions,
  url: string,
  init: RequestInit | undefined,
  kind: string,
  answer: () => Response,
  googleStyle: boolean
): Promise<Response> {
  const index = stats.requests;
  stats.count(kind);
  if ((init?.method ?? "GET") !== "GET") stats.writes++;
  stats.inFlight++;
  stats.maxInFlight = Math.max(stats.maxInFlight, stats.inFlight);
  if (opts.concurrencyLimit !== undefined && stats.inFlight > opts.concurrencyLimit) stats.breaches++;
  try {
    if (opts.latencyMs) await sleep(opts.latencyMs);
    const t = opts.throttle?.(url, index);
    if (t) {
      stats.throttled++;
      const headers: Record<string, string> = t.retryAfter !== undefined ? { "Retry-After": t.retryAfter } : {};
      if (t.status === 403 && googleStyle) return json({ error: { code: 403, status: "PERMISSION_DENIED", errors: [{ reason: "rateLimitExceeded", message: "Rate Limit Exceeded" }] } }, 403, headers);
      return json({ error: { code: "TooManyRequests", message: "Too many requests" } }, t.status, headers);
    }
    const res = answer();
    stats.bytes += (await res.clone().arrayBuffer()).byteLength;
    return res;
  } finally {
    stats.inFlight--;
  }
}

function page<T>(items: T[], offset: number, size: number): { slice: T[]; next: number | null } {
  const slice = items.slice(offset, offset + size);
  return { slice, next: offset + size < items.length ? offset + size : null };
}

const iso = (ts: number) => new Date(ts).toISOString();
const graphIso = (ts: number) => new Date(ts).toISOString().replace(/Z$/, "").replace(/\.\d+$/, ".0000000");

/** Google Calendar v3 + Tasks v1 over the world. */
export function googleServer(w: FakeWorld, opts: ServerOptions = {}): { fetch: FetchFn; stats: ServerStats } {
  const stats = new ServerStats();
  const size = (asked: string | null) => Math.min(opts.pageSize ?? 2500, Number(asked ?? 250));
  const fetch: FetchFn = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const q = url.searchParams;
    const offset = Number(q.get("pageToken") ?? 0);
    if (path.endsWith("/users/me/calendarList")) {
      return serve(stats, opts, url.toString(), init, "calendarList", () => {
        const all = [...w.calendars.values()].map((c) => ({ id: c.id, summary: c.name, accessRole: "owner" }));
        const p = page(all, offset, size(q.get("maxResults")));
        return json({ items: p.slice, ...(p.next !== null ? { nextPageToken: String(p.next) } : {}) });
      }, true);
    }
    const ev = path.match(/\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/);
    if (ev) {
      const cal = w.calendars.get(decodeURIComponent(ev[1]!));
      if (ev[2]) {
        const id = decodeURIComponent(ev[2]);
        return serve(stats, opts, url.toString(), init, "eventGet", () => {
          const s = cal?.series.get(id);
          if (s) return json(googleMaster(s));
          const single = cal?.singles.get(id);
          if (single) return json(googleItem({ ...single }));
          return json({ error: { code: 404 } }, 404);
        }, true);
      }
      const expanded = q.get("singleEvents") === "true";
      return serve(stats, opts, url.toString(), init, expanded ? "eventsExpanded" : "eventsSeries", () => {
        if (!cal) return json({ error: { code: 404 } }, 404);
        const min = Date.parse(q.get("timeMin")!);
        const max = Date.parse(q.get("timeMax")!);
        const inRange = (i: Instance) => i.end > min && i.start < max;
        const instances = w.instancesOf(cal).filter(inRange);
        let items: unknown[];
        if (expanded) items = instances.map(googleItem);
        else {
          const listed = new Set<string>();
          items = [];
          for (const i of instances) {
            if (!i.seriesId) items.push(googleItem(i));
            else if (!listed.has(i.seriesId)) {
              listed.add(i.seriesId);
              if (!opts.unlistedMaster?.(i.seriesId)) items.push(googleMaster(cal.series.get(i.seriesId)!));
            }
          }
          // Exceptions are listed beside their master (modified instances).
          for (const i of instances) {
            const s = i.seriesId ? cal.series.get(i.seriesId) : undefined;
            const n = s ? Number(i.id.slice(s.id.length + 1)) : -1;
            if (s?.exceptions.has(n)) items.push({ ...googleItem(i), originalStartTime: { dateTime: iso(s.firstStart + n * s.everyMs) } });
          }
        }
        const p = page(items, offset, size(q.get("maxResults")));
        return json({ items: p.slice, ...(p.next !== null ? { nextPageToken: String(p.next) } : {}) });
      }, true);
    }
    if (path.endsWith("/users/@me/lists")) {
      return serve(stats, opts, url.toString(), init, "taskLists", () => {
        const all = [...w.taskLists.values()].map((l) => ({ id: l.id, title: l.name }));
        const p = page(all, offset, size(q.get("maxResults")));
        return json({ items: p.slice, ...(p.next !== null ? { nextPageToken: String(p.next) } : {}) });
      }, true);
    }
    const tl = path.match(/\/tasks\/v1\/lists\/([^/]+)\/tasks$/);
    if (tl) {
      return serve(stats, opts, url.toString(), init, "tasks", () => {
        const list = w.taskLists.get(decodeURIComponent(tl[1]!));
        if (!list) return json({ error: { code: 404 } }, 404);
        const all = [...list.tasks.values()].map((t) => ({ id: t.id, title: t.title, status: t.completed ? "completed" : "needsAction", etag: `"${t.rev}"` }));
        const p = page(all, offset, size(q.get("maxResults")));
        return json({ items: p.slice, ...(p.next !== null ? { nextPageToken: String(p.next) } : {}) });
      }, true);
    }
    return serve(stats, opts, url.toString(), init, "unknown", () => json({ error: { code: 404 } }, 404), true);
  };
  return { fetch, stats };
}

function googleItem(i: Instance): Record<string, unknown> {
  return {
    id: i.id,
    summary: i.title,
    start: { dateTime: iso(i.start) },
    end: { dateTime: iso(i.end) },
    etag: `"${i.rev}"`,
    ...(i.description ? { description: i.description } : {}),
    ...(i.seriesId ? { recurringEventId: i.seriesId } : {}),
  };
}

function googleMaster(s: FakeSeries): Record<string, unknown> {
  return {
    id: s.id,
    summary: s.title,
    start: { dateTime: iso(s.firstStart) },
    end: { dateTime: iso(s.firstStart + s.durationMs) },
    etag: `"m${s.rev}"`,
    recurrence: [`RRULE:FREQ=DAILY;INTERVAL=${Math.round(s.everyMs / DAY)};COUNT=${s.count}`],
  };
}

/** Microsoft Graph calendars + To Do over the world. */
export function graphServer(w: FakeWorld, opts: ServerOptions = {}): { fetch: FetchFn; stats: ServerStats } {
  const stats = new ServerStats();
  const base = "https://graph.microsoft.com/v1.0";
  const size = (asked: string | null) => Math.min(opts.pageSize ?? 1000, Number(asked ?? 10));
  const nextUrl = (u: URL, skip: number) => {
    const n = new URL(u.toString());
    n.searchParams.set("$skiptoken", String(skip));
    return n.toString();
  };
  const fetch: FetchFn = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v1\.0/, "");
    const q = url.searchParams;
    const offset = Number(q.get("$skiptoken") ?? 0);
    if (path === "/me/calendars") {
      return serve(stats, opts, url.toString(), init, "calendarList", () => {
        const all = [...w.calendars.values()].map((c) => ({ id: c.id, name: c.name, canEdit: true }));
        const p = page(all, offset, size(q.get("$top")));
        return json({ value: p.slice, ...(p.next !== null ? { "@odata.nextLink": nextUrl(url, p.next) } : {}) });
      }, false);
    }
    const view = path.match(/^\/me\/calendars\/([^/]+)\/calendarView(\/delta)?$/);
    if (view) {
      const cal = w.calendars.get(decodeURIComponent(view[1]!));
      const delta = view[2] !== undefined;
      const token = q.get("$deltatoken");
      return serve(stats, opts, url.toString(), init, delta ? (token ? "delta" : "deltaSeed") : "calendarView", () => {
        if (!cal) return json({ error: { code: "ErrorItemNotFound" } }, 404);
        const min = Date.parse(q.get("startDateTime")!);
        const max = Date.parse(q.get("endDateTime")!);
        const inRange = (i: Instance) => i.end > min && i.start < max;
        const current = w.instancesOf(cal).filter(inRange);
        let items: unknown[];
        // The round's version is fixed on its first page and carried along.
        const roundVersion = Number(q.get("round") ?? w.version);
        if (!delta) items = current.map((i) => graphItem(i, true));
        else if (!token) items = current.map((i) => graphItem(i, false));
        else {
          const since = Number(token);
          const log = w.changed.get(cal.id)!;
          const byId = new Map(current.map((i) => [i.id, i]));
          items = [];
          for (const [id, c] of [...log.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
            if (c.v <= since) continue;
            const live = byId.get(id);
            if (live) items.push(graphItem(live, false));
            else if (!cal.series.has(id)) items.push({ id, "@removed": { reason: "deleted" } });
          }
        }
        const p = page(items, offset, size(q.get("$top")));
        if (p.next !== null) {
          const n = new URL(nextUrl(url, p.next));
          if (delta) n.searchParams.set("round", String(roundVersion));
          return json({ value: p.slice, "@odata.nextLink": n.toString() });
        }
        if (!delta) return json({ value: p.slice });
        const link = new URL(`${base}/me/calendars/${encodeURIComponent(cal.id)}/calendarView/delta`);
        link.searchParams.set("startDateTime", q.get("startDateTime")!);
        link.searchParams.set("endDateTime", q.get("endDateTime")!);
        link.searchParams.set("$deltatoken", String(roundVersion));
        return json({ value: p.slice, "@odata.deltaLink": link.toString() });
      }, false);
    }
    const one = path.match(/^\/me\/calendars\/([^/]+)\/events\/([^/]+)$/);
    if (one) {
      const cal = w.calendars.get(decodeURIComponent(one[1]!));
      const id = decodeURIComponent(one[2]!);
      const minimal = q.get("$select") === "id";
      return serve(stats, opts, url.toString(), init, minimal ? "linkRead" : "masterGet", () => {
        const s = cal?.series.get(id);
        if (s) {
          const first: Instance = { id: s.id, title: s.title, start: s.firstStart, end: s.firstStart + s.durationMs, rev: s.rev, blockOf: s.blockOf };
          return json({ ...graphItem(first, true), type: "seriesMaster", recurrence: { pattern: { type: "daily" } } });
        }
        const single = cal?.singles.get(id);
        if (single) return json(graphItem({ ...single }, true));
        return json({ error: { code: "ErrorItemNotFound" } }, 404);
      }, false);
    }
    if (path === "/me/todo/lists") {
      return serve(stats, opts, url.toString(), init, "taskLists", () => {
        const all = [...w.taskLists.values()].map((l) => ({ id: l.id, displayName: l.name }));
        const p = page(all, offset, size(q.get("$top")));
        return json({ value: p.slice, ...(p.next !== null ? { "@odata.nextLink": nextUrl(url, p.next) } : {}) });
      }, false);
    }
    const tl = path.match(/^\/me\/todo\/lists\/([^/]+)\/tasks$/);
    if (tl) {
      return serve(stats, opts, url.toString(), init, "tasks", () => {
        const list = w.taskLists.get(decodeURIComponent(tl[1]!));
        if (!list) return json({ error: { code: "ErrorItemNotFound" } }, 404);
        const all = [...list.tasks.values()].map((t) => ({ id: t.id, title: t.title, status: t.completed ? "completed" : "notStarted", "@odata.etag": `W/"${t.rev}"` }));
        const p = page(all, offset, size(q.get("$top")));
        return json({ value: p.slice, ...(p.next !== null ? { "@odata.nextLink": nextUrl(url, p.next) } : {}) });
      }, false);
    }
    return serve(stats, opts, url.toString(), init, "unknown", () => json({ error: { code: "BadRequest" } }, 400), false);
  };
  return { fetch, stats };
}

function graphItem(i: Instance, withLinks: boolean): Record<string, unknown> {
  return {
    id: i.id,
    subject: i.title,
    start: { dateTime: graphIso(i.start), timeZone: "UTC" },
    end: { dateTime: graphIso(i.end), timeZone: "UTC" },
    type: i.seriesId ? "occurrence" : "singleInstance",
    ...(i.seriesId ? { seriesMasterId: i.seriesId } : {}),
    "@odata.etag": `W/"${i.rev}"`,
    showAs: "busy",
    ...(withLinks && i.blockOf ? { singleValueExtendedProperties: [{ id: GRAPH_BLOCK_OF_PROPERTY_ID, value: i.blockOf }] } : {}),
  };
}
