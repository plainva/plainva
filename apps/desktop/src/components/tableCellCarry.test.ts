// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { writeFileSync } from "node:fs";

vi.mock("../services/CredentialManager", () => ({ credentialManager: {} }));
// A switch that makes every write of a table refuse, as where the table's
// lines are not proven (`tableInRange(...).write` gives null): how the three
// places that log `not-a-table` are reached (decision of 30.12., variant A).
const writes = vi.hoisted(() => ({ refuse: false }));
vi.mock("../../../../packages/ui/src/components/tableContainers", async (original) => {
  const m = await original<typeof import("../../../../packages/ui/src/components/tableContainers")>();
  return {
    ...m,
    tableInRange: (...args: Parameters<typeof m.tableInRange>) => {
      const r = m.tableInRange(...args);
      return writes.refuse ? { ...r, write: () => null } : r;
    },
  };
});

import type { i18n as I18nInstance } from "i18next";
import { EditorState, Prec, StateEffect } from "@codemirror/state";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { buildNoteEmbedCoreExtension, createEditorSession, toast, toastStore, ToastHost, type EditorSessionDeps } from "@plainva/ui";
import { getDiagnostics, clearDiagnosticsForTests } from "../../../../packages/ui/src/services/diagnosticsLog";
import { findCellLines, sharedLines } from "../../../../packages/ui/src/components/tableCellCarry";
import { carriedCellNow, tellCarryOver, type CarryReading } from "../../../../packages/ui/src/components/LivePreviewPlugin";
import { leaveAllTableCells, openCellFieldsOf, pendingCellCarriesOf, tableCellViewsOwingForTests } from "../../../../packages/ui/src/components/tableCellsOwed";
import { language, syntaxTree } from "@codemirror/language";
import { Text } from "@codemirror/state";
import { forceFullParse } from "../test-parse";
import uiI18n from "@plainva/ui/i18n";

/**
 * An open table cell when its note changes from outside: the matrix of the
 * review of 07.12.2026 (zelle-neuzeichnen, round 1, section 4), as the shared
 * editor of both shells runs it — `createEditorSession`, the outside change
 * through `applyExternalText` as the desktop's and the phone's EditorHost
 * apply it (or as a whole-text dispatch, as the other ways do).
 *
 * Rules (review of 07.12.):
 *  1. What was not typed is never written.
 *  2. "Changed elsewhere" is measured against the cell's value when opened.
 *  3. The same cell is proven, not counted (tableCellCarry.ts); what cannot be
 *     proven counts as gone: notice (c) with "Copy", nothing written.
 *  4. The fallback without focus writes only into a proven, unchanged cell.
 *  5./6. The whole text replaced, and two updates in one tick, carry over.
 *  7. "Copy" closes the notice only once the text is copied.
 * In no row of the matrix is anything written to a place it does not belong.
 *
 * Each row names what `main` (0f1b50a6b, before carry-over) does: there the
 * field went with its table and what was typed was lost; nothing was written.
 */

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number; cancelAnimationFrame?: (id: number) => void };
  if (!w.requestAnimationFrame) {
    w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
    w.cancelAnimationFrame = (id) => window.clearTimeout(id);
  }
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

