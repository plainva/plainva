/**
 * Copy, cut, drag and paste between Plainva's editors keep the Markdown (issue #209).
 *
 * The live preview copies readable text for other programs: `markdownToPlainText` drops the
 * marks, and `copyMarkdownToHtml` keeps the formatting for rich targets (WP1, #1). The editor itself
 * read only that plain text back, so a passage copied in Plainva and pasted in Plainva lost its
 * headings, links and tasks, and a passage dragged within a note was moved as plain text — the
 * note lost its marks where it was dropped.
 *
 * So a copy out of the editor is remembered (`PlainvaCopy`: the Markdown, the plain text it was
 * given and an id), and the id travels on the clipboard as an attribute of the HTML fragment.
 * A paste or a drop inserts the Markdown only when the clipboard proves it still carries exactly
 * that copy: its HTML names the id, and its plain text is the plain text of that copy. Anything
 * else — another program's text, a copy changed on its way, a clipboard that lost its HTML — is
 * pasted as the plain text it is, as before.
 *
 * Why the HTML and not a type of its own: the clipboard formats every web view of Plainva carries
 * are text and HTML (WKWebView on the Mac and the iPhone, WebView2, WebKitGTK, Android's WebView).
 * A custom type (`web application/…`) does not reach Android's clipboard at all, and WebKit hands it
 * only to the page that wrote it. The id is all the HTML carries: the Markdown never leaves the
 * device through it, so another program never sees a note's hidden parts (comments, link targets,
 * a properties block) that the readable copy leaves out. The copy itself is kept in memory and in
 * the app's local storage — one entry, replaced by the next copy, known for a day, filed under its
 * vault by the draft journal's rules — so a second window, a second vault and a restart of the app
 * recognise it too.
 */

import { EditorSelection, Facet, type EditorState, type SelectionRange } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { copyMarkdownToHtml } from "../lib/copyHtml";
import { markdownToHtml } from "../lib/markdownToHtml";
import { markdownToPlainText } from "../lib/markdownToPlainText";

/** A copy out of a Plainva editor, as it is remembered. */
export interface PlainvaCopy {
  id: string;
  /** The Markdown as it stands in the note. */
  markdown: string;
  /** The plain text the clipboard was given with it. */
  plain: string;
  /** Copied without a selection: whole lines, pasted above the caret's line (CodeMirror's rule). */
  linewise: boolean;
  /** The vault it was copied in (its path on the desktop, its id on the phone): "Forget this vault" clears it. */
  vault: string;
  /** When it was copied (ms): a copy is known for a day, then a paste gets its text. */
  at: number;
}

/** The attribute that names the copy in the HTML fragment. */
export const COPY_ATTRIBUTE = "data-plainva-copy";

/**
 * How the copy lies outside the vault, by the draft journal's rules (`draftJournal.ts`): the key
 * starts with its vault's prefix, which ends after the vault's encoded path, so "Forget this vault"
 * clears exactly that vault's copy (`forgetEditorCopies`) and no other vault's key starts with it.
 * Like the draft journal, an encrypted workspace's text lies there as written.
 */
const STORE_PREFIX = "plainva-editor-copy:";
export const editorCopyVaultPrefix = (vault: string) => `${STORE_PREFIX}${encodeURIComponent(vault)}:`;
/** A copy is known for a day (or until the next copy replaces it). */
export const COPY_KEPT_MS = 24 * 60 * 60 * 1000;
/** A larger copy is known only in the window that made it: the storage holds no megabytes of a note. */
export const COPY_STORED_MAX_CHARS = 256 * 1024;

/**
 * The HTML that builds blocks as the reading view does (`copyMarkdownToHtml`, a full parse) is
 * made for a passage up to this size and a line prefix (indent, quote marks) up to this length; a
 * larger or deeper one gets the HTML the editor gave before (`markdownToHtml`, line by line, lists
 * flat), so a copy, a cut and the start of a drag cost what they cost before (review 1, H2: a
 * full parse of 4 MB took 9 s, of a list 600 levels deep 6 s). The round trip in Plainva needs only
 * the id, which both carry.
 */
