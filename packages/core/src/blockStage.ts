/**
 * The blocks of a note as the parser reads them, without the inline stage.
 *
 * The note's budget (`inlineParseBudget.ts`) decides which blocks of a large
 * note are read as text. It used to find those blocks with a scan of its own
 * lines — and every rule of that scan was a second reading of Markdown that
 * could, and did, part from the parser's: a fence behind a quote's marker it
 * did not see, an indented fence it could not place (the five rounds of the
 * review of the note's budget). Here the blocks are the parser's own.
 *
 * micromark reads Markdown in two stages. Its document tokenizer reads the
 * containers — quotes, list items, footnote definitions — line by line and
 * drives the flow tokenizer as it goes (it must know what is open to read a
 * lazy line); the leaves it makes — paragraphs, code, HTML, headings, tables —
 * are read for their inline content only afterwards, in `postprocess`. Run
 * without that second stage, a parse makes the tokens of every container and
 * every leaf, and nothing of a link, an emphasis or a wiki link. Those tokens,
 * and the lines the parser read as lazy (`parser.lazy`), are what the budget
 * reads its blocks from. The extensions are those of the parse the budget
 * bounds (`MarkdownReading`): the same objects, from the same plugins.
 *
 * Read over a whole note, that stage alone holds nearly what the whole parse
 * holds — about 8 KB a list item, each item a flow tokenizer of its own. So
 * it reads a note in windows, and the parser cuts them: a window ends only at
 * a line where its reading holds nothing open that a reading starting there
 * would not open the same way (`clean`), or where the one leaf open across the
 * line, and the list items and footnotes around it, are read again in front of
 * the next window from their own first lines (`replay`). The windows' blocks
 * are those of the note read whole: `block-stage.test.ts` holds the two to
 * each other over random notes, and is the measure of every rule here.
 *
 * What no window can hold — a single line over 3.5 times a window's most
 * (`lineAloneCost`: about 56 MB of characters on the phone, a table's header
 * row of some 50 000 to 140 000 cells), a paragraph whose every line is lazy
 * across dozens of quote levels — ends the reading: from the last window's
 * start on the note is one part the budget cannot cut (`NoteBlocks.readTo`).
 * Every loop of the stage is bounded by its note (`STAGE_WORK`).
 */
import { preprocess } from "micromark";
import { parserFor } from "./blockStageParsers.js";
import { frontmatterSpan, opensUnclosedProperties } from "./frontmatter-block.js";

/** What a parse reads, as far as its blocks go: tables (GFM) and a properties block. */
export interface BlockReading {
  tables: boolean;
  properties: boolean;
}

/** The kinds of a leaf block, as the budget tells them apart. */
export const LEAF_PARAGRAPH = 1;
export const LEAF_FENCED_CODE = 2;
export const LEAF_INDENTED_CODE = 3;
export const LEAF_HTML = 4;
export const LEAF_ATX_HEADING = 5;
export const LEAF_SETEXT_HEADING = 6;
export const LEAF_THEMATIC_BREAK = 7;
export const LEAF_TABLE = 8;
/** A row of a table, its header and its delimiter row included: behind the markers of its line. */
export const LEAF_TABLE_ROW = 9;
export const LEAF_PROPERTIES = 10;
/** Where a list item's marker stands: not a leaf, but where a piece of a list may begin. */
export const ITEM_START = 11;

const LEAF_OF: Record<string, number> = {
  content: LEAF_PARAGRAPH,
  codeFenced: LEAF_FENCED_CODE,
  codeIndented: LEAF_INDENTED_CODE,
  htmlFlow: LEAF_HTML,
  atxHeading: LEAF_ATX_HEADING,
  setextHeading: LEAF_SETEXT_HEADING,
  thematicBreak: LEAF_THEMATIC_BREAK,
  table: LEAF_TABLE,
  tableRow: LEAF_TABLE_ROW,
  tableDelimiterRow: LEAF_TABLE_ROW,
  yaml: LEAF_PROPERTIES,
};
/** Leaves a window may stand across: their rows and the parts of a table are no blocks of their own. */
const ACROSS = new Set(["content", "codeFenced", "codeIndented", "htmlFlow", "atxHeading", "setextHeading", "thematicBreak", "table", "yaml"]);

const QUOTE = 1;
const LIST = 2;
const FOOTNOTE = 3;
const CONTAINER_OF: Record<string, number> = { blockQuote: QUOTE, listOrdered: LIST, listUnordered: LIST, gfmFootnoteDefinition: FOOTNOTE };

/** A token of a window, its places in the note: what it is (a leaf's or a container's kind, the parser's type), from, to. */
interface Token {
  type: string;
  from: number;
  to: number;
}

/** Facts of a line (`NoteBlocks.lineFacts`). */
/**
 * A reading may begin on the line as a block of the note: nothing the parser holds open stands across its start, and
 * read from there the line begins what it begins in the note. Not every line a block begins on is one (a list that
 * interrupts a paragraph, a line that is only a block id): `LINE_TOP_BEGINS` names those.
 */
export const LINE_BLOCK_START = 1;
/** A piece read alone may begin on the line: open across it are only quotes its own markers open, and one list whose item it begins. */
export const LINE_PIECE_START = 2;
/** The line stands where the parser holds nothing open but containers; set on the lines of `readTo` and after: unknown. */
export const LINE_UNKNOWN = 4;
/**
 * A block of the note's top level begins on the line: it is not blank, and nothing stands open across its start — no
 * leaf, quote, list or footnote. A superset of `LINE_BLOCK_START` but for blank lines: a list right behind a paragraph
 * begins a block here although no reading may begin there (review of L14, round ten: an id behind such a list named
 * the paragraph in front of it as well, `ReadPiece.continues`).
 */
export const LINE_TOP_BEGINS = 8;

/** What the block stage read of a note. */
export interface NoteBlocks {
  /** The leaves and item starts, three numbers each (kind, from, to), in text order of their starts. */
  leaves: Int32Array;
  count: number;
  /** Per line (of `lineStarts`): `LINE_BLOCK_START`, `LINE_PIECE_START`, `LINE_UNKNOWN`, `LINE_TOP_BEGINS`. */
  lineFacts: Uint8Array;
  /** Where the reading ended: the note's length, or the start of the window no reading could hold. */
  readTo: number;
}

/** Of every window, what its reading may hold at first (an estimate in bytes, `lineCost`); each regrowth multiplies it by `WINDOW_GROWTH`. */
const WINDOW_COST = 4_000_000;
/** The lines a window reads at first. */
const WINDOW_LINES = 1_000;
/**
 * What a window that finds no line to cut at grows by: it is read again with four times its lines (twice until
 * 2026-12-25, `blockstufe-fenster-wachstum`). A note of one block read in windows that grow reads its lines again
 * fewer times — the most measured 2.74 times where twice read up to 2.97 (`stageReadBound` in the search) — and up
 * to 73 % faster (a note of 4.3 MB of one quoted table, 5 442 ms against 1 469 ms). What one reading may hold stays
 * bound by `LINE_MOST_SHARE` whatever the factor: where that bound does not cut a reading short, the last one may be up
 * to twice as long as before (measured 1.9 MB more of live heap on the desktop, from 3.4 to 5.3 MB, and 1.6 MB more
 * on the phone, from 1.4 to 3.0 MB). The notes of the memory gate are cut into
 * windows that never grow (0 of 580 readings), and read line for line alike.
 */
export const WINDOW_GROWTH = 4;
/**
 * The most a window's reading may hold (the estimate, `lineCost`) at the
 * phone's budget: 32 MB of its 128 MB. The budget scales it with the note's
 * budget (`inlineParseBudget.ts`): the desktop reads with four times as much.
 */
export const BLOCK_STAGE_COST = 32_000_000;

/**
 * What the block stage holds for a line at most, as measured on the forms of
 * the budget's calibration (bytes): a line; its characters; each quote marker
 * in front of it; the flow tokenizer a block of its own opens — a list
 * item, a block behind a blank line; and each word of the line, which the
 * table parser makes tokens of while it asks whether the line is a header
 * row (a line of 325 KB of `x x …` filled 128 MB). 60 quote levels cost 32 KB
 * a line, a list item about 8 KB, a line of code about 1 KB.
 */
