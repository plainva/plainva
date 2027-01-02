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
 * Nothing hidden is deleted or moved from a caret (third review, H1; its
 * follow-up, F1 and F2): an edit of the user's own from an empty caret that
 * would take hidden text away or move it — Delete, Ctrl-K or Cmd-Delete on a
 * Mac, which run to the fold's end, a cut of the whole line, Ctrl-T on a Mac
 * and Alt-Up or Alt-Down, which move text over the fold's edge, a native
 * deletion the browser makes at a caret behind the placeholder — changes
 * nothing and opens the fold; the next press acts on what is then in sight.
 * A selection is edited as selected, an input method's composition is never
 * held back (it would break off), and a change from outside or at a place a
 * command computed is not the user's edit at the caret.
 *
 * Folds may meet on one line: a list item folded with a folded child item
 * ends where the child's fold starts. Such a chain is one fold for the caret
 * and the keys: the caret goes to the start of the chain, Right and Enter go
 * behind its end (review of the follow-up, 2027-01-01).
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

/** The end of the chain of folds that starts with `fold`: folds that meet on one line, each starting where the one before ends. */
function chainEnd(state: EditorState, fold: Fold): number {
  let end = fold.to;
  for (let next = foldStartingAt(state, end); next; next = foldStartingAt(state, end)) end = next.to;
  return end;
}

/** The selection with every empty caret on a fold's end moved to the fold's start, or null if none is; a selection that is not empty stays as it is. */
function caretsOffFoldEnds(state: EditorState, selection: EditorSelection, opened: ReadonlySet<number>): EditorSelection | null {
  let moved = false;
  const ranges = selection.ranges.map((range): SelectionRange => {
    if (!range.empty) return range;
    let fold = foldEndingAt(state, range.head, opened);
    if (!fold) return range;
    // A fold that ends where the one before it on the line starts: on to the start of the chain.
    for (let before = foldEndingAt(state, fold.from, opened); before; before = foldEndingAt(state, fold.from, opened)) fold = before;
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

/**
 * The user's own edits at the caret that may take text away or move it: a
 * key's deletion (Backspace, Delete and their word and line forms,
 * Mod-Shift-K, a cut without a selection), typing and what the browser makes
 * of a key at the caret (a native deletion arrives as "input.type"), a paste,
 * a completion, Enter's own changes, and moving a character or a line. Never
 * a composition, which would break off, and never a command's change at a
 * place it computed (a block's "delete", a block turned into another kind,
 * a replacement, a task's due day).
 */
const HELD_AT_CARET: ReadonlySet<string> = new Set([
  "delete.backward", "delete.forward", "delete.line", "delete.cut",
  "input", "input.type", "input.paste", "input.complete",
  "move.line", "move.character",
]);

/** Moving a line or a character: the command always acts at the caret, and its changes lie beside it (Alt-Down takes the next line away and sets it in above). */
const MOVES: ReadonlySet<string> = new Set(["move.line", "move.character"]);

/**
 * Folds an edit of the user's own from an empty caret would take hidden text
 * from or move it in or out of (third review, H1; follow-up F1, F2): the
 * caret stands at the end of the folded line's text, and from there the line
 * runs on to the fold's end — Ctrl-K and Cmd-Delete on a Mac delete to that
 * end, Ctrl-T swaps the last character with the line break the fold starts
 * with, Alt-Down moves the line behind the first hidden one, and a native
 * deletion behind the placeholder takes the whole fold. Any character of a
 * shut fold's range counts, the line break at its start too. A change counts
 * where it takes something away and an empty caret stood in it before the
 * edit, or stands in it after the edit where no selection was edited (the
 * browser's own deletion brings its caret along; a selection is edited as
 * selected, and deleting it leaves a caret there too). A move
 * counts wherever it changes a shut fold: it never means to. A move also
 * counts where it takes or sets a line break at a shut fold's edge: at the
 * fold's end it sets text onto the last hidden line (Ctrl-T at the start of
 * the line under the fold), at its start it takes the folded line away from
 * its hidden lines (Alt-Up on the folded line, Alt-Down on the line above
 * it); a character swapped within the folded line's own text, or a
 * selection that holds the whole fold, moves nothing over the edge (review of the follow-up, 2027-01-02). As they stand before
 * the edit.
 */
function foldsAnEditTakesFrom(tr: Transaction): Fold[] {
  const event = tr.annotation(Transaction.userEvent);
  if (!tr.docChanged || event === undefined || !HELD_AT_CARET.has(event)) return [];
  const start = tr.startState.selection.ranges;
  const before = start.filter((range) => range.empty);
  const after = tr.selection ? tr.selection.ranges.filter((range) => range.empty) : [];
  const hit: Fold[] = [];
  const moves = MOVES.has(event);
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    if (moves) {
      const lineBreak = inserted.lines > 1 || tr.startState.doc.sliceString(fromA, toA).includes("\n");
      // what it sets in counts too: a line moved into the hidden text at a second caret there
      foldedRanges(tr.startState).between(fromA, toA, (from, to) => {
        const touches = toA > fromA ? fromA < to && toA > from : from < fromA && fromA < to;
        // a selection that holds the whole fold moves it as selected: its hidden lines go along with the folded line
        const moved = start.some((range) => !range.empty && range.from <= from && range.to >= to);
        const atEdge = lineBreak && !moved && (fromA === to || toA === from);
        if ((touches || atEdge) && !hit.some((fold) => fold.from === from)) hit.push({ from, to });
      });
      return;
    }
    if (toA <= fromA) return;
    const fromACaret = before.some((caret) => fromA <= caret.head && caret.head <= toA);
    // A caret the edit brings along counts only where no selection was edited: deleting a selection leaves one there too.
    const broughtAlong = !start.some((range) => !range.empty && fromA < range.to && toA > range.from) && after.some((caret) => fromB <= caret.head && caret.head <= toB);
    if (!fromACaret && !broughtAlong) return;
    foldedRanges(tr.startState).between(fromA, toA, (from, to) => {
      if (fromA < to && toA > from && !hit.some((fold) => fold.from === from)) hit.push({ from, to });
    });
  });
  return hit;
}

const keepOffFoldEnds = EditorState.transactionFilter.of((tr): Transaction | readonly TransactionSpec[] => {
  if (tr.annotation(behindFold)) return tr;
  if (!tr.selection && !tr.docChanged && foldedRanges(tr.startState) === foldedRanges(tr.state)) return tr;
  // Such an edit changes nothing: the fold opens instead, and the caret stays. The next press acts on what is in sight.
  const held = foldsAnEditTakesFrom(tr);
  if (held.length > 0) {
    return [{
      effects: [...tr.effects, ...held.map((fold): StateEffect<unknown> => unfoldEffect.of(fold))],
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
    const end = chainEnd(state, fold);
    const to = Math.min(state.doc.length, end + 1);
    if (to === end) return true; // the fold runs to the end of the note: nothing visible behind it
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
  let fold = foldEndingAt(state, view.moveToLineBoundary(main, true).head);
  for (let before = fold && foldEndingAt(state, fold.from); fold && before; before = foldEndingAt(state, fold.from)) fold = before;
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
  const end = chainEnd(state, fold);
  if (MARKUP_ONLY_LINE.test(state.doc.lineAt(end).text)) {
    view.dispatch({ changes: { from: end, insert: "\n" }, selection: EditorSelection.cursor(end + 1), annotations: behindFold.of(true), scrollIntoView: true, userEvent: "input" });
    return true;
  }
  view.dispatch({ selection: EditorSelection.cursor(end, 1), annotations: behindFold.of(true) });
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
