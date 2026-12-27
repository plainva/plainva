/**
 * Editable-field helpers for the app's own right-click menu (webview hardening).
 * When the native WebView menu is suppressed, the Cut/Copy/Paste items in
 * components/ContextMenuHost operate through these helpers.
 *
 *  - `<input>`/`<textarea>`: mutate the value through the native value setter and
 *    dispatch an `input` event, so React-controlled fields update their state.
 *  - contenteditable: execCommand delete, which fires the beforeinput/input events
 *    CodeMirror already handles; paste into a CodeMirror editor's own text goes
 *    through the editor (`insertIntoEditable`), any other field through execCommand.
 */

// The editor's own "Select all" and paste load with the first editor a menu stands over (performance plan L5).
let codeMirror: typeof import("./codeMirrorSelectAll") | null = null;
const loadCodeMirror = () => loadPart(() => import("./codeMirrorSelectAll")).then((module) => (codeMirror = module));
import type { ClipboardText } from "../components/editorClipboard";
import { markdownToPlainText } from "./markdownToPlainText";
import { loadPart } from "./partLoad";
import { announceWrittenValue, cutToRoom } from "./fieldPaste";

/**
 * Loads the menu's way into an editor (`codeMirrorSelectAll`) once an editor stands (review 4 of issue #209), so a
 * pick from the menu runs inside its click and waits for nothing: a copy that waited for this part could find its
 * editor gone, or lose the person's action a web view asks for. What is written never depends on it being there:
 * a copy without it waits, and refuses an editor that left the page meanwhile (`copyInCodeMirror`).
 */
export function preloadEditorMenu(): Promise<void> {
  return codeMirror ? Promise.resolve() : loadCodeMirror().then(() => undefined, () => undefined);
}

/**
 * Whether the menu's way into an editor is there at this moment, so its copy runs inside the click (review 4 of issue
 * #209, F-G). Where it is not (just after an editor opened, or its load failed), the menu writes the text it shows at
 * once, as before #209: a web view that asks for the person's action (WebKit) refuses a copy that waited for the part,
 * and a copy without the Markdown is better than none. The load itself starts when the menu opens over an editor
 * (`findEditable`), and again with every such menu while it is not there.
 */
export function editorMenuReady(): boolean {
  return codeMirror !== null;
}

export type EditableKind = "input" | "textarea" | "contenteditable";

export interface EditableTarget {
  kind: EditableKind;
  el: HTMLElement;
  /** Selection at capture time (input/textarea only; null for contenteditable). */
  selStart: number | null;
  selEnd: number | null;
}

// Text-like input types that support selection + paste. Deliberately excludes
// checkbox/radio/button/range/number/color etc.
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "email", "tel", "password", ""]);

export function isTextInput(el: HTMLInputElement): boolean {
  return TEXT_INPUT_TYPES.has((el.type || "text").toLowerCase());
}

/** Resolve the editable field under a right-click target, or null. */
export function findEditable(target: EventTarget | null): EditableTarget | null {
  const el: HTMLElement | null =
    target instanceof HTMLElement ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return null;

  if (el instanceof HTMLInputElement && isTextInput(el) && !el.readOnly && !el.disabled) {
    return { kind: "input", el, selStart: el.selectionStart, selEnd: el.selectionEnd };
  }
  if (el instanceof HTMLTextAreaElement && !el.readOnly && !el.disabled) {
    return { kind: "textarea", el, selStart: el.selectionStart, selEnd: el.selectionEnd };
  }
  // Nearest contenteditable host (covers the CodeMirror editor). A read-only
  // editor carries contenteditable="false", which this selector excludes.
  const ceHost = el.closest<HTMLElement>('[contenteditable=""], [contenteditable="true"]');
  if (ceHost) {
    // An editor under the menu: its own "Select all" is loaded now, so it is there when the item is chosen.
    if (!codeMirror && ceHost.closest(".cm-editor")) void loadCodeMirror().catch(() => undefined);
    return { kind: "contenteditable", el: ceHost, selStart: null, selEnd: null };
  }
  return null;
}

/** The currently selected text, reading the field for input/textarea (whose
 *  selection is separate from the document Selection). */
