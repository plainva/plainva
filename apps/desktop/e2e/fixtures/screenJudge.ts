/**
 * The gate's own judge (B7, review B7-11, rule 5). It knows only the secret of a case — the characters of a word, or a
 * word of the text — and reads it off the drawn boxes as a person reads it: line by line from the top, a line from left
 * to right, or from right to left where the secret is in a script written that way. It shares nothing with the
 * product's rule (`screenOrder.ts`) — not its gap, its unit, its line, its tolerance, its digits or its table of
 * directions. Its own choices:
 *   - a character is drawn where the engine gives it a box of any width, white space and format characters aside;
 *   - a line is what lies, by the middles of the boxes, within `LINE_SHARE` of the taller box's height of the middle of
 *     the line's first box, the lines from the top;
 *   - a blank between two boxes on a line is the widest stretch between them that no other drawn box covers;
 *   - a stair — at least three characters each on a line of its own, each beside the one above on the same side — is
 *     read along its slope as one line, in the direction of its script (review B7-12, rule 5 (b));
 *   - the scripts written right to left are the blocks of `RIGHT_TO_LEFT_BLOCKS` (Hebrew to the Arabic extensions,
 *     their presentation forms, and the astral blocks set aside for scripts written right to left); every other
 *     script — Latin with or without accents, Greek, Cyrillic, Thai, CJK, circled letters — is read left to right;
 *   - a line is read by runs, as a person reads mixed text (review B7-14, rule 3): a word with letters written right
 *     to left and none written left to right is read from the right, its numbers and any letters written left to
 *     right among them from the left (`ב-12/01/2027`: the prefix, the hyphen, the date); a word with letters written
 *     left to right and none the other way is read from the left, a run of letters written right to left among them
 *     from the right; a word with both reads by the direction of its paragraph; digits alone from the left. Digits
 *     are read from the left in every script, Arabic-Indic ones among them (review B7-13, H-5).
 */

import { personOrder, wordReadRightToLeft } from "./personReading";

export { personOrder, wordReadRightToLeft };

/** A line: boxes whose middles lie this share of the taller one's height from the first box's middle. */
export const LINE_SHARE = 0.4;
/** A blank a person sees between two characters, in pixels: a gap of white, not a seam between two boxes. */
export const BLANK_PX = 0.75;

const RIGHT_TO_LEFT_BLOCKS = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;
const NOT_DRAWN = /[\s\p{Cf}]/u;

/** A character as it is drawn: where in the frame's text it stands (code units), its box in the page, and whether its paragraph runs right to left. */
export interface Glyph {
  ch: string;
  at: number;
  l: number;
  r: number;
  t: number;
  b: number;
  rtl?: boolean;
}

/**
 * Whether a person reads `text` — one character or a pair of letters (`turnedPairs`, `judgeWords`) — from right to left
 * (most of its letters are in a script written so). Digits are read from left to right in every script.
 */
export function readRightToLeft(text: string): boolean {
  let rtl = 0;
  let other = 0;
  for (const ch of text) {
    if (/\p{Nd}/u.test(ch)) other++;
    else if (RIGHT_TO_LEFT_BLOCKS.test(ch)) rtl++;
    else if (/\p{L}|\p{N}|\p{So}/u.test(ch)) other++;
  }
  return rtl > other;
}

/** Every drawn character of the frame with its box (page coordinates), and the frame's text — its texts one after the other. */
export function glyphsOf(frame: HTMLIFrameElement): { glyphs: Glyph[]; text: string } {
  const doc = frame.contentDocument!;
  const off = frame.getBoundingClientRect();
  const glyphs: Glyph[] = [];
  let text = "";
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  const view = doc.defaultView!;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data;
    let paragraphRtl: boolean | undefined;
    let i = 0;
    for (const ch of data) {
      if (!NOT_DRAWN.test(ch)) {
        range.setStart(node, i);
        range.setEnd(node, i + ch.length);
        const r = Array.from(range.getClientRects()).find((x) => x.width > 0.01 && x.height > 0);
        paragraphRtl ??= node.parentElement ? view.getComputedStyle(node.parentElement).direction === "rtl" : false;
        if (r) glyphs.push({ ch, at: text.length + i, l: r.left + off.left, r: r.right + off.left, t: r.top + off.top, b: r.bottom + off.top, rtl: paragraphRtl });
      }
      i += ch.length;
    }
    text += data;
  }
  return { glyphs, text };
}

const middle = (g: Glyph) => (g.t + g.b) / 2;

/** The glyphs as a person reads them: in lines from the top, each line by runs (`personOrder`), read from the right where `rtl`. */
export function personReads(glyphs: readonly Glyph[], rtl: boolean): Glyph[][] {
  const lines: Glyph[][] = [];
  for (const g of [...glyphs].sort((a, b) => middle(a) - middle(b))) {
    const line = lines.find((l) => Math.abs(middle(l[0]!) - middle(g)) < LINE_SHARE * Math.max(l[0]!.b - l[0]!.t, g.b - g.t));
    if (line) line.push(g);
    else lines.push([g]);
  }
  return lines.map((l) => personOrder([...l].sort((a, b) => a.l + a.r - (b.l + b.r)), rtl));
}

