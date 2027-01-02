/**
 * How much inline Markdown a parser is given to read at once — the ONE rule
 * for every parse of a note's text: the index, the note source (outline,
 * journal, embedded sections), the reading view and the editor.
 *
 * The parsers do not read inline syntax in linear time. At each `]` the
 * CommonMark parser (micromark) looks back over everything it has read in the
 * paragraph for a `[` to close; at each `*`, `_` and `~` it looks back for an
 * opener of the same kind. Where there is none, every one of those characters
 * walks the whole paragraph again: a line of 100 000 `]` took the reading view
 * minutes (open-items plan 3.133 no. 4), and so did 1 250 lines of 80 `]`
 * without a blank line between them — the work belongs to a PARAGRAPH, not to
 * a line. The editor's parser (Lezer) does the same for emphasis. A note that
 * syncs in from someone else could hold such a paragraph on purpose.
 *
 * So the work of a paragraph is bounded by what it can cost
 * (`inlineParseCost`): how far the parser looks back, summed over every `]`,
 * `*`, `_` and `~` that makes it look — to the opener it finds, or to the
 * start of the paragraph where it finds none — read in one linear pass with
 * CommonMark's rules for what can open and close. Written Markdown costs
 * little by that measure, however long: a link or an emphasis finds its
 * opener a few characters back. A stretch over the budget is read as WRITTEN
 * — its characters are text, nothing in it is a link, a picture or emphasis
 * — and everything else in the note is read as before. At the budget, the
 * slowest paragraph found takes the desktop's parser a quarter of a second.
 *
 * What a paragraph is, is read line by line and in linear time, without a
 * parse: a run of lines without a blank line between them, up to the next
 * heading or list item (each begins inline content of its own; block quote
 * markers are read past). Two kinds of lines inside such a run are no
 * paragraph text and are measured on their own or not at all: the lines of
 * fenced code (no inline syntax is read in them) and the rows of a table
 * (each cell is read for itself). A table as a whole has a budget of its
 * own (`TABLE_READ_BUDGET`), for the memory its parse takes: since GFM
 * tables 2.1.2 the table parser reads a table in time linear in its cells
 * (Gesamtplan Leistung L13), but every cell is a parse of its own, and the
 * events of a large table are held until its tree is built. Fenced code is
 * recognised only where every Markdown reader agrees it is what it looks
 * like; anything less certain is measured with the lines around it. A table
 * is recognised wherever one can stand — behind quote markers at any depth
 * (an Obsidian callout), in a list item, in a footnote, right behind a
 * paragraph line — and read generously. Either mistake can only make a
 * stretch be read as written, never let one through that costs more.
 *
 * Before 2026-11 the index alone had a rule, a line of more than 10 000
 * characters (`VaultIndexer`); it stays, because the index's rows depend on
 * it. It neither caught the paragraph of short lines nor did it need to stop
 * a long line of plain text.
 */

import { frontmatterSpan, opensUnclosedProperties } from "./frontmatter-block.js";
import { readerWikiLink, readerWikiLinkLead } from "./readerWikiLink.js";
import { BLOCK_STAGE_COST, ITEM_START, LEAF_ATX_HEADING, LEAF_FENCED_CODE, LEAF_PARAGRAPH, LEAF_SETEXT_HEADING, LEAF_TABLE, LEAF_TABLE_ROW, LINE_BLOCK_START, LINE_PIECE_START, LINE_TOP_BEGINS, lineStartsOf as stageLineStarts, readNoteBlocks, type BlockStageStats, type NoteBlocks } from "./blockStage.js";

/** The most `inlineParseCost` a stretch may have and still be parsed as Markdown. */
export const INLINE_PARSE_BUDGET = 15_000_000;

/** A range of a text, in UTF-16 units: `from` inclusive, `to` exclusive. */
export interface BoundedRange {
  from: number;
  to: number;
  /** A table read as written: its range starts behind the markers of each line, and every character of it stands in. */
  table?: true;
  /** A block read as text to keep the note in its budget (`NOTE_BUDGET`): every character stands in, its markers too, and it is read as a paragraph. */
  block?: true;
}

const WHITESPACE = /\s/u;
const PUNCTUATION = /[\p{P}\p{S}]/u;
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/;

/** How a character next to a delimiter run is classed: white space (and the edge of the paragraph), punctuation, other. */
function classOf(ch: string | undefined): "space" | "punct" | "other" {
  if (ch === undefined || WHITESPACE.test(ch)) return "space";
  return PUNCTUATION.test(ch) ? "punct" : "other";
}

/** A run of `*`, `_` or `~` that may still close a later one. */
interface Opener {
  marker: string;
  at: number;
  length: number;
  original: number;
  canClose: boolean;
}

/**
 * What reading `text[from, to)` as one paragraph can cost a parser: for each
 * `]`, the distance back to the `[` it closes, or to the start where there
 * is none; for each run of `*`, `_`, `~` that can close, the distance back to
 * the run it closes, or to the start. CommonMark's flanking rules decide what
 * can open and close; where its rule of three — or a run of another length,
 * for `~` — keeps the nearest opener from matching, the run counts as one
 * that finds none, which can only make the measure larger than the parser's
 * work. A backslash escape is no delimiter.
 */
export function inlineParseCost(text: string, from = 0, to = text.length): number {
  let cost = 0;
  const brackets: number[] = [];
  const openers: Opener[] = [];
  for (let at = from; at < to; at++) {
    const ch = text[at];
    if (ch === "\\") {
      if (at + 1 < to && ASCII_PUNCTUATION.test(text[at + 1])) at++;
      continue;
    }
    if (ch === "[") {
      brackets.push(at);
      continue;
    }
    if (ch === "]") {
      const open = brackets.pop();
      cost += at - (open ?? from);
      continue;
    }
    if (ch !== "*" && ch !== "_" && ch !== "~") continue;
    let end = at;
    while (end < to && text[end] === ch) end++;
    const length = end - at;
    const before = classOf(at > from ? text[at - 1] : undefined);
    const after = classOf(end < to ? text[end] : undefined);
    const left = after !== "space" && (after !== "punct" || before !== "other");
    const right = before !== "space" && (before !== "punct" || after !== "other");
    const canOpen = ch === "_" ? left && (!right || before === "punct") : left;
    const canClose = ch === "_" ? right && (!left || after === "punct") : right;
    let rest = length;
    if (ch === "~" && length > 2) {
      // Three or more tildes are text to the strikethrough reader.
      at = end - 1;
      continue;
    }
    if (canClose) {
      while (rest > 0) {
        const top = openers[openers.length - 1];
        const matches = top !== undefined && top.marker === ch && (ch === "~"
          ? top.original === length
          : !((top.canClose || canOpen) && (top.original + length) % 3 === 0 && !(top.original % 3 === 0 && length % 3 === 0)));
        if (!matches) {
          cost += at - from;
          break;
        }
        cost += at - top.at;
        const use = ch === "~" ? rest : top.length >= 2 && rest >= 2 ? 2 : 1;
        top.length -= use;
        rest -= use;
        if (top.length <= 0) openers.pop();
      }
    }
    if (rest > 0 && canOpen) openers.push({ marker: ch, at, length: rest, original: length, canClose });
    at = end - 1;
  }
  return cost;
}

/**
 * The fewest characters of a note that may hold a part not read
 * (`ReadAsTextParts.unread`): each character adds to a paragraph's cost at
 * most its distance from the paragraph's start (`inlineParseCost`), so a
 * paragraph of n characters costs at most n(n − 1)/2, and over the budget it is
 * from 5 478 characters (a paragraph of `]`); a block the note's budget cannot
 * cut needs a note far larger. A rename reads the notes this large that may
 * name the renamed one (`notesThatMayNameUnread`).
 */
export const SMALLEST_UNREAD_CHARS = Math.ceil((1 + Math.sqrt(1 + 8 * INLINE_PARSE_BUDGET)) / 2);

/** Whether `text[from, to)`, read as one paragraph, costs more than the budget. */
export function exceedsInlineParseBudget(text: string, from = 0, to = text.length): boolean {
  // A stretch too short to reach the budget even if every character looked back to its start.
  const length = to - from;
  if (length * length <= INLINE_PARSE_BUDGET) return false;
  let closing = 0;
  for (let at = from; at < to; at++) if (text.charCodeAt(at) === 0x5d) closing++;
  return closing > MAX_CLOSING_BRACKETS || inlineParseCost(text, from, to) > INLINE_PARSE_BUDGET;
}

/**
 * The most `]` a stretch may hold and still be parsed as Markdown. The
 * editor's parser (Lezer) looks back over everything it has read in the block
 * each time a link closes, even one that finds its `[` next to it: a block of
 * 24 000 lines, each with a link and a wiki link, took it eleven seconds, 6 000 a
 * fifth of a second. No paragraph a person writes holds this many.
 */
export const MAX_CLOSING_BRACKETS = 20_000;

export interface ScanLine {
  from: number;
  /** End of the line's text, before its line break. */
  to: number;
  text: string;
}

function splitLines(text: string): ScanLine[] {
  const lines: ScanLine[] = [];
  // A byte order mark is no character of the first line: the parser leaves it out, so a table may start right behind it.
  let from = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (let at = from; at <= text.length; at++) {
    const code = at < text.length ? text.charCodeAt(at) : -1;
    if (code === 0x0a || code === 0x0d || code === -1) {
      lines.push({ from, to: at, text: text.slice(from, at) });
      if (code === 0x0d && text.charCodeAt(at + 1) === 0x0a) at++;
      from = at + 1;
    }
  }
  return lines;
}

const isBlank = (line: string): boolean => {
  for (let at = 0; at < line.length; at++) {
    const code = line.charCodeAt(at);
    if (code !== 0x20 && code !== 0x09) return false;
  }
  return true;
};

/** The column a line's text starts at, a tab advancing to the next multiple of four, as CommonMark counts. */
const indentOf = (line: string): number => {
  let column = 0;
  for (let at = 0; at < line.length; at++) {
    if (line[at] === " ") column++;
    else if (line.charCodeAt(at) === 0x09) column += 4 - (column % 4);
    else break;
  }
  return column;
};

/**
 * Whether the parser opens no quote, list item or footnote anywhere in
 * `text`: a note whose first line is `---` (behind a byte order mark, with
 * blanks after it) and no later line closes it (`opensUnclosedProperties`). The properties reader of
 * `remark-frontmatter` takes that line for the start of a properties block
 * that never ends, and from then on the parser reads `> b` and `- a` as text,
 * also behind a blank line — and as rows under a table.
 */
export function opensNoContainers(text: string): boolean {
  // The one definition of the properties block decides where one opens and closes.
  return opensUnclosedProperties(text);
}

/**
 * Where a table line's content starts behind the markers of the blocks it
 * stands in, and how many block quotes those are: blanks, `>` at any depth,
 * and — on a table's first line only, where a block can open — a list
 * marker or a footnote label. A table stands wherever these stand: in a
 * quote or an Obsidian callout, in a list item, in a quote in a list, in a
 * list in a quote, in a footnote. Read generously: a line taken for a table
 * row that the parser reads otherwise only makes the measure stricter.
 */
export function tableLineStart(line: string, first: boolean, containers = true): { depth: number; at: number; prefix: number[] } {
  let at = 0;
  let depth = 0;
  if (!containers) {
    while (line[at] === " " || line[at] === "\t") at++;
    return { depth, at, prefix: [] };
  }
  // What every later line of the table must repeat: -1 a quote marker, n >= 0 an indent of n blanks.
  const prefix: number[] = [];
  for (;;) {
    const lead = at;
    while (line[at] === " " || line[at] === "\t") at++;
    if (line[at] === ">") {
      at++;
      depth++;
      prefix.push(-1);
      if (line[at] === " " || line[at] === "\t") at++;
      continue;
    }
    if (first) {
      const item = /^(?:[-+*]|\d{1,9}[.)])([ \t]+)/.exec(line.slice(at));
      if (item) {
        // The item's content column: behind the marker and its blanks, or one blank where more than four follow.
        const marker = item[0].length - item[1].length;
        prefix.push(at - lead + marker + (item[1].length > 4 ? 1 : item[1].length));
        at += item[0].length;
        continue;
      }
      const footnote = /^\[\^(?:\\[^]|[^\]\\ \t])+\]:[ \t]*/.exec(line.slice(at));
      if (footnote) {
        // A footnote's later lines are indented by four.
        prefix.push(at - lead + 4);
        at += footnote[0].length;
        continue;
      }
    }
    return { depth, at, prefix };
  }
}

/**
 * A table's delimiter row: cells of `-` with an optional `:` on either side.
 * Without a `|` it needs a `:` (`:-` is one, `--` underlines a heading).
 */
/** Whether `line[at]` is a blank or a tab. */
function blankAt(line: string, at: number): boolean {
  const code = line.charCodeAt(at);
  return code === 0x20 || code === 0x09;
}

function delimiterRowCells(line: string): number | null {
  if (indentOf(line) > 3) return null;
  // In place, without a copy of the line or of its cells: the scan asks it of every line under one with a pipe.
  let from = 0;
  let to = line.length;
  while (from < to && blankAt(line, from)) from++;
  while (to > from && blankAt(line, to - 1)) to--;
  let marked = false;
  for (let at = from; at < to && !marked; at++) marked = line.charCodeAt(at) === 0x7c || line.charCodeAt(at) === 0x3a;
  if (!marked) return null;
  // One pipe in front and one behind are no cell boundaries.
  if (line.charCodeAt(from) === 0x7c) from++;
  if (to > from && line.charCodeAt(to - 1) === 0x7c) to--;
  let cells = 0;
  for (let start = from; ; ) {
    let end = start;
    while (end < to && line.charCodeAt(end) !== 0x7c) end++;
    let a = start;
    let b = end;
    while (a < b && blankAt(line, a)) a++;
    while (b > a && blankAt(line, b - 1)) b--;
    if (a < b && line.charCodeAt(a) === 0x3a) a++;
    const dashes = a;
    while (a < b && line.charCodeAt(a) === 0x2d) a++;
    if (a === dashes) return null;
    if (a < b && line.charCodeAt(a) === 0x3a) a++;
    if (a !== b) return null;
    cells++;
    if (end >= to) return cells;
    start = end + 1;
  }
}

/** The characters of inline syntax a table's weight counts (`tableReadCost`): each opens or closes a construct the parser keeps events for. */
const TABLE_SYNTAX = "\\[]*_~`<&!$";

/** What a row weighs against a character: each row is a node of its own, with its own events. */
export const TABLE_ROW_WEIGHT = 832;

/** What a cell weighs against a character, filled or empty: each cell's content is a parse of its own, with its own events. */
export const TABLE_CELL_WEIGHT = 204;

/** What a character of inline syntax weighs against a plain one. */
export const TABLE_SYNTAX_WEIGHT = 122;

/** What each autolink literal a row may hold weighs (`tableRowParts`): a link node of its own, without a character of syntax. */
export const TABLE_LITERAL_WEIGHT = 160;

/** What each start of a run of address characters weighs (`tableRowParts`): the parser tries an address there and holds the cell's text in pieces. */
export const TABLE_WORD_WEIGHT = 171;

/**
 * What each `[^` weighs: a footnote reference where a definition exists.
 * Low since 2026-11-15: the calibration lifts each shape by the part that
 * lifts it most for what it costs a word and a link, and the measured
 * reference shapes reach the budget / 0.9 mostly by their syntax and words.
 * A reference glued to the word before it (`[^1][^1]…`) counts as a word of
 * its own, and so does a link or image (`tableRowParts`): without that, 120
 * of them in a cell were one word and ran the parse out of memory at the
 * budget (review, 2026-11-16).
 */
export const TABLE_REFERENCE_WEIGHT = 63;

/**
 * What each `](` (and each `[[`, which the reading view shows as a Markdown
 * link) weighs: the destination of a link or image, a node with a child and
 * many events (151 rows of 80 such links fill 128 MB).
 */
export const TABLE_LINK_WEIGHT = 316;

/**
 * What the reading view's own plugins make of a row: a tag pill and a
 * highlight are covered by the word weight (`readerTableBudget.test.tsx`
 * holds them). A formula weighs nothing here: the table budget weighs what
 * the parsers make of a table's structure; what KaTeX lays out of a formula
 * is the desktop reading view's, unbounded as on `main`, and the memory of a
 * whole note there is L14's (coordination, 2026-11-18).
 */
export const TABLE_TAG_WEIGHT = 0;
export const TABLE_MARK_WEIGHT = 0;

/** What each block marker in front of a table line weighs: a quote's `>`, a list item's or a footnote's indent; each is events of its own on every line. */
export const TABLE_MARKER_WEIGHT = 72;

/**
 * What the markers in front of a table line weigh (`prefix`, the line up to
 * its row): one per character, and `TABLE_MARKER_WEIGHT` for each quote
 * marker and once for a list item's or a footnote's marker or indent.
 */
export function tableMarkerCost(prefix: string): number {
  return prefix.length + TABLE_MARKER_WEIGHT * tableMarkerCount(prefix);
}

/**
 * The blocks a table line's prefix opens or continues, one per level: each
 * `>`, each list marker, and for the indent of a list item's later lines one
 * per two blanks (a quote twelve deep is twelve, an item twelve deep, whose
 * rows are indented by 24, twelve as well). Each level is events of its own
 * on every line: a table twelve quotes deep ran the parse out of memory at
 * the budget while its markers weighed nothing.
 */