afterEach(() => {
  writes.refuse = false;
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
  const s = createEditorSession({
    parent, doc, mode: "live", vaultPath: "", i18n: fakeI18n,
    headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" },
    deps: { current: deps() }, editable: true, touchInput: false,
  });
  forceFullParse(s.view, doc.length);
  return s;
}
type S = ReturnType<typeof session>;
const flush = () => new Promise((r) => setTimeout(r, 0));
const field = (s: S) => s.view.dom.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input");
/** [table, row (-1 for the head), column] of the open field in the drawn tables. */
function fieldAt(s: S): [number, number, number] | null {
  const f = field(s);
  if (!f) return null;
  const cell = f.closest("th,td") as HTMLTableCellElement;
  const tr = cell.parentElement as HTMLTableRowElement;
  const table = cell.closest("table")!;
  const tables = [...s.view.dom.querySelectorAll("table.cm-md-table")];
  const row = cell.tagName === "TH" ? -1 : [...table.tBodies[0].rows].indexOf(tr);
  return [tables.indexOf(table), row, [...tr.cells].indexOf(cell)];
}
function openCell(s: S, table: number, row: number, col: number) {
  const t = s.view.dom.querySelectorAll<HTMLTableElement>("table.cm-md-table")[table];
  const cell = row < 0 ? t.tHead!.rows[0].cells[col] : t.tBodies[0].rows[row].cells[col];
  cell.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  const f = field(s)!;
  expect(f).toBeTruthy();
  return f;
}
function type(f: HTMLTextAreaElement, text: string) { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }
const outcome = () => getDiagnostics().map((d) => d.message).find((m) => m.startsWith("table cell carried over: "))?.slice("table cell carried over: ".length) ?? null;

const NOTE = "# Cells\n\nIntro line\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n";
const TASKS = "Intro\n\n| Aufgabe | Erledigt |\n| --- | --- |\n| Bad putzen |  |\n| Einkaufen |  |\n\nEnde\n";
const ZEROS = "Intro\n\n| T | V |\n| --- | --- |\n| a | 0 |\n| b | 0 |\n| c | 0 |\n\nEnde\n";
const ONE = "Intro\n\n| Name | Wert |\n| --- | --- |\n| a | 1 |\n\nEnde\n";

type Outcome = "reopened" | "reopened-changed-elsewhere" | "written" | "kept-elsewhere" | "kept-reopened" | "not-added" | "not-found" | "not-a-table" | null;
/** The notice each held outcome shows (review of 28.12., round 3, N3; the places in `CarryOverOutcome`). */
const NOTICE_OF = {
  "kept-elsewhere": "editor.tableCellChangedNotAdded",
  "kept-reopened": "editor.tableCellReopenedNotAdded",
  "not-added": "editor.tableCellNotAdded",
  "not-found": "editor.tableCellNotAdded",
  "not-a-table": "editor.tableCellNotAdded",
} as const;
type Held = keyof typeof NOTICE_OF;
/** The key of each held notice ("Copy") that holds `text`, in order. */
function heldKeysOf(text: string): string[] {
  return toastStore.get().filter((t) => t.action).map((t) => {
    const key = Object.values(NOTICE_OF).find((k) => String(t.message) === uiI18n.t(k, { text }));
    return key ?? `other: ${String(t.message)}`;
  });
}
/** The carrying over ended as `held`, and the one notice holding `text` says so. */
function expectHeldAs(held: Held, text = "Vollkornbrot") {
  expect(outcome(), "how the field was carried over").toBe(held);
  expect(heldKeysOf(text), "the notice says what is known").toEqual([NOTICE_OF[held]]);
}
interface Row {
  name: string;
  /** What main does (0f1b50a6b). */
  main: string;
  doc: string;
  at: [number, number, number];
  typed: string | null;
  outside: (d: string) => string;
  /** How the outside change comes in: the smallest change (default), the whole text, or a function. */
  extern?: "whole" | ((s: S, next: string) => void);
  noFocus?: boolean;
  finish?: "enter" | "blur" | "escape" | "none";
  expect: {
    outcome: Outcome;
    /** Where the field stands after the redraw, or null. */
    field?: [number, number, number] | null;
    /** The field's text after the redraw. */
    value?: string;
    /** The note when everything is done. */
    final: (outside: string) => string;
    /** The notice: (a) info without a button, (b)/(c) info with "Copy", or none. */
    notice?: "a" | "held" | null;
  };
}

const rows: Row[] = [
  {
    name: "a line above the table, typed, Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => "Sync\n" + d, finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], value: "Vollkornbrot", notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "a paragraph right before the table (insertion at the table's start), Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Ware |", "Neu\n\n| Ware |"), finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "another cell of the same row changed elsewhere, Enter: both changes stand",
    main: "typed text lost, the other change stands",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |", "| Brot | 4 |"), finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 4 |", "| Vollkornbrot | 4 |") },
  },
  {
    name: "a head cell, another column renamed elsewhere, Enter",
    main: "typed text lost, the rename stands",
    doc: NOTE, at: [0, -1, 0], typed: "Artikel", outside: (d) => d.replace("| Ware | Preis |", "| Ware | Kosten |"), finish: "enter",
    expect: { outcome: "reopened", field: [0, -1, 0], notice: null, final: (o) => o.replace("| Ware | Kosten |", "| Artikel | Kosten |") },
  },
  {
    name: "a row inserted above the cell's row, same value in that column (R2, P2), blur",
    main: "typed text lost, nothing written",
    doc: TASKS, at: [0, 1, 1], typed: "ja", outside: (d) => d.replace("| Bad putzen |  |\n", "| Bad putzen |  |\n| Fenster |  |\n"), finish: "blur",
    expect: { outcome: "reopened", field: [0, 2, 1], notice: null, final: (o) => o.replace("| Einkaufen |  |", "| Einkaufen | ja |") },
  },
  {
    name: "the same on the fallback without focus (P3): written into its own row",
    main: "typed text lost, nothing written",
    doc: TASKS, at: [0, 1, 1], typed: "ja", outside: (d) => d.replace("| Bad putzen |  |\n", "| Bad putzen |  |\n| Fenster |  |\n"), noFocus: true, finish: "none",
    expect: { outcome: "written", field: null, notice: null, final: (o) => o.replace("| Einkaufen |  |", "| Einkaufen | ja |") },
  },
  {
    name: "a row inserted above, another value (R5, P1), Enter: no notice, the own row",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 1, 0], typed: "Hafermilch", outside: (d) => d.replace("| Brot | 3 |\n", "| Brot | 3 |\n| Käse | 7 |\n"), finish: "enter",
    expect: { outcome: "reopened", field: [0, 2, 0], notice: null, final: (o) => o.replace("| Milch | 2 |", "| Hafermilch | 2 |") },
  },
  {
    name: "a row deleted above (P5), fallback: written into its own row",
    main: "typed text lost, nothing written",
    doc: ZEROS, at: [0, 2, 1], typed: "9", outside: (d) => d.replace("| a | 0 |\n", ""), noFocus: true, finish: "none",
    expect: { outcome: "written", notice: null, final: (o) => o.replace("| c | 0 |", "| c | 9 |") },
  },
  {
    name: "the cell's own row deleted, the next one equal (P20), fallback: not added",
    main: "typed text lost, nothing written",
    doc: ZEROS, at: [0, 0, 1], typed: "9", outside: (d) => d.replace("| a | 0 |\n", ""), noFocus: true, finish: "none",
    expect: { outcome: "not-found", notice: "held", final: (o) => o },
  },
  {
    name: "the rows swapped (sorted elsewhere), Enter: not proven, not added",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |\n| Milch | 2 |", "| Milch | 2 |\n| Brot | 3 |"), finish: "enter",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "a column inserted before the cell (P4), blur: not added",
    main: "typed text lost, nothing written",
    doc: "Intro\n\n| A | B |\n| --- | --- |\n| x | x |\n\nEnde\n", at: [0, 0, 1], typed: "neu",
    outside: (d) => d.replace("| A | B |", "| Z | A | B |").replace("| --- | --- |", "| --- | --- | --- |").replace("| x | x |", "| x | x | x |"), finish: "blur",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "a column before the cell taken away, blur: not added",
    main: "typed text lost, nothing written",
    doc: "Intro\n\n| Z | A | B |\n| --- | --- | --- |\n| x | x | x |\n\nEnde\n", at: [0, 0, 2], typed: "neu",
    outside: (d) => d.replace("| Z | A | B |", "| A | B |").replace("| --- | --- | --- |", "| --- | --- |").replace("| x | x | x |", "| x | x |"), finish: "blur",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    // Round 1 found the alignment sliding here (gone); round 3 took the own
    // table standing whole below; since round 5 a table beside another of its
    // head is never proven (round 4, H1-new: two twins can trade places
    // without a byte changing).
    name: "a table of the same head inserted right above (P8), blur: not added",
    main: "typed text lost, nothing written",
    doc: ONE, at: [0, 0, 1], typed: "2", outside: (d) => d.replace("| Name | Wert |", "| Name | Wert |\n| --- | --- |\n| b | 1 |\n\n| Name | Wert |"), finish: "blur",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "another table put in the same place (P7), blur: not added",
    main: "typed text lost, nothing written",
    doc: ONE, at: [0, 0, 1], typed: "2", outside: () => "Intro\n\n| Stadt | Wert |\n| --- | --- |\n| Rom | 1 |\n\nEnde\n", finish: "blur",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "the table moved below, unchanged (P12): proven by all its lines, the cell opens again there, Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: () => "# Cells\n\nIntro line\n\nEnde\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n", finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "the table removed: not added, the notice holds the text",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: () => "# Cells\n\nIntro line\n\nThe table moved to another note.\n\nEnde\n", finish: "none",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "the whole text replaced, the table unchanged (P10, rule 5), Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("Intro line", "Intro"), extern: "whole", finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "two outside changes in one tick (P9, rule 6), Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => "Zwei\nEins\n" + d, finish: "enter",
    extern: (s, next) => { s.applyExternalText("Eins\n" + NOTE); s.applyExternalText(next); },
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "an outside change and a selection in the same tick (P9b, rule 6), Enter",
    main: "typed text lost, nothing written",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => "Eins\n" + d, finish: "enter",
    extern: (s, next) => { s.applyExternalText(next); s.view.dispatch({ selection: { anchor: 0 } }); },
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("| Brot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "this cell changed elsewhere, typed, Escape: what came from elsewhere stays",
    main: "typed text lost, the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |", "| Roggenbrot | 3 |"), finish: "escape",
    expect: { outcome: "reopened-changed-elsewhere", field: [0, 0, 0], value: "Vollkornbrot", notice: "a", final: (o) => o },
  },
  {
    name: "this cell changed elsewhere, typed, Enter: written on purpose",
    main: "typed text lost, the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |", "| Roggenbrot | 3 |"), finish: "enter",
    expect: { outcome: "reopened-changed-elsewhere", notice: "a", final: (o) => o.replace("| Roggenbrot | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "nothing typed, this cell changed elsewhere, blur (H1): the outside value stays",
    main: "the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: null, outside: (d) => d.replace("| Brot | 3 |", "| Brötchen | 3 |"), finish: "blur",
    expect: { outcome: "reopened", field: [0, 0, 0], value: "Brötchen", notice: null, final: (o) => o },
  },
  {
    name: "nothing typed, this cell changed elsewhere, Enter (H1)",
    main: "the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: null, outside: (d) => d.replace("| Brot | 3 |", "| Brötchen | 3 |"), finish: "enter",
    expect: { outcome: "reopened", value: "Brötchen", notice: null, final: (o) => o },
  },
  {
    name: "typed back to the old value, this cell changed elsewhere, blur (H1)",
    main: "the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: "Brot", outside: (d) => d.replace("| Brot | 3 |", "| Brötchen | 3 |"), finish: "blur",
    expect: { outcome: "reopened", value: "Brötchen", notice: null, final: (o) => o },
  },
  {
    name: "nothing typed, fallback, this cell changed elsewhere: nothing, no notice",
    main: "the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: null, outside: (d) => d.replace("| Brot | 3 |", "| Brötchen | 3 |"), noFocus: true, finish: "none",
    expect: { outcome: null, field: null, notice: null, final: (o) => o },
  },
  {
    name: "nothing typed, fallback, a row inserted above: nothing written, the table not rewritten",
    main: "nothing written",
    doc: "Intro\n\n|Aufgabe|Erledigt|\n|-|-|\n|Bad putzen||\n|Einkaufen||\n\nEnde\n", at: [0, 1, 1], typed: null, outside: (d) => d.replace("|Bad putzen||\n", "|Bad putzen||\n|Fenster||\n"), noFocus: true, finish: "none",
    expect: { outcome: null, field: null, notice: null, final: (o) => o },
  },
  {
    name: "typed, fallback, this cell changed elsewhere: (b), nothing written",
    main: "typed text lost, the outside value stands",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |", "| Roggenbrot | 3 |"), noFocus: true, finish: "none",
    expect: { outcome: "kept-elsewhere", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "only spaces around this cell's text changed elsewhere (P13), Enter",
    main: "typed text lost, the spacing stands",
    doc: NOTE, at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("| Brot | 3 |", "|   Brot   | 3 |"), finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("|   Brot   | 3 |", "| Vollkornbrot | 3 |") },
  },
  {
    name: "two rows differing in one cell, the one above deleted, fallback: written into its own row",
    main: "typed text lost, nothing written",
    doc: "Intro\n\n| K | V |\n| --- | --- |\n| x | 1 |\n| x | 2 |\n\nEnde\n", at: [0, 1, 0], typed: "y", outside: (d) => d.replace("| x | 1 |\n", ""), noFocus: true, finish: "none",
    expect: { outcome: "written", notice: null, final: (o) => o.replace("| x | 2 |", "| y | 2 |") },
  },
  {
    name: "two rows differing in one cell, the own one deleted, fallback: not added, not the neighbour",
    main: "typed text lost, nothing written",
    doc: "Intro\n\n| K | V |\n| --- | --- |\n| x | 1 |\n| x | 2 |\n\nEnde\n", at: [0, 0, 0], typed: "y", outside: (d) => d.replace("| x | 1 |\n", ""), noFocus: true, finish: "none",
    expect: { outcome: "not-found", notice: "held", final: (o) => o },
  },
  {
    name: "two rows differing in one cell, the own one deleted, Enter: not added, not the neighbour",
    main: "typed text lost, nothing written",
    doc: "Intro\n\n| K | V |\n| --- | --- |\n| x | 1 |\n| x | 2 |\n\nEnde\n", at: [0, 0, 1], typed: "7", outside: (d) => d.replace("| x | 1 |\n", ""), finish: "enter",
    expect: { outcome: "not-found", field: null, notice: "held", final: (o) => o },
  },
  {
    name: "two equal tables, the second one edited, the first changed (P19): the second is not drawn anew, the field stays, Enter",
    main: "the field stays, Enter writes the second table, the change stands",
    doc: "Intro\n\n| A | B |\n| --- | --- |\n| x | 1 |\n\nMitte\n\n| A | B |\n| --- | --- |\n| x | 1 |\n\nEnde\n", at: [1, 0, 1], typed: "2",
    outside: (d) => d.replace("| x | 1 |\n\nMitte", "| x | 5 |\n\nMitte"), finish: "enter",
    expect: { outcome: null, field: [1, 0, 1], notice: null, final: (o) => o.replace("| x | 1 |\n\nEnde", "| x | 2 |\n\nEnde") },
  },
  // Strand tabelle-im-container, review of 18.12., F4: the cell is read as the
  // widget reads its table, the quote's `>` never a cell (`carriedCellNow`).
  {
    name: "a quote's table, a line inserted above, Enter: reopened, written with the > kept",
    main: "gone (the > read as a cell)",
    doc: "Intro\n\n> | Ware | Preis |\n> | --- | --- |\n> | Brot | 3 |\n\nEnde\n", at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => `Sync\n${d}`, finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 0], notice: null, final: (o) => o.replace("> | Brot | 3 |", "> | Vollkornbrot | 3 |") },
  },
  {
    name: "a callout's table, another cell changed, fallback: written into its own cell with the > kept",
    main: "gone (the > read as a cell)",
    doc: "Intro\n\n> [!note] Liste\n> | Ware | Preis |\n> | --- | --- |\n> | Brot | 3 |\n> | Milch | 2 |\n\nEnde\n", at: [0, 0, 0], typed: "Vollkornbrot", outside: (d) => d.replace("> | Milch | 2 |", "> | Milch | 5 |"), noFocus: true, finish: "none",
    expect: { outcome: "written", notice: null, final: (o) => o.replace("> | Brot | 3 |", "> | Vollkornbrot | 3 |") },
  },
  {
    name: "a table in a list item in a quote, a line inserted above, Enter: reopened, the item's indentation kept",
    main: "gone",
    doc: "> - Liste\n>\n>   | Ware | Preis |\n>   | --- | --- |\n>   | Brot | 3 |\n\nEnde\n", at: [0, 0, 1], typed: "4", outside: (d) => `Sync\n\n${d}`, finish: "enter",
    expect: { outcome: "reopened", field: [0, 0, 1], notice: null, final: (o) => o.replace(">   | Brot | 3 |", ">   | Brot | 4 |") },
  },
  // Strand tabellenende-wie-markdown: a row without a pipe is a row of the
  // table, also to the carrying over (its end comes from the widget's reading).
  {
    name: "a cell below a row without a pipe, a line inserted above, Enter: reopened, written in its row",
    main: "gone (the table's lines ended at the row without a pipe)",
    doc: "Intro\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\nnur Text\n| Milch | 2 |\n\nEnde\n", at: [0, 2, 1], typed: "4", outside: (d) => `Sync\n${d}`, finish: "enter",
    expect: { outcome: "reopened", field: [0, 2, 1], notice: null, final: (o) => o.replace("| Milch | 2 |", "| Milch | 4 |") },
  },
  {
    name: "a cell in a row without a pipe, a line inserted above, Enter: reopened, the row written with its pipes",
    main: "the row was text below the table, no cell",
    doc: "Intro\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\nnur Text\n\nEnde\n", at: [0, 1, 1], typed: "5", outside: (d) => `Sync\n${d}`, finish: "enter",
    expect: { outcome: "reopened", field: [0, 1, 1], notice: null, final: (o) => o.replace("nur Text\n", "| nur Text | 5 |\n") },
  },
  {
    // Only with the end the editor reads (a row without a pipe is a row) does
    // the own table share more lines with itself than with a new table that
    // repeats one of its rows (mutant "the carrier's end").
    name: "a table with a row without a pipe, another row changed and a table with one of its rows added elsewhere, Enter: reopened, written in its row",
    main: "gone (the table's lines ended at the row without a pipe)",
    doc: "Intro\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\nnur Text\n| 3 | 4 |\n\nEnde\n", at: [0, 2, 1], typed: "7",
    outside: (d) => `${d.replace("| 1 | 2 |", "| 1 | 9 |")}\n| x | y |\n| --- | --- |\n| 1 | 2 |\n`, finish: "enter",
    expect: { outcome: "reopened", field: [0, 2, 1], notice: null, final: (o) => o.replace("| 3 | 4 |", "| 3 | 7 |") },
  },
];

const record: Record<string, unknown> = {};

