// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { EditorSelection, EditorState, Prec, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, foldable, foldedRanges, foldEffect } from "@codemirror/language";
import {
  cursorLineBoundaryForward, defaultKeymap, deleteCharBackward, deleteCharForward, deleteGroupBackward, deleteGroupForward,
  deleteLine, deleteLineBoundaryBackward, deleteLineBoundaryForward, deleteToLineEnd, deleteToLineStart, history, historyKeymap,
  moveLineDown, moveLineUp, redo, redoDepth, selectLineBoundaryForward, transposeChars, undo, undoDepth,
} from "@codemirror/commands";
import { applyBlockAction, listKeymap, markdownFolding } from "@plainva/ui";
import { foldCaret } from "../../../../packages/ui/src/components/foldCaret";
import { copiedRanges } from "../../../../packages/ui/src/components/editorClipboard";

/**
 * Nothing hidden is deleted from a caret (third review of the fold caret,
 * 2027-01-01, H1; both shells share the editor session). The caret stands at
 * the end of a folded line's text, and from there the line runs on to the
 * fold's end: Ctrl-K and Cmd-Delete on a Mac deleted the whole hidden
 * section. Any deletion from an empty caret that would reach into a shut fold
 * deletes nothing and opens the fold. Measured against the "twin": the same
 * folding without the caret filter, which leaves the caret at the fold's end
 * as the fold arrows before the filter did (part A). Also the net's own
 * events and Undo (N1, N10). The forms are the reviewer's.
 */

// jsdom has no layout: a range's rectangles are empty, and CodeMirror then moves by characters.
const rangeProto = (globalThis as unknown as { Range: { prototype: Record<string, unknown> } }).Range.prototype;
rangeProto.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () { /* none */ } });
rangeProto.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 });

const views: EditorView[] = [];
const tallies = new WeakMap<EditorView, { n: number }>();
const measure = EditorView.updateListener.of((update) => {
  const tally = tallies.get(update.view);
  if (tally) for (const tr of update.transactions) tally.n += hiddenDeletedFromCarets(tr);
});
const viewOf = (doc: string, caret = true) => {
  const folding = (markdownFolding() as Extension[]).filter((e) => caret || e !== foldCaret);
  const state = EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage }), Prec.high(keymap.of(listKeymap)), ...folding, history(), EditorState.allowMultipleSelections.of(true), measure, keymap.of([...defaultKeymap, ...historyKeymap])],
  });
  const view = new EditorView({ state, parent: document.body.appendChild(document.createElement("div")) });
  views.push(view);
  return view;
};
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.replaceChildren(); });

type Range = [number, number];
const foldsOf = (state: EditorState) => {
  const out: Range[] = [];
  foldedRanges(state).between(0, state.doc.length, (a, b) => { out.push([a, b]); });
  return out;
};
const foldAtLine = (view: EditorView, number: number): Range | null => {
  ensureSyntaxTree(view.state, view.state.doc.length, 5000);
  const line = view.state.doc.line(number);
  const range = foldable(view.state, line.from, line.to);
  if (!range) return null;
  view.dispatch({ effects: foldEffect.of(range) });
  return [range.from, range.to];
};
const lineOf = (doc: string, text: string) => doc.split("\n").indexOf(text) + 1;

/** Characters of shut folds a transaction deleted while every caret before it was empty: deleted out of sight from a caret. */
const hiddenDeletedFromCarets = (tr: Transaction) => {
  if (!tr.docChanged || tr.startState.selection.ranges.some((range) => !range.empty)) return 0;
  const shut = foldsOf(tr.startState);
  let n = 0;
  tr.changes.iterChangedRanges((fromA, toA) => {
    for (const [from, to] of shut) n += Math.max(0, Math.min(toA, to) - Math.max(fromA, from));
  });
  return n;
};
const measured = (view: EditorView, run: () => unknown) => {
  const tally = { n: 0 };
  tallies.set(view, tally);
  try { run(); } finally { tallies.delete(view); }
  return tally.n;
};