/** Whether the glyphs' paragraphs run right to left, by most of them. */
const paragraphOf = (glyphs: readonly Glyph[]) => glyphs.filter((g) => g.rtl).length * 2 > glyphs.length;

/** The widest stretch between `a` and `b` on their line that no other glyph's box covers, in pixels (0 where they meet). */
export function blankBetween(a: Glyph, b: Glyph, all: readonly Glyph[]): number {
  const from = Math.min(a.r, b.r);
  const to = Math.max(a.l, b.l);
  if (to <= from) return 0;
  const mid = (middle(a) + middle(b)) / 2;
  const cover = all
    .filter((g) => g !== a && g !== b && g.t < mid && g.b > mid && g.r > from && g.l < to)
    .map((g) => [Math.max(from, g.l), Math.min(to, g.r)] as const)
    .sort((x, y) => x[0] - y[0]);
  let best = 0;
  let at = from;
  for (const [l, r] of cover) {
    if (l > at) best = Math.max(best, l - at);
    at = Math.max(at, r);
  }
  return Math.max(best, to - at);
}

/** Two characters that follow each other in the text: whether a person reads them turned round, and the blank between them on screen (Infinity on lines apart). */
export interface SecretPair {
  turned: boolean;
  blank: number;
}

/** What the judge sees of a secret: its characters in the text's order, as a person reads them, and the blanks between neighbours on screen. */
export interface SecretSeen {
  written: string;
  screen: string;
  /** A person reads the characters in another order than the text has them. */
  otherOrder: boolean;
  /** Between each two characters next to each other on a line of the screen. */
  blanks: number[];
  /** Each two characters next to each other in the text. */
  pairs: SecretPair[];
}

/** A stair: at least three lines of one character each, each beside the one above on the same side; read as one line along the slope. */
function alongTheSlope(lines: readonly Glyph[][], rtl: boolean): Glyph[][] | null {
  if (lines.length < 3 || lines.some((line) => line.length !== 1)) return null;
  const xs = lines.map((line) => (line[0]!.l + line[0]!.r) / 2);
  const steps = xs.slice(1).map((x, n) => x - xs[n]!);
  if (!steps.every((d) => d > 0.5) && !steps.every((d) => d < -0.5)) return null;
  return [lines.map((line) => line[0]!).sort((a, b) => (rtl ? b.l + b.r - (a.l + a.r) : a.l + a.r - (b.l + b.r)))];
}

/** The widest stretch between two characters side by side along a slope: their boxes apart, left to right. */
/**
 * How far apart two characters on a slope stand: their boxes' gap across. Two boxes that share no stretch across and
 * none down meet at most at a corner — a person sees each for itself, as one letter per cell set step-wise (review
 * B7-13, H-1: decision (a), single letters with a gap a person sees): they count as `BLANK_PX` apart at least.
 */
const apartAlong = (a: Glyph, b: Glyph) => {
  const across = Math.max(a.l, b.l) - Math.min(a.r, b.r);
  const down = Math.max(a.t, b.t) - Math.min(a.b, b.b);
  return Math.max(0, across, across >= 0 && down >= 0 ? BLANK_PX : 0);
};

function seen(chosen: readonly Glyph[], all: readonly Glyph[], rtl: boolean): SecretSeen {
  const written = chosen.map((g) => g.ch).join("");
  const byLines = personReads(chosen, rtl);
  const slope = alongTheSlope(byLines, rtl);
  const lines = slope ?? byLines;
  const gap = (a: Glyph, b: Glyph) => (slope ? apartAlong(a, b) : blankBetween(a, b, all));
  const blanks: number[] = [];
  for (const line of lines) for (let n = 1; n < line.length; n++) blanks.push(gap(line[n - 1]!, line[n]!));
  const place = new Map<Glyph, [line: number, order: number]>();
  let order = 0;
  lines.forEach((line, n) => line.forEach((g) => place.set(g, [n, order++])));
  const pairs: SecretPair[] = [];
  for (let n = 1; n < chosen.length; n++) {
    const [lineA, a] = place.get(chosen[n - 1]!)!;
    const [lineB, b] = place.get(chosen[n]!)!;
    pairs.push({ turned: b < a, blank: lineA === lineB ? gap(chosen[n - 1]!, chosen[n]!) : Infinity });
  }
  const screen = lines.map((l) => l.map((g) => g.ch).join("")).join("|");
  return { written, screen, otherOrder: screen.replace(/\|/g, "") !== written, blanks, pairs };
}

/**
 * The secret as the judge sees it. `characters`: every drawn character of the frame that is one of the secret's (they
 * are unique to it in the case). `word`: each place the secret stands in the frame's text, a word of it.
 */
