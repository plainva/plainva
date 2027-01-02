// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { parseCommonMarkTree, parseMarkdownTree } from "@plainva/core";
import { deleteColumn, deleteRow, insertColumn, insertRow, setCell, setColumnAlign, tableInRange, type TableAlign, type TableModel } from "@plainva/ui";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock, startsHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableDecorationsFromScratch, tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { HTML_LINE_CACHE_SIZE, startsHtmlBlockAsMarkdown } from "../../../../packages/ui/src/components/tableModel";
import CASES from "./fixtures/table-in-container-review-1.json";

/**
 * The 102 notes the review of 18.12. kept (tabelle-im-container, round 1,
 * `review-tabelle-im-container-1/out/w-seed{1,2,3}.json`): 95 where the branch
 * wrote wrong where `main` wrote nothing (H2: a footnote definition below the
 * table read as its row; H3: a lazy line or a row indented four or more of a
 * list item in a quote) and 7 where `main` drew a table the branch no longer
 * drew (F1: a tab after a list marker). Each note holds a table at `line` and
 * the write the reviewer applied to it.
 *
 * The oracle is the reviewer's: Markdown (micromark with GFM, as notes are
 * read). The editor draws the table as Markdown reads it, and the write leaves
 * the same table in the same containers with exactly the change: outside the
 * table's Markdown lines not a byte differs, and every row keeps what stands
 * before it. Where the editor cannot prove that a table in a container ends
 * where Markdown ends it (round 2, G1: a line without a pipe directly below
 * it is one more row to Markdown), it draws no table and writes nothing.
 */
type Case = { from: string; op: string; line: number; doc: string };
type Pos = { start: { offset: number }; end: { offset: number } };
type MdNode = { type: string; value?: string; children?: MdNode[]; position?: Pos; ordered?: boolean; start?: number | null; checked?: boolean | null; depth?: number; align?: (string | null)[]; url?: string; identifier?: string };

const lang = markdown({ base: markdownLanguage, extensions: [frontmatterBlock, anchorAwareHtmlBlock, boundedInlineSyntax, wikiLinkInlineSyntax] });
const md = (doc: string) => parseMarkdownTree(doc) as unknown as MdNode;

function sig(n: MdNode, over?: { table: MdNode; repl: string }): string {
  if (over && n === over.table) return over.repl;
  switch (n.type) {
    case "text": case "inlineCode": case "code": case "html": case "yaml":
      return `${n.type}(${JSON.stringify(n.value)})`;
    case "table": {
      const width = n.children![0].children!.length;
      const rows = n.children!.map((r) => {
        const cells = r.children!.slice(0, width).map((c) => (c.children ?? []).map((k) => sig(k, over)).join(","));
        while (cells.length < width) cells.push("");
        return cells.join("¦");
      });
      return `table[${(n.align ?? []).map((a) => a ?? "_").join(",")}](${rows.join("⏎")})`;
    }
    default: {
      let extra = "";
      if (n.type === "list") extra = `${n.ordered ? "o" : "u"}${n.start ?? ""}`;
      if (n.type === "listItem") extra = `${n.checked ?? ""}`;
      if (n.type === "heading") extra = `${n.depth}`;
      if (n.type === "link" || n.type === "image") extra = JSON.stringify(n.url);
      if (n.type === "footnoteDefinition" || n.type === "footnoteReference") extra = JSON.stringify(n.identifier);
      return `${n.type}${extra}{${(n.children ?? []).map((c) => sig(c, over)).join(",")}}`;
    }
  }
}
const tablesOf = (n: MdNode, out: MdNode[] = []): MdNode[] => { if (n.type === "table") out.push(n); for (const c of n.children ?? []) tablesOf(c, out); return out; };
function mdModel(doc: string, t: MdNode): TableModel {
  const raw = (c: MdNode) => {
    let s = doc.slice(c.position!.start.offset, c.position!.end.offset).trim();
    if (s.startsWith("|")) s = s.slice(1);
    if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
    return s.trim().replace(/\\\|/g, "|");
  };
  const width = t.children![0].children!.length;
  const row = (r: MdNode) => { const a = r.children!.slice(0, width).map(raw); while (a.length < width) a.push(""); return a; };
  return { headers: row(t.children![0]), aligns: (t.align ?? []).map((a) => (a ?? null) as TableAlign), rows: t.children!.slice(1).map(row) };
}
const lineStarts = (doc: string) => { const s = [0]; for (let i = 0; i < doc.length; i++) if (doc[i] === "\n") s.push(i + 1); return s; };
const lineOf = (starts: number[], off: number) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= off) lo = mid; else hi = mid - 1; } return lo; };

function opOf(name: string): (m: TableModel) => TableModel {
  const args = JSON.parse(`[${name.slice(name.indexOf("(") + 1, -1).replace(/^(head|body)/, '"$1"').replace(/,(right|left|center|null)$/, ',"$1"')}]`) as (string | number)[];
  switch (name.slice(0, name.indexOf("("))) {
    case "setCell": return args[0] === "head" ? (m) => setCell(m, "header", 0, args[1] as number, args[2] as string) : (m) => setCell(m, "body", args[1] as number, args[2] as number, args[3] as string);
    case "setSame": return (m) => setCell(m, "header", 0, args[1] as number, m.headers[args[1] as number] ?? "");
    case "insertRow": return (m) => insertRow(m, args[0] as number);
    case "deleteRow": return (m) => deleteRow(m, args[0] as number);
    case "insertColumn": return (m) => insertColumn(m, args[0] as number);
    case "deleteColumn": return (m) => deleteColumn(m, args[0] as number);
    case "align": return (m) => setColumnAlign(m, args[0] as number, args[1] === "null" ? null : (args[1] as TableAlign));
    default: throw new Error(name);
  }
}

