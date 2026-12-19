import { selectAll } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { copyFromView, pasteClipboardText, readClipboardText } from "../components/editorClipboard";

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
 * carries what a copy from the keyboard carries (`editorClipboard.ts`, issue #209). Null where the
 * element holds no editor.
 */
export async function copyInCodeMirror(root: HTMLElement, cut: boolean): Promise<boolean | null> {
  const view = EditorView.findFromDOM(root);
  if (!view) return null;
  return copyFromView(view, cut);
}

/**
 * Paste from the app's menu in a CodeMirror editor: what the clipboard API reads, with the same
 * decision as a paste from the keyboard — a copy out of Plainva as its Markdown, anything else as
 * its text. False where the element holds no editor.
 */
export async function pasteInCodeMirror(root: HTMLElement): Promise<boolean> {
  const view = EditorView.findFromDOM(root);
  if (!view) return false;
  const data = await readClipboardText();
  view.focus();
  pasteClipboardText(view, data);
  return true;
}
