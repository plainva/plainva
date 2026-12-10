import type { BoundedRange } from "./inlineParseBudget.ts";
import { findInlineTags } from "./tagRule.js";

/**
 * Where a reading of a note may read what a definition elsewhere in the note
 * changes — the rule every reader of a note over its budget keeps before it
 * takes a place for a link (`Note_Budget_Readings.md`, "What a definition
 * reaches").
 *
 * A note over its budget is read in parts: the note's tree holds a block read
 * as text as stand-ins, each piece of such a block is parsed alone, each row
 * of a table over its budget alone under its header. A part parsed alone does
 * not see the definitions that stand outside it (`[label]: …`, `[^label]: …`),
 * and what the parser makes of brackets depends on them: `[foo][bar](x.md)` is
 * a reference and the text `(x.md)` where `bar` is defined, a link to `x.md`
 * where not. A reading that wrote or listed what it read there wrote into text
 * the note read whole has no link in (reviews of L14, 2026-11-19 and
 * 2026-11-26, three times over: each pattern of definitions found by hand was
 * closed, and the next review found another).
 *
 * So no reading is handed definitions, and none guesses which there are. It
 * asks of each place instead whether its reading could change under ANY set
 * of defined labels, and gives a place it cannot answer no for as not read:
 * no link of the index there, nothing written there, counted where a rename
 * leaves it, and named by the note's notice. The rule, at the text:
 *
 * 1. A reading is exact where the note holds no `]:` outside the text it
 *    parses: a definition ends its label with `]:`, so without one outside
 *    there is no definition it does not see. Every other reading is open.
 * 2. In an open reading each paragraph, heading and table cell is read from
 *    the left. Code spans, HTML, autolinks and wiki links are read as a whole
 *    by the tokenizer before any bracket, and so is a backslash with what it
 *    escapes: nothing in them counts. Every other `[` opens a bracket.
 * 3. A `]` that ends the text of an inline link the reading made — its opener
 *    the bracket open last, a `(` behind it, the text not beginning with `^` —
 *    is read alike under every definition (the destination is read as written)
 *    and closes that bracket. A `]` with no bracket open is text.
 * 4. Every other `]` asks the parser whether a label is defined. Where it
 *    closes the only bracket open, is not followed by `[`, and is not a `[^…]`
 *    followed by `(`, what it changes is the bracket itself: a reference or
 *    text, and with it what stands inside. That stretch is open, and the
 *    reading goes on behind it as under every other definition. So is it for
 *    `[text][label]` and `[text][]` with a label of plain characters behind
 *    which no `(` or `[` follows.
 * 5. Any other such `]` — behind another bracket still open, or one that may
 *    take the brackets behind it for its label — may change all that follows:
 *    the container is open from its first bracket still open to its end.
 * 6. In a container that asks the parser anything, a tag is read only where
 *    its reading is the same under every definition (`fixedTag`): in a text
 *    whose characters are the note's own (behind an escape or a character
 *    reference, as they stand for them), behind a blank, outside what is
 *    open, no `_` of its name able to open or close emphasis with another
 *    `_` of its container, and its name ending where the note's name ends.
 *    What the parser makes a reference of moves the edges of the text around
 *    it (`[a]#tag` is a tag beside a reference, none beside text), and
 *    emphasis pairs otherwise across it (`#_a` with a `_` behind it). Every
 *    tag the rule does not read is reported where it stands (`unfixed`).
 * 7. Where an open stretch begins a task item's first paragraph, it begins
 *    at the item's checkbox: the parser begins that paragraph at the
 *    checkbox where a reference stands right behind it, and behind the
 *    checkbox where text does (`taskHead`).
 *
 * The rule reads the parser's own tree, before any plugin works on it (a
 * callout's `[!note]` is a reference then, not the HTML the Obsidian plugin
 * makes of it afterwards): `parsedInText` asks it there.
 *
 * `definitionReach.test.ts` checks the rule itself: paragraphs full of
 * brackets, read whole under many sets of defined labels, every place the
 * rule calls fixed read alike in all of them.
 */

interface PlacedNode {
  type: string;
  value?: unknown;
  checked?: boolean | null;
  children?: PlacedNode[];
  position?: { start?: { offset?: number }; end?: { offset?: number } };
}

/** Where the parser reads a stretch of inline text on its own. */
const CONTAINERS = new Set(["paragraph", "heading", "tableCell"]);
/** What the tokenizer reads as a whole, from the left, before any bracket. */
const WHOLE = new Set(["inlineCode", "html", "wikiLink", "inlineMath"]);