describe("an open table cell when its note changes from outside (review matrix of 07.12.)", () => {
  for (const row of rows) {
    it(row.name, async () => {
      const s = session(row.doc);
      const focus = HTMLTextAreaElement.prototype.focus;
      try {
        const f = openCell(s, ...row.at);
        if (row.typed !== null) type(f, row.typed);
        const outside = row.outside(row.doc);
        if (row.noFocus) HTMLTextAreaElement.prototype.focus = function () {};
        if (row.extern === "whole") s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: outside } });
        else if (row.extern) row.extern(s, outside);
        else s.applyExternalText(outside);
        await flush(); await flush();
        HTMLTextAreaElement.prototype.focus = focus;
        // The outside change arrives (on the fallback, the typed text may be written into it already).
        expect([outside, row.expect.final(outside)], "the outside change arrives").toContain(s.view.state.doc.toString());
        const seen = {
          outcome: outcome(),
          field: fieldAt(s),
          value: field(s)?.value ?? null,
          notices: toastStore.get().map((t) => ({ kind: t.kind, copy: !!t.action, message: t.message })),
        };
        const after = field(s);
        if (after && row.finish && row.finish !== "none") {
          if (row.finish === "blur") after.blur();
          else after.dispatchEvent(new KeyboardEvent("keydown", { key: row.finish === "escape" ? "Escape" : "Enter", bubbles: true, cancelable: true }));
        }
        await flush();
        const final = s.view.state.doc.toString();
        record[row.name] = { ...seen, final: final === row.expect.final(outside) ? "as expected" : final };
        if (process.env.MATRIX_OUT) writeFileSync(process.env.MATRIX_OUT, JSON.stringify(record, null, 2));

        expect(seen.outcome, "how the field was carried over").toBe(row.expect.outcome);
        if (row.expect.field !== undefined) expect(seen.field, "where the field stands").toEqual(row.expect.field);
        if (row.expect.value !== undefined) expect(seen.value, "what the field holds").toBe(row.expect.value);
        if (row.expect.notice === "a") expect(seen.notices).toEqual([expect.objectContaining({ kind: "info", copy: false })]);
        if (row.expect.notice === "held") {
          expect(seen.notices).toEqual([expect.objectContaining({ kind: "info", copy: true })]);
          expect(seen.notices[0].message).toContain(row.typed);
          expect(heldKeysOf(row.typed!), "the notice says what is known").toEqual([NOTICE_OF[row.expect.outcome as Held]]);
        }
        if (row.expect.notice === null) expect(seen.notices).toEqual([]);
        expect(final, "the note when everything is done").toBe(row.expect.final(outside));
        // Nothing typed ever reaches a place it does not belong.
        if (row.typed && final !== outside) expect(final.split(row.typed).length - 1).toBe(1);
      } finally {
        HTMLTextAreaElement.prototype.focus = focus;
        s.destroy();
      }
    });
  }

  it("a cell changed elsewhere stays marked so through a second carrying over", async () => {
    const s = session(NOTE);
    const focus = HTMLTextAreaElement.prototype.focus;
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      const changed = NOTE.replace("| Brot | 3 |", "| Roggen | 3 |");
      s.applyExternalText(changed);
      await flush(); await flush();
      expect(outcome()).toBe("reopened-changed-elsewhere");
      clearDiagnosticsForTests();
      for (const t of toastStore.get()) toast.dismiss(t.id);
      // The second change comes where the field cannot have the focus back:
      // the cell holds the value from elsewhere, not the one it was opened on.
      HTMLTextAreaElement.prototype.focus = function () {};
      s.applyExternalText("Sync\n" + changed);
      await flush(); await flush();
      HTMLTextAreaElement.prototype.focus = focus;
      expect(outcome()).toBe("kept-elsewhere");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + changed);
    } finally {
      HTMLTextAreaElement.prototype.focus = focus;
      s.destroy();
    }
  });

  for (const finish of ["blur", "enter"] as const) {
    it(`after notice (a), the old value typed back is written on purpose, ${finish} (round 4, F6)`, async () => {
      const s = session(NOTE);
      try {
        type(openCell(s, 0, 0, 0), "Vollkorn");
        const changed = NOTE.replace("| Brot | 3 |", "| Brötchen | 3 |");
        s.applyExternalText(changed);
        await flush(); await flush();
        expect(outcome()).toBe("reopened-changed-elsewhere");
        // The field still holds what was typed; told the cell changed, the person takes it back to the old value.
        const f = field(s)!;
        expect(f.value).toBe("Vollkorn");
        type(f, "Brot");
        if (finish === "blur") f.blur();
        else f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await flush();
        expect(s.view.state.doc.toString()).toBe(NOTE);
      } finally {
        s.destroy();
      }
    });
  }

  it("the value the field stands over is set anew at every carrying over; the fallback still measures against the first opening (round 4, F6)", async () => {
    const s = session(NOTE);
    const focus = HTMLTextAreaElement.prototype.focus;
    try {
      type(openCell(s, 0, 0, 0), "Vollkorn");
      const first = NOTE.replace("| Brot | 3 |", "| Brötchen | 3 |");
      s.applyExternalText(first);
      await flush(); await flush();
      type(field(s)!, "Brot");
      // A second change, to the same cell: the old value typed back is still typed and opens again with the field.
      const second = NOTE.replace("| Brot | 3 |", "| Semmel | 3 |");
      clearDiagnosticsForTests();
      s.applyExternalText(second);
      await flush(); await flush();
      expect(outcome()).toBe("reopened-changed-elsewhere");
      expect(field(s)!.value).toBe("Brot");
      // A third change where the field cannot have the focus back: the cell holds a value from elsewhere, nothing is written over it.
      clearDiagnosticsForTests();
      HTMLTextAreaElement.prototype.focus = function () {};
      s.applyExternalText("Sync\n" + second);
      await flush(); await flush();
      HTMLTextAreaElement.prototype.focus = focus;
      expect(outcome()).toBe("kept-elsewhere");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + second);
    } finally {
      HTMLTextAreaElement.prototype.focus = focus;
      s.destroy();
    }
  });

  it("after notice (a), Escape keeps what came from elsewhere (round 4, F6)", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkorn");
      const changed = NOTE.replace("| Brot | 3 |", "| Brötchen | 3 |");
      s.applyExternalText(changed);
      await flush(); await flush();
      const f = field(s)!;
      type(f, "Brot");
      f.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(changed);
    } finally {
      s.destroy();
    }
  });

  it("after notice (a), anything else typed is written on purpose (G2)", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkorn");
      const changed = NOTE.replace("| Brot | 3 |", "| Brötchen | 3 |");
      s.applyExternalText(changed);
      await flush(); await flush();
      const f = field(s)!;
      type(f, "Roggen");
      f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(NOTE.replace("| Brot | 3 |", "| Roggen | 3 |"));
    } finally {
      s.destroy();
    }
  });

  it("a cell written in a table inside a list item keeps the table in the list item (G3)", async () => {
    const doc = "Intro\n\n- Einkauf\n\n  | Ware | Preis |\n  | --- | --- |\n  | Brot | 3 |\n\nEnde\n";
    const s = session(doc);
    try {
      const f = openCell(s, 0, 0, 0);
      type(f, "Vollkornbrot");
      f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(doc.replace("| Brot | 3 |", "| Vollkornbrot | 3 |"));
      // The same through the fallback, carried over after a change elsewhere.
      const focus = HTMLTextAreaElement.prototype.focus;
      try {
        const now = s.view.state.doc.toString();
        type(openCell(s, 0, 0, 1), "4");
        HTMLTextAreaElement.prototype.focus = function () {};
        s.applyExternalText("Sync\n" + now);
        await flush(); await flush();
      } finally {
        HTMLTextAreaElement.prototype.focus = focus;
      }
      expect(outcome()).toBe("written");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + doc.replace("| Brot | 3 |", "| Vollkornbrot | 4 |"));
    } finally {
      s.destroy();
    }
  });

  for (const noFocus of [false, true]) {
    it(`a copy of the table kept as it was beside the original rebuilt in every line: the untouched one takes the text, the rebuilt one stays as it came${noFocus ? " (fallback)" : ""} (G4, named limit)`, async () => {
      const s = session(NOTE);
      const focus = HTMLTextAreaElement.prototype.focus;
      try {
        type(openCell(s, 0, 0, 0), "Vollkornbrot");
        // The original got a column elsewhere, and a copy of it as it was stands below.
        const edited = "| Nr | Ware | Preis |\n| --- | --- | --- |\n| 1 | Brot | 3 |\n| 2 | Milch | 2 |";
        const kept = "| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |";
        const outside = NOTE.replace(kept, `${edited}\n\n${kept}`);
        if (noFocus) HTMLTextAreaElement.prototype.focus = function () {};
        s.applyExternalText(outside);
        await flush(); await flush();
        HTMLTextAreaElement.prototype.focus = focus;
        if (!noFocus) {
          expect(outcome()).toBe("reopened");
          expect(fieldAt(s)).toEqual([1, 0, 0]);
          field(s)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
          await flush();
        } else {
          expect(outcome()).toBe("written");
        }
        const final = s.view.state.doc.toString();
        expect(final).toBe(outside.replace(`\n\n${kept}`, `\n\n${kept.replace("| Brot | 3 |", "| Vollkornbrot | 3 |")}`));
        expect(final).toContain(edited);
        expect(final.split("Vollkornbrot").length - 1).toBe(1);
      } finally {
        HTMLTextAreaElement.prototype.focus = focus;
        s.destroy();
      }
    });
  }

  // What was typed is held, never dropped (strand zelle-offen-beim-zerstoeren,
  // review of 28.12., F1; until then it went without a word).
  it("another note given to the editor in the same tick as the redraw carries nothing over and holds what was typed", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      s.applyExternalText("Sync\n" + NOTE);
      // Before the carrying over runs, the editor shows another note, here one
      // where the same cell would be proven.
      s.view.setState(s.view.state.update({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + NOTE } }).state);
      await flush(); await flush();
      expect(field(s)).toBeNull();
      expectHeldAs("not-added");
      expect(toastStore.get()).toEqual([expect.objectContaining({ kind: "info", message: expect.stringContaining("Vollkornbrot") })]);
      expect(s.view.state.doc.toString()).toBe("Sync\n" + NOTE);
    } finally { s.destroy(); }
  });

  for (const noFocus of [false, true]) {
    it(`read mode coming in the same tick as the redraw opens nothing and writes nothing${noFocus ? " (fallback)" : ""} (F6)`, async () => {
      const s = session(NOTE);
      const focus = HTMLTextAreaElement.prototype.focus;
      try {
        type(openCell(s, 0, 0, 0), "Vollkornbrot");
        if (noFocus) HTMLTextAreaElement.prototype.focus = function () {};
        s.applyExternalText("Sync\n" + NOTE);
        // Read mode as the phone sets it: read-only, ahead of the session's own value.
        s.view.dispatch({ effects: StateEffect.appendConfig.of(Prec.highest(EditorState.readOnly.of(true))) });
        expect(s.view.state.readOnly).toBe(true);
        await flush(); await flush();
        HTMLTextAreaElement.prototype.focus = focus;
        expect(field(s)).toBeNull();
        expectHeldAs("not-added");
        expect(toastStore.get()).toEqual([expect.objectContaining({ kind: "info", message: expect.stringContaining("Vollkornbrot") })]);
        expect(s.view.state.doc.toString()).toBe("Sync\n" + NOTE);
      } finally {
        HTMLTextAreaElement.prototype.focus = focus;
        s.destroy();
      }
    });
  }

  it("a note switched while the cell is open carries nothing over and holds what was typed", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      s.view.setState(s.view.state.update({ changes: { from: 0, to: s.view.state.doc.length, insert: NOTE.replace("Cells", "Other") } }).state);
      await flush(); await flush();
      expect(field(s)).toBeNull();
      expectHeldAs("not-added");
      expect(toastStore.get()).toEqual([expect.objectContaining({ kind: "info", message: expect.stringContaining("Vollkornbrot") })]);
      expect(s.view.state.doc.toString()).toBe(NOTE.replace("Cells", "Other"));
    } finally { s.destroy(); }
  });
});

/**
 * Two tables of one build change places from outside (review of 15.12.,
 * round 3, H1): the head, the delimiter row and the cell's row stand in the
 * other table as well. The cell is held against every table of the text: the
 * own table standing whole takes the text; a table changed as well, where the
 * other rows do not speak for one table alone, counts as gone.
 */
describe("two tables of one build change places (round 3, H1)", () => {
  const w1 = "| Woche 1 | Stunden |\n| --- | --- |\n| Mo | 8 |\n| Di | 8 |";
  const w2 = "| Woche 2 | Stunden |\n| --- | --- |\n| Di | 8 |\n| Mi | 6 |";
  const t1 = "| Tag | Stunden |\n| --- | --- |\n| Mo | 8 |\n| Di | 8 |";
  const t2 = "| Tag | Stunden |\n| --- | --- |\n| Di | 8 |\n| Mi | 6 |";
  const n1 = "| Name |\n| --- |\n| x |\n| 0 |";
  const n2 = "| V |\n| --- |\n| 0 |\n| a |";
  const lastReplaced = (text: string, from: string, to: string) => { const i = text.lastIndexOf(from); return text.slice(0, i) + to + text.slice(i + from.length); };
  // [name, before, after, the cell opened [table, row, column], the row typed into, the value typed, written (the own table stands whole) or gone]
  const CASES: Array<[string, string, string, [number, number, number], string, string, boolean]> = [
    // The same head: never proven since round 5, whatever moved (round 4, H1-new).
    ["with headings, the same head", `# Plan\n\n## Woche 1\n\n${t1}\n\n## Woche 2\n\n${t2}\n\nEnde`, `# Plan\n\n## Woche 2\n\n${t2}\n\n## Woche 1\n\n${t1}\n\nEnde`, [0, 1, 1], "", "", false],
    ["without headings, the same head", `Intro\n\n${t1}\n\n${t2}\n\nEnde`, `Intro\n\n${t2}\n\n${t1}\n\nEnde`, [0, 1, 1], "", "", false],
    ["with headings, heads differing in one cell", `# Plan\n\n## Woche 1\n\n${w1}\n\n## Woche 2\n\n${w2}\n\nEnde`, `# Plan\n\n## Woche 2\n\n${w2}\n\n## Woche 1\n\n${w1}\n\nEnde`, [0, 1, 1], "| Di | 8 |", "| Di | 8X |", true],
    ["heads differing in one cell", `Intro\n\n${w1}\n\n${w2}\n\nEnde`, `Intro\n\n${w2}\n\n${w1}\n\nEnde`, [0, 1, 1], "| Di | 8 |", "| Di | 8X |", true],
    ["one column", `Intro\n\n${n1}\n\n${n2}\n\nEnde`, `Intro\n\n${n2}\n\n${n1}\n\nEnde`, [0, 1, 0], "| 0 |", "| 0X |", true],
    ["heads differing in one cell, another row of the own table changed", `Intro\n\n${w1}\n\n${w2}\n\nEnde`, `Intro\n\n${w2}\n\n${w1.replace("| Mo | 8 |", "| Mo | 7 |")}\n\nEnde`, [0, 1, 1], "", "", false],
    ["one column, another row of the own table changed (fuzz seed 13)", `Intro\n\n${n1}\n\n${n2}\n\nEnde`, `Intro\n\n${n2}\n\n${n1.replace("| x |", "| a |")}\n\nEnde`, [0, 1, 0], "", "", false],
  ];
  for (const [name, before, after, open, row, typedRow, written] of CASES) {
    for (const noFocus of [false, true]) {
      it(`${name}: ${written ? "written into the own table" : "not added, nothing written"}${noFocus ? " (fallback)" : ""}`, async () => {
        const s = session(before);
        const focus = HTMLTextAreaElement.prototype.focus;
        try {
          const f = openCell(s, ...open);
          type(f, `${f.value}X`);
          if (noFocus) HTMLTextAreaElement.prototype.focus = function () {};
          s.applyExternalText(after);
          await flush(); await flush();
          HTMLTextAreaElement.prototype.focus = focus;
          if (!written) {
            expect(outcome()).toBe("not-found");
            expect(field(s)).toBeNull();
            expect(s.view.state.doc.toString()).toBe(after);
            return;
          }
          if (!noFocus) {
            expect(outcome()).toBe("reopened");
            // The own table is now the second one; the row and column are the same.
            expect(fieldAt(s)).toEqual([1, open[1], open[2]]);
            field(s)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
            await flush();
          } else {
            expect(outcome()).toBe("written");
          }
          expect(s.view.state.doc.toString()).toBe(lastReplaced(after, row, typedRow));
        } finally {
          HTMLTextAreaElement.prototype.focus = focus;
          s.destroy();
        }
      });
    }
  }
});

