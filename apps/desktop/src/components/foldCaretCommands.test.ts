// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Annotation, EditorSelection, EditorState, Prec, StateEffect, StateField, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, runScopeHandlers } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { foldCode, foldedRanges, foldEffect } from "@codemirror/language";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { SearchQuery, replaceNext, search, setSearchQuery } from "@codemirror/search";
import { autocompletion, completionKeymap, completionStatus, startCompletion, type CompletionContext } from "@codemirror/autocomplete";
import { changeEditorNote, lineLinkText, listKeymap, markdownFolding } from "@plainva/ui";
import { planBlockLink, selectNoteFragment, setChecklistTaskDone, setChecklistTaskDue, setChecklistTaskPriority } from "@plainva/core";
import { foldCaret } from "../../../../packages/ui/src/components/foldCaret";

/**
 * What the caret filter at a fold's end must leave alone (second review of
 * the fold caret, 2026-12-31, H1, H2, F2, F3; both shells share the editor
 * session). Only an empty caret is taken off a fold's end; a change goes
 * where its command put it, with its effects and annotations; a selection
 * that is not empty keeps its ends; Enter behind a fold changes nothing
 * hidden. The forms are the reviewer's.
 */

// jsdom has no layout: a range's rectangles are empty, and CodeMirror then moves by characters.
const rangeProto = (globalThis as unknown as { Range: { prototype: Record<string, unknown> } }).Range.prototype;
rangeProto.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: function* () { /* none */ } });
rangeProto.getBoundingClientRect ??= () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 });

