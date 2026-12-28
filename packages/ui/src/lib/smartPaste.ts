import type { EditorView } from "@codemirror/view";
import { loadPart } from "./partLoad";
import { copyIdInHtml } from "./editorCopyMark";
import { recall } from "./editorCopyStore";
import { pasteTextIntoView } from "./pasteText";
import { announceWrittenValue, cutToRoom } from "./fieldPaste";
import i18n from "../i18n";
import { toast } from "../services/toastStore";

/**
 * What a paste into the editor MEANS (S17).
 *
 * Two pastes deserve more than plain text, and both shells should agree on
 * which: a file on the clipboard becomes an attachment in the vault, and a bare
 * URL pasted over a selection becomes a link around that selection. Every
 * switcher tries both in the first ten minutes.
 *
 * The decision lives here because it is the part that must not differ; how the
 * bytes are stored afterwards is genuinely shell-specific (a Tauri file dialog
 * and a Capacitor filesystem are not the same thing).
 */

export type PastePlan =
  /**
   * A file — of any type (issue #55). It used to be images only, which made
   * copying a PDF in the file manager and pasting it into a note do nothing at
   * all; the DROP path never had that restriction and has carried arbitrary
   * files since P3.2, so the import behind this plan was already proven.
   */
  | { kind: "file"; file: File }
  /** Wrap the selection: `[selected](url)`. */
  | { kind: "link"; insert: string }
  /** Nothing special — let the editor paste as usual. */
  | { kind: "default" };

/** A bare URL and nothing else: a link WITH text around it is already prose. */
const BARE_URL = /^https?:\/\/\S+$/;

export function planPaste(
  files: readonly File[],
  text: string,
  selection: { empty: boolean; text: string },
): PastePlan {
  // The first file wins. Copying text out of an office application puts its
  // rich formats on the clipboard as STRING items, not files — `files` only
  // fills up when something file-shaped was copied (file manager, screenshot
  // tool), which is exactly the case this is here for.
  const [file] = files;
  if (file) return { kind: "file", file };
  const url = text.trim();
  if (url !== "" && BARE_URL.test(url) && !selection.empty) {
    return { kind: "link", insert: `[${selection.text}](${url})` };
  }
  return { kind: "default" };
}

/** What a paste event's data has to answer: the part of `DataTransfer` read here. */
export interface PasteData {
  readonly files?: ArrayLike<File> | null;
  getData(format: string): string;
}

/**
 * The HTML of a paste that carries HTML and no text (issue #214): no file, an
 * empty `text/plain` and an empty `text/uri-list`, and a `text/html` that is not
 * empty. `null` for every other paste, which goes on exactly as before.
 *
 * Never a copy out of a Plainva editor this window still knows (issue #209): a cut
 * of a line without readable text (a blank line, `===`, a table's divider, a fence,
 * `>`) leaves an empty `text/plain` and HTML that names the copy. That paste is the
 * editor's (`pasteIn` inserts the line as copied), never "HTML without text"
 * (review 3, H6). HTML that names a copy no one here remembers, or one that had a
 * text which the clipboard lost on its way (an app between that keeps HTML alone),
 * is HTML like any other and pastes its text (review 4, F-B), as before #209.
 *
 * CodeMirror pastes `text/plain`, else `text/uri-list`, and takes the event in
 * any case: a paste with HTML alone inserted nothing, and said nothing.
 */
export function htmlOnlyPaste(data: PasteData): string | null {
  if ((data.files?.length ?? 0) > 0) return null;
  if (data.getData("text/plain") !== "" || data.getData("text/uri-list") !== "") return null;
  const html = data.getData("text/html");
  return html.trim() === "" || isKnownCopyWithoutText(html) ? null : html;
}

/** Whether the HTML names a copy this window remembers whose text was empty: the editor gives that copy back. */
function isKnownCopyWithoutText(html: string): boolean {
  const id = copyIdInHtml(html);
  return id !== null && recall(id)?.plain === "";
}

type HtmlTextPart = { pastedHtmlText: (html: string) => string };
let htmlTextPart: Promise<HtmlTextPart> | null = null;
function loadHtmlText(): Promise<HtmlTextPart> {
  htmlTextPart ??= loadPart(() => import("./pastedHtmlText")).catch((error: unknown) => {
    // The next such paste loads anew.
    htmlTextPart = null;
    throw error;
  });
  return htmlTextPart;
}

/**
 * Pastes the text of an HTML-only paste (`htmlOnlyPaste`) as if `text/plain`
 * had carried it: the same plan (`planPaste`, a bare URL over a selection is a
 * link around it), otherwise CodeMirror's paste of a text — one step in the
 * history, `input.paste`. Returns whether it took the event; `false` leaves the
 * paste to CodeMirror, as before.
 *
 * `plan: false` (the mail composer) pastes the text as a text paste there does, with no link around a selection.
 *
 * Limits, by name: HTML without any text (an image alone) inserts nothing, as
 * before, and says nothing; the parser loads on the first such paste, and if
 * that load fails nothing is inserted and the paste says so (`contextMenu.pasteFailed`,
 * review of issue 214, F4); the next paste tries again. The text is inserted once
 * the parser has answered, at the selection of that moment: a paste in between goes before it.
 */
