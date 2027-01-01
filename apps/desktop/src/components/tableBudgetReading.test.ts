import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { budgetReadingFailed, forgetNoteBlocks } from "@plainva/core";
import { buildMarkdownTable, parseMarkdownTable, planTableInsertion, setCell, startsHtmlBlockAsMarkdown, tableInRange } from "@plainva/ui";
import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { tableReadingsField } from "../../../../packages/ui/src/components/tableProof";
import { forceFullParse } from "../test-parse";

/**
 * A table never stands on a line reading that failed (`writesFromBudgetReadings.test.ts`).
 * Where a line starting with `<` ends a table is read by micromark through the
 * note budget (`startsHtmlBlockAsMarkdown`); where that reading meets an inner
 * error, the end is not known: no table is drawn, so nothing is written over
 * it. A new table from the menu is planned from its size and the lines around
 * the caret alone, whatever a reading met. The fault is injected into the
 * block stage for texts that carry a mark, as in `budgetReadingWrites.test.ts`.
 */

const MARK = "BUDGET-FAULT-MARK";
// A line reaches the block stage where it could cost the parser its budget (`mayReachABudget`): many `]`.
const HEAVY = "]".repeat(20_001);
vi.mock("../../../../packages/core/src/blockStage.ts", async (original) => {
  const stage = await original<typeof import("../../../../packages/core/src/blockStage.ts")>();
  return {
    ...stage,
    readNoteBlocks: (text: string, ...rest: unknown[]) => {
      if (text.includes(MARK)) throw new Error("an injected fault of the block stage");
      return (stage.readNoteBlocks as (...args: unknown[]) => ReturnType<typeof stage.readNoteBlocks>)(text, ...rest);
    },
  };
});

beforeEach(() => {
  expect.hasAssertions();
  forgetNoteBlocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("a table whose end hangs on a line whose reading failed", () => {
  it("draws no table where the line below a row was not read, and remembers no verdict for it", () => {
    const line = `<x-${MARK} a="${HEAVY}">`;
    const src = `| a | b |\n| - | - |\n| 1 | 2 |\n${line}`;
    expect(parseMarkdownTable(src)).toBeNull();
    expect(budgetReadingFailed(line)).toBe(true);
    expect(startsHtmlBlockAsMarkdown(line)).toBeNull();
    // The same table with a line that is read is drawn, without it.
    expect(parseMarkdownTable("| a | b |\n| - | - |\n| 1 | 2 |\n<x-y>")?.rows).toEqual([["1", "2"]]);
  });

  it("reads a tag's opening alone where only kinds 1 and 6 can start, which no budget meets", () => {
    // Not ending with `>`, the line can start no tag alone (kind 7): only its
    // opening is read, a few characters, and the heavy rest never is (review
    // of tabellenende-wie-markdown, round 1, F4).
    const line = `<x-${MARK} a="${HEAVY}" | 3`;
    expect(startsHtmlBlockAsMarkdown(line)).toBe(false);
    expect(budgetReadingFailed(line)).toBe(false);
    expect(parseMarkdownTable(`| a | b |\n| - | - |\n| 1 | 2 |\n${line}`)?.rows.length).toBe(2);
    // The opening of an HTML block of kind 6, however heavy the rest.
    expect(startsHtmlBlockAsMarkdown(`<div ${MARK} ${HEAVY} | 3`)).toBe(true);
  });

  it("draws no table whose head was not read", () => {
    const head = `<!${MARK} ${HEAVY} | b`;
    expect(parseMarkdownTable(`${head}\n--- | ---\n1 | 2`)).toBeNull();
    expect(budgetReadingFailed(head)).toBe(true);
  });

  it("draws and writes no table the readings of the note could not read (`tableProofAt`), also after a cell edit", () => {
    const table = "| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |\n";
    const at = (state: EditorState) => {
      const from = state.doc.toString().indexOf("| a | b |");
      const range = tableStartingAt(state, from);
      return range ? tableInRange(state, range.from, range.to) : null;
    };
    const create = (doc: string) => forceFullParse(EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), tableReadingsField] }));
    // A stretch above the table whose reading fails: nothing below it is a table.
    let state = create(`<x-${MARK} a="${HEAVY}">\n\n${table}`);
    const failed = at(state);
    expect(failed?.model ?? null).toBeNull();
    // Read, the same table is drawn and written.
    state = create(`x\n\n${table}`);
    const read = at(state);
    expect(read?.model?.rows.length).toBe(2);
    expect(read?.write(setCell(read.model!, "header", 0, 0, "q"))).not.toBeNull();
    // A cell typed so that the table's reading fails: not carried, read again, and no table.
    const cell = state.doc.toString().indexOf("| 3") + 2;
    state = forceFullParse(state.update({ changes: { from: cell, insert: `${MARK} ${HEAVY}` } }).state);
    const typed = at(state);
    expect(typed?.model ?? null).toBeNull();
    expect(typed ? typed.write(setCell(read!.model!, "header", 0, 0, "q")) : null).toBeNull();
  });

  it("plans a new table from its size and the lines around the caret alone, whatever a reading met", () => {
    const built = buildMarkdownTable(2, 2).text;
    const before = planTableInsertion(built, "\n", "x", "\n", "");
    expect(startsHtmlBlockAsMarkdown(`<x-${MARK} a="${HEAVY}">`)).toBeNull();
    expect(planTableInsertion(built, "\n", "x", "\n", "")).toEqual(before);
    expect(before.insert).toContain(built);
  });
});
