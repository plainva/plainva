import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { edge, hunt, noteSearchVerdict, reportNoteSearch } from "../scripts/perf/note-budget.js";

/**
 * The note searches (`--hunt`, `--edge`) stop after their minutes. A note they
 * never came to is never a pass: a search the time cut short has no verdict and
 * is not green (follow-up to tabellen-suche-nachzug, 2026-12-24: the edge search
 * said "every note passes" after 15 of 40 notes, as the table search did until B1).
 */
describe("the note searches' verdict", () => {
  afterEach(() => vi.restoreAllMocks());

  it("has no verdict when the minutes are too short to read a note, and says so", () => {
    expect.hasAssertions();
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
    // Without the workflow's variables: a unit test run in CI writes no summary and no annotation of the search.
    expect(hunt(["--hunt", "3", "--minutes", "0", "--seed", "1"], {})).toBe("no-verdict");
    expect(lines.at(-1)).toMatch(/^hunt {5}0 of 3 notes read in \d+ s: NO VERDICT — 0 min did not suffice to read every note \(3 never read\)/);
    expect(edge(["--edge", "4", "--minutes", "0", "--seed", "1"], {})).toBe("no-verdict");
    expect(lines.at(-1)).toMatch(/^edge {5}0 of 4 edge notes read in \d+ s: NO VERDICT — 0 min did not suffice to read every note \(4 never read\)/);
    expect(lines.join("\n")).not.toMatch(/every note passes/);
  });

  it("passes only with every note asked for reached, and fails on a note that failed however many were read", () => {
    expect.hasAssertions();
    expect(noteSearchVerdict({ search: "hunt", shell: "phone", asked: 40, reached: 40, failed: [], seconds: 900, minutes: 20 })).toEqual({
      outcome: "pass",
      title: "Note budget search (phone): every note passes",
      line: "hunt     40 of 40 notes read in 900 s: every note passes",
    });
    const cut = noteSearchVerdict({ search: "edge", shell: "desktop", asked: 40, reached: 15, tried: 15, failed: [], seconds: 1201, minutes: 20 });
    expect(cut.outcome).toBe("no-verdict");
    expect(cut.line).toBe("edge     15 of 40 edge notes read in 1201 s: NO VERDICT — 20 min did not suffice to read every note (25 never read); no note failed, and this is no finding at a note, but the run is not green");
    expect(noteSearchVerdict({ search: "hunt", shell: "phone", asked: 40, reached: 15, failed: ["mix:1:4"], seconds: 1201, minutes: 20 }).outcome).toBe("fail");
    // A note that is no edge was reached: there was nothing to read at it, and it keeps no verdict from the search.
    const skipping = noteSearchVerdict({ search: "edge", shell: "phone", asked: 60, reached: 60, tried: 52, failed: [], seconds: 700, minutes: 20 });
    expect(skipping).toEqual({ outcome: "pass", title: "Note budget edge search (phone): every note passes", line: "edge     60 of 60 edge notes read in 700 s, 8 no edge: every note passes" });
    expect(noteSearchVerdict({ search: "edge", shell: "phone", asked: 60, reached: 60, tried: 60, failed: ["edge:1:4:100", "edge:1:9:7"], seconds: 700, minutes: 20 }).line).toBe(
      "edge     60 of 60 edge notes read in 700 s: 2 FAILED (edge:1:4:100, edge:1:9:7)",
    );
  });

  it("says in the job's summary and in an annotation which of the two a red run is", () => {
    expect.hasAssertions();
    const dir = mkdtempSync(join(tmpdir(), "note-search-summary-"));
    try {
      const summary = join(dir, "summary.md");
      const lines: string[] = [];
      vi.spyOn(console, "log").mockImplementation((line: string) => void lines.push(line));
      const env = { GITHUB_ACTIONS: "true", GITHUB_STEP_SUMMARY: summary };
      reportNoteSearch(noteSearchVerdict({ search: "edge", shell: "phone", asked: 40, reached: 15, failed: [], seconds: 1201, minutes: 20 }), env);
      reportNoteSearch(noteSearchVerdict({ search: "hunt", shell: "desktop", asked: 40, reached: 40, failed: ["mix:1:4"], seconds: 900, minutes: 20 }), env);
      reportNoteSearch(noteSearchVerdict({ search: "hunt", shell: "phone", asked: 40, reached: 40, failed: [], seconds: 900, minutes: 20 }), env);
      expect(lines).toEqual([
        "::error title=Note budget edge search (phone)%3A no verdict%2C the time ran out::15 of 40 edge notes read in 1201 s: NO VERDICT — 20 min did not suffice to read every note (25 never read); no note failed, and this is no finding at a note, but the run is not green",
        "::error title=Note budget search (desktop)%3A a note failed::40 of 40 notes read in 900 s: 1 FAILED (mix:1:4)",
      ]);
      const written = readFileSync(summary, "utf8");
      expect(written).toContain("**Note budget edge search (phone): no verdict, the time ran out**\n\n15 of 40 edge notes read in 1201 s: NO VERDICT");
      expect(written).toContain("**Note budget search (desktop): a note failed**");
      expect(written).toContain("**Note budget search (phone): every note passes**\n\n40 of 40 notes read in 900 s: every note passes");
      // Outside a workflow nothing is written and nothing annotated.
      lines.length = 0;
      reportNoteSearch(noteSearchVerdict({ search: "hunt", shell: "phone", asked: 2, reached: 0, failed: [], seconds: 0, minutes: 0 }), {});
      expect(lines).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