const cut = (view: EditorView) => {
  const { ranges } = copiedRanges(view.state, true, view);
  view.dispatch({ changes: ranges, scrollIntoView: true, userEvent: "delete.cut" });
  return true;
};
/**
 * A native deletion the browser makes at a DOM caret next to a fold's placeholder (WebKit on an iPhone, Chromium
 * with touch; measured in the third review, F2): CodeMirror reads it as "input.type" over the fold's whole range.
 * Elsewhere one character before the caret, as the browser's Backspace.
 */
const nativeDeletion = (view: EditorView) => {
  const { head } = view.state.selection.main;
  const found: Range[] = [];
  foldedRanges(view.state).between(head, head, (from, to) => { if (from === head || to === head) found.push([from, to]); });
  const [from, to] = found[0] ?? [Math.max(0, head - 1), head];
  if (from === to) return false;
  view.dispatch({ changes: { from, to }, selection: EditorSelection.cursor(from), userEvent: "input.type" });
  return true;
};
const DELETIONS: Record<string, (view: EditorView) => unknown> = {
  "Ctrl-K on a Mac (deleteToLineEnd)": deleteToLineEnd,
  "Cmd-Delete on a Mac (deleteLineBoundaryForward)": deleteLineBoundaryForward,
  "Cmd-Backspace on a Mac (deleteLineBoundaryBackward)": deleteLineBoundaryBackward,
  "deleteToLineStart": deleteToLineStart,
  "Delete": deleteCharForward,
  "Ctrl-Delete": deleteGroupForward,
  "Backspace": deleteCharBackward,
  "Ctrl-Backspace": deleteGroupBackward,
  "Mod-Shift-K (deleteLine)": deleteLine,
  "a cut without a selection": cut,
  // moved, not deleted: text goes over the fold's edge (follow-up, F1)
  "Ctrl-T on a Mac (transposeChars)": transposeChars,
  "Alt-Down (moveLineDown)": moveLineDown,
  "Alt-Up (moveLineUp)": moveLineUp,
  // what the browser makes of a deletion at a DOM caret behind the placeholder (follow-up, F2): the placeholder
  // goes as a whole, as "input.type", and the caret comes along to where it stood
  "a native deletion behind the placeholder": nativeDeletion,
};

const FORMS: Record<string, { doc: string; at: string }> = {
  heading: { doc: "# T\n\n## A\nfirst line\n\n```js\nlet a = 1;\n```\n\n## B\nbody\n", at: "## A" },
  bigSection: { doc: "# T\n\n## A\n" + Array.from({ length: 200 }, (_, i) => `paragraph ${i} with words`).join("\n") + "\n\n## B\nbody\n", at: "## A" },
  headingEnd: { doc: "# T\n\n## A\nfirst line\nlast line", at: "## A" },
  list: { doc: "- parent\n  - child one\n  - child two\n- next\n", at: "- parent" },
  quote: { doc: "> quote one\n> quote two\n\nafter\n", at: "> quote one" },
};
const PATHS: Record<string, (view: EditorView, line: number, fold: Range) => void> = {
  End: (view, line) => { view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line).from) }); cursorLineBoundaryForward(view); },
  "a click right of the line": (view, _line, [, to]) => { view.dispatch({ selection: EditorSelection.cursor(to, -1), userEvent: "select.pointer" }); },
};