describe("twins: the own table changed from outside beside an equal one (round 4, H1-new)", () => {
  const t = "| Aufgabe | Erledigt |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |";
  const twins = `# Woche\n\n## Montag\n\n${t}\n\n## Dienstag\n\n${t}\n\nEnde`;
  const tuesday = (x: string) => `# Woche\n\n## Montag\n\n${t}\n\n## Dienstag\n\n${x}\n\nEnde`;
  const FORMS: Array<[string, string]> = [
    ["another row of the own table", tuesday(t.replace("| Milch | 2 |", "| Milch | 5 |"))],
    ["the same cell", tuesday(t.replace("| Brot | 3 |", "| Roggen | 3 |"))],
    ["the head renamed in one cell", tuesday(t.replace("| Erledigt |", "| Fertig |"))],
    ["a row appended", tuesday(`${t}\n| Eier | 1 |`)],
    ["the twin deleted", `# Woche\n\n## Dienstag\n\n${t}\n\nEnde`],
    ["nothing near it, a line far above", `Sync\n${twins}`],
  ];
  for (const [name, after] of FORMS) {
    for (const noFocus of [false, true]) {
      it(`${name}: not added, nothing written anywhere, the text held${noFocus ? " (fallback)" : ""}`, async () => {
        const s = session(twins);
        const focus = HTMLTextAreaElement.prototype.focus;
        try {
          type(openCell(s, 1, 0, 0), "Vollkornbrot");
          if (noFocus) HTMLTextAreaElement.prototype.focus = function () {};
          s.applyExternalText(after);
          await flush(); await flush();
          HTMLTextAreaElement.prototype.focus = focus;
          expect(outcome()).toBe("not-found");
          expect(field(s)).toBeNull();
          expect(s.view.state.doc.toString()).toBe(after);
          expect(toastStore.get().some((x) => JSON.stringify(x).includes("Vollkornbrot"))).toBe(true);
        } finally {
          HTMLTextAreaElement.prototype.focus = focus;
          s.destroy();
        }
      });
    }
  }
});

describe("the notice that holds what was typed", () => {
  it("the diagnostics log names the way, never the text", () => {
    tellCarryOver("not-found", "Geheimrezept");
    tellCarryOver("not-a-table", "Geheimrezept");
    tellCarryOver("kept-elsewhere", "Geheimrezept");
    tellCarryOver("written", "Geheimrezept");
    const lines = getDiagnostics().map((d) => `${d.source}: ${d.message}`);
    expect(lines.filter((l) => l.includes("table cell carried over"))).toEqual([
      "editor: table cell carried over: not-found",
      "editor: table cell carried over: not-a-table",
      "editor: table cell carried over: kept-elsewhere",
      "editor: table cell carried over: written",
    ]);
    expect(JSON.stringify(getDiagnostics())).not.toContain("Geheimrezept");
  });

  it("Copy puts exactly the typed text on the clipboard and closes the notice", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    tellCarryOver("not-a-table", "Vollkornbrot | hell");
    const [notice] = toastStore.get();
    expect(notice.kind).toBe("info");
    expect(await notice.action!.run()).toBe(true);
    expect(writeText).toHaveBeenCalledWith("Vollkornbrot | hell");
  });

  it("in the drawn notice, Copy takes it down once copied and leaves it standing where copying failed (round 3, F7)", async () => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const held = () => toastStore.get().filter((t) => t.message.includes("editor.tableCellNotAdded") || t.message.includes("Vollkornbrot"));
    const clickCopy = async () => { await act(async () => { host.querySelector<HTMLButtonElement>(".pv-toast-action")!.click(); await flush(); await flush(); }); };
    try {
      await act(async () => { root.render(createElement(ToastHost)); });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
      await act(async () => { tellCarryOver("not-found", "Vollkornbrot"); });
      await clickCopy();
      expect(held()).toHaveLength(1);
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => {}) } });
      await clickCopy();
      expect(held()).toHaveLength(0);
    } finally {
      await act(async () => { root.unmount(); });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    }
  });

  it("Copy that fails says so and does not report success, so the notice stays (rule 7)", async () => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("denied"); }) } });
    tellCarryOver("kept-elsewhere", "Vollkornbrot");
    const held = toastStore.get()[0];
    expect(await held.action!.run()).toBe(false);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    expect(await held.action!.run()).toBe(false);
    expect(toastStore.get().map((t) => t.kind)).toContain("error");
  });
});

describe("findCellLines: the same cell is proven, not counted", () => {
  const lines = (s: string) => s.split("\n");
  it("follows a row inserted above, refuses another table in the same place", () => {
    expect(findCellLines(lines(NOTE), lines(NOTE.replace("| Brot | 3 |\n", "| Brot | 3 |\n| Käse | 7 |\n")), { table: 4, row: 7 })).toEqual({ table: 4, row: 8 });
    expect(findCellLines(lines(ONE), lines("Intro\n\n| Stadt | Wert |\n| --- | --- |\n| Rom | 1 |\n\nEnde\n"), { table: 2, row: 4 })).toBeNull();
  });
  it("refuses a head no longer right above its delimiter row", () => {
    expect(findCellLines(lines("| T |\n| - |\n| x |"), lines("| T |\nZwischen\n| - |\n| x |"), { table: 0, row: 2 })).toBeNull();
  });
  it("pairs changed lines only between runs of the same length: a row inserted above a row changed elsewhere is never taken for it", () => {
    // The own row "| 2 | b |" changed to "| 2 | X |", and "| 2 | c |" (one cell
    // from the own row) inserted right above it: two changed lines against one.
    expect(findCellLines(lines("| T | U |\n| - | - |\n| 2 | b |\nEnde"), lines("| T | U |\n| - | - |\n| 2 | c |\n| 2 | X |\nEnde"), { table: 0, row: 2 })).toBeNull();
  });
  it("takes a delimiter row by its alignments: padded or short, the same row (G6)", () => {
    const before = "Intro\n\n| Ware    | Preis |\n| ------- | ----: |\n| Brot    | 3     |\n| Milch   | 2     |\n\nEnde";
    // Normalized on another device, and another row changed there.
    const after = "Intro\n\n| Ware | Preis |\n| --- | --: |\n| Brot | 3 |\n| Milch | 4 |\n\nEnde";
    expect(findCellLines(lines(before), lines(after), { table: 2, row: 4 })).toEqual({ table: 2, row: 4 });
    // An alignment changed counts as a changed cell: with the own row changed too, not proven.
    expect(findCellLines(lines(before), lines(after.replace("| --- | --: |", "| :-: | --: |").replace("| Brot | 3 |", "| Brot | 5 |")), { table: 2, row: 4 })).toBeNull();
  });
  it("holds the cell against every table: the own table standing whole takes it, a tie or a better table elsewhere is doubt (round 3, H1)", () => {
    const own = "| T | U |\n| - | - |\n| a | 1 |\n| b | 2 |";
    const other = "| T | V |\n| - | - |\n| b | 2 |\n| c | 3 |";
    // Swapped: the own table stands whole as the second one.
    expect(findCellLines(lines(`${own}\n\n${other}`), lines(`${other}\n\n${own}`), { table: 0, row: 3 })).toEqual({ table: 5, row: 8 });
    // Swapped, and the own delimiter row normalized on another device: still the own table standing whole.
    const padded = own.replace("| - | - |", "| ----- | - |");
    expect(findCellLines(lines(`${padded}\n\n${other}`), lines(`${other}\n\n${own}`), { table: 0, row: 3 })).toEqual({ table: 5, row: 8 });
    // Swapped and a row of the own table changed: not where the alignment can follow it, doubt.
    expect(findCellLines(lines(`${own}\n\n${other}`), lines(`${other}\n\n${own.replace("| a | 1 |", "| a | 9 |")}`), { table: 0, row: 3 })).toBeNull();
    // Edited in place, nothing moved: the own table shares the most lines.
    expect(findCellLines(lines(`${own}\n\n${other}`), lines(`${own.replace("| a | 1 |", "| a | 9 |")}\n\n${other}`), { table: 0, row: 3 })).toEqual({ table: 0, row: 3 });
    // Both tables edited in place, one row each: the own one still shares the most.
    expect(findCellLines(lines(`${own}\n\n${other}`), lines(`${own.replace("| a | 1 |", "| a | 9 |")}\n\n${other.replace("| c | 3 |", "| c | 4 |")}`), { table: 0, row: 3 })).toEqual({ table: 0, row: 3 });
  });
  it("never proves a table beside another of its head, whatever changed (round 4, H1-new; round 5)", () => {
    const same = "| T | U |\n| - | - |\n| b | 2 |\n| c | 3 |";
    const own = "| T | U |\n| - | - |\n| a | 1 |\n| b | 2 |";
    // Swapped: the same head.
    expect(findCellLines(lines(`${own}\n\n${same}`), lines(`${same}\n\n${own}`), { table: 0, row: 3 })).toBeNull();
    // A copy of the own table put beside it (a second table of its head now).
    expect(findCellLines(lines(`${own}\n\nx`), lines(`${own}\n\n${own}`), { table: 0, row: 3 })).toBeNull();
    // Twins: the second one open, every form of round 4 changes it from outside, and even nothing near it.
    const tpl = "| Aufgabe | Erledigt |\n| --- | --- |\n|  |  |\n|  |  |";
    const twins = `## Mo\n\n${tpl}\n\n## Di\n\n${tpl}`;
    const at = { table: 9, row: 11 };
    const forms = [
      twins.replace(/\| {2}\| {2}\|$/, "| Einkauf |  |"), // another row of the own table (the smallest example of round 4)
      `## Mo\n\n${tpl}\n\n## Di\n\n${tpl.replace("|  |  |\n|  |  |", "| Brot |  |\n|  |  |")}`, // the same cell
      `## Mo\n\n${tpl}\n\n## Di\n\n${tpl.replace("| Erledigt |", "| Fertig |")}`, // the head renamed in one cell
      `${twins}\n| x | y |`, // a row appended
      `## Mo\n\n${tpl}\n\n## Di\n`, // one of them deleted
      `Neu\n\n${twins}`, // a line far above
    ];
    for (const after of forms) expect(findCellLines(lines(twins), lines(after), at)).toBeNull();
  });
  it("counts the tables of the text before as well: a table found that is another one changed is doubt (round 4, H2)", () => {
    // The reviewer's example: the head cell of C open; C deleted, A moved behind B and given a row.
    const A = "| V | U |\n| --- | --- |\n| a | b |", B = "| V | T |\n| --- | --- |\n| a | b |", C = "| V | U |\n| --- | --- |\n| a | 8 |\n| a | 0 |", D = "| W |\n| --- |\n| q |";
    expect(findCellLines(lines(`${A}\n\n${B}\n\n${C}\n\n${D}`), lines(`${B}\n\n${A}\n| 8 | b |\n\n${D}`), { table: 8, row: 8 })).toBeNull();
  });
  it("a table standing whole as another table of the text before does not compete (round 4, F2: R3)", () => {
    const w3 = "| Woche 1 | Stunden |\n| --- | --- |\n| Mo | 8 |\n| Di | 8 |\n| Mi | 8 |";
    const w4 = "| Woche 2 | Stunden |\n| --- | --- |\n| Di | 8 |\n| Mi | 8 |";
    // Two rows of the own table changed in place; the other table, unchanged, shares as many lines with the own one.
    expect(findCellLines(lines(`${w3}\n\n${w4}`), lines(`${w3.replace("| Mo | 8 |\n| Di | 8 |", "| Mo | 7 |\n| Di | 7 |")}\n\n${w4}`), { table: 0, row: 4 })).toEqual({ table: 0, row: 4 });
  });
  it("a table standing whole elsewhere is not taken where the alignment found the own one changed beside it (round 5)", () => {
    const own = "| T | U |\n| --- | --- |\n| a | 1 |\n| b | 2 |";
    // The own table's head renamed in place, and an unchanged copy of the old one put below: the copy is not proven.
    expect(findCellLines(lines(`I\n\n${own}\n\nE`), lines(`I\n\n${own.replace("| T | U |", "| T | V |")}\n\nE\n\n${own}`), { table: 2, row: 5 })).toBeNull();
  });
  it("a tie between the own table changed and a new table of another head is doubt (round 5)", () => {
    const own = "| H | K |\n| --- | --- |\n| a | 1 |\n| b | 2 |\n| c | 3 |";
    // Two rows of the own table changed; a new table below holds the two old rows: both share three lines with the own table.
    const after = `${own.replace("| a | 1 |\n| b | 2 |", "| x | 1 |\n| y | 2 |")}\n\nE\n\n| G | K |\n| --- | --- |\n| a | 1 |\n| b | 2 |`;
    expect(findCellLines(lines(`${own}\n\nE`), lines(after), { table: 0, row: 4 })).toBeNull();
  });
  it("a tie of two shared lines is doubt as well, even where the alignment found the own table (review round 5, F4)", () => {
    const own = "| H | K |\n| --- | --- |\n| a | 1 |";
    // The own head renamed in one cell (proven alone); a new table below shares the delimiter row and the open row too.
    const after = `${own.replace("| H | K |", "| H | L |")}\n\nE\n\n| G | M |\n| --- | --- |\n| a | 1 |`;
    expect(findCellLines(lines(`${own}\n\nE`), lines(`${own.replace("| H | K |", "| H | L |")}\n\nE`), { table: 0, row: 2 })).toEqual({ table: 0, row: 2 });
    expect(findCellLines(lines(`${own}\n\nE`), lines(after), { table: 0, row: 2 })).toBeNull();
  });
  it("counts an equal row as often as it stands in both tables (round 4, F2: R4)", () => {
    expect(sharedLines(["h", "x", "x", "y"], ["x", "y", "z"])).toBe(2);
    expect(sharedLines(["h", "x", "y"], ["x", "x", "y"])).toBe(2);
    expect(sharedLines(["x", "x"], ["x", "x", "x"])).toBe(2);
  });
  it("keeps the open row inside its own table: an equal row of a table further down is not it (round 5)", () => {
    const o = "| A | B |\n| --- | --- |\n| x | 1 |\n| x | 1 |\n| y | 2 |";
    // The equal rows of the own table changed; a new table below holds one of them and the open row as well.
    const after = `${o.replace("| x | 1 |\n| x | 1 |", "| x | 9 |\n| x | 8 |")}\n\n| G | H |\n| :-- | --- |\n| x | 1 |\n| y | 2 |\n\nEnde`;
    expect(findCellLines(lines(`${o}\n\nEnde`), lines(after), { table: 0, row: 4 })).toBeNull();
  });
  it("reads only the delimiter row by its alignments: a row of dashes as content is compared as written (round 3, F8)", () => {
    // Head renamed in one cell, and the own row's "-" written "---" elsewhere: two changed cells, not proven.
    expect(findCellLines(lines("| T | U |\n| - | - |\n| - | a |\nEnde"), lines("| T | V |\n| - | - |\n| --- | a |\nEnde"), { table: 0, row: 2 })).toBeNull();
    // The head renamed alone is one cell: proven.
    expect(findCellLines(lines("| T | U |\n| - | - |\n| - | a |\nEnde"), lines("| T | V |\n| - | - |\n| - | a |\nEnde"), { table: 0, row: 2 })).toEqual({ table: 0, row: 2 });
  });
  it("refuses where the text slides: two equal rows, one of them deleted", () => {
    expect(findCellLines(lines("| T |\n| - |\n| x |\n| x |"), lines("| T |\n| - |\n| x |"), { table: 0, row: 2 })).toBeNull();
  });
});

