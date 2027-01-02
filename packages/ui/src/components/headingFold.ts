import { ensureSyntaxTree, foldable, foldCode, foldEffect, foldedRanges, syntaxTree, unfoldEffect } from "@codemirror/language";
import { EditorState, Prec, type Extension, type Range, type StateEffect } from "@codemirror/state";
import { Decoration, EditorView, keymap, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import i18n from "../i18n";
import { toast } from "../services/toastStore";
import { onCompletedTap } from "./completedTap";
import { frontmatterLinesOf } from "./editorFrontmatter";
import type { SyntaxNode } from "./incrementalBlocks";
import { readAsTextChanged, withoutReadAsText } from "./readAsText";

type Tree = ReturnType<typeof syntaxTree>;

/**
 * Heading sections and the fold arrow at every heading of the live preview
 * (issue #242, both shells). What a heading is comes from the syntax tree,
 * never from a pattern at the start of a line: a `# comment` in a code block,
 * a `---` line that closes the properties block and a `#tag` are no
 * headings, and a heading in a code block does not end a section. Folding
 * hides a section on screen only; the text of the note does not change, and
 * nothing of it is written to the file or kept beyond the open editor.
 *
 * Only a heading at the top level of the note opens a section here — a
 * heading inside a quote, a callout or a list item belongs to that block,
 * which folds as a whole.
 */

/** How long a request for a section may parse to find the line the heading stands on (ms). */
const HEADING_PARSE_MS = 50;
/** How long it may parse further to find where the section ends (ms): a user's tap or key waits that long at most. */
const SECTION_PARSE_MS = 300;

const HEADING_NAME = /^(?:ATX|Setext)Heading([1-6])$/;

/** The level of a heading node, or null for any other node. */
export function headingLevelOf(node: { name: string }): number | null {
  const m = HEADING_NAME.exec(node.name);
  return m ? Number(m[1]) : null;
}

export interface HeadingSection {
  /** The heading node: from its first character to the end of its last line (the underline of a setext heading). */
  heading: { from: number; to: number; level: number };
  /** What a fold hides: from the end of the heading to the end of the section's last block. */
  range: { from: number; to: number };
}

/** The top-level heading that begins on the line `lineFrom` starts, in `tree`, or null. */
function topLevelHeadingOn(state: EditorState, tree: Tree, lineFrom: number): SyntaxNode | null {
  const line = state.doc.lineAt(lineFrom);
  if (tree.length < line.to) return null;
  const node = tree.topNode.childAfter(line.from);
  if (!node || node.from < line.from || node.from > line.to) return null;
  if (headingLevelOf(node.type) === null) return null;
  // The properties block is no part of the text: its closing `---` reads as a setext underline to the parser.
  const frontmatter = frontmatterLinesOf(state);
  if (frontmatter && node.from < frontmatter.end) return null;
  return node;
}

/**
 * The last block of the section `heading` opens, in `tree`: the sibling before
 * the next heading of the same or a higher level. `proven` is false where the
 * tree ends before such a heading and before the end of the note — the
 * section may go on in text the parser has not read yet.
 */
function sectionEnd(state: EditorState, tree: Tree, heading: SyntaxNode, level: number): { last: SyntaxNode; proven: boolean } {
  let last = heading;
  for (;;) {
    const next = last.nextSibling;
    if (!next) return { last, proven: tree.length >= state.doc.length };
    const nextLevel = headingLevelOf(next.type);
    if (nextLevel !== null && nextLevel <= level) return { last, proven: true };
    last = next;
  }
}

/**
 * The section of the heading on the line at `lineFrom`, read from `tree` as
 * it stands — no parse is asked for. "unproven" where the tree ends before
 * the line or before the section's end.
 */
function sectionIn(state: EditorState, tree: Tree, lineFrom: number): HeadingSection | "unproven" | null {
  const line = state.doc.lineAt(lineFrom);
  const heading = topLevelHeadingOn(state, tree, line.from);
  if (!heading) return tree.length < line.to ? "unproven" : null;
  const level = headingLevelOf(heading.type)!;
  const end = sectionEnd(state, tree, heading, level);
  if (!end.proven) return "unproven";
  if (end.last.to <= heading.to) return null;
  return { heading: { from: heading.from, to: heading.to, level }, range: { from: heading.to, to: end.last.to } };
}

/** The line of the last reading per state that came out "unproven" — what the fold key asks after `foldCode` folded nothing. */
const unprovenLine = new WeakMap<EditorState, number>();

/**
 * The section of the heading that begins on the line at `lineFrom`; null where
 * there is no top-level heading or nothing under it; "unproven" where the
 * parser has not read far enough, within the waits above, to say where the
 * section ends (a very large note). An unproven end is no guess: the section
 * is not folded rather than folded short.
 */
export function readHeadingSection(state: EditorState, lineFrom: number): HeadingSection | "unproven" | null {
  const line = state.doc.lineAt(lineFrom);
  const near = ensureSyntaxTree(state, Math.min(state.doc.length, line.to + 1), HEADING_PARSE_MS);
  let section: HeadingSection | "unproven" | null = near ? sectionIn(state, near, line.from) : "unproven";
  if (near && section === "unproven") {
    const whole = ensureSyntaxTree(state, state.doc.length, SECTION_PARSE_MS);
    section = whole ? sectionIn(state, whole, line.from) : "unproven";
  }
  if (section === "unproven") unprovenLine.set(state, line.from);
  return section;
}

/** The section of the heading on the line at `lineFrom`, or null (none, empty, or not proven). */
export function headingSectionAt(state: EditorState, lineFrom: number): HeadingSection | null {
  const section = readHeadingSection(state, lineFrom);
  return section === "unproven" ? null : section;
}

/** The fold of the section `heading` opens, if it is folded now. */
function foldOf(state: EditorState, heading: { to: number }): { from: number; to: number } | null {
  let found: { from: number; to: number } | null = null;
  foldedRanges(state).between(heading.to, heading.to, (from, to) => {
    if (from === heading.to) found = { from, to };
  });
  return found;
}

/**
 * Folds or unfolds the section of the heading on the line at `pos` — the tap
 * on its arrow. Through `foldable`, as the keymap and the block action fold,
 * so the three never disagree on what a section is.
 */
export function toggleHeadingFold(view: EditorView, pos: number): boolean | "unproven" {
  const { state } = view;
  const line = state.doc.lineAt(pos);
  const section = readHeadingSection(state, line.from);
  if (section === "unproven" || section === null) return section ?? false;
  const folded = foldOf(state, section.heading);
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
    return true;
  }
  const range = foldable(state, line.from, line.to);
  if (!range) return false;
  view.dispatch({ effects: foldEffect.of(range) });
  return true;
}

