// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import { EditorState } from "@codemirror/state";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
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
 * before it. Where Markdown and the editor still read a table differently, it
 * is one named class only (`zeile-ohne-pipe`: a line without a pipe directly
 * below the table is a row to Markdown and text to the editor, the same on
 * `main`), and then the write must still leave the note's other lines as they
 * were.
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

describe("the notes the review of 18.12. kept (tabelle-im-container, round 1)", () => {
  for (const c of CASES as Case[]) {
    it(`${c.from}: ${c.op}`, () => {
      const state = EditorState.create({ doc: c.doc, extensions: [lang] });
      ensureSyntaxTree(state, state.doc.length, 10_000);
      const doc = state.doc.toString();
      const starts = lineStarts(doc);
      const tree = md(doc);
      const target = tablesOf(tree).find((t) => lineOf(starts, t.position!.start.offset) === c.line);
      const range = tableStartingAt(state, starts[c.line]);
      const read = range ? tableInRange(state, range.from, range.to) : null;
      // A callout's title: micromark (no callouts) reads `> [!note]` as the
      // table's head; Obsidian reads the table below it. Not a finding of the
      // review (6 cases); the editor's reading is Obsidian's.
      const underTitle = c.line > 0 && /^[ \t>-]*>[ \t]*\[!/.test(doc.slice(starts[c.line - 1], starts[c.line]));
      const readFromTitle = (t: MdNode[], st: number[]) => t.some((x) => lineOf(st, x.position!.start.offset) === c.line - 1);
      if (underTitle && !target) {
        expect(readFromTitle(tablesOf(tree), starts), "micromark reads the callout's title as the head").toBe(true);
        return;
      }
      // Markdown has the table: the editor draws it (F1).
      expect(target, "Markdown reads a table here").toBeDefined();
      expect(read?.model, "the editor draws it").toBeTruthy();
      const ref = mdModel(doc, target!);
      const model = read!.model!;
      const endLine = lineOf(starts, target!.position!.end.offset);
      const rowsWithoutPipe = doc.slice(starts[c.line], target!.position!.end.offset).split("\n").filter((l) => !l.includes("|")).length;
      const named = rowsWithoutPipe > 0; // zeile-ohne-pipe, the same on main
      const raw = (m: TableModel) => JSON.stringify({ h: m.headers.map((x) => x.trim()), a: m.aligns, r: m.rows.map((r) => r.map((x) => x.trim())) });
      if (!named) expect(raw(model), "the editor reads the table as Markdown does").toBe(raw(ref));
      const op = opOf(c.op);
      const written = doc.slice(0, range!.from) + read!.write(op(model)) + doc.slice(range!.to);
      // Before the table not a byte differs, and after the lines the editor counts to it neither.
      expect(written.startsWith(doc.slice(0, starts[c.line])), "the lines above").toBe(true);
      expect(written.endsWith(doc.slice(range!.to)), "the lines below").toBe(true);
      if (named) return;
      // The same table in the same containers with exactly this change, and the note around it as it was.
      const wtree = md(written);
      const wstarts = lineStarts(written);
      const now = tablesOf(wtree).find((t) => lineOf(wstarts, t.position!.start.offset) === c.line);
      if (underTitle && !now) {
        expect(readFromTitle(tablesOf(wtree), wstarts), "micromark reads the callout's title as the head").toBe(true);
        return;
      }
      expect(now, "Markdown reads the table after the write").toBeDefined();
      expect(raw(mdModel(written, now!)), "with exactly the change").toBe(raw(op(ref)));
      expect(sig(wtree, { table: now!, repl: "TABLE" }), "the note around it").toBe(sig(tree, { table: target!, repl: "TABLE" }));
      const after = endLine + 1 < starts.length ? doc.slice(starts[endLine + 1] - 1) : "";
      expect(written.endsWith(after), "after the table's Markdown lines").toBe(true);
    });
  }
});
