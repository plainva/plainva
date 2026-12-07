import { runScopeHandlers, ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { isEditorInteractive } from "./editorInteractive";

const MARK = "data-pv-drawn-focus";

/** The outermost widget element (CodeMirror sets `contenteditable="false"` on each) a node lies in. */
export function widgetRoot(content: HTMLElement, node: EventTarget | null): HTMLElement | null {
  let found: HTMLElement | null = null;
  for (let cur = node instanceof Node ? node : null; cur && cur !== content; cur = cur.parentNode) {
    if (cur instanceof HTMLElement && cur.getAttribute("contenteditable") === "false") found = cur;
  }
  return found && content.contains(found) ? found : null;
}

/** A key the platform answers for the selection itself: copy it (Mod-C / Mod-Insert). */
function isCopyKey(event: KeyboardEvent): boolean {
  const key = event.key.toLowerCase();
  return key === "c" || key === "insert";
}

/** Keys that only change what the next key means (review of the follow-up, 03.12., H1). */
const MODIFIER_KEYS = new Set(["Control", "Alt", "AltGraph", "Meta", "Shift", "CapsLock", "Fn", "FnLock", "OS", "Super", "Hyper", "Symbol", "SymbolLock", "NumLock", "ScrollLock"]);

/**
 * A selection in drawn content survives in the phone's reader (GitHub issue
 * 118, 26.11.). While the editor's content holds the focus, CodeMirror writes
 * its own selection back into the page on every update — a focus notice, a
 * measure, any transaction — and its own selection can never lie inside a
 * widget (a table cell, an embedded note, a formula). A word selected in a
 * cell was gone again with the next update; on Chrome for Android CodeMirror
 * even cycles the focus for it.
 *
 * In the reader a press in a widget therefore gives the focus to the widget
 * itself. CodeMirror then neither reads nor rewrites that selection, and the
 * platform's selection stays as the reader made it.
 *
 * Only the phone's reader (the touch profile, read mode) does this: a desktop
 * editor that is briefly not editable (read-only workspace, a freeze while a
 * file moves) keeps CodeMirror's focus, its keys and its search as before
 * (review of 02.12., F4/F5). And wherever a widget holds the focus, the
 * editor stays reachable:
 * - a key with a modifier (other than copy) goes to the editor's keymap, so
 *   Mod-A, Mod-F and the rest work from a hardware keyboard;
 * - when editing starts, the focus goes back to the content;
 * - when the focused widget is rebuilt (the note changed), the focus goes back
 *   to the content instead of falling to the page (F6).
 */
export const drawnSelectionFocus = ViewPlugin.fromClass(class {
  private readonly onPointerDown: (event: PointerEvent) => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;
  /** The widget this plugin gave the focus to, while it may still hold it. */
  private focused: HTMLElement | null = null;

  constructor(private readonly view: EditorView) {
    this.onPointerDown = (event) => {
      if (isEditorInteractive(this.view.state)) return;
      const widget = widgetRoot(this.view.contentDOM, event.target);
      if (!widget) return;
      if (!widget.hasAttribute(MARK)) {
        widget.setAttribute(MARK, "");
        widget.tabIndex = -1;
      }
      this.focused = widget;
      // Focused here, without the scroll a focus by the press itself may bring.
      if (document.activeElement !== widget) widget.focus({ preventScroll: true });
    };
    this.onKeyDown = (event) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey || event.altKey)) return;
      // Pressing Ctrl, Alt or Meta alone, or copying, leaves focus and
      // selection as they are: moving the focus lets CodeMirror write its own
      // selection over the drawn one (H1: Ctrl+C then copied nothing).
      if (MODIFIER_KEYS.has(event.key) || isCopyKey(event)) return;
      const widget = widgetRoot(this.view.contentDOM, event.target);
      if (!widget?.hasAttribute(MARK)) return;
      // CodeMirror drops key events that come from inside a widget. The focus
      // moves only when one of its commands takes the key; the content then
      // shows the command's result.
      if (!runScopeHandlers(this.view, event, "editor")) return;
      event.preventDefault();
      // WebKit puts the caret at the start of the content when it takes the
      // focus, and CodeMirror would read that back over what the command just
      // selected (review of 07.12., F4: Ctrl+A in a cell left nothing
      // selected). The command's selection is set again after the focus, and
      // once more in the next frame if the engine moved it meanwhile.
      const chosen = this.view.state.selection;
      this.restoreFocus();
      if (!this.view.state.selection.eq(chosen)) this.view.dispatch({ selection: chosen });
      requestAnimationFrame(() => {
        if (!this.view.state.selection.eq(chosen) && this.view.state.selection.main.empty && this.view.state.selection.main.head === 0) {
          this.view.dispatch({ selection: chosen });
        }
      });
    };
    view.contentDOM.addEventListener("pointerdown", this.onPointerDown, true);
    view.contentDOM.addEventListener("keydown", this.onKeyDown);
  }

  update(update: ViewUpdate) {
    if (isEditorInteractive(update.state) && !isEditorInteractive(update.startState)) {
      this.release();
      return;
    }
    if (!this.focused || !update.docChanged && !update.viewportChanged) return;
    // Plugins update before CodeMirror redraws; whether the widget was
    // rebuilt shows once this update has run.
    const widget = this.focused;
    queueMicrotask(() => {
      if (this.focused !== widget || widget.isConnected) return;
      const active = document.activeElement;
      if (active === null || active === document.body) this.restoreFocus();
      else this.focused = null;
    });
  }

  private restoreFocus() {
    this.focused = null;
    this.view.contentDOM.focus({ preventScroll: true });
  }

  private release() {
    const active = document.activeElement;
    const heldByWidget = !!active && this.view.contentDOM.contains(active) && !!(active as Element).closest?.(`[${MARK}]`);
    for (const widget of this.view.contentDOM.querySelectorAll<HTMLElement>(`[${MARK}]`)) {
      widget.removeAttribute(MARK);
      widget.removeAttribute("tabindex");
    }
    if (heldByWidget) this.restoreFocus();
    this.focused = null;
  }

  destroy() {
    this.view.contentDOM.removeEventListener("pointerdown", this.onPointerDown, true);
    this.view.contentDOM.removeEventListener("keydown", this.onKeyDown);
  }
});