function lineCost(text: string, from: number, to: number, blankBefore: boolean): number {
  let at = from;
  let quotes = 0;
  while (at < to && (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09 || text.charCodeAt(at) === 0x3e)) if (text.charCodeAt(at++) === 0x3e) quotes++;
  const item = /^(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/.test(text.slice(at, Math.min(to, at + 12)));
  const quiet = quietFrom(text, from, to);
  const words = wordsIn(text, at + 1, quiet >= 0 ? quiet : to);
  return 1024 + CHAR_COST * (to - from) + 1024 * quotes + 800 * (words + pipesIn(text, at, to)) + (item || blankBefore ? 8192 : 0);
}

/**
 * What the stage holds for a character of a line beyond its words and pipes
 * (bytes): measured under 128 MB (2026-12-01), one window read a line without
 * a blank up to 61 MB (`data:` pictures, `[[x]]`, `` `x` ``, `<b>`, `&amp;`)
 * and up to 122 MB of letters alone — about 2 bytes and 1. A character was
 * weighed 64 before: a pasted picture of 0.5 MB filled a window alone, and the
 * reading of the note ended there, where `main` read pictures of 58 MB.
 */
const CHAR_COST = 2;

/**
 * How many pipes `text[from, to)` holds: the table parser makes a token of
 * every cell while it asks whether a line is a header row, as of every word.
 * A header row of `a|` read 0.34 MB under 128 MB, about 750 bytes a pipe.
 */
function pipesIn(text: string, from: number, to: number): number {
  // Within the line: a search of the text from the line on would run to the note's end on every line without a pipe.
  let pipes = 0;
  for (let at = from; at < to; at++) if (text.charCodeAt(at) === 0x7c) pipes++;
  return pipes;
}

/** How many words of `text[from, to)` end in a blank or a tab. */
function wordsIn(text: string, from: number, to: number): number {
  let words = 0;
  for (let i = Math.max(from, 1); i < to; i++) {
    const code = text.charCodeAt(i);
    if ((code === 0x20 || code === 0x09) && text.charCodeAt(i - 1) !== 0x20 && text.charCodeAt(i - 1) !== 0x09) words++;
  }
  return words;
}

/** A line of more words than this has them read as one (`quietFrom`): no line a person writes has as many. */
const QUIET_WORDS = 2_048;

/** The characters behind a line's markers whose blanks stay (`quietFrom`): the most a heading's opening takes, `###### `. */
const QUIET_KEPT = 7;

/**
 * Where the blanks and tabs of the line `text[from, to)` may stand in as `x`
 * for the block stage, or -1. A line's words cost the stage most (the table
 * parser asks of each line whether it is a header row, and makes a token of
 * every word), but what the stage reads of a line does not hang on the blanks
 * between its words: its markers, its indent and the start of its text (list
 * items, headings, fences, the start of HTML), its pipes (table cells) and
 * the characters of its text, which the stand-in keeps, decide it. So a line of
 * more than `QUIET_WORDS` words has its blanks behind those of its start — its
 * quote and list markers, its indent, and `QUIET_KEPT` characters more (a
 * heading's opening) — read as `x`, but its blanks at the end (behind a row's
 * last pipe they would be a cell). Not a line of rule characters, pipes and
 * colons alone (a thematic break, an underline, a delimiter row are made of
 * them and blanks), and not one whose text begins with `<` (an open tag of
 * HTML holds blanks between its attributes), and not a line a link reference
 * definition may stand on, its blanks parting a destination from a title.
 * Held for every leaf, item and fact of a line by the comparison of windows
 * against the note read whole (`block-stage.test.ts`).
 */
function quietFrom(text: string, from: number, to: number): number {
  let end = to;
  while (end > from && (text.charCodeAt(end - 1) === 0x20 || text.charCodeAt(end - 1) === 0x09)) end--;
  if (end - from < 2 * QUIET_WORDS) return -1;
  let rule = true;
  for (let i = from; i < end && rule; i++) {
    const code = text.charCodeAt(i);
    if (!(code === 0x20 || code === 0x09 || code === 0x2d || code === 0x2a || code === 0x5f || code === 0x3d || code === 0x7c || code === 0x3a)) rule = false;
  }
  if (rule) return -1;
  let at = from;
  for (;;) {
    while (at < end && (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09 || text.charCodeAt(at) === 0x3e)) at++;
    const marker = /^(?:[-+*]|\d{1,9}[.)])(?=[ \t])/.exec(text.slice(at, at + 11));
    if (!marker) break;
    at += marker[0].length;
  }
  if (text.charCodeAt(at) === 0x3c) return -1;
  // A link reference definition's blanks part its destination from its title and from what follows it: read as `x`,
  // a line that is none (`[d]: [[A]] word …`, its blank behind the destination followed by more than a title) became
  // one, and its paragraph lost its underline (review of L14, 2026-12-01). Not a line with `]:` among its first 1 000
  // characters (a label ends within 999 characters, on its first line or a later one), nor one behind a line that ends
  // in `]:` (the destination on the next line).
  const colon = text.slice(from, Math.min(end, at + 1_002)).indexOf("]:");
  if (colon >= 0) return -1;
  let back = from - 1;
  if (text.charCodeAt(back) === 0x0a) back--;
  if (text.charCodeAt(back) === 0x0d) back--;
  while (back >= 0 && (text.charCodeAt(back) === 0x20 || text.charCodeAt(back) === 0x09)) back--;
  if (back >= 1 && text.charCodeAt(back) === 0x3a && text.charCodeAt(back - 1) === 0x5d) return -1;
  const start = at + QUIET_KEPT;
  return start < end && wordsIn(text, start, end) >= QUIET_WORDS ? start : -1;
}

/** The characters a line's blanks are stood in for at a time (`quieted`). */
const QUIET_PIECE = 8_192;
const quietCodes = new Uint16Array(QUIET_PIECE);

/**
 * `text[from, to)` with its blanks and tabs as `x`, through its character
 * codes. A replacement by a pattern holds a part for every blank it replaces
 * until it ends: a line of words of 8.8 MB took 111 MB more than its own text
 * to read, a line of sentences of 7.7 MB 72 MB more, and a note of sentences
 * on one line ran the desktop's index out of 512 MB (2026-12-01, the
 * performance workflow's check). Through the codes it takes nothing more.
 */
function blanksAsX(text: string, from: number, to: number): string {
  for (let at = from; at < to; at++) {
    const code = text.charCodeAt(at);
    quietCodes[at - from] = code === 0x20 || code === 0x09 ? 0x78 : code;
  }
  return String.fromCharCode.apply(null, quietCodes.subarray(0, to - from) as unknown as number[]);
}

/** `text` with the blanks of each of its lines that may stand in as `x` (`quietFrom`) stood in: the same length. */
function quieted(text: string): string {
  if (text.length < 2 * QUIET_WORDS) return text;
  let out: string[] | null = null;
  let done = 0;
  for (let from = 0; from < text.length; ) {
    let to = from;
    while (to < text.length && text.charCodeAt(to) !== 0x0a && text.charCodeAt(to) !== 0x0d) to++;
    const quiet = to - from >= 2 * QUIET_WORDS ? quietFrom(text, from, to) : -1;
    if (quiet >= 0) {
      let end = to;
      while (end > quiet && (text.charCodeAt(end - 1) === 0x20 || text.charCodeAt(end - 1) === 0x09)) end--;
      out ??= [];
      out.push(text.slice(done, quiet));
      for (let at = quiet; at < end; at += QUIET_PIECE) out.push(blanksAsX(text, at, Math.min(end, at + QUIET_PIECE)));
      done = end;
    }
    from = to + (text.charCodeAt(to) === 0x0d && text.charCodeAt(to + 1) === 0x0a ? 2 : 1);
  }
  if (!out) return text;
  out.push(text.slice(done));
  return out.join("");
}

/**
 * What reading one line alone holds at most (bytes): its words, which the
 * table parser makes tokens of while it asks whether the line is a header row,
 * and little for its characters. Measured on single lines under 128 MB
 * (2026-11-29): `x x …`, `word word …` and sentences with links all ran out at
 * 157 000 to 161 000 words, whatever their length (0.3 to 1.1 MB); a line
 * without a blank read 3.5 MB.
 */
function lineAloneCost(text: string, from: number, to: number): number {
  const quiet = quietFrom(text, from, to);
  return 1024 + CHAR_COST * (to - from) + 800 * (wordsIn(text, from + 1, quiet >= 0 ? quiet : to) + pipesIn(text, from, to));
}
/**
 * The most one line may hold, as a multiple of a window's most: on the phone
 * 112 MB of its 128 MB, about 137 000 words — where `main`'s own parse of the
 * line runs out of the heap (it holds this stage's tokens and more), the
 * stage ends its reading in front of the line.
 */
const LINE_MOST_SHARE = 3.5;

/**
 * The most cuts of one window the parser's check may turn down before the
 * window gives up cutting (it grows, or the reading ends there): each check
 * reads the rest of the window again, and a replay that never reads as the
 * note — a table whose header line is a list item alone, `-` behind indented
 * code — was tried at each of its thousands of rows (37 s for 27 KB).
 */
const REJECTIONS_A_WINDOW = 32;

/**
 * Whether the line `from`..`to` of `text` is only a block id (`^id`, behind quote markers and blanks): what
 * `noteSource.ts` binds to the block in front of it (`^\s*\^([A-Za-z0-9][A-Za-z0-9-]*)\s*$`).
 */
