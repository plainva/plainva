import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { NOTE_BUDGET, setNoteBudget } from "../src/inlineParseBudget.ts";
import { readAsItIs } from "../scripts/perf/note-budget.ts";
import { sweep } from "./sweep.ts";

const CORE = new URL("..", import.meta.url).pathname;

/**
 * Notes that ran a reader of the phone out of 128 MB, each read again by the
 * index and the note source in a process of its own under that heap
 * (`scripts/perf/note-budget.ts --child`): tables of many links a row, and
 * what the budget reads formatted at its most. The CI runs this file beside
 * `note-budget-found.test.ts` (each takes minutes).
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

const underHeap = (note: string, units: number, parses: readonly string[] = ["index", "tree"]) => {
  for (const parse of parses) {
    const run = spawnSync(process.execPath, ["--max-old-space-size=128", "--import", "tsx", "scripts/perf/note-budget.ts", "--child", note, String(units), "1", parse, "bounded"], { cwd: CORE, encoding: "utf8", timeout: 240_000 });
    expect(run.status, `${parse}: ${(run.stderr ?? "").slice(-300)}`).toBe(0);
    expect(run.stdout).toMatch(/^ok \d+/m);
  }
};

describe("tables of many wiki links a row", () => {
  // Review of L14, round five (M-1): at the weight fitted to three wiki links a row, a table of ten a row and one of
  // twenty columns of one each ran the phone's index and a rename out of 128 MB at the edge of the note's budget. A
  // rename holds more of each link than the index: it is read as well, at the edge and at three times it.
  for (const form of ["tablewiki10", "tablecols20"]) {
    sweep(`${form}: at the edge of the note's budget, and at three times it, read by the index, the note source and a rename under 128 MB`, () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const most = readAsItIs(form);
      expect(most).toBeGreaterThan(0);
      underHeap(form, most, ["index", "tree", "rename"]);
      underHeap(form, 3 * most, ["index", "tree", "rename"]);
    }, 600_000);
  }
  // The note budget's check on the runner (2026-11-30): three wiki links a row at ten times the edge, 344 000 rows read
  // as text. The scan kept every row it weighed for the next, 60 MB, and the index ran out of 128 MB.
  sweep("tablewiki: at ten times its edge, read by the index and the note source under 128 MB", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const most = readAsItIs("tablewiki");
    expect(most).toBeGreaterThan(0);
    underHeap("tablewiki", 10 * most);
  }, 600_000);
});

/**
 * The weight is an upper bound (review of L14, round three): what the note's
 * budget reads formatted parses under the heap. Short paragraphs each with a
 * link, a picture and a wiki link, references with a destination whose
 * definitions are read as text, and paragraphs full of brackets ran the
 * phone's readers out of 128 MB — 4 400 short paragraphs (0.42 MB) at the most
 * the budget read formatted, 20 000 references (2 MB) with their definitions
 * read as text. Each at that most, and at three times it, read by the index and
 * the note source under 128 MB, and the references at the review's size. The edge search of the
 * performance workflow draws such notes from every building block
 * (`note-budget.ts --edge`).
 */
describe("what the note's budget reads formatted parses under the heap", () => {
  // And a table read row by row, whose rows' links are held to the note's end (round four: rows of three Markdown links
  // ran the phone's index out of 128 MB from about 27 000 rows, which the budget read up to 56 000), at 30 000 rows.
  for (const form of ["shortlinks", "bracketparas", "refslinked", "tablemd", "tablewww"] as const) {
    it(`${form}: at the most the budget reads formatted, and at three times that`, () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const most = readAsItIs(form);
      expect(most).toBeGreaterThan(0);
      underHeap(form, most);
      underHeap(form, 3 * most);
      // The review's references: 20 000 of them in paragraphs of fifty, their definitions read as text (2 MB).
      if (form === "refslinked") underHeap(form, 20_000);
      if (form === "tablemd" || form === "tablewww") underHeap(form, 30_000);
    }, 600_000);
  }
});
