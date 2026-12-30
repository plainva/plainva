// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { parseCommonMarkTree, parseMarkdownTree } from "@plainva/core";
import { tableInRange } from "@plainva/ui";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { ABOVE_LIMIT, HTML_LINE_CACHE_SIZE, startsHtmlBlockAsMarkdown, tableSourceLines } from "../../../../packages/ui/src/components/tableModel";
import { forceFullParse } from "../test-parse";

/**
 * Where a table starts, read upwards from its head (`startsBelowATableAbove`
 * in tableModel.ts), against Markdown (micromark with GFM, as notes are read):
 * the forms the review of the table stack found drawn by `main` and no longer
 * by the head (25.12., part A, F-A1), the lines above that each rule of the
 * reading answers to (F-A3, the mutants that survived), and the cost of the
 * lines that start with a tag (F-A2).
 */
type MdNode = { type: string; children?: MdNode[]; position?: { start: { offset: number } } };
const lang = markdown({ base: markdownLanguage, extensions: [frontmatterBlock, anchorAwareHtmlBlock, boundedInlineSyntax, wikiLinkInlineSyntax] });
const tablesOf = (n: MdNode, out: MdNode[] = []): MdNode[] => { if (n.type === "table") out.push(n); for (const c of n.children ?? []) tablesOf(c, out); return out; };

/** Whether the editor draws a table whose head is on `line`, and whether Markdown reads one there. */
function startsAt(doc: string, line: number): { drawn: boolean; markdown: boolean } {
  const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
  const from = state.doc.line(line + 1).from;
  const range = tableStartingAt(state, from);
  const drawn = !!range && range.from === from && tableInRange(state, range.from, range.to).model !== null;
  const md = tablesOf(parseMarkdownTree(doc) as unknown as MdNode).some((t) => state.doc.lineAt(t.position!.start.offset).number === line + 1);
  return { drawn, markdown: md };
}

const TABLE = ["| x | y |", "| - | - |", "| 3 | 4 |"];
const docOf = (above: string[], cont: string, first = cont) => [...above, ...TABLE.map((r, i) => (i === 0 ? first : cont) + r)].join("\n") + "\n\nEnde\n";

describe("a table under lines that only seem to open something (F-A1)", () => {
  // (b) An ordered list at another number than 1 cannot interrupt a
  // paragraph: under paragraph text it opens nothing, also where the
  // paragraph stands in a container around the item's (measured in micromark).
  const ORDERED: [string, string[], string][] = [
    ["in a list item", ["- x", "  2) foo"], "  "],
    ["in a numbered item", ["1. x", "   2) foo"], "   "],
    ["in a callout", ["> [!note] T", "> 2) foo"], "> "],
    ["in a list in a quote", ["> - x", ">   2) foo"], ">   "],
    ["in a quote in a list", ["- x", "  > 2) foo"], "  > "],
    ["in a quote under text", ["foo", "> 2) bar"], "> "],
    ["free under text", ["foo", "2) bar"], ""],
    ["at 10, in a list item", ["- x", "  10. foo"], "  "],
  ];
  for (const [name, above, cont] of ORDERED) {
    it(`(b) ${name}: drawn, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ drawn: true, markdown: true });
    });
  }
  // Where the item does open its list (nothing above it, a heading above it,
  // a start of 1, a blank line between), the head is a lazy line of its
  // paragraph: no table, drawn or to Markdown. (A list item opened on the
  // item's own line, `- x` over `- 2) foo`, is drawn by `main` as well though
  // Markdown reads no table: lezer's, not this reading's.)
  const OPENS: [string, string[], string][] = [
    ["at the start of the note", ["2) bar"], ""],
    ["under a heading", ["# h", "> 2) bar"], "> "],
    ["at 1, in a list item", ["- x", "  1) foo"], "  "],
    ["a blank line above", ["foo", "", "2) bar"], ""],
  ];
  for (const [name, above, cont] of OPENS) {
    it(`(b) ${name}: the item opens its list, nothing drawn`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ drawn: false, markdown: false });
    });
  }

  // (a) `- | -` under `a | b` is a list item to Markdown, never a table's
  // delimiter row. Its paragraph runs on into the head, unless a line in the
  // item underlines it (a Setext heading) directly above the head: then the
  // head, left of the item's content, starts a table below the list.
  const UNDERLINED: [string, string[], boolean][] = [
    ["`=` in the item", ["   ="], true],
    ["`===` in the item", ["  ==="], true],
    ["`--` in the item", ["  --"], true],
    ["a line, then `=` in the item", ["  Para", "   ="], true],
    ["a lazy line, then `=` in the item", ["lazy", "   ="], true],
    ["`=` left of the item (a lazy line, no heading)", ["="], false],
    ["`=` indented four past the item's content (no underline)", ["      ="], false],
    ["an indented line, no underline", ["\tcode"], false],
    ["a row, no underline", ["1 | 2"], false],
  ];
  for (const [name, between, starts] of UNDERLINED) {
    it(`(a) ${name}: ${starts ? "drawn" : "nothing drawn"}, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", ...between], ""), 2 + between.length)).toEqual({ drawn: starts, markdown: starts });
    });
  }
  it("(a) a head in the item's content under the underline: the table in the item, drawn as Markdown reads it", () => {
    expect(startsAt(docOf(["a | b", "- | -", "   ="], "  "), 3)).toEqual({ drawn: true, markdown: true });
  });
  // The other ends of the item's paragraph directly above the head, in the
  // item (here indented four, two past the item's content, or by a tab).
  for (const under of ["    ***", "    # h", "    ```", "    <div>", "    <!-- c -->", "    >", "    - # h", "\t===", "\t---"]) {
    it(`(a) ${JSON.stringify(under)} ends the item's paragraph: drawn, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", under], ""), 3)).toEqual({ drawn: true, markdown: true });
    });
  }
  for (const under of ["    > q", "    - x", "        ==="]) {
    it(`(a) ${JSON.stringify(under)} opens a paragraph or is code in the item: nothing drawn, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", under], ""), 3)).toEqual({ drawn: false, markdown: false });
    });
  }
});

