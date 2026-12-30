/**
 * The gate's judge for a mail's text outside its HTML part (B7, review B7-14, rules 3–5): the words of one field — a
 * subject, a sender, the recipients, a file's name, the plain text — as a person reads them on the screen of either
 * shell. It reads with the one reading of the gate's judges (`personReading.ts`: lines from the top, each line by runs,
 * from the right where the word is written right to left, digits from the left), which the page holds as
 * `window.__personReading`. It shares nothing with the product.
 *
 * For each word: whether it stands in the field at all (`found`), whether every letter and digit of it is drawn where a
 * person can see it — not cut away by a box that clips, an ellipsis among them (`visible`) — and whether a person reads
 * its letters and digits as they are written (`inOrder`), at every place it stands. Punctuation is not compared: at the
 * edge of a run it stands where the paragraph puts it, as the judge of the HTML part compares a case's letters alone.
 *
 * A field that may shorten its line (a list row, `mayShorten`) cuts it with an ellipsis. Chromium draws the cut-off
 * letters past the box, where the clip hides them; WebKit lays them out with no width at the ellipsis. Such a letter
 * counts as drawn where no one sees it, in its place, only when that is proven: the nearest box above it that cuts
 * with an ellipsis (`text-overflow: ellipsis`, `white-space: nowrap`, `overflow-x: hidden`) runs past its width, and
 * the letter comes after every letter that box shows, in the text and on its line, and stands where the ellipsis
 * does, within 2 em of the box's right content edge; a box that shows no letter cuts none so. Anything
 * else without width (a font size of 0, a box of width 0) still counts as not drawn, and a field that may not shorten
 * (the reader) never has a letter read this way. Left-to-right boxes only: a right-to-left ellipsis is not read so.
 *
 * `fieldWordsRead` and `fieldModelRead` each stand alone (they refer to nothing outside themselves but the page's
 * `window`), so a test can hand them to any page as their source: the desktop app's and the phone's production build.
 */
export interface FieldWordRead {
  word: string;
  found: boolean;
  visible: boolean;
  inOrder: boolean;
  /** How a person reads each place of the word, lines apart by `|`. */
  screen: string[];
}

