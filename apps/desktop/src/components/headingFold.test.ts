// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, foldable, foldedRanges, foldEffect, syntaxTreeAvailable } from "@codemirror/language";
import { findNext, SearchQuery, setSearchQuery, search } from "@codemirror/search";
import { headingSectionAt, jumpToLineTop, markdownFolding, readHeadingSection, revealEffects, selectAndCenter, showAndCenter, toggleHeadingFold } from "@plainva/ui";
import { foldWithWait, headingFoldExtension } from "../../../../packages/ui/src/components/headingFold";
import { toast } from "../../../../packages/ui/src/services/toastStore";

/**
 * Heading sections and their fold arrow (issue #242, both shells: the editor
 * session is shared). What a heading is comes from the syntax tree; the arrow,
 * the keymap and the block action fold the same range; folding never changes
 * the text; a jump or a search hit inside a folded section opens it.
 */
const lines = [
  "# One",              // 1
  "Intro text",         // 2
  "",                   // 3
  "## One A",           // 4
  "```",                // 5
  "# not a heading",    // 6
  "```",                // 7
  "after the code",     // 8
  "",                   // 9
  "## One B",           // 10
  "> ## quoted",        // 11
  "",                   // 12
  "# Two",              // 13
  "# Three",            // 14
  "Setext",             // 15
  "======",             // 16
  "under setext",       // 17
];
const doc = lines.join("\n");

const stateOf = (text = doc, extensions: unknown[] = []) =>
  EditorState.create({ doc: text, extensions: [markdown(), markdownFolding(), ...(extensions as never[])] });
const from = (s: EditorState, n: number) => s.doc.line(n).from;
const to = (s: EditorState, n: number) => s.doc.line(n).to;

const views: EditorView[] = [];
const viewOf = (state: EditorState) => {
  const view = new EditorView({ state, parent: document.body.appendChild(document.createElement("div")) });
  views.push(view);
  return view;
};
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe("headingSectionAt", () => {
  it("runs to the last block before the next heading of the same or a higher level", () => {
    const s = stateOf();
    expect(headingSectionAt(s, from(s, 1))?.range).toEqual({ from: to(s, 1), to: to(s, 11) });
    expect(headingSectionAt(s, from(s, 4))?.range).toEqual({ from: to(s, 4), to: to(s, 8) });
    expect(headingSectionAt(s, from(s, 10))?.range).toEqual({ from: to(s, 10), to: to(s, 11) });
  });

  it("reads no heading in a code block, and such a line does not end a section", () => {
    const s = stateOf();
    expect(headingSectionAt(s, from(s, 6))).toBeNull();
    // One A runs past the fenced `# not a heading` to "after the code".
    expect(headingSectionAt(s, from(s, 4))?.range.to).toBe(to(s, 8));
  });

  it("gives a heading inside a quote no section of its own", () => {
    const s = stateOf();
    expect(headingSectionAt(s, from(s, 11))).toBeNull();
  });

  it("reads a heading only on the line it begins on: not on a setext underline, not inside a list item or a quote with text under it", () => {
    const s = stateOf("Title\n=====\nunder\n\n- item\n  ## in item\n  text in item\n\n> ## quoted\n> text in quote\n\nafter");
    expect(headingSectionAt(s, from(s, 1))?.range).toEqual({ from: to(s, 2), to: to(s, 12) });
    expect(headingSectionAt(s, from(s, 2))).toBeNull();
    expect(headingSectionAt(s, from(s, 6))).toBeNull();
    expect(headingSectionAt(s, from(s, 9))).toBeNull();
    expect(foldable(s, from(s, 2), to(s, 2))).toBeNull();
  });

  it("offers nothing for a heading with nothing under it", () => {
    const s = stateOf();
    expect(headingSectionAt(s, from(s, 13))).toBeNull();
    expect(readHeadingSection(s, from(s, 13))).toBeNull();
  });

  it("folds a setext heading from the end of its underline", () => {
    const s = stateOf();
    const section = headingSectionAt(s, from(s, 15));
    expect(section?.heading.level).toBe(1);
    expect(section?.range).toEqual({ from: to(s, 16), to: to(s, 17) });
  });

  it("reads the properties block as no heading", () => {
    const s = stateOf("---\ntitle: x\n---\nBody\n# Real\nText");
    expect(headingSectionAt(s, from(s, 2))).toBeNull();
    expect(headingSectionAt(s, from(s, 5))?.range).toEqual({ from: to(s, 5), to: to(s, 6) });
  });

  it("lets a deeper heading belong to its parent's section", () => {
    const s = stateOf("## A\ntext\n### A1\nmore\n## B\nend");
    expect(headingSectionAt(s, 0)?.range).toEqual({ from: to(s, 1), to: to(s, 4) });
  });
});

