import { describe, expect, it } from "vitest";
import { parseMarkdownAst } from "../src/markdown-parser.ts";
import { judgeNote, noteOf } from "../scripts/perf/noteJudge.ts";

/**
 * A callout's marker (`[!note]`) is kept as a node of its own (`remark-obsidian-preserve.ts`): the text it stood in is
 * split there, and each part keeps a place in the note. A part that begins on a later line of the text stands behind
 * the markers and the indent of a quote or an item, which the text leaves out. Counted from the text's start it stood
 * as many characters too early — on a lazy line in a quote in an item of a quote, on the line before. A tag behind it
 * was then not found where it stands (`tagPlace`, `definitionReach.ts`), and in a note its budget reads in pieces the
 * index lost it without a word (review of L14, round nine: the judge at seeds 70 to 77, callouts with a tag in front of
 * a link behind a quote).
 */

const firstLine = (value: string) => {
  let end = 0;
  while (end < value.length && value[end] !== "\n" && value[end] !== "\r") end++;
  while (end > 0 && (value[end - 1] === " " || value[end - 1] === "\t")) end--;
  return value.slice(0, end);
};

function placed(text: string): Array<{ value: string; at: number }> {
  const out: Array<{ value: string; at: number }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const walk = (node: any) => {
    if ((node.type === "text" || node.type === "html") && typeof node.position?.start?.offset === "number") out.push({ value: node.value, at: node.position.start.offset });
    for (const child of node.children ?? []) walk(child);
  };
  walk(parseMarkdownAst(text, { preserveObsidianSyntax: true }));
  return out;
}

describe("the parts of a text split at a callout's marker", () => {
  it("each begin where they stand in the note, also on a later line in a quote or an item", () => {
    expect.hasAssertions();
    const notes = [
      "[!note] Title\nbody #a and [x](M.md)\n",
      "> [!note] Title\n> body #a and [x](M.md)\n",
      "> > back\n> [!note] Title 1\n> body 0 #tg and [x](M.md) more\n",
      "> - > quoted item\n> lazy\n>     > back\n> [!note] Title 1\n> body 0 #tg and [x](M.md) more\n",
      "> back\n[!note] Title 1\nbody 0 #tg and [x](M.md) more\n",
      "- item\n  more [!tip] x  \n  y #t and [x](M.md)\n",
      "> > back\r\n> [!note] Title 1\r\n> body 0 #tg and [x](M.md) more\r\n",
      "> > back\r> [!note] Title 1\r> body 0 #tg\r",
    ];
    let later = 0;
    for (const text of notes) {
      for (const { value, at } of placed(text)) {
        const line = firstLine(value);
        if (text.lastIndexOf("\n", at - 1) > 0 || text.lastIndexOf("\r", at - 1) > 0) later++;
        expect(text.startsWith(line, at), `${JSON.stringify(value)} at ${at} in ${JSON.stringify(text)}`).toBe(true);
      }
    }
    expect(later).toBeGreaterThan(10);
  });

  it("leave no tag of the judge's notes missing from the index under a budget", () => {
    expect.hasAssertions();
    // The notes of the judge's run at the head of round nine in which a callout's tag was missing (seed, note).
    for (const [seed, k] of [[70, 3362], [71, 1725], [71, 2008], [72, 1879], [73, 1612], [75, 2652], [76, 1291]] as const) {
      expect(judgeNote(noteOf(seed, k), undefined, false).filter((finding) => finding.includes("SILENT-MISSING-TAG")), `seed ${seed} note ${k}`).toEqual([]);
    }
  }, 120_000);
});
