import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeExpandResult,
  encodeExpandResult,
  EXPAND_JOB_KEYS,
  EXPANSION_BEAT_MS,
  EXPANSION_BUNDLE,
  EXPANSION_DEADLINE_MS,
  expandOne,
  inThreadExpander,
  serveExpansionRequest,
  workerExpander,
  type CalDavExpander,
  type CalDavExpandJob,
  type CalDavExpandResult,
  type ExpansionClock,
  type ExpansionReply,
  type ExpansionRequest,
  type ExpansionWorker,
} from "../src/pim/caldavExpansion.ts";
import { CalDavPimTarget, expandIcsEvents } from "../src/pim/CalDavPimTarget.ts";
import { PimConflictError, type IPimTarget, type PimEvent } from "../src/pim/types.ts";
import { eventSubstanceOf } from "../src/pim/eventSubstance.ts";
import { FULL_REFRESH_MAX_AGE_MS } from "../src/pim/eventCursor.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { PimWorker } from "../src/pim/PimWorker.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";

const { DatabaseSync } = (await import("node:sqlite")) as { DatabaseSync: new (path: string) => unknown };

const DAY = 86_400_000;
const RS = Date.parse("2026-12-01T00:00:00Z");
const RE = RS + 60 * DAY;

const ics = (uid: string, extra: string[] = []) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", `UID:${uid}`, "SUMMARY:Weekly", "DTSTART:20261201T090000Z", "DTEND:20261201T100000Z", "RRULE:FREQ=WEEKLY", ...extra, "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
const job = (href: string, etag = '"1"'): CalDavExpandJob => ({ ics: ics(href.replace(/\W/g, "")), calendarId: "cal", href, etag, rangeStartTs: RS, rangeEndTs: RE });

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A clock under the test's hand: time moves in heartbeat steps and runs what is due; `jump` moves it without running anything (the app suspended). */
function fakeClock() {
  let t = 1_000;
  let shown = true;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: ExpansionClock = {
    now: () => t,
    setTimeout: (run, ms) => {
      const id = ++next;
      timers.set(id, { at: t + ms, run });
      return id;
    },
    clearTimeout: (id) => void timers.delete(id as number),
    visible: () => shown,
  };
  const runDue = async () => {
    for (;;) {
      const due = [...timers.entries()].filter(([, x]) => x.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      due[1].run();
      await flush();
    }
  };
  return {
    clock,
    async advance(ms: number) {
      const end = t + ms;
      await flush();
      while (t < end) {
        t = Math.min(end, t + EXPANSION_BEAT_MS);
        await runDue();
      }
      await flush();
    },
    jump(ms: number) {
      t += ms;
    },
    show(visible: boolean) {
      shown = visible;
    },
  };
}

/**
 * A worker that answers each job as the real one does (`serveExpansionRequest`),
 * one after the other, and is told per address how long a job takes: `hang`
 * never answers, `hang-once` hangs in a bundle and answers when it runs alone,
 * `slow-<ms>` takes that long, `error` answers with an error.
 */
function fakeWorkers(time: ReturnType<typeof fakeClock>, opts: { failToLoad?: number[] } = {}) {
  const made: Array<ExpansionWorker & { sent: ExpansionRequest[]; terminated: boolean }> = [];
  const spawn = (): ExpansionWorker | null => {
    const index = made.length;
    let stopped = false;
    const w: ExpansionWorker & { sent: ExpansionRequest[]; terminated: boolean } = {
      sent: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      terminate() {
        stopped = true;
        w.terminated = true;
      },
      postMessage(request) {
        w.sent.push(JSON.parse(JSON.stringify(request)) as ExpansionRequest);
        const post = (reply: ExpansionReply) => !stopped && w.onmessage?.({ data: reply });
        let at = 0;
        for (let i = 0; i < request.jobs.length; i++) {
          const j = request.jobs[i]!;
          const href = j.href;
          if (href.includes("hang-once") && request.jobs.length > 1) return;
          if (href.includes("/hang") && !href.includes("hang-once")) return;
          const ms = /slow-(\d+)/.exec(href) ? Number(/slow-(\d+)/.exec(href)![1]) : 0;
          at += ms;
          const answer = () => {
            if (href.includes("/error")) post({ bundle: request.bundle, index: i, text: encodeExpandResult({ error: "boom" }) });
            else serveExpansionRequest({ bundle: request.bundle, jobs: [j] }, (r) => "index" in r && post({ ...r, index: i }));
          };
          if (at === 0) queueMicrotask(answer);
          else time.clock.setTimeout(answer, at);
        }
      },
    };
    made.push(w);
    if (opts.failToLoad?.includes(index)) queueMicrotask(() => !stopped && w.onerror?.({}));
    else queueMicrotask(() => !stopped && w.onmessage?.({ data: { ready: true } }));
    return w;
  };
  return { made, spawn };
}

const rowsOf = (results: CalDavExpandResult[]) => results.map((r) => ("rows" in r ? r.rows.length : "overdue" in r ? "overdue" : "error"));

describe("the answer as text", () => {
  it("reads back what the worker made, key for key: undefined and missing, NaN, -0, Infinity, a Date", () => {
    const row = { uid: "u", present: undefined, nested: { a: undefined, list: [1, undefined, -0, NaN, Infinity, -Infinity] }, at: new Date(1_700_000_000_000), zero: -0, plain: "x\u0000y" };
    const result = { rows: [row], cuts: [] } as unknown as CalDavExpandResult;
    const back = decodeExpandResult(encodeExpandResult(result));
    expect(isDeepStrictEqual(back, structuredClone(result))).toBe(true);
    const got = (back as unknown as { rows: Array<Record<string, unknown>> }).rows[0]!;
    expect("present" in got).toBe(true);
    expect(Object.is(got.zero, -0)).toBe(true);
    expect("missing" in got).toBe(false);
  });

  it("gives every real row back as structuredClone does", () => {
    const one = expandOne(job("/a"));
    expect(isDeepStrictEqual(decodeExpandResult(encodeExpandResult(one)), structuredClone(one))).toBe(true);
  });
});

describe("workerExpander", () => {
  let time: ReturnType<typeof fakeClock>;
  let lines: string[];
  beforeEach(() => {
    time = fakeClock();
    lines = [];
  });

  it("answers every object of a bundle as this thread would, in one message of at most a bundle", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock, onDiagnostic: (l) => lines.push(l) });
    const jobs = Array.from({ length: EXPANSION_BUNDLE + 3 }, (_, i) => job(`/cal/${i}.ics`));
    const results = await ex.expand(jobs);
    expect(isDeepStrictEqual(results, await inThreadExpander.expand(jobs))).toBe(true);
    expect(made).toHaveLength(1);
    expect(made[0]!.sent.map((m) => m.jobs.length)).toEqual([EXPANSION_BUNDLE, 3]);
    expect(lines).toEqual([]);
  });

  it("a bundle with one object that hangs gives the others with their rows and marks exactly that one", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock, onDiagnostic: (l) => lines.push(l) });
    const jobs = Array.from({ length: EXPANSION_BUNDLE }, (_, i) => job(i === 20 ? "/cal/hang.ics" : `/cal/${i}.ics`));
    const done = ex.expand(jobs);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    const results = await done;
    expect(rowsOf(results).filter((r) => r === "overdue")).toHaveLength(1);
    expect("overdue" in results[20]!).toBe(true);
    results.forEach((r, i) => i !== 20 && expect("rows" in r && r.rows.length > 0).toBe(true));
    // The bundle's worker, the object alone in a second, the rest in a third.
    expect(made.map((w) => w.terminated)).toEqual([true, true, false]);
    expect(made[1]!.sent.map((m) => m.jobs.map((j) => j.href))).toEqual([["/cal/hang.ics"]]);
    expect(made[2]!.sent[0]!.jobs).toHaveLength(EXPANSION_BUNDLE - 21);
    expect(lines.filter((l) => l.includes("not expanded in time"))).toHaveLength(1);
  });

  it("a missed bundle deadline says nothing about an object: one that answers alone is not overdue", async () => {
    const { spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const done = ex.expand([job("/cal/0.ics"), job("/cal/hang-once.ics"), job("/cal/2.ics")]);
    await time.advance(2 * EXPANSION_DEADLINE_MS);
    expect(rowsOf(await done).every((r) => typeof r === "number")).toBe(true);
  });

  it("a calendar of heavy but legitimate objects loses no time to deadlines, however large the bundle", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const jobs = Array.from({ length: EXPANSION_BUNDLE }, (_, i) => job(`/cal/slow-${EXPANSION_DEADLINE_MS - 1_000}-${i}.ics`));
    const done = ex.expand(jobs);
    await time.advance(EXPANSION_BUNDLE * EXPANSION_DEADLINE_MS);
    expect(rowsOf(await done).every((r) => typeof r === "number")).toBe(true);
    expect(made).toHaveLength(1);
  });

  it("time the app was suspended does not count: the clock jumps over a gap and nothing is marked overdue", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const done = ex.expand([job("/cal/slow-3000.ics")]);
    await time.advance(1_000);
    time.jump(10 * 60_000);
    await time.advance(3_000);
    const [result] = await done;
    expect("rows" in result!).toBe(true);
    expect(made).toHaveLength(1);
  });

  it("time the page is hidden does not count; once shown, the deadline runs", async () => {
    const { spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    let settled = false;
    const done = ex.expand([job("/cal/hang.ics")]).then((r) => ((settled = true), r));
    time.show(false);
    await time.advance(10 * EXPANSION_DEADLINE_MS);
    expect(settled).toBe(false);
    time.show(true);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    expect("overdue" in (await done)[0]!).toBe(true);
  });

  it("an object found overdue is not sent again with the same ETag for the hour; a changed one is", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const first = ex.expand([job("/cal/hang.ics", '"1"')]);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    expect("overdue" in (await first)[0]!).toBe(true);
    const sent = () => made.flatMap((w) => w.sent).length;
    const before = sent();
    expect("overdue" in (await ex.expand([job("/cal/hang.ics", '"1"')]))[0]!).toBe(true);
    expect(sent()).toBe(before);
    const changed = ex.expand([job("/cal/hang.ics", '"2"')]);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    await changed;
    expect(sent()).toBeGreaterThan(before);
    const later = Date.now() + FULL_REFRESH_MAX_AGE_MS + 1;
    vi.spyOn(Date, "now").mockReturnValue(later);
    try {
      const again = ex.expand([job("/cal/hang.ics", '"1"')]);
      const count = sent();
      await time.advance(4 * EXPANSION_DEADLINE_MS);
      await again;
      expect(sent()).toBeGreaterThan(count);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("an object remembered as overdue is skipped wherever it stands in a request, not only first (review 2026-12-28, F2)", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const first = ex.expand([job("/cal/hang.ics")]);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    expect("overdue" in (await first)[0]!).toBe(true);
    const workers = made.length;
    const hrefsSent = () => made.flatMap((w) => w.sent).flatMap((m) => m.jobs.map((j) => j.href));
    const sentBefore = hrefsSent().length;
    // Answered without the clock moving: no deadline is spent on the remembered object, in second place or in the middle.
    expect(rowsOf(await ex.expand([job("/cal/a.ics"), job("/cal/hang.ics")]))).toEqual([expect.any(Number), "overdue"]);
    expect(rowsOf(await ex.expand([job("/cal/a.ics"), job("/cal/hang.ics"), job("/cal/b.ics")]))).toEqual([expect.any(Number), "overdue", expect.any(Number)]);
    // The worker that missed was ended; one fresh worker serves both requests, and the remembered object reaches none.
    expect(made).toHaveLength(workers + 1);
    expect(hrefsSent().slice(sentBefore)).toEqual(["/cal/a.ics", "/cal/a.ics", "/cal/b.ics"]);
  });

  it("the deadline grows with the slowest answer so far: after a slow object, a slower one still answers", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const slow = ex.expand([job(`/cal/slow-${EXPANSION_DEADLINE_MS - 1_000}.ics`)]);
    await time.advance(EXPANSION_DEADLINE_MS);
    expect(rowsOf(await slow)).toEqual([expect.any(Number)]);
    // Ten times the slowest is far over the floor, and also over twice the floor a lone run would get.
    const slower = ex.expand([job(`/cal/slow-${4 * EXPANSION_DEADLINE_MS}.ics`)]);
    await time.advance(5 * EXPANSION_DEADLINE_MS);
    expect(rowsOf(await slower)).toEqual([expect.any(Number)]);
    expect(made).toHaveLength(1);
  });

  it("an answer that is not the one awaited is ignored: another bundle's, or another index", async () => {
    const posted: ExpansionRequest[] = [];
    const spawn = (): ExpansionWorker => {
      const w: ExpansionWorker = {
        onmessage: null,
        onerror: null,
        terminate() {},
        postMessage(request) {
          posted.push(request);
          queueMicrotask(() => {
            const wrong = encodeExpandResult({ error: "not this one" });
            w.onmessage?.({ data: { bundle: request.bundle + 1, index: 0, text: wrong } });
            w.onmessage?.({ data: { bundle: request.bundle, index: 1, text: wrong } });
            request.jobs.forEach((j, i) => serveExpansionRequest({ bundle: request.bundle, jobs: [j] }, (r) => "index" in r && w.onmessage?.({ data: { ...r, index: i } })));
          });
        },
      };
      queueMicrotask(() => w.onmessage?.({ data: { ready: true } }));
      return w;
    };
    const ex = workerExpander({ spawn, clock: time.clock });
    const jobs = [job("/cal/a.ics"), job("/cal/b.ics")];
    expect(isDeepStrictEqual(await ex.expand(jobs), await inThreadExpander.expand(jobs))).toBe(true);
    expect(posted).toHaveLength(1);
  });

  it("a job reaches the worker with its seven keys only, whatever else the caller's object carries", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    await ex.expand([{ ...job("/cal/a.ics"), zone: "Europe/Berlin", password: "s3cret", headers: { Authorization: "Basic x" } } as unknown as CalDavExpandJob]);
    const sent = made[0]!.sent[0]!.jobs[0]!;
    expect(Object.keys(sent).sort()).toEqual([...EXPAND_JOB_KEYS].sort());
  });

  it("an error answer is an error, as an unreadable object always was", async () => {
    const { spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const [result] = await ex.expand([job("/cal/error.ics")]);
    expect(result).toEqual({ error: "boom" });
  });

  it("where no worker can be had, this thread expands; after a missed deadline, nothing does", async () => {
    const none = workerExpander({ spawn: () => null, clock: time.clock, onDiagnostic: (l) => lines.push(l) });
    expect(rowsOf(await none.expand([job("/cal/a.ics")]))).toEqual([expect.any(Number)]);
    expect(lines).toHaveLength(1);

    // A worker that fails to load before any deadline was missed: this thread, from then on, and no second worker.
    const failed = fakeWorkers(time, { failToLoad: [0] });
    const failedLines: string[] = [];
    const failing = workerExpander({ spawn: failed.spawn, clock: time.clock, onDiagnostic: (l) => failedLines.push(l) });
    expect(rowsOf(await failing.expand([job("/cal/a.ics")]))).toEqual([expect.any(Number)]);
    expect(rowsOf(await failing.expand([job("/cal/b.ics"), job("/cal/c.ics")]))).toEqual([expect.any(Number), expect.any(Number)]);
    expect(failed.made).toHaveLength(1);
    expect(failedLines).toEqual(["caldav: series are expanded on the main thread (the worker failed to load)"]);

    // After a miss, a worker that cannot be had leaves the object unread.
    let calls = 0;
    const real = fakeWorkers(time);
    const after = workerExpander({ spawn: () => (++calls <= 2 ? real.spawn() : null), clock: time.clock });
    const missed = after.expand([job("/cal/hang.ics"), job("/cal/b.ics")]);
    await time.advance(4 * EXPANSION_DEADLINE_MS);
    expect(rowsOf(await missed)).toEqual(["overdue", "overdue"]);
  });

  it("a stopped cycle drops what waits: the waiting request never reaches the worker, the running one stops its worker", async () => {
    const { made, spawn } = fakeWorkers(time);
    const ex = workerExpander({ spawn, clock: time.clock });
    const running = new AbortController();
    const waiting = new AbortController();
    const first = ex.expand([job("/cal/slow-2000.ics")], running.signal);
    const second = ex.expand([job("/cal/never-sent.ics")], waiting.signal);
    waiting.abort();
    await expect(second).rejects.toMatchObject({ name: "AbortError" });
    running.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    expect(made.flatMap((w) => w.sent).flatMap((m) => m.jobs.map((j) => j.href))).toEqual(["/cal/slow-2000.ics"]);
    expect(made[0]!.terminated).toBe(true);
    await expect(ex.expand([job("/cal/x.ics")], AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  });
});

const CREDS = { url: "https://cloud.example.org/remote.php/dav/", user: "marco", pass: "s3cret-app-pass" };
const multistatus = (objects: Array<[string, string, string]>) =>
  `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">` +
  objects.map(([href, etag, body]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>${etag}</d:getetag><c:calendar-data>${body}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`).join("") +
  `</d:multistatus>`;
const davRes = (xml: string) => new Response(xml, { status: 207, headers: { "Content-Type": "application/xml" } });

/** In this thread for every address but those it is told to leave unread. */
const leaving = (unread: (href: string) => boolean): CalDavExpander => ({
  async expand(jobs, signal) {
    const results = await inThreadExpander.expand(jobs, signal);
    return results.map((r, i) => (unread(jobs[i]!.href) ? { overdue: true } : r));
  },
});

describe("CalDavPimTarget with an expander", () => {
  it("a full pull gives the other objects and names the unread and the unparseable ones as kept", async () => {
    const fetchFn: FetchFn = vi.fn(async () => davRes(multistatus([["/cal/a.ics", '"1"', ics("a")], ["/cal/b.ics", '"1"', ics("b")], ["/cal/c.ics", '"1"', "BEGIN:VCALENDAR\r\nnot ics"]])));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const target = new CalDavPimTarget(CREDS, fetchFn, undefined, { expander: leaving((h) => h.endsWith("b.ics")) });
    const res = await target.pullEvents("https://cloud.example.org/cal/", RS, RE);
    warn.mockRestore();
    expect(new Set(res.events.map((e) => e.href))).toEqual(new Set(["https://cloud.example.org/cal/a.ics"]));
    expect(res.keptHrefs).toEqual(["https://cloud.example.org/cal/b.ics", "https://cloud.example.org/cal/c.ics"]);
  });

  it("a delta leaves an unread object as the cache holds it and still moves the cursor", async () => {
    const changes = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop><d:getetag>"2"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:response><d:href>/cal/b.ics</d:href><d:propstat><d:prop><d:getetag>"2"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response><d:sync-token>tok-2</d:sync-token></d:multistatus>`;
    const fetchFn: FetchFn = vi.fn(async (_u, init) => davRes(String(init?.body).includes("sync-collection") ? changes : multistatus([["/cal/a.ics", '"2"', ics("a")], ["/cal/b.ics", '"2"', ics("b")]])));
    const target = new CalDavPimTarget(CREDS, fetchFn, undefined, { expander: leaving((h) => h.endsWith("b.ics")) });
    const res = await target.pullEventsDelta("https://cloud.example.org/cal/", "tok-1", RS, RE);
    expect(new Set(res.events.map((e) => e.href))).toEqual(new Set(["https://cloud.example.org/cal/a.ics"]));
    // The unread object is neither replaced nor deleted: the cache keeps its rows (review 2026-12-28, M14).
    expect(res.deletedHrefs).toEqual([]);
    expect(res.nextCursor).toBe("tok-2");
  });

  it("a write over a moved ETag to an object the expander did not read takes the conflict path and writes nothing", async () => {
    const text = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", "BEGIN:VEVENT", "UID:w", "SUMMARY:Once", "DTSTART:20261210T090000Z", "DTEND:20261210T100000Z", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");
    const [row] = expandIcsEvents(text, "https://cloud.example.org/cal/", "https://cloud.example.org/cal/w.ics", '"2"', RS, RE);
    if (!row) throw new Error("no row");
    const run = async (expander: CalDavExpander) => {
      const methods: string[] = [];
      const fetchFn: FetchFn = vi.fn(async (_u, init) => {
        const method = init?.method ?? "GET";
        methods.push(method);
        if (method === "DELETE") return new Response(null, { status: (init?.headers as Record<string, string>)["If-Match"] === '"1"' ? 412 : 204 });
        return new Response(text, { status: 200, headers: { ETag: '"2"' } });
      });
      const target = new CalDavPimTarget(CREDS, fetchFn, undefined, { expander });
      const ref = { calendarId: "https://cloud.example.org/cal/", uid: row.uid, etag: '"1"', href: "https://cloud.example.org/cal/w.ics", expect: eventSubstanceOf(row) };
      const outcome = await target.deleteEvent(ref).then(() => "deleted", (e: unknown) => (e instanceof PimConflictError ? "conflict" : String(e)));
      return { outcome, methods };
    };
    // Read in this thread: still the same event, the delete goes ahead with the new ETag.
    expect(await run(inThreadExpander)).toEqual({ outcome: "deleted", methods: ["DELETE", "GET", "DELETE"] });
    // Not read: the conflict, and no second DELETE.
    expect(await run(leaving(() => true))).toEqual({ outcome: "conflict", methods: ["DELETE", "GET"] });
  });

  it("a job carries the object and its window, never the account's sign-in", async () => {
    const seen: CalDavExpandJob[] = [];
    const recording: CalDavExpander = { expand: async (jobs) => (seen.push(...jobs), inThreadExpander.expand(jobs)) };
    const fetchFn: FetchFn = vi.fn(async () => davRes(multistatus([["/cal/a.ics", '"1"', ics("a")]])));
    await new CalDavPimTarget(CREDS, fetchFn, undefined, { expander: recording }).pullEvents("https://cloud.example.org/cal/", RS, RE);
    expect(seen).toHaveLength(1);
    for (const j of seen) {
      expect(Object.keys(j).every((k) => (EXPAND_JOB_KEYS as readonly string[]).includes(k))).toBe(true);
      const text = JSON.stringify(j);
      for (const secret of [CREDS.pass, CREDS.user, btoa(`${CREDS.user}:${CREDS.pass}`)]) expect(text.includes(secret)).toBe(false);
    }
  });

  it("a pull handed an aborted signal reads nothing", async () => {
    const fetchFn: FetchFn = vi.fn(async () => davRes(multistatus([["/cal/a.ics", '"1"', ics("a")]])));
    const target = new CalDavPimTarget(CREDS, fetchFn);
    await expect(target.pullEvents("https://cloud.example.org/cal/", RS, RE, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: "AbortError" });
  });
});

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

