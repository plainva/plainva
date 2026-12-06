/**
 * A selection that touches content the editor DRAWS rather than lays out as
 * text (GitHub issue 118, 26.11.): a table cell, an embedded note, a formula,
 * a task query — any CodeMirror widget. CodeMirror never turns a DOM selection
 * inside a widget into a selection of its own, so the reader's selection bar,
 * which followed CodeMirror's selection, did not appear, while the reader
 * still cancelled the system's callout. The text was selected and could not
 * be copied.
 *
 * CodeMirror marks every widget it mounts with `contenteditable="false"`; a
 * selection within the editor's content with at least one end inside such an
 * element touches drawn content (review of 02.12., F3: a selection from a cell
 * into the text after it is one too). What it copies is what is shown
 * selected, without the parts only assistive technology reads (F2: a formula
 * carries its MathML twice).
 */
export interface DrawnSelection {
  /** The text shown selected, read when it is needed (copying), not on every change. */
  readText: () => string;
  /** The selected range, as it stood when it was read. */
  range: Range;
}

/** Subtrees that are in the page for assistive technology only, never shown. */
const ASSISTIVE_ONLY = ".katex-mathml, .pv-sr-only, [hidden], script, style, template";

function insideWidget(content: HTMLElement, node: Node | null): boolean {
  if (!node || !content.contains(node)) return false;
  const element = node instanceof Element ? node : node.parentElement;
  const widget = element?.closest('[contenteditable="false"]');
  return !!widget && widget !== content && content.contains(widget);
}

/** The rendered text of one range: assistive-only subtrees left out, white space as `whiteSpace` lays it out. */
function renderedText(range: Range, whiteSpace: string): string {
  const doc = range.startContainer.ownerDocument;
  if (!doc?.body) return range.toString();
  const fragment = range.cloneContents();
  for (const hidden of fragment.querySelectorAll(ASSISTIVE_ONLY)) hidden.remove();
  const host = doc.createElement("div");
  // Laid out (innerText needs it), never seen; white space as in the content.
  host.className = "pv-sr-only";
  host.style.whiteSpace = whiteSpace;
  host.appendChild(fragment);
  doc.body.appendChild(host);
  try {
    const rendered = host.innerText;
    return typeof rendered === "string" ? rendered : host.textContent ?? "";
  } finally {
    host.remove();
  }
}

/**
 * The text a range shows. Inside the editor's content it is read block by
 * block (a line, a table, an embed), each with the content's own white
 * space, and the blocks are joined by one line break each, as they stand on
 * screen: runs of spaces and indentation stay, and no line break appears that
 * is not there (review of the follow-up, 03.12., point 3).
 */
export function visibleRangeText(range: Range, content?: HTMLElement): string {
  const whiteSpace = content && content.ownerDocument.defaultView ? content.ownerDocument.defaultView.getComputedStyle(content).whiteSpace || "pre-wrap" : "pre-wrap";
  const blocks = content ? [...content.children].filter((block) => range.intersectsNode(block)) : [];
  if (!blocks.length) return renderedText(range, whiteSpace);
  return blocks.map((block) => {
    const part = content!.ownerDocument.createRange();
    part.selectNodeContents(block);
    if (block.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
    if (block.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
    // A block's own closing break (an empty line's <br>, a table's last row) is the join.
    return renderedText(part, whiteSpace).replace(/\n$/, "");
  }).join("\n");
}

/**
 * What the reader's Copy takes (review of the follow-up, 03.12., point 2): the
 * shown text of a selection that touches drawn content; else the source
 * selection, but only while the bar stands over it — a bar raised for drawn
 * content whose selection is gone copies nothing, never a source selection it
 * does not show.
 */
export function readerCopyText(a: { drawn: DrawnSelection | null; barOverSource: boolean; sourceText: string | null }): string | null {
  if (a.drawn) return a.drawn.readText();
  if (!a.barOverSource || !a.sourceText) return null;
  return a.sourceText;
}

export function readDrawnSelection(content: HTMLElement, selection: Selection | null = content.ownerDocument.getSelection()): DrawnSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const { anchorNode, focusNode } = selection;
  if (!anchorNode || !focusNode || !content.contains(anchorNode) || !content.contains(focusNode)) return null;
  if (!insideWidget(content, anchorNode) && !insideWidget(content, focusNode)) return null;
  if (!selection.toString().trim()) return null;
  const range = selection.getRangeAt(0).cloneRange();
  return { range, readText: () => visibleRangeText(range, content) };
}

const sameRange = (a: Range, b: Range) =>
  a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset;

/**
 * Follows the drawn selection of an editor's content: on every selection
 * change, and on every `refresh()` — the shell calls it on each update of the
 * view, because a widget rebuilt under a selection (the note changed) removes
 * the selection without a `selectionchange` in Chromium (review of 02.12.,
 * F1). Reads once a frame.
 */
export function watchDrawnSelection(getContent: () => HTMLElement | null, onChange: (selection: DrawnSelection | null) => void, doc: Document = document): { refresh: () => void; stop: () => void } {
  let frame = 0;
  let stopped = false;
  let last: DrawnSelection | null = null;
  const read = () => {
    frame = 0;
    if (stopped) return;
    const content = getContent();
    const next = content ? readDrawnSelection(content) : null;
    // Reported when it changes, not on every update of the view.
    if (next === last || next && last && sameRange(next.range, last.range)) return;
    last = next;
    onChange(next);
  };
  const refresh = () => { if (!frame && !stopped) frame = requestAnimationFrame(read); };
  doc.addEventListener("selectionchange", refresh);
  return {
    refresh,
    stop: () => {
      stopped = true;
      doc.removeEventListener("selectionchange", refresh);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}
