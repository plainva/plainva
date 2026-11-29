/**
 * Loading a part of the app's own bundle on demand (package B1b, the rest of L5): one place that bounds how long a
 * load may take and says, in the app's words, that it failed.
 *
 * Before, a load that failed reached the person as the browser's own sentence ("Failed to fetch dynamically imported
 * module …"), untranslated, and a load that hung — a WebView that never answered — had no end: the surface waited in
 * its fallback for ever, and a send that waited for the word diff did nothing, the second time too.
 *
 * Every part drawn through `lazyPart` loads through `loadPart`, and so does any load a step waits for (the suggestion
 * mode's word diff). A load that has not settled after `PART_LOAD_TIMEOUT_MS` fails as a `PartLoadError`, and so
 * does one that failed; `errorText` and the `AreaBoundary` show both with the app's own text, and the next mount or
 * step loads again. Nothing is written while a load is outstanding: a step that needs the part waits for it, or fails
 * before it writes (Performance_Notes.md, "What is written never depends on whether a chunk has loaded").
 */

/**
 * How long one load of a part may take. The parts are files of the app's own bundle on the device's disk: a load
 * takes tens of milliseconds there (Performance_Notes.md, "First use of a part loaded on demand"). 20 s is far beyond
 * a slow device and still an end the person sees.
 */
export const PART_LOAD_TIMEOUT_MS = 20_000;

/** A part of the app's bundle that could not be loaded: it failed, or it did not arrive in time. */
export class PartLoadError extends Error {
  readonly reason: "failed" | "timeout";
  constructor(reason: "failed" | "timeout", cause?: unknown) {
    super(reason === "timeout" ? `part load timed out after ${PART_LOAD_TIMEOUT_MS} ms` : `part load failed: ${causeText(cause)}`, { cause });
    this.name = "PartLoadError";
    this.reason = reason;
  }
}

function causeText(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  return typeof cause === "string" ? cause : String(cause);
}

/**
 * The browsers' own sentences for a module that could not be fetched (Chromium/WebView2, WebKit, Firefox): a load
 * that did not go through `loadPart` is still recognised where its failure is shown.
 */
const BROWSER_LOAD_FAILURES = [
  "Failed to fetch dynamically imported module",
  "Importing a module script failed",
  "error loading dynamically imported module",
  "Unable to preload CSS",
  // Our own sentences, when a `PartLoadError` reached a place as text (the core's sync status carries messages).
  "part load timed out after",
  "part load failed:",
];

/** Whether `error` is a part of the bundle that could not be loaded — ours, or the browser's own message for it. */
export function isPartLoadFailure(error: unknown): boolean {
  if (error instanceof PartLoadError) return true;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  return BROWSER_LOAD_FAILURES.some((sentence) => message.includes(sentence));
}

/**
 * A timer that fires this much later than it was set for was held back: the main thread was busy (a very large note
 * read in) or the device slept. That time does not count as waiting (review of B1b, round 3).
 */
export const PART_LOAD_LATE_MS = 250;

/**
 * However often the wait starts anew, a load that has not arrived this long after it began ends (review of B1b,
 * round 4): a periodic task that holds the thread every time cannot keep a hanging load open for ever.
 */
export const PART_LOAD_MAX_MS = 120_000;

/**
 * Runs `load` (an `import()` of the app's own bundle) with an end: resolves with what it loaded, or rejects with a
 * `PartLoadError` when it failed or did not arrive within `timeoutMs` of time the app could react in. The end stops
 * the wait, not the load: nothing here is kept, and the next call loads again (the browser keeps a module it fetched,
 * so that one is quick).
 *
 * Only time the app could react in counts: a timer that fires `PART_LOAD_LATE_MS` or more after it was due (the main
 * thread was held, the device slept) starts the wait anew instead of ending it, up to `PART_LOAD_MAX_MS` after the
 * load began; and the end waits one turn more, so a module that arrived before the end runs is taken, not refused. A
 * module that arrives only after the end is too late.
 */
export function loadPart<T>(load: () => Promise<T>, options: { timeoutMs?: number; maxMs?: number } = {}): Promise<T> {
  const timeoutMs = options.timeoutMs ?? PART_LOAD_TIMEOUT_MS;
  const maxMs = options.maxMs ?? PART_LOAD_MAX_MS;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const began = Date.now();
    const arm = () => {
      const due = Date.now() + timeoutMs;
      timer = setTimeout(() => {
        if (settled) return;
        if (Date.now() - due >= PART_LOAD_LATE_MS && Date.now() - began < maxMs) {
          arm();
          return;
        }
        // One turn more before the end: a module whose answer arrived while this timer waited for its turn (as an
        // import does in a WebView: a task, not a microtask) is taken, never dropped.
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new PartLoadError("timeout"));
        }, 1);
      }, timeoutMs);
    };
    arm();
    let started: Promise<T>;
    try {
      started = load();
    } catch (error) {
      started = Promise.reject(error);
    }
    started.then(
      (value) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        if (timer !== null) clearTimeout(timer);
        reject(error instanceof PartLoadError ? error : new PartLoadError("failed", error));
      },
    );
  });
}

/** What lets a failed part load go, by its error (`lazyPart`): run by the boundary that showed it. */
const releases = new WeakMap<object, () => void>();

/** Ties `release` to `error`: the first boundary that shows the error runs it (`releaseShownLoadFailure`). */
export function releaseWhenShown(error: unknown, release: () => void): void {
  if (error !== null && typeof error === "object") releases.set(error, release);
}

/**
 * Called by a boundary once it has shown `error` (`componentDidCatch`, after React's own retry): a part whose load
 * failed loads anew at its next render — the reload, the dialog opened anew (review of B1b, round 2).
 */
export function releaseShownLoadFailure(error: unknown): void {
  if (error === null || typeof error !== "object") return;
  const release = releases.get(error);
  releases.delete(error);
  release?.();
}