export function tableMarkerCount(prefix: string): number {
  let levels = 0;
  let blanks = 0;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i];
    if (ch === ">" || ch === "-" || ch === "+" || ch === "*" || ch === ")" || ch === ".") {
      // A quote marker or a list marker (`-`, `+`, `*`, or the `.`/`)` behind an item's number): the blank behind it belongs to it.
      if (ch === ">" || ch === "-" || ch === "+" || ch === "*" || /\d/.test(prefix[i - 1] ?? "")) levels++;
      if (prefix[i + 1] === " " || prefix[i + 1] === "\t") i++;
    } else if (ch === " " || ch === "\t") {
      blanks += ch === "\t" ? 4 : 1;
    }
  }
  return levels + Math.floor(blanks / 2);
}

/**
 * The parts of the table row `text[from, to)` its weight is made of, its
 * cells counted the way the table parser counts them: a `|` is a cell
 * boundary unless an odd number of backslashes stands right in front of it
 * (`\|` is a pipe in the cell, `\\|` a backslash and a boundary, `\\\|` again
 * a pipe), also inside a code span; every stretch between two boundaries is a
 * cell, empty or not; the stretch before the first and after the last
 * boundary is one only when it holds something (a row without outer pipes
 * has one cell more than boundaries), and a row is at least one cell (`|`
 * alone is one). `literals` counts what may start a link without any
 * syntax around it (GFM's autolink literals): each `@`, `www.`, `://`,
 * `mailto:` and `xmpp:`. `links` counts each `](`, a Markdown link's or
 * image's destination. A row with a wiki link weighs, part by part, the more
 * of the row as written and the row as the reading view writes it
 * (`shownRow`), so that the index never decides with the lighter reading;
 * `asRead: false` weighs it as written only. `words` counts the words of a row — runs of
 * characters other than blanks and cell boundaries, in any script: the text
 * of a cell is held in a piece for each until the cell is read (at an ASCII
 * one the parser also tries an e-mail address), and `| a a a … |`, a row of
 * numbers, or `中文 中文 …` costs the parser more than its characters say
 * (measured 2026-11-13: 999, 1 498 and 1 443 rows under 128 MB). `references` counts `[^`, a
 * footnote reference where a definition exists. `tags` and `marks` count
 * what the reading view's own plugins make nodes of: a `#` that may start a
 * tag, a `==`. Each `[` glued to the word
 * before it — a reference, a link, a reference link, an image not at the
 * word's start, not a wiki link's second — counts as a word as well, and an
 * `@date` the reading view writes anew as what it writes
 * (`RELATIVE_DATE_SHOWN_CHARS`). `text[from, to)` is the row behind its
 * container markers (`tableLineStart`).
 */
export function tableRowParts(text: string, from: number, to: number, asRead = true): TableRowParts {
  const written = rowParts(text, from, to);
  if (!asRead) return written;
  // A row heavier than the whole budget as written puts its table over the budget either way: the reading view's
  // writing of it, as long as the row or longer, is not built (review, 2026-11-16: a row of 1.5 MB of `[[x` ran the
  // scan out of memory there, where main took 36 ms).
  if (partsCost(written, 0) > TABLE_READ_BUDGET) return written;
  const links = wikiLinksOfRow(text, from, to);
  if (links === undefined) return written;
  // Nor is it built where it is longer than the budget at the least (review, 2026-11-16: a cell of five million
  // characters of CJK in a wiki link, light as written, is ten times as long with its target encoded): the row
  // weighs that length, and its table is over the budget.
  const atLeast = shownLengthAtLeast(links);
  if (TABLE_ROW_WEIGHT + atLeast > TABLE_READ_BUDGET) return { ...written, chars: Math.max(written.chars, atLeast) };
  const shown = shownRow(links);
  // The reading view reads the row as it writes it: each part weighs the more of the two.
  const read = rowParts(shown, 0, shown.length);
  return {
    chars: Math.max(written.chars, read.chars),
    boundaries: Math.max(written.boundaries, read.boundaries),
    cells: Math.max(written.cells, read.cells),
    syntax: Math.max(written.syntax, read.syntax),
    literals: Math.max(written.literals, read.literals),
    words: Math.max(written.words, read.words),
    references: Math.max(written.references, read.references),
    links: Math.max(written.links, read.links),
    tags: Math.max(written.tags, read.tags),
    marks: Math.max(written.marks, read.marks),
  };
}

/** The wiki links of a table row (`wikiLinksOfRow`): the row, and for each link its `[[`, its `]]` and whether it is an embed (`![[`), three numbers a link. */
interface RowWikiLinks {
  row: string;
  links: number[];
}

/**
 * The wiki links of the row `text[from, to)`, as the parser finds them in a
 * table: the row is split into cells at each bar no backslash stands in front
 * of, before anything else is read; in a cell, an escaped character and a code
 * span come first, and a link runs from a `[[` (a `![[`) to the first `]]` of
 * its cell (`wikiLinkSyntax.ts`). `undefined` for a row without one.
 */
function wikiLinksOfRow(text: string, from: number, to: number): RowWikiLinks | undefined {
  // Most rows hold no `[[`: looked for in place, with no copy of the row and no search past its end.
  let opens = false;
  for (let i = from + 1; i < to && !opens; i++) opens = text.charCodeAt(i) === 0x5b && text.charCodeAt(i - 1) === 0x5b;
  if (!opens) return undefined;
  // The row on its own, so that no search runs past its end (a table of many rows stays linear).
  const row = text.slice(from, to);
  const links: number[] = [];
  // The cell's end: the next bar without a backslash in front of it.
  let cellEnd = -1;
  const endOfCell = (at: number) => {
    let i = at;
    while (i < row.length && !(row.charCodeAt(i) === 0x7c && !escaped(row, i))) i++;
    return i;
  };
  // A run of backticks closes at the next run as long in the cell: where each run of a length stands, found once.
  // Each list is walked once per cell by its cursor, as the places asked for only move right (a row of many spans stays linear).
  let ticksCell = -1;
  let ticks = new Map<number, number[]>();
  let cursors = new Map<number, number>();
  const closingRun = (at: number, length: number) => {
    if (ticksCell !== cellEnd) {
      ticksCell = cellEnd;
      ticks = new Map();
      cursors = new Map();
      for (let i = at; i < cellEnd; i++) {
        if (row[i] !== "`" || row[i - 1] === "`") continue;
        let run = 1;
        while (row[i + run] === "`") run++;
        const list = ticks.get(run) ?? [];
        list.push(i);
        ticks.set(run, list);
      }
    }
    const list = ticks.get(length);
    if (!list) return -1;
    let next = cursors.get(length) ?? 0;
    while (next < list.length && list[next] <= at) next++;
    cursors.set(length, next);
    return next < list.length ? list[next] : -1;
  };
  // Where each `]]` of the row stands, found once; a cursor walks them to the right.
  const closes: number[] = [];
  for (let at = row.indexOf("]]"); at >= 0; at = row.indexOf("]]", at + 1)) closes.push(at);
  let nextClose = 0;
  let closeCell = -1;
  let close = -1;
  for (let i = 0; i < row.length; i++) {
    if (i > cellEnd) cellEnd = endOfCell(i);
    const c = row.charCodeAt(i);
    if (c === 0x5c) i++;
    else if (c === 0x60) {
      let run = 1;
      while (row.charCodeAt(i + run) === 0x60) run++;
      const end = closingRun(i, run);
      i = end < 0 ? i + run - 1 : end + run - 1;
    } else if (c === 0x5b && row.charCodeAt(i + 1) === 0x5b) {
      if (closeCell !== cellEnd || close < i + 2) {
        closeCell = cellEnd;
        while (nextClose < closes.length && closes[nextClose] < i + 2) nextClose++;
        close = nextClose < closes.length ? closes[nextClose] : -1;
        if (close + 2 > cellEnd) close = -1;
      }
      if (close < 0) {
        // No `]]` in the cell: no `[[` of it opens a link.
        i = cellEnd;
        continue;
      }
      if (close > i + 2) links.push(i, close, i > 0 && row[i - 1] === "!" && !escaped(row, i - 1) ? 1 : 0);
      i = close + 1;
    }
  }
  return links.length === 0 ? undefined : { row, links };
}

/**
 * The row as the reading view writes it: each wiki link the Markdown link
 * `readerWikiLink` makes of it, its label spelled out and its target encoded
 * (`[[中文]]` is `[中文](wiki://%E4%B8%AD%E6%96%87)`).
 */
function shownRow({ row, links }: RowWikiLinks): string {
  const pieces: string[] = [];
  let copied = 0;
  for (let k = 0; k < links.length; k += 3) {
    const [open, close, embed] = [links[k], links[k + 1], links[k + 2] === 1];
    pieces.push(row.slice(copied, embed ? open - 1 : open), readerWikiLinkLead(row, embed ? open - 1 : open, embed), readerWikiLink(row.slice(open + 2, close), embed, undefined, false).text);
    copied = close + 2;
  }
  pieces.push(row.slice(copied));
  return pieces.join("");
}

/**
 * The fewest characters `shownRow` can write, counted without writing them:
 * the row less its wiki links, and for each link at least its label and its
 * target percent-encoded behind `](wiki://` (an embed at least
 * `![img](wiki-image://` and its target).
 */
function shownLengthAtLeast({ row, links }: RowWikiLinks): number {
  let length = row.length;
  for (let k = 0; k < links.length; k += 3) {
    const [open, close, embed] = [links[k], links[k + 1], links[k + 2] === 1];
    const inner = open + 2;
    // The name ends in front of the first bar of the link, and in front of the backslash that keeps the bar in its cell (`wikiLinkParts`).
    let bar = row.indexOf("|", inner);
    if (bar >= close) bar = -1;
    const headEnd = bar < 0 ? close : row[bar - 1] === "\\" ? bar - 1 : bar;
    const label = bar < 0 ? close - inner : close - bar - 1;
    const target = encodedLength(row, inner, headEnd);
    length -= close + 2 - (embed ? open - 1 : open);
    length += embed ? "![img](wiki-image://)".length + target : "[](wiki://)".length + label + target;
    // The comment in front of a link behind a `]` is written too.
    length += readerWikiLinkLead(row, embed ? open - 1 : open, embed).length;
  }
  return length;
}

/** How long `encodeURIComponent` (and `readerWikiLink`'s encoding of `()!'*`) writes `text[from, to)`, counted without writing it. */
function encodedLength(text: string, from: number, to: number): number {
  let length = 0;
  for (let i = from; i < to; i++) {
    const code = text.charCodeAt(i);
    if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x2d || code === 0x2e || code === 0x5f || code === 0x7e) length += 1;
    else if (code < 0x80) length += 3;
    else if (code < 0x800) length += 6;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < to) {
      // A pair of surrogates is one character of four bytes.
      length += 12;
      i++;
    } else length += 9;
  }
  return length;
}

/** Whether a backslash stands in front of `text[at]` that is not itself escaped. */
function escaped(text: string, at: number): boolean {
  let backslashes = 0;
  while (at - backslashes - 1 >= 0 && text[at - backslashes - 1] === "\\") backslashes++;
  return backslashes % 2 === 1;
}

/** What `rowParts` does at an ASCII character: 1 counts it as inline syntax (`TABLE_SYNTAX`), 2 looks closer at it. */
const ROW_CHAR = (() => {
  const table = new Uint8Array(128);
  for (const ch of TABLE_SYNTAX) table[ch.charCodeAt(0)] |= 1;
  for (const ch of "@:wWmMxX[]=#") table[ch.charCodeAt(0)] |= 2;
  return table;
})();

function rowParts(text: string, from: number, to: number): TableRowParts {
  let boundaries = 0;
  let cells = 0;
  let syntax = 0;
  let literals = 0;
  let words = 0;
  let references = 0;
  let links = 0;
  let tags = 0;
  let marks = 0;
  let inWord = false;
  let wordStart = -1;
  // What the reading view writes for an `@date` beyond the characters it stands in.
  let shownChars = 0;
  let backslashes = 0;
  // Whether the stretch since the last boundary (or the row's start) holds anything.
  let held = false;
  // Character codes and a table of what to do with each: the scan runs at every pause in typing (review, 2026-11-17).
  for (let i = from; i < to; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x7c && (backslashes & 1) === 0) {
      // A stretch between two boundaries is a cell; the one before the first only when it holds something.
      if (boundaries > 0 || held) cells++;
      boundaries++;
      held = false;
      inWord = false;
      backslashes = 0;
      continue;
    }
    if (c === 0x20 || c === 0x09) {
      inWord = false;
      backslashes = 0;
      continue;
    }
    held = true;
    const what = c < 128 ? ROW_CHAR[c] : 0;
    if (what !== 0) {
      if (what & 1) syntax++;
      if (what & 2) {
        switch (c) {
          case 0x40: // @
            literals++;
            if (isRelativeDate(text, i, to)) {
              shownChars += RELATIVE_DATE_SHOWN_CHARS;
              words += RELATIVE_DATE_SHOWN_WORDS;
            }
            break;
          case 0x3a: // :
            if (text.charCodeAt(i + 1) === 0x2f && text.charCodeAt(i + 2) === 0x2f) literals++;
            break;
          // The parser links `www.`, `mailto:` and `xmpp:` in any case: `WWW.a.b` is a link.
          case 0x77:
          case 0x57:
            if (lowerIs(text, i + 1, "ww.")) literals++;
            break;
          case 0x6d:
          case 0x4d:
            if (lowerIs(text, i + 1, "ailto:")) literals++;
            break;
          case 0x78:
          case 0x58:
            if (lowerIs(text, i + 1, "mpp:")) literals++;
            break;
          case 0x5b: // [
            // A reference or a link glued to the word before it starts a piece of the cell's text as a word does:
            // `[^1][^1]…`, `[l](u)[l](u)…` and `[r][r]…` are one word but as many pieces. Not the second `[` of a wiki
            // link, nor the `[` of an image that opens the word.
            if (inWord && text.charCodeAt(i - 1) !== 0x5b && !(wordStart === i - 1 && text.charCodeAt(i - 1) === 0x21)) words++;
            if (text.charCodeAt(i + 1) === 0x5e) references++;
            break;
          case 0x5d: // ]
            if (text.charCodeAt(i + 1) === 0x28) links++;
            break;
          case 0x3d: // =
            if (text.charCodeAt(i + 1) === 0x3d) marks++;
            break;
          case 0x23: { // #
            const before = i === from ? -1 : text.charCodeAt(i - 1);
            const after = text.charCodeAt(i + 1);
            if ((before === -1 || before === 0x20 || before === 0x09 || before === 0x7c) && i + 1 < to && after !== 0x20 && after !== 0x23) tags++;
            break;
          }
        }
      }
    }
    // A word: a run of characters other than blanks and cell boundaries, in any script.
    if (!inWord) {
      words++;
      wordStart = i;
      inWord = true;
    }
    backslashes = c === 0x5c ? backslashes + 1 : 0;
  }
  if (held) cells++;
  // A row is at least one cell: `|` alone is one, empty.
  if (cells === 0 && boundaries > 0) cells = 1;
  return { chars: to - from + shownChars, boundaries, cells, syntax, literals, words, references, links, tags, marks };
}

/**
 * What the reading view writes for an `@2026-03-04` beyond the eleven
 * characters and one word it stands in (`formatRelativeDate` in
 * packages/ui): a word for a day up to two away or the date, in the app's
 * language — at most "depois de amanhã" (16 characters, three words) and
 * "2026. 03. 04." (three words).
 */
const RELATIVE_DATE_SHOWN_CHARS = 5;
const RELATIVE_DATE_SHOWN_WORDS = 2;

/** Whether `text[at]` is the `@` of a date the reading view writes anew (`relativeDates` in noteSource.ts): not glued to a word or an escape. */
function isRelativeDate(text: string, at: number, to: number): boolean {
  if (at + 11 > to || /[\w\\]/.test(text[at - 1] ?? "")) return false;
  return /^\d{4}-\d{2}-\d{2}(?!\w)/.test(text.slice(at + 1, at + 12));
}

/** The parts of a table row's weight (`tableRowParts`). */
export interface TableRowParts {
  chars: number;
  boundaries: number;
  cells: number;
  syntax: number;
  literals: number;
  words: number;
  references: number;
  links: number;
  tags: number;
  marks: number;
}

/** Whether `text` holds `lower` at `at`, its letters in either case. */
function lowerIs(text: string, at: number, lower: string): boolean {
  for (let k = 0; k < lower.length; k++) {
    const code = text.charCodeAt(at + k);
    const want = lower.charCodeAt(k);
    if (code !== want && !(want >= 0x61 && want <= 0x7a && code === want - 0x20)) return false;
  }
  return true;
}


/**
 * The parts of the table rows the latest two scans weighed, by the row and
 * the character in front of it and the six behind it (all `tableRowParts`
 * reads): the scan runs at every pause in typing, and the rows of a table
 * mostly stay as they were (review, 2026-11-17: a table of 1 MB with a wiki
 * link in each row took 115 ms a scan, `main` 5 ms). Two scans, so that what
 * is kept is the rows of at most two texts.
 */
let rowsWeighed = new Map<string, TableRowParts>();
let rowsWeighedBefore = new Map<string, TableRowParts>();
/**
 * The most rows a scan keeps for the next (`rememberedRowParts`): a table of 344 000 rows of wiki links kept 60 MB
 * of them, and the index of the phone ran out of 128 MB beside the note's text and its parse (`tablewiki` at ten
 * times its edge). The rows behind are weighed as before, without being kept.
 */
const ROWS_REMEMBERED = 20_000;

/** `tableRowParts(text, from, to)`, from the latest two scans where the row was weighed there. */
function rememberedRowParts(text: string, from: number, to: number): TableRowParts {
  // The row and what `tableRowParts` reads around it: the character in front, and up to `mailto:` behind its end.
  const key = text.slice(Math.max(0, from - 1), to + 7);
  let parts = rowsWeighed.get(key);
  if (parts === undefined) {
    parts = rowsWeighedBefore.get(key) ?? tableRowParts(text, from, to);
    if (rowsWeighed.size < ROWS_REMEMBERED) rowsWeighed.set(key, parts);
  }
  return parts;
}

