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
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "./incrementalBlocks";
import { isEditorInteractive } from "./editorInteractive";
import { readAsTextTouches } from "./readAsText";
import { markdownToHtml } from "../lib/markdownToHtml";
import { markdownToPlainText } from "../lib/markdownToPlainText";
import { loadPart } from "../lib/partLoad";
import { COPY_ATTRIBUTE } from "../lib/editorCopyMark";
import { pasteTextIntoView } from "../lib/pasteText";
import { copyNow, copyOnClipboard, forgetDrag, remember, type ClipboardText, type PlainvaCopy } from "../lib/editorCopyStore";


export { COPY_ATTRIBUTE } from "../lib/editorCopyMark";


/**
 * The HTML that builds blocks as the reading view does (`copyMarkdownToHtml`, a full parse) is
 * made for a passage up to this size and a line prefix up to this length; the prefix is what a line
 * opens its blocks with (indent, quote marks and list markers, `- - - x` as much as `> > x`). A
 * larger or deeper one gets the HTML the editor gave before (`markdownToHtml`, line by line, lists
 * flat), so a copy, a cut and the start of a drag cost what they cost before (review 1, H2: a
 * full parse of 4 MB took 9 s, of a list 600 levels deep 6 s; review 2, H5: `- ` 800 times in one
 * line took 245 ms and 1 200 times overflowed the stack). The round trip in Plainva needs only the
 * id, which both carry.
 */
// 8 KB (review 2, F14): measured on 21.12. per content, the dearest (footnotes) took 31 ms at 8 KB
// and 72 ms at 16 KB, where the HTML the editor gave before took under 3 ms; under 50 ms at this size.
export const COPY_RICH_HTML_MAX_CHARS = 8 * 1024;
export const COPY_RICH_HTML_MAX_PREFIX = 64;

/** The vault an editor's copies are filed under (the session sets it, `createEditorSession`). */
export const editorCopyVault = Facet.define<string, string>({ combine: (values) => values[0] ?? "" });


function newCopyId(): string {
  const crypto = globalThis.crypto as Crypto | undefined;
  if (crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}


/** Line endings as the editor holds them; a clipboard on Windows gives `\r\n` back. */
function sameLines(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Whether a passage gets the HTML built as the reading view builds it (see `COPY_RICH_HTML_MAX_CHARS`); one pass, no parse. */
export function copyGetsRichHtml(markdown: string): boolean {
  if (markdown.length > COPY_RICH_HTML_MAX_CHARS) return false;
  if (inlineDepth(markdown) > COPY_RICH_HTML_MAX_INLINE_DEPTH) return false;
  let i = 0;
  while (i < markdown.length) {
    // The line's prefix: blanks, quote marks and list markers, each character read once.
    const start = i;
    for (;;) {
      const c = markdown.charCodeAt(i);
      const step = c === 32 || c === 9 || c === 62 ? 1 : listMarkerLength(markdown, i);
      if (step === 0) break;
      i += step;
      if (i - start > COPY_RICH_HTML_MAX_PREFIX) return false;
    }
    const end = markdown.indexOf("\n", i);
    if (end < 0) break;
    i = end + 1;
  }
  return true;
}

/**
 * How deep inline marks may stand open in a passage that gets the HTML built as the reading view builds it: emphasis,
 * strike, highlight and link brackets opened inside each other (`*a _b ~~c`). Their parse costs with the depth, not
 * the size (review 3 of #209, H5 rest: `*a ` repeated to 8 KB took 665 ms, `**` 353 ms, `~~` 414 ms, where the HTML the
 * editor gave before took under 8 ms). Ordinary prose stays far below: a mark is closed before the next opens.
 */
export const COPY_RICH_HTML_MAX_INLINE_DEPTH = 32;

const isMarkChar = (c: number) => c === 42 || c === 95 || c === 126 || c === 61; // * _ ~ =
const isSpaceAt = (text: string, i: number) => i < 0 || i >= text.length || /\s/.test(text[i]);
const isPunctuationAt = (text: string, i: number) => i >= 0 && i < text.length && /[\p{P}\p{S}]/u.test(text[i]);

/**
 * The deepest the inline marks of `text` stand open, read once from left to right: a run of `*`, `_`, `~` or `=` that
 * can only open opens and one that can only close closes, as CommonMark's flanking reads them (a run before a letter,
 * after a blank or a punctuation mark, opens; `**Name**:` closes before the colon, follow-up 2 to #209, FP2), `[`
 * opens and `]` closes; a line's end closes what its line opened only where a paragraph ends (a blank line). An
 * over-estimate is harmless (the HTML the editor gave before, with the same id); it is never read for what is written.
 */
function inlineDepth(text: string): number {
  let depth = 0;
  let deepest = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 10 && (i + 1 >= text.length || text.charCodeAt(i + 1) === 10)) {
      depth = 0;
      continue;
    }
    if (c === 91) depth++;
    else if (c === 93) depth = Math.max(0, depth - 1);
    else if (isMarkChar(c)) {
      let j = i;
      while (j + 1 < text.length && isMarkChar(text.charCodeAt(j + 1))) j++;
      const spaceBefore = isSpaceAt(text, i - 1);
      const spaceAfter = isSpaceAt(text, j + 1);
      const punctBefore = isPunctuationAt(text, i - 1);
      const punctAfter = isPunctuationAt(text, j + 1);
      const opens = !spaceAfter && (!punctAfter || spaceBefore || punctBefore);
      const closes = !spaceBefore && (!punctBefore || spaceAfter || punctAfter);
      if (opens && !closes) depth++;
      else if (closes && !opens) depth = Math.max(0, depth - 1);
      i = j;
    }
    if (depth > deepest) deepest = depth;
  }
  return deepest;
}