const views: EditorView[] = [];
const viewOf = (doc: string, options: { caret?: boolean; extra?: Extension[] } = {}) => {
  const folding = (markdownFolding() as Extension[]).filter((e) => options.caret !== false || e !== foldCaret);
  const state = EditorState.create({
    doc,
    extensions: [markdown({ base: markdownLanguage }), Prec.high(keymap.of(listKeymap)), ...folding, search(), history(), ...(options.extra ?? []), keymap.of([...defaultKeymap, ...historyKeymap])],
  });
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
const foldLine = (view: EditorView, text: string): [number, number] => {
  const line = view.state.doc.line(lineNo(view, text));
  view.dispatch({ selection: EditorSelection.cursor(line.from) });
  expect(foldCode(view)).toBe(true);
  return folds(view).find(([a]) => a === line.to)!;
};
const type = (view: EditorView, text: string) => view.dispatch(view.state.replaceSelection(text), { userEvent: "input.type" });
const key = (view: EditorView, init: KeyboardEventInit) => runScopeHandlers(view, new KeyboardEvent("keydown", init), "editor");
const sel = (view: EditorView) => view.state.selection.ranges.map((r) => [r.anchor, r.head]);

describe("a command writes where it computed (H1)", () => {
  const forms: Record<string, { doc: string; fold: string; task: number }> = {
    headingLastTask: { doc: "# Note\n\n## Errands\nintro\n\n- [ ] first\n- [ ] buy milk\n\n## Next\ntext\n", fold: "## Errands", task: 1 },
    headingLastTaskNoGap: { doc: "# Note\n\n## Errands\n- [ ] first\n- [ ] buy milk\n## Next\ntext\n", fold: "## Errands", task: 1 },
    listChild: { doc: "- [ ] parent\n  - [ ] child one\n  - [ ] child two\n- [ ] other\n", fold: "- [ ] parent", task: 2 },
    headingAtNoteEnd: { doc: "# Note\n\n## Errands\n- [ ] first\n- [ ] buy milk", fold: "## Errands", task: 1 },
  };
  const changes: Record<string, (text: string, index: number) => { content: string; changed: boolean }> = {
    due: (t, i) => setChecklistTaskDue(t, i, "2027-01-02"),
    dueTime: (t, i) => setChecklistTaskDue(t, i, "2027-01-02", "09:30"),
    priority: (t, i) => setChecklistTaskPriority(t, i, 1),
    done: (t, i) => setChecklistTaskDone(t, i, true, { today: "2026-12-31" }),
  };
  for (const [form, f] of Object.entries(forms)) for (const [name, change] of Object.entries(changes)) {
    it(`a task changed from a query in the same note, the task the last in a fold: ${form}, ${name}`, () => {
      const view = viewOf(f.doc);
      foldLine(view, f.fold);
      view.dispatch({ selection: EditorSelection.cursor(0) });
      expect(changeEditorNote(view, (text) => { const r = change(text, f.task); return r.changed ? r.content : null; })).toBeTruthy();
      expect(view.state.doc.toString()).toBe(change(f.doc, f.task).content);
    });
  }

  const blocks: Record<string, { doc: string; fold: string }> = {
    listContinuation: { doc: "- parent item\n  continued here\n- next item\n", fold: "- parent item" },
    listContinuationChild: { doc: "- parent item\n  continued here\n  - child\n- next item\n", fold: "- parent item" },
    paragraph: { doc: "# T\n\nfirst line of a paragraph\nsecond line of it\n\nafter\n", fold: "first line of a paragraph" },
  };
  for (const [form, f] of Object.entries(blocks)) {
    it(`a block link copied at a folded block whose end is the fold's end: ${form}`, () => {
      const view = viewOf(f.doc);
      foldLine(view, f.fold);
      const offset = view.state.doc.line(lineNo(view, f.fold)).from + 2;
      const plan = planBlockLink(f.doc, offset);
      expect(plan.kind).toBe("block");
      const link = lineLinkText(view, offset, "wiki", { notePath: "n.md", vaultName: null, wikiName: "n" });
      const id = /\^([\w-]+)/.exec(link ?? "")?.[1];
      expect(id).toBeTruthy();
      const written = view.state.doc.toString();
      expect(selectNoteFragment(written, `^${id}`).status).toBe("found");
      // the id stands at the end of the block, where the note without an editor gets it
      expect(written.indexOf(`^${id}`)).toBe(written.indexOf(` ^${id}`) + 1);
      expect(written.split("\n")[lineNo(view, f.fold) - 1]).toBe(f.fold);
    });
  }

  it("keeps the effects and annotations of a change at a fold's end (F3)", () => {
    const mark = StateEffect.define<string>();
    const note = Annotation.define<string>();
    const seen = StateField.define<string[]>({
      create: () => [],
      update: (value, tr) => [...value, ...tr.effects.filter((e) => e.is(mark)).map((e) => e.value as string), ...(tr.annotation(note) ? [`note:${tr.annotation(note)}`] : [])],
    });
    const doc = "## A\nfirst line\n\nlast line\n\n## B\nb\n";
    const view = viewOf(doc, { extra: [seen] });
    const [, end] = foldLine(view, "## A");
    for (const userEvent of ["input", "input.drop", "input.task", "input.replace", "input.type"]) {
      view.dispatch({ changes: { from: end, insert: "x" }, effects: mark.of(userEvent), annotations: note.of(userEvent), userEvent });
    }
    expect(view.state.field(seen)).toEqual(["input", "note:input", "input.drop", "note:input.drop", "input.task", "note:input.task", "input.replace", "note:input.replace", "input.type", "note:input.type"]);
    expect(view.state.doc.toString()).toBe(doc.slice(0, end) + "xxxxx" + doc.slice(end));
  });

  it("a command's change with a plain \"input\" inside a fold, away from the caret, leaves the fold shut", () => {
    const doc = "## A\nfirst line\n\nlast line\n\n## B\nb\n";
    const view = viewOf(doc);
    const fold = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(doc.length) });
    view.dispatch({ changes: { from: doc.indexOf("last"), insert: "the " }, userEvent: "input" });
    expect(view.state.doc.toString()).toBe(doc.replace("last line", "the last line"));
    expect(folds(view)).toEqual([[fold[0], fold[1] + 4]]);
  });

  it("no change of any kind is moved: random notes, folds and transactions at fold ends", () => {
    let seed = 4242;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
    const parts = ["## H", "### Sub", "text line", "- item", "  - child", "> quote", "```", "code", "", "| a |", "1. one", "    indented"];
    const events = ["input.type", "input.paste", "input", "input.drop", "input.task", "input.complete", "input.replace", "delete.backward", "delete.forward", "delete", "move.drop", "select", undefined];
    const moved: string[] = [];
    // An edit of the user's own from an empty caret that would take hidden text is held back whole (third review,
    // H1, and its follow-up): nothing changes, and the fold opens. That is not a change moved.
    const heldBack = new Set(["input.type", "input.paste", "input", "input.complete", "delete.backward", "delete.forward"]);
    let held = 0;
    let tried = 0;
    for (let round = 0; round < 700; round++) {
      const view = viewOf(Array.from({ length: 4 + Math.floor(rnd() * 10) }, () => pick(parts)).join("\n"));
      for (let n = 1; n <= view.state.doc.lines; n++) if (rnd() < 0.4) { view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(n).from) }); foldCode(view); }
      for (let step = 0; step < 6 && folds(view).length > 0; step++) {
        const fs = folds(view);
        const len = view.state.doc.length;
        const target = rnd() < 0.6 ? pick(fs)[rnd() < 0.7 ? 1 : 0] : Math.floor(rnd() * (len + 1));
        const ev = pick(events);
        const changes = rnd() < 0.5
          ? { from: target, insert: pick(["x", "word", "\nline", " ^id", "a\nb"]) }
          : { from: Math.max(0, target - 1 - Math.floor(rnd() * 3)), to: Math.min(len, target + Math.floor(rnd() * 2)) };
        const expected = view.state.changes(changes).apply(view.state.doc).toString();
        const before = view.state.doc.toString();
        const shut = fs.length;
        view.dispatch({ changes, ...(ev ? { userEvent: ev } : {}) });
        tried++;
        if (view.state.doc.toString() === expected) continue;
        if (ev !== undefined && heldBack.has(ev) && view.state.doc.toString() === before && folds(view).length < shut) held++;
        else moved.push(String(ev));
      }
      views.pop()!.destroy();
    }
    expect(tried).toBeGreaterThan(1000);
    expect(moved).toEqual([]);
    expect(held).toBeLessThan(tried / 20);
  }, 120_000);
});

