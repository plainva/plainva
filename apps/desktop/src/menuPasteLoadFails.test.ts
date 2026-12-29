// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { findEditable, insertIntoEditable } from "@plainva/ui";

// Issue #214: the editor's part of the menu's paste could not be loaded. Nothing goes the platform's way instead
// (it writes nothing in WebKitGTK), and the menu is told, so it says so. An editor that is no note's (the mail
// composer) loads the part itself; a note's editor session hands it over as it is made (follow-up 2 to #209), so
// here no part loads at all: every load fails.
vi.mock("../../../packages/ui/src/lib/partLoad", async (original) => ({
  ...(await original<typeof import("../../../packages/ui/src/lib/partLoad")>()),
  loadPart: () => Promise.reject(new Error("the part did not load")),
}));

for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}

afterEach(() => {
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  document.body.innerHTML = "";
});

describe("Paste from the menu when the editor's part does not load (issue #214)", () => {
  it("writes nothing, takes no other way, and rejects so the menu says so", async () => {
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
    const view = new EditorView({ parent: document.body.appendChild(document.createElement("div")), state: EditorState.create({ doc: "Hello" }) });
    try {
      await expect(insertIntoEditable(findEditable(view.contentDOM)!, "late")).rejects.toThrow();
      expect(view.state.doc.toString()).toBe("Hello");
      expect(exec).not.toHaveBeenCalled();
    } finally {
      view.destroy();
    }
  });
});