describe("an edit from the end of a folded line deletes or moves nothing hidden (H1, follow-up F1, F2)", () => {
  for (const [form, { doc, at }] of Object.entries(FORMS)) for (const [path, place] of Object.entries(PATHS)) for (const [name, command] of Object.entries(DELETIONS)) {
    it(`${form}, ${path}, ${name}`, () => {
      const view = viewOf(doc);
      const line = lineOf(doc, at);
      const fold = foldAtLine(view, line)!;
      place(view, line, fold);
      expect(view.state.selection.main.head).toBe(fold[0]);
      const hidden = measured(view, () => command(view));
      expect(hidden).toBe(0);
      // the deleted text, if any, was in sight: nothing of the fold's range is gone while it was shut
      const after = view.state.doc.toString();
      if (foldsOf(view.state).some(([from]) => from === fold[0])) expect(after.slice(fold[0], fold[1])).toBe(doc.slice(fold[0], fold[1]));
    });
  }

  it("Ctrl-K at the end of a folded heading opens the section and deletes nothing; the next Ctrl-K deletes the line break in sight", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const line = lineOf(doc, at);
    const [from] = foldAtLine(view, line)!;
    PATHS.End(view, line, [from, 0]);
    expect(deleteToLineEnd(view)).toBe(true);
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
    expect(view.state.selection.main.head).toBe(from);
    expect(undoDepth(view.state)).toBe(0);
    deleteToLineEnd(view);
    expect(view.state.doc.toString()).toBe(doc.slice(0, from) + doc.slice(from + 1));
  });

  it("the twin (no caret filter) deletes out of sight where the caret filter deletes nothing: the measure sees it", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc, false);
    const line = lineOf(doc, at);
    const [from, to] = foldAtLine(view, line)!;
    view.dispatch({ selection: EditorSelection.cursor(from) });
    expect(measured(view, () => deleteToLineEnd(view))).toBe(to - from);
  });

  for (const [name, command] of [["Backspace", deleteCharBackward], ["Delete", deleteCharForward]] as const) {
    it(`${name} at a second caret inside the hidden text deletes nothing there and opens the fold`, () => {
      const { doc, at } = FORMS.heading;
      const view = viewOf(doc);
      const [from, to] = foldAtLine(view, lineOf(doc, at))!;
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(to + 3), EditorSelection.cursor(from + 4)], 0) });
      expect(foldsOf(view.state)).toHaveLength(1);
      expect(measured(view, () => command(view))).toBe(0);
      expect(view.state.doc.toString()).toBe(doc);
      expect(foldsOf(view.state)).toEqual([]);
    });
  }

  it("a deletion at another caret than the one at the fold's end is not held back", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from] = foldAtLine(view, lineOf(doc, at))!;
    const bodyAt = doc.indexOf("body") + 2;
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(bodyAt)]) });
    deleteCharForward(view);
    expect(view.state.doc.toString()).toBe(doc.slice(0, bodyAt) + doc.slice(bodyAt + 1));
    expect(foldsOf(view.state)[0]![0]).toBe(from);
  });

  it("a deletion event away from every caret is a command's, not a key's: not held back", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.dispatch({ changes: { from: from + 1, to: to }, userEvent: "delete.forward" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, from + 1) + doc.slice(to));
  });

  // Only an empty caret is held back: a selection is deleted as selected, also where it reaches into the fold.
  const FROM_A_SELECTION: Record<string, (view: EditorView) => unknown> = { "Mod-Shift-K (deleteLine)": deleteLine, "a cut": cut };
  for (const [name, command] of Object.entries(FROM_A_SELECTION)) {
    for (const [how, select] of Object.entries({
      "Shift-End (to the end of the line's text)": (view: EditorView) => { runScopeHandlers(view, new KeyboardEvent("keydown", { key: "End", shiftKey: true }), "editor"); },
      "selectLineBoundaryForward (over the placeholder, to the fold's end)": (view: EditorView) => { selectLineBoundaryForward(view); },
    })) {
      it(`${name} with a selection made by ${how} is not held back: it deletes what the twin deletes from the same selection`, () => {
        const { doc, at } = FORMS.heading;
        const line = lineOf(doc, at);
        const view = viewOf(doc);
        foldAtLine(view, line);
        view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line).from) });
        select(view);
        const selection = view.state.selection;
        expect(selection.main.empty).toBe(false);
        // the same selection in the twin, which holds nothing back
        const twin = viewOf(doc, false);
        foldAtLine(twin, line);
        twin.dispatch({ selection });
        command(view);
        command(twin);
        expect(view.state.doc.toString()).not.toBe(doc);
        expect(view.state.doc.toString()).toBe(twin.state.doc.toString());
      });
    }
  }

  it("Alt-Up at a second caret inside the hidden text moves nothing into it: the fold opens", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(from), EditorSelection.cursor(to - 2)], 0) });
    expect(foldsOf(view.state)).toHaveLength(1);
    moveLineUp(view);
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("a deletion from an empty caret into the fold is held back also where it meets a selection inside the hidden text", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(from), EditorSelection.range(to - 2, to - 6)], 0) });
    expect(foldsOf(view.state)).toHaveLength(1);
    expect(measured(view, () => deleteLineBoundaryForward(view))).toBe(0);
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("Alt-Up with a caret at the fold's start and one in its first hidden line sets nothing into the hidden text: the fold opens", () => {
    // what moves up takes a line break from before the fold and sets the moved line in inside it (third review, zzD "endPlusCaretHidden")
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(from), EditorSelection.cursor(from + 4)], 0) });
    expect(foldsOf(view.state)).toHaveLength(1);
    moveLineUp(view);
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("a native deletion whose caret the editor has not read yet is held back too: the caret it brings along stands in it", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.dispatch({ changes: { from, to }, selection: EditorSelection.cursor(from), userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("Enter behind a fold whose last hidden line Markdown's Enter would rewrite changes nothing hidden: the fold opens", () => {
    // a list item of markup and a no-break space: Markdown's Enter ends the list there, the markup-only check does not see it
    const doc = "## A\nfirst\n- \u00a0\n\n## B\nb\n";
    const view = viewOf(doc);
    const [from] = foldAtLine(view, 1)!;
    view.dispatch({ selection: EditorSelection.cursor(from) });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter" }), "editor");
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("a native deletion away from every caret is not the user's at the caret: not held back", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.dispatch({ changes: { from: from + 1, to }, userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, from + 1) + doc.slice(to));
  });

  it("an input method's composition is never held back, so it cannot break off: over the fold, the fold opens", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.cursor(from) });
    view.dispatch({ changes: { from, to: from + 1, insert: "日" }, selection: EditorSelection.cursor(from + 1), userEvent: "input.type.compose" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, from) + "日" + doc.slice(from + 1));
    expect(foldsOf(view.state)).toEqual([]);
  });

  it("a command's deletion at a place it computed (a block's delete) is not held back", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const [from, to] = foldAtLine(view, lineOf(doc, at))!;
    view.dispatch({ selection: EditorSelection.cursor(from) });
    view.dispatch({ changes: { from: from - 4, to: to + 1 }, userEvent: "delete" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, from - 4) + doc.slice(to + 1));
  });
});