function isBlankOrEnd(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  return i >= text.length || c === 32 || c === 9 || c === 10 || c === 13;
}

/** The length of a list marker at `i` (`-`, `*`, `+`, `1.`, `1)` followed by a blank or the line's end), else 0. */
function listMarkerLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c === 45 || c === 42 || c === 43) return isBlankOrEnd(text, i + 1) ? 1 : 0;
  let j = i;
  while (j < text.length && j - i < 9 && text.charCodeAt(j) >= 48 && text.charCodeAt(j) <= 57) j++;
  if (j === i) return 0;
  const d = text.charCodeAt(j);
  return (d === 46 || d === 41) && isBlankOrEnd(text, j + 1) ? j + 1 - i : 0;
}

/**
 * The part that builds the rich HTML (`copyHtml.ts`, with the reading view's remark steps) is not in the start
 * bundle (bundle budget, review of issue 209): it loads once a person selects in an editor, or with the first
 * copy. A copy never waits for it and never fails on it: until it is there, and where it never loads, a copy
 * carries the HTML the editor gave before (`markdownToHtml`). Only other programs see the difference; the copy's
 * id, and with it the Markdown a paste in Plainva gets back, are the same either way, and nothing written into a
 * note depends on the part (Performance_Notes.md, "What is written never depends on whether a chunk has loaded").
 */
type CopyHtmlPart = typeof import("../lib/copyHtml");
let copyHtmlPart: CopyHtmlPart | null = null;
let copyHtmlLoading = false;
let loadCopyHtmlPart: () => Promise<CopyHtmlPart> = () => loadPart(() => import("../lib/copyHtml"));

/** Starts loading the rich HTML's part, once; a load that failed is tried again by the next call. */
export function prepareCopyHtml(): void {
  if (copyHtmlPart || copyHtmlLoading) return;
  copyHtmlLoading = true;
  loadCopyHtmlPart().then(
    (part) => {
      copyHtmlPart = part;
      copyHtmlLoading = false;
    },
    () => {
      copyHtmlLoading = false;
    },
  );
}

/** A selection in the editor is what comes before a copy: the rich HTML's part loads then, not at the start. */
export const prepareCopyHtmlOnSelection = EditorView.updateListener.of((update) => {
  if (!copyHtmlPart && update.selectionSet && update.state.selection.ranges.some((r) => !r.empty)) prepareCopyHtml();
});

/** The HTML of a copy for other programs (see `copyGetsRichHtml`). */
function copyHtmlOf(markdown: string): string {
  if (!copyHtmlPart) prepareCopyHtml();
  return copyHtmlPart && copyGetsRichHtml(markdown) ? copyHtmlPart.copyMarkdownToHtml(markdown) : markdownToHtml(markdown);
}

