import { visit } from "unist-util-visit";

/** How many nodes one `splice` takes at a time: a call's arguments live on the stack. */
const SPLICE_PIECE = 10_000;

/** `[!info]`: ASCII letters and `-` between `[!` and `]`. */
function calloutAt(text: string, at: number): { index: number; end: number; raw: string } | null {
  if (text[at] !== "[" || text[at + 1] !== "!") return null;
  let end = at + 2;
  while (end < text.length && /[a-zA-Z-]/.test(text[end])) end++;
  if (end === at + 2 || text[end] !== "]") return null;
  return { index: at, end: end + 1, raw: text.slice(at, end + 1) };
}

/**
 * The callout markers `[!info]` of one text, left to right — what
 * `/\[![a-zA-Z-]+\]/g` finds, read in one pass (plan Befunde 24.09., E6).
 *
 * Wiki links and embeds were cut out of the text here as well, until
 * 2026-10-12: they are read by the tokenizer now and reach the tree as nodes
 * of their own (`wikiLinkSyntax.ts`), so a text node holds none any more. A
 * `[[…]]` that still stands in a text's value was written with a backslash or
 * a character reference (`\[[Note]]`), and is the text its writer meant.
 */
function* preservedTokens(text: string): Generator<{ index: number; end: number; raw: string }> {
  for (let at = text.indexOf("[!"); at >= 0; ) {
    const token = calloutAt(text, at);
    if (token) yield token;
    at = text.indexOf("[!", token ? token.end : at + 1);
  }
}

/**
 * Keeps a callout's marker as it is written when a tree is serialized: the
 * marker becomes a node the serializer writes as it stands, where a text
 * would get a backslash in front of its bracket.
 */
/** Where the line behind the one `at` stands on begins in `text` — behind `\n`, `\r\n` or `\r` — or -1 on its last line. */
function nextLineStart(text: string, at: number): number {
  for (let i = at; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x0a) return i + 1;
    if (code === 0x0d) return text.charCodeAt(i + 1) === 0x0a ? i + 2 : i + 1;
  }
  return -1;
}

