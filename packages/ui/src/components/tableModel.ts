import { budgetReadingFailed, parseCommonMarkTree } from "@plainva/core";

// Pure helpers for GFM markdown tables. Kept free of DOM/React so the table
// logic stays unit-testable. (Parser/serializer for the live table widget will
// be added here in a later step.)

export interface BuiltTable {
  text: string;
  // Offsets (within `text`) selecting the first header-cell placeholder, so the
  // caller can drop the caret there and let the user overwrite it immediately.
  selFrom: number;
  selTo: number;
}

export type TableAlign = "left" | "center" | "right" | null;

export interface TableModel {
  headers: string[];
  aligns: TableAlign[];
  rows: string[][];
}

const DELIM_CELL = /^:?-+:?$/;

// Split a table line into trimmed cells, honoring escaped pipes (\|) and the
// optional leading/trailing pipes.
export function splitCells(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

function parseAlign(cell: string): TableAlign {
  const c = cell.trim();
  const left = c.startsWith(":");
  const right = c.endsWith(":");
  if (left && right) return "center";
  if (right) return "right";
  if (left) return "left";
  return null;
}

/**
 * One line of a table's source, split where Markdown splits it: `prefix` is
 * what belongs to the containers the table stands in (a list item's marker or
 * indentation, the `>` of a quote, a footnote definition's label) together
 * with the line's own indentation; `text` is the table row itself.
 */
export interface TableSourceLine {
  readonly prefix: string;
  readonly text: string;
}

/**
 * A container a table stands in, outermost first: a quote (its `>` on every
 * line), or an indentation in columns that a list item or a footnote asks of
 * every line after its first.
 */
export type TableContainer = { readonly kind: "quote" } | { readonly kind: "indent"; readonly columns: number };

/** A quote marker, as many as are nested. */
const QUOTE_MARK = /^ {0,3}>[ \t]?/;
/** A list item marker on the first line, with the blanks after it (its content starts after one to four columns of them). */
const LIST_MARK = /^( {0,3}(?:[-*+]|\d{1,9}[.)]))([ \t]+)/;
/** A footnote definition's label on the first line. Its content goes on at an indentation of four. */
const FOOTNOTE_MARK = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/;
/**
 * A row that starts another block ends the table, as Markdown (micromark with
 * GFM) ends it: a list item, a quote, a heading, a fence, a footnote
 * definition, a thematic break, an HTML block (`startsHtmlBlockAsMarkdown`).
 * Review of 18.12., tabelle-im-container, H2: a footnote definition below a
 * table became one of its rows and was gone after the next write.
 */