/** A small seeded generator (mulberry32). */
const random = (seed: number) => () => {
  seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const BLOCKS = [
  () => "## Heading", () => "### Sub", () => "Some paragraph text.", () => "", () => "```js\nlet a = 1;\n```",
  () => "- item\n  - child one\n  - child two", () => "> quote one\n> quote two", () => "1. first\n2. second", () => "- [ ] task",
];
const noteOf = (next: () => number) => {
  const parts: string[] = ["# T"];
  const n = 4 + Math.floor(next() * 10);
  for (let i = 0; i < n; i++) parts.push(BLOCKS[Math.floor(next() * BLOCKS.length)]!());
  return parts.join("\n") + (next() < 0.5 ? "\n" : "");
};

describe("deleted out of sight from an empty caret, fuzzed against the twin (H1)", () => {
  it("the caret filter never deletes out of sight from a caret, the twin does; per command never more than the twin", () => {
    const names = Object.keys(DELETIONS);
    const head: Record<string, number> = {};
    const twin: Record<string, number> = {};
    let rounds = 0;
    for (let seed = 1; seed <= 800; seed++) {
      const next = random(seed);
      const doc = noteOf(next);
      const lines = doc.split("\n").length;
      const pick = () => 1 + Math.floor(next() * lines);
      const folded = [pick(), pick()];
      const place = next();
      const anywhere = next();
      const steps = Array.from({ length: 1 + Math.floor(next() * 3) }, () => names[Math.floor(next() * names.length)]!);
      for (const [kind, tally] of [[true, head], [false, twin]] as const) {
        const view = viewOf(doc, kind);
        const shut = folded.map((line) => foldAtLine(view, line)).filter((fold): fold is Range => fold !== null);
        if (shut.length === 0) continue;
        const [from, to] = shut[0]!;
        const line = view.state.doc.lineAt(from).number;
        if (place < 0.4) PATHS.End(view, line, [from, to]);
        else if (place < 0.8) PATHS["a click right of the line"](view, line, [from, to]);
        else view.dispatch({ selection: EditorSelection.cursor(Math.floor(anywhere * (view.state.doc.length + 1))) });
        if (kind) rounds++;
        for (const step of steps) tally[step] = (tally[step] ?? 0) + measured(view, () => DELETIONS[step]!(view));
        view.destroy();
        views.splice(views.indexOf(view), 1);
      }
    }
    expect(rounds).toBeGreaterThan(400);
    (globalThis as { foldFuzzTally?: unknown }).foldFuzzTally = { rounds, head, twin };
    for (const name of names) expect(head[name] ?? 0, name).toBe(0);
    expect(Object.values(twin).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });
});

describe("the net opens what an edit of the user's own changes out of sight (N10)", () => {
  const { doc, at } = FORMS.heading;
  const shutView = () => {
    const view = viewOf(doc);
    const fold = foldAtLine(view, lineOf(doc, at))!;
    return { view, fold };
  };
  // CodeMirror opens a fold the main head enters; a selection whose anchor lies inside and whose head stands before it, or a second caret inside, keep it shut.
  for (const event of ["input.type", "input.type.compose", "input.complete", "input.paste"]) {
    it(`${event} over a selection from inside the hidden text back onto the heading opens the fold (D04, D06)`, () => {
      const { view, fold: [from] } = shutView();
      view.dispatch({ selection: EditorSelection.range(from + 6, from - 2) });
      expect(foldsOf(view.state)).toHaveLength(1);
      view.dispatch(view.state.replaceSelection("X"), { userEvent: event });
      expect(view.state.doc.toString()).toBe(doc.slice(0, from - 2) + "X" + doc.slice(from + 6));
      expect(foldsOf(view.state)).toEqual([]);
    });
    it(`${event} at a second caret inside the hidden text opens the fold (D35)`, () => {
      const { view, fold: [from, to] } = shutView();
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(to + 2), EditorSelection.cursor(from + 4)], 0) });
      expect(foldsOf(view.state)).toHaveLength(1);
      view.dispatch(view.state.replaceSelection("X"), { userEvent: event });
      expect(view.state.doc.toString()).toBe(doc.slice(0, from + 4) + "X" + doc.slice(from + 4, to + 2) + "X" + doc.slice(to + 2));
      expect(foldsOf(view.state)).toEqual([]);
    });
  }
  it("Backspace over a selection from inside the hidden text back onto the heading opens the fold (D09)", () => {
    const { view, fold: [from] } = shutView();
    view.dispatch({ selection: EditorSelection.range(from + 6, from - 2) });
    expect(foldsOf(view.state)).toHaveLength(1);
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe(doc.slice(0, from - 2) + doc.slice(from + 6));
    expect(foldsOf(view.state)).toEqual([]);
  });
  // D09 is not the same as CodeMirror's own clearing of folds a deletion touches: from the fold's end on, that
  // clearing does not reach the fold, and without the net the fold would stay shut (third review, D09). Nothing
  // hidden changes either way; the line under the fold is joined on in sight.
  it("Backspace over a selection from the fold's end into the line under it opens the fold (D09)", () => {
    const { view, fold: [, to] } = shutView();
    view.dispatch({ selection: EditorSelection.range(to, to + 3) });
    expect(foldsOf(view.state)).toHaveLength(1);
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe(doc.slice(0, to) + doc.slice(to + 3));
    expect(foldsOf(view.state)).toEqual([]);
  });
  it("typed over a selection from the fold's start into it, the fold opens (D33)", () => {
    const { view, fold: [from] } = shutView();
    view.dispatch({ selection: EditorSelection.range(from + 6, from) });
    expect(foldsOf(view.state)).toHaveLength(1);
    view.dispatch(view.state.replaceSelection("X"), { userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, from) + "X" + doc.slice(from + 6));
    expect(foldsOf(view.state)).toEqual([]);
  });
  it("Alt-Up from the line under the fold moves nothing into the hidden text: the fold opens, and the next Alt-Up moves the line in sight (D15, follow-up F1)", () => {
    const twin = viewOf(doc, false);
    const [, end] = foldAtLine(twin, lineOf(doc, at))!;
    twin.dispatch({ selection: EditorSelection.cursor(end + 1) });
    expect(measured(twin, () => moveLineUp(twin))).toBeGreaterThan(0);
    const { view, fold: [, to] } = shutView();
    view.dispatch({ selection: EditorSelection.cursor(to + 1) });
    expect(measured(view, () => moveLineUp(view))).toBe(0);
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).toEqual([]);
    moveLineUp(view);
    expect(view.state.doc.toString()).toBe(twin.state.doc.toString());
  });
  it("a change that moves the text under the caret keeps the caret where the filter put it, in the new document (D20)", () => {
    const { view, fold: [from, to] } = shutView();
    view.dispatch({ changes: { from: 0, insert: "abc" }, selection: EditorSelection.cursor(to + 3), userEvent: "input.type" });
    expect(foldsOf(view.state)).toEqual([[from + 3, to + 3]]);
    expect(view.state.selection.main.head).toBe(from + 3);
  });
});