describe("a selection that is not empty keeps its ends (H2)", () => {
  const doc = "## A\nfirst line\n\n```js\nlet a = 1;\n```\n\n## B\nb\n";

  it("from the line under the fold, Shift-Left and Backspace delete the line break only", () => {
    const view = viewOf(doc);
    const [, end] = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(end + 1) });
    key(view, { key: "ArrowLeft", shiftKey: true });
    expect(sel(view)).toEqual([[end + 1, end]]);
    key(view, { key: "Backspace" });
    expect(view.state.doc.toString()).toBe(doc.slice(0, end) + doc.slice(end + 1));
  });

  for (const userEvent of ["select", "select.pointer", undefined]) {
    it(`a selection set into the fold's end (${userEvent ?? "no user event"}) stays, and typing replaces only it`, () => {
      const view = viewOf(doc);
      const [, end] = foldLine(view, "## A");
      view.dispatch({ selection: EditorSelection.range(end - 3, end), ...(userEvent ? { userEvent } : {}) });
      expect(sel(view)).toEqual([[end - 3, end]]);
      type(view, "X");
      expect(view.state.doc.toString()).toBe(doc.slice(0, end - 3) + "X" + doc.slice(end));
      // the hidden text it replaced is shown, and the caret stands behind what was typed
      expect(folds(view)).toEqual([]);
      expect(sel(view)).toEqual([[end - 2, end - 2]]);
    });
  }

  for (const [name, run] of [
    ["pasting", (view: EditorView) => view.dispatch(view.state.replaceSelection("p\nq"), { userEvent: "input.paste" })],
    ["Enter", (view: EditorView) => { key(view, { key: "Enter" }); }],
  ] as const) {
    it(`${name} over a selection inside the fold up to its end opens the fold: nothing changes out of sight`, () => {
      const view = viewOf(doc);
      const [, end] = foldLine(view, "## A");
      view.dispatch({ selection: EditorSelection.range(end - 3, end), userEvent: "select.pointer" });
      run(view);
      expect(view.state.doc.toString().slice(0, end - 3)).toBe(doc.slice(0, end - 3));
      expect(view.state.doc.toString()).not.toContain("let a = 1;\n```\n");
      expect(folds(view)).toEqual([]);
    });
  }

  it("Replace on a hit that ends where the fold ends selects it, then replaces it", () => {
    const text = "# Title\n\n## Plans\nfirst line\n\nsee you tomorrow\n\n## Other\nbody\n";
    const view = viewOf(text);
    foldLine(view, "## Plans");
    view.dispatch({ selection: EditorSelection.cursor(0) });
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "tomorrow", replace: "later" })) });
    replaceNext(view);
    const hit = text.indexOf("tomorrow");
    expect(sel(view)).toEqual([[hit, hit + 8]]);
    replaceNext(view);
    expect(view.state.doc.toString()).toBe(text.replace("tomorrow", "later"));
  });

  it("Right with a selection ending at the line's text collapses it there, not over the fold", () => {
    const view = viewOf(doc);
    const [start] = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.range(0, start) });
    key(view, { key: "ArrowRight" });
    expect(sel(view)).toEqual([[start, start]]);
  });

  it("a caret taken off a fold's end is drawn at the line's text, before the placeholder", () => {
    const view = viewOf(doc);
    const [start, end] = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(end, 1), userEvent: "select.pointer" });
    expect(view.state.selection.main.head).toBe(start);
    expect(view.state.selection.main.assoc).toBe(-1);
  });

  it("a fold made over the caret at its end takes the caret to the line's text", () => {
    const view = viewOf(doc);
    const start = doc.indexOf("\n");
    const end = doc.indexOf("```\n\n") + 3;
    view.dispatch({ selection: EditorSelection.cursor(end) });
    view.dispatch({ effects: foldEffect.of({ from: start, to: end }) });
    expect(view.state.selection.main.head).toBe(start);
    type(view, "X");
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## AX\n"));
  });

  it("nested folds that end together: the caret goes to the outer one's line, and typing lands there", () => {
    const text = "# One\n\n## Two\ninner\n\n## Three\ninner3\n";
    const view = viewOf(text);
    foldLine(view, "## Three");
    const outer = foldLine(view, "# One");
    expect(folds(view)).toHaveLength(2);
    view.dispatch({ selection: EditorSelection.cursor(outer[1]), userEvent: "select.pointer" });
    expect(view.state.selection.main.head).toBe(outer[0]);
    type(view, "K");
    expect(view.state.doc.toString()).toBe(text.replace("# One\n", "# OneK\n"));
  });

  it("a change from outside never opens a fold: a caret it maps onto an inner fold's end, hidden in an outer one, stays", () => {
    const text = "# One\n\n- item\n  - child\n\nmore\nend\n";
    const view = viewOf(text);
    const inner = foldLine(view, "- item");
    const caret = text.indexOf("more");
    view.dispatch({ selection: EditorSelection.cursor(caret) });
    const outer = { from: text.indexOf("\n"), to: text.length - 1 };
    view.dispatch({ effects: foldEffect.of(outer) });
    expect(folds(view)).toContainEqual([outer.from, outer.to]);
    // the note changes elsewhere: the blank line before the caret goes, and the caret now stands on the inner fold's end
    view.dispatch({ changes: { from: inner[1], to: caret }, annotations: [Transaction.remote.of(true), Transaction.addToHistory.of(false)] });
    expect(view.state.selection.main.head).toBe(inner[1]);
    expect(folds(view)).toContainEqual([outer.from, outer.to - (caret - inner[1])]);
  });

  it("the same caret, every key and command: the filter never deletes more than without it", () => {
    let seed = 20261231;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
    const keys: KeyboardEventInit[] = [
      { key: "ArrowLeft" }, { key: "ArrowRight" }, { key: "ArrowLeft", shiftKey: true }, { key: "ArrowRight", shiftKey: true },
      { key: "ArrowLeft", shiftKey: true, ctrlKey: true }, { key: "ArrowRight", shiftKey: true, ctrlKey: true }, { key: "Home" }, { key: "End" },
      { key: "Home", shiftKey: true }, { key: "End", shiftKey: true }, { key: "Backspace" }, { key: "Delete" }, { key: "Backspace", ctrlKey: true }, { key: "Enter" },
    ];
    const last = ["- one\n- ", "- [ ] one\n- [ ] ", "> quoted\n> ", "```js\nlet a = 1;\n```", "| a | b |\n| - | - |\n| 1 | 2 |", "last  ", "1. one\n2. two"];
    let compared = 0;
    const more: unknown[] = [];
    for (const body of last) for (const gap of ["\n\n", "\n", ""]) {
      const text = `## A\nfirst\n\n${body}${gap}${gap ? "## B\nb\n" : ""}`;
      for (let s = 0; s < 30; s++) {
        const probe = viewOf(text);
        const [a, b] = foldLine(probe, "## A");
        const len = text.length;
        const start = pick([EditorSelection.cursor(a), EditorSelection.cursor(Math.min(len, b + 1)), EditorSelection.range(Math.min(len, b + 1), b), EditorSelection.range(Math.max(a + 1, b - 3), b), EditorSelection.range(0, b), EditorSelection.cursor(Math.floor(rnd() * (len + 1)))]);
        probe.dispatch({ selection: start });
        const situation = { ranges: probe.state.selection.ranges.map((r) => EditorSelection.range(r.anchor, r.head)) };
        const press = pick(keys);
        const run = (caret: boolean) => {
          const view = viewOf(text, { caret });
          view.dispatch({ effects: foldEffect.of({ from: a, to: b }) });
          view.dispatch({ selection: EditorSelection.create(situation.ranges) });
          const before = view.state.doc.toString();
          key(view, press);
          const after = view.state.doc.toString();
          // the characters of the note before the key that are gone after it
          let p = 0; while (p < before.length && before[p] === after[p]) p++;
          let q = 0; while (q < before.length - p && q < after.length - p && before[before.length - 1 - q] === after[after.length - 1 - q]) q++;
          const deleted = before.length - p - q;
          return deleted;
        };
        const withFilter = run(true), without = run(false);
        compared++;
        if (withFilter > without) more.push({ text, fold: [a, b], ranges: situation.ranges.map((r) => [r.anchor, r.head]), press, withFilter, without });
      }
    }
    expect(compared).toBe(last.length * 3 * 30);
    expect(more).toEqual([]);
  }, 120_000);
});

