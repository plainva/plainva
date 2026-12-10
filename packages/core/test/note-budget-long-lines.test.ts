import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DESKTOP_NOTE_BUDGET, NOTE_BUDGET, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { parseMarkdownAst } from "../src/markdown-parser.ts";
import { extractLinksAndTags } from "../src/ast-scanner.ts";
import { extractFrontmatter } from "../src/metadata-extractor.ts";

/**
 * A single line ends the reading of a note only where `main` cannot read it
 * (review of L14, 2026-12-01, S-2): a picture pasted as a `data:` address of
 * half a megabyte ended the reading on the phone, and on top of the note took
 * the properties with it, where `main` read pictures of 58 MB under 128 MB.
 * Behind such a line the note is read on — in a paragraph, an item, a quote
 * and a property's value —, its links, tags and properties as the note read
 * whole has them, and nothing of it unread.
 */

const SECONDS = 1000;
beforeEach(() => expect.hasAssertions());
afterEach(() => setNoteBudget(NOTE_BUDGET));

const picture = (n: number) => `![](data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAA".repeat(Math.ceil(n / 24)).slice(0, n)})`;
const diary = (tag: string) => Array.from({ length: 300 }, (_, i) => `Day ${i}: met [[Person ${i % 40}]] about #${tag}${i % 7}, *notes* and more words here.`).join("\n\n");
const TABLE = "| a | b |\n|---|---|\n| 1 | 2 |";

const NOTES: Record<string, (n: number) => string> = {
  "a paragraph": (n) => `# T\n\n${TABLE}\n\n${diary("a")}\n\n${picture(n)}\n\n${diary("b")}\n\nend [[Last]]\n`,
  "an item": (n) => `# T\n\n${TABLE}\n\n${diary("a")}\n\n- ${picture(n)}\n- after [[Item]]\n\n${diary("b")}\n\nend [[Last]]\n`,
  "a quote": (n) => `# T\n\n${TABLE}\n\n${diary("a")}\n\n> ${picture(n)}\n> after [[Quote]]\n\n${diary("b")}\n\nend [[Last]]\n`,
  "the line under the properties": (n) => `---\ntitle: Trip\ntags: [travel]\n---\n${picture(n)}\n\n${TABLE}\n\n${diary("a")}\n`,
  "a property's value": (n) => `---\ntitle: Trip\ntags: [travel]\ncover: "data:image/png;base64,${"A".repeat(n)}"\n---\n\n${TABLE}\n\n${diary("a")}\n`,
};

function read(text: string) {
  const ast = parseMarkdownAst(text, { preserveObsidianSyntax: true });
  const { links, tags } = extractLinksAndTags(ast, text);
  const properties = extractFrontmatter(ast);
  return { links: links.length, tags: tags.length, properties: properties.success && properties.data ? Object.keys(properties.data).sort().join(",") : "none" };
}

describe("a pasted picture of megabytes in a note", () => {
  for (const [shell, budget, sizes] of [["phone", NOTE_BUDGET, [600_000, 1_500_000]], ["desktop", DESKTOP_NOTE_BUDGET, [2_100_000]]] as const) {
    for (const [where, make] of Object.entries(NOTES)) {
      it(`reads ${where} and the note behind it on the ${shell} as the note read whole`, () => {
        for (const size of sizes) {
          const text = make(size);
          setNoteBudget(Number.MAX_SAFE_INTEGER);
          const whole = read(text);
          setNoteBudget(budget);
          // Unread, if anything, is the picture's line alone (its paragraph over the paragraph budget, as on `main`).
          const line = text.indexOf("data:");
          const lineFrom = text.lastIndexOf("\n", line) + 1;
          const lineTo = text.indexOf("\n", line);
          for (const range of readAsTextParts(text).unread) expect([range.from >= lineFrom, range.to <= lineTo], `${size}`).toEqual([true, true]);
          expect(read(text), `${size}`).toEqual(whole);
        }
      }, 120 * SECONDS);
    }
  }
});
