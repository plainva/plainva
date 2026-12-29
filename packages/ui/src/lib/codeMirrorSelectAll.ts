import { selectAll } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { copyFromView, pasteClipboardText } from "../components/editorClipboard";
import type { ClipboardText } from "./editorCopyStore";

/**
 * "Select all" in a CodeMirror editor through the editor's own command (Sammelplan § 3.141 Nr. 1): the platform's
 * command changes the page's selection, and CodeMirror renders only the lines in view. Loaded with the first editor
 * a menu stands over (`editableField.ts`), so the start carries no CodeMirror (performance plan L5). False where the
 * element holds no editor.
 */
export function selectAllInCodeMirror(root: HTMLElement): boolean {
  const view = EditorView.findFromDOM(root);
  if (!view) return false;
  view.focus();
  selectAll(view);
  return true;
}

/**
 * Copy or cut from the app's menu in a CodeMirror editor: the editor's own copy, so the clipboard
 * carries what a copy from the keyboard carries (`editorClipboard.ts`, issue #209). Null where
 * `field` is not the text of the editor found from `root` (a field in a widget): a cut there never
 * deletes from the outer note.
 */
export async function copyInCodeMirror(root: HTMLElement, field: HTMLElement, cut: boolean): Promise<boolean | null> {
  const view = EditorView.findFromDOM(root);
  if (!view || view.contentDOM !== field) return null;
  return copyFromView(view, cut);
}

/** What `pasteIntoCodeMirror` did with the text. */
export type CodeMirrorPaste =
  /** Written at the editor's selection. */
  | "inserted"
  /** The field or its editor left the page: nothing written, nothing to say. */
  | "gone"
  /** The field is the editor's, but the editor takes no text now (read-only, not editable): nothing written. */
  | "refused"
  /** The field is not the text of the editor it lies in (a field in a widget): not this way. */
  | "not-its-view";

/**
 * Paste from the app's menu into a CodeMirror editor through the editor itself (issue #214): `execCommand("insertText")`
 * answered `false` and wrote nothing in WebKitGTK (Native Smoke runs 50968899622, 50973998011). With the decision of
 * a paste from the keyboard (`pasteClipboardText`, issue #209): a copy out of Plainva as its Markdown, anything else
 * as its text - `input.paste`, one step in the history, scrolled into view. Only where
 * `field` is the text of the editor found from `root` (its `.cm-editor`); read-only and editability are asked at
 * the moment of writing, since a dispatch asks neither.
 */
export function pasteIntoCodeMirror(root: HTMLElement, field: HTMLElement, data: ClipboardText): CodeMirrorPaste {
  if (!root.isConnected || !field.isConnected) return "gone";
  const view = EditorView.findFromDOM(root);
  if (!view || view.contentDOM !== field) return "not-its-view";
  // `editable` is what CodeMirror writes into the field's contenteditable.
  if (view.state.readOnly || !view.state.facet(EditorView.editable)) return "refused";
  view.focus();
  pasteClipboardText(view, data);
  return "inserted";
}
