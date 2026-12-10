import { afterEach, describe, expect, it } from "vitest";
import { DESKTOP_NOTE_BUDGET, INLINE_PARSE_BUDGET, mayReachABudget, NOTE_BUDGET, NOTE_READING, overBudgetInlineRanges, READER_READING, setNoteBudget, type BoundedRange, type MarkdownReading } from "../src/inlineParseBudget.ts";
import { mixedNote, rng } from "../scripts/perf/blockStageNotes.ts";
import { NOTE_FORMS } from "../scripts/perf/note-budget.ts";
import { sweep } from "./sweep.ts";

/**
 * The block stage runs only for a note where some budget may read a part as
 * text (`mayReachABudget`): an upper bound from the text alone. Held here
 * against the budgets themselves — wherever the bound says none can, the
 * reading with the block stage forced (an observer) reads nothing as text —
 * on the forms of the budget's calibration at sizes from far under their edge
 * to over it, on random notes of every block, and in both shells' budgets.
 * The bound is of use only where it is near: each form crosses it within a
 * few times the size where a budget first reads something as text — but a
 * table, which the bound does not weigh: a note with a delimiter row reaches
 * it at once (in the test vaults one note in thirty).
 */

afterEach(() => setNoteBudget(NOTE_BUDGET));

/** The reading with the block stage run whatever the bound says. */
const forced = (text: string, reading: MarkdownReading, previous?: readonly BoundedRange[]) => overBudgetInlineRanges(text, {}, reading, previous);

describe("the bound under which no budget reads anything as text", () => {
  for (const [shell, budget] of [["phone", NOTE_BUDGET], ["desktop", DESKTOP_NOTE_BUDGET]] as const) {
    sweep(`holds on the ${shell} for every form of the calibration, at every size up to its edge and beyond`, () => {
      expect.hasAssertions();
      setNoteBudget(budget);
      const wrong: string[] = [];
      const loose: string[] = [];
      for (const [form, make] of Object.entries(NOTE_FORMS)) {
        let firstRead = 0;
        let firstBound = 0;
        for (let n = 4; n <= 1 << 16; n = Math.ceil(n * 1.5)) {
          const text = `---\ntitle: T\n---\n\n# Title\n\n${make(n)}\n`;
          if (text.length > 4_000_000) break;
          for (const reading of [NOTE_READING, READER_READING]) {
            const reaches = mayReachABudget(text, reading);
            const read = forced(text, reading).length > 0;
            if (read && !reaches) wrong.push(`${form} ${n} ${reading.properties ? "note" : "reader"}`);
            if (reading === NOTE_READING && read && !firstRead) firstRead = text.length;
            if (reading === NOTE_READING && reaches && !firstBound) firstBound = text.length;
          }
          if (firstRead) break;
        }
        // Where a form reaches a budget at all, the bound is crossed first, and not long before (a table at once).
        const table = /[|:][ \t]*-|-[ \t]*[|:]/.test(make(4));
        if (firstRead && !table && (!firstBound || firstBound * 200 < firstRead)) loose.push(`${form}: bound from ${firstBound}, read from ${firstRead}`);
      }
      expect(wrong).toEqual([]);
      expect(loose).toEqual([]);
    }, 900_000);
  }

  it("holds for random notes of every block, with and without blocks an earlier decision read as text", () => {
    expect.hasAssertions();
    const r = rng(9090);
    const wrong: string[] = [];
    for (let k = 0; k < 300; k++) {
      // Notes of a few up to a few hundred kilobytes: under, near and over the budgets.
      let text = mixedNote(r);
      const times = Math.floor(r() * 40);
      for (let i = 0; i < times; i++) text += `\n\n${mixedNote(r)}`;
      const budget = r() < 0.5 ? NOTE_BUDGET : Math.floor(NOTE_BUDGET / (1 + r() * 50));
      setNoteBudget(budget);
      const reading = r() < 0.25 ? READER_READING : NOTE_READING;
      const previous: BoundedRange[] = r() < 0.3 ? [{ from: 0, to: Math.min(text.length, 40), block: true }] : [];
      if (!mayReachABudget(text, reading, previous) && forced(text, reading, previous).length > 0) wrong.push(`note ${k}, budget ${budget}`);
    }
    expect(wrong.slice(0, 3)).toEqual([]);
  }, 600_000);

  it("weighs a line that may be a heading as one: a note of short headings reaches the budget where its headings do", () => {
    expect.hasAssertions();
    // A heading weighs what the parser holds for a heading of its own (`W.heading`), far over its few characters. A note
    // of short headings, each over the note budget's line cost by that weight alone, reaches the budget where no line
    // of it weighs much as text — the bound weighs each line at least as a heading would (review of L14, 2026-12-01).
    setNoteBudget(NOTE_BUDGET);
    const wrong: string[] = [];
    // Between blank lines, right under each other, and in turn with a line of text, each at the fewest lines that reach
    // the budget: the bound weighs a block for every line, the scan one for a run of headings, so that the heading's own
    // weight shows only where headings and text meet on every line, and only just over the budget (a bound that weighed
    // no heading came to 95 % of such a note's weight and lived through notes a quarter over the budget).
    for (const line of ["# h", "###### x [[A]]", "# #t", "# h\nx", "## a [[A]]\ntext #t"]) for (const between of ["\n\n", "\n"]) {
      const note = (n: number) => Array.from({ length: n }, () => line).join(between);
      let below = 1;
      let n = 1_024;
      while (n <= 1 << 20 && forced(note(n), NOTE_READING).length === 0) {
        below = n;
        n = Math.ceil(n * 1.25);
      }
      expect(n <= 1 << 20, line).toBe(true);
      // The fewest lines that reach the budget: between the last that does not and the first that does.
      while (n - below > 1) {
        const mid = (n + below) >> 1;
        if (forced(note(mid), NOTE_READING).length > 0) n = mid;
        else below = mid;
      }
      if (!mayReachABudget(note(n), NOTE_READING)) wrong.push(`${line} × ${n} ${JSON.stringify(between)}`);
    }
    expect(wrong).toEqual([]);
  }, 300_000);

  it("counts a run of lines across `\\r\\n` as one, and ends it only at a blank line", () => {
    expect.hasAssertions();
    // A paragraph of `]` over the paragraph budget, its lines ended by `\r\n`: one run of lines, over the bound.
    const lines = Math.ceil(Math.sqrt(INLINE_PARSE_BUDGET) / 20) * 4;
    for (const end of ["\n", "\r\n", "\r"]) {
      const text = Array.from({ length: lines }, () => "x]".repeat(20)).join(end);
      expect(forced(text, NOTE_READING).length, JSON.stringify(end)).toBeGreaterThan(0);
      expect(mayReachABudget(text, NOTE_READING), JSON.stringify(end)).toBe(true);
    }
  });
});