const NOW = Date.parse("2026-12-20T08:00:00Z");
const ev = (uid: string, href: string, start: number, extra: Partial<PimEvent> = {}): PimEvent => ({ uid, calendarId: "cal1", title: uid, start: { ts: start }, end: { ts: start + 3_600_000 }, allDay: false, href, ...extra });

describe("the cache keeps what a pull could not read", () => {
  let cache: PimCacheRepository;
  beforeEach(async () => {
    cache = new PimCacheRepository(new NodeSqliteAdapter(new DatabaseSync(":memory:") as never));
    await initializeSchema((cache as unknown as { db: IDatabaseAdapter }).db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "NC", config: {}, enabled: true });
  });
  afterEach(() => vi.restoreAllMocks());

  it("a full refresh keeps the rows of a kept address, in the window and its series master before it, and replaces the rest", async () => {
    const ws = NOW - 60 * DAY;
    const we = NOW + 400 * DAY;
    await cache.replaceEventWindow("a1", "cal1", ws, we, [
      ev("old-a", "/a.ics", NOW + DAY),
      ev("kept-master", "/k.ics", NOW - 900 * DAY, { recurrence: "FREQ=DAILY" }),
      ev("kept-1", "/k.ics", NOW + 2 * DAY, { seriesMaster: "kept-master" }),
    ]);
    await cache.replaceEventWindow("a1", "cal1", ws, we, [ev("new-a", "/a.ics", NOW + 3 * DAY)], ["/k.ics"]);
    const all = await (cache as unknown as { db: IDatabaseAdapter }).db.query<{ uid: string }>(`SELECT uid FROM pim_events ORDER BY uid`);
    expect(all.map((r) => r.uid)).toEqual(["kept-1", "kept-master", "new-a"]);
    // Without the address the series goes as before.
    await cache.replaceEventWindow("a1", "cal1", ws, we, [ev("new-a", "/a.ics", NOW + 3 * DAY)]);
    const after = await (cache as unknown as { db: IDatabaseAdapter }).db.query<{ uid: string }>(`SELECT uid FROM pim_events ORDER BY uid`);
    expect(after.map((r) => r.uid)).toEqual(["new-a"]);
  });

  it("a cycle hands the kept addresses of a full pull to the cache, and its signal is aborted when the worker stops", async () => {
    await cache.replaceEventWindow("a1", "cal1", NOW - 60 * DAY, NOW + 400 * DAY, [ev("kept", "/k.ics", NOW + DAY)]);
    let signal: AbortSignal | undefined;
    const target: IPimTarget = {
      provider: "caldav",
      listCalendars: async () => [{ id: "cal1", name: "Privat" }],
      pullEvents: async (_c: string, _s: number, _e: number, options?: { signal?: AbortSignal }) => ((signal = options?.signal), { events: [ev("fresh", "/f.ics", NOW + 2 * DAY)], keptHrefs: ["/k.ics"] }),
      listTaskLists: async () => [],
      pullTasks: async () => ({ tasks: [] }),
      createEvent: async () => ({}) as never,
      updateEvent: async () => ({}),
      deleteEvent: async () => {},
      createTask: async () => ({}) as never,
      updateTask: async () => ({}),
      deleteTask: async () => {},
    } as unknown as IPimTarget;
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    await worker.triggerImmediate();
    expect((await cache.listEvents(NOW - DAY, NOW + 30 * DAY)).map((e) => e.uid).sort()).toEqual(["fresh", "kept"]);
    expect(signal?.aborted).toBe(false);
    worker.stop();
    expect(signal?.aborted).toBe(true);
  });

  it("an account removed while its calendars were read gets nothing written", async () => {
    let release: () => void = () => {};
    const target = {
      provider: "caldav",
      listCalendars: async () => [{ id: "cal1", name: "Privat" }],
      pullEvents: async () => {
        await new Promise<void>((resolve) => (release = resolve));
        return { events: [ev("late", "/l.ics", NOW + DAY)] };
      },
      listTaskLists: async () => [],
      pullTasks: async () => ({ tasks: [] }),
    } as unknown as IPimTarget;
    const worker = new PimWorker({ cache, buildTarget: async () => target, now: () => NOW });
    const cycle = worker.triggerImmediate();
    await vi.waitFor(() => expect(release).not.toBe(undefined));
    for (let i = 0; i < 20; i++) await flush();
    await cache.deleteAccount("a1");
    release();
    await cycle;
    const rows = await (cache as unknown as { db: IDatabaseAdapter }).db.query<{ uid: string }>(`SELECT uid FROM pim_events`);
    expect(rows).toEqual([]);
  });
});