export function standaloneBlockId(text: string, from: number, to: number): boolean {
  // Blank as `\s` reads it: `noteSource.ts` asks of the paragraph's source with `\s`.
  const blank = (code: number) => code === 0x20 || (code >= 0x09 && code <= 0x0d) || (code > 0x7f && /\s/.test(String.fromCharCode(code)));
  let at = from;
  while (at < to && (blank(text.charCodeAt(at)) || text.charCodeAt(at) === 0x3e)) at++;
  if (at >= to || text.charCodeAt(at) !== 0x5e) return false;
  at++;
  const alnum = (code: number) => (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
  if (at >= to || !alnum(text.charCodeAt(at))) return false;
  while (at < to && (alnum(text.charCodeAt(at)) || text.charCodeAt(at) === 0x2d)) at++;
  while (at < to) if (!blank(text.charCodeAt(at++))) return false;
  return true;
}

/** The lines a window reads behind a heavy line, so that it may cut behind it: the cut is looked for from `last - 4` back. */
export const CUT_MARGIN = 5;

/**
 * The most lines the stage reads for a note, as a multiple of its lines and
 * of a window's: every pass of the window loop makes progress — a window
 * taken moves the start on, a window grown reads more lines than before at
 * the same start, a cut turned down is never taken again at that start — so
 * the loop ends after at most n² passes for a note of n lines. Measured
 * (2026-12-01) over the search's notes, the comparisons' and the tests', the
 * stage read at most a few times each line; a reading that reaches this bound
 * ends there, its rest unread (`exhausted`), and every comparison counts it.
 * A note of 422 KB once regrew one window without end: a window held by what
 * one reading may hold was grown again and again, each time to the same line
 * (review of L14, 2026-12-01).
 */
const STAGE_WORK = 64;

interface WindowRead {
  tokens: Token[];
  /**
   * The reference definitions the parser read in the window's paragraphs. Where a paragraph's definitions end decides
   * what a later line makes of it: an underline makes a heading only of text.
   */
  definitions: Token[];
  /** The lines of the window the parser read as lazy, by their number in the window (1-based). */
  lazy: Record<number, boolean>;
}

/** The block stage over `slice`, its places moved by `base`: every container, leaf and quote marker, and the lazy lines. */
function readWindow(slice: string, base: number, reading: BlockReading, first: boolean): WindowRead {
  const parser = parserFor(reading, first);
  // The windows begin at the budget's lines, the first behind a byte order mark, which the parser of the note skipped.
  // A mark at a window's start is a character of the note (a second one behind the first): the preprocessor skips a
  // mark in the first text it is handed only, so it is handed none first. Skipped, every place of the window was one
  // short, and the stage held blocks open the parser had ended (review of L14, round ten: the judge, seed 87).
  const pre = preprocess();
  pre("", undefined, false);
  const events = parser.document().write(pre(slice, undefined, true));
  // The labels the window defined are let go at once: the parser lives as long as the module, nothing read after
  // the window asks for them, and GFM searches its footnote labels at every definition (`blockStageParsers.ts`).
  parser.defined = [];
  parser.gfmFootnotes = [];
  // The flow tokenizers the document drove: each run of flow holds its leaves.
  const flows = new Set<{ events: typeof events }>();
  for (const [, token] of events) if (token.type === "chunkFlow" && token._tokenizer) flows.add(token._tokenizer as never);
  const tokens: Token[] = [];
  const definitions: Token[] = [];
  const seen = new Set<number>();
  for (const list of [events, ...[...flows].map((flow) => flow.events)]) {
    for (const [kind, token] of list) {
      if (kind !== "enter") continue;
      const type = token.type;
      if (LEAF_OF[type] !== undefined || CONTAINER_OF[type] !== undefined || type === "listItemPrefix" || type === "blockQuoteMarker") {
        tokens.push({ type, from: token.start.offset + base, to: token.end.offset + base });
      } else if (type === "definition" && !seen.has(token.start.offset)) {
        // The flow's events hold the definitions its content read as well: each once.
        seen.add(token.start.offset);
        definitions.push({ type, from: token.start.offset + base, to: token.end.offset + base });
      }
    }
  }
  return { tokens, definitions, lazy: parser.lazy as Record<number, boolean> };
}

/** Where a line begins, of the place `at` in it; the first line behind a byte order mark, which the parser skips. */
const lineStartOf = (text: string, at: number): number => {
  for (let i = at - 1; i >= 0; i--) {
    const code = text.charCodeAt(i);
    if (code === 0x0a || code === 0x0d) return i + 1;
  }
  return text.charCodeAt(0) === 0xfeff && at > 0 ? 1 : 0;
};
/** The line `at` stands on, with its line end. */
const lineOf = (text: string, at: number): string => {
  const from = lineStartOf(text, at);
  let to = from;
  while (to < text.length && text.charCodeAt(to) !== 0x0a && text.charCodeAt(to) !== 0x0d) to++;
  if (text.charCodeAt(to) === 0x0d && text.charCodeAt(to + 1) === 0x0a) to++;
  return text.slice(from, Math.min(text.length, to + 1));
};
const isBlankLine = (line: string): boolean => /^[ \t]*(?:\r\n|\r|\n)?$/.test(line);
/** The quote markers at a line's start, each behind at most three blanks. */
const quoteMarks = (line: string): number => {
  const marks = /^(?: {0,3}>[ \t]?)*/.exec(line)![0];
  let count = 0;
  for (let i = 0; i < marks.length; i++) if (marks.charCodeAt(i) === 0x3e) count++;
  return count;
};

/** The quote markers of a line's start, across the list markers between them (`> - > 1. >`): the quotes the line opens. */
const quotesOpenedBy = (line: string): number => {
  let count = 0;
  let at = 0;
  for (;;) {
    let blanks = 0;
    while (blanks < 4 && (line[at] === " " || line[at] === "\t")) {
      at++;
      blanks++;
    }
    if (line[at] === ">") {
      count++;
      at++;
      continue;
    }
    const marker = /^(?:[-+*]|\d{1,9}[.)])(?=[ \t])/.exec(line.slice(at, at + 11));
    if (!marker) return count;
    at += marker[0].length;
  }
};

/**
 * The lines the parser must read again to be where it was at `line`, for the
 * leaf open across it (`ACROSS`) with `quotes` quotes around it: a table's
 * header and delimiter row; the opening line of a fence or of HTML; a
 * paragraph's first line and the line before `line`, which `line` continues
 * (lazily as well). `null` where there is none, or where the lines do not
 * carry the leaf's quotes.
 */
function leafReplay(text: string, leaf: Token, line: number, quotes: number): string | null {
  // In fenced code and an HTML block the parser opens no container: a line's markers beyond the quotes open across it
  // are the leaf's text (an HTML block of thousands of `> | a |` lines had no line to cut at, and the note's reading
  // ended in front of it).
  const marks = quoteMarks(lineOf(text, line));
  if (leaf.type === "codeFenced" || leaf.type === "htmlFlow" ? marks < quotes : leaf.type !== "content" && marks !== quotes) return null;
  const first = lineOf(text, leaf.from);
  // The leaf's first line is read again with the items it opens itself (`containerReplay` leaves them to it): its
  // quotes are those in front of its leaf, between its list markers as well (`> - > - | h |`).
  if (quotesOpenedBy(first) !== quotes) return null;
  if (leaf.type === "codeFenced" || leaf.type === "htmlFlow") return first;
  if (leaf.type === "table") {
    const delimiter = lineOf(text, lineStartOf(text, leaf.from) + first.length);
    return quoteMarks(delimiter) === quotes ? first + delimiter : null;
  }
  if (leaf.type === "content") {
    // The line before `line`: behind its line end, a CRLF counted as one.
    let end = line - 1;
    if (text.charCodeAt(end) === 0x0a && text.charCodeAt(end - 1) === 0x0d) end--;
    const before = lineStartOf(text, end);
    // Read behind the replay, `line` itself may be a delimiter row or an underline: so would it be there.
    if (mayDelimitOrUnderline(lineOf(text, line))) return null;
    if (before <= lineStartOf(text, leaf.from)) return first;
    // Behind the first line, a line that may be a delimiter row or an underline would make a table or a heading of
    // them in the note: no cut behind it. The replay is the first line alone — the line before the cut changes nothing
    // of what the window reads (a mutation that dropped it lived through every comparison, 2026-11-30).
    const between = lineOf(text, before);
    return mayDelimitOrUnderline(between) ? null : first;
  }
  return null;
}

/**
 * Where a paragraph stands in its reference definitions at a line (`contentReplay`): behind text (`TEXT`, every later
 * line is text), or behind definitions only, none of them open across the line (`DEFINITIONS`, the line may begin
 * another one).
 */
const TEXT = 1;
const DEFINITIONS = 2;

/** Where the text of a paragraph's line begins behind its markers: past every quote marker, blank and tab. */
function contentStartOf(text: string, at: number): number {
  while (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09 || text.charCodeAt(at) === 0x3e) at++;
  return at;
}

/** Whether the character at `at` may open a definition's title (`"`, `'`, `(`). */
const mayOpenTitle = (text: string, at: number): boolean => text.charCodeAt(at) === 0x22 || text.charCodeAt(at) === 0x27 || text.charCodeAt(at) === 0x28;

/**
 * Whether a definition begun at the `[` at `at` fails on its own line, whatever follows the line (micromark's
 * `factoryLabel`, `factoryDestination` and `definition`):
 * - its label holds an unescaped `[` before its `]`, or its `]` is not followed by `:`;
 * - or, behind `label]:` and the blanks after it, a plain destination stands on the line, and behind it and its
 *   blanks something that is neither the line's end nor a title's opening (`[INFO]: request 1 served`, a line of a
 *   log: the destination `request`, then `1`, which no definition holds — F1 of the first review of
 *   `blockstufe-definition-ueber-schnitt`: such lines made the stage give up, a paragraph of them read as unread).
 * Not where a backslash comes first, nor where the line ends before the label, the destination or what follows it
 * does (the definition may go on on the next line), nor for a footnote's label (`[^a]:` opens a definition whatever
 * follows), nor for a destination in `<…>` or one with `(`, `)`, `\` or a control character, whose end the parser
 * decides by rules of their own: those are left unproven, and the stage grows its window over them. Exported for the
 * test that holds it against the parser (`block-stage.test.ts`).
 */
