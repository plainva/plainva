import { describe, expect, it } from "vitest";
import { generatedBlocks, NOTE_FORMS, noteOf } from "../scripts/perf/note-budget.ts";
import { FIRST_RUNS, growsLinearly, growsLinearlyBy, judgedTimes, MORE_RUNS } from "../scripts/perf/scanTiming.ts";

/**
 * The hunt times the scan of a note against the same note eight times as long (`scanIsLinear` in note-budget.ts).
 * Until 2026-12-29 the larger note drew more blocks of the generator instead: the daily run 52507457072 failed
 * `mix:474751:3`, 8 645 961 characters of 145 blocks against 79 897 911 of 1 557 (9.24 times, other forms), at 3 714 ms
 * and 63 062 ms — on v0.9.4 as on main, and the two parts of the larger note scanned apart within a ninth of the whole.
 */
describe("the hunt's note eight times as long", () => {
  it("is the same note: its own blocks, each eight times as large, in the same order (mix:474751:3)", () => {
    expect.hasAssertions();
    const name = "mix:474751:3";
    const small = noteOf(name, 0);
    // The note the hunt found stays that note: its name draws the same text as before.
    expect(small.length).toBe(8_645_961);
    const large = noteOf(name, 0, 8);
    // Eight times the units of each block: a little more than eight times the characters where a form's numbers gain
    // a digit, never the 9.24 times of another note; and it does not begin with the whole note, as the note drawn on did.
    const ratio = large.length / small.length;
    expect(ratio).toBeGreaterThan(7.9);
    expect(ratio).toBeLessThan(8.5);
    expect(large.startsWith(small.slice(0, -1))).toBe(false);
    const { blocks, joiner } = generatedBlocks(474751, 3, true);
    expect([blocks.length, joiner]).toEqual([145, "\n\n"]);
    // The blocks in their order: the larger note begins with its first block at eight times its size, the next one
    // behind it.
    const unit = (kind: string, n: number) => (kind === "xwords" || kind === "xbrackets" ? NOTE_FORMS[kind](n * 20) : NOTE_FORMS[kind](n));
    const head = "---\ntitle: T\n---\n\n# Title\n\n";
    const firstTwo = head + unit(blocks[0][0], blocks[0][1] * 8) + joiner + unit(blocks[1][0], blocks[1][1] * 8) + joiner;
    expect(large.startsWith(firstTwo)).toBe(true);
  });

  it("is judged at the ratio of the lengths: twice the time a character and 200 ms, at eight times as before", () => {
    expect.hasAssertions();
    for (const [a, b] of [
      [100, 1800],
      [100, 1801],
      [0, 200],
      [0, 201],
      [3714, 59624],
      [3714, 59625],
    ])
      expect(growsLinearlyBy(8)(a, b)).toBe(growsLinearly(a, b));
    expect([growsLinearly(100, 1800), growsLinearly(100, 1801)]).toEqual([true, false]);
    // A note 8.4 times as long may take 16.8 times the time, not more.
    expect([growsLinearlyBy(8.4)(1000, 17000), growsLinearlyBy(8.4)(1000, 17001)]).toEqual([true, false]);
  });

  it("still finds a scan that grows with the square of its note at the ratio of the lengths, however often measured", () => {
    expect.hasAssertions();
    // mix:474751:3 is 8.07 times as long at eight times its blocks: a quadratic scan takes 65 times the time, each run
    // with up to a fifth more besides (the runner's noise).
    let k = 0;
    const noisy = (ms: number) => () => ms * (1 + ((k++ * 7) % 5) / 25);
    for (const [small, ratio] of [
      [10, 8.07],
      [300, 8.07],
      [2434, 8.07],
      [60, 8.5],
    ]) {
      const judged = judgedTimes(noisy(small), noisy(small * ratio * ratio), growsLinearlyBy(ratio));
      expect(judged.ok).toBe(false);
      expect(judged.runs).toBe(FIRST_RUNS + MORE_RUNS);
    }
  });
});
