// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { foldCode, foldedRanges, foldEffect } from "@codemirror/language";
import { cursorLineEnd, defaultKeymap, deleteCharBackward, deleteCharForward, history, undo } from "@codemirror/commands";
import { markdownFolding } from "@plainva/ui";

/**
 * The visible end of a folded line belongs to the line you see (review
 * 2026-12-31, F1; both shells share the editor session). What is typed,
 * pasted or deleted at the end of a folded heading or list item lands on
 * that line and never at the end of the hidden text; Enter starts a new
 * line behind the fold; joining the line under a fold onto the hidden text
 * opens the fold. The forms are the reviewer's: a section that ends in each
 * kind of block, with and without a blank line before the next heading.
 */
const LAST_BLOCKS: Record<string, string> = {
  paragraph: "last paragraph",
  fence: "```js\nlet a = 1;\n```",
  list: "- one\n- two",
  task: "- [ ] open task",
  table: "| a | b |\n| - | - |\n| 1 | 2 |",
  quote: "> quoted line",
  callout: "> [!note] Title\n> body",
  html: "<div>\nhtml block\n</div>",
  math: "$$\nx^2\n$$",
};
const docWith = (last: string, gap = "\n\n") => `# Title\n\nintro\n\n## A\nfirst line\n\n${last}${gap}## B\nb text\n`;

const views: EditorView[] = [];
const viewOf = (doc: string) => {
  const state = EditorState.create({ doc, extensions: [markdown({ base: markdownLanguage }), markdownFolding(), history(), keymap.of(defaultKeymap)] });
  const view = new EditorView({ state, parent: document.body.appendChild(document.createElement("div")) });
  views.push(view);
  return view;
};
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.replaceChildren(); });

const folds = (view: EditorView) => {
  const out: Array<[number, number]> = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (a, b) => { out.push([a, b]); });
  return out;
};
const lineNo = (view: EditorView, text: string) => {
  for (let n = 1; n <= view.state.doc.lines; n++) if (view.state.doc.line(n).text === text) return n;
  throw new Error(`no line ${text}`);
};
const foldLine = (view: EditorView, text: string) => {
  const n = lineNo(view, text);
  view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).from) });
  expect(foldCode(view)).toBe(true);
  return { n, fold: folds(view)[0]! };
};
const type = (view: EditorView, text: string) => view.dispatch(view.state.replaceSelection(text), { userEvent: "input.type" });
const key = (view: EditorView, init: KeyboardEventInit) => runScopeHandlers(view, new KeyboardEvent("keydown", init), "editor");

describe("typing at the visible end of a folded heading", () => {
  for (const gap of ["\n\n", "\n"]) {
    for (const [name, last] of Object.entries(LAST_BLOCKS)) {
      it(`lands in the heading, the hidden text untouched: ${name}${gap === "\n" ? ", no blank line" : ""}`, () => {
        const doc = docWith(last, gap);
        const view = viewOf(doc);
        const { n, fold } = foldLine(view, "## A");
        // A caret put on the fold's end (a click right of the line, a tap there) and End both stand at the heading's end.
        view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
        expect(view.state.selection.main.head).toBe(fold[0]);
        view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).from + 2) });
        cursorLineEnd(view);
        expect(view.state.selection.main.head).toBe(fold[0]);
        type(view, "X");
        expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## AX\n"));
        expect(folds(view)).toEqual([[fold[0] + 1, fold[1] + 1]]);
        undo(view);
        expect(view.state.doc.toString()).toBe(doc);
      });
    }
  }

  it("does the same for a folded list item", () => {
    const doc = "- parent\n  - child one\n  - child ```two\n- next\n";
    const view = viewOf(doc);
    const { fold } = foldLine(view, "- parent");
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    type(view, "X");
    expect(view.state.doc.toString()).toBe(doc.replace("- parent\n", "- parentX\n"));
    expect(folds(view)).toHaveLength(1);
  });

  it("pastes at the heading's end", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    view.dispatch(view.state.replaceSelection(" pasted"), { userEvent: "input.paste" });
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## A pasted\n"));
  });

  it("leaves a drop where it was dropped: a change is never moved (second review, H1; the drop itself is F1, as on main)", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ changes: { from: fold[1], insert: "dropped" }, userEvent: "input.drop" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, fold[1]) + "dropped" + doc.slice(fold[1]));
  });

  it("Shift-End selects the heading's text only, and what is typed replaces it", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { n, fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).from) });
    expect(key(view, { key: "End", shiftKey: true })).toBe(true);
    expect(view.state.selection.main.from).toBe(view.state.doc.line(n).from);
    expect(view.state.selection.main.to).toBe(fold[0]);
    expect(key(view, { key: "End", shiftKey: true })).toBe(true);
    expect(view.state.selection.main.to).toBe(fold[0]);
    type(view, "Y");
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "Y\n"));
    expect(folds(view)).toHaveLength(1);
  });

  it("leaves CodeMirror's Shift-End to a selection that reaches into the fold already", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.range(fold[0] - 2, fold[1]) });
    expect(view.state.selection.main.head).toBe(fold[1]);
    key(view, { key: "End", shiftKey: true });
    expect(view.state.selection.main.anchor).toBe(fold[0] - 2);
    expect(view.state.selection.main.head).toBe(fold[1]);
  });
});

