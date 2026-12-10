import { describe, expect, it } from "vitest";
import { BUDGET_CODE_MB, FINE_STEP_MB, growsWithNote, judgedSides, leastNear, leastOnLadder } from "../scripts/perf/heapSides.ts";

/**
 * The note budget's check against `main` (`scripts/perf/note-budget.ts`,
 * `--check`): the least heap of each side on a ladder, compared by the
 * median, with the fixed cost of the budget's code and no more where the
 * note grows. The runs themselves spawn readers; what they decide is held
 * here, with a reader stood in by the heap it needs.
 */

describe("the least heap on a ladder", () => {
  const needs = (least: number) => {
    const asked: number[] = [];
    return { asked, passes: (heap: number) => (asked.push(heap), heap >= least) };
  };

  it("finds the least heap to the ladder's step, and none above the most", () => {
    expect.hasAssertions();
    expect(leastOnLadder(needs(73).passes, 128, FINE_STEP_MB)).toBe(74);
    expect(leastOnLadder(needs(73).passes, 128, 8)).toBe(80);
    expect(leastOnLadder(needs(16).passes, 128, FINE_STEP_MB)).toBe(16);
    expect(leastOnLadder(needs(200).passes, 128, FINE_STEP_MB)).toBe(0);
  });

  it("finds the same from a heap found before, in a few runs where it lies close", () => {
    expect.hasAssertions();
    for (const near of [70, 72, 74, 76, 80]) {
      const reader = needs(73);
      expect(leastNear(reader.passes, 128, near), String(near)).toBe(74);
      // One run a step between where it starts and the edge, and the two on either side of the edge.
      expect(reader.asked.length, String(near)).toBeLessThanOrEqual(2 + Math.abs(near - 74) / FINE_STEP_MB);
    }
    expect(leastNear(needs(73).passes, 128, 0)).toBe(74);
    expect(leastNear(needs(200).passes, 128, 120)).toBe(0);
  });
});

describe("the comparison with main", () => {
  it("lets the app need no more than main and the budget's code, by the median", () => {
    expect.hasAssertions();
    expect(judgedSides([74, 76, 74], [72, 72, 74], BUDGET_CODE_MB)).toMatchObject({ appMedian: 74, mainMedian: 72, more: 2, noMore: true });
    expect(judgedSides([76, 76, 74], [72, 72, 74], BUDGET_CODE_MB)).toMatchObject({ more: 4, noMore: false });
    expect(judgedSides([74, 74, 74], [72, 72, 72], 0).noMore).toBe(false);
    // A side that reads the note under no heap up to the most needs more than any that does.
    expect(judgedSides([0, 0, 74], [72, 72, 72], BUDGET_CODE_MB).noMore).toBe(false);
    expect(judgedSides([74, 74, 74], [0, 0, 0], BUDGET_CODE_MB).noMore).toBe(true);
  });

  it("names a more that grows with the note, also under the budget's code", () => {
    expect.hasAssertions();
    expect(growsWithNote({ more: 2 }, { more: 2 })).toBe(false);
    expect(growsWithNote({ more: 2 }, { more: 4 })).toBe(false);
    expect(growsWithNote({ more: 0 }, { more: -2 })).toBe(false);
    expect(growsWithNote({ more: 2 }, { more: 0 })).toBe(true);
    expect(growsWithNote({ more: 2 }, { more: -2 })).toBe(true);
    expect(growsWithNote({ more: Number.POSITIVE_INFINITY }, { more: 2 })).toBe(true);
  });

  it("holds the budget's code to what was measured: it may only go down", () => {
    expect.hasAssertions();
    // Measured 2026-12-06 on the runner (Node 22): 2 MB. Raising it needs the maintainer's word, with the numbers.
    expect(BUDGET_CODE_MB).toBeLessThanOrEqual(2);
    expect(BUDGET_CODE_MB % FINE_STEP_MB).toBe(0);
  });
});
