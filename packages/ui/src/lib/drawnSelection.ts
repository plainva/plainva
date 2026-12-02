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

/** The visible box of a selection: its first line box, else its whole box. */
function selectionBox(selection: Selection): DOMRect | null {
  if (selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const first = range.getClientRects()[0];
  const box = first ?? range.getBoundingClientRect();
  return box.width === 0 && box.height === 0 ? null : box;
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
  const above = box.top > 56;
  return {
    text,
    position: {
      x: box.left,
      y: above ? box.top - 8 : box.bottom + 8,
      above,
      getAnchor: () => {
        const live = content.ownerDocument.getSelection();
        if (!live || live.isCollapsed || !live.anchorNode || !content.contains(live.anchorNode)) return null;
        const current = selectionBox(live);
        if (!current) return null;
        return { left: current.left, top: current.top, bottom: current.bottom };
      },
    },
  };
}
