// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
/** What the editor's save held each time `noteSaver.flushAll` ran. */
const flushed: (string | null)[] = [];
let pendingNow: () => string | null = () => null;
vi.mock("./syncService", () => ({ foregroundSync: vi.fn() }));
vi.mock("./pim/pimService", () => ({ pimForegroundSync: vi.fn() }));
vi.mock("./draftJournal", () => ({ flushDrafts: vi.fn() }));
vi.mock("./sessionState", () => ({ flushNavSave: vi.fn() }));
vi.mock("./widgetService", () => ({ refreshWidgets: vi.fn(), catchUpWidgets: vi.fn() }));
vi.mock("./intentService", () => ({ refreshIntentDirectory: vi.fn(), catchUpIntents: vi.fn() }));
vi.mock("@plainva/ui/mail", () => ({ releaseMailSessions: vi.fn() }));
vi.mock("./vaultService", () => ({ noteSaver: { flushAll: vi.fn(() => { flushed.push(pendingNow()); }) } }));
import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, toast, toastStore, type EditorSessionDeps } from "@plainva/ui";
import { getDiagnostics, clearDiagnosticsForTests } from "../../../../packages/ui/src/services/diagnosticsLog";
import { ensureSyntaxTree } from "../../../../packages/ui/node_modules/@codemirror/language";
import { onAppBackground } from "./appLifecycle";
import "@plainva/ui/i18n";

/**
 * The phone's app goes to the background (`onAppBackground`), where Android
 * may end it without a word: what a table cell still holds is in the text
 * `noteSaver.flushAll` saves, not written after it (strand
 * zelle-offen-beim-zerstoeren, review 1, F3 and F4; the desktop's twin is
 * apps/desktop/src/services/beforeLeavingTableCells.test.ts). Taken over from
 * the reviewer's probe of the order.
 */
type ParsedView = { state: Parameters<typeof ensureSyntaxTree>[0]; dispatch: (t: object) => void };
function forceFullParse(view: ParsedView, upto: number) {
  for (let i = 0; i < 200 && !ensureSyntaxTree(view.state, upto, 1000); i++);
  view.dispatch({});
}
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number };
  if (!w.requestAnimationFrame) w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});
afterEach(() => { for (const t of toastStore.get()) toast.dismiss(t.id); clearDiagnosticsForTests(); document.body.innerHTML = ""; flushed.length = 0; });

const fakeI18n = { t: (k: string) => k, language: "en" } as unknown as I18nInstance;
let pending: string | null = null;
function session(doc: string) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const d: EditorSessionDeps = {
    queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
    handlePaste: () => false, handleDrop: () => false, onDocChanged: (v) => { pending = v.state.doc.toString(); }, onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
    onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(),
    buildNoteEmbedExtension: (_ctx, isLive) => buildNoteEmbedCoreExtension({ render: (c) => { c.textContent = "e"; return () => {}; } }, isLive),
  };
  const s = createEditorSession({ parent, doc, mode: "live", vaultPath: "", i18n: fakeI18n, headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" }, deps: { current: d }, editable: true, touchInput: false });
  forceFullParse(s.view, doc.length);
  pending = null;
  pendingNow = () => pending;
  return s;
}
type S = ReturnType<typeof session>;
function openCell(s: S) {
  const t = s.view.dom.querySelectorAll<HTMLTableElement>("table.cm-md-table")[0];
  t.tBodies[0].rows[0].cells[0].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
  return s.view.dom.querySelector<HTMLTextAreaElement>("textarea.cm-md-table-input")!;
}
function type(f: HTMLTextAreaElement, text: string) { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); }
const held = (text: string) => toastStore.get().filter((t) => t.action && String(t.message).includes(text)).length;
const prose = Array.from({ length: 6 }, (_, i) => `Zeile ${i} mit etwas Text.`).join("\n\n");
const DOC = `${prose}\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n`;

async function waitingCarry(s: S) {
  type(openCell(s), "Vollkornbrot");
  let now = Date.now();
  const clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000));
  try {
    s.view.dispatch({ changes: { from: 0, to: s.view.state.doc.length, insert: "Sync\n" + DOC } });
    await Promise.resolve();
    await Promise.resolve();
  } finally { clock.mockRestore(); }
  expect(getDiagnostics().map((d) => d.message)).toContain("table cell carrying over waits for the tree");
}

async function background(s: S, clockDuring = false) {
  let clock: { mockRestore(): void } | null = null;
  if (clockDuring) { let now = Date.now(); clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000)); }
  try { onAppBackground(); } finally { clock?.mockRestore(); }
  await vi.dynamicImportSettled();
  await new Promise((r) => setTimeout(r, 50));
  const atFlush = [...flushed];
  s.destroy();
  return atFlush;
}

describe("the phone's app goes to the background while a table cell holds what was typed (strand zelle-offen-beim-zerstoeren)", () => {
  it("an open field with the focus: in the text flushAll saves", async () => {
    const s = session(DOC);
    type(openCell(s), "Vollkornbrot");
    const atFlush = await background(s);
    expect(atFlush).toHaveLength(1);
    expect(atFlush[0]).toContain("| Vollkornbrot | 3 |");
  });

  it("a carrying over waiting for the tree: written before flushAll, which saves it", async () => {
    const s = session(DOC);
    await waitingCarry(s);
    const atFlush = await background(s);
    expect(atFlush).toHaveLength(1);
    expect(atFlush[0]?.startsWith("Sync\n")).toBe(true);
    expect(atFlush[0]).toContain("| Vollkornbrot | 3 |");
    expect(held("Vollkornbrot")).toBe(0);
  });

  it("a carrying over whose tree cannot be read even then: held in the notice, never written after flushAll", async () => {
    const s = session(DOC);
    await waitingCarry(s);
    const view = s.view;
    const atFlush = await background(s, true);
    expect(held("Vollkornbrot")).toBe(1);
    expect(atFlush.every((t) => !t?.includes("Vollkornbrot"))).toBe(true);
    expect(view.state.doc.toString().includes("Vollkornbrot")).toBe(false);
  });
});
