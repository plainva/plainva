import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseMarkdownBlocks, parseMarkdownTree, type MarkdownTreeNode } from "../src/markdown-parser.js";

/**
 * The block reading (`parseMarkdownBlocks`, which proves where a table starts
 * and ends in the editor: review of tabellenende-wie-markdown-nachzug,
 * round 2) reads the same blocks at the same lines as the note's reading
 * (`parseMarkdownTree`): it only leaves out the text inside them.
 */
const BLOCKS = new Set(["root", "paragraph", "heading", "blockquote", "list", "listItem", "code", "html", "table", "tableRow", "footnoteDefinition", "thematicBreak", "yaml", "definition"]);
const LEAVES = new Set(["paragraph", "heading", "tableRow", "code", "html", "yaml", "definition", "thematicBreak"]);

/** The blocks of a tree with their lines and kind, as one line of text. */
function skeleton(node: MarkdownTreeNode, inParagraph = false): string {
  const n = node as unknown as { type: string; position?: { start: { line: number }; end: { line: number } }; children?: MarkdownTreeNode[]; depth?: number; ordered?: boolean; spread?: boolean };
  // HTML inside a paragraph is text (the block reading has none).
  if (!BLOCKS.has(n.type) || (inParagraph && n.type === "html")) return "";
  const at = `${n.type}${n.depth ?? ""}${n.ordered ? "o" : ""}@${n.position?.start.line}-${n.position?.end.line}`;
  if (LEAVES.has(n.type) && n.type !== "tableRow") return at;
  const inner = (n.children ?? []).map((c) => skeleton(c, n.type === "paragraph" || n.type === "heading")).filter(Boolean);
  return inner.length ? `${at}[${inner.join(",")}]` : at;
}

const sameBlocks = (text: string) => expect(skeleton(parseMarkdownBlocks(text)), JSON.stringify(text.slice(0, 200))).toBe(skeleton(parseMarkdownTree(text)));

describe("the block reading reads the blocks of the note's reading", () => {
  it("in forms that mix blocks with text that looks like blocks", () => {
    const PIECES = ["", "foo", "`a` b *c*", "<b>x</b>", "<div>", "</div>", "<!--", "-->", "```", "~~~", "    code", "- x", "1. x", "2) y", "> q", "> - q", "[^1]: n", "[a]: /b", "[a]", "# h", "h\n===", "---", "* * *", "| a | b |\n| - | - |\n| 1 | 2 |", "a | b\n--|--", "- | a | b |\n  | - | - |", "[[w|x]]", "`| a |`", "x\\\ny", "<search>", "$$", "  - [ ] t", "![i](j)", "<https://x>"];
    let seed = 11;
    const next = (n: number) => { seed = (seed * 1664525 + 1013904223) >>> 0; return Math.floor((seed / 4294967296) * n); };
    for (let i = 0; i < 1500; i++) {
      const lines = Array.from({ length: 2 + next(10) }, () => [" ", "  ", "> ", "\t", "", "", ""][next(7)] + PIECES[next(PIECES.length)]);
      sameBlocks((next(5) === 0 ? "---\n" : "") + lines.join(next(2) ? "\n" : "\n\n") + "\n");
    }
  });
  it("in the Markdown of this repository", () => {
    const root = new URL("../../..", import.meta.url).pathname;
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (name.endsWith(".md")) files.push(path);
      }
    };
    walk(join(root, "docs"));
    expect(files.length).toBeGreaterThan(50);
    // A fixed share of them, the user guide in one language and the rest, so the run stays short on a loaded machine.
    const chosen = files.sort().filter((file, i) => !file.includes("/docs/user/") ? i % 3 === 0 : file.includes("/docs/user/en/"));
    expect(chosen.length).toBeGreaterThan(30);
    for (const file of chosen) sameBlocks(readFileSync(file, "utf8"));
  }, 120_000);
});
