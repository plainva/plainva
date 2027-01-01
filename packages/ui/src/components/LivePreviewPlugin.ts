import { readAsTextChanged, withoutReadAsText } from "./readAsText";
import { Decoration, ViewPlugin, EditorView, ViewUpdate, DecorationSet, WidgetType } from "@codemirror/view";
import { Range, StateField, EditorState, Extension, EditorSelection, Facet, type Text } from "@codemirror/state";
import { ensureSyntaxTree, language, syntaxTree } from "@codemirror/language";
import { parseCalloutMarker, calloutColorKey, calloutColor, calloutIconPath, calloutLineClass } from "./callouts";
import { ABOVE_LIMIT, setCell, tableSourceLines, type TableModel, type TableAlign } from "./tableModel";
import { findCellLines, type CellLines, type TableLength } from "./tableCellCarry";
import { lineBelow, linesAbove, tableContainersAt, tableInRange, type SyntaxTree } from "./tableContainers";
import { tableProofAt, tableReadingsChangedTo, tableReadingsField } from "./tableProof";
import { editTextToTableCell, fitFieldHeight, tableCellToEditText } from "../lib/growingField";
import { renderInlineMarkdown, type InlineLinkHandlers } from "../lib/inlineMarkdown";
import { formatRelativeDate, DATE_TOKEN_RE } from "../services/dynamicDate";
import { isEditorInteractive } from "./editorInteractive";
import { openCellFieldsOf, pendingCellCarriesOf } from "./tableCellsOwed";
import { anchorFramesAt, anchorFramesSignature, decorateAnchorTarget, hasAnchorHighlightChange, type AnchorFrame } from "./anchorHighlight";
import i18n from "../i18n";
import { toast } from "../services/toastStore";
import { logDiagnostic } from "../services/diagnosticsLog";
import { isAnchorMarkerText } from "./anchorMarkerHide";
import { listDepthAt, listItemTextStart } from "./listIndent";
import { editorLineDirection } from "./textDirectionExtension";
import { textDirectionOf, type TextDirection } from "../lib/textDirection";
import { spellcheckAttr } from "../lib/spellcheck";
import { onCompletedTap } from "./completedTap";
import { BLOCK_ID_MARKER, scanTasks, setChecklistTaskDone } from "@plainva/core";
import { minimalDocChange } from "../lib/textDiff";
import { isLineFolded, listFoldRange, toggleFoldAtLine } from "./foldingExtension";
import { frontmatterLines, frontmatterLinesOf } from "./editorFrontmatter";
import { blockDecorationsFromScratch, incrementalBlockField, nodeScopedDiscovery, selectionTouches, walkSubtree, type BlockEntry, type BlockFieldConfig, type BlockKind, type BlockRescan } from "./incrementalBlocks";
import { pasteIntoField } from "./editorClipboard";

const HIDE = Decoration.replace({});
/** The info string of a fenced code block ("js"), shown as the block's label. */
const CODE_INFO = Decoration.mark({ class: "cm-md-codeinfo" });
/** A block id (` ^id`) at the end of a paragraph, faint (B6). */
const BLOCK_ID = Decoration.mark({ class: "cm-md-block-id" });

/** The line class of line `ln` of a code block running from `first` to `last`. */
export function codeBlockLineClass(ln: number, first: number, last: number): string {
  let cls = "cm-md-codeblock";
  if (ln === first) cls += " cm-md-codeblock--first";
  if (ln === last) cls += " cm-md-codeblock--last";
  return cls;
}

/** Link handlers for rendered table-cell content (wiki links, external URLs).
 *  Provided by the editor; widgets read them via `view.state.facet(...)`. */
export const tableLinkHandlers = Facet.define<InlineLinkHandlers, InlineLinkHandlers>({
  combine: (values) => values[0] ?? {},
});

function buildFrontmatterDeco(state: EditorState, hide: boolean): DecorationSet {
  const decos = [];
  const block = frontmatterLines(state.doc);
  if (block) {
    if (hide) {
      // From the very start: a byte order mark in front of the fence goes with the block.
      decos.push(Decoration.replace({ block: true }).range(0, block.end));
    } else {
      // Apply line decoration to reset styles in Source Mode
      for (let i = 1; i <= block.closeLine; i++) {
        decos.push(Decoration.line({ class: "cm-frontmatter" }).range(state.doc.line(i).from));
      }
    }
  }
  return Decoration.set(decos, true);
}

export function frontmatterStateField(isLive: boolean) {
  return StateField.define<DecorationSet>({
    create(state) {
      return buildFrontmatterDeco(state, isLive);
    },
    update(value, tr) {
      if (tr.docChanged) {
        return buildFrontmatterDeco(tr.state, isLive);
      }
      return value;
    },
    provide: f => EditorView.decorations.from(f)
  });
}

export function frontmatterProtectPlugin(isLive: boolean): Extension {
  if (!isLive) return [];
  return EditorState.transactionFilter.of(tr => {
    // Asked on every transaction, also one that only moves the caret: the
    // answer is kept per document (editorFrontmatter.ts).
    const frontmatterEnd = frontmatterLines(tr.startState.doc)?.end ?? 0;

    if (frontmatterEnd > 0) {
      // Reject any user-initiated document changes inside the frontmatter
      if (tr.docChanged && (tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("paste") || tr.isUserEvent("undo") || tr.isUserEvent("redo"))) {
        let invalidChange = false;
        tr.changes.iterChanges((fromA) => {
          if (fromA < frontmatterEnd) {
            invalidChange = true;
          }
        });
        if (invalidChange) {
          return []; // Reject transaction completely
        }
      }

      // Force selection out of frontmatter
      if (tr.selection) {
        let selectionAdjusted = false;
        const newRanges = tr.selection.ranges.map(range => {
          if (range.head < frontmatterEnd || range.anchor < frontmatterEnd) {
            selectionAdjusted = true;
            const head = Math.max(range.head, frontmatterEnd);
            const anchor = Math.max(range.anchor, frontmatterEnd);
            return EditorSelection.range(anchor, head);
          }
          return range;
        });
        if (selectionAdjusted) {
          return [tr, { selection: EditorSelection.create(newRanges, tr.selection.mainIndex) }];
        }
      }
    }
    return tr;
  });
}

export function frontmatterHidePlugin(isLive: boolean): Extension {
  return [frontmatterStateField(isLive), frontmatterProtectPlugin(isLive)];
}

/**
 * Bullet glyph per nesting level (feedback round 2026-09-01, T8b): disc,
 * circle, square — then again, the way the read view's native `<ul>` and
 * Obsidian do it. Purely visual: the source keeps its `-`, `*` or `+`.
 */
export const BULLET_GLYPHS = ["•", "◦", "▪"] as const;
export function bulletGlyphForDepth(depth: number): string {
  const level = Math.max(1, depth);
  return BULLET_GLYPHS[(level - 1) % BULLET_GLYPHS.length];
}

/**
 * The bullet doubles as the fold control of a list item that has nested
 * lines (feedback round 2026-09-01, T8c / E11): a tap target where there is
 * something to fold, nothing where there is not. The phone has no fold
 * keymap and no gutter, so this is the only way folding is reachable there;
 * the desktop gets the same click on top of Ctrl/Cmd-Shift-[ and ].
 */
const bulletTapCleanup = new WeakMap<HTMLElement, () => void>();
class BulletWidget extends WidgetType {
  constructor(readonly glyph: string, readonly foldable: boolean, readonly folded: boolean) { super(); }
  eq(other: BulletWidget) { return other.glyph === this.glyph && other.foldable === this.foldable && other.folded === this.folded; }
  toDOM(view: EditorView) {
    const span = document.createElement("span");
    span.textContent = this.glyph;
    span.className = this.foldable ? (this.folded ? "cm-md-bullet cm-md-bullet--foldable is-folded" : "cm-md-bullet cm-md-bullet--foldable") : "cm-md-bullet";
    if (this.foldable) {
      span.setAttribute("role", "button");
      span.setAttribute("aria-expanded", this.folded ? "false" : "true");
      bulletTapCleanup.set(span, onCompletedTap(span, () => {
        const pos = view.posAtDOM(span);
        toggleFoldAtLine(view, pos);
      }));
    }
    return span;
  }
  ignoreEvent() { return !this.foldable; }
  destroy(dom: HTMLElement) { bulletTapCleanup.get(dom)?.(); bulletTapCleanup.delete(dom); }
}
const bulletDecos = new Map<string, Decoration>();
function bulletDecoFor(depth: number, foldable = false, folded = false): Decoration {
  const glyph = bulletGlyphForDepth(depth);
  const key = `${glyph}${foldable ? "|f" : ""}${folded ? "|c" : ""}`;
  let deco = bulletDecos.get(key);
  if (!deco) {
    deco = Decoration.replace({ widget: new BulletWidget(glyph, foldable, folded) });
    bulletDecos.set(key, deco);
  }
  return deco;
}

// Interactive task checkbox. Clicking toggles the source character between
// " " and "x" at the recorded document position.
class TaskWidget extends WidgetType {
  /**
   * `state` is for the two boxes the Markdown parser does not know (E12): `[/]`
   * in progress draws the native "indeterminate" dash, `[-]` cancelled a ticked
   * box on a muted line. A click still only moves between open and done — it
   * completes what is in progress and reopens what was cancelled.
   */
  constructor(readonly checked: boolean, readonly pos: number, readonly state: "progress" | "cancelled" | null = null) { super(); }
  eq(other: TaskWidget) { return other.checked === this.checked && other.pos === this.pos && other.state === this.state; }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = this.checked;
    box.indeterminate = this.state === "progress";
    box.className = this.state ? `cm-md-task cm-md-task--${this.state}` : "cm-md-task";
    if (this.state) box.dataset.taskState = this.state;
    const toggle = () => {
      const raw = view.state.doc.toString(), line = view.state.doc.lineAt(this.pos);
      const task = scanTasks(raw).find(value => value.line === line.number - 1);
      if (!task) return;
      const result = setChecklistTaskDone(raw, task.ordinal, !this.checked);
      const change = minimalDocChange(raw, result.content);
      if (change) view.dispatch({ changes: change, userEvent: "input.task" });
    };
    // The box sits in a span that only widens where a finger taps it (the
    // touch density's hit area, wish 2026-10-19). A tap on that padding
    // toggles the task itself: a label would focus the box and take the
    // focus - and the keyboard - away from the editor.
    const hit = document.createElement("span");
    hit.className = "cm-md-task-hit";
    hit.addEventListener("mousedown", (e) => e.preventDefault());
    hit.addEventListener("click", (e) => {
      if (e.target === box) return;
      e.preventDefault();
      toggle();
    });
    hit.appendChild(box);
    box.addEventListener("mousedown", (e) => e.preventDefault());
    box.addEventListener("click", (e) => {
      e.preventDefault();
      toggle();
    });
    return hit;
  }
  ignoreEvent() { return false; }
}