/** The longest label the parser reads (`[label]`, CommonMark: 999 characters). */
const LABEL_MOST = 999;

/** What the reading of one note's places found: open stretches, and which containers give no tags. */
export interface DefinitionReach {
  /** In text order, apart: where a link, a wiki link or a rename is not taken. */
  open: BoundedRange[];
  /** The containers (by their stretch) that ask the parser for a label: only fixed tags from them (`fixedTag`). */
  untagged: BoundedRange[];
  /**
   * In text order: where a tag of such a container stands that is not fixed — not taken by the index, and so reported
   * as a part not read (`readNoteLinks`), never left out without a word (review of L14, round nine: `#to_do` and a tag
   * behind `\*` beside a `[^1]` were missing on the phone, nothing reported). Where its place is not known, the
   * stretch of its text.
   */
  unfixed: BoundedRange[];
}

/**
 * The marks of the texts asked last, the latest first. Two: a reading asks of
 * the note and of each row or piece it reads in turn, and one entry gave each
 * row's question the note's place, so that every row searched the whole note
 * again — 30 000 rows of a table with wiki links took 40 s where they took 4 s
 * (review of L14, round four).
 */
const lastMarks: Array<{ text: string; marks: number[] }> = [];

/** Every `]:` of `text`, by its place: where a definition may end its label. */
export function definitionMarks(text: string): number[] {
  for (let k = 0; k < lastMarks.length; k++) {
    if (lastMarks[k].text !== text) continue;
    const [hit] = lastMarks.splice(k, 1);
    lastMarks.unshift(hit);
    return hit.marks;
  }
  const marks: number[] = [];
  for (let at = text.indexOf("]:"); at >= 0; at = text.indexOf("]:", at + 2)) marks.push(at);
  lastMarks.unshift({ text, marks });
  if (lastMarks.length > 2) lastMarks.pop();
  return marks;
}

/** Whether `text` holds a `]:` before `from` or from `to` on: a definition the reading of `text[from, to)` does not see. */
export function definitionsOutside(text: string, from: number, to: number): boolean {
  const marks = definitionMarks(text);
  return marks.length > 0 && (marks[0] < from || marks[marks.length - 1] >= to);
}

/** Whether `text` holds a `]:` in one of `ranges` (in text order): a definition a reading without them does not see. */
export function definitionsWithin(text: string, ranges: readonly BoundedRange[]): boolean {
  const marks = definitionMarks(text);
  let k = 0;
  for (const range of ranges) {
    while (k < marks.length && marks[k] < range.from) k++;
    if (k < marks.length && marks[k] < range.to) return true;
  }
  return false;
}

/**
 * The places of `tree` (positions in `text`) a definition outside it may
 * change, by the rule above. `skip` holds stretches whose containers are not
 * the reading's own (blocks read as text stand in there): they are not read.
 */
export function definitionReach(text: string, tree: unknown, skip: readonly BoundedRange[] = []): DefinitionReach {
  const reach: DefinitionReach = { open: [], untagged: [], unfixed: [] };
  const asking: Array<{ node: PlacedNode; from: number; to: number }> = [];
  const visit = (node: PlacedNode, parent?: PlacedNode): void => {
    if (CONTAINERS.has(node.type)) {
      const from = node.position?.start?.offset;
      const to = node.position?.end?.offset;
      if (typeof from === "number" && typeof to === "number" && !skip.some((range) => range.from <= from && from < range.to)) {
        const before = reach.untagged.length;
        const opened = reach.open.length;
        readContainer(text, node, from, to, reach);
        if (reach.untagged.length > before) asking.push({ node, from, to });
        if (reach.open.length > opened) taskHead(text, node, parent, from, reach.open[opened]);
      }
      return;
    }
    for (const child of node.children ?? []) visit(child, node);
  };
  visit(tree as PlacedNode);
  reach.open.sort((a, b) => a.from - b.from);
  reach.untagged.sort((a, b) => a.from - b.from);
  // Every tag the index does not take from such a container is reported where it stands (`unfixed`): the index reads a
  // tag there only where it is fixed, and one it leaves must not be missing without a word.
  for (const { node, from, to } of asking) unfixedTagsOf(text, node, from, to, reach);
  reach.unfixed.sort((a, b) => a.from - b.from);
  return reach;
}

