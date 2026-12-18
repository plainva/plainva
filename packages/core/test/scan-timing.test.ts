import { describe, expect, it } from "vitest";
import { FIRST_RUNS, growsLinearly, judgedTimes, MORE_RUNS } from "../scripts/perf/scanTiming.ts";

/** A side's times, one per run, in turn; the last repeated once they run out. */
const runs = (...times: number[]) => {
  let k = 0;
  return () => times[Math.min(k++, times.length - 1)];
};

describe("the scan's times judged against each other", () => {
  it("does not take one slow run for a finding: measured again, the fastest of all runs passes", () => {
    expect.hasAssertions();
    // The daily table search, run 48860876875: 28 ms and 731 ms at eight times the size, where the same table passed
    // the day before and in the second attempt (some 200 ms).
    const judged = judgedTimes(runs(28, 29, 28), runs(731, 740, 205, 210), growsLinearly);
    expect(judged.ok).toBe(true);
    expect(judged.runs).toBe(FIRST_RUNS + MORE_RUNS);
    expect(judged.b).toBe(205);
  });

  it("does not measure again where the first runs pass", () => {
    expect.hasAssertions();
    let calls = 0;
    const judged = judgedTimes(() => (calls++, 20), () => (calls++, 150), growsLinearly);
    expect(judged).toMatchObject({ ok: true, runs: FIRST_RUNS });
    expect(calls).toBe(2 * FIRST_RUNS);
  });

  it("finds a scan that grows with the square of its note, however often it is measured again", () => {
    expect.hasAssertions();
    // Eight times the note, 64 times the time, each run with up to a fifth more besides (the runner's noise).
    let k = 0;
    const noisy = (ms: number) => () => ms * (1 + ((k++ * 7) % 5) / 25);
    for (const small of [10, 28, 60]) {
      const judged = judgedTimes(noisy(small), noisy(small * 64), growsLinearly);
      expect(judged.ok).toBe(false);
      expect(judged.runs).toBe(FIRST_RUNS + MORE_RUNS);
      expect(judged.b).toBeGreaterThan(16 * judged.a + 200);
    }
  });

  it("measured again, judges the fastest of each side, so that more runs only make it stricter", () => {
    expect.hasAssertions();
    // The small note slowed by a pause in its first runs: measured again, its fastest run is taken, not its last.
    const judged = judgedTimes(runs(60, 60, 20, 80), runs(1300, 1300, 1250, 1400), growsLinearly);
    expect(judged).toMatchObject({ ok: false, a: 20, b: 1250 });
  });

  it("judges the note's budget against the scan without it the same way (a factor of three and 30 ms)", async () => {
    expect.hasAssertions();
    // The check's own rule, not a copy of it: a copy let a factor of 30 pass unseen (review of the memory gate's
    // fourth part, round one, mutant R4).
    const { scanWithinBudget: within, SCAN_FACTOR, SCAN_SLACK_MS } = await import("../scripts/perf/note-budget.ts");
    expect([SCAN_FACTOR, SCAN_SLACK_MS]).toEqual([3, 30]);
    expect([within(330, 100), within(331, 100), within(30, 0), within(31, 0)]).toEqual([true, false, true, false]);
    expect(judgedTimes(runs(900, 120, 110), runs(100, 100), within, 3).ok).toBe(true);
    expect(judgedTimes(runs(900), runs(100), within, 3).ok).toBe(false);
  });
});
