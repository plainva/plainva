/**
 * Expanding CalDAV objects off the main thread (`caldav-entfaltung-worker`).
 *
 * `expandIcsEvents` is synchronous, and an object ical.js takes long over
 * holds whatever thread it runs on. The work budget (`withMeteredIcal`,
 * `EXPANSION_WORK_LIMIT`) bounds the shapes that are known; a worker with a
 * deadline bounds the rest. A pull hands its objects to a `CalDavExpander`:
 *
 * - `inThreadExpander` expands here, as every pull did before. Tests and the
 *   targets of account checks use it, and it is the fall back where no
 *   worker can be had.
 * - `workerExpander` sends the objects to a worker in bundles of
 *   `EXPANSION_BUNDLE` and reads the answers one object at a time.
 *
 * The rules of `workerExpander` (measured in `Performance_Notes.md`,
 * "Expanding CalDAV objects off the main thread", 2026-12-27):
 *
 * - **Bundles, answers as text.** One object per message cost up to +49 % on a
 *   full pull; 50 per message with every answer as one JSON text cost +4 % to
 *   +14 %. The worker answers each object as soon as it is done, so a bundle
 *   is never waited for as a whole.
 * - **A deadline per object.** It runs from the object's start: the bundle's
 *   start, or the answer before it. It is `EXPANSION_DEADLINE_MS`, or ten times
 *   the slowest answer of the session, whichever is more. A calendar full of
 *   heavy but legitimate series therefore loses no time to deadlines, however
 *   large its bundles.
 * - **Overdue only after a run of its own.** When a deadline passes, the
 *   worker is stopped, and the object it was on runs once more alone, in a new
 *   worker, with twice the deadline. Only an object that misses that too is
 *   `overdue`; the others of its bundle go on in the new worker. The least
 *   deadline is not raised after a miss, so every object that hangs costs the
 *   same bounded time (three deadlines), not twice the one before. This thread
 *   never expands an object after a worker missed a deadline: those are the
 *   objects that would hold it (lesson of L14, round ten).
 * - **Only time the app ran counts.** `performance.now()` and timers keep
 *   running while the app is suspended and the device is awake (WebKit:
 *   `mach_absolute_time`; Chromium on Android: `CLOCK_MONOTONIC`). A heartbeat
 *   on this thread counts the time since the last beat only while the page is
 *   visible and the beat came on time (`EXPANSION_BEAT_GAP_MS`); a deadline
 *   passes on counted time alone. Limit, named: while the app is hidden,
 *   an object that hangs holds its pull until the app is shown again.
 * - **Remembered for the session.** An object found overdue is not sent again
 *   with the same address and ETag for `FULL_REFRESH_MAX_AGE_MS`; a changed
 *   object (new ETag) is tried at once.
 * - **A job is only data.** `CalDavExpandJob` carries the object's text, its
 *   calendar, address, ETag and window; no credentials, no account.
 */
import { FULL_REFRESH_MAX_AGE_MS } from "./eventCursor.js";
import { expandIcsEvents, type SeriesExpansionCut } from "./CalDavPimTarget.js";
import type { PimEvent } from "./types.js";

/** One object to expand: exactly what `expandIcsEvents` reads, and nothing else (no credentials). */
export interface CalDavExpandJob {
  ics: string;
  calendarId: string;
  href: string;
  etag?: string;
  rangeStartTs: number;
  rangeEndTs: number;
  /** The device zone the pull reads floating times in, recorded on the rows (`wallZone`; anker-nach-zonenwechsel). */
  zone?: string;
}

/** What became of one object. */
export type CalDavExpandResult =
  | { rows: PimEvent[]; cuts: SeriesExpansionCut[] }
  /** It could not be read, as a pull's "skipping unparseable object". */
  | { error: string }
  /** It was not expanded in time, in a run of its own: not read in this pull. */
  | { overdue: true };