describe("one fold for the arrow, the keymap and the block action", () => {
  it("answers foldable on a heading line with the section", () => {
    const s = stateOf();
    for (const n of [1, 4, 10, 15]) {
      expect(foldable(s, from(s, n), to(s, n))).toEqual(headingSectionAt(s, from(s, n))!.range);
    }
    // The fenced `# not a heading` folds as nothing of a section.
    expect(foldable(s, from(s, 6), to(s, 6))).toBeNull();
  });

  it("folds and unfolds on the arrow's toggle and never changes the text", () => {
    const view = viewOf(stateOf());
    expect(toggleHeadingFold(view, from(view.state, 4))).toBe(true);
    const folded: Array<[number, number]> = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (a, b) => { folded.push([a, b]); });
    expect(folded).toEqual([[to(view.state, 4), to(view.state, 8)]]);
    expect(toggleHeadingFold(view, from(view.state, 4))).toBe(true);
    expect(foldedRanges(view.state).size).toBe(0);
    expect(toggleHeadingFold(view, from(view.state, 13))).toBe(false);
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("toggles a setext heading from its text line", () => {
    const view = viewOf(stateOf());
    expect(toggleHeadingFold(view, from(view.state, 15))).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);
    expect(toggleHeadingFold(view, from(view.state, 15))).toBe(true);
    expect(foldedRanges(view.state).size).toBe(0);
  });
});

describe("a folded section opens where reading goes into it", () => {
  const foldedView = (...headingLines: number[]) => {
    const view = viewOf(stateOf(doc, [search()]));
    for (const n of headingLines) view.dispatch({ effects: foldEffect.of(headingSectionAt(view.state, from(view.state, n))!.range) });
    return view;
  };
  const count = (view: EditorView) => foldedRanges(view.state).size;

  it("opens a jump's own heading and the sections around it", () => {
    const view = foldedView(1, 4);
    expect(count(view)).toBe(2);
    jumpToLineTop(view, 4);
    expect(count(view)).toBe(0);
  });

  it("opens the section of a place that is selected and centred", () => {
    const view = foldedView(4);
    selectAndCenter(view, from(view.state, 8), to(view.state, 8));
    expect(count(view)).toBe(0);
  });

  it("leaves folds alone that the place does not reach", () => {
    const view = foldedView(4);
    selectAndCenter(view, from(view.state, 14), to(view.state, 14));
    expect(count(view)).toBe(1);
  });

  it("opens a section when the search panel selects a hit inside it, also one that ends where the fold ends", () => {
    const view = foldedView(4);
    view.dispatch({ effects: setSearchQuery.of(new SearchQuery({ search: "after the code" })) });
    view.dispatch({ selection: EditorSelection.cursor(0) });
    findNext(view);
    expect(view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to)).toBe("after the code");
    expect(count(view)).toBe(0);
  });

  it("opens the section of a passage that is shown and centred without a selection (a comment's passage on the desktop)", () => {
    const view = foldedView(4);
    const before = view.state.selection;
    showAndCenter(view, from(view.state, 8), to(view.state, 8));
    expect(count(view)).toBe(0);
    expect(view.state.selection.eq(before)).toBe(true);
  });

  it("names the fold of a heading on the line of the target with ownLine", () => {
    const view = foldedView(15);
    expect(revealEffects(view.state, from(view.state, 15), from(view.state, 15))).toHaveLength(0);
    expect(revealEffects(view.state, from(view.state, 15), from(view.state, 15), { ownLine: true })).toHaveLength(1);
  });
});

/** A large note: a heading every 40 lines, as many lines as `chars` asks. */
const hugeNote = (chars: number) => {
  const out: string[] = [];
  let len = 0;
  for (let i = 0; len < chars; i++) {
    const line = i % 40 === 0 ? `## Part ${i}` : `Line ${i} of a very large note, with **bold** text and a [[link]] here.`;
    out.push(line);
    len += line.length + 1;
  }
  return out.join("\n");
};
const farHeading = (state: EditorState) => {
  const n = Math.floor(state.doc.lines * 0.8);
  return n - (n % 40) + 1;
};

