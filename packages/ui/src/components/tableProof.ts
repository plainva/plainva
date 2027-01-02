import { StateField, type EditorState, type Text, type Transaction } from "@codemirror/state";
import { budgetReadingFailed, parseMarkdownBlocks, readAsTextParts } from "@plainva/core";
import { BYTE_ORDER_MARK, isFence } from "./editorFrontmatter";
import type { TableContainer } from "./tableModel";

/**
 * Whether Markdown reads the table the editor reads at a head: `rows` lines
 * from the head, in `containers` (outermost first, those that open on the
 * head's line included). See `tableProofAt`.
 */
export type TableProof = (rows: number, containers: readonly TableContainer[]) => boolean;

type Kind = "quote" | "indent";

/** A table as micromark reads it: the start of the line its last row stands on, and its containers. */
interface ReadTable {
  readonly end: number;
  readonly kinds: readonly Kind[];
}

type Node = { type: string; position?: { start: { line: number }; end: { line: number } }; children?: Node[] };

/**
 * Whether micromark (the reading view) reads the note under a `---` on its
 * first line that no line closes: it reads no properties block then, and no
 * quote and no list item anywhere in the note, also below a blank line
 * (measured; review of tabellenende-wie-markdown-nachzug, round 2). Opened
 * and closed as micromark opens and closes a properties block: three dashes
 * and blanks after them, at the start of the line (a byte order mark before
 * the first).
 */
function propertiesLeftOpen(doc: Text): boolean {
  return propertiesClosedOn(doc) === 0;
}

/**
 * The line that closes the properties block opened on the note's first line
 * (0: none closes it; -1: none is opened). A reading from the note's start
 * reads up to it at least: cut off above it, micromark reads the block as
 * left open.
 */
function propertiesClosedOn(doc: Text): number {
  const first = doc.line(1).text;
  if (!isFence(first, first.charCodeAt(0) === BYTE_ORDER_MARK ? 1 : 0)) return -1;
  if (doc.lines < 2) return 0;
  const lines = doc.iterLines(2);
  let line = 2;
  for (let next = lines.next(); !next.done; next = lines.next(), line++) if (isFence(next.value, 0)) return line;
  return 0;
}

/** How many lines a reading takes at first past what it has to reach, and how much more each time it reaches too little. */
const FIRST_REACH = 1;

/** Readings of a note found earlier, carried over an edit, that hold again where one of their starts is found again. */
interface Island {
  readonly starts: number[];
  readonly tables: Map<number, ReadTable>;
  readonly readTo: number;
}

/**
 * The note as micromark reads it, from its start, in stretches that each
 * begin at a block micromark begins at the note's top level (a block in no
 * container, or an item of a list in none, also right below the item before
 * it): from such a start on, micromark
 * reads the rest of the note as it reads a note that begins there (nothing
 * above it is open: no container, no fence, no HTML block, no properties
 * block), so each stretch read on its own is read as the note reads it. The
 * note's start is the first. A start is only ever one that a reading from an
 * earlier start found, so every start is proven for the whole note (review of
 * tabellenende-wie-markdown-nachzug, round 2, HB: a stretch that began at a
 * blank line or an item read a fence or an HTML block opened above it as
 * closed).
 *
 * Only what is needed is read: up to the table asked about, and on an edit,
 * from the last start above it until a start of the earlier readings below
 * it is found again (from there on, they hold). Readings are of the blocks
 * alone (`parseMarkdownBlocks`).
 */
class Readings {
  /** The proven starts, ascending: offsets of the starts of their lines. The first is 0. */
  starts: number[];
  /** The tables read in the stretch before `readTo`, by the start of their head's line. */
  tables: Map<number, ReadTable>;
  /** Up to where the note has been read: the last proven start (all before it is read), or Infinity (all of it). */
  readTo: number;
  island: Island | null;
  /** Where the readings changed with the edit that made these, as far as they were found: up to here, tables may read otherwise. */
  changed: { from: number; all: boolean; to: number } | null;
  private open: boolean | undefined;