describe("a move at a fold's edge moves nothing over it (review of the follow-up, 2027-01-02)", () => {
  // The reviewer's seed "fuzz:52024": Ctrl-T at the start of the line under a folded list item set a character onto the hidden last line.
  const EDGES: Record<string, { doc: string; line: number }> = {
    list: { doc: "top\n- [ ] todo\n  - sub one\n  - sub two\nafter\nlast\n", line: 2 },
    noteStart: { doc: "- item\n  - sub\n- next\n", line: 1 },
    noteEnd: { doc: "intro\n- item\n  - sub one\n  - sub two", line: 2 },
    heading: { doc: "intro\n\n## A\nfirst\nsecond\n\n## B\nb\n", line: 3 },
  };
  const foldIn = (form: string) => {
    const { doc, line } = EDGES[form];
    const view = viewOf(doc);
    const fold = foldAtLine(view, line)!;
    expect(fold).not.toBeNull();
    return { view, doc, fold };
  };
  const heldAt = (view: EditorView, doc: string, fold: Range, run: () => unknown) => {
    expect(foldsOf(view.state)).toContainEqual(fold);
    run();
    expect(view.state.doc.toString()).toBe(doc);
    expect(foldsOf(view.state)).not.toContainEqual(fold);
  };

  it.each(["list", "noteStart"])("%s: Ctrl-T at the start of the line under the fold sets nothing onto the hidden last line: the fold opens", (form) => {
    const { view, doc, fold } = foldIn(form);
    if (fold[1] + 1 > doc.length) throw new Error("no line under the fold");
    view.dispatch({ selection: EditorSelection.cursor(fold[1] + 1) });
    heldAt(view, doc, fold, () => transposeChars(view));
  });

  it.each(["list", "noteEnd", "heading"])("%s: Alt-Up on the folded line takes it away from its hidden lines nowhere: the fold opens", (form) => {
    const { view, doc, fold } = foldIn(form);
    view.dispatch({ selection: EditorSelection.cursor(fold[0]) });
    heldAt(view, doc, fold, () => moveLineUp(view));
  });

  it.each(["list", "noteEnd", "heading"])("%s: Alt-Down on the line above the folded line moves nothing in between: the fold opens", (form) => {
    const { view, doc, fold } = foldIn(form);
    const owner = view.state.doc.lineAt(fold[0]);
    view.dispatch({ selection: EditorSelection.cursor(owner.from - 1) });
    heldAt(view, doc, fold, () => moveLineDown(view));
  });

  it("the chain's folded item: Alt-Up on it opens the fold it carries, and moves nothing", () => {
    const doc = "intro\n\n- [ ] todo\n  - [x] done\ntrailing   \n\nafter\n";
    const view = viewOf(doc);
    foldAtLine(view, 4);
    const item = foldAtLine(view, 3)!;
    view.dispatch({ selection: EditorSelection.cursor(item[0]) });
    heldAt(view, doc, item, () => moveLineUp(view));
  });

  it("Ctrl-T within the folded line's own text swaps as before: nothing goes over the edge", () => {
    const { view, fold } = foldIn("list");
    const twin = viewOf(view.state.doc.toString(), false);
    foldAtLine(twin, EDGES.list.line);
    for (const v of [view, twin]) { v.dispatch({ selection: EditorSelection.cursor(fold[0] - 1) }); transposeChars(v); }
    expect(view.state.doc.toString()).toBe(twin.state.doc.toString());
    expect(view.state.doc.toString()).not.toBe(EDGES.list.doc);
    expect(foldsOf(view.state)).toEqual(foldsOf(twin.state));
  });

  it.each(["moveLineUp", "moveLineDown"] as const)("a selection that holds the whole folded line moves it as selected (%s): as the twin does", (name) => {
    const run = { moveLineUp, moveLineDown }[name];
    const { doc, line } = EDGES.heading;
    const results = [true, false].map((caret) => {
      const view = viewOf(doc, caret);
      const [from, to] = foldAtLine(view, line)!;
      view.dispatch({ selection: EditorSelection.range(view.state.doc.lineAt(from).from, to) });
      run(view);
      return { doc: view.state.doc.toString(), folds: foldsOf(view.state) };
    });
    expect(results[0]).toEqual(results[1]);
    expect(results[0].doc).not.toBe(doc);
    expect(results[0].folds).toHaveLength(1);
  });

  it("typing at the start of the line under the fold is not held back", () => {
    const { view, doc, fold } = foldIn("list");
    view.dispatch({ selection: EditorSelection.cursor(fold[1] + 1) });
    view.dispatch(view.state.replaceSelection("Z"), { userEvent: "input.type" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, fold[1] + 1) + "Z" + doc.slice(fold[1] + 1));
    expect(foldsOf(view.state)).toEqual([fold]);
  });

  it("the block menu's \"turn into\" computes its place: a caret in the block and a folded item in it do not hold it back", () => {
    const doc = "top\n\n- [ ] todo\n  - sub one\n  - sub two\n- other\n\nafter\n";
    const results = [true, false].map((caret) => {
      const view = viewOf(doc, caret);
      const [from] = foldAtLine(view, 3)!;
      view.dispatch({ selection: EditorSelection.cursor(from) });
      expect(applyBlockAction(view, doc.indexOf("- [ ] todo"), { kind: "turn", target: "numbered" })).toBe(true);
      return view.state.doc.toString();
    });
    expect(results[0]).toBe(results[1]);
    expect(results[0]).not.toBe(doc);
  });
});