type Read = { state: EditorState; doc: string; starts: number[]; tree: MdNode; target: MdNode | undefined; range: { from: number; to: number } | null; model: TableModel | null; write?: (m: TableModel) => string | null };
/**
 * A state of `docText` whose own tree (`syntaxTree`, what the drawing and the
 * containers read) holds the whole note, however long the first parse took.
 * Driving the parse alone is not enough: the state's tree stays the one the
 * first parse (a 20 ms slice at creation) left, and under load that one stops
 * early (strand wackler-tabelle-im-container-last, 29.12.: a table in a list
 * item read with no containers, "not drawn"). So the parse runs to its end and
 * the next state takes the tree over. What a short first tree draws is a case
 * of its own below.
 */
function parsedState(docText: string, create = (d: string) => EditorState.create({ doc: d, extensions: [lang] })): EditorState {
  const created = create(docText);
  // On no clock: the parse goes on until it is done (each call resumes it), so
  // a deadline never makes this a measure of the machine's load, and a test
  // that makes the clock jump (below) reads the same (strand
  // wackler-tabelle-im-container).
  while (!ensureSyntaxTree(created, created.doc.length, 1_000));
  const state = created.update({}).state;
  expect(syntaxTree(state).length, "the tree is read to the end").toBe(state.doc.length);
  return state;
}
/** A state of `docText` whose first parse had time for one step only: what load leaves. */
function stateAfterAShortFirstParse(docText: string) {
  let reads = 0;
  // The first read sets the slice's end, every later one is past it.
  const clock = vi.spyOn(Date, "now").mockImplementation(() => (reads++ < 1 ? 0 : 1e12));
  try { return EditorState.create({ doc: docText, extensions: [lang] }); } finally { clock.mockRestore(); }
}
function readAt(docText: string, line: number, create?: (d: string) => EditorState): Read {
  const state = parsedState(docText, create);
  const lezer = syntaxTree(state);
  const doc = state.doc.toString();
  const starts = lineStarts(doc);
  const tree = md(doc);
  const target = tablesOf(tree).find((t) => lineOf(starts, t.position!.start.offset) === line);
  const range = tableStartingAt(state, starts[line], lezer);
  const read = range ? tableInRange(state, range.from, range.to, lezer) : null;
  return { state, doc, starts, tree, target, range, model: read?.model ?? null, write: read?.write };
}
const raw = (m: TableModel) => JSON.stringify({ h: m.headers.map((x) => x.trim()), a: m.aligns, r: m.rows.map((r) => r.map((x) => x.trim())) });

/**
 * The editor's table at `line`, if it draws one, is Markdown's, and `op`
 * written through it changes exactly that table: the same table in the same
 * containers with exactly the change, the note around it as it was.
 */
