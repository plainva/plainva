// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { readDrawnSelection, readerCopyText, touchSelectionAnchor, visibleRangeText, watchDrawnSelection, widgetRoot, SELECTION_HANDLE_CLEARANCE, SELECTION_MENU_CLEARANCE } from "@plainva/ui";

/**
 * A selection that touches drawn content in the phone's reader (GitHub issue
 * 118; review of 02.12., F1–F3, F7). The editor's content is modelled by hand:
 * an element with "widgets" CodeMirror marks `contenteditable="false"`.
 */

function content(): { root: HTMLElement; widget: HTMLElement; inner: HTMLElement; text: HTMLElement } {
  const root = document.createElement("div");
  root.setAttribute("contenteditable", "true");
  const text = document.createElement("div");
  text.className = "cm-line";
  text.textContent = "Intro line";
  const widget = document.createElement("div");
  widget.setAttribute("contenteditable", "false");
  const inner = document.createElement("span");
  inner.setAttribute("contenteditable", "false");
  inner.textContent = "Brot laib";
  widget.appendChild(inner);
  root.append(text, widget);
  document.body.appendChild(root);
  return { root, widget, inner, text };
}

function select(startNode: Node, startOffset: number, endNode: Node, endOffset: number) {
  const range = document.createRange();
  range.setStart(startNode, startOffset);
  range.setEnd(endNode, endOffset);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
}

const rect = (left: number, top: number, bottom: number) => ({ left, top, bottom, right: left + 40, width: 40, height: bottom - top, x: left, y: top, toJSON() { return this; } }) as DOMRect;

function mockBoxes(lines: DOMRect[], whole: DOMRect) {
  // jsdom lays nothing out and has no getClientRects on a range.
  const proto = Range.prototype as unknown as Record<string, unknown>;
  const before = { rects: proto.getClientRects, box: proto.getBoundingClientRect };
  proto.getClientRects = () => Object.assign([...lines], { item: (i: number) => lines[i] ?? null });
  proto.getBoundingClientRect = () => whole;
  return () => { proto.getClientRects = before.rects; proto.getBoundingClientRect = before.box; };
}

beforeAll(() => {
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number; cancelAnimationFrame?: (id: number) => void };
  if (!w.requestAnimationFrame) {
    w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
    w.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
});

afterEach(() => {
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
});

describe("readDrawnSelection", () => {
  it("finds a selection inside a widget, with its visible text", () => {
    const restore = mockBoxes([rect(10, 100, 120)], rect(10, 100, 120));
    try {
      const { root, inner } = content();
      select(inner.firstChild!, 0, inner.firstChild!, 4);
      const drawn = readDrawnSelection(root);
      expect(drawn?.readText()).toBe("Brot");
      expect(drawn?.position.above).toBe(false);
    } finally { restore(); }
  });

  it("finds a selection with only one end in a widget (F3), either way round", () => {
    const restore = mockBoxes([rect(10, 100, 120)], rect(10, 100, 120));
    try {
      const { root, inner, text } = content();
      select(text.firstChild!, 0, inner.firstChild!, 4);
      expect(readDrawnSelection(root)?.readText()).toContain("Brot");
      // From the widget into the text: an anchor after the focus.
      const selection = window.getSelection()!;
      selection.setBaseAndExtent(inner.firstChild!, 4, text.firstChild!, 0);
      expect(readDrawnSelection(root)).not.toBeNull();
    } finally { restore(); }
  });

  it("is nothing for laid-out text, a collapsed or blank selection, or one outside the content", () => {
    const restore = mockBoxes([rect(10, 100, 120)], rect(10, 100, 120));
    try {
      const { root, inner, text } = content();
      select(text.firstChild!, 0, text.firstChild!, 5);
      expect(readDrawnSelection(root), "text only").toBeNull();
      select(inner.firstChild!, 2, inner.firstChild!, 2);
      expect(readDrawnSelection(root), "collapsed").toBeNull();
      select(inner.firstChild!, 4, inner.firstChild!, 5);
      expect(window.getSelection()!.toString()).toBe(" ");
      expect(readDrawnSelection(root), "only a space").toBeNull();
      const outside = document.createElement("p");
      outside.textContent = "outside";
      document.body.appendChild(outside);
      select(outside.firstChild!, 0, outside.firstChild!, 3);
      expect(readDrawnSelection(root), "outside").toBeNull();
    } finally { restore(); }
  });

  it("stands below the selection: left and top from its first line, bottom from its last, past the handles", () => {
    const restore = mockBoxes([rect(30, 100, 120), rect(5, 120, 140)], rect(5, 100, 140));
    try {
      const { root, inner } = content();
      select(inner.firstChild!, 0, inner.firstChild!, 9);
      const anchor = readDrawnSelection(root)?.position.getAnchor?.();
      expect(anchor).toEqual({ left: 30, top: 100 - SELECTION_MENU_CLEARANCE, bottom: 140 + SELECTION_HANDLE_CLEARANCE });
      expect(touchSelectionAnchor({ left: 1, top: 2, bottom: 3 })).toEqual({ left: 1, top: 2 - SELECTION_MENU_CLEARANCE, bottom: 3 + SELECTION_HANDLE_CLEARANCE });
    } finally { restore(); }
  });

  it("lets its anchor go once the selection has left the content", () => {
    const restore = mockBoxes([rect(10, 100, 120)], rect(10, 100, 120));
    try {
      const { root, inner } = content();
      select(inner.firstChild!, 0, inner.firstChild!, 4);
      const drawn = readDrawnSelection(root)!;
      const outside = document.createElement("p");
      outside.textContent = "outside";
      document.body.appendChild(outside);
      select(outside.firstChild!, 0, outside.firstChild!, 3);
      expect(drawn.position.getAnchor?.()).toBeNull();
    } finally { restore(); }
  });
});