describe("folds that meet on one line are one fold for the caret and the keys (follow-up, F9)", () => {
  // A list item folded with its folded child: the item's fold ends where the child's starts (the child's lazy line).
  const doc = "intro\n\n- [ ] todo\n  - [x] done\ntrailing   \n\nafter\n";
  const chained = () => {
    const view = viewOf(doc);
    const child = foldAtLine(view, lineOf(doc, "  - [x] done"))!;
    const item = foldAtLine(view, lineOf(doc, "- [ ] todo"))!;
    expect(item[1]).toBe(child[0]);
    return { view, item, child };
  };
  const line = lineOf(doc, "- [ ] todo");
  it("End and a click right of the line put the caret at the start of the chain; what is typed lands on the item's line", () => {
    for (const place of Object.values(PATHS)) {
      const { view, item, child } = chained();
      place(view, line, [item[0], child[1]]);
      expect(view.state.selection.main.head).toBe(item[0]);
      view.dispatch(view.state.replaceSelection("Y"), { userEvent: "input.type" });
      expect(view.state.doc.toString()).toBe(doc.replace("- [ ] todo", "- [ ] todoY"));
      expect(foldsOf(view.state)).toHaveLength(2);
    }
  });
  it("Right from the start of the chain goes to the line behind it, not into the child's hidden text", () => {
    const { view, item, child } = chained();
    view.dispatch({ selection: EditorSelection.cursor(item[0]) });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "ArrowRight" }), "editor");
    expect(view.state.selection.main.head).toBe(child[1] + 1);
    expect(foldsOf(view.state)).toHaveLength(2);
  });
  it("Enter at the start of the chain starts a new line behind it", () => {
    const { view, item, child } = chained();
    view.dispatch({ selection: EditorSelection.cursor(item[0]) });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "Enter" }), "editor");
    const text = view.state.doc.toString();
    expect(text.slice(0, child[1])).toBe(doc.slice(0, child[1]));
    expect(view.state.selection.main.head).toBeGreaterThan(child[1]);
    expect(foldsOf(view.state)).toHaveLength(2);
  });
  it("Shift-End from the item's line start selects its own text only", () => {
    const { view, item } = chained();
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(line).from) });
    runScopeHandlers(view, new KeyboardEvent("keydown", { key: "End", shiftKey: true }), "editor");
    expect(view.state.selection.main.from).toBe(view.state.doc.line(line).from);
    expect(view.state.selection.main.to).toBe(item[0]);
  });
});

