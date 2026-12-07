import { afterEach, describe, expect, it } from "vitest";
import { analyzeNoteSource } from "../src/noteSource.ts";
import { NOTE_BUDGET, PIECE_SHARE, readAsTextParts, setNoteBudget, setPieceShare } from "../src/inlineParseBudget.ts";

/**
 * A block id on a line of its own names the block in front of it (`noteSource.ts`, Obsidian's rule). Where the note's
 * budget reads a note in pieces, no piece begins at such a line: the block stage lets no reading begin there
 * (`standaloneBlockId`, `holdBlocksWithTheirIds` in `blockStage.ts`), and the budget's own blocks begin nowhere the stage
 * does not let one begin (`noteBudgetRanges` in `inlineParseBudget.ts`). Review of L14, round nine: behind a heading of
 * the note's own the budget began a block of its own at the id — the line behind a heading began one — and read alone
 * in a piece the id named nothing; the note's blocks were without it, and nothing was reported unread (the judge at
 * seeds 70 to 77: some 1 700 findings in 30 000 notes).
 */

afterEach(() => {
  setNoteBudget(NOTE_BUDGET);
  setPieceShare(PIECE_SHARE, false);
});

const filler = Array.from({ length: 60 }, (_, i) => `para ${i} [[F${i}]] #f${i} and some words to weigh`).join("\n\n");
const blocks = ["| a | b |\n|---|---|\n| [[R]] | v |", "> quoted [[Q]]", "> [!tip] Title\n> body [[C]]", "- item [[I]]\n- item two", "## Head [[H]]", "# Head", "a paragraph [[P]]"];

describe("a block id alone behind a block, in a note its budget reads in pieces", () => {
  it("begins no piece and lists the id with its block, or reports its block unread", () => {
    expect.hasAssertions();
    let inPieces = 0;
    for (const block of blocks) {
      for (const behind of ["\n\n", "\n"]) {
        for (const id of ["^tid", " ^tid", "  ^tid"]) {
          for (const next of ["- next [[N]]", "after [[A]]", "| x | y |\n|---|---|\n| [[T]] | z |", "> next [[Q2]]"]) {
            const text = `${filler}\n\n${block}${behind}${id}\n${next}\n\n${filler}\n`;
            const named = analyzeNoteSource(text).blocks.filter((entry) => entry.id === "tid");
            for (const [budget, share, apart] of [[20_000, 0.5, true], [60_000, 0.5, false], [150_000, 0.05, true]] as const) {
              setNoteBudget(budget);
              setPieceShare(share, apart);
              const parts = readAsTextParts(text);
              const idLine = text.indexOf(id, filler.length);
              const where = `${JSON.stringify(`${block}${behind}${id}\n${next}`)} at ${budget}${apart ? " apart" : ""}`;
              if (parts.pieces.length > 0) inPieces++;
              expect(parts.pieces.some((piece) => piece.from === idLine), `no piece begins at the id: ${where}`).toBe(false);
              const read = analyzeNoteSource(text).blocks.filter((entry) => entry.id === "tid");
              const unread = [...parts.unread];
              for (const whole of named) {
                const listed = read.some((entry) => entry.from === whole.from);
                const reported = unread.some((range) => range.from <= whole.from && whole.from < range.to);
                expect(listed || reported, `the id with its block, or its block unread: ${where}`).toBe(true);
              }
              setNoteBudget(NOTE_BUDGET);
              setPieceShare(PIECE_SHARE, false);
            }
          }
        }
      }
    }
    // The note is read in pieces under each budget: the test sees what it guards.
    expect(inPieces).toBeGreaterThan(400);
  }, 120_000);
});