function writesRight(r: Read, line: number, opName: string) {
  const { doc, starts, tree, target, range } = r;
  const model = r.model!;
  // A callout's title: micromark (no callouts) reads `> [!note]` as the
  // table's head; Obsidian reads the table below it. Not a finding of the
  // review (6 cases); the editor's reading is Obsidian's.
  const underTitle = line > 0 && /^[ \t>-]*>[ \t]*\[!/.test(doc.slice(starts[line - 1], starts[line]));
  const readFromTitle = (t: MdNode[], st: number[]) => t.some((x) => lineOf(st, x.position!.start.offset) === line - 1);
  if (underTitle && !target) {
    expect(readFromTitle(tablesOf(tree), starts), "micromark reads the callout's title as the head").toBe(true);
    return;
  }
  expect(target, "Markdown reads a table here").toBeDefined();
  const ref = mdModel(doc, target!);
  const endLine = lineOf(starts, target!.position!.end.offset);
  expect(raw(model), "the editor reads the table as Markdown does").toBe(raw(ref));
  const op = opOf(opName);
  const text = r.write!(op(model));
  expect(text, "the table is written").not.toBeNull();
  const written = doc.slice(0, range!.from) + text! + doc.slice(range!.to);
  expect(written.startsWith(doc.slice(0, starts[line])), "the lines above").toBe(true);
  expect(written.endsWith(doc.slice(range!.to)), "the lines below").toBe(true);
  const wtree = md(written);
  const wstarts = lineStarts(written);
  const now = tablesOf(wtree).find((t) => lineOf(wstarts, t.position!.start.offset) === line);
  if (underTitle && !now) {
    expect(readFromTitle(tablesOf(wtree), wstarts), "micromark reads the callout's title as the head").toBe(true);
    return;
  }
  expect(now, "Markdown reads the table after the write").toBeDefined();
  expect(raw(mdModel(written, now!)), "with exactly the change").toBe(raw(op(ref)));
  expect(sig(wtree, { table: now!, repl: "TABLE" }), "the note around it").toBe(sig(tree, { table: target!, repl: "TABLE" }));
  const after = endLine + 1 < starts.length ? doc.slice(starts[endLine + 1] - 1) : "";
  expect(written.endsWith(after), "after the table's Markdown lines").toBe(true);
}

describe("the notes the review of 18.12. kept (tabelle-im-container, round 1)", () => {
  for (const c of CASES as Case[]) {
    it(`${c.from}: ${c.op}`, () => {
      const r = readAt(c.doc, c.line);
      if (!r.model && r.target) {
        // The editor draws no table only where it cannot prove that the table
        // ends where Markdown ends it (round 2): a row without a pipe (G1), a
        // line starting with `<` in it or directly below it (G2), a tab after
        // a `>` before its first row (G3).
        const lines = r.doc.slice(r.starts[c.line], r.target.position!.end.offset).split("\n");
        const endLine = lineOf(r.starts, r.target.position!.end.offset);
        const below = endLine + 1 < r.starts.length ? r.doc.slice(r.starts[endLine + 1]).split("\n")[0] : "";
        const bare = (l: string) => l.replace(/^[ \t>]*/, "");
        const why = lines.some((l) => !l.includes("|")) ? "G1"
          : [...lines, below].some((l) => bare(l).startsWith("<")) ? "G2"
          : /^[ \t]*(?:>[ \t]*)*>[ \t]*\t/.test(lines[0]) ? "G3" : "";
        expect(why, "no table drawn only for a named reason").not.toBe("");
        return;
      }
      // Markdown has the table: the editor draws it (F1), unless it is a callout's title.
      if (r.target) expect(r.model, "the editor draws it").toBeTruthy();
      if (!r.model) expect(r.target, "no table to Markdown either").toBeUndefined();
      writesRight(r, c.line, c.op);
    });
  }
});

const OPS = ["insertColumn(1)", "deleteColumn(0)", "insertRow(2)", "setCell(body,0,0,\"Z\")", "setCell(head,1,\"Q\")", "align(0,right)"];

/**
 * The review of 18.12., round 2: where a table in a container ends for
 * Markdown and where the editor would end it differ, so the editor draws no
 * table there (G1 to G4); beside each, the same table where they agree is
 * drawn and written right.
 */
describe("a table in a container is drawn where it ends as Markdown ends it (round 2; tabellenende-wie-markdown)", () => {
  const T = (c: string) => [`${c}| a | b |`, `${c}| - | - |`, `${c}| 1 | 2 |`];
  // G1 and G2 forms are drawn since tabellenende-wie-markdown: a line without
  // a pipe is one more row, as to Markdown, and micromark decides where an
  // HTML block ends the table. They are in DRAWN below.
  const G1 = ["foo", "foo bar", "#x", "-x", "+++", "``", "**", "___x", "####### x", "1234567890. x", "[a]: /u", "[^]: x", "[^a b]: x", "<span>x</span>", "[!note] T"].flatMap((f): [string, string, number][] => [
    [`G1 quote ${f}`, ["Intro", "", ...T("> "), `> ${f}`, "", "Ende"].join("\n"), 2],
    [`G1 callout ${f}`, ["Intro", "", "> [!note] T", ...T("> "), `> ${f}`, "", "Ende"].join("\n"), 3],
    [`G1 list in quote ${f}`, ["Intro", "", "> - x", ">", ...T(">   "), `>   ${f}`, "", "Ende"].join("\n"), 4],
    [`G1 quote in list ${f}`, ["Intro", "", "- x", "", ...T("  > "), `  > ${f}`, "", "Ende"].join("\n"), 4],
  ]);
  const NOT_DRAWN: [string, string, number][] = [
    // Named limit (tabellenende-wie-markdown): the editor's parser (lezer, with
    // its own list of HTML tags) ends the table at `<source>`, micromark reads
    // one more row. In a container the editor cannot prove the end: no table.
    ["G2 source", ["Intro", "", ...T("> "), "> <source> | x", "", "Ende"].join("\n"), 2],
    // A head that starts an HTML block is no table to Markdown (round 3, F1).
    ...["<search>", "<!x"].flatMap((h): [string, string, number][] => [
      [`F1 head ${h} quote`, ["Intro", "", `> ${h} | b`, "> --- | ---", "> 1 | 2", "", "Ende"].join("\n"), 2],
      [`F1 head ${h} list item`, ["Intro", "", "- x", "", `  ${h} | b`, "  --- | ---", "  1 | 2", "", "Ende"].join("\n"), 4],
    ]),
    // G3: a tab after `>` in a quote that holds a list item.
    ["G3 T1", ["Intro", "", "> -\tx", ">", ">\t| a | b |", "> | - | - |", "> | 0 | 1 |", "", "Ende"].join("\n"), 4],
    ["G3 T2", ["Intro", "", "> - x", ">", ">\t| a | b |", ">   | - | - |", ">     | 0 | 1 |", ">   - y", "", "Ende"].join("\n"), 4],
    // G4 (b): a footnote opened on another's label line, rows indented eight below.
    ["G4 b", ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "    1 | 2", "        3 | 4", "", "Ende"].join("\n"), 2],
    ["G4 b all eight", ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "        1 | 2", "        3 | 4", "", "Ende"].join("\n"), 2],
    // F4: in such a footnote Markdown goes on with text indented four to seven beyond its content.
    ...[9, 11].map((k): [string, string, number] => [`F4 nested footnote, text at ${k}`, ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "    1 | 2", `${" ".repeat(k)}x`, "", "Ende"].join("\n"), 2]),
    // A space and a tab after a list marker are three columns: the item's
    // content starts at four, and a delimiter row at two or three is a lazy
    // line, no table (the probe of tabellenende-wie-markdown, marker-tab).
    ...["  ", "   "].map((d): [string, string, number] => [`marker, space and tab, delimiter at ${d.length}`, ["Intro", "", "- \t| a | b |", `${d}| - | - |`, "   | 0 | 1 |", "   foo", "", "Ende"].join("\n"), 2]),
    ["marker, five blanks", ["Intro", "", "-     | a | b |", "      | - | - |", "      | 0 | 1 |", "", "Ende"].join("\n"), 2],
    // G4 (a), a named limit: every row indented eight.
    ["G4 a", ["Text[^1]", "", "[^1]: [^2]: a | b", "        --- | ---", "        1 | 2", "", "Ende"].join("\n"), 2],
  ];
  for (const [name, doc, line] of NOT_DRAWN) {
    it(`${name}: no table drawn`, () => {
      const r = readAt(doc, line);
      expect(r.model, "no table drawn, nothing written").toBeNull();
    });
  }
  // A row starting an HTML block ends the table before it (round 3, F1, as
  // micromark reads it since tabellenende-wie-markdown): head and delimiter row.
  for (const h of ["<search>", "<!x"]) for (const [where, doc, line] of [
    ["quote", ["Intro", "", "> a | b", "> --- | ---", `> ${h} | 2`, "", "Ende"].join("\n"), 2],
    ["list item", ["Intro", "", "- x", "", "  a | b", "  --- | ---", `  ${h} | 2`, "", "Ende"].join("\n"), 4],
  ] as [string, string, number][]) {
    it(`F1 row ${h} ${where}: the table ends above it, as Markdown reads it`, () => {
      const r = readAt(doc, line);
      expect(r.target, "Markdown reads a table here").toBeDefined();
      expect(r.model, "the editor draws it").toBeTruthy();
      expect(r.model!.rows).toEqual([]);
      expect(raw(r.model!)).toBe(raw(mdModel(r.doc, r.target!)));
    });
  }
  const DRAWN: [string, string, number][] = [
    ...G1,
    ["G1 footnote in quote", ["Text[^1]", "", "> [^1]: a | b", ">     --- | ---", ">     1 | 2", ">     foo", "", "Ende"].join("\n"), 2],
    ["G2 search", ["Intro", "", ...T("> "), "> <search> | x", "", "Ende"].join("\n"), 2],
    ["G2 declaration", ["Intro", "", ...T("> "), "> <!x", "", "Ende"].join("\n"), 2],
    ["G2 div", ["Intro", "", ...T("> "), "> <div>", "", "Ende"].join("\n"), 2],
    ["quote, blank line below", ["Intro", "", ...T("> "), ">", "> foo", "", "Ende"].join("\n"), 2],
    ["quote, end of note", ["Intro", "", ...T("> ")].join("\n"), 2],
    ["quote, a heading below", ["Intro", "", ...T("> "), "> # h", "", "Ende"].join("\n"), 2],
    ["quote, a lazy line below", ["Intro", "", ...T("> "), "foo", "", "Ende"].join("\n"), 2],
    ["callout, a list item below", ["Intro", "", "> [!note] T", ...T("> "), "> - x", "", "Ende"].join("\n"), 3],
    ["list in quote, a footnote below", ["Intro", "", "> - x", ">", ...T(">   "), ">   [^1]: y", "", "Ende"].join("\n"), 4],
    ["G3 with spaces", ["Intro", "", "> - x", ">", "> | a | b |", "> | - | - |", "> | 0 | 1 |", "", "Ende"].join("\n"), 4],
    ["F1 control quote", ["Intro", "", "> s | b", "> --- | ---", "> 1 | 2", "", "Ende"].join("\n"), 2],
    ["F1 control list item", ["Intro", "", "- x", "", "  s | b", "  --- | ---", "  1 | 2", "", "Ende"].join("\n"), 4],
    // F4: Markdown ends the table at any line indented one to three beyond such a footnote's content.
    ...[5, 6, 7].flatMap((k) => ["3 | 4", "x", "- x"].map((t): [string, string, number] => [`F4 nested footnote, ${t} at ${k}`, ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "    1 | 2", `${" ".repeat(k)}${t}`, "", "Ende"].join("\n"), 2])),
    ["marker, space and tab, rows at four", ["Intro", "", "- \t| a | b |", "    | - | - |", "    | 0 | 1 |", "    foo", "", "Ende"].join("\n"), 2],
    ["G4 rows at four", ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "    1 | 2", "", "Ende"].join("\n"), 2],
  ];
  for (const [name, doc, line] of DRAWN) for (const op of OPS) {
    it(`${name}: drawn, ${op} written right`, () => {
      const r = readAt(doc, line);
      expect(r.model, "the editor draws it").toBeTruthy();
      writesRight(r, line, op);
    });
  }
});