/**
 * What a copy puts on the clipboard: readable text, HTML naming the copy, and the copy to
 * remember. `plain` is the readable text as the editor's output filter gave it, where there is one.
 *
 * `html` is null where building it threw (a stack overflow on some deeply nested passages, review
 * 3, F1): then the copy is its readable text alone, as before #209, and is not remembered. A copy
 * never fails on its HTML.
 */
export function copyFormats(markdown: string, vault: string, linewise = false, plain = markdownToPlainText(markdown), lead = 0): { plain: string; html: string | null; copy: PlainvaCopy } {
  const copy: PlainvaCopy = { id: newCopyId(), markdown, plain, linewise, vault, at: copyNow(), ...(lead > 0 ? { lead } : {}) };
  let html: string | null;
  try {
    html = `<div ${COPY_ATTRIBUTE}="${copy.id}">${copyHtmlOf(markdown)}</div>`;
  } catch {
    html = null;
  }
  return { plain, html, copy };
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

function textOf(data: DataTransfer): ClipboardText {
  return { plain: data.getData("text/plain"), html: data.getData("text/html") };
}

/** What may stand in front of a heading's text on its line: blanks, quote marks, the heading's marks. */
const HEADING_PREFIX = /^[ \t>]*#{1,6}[ \t]+$/;

/**
 * Where a copy in the live preview begins: a selection made from the first letter the person sees
 * of a heading begins after its `## `, which no mouse can reach where the live preview hides them
 * (review 1, F9). When it starts there and reaches the end of that line, it takes the heading from
 * the line's start. Only where the marks are hidden while the selection stands (review 2, H3/H4),
 * which is in a reader: an editor that is not interactive (`isEditorInteractive`), the phone's read
 * mode or a desktop note that cannot be edited (a shared workspace read only, a note frozen while it
 * is moved), both set through `setEditable`; read from the state at the moment of the copy.
 * - not while editing: the lines a selection touches show their marks (`activeLineSet` in
 *   LivePreviewPlugin.ts), so the person sees the `## ` outside the selection, and a paste or a cut
 *   there takes exactly the selection;
 * - only on a line the syntax tree reads as an ATX heading whose marks end where the selection
 *   begins: a `# ` in code, math, HTML, front matter or a comment is text and shows;
 * - not in a stretch read as text (the marks show there, `withoutReadAsText`);
 * - with the view, only where its line draws nothing in front of the selection: the tree reads a
 *   `# ` in a block the parser does not know (`$$` math) as a heading, which the reader draws as a
 *   block of its own. Every copy, cut and drag passes its view; without one (a test of the rules
 *   above) the drawing is not asked.
 * A passage that ends inside the heading's line (a word of it) stays as selected.
 */
export function copyStart(state: EditorState, from: number, to: number, view?: EditorView): number {
  const line = state.doc.lineAt(from);
  if (from === line.from || to < line.to || isEditorInteractive(state)) return from;
  if (!HEADING_PREFIX.test(state.sliceDoc(line.from, from)) || readAsTextTouches(state, line.from, from)) return from;
  for (let node: SyntaxNode | null = treeThrough(state, line.to).resolveInner(from, -1); node; node = node.parent) {
    if (!/^ATXHeading[1-6]$/.test(node.name)) continue;
    // An ATX heading is one line, and `HEADING_PREFIX` put its marks in front of `from`.
    return !view || drawsNothingBefore(view, from) ? line.from : from;
  }
  return from;
}

/**
 * Where a copy of the view's main selection starts, as the editor's own copy decides it (`copyStart` with the view, so
 * marks that are drawn are never taken): for a bar or a menu that copies outside a `copy` event (the phone's selection
 * bar; review 3 of issue #209, F5/B1: without the view it took marks the line draws).
 */
export function selectionCopyStart(view: EditorView): number {
  const { from, to } = view.state.selection.main;
  return from < to ? copyStart(view.state, from, to, view) : from;
}

/** Whether the line of `pos` draws nothing in front of it, as a line of text (`.cm-line`) of the view. */
function drawsNothingBefore(view: EditorView, pos: number): boolean {
  try {
    const { node, offset } = view.domAtPos(pos);
    const line = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(".cm-line");
    if (!line || !view.contentDOM.contains(line)) return false;
    const range = document.createRange();
    range.setStart(line, 0);
    range.setEnd(node, offset);
    return range.toString().trim() === "";
  } catch {
    // Not drawn (outside the viewport): nothing is taken.
    return false;
  }
}

/**
 * What a copy takes, as CodeMirror reads it (`copiedRange` in @codemirror/view): the selections, or
 * the caret's lines. `live`: a selection is widened over a heading's hidden marks (`copyStart`).
 */
export function copiedRanges(state: EditorState, live = false, view?: EditorView): { markdown: string; ranges: { from: number; to: number }[]; linewise: boolean; lead: number } {
  const content: string[] = [];
  const ranges: { from: number; to: number }[] = [];
  const selected = state.selection.ranges.filter((range) => !range.empty);
  // One selection only: the marks a copy took stand at its start (`PlainvaCopy.lead`).
  const widen = live && selected.length === 1;
  for (const range of selected) {
    const from = widen ? copyStart(state, range.from, range.to, view) : range.from;
    content.push(state.sliceDoc(from, range.to));
    ranges.push({ from, to: range.to });
  }
  if (content.length > 0) return { markdown: content.join(state.lineBreak), ranges, linewise: false, lead: selected[0].from - ranges[0].from };
  let upto = -1;
  for (const { from } of state.selection.ranges) {
    const line = state.doc.lineAt(from);
    if (line.number > upto) {
      content.push(line.text);
      ranges.push({ from: line.from, to: Math.min(state.doc.length, line.to + 1) });
    }
    upto = line.number;
  }
  return { markdown: content.join(state.lineBreak), ranges, linewise: true, lead: 0 };
}

/**
 * The syntax tree read at least through `upto`. The editor's first parse has 20 ms and the rest
 * comes later, in idle time: until then `syntaxTree` hands out a tree that may end before the line
 * a copy or a paste asks about, and a heading there reads as no heading (a CI runner under load,
 * 28.12.: `$$`/`# m`/`$$` gave 5 for 3). The line is parsed first, within a bound; past it the
 * tree as it stands is the answer, as before.
 */
function treeThrough(state: EditorState, upto: number) {
  return ensureSyntaxTree(state, upto, PARSE_FOR_COPY_MS) ?? syntaxTree(state);
}
const PARSE_FOR_COPY_MS = 200;

/** Where a heading's marks make a heading: at a line's start, behind blanks, quote marks and list markers only. */
const HEADING_PLACE = /^(?:[ \t>]|(?:[-*+]|\d{1,9}[.)])[ \t])*$/;