export interface CalDavExpander {
  /** One result per job, in the same order. Rejects with an `AbortError` once `signal` is aborted; jobs not begun are dropped. */
  expand(jobs: readonly CalDavExpandJob[], signal?: AbortSignal): Promise<CalDavExpandResult[]>;
}

/** The keys a job may have: the guard against anything else (an account, a password) reaching a worker. */
export const EXPAND_JOB_KEYS: readonly (keyof CalDavExpandJob)[] = ["ics", "calendarId", "href", "etag", "rangeStartTs", "rangeEndTs", "zone"];

/** One object expanded on this thread. */
export function expandOne(job: CalDavExpandJob): CalDavExpandResult {
  const cuts: SeriesExpansionCut[] = [];
  try {
    const rows = expandIcsEvents(job.ics, job.calendarId, job.href, job.etag, job.rangeStartTs, job.rangeEndTs, (c) => void cuts.push(c), undefined, job.zone);
    return { rows, cuts };
  } catch (error) {
    return { error: String((error as Error)?.message ?? error).slice(0, 300) };
  }
}

const abortError = (): Error => {
  const error = new Error("the expansion was stopped");
  error.name = "AbortError";
  return error;
};

/** Every object on this thread, one after the other: what a pull did before the worker. */
export const inThreadExpander: CalDavExpander = {
  async expand(jobs, signal) {
    const results: CalDavExpandResult[] = [];
    for (const job of jobs) {
      if (signal?.aborted) throw abortError();
      results.push(expandOne(job));
    }
    return results;
  },
};

// ---- the answer as text

/**
 * JSON keeps less than `structuredClone`: it drops a key whose value is
 * `undefined` (an array entry becomes `null`), writes `NaN`, `Infinity` and
 * `-0` as `null` or `0`, and turns a `Date` into a string. A row read back
 * must be the row the worker made, key for key: a key that is present but
 * `undefined` and one that is missing are told apart (`"k" in row`). So each
 * of these is written as a tagged object (`{ "\u0000": … }`) and decoded
 * after the parse; a row of plain strings, numbers and booleans costs nothing
 * extra.
 */
const TAG = "\u0000";

function encodeValue(_key: string, value: unknown): unknown {
  if (value === undefined) return { [TAG]: "u" };
  if (typeof value === "number") {
    if (Number.isNaN(value)) return { [TAG]: "nan" };
    if (value === Infinity) return { [TAG]: "inf" };
    if (value === -Infinity) return { [TAG]: "-inf" };
    if (Object.is(value, -0)) return { [TAG]: "-0" };
  }
  return value;
}

/** The text of one result (`decodeExpandResult` reads it back exactly). */
export function encodeExpandResult(result: CalDavExpandResult): string {
  // `Date#toJSON` runs before the replacer sees the value: the date is caught on its holder.
  return JSON.stringify(result, function (this: Record<string, unknown>, key, value) {
    const raw = this[key];
    if (raw instanceof Date) return { [TAG]: "d", v: raw.getTime() };
    return encodeValue(key, value);
  });
}

function decodeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) value[i] = decodeValue(value[i]);
    return value;
  }
  const record = value as Record<string, unknown>;
  if (Object.prototype.hasOwnProperty.call(record, TAG)) {
    switch (record[TAG]) {
      case "u": return undefined;
      case "nan": return NaN;
      case "inf": return Infinity;
      case "-inf": return -Infinity;
      case "-0": return -0;
      case "d": return new Date(record.v as number);
    }
  }
  // Assigned one by one, so a decoded `undefined` stays a key that is present.
  for (const key of Object.keys(record)) record[key] = decodeValue(record[key]);
  return record;
}

export function decodeExpandResult(text: string): CalDavExpandResult {
  return decodeValue(JSON.parse(text)) as CalDavExpandResult;
}

// ---- the worker's side