describe("findCellLines: a table in a quote, a callout, a list item (strand tabelle-im-container)", () => {
  const split = (text: string) => text.split("\n");
  it("finds the cell of a table in a quote or a callout again, the > never a cell", () => {
    for (const mark of ["> ", ">", "> > "]) {
      const own = [`${mark}| Ware | Preis |`, `${mark}| --- | --- |`, `${mark}| Brot | 3 |`, `${mark}| Milch | 2 |`].join("\n");
      const before = `# Note\n\n${own}\n\nEnde`;
      // A line above: the whole table one line down.
      expect(findCellLines(split(before), split(`Sync\n${before}`), { table: 2, row: 4 })).toEqual({ table: 3, row: 5 });
      // Another cell of the table changed from outside.
      expect(findCellLines(split(before), split(before.replace("| Milch | 2 |", "| Milch | 5 |")), { table: 2, row: 4 })).toEqual({ table: 2, row: 4 });
    }
    const callout = "> [!note] Liste\n> | Tag | Std |\n> | --- | --- |\n> | Mo | 8 |";
    expect(findCellLines(split(callout), split(`Sync\n\n${callout}`), { table: 1, row: 3 })).toEqual({ table: 3, row: 5 });
  });

  it("finds the cell of a table in a list item again, the marker on its first line never a cell", () => {
    for (const own of ["- | a | b |\n  | --- | --- |\n  | 1 | 2 |", "1. | a | b |\n   | --- | --- |\n   | 1 | 2 |", "- Item\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |", "[^1]: | a | b |\n    | --- | --- |\n    | 1 | 2 |"]) {
      const lines = split(own);
      const head = lines.findIndex((l) => l.includes("| a |"));
      expect(findCellLines(lines, split(`Sync\n${own}`), { table: head, row: head + 2 })).toEqual({ table: head + 1, row: head + 3 });
    }
  });

  it("two cells changed in a quote's table are still no proof, as outside a quote", () => {
    const before = "> | Ware | Preis |\n> | --- | --- |\n> | Brot | 3 |";
    expect(findCellLines(split(before), split("> | Ware | Kosten |\n> | --- | --- |\n> | Brot | 4 |"), { table: 0, row: 2 })).toBeNull();
  });
});

describe("a container comes or goes from outside, with and without a twin (review of 18.12., H1)", () => {
  // The own table's lines in a container: [lines, how many lines stand above its head].
  type Wrap = (rows: string[]) => [string[], number];
  const WRAPS: Record<string, Wrap> = {
    none: (r) => [r, 0],
    quote: (r) => [r.map((l) => `> ${l}`), 0],
    "quote, no space": (r) => [r.map((l) => `>${l}`), 0],
    callout: (r) => [["> [!note] Kasten", ...r.map((l) => `> ${l}`)], 1],
    "list item": (r) => [["- Punkt", "", ...r.map((l) => `  ${l}`)], 2],
    "marker line": (r) => [r.map((l, i) => (i === 0 ? `- ${l}` : `  ${l}`)), 0],
  };
  const names = Object.keys(WRAPS);
  function rng(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), a | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const split = (text: string) => text.split("\n");

  it("the cell is found where it is, or it is gone: never in another table (3 000 cases)", () => {
    const r = rng(18_12);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
    let found = 0, wrong = 0;
    const wrongs: string[] = [];
    for (let n = 0; n < 3000; n++) {
      const width = 2 + Math.floor(r() * 2);
      const cell = () => pick(["1", "a", "b", "0", "U", "Tag"]);
      const head = `| ${Array.from({ length: width }, () => pick(["U", "Tag", "Ware"])).join(" | ")} |`;
      const rows = Array.from({ length: 1 + Math.floor(r() * 3) }, () => `| ${Array.from({ length: width }, cell).join(" | ")} |`);
      const table = [head, `| ${Array(width).fill("---").join(" | ")} |`, ...rows];
      const wrapBefore = pick(names), wrapAfter = pick(names.filter((x) => x !== wrapBefore));
      const twin = r() < 0.6 ? pick(names) : null; // an unchanged copy of the table, in some container
      const twinAbove = r() < 0.5;
      const keepsTwin = r() < 0.8; // the copy stays, or it is the old table put beside it (a copy made from outside)
      const openRow = Math.floor(r() * rows.length);
      const block = (lines: string[]) => [...lines, ""];
      const [own0, ownAbove0] = WRAPS[wrapBefore](table);
      const [own1, ownAbove1] = WRAPS[wrapAfter](table);
      const twinLines = twin ? block(WRAPS[twin](table)[0]) : [];
      const intro = ["# Note", ""];
      const beforeLines = [...intro, ...(twin && twinAbove ? twinLines : []), ...block(own0), ...(twin && !twinAbove ? twinLines : []), "Ende"];
      const extraCopy = !twin || !keepsTwin ? block(own0) : [];
      const afterLines = [...intro, ...(twin && twinAbove && keepsTwin ? twinLines : []), ...block(own1), ...(twin && !twinAbove && keepsTwin ? twinLines : []), ...(r() < 0.5 ? extraCopy : []), "Ende"];
      const ownHeadBefore = intro.length + (twin && twinAbove ? twinLines.length : 0) + ownAbove0;
      const ownHeadAfter = intro.length + (twin && twinAbove && keepsTwin ? twinLines.length : 0) + ownAbove1;
      const at = { table: ownHeadBefore, row: ownHeadBefore + 2 + openRow };
      const got = findCellLines(beforeLines, afterLines, at);
      if (!got) continue;
      if (got.table === ownHeadAfter && got.row === ownHeadAfter + 2 + openRow) { found++; continue; }
      wrong++;
      if (wrongs.length < 5) wrongs.push(JSON.stringify({ before: beforeLines.join("\n"), after: afterLines.join("\n"), at, got }));
    }
    // Every doubt is held as not added; the text stays within reach. A wrong table is never proven.
    expect(wrongs).toEqual([]);
    expect(wrong).toBe(0);
    void found;
  });

  it("the smallest form of the review: the callout's table lost its > beside an unchanged copy of the callout", () => {
    const callout = ["> [!note] Kasten", "> | U | U | Tag |", "> | --- | --- | --- |", "> | 1 | 1 | b |", "> | 1 | a | 0 |"];
    const before = ["# Note", "", ...callout, "", "Ende"];
    const after = ["# Note", "", ...callout.slice(1).map((l) => l.slice(2)), "", "Ende", "", ...callout];
    expect(findCellLines(before, after, { table: 3, row: 6 })).toBeNull();
  });

  it("a table on a list marker line and the same table free are twins: the marker is no cell of the head", () => {
    const own = "- | a | b |\n  | --- | --- |\n  | 1 | 2 |";
    const free = "| a | b |\n| --- | --- |\n| 1 | 2 |";
    const before = split(`${own}\n\n${free}`);
    expect(findCellLines(before, split(`Sync\n${own}\n\n${free}`), { table: 0, row: 2 })).toBeNull();
  });

  it("without a twin, a line above still proves the cell in every container (the control)", () => {
    for (const name of names) {
      const [lines, above] = WRAPS[name](["| a | b |", "| --- | --- |", "| 1 | 2 |"]);
      const before = ["# Note", "", ...lines, "", "Ende"];
      expect(findCellLines(before, ["Sync", ...before], { table: 2 + above, row: 4 + above }), name).toEqual({ table: 3 + above, row: 5 + above });
    }
  });
});

describe("a cell carried over while the tree has not reached its table (strand wackler-tabelle-im-container)", () => {
  it("waits for the tree and puts the text into the cell, never 'gone'", async () => {
    // Few enough blocks that the table is in view, enough that one parse step per slice stands far above it.
    const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
    const doc = `${prose}\n\n${NOTE}`;
    const s = session(doc);
    let spy: { mockRestore(): void } | null = null;
    try {
      const f = openCell(s, 0, 0, 0);
      type(f, "Vollkornbrot");
      // Every look at the clock finds ten seconds gone: the editor's parse
      // slices end after one step, and the whole text given anew is read again
      // from its start, so at the redraw the tree stands far above the table.
      let now = Date.now();
      spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
      const outside = "Sync\n" + doc;
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: outside } });
      for (let i = 0; i < 5; i++) await flush();
      expect(getDiagnostics().map((d) => d.message), "the carrying over waited for the tree").toContain("table cell carrying over waits for the tree");
      expect(["not-found", "not-a-table"], "nothing was given up while the tree was short").not.toContain(outcome());
      spy.mockRestore();
      spy = null;
      forceFullParse(s.view);
      for (let i = 0; i < 10 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      expect(["reopened", "written"], "the text came into its cell").toContain(outcome());
      const f2 = field(s);
      if (f2) f2.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(outside.replace("| Brot | 3 |", "| Vollkornbrot | 3 |"));
      expect(toastStore.get().filter((t) => t.action), "no notice holds the text").toEqual([]);
    } finally {
      spy?.mockRestore();
      s.destroy();
    }
  });
});