export const COPY_RICH_HTML_MAX_CHARS = 16 * 1024;
export const COPY_RICH_HTML_MAX_PREFIX = 64;

/** The vault an editor's copies are filed under (the session sets it, `createEditorSession`). */
export const editorCopyVault = Facet.define<string, string>({ combine: (values) => values[0] ?? "" });

/**
 * Two places: the copy on the clipboard, and the passage being dragged. A drag does not displace
 * the clipboard's copy (review 1, F1): a paste after a drag still gets the copy's Markdown.
 */
type Slot = "copy" | "drag";
const remembered: Record<Slot, PlainvaCopy | null> = { copy: null, drag: null };
let clock: () => number = () => Date.now();

function newCopyId(): string {
  const crypto = globalThis.crypto as Crypto | undefined;
  if (crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The key of a stored copy: the vault's prefix, then the id (a drag's: `drag:` and the id). */
const storeKey = (copy: Pick<PlainvaCopy, "vault" | "id">, slot: Slot) => `${editorCopyVaultPrefix(copy.vault)}${slot === "drag" ? "drag:" : ""}${copy.id}`;
/** A key's place: after the vault's prefix (which holds no ":"), a drag's key goes on with `drag:`. */
const slotOfKey = (key: string): Slot => (key.slice(STORE_PREFIX.length).split(":")[1] === "drag" ? "drag" : "copy");

/** The keys of stored copies, of every vault (of one place, if given). */
function storedKeys(slot?: Slot): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(STORE_PREFIX) && (!slot || slotOfKey(key) === slot)) keys.push(key);
    }
  } catch {
    /* no storage: nothing stored */
  }
  return keys;
}

function removeKeys(keys: string[]): void {
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* no storage */
    }
  }
}

function remember(copy: PlainvaCopy, slot: Slot = "copy"): void {
  remembered[slot] = copy;
  // One copy at a time in each place, whatever its vault: the one before goes first, so it never stays behind this one.
  removeKeys(storedKeys(slot));
  if (copy.markdown.length + copy.plain.length > COPY_STORED_MAX_CHARS) return;
  try {
    localStorage.setItem(storeKey(copy, slot), JSON.stringify(copy));
  } catch {
    /* the storage is full or missing: this window still knows it */
  }
}

const fresh = (copy: PlainvaCopy) => clock() - copy.at >= 0 && clock() - copy.at < COPY_KEPT_MS;

function recall(id: string): PlainvaCopy | null {
  for (const slot of ["copy", "drag"] as const) {
    const copy = remembered[slot];
    if (copy && !fresh(copy)) remembered[slot] = null;
    else if (copy?.id === id) return copy;
  }
  let found: PlainvaCopy | null = null;
  const stale: string[] = [];
  for (const key of storedKeys()) {
    try {
      const copy = JSON.parse(localStorage.getItem(key) ?? "null") as Partial<PlainvaCopy> | null;
      const whole = copy && typeof copy.id === "string" && typeof copy.markdown === "string" && typeof copy.plain === "string" && typeof copy.vault === "string" && typeof copy.at === "number";
      if (!whole || !fresh(copy as PlainvaCopy)) {
        stale.push(key);
        continue;
      }
      if (key === storeKey(copy as PlainvaCopy, slotOfKey(key)) && copy.id === id) found = { ...(copy as PlainvaCopy), linewise: copy.linewise === true };
    } catch {
      stale.push(key);
    }
  }
  removeKeys(stale);
  return found;
}

/**
 * "Forget this vault": the copy made in it is forgotten, in the storage and in this window. The
 * desktop's sweep also finds the key by its prefix (`collectPerVaultLocalStorageKeys`).
 */
export function forgetEditorCopies(vault: string): void {
  for (const slot of ["copy", "drag"] as const) if (remembered[slot]?.vault === vault) remembered[slot] = null;
  removeKeys(storedKeys().filter((key) => key.startsWith(editorCopyVaultPrefix(vault))));
}

