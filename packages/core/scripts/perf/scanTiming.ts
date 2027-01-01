import { WINDOW_GROWTH } from "../../src/blockStage.js";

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

/**
 * Whether a scan `ratio` times as large takes no more than twice that times the time, and 200 ms besides: twice the
 * time a character, whatever the ratio (the note search's two sizes, `scanIsLinear` in note-budget.ts, are as far
 * apart as their lengths, a little more than eight times).
 */
export const growsLinearlyBy =
  (ratio: number) =>
  (small: number, large: number): boolean =>
    large <= 2 * ratio * small + 200;

/** Whether a scan eight times as large takes no more than sixteen times the time, and 200 ms besides. */
export const growsLinearly = growsLinearlyBy(8);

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
 * The most lines the block stage may read for a note of one block — a table in its containers, the only note the
 * table search makes, at most two lines of definitions after it (`stage-count.test.ts` holds it) — from how it reads
 * (`readNoteBlocks`): three times the note's lines and twice `CUT_MARGIN` and one for each window. Measured, not
 * proven. A window that finds no line to cut at is read again with `WINDOW_GROWTH` (f) times its lines, so the
 * readings before its last one hold fewer lines than f / (f − 1) times the last but one, which held less than what the
 * window keeps and the next window reads again behind a heavy line (`CUT_MARGIN`, the line itself with it); the last
 * holds at most f times that. So the strict bound of a window is f² / (f − 1) times what it keeps (`stageStrictBound`):
 * 4 at f = 2 (until 2026-12-25), 5.33 at f = 4. The stage reads far less, and the count holds it to three times, so that
 * a stage that reads each window once more than it does is found (review of tabellen-suche-956860, G3; with the strict
 * bound it would pass). Measured at f = 2 on the hunt's seeds 956860 and 553999 and the fixed shapes, at the budget and
 * eight times it (2026-12-18): one block of 2 089 lines read 2.86 times, the most of one block 2.97. At f = 4
 * (2026-12-25): `gen:553999:92` at four times its rows 2.74, `gen:956860:90` at twice 2.63, `gen:956860:125` 2.39, a
 * note read in 85 windows of about six lines each 2.14. A note between the two is one to look at (which form, which
 * windows), not of itself a fault of the stage. Not for a note of several blocks: there a window that grows in the
 * middle reads up to the strict bound of what it moves on by (four tables of `gen:956860:90` at 600 rows, joined, read
 * 7 556 lines at f = 2 where three times allowed 7 392; review of tabellen-suche-956860, F1). A window that grows by a
 * number of lines instead of a factor reads the square of its lines and goes over it as soon as it grows more than a
 * few times.
 */
export function stageReadBound(count: StageCount, cutMargin: number): number {
  return 3 * count.noteLines + 2 * (cutMargin + 1) * count.windows;
}

/** The strict bound of what the stage reads (`stageReadBound`): f² / (f − 1) times what each window keeps, for any note. */
export function stageStrictBound(count: StageCount, cutMargin: number, growth = WINDOW_GROWTH): number {
  return ((growth * growth) / (growth - 1)) * (count.noteLines + (cutMargin + 1) * count.windows);
}

/** Whether a window of the block stage grew in this reading: the stage reads such a note some three times over. */
export const grown = (count: StageCount): boolean => count.regrows > 0;

/**
 * The smallest factor of the note (1, 2, 4, …, under `most`) at which the note and the note eight times as large
 * are read alike by the block stage: either both in windows that held what they read, or both in windows that grew.
 * Across that step a note costs some three times as much a line — linear on either side of it, and a time judged
 * across it is a step taken for growth (the table search, `gen:956860:90`, 2026-12-11, -16 and -18). `null` where no
 * factor under `most` matches: a stage that grows, stops growing and grows again as the note grows is no step, and
 * the search reports it as a finding instead of measuring at sizes no reading of the stage was made for (review of
 * tabellen-suche-956860, F2: until then the factor was `most`, and the scan was timed at 64 and 512 times the table).
 * At a stage that grows once for good, at the latest the factor 8 matches.
 */
export function matchedFactor(countAt: (factor: number) => StageCount, most = 64): number | null {
  for (let factor = 1; factor < most; factor *= 2) if (grown(countAt(factor)) === grown(countAt(8 * factor))) return factor;
  return null;
}

/**
 * How much more a scan may take at the block stage's step (`stageStep`) than one row under it: the window that grows
 * there reads the note again, at most some six times the time (1.38 to 5.84 over the 17 steps in 1 000 tables of
 * five seeds, 2026-12-21), and no more lines than `stageReadBound` allows — but a stage that grows dearer a
 * line without reading more lines is not counted. Eight times, and 50 ms besides for the noise of times of some
 * tens of milliseconds (F4; the judgement across the step until 2026-12-19 caught such a stage only above sixteen).
 */
export const STEP_TIMES = 8;
export const stepWithin = (below: number, at: number): boolean => at <= STEP_TIMES * below + 50;

/** How much of what `stepWithin` allows the time at the step took: 1 at its edge. */
export const stepShare = (below: number, at: number): number => at / (STEP_TIMES * below + 50);

/**
 * The first size at which a window of the block stage grows, between `below` (none grew) and `above` (one did):
 * the sizes on both sides of the step, so that the step itself is counted, not left between two sides that are
 * judged apart. `null` where `below` already grew or `above` did not: where `matchedFactor` found a factor over 1,
 * that is a stage that does not grow once for good, which the search reports (F3), never a pass.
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