const BLOCK_START = /^(?:[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|>|#{1,6}(?:[ \t]|$)|```|~~~|\[\^[^\]\s]+\]:|(?:\*[ \t]*){3,}$|(?:-[ \t]*){3,}$|(?:_[ \t]*){3,}$)/;

/** How many lines `startsHtmlBlockAsMarkdown` remembers. */
export const HTML_LINE_CACHE_SIZE = 256;
const htmlLines = new Map<string, boolean>();

/**
 * Whether a line (its text, without what stands before it in its containers)
 * starts an HTML block that ends a table, as Markdown reads it: micromark
 * decides, not a list of tags of our own (strand tabelle-im-container, round
 * 2, G2: the editor's list and micromark's differ, `<search>`, `<source>`,
 * `<!x`). The line is read on its own: where micromark makes an HTML block of
 * it, of any kind, the table ends there. A table ends at more than a
 * paragraph does: a tag alone on its line (`<br>`, `</del>`, kind 7) does not
 * interrupt a paragraph, but ends a table (strand tabellenende-wie-markdown,
 * found by the test that holds this against the end micromark gives the
 * table itself, `tableInContainerReview.test.ts`).
 *
 * The parse is synchronous: what is drawn and what is written hang on it, and
 * micromark is in the start files of both shells (`markdownParseSites.test.ts`,
 * the synchronous reading sites). Lines are remembered by their text.
 *
 * Only what can decide is read: a tag alone (kind 7) leaves nothing but
 * blanks after it, so only a line ending with `>` can be one; any other line
 * that starts with a tag name can start only kinds 1 and 6, and those hang on
 * the name and the one or two characters after it. Such a line is read as that short opening,
 * so a table whose every row starts with `<br>` asks micromark once, not once
 * per row (strand tabellenende-wie-markdown: 36 ms for 500 such rows, beyond
 * what the cache holds).
 *
 * Null where the reading of the line met an inner error (`budgetReadingFailed`):
 * where the table ends is then not known, and no table is drawn or written
 * over it (`writesFromBudgetReadings.test.ts`, verdict `refuses`).
 */
export function startsHtmlBlockAsMarkdown(text: string): boolean | null {
  if (!text.startsWith("<")) return false;
  const tag = text.match(TAG_OPENING);
  // Kinds 2 to 5 start with `<!` or `<?`; kinds 1, 6 and 7 with a tag name.
  if (!tag) return /^<[!?]/.test(text) ? readsAsHtmlBlock(text) : false;
  // A tag alone (kind 7) is followed only by blanks: such a line ends with
  // `>`, and its first tag ends there. Where the first tag ends before (the
  // first `>` outside its quoted values, which no tag can go on past) and
  // text follows, it is no tag alone, and the short opening below decides:
  // a table whose every row is `<b>…</b> | <i>…</i>` asks micromark once per
  // tag name, not once per row (review of the table stack, 25.12., F-A2: past
  // what the cache holds, 34 ms at every keystroke anywhere in the note).
  if (/>[ \t]*$/.test(text)) {
    const end = firstTagEnd(text);
    if (end === -1 || text.slice(end + 1).trim() === "") return readsAsHtmlBlock(text);
  }
  const [, slash, name, first, second] = tag;
  const next = first === "" || first === "\t" ? " " : first;
  return readsAsHtmlBlock(`<${slash}${name.toLowerCase()}${next}${next === "/" ? second : ""} x`);
}

/** A line that starts the HTML block `search`, which micromark's list of block names has and lezer's not. */
const SEARCH_BLOCK = /^<\/?search(?:[ \t/>]|$)/i;

/**
 * Where the first tag of a line that starts with one ends: its first `>`
 * outside a quoted value (an unquoted value holds no `>`); -1 where a quote
 * stays open. Not a proof that the tag is well formed: only that none goes on
 * past this `>`.
 */
function firstTagEnd(text: string): number {
  let quote = "";
  for (let i = 1; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ""; continue; }
    if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

/** A tag's opening: `<` or `</`, its name, and the two characters after it. */
const TAG_OPENING = /^<(\/?)([A-Za-z][A-Za-z0-9-]*)(.?)(.?)/;

/** Whether micromark, reading `text` alone, makes an HTML block of it. */
function readsAsHtmlBlock(text: string): boolean | null {
  const known = htmlLines.get(text);
  if (known !== undefined) return known;
  const tree = parseCommonMarkTree(text) as { children?: { type: string }[] };
  if (budgetReadingFailed(text)) return null;
  const html = tree.children?.[0]?.type === "html";
  if (htmlLines.size >= HTML_LINE_CACHE_SIZE) htmlLines.delete(htmlLines.keys().next().value!);
  htmlLines.set(text, html);
  return html;
}

/** Columns of leading whitespace (a tab runs to the next multiple of four). */
function columns(ws: string, from = 0): number {
  let col = from;
  for (const c of ws) col = c === "\t" ? col + 4 - (col % 4) : col + 1;
  return col - from;
}

/**
 * The lines of a table as Markdown (micromark with GFM, the reading view)
 * reads them, from the source of the table's lines as the editor finds them
 * (lezer, from the start of its first line). Review of 15.12.,
 * tabelle-an-ort-schreiben, F1, F2 and B3; strand tabelle-im-container.
 *
 *  - What stands before the first line and belongs to a container is never a
 *    cell: the `>` of a quote (on every line, as deep as it is nested), a list
 *    item's marker, a footnote definition's label.
 *  - Every further line needs its containers: the `>` of each quote, and the
 *    indentation of each list item or footnote. A line without them (a lazy
 *    line), a line indented four or more beyond them (code), or a line that
 *    starts another block ends the table there: Markdown does not count it,
 *    the editor shows it as text below the table.
 *  - A delimiter row that does not go on in the table's containers, or a head
 *    and delimiter row with different numbers of cells, make no table (null).
 *
 * lezer reads more lines as the table than Markdown does (lazy lines, rows
 * indented four or more); Markdown decides.
 *
 * In a container (a quote, a callout, a list item, a footnote) a table is
 * read only where the reading is proven to be Markdown's; otherwise there is
 * no table (null): no widget, nothing written, as before tables in containers
 * were drawn. Review of 18.12., tabelle-im-container, round 2 (G1 to G4).
 * `after` is the line below `src` in the note (null: there is none); without
 * it (undefined) the line below is not asked about.
 *  - The line that ends the table (in `src`, or `after`) is none, a blank
 *    line, a lazy line, a line indented four or more, or one that starts a
 *    block (`BLOCK_START`, or an HTML block as micromark reads it). Any other
 *    line below is one more row to Markdown (GFM counts a line without `|`,
 *    and so does lezer): `src` is too short for the table, no table (G1).
 *  - A first row indented beyond its container by a tab after a `>` may
 *    belong to a list item in the quote that lezer does not see there (G3).
 *    No table.
 *  - In a footnote opened on another's label line, Markdown ends the table
 *    at a line indented one to three beyond its content and goes on with
 *    text at four to seven: the first ends the table, the second gives no
 *    table (G4, F4, measured; all rows indented eight are a named limit, no
 *    table either).
 *  - The table starts where Markdown starts it: `before` holds the lines
 *    above its head, nearest first, up to the first blank line of the note
 *    (`linesAbove`; undefined: not asked). A table above may run down to the
 *    head (lezer starts a second table below a line it reads as something
 *    else, such as the `===` of a Setext heading, that Markdown reads as one
 *    more row): the lines above are read upwards as the end of a table is
 *    read downwards, and where a delimiter row with a head as wide as it
 *    stands among them before anything ends such a table, the head is a row
 *    of that table to Markdown and there is no table here (review of
 *    tabellenende-wie-markdown, round 1, H1; free tables alike, B1). More
 *    than `ABOVE_LIMIT` such lines: not proven, no table.
 */
export function tableSourceLines(src: string, outer?: readonly TableContainer[], after?: string | null, before?: readonly string[]): TableSourceLine[] | null {
  const lines = src.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
  if (lines.length < 2) return null;
  // Known containers (`outer`, from the editor's tree): every line is read
  // exactly against them. Unknown (a text alone): the first line's own
  // indentation is the base, and nothing before it is asked of the others.
  const exact = outer !== undefined;
  const containers: TableContainer[] = [...(outer ?? [])];
  // Columns count from the start of the line, a tab running to the next
  // multiple of four, as Markdown counts them: `col` is the column the text
  // left over starts at, `inside` the column the innermost container's
  // content starts at. Review of 18.12., F1: a tab after a list marker.
  type Taken = { taken: string; rest: string; col: number; inside: number };
  // A quote's `>` at `col`: what it takes, and where its content starts (its
  // optional space is one column of a tab after it; the rest is indentation).
  const quoteAt = (mark: string, col: number) => {
    const gt = mark.indexOf(">");
    const atMark = col + columns(mark.slice(0, gt), col);
    const after = mark.slice(gt + 1);
    return { col: atMark + 1 + columns(after, atMark + 1), inside: atMark + 1 + (after ? 1 : 0) };
  };
  const take = (line: string, upTo: number): Taken | null => {
    let taken = "", col = 0, inside = 0;
    for (let n = 0; n < upTo; n++) {
      const c = containers[n];
      if (c.kind === "quote") {
        const q = line.match(QUOTE_MARK);
        if (!q) return null;
        ({ col, inside } = quoteAt(q[0], col));
        taken += q[0]; line = line.slice(q[0].length);
      } else {
        let k = 0;
        while (k < line.length && (line[k] === " " || line[k] === "\t") && col - inside < c.columns) { col += columns(line[k], col); k++; }
        if (col - inside < c.columns) return null;
        inside += c.columns;
        taken += line.slice(0, k); line = line.slice(k);
      }
    }
    return { taken, rest: line, col, inside };
  };
  const head = take(lines[0], containers.length);
  if (!head) return null;
  let { rest, col, inside } = head;
  let prefix = head.taken;
  // The containers that open on the first line, outermost first.
  let afterFootnote = false, nestedFootnote = false;
  for (;;) {
    const quote = rest.match(QUOTE_MARK);
    if (quote) {
      containers.push({ kind: "quote" });
      ({ col, inside } = quoteAt(quote[0], col));
      prefix += quote[0]; rest = rest.slice(quote[0].length); continue;
    }
    const list = rest.match(LIST_MARK);
    if (list) {
      const markerEnd = col + columns(list[1].replace(/[^ \t]/g, " "), col);
      // One to four columns of blanks after the marker are all taken, counted
      // as Markdown counts them (` \t` after `-` is three columns, strand
      // tabellenende-wie-markdown). Five or more: the text is indented code
      // in the item, no table.
      const blanks = columns(list[2], markerEnd);
      if (blanks > 4) return null;
      const content = markerEnd + blanks;
      containers.push({ kind: "indent", columns: content - inside });
      col = inside = content;
      prefix += list[0]; rest = rest.slice(list[0].length); continue;
    }
    // A footnote opened on another's label line (`[^1]: [^2]: a | b`) is a
    // container to Markdown, but asks no indentation of its own: rows at four
    // go on (review of 18.12., fuzz form M-footnote-tab). Rows indented eight
    // go on as well in Markdown: no table where one follows (G4).
    const footnote = rest.match(FOOTNOTE_MARK);
    if (footnote) {
      if (!afterFootnote) containers.push({ kind: "indent", columns: 4 });
      else nestedFootnote = true;
      afterFootnote = true;
      col = inside = col + columns(footnote[0].replace(/[^ \t]/g, " "), col);
      prefix += footnote[0]; rest = rest.slice(footnote[0].length); continue;
    }
    break;
  }
  const leadOf = (line: string) => line.match(/^[ \t]*/)![0];
  // The start (see above). Containers that open on the head line are not the
  // lines' above: a table above ends where such a container starts.
  if (before && exact && containers.length === outer!.length && !startsBelowATableAbove(before, (line, upTo = containers.length) => take(line, upTo), leadOf, (at, lead) => Math.max(0, at.col + columns(lead, at.col) - at.inside), col + columns(leadOf(rest), col), containers.length)) return null;
  // How far a line's text stands in beyond its innermost container.
  const indentOf = (at: { col: number; inside: number }, lead: string) => Math.max(0, at.col + columns(lead, at.col) - at.inside);
  const lead0 = leadOf(rest);
  const indent0 = indentOf({ col, inside }, lead0);
  if (exact && indent0 >= 4) return null;
  const base = exact ? 0 : indent0;
  if (rest.length === lead0.length) return null;
  // In a container the reading has to be proven (see above).
  const proving = containers.length > 0;
  if (proving && exact && indent0 > 0 && />[ \t]*\t/.test(prefix + lead0)) return null;
  const out: TableSourceLine[] = [{ prefix: prefix + lead0, text: rest.slice(lead0.length) }];
  // How the line below the last row ends the table: "end" (as Markdown
  // ends it), "row" (it goes on in the table) or "unproven".
  const below = (line: string): "end" | "row" | "unproven" => {
    if (line.trim() === "") return "end";
    const got = take(line, containers.length);
    if (!got) return "end";
    const lead = leadOf(got.rest);
    const text = got.rest.slice(lead.length);
    if (text === "") return "end";
    // In a footnote opened on another's label line, Markdown ends the table
    // at any line indented one to three beyond the footnote's content and
    // goes on with text at four to seven (strand tabellenende-wie-markdown,
    // F4, measured; G4): the first is read as the end, the second is not proven.
    const extra = indentOf(got, lead) - base;
    if (nestedFootnote && extra >= 1 && extra <= 3) return "end";
    if (nestedFootnote && extra >= 4) return "unproven";
    if (extra >= 4) return "end";
    if (BLOCK_START.test(text)) return "end";
    const html = startsHtmlBlockAsMarkdown(text);
    if (html === null) return "unproven";
    if (html) return "end";
    return "row";
  };
  let ended = false;
  for (let i = 1; i < lines.length; i++) {
    // A lazy line, a line indented four or more (code), or one that starts another block ends the table.
    const how = below(lines[i]);
    if (how === "unproven") return null;
    if (how === "end") {
      if (i === 1) return null;
      ended = true;
      break;
    }
    const got = take(lines[i], containers.length)!;
    const lead = leadOf(got.rest);
    out.push({ prefix: got.taken + lead, text: got.rest.slice(lead.length) });
  }
  if (proving && !ended && after != null && below(after) !== "end") return null;
  // A head that starts an HTML block is no table to Markdown (round 3, F1).
  if (startsHtmlBlockAsMarkdown(out[0].text) !== false) return null;
  const delimCells = splitCells(out[1].text);
  if (delimCells.length === 0 || !delimCells.every((c) => DELIM_CELL.test(c))) return null;
  if (splitCells(out[0].text).length !== delimCells.length) return null;
  return out;
}

/** A line that opens a container whose paragraph can take a lazy line: a quote, a list item, a footnote. */
const OPENS_A_CONTAINER = /^(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|\[\^[^\]\s]+\]:)/;
/** An ordered list item starting at another number than 1: it cannot interrupt a paragraph. */
const ORDERED_NOT_ONE = { test: (text: string) => { const m = text.match(/^(\d{1,9})[.)](?:[ \t]|$)/); return !!m && Number(m[1]) !== 1; } };
/** Every container opening at the start of a line (quotes, list markers, footnote labels). */
const CONTAINER_OPENINGS = /^(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])|\[\^[^\]\s]+\]:))+[ \t]*/;