describe("a second carrying over while one waits for the tree (strand wackler-tabelle-im-container)", () => {
  it("replaces the waiting one: the later text goes into the cell, the earlier one is held, nothing written twice", async () => {
    const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
    const doc = `${prose}\n\n${NOTE}`;
    const s = session(doc);
    let spy: { mockRestore(): void } | null = null;
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      let now = Date.now();
      spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
      const first = "Sync\n" + doc;
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: first } });
      // The carrying over runs in a microtask; no timer may run yet.
      await Promise.resolve();
      await Promise.resolve();
      expect(getDiagnostics().map((d) => d.message), "the first carrying over waits").toContain("table cell carrying over waits for the tree");
      spy.mockRestore();
      spy = null;
      // In the same tick, before the waiting one runs again: the tree is
      // whole, the same cell is opened anew, typed in and carried over again.
      forceFullParse(s.view);
      type(openCell(s, 0, 0, 0), "Roggenbrot");
      const second = "Mehr\n" + first;
      s.view.dispatch({ changes: { from: 0, insert: "Mehr\n" } });
      for (let i = 0; i < 10 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      await new Promise((r) => setTimeout(r, 120));
      const f = field(s);
      if (f) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      const final = s.view.state.doc.toString();
      expect(final, "the later text in its cell, nothing else changed").toBe(second.replace("| Brot | 3 |", "| Roggenbrot | 3 |"));
      expect(final.includes("Vollkornbrot"), "the earlier text is written nowhere").toBe(false);
      const held = toastStore.get().filter((t) => t.action).map((t) => String(t.message));
      expect(held.some((m) => m.includes("Vollkornbrot")), "the earlier text is held to copy").toBe(true);
      // Given up for a later one: the cell stands, the notice does not say it is gone (N3).
      expect(heldKeysOf("Vollkornbrot")).toEqual([NOTICE_OF["not-added"]]);
      expect(held.some((m) => m.includes("Roggenbrot")), "the later one is not").toBe(false);
    } finally {
      spy?.mockRestore();
      s.destroy();
    }
  });
});

/**
 * Every way a waiting carrying over ends (review of the table stack, 25.12.,
 * H1): the typed text stands in its cell or in the notice, never nowhere.
 * The clock jumps ten seconds at every look, so each parse slice takes one
 * step and the tree stands far above the table at the redraw.
 */
describe("a carrying over waiting for the tree always ends with the text in the cell or held (strand wackler-tabelle-im-container)", () => {
  const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
  const doc = `${prose}\n\n${NOTE}`;
  const waits = () => getDiagnostics().map((d) => d.message).filter((m) => m === "table cell carrying over waits for the tree").length;
  const heldTexts = () => toastStore.get().filter((t) => t.action).map((t) => String(t.message));
  /** A session with "Vollkornbrot" typed in the first body cell, carried over by a whole-text change and waiting. */
  async function waiting() {
    const s = session(doc);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + doc } });
    await Promise.resolve();
    await Promise.resolve();
    expect(waits(), "the carrying over waits").toBeGreaterThan(0);
    expect(outcome()).toBeNull();
    return { s, spy };
  }

  it("the editor taken down while it waits: the text is held", async () => {
    const { s, spy } = await waiting();
    try {
      s.destroy();
      await new Promise((r) => setTimeout(r, 120));
      expectHeldAs("not-added");
      expect(heldTexts().some((m) => m.includes("Vollkornbrot"))).toBe(true);
    } finally { spy.mockRestore(); }
  });

  it("another note given to the editor while it waits: the text is held, nothing written to it", async () => {
    const { s, spy } = await waiting();
    try {
      const other = NOTE.replace("Cells", "Other");
      s.view.setState(s.view.state.update({ changes: { from: 0, to: s.view.state.doc.length, insert: other } }).state);
      await new Promise((r) => setTimeout(r, 120));
      expectHeldAs("not-added");
      expect(heldTexts().some((m) => m.includes("Vollkornbrot"))).toBe(true);
      expect(s.view.state.doc.toString()).toBe(other);
    } finally { spy.mockRestore(); s.destroy(); }
  });

  it("a tree that never comes: past the bound the text is held", async () => {
    const { s, spy } = await waiting();
    const real = performance.now.bind(performance);
    let ahead = 0;
    const perf = vi.spyOn(performance, "now").mockImplementation(() => real() + ahead);
    try {
      // Past the bound before the next attempt: however far the tree came.
      ahead = 11_000;
      for (let i = 0; i < 20 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over stopped waiting for the tree");
      expectHeldAs("not-added");
      expect(heldTexts().some((m) => m.includes("Vollkornbrot"))).toBe(true);
      expect(s.view.state.doc.toString()).toBe("Sync\n" + doc);
    } finally { perf.mockRestore(); spy.mockRestore(); s.destroy(); }
  });

  it("two carried over in one round, both waiting: the earlier is held, the later goes into its cell (F-B1)", async () => {
    const s = session(doc);
    let spy: { mockRestore(): void } | null = null;
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      s.view.dispatch({ changes: { from: 0, insert: "Sync\n" } });
      // In the same task, before either carrying over runs: another cell of
      // the table drawn anew is opened, typed in and carried over.
      type(openCell(s, 0, 1, 0), "Hafermilch");
      s.view.dispatch({ changes: { from: 0, insert: "Mehr\n" } });
      // From here each parse slice takes one step: the text before each
      // change, read in a state of its own, is far from its table.
      let now = Date.now();
      spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
      await Promise.resolve();
      await Promise.resolve();
      expect(waits(), "both wait").toBeGreaterThan(1);
      spy.mockRestore();
      spy = null;
      for (let i = 0; i < 20 && !["reopened", "written"].includes(outcome() ?? ""); i++) await new Promise((r) => setTimeout(r, 60));
      await new Promise((r) => setTimeout(r, 150));
      const f = field(s);
      if (f) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(("Mehr\nSync\n" + doc).replace("| Milch | 2 |", "| Hafermilch | 2 |"));
      expect(heldTexts().some((m) => m.includes("Vollkornbrot")), "the earlier text is held").toBe(true);
      expect(heldTexts().some((m) => m.includes("Hafermilch"))).toBe(false);
    } finally { spy?.mockRestore(); s.destroy(); }
  });

  it("with the clock calm again and no update, it ends on its own (the timer)", async () => {
    const { s, spy } = await waiting();
    try {
      spy.mockRestore();
      for (let i = 0; i < 20 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      expect(["reopened", "written"]).toContain(outcome());
      const f = field(s);
      if (f) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(("Sync\n" + doc).replace("| Brot | 3 |", "| Vollkornbrot | 3 |"));
    } finally { spy.mockRestore(); s.destroy(); }
  });

  it("with the clock jumping on, the waiting attempts read on where the last one stopped and reach the table", async () => {
    const { s, spy } = await waiting();
    try {
      // Each attempt takes one parse step per state: begun anew each time, the
      // text before would never be read to its table.
      for (let i = 0; i < 100 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      expect(["reopened", "written"]).toContain(outcome());
      expect(waits(), "it waited").toBeGreaterThan(0);
      spy.mockRestore();
      const f = field(s);
      if (f) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(("Sync\n" + doc).replace("| Brot | 3 |", "| Vollkornbrot | 3 |"));
      expect(heldTexts()).toEqual([]);
    } finally { spy.mockRestore(); s.destroy(); }
  });
});

