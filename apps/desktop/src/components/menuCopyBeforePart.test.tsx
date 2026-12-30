// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { i18n as I18nInstance } from "i18next";
import { EditorSelection } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { COPY_ATTRIBUTE, createEditorSession, editorMenuReady, findEditable, readOnlyEditorAt, type EditorSession, type EditorSessionDeps } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";
import { ContextMenuHost } from "./ContextMenuHost";
import { closeContextMenu, openContextMenu } from "../services/contextMenuStore";
import { initWebviewHardening, resetWebviewHardeningForTests } from "../services/webviewHardening";

/**
 * The menu's Copy and Cut over a note's editor, before and after the menu's part (`codeMirrorSelectAll`) is there
 * (review 4 of issue #209, F-G), and over a note read only (review 3, F3).
 *
 * F-G, measured on 27.12.2026 in Playwright's WebKit 27.2 and Chromium 160, after a click: `execCommand("copy")`
 * after a microtask, a macrotask or 300 ms copies in both; after an awaited dynamic import it answers false in
 * WebKit and no copy event comes. A note's editor so hands the menu its part as it is made (follow-up 2, FP1).
 * An editor that is not a note's (the mail composer) loads it when a menu first opens there; until then the menu's
 * copy waits for it and copies the editor's source, never the text the menu shows (FP1: it wrote that, without the
 * Markdown, and a cut deleted the Markdown).
 *
 * This file must load nothing of the part before its first test: it is its own file for that.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}

const fakeI18n = { t: (k: string) => k, language: "de" } as unknown as I18nInstance;
const HEADER_TEXTS = { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" };
const deps = (): EditorSessionDeps => ({
  queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
  handlePaste: () => false, handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
  onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(), buildNoteEmbedExtension: () => [],
} as unknown as EditorSessionDeps);

let container: HTMLDivElement;
let root: Root;
const sessions: EditorSession[] = [];
let writes: Array<Record<string, string>>;
let texts: string[];
const g = globalThis as unknown as { ClipboardItem?: unknown };

beforeEach(() => {
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  writes = [];
  texts = [];
  g.ClipboardItem = class { constructor(readonly parts: Record<string, Blob>) {} };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write: async (items: Array<{ parts: Record<string, Blob> }>) => {
        const seen: Record<string, string> = {};
        for (const [type, blob] of Object.entries(items[0].parts)) seen[type] = await blob.text();
        writes.push(seen);
      },
      writeText: (t: string) => {
        texts.push(t);
        return Promise.resolve();
      },
    },
  });
  // The platform's command copies nothing here: the editor then writes through the clipboard API.
  (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => false);
});

afterEach(() => {
  act(() => root.unmount());
  while (sessions.length) sessions.pop()!.destroy();
  closeContextMenu();
  document.body.innerHTML = "";
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  delete g.ClipboardItem;
  vi.restoreAllMocks();
});

function note(doc: string, editable = true): EditorView {
  const parent = document.body.appendChild(document.createElement("div"));
  const s = createEditorSession({ parent, doc, mode: "live", vaultPath: "/v", i18n: fakeI18n, headerTexts: HEADER_TEXTS, deps: { current: deps() }, touchInput: false, editable });
  sessions.push(s);
  return s.view;
}

const items = () => Array.from(document.querySelectorAll<HTMLButtonElement>(".pv-menu-item"));
const itemNamed = (key: string) => {
  const label = i18n.t(key);
  const item = items().find((b) => b.textContent?.trim().startsWith(label));
  if (!item) throw new Error(`no menu item "${label}" among ${items().map((b) => b.textContent).join(", ")}`);
  return item;
};

describe("the menu's copy over a note's editor (review 4 of #209, F-G)", () => {
  it("over an editor that is no note's, before its part is there, copies and cuts the editor's source, never the shown text", async () => {
    // A bare editor, as the mail composer is: it hands the menu nothing.
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({ parent, doc: "one **two** three" });
    try {
      expect(editorMenuReady()).toBe(false);
      view.focus();
      view.dispatch({ selection: EditorSelection.single(4, 11) });
      act(() => root.render(<ContextMenuHost />));
      act(() => openContextMenu({ x: 1, y: 1, selection: "SHOWN", editable: findEditable(view.contentDOM) }));
      act(() => itemNamed("contextMenu.copy").click());
      // The source as written (a bare editor copies its Markdown as text alone).
      await vi.waitFor(() => expect(texts).toEqual(["**two**"]), { timeout: 5000 });
      act(() => openContextMenu({ x: 1, y: 1, selection: "SHOWN", editable: findEditable(view.contentDOM) }));
      act(() => itemNamed("contextMenu.cut").click());
      await vi.waitFor(() => expect(view.state.doc.toString()).toBe("one  three"), { timeout: 5000 });
      expect(texts).toEqual(["**two**", "**two**"]);
      expect(writes).toEqual([]);
    } finally {
      view.destroy();
    }
  });

  it("a cut out of a field that left the page while the clipboard waited copies and deletes nothing there", async () => {
    let wrote: () => void = () => {};
    const pending = new Promise<void>((resolve) => (wrote = resolve));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => pending } });
    const input = Object.assign(document.body.appendChild(document.createElement("input")), { value: "abXYef" });
    input.setSelectionRange(2, 4);
    act(() => root.render(<ContextMenuHost />));
    act(() => openContextMenu({ x: 1, y: 1, selection: "XY", editable: findEditable(input) }));
    act(() => itemNamed("contextMenu.cut").click());
    input.remove();
    const other = Object.assign(document.body.appendChild(document.createElement("input")), { value: "keep me" });
    other.focus();
    other.setSelectionRange(0, 4);
    wrote();
    await act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
    expect(input.value).toBe("abXYef");
    expect(other.value).toBe("keep me");
  });

  it("over a note copies through the editor inside the click: its text and the copy's HTML", async () => {
    const view = note("one **two** three");
    view.focus();
    view.dispatch({ selection: EditorSelection.single(4, 11) });
    act(() => root.render(<ContextMenuHost />));
    act(() => openContextMenu({ x: 1, y: 1, selection: "SHOWN", editable: findEditable(view.contentDOM) }));
    act(() => itemNamed("contextMenu.copy").click());
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]["text/plain"]).toBe("two");
    expect(writes[0]["text/html"]).toContain(COPY_ATTRIBUTE);
    expect(texts).toEqual([]);
  });
});

describe("the menu's copy over a note read only (review 3 of #209, F3)", () => {
  /** The page's selection over the editor's drawn text, as a person's drag leaves it. */
  function selectDrawn(view: EditorView, text: string) {
    const walker = document.createTreeWalker(view.contentDOM, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
      return node;
    }
    throw new Error(`"${text}" is not drawn`);
  }

  it("is found where the page's selection lies in an editor that takes no text, nowhere else", () => {
    const reader = note("one **two** three", false);
    const node = selectDrawn(reader, "one");
    expect(readOnlyEditorAt(node)?.el).toBe(reader.contentDOM);
    const writable = note("one more", true);
    expect(readOnlyEditorAt(selectDrawn(writable, "more"))).toBeNull();
    window.getSelection()!.removeAllRanges();
    expect(readOnlyEditorAt(node)).toBeNull();
    expect(readOnlyEditorAt(document.body)).toBeNull();
  });

  it("copies through the editor as Ctrl+C there does, where it wrote the drawn text", async () => {
    initWebviewHardening();
    try {
      const reader = note("Intro\n\n## Steps **now**\n", false);
      reader.dispatch({ selection: EditorSelection.single(7, reader.state.doc.length - 1) });
      const node = selectDrawn(reader, "Steps");
      act(() => root.render(<ContextMenuHost />));
      act(() => {
        node.parentElement!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 1, clientY: 1 }));
      });
      act(() => itemNamed("contextMenu.copy").click());
      await vi.waitFor(() => expect(writes).toHaveLength(1));
      expect(writes[0]["text/html"]).toContain(COPY_ATTRIBUTE);
      expect(texts).toEqual([]);
    } finally {
      resetWebviewHardeningForTests();
    }
  });
});