/**
 * What reading the table row `text[from, to)` weighs: `TABLE_ROW_WEIGHT`,
 * one per character, `TABLE_CELL_WEIGHT` per cell, `TABLE_SYNTAX_WEIGHT` per
 * character of inline syntax; the markers in front of it weigh on their own
 * (`tableMarkerCost`). The weights are an upper bound, not a fit (`scripts/perf/table-budget.ts`,
 * measured 2026-11-13 over 119 shapes and three parses): they are chosen so that the largest table the parse reads
 * under a capped heap weighs at least `TABLE_READ_BUDGET / 0.9` for every
 * measured shape — the costliest shape of each part decides its weight.
 */
export function tableReadCost(text: string, from: number, to: number, columns = 0): number {
  return partsCost(tableRowParts(text, from, to), columns);
}

/** What a row of `parts` weighs (`tableReadCost`). */
function partsCost(parts: TableRowParts, columns: number): number {
  // The reading view fills every row up to the header's columns (`mdast-util-to-hast`): a row weighs at least that many cells.
  return (
    TABLE_ROW_WEIGHT +
    parts.chars +
    TABLE_CELL_WEIGHT * Math.max(parts.cells, columns) +
    TABLE_SYNTAX_WEIGHT * parts.syntax +
    TABLE_LITERAL_WEIGHT * parts.literals +
    TABLE_WORD_WEIGHT * parts.words +
    TABLE_REFERENCE_WEIGHT * parts.references +
    TABLE_LINK_WEIGHT * parts.links +
    TABLE_TAG_WEIGHT * parts.tags +
    TABLE_MARK_WEIGHT * parts.marks
  );
}

/**
 * The most `tableReadCost` a table may have and still be read as a table;
 * over it the whole table is read as written. The criterion
 * (`pnpm --filter @plainva/core perf:tables -- --calibrate`, then `--check`):
 * a table of every measured and every generated shape at the budget, alone in
 * an otherwise empty note, is read by the index parse and by the note-source
 * parse each under `node --max-old-space-size=128`, and every measured
 * shape's largest such table weighs at least the budget / 0.9. It holds one
 * table, not a note, and the reading view as the core can run it (the note
 * prepared, GFM, remark-math with KaTeX) — not React and the DOM, not a note
 * embedded in a cell, code blocks or Mermaid in cells
 * (Performance_Notes.md, "What the criterion covers"): the memory of a parse adds up over the tables of a note,
 * and two tables at the budget in one note do not fit that heap
 * (Performance_Notes.md, "One note, many tables"); nothing bounds a whole
 * note. That is the parse alone; the heap a WebView gives the app is not
 * known here, so raising the budget needs a measurement in the phone's
 * WebView first. In rows (2026-11-15): about
 * 2 530 rows of a word and a link, 2 090 rows of four short cells and a link,
 * 1 370 rows of four cells of words, 1 010 rows of sixteen one-character
 * cells, 5 760 rows of one short cell, 2 630 rows of a word and a link in a
 * quote or a list item, 2 590 rows of one short cell twenty quotes deep, 200
 * rows of a hundred e-mail addresses, 258 rows of 150 one-letter words, 377
 * rows of a hundred numbers, 141 rows of a hundred footnote references, 115
 * rows of 80 Markdown links, 63 rows of a hundred formulas, 71 rows of a
 * matrix of sixty cells. The shapes the fifth and sixth reviews found the
 * weight short of (2026-11-16: formulas between two `$` on each side or
 * behind an escaped `$` or a code span with one, references and links of
 * every kind without blanks) are weighed since and pass at 1.3 × the budget,
 * the formula shapes at 1.4 × (`--margin`), as their neighbours do.
 * The budget is the calibration's 8 160 000 set
 * lower so that the lightest measured shape sits about 30 % above it (decided
 * 2026-11-13, kept by the maintainer 2026-11-15): 128 MB is an assumption
 * measured on Node's heap and the WebView carries the DOM and React besides;
 * four reviews found shapes the weight lacked. L14 calibrates the whole note
 * with a measurement in the phone's WebView, where it may rise.
 * Before GFM tables 2.1.2 the rule was rows times length (5 × 10⁸), about
 * 2 500 short rows, for the time a quadratic parse took.
 */
export const TABLE_READ_BUDGET = 6_970_000;

/**
 * Which parser a text is weighed for: the parsers that read a note differ in
 * what they read, and a stretch weighed for one may cost another more. The
 * index and the note source read tables and the properties block
 * (`NOTE_READING`), the reading view tables without the block
 * (`READER_READING`: behind an unclosed `---` it opens quotes and lists, the
 * others do not), an import of another program's CommonMark neither
 * (`COMMONMARK_READING`: its tables are paragraphs).
 */
export interface MarkdownReading {
  /** GFM tables. */
  tables: boolean;
  /** The note's budget over all its blocks (`NOTE_BUDGET`); off only for a reading of one block or one line. */
  notes?: boolean;
  /** The properties block (`remark-frontmatter`), with its mode behind an unclosed `---` (`opensNoContainers`). */
  properties: boolean;
}
export const NOTE_READING: MarkdownReading = { tables: true, properties: true };
export const READER_READING: MarkdownReading = { tables: true, properties: false };
export const COMMONMARK_READING: MarkdownReading = { tables: false, properties: false };

