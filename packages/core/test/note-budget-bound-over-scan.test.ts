import { afterAll, describe, expect, it } from "vitest";
import { boundLineWeights, NOTE_BUDGET, overBudgetInlineRanges, setNoteBudget, type NoteScan } from "../src/inlineParseBudget.ts";

/**
 * The upper bound (`mayReachABudget`) spares the block stage for a note no budget can reach, so each line must weigh to
 * it at least what it weighs to the scan (`index-gewicht-eingerueckt-oben`, 2027-01-02). The bound walks the containers
 * in front of a fence (`fenceContainers`) only on a line that holds three backticks or three tildes; a walk on every line
 * took a note of footnotes' labels 1.40 times the time of `main`. What holds that shortcut is this probe: notes of
 * fences and of indented code behind markers and labels of every kind, from a fixed seed, each line held against the
 * scan's weight of it (the probe in scratch ran 200 000 such forms without a line under the scan).
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

/** A fixed stream of numbers in [0, 1) (mulberry32). */
function randomFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// What may stand in front of a fence or of indented code: quotes, items, blanks, footnotes' labels (some the parser
// reads as none), task boxes, and now and then a character that is none of them.
const TOKENS = [">", "> ", ">  ", "-", "- ", "-  ", "+ ", "* ", "*   ", "1. ", "2) ", "10. ", "123456789. ", "1234567890. ", "0) ",
  " ", "  ", "   ", "    ", "\t", " \t",
  "[^f]: ", "[^f]:", "[^a-b]: ", "[^a-b-c-d]: ", "[^a\\]b]: ", "[^a\\\\]: ", "[^x y]: ", "[^]: ", "[^f]:   ", "[^f]: [^g]: ",
  "[ ] ", "[x] ", "[X] ", "- [ ] ", "- [x] ", " ", " ", "　", "  ", "> [^n]: - ", "[^a-b]: > "];
const JUNK = ["a", "- a", "#", ".", ")", "[", "]:", "^", "[^", "\\"];
const OPEN = ["```", "~~~", "````", "```js", "``` info text", "~~~ x", "~~~~py"];

/** A note of `count` forms from `random`: half of them fences, half indented code, each behind a prefix of its own. */
function noteOf(random: () => number, count: number): string {
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
  const prefix = () => {
    let text = "";
    // Now and then deep: levels in front of a fence that outweigh what the line weighs as text.
    const n = random() < 0.1 ? 16 + Math.floor(random() * 24) : Math.floor(random() * 6);
    for (let i = 0; i < n; i++) text += random() < 0.08 ? pick(JUNK) : pick(TOKENS);
    return text;
  };
  const fenced = () => {
    const front = prefix();
    const open = pick(OPEN);
    const fence = /^(`+|~+)/.exec(open)![1];
    const cont = () => (random() < 0.4 ? front.replace(/[^\t >]/g, " ") : random() < 0.5 ? front : prefix());
    const lines = [front + open];
    const k = 1 + Math.floor(random() * 3);
    for (let i = 0; i < k; i++) lines.push(cont() + pick(["x = 1", "- a", "> b", "  y", "", "[^z]: q", "1. w"]));
    lines.push(cont() + fence);
    return lines.join("\n");
  };
  const indented = () => {
    const front = prefix();
    const cont = () => (random() < 0.5 ? front.replace(/[^\t >]/g, " ") : random() < 0.5 ? front : prefix());
    const pad = pick(["    ", "     ", "\t", "        ", "      ", " \t"]);
    const lines = [front + pad + pick(["x = 1", "```", "~~~", "- a", "> b"])];
    const k = Math.floor(random() * 3);
    for (let i = 0; i < k; i++) lines.push(cont() + pad + pick(["y = 2", "", "[^z]: q", "1. w", "    deeper"]));
    return lines.join("\n");
  };
  const lead = () => pick(["", "Paragraph before.\n\n", "- item\n\n", "> quote\n>\n", "[^a]: note\n\n"]);
  const forms = Array.from({ length: count }, () => lead() + (random() < 0.5 ? fenced() : indented()));
  return `# Note\n\n${forms.join("\n\n# s\n\n")}\n`;
}

/** What the scan weighs each line of `note` by, read to its end (no budget it could stop at). */
function scanOf(note: string): NoteScan {
  let scan: NoteScan | undefined;
  setNoteBudget(Number.MAX_SAFE_INTEGER);
  try {
    overBudgetInlineRanges(note, { blocks: (found) => (scan = found) });
  } finally {
    setNoteBudget(NOTE_BUDGET);
  }
  return scan!;
}

describe("the upper bound weighs each line at least as the scan does", () => {
  it("in 3 000 forms of fences and indented code behind markers and labels, from a fixed seed", () => {
    expect.hasAssertions();
    const random = randomFrom(710_001);
    let lines = 0;
    let fenceLines = 0;
    const under: string[] = [];
    for (let n = 0; n < 12; n++) {
      const note = noteOf(random, 250);
      const scan = scanOf(note);
      const bound = boundLineWeights(note);
      expect(bound.length).toBe(scan.lines.length);
      for (let index = 0; index < scan.lines.length; index++) {
        const weight = scan.weights[index];
        if (weight === 0) continue;
        lines++;
        if (/```|~~~/.test(scan.lines[index].text)) fenceLines++;
        if (bound[index] < weight && under.length < 5) under.push(`${JSON.stringify(scan.lines[index].text)}: ${bound[index]} < ${weight}`);
      }
    }
    expect(under).toEqual([]);
    // The probe weighs what it is meant to: lines of both kinds, fences among them.
    expect(lines).toBeGreaterThan(15_000);
    expect(fenceLines).toBeGreaterThan(3_000);
  }, 120_000);
});