export function selectedText(editable: EditableTarget | null): string {
  if (editable && (editable.kind === "input" || editable.kind === "textarea")) {
    const el = editable.el as HTMLInputElement | HTMLTextAreaElement;
    return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
  }
  const sel = window.getSelection();
  const raw = sel && !sel.isCollapsed ? sel.toString() : "";
  // In the live-preview editor, right-click Copy should match Ctrl+C, which
  // strips Markdown via clipboardOutputFilter. The CodeMirror contentDOM carries
  // data-pv-live-preview only in live mode; source mode and plain fields copy raw.
  if (raw && editable?.kind === "contenteditable" && editable.el.getAttribute("data-pv-live-preview") === "true") {
    return markdownToPlainText(raw);
  }
  return raw;
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function focusAndRestore(t: EditableTarget): void {
  t.el.focus();
  if ((t.kind === "input" || t.kind === "textarea") && t.selStart != null && t.selEnd != null) {
    // setSelectionRange throws on input types that do not support selection.
    try {
      (t.el as HTMLInputElement | HTMLTextAreaElement).setSelectionRange(t.selStart, t.selEnd);
    } catch {
      /* ignore */
    }
  }
}

/**
 * Insert text at the (restored) selection, replacing it. Rejects where the field took nothing (the caller says so).
 * A CodeMirror editor's own text goes through the editor (`pasteIntoCodeMirror`, issue #214) with the decision of a
 * paste from the keyboard - given the clipboard's HTML, a copy out of Plainva as its Markdown (issue #209) - and waits for that
 * part if it is not loaded yet: the platform's `insertText` wrote nothing in WebKitGTK. One way per field, never
 * both: `execCommand` also answers `false` where a `beforeinput` listener took the text itself.
 */
export async function insertIntoEditable(t: EditableTarget, data: string | ClipboardText): Promise<void> {
  const text = typeof data === "string" ? data : data.plain;
  if (t.kind === "contenteditable") {
    const root = t.el.closest<HTMLElement>(".cm-editor");
    if (root) {
      const formats = typeof data === "string" ? { plain: data, html: "" } : data;
      const pasted = (codeMirror ?? (await loadCodeMirror())).pasteIntoCodeMirror(root, t.el, formats);
      if (pasted === "inserted" || pasted === "gone") return;
      if (pasted === "refused") throw new Error("the editor takes no text now");
      // A field that only lies in an editor (a widget's) is not the editor's text: the platform's way.
    }
    if (!t.el.isConnected) return;
    t.el.focus();
    if (!document.execCommand("insertText", false, text)) throw new Error("the field took no text");
    return;
  }
  focusAndRestore(t);
  const el = t.el as HTMLInputElement | HTMLTextAreaElement;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  // Cut to the field's maxlength as the platform's paste is cut, never half a character (F3): a value set by script is not.
  const fits = el.maxLength >= 0 ? cutToRoom(text, el.maxLength - (el.value.length - (end - start))) : text;
  setNativeValue(el, el.value.slice(0, start) + fits + el.value.slice(end));
  const caret = start + fits.length;
  try {
    el.setSelectionRange(caret, caret);
  } catch {
    /* ignore */
  }
  announceWrittenValue(el, new Event("input", { bubbles: true }));
}

/** The CodeMirror editor a contenteditable target is, or null. */
function codeMirrorRoot(t: EditableTarget): HTMLElement | null {
  return t.kind === "contenteditable" ? t.el.closest<HTMLElement>(".cm-editor") : null;
}

/**
 * The text of a CodeMirror editor that takes no text (a note read only, the desktop's reader) under `target`, when the
 * page's selection lies in it: the menu's Copy copies through that editor as Ctrl+C there does (review 3 of issue #209,
 * F3), never the drawn text. Null over anything else, and over an editor that takes text (that one is `findEditable`'s).
 */
export function readOnlyEditorAt(target: EventTarget | null): EditableTarget | null {
  const el = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  const content = el?.closest(".cm-editor")?.querySelector<HTMLElement>(":scope > .cm-scroller > .cm-content");
  if (!content || content.getAttribute("contenteditable") === "true") return null;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.anchorNode || !content.contains(selection.anchorNode)) return null;
  return { kind: "contenteditable", el: content, selStart: null, selEnd: null };
}

/** Whether the target lies in a CodeMirror editor, whose own text copies and cuts itself from the menu (issue #209). */
export function editableIsEditor(t: EditableTarget): boolean {
  return codeMirrorRoot(t) !== null;
}

/**
 * Copy or cut from the app's menu (issue #209). Over a CodeMirror editor through the editor's own
 * copy, so the clipboard carries what a copy from the keyboard carries and a paste in Plainva gets
 * the Markdown back. False where the target is no editor or the editor's copy did not run: the menu
 * then writes the selected text.
 */
export async function copyFromEditable(t: EditableTarget, cut: boolean): Promise<boolean> {
  const root = codeMirrorRoot(t);
  if (!root) return false;
  const module = codeMirror ?? (await loadCodeMirror());
  // False also where the editor's copy could not run: the menu then writes the selected text, as before (review 1, F6).
  return (await module.copyInCodeMirror(root, t.el, cut)) === true;
}

/** Remove the (restored) selection from the field. */
/**
 * Selects everything in the field (Build-91 feedback, P5). A contenteditable
 * gets the platform command — the editor's select-all bridge then widens
 * that to the whole document, past what CodeMirror has rendered.
 */
export function selectAllInEditable(t: EditableTarget): void {
  if (t.kind === "contenteditable") {
    // A CodeMirror editor selects through its own command (Sammelplan § 3.141
    // Nr. 1). The platform's "select all" changes the page's selection, and
    // CodeMirror renders only the lines in view: "Select all" from the menu
    // over the editor left the editor's selection collapsed at the end of
    // the note, with nothing selected. The editor's root, not its text:
    // `findFromDOM` looks for the text inside what it is given, and an editor
    // nested in the text (an embed) would answer first.
    const root = t.el.closest<HTMLElement>(".cm-editor");
    const platform = () => {
      t.el.focus();
      document.execCommand("selectAll");
    };
    if (!root) return platform();
    // Loaded when the menu found the editor (`findEditable`); the first time without, it follows a moment later.
    if (codeMirror) {
      if (!codeMirror.selectAllInCodeMirror(root)) platform();
      return;
    }
    void loadCodeMirror().then((module) => {
      if (!module.selectAllInCodeMirror(root)) platform();
    }, platform);
    return;
  }
  const el = t.el as HTMLInputElement | HTMLTextAreaElement;
  el.focus();
  el.select();
}

export function deleteEditableSelection(t: EditableTarget): void {
  focusAndRestore(t);
  if (t.kind === "contenteditable") {
    document.execCommand("delete");
    return;
  }
  const el = t.el as HTMLInputElement | HTMLTextAreaElement;
  const start = el.selectionStart ?? 0;
  const end = el.selectionEnd ?? 0;
  if (start === end) return;
  setNativeValue(el, el.value.slice(0, start) + el.value.slice(end));
  try {
    el.setSelectionRange(start, start);
  } catch {
    /* ignore */
  }
  announceWrittenValue(el, new Event("input", { bubbles: true }));
}