/** Ranges of two readings as one: in order, overlapping ones joined, a table's flag kept. */
export function unitedRanges(...lists: BoundedRange[][]): BoundedRange[] {
  const all = lists.flat().sort((x, y) => x.from - y.from);
  const merged: BoundedRange[] = [];
  for (const range of all) {
    const previous = merged[merged.length - 1];
    if (previous && range.from < previous.to) {
      previous.to = Math.max(previous.to, range.to);
      if (range.table) previous.table = true;
      if (range.block) previous.block = true;
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/**
 * Blocks the note's budget reads as text, adopted by a reading with a grammar
 * of its own on `text` (the reading view: GFM with footnotes, no properties
 * block): each moved out to that reading's block edges — its start back to
 * a line where that reading begins a block behind a blank line, its end on
 * to the next such line, as the budget bounds its own units. A block of
 * the index's grammar may end inside a leaf of the other (an HTML block in a
 * footnote the index reads as a definition and a paragraph): read alone from
 * there, the rest of that leaf read otherwise (round eight). A range only
 * grows; one of an inline budget or a table stays as it is.
 */
export function atBlockEdges(text: string, ranges: readonly BoundedRange[], reading: MarkdownReading): BoundedRange[] {
  if (!ranges.some((range) => range.block)) return ranges.map((range) => ({ ...range }));
  const lines = splitLines(text);
  const read = noteBlocksOf(text, lines, reading);
  return ranges.map((range) => {
    if (!range.block || range.to <= range.from) return { ...range };
    // Behind a blank line on both sides: the paragraph that stands in for the range interrupts nothing, so it would go
    // on with a paragraph right in front of it (a footnote right behind an item's paragraph begins a block for the
    // reading view; its stand-in went on in the item, and the item took the code behind it).
    let first = lineAt(lines, range.from);
    while (first > 0 && !(isBlank(lines[first - 1].text) && read.lineFacts[first] & LINE_BLOCK_START)) first--;
    let stop = lineAt(lines, range.to - 1) + 1;
    while (stop < lines.length && !(isBlank(lines[stop - 1].text) && read.lineFacts[stop] & LINE_BLOCK_START)) stop++;
    let last = stop - 1;
    while (last > first && isBlank(lines[last].text)) last--;
    return { ...range, from: Math.min(range.from, lines[first].from), to: Math.max(range.to, lines[last].to) };
  });
}

/**
 * What the reading view reads as text of the shown `text` (`MarkdownReader`,
 * both shells; `boundReaderMarkdown` in the UI): its own inline budget, and
 * what the note's budget reads as text in the `original`, at its place in the
 * shown text and out to the reading view's block edges (`atBlockEdges`).
 * Without an original the shown text is the note, weighed by the view itself.
 */
export function readerRanges(text: string, from?: { original: string; toRendered: (offset: number, edge?: "start" | "end") => number }): BoundedRange[] {
  const own = overBudgetInlineRanges(text, undefined, from ? { ...READER_READING, notes: false } : READER_READING);
  if (!from) return own;
  // The note's budget decides on the original alone: weighed again on the shown text, whose wiki links are Markdown
  // links, it chose other blocks than the editor and the notice did.
  const theirs = overBudgetInlineRanges(from.original)
    .map((range) => ({ ...range, from: from.toRendered(range.from), to: from.toRendered(range.to, "end") }))
    .filter((range) => range.to > range.from);
  return unitedRanges(own, atBlockEdges(text, theirs, READER_READING));
}

/** What `overBudgetInlineRanges` can report about its scan, by line (counted from 0): the tests hold it against the parser. */
export interface InlineScanObserver {
  /** Every table the scan weighs: its header and its last line, whether it read it exactly, and what it weighs. */
  table?: (first: number, last: number, exact: boolean, cost: number) => void;
  /** Every run of lines the scan measures as one paragraph. */
  run?: (first: number, last: number) => void;
  /** What the whole note weighs to the note's budget, before any block is read as text (the calibration reads it). */
  note?: (total: number) => void;
  /** The blocks the note's budget reads as text, with the lines the scan read them from (`readAsTextParts`). */
  blocks?: (scan: NoteScan) => void;
  /** How many checks `standInsApart` made for the ranges it was given among the note's blocks: never more than twice both. */
  standIns?: (checks: number, ranges: number, blocks: number) => void;
}

/** What the scan of a note over its budget leaves for the reading of its blocks read as text (`readAsTextParts`). */
export interface NoteScan {
  /** The blocks read as text, in text order, blocks with only blank lines between them joined. */
  blocks: BoundedRange[];
  lines: ScanLine[];
  /** What each line is to the note's budget (`LINE_CODE`, `LINE_HEADING`, 0 for text). */
  kinds: Uint8Array;
  /** Where a block or a piece may begin, by the parser's blocks (`LINE_BLOCK_START`, `LINE_PIECE_START` of `blockStage.ts`). */
  facts: Uint8Array;
  /** What each line weighs to the note's budget; a table's weight stands on its header. */
  weights: Float64Array;
  /** The paragraphs over the inline budget, read as written by their own budget. */
  inline: BoundedRange[];
}

/**
 * The parser's blocks of `text` (`readNoteBlocks`), the last two texts kept:
 * the index, the note source and the reading view of one version of a note,
 * and a parse and the reading of its facts, read its blocks once.
 */
function noteBlocksOf(text: string, lines: readonly ScanLine[], reading: MarkdownReading): NoteBlocks {
  // What a window of the block stage may hold grows with the note's budget: the desktop reads with four times the
  // phone's. It never shrinks below the phone's — a smaller note budget reads more blocks as text, not fewer blocks —
  // and never grows over the desktop's: with the note's budget off, a line of a hundred megabytes was read in one window.
  const cost = stageCost();
  const key = `${reading.tables} ${reading.properties} ${cost}`;
  const known = blocksRead.find((entry) => entry.text === text && entry.key === key);
  if (known) return known.blocks;
  const blocks = readNoteBlocks(text, lines.map((line) => line.from), { tables: reading.tables, properties: reading.properties }, { cost });
  blocksRead.unshift({ text, key, blocks });
  blocksRead.length = Math.min(blocksRead.length, 2);
  return blocks;
}
const blocksRead: Array<{ text: string; key: string; blocks: NoteBlocks }> = [];

/** What a window of the block stage may hold at the note budget the app reads with (`noteBlocksOf`). */
function stageCost(): number {
  return BLOCK_STAGE_COST * Math.min(DESKTOP_NOTE_BUDGET / NOTE_BUDGET, Math.max(1, noteBudget / NOTE_BUDGET));
}

/**
 * What the block stage does to read `text` as the scan reads it (`noteBlocksOf`), read anew and kept nowhere, with
 * the note's lines: for the searches that count the lines the stage reads against the note's (`table-budget.ts`).
 */
export function noteBlockStageStats(text: string, reading: MarkdownReading = NOTE_READING): BlockStageStats & { noteLines: number } {
  const stats: BlockStageStats = { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
  const lines = splitLines(text);
  readNoteBlocks(text, lines.map((line) => line.from), { tables: reading.tables, properties: reading.properties }, { cost: stageCost(), stats });
  return { ...stats, noteLines: lines.length };
}

/**
 * The parser's blocks of `text` (`readNoteBlocks`), read as the note's budget reads them, and where its lines begin:
 * for a reader that must know the blocks of a note however large it is — the journal (`readNoteOutline`). The block
 * stage reads in windows, so what it holds stays within its bound; it makes no tree and reads nothing inline.
 */
export function noteBlocksWithLines(text: string, reading: MarkdownReading = NOTE_READING): { blocks: NoteBlocks; lineStarts: number[] } {
  const lines = splitLines(text);
  return { blocks: noteBlocksOf(text, lines, reading), lineStarts: lines.map((line) => line.from) };
}

/** Forgets the blocks read (`noteBlocksOf`): for a measure of the scan that reads them anew (`scripts/perf/note-budget.ts`). */
export function forgetNoteBlocks(): void {
  blocksRead.length = 0;
}

/**
 * Forgets all a scan keeps for the next reading of the same note — the blocks
 * read, the table rows weighed (`rememberedRowParts`), the parts read last —
 * for a measure of a scan as it runs the first time. The searches measured the
 * faster of two runs: a note whose rows all fit the rows kept read them back
 * the second time, one eight times as large did not, and the scan seemed to
 * grow 20 to 38 times with eight times the note where a first scan grows with
 * it (the note and table searches of round eight).
 */
export function forgetScans(): void {
  blocksRead.length = 0;
  rowsWeighed = new Map();
  rowsWeighedBefore = new Map();
  lastParts = null;
}

/**
 * `previous`: the stretches an earlier decision on this text read as text,
 * its places moved with the edits since — the editor's, while it is typed in
 * (`NOTE_HYSTERESIS`). Every reader of facts decides from the text alone.
 *
 * The stretches of `text` a parser would spend more than the budget on:
 * paragraphs and headings, single table rows, whole tables, and the blocks the
 * note's budget reads as text. In text order, never overlapping; empty for
 * every note a person writes. `observe` hears every table and paragraph
 * weighed, also in a text too short to reach a budget.
 *
 * The blocks are the parser's own (`noteBlocksOf`): its leaves give the
 * paragraphs, the tables with their rows, the fenced code and the headings,
 * and where a block or a piece of one may begin. Nothing here rebuilds what
 * the parser decides about containers, lazy lines or the end of a block.
 */
export function overBudgetInlineRanges(text: string, observe?: InlineScanObserver, reading: MarkdownReading = NOTE_READING, previous?: readonly BoundedRange[]): BoundedRange[] {
  try {
    const ranges = scanRanges(text, observe, reading, previous);
    if (failedReading === text) failedReading = null;
    return ranges;
  } catch (error) {
    readingFailed(text, error);
    const from = failedFrom(text, reading);
    return from < text.length ? [{ from, to: text.length, block: true }] : [];
  }
}

/**
 * Where the part read as text begins in a note whose budget reading met an
 * inner error: behind its properties block. The block is read as the note
 * read whole reads it (`frontmatterSpan`, the parser's own rule), so that
 * every reader of properties — the panel, a database cell, the journal's
 * rating, a write that hands the whole set back — reads them whatever the
 * budget did. A reading that failed must never pass for a note without
 * properties: a write of one property from it would delete the others.
 */
function failedFrom(text: string, reading: MarkdownReading): number {
  if (!reading.properties) return 0;
  try {
    return frontmatterSpan(text)?.end ?? 0;
  } catch {
    return 0;
  }
}

/**
 * The note an inner error of the budget's reading left unread, the last one:
 * every reader of it reads it, behind its properties block (`failedFrom`), as
 * text, as one part not read
 * (`overBudgetInlineRanges`, `readAsTextParts`) — the editor and the reading
 * view show it so with their notice, a rename counts and reports what in it
 * looks like a link — and the index keeps it as a note it could not parse
 * (`VaultIndexer`). Nothing of it is read otherwise than the note, and no
 * reader of another note is touched.
 */
let failedReading: string | null = null;

/** Whether the budget's reading of `text` met an inner error, and reads it whole as text (`failedReading`). */
export function budgetReadingFailed(text: string): boolean {
  return failedReading === text;
}

function readingFailed(text: string, error: unknown): void {
  failedReading = text;
  console.error("[note budget] could not read the note's blocks; the whole note is read as text, as a part not read", error);
}

function scanRanges(text: string, observe: InlineScanObserver | undefined, reading: MarkdownReading, previous: readonly BoundedRange[] | undefined): BoundedRange[] {
  // Nothing in a text this short can reach the paragraph budget — but a short
  // table can reach its own: the reading view fills each row to the header's
  // columns, and 4 KB of header and rows of `|` make a million cells. A table
  // needs a delimiter row, and every delimiter row holds a `-` next to a `|` or a `:`, blanks between allowed.
  if (!observe && !mayReachABudget(text, reading, previous)) return [];
  const ranges: BoundedRange[] = [];
  // The rows weighed in the scan before this one stay at hand; the rest go.
  rowsWeighedBefore = rowsWeighed;
  rowsWeighed = new Map();
  const lines = splitLines(text);
  // The blocks as the parser reads them (`blockStage.ts`): its leaves, and where a block or a piece may begin.
  const read = noteBlocksOf(text, lines, reading);
  const { leaves, count, lineFacts } = read;
  const lineOf = (at: number) => lineAt(lines, at);
  // What the note's budget needs of the blocks (`noteBudgetRanges`): the tables, by their header line; the lines of
  // fenced code; the lines of headings.
  const tablesRead = new Map<number, { last: number; cost: number; peak: number; held: number }>();
  const lineKinds = new Uint8Array(lines.length);
  // The containers each line of fenced code stands in (`codeMarks`): what its markers weigh beyond the code.
  // Four bytes a line: a line's levels are fewer than its characters, and two bytes ran over at 65 535 (review of
  // `index-speicher-listen-mit-zaeunen`, F4: such a line weighed less than its markers).
  const codeMarks = new Uint32Array(lines.length);
  const codeItems = new Uint8Array(lines.length);
  for (let k = 0; k < count; k++) {
    const kind = leaves[3 * k];
    const from = leaves[3 * k + 1];
    const to = leaves[3 * k + 2];
    if (kind === LEAF_FENCED_CODE) {
      const first = lineOf(from);
      const last = lineOf(Math.max(from, to - 1));
      // The markers in front of the fence, as the parser read them: the quotes and items the code stands in. Each of its
      // lines is read behind them as a line of text in them is (review of `index-speicher-listen-mit-zaeunen`,
      // 2026-12-24: fences in quotes and items weighed their code alone, and a note of them at its budget took up to
      // 1.65 times the heap a note of text there takes). The lines behind the first are weighed by those levels, never by
      // what they begin with: their code is no marker (a block of YAML lists, `- a`, is no list).
      const prefix = text.slice(lines[first].from, from);
      const { levels, item } = fenceContainers(prefix);
      if (levels > 0) {
        codeMarks[first] = levels;
        if (item) codeItems[first] = 1;
        for (let index = first + 1; index <= last; index++) codeMarks[index] = Math.min(levels, tableMarkerCount(text.slice(lines[index].from, lines[index].from + keptPrefix(text, lines[index].from, lines[index].to))));
      }
      for (let index = first; index <= last; index++) lineKinds[index] = LINE_CODE;
      continue;
    }
    // A heading of the note itself: in front of its marks on its line stand blanks only. One a list item, a quote or a
    // footnote opens on its line (`- ### Standup`) is read in the block around it (review of L14, 2026-12-01: its
    // item's lines below, read alone, were indented code).
    if (kind === LEAF_ATX_HEADING && onlyBlanksBetween(text, lines[lineOf(from)].from, from)) lineKinds[lineOf(from)] = LINE_HEADING;
    // A paragraph and a heading are what the inline stage reads, each on its own: measured by the paragraph budget.
    if (kind === LEAF_PARAGRAPH || kind === LEAF_ATX_HEADING || kind === LEAF_SETEXT_HEADING) {
      const first = lineOf(from);
      const last = lineOf(Math.max(from, to - 1));
      observe?.run?.(first, last);
      if (exceedsInlineParseBudget(text, lines[first].from, lines[last].to)) ranges.push({ from: lines[first].from, to: lines[last].to });
      continue;
    }
    if (kind !== LEAF_TABLE || !reading.tables) continue;
    // A table: its header, its delimiter row and its body rows, as the parser read them, each behind the markers of its line.
    const rows: Array<{ from: number; to: number }> = [];
    for (let r = k + 1; r < count && leaves[3 * r + 1] < to; r++) if (leaves[3 * r] === LEAF_TABLE_ROW) rows.push({ from: leaves[3 * r + 1], to: leaves[3 * r + 2] });
    if (rows.length < 2) continue;
    const prefixOf = (row: { from: number }) => text.slice(lines[lineOf(row.from)].from, row.from);
    const delimiterCells = delimiterRowCells(text.slice(rows[1].from, rows[1].to)) ?? 0;
    const headerParts = rememberedRowParts(text, rows[0].from, rows[0].to);
    let cost = partsCost(headerParts, 0) + tableMarkerCost(prefixOf(rows[0]));
    // What the table weighs to the note's budget: what stays of each row once the table is resolved (`noteTableRowCost`).
    let noteCost = noteTableRowCost(headerParts, 0, prefixOf(rows[0]));
    // Read row by row (over the table budget), what each row's reading finds is held to the note's end: its links.
    let held = heldOfRow(text, rows[0].from, rows[0].to, headerParts);
    const costly: BoundedRange[] = [];
    if (exceedsInlineParseBudget(text, rows[0].from, rows[0].to)) costly.push({ from: rows[0].from, to: rows[0].to });
    // The body rows weigh as the header does; the delimiter row is the table's own syntax, weighed with its cells.
    for (const row of rows.slice(2)) {
      const parts = rememberedRowParts(text, row.from, row.to);
      cost += partsCost(parts, delimiterCells) + tableMarkerCost(prefixOf(row));
      noteCost += noteTableRowCost(parts, delimiterCells, prefixOf(row));
      held += heldOfRow(text, row.from, row.to, parts);
      if (exceedsInlineParseBudget(text, row.from, row.to)) costly.push({ from: row.from, to: row.to });
    }
    const first = lineOf(from);
    const last = lineOf(Math.max(from, to - 1));
    observe?.table?.(first, last, true, cost);
    // The note's budget weighs a table by its own weight, at most a share of it (`NOTE_TABLE_SHARE`): a note of one
    // table the table budget reads as a table is never read as text for the note's budget, whatever stands around it.
    tablesRead.set(first, { last, cost: cost > TABLE_READ_BUDGET ? -1 : Math.min(noteCost, cost * NOTE_TABLE_SHARE), peak: cost, held });
    if (cost <= TABLE_READ_BUDGET) {
      ranges.push(...costly);
      continue;
    }
    // Over its budget the table is read as written: its rows one range where only a line end lies between two (the
    // markers of a table in a quote or a list stay as they are, between ranges of their own). What the parser makes of the lines behind it then is asked of the
    // parser (`behindTableAsText`): where they would read otherwise behind its text, they are read as written with it.
    const runsTo = behindTableAsText(text, lines, read, reading, rows, last);
    // The lines it runs on to start behind the markers the table's rows stand behind, as its rows do.
    if (runsTo > rows[rows.length - 1].to) {
      const kept = Math.min(prefixOf(rows[rows.length - 1]).length, keptMarkers(text, lines[last + 1].from, lines[last + 1].to));
      rows.push({ from: lines[last + 1].from + kept, to: runsTo });
    }
    for (const row of rows) {
      const previousRange = ranges[ranges.length - 1];
      const between = previousRange && previousRange.to <= row.from ? text.slice(previousRange.to, row.from) : null;
      if (previousRange?.table && between !== null && /^[ \t]*(?:\r\n|\r|\n)$/.test(between)) previousRange.to = row.to;
      else ranges.push({ from: row.from, to: row.to, table: true });
    }
  }
  // Where the parser's blocks could not be read (`NoteBlocks.readTo`): a structure no window of the block stage holds,
  // which the parse of the whole note would not hold either. From the start of its line the rest is read as written.
  if (read.readTo < text.length) {
    const from = lines[lineOf(read.readTo)].from;
    while (ranges.length > 0 && ranges[ranges.length - 1].from >= from) ranges.pop();
    ranges.push({ from, to: text.length });
  }
  ranges.sort((x, y) => x.from - y.from);
  // Then the note's budget, over the blocks the stretches above leave: the heaviest are read as text until the note is in it.
  if (reading.notes !== false && text.length > NOTE_SCAN_FROM) {
    const weights = new Float64Array(lines.length);
    const blocks = noteBudgetRanges(text, lines, lineKinds, { marks: codeMarks, items: codeItems }, lineFacts, tablesRead, ranges, reading, weights, observe, previous);
    observe?.blocks?.({ blocks, lines, kinds: lineKinds, facts: lineFacts, weights, inline: ranges.filter((range) => !range.table) });
    if (blocks.length > 0) {
      ranges.push(...blocks);
      ranges.sort((x, y) => x.from - y.from);
    }
  }
  const merged: BoundedRange[] = [];
  for (const range of ranges) {
    const previousRange = merged[merged.length - 1];
    if (previousRange && range.from < previousRange.to) {
      previousRange.to = Math.max(previousRange.to, range.to);
      if (range.table) previousRange.table = true;
      if (range.block) previousRange.block = true;
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/**
 * Whether any budget may read part of `text` as text — false only where none
 * can, so that the block stage (`noteBlocksOf`) runs for no note a person
 * writes. Three upper bounds, from the text alone:
 *
 * - No paragraph, heading or table row over the paragraph budget: none of them
 *   spans a blank line, and each `]`, `*`, `_` or `~` adds to the cost of a
 *   stretch at most its distance from the stretch's start, twice for a run of
 *   `*`, `_` or `~` (`inlineParseCost`). So a run of lines without a blank one
 *   whose count of those characters times its length is within the budget
 *   (and whose `]` are within `MAX_CLOSING_BRACKETS`) holds none over it.
 * - No table: a table needs a delimiter row, and every delimiter row holds a
 *   `-` next to a `|` or a `:`, blanks between allowed.
 * - No block read as text for the note's budget: every line weighed as the
 *   dearest kind it can be — a heading's weight on its text's, or a line of
 *   code — and as a block of its own. Within the budget so, the note is in it
 *   however the parser reads its blocks; with blocks an earlier decision read as
 *   text (`previous`), within a tenth under it (`NOTE_HYSTERESIS`).
 */
export function mayReachABudget(text: string, reading: MarkdownReading = NOTE_READING, previous?: readonly BoundedRange[]): boolean {
  if (text.length * text.length <= INLINE_PARSE_BUDGET && !/[|:][ \t]*-|-[ \t]*[|:]/.test(text)) return false;
  if (reading.tables && /[|:][ \t]*-|-[ \t]*[|:]/.test(text)) return true;
  // The runs of lines without a blank one.
  let runFrom = 0;
  let special = 0;
  let closing = 0;
  const runOver = (to: number) => closing > MAX_CLOSING_BRACKETS || special * (to - runFrom) > INLINE_PARSE_BUDGET;
  let lineStart = 0;
  let blankSoFar = true;
  for (let at = 0; at <= text.length; at++) {
    const code = at < text.length ? text.charCodeAt(at) : 0x0a;
    // A line ends at `\n`, `\r` or `\r\n` (one end).
    if (code === 0x0d && text.charCodeAt(at + 1) === 0x0a) continue;
    if (code === 0x0a || code === 0x0d) {
      if (blankSoFar) {
        if (runOver(lineStart)) return true;
        runFrom = at + 1;
        special = 0;
        closing = 0;
      }
      lineStart = at + 1;
      blankSoFar = true;
      continue;
    }
    if (code !== 0x20 && code !== 0x09) blankSoFar = false;
    if (code === 0x5d) {
      closing++;
      special++;
    } else if (code === 0x2a || code === 0x5f || code === 0x7e) special += 2;
  }
  if (runOver(text.length)) return true;
  if (reading.notes === false || text.length <= NOTE_SCAN_FROM) return false;
  let most = 0;
  for (const line of splitLines(text)) most += boundLineWeight(text, line);
  const held = (previous ?? []).some((range) => range.block);
  return most > (held ? noteBudget * (1 - NOTE_HYSTERESIS) : noteBudget);
}

/**
 * What the upper bound weighs the line `line` of `text` by (`mayReachABudget`): at least what the scan weighs it by,
 * whatever it is to the note. A line of code in containers weighs their markers too (`codeLineCost`): at most those its
 * start reads as markers, and on the line a fence opens on those in front of it, a footnote's label among them
 * (`fenceContainers`). Only fenced code weighs the levels in front of its fence (indented code is weighed as text,
 * `noteLineCost`), and a fence opens only on a line that holds three backticks or three tildes: on no other line is the
 * walk over its containers needed (it took a note of footnotes' labels 1.40 times the time of `main`).
 */
function boundLineWeight(text: string, line: ScanLine): number {
  const fence = line.text.includes("```") || line.text.includes("~~~") ? fenceContainers(line.text) : NO_FENCE;
  const code = line.to - line.from + W.codeLine + Math.max(markerCost(text, line.from, line.to), W.marker * fence.levels + (fence.item ? W.item : 0));
  return W.block + (isBlank(line.text) ? code : Math.max(code, W.heading + noteLineCost(text, line.from, line.to)));
}

/** What the upper bound weighs each line of `text` by (`boundLineWeight`), for the test that holds it over the scan. */
export function boundLineWeights(text: string): number[] {
  return splitLines(text).map((line) => boundLineWeight(text, line));
}

/** How many characters of the line `text[from, to)` are blanks and quote markers. */
function keptMarkers(text: string, from: number, to: number): number {
  let at = from;
  while (at < to && (text[at] === " " || text[at] === "\t" || text[at] === ">")) at++;
  return at - from;
}

/**
 * Where the lines behind a table read as written stop reading otherwise than
 * in the note: its text is a paragraph of stand-ins, and a line the parser
 * read as a block of its own behind the table may continue that paragraph or
 * underline it (indented code, a lone tag, an item numbered from 2, `===`).
 * The parser is asked: the block the table stands in, from the line where it
 * begins (`LINE_BLOCK_START`) to the next such line behind a blank line, is
 * read again with the table's rows standing in. The lines the paragraph of
 * stand-ins takes behind the table are read as written with it, where the
 * leaves behind that paragraph are those of the note; otherwise the run goes
 * on to the end of that block.
 */
function behindTableAsText(text: string, lines: ScanLine[], read: NoteBlocks, reading: MarkdownReading, rows: ReadonlyArray<{ from: number; to: number }>, tableLast: number): number {
  const end = rows[rows.length - 1].to;
  if (tableLast + 1 >= lines.length || isBlank(lines[tableLast + 1].text)) return end;
  let first = lineAt(lines, rows[0].from);
  while (first > 0 && !(read.lineFacts[first] & LINE_BLOCK_START)) first--;
  let stop = tableLast + 1;
  while (stop < lines.length && !(isBlank(lines[stop - 1].text) && read.lineFacts[stop] & LINE_BLOCK_START)) stop++;
  const from = lines[first].from;
  const to = stop < lines.length ? lines[stop].from : text.length;
  const pieces: string[] = [text.slice(from, rows[0].from)];
  let at = rows[0].from;
  for (const row of rows) {
    pieces.push(text.slice(at, row.from));
    standInKeepingLineEnds(text, row.from, row.to, pieces);
    at = row.to;
  }
  pieces.push(text.slice(at, to));
  const probe = pieces.join("");
  const starts = splitLines(probe).map((line) => line.from);
  // From the note's first line, the properties block is read as in the note.
  const again = readNoteBlocks(probe, starts, { tables: reading.tables, properties: reading.properties && first === 0 });
  // The paragraph (or heading) the table's text is in the probe, and where it ends: the lines it takes behind the
  // table are read as written with it.
  let ranTo = end;
  for (let k = 0; k < again.count; k++) {
    const kind = again.leaves[3 * k];
    if (kind !== LEAF_PARAGRAPH && kind !== LEAF_SETEXT_HEADING) continue;
    if (again.leaves[3 * k + 1] + from <= rows[0].from && again.leaves[3 * k + 2] + from >= end) ranTo = Math.max(end, again.leaves[3 * k + 2] + from);
  }
  const behind = (blocks: { leaves: Int32Array; count: number }, base: number) => {
    const out: string[] = [];
    for (let k = 0; k < blocks.count; k++) {
      const leafFrom = blocks.leaves[3 * k + 1] + base;
      if (leafFrom >= ranTo && leafFrom < to) out.push(`${blocks.leaves[3 * k]}:${leafFrom}:${blocks.leaves[3 * k + 2] + base}`);
    }
    return out.join(" ");
  };
  // Behind it the blocks are those of the note: the run ends with that paragraph.
  if (behind(again, from) === behind(read, 0)) return ranTo;
  // To the last line that is no blank line in front of the next block.
  let last = stop - 1;
  while (last > 0 && isBlank(lines[last].text)) last--;
  return lines[last].to;
}

/** What a line is to the note's budget (`noteBudgetRanges`), where it is not text (0): a line of fenced code, a heading. */
const LINE_CODE = 1;
const LINE_HEADING = 3;

/**
 * The most a whole note may weigh and still be read as it is written, in the
 * unit of the table budget (L14, Gesamtplan Leistung § 3a): a parse holds the
 * events of the whole note until its tree is built, so the peak adds up over
 * its blocks — two tables at the table budget did not fit 128 MB together,
 * nor did a list of 9 500 linked items or a paragraph of 1.5 MB of words
 * (`scripts/perf/note-budget.ts`). A tenth over the table budget, so that a
 * table at its own budget fits with the text around it: the parse of N
 * tables adds up, at about 1.0 to 1.75 times their weights' share of the
 * budget (Gesamtplan Leistung § 3a.1), and each weight keeps 30 % to its
 * shape's limit.
 */
export const NOTE_BUDGET = 25_710_000;

/**
 * The desktop's note budget: four times `NOTE_BUDGET`, calibrated on a heap of
 * 512 MB with its reading view among its readers (2026-11-25,
 * `noteBudgetShells.json`): of seven forms measured exactly, code spans and
 * lines of inline HTML bind it (at four times the budget `main` reads 1.56 and
 * 1.60 times their threshold under 512 MB), and every other form keeps 1.13
 * or more. 512 MB is a named assumption for a computer of 8 GB with several
 * windows, no limit of the platform.
 */
export const DESKTOP_NOTE_BUDGET = 4 * NOTE_BUDGET;

/**
 * The note's budget this app reads with: `NOTE_BUDGET`, calibrated on 128 MB,
 * unless the shell sets another at its start (`setNoteBudget`). One value for
 * every reader of a shell — the index, the note-source parse, the editor and
 * the reading view —, so that they decide alike: the phone sets `NOTE_BUDGET`,
 * the desktop `DESKTOP_NOTE_BUDGET`, each calibrated with `perf:notes` under
 * its heap; the weights are the same.
 */
let noteBudget = NOTE_BUDGET;

/** The shell's note budget, set once at its start (Gesamtplan Leistung § 3a, L14). */
export function setNoteBudget(budget: number): void {
  noteBudget = budget;
}

/** The note budget this shell reads with (`setNoteBudget`). */
export function currentNoteBudget(): number {
  return noteBudget;
}

/**
 * How far under the note's budget the blocks an earlier decision read as text
 * stay text (`overBudgetInlineRanges` with `previous`, the editor while it is
 * typed in): a tenth.
 */
export const NOTE_HYSTERESIS = 0.1;

/** A note no longer than this cannot reach the note's budget: no character weighs more than about 2 500. */
const NOTE_SCAN_FROM = 5_000;

/**
 * The weights of a line of text to the note's budget (`noteLineCost`): a
 * line on its own, a list item it opens, a block (the lines between two blank
 * lines), a heading, a start of a word, a character of inline syntax, a link
 * or wiki link. Calibrated 2026-11-19 against `main` under 128 MB, held per
 * shell on 2026-11-25 (`scripts/perf/note-budget.ts`, `noteBudgetShells.json`,
 * Performance_Notes.md): on the phone every one of 42 forms keeps `main`'s
 * limit at 1.14 times its threshold or more, the latest at 2.82. Weights a
 * linear program fits to the forms alone bring the latest to 2.27, but read
 * what stays formatted of a mixed note over its budget too light: footnote
 * definitions beside the paragraphs that refer to them ran the parse out of
 * 128 MB at 1.4 times the threshold. Those weights wait for forms of each part.
 */
export const NOTE_LINE_WEIGHT = 1049;
/**
 * What a list item weighs beyond its line: 2 200 since the link's weight rose to what a link holds (review of L14,
 * round three). An item held less than its weight said (lists read formatted at half `main`'s limit), and with the
 * link's 1 400 a list of 3 000 tasks with a link and emphasis each read as text on the phone; at 2 200 it reads
 * formatted up to 3 145, and every list form keeps 1.3 times its threshold under `main`'s limit.
 */
export const NOTE_ITEM_WEIGHT = 2200;
/** What each level of quote or list a line stands in weighs (`tableMarkerCount`): three quotes deep, 21 000 lines filled 128 MB. */
export const NOTE_MARKER_WEIGHT = 592;
export const NOTE_BLOCK_WEIGHT = 1360;
export const NOTE_HEADING_WEIGHT = 275;
export const NOTE_WORD_WEIGHT = 188;
/**
 * What a run of one character of inline syntax weighs (`**`, `]]`, a single `*`): micromark reads a run of
 * `*`, `_` or `~` as one sequence, and a closing `]` with nothing open is text; 14 500 paragraphs of eighty `]` passed.
 */
export const NOTE_SYNTAX_WEIGHT = 35;
/** What each `[` weighs beyond its run: every one opens a label the parser keeps until it closes or the paragraph ends. */
export const NOTE_OPEN_WEIGHT = 14;
/**
 * What a run of `*`, `_` or `~` weighs beyond `NOTE_SYNTAX_WEIGHT`: an attention sequence the parser matches
 * against every other one of the paragraph (1 687 paragraphs of `*a*a…` filled 128 MB, 14 500 of `]]]…` did not).
 */
export const NOTE_EMPHASIS_WEIGHT = 569;
/** What a run of backticks weighs beyond `NOTE_SYNTAX_WEIGHT`: a code span the parser looks for a closing run to. */
export const NOTE_CODE_SPAN_WEIGHT = 322;
/** What a `<` weighs beyond `NOTE_SYNTAX_WEIGHT`: the start of inline HTML or an autolink. */
export const NOTE_ANGLE_WEIGHT = 36;
/** What a `&` weighs beyond `NOTE_SYNTAX_WEIGHT`: the start of a character reference. */
export const NOTE_ENTITY_WEIGHT = 353;
/** What a `\` weighs beyond `NOTE_SYNTAX_WEIGHT`: an escape is a construct of its own. */
export const NOTE_ESCAPE_WEIGHT = 0;
/**
 * What each link, picture and wiki link weighs (by its `](` or `[[`). A link in a paragraph of its own costs the
 * parser far more than in a line among others: short paragraphs each with a link, a picture and a wiki link (a blog
 * export, minutes) held some 31 KB each on `main`, where a plain one holds 10 KB, and 4 400 of them ran the phone's
 * index out of 128 MB at a weight of 214 (review of L14, round three; the forms `shortlinks`, `bracketparas`). The
 * desktop's reading view, which makes an element of each, binds it there: under 512 MB it reads 12 775 such
 * paragraphs, which a weight of 700 still read formatted up to 14 465.
 */
export const NOTE_LINK_WEIGHT = 1400;
/**
 * What a link or a literal (an address, a mail address) in a row of a table over the table
 * budget weighs beyond the row read as text: each row is read alone
 * (`readRowLinks`), and what it finds is held to the note's end. A table of
 * rows with three Markdown links ran the phone's index out of 128 MB between
 * 25 000 and 30 000 rows, where the budget read it as written up to 56 000
 * (review of L14, round four).
 */
export const NOTE_ROW_FACT_WEIGHT = 250;
/**
 * What a wiki link in such a row weighs: its node and what the index and a rename read of it. At 30, fitted to rows of
 * three, a table of ten a row ran the phone's index and a rename out of 128 MB at the edge, twenty columns of one each
 * as well (review of L14, round five); at 100 every one of them, of three, ten and twenty a row, is read at its edge,
 * one row over it and at three times it by the index, the note source and a rename under 128 MB (2026-11-30).
 */
export const NOTE_ROW_WIKI_WEIGHT = 100;

/** What reading the row `text[from, to)` alone holds to the note's end: its Markdown links, its addresses and its wiki links. */
function heldOfRow(text: string, from: number, to: number, parts: TableRowParts): number {
  // Within the row alone: a search that ran on into the note behind a row without a link made the scan quadratic.
  const row = text.slice(from, to);
  let links = 0;
  let wiki = 0;
  for (let at = row.indexOf("]("); at >= 0; at = row.indexOf("](", at + 2)) links++;
  for (let at = row.indexOf("[["); at >= 0; at = row.indexOf("[[", at + 2)) wiki++;
  // The row's parts count a wiki link among its literals (what the parser reads as a whole): here it weighs its own.
  return W.rowFact * (links + Math.max(0, parts.literals - wiki)) + W.rowWiki * wiki;
}
/** What each line of fenced code weighs beyond its characters (80 000 short lines of code fill 128 MB). */
export const NOTE_CODE_LINE_WEIGHT = 377;
/** What a thematic break weighs beyond its line and its characters (`isThematicBreak`). */
export const NOTE_RULE_WEIGHT = 0;
/**
 * What a line read as written weighs beyond its characters, where its line
 * end stays (a paragraph or a table over its own budget): a line of
 * stand-ins is events of its own. A block read as text for the note's budget
 * becomes one line and weighs its characters.
 */
export const NOTE_TEXT_LINE_WEIGHT = 410;
/**
 * What a table weighs to the note's budget. The table weight is what reading one table holds at its peak; most of
 * that is let go once the table is resolved — two tables at the table budget run 128 MB out, 101 tables of 50 rows
 * do not, and 26 of 50 rows of sixteen cells do. So each row weighs what stays of it, by its own weights, a row and
 * each cell of it (filled up to the header's columns) and its content as a line of text weighs; and the heaviest
 * table's peak, in percent of its table weight, comes on top once.
 */
export const NOTE_TABLE_ROW_WEIGHT = 1085;
export const NOTE_TABLE_CELL_WEIGHT = 1547;
export const NOTE_TABLE_PEAK_WEIGHT = 6;
/**
 * The most a table read as a table weighs to the note's budget, per unit of
 * its own weight: nine tenths of the note's budget at the table budget. The
 * table budget is calibrated for one table alone under the same heap, and
 * `main` reads such a table as a table; the note's budget must not read it as
 * text where little else stands beside it (the hunt of the table budget, seed
 * 956860: 18 of 200 tables at the budget became text before this held).
 */
export const NOTE_TABLE_SHARE = (0.9 * NOTE_BUDGET) / TABLE_READ_BUDGET;
/**
 * What each autolink literal and each reference weighs to the note's budget: a
 * footnote's (`[^label]`) and one to a link's definition (`[text][label]`,
 * `[label][]`, `[label]`, by its brackets: more than the parser resolves, never
 * fewer). A resolved reference holds what a link holds, and on the phone
 * `main` reads 9 787 definitions alone under 128 MB, 5 742 beside a reference
 * each (`defs`, `refsdefs`).
 */
export const NOTE_LITERAL_WEIGHT = 324;
/**
 * Raised to 1 300 with the link's weight in the third review of L14, and set back: the edge does not need it — 24
 * forms of references read under 128 MB at the larger edge 888 gives (fourth review), and `bracketparas` keeps 1.27.
 */
export const NOTE_REFERENCE_WEIGHT = 888;
/**
 * What a line that begins with a definition weighs beyond its characters — a
 * link reference definition `[label]: …` or a footnote's `[^label]: …`, behind
 * the markers its line begins with. micromark keeps about forty events of a
 * definition until the end of the parse (10 000 of them, 0.18 MB of note, held
 * 99 MB), where a line of prose of the same length holds a handful: 20 000 of
 * them ran the index out of 128 MB, and the budget weighed them as prose
 * (review of L14, 2026-11-26). Calibrated with the forms `defs`, `footdefs`
 * and `refsdefs` (`scripts/perf/note-budget.ts`): on the phone `main` reads
 * 9 729 link definitions and 6 030 footnote definitions under 128 MB, which
 * the budget weighed as 16 830 and 9 191 lines of text; with this weight the
 * forms are read as text from 6 650 and 5 010 (2026-11-26).
 */
export const NOTE_DEFINITION_WEIGHT = 2330;

/**
 * The weights the note's budget weighs by, as one object: the constants
 * above. Only the calibration changes them, for the length of one scan
 * (`withNoteWeights`, `perf:notes -- --calibrate`); the app reads with these.
 */
const W = {
  line: NOTE_LINE_WEIGHT,
  item: NOTE_ITEM_WEIGHT,
  marker: NOTE_MARKER_WEIGHT,
  block: NOTE_BLOCK_WEIGHT,
  heading: NOTE_HEADING_WEIGHT,
  word: NOTE_WORD_WEIGHT,
  syntax: NOTE_SYNTAX_WEIGHT,
  open: NOTE_OPEN_WEIGHT,
  emphasis: NOTE_EMPHASIS_WEIGHT,
  codeSpan: NOTE_CODE_SPAN_WEIGHT,
  angle: NOTE_ANGLE_WEIGHT,
  entity: NOTE_ENTITY_WEIGHT,
  escape: NOTE_ESCAPE_WEIGHT,
  link: NOTE_LINK_WEIGHT,
  rowFact: NOTE_ROW_FACT_WEIGHT,
  rowWiki: NOTE_ROW_WIKI_WEIGHT,
  codeLine: NOTE_CODE_LINE_WEIGHT,
  rule: NOTE_RULE_WEIGHT,
  textLine: NOTE_TEXT_LINE_WEIGHT,
  tableRow: NOTE_TABLE_ROW_WEIGHT,
  tableCell: NOTE_TABLE_CELL_WEIGHT,
  tablePeak: NOTE_TABLE_PEAK_WEIGHT,
  literal: NOTE_LITERAL_WEIGHT,
  reference: NOTE_REFERENCE_WEIGHT,
  definition: NOTE_DEFINITION_WEIGHT,
};
export type NoteWeights = typeof W;

/**
 * `run` with the note's weights `weights` in place of the calibrated ones, and
 * the calibrated ones back afterwards: the calibration's way to learn what a
 * note weighs by each of its parts (each weight 1 and the rest 0). Nothing in
 * the app calls it.
 */
/** The weights the note's budget weighs by now (a copy). */
export function noteWeights(): NoteWeights {
  return { ...W };
}

export function withNoteWeights<T>(weights: Partial<NoteWeights>, run: () => T): T {
  const kept = { ...W };
  Object.assign(W, weights);
  weightsVersion++;
  try {
    return run();
  } finally {
    Object.assign(W, kept);
    weightsVersion++;
  }
}

/** Counts every change of the weights, so that a remembered scan (`readAsTextParts`) is not read with other ones. */
let weightsVersion = 0;

/**
 * What a table row of `parts`, behind `prefix`, weighs to the note's budget
 * (`NOTE_TABLE_ROW_WEIGHT`). A `$` is a character of inline syntax and nothing
 * more, as in the table's own weight (twelfth review of L13, 2026-11-18): the
 * note's budget weighs what both shells parse, not KaTeX's layout of the
 * desktop's reading view, which lays out every formula as `main` does.
 */
function noteTableRowCost(parts: TableRowParts, columns: number, prefix: string): number {
  return (
    W.tableRow +
    parts.chars +
    W.tableCell * Math.max(parts.cells, columns) +
    W.syntax * parts.syntax +
    W.literal * parts.literals +
    W.word * parts.words +
    W.reference * parts.references +
    W.link * parts.links +
    prefix.length +
    W.marker * tableMarkerCount(prefix)
  );
}

/**
 * Whether `text[at, to)` begins with what may be a definition: `[label]:`,
 * the label without an unescaped bracket and at most 999 characters, as the
 * parser reads one; a footnote's `[^label]:` too. A line of a paragraph that
 * reads so is weighed as one as well — the measure may be heavier than the
 * parser's work, never lighter.
 */
function beginsWithDefinition(text: string, at: number, to: number): boolean {
  if (text.charCodeAt(at) !== 0x5b) return false;
  const end = Math.min(to, at + 1001);
  for (let i = at + 1; i < end; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x5c) i++;
    else if (code === 0x5b) return false;
    else if (code === 0x5d) return i > at + 1 && text.charCodeAt(i + 1) === 0x3a;
  }
  return false;
}

/**
 * What an ASCII character is to `noteLineCost`, by its code: a blank, a
 * character of inline syntax (`TABLE_SYNTAX`), one that may begin a link
 * literal (`@`, `:`, `w`, `m`, `x`), or nothing more (0) — a lookup for the
 * note's budget, which reads every character of a long note.
 */
const CHAR_BLANK = 1;
const CHAR_SYNTAX = 2;
const CHAR_LITERAL = 3;
const LINE_CHAR = new Uint8Array(128);
LINE_CHAR[0x20] = CHAR_BLANK;
LINE_CHAR[0x09] = CHAR_BLANK;
for (const ch of TABLE_SYNTAX) LINE_CHAR[ch.charCodeAt(0)] = CHAR_SYNTAX;
for (const ch of "@:wWmMxX") LINE_CHAR[ch.charCodeAt(0)] = CHAR_LITERAL;

/** Whether `text[from, to)` is a thematic break: three or more of one of `-`, `*`, `_`, and blanks between them. */
function isThematicBreak(text: string, from: number, to: number): boolean {
  let mark = 0;
  let count = 0;
  for (let i = from; i < to; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x20 || code === 0x09 || code === 0x0d) continue;
    if (code !== 0x2d && code !== 0x2a && code !== 0x5f) return false;
    if (mark === 0) mark = code;
    else if (code !== mark) return false;
    count++;
  }
  return count >= 3;
}

/**
 * What a line of text, `text[from, to)`, weighs to the note's budget: its
 * markers, a list item it opens, and its content by the parts a table row's
 * content is weighed by (`tableRowParts`) without the row's and the cells'
 * own weight — characters, inline syntax, starts of words (and a link glued
 * to a word), link literals, links and wiki links, footnote references (a `$`
 * is inline syntax, nothing more). One pass over character codes: it reads every line of a long
 * note, where the scan otherwise asks most lines nothing.
 */
/** What the quote and list markers a line begins with weigh to the note's budget beyond their characters, and the item they open. */
function markerCost(text: string, from: number, to: number): number {
  const kept = keptPrefix(text, from, to);
  if (kept === 0) return 0;
  const prefix = text.slice(from, from + kept);
  return W.marker * tableMarkerCount(prefix) + (opensListItem(prefix) ? W.item : 0);
}

/**
 * The containers a fence stands in on the line it opens on, from `prefix`, the line in front of the fence: one level
 * for each quote marker, each list item's marker and each footnote's label (`[^a]: ```` is a fence in the footnote:
 * its label weighed nothing, and a note of them ran the phone's index out of 128 MB within its budget, review of
 * `index-speicher-listen-mit-zaeunen`, F1), one per two blanks as `tableMarkerCount` counts them, and whether an item
 * opens on the line. Never fewer levels than `tableMarkerCount` gives of the markers walked: what the fence weighed
 * before the label counted stays its least (the blanks and dashes `tableMarkerCount` counts beyond the parser's
 * containers — a fence indented by three at the top, an item with three blanks behind its marker, a label's dashes —
 * keep their weight until the weight of a block at the top holds such a fence: a fence indented by one to three at
 * the top weighs no block, and at the head that took those levels away a note of them read whole ran the phone's index
 * out of 128 MB). The walk ends where neither a marker nor a label stands: read over a whole line, it gives what a fence
 * on it may stand in (`mayReachABudget`).
 */
const NO_FENCE: { levels: number; item: boolean } = { levels: 0, item: false };
const ITEM_MARKER = /(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)/y;
const FOOTNOTE_LABEL = /\[\^(?:\\[^]|[^\]\\ \t])+\]:/y;
export function fenceContainers(prefix: string): { levels: number; item: boolean } {
  let levels = 0;
  let blanks = 0;
  let item = false;
  let at = 0;
  for (;;) {
    while (prefix[at] === " " || prefix[at] === "\t") blanks += prefix[at++] === "\t" ? 4 : 1;
    if (at >= prefix.length) break;
    if (prefix[at] === ">") {
      levels++;
      at++;
    } else {
      ITEM_MARKER.lastIndex = at;
      FOOTNOTE_LABEL.lastIndex = at;
      if (ITEM_MARKER.test(prefix)) {
        levels++;
        item = true;
        at = ITEM_MARKER.lastIndex;
      } else if (FOOTNOTE_LABEL.test(prefix)) {
        levels++;
        at = FOOTNOTE_LABEL.lastIndex;
      } else break;
    }
    // The blank behind a marker or a label belongs to it.
    if (prefix[at] === " " || prefix[at] === "\t") at++;
  }
  // In front of a fence stand only its containers' markers and blanks: where the walk ends, the fence, or a line's
  // text, begins.
  const walked = prefix.slice(0, at);
  return { levels: Math.max(levels + Math.floor(blanks / 2), tableMarkerCount(walked)), item: item || opensListItem(walked) };
}

/** Whether the markers `prefix` of a line open a list item on it. */
function opensListItem(prefix: string): boolean {
  return /(?:^|[ \t>])(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/.test(prefix);
}

/** The containers the lines of fenced code stand in, by line: their levels (`tableMarkerCount`), and where a line opens an item. */
interface CodeContainers {
  marks: Uint32Array;
  items: Uint8Array;
}

/**
 * What a line of fenced code weighs: its characters and the line, and the quotes and items it stands in as a line of
 * text in them weighs them (`markerCost`) — never more than the upper bound (`mayReachABudget`) takes: `markerCost`
 * of the line's start, and on the line a fence opens on the containers in front of it (`fenceContainers`), where a
 * footnote's label, which `markerCost` does not read, counts as well (review of `index-speicher-listen-mit-zaeunen`,
 * F5: the sentence held only while no label counted).
 */
function codeLineCost(line: ScanLine, code: CodeContainers, index: number): number {
  return line.to - line.from + W.codeLine + W.marker * code.marks[index] + (code.items[index] ? W.item : 0);
}

function noteLineCost(text: string, from: number, to: number): number {
  const kept = keptPrefix(text, from, to);
  let cost = W.line + kept + markerCost(text, from, to);
  // A thematic break (`---`, `***`, `_ _ _`) is one node, whatever its characters: no line of text, no emphasis, no
  // syntax — its characters and its markers alone.
  if (isThematicBreak(text, from + kept, to)) return cost - W.line + (to - from - kept) + W.rule;
  const definition = beginsWithDefinition(text, from + kept, to);
  if (definition) cost += W.definition;
  let syntax = 0;
  let opens = 0;
  let emphasis = 0;
  let codeSpans = 0;
  let angles = 0;
  let entities = 0;
  let escapes = 0;
  let previous = -1;
  let words = 0;
  let literals = 0;
  let links = 0;
  let references = 0;
  let inWord = false;
  let wordStart = -1;
  // Brackets: how many plain ones are open and where the last opened, whether a footnote reference's or the label of a
  // full reference (`][`) is open.
  let plainOpen = 0;
  let plainAt = -1;
  let footnoteOpen = false;
  let labelOpen = false;
  const content = from + kept;
  for (let i = from + kept; i < to; i++) {
    const code = text.charCodeAt(i);
    // Most characters are letters: one look into the table, and on.
    const kind = code < 128 ? LINE_CHAR[code] : 0;
    if (kind === CHAR_BLANK) {
      inWord = false;
      previous = code;
      continue;
    }
    if (!inWord) {
      words++;
      wordStart = i;
    }
    if (kind === CHAR_SYNTAX) {
      if (code !== previous) {
        syntax++;
        if (code === 0x2a || code === 0x5f || code === 0x7e) emphasis++;
        else if (code === 0x60) codeSpans++;
        else if (code === 0x3c) angles++;
        else if (code === 0x26) entities++;
      }
      if (code === 0x5c) escapes++;
      if (code === 0x5b) {
        opens++;
        const next = text.charCodeAt(i + 1);
        const before = text.charCodeAt(i - 1);
        if (next === 0x5b) {
          links++;
          // Behind a `]` the reading view writes a comment in front of the link, as the table's weight counts it.
          if (before === 0x5d) cost += readerWikiLinkLead(text, i, false).length;
        } else if (next === 0x5e) {
          references++;
          footnoteOpen = true;
        } else if (before === 0x5d && i - 1 > content) labelOpen = true;
        else if (before !== 0x5b) {
          plainOpen++;
          plainAt = i;
        }
        // A link glued to the word before it is a piece of its own.
        if (inWord && wordStart !== i && before !== 0x5b && !(wordStart === i - 1 && before === 0x21)) words++;
      } else if (code === 0x5d) {
        const next = text.charCodeAt(i + 1);
        if (next === 0x28) {
          links++;
          if (labelOpen) labelOpen = false;
          else if (plainOpen > 0) plainOpen--;
        } else if (next === 0x5d || text.charCodeAt(i - 1) === 0x5d) {
          // A wiki link's end.
        } else if (footnoteOpen) footnoteOpen = false;
        else if (labelOpen) labelOpen = false;
        else if (plainOpen > 0) {
          plainOpen--;
          // A reference to a definition: `[text][label]`, `[label][]`, `[label]` — resolved, it holds what a link
          // holds. Not the label of a definition, a task's box or a callout's type at the line's start.
          const opener = plainAt === content;
          const box = opener && i === content + 2 && /[ xX]/.test(text[content + 1]) && (next === 0x20 || next === 0x09 || i + 1 >= to);
          const callout = opener && text.charCodeAt(content + 1) === 0x21;
          if (next !== 0x3a && !box && !callout) references++;
        }
      }
    } else if (kind === CHAR_LITERAL) {
      if (code === 0x40) {
        literals++;
        if (isRelativeDate(text, i, to)) cost += RELATIVE_DATE_SHOWN_CHARS + W.word * RELATIVE_DATE_SHOWN_WORDS;
      } else if (code === 0x3a) {
        if (text.charCodeAt(i + 1) === 0x2f && text.charCodeAt(i + 2) === 0x2f) literals++;
      } else if ((code | 0x20) === 0x77) {
        if (lowerIs(text, i + 1, "ww.")) literals++;
      } else if ((code | 0x20) === 0x6d) {
        if (lowerIs(text, i + 1, "ailto:")) literals++;
      } else if (lowerIs(text, i + 1, "mpp:")) literals++;
    }
    inWord = true;
    previous = code;
  }
  return (
    cost +
    (to - from - kept) +
    W.syntax * syntax +
    W.open * opens +
    W.emphasis * emphasis +
    W.codeSpan * codeSpans +
    W.angle * angles +
    W.entity * entities +
    W.escape * escapes +
    W.literal * literals +
    W.word * words +
    W.reference * references +
    W.link * links
  );
}

/**
 * The blocks of a note to read as text so that the whole note weighs no more
 * than `NOTE_BUDGET`, the heaviest first: a block is the lines between two
 * blank lines (fenced code and HTML that runs on to its end stay one block,
 * blank lines and all); headings are blocks of their own, read as text only
 * where the rest cannot bring the note into its budget, and the properties
 * block is never read as text. Each weighs its lines
 * (`noteLineCost`), its tables by the table weight, and what `ranges`
 * already reads as written, its stretches, by what text costs. The choice
 * depends on the text alone, so every device makes the same.
 */
function noteBudgetRanges(text: string, lines: ScanLine[], kinds: Uint8Array, code: CodeContainers, facts: Uint8Array, tables: Map<number, { last: number; cost: number; peak: number; held: number }>, ranges: BoundedRange[], reading: MarkdownReading, weights: Float64Array, observe?: InlineScanObserver, previous?: readonly BoundedRange[]): BoundedRange[] {
  const properties = reading.properties ? frontmatterSpan(text) : null;
  // A `---` in the first line that nothing closes sets how the parser reads the whole note (no blocks within blocks):
  // its line is never read as text, as a properties block is not. Stood in with the block behind it, it was gone from
  // the note's tree, which read the rest the other way — `- a` an item, `> b` a quote — and a rename wrote into a code
  // span the note read whole has there (review of L14, round three).
  const propertiesEnd = properties ? properties.end : reading.properties && lines.length > 0 && opensUnclosedProperties(text) ? lines[0].to : 0;
  type NoteBlock = { from: number; to: number; weight: number; asText: number; headings: boolean };
  const blocks: NoteBlock[] = [];
  let block: NoteBlock | null = null;
  let total = 0;
  let written = 0;
  let heaviestTable = 0;
  // Whether a blank line stands between the current line and the last that was none, and the characters of the blank
  // lines since; whether the last block is a heading.
  let broken = false;
  let blankChars = 0;
  const close = () => {
    if (block) blocks.push(block);
    block = null;
  };
  /**
   * Whether a block of the note's budget begins at the line `index`: where the
   * parser holds nothing open across its start (`LINE_BLOCK_START`), behind a
   * blank line, at a heading of the note itself and behind one. Read as text,
   * a block is one line of stand-ins: begun there, it is a paragraph of its
   * own, and what follows it reads as in the note (`readAsTextParts`). An item's
   * second paragraph, indented code in an item, a fence across a blank line are
   * part of the block before them; so is everything behind indented code across
   * a blank line, which the parser holds open.
   */
  const startsBlock = (index: number, heading: boolean): boolean => (facts[index] & LINE_BLOCK_START) !== 0 && (block === null || broken || heading || (block as NoteBlock | null)?.headings === true);
  // What a block weighs (`W.block`) is the parser's work for a block of the text, as the weights were calibrated: one for
  // each stretch behind a blank line — but a line indented behind one, or behind a line that may be indented code,
  // which goes on with what stands before it — and one where headings and other lines meet. Where the budget may cut
  // a block of its own (`startsBlock`) is the parser's question, apart from that: a loose list is one block of the
  // budget and weighs a block for each item, a run of headings a block of the budget each and weighs one.
  let lastHeadings: boolean | null = null;
  let deepBefore = false;
  const add = (index: number, from: number, to: number, weight: number, asText: number, headings = false) => {
    // An indented line goes on with the block in front of it only where something stands open across its start: at the
    // top (`LINE_TOP_BEGINS`) it begins a block of its own, a paragraph or a fence indented by one to three, and weighs
    // one (a note of fences indented by one weighed no block for any of them, and read whole at its budget it ran the
    // phone's index out of 128 MB).
    const indented = (text.charCodeAt(from) === 0x20 || text.charCodeAt(from) === 0x09) && (facts[index] & LINE_TOP_BEGINS) === 0;
    const weighsBlock = lastHeadings === null || (broken ? !(lastHeadings === false && (indented || (deepBefore && !headings))) : lastHeadings !== headings);
    // Where headings and other lines meet, the parser begins a block: a heading of the note's own stands on a line it
    // begins one on, and so does the line behind it (no container stands across either, neither is lazy) — where the
    // block stage lets a reading begin there (`LINE_BLOCK_START`). A line that is only a block id names the heading in
    // front of it and begins nothing: begun there, the id was read in a piece of its own, named nothing, and was missing
    // from the note's blocks without a word (review of L14, round nine, the judge at seeds 70 to 77).
    if (block && (startsBlock(index, headings) || ((block as NoteBlock).headings !== headings && (facts[index] & LINE_BLOCK_START) !== 0))) close();
    if (block) block.asText += blankChars;
    broken = false;
    blankChars = 0;
    if (!block) block = { from, to, weight: 0, asText: 0, headings };
    if (weighsBlock) weight += W.block;
    lastHeadings = headings;
    deepBefore = indentOf(lines[lineAt(lines, Math.max(from, to - 1))].text) >= 4;
    total += weight;
    weights[index] += weight;
    block.to = to;
    block.weight += weight;
    block.asText += asText;
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (line.to <= propertiesEnd) continue;
    const kind = kinds[index];
    if (kind !== LINE_CODE && isBlank(line.text)) {
      broken = true;
      blankChars += line.to - line.from + 1;
      continue;
    }
    // A block read as text is one line of stand-ins: it weighs its characters.
    const asText = line.to - line.from + 1;
    // A heading of the note itself is a block of its own, read as text last: the outline and the links to them hang on
    // them. One in a list item or a quote stays in the block around it.
    if (kind === LINE_HEADING && facts[index] & LINE_BLOCK_START) {
      add(index, line.from, line.to, W.heading + noteLineCost(text, line.from, line.to), asText, true);
      continue;
    }
    while (written < ranges.length && ranges[written].to <= line.from) written++;
    const table = tables.get(index);
    if (table) {
      const end = lines[table.last].to;
      const written = end - line.from + W.textLine * (table.last - index + 1) + table.held;
      if (table.cost >= 0) heaviestTable = Math.max(heaviestTable, table.peak);
      add(index, line.from, end, table.cost < 0 ? written : table.cost, end - line.from + 1);
      index = table.last;
      continue;
    }
    if (written < ranges.length && ranges[written].from < line.to) {
      // Read as written already: what text costs, its line end kept — and its markers, which such a stretch keeps: the
      // parser opens the quotes and items of each of its lines as of any other (review of L14, 2026-11-26: a quote of
      // 20 000 lines changing depth weighed 9.7 M as text, and ran the index out of 128 MB, where the same quote of
      // 10 000 lines weighed 200 M and was read as text).
      add(index, line.from, line.to, line.to - line.from + W.textLine + markerCost(text, line.from, line.to), asText);
      continue;
    }
    add(index, line.from, line.to, kind === LINE_CODE ? codeLineCost(line, code, index) : noteLineCost(text, line.from, line.to), asText);
  }
  close();
  // The peak of the heaviest table while it is resolved, on top of what stays: it is there whichever blocks are read as text.
  total += (heaviestTable * W.tablePeak) / 100;
  observe?.note?.(total);
  // Held: the blocks an earlier decision on this text read as text (the editor's, while it is typed in). Within a
  // tenth under the budget they stay text, and they are the first chosen over it: one keystroke at the threshold
  // turns no block back and forth, and among blocks of about the same weight the one read as text stays the one.
  const held = (previous ?? []).filter((range) => range.block);
  if (total <= noteBudget && (held.length === 0 || total <= noteBudget * (1 - NOTE_HYSTERESIS))) return [];
  const isHeld = (i: number): boolean => {
    const { from, to } = blocks[i];
    let lo = 0;
    let hi = held.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (held[mid].to <= from) lo = mid + 1;
      else hi = mid;
    }
    return lo < held.length && held[lo].from < to;
  };
  const chosen: BoundedRange[] = [];
  // The heaviest first; headings only where the rest cannot bring the note into its budget.
  // A block read as text is a paragraph of one line of stand-ins: alone, it weighs a line and a block besides its
  // characters; next to a block read as text it is part of that one's line, and between two it joins them into one.
  // (A note of footnotes, weighed by characters alone, read its references as text and kept 5 684 paragraphs of
  // stand-ins between its definitions, and ran out of 128 MB.)
  const paragraph = W.line + W.block;
  const asTextAt = new Uint8Array(blocks.length);
  const besideAsText = (i: number, j: number): boolean =>
    j >= 0 && j < blocks.length && asTextAt[j] === 1 && onlyBlanksBetween(text, blocks[Math.min(i, j)].to, blocks[Math.max(i, j)].from);
  const heaviest = blocks
    .map((_, i) => i)
    // A block lighter than the paragraph it would become alone still helps among others read as text: they join
    // into one line (a note of 56 000 thematic breaks between blank lines ran the index out of 128 MB, no block of
    // it heavy enough to be chosen alone).
    .filter((i) => blocks[i].weight > blocks[i].asText)
    .sort((x, y) => Number(blocks[x].headings) - Number(blocks[y].headings) || blocks[y].weight - blocks[x].weight || x - y);
  const order = held.length > 0 ? [...heaviest.filter(isHeld), ...heaviest.filter((i) => !isHeld(i))] : heaviest;
  for (const i of order) {
    if (total <= noteBudget && !(held.length > 0 && isHeld(i))) break;
    const candidate = blocks[i];
    const before = besideAsText(i, i - 1);
    const after = besideAsText(i, i + 1);
    asTextAt[i] = 1;
    chosen.push({ from: candidate.from, to: candidate.to, block: true });
    total -= candidate.weight - candidate.asText - (before && after ? -paragraph : before || after ? 0 : paragraph);
  }
  // Blocks with only blank lines between them are one range, the blank lines standing in as well: one line, not a
  // paragraph a block (40 000 short paragraphs read as text still filled 128 MB).
  chosen.sort((x, y) => x.from - y.from);
  const joined: BoundedRange[] = [];
  for (const range of chosen) {
    const previous = joined[joined.length - 1];
    if (previous && onlyBlanksBetween(text, previous.to, range.from)) previous.to = range.to;
    else joined.push(range);
  }
  return standInsApart(text, lines, facts, joined, blocks, reading, observe);
}

/** The lines read around a stand-in for the check of `standInsApart`: up to a blank line, at most this many. */
const BESIDE_LINES = 64;

/**
 * The ranges read as text, each grown over the block beside it until its
 * stand-in — one paragraph of stand-ins — changes nothing of how the lines
 * beside it are read (review of L14, 2026-12-01: a stand-in behind which
 * `10)` went on as its text, ate the item, and the paragraph indented under
 * it became code). Checked with the parser's block stage, as the windows are:
 * the lines in front of the range from the line the parser begins a block on,
 * and the lines behind it up to a blank line, each read with the stand-in
 * beside them and without it, give the same leaves, and the stand-in is a
 * paragraph of its own.
 */
function standInsApart(text: string, lines: ScanLine[], facts: Uint8Array, ranges: BoundedRange[], blocks: ReadonlyArray<{ from: number; to: number }>, reading: MarkdownReading, observe?: InlineScanObserver): BoundedRange[] {
  if (ranges.length === 0) return ranges;
  let checks = 0;
  const stage = { tables: reading.tables, properties: false };
  const standIn = STAND_IN.repeat(8);
  const leavesOf = (slice: string, shift: number): string[] => {
    const starts = stageLineStarts(slice);
    const read = readNoteBlocks(slice, starts, stage, { lines: starts.length + 1, cost: Number.POSITIVE_INFINITY });
    const out: string[] = [];
    for (let k = 0; k < read.count; k++) out.push(`${read.leaves[3 * k]}:${read.leaves[3 * k + 1] + shift}:${read.leaves[3 * k + 2] + shift}`);
    return out;
  };
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((leaf, k) => leaf === b[k]);
  // The stand-in a paragraph of its own: one leaf over it, and every other leaf as read without it.
  const apart = (alone: string[], beside: string[], own: string) => same(alone, beside.filter((leaf) => leaf !== own));
  const lineIndexAt = (at: number) => lineAt(lines, at);
  const fitsAfter = (range: BoundedRange): boolean => {
    checks++;
    let next = lineIndexAt(range.to) + 1;
    if (next >= lines.length || isBlank(lines[next].text)) return true;
    let last = next;
    while (last + 1 < lines.length && last - next < BESIDE_LINES && !isBlank(lines[last + 1].text)) last++;
    const stretch = text.slice(lines[next].from, lines[last].to);
    return apart(leavesOf(stretch, 0), leavesOf(`${standIn}\n${stretch}`, -(standIn.length + 1)), `${LEAF_PARAGRAPH}:${-(standIn.length + 1)}:${-1}`);
  };
  const fitsBefore = (range: BoundedRange): boolean => {
    checks++;
    const at = lineIndexAt(range.from);
    if (at === 0 || isBlank(lines[at - 1].text)) return true;
    let first = at - 1;
    while (first > 0 && at - first < BESIDE_LINES && !(facts[first] & LINE_BLOCK_START)) first--;
    if (!(facts[first] & LINE_BLOCK_START)) return false;
    const stretch = text.slice(lines[first].from, lines[at - 1].to);
    return apart(leavesOf(stretch, 0), leavesOf(`${stretch}\n${standIn}`, 0), `${LEAF_PARAGRAPH}:${stretch.length + 1}:${stretch.length + 1 + standIn.length}`);
  };
  // The block of the budget that holds `at`, or the nearest behind (`ahead`) or in front of it.
  const blockAround = (at: number, ahead: boolean): { from: number; to: number } | null => {
    let lo = 0;
    let hi = blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].to <= at) lo = mid + 1;
      else hi = mid;
    }
    if (ahead) return lo < blocks.length ? blocks[lo] : null;
    return lo < blocks.length && blocks[lo].from <= at ? blocks[lo] : lo > 0 ? blocks[lo - 1] : null;
  };
  // In text order, each range grows over the blocks in front of it up to the range before, and over those behind it:
  // every check either takes in a block no range took in before or ends the range's growth on that side, so the
  // checks are at most twice the blocks and the ranges (`observe.standIns`), however the ranges lie.
  const out: BoundedRange[] = [];
  const touches = (previous: BoundedRange | undefined, from: number) => previous !== undefined && (previous.to >= from || onlyBlanksBetween(text, previous.to, from));
  for (const original of ranges) {
    let range: BoundedRange;
    if (touches(out[out.length - 1], original.from)) {
      // Within or right behind the range before: what stands in front of it was checked there.
      range = out.pop()!;
      if (original.to <= range.to) {
        out.push(range);
        continue;
      }
      range.to = original.to;
    } else {
      range = { ...original };
      while (!fitsBefore(range)) {
        const before = blockAround(lines[lineIndexAt(range.from) - 1].from, false);
        if (!before || before.from >= range.from) break;
        if (touches(out[out.length - 1], before.from)) {
          range.from = out.pop()!.from;
          break;
        }
        range.from = before.from;
      }
    }
    while (!fitsAfter(range)) {
      const after = blockAround(lines[lineIndexAt(range.to) + 1].from, true);
      if (!after || after.to <= range.to) break;
      range.to = after.to;
    }
    out.push(range);
  }
  observe?.standIns?.(checks, ranges.length, blocks.length);
  return out;
}

/**
 * The share of the note's budget a piece of a block read as text may weigh
 * (`readAsTextParts`): the parse of the note holds its tree while a piece is
 * read beside it, and what stays of a parse is about a tenth of its peak
 * (Gesamtplan Leistung § 3a.1) — half the budget for the piece leaves the
 * rest to the tree. `perf:notes -- --check` reads notes far over the budget
 * as the index and a rename read them, pieces and all, under the heap.
 */
export const PIECE_SHARE = 0.5;
let pieceShare = PIECE_SHARE;
/**
 * The share of the note's budget pieces are gathered up to: units and items
 * follow each other into one piece up to this weight. Smaller pieces read
 * faster — the tree of a list is built in a pass per list (`prepareList` of
 * mdast-util-from-markdown) that grows faster than the list: 50 000 linked
 * items took 7.4 s in pieces of half the budget and 3.4 s in pieces of a
 * fiftieth, with a third of the heap.
 */
const PIECE_GATHER_SHARE = 0.02;
/*
 * No cap on what is read in pieces (2026-11-26). A cap of four budgets left
 * half the links of a mixed note of 1 MB unread on the phone, and saved no
 * time against the parse it replaced: in pieces a note is read in linear time,
 * 1 to 7 s a megabyte here, where `main`'s parse of the same note took 39 s
 * for 1 MB of mixed blocks and 190 s for 4 MB of list items (Performance_Notes.md).
 */

/**
 * The share of the note's budget a piece may weigh; only the tests and the
 * calibration change it. `apart`: every unit and every item of a list cut is
 * a piece of its own, whatever it weighs — the tests' way to read every cut
 * against the note read whole.
 */
export function setPieceShare(share: number, apart = false): void {
  pieceShare = share;
  piecesApart = apart;
}
let piecesApart = false;

/** A stretch of a block read as text that the parser reads on its own for the note's facts: whole lines, in the note's places. */
export interface ReadPiece {
  from: number;
  to: number;
  /**
   * Where the note's block begins that this piece begins within — a list, a quote, a table cut at its items or lines —
   * where that is before the piece (behind the blanks its line may begin with, `blockStartOn`); absent where the piece begins a block. A block id on a line of its own names the
   * whole block (`noteSource.ts`): the readers bind it there, not to the part a piece holds (review of L14, round nine,
   * F-1: a list of 6 000 items held whole for its id was not read at all).
   */
  continues?: number;
}

/**
 * What the parse budget does with a note (L14, Weg A and B): the stretches it
 * reads as text (`overBudgetInlineRanges`); the pieces of the blocks read as
 * text, which the readers of a note's facts — the index, a rename, its block
 * ids — read one at a time with the parser itself, keep what they need of and
 * let go, so that a block shown as text keeps its links, tags and block ids;
 * and what is read as text and not read for facts at all — a paragraph over
 * the inline budget (as before L14), a block that cannot be cut into pieces
 * small enough —, which the note's notice names.
 */
export interface ReadAsTextParts {
  ranges: BoundedRange[];
  pieces: ReadPiece[];
  unread: BoundedRange[];
  /**
   * Whether the note begins with a `---` that nothing closes: the parser then
   * reads no blocks within blocks anywhere in it, and the note has no `---`
   * line that would close it. A piece read behind a `---` of its own is read
   * as in the note (`forEachReadPiece`).
   */
  behindUnclosedProperties?: boolean;
}

/**
 * The leaf of `blocks` that holds the place `at` (begins at or before it and ends behind it), its kind and start; null
 * where none does. An item's marker and a table's row are no leaves of their own here: a row's table holds it.
 */
function leafAt(blocks: NoteBlocks, at: number): { kind: number; from: number } | null {
  const { leaves, count } = blocks;
  let lo = 0;
  let hi = count - 1;
  let last = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (leaves[3 * mid + 1] <= at) {
      last = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  for (let k = last; k >= 0; k--) {
    const kind = leaves[3 * k];
    if (kind === ITEM_START || kind === LEAF_TABLE_ROW) continue;
    return leaves[3 * k + 2] > at ? { kind, from: leaves[3 * k + 1] } : null;
  }
  return null;
}

/** The index of the first of `lines` that ends at or after `at`. */
/**
 * Where a block of the note's top level that begins on the line at `from` begins: behind up to three blanks, where the
 * parser begins it (a list two blanks in begins at its marker); at the line's start where the line is indented as code.
 * A piece's own block and the note's are compared there, never at a line's start (review of L14, round ten: the judge
 * found 32 notes whose id behind a block indented by a blank or two named another place in pieces than whole).
 */
export function blockStartOn(text: string, from: number): number {
  let column = 0;
  for (let at = from; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 0x20) column++;
    else if (code === 0x09) column += 4 - (column % 4);
    else return at;
    if (column >= 4) return from;
  }
  return text.length;
}

function lineAt(lines: ScanLine[], at: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].to < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The parts of `text` the parse budget reads as text, and how its blocks read
 * as text are read for facts (`ReadAsTextParts`). A block read as text is cut
 * into units, each beginning where the note itself does — behind a blank line
 * at the start of its line, at a heading and behind one (`noteBudgetRanges`
 * keeps an indented block with the block before it) —, a unit heavier than a
 * piece is cut where the parser lets a piece begin (`LINE_PIECE_START`: an
 * item of its outermost list, a line of a quote); the units and cuts follow
 * each other into pieces up to that weight. What cannot be cut that small is
 * unread. Linear in the note: the parser's block stage, no inline parse.
 */
export function readAsTextParts(text: string, reading: MarkdownReading = NOTE_READING, previous?: readonly BoundedRange[]): ReadAsTextParts {
  if (previous) return partsOrWhole(text, reading, () => scannedParts(text, reading, previous));
  // The index parses a note and then reads its facts: one scan for both.
  const key = `${noteBudget} ${pieceShare} ${piecesApart} ${weightsVersion} ${reading.tables} ${reading.properties} ${reading.notes}`;
  if (lastParts && lastParts.text === text && lastParts.key === key) return lastParts.parts;
  const parts = partsOrWhole(text, reading, () => scannedParts(text, reading));
  lastParts = { text, key, parts };
  return parts;
}

/** The parts `read` finds, or — where the budget's reading met an inner error — the whole note as one part read as text, unread (`failedReading`). */
function partsOrWhole(text: string, reading: MarkdownReading, read: () => ReadAsTextParts): ReadAsTextParts {
  let parts: ReadAsTextParts | null = null;
  if (failedReading === text) failedReading = null;
  try {
    parts = read();
  } catch (error) {
    readingFailed(text, error);
  }
  if (parts && !budgetReadingFailed(text)) return parts;
  const from = failedFrom(text, reading);
  if (from >= text.length) return { ranges: [], pieces: [], unread: [] };
  return { ranges: [{ from, to: text.length, block: true }], pieces: [], unread: [{ from, to: text.length }] };
}

/** The last note `readAsTextParts` read, and what it found: one entry, so that a parse and the reading of its facts share a scan. */
let lastParts: { text: string; key: string; parts: ReadAsTextParts } | null = null;

function scannedParts(text: string, reading: MarkdownReading, previous?: readonly BoundedRange[]): ReadAsTextParts {
  let scan: NoteScan | null = null;
  // Where no budget can read anything as text, nothing is (`mayReachABudget`): no block stage, no scan.
  if (!mayReachABudget(text, reading, previous)) return { ranges: [], pieces: [], unread: [] };
  const ranges = overBudgetInlineRanges(text, text.length > NOTE_SCAN_FROM && reading.notes !== false ? { blocks: (found) => (scan = found) } : undefined, reading, previous);
  const found = scan as NoteScan | null;
  if (!found || found.blocks.length === 0) return { ranges, pieces: [], unread: ranges.filter((range) => !range.table && !range.block) };
  // What of the blocks read as text is unread, in text order (`leaveUnread` joins neighbours); the paragraphs over
  // the inline budget are unread as well, and join it at the end.
  const unread: BoundedRange[] = [];
  const pieces: ReadPiece[] = [];
  const limit = pieceShare * noteBudget;
  const gather = Math.min(limit, PIECE_GATHER_SHARE * noteBudget);
  const leaveUnread = (from: number, to: number) => {
    const last = unread[unread.length - 1];
    if (last && onlyBlanksBetween(text, last.to, from)) last.to = Math.max(last.to, to);
    else unread.push({ from, to });
  };
  // Where a piece read alone reads as in the note (`LINE_PIECE_START`): the parser holds open across the line only the
  // quotes its own markers open and one list whose item it begins. A unit heavier than a piece is cut there.
  const { lines, kinds, weights, facts } = found;
  const cutsOf = (from: number, to: number): number[] => {
    const cuts: number[] = [];
    for (let at = from + 1; at <= to; at++) if (facts[at] & LINE_PIECE_START && !(kinds[at] !== LINE_CODE && isBlank(lines[at].text))) cuts.push(at);
    return cuts;
  };
  // The line each line's block of the note begins on (`LINE_TOP_BEGINS` at or before it), found once for the note. Not
  // `LINE_BLOCK_START`: a list right behind a paragraph begins a block where no reading may begin, and its pieces then
  // went on with the paragraph in front of it (review of L14, round ten).
  let beginsOn: Int32Array | null = null;
  const blockBegins = (line: number): number => {
    let on = beginsOn;
    if (!on) {
      on = beginsOn = new Int32Array(lines.length);
      for (let at = 0, last = 0; at < lines.length; at++) on[at] = last = facts[at] & LINE_TOP_BEGINS ? at : last;
    }
    return on[line];
  };
  for (const block of found.blocks) {
    const first = lineAt(lines, block.from);
    let last = first;
    while (last + 1 < lines.length && lines[last + 1].from < block.to) last++;
    // The units: [first line, last line, weight]. Each begins where a block of the note's budget may (`noteBudgetRanges`).
    const units: Array<[number, number, number]> = [];
    const heading = (at: number) => kinds[at] === LINE_HEADING && (facts[at] & LINE_BLOCK_START) !== 0;
    let blankBefore = false;
    for (let at = first; at <= last; at++) {
      if (kinds[at] !== LINE_CODE && isBlank(lines[at].text)) {
        blankBefore = true;
        continue;
      }
      const starts = units.length === 0 || ((facts[at] & LINE_BLOCK_START) !== 0 && (blankBefore || heading(at - 1) || heading(at)));
      blankBefore = false;
      if (starts) units.push([at, at, weights[at]]);
      else {
        const unit = units[units.length - 1];
        unit[1] = at;
        unit[2] += weights[at];
      }
    }
    type Gathered = { from: number; to: number; weight: number };
    let piece: Gathered | null = null;
    const flush = () => {
      if (piece) {
        const first = lineAt(lines, piece.from);
        const begins = blockBegins(first);
        pieces.push(begins < first ? { from: piece.from, to: piece.to, continues: blockStartOn(text, lines[begins].from) } : { from: piece.from, to: piece.to });
      }
      piece = null;
    };
    const take = (from: number, to: number, weight: number) => {
      const current = piece as Gathered | null;
      if (current && !piecesApart && current.weight + weight <= gather) {
        current.to = lines[to].to;
        current.weight += weight;
      } else {
        flush();
        piece = { from: lines[from].from, to: lines[to].to, weight };
      }
    };
    for (const [from, to, weight] of units) {
      if (weight <= limit && !(piecesApart && cutsOf(from, to).length)) {
        take(from, to, weight);
        continue;
      }
      const cuts = cutsOf(from, to);
      if (cuts.length === 0) {
        flush();
        leaveUnread(lines[from].from, lines[to].to);
        continue;
      }
      const bounds = [from, ...cuts, to + 1];
      for (let k = 0; k + 1 < bounds.length; k++) {
        let end = bounds[k + 1] - 1;
        while (end > bounds[k] && isBlank(lines[end].text)) end--;
        let part = 0;
        for (let at = bounds[k]; at <= end; at++) part += weights[at];
        if (part <= limit || piecesApart) take(bounds[k], end, part);
        else {
          flush();
          leaveUnread(lines[bounds[k]].from, lines[end].to);
        }
      }
    }
    flush();
  }
  return { ranges, pieces, unread: unitedRanges(unread, found.inline).map(({ from, to }) => ({ from, to })), ...(reading.properties && opensUnclosedProperties(text) ? { behindUnclosedProperties: true } : {}) };
}

/** Whether the place `at` lies in one of `ranges` (in text order, apart), found by halving. */
export function inBoundedRanges(ranges: readonly BoundedRange[], at: number | undefined): boolean {
  if (typeof at !== "number") return false;
  let lo = 0;
  let hi = ranges.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ranges[mid].to <= at) lo = mid + 1;
    else hi = mid;
  }
  return lo < ranges.length && ranges[lo].from <= at;
}

