import type { EditorState } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { parseMarkdownTable, serializeTableInPlace, type TableContainer, type TableModel } from "./tableModel";

const QUOTE_MARK = /^ {0,3}>[ \t]?/;
const LIST_ITEM_START = /^((?:[-*+]|\d{1,9}[.)]))([ \t]*)/;

function columns(ws: string): number {
  let col = 0;
  for (const c of ws) col = c === "\t" ? col + 4 - (col % 4) : col + 1;
  return col;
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
  let node = syntaxTree(state).resolveInner(Math.min(line.to, line.from + line.text.search(/\S|$/)), 1);
  while (node.name !== "Table" && node.parent) node = node.parent;
  if (node.name !== "Table") return [];
  const ancestors: { name: string; from: number }[] = [];
  for (let p = node.parent; p; p = p.parent) {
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
    for (let q = before.match(QUOTE_MARK); q; q = before.match(QUOTE_MARK)) before = before.slice(q[0].length);
    const mark = at.text.slice(a.from - at.from).match(LIST_ITEM_START);
    if (!mark) continue;
    const spaces = columns(mark[2]);
    const content = columns(before) + mark[1].length + (spaces >= 1 && spaces <= 4 ? spaces : 1);
    out.push({ kind: "indent", columns: Math.max(0, content - held) });
    held = content;
  }
  return out;
}

/**
 * The one reading of a table's source range [from, to] that the widget, both
 * table menus and every writer share: its model, read without what belongs
 * to its containers, and the text that writes a model back in its place.
 */
export function tableInRange(state: EditorState, from: number, to: number): { model: TableModel | null; write: (next: TableModel) => string } {
  const outer = tableContainersAt(state, from);
  const src = state.sliceDoc(from, to);
  return { model: parseMarkdownTable(src, outer), write: (next) => serializeTableInPlace(src, next, outer) };
}