/** How many lines above a table's head are read to prove its start (`tableSourceLines`). */
export const ABOVE_LIMIT = 1000;

/**
 * Whether a table whose head stands below `before` (nearest first) starts
 * there to Markdown: no table above runs down to it. `take` strips a line's
 * containers (null: the line is not in them, a lazy line), as for the rows.
 * false where a table above may reach the head, or the start is not proven.
 */
function startsBelowATableAbove(
  before: readonly string[],
  take: (line: string, upTo?: number) => { rest: string; col: number; inside: number } | null,
  leadOf: (line: string) => string,
  indentOf: (at: { col: number; inside: number }, lead: string) => number,
  headAt: number,
  depth: number,
): boolean {
  const read = (line: string) => {
    const got = take(line);
    if (!got) return null;
    const lead = leadOf(got.rest);
    return { got, lead, text: got.rest.slice(lead.length) };
  };
  let deep = false;
  for (let k = 0; k < before.length; k++) {
    if (k >= ABOVE_LIMIT) return false;
    const line = read(before[k]);
    // What ends a table read downwards ends one above here: a line not in the
    // table's containers, a blank line, the start of a block.
    if (!line) return !lazyIntoOpened(k);
    if (line.text === "") return true;
    // A line indented four or more ends a table above it (code follows), but
    // under a paragraph it is no code (code cannot interrupt one): it is read
    // on, as part of what stands above.
    if (indentOf(line.got, line.lead) >= 4) {
      deep = true;
      continue;
    }
    // A quote, a list item or a footnote opening above: where it opens a
    // paragraph, that runs on through the lines between, and the head is a
    // lazy line of it, no table to Markdown (review of tabellenende-wie-markdown,
    // round 1). Where it opens anything else (`- # h`, an empty item), the lines
    // below stand outside it, and the head starts a table. An ordered list
    // starting at another number than 1 opens nothing under paragraph text
    // (it cannot interrupt a paragraph): the line is that paragraph's, and
    // the lines above are read on (F-A1 b).
    const underText = ORDERED_NOT_ONE.test(line.text) && k + 1 < before.length && paragraphText(before[k + 1], before[k].slice(0, before[k].length - line.text.length));
    if (OPENS_A_CONTAINER.test(line.text) && !underText) {
      const content = line.text.replace(CONTAINER_OPENINGS, "");
      if (content.trim() === "" || BLOCK_START.test(content)) return true;
      // A list item's paragraph closed again before the head: the line
      // directly above the head ends it inside the item (a Setext underline,
      // a heading, a break, a fence, an HTML block, a container that opens no
      // paragraph), and the head stands left of the item's content. The head
      // starts a table below the list (micromark, measured: `- | -` is a list
      // item to it, never a table's delimiter row; F-A1 a).
      if (k > 0 && closedInItem(line, before[0])) return true;
      const html = startsHtmlBlockAsMarkdown(content);
      if (html === null) return false;
      return html;
    }
    if (underText) continue;
    if (BLOCK_START.test(line.text)) return true;
    const html = startsHtmlBlockAsMarkdown(line.text);
    if (html === null) return false;
    // The block names of lezer and of micromark differ in one each (G2,
    // measured against @lezer/markdown 1.8.3 and micromark-util-html-tag-name
    // 2.0.1): `search` starts an HTML block (kind 6) to Markdown and none to
    // lezer. That block runs on to a blank line, and the head stands in it:
    // no table to Markdown, and the one lezer reads would be written over the
    // block's text (review of the table stack, 25.12., Bestand). Where lezer
    // starts a block too, it draws no table below it, and every other kind
    // reads as before. The other way round, `source` (in lezer's list, not in
    // micromark's): the editor draws nothing where Markdown reads a table, so
    // nothing is written wrong (a named limit).
    if (html) return !SEARCH_BLOCK.test(line.text);
    const cells = splitCells(line.text);
    if (cells.length > 0 && cells.every((c) => DELIM_CELL.test(c)) && k + 1 < before.length) {
      // The head above it may stand behind its own container's opening (a
      // table on a list item's marker line): read it without any.
      const head = read(before[k + 1])?.text ?? before[k + 1].replace(CONTAINER_OPENINGS, "");
      // A row of a table above, unless an indented line below it ended that table.
      if (head.trim() !== "" && splitCells(head).length === cells.length) return deep;
    }
  }
  return true;

  // Whether a line not in the table's containers opens, on itself, more
  // containers than the table's it does not hold as indentation, and a
  // paragraph in the innermost: the head (in fewer of them) is then a lazy
  // line of that paragraph, no table to Markdown (`- x` over `  - - foo` over
  // the table at four; review of the table stack, 25.12., Bestand at `:383`).
  // Where the line opens no more than the table's, or opens something that is
  // no paragraph, it starts the table's containers: the head starts a table.
  function lazyIntoOpened(k: number): boolean {
    const raw = before[k];
    for (let n = depth - 1; n >= 0; n--) {
      const got = take(raw, n);
      if (!got) continue;
      const text = got.rest.slice(leadOf(got.rest).length);
      const opening = OPENS_A_CONTAINER.test(text) ? text.match(CONTAINER_OPENINGS)?.[0] : undefined;
      if (!opening) return false;
      const markers = opening.match(/>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])|\[\^[^\]\s]+\]:/g) ?? [];
      if (markers.length <= depth - n) return false;
      // An ordered list at another number than 1 innermost, under paragraph
      // text: it opens nothing there (it cannot interrupt a paragraph, also
      // one in a container around its own; `- x` over `  - 2) foo` over the
      // table at four reads a table, measured), and the reading stays as it
      // was. Without paragraph text above it opens its list (`- 2) foo`).
      const last = markers[markers.length - 1];
      if (/^\d/.test(last) && Number(last.slice(0, -1)) !== 1 && k + 1 < before.length) {
        const above = before[k + 1].replace(CONTAINER_OPENINGS, "").replace(/^[ \t]*/, "");
        if (above !== "" && !BLOCK_START.test(above) && startsHtmlBlockAsMarkdown(above) === false) return false;
      }
      const content = text.slice(opening.length);
      return content.trim() !== "" && !BLOCK_START.test(content) && startsHtmlBlockAsMarkdown(content) !== true;
    }
    return false;
  }

  // Whether `opening` (read in the table's containers) opens one list item
  // whose paragraph `under` (the line directly above the head) ends inside
  // the item, while the head stands left of the item's content (so it is no
  // lazy line of anything the item holds). Only a single list marker followed
  // by blanks, no tab before it: anything else, false.
  function closedInItem(opening: NonNullable<ReturnType<typeof read>>, under: string): boolean {
    const marker = opening.text.match(/^([-*+]|\d{1,9}[.)])( +)(?=\S)/);
    if (!marker || opening.lead.includes("\t")) return false;
    const at = opening.got.col + columns(opening.lead, opening.got.col);
    const spaces = marker[2].length;
    const content = at + marker[1].length + (spaces <= 4 ? spaces : 1);
    if (headAt >= content) return false;
    const u = read(under);
    if (!u || u.text === "") return false;
    const uAt = u.got.col + columns(u.lead, u.got.col);
    // In the item, and no code there (four or more past its content).
    if (uAt < content || uAt > content + 3) return false;
    return endsAParagraph(u.text);
  }
  // Whether a line (its text, in the container it stands in) ends the
  // paragraph above it and opens nothing a lazy line could go on: a Setext
  // underline, the start of a block that is no paragraph, a container that
  // opens none. Not known: false.
  function endsAParagraph(text: string): boolean {
    if (/^(?:=+|-+)[ \t]*$/.test(text)) return true;
    if (OPENS_A_CONTAINER.test(text)) {
      const content = text.replace(CONTAINER_OPENINGS, "");
      if (content.trim() === "" || BLOCK_START.test(content)) return true;
      return startsHtmlBlockAsMarkdown(content) === true;
    }
    if (BLOCK_START.test(text)) return true;
    return startsHtmlBlockAsMarkdown(text) === true;
  }
  // Whether the line above an ordered item at another number than 1 leaves
  // a paragraph open there, so that the item opens nothing (micromark with
  // GFM, measured: the paragraph may stand in a container that encloses the
  // item's own, and a quote opened on the item's line does not close it; a
  // list item opened there does, sometimes, and is not read so). `pre` is
  // what stands before the item's marker on its line. The line above is read
  // in the table's containers, or, where it is not in them, as the opening
  // line of a container the item's line goes on in: only blanks and quote
  // marks before the marker, standing where the opening has them. Anything
  // else, or not known: false (then the item opens its list).
  function paragraphText(above: string, pre: string): boolean {
    let text: string;
    const at = read(above);
    if (at) {
      if (indentOf(at.got, at.lead) >= 4) return false;
      text = at.text;
    } else {
      const opening = above.match(CONTAINER_OPENINGS)?.[0] ?? "";
      if (!/^[ >]*$/.test(pre) || opening.includes("\t")) return false;
      // The opening's quote marks stand where the item's line has them, its
      // list markers over blanks: the item's line goes on in that container.
      if (!pre.startsWith(opening.replace(/[-*+]|\d{1,9}[.)]|\[\^[^\]\s]+\]:/g, (m) => " ".repeat(m.length)))) return false;
      text = above.slice(opening.length);
    }
    if (text.trim() === "" || OPENS_A_CONTAINER.test(text) || BLOCK_START.test(text)) return false;
    return startsHtmlBlockAsMarkdown(text) === false;
  }
}

