import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DESKTOP_NOTE_BUDGET, NOTE_BUDGET, overBudgetInlineRanges, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { parseMarkdownAst } from "../src/markdown-parser.ts";
import { extractLinksAndTags } from "../src/ast-scanner.ts";
import { readNoteLinks, renameNoteLinks } from "../src/linkRewrite.ts";
import { sweep } from "./sweep.ts";

/**
 * A heading a list item, a numbered item or a footnote opens on its line
 * (`- ### Standup`), its lines indented below — a journal as outliners write
 * it. The note's budget read such a heading as one of the note's own, began
 * a block of its own behind it where the parser begins none, and read that
 * block's first lines alone: indented code. Most links and tags were lost,
 * no part was said to be unread, and a rename left them standing without a
 * word (review of L14, 2026-12-01). A heading is the note's own only where
 * nothing but blanks stands in front of its marks; a block of the budget
 * begins only where the parser begins one, and a block read as text changes
 * nothing of the lines beside it (`standInsApart`).
 */

const SECONDS = 1000;
beforeEach(() => expect.hasAssertions());
afterEach(() => setNoteBudget(NOTE_BUDGET));

const journal = (n: number, indent: string) =>
  Array.from({ length: n }, (_, i) => `## Week ${i}\n\n- ### Standup\n${indent}- talked to [[Alice ${i}]] about #project${i}\n${indent}- follow up with [[Bob ${i}]]\n`).join("\n");

function read(text: string) {
  const { links, tags } = extractLinksAndTags(parseMarkdownAst(text, { preserveObsidianSyntax: true }), text);
  return { links: links.length, tags: tags.length, unread: readAsTextParts(text).unread.length, placed: readNoteLinks(text).links.length };
}

describe("a heading an item opens on its line, under the note's budget", () => {
  for (const [shell, budget, n] of [["phone", NOTE_BUDGET, 2_000], ["desktop", DESKTOP_NOTE_BUDGET, 6_000]] as const) {
    for (const [name, indent] of [["four blanks", "    "], ["a tab", "\t"]] as const) {
      (shell === "desktop" ? sweep : it)(`reads every link and tag of a journal on the ${shell}, its items indented by ${name}`, () => {
        setNoteBudget(budget);
        const text = journal(n, indent);
        // The budget reads part of the note as text: it is the case, not one under the budget.
        expect(readAsTextParts(text).ranges.some((range) => range.block)).toBe(true);
        expect(read(text)).toEqual({ links: 2 * n, tags: n, unread: 0, placed: 2 * n });
        const renamed = renameNoteLinks(text, new Map([[`Alice ${n / 2}`, "Carol"]]));
        expect({ renamed: renamed.renamed, unplaced: renamed.unplaced }).toEqual({ renamed: 1, unplaced: 0 });
      }, 120 * SECONDS);
    }
  }

  it("checks the lines beside its blocks read as text no more than twice its blocks and ranges, however many it grows", () => {
    setNoteBudget(NOTE_BUDGET);
    // Every range read as text here stands among lines it would change (a heading's block behind a list item): each
    // grows over the blocks beside it. Each check takes in a block no range took in before, or ends a side's growth.
    const text = journal(2_000, "    ");
    const seen: Array<{ checks: number; ranges: number; blocks: number }> = [];
    overBudgetInlineRanges(text, { standIns: (checks, ranges, blocks) => seen.push({ checks, ranges, blocks }) });
    expect(seen).toHaveLength(1);
    expect([seen[0].ranges > 0, seen[0].checks <= 2 * (seen[0].ranges + seen[0].blocks)]).toEqual([true, true]);
  }, 120 * SECONDS);

  const FORMS: Record<string, (i: number) => string> = {
    "a numbered item": (i) => `1. # Head ${i}\n    Text [[A ${i}]] #a${i}`,
    "an item in an item": (i) => `- - # Head ${i}\n    Text [[A ${i}]] #a${i}`,
    "an item from 10 on, a paragraph under it": (i) => `10) ## Step ${i}\n\n    Paragraph [[A ${i}]] #a${i}`,
    "a footnote": (i) => `[^${i}]: # Head ${i}\n    Text [[A ${i}]] #a${i}`,
    "a table under the heading": (i) => `- ### Head ${i}\n    | a | b |\n    |---|---|\n    | [[A ${i}]] | #a${i} |`,
  };
  for (const [form, make] of Object.entries(FORMS)) {
    it(`reads ${form} under a heading on its line as the note read whole, on the phone`, () => {
      setNoteBudget(NOTE_BUDGET);
      const text = Array.from({ length: 4_000 }, (_, i) => `## Day ${i}\n\n${make(i)}\n`).join("\n");
      setNoteBudget(Number.MAX_SAFE_INTEGER);
      const whole = read(text);
      setNoteBudget(NOTE_BUDGET);
      expect(readAsTextParts(text).ranges.some((range) => range.block)).toBe(true);
      const budgeted = read(text);
      // Nothing is left unread here: every link and tag the note read whole has, read so.
      expect(budgeted.unread).toBe(0);
      expect({ links: budgeted.links, tags: budgeted.tags, placed: budgeted.placed }).toEqual({ links: whole.links, tags: whole.tags, placed: whole.placed });
    }, 120 * SECONDS);
  }
});

describe("a heading right behind a quote, an item or a numbered item, under the note's budget", () => {
  // `# H` behind `> quote` without a blank line: the parser marks the line lazy (it does not go on with the quote), but
  // it ends the paragraph and begins a block of its own. Read as a lazy line, it was no block's start: the note's budget
  // read such a note as one block from its first quote on, its headings with it — one heading left of 4 984 pairs
  // (157 KB, phone), where `main` reads them all under 128 MB and the same note with blank lines kept its outline.
  const count = (text: string) => {
    let headings = 0;
    const walk = (node: { type: string; children?: unknown[] }) => {
      if (node.type === "heading") headings++;
      for (const child of (node.children ?? []) as Array<{ type: string; children?: unknown[] }>) walk(child);
    };
    walk(parseMarkdownAst(text, { preserveObsidianSyntax: true }) as never);
    return headings;
  };
  const FORMS: Record<string, (i: number) => string> = {
    "a quote": (i) => `# H${i}\n> quote [[A${i}]] #a${i}`,
    "an item": (i) => `# H${i}\n- item [[A${i}]] #a${i}`,
    "a numbered item": (i) => `## H${i}\n1. item [[A${i}]] #a${i}`,
  };
  for (const [form, make] of Object.entries(FORMS)) {
    it(`keeps as many headings written tight as with blank lines, behind ${form}, under a quarter of the phone's budget`, () => {
      // A quarter of the phone's budget and a quarter of the pairs: the same shape of note, read in a quarter of the time.
      setNoteBudget(NOTE_BUDGET / 4);
      const tight = Array.from({ length: 1_500 }, (_, i) => make(i)).join("\n") + "\n";
      const apart = Array.from({ length: 1_500 }, (_, i) => make(i)).join("\n\n") + "\n";
      expect(readAsTextParts(tight).ranges.some((range) => range.block)).toBe(true);
      const [kept, keptApart] = [count(tight), count(apart)];
      setNoteBudget(NOTE_BUDGET);
      expect({ same: kept === keptApart, most: kept > 750 }, `${kept} of 1 500, ${keptApart} with blank lines`).toEqual({ same: true, most: true });
    }, 120 * SECONDS);
  }
});