/** Blocks whose lines are text as written: marks there are no heading (review 3, F2). */
const LITERAL_BLOCK = /^(?:FencedCode|CodeBlock|HTMLBlock|CommentBlock|FrontMatter)$/;

function inLiteralBlock(state: EditorState, pos: number): boolean {
  const tree = treeThrough(state, state.doc.lineAt(pos).to);
  for (const side of [-1, 1] as const) {
    for (let node: SyntaxNode | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (LITERAL_BLOCK.test(node.name)) return true;
    }
  }
  return false;
}

/**
 * Whether the marks a copy took (`marks`, e.g. `## ` or `> ## `) begin a heading where they are
 * written over `pos..to` (review 3, F2): only behind blanks, quote marks and list markers
 * (`HEADING_PLACE`), with nothing after `pos` on the line (else the line's text becomes the
 * heading, or a table's row falls out of its table), never in code, a fence, HTML, a comment or
 * front matter nor on a line an HTML block above would take in (`continuesHtmlBlock`), and marks that carry a quote only where no quote mark stands before (else the
 * quote doubles).
 */
function headingPlace(state: EditorState, { from: pos, to }: { from: number; to: number }, marks: string): boolean {
  const line = state.doc.lineAt(pos);
  const before = state.sliceDoc(line.from, pos);
  // What is written replaces `pos..to`: the rest of the line is what stands after it.
  if (!HEADING_PLACE.test(before) || state.sliceDoc(to, state.doc.lineAt(to).to).trim() !== "") return false;
  if (marks.includes(">") && before.includes(">")) return false;
  return !inLiteralBlock(state, pos) && !continuesHtmlBlock(state, line.number);
}

/**
 * Whether a line written on this line's place would belong to an HTML block that ends on the line before
 * it (review 4, F-C): an HTML block such as `<div>` runs until a blank line, so text written on the blank
 * line after its start joins it, and `## ` there stands as text inside the HTML.
 */
