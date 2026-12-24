import { describe, expect, it } from "vitest";
import { CUT_MARGIN } from "../src/blockStage.ts";
import { noteBlockStageStats } from "../src/inlineParseBudget.ts";
import { growsLinearly, grown, matchedFactor, stageReadBound, stageStep, type StageCount } from "../scripts/perf/scanTiming.ts";

/** Whether the block stage's reading of `count` is within what its reading allows. */
const within = (count: StageCount) => count.lines <= stageReadBound(count, CUT_MARGIN);

/**
 * A note of one block of `n` lines read by a stage whose first window holds `first` lines and grows by `grow` until
 * it holds the note: what it reads, as the stage counts it (each reading of a window counted again).
 */
function oneBlock(n: number, first: number, grow: (lines: number) => number, readsEachTwice = false): StageCount {
  let lines = 0;
  let regrows = 0;
  for (let want = first; ; want = grow(want), regrows++) {
    lines += (readsEachTwice ? 2 : 1) * Math.min(want, n);
    if (want >= n) break;
  }
  return { lines, noteLines: n, windows: 1, regrows };
}

describe("the lines the block stage may read for a note (the table search's count)", () => {
  it("allows what the stage reads, from one block read again with twice its lines to a note read a line a window", () => {
    expect.hasAssertions();
    // Measured on the hunt's tables (2026-12-18): gen:956860:90 at eight times its rows; gen:956860:125, one block
    // of 2 089 lines; gen:956860:40 at 64 times its rows, 501 windows of about a line each.
    for (const count of [
      { lines: 1658, noteLines: 611, windows: 2, regrows: 3 },
      { lines: 5980, noteLines: 2089, windows: 2, regrows: 3 },
      { lines: 4028, noteLines: 519, windows: 501, regrows: 500 },
    ]) expect(within(count)).toBe(true);
    for (const n of [10, 139, 2089, 100_000]) expect(within(oneBlock(n, 64, (lines) => 2 * lines))).toBe(true);
  });

  it("finds a window that grows by lines instead of a factor, and a stage that reads each window twice, by counting", () => {
    expect.hasAssertions();
    // No time is measured: the count alone, the same on any runner.
    for (const n of [600, 2089, 20_000]) expect(within(oneBlock(n, 64, (lines) => lines + 64))).toBe(false);
    for (const n of [139, 2089]) expect(within(oneBlock(n, 64, (lines) => 2 * lines, true))).toBe(false);
  });
});

describe("the sizes the table search judges the scan's time at", () => {
  // The stage reads in windows that held what they read up to 128 lines of a note here, in windows that grew above.
  const countAt = (lines: number): StageCount => ({ lines, noteLines: lines, windows: 1, regrows: lines >= 128 ? 1 : 0 });

  it("judges two sizes the block stage reads alike, not a step between them for growth", () => {
    expect.hasAssertions();
    // The note at 75 lines reads in one window, at eight times in windows that grew: both sides are doubled.
    expect(matchedFactor((factor) => countAt(75 * factor))).toBe(2);
    expect(matchedFactor((factor) => countAt(20 * factor))).toBe(8);
    expect(matchedFactor((factor) => countAt(200 * factor))).toBe(1);
    expect(matchedFactor((factor) => countAt(5 * factor))).toBe(1);
    // Where no factor up to the most matches, the most: the sides are judged across the step, as before.
    expect(matchedFactor((factor) => ({ ...countAt(1), regrows: Math.log2(factor) % 2 === 0 ? 1 : 0 }), 8)).toBe(8);
  });

  it("counts the step itself: the sizes just under and at the first window that grows", () => {
    expect.hasAssertions();
    expect(stageStep(countAt, 75, 150)).toEqual({ below: 127, at: 128 });
    expect(stageStep(countAt, 130, 260)).toBeNull();
    expect(stageStep(countAt, 10, 20)).toBeNull();
  });
});

describe("the tables the daily search found red (2026-12-11, -16 and -18)", () => {
  it("are read alike on both sides judged, within the stage's count, and their times pass on a slow runner", async () => {
    expect.hasAssertions();
    const { rowsAt, shapeTable } = await import("../scripts/perf/table-budget.ts");
    const { TABLE_READ_BUDGET } = await import("../src/inlineParseBudget.ts");
    for (const name of ["gen:956860:90", "gen:553999:92"]) {
      const rows = rowsAt(name, TABLE_READ_BUDGET);
      // Each size read once: the stage reads up to 5 MB here.
      const counts = new Map<number, StageCount>();
      const countRows = (at: number) => {
        let count = counts.get(at);
        if (!count) counts.set(at, (count = noteBlockStageStats(shapeTable(name, at))));
        return count;
      };
      const countAt = (factor: number) => countRows(rows * factor);
      // At its rows the note is read in one window, at eight times in windows that grew: the step the runs took for growth.
      expect([grown(countAt(1)), grown(countAt(8))]).toEqual([false, true]);
      const factor = matchedFactor(countAt);
      expect(factor).toBeGreaterThan(1);
      expect([grown(countAt(factor)), grown(countAt(8 * factor))]).toEqual([true, true]);
      expect([within(countAt(factor)), within(countAt(8 * factor))]).toEqual([true, true]);
      const step = stageStep(countRows, rows * (factor / 2), rows * factor);
      expect(step).not.toBeNull();
      if (step) expect([within(countRows(step.below)), within(countRows(step.at))]).toEqual([true, true]);
    }
    // gen:956860:90 on the runner of 2026-12-18 (run 50268754458): 26 ms and 630 ms across the step, red. Measured
    // here at the sides now judged, 90 ms and 736 ms: with either side twice as slow, as a slow runner is, it passes.
    expect(growsLinearly(26, 630)).toBe(false);
    expect([growsLinearly(90, 736), growsLinearly(2 * 90, 736), growsLinearly(90, 2 * 736)]).toEqual([true, true, true]);
  }, 120_000);
});