/** From this thread to the worker: a bundle of jobs. */
export interface ExpansionRequest {
  bundle: number;
  jobs: CalDavExpandJob[];
}
/** From the worker: `ready` once it runs, then one answer per job of a bundle, in order. */
export type ExpansionReply = { ready: true } | { bundle: number; index: number; text: string };

/** What a worker does with a bundle: each job expanded and answered at once, as text. */
export function serveExpansionRequest(request: ExpansionRequest, post: (reply: ExpansionReply) => void): void {
  if (!request || typeof request.bundle !== "number" || !Array.isArray(request.jobs)) return;
  request.jobs.forEach((job, index) => post({ bundle: request.bundle, index, text: encodeExpandResult(expandOne(job)) }));
}

// ---- this thread's side

/** The least an object is given before its worker is stopped (`workerExpander`). */
export const EXPANSION_DEADLINE_MS = 5_000;
/** Objects per message to the worker. */
export const EXPANSION_BUNDLE = 50;
/** How often the heartbeat beats while a bundle is out. */
export const EXPANSION_BEAT_MS = 250;
/** A beat later than this after the one before says the app did not run in between: that time does not count. */
export const EXPANSION_BEAT_GAP_MS = 1_000;

/** A worker as `workerExpander` uses it: the shells give a Web Worker, the tests a fake or `worker_threads`. */
export interface ExpansionWorker {
  postMessage(request: ExpansionRequest): void;
  onmessage: ((event: { data: ExpansionReply }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  terminate(): void;
}

/** Time and visibility as `workerExpander` reads them; swapped in tests. */
export interface ExpansionClock {
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
  /** Whether the app is shown (`document.visibilityState`); a worker or a test without a page says true. */
  visible(): boolean;
}

export interface WorkerExpanderOptions {
  /** A new worker, or null where none can be had. */
  spawn: () => ExpansionWorker | null;
  clock?: ExpansionClock;
  /** A line for the diagnostics log; no address, no title. */
  onDiagnostic?: (line: string) => void;
  /** For tests: objects per message and the least deadline. */
  bundle?: number;
  deadlineMs?: number;
}

const realClock: ExpansionClock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  visible: () => {
    const doc = (globalThis as { document?: { visibilityState?: string } }).document;
    return !doc || doc.visibilityState !== "hidden";
  },
};

interface Request {
  jobs: readonly CalDavExpandJob[];
  results: (CalDavExpandResult | undefined)[];
  signal?: AbortSignal;
  resolve: (results: CalDavExpandResult[]) => void;
  reject: (error: unknown) => void;
  onAbort?: () => void;
}

/**
 * The expander with a worker. One worker for every target of the session;
 * requests run one after the other, in the order they came.
 */
export function workerExpander(options: WorkerExpanderOptions): CalDavExpander {
  const clock = options.clock ?? realClock;
  const bundleSize = Math.max(1, options.bundle ?? EXPANSION_BUNDLE);
  const say = options.onDiagnostic ?? (() => {});
  /** Not raised after a miss: each object that hangs costs the same bounded time, not twice the one before. */
  const deadline = options.deadlineMs ?? EXPANSION_DEADLINE_MS;
  /** The slowest answer so far, in counted time. */
  let slowest = 0;
  /** Whether a worker missed a deadline: from then on nothing runs on this thread. */
  let missedOnce = false;
  /** Where no worker can be had (none offered, or it failed to load before any deadline was missed): this thread. */
  let here = false;
  const overdueSeen = new Map<string, number>();
  const said = new Set<string>();
  const sayOnce = (key: string, line: string) => {
    if (said.has(key)) return;
    said.add(key);
    say(line);
  };

  let worker: ExpansionWorker | null = null;
  let ready = false;
  const queue: Request[] = [];
  let current: Request | null = null;

  // What is out at the worker.
  let bundleId = 0;
  let out: { bundle: number; start: number; count: number; answered: number; alone: boolean; wait: number } | null = null;
  // Counted time: the heartbeat adds the time since the beat before, while the app runs.
  let counted = 0;
  let lastBeat = 0;
  let objectFrom = 0;
  let beat: unknown = null;

  const rememberKey = (job: CalDavExpandJob) => `${job.href}\u0000${job.etag ?? ""}`;
  const remembered = (job: CalDavExpandJob) => {
    const at = overdueSeen.get(rememberKey(job));
    if (at === undefined) return false;
    if (Date.now() - at < FULL_REFRESH_MAX_AGE_MS) return true;
    overdueSeen.delete(rememberKey(job));
    return false;
  };

  const countNow = () => {
    const t = clock.now();
    const gap = t - lastBeat;
    if (gap > 0 && gap <= EXPANSION_BEAT_GAP_MS && clock.visible()) counted += gap;
    lastBeat = t;
    return counted;
  };
  const stopBeat = () => {
    if (beat !== null) clock.clearTimeout(beat);
    beat = null;
  };
  const startBeat = () => {
    stopBeat();
    const tick = () => {
      beat = null;
      if (!out) return;
      if (countNow() - objectFrom >= out.wait) {
        missed();
        return;
      }
      beat = clock.setTimeout(tick, EXPANSION_BEAT_MS);
    };
    beat = clock.setTimeout(tick, EXPANSION_BEAT_MS);
  };

  const dropWorker = () => {
    stopBeat();
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
    }
    worker = null;
    ready = false;
    out = null;
  };

