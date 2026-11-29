import { ARABIC_NUMBER_RANGES, EUROPEAN_NUMBER_RANGES, RIGHT_TO_LEFT_RANGES } from "./bidiClasses";

/**
 * The assistant reads a word as it stands on screen, or not at all (B7, review B7-9; the rule for the whole class):
 * measured or proven, never extrapolated from a sample.
 *
 * **The unit is what stands together on screen.** Pieces of text whose boxes meet on one line without a visible gap —
 * narrower than `GAP_EM` of the smaller letters — are one word on screen, whatever lies between them in the text: an
 * element's edge, a `<wbr>`, a character without width, a box of their own, a table cell, a float. Such a unit is read
 * only where its characters, each direction for itself, stand in reading order: the letters written left to right from
 * left to right, the letters written right to left from right to left, and the digits of one number (consecutive in the
 * text) from left to right. Where they do not, every word of the text that has a character in that unit is left out —
 * only those, never their paragraph. A direction's letters are never compared with the other direction's, and digits are
 * never compared across a separator: a date the bidirectional algorithm draws `01-12-2026` in an Arabic sentence reads
 * `2026-12-01` from right to left, as it is written, and is read.
 *
 * **Proven, so measured as a whole: a one-way text.** A text node whose letters all run one way is drawn, between its
 * first and its last letter, as one run at one level of the bidirectional algorithm, so its letters stand in the order of
 * the text. That holds when:
 *   1. its strong letters are all of one side — Bidi_Class L, or R/AL (`bidiClasses.ts`, from the Unicode data), Tatweel
 *      among the latter: letters of the other side would make runs of their own, and their order could put the text's own
 *      letters out of order around them;
 *   2. it holds no direction control (U+202A–U+202E, U+2066–U+2069) and no invisible strong mark (LRM, RLM, ALM): each
 *      of them starts a run of its own inside the text, as a letter of the other side would;
 *   3. if its letters run left to right, no Arabic digit (Bidi_Class AN): in a right-to-left paragraph such a number lies
 *      between two runs of the text's letters at a lower level, and those runs swap places around it; European digits
 *      after a letter take its direction, and digits of either kind among letters written right to left keep the letters'
 *      order, as numbers nested in the run;
 *   4. nothing overrides the direction around it: no ancestor drawn with `unicode-bidi: …override` (a `<bdo>`), and no
 *      U+202D or U+202E anywhere in the text of its paragraph — an override opened earlier in the paragraph reaches into
 *      later texts across elements;
 *   5. no number runs on into the next or from the previous text (a digit at its edge next to a digit there): one number
 *      across two texts is compared digit by digit;
 *   6. its parent is no flex or grid box: a text right inside one is laid out by the box, not as one run of a line —
 *      Chromium draws "VISIBLEh5a now" in a right-to-left `inline-flex` as `nowVISIBLEh5a`, the space without width.
 * Its boxes (one per line or run) are then pieces of their own; how they meet the pieces of other texts is measured
 * like any other. A text that is not one-way is measured letter by letter, digit by digit. A one-way text whose boxes
 * stand out of order with another text's is measured letter by letter as well before anything is left out: a whole box
 * holds the spaces between words, and only the letters show whether a gap divides them.
 *
 * What a clipping box cuts away is on no screen and stands together with nothing.
 *
 * Not covered, said plainly (the order of words, the maintainer's decision (a), as on `main`): units with a visible gap
 * between them are read in the order of the text, whatever order they stand in on screen. So letters with a visible gap
 * between each of them — a space, a padding, a cell's spacing of `GAP_EM` or more — can stand in another order than they
 * are read, and a word of the text drawn in two units with another unit between them is read as one word.
 */

/** A visible gap: narrower than this share of the smaller of two letters' size, two boxes stand together. */
export const GAP_EM = 0.12;
/**
 * Why 0.12 em (measured 29.11. in Playwright's Chromium and WebKit, the reader's sheet, 12, 14 and 16 px): boxes of
 * touching letters lie 0 px apart in Chromium and overlap by 1 px in WebKit, which rounds them to whole pixels; a space
 * or a no-break space leaves 3.2–4.2 px in Chromium and 2–4 px in WebKit, a thin space 2.0–2.7 and 1–2 px, a hair space
 * 1.2–1.6 and 0–1 px, a character without width (ZWSP, FEFF, WJ, a soft hyphen, `<wbr>`) nothing. 0.12 em — 1.44,
 * 1.68 and 1.92 px — lies above every hair space and below every space in both engines.
 */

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