/** Line endings as the editor holds them; a clipboard on Windows gives `\r\n` back. */
function sameLines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Whether a passage gets the HTML built as the reading view builds it (see `COPY_RICH_HTML_MAX_CHARS`); one pass, no parse. */
export function copyGetsRichHtml(markdown: string): boolean {
  if (markdown.length > COPY_RICH_HTML_MAX_CHARS) return false;
  let prefix = 0;
  let atLineStart = true;
  for (let i = 0; i < markdown.length; i++) {
    const c = markdown.charCodeAt(i);
    if (c === 10) {
      prefix = 0;
      atLineStart = true;
    } else if (atLineStart && (c === 32 || c === 9 || c === 62)) {
      if (++prefix > COPY_RICH_HTML_MAX_PREFIX) return false;
    } else {
      atLineStart = false;
    }
  }
  return true;
}

/** The HTML of a copy for other programs (see `copyGetsRichHtml`). */
function copyHtmlOf(markdown: string): string {
  return copyGetsRichHtml(markdown) ? copyMarkdownToHtml(markdown) : markdownToHtml(markdown);
}

/**
 * What a copy puts on the clipboard: readable text, HTML naming the copy, and the copy to
 * remember. `plain` is the readable text as the editor's output filter gave it, where there is one.
 */
export function copyFormats(markdown: string, vault: string, linewise = false, plain = markdownToPlainText(markdown)): { plain: string; html: string; copy: PlainvaCopy } {
  const copy: PlainvaCopy = { id: newCopyId(), markdown, plain, linewise, vault, at: clock() };
  return { plain, html: `<div ${COPY_ATTRIBUTE}="${copy.id}">${copyHtmlOf(markdown)}</div>`, copy };
}

/**
 * What CodeMirror's own clipboard handlers do before they dispatch, done here too, step by step
 * (`handlers.copy`/`paste`, `doPaste`, `dropText` in @codemirror/view 6.43): read what the DOM
 * holds and the editor has not read yet, so a paste never throws away typed text (review 1, H1:
 * an IME composition on iOS, a held key on Android); and let the editor's input filters see what
 * is inserted (F8). The observer is CodeMirror's own and not in its types; the paste tests with a
 * pending DOM change fail if an update takes it away.
 */
function readPendingInput(view: EditorView): void {
  (view as unknown as { observer?: { flush?: () => unknown } }).observer?.flush?.();
}

function inputFiltered(view: EditorView, text: string): string {
  for (const filter of view.state.facet(EditorView.clipboardInputFilter)) text = filter(text, view.state);
  return text;
}

function outputFiltered(state: EditorState, text: string): string {
  for (const filter of state.facet(EditorView.clipboardOutputFilter)) text = filter(text, state);
  return text;
}

/** Whether the page's selection lies in the editor (CodeMirror's copy takes it only then). */
function selectionInEditor(view: EditorView): boolean {
  const root = view.root as Document | ShadowRoot;
  const selection = "getSelection" in root && typeof root.getSelection === "function" ? root.getSelection() : document.getSelection();
  const anchor = selection?.anchorNode;
  return !!anchor && view.contentDOM.contains(anchor);
}

/** Remember a copy whose formats went onto the clipboard. */
export function rememberCopy(copy: PlainvaCopy): void {
  remember(copy);
}

const COPY_ID_IN_HTML = new RegExp(`${COPY_ATTRIBUTE}\\s*=\\s*["']?([0-9A-Za-z-]{8,64})`);

/** The clipboard's formats, as a paste, a drop or the clipboard API hands them over. */
export interface ClipboardText {
  plain: string;
  html: string;
}

/**
 * The copy the clipboard carries, or null. Only a copy this device remembers, whose id the HTML
 * names and whose plain text is the clipboard's plain text: then the clipboard was not changed
 * since, and the Markdown is what the person copied.
 */
