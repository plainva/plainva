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
 * Part of the session, not of a shell, so the rule holds for every reader and
 * its test can reach it (review of the follow-up, 03.12., point 2).
 */
export function drawnSelectionWatch(onChange: (selection: DrawnSelection | null) => void) {
  return ViewPlugin.define((view) => {
    const watcher = watchDrawnSelection(() => (isEditorInteractive(view.state) ? null : view.contentDOM), onChange, view.dom.ownerDocument);
    watcher.refresh();
    return {
      update: () => watcher.refresh(),
      destroy: () => watcher.stop(),
    };
  });
}