const SVG_NS = "http://www.w3.org/2000/svg";

// Colored type icon shown at the start of a callout header (Obsidian-style),
// replacing the raw "[!type]" marker in live mode.
class CalloutIconWidget extends WidgetType {
  constructor(readonly type: string) { super(); }
  eq(other: CalloutIconWidget) { return other.type === this.type; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-callout-icon";
    span.style.color = calloutColor(this.type);
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "2");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = calloutIconPath(this.type); // static, trusted markup
    span.appendChild(svg);
    return span;
  }
}

// Renders an `@YYYY-MM-DD` token as a relative date chip (Heute/Morgen/… or the
// full date), recomputed each render against the current day (#4 dynamic dates).
class DateChipWidget extends WidgetType {
  constructor(readonly iso: string) { super(); }
  eq(other: DateChipWidget) { return other.iso === this.iso; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-date-chip";
    const locale = (i18n.language || "de").slice(0, 2);
    span.textContent = formatRelativeDate(this.iso, new Date(), locale);
    span.title = this.iso;
    return span;
  }
}

/** The code of a fenced block (the lines between the fences) as the reading view's copy button gives it. */
export function fencedCodeText(state: EditorState, startLine: number, endLine: number): string {
  const lastLine = state.doc.line(endLine);
  const closed = endLine > startLine && /^\s*(`{3,}|~{3,})\s*$/.test(lastLine.text);
  const lastCode = closed ? endLine - 1 : endLine;
  if (lastCode <= startLine) return "";
  return state.sliceDoc(state.doc.line(startLine + 1).from, state.doc.line(lastCode).to);
}

const COPY_PATHS: ReadonlyArray<readonly [string, Record<string, string>]> = [
  ["rect", { x: "9", y: "9", width: "13", height: "13", rx: "2", ry: "2" }],
  ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
];
const CHECK_PATHS: ReadonlyArray<readonly [string, Record<string, string>]> = [["path", { d: "M20 6 9 17l-5-5" }]];

function copyIcon(paths: ReadonlyArray<readonly [string, Record<string, string>]>): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  for (const [tag, attrs] of paths) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

/**
 * The one-click copy button on the card of a fenced code block, as the reading
 * view's block has it (both shells: a tap or a click copies the code, not the
 * fences). It sits at the end of the fence line; on a phone the hit area grows
 * to --touch-sm without growing the line (tokens.css --md-copy-hit).
 */
export class CodeCopyWidget extends WidgetType {
  constructor(readonly code: string) { super(); }
  eq(other: CodeCopyWidget) { return other.code === this.code; }
  ignoreEvent() { return true; }
  toDOM() {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "cm-md-codecopy";
    const label = i18n.t("editor.codeCopy");
    btn.setAttribute("aria-label", label);
    btn.title = label;
    btn.appendChild(copyIcon(COPY_PATHS));
    // The caret stays where it is: pressing the button is no click into the note.
    let resetTimer: ReturnType<typeof setTimeout> | null = null;
    btn.addEventListener("mousedown", (e) => e.preventDefault());
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!navigator.clipboard?.writeText) {
        toast.error(i18n.t("editor.codeCopyFailed"));
        return;
      }
      navigator.clipboard.writeText(this.code).then(
        () => {
          btn.classList.add("is-copied");
          const done = i18n.t("editor.codeCopied");
          btn.setAttribute("aria-label", done);
          btn.title = done;
          btn.replaceChildren(copyIcon(CHECK_PATHS));
          if (resetTimer !== null) clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            resetTimer = null;
            btn.classList.remove("is-copied");
            btn.setAttribute("aria-label", label);
            btn.title = label;
            btn.replaceChildren(copyIcon(COPY_PATHS));
          }, 1200);
        },
        () => toast.error(i18n.t("editor.codeCopyFailed")),
      );
    });
    return btn;
  }
}

// Capitalized type name shown as the header when a callout has no custom title.
class CalloutLabelWidget extends WidgetType {
  constructor(readonly type: string) { super(); }
  eq(other: CalloutLabelWidget) { return other.type === this.type; }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-callout-label";
    span.style.color = calloutColor(this.type);
    span.textContent = this.type.charAt(0).toUpperCase() + this.type.slice(1);
    return span;
  }
}

/**
 * The lines whose Markdown source shows: those the selection touches, while
 * the note is being edited — none in read mode (GitHub issue 118). A long
 * press in read mode selects text, and the table it stood in turned into its
 * source; so did an embed, a picture or a diagram whose line the selection
 * reached. Every live widget that steps aside for the caret asks this.
 */
export function revealedLineSet(state: EditorState): Set<number> {
  return isEditorInteractive(state) ? activeLineSet(state) : new Set<number>();
}

/** True when the selection reveals the source of [from, to] (see `revealedLineSet`). */
export function revealsRange(state: EditorState, from: number, to: number): boolean {
  return isEditorInteractive(state) && state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/** True when a transaction turns read mode into editing or back: what the caret reveals changes. */
export function interactivityChanged(before: EditorState, after: EditorState): boolean {
  return isEditorInteractive(before) !== isEditorInteractive(after);
}

// Lines (1-based) touched by the selection — their raw markdown stays visible.
export function activeLineSet(state: EditorState): Set<number> {
  const set = new Set<number>();
  for (const r of state.selection.ranges) {
    const s = state.doc.lineAt(r.from).number;
    const e = state.doc.lineAt(r.to).number;
    for (let i = s; i <= e; i++) set.add(i);
  }
  return set;
}

// A column without an alignment starts where its cell's text starts (issue
// issue 111): left in a left-to-right cell, right in a right-to-left one. `:---`
// and `---:` stay what the author wrote.
function alignToCss(a: TableAlign): "left" | "center" | "right" | "start" {
  return a === "center" ? "center" : a === "right" ? "right" : a === "left" ? "left" : "start";
}

// Replace the table's source range [from, to] with the model, written in place
// (`serializeTableInPlace`: unchanged lines stay, the indentation is kept).
// No `selection` is set so the caret stays outside the table and the widget
// keeps rendering (a caret inside the range would flip it back to raw markdown).
// False, and nothing written, where the range is no longer a table that can be
// written in place (`serializeTableInPlace` refuses, F3).
function replaceTableRange(view: EditorView, from: number, to: number, model: TableModel, tree?: SyntaxTree): boolean {
  const safeTo = Math.min(to, view.state.doc.length);
  const text = tableInRange(view.state, from, safeTo, tree).write(model);
  if (text === null) return false;
  view.dispatch({ changes: { from, to: safeTo, insert: text }, userEvent: "input" });
  return true;
}

// Renders a GFM table as a real <table>. Clicking a cell opens a native field
// in place; committing on blur / Enter rewrites the canonical GFM source.
// Right-clicking a cell opens the row/column context menu (handled in
// Editor.tsx via a window event). The raw markdown stays reachable through
// Source mode.
//
// A native form field is used (not contenteditable on the cell): the table
// lives inside CodeMirror's editable contentDOM, and a contenteditable cell
// would route keystrokes through CM's beforeinput handler and overwrite the
// document. A form field has its own input model, so combined with
// ignoreEvent / ignoreMutation CodeMirror stays entirely out of the cell.
//
// The field is a <textarea> that is as tall as its text (issue 118): the cell
// wraps while it is read, and a one-line <input> showed a long cell through a
// keyhole while it was edited. Shift+Enter adds a line break, written to the
// source as `<br>` — the only way a GFM cell can hold one, and what the cell
// display has rendered all along.
/** The open cell field of a drawn table, by the table's DOM: its take-down. */
const openCellFields = new WeakMap<HTMLElement, () => void>();

/**
 * The update CodeMirror is applying right now, per view: a table drawn anew
 * gives up its field while the update runs, and the text before that update
 * is where the field's cell was. Plugins see an update before its DOM does.
 * The generation counts the plugin's lives: `setState` (another note given to
 * the editor, no update) builds the view's plugins anew.
 */
const currentUpdate = new WeakMap<EditorView, { before: Text; state: EditorState }>();
const generations = new WeakMap<EditorView, number>();
/**
 * The carrying over that waits for the tree to reach its table, one per
 * editor: it runs again after the editor's next update (the tree moving on is
 * one), or after a short while where none comes (the editor stops parsing
 * ahead of the view). A field carried over later replaces it: the waiting one
 * then writes nothing and holds what was typed, so no cell gets two texts
 * and none is lost unseen.
 */
const waitingCarry = new WeakMap<EditorView, { run: () => void; giveUp: () => void }>();
/**
 * How long a carrying over waits for the tree, in all (real time, not the
 * clock a parse slice reads): past it, what was typed is held in the notice,
 * never kept unseen (review of the table stack, 25.12., H1).
 */
const CARRY_WAIT_MS = 10_000;
/** The parse work one attempt of a carrying over may take, per state: the first, then each one waiting. */
const CARRY_TREE_BUDGET_MS = 200;
const CARRY_WAIT_TREE_BUDGET_MS = 100;
/** The parse work a carrying over may take when the note is left and it cannot wait (`leaveTableCells`). */
const CARRY_SETTLE_TREE_BUDGET_MS = 3_000;
const currentUpdateTracker = ViewPlugin.define((view) => {
  generations.set(view, (generations.get(view) ?? 0) + 1);
  return {
    update(update: ViewUpdate) {
      currentUpdate.set(update.view, { before: update.startState.doc, state: update.state });
      const waiting = waitingCarry.get(update.view);
      // Not inside the update: a carrying over may write.
      if (waiting) queueMicrotask(waiting.run);
    },
    // The editor is taken down, or given another note (`setState` builds the
    // plugins anew): a carrying over still waiting holds what was typed.
    destroy() {
      replaceWaitingCarry(view);
    },
  };
});

/**
 * Runs `attempt` again once the editor moved on (`waitingCarry`); `giveUp`
 * where a later one replaces it. One waits per editor: the attempt has
 * already replaced one waiting before it (two carried over in one round,
 * review of 25.12., F-B1).
 */
function waitForTheTree(view: EditorView, attempt: () => void, giveUp: () => void) {
  logDiagnostic("editor", "table cell carrying over waits for the tree");
  let done = false;
  const entry = {
    run: () => {
      if (done || waitingCarry.get(view) !== entry) return;
      done = true;
      waitingCarry.delete(view);
      attempt();
    },
    giveUp: () => {
      if (done) return;
      done = true;
      giveUp();
    },
  };
  waitingCarry.set(view, entry);
  setTimeout(entry.run, 50);
}

/** The waiting carrying over of `view`, if any, replaced by a later one: it writes nothing and holds its text. */
function replaceWaitingCarry(view: EditorView) {
  const older = waitingCarry.get(view);
  if (!older) return;
  waitingCarry.delete(view);
  older.giveUp();
}

/** What an open cell field holds when its table is drawn anew. */
interface CarriedCell {
  text: string;
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
  /**
   * The cell's raw value when its field was first opened — kept across every
   * time the field is carried over. Whether the cell changed elsewhere, and
   * what the fallback without focus may write over, are measured against it
   * (review of 07.12., rules 2 and 4).
   */
  opening: string;
  /**
   * The cell's raw value under the field when it was taken down: the value of
   * the latest opening, set anew at every carrying over. What was typed is
   * measured against it, by the field and by the carrying over (rule 1;
   * round 4, F6: after notice (a) the old value typed back is typed).
   */
  shown: string;
}

/** A cell field opened in a drawn table, and its way out. */
interface OpenedCell {
  input: HTMLTextAreaElement;
  finish: (save: boolean) => void;
  /** Whether the field went with its table drawn anew: a carrying over of its own has what it holds. */
  handedOver: () => boolean;
}

/** The way into a cell of a drawn table, by the table's DOM. */
const tableOpeners = new WeakMap<HTMLElement, {
  from: number;
  open: (kind: "header" | "body", rowIndex: number, colIndex: number, carried: CarriedCell) => OpenedCell | undefined;
  /** Whether a field is open on that cell now. */
  editing: (kind: "header" | "body", rowIndex: number, colIndex: number) => boolean;
}>();

/** How a field that went with its table was carried over (the diagnostics log names it). */
/**
 * How a carrying over ended. Of those that hold what was typed in the notice,
 * each says only what is known (review of 28.12., round 3, N3):
 *
 * | where (`carryOver` and the field)                         | outcome          | notice                       |
 * |-----------------------------------------------------------|------------------|------------------------------|
 * | taken down outside an update                              | `not-added`      | `tableCellNotAdded`          |
 * | another note given or the editor gone before the attempt  | `not-added`      | `tableCellNotAdded`          |
 * | the note no longer edited (read mode)                     | `not-added`      | `tableCellNotAdded`          |
 * | the note left while the tree is unfinished                | `not-added`      | `tableCellNotAdded`          |
 * | the wait for the tree past `CARRY_WAIT_MS`                | `not-added`      | `tableCellNotAdded`          |
 * | a waiting one given up (editor taken down, a later one)   | `not-added`      | `tableCellNotAdded`          |
 * | read again three times, something wrote at each opening   | `not-added`      | `tableCellNotAdded`          |
 * | the cell not found in the text now (`carriedCellNow`)     | `not-found`      | `tableCellNotAdded`          |
 * | the table's lines not proven (`replaceTableRange`)        | `not-a-table`    | `tableCellNotAdded`          |
 * | the cell changed elsewhere                                | `kept-elsewhere` | `tableCellChangedNotAdded`   |
 * | the same cell opened again by the person, not changed     | `kept-reopened`  | `tableCellReopenedNotAdded`  |
 *
 * The log names each way (`not-found`, `not-a-table`), so a report shows
 * which it was; the notice says only that the text could not be added. It
 * never says the cell is gone: no place proves that. `carriedCellNow` finds
 * nothing also where the cell is there but not to be told apart (more than
 * one changed line, two finds, a twin with the same head, a tie), and
 * `replaceTableRange` refuses where the table's lines are not proven, not
 * where the table is proven absent (decision of 30.12., variant A).
 */
export type CarryOverOutcome = "reopened" | "reopened-changed-elsewhere" | "written" | "kept-elsewhere" | "kept-reopened" | "not-added" | "not-found" | "not-a-table";

/**
 * A cell field whose table is drawn anew while it is open — the same note
 * changed from outside, a comment frame came or went (issue 118 follow-up
 * `zelle-neuzeichnen`, 07.12.2026; rebuilt after the review of 07.12.). Until
 * then the field went with the table, and what was typed went with it,
 * silently.
 *
 * The one place that decides what happens instead, once the update is done:
 *  - The cell is found again by proof, never by its row and column index
 *    (`findCellLines`, tableCellCarry.ts): the text before the update is
 *    aligned with the text now, whatever came in between — the smallest
 *    change, several updates in one tick, or the whole text replaced.
 *  - What was typed is what differs from the value the field stands over (the
 *    cell's value when it was opened, or opened again). A field with nothing
 *    typed never writes: it opens again on the cell's value now, as if just
 *    opened, or closes.
 *  - A field with something typed opens again in the same cell with it, the
 *    caret and the selection where they were; the cell is written on Enter or
 *    when it is left, as always. Was this very cell changed elsewhere (against
 *    its value when opened), the field still holds the person's text, over the
 *    new value, and says so: Enter writes it on purpose, Escape keeps what came
 *    from elsewhere. From then on the field is measured against the value it
 *    stands over, set anew at every carrying over (round 4, F6).
 *  - Where the new field does not get the focus (a platform that opens no
 *    keyboard without a touch), what was typed is written into the proven
 *    cell and the field closes — only if the cell still holds its value from
 *    the opening, so a cell changed elsewhere is never overwritten.
 *  - Where the cell is not proven (gone, moved, not certain), nothing is
 *    written and the person is told what was typed.
 * When the editor was given another document in the same tick (a note
 * switched with `setState`), nothing happens at all. Where the tree has not
 * reached the table yet, the carrying over waits for it, at most
 * `CARRY_WAIT_MS`; what ends the waiting otherwise — the editor taken down or
 * given another note, a later carrying over — holds what was typed in the
 * notice, never silently (review of 25.12., H1). Another cell field open when it
 * comes back keeps the focus; what was typed is written into its cell as
 * where the field cannot have the focus, or held where that cell is open
 * again; nothing is ever written from the note read before something else
 * wrote (review of 28.12., H2). When the note is no longer being edited
 * (read mode), nothing is opened or written; what was typed is held in the
 * notice (`CarryOverOutcome` names which notice says what).
 */
/**
 * Where an open cell stands in the text now (`findCellLines`), with its
 * table's model and the cell's current value; null where it is not proven.
 * The table is read as the widget and the writer read it, its containers
 * included (strand tabelle-im-container): a quote's `>` is never a cell.
 */
export function carriedCellNow(
  before: Text,
  state: EditorState,
  at: CellLines,
  kind: "header" | "body",
  colIndex: number,
  reading: CarryReading = { before: null, budget: CARRY_TREE_BUDGET_MS },
): { table: { from: number; to: number }; model: TableModel; row: number; current: string; tree: SyntaxTree } | "unfinished" | null {
  // Each table's end as the widget reads it, in the text before as well: a
  // row without a pipe is one of its rows (strand tabellenende-wie-markdown).
  // The text before gets a state of its own, with the same parser, only when
  // a table there is asked about, and keeps it across the attempts of one
  // carrying over (`reading`): its parse goes on where the last attempt left
  // it, never from the start again (review of 25.12., H1). Each length is
  // found and read in one tree, read far enough (`tableReadIn`); where it is
  // not yet, nothing is proven.
  const { budget } = reading;
  const unfinished = new Error("the tree has not reached the table");
  const lengthIn = (of: () => EditorState): TableLength => (head) => {
    const s = of();
    if (head + 1 > s.doc.lines) return null;
    const read = tableReadIn(s, head, head + 1, budget);
    if (read === "unfinished") throw unfinished;
    return read ? s.doc.lineAt(read.table.to).number - head : null;
  };
  const lengths = {
    before: lengthIn(() => {
      if (!reading.before) {
        const lang = state.facet(language);
        reading.before = EditorState.create({ doc: before, extensions: lang ? lang.extension : [] });
      }
      return reading.before;
    }),
    after: lengthIn(() => state),
  };
  let lines: CellLines | null;
  try {
    lines = findCellLines(before.toJSON(), state.doc.toJSON(), at, lengths);
  } catch (error) {
    if (error === unfinished) return "unfinished";
    throw error;
  }
  if (!lines) return null;
  // The cell is gone only where the tree is read to the line below its row
  // and holds no table there (strand wackler-tabelle-im-container).
  const read = tableReadIn(state, lines.table, Math.max(lines.row, lines.table + 1), budget);
  if (read === "unfinished") return "unfinished";
  const table = read?.table ?? null;
  const tree = read?.tree;
  const model = table ? tableInRange(state, table.from, table.to, tree).model : null;
  const row = lines.row - lines.table - 2;
  const current = model ? (kind === "header" ? model.headers[colIndex] : model.rows[row]?.[colIndex]) : undefined;
  if (!table || !model || !tree || current === undefined) return null;
  return { table, model, row, current, tree };
}

/**
 * The table whose head is line `head` (0-based) of `state`, found and read in
 * one tree: the tree read to the line below `last` and, where a table is
 * found, to the line below its end (what ends it is read there). Null where
 * that tree holds no table at the head; "unfinished" where the tree is not
 * read that far yet.
 */
function tableReadIn(state: EditorState, head: number, last: number, budget: number): { table: { from: number; to: number }; tree: SyntaxTree } | "unfinished" | null {
  const lineAfter = (line: number) => (line + 2 <= state.doc.lines ? state.doc.line(line + 2).to : state.doc.length);
  const at = state.doc.line(head + 1).from;
  let tree = treeUpTo(state, lineAfter(last), budget);
  if (!tree) return "unfinished";
  let table = tableStartingAt(state, at, tree);
  while (table) {
    const need = lineAfter(state.doc.lineAt(table.to).number - 1);
    if (tree.length >= need) return { table, tree };
    tree = treeUpTo(state, need, budget);
    if (!tree) return "unfinished";
    table = tableStartingAt(state, at, tree);
  }
  return null;
}

/**
 * The text before an update as one carrying over reads it, kept across its
 * attempts (`before`, built when first asked), and the parse work an attempt
 * may take per state.
 */
export interface CarryReading {
  before: EditorState | null;
  budget: number;
}

/**
 * The state's tree parsed at least to `pos`, as far as `budget` ms take, or
 * null where it is not read that far yet: then nothing about a table there is
 * proven, neither that it is there nor that it is gone. The parse goes on in
 * the state: a later call on the same state takes up where this one stopped.
 */
export function treeUpTo(state: EditorState, pos: number, budget = CARRY_TREE_BUDGET_MS): SyntaxTree | null {
  const upto = Math.min(state.doc.length, pos);
  const tree = ensureSyntaxTree(state, upto, budget);
  return tree && tree.length >= upto ? tree : null;
}

function carryOver(view: EditorView, oldFrom: number, kind: "header" | "body", rowIndex: number, colIndex: number, carried: CarriedCell) {
  const typed = carried.text !== tableCellToEditText(carried.shown);
  const update = currentUpdate.get(view);
  // Taken down outside an update the editor is applying: nothing tells where
  // its cell went. What was typed is held, never dropped unseen.
  if (!update || update.state !== view.state) {
    if (typed) tellCarryOver("not-added", carried.text);
    return;
  }
  const before = update.before;
  const generation = generations.get(view);
  const headLine = before.lineAt(oldFrom).number - 1;
  const at = { table: headLine, row: kind === "header" ? headLine : headLine + 2 + rowIndex };
  replaceWaitingCarry(view);
  // What was typed is held; the log names the way.
  const hold = (outcome: "not-added" | "not-found" = "not-added") => {
    if (typed) tellCarryOver(outcome, carried.text);
  };
  // The text before, read across the attempts; when the waiting began.
  const reading: CarryReading = { before: null, budget: CARRY_TREE_BUDGET_MS };
  let waitingSince: number | null = null;
  // How often the note was read again because something wrote meanwhile.
  let readAgain = 0;
  // Owed until an attempt ends it (`pendingCellCarriesOf`, tableCellsOwed.ts); one that waits for the
  // tree is owed again. Settling is the note being left: no waiting then.
  let owed = true;
  let settling = false;
  const pending = pendingCellCarriesOf(view);
  const settle = () => {
    if (!owed) return;
    settling = true;
    attempt();
  };
  pending.add(settle);
  const giveUp = () => {
    if (!owed) return;
    owed = false;
    pending.delete(settle);
    hold();
  };
  const attempt = () => {
    if (!owed) return;
    owed = false;
    pending.delete(settle);
    const waited = waitingSince !== null;
    // Every update since — one or several — is in the text now. Another note
    // given to the editor, or the editor gone, before this ran: what was typed
    // is held, never dropped unseen (strand zelle-offen-beim-zerstoeren; before,
    // one that had not waited ended silently, review of 21.12., question 4).
    if (generations.get(view) !== generation || !view.dom.isConnected) {
      hold();
      return;
    }
    // One carried over in the same round before this one, and waiting: this
    // later one replaces it (review of 25.12., F-B1).
    if (!waited) replaceWaitingCarry(view);
    const state = view.state;
    // A note that is no longer being edited (read mode came in the same tick,
    // review of 07.12., F6) gets no field and no write: what was typed is held.
    if (!isEditorInteractive(state)) {
      hold();
      return;
    }
    reading.budget = settling ? CARRY_SETTLE_TREE_BUDGET_MS : waited ? CARRY_WAIT_TREE_BUDGET_MS : CARRY_TREE_BUDGET_MS;
    const now = carriedCellNow(before, state, at, kind, colIndex, reading);
    // The tree has not reached the table yet: nothing is proven, the
    // carrying over waits for it (never `not-found` for a table not yet read) —
    // up to a bound, then what was typed is held.
    if (now === "unfinished") {
      // The note is being left: it cannot wait.
      if (settling) {
        hold();
        return;
      }
      const t = performance.now();
      waitingSince ??= t;
      if (t - waitingSince > CARRY_WAIT_MS) {
        logDiagnostic("editor", "table cell carrying over stopped waiting for the tree");
        hold();
        return;
      }
      owed = true;
      pending.add(settle);
      waitForTheTree(view, attempt, giveUp);
      return;
    }
    if (!now) {
      hold("not-found");
      return;
    }
    const { table, model, row, current, tree } = now;
    const changedElsewhere = current !== carried.opening;
    let wrap: HTMLElement | null = null;
    for (const candidate of view.contentDOM.querySelectorAll<HTMLElement>(".cm-md-table-wrap")) {
      if (tableOpeners.get(candidate)?.from === table.from) { wrap = candidate; break; }
    }
    // Another cell field is open in the note: the person opened it while
    // this one waited (its field had gone), or one carried over before this
    // one in the same round has it. It keeps the focus and what it holds;
    // this one is not opened (review of 28.12., H2: opening it took the focus,
    // the other field wrote on leaving, and this one then wrote with the table
    // read before that). Its cell opened again on its own is the person
    // writing it anew: what waited is held (F2). Otherwise what was typed is
    // written as where the field cannot have the focus, and the open field
    // goes with its table drawn anew, as with any change from elsewhere.
    // The note being left gets no field: what was typed is written now.
    if (settling || view.contentDOM.querySelector("textarea.cm-md-table-input")) {
      if (!typed) return;
      // Changed elsewhere and opened again at once: the change from
      // elsewhere is what the person needs to know of.
      if (changedElsewhere) {
        tellCarryOver("kept-elsewhere", carried.text);
        return;
      }
      if (wrap && tableOpeners.get(wrap)?.editing(kind, row, colIndex)) {
        tellCarryOver("kept-reopened", carried.text);
        return;
      }
      const written = replaceTableRange(view, table.from, table.to, setCell(model, kind, row, colIndex, editTextToTableCell(carried.text)), tree);
      tellCarryOver(written ? "written" : "not-a-table", carried.text);
      return;
    }
    // Nothing typed: the field opens on the cell as it is now, a new opening.
    const fresh = tableCellToEditText(current);
    const again: CarriedCell = typed ? carried : {
      ...carried,
      text: fresh,
      start: Math.min(carried.start, fresh.length),
      end: Math.min(carried.end, fresh.length),
      opening: current,
      shown: current,
    };
    const opened = wrap ? tableOpeners.get(wrap)?.open(kind, row, colIndex, again) : undefined;
    // Opening moved the focus, and what lost it may have written (a field
    // the check above did not see, the editor's own focus handling): the
    // note read above no longer holds. Nothing is written from it; the field
    // that went with its table drawn anew is carried over on its own, one
    // left standing is closed, and the note is read again (review of 28.12.,
    // H2, the class: nothing dispatches between reading and writing).
    if (view.state !== state) {
      if (opened?.handedOver()) return;
      opened?.finish(false);
      if (++readAgain > 3) { hold(); return; }
      owed = true;
      attempt();
      return;
    }
    if (opened && opened.input.ownerDocument.activeElement === opened.input) {
      // The field opens with the focus but without scrolling (`preventScroll`,
      // the note must not jump where the cell stayed in view). Where the change
      // carried the table out of view but not so far that it is no longer
      // drawn, the field had the focus and could not be seen, and typing went
      // on there unseen (review of 15.12., round 3, F5, measured in both shells
      // and engines): it is brought into view, as little as it takes.
      // The field itself, not its line: the editor scrolls a table as one
      // block, and in a long table the row stayed out of view (round 4, F3:
      // row 30 of 60, all four). In the editor's measure cycle one frame after
      // the change, once the editor has laid it out and kept its scroll
      // anchor: a scroll of the field before that was undone (round 3 at 15
      // lines; round 5 in the same and in the next measure cycle, all four).
      const input = opened.input;
      requestAnimationFrame(() => view.requestMeasure({
        key: "tableCellCarryIntoView",
        read: () => ({ field: input.getBoundingClientRect(), scroller: view.scrollDOM.getBoundingClientRect() }),
        write: ({ field, scroller }) => {
          if (!input.isConnected || input.ownerDocument.activeElement !== input) return;
          const top = Math.max(scroller.top, 0) + 24;
          const bottom = Math.min(scroller.bottom, window.innerHeight) - 24;
          if (field.top < top) view.scrollDOM.scrollTop -= top - field.top;
          else if (field.bottom > bottom) view.scrollDOM.scrollTop += Math.min(field.bottom - bottom, field.top - top);
        },
      }));
      tellCarryOver(typed && changedElsewhere ? "reopened-changed-elsewhere" : "reopened", carried.text);
      return;
    }
    // The field could not have the focus back: it is not left standing.
    opened?.finish(false);
    if (!typed) return;
    if (changedElsewhere) { tellCarryOver("kept-elsewhere", carried.text); return; }
    const written = replaceTableRange(view, table.from, table.to, setCell(model, kind, row, colIndex, editTextToTableCell(carried.text)), tree);
    tellCarryOver(written ? "written" : "not-a-table", carried.text);
  };
  queueMicrotask(attempt);
}

/**
 * Says how a field was carried over: in the diagnostics log always — which
 * way it went, never the text (a phone's internal build shows there whether
 * the field opened again or had to be written) — and to the person where the
 * cell came from elsewhere or what was typed could not be put in (texts
 * approved 07.12., mockup Tabellenzelle_Fremdaenderung_2026-12-07: all three
 * notices with the info symbol). "Copy" closes the notice only once the text
 * is copied; otherwise the notice stays, and its text can be selected.
 */
const HELD_NOTICE: Record<"kept-elsewhere" | "kept-reopened" | "not-added" | "not-found" | "not-a-table", string> = {
  "kept-elsewhere": "editor.tableCellChangedNotAdded",
  "kept-reopened": "editor.tableCellReopenedNotAdded",
  "not-added": "editor.tableCellNotAdded",
  "not-found": "editor.tableCellNotAdded",
  "not-a-table": "editor.tableCellNotAdded",
};

export function tellCarryOver(outcome: CarryOverOutcome, text: string) {
  logDiagnostic("editor", `table cell carried over: ${outcome}`);
  if (outcome === "reopened-changed-elsewhere") {
    toast.info(i18n.t("editor.tableCellChangedKept"));
    return;
  }
  if (outcome === "reopened" || outcome === "written") return;
  const copy = {
    label: i18n.t("contextMenu.copy"),
    closesOnSuccess: true,
    run: async () => {
      try {
        if (!navigator.clipboard) throw new Error("no clipboard");
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        toast.error(i18n.t("contextMenu.copyFailed"));
        return false;
      }
    },
  };
  toast.heldText(i18n.t(HELD_NOTICE[outcome], { text }), copy);
}

/** The table whose first line holds `at`, as the table field finds it, or null. */
export function tableStartingAt(state: EditorState, at: number, given?: SyntaxTree): { from: number; to: number } | null {
  if (at > state.doc.length) return null;
  const line = state.doc.lineAt(at);
  const tree = given ?? ensureSyntaxTree(state, Math.min(state.doc.length, line.to + 1), 200) ?? syntaxTree(state);
  let found: { from: number; to: number } | null = null;
  tree.iterate({
    from: line.from,
    to: line.to,
    enter: (node) => {
      if (found) return false;
      if (node.name !== "Table") return;
      const block = tableAt(state, node, tree);
      if (block.from === line.from) found = { from: block.from, to: block.to };
      return false;
    },
  });
  return found;
}

class TableWidget extends WidgetType {
  constructor(
    readonly model: TableModel,
    readonly from: number,
    readonly to: number,
    /**
     * EVERY comment pointing into this table (Sammelplan C29). A table is one
     * contiguous range, so two commented cells arrive as two frames over the
     * same range — the old single-frame question drew the first and lost the
     * second. See anchorHighlight.
     */
    readonly frames: readonly AnchorFrame[] = [],
    /**
     * The table's direction (issue 111) - the one its source lines have in
     * the editor, so the columns run the way the table's text does.
     */
    readonly dir: TextDirection = "ltr",
  ) { super(); }
  eq(other: TableWidget) {
    if (other === this) return true;
    return other.from === this.from && other.to === this.to && other.dir === this.dir
      // The frames join the identity: without them CodeMirror keeps the DOM it
      // already built and a frame would never appear.
      && anchorFramesSignature(other.frames) === anchorFramesSignature(this.frames)
      && (other.model === this.model || JSON.stringify(other.model) === JSON.stringify(this.model));
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-wrap";
    // The wrapper is not editable; cells open their own <input> on click. This
    // keeps CodeMirror from treating the table chrome as editable text.
    wrap.contentEditable = "false";
    wrap.dir = this.dir;
    const table = document.createElement("table");
    table.className = "cm-md-table";
    // Each cell is a block of its own: its first strong character decides,
    // and a cell without one (a number, a date) runs with the table.
    const cellDir = (raw: string) => textDirectionOf(raw, this.dir);

    // Cell DISPLAY renders the inline-markdown subset (bold, links, <br>, …);
    // editing keeps the raw markdown in the <input>.
    const handlers = view.state.facet(tableLinkHandlers);
    // A cell's content, without what a comment hangs on it: the speech bubble
    // and the corner triangle (`decorateAnchorTarget`) are the cell's for as
    // long as the widget stands. Emptied with the content, they were gone after
    // a cell was opened and closed unchanged — nothing rebuilt the widget, as
    // nothing had changed (open-items plan 3.131 no. 3).
    const setCellContent = (cell: HTMLTableCellElement, content: Node) => {
      for (const child of [...cell.childNodes]) {
        if (child instanceof HTMLElement && /(?:^|\s)cm-anchor-/.test(child.className)) continue;
        child.remove();
      }
      cell.insertBefore(content, cell.firstChild);
    };
    const renderCell = (cell: HTMLTableCellElement, raw: string) => setCellContent(cell, renderInlineMarkdown(raw, handlers));

    const openCellEditor = (cell: HTMLTableCellElement, kind: "header" | "body", rowIndex: number, colIndex: number, carried?: CarriedCell): OpenedCell | undefined => {
      if (cell.querySelector("textarea")) return; // already editing this cell
      const original = (kind === "header" ? this.model.headers[colIndex] : this.model.rows[rowIndex]?.[colIndex]) ?? "";
      // What is edited is the cell with its `<br>` as real line breaks. A cell
      // left as it was is compared in that form too, so opening and closing a
      // cell never rewrites `<br/>` into `<br>` behind the user's back.
      const originalText = tableCellToEditText(original);
      const input = document.createElement("textarea");
      input.rows = 1;
      input.className = "cm-md-table-input";
      // A cell holds prose: it follows the spell-checking switch by the one
      // rule every writing field follows (lib/spellcheck.ts).
      input.setAttribute("spellcheck", spellcheckAttr("prose"));
      // A field carried over from the table drawn before this one (`carryOver`)
      // comes back with what was typed in it and where the caret was.
      input.value = carried ? carried.text : originalText;
      input.dir = cellDir(original);
      input.style.textAlign = alignToCss(this.model.aligns[colIndex] ?? null);
      // A textarea has no width of its own: without this the column would
      // collapse to its narrowest while the cell is edited and the text would
      // stand in a tall, thin stack. The cell keeps the width it had.
      const heldWidth = cell.style.minWidth;
      cell.style.minWidth = `${cell.getBoundingClientRect().width}px`;
      setCellContent(cell, input);
      fitFieldHeight(input);
      let finished = false;
      let handedOver = false;
      // A table holds one open field at a time, but for a moment two: one
      // opened while another still has the focus. The one leaving takes only
      // its own entry, never the take-down of the one just opened (review of
      // 28.12., H2: the field opened then went with its table unseen).
      const leave = () => finish(true);
      const leaveOpenCellFields = () => {
        if (openCellFields.get(wrap) === takeDown) openCellFields.delete(wrap);
        openCellFieldsOf(view).delete(leave);
      };
      // The field goes with its table when the table is drawn anew — the same
      // note changed from outside, a comment frame came or went (issue 118
      // follow-up `zelle-neuzeichnen`, 07.12.2026). The field is then carried
      // over to the table drawn now (`carryOver`), never written from this
      // widget's positions, which no longer hold.
      const takeDown = () => {
        if (finished) return;
        finished = true;
        handedOver = true;
        leaveOpenCellFields();
        carryOver(view, this.from, kind, rowIndex, colIndex, {
          text: input.value,
          start: input.selectionStart,
          end: input.selectionEnd,
          direction: input.selectionDirection ?? "none",
          // The value of the first opening, through every carrying over.
          opening: carried ? carried.opening : original,
          shown: original,
        });
      };
      openCellFields.set(wrap, takeDown);
      openCellFieldsOf(view).add(leave);
      // The focus only once the field is entered as open: taking it, the field
      // left before writes on its blur and its table is drawn anew, and this
      // field must then be carried over to the table drawn now. Focused first,
      // it stayed in the table that went, and the cell clicked never opened
      // (review of 28.12., O2, O3, D4; both engines, strand
      // zelle-offen-beim-zerstoeren).
      input.focus({ preventScroll: !!carried });
      if (carried) input.setSelectionRange(carried.start, carried.end, carried.direction);
      else input.select();
      const finish = (save: boolean) => {
        if (finished) return;
        // Chromium sends the blur of a field it is taking down with its table:
        // a take-down, not a leaving (writing from here threw "update in
        // progress" and lost the text).
        if (save && !cell.isConnected) { takeDown(); return; }
        finished = true;
        leaveOpenCellFields();
        // The field is measured against the value it stands over: the cell's
        // value when this field opened, which every carrying over sets anew.
        // After notice (a) — the cell changed elsewhere, the field still holds
        // the person's text — Enter or leaving writes what the field holds on
        // purpose, also the old value typed back (review of 15.12., round 4,
        // F6; before, typed back to the first opening it wrote nothing, and
        // the value from elsewhere stayed without a word). Only the fallback
        // without focus, which writes without the person seeing it, still
        // measures against the first opening (`carryOver`).
        const changed = save && input.value !== originalText;
        const value = changed ? editTextToTableCell(input.value) : original;
        renderCell(cell, value); // remove the field, restore the rendered cell
        cell.style.minWidth = heldWidth;
        // Read in the tree the carrying over reads in (`tableReadIn`): parsed
        // on to the line below the table's end within the same budget. An
        // edit from outside far above the open table can leave the state's
        // tree short of it for a while; where the budget does not reach that
        // line either, nothing is written and the text stays in the notice
        // (review of tabellenende-wie-markdown-nachzug, round 4, L1).
        if (changed) {
          const doc = view.state.doc;
          const end = Math.min(this.to, doc.length);
          const below = doc.lineAt(end).number < doc.lines ? doc.line(doc.lineAt(end).number + 1).to : doc.length;
          const tree = treeUpTo(view.state, below) ?? undefined;
          if (!replaceTableRange(view, this.from, this.to, setCell(this.model, kind, rowIndex, colIndex, value), tree)) tellCarryOver("not-a-table", input.value);
        }
      };
      input.addEventListener("input", () => fitFieldHeight(input));
      // A copy out of Plainva pastes into the cell as its Markdown (issue #209).
      input.addEventListener("paste", (e) => pasteIntoField(e, input));
      input.addEventListener("blur", () => finish(true));
      input.addEventListener("keydown", (e) => {
        e.stopPropagation(); // keep CM keymaps (e.g. select-all) out of the cell
        // Enter while a word is still being composed confirms the word, not the cell.
        if (e.isComposing) return;
        if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); finish(true); }
        else if (e.key === "Escape") { e.preventDefault(); finish(false); }
      });
      return { input, finish, handedOver: () => handedOver };
    };

    const wireCell = (cell: HTMLTableCellElement, kind: "header" | "body", rowIndex: number, colIndex: number) => {
      // The same speech bubble a picture shows on hover (K2). The cell menu
      // keeps the entry as the second door; this is the one people see.
      // A cell that already carries a comment offers no second one (finding
      // 2026-09-03): its corner triangle is the way to the thread, and a
      // bubble beside it would sit on the triangle.
      const row = kind === "header" ? 0 : rowIndex + 1;
      const commented = this.frames.some((frame) => frame.kind === "tableCell" && frame.row === row && frame.column === colIndex);
      decorateAnchorTarget({
        view,
        host: cell,
        target: cell,
        range: { from: this.from, to: this.to },
        display: { kind: "tableCell", row, column: colIndex },
        frame: null,
        bubbleLabel: commented ? undefined : i18n.t("comments.commentOnCell"),
        bubbleClass: "cm-anchor-bubble--cell",
      });
      cell.addEventListener("mousedown", (e) => {
        // A press inside the open field is the field's own (GitHub issue 118): it
        // places the caret or starts a selection there. Prevented, every
        // click and tap after the first kept the text selected the field
        // opened with, and only the arrow keys could move the caret.
        // CodeMirror stays out of it all the same.
        if (e.target instanceof Element && e.target.closest("textarea.cm-md-table-input")) {
          e.stopPropagation();
          return;
        }
        if (e.button !== 0) return; // left button only; right opens the menu
        // The corner opens the card, not the cell editor (V7).
        if (e.target instanceof HTMLElement && e.target.closest(".cm-anchor-corner")) return;
        // Read-only (mobile read mode): a cell tap must not open the editor —
        // the cell's own links (they stopPropagation) still handle their taps.
        if (!isEditorInteractive(view.state)) return;
        e.preventDefault();
        e.stopPropagation();
        openCellEditor(cell, kind, rowIndex, colIndex);
      });
      cell.addEventListener("contextmenu", (e) => {
        // A cell being edited keeps the system's own text menu (GitHub issue
        // 118, Android): holding a word selects it, a tap on a selection offers
        // copy and paste, and a right-click on the desktop offers spelling.
        // The table menu here took that over and, by taking the focus, closed
        // the field. It stays the menu of a cell that is not being edited.
        // On Linux the system's menu takes the keyboard as it opens, and the
        // blur below would close the field under it (issue 118, 07.12.): the
        // window's guard holds that one blur back (lib/systemMenuFocus.ts).
        if (e.target instanceof Element && e.target.closest("textarea.cm-md-table-input")) {
          e.stopPropagation();
          return;
        }
        // Read mode (GitHub issue 118, Android): holding a word in a cell
        // selects it, as anywhere else in the note. The table menu edits the
        // table, so it belongs to a note that is being edited — like the tap
        // beside it, which opens the cell's field only then.
        if (!isEditorInteractive(view.state)) return;
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent("plainva-open-table-menu", {
          detail: {
            x: e.clientX, y: e.clientY,
            from: this.from, to: this.to,
            kind, rowIndex, colIndex,
            align: this.model.aligns[colIndex] ?? null,
          },
        }));
      });
    };

    // Row 0 is the header, row N the Nth body row - the same numbering the
    // anchor stores, so a frame can find its cell without a second mapping.
    const cells: HTMLTableCellElement[][] = [];

    const thead = document.createElement("thead");
    const headRow = document.createElement("tr");
    const headCells: HTMLTableCellElement[] = [];
    this.model.headers.forEach((h, i) => {
      const th = document.createElement("th");
      renderCell(th, h);
      th.dir = cellDir(h);
      th.style.textAlign = alignToCss(this.model.aligns[i] ?? null);
      wireCell(th, "header", -1, i);
      headRow.appendChild(th);
      headCells.push(th);
    });
    cells.push(headCells);
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");
    this.model.rows.forEach((row, r) => {
      const tr = document.createElement("tr");
      const rowCells: HTMLTableCellElement[] = [];
      row.forEach((cell, i) => {
        const td = document.createElement("td");
        renderCell(td, cell);
        td.dir = cellDir(cell);
        td.style.textAlign = alignToCss(this.model.aligns[i] ?? null);
        wireCell(td, "body", r, i);
        tr.appendChild(td);
        rowCells.push(td);
      });
      cells.push(rowCells);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    // One frame per commented cell. Move a row and a frame's coordinates
    // point at nothing: framing the whole table is then the honest answer -
    // the card says the cell may have moved, rather than the frame quietly
    // landing on a stranger. The table itself is framed at most once, by the
    // strongest such frame (quiet ones come first, the active one last).
    let tableFrame: AnchorFrame | null = null;
    for (const frame of this.frames) {
      const cell = frame.kind === "tableCell" ? cells[frame.row ?? -1]?.[frame.column ?? -1] : undefined;
      if (!cell) {
        tableFrame = frame;
        continue;
      }
      decorateAnchorTarget({
        view,
        host: wrap,
        target: cell,
        range: { from: this.from, to: this.to },
        display: frame,
        frame,
        // No bubble here: `wireCell` already gave every cell its own.
        // The corner triangle instead of an outline (V7).
        corner: { label: i18n.t("comments.commentCellOpen") },
      });
    }
    if (tableFrame) {
      decorateAnchorTarget({ view, host: wrap, target: table, range: { from: this.from, to: this.to }, display: tableFrame, frame: tableFrame });
    }
    // The way back into a cell of this table, for a field carried over from
    // the table drawn before it (`carryOver`).
    tableOpeners.set(wrap, {
      from: this.from,
      open: (kind, rowIndex, colIndex, carried) => {
        const cell = cells[kind === "header" ? 0 : rowIndex + 1]?.[colIndex];
        return cell ? openCellEditor(cell, kind, rowIndex, colIndex, carried) : undefined;
      },
      editing: (kind, rowIndex, colIndex) => !!cells[kind === "header" ? 0 : rowIndex + 1]?.[colIndex]?.querySelector("textarea"),
    });
    return wrap;
  }
  // Let the browser/cell handle its own events (typing, selection, context
  // menu); CodeMirror must not treat them as editor input.
  ignoreEvent() { return true; }
  // The table is drawn anew or goes: an open field hands over what was typed.
  destroy(dom: HTMLElement) { openCellFields.get(dom)?.(); }
  // Crucial for contenteditable cells: the cells live inside CodeMirror's
  // editable contentDOM, so its DOMObserver would otherwise read every
  // keystroke as a document edit (and replay it, wiping the doc). Ignoring
  // mutations leaves the cell DOM under our control; the only path back into
  // the document is the explicit commit in `replaceTableRange`.
  ignoreMutation() { return true; }
}

interface TableInfo {
  /** The table's model, read from its text the first time it is drawn (undefined: not read yet). */
  model?: TableModel | null;
}

/**
 * The table a `Table` node stands for: from the start of its first line to the
 * end of its last row, or nothing.
 */
function tableAt(state: EditorState, node: { from: number; to: number }, tree?: SyntaxTree): BlockEntry<TableInfo> {
  const startLine = state.doc.lineAt(node.from).number;
  let endLine = state.doc.lineAt(Math.min(node.to, state.doc.length)).number;
  // The table ends where Markdown ends it (`tableSourceLines`), never further
  // than lezer's node. A line without a pipe below a row is one more row to
  // GFM, and to lezer as well (strand tabellenende-wie-markdown: it is not cut
  // off here). lezer also counts a lazy line, a row indented four or more, or
  // a line that micromark reads as an HTML block, which the reading view
  // shows as text below the table (strand tabelle-im-container).
  const first = state.doc.line(startLine).from;
  const lines = tableSourceLines(state.sliceDoc(first, state.doc.line(endLine).to), tableContainersAt(state, first, tree), lineBelow(state, state.doc.line(endLine).to), linesAbove(state, first), tableProofAt(state, first));
  if (lines) endLine = Math.min(endLine, startLine + lines.length - 1);
  return { from: state.doc.line(startLine).from, to: state.doc.line(endLine).to, info: {} };
}

const tableDiscovery = nodeScopedDiscovery<TableInfo>(
  (state) => {
    const out: BlockEntry<TableInfo>[] = [];
    syntaxTree(state).iterate({
      enter: (node) => {
        if (node.name !== "Table") return;
        out.push(tableAt(state, node));
        return false;
      },
    });
    return out;
  },
  (state, top, out) => walkSubtree(top, (node) => {
    if (node.name !== "Table") return;
    out.push(tableAt(state, node));
    return false;
  }),
);

/**
 * A table's drawing hangs on what its two gates read (`tableSourceLines`).
 * Main's decision reads the lines above it, up to the first blank line
 * (`linesAbove`): a table in a top-level node behind the rescanned stretch,
 * with no blank line between, is found again, as on main. The proof reads
 * the note from a start proven for the whole of it (`tableProofAt`); an edit
 * can change that reading below the rescanned stretch, up to where the
 * readings from before it hold again (`tableReadingsChangedTo`; a fence or an
 * HTML block left open, or the properties block opened or closed on the first
 * line, change it to the note's end): every table there is found again as
 * well. Review of tabellenende-wie-markdown-nachzug, round 2, F1, and round 3,
 * the cut.
 */
function tablesBelowTheRescan(state: EditorState, plan: BlockRescan, blocks: readonly BlockEntry<TableInfo>[]): readonly BlockEntry<TableInfo>[] {
  if (!plan.ranges.length || !blocks.length) return blocks;
  const reach: Array<{ from: number; to: number }> = [];
  // Main's decision: the lines above a table, as on main.
  for (const range of plan.ranges) {
    if (range.to >= state.doc.length) continue;
    const first = state.doc.lineAt(range.to).number;
    let last = first;
    // The walk above a table reads at most one past ABOVE_LIMIT lines.
    while (last <= state.doc.lines && last - first <= ABOVE_LIMIT + 1 && state.doc.line(last).text.trim() !== "") last++;
    reach.push({ from: range.to, to: last <= state.doc.lines ? state.doc.line(last).from : state.doc.length });
  }
  // The proof: up to where the readings from before the edit hold again.
  const from = Math.min(...plan.ranges.map((range) => range.from));
  if (blocks[blocks.length - 1].from >= from) {
    const to = tableReadingsChangedTo(state);
    if (to !== null) reach.push({ from, to });
  }
  if (!reach.length) return blocks;
  return blocks.map((block) => {
    if (!reach.some((r) => block.from >= r.from && block.from <= r.to)) return block;
    let found: BlockEntry<TableInfo> | null = null;
    syntaxTree(state).iterate({
      from: block.from,
      to: state.doc.lineAt(block.from).to,
      enter: (node) => {
        if (found) return false;
        if (node.name !== "Table" || state.doc.lineAt(node.from).from !== block.from) return;
        found = tableAt(state, node);
        return false;
      },
    });
    return found ?? block;
  });
}

const tableKind: BlockKind<TableInfo, { reveal: boolean }> = {
  discoverAll: tableDiscovery.discoverAll,
  discover(state, prev, plan) {
    const next = tableDiscovery.discover(state, prev, plan);
    return { blocks: tablesBelowTheRescan(state, plan, next.blocks) };
  },
  decorate(state, ctx, block) {
    // The caret on one of its lines shows the table's source.
    if (ctx.reveal && selectionTouches(state.selection, block.from, block.to)) return null;
    // The text of a found table does not change while it is kept, so neither does its model.
    if (block.info.model === undefined) block.info.model = tableInRange(state, block.from, block.to).model;
    const model = block.info.model;
    if (!model) return null;
    const startLine = state.doc.lineAt(block.from).number;
    return Decoration.replace({ widget: new TableWidget(model, block.from, block.to, anchorFramesAt(state, block.from, block.to), editorLineDirection(state, startLine)), block: true });
  },
};

const tableFieldConfig: BlockFieldConfig<{ reveal: boolean }> = {
  label: "tableField",
  kinds: [tableKind],
  context: (state) => ({ reveal: isEditorInteractive(state) }),
  sameContext: (a, b) => a.reveal === b.reveal,
  triggers: (tr) => tr.docChanged || !!tr.selection || hasAnchorHighlightChange(tr) || syntaxTree(tr.startState) !== syntaxTree(tr.state) || interactivityChanged(tr.startState, tr.state),
  refreshesAll: hasAnchorHighlightChange,
  // An open cell field is carried over when its table is drawn anew (`carryOver`);
  // the note's readings that prove each table are carried over each edit (`tableProofAt`).
  alsoProvides: [currentUpdateTracker, tableReadingsField],
};

/** The table decorations of `state` searched from scratch - what `tableField` always equals. */
export function tableDecorationsFromScratch(state: EditorState): DecorationSet {
  return blockDecorationsFromScratch(tableFieldConfig, state);
}

// Block-level table widgets MUST come from a StateField (not a view plugin),
// because they change line heights and have to be known before the viewport is
// measured. (Same reason the frontmatter block decoration uses a field.) The
// field follows the text instead of searching the note again on every caret
// move and keystroke (performance plan L6, see incrementalBlocks.ts).
export function tableField(isLive: boolean): Extension {
  return isLive ? incrementalBlockField(tableFieldConfig) : [];
}

const HIGHLIGHT_RE = /==([^=\n]+)==/g;

/**
 * Markdown editor decorations. Works in both "live" and "source" mode:
 * - Blockquote left border and ==highlight== background are shown in both modes.
 * - In live mode it additionally hides the markdown syntax marks on inactive
 *   lines (headers, emphasis, strong, strikethrough, code, quote), renders
 *   unordered list bullets, interactive task checkboxes and horizontal rules.
 * Building is wrapped in try/catch so a parser edge case can never blank the editor.
 *
 * Live mode reveals markdown syntax only where the caret sits (Notion-like); the
 * full raw markdown is always reachable through Source mode.
 */
export function markdownDecorationPlugin(isLive: boolean) {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = this.build(view);
      }
      update(update: ViewUpdate) {
        // Rebuild on edits, viewport moves, and — crucially — when the syntax tree
        // advances. The tree is parsed lazily/asynchronously, so right after a file
        // is opened the first build can run against an incomplete tree and leave raw
        // markdown ("code") on screen. CodeMirror dispatches an update when background
        // parsing progresses, but that update has neither docChanged nor
        // viewportChanged nor selectionSet — without this check the decorations would
        // never refresh and the formatting would stay missing (Phase 9 block 1 bug).
        let needsRebuild = update.docChanged || update.viewportChanged
          || syntaxTree(update.startState) !== syntaxTree(update.state);
        // Live mode reveals only the span under the cursor, so any caret move
        // (even within a line) must rebuild the decorations — but only while the
        // editor is genuinely EDITING. On mobile the live preview is also the
        // read mode (editable but read-only); a selection there must not pop raw
        // syntax, so no rebuild.
        const interactiveNow = isEditorInteractive(update.state);
        if (!needsRebuild && update.selectionSet && isLive && interactiveNow) {
          needsRebuild = true;
        }
        // Toggling read <-> edit must rebuild so the reveal follows.
        if (isEditorInteractive(update.startState) !== interactiveNow) {
          needsRebuild = true;
        }
        // A new scan of the note's stretches read as text (L14).
        if (update.transactions.some(readAsTextChanged)) needsRebuild = true;
        if (needsRebuild) {
          this.decorations = this.build(update.view);
        }
      }
      build(view: EditorView): DecorationSet {
        const decos: Range<Decoration>[] = [];
        const { state } = view;
        try {
          const tree = syntaxTree(state);

          // Lines that contain the cursor/selection — in live mode we keep their
          // raw markdown visible so the user can edit it, but ONLY while editing.
          // On mobile the live preview is also the read mode (editable but
          // read-only): selecting text there keeps the rendered form, not raw markers.
          const revealRaw = isLive && isEditorInteractive(state);
          const activeLines = revealRaw ? activeLineSet(state) : new Set<number>();
          // True when the selection touches [from, to] — used for "notion" token
          // reveal; also gated on editable so read-mode selection reveals nothing.
          const cursorInRange = (from: number, to: number) =>
            revealRaw && state.selection.ranges.some((r) => r.from <= to && r.to >= from);

          const quoteLineClass = new Map<number, string>();
          const codeLineClass = new Map<number, string>();
          const hrLines = new Set<number>();
          // Ranges of tables rendered as widgets (by tableField); we must not add
          // any inline decoration inside them or it would overlap the block widget.
          const inactiveTableRanges: [number, number][] = [];

          const frontmatterEnd = isLive ? frontmatterLinesOf(state)?.end ?? 0 : 0;

          for (const { from, to } of view.visibleRanges) {
            tree.iterate({
              from,
              to,
              enter: (node) => {
                if (node.name !== "Document" && node.from < frontmatterEnd) return false; // Skip nodes inside frontmatter
                // Inside a table drawn as a widget nothing is decorated (it
                // would overlap the block widget); only a table whose node
                // reaches past the widget is descended into.
                if (inactiveTableRanges.length > 0 && inactiveTableRanges.some(([f, t]) => node.from >= f && node.to <= t)) return false;

                const name = node.name;

                // HTML comments stay visible but unobtrusive in live mode —
                // e.g. the invisible list separator from block drag (E2).
                // A comment ANCHOR marker is not one of them: `anchorMarkerHidePlugin`
                // replaces it outright (K1) - dimming an id nobody should read
                // was exactly the finding.
                if (isLive && (name === "CommentBlock" || name === "Comment")) {
                  if (isAnchorMarkerText(state.sliceDoc(node.from, node.to))) return false;
                  if (!activeLines.has(state.doc.lineAt(node.from).number)) {
                    decos.push(Decoration.mark({ class: "cm-md-comment-dim" }).range(node.from, node.to));
                    return false;
                  }
                }

                // Blockquote: remember every spanned line (both modes). Detect an
                // Obsidian callout from the first line for a type-colored border.
                if (name === "Blockquote") {
                  const startLine = state.doc.lineAt(node.from).number;
                  const endLine = state.doc.lineAt(Math.min(node.to, state.doc.length)).number;
                  const firstLine = state.doc.line(startLine);
                  const firstText = firstLine.text.replace(/^\s*>+\s?/, "");
                  const callout = parseCalloutMarker(firstText);
                  // A callout is ONE card (finding 2026-09-19). The editor has no
                  // block element to put a border on, so the card is built from
                  // its lines: sides and tint on every line, the top on the
                  // first, the bottom on the last. A plain quote keeps its bar.
                  const colorKey = callout ? calloutColorKey(callout.type) : null;
                  for (let i = startLine; i <= endLine; i++) {
                    quoteLineClass.set(i, colorKey ? calloutLineClass(colorKey, i, startLine, endLine) : "cm-blockquote-line");
                  }
                  // In live mode, turn the (inactive) header line into an
                  // Obsidian-style callout header: replace the raw "[!type]"
                  // marker with a colored type icon, and show the type name when
                  // there is no custom title (so the callout always says what it
                  // is). A custom title is kept but styled bold + in the color.
                  if (callout && isLive && !activeLines.has(startLine)) {
                    const mm = firstLine.text.match(/\[![A-Za-z]+\][+-]?[ \t]?/);
                    if (mm && mm.index !== undefined) {
                      const mStart = firstLine.from + mm.index;
                      const mEnd = mStart + mm[0].length;
                      decos.push(
                        Decoration.replace({ widget: new CalloutIconWidget(callout.type) }).range(mStart, mEnd)
                      );
                      if (callout.title) {
                        decos.push(
                          Decoration.mark({
                            class: "cm-callout-title",
                            attributes: { style: `color:${calloutColor(callout.type)}` },
                          }).range(mEnd, firstLine.to)
                        );
                      } else {
                        decos.push(
                          Decoration.widget({ widget: new CalloutLabelWidget(callout.type), side: 1 }).range(mEnd)
                        );
                      }
                    }
                  }
                  return;
                }

                if (!isLive) return;

                // A block id at the end of a paragraph (` ^id`, the core's rule
                // `BLOCK_ID_MARKER`) is a name for the block, no text of it: faint
                // while writing, as it is written on the caret's line, and hidden
                // while reading, as the reading view hides it (Fehlerliste 0.9.0, B6).
                if (name === "Paragraph") {
                  const marker = BLOCK_ID_MARKER.exec(state.sliceDoc(node.from, node.to));
                  const last = node.node.lastChild;
                  if (marker) {
                    const idFrom = node.from + marker.index + marker[0].indexOf("^");
                    const idTo = node.from + marker.index + marker[0].trimEnd().length;
                    // The blank hidden with it is the one on the id's own line:
                    // an id alone on the paragraph's last line (`Text` / `^id`)
                    // stands after a line break, which a plugin may not replace.
                    const lineFrom = state.doc.lineAt(idFrom).from;
                    let hideFrom = idFrom;
                    while (hideFrom > lineFrom && /[ \t]/.test(state.sliceDoc(hideFrom - 1, hideFrom))) hideFrom--;
                    if (!last || last.to <= idFrom) {
                      if (!revealRaw) decos.push(HIDE.range(hideFrom, idTo));
                      else if (!activeLines.has(state.doc.lineAt(idFrom).number)) decos.push(BLOCK_ID.range(idFrom, idTo));
                    }
                  }
                }

                // A code block is a block (finding X6, review 2026-11-10): its
                // lines carry one card - monospace on the note's code tint, the
                // corners on the first and last line - and the info string is a
                // small label rather than a bare line "js". Until then only the
                // backticks were hidden, which left exactly that bare line and
                // the code as running text. Descends: the marks below still hide
                // the fences on lines without the caret.
                if (name === "FencedCode" || name === "CodeBlock") {
                  const startLine = state.doc.lineAt(node.from).number;
                  const endLine = state.doc.lineAt(Math.min(node.to, state.doc.length)).number;
                  // Only the lines of this visible range get their class: a code
                  // block of thousands of lines costs what is on screen, like the
                  // rest of this pass. The first and last line are still known.
                  const fromLine = Math.max(startLine, state.doc.lineAt(from).number);
                  const toLine = Math.min(endLine, state.doc.lineAt(Math.min(to, state.doc.length)).number);
                  for (let i = fromLine; i <= toLine; i++) codeLineClass.set(i, codeBlockLineClass(i, startLine, endLine));
                  // One click copies the code (not the fences). Only the block's
                  // fenced form carries it; an indented block has no fence line.
                  if (name === "FencedCode" && startLine >= fromLine && startLine <= toLine) {
                    const code = fencedCodeText(state, startLine, endLine);
                    if (code) decos.push(Decoration.widget({ widget: new CodeCopyWidget(code), side: 1 }).range(state.doc.line(startLine).to));
                  }
                  return;
                }
                if (name === "CodeInfo") {
                  if (!activeLines.has(state.doc.lineAt(node.from).number)) decos.push(CODE_INFO.range(node.from, node.to));
                  return;
                }

                // Tables: when inactive they are replaced by a block widget
                // (tableField), so skip their children here to avoid overlap.
                // When active, descend so the raw markdown stays editable.
                if (name === "Table") {
                  // The table's range as the widget has it (`tableAt`, ending
                  // where Markdown ends the table), so this skip and the widget
                  // agree (review of 18.12., tabelle-im-container, F2).
                  const block = tableAt(state, node);
                  const startLine = state.doc.lineAt(block.from).number;
                  const endLine = state.doc.lineAt(block.to).number;
                  let active = false;
                  for (let i = startLine; i <= endLine; i++) if (activeLines.has(i)) { active = true; break; }
                  if (!active) {
                    inactiveTableRanges.push([block.from, block.to]);
                    // Lines lezer counts to the node and Markdown does not (a
                    // lazy line, a row indented four or more) are text below
                    // the widget: their children are decorated as text is.
                    if (block.to >= node.to) return false;
                  }
                  return;
                }

                const lineNo = state.doc.lineAt(node.from).number;
                const lineActive = activeLines.has(lineNo);

                // Block-level marks reveal the whole line when the caret is on it
                // (both styles): they belong to the line being edited.
                if (name === "HorizontalRule") {
                  if (lineActive) return;
                  hrLines.add(lineNo);
                  decos.push(HIDE.range(node.from, node.to));
                  return;
                }
                if (name === "TaskMarker") {
                  const text = state.doc.sliceString(node.from, node.to);
                  const checked = /[xX]/.test(text);
                  // A done task reads like one (finding 2026-09-19): muted and
                  // struck through, as the task view, the board checklist and
                  // the note cards have drawn it all along. A MARK over the
                  // text only - the box and the bullet stay as they are - and
                  // also while the caret is on the line: the task is still done.
                  const taskLine = state.doc.lineAt(node.from);
                  const textFrom = Math.min(node.to + 1, taskLine.to);
                  if (checked && textFrom < taskLine.to) {
                    decos.push(Decoration.mark({ class: "cm-md-task-done" }).range(textFrom, taskLine.to));
                  }
                  if (lineActive) return;
                  // Toggle character sits between the brackets: "[ ]" -> index +1.
                  decos.push(
                    Decoration.replace({ widget: new TaskWidget(checked, node.from + 1) }).range(node.from, node.to)
                  );
                  return;
                }
                if (name === "ListMark") {
                  if (lineActive) return;
                  const text = state.doc.sliceString(node.from, node.to);
                  // The whitespace after the marker (one to four spaces, and
                  // many generators write three: `*   item`, `4.  item`) and a
                  // task box belong to the marker, not to the text (finding
                  // 2026-11-02). The preview keeps ONE space as the gap, as
                  // `- item` has it, and hides the rest - every item reads
                  // alike, however its source is spaced, as in the reading
                  // view. The list indent measures the same prefix
                  // (`listItemTextStart`), so wrapped lines start under the text.
                  const markLine = state.doc.lineAt(node.from);
                  const start = listItemTextStart(markLine.text, node.to - markLine.from);
                  const boxFrom = start.boxFrom === null ? null : markLine.from + start.boxFrom;
                  const textStart = markLine.from + start.textStart;
                  // After the box: one space stays, the rest is hidden.
                  if (boxFrom !== null && textStart > boxFrom + 4) decos.push(HIDE.range(boxFrom + 4, textStart));
                  if (/^[-*+]$/.test(text)) {
                    if (boxFrom !== null) {
                      // A task item: the marker and the whitespace up to the
                      // box are hidden so the checkbox sits flush like a bullet.
                      // `[/]` and `[-]` (E12) are no TaskMarker to the parser,
                      // so their box is drawn from here: same place, same widget.
                      decos.push(HIDE.range(node.from, boxFrom));
                      const kind = state.doc.sliceString(boxFrom + 1, boxFrom + 2);
                      if (kind === "/" || kind === "-") {
                        const cancelled = kind === "-";
                        decos.push(Decoration.replace({ widget: new TaskWidget(cancelled, boxFrom + 1, cancelled ? "cancelled" : "progress") }).range(boxFrom, boxFrom + 3));
                        if (cancelled && textStart < markLine.to) decos.push(Decoration.mark({ class: "cm-md-task-done" }).range(textStart, markLine.to));
                      }
                    } else {
                      const foldRange = listFoldRange(state, node.from);
                      decos.push(
                        bulletDecoFor(listDepthAt(state, node.from), foldRange !== null, foldRange !== null && isLineFolded(state, node.from)).range(node.from, node.to),
                      );
                      if (textStart > node.to + 1) decos.push(HIDE.range(node.to + 1, textStart));
                    }
                  } else {
                    // Ordered list numbers stay as they are written.
                    const end = boxFrom ?? textStart;
                    if (end > node.to + 1) decos.push(HIDE.range(node.to + 1, end));
                  }
                  return;
                }
                if (name === "HeaderMark" || name === "QuoteMark" || name === "CodeMark") {
                  if (lineActive) return;
                  // "# " and "> " marks: hide the single following space too —
                  // otherwise headings/quotes sit visibly indented by one
                  // character compared to body text (maintainer report
                  // 2026-07-06). CodeMark has no trailing-space semantics
                  // (backticks hug their content), and setext/closing marks are
                  // followed by a newline, which the guard leaves alone.
                  let end = node.to;
                  if (name !== "CodeMark" && state.doc.sliceString(end, end + 1) === " ") end += 1;
                  decos.push(HIDE.range(node.from, end));
                  return;
                }
                // Inline emphasis marks: precise reveal — only the span under the
                // cursor shows its (dimmed) markers, the rest of the line stays
                // formatted (Notion-like). The raw markdown is always reachable
                // through Source mode.
                if (name === "EmphasisMark" || name === "StrongEmphasisMark" || name === "StrikethroughMark") {
                  const parent = node.node.parent;
                  const sf = parent ? parent.from : node.from;
                  const st = parent ? parent.to : node.to;
                  if (cursorInRange(sf, st)) {
                    decos.push(Decoration.mark({ class: "cm-md-mark" }).range(node.from, node.to));
                    return;
                  }
                  decos.push(HIDE.range(node.from, node.to));
                  return;
                }
              },
            });
          }

          // Line decorations for blockquotes / callouts / horizontal rules.
          for (const [ln, cls] of quoteLineClass) {
            const line = state.doc.line(ln);
            decos.push(Decoration.line({ class: cls }).range(line.from));
          }
          for (const [ln, cls] of codeLineClass) {
            const line = state.doc.line(ln);
            decos.push(Decoration.line({ class: cls }).range(line.from));
          }
          for (const ln of hrLines) {
            const line = state.doc.line(ln);
            decos.push(Decoration.line({ class: "cm-md-hr-line" }).range(line.from));
          }

          // ==highlight== background (both modes); hide the == marks in live mode.
          for (const { from, to } of view.visibleRanges) {
            const searchFrom = Math.max(from, frontmatterEnd);
            if (searchFrom >= to) continue;
            const text = state.doc.sliceString(searchFrom, to);
            let m: RegExpExecArray | null;
            HIGHLIGHT_RE.lastIndex = 0;
            while ((m = HIGHLIGHT_RE.exec(text)) !== null) {
              const start = searchFrom + m.index;
              const end = start + m[0].length;
              // Skip matches inside a table rendered as a block widget.
              if (inactiveTableRanges.some(([f, t]) => start >= f && start < t)) continue;
              decos.push(Decoration.mark({ class: "cm-md-highlight" }).range(start + 2, end - 2));
              if (isLive && !cursorInRange(start, end)) {
                decos.push(HIDE.range(start, start + 2));
                decos.push(HIDE.range(end - 2, end));
              }
            }
          }

          // Dynamic date tokens @YYYY-MM-DD -> relative chip (live only); raw while
          // the cursor sits in the token so it stays editable.
          if (isLive) {
            for (const { from, to } of view.visibleRanges) {
              const searchFrom = Math.max(from, frontmatterEnd);
              if (searchFrom >= to) continue;
              const text = state.doc.sliceString(searchFrom, to);
              DATE_TOKEN_RE.lastIndex = 0;
              let dm: RegExpExecArray | null;
              while ((dm = DATE_TOKEN_RE.exec(text)) !== null) {
                const start = searchFrom + dm.index;
                const end = start + dm[0].length;
                if (inactiveTableRanges.some(([f, t]) => start >= f && start < t)) continue;
                if (cursorInRange(start, end)) continue; // editing -> show raw
                const iso = `${dm[1]}-${dm[2]}-${dm[3]}`;
                decos.push(Decoration.replace({ widget: new DateChipWidget(iso) }).range(start, end));
              }
            }
          }
        } catch (e) {
          // Never break editor rendering on a decoration error.
          console.error("[markdownDecorationPlugin] build error", e);
          return Decoration.none;
        }
        // Where the parse budget reads the note as text, the source shows, as in the reading view (L14).
        return withoutReadAsText(view.state, Decoration.set(decos, true));
      }
    },
    { decorations: (v) => v.decorations }
  );
}
