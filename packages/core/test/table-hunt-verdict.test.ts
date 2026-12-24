import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hunt, huntVerdict, reportHunt, reportSteps, stepLine, type StepTimed } from "../scripts/perf/table-budget.js";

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
    // Without the workflow's variables: a unit test run in CI writes no summary and no annotation of the search.
    expect(hunt(["--hunt", "3", "--minutes", "0", "--seed", "1"], {})).toBe("no-verdict");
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

  it("says in the job's summary and in an annotation which of the two a red run is", () => {
    expect.hasAssertions();
    const dir = mkdtempSync(join(tmpdir(), "hunt-summary-"));
    try {
      const summary = join(dir, "summary.md");
      const lines: string[] = [];
      vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
      const env = { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary };
      reportHunt(huntVerdict({ asked: 200, tried: 187, failed: [], seconds: 1201, minutes: 20 }), env);
      reportHunt(huntVerdict({ asked: 200, tried: 200, failed: ["gen:1:4"], seconds: 900, minutes: 20 }), env);
      reportHunt(huntVerdict({ asked: 200, tried: 200, failed: [], seconds: 900, minutes: 20 }), env);
      expect(lines).toEqual([
        "::error title=Table budget search%3A no verdict%2C the time ran out::187 of 200 tables read in 1201 s: NO VERDICT — 20 min did not suffice to read every table (13 never read); no table failed, and this is no finding at a table, but the run is not green",
        "::error title=Table budget search%3A a table failed::200 of 200 tables read in 900 s: 1 FAILED (gen:1:4) — take each into SHAPES and calibrate anew",
      ]);
      const written = readFileSync(summary, "utf8");
      expect(written.split("\n\n").filter(Boolean).slice(0, 2)).toEqual([
        "**Table budget search: no verdict, the time ran out**",
        "187 of 200 tables read in 1201 s: NO VERDICT — 20 min did not suffice to read every table (13 never read); no table failed, and this is no finding at a table, but the run is not green",
      ]);
      expect(written).toContain("**Table budget search: a table failed**");
      expect(written).toContain("**Table budget search: every table passes**\n\n200 of 200 tables read in 900 s: every table passes");
      // Outside a workflow nothing is written and nothing annotated.
      lines.length = 0;
      reportHunt(huntVerdict({ asked: 2, tried: 0, failed: [], seconds: 0, minutes: 0 }), {});
      expect(lines).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

/**
 * The block stage's step as the search timed it, reported beside the verdict and never judged by it (coordination,
 * 2026-12-21): the bound of `stepWithin` (8 times and 50 ms) is measured on the runner, not only on one machine.
 */
describe("the table hunt's report of the stage's step", () => {
  // Measured on 2026-12-21 (the largest ratio of the 17 steps in 1 000 tables, and one far under the bound).
  const near: StepTimed = { name: "gen:202278:146", factor: 2, below: 149, at: 150, belowMs: 6.41, atMs: 37.4, runs: 2 };
  const far: StepTimed = { name: "gen:553999:92", factor: 4, below: 103, at: 104, belowMs: 150.21, atMs: 219.27, runs: 2 };

  it("names the rows, both times, their ratio and the share of the bound, and marks a step over the report's mark", () => {
    expect.hasAssertions();
    expect(stepLine(near)).toBe("step     gen:202278:146 at 2 x: 149 / 150 rows, 6.4 / 37.4 ms (fastest of 2), ratio 5.83, 37 % of the bound");
    expect(stepLine(far)).toBe("step     gen:553999:92 at 4 x: 103 / 104 rows, 150.2 / 219.3 ms (fastest of 2), ratio 1.46, 18 % of the bound");
    // A ratio of 6, or more than 60 % of the bound, is marked for a proposal; the bound itself does not move.
    expect(stepLine({ ...near, atMs: 39 })).toMatch(/ratio 6\.08, 39 % of the bound — over the report's mark/);
    expect(stepLine({ ...far, atMs: 760 })).toMatch(/ratio 5\.06, 61 % of the bound — over the report's mark .*the bound stays$/);
    expect(stepLine({ ...far, atMs: 750 })).not.toMatch(/report's mark/);
  });

  it("writes a table of the steps and their largest ratio and share into the job's summary, nothing outside a workflow", () => {
    expect.hasAssertions();
    const dir = mkdtempSync(join(tmpdir(), "hunt-steps-"));
    try {
      const summary = join(dir, "summary.md");
      reportSteps([near, far], { GITHUB_STEP_SUMMARY: summary });
      const written = readFileSync(summary, "utf8");
      expect(written).toContain("**The block stage's step, 2 tables (a report; the bound is 8 times and 50 ms)**: largest ratio 5.83, largest share of the bound 37 %");
      expect(written).toContain("| gen:202278:146 | 2 | 149 / 150 | 6.4 / 37.4 | 5.83 | 37 % |");
      expect(written).toContain("| gen:553999:92 | 4 | 103 / 104 | 150.2 / 219.3 | 1.46 | 18 % |");
      reportSteps([], { GITHUB_STEP_SUMMARY: summary });
      expect(readFileSync(summary, "utf8")).toContain("No table of this search had a step of the block stage to time.");
      const before = readFileSync(summary, "utf8");
      reportSteps([near], {});
      expect(readFileSync(summary, "utf8")).toBe(before);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