export function definitionFailsOnItsLine(text: string, at: number): boolean {
  const isLineEnd = (code: number) => code === 0x0a || code === 0x0d || Number.isNaN(code);
  const isBlank = (code: number) => code === 0x20 || code === 0x09;
  let i = at + 1;
  for (; ; i++) {
    const code = text.charCodeAt(i);
    if (isLineEnd(code) || code === 0x5c) return false;
    if (code === 0x5b) return true;
    if (code === 0x5d) break;
  }
  if (text.charCodeAt(i + 1) !== 0x3a) return true;
  if (text.charCodeAt(at + 1) === 0x5e) return false;
  i += 2;
  while (isBlank(text.charCodeAt(i))) i++;
  if (isLineEnd(text.charCodeAt(i)) || text.charCodeAt(i) === 0x3c) return false;
  for (; ; i++) {
    const code = text.charCodeAt(i);
    if (isLineEnd(code) || isBlank(code)) break;
    if (code === 0x28 || code === 0x29 || code === 0x5c || code < 0x20 || code === 0x7f) return false;
  }
  while (isBlank(text.charCodeAt(i))) i++;
  const code = text.charCodeAt(i);
  return !isLineEnd(code) && code !== 0x22 && code !== 0x27 && code !== 0x28;
}

/** A list item or a footnote opened again in front of a window: where it began in the note, what opens it, and the line it was opened on. */
interface Opener {
  origin: number;
  /** Its first line up to its content: the quotes and indents in front, the marker, and every blank behind it. */
  prefix: string;
  line: number;
  /** Nothing stands behind the marker on its first line. */
  empty?: boolean;
}

/** Behind the blanks and tabs at `at`: an item's content column is set by all of them (five or more make it indented code). */
function blanksAfter(text: string, at: number): number {
  while (text.charCodeAt(at) === 0x20 || text.charCodeAt(at) === 0x09) at++;
  return at;
}

/** The column `to` stands at in the line beginning at `from`, a tab advancing to the next multiple of four. */
function columnOf(text: string, from: number, to: number): number {
  let column = 0;
  for (let at = from; at < to; at++) column = text.charCodeAt(at) === 0x09 ? column + 4 - (column % 4) : column + 1;
  return column;
}

/** A line that may be a table's delimiter row or a heading's underline behind its markers: read before it, a line may become a table's header. */
const mayDelimitOrUnderline = (line: string): boolean => {
  let at = 0;
  while (at < line.length && (line[at] === " " || line[at] === "\t" || line[at] === ">")) at++;
  // Only `-`, `=`, `:`, `|` and blanks up to the line end, one `-` or `=` among them.
  let rule = false;
  for (; at < line.length && line[at] !== "\r" && line[at] !== "\n"; at++) {
    const ch = line[at];
    if (ch === "-" || ch === "=") rule = true;
    else if (ch !== ":" && ch !== "|" && ch !== " " && ch !== "\t") return false;
  }
  return rule;
};

/** Whether only a line end follows `at`. */
const endsLine = (text: string, at: number): boolean => at >= text.length || text.charCodeAt(at) === 0x0a || text.charCodeAt(at) === 0x0d;

/**
 * Opens again the list items and footnotes open across `line` that it does
 * not open itself, outer first: the first line of each, up to behind its
 * marker (`- `, `1. `, `[^n]: `, with the quotes and indents in front), a
 * word, and a line as blank as its quotes allow. A leaf that begins on the
 * first line of its item opens the item with its own lines (`leafLine`).
 * `null` where an item's first line is not known.
 */
function containerReplay(text: string, tokens: readonly Token[], spanning: readonly Token[], line: number, lineEnd: number, openers: ReadonlyMap<number, Opener>, leafLine: number): { replay: string; opened: Opener[] } | null {
  const open = spanning.filter((token) => CONTAINER_OF[token.type] === LIST || CONTAINER_OF[token.type] === FOOTNOTE).sort((a, b) => a.from - b.from);
  const lists = tokens.filter((token) => CONTAINER_OF[token.type] === LIST);
  const innermost = (at: number): Token | undefined => {
    let best: Token | undefined;
    for (const list of lists) if (list.from <= at && list.to > at && (!best || list.from >= best.from)) best = list;
    return best;
  };
  const opened: Opener[] = [];
  for (const container of open) {
    const known = openers.get(container.from);
    if (CONTAINER_OF[container.type] === FOOTNOTE) {
      if (known) {
        opened.push(known);
        continue;
      }
      const mark = text.indexOf("]:", container.from);
      if (mark < 0) return null;
      const after = blanksAfter(text, mark + 2);
      const start = lineStartOf(text, container.from);
      opened.push({ origin: container.from, prefix: text.slice(start, after), line: start, empty: endsLine(text, after) });
      continue;
    }
    let item: Token | undefined;
    for (const token of tokens) {
      if (token.type === "listItemPrefix" && token.from >= container.from && token.from < line && innermost(token.from) === container && (!item || token.from > item.from)) item = token;
    }
    const opensHere = tokens.some((token) => token.type === "listItemPrefix" && token.from >= line && token.from < lineEnd && innermost(token.from) === container);
    if (opensHere) {
      // Only the innermost list can begin an item on the line: an outer one would end the inner.
      if (container !== open[open.length - 1]) return null;
      continue;
    }
    let opener = known;
    if (item) {
      const start = lineStartOf(text, item.from);
      let markerEnd = item.to;
      while (markerEnd > item.from && (text.charCodeAt(markerEnd - 1) === 0x20 || text.charCodeAt(markerEnd - 1) === 0x09)) markerEnd--;
      const contentAt = blanksAfter(text, item.to);
      // Five columns or more behind the marker make the content indented code, and the item's column one behind the
      // marker: opened again with one blank, its word is no code.
      const deep = !endsLine(text, contentAt) && columnOf(text, start, contentAt) - columnOf(text, start, markerEnd) >= 5;
      opener = { origin: container.from, prefix: deep ? `${text.slice(start, markerEnd)} ` : text.slice(start, contentAt), line: start, empty: endsLine(text, contentAt) };
    }
    if (!opener) return null;
    opened.push({ ...opener, origin: container.from });
  }
  let replay = "";
  for (let k = 0; k < opened.length; k++) {
    // Items opened on one line (`- - x`) by that line once; a leaf on its item's first line opens the item itself.
    if (k + 1 < opened.length && opened[k + 1].line === opened[k].line) continue;
    if (opened[k].line === leafLine) continue;
    const prefix = opened[k].prefix;
    // An item begun on an empty line is opened empty again: a word behind its marker would set another column.
    if (opened[k].empty) {
      replay += `${prefix}\n`;
      continue;
    }
    // The blank line keeps the blanks and tabs of the prefix, so that its columns stay where they were.
    replay += `${prefix}x\n${prefix.replace(/[^>\t ]/g, " ").trimEnd()}\n`;
  }
  return { replay, opened };
}

/** Where each line of `text` begins: line ends as the parser counts them (CRLF, CR, LF), a byte order mark at the start left out. */
export function lineStartsOf(text: string): number[] {
  const starts = [text.charCodeAt(0) === 0xfeff ? 1 : 0];
  for (let at = starts[0]; at < text.length; at++) {
    const code = text.charCodeAt(at);
    if (code === 0x0d && text.charCodeAt(at + 1) === 0x0a) at++;
    if (code === 0x0a || code === 0x0d) starts.push(at + 1);
  }
  return starts;
}

/** What the block stage did to read a note: windows, cuts with a replay, regrowths, and cuts its check did not take. */
export interface BlockStageStats {
  windows: number;
  replays: number;
  regrows: number;
  rejected: number;
  /** Every window the stage weighed, read or not: taken, grown, turned down, or where it gave up. */
  passes: number;
  /** The lines of every window it read, counted again for each reading. */
  lines: number;
  /** Readings that reached the stage's bound of work (`STAGE_WORK`) and ended there. */
  exhausted: number;
}

/**
 * Whether two readings of a window agree from `at` on: the same leaves and
 * item starts begin there, alike in kind, start and end; the leaf `leaf`
 * open across `at` ends in both where it does.
 */
function sameFrom(at: number, a: readonly Token[], b: readonly Token[], leaf: Token | null): boolean {
  const key = (token: Token) => `${token.type}:${token.from}:${token.to}`;
  const of = (tokens: readonly Token[]) =>
    tokens
      .filter((token) => (token.from >= at || (leaf !== null && token.from === leaf.from && (token.type === leaf.type || (leaf.type === "content" && token.type === "setextHeading")))) && (LEAF_OF[token.type] !== undefined || token.type === "listItemPrefix"))
      .map(key)
      .sort();
  const x = of(a);
  const y = of(b);
  return x.length === y.length && x.every((value, k) => value === y[k]);
}

/**
 * Whether two readings read the same definitions from `at` on (`WindowRead.definitions`). A paragraph open
 * across a cut is read again from its first line alone (`leafReplay`): where the window read it, that line stood in
 * the run of its definitions and its text as the line before the cut did. Alone it may not: the first line of a
 * definition over two lines is none alone (`[a` read again in front of `[b]: c` makes a paragraph of both), and a
 * definition in front of the text reads the definitions behind the cut as definitions again. Their end decides what
 * a later line makes of the paragraph: an underline makes a heading only of text (seed 609601 of the block stage
 * search; in the journal over its budget a heading read there ended its section, and an entry was written under it).
 */
function sameDefinitions(at: number, a: readonly Token[], b: readonly Token[]): boolean {
  const of = (tokens: readonly Token[]) => tokens.filter((token) => token.from >= at).map((token) => `${token.type}:${token.from}:${token.to}`).sort();
  const x = of(a);
  const y = of(b);
  return x.length === y.length && x.every((value, k) => value === y[k]);
}