export function copyOnClipboard(data: ClipboardText): PlainvaCopy | null {
  if (!data.html || !data.html.includes(COPY_ATTRIBUTE)) return null;
  const id = COPY_ID_IN_HTML.exec(data.html)?.[1];
  const copy = id ? recall(id) : null;
  if (!copy) return null;
  return sameLines(data.plain) === sameLines(copy.plain) ? copy : null;
}

function textOf(data: DataTransfer): ClipboardText {
  return { plain: data.getData("text/plain"), html: data.getData("text/html") };
}

/** The marks in front of a heading's text, which the live preview hides while the caret is elsewhere. */
const HIDDEN_HEADING_PREFIX = /^[ \t>]*#{1,6}[ \t]+$/;

/**
 * Where a copy in the live preview begins: a selection made from the first letter the person sees
 * of a heading begins after its hidden `## `, which no mouse can reach (review 1, F9). When it
 * starts there and reaches the end of that line, it takes the heading from the line's start. A
 * passage that ends inside the heading's line (a word of it) stays as selected.
 */
export function copyStart(state: EditorState, from: number, to: number): number {
  const line = state.doc.lineAt(from);
  if (from === line.from || to < line.to) return from;
  return HIDDEN_HEADING_PREFIX.test(state.sliceDoc(line.from, from)) ? line.from : from;
}

/**
 * What a copy takes, as CodeMirror reads it (`copiedRange` in @codemirror/view): the selections, or
 * the caret's lines. `live`: a selection is widened over a heading's hidden marks (`copyStart`).
 */
export function copiedRanges(state: EditorState, live = false): { markdown: string; ranges: { from: number; to: number }[]; linewise: boolean } {
  const content: string[] = [];
  const ranges: { from: number; to: number }[] = [];
  for (const range of state.selection.ranges) {
    if (range.empty) continue;
    const from = live ? copyStart(state, range.from, range.to) : range.from;
    content.push(state.sliceDoc(from, range.to));
    ranges.push({ from, to: range.to });
  }
  if (content.length > 0) return { markdown: content.join(state.lineBreak), ranges, linewise: false };
  let upto = -1;
  for (const { from } of state.selection.ranges) {
    const line = state.doc.lineAt(from);
    if (line.number > upto) {
      content.push(line.text);
      ranges.push({ from: line.from, to: Math.min(state.doc.length, line.to + 1) });
    }
    upto = line.number;
  }
  return { markdown: content.join(state.lineBreak), ranges, linewise: true };
}

/**
 * Copy or cut in the live preview: readable text, the HTML and the copy's id in one go. False
 * where the event carries no clipboard (CodeMirror's own path then copies the readable text).
 */
export function copyOut(event: ClipboardEvent, view: EditorView): boolean {
  const data = event.clipboardData;
  // As CodeMirror's copy: only a selection the page holds in this editor (F3).
  if (!data || !selectionInEditor(view)) return false;
  // A cut dispatches: what the DOM holds unread is read first, or the update would drop it (H1).
  if (event.type === "cut") readPendingInput(view);
  const { markdown, ranges, linewise } = copiedRanges(view.state, true);
  const plain = outputFiltered(view.state, markdown);
  // Nothing readable and not whole lines (a fence line, only a comment): the platform's own copy, as CodeMirror leaves it (F2).
  if (!plain && !linewise) return false;
  const formats = copyFormats(markdown, view.state.facet(editorCopyVault), linewise, plain);
  data.clearData();
  data.setData("text/plain", formats.plain);
  data.setData("text/html", formats.html);
  remember(formats.copy);
  if (event.type === "cut" && !view.state.readOnly) {
    view.dispatch({ changes: ranges, scrollIntoView: true, userEvent: "delete.cut" });
  }
  return true;
}

/** A drag out of the live preview names its copy in the HTML; CodeMirror adds the readable text after this. */
export function dragOut(event: DragEvent, view: EditorView): boolean {
  const data = event.dataTransfer;
  // A drawn part that is draggable itself (a picture) is CodeMirror's to drag.
  if (!data || (event.target as HTMLElement | null)?.draggable) return false;
  const range = view.state.selection.main;
  if (range.empty) return false;
  const markdown = view.state.sliceDoc(range.from, range.to);
  const formats = copyFormats(markdown, view.state.facet(editorCopyVault), false, outputFiltered(view.state, markdown));
  data.setData("text/html", formats.html);
  remember(formats.copy, "drag");
  return false;
}

