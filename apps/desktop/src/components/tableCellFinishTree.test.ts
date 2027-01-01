// @vitest-environment jsdom
// A typed cell left (Enter, or leaving the field) while the state's tree
// stops short of its table (an edit from outside far above it, a first parse
// cut short under load): the field's writer reads the table in the tree the
// carrying over reads in, parsed on to the line below the table's end within
// the same budget (`treeUpTo`). Where that tree does not reach, nothing is
// written and the text is held in the notice (review of
// tabellenende-wie-markdown-nachzug, round 4, L1 and T1).
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));
const treeGate = vi.hoisted(() => ({ refuse: false, stateShort: false, calls: 0, parsed: 0 }));
vi.mock("@codemirror/language", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@codemirror/language")>();
  const { EditorState } = await import("@codemirror/state");
  // A tree that holds nothing (a state without a language has it).
  const empty = actual.syntaxTree(EditorState.create({ doc: "" }));
  return {
    ...actual,
    // The state's own tree, stopped short of the table: what a first parse cut short under load leaves.
    syntaxTree: (state: Parameters<typeof actual.syntaxTree>[0]) => (treeGate.stateShort ? empty : actual.syntaxTree(state)),
    ensureSyntaxTree: (state: Parameters<typeof actual.ensureSyntaxTree>[0], upto: number, timeout?: number) => {
      treeGate.calls++;
      if (treeGate.refuse) return null;
      const before = actual.syntaxTree(state).length;
      const tree = actual.ensureSyntaxTree(state, upto, timeout);
      if (tree && tree.length > before) treeGate.parsed++;
      return tree;
    },
  };
});
import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, toast, toastStore, type EditorSessionDeps } from "@plainva/ui";
import { getDiagnostics, clearDiagnosticsForTests } from "../../../../packages/ui/src/services/diagnosticsLog";
import { forceFullParse } from "../test-parse";
import "@plainva/ui/i18n";

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number };
  if (!w.requestAnimationFrame) w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});
afterEach(() => {
  treeGate.refuse = false;
  treeGate.stateShort = false;
  for (const t of toastStore.get()) toast.dismiss(t.id);
  clearDiagnosticsForTests();
  document.body.innerHTML = "";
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
  const s = createEditorSession({ parent, doc, mode: "live", vaultPath: "", i18n: fakeI18n, headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" }, deps: { current: deps() }, editable: true, touchInput: false });
  forceFullParse(s.view, doc.length);
  return s;
}
const flush = () => new Promise((r) => setTimeout(r, 0));
const field = (s: ReturnType<typeof session>) => s.view.dom.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input");
const outcomes = () => getDiagnostics().map((d) => d.message).filter((m) => m.startsWith("table cell carried over: ")).map((m) => m.slice(25));
const T = "| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |";
const NOTE = `Intro\n\n${T}\n\nEnde\n`;

/** Opens the first body cell, types into it, lets `outside` change the note from outside and returns the field again. */
async function typedThenChanged(outside: ((doc: string) => string) | null) {
  const s = session(NOTE);
  const table = s.view.dom.querySelector<HTMLTableElement>("table.cm-md-table");
  expect(table, "drawn before").toBeTruthy();
  table!.tBodies[0].rows[0].cells[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  const f = field(s);
  expect(f, "the field opens").toBeTruthy();
  f!.value = "TYPEDQX";
  f!.dispatchEvent(new Event("input", { bubbles: true }));
  if (outside) {
    s.applyExternalText(outside(s.view.state.doc.toString()));
    await flush(); await flush();
  }
  return { s, f: field(s) };
}
const enter = (f: HTMLTextAreaElement) => f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));

describe("a typed cell left while the state's tree stops short of its table (round 4, L1)", () => {
  for (const leave of ["enter", "blur"] as const) {
    it(`${leave}: the writer parses on to the line below the table within the budget and writes the text exactly once`, async () => {
      const { s, f } = await typedThenChanged(null);
      try {
        treeGate.stateShort = true;
        if (leave === "enter") enter(f!); else f!.blur();
        treeGate.stateShort = false;
        await flush();
        expect(s.view.state.doc.toString().split("\n").filter((l) => l.includes("TYPEDQX"))).toEqual(["| TYPEDQX | 3 |"]);
        expect(toastStore.get().some((n) => !!n.action)).toBe(false);
      } finally { s.view.destroy(); }
    });
  }

  // Kills the mutant TREE (the check of the tree in `tableInRange` taken out):
  // without it, the writer reads the containers in a tree that has not read them, and writes.
  it("the budget does not reach the table either: nothing written, the text held in the notice with Copy (TREE)", async () => {
    const { s, f } = await typedThenChanged(null);
    try {
      const before = s.view.state.doc.toString();
      treeGate.stateShort = true;
      treeGate.refuse = true;
      enter(f!);
      treeGate.stateShort = false;
      treeGate.refuse = false;
      await flush();
      expect(s.view.state.doc.toString()).toBe(before);
      expect(outcomes()).toContain("not-a-table");
      expect(toastStore.get().some((n) => !!n.action)).toBe(true);
    } finally { s.view.destroy(); }
  });

  it("in an ordinary note, Enter parses nothing more: the tree reaches the table already", async () => {
    const { s, f } = await typedThenChanged(null);
    try {
      treeGate.calls = 0;
      treeGate.parsed = 0;
      const t0 = performance.now();
      enter(f!);
      const ms = performance.now() - t0;
      await flush();
      expect(s.view.state.doc.toString()).toContain("| TYPEDQX | 3 |");
      expect(treeGate.calls).toBeGreaterThan(0);
      expect(treeGate.parsed).toBe(0);
      console.log(`finish in an ordinary note: ${ms.toFixed(2)} ms, ensureSyntaxTree ${treeGate.calls}x, parsed further ${treeGate.parsed}x`);
    } finally { s.view.destroy(); }
  });
});