describe("a cell is never read from a tree that has not reached the end of its table (strand wackler-tabelle-im-container)", () => {
  // The first row (a tree read to the line below it would cut the table
  // short) and the last.
  for (const rowIndex of [0, 29]) {
    it(`each attempt on a part of the tree is unfinished, or the whole table with the right cell (row ${rowIndex})`, () => {
      const rows = Array.from({ length: 30 }, (_, i) => `| Ware ${i} | ${i} |`).join("\n");
      const table = `| Ware | Preis |\n| --- | --- |\n${rows}`;
      const prose = Array.from({ length: 6 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
      const beforeDoc = `${prose}\n\n${table}\n\nEnde\n`;
      const afterDoc = `Sync\n${beforeDoc}`;
      const head = beforeDoc.split("\n").indexOf("| Ware | Preis |");
      const own = session(NOTE);
      const lang = own.view.state.facet(language)!;
      own.destroy();
      let now = Date.now();
      const spy = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
      try {
        const state = EditorState.create({ doc: afterDoc, extensions: lang.extension });
        const reading: CarryReading = { before: null, budget: 100 };
        const at = { table: head, row: head + 2 + rowIndex };
        let unfinished = 0;
        let result: ReturnType<typeof carriedCellNow> = "unfinished";
        for (let i = 0; i < 2000 && result === "unfinished"; i++) {
          result = carriedCellNow(Text.of(beforeDoc.split("\n")), state, at, "body", 0, reading);
          if (result === "unfinished") unfinished++;
        }
        expect(unfinished, "the tree came step by step").toBeGreaterThan(2);
        expect(result).not.toBeNull();
        expect(result).not.toBe("unfinished");
        if (result && result !== "unfinished") {
          expect(result.row).toBe(rowIndex);
          expect(result.current).toBe(`Ware ${rowIndex}`);
          expect(result.model.rows.length).toBe(30);
          expect(state.doc.lineAt(result.table.to).text).toBe("| Ware 29 | 29 |");
        }
      } finally { spy.mockRestore(); }
    });
  }
});

describe("a waiting carrying over comes back while another cell is open (review of 28.12., H2)", () => {
  const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
  const T1 = "| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |";
  const T0 = "| Name | Wert |\n| --- | --- |\n| a | 1 |\n| b | 2 |";
  const heldTexts = () => toastStore.get().filter((t) => t.action).map((t) => String(t.message));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /**
   * "Vollkornbrot" typed in "Brot" of `T1` (table `t1` of the drawn ones),
   * carried over by a change from outside and waiting for the tree; then the
   * tree reaches the table, and the person opens another cell and types
   * `otherText` before the waiting one runs.
   */
  async function scenario(doc: string, t1: number, other: [number, number, number], otherText: string) {
    const s = session(doc);
    type(openCell(s, t1, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + doc } });
    await Promise.resolve();
    await Promise.resolve();
    expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
    expect(field(s), "the field is gone while it waits").toBeNull();
    clock.mockRestore();
    forceFullParse(s.view);
    type(openCell(s, ...other), otherText);
    for (let i = 0; i < 10 && outcome() === null; i++) await sleep(60);
    const f = field(s);
    const open = f ? { value: f.value, focused: document.activeElement === f } : null;
    if (f) f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    const count = (t: string) => text.split(t).length - 1;
    // Every row of every table as it was drawn: two cells, nothing appended.
    for (const line of text.split("\n").filter((l) => l.startsWith("|"))) expect(line).toMatch(/^\| [^|]* \| [^|]* \|$/);
    expect(text.startsWith("Sync\n")).toBe(true);
    expect(text.endsWith("Ende\n")).toBe(true);
    return { open, text, count, outcome: outcome() };
  }

  it("S1 another cell of the same table: both texts in their cells, the other field kept its focus", async () => {
    const r = await scenario(`${prose}\n\n${T1}\n\nEnde\n`, 0, [0, 1, 0], "Hafermilch");
    expect(r.outcome).toBe("written");
    expect(r.open).toEqual({ value: "Hafermilch", focused: true });
    expect(r.text).toContain("| Vollkornbrot | 3 |\n| Hafermilch | 2 |");
    expect(heldTexts()).toEqual([]);
  });

  it("S2 the same cell opened again and typed anew: what waited is held, what is typed now is written", async () => {
    const r = await scenario(`${prose}\n\n${T1}\n\nEnde\n`, 0, [0, 0, 0], "Roggenbrot");
    expect(r.outcome).toBe("kept-reopened");
    expect(heldKeysOf("Vollkornbrot")).toEqual([NOTICE_OF["kept-reopened"]]);
    expect(r.open).toEqual({ value: "Roggenbrot", focused: true });
    expect(r.count("Vollkornbrot")).toBe(0);
    expect(heldTexts().filter((m) => m.includes("Vollkornbrot"))).toHaveLength(1);
    expect(r.text).toContain("| Roggenbrot | 3 |\n| Milch | 2 |");
  });

  it("S3 a cell of another table above: both texts in their cells", async () => {
    const r = await scenario(`${prose}\n\n${T0}\n\nMitte\n\n${T1}\n\nEnde\n`, 1, [0, 0, 1], "einhundertzwanzig");
    expect(r.outcome).toBe("written");
    expect(r.open).toEqual({ value: "einhundertzwanzig", focused: true });
    expect(r.text).toContain("| a | einhundertzwanzig |");
    expect(r.text).toContain("| Vollkornbrot | 3 |");
    expect(heldTexts()).toEqual([]);
  });

  it("S4 a cell of another table below: both texts in their cells", async () => {
    const r = await scenario(`${prose}\n\n${T1}\n\nMitte\n\n${T0}\n\nEnde\n`, 0, [1, 0, 1], "einhundertzwanzig");
    expect(r.outcome).toBe("written");
    expect(r.open).toEqual({ value: "einhundertzwanzig", focused: true });
    expect(r.text).toContain("| a | einhundertzwanzig |");
    expect(r.text).toContain("| Vollkornbrot | 3 |");
    expect(heldTexts()).toEqual([]);
  });

  it("something writes while the carried field is opened: nothing is written from the note read before, it is read again", async () => {
    const doc = `${prose}\n\n${T1}\n\nEnde\n`;
    const s = session(doc);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + doc } });
    await Promise.resolve();
    await Promise.resolve();
    clock.mockRestore();
    forceFullParse(s.view);
    // The first time the carried field takes the focus, something writes into
    // the table (what lost the focus, the editor's own focus handling).
    let wrote = false;
    s.view.contentDOM.addEventListener("focusin", (e) => {
      if (wrote || !(e.target instanceof HTMLTextAreaElement)) return;
      wrote = true;
      const at = s.view.state.doc.toString().indexOf("| Milch | 2 |");
      s.view.dispatch({ changes: { from: at + 2, to: at + 7, insert: "Hafermilch" } });
    });
    for (let i = 0; i < 10 && outcome() === null; i++) await sleep(60);
    expect(wrote).toBe(true);
    const f = field(s);
    expect(f?.value).toBe("Vollkornbrot");
    f!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Vollkornbrot | 3 |\n| Hafermilch | 2 |\n\nEnde\n");
    for (const line of text.split("\n").filter((l) => l.startsWith("|"))) expect(line).toMatch(/^\| [^|]* \| [^|]* \|$/);
    expect(heldTexts()).toEqual([]);
  });

  /**
   * "Vollkornbrot" typed in "Brot" of table `t1`, carried over and waiting
   * for the tree; then the tree reaches it and `then` runs in the same tick,
   * before the waiting one does.
   */
  async function waiting(doc: string, t1: number, then: (s: S) => void) {
    const s = session(doc);
    type(openCell(s, t1, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + doc } });
    await Promise.resolve();
    await Promise.resolve();
    expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
    clock.mockRestore();
    forceFullParse(s.view);
    then(s);
    return s;
  }
  /** Writes into the note each time a cell field takes the focus, `times` times at most; counts them. */
  function writesOnFocus(s: S, times: number) {
    const wrote = { n: 0 };
    s.view.contentDOM.addEventListener("focusin", (e) => {
      if (wrote.n >= times || !(e.target instanceof HTMLTextAreaElement)) return;
      wrote.n++;
      s.view.dispatch({ changes: { from: s.view.state.doc.length, insert: "x" } });
    });
    return wrote;
  }
  /** Where "Vollkornbrot" stands once nothing more runs: in the note, in an open field, in a held notice. */
  function whereItStands(s: S) {
    const inNote = s.view.state.doc.toString().split("Vollkornbrot").length - 1;
    const inFields = [...s.view.dom.querySelectorAll<HTMLTextAreaElement>("textarea.cm-md-table-input")].filter((f) => f.value === "Vollkornbrot").length;
    const held = heldTexts().filter((m) => m.includes("Vollkornbrot")).length;
    return { inNote, inFields, held };
  }

  it("G5 outside changes the waiting cell while a cell of another table is open: the value from outside stays, what waited is held (review of 28.12., M7c)", async () => {
    const doc = `${prose}\n\n${T0}\n\nMitte\n\n${T1}\n\nEnde\n`;
    const s = await waiting(doc, 1, (s) => {
      type(openCell(s, 0, 0, 1), "einhundert");
      s.applyExternalText(s.view.state.doc.toString().replace("| Brot | 3 |", "| Weissbrot | 3 |"));
    });
    for (let i = 0; i < 10 && outcome() === null; i++) await sleep(60);
    expectHeldAs("kept-elsewhere");
    const f = field(s);
    expect(f?.value).toBe("einhundert");
    f!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Weissbrot | 3 |");
    expect(text).toContain("| a | einhundert |");
    expect(text).not.toContain("Vollkornbrot");
    expect(heldTexts().filter((m) => m.includes("Vollkornbrot"))).toHaveLength(1);
  });

  it("something writes on the first two focuses of the carried field: it is read again and opens, nothing held (review of 28.12., M4, M14)", async () => {
    let wrote = { n: 0 };
    const s = await waiting(`${prose}\n\n${T1}\n\nEnde\n`, 0, (s) => { wrote = writesOnFocus(s, 2); });
    for (let i = 0; i < 10 && outcome() === null && !field(s); i++) await sleep(60);
    await sleep(60);
    expect(wrote.n).toBe(2);
    expect(whereItStands(s)).toEqual({ inNote: 0, inFields: 1, held: 0 });
    expect(s.view.dom.querySelectorAll("textarea.cm-md-table-input")).toHaveLength(1);
    const f = field(s)!;
    expect(document.activeElement).toBe(f);
    f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 2 |");
    expect(heldTexts()).toEqual([]);
  });

  it("something writes on every focus of the carried field: read again a bounded number of times, then held, never lost nor doubled (review of 28.12., M5, M8b, M14)", async () => {
    let wrote = { n: 0 };
    const s = await waiting(`${prose}\n\n${T1}\n\nEnde\n`, 0, (s) => { wrote = writesOnFocus(s, 1000); });
    for (let i = 0; i < 10 && outcome() === null && heldTexts().length === 0; i++) await sleep(60);
    await sleep(60);
    expect(wrote.n).toBeLessThanOrEqual(4);
    const where = whereItStands(s);
    s.destroy();
    expect(where.inNote + where.inFields + where.held).toBe(1);
    expect(where.inNote).toBe(0);
    // Held after reading again: the cell stands, the notice does not say it is gone (N3).
    if (where.held) expectHeldAs("not-added");
  });

  // Review of 28.12., round 3, N3: the notice says what is known.
  it("N3 the same cell opened again, nothing typed: what waited is held as opened again, the field shows the cell", async () => {
    const s = await waiting(`${prose}\n\n${T1}\n\nEnde\n`, 0, (s) => { openCell(s, 0, 0, 0); });
    for (let i = 0; i < 10 && outcome() === null; i++) await sleep(60);
    expectHeldAs("kept-reopened");
    expect(field(s)?.value).toBe("Brot");
    expect(s.view.state.doc.toString()).not.toContain("Vollkornbrot");
    s.destroy();
  });

  it("N3 the same cell written and opened again by the person meanwhile: changed elsewhere wins over opened again", async () => {
    const s = await waiting(`${prose}\n\n${T1}\n\nEnde\n`, 0, (s) => {
      type(openCell(s, 0, 0, 0), "Roggenbrot");
      field(s)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      openCell(s, 0, 0, 0);
    });
    for (let i = 0; i < 10 && outcome() === null; i++) await sleep(60);
    expect(s.view.state.doc.toString()).toContain("| Roggenbrot | 3 |");
    // Both hold: the cell is no longer what the waiting field stood over, and its field is open again.
    expectHeldAs("kept-elsewhere");
    expect(field(s)?.value).toBe("Roggenbrot");
    s.destroy();
  });
});