/**
 * Insert a remembered copy where a paste goes: as CodeMirror's own paste does (`doPaste`) — what
 * the DOM holds is read first, the input filters see the text — line by line over as many
 * selections as the copy has lines, above the caret's line for a copy of whole lines, else over
 * the selection.
 */
export function insertCopy(view: EditorView, copy: Pick<PlainvaCopy, "markdown" | "linewise">): void {
  readPendingInput(view);
  const input = inputFiltered(view, copy.markdown);
  const { state } = view;
  const text = state.toText(input);
  const byLine = text.lines === state.selection.ranges.length;
  let i = 1;
  let changes;
  if (copy.linewise && state.selection.ranges.every((r) => r.empty)) {
    let lastLine = -1;
    changes = state.changeByRange((range: SelectionRange) => {
      const line = state.doc.lineAt(range.from);
      if (line.from === lastLine) return { range };
      lastLine = line.from;
      const insert = state.toText((byLine ? text.line(i++).text : input) + state.lineBreak);
      return { changes: { from: line.from, insert }, range: EditorSelection.cursor(range.from + insert.length, -1) };
    });
  } else if (byLine) {
    changes = state.changeByRange((range: SelectionRange) => {
      const line = text.line(i++);
      return { changes: { from: range.from, to: range.to, insert: line.text }, range: EditorSelection.cursor(range.from + line.length, -1) };
    });
  } else {
    changes = state.replaceSelection(text);
  }
  view.dispatch(changes, { userEvent: "input.paste", scrollIntoView: true });
}

/** A paste of a copy out of Plainva inserts its Markdown; any other paste is left to CodeMirror. */
export function pasteIn(event: ClipboardEvent, view: EditorView): boolean {
  if (view.state.readOnly || !event.clipboardData) return false;
  const copy = copyOnClipboard(textOf(event.clipboardData));
  if (!copy) return false;
  insertCopy(view, copy);
  return true;
}

/**
 * A paste into the field of a table cell (the live preview's table): the field holds the cell's
 * Markdown, so a copy out of Plainva goes in as its Markdown too, through the field's own input
 * (its undo keeps the step). Any other paste is the field's.
 */
