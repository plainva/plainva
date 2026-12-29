import { afterAll, describe, expect, it } from "vitest";
import { mayReachABudget, NOTE_BUDGET, noteWeights, overBudgetInlineRanges, setNoteBudget } from "../src/inlineParseBudget.ts";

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

describe("the upper bound holds the weight of code in containers", () => {
  // `mayReachABudget` spares the block stage for a note no budget can reach: it must weigh each line at least as the
  // scan does. Just over its edge, every form here is read with a block as text, with the bound and without it.
  const forms: Record<string, (n: number) => string> = {
    "two quotes": (n) => fences("> > ", "> > ", n),
    "an item": (n) => fences("- ", "  ", n),
    "an item in a quote": (n) => fences("> - ", ">   ", n),
    "four quotes, a tilde fence": (n) => fences("> > > > ", "> > > > ", n).replaceAll("```", "~~~"),
    // Lines of code of blanks alone weigh nothing but the line and their containers: the bound must weigh those too,
    // all of them (six levels a line weigh more than the block each line of the bound holds besides).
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
