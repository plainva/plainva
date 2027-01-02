import { afterAll, describe, expect, it } from "vitest";
import { fenceContainers, mayReachABudget, NOTE_BUDGET, noteWeights, overBudgetInlineRanges, setNoteBudget } from "../src/inlineParseBudget.ts";
import { sweep } from "./sweep.ts";

/**
 * Lines of fenced code in quotes and list items weigh the containers they stand
 * in (`index-speicher-listen-mit-zaeunen`, 2026-12-24). Until then a line of
 * code weighed its characters and the line alone: the edge search found list
 * items opened by a fence (`edge:995678:2`, 0.27 MB) that ran the phone's index
 * out of 128 MB within the note's budget, and a fence two quotes deep took 1.65
 * times the heap its weight allowed. The parser reads each line of code behind
 * the markers of its containers, as a line of text in them; what the code itself
 * begins with is no marker.
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

function weightOf(note: string): number {
  let total = 0;
  setNoteBudget(Number.MAX_SAFE_INTEGER);
  try {
    overBudgetInlineRanges(note, { note: (value) => (total = value) });
  } finally {
    setNoteBudget(NOTE_BUDGET);
  }
  return total;
}

/** A note of `n` fenced blocks of three lines of code, each opened behind `open` and continued behind `cont`. */
const fences = (open: string, cont: string, n: number, code = (i: number) => `x${i} = 1`) =>
  `# Note\n\n${Array.from({ length: n }, (_, i) => `${open}\`\`\`\n${cont}${code(i)}\n${cont}${code(i + 1)}\n${cont}${code(i + 2)}\n${cont}\`\`\``).join("\n\n")}\n`;

describe("a line of fenced code weighs the containers it stands in", () => {
  const W = noteWeights();
  const n = 400;
  const top = weightOf(fences("", "", n));

  it("two quotes deep: two markers on each of its lines", () => {
    expect.hasAssertions();
    const quoted = weightOf(fences("> > ", "> > ", n));
    // Five lines a block (the fences and three of code), each behind two markers; their characters four more a line.
    expect(quoted - top).toBe(n * 5 * (2 * W.marker + 4));
  });

  it("in a list item: the item on the line its fence opens, a level on each line", () => {
    expect.hasAssertions();
    const listed = weightOf(fences("- ", "  ", n));
    expect(listed - top).toBe(n * (W.item + 5 * (W.marker + 2)));
  });

  it("a fence in an item in a quote: both levels", () => {
    expect.hasAssertions();
    const nested = weightOf(fences("> - ", ">   ", n));
    expect(nested - top).toBe(n * (W.item + 5 * (2 * W.marker + 4)));
  });

  it("what the code begins with is no marker: a block of YAML lists weighs as its characters do", () => {
    expect.hasAssertions();
    // The same characters, once beginning with list and quote markers, once not: the parser reads both as code.
    const yaml = weightOf(fences("", "", n, (i) => `- a${i}: 1`));
    const plain = weightOf(fences("", "", n, (i) => `x a${i}: 1`));
    const quotes = weightOf(fences("", "", n, (i) => `> a${i}: 1`));
    expect(yaml).toBe(plain);
    expect(quotes).toBe(plain);
  });

  it("in a container too: code beginning with markers weighs the container's levels, not its own markers", () => {
    expect.hasAssertions();
    // Each line of code is read behind the markers of its container; what follows them is code. The levels a line
    // reads at its start are capped at those of the line its fence opens: `> > > c` two quotes deep is two levels.
    const containers: [string, string][] = [
      ["- ", "  "],
      ["> > ", "> > "],
      ["> - ", ">   "],
    ];
    const codes: [string, string][] = [
      ["- a: 1", "x a: 1"],
      ["> a: 1", "x a: 1"],
      ["- - - b", "x x x b"],
      ["> > > c", "x x x c"],
      ["1. a 2", "xx a 2"],
    ];
    for (const [open, cont] of containers) {
      for (const [marked, plain] of codes) {
        expect(weightOf(fences(open, cont, n, () => marked)), `${JSON.stringify(open)} ${JSON.stringify(marked)}`).toBe(
          weightOf(fences(open, cont, n, () => plain)),
        );
      }
    }
  });
});

describe("the containers a fence stands in on the line it opens on", () => {
  // Review of `index-speicher-listen-mit-zaeunen` (2026-12-27). F1: a fence on a footnote's label stands in the
  // footnote, and its code, indented into it, too — the label weighed no level, and a note of them ran the phone's index
  // out of 128 MB within its budget. F4: the levels of a line ran over at 65 535. F3 (blanks the parser reads as no
  // container weighed levels) stays: at the head that took those levels away, a note of fences indented by three read
  // whole ran the phone's index out of 128 MB (a fence indented at the top weighed no block then; it weighs one since
  // `index-gewicht-eingerueckt-oben`, and F3 waits for a proof of its own).
  const W = noteWeights();
  const n = 400;

  // Each comparison is between two notes whose fences stand alike behind the margin: a fence there weighs otherwise
  // than one at it, whatever its containers, so each form is held to one of the same kind.
  const indented = weightOf(fences(" ", " ", n));

  it("a fence on a footnote's label: the footnote on each of its lines", () => {
    expect.hasAssertions();
    // Against a fence indented by one: the label five characters more on the fence's line, three blanks more in front
    // of each later line, and one level on each of the five lines. The fence indented by one begins a block at the top
    // (`LINE_TOP_BEGINS`); each label but the first stands behind the footnote in front, whose last line is indented by
    // four, across a blank, and weighs none (`deepBefore` in `add`).
    const footnote = weightOf(fences("[^f]: ", "    ", n));
    expect(footnote - indented).toBe(n * (5 * W.marker + 5 + 4 * 3) - (n - 1) * W.block);
    // A label with dashes: four characters more, and the dashes weigh a level each as they did before the label
    // counted (F3 stays), on each of the five lines.
    expect(weightOf(fences("[^a-b-c]: ", "    ", n)) - footnote).toBe(n * (4 + 5 * W.marker));
  });

  it("a fence in an item on a footnote's label: the item on top of the footnote", () => {
    expect.hasAssertions();
    // Two characters more on the fence's line, two blanks more in front of each later line, the item, a level a line.
    expect(weightOf(fences("[^f]: - ", "      ", n)) - weightOf(fences("[^f]: ", "    ", n))).toBe(n * (W.item + 5 * W.marker + 2 + 4 * 2));
  });

  it("a fence indented by two or three at the top weighs a level, as it did before the label counted", () => {
    expect.hasAssertions();
    // Against a fence indented by one: one or two characters more on each of its five lines, and a level on each (F3
    // stays).
    expect(weightOf(fences("  ", "  ", n)) - indented).toBe(n * 5 * (1 + W.marker));
    expect(weightOf(fences("   ", "   ", n)) - indented).toBe(n * 5 * (2 + W.marker));
  });

  it("a fence indented by one to three at the top begins a block, as one at the margin does", () => {
    expect.hasAssertions();
    // `index-gewicht-eingerueckt-oben` (2027-01-02): `add` read an indented line behind a blank as going on with the
    // block in front of it, at the top too, where nothing stands open across its start and the parser begins a block
    // there. A note of fences indented by one weighed no block for any of them, 1 938 a fence against 3 298 at the
    // margin, and read whole at its budget (13 223 of them) it ran the phone's index out of 128 MB. Against the margin
    // now: the blanks as characters on each of the five lines, and from two of them a level each (F3).
    const margin = weightOf(fences("", "", n));
    expect(indented - margin).toBe(n * 5);
    expect(weightOf(fences("  ", "  ", n)) - margin).toBe(n * 5 * (2 + W.marker));
    expect(weightOf(fences("   ", "   ", n)) - margin).toBe(n * 5 * (3 + W.marker));
    // So does a paragraph indented at the top: at `main` one indented by one weighed no block either.
    const paragraphs = (pad: string) => `# Note\n\n${Array.from({ length: n }, (_, i) => `${pad}text ${i} here\n${pad}more ${i} there`).join("\n\n")}\n`;
    expect(weightOf(paragraphs(" ")) - weightOf(paragraphs(""))).toBe(n * 2);
    expect(weightOf(paragraphs("  ")) - weightOf(paragraphs(""))).toBe(n * 2 * (2 + W.marker));
  });

  it("an indented line in an item goes on with the item's block, behind a blank too", () => {
    expect.hasAssertions();
    // Something stands open across the start of the item's second paragraph: the item. It weighs no block of its own,
    // as before; only at the top does an indented line begin one.
    const items = (pad: string) => `# Note\n\n${Array.from({ length: n }, (_, i) => `- item ${i}\n\n${pad}more ${i} there`).join("\n\n")}\n`;
    const loose = weightOf(items("  "));
    const apart = weightOf(`# Note\n\n${Array.from({ length: n }, (_, i) => `- item ${i}\n\nmore ${i} there`).join("\n\n")}\n`);
    // Apart, the paragraph behind the item begins a block of its own, one more than in the item for each of them, less
    // the two blanks and whatever the item's level weighs of them.
    expect(apart - loose).toBeGreaterThan((n - 1) * (W.block - 2 * (1 + W.marker)));
  });

  it("counts the levels in front of a fence as the parser opens them", () => {
    expect.hasAssertions();
    // A level for each marker and label, one for each two blanks but the one behind a marker or a label, as
    // `tableMarkerCount` counts them; never fewer than it gives (a label's dashes).
    const cases: [string, number, boolean][] = [
      ["", 0, false],
      [" ", 0, false],
      ["   ", 1, false],
      ["-   ", 2, true],
      ["- ", 1, true],
      ["1.    ", 2, true],
      ["> > ", 2, false],
      [">    ", 2, false],
      ["[^f]: ", 1, false],
      ["[^f]:    ", 2, false],
      ["[^a-b-c]: ", 2, false],
      ["[^f]: - ", 2, true],
      ["> [^f]: - ", 3, true],
      ["  ", 1, false],
      ["    ", 2, false],
      ["  - ", 2, true],
      ["  -   ", 3, true],
      ["  1.    ", 3, true],
      ["  >   ", 3, false],
      ["\t", 2, false],
    ];
    for (const [prefix, levels, item] of cases) expect(fenceContainers(prefix), JSON.stringify(prefix)).toEqual({ levels, item });
  });

  it("a line of 20 000 quotes in front of a fence weighs each of them", () => {
    expect.hasAssertions();
    const k = 20_000;
    const behind = weightOf(`# Note\n\n${"> ".repeat(k)}\`\`\`\nx\n\`\`\`\n`);
    const none = weightOf(`# Note\n\n\`\`\`\nx\n\`\`\`\n`);
    // The fence's line behind k markers, and the two lines behind it, lazily out of the quotes: k levels on one line.
    expect(behind - none).toBeGreaterThanOrEqual(k * W.marker);
  }, 60_000);

  sweep("a line of 65 537 quotes in front of a fence weighs each of them", () => {
    expect.hasAssertions();
    const k = 65_537;
    const behind = weightOf(`# Note\n\n${"> ".repeat(k)}\`\`\`\nx\n\`\`\`\n`);
    const none = weightOf(`# Note\n\n\`\`\`\nx\n\`\`\`\n`);
    expect(behind - none).toBeGreaterThanOrEqual(k * W.marker);
  }, 240_000);
});

