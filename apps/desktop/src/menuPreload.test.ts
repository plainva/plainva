// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { i18n as I18nInstance } from "i18next";
import { EditorSelection } from "@codemirror/state";
import { copyFromEditable, createEditorSession, editorMenuReady, findEditable, type EditorSessionDeps } from "@plainva/ui";

/**
 * The menu's copy runs inside its click over a note (follow-up 2 to issue #209, FP1): a note's editor session hands
 * the menu its way into the editor as it is made, so a pick waits for nothing, and a web view that asks for the
 * person's action (WebKit) still sees it. Its own file: the part must not be there before this test makes a session.
 */
for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}
const fakeI18n = { t: (k: string) => k, language: "de" } as unknown as I18nInstance;
const deps = {
  queryService: null, vaultContext: null, onOpenPath: undefined, openWikiTarget: vi.fn(), openExternalUrl: vi.fn(),
  handlePaste: () => false, handleDrop: () => false, onDocChanged: vi.fn(), onSelectionToolbar: vi.fn(), onSelectionStats: vi.fn(),
  onPickIcon: vi.fn(), onPickColor: vi.fn(), readBinaryFile: async () => new Uint8Array(), buildNoteEmbedExtension: () => [],
} as unknown as EditorSessionDeps;

describe("a note's editor hands the menu its way in (follow-up 2 to #209, FP1)", () => {
  const realExec = (document as unknown as { execCommand?: unknown }).execCommand;
  afterEach(() => {
    (document as unknown as { execCommand?: unknown }).execCommand = realExec;
    document.body.innerHTML = "";
  });

  it("as it is made, so the menu's copy runs its command before its first wait", () => {
    expect(editorMenuReady()).toBe(false);
    const calls: string[] = [];
    (document as unknown as { execCommand: (c: string) => boolean }).execCommand = (c) => { calls.push(c); return false; };
    const parent = document.body.appendChild(document.createElement("div"));
    const session = createEditorSession({ parent, doc: "one two three", mode: "live", vaultPath: "/v", i18n: fakeI18n, headerTexts: { addIcon: "a", addColor: "b", changeIcon: "c", changeColor: "d" }, deps: { current: deps }, touchInput: false });
    try {
      // No wait between making the editor and the menu's pick.
      expect(editorMenuReady()).toBe(true);
      session.view.dispatch({ selection: EditorSelection.single(0, 3) });
      session.view.focus();
      void copyFromEditable(findEditable(session.view.contentDOM)!, false).catch(() => undefined);
      expect(calls).toEqual(["copy"]);
    } finally {
      session.destroy();
    }
  });
});
