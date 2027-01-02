import { definitionReachOf, forEachReadPiece, parseMarkdownTree } from "./markdown-parser.js";
import { blockStartOn, inBoundedRanges, noteBlocksWithLines, readAsTextParts, type ReadPiece } from "./inlineParseBudget.js";
import { stripAnchorMarkers } from "./workspace/commentAnchor.js";
import { readerWikiLink, readerWikiLinkLead, type ReaderEmbedKind } from "./readerWikiLink.js";
import { SOURCE_LINE_END } from "./sourceLines.js";
import { opensUnclosedProperties } from "./frontmatter-block.js";
import { ITEM_START, LEAF_ATX_HEADING, LEAF_FENCED_CODE, LEAF_INDENTED_CODE, LEAF_PROPERTIES, LEAF_SETEXT_HEADING, LINE_TOP_BEGINS, standaloneBlockId } from "./blockStage.js";

interface SourceNode {
  type: string;
  value?: string;
  depth?: number;
  embed?: boolean;
  children?: SourceNode[];
  position?: { start: { offset: number }; end: { offset: number } };
}

/**
 * Whether `text` holds a `]:` that may end the label of a definition, a reference's or a footnote's. A label ends at its
 * first `]` not behind a backslash and holds no other one (CommonMark, "link label"; GFM's footnote label: a `]` ends
 * it, a `[` refuses it): so the `]:` of a `]]:` whose first `]` stands behind no odd number of backslashes ends none —
 * `[[Note]]:`, a wiki link followed by a colon, defines nothing (`journal-verweigerung-enger`, F1 of the third review
 * of journal-eintrag-sehr-gross). Behind an odd number of backslashes the first `]` is a character of the label, and the
 * `]:` may end it.
 */
function mayEndADefinitionLabel(text: string): boolean {
  for (let at = text.indexOf("]:"); at >= 0; at = text.indexOf("]:", at + 1)) {
    if (at === 0 || text.charCodeAt(at - 1) !== 0x5d) return true;
    let slashes = 0;
    for (let i = at - 2; i >= 0 && text.charCodeAt(i) === 0x5c; i--) slashes++;
    if (slashes % 2 === 1) return true;
  }
  return false;
}

/**
 * Whether every `[` of a heading's `source` stands in a wiki link of its tree read alone (`heading`, its places
 * `lead` further on). A wiki link is read as the tokenizer reaches it, before anything opens a link label there
 * (`wikiLinkSyntax.ts`), and from its characters alone: `[[`, then anything but a line end up to the first `]]`. No
 * definition of the note changes that. A `[` outside one may open a label that a definition makes a link or a
 * footnote's call, and the heading reads otherwise in the note than alone; one inside one opens nothing. So a heading
 * whose every `[` stands in a wiki link reads in the note as alone, whatever the note defines (F1 of the third review
 * of journal-eintrag-sehr-gross). Exported for its test only.
 */
export function bracketsOnlyInWikiLinks(source: string, heading: SourceNode, lead: number): boolean {
  const links: Array<readonly [number, number]> = [];
  const collect = (node: SourceNode) => {
    if (node.type === "wikiLink" && node.position) links.push([node.position.start.offset - lead, node.position.end.offset - lead]);
    for (const child of node.children ?? []) collect(child);
  };
  collect(heading);
  // The `[`s come in the order they stand, so one pointer over the links, in the order theirs stand, finds each its
  // link: linear in the heading, where a search through every link for each `[` was quadratic in its links (T4 of the
  // first review of journal-verweigerung-enger: 10 000 wiki links in one heading took 962 ms against 560 ms).
  links.sort((a, b) => a[0] - b[0]);
  let link = 0;
  for (let at = source.indexOf("["); at >= 0; at = source.indexOf("[", at + 1)) {
    while (link < links.length && links[link][1] <= at) link++;
    if (link === links.length || at < links[link][0]) return false;
  }
  return true;
}

const BYTE_ORDER_MARK = 0xfeff;

/**
 * The tree of `text`, every position an offset into `text` — also where the
 * text starts with a byte order mark, which the parser skips and counts from
 * behind. Everything here lays those offsets on the text again; that they
 * fit is the parse's own business now (`parseMarkdownTree`, which tells what
 * a note with a mark looked like while they did not).
 */
const treeFor = (text: string): SourceNode => parseMarkdownTree(text);
const textOf = (node: SourceNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

export interface NoteSourceRange { from: number; to: number; line: number }
export interface NoteHeading extends NoteSourceRange { level: number; text: string; slug: string }
export interface NoteBlock extends NoteSourceRange { id: string; markerFrom: number; markerTo: number }

export function noteSlug(text: string): string {
  return text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
}

export function noteSlugger(): (text: string) => string {
  const used = new Set<string>();
  return (text) => {
    const base = noteSlug(text);
    let slug = base;
    for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return slug;
  };
}

/** Maps a parsed node back to its range in the unmodified note. */
function sourceRanger(raw: string, clean: ReturnType<typeof stripAnchorMarkers>): (node: SourceNode) => NoteSourceRange {
  // A line begins behind a line end as an editor reads one (`sourceLines.ts`),
  // a carriage return of its own included, as the parser reads it. Counted at
  // `\n` alone, every line of a note from a classic Mac was line 1 — the
  // journal found no entry in it, the outline jumped to its top (3.96).
  const lines = [0];
  const ends = new RegExp(SOURCE_LINE_END.source, "g");
  for (let match = ends.exec(raw); match; match = ends.exec(raw)) lines.push(match.index + match[0].length);
  return (node) => {
    const from = clean.toRaw(node.position!.start.offset);
    let lo = 0, hi = lines.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (lines[mid] <= from) lo = mid + 1; else hi = mid; }
    return { from, to: clean.toRaw(node.position!.end.offset, "before"), line: lo };
  };
}

export interface NoteOutlineNode extends NoteSourceRange {
  /** The Markdown block type: `heading`, `list`, `paragraph`, `code`, `yaml`, … */
  type: string;
  /** Level and text of a heading. */
  level?: number;
  text?: string;
  /**
   * Of a heading or a list read from the block stage (`readNoteOutline`): not known as the note reads it. A heading whose
   * leaf, read alone, is not one heading over all its lines (a setext heading whose first line, lazy in the note, alone
   * opens a list), or that holds a `[` in a note that may hold a definition (a reference or a footnote's call may read
   * otherwise there); its `text` is then its lines as written, without the blanks at their ends, or as it reads alone.
   * A list where a line of an item holds container syntax the stage's outline does not know for certain (a footnote's
   * empty definition with an escape in its label): where its items end is not known.
   */
  uncertain?: true;
  /** The items of a list, each with its own range. */
  items?: NoteSourceRange[];
}

/**
 * The TOP-LEVEL blocks of a note, in order. A heading inside a list item or a
 * quote is not in here, and neither is a line inside a code fence that merely
 * looks like one — which is what a caller needs who wants to know where a
 * section really ends. Ranges are UTF-16 offsets in the unmodified note, `line`
 * is 1-based, as in `analyzeNoteSource`.
 */