  constructor(readonly doc: Text, from?: Readings) {
    this.starts = from ? from.starts : [0];
    this.tables = from ? from.tables : new Map();
    this.readTo = from ? from.readTo : 0;
    this.island = null;
    this.changed = null;
  }

  /** Whether the note is read under a properties block left open (`propertiesLeftOpen`). */
  leftOpen(): boolean {
    if (this.open === undefined) this.open = propertiesLeftOpen(this.doc);
    return this.open;
  }

  /** These readings carried over `tr`. */
  mapped(tr: Transaction): Readings {
    const next = this.carried(tr);
    // Where an earlier edit changed the readings and nobody has asked yet, they still may read otherwise.
    const before = this.changed;
    // Readings below an earlier edit that nobody asked for were not found
    // again yet: what they read may all read otherwise now.
    if (this.island && next.changed) next.changed.all = true;
    if (before && next.changed) {
      const doc = tr.newDoc;
      next.changed.all ||= before.all;
      next.changed.from = Math.min(next.changed.from, doc.lineAt(tr.changes.mapPos(before.from, -1)).from);
      next.changed.to = Math.max(next.changed.to, doc.lineAt(tr.changes.mapPos(Math.min(before.to, tr.startState.doc.length), 1)).to);
    }
    return next;
  }

  private carried(tr: Transaction): Readings {
    const old = tr.startState.doc;
    const doc = tr.newDoc;
    let fromA = Infinity, toA = -1, toB = -1, fromB = Infinity;
    tr.changes.iterChangedRanges((fa, ta, fb, tb) => {
      fromA = Math.min(fromA, fa); toA = Math.max(toA, ta);
      fromB = Math.min(fromB, fb); toB = Math.max(toB, tb);
    });
    const next = new Readings(doc);
    next.changed = { from: doc.lineAt(fromB).from, all: false, to: doc.lineAt(Math.min(toB, doc.length)).to };
    const open = propertiesLeftOpen(doc);
    next.open = open;
    // The properties block opened or closed: every reading of the note changed.
    if (this.leftOpen() !== open) {
      next.changed.all = true;
      return next;
    }
    if (this.readTo === 0) return next;
    const row = this.rowEdited(tr, fromA, toA);
    if (row) return row;
    // A start stands where it stood when every line up to the one below it
    // is the same: a block micromark starts at the top level is started by
    // the lines above it, its own and, for a table, the delimiter row below
    // its head (`foo\n| x |\n| - |` starts a table on the second line).
    const edited = old.lineAt(fromA).number;
    const cut = edited > 1 ? old.line(edited - 1).from : 0;
    if (this.readTo < cut) {
      next.starts = [...this.starts];
      next.tables = new Map(this.tables);
      next.readTo = this.readTo;
      return next;
    }
    const keep = Math.max(0, firstAtOrAbove(this.starts, cut) - 1);
    const kept = this.starts[keep];
    next.starts = this.starts.slice(0, keep + 1);
    next.tables = new Map([...this.tables].filter(([head]) => head < kept));
    next.readTo = kept;
    // What was read below the edit holds again once a reading from `kept`
    // finds one of its starts again: those after the lines the edit touched.
    const after = old.lineAt(Math.min(toA, old.length)).to;
    const later = this.starts.slice(firstAtOrAbove(this.starts, after + 1));
    if (!later.length) {
      next.changed.all = true;
      return next;
    }
    const map = (pos: number) => tr.changes.mapPos(pos, 1);
    const tables = new Map<number, ReadTable>();
    for (const [head, t] of this.tables) if (head >= later[0]) tables.set(map(head), { end: map(t.end), kinds: t.kinds });
    next.island = { starts: later.map(map), tables, readTo: this.readTo === Infinity ? Infinity : map(this.readTo) };
    return next;
  }