describe("each rule of the reading upwards is held (F-A3, the mutants A3, A7, A8, A11, A14)", () => {
  // The forms are those the review's oracle S (grid1) reads differently once
  // the rule is taken away; each is a table to Markdown.
  it("A3 a delimiter row above ends the start only under a head as wide as it", () => {
    expect(startsAt(docOf(["- x", "  |-|-|"], "  "), 2)).toEqual({ drawn: true, markdown: true });
  });
  it("A7 a block that starts above (a Setext underline read as a break) ends what a table above would reach down with", () => {
    for (const under of ["---", " ---", "   ---"]) expect(startsAt(docOf(["Para", under], ""), 2), under).toEqual({ drawn: true, markdown: true });
  });
  it("A8 an HTML block above (a comment) ends the paragraph a list item opened", () => {
    expect(startsAt(docOf(["- x", "<!-- c -->"], "  "), 2)).toEqual({ drawn: true, markdown: true });
    expect(startsAt(docOf(["1. x", "<!-- c -->"], "   "), 2)).toEqual({ drawn: true, markdown: true });
  });
  it("A11 a head that opens its own list item is not read under the lines of the item before it", () => {
    // `- y` and `> q` stand in the first item's content: read in the head's
    // containers (the new item's), they would open a paragraph the head is a
    // lazy line of.
    for (const inner of ["- y", "> q", "2. y"]) {
      expect(startsAt(docOf(["- x", `  ${inner}`], "  ", "- "), 2), inner).toEqual({ drawn: true, markdown: true });
      expect(startsAt(docOf(["> - x", `>   ${inner}`], ">   ", "> - "), 2), inner).toEqual({ drawn: true, markdown: true });
    }
  });
  it("A14 past ABOVE_LIMIT lines above without a blank line, the start is not proven: no table", () => {
    const before = Array.from({ length: ABOVE_LIMIT + 2 }, (_, i) => `> Zeile ${i}`);
    expect(tableSourceLines("> | x | y |\n> | - | - |", [{ kind: "quote" }], null, before)).toBeNull();
    // As many as the limit allows: proven, a table.
    expect(tableSourceLines("> | x | y |\n> | - | - |", [{ kind: "quote" }], null, before.slice(0, ABOVE_LIMIT - 1))).not.toBeNull();
  });
});

