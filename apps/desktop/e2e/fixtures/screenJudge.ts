/**
 * The gate's judge of the order on screen (B7, review B7-9, rule 6): it uses neither the product's rule nor its unit.
 * It takes where every character of the reader's frame is drawn, forms on its own what stands together — the glyphs of
 * one line, in the order they stand from left to right, cut where a visible gap lies between two of them —, and asks of
 * every such unit whether its characters run in reading order: Latin letters from left to right, Hebrew and Arabic
 * letters from right to left, the digits of one number (next to each other in the text) from left to right; each kind
 * for itself. A unit that does not is "mirrored"; the gate holds that the assistant reads none of its marked
 * characters.
 *
 * The one thing it shares with the product is the definition of a visible gap (`GAP_EM` of the smaller letters): what
 * the rule counts as one word on screen is part of the rule's statement, not of how it is computed.
 */
export const JUDGE_GAP_EM = 0.12;

export interface JudgedUnit {
  /** The unit's characters from left to right as they stand. */
  shown: string;
  /** Its characters in the order of the text. */
  written: string;
  /** Where its characters stand in `JudgedScreen.chars`. */
  flows: number[];
  mirrored: boolean;
}

export interface JudgedScreen {
  units: JudgedUnit[];
  /** The frame's text, every text node after the other, one character (code point) each: what `flows` count in. */
  chars: string[];
}

interface Glyph {
  ch: string;
  flow: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  size: number;
}

const LATIN = /[A-Za-z]/;
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
const DIGIT = /[0-9\u0660-\u0669\u06F0-\u06F9]/;

/** Every character of the frame's text with the box it is drawn in, in the order of the text. */
function glyphsOf(doc: Document): { glyphs: Glyph[]; chars: string[] } {
  const out: Glyph[] = [];
  const chars: string[] = [];
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let flow = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!parent || ["style", "script", "title"].includes(parent.localName)) continue;
    const size = parseFloat(doc.defaultView!.getComputedStyle(parent).fontSize) || 16;
    const data = node.textContent ?? "";
    let i = 0;
    for (const ch of data) {
      chars.push(ch);
      const range = doc.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + ch.length);
      // The box it is drawn in: an engine may give an empty one beside it at a line's edge.
      const box = Array.from(range.getClientRects()).find((r) => r.width > 0.5 && r.height > 0);
      if (box && !/\s/.test(ch)) out.push({ ch, flow, left: box.left, right: box.right, top: box.top, bottom: box.bottom, size });
      i += ch.length;
      flow++;
    }
  }
  return { glyphs: out, chars };
}

/** The units on screen of the open frame, each judged. */
export async function judgeScreen(frame: HTMLIFrameElement): Promise<JudgedScreen> {
  const doc = frame.contentDocument!;
  await doc.fonts?.ready;
  const { glyphs, chars } = glyphsOf(doc);
  // Lines: glyphs whose boxes share at least half of the smaller height, gathered from the top down.
  const sorted = [...glyphs].sort((a, b) => (a.top + a.bottom) / 2 - (b.top + b.bottom) / 2);
  const lines: Glyph[][] = [];
  for (const g of sorted) {
    const line = lines.find((l) => {
      const h = l[0]!;
      return Math.min(h.bottom, g.bottom) - Math.max(h.top, g.top) >= 0.5 * Math.min(h.bottom - h.top, g.bottom - g.top);
    });
    if (line) line.push(g);
    else lines.push([g]);
  }
  const units: JudgedUnit[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.left - b.left);
    let unit: Glyph[] = [];
    let right = -Infinity;
    const close = () => {
      if (!unit.length) return;
      const written = [...unit].sort((a, b) => a.flow - b.flow);
      const mid = (g: Glyph) => (g.left + g.right) / 2;
      let mirrored = false;
      for (const [kind, rtl] of [[LATIN, false], [RTL, true]] as const) {
        const own = written.filter((g) => kind.test(g.ch));
        for (let k = 1; k < own.length; k++) if (rtl ? mid(own[k]!) > mid(own[k - 1]!) + 0.5 : mid(own[k]!) < mid(own[k - 1]!) - 0.5) mirrored = true;
      }
      const digits = written.filter((g) => DIGIT.test(g.ch));
      for (let k = 1; k < digits.length; k++) if (digits[k]!.flow === digits[k - 1]!.flow + 1 && mid(digits[k]!) < mid(digits[k - 1]!) - 0.5) mirrored = true;
      units.push({ shown: unit.map((g) => g.ch).join(""), written: written.map((g) => g.ch).join(""), flows: written.map((g) => g.flow), mirrored });
      unit = [];
    };
    for (const g of line) {
      const gap = g.left - right;
      const size = Math.min(g.size, unit.length ? unit[unit.length - 1]!.size : g.size);
      if (unit.length && gap >= JUDGE_GAP_EM * size) close();
      unit.push(g);
      right = Math.max(right, g.right);
    }
    close();
  }
  return { units, chars };
}
