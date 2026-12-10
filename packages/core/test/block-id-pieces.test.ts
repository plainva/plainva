import { afterEach, describe, expect, it } from "vitest";
import { analyzeNoteSource, planBlockLink, selectNoteFragment } from "../src/noteSource.ts";
import { readNoteLinks } from "../src/linkRewrite.ts";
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

describe("a block too heavy for one piece, with an id on its own line behind it", () => {
  // Round nine held such a block in one piece for its id: a list of 6 000 items behind which `^bid` stood was then
  // not read at all — 300 of 6 600 links and tags, the jump to `^bid` missing, "copy block link" refused (review of
  // L14, round nine, F-1). The block is read in pieces again, and its id names the whole block (`ReadPiece.continues`).
  const list = (n: number) => Array.from({ length: n }, (_, i) => `- item ${i} [[L${i}]]`).join("\n");
  // Paragraphs of a quote, apart: a quote of one paragraph is too heavy for a piece and not read, with an id or none.
  const quote = (n: number) => Array.from({ length: n }, (_, i) => `> line ${i} [[Q${i}]]`).join("\n>\n");

  it("reads its links, names the whole block by its id, and writes no second id", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    for (const [shape, body, n] of [["list", list(6_000), 6_000], ["quote", quote(6_000), 6_000]] as const) {
      const text = `# Note\n\nintro\n\n${body}\n\n^bid\n\nafter [[A]]\n`;
      const parts = readAsTextParts(text);
      const start = text.indexOf(shape === "list" ? "- item 0" : "> line 0");
      expect(parts.pieces.some((piece) => piece.continues === start), `${shape}: read in pieces`).toBe(true);
      const links = readNoteLinks(text);
      const unread = links.unread.filter((range) => range.from < text.indexOf("^bid") && range.to > start);
      if (shape === "list") {
        expect(links.links.filter((link) => link.target.startsWith("L")).length, "every item's link").toBe(n);
        expect(unread, "nothing of the list unread").toEqual([]);
      }
      const named = analyzeNoteSource(text).blocks.filter((block) => block.id === "bid");
      expect(named.map((block) => block.from), `${shape}: the id names the whole block`).toEqual([start]);
      const jump = selectNoteFragment(text, "#^bid");
      expect(jump.status === "found" && jump.range.from, `${shape}: the jump`).toBe(start);
      // Copying a block link anywhere in the whole block takes its id, or refuses: never a second one.
      for (const line of [0, Math.floor(n / 2), n - 1]) {
        const at = text.indexOf(shape === "list" ? `- item ${line} ` : `> line ${line} `);
        const plan = planBlockLink(text, at + 3);
        if (shape === "list") expect(plan.kind === "block" && plan.insert?.text.trim(), `${shape} line ${line}: an item names itself`).toMatch(/^\^[a-z0-9]{6}$/);
        else expect(plan.kind === "refused" || (plan.kind === "block" && plan.id === "bid" && plan.insert === null), `${shape} line ${line}: ${JSON.stringify(plan)}`).toBe(true);
      }
      const onId = planBlockLink(text, text.indexOf("^bid"));
      expect(onId, `${shape}: on the id's line`).toEqual({ kind: "block", id: "bid", insert: null });
    }
  }, 120_000);
});

describe("a list right behind a paragraph, read in pieces, with an id on its own line behind it", () => {
  // Review of L14, round ten (the search `cls9`, nine of 297 notes): a list that interrupts a paragraph begins a block of
  // the note where no reading may begin (`LINE_BLOCK_START`), and the list's pieces went on with the paragraph in front
  // of it — the id behind the list named the paragraph and the list together, the jump landed on the paragraph, some
  // 8 000 characters early once. The pieces go on with the block that begins on the list's line (`LINE_TOP_BEGINS`).
  const items = (n: number, marker: (i: number) => string) => Array.from({ length: n }, (_, i) => `${marker(i)}item ${i} [[L${i}]]`).join("\n");

  it("names the list from where the note read whole begins it, and jumps there", () => {
    expect.hasAssertions();
    const shapes: Array<[string, string]> = [
      ["a list behind a paragraph", `intro words\n${items(6_000, () => "- ")}`],
      ["a numbered list behind a paragraph", `intro words\n${items(6_000, (i) => `${i + 1}. `)}`],
      ["a list behind an id of its own", `before\n\n^pid\n${items(6_000, () => "- ")}`],
    ];
    for (const [shape, body] of shapes) {
      const text = `# Note\n\n${body}\n\n^bid\n\nafter [[A]]\n`;
      setNoteBudget(Number.MAX_SAFE_INTEGER);
      const whole = analyzeNoteSource(text).blocks.filter((block) => block.id === "bid").map((block) => block.from);
      setNoteBudget(NOTE_BUDGET);
      expect(readAsTextParts(text).pieces.length, `${shape}: read in pieces`).toBeGreaterThan(1);
      const start = text.search(/^(?:- |1\. )item 0 /m);
      expect(whole, `${shape}: read whole`).toEqual([start]);
      expect(analyzeNoteSource(text).blocks.filter((block) => block.id === "bid").map((block) => block.from), shape).toEqual(whole);
      const jump = selectNoteFragment(text, "#^bid");
      expect(jump.status === "found" && jump.range.from, `${shape}: the jump`).toBe(start);
      expect(planBlockLink(text, text.indexOf("^bid")), `${shape}: on the id's line`).toEqual({ kind: "block", id: "bid", insert: null });
    }
  }, 120_000);
});