  /**
   * These readings carried over an edit inside a body row of a table they
   * read, without reading: the edit stands behind the row's first `|` and
   * neither adds nor takes a line break. Each line is then begun as before:
   * micromark decides where a block, a container or a table row begins on a
   * line by what stands in front of the line's first character that is no
   * blank and no `>` (here the `|`, which begins no block and only ever
   * continues a table), and by the lines above (the same), so every start and
   * every table end stays where it was. What the edit can change is whether
   * the table is read as text for its budget (`readAsTextParts`): one that
   * would be, or a row that would be, is read again. Only a table at the top
   * level, in a note whose properties block is not left open (its stretch is
   * the table below a blank line, as `advance` reads it). Typing in a cell of
   * a long table re-read all of it on each key (20 ms at 500 rows).
   */
  private rowEdited(tr: Transaction, fromA: number, toA: number): Readings | null {
    const old = tr.startState.doc;
    const doc = tr.newDoc;
    if (this.island || this.readTo === 0 || doc.lines !== old.lines || this.leftOpen()) return null;
    const line = old.lineAt(fromA);
    if (toA > line.to || (this.readTo !== Infinity && line.from >= this.readTo)) return null;
    const pipe = /^[ \t>]*\|/.exec(line.text);
    if (!pipe || fromA - line.from < pipe[0].length) return null;
    let table: [number, ReadTable] | undefined;
    for (const entry of this.tables) {
      const [head, t] = entry;
      if (head > 0 && t.kinds.length === 0 && head < line.from && t.end >= line.from && old.lineAt(head).number + 2 <= line.number) { table = entry; break; }
    }
    if (!table) return null;
    const delta = doc.length - old.length;
    const head = table[0];
    const end = table[1].end > line.from ? table[1].end + delta : table[1].end;
    if (readAsTextParts("\n" + doc.sliceString(head, doc.line(doc.lineAt(end).number).to)).ranges.length) return null;
    const shift = (pos: number) => (pos > line.from ? pos + delta : pos);
    const next = new Readings(doc);
    next.open = this.open;
    next.starts = this.starts.map(shift);
    next.tables = new Map();
    for (const [h, t] of this.tables) next.tables.set(shift(h), h === head ? { end, kinds: t.kinds } : { end: shift(t.end), kinds: t.kinds });
    next.readTo = this.readTo === Infinity ? Infinity : shift(this.readTo);
    const at = doc.lineAt(tr.changes.mapPos(fromA, -1));
    next.changed = { from: at.from, all: false, to: at.to };
    return next;
  }

  private lineOf(pos: number): number {
    return this.doc.lineAt(pos).number;
  }