/**
 * Parse a GFM table block (the source lines of one table, from the start of
 * its first line) into a model, or null if Markdown reads no table there.
 * What belongs to the table's containers is not read (`tableSourceLines`).
 */
export function parseMarkdownTable(src: string, outer?: readonly TableContainer[], after?: string | null, before?: readonly string[]): TableModel | null {
  const lines = tableSourceLines(src, outer, after, before);
  if (!lines) return null;
  const delimCells = splitCells(lines[1].text);
  const headers = splitCells(lines[0].text);
  const width = headers.length;
  const aligns: TableAlign[] = [];
  for (let i = 0; i < width; i++) aligns.push(parseAlign(delimCells[i] ?? ""));

  const norm = (cells: string[]) => {
    const a = cells.slice(0, width);
    while (a.length < width) a.push("");
    return a;
  };
  const rows = lines.slice(2).map((l) => norm(splitCells(l.text)));
  return { headers, aligns, rows };
}

const delimiterCell = (a: TableAlign) =>
  a === "center" ? ":-:" : a === "right" ? "--:" : a === "left" ? ":--" : "---";

/** Serialize a table model back to canonical GFM markdown. */
export function serializeTable(m: TableModel): string {
  const esc = (s: string) => s.replace(/\|/g, "\\|");
  const row = (cells: string[]) => `| ${cells.map(esc).join(" | ")} |`;
  const header = row(m.headers);
  const delimiter = `| ${m.aligns.map(delimiterCell).join(" | ")} |`;
  const body = m.rows.map(row);
  return [header, delimiter, ...body].join("\n");
}

