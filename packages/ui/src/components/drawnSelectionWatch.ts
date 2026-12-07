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
 * Part of the session, not of a shell, so the rule holds for every reader and
 * its test can reach it (review of the follow-up, 03.12., point 2).
 */
export function drawnSelectionWatch(onChange: (selection: DrawnSelection | null) => void) {
  return ViewPlugin.define((view) => {
    const doc = view.dom.ownerDocument;
    const watcher = watchDrawnSelection(() => (isEditorInteractive(view.state) ? null : view.contentDOM), onChange, doc);
    let frame = 0;
    const settle = () => {
      frame = 0;
      if (isEditorInteractive(view.state) || view.state.selection.main.empty) return;
      const selection = doc.getSelection();
      if (selection && selection.rangeCount === 0 && doc.activeElement === view.contentDOM) {
        view.dispatch({ selection: { anchor: view.state.selection.main.head } });
      }
    };
    const onSelectionChange = () => { if (!frame) frame = requestAnimationFrame(settle); };
    doc.addEventListener("selectionchange", onSelectionChange);
    watcher.refresh();
    return {
      update: () => watcher.refresh(),
      destroy: () => {
        watcher.stop();
        doc.removeEventListener("selectionchange", onSelectionChange);
        if (frame) cancelAnimationFrame(frame);
      },
    };
  });
}
