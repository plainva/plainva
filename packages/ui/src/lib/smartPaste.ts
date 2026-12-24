import type { EditorView } from "@codemirror/view";
import { loadPart } from "./partLoad";
import { copyIdInHtml } from "./editorCopyMark";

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
 * Never a copy out of a Plainva editor (issue #209): a cut of a line without
 * readable text (a blank line, `===`, a table's divider, a fence, `>`) leaves an
 * empty `text/plain` and HTML that names the copy. That paste is the editor's
 * (`pasteIn` inserts the line as copied; a copy it no longer remembers goes to
 * CodeMirror, as before #209), never "HTML without text" (review 3, H6).
 *
 * CodeMirror pastes `text/plain`, else `text/uri-list`, and takes the event in
 * any case: a paste with HTML alone inserted nothing, and said nothing.
 */
export function htmlOnlyPaste(data: PasteData): string | null {
  if ((data.files?.length ?? 0) > 0) return null;
  if (data.getData("text/plain") !== "" || data.getData("text/uri-list") !== "") return null;
  const html = data.getData("text/html");
  return html.trim() === "" || copyIdInHtml(html) !== null ? null : html;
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
 * Limits, by name: HTML without any text (an image alone) inserts nothing, as
 * before, and says nothing; the parser loads on the first such paste, and if
 * that load fails nothing is inserted (the next paste tries again). The text is
 * inserted once the parser has answered, at the selection of that moment.
 */
export function pasteWithoutText(event: ClipboardEvent, view: EditorView, load: () => Promise<HtmlTextPart> = loadHtmlText): boolean {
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
      const plan = planPaste([], text, { empty: sel.empty, text: view.state.sliceDoc(sel.from, sel.to) });
      if (plan.kind === "link") {
        view.dispatch({ changes: { from: sel.from, to: sel.to, insert: plan.insert }, selection: { anchor: sel.from + plan.insert.length }, userEvent: "input" });
        return;
      }
      view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
    },
    () => undefined,
  );
  return true;
}
