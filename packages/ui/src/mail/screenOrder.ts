import { ARABIC_NUMBER_RANGES, EUROPEAN_NUMBER_RANGES, LEFT_TO_RIGHT_RANGES, ORDER_PROVEN_RANGES, RIGHT_TO_LEFT_RANGES } from "./bidiClasses";
import { DIRECTION_STEERING_CLASS } from "@plainva/core";
import { WHITE } from "./whiteSpace";

export { onlyWhiteSpace, separatesWords, WHITE_SPACE_CLASS } from "./whiteSpace";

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

/** The one class of a text's strong characters, if it is one-way in itself (conditions 1–3 and 0); "none" without any. */
export function oneWaySide(data: string, space: SpaceHandling = "collapse"): Side | null | "none" {
  if (DIRECTION_CONTROL.test(data)) return null;
  let side: Side | null = null;
  /** A strong character that is no mark (LRM, RLM, ALM): a letter or another visible character of class L, R or AL. */
  let letter = false;
  let arabicDigit = false;
  for (const ch of data) {
    const cp = ch.codePointAt(0)!;
    // A positive list (review B7-14, rule 2): a character the proof is not made for — a paragraph or segment separator
    // among them — makes the text one to measure.
    if ((cp < 0x20 || cp >= 0x80) && !provenCharacter(cp, space)) return null;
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
export function edgeDigits(data: string): { lead: [number, number] | null; tail: [number, number] | null } {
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

/** How many characters of a word lie across between two digits of one number before they are taken for apart. */
const BETWEEN_SCANNED = 256;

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

/**
 * What lays a text out in lines: the box its lines are in. The first level holds the text itself; each further one holds
 * the inline block the level before stands in, as one piece.
 */
export interface FlowLevel {
  /** The box whose lines hold it. */
  root: Element;
  /**
   * Whether nothing between it and those lines sets it higher or lower within a line (review B7-13, rule 1): every
   * inline element between sits on the baseline (`vertical-align: baseline`) and is no ruby text or base. Of such a
   * character the line alone decides its height: two of them that overlap by less than half stand on two lines.
   */
  plain: boolean;
}

/** Displays laid out in the line of the box around them; `contents` adds no box. */
const INLINE_DISPLAY = new Set(["inline", "contents", "ruby", "ruby-base", "ruby-text"]);
/** Of those, the ones that stand above or beside the line's baseline by themselves. */
const OFF_BASELINE_DISPLAY = new Set(["ruby", "ruby-base", "ruby-text"]);
/** Boxes that stand in the line of the box around them as one piece, with lines of their own inside. */
const INLINE_ATOM = new Set(["inline-block", "inline-flex", "inline-grid", "inline-table", "inline flow-root"]);

/** What the flow of a text asks of an element's computed style. */
export interface FlowStyle {
  display: string;
  float: string;
  verticalAlign: string;
  unicodeBidi: string;
  /** `white-space` (or `white-space-collapse`): what the layout makes of tabs, line feeds and carriage returns (rule 2). */
  whiteSpace?: string;
}

/**
 * The flows a text is laid out in, from its own lines outward (review B7-12, rule 2): its line box, and as long as that
 * box is an inline block standing in the lines of the box around it, those lines too. A float, a cell, a flex or grid
 * item or a block ends it: they stand in no line. Each level says whether what stands in its lines for the text sits
 * on their baseline (review B7-13, rule 1).
 */
export function flowLevelsOf(text: Text, style: (el: Element) => FlowStyle): FlowLevel[] {
  const levels: FlowLevel[] = [];
  let plain = true;
  let el = text.parentElement;
  while (el) {
    const own = style(el);
    if (INLINE_DISPLAY.has(own.display) && own.float === "none") {
      if (own.verticalAlign !== "baseline" || OFF_BASELINE_DISPLAY.has(own.display)) plain = false;
      el = el.parentElement;
      continue;
    }
    levels.push({ root: el, plain });
    if (!INLINE_ATOM.has(own.display) || own.float !== "none") break;
    // An inline block sits in the outer lines by its own `vertical-align`, margins, padding and borders: never plain.
    plain = false;
    el = el.parentElement;
  }
  return levels;
}

/**
 * (A) Whether the flow of a text proves a line break between two characters (review B7-13, rule 1): they stand in the
 * same lines, each directly — no inline block around either in those lines — and each plain, so that the line alone
 * sets its height; then the later one, lower and overlapping the earlier by less than half, stands on a later line.
 * The place or overlap of two boxes proves nothing else: a stair of `vertical-align`, line heights, margins or inline
 * blocks within one line is read by its horizontal place.
 */
export function provenBreak(own: readonly FlowLevel[], theirs: readonly FlowLevel[], earlier: ScreenBox, later: ScreenBox): boolean {
  const first = own[0];
  const second = theirs[0];
  if (!first || !second || first.root !== second.root) return false;
  // The first level holds the text itself, so neither stands in those lines as part of an inline block.
  if (!first.plain || !second.plain) return false;
  return overlapOf(earlier, later) < WORD_LINE_SHARE * heightOf(earlier, later) && middleY(later) > middleY(earlier);
}

/** What steers the order of what follows in the text: marks, embeddings, overrides, isolates and their ends. */
// The one definition of what steers a direction, shared with the text outside the HTML part (`directionSteering.ts`).
const BIDI_STEER = new RegExp(`[${DIRECTION_STEERING_CLASS}]`);
/** Elements drawn as a box of their own in a line, or that end it: no plain flow runs across them. */
const DRAWN_AS_BOX = new Set(["img", "svg", "video", "audio", "canvas", "picture", "input", "button", "select", "textarea", "iframe", "object", "embed", "br", "hr", "meter", "progress"]);

/** An element the flow runs through as text runs: inline, no box of its own, no bidirectional steering of its own. */
function plainInline(el: Element, style: (el: Element) => FlowStyle): boolean {
  if (DRAWN_AS_BOX.has(el.localName)) return false;
  const own = style(el);
  return (own.display === "inline" || own.display === "contents") && own.float === "none" && own.unicodeBidi === "normal";
}

/** What steers a character: nothing, or an override that draws it left to right or right to left. */
export type Steering = "ltr" | "rtl" | null;

/**
 * An entry of the directional status stack of the Unicode Bidirectional Algorithm (UAX #9, X1): its embedding level,
 * the override it draws with, and whether an isolate opened it.
 */
interface Entry {
  level: number;
  over: Steering;
  isolate: boolean;
}

/**
 * The state of X1–X8 at a place of a context (review B7-14, rule 1): the stack, how many isolates are open on it, and
 * `unsure` where the model cannot follow the engines for certain — near the greatest depth, or a paragraph separator
 * with something open. Unsure counts as an override drawing right to left: the model errs to the safe side only.
 */
export interface BidiState {
  stack: readonly Entry[];
  isolates: number;
  unsure: boolean;
}

/** UAX #9, BD2: the greatest explicit embedding level. */
const MAX_DEPTH = 125;
/**
 * The levels the model keeps clear of `MAX_DEPTH`: its level of a context is an estimate from above (each element of
 * its own direction above it counted as two), so a push it makes below this is one the engine makes too, and none of
 * the engine's overflow counters (X5, X5a–c, X6a, X7) ever leaves zero while the model is sure.
 */
const SURE_DEPTH = MAX_DEPTH - 2;

/** How a text's white space is laid out (`white-space`): collapsed to spaces, line feeds kept as breaks, or all kept. */
export type SpaceHandling = "collapse" | "lines" | "keep";

export function spaceHandling(whiteSpace: string | undefined): SpaceHandling {
  if (whiteSpace === "normal" || whiteSpace === "nowrap" || whiteSpace === "collapse") return "collapse";
  if (whiteSpace === "pre-line" || whiteSpace === "preserve-breaks") return "lines";
  // `pre`, `pre-wrap`, `break-spaces`, `preserve`, and anything not known: every character as it stands.
  return "keep";
}

/**
 * Whether the proof of a one-way text and of a plain flow covers a character where it stands (review B7-14, rule 2): a
 * positive list. Its Bidi_Class is one the proof is made for (`ORDER_PROVEN_RANGES`: not a paragraph or segment
 * separator, not an embedding, override or isolate), or it is white space the layout turns into a space or a line break:
 * a line feed or a carriage return always (CSS Text 3, 4.1: each is a segment break — a space where white space
 * collapses, a break that puts what follows on the next line where lines are kept), a tab where white space collapses.
 * Every other character is measured.
 */
export function provenCharacter(cp: number, space: SpaceHandling = "collapse"): boolean {
  if (inRanges(ORDER_PROVEN_RANGES, cp)) return true;
  if (cp === 0x0a || cp === 0x0d) return true;
  if (cp === 0x09) return space !== "keep";
  return false;
}

/** Whether every character of a stretch of a text is one the proof covers (`provenCharacter`). */
export function provenStretch(data: string, from: number, to: number, space: SpaceHandling = "collapse"): boolean {
  for (let at = from; at < to; ) {
    const cp = data.codePointAt(at)!;
    if (!provenCharacter(cp, space)) return false;
    at += cp > 0xffff ? 2 : 1;
  }
  return true;
}

/**
 * The characters that may end a paragraph for the algorithm (Bidi_Class B, or a line feed kept as a break): there X8
 * ends every embedding, override and isolate — in the engines that take the character so. Chromium and WebKit do not
 * agree on all of them (U+2029), so the model does not follow either: with something open, it becomes unsure.
 */
function mayEndParagraph(cp: number, space: SpaceHandling): boolean {
  return cp === 0x1c || cp === 0x1d || cp === 0x1e || cp === 0x85 || cp === 0x2029 || ((cp === 0x0a || cp === 0x0d) && space !== "collapse");
}

/** Whether a state holds nothing beyond its context's own entry. */
function settled(state: BidiState): boolean {
  return state.stack.length === 1 && !state.unsure;
}

/** The state a context starts in: its own entry, at the level of its paragraph and its own override. */
export function contextState(level: number, over: Steering): BidiState {
  return { stack: [{ level, over, isolate: false }], isolates: 0, unsure: level >= SURE_DEPTH };
}

/** X2–X5c: an embedding, override or isolate opens at the next level of its side. */
function opened(state: BidiState, rightToLeft: boolean | null, over: Steering, isolate: boolean): BidiState {
  const top = state.stack[state.stack.length - 1]!;
  // An isolate of either side (FSI, X5c: its side is found in its text) is counted as the higher of the two levels.
  const level = rightToLeft === null ? top.level + 2 : rightToLeft ? (top.level + 1) | 1 : (top.level + 2) & ~1;
  if (level >= SURE_DEPTH) return { ...state, unsure: true };
  return { stack: [...state.stack, { level, over, isolate }], isolates: state.isolates + (isolate ? 1 : 0), unsure: state.unsure };
}

/** X7: a PDF ends the embedding or override on top, unless an isolate is on top or nothing is open; else it does nothing. */
function embeddingEnded(state: BidiState): BidiState {
  const top = state.stack[state.stack.length - 1]!;
  if (top.isolate || state.stack.length < 2) return state;
  return { ...state, stack: state.stack.slice(0, -1) };
}

/** X6a: a PDI ends the innermost open isolate and all within it; with no isolate open it does nothing. */
function isolateEnded(state: BidiState): BidiState {
  if (state.isolates === 0) return state;
  let n = state.stack.length - 1;
  while (n > 0 && !state.stack[n]!.isolate) n--;
  return { stack: state.stack.slice(0, n), isolates: state.isolates - 1, unsure: state.unsure };
}

/** The state after `data` from `from` to `to`, from `state` (UAX #9, X1–X8). */
export function steered(state: BidiState, data: string, from: number, to: number, space: SpaceHandling = "collapse"): BidiState {
  let out = state;
  for (let at = from; at < to; at++) {
    const cp = data.charCodeAt(at);
    if (cp === 0x202a || cp === 0x202d) out = opened(out, false, cp === 0x202d ? "ltr" : null, false);
    else if (cp === 0x202b || cp === 0x202e) out = opened(out, true, cp === 0x202e ? "rtl" : null, false);
    else if (cp === 0x2066 || cp === 0x2067 || cp === 0x2068) out = opened(out, cp === 0x2066 ? false : cp === 0x2067 ? true : null, null, true);
    else if (cp === 0x202c) out = embeddingEnded(out);
    else if (cp === 0x2069) out = isolateEnded(out);
    else if (mayEndParagraph(cp, space) && !settled(out)) out = { ...out, unsure: true };
  }
  return out;
}

/** What a state says of the characters after it: the override of its innermost entry; unsure counts as right to left. */
export function steeringOf(state: BidiState): Steering {
  return state.unsure ? "rtl" : state.stack[state.stack.length - 1]!.over;
}

/** Whether an element starts a bidirectional context of its own: its content takes no control from outside. */
function ownContext(own: FlowStyle): boolean {
  return (own.display !== "inline" && own.display !== "contents") || own.float !== "none" || own.unicodeBidi.includes("isolate") || own.unicodeBidi === "plaintext";
}

/** An inline element that embeds or overrides without isolating (`unicode-bidi: embed | bidi-override`): it acts as the controls do. */
function embedsInline(own: FlowStyle): boolean {
  return !ownContext(own) && (own.unicodeBidi === "embed" || own.unicodeBidi === "bidi-override");
}

/** The element whose context a node's text is drawn in: the nearest one of its own direction context (or `null`). */
function contextRootOf(node: Node, style: (el: Element) => FlowStyle): Element | null {
  let root = node.parentElement;
  while (root && !ownContext(style(root))) root = root.parentElement;
  return root;
}

/** A state the model cannot follow: every place in it counts as overridden right to left. */
const UNSURE: BidiState = { stack: [{ level: MAX_DEPTH, over: "rtl", isolate: false }], isolates: 0, unsure: true };

/** Nested isolates in a line beyond this many are deeper than any level the model is sure of. */
const ISOLATES_IN_LINE_MAX = 64;

/**
 * The state a context starts in (rule 1). A block, an inline block, a float or a cell starts a paragraph of its own, at
 * the level of its side. An isolate in the line of the context around it (`<bdi>`, an inline element with `dir`) opens
 * at the next level of its side there (X5a–X5c), so its depth is the depth of where it stands. Its own override
 * (`<bdo>`, `…override`) holds for all of it. An isolate without a box (`display: contents`) the engines do not agree
 * on: unsure.
 */
function rootState(root: Element, style: (el: Element) => FlowStyle, direction: (el: Element) => string, starts: Map<Node, BidiState>, depth: number): BidiState {
  const own = style(root);
  const rightToLeft = direction(root) === "rtl";
  const over: Steering = own.unicodeBidi.includes("override") ? (rightToLeft ? "rtl" : "ltr") : null;
  const plaintext = own.unicodeBidi === "plaintext";
  if (own.display === "contents" && own.unicodeBidi !== "normal") return UNSURE;
  if (own.display !== "inline" || own.float !== "none") return contextState(plaintext || rightToLeft ? 1 : 0, over);
  if (depth > ISOLATES_IN_LINE_MAX) return UNSURE;
  const outer = contextRootOf(root, style);
  if (!outer) return UNSURE;
  if (!starts.has(root)) walkContext(outer, style, direction, starts, depth + 1);
  const where = starts.get(root);
  if (!where || where.unsure) return UNSURE;
  const inside = opened(where, plaintext ? null : rightToLeft, over, true);
  return inside.unsure ? UNSURE : contextState(inside.stack[inside.stack.length - 1]!.level, over);
}

/**
 * Which override is in effect at a place of a text (review B7-13, rule 2; review B7-14, rule 1): the directional
 * status of UAX #9 X1–X8 at that place of its context — the controls before it (U+202A–U+202E, U+2066–U+2069), the
 * inline elements that embed or override as they do, and the context's own override (`<bdo>`, `unicode-bidi:
 * …override`). A context is the nearest block, inline box, float or isolating element: what lies inside one of its own
 * is skipped. Where the model is unsure (a paragraph separator with something open, a depth near the greatest), an
 * override drawing right to left is in effect. `starts` keeps the state at each text's start, and where each element
 * of a context of its own begins.
 */
export function overrideAt(text: Text, offset: number, style: (el: Element) => FlowStyle, direction: (el: Element) => string, starts: Map<Node, BidiState>): Steering {
  const root = contextRootOf(text, style);
  if (!root) return "rtl";
  if (!starts.has(text)) walkContext(root, style, direction, starts, 0);
  const start = starts.get(text);
  if (!start) return "rtl";
  return steeringOf(steered(start, text.data, 0, offset, spaceHandling(text.parentElement ? style(text.parentElement).whiteSpace : undefined)));
}

/** Walks a context once, in the order of its text, and keeps the state at the start of each of its texts. */
function walkContext(root: Element, style: (el: Element) => FlowStyle, direction: (el: Element) => string, starts: Map<Node, BidiState>, depth: number): void {
  const first = rootState(root, style, direction, starts, depth);
  let state = first;
  // Depth first, by hand: an element is entered, its children walked, and left — a deep mail overflows no call stack.
  const work: Array<{ node: Node; leave: boolean }> = [];
  for (let child = root.lastChild; child; child = child.previousSibling) work.push({ node: child, leave: false });
  while (work.length) {
    const { node, leave } = work.pop()!;
    if (node.nodeType === 3) {
      const data = (node as Text).data;
      starts.set(node, state);
      state = steered(state, data, 0, data.length, spaceHandling(node.parentElement ? style(node.parentElement).whiteSpace : undefined));
      continue;
    }
    if (node.nodeType !== 1) continue;
    const el = node as Element;
    if (leave) {
      // The end of an inline embedding or override acts as a PDF (CSS Writing Modes, 2.4).
      state = embeddingEnded(state);
      continue;
    }
    // A line break ends what the controls before it steer, as a paragraph's end does (both engines draw so).
    if (el.localName === "br") {
      state = first;
      continue;
    }
    const own = style(el);
    if (ownContext(own)) {
      // Where a context of its own begins: an isolate in the line opens there (`rootState`).
      starts.set(el, state);
      continue;
    }
    if (embedsInline(own)) {
      const rightToLeft = direction(el) === "rtl";
      state = opened(state, rightToLeft, own.unicodeBidi === "bidi-override" ? (rightToLeft ? "rtl" : "ltr") : null, false);
      work.push({ node: el, leave: true });
    }
    for (let child = el.lastChild; child; child = child.previousSibling) work.push({ node: child, leave: false });
  }
}

/** Whether every text of the flow between two places, and every character there, is one the proof covers. */
function provenFlowText(data: string, from: number, to: number, el: Element | null, style: (el: Element) => FlowStyle): boolean {
  return !BIDI_STEER.test(data.slice(from, to)) && provenStretch(data, from, to, spaceHandling(el ? style(el).whiteSpace : undefined));
}

/**
 * (A) Whether the flow from `from` in one text to `to` in a later one is plain (review B7-13, rule 2; review B7-14, rule
 * 2): every character there is one the proof covers, no mark, embedding, override or isolate begins or ends there — as
 * a character, or as an element with `dir`, `<bdi>`, `<bdo>` or `unicode-bidi` —, and no box stands or ends there (an
 * inline block, a float, a picture, a line break). Then the bidirectional algorithm alone orders two numbers there, as in
 * every ordinary mail.
 */
export function plainFlowBetween(first: Text, from: number, last: Text, to: number, style: (el: Element) => FlowStyle): boolean {
  if (first === last) return provenFlowText(first.data, from, to, first.parentElement, style);
  if (!provenFlowText(first.data, from, first.data.length, first.parentElement, style) || !provenFlowText(last.data, 0, to, last.parentElement, style)) return false;
  for (let el = first.parentElement; el && !el.contains(last); el = el.parentElement) if (!plainInline(el, style)) return false;
  for (let el = last.parentElement; el && !el.contains(first); el = el.parentElement) if (!plainInline(el, style)) return false;
  const doc = first.ownerDocument;
  const walker = doc.createTreeWalker(doc, 0x1 | 0x4);
  walker.currentNode = first;
  for (let node = walker.nextNode(), n = 0; node; node = walker.nextNode(), n++) {
    if (node === last) return true;
    if (n > 4096) return false;
    if (node.nodeType === 3) {
      const data = (node as Text).data;
      if (!provenFlowText(data, 0, data.length, node.parentElement, style)) return false;
    } else if (!(node as Element).contains(last) && !plainInline(node as Element, style)) return false;
  }
  return false;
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

/**
 * (A) Whether the characters of one word stand in reading order, each kind for itself; digits within one number. Two
 * numbers of the word with something drawn between them stand in order only where that is proven (review B7-13, rule
 * 2): the flow between them plain (`flowProven`) — then the bidirectional algorithm alone orders them, as in every
 * ordinary mail; else the word is out. A number next to a letter stands in order where the flow between them is plain
 * (as on `main`: `2.4.1-beta` in a Hebrew sentence), or where it is measured so (review B7-14, rule 6): it stands after
 * the letter, or the letter after it, in the reading of the letter's side — the number to the left of a letter written
 * right to left, to the right of one written left to right — whatever lies between them in the text (a mark, an
 * isolate, an element with its own direction): how a person reads a date after a Hebrew prefix in any mail program's
 * markup.
 */
function wordInOrder(characters: readonly Piece[], breaksBetween: (earlier: Piece, later: Piece) => boolean, flowProven: (earlier: Piece, later: Piece) => boolean): boolean {
  const last: Partial<Record<Kind, Piece>> = {};
  let digit: Piece | null = null;
  let number: Piece | null = null;
  // The latest character of a kind, digit or letter: where the kind changes, the two stand in order in a plain flow, or
  // where measured so in the letter's reading (review B7-14, rule 6).
  let kinded: Piece | null = null;
  // Two digits of one number stand side by side on their line: nothing else of the word between them (the differential
  // run: `9 ש 6` over isolates and RLO, `v1`ALM`2-3` drawn `v13-2`, each pair in order). So a letter beside a number
  // stands beside all of it. The word's characters by their place across, sorted once a word needs it.
  let across: Piece[] | null = null;
  const rank = new Map<Piece, number>();
  const sideBySide = (a: Piece, b: Piece) => {
    if (overlapOf(a.box, b.box) < WORD_LINE_SHARE * heightOf(a.box, b.box)) return true;
    if (!across) {
      across = [...characters].sort((x, y) => middleX(x.box) - middleX(y.box));
      across.forEach((piece, n) => rank.set(piece, n));
    }
    const [from, to] = [rank.get(a)!, rank.get(b)!].sort((x, y) => x - y);
    // What lies between them across, on their line, is between them; far more than a line holds is taken for that.
    if (to - from > BETWEEN_SCANNED) return false;
    for (let n = from + 1; n < to; n++) if (overlapOf(across[n]!.box, a.box) >= WORD_LINE_SHARE * heightOf(across[n]!.box, a.box)) return false;
    return true;
  };
  for (const piece of characters) {
    const kind = piece.kind;
    if (kind && kinded && (kinded.kind === "digit") !== (kind === "digit")) {
      const side = (kind === "digit" ? kinded.kind : kind) as Side;
      if (!flowProven(kinded, piece) && !readOnAfter(kinded, piece, side, breaksBetween)) return false;
    }
    if (kind) kinded = piece;
    if (kind === "digit") {
      if (digit && (!readOnAfter(digit, piece, "digit", breaksBetween) || !sideBySide(digit, piece))) return false;
      if (!digit && number && !flowProven(number, piece)) return false;
      digit = piece;
      continue;
    }
    // A drawn character that is no digit ends a number.
    if (digit) number = digit;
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
  const styles = new Map<Element, FlowStyle>();
  const style = (el: Element) => {
    let known = styles.get(el);
    if (!known) {
      const computed = win.getComputedStyle(el);
      const whiteSpace = (computed as CSSStyleDeclaration & { whiteSpaceCollapse?: string }).whiteSpaceCollapse || computed.whiteSpace;
      styles.set(el, (known = { display: computed.display, float: computed.float, verticalAlign: computed.verticalAlign, unicodeBidi: computed.unicodeBidi, whiteSpace }));
    }
    return known;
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
    let side = oneWaySide(text.data, spaceHandling(parent ? style(parent).whiteSpace : undefined));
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
  // (A) Where the flow of the text breaks between two characters of a word (review B7-13, rule 1): proven by their lines
  // alone. Asked only for a later character lower than the earlier and back against the reading.
  const levels = new Map<number, FlowLevel[]>();
  const levelsOf = (k: number) => {
    let known = levels.get(k);
    if (!known) levels.set(k, (known = flowLevelsOf(texts[k]!.text, style)));
    return known;
  };
  const breaksBetween = (earlier: Piece, later: Piece): boolean => provenBreak(levelsOf(earlier.k), levelsOf(later.k), earlier.box, later.box);
  // (A) Whether two numbers of a word, or a number and a letter, stand in a plain flow (review B7-13, rule 2): no override
  // that draws right to left in effect (an unsure state counts as one, review B7-14, rule 1), nor one that draws left to
  // right where a letter written right to left takes part.
  const directions = new Map<Element, string>();
  const direction = (el: Element) => {
    let known = directions.get(el);
    if (known === undefined) directions.set(el, (known = win.getComputedStyle(el).direction));
    return known;
  };
  const starts = new Map<Node, BidiState>();
  const flowProven = (earlier: Piece, later: Piece): boolean => {
    const over = overrideAt(texts[earlier.k]!.text, earlier.end, style, direction, starts);
    // An override drawing left to right puts digits in the order of the text, as they are read — but not a letter
    // written right to left beside them, which a person reads from the other side.
    if (over === "rtl" || (over === "ltr" && (earlier.kind === "rtl" || later.kind === "rtl"))) return false;
    return plainFlowBetween(texts[earlier.k]!.text, earlier.end, texts[later.k]!.text, later.at, style);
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
    if (!wordInOrder(characters, breaksBetween, flowProven)) leaveOut(id);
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