describe("the menu's paste of a copy without text (follow-up 2 to #209, FP5)", () => {
  it("a copy out of Plainva whose text is empty (an HTML comment) pastes as its Markdown", async () => {
    const from = note("x <!-- c --> y");
    from.focus();
    from.dispatch({ selection: EditorSelection.single(2, 12) });
    act(() => root.render(<ContextMenuHost />));
    // The menu shows what the page holds selected; the editor copies its own selection.
    act(() => openContextMenu({ x: 1, y: 1, selection: "c", editable: findEditable(from.contentDOM) }));
    act(() => itemNamed("contextMenu.copy").click());
    await vi.waitFor(() => expect(writes).toHaveLength(1));
    // The live preview shows nothing of a comment: the copy's text is empty, its HTML names the copy.
    expect(writes[0]["text/plain"]).toBe("");
    expect(writes[0]["text/html"]).toContain(COPY_ATTRIBUTE);
    const clipboard = navigator.clipboard as unknown as Record<string, unknown>;
    clipboard.read = async () => [{ types: Object.keys(writes[0]), getType: async (type: string) => new Blob([writes[0][type]]) }];
    const to = note("ab");
    to.focus();
    to.dispatch({ selection: EditorSelection.cursor(1) });
    act(() => openContextMenu({ x: 1, y: 1, selection: "", editable: findEditable(to.contentDOM) }));
    act(() => itemNamed("contextMenu.paste").click());
    await vi.waitFor(() => expect(to.state.doc.toString()).toBe("a<!-- c -->b"));
  });
});
