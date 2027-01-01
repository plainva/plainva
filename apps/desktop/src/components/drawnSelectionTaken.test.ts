// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";

// The session pulls in NoteEmbedPlugin -> VaultContext -> CredentialManager,
// whose module-level `Store.load` needs the Tauri bridge (absent in jsdom).
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));

import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, type EditorSessionDeps } from "@plainva/ui";
import { forceFullParse } from "../test-parse";
import "@plainva/ui/i18n";

/**
 * A selection the page takes away entirely ends the reader's selection
 * (`drawnSelectionWatch`, review of 07.12., F3) even when CodeMirror writes
 * its own range back before the next frame (auswahl-genommen-wettlauf,
 * 30.12.): in WebKit CodeMirror restored the selected word 1-2 ms after the
 * `selectionchange`, the frame found a range again, and the phone's reader
 * kept its bar (`selection-actions-docked`, 2 of 12 red with a profile). The
 * order of these tests is that one: taken, restored, then the frame.
 */

const fakeI18n = { t: (k: string) => k, language: "en" } as unknown as I18nInstance;
const DOC = "Intro line here\n\nSecond line here\n";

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
    buildNoteEmbedExtension: (_ctx, isLive) => buildNoteEmbedCoreExtension({ render: () => () => {} }, isLive),
  };
}

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

// Frames run when the test says so, not on a timer.
let frames: ((t: number) => void)[] = [];
const runFrames = () => { const now = frames; frames = []; for (const cb of now) cb(0); };
const realRaf = window.requestAnimationFrame;
const realCaf = window.cancelAnimationFrame;
beforeEach(() => {
  frames = [];
  window.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  window.cancelAnimationFrame = () => {};
});
afterEach(() => {
  window.requestAnimationFrame = realRaf;
  window.cancelAnimationFrame = realCaf;
  window.getSelection()?.removeAllRanges();
  document.body.innerHTML = "";
});

/** The phone's reader: touch input, not editable, the content focused, "Second" selected. */
function reader(editable = false) {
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
    touchInput: true,
  });
  forceFullParse(s.view, DOC.length);
  // jsdom focuses only what it takes as focusable; the reader's content is.
  if (s.view.contentDOM.tabIndex < 0) s.view.contentDOM.tabIndex = 0;
  s.view.contentDOM.focus();
  const from = DOC.indexOf("Second");
  s.view.dispatch({ selection: { anchor: from, head: from + "Second".length } });
  runFrames();
  return s;
}

const selectionChange = () => document.dispatchEvent(new Event("selectionchange"));

/** The page takes the selection away entirely; its `selectionchange` comes. */
function take() {
  window.getSelection()!.removeAllRanges();
  selectionChange();
}

/** CodeMirror writes its own range back into the page, before the frame. */
function restore(s: ReturnType<typeof reader>) {
  const line = [...s.view.contentDOM.querySelectorAll(".cm-line")].find((el) => el.textContent?.startsWith("Second"))!;
  const text = line.firstChild!;
  const range = document.createRange();
  range.setStart(text, 0);
  range.setEnd(text, "Second".length);
  window.getSelection()!.addRange(range);
}

const held = (s: ReturnType<typeof reader>) => !s.view.state.selection.main.empty;

const pointer = (s: ReturnType<typeof reader>, type: string, pointerId: number) => {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, "pointerId", { value: pointerId });
  s.view.contentDOM.querySelector(".cm-line")!.dispatchEvent(e);
};

describe("a selection the page takes away while reading on the phone", () => {
  it("ends the reader's selection when CodeMirror restores a range before the frame", () => {
    const s = reader();
    try {
      expect(held(s)).toBe(true);
      expect(document.activeElement).toBe(s.view.contentDOM);
      take();
      restore(s);
      expect(window.getSelection()!.rangeCount).toBe(1);
      runFrames();
      expect(held(s)).toBe(false);
      expect(s.view.state.selection.main.head).toBe(DOC.indexOf("Second") + "Second".length);
      // Nothing is written.
      expect(s.view.state.doc.toString()).toBe(DOC);
    } finally {
      s.destroy();
    }
  });

  it("still ends it when no range came back by the frame (the way before)", () => {
    const s = reader();
    try {
      take();
      runFrames();
      expect(held(s)).toBe(false);
    } finally {
      s.destroy();
    }
  });

  it("keeps the selection when the range only changed (no event without a range)", () => {
    const s = reader();
    try {
      window.getSelection()!.removeAllRanges();
      restore(s);
      selectionChange();
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      s.destroy();
    }
  });

  it("does not mark during a composition", () => {
    const s = reader();
    try {
      Object.defineProperty(s.view, "composing", { configurable: true, get: () => true });
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      delete (s.view as unknown as { composing?: boolean }).composing;
      s.destroy();
    }
  });

  it("does not mark while a composition is starting", () => {
    const s = reader();
    try {
      Object.defineProperty(s.view, "compositionStarted", { configurable: true, get: () => true });
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      delete (s.view as unknown as { compositionStarted?: boolean }).compositionStarted;
      s.destroy();
    }
  });

  it("does not mark while a pointer is down, and marks again once it is up", () => {
    const s = reader();
    try {
      pointer(s, "pointerdown", 7);
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(true);
      pointer(s, "pointerup", 7);
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(false);
    } finally {
      s.destroy();
    }
  });

  it("forgets a cancelled pointer", () => {
    const s = reader();
    try {
      pointer(s, "pointerdown", 3);
      pointer(s, "pointercancel", 3);
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(false);
    } finally {
      s.destroy();
    }
  });

  it("does not mark when the focus is not in the editor", () => {
    const s = reader();
    const other = document.createElement("button");
    document.body.appendChild(other);
    try {
      other.focus();
      take();
      s.view.contentDOM.focus();
      restore(s);
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      s.destroy();
    }
  });

  it("spends the mark at the next frame: a later selection is kept", () => {
    const s = reader();
    try {
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(false);
      const from = DOC.indexOf("Intro");
      s.view.dispatch({ selection: { anchor: from, head: from + 5 } });
      selectionChange();
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      s.destroy();
    }
  });

  it("spends the mark even at a frame with nothing to end", () => {
    const s = reader();
    try {
      take();
      restore(s);
      // Before the frame, CodeMirror's selection is already a caret: the frame ends nothing, and the mark goes with it.
      const head = s.view.state.selection.main.head;
      s.view.dispatch({ selection: { anchor: head } });
      runFrames();
      s.view.dispatch({ selection: { anchor: head - 3, head } });
      selectionChange();
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      s.destroy();
    }
  });

  it("does nothing while editing", () => {
    const s = reader(true);
    try {
      take();
      restore(s);
      runFrames();
      expect(held(s)).toBe(true);
    } finally {
      s.destroy();
    }
  });
});