  const spawnWorker = (): boolean => {
    let made: ExpansionWorker | null;
    try {
      made = options.spawn();
    } catch {
      made = null;
    }
    if (!made) return false;
    worker = made;
    ready = false;
    made.onmessage = (event) => onReply(event.data);
    made.onerror = () => onFailure();
    return true;
  };

  const finish = (request: Request) => {
    if (request.onAbort) request.signal?.removeEventListener("abort", request.onAbort);
    current = null;
    request.resolve(request.results as CalDavExpandResult[]);
    next();
  };

  /** The first job of the current request not answered yet, or -1. */
  const firstOpen = (request: Request) => request.results.findIndex((r) => r === undefined);

  const sendFrom = (request: Request, start: number, alone: boolean) => {
    if (!worker && !spawnWorker()) {
      // No worker now: this thread before any missed deadline, else nothing.
      if (!missedOnce) {
        here = true;
        sayOnce("here", "caldav: series are expanded on the main thread (no worker could be started)");
        runHere(request);
        return;
      }
      for (let i = start; i < request.jobs.length; i++) if (request.results[i] === undefined) request.results[i] = { overdue: true };
      sayOnce("no-worker", "caldav: an object was not expanded (no worker could be started after a missed deadline)");
      finish(request);
      return;
    }
    let count = 0;
    const jobs: CalDavExpandJob[] = [];
    for (let i = start; i < request.jobs.length && count < (alone ? 1 : bundleSize); i++, count++) {
      const job = request.jobs[i]!;
      // A bundle ends before an object remembered as overdue: `advance` marks it and goes on behind it, so it is not
      // sent again with the same ETag for the hour wherever it stands in a request (review 2026-12-28, F2).
      if (count > 0 && remembered(job)) break;
      jobs.push(EXPAND_JOB_KEYS.reduce((copy, key) => (job[key] !== undefined ? { ...copy, [key]: job[key] } : copy), {} as CalDavExpandJob));
    }
    const wait = (alone ? 2 : 1) * Math.max(deadline, 10 * slowest);
    out = { bundle: ++bundleId, start, count: jobs.length, answered: 0, alone, wait };
    lastBeat = clock.now();
    objectFrom = counted;
    startBeat();
    worker!.postMessage({ bundle: out.bundle, jobs });
  };

  const runHere = (request: Request) => {
    for (let i = 0; i < request.jobs.length; i++) {
      if (request.signal?.aborted) return abort(request);
      if (request.results[i] === undefined) request.results[i] = expandOne(request.jobs[i]!);
    }
    finish(request);
  };

