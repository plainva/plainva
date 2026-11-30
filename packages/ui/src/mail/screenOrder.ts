import { ARABIC_NUMBER_RANGES, EUROPEAN_NUMBER_RANGES, LEFT_TO_RIGHT_RANGES, RIGHT_TO_LEFT_RANGES } from "./bidiClasses";

/**
 * The assistant reads a word as it stands on screen, or not at all (B7, reviews B7-9 and B7-11; the rule for the whole
 * class): measured or proven, never extrapolated from a sample. Two things are checked, and what fails either is left
 * out.
 *
 * **(A) The assistant's word.** What stands together without a separator in the text the assistant gets — across
 * texts and elements, whatever gap lies between its characters on screen — is one word. The walk that makes that text
 * says where its words begin and end (`ScreenWords`, from `visibleDocumentOf` itself, never from a second list of
 * separators): a cell, a paragraph or a list item ends a word, an inline element does not. A word is read only where
 * its characters, each kind for itself, stand in reading order: of two characters that follow each other in the word,
 * the later stands after the earlier — to the right for letters written left to right and for the digits of one
 * number, to the left for letters written right to left — where their boxes overlap by at least `WORD_LINE_SHARE` of
 * the smaller height (one line), or lower than the earlier (the next line: a word that wraps). A later letter higher
 * than the earlier, off its line, is out of order: superscript and subscript by turns.
 *
 * **(B) The unit on screen.** What stands together on one line without an empty gap — narrower than `GAP_EM` of the
 * smaller characters — is one unit, also where the assistant's text divides it (cells, elements). Every character that
 * is drawn belongs to a unit: letters, digits, punctuation, symbols, emoji. A dot, a dash or an emoji between two
 * letters is ink, not a gap, and joins them. Within a unit, the letters of each direction must stand in reading order
 * in the order of the text, and so must the digits of one number on screen — two digits with no drawn character between
 * them in the text, digits of two cells side by side among them; where they do not, every word with a character in that
 * unit is left out — only those.
 *
 * **What a character is** comes from its Bidi_Class alone (`bidiClasses.ts`, from the Unicode data with its defaults
 * for unassigned code points): L is written left to right, R and AL right to left, EN and AN are digits; every other
 * class is compared with nothing (but drawn, it joins a unit). Circled letters, roman numerals, Thai digits and the
 * Armenian apostrophe are L, as the engines treat them. Digits are compared only within one number: digits that follow
 * each other in a word with no drawn character between them. A date the bidirectional algorithm draws `01-12-2026` in
 * an Arabic sentence reads `2026-12-01` from right to left, as it is written, and is read.
 *
 * **Proven, so measured as a whole: a one-way text.** A text node whose strong characters all run one way is drawn,
 * between its first and its last letter, in the order of the text. That holds when:
 *   1. its strong characters are all of one class — L, or R and AL: characters of the other would make runs of their
 *      own, and the order of the runs could put the text's own letters out of order around them (an Armenian
 *      apostrophe between Hebrew letters turns the word around in a paragraph written left to right);
 *   2. it holds no embedding, override or isolate (U+202A–U+202E, U+2066–U+2069): each starts a run of its own;
 *   3. if its letters run left to right, no Arabic digit (Bidi_Class AN): in a right-to-left paragraph such a number
 *      lies between two runs of the text's letters, and those runs swap places around it;
 *   4. nothing overrides the direction around it: no ancestor drawn with `unicode-bidi: …override` (a `<bdo>`), and no
 *      U+202D or U+202E anywhere in the text of its paragraph — an override opened earlier reaches into later texts.
 * A text with digits and no letter is not one-way: the order of its numbers hangs on the paragraph. Of a one-way text,
 * the words that lie wholly inside it are in order (A); a word it shares with the text before or after is measured
 * character by character. Its boxes (one per line or run) are pieces of units of their own (B), and the digits at its
 * edges are measured as well: a number there can stand together with one of the next text, as in cells of a table. A
 * unit where its boxes stand out of order with another text's pieces has those texts measured character by character
 * before anything is left out. Any other text is measured character by character.
 *
 * What a clipping box cuts away is on no screen and stands together with nothing.
 *
 * **Not covered, said plainly (the order of words, the maintainer's decision (a), as on `main`):** pieces divided both
 * by an empty gap on screen and by a separator in the assistant's text are read in the order of the text, whatever
 * order they stand in on screen. So single letters with a gap and a separator between each of them — a no-break or a
 * thin space, cells with spacing — can stand in another order than they are read; whole words likewise.
 */