function continuesHtmlBlock(state: EditorState, lineNumber: number): boolean {
  if (lineNumber <= 1) return false;
  const above = state.doc.line(lineNumber - 1);
  if (above.text.trim() === "") return false;
  for (let node: SyntaxNode | null = treeThrough(state, above.to).resolveInner(above.to, -1); node; node = node.parent) {
    if (node.name === "HTMLBlock") return true;
  }
  return false;
}

/**
 * The Markdown a copy writes at these places: the marks it took (`lead`) only where every place
 * makes them a heading; elsewhere (inside a line, a table cell) the passage as selected (review 2).
 */
function markdownAt(copy: Pick<PlainvaCopy, "markdown" | "lead">, state: EditorState | null, places: readonly { from: number; to: number }[]): string {
  const lead = copy.lead ?? 0;
  if (lead <= 0) return copy.markdown;
  const marks = copy.markdown.slice(0, lead);
  return state && places.every((pos) => headingPlace(state, pos, marks)) ? copy.markdown : copy.markdown.slice(lead);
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
  const { markdown, ranges, linewise, lead } = copiedRanges(view.state, true, view);
  const plain = outputFiltered(view.state, markdown);
  // Nothing readable and not whole lines (a fence line, only a comment): the platform's own copy, as CodeMirror leaves it (F2).
  if (!plain && !linewise) return false;
  const formats = copyFormats(markdown, view.state.facet(editorCopyVault), linewise, plain, lead);
  data.clearData();
  data.setData("text/plain", formats.plain);
  if (formats.html !== null) {
    data.setData("text/html", formats.html);
    remember(formats.copy);
  }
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
  // As a copy: a passage begun at a heading's first letter takes the marks it does not show (`copyStart`).
  const from = copyStart(view.state, range.from, range.to, view);
  const markdown = view.state.sliceDoc(from, range.to);
  // The text CodeMirror gives the drag: the selection's, through the output filter.
  const plain = outputFiltered(view.state, view.state.sliceDoc(range.from, range.to));
  const formats = copyFormats(markdown, view.state.facet(editorCopyVault), false, plain, range.from - from);
  if (formats.html !== null) {
    data.setData("text/html", formats.html);
    remember(formats.copy, "drag");
  }
  return false;
}

/** The end of a drag, dropped or not: its passage is no longer remembered (review 2, F11). A drop reads it before this. */
export function dragEnded(): boolean {
  forgetDrag();
  return false;
}

/**
 * Insert a remembered copy where a paste goes: as CodeMirror's own paste does (`doPaste`) — what
 * the DOM holds is read first, the input filters see the text — line by line over as many
 * selections as the copy has lines, above the caret's line for a copy of whole lines, else over
 * the selection.
 */
