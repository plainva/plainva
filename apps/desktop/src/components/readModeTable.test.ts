// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, readDrawnSelection, SELECTION_HANDLE_CLEARANCE, type EditorSessionDeps } from "@plainva/ui";
import { forceFullParse } from "../test-parse";
import "@plainva/ui/i18n";

/**
 * Tables in read mode (GitHub issue 118, plan Rückmeldungen 05.11., P5). On
 * Android a long press in a cell of a note in read mode opened "Edit table"
 * instead of selecting text, and after Back the table stood there as raw
 * Markdown: the press had put the selection into the table, and the table
 * showed its source wherever the selection was — read mode or not. In read
 * mode a press now stays with the system, and nothing the selection does
 * turns a table, an embed or a diagram back into its source. One widget for
 * both shells (`LivePreviewPlugin.ts`).
 */

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const w = window as unknown as {
    requestAnimationFrame?: (cb: (t: number) => void) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  if (!w.requestAnimationFrame) {
    w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
    w.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

const fakeI18n = { t: (k: string) => k, language: "en" } as unknown as I18nInstance;

function deps(): EditorSessionDeps {
  return {
    queryService: null,
    vaultContext: null,
    onOpenPath: undefined,
    openWikiTarget: vi.fn(),
    openExternalUrl: vi.fn(),
    handlePaste: () => false,
    handleDrop: () => false,
    onDocChanged: vi.fn(),
    onSelectionToolbar: vi.fn(),
    onSelectionStats: vi.fn(),
    onPickIcon: vi.fn(),
    onPickColor: vi.fn(),
    readBinaryFile: async () => new Uint8Array(),
    buildNoteEmbedExtension: (_ctx, isLive) => buildNoteEmbedCoreExtension({ render: (container) => { container.textContent = "embedded"; return () => {}; } }, isLive),
  };
}

const DOC = "Intro\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n![[Other]]\n\nAfter";

function session(editable: boolean) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const s = createEditorSession({
    parent,
    doc: DOC,
    mode: "live",
    vaultPath: "",
    i18n: fakeI18n,
    headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" },
    deps: { current: deps() },
    editable,
  });
  forceFullParse(s.view, DOC.length);
  return s;
}

const cell = (s: ReturnType<typeof session>) => s.view.dom.querySelector<HTMLTableCellElement>(".cm-md-table tbody td");

function pressAndHold(target: HTMLElement): { menus: number; prevented: boolean } {
  let menus = 0;
  const count = () => { menus++; };
  window.addEventListener("plainva-open-table-menu", count);
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
  target.dispatchEvent(event);
  window.removeEventListener("plainva-open-table-menu", count);
  return { menus, prevented: event.defaultPrevented };
}

describe("a table in read mode", () => {
  it("leaves a long press in a cell to the system: no table menu, the text can be selected", () => {
    const s = session(false);
    try {
      expect(cell(s)).toBeTruthy();
      expect(pressAndHold(cell(s)!)).toEqual({ menus: 0, prevented: false });
      // Nor does a tap open the cell's field.
      cell(s)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      expect(cell(s)!.querySelector("textarea")).toBeNull();
    } finally {
      s.destroy();
      document.body.innerHTML = "";
    }
  });

  it("stays rendered, and the embed with it, wherever the selection goes", () => {
    const s = session(false);
    try {
      const tableAt = DOC.indexOf("| 1 |") + 2;
      const embedAt = DOC.indexOf("![[Other]]") + 3;
      // What a long press and the Back after it leave: a selection inside the table.
      s.view.dispatch({ selection: { anchor: tableAt, head: tableAt + 1 } });
      expect(s.view.dom.querySelector(".cm-md-table"), "the table").toBeTruthy();
      expect(s.view.dom.textContent).not.toContain("| 1 |");
      s.view.dispatch({ selection: { anchor: embedAt } });
      expect(s.view.dom.textContent).not.toContain("![[Other]]");
      expect(s.view.dom.textContent).toContain("embedded");
    } finally {
      s.destroy();
      document.body.innerHTML = "";
    }
  });

  it("shows its source again once the note is being edited, where the caret is", () => {
    const s = session(false);
    try {
      const tableAt = DOC.indexOf("| 1 |") + 2;
      s.view.dispatch({ selection: { anchor: tableAt } });
      expect(s.view.dom.querySelector(".cm-md-table")).toBeTruthy();
      s.setEditable(true);
      expect(s.view.dom.querySelector(".cm-md-table"), "the caret in the table reveals it").toBeNull();
      expect(s.view.dom.textContent).toContain("| 1 |");
      s.setEditable(false);
      expect(s.view.dom.querySelector(".cm-md-table"), "back to read mode").toBeTruthy();
    } finally {
      s.destroy();
      document.body.innerHTML = "";
    }
  });
});

describe("a table being edited", () => {
  it("keeps its table menu on a long press or right-click", () => {
    const s = session(true);
    try {
      expect(pressAndHold(cell(s)!)).toEqual({ menus: 1, prevented: true });
    } finally {
      s.destroy();
      document.body.innerHTML = "";
    }
  });
});

/**
 * Copying a selection in drawn content (GitHub issue 118, 26.11., Android
 * 0.9.0): the text in a cell was selected, but the reader's bar with Copy never
 * came, because CodeMirror does not take a selection inside a widget as its
 * own and the bar followed only CodeMirror's. `readDrawnSelection` is what the
 * phone's reader now follows as well (apps/mobile/src/EditorHost.tsx).
 */
describe("a selection in drawn content in read mode", () => {
  const select = (node: Node, from: number, to: number) => {
    const range = document.createRange();
    range.setStart(node, from);
    range.setEnd(node, to);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  };
  const box = { top: 120, left: 10, right: 60, bottom: 140, width: 50, height: 20, x: 10, y: 120, toJSON() { return this; } } as DOMRect;
  // CodeMirror marks a widget through the `contentEditable` property, which a
  // browser reflects into the attribute and jsdom does not implement.
  const native = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "contentEditable");
  beforeAll(() => {
    if (native) return;
    Object.defineProperty(HTMLElement.prototype, "contentEditable", {
      configurable: true,
      get(this: HTMLElement) { return this.getAttribute("contenteditable") ?? "inherit"; },
      set(this: HTMLElement, value: string) { this.setAttribute("contenteditable", value); },
    });
  });
  afterAll(() => {
    if (!native) delete (HTMLElement.prototype as { contentEditable?: string }).contentEditable;
  });

  it("is found in a table cell and in an embedded note, with the text that is shown", () => {
    const s = session(false);
    const before = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = () => box;
    try {
      const text = cell(s)!.firstChild!;
      expect(text.textContent).toBe("1");
      select(text, 0, 1);
      // CodeMirror holds no selection of its own for it: this was the bug.
      expect(s.view.state.selection.main.empty).toBe(true);
      const drawn = readDrawnSelection(s.view.contentDOM);
      expect(drawn?.text).toBe("1");
      // Below the selection, past its handles: the system's menu stands above.
      expect(drawn?.position.above).toBe(false);
      expect(drawn?.position.getAnchor?.()).toEqual({ left: 10, top: 120, bottom: 140 + SELECTION_HANDLE_CLEARANCE });

      const embedded = [...s.view.contentDOM.querySelectorAll("*")].find((el) => el.childNodes.length === 1 && el.textContent === "embedded")!;
      select(embedded.firstChild!, 0, 5);
      expect(readDrawnSelection(s.view.contentDOM)?.text).toBe("embed");
    } finally {
      Range.prototype.getBoundingClientRect = before;
      window.getSelection()?.removeAllRanges();
      s.destroy();
      document.body.innerHTML = "";
    }
  });

  it("is held by the widget in read mode, so CodeMirror does not write its own selection over it", () => {
    const s = session(false);
    try {
      const table = s.view.contentDOM.querySelector<HTMLElement>(".cm-md-table")!.closest<HTMLElement>('[contenteditable="false"]')!;
      expect(table).toBeTruthy();
      cell(s)!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(document.activeElement, "the press focuses the widget").toBe(table);
      expect(s.view.hasFocus).toBe(false);
      // A selection in it outlives an update of the view.
      select(cell(s)!.firstChild!, 0, 1);
      s.view.dispatch({ selection: { anchor: 0 } });
      expect(window.getSelection()!.toString()).toBe("1");
      // Editing takes the mark away: a press focuses the editor as before.
      s.setEditable(true);
      expect(s.view.contentDOM.querySelector("[data-pv-drawn-focus]")).toBeNull();
    } finally {
      window.getSelection()?.removeAllRanges();
      s.destroy();
      document.body.innerHTML = "";
    }
  });

  it("leaves a press while editing to CodeMirror", () => {
    const s = session(true);
    try {
      const embed = [...s.view.contentDOM.querySelectorAll<HTMLElement>("*")].find((el) => el.childNodes.length === 1 && el.textContent === "embedded")!;
      embed.dispatchEvent(new Event("pointerdown", { bubbles: true }));
      expect(s.view.contentDOM.querySelector("[data-pv-drawn-focus]")).toBeNull();
    } finally {
      s.destroy();
      document.body.innerHTML = "";
    }
  });

  it("is not a selection of text CodeMirror lays out, nor a collapsed one, nor one outside the editor", () => {
    const s = session(false);
    const before = Range.prototype.getBoundingClientRect;
    Range.prototype.getBoundingClientRect = () => box;
    try {
      const intro = [...s.view.contentDOM.querySelectorAll(".cm-line")].find((el) => el.textContent === "Intro")!;
      select(intro.firstChild!, 0, 5);
      expect(readDrawnSelection(s.view.contentDOM)).toBeNull();
      select(cell(s)!.firstChild!, 0, 0);
      expect(readDrawnSelection(s.view.contentDOM)).toBeNull();
      const outside = document.createElement("p");
      outside.textContent = "outside";
      document.body.appendChild(outside);
      select(outside.firstChild!, 0, 3);
      expect(readDrawnSelection(s.view.contentDOM)).toBeNull();
    } finally {
      Range.prototype.getBoundingClientRect = before;
      window.getSelection()?.removeAllRanges();
      s.destroy();
      document.body.innerHTML = "";
    }
  });
});