/**
 * The first paragraph of a task item begins at its checkbox where the parser reads something other than text right
 * behind the checkbox's blank, and behind that blank where it reads text there (`mdast-util-gfm-task-list-item`). A
 * bracket that stands there and asks for a label decides between the two: `- [ ] [^1] x` begins its paragraph at
 * `[ ]` where `^1` is defined, four characters later where not. The open stretch of that bracket so begins at the
 * checkbox: what an id on a line of its own behind the item names begins in it (review of L14, round nine, F-4: a
 * block listed four characters after where the note read whole has it, nothing reported).
 */
function taskHead(text: string, paragraph: PlacedNode, item: PlacedNode | undefined, from: number, open: BoundedRange): void {
  if (paragraph.type !== "paragraph" || item?.type !== "listItem" || typeof item.checked !== "boolean" || open.from !== from || from < 4) return;
  if (item.children?.find((child) => child.type === "paragraph") !== paragraph) return;
  if (/^\[[ xX]\][ \t]$/.test(text.slice(from - 4, from))) open.from = from - 4;
}

/** The tags of a container that asks for a label which `fixedTag` does not call fixed, onto `reach.unfixed` by their places. */
function unfixedTagsOf(text: string, container: PlacedNode, from: number, to: number, reach: DefinitionReach): void {
  const visit = (node: PlacedNode): void => {
    if (node.type === "text" && typeof node.value === "string") {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      for (const tag of findInlineTags(node.value)) {
        if (fixedTag(text, start, node.value, tag.from, tag.to, reach.open, { from, to })) continue;
        const place = typeof start === "number" ? tagPlace(text, start, node.value, tag.from, tag.to) : -1;
        if (place >= 0) reach.unfixed.push({ from: place, to: place + (tag.to - tag.from) });
        else reach.unfixed.push(typeof start === "number" && typeof end === "number" ? { from: start, to: end } : { from, to });
      }
      return;
    }
    for (const child of node.children ?? []) visit(child);
  };
  for (const child of container.children ?? []) visit(child);
}

function readContainer(text: string, container: PlacedNode, from: number, to: number, reach: DefinitionReach): void {
  const close = text.indexOf("]", from);
  if (close < 0 || close >= to) return;
  // What is read as a whole, and where the inline links the reading made begin and end.
  const whole: Array<[number, number]> = [];
  const links = new Map<number, number>();
  const collect = (node: PlacedNode): void => {
    const start = node.position?.start?.offset;
    const end = node.position?.end?.offset;
    if (typeof start === "number" && typeof end === "number") {
      if (WHOLE.has(node.type)) {
        whole.push([start, end]);
        return;
      }
      if (node.type === "link") {
        // An autolink (`<…>`, a bare address) is read as a whole; an inline link by its brackets.
        if (text.charCodeAt(start) !== 0x5b) {
          whole.push([start, end]);
          return;
        }
        if (text.charCodeAt(start + 1) !== 0x5e) links.set(start, end);
      }
    }
    for (const child of node.children ?? []) collect(child);
  };
  for (const child of container.children ?? []) collect(child);
  whole.sort((a, b) => a[0] - b[0]);
  // The brackets open: where each opens (its `[`), and where its stretch begins (an image's `!`).
  const open: Array<{ at: number; start: number }> = [];
  let asked = false;
  let next = 0;
  for (let i = from; i < to; i++) {
    while (next < whole.length && whole[next][1] <= i) next++;
    if (next < whole.length && whole[next][0] <= i) {
      i = whole[next][1] - 1;
      continue;
    }
    const code = text.charCodeAt(i);
    if (code === 0x5c) {
      i++;
      continue;
    }
    if (code === 0x5b) {
      open.push({ at: i, start: i > from && text.charCodeAt(i - 1) === 0x21 ? i - 1 : i });
      continue;
    }
    if (code !== 0x5d || open.length === 0) continue;
    const opener = open[open.length - 1];
    const after = text.charCodeAt(i + 1);
    const link = links.get(opener.at);
    if (link !== undefined && after === 0x28 && i < link) {
      // The end of an inline link's text: read alike under every definition; its destination is read as written.
      open.pop();
      i = link - 1;
      continue;
    }
    asked = true;
    const caret = text.charCodeAt(opener.at + 1) === 0x5e;
    let end = i + 1;
    let contained = open.length === 1 && !(caret && after === 0x28);
    if (contained && after === 0x5b) {
      // `[text][label]`: contained where the label is plain characters and nothing that reads on behind it follows.
      const label = plainLabelEnd(text, i + 2, to);
      const behind = label < 0 ? -1 : text.charCodeAt(label + 1);
      contained = label >= 0 && behind !== 0x28 && behind !== 0x5b;
      if (contained) end = label + 1;
    }
    if (!contained) {
      reach.open.push({ from: open[0].start, to });
      reach.untagged.push({ from, to });
      return;
    }
    reach.open.push({ from: opener.start, to: end });
    open.pop();
    i = end - 1;
  }
  if (asked) reach.untagged.push({ from, to });
}