describe("Undo and Redo leave no caret on a fold's end (N1)", () => {
  it("Backspace at the section's end, folded, undone, redone: the caret is at the fold's start, not on its end", () => {
    const { doc, at } = FORMS.heading;
    const view = viewOf(doc);
    const line = lineOf(doc, at);
    ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    const range = foldable(view.state, view.state.doc.line(line).from, view.state.doc.line(line).to)!;
    view.dispatch({ selection: EditorSelection.cursor(range.to), userEvent: "select.pointer" });
    deleteCharBackward(view);
    undo(view);
    const [from] = foldAtLine(view, line)!;
    redo(view);
    expect(view.state.doc.toString()).toBe(doc.slice(0, range.to - 1) + doc.slice(range.to));
    expect(foldsOf(view.state).some(([, b]) => b === view.state.selection.main.head)).toBe(false);
    if (foldsOf(view.state).some(([a]) => a === from)) expect(view.state.selection.main.head).toBe(from);
    expect(redoDepth(view.state)).toBe(0);
    expect(undoDepth(view.state)).toBe(1);
  });

  it("every other update listener sees the Undo step while it is still the view's state, and before the caret's own step", () => {
    const { doc, at } = FORMS.headingEnd;
    const seen: string[] = [];
    const parent = document.body.appendChild(document.createElement("div"));
    const view = new EditorView({
      state: EditorState.create({
        doc,
        extensions: [markdown({ base: markdownLanguage }), ...(markdownFolding() as Extension[]), history(), EditorView.updateListener.of((update) => {
          for (const tr of update.transactions) seen.push(`${tr.annotation(Transaction.userEvent) ?? "none"}${update.view.state === update.state ? "" : " (stale)"}`);
        })],
      }),
      parent,
    });
    views.push(view);
    const line = lineOf(doc, at);
    ensureSyntaxTree(view.state, view.state.doc.length, 5000);
    const range = foldable(view.state, view.state.doc.line(line).from, view.state.doc.line(line).to)!;
    view.dispatch({ selection: EditorSelection.cursor(range.to), userEvent: "select.pointer" });
    view.dispatch({ changes: { from: range.to, insert: "x" }, selection: EditorSelection.cursor(range.to + 1), userEvent: "input.type" });
    const [from] = foldAtLine(view, line)!;
    seen.length = 0;
    undo(view);
    expect(view.state.selection.main.head).toBe(from);
    expect(seen).toEqual(["undo", "none"]);
  });

  for (const [form, { doc, at }] of Object.entries(FORMS)) {
    it(`${form}: typed at the section's end, folded, undone: the caret is at the fold's start, and what is typed next is in sight`, () => {
      const view = viewOf(doc);
      const line = lineOf(doc, at);
      ensureSyntaxTree(view.state, view.state.doc.length, 5000);
      const range = foldable(view.state, view.state.doc.line(line).from, view.state.doc.line(line).to)!;
      view.dispatch({ selection: EditorSelection.cursor(range.to), userEvent: "select.pointer" });
      view.dispatch({ changes: { from: range.to, insert: "x" }, selection: EditorSelection.cursor(range.to + 1), userEvent: "input.type" });
      const [from] = foldAtLine(view, line)!;
      expect(undoDepth(view.state)).toBe(1);
      undo(view);
      const shut = foldsOf(view.state).find(([a]) => a === from);
      if (shut) expect(view.state.selection.main.head).toBe(from);
      expect(foldsOf(view.state).some(([, b]) => b === view.state.selection.main.head)).toBe(false);
      // no undo step of its own, and Redo still there
      expect(undoDepth(view.state)).toBe(0);
      expect(redoDepth(view.state)).toBe(1);
      redo(view);
      expect(view.state.doc.toString()).toBe(doc.slice(0, range.to) + "x" + doc.slice(range.to));
      expect(foldsOf(view.state).some(([, b]) => b === view.state.selection.main.head)).toBe(false);
      expect(undoDepth(view.state)).toBe(1);
    });
  }
});