/** What stands across the start of a line in a window's reading (`lineState`). */
export interface LineState {
  leaves: Token[];
  quotes: number;
  lists: number;
  footnotes: number;
  /** Quote markers on the line in front of its first item marker, and whether an item of a list open across it begins on it (none of a list that begins there). */
  markers: number;
  itemOfOpen: boolean;
  listBeginsHere: boolean;
  /** A paragraph ends on the line before, and a container — a quote, a list, a footnote — begins on this one. */
  paragraphBefore: boolean;
  opensContainer: boolean;
  /** A container open on the line before ends there: this line does not go on with every container of that one. */
  closesContainer: boolean;
}

/**
 * Whether a paragraph goes on across the start of a line the parser marks as
 * lazy (`parser.lazy`): it marks every line that does not go on with every
 * container of the line before, also one that ends the paragraph and begins a
 * block of its own (`# H` behind `> quote`). Such a line is lazy only where
 * the paragraph goes on; read as lazy, a heading behind a quote, an item or a
 * numbered item was no block's start, and the note's budget read a note of
 * such pairs as one block, its headings with it (review of L14, 2026-12-01).
 */
function paragraphGoesOn(state: LineState): boolean {
  return state.leaves.some((leaf) => leaf.type === "content");
}

/**
 * Whether the parser's lazy mark on the line at `at` is read where nothing it
 * goes on with is open: indented code does not begin on a lazy line, and the
 * mark changes how the line behind it is read (`>`, then `      code`, then a
 * list: in the note the list holds a fence, read from the indented line on it
 * is text). So a marked line indented by four columns or more behind the quote
 * markers it carries begins no block and no piece (review of L14, round seven:
 * a piece begun there read `[[NotA]]` in a fence as a link, and a rename wrote
 * into the fence); a tab counts by the column it reaches. A check that
 * asked the parser about every marked line, read alone against its context,
 * took lines from units of the budget that read otherwise once joined to the
 * unit before (five of 30 000 generated notes worse than before, round eight);
 * this rule takes only the indented ones.
 */
function mayBeginIndentedCode(text: string, at: number): boolean {
  let from = at;
  for (;;) {
    const blank = blanksAfter(text, from);
    const code = text.charCodeAt(blank);
    if (Number.isNaN(code) || code === 0x0a || code === 0x0d) return false;
    if (columnOf(text, at, blank) - columnOf(text, at, from) >= 4) return true;
    if (code !== 0x3e) return false;
    from = blank + 1;
    if (text.charCodeAt(from) === 0x20) from++;
  }
}

/** Whether a line the parser marks lazy is lazy as read: a paragraph goes on across it, or it may begin indented code. */
function lazyAsMarked(text: string, at: number, state: LineState): boolean {
  return paragraphGoesOn(state) || mayBeginIndentedCode(text, at);
}

/** A line as one reading reads it: what stands across its start, whether it is lazy, and whether indented code stands open behind it. */
export interface LineRead {
  state: LineState;
  lazy: boolean;
  behindCode: boolean;
}

/**
 * Whether two readings read a line alike: the window's and the check's of a
 * replay. Laziness is compared on its own: two readings alike in every count
 * of what stands across a line differ in it where an item opened again by the
 * replay stands as deep, but with its content at another column — a line
 * indented to the one is part of the item, to the other a lazy line of its
 * paragraph (2 000 notes searched gave no such line: the replay opens items
 * again with their prefixes as written, `containerReplay`; the comparison
 * holds it should one ever differ).
 */
export function sameLine(a: LineRead, b: LineRead): boolean {
  const x = a.state;
  const y = b.state;
  if (x.leaves.length !== y.leaves.length || x.quotes !== y.quotes || x.lists !== y.lists || x.footnotes !== y.footnotes || x.markers !== y.markers || x.itemOfOpen !== y.itemOfOpen || x.listBeginsHere !== y.listBeginsHere || x.paragraphBefore !== y.paragraphBefore || x.opensContainer !== y.opensContainer || x.closesContainer !== y.closesContainer) return false;
  return a.lazy === b.lazy && a.behindCode === b.behindCode;
}

/**
 * Reads the blocks of `text`, whose lines begin at `lineStarts` (as the
 * budget counts them: CRLF, CR, LF, a byte order mark left out).
 */