export function analyzeNoteOutline(raw: string): NoteOutlineNode[] {
  const clean = stripAnchorMarkers(raw);
  const range = sourceRanger(raw, clean);
  const outline: NoteOutlineNode[] = [];
  for (const node of treeFor(clean.text).children ?? []) {
    if (!node.position) continue;
    const entry: NoteOutlineNode = { ...range(node), type: node.type };
    if (node.type === "heading") { entry.level = node.depth!; entry.text = textOf(node); }
    if (node.type === "list") entry.items = (node.children ?? []).filter((item) => item.position).map(range);
    outline.push(entry);
  }
  return outline;
}

/** The top-level blocks of a note however large it is (`readNoteOutline`), and what of them is not known. */
export interface NoteOutline {
  nodes: NoteOutlineNode[];
  /**
   * Where the blocks of the note are not known from on (an offset in the unmodified note): the block stage could not
   * read on there (`NoteBlocks.readTo`: a single line of tens of megabytes, a paragraph no window proves the
   * definitions of). Absent where the whole note was read.
   */
  unreadFrom?: number;
}

/**
 * The top-level blocks of a note as `analyzeNoteOutline` gives them, whatever its size. Within its budget, that is the
 * note's tree. Where the budget reads blocks of the note as text, the tree holds such a block as one paragraph — a list
 * read as text had no items, a heading read as text was no heading, and the journal found neither its section nor its
 * entries (finding journal-eintrag-sehr-gross, 2026-12-15) — so the blocks come from the parser's block stage instead
 * (`blockNoteOutline`): read in windows within its bound, without a tree and without an inline parse but for the text
 * of each heading. Both shells read through here.
 */
export function readNoteOutline(raw: string): NoteOutline {
  const clean = stripAnchorMarkers(raw);
  const parts = readAsTextParts(clean.text);
  // Where the block stage could not read on (`NoteBlocks.readTo`), the budget reads the rest as text, and not always as
  // a block read as text: the tree then holds the rest as paragraphs, its headings none, and nothing says it was not
  // read — the journal took its section for one that ran to the note's end and wrote an entry there, behind another
  // heading (H1 of the first review of `blockstufe-definition-ueber-schnitt`). So the outline comes from the block
  // stage wherever it stopped short, and says where (`unreadFrom`). `readTo < length` and not `< length - 1`: the
  // two differ only where the stage gives up at a last line of one character with nothing open across it, its work
  // running out exactly there — not constructed (second review, R4), and `< length` is the one that holds then too.
  if (!parts.ranges.some((range) => range.block) && !(parts.unread.length > 0 && noteBlocksWithLines(clean.text).blocks.readTo < clean.text.length)) return { nodes: analyzeNoteOutline(raw) };
  return blockNoteOutline(raw, clean);
}

/** The column `at` stands at in the line that begins at `lineStart`, a tab advancing to the next multiple of four. */
function columnOf(text: string, lineStart: number, at: number): number {
  let column = 0;
  for (let i = lineStart; i < at; i++) column = text.charCodeAt(i) === 0x09 ? column + 4 - (column % 4) : column + 1;
  return column;
}

const isBlankChar = (code: number): boolean => code === 0x20 || code === 0x09;

/**
 * Where the content of a list item begins, as a column (CommonMark's rule): behind its marker and the blanks after it,
 * but one column behind the marker where the blanks are five columns or more, or where nothing follows on the line.
 * A line that begins at a smaller column begins no content of the item: it is an item of the list itself.
 */
function itemContentColumn(text: string, lineStart: number, prefixFrom: number, lineEnd: number): number {
  let at = prefixFrom;
  while (at < lineEnd && isBlankChar(text.charCodeAt(at))) at++;
  const code = text.charCodeAt(at);
  if (code === 0x2d || code === 0x2a || code === 0x2b) at++;
  else {
    while (at < lineEnd && text.charCodeAt(at) >= 0x30 && text.charCodeAt(at) <= 0x39) at++;
    at++;
  }
  const marker = columnOf(text, lineStart, at);
  let content = at;
  while (content < lineEnd && isBlankChar(text.charCodeAt(content))) content++;
  if (content >= lineEnd) return marker + 1;
  const gap = columnOf(text, lineStart, content) - marker;
  return gap >= 5 ? marker + 1 : marker + gap;
}

/**
 * An ATX heading whose text holds nothing the inline parse changes — no escape, entity, emphasis, code, link, tag,
 * HTML, formula or closing `#` —: its level and its text as the parse reads them, its blanks at both ends off.
 */
