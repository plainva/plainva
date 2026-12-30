// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi, beforeAll } from "vitest";
import type { i18n as I18nInstance } from "i18next";
import { createEditorSession, type EditorSessionDeps } from "@plainva/ui";
import { COPY_CORPUS } from "../../desktop/src/components/copyPasteCorpus";
import { forgetCodeMirrorLinewiseCopy } from "../../desktop/src/components/linewiseCopyForTests";

// Each test starts without CodeMirror's last line-wise copy of another view (review 4 of issue 209, F-F).
afterEach(() => forgetCodeMirrorLinewiseCopy());

/**
 * Copy and paste on the phone give back the Markdown as on the desktop (issue
 * #209): the phone's editor is the one shared session, so its copy, cut, drop
 * and paste are the desktop's (`editorClipboard.ts`); the desktop's
 * `copyPasteRoundtrip.test.ts` runs the full corpus in both profiles. Held
 * here: the phone builds that session, its own paste hands every ordinary
 * paste on to it, its selection bar copies through the same formats — and a
 * round trip in the phone's profile, from the phone's own package.
 */
const host = readFileSync(join(__dirname, "EditorHost.tsx"), "utf8");

beforeAll(() => {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  const zeroRect = { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0, toJSON() { return this; } } as DOMRect;
  Range.prototype.getBoundingClientRect = () => zeroRect;
  Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
});

class Clipboard {
  readonly items = new Map<string, string>();
  readonly files: File[] = [];
  setData(type: string, value: string) { this.items.set(type, value); }
  getData(type: string) { return this.items.get(type) ?? ""; }
  clearData() { this.items.clear(); }
}

function phoneEditor(doc: string) {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const deps = {
    queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
    handlePaste: () => false, handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
    onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(), buildNoteEmbedExtension: () => [],
  } as EditorSessionDeps;
  return createEditorSession({ parent, doc, mode: "live", vaultPath: "", i18n: { t: (k: string) => k, language: "de" } as unknown as I18nInstance, headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" }, deps: { current: deps }, touchInput: true });
}

function fire(target: HTMLElement, type: string, clipboard: Clipboard) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: clipboard });
  target.dispatchEvent(event);
}

describe("copy and paste on the phone (issue #209)", () => {
  it("builds the shared session, hands an ordinary paste on to it and copies a passage from the bar with the editor's formats", () => {
    expect.hasAssertions();
    expect(host).toMatch(/createEditorSession\(/);
    // A paste that is neither a file nor a link over a selection goes on to the session's paste; only one with HTML
    // and no text is taken before it (`pasteWithoutText`, issue 214), never a copy out of Plainva (`htmlOnlyPaste`; review 3, H6).
    expect(host).toMatch(/handlePaste: \(event, view\) => \{[\s\S]*?return true;\s*\}\s*(?:\/\/[^\n]*\n\s*)?return pasteWithoutText\(event, view\);\s*\},/);
    expect(host).toMatch(/writeNoteCopy\(selected, vault\.vaultId, selFrom - from\)/);
    // Its copies are filed under the vault's id, the key "Forget this vault" clears (`forgetVaultMemories`).
    expect(host).toMatch(/copyVault: vault\.vaultId,/);
  });

  it("a passage copied in the phone's live preview pastes back as its Markdown", () => {
    for (const [name, text] of Object.entries(COPY_CORPUS)) {
      const source = phoneEditor(text);
      // Focused, so the page's selection lies in the editor, as a copy on the phone has it.
      source.view.focus();
      source.view.dispatch({ selection: { anchor: 0, head: text.length } });
      const clipboard = new Clipboard();
      fire(source.view.contentDOM, "copy", clipboard);
      const target = phoneEditor("");
      fire(target.view.contentDOM, "paste", clipboard);
      expect(target.view.state.doc.toString(), name).toBe(text);
      source.destroy();
      target.destroy();
    }
  });
});