export function readNoteBlocks(text: string, lineStarts: readonly number[], reading: BlockReading, window: { lines?: number; cost?: number; stats?: BlockStageStats } = {}): NoteBlocks {
  const stats = window.stats ?? { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
  // The tests read with windows of a few lines, and with one window for the whole note, its measure.
  const windowLines = window.lines ?? WINDOW_LINES;
  const most = window.cost ?? BLOCK_STAGE_COST;
  // Under a bound, lines of thousands of words read their blanks as `x` (`quieted`); the note read in one window
  // without a bound reads them as written — the measure the windows are held to.
  const quiet = Number.isFinite(most) ? quieted : (slice: string) => slice;
  const store = { leaves: new Int32Array(3 * 1024), count: 0 };
  const push = (kind: number, from: number, to: number) => {
    if (3 * store.count + 3 > store.leaves.length) {
      const grown = new Int32Array(store.leaves.length * 2);
      grown.set(store.leaves);
      store.leaves = grown;
    }
    store.leaves[3 * store.count] = kind;
    store.leaves[3 * store.count + 1] = from;
    store.leaves[3 * store.count + 2] = to;
    store.count++;
  };
  const lineFacts = new Uint8Array(lineStarts.length);
  const lineEndOf = (index: number) => (index + 1 < lineStarts.length ? lineStarts[index + 1] : text.length);
  let first = 0;
  let want = windowLines;
  let replay = "";
  // The leaf the replay opens again, and the list items and footnotes it opens again (`containerReplay`).
  let pending: Token | null = null;
  // Where the replayed leaf, a paragraph, stands in its definitions at the window's first line (`contentReplay`).
  let pendingMode = TEXT;
  let reopened: Opener[] = [];
  const openers = new Map<number, Opener>();
  // How the window's first line was reached: at a clean line (a block of the note may begin there), or by a replay.
  let startFacts = LINE_BLOCK_START | LINE_PIECE_START | LINE_TOP_BEGINS;
  let readTo = text.length;
  // A `---` on the first line that nothing closes: the parser's attempt at a properties block there leaves it reading
  // no containers anywhere in the note (`- a` and `> b` are text). Every later window reads that line in front.
  const unclosed = reading.properties && opensUnclosedProperties(text) ? lineOf(text, lineStarts[0]) : "";
  // A properties block the first window holds whole, up to the line behind its closing fence, however long it is and
  // whatever a line of it costs: read up to a line within it, the parser takes its opening fence for a thematic break,
  // and the properties would fall into what a later line leaves unread.
  const properties = reading.properties ? frontmatterSpan(text) : null;
  let propertiesTo = 0;
  if (properties) while (propertiesTo < lineStarts.length && lineStarts[propertiesTo] < properties.end) propertiesTo++;
  /**
   * The tokens of the window of lines `from` to `to` read behind `front`: the
   * list items and footnotes the replay opened (`opened`) where they began in
   * the note, the quotes it opened from the window's start on, the replayed
   * leaf (`leaf`) from where it began, nothing else of the replay; and which of
   * its lines the parser read as lazy; the definitions it read from the
   * window's start on (`WindowRead.definitions`). `null` where the replay
   * opened other containers, or lost its leaf.
   */
  const windowTokens = (front: string, from: number, to: number, opened: readonly Opener[], leaf: Token | null): { tokens: Token[]; definitions: Token[]; lazy: (index: number) => boolean } | null => {
    const start = lineStarts[from];
    const end = to < lineStarts.length ? lineStarts[to] : text.length;
    // Lines of thousands of words read their blanks as `x` (`quieted`): what the stage reads of them is the same.
    const read = readWindow(quiet(front + text.slice(start, end)), start - front.length, reading, from === 0 || unclosed !== "");
    let tokens = read.tokens;
    const fromReplay = tokens.filter((token) => token.from < start && (CONTAINER_OF[token.type] === LIST || CONTAINER_OF[token.type] === FOOTNOTE)).sort((a, b) => a.from - b.from);
    if (fromReplay.length !== opened.length) return null;
    fromReplay.forEach((token, k) => (token.from = opened[k].origin));
    let merged: Token[] | null = null;
    if (leaf) {
      // The replayed leaf comes last in the replay: the latest of its kind that begins there.
      let again: Token | undefined;
      for (const token of tokens) {
        if (token.from < start && (token.type === leaf.type || (leaf.type === "content" && token.type === "setextHeading")) && (!again || token.from > again.from)) again = token;
      }
      if (!again || again.to <= start) return null;
      // Every leaf the replay begins there and the window carries on: a paragraph and the setext heading around it,
      // once the window holds its underline.
      const from = again.from;
      merged = tokens.filter((token) => token.from === from && token.to > start && LEAF_OF[token.type] !== undefined).map((token) => ({ type: token.type, from: leaf.from, to: token.to }));
    }
    // What the replay read before `start` was read before; the containers it opened stay open from `start` on.
    tokens = tokens.filter((token) => token.from >= start || CONTAINER_OF[token.type] !== undefined).map((token) => (token.from < start && CONTAINER_OF[token.type] === QUOTE ? { ...token, from: start } : token));
    if (merged) tokens.push(...merged);
    const lineNumber = 1 + (front.match(/\r\n|\r|\n/g) ?? []).length;
    return { tokens, definitions: read.definitions.filter((token) => token.from >= start), lazy: (index) => read.lazy[lineNumber + (index - from)] === true };
  };
  /**
   * The parser marks every line lazy that does not go on with each container
   * of the line before, also one that ends them behind a blank line. Of its
   * constructs, only indented code reads that mark where it begins (it does
   * not begin on a lazy line); the others read it on lines that go on with
   * something open, which behind a blank line nothing is. Such a line,
   * indented by less than four, reads alike in a reading that begins there:
   * it counts as lazy here only where it may not.
   */
  const lazyAsRead = (marked: (index: number) => boolean) => (index: number): boolean => {
    if (!marked(index)) return false;
    if (index === 0 || !isBlankLine(text.slice(lineStarts[index - 1], lineStarts[index]))) return true;
    return columnOf(text, lineStarts[index], blanksAfter(text, lineStarts[index])) >= 4;
  };
  /** Whether the parser reads the first line of the paragraph `leaf` alone as a paragraph beginning where it does. */
  // Its first line read alone, and with the leaf's second line: what that line makes of the first may differ alone (a
  // lazy `| a |` behind a table in a footnote is no table's header in the note, with `| --- |` behind it alone it is).
  const paragraphAlone = (leaf: Token): boolean => {
    const from = lineStartOf(text, leaf.from);
    const line = lineOf(text, leaf.from);
    const next = from + line.length;
    const second = next < leaf.to ? lineOf(text, next) : "";
    return readWindow(quiet(line + second), from, reading, false).tokens.some((token) => (token.type === "content" || token.type === "setextHeading") && token.from === leaf.from);
  };
  let checkFirst = 0;
  let checkLast = 0;
  let checkTokens: Token[] = [];
  let checkDefinitions: Token[] = [];
  let checkStates: LineState[] = [];
  let checkLazy: (index: number) => boolean = () => false;
  // The cuts of the window read last that the check did not take (`REJECTIONS_A_WINDOW`).
  let windowRejected = 0;
  let checkBehind: Uint8Array = new Uint8Array(0);
  /**
   * The parser's own check of a cut at the line `cut` of the window read last:
   * the next window read from there behind `front` gives, up to this window's
   * end, the same leaves, item starts, line states and lazy lines as this one.
   * Every rule above aims at cuts that pass; a cut that does not is not taken
   * (`rejected`), and the tests hold the rules to none.
   */
  const agrees = (cut: number, front: string, opened: readonly Opener[], leaf: Token | null): boolean => {
    const again = windowTokens((unclosed !== "" ? unclosed : "") + front, cut, checkLast, opened, leaf);
    const ok = again !== null && sameFrom(lineStarts[cut], checkTokens, again.tokens, leaf) && sameDefinitions(lineStarts[cut], checkDefinitions, again.definitions) && sameLines(cut, again);
    if (!ok) {
      stats.rejected++;
      windowRejected++;
    }
    return ok;
  };
  const sameLines = (cut: number, again: { tokens: Token[]; lazy: (index: number) => boolean }): boolean => {
    const states = lineStates(text, lineStarts, cut, checkLast, again.tokens);
    const behind = indentedCodeBehind(text, lineStarts, cut, checkLast, again.tokens);
    for (let index = cut + 1; index < checkLast; index++) {
      const window = { state: checkStates[index - checkFirst], lazy: checkLazy(index), behindCode: checkBehind[index - checkFirst] === 1 };
      const replayed = { state: states[index - cut], lazy: lazyAsRead(again.lazy)(index) && lazyAsMarked(text, lineStarts[index], states[index - cut]), behindCode: behind[index - cut] === 1 };
      if (!sameLine(window, replayed)) return false;
    }
    return true;
  };
  // The windows read before this one, each as it began (`taken`): where a replay its check let through reads otherwise
  // in the window it begins, the window that cut is read again without the cut (`untaken`) — and so on back, where
  // that window, grown, reads its own replay otherwise.
  const taken: Array<{ first: number; replay: string; pending: Token | null; pendingMode: number; reopened: Opener[]; startFacts: number; count: number }> = [];
  const untaken = new Map<number, Set<number>>();
  // The leaves a window may not be cut in, by the window's first line: a leaf whose replay the window behind read
  // otherwise. Such a leaf is one whose kind its end decides (a definition and a paragraph under an underline, a
  // paragraph above a table's delimiter row): no cut in it reads as the note, so none is tried again, and the window
  // grows over the whole leaf instead of being read again cut by cut (review of L14, round seven: 128 lines read a line).
  const leavesDown = new Map<number, Set<number>>();
  const work = STAGE_WORK * (lineStarts.length + windowLines);
  let read = 0;
  // From `start` on, the note's blocks are unknown: from where the leaf open across it begins, if one is.
  const giveUp = (start: number) => {
    readTo = pending ? Math.min(start, pending.from) : start;
    for (let index = 0; index < lineStarts.length; index++) if (lineStarts[index] >= lineStartOf(text, readTo)) lineFacts[index] = LINE_UNKNOWN;
  };
  while (first < lineStarts.length) {
    const start = lineStarts[first];
    stats.passes++;
    const turnedDown = untaken.get(first);
    const leafDown = leavesDown.get(first);
    // A window ends after `want` lines, or once what its reading may hold reaches its share (`lineCost`).
    // In proportion to the lines it reads against the product's window: one window for the whole note reads it whole.
    // A window that found no line to cut at grows over its most, up to what reading the note at once may hold where
    // `main` reads it whole (`LINE_MOST_SHARE`): the rest of a note is left unread only where no reading could hold it.
    const share = Number.isFinite(most) ? Math.min(want > windowLines ? LINE_MOST_SHARE * most : most, WINDOW_COST * (want / WINDOW_LINES)) : Number.POSITIVE_INFINITY;
    let last = first;
    let cost = 0;
    // The line up to which the window reads on behind a heavy line.
    let heavyTo = -1;
    let blankBefore = true;
    let tooLong = false;
    const holdTo = first === 0 ? propertiesTo : 0;
    while (last < lineStarts.length && (last - first < want || last < holdTo)) {
      const line = text.slice(lineStarts[last], lineEndOf(last));
      // A line no reading can hold is not read: the window ends in front of it, and the reading at the latest there.
      if (last >= holdTo && lineAloneCost(text, lineStarts[last], lineEndOf(last)) >= LINE_MOST_SHARE * most) {
        tooLong = true;
        break;
      }
      const added = lineCost(text, lineStarts[last], lineEndOf(last), blankBefore);
      // Over its share a window ends — not right behind a line that costs half its share or more: it reads on to where it
      // may cut behind that line (the cut is looked for from its fifth line from the end), so that the next window does
      // not read the line again (a pasted picture of megabytes was read in five windows). Never over what one reading
      // may hold.
      if (last > first && last >= holdTo && (cost + added > LINE_MOST_SHARE * most || (cost >= share && last > heavyTo))) break;
      if (added >= share / 2) heavyTo = last + CUT_MARGIN;
      cost += added;
      blankBefore = isBlankLine(line);
      last++;
    }
    if (tooLong && last === first) {
      giveUp(start);
      break;
    }
    read += last - first;
    stats.lines += last - first;
    if (read > work) {
      stats.exhausted++;
      giveUp(start);
      break;
    }
    const end = last < lineStarts.length ? lineStarts[last] : text.length;
    const whole = end >= text.length;
    const front = first > 0 ? unclosed + replay : replay;
    const tokensRead = windowTokens(front, first, last, reopened, pending);
    if (!tokensRead) {
      // The check read the replay up to the end of the window it cut, this window reads further: the cut was not safe.
      // The window before is read again with the cut turned down. Its window holds no replay of its own to lose: the
      // first window reads none.
      stats.rejected++;
      // The windows that began within the leaf whose replay failed began with a replay of it: their reading goes with
      // it. The window read again is the one the leaf begins in.
      let before = taken.pop();
      if (pending) while (before && lineStarts[before.first] > pending.from) before = taken.pop();
      if (!before) {
        giveUp(start);
        break;
      }
      const set = untaken.get(before.first) ?? new Set<number>();
      set.add(first);
      untaken.set(before.first, set);
      if (pending) {
        const down = leavesDown.get(before.first) ?? new Set<number>();
        down.add(pending.from);
        leavesDown.set(before.first, down);
      }
      ({ first, replay, pending, pendingMode, reopened, startFacts } = before);
      store.count = before.count;
      want = windowLines;
      continue;
    }
    // The items the replay opened again keep their first lines for the windows behind this one.
    for (const opener of reopened) openers.set(opener.origin, opener);
    const tokens = tokensRead.tokens;
    // The window's lines from its second on: what stands across each, and whether the parser read it as lazy.
    const states = lineStates(text, lineStarts, first, last, tokens);
    const lineIndexIn = (at: number): number => {
      let lo = first;
      let hi = last - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (lineStarts[mid] <= at) lo = mid;
        else hi = mid - 1;
      }
      return lo;
    };
    const lazyRaw = lazyAsRead(tokensRead.lazy);
    const lazyLine = (index: number): boolean => lazyRaw(index) && lazyAsMarked(text, lineStarts[index], states[index - first]);
    // Behind indented code and blank lines the parser still holds the code: the next line interrupts it.
    const behindIndentedCode = indentedCodeBehind(text, lineStarts, first, last, tokens);
    checkFirst = first;
    checkLast = last;
    checkTokens = tokens;
    checkDefinitions = tokensRead.definitions;
    checkStates = states;
    checkLazy = lazyLine;
    checkBehind = behindIndentedCode;
    // A line that opens a container right behind a paragraph the parser reads as interrupting it: a reading that begins
    // there does not (a table's header on it is text there and a table here). A new item of an open list is none such.
    const interrupting = (index: number): boolean => {
      const state = states[index - first];
      // The parser sets the mark only where the line goes on with every container of the line before.
      return state.paragraphBefore && state.opensContainer && !state.itemOfOpen && !state.closesContainer;
    };
    // A paragraph that begins right behind a line that is not blank, nothing open across its first line: the parser
    // took that line into the content of the line before (`[d]: D.md`, then `-`: a paragraph `-` and its next line), and
    // read alone from there it may begin something else (an empty item, its next line indented code; round eight).
    const paragraphBegins = new Map<number, Token>();
    for (const token of tokens) {
      // A setext heading is a paragraph its underline ends: a window that does not reach the underline reads the paragraph.
      if (token.type !== "content" && token.type !== "setextHeading") continue;
      const index = lineIndexIn(token.from);
      if (index > first && !isBlankLine(text.slice(lineStarts[index - 1], lineEndOf(index - 1)))) paragraphBegins.set(index, token);
    }
    const readAlone = new Map<number, boolean>();
    const beginsOtherwiseAlone = (index: number): boolean => {
      const paragraph = paragraphBegins.get(index);
      if (!paragraph) return false;
      let alone = readAlone.get(index);
      if (alone === undefined) readAlone.set(index, (alone = paragraphAlone(paragraph)));
      return !alone;
    };
    const cleanAt = (index: number, containers: boolean): boolean => {
      // A line that begins with U+FEFF: read from there, the parser takes it for a byte order mark and drops it.
      if (text.charCodeAt(lineStarts[index]) === 0xfeff) return false;
      // A line that is only a block id (`^id`) names the block in front of it (`noteSource.ts`, Obsidian's rule): a
      // reading that begins there, or ends in front of it, does not hold that block, and the id names nothing — "copy
      // block link" then wrote a second id, and the first one named an empty paragraph (review of L14, round eight).
      if (standaloneBlockId(text, lineStarts[index], lineEndOf(index))) return false;
      const state = states[index - first];
      if (lazyLine(index) || behindIndentedCode[index - first] || interrupting(index)) return false;
      if (state.leaves.length > 0) return false;
      if (beginsOtherwiseAlone(index)) return false;
      if (!containers) return state.quotes + state.lists + state.footnotes === 0;
      // A quote open across the line that its own markers do not open again: the parser holds it open across a line it
      // marks lazy and puts the block that line begins into it (`> a`, then `</pre>`: html in the quote, ended with it).
      // Read alone from the line, that block runs on into the lines behind it (review of L14, round eight).
      if (state.markers < state.quotes) return false;
      return state.footnotes === 0 && state.lists <= 1 && (state.lists === 0 || (state.itemOfOpen && !state.listBeginsHere));
    };
    // A block of the note's top level begins on the line (`LINE_TOP_BEGINS`).
    const topAt = (index: number): boolean => {
      const state = states[index - first];
      if (state.leaves.length > 0 || state.quotes + state.lists + state.footnotes > 0 || lazyLine(index)) return false;
      return !isBlankLine(text.slice(lineStarts[index], lineEndOf(index)));
    };
    /**
     * The replay of the paragraph `leaf` open across the line `index`, and where the paragraph then stands in its
     * definitions (`TEXT`, `DEFINITIONS`). A paragraph whose text begins with `[` may begin with reference
     * definitions, and what a later line makes of it hangs on them: an underline makes a heading only of text. Its
     * first line alone does not stand where the paragraph stands at the cut — `[a` of `[a\nb]: c` is text alone, and
     * `[a]: b` alone is a definition where the note has text behind it — and a definition over several lines, its
     * label or its title, is decided only where it ends: the title of `[a]: b` on the next line, open across ten
     * thousand lines, makes them one definition if it closes and text if it does not (`blockstufe-definition-ueber-
     * schnitt`, F1 of the review of `blockstufe-fenster-609601`: in windows a setext heading the note did not have,
     * and the journal over its budget wrote an entry behind the first of two). So such a paragraph is cut only where
     * the window proves where it stands, whatever the lines behind the window hold, and is replayed with a line of its
     * own in that state:
     * - behind definitions only, the last of them ending on the line before and the line not one that may open its
     *   title: `[x]: y` — the line begins what it begins behind any definition;
     * - behind text: `x`, where the text began on a line no definition and no title may begin on (the paragraph's
     *   first line itself where nothing stands in front of it: read alone, it is the text it is in the note).
     * Never within a definition the window read across the line, nor where a definition or a title may begin on the
     * text's first line: the window grows over it instead, and where no window holds it the reading ends there,
     * its rest unread and said so (`readTo`).
     */
    const contentReplay = (leaf: Token, index: number, own: string): { replay: string; mode: number } | null => {
      if (text.charCodeAt(blanksAfter(text, leaf.from)) !== 0x5b) return { replay: own, mode: TEXT };
      const at = lineStarts[index];
      const definitions = tokensRead.definitions;
      if (definitions.some((definition) => definition.from < at && definition.to > at)) return null;
      const prefix = text.slice(lineStartOf(text, leaf.from), leaf.from);
      const opensHere = leaf.from >= start;
      if (!opensHere && pendingMode === TEXT) return { replay: `${prefix}x\n`, mode: TEXT };
      // The window's lines of the paragraph in front of the cut: definitions from its first line on, then text.
      let line = opensHere ? lineIndexIn(leaf.from) : first;
      let defined = !opensHere;
      const before = definitions.filter((definition) => definition.from >= Math.max(leaf.from, start) && definition.from < at).sort((a, b) => a.from - b.from);
      for (const definition of before) {
        // A definition behind text the parser does not read: the window is not read as the note.
        if (lineIndexIn(definition.from) !== line) return null;
        line = lineIndexIn(definition.to) + 1;
        defined = true;
      }
      if (line === index) {
        if (mayOpenTitle(text, contentStartOf(text, at))) return null;
        return { replay: `${prefix}[x]: y\n`, mode: DEFINITIONS };
      }
      const textAt = opensHere && line === lineIndexIn(leaf.from) ? blanksAfter(text, leaf.from) : contentStartOf(text, lineStarts[line]);
      if (defined && mayOpenTitle(text, textAt)) return null;
      if (text.charCodeAt(textAt) === 0x5b && !definitionFailsOnItsLine(text, textAt)) return null;
      return { replay: defined ? `${prefix}x\n` : own, mode: TEXT };
    };
    let cut = -1;
    let leaf: Token | null = null;
    let next = "";
    let nextMode = TEXT;
    let opened: Opener[] = [];
    if (!whole) {
      windowRejected = 0;
      for (let index = last - 4; index > first && cut < 0 && windowRejected < REJECTIONS_A_WINDOW; index--) {
        if (turnedDown?.has(index)) continue;
        const at = lineStarts[index];
        if (cleanAt(index, true)) {
          if (!agrees(index, "", [], null)) continue;
          cut = index;
          break;
        }
        const state = states[index - first];
        const lineText = text.slice(at, lineEndOf(index));
        // A line the parser reads as interrupting reads otherwise behind a replay, whose blank line it interrupts nothing behind.
        if (isBlankLine(lineText) || state.leaves.length > 1 || behindIndentedCode[index - first] || interrupting(index)) continue;
        const open = state.leaves[0];
        if (open && leafDown?.has(open.from)) continue;
        // A lazy line goes on with the paragraph it continues, which a replay opens again; nothing else may start there.
        if (lazyLine(index) && open?.type !== "content") continue;
        if (!open && state.lists + state.footnotes === 0) continue;
        // A quote open across the line that its own markers do not open again: no replay opens it either.
        if (!open && state.markers < state.quotes) continue;
        // A table goes on behind its delimiter row. A paragraph whose first line interrupted another block, or stood behind
        // indented code, is read so again only where the parser reads that line alone as a paragraph as well (`2) x` is
        // text there and an item alone).
        if (open?.type === "table" && lineStartOf(text, at - 1) <= lineStartOf(text, lineStartOf(text, open.from) + lineOf(text, open.from).length)) continue;
        if (open?.type === "content" && open.from >= start && (interrupting(lineIndexIn(open.from)) || behindIndentedCode[lineIndexIn(open.from) - first]) && !paragraphAlone(open)) continue;
        const leafOwn = open ? leafReplay(text, open, at, state.quotes) : "";
        if (leafOwn === null) continue;
        const ownRead = open?.type === "content" ? contentReplay(open, index, leafOwn) : { replay: leafOwn, mode: TEXT };
        if (ownRead === null) continue;
        const own = ownRead.replay;
        let plan: { replay: string; opened: Opener[] } | null = { replay: "", opened: [] };
        if (state.lists + state.footnotes > 0) {
          const spanning = tokens.filter((token) => CONTAINER_OF[token.type] !== undefined && token.from < at && token.to > at);
          plan = containerReplay(text, tokens, spanning, at, lineEndOf(index), openers, open ? lineStartOf(text, open.from) : -1);
          if (!plan) continue;
        }
        if (!agrees(index, plan.replay + own, plan.opened, open ?? null)) continue;
        cut = index;
        leaf = open ?? null;
        next = plan.replay + own;
        nextMode = ownRead.mode;
        opened = plan.opened;
      }
    }
    // In front of a line no reading holds, the window keeps what it read up to its last line where a block of the note
    // begins (what follows it may run on into that line), and the reading ends there.
    let endsHere = false;
    if (!whole && cut < 0 && tooLong) {
      for (let index = last - 1; index > first && cut < 0; index--) if (!turnedDown?.has(index) && cleanAt(index, false)) cut = index;
      endsHere = cut >= 0;
    }
    if (!whole && cut < 0) {
      // A window grows while growing may read further: up to the note's end and to what one reading may hold — at
      // either, a window as large as this one reads the same lines again (a note of 422 KB once regrew one window
      // without end, held by what one reading may hold). So a window grows at most log4 of its most lines a time.
      const wantMost = Math.max(lineStarts.length - first, Number.isFinite(most) ? Math.ceil((LINE_MOST_SHARE * most * WINDOW_LINES) / WINDOW_COST) : 0);
      if (cost < LINE_MOST_SHARE * most && !tooLong && want < wantMost) {
        stats.regrows++;
        want = Math.min(WINDOW_GROWTH * want, wantMost);
        continue;
      }
      // No window holds what stands open here: from this window's start the note is one part, its blocks unknown —
      // from where the leaf open across it begins, if one is (it is known to begin there, not where it ends).
      giveUp(start);
      break;
    }
    stats.windows++;
    if (leaf || next !== "") stats.replays++;
    taken.push({ first, replay, pending, pendingMode, reopened, startFacts, count: store.count });
    const until = whole ? last : cut;
    const untilAt = whole ? text.length : lineStarts[cut];
    // The leaves of the window up to its cut, and the facts of its lines.
    const kept = tokens.filter((token) => token.from < untilAt && token !== leaf && (LEAF_OF[token.type] !== undefined || token.type === "listItemPrefix")).sort((a, b) => a.from - b.from);
    for (const token of kept) push(token.type === "listItemPrefix" ? ITEM_START : LEAF_OF[token.type], token.from, token.to);
    lineFacts[first] = startFacts;
    for (let index = first + 1; index < until; index++) {
      lineFacts[index] = (cleanAt(index, false) ? LINE_BLOCK_START : 0) | (cleanAt(index, true) ? LINE_PIECE_START : 0) | (topAt(index) ? LINE_TOP_BEGINS : 0);
    }
    if (whole) break;
    if (endsHere) {
      readTo = lineStarts[cut];
      for (let index = cut; index < lineStarts.length; index++) lineFacts[index] = LINE_UNKNOWN;
      break;
    }
    // The facts of the line the next window begins on, as this window read it: a cut by a replay is no clean line.
    startFacts = (cleanAt(cut, false) ? LINE_BLOCK_START : 0) | (cleanAt(cut, true) ? LINE_PIECE_START : 0) | (topAt(cut) ? LINE_TOP_BEGINS : 0);
    pending = leaf;
    pendingMode = nextMode;
    replay = next;
    reopened = opened;
    first = cut;
    want = windowLines;
  }
  // A leaf read across windows is kept where it ends: in text order of their starts, as the budget reads them.
  // At one start the outer first: a table before its header row.
  const sorted = Array.from({ length: store.count }, (_, k) => k).sort((a, b) => store.leaves[3 * a + 1] - store.leaves[3 * b + 1] || store.leaves[3 * b + 2] - store.leaves[3 * a + 2] || store.leaves[3 * a] - store.leaves[3 * b]);
  // Where definitions stand above the text a setext underline makes a heading, the parser keeps their content beside
  // the heading, from the heading's start: read whole it ends behind the last definition, in windows that do not hold
  // the underline elsewhere or nowhere (seed 270747 of the block stage search, round eight). The heading holds its
  // lines; such a leaf is not kept, read whole or in windows.
  const order = sorted.filter((k, i) => {
    if (store.leaves[3 * k] !== LEAF_PARAGRAPH || i === 0) return true;
    const outer = sorted[i - 1];
    return !(store.leaves[3 * outer] === LEAF_SETEXT_HEADING && store.leaves[3 * outer + 1] === store.leaves[3 * k + 1] && store.leaves[3 * outer + 2] >= store.leaves[3 * k + 2]);
  });
  const leaves = new Int32Array(3 * order.length);
  order.forEach((k, i) => leaves.set(store.leaves.subarray(3 * k, 3 * k + 3), 3 * i));
  return { leaves, count: order.length, lineFacts, readTo };
}

