// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown } from "@codemirror/lang-markdown";
import { ensureSyntaxTree, foldable, foldedRanges } from "@codemirror/language";
import { markdownFolding } from "@plainva/ui";
import { foldWithWait, headingFoldExtension } from "../../../../packages/ui/src/components/headingFold";
import { toast } from "../../../../packages/ui/src/services/toastStore";
import { coreSlowdown } from "../../../../packages/core/test/helpers/timeBudget";

/**
 * The waiting fold in a very large, freshly opened note (#242, second review
 * of the fold arrows, N1 and N4; both shells share the editor session): a
 * section longer than the first slice the waiter reads folds exactly to its
 * proven end; the editor answers between two slices; a tap on the arrow
 * waits like the key; a heading that goes while the fold waits is not
 * replaced by whatever stands there then.
 */

const views: EditorView[] = [];
const viewOf = (text: string, extensions: unknown[] = []) => {
  const view = new EditorView({ state: EditorState.create({ doc: text, extensions: [markdown(), markdownFolding(), ...(extensions as never[])] }), parent: document.body.appendChild(document.createElement("div")) });
  views.push(view);
  return view;
};
afterEach(() => { while (views.length) views.pop()!.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); });

const lineText = (i: number) => `Line ${i} of a very large note, with **bold** text and a [[link]] here.`;
/** `total` characters (2M by default); at 80 % a "## Long" section of `longChars` with a "### Sub" every 40 lines, then more "## Part" sections. */
const noteWithLongSection = (longChars: number, total = 2_000_000) => {
  const out: string[] = [];
  let len = 0;
  let i = 0;
  const push = (s: string) => { out.push(s); len += s.length + 1; };
  while (len < total * 0.8) { push(i % 40 === 0 ? `## Part ${i}` : lineText(i)); i++; }
  const longLine = out.length + 1;
  push("## Long");
  const start = len;
  while (len - start < longChars) { push(i % 40 === 0 ? `### Sub ${i}` : lineText(i)); i++; }
  while (len < total) { push(i % 40 === 0 ? `## Part ${i}` : lineText(i)); i++; }
  const subs = out.map((s, k) => (k + 1 > longLine && s.startsWith("### Sub") ? k + 1 : -1)).filter((k) => k > 0);
  return { text: out.join("\n"), longLine, subLine: subs[3]! };
};
const folds = (view: EditorView) => {
  const out: Array<[number, number]> = [];
  foldedRanges(view.state).between(0, view.state.doc.length, (a, b) => { out.push([a, b]); });
  return out;
};
/** The fold of the line, read in a copy with the whole note parsed. */
const provenFold = (state: EditorState, lineFrom: number): [number, number] | null => {
  const copy = EditorState.create({ doc: state.doc, extensions: [markdown(), markdownFolding()] });
  ensureSyntaxTree(copy, copy.doc.length, 120_000);
  const line = copy.doc.lineAt(lineFrom);
  const range = foldable(copy, line.from, line.to);
  return range ? [range.from, range.to] : null;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("a section longer than the first slice (64 000 characters)", () => {
  for (const which of ["long", "sub"] as const) {
    it(`folds its whole proven range, never short of it: the ${which === "long" ? "## heading" : "### heading inside it"}`, async () => {
      vi.spyOn(toast, "info").mockImplementation(() => 0);
      const note = noteWithLongSection(100_000);
      const view = viewOf(note.text);
      const line = view.state.doc.line(which === "long" ? note.longLine : note.subLine);
      expect(line.text.startsWith(which === "long" ? "## Long" : "### Sub")).toBe(true);
      view.dispatch({ selection: EditorSelection.cursor(line.from) });
      const proven = provenFold(view.state, line.from);
      expect(proven).not.toBeNull();
      if (which === "long") expect(proven![1] - proven![0]).toBeGreaterThan(64 * 1024);
      expect(foldWithWait(view)).toBe(true);
      // every fold seen while it reads is the proven one
      const seen: Array<Array<[number, number]>> = [];
      await vi.waitFor(() => { const now = folds(view); if (now.length) seen.push(now); expect(now).toHaveLength(1); }, { timeout: 60_000, interval: 5 });
      expect(seen[0]).toEqual([proven]);
      expect(folds(view)).toEqual([proven]);
    }, 90_000);
  }

  it("answers between two slices: at most one gap in the main thread over 100 ms on the reference core", async () => {
    vi.spyOn(toast, "info").mockImplementation(() => 0);
    const note = noteWithLongSection(300_000, 6_000_000);
    const view = viewOf(note.text);
    view.dispatch({ selection: EditorSelection.cursor(view.state.doc.line(note.longLine).from) });
    expect(foldWithWait(view)).toBe(true);
    const gaps: number[] = [];
    let last = performance.now();
    const beat = setInterval(() => { const now = performance.now(); gaps.push(now - last); last = now; }, 2);
    try {
      await vi.waitFor(() => expect(folds(view)).toHaveLength(1), { timeout: 60_000, interval: 20 });
    } finally {
      clearInterval(beat);
    }
    // A slice reads for 20 ms: the widest gap measured was 53 ms. With 400 ms slices (review round 2, W6) five
    // gaps of 179 to 403 ms. The bound is 100 ms on the reference core, scaled to the core the test runs on
    // (helpers/timeBudget.ts); one gap over it is allowed for a machine that stalls once.
    const bound = 100 * coreSlowdown();
    const long = gaps.filter((gap) => gap > bound).map(Math.round);
    expect(long.length, `gaps over ${Math.round(bound)} ms: ${JSON.stringify(long)}`).toBeLessThanOrEqual(1);
  }, 90_000);
});

describe("the arrow far down a large note waits like the key", () => {
  it("a tap on the arrow of a heading whose section is not read yet says so and folds once it is", async () => {
    const info = vi.spyOn(toast, "info").mockImplementation(() => 0);
    // the heading stands on the first line, its section runs over the whole note: drawn at once, its end not read yet
    // 6 000 lines (430 000 characters): from 3 000 lines on, the end is not read when the tap comes
    const body = Array.from({ length: 6_000 }, (_, i) => lineText(i)).join("\n");
    const view = viewOf(`## Top\n${body}`, [headingFoldExtension()]);
    const arrow = view.contentDOM.querySelector<HTMLElement>(".cm-md-heading-fold");
    expect(arrow).not.toBeNull();
    const pointer = (type: string) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: 1, clientY: 1 });
      Object.defineProperty(event, "pointerId", { value: 1 });
      Object.defineProperty(event, "isPrimary", { value: true });
      return event;
    };
    arrow!.dispatchEvent(pointer("pointerdown"));
    arrow!.dispatchEvent(pointer("pointerup"));
    const proven = provenFold(view.state, 0);
    expect(folds(view)).toEqual([]);
    expect(info).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(folds(view)).toHaveLength(1), { timeout: 20_000, interval: 20 });
    expect(folds(view)).toEqual([proven]);
  }, 40_000);
});

