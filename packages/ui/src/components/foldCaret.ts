import { completionStatus } from "@codemirror/autocomplete";
import { foldedRanges, unfoldEffect } from "@codemirror/language";
import { Annotation, EditorSelection, EditorState, Prec, Transaction, type Extension, type SelectionRange, type StateEffect, type TransactionSpec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";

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
 * So no empty caret rests at a fold's end: after every transaction (a click,
 * End, a fold made under the caret; Undo and Redo right after theirs) it
 * moves to the fold's start, the
 * end of the line's own text, and typing, pasting and an input method start
 * from there. Nothing else is moved or rewritten (second review, H1, H2):
 * - a change goes where its command put it — a task's due day set from a
 *   query, a block id, a replacement, a drop, a change from outside —, and
 *   keeps its effects and annotations: this filter only ever appends;
 * - a selection that is not empty keeps both its ends; only Shift-End from
 *   the line's own text stops at the line's end, as End does.
 *
 * Moving on to the right goes over the fold to the next visible line; Enter
 * there starts a new line behind the hidden text, as it did before. An edit
 * of the user's own that changes hidden text opens the fold, so nothing
 * changes out of sight: Backspace or Delete joining the line under a fold
 * onto the hidden text; Enter behind a fold whose last line is an empty list
 * item or quote line starts a plain line instead of rewriting that one.
 * Nothing hidden is ever deleted from a caret (third review, H1): a deletion
 * from the end of a folded line's text that would reach into the fold —
 * Delete, Ctrl-K or Cmd-Delete on a Mac, which run to the fold's end, a cut
 * of the whole line — deletes nothing and opens the fold; the next press
 * acts on what is then in sight.
 */

/** A caret of our own that rests on a fold's end: Enter's step behind the fold. */
const behindFold = Annotation.define<boolean>();

type Fold = { from: number; to: number };

/** The outermost fold whose end is `pos` and that does not hide `pos` itself, or null; folds that start at a position in `opened` are being opened. */
function foldEndingAt(state: EditorState, pos: number, opened?: ReadonlySet<number>): Fold | null {
  let found: Fold | null = null;
  let hidden = false;
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (opened?.has(from)) return;
    if (from < pos && to > pos) hidden = true;
    else if (to === pos && from < pos && (!found || from < found.from)) found = { from, to };
  });
  return hidden ? null : found;
}

/** The fold that starts at `pos`, or null. */
function foldStartingAt(state: EditorState, pos: number): Fold | null {
  let found: Fold | null = null;
  foldedRanges(state).between(pos, pos, (from, to) => {
    if (from === pos && to > pos) found = { from, to };
  });
  return found;
}

/** The selection with every empty caret on a fold's end moved to the fold's start, or null if none is; a selection that is not empty stays as it is. */
function caretsOffFoldEnds(state: EditorState, selection: EditorSelection, opened: ReadonlySet<number>): EditorSelection | null {
  let moved = false;
  const ranges = selection.ranges.map((range): SelectionRange => {
    if (!range.empty) return range;
    const fold = foldEndingAt(state, range.head, opened);
    if (!fold) return range;
    moved = true;
    return EditorSelection.cursor(fold.from, -1);
  });
  return moved ? EditorSelection.create(ranges, selection.mainIndex) : null;
}

/** An edit the user makes at the caret: typing, Enter, an input method, a paste, a completion, Backspace, Delete. Never a command's change at a place it computed. */
const OWN_EDITS: ReadonlySet<string> = new Set(["input", "input.type", "input.type.compose", "input.paste", "input.complete", "delete.backward", "delete.forward", "delete.selection"]);

/**
 * Folds whose hidden text an edit of the user's own changes: one that joins
 * the line under a fold onto its hidden text (the line break right behind the
 * fold's end goes), and one that writes inside the fold — what is typed over
 * a selection reaching into it, or Enter after its step behind the fold.
 * Only a change at a selection of the user's counts. As they stand after the
 * edit.
 */
