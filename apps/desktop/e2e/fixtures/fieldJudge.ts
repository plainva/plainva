/**
 * The gate's judge for a mail's text outside its HTML part (B7, review B7-13, S-3): the words of one field — a subject,
 * a sender, the recipients, a file's name, the plain text — as they stand on the screen of either shell, against the
 * same field holding what the assistant reads, drawn without anything that steers direction.
 *
 * The rule it judges is the maintainer's way (b): the app and the assistant get the same text, without direction
 * steering in effect. So the judge lays the field out a second time beside itself — a deep copy in the same place,
 * styled by the same rules, whose texts have every format character removed (what the assistant's fence removes) and
 * whose elements carry no `dir`, no `direction` but the page's own and no `unicode-bidi` — and compares, word by word,
 * the order its characters are drawn in, line by line from the top and on a line from left to right. A word that is
 * drawn in another order on screen than in that plain copy is read by a person in another order than the plain text
 * the assistant gets: an override, an embedding, an isolate or a mark took effect on screen. Text in the plain flow of
 * the Unicode Bidirectional Algorithm — a Hebrew line, an Arabic phone number, a Persian date — is drawn alike in both
 * and passes, as a reader of that script reads it.
 *
 * It is ONE self-contained function, so that a test can hand it to any page (`page.evaluate`): the desktop app's and
 * the phone's production build alike. It shares nothing with the product.
 *
 * For each word it also says whether it stands in the field's text at all (`found`): a field that shows fewer words
 * than the assistant reads loses them.
 */
export interface FieldWordSeen {
  word: string;
  found: boolean;
  /** The word's characters in the order they are drawn on screen and in the plain copy, lines apart by `|`. */
  screen: string[];
  plain: string[];
  otherOrder: boolean;
}

export function fieldWordsSeen(root: Element, words: readonly string[]): FieldWordSeen[] {
  const FORMAT = /\p{Cf}/u;
  const NOT_DRAWN = /\s/u;
  type Glyph = { at: number; ch: string; l: number; r: number; t: number; b: number };
  const doc = root.ownerDocument;
  const view = doc.defaultView!;
  const drawn = (element: Element) => {
    const glyphs: Glyph[] = [];
    let text = "";
    const walker = doc.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = doc.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const data = (node as Text).data;
      let i = 0;
      for (const ch of data) {
        if (!FORMAT.test(ch)) {
          if (!NOT_DRAWN.test(ch)) {
            range.setStart(node, i);
            range.setEnd(node, i + ch.length);
            const box = Array.from(range.getClientRects()).find((x) => x.width > 0.01 && x.height > 0);
            if (box) glyphs.push({ at: text.length, ch, l: box.left, r: box.right, t: box.top, b: box.bottom });
          }
          text += ch;
        }
        i += ch.length;
      }
    }
    return { glyphs, text };
  };
  const shown = drawn(root);

  // The plain copy: the same element in the same place, its texts as the assistant reads them, nothing steering.
  const copy = root.cloneNode(true) as HTMLElement;
  const pageDirection = view.getComputedStyle(doc.documentElement).direction;
  for (const element of [copy, ...Array.from(copy.querySelectorAll("*"))] as HTMLElement[]) {
    element.removeAttribute("dir");
    element.style.setProperty("direction", pageDirection, "important");
    element.style.setProperty("unicode-bidi", "normal", "important");
  }
  const texts = doc.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  for (let node = texts.nextNode(); node; node = texts.nextNode()) (node as Text).data = (node as Text).data.replace(/\p{Cf}/gu, "");
  copy.style.setProperty("visibility", "hidden", "important");
  root.parentNode!.insertBefore(copy, root.nextSibling);
  const plain = drawn(copy);
  copy.remove();

  const middle = (g: Glyph) => (g.t + g.b) / 2;
  const order = (chosen: Glyph[]) => {
    const lines: Glyph[][] = [];
    for (const g of [...chosen].sort((a, b) => middle(a) - middle(b))) {
      const line = lines.find((l) => Math.abs(middle(l[0]!) - middle(g)) < 0.4 * Math.max(l[0]!.b - l[0]!.t, g.b - g.t));
      if (line) line.push(g);
      else lines.push([g]);
    }
    lines.sort((a, b) => middle(a[0]!) - middle(b[0]!));
    return lines.map((line) => line.sort((a, b) => a.l + a.r - (b.l + b.r)).map((g) => g.ch).join("")).join("|");
  };
  const places = (laid: { glyphs: Glyph[]; text: string }, word: string) => {
    const out: string[] = [];
    for (let at = laid.text.indexOf(word); at >= 0; at = laid.text.indexOf(word, at + word.length)) out.push(order(laid.glyphs.filter((g) => g.at >= at && g.at < at + word.length)));
    return out;
  };
  return words.map((given) => {
    const word = given.replace(/\p{Cf}/gu, "");
    if (!word.trim()) return { word: given, found: true, screen: [], plain: [], otherOrder: false };
    const screen = places(shown, word);
    const plainPlaces = places(plain, word);
    return { word, found: screen.length > 0, screen, plain: plainPlaces, otherOrder: screen.length !== plainPlaces.length || screen.some((s, n) => s !== plainPlaces[n]) };
  });
}