/** Whether `text[from, to)` holds nothing but blanks and line ends. */
export function onlyBlanksBetween(text: string, from: number, to: number): boolean {
  for (let i = from; i < to; i++) {
    const code = text.charCodeAt(i);
    if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) return false;
  }
  return true;
}

/**
 * What every character of a stretch read as written stands in for: one
 * noncharacter (U+FDD0), which Unicode keeps free for exactly this — standing
 * in for something inside a program. One UTF-16 unit, so every place in the
 * text stays where it was. Every character but a line end stands in, blanks
 * too, so the parser finds nothing to read there — no syntax, no link
 * literal, no word, no cell: GFM tries an address at every start of a run of
 * letters, and its table parser reads a long line as a header row, a piece
 * for each stretch between blanks; a paragraph of 1.5 MB of `x x …` ran a
 * parse out of 128 MB with nothing else in it, on main as well (L14).
 * The characters come back by their places (`restoreBoundedTree`).
 */
const STAND_IN = "\ufdd0";
/**
 * `text[from, to)` with every character but its line ends standing in, onto
 * `pieces`: a run of stand-ins for each line, one string of them repeated —
 * a replace by a pattern over 4 MB held 112 MB while it ran. A block read as
 * text (`BoundedRange.block`) stands in its line ends too, so that it is one
 * line: a line of stand-ins is events of its own, 60 000 lines of them filled
 * 128 MB where ten lines of the same length passed in 28 MB. The places in
 * the text stay as they are; `restoreBoundedTree` gives every node its line
 * and column back from them.
 */