  /** Read on from `readTo` until a start past `line` is proven, or the note's end. */
  private advance(line: number): void {
    const doc = this.doc;
    if (this.readTo === Infinity) return;
    let from = this.readTo;
    let fromLine = this.lineOf(from);
    // Reach the island's first start in the same reading: it is found again there, or the reading goes on.
    if (this.island && this.island.starts.length) line = Math.max(line, this.lineOf(this.island.starts[0]));
    let to = Math.min(doc.lines, Math.max(line, fromLine) + FIRST_REACH);
    // From the note's start, past the line that closes its properties block (and the line below it).
    if (from === 0) to = Math.min(doc.lines, Math.max(to, propertiesClosedOn(doc) + 1));
    for (;;) {
      // Read from a start inside the note, a stretch is read below a blank
      // line: at a text's very start micromark reads a `---` as a properties
      // block and skips a byte order mark, which a line of the note never is
      // to it. Under a properties block left open, below the note's first line.
      const prefix = from === 0 ? "" : this.leftOpen() ? doc.line(1).text + "\n" : "\n";
      const text = prefix + doc.sliceString(from, doc.line(to).to);
      const tree = parseMarkdownBlocks(text) as unknown as Node;
      if (budgetReadingFailed(text)) {
        // The reading view reads such a note as text: nothing below is a table.
        this.readTo = Infinity;
        this.island = null;
        if (this.changed) this.changed.all = true;
        return;
      }
      const shift = fromLine - 1 - (from === 0 ? 0 : 1);
      const found: number[] = [];
      const tables: [number, ReadTable][] = [];
      // A start on the stretch's last line is not proven yet: whether
      // micromark begins a block there also hangs on the line below it (at a
      // text's end `</x>` under a lazy line is an HTML block, above `<!--` a
      // line of the paragraph; a head above a delimiter row begins a table).
      // `above`: the block right before it (at the top level, or the item before it).
      const proven = (at: number) => at > fromLine && (at < to || to >= doc.lines);
      const start = (at: number, above: Node | undefined) => {
        if (!proven(at) || !freshBelow(doc, at, above, shift)) return;
        if (startsAfresh(doc, at, above && CONTAINERS.has(above.type) ? (above.position?.end.line ?? 0) + shift : 0)) found.push(doc.line(at).from);
      };
      // An item of a list at the top level after its first, as micromark
      // read it here, also below the item before it (a tight list): from the
      // line it begins on, micromark reads the rest of the note as a note
      // that begins there. It begins an item there either way (at a note's
      // start nothing is open that it could interrupt or continue lazily);
      // what the items above hold (a paragraph, a fence, an HTML block)
      // closes with their container, so nothing of them reaches it; and the
      // items below it and where the list ends hang on it and the lines
      // below alone. A table in it or below is read in the same containers.
      // Typing in a long tight list above a table read all the list on each
      // key (review of tabellenende-wie-markdown-nachzug, round 3, K1: 264 ms
      // at 900 items on a phone's scale).
      const item = (at: number) => {
        if (proven(at)) found.push(doc.line(at).from);
      };
      let above: Node | undefined;
      for (const child of tree.children ?? []) {
        const at = (child.position?.start.line ?? 0) + shift;
        start(at, above);
        if (child.type === "list") {
          for (const next of child.children ?? []) {
            const itemAt = (next.position?.start.line ?? 0) + shift;
            if (itemAt !== at) item(itemAt);
          }
        }
        above = child;
        collectTables(child, [], (head, end, kinds) => {
          if (head + shift >= fromLine) tables.push([doc.line(head + shift).from, { end: doc.line(end + shift).from, kinds }]);
        });
      }
      const whole = to >= doc.lines;
      // An earlier reading below holds again from the first of its starts found again.
      const island = this.island;
      if (island) {
        const theirs = new Set(island.starts);
        const again = found.find((s) => theirs.has(s));
        if (again !== undefined) {
          for (const s of found) if (s < again) this.starts.push(s);
          for (const s of island.starts) if (s >= again) this.starts.push(s);
          for (const [head, t] of tables) if (head < again) this.tables.set(head, t);
          for (const [head, t] of island.tables) if (head >= again) this.tables.set(head, t);
          this.readTo = island.readTo;
          this.island = null;
          if (this.changed && !this.changed.all) this.changed.to = Math.max(this.changed.to, again);
          return;
        }
        if (whole || (found.length && found[found.length - 1] > island.starts[island.starts.length - 1])) {
          // Read past it without finding one again: what it read below may all read otherwise now.
          this.island = null;
          if (this.changed) this.changed.all = true;
        }
      }
      // All before the last start found is read; past it, only once a start follows (or the note ends).
      const upTo = whole ? Infinity : found.length ? found[found.length - 1] : -1;
      if (upTo >= 0) {
        for (const s of found) if (s <= upTo) this.starts.push(s);
        for (const [head, t] of tables) if (head < upTo) this.tables.set(head, t);
        this.readTo = upTo;
      }
      if (upTo === Infinity || (upTo >= 0 && this.lineOf(upTo) > line)) return;
      // Too little was read to prove a start past `line`: read on from the
      // last start proven, and twice as far.
      if (upTo >= 0) { from = upTo; fromLine = this.lineOf(upTo); }
      to = Math.min(doc.lines, to + Math.max(1, to - fromLine + 1));
    }
  }