export function pasteWithoutText(event: ClipboardEvent, view: EditorView, load: () => Promise<HtmlTextPart> = loadHtmlText, options: { plan?: boolean } = {}): boolean {
  const data = event.clipboardData;
  if (!data || view.state.readOnly) return false;
  const html = htmlOnlyPaste(data);
  if (html === null) return false;
  event.preventDefault();
  void load().then(
    ({ pastedHtmlText }) => {
      const text = pastedHtmlText(html);
      if (text === "" || !view.dom.isConnected || view.state.readOnly) return;
      const sel = view.state.selection.main;
      const plan = options.plan === false ? null : planPaste([], text, { empty: sel.empty, text: view.state.sliceDoc(sel.from, sel.to) });
      if (plan?.kind === "link") {
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: plan.insert }, selection: { anchor: sel.from + plan.insert.length }, userEvent: "input" });
        return;
      }
      pasteTextIntoView(view, text);
    },
    () => {
      if (view.dom.isConnected) pasteFailed();
    },
  );
  return true;
}

/** A paste whose text could not be read out of its HTML (the parser did not load) says so; nothing was inserted. */
function pasteFailed(): void {
  toast.error(i18n.t("contextMenu.pasteFailed"));
}

/**
 * The `<input>` types a paste writes its text into: those with a selection API (the HTML standard's `selectionStart`
 * and `setSelectionRange`). Not `email`: it has none (`selectionStart` is null, `setSelectionRange` throws), so the
 * text could not go to the selection and no `input` event would follow (review 1 of the follow-ups, H1).
 */
const TEXT_INPUT_TYPES = new Set(["text", "search", "url", "tel"]);

/**
 * An HTML-only paste (`htmlOnlyPaste`) into an `<input>` or `<textarea>` (review of issue 214, F2): the platform
 * inserts nothing there either. Its text goes in as a text paste would put it: at the field's selection of the
 * moment the parser answered, line breaks as spaces in a one-line field, cut to the field's `maxlength`, announced
 * with an `input` event (`insertFromPaste`) so a controlled field takes it. Only where no handler took the paste
 * before (`defaultPrevented`) and the field takes text (not read-only, not disabled). Returns whether it took the
 * event. Limits, by name: the platform's own undo of the field does not hold this insert (as with the menu's paste
 * into a field), a load that fails says so as in the editor, and an address field (`type="email"`, the address when
 * connecting an account) still takes nothing from an HTML-only paste, as before: it has no selection to put it at.
 */
export function pasteWithoutTextIntoField(event: ClipboardEvent, load: () => Promise<HtmlTextPart> = loadHtmlText): boolean {
  if (event.defaultPrevented) return false;
  const field = event.target;
  const area = field instanceof HTMLTextAreaElement;
  if (!area && !(field instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(field.type))) return false;
  if (field.readOnly || field.disabled) return false;
  const data = event.clipboardData;
  if (!data) return false;
  const html = htmlOnlyPaste(data);
  if (html === null) return false;
  event.preventDefault();
  void load().then(
    ({ pastedHtmlText }) => {
      let text = pastedHtmlText(html);
      if (!area) text = text.replace(/\r\n|\r|\n/g, " ");
      if (text === "" || !field.isConnected || field.readOnly || field.disabled) return;
      const value = field.value;
      const start = field.selectionStart ?? value.length;
      const end = field.selectionEnd ?? value.length;
      if (field.maxLength >= 0) text = cutToRoom(text, field.maxLength - (value.length - (end - start)));
      if (text === "") return;
      const proto = area ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const next = value.slice(0, start) + text + value.slice(end);
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(field, next);
      else field.value = next;
      field.setSelectionRange(start + text.length, start + text.length);
      announceWrittenValue(field, new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: text }));
    },
    // A field that left the page meanwhile lost nothing a person still sees: nothing to say (F6).
    () => {
      if (field.isConnected) pasteFailed();
    },
  );
  return true;
}

/**
 * Both shells install this at start (the desktop in `webviewHardening.ts`, the phone in `main.tsx`): an HTML-only
 * paste into a field of the page goes the way `pasteWithoutTextIntoField` says. Bubble phase, so a handler of the
 * field's own (and every CodeMirror editor, which takes its paste) comes first. Returns the uninstall.
 */
export function installFieldHtmlOnlyPaste(target: Document = document): () => void {
  const onPaste = (event: Event) => {
    pasteWithoutTextIntoField(event as ClipboardEvent);
  };
  target.addEventListener("paste", onPaste);
  return () => target.removeEventListener("paste", onPaste);
}