describe("keys at the visible end of a folded line", () => {
  it("Backspace deletes the heading's last character", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## \n"));
  });

  it("Delete opens the fold and deletes nothing hidden; the next Delete joins the first line, now in sight, onto the heading", () => {
    const doc = docWith(LAST_BLOCKS.paragraph!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    deleteCharForward(view);
    expect(view.state.doc.toString()).toBe(doc);
    expect(folds(view)).toHaveLength(0);
    deleteCharForward(view);
    expect(view.state.doc.toString()).toBe(doc.replace("## A\nfirst line", "## Afirst line"));
  });

  it("Enter starts a new line behind the hidden text", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    expect(key(view, { key: "Enter" })).toBe(true);
    type(view, "Y");
    expect(view.state.doc.toString()).toBe(doc.replace("```\n\n## B", "```\nY\n\n## B"));
    expect(folds(view)).toEqual([fold]);
  });

  it("Right steps over the fold to the next visible line, Left comes back to the heading's end", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[0]) });
    expect(key(view, { key: "ArrowRight" })).toBe(true);
    expect(view.state.selection.main.head).toBe(fold[1] + 1);
    // CodeMirror's own step left lands on the fold's end, which belongs to the heading.
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    expect(view.state.selection.main.head).toBe(fold[0]);
  });

  it("Shift-Right extends over the fold", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[0]) });
    expect(key(view, { key: "ArrowRight", shiftKey: true })).toBe(true);
    expect(view.state.selection.main.anchor).toBe(fold[0]);
    expect(view.state.selection.main.head).toBe(fold[1] + 1);
  });

  it("stays at the heading's end when the fold runs to the end of the note", () => {
    const doc = "## A\nonly\n```\ncode\n```";
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    expect(fold[1]).toBe(doc.length);
    view.dispatch({ selection: EditorSelection.cursor(fold[1]) });
    expect(view.state.selection.main.head).toBe(fold[0]);
    expect(key(view, { key: "ArrowRight" })).toBe(true);
    expect(view.state.selection.main.head).toBe(fold[0]);
    type(view, "X");
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## AX\n"));
  });
});

describe("the line under a fold", () => {
  for (const gap of ["\n\n", "\n"]) {
    for (const [name, last] of Object.entries(LAST_BLOCKS)) {
      it(`Backspace at its start opens the fold before it joins the hidden text: ${name}${gap === "\n" ? ", no blank line" : ""}`, () => {
        const doc = docWith(last, gap);
        const view = viewOf(doc);
        const { fold } = foldLine(view, "## A");
        const next = view.state.doc.lineAt(fold[1]).number + 1;
        view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(next).from) });
        deleteCharBackward(view);
        expect(folds(view)).toHaveLength(0);
        undo(view);
        expect(view.state.doc.toString()).toBe(doc);
      });
    }
  }

  it("typing at its start stays on that line", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    const { fold } = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(fold[1] + 1) });
    type(view, "Z");
    expect(view.state.doc.toString()).toBe(doc.replace("```\n\n## B", "```\nZ\n## B"));
    expect(folds(view)).toEqual([fold]);
  });
});

describe("what stays as it was", () => {
  it("a caret elsewhere, a fold opened in the same step, and a fold that is not shut", () => {
    const doc = docWith(LAST_BLOCKS.fence!);
    const view = viewOf(doc);
    view.dispatch({ selection: EditorSelection.cursor(5) });
    expect(view.state.selection.main.head).toBe(5);
    const { fold } = foldLine(view, "## A");
    // Folding itself never moves the caret.
    expect(view.state.doc.toString()).toBe(doc);
    view.dispatch({ effects: foldEffect.of({ from: fold[0], to: fold[1] }) });
    expect(folds(view)).toHaveLength(1);
  });
});
