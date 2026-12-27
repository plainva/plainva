import { EditorView, type KeyBinding } from "@codemirror/view";
import { completionStatus } from "@codemirror/autocomplete";
import { EDITOR_LIST_ITEM, readMarkdownListItem } from "@plainva/core";

// Markdown list auto-continuation (#10): Enter continues the current list item,
// Tab / Shift-Tab indent it. All decision logic is pure and unit-tested below;
// the keymap is a thin wrapper that dispatches the computed edit.

export interface ListInfo {
  indent: string;
  /** The marker without trailing space: "-", "*", "+", or "1." / "1)". */
  marker: string;
  ordered: boolean;
  /** Parsed number for ordered lists. */
  num?: number;
  /** True for a task item ("- [ ] ..."). */
  task: boolean;
  /** Whether the task checkbox is checked. */
  checked: boolean;
  /** The text after the marker (and checkbox). */
  content: string;
}

/**
 * Parse a single line into list metadata, or null if it is not a list item.
 * The line is read by the shared list reader in the editor's grammar: any
 * whitespace separates, a number may be as long as it likes, and only a
 * bullet item carries a task box (plan Befunde 24.09., E6).
 */
export function parseListLine(text: string): ListInfo | null {
  const item = readMarkdownListItem(text, EDITOR_LIST_ITEM);
  if (!item) return null;
  const { indent, marker, text: content } = item;
  if (item.ordered) return { indent, marker, ordered: true, num: parseInt(marker, 10), task: false, checked: false, content };
  return { indent, marker, ordered: false, task: item.box !== null, checked: item.box === "x" || item.box === "X", content };
}

export interface ContinueResult {
  /** Empty item -> exit the list (clear the marker on the current line). */
  exit: boolean;
  /** Text to insert at the cursor to start the next item (when not exiting). */
  insert: string;
}

/** Decide what Enter should do on a list line. */
export function continueList(info: ListInfo): ContinueResult {
  if (info.content.trim() === "") return { exit: true, insert: "" };
  if (info.ordered) {
    const sep = info.marker.slice(-1); // "." or ")"
    return { exit: false, insert: `\n${info.indent}${(info.num ?? 1) + 1}${sep} ` };
  }
  const checkbox = info.task ? "[ ] " : "";
  return { exit: false, insert: `\n${info.indent}${info.marker} ${checkbox}` };
}

function handleEnter(view: EditorView): boolean {
  // Let the autocomplete popup own Enter when it is open.
  if (completionStatus(view.state) === "active") return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  let info = parseListLine(line.text);
  // A bullet line ending with two trailing spaces creates a CommonMark hard break;
  // pressing Enter on the continuation line should still continue the list.
  if (!info && line.number > 1 && line.text.trim() !== "") {
    const prev = view.state.doc.line(line.number - 1);
    if (/ {2,}$/.test(prev.text)) {
      info = parseListLine(prev.text);
      if (info && info.content.trim() === "") info = null;
    }
  }
  if (!info) return false;
  // Only continue when the caret is at/after the marker's content (not when
  // editing inside the indent before the marker).
  if (sel.head < line.from + info.indent.length) return false;
  const res = continueList(info);
  if (res.exit) {
    view.dispatch({ changes: { from: line.from, to: line.to, insert: "" }, selection: { anchor: line.from }, userEvent: "input" });
    return true;
  }
  view.dispatch({
    changes: { from: sel.head, insert: res.insert },
    selection: { anchor: sel.head + res.insert.length },
    userEvent: "input",
  });
  return true;
}

/** Exported so mobile beforeinput can run the same list Enter rule before keyboard trimming. */
export function runListEnter(view: EditorView): boolean {
  return handleEnter(view);
}

function handleTab(view: EditorView): boolean {
  if (completionStatus(view.state) === "active") return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (!parseListLine(line.text)) return false; // only inside list items
  view.dispatch({
    changes: { from: line.from, insert: "  " },
    selection: { anchor: sel.head + 2 },
    userEvent: "input.indent",
  });
  return true;
}

function handleShiftTab(view: EditorView): boolean {
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  if (!parseListLine(line.text)) return false;
  const lead = line.text.match(/^\s+/)?.[0] ?? "";
  if (!lead) return false;
  const remove = Math.min(2, lead.length);
  view.dispatch({
    changes: { from: line.from, to: line.from + remove, insert: "" },
    selection: { anchor: Math.max(line.from, sel.head - remove) },
    userEvent: "input.dedent",
  });
  return true;
}

function handleBackspace(view: EditorView): boolean {
  if (completionStatus(view.state) === "active") return false;
  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  const info = parseListLine(line.text);
  if (!info || info.indent.length === 0) return false;
  const col = sel.head - line.from;
  const prefixLen = line.text.length - info.content.length;
  // Only outdent when the caret sits at the end of the marker prefix (or right inside it),
  // not when deleting characters in the middle of the item's text.
  if (col < info.indent.length || col > prefixLen) return false;
  return handleShiftTab(view);
}

export const listKeymap: readonly KeyBinding[] = [
  { key: "Enter", run: handleEnter },
  { key: "Backspace", run: handleBackspace },
  { key: "Tab", run: handleTab },
  { key: "Shift-Tab", run: handleShiftTab },
];
