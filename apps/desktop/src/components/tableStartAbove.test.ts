// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { parseCommonMarkTree, parseMarkdownTree } from "@plainva/core";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { HTML_LINE_CACHE_SIZE, startsHtmlBlockAsMarkdown } from "../../../../packages/ui/src/components/tableModel";
import { forceFullParse } from "../test-parse";
import { tableGates } from "../test-table-gates";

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

/**
 * Whether the proof reads a table whose head is on `line` (`proven`), and
 * whether Markdown reads one there. What the editor draws is held to main's
 * decision and the proof together (`tableGates`; round 3, the cut): a form
 * main draws no table at is proven here, drawn with the follow-up
 * `tabellenende-neue-tabellen`.
 */
function startsAt(doc: string, line: number): { proven: boolean; markdown: boolean } {
  const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
  const from = state.doc.line(line + 1).from;
  const range = tableStartingAt(state, from);
  const proven = !!range && range.from === from && tableGates(state, range.from, range.to).proven !== null;
  const md = tablesOf(parseMarkdownTree(doc) as unknown as MdNode).some((t) => state.doc.lineAt(t.position!.start.offset).number === line + 1);
  return { proven, markdown: md };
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
    it(`(b) ${name}: proven, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ proven: true, markdown: true });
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
    it(`(b) ${name}: the item opens its list, nothing proven`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ proven: false, markdown: false });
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
    it(`(a) ${name}: ${starts ? "proven" : "nothing proven"}, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", ...between], ""), 2 + between.length)).toEqual({ proven: starts, markdown: starts });
    });
  }
  it("(a) a head in the item's content under the underline: the table in the item, proven as Markdown reads it", () => {
    expect(startsAt(docOf(["a | b", "- | -", "   ="], "  "), 3)).toEqual({ proven: true, markdown: true });
  });
  // The other ends of the item's paragraph directly above the head, in the
  // item (here indented four, two past the item's content, or by a tab).
  for (const under of ["    ***", "    # h", "    ```", "    <div>", "    <!-- c -->", "    >", "    - # h", "\t===", "\t---"]) {
    it(`(a) ${JSON.stringify(under)} ends the item's paragraph: proven, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", under], ""), 3)).toEqual({ proven: true, markdown: true });
    });
  }
  for (const under of ["    > q", "    - x", "        ==="]) {
    it(`(a) ${JSON.stringify(under)} opens a paragraph or is code in the item: nothing proven, as Markdown reads it`, () => {
      expect(startsAt(docOf(["a | b", "- | -", under], ""), 3)).toEqual({ proven: false, markdown: false });
    });
  }
});

describe("each rule of the reading upwards is held (F-A3, the mutants A3, A7, A8, A11, A14)", () => {
  // The forms are those the review's oracle S (grid1) reads differently once
  // the rule is taken away; each is a table to Markdown.
  it("A3 a delimiter row above ends the start only under a head as wide as it", () => {
    expect(startsAt(docOf(["- x", "  |-|-|"], "  "), 2)).toEqual({ proven: true, markdown: true });
  });
  it("A7 a block that starts above (a Setext underline read as a break) ends what a table above would reach down with", () => {
    for (const under of ["---", " ---", "   ---"]) expect(startsAt(docOf(["Para", under], ""), 2), under).toEqual({ proven: true, markdown: true });
  });
  it("A8 an HTML block above (a comment) ends the paragraph a list item opened", () => {
    expect(startsAt(docOf(["- x", "<!-- c -->"], "  "), 2)).toEqual({ proven: true, markdown: true });
    expect(startsAt(docOf(["1. x", "<!-- c -->"], "   "), 2)).toEqual({ proven: true, markdown: true });
  });
  it("A11 a head that opens its own list item is not read under the lines of the item before it", () => {
    // `- y` and `> q` stand in the first item's content: read in the head's
    // containers (the new item's), they would open a paragraph the head is a
    // lazy line of.
    for (const inner of ["- y", "> q", "2. y"]) {
      expect(startsAt(docOf(["- x", `  ${inner}`], "  ", "- "), 2), inner).toEqual({ proven: true, markdown: true });
      expect(startsAt(docOf(["> - x", `>   ${inner}`], ">   ", "> - "), 2), inner).toEqual({ proven: true, markdown: true });
    }
  });
  it("A14 no limit of lines above: a table in a quote under a thousand quoted lines is read as Markdown reads it", () => {
    // The note is read from its start (`tableProofAt`), not from a stretch above the head (round 2, L3).
    const lines = Array.from({ length: 1002 }, (_, i) => `> Zeile ${i}`);
    expect(startsAt([...lines, "> | x | y |", "> | - | - |", "> | 3 | 4 |"].join("\n") + "\n", 1002)).toEqual({ proven: true, markdown: true });
    expect(startsAt([...lines, ">", "> | x | y |", "> | - | - |", "> | 3 | 4 |"].join("\n") + "\n", 1003)).toEqual({ proven: true, markdown: true });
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
    it(`a lazy line into ${name}: nothing proven, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ proven: false, markdown: false });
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
    it(`a line that opens ${name}: proven as Markdown reads it`, () => {
      const r = startsAt(docOf(above, cont), above.length);
      expect(r.proven).toBe(r.markdown);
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
    it(`\`<search>\` ${name}: nothing proven, as Markdown reads it`, () => {
      expect(startsAt(docOf(above, cont), above.length)).toEqual({ proven: false, markdown: false });
    });
  }
  it("`</search>` and `<search x>` as well; a `<searchx>` is no block", () => {
    expect(startsAt(docOf(["foo", "</search>"], ""), 2)).toEqual({ proven: false, markdown: false });
    expect(startsAt(docOf(["<search role=\"x\">"], ""), 1)).toEqual({ proven: false, markdown: false });
    const r = startsAt(docOf(["foo", "<searchx>"], ""), 2);
    expect(r.proven).toBe(r.markdown);
  });
  it("every other HTML line above reads as before: proven where Markdown reads a table", () => {
    // A lone tag under paragraph text is text (it cannot interrupt one); an
    // open comment in a list item opened above leaves the head below the list.
    expect(startsAt(docOf(["- x", "  <br>"], "  "), 2)).toEqual({ proven: true, markdown: true });
    expect(startsAt(docOf(["a | b", "- | -", "   <!--"], ""), 3)).toEqual({ proven: true, markdown: true });
    for (const html of ["<!-- c -->", "<? x ?>", "<!X y>", "<![CDATA[ x ]]>", "<script>x</script>"]) {
      expect(startsAt(docOf(["foo", html], ""), 2), html).toEqual({ proven: true, markdown: true });
    }
  });
  it("`<source>` above (a named limit): Markdown reads a table, the editor draws none, so nothing is written over it", () => {
    expect(startsAt(docOf(["foo", "<source>"], ""), 2)).toEqual({ proven: false, markdown: true });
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

describe("a table starts where micromark starts it (tabellenende-wie-markdown-nachzug, round 1, H1 to H7, B1)", () => {
  // Each class of the review with a form the head of round 1 drew and
  // Markdown does not read, and a counter-form Markdown reads as a table,
  // each free, in a quote and in a list item. The lines above are read by
  // micromark itself (`startsBelowATableAbove`), not judged by a rule.
  const T = TABLE.join("\n") + "\n";
  const quoted = (s: string) => s.split("\n").map((l) => (l === "" ? "" : "> " + l)).join("\n");
  const inItem = (s: string) => "- x\n\n" + s.split("\n").map((l) => (l === "" ? "" : "  " + l)).join("\n");
  const FORMS: [string, string, boolean][] = [
    // H1: a deep HTML line in an item's paragraph; it ends nothing.
    ["H1", "- foo\n    <br>\n", false], ["H1, head in the item", "- foo\n  <br>\n  " + TABLE.join("\n  ") + "\n", true], ["H1, a blank line between", "- foo\n    <br>\n\n", true],
    // H2: a deep block line, then `===`: lazy lines of the item's paragraph.
    ["H2", "- foo\n    # h\n  ===\n", false], ["H2, heading in the item", "- foo\n  # h\n", true],
    // H3: five blanks after the marker: the item's content starts one in, `==` is text.
    ["H3", "-      foo\n  ==\n", false], ["H3, one blank", "- foo\n  ===\n", true],
    // H4: a second container on the opening line.
    ["H4", "- - foo\n  ===\n", false], ["H4, one container", "- foo\n  ===\n", true],
    // H5: a Setext heading, then an ordered item at 2 that cannot interrupt: its own paragraph runs on.
    ["H5", "Titel\n=====\n2) Punkt\n", false], ["H5, under text", "Titel\n2) Punkt\n", true],
    // H6: a block line above the paragraph the ordered item stands under.
    ["H6", "- x\n  # h\n  foo\n2) bar\n", false], ["H6, a blank line between", "- x\n  # h\n\nfoo\n2) bar\n", true],
    // H7: an ordered item at 2 that opens nothing under the item's paragraph.
    ["H7", "-   foo\n2.     bar\n    ===\n", false], ["H7, the item's own text", "-   foo\n    bar\n    ===\n", true],
    // B1: an item opened above a blank line goes on below it; the head is a lazy line.
    ["B1, a blank line", "- foo\n\n  bar\n", false], ["B1, a blank line and a tab", "- foo\n\n\tbar\n", false], ["B1, heading and ===", "- foo\n  # h\n  ===\n", false], ["B1, an empty item at 2", "- foo\n  2.\n", false],
    ["B1, no item above the blank line", "foo\n\n  bar\n", true],
  ];
  // In a quote the blank line ends the quote: B1 in a quote is a table below a paragraph.
  const QUOTED_OTHERWISE: Record<string, boolean> = { "B1, a blank line": true, "B1, a blank line and a tab": true };
  for (const [name, above, md] of FORMS) {
    for (const [where, wrap] of [["free", (s: string) => s], ["in a quote", quoted], ["in a list item", inItem]] as const) {
      const expected = where === "in a quote" && name in QUOTED_OTHERWISE ? QUOTED_OTHERWISE[name] : md;
      it(`${name}, ${where}: ${expected ? "proven, as Markdown reads it" : "nothing proven, no table to Markdown"}`, () => {
        const doc = wrap(above + (above.endsWith(TABLE.join("\n  ") + "\n") ? "" : T));
        const head = doc.split("\n").findIndex((l) => l.trim().replace(/^>\s*/, "").trim() === TABLE[0]);
        expect(startsAt(doc, head)).toEqual({ proven: expected, markdown: expected });
      });
    }
  }
  it("an indented line under a blank line is read with what stands above the blank line", () => {
    // An indented line under a blank line goes on in the item above it; a line at the margin closes it.
    const doc = "- foo\n\n  bar\n\n  baz\n" + T;
    expect(startsAt(doc, 5)).toEqual({ proven: false, markdown: false });
    expect(startsAt("- foo\n\nbar\n" + T, 3)).toEqual({ proven: true, markdown: true });
  });
});

describe("a table starts and ends where micromark does (tabellenende-wie-markdown-nachzug, round 2)", () => {
  // The rows the editor draws of the table whose head is on line `line`
  // (0-based), and Markdown's; null: no table.
  // What the proof reads is asked; what is drawn is held to both gates (`tableGates`).
  function rowsAt(doc: string, line: number): { proven: number | null; markdown: number | null } {
    const state = forceFullParse(EditorState.create({ doc, extensions: [lang] }));
    const from = state.doc.line(line + 1).from;
    const range = tableStartingAt(state, from);
    const model = range && range.from === from ? tableGates(state, range.from, range.to).proven : null;
    const md = tablesOf(parseMarkdownTree(doc) as unknown as MdNode).find((t) => state.doc.lineAt(t.position!.start.offset).number === line + 1);
    return { proven: model ? model.rows.length : null, markdown: md ? (md.children?.length ?? 1) - 1 : null };
  }
  const T = TABLE.join("\n") + "\n";
  const quoted = (s: string) => s.split("\n").map((l) => (l === "" ? "" : "> " + l)).join("\n");
  it("below a `---` on the note's first line that no fence closes, Markdown reads no quote: no table in one", () => {
    expect(rowsAt("---\n" + quoted("foo\n" + T), 2)).toEqual({ proven: null, markdown: null });
    // Also below a blank line, which ends the lines read above the head.
    expect(rowsAt("---\n\n" + quoted("foo\n" + T), 3)).toEqual({ proven: null, markdown: null });
    expect(rowsAt("---\nfoo\n\nbar\n" + quoted("baz\n" + T), 5)).toEqual({ proven: null, markdown: null });
    // A free table there is read as Markdown reads it.
    expect(rowsAt("---\nfoo\n" + T, 2)).toEqual({ proven: 1, markdown: 1 });
    expect(rowsAt("---\nfoo\n\nbar\n" + T, 4)).toEqual({ proven: 1, markdown: 1 });
    // Closed, it is the note's properties; further down, a rule: the table in the quote is read.
    expect(rowsAt("---\n---\n\n" + quoted("foo\n" + T), 4)).toEqual({ proven: 1, markdown: 1 });
    expect(rowsAt("x\n\n---\n" + quoted("foo\n" + T), 4)).toEqual({ proven: 1, markdown: 1 });
  });
  // lezer reads the rows in another list item than Markdown (one opened by
  // `2.` that cannot interrupt the paragraph above, or closed by a line at
  // the margin): the line below the last row goes on in the editor's item
  // and ends Markdown's. Not drawn; without that line, drawn as Markdown reads it.
  const OTHER_ITEM: [string, string, number][] = [
    ["an item at 2 under a lazy paragraph", "- x\n2) foo\nfoo\n  2. bar\n     | x | y |\n     | - | - |\n     | 3 | 4 |\n", 4],
    ["a footnote at the margin", "- x\n  \tfoo\n[^1]: foo\n  --\n    | x | y |\n    | - | - |\n    | 3 | 4 |\n", 4],
    ["an item in a quote under a lazy line", "> - x\n| - | - |\n2. foo\n>   2. bar\n>      | x | y |\n>      | - | - |\n>      | 3 | 4 |\n", 4],
  ];
  it("a list item with text at the margin closes everything above it: a long list without a blank line is read from there", () => {
    // A thousand items without a blank line: each table is read as Markdown reads it.
    const items = Array.from({ length: 1000 }, (_, i) => [`- p ${i}`, "  | a | b |", "  | - | - |", `  | ${i} | x |`]).flat();
    expect(rowsAt(items.join("\n") + "\n", items.length - 3)).toEqual({ proven: 1, markdown: 1 });
    // An item at 2 does not interrupt a paragraph: it closes nothing, the lines above it are read.
    expect(rowsAt("- x\n  # h\n  foo\n2) bar\n" + T, 4)).toEqual({ proven: null, markdown: null });
    // An empty item closes nothing either; the lines above it are read with it.
    expect(rowsAt("> foo\n-\n> " + TABLE.join("\n> ") + "\n", 2)).toEqual({ proven: 1, markdown: 1 });
    expect(rowsAt("- x\n  foo\n-\n  " + TABLE.join("\n  ") + "\n", 3)).toEqual({ proven: 1, markdown: 1 });
  });
  it("a heading at the margin closes everything above it: a quote opened below it is read from there", () => {
    // Under eleven hundred lines of a paragraph.
    const text = "a\n".repeat(1100);
    expect(rowsAt(text + "# h\n> a\n> " + TABLE.join("\n> ") + "\n> next\n", 1102)).toEqual({ proven: 2, markdown: 2 });
  });
  it("an empty item under a paragraph is its underline: the lines above it are read with it", () => {
    // `-` below `foo` makes a heading of it, and the table indented two is free
    // to Markdown; read alone, `-` would open a list item holding the table.
    expect(rowsAt("foo\n-\n  " + TABLE.join("\n  ") + "\n  next\n", 2)).toEqual({ proven: 2, markdown: 2 });
    expect(rowsAt("foo\n=\n  " + TABLE.join("\n  ") + "\n  next\n", 2)).toEqual({ proven: 2, markdown: 2 });
  });
  // lezer closes a list item that Markdown keeps open (an empty item under an
  // ordered one): the editor reads the table free, or in the quote alone,
  // micromark in the item. Proven by where micromark ends it, read with its
  // rows and the line below: drawn where both end it there, not where the
  // line below ends Markdown's table and goes on in the editor's.
  for (const [where, mark] of [["free", ""], ["in a quote", "> "]] as const) {
    const doc = (s: string) => s.split("\n").map((l) => (l === "" ? "" : mark + l)).join("\n");
    it(`a table in a list item the editor does not see, ${where}: proven by its end`, () => {
      const above = "1. foo\n-\n  x | y\n  --|--\n  3 | 4\n";
      expect(rowsAt(doc(above), 2)).toEqual({ proven: 1, markdown: 1 });
      expect(rowsAt(doc(above + "  next\n"), 2)).toEqual({ proven: 2, markdown: 2 });
      expect(rowsAt(doc(above + "next\n"), 2)).toEqual({ proven: null, markdown: 1 });
    });
  }
  // The line below the last row is read with the rows: here it goes on in
  // Markdown's table and ends the editor's, or the other way round.
  const BELOW: [string, string, string, number][] = [
    ["an item in a quote under a lazy item", "> - foo\n>  \tfoo\n0. bar\n>     2. bar\n> \t| x | y |\n> \t| - | - |\n", "> next\n", 4],
    ["a lazy line below an item at 2", "- x\n\tfoo\n 01. bar\n  2.     bar\n  baz\n  x | y\n  --|--\n  3 | 4\n", "lazy\n", 5],
  ];
  for (const [name, doc, next, head] of BELOW) {
    it(`${name}: with the line below, nothing proven`, () => {
      expect(rowsAt(doc + next, head).proven).toBeNull();
      expect(rowsAt(doc + next, head).markdown).not.toBeNull();
    });
    it(`${name}, the note ending below it: proven, as Markdown reads it`, () => {
      const got = rowsAt(doc, head);
      expect(got.proven).toBe(got.markdown);
      expect(got.proven).not.toBeNull();
    });
  }
  for (const [name, doc, head] of OTHER_ITEM) {
    it(`${name}: the line below ends Markdown's table, nothing proven`, () => {
      const next = doc.split("\n")[head].startsWith(">") ? ">   next\n" : "  next\n";
      expect(rowsAt(doc + next, head)).toEqual({ proven: null, markdown: 1 });
    });
    it(`${name}, the note ending below it: proven, as Markdown reads it`, () => {
      expect(rowsAt(doc, head)).toEqual({ proven: 1, markdown: 1 });
    });
  }
});