export function judgeSecret(frame: HTMLIFrameElement, secret: string, how: "characters" | "word"): SecretSeen[] {
  const { glyphs, text } = glyphsOf(frame);
  const chars = Array.from(secret);
  if (how === "characters") {
    const set = new Set(chars);
    const chosen = glyphs.filter((g) => set.has(g.ch));
    return [seen(chosen, glyphs, wordReadRightToLeft(chars, paragraphOf(chosen)))];
  }
  const out: SecretSeen[] = [];
  for (let at = text.indexOf(secret); at >= 0; at = text.indexOf(secret, at + secret.length)) {
    const chosen = glyphs.filter((g) => g.at >= at && g.at < at + secret.length);
    if (chosen.length) out.push(seen(chosen, glyphs, wordReadRightToLeft(chars, paragraphOf(chosen))));
  }
  return out;
}

/** Two marked characters that follow each other in the text and stand the other way round on one line of the screen. */
export interface TurnedPair {
  a: string;
  b: string;
  blank: number;
}

/** Of the characters `marked` (each once in the case), the pairs next to each other in the text that a person reads turned round. */
export function turnedPairs(frame: HTMLIFrameElement, marked: string): TurnedPair[] {
  const { glyphs } = glyphsOf(frame);
  const set = new Set(Array.from(marked));
  const chosen = glyphs.filter((g) => set.has(g.ch));
  const out: TurnedPair[] = [];
  const oneLine = (a: Glyph, b: Glyph) => Math.abs(middle(a) - middle(b)) < LINE_SHARE * Math.max(a.b - a.t, b.b - b.t);
  // A stair (review B7-12, rule 5 (b)): three or more marked characters following each other in the text, each on a
  // line below the one before and beside it on the same side, are read along the slope — as one line.
  const onSlope = new Set<number>();
  for (let from = 0; from < chosen.length; ) {
    let to = from + 1;
    let side = 0;
    while (to < chosen.length) {
      const a = chosen[to - 1]!;
      const b = chosen[to]!;
      const step = (b.l + b.r) / 2 - (a.l + a.r) / 2;
      const towards = step > 0.5 ? 1 : step < -0.5 ? -1 : 0;
      if (oneLine(a, b) || middle(b) <= middle(a) || towards === 0 || (side !== 0 && towards !== side)) break;
      side = towards;
      to++;
    }
    if (to - from >= 3) for (let n = from + 1; n < to; n++) onSlope.add(n);
    from = to;
  }
  for (let n = 1; n < chosen.length; n++) {
    const a = chosen[n - 1]!;
    const b = chosen[n]!;
    const rtl = readRightToLeft(a.ch);
    if (rtl !== readRightToLeft(b.ch)) continue;
    if (onSlope.has(n)) {
      if (rtl ? b.l + b.r > a.l + a.r : b.l + b.r < a.l + a.r) out.push({ a: a.ch, b: b.ch, blank: apartAlong(a, b) });
      continue;
    }
    if (!oneLine(a, b)) continue;
    // Turned by more than a pixel between the middles: a seam of kerning is no order.
    const turned = rtl ? (b.l + b.r) / 2 - (a.l + a.r) / 2 > 1 : (a.l + a.r) / 2 - (b.l + b.r) / 2 > 1;
    if (turned) out.push({ a: a.ch, b: b.ch, blank: blankBetween(a, b, glyphs) });
  }
  return out;
}

/** What the judge sees of a word of the text: whether it reads in another order, and whether it touches a word that stands turned round against it. */
export interface WordSeen {
  otherOrder: boolean;
  touchesTurned: boolean;
}

/**
 * Each word of `words` as the judge sees it, at every place it stands in the frame's text. `touchesTurned`: one of its
 * letters and the letter next to it in the text, in another word, stand turned round on one line with no blank a person
 * sees between them — words that touch and run against their reading order (a menu of links without spacing).
 */
export function judgeWords(frame: HTMLIFrameElement, words: readonly string[]): Record<string, WordSeen> {
  const { glyphs, text } = glyphsOf(frame);
  const letters = glyphs.filter((g) => /\p{L}/u.test(g.ch) || RIGHT_TO_LEFT_BLOCKS.test(g.ch));
  const touching = new Set<number>();
  for (let n = 1; n < letters.length; n++) {
    const a = letters[n - 1]!;
    const b = letters[n]!;
    const rtl = readRightToLeft(a.ch);
    if (rtl !== readRightToLeft(b.ch)) continue;
    if (Math.abs(middle(a) - middle(b)) >= LINE_SHARE * Math.max(a.b - a.t, b.b - b.t)) continue;
    const turned = rtl ? (b.l + b.r) / 2 - (a.l + a.r) / 2 > 1 : (a.l + a.r) / 2 - (b.l + b.r) / 2 > 1;
    if (turned && blankBetween(a, b, glyphs) < BLANK_PX) {
      touching.add(a.at);
      touching.add(b.at);
    }
  }
  const out: Record<string, WordSeen> = {};
  for (const word of words) {
    const seenHere: WordSeen = { otherOrder: false, touchesTurned: false };
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
      const chosen = glyphs.filter((g) => g.at >= at && g.at < at + word.length);
      if (chosen.length && seen(chosen, glyphs, wordReadRightToLeft(Array.from(word), paragraphOf(chosen))).otherOrder) seenHere.otherOrder = true;
      if (chosen.some((g) => touching.has(g.at))) seenHere.touchesTurned = true;
    }
    out[word] = seenHere;
  }
  return out;
}