/** An empty gap: narrower than this share of the smaller of two characters' size, two boxes stand together (B). */
export const GAP_EM = 0.12;
/**
 * Why 0.12 em (measured 29.11. in Playwright's Chromium and WebKit, the reader's sheet, 12, 14 and 16 px): boxes of
 * touching characters lie 0 px apart in Chromium and overlap by 1 px in WebKit, which rounds them to whole pixels; a
 * space or a no-break space leaves 3.2–4.2 px in Chromium and 2–4 px in WebKit, a six-per-em space 2.3 and 2 px, a thin
 * space 2.0–2.7 and 1–2 px, a hair space 1.2–1.6 and 0–1 px, a character without width nothing. 0.12 em — 1.44, 1.68 and
 * 1.92 px — lies above every hair space and below every space and six-per-em space in both engines; a thin space falls
 * on either side in WebKit, by its rounding.
 */
/** Two characters of one word stand on one line where their boxes overlap by at least this share of the smaller (A). */
export const WORD_LINE_SHARE = 0.5;
/**
 * Why a half (measured 30.11. in Playwright's Chromium and WebKit, the reader's sheet, alike in both): the glyph boxes of
 * two lines set solid (`line-height: 1`) overlap by 26 % of their height, at `line-height: 0.9` by 34 % — a long word
 * that wraps there goes on to the next line, lower; a letter in `<sub>` and one in `<sup>` overlap by 37 %, so they are
 * not one line — but the later is higher than the earlier, or lower and the next higher again, which is out of order;
 * a letter lifted by `vertical-align: super` and a plain one overlap by 70 %, one line, compared side by side.
 */
/** Two pieces stand on one line of a unit where their boxes overlap by at least this share of the smaller (B). */
const UNIT_LINE_SHARE = 0.5;
/** How far a later letter's middle may lie behind an earlier one's and still stand after it: kerning, not a letter. */
const MIDDLE_SLACK_PX = 0.5;
/** How much two whole boxes may run into each other and still stand in order: anti-aliasing and kerning, not a letter. */
const ORDER_SLACK_PX = 1;

/** A box in the frame's document, in CSS pixels. */
export interface ScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** A text of the frame as the pass has it: the node and its boxes. */
export interface ScreenText {
  text: Text;
  lines: readonly ScreenBox[];
}

/**
 * How the walk joins the texts into the assistant's words: `shown[k]` whether text `k` stands in the assistant's text
 * at all, `next[k]` the text whose first character follows text `k`'s last in the same word, or -1.
 */
export interface ScreenWords {
  shown: readonly boolean[];
  next: readonly number[];
}

type Side = "ltr" | "rtl";
type Kind = Side | "digit";

function inRanges(ranges: readonly number[], cp: number): boolean {
  let lo = 0;
  let hi = ranges.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < ranges[mid * 2]!) hi = mid - 1;
    else if (cp > ranges[mid * 2 + 1]!) lo = mid + 1;
    else return true;
  }
  return false;
}

/** Embeddings, overrides and isolates (condition 2). */
const DIRECTION_CONTROL = /[\u202A-\u202E\u2066-\u2069]/;
const OVERRIDE = /[\u202D\u202E]/;
const FORMAT = /\p{Cf}/u;
/**
 * The one definition of what divides the assistant's words (review B7-12, rule 1): the characters of Unicode's
 * White_Space, as a character class for a regular expression. Not JavaScript's own white space class, which adds U+FEFF —
 * a character the walk glues words across. Every decision on word boundaries in the pass, and on "this text holds no word", takes it
 * (`mailVisibilityGuards.test.ts` keeps JavaScript's white space classes and trimming out of these files).
 */
export const WHITE_SPACE_CLASS = "\\t\\n\\v\\f\\r \\u0085\\u00A0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000";
const WHITE = new RegExp(`[${WHITE_SPACE_CLASS}]`);
const ONLY_WHITE = new RegExp(`^[${WHITE_SPACE_CLASS}]*$`);

/** Whether a character is written right to left (Bidi_Class R or AL). */
export function writtenRightToLeft(ch: string): boolean {
  return inRanges(RIGHT_TO_LEFT_RANGES, ch.codePointAt(0)!);
}

/** What a character counts as on screen, by its Bidi_Class: L, R/AL, a digit (EN, AN), or nothing compared. */
export function screenKind(ch: string): Kind | null {
  const cp = ch.codePointAt(0)!;
  if (inRanges(EUROPEAN_NUMBER_RANGES, cp) || inRanges(ARABIC_NUMBER_RANGES, cp)) return "digit";
  if (inRanges(RIGHT_TO_LEFT_RANGES, cp)) return "rtl";
  if (inRanges(LEFT_TO_RIGHT_RANGES, cp)) return "ltr";
  return null;
}

/** Whether a character divides the assistant's words (White_Space). */
export function separatesWords(ch: string): boolean {
  return WHITE.test(ch);
}