/** What stands across the start of each line `first + 1 .. last - 1` of a window, by difference over the tokens' lines. */
function lineStates(text: string, lineStarts: readonly number[], first: number, last: number, tokens: readonly Token[]): LineState[] {
  const states: LineState[] = Array.from({ length: last - first }, () => ({ leaves: [], quotes: 0, lists: 0, footnotes: 0, markers: 0, itemOfOpen: false, listBeginsHere: false, paragraphBefore: false, opensContainer: false, closesContainer: false }));
  // The line of a place in the window, by halving.
  const lineIndex = (at: number): number => {
    let lo = first;
    let hi = last - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= at) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  const quotes = new Int32Array(last - first + 1);
  const lists = new Int32Array(last - first + 1);
  const footnotes = new Int32Array(last - first + 1);
  const listsOf: Token[] = [];
  for (const token of tokens) {
    const container = CONTAINER_OF[token.type];
    if (token.type === "blockQuoteMarker") continue;
    if (token.type === "content" && token.to > lineStarts[first]) {
      const ends = lineIndex(Math.max(token.from, token.to - 1));
      if (ends + 1 < last) states[ends + 1 - first].paragraphBefore = true;
    }
    if (container !== undefined && token.from > lineStarts[first]) states[lineIndex(token.from) - first].opensContainer = true;
    if (container !== undefined && token.to < (last < lineStarts.length ? lineStarts[last] : text.length)) {
      const ends = lineIndex(Math.max(token.from, token.to - 1));
      // Open to the end of its last line, the next line does not go on with it. Ended within its last line — where an
      // item or a quote of that line begins, `> 4.` behind `> * 1. > 1.` — that line itself did not: it is the one that
      // does not go on with every container of the line before.
      const lineEnd = ends + 1 < lineStarts.length ? lineStarts[ends + 1] : text.length;
      const openToItsEnd = /^[ \t]*(?:\r\n|\r|\n)?$/.test(text.slice(token.to, lineEnd));
      const closing = openToItsEnd ? ends + 1 : token.from < lineStarts[ends] ? ends : -1;
      if (closing > first && closing < last) states[closing - first].closesContainer = true;
    }
    if (token.type === "listItemPrefix" || (container === undefined && !ACROSS.has(token.type))) continue;
    // The lines whose start the token stands across: behind the line it begins on, up to the one it ends on.
    const from = token.from < lineStarts[first] ? first : lineIndex(token.from) + 1;
    const to = token.to >= (last < lineStarts.length ? lineStarts[last] : text.length) ? last - 1 : lineIndex(Math.max(token.from, token.to - 1));
    if (container === LIST) listsOf.push(token);
    if (from > to) continue;
    if (container === undefined) {
      for (let index = from; index <= to; index++) {
        if (lineStarts[index] > token.from && lineStarts[index] < token.to) states[index - first].leaves.push(token);
      }
      continue;
    }
    const counts = container === QUOTE ? quotes : container === LIST ? lists : footnotes;
    counts[from - first]++;
    counts[to - first + 1]--;
  }
  let q = 0;
  let l = 0;
  let f = 0;
  for (let k = 0; k < last - first; k++) {
    q += quotes[k];
    l += lists[k];
    f += footnotes[k];
    states[k].quotes = q;
    states[k].lists = l;
    states[k].footnotes = f;
  }
  // The quote markers of a line in front of its first item marker: those go on with the quotes open across it; one
  // behind a new item's marker opens a quote of its own in that item.
  const firstItem = new Map<number, number>();
  for (const token of tokens) {
    if (token.type !== "listItemPrefix" || token.from < lineStarts[first]) continue;
    const index = lineIndex(token.from);
    firstItem.set(index, Math.min(firstItem.get(index) ?? Number.POSITIVE_INFINITY, token.from));
  }
  for (const token of tokens) {
    if (token.type !== "blockQuoteMarker" || token.from < lineStarts[first]) continue;
    const index = lineIndex(token.from);
    if (token.from < (firstItem.get(index) ?? Number.POSITIVE_INFINITY)) states[index - first].markers++;
  }
  // The item a line begins: of a list open across the line, or of one that begins on it.
  for (const token of tokens) {
    if (token.type !== "listItemPrefix" || token.from < lineStarts[first]) continue;
    const index = lineIndex(token.from);
    let best: Token | undefined;
    for (const list of listsOf) if (list.from <= token.from && list.to > token.from && (!best || list.from >= best.from)) best = list;
    if (best && best.from < lineStarts[index]) states[index - first].itemOfOpen = true;
    if (best && best.from >= lineStarts[index]) states[index - first].listBeginsHere = states[index - first].listBeginsHere || states[index - first].lists > 0;
  }
  return states;
}

/** Per line of a window: whether it stands behind a line of indented code with only blank lines between, or is one of those blank lines. */
function indentedCodeBehind(text: string, lineStarts: readonly number[], first: number, last: number, tokens: readonly Token[]): Uint8Array {
  const behind = new Uint8Array(last - first);
  const ends = tokens.filter((token) => token.type === "codeIndented").map((token) => token.to);
  if (ends.length === 0) return behind;
  ends.sort((a, b) => a - b);
  let e = 0;
  let open = false;
  for (let index = first; index < last; index++) {
    const at = lineStarts[index];
    while (e < ends.length && ends[e] <= at) {
      open = true;
      e++;
    }
    const line = text.slice(at, index + 1 < lineStarts.length ? lineStarts[index + 1] : text.length);
    // The blank lines behind it, and the first line that is none: the parser holds the code across them.
    if (open) behind[index - first] = 1;
    if (!isBlankLine(line)) open = false;
  }
  return behind;
}