export function fieldWordsRead(root: Element, words: readonly string[], mayShorten = false): FieldWordRead[] {
  type Glyph = { at: number; ch: string; l: number; r: number; t: number; b: number; shown: boolean; in: Element; cutBy?: Element };
  const reading = (window as unknown as { __personReading: { personOrder: <G extends { ch: string }>(line: readonly G[], rtl: boolean) => G[]; wordReadRightToLeft: (chars: readonly string[], paragraphRtl: boolean) => boolean } }).__personReading;
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  // The part of the page an element's text can be seen in, axis by axis: inside every box above it that clips that
  // axis; a box that scrolls an axis brings what lies along it into view with one touch, so it clips that axis no more
  // above it (review B7-15: the phone's reader scrolls down, but cuts what runs past its right edge). The window's
  // width clips too: nothing reaches past it but by a scroll the page has not got.
  type Clip = { left: number; right: number; top: number; bottom: number };
  const clips = new Map<Element, Record<string, Clip[]>>();
  const clipOf = (element: Element | null, freeX = false, freeY = false): Clip[] => {
    if (!element) return freeX ? [] : [{ left: 0, right: view.innerWidth, top: -Infinity, bottom: Infinity }];
    const key = `${freeX ? 1 : 0}${freeY ? 1 : 0}`;
    const cached = clips.get(element);
    if (cached?.[key]) return cached[key]!;
    const style = view.getComputedStyle(element);
    const scrolls = (o: string) => o === "auto" || o === "scroll";
    const cuts = (o: string) => o === "hidden" || o === "clip";
    const box = element.getBoundingClientRect();
    const own: Clip[] = [];
    const cutX = !freeX && cuts(style.overflowX);
    const cutY = !freeY && cuts(style.overflowY);
    if (cutX || cutY) own.push({ left: cutX ? box.left : -Infinity, right: cutX ? box.right : Infinity, top: cutY ? box.top : -Infinity, bottom: cutY ? box.bottom : Infinity });
    const all = [...own, ...clipOf(element.parentElement, freeX || scrolls(style.overflowX), freeY || scrolls(style.overflowY))];
    clips.set(element, { ...cached, [key]: all });
    return all;
  };
  // The box that cuts this text with an ellipsis, if one is the nearest box above it that could (see the head).
  const ellipsisOf = (element: Element | null): Element | null => {
    for (let at = element; at; at = at === root ? null : at.parentElement) {
      const style = view.getComputedStyle(at);
      if (style.textOverflow !== "ellipsis") continue;
      const cuts = style.whiteSpace === "nowrap" && style.overflowX === "hidden" && style.direction === "ltr" && at.scrollWidth > at.clientWidth;
      return cuts ? at : null;
    }
    return null;
  };
  const glyphs: Glyph[] = [];
  let text = "";
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = doc.createRange();
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const data = (node as Text).data;
    const clip = clipOf(node.parentElement);
    let i = 0;
    for (const ch of data) {
      if (!/\p{Cf}/u.test(ch)) {
        if (!/\s/u.test(ch)) {
          range.setStart(node, i);
          range.setEnd(node, i + ch.length);
          const rects = Array.from(range.getClientRects());
          const box = rects.find((x) => x.width > 0.01 && x.height > 0);
          if (box) {
            const cx = (box.left + box.right) / 2;
            const cy = (box.top + box.bottom) / 2;
            const shown = clip.every((c) => cx >= c.left && cx <= c.right && cy >= c.top && cy <= c.bottom);
            glyphs.push({ at: text.length, ch, l: box.left, r: box.right, t: box.top, b: box.bottom, shown, in: node.parentElement! });
          } else if (mayShorten) {
            const flat = rects.find((x) => x.height > 0);
            const cutBy = flat ? ellipsisOf(node.parentElement) : null;
            if (flat && cutBy) glyphs.push({ at: text.length, ch, l: flat.left, r: flat.left, t: flat.top, b: flat.bottom, shown: false, in: node.parentElement!, cutBy });
          }
        }
        text += ch;
      }
      i += ch.length;
    }
  }
  // A letter without width is behind its box's ellipsis only in the cut-off tail and where the ellipsis stands: after
  // the last letter the box shows, in the text and along its line, and within 2 em of the box's content edge on the
  // right. Not before that last letter, which the ellipsis may cover in part (WebKit: it ends at 134 px, the cut ones
  // stand at 133); not on another line (a <br> in the row); not in a box that shows no letter at all (review
  // telefon-e2e-webkit-1, H1: each of these let a letter of width 0 through that no ellipsis hides).
  for (const box of new Set(glyphs.flatMap((g) => (g.cutBy ? [g.cutBy] : [])))) {
    // What the box shows: a later text of the box is laid out past it with its width (WebKit cuts only the text the
    // ellipsis falls in), where the clip hides it.
    const drawn = glyphs.filter((g) => !g.cutBy && g.shown && box.contains(g.in));
    const last = drawn.reduce<Glyph | null>((a, g) => (!a || g.at > a.at ? g : a), null);
    const style = view.getComputedStyle(box);
    const edge = box.getBoundingClientRect().right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight);
    const atEllipsis = (g: Glyph) => g.l >= edge - 2 * parseFloat(style.fontSize);
    const onLine = (g: Glyph, of: Glyph) => Math.abs((g.t + g.b) / 2 - (of.t + of.b) / 2) <= 0.4 * (of.b - of.t);
    const behind = (g: Glyph) => last !== null && g.at > last.at && g.l >= last.l && onLine(g, last) && atEllipsis(g);
    for (const g of glyphs) if (g.cutBy === box && !behind(g)) g.cutBy = undefined;
  }
  for (let k = glyphs.length - 1; k >= 0; k -= 1) if (glyphs[k]!.l === glyphs[k]!.r && !glyphs[k]!.cutBy) glyphs.splice(k, 1);
  const paragraphRtl = view.getComputedStyle(root).direction === "rtl";
  const middle = (g: Glyph) => (g.t + g.b) / 2;
  const read = (chosen: Glyph[], rtl: boolean) => {
    const lines: Glyph[][] = [];
    for (const g of [...chosen].sort((a, b) => middle(a) - middle(b))) {
      const line = lines.find((l) => Math.abs(middle(l[0]!) - middle(g)) < 0.4 * Math.max(l[0]!.b - l[0]!.t, g.b - g.t));
      if (line) line.push(g);
      else lines.push([g]);
    }
    return lines.map((line) => reading.personOrder([...line].sort((a, b) => a.l + a.r - (b.l + b.r)), rtl).map((g) => g.ch).join("")).join("|");
  };
  return words.map((given) => {
    const word = given.replace(/\p{Cf}/gu, "");
    // Letters and digits: what a word is read by (punctuation at a run's edge stands where the paragraph puts it).
    const drawn = Array.from(word).filter((ch) => /[\p{L}\p{N}]/u.test(ch)).join("");
    if (!drawn) return { word: given, found: true, visible: true, inOrder: true, screen: [] };
    const rtl = reading.wordReadRightToLeft(Array.from(drawn), paragraphRtl);
    const screen: string[] = [];
    let visible = true;
    for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + word.length)) {
      const chosen = glyphs.filter((g) => g.at >= at && g.at < at + word.length && /[\p{L}\p{N}]/u.test(g.ch));
      if (chosen.length < Array.from(drawn).length || chosen.some((g) => !g.shown)) visible = false;
      screen.push(read(chosen, rtl));
    }
    return { word, found: screen.length > 0, visible: screen.length > 0 && visible, inOrder: screen.length > 0 && screen.every((s) => s.replace(/\|/g, "") === drawn), screen };
  });
}

/**
 * The same words in the model of the field the assistant's measurement lays out (`fieldsInEngine.ts`): the field's own
 * text in a plain block of the page's direction, in the field's font and width, the plain text with its lines kept.
 * Laid out in the page beside the field, read by `fieldWordsRead` (which the page holds as `window.__fieldWordsRead`).
 */
export function fieldModelRead(root: Element, raw: string, lines: boolean, words: readonly string[]): FieldWordRead[] {
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const style = view.getComputedStyle(root);
  const model = doc.createElement("div");
  model.textContent = raw;
  for (const [name, value] of [
    ["position", "absolute"],
    ["left", "0"],
    ["top", "0"],
    ["visibility", "hidden"],
    ["width", `${Math.max(root.getBoundingClientRect().width, 100)}px`],
    ["font-family", style.fontFamily],
    ["font-size", style.fontSize],
    ["direction", view.getComputedStyle(doc.documentElement).direction],
    ["unicode-bidi", "normal"],
    ["white-space", lines ? "pre-wrap" : "normal"],
    ["overflow-wrap", "anywhere"],
  ] as const)
    model.style.setProperty(name, value, "important");
  doc.body.appendChild(model);
  try {
    return (window as unknown as { __fieldWordsRead: (root: Element, words: readonly string[]) => FieldWordRead[] }).__fieldWordsRead(model, words);
  } finally {
    model.remove();
  }
}
