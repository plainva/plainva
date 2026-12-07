import { describe, expect, it } from "vitest";
import { FINE_STEP_MB, growsWithNote, jitterKb, judgedSides, leastNear, leastOnLadder, NOISE_MB, PLANT_MB, SEEDS } from "../scripts/perf/heapSides.ts";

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

  it("halves where the edge lies far from where it starts, and finds the same", () => {
    expect.hasAssertions();
    // A side far under the other: the branch's `tablecols20` needed 82 MB where main's needed 106, half a minute a run.
    for (const [least, near] of [[30, 106], [82, 106], [17, 120], [120, 74], [127, 40]] as const) {
      const reader = needs(least);
      expect(leastNear(reader.passes, 128, near), `${least} from ${near}`).toBe(leastOnLadder(needs(least).passes, 128, FINE_STEP_MB));
      expect(reader.asked.length, `${least} from ${near}`).toBeLessThanOrEqual(12);
    }
  });
});

describe("the comparison with main", () => {
  it("lets the app need no more than main and the budget's code, by the median", () => {
    expect.hasAssertions();
    expect(judgedSides([74, 76, 74], [72, 72, 74], 2)).toMatchObject({ appMedian: 74, mainMedian: 72, more: 2, noMore: true });
    expect(judgedSides([76, 76, 74], [72, 72, 74], 2)).toMatchObject({ more: 4, noMore: false });
    expect(judgedSides([74, 74, 74], [72, 72, 72], 0).noMore).toBe(false);
    // A side that reads the note under no heap up to the most needs more than any that does.
    expect(judgedSides([0, 0, 74], [72, 72, 72], 2).noMore).toBe(false);
    expect(judgedSides([74, 74, 74], [0, 0, 0], 2).noMore).toBe(true);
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

  it("holds the threshold to steps of the ladder, and the probe plant above it by two", () => {
    expect.hasAssertions();
    // Set from the probe self on the runner (the largest difference of main against main, and a step).
    expect(NOISE_MB % FINE_STEP_MB).toBe(0);
    expect(PLANT_MB()).toBe(NOISE_MB + 2 * FINE_STEP_MB);
  });

  it("moves the heap's layout from seed to seed", () => {
    expect.hasAssertions();
    const jitters = SEEDS.map(jitterKb);
    expect(new Set(jitters).size).toBe(SEEDS.length);
    for (const kb of jitters) expect(kb).toBeGreaterThan(0);
  });
});