const sameCells = <T>(a: readonly T[], b: readonly T[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * A table model written back over the table's old source `old` (from the
 * start of its first line to the end of its last row). `serializeTable` alone
 * wrote every line anew at the start of the line, and a table in a list item
 * or a quote fell out of it on every write from the cell field or the row and
 * column menu.
 *
 *  - A line whose content did not change stays as it was, byte for byte.
 *  - A changed line keeps what stands before it, byte for byte: the marks of
 *    its containers (a list item's marker, the `>` of a quote, a footnote's
 *    label) and its indentation (`tableSourceLines`); only its row is written
 *    anew.
 *  - A new row takes what stands before the line above it.
 *  - Lines of `old` that Markdown does not count to the table stay as they
 *    are, after it.
 *  - Where `old` is no table as Markdown reads it, nothing is written (null):
 *    a table written anew at the start of its lines would lose the `>` and
 *    the marker of its containers (strand tabellenende-wie-markdown, F3).
 *
 * Every writer of a whole table uses this.
 */
export function serializeTableInPlace(old: string, m: TableModel, outer?: readonly TableContainer[], after?: string | null, before?: readonly string[]): string | null {
  const fresh = serializeTable(m).split("\n");
  const was = tableSourceLines(old, outer, after, before);
  const oldLines = old.split("\n").map((l) => l.replace(/\r$/, "")).filter((l) => l.trim() !== "");
  if (!was) return null;
  const tail = oldLines.slice(was.length);
  const out: string[] = [];
  const prefixes: string[] = [];
  const put = (old: TableSourceLine & { line: string }, unchanged: boolean, freshLine: string) => {
    out.push(unchanged ? old.line : old.prefix + freshLine);
    prefixes.push(old.prefix);
  };
  const at = (i: number) => ({ ...was[i], line: oldLines[i] });
  // The head and the delimiter row stay only as they are written: the same
  // cells, as many as the table has columns.
  const oldDelimiter = splitCells(was[1].text);
  put(at(0), sameCells(splitCells(was[0].text), m.headers), fresh[0]);
  put(at(1), oldDelimiter.every((c) => DELIM_CELL.test(c)) && sameCells(oldDelimiter.map(parseAlign), m.aligns), fresh[1]);
  // The rows: the same ones at the start and at the end stay; between them,
  // old and new rows are paired one to one, and what is left over is a row
  // added (with what stands before the line above) or a row taken away.
  // Old rows are read in the old table's width: a column taken away changes every row.
  const width = splitCells(was[0].text).length;
  const read = (text: string) => { const a = splitCells(text).slice(0, width); while (a.length < width) a.push(""); return a; };
  const oldRows = was.slice(2).map((l) => read(l.text)), newRows = m.rows, freshRows = fresh.slice(2);
  const shorter = Math.min(oldRows.length, newRows.length);
  let start = 0;
  while (start < shorter && sameCells(oldRows[start], newRows[start])) start++;
  let end = 0;
  while (end < shorter - start && sameCells(oldRows[oldRows.length - 1 - end], newRows[newRows.length - 1 - end])) end++;
  for (let i = 0; i < newRows.length; i++) {
    if (i < start) { put(at(2 + i), true, ""); continue; }
    const fromEnd = newRows.length - 1 - i;
    if (fromEnd < end) { put(at(2 + oldRows.length - 1 - fromEnd), true, ""); continue; }
    if (i < oldRows.length - end) put(at(2 + i), sameCells(oldRows[i], newRows[i]), freshRows[i]);
    else { const before = prefixes[prefixes.length - 1]; out.push(before + freshRows[i]); prefixes.push(before); }
  }
  return [...out, ...tail].join("\n");
}

// --- Pure model mutations (used by the live table widget for inline editing
// and the row/column context menu). Each returns a NEW model; inputs are never
// mutated, so they stay easy to unit-test and safe to use in render code.

/** Replace one cell's text. `kind: "header"` ignores `rowIndex`. Cells are
 * single-line in GFM, so embedded newlines are flattened to spaces. */
export function setCell(
  model: TableModel,
  kind: "header" | "body",
  rowIndex: number,
  colIndex: number,
  value: string,
): TableModel {
  const v = value.replace(/\r?\n/g, " ");
  if (kind === "header") {
    if (colIndex < 0 || colIndex >= model.headers.length) return model;
    const headers = model.headers.slice();
    headers[colIndex] = v;
    return { ...model, headers };
  }
  if (rowIndex < 0 || rowIndex >= model.rows.length) return model;
  if (colIndex < 0 || colIndex >= model.rows[rowIndex].length) return model;
  const rows = model.rows.map((r) => r.slice());
  rows[rowIndex][colIndex] = v;
  return { ...model, rows };
}

const blankRow = (width: number) => Array.from({ length: width }, () => "");

/** Insert an empty body row at `index` (clamped to [0, rows.length]). */
export function insertRow(model: TableModel, index: number): TableModel {
  const i = Math.max(0, Math.min(index, model.rows.length));
  const rows = model.rows.map((r) => r.slice());
  rows.splice(i, 0, blankRow(model.headers.length));
  return { ...model, rows };
}

/** Delete the body row at `index` (no-op if out of range). */
export function deleteRow(model: TableModel, index: number): TableModel {
  if (index < 0 || index >= model.rows.length) return model;
  const rows = model.rows.map((r) => r.slice());
  rows.splice(index, 1);
  return { ...model, rows };
}

/** Insert an empty column at `index` (clamped). Header label is empty. */
export function insertColumn(model: TableModel, index: number): TableModel {
  const i = Math.max(0, Math.min(index, model.headers.length));
  const headers = model.headers.slice();
  headers.splice(i, 0, "");
  const aligns = model.aligns.slice();
  aligns.splice(i, 0, null);
  const rows = model.rows.map((r) => {
    const c = r.slice();
    c.splice(i, 0, "");
    return c;
  });
  return { headers, aligns, rows };
}

/** Delete the column at `index`. Keeps at least one column (GFM needs one). */
export function deleteColumn(model: TableModel, index: number): TableModel {
  if (model.headers.length <= 1) return model;
  if (index < 0 || index >= model.headers.length) return model;
  const headers = model.headers.slice();
  headers.splice(index, 1);
  const aligns = model.aligns.slice();
  aligns.splice(index, 1);
  const rows = model.rows.map((r) => {
    const c = r.slice();
    c.splice(index, 1);
    return c;
  });
  return { headers, aligns, rows };
}

/** Set a single column's alignment. */
export function setColumnAlign(model: TableModel, index: number, align: TableAlign): TableModel {
  if (index < 0 || index >= model.aligns.length) return model;
  const aligns = model.aligns.slice();
  aligns[index] = align;
  return { ...model, aligns };
}

const tableRow = (cells: string[]) => `| ${cells.join(" | ")} |`;

/**
 * Build a GFM table with `rows` total rows (the first is the header) and `cols`
 * columns. Header cells are placeholders like "Column 1"; body cells are empty.
 */
export function buildMarkdownTable(rows: number, cols: number, columnLabel = "Column"): BuiltTable {
  const r = Math.max(1, Math.floor(rows));
  const c = Math.max(1, Math.floor(cols));

  const headerCells = Array.from({ length: c }, (_, i) => `${columnLabel} ${i + 1}`);
  const header = tableRow(headerCells);
  const delimiter = tableRow(Array.from({ length: c }, () => "---"));
  const emptyRow = tableRow(Array.from({ length: c }, () => ""));
  const body = Array.from({ length: r - 1 }, () => emptyRow);

  const text = [header, delimiter, ...body].join("\n");
  const selFrom = 2; // skip the leading "| "
  const selTo = selFrom + headerCells[0].length;
  return { text, selFrom, selTo };
}

export interface PlannedTableInsertion {
  /** Full text to insert at the caret. */
  insert: string;
  /** Caret offset from the insertion point. Lands on the line AFTER the table
   * (never inside it) so the live widget renders immediately — cells are edited
   * by clicking them, not by editing the raw markdown. */
  caretOffset: number;
}

/**
 * Plan inserting a table at the caret so that (a) the table sits on its own
 * block with a blank line above and below — GFM only recognizes a table at a
 * block boundary — and (b) the caret lands just below the table, not inside it
 * (a caret inside the table would keep it shown as raw markdown).
 *
 * `prev`/`prevPrev` are the characters at caret-1 / caret-2 ("" before the
 * document start); `next`/`nextNext` are the characters at caret / caret+1 ("" at
 * or past the document end).
 */
export function planTableInsertion(
  tableText: string,
  prev: string,
  prevPrev: string,
  next: string,
  nextNext: string,
): PlannedTableInsertion {
  let prefix = "";
  if (prev !== "") {
    if (prev !== "\n") prefix = "\n\n"; // caret mid-line: close the line + blank line
    else if (prevPrev !== "\n" && prevPrev !== "") prefix = "\n"; // line start, previous line not blank
  }
  let suffix: string;
  if (next === "") suffix = "\n"; // document end: trailing line to land the caret on
  else if (next === "\n" && nextNext === "\n") suffix = ""; // already a blank line below
  else if (next === "\n") suffix = "\n"; // single newline below -> make it a blank line
  else suffix = "\n\n"; // text right after -> close the line + blank line
  const insert = prefix + tableText + suffix;
  const caretOffset = prefix.length + tableText.length + 1; // start of the line after the table
  return { insert, caretOffset };
}