function classOf(ranges: readonly number[]): string {
  let out = "";
  for (let i = 0; i < ranges.length; i += 2) out += `\\u{${ranges[i]!.toString(16)}}-\\u{${ranges[i + 1]!.toString(16)}}`;
  return `[${out}]`;
}
const RTL_ANY = new RegExp(classOf(RIGHT_TO_LEFT_RANGES), "gu");
const ARABIC_NUMBER = new RegExp(classOf(ARABIC_NUMBER_RANGES), "u");
const LETTER = /\p{L}/u;
const FORMAT = /\p{Cf}/u;
const DIRECTION_CONTROL = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/;
const OVERRIDE = /[\u202D\u202E]/;
/** What divides the words of a text (a word here is what is left out together): white space, not the zero-width FEFF. */
const SEPARATOR = /[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000]/;

/** Whether a character is written right to left (Bidi_Class R or AL, from the Unicode data: `bidiClasses.ts`). */
export function writtenRightToLeft(ch: string): boolean {
  return inRanges(RIGHT_TO_LEFT_RANGES, ch.codePointAt(0)!);
}

/** What a character counts as on screen: a letter of one side, a digit, or nothing compared (neutral, mark, format). */
export function screenKind(ch: string): Kind | null {
  if (FORMAT.test(ch)) return null;
  const cp = ch.codePointAt(0)!;
  if (inRanges(EUROPEAN_NUMBER_RANGES, cp) || inRanges(ARABIC_NUMBER_RANGES, cp)) return "digit";
  if (inRanges(RIGHT_TO_LEFT_RANGES, cp)) return "rtl";
  return LETTER.test(ch) ? "ltr" : null;
}

const isDigit = (ch: string | undefined) => ch !== undefined && ch !== "" && screenKind(ch) === "digit";
/** The last character of a text, a surrogate pair whole. */
function lastCharacter(data: string): string {
  if (data.length >= 2 && /[\uDC00-\uDFFF]/.test(data[data.length - 1]!)) return data.slice(-2);
  return data.slice(-1);
}

/** One piece on screen: a letter, a digit, or a whole box of a one-way text. */
interface Piece {
  k: number;
  /** Where in its text (for a letter or digit). */
  at: number;
  end: number;
  kind: Kind | null;
  /** A box of a one-way text: its letters are all `kind`, in the text's order. */
  whole: boolean;
  box: ScreenBox;
  size: number;
}