describe("the oracle: with the worker against without", () => {
  // One child process per device zone; in each, every object of the corpus
  // through a real `worker_threads` worker and on its own thread.
  it.each(["Europe/Berlin", "Pacific/Kiritimati", "America/St_Johns", "Etc/GMT+12"])("gives the same rows, cuts and errors in %s", (tz) => {
    const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/caldav-expansion-oracle.ts", import.meta.url))], { encoding: "utf8", timeout: 240_000, env: { ...process.env, TZ: tz } });
    expect(run.status, run.stderr).toBe(0);
    const out = JSON.parse(run.stdout) as { tz: string; objects: number; rows: number; alike: number; differ: string[] };
    expect(out.tz).toBe(tz);
    expect(out.rows).toBeGreaterThan(1_000);
    expect(out.differ).toEqual([]);
    expect(out.alike).toBe(out.objects);
  }, 250_000);
});

describe("what the expander is asked for", () => {
  // Read from the source: the expander is called only where a pull reads,
  // where `isStill` compares and where objects are read again by address or UID, and `expandIcsEvents` runs on this thread only
  // for Plainva's own draft. What a write sends is built on this thread from
  // the object it read, never from rows the expander gave.
  it("is called only in pullEvents, pullEventsDelta, isStill, readEventObjects and lookUpEvents; expandIcsEvents only in expandEventDraft and expandOne", async () => {
    const ts = (await import("typescript")).default;
    const { readFileSync } = await import("node:fs");
    const callers = (file: string, isCall: (call: import("typescript").CallExpression) => boolean) => {
      const source = ts.createSourceFile(file, readFileSync(fileURLToPath(new URL(file, import.meta.url)), "utf8"), ts.ScriptTarget.Latest, true);
      const found: string[] = [];
      const visit = (node: import("typescript").Node, owner: string) => {
        let here = owner;
        if ((ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) && node.name) here = node.name.getText(source);
        if (ts.isCallExpression(node) && isCall(node)) found.push(here);
        ts.forEachChild(node, (child) => visit(child, here));
      };
      visit(source, "<top>");
      return [...new Set(found)].sort();
    };
    const expanderCall = (call: import("typescript").CallExpression) => ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === "expand" && call.expression.expression.getText().includes("expander");
    const directCall = (call: import("typescript").CallExpression) => ts.isIdentifier(call.expression) && call.expression.text === "expandIcsEvents";
    expect(callers("../src/pim/CalDavPimTarget.ts", expanderCall)).toEqual(["isStill", "lookUpEvents", "pullEvents", "pullEventsDelta", "readEventObjects"]);
    expect(callers("../src/pim/CalDavPimTarget.ts", directCall)).toEqual(["expandEventDraft"]);
    expect(callers("../src/pim/caldavExpansion.ts", directCall)).toEqual(["expandOne"]);
  });
});
