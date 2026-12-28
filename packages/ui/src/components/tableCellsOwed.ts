import type { EditorView } from "@codemirror/view";

/**
 * What is still owed to a note, per editor: each open table cell field, by its
 * leaving (it writes as when the person clicks elsewhere), and each carrying
 * over not yet ended, by its settling (it writes now, or holds what was typed;
 * `carryOver` in LivePreviewPlugin.ts). `leaveTableCells` runs them before the
 * note is left, read anew or shown otherwise, so nothing typed in a cell stays
 * behind unwritten (strand zelle-offen-beim-zerstoeren, review of 28.12., F1
 * and F3).
 *
 * A module of its own, with nothing but these lists: both shells call it when
 * the window or the app goes, from code that loads at start, and the editor
 * loads later (the bundle gate, `B1`).
 */
const openFieldsOf = new WeakMap<EditorView, Set<() => void>>();
const pendingCarriesOf = new WeakMap<EditorView, Set<() => void>>();
/** The editors that may owe something (`leaveAllTableCells`); one taken down leaves at its next look. */
const viewsOwing = new Set<EditorView>();

function owedOf(map: WeakMap<EditorView, Set<() => void>>, view: EditorView): Set<() => void> {
  viewsOwing.add(view);
  let set = map.get(view);
  if (!set) map.set(view, (set = new Set()));
  return set;
}

/** An open cell field of `view` and its leaving; it takes itself off again when it is done. */
export const openCellFieldsOf = (view: EditorView) => owedOf(openFieldsOf, view);
/** A carrying over of `view` not yet ended and its settling; it takes itself off again when it ends. */
export const pendingCellCarriesOf = (view: EditorView) => owedOf(pendingCarriesOf, view);

/**
 * Writes what the open cell fields and the carryings over of `view` still
 * hold, before the editor leaves its note, changes its mode or stops being
 * editable: a field writes as when it is left, a carrying over writes now with
 * the tree parsed as far as it takes, or holds what was typed in the notice.
 * Afterwards nothing of a table cell waits. Hosts call it before they read the
 * text they save; a take-down without it never loses what was typed silently,
 * it holds it in the notice.
 */
export function leaveTableCells(view: EditorView): void {
  for (const leave of [...(openFieldsOf.get(view) ?? [])]) leave();
  for (const settle of [...(pendingCarriesOf.get(view) ?? [])]) settle();
}

/**
 * `leaveTableCells` for every editor of this page that may owe something: the
 * window or the app goes, or the phone's app goes to the background (where it
 * may be ended without a word). An editor already taken down only leaves the
 * list; what it owed was held when it went.
 */
export function leaveAllTableCells(): void {
  for (const view of [...viewsOwing]) {
    if (!view.dom.isConnected) { viewsOwing.delete(view); continue; }
    leaveTableCells(view);
    if (!openFieldsOf.get(view)?.size && !pendingCarriesOf.get(view)?.size) viewsOwing.delete(view);
  }
}
