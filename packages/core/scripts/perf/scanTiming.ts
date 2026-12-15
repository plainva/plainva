/**
 * Two times of the scan judged against each other (the note and the note
 * eight times as long; the note's budget on and off): each the fastest of its
 * runs, so that a pause of the runner — a collection, a neighbour on the
 * machine — is not a finding. Where the fastest of the first runs does not
 * pass, both are measured again, in turns, and judged on the fastest of all
 * their runs. More runs only lower each side's fastest towards its true time:
 * a scan that grows faster than its note stays slower than it may at every
 * run, and so stays found (`scan-timing.test.ts`, with a quadratic scan).
 *
 * Until 2026-12-15 each side was the fastest of two or three runs and judged
 * once: the daily table search found "gen:956860:90 at 75 rows: the scan took
 * 28 ms and 731 ms at eight times the size" in run 48860876875; the second
 * attempt and the day before passed the same table.
 */
export interface JudgedTimes {
  /** The fastest run of each side, in ms. */
  a: number;
  b: number;
  /** How many runs each side had. */
  runs: number;
  ok: boolean;
}

/** How many runs each side has first, and how many more where the first do not pass. */
export const FIRST_RUNS = 2;
export const MORE_RUNS = 6;

/**
 * `a` and `b` measured `first` times each, in turns, and judged by `passes` on
 * their fastest; where that fails, `more` runs each again and judged on the
 * fastest of all.
 */
export function judgedTimes(a: () => number, b: () => number, passes: (a: number, b: number) => boolean, first = FIRST_RUNS, more = MORE_RUNS): JudgedTimes {
  let fastA = Infinity;
  let fastB = Infinity;
  const measure = (runs: number) => {
    for (let k = 0; k < runs; k++) {
      fastA = Math.min(fastA, a());
      fastB = Math.min(fastB, b());
    }
  };
  measure(first);
  if (passes(fastA, fastB)) return { a: fastA, b: fastB, runs: first, ok: true };
  measure(more);
  return { a: fastA, b: fastB, runs: first + more, ok: passes(fastA, fastB) };
}

/** The time of one run of `run`, in ms. */
export function timed(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

/** Whether a scan eight times as large takes no more than sixteen times the time, and 200 ms besides. */
export const growsLinearly = (small: number, large: number): boolean => large <= 16 * small + 200;