describe("a cell's field or its carrying over never stays behind when the note is left (strand zelle-offen-beim-zerstoeren, review of 28.12., F1 and F3)", () => {
  const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
  const DOC = `${prose}\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n`;
  const heldTexts = () => toastStore.get().filter((t) => t.action).map((t) => String(t.message));
  const held = (text: string) => heldTexts().filter((m) => m.includes(text)).length;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const count = (doc: string, text: string) => doc.split(text).length - 1;
  /** "Vollkornbrot" typed in "Brot", carried over by a change from outside and waiting for the tree. */
  async function waitingCarry() {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + DOC } });
    await Promise.resolve();
    await Promise.resolve();
    clock.mockRestore();
    expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
    expect(field(s)).toBeNull();
    return s;
  }

  it("N3 the note left while a carrying over waits and the tree is still short: held as not added, never gone", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    try {
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + DOC } });
      await Promise.resolve();
      await Promise.resolve();
      expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
      // Leaving reads the tree within its own deadline; on this clock no slice gets past one step.
      s.leaveTableCells();
    } finally { clock.mockRestore(); }
    expectHeldAs("not-added");
    expect(s.view.state.doc.toString()).toBe("Sync\n" + DOC);
    s.destroy();
  });

  it("the host leaves the cells before it reads the text: what the open field holds is in the note", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.leaveTableCells();
    const text = s.view.state.doc.toString();
    s.destroy();
    await sleep(60);
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 2 |");
    expect(heldTexts()).toEqual([]);
  });

  it("Q4c taken down with a typed open field and nothing left first: what was typed is held, not dropped", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.destroy();
    await sleep(60);
    expect(held("Vollkornbrot")).toBe(1);
    // Taken down outside an update: the cell may stand, the notice does not say it is gone (N3).
    expectHeldAs("not-added");
  });

  it("Q4c an open field nobody typed in goes without a notice", async () => {
    const s = session(DOC);
    openCell(s, 0, 0, 0);
    s.destroy();
    await sleep(60);
    expect(heldTexts()).toEqual([]);
  });

  it("Q4a a change from outside and the take-down in the same tick: held", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.applyExternalText("Sync\n" + DOC);
    s.destroy();
    await sleep(60);
    expect(held("Vollkornbrot")).toBe(1);
    expectHeldAs("not-added");
  });

  it("a change from outside, then the host leaves the cells in the same tick: the carrying over writes now", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.applyExternalText("Sync\n" + DOC);
    s.leaveTableCells();
    const text = s.view.state.doc.toString();
    s.destroy();
    await sleep(60);
    expect(text.startsWith("Sync\n")).toBe(true);
    expect(count(text, "Vollkornbrot")).toBe(1);
    expect(text).toContain("| Vollkornbrot | 3 |");
    expect(heldTexts()).toEqual([]);
  });

  it("Q4b a change from outside and another note given to the editor in the same tick: held", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.applyExternalText("Sync\n" + DOC);
    s.view.setState(s.view.state.update({ changes: { from: 0, to: s.view.state.doc.length, insert: "Andere Notiz\n" } }).state);
    await sleep(60);
    s.destroy();
    expect(held("Vollkornbrot")).toBe(1);
    expectHeldAs("not-added");
  });

  it("Q4d the source mode with a typed open field: written before the swap", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    s.setMode("source");
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 2 |");
    expect(heldTexts()).toEqual([]);
  });

  it("the note made read-only with a typed open field: written before", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 1, 1), "zwanzig");
    s.setEditable(false);
    await sleep(60);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Milch | zwanzig |");
    expect(heldTexts()).toEqual([]);
  });

  it("I3 the source mode while one waits and another cell is open: both texts in their cells", async () => {
    const s = await waitingCarry();
    forceFullParse(s.view);
    type(openCell(s, 0, 1, 0), "Hafermilch");
    s.setMode("source");
    await sleep(60);
    s.setMode("live");
    await sleep(200);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Hafermilch | 2 |");
    expect(count(text, "Vollkornbrot") + held("Vollkornbrot")).toBe(1);
    expect(count(text, "Hafermilch")).toBe(1);
    for (const line of text.split("\n").filter((l) => l.startsWith("|"))) expect(line).toMatch(/^\| [^|]* \| [^|]* \|$/);
  });

  it("F3 the app goes while one waits for the tree: it writes now, with the tree read as far as it takes", async () => {
    const s = await waitingCarry();
    leaveAllTableCells();
    const text = s.view.state.doc.toString();
    await sleep(200);
    expect(count(s.view.state.doc.toString(), "Vollkornbrot")).toBe(1);
    s.destroy();
    expect(text.startsWith("Sync\n")).toBe(true);
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 2 |");
    expect(heldTexts()).toEqual([]);
    expect(outcome()).toBe("written");
  });

  it("F3 the app goes while one waits, the table's lines not proven: not-a-table, held as not added, nothing written", async () => {
    const s = await waitingCarry();
    writes.refuse = true;
    const before = s.view.state.doc.toString();
    leaveAllTableCells();
    await sleep(200);
    expect(s.view.state.doc.toString()).toBe(before);
    s.destroy();
    expectHeldAs("not-a-table");
  });

  it("F3 the app goes while an open field has the text: written, once", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    leaveAllTableCells();
    leaveAllTableCells();
    const text = s.view.state.doc.toString();
    s.destroy();
    await sleep(60);
    expect(count(text, "Vollkornbrot")).toBe(1);
    expect(heldTexts()).toEqual([]);
  });

  it("O3 another cell clicked from a typed field: the text is written and the cell clicked opens with the focus", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    // The click on the other cell; its field comes back in the table drawn
    // anew after the one left wrote (carried over, a microtask later).
    s.view.dom.querySelectorAll<HTMLTableElement>("table.cm-md-table")[0].tBodies[0].rows[1].cells[1]
      .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
    await sleep(60);
    expect(s.view.dom.querySelectorAll("textarea.cm-md-table-input")).toHaveLength(1);
    expect(field(s)?.value).toBe("2");
    expect(document.activeElement).toBe(field(s));
    expect(s.view.state.doc.toString()).toContain("| Vollkornbrot | 3 |");
    type(field(s)!, "20");
    field(s)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 20 |");
    expect(heldTexts()).toEqual([]);
  });

  it("F3 the app goes while one waits and the tree cannot be read in time even then: held, never left waiting", async () => {
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    try {
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + DOC } });
      await Promise.resolve();
      await Promise.resolve();
      expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
      // Still no tree in reach when the app goes.
      leaveAllTableCells();
      expect(held("Vollkornbrot")).toBe(1);
    } finally { clock.mockRestore(); }
    await sleep(200);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(count(text, "Vollkornbrot")).toBe(0);
    expect(held("Vollkornbrot")).toBe(1);
  });

  it("F3 a long note that takes more than one parse step: settling reads the tree within its deadline and writes", async () => {
    // Long enough that the tree is not read in one step (the deadline of
    // settling counts, review 1, F4: with no time at all it was held).
    const long = Array.from({ length: 6000 }, (_, i) => `Absatz ${i} mit etwas mehr Text, damit die Notiz lang wird.`).join("\n\n");
    // The note grows by the change from outside: the table now stands behind it.
    const s = session(DOC);
    type(openCell(s, 0, 0, 0), "Vollkornbrot");
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    try {
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: `${long}\n\n${DOC}` } });
      await Promise.resolve();
      await Promise.resolve();
    } finally { clock.mockRestore(); }
    expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
    leaveAllTableCells();
    const text = s.view.state.doc.toString();
    s.destroy();
    await sleep(60);
    expect(text).toContain("| Vollkornbrot | 3 |\n| Milch | 2 |");
    expect(heldTexts()).toEqual([]);
  });

  it("F1 an editor that owes nothing more is let go at once, not kept until the window goes", async () => {
    expect(tableCellViewsOwingForTests()).toBe(0);
    // Five notes, a cell opened in each and closed with Escape, then left.
    for (let i = 0; i < 5; i++) {
      const s = session(DOC);
      const f = openCell(s, 0, 0, 0);
      expect(tableCellViewsOwingForTests()).toBe(1);
      f.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      expect(tableCellViewsOwingForTests()).toBe(0);
      s.destroy();
    }
    // A typed field taken down: held, and the editor goes with it.
    const typed = session(DOC);
    type(openCell(typed, 0, 0, 0), "Vollkornbrot");
    typed.destroy();
    await sleep(60);
    expect(held("Vollkornbrot")).toBe(1);
    expect(tableCellViewsOwingForTests()).toBe(0);
  });

  it("F1 an editor whose carrying over waits stays owing until it ends, and its text is never lost", async () => {
    const s = await waitingCarry();
    expect(tableCellViewsOwingForTests()).toBe(1);
    leaveAllTableCells();
    expect(tableCellViewsOwingForTests()).toBe(0);
    const text = s.view.state.doc.toString();
    s.destroy();
    expect(text).toContain("| Vollkornbrot | 3 |");
    // One waiting, then taken down: held, and let go.
    const t = await waitingCarry();
    t.destroy();
    await sleep(200);
    expect(held("Vollkornbrot")).toBe(1);
    expect(tableCellViewsOwingForTests()).toBe(0);
  });

  it("F1 a list emptied at once lets the editor go as the last entry's own leaving does", () => {
    expect(tableCellViewsOwingForTests()).toBe(0);
    const s = session(DOC);
    const fields = openCellFieldsOf(s.view), carries = pendingCellCarriesOf(s.view);
    const a = () => {}, b = () => {};
    fields.add(a);
    carries.add(b);
    expect(tableCellViewsOwingForTests()).toBe(1);
    // One list emptied, the other still owes: the editor stays.
    fields.clear();
    expect(tableCellViewsOwingForTests()).toBe(1);
    // Both empty: it goes, at once.
    carries.clear();
    expect(tableCellViewsOwingForTests()).toBe(0);
    // And it comes back with the next entry.
    fields.add(a);
    expect(tableCellViewsOwingForTests()).toBe(1);
    fields.clear();
    expect(tableCellViewsOwingForTests()).toBe(0);
    s.destroy();
  });

  it("one that waited and is then taken down without being left: held once", async () => {
    const s = await waitingCarry();
    s.destroy();
    await sleep(200);
    expect(held("Vollkornbrot")).toBe(1);
  });
});

/**
 * Review of 25.12. and 28.12. (F-B2): what only a tree read part of the way
 * tells apart. The clock jumps while the change comes in, so the editor's own
 * tree and the text before (`reading.before`) hold one parse step; then the
 * clock is calm again, and the carrying over reads on from there.
 */
describe("a carrying over read from trees that stop part of the way (review of 25.12. and 28.12., F-B2)", () => {
  const prose = Array.from({ length: 10 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
  const waits = () => getDiagnostics().map((d) => d.message).filter((m) => m === "table cell carrying over waits for the tree").length;
  /** `typed` in the cell `at`, carried over by a whole-text change made while each parse slice takes one step. */
  async function waitingOnAShortTree(doc: string, at: [number, number, number], typed: string, outside = (d: string) => "Sync\n" + d) {
    const s = session(doc);
    type(openCell(s, ...at), typed);
    let now = Date.now();
    const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
    try {
      s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: outside(doc) } });
      await Promise.resolve();
      await Promise.resolve();
    } finally { clock.mockRestore(); }
    expect(waits(), "the carrying over waits").toBeGreaterThan(0);
    return s;
  }

  it("the note left at once from a short tree, a row below the first: the text before and now are read to the table's end, the text lands in its row", async () => {
    // Asked to stop one line below the delimiter row, the parse still ends
    // the table it is in and reads the line below it (lezer ends a block
    // before it stops), so the length check after it (mutant B1) has nothing
    // left to catch here; this holds the reading on such a tree.
    const doc = `${prose}\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n| Eier | 6 |\n\nEnde\n`;
    const s = await waitingOnAShortTree(doc, [0, 1, 0], "Hafermilch");
    try {
      s.leaveTableCells();
      expect(outcome()).toBe("written");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + doc.replace("| Milch | 2 |", "| Hafermilch | 2 |"));
      expect(toastStore.get().filter((t) => t.action)).toEqual([]);
    } finally { s.destroy(); }
  });

  it("B7 the note left while the editor's own tree stands above a table in a list item: written with the tree it was read from, the indent kept", async () => {
    // The item begins above the table: its indent is a container of the
    // table, read from the tree (a write that read it from the state's own,
    // short tree would find no container and write the row without it).
    const doc = `${prose}\n\n10. Liste\n\n    | Ware | Preis |\n    | --- | --- |\n    | Brot | 3 |\n    | Milch | 2 |\n\nEnde\n`;
    const s = await waitingOnAShortTree(doc, [0, 1, 0], "Hafermilch");
    try {
      // The state's own tree (what a write without the given tree reads its
      // quote from) has not reached the table.
      expect(syntaxTree(s.view.state).length).toBeLessThan(s.view.state.doc.toString().indexOf("10. Liste"));
      s.leaveTableCells();
      expect(outcome()).toBe("written");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + doc.replace("    | Milch | 2 |", "    | Hafermilch | 2 |"));
      expect(toastStore.get().filter((t) => t.action)).toEqual([]);
    } finally { s.destroy(); }
  });

  it("B7 the waiting carrying over woken by its timer where the field cannot have the focus back: written with the tree it was read from, the indent kept", async () => {
    const doc = `${prose}\n\n10. Liste\n\n    | Ware | Preis |\n    | --- | --- |\n    | Brot | 3 |\n    | Milch | 2 |\n\nEnde\n`;
    const focus = HTMLTextAreaElement.prototype.focus;
    const s = await waitingOnAShortTree(doc, [0, 1, 0], "Hafermilch");
    try {
      HTMLTextAreaElement.prototype.focus = function () {};
      // No transaction: the state's own tree stays where it was, only the
      // carrying over reads further, at each tick of its timer.
      expect(syntaxTree(s.view.state).length).toBeLessThan(s.view.state.doc.toString().indexOf("10. Liste"));
      for (let i = 0; i < 100 && outcome() === null; i++) await new Promise((r) => setTimeout(r, 60));
      expect(outcome()).toBe("written");
      expect(s.view.state.doc.toString()).toBe("Sync\n" + doc.replace("    | Milch | 2 |", "    | Hafermilch | 2 |"));
    } finally {
      HTMLTextAreaElement.prototype.focus = focus;
      s.destroy();
    }
  });

  it("B12 the editor's next update wakes the waiting carrying over at once, not only its timer", async () => {
    const doc = `${prose}\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n`;
    const s = await waitingOnAShortTree(doc, [0, 0, 0], "Vollkornbrot");
    try {
      // The tree read to the end with an update (an empty dispatch): the
      // waiting one runs in a microtask after it, before any timer.
      forceFullParse(s.view);
      for (let i = 0; i < 5; i++) await Promise.resolve();
      expect(outcome(), "it ran with the update").toBe("reopened");
      expect(field(s)?.value).toBe("Vollkornbrot");
    } finally { s.destroy(); }
  });

  it("N8 a waiting attempt reads at most its own short budget of the tree, not the first attempt's", async () => {
    // The change from outside puts a text above the table long enough that no
    // attempt reaches it: each one uses its whole budget on the text now.
    const long = Array.from({ length: 3000 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
    const doc = `${prose}\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n\nEnde\n`;
    const s = await waitingOnAShortTree(doc, [0, 0, 0], "Vollkornbrot", (d) => `${long}\n\n${d}`);
    // A clock that moves one millisecond at every look: the looks one attempt
    // takes are the milliseconds of its parse budget.
    let now = Date.now();
    let looks = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => { looks++; return (now += 1); });
    try {
      s.view.dispatch({});
      looks = 0;
      for (let i = 0; i < 5; i++) await Promise.resolve();
      const taken = looks;
      expect(outcome(), "still waiting").toBeNull();
      // 100 ms for an attempt that waits (the first had 200), and a few looks
      // for the short text before, which it reads to its end.
      expect(taken).toBeGreaterThan(90);
      expect(taken).toBeLessThan(170);
    } finally { clock.mockRestore(); s.destroy(); }
  });
});

describe("the places that log `not-found` and `not-a-table` say only that the text was not added (decision of 30.12., variant A)", () => {
  it("the field's own Enter, the table's lines not proven: not-a-table, nothing written", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      writes.refuse = true;
      field(s)!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await flush();
      expect(s.view.state.doc.toString()).toBe(NOTE);
      expectHeldAs("not-a-table");
    } finally {
      s.destroy();
    }
  });

  it("carried over without the focus, another row changed, the table's lines not proven: not-a-table, nothing written", async () => {
    const s = session(NOTE);
    const focus = HTMLTextAreaElement.prototype.focus;
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      HTMLTextAreaElement.prototype.focus = function () {};
      writes.refuse = true;
      const after = NOTE.replace("| Milch | 2 |", "| Milch | 5 |");
      s.applyExternalText(after);
      await flush(); await flush();
      HTMLTextAreaElement.prototype.focus = focus;
      expect(s.view.state.doc.toString()).toBe(after);
      expectHeldAs("not-a-table");
    } finally {
      HTMLTextAreaElement.prototype.focus = focus;
      s.destroy();
    }
  });

  it("the cell not found in the text now (the table removed): not-found, nothing written", async () => {
    const s = session(NOTE);
    try {
      type(openCell(s, 0, 0, 0), "Vollkornbrot");
      const after = "# Cells\n\nIntro line\n\nEnde\n";
      s.applyExternalText(after);
      await flush(); await flush();
      expect(s.view.state.doc.toString()).toBe(after);
      expectHeldAs("not-found");
    } finally {
      s.destroy();
    }
  });
});
