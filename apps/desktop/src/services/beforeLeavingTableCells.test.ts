// @vitest-environment jsdom
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
vi.mock("./CredentialManager", () => ({ credentialManager: {} }));
import type { i18n as I18nInstance } from "i18next";
import { buildNoteEmbedCoreExtension, createEditorSession, toast, toastStore, type EditorSessionDeps } from "@plainva/ui";
import { getDiagnostics, clearDiagnosticsForTests } from "../../../../packages/ui/src/services/diagnosticsLog";
import { forceFullParse } from "../test-parse";
import { onBeforeLeaving, settleBeforeLeaving } from "./beforeLeaving";
import "@plainva/ui/i18n";

/**
 * The window goes (`settleBeforeLeaving`): what a table cell still holds is in
 * the text the save reads, before the save runs (strand
 * zelle-offen-beim-zerstoeren, review 1, F3 and F4; the phone's twin is
 * apps/mobile/src/services/appLifecycleTableCells.test.ts). Taken over from the
 * reviewer's probe of the order.
 */
beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const w = window as unknown as { requestAnimationFrame?: (cb: (t: number) => void) => number };
  if (!w.requestAnimationFrame) w.requestAnimationFrame = (cb) => window.setTimeout(() => cb(Date.now()), 0);
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});
afterEach(() => { for (const t of toastStore.get()) toast.dismiss(t.id); clearDiagnosticsForTests(); document.body.innerHTML = ""; });

const fakeI18n = { t: (k: string) => k, language: "en" } as unknown as I18nInstance;
/** The text the host would save: what `onDocChanged` last handed over. */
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

/** "Vollkornbrot" typed in "Brot", carried over by a change from outside and waiting for the tree. */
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

/** Leaves the window and returns what each save saw. */
async function leave(s: S, clockDuring = false) {
  const saved: (string | null)[] = [];
  const off = onBeforeLeaving(async () => { saved.push(pending); });
  let clock: { mockRestore(): void } | null = null;
  if (clockDuring) { let now = Date.now(); clock = vi.spyOn(Date, "now").mockImplementation(() => (now += 10_000)); }
  let verdict: string;
  try { verdict = await settleBeforeLeaving(300, async () => {}); } finally { clock?.mockRestore(); off(); }
  await new Promise((r) => setTimeout(r, 200));
  s.destroy();
  return { verdict, saved };
}

describe("the window goes while a table cell holds what was typed (strand zelle-offen-beim-zerstoeren)", () => {
  it("an open field with the text: the save reads it, written once", async () => {
    pending = null;
    const s = session(DOC);
    type(openCell(s), "Vollkornbrot");
    const { verdict, saved } = await leave(s);
    expect(verdict).toBe("settled");
    expect(saved).toHaveLength(1);
    expect(saved[0]).toContain("| Vollkornbrot | 3 |");
    expect(saved[0]!.split("Vollkornbrot")).toHaveLength(2);
  });

  it("a carrying over waiting for the tree: written before the save, the save reads it", async () => {
    pending = null;
    const s = session(DOC);
    await waitingCarry(s);
    const { verdict, saved } = await leave(s);
    expect(verdict).toBe("settled");
    expect(saved).toHaveLength(1);
    expect(saved[0]?.startsWith("Sync\n")).toBe(true);
    expect(saved[0]).toContain("| Vollkornbrot | 3 |");
    expect(held("Vollkornbrot")).toBe(0);
  });

  it("a carrying over whose tree cannot be read even then: held in the notice, never written after the save", async () => {
    pending = null;
    const s = session(DOC);
    await waitingCarry(s);
    const docBefore = s.view.state.doc.toString();
    const { saved } = await leave(s, true);
    expect(held("Vollkornbrot")).toBe(1);
    expect(saved.every((t) => !t?.includes("Vollkornbrot"))).toBe(true);
    expect(docBefore.includes("Vollkornbrot")).toBe(false);
  });
});
