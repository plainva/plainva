// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState, Transaction } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { replaceDocument, docChangeTo, fillEmptyDocument, minimalDocChange } from "@plainva/ui";

/**
 * Turning the document into another text without the view jumping (finding
 * 2026-12-20, `packages/ui/src/components/replaceDocument.ts`). The oracle:
 * what results is, character for character, what a change of the whole
 * document gives — for every pair, the line breaks a caller hands in included.
 */

const whole = (state: EditorState, text: string) => state.update({ changes: { from: 0, to: state.doc.length, insert: text } }).state;
const part = (state: EditorState, text: string) => state.update(replaceDocument(state, text)).state;

/** A small deterministic generator, so a failure names its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const PIECES = ["a", "b", "x", " ", "\n", "\r\n", "\r", "😀", "😁", "\uD83D", "\uDE00", "| a | b |\n", "line\n", "line\n", "- [ ] task\n", "é", "é"];

function text(next: () => number, max: number): string {
  let out = "";
  const n = Math.floor(next() * max);
  for (let i = 0; i < n; i++) out += PIECES[Math.floor(next() * PIECES.length)];
  return out;
}

/** Pairs the way edits come: a common start and end of any length around a changed middle. */
function pair(next: () => number): [string, string] {
  const head = text(next, 6), tail = text(next, 6);
  const shape = Math.floor(next() * 6);
  if (shape === 0) { const t = head + text(next, 6) + tail; return [t, t]; }
  if (shape === 1) return [head + text(next, 4), head + text(next, 4)];
  if (shape === 2) return [text(next, 4) + tail, text(next, 4) + tail];
  if (shape === 3) return ["", text(next, 8)];
  if (shape === 4) return [text(next, 8), ""];
  return [head + text(next, 5) + tail, head + text(next, 5) + tail];
}

