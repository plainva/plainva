import { currentNoteBudget, mayReachABudget, readAsTextParts, type BoundedRange } from "@plainva/core";
import { logDiagnostic } from "../services/diagnosticsLog";

/** What of the note is read as text, and what of that is not read for its links at all (`readAsTextParts`). */
export interface ReadAsTextState {
  ranges: readonly BoundedRange[];
  unread: readonly BoundedRange[];
}

/** A scan asked of the worker (`readAsTextWorker.ts`). */
export interface ReadAsTextRequest {
  id: number;
  text: string;
  previous?: readonly BoundedRange[];
  budget: number;
}

/** Its answer: the scan, or the error it met. */
export type ReadAsTextReply = { id: number; ranges: readonly BoundedRange[]; unread: readonly BoundedRange[] } | { id: number; error: string };

/**
 * The scan of the whole note on the editor's own thread: when the note opens, and wherever a thread of its own cannot
 * be had (a test, a WebView without module workers). A scan after an edit hands the stretches it replaces along
 * (`readAsTextParts` with `previous`): the blocks read as text stay text within a tenth under the note's budget.
 */
export function scanHere(text: string, previous?: readonly BoundedRange[]): ReadAsTextState {
  const { ranges } = readAsTextParts(text, undefined, previous);
  // What is not read follows what the index reads — the text alone, no blocks held while typing (review of L14,
  // 2026-11-26): the notice "its links are not read" says what the index does, the drawing what the editor holds.
  const { unread } = readAsTextParts(text);
  return { ranges, unread };
}

/** A scanner of the notes of one editor: on a thread of its own where it can be had. */
export interface NoteScanner {
  /**
   * The scan of `text`: at once where it runs here, later where it runs on its thread — `null` there for a scan a
   * later one replaced before it ran.
   */
  scan(text: string, previous?: readonly BoundedRange[]): ReadAsTextState | Promise<ReadAsTextState | null>;
  dispose(): void;
}

interface WorkerLike {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  postMessage(message: ReadAsTextRequest): void;
  terminate(): void;
}

/** Starts the worker — a file of the app, bundled by both shells from here; `null` where none can be had. */
export function spawnReadAsTextWorker(): WorkerLike | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./readAsTextWorker.ts", import.meta.url), { type: "module", name: "plainva-read-as-text" }) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

/** The least a worker is given to answer a scan before the editor stops it and starts another (`noteScanner`). */
export const SCAN_DEADLINE_MS = 30_000;

/** Whether a fall back to the editor's thread, and a worker started anew, were said in the diagnostics already: each once a session, with no content. */
let fallBackSaid = false;
let restartSaid = false;

/** For tests: the diagnostics lines may be said again. */
export function resetScanFallBackNotice(): void {
  fallBackSaid = false;
  restartSaid = false;
}

/** A scan the worker did not answer in time: the stretches read as text so far, and the whole note reported unread. */
function unanswered(text: string, previous?: readonly BoundedRange[]): ReadAsTextState {
  return { ranges: previous ?? [], unread: text.length > 0 ? [{ from: 0, to: text.length }] : [] };
}