/**
 * Unfolds what hides `from`..`to` (a search hit, a jump's target, a comment's
 * passage). With `ownLine`, also the fold of the heading on the line of `from`:
 * a jump to a folded heading lands on its section open.
 */
export function revealEffects(state: EditorState, from: number, to: number, options: { ownLine?: boolean } = {}): StateEffect<unknown>[] {
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  const seen = new Set<number>();
  const effects: StateEffect<unknown>[] = [];
  const add = (a: number, b: number) => {
    if (seen.has(a)) return;
    seen.add(a);
    effects.push(unfoldEffect.of({ from: a, to: b }));
  };
  foldedRanges(state).between(lo, hi, (a, b) => {
    if (lo === hi ? a < lo && b > lo : a < hi && b > lo) add(a, b);
  });
  if (options.ownLine) {
    // The fold that starts on the target's line, or behind a setext heading's
    // underline. The heading is read only where a fold begins on the next line:
    // a jump into a large note that is folded nowhere near asks the parser for
    // nothing (review 2026-12-31, F2: 244 ms on the first jump without it).
    const line = state.doc.lineAt(lo);
    const next = line.number < state.doc.lines ? state.doc.line(line.number + 1) : null;
    foldedRanges(state).between(line.from, next ? next.to : line.to, (a, b) => {
      if (a >= line.from && a <= line.to) add(a, b);
      else if (next && a >= next.from && a <= next.to && a === setextHeadingEnd(state, line.from)) add(a, b);
    });
  }
  return effects;
}

/** Where the setext heading whose text stands on the line at `lineFrom` ends (its underline), or null. */
function setextHeadingEnd(state: EditorState, lineFrom: number): number | null {
  const line = state.doc.lineAt(lineFrom);
  const tree = ensureSyntaxTree(state, Math.min(state.doc.length, line.to + 1), HEADING_PARSE_MS);
  const heading = tree ? topLevelHeadingOn(state, tree, line.from) : null;
  return heading && heading.name.startsWith("Setext") ? heading.to : null;
}

