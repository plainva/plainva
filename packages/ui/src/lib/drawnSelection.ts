import type { SelectionToolbarPosition } from "../components/SelectionToolbar";

/**
 * A selection inside content the editor DRAWS rather than lays out as text
 * (GitHub issue 118, 26.11.): a table cell, an embedded note, a formula, a
 * task query — any CodeMirror widget. CodeMirror never turns such a DOM
 * selection into a selection of its own, so the reader's selection bar, which
 * follows CodeMirror's selection, did not appear, while the reader still
 * cancelled the system's callout. The text was selected and could not be
 * copied.
 *
 * CodeMirror marks every widget it mounts with `contenteditable="false"`; a
 * selection whose both ends lie inside such elements, within the editor's
 * content, is a selection in drawn content. (One that starts in text reaches
 * CodeMirror as a range of the source and keeps that way.) The text is the
 * browser's own reading of the selection — what the system's Copy would have
 * taken.
 */
/**
 * Room below a touch selection for the platform's selection handles: the bar
 * of the reader and of the editor stands below the selection on touch, where
 * the system's own menu (above it) does not lie over it (GitHub issue 118).
 */
export const SELECTION_HANDLE_CLEARANCE = 28;

/** The anchor of a touch bar: the bottom moved past the selection handles. */
export function touchSelectionAnchor(box: { left: number; top: number; bottom: number }) {
  return { left: box.left, top: box.top, bottom: box.bottom + SELECTION_HANDLE_CLEARANCE };
}

export interface DrawnSelection {
  text: string;
  position: SelectionToolbarPosition;
}

function insideWidget(content: HTMLElement, node: Node | null): boolean {
  if (!node || !content.contains(node)) return false;
  const element = node instanceof Element ? node : node.parentElement;
  const widget = element?.closest('[contenteditable="false"]');
  return !!widget && widget !== content && content.contains(widget);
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
  if (!insideWidget(content, anchorNode) || !insideWidget(content, focusNode)) return null;
  const text = selection.toString();
  if (!text.trim()) return null;
  const box = selectionBox(selection);
  if (!box) return null;
  const first = touchSelectionAnchor(box);
  return {
    text,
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