/** What a scanner needs besides its worker: a clock and timers, swapped in tests. */
export interface ScannerClock {
  now(): number;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

const realClock: ScannerClock = {
  now: () => (typeof performance !== "undefined" ? performance.now() : Date.now()),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

/**
 * The scanner: on a worker where `spawn` gives one, here otherwise. One scan at a time; a later one waits for the
 * one running and replaces any that waited before it (only the newest text counts).
 *
 * A worker that does not answer within its deadline (`SCAN_DEADLINE_MS`, or ten times its slowest answer so far) is
 * stopped, and the next scan starts another, with twice the deadline (review of L14, round nine, F-2). This thread
 * never scans what the worker did not finish in time: those are the notes a scan takes longest, and here it would
 * hold the editor's thread, on the phone until the system says the app does not respond (round ten, F-2). The scan
 * missed gives the stretches read as text so far and reports the whole note unread — nothing is missing without a
 * word — unless a later one waited, which goes to the new worker.
 *
 * A worker that fails to load or answers with an error is stopped, and the scans go to this thread from then on, the
 * newest of those asked only, once, as where no worker can be had — in an editor whose worker never missed a
 * deadline. Once one did, this thread scans nothing on any way: a scan with no worker to run it, or one whose new
 * worker failed, gives the stretches so far and the whole note reported unread, and the next scan tries a worker
 * again (round ten, F-2). The diagnostics say either once a session, with no content. A note the budget can never reach (`mayReachABudget`) is scanned here at once — its scan is that check
 * alone — and starts no worker (F-3: a worker and a copy of the text for every note).
 */
export function noteScanner(spawn: () => WorkerLike | null = spawnReadAsTextWorker, clock: ScannerClock = realClock): NoteScanner {
  let worker: WorkerLike | null | undefined;
  let nextId = 1;
  type Job = { text: string; previous?: readonly BoundedRange[]; resolve: (state: ReadAsTextState | null) => void };
  let running: (Job & { id: number; sent: number }) | null = null;
  let waiting: Job | null = null;
  let timer: unknown = null;
  let slowest = 0;
  let deadline = SCAN_DEADLINE_MS;
  /** Whether a worker of this editor missed a deadline: from then on this thread scans nothing. */
  let missedOnce = false;
  /** A scan no worker answers: here where no worker ever missed, else the stretches so far and the note unread. */
  const without = (text: string, previous?: readonly BoundedRange[]): ReadAsTextState => (missedOnce ? unanswered(text, previous) : scanHere(text, previous));
  const say = (why: string) => {
    // After a missed deadline nothing goes to this thread: there is no fall back to say.
    if (fallBackSaid || missedOnce) return;
    fallBackSaid = true;
    logDiagnostic("read-as-text", `the editor's scan runs on its own thread from now on: the worker ${why}`);
  };
  const send = (job: Job) => {
    running = { id: nextId++, sent: clock.now(), ...job };
    const id = running.id;
    const wait = Math.max(deadline, 10 * slowest);
    timer = clock.setTimeout(() => {
      if (running?.id === id) missed(wait);
    }, wait);
    worker!.postMessage({ id, text: job.text, previous: job.previous, budget: currentNoteBudget() });
  };
  /** The worker did not answer in `wait` ms: stopped, nothing scanned here, the next scan on a new worker. */
  const missed = (wait: number) => {
    timer = null;
    if (!restartSaid) {
      restartSaid = true;
      logDiagnostic("read-as-text", `the editor's scan worker did not answer in ${Math.round(wait / 1000)} s; it is started anew, and the note is reported as not read for its links until a scan answers`);
    }
    worker?.terminate();
    worker = undefined;
    missedOnce = true;
    deadline = 2 * wait;
    const late = running!;
    running = null;
    if (!waiting) {
      late.resolve(unanswered(late.text, late.previous));
      return;
    }
    const next = waiting;
    waiting = null;
    late.resolve(null);
    if (started()) send(next);
    else next.resolve(without(next.text, next.previous));
  };
  /** The worker failed: stopped, and the newest scan asked runs here, once (the others are replaced by it). */
  const fallBack = () => {
    if (timer !== null) clock.clearTimeout(timer);
    timer = null;
    worker?.terminate();
    // After a missed deadline the next scan tries a worker again; before one, this thread scans from now on.
    worker = missedOnce ? undefined : null;
    const newest = waiting ?? running;
    if (running && running !== newest) running.resolve(null);
    running = null;
    waiting = null;
    if (newest) newest.resolve(without(newest.text, newest.previous));
  };
  const started = (): WorkerLike | null => {
    if (worker !== undefined) return worker;
    worker = spawn();
    // After a missed deadline a worker that cannot be started now is asked for again at the next scan.
    if (!worker && missedOnce) {
      worker = undefined;
      return null;
    }
    if (worker) {
      worker.onmessage = (event) => {
        const reply = event.data as ReadAsTextReply;
        if (!running || !reply || reply.id !== running.id) return;
        if (timer !== null) clock.clearTimeout(timer);
        timer = null;
        if ("error" in reply) {
          say("threw");
          fallBack();
          return;
        }
        const done = running;
        slowest = Math.max(slowest, clock.now() - done.sent);
        running = null;
        done.resolve({ ranges: reply.ranges, unread: reply.unread });
        if (waiting) {
          const next = waiting;
          waiting = null;
          send(next);
        }
      };
      worker.onerror = () => {
        say("failed to load or threw");
        fallBack();
      };
    } else if (typeof Worker !== "undefined") say("could not be started");
    return worker;
  };
  return {
    scan(text, previous) {
      if (!mayReachABudget(text, undefined, previous)) return scanHere(text, previous);
      if (!started()) return without(text, previous);
      return new Promise<ReadAsTextState | null>((resolve) => {
        if (running) {
          // A scan that waited before is replaced: its text is older than this one.
          waiting?.resolve(null);
          waiting = { text, previous, resolve };
        } else send({ text, previous, resolve });
      });
    },
    dispose() {
      if (timer !== null) clock.clearTimeout(timer);
      timer = null;
      worker?.terminate();
      worker = null;
    },
  };
}
