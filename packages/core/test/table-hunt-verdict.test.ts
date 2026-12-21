import { afterEach, describe, expect, it, vi } from "vitest";
import { hunt, huntVerdict } from "../scripts/perf/table-budget.js";

/**
 * The table search (`--hunt`) stops after its minutes. A table it never read
 * is never a pass: a hunt the time cut short has no verdict and is not green
 * (review of tabellen-suche-956860, B1: after the cap it said "every table
 * passes" also for the tables it never tried).
 */
describe("the table hunt's verdict", () => {
  afterEach(() => vi.restoreAllMocks());

  it("has no verdict when the minutes are too short to read a table, and says so", () => {
    expect.hasAssertions();
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    expect(hunt(["--hunt", "3", "--minutes", "0", "--seed", "1"])).toBe("no-verdict");
    const last = lines.at(-1)!;
    expect(last).toMatch(/^hunt {5}0 of 3 tables read in \d+ s: NO VERDICT — 0 min did not suffice to read every table \(3 never read\)/);
    expect(last).not.toMatch(/every table passes/);
  });

  it("passes only with every table asked for read, and fails on a table that failed however many were read", () => {
    expect.hasAssertions();
    expect(huntVerdict({ asked: 200, tried: 200, failed: [], seconds: 1100, minutes: 20 })).toEqual({ outcome: "pass", line: "hunt     200 of 200 tables read in 1100 s: every table passes" });
    const cut = huntVerdict({ asked: 200, tried: 187, failed: [], seconds: 1201, minutes: 20 });
    expect(cut.outcome).toBe("no-verdict");
    expect(cut.line).toBe("hunt     187 of 200 tables read in 1201 s: NO VERDICT — 20 min did not suffice to read every table (13 never read); no table failed, and this is no finding at a table, but the run is not green");
    expect(huntVerdict({ asked: 200, tried: 187, failed: ["gen:1:4"], seconds: 1201, minutes: 20 }).outcome).toBe("fail");
    expect(huntVerdict({ asked: 200, tried: 200, failed: ["gen:1:4", "gen:1:9"], seconds: 900, minutes: 20 }).line).toBe(
      "hunt     200 of 200 tables read in 900 s: 2 FAILED (gen:1:4, gen:1:9) — take each into SHAPES and calibrate anew",
    );
  });
});