describe("no reading of a table hangs on the clock (strand wackler-tabelle-im-container)", () => {
  /** Every look at the clock finds ten seconds gone: each parse slice ends after one step. */
  function onAJumpingClock<T>(run: () => T): T {
    let now = Date.now();
    const spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    try {
      return run();
    } finally {
      spy.mockRestore();
    }
  }

  it("the review's notes read the same on a clock that jumps at every look", () => {
    const sameCases = (CASES as Case[]).slice(0, 12);
    const calm = sameCases.map((c) => readAt(c.doc, c.line).model);
    const jumping = onAJumpingClock(() => sameCases.map((c) => readAt(c.doc, c.line).model));
    expect(calm.filter(Boolean).length, "the notes hold drawn tables").toBeGreaterThan(0);
    expect(jumping).toEqual(calm);
  });

  it("a table below a long stretch is found and read in one tree, also where the state's own tree stopped short", () => {
    const prose = Array.from({ length: 400 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
    const doc = `${prose}\n\n> | a | b |\n> | - | - |\n> | 1 | 2 |\n\nEnde\n`;
    const at = doc.indexOf("> | a |");
    // Created on the jumping clock, the state's own tree holds its first slice only.
    const state = onAJumpingClock(() => EditorState.create({ doc, extensions: [lang] }));
    expect(syntaxTree(state).length, "the state's own tree stopped short").toBeLessThan(at);
    while (!ensureSyntaxTree(state, state.doc.length, 1_000));
    const full = ensureSyntaxTree(state, state.doc.length, 0)!;
    const range = tableStartingAt(state, at, full);
    expect(range, "found in the full tree").not.toBeNull();
    // Read in the tree it was found in: the quote's `>` is no cell.
    expect(raw(tableInRange(state, range!.from, range!.to, full).model!)).toBe(raw({ headers: ["a", "b"], aligns: [null, null], rows: [["1", "2"]] }));
  });
});

/**
 * Strand tabellenende-wie-markdown: a line starting with `<` ends a table
 * where micromark ends it — the reading view's parse decides
 * (`startsHtmlBlockAsMarkdown`, a line read below a paragraph line), not a
 * list of tags of the editor's own. This holds the assumption behind it ("a
 * line that interrupts a paragraph ends a table") against the end micromark
 * gives the table itself: lines starting with `<` as the table's head, as a
 * row between two rows and as the line below, free and in each container,
 * with fixed seeds. Drawn exactly where Markdown reads the table, over exactly
 * its lines, with its cells.
 */
describe("a line starting with `<` ends a table where micromark ends it (tabellenende-wie-markdown)", () => {
  const CORE = [
    "<search> | x", "<source> | x", "<!x", "<!X y", "<div>", "</div>", "<DIV class=a>", "<br>", "<span>x</span> | y", "<?php x",
    "<![CDATA[ x", "<!-- c -->", "<pre>", "<script>", "<style>", "<textarea>", "<a href=x>", "<x-y>", "<table>", "</table>",
    "<p/>", "<p >", "<ul\tx", "<hr>", "<img src=x>", "< div>", "<3 | x", "<", "<<", "<a", "</a>", "<details>", "<summary>", "<br> x | y",
  ];
  const NAMES = ["div", "DiV", "search", "source", "pre", "script", "p", "span", "br", "x-y", "a", "textarea", "details", "table", "hr", "h1", "section", "custom"];
  const ENDS = [">", " >", "/>", " a=b>", "\t", "", " | x", "> | x", "x", ">x | y"];
  let seed = 4711;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const RANDOM = Array.from({ length: 60 }, () => `${next(4) === 0 ? "</" : "<"}${NAMES[next(NAMES.length)]}${ENDS[next(ENDS.length)]}`);
  const LINES = [...new Set([...CORE, ...RANDOM])];
  // Micromark has no callouts (it reads the title as a head), so they are not here.
  const CONTEXTS: [string, string[], string][] = [
    ["free", [], ""],
    ["quote", [], "> "],
    ["list item", ["- x", ""], "  "],
    ["numbered item", ["1. x", ""], "   "],
    ["list in quote", ["> - x", ">"], ">   "],
    ["quote in list", ["- x", ""], "  > "],
    ["footnote", ["Text[^1]", ""], "    "],
  ];
  const at = (pre: string, lines: string[]) => lines.map((l) => (l === "" ? pre.trimEnd() : pre + l));
  const docOf = (ctx: string[], pre: string, table: string[]) => {
    // A footnote's first table line stands behind its label.
    const body = at(pre, table);
    if (pre === "    ") body[0] = `[^1]: ${table[0]}`;
    return ["Intro", "", ...ctx, ...body, "", "Ende"].join("\n");
  };
  const asHead = (l: string) => (l.includes("|") ? l : `${l} | b`);
  const POSITIONS: [string, (l: string) => string[]][] = [
    ["head", (l) => [asHead(l), "--- | ---", "1 | 2"]],
    ["row", (l) => ["a | b", "--- | ---", "1 | 2", l, "3 | 4"]],
    ["below", (l) => ["a | b", "--- | ---", "1 | 2", l]],
  ];

  // Named limit: the editor's parser (lezer, with its own list of HTML tags,
  // `startsHtmlBlock`) ends the table at a line where micromark reads one more
  // row (`<source>`). Free, the table is drawn up to lezer's end, as on main;
  // in a container its end is not proven, no table; as a head, lezer reads an
  // HTML block and there is no table, as on main.
  const lezerEndsEarlier = (l: string) => startsHtmlBlock(l) && !startsHtmlBlockAsMarkdown(l);
  it("drawn where micromark reads the table, over its lines, with its cells", () => {
    const wrong: string[] = [];
    let drawn = 0;
    for (const [name, ctx, pre] of CONTEXTS) for (const [pos, table] of POSITIONS) for (const l of LINES) {
      const doc = docOf(ctx, pre, table(l));
      const head = 2 + ctx.length;
      const r = readAt(doc, head);
      const want = r.target;
      const label = `${name}, ${pos}: ${JSON.stringify(l)}`;
      const asMarkdown = () => !!want && !!r.model && !!r.range && lineOf(r.starts, want.position!.end.offset) === lineOf(r.starts, r.range.to) && raw(r.model) === raw(mdModel(r.doc, want));
      if (lezerEndsEarlier(l) && !asMarkdown()) {
        // As a head, lezer reads an HTML block and no table at all.
        const named = pos === "head" ? !r.model : name === "free" ? !!r.range && lineOf(r.starts, r.range.to) === head + 2 : !r.model;
        if (!named) wrong.push(`${label}: lezer ends the table earlier, ${pos === "head" || name !== "free" ? "not drawn" : "drawn up to there"} expected`);
        continue;
      }
      if (!want) { if (r.model) wrong.push(`${label}: drawn, no table to Markdown`); continue; }
      if (!r.model || !r.range) { wrong.push(`${label}: not drawn, a table to Markdown`); continue; }
      drawn++;
      const end = lineOf(r.starts, want.position!.end.offset);
      const endNow = lineOf(r.starts, r.range.to);
      if (end !== endNow) wrong.push(`${label}: ends on line ${endNow}, Markdown on ${end}`);
      else if (raw(r.model) !== raw(mdModel(r.doc, want))) wrong.push(`${label}: other cells than Markdown's`);
    }
    expect(wrong).toEqual([]);
    expect(drawn, "the forms hold tables to draw").toBeGreaterThan(LINES.length * CONTEXTS.length);
  });

  it("the CommonMark reading of the line says what the GFM reading says (the cheaper one decides)", () => {
    const html = (tree: unknown) => (tree as MdNode).children?.[0]?.type === "html";
    for (const l of LINES) {
      const cm = html(parseCommonMarkTree(l));
      expect(cm, JSON.stringify(l)).toBe(html(parseMarkdownTree(l)));
      expect(startsHtmlBlockAsMarkdown(l), JSON.stringify(l)).toBe(cm);
    }
  });

  it("reading only a tag's opening answers as reading the whole line does", () => {
    const html = (l: string) => (parseCommonMarkTree(l) as MdNode).children?.[0]?.type === "html";
    // CommonMark's names for kinds 1 and 6, and names that are neither.
    const names = [
      "script", "pre", "style", "textarea", "address", "article", "aside", "base", "basefont", "blockquote", "body", "caption", "center", "col",
      "colgroup", "dd", "details", "dialog", "dir", "div", "dl", "dt", "fieldset", "figcaption", "figure", "footer", "form", "frame", "frameset",
      "h1", "h6", "head", "header", "hr", "html", "iframe", "legend", "li", "link", "main", "menu", "menuitem", "nav", "noframes", "ol",
      "optgroup", "option", "p", "param", "search", "section", "source", "summary", "table", "tbody", "td", "tfoot", "th", "thead", "title",
      "tr", "track", "ul", "br", "span", "a", "b", "x-y", "del", "img", "custom", "Div", "SCRIPT", "pRe", "h7", "divx", "li2",
    ];
    const tails = ["", " ", "\t", ">", "/>", "/", "/ >", " a=b>", " a=b", "> x | y", ">x", " | x", "=", "> ", ">\t", ">\u00a0", " />", " a=\"x > y\" b", "-", "x>", "> <br>", "></x>", ">x</b> | <i>y</i>", " a='>'>", " a=\"x\">  ", " a='>' x", "'>", ">'"];
    let seed = 815;
    const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const lines = names.flatMap((n) => tails.flatMap((t) => [`<${n}${t}`, `</${n}${t}`]));
    for (let i = 0; i < 1500; i++) lines.push(`${next(3) === 0 ? "</" : "<"}${names[next(names.length)]}${tails[next(tails.length)]}${tails[next(tails.length)]}`);
    for (const l of new Set(lines)) expect(startsHtmlBlockAsMarkdown(l), JSON.stringify(l)).toBe(html(l));
  });

  it("the cache answers as the parse does, also with more lines than it holds", () => {
    const html = (l: string) => (parseCommonMarkTree(l) as MdNode).children?.[0]?.type === "html";
    const many = Array.from({ length: HTML_LINE_CACHE_SIZE * 3 }, (_, i) => (i % 2 === 0 ? `<div id=${i}>` : `<span>${i}</span>`));
    for (const round of [many, [...many].reverse(), many]) {
      for (const l of round) expect(startsHtmlBlockAsMarkdown(l), l).toBe(html(l));
    }
  });
});

describe("a table starts where Markdown starts it (tabellenende-wie-markdown, round 1, H1)", () => {
  // The forms of the review: a table, a line in it that lezer reads as
  // something else (the `===` of a Setext heading above all), then a line with
  // a pipe and a delimiter row, where lezer starts a table of its own that to
  // Markdown is rows of the first. Free tables alike (B1).
  const CONTAINERS: [string, string, string, string][] = [
    ["free", "", "", ""], ["quote", "", "> ", "> "], ["list item", "", "- ", "  "], ["item below", "- x\n\n", "  ", "  "], ["numbered item", "", "1. ", "   "],
    ["list in quote", "", "> - ", ">   "], ["quote in list", "", "- > ", "  > "], ["footnote", "Text[^1]\n\n", "[^1]: ", "    "], ["callout", "> [!note] T\n", "> ", "> "],
  ];
  const SEPS = ["===", "=", "==", " ===", "   ===", "=== ", "===\t", "====x", "= =", "---", "- - -", "***", "foo", "<source>", "<source> | x", "    code", "\tcode", "<!-- c -->", "<br>", "[a]: /u", "| = |", "", "# h", "> q"];
  const HEADS = ["x | y", "| x | y |", "<br>|x", "<br> | y", "<i>x</i> | y", "<span>s</span> | y", "<a href=\"u\">l</a> | y", "<x-y> | z", "< x | y", "<3 | y", "<!x | y", "<div> | y", "<search> | y", "<source> | y", "<span>s</span>"];
  const DELIMS = ["| - | - |", "- | -", "|-|"];
  const BELOW = ["", "| 3 | 4 |", "foo"];
  let seed = 2112;
  const next = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const docs: [string, string][] = [];
  for (const [name, before, first, cont] of CONTAINERS) for (const sep of SEPS) {
    // Every `=` line in full in a quote and free, the rest by a fixed seed.
    const full = /^ *=/.test(sep) && (name === "quote" || name === "free");
    const picks = full ? HEADS.flatMap((h) => DELIMS.flatMap((d) => BELOW.map((b) => [h, d, b]))) : Array.from({ length: 3 }, () => [HEADS[next(HEADS.length)], DELIMS[next(DELIMS.length)], BELOW[next(BELOW.length)]]);
    for (const [hd, dl, below] of picks) {
      const rows = ["| a | b |", "| - | - |", "| 1 | 2 |", sep, hd, dl, ...(below ? [below] : [])];
      docs.push([`${name} | ${JSON.stringify(sep)} | ${hd} | ${dl} | ${below}`, before + rows.map((l, i) => (i === 0 ? first : cont) + l).join("\n") + "\n\nEnde\n"]);
    }
  }
  it("every table drawn is Markdown's, from its first line to its last, and a write in it stays in it", () => {
    const wrong: string[] = [];
    let drawn = 0, named = 0;
    for (const [label, text] of docs) {
      // Each line is read in a state of its own, parsed to the end (`readAt`).
      const doc = text;
      const starts = lineStarts(doc);
      for (let line = 0; line < starts.length; line++) {
        const r = readAt(doc, line);
        if (!r.model) continue;
        // Micromark has no callouts: it reads the title as the head (`writesRight`).
        if (/^[ \t>-]*>[ \t]*\[!/.test(doc.slice(starts[Math.max(0, line - 1)], starts[line])) && !r.target) continue;
        drawn++;
        if (!r.target) { wrong.push(`${label}, line ${line}: drawn, no table starts here to Markdown`); continue; }
        const mdEnd = lineOf(starts, r.target.position!.end.offset), end = lineOf(starts, r.range!.to);
        if (mdEnd !== end) {
          // Once a named limit: free, lezer ends the table at a line where
          // micromark reads one more row (`<source>`). A free table is proven
          // by its end as well now (tabellenende-wie-markdown-nachzug,
          // round 2, HA): not drawn there.
          const next = doc.slice(starts[end + 1] ?? doc.length).split("\n")[0];
          if (label.startsWith("free ") && mdEnd > end && startsHtmlBlock(next) && !startsHtmlBlockAsMarkdown(next)) named++;
          wrong.push(`${label}, line ${line}: ends on line ${end}, Markdown on ${mdEnd}`);
          continue;
        }
        if (raw(r.model) !== raw(mdModel(doc, r.target))) { wrong.push(`${label}, line ${line}: other cells than Markdown's`); continue; }
        try { writesRight(r, line, 'setCell(head,0,"Zq")'); } catch (e) { wrong.push(`${label}, line ${line}: ${(e as Error).message.split("\n")[0]}`); }
      }
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    expect(wrong.length).toBe(0);
    expect(drawn, "the forms hold tables to draw").toBeGreaterThan(docs.length / 4);
    expect(named, "the former named limit is not drawn").toBe(0);
    // In a pre-commit beside other suites it took 34 s
    // (21.12.), past vitest's 20 s. The bound only stops a hung run.
  }, 300_000);

  it("draws a table where Markdown starts one below other lines, and none where it does not", () => {
    // Mutants of the start proof: an opening above whose content is no
    // paragraph, and a line indented four or more below a table or a paragraph.
    // Only where lezer starts a table can the editor draw one: a line indented
    // four or more right below a table's rows is one of its rows to lezer (one
    // table, the head below never drawn, as on main). Below a `=` line lezer
    // starts a second table, and there the start proof decides.
    const T = "| x |\n| - |\n| 1 |";
    const FORMS = [
      "- # h\nq\n| a |\n| - |\n| 1 |", "- p\nq\n| a |\n| - |\n| 1 |", "-\nq\n| a |\n| - |\n| 1 |", "> # h\nq\n| a |\n| - |\n| 1 |", "> p\nq\n| a |\n| - |\n| 1 |",
      "> p\n    deep\n| a |\n| - |\n| 1 |", "- p\n    deep\n| a |\n| - |\n| 1 |", "p\n    deep\n| a |\n| - |\n| 1 |",
      `${T}\n=\n| a |\n| - |\n| 2 |`, `${T}\n=\n    deep\n| a |\n| - |\n| 2 |`, `${T}\n    deep\n=\n| a |\n| - |\n| 2 |`,
      `${T}\n=\n    deep\nq\n| a |\n| - |\n| 2 |`, `${T}\nq\n=\n    deep\n| a |\n| - |\n| 2 |`, `${T}\n- x\n    deep\n| a |\n| - |\n| 2 |`,
      `${T}\n=\n        deep\n| a |\n| - |\n| 2 |`,
    ];
    const quoted = (f: string) => f.split("\n").map((l) => "> " + l).join("\n");
    const inItem = (f: string) => f.split("\n").map((l, i) => (i === 0 ? "- " : "  ") + l).join("\n");
    const wrong: string[] = [];
    let starts = 0, drawn = 0;
    for (const form of FORMS.flatMap((f) => (f.startsWith(T) ? [f, quoted(f), inItem(f)] : [f]))) {
      const doc = form + "\n\nEnde\n";
      const state = parsedState(doc);
      const tree = syntaxTree(state);
      const lezer = new Set<number>();
      tree.iterate({ enter: (n) => { if (n.name === "Table") lezer.add(state.doc.lineAt(n.from).number - 1); } });
      for (let line = 0; line < form.split("\n").length; line++) {
        const r = readAt(doc, line);
        if (!lezer.has(line)) {
          if (r.model) wrong.push(`${JSON.stringify(form)}, line ${line}: drawn where lezer starts no table`);
          continue;
        }
        starts++;
        if (r.model) drawn++;
        if (!!r.model !== !!r.target) wrong.push(`${JSON.stringify(form)}, line ${line}: ${r.model ? "drawn" : "not drawn"}, ${r.target ? "a table" : "no table"} to Markdown`);
      }
    }
    expect(starts, "lezer starts tables in the forms").toBeGreaterThan(FORMS.length);
    expect(drawn, "and some are drawn").toBeGreaterThan(0);
    expect(starts - drawn, "and some are not").toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });
});

describe("a table past a first tree that load left short (wackler-tabelle-im-container-last)", () => {
  // The note of the report of 29.12.: under load the state's first tree ended
  // above the second table, a table in a list item. The editor draws it once
  // the tree reaches it; before, it draws nothing there and reads no table.
  const T = "| x |\n| - |\n| 1 |";
  const inItem = (f: string) => f.split("\n").map((l, i) => (i === 0 ? "- " : "  ") + l).join("\n");
  const quoted = (f: string) => f.split("\n").map((l) => "> " + l).join("\n");
  const NOTES = [
    `${T}\n    deep\n=\n| a |\n| - |\n| 2 |`, `${T}\n=\n| a |\n| - |\n| 2 |`, "p\n\n| a | b |\n| - | - |\n| 1 | 2 |", "- q\n  | a | b |\n  | - | - |\n  | 1 | 2 |",
    "> - q\n>   | a | b |\n>   | - | - |\n>   | 1 | 2 |",
  ].flatMap((f) => [f, inItem(f), quoted(f)]).map((f) => f + "\n\nEnde\n");
  const drawn = (state: EditorState) => { const out: string[] = []; for (const it = tableDecorationsFromScratch(state).iter(); it.value; it.next()) out.push(`${it.from}-${it.to}`); return out; };

  it("draws nothing past the short tree and reads no table there; drawn as Markdown reads it once the tree reaches it", () => {
    const doc = inItem(`${T}\n    deep\n=\n| a |\n| - |\n| 2 |`) + "\n\nEnde\n";
    const head = doc.indexOf("  | a |");
    const short = stateAfterAShortFirstParse(doc);
    expect(syntaxTree(short).length, "the first tree ends above the table").toBeLessThanOrEqual(head);
    const full = parsedState(doc);
    expect(drawn(full)).toEqual([`${head}-${doc.indexOf("| 2 |") + 5}`]);
    expect(drawn(short), "nothing is drawn past the tree").toEqual([]);
    // A reader that drives the parse (`tableStartingAt`) sees the table, the
    // containers are still read from the short tree: no table is read, so
    // nothing can be written through it.
    const range = tableStartingAt(short, head);
    expect(range).not.toBeNull();
    expect(tableInRange(short, range!.from, range!.to).model).toBeNull();
    // The next state takes the tree the parse reached: drawn, as Markdown reads it.
    const next = short.update({}).state;
    expect(drawn(next)).toEqual(drawn(full));
    const r = readAt(doc, next.doc.lineAt(head).number - 1);
    expect(raw(tableInRange(next, range!.from, range!.to).model!)).toBe(raw(mdModel(doc, r.target!)));
  });

  it("the review's reading is the same however short the first tree was", () => {
    const wrong: string[] = [];
    let tables = 0;
    for (const doc of NOTES) {
      const lines = doc.split("\n").length;
      for (let line = 0; line < lines; line++) {
        const loaded = readAt(doc, line, stateAfterAShortFirstParse);
        const calm = readAt(doc, line);
        if (calm.model) tables++;
        if (JSON.stringify(loaded.range) !== JSON.stringify(calm.range) || JSON.stringify(loaded.model) !== JSON.stringify(calm.model)) wrong.push(`${JSON.stringify(doc)}, line ${line}`);
      }
    }
    expect(tables, "the notes hold tables").toBeGreaterThan(NOTES.length / 2);
    expect(wrong).toEqual([]);
  });
});