describe("the upper bound holds the weight of code in containers", () => {
  // `mayReachABudget` spares the block stage for a note no budget can reach: it must weigh each line at least as the
  // scan does. Just over its edge, every form here is read with a block as text, with the bound and without it.
  const forms: Record<string, (n: number) => string> = {
    "two quotes": (n) => fences("> > ", "> > ", n),
    "an item": (n) => fences("- ", "  ", n),
    "an item in a quote": (n) => fences("> - ", ">   ", n),
    "four quotes, a tilde fence": (n) => fences("> > > > ", "> > > > ", n).replaceAll("```", "~~~"),
    // A footnote's label in front of the fence, which the start of the line does not read as a marker (F5).
    "a fence on a footnote's label": (n) => fences("[^f]: ", "    ", n),
    "an item on a footnote's label": (n) => fences("[^f]: - ", "      ", n),
    "an item on a footnote's label in a quote": (n) => fences("> [^f]: - ", ">       ", n),
    // Lines of code of blanks alone weigh nothing but the line and their containers: the bound must weigh those too,
    // all of them (six levels a line weigh more than the block each line of the bound holds besides).
    // Thirty-two quotes behind a footnote's label, whose start reads no marker: only the fence's levels weigh them,
    // more than the rest of the line.
    "thirty-two quotes on a footnote's label": (n) =>
      `# Note\n\n${Array.from({ length: n }, (_, i) => `[^f${i}]: ${"> ".repeat(32)}\`\`\`\n${" ".repeat(68)}\`\`\``).join("\n\n")}\n`,
    // The same of tildes: the bound walks the containers in front of a fence on a line with three tildes too.
    "thirty-two quotes on a footnote's label, a tilde fence": (n) =>
      `# Note\n\n${Array.from({ length: n }, (_, i) => `[^f${i}]: ${"> ".repeat(32)}~~~\n${" ".repeat(68)}~~~`).join("\n\n")}\n`,
    "blank lines of code six items deep": (n) => {
      const pad = " ".repeat(12);
      const unit = (i: number) =>
        `- a${i}\n  - b\n    - c\n      - d\n        - e\n          - \`\`\`\n${pad}x${i}\n${`${pad}\n`.repeat(200)}${pad}y\n${pad}\`\`\``;
      return `# Note\n\n${Array.from({ length: n }, (_, i) => unit(i)).join("\n\n")}\n`;
    },
  };
  for (const [name, form] of Object.entries(forms)) {
    it(`${name}: where the scan reads a block as text, the bound says the note may reach the budget`, () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const read = (n: number) => overBudgetInlineRanges(form(n), {}).some((range) => range.block);
      let lo = 1;
      let hi = 64;
      while (!read(hi)) [lo, hi] = [hi, hi * 2];
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (read(mid)) hi = mid;
        else lo = mid;
      }
      for (const n of [hi, hi + 1, 2 * hi]) {
        expect(mayReachABudget(form(n)), `${n} blocks`).toBe(true);
        // Without an observer the scan asks the bound first: it reads the same blocks as text.
        expect(overBudgetInlineRanges(form(n))).toEqual(overBudgetInlineRanges(form(n), {}));
      }
    }, 120_000);
  }
});
