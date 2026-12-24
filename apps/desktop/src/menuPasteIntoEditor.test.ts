// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Compartment, EditorSelection, EditorState, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, WidgetType } from "@codemirror/view";
import { history, undo } from "@codemirror/commands";
import { copyFromEditable, findEditable, insertIntoEditable } from "@plainva/ui";

// Issue #214: Paste from the app's menu wrote nothing into the editor on Linux. The text came (the system's
// reader gave it), but `execCommand("insertText")` answered false in WebKitGTK (Native Smoke runs 50968899622,
// 50973998011). The editor's own text now goes through the editor; every other field as before.

// jsdom lays nothing out: CodeMirror's measuring and scroll into view ask a range for its rectangles.
for (const proto of [Range.prototype, Element.prototype] as Array<{ getClientRects?: unknown; getBoundingClientRect?: unknown }>) {
  proto.getClientRects ??= () => [];
  proto.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) });
}

const views: EditorView[] = [];
let exec: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // As WebKitGTK answered: the platform's insert writes nothing and says false.
  exec = vi.fn(() => false);
  Object.defineProperty(document, "execCommand", { value: exec, configurable: true });
});
afterEach(() => {
  for (const view of views.splice(0)) view.destroy();
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  document.body.innerHTML = "";
});

/** An editor on the page, with what it dispatched. */
function editor(doc: string, from: number, to: number, extensions: import("@codemirror/state").Extension[] = []) {
  const parent = document.body.appendChild(document.createElement("div"));
  const seen: Transaction[] = [];
  const view = new EditorView({
    parent,
    state: EditorState.create({ doc, selection: EditorSelection.range(from, to), extensions: [history(), ...extensions] }),
    dispatchTransactions: (trs, own) => {
      seen.push(...trs);
      own.update(trs);
    },
  });
  views.push(view);
  return { view, seen };
}

/** A widget at the start of the editor whose element the test fills. */
class Holder extends WidgetType {
  constructor(private readonly fill: (dom: HTMLElement) => void) {
    super();
  }
  toDOM() {
    const dom = document.createElement("span");
    this.fill(dom);
    return dom;
  }
  ignoreEvent() {
    return true;
  }
}
const holding = (fill: (dom: HTMLElement) => void) => EditorView.decorations.of(Decoration.set([Decoration.widget({ widget: new Holder(fill) }).range(0)]));