/** Where a label of plain characters (or none, `[]`) that begins at `from` ends (its `]`), or -1: no bracket, backslash, backtick or `<` in it. */
function plainLabelEnd(text: string, from: number, to: number): number {
  for (let i = from; i < to && i - from <= LABEL_MOST; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x5d) return i;
    if (code === 0x5b || code === 0x5c || code === 0x60 || code === 0x3c) return -1;
  }
  return -1;
}

/** What a tag's name is made of (`tagRule.ts`): letters, digits, `_`, `/`, `-`. */
const TAG_NAME = /[\p{L}\p{N}_/-]/u;

/**
 * Whether the tag at `from`..`to` of a text node's `value`, the node starting at `start` in `text`, reads alike under
 * every set of definitions (rule 6): the node holds the note's own characters up to the tag's end, a blank stands in front of the
 * `#` in the note, nothing of the tag is open, no `_` of its name may open or close emphasis with another of its
 * container `within` (`underscoreMayEmphasize`), and its name ends where the note's name ends.
 */
export function fixedTag(text: string, start: number | undefined, value: string, from: number, to: number, open: readonly BoundedRange[], within?: BoundedRange): boolean {
  if (typeof start !== "number") return false;
  const place = tagPlace(text, start, value, from, to);
  if (place < 0) return false;
  const at = place;
  const end = place + (to - from);
  if (at === 0 || !/\s/.test(text[at - 1])) return false;
  if (open.some((range) => range.from < end && range.to > at)) return false;
  if (underscoreMayEmphasize(text, at + 1, end) && !(within && aloneInContainer(text, at, end, within))) return false;
  return !(end < text.length && TAG_NAME.test(text[end]));
}

/**
 * Whether the tag's `_` are the only ones of its container `within` (a paragraph, heading or cell): then none of them
 * pairs with another, whatever a definition makes of the brackets between, and the tag reads alike.
 */
function aloneInContainer(text: string, at: number, end: number, within: BoundedRange): boolean {
  const before = text.indexOf("_", within.from);
  if (before >= 0 && before < at) return false;
  const behind = text.indexOf("_", end);
  return behind < 0 || behind >= within.to;
}

/** Unicode whitespace and punctuation as CommonMark reads a delimiter run's neighbours (the start and end of the text count as whitespace). */
const isWhite = (char: string | undefined): boolean => char === undefined || /\s/u.test(char);
const isPunct = (char: string | undefined): boolean => char !== undefined && /[\p{P}\p{S}]/u.test(char);

/**
 * Whether a run of `_` in the tag's name, `text[from, to)`, may open or close emphasis (CommonMark's flanking rules for
 * `_`). A definition the reading does not see may make a bracket before it a link, and the runs pair otherwise: the
 * tag is then not fixed. A `_` within a word — `#to_do`, `#project_x` — never opens or closes, and the tag reads alike
 * (review of L14, round nine: every tag with a `_` was left out, half of them in a callout of the smallest form).
 */
function underscoreMayEmphasize(text: string, from: number, to: number): boolean {
  for (let i = from; i < to; i++) {
    if (text.charCodeAt(i) !== 0x5f) continue;
    let end = i;
    while (end < to && text.charCodeAt(end) === 0x5f) end++;
    // The run's neighbours are the note's: a run at the name's end is followed by what stands behind the tag.
    while (end < text.length && text.charCodeAt(end) === 0x5f) end++;
    const before = i > 0 ? text[i - 1] : undefined;
    const after = end < text.length ? text[end] : undefined;
    const left = !isWhite(after) && (!isPunct(after) || isWhite(before) || isPunct(before));
    const right = !isWhite(before) && (!isPunct(before) || isWhite(after) || isPunct(after));
    if ((left && (!right || isPunct(before))) || (right && (!left || isPunct(after)))) return true;
    i = end - 1;
  }
  return false;
}

