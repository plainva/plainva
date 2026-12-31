import { completionStatus } from "@codemirror/autocomplete";
import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { Annotation, EditorSelection, EditorState, Prec, Transaction, type Extension, type SelectionRange, type TransactionSpec } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";

/**
 * The visible end of a folded line belongs to the line you see (review
 * 2026-12-31, F1; both shells, every fold: a heading's section, a list item,
 * a quote). A fold hides from the end of its first line to the end of its
 * last block, and its placeholder stands at the end of the visible line.
 * CodeMirror lets the caret rest at the fold's END, drawn behind the
 * placeholder: a click right of the line, End, a tap there on the phone. What
 * was typed there went to the end of the hidden text — behind a closing code
 * fence the fence no longer closed, and the rest of the note became code,
 * with the fold still shut.
 *
 * So no caret and no end of a selection rests at a fold's end: it moves to
 * the fold's start, the end of the line's own text. Typing, pasting, an input
 * method's composition, Backspace and Delete all start from there, as on any
 * other line, and the fold stays shut. Moving on to the right goes over the
 * fold to the next visible line; Enter there starts a new line behind the
 * hidden text, as it did before. An edit that joins the line under a fold onto
 * the hidden text (Backspace at its start) opens the fold, so nothing changes
 * out of sight; a drop on the fold's end lands at the line's own end.
 */

/** A selection change of our own that may rest on a fold's end: Enter's step behind the fold. */
const behindFold = Annotation.define<boolean>();

/** The fold whose end is `pos` and that does not hide `pos` itself, or null; folds that start at a position in `opened` are being opened. */
function foldEndingAt(state: EditorState, pos: number, opened?: ReadonlySet<number>): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  let hidden = false;
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (opened?.has(from)) return;
    if (from < pos && to > pos) hidden = true;
    else if (to === pos && from < pos && (!found || from < found.from)) found = { from, to };
  });
  return hidden ? null : found;
}

/** The fold that starts at `pos`, or null. */
function foldStartingAt(state: EditorState, pos: number): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (from === pos && to > pos) found = { from, to };
  });
  return found;
}

function offFoldEnds(state: EditorState, selection: EditorSelection, opened: ReadonlySet<number>): EditorSelection | null {
  let moved = false;
  const ranges = selection.ranges.map((range): SelectionRange => {
    const anchor = foldEndingAt(state, range.anchor, opened)?.from ?? range.anchor;
    const head = foldEndingAt(state, range.head, opened)?.from ?? range.head;
    if (anchor === range.anchor && head === range.head) return range;
    moved = true;
    return anchor === head ? EditorSelection.cursor(head, -1) : EditorSelection.range(anchor, head);
  });
  return moved ? EditorSelection.create(ranges, selection.mainIndex) : null;
}

/** A drop (or any other insertion that is no caret's) exactly at a fold's end, not starting a new line: where it lands instead. */
function insertionAtFoldEnd(tr: Transaction): { at: number; text: string; fold: { from: number; to: number } } | null {
  if (!tr.isUserEvent("input") || tr.isUserEvent("input.type") || tr.isUserEvent("input.paste") || tr.isUserEvent("input.complete")) return null;
  let only: { at: number; text: string } | null = null;
  let count = 0;
  tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
    count++;
    if (fromA === toA) only = { at: fromA, text: inserted.toString() };
  });
  if (count !== 1 || !only) return null;
  const { at, text } = only as { at: number; text: string };
  if (text === "" || text.startsWith("\n")) return null;
  const fold = foldEndingAt(tr.startState, at);
  return fold ? { at, text, fold } : null;
}

/**
 * Folds whose hidden text a deletion joins the line under them onto: the
 * line break right behind the fold's end goes. As they stand after the
 * deletion — they end before the deleted range, so they map unchanged.
 */
function foldsJoinedOnto(tr: Transaction): Array<{ from: number; to: number }> {
  if (!tr.docChanged || !tr.isUserEvent("delete")) return [];
  const joined: Array<{ from: number; to: number }> = [];
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (toA <= fromA) return;
    foldedRanges(tr.startState).between(fromA, Math.min(toA, tr.startState.doc.length), (from, to) => {
      if (to >= fromA && to < toA && from < fromA) joined.push({ from: tr.changes.mapPos(from, 1), to: tr.changes.mapPos(to, -1) });
    });
  });
  return joined;
}

const keepOffFoldEnds = EditorState.transactionFilter.of((tr): Transaction | readonly TransactionSpec[] => {
  const drop = insertionAtFoldEnd(tr);
  if (drop) {
    return [{
      changes: { from: drop.fold.from, insert: drop.text },
      selection: EditorSelection.cursor(drop.fold.from + drop.text.length, -1),
      userEvent: tr.annotation(Transaction.userEvent),
      scrollIntoView: tr.scrollIntoView,
    }];
  }
  // A search hit opens the fold it lies in (`revealSearchHits`, which runs after the filters): it stays where the search put it.
  if (tr.annotation(behindFold) || tr.isUserEvent("select.search")) return tr;
  const joined = foldsJoinedOnto(tr);
  if (!tr.selection && !tr.docChanged) return tr;
  const specs: TransactionSpec[] = [];
  if (joined.length > 0) specs.push({ effects: joined.map((fold) => unfoldEffect.of(fold)), sequential: true });
  // The folds after the transaction decide, without those it opens here.
  const selection = offFoldEnds(tr.state, tr.state.selection, new Set(joined.map((fold) => fold.from)));
  if (selection) specs.push({ selection, sequential: true });
  return specs.length > 0 ? [tr, ...specs] : tr;
});

/**
 * Right (and the word step, and both with Shift) from the end of a folded
 * line's text: over the fold to the start of the next visible line. Without
 * this the step would land on the fold's end and move back — the caret could
 * not leave the line.
 */
function stepOverFold(extend: boolean) {
  return (view: EditorView): boolean => {
    const { state } = view;
    const main = state.selection.main;
    if (!extend && !main.empty) return false;
    const fold = foldStartingAt(state, main.head);
    if (!fold) return false;
    const to = Math.min(state.doc.length, fold.to + 1);
    if (to === fold.to) return true; // the fold runs to the end of the note: nothing visible behind it
    view.dispatch({
      selection: extend ? EditorSelection.range(main.anchor, to) : EditorSelection.cursor(to),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  };
}

/**
 * Enter at the end of a folded line's text starts a new line behind the
 * hidden text, as it did before — the new line is visible, under the fold.
 * The step to the fold's end is one of ours; Markdown's own Enter (list
 * markers, quotes) then runs from there.
 */
function enterBehindFold(view: EditorView): boolean {
  const { state } = view;
  const main = state.selection.main;
  if (!main.empty || state.selection.ranges.length > 1 || completionStatus(state) === "active") return false;
  const fold = foldStartingAt(state, main.head);
  if (!fold) return false;
  view.dispatch({ selection: EditorSelection.cursor(fold.to, 1), annotations: behindFold.of(true) });
  return false;
}

/** Keeps carets off fold ends, and the keys that step over a fold. Part of `markdownFolding` (both shells). */
export const foldCaret: Extension = [
  keepOffFoldEnds,
  Prec.high(keymap.of([
    { key: "ArrowRight", run: stepOverFold(false), shift: stepOverFold(true) },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: stepOverFold(false), shift: stepOverFold(true) },
  ])),
  // Ahead of Markdown's own Enter, which would start the new line inside the fold.
  Prec.highest(keymap.of([{ key: "Enter", run: enterBehindFold }])),
];