describe("Enter behind a fold changes nothing hidden (F2)", () => {
  const last: Record<string, string> = {
    emptyItem: "- one\n- ",
    emptyTask: "- [ ] one\n- [ ] ",
    emptyOrdered: "1. one\n2. ",
    emptyQuote: "> quoted\n> ",
    quoteMarkerOnly: "> quoted\n>",
    item: "- one\n- two",
    quote: "> quoted",
    trailingBreak: "last line  ",
  };
  it("a folded list item: Enter starts the next item behind its hidden children, not between", () => {
    const doc = "- parent\n  - child one\n  - child two\n- other\n";
    const view = viewOf(doc);
    const [start, end] = foldLine(view, "- parent");
    view.dispatch({ selection: EditorSelection.cursor(end), userEvent: "select.pointer" });
    expect(key(view, { key: "Enter" })).toBe(true);
    type(view, "Z");
    const typed = view.state.doc.toString();
    expect(typed.slice(0, end)).toBe(doc.slice(0, end));
    expect(typed.indexOf("Z")).toBeGreaterThan(end);
    expect(folds(view)).toEqual([[start, end]]);
  });

  it("with the completion open, Enter takes the completion at the line's end", async () => {
    const doc = "## A\nfirst\n\nlast\n\n## B\nb\n";
    const source = (ctx: CompletionContext) => {
      const word = ctx.matchBefore(/@\w*/);
      return word ? { from: word.from, options: [{ label: "@hello" }, { label: "@help" }] } : null;
    };
    const view = viewOf(doc, { extra: [autocompletion({ override: [source], activateOnTyping: true, interactionDelay: 0, defaultKeymap: false }), Prec.highest(keymap.of(completionKeymap))] });
    const [start] = foldLine(view, "## A");
    view.dispatch({ selection: EditorSelection.cursor(start) });
    type(view, "@h");
    startCompletion(view);
    await vi.waitFor(() => expect(completionStatus(view.state)).toBe("active"), { timeout: 5_000, interval: 10 });
    expect(key(view, { key: "Enter" })).toBe(true);
    expect(view.state.doc.toString()).toBe(doc.replace("## A\n", "## A@hello\n"));
  });

  for (const [name, body] of Object.entries(last)) for (const gap of ["\n\n## B\nb\n", ""]) {
    it(`${name}${gap ? "" : ", at the note's end"}: the hidden text stays, the fold stays shut, the new line is under it`, () => {
      const doc = `## A\nfirst\n\n${body}${gap}`;
      const view = viewOf(doc);
      const [start, end] = foldLine(view, "## A");
      view.dispatch({ selection: EditorSelection.cursor(end), userEvent: "select.pointer" });
      expect(key(view, { key: "Enter" })).toBe(true);
      const after = view.state.doc.toString();
      expect(after.slice(0, end)).toBe(doc.slice(0, end));
      expect(folds(view)).toEqual([[start, end]]);
      type(view, "Z");
      const typed = view.state.doc.toString();
      const zLine = typed.split("\n")[typed.slice(0, typed.indexOf("Z")).split("\n").length - 1];
      expect(typed.indexOf("Z")).toBeGreaterThan(end);
      expect(zLine?.replace(/^[-*+>\d.) [\]x]*/, "")).toBe("Z");
    });
  }

  it("with several carets Enter steps behind no fold: it does what it does without the filter", () => {
    const doc = "## A\nfirst\n\nlast\n\n## B\nb\n";
    const run = (caret: boolean) => {
      const view = viewOf(doc, { caret, extra: [EditorState.allowMultipleSelections.of(true)] });
      const [start] = foldLine(view, "## A");
      view.dispatch({ selection: EditorSelection.create([EditorSelection.cursor(start), EditorSelection.cursor(doc.length - 1)]) });
      expect(view.state.selection.ranges).toHaveLength(2);
      key(view, { key: "Enter" });
      return view.state.doc.toString();
    };
    expect(run(true)).toBe(run(false));
  });
});
