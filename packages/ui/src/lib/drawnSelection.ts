import type { SelectionToolbarPosition } from "../components/SelectionToolbar";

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
/**
 * Room below a touch selection for the platform's selection handles: the bar
 * of the reader and of the editor stands below the selection on touch, where
 * the system's own menu (above it) does not lie over it (GitHub issue 118).
 */
export const SELECTION_HANDLE_CLEARANCE = 28;

/**
 * Room above a touch selection for the platform's menu (Android's text
 * toolbar, about 48 dp, the iOS callout). Where there is no room below, the
 * touch bar stands above that menu, not on it (review of 02.12., G2: at the
 * bottom of the screen the bar went back above the selection, where the
 * system's menu lies).
 */
export const SELECTION_MENU_CLEARANCE = 56;

/** The anchor of a touch bar: the bottom past the selection handles, the top past the system's menu. */
export function touchSelectionAnchor(box: { left: number; top: number; bottom: number }) {
  return { left: box.left, top: box.top - SELECTION_MENU_CLEARANCE, bottom: box.bottom + SELECTION_HANDLE_CLEARANCE };
}

export interface DrawnSelection {
  /** The text shown selected, read when it is needed (copying), not on every change. */
  readText: () => string;
  position: SelectionToolbarPosition;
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

/** The box of a selection: from its first line to its last. */
function selectionBox(selection: Selection): { left: number; top: number; bottom: number } | null {
  if (selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const lines = range.getClientRects();
  const whole = range.getBoundingClientRect();
  const first = lines[0] ?? whole, last = lines[lines.length - 1] ?? whole;
  if (whole.width === 0 && whole.height === 0) return null;
  return { left: first.left, top: first.top, bottom: Math.max(last.bottom, first.bottom) };
}

export function readDrawnSelection(content: HTMLElement, selection: Selection | null = content.ownerDocument.getSelection()): DrawnSelection | null {
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const { anchorNode, focusNode } = selection;
  if (!anchorNode || !focusNode || !content.contains(anchorNode) || !content.contains(focusNode)) return null;
  if (!insideWidget(content, anchorNode) && !insideWidget(content, focusNode)) return null;
  if (!selection.toString().trim()) return null;
  const box = selectionBox(selection);
  if (!box) return null;
  const first = touchSelectionAnchor(box);
  const range = selection.getRangeAt(0).cloneRange();
  return {
    readText: () => visibleRangeText(range, content),
    // Below the selection, as every touch bar (see touchSelectionAnchor).
    position: {
      x: first.left,
      y: first.bottom + 8,
      above: false,
      getAnchor: () => {
        const live = content.ownerDocument.getSelection();
        if (!live || live.isCollapsed || !live.anchorNode || !content.contains(live.anchorNode)) return null;
        const current = selectionBox(live);
        return current ? touchSelectionAnchor(current) : null;
      },
    },
  };
}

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
  const read = () => {
    frame = 0;
    if (stopped) return;
    const content = getContent();
    onChange(content ? readDrawnSelection(content) : null);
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