/** One slice of the reading a waiting fold asks for (ms): the editor answers keys and taps between two slices. */
const WAIT_SLICE_MS = 20;
/** The pause between two slices (ms). */
const WAIT_GAP_MS = 10;
/** How far past the heading the first slice reads; each proven-short reading doubles it. */
const WAIT_FIRST_SPAN = 64 * 1024;

/**
 * A fold asked for where the parser had not yet read to the section's end
 * (review 2026-12-31, F3: a key far down a freshly opened large note folded
 * nothing, silently). It keeps reading in short slices and folds the section
 * once its end is proven — never a range that is not. The heading's line
 * follows edits elsewhere; an edit at its start ends the wait; a fold asked
 * for elsewhere replaces it; where the line turns out to be no heading with a
 * section, nothing happens.
 */
class FoldWaiter {
  private line = -1;
  private span = WAIT_FIRST_SPAN;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(readonly view: EditorView) {}
  update(update: ViewUpdate) {
    if (this.line < 0 || !update.docChanged) return;
    // The heading's line start written at or deleted (its section gone, the note replaced from outside, the
    // heading itself edited): what stands there now is not what was asked for, and nothing waits any more
    // (second review, N1).
    if (update.changes.touchesRange(this.line, Math.min(this.line + 1, update.startState.doc.length))) {
      this.line = -1;
      return;
    }
    this.line = update.changes.mapPos(this.line, -1);
  }
  wait(lineFrom: number) {
    this.line = lineFrom;
    this.span = WAIT_FIRST_SPAN;
    if (this.timer === null) this.timer = setTimeout(this.step, WAIT_GAP_MS);
  }
  private step = () => {
    this.timer = null;
    if (this.line < 0) return;
    const { state } = this.view;
    const line = state.doc.lineAt(Math.min(this.line, state.doc.length));
    const upto = Math.min(state.doc.length, line.to + this.span);
    const tree = ensureSyntaxTree(state, upto, WAIT_SLICE_MS);
    const section = tree ? sectionIn(state, tree, line.from) : "unproven";
    if (section === "unproven") {
      if (tree) this.span *= 2;
      this.timer = setTimeout(this.step, WAIT_GAP_MS);
      return;
    }
    this.line = -1;
    if (!section || foldOf(state, section.heading)) return;
    const range = foldable(state, line.from, line.to);
    if (range) this.view.dispatch({ effects: foldEffect.of(range) });
  };
  destroy() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.line = -1;
  }
}

const foldWaiter = ViewPlugin.fromClass(FoldWaiter);