describe("Paste from the menu into an editor (issue #214)", () => {
  it("writes into the editor's own text through the editor, as its own paste does: one step, at the selection", async () => {
    const { view, seen } = editor("Hello world", 0, 5);
    const field = findEditable(view.contentDOM);
    expect(field?.el).toBe(view.contentDOM);

    await insertIntoEditable(field!, "Bonjour");

    expect(view.state.doc.toString()).toBe("Bonjour world");
    expect(exec).not.toHaveBeenCalled();
    const writes = seen.filter((tr) => tr.docChanged);
    expect(writes).toHaveLength(1);
    expect(writes[0].isUserEvent("input.paste")).toBe(true);
    expect(writes[0].scrollIntoView).toBe(true);
    undo(view);
    expect(view.state.doc.toString()).toBe("Hello world");
  });

  it("puts one line into each selection where the text has as many lines, as CodeMirror's own paste does (F7)", async () => {
    const { view } = editor("a-b-c", 1, 1, [EditorState.allowMultipleSelections.of(true)]);
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(3)]) });
    await insertIntoEditable(findEditable(view.contentDOM)!, "X\nY");
    expect(view.state.doc.toString()).toBe("aX-bY-c");
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(1), EditorSelection.cursor(4)]) });
    await insertIntoEditable(findEditable(view.contentDOM)!, "1\n2\n3");
    expect(view.state.doc.toString()).toBe("a1\n2\n3X-b1\n2\n3Y-c");
    expect(exec).not.toHaveBeenCalled();
  });

  it("reads the text through the editor's input filters, as CodeMirror's own paste does", async () => {
    const { view } = editor("ab", 1, 1, [EditorView.clipboardInputFilter.of((text) => text.toUpperCase())]);
    await insertIntoEditable(findEditable(view.contentDOM)!, "x");
    expect(view.state.doc.toString()).toBe("aXb");
  });

  it("writes nothing into an editor that turned read-only before the text came, and says so", async () => {
    const readOnly = new Compartment();
    const { view } = editor("Hello", 0, 0, [readOnly.of(EditorState.readOnly.of(false))]);
    const field = findEditable(view.contentDOM)!;
    view.dispatch({ effects: readOnly.reconfigure(EditorState.readOnly.of(true)) });

    await expect(insertIntoEditable(field, "late")).rejects.toThrow();
    expect(view.state.doc.toString()).toBe("Hello");
    expect(exec).not.toHaveBeenCalled();
  });

  it("writes nothing into an editor that stopped being editable before the text came, and says so", async () => {
    const editable = new Compartment();
    const { view } = editor("Hello", 0, 0, [editable.of(EditorView.editable.of(true))]);
    const field = findEditable(view.contentDOM)!;
    view.dispatch({ effects: editable.reconfigure(EditorView.editable.of(false)) });

    await expect(insertIntoEditable(field, "late")).rejects.toThrow();
    expect(view.state.doc.toString()).toBe("Hello");
    expect(exec).not.toHaveBeenCalled();
  });

  it("writes nothing and says nothing where the editor left the page before the text came", async () => {
    const { view } = editor("Hello", 0, 0);
    const field = findEditable(view.contentDOM)!;
    view.dom.remove();

    await insertIntoEditable(field, "late");
    expect(view.state.doc.toString()).toBe("Hello");
    expect(exec).not.toHaveBeenCalled();
  });

  it("writes into an editor nested in another editor's widget, never into the outer note", async () => {
    let inner: EditorView | null = null;
    const { view: outer } = editor("outer", 5, 5, [
      holding((dom) => {
        inner = new EditorView({ parent: dom, state: EditorState.create({ doc: "inner", selection: EditorSelection.cursor(5) }) });
        views.push(inner);
      }),
    ]);
    expect(inner).not.toBeNull();
    const field = findEditable(inner!.contentDOM)!;
    expect(field.el).toBe(inner!.contentDOM);

    await insertIntoEditable(field, "+");

    expect(inner!.state.doc.toString()).toBe("inner+");
    expect(outer.state.doc.toString()).toBe("outer");
  });

  it("leaves a writable element in a widget to the platform's way, never writing the outer note", async () => {
    let cell: HTMLElement | null = null;
    const { view: outer } = editor("outer", 5, 5, [
      holding((dom) => {
        cell = dom.appendChild(document.createElement("div"));
        cell.setAttribute("contenteditable", "true");
      }),
    ]);
    const field = findEditable(cell!)!;
    expect(field.el).toBe(cell);
    exec.mockReturnValue(true);

    await insertIntoEditable(field, "+");

    expect(exec).toHaveBeenCalledWith("insertText", false, "+");
    expect(outer.state.doc.toString()).toBe("outer");
  });

  it("never cuts from the outer note for a writable element in its widget: the menu takes its own way there", async () => {
    let cell: HTMLElement | null = null;
    const { view: outer } = editor("outer text", 0, 5, [
      holding((dom) => {
        cell = dom.appendChild(document.createElement("div"));
        cell.setAttribute("contenteditable", "true");
      }),
    ]);
    exec.mockReturnValue(true);

    expect(await copyFromEditable(findEditable(cell!)!, true)).toBe(false);
    expect(outer.state.doc.toString()).toBe("outer text");
    expect(exec).not.toHaveBeenCalled();
  });

  it("pastes the clipboard's formats with the keyboard's decision: a text without a Plainva copy goes in as its text", async () => {
    const { view } = editor("ab", 2, 2);
    await insertIntoEditable(findEditable(view.contentDOM)!, { plain: "**x**", html: "<b>x</b>" });
    expect(view.state.doc.toString()).toBe("ab**x**");
    expect(exec).not.toHaveBeenCalled();
  });

  it("writes into a table cell's field in the editor as into any field, never into the outer note", async () => {
    let area: HTMLTextAreaElement | null = null;
    const { view: outer } = editor("outer", 5, 5, [
      holding((dom) => {
        area = dom.appendChild(document.createElement("textarea"));
        area.value = "cell";
      }),
    ]);
    area!.setSelectionRange(4, 4);
    const field = findEditable(area!)!;
    expect(field.kind).toBe("textarea");

    await insertIntoEditable(field, "+");

    expect(area!.value).toBe("cell+");
    expect(outer.state.doc.toString()).toBe("outer");
    expect(exec).not.toHaveBeenCalled();
  });

  it("says so where the platform's way takes nothing in a field outside any editor", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    host.setAttribute("contenteditable", "true");

    await expect(insertIntoEditable(findEditable(host)!, "+")).rejects.toThrow();
    expect(exec).toHaveBeenCalledWith("insertText", false, "+");
  });
});