/** The one side of a text's letters, if it is one-way in itself (conditions 1–3), else null. */
function oneWaySide(data: string): Side | null | "none" {
  if (DIRECTION_CONTROL.test(data)) return null;
  RTL_ANY.lastIndex = 0;
  const rtl = RTL_ANY.test(data);
  RTL_ANY.lastIndex = 0;
  const ltr = LETTER.test(rtl ? data.replace(RTL_ANY, "") : data);
  if (rtl && ltr) return null;
  if (rtl) return "rtl";
  if (ltr) return ARABIC_NUMBER.test(data) ? null : "ltr";
  return "none";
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

function firstBox(range: Range, win: Window): ScreenBox | null {
  for (const r of Array.from(range.getClientRects())) {
    if (r.width > 0.5 && r.height > 0) return { left: r.left + win.scrollX, top: r.top + win.scrollY, right: r.right + win.scrollX, bottom: r.bottom + win.scrollY };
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
/** How much two boxes may run into each other and still stand in order: anti-aliasing and kerning, not a letter. */
const ORDER_SLACK_PX = 1;

const sameLine = (a: ScreenBox, b: ScreenBox) => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) >= 0.5 * Math.min(a.bottom - a.top, b.bottom - b.top);

/**
 * Whether `later` (later in the text) stands after `earlier` in the reading order of `kind`. A letter is placed by its
 * middle; a whole box of a one-way text must lie wholly beyond the other piece.
 */
function inOrder(earlier: Piece, later: Piece, kind: Kind): boolean {
  if (earlier.whole || later.whole) {
    return kind === "rtl" ? later.box.right <= earlier.box.left + ORDER_SLACK_PX : later.box.left >= earlier.box.right - ORDER_SLACK_PX;
  }
  const a = (earlier.box.left + earlier.box.right) / 2;
  const b = (later.box.left + later.box.right) / 2;
  return kind === "rtl" ? b <= a + 0.5 : b >= a - 0.5;
}

/** Digits of one number: next to each other in the text, within one text or across the edge of two that follow. */
function oneNumber(a: Piece, b: Piece, texts: readonly ScreenText[]): boolean {
  if (a.k === b.k) return b.at === a.end;
  return b.k === a.k + 1 && a.end === texts[a.k]!.text.data.length && b.at === 0;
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

/** The pieces of every text: a one-way text by its boxes, every other one letter by letter; only what its clips let show. */
async function piecesOf(texts: readonly ScreenText[], whole: readonly (Side | "none" | null)[], doc: Document, win: Window, sizes: readonly number[], clips: readonly (ScreenBox | null | "none")[], step: () => Promise<void>): Promise<Piece[]> {
  const out: Piece[] = [];
  const range = doc.createRange();
  for (let k = 0; k < texts.length; k++) {
    const { text, lines } = texts[k]!;
    const side = whole[k];
    const size = sizes[k]!;
    const clip = clips[k]!;
    if (clip === null) continue;
    const shown = (box: ScreenBox) => (clip === "none" ? box : cut(box, clip));
    if (side) {
      for (const line of lines) {
        const box = shown(line);
        if (box) out.push({ k, at: 0, end: text.data.length, kind: side === "none" ? null : side, whole: true, box, size });
      }
      await step();
      continue;
    }
    const data = text.data;
    let at = 0;
    let seen = 0;
    for (const ch of data) {
      const kind = screenKind(ch);
      if (kind) {
        range.setStart(text, at);
        range.setEnd(text, at + ch.length);
        const drawn = firstBox(range, win);
        const box = drawn && shown(drawn);
        // A letter the engine draws without width — part of a ligature — has no place of its own: its neighbours place it.
        if (box) out.push({ k, at, end: at + ch.length, kind, whole: false, box, size });
      }
      at += ch.length;
      if (++seen % 64 === 0) await step();
    }
    await step();
  }
  return out;
}

/** Joins the pieces that stand together on one line without a visible gap. */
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
          if (!sameLine(box, other.box)) continue;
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

/** The units whose pieces stand out of order, each as the list of its piece indexes. */
async function outOfOrder(pieces: readonly Piece[], groups: Groups, texts: readonly ScreenText[], step: () => Promise<void>): Promise<number[][]> {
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
      // Per kind, the pieces just before: one letter or digit, or every box of the one-way text before.
      const last: Partial<Record<Kind, Piece[]>> = {};
      for (const i of unit) {
        const piece = pieces[i]!;
        const kind = piece.kind;
        if (!kind) continue;
        const before = last[kind];
        // Two boxes of one one-way text stand in order by the proof; a digit is compared only within its number.
        if (before && before[0]!.whole && piece.whole && before[0]!.k === piece.k) {
          before.push(piece);
          continue;
        }
        if (before && (kind !== "digit" || oneNumber(before[before.length - 1]!, piece, texts))) {
          if (before.some((earlier) => !inOrder(earlier, piece, kind))) wrong = true;
        }
        last[kind] = [piece];
        if (wrong) break;
      }
      if (wrong) bad.push(unit);
    }
    if (++n % 256 === 0) await step();
  }
  return bad;
}

/** The word of `data` around `at..end`: up to the separators on either side. */
function wordAround(data: string, at: number, end: number): [number, number] {
  let from = at;
  while (from > 0 && !SEPARATOR.test(data[from - 1]!)) from--;
  let to = end;
  while (to < data.length && !SEPARATOR.test(data[to]!)) to++;
  return [from, to];
}

/**
 * The words of the texts that stand on screen out of reading order, per text (index into `texts`), as ranges of the
 * text's own characters. `step` gives the interface its turn and asks for a stop.
 */
export async function wordsOutOfOrder(texts: readonly ScreenText[], doc: Document, win: Window, step: () => Promise<void>): Promise<Map<number, Array<[number, number]>>> {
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
    if (side && parent && /flex|grid/.test(win.getComputedStyle(parent).display)) side = null;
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
  // Condition 5: a number across the edge of two texts is measured digit by digit in both.
  for (let k = 0; k + 1 < texts.length; k++) {
    const a = texts[k]!.text.data;
    const b = texts[k + 1]!.text.data;
    if (isDigit(lastCharacter(a)) && isDigit(String.fromCodePoint(b.codePointAt(0) ?? 32))) {
      whole[k] = null;
      whole[k + 1] = null;
    }
  }
  const hidden = new Map<number, Array<[number, number]>>();
  const hide = (k: number, from: number, to: number) => {
    let list = hidden.get(k);
    if (!list) hidden.set(k, (list = []));
    list.push([from, to]);
  };
  for (let round = 0; round < 2; round++) {
    const pieces = await piecesOf(texts, whole, doc, win, sizes, clips, step);
    const groups = await unitsOf(pieces, step);
    const bad = await outOfOrder(pieces, groups, texts, step);
    if (round === 0) {
      // A whole box out of order: its text is measured letter by letter, and the units are found again.
      let again = false;
      for (const unit of bad) {
        for (const i of unit) {
          const piece = pieces[i]!;
          if (piece.whole && whole[piece.k] !== null) {
            whole[piece.k] = null;
            again = true;
          }
        }
      }
      if (again) continue;
    }
    for (const unit of bad) {
      for (const i of unit) {
        const piece = pieces[i]!;
        const data = texts[piece.k]!.text.data;
        // A piece inside the word left out just before is left out with it (the letters of a word come in order).
        const list = hidden.get(piece.k);
        const previous = list?.[list.length - 1];
        if (previous && piece.at >= previous[0] && piece.end <= previous[1]) continue;
        if (piece.whole) hide(piece.k, 0, data.length);
        else hide(piece.k, ...wordAround(data, piece.at, piece.end));
      }
      await step();
    }
    break;
  }
  return hidden;
}