/** Could the line be a heading's text — a `#` start, or a setext underline under it? Only whether to say anything; what a heading is, the tree decides. */
function mayBeHeadingLine(state: EditorState, lineFrom: number): boolean {
  const line = state.doc.lineAt(lineFrom);
  if (/^ {0,3}#{1,6}(?:[ \t]|$)/.test(line.text)) return true;
  return line.number < state.doc.lines && /^ {0,3}(?:=+|-+)[ \t]*$/.test(state.doc.line(line.number + 1).text);
}

/** Fold the section on the line at `lineFrom` once it is read, and say so. */
function foldOnceRead(view: EditorView, lineFrom: number, announce: boolean): void {
  view.plugin(foldWaiter)?.wait(lineFrom);
  if (announce) toast.info(i18n.t("editor.foldNotReady"));
}

/**
 * The fold key (Ctrl-Shift-[, on macOS Cmd-Alt-[): CodeMirror's `foldCode`
 * first; where it folded nothing because a heading's section is not read yet,
 * the fold waits for the reading instead of failing silently.
 */
export function foldWithWait(view: EditorView): boolean {
  if (foldCode(view)) return true;
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  if (unprovenLine.get(view.state) !== line.from) return false;
  foldOnceRead(view, line.from, mayBeHeadingLine(view.state, line.from));
  return true;
}

/** What the fold key needs beside the fold services: the binding ahead of CodeMirror's, and the waiter. */
export const waitingFold: Extension = [
  Prec.high(keymap.of([{ key: "Ctrl-Shift-[", mac: "Cmd-Alt-[", run: foldWithWait }])),
  foldWaiter,
];

/**
 * A search that selects a hit inside a fold opens the fold (both shells use
 * CodeMirror's search panel). CodeMirror opens a fold only when the caret
 * lands strictly inside it; a hit that ends where the fold ends stayed hidden.
 */
export const revealSearchHits = EditorState.transactionExtender.of((tr) => {
  if (!tr.selection || !tr.isUserEvent("select.search")) return null;
  const effects: StateEffect<unknown>[] = [];
  for (const range of tr.selection.ranges) effects.push(...revealEffects(tr.startState, range.from, range.to));
  return effects.length > 0 ? { effects } : null;
});

const CHEVRON_PATH = "m6 9 6 6 6-6";

const arrowTapCleanup = new WeakMap<HTMLElement, () => void>();

/** The fold arrow at the end of a heading's first line. */
class HeadingFoldWidget extends WidgetType {
  constructor(readonly folded: boolean) { super(); }
  eq(other: HeadingFoldWidget) { return other.folded === this.folded; }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.className = this.folded ? "cm-md-heading-fold is-folded" : "cm-md-heading-fold";
    span.setAttribute("role", "button");
    span.setAttribute("aria-expanded", this.folded ? "false" : "true");
    span.setAttribute("aria-label", i18n.t(this.folded ? "editor.unfoldSection" : "editor.foldSection"));
    span.dataset.tip = i18n.t(this.folded ? "editor.unfoldSection" : "editor.foldSection");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", CHEVRON_PATH);
    svg.appendChild(path);
    span.appendChild(svg);
    arrowTapCleanup.set(span, onCompletedTap(span, () => {
      // Where the parser has not reached the section's end yet, it says so, keeps reading and folds once the end is proven.
      const at = view.posAtDOM(span);
      if (toggleHeadingFold(view, at) === "unproven") foldOnceRead(view, view.state.doc.lineAt(at).from, true);
    }));
    return span;
  }
  ignoreEvent() { return true; }
  destroy(dom: HTMLElement) { arrowTapCleanup.get(dom)?.(); arrowTapCleanup.delete(dom); }
}

const OPEN = Decoration.widget({ widget: new HeadingFoldWidget(false), side: 1 });
const CLOSED = Decoration.widget({ widget: new HeadingFoldWidget(true), side: 1 });

/**
 * Whether the heading has something under it, read from the tree as it
 * stands — no parse is asked for while drawing. Where the tree ends right
 * behind the heading, the section may go on: the arrow is drawn, and the tap
 * decides (`headingSectionAt`).
 */
function mayHaveSection(state: EditorState, tree: Tree, heading: SyntaxNode, level: number): boolean {
  const next = heading.nextSibling;
  if (!next) return tree.length < state.doc.length;
  const nextLevel = headingLevelOf(next.type);
  return nextLevel === null || nextLevel > level;
}

function arrows(view: EditorView): DecorationSet {
  const { state } = view;
  const tree = syntaxTree(state);
  const frontmatterEnd = frontmatterLinesOf(state)?.end ?? 0;
  const decos: Range<Decoration>[] = [];
  for (const { from, to } of view.visibleRanges) {
    for (let node = tree.topNode.childAfter(from); node && node.from <= to; node = node.nextSibling) {
      const level = headingLevelOf(node.type);
      if (level === null || node.from < frontmatterEnd) continue;
      if (!mayHaveSection(state, tree, node, level)) continue;
      const at = state.doc.lineAt(node.from).to;
      decos.push((foldOf(state, node) ? CLOSED : OPEN).range(at));
    }
  }
  return withoutReadAsText(state, Decoration.set(decos, true));
}

/** The fold arrows of the live preview (both shells; source mode has the keymap only). */
export const headingFoldArrows = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = arrows(view); }
    update(update: ViewUpdate) {
      if (
        update.docChanged || update.viewportChanged
        || syntaxTree(update.startState) !== syntaxTree(update.state)
        || foldedRanges(update.startState) !== foldedRanges(update.state)
        || update.transactions.some(readAsTextChanged)
      ) this.decorations = arrows(update.view);
    }
  },
  { decorations: (v) => v.decorations },
);

export function headingFoldExtension(): Extension {
  return [headingFoldArrows];
}