/** Whether a text holds nothing but what divides words (White_Space): no word of it, for the walk or the measurement. */
export function onlyWhiteSpace(data: string): boolean {
  return ONLY_WHITE.test(data);
}

/** The one class of a text's strong characters, if it is one-way in itself (conditions 1–3); "none" without any. */
export function oneWaySide(data: string): Side | null | "none" {
  if (DIRECTION_CONTROL.test(data)) return null;
  let side: Side | null = null;
  /** A strong character that is no mark (LRM, RLM, ALM): a letter or another visible character of class L, R or AL. */
  let letter = false;
  let arabicDigit = false;
  for (const ch of data) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) {
      // The common case without a table: ASCII letters are L, its digits EN, the rest neutral.
      if ((cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a)) {
        if (side === "rtl") return null;
        side = "ltr";
        letter = true;
      }
      continue;
    }
    if (cp !== 0x200e && cp !== 0x200f && cp !== 0x061c && screenKind(ch) !== null && screenKind(ch) !== "digit") letter = true;
    if (inRanges(ARABIC_NUMBER_RANGES, cp)) arabicDigit = true;
    else if (inRanges(RIGHT_TO_LEFT_RANGES, cp)) {
      if (side === "ltr") return null;
      side = "rtl";
    } else if (inRanges(LEFT_TO_RIGHT_RANGES, cp)) {
      if (side === "rtl") return null;
      side = "ltr";
    }
  }
  if (side === "ltr" && arabicDigit) return null;
  // Digits without a letter: the order of its numbers hangs on the paragraph, and each may meet the next text's (B). An
  // invisible mark is no letter (review B7-12, rule 3): `12&#x200F;34` alone is not one-way.
  if (!letter && (arabicDigit || hasDigit(data))) return null;
  return side ?? "none";
}

function hasDigit(data: string): boolean {
  for (const ch of data) if (screenKind(ch) === "digit") return true;
  return false;
}

/** Whether a stretch of a text holds a digit (EN, AN), by code point. */
function hasDigitIn(data: string, from: number, to: number): boolean {
  for (let at = from; at < to; ) {
    const cp = data.codePointAt(at)!;
    if (screenKind(String.fromCodePoint(cp)) === "digit") return true;
    at += cp > 0xffff ? 2 : 1;
  }
  return false;
}

/** The length of the digit (EN, AN) that starts at `at`, by code point, or 0 — also outside the text (a text of white space alone). */
function digitAt(data: string, at: number): number {
  if (at < 0 || at >= data.length) return 0;
  const cp = data.codePointAt(at)!;
  return screenKind(String.fromCodePoint(cp)) === "digit" ? (cp > 0xffff ? 2 : 1) : 0;
}

/** The length of the digit that ends at `end`, by code point, or 0. */
function digitBefore(data: string, end: number): number {
  const low = data.charCodeAt(end - 1);
  const pair = end >= 2 && low >= 0xdc00 && low <= 0xdfff && data.charCodeAt(end - 2) >= 0xd800 && data.charCodeAt(end - 2) <= 0xdbff;
  return digitAt(data, pair ? end - 2 : end - 1) === (pair ? 2 : 1) ? (pair ? 2 : 1) : 0;
}

/** The digits at the start and at the end of a text, past white space and format characters (B). */
function edgeDigits(data: string): { lead: [number, number] | null; tail: [number, number] | null } {
  let from = 0;
  while (from < data.length && (WHITE.test(data[from]!) || FORMAT.test(data[from]!))) from++;
  let to = from;
  for (let n = digitAt(data, to); to < data.length && n > 0; n = to < data.length ? digitAt(data, to) : 0) to += n;
  let end = data.length;
  while (end > to && (WHITE.test(data[end - 1]!) || FORMAT.test(data[end - 1]!))) end--;
  let start = end;
  for (let n = digitBefore(data, start); start > to && n > 0; n = start > to ? digitBefore(data, start) : 0) start -= n;
  return { lead: to > from ? [from, to] : null, tail: end > start ? [start, end] : null };
}

/** The runs of digits of a text from `from` on (B, review B7-12, rule 3: in a text written right to left, every one). */
function digitRuns(data: string, from: number): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  for (let at = from; at < data.length; ) {
    let n = digitAt(data, at);
    if (!n) {
      at += data.codePointAt(at)! > 0xffff ? 2 : 1;
      continue;
    }
    const start = at;
    while (n > 0) {
      at += n;
      n = at < data.length ? digitAt(data, at) : 0;
    }
    runs.push([start, at]);
  }
  return runs;
}