function standInKeepingLineEnds(text: string, from: number, to: number, pieces: string[]): void {
  let at = from;
  for (let i = from; i < to; i++) {
    const code = text.charCodeAt(i);
    if (code !== 0x0a && code !== 0x0d) continue;
    if (i > at) pieces.push(STAND_IN.repeat(i - at));
    pieces.push(text[i]);
    at = i + 1;
  }
  if (to > at) pieces.push(STAND_IN.repeat(to - at));
}

/** A text made safe to parse, and how to give a parsed value back its characters. */
export interface BoundedMarkdown {
  /** The text to hand the parser: as long as the original, character for character, except inside `ranges`. */
  text: string;
  /** The stretches read as written. */
  ranges: BoundedRange[];
  /** The text the ranges were measured in, which `restoreBoundedTree` gives the characters back from. */
  original: string;
  /**
   * The labels the definitions in the blocks read as text define (`readerDefinitions`), as the parser compares them
   * (`normalizeIdentifier`): a reference or a footnote's call outside those blocks reads as in the note read whole. They
   * are given to the parser, never to its text (`boundedDefinitionsSyntax`). Absent where there are none.
   */
  defined?: { links: string[]; footnotes: string[] };
}

/**
 * `text` with every stretch over the budget read as written: inside such a
 * stretch every character but line ends stands in as one
 * noncharacter, so the parser reads plain text there — in linear time and
 * memory — and `restoreBoundedTree` gives the characters back by their
 * places. Outside the stretches nothing changes; a note a person writes
 * comes back as it is.
 */
