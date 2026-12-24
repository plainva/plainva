import { describe, expect, it } from "vitest";
import { CUT_MARGIN } from "../src/blockStage.ts";
import { noteBlockStageStats } from "../src/inlineParseBudget.ts";
import { growsLinearly, grown, matchedFactor, STEP_TIMES, stageReadBound, stageStep, stepWithin, type StageCount } from "../scripts/perf/scanTiming.ts";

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

  it("is three times the note's lines and twice the cut margin and one for each window, no more", () => {
    expect.hasAssertions();
    // The constant is the reading's (`stageReadBound`): with four, a stage that reads each window once more than it
    // does would pass (review of tabellen-suche-956860, G3).
    expect(stageReadBound({ lines: 0, noteLines: 1000, windows: 2, regrows: 0 }, CUT_MARGIN)).toBe(3000 + 2 * (CUT_MARGIN + 1) * 2);
    expect(stageReadBound({ lines: 0, noteLines: 611, windows: 2, regrows: 3 }, 5)).toBe(1857);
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
    // Where no factor under the most matches, none: the search reports the table instead of timing it at 64 and 512
    // times its size (review of tabellen-suche-956860, F2).
    expect(matchedFactor((factor) => ({ ...countAt(1), regrows: Math.log2(factor) % 2 === 0 ? 1 : 0 }), 8)).toBeNull();
    expect(matchedFactor((factor) => ({ ...countAt(1), regrows: Math.log2(factor) % 2 === 0 ? 1 : 0 }))).toBeNull();
  });

  it("counts the step itself: the sizes just under and at the first window that grows", () => {
    expect.hasAssertions();
    expect(stageStep(countAt, 75, 150)).toEqual({ below: 127, at: 128 });
    expect(stageStep(countAt, 130, 260)).toBeNull();
    expect(stageStep(countAt, 10, 20)).toBeNull();
  });

  it("times the step: a row more may cost what a window read again costs, not a stage that grows dearer a line", () => {
    expect.hasAssertions();
    // gen:956860:90 (2026-12-11): 24 ms at 267 KB in one window, 107 ms at 286 KB in a window that grew; a slow
    // runner doubles both. A stage that costs sixteen times a line there reads no more lines and is found by time.
    expect(STEP_TIMES).toBe(8);
    expect([stepWithin(24, 107), stepWithin(48, 214), stepWithin(24, 4.5 * 24)]).toEqual([true, true, true]);
    expect([stepWithin(24, 16 * 24), stepWithin(100, 9 * 100)]).toEqual([false, false]);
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
      // No factor (null) reads as NaN, and NaN is not greater than one: the line below fails then.
      const factor = matchedFactor(countAt) ?? Number.NaN;
      expect(factor).toBeGreaterThan(1);
      expect([grown(countAt(factor)), grown(countAt(8 * factor))]).toEqual([true, true]);
      expect([within(countAt(factor)), within(countAt(8 * factor))]).toEqual([true, true]);
      // Every reading counted, the grown ones with it: a window that grew read the note again (G6, review of
      // tabellen-suche-956860: a count of the windows taken alone read about the note's lines once).
      for (const f of [factor, 8 * factor]) expect(countAt(f).lines).toBeGreaterThan(1.5 * countAt(f).noteLines);
      expect(countAt(1).lines).toBeLessThan(1.5 * countAt(1).noteLines);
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

describe("the notes the bound is for (review of tabellen-suche-956860, F1)", () => {
  it("does not hold for a note of several blocks: a window that grows in the middle reads up to four times its way", async () => {
    expect.hasAssertions();
    const { shapeTable } = await import("../scripts/perf/table-budget.ts");
    const one = shapeTable("gen:956860:90", 600);
    const four = noteBlockStageStats([one, one, one, one].join("\n"));
    expect(grown(four)).toBe(true);
    expect(four.lines).toBeGreaterThan(stageReadBound(four, CUT_MARGIN));
    expect(within(noteBlockStageStats(one))).toBe(true);
  }, 60_000);

  it("is what the table search makes: one block of more than two lines, at most two lines of definitions after it", async () => {
    expect.hasAssertions();
    const { shapeTable } = await import("../scripts/perf/table-budget.ts");
    const { parseMarkdownTree } = await import("../src/markdown-parser.ts");
    type Node = { position: { start: { line: number }; end: { line: number } } };
    const lines = (block: Node) => block.position.end.line - block.position.start.line + 1;
    const other: string[] = [];
    const withDefinitions: string[] = [];
    for (const seed of [956860, 553999, 1, 202278]) {
      for (let k = 0; k < 200; k++) {
        const name = `gen:${seed}:${k}`;
        // At four rows a note is some 32 KB, at 30 some 270 KB and eight times as slow to parse, with the same
        // shape (2026-12-21: at 30 rows as well every note fits, 27 of the 800 with definitions; at four rows six
        // read their large block as a table where at 30 it is a paragraph).
        const blocks = (parseMarkdownTree(shapeTable(name, 4)) as unknown as { children: Node[] }).children;
        const large = blocks.findIndex((block) => lines(block) > 2);
        const rest = blocks.filter((block, at) => at !== large);
        // The heading and the line below the table are one line each; the definitions an appendix adds
        // (`[^1]: x`, `[r]: u`) are two, and come after the table, read in the window that ends the note.
        const fits =
          large >= 0 && rest.every((block) => lines(block) <= 2) && blocks.slice(0, large).every((block) => lines(block) === 1);
        if (!fits) other.push(name);
        else if (rest.some((block) => lines(block) === 2)) withDefinitions.push(name);
      }
    }
    expect(other).toEqual([]);
    // A note with them is read within its bound at 2 000 rows (gen:956860:58 at 64 times its rows at the budget,
    // 2 123 lines: 2 199 read where the bound allows 6 609, nothing grown).
    expect(withDefinitions.length).toBeGreaterThan(0);
    const name = withDefinitions[0]!;
    const count = noteBlockStageStats(shapeTable(name, 2000));
    expect(within(count)).toBe(true);
  }, 120_000);
});