function foldsChangedOutOfSight(tr: Transaction): Fold[] {
  const event = tr.annotation(Transaction.userEvent);
  if (!tr.docChanged || event === undefined || !OWN_EDITS.has(event)) return [];
  const changed: Fold[] = [];
  const ranges = tr.startState.selection.ranges;
  tr.changes.iterChangedRanges((fromA, toA) => {
    // Only where the user stands: a change elsewhere is a command's, even one that calls itself plain "input".
    if (!ranges.some((range) => fromA <= range.to && toA >= range.from)) return;
    foldedRanges(tr.startState).between(fromA, Math.min(toA, tr.startState.doc.length), (from, to) => {
      const joins = toA > fromA && to >= fromA && to < toA && from < fromA;
      const writesInside = fromA < to && toA > from;
      if ((joins || writesInside) && !changed.some((fold) => fold.from === from)) changed.push({ from, to });
    });
  });
  return changed.map((fold) => ({ from: tr.changes.mapPos(fold.from, 1), to: tr.changes.mapPos(fold.to, -1) }));
}

/** A key's deletion at the caret: Backspace, Delete and their word and line forms, Mod-Shift-K, a cut without a selection. Never a command's at a place it computed (a block's "delete", a marker's cleanup). */
const DELETIONS_AT_CARET: ReadonlySet<string> = new Set(["delete.backward", "delete.forward", "delete.line", "delete.cut"]);

/**
 * Folds a deletion from empty carets would take hidden text from (third
 * review, H1): the caret stands at the end of the folded line's text, and
 * from there the line runs on to the fold's end — Ctrl-K and Cmd-Delete on a
 * Mac delete to that end, the whole hidden section, with nothing of it in
 * sight and nothing left to show. Any character of a shut fold's range
 * counts, the line break at its start too. As they stand before the edit.
 */
function foldsADeletionEmpties(tr: Transaction): Fold[] {
  const event = tr.annotation(Transaction.userEvent);
  if (!tr.docChanged || event === undefined || !DELETIONS_AT_CARET.has(event)) return [];
  const carets = tr.startState.selection.ranges.filter((range) => range.empty);
  const hit: Fold[] = [];
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (toA <= fromA || !carets.some((caret) => fromA <= caret.head && caret.head <= toA)) return;
    foldedRanges(tr.startState).between(fromA, toA, (from, to) => {
      if (fromA < to && toA > from && !hit.some((fold) => fold.from === from)) hit.push({ from, to });
    });
  });
  return hit;
}

const keepOffFoldEnds = EditorState.transactionFilter.of((tr): Transaction | readonly TransactionSpec[] => {
  if (tr.annotation(behindFold)) return tr;
  if (!tr.selection && !tr.docChanged && foldedRanges(tr.startState) === foldedRanges(tr.state)) return tr;
  // Such a deletion deletes nothing: the fold opens instead, and the caret stays. The next press acts on what is in sight.
  const emptied = foldsADeletionEmpties(tr);
  if (emptied.length > 0) {
    return [{
      effects: [...tr.effects, ...emptied.map((fold): StateEffect<unknown> => unfoldEffect.of(fold))],
      annotations: Transaction.userEvent.of(tr.annotation(Transaction.userEvent)!),
      scrollIntoView: tr.scrollIntoView,
    }];
  }
  const opening = foldsChangedOutOfSight(tr);
  const specs: TransactionSpec[] = [];
  if (opening.length > 0) specs.push({ effects: opening.map((fold): StateEffect<unknown> => unfoldEffect.of(fold)), sequential: true });
  // The folds after the transaction decide, without those it opens here.
  const selection = caretsOffFoldEnds(tr.state, tr.state.selection, new Set(opening.map((fold) => fold.from)));
  if (selection) specs.push({ selection, sequential: true });
  return specs.length > 0 ? [tr, ...specs] : tr;
});