export function pasteIntoField(event: ClipboardEvent, field: HTMLTextAreaElement): void {
  if (!event.clipboardData) return;
  const copy = copyOnClipboard(textOf(event.clipboardData));
  if (!copy) return;
  event.preventDefault();
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, copy.markdown)) return;
  field.setRangeText(copy.markdown, field.selectionStart, field.selectionEnd, "end");
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Paste what the clipboard API read (the app's own menu): a copy out of Plainva as its Markdown,
 * anything else as its plain text — the same decision as a paste from the keyboard.
 */
export function pasteClipboardText(view: EditorView, data: ClipboardText): void {
  if (view.state.readOnly) return;
  const copy = copyOnClipboard(data);
  if (copy) {
    insertCopy(view, copy);
    return;
  }
  readPendingInput(view);
  const text = inputFiltered(view, sameLines(data.plain));
  if (!text) return;
  view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
}

/**
 * A drop of a copy out of Plainva: CodeMirror's own drop places it (and, for a drag within the
 * note, removes it where it was), and reads its text through the input filter below — which
 * turns exactly this text into the copy's Markdown. Cleared after the event, so it never reaches
 * another paste.
 */
let droppedCopy: { plain: string; markdown: string } | null = null;

export function dropIn(event: DragEvent, view: EditorView): boolean {
  const data = event.dataTransfer;
  if (view.state.readOnly || !data || (data.files && data.files.length > 0)) return false;
  const copy = copyOnClipboard(textOf(data));
  if (!copy) return false;
  droppedCopy = { plain: sameLines(data.getData("text/plain")), markdown: copy.markdown };
  queueMicrotask(() => {
    droppedCopy = null;
  });
  return false;
}

/** The input filter of a drop (`dropIn`): the dropped copy's text becomes its Markdown, any other text stays. */
export const dropInputFilter = EditorView.clipboardInputFilter.of((text) => {
  const dropped = droppedCopy;
  droppedCopy = null;
  return dropped && sameLines(text) === dropped.plain ? dropped.markdown : text;
});

/**
 * Copy or cut from the app's own menu over an editor: through the platform's copy command, so the
 * editor's own copy runs (above); where the web view refuses that command, the clipboard API with
 * the same formats. True when the copy reached the clipboard.
 */
export async function copyFromView(view: EditorView, cut: boolean): Promise<boolean> {
  const vault = view.state.facet(editorCopyVault);
  view.focus();
  if (typeof document.execCommand === "function" && document.execCommand(cut ? "cut" : "copy")) return true;
  // The source mode copies the Markdown as written (no filter there), the live preview its formats.
  const live = view.contentDOM.getAttribute("data-pv-live-preview") === "true";
  const { markdown, linewise } = copiedRanges(view.state, live);
  if (!markdown) return false;
  const formats = copyFormats(markdown, vault, linewise, outputFiltered(view.state, markdown));
  await writeFormats(live ? formats : null, markdown);
  if (live) remember(formats.copy);
  if (cut && !view.state.readOnly) {
    // The clipboard API waited: the document may have changed meanwhile, so the ranges are read again.
    readPendingInput(view);
    view.dispatch({ changes: copiedRanges(view.state, live).ranges, scrollIntoView: true, userEvent: "delete.cut" });
  }
  return true;
}

/** Write the formats through the clipboard API; a web view that refuses HTML there gets the text (review 1, F5). */
async function writeFormats(formats: { plain: string; html: string } | null, raw: string): Promise<void> {
  const clipboard = navigator.clipboard;
  if (formats && clipboard?.write && typeof ClipboardItem !== "undefined") {
    try {
      await clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([formats.plain], { type: "text/plain" }),
          "text/html": new Blob([formats.html], { type: "text/html" }),
        }),
      ]);
      return;
    } catch (error) {
      if (!clipboard.writeText) throw error;
    }
  }
  if (!clipboard?.writeText) throw new Error("clipboard write unavailable");
  await clipboard.writeText(formats ? formats.plain : raw);
}

/**
 * Copy a passage of a note through the clipboard API (the phone's selection bar): readable text,
 * the HTML and the copy's id, as the editor's own copy puts them.
 */
export async function writeNoteCopy(markdown: string, vault: string): Promise<void> {
  const formats = copyFormats(markdown, vault);
  await writeFormats(formats, markdown);
  remember(formats.copy);
}

/** Read the clipboard's text and HTML through the clipboard API; the HTML is "" where it cannot be read. */
export async function readClipboardText(): Promise<ClipboardText> {
  const clipboard = navigator.clipboard;
  if (clipboard?.read) {
    try {
      const items = await clipboard.read();
      let plain = "";
      let html = "";
      for (const item of items) {
        if (!plain && item.types.includes("text/plain")) plain = await (await item.getType("text/plain")).text();
        if (!html && item.types.includes("text/html")) html = await (await item.getType("text/html")).text();
      }
      return { plain, html };
    } catch {
      // A web view that reads only text: below.
    }
  }
  if (!clipboard?.readText) throw new Error("clipboard read unavailable");
  return { plain: await clipboard.readText(), html: "" };
}

/** Tests: this window forgets the copy it holds in memory, as a second window or a restarted app does not know it. */
export function forgetCopyInThisWindowForTests(): void {
  remembered.copy = null;
  remembered.drag = null;
}

/** Tests: the clock the age of a copy is read with (`null`: the real one). */
export function setCopyClockForTests(now: (() => number) | null): void {
  clock = now ?? (() => Date.now());
}