export default function remarkObsidianPreserve() {
  return (tree: any, file?: { value?: unknown }) => {
    // The text the tree was parsed from, where the parse hands it on (`parseMarkdownAst`): the place of a split on a
    // later line of a text is found there.
    const source = typeof file?.value === "string" ? file.value : null;
    visit(tree, "text", (node: any, index: number | undefined, parent: any) => {
      if (typeof index !== "number" || !parent) return;

      const text = node.value;
      if (typeof text !== "string") return;
      const tokens = [...preservedTokens(text)];

      if (tokens.length === 0) return;

      const newNodes: any[] = [];
      let lastIndex = 0;

      // The split nodes keep a position, derived from the text node's own
      // start — the line advances by the newlines before the match, the offset
      // by its index; the column is only exact on the first line and
      // approximate after. The newlines are found once: counting them again in
      // the text up to every match was quadratic in a long paragraph (E6).
      const start = node.position?.start;
      const breaks: number[] = [];
      for (let i = text.indexOf("\n"); i >= 0; i = text.indexOf("\n", i + 1)) breaks.push(i);
      const breaksBefore = (offset: number) => {
        let lo = 0, hi = breaks.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (breaks[mid] < offset) lo = mid + 1;
          else hi = mid;
        }
        return lo;
      };
      const col = (upTo: number) => {
        const k = breaksBefore(upTo);
        return k > 0 ? upTo - breaks[k - 1] : start.column + upTo;
      };
      // The offset of the place `at` of the text. On the text's first line it is its start's plus `at`. A later line of
      // a text in a quote or a list item stands in the source behind the markers and the indent the text leaves out:
      // counted from the start, `at` stood that many characters too early, on the line before or further up (review of
      // L14, round nine: behind `[!note]` on a lazy line of a quote in an item of a quote, a tag on the next line was
      // placed on the line of the marker, its place was not found, and the note's budget lost it without a word). The
      // text's line is found on the source's line as many line ends below the start, behind blanks and `>` only, as
      // `tagPlace` (`definitionReach.ts`) finds a tag's; where it does not stand there as written — a character
      // reference, an escape — the offset stays the start's plus `at`, as before.
      // Linear in the text: its line starts and those of the source below the start are found once, each split's line
      // by halving (a stretch read as text holds 100 000 markers in one text).
      const lineBegins: number[] = [];
      for (let i = nextLineStart(text, 0); i >= 0; i = nextLineStart(text, i)) lineBegins.push(i);
      let sourceLines: number[] | null = null;
      /** Where each later line of the text begins in the source, once found (-1: not as written). */
      const placedLines = new Map<number, number>();
      const sourceLine = (k: number): number => {
        if (sourceLines === null) {
          sourceLines = [];
          for (let line = start.offset, n = 0; n < lineBegins.length; n++) {
            line = nextLineStart(source as string, line);
            if (line < 0) break;
            sourceLines.push(line);
          }
        }
        return k - 1 < sourceLines.length ? sourceLines[k - 1] : -1;
      };
      const offsetAt = (at: number): number | undefined => {
        if (typeof start?.offset !== "number") return undefined;
        // The number of the text's lines that begin at or before `at`.
        let lo = 0;
        let hi = lineBegins.length;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (lineBegins[mid] <= at) lo = mid + 1;
          else hi = mid;
        }
        const k = lo;
        if (k === 0 || source === null) return start.offset + at;
        const lineFrom = lineBegins[k - 1];
        const known = placedLines.get(k);
        if (known !== undefined) return known < 0 ? start.offset + at : known + (at - lineFrom);
        // The line without its line end and the blanks before it, which the parser does not keep in every case.
        let lineTo = k < lineBegins.length ? lineBegins[k] : text.length;
        while (lineTo > lineFrom && (text.charCodeAt(lineTo - 1) === 0x0a || text.charCodeAt(lineTo - 1) === 0x0d)) lineTo--;
        while (lineTo > lineFrom && (text.charCodeAt(lineTo - 1) === 0x20 || text.charCodeAt(lineTo - 1) === 0x09)) lineTo--;
        const own = text.slice(lineFrom, lineTo);
        const line = sourceLine(k);
        let found = -1;
        for (let p = line; line >= 0 && p + own.length <= source.length; p++) {
          if (source.startsWith(own, p)) {
            found = p;
            break;
          }
          const code = source.charCodeAt(p);
          if (code !== 0x20 && code !== 0x09 && code !== 0x3e) break;
        }
        placedLines.set(k, found);
        return found < 0 ? start.offset + at : found + (at - lineFrom);
      };
      const positionAt = (from: number, to: number) => {
        if (!start) return undefined;
        const lineFrom = start.line + breaksBefore(from);
        const lineTo = lineFrom + (breaksBefore(to) - breaksBefore(from));
        return {
          start: { line: lineFrom, column: col(from), offset: offsetAt(from) },
          end: { line: lineTo, column: col(to), offset: offsetAt(to) },
        };
      };

      for (const token of tokens) {
        if (token.index > lastIndex) {
          newNodes.push({ type: "text", value: text.slice(lastIndex, token.index), position: positionAt(lastIndex, token.index) });
        }
        // Using "html" node type because remark-stringify outputs html nodes exactly as-is without escaping.
        newNodes.push({ type: "html", value: token.raw, position: positionAt(token.index, token.end) });
        lastIndex = token.end;
      }

      if (lastIndex < text.length) {
        newNodes.push({ type: "text", value: text.slice(lastIndex), position: positionAt(lastIndex, text.length) });
      }

      // In pieces: spread into one call, the nodes of a stretch read as text with 100 000 markers overran the stack.
      parent.children.splice(index, 1);
      for (let at = 0; at < newNodes.length; at += SPLICE_PIECE) parent.children.splice(index + at, 0, ...newNodes.slice(at, at + SPLICE_PIECE));
      return index + newNodes.length;
    });
  };
}
