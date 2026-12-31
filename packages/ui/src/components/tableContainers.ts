import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { BYTE_ORDER_MARK, isFence } from "./editorFrontmatter";
import { ABOVE_LIMIT, parseMarkdownTable, serializeTableInPlace, type TableContainer, type TableModel } from "./tableModel";

const QUOTE_MARK = /^ {0,3}>[ \t]?/;
/**
 * A line at the margin that interrupts any paragraph and stands in no
 * container: a list item with text (an ordered one at 1) or an ATX heading.
 * Every list item, footnote and quote above it is closed (`linesAbove`).
 */
const CLOSES_ALL_ABOVE = /^(?:[-*+][ \t]+\S|1[.)][ \t]+\S|#{1,6}(?:[ \t]|$))/;
const LIST_ITEM_START = /^((?:[-*+]|\d{1,9}[.)]))([ \t]*)/;

/** Columns of whitespace starting at column `from` (a tab runs to the next multiple of four). */
function columns(ws: string, from = 0): number {
  let col = from;
  for (const c of ws) col = c === "\t" ? col + 4 - (col % 4) : col + 1;
  return col - from;
}

/**
 * The containers the table whose first line starts at `from` stands in,
 * outermost first, as the editor's tree (lezer) has them: each quote, and each
 * list item with the indentation its content asks of every further line.
 * Containers that open on the table's first line itself are left out; the
 * table's source shows them (`tableSourceLines`). Strand
 * tabelle-im-container: a table on its own line in a list item cannot tell
 * from its own text how deep the item indents, nor which line is lazy.
 */
export function tableContainersAt(state: EditorState, from: number): TableContainer[] {
  const line = state.doc.lineAt(from);
  // The table that starts on this line, found in the tree itself: asked at a
  // character of the line, the tree answers with the `>` of a quote, and from
  // there no way leads up to the table (review of 18.12., H3).
  type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;
  let node: Node | null = null;
  syntaxTree(state).iterate({
    from: line.from,
    to: line.to,
    enter: (n) => {
      if (node) return false;
      if (n.name === "Table" && n.from >= line.from && n.from <= line.to) { node = n.node; return false; }
      return undefined;
    },
  });
  if (!node) return [];
  const table: Node = node;
  const ancestors: { name: string; from: number }[] = [];
  for (let p = table.parent; p; p = p.parent) {
    if (p.name !== "Blockquote" && p.name !== "ListItem") continue;
    if (state.doc.lineAt(p.from).number === line.number) continue;
    ancestors.unshift({ name: p.name, from: p.from });
  }
  const out: TableContainer[] = [];
  // Indentation already asked by the list items since the last quote.
  let held = 0;
  for (const a of ancestors) {
    if (a.name === "Blockquote") { out.push({ kind: "quote" }); held = 0; continue; }
    const at = state.doc.lineAt(a.from);
    // What stands before the item's marker on its line, with the quote marks taken off.
    let before = at.text.slice(0, a.from - at.from);
    let quotes = "";
    for (let q = before.match(QUOTE_MARK); q; q = before.match(QUOTE_MARK)) { quotes += q[0]; before = before.slice(q[0].length); }
    const mark = at.text.slice(a.from - at.from).match(LIST_ITEM_START);
    if (!mark) continue;
    // A tab runs to the next multiple of four counted from the start of the
    // line, not from the marker (review of 18.12., F1: `-\tx`).
    const afterQuotes = columns(quotes.replace(/[^ \t]/g, " "));
    const markerEnd = afterQuotes + columns(before, afterQuotes) + mark[1].length;
    const spaces = columns(mark[2], markerEnd);
    const content = markerEnd - afterQuotes + (spaces >= 1 && spaces <= 4 ? spaces : 1);
    out.push({ kind: "indent", columns: Math.max(0, content - held) });
    held = content;
  }
  return out;
}

/** The text of the line below the one `at` stands on, or null at the end of the note. */
export function lineBelow(state: EditorState, at: number): string | null {
  const line = state.doc.lineAt(at);
  return line.number < state.doc.lines ? state.doc.line(line.number + 1).text : null;
}

/**
 * The lines above the one `at` stands on, nearest first, and at most one
 * past `ABOVE_LIMIT`: what proves where a table starts (`tableSourceLines`).
 * They run up to the first of these, which is the last of them:
 *  - a blank line with a line at the margin below it (read as ""). A line at
 *    the margin under a blank line closes every list item and footnote
 *    above it, and nothing above it reaches into what is below; an indented
 *    line under a blank line may go on in an item opened above it (`- foo`,
 *    a blank line, `  bar`), so there the blank line is read (as "") and so
 *    is what stands above it;
 *  - a line that closes everything above it (`CLOSES_ALL_ABOVE`; review of
 *    tabellenende-wie-markdown-nachzug, round 2: in a list without a blank
 *    line, every table read the whole list);
 *  - the note's first line.
 * Below a `---` on the note's first line that no fence closes, that line is
 * the last of them in any case (round 2: Markdown reads no quote and no list
 * item below it).
 */
export function linesAbove(state: EditorState, at: number): string[] {
  const out: string[] = [];
  let below = state.doc.lineAt(at).text;
  for (let n = state.doc.lineAt(at).number - 1; n >= 1 && out.length <= ABOVE_LIMIT; n--) {
    const text = state.doc.line(n).text;
    if (text.trim() === "") {
      out.push("");
      if (!/^[ \t]/.test(below)) break;
      continue;
    }
    out.push(text);
    below = text;
    if (n === 1) return out;
    if (CLOSES_ALL_ABOVE.test(text)) break;
  }
  // A `---` on the note's first line that no fence closes is a rule to the
  // editor, but to Markdown it reads no quote and no list item anywhere in
  // the note, also below a blank line: the lines are read below it.
  const first = state.doc.line(1);
  if (first.number < state.doc.lineAt(at).number && isFence(first.text, first.text.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0) && syntaxTree(state).topNode.firstChild?.name !== "FrontMatter") out.push(first.text);
  return out;
}

/**
 * The one reading of a table's source range [from, to] that the widget, both
 * table menus and every writer share: its model, read without what belongs
 * to its containers, and the text that writes a model back in its place.
 */
export function tableInRange(state: EditorState, from: number, to: number): { model: TableModel | null; write: (next: TableModel) => string | null } {
  // A tree that does not reach the table's end (a first parse cut short
  // under load) has not read its containers yet: no table is read.
  if (syntaxTree(state).length < to) return { model: null, write: () => null };
  const outer = tableContainersAt(state, from);
  const src = state.sliceDoc(from, to);
  const after = lineBelow(state, to);
  const before = linesAbove(state, from);
  return { model: parseMarkdownTable(src, outer, after, before), write: (next) => serializeTableInPlace(src, next, outer, after, before) };
}
