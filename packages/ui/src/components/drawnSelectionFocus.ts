import { ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { isEditorInteractive } from "./editorInteractive";

const MARK = "data-pv-drawn-focus";

/** The outermost widget element (CodeMirror sets `contenteditable="false"` on each) a node lies in. */
function widgetRoot(content: HTMLElement, node: EventTarget | null): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (let cur = node instanceof Node ? node : null; cur && cur !== content; cur = cur.parentNode) {
    if (cur instanceof HTMLElement && cur.getAttribute("contenteditable") === "false") found = cur;
  }
  return found && content.contains(found) ? found : null;
}

/**
 * A selection in drawn content survives in read mode (GitHub issue 118,
 * 26.11.). While the editor's content holds the focus, CodeMirror writes its
 * own selection back into the page on every update — a focus notice, a
 * measure, any transaction — and its own selection can never lie inside a
 * widget (a table cell, an embedded note, a formula). A word selected in a
 * cell was gone again with the next update; on Chrome for Android CodeMirror
 * even cycles the focus for it.
 *
 * In read mode a press in a widget therefore gives the focus to the widget
 * itself. CodeMirror then neither reads nor rewrites that selection, and the
 * platform's selection stays as the reader made it. While editing nothing
 * changes: the marks are removed, and a press focuses the editor as before.
 */
export const drawnSelectionFocus = ViewPlugin.fromClass(class {
  private readonly onPointerDown: (event: PointerEvent) => void;

  constructor(private readonly view: EditorView) {
    this.onPointerDown = (event) => {
      if (isEditorInteractive(this.view.state)) return;
      const widget = widgetRoot(this.view.contentDOM, event.target);
      if (!widget) return;
      if (!widget.hasAttribute(MARK)) {
        widget.setAttribute(MARK, "");
        widget.tabIndex = -1;
      }
      // Focused here, without the scroll a focus by the press itself may bring.
      if (document.activeElement !== widget) widget.focus({ preventScroll: true });
    };
    view.contentDOM.addEventListener("pointerdown", this.onPointerDown, true);
  }

  update(update: ViewUpdate) {
    if (isEditorInteractive(update.state) && !isEditorInteractive(update.startState)) this.release();
  }

  private release() {
    for (const widget of this.view.contentDOM.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
      widget.removeAttribute(MARK);
      widget.removeAttribute("tabindex");
    }
  }

  destroy() {
    this.view.contentDOM.removeEventListener("pointerdown", this.onPointerDown, true);
  }
});