export function boundMarkdownForParse(text: string, reading: MarkdownReading = NOTE_READING): BoundedMarkdown {
  return boundMarkdownInRanges(text, readAsTextParts(text, reading).ranges);
}

/**
 * How many characters at `at`, the start of a line of a range, stay as they
 * are: the blanks, `>` and list markers the line begins with, so that a
 * paragraph read as written keeps the quote or list item it stands in. A
 * table's range starts behind its markers already, and a block read as text
 * (`BoundedRange.block`) keeps none: it becomes a paragraph.
 */
function keptPrefix(text: string, at: number, to: number): number {
  let i = at;
  for (;;) {
    while (i < to && (text[i] === " " || text[i] === "\t")) i++;
    if (text[i] === ">") {
      i++;
      continue;
    }
    let marker = i;
    if (text[marker] === "-" || text[marker] === "+" || text[marker] === "*") marker++;
    else {
      while (marker < to && marker - i < 9 && text.charCodeAt(marker) >= 0x30 && text.charCodeAt(marker) <= 0x39) marker++;
      if (marker === i || (text[marker] !== "." && text[marker] !== ")")) return i - at;
      marker++;
    }
    // A marker counts with a blank behind it, or at the line's end.
    if (marker < to && text[marker] !== " " && text[marker] !== "\t" && text[marker] !== "\n" && text[marker] !== "\r") return i - at;
    i = marker;
  }
}