  /** Sends the next jobs of the current request: those not answered yet, skipping the ones remembered as overdue. */
  const advance = (request: Request) => {
    for (;;) {
      const open = firstOpen(request);
      if (open < 0) return finish(request);
      const job = request.jobs[open]!;
      if (!remembered(job)) return sendFrom(request, open, false);
      request.results[open] = { overdue: true };
    }
  };

  const onReply = (reply: ExpansionReply) => {
    if (!reply || typeof reply !== "object") return;
    if ("ready" in reply) {
      ready = true;
      return;
    }
    ready = true;
    const request = current;
    if (!request || !out || reply.bundle !== out.bundle || reply.index !== out.answered) return;
    const took = countNow() - objectFrom;
    slowest = Math.max(slowest, took);
    objectFrom = counted;
    let result: CalDavExpandResult;
    try {
      result = decodeExpandResult(reply.text);
    } catch {
      result = { error: "the worker's answer could not be read" };
    }
    request.results[out.start + out.answered] = result;
    out.answered++;
    if (out.answered < out.count) return;
    stopBeat();
    out = null;
    advance(request);
  };

  /** The object the worker is on did not answer in its time. */
  const missed = () => {
    const request = current!;
    const was = out!;
    const index = was.start + was.answered;
    const loaded = ready;
    dropWorker();
    if (!loaded && !missedOnce) {
      // A worker that never ran says nothing about the object: no worker, this thread.
      here = true;
      sayOnce("here", "caldav: series are expanded on the main thread (the worker did not start)");
      runHere(request);
      return;
    }
    missedOnce = true;
    if (!was.alone) {
      sayOnce("restart", "caldav: the expansion worker did not answer in time; the object runs once more alone");
      sendFrom(request, index, true);
      return;
    }
    request.results[index] = { overdue: true };
    overdueSeen.set(rememberKey(request.jobs[index]!), Date.now());
    if (overdueSeen.size > 1_000) overdueSeen.delete(overdueSeen.keys().next().value as string);
    sayOnce(`overdue:${rememberKey(request.jobs[index]!)}`, "caldav: an object was not expanded in time (worker deadline)");
    advance(request);
  };

  /** The worker failed (it did not load, or it stopped on a job). */
  const onFailure = () => {
    const request = current;
    const was = out;
    const loaded = ready;
    dropWorker();
    if (!request || !was) return;
    if (!loaded && !missedOnce) {
      here = true;
      sayOnce("here", "caldav: series are expanded on the main thread (the worker failed to load)");
      runHere(request);
      return;
    }
    const index = was.start + was.answered;
    if (!was.alone) {
      sendFrom(request, index, true);
      return;
    }
    request.results[index] = { error: "the expansion worker stopped on this object" };
    advance(request);
  };

  const abort = (request: Request) => {
    if (current === request) {
      dropWorker();
      current = null;
    } else {
      const at = queue.indexOf(request);
      if (at >= 0) queue.splice(at, 1);
    }
    if (request.onAbort) request.signal?.removeEventListener("abort", request.onAbort);
    request.reject(abortError());
    if (!current) next();
  };

  const next = () => {
    if (current) return;
    const request = queue.shift();
    if (!request) {
      // Idle: the worker stays (ical.js is loaded once a session); a stopped one is started anew when needed.
      return;
    }
    current = request;
    if (here) return runHere(request);
    advance(request);
  };

  return {
    expand(jobs, signal) {
      if (signal?.aborted) return Promise.reject(abortError());
      if (jobs.length === 0) return Promise.resolve([]);
      return new Promise<CalDavExpandResult[]>((resolve, reject) => {
        const request: Request = { jobs, results: new Array(jobs.length).fill(undefined), signal, resolve, reject };
        if (signal) {
          request.onAbort = () => abort(request);
          signal.addEventListener("abort", request.onAbort, { once: true });
        }
        queue.push(request);
        next();
      });
    },
  };
}