const PLAIN_ATX_HEADING = /^(#{1,6})(?:[ \t]([\p{L}\p{N} \t.,;:'"()?+\-/]*))?$/u;

/** A text without the blanks and tabs at both its ends (`trim` would take other white space too, a byte order mark among it). */
function trimBlanks(text: string): string {
  let from = 0;
  let to = text.length;
  while (from < to && isBlankChar(text.charCodeAt(from))) from++;
  while (to > from && isBlankChar(text.charCodeAt(to - 1))) to--;
  return text.slice(from, to);
}

/** Whether a fenced code block, as written from its opening fence on, ends in a fence that closes it. */
function closesFence(source: string): boolean {
  const lines = source.split(/\r\n|\r|\n/);
  const open = /^[ \t>]*(`{3,}|~{3,})/.exec(lines[0]);
  if (!open || lines.length < 2) return false;
  const last = lines[lines.length - 1].replace(/^[ \t>]*/, "");
  return new RegExp(`^${open[1][0] === "`" ? "`" : "~"}{${open[1].length},}[ \\t]*$`).test(last);
}

/**
 * A line of nothing but containers, the last of them a footnote's definition with nothing in it (`> [^1]:`), in the one
 * form whose label micromark certainly takes as a footnote's: no blank, no white space of any kind, no `\`, `[` or
 * `]` in it, and far below the longest label (999). A line in another form that may be such a definition is not known
 * (`blockNoteOutline`).
 */
const EMPTY_FOOTNOTE_LINE = /^[ \t>]*(?:\[\^[^\][\s\\]{1,500}\]:[ \t>]*)+$/;

/** A line of a heading's text that the inline parse leaves as written (`PLAIN_ATX_HEADING`), its blanks aside. */
const PLAIN_LINE = /^(?:[\p{L}\p{N}.,;:'"()?+\-/]+(?:[ \t]+[\p{L}\p{N}.,;:'"()?+\-/]+)*)?$/u;

/**
 * The text of a setext heading of plain lines, as the note reads it: each line without its blanks, joined by a line
 * break — none behind a line that ends in two blanks or more (a hard break, which the outline's text leaves out).
 * `null` where a line is not plain.
 */
function plainSetextText(source: string): string | null {
  const lines = source.split(/\r\n|\r|\n/).slice(0, -1);
  let text = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let from = 0;
    while (from < line.length && isBlankChar(line.charCodeAt(from))) from++;
    let to = line.length;
    while (to > from && isBlankChar(line.charCodeAt(to - 1))) to--;
    const own = line.slice(from, to);
    const trailing = line.slice(to);
    // Blanks at the end are spaces or tabs, not both: a mix is left to the parse.
    if (!PLAIN_LINE.test(own) || (trailing.includes(" ") && trailing.includes("\t"))) return null;
    text += own + (i === lines.length - 1 ? "" : trailing.length >= 2 && trailing[0] === " " ? "" : "\n");
  }
  return text;
}

/** Where a text ends without the white space at its end. */
function endOfText(text: string): number {
  let end = text.length;
  while (end > 0 && /\s/.test(text[end - 1])) end--;
  return end;
}

/**
 * The outline of the note from the parser's block stage (`noteBlocksWithLines`): a block begins at the top level on a
 * line the stage marks so (`LINE_TOP_BEGINS`); its first leaf or item marker says what it is; a list's items are its
 * markers that begin a line at a column smaller than the content of the item before (`itemContentColumn`); a block
 * reaches to the end of the last leaf or marker in front of the next. A heading's level and text come from a parse of
 * the heading alone. What it does not know for certain it marks `uncertain` (`NoteOutlineNode`), and the reader
 * refuses where that may matter; `block-outline.test.ts` holds the whole to the tree's outline over generated notes.
 */
export function blockNoteOutline(raw: string, clean: ReturnType<typeof stripAnchorMarkers> = stripAnchorMarkers(raw)): NoteOutline {
  const text = clean.text;
  const range = sourceRanger(raw, clean);
  const placed = (from: number, to: number) => range({ type: "", position: { start: { offset: from }, end: { offset: to } } });
  const { blocks, lineStarts } = noteBlocksWithLines(text);
  const { leaves, count, lineFacts, readTo } = blocks;
  const kindOf = (k: number) => leaves[3 * k];
  const fromOf = (k: number) => leaves[3 * k + 1];
  const toOf = (k: number) => leaves[3 * k + 2];
  // The end of a line's text, before its line break.
  const textEnd = (line: number): number => {
    let end = line + 1 < lineStarts.length ? lineStarts[line + 1] : text.length;
    while (end > lineStarts[line] && (text.charCodeAt(end - 1) === 0x0a || text.charCodeAt(end - 1) === 0x0d)) end--;
    return end;
  };
  const lineOf = (at: number): number => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const onlyBlanksBefore = (at: number, lineStart: number): boolean => {
    for (let i = lineStart; i < at; i++) if (!isBlankChar(text.charCodeAt(i))) return false;
    return true;
  };
  // A quote or a footnote's definition in an item goes on over lines of nothing but its markers (`  >`) or its label
  // (`  [^1]:`, a definition with nothing in it), which hold no leaf: the item ends with the last of them in front of
  // `boundary` (the next item or block). Every line there holds no leaf, so what is not blank on it is a container's
  // syntax; a line in another form than these two is not known — a footnote's label with an escape or white space
  // other than a blank (review of journal-eintrag-sehr-gross, round two, G4) — and the list is `uncertain`.
  let listUncertain = false;
  const overQuoteMarkers = (to: number, boundary: number): number => {
    let end = to;
    // The lines in front of `boundary` — the line of the next item's marker, blanks in front of it, is that item's.
    for (let line = lineOf(Math.max(0, to - 1)) + 1; line < lineStarts.length && lineStarts[line] < boundary && !(boundary <= textEnd(line) && onlyBlanksBefore(boundary, lineStarts[line])); line++) {
      const own = text.slice(lineStarts[line], textEnd(line));
      if (/^[ \t>]*$/.test(own)) {
        if (own.includes(">")) end = textEnd(line);
      } else if (EMPTY_FOOTNOTE_LINE.test(own)) end = textEnd(line);
      else {
        listUncertain = true;
        break;
      }
    }
    return end;
  };
  // The column an item's content takes; an item that begins empty and is followed by a blank line holds nothing more
  // (CommonMark: an item begins with at most one blank line), so that every item marker that begins a line after it
  // begins the next item.
  const itemColumn = (line: number, k: number): number => {
    const content = itemContentColumn(text, lineStarts[line], fromOf(k), textEnd(line));
    const empty = /^[ \t]*$/.test(text.slice(toOf(k), textEnd(line)));
    const blankNext = line + 1 >= lineStarts.length || /^[ \t]*$/.test(text.slice(lineStarts[line + 1], textEnd(line + 1)));
    return empty && blankNext ? Number.MAX_SAFE_INTEGER : content;
  };
  // Whether the note may hold a definition — a reference's or a footnote's —: each has `]:` behind its label. Where it
  // may, a heading with a `[` may read otherwise in the note than alone (`[Journal][j]` with `[j]: …` reads `Journal`,
  // `[^1]` with `[^1]: …` is a footnote's call), and its text is not known (`uncertain`). Which definition the note
  // holds, the outline does not work out by hand: three rounds of review found labels it matched otherwise than the
  // parser (escapes, case folding, labels over lines of a quote; journal-eintrag-sehr-gross, H1 and G1 to G3).
  const mayDefine = mayEndADefinitionLabel(text);
  // A heading read alone, as the note reads it: behind a `---` of its own where the note begins with one that nothing
  // closes, so that it reads no containers either (as `forEachReadPiece` reads a piece).
  const lead = opensUnclosedProperties(text) ? "---\n\n" : "";
  // Only where the leaf, read alone, is one heading over all its lines — definitions in front of it aside —: a first
  // line that alone opens another block (a lazy `- a` of the note) reads otherwise alone (undefined).
  // A heading whose first line begins with U+FEFF, behind a blank line: at the start of the text the parser takes the
  // character for a byte order mark and leaves it out, where the note, in which it stands within, reads it as the
  // heading's (F6 of the review of `blockstufe-fenster-609601`: `\uFEFFJournal` over `===` read `Journal` over the
  // budget). The block stage begins no reading on such a line (`cleanAt`); this is the one place a line of the note is
  // read as a text of its own from its start.
  // `shift`: how far the tree's places stand from the heading's own, what the parse was given in front of it.
  const headingAlone = (source: string, end = endOfText(source)): { heading: SourceNode; shift: number; before?: { from: number; to: number } } | undefined => {
    const front = lead === "" && source.charCodeAt(0) === 0xfeff ? "\n" : lead;
    const own = (parseMarkdownTree(front + source).children as SourceNode[] | undefined ?? []).filter((node) => (node.position?.start.offset ?? 0) >= front.length);
    const at = own.findIndex((node) => node.type === "heading");
    if (at < 0 || own.some((node, i) => i !== at && node.type !== "definition")) return undefined;
    if ((own[at].position?.end.offset ?? 0) - front.length < end) return undefined;
    if (at === 0) return { heading: own[at], shift: front.length };
    return { heading: own[at], shift: front.length, before: { from: own[0].position!.start.offset! - front.length, to: own[at - 1].position!.end.offset! - front.length } };
  };
  const nodes: NoteOutlineNode[] = [];
  const tops: number[] = [];
  // A block of the top level begins where the stage says so (`LINE_TOP_BEGINS`), and where indented code begins at the
  // very start of its line: the stage leaves such a line out of its starts behind a container, as a rule of its own
  // (`mayBeginIndentedCode`), but no container is open where a leaf begins in front of every prefix one would take.
  let code = 0;
  for (let line = 0; line < lineStarts.length && lineStarts[line] < readTo; line++) {
    while (code < count && (kindOf(code) !== LEAF_INDENTED_CODE || fromOf(code) < lineStarts[line])) code++;
    if (lineFacts[line] & LINE_TOP_BEGINS || (code < count && fromOf(code) === lineStarts[line])) tops.push(line);
  }
  let k = 0;
  for (let j = 0; j < tops.length; j++) {
    const line = tops[j];
    const start = lineStarts[line];
    const end = j + 1 < tops.length ? lineStarts[tops[j + 1]] : readTo;
    while (k < count && fromOf(k) < start) k++;
    const first = k;
    while (k < count && fromOf(k) < end) k++;
    const last = k;
    let to = textEnd(line);
    for (let t = first; t < last; t++) to = Math.max(to, toOf(t));
    // What the block is, its first leaf or item marker says — where that begins the line: behind a quote's marker or
    // a footnote's label it is the quote's or the footnote's.
    const opening = first < last && onlyBlanksBefore(fromOf(first), start) ? kindOf(first) : 0;
    if (opening === LEAF_ATX_HEADING || opening === LEAF_SETEXT_HEADING) {
      const source = text.slice(fromOf(first), toOf(first));
      // An ATX heading of letters, digits, blanks and plain punctuation reads as written: no parse for it.
      const plain = opening === LEAF_ATX_HEADING ? PLAIN_ATX_HEADING.exec(source) : null;
      if (plain) {
        nodes.push({ ...placed(fromOf(first), to), type: "heading", level: plain[1].length, text: trimBlanks(plain[2] ?? "") });
        continue;
      }
      const level = opening === LEAF_ATX_HEADING ? /^#+/.exec(source)?.[0].length ?? 1 : /\n[ \t]*=+[ \t]*$/.test(source) ? 1 : 2;
      const contentLines = (opening === LEAF_SETEXT_HEADING ? source.split(/\r\n|\r|\n/).slice(0, -1) : [source]).map(trimBlanks);
      const alone = headingAlone(source);
      // What the parser reads in front of the heading in the same leaf — a reference definition — is a block of its own.
      // The tree places such a heading, as the definition, at the start of their leaf.
      if (alone?.before) nodes.push({ ...placed(fromOf(first) + alone.before.from, fromOf(first) + alone.before.to), type: "block" });
      const entry: NoteOutlineNode = { ...placed(fromOf(first), to), type: "heading", level: alone?.heading.depth ?? level, text: alone ? textOf(alone.heading) : contentLines.join("\n") };
      if (!alone) {
        // Lines of plain text read as written whatever the parse makes of their blocks alone; others are not known.
        const plain = opening === LEAF_SETEXT_HEADING ? plainSetextText(source) : null;
        if (plain === null) entry.uncertain = true;
        else entry.text = plain;
      }
      if (mayDefine && source.includes("[") && !(alone && bracketsOnlyInWikiLinks(source, alone.heading, alone.shift))) entry.uncertain = true;
      nodes.push(entry);
      continue;
    }
    if (opening === ITEM_START && onlyBlanksBefore(fromOf(first), start)) {
      const items: NoteSourceRange[] = [];
      let itemFrom = fromOf(first);
      let itemTo = toOf(first);
      let content = itemColumn(line, first);
      let endsInFence = false;
      let openFence = false;
      for (let t = first + 1; t < last; t++) {
        if (kindOf(t) === ITEM_START) {
          const own = lineOf(fromOf(t));
          const ownStart = lineStarts[own];
          if (onlyBlanksBefore(fromOf(t), ownStart) && columnOf(text, ownStart, fromOf(t)) < content) {
            // An item that ends in a fence nothing closes, on the line in front of the next item, ends in the tree
            // behind the marker of the next item: the parser closes the fence there.
            const fenceRunsOn = openFence && endsInFence && lineOf(Math.max(itemFrom, itemTo - 1)) + 1 === own;
            items.push(placed(itemFrom, fenceRunsOn ? toOf(t) : overQuoteMarkers(itemTo, fromOf(t))));
            itemFrom = fromOf(t);
            itemTo = toOf(t);
            endsInFence = false;
            openFence = false;
            content = itemColumn(own, t);
            continue;
          }
        }
        if (toOf(t) >= itemTo) endsInFence = kindOf(t) === LEAF_FENCED_CODE;
        if (kindOf(t) === LEAF_FENCED_CODE && toOf(t) >= itemTo) openFence = !closesFence(text.slice(fromOf(t), toOf(t)));
        itemTo = Math.max(itemTo, toOf(t));
      }
      items.push(placed(itemFrom, overQuoteMarkers(itemTo, end)));
      nodes.push({ ...placed(fromOf(first), to), type: "list", items, ...(listUncertain ? { uncertain: true as const } : {}) });
      listUncertain = false;
      continue;
    }
    nodes.push({ ...placed(start, to), type: opening === LEAF_PROPERTIES ? "yaml" : "block" });
  }
  return readTo < text.length ? { nodes, unreadFrom: clean.toRaw(readTo) } : { nodes };
}

/**
 * A block id where it names its block: ` ^id` at the end of a paragraph,
 * behind a blank or on a line of its own. The id is the first group; the
 * match begins at the blank in front of the `^`.
 */
export const BLOCK_ID_MARKER = /(?:^|\s)\^([A-Za-z0-9][A-Za-z0-9-]*)[ \t]*$/;

/** All ranges are UTF-16 offsets in the unmodified note, as in CodeMirror. */
export function analyzeNoteSource(raw: string): { headings: NoteHeading[]; blocks: NoteBlock[] } {
  const clean = stripAnchorMarkers(raw);
  const root = treeFor(clean.text);
  const headings: Array<Omit<NoteHeading, "slug">> = [];
  const blocks: NoteBlock[] = [];
  const range = sourceRanger(raw, clean);
  // A block the note's budget reads as text is one paragraph of its characters in the tree: its headings and block
  // ids come from its pieces, read by the parser alone (`forEachReadPiece`).
  const parts = readAsTextParts(clean.text);
  const asText = parts.ranges.filter((part) => part.block);
  // A heading in a piece is listed as the piece reads it. Over a place a definition outside the piece may change
  // (`[^c]`, a footnote's call in the note, text alone in the piece) that is its text as written, and the place is
  // reported unread (`definitionReach.ts`). Until round eight such a heading was left out, and the outline, a jump to
  // it and an embed of its section lost it without a word (review of L14, round eight).
  // A piece that begins within a block of the note (a list, a quote, a table cut at its items or lines) holds part of
  // it: an id on its own line behind that part names the whole block, from where the note's block begins
  // (`ReadPiece.continues`), as the note read whole names it (review of L14, round nine, F-1).
  let within: ReadPiece | null = null;
  const lineOf = (at: number) => {
    let line = 1;
    for (let i = 0; i < at; i++) {
      const code = raw.charCodeAt(i);
      if (code === 0x0a || (code === 0x0d && raw.charCodeAt(i + 1) !== 0x0a)) line++;
    }
    return line;
  };
  const walk = (parent: SourceNode, ancestors: SourceNode[]) => {
    for (const [index, node] of (parent.children ?? []).entries()) {
      if (!node.position || node.type === "code" || node.type === "yaml" || node.type === "html") continue;
      if (parent === root && inBoundedRanges(asText, node.position.start.offset)) continue;
      if (node.type === "heading") headings.push({ ...range(node), level: node.depth!, text: textOf(node) });
      if (node.type === "paragraph" && node.children?.[node.children.length - 1]?.type === "text") {
        const source = clean.text.slice(node.position.start.offset, node.position.end.offset);
        const marker = BLOCK_ID_MARKER.exec(source);
        if (marker) {
          const own = source.trim() !== `^${marker[1]}`;
          const listItem = [...ancestors, parent].reverse().find((p) => p.type === "listItem");
          const addressed = own ? listItem ?? node : parent.children?.[index - 1];
          if (addressed?.position && addressed.type !== "yaml") {
            const start = node.position.start.offset + marker.index;
            let place = range(addressed);
            if (!own && within?.continues !== undefined && addressed.position.start.offset === blockStartOn(clean.text, within.from)) {
              const from = clean.toRaw(within.continues);
              place = { ...place, from, line: lineOf(from) };
            }
            blocks.push({ ...place, id: marker[1], markerFrom: clean.toRaw(start), markerTo: clean.toRaw(node.position.end.offset, "before") });
          }
        }
      }
      walk(node, [...ancestors, parent]);
    }
  };
  walk(root, []);
  forEachReadPiece(clean.text, parts, { places: true }, (tree, piece) => {
    within = piece;
    walk(tree as unknown as SourceNode, []);
    within = null;
  });
  if (parts.pieces.length > 0) {
    headings.sort((a, b) => a.from - b.from);
    blocks.sort((a, b) => a.from - b.from);
  }
  // Slugs in the order of the text: a repeated heading's slug counts the ones before it.
  const slug = noteSlugger();
  return { headings: headings.map((heading) => ({ ...heading, slug: slug(heading.text) })), blocks };
}

export type NoteFragment =
  | { status: "found"; kind: "note" | "heading" | "block"; text: string; range: NoteSourceRange; slug: string | null }
  | { status: "missing" | "ambiguous" };

/** An embed never falls back to the entire note when its fragment is absent. */
export function selectNoteFragment(raw: string, anchor?: string | null, allowFirstHeading = false): NoteFragment {
  if (!anchor?.trim()) return { status: "found", kind: "note", text: raw, range: { from: 0, to: raw.length, line: 1 }, slug: null };
  let wanted = anchor.trim().replace(/^#/, "");
  try { wanted = decodeURIComponent(wanted); } catch { /* A literal percent sign. */ }
  const { headings, blocks } = analyzeNoteSource(raw);
  if (wanted.startsWith("^")) {
    const hits = blocks.filter((b) => b.id.toLowerCase() === wanted.slice(1).toLowerCase());
    if (hits.length !== 1) return { status: hits.length ? "ambiguous" : "missing" };
    const block = hits[0];
    return { status: "found", kind: "block", text: raw.slice(block.from, block.to), range: block, slug: null };
  }
  const chain = wanted.split("#").filter(Boolean).map((s) => s.trim().toLowerCase());
  wanted = chain[chain.length - 1] ?? "";
  let hits = headings.filter((h) => h.text.toLowerCase() === wanted);
  if (hits.length === 0) hits = headings.filter((h) => h.slug === noteSlug(wanted));
  if (chain.length > 1) hits = hits.filter((hit) => {
    const parents: NoteHeading[] = [];
    for (const h of headings) {
      while (parents.length && parents[parents.length - 1].level >= h.level) parents.pop();
      parents.push(h);
      if (h === hit) break;
    }
    return chain.every((part, i) => {
      const parent = parents[parents.length - chain.length + i];
      return parent && (parent.text.toLowerCase() === part || parent.slug === noteSlug(part));
    });
  });
  if (!hits.length) return { status: "missing" };
  if (hits.length > 1 && !allowFirstHeading) return { status: "ambiguous" };
  const heading = hits[0];
  const next = headings.find((h) => h.from > heading.from && h.level <= heading.level);
  const range = { from: heading.from, to: next?.from ?? raw.length, line: heading.line };
  return { status: "found", kind: "heading", text: raw.slice(range.from, range.to), range, slug: heading.slug };
}

interface ReaderEdit {
  from: number;
  to: number;
  text: string;
  embed?: string;
  /** Stretches of the source that stand in `text` as they are written (`start`/`end` within it): a place in them maps exactly. */
  visible?: Array<{ from: number; to: number; start: number; end: number }>;
}
interface ReaderSpan { from: number; to: number; start: number; end: number; exact: boolean }
export interface ReaderSource {
  text: string;
  embeds: { from: number; to: number; target: string }[];
  /** The wiki links and embeds as they stand in `text` (`[start, end)`, in order). */
  wikiLinks: ReadonlyArray<readonly [number, number]>;
  toRendered(offset: number, edge?: "start" | "end"): number;
  toOriginal(offset: number, edge?: "start" | "end"): number;
}

/** `@2026-09-24`, not glued to a word or an escape — tried where an `@` stands. */
const RELATIVE_DATE_AT = /(?<![\w\\])@(\d{4}-\d{2}-\d{2})\b/y;

/** The `@dates` of one text node, left to right. A wiki link is no text node, so a date in a link's name is none. */
function* relativeDates(source: string): Generator<{ index: number; raw: string; date: string }> {
  for (let at = source.indexOf("@"); at >= 0; at = source.indexOf("@", at + 1)) {
    RELATIVE_DATE_AT.lastIndex = at;
    const date = RELATIVE_DATE_AT.exec(source);
    if (date) yield { index: at, raw: date[0], date: date[1] };
  }
}

/**
 * One source map for frontmatter, markers, CRLF, wiki syntax and relative dates.
 * Only prose is transformed — its text nodes and its wiki links; code, HTML
 * and link destinations stay literal. The original bytes are never rewritten
 * in the vault.
 */
export type { ReaderEmbedKind } from "./readerWikiLink.js";

export function prepareReaderSource(raw: string, options: { formatDate?: (iso: string) => string; embedKind?: (target: string) => ReaderEmbedKind; tables?: boolean } = {}): ReaderSource {
  const clean = stripAnchorMarkers(raw);
  const edits: ReaderEdit[] = [];
  const paragraphs: SourceNode[] = [];
  const links: Array<[number, number]> = [];
  const linkEdits = new Set<ReaderEdit>();
  const literals: Array<[number, number]> = [];
  const walk = (node: SourceNode, inLink = false) => {
    if (node.position && node.type === "yaml") edits.push({ from: node.position.start.offset, to: node.position.end.offset, text: "" });
    // A setext heading is a paragraph with a line under it: its lines read as a paragraph's.
    if (node.type === "paragraph" || (node.type === "heading" && node.position && clean.text.slice(node.position.start.offset, node.position.end.offset).includes("\n"))) paragraphs.push(node);
    if (node.position && (node.type === "inlineCode" || node.type === "html")) literals.push([node.position.start.offset, node.position.end.offset]);
    if (node.position && node.type === "text" && !inLink && options.formatDate) {
      const start = node.position.start.offset;
      const source = clean.text.slice(start, node.position.end.offset);
      for (const m of relativeDates(source)) edits.push({ from: start + m.index, to: start + m.index + m.raw.length, text: options.formatDate(m.date) });
    }
    // A wiki link is the parser's node (`wikiLinkSyntax.ts`): what Markdown
    // would read into its name or alias does not unmake it (finding
    // 2026-10-11). Inside the text of another link it stays as it is written —
    // a link cannot hold a link.
    if (node.position && node.type === "wikiLink" && !inLink) {
      const from = node.position.start.offset, to = node.position.end.offset;
      links.push([from, to]);
      const innerFrom = from + (node.embed ? 3 : 2);
      const inner = clean.text.slice(innerFrom, to - 2);
      if (inner.length === 0) {
        // `[[]]` names nothing and is shown as it is written.
      } else {
        // What the reading view writes for the link (`readerWikiLink.ts`, which
        // the table budget weighs a wiki link by as well): a place in the label,
        // wherever it is not spelled out, is a place in the rendered label.
        const link = readerWikiLink(inner, !!node.embed, options.embedKind);
        const labelFrom = innerFrom + link.labelStart;
        // Behind a `]`, an empty comment in front of the link (`readerWikiLinkLead`).
        const lead = readerWikiLinkLead(clean.text, from, !!node.embed);
        const edit: ReaderEdit = { from, to, text: lead + link.text, embed: link.embed, visible: node.embed ? undefined : link.visible.map((v) => ({ ...v, from: labelFrom + v.from, to: labelFrom + v.to, start: v.start + lead.length, end: v.end + lead.length })) };
        edits.push(edit);
        linkEdits.add(edit);
      }
    }
    if (node.type !== "code" && node.type !== "inlineCode" && node.type !== "html") {
      const linked = inLink || node.type === "link" || node.type === "linkReference" || node.type === "image";
      for (const child of node.children ?? []) walk(child, linked);
    }
  };
  walk(treeFor(clean.text));
  const linkWithBarIn = (from: number, to: number) => {
    for (let n = lastStartingBefore(links, to); n >= 0 && links[n][1] > from; n--) {
      if (links[n][0] >= from && clean.text.slice(links[n][0], links[n][1]).includes("|")) return true;
    }
    return false;
  };
  // A line as the renderer is handed it, as far as its bars go: a wiki link's bars are gone.
  const readLine = (from: number, to: number) => {
    let text = "";
    let at = from;
    for (let n = lastStartingBefore(links, from); n < links.length; n++) {
      if (n < 0 || links[n][1] <= at) continue;
      if (links[n][0] >= to) break;
      text += clean.text.slice(at, links[n][0]) + "x";
      at = links[n][1];
    }
    return text + clean.text.slice(at, to);
  };
  // A line under a line of a paragraph that a table would read as its
  // delimiter row stays a line of the paragraph: a link that hides the bar of
  // its alias (`[[a|b]] | c` over `|---|---|`) takes one cell from the line
  // above, and the renderer, counting again, found a table where the note has
  // none (Fehlerliste 0.9.0, B5). Only under a line with such a link — every
  // other line reads in the note as it reads here —, and never in code: an
  // empty comment, which the renderer drops, stands behind the line's first
  // `-`. Only for a renderer that reads tables (`tables`): the plain text of a
  // card reads the line as it is written.
  for (const paragraph of options.tables ? paragraphs : []) {
    if (!paragraph.position) continue;
    // A heading's underline is its own: the row it would be is never one.
    const end = paragraph.type === "heading" ? clean.text.lastIndexOf("\n", paragraph.position.end.offset - 1) : paragraph.position.end.offset;
    let lineFrom = paragraph.position.start.offset;
    for (let brk = clean.text.indexOf("\n", lineFrom); brk !== -1 && brk < end; ) {
      const next = clean.text.indexOf("\n", brk + 1);
      const line = clean.text.slice(brk + 1, Math.min(end, next === -1 ? clean.text.length : next)).replace(/\r$/, "");
      const dash = delimiterRowDash(line);
      if (dash >= 0 && linkWithBarIn(lineFrom, brk) && !inLiteral(literals, brk + 1 + dash) && cellsOf(readLine(lineFrom, brk)) === cellsOf(line)) {
        edits.push({ from: brk + 2 + dash, to: brk + 2 + dash, text: "<!---->" });
      }
      lineFrom = brk + 1;
      brk = next;
    }
  }
  // What is read is the text: a byte order mark is the file's, like its `\r`.
  // None is left at the start, however many stand there: the renderer parses
  // this text with a parser of its own, which would skip one and count from
  // behind it.
  let marks = 0;
  while (clean.text.charCodeAt(marks) === BYTE_ORDER_MARK) marks++;
  if (marks > 0) edits.push({ from: 0, to: marks, text: "" });
  for (const block of analyzeNoteSource(raw).blocks) edits.push({ from: clean.toClean(block.markerFrom), to: clean.toClean(block.markerTo), text: "" });
  for (const match of clean.text.matchAll(/\r\n/g)) if (!edits.some((e) => e.from <= match.index && e.to > match.index)) edits.push({ from: match.index, to: match.index + 2, text: "\n" });
  edits.sort((a, b) => a.from - b.from || b.to - a.to);
  const spans: ReaderSpan[] = [];
  const visible: ReaderSpan[] = [];
  const embeds: ReaderSource["embeds"] = [];
  // Where the wiki links stand in the text the renderer is handed: a formula
  // over one gives way to it (`remarkFormulasYieldToLinks`, Fehlerliste 0.9.0, B4).
  const wikiLinks: Array<readonly [number, number]> = [];
  const parts: string[] = [];
  let cursor = 0, length = 0;
  const add = (from: number, to: number, text: string, exact: boolean) => {
    spans.push({ from, to, start: length, end: length + text.length, exact });
    parts.push(text); length += text.length;
  };
  for (const edit of edits) {
    if (edit.from < cursor) continue;
    if (edit.from > cursor) add(cursor, edit.from, clean.text.slice(cursor, edit.from), true);
    for (const stretch of edit.visible ?? []) visible.push({ from: stretch.from, to: stretch.to, start: length + stretch.start, end: length + stretch.end, exact: true });
    if (edit.embed) embeds.push({ from: length, to: length + edit.text.length, target: edit.embed });
    if (linkEdits.has(edit)) wikiLinks.push([length, length + edit.text.length]);
    add(edit.from, edit.to, edit.text, false);
    cursor = edit.to;
  }
  add(cursor, clean.text.length, clean.text.slice(cursor), true);
  // The spans lie in order and do not overlap, in the original and in the
  // rendered text alike: the one an offset falls in is found by halving, not
  // by walking all of them — the reading view asks for every character of
  // every text (`rehypeReaderSource`), and a walk made that the square of the
  // note (2 000 lines: 2.5 s).
  const choose = (list: ReaderSpan[], offset: number, original: boolean, edge: "start" | "end") => {
    const startOf = (span: ReaderSpan) => (original ? span.from : span.start);
    let lo = 0;
    let hi = list.length;
    // The last span that starts at or before the offset (strictly before, for an end edge).
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (edge === "start" ? startOf(list[mid]) <= offset : startOf(list[mid]) < offset) lo = mid + 1;
      else hi = mid;
    }
    for (let k = lo - 1; k >= 0; k--) {
      const span = list[k];
      const a = startOf(span), b = original ? span.to : span.end;
      if (edge === "start" ? a <= offset && offset < b : a < offset && offset <= b) return span;
      // An empty span before it cannot hold the offset either; a span that ends before it ends the search.
      if (b < offset) return undefined;
    }
    return undefined;
  };
  return {
    text: parts.join(""),
    embeds,
    wikiLinks,
    toRendered(offset, edge = "start") {
      const at = clean.toClean(Math.max(0, Math.min(raw.length, offset)));
      const span = choose(visible, at, true, edge) ?? choose(spans, at, true, edge);
      if (!span) return at === 0 ? 0 : length;
      return span.exact ? span.start + at - span.from : edge === "start" ? span.start : span.end;
    },
    toOriginal(offset, edge = "start") {
      const span = choose(visible, offset, false, edge) ?? choose(spans, offset, false, edge);
      if (!span) return offset === 0 ? 0 : raw.length;
      return clean.toRaw(span.exact ? span.from + offset - span.start : edge === "start" ? span.from : span.to, edge === "start" ? "after" : "before");
    },
  };
}

/**
 * How many cells a table reads in `line` — behind the marks of a quote and
 * the blanks of a list, split at every bar a backslash does not stand in
 * front of, the empty cell before a leading and behind a trailing bar not
 * counted. A table is only one where its first line has as many as its
 * delimiter row.
 */
function cellsOf(line: string): number {
  let at = 0;
  for (;;) {
    while (line[at] === " " || line[at] === "\t") at++;
    if (line[at] !== ">") break;
    at++;
  }
  const cells: string[] = [""];
  for (let i = at; i < line.length; i++) {
    if (line[i] === "\\" && i + 1 < line.length) {
      cells[cells.length - 1] += line[i] + line[i + 1];
      i++;
    } else if (line[i] === "|") cells.push("");
    else cells[cells.length - 1] += line[i];
  }
  if (cells.length > 1 && cells[0].trim() === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.length;
}

/**
 * Where the first `-` of a table's delimiter row stands in `line` — behind the
 * marks of a quote and the blanks of a list: `|---|:-:|`, `-- | --` —, or -1
 * where the line is none.
 */
function delimiterRowDash(line: string): number {
  let at = 0;
  for (;;) {
    while (line[at] === " " || line[at] === "\t") at++;
    if (line[at] !== ">") break;
    at++;
  }
  const cells = line.slice(at).split("|");
  if (cells.length > 1 && cells[0].trim() === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells.pop();
  if (cells.length === 0 || !cells.every((cell) => /^:?-+:?$/.test(cell.trim()))) return -1;
  return line.indexOf("-", at);
}

/** Whether `at` stands in one of `stretches` (in order, without overlap). */
function inLiteral(stretches: ReadonlyArray<readonly [number, number]>, at: number): boolean {
  const n = lastStartingBefore(stretches, at + 1);
  return n >= 0 && at < stretches[n][1];
}

/** In stretches that follow each other without overlap: the last one that starts before `at`, or -1. */
function lastStartingBefore(stretches: ReadonlyArray<readonly [number, number]>, at: number): number {
  let low = 0, high = stretches.length - 1, found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (stretches[mid][0] < at) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

/**
 * What "Copy link" and "Copy block link" do at one line of a note (ADR 0037):
 * link to the heading the line is, or to the block the line belongs to — by
 * the id the block already carries, or by a new one written where the block
 * reader (`analyzeNoteSource`) and Obsidian look for it:
 *
 *   paragraph, quote line   ` ^id` at the end of the paragraph
 *   list item               ` ^id` at the end of the item's paragraph
 *   table                   `^id` on a line of its own behind the table,
 *                           with a blank line around it
 *
 * Nothing is written into frontmatter, a code fence, an HTML block, a `$$`
 * formula or an Obsidian comment — an id there would be text of that block,
 * not a name for it — nor onto an empty line; a table inside a list or a
 * quote is refused too, its own line would need the container's prefix.
 * Every new id is checked: the plan is only made when the note, with the id
 * written, leads `[[Note#^id]]` to that block and to nothing else.
 */
export type BlockLinkPlan =
  | { kind: "heading"; text: string }
  | { kind: "block"; id: string; insert: { at: number; text: string } | null }
  | { kind: "refused"; reason: "empty" | "code" | "frontmatter" | "unsupported" };

const STOP_TYPES = new Set(["heading", "paragraph", "table", "code", "html", "yaml", "toml", "thematicBreak", "definition", "math"]);

/** A new block id: six lower-case letters and digits, as Obsidian makes them, unused in this note. */
export function newBlockId(taken: Iterable<string>, random: () => number = Math.random): string {
  const used = new Set([...taken].map((id) => id.toLowerCase()));
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (let attempt = 0; attempt < 1000; attempt += 1) {
    let id = "";
    for (let i = 0; i < 6; i += 1) id += alphabet[Math.min(alphabet.length - 1, Math.floor(random() * alphabet.length))];
    if (!used.has(id)) return id;
  }
  throw new Error("no free block id");
}

/** Whether the first line behind the line `at` ends that is not blank is only a block id (`standaloneBlockId`). */
function blockIdLineBehind(raw: string, at: number): boolean {
  const lineEnd = (from: number) => {
    let i = from;
    while (i < raw.length && raw.charCodeAt(i) !== 0x0a && raw.charCodeAt(i) !== 0x0d) i++;
    return i;
  };
  const lineStartBehind = (end: number) => (raw.charCodeAt(end) === 0x0d && raw.charCodeAt(end + 1) === 0x0a ? end + 2 : end + 1);
  let end = lineEnd(at);
  while (end < raw.length) {
    const line = lineStartBehind(end);
    end = lineEnd(line);
    if (raw.slice(line, end).trim() !== "") return standaloneBlockId(raw, line, end);
  }
  return false;
}

export function planBlockLink(raw: string, offset: number, random: () => number = Math.random): BlockLinkPlan {
  const at = Math.max(0, Math.min(raw.length, Math.floor(Number(offset) || 0)));
  const lineFrom = Math.max(raw.lastIndexOf("\n", at - 1) + 1, raw.lastIndexOf("\r", at - 1) + 1);
  const lineEndMatch = /\r\n|\r|\n/.exec(raw.slice(at));
  const lineTo = lineEndMatch ? at + lineEndMatch.index : raw.length;
  if (raw.slice(lineFrom, lineTo).trim() === "") return { kind: "refused", reason: "empty" };
  const clean = stripAnchorMarkers(raw);
  const range = sourceRanger(raw, clean);
  let root = treeFor(clean.text);
  // On a line of a block the note's budget reads as text, the block's own nodes are those of its piece, read alone
  // (`forEachReadPiece`); a part not read at all cannot be linked to.
  const parts = readAsTextParts(clean.text);
  const cleanAt = clean.toClean(lineFrom);
  let piece: ReadPiece | undefined;
  if (inBoundedRanges(parts.ranges.filter((part) => part.block), cleanAt)) {
    piece = parts.pieces.find((candidate) => candidate.from <= cleanAt && cleanAt <= candidate.to);
    if (!piece) return { kind: "refused", reason: "unsupported" };
    forEachReadPiece(clean.text, { ...parts, pieces: [piece] }, { places: true }, (tree) => (root = tree as unknown as SourceNode));
  }
  // The chain of nodes from the top down to the block-level node on this line.
  const chain: SourceNode[] = [];
  let parent: SourceNode = root;
  for (;;) {
    const child: SourceNode | undefined = (parent.children ?? []).find((node) => {
      if (!node.position) return false;
      const r = range(node);
      return r.from <= lineTo && r.to >= lineFrom;
    });
    if (!child) break;
    chain.push(child);
    if (STOP_TYPES.has(child.type)) break;
    parent = child;
  }
  const leaf = chain[chain.length - 1];
  if (!leaf) return { kind: "refused", reason: "empty" };
  if (leaf.type === "yaml" || leaf.type === "toml") return { kind: "refused", reason: "frontmatter" };
  if (leaf.type === "code" || leaf.type === "math") return { kind: "refused", reason: "code" };
  // A heading whose text a definition the reading does not see may change is listed as written (`analyzeNoteSource`):
  // its link would name a text the note read whole does not have. Refused, as for a block (review of L14, round
  // nine, F-5: `[[N#text[^1] #t2 …]]` went to the clipboard where `main` gave the heading as it reads).
  if (leaf.type === "heading") {
    const asked = definitionReachOf(root)?.untagged ?? [];
    const at = leaf.position?.start.offset ?? -1;
    if (asked.some((range) => range.from <= at && at < range.to)) return { kind: "refused", reason: "unsupported" };
    return { kind: "heading", text: textOf(leaf) };
  }
  if (leaf.type !== "paragraph" && leaf.type !== "table") return { kind: "refused", reason: "unsupported" };
  const leafRange = range(leaf);
  const source = raw.slice(leafRange.from, leafRange.to);
  if (leaf.type === "paragraph" && /^\s*(\$\$|%%)/.test(source)) return { kind: "refused", reason: "unsupported" };
  const { blocks } = analyzeNoteSource(raw);
  // A line that is only `^id` names the block in front of it.
  const standalone = leaf.type === "paragraph" ? /^\s*\^([A-Za-z0-9][A-Za-z0-9-]*)\s*$/.exec(source) : null;
  if (standalone) {
    const named = blocks.find((block) => block.markerFrom >= leafRange.from && block.markerFrom < leafRange.to);
    return named ? { kind: "block", id: named.id, insert: null } : { kind: "refused", reason: "unsupported" };
  }
  // A table, a quote and a callout are one block each: their id stands on a
  // line of its own behind them (Obsidian's rule for structured blocks). In
  // the title line of a callout it would be shown as part of the title.
  const quote = chain.find((node) => node.type === "blockquote");
  const structured = quote ?? (leaf.type === "table" ? leaf : undefined);
  if (structured && chain[0] !== structured) return { kind: "refused", reason: "unsupported" };
  const listItem = !structured && leaf.type === "paragraph" ? [...chain].reverse().find((node) => node.type === "listItem") : undefined;
  const addressed = range(structured ?? listItem ?? leaf);
  // A block of the note its piece holds only part of — the piece begins within it (`ReadPiece.continues`), or the
  // next piece goes on with it: its id on a line of its own names the whole block, from where the note's block begins.
  // That id is taken where the block has one; otherwise nothing is written, as the end of the whole block is not in
  // this piece (review of L14, round nine, F-1: the block is read in pieces again, and no second id is written).
  if (piece && chain[0] === (structured ?? listItem ?? leaf) && chain[0].position) {
    const startsAt = chain[0].position.start.offset;
    const whole = piece.continues !== undefined && startsAt === blockStartOn(clean.text, piece.from) ? piece.continues : startsAt;
    const next = parts.pieces[parts.pieces.indexOf(piece) + 1];
    if (whole !== startsAt || next?.continues === whole) {
      const named = blocks.find((block) => block.from === clean.toRaw(whole) && block.markerFrom >= addressed.to);
      return named ? { kind: "block", id: named.id, insert: null } : { kind: "refused", reason: "unsupported" };
    }
  }
  // An id the block already carries, in either place: on a line of its own
  // behind it, or — as Obsidian also writes it for a quote — at the end of
  // the paragraph the line belongs to.
  const existing =
    blocks.find((block) => block.from === addressed.from && block.to === addressed.to) ??
    (structured && leaf.type === "paragraph" ? blocks.find((block) => block.markerFrom >= leafRange.from && block.markerFrom <= leafRange.to) : undefined);
  if (existing) return { kind: "block", id: existing.id, insert: null };
  // A line that is only an id right behind a block of the note's top level names that block (above). In a note its
  // budget reads in parts no reading begins or ends at such a line (`standaloneBlockId`, `blockStage.ts`); should one
  // still miss it, no second id is written where the note read whole takes that one (review of L14, round eight: the
  // first id then named an empty paragraph, and every link to it elsewhere with it).
  if (parts.ranges.length > 0 && chain[0] === (structured ?? listItem ?? leaf) && blockIdLineBehind(raw, addressed.to)) return { kind: "refused", reason: "unsupported" };
  const id = newBlockId(blocks.map((block) => block.id), random);
  const eol = /\r\n/.test(raw) ? "\r\n" : /\r/.test(raw) && !/\n/.test(raw) ? "\r" : "\n";
  let insert: { at: number; text: string };
  if (structured) {
    const after = raw.slice(addressed.to);
    const nextLine = /^(?:\r\n|\r|\n)([^\r\n]*)/.exec(after);
    const trailing = nextLine && nextLine[1].trim() !== "" ? eol : "";
    insert = { at: addressed.to, text: `${eol}${eol}^${id}${trailing}` };
  } else {
    insert = { at: leafRange.to, text: ` ^${id}` };
  }
  const written = raw.slice(0, insert.at) + insert.text + raw.slice(insert.at);
  const check = selectNoteFragment(written, `^${id}`);
  if (check.status !== "found" || check.range.from !== addressed.from) return { kind: "refused", reason: "unsupported" };
  return { kind: "block", id, insert };
}