describe("replaceDocument", () => {
  it("gives the document a change of the whole document gives, for 20 000 pairs", () => {
    for (let seed = 1; seed <= 20_000; seed++) {
      const next = rng(seed);
      const [from, to] = pair(next);
      const state = EditorState.create({ doc: from });
      expect(part(state, to).doc.toString(), `seed ${seed}`).toBe(whole(state, to).doc.toString());
    }
  });

  it("holds for the shapes that trip a common start and end", () => {
    const cases: Array<[string, string]> = [
      ["", ""], ["", "a"], ["a", ""], ["abc", "abc"],
      ["aa", "aaa"], ["aaaa", "aa"], ["line\nline\n", "line\nline\nline\n"], ["line\nline\nline\n", "line\n"],
      ["😀", "😁"], ["x😀y", "x😁y"], ["😀😀", "😀"], ["a😀", "a😁"], ["\uDE00", "😀"],
      ["a\nb", "a\r\nb"], ["a\nb\n", "a\r\nb\r\n"], ["a\n\nb", "a\r\n\r\nb"], ["a\nb", "a\rb"], ["a", "a\r"],
    ];
    for (const [from, to] of cases) {
      const state = EditorState.create({ doc: from });
      expect(part(state, to).doc.toString(), JSON.stringify([from, to])).toBe(whole(state, to).doc.toString());
    }
  });

  it("replaces only the stretch that differs, never half a character", () => {
    const state = EditorState.create({ doc: "# Title\n\nkeep this\n\nchanged\n\nkeep that\n" });
    const spec = replaceDocument(state, "# Title\n\nkeep this\n\nnew words\n\nkeep that\n");
    expect(spec.changes).toEqual({ from: 20, to: 27, insert: "new words" });
    expect(minimalDocChange("x😀y", "x😁y")).toEqual({ from: 1, to: 3, insert: "😁" });
    expect(minimalDocChange("😀a", "😁a")).toEqual({ from: 0, to: 2, insert: "😁" });
    // The same second half, another first half: the change takes the whole character, not half of it.
    expect(minimalDocChange("\uD83D\uDE00a", "\uD83E\uDE00a")).toEqual({ from: 0, to: 2, insert: "\uD83E\uDE00" });
    expect(docChangeTo(EditorState.create({ doc: "a\nb" }), "a\r\nb")).toBeNull();
  });

  it("keeps a caret in the common end on its text, where a change of the whole document put it at 0", () => {
    const doc = "start\nmiddle\nthe end\n";
    const at = doc.indexOf("end");
    const state = EditorState.create({ doc, selection: EditorSelection.cursor(at) });
    const next = part(state, "START\nmiddle\nthe end\n");
    expect(next.doc.sliceString(next.selection.main.head, next.selection.main.head + 3)).toBe("end");
    expect(whole(state, "START\nmiddle\nthe end\n").selection.main.head).toBe(0);
  });

  it("still makes one change and one undo step for an equal text, as the change of the whole document did", () => {
    for (const doc of ["same", "same\n", "ends in 😀"]) {
      const state = EditorState.create({ doc, extensions: [history()], selection: EditorSelection.cursor(2) });
      const tr = state.update(replaceDocument(state, doc));
      expect(tr.docChanged).toBe(true);
      expect(tr.state.doc.toString()).toBe(doc);
      expect(tr.state.selection.main.head).toBe(2);
      let after = tr.state;
      expect(undo({ state: after, dispatch: (t: Transaction) => { after = t.state; } })).toBe(true);
      expect(after.doc.toString()).toBe(doc);
    }
    // A caret at the end stays there, though the last character is the one replaced by itself.
    const atEnd = EditorState.create({ doc: "same", selection: EditorSelection.cursor(4) });
    expect(atEnd.update(replaceDocument(atEnd, "same")).state.selection.main.head).toBe(4);
    // A selection over the last character, the one replaced by itself, stays as it was.
    const overLast = EditorState.create({ doc: "same", selection: EditorSelection.range(3, 4) });
    const kept = overLast.update(replaceDocument(overLast, "same")).state.selection.main;
    expect([kept.anchor, kept.head]).toEqual([3, 4]);
    // A character outside the basic plane at the end is replaced whole, never half of it.
    const emoji = EditorState.create({ doc: "ends in 😀" });
    expect(replaceDocument(emoji, "ends in 😀").changes).toEqual({ from: 8, to: 10, insert: "😀" });
    const empty = EditorState.create({ doc: "" });
    expect(empty.update(replaceDocument(empty, "")).docChanged).toBe(false);
  });

  it("passes the caller's annotations, user event and selection on", () => {
    const state = EditorState.create({ doc: "abc" });
    const spec = replaceDocument(state, "abd", { userEvent: "input.task", selection: { anchor: 1 }, annotations: Transaction.addToHistory.of(false), scrollIntoView: false });
    const tr = state.update(spec);
    expect(tr.isUserEvent("input.task")).toBe(true);
    expect(tr.annotation(Transaction.addToHistory)).toBe(false);
    expect(tr.state.selection.main.head).toBe(1);
    expect(spec.scrollIntoView).toBe(false);
  });
});

describe("fillEmptyDocument (the properties of a note that had none, review F4)", () => {
  for (const [name, doc, text] of [
    ["an empty note", "", "---\ntags: a\n---\n"],
    ["a blank note", "\n  \n", "---\ntags: a\n---\n"],
    ["CRLF handed in", "", "---\r\ntags: a\r\n---\r\n"],
    ["a text ending in an emoji", "", "---\ntitle: 😀\n---"],
  ] as const) {
    it(`${name}: the document becomes the text and the caret stands at its end`, () => {
      const state = EditorState.create({ doc });
      const next = state.update(fillEmptyDocument(state, text)).state;
      expect(next.doc.toString()).toBe(whole(state, text).doc.toString());
      expect(next.selection.main.anchor).toBe(next.doc.length);
      expect(next.selection.main.empty).toBe(true);
    });
  }
});