describe("a heading that goes while the fold waits (N1)", () => {
  const waitingOn = async (edit: (view: EditorView, heading: { from: number; to: number }) => void) => {
    vi.spyOn(toast, "info").mockImplementation(() => 0);
    const note = noteWithLongSection(300_000);
    const view = viewOf(note.text);
    const line = view.state.doc.line(note.longLine);
    view.dispatch({ selection: EditorSelection.cursor(line.from) });
    expect(foldWithWait(view)).toBe(true);
    expect(folds(view)).toEqual([]);
    edit(view, line);
    // let the parser reach the end, then give the waiter time for its next slices
    ensureSyntaxTree(view.state, view.state.doc.length, 120_000);
    await sleep(300);
    return view;
  };

  it("its whole section deleted: the heading that now stands there is not folded", async () => {
    const view = await waitingOn((v, heading) => {
      const next = v.state.doc.toString().indexOf("\n## Part", heading.to) + 1;
      v.dispatch({ changes: { from: heading.from, to: next }, userEvent: "delete" });
    });
    expect(folds(view)).toEqual([]);
  }, 90_000);

  it("the note replaced from outside: nothing is folded", async () => {
    const view = await waitingOn((v) => {
      const text = v.state.doc.toString();
      v.dispatch({ changes: { from: 0, to: text.length, insert: text.replace("## Long", "## Renamed") } });
    });
    expect(folds(view)).toEqual([]);
  }, 90_000);

  it("a level added at the start of its line (## becomes ###): the heading it waited for is gone, nothing is folded (D41)", async () => {
    const view = await waitingOn((v, heading) => v.dispatch({ changes: { from: heading.from, insert: "#" }, userEvent: "input.type" }));
    expect(view.state.doc.toString()).toContain("\n### Long\n");
    expect(folds(view)).toEqual([]);
  }, 90_000);

  it("typed above it, the heading still folds", async () => {
    const view = await waitingOn((v) => v.dispatch({ changes: { from: 0, insert: "typed\n" }, userEvent: "input.type" }));
    await vi.waitFor(() => expect(folds(view)).toHaveLength(1), { timeout: 30_000, interval: 20 });
    expect(view.state.doc.lineAt(folds(view)[0]![0]).text).toBe("## Long");
  }, 90_000);
});

describe("the comment jump on the desktop opens a folded passage", () => {
  it("goes through showAndCenter, which opens the fold before it scrolls", () => {
    const source = readFileSync(resolve(__dirname, "Editor.tsx"), "utf8");
    const start = source.indexOf("const selectCommentFromColumn = useCallback(");
    expect(start).toBeGreaterThan(0);
    const body = source.slice(start, source.indexOf("}, [", start));
    const editorBranch = body.slice(body.indexOf("const resolution"));
    expect(editorBranch).toContain("showAndCenter(view,");
    expect(editorBranch).not.toMatch(/scrollIntoView\(/);
  });
});
