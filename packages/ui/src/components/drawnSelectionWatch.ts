import { ViewPlugin } from "@codemirror/view";
import { isEditorInteractive } from "./editorInteractive";
import { watchDrawnSelection, type DrawnSelection } from "../lib/drawnSelection";

/**
 * Reports the reader's selection in drawn content (GitHub issue 118) on every
 * selection change and on every update of the view. A widget rebuilt under
 * the selection (the note changed) takes the selection away without a
 * `selectionchange` in some engines; the update is what still notices it
 * (review of 02.12., F1). While editing there is none.
 *
 * And a selection the page takes away entirely (`removeAllRanges`, as a
 * script or another surface does it) ends CodeMirror's own selection as
 * well: CodeMirror ignores a selection with no range at all, so its range
 * stayed and with it the reader's bar, and the pencil stayed aside (review of
 * 07.12., F3).
 *
 * The page's taking is seen at its `selectionchange`, not at the frame after
 * it: CodeMirror, holding the focus, may write its own range back into the
 * page before that frame (in WebKit 1-2 ms after the event, measured
 * 30.12.), and the frame then found a range again and kept the reader's bar
 * (auswahl-genommen-wettlauf). So the event marks it, and the next `settle`
 * acts on the mark even when a range is back. Only an event with no range at
 * all and the focus in the editor marks; never during a composition, never
 * while a pointer is down (the platform's own selecting), and the mark is
 * spent by the next `settle`, whatever it finds. Measured with no script
 * taking the selection, no such event came in either engine (typing,
 * selecting by mouse, keys, double and triple click, across a table, a code
 * block and an embed, dispatch, find and replace, undo, a sheet and back,
 * composition, a long press and dragging by touch). Nothing is written: the
 * mark only collapses CodeMirror's selection to its head, as before.
 *
 * Part of the session, not of a shell, so the rule holds for every reader and
 * its test can reach it (review of the follow-up, 03.12., point 2).
 */
export function drawnSelectionWatch(onChange: (selection: DrawnSelection | null) => void) {
  return ViewPlugin.define((view) => {
    const doc = view.dom.ownerDocument;
    const watcher = watchDrawnSelection(() => (isEditorInteractive(view.state) ? null : view.contentDOM), onChange, doc);
    let frame = 0;
    let taken = false;
    // The pointers down in the content now (the platform's selecting starts in
    // the text; a press elsewhere takes the focus from the editor anyway). An
    // up that lands outside the content keeps the mark off: the old way.
    const pointersDown = new Set<number>();
    const gone = () => {
      const selection = doc.getSelection();
      return !!selection && selection.rangeCount === 0 && doc.activeElement === view.contentDOM;
    };
    const settle = () => {
      frame = 0;
      const marked = taken;
      taken = false;
      if (isEditorInteractive(view.state) || view.state.selection.main.empty) return;
      if (gone() || marked) {
        view.dispatch({ selection: { anchor: view.state.selection.main.head } });
      }
    };
    const onSelectionChange = () => {
      if (gone() && !view.composing && !view.compositionStarted && pointersDown.size === 0) taken = true;
      if (!frame) frame = requestAnimationFrame(settle);
    };
    const onPointerDown = (e: PointerEvent) => { pointersDown.add(e.pointerId); };
    const onPointerUp = (e: PointerEvent) => { pointersDown.delete(e.pointerId); };
    doc.addEventListener("selectionchange", onSelectionChange);
    view.contentDOM.addEventListener("pointerdown", onPointerDown, true);
    view.contentDOM.addEventListener("pointerup", onPointerUp, true);
    view.contentDOM.addEventListener("pointercancel", onPointerUp, true);
    watcher.refresh();
    return {
      update: () => watcher.refresh(),
      destroy: () => {
        watcher.stop();
        doc.removeEventListener("selectionchange", onSelectionChange);
        view.contentDOM.removeEventListener("pointerdown", onPointerDown, true);
        view.contentDOM.removeEventListener("pointerup", onPointerUp, true);
        view.contentDOM.removeEventListener("pointercancel", onPointerUp, true);
        if (frame) cancelAnimationFrame(frame);
      },
    };
  });
}