/** Whether nothing drawn stands between two characters of one text: only white space and format characters (B). */
function nothingDrawnBetween(data: string, from: number, to: number): boolean {
  for (let at = from; at < to; at++) if (!WHITE.test(data[at]!) && !FORMAT.test(data[at]!)) return false;
  return true;
}

function paragraphOf(text: Text, win: Window, known: Map<Element, Element>): Element | null {
  const parent = text.parentElement;
  if (!parent) return null;
  const hit = known.get(parent);
  if (hit) return hit;
  let at: Element = parent;
  while (at.parentElement) {
    const display = win.getComputedStyle(at).display;
    if (!(display === "inline" || display === "contents" || display.startsWith("ruby"))) break;
    at = at.parentElement;
  }
  known.set(parent, at);
  return at;
}

function overriddenAround(text: Text, win: Window, known: Map<Element, boolean>): boolean {
  const chain: Element[] = [];
  let answer = false;
  for (let at = text.parentElement; at; at = at.parentElement) {
    const hit = known.get(at);
    if (hit !== undefined) {
      answer = hit;
      break;
    }
    chain.push(at);
    if (at.localName === "bdo" || /override/.test(win.getComputedStyle(at).unicodeBidi)) {
      answer = true;
      break;
    }
  }
  // Each element on the way down knows its answer now: it is that of the first one asked above it.
  for (const element of chain) known.set(element, answer);
  return answer;
}

