import { currentNoteBudget, readAsTextParts, type BoundedRange } from "@plainva/core";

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

/**
 * The scanner: on a worker where `spawn` gives one, here otherwise. One scan at a time; a later one waits for the
 * one running and replaces any that waited before it (only the newest text counts). A worker that fails hands every
 * scan, the one failing included, to this thread from then on.
 */
export function noteScanner(spawn: () => WorkerLike | null = spawnReadAsTextWorker): NoteScanner {
  let worker: WorkerLike | null | undefined;
  let nextId = 1;
  type Job = { text: string; previous?: readonly BoundedRange[]; resolve: (state: ReadAsTextState | null) => void };
  let running: (Job & { id: number }) | null = null;
  let waiting: Job | null = null;
  const send = (job: Job) => {
    running = { id: nextId++, ...job };
    worker!.postMessage({ id: running.id, text: job.text, previous: job.previous, budget: currentNoteBudget() });
  };
  const fallBack = () => {
    worker?.terminate();
    worker = null;
    for (const job of [running, waiting]) if (job) job.resolve(scanHere(job.text, job.previous));
    running = null;
    waiting = null;
  };
  const started = (): WorkerLike | null => {
    if (worker !== undefined) return worker;
    worker = spawn();
    if (worker) {
      worker.onmessage = (event) => {
        const reply = event.data as ReadAsTextReply;
        if (!running || !reply || reply.id !== running.id) return;
        if ("error" in reply) {
          fallBack();
          return;
        }
        const done = running;
        running = null;
        done.resolve({ ranges: reply.ranges, unread: reply.unread });
        if (waiting) {
          const next = waiting;
          waiting = null;
          send(next);
        }
      };
      worker.onerror = () => fallBack();
    }
    return worker;
  };
  return {
    scan(text, previous) {
      if (!started()) return scanHere(text, previous);
      return new Promise<ReadAsTextState | null>((resolve) => {
        if (running) {
          // A scan that waited before is replaced: its text is older than this one.
          waiting?.resolve(null);
          waiting = { text, previous, resolve };
        } else send({ text, previous, resolve });
      });
    },
    dispose() {
      worker?.terminate();
      worker = null;
    },
  };
}
