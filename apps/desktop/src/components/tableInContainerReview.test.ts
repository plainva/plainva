// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { parseMarkdownTree } from "@plainva/core";
import { deleteColumn, deleteRow, insertColumn, insertRow, setCell, setColumnAlign, tableInRange, type TableAlign, type TableModel } from "@plainva/ui";
import { frontmatterBlock } from "../../../../packages/ui/src/components/frontmatterBlockParser";
import { anchorAwareHtmlBlock } from "../../../../packages/ui/src/components/anchorBlockParser";
import { boundedInlineSyntax } from "../../../../packages/ui/src/lib/boundedMarkdown";
import { wikiLinkInlineSyntax } from "../../../../packages/ui/src/components/wikiLinkInline";
import { tableStartingAt } from "../../../../packages/ui/src/components/LivePreviewPlugin";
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

type Read = { state: EditorState; doc: string; starts: number[]; tree: MdNode; target: MdNode | undefined; range: { from: number; to: number } | null; model: TableModel | null; write?: (m: TableModel) => string };
/**
 * The note's state with its tree read to the end, on no clock: the parse
 * goes on until it is done (each call resumes it), and the state takes the
 * tree over. A deadline here made the test a measure of the machine's load
 * (strand wackler-tabelle-im-container: under a full suite the tree stayed at
 * its first slice, and a table was "not drawn" for no named reason).
 */
function parsedState(docText: string): EditorState {
  const created = EditorState.create({ doc: docText, extensions: [lang] });
  while (!ensureSyntaxTree(created, created.doc.length, 1_000));
  const state = created.update({}).state;
  expect(syntaxTree(state).length, "the tree is read to the end").toBe(state.doc.length);
  return state;
}

function readAt(docText: string, line: number): Read {
  const state = parsedState(docText);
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
  const written = doc.slice(0, range!.from) + r.write!(op(model)) + doc.slice(range!.to);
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
describe("a table in a container is drawn only where it ends as Markdown ends it (round 2)", () => {
  const T = (c: string) => [`${c}| a | b |`, `${c}| - | - |`, `${c}| 1 | 2 |`];
  const NOT_DRAWN: [string, string, number][] = [
    // G1: a line without a pipe below the table is one more row to Markdown.
    ...["foo", "foo bar", "#x", "-x", "+++", "``", "**", "___x", "####### x", "1234567890. x", "[a]: /u", "[^]: x", "[^a b]: x", "<span>x</span>", "[!note] T"].flatMap((f): [string, string, number][] => [
      [`G1 quote ${f}`, ["Intro", "", ...T("> "), `> ${f}`, "", "Ende"].join("\n"), 2],
      [`G1 callout ${f}`, ["Intro", "", "> [!note] T", ...T("> "), `> ${f}`, "", "Ende"].join("\n"), 3],
      [`G1 list in quote ${f}`, ["Intro", "", "> - x", ">", ...T(">   "), `>   ${f}`, "", "Ende"].join("\n"), 4],
      [`G1 quote in list ${f}`, ["Intro", "", "- x", "", ...T("  > "), `  > ${f}`, "", "Ende"].join("\n"), 4],
    ]),
    ["G1 footnote in quote", ["Text[^1]", "", "> [^1]: a | b", ">     --- | ---", ">     1 | 2", ">     foo", "", "Ende"].join("\n"), 2],
    // G2: which HTML blocks end a table is not one list for the editor and micromark.
    ["G2 search", ["Intro", "", ...T("> "), "> <search> | x", "", "Ende"].join("\n"), 2],
    ["G2 source", ["Intro", "", ...T("> "), "> <source> | x", "", "Ende"].join("\n"), 2],
    ["G2 declaration", ["Intro", "", ...T("> "), "> <!x", "", "Ende"].join("\n"), 2],
    ["G2 div", ["Intro", "", ...T("> "), "> <div>", "", "Ende"].join("\n"), 2],
    // A row of the table itself starting with `<` (round 3, F1): Markdown
    // reads an HTML block there, no table. The head hangs on the check of the
    // table's own lines alone; a body row is caught by the line-below check.
    ...["<search>", "<!x"].flatMap((h): [string, string, number][] => [
      [`F1 head ${h} quote`, ["Intro", "", `> ${h} | b`, "> --- | ---", "> 1 | 2", "", "Ende"].join("\n"), 2],
      [`F1 head ${h} list item`, ["Intro", "", "- x", "", `  ${h} | b`, "  --- | ---", "  1 | 2", "", "Ende"].join("\n"), 4],
      [`F1 row ${h} quote`, ["Intro", "", "> a | b", "> --- | ---", `> ${h} | 2`, "", "Ende"].join("\n"), 2],
      [`F1 row ${h} list item`, ["Intro", "", "- x", "", "  a | b", "  --- | ---", `  ${h} | 2`, "", "Ende"].join("\n"), 4],
    ]),
    // G3: a tab after `>` in a quote that holds a list item.
    ["G3 T1", ["Intro", "", "> -\tx", ">", ">\t| a | b |", "> | - | - |", "> | 0 | 1 |", "", "Ende"].join("\n"), 4],
    ["G3 T2", ["Intro", "", "> - x", ">", ">\t| a | b |", ">   | - | - |", ">     | 0 | 1 |", ">   - y", "", "Ende"].join("\n"), 4],
    // G4 (b): a footnote opened on another's label line, rows indented eight below.
    ["G4 b", ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "    1 | 2", "        3 | 4", "", "Ende"].join("\n"), 2],
    ["G4 b all eight", ["Text[^1]", "", "[^1]: [^2]: a | b", "    --- | ---", "        1 | 2", "        3 | 4", "", "Ende"].join("\n"), 2],
    // G4 (a), a named limit: every row indented eight.
    ["G4 a", ["Text[^1]", "", "[^1]: [^2]: a | b", "        --- | ---", "        1 | 2", "", "Ende"].join("\n"), 2],
  ];
  for (const [name, doc, line] of NOT_DRAWN) {
    it(`${name}: no table drawn`, () => {
      const r = readAt(doc, line);
      expect(r.model, "no table drawn, nothing written").toBeNull();
    });
  }
  const DRAWN: [string, string, number][] = [
    ["quote, blank line below", ["Intro", "", ...T("> "), ">", "> foo", "", "Ende"].join("\n"), 2],
    ["quote, end of note", ["Intro", "", ...T("> ")].join("\n"), 2],
    ["quote, a heading below", ["Intro", "", ...T("> "), "> # h", "", "Ende"].join("\n"), 2],
    ["quote, a lazy line below", ["Intro", "", ...T("> "), "foo", "", "Ende"].join("\n"), 2],
    ["callout, a list item below", ["Intro", "", "> [!note] T", ...T("> "), "> - x", "", "Ende"].join("\n"), 3],
    ["list in quote, a footnote below", ["Intro", "", "> - x", ">", ...T(">   "), ">   [^1]: y", "", "Ende"].join("\n"), 4],
    ["G3 with spaces", ["Intro", "", "> - x", ">", "> | a | b |", "> | - | - |", "> | 0 | 1 |", "", "Ende"].join("\n"), 4],
    ["F1 control quote", ["Intro", "", "> s | b", "> --- | ---", "> 1 | 2", "", "Ende"].join("\n"), 2],
    ["F1 control list item", ["Intro", "", "- x", "", "  s | b", "  --- | ---", "  1 | 2", "", "Ende"].join("\n"), 4],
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