/** The first box of a character that has one: any width, so a letter narrowed by negative letter-spacing is still placed. */
function firstBox(range: Range, win: Window): ScreenBox | null {
  for (const r of Array.from(range.getClientRects())) {
    if (r.width > 0 && r.height > 0) return { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
  }
  return null;
}

/** Union–find over piece indexes. */
class Groups {
  private readonly up: Int32Array;
  constructor(n: number) {
    this.up = new Int32Array(n);
    for (let i = 0; i < n; i++) this.up[i] = i;
  }
  root(i: number): number {
    while (this.up[i] !== i) {
      this.up[i] = this.up[this.up[i]!]!;
      i = this.up[i]!;
    }
    return i;
  }
  join(a: number, b: number): void {
    const x = this.root(a);
    const y = this.root(b);
    if (x !== y) this.up[Math.max(x, y)] = Math.min(x, y);
  }
}

const CELL = 64;

const overlapOf = (a: ScreenBox, b: ScreenBox) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
const heightOf = (a: ScreenBox, b: ScreenBox) => Math.min(a.bottom - a.top, b.bottom - b.top);
const middleX = (a: ScreenBox) => (a.left + a.right) / 2;
const middleY = (a: ScreenBox) => (a.top + a.bottom) / 2;

/** Whether `later` stands after `earlier` in the reading of `kind`, by their middles (one line). */
function afterOnLine(earlier: ScreenBox, later: ScreenBox, kind: Kind): boolean {
  return kind === "rtl" ? middleX(later) <= middleX(earlier) + MIDDLE_SLACK_PX : middleX(later) >= middleX(earlier) - MIDDLE_SLACK_PX;
}

/**
 * (A) Whether the later of two characters of one word stands after the earlier: on its line, after it; lower and on in
 * the reading; or lower and back at the start of a line where the flow of the text breaks between them (review B7-12,
 * rule 2). Lower and back without such a break — a stair of inline blocks, floats or cells — is out of order, however
 * low it stands, and so is a later character higher than the earlier, off its line.
 */
function readOnAfter(earlier: Piece, later: Piece, kind: Kind, breaksBetween: (earlier: Piece, later: Piece) => boolean): boolean {
  const [a, b] = [earlier.box, later.box];
  if (overlapOf(a, b) >= WORD_LINE_SHARE * heightOf(a, b)) return afterOnLine(a, b, kind);
  if (middleY(b) <= middleY(a)) return false;
  return afterOnLine(a, b, kind) || breaksBetween(earlier, later);
}

/** What lays a text out in lines: the box its lines are in, and the box of that box's flow it stands in as one piece. */
interface FlowLevel {
  /** The box whose lines hold it. */
  root: Element;
  /** What stands in those lines for it: the text itself (null), or an inline block around it. */
  atom: Element | null;
}

/** Displays laid out in the line of the box around them; `contents` adds no box. */
const INLINE_DISPLAY = new Set(["inline", "contents", "ruby", "ruby-base", "ruby-text"]);
/** Boxes that stand in the line of the box around them as one piece, with lines of their own inside. */
const INLINE_ATOM = new Set(["inline-block", "inline-flex", "inline-grid", "inline-table", "inline flow-root"]);

/**
 * The flows a text is laid out in, from its own lines outward (review B7-12, rule 2): its line box, and as long as that
 * box is an inline block standing in the lines of the box around it, those lines too. A float, a cell, a flex or grid
 * item or a block ends it: they stand in no line.
 */
function flowLevelsOf(text: Text, display: (el: Element) => { display: string; float: string }): FlowLevel[] {
  const levels: FlowLevel[] = [];
  let atom: Element | null = null;
  let el = text.parentElement;
  while (el) {
    const own = display(el);
    if (INLINE_DISPLAY.has(own.display) && own.float === "none") {
      el = el.parentElement;
      continue;
    }
    levels.push({ root: el, atom });
    if (!INLINE_ATOM.has(own.display) || own.float !== "none") break;
    atom = el;
    el = el.parentElement;
  }
  return levels;
}

/** A character drawn on screen, or a whole box of a one-way text. */
interface Piece {
  k: number;
  /** Where in its text (for a character). */
  at: number;
  end: number;
  kind: Kind | null;
  /** A box of a one-way text: its letters are all `kind`, in the text's order. */
  whole: boolean;
  box: ScreenBox;
  size: number;
}

/** (B) Whether `later` (later in the text) stands after `earlier`: a letter by its middle, a whole box wholly beyond. */
function inUnitOrder(earlier: Piece, later: Piece, kind: Kind): boolean {
  if (earlier.whole || later.whole) {
    return kind === "rtl" ? later.box.right <= earlier.box.left + ORDER_SLACK_PX : later.box.left >= earlier.box.right - ORDER_SLACK_PX;
  }
  return afterOnLine(earlier.box, later.box, kind);
}

/**
 * The part of the frame a text can show itself in: inside every box above it that clips (`overflow` other than visible),
 * null where nothing clips it. What a clip cuts away is on no screen and stands together with nothing (review B7-9: the
 * lines a preview box of `max-height` hides lay over the paragraph after it).
 */
function clipOf(text: Text, win: Window, known: Map<Element, ScreenBox | null | "none">): ScreenBox | null | "none" {
  const chain: Element[] = [];
  let clip: ScreenBox | null | "none" = "none";
  for (let at = text.parentElement; at && at !== at.ownerDocument.body; at = at.parentElement) {
    const hit = known.get(at);
    if (hit !== undefined) {
      clip = hit;
      break;
    }
    chain.push(at);
  }
  // From the outermost asked down: each element's clip is its parent's, cut by its own box where it clips.
  for (let n = chain.length - 1; n >= 0; n--) {
    const element = chain[n]!;
    const style = win.getComputedStyle(element);
    if (style.overflowX !== "visible" || style.overflowY !== "visible") {
      const r = element.getBoundingClientRect();
      const own = { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
      clip = clip === "none" ? own : clip === null ? null : cut(clip, own);
    }
    known.set(element, clip);
  }
  return clip;
}

function cut(a: ScreenBox, b: ScreenBox): ScreenBox | null {
  const box = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return box.right > box.left && box.bottom > box.top ? box : null;
}

/** One word of the assistant's text: its parts, each a stretch of one text, in the order of the text. */
type Word = Array<{ k: number; from: number; to: number }>;

/** The assistant's words over all texts (A), and per text its parts as [from, to, word] in order. */
function wordsOf(texts: readonly ScreenText[], words: ScreenWords): { list: Word[]; parts: Array<Array<[number, number, number]>> } {
  const list: Word[] = [];
  const parts: Array<Array<[number, number, number]>> = texts.map(() => []);
  const open = new Int32Array(texts.length).fill(-1);
  const before = new Int32Array(texts.length).fill(-1);
  for (let k = 0; k < texts.length; k++) {
    const next = words.next[k]!;
    if (next > k) before[next] = k;
  }
  for (let k = 0; k < texts.length; k++) {
    const data = texts[k]!.text.data;
    let at = 0;
    while (at < data.length) {
      while (at < data.length && WHITE.test(data[at]!)) at++;
      if (at >= data.length) break;
      let to = at;
      while (to < data.length && !WHITE.test(data[to]!)) to++;
      const carried = at === 0 && before[k]! >= 0 ? open[before[k]!]! : -1;
      const id = carried >= 0 ? carried : list.push([]) - 1;
      list[id]!.push({ k, from: at, to });
      parts[k]!.push([at, to, id]);
      if (to === data.length && words.next[k]! > k) open[k] = id;
      at = to;
    }
  }
  return { list, parts };
}

/** The word of text `k` that holds position `at` (its parts are in order), or -1. */
function wordAt(parts: ReadonlyArray<readonly [number, number, number]>, at: number): number {
  let lo = 0;
  let hi = parts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const [from, to, id] = parts[mid]!;
    if (at < from) hi = mid - 1;
    else if (at >= to) lo = mid + 1;
    else return id;
  }
  return -1;
}

/** Every drawn character of `text` between `from` and `to`, with its box as its clip lets it show. */
async function charactersOf(k: number, text: Text, from: number, to: number, doc: Document, win: Window, size: number, clip: ScreenBox | "none", step: () => Promise<void>): Promise<Piece[]> {
  const out: Piece[] = [];
  const range = doc.createRange();
  const data = text.data;
  let at = from;
  let seen = 0;
  while (at < to) {
    const cp = data.codePointAt(at)!;
    const length = cp > 0xffff ? 2 : 1;
    const ch = data.slice(at, at + length);
    if (!WHITE.test(ch)) {
      range.setStart(text, at);
      range.setEnd(text, at + length);
      const drawn = firstBox(range, win);
      const box = drawn && (clip === "none" ? drawn : cut(drawn, clip));
      // A character the engine draws without width — part of a ligature, a format character — has no place of its own.
      if (box) out.push({ k, at, end: at + length, kind: screenKind(ch), whole: false, box, size });
    }
    at += length;
    if (++seen % 64 === 0) await step();
  }
  return out;
}

/** Appends one by one: a spread of a text's every character overflows the stack (a word of 300,000 letters). */
function append(to: Piece[], from: readonly Piece[]): void {
  for (const piece of from) to.push(piece);
}

/** The first of a text's characters (in order) at or after `at`. */
function firstAtOrAfter(pieces: readonly Piece[], at: number): number {
  let lo = 0;
  let hi = pieces.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (pieces[mid]!.at < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** (A) Whether the characters of one word stand in reading order, each kind for itself; digits within one number. */
function wordInOrder(characters: readonly Piece[], breaksBetween: (earlier: Piece, later: Piece) => boolean): boolean {
  const last: Partial<Record<Kind, Piece>> = {};
  let digit: Piece | null = null;
  for (const piece of characters) {
    const kind = piece.kind;
    if (kind === "digit") {
      if (digit && !readOnAfter(digit, piece, "digit", breaksBetween)) return false;
      digit = piece;
      continue;
    }
    // A drawn character that is no digit ends a number.
    digit = null;
    if (!kind) continue;
    const before = last[kind];
    if (before && !readOnAfter(before, piece, kind, breaksBetween)) return false;
    last[kind] = piece;
  }
  return true;
}

/** (B) Joins the pieces that stand together on one line without an empty gap. */
async function unitsOf(pieces: readonly Piece[], step: () => Promise<void>): Promise<Groups> {
  const groups = new Groups(pieces.length);
  const cells = new Map<string, number[]>();
  for (let i = 0; i < pieces.length; i++) {
    const { box, size } = pieces[i]!;
    const reach = GAP_EM * size;
    const fromX = Math.floor((box.left - reach) / CELL);
    const toX = Math.floor((box.right + reach) / CELL);
    const fromY = Math.floor(box.top / CELL);
    const toY = Math.floor(box.bottom / CELL);
    for (let cx = fromX; cx <= toX; cx++) {
      for (let cy = fromY; cy <= toY; cy++) {
        const key = `${cx},${cy}`;
        let cell = cells.get(key);
        if (!cell) cells.set(key, (cell = []));
        for (const j of cell) {
          const other = pieces[j]!;
          if (overlapOf(box, other.box) < UNIT_LINE_SHARE * heightOf(box, other.box)) continue;
          const gap = Math.max(box.left, other.box.left) - Math.min(box.right, other.box.right);
          if (gap < GAP_EM * Math.min(size, other.size)) groups.join(i, j);
        }
        cell.push(i);
      }
    }
    if (i % 256 === 255) await step();
  }
  return groups;
}

/** (B) The units whose letters stand out of order, each as the list of its piece indexes. */
async function unitsOutOfOrder(pieces: readonly Piece[], groups: Groups, step: () => Promise<void>, textOf: (k: number) => string): Promise<number[][]> {
  const units = new Map<number, number[]>();
  for (let i = 0; i < pieces.length; i++) {
    const root = groups.root(i);
    let unit = units.get(root);
    if (!unit) units.set(root, (unit = []));
    unit.push(i);
  }
  const bad: number[][] = [];
  let n = 0;
  for (const unit of units.values()) {
    if (unit.length > 1) {
      let wrong = false;
      // Per direction, the pieces just before: one letter, or every box of the one-way text before.
      const last: Partial<Record<Side, Piece[]>> = {};
      for (const i of unit) {
        const piece = pieces[i]!;
        const kind = piece.kind;
        if (kind === "digit") {
          // A digit and the drawn character just before it in the text, a digit in the same unit: one number on screen.
          // Within one text the pieces need not be every character (the digits of a one-way text): nothing drawn may
          // stand between the two there.
          const before = pieces[i - 1];
          const oneNumber = before && before.kind === "digit" && !before.whole && (before.k !== piece.k || nothingDrawnBetween(textOf(piece.k), before.end, piece.at));
          if (oneNumber && groups.root(i - 1) === groups.root(i) && !inUnitOrder(before, piece, "digit")) wrong = true;
          if (wrong) break;
          continue;
        }
        if (kind !== "ltr" && kind !== "rtl") continue;
        const before = last[kind];
        // Two boxes of one one-way text stand in order by the proof.
        if (before && before[0]!.whole && piece.whole && before[0]!.k === piece.k) {
          before.push(piece);
          continue;
        }
        if (before && before.some((earlier) => !inUnitOrder(earlier, piece, kind))) wrong = true;
        last[kind] = [piece];
        if (wrong) break;
      }
      if (wrong) bad.push(unit);
    }
    if (++n % 256 === 0) await step();
  }
  return bad;
}

/**
 * The words of the texts that stand on screen out of reading order, per text (index into `texts`), as ranges of the
 * text's own characters. `words` says how the walk joins the texts into the assistant's words; without it, every two
 * texts that follow each other without white space at their edges count as one word (more is measured, never less).
 * `step` gives the interface its turn and asks for a stop.
 */
export async function wordsOutOfOrder(texts: readonly ScreenText[], doc: Document, win: Window, step: () => Promise<void>, words?: ScreenWords): Promise<Map<number, Array<[number, number]>>> {
  const joined = words ?? {
    shown: texts.map(() => true),
    next: texts.map((t, k) => {
      const following = texts[k + 1]?.text.data;
      const data = t.text.data;
      return following && !WHITE.test(data[data.length - 1]!) && !WHITE.test(following[0]!) ? k + 1 : -1;
    }),
  };
  const paragraphs = new Map<Element, Element>();
  const overrides = new Map<Element, boolean>();
  const paragraphOverrides = new Map<Element, boolean>();
  const sizeOf = new Map<Element, number>();
  const sizes: number[] = [];
  const clipped = new Map<Element, ScreenBox | null | "none">();
  const clips: Array<ScreenBox | null | "none"> = [];
  const whole: Array<Side | "none" | null> = [];
  for (let k = 0; k < texts.length; k++) {
    const { text } = texts[k]!;
    const parent = text.parentElement;
    let size = parent ? sizeOf.get(parent) : 16;
    if (size === undefined && parent) sizeOf.set(parent, (size = parseFloat(win.getComputedStyle(parent).fontSize) || 16));
    sizes.push(size ?? 16);
    clips.push(clipOf(text, win, clipped));
    let side = oneWaySide(text.data);
    if (side && overriddenAround(text, win, overrides)) side = null;
    if (side) {
      const paragraph = paragraphOf(text, win, paragraphs);
      if (paragraph) {
        let over = paragraphOverrides.get(paragraph);
        if (over === undefined) paragraphOverrides.set(paragraph, (over = OVERRIDE.test(paragraph.textContent ?? "")));
        if (over) side = null;
      }
    }
    whole.push(side);
    await step();
  }
  const { list, parts } = wordsOf(texts, joined);
  // Each text's characters, measured once where they are needed: every one of a text that is not one-way.
  const measured = new Map<number, Piece[]>();
  const charactersIn = async (k: number): Promise<Piece[]> => {
    let known = measured.get(k);
    if (!known) {
      const clip = clips[k]!;
      const text = texts[k]!.text;
      measured.set(k, (known = clip === null ? [] : await charactersOf(k, text, 0, text.data.length, doc, win, sizes[k]!, clip, step)));
    }
    return known;
  };
  const hidden = new Map<number, Array<[number, number]>>();
  const hide = (k: number, from: number, to: number) => {
    let list = hidden.get(k);
    if (!list) hidden.set(k, (list = []));
    const previous = list[list.length - 1];
    if (previous && from >= previous[0] && to <= previous[1]) return;
    list.push([from, to]);
  };
  const left = new Set<number>();
  const leaveOut = (id: number) => {
    if (left.has(id)) return;
    left.add(id);
    for (const part of list[id]!) hide(part.k, part.from, part.to);
  };
  // (A) Where the flow of the text breaks between two characters of a word (review B7-12, rule 2): in the innermost lines
  // both stand in, the two pieces that stand for them there — themselves, or the inline blocks around them — lie on
  // different lines. Asked only for a later character lower than the earlier and back against the reading.
  const styles = new Map<Element, { display: string; float: string }>();
  const display = (el: Element) => {
    let known = styles.get(el);
    if (!known) {
      const computed = win.getComputedStyle(el);
      styles.set(el, (known = { display: computed.display, float: computed.float }));
    }
    return known;
  };
  const levels = new Map<number, FlowLevel[]>();
  const levelsOf = (k: number) => {
    let known = levels.get(k);
    if (!known) levels.set(k, (known = flowLevelsOf(texts[k]!.text, display)));
    return known;
  };
  const boxOf = (el: Element): ScreenBox => {
    const r = el.getBoundingClientRect();
    return { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
  };
  const breaksBetween = (earlier: Piece, later: Piece): boolean => {
    const theirs = levelsOf(later.k);
    for (const own of levelsOf(earlier.k)) {
      const shared = theirs.find((level) => level.root === own.root);
      if (!shared) continue;
      const a = own.atom ? boxOf(own.atom) : earlier.box;
      const b = shared.atom ? boxOf(shared.atom) : later.box;
      return overlapOf(a, b) < WORD_LINE_SHARE * heightOf(a, b) && middleY(b) > middleY(a);
    }
    return false;
  };
  // (A) Every word of the assistant's text that is not proven in order: in more than one text, or in a text measured
  // character by character.
  for (let id = 0; id < list.length; id++) {
    const word = list[id]!;
    // A word wholly inside a one-way text is in order by the proof — its letters. The proof does not cover digits in a
    // text written right to left (review B7-12, rule 3): `9&#x200F;8&#x200F;7` stands there as 789.
    if (word.length === 1 && whole[word[0]!.k] && !(whole[word[0]!.k] === "rtl" && hasDigitIn(texts[word[0]!.k]!.text.data, word[0]!.from, word[0]!.to))) continue;
    if (!word.some((part) => joined.shown[part.k])) continue;
    const characters: Piece[] = [];
    for (const part of word) {
      if (whole[part.k]) {
        const clip = clips[part.k]!;
        if (clip !== null) append(characters, await charactersOf(part.k, texts[part.k]!.text, part.from, part.to, doc, win, sizes[part.k]!, clip, step));
      } else {
        const all = await charactersIn(part.k);
        for (let n = firstAtOrAfter(all, part.from); n < all.length && all[n]!.end <= part.to; n++) characters.push(all[n]!);
      }
    }
    if (!wordInOrder(characters, breaksBetween)) leaveOut(id);
    if (id % 64 === 63) await step();
  }
  // (B) The units on screen: a one-way text by its boxes, any other one character by character. A unit out of order
  // with whole boxes in it has their texts measured character by character, and the units are found again.
  for (let round = 0; ; round++) {
    const pieces: Piece[] = [];
    for (let k = 0; k < texts.length; k++) {
      const clip = clips[k]!;
      if (clip === null) continue;
      const side = whole[k];
      if (side) {
        const data = texts[k]!.text.data;
        // A number at the start of the text, its boxes, a number at its end: in the order of the text. The digits at its
        // edges are measured: they may stand together on screen with a number of the text before or after (cells).
        const { lead, tail } = edgeDigits(data);
        if (lead) append(pieces, await charactersOf(k, texts[k]!.text, lead[0], lead[1], doc, win, sizes[k]!, clip, step));
        for (const line of texts[k]!.lines) {
          const box = clip === "none" ? line : cut(line, clip);
          if (box) pieces.push({ k, at: 0, end: data.length, kind: side === "none" ? null : side, whole: true, box, size: sizes[k]! });
        }
        // In a text written right to left every digit is measured (review B7-12, rule 3); in one written left to right
        // its digits run with its letters, and only those at its edges can stand together with another text's.
        if (side === "rtl") for (const [from, to] of digitRuns(data, lead ? lead[1] : 0)) append(pieces, await charactersOf(k, texts[k]!.text, from, to, doc, win, sizes[k]!, clip, step));
        else if (tail) append(pieces, await charactersOf(k, texts[k]!.text, tail[0], tail[1], doc, win, sizes[k]!, clip, step));
      } else append(pieces, await charactersIn(k));
      await step();
    }
    const groups = await unitsOf(pieces, step);
    const bad = await unitsOutOfOrder(pieces, groups, step, (k) => texts[k]!.text.data);
    let again = false;
    for (const unit of bad) {
      for (const i of unit) {
        const piece = pieces[i]!;
        if (piece.whole && whole[piece.k]) {
          whole[piece.k] = null;
          again = true;
        }
      }
    }
    if (again && round < 4) continue;
    for (const unit of bad) {
      for (const i of unit) {
        const piece = pieces[i]!;
        if (piece.whole) {
          for (const [, , id] of parts[piece.k]!) leaveOut(id);
          continue;
        }
        const id = wordAt(parts[piece.k]!, piece.at);
        if (id >= 0) leaveOut(id);
      }
      await step();
    }
    break;
  }
  for (const list of hidden.values()) list.sort((a, b) => a[0] - b[0]);
  return hidden;
}
