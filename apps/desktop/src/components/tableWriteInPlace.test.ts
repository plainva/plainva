// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, type EditorSessionDeps } from "@plainva/ui";
import { forceFullParse } from "../test-parse";
import "@plainva/ui/i18n";

/**
 * A table written from its cell field stays where it stands (the drawn
 * table's writer in LivePreviewPlugin.ts, shared by both shells; the row and
 * column menus of Editor.tsx and EditorHost.tsx write through the same
 * `serializeTableInPlace`). Until now every write put each line of the table
 * at the start of the line, and a table in a list item fell out of it.
 */

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number; cancelAnimationFrame?: (id: number) => void };
  if (!w.requestAnimationFrame) {
    w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
    w.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

const fakeI18n = { t: (k: string) => k, language: "en" } as unknown as I18nInstance;

function deps(): EditorSessionDeps {
  return {
    queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
    handlePaste: () => false, handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
    onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(),
    buildNoteEmbedExtension: (_ctx, isLive) => buildNoteEmbedCoreExtension({ render: (c) => { c.textContent = "e"; return () => {}; } }, isLive),
  };
}

function session(doc: string) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const s = createEditorSession({
    parent, doc, mode: "live", vaultPath: "", i18n: fakeI18n,
    headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" },
    deps: { current: deps() }, editable: true, touchInput: false,
  });
  forceFullParse(s.view, doc.length);
  return s;
}

/** Opens the body cell (row, col) of the first drawn table, types `text`, presses Enter. */
async function writeCell(s: ReturnType<typeof session>, row: number, col: number, text: string) {
  const table = s.view.dom.querySelector<HTMLTableElement>("table.cm-md-table");
  expect(table, "the table is drawn").toBeTruthy();
  table!.tBodies[0].rows[row].cells[col].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  const field = s.view.dom.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input")!;
  expect(field).toBeTruthy();
  field.value = text;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await new Promise((r) => setTimeout(r, 0));
}

describe("a table written from its cell field stays where it stands", () => {
  it("in a list item: the table stays in it, only the cell's row changes", async () => {
    const doc = "Intro\n\n- Einkauf\n\n  | Ware | Preis |\n  | ------- | --- |\n  | Brot | 3 |\n  | Milch | 2 |\n\nEnde\n";
    const s = session(doc);
    try {
      await writeCell(s, 0, 1, "4");
      expect(s.view.state.doc.toString()).toBe(doc.replace("| Brot | 3 |", "| Brot | 4 |"));
      // A second write keeps it there.
      forceFullParse(s.view, s.view.state.doc.length);
      await writeCell(s, 1, 0, "Hafermilch");
      expect(s.view.state.doc.toString()).toBe(doc.replace("| Brot | 3 |", "| Brot | 4 |").replace("| Milch | 2 |", "| Hafermilch | 2 |"));
    } finally {
      s.destroy();
    }
  });

  it("in a numbered list item indented with a tab", async () => {
    const doc = "1. Woche\n\n\t| Tag | Std |\n\t| --- | --- |\n\t| Mo | 8 |\n";
    const s = session(doc);
    try {
      await writeCell(s, 0, 1, "6");
      expect(s.view.state.doc.toString()).toBe(doc.replace("| Mo | 8 |", "| Mo | 6 |"));
    } finally {
      s.destroy();
    }
  });
});