/**
 * Where the tag at `from`..`to` of a text node's `value` stands in `text`, the node starting at `start`, or -1 where
 * that place is not known. On the node's first line its characters up to the tag's end are the note's own. On a
 * later line — the next line of a paragraph in a list item or a quote, whose markers and indent the node leaves out
 * — the node's line up to the tag's end is the note's line from where it ends the same (review of L14, round seven:
 * a tag on the second line of an item was never fixed, and a note with one definition anywhere lost every such tag).
 */
function tagPlace(text: string, start: number, value: string, from: number, to: number): number {
  // The node keeps the note's line ends as written — CRLF, CR or LF — and so are its lines counted and ended here.
  let lineFrom = 0;
  let line = 0;
  for (let i = 0; i < from; ) {
    const next = nextLineStart(value, i);
    if (next < 0 || next > from) break;
    line++;
    lineFrom = next;
    i = next;
  }
  if (line === 0) return sourceOf(text, start, endOfLine(text, start), value, 0, from, to);
  // The note's line the node's line stands on: as many line ends behind the node's start as the node has before it.
  let at = start;
  for (let k = 0; k < line; k++) {
    const next = nextLineStart(text, at);
    if (next < 0) return -1;
    at = next;
  }
  // The node's line up to the tag's end stands on the note's line behind its markers and indent — or with them, where
  // the node holds them as text (a block read as text, a lazy line in HTML). It need not reach the line's end: a link, a
  // code span or a wiki link may follow on the line in nodes of their own (review of L14, round eight: a callout's tag
  // in front of `[x](X.md)` was never fixed, and a note with one footnote anywhere lost most such tags). It can stand at
  // one place only: what the node holds of markers and blanks lines up with the note's, and its first other character
  // — the `#` at the latest — with the note's first behind them. A node's line that does not stand there is not looked
  // for further on the line, where its text may stand again in other words.
  if (to <= lineFrom) return -1;
  const lineEnd = endOfLine(text, at);
  for (let lineStart = at; lineStart < lineEnd; lineStart++) {
    const place = sourceOf(text, lineStart, lineEnd, value, lineFrom, from, to);
    if (place >= 0) return place;
    const code = text.charCodeAt(lineStart);
    if (code !== 0x20 && code !== 0x09 && code !== 0x3e) break;
  }
  return -1;
}

/** ASCII punctuation, which a backslash escapes (CommonMark). */
const ESCAPABLE = /[!-/:-@[-`{-~]/;
/** The character references a node's text may hold decoded beside numeric ones: the common named ones. */
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/**
 * Where `value[at]` stands in `text` when `value[from, to)` is read from `text` at `start` (before `end`), or -1: the
 * node's characters as the note writes them, a backslash before ASCII punctuation and a character reference (numeric,
 * or one of `NAMED`) read as what they stand for (review of L14, round nine: a tag behind `\*` or `\[` was never placed,
 * and in a paragraph that asks for a label it was missing without a word).
 */
function sourceOf(text: string, start: number, end: number, value: string, from: number, at: number, to: number): number {
  let j = start;
  let found = -1;
  for (let i = from; i < to; ) {
    if (i === at) found = j;
    if (j >= end) return -1;
    if (text[j] === value[i]) {
      i++;
      j++;
      continue;
    }
    if (text.charCodeAt(j) === 0x5c && j + 1 < end && ESCAPABLE.test(text[j + 1]) && text[j + 1] === value[i]) {
      i++;
      j += 2;
      continue;
    }
    if (text.charCodeAt(j) === 0x26) {
      const reference = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z]{2,6}));/.exec(text.slice(j, Math.min(end, j + 12)));
      const code = !reference ? -1 : reference[1] !== undefined ? Number(reference[1]) : reference[2] !== undefined ? parseInt(reference[2], 16) : -1;
      // CommonMark reads 0, a surrogate and anything past U+10FFFF as U+FFFD.
      const point = code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? 0xfffd : code;
      const decoded = !reference ? null : point >= 0 ? String.fromCodePoint(point) : (NAMED[reference[3]] ?? null);
      if (reference && decoded !== null && value.startsWith(decoded, i)) {
        i += decoded.length;
        j += reference[0].length;
        continue;
      }
    }
    return -1;
  }
  return at === to ? j : found;
}

function nextLineStart(text: string, at: number): number {
  for (let i = at; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a) return i + 1;
    if (code === 0x0d) return text.charCodeAt(i + 1) === 0x0a ? i + 2 : i + 1;
  }
  return -1;
}

function endOfLine(text: string, at: number): number {
  let i = at;
  while (i < text.length && text.charCodeAt(i) !== 0x0a && text.charCodeAt(i) !== 0x0d) i++;
  return i;
}