describe("two forms `main` drew and wrote over wrongly (review of the table stack, 25.12., Bestand)", () => {
  // A line that opens, on itself, more containers than the table's it does
  // not hold as indentation, and a paragraph in the innermost: the head is a
  // lazy line of it. No table to Markdown; none drawn, nothing written.
  const LAZY: [string, string[], string][] = [
    ["a list item in a list item, in a list item", ["- x", "  - - foo"], "    "],
    ["a list item in a list item, free", ["- - foo"], ""],
    ["a quote in a list item, in a quote", ["> - > foo"], "> "],
    ["a quote in a list item, in a list item", ["- x", "  - > foo"], "    "],
  ];
  for (const [name, above, cont] of LAZY) {
    it(`a lazy line into ${name}: nothing drawn, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ drawn: false, markdown: false });
    });
  }
  // Where the line opens no more than the table's containers, or opens what
  // holds no paragraph, the head starts the table: drawn where Markdown reads one.
  const STARTS: [string, string[], string][] = [
    ["one list item the table is in", ["- x", "  - foo"], "    "],
    ["a heading in the innermost", ["- x", "  - - # h"], "    "],
    ["an empty item in the innermost", ["- x", "  - -"], "    "],
    ["an ordered list at 2 innermost (micromark opens none there)", ["- x", "  - 2) foo"], "    "],
  ];
  for (const [name, above, cont] of STARTS) {
    it(`a line that opens ${name}: drawn as Markdown reads it`, () => {
      const r = startsAt(docOf(above, cont), above.length);
      expect(r.drawn).toBe(r.markdown);
    });
  }
  // `<search>` starts an HTML block to Markdown (not to lezer), which runs on
  // to a blank line: the head stands in it.
  const IN_HTML: [string, string[], string][] = [
    ["alone above", ["<search>"], ""],
    ["under text", ["foo", "<search>"], ""],
    ["in a list item, under its text", ["- foo", "  <search>"], "  "],
    ["in a quote", ["> foo", "> <search>"], "> "],
  ];
  for (const [name, above, cont] of IN_HTML) {
    it(`\`<search>\` ${name}: nothing drawn, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ drawn: false, markdown: false });
    });
  }
  it("`</search>` and `<search x>` as well; a `<searchx>` is no block", () => {
    expect(startsAt(docOf(["foo", "</search>"], ""), 2)).toEqual({ drawn: false, markdown: false });
    expect(startsAt(docOf(["<search role=\"x\">"], ""), 1)).toEqual({ drawn: false, markdown: false });
    const r = startsAt(docOf(["foo", "<searchx>"], ""), 2);
    expect(r.drawn).toBe(r.markdown);
  });
  it("every other HTML line above reads as before: drawn where Markdown reads a table", () => {
    // A lone tag under paragraph text is text (it cannot interrupt one); an
    // open comment in a list item opened above leaves the head below the list.
    expect(startsAt(docOf(["- x", "  <br>"], "  "), 2)).toEqual({ drawn: true, markdown: true });
    expect(startsAt(docOf(["a | b", "- | -", "   <!--"], ""), 3)).toEqual({ drawn: true, markdown: true });
    for (const html of ["<!-- c -->", "<? x ?>", "<!X y>", "<![CDATA[ x ]]>", "<script>x</script>"]) {
      expect(startsAt(docOf(["foo", html], ""), 2), html).toEqual({ drawn: true, markdown: true });
    }
  });
  it("`<source>` above (a named limit): Markdown reads a table, the editor draws none, so nothing is written over it", () => {
    expect(startsAt(docOf(["foo", "<source>"], ""), 2)).toEqual({ drawn: false, markdown: true });
  });
});

describe("a line that starts with a tag costs one reading per tag name, not per line (F-A2)", () => {
  const html = (l: string) => (parseCommonMarkTree(l) as MdNode).children?.[0]?.type === "html";
  it("answers as reading the whole line does, for tags with text after them and quoted values", () => {
    const names = ["b", "i", "a", "span", "div", "pre", "script", "source", "search", "br", "img", "x-y", "td"];
    const tails = [">x</b> | <i>y</i>", ">", "> ", " a=\"x > y\">z", " a='>'>", " a='>'> | x", " a=\"x\"> y", " a=\"x>", ">'x'", " a=b>c>", "/>", "/> x", "></x>", " a=\"x\" b='y'>tail</x> | z>"];
    for (const n of names) for (const t of tails) for (const l of [`<${n}${t}`, `</${n}${t}`]) expect(startsHtmlBlockAsMarkdown(l), JSON.stringify(l)).toBe(html(l));
  });
  it("more distinct rows than the cache holds ask micromark once per name", () => {
    const rows = Array.from({ length: HTML_LINE_CACHE_SIZE * 4 }, (_, i) => (i % 2 ? `<b>n${i}</b> | <i>v${i}</i>` : `<a href="u${i}">l</a> | <i>${i}</i>`));
    for (const l of rows) expect(startsHtmlBlockAsMarkdown(l)).toBe(html(l));
    // Read again: none of them asks micromark (each answer is in the cache).
    const asked = vi.spyOn(Map.prototype, "set");
    try {
      for (const l of rows) startsHtmlBlockAsMarkdown(l);
      expect(asked).not.toHaveBeenCalled();
    } finally { asked.mockRestore(); }
  });
});