describe("visibleRangeText", () => {
  it("leaves out what only assistive technology reads (F2: a formula's MathML)", () => {
    const { root, widget } = content();
    widget.innerHTML = '<span class="katex"><span class="katex-mathml">x2+y</span><span class="katex-html" aria-hidden="true">x<sup>2</sup>+y</span></span>';
    const range = document.createRange();
    range.selectNodeContents(widget);
    expect(root.contains(widget)).toBe(true);
    // jsdom lays nothing out: the text content stands in for innerText.
    expect(visibleRangeText(range).replace(/\s+/g, "")).toBe("x2+y");
    expect(document.body.querySelectorAll(".pv-sr-only")).toHaveLength(0);
  });
});

describe("widgetRoot", () => {
  it("is the outermost widget around a node", () => {
    const { root, widget, inner, text } = content();
    expect(widgetRoot(root, inner.firstChild)).toBe(widget);
    expect(widgetRoot(root, text.firstChild)).toBeNull();
  });
});

describe("watchDrawnSelection", () => {
  it("reads on a selection change and on refresh, once a frame, and stops listening when stopped", async () => {
    const restore = mockBoxes([rect(10, 100, 120)], rect(10, 100, 120));
    try {
      const { root, inner } = content();
      const seen: (string | null)[] = [];
      const watcher = watchDrawnSelection(() => root, (drawn) => seen.push(drawn ? drawn.readText() : null));
      const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      select(inner.firstChild!, 0, inner.firstChild!, 4);
      document.dispatchEvent(new Event("selectionchange"));
      document.dispatchEvent(new Event("selectionchange"));
      await frame();
      expect(seen).toEqual(["Brot"]);
      // The widget is rebuilt under the selection: no selectionchange, a refresh.
      inner.remove();
      window.getSelection()!.removeAllRanges();
      watcher.refresh();
      await frame();
      expect(seen).toEqual(["Brot", null]);
      watcher.stop();
      document.dispatchEvent(new Event("selectionchange"));
      watcher.refresh();
      await frame();
      expect(seen).toEqual(["Brot", null]);
    } finally { restore(); }
  });
});

describe("readerCopyText", () => {
  const drawn = { readText: () => "shown", position: { x: 0, y: 0, above: false } };
  it("copies the shown text of a drawn selection, a source selection only while the bar stands over it", () => {
    expect(readerCopyText({ drawn, barOverSource: true, sourceText: "source" })).toBe("shown");
    expect(readerCopyText({ drawn: null, barOverSource: true, sourceText: "source" })).toBe("source");
    // A bar raised for drawn content whose selection is gone: nothing, never the unseen source (F1).
    expect(readerCopyText({ drawn: null, barOverSource: false, sourceText: "source" })).toBeNull();
    expect(readerCopyText({ drawn: null, barOverSource: true, sourceText: null })).toBeNull();
  });
});

describe("the touch anchor", () => {
  it("reaches 28 px below the selection for the handles and 56 px above it for the system's menu (G2)", () => {
    expect(touchSelectionAnchor({ left: 0, top: 100, bottom: 120 })).toEqual({ left: 0, top: 44, bottom: 148 });
  });
});

describe("visibleRangeText inside the content", () => {
  it("reads block by block, keeps runs of spaces and indentation, and joins the blocks with one break each (point 3)", () => {
    const root = document.createElement("div");
    root.innerHTML = '<div class="cm-line">Ende  mit   drei</div><div class="cm-line"><br></div><div class="cm-line">    eingerückt</div>';
    document.body.appendChild(root);
    const range = document.createRange();
    range.setStart(root.children[0].firstChild!, 0);
    range.setEnd(root.children[2].firstChild!, 14);
    expect(visibleRangeText(range, root)).toBe("Ende  mit   drei\n\n    eingerückt");
  });
});