describe("a very large note, freshly opened (review 2026-12-31)", () => {
  it("asks the parser for nothing on a jump with ownLine where no fold begins on the line (F2)", () => {
    const view = viewOf(stateOf(hugeNote(2_000_000)));
    const line = view.state.doc.line(farHeading(view.state));
    expect(syntaxTreeAvailable(view.state, line.to)).toBe(false);
    expect(revealEffects(view.state, line.from, line.from, { ownLine: true })).toHaveLength(0);
    expect(syntaxTreeAvailable(view.state, line.from)).toBe(false);
  });

  it("folds far down with the key once the section's end is read, never short of it, and says so while it reads (F3)", async () => {
    const info = vi.spyOn(toast, "info").mockImplementation(() => 0);
    const view = viewOf(stateOf(hugeNote(2_000_000)));
    const far = farHeading(view.state);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(far).from) });
    expect(foldWithWait(view)).toBe(true);
    const foldedAtOnce = foldedRanges(view.state).size === 1;
    // Fast enough to read the section at once, or the note says it is still being read: never silent.
    if (!foldedAtOnce) expect(info).toHaveBeenCalledTimes(1);
    // Typed above the heading while it reads: the fold follows the heading's line.
    view.dispatch({ changes: { from: 0, insert: "typed\n" } });
    await vi.waitFor(() => expect(foldedRanges(view.state).size).toBe(1), { timeout: 60_000, interval: 50 });
    const folds: Array<[number, number]> = [];
    foldedRanges(view.state).between(0, view.state.doc.length, (a, b) => { folds.push([a, b]); });
    ensureSyntaxTree(view.state, view.state.doc.length, 60_000);
    const section = headingSectionAt(view.state, view.state.doc.line(far + 1).from)!;
    expect(folds).toEqual([[section.range.from, section.range.to]]);
    expect(view.state.doc.toString().startsWith("typed\n")).toBe(true);
  }, 90_000);

  it("leaves the key to CodeMirror where nothing waits for a reading", () => {
    const view = viewOf(stateOf("- item\n  - child\nafter"));
    view.dispatch({ selection: EditorSelection.cursor(0) });
    expect(foldWithWait(view)).toBe(true);
    expect(foldedRanges(view.state).size).toBe(1);
    const flat = viewOf(stateOf("just a line"));
    expect(foldWithWait(flat)).toBe(false);
  });
});

describe("the arrow in the live preview", () => {
  it("stands at every top-level heading with something under it, named and with its state", () => {
    const view = viewOf(stateOf(doc, [headingFoldExtension()]));
    const arrows = [...view.contentDOM.querySelectorAll(".cm-md-heading-fold")];
    // One, One A, One B, Three (setext) — not the empty Two, not the fenced or the quoted line.
    expect(arrows).toHaveLength(4);
    for (const arrow of arrows) {
      expect(arrow.getAttribute("role")).toBe("button");
      expect(arrow.getAttribute("aria-expanded")).toBe("true");
      expect(arrow.getAttribute("aria-label")).toBeTruthy();
    }
    toggleHeadingFold(view, from(view.state, 1));
    const folded = view.contentDOM.querySelector(".cm-md-heading-fold.is-folded");
    expect(folded?.getAttribute("aria-expanded")).toBe("false");
  });

  it("redraws the arrow on every fold and unfold, also when nothing else changes (F13)", () => {
    for (const heading of ["## A", "## A  ", "## A ##", "   ## A"]) {
      const view = viewOf(stateOf(`${heading}\nbody\n\n## B\nb`, [headingFoldExtension()]));
      const folded = () => view.contentDOM.querySelectorAll(".cm-md-heading-fold.is-folded").length;
      for (let round = 0; round < 2; round++) {
        expect(toggleHeadingFold(view, 0)).toBe(true);
        expect(folded()).toBe(1);
        expect(toggleHeadingFold(view, 0)).toBe(true);
        expect(folded()).toBe(0);
      }
    }
  });

  it("draws no arrow at a heading inside a list item or a quote, even with text under it (F19)", () => {
    const view = viewOf(stateOf("- item\n  ## in item\n  text in item\n\n> ## quoted\n> text in quote\n\nafter", [headingFoldExtension()]));
    expect(view.contentDOM.querySelectorAll(".cm-md-heading-fold")).toHaveLength(0);
  });

  it("draws nothing for a note without headings", () => {
    const view = viewOf(stateOf("just text\n#tag\n- item", [headingFoldExtension()]));
    expect(view.contentDOM.querySelectorAll(".cm-md-heading-fold")).toHaveLength(0);
  });
});
