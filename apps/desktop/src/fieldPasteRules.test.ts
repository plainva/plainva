// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { getSearchQuery, openSearchPanel, search } from "@codemirror/search";
import { findEditable, insertIntoEditable, pasteWithoutText, pasteWithoutTextIntoField, toast } from "@plainva/ui";
import { cutToRoom } from "../../../packages/ui/src/lib/fieldPaste";
import { pasteTextIntoView } from "../../../packages/ui/src/lib/pasteText";

/**
 * What a paste the app writes into a field does, by the review of the Linux follow-up of issue 214: the search
 * panel takes its query at once (F2), `maxlength` never halves a character (F3), a full field hears of no input (M24),
 * a paste into a field that left the page says nothing (F6), and the carets after a paste line by line (M30).
 */

for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
const htmlOnlyOn = (target: EventTarget) =>
  ({ target, defaultPrevented: false, clipboardData: { files: [], getData: (t: string) => (t === "text/html" ? "<p>x</p>" : "") }, preventDefault: () => {} }) as unknown as ClipboardEvent;
const parserOf = (text: string) => async () => ({ pastedHtmlText: () => text });

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("a paste the app writes into a field", () => {
  it("F3: a cut to the room never leaves half of a surrogate pair", () => {
    expect(cutToRoom("ab😀c", 3)).toBe("ab");
    expect(cutToRoom("ab😀c", 4)).toBe("ab😀");
    expect(cutToRoom("abc", 2)).toBe("ab");
    expect(cutToRoom("abc", 0)).toBe("");
    expect(cutToRoom("abc", -1)).toBe("");
    expect(cutToRoom("abc", 9)).toBe("abc");
  });

  it("F3: a field's maxlength cuts before a character that does not fit whole, in the menu's paste and an HTML-only paste", async () => {
    const menu = document.body.appendChild(document.createElement("input"));
    menu.maxLength = 3;
    menu.value = "a";
    menu.setSelectionRange(1, 1);
    await insertIntoEditable(findEditable(menu)!, "b😀c");
    expect(menu.value).toBe("ab");
    const html = document.body.appendChild(document.createElement("input"));
    html.maxLength = 3;
    html.value = "a";
    html.setSelectionRange(1, 1);
    pasteWithoutTextIntoField(htmlOnlyOn(html), parserOf("b😀c"));
    await settle();
    expect(html.value).toBe("ab");
  });

  it("M24: a field with no room left hears of no input and keeps its caret", async () => {
    const full = document.body.appendChild(document.createElement("input"));
    full.maxLength = 2;
    full.value = "ab";
    full.setSelectionRange(1, 1);
    const inputs = vi.fn();
    full.addEventListener("input", inputs);
    pasteWithoutTextIntoField(htmlOnlyOn(full), parserOf("xyz"));
    await settle();
    expect(full.value).toBe("ab");
    expect(inputs).not.toHaveBeenCalled();
    expect(full.selectionStart).toBe(1);
  });

  it("F2: the editor's search panel searches for the pasted text at once, from the menu and from an HTML-only paste", async () => {
    for (const way of ["menu", "html"] as const) {
      const parent = document.body.appendChild(document.createElement("div"));
      const view = new EditorView({ parent, state: EditorState.create({ doc: "one two", extensions: [search()] }) });
      try {
        openSearchPanel(view);
        const field = view.dom.querySelector<HTMLInputElement>(".cm-search input[name=search]")!;
        field.focus();
        field.setSelectionRange(field.value.length, field.value.length);
        if (way === "menu") await insertIntoEditable(findEditable(field)!, "two");
        else {
          pasteWithoutTextIntoField(htmlOnlyOn(field), parserOf("two"));
          await settle();
        }
        expect(field.value, way).toBe("two");
        expect(getSearchQuery(view.state).search, way).toBe("two");
      } finally {
        view.destroy();
      }
    }
  });

  it("F6: a parser that does not load says so only where the field or the editor is still on the page", async () => {
    const said = vi.spyOn(toast, "error").mockImplementation(() => 0);
    const failing = () => Promise.reject(new Error("no part"));
    const gone = document.body.appendChild(document.createElement("input"));
    pasteWithoutTextIntoField(htmlOnlyOn(gone), failing);
    gone.remove();
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({ parent, state: EditorState.create({ doc: "ab" }) });
    pasteWithoutText(htmlOnlyOn(view.contentDOM), view, failing);
    parent.remove();
    await settle();
    expect(said).not.toHaveBeenCalled();
    view.destroy();
  });

  it("M30: a paste line by line leaves each caret after its own line", () => {
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({
      parent,
      state: EditorState.create({ doc: "a-b", extensions: [EditorState.allowMultipleSelections.of(true)], selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]) }),
    });
    try {
      pasteTextIntoView(view, "12\n345");
      expect(view.state.doc.toString()).toBe("a12-b345");
      expect(view.state.selection.ranges.map((r) => [r.from, r.to])).toEqual([[3, 3], [8, 8]]);
    } finally {
      view.destroy();
    }
  });
});