export function insertCopy(view: EditorView, copy: Pick<PlainvaCopy, "markdown" | "linewise" | "lead">): void {
  readPendingInput(view);
  const places = view.state.selection.ranges.map((range) => (copy.linewise && range.empty ? { from: view.state.doc.lineAt(range.from).from, to: view.state.doc.lineAt(range.from).from } : { from: range.from, to: range.to }));
  const input = inputFiltered(view, markdownAt(copy, view.state, places));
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
  // A cell holds no heading: a copy's hidden marks stay out.
  const markdown = markdownAt(copy, null, []);
  if (typeof document.execCommand === "function" && document.execCommand("insertText", false, markdown)) return;
  field.setRangeText(markdown, field.selectionStart, field.selectionEnd, "end");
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
  const text = sameLines(data.plain);
  if (!text) return;
  readPendingInput(view);
  // Any other text as CodeMirror's own paste of a text puts it (issue 214, F7): input filters, a line into each selection.
  pasteTextIntoView(view, text);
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
  // Where CodeMirror's drop places it (`dropPos` in @codemirror/view: the point under the pointer).
  const at = view.posAtCoords({ x: event.clientX, y: event.clientY }, false);
  droppedCopy = { plain: sameLines(data.getData("text/plain")), markdown: markdownAt(copy, view.state, [{ from: at, to: at }]) };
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
 *
 * Never true for a copy that wrote nothing (review 4 of issue #209): the menu's copy may run a moment after the
 * click, and by then the editor may have left the page (another note opened) or the focus may stand elsewhere. Then
 * `execCommand` copies whatever the page has selected there, often nothing, and still says true. So an editor that
 * is no longer in the page copies nothing here (false: the menu writes the text it showed, as before #209, and a
 * cut deletes nothing), the command runs only while this editor holds the focus, and it counts only when its copy
 * event reached this editor and carried data.
 */
export async function copyFromView(view: EditorView, cut: boolean): Promise<boolean> {
  if (!view.dom.isConnected) return false;
  const vault = view.state.facet(editorCopyVault);
  view.focus();
  if (typeof document.execCommand === "function" && commandCopied(view, cut)) return true;
  // The source mode copies the Markdown as written (no filter there), the live preview its formats.
  const live = view.contentDOM.getAttribute("data-pv-live-preview") === "true";
  const { markdown, linewise, ranges, lead } = copiedRanges(view.state, live, view);
  if (!markdown) return false;
  const doc = view.state.doc;
  const formats = copyFormats(markdown, vault, linewise, outputFiltered(view.state, markdown), lead);
  // The source mode copies the Markdown itself and remembers nothing.
  await writeFormats(live ? formats : { plain: markdown, html: null });
  if (live && formats.html !== null) remember(formats.copy);
  if (cut && !view.state.readOnly && view.dom.isConnected) {
    // The clipboard API waited: the cut deletes what was copied, and only while the note is as it
    // was then; a selection moved meanwhile is not what was copied (review 2, F10). A note changed
    // meanwhile keeps its text, the copy is on the clipboard; so does a note closed meanwhile.
    readPendingInput(view);
    if (view.state.doc.eq(doc)) view.dispatch({ changes: ranges, scrollIntoView: true, userEvent: "delete.cut" });
  }
  return true;
}

/**
 * The platform's copy or cut command, run while this editor holds the focus: true only when its event reached this
 * editor and something went onto the clipboard — the editor's own copy (prevented, with data), or the platform's copy
 * of a selection the page holds (the editor left it to the platform, F2). A cut the platform made changed the note.
 */
function commandCopied(view: EditorView, cut: boolean): boolean {
  const doc = view.dom.ownerDocument;
  if (doc.activeElement !== view.contentDOM) return false;
  const type = cut ? "cut" : "copy";
  let wrote = false;
  const before = view.state.doc;
  const seen = (event: Event) => {
    if (!(event.target instanceof Node) || !view.contentDOM.contains(event.target)) return;
    const data = (event as ClipboardEvent).clipboardData;
    wrote = event.defaultPrevented ? (data?.types.length ?? 0) > 0 : String(doc.getSelection() ?? "") !== "";
  };
  // After the editor's own handlers, which stand on its content: the window hears the event last.
  const win = doc.defaultView ?? window;
  win.addEventListener(type, seen);
  let ran: boolean;
  try {
    ran = doc.execCommand(type);
  } finally {
    win.removeEventListener(type, seen);
  }
  return ran && (wrote || (cut && !view.state.doc.eq(before)));
}

/**
 * Write the formats through the clipboard API; a web view that refuses HTML there gets the text
 * (review 1, F5), and so does a copy without HTML.
 */
async function writeFormats(formats: { plain: string; html: string | null }): Promise<void> {
  const clipboard = navigator.clipboard;
  if (formats.html !== null && clipboard?.write && typeof ClipboardItem !== "undefined") {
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
  await clipboard.writeText(formats.plain);
}

/**
 * Copy a passage of a note through the clipboard API (the phone's selection bar): readable text,
 * the HTML and the copy's id, as the editor's own copy puts them.
 */
export async function writeNoteCopy(markdown: string, vault: string, lead = 0): Promise<void> {
  const formats = copyFormats(markdown, vault, false, markdownToPlainText(markdown), lead);
  await writeFormats(formats);
  if (formats.html !== null) remember(formats.copy);
}


/**
 * Tests: how the rich HTML's part loads (`null`: the app's own load) and whether it is there. `"loaded"` waits for
 * it, `"absent"` forgets it, so the next copy loads it anew through `load`.
 */
export async function setCopyHtmlPartForTests(state: "loaded" | "absent", load: (() => Promise<CopyHtmlPart>) | null = null): Promise<void> {
  loadCopyHtmlPart = load ?? (() => loadPart(() => import("../lib/copyHtml")));
  copyHtmlPart = null;
  copyHtmlLoading = false;
  if (state === "loaded") copyHtmlPart = await loadCopyHtmlPart();
}