/** Whether `range` keeps the markers its lines begin with (`keptPrefix`). */
const keepsMarkers = (range: BoundedRange): boolean => !range.table && !range.block;

/**
 * `text` with `ranges` read as written (`boundMarkdownForParse`), for a caller that unites the ranges of more than one
 * reading. With `definitions` (the reading view's), the definitions that stand in a block read as text — a footnote's
 * `[^label]:`, a link reference's `[label]: destination` — are given the parser behind the text, so that a call or a
 * reference outside the block reads as in the note read whole (review of L14, round nine, F-4: `- [ ] [^c]` read as
 * text where `[^c]:` stood in a block read as text, and the item's paragraph began four characters later).
 */
export function boundMarkdownInRanges(text: string, ranges: BoundedRange[], options: { definitions?: boolean } = {}): BoundedMarkdown {
  if (ranges.length === 0) return { text, ranges, original: text };
  // One replace a stretch, not a string grown by a character: a range of a million `[` held a million pieces (review, 2026-11-16).
  const pieces: string[] = [];
  let at = 0;
  for (const range of ranges) {
    pieces.push(text.slice(at, range.from));
    if (!keepsMarkers(range)) {
      if (range.block) pieces.push(STAND_IN.repeat(range.to - range.from));
      else standInKeepingLineEnds(text, range.from, range.to, pieces);
    } else {
      // Line by line: the markers a line begins with stay, the rest stands in.
      let line = range.from;
      while (line < range.to) {
        let end = text.indexOf("\n", line);
        end = end < 0 || end >= range.to ? range.to : end + 1;
        const kept = line === 0 || text[line - 1] === "\n" ? keptPrefix(text, line, end) : 0;
        pieces.push(text.slice(line, line + kept));
        standInKeepingLineEnds(text, line + kept, end, pieces);
        line = end;
      }
    }
    at = range.to;
  }
  pieces.push(text.slice(at));
  const defined = options.definitions ? readerDefinitions(text, ranges) : null;
  if (!defined || defined.links.length + defined.footnotes.length === 0) return { text: pieces.join(""), ranges, original: text };
  return { text: pieces.join(""), ranges, original: text, defined };
}

/** A label as the parser compares labels (micromark's `normalizeIdentifier`). */
function normalizedLabel(label: string): string {
  return label.replace(/[\t\n\r ]+/g, " ").replace(/^ | $/g, "").toLowerCase().toUpperCase();
}

/** The parser's state a definition enters its label in (micromark's `parser.defined`, GFM's `parser.gfmFootnotes`). */
interface DefiningParser {
  defined: string[];
  gfmFootnotes?: string[];
}

/**
 * The micromark extension that enters the labels of `bounded.defined` in the parser before it reads the text: a flow
 * construct tried at the first line, which consumes nothing. Null where there are none.
 *
 * Until round ten of the review of L14 the definitions were given behind the text and their nodes dropped again. A
 * note that ends in a block only a marker closes (a fence, `<script`, `$$` of the formulas' plugin) took them into that
 * block, and the reading view drew a footnote's call and a task item's checkbox as text, without a word.
 */
export function boundedDefinitionsSyntax(bounded: BoundedMarkdown): { flow: Record<string, unknown> } | null {
  const defined = bounded.defined;
  if (!defined) return null;
  const entered = new WeakSet<object>();
  const construct = {
    name: "plainvaBoundedDefinitions",
    tokenize(this: { parser: DefiningParser }, _effects: unknown, _ok: unknown, nok: (code: number | null) => unknown) {
      const parser = this.parser;
      if (!entered.has(parser)) {
        entered.add(parser);
        parser.defined.push(...defined.links);
        (parser.gfmFootnotes ??= []).push(...defined.footnotes);
      }
      return nok;
    },
  };
  return { flow: { null: [construct] } };
}

/**
 * The remark plugin of a bounded text: it gives the parser the definitions of the blocks read as text
 * (`boundedDefinitionsSyntax`) and the parsed tree its characters back (`restoreBoundedTree`). It runs first.
 */
export function remarkBoundedMarkdown(bounded: BoundedMarkdown): (this: { data(): object } | undefined) => (tree: unknown) => void {
  return function (this: { data(): object } | undefined) {
    const syntax = boundedDefinitionsSyntax(bounded);
    // Called without a processor (a tree parsed elsewhere, restored only), there is no parser to give them to.
    if (syntax && typeof this?.data === "function") {
      const data = this.data() as { micromarkExtensions?: unknown[] };
      (data.micromarkExtensions ??= []).push(syntax);
    }
    return (tree: unknown) => restoreBoundedTree(tree, bounded);
  };
}

/**
 * The reading view's blocks of `text`, or null where reading them meets an inner error: the reading view then reads
 * the note whole as text (`overBudgetInlineRanges`), and no reference stands outside it that a definition could
 * change; the rules of lines stand in, as behind where a block reading ended.
 */
function blocksOrNone(text: string): NoteBlocks | null {
  try {
    return noteBlocksOf(text, splitLines(text), READER_READING);
  } catch {
    return null;
  }
}

/**
 * The labels the definitions in the blocks `ranges` reads as text define, as the parser compares them: a footnote's,
 * and a link reference's with a destination on its line or the next. A definition begins a line behind its
 * container's markers, indented by at most three blanks.
 *
 * Which line begins one, the parser's reading of the note's blocks says (`readNoteBlocks`, the reading view's own,
 * which `atBlockEdges` read): a link reference's definition begins a paragraph's content or follows another in it; a
 * footnote's begins a block of its own and so interrupts a paragraph; neither stands in an HTML block or in code. The
 * rules of lines read from the text alone took a footnote behind a paragraph's line for none and a line in an HTML
 * block behind `</div>` for one: the reading view drew a task item's checkbox, and a footnote's call behind it, other
 * than the note read whole, and said nothing (review of L14, round ten). Behind where the block reading ended, the
 * rules of lines stand.
 */
function readerDefinitions(text: string, ranges: readonly BoundedRange[]): { links: string[]; footnotes: string[] } {
  const out = { links: [] as string[], footnotes: [] as string[] };
  const blocks = ranges.some((range) => range.block) ? blocksOrNone(text) : null;
  for (const range of ranges) {
    if (!range.block) continue;
    let previousBlank = true;
    let previousDefinition = false;
    // A line a paragraph or a table row cannot go on behind: an HTML block, a heading, a fence.
    let previousEnds = false;
    // Lines end as the parser ends them: CRLF, LF, and CR alone (a note of CR lines was one line here).
    const lineEndOf = (from: number) => {
      let end = from;
      while (end < range.to && text.charCodeAt(end) !== 0x0a && text.charCodeAt(end) !== 0x0d) end++;
      return end;
    };
    const nextLine = (end: number) => (text.charCodeAt(end) === 0x0d && text.charCodeAt(end + 1) === 0x0a ? end + 2 : end + 1);
    for (let line = range.from; line < range.to; ) {
      const lineEnd = lineEndOf(line);
      const end = lineEnd;
      const at = line + keptPrefix(text, line, lineEnd);
      let indent = 0;
      while (indent < at - line && (text.charCodeAt(at - 1 - indent) === 0x20 || text.charCodeAt(at - 1 - indent) === 0x09)) indent++;
      const blank = at >= lineEnd;
      let definition = false;
      const known = blocks !== null && at < blocks.readTo;
      const leaf = known ? leafAt(blocks, at) : null;
      // Of a line the block reading holds: a link reference's definition may begin where a paragraph's content begins,
      // or behind another definition in it; a footnote's where no leaf holds the line's start (one begins behind it).
      const mayBegin = (footnote: boolean) =>
        !known ? previousBlank || previousDefinition || previousEnds || line === range.from : footnote ? leaf === null : leaf !== null && leaf.kind === LEAF_PARAGRAPH && (leaf.from === at || previousDefinition);
      if (!blank && indent <= 3 && text.charCodeAt(at) === 0x5b) {
        let close = -1;
        for (let i = at + 1; i < lineEnd && i - at <= 1000; i++) {
          const code = text.charCodeAt(i);
          if (code === 0x5c) i++;
          else if (code === 0x5b) break;
          else if (code === 0x5d) {
            close = i;
            break;
          }
        }
        const label = close > at + 1 ? text.slice(at + 1, close) : "";
        if (label.trim() !== "" && text.charCodeAt(close + 1) === 0x3a && mayBegin(label.startsWith("^"))) {
          if (label.startsWith("^")) {
            out.footnotes.push(normalizedLabel(label.slice(1)));
            definition = true;
          } else {
            let rest = text.slice(close + 2, lineEnd).trim();
            if (rest === "" && end < range.to) {
              const following = nextLine(end);
              const next = lineEndOf(following);
              rest = text.slice(following + keptPrefix(text, following, next), next).trim();
            }
            if (rest !== "") {
              out.links.push(normalizedLabel(label));
              definition = true;
            }
          }
        }
      }
      previousBlank = blank;
      previousDefinition = definition;
      const first = text.charCodeAt(at);
      previousEnds = !blank && (first === 0x3c || ((first === 0x60 || first === 0x7e) && text.startsWith(text[at].repeat(3), at)) || (first === 0x23 && /^#{1,6}(?:[ \t]|$)/.test(text.slice(at, Math.min(lineEnd, at + 8)))));
      line = nextLine(end);
    }
  }
  return out;
}

/**
 * The characters a bounded text's stand-ins stood for, read from the place
 * `from` on in `original`: each stand-in of `value`, in order, is the next
 * character of a range that stood in (not a line end, not a marker a line
 * kept). The parser drops none of a stretch's characters, so the places line
 * up.
 */
function restoredFrom(value: string, from: number, bounded: BoundedMarkdown, cursor: { range: number }): string {
  const { ranges, original } = bounded;
  // Most values stand in the text as they are written: then they are the original's characters at their place, in one piece.
  if (bounded.text.startsWith(value, from)) return original.slice(from, from + value.length);
  const pieces: string[] = [];
  let copied = 0;
  let at = from;
  let range = cursor.range;
  while (range > 0 && ranges[range - 1].to > at) range--;
  while (range < ranges.length && ranges[range].to <= at) range++;
  // Where the markers of the line `at` stands in end: inside them nothing stood in.
  let lineKeptUntil = -1;
  for (let k = value.indexOf(STAND_IN); k >= 0; k = value.indexOf(STAND_IN, k + 1)) {
    for (;;) {
      if (range >= ranges.length) return pieces.join("") + value.slice(copied);
      const r = ranges[range];
      if (at >= r.to) {
        range++;
        continue;
      }
      if (at < r.from) at = r.from;
      const ch = original[at];
      if (keepsMarkers(r) && (at === r.from || original[at - 1] === "\n") && (at === 0 || original[at - 1] === "\n")) lineKeptUntil = at + keptPrefix(original, at, r.to);
      if (((ch === "\n" || ch === "\r") && !r.block) || at < lineKeptUntil) {
        at++;
        continue;
      }
      break;
    }
    // A run of stand-ins over characters that follow each other comes back as one slice.
    let end = at + 1;
    let next = k + 1;
    while (next < value.length && value[next] === STAND_IN && end < ranges[range].to && (ranges[range].block || (original[end] !== "\n" && original[end] !== "\r")) && end >= lineKeptUntil) {
      end++;
      next++;
    }
    pieces.push(value.slice(copied, k), original.slice(at, end));
    copied = next;
    at = end;
    k = next - 1;
  }
  cursor.range = range;
  return pieces.join("") + value.slice(copied);
}

interface PlacedPoint {
  offset?: number;
  line?: number;
  column?: number;
}

interface PlacedTreeNode {
  position?: { start?: PlacedPoint; end?: PlacedPoint };
  children?: PlacedTreeNode[];
  [key: string]: unknown;
}

/** Where each line of `text` begins: `\n`, `\r\n` and a lone `\r` end a line, as the parser counts them. */
function lineStartsOf(text: string): Int32Array {
  let count = 1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || (code === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) count++;
  }
  const starts = new Int32Array(count);
  let line = 1;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || (code === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) starts[line++] = i + 1;
  }
  return starts;
}

/** The line and column of `point` from its offset (`lineStartsOf`), counted from 1 as the parser counts them. */
function placeAgain(point: PlacedPoint | undefined, lineStarts: Int32Array): void {
  if (!point || typeof point.offset !== "number") return;
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid] <= point.offset) lo = mid;
    else hi = mid - 1;
  }
  point.line = lo + 1;
  point.column = point.offset - lineStarts[lo] + 1;
}

/**
 * Gives every string a parsed tree holds from inside the ranges of
 * `bounded` back its characters: a text, a code value. Each comes back from
 * its node's place in `bounded.original` (`restoredFrom`). Nodes outside
 * every range are left alone. Offsets are those of the text the ranges were
 * measured in.
 */
export function restoreBoundedTree(tree: unknown, bounded: BoundedMarkdown): void {
  if (bounded.ranges.length === 0) return;
  const cursor = { range: 0 };
  // A block read as text is one line in the parsed text: every point gets its line and column back from its place in the original.
  const lineStarts = bounded.ranges.some((range) => range.block) ? lineStartsOf(bounded.original) : null;
  const open: PlacedTreeNode[] = [tree as PlacedTreeNode];
  for (let node = open.pop(); node; node = open.pop()) {
    if (lineStarts) {
      placeAgain(node.position?.start, lineStarts);
      placeAgain(node.position?.end, lineStarts);
    }
    const from = node.position?.start?.offset;
    if (typeof from === "number") {
      for (const key of Object.keys(node)) {
        const value = node[key];
        if (typeof value === "string" && value.includes(STAND_IN)) node[key] = restoredFrom(value, from, bounded, cursor);
      }
    }
    const children = node.children ?? [];
    // Children in reverse, so that they come off the stack in text order and the cursor only moves on.
    for (let i = children.length - 1; i >= 0; i--) open.push(children[i]);
  }
}