/**
 * Undo and Redo bypass every transaction filter (CodeMirror's history
 * dispatches them with `filter: false`), so the caret they restore may stand
 * on a fold's end — what was typed next went to the hidden last line (third
 * review, N1). Right after such a step the caret moves to the fold's start,
 * as after any other transaction: one selection of its own, kept out of the
 * history (no undo step, Redo stays), and it cannot trigger itself. Last of
 * the update listeners, so every other one has seen the step first.
 */
const keepOffFoldEndsAfterHistory = Prec.lowest(EditorView.updateListener.of((update) => {
  if (!update.transactions.some((tr) => tr.isUserEvent("undo") || tr.isUserEvent("redo"))) return;
  const selection = caretsOffFoldEnds(update.state, update.state.selection, new Set());
  if (!selection || update.view.state !== update.state) return;
  update.view.dispatch({ selection, annotations: Transaction.addToHistory.of(false) });
}));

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
 * Shift-End on a folded line selects to the end of the line's own text, as
 * End puts the caret there: the line's end would otherwise be the fold's end,
 * and the selection would take the hidden text with it. A selection reaching
 * into the fold or beyond it is left to CodeMirror's key.
 */
function selectToFoldedLineEnd(view: EditorView): boolean {
  const { state } = view;
  const main = state.selection.main;
  const fold = foldEndingAt(state, view.moveToLineBoundary(main, true).head);
  if (!fold || main.head > fold.from) return false;
  view.dispatch({ selection: EditorSelection.range(main.anchor, fold.from), scrollIntoView: true, userEvent: "select" });
  return true;
}

/** A line of markup only — an empty list item, task or quote line, or only spaces: Markdown's Enter there rewrites the line itself (ends the list, trims it). */
const MARKUP_ONLY_LINE = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])(?:[ \t]+\[[ xX]\])?[ \t]*)?$/;

/**
 * Enter at the end of a folded line's text starts a new line behind the
 * hidden text, as it did before — the new line is visible, under the fold.
 * The step to the fold's end is one of ours; Markdown's own Enter (list
 * markers, quotes) then runs from there. Where the last hidden line is
 * markup only, Markdown's Enter would change that hidden line (end the list,
 * trim the quote): there the new line is a plain one, and nothing hidden
 * changes (second review, F2).
 */
function enterBehindFold(view: EditorView): boolean {
  const { state } = view;
  const main = state.selection.main;
  if (!main.empty || state.selection.ranges.length > 1 || completionStatus(state) === "active") return false;
  const fold = foldStartingAt(state, main.head);
  if (!fold) return false;
  if (MARKUP_ONLY_LINE.test(state.doc.lineAt(fold.to).text)) {
    view.dispatch({ changes: { from: fold.to, insert: "\n" }, selection: EditorSelection.cursor(fold.to + 1), annotations: behindFold.of(true), scrollIntoView: true, userEvent: "input" });
    return true;
  }
  view.dispatch({ selection: EditorSelection.cursor(fold.to, 1), annotations: behindFold.of(true) });
  return false;
}

/** Keeps carets off fold ends, and the keys that step over a fold. Part of `markdownFolding` (both shells). */
export const foldCaret: Extension = [
  keepOffFoldEnds,
  keepOffFoldEndsAfterHistory,
  Prec.high(keymap.of([
    { key: "ArrowRight", run: stepOverFold(false), shift: stepOverFold(true) },
    { key: "Mod-ArrowRight", mac: "Alt-ArrowRight", run: stepOverFold(false), shift: stepOverFold(true) },
    { key: "Shift-End", run: selectToFoldedLineEnd },
    { mac: "Cmd-Shift-ArrowRight", run: selectToFoldedLineEnd },
  ])),
  // Ahead of Markdown's own Enter, which would start the new line inside the fold.
  Prec.highest(keymap.of([{ key: "Enter", run: enterBehindFold }])),
];
