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
 * attempt and the day before passed the same table. That was taken for the
 * runner's noise and was not: the table search judged the scan across a step of
 * the block stage, and passed only by the 200 ms `growsLinearly` allows; the
 * search now judges two sizes the stage reads alike (`matchedFactor`, below).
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

/**
 * What the block stage did for one reading of a note (`noteBlockStageStats`): the lines it read, counted again for
 * each reading of a window, the note's lines, the windows it took and how often a window grew.
 */
export interface StageCount {
  lines: number;
  noteLines: number;
  windows: number;
  regrows: number;
}

/**
 * The most lines the block stage may read for a note, from how it reads (`readNoteBlocks`): a window that finds no
 * line to cut at is read again with twice its lines, so the readings before its last one hold fewer lines than that
 * last one wants — a geometric series, under twice the last reading, and with the last reading cut short at the
 * note's end under three times what the window keeps. What a window keeps is the lines it moves on by and what the
 * next window reads again behind a heavy line (`CUT_MARGIN`, the line itself with it). So three times the note's
 * lines and twice `CUT_MARGIN` and one for each window. A window that grows by a number of lines instead of a factor
 * reads the square of its lines and goes over it as soon as it grows more than a few times; so does a stage that
 * reads each window once more. Measured on the hunt's seeds 956860 and 553999 and the fixed shapes, at the budget and
 * eight times it (2026-12-18): one block of 2 089 lines read 2.86 times, the most of one block 2.97; a note read in
 * 501 windows of about a line each 7.76 times its lines, where this allows 14.6.
 */
export function stageReadBound(count: StageCount, cutMargin: number): number {
  return 3 * count.noteLines + 2 * (cutMargin + 1) * count.windows;
}

/** Whether a window of the block stage grew in this reading: the stage reads such a note some three times over. */
export const grown = (count: StageCount): boolean => count.regrows > 0;

/**
 * The smallest factor of the note (1, 2, 4, …, up to `most`) at which the note and the note eight times as large
 * are read alike by the block stage: either both in windows that held what they read, or both in windows that grew.
 * Across that step a note costs some three times as much a line — linear on either side of it, and a time judged
 * across it is a step taken for growth (the table search, `gen:956860:90`, 2026-12-11, -16 and -18). Where no factor
 * up to `most` matches, `most`: the sides are then judged across the step, as before.
 */
export function matchedFactor(countAt: (factor: number) => StageCount, most = 64): number {
  for (let factor = 1; factor < most; factor *= 2) if (grown(countAt(factor)) === grown(countAt(8 * factor))) return factor;
  return most;
}

/**
 * The first size at which a window of the block stage grows, between `below` (none grew) and `above` (one did):
 * the sizes on both sides of the step, so that the step itself is counted, not left between two sides that are
 * judged apart. `null` where `below` already grew or `above` did not.
 */
export function stageStep(countAt: (size: number) => StageCount, below: number, above: number): { below: number; at: number } | null {
  if (grown(countAt(below)) || !grown(countAt(above))) return null;
  let lo = below;
  let hi = above;
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (grown(countAt(mid))) hi = mid;
    else lo = mid;
  }
  return { below: lo, at: hi };
}
