import { describe, expect, it, vi } from "vitest";
import { generatedBlocks, LINEAR_FORMS, linearForms, NOTE_FORMS, noteOf, scanIsLinear } from "../scripts/perf/note-budget.ts";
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

  it("judges the hunt's two notes at the ratio of their lengths, not at eight (mix:474751:6, 8.67 times)", () => {
    expect.hasAssertions();
    const name = "mix:474751:6";
    const small = noteOf(name, 0).length;
    const ratio = noteOf(name, 0, 8).length / small;
    expect(ratio).toBeCloseTo(8.67, 2);
    // Fixed times for the two notes, told apart by their lengths: 1 000 ms for the note, `large` for it eight times as long.
    const at = (large: number) => (text: string) => () => (text.length === small ? 1000 : large);
    // 16 800 ms is over 16 times and 200 ms, within 2 x 8.669 times and 200 ms (17 538.6): the ratio's rule passes it.
    expect(scanIsLinear(name, at(16_800))).toBeNull();
    expect(scanIsLinear(name, at(17_538))).toBeNull();
    expect(scanIsLinear(name, at(17_539))).toBe("the scan took 1000 ms and 17539 ms at eight times the size (8.67 times the characters; the fastest of 8 runs each)");
  });

  it("judges the fixed forms the same way, and fails the run on one that does not pass (`--linear`)", () => {
    expect.hasAssertions();
    expect(LINEAR_FORMS).toEqual({ footnotes: 10_000 });
    const lines: string[] = [];
    const log = vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    try {
      const small = noteOf("footnotes", 100).length;
      // The form at 100 units and at 800, 1 000 ms and the time given for the larger.
      const at = (large: number) => (text: string) => () => (text.length === small ? 1000 : large);
      expect(linearForms(["--shell", "phone"], {}, { footnotes: 100 }, at(16_000))).toBe(true);
      expect(lines.at(-1)).toMatch(/^linear {3}phone: footnotes at 100 units \(\d+ chars\): the scan grows with the note \(1000 ms and 16000 ms at \d\.\d\d times the length, bound \d+ ms, the fastest of 2 runs each\)$/);
      expect(linearForms(["--shell", "phone"], {}, { footnotes: 100 }, at(40_000))).toBe(false);
      expect(lines.at(-1)).toMatch(/^linear {3}phone: footnotes at 100 units \(\d+ chars\): the scan took 1000 ms and 40000 ms at eight times the size/);
    } finally {
      log.mockRestore();
    }
  });
});