  /** The table micromark reads with its head on the line starting at `head`, the note read up past `lastLine`. */
  tableAt(head: number, lastLine: number): ReadTable | undefined {
    while (this.readTo !== Infinity && this.lineOf(this.readTo) <= lastLine) this.advance(lastLine);
    return this.tables.get(head);
  }

  /** Up to where tables may read otherwise than before the edit that made these readings (null: no edit, or already answered). */
  changedTo(): number | null {
    const changed = this.changed;
    if (!changed) return null;
    while (this.island && this.readTo !== Infinity) this.advance(this.lineOf(this.readTo));
    if (this.island) { this.island = null; changed.all = true; }
    // Answered once: a later transaction without an edit keeps these readings, and changed nothing.
    this.changed = null;
    return changed.all ? this.doc.length : changed.to;
  }
}

/** The index of the first of `sorted` at or above `pos` (its length: none). */
function firstAtOrAbove(sorted: readonly number[], pos: number): number {
  let lo = 0, hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < pos) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A line that opens a container: a quote, a list item, a footnote definition. */
const OPENS_A_CONTAINER = /^ {0,3}(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|\[\^[^\]]*\]:)/;

/**
 * Whether a block micromark begins at the top level on line `at` is read as
 * in a note that begins there. Where it opens a container on a line right
 * below a block that is still open there (a paragraph, a definition,
 * indented code), micromark reads the container's first line as
 * interrupting that block (`interrupt` in its document tokenizer: `> 2) a`
 * under a paragraph holds no list item), which it does not at a note's
 * start: such a line is no start; nor is one right below a container.
 * Below a blank line it is.
 */
function startsAfresh(doc: Text, at: number, containerEnds: number): boolean {
  if (doc.line(at - 1).text.trim() === "") return true;
  // Right below a container (a quote, an item, a footnote definition) the
  // line is lazy to micromark: a table cannot begin on it, where it can at a
  // note's start (`> a\nx | y\n--|--` holds no table).
  if (containerEnds >= at - 1) return false;
  return !OPENS_A_CONTAINER.test(doc.line(at).text);
}

/** The blocks that hold others, whose last line makes the line below them lazy. */
const CONTAINERS = new Set(["blockquote", "list", "listItem", "footnoteDefinition"]);
/** Containers micromark keeps open over blank lines: the first line after them that is not theirs is lazy to it. A quote lets go on the blank line itself. */
const HOLDS_OVER_BLANK_LINES = new Set(["list", "footnoteDefinition"]);

/**
 * Whether what micromark read above a block leaves it nothing to carry to
 * the block's line, blank lines between or not — where it does, micromark
 * reads from that line on otherwise than at a note's start, and the line is
 * no start (tabellenende-start-nach-code: a table drawn a row short and
 * written wrong below an empty item, a blank line and indented code):
 * - below a list or a footnote definition, the block's first line is lazy:
 *   the last item or the definition stays open over blank lines and lets go
 *   only on that line. What asks for a lazy line (indented code, an HTML
 *   block, a setext underline, a table, a fence's next line, math) reads it
 *   otherwise, and so does what follows (indented code closes after a lazy
 *   first line, so the line below may begin any item; from the code on, it
 *   may not);
 * - below indented code, the code tries to go on over blank lines: the next
 *   block begins while it is open, as an interruption (an empty item or one
 *   numbered other than 1 begins no list there);
 * - right below a definition, the line goes on in its content.
 * Every other block above leaves nothing: over every form of a block above, a
 * block in between and the block asked about, with and without blank lines,
 * no start this lets through reads otherwise than the whole note (the matrix
 * of tabellenende-start-nach-code: 64 472 starts; 755 of 84 563 before).
 */
function freshBelow(doc: Text, at: number, above: Node | undefined, shift: number): boolean {
  if (!above) return true;
  if (HOLDS_OVER_BLANK_LINES.has(above.type)) return false;
  const codeLine = (above.position?.start.line ?? 0) + shift;
  // Indented code: four columns, a tab reaching the next stop of four (one to three spaces and a tab, too).
  if (above.type === "code" && codeLine >= 1 && /^(?: {4}| {0,3}\t)/.test(doc.line(codeLine).text)) return false;
  if (above.type === "definition" && at > 1 && doc.line(at - 1).text.trim() !== "") return false;
  return true;
}

