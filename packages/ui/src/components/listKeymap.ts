import { EditorView, type KeyBinding } from "@codemirror/view";
import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state";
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

function computeListEnterAt(state: EditorState, head: number): TransactionSpec | null {
  // Let the autocomplete popup own Enter when it is open.
  if (completionStatus(state) === "active") return null;
  const safeHead = Math.min(Math.max(head, 0), state.doc.length);
  const line = state.doc.lineAt(safeHead);
  let info = parseListLine(line.text);
  // A bullet line ending with two trailing spaces creates a CommonMark hard break;
  // pressing Enter on the continuation line should still continue the list.
  if (!info && line.number > 1 && line.text.trim() !== "") {
    const prev = state.doc.line(line.number - 1);
    if (prev.text.endsWith("  ")) {
      info = parseListLine(prev.text);
      if (info && info.content.trim() === "") info = null;
    }
  }
  if (!info) return null;
  // Only continue when the caret is at/after the marker's content (not when
  // editing inside the indent before the marker).
  if (safeHead < line.from + info.indent.length) return null;
  const res = continueList(info);
  if (res.exit) {
    return { changes: { from: line.from, to: line.to, insert: "" }, selection: { anchor: line.from }, userEvent: "input" };
  }
  return {
    changes: { from: safeHead, insert: res.insert },
    selection: { anchor: safeHead + res.insert.length },
    userEvent: "input",
  };
}

function computeListEnter(state: EditorState): TransactionSpec | null {
  const sel = state.selection.main;
  if (!sel.empty) return null;
  return computeListEnterAt(state, sel.head);
}

let lastListContinueAt = 0;

function handleEnter(view: EditorView): boolean {
  if (Date.now() - lastListContinueAt < 120) return true;
  const spec = computeListEnter(view.state);
  if (!spec) return false;
  if (typeof spec === "object" && "changes" in spec && spec.changes && !Array.isArray(spec.changes) && "insert" in spec.changes && String(spec.changes.insert ?? "").length > 0) {
    lastListContinueAt = Date.now();
  }
  view.dispatch(spec);
  return true;
}

/** Exported so mobile beforeinput can run the same list Enter rule before keyboard trimming. */
export function runListEnter(view: EditorView): boolean {
  return handleEnter(view);
}

/**
 * Fallback transaction filter for mobile soft keyboards (iOS WKWebView, Gboard,
 * IME composition) that bypass keydown/beforeinput and insert a bare newline
 * directly through MutationObserver — often without an `input` userEvent.
 */
export const mobileListEnterFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  // iOS WKWebView can fire a second Return event within ~50ms of the first:
  // without this guard the fresh empty "- " is immediately exited and deleted.
  if (Date.now() - lastListContinueAt < 120) {
    const newHead = tr.newSelection.main.head;
    const prevLine = tr.startState.doc.lineAt(Math.min(tr.startState.selection.main.head, tr.startState.doc.length));
    const prevInfo = parseListLine(prevLine.text);
    if (prevInfo && prevInfo.content.trim() === "" && tr.newDoc.lineAt(Math.min(newHead, tr.newDoc.length)).text === "") {
      return [];
    }
  }
  if (
    tr.annotation(Transaction.remote) === true ||
    tr.annotation(Transaction.addToHistory) === false ||
    tr.isUserEvent("input.paste") ||
    tr.isUserEvent("input.drop") ||
    tr.isUserEvent("undo") ||
    tr.isUserEvent("redo")
  ) {
    return tr;
  }
  let count = 0;
  let insertedNewlineAt = -1;
  let replaceFrom = -1;
  let replaceTo = -1;
  let prefixBeforeNewline = "";
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    count++;
    if (count === 1) {
      const text = inserted.toString();
      if (fromA === toA && (text === "\n" || text === "\r\n" || text === "\u2028")) {
        insertedNewlineAt = fromA;
      } else if (text.endsWith("\n") || text.endsWith("\r\n") || text.endsWith("\u2028")) {
        // iOS autocorrect can commit a word replacement and newline in one change (e.g. "hal" -> "hallo\n").
        const stripped = text.replace(/(?:\r\n|\n|\u2028)$/, "");
        if (!stripped.includes("\n") && !stripped.includes("\r")) {
          replaceFrom = fromA;
          replaceTo = toA;
          prefixBeforeNewline = stripped;
        }
      }
    }
  });
  if (count !== 1) return tr;
  if (insertedNewlineAt >= 0) {
    const spec = computeListEnterAt(tr.startState, insertedNewlineAt);
    return spec ?? tr;
  }
  if (replaceFrom >= 0) {
    // Apply the autocorrect prefix virtually against the current line to decide continuation.
    const line = tr.startState.doc.lineAt(replaceFrom);
    const updatedLineText =
      line.text.slice(0, Math.max(0, replaceFrom - line.from)) +
      prefixBeforeNewline +
      line.text.slice(Math.max(0, replaceTo - line.from));
    const info = parseListLine(updatedLineText);
    if (!info) return tr;
    const res = continueList(info);
    if (res.exit) {
      return { changes: { from: line.from, to: line.to, insert: "" }, selection: { anchor: line.from }, userEvent: "input" };
    }
    const combined = prefixBeforeNewline + res.insert;
    return {
      changes: { from: replaceFrom, to: replaceTo, insert: combined },
      selection: { anchor: replaceFrom + combined.length },
      userEvent: "input",
    };
  }
  // Fallback for iOS WKWebView / MutationObserver multi-chunk transactions where
  // iterChanges() does not produce a single bare "\n" change (e.g. trailing space
  // trim + newline). If exactly one line was added and the caret now sits on a
  // brand-new empty line right below a non-empty list item, insert the prefix.
  if (tr.newDoc.lines === tr.startState.doc.lines + 1 && tr.newSelection.main.empty) {
    const newHead = tr.newSelection.main.head;
    const newLine = tr.newDoc.lineAt(newHead);
    if (newLine.number > 1 && newLine.text === "" && newHead === newLine.from) {
      const prevLine = tr.newDoc.line(newLine.number - 1);
      const info = parseListLine(prevLine.text);
      if (info && info.content.trim() !== "") {
        const res = continueList(info);
        if (!res.exit) {
          const prefix = res.insert.replace(/^\n/, "");
          return [tr, { changes: { from: newLine.from, to: newLine.from, insert: prefix }, selection: { anchor: newLine.from + prefix.length }, userEvent: "input" }];
        }
      }
    }
  }
  return tr;
});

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