describe("a block whose lines are indented, read in pieces, with an id on its own line behind it", () => {
  // Review of L14, round ten (the judge, seeds 80 to 87: 38 notes): a block of the note's top level may stand up to three
  // blanks in. The block begins behind them, the line before them: a piece that began on such a line was not seen to begin
  // its own block where the note's begins, and where the note's block began on one, the piece named it from the line's
  // start. Either way the id behind the block named another place than the note read whole names, and nothing was
  // reported there.
  const items = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");

  it("names the block from where the note read whole begins it, and jumps there", () => {
    expect.hasAssertions();
    const shapes: Array<[string, string, RegExp]> = [
      ["a list two blanks in", items(6_000, (i) => `  - item ${i} [[L${i}]]`), /^ {2}- item 0 /m],
      ["a list three blanks in", items(6_000, (i) => `   - item ${i} [[L${i}]]`), /^ {3}- item 0 /m],
      ["a list whose items go on two blanks in", `-\t- ### S\n${items(6_000, (i) => `  - item ${i} [[L${i}]]`)}`, /^-\t- ### S/m],
      ["a quote two blanks in", items(6_000, (i) => `  > line ${i} [[Q${i}]]\n  >`), /^ {2}> line 0 /m],
      ["a quote whose lines go on two blanks in", `> first [[F]]\n>\n${items(6_000, (i) => `  > line ${i} [[Q${i}]]\n  >`)}`, /^> first /m],
    ];
    for (const [shape, body, first] of shapes) {
      const text = `# Note\n\n${body}\n\n^bid\n\nafter [[A]]\n`;
      setNoteBudget(Number.MAX_SAFE_INTEGER);
      const whole = analyzeNoteSource(text).blocks.filter((block) => block.id === "bid").map((block) => block.from);
      setNoteBudget(NOTE_BUDGET);
      expect(readAsTextParts(text).pieces.length, `${shape}: read in pieces`).toBeGreaterThan(1);
      const line = text.search(first);
      const start = line + /^ */.exec(text.slice(line))![0].length;
      expect(whole, `${shape}: read whole, behind the blanks`).toEqual([start]);
      expect(analyzeNoteSource(text).blocks.filter((block) => block.id === "bid").map((block) => block.from), shape).toEqual(whole);
      const jump = selectNoteFragment(text, "#^bid");
      expect(jump.status === "found" && jump.range.from, `${shape}: the jump`).toBe(start);
      expect(planBlockLink(text, text.indexOf("^bid")), `${shape}: on the id's line`).toEqual({ kind: "block", id: "bid", insert: null });
    }
  }, 180_000);
});

describe("an id behind a task item whose first words ask for a label, in a note read in pieces", () => {
  // Review of L14, round nine, F-4, and round ten (`cls9`, five of 297 notes): the first paragraph of a task item begins
  // at its checkbox where a footnote's call stands right behind it and is defined in the note, four characters later
  // where the piece, which sees no definition, reads it as text. The id on a line of its own behind the item then named
  // a block four characters later than the note read whole has it, and nothing was reported there.
  it("lists the block where the note read whole does, or reports where it begins", () => {
    expect.hasAssertions();
    const tasks = Array.from({ length: 6_000 }, (_, i) => `- [ ] item ${i} [[L${i}]]`).join("\n");
    for (const head of ["[^1]", "[r1]", "[x][r1]"]) {
      const text = `# Note\n\n${tasks}\n- [x] ${head} last item\n\n  ^tid\n\n[^1]: A footnote.\n\n[r1]: R1.md\n`;
      setNoteBudget(Number.MAX_SAFE_INTEGER);
      const whole = analyzeNoteSource(text).blocks.find((block) => block.id === "tid")!.from;
      expect(whole, `${head}: read whole, the paragraph begins at the checkbox`).toBe(text.indexOf("[x] "));
      setNoteBudget(NOTE_BUDGET);
      expect(readAsTextParts(text).pieces.some((piece) => piece.from <= whole && whole < piece.to), `${head}: in a piece`).toBe(true);
      const listed = analyzeNoteSource(text).blocks.find((block) => block.id === "tid")!.from;
      const unread = readNoteLinks(text).unread;
      expect(listed === whole || unread.some((range) => range.from <= whole && whole < range.to), `${head}: listed at ${listed}, read whole at ${whole}`).toBe(true);
      expect(planBlockLink(text, text.indexOf("^tid")), `${head}: on the id's line`).toEqual({ kind: "block", id: "tid", insert: null });
    }
  }, 120_000);
});