/** Each table under `node`: the lines of its head and last row, and the containers it stands in below the root. */
function collectTables(node: Node, path: Kind[], put: (head: number, end: number, kinds: readonly Kind[]) => void): void {
  if (node.type === "table") {
    put(node.position?.start.line ?? 0, node.position?.end.line ?? 0, path);
    return;
  }
  const kind: Kind | null = node.type === "blockquote" ? "quote" : node.type === "listItem" || node.type === "footnoteDefinition" ? "indent" : null;
  const inner = kind ? [...path, kind] : path;
  if (kind || node.type === "list") for (const child of node.children ?? []) collectTables(child, inner, put);
}

/**
 * The readings of the note, carried over each edit (`tableProofAt`). Part of
 * the table field (`tableField`); a state without it is read from the note's
 * start once for its text.
 */
export const tableReadingsField = StateField.define<Readings>({
  create: (state) => new Readings(state.doc),
  update: (readings, tr) => (tr.docChanged ? readings.mapped(tr) : readings),
});

const readingsOfText = new WeakMap<Text, Readings>();

function readingsOf(state: EditorState): Readings {
  const carried = state.field(tableReadingsField, false);
  if (carried) return carried;
  let readings = readingsOfText.get(state.doc);
  if (!readings) readingsOfText.set(state.doc, (readings = new Readings(state.doc)));
  return readings;
}

/** How many quotes a run of containers has. */
const quotes = (kinds: readonly string[]) => kinds.filter((kind) => kind === "quote").length;

/**
 * The proof of the table whose head stands on the line starting at `head`:
 * micromark (the reading view, with GFM, footnotes and the properties block),
 * reading the note from a start proven for the whole of it, begins a table at
 * that line and ends it on the line the editor ends it on, and reads it in
 * the editor's containers. Their quotes are the same; beyond the editor's
 * containers micromark may read list items and footnotes (what they ask of a
 * row is proven by where it ends the table), never a quote. Review of
 * tabellenende-wie-markdown-nachzug, round 2, HA: a free table was drawn
 * where micromark began it but ended it later.
 */
export function tableProofAt(state: EditorState, head: number): TableProof {
  return (rows, containers) => {
    const doc = state.doc;
    const headLine = doc.lineAt(head).number;
    const lastLine = headLine + rows - 1;
    if (rows < 2 || lastLine > doc.lines) return false;
    const read = readingsOf(state).tableAt(doc.line(headLine).from, lastLine);
    if (!read || doc.lineAt(read.end).number !== lastLine) return false;
    if (read.kinds.some((kind, i) => kind === "quote" && i >= containers.length)) return false;
    return quotes(read.kinds) === quotes(containers.map((c) => c.kind));
  };
}

/**
 * Up to where (an offset) the tables of `state` may read otherwise than in
 * the state before the edit that made it: past the edit, the readings hold
 * again from the first of their earlier starts found again; where none is
 * (a fence or an HTML block left open, the properties block opened or
 * closed), all the way to the note's end. null: no edit made the state.
 * Review of tabellenende-wie-markdown-nachzug, round 2, F1.
 */
export function tableReadingsChangedTo(state: EditorState): number | null {
  const carried = state.field(tableReadingsField, false);
  return carried ? carried.changedTo() : null;
}

/**
 * Every table micromark reads in the note of `state`, as the readings read
 * them (from proven starts, carried over edits): by the start of its head's
 * line, the start of its last row's line and its containers below the root.
 * For tests and probes: each equals the reading of the whole note.
 */
export function tablesAsRead(state: EditorState): ReadonlyMap<number, { end: number; kinds: readonly ("quote" | "indent")[] }> {
  const readings = readingsOf(state);
  readings.tableAt(0, state.doc.lines);
  return readings.tables;
}
