import { splitCells as splitRowCells } from "./tableModel";

/**
 * The cells of a line, without what stands before a row of a table in a
 * quote, a callout, a list item or a footnote (strand tabelle-im-container):
 * the `>` marks, a list marker or a footnote label on the table's first line,
 * and the indentation. A quote's `>` is never a cell here either, so a table
 * in a quote is found again as any other. The lines are compared whole; only
 * what makes a row a row, and how many of its cells changed, is read this way.
 */
function splitCells(line: string): string[] {
  return splitRowCells(withoutContainer(line));
}

/** A line without what stands before a row of a table in a container (`splitCells`), and without its indentation. */
function withoutContainer(line: string): string {
  let text = line;
  for (;;) {
    const next = text.replace(/^[ \t]*(?:>|[-+*](?=[ \t])|\d{1,9}[.)](?=[ \t])|\[\^[^\]\s]+\]:)[ \t]?/, "");
    if (next === text) break;
    text = next;
  }
  return text.replace(/^[ \t]+/, "");
}

/**
 * Finding an open table cell again after its note changed (issue 118
 * follow-up `zelle-neuzeichnen`, review of 07.12.2026, rules 3, 5 and 6).
 *
 * A cell is not found again by counting (the same row and column index in the
 * table that starts where the old one started): a row inserted, deleted or
 * moved above it, a column before it, another table in its place, or a table
 * of the same head inserted right above it all put another cell at that index,
 * and what was typed went there. It is found again by PROOF:
 *
 *  - The text before and the text now are aligned line by line. Lines that are
 *    equal are matched (common start, common end, then the longest common
 *    subsequence of the rest); a run of changed lines between two matches is
 *    paired one to one when both sides have the same number of lines.
 *  - The alignment is made twice, once preferring the earliest match and once
 *    the latest. Where text slides — the same lines inserted right above or
 *    below equal ones, two equal rows — the two disagree. A cell counts as
 *    found only where both put its row, and its table's head and delimiter,
 *    on the same lines.
 *  - What a row is: the same line, or a changed line paired with it that has
 *    the same number of cells. The table's head, its delimiter row and the
 *    cell's row together may differ in at most ONE cell — one cell changed
 *    from elsewhere: this one, another of the row, or a column renamed. Two
 *    changed cells among them (another table put in the same place, rows
 *    swapped in place) or another number of cells (a column added or taken
 *    away) are not proven to be the same. The delimiter row counts by its
 *    alignments only: padded by hand or written short, it is the same row.
 *  - What is found is then held against every table of the text now
 *    (`provenAgainstAllTables`, review of 15.12., round 3, H1): head,
 *    delimiter row and the cell's row can stand in another table of the same
 *    build as well, and two such tables can change places.
 *
 * What the text cannot tell apart, this does not either (review of 15.12.,
 * G4, rounds 4 and 5): of two tables that are equal line for line, the text
 * says nothing about which one was the open one, and two such twins can trade
 * places without a byte changing. A table beside another of its head is
 * therefore never proven (see `provenAgainstAllTables`); what was typed is
 * held, never written. One case stays that the text cannot show: an unchanged
 * copy of the table put beside it (or another table rebuilt into the old own
 * one) while the original is changed so far that the alignment no longer
 * proves it. Little is enough for that: the head renamed and the table moved,
 * two cells changed among head, delimiter row and the open row, or every line
 * rebuilt (review of 15.12., round 5, F2: three cases by hand, the same at
 * `6b3e59759`). To the text that is a new table put beside an untouched one,
 * and the untouched one is taken, wherever in the note it stands (round 3,
 * F5; the field opening there is brought into view); it holds the text the
 * cell was opened on. Named limit, in the words of a person: when a change
 * from outside puts an unchanged copy of a table beside it and changes the
 * original so that it can no longer be told to be the same table, Plainva
 * writes into the unchanged copy.
 *
 * The alignment is made from the two texts alone, so it does not matter how
 * the change came in — as the smallest change, as several changes in one
 * tick, or as the whole text replaced (properties, a parked copy, a comment
 * on the phone). Where nothing can be proven, the cell counts as gone; the
 * caller writes nothing there and keeps what was typed within reach.
 */

/** Beyond this many line pairs the middle is not searched for equal lines (memory). */
const MAX_MIDDLE_CELLS = 4_000_000;

interface Alignment {
  /** Per old line: the new line it is matched or paired with, or -1. */
  readonly to: Int32Array;
  /** Per old line: 1 when matched with an equal line, 2 when paired with a changed one. */
  readonly how: Uint8Array;
}

function idsOf(lines: readonly string[], ids: Map<string, number>): Int32Array {
  const out = new Int32Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    let id = ids.get(lines[i]);
    if (id === undefined) { id = ids.size; ids.set(lines[i], id); }
    out[i] = id;
  }
  return out;
}

/** Aligns `a` to `b`, taking an equal line as early as it can. */
function alignEarly(a: Int32Array, b: Int32Array): Alignment {
  const n = a.length, m = b.length;
  const to = new Int32Array(n).fill(-1);
  const how = new Uint8Array(n);
  const pairs: Array<[number, number]> = [];
  let p = 0;
  while (p < n && p < m && a[p] === b[p]) { pairs.push([p, p]); p++; }
  let s = 0;
  while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++;
  const an = n - p - s, bm = m - p - s;
  if (an > 0 && bm > 0 && (an + 1) * (bm + 1) <= MAX_MIDDLE_CELLS) {
    // L[i][j]: the longest common subsequence of a[p+i..] and b[p+j..].
    const w = bm + 1;
    const L = new Uint32Array((an + 1) * w);
    for (let i = an - 1; i >= 0; i--) {
      for (let j = bm - 1; j >= 0; j--) {
        L[i * w + j] = a[p + i] === b[p + j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
      }
    }
    let i = 0, j = 0;
    while (i < an && j < bm) {
      if (a[p + i] === b[p + j]) { pairs.push([p + i, p + j]); i++; j++; }
      else if (L[(i + 1) * w + j] >= L[i * w + j + 1]) i++;
      else j++;
    }
  }
  for (let k = s - 1; k >= 0; k--) pairs.push([n - 1 - k, m - 1 - k]);
  // Matched lines, then the runs of changed lines between them.
  let lastA = -1, lastB = -1;
  for (const [x, y] of [...pairs, [n, m] as [number, number]]) {
    const gapA = x - lastA - 1, gapB = y - lastB - 1;
    if (gapA > 0 && gapA === gapB) {
      for (let k = 1; k <= gapA; k++) { to[lastA + k] = lastB + k; how[lastA + k] = 2; }
    }
    if (x < n) { to[x] = y; how[x] = 1; }
    lastA = x; lastB = y;
  }
  return { to, how };
}

/** The mirror of `alignEarly`: an equal line is taken as late as it can be. */
function alignLate(a: Int32Array, b: Int32Array): Alignment {
  const n = a.length, m = b.length;
  const r = alignEarly(a.slice().reverse(), b.slice().reverse());
  const to = new Int32Array(n).fill(-1);
  const how = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = r.to[n - 1 - i];
    if (k >= 0) { to[i] = m - 1 - k; how[i] = r.how[n - 1 - i]; }
  }
  return { to, how };
}

/** How many cells differ between two lines of a table, or null when their number of cells differs. */
export function changedCells(before: string, after: string): number | null {
  if (before === after) return 0;
  const a = splitCells(before), b = splitCells(after);
  if (a.length !== b.length) return null;
  let differing = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) differing++;
  return differing;
}

/** A delimiter row in its plain form: each cell `---`, `:--`, `--:` or `:-:` (anything else as it is). */
function delimiterForm(line: string): string {
  return splitCells(line).map((c) => (/^:?-+:?$/.test(c) ? `${c.startsWith(":") ? ":" : "-"}-${c.endsWith(":") ? ":" : "-"}` : c)).join("|");
}

export interface CellLines {
  /** The line (0-based) of the table's head. */
  readonly table: number;
  /** The line (0-based) of the cell's row: the head for a head cell. */
  readonly row: number;
}

/**
 * How many lines the table whose head is at a line has, as the editor reads
 * it (the widget and the writer: `tableSourceLines`, with its containers), or
 * null where the editor reads no table there. A table ends where Markdown
 * ends it, also behind a row without a pipe (strand tabellenende-wie-markdown).
 */
export type TableLength = (head: number) => number | null;

/**
 * Where the table and the row of a cell are in `after`, proven as the module
 * comment says, or null when they are not proven (gone, or not certain).
 * `lengths` give each table's end as the editor reads it in the text before
 * and now; without them (or where they read no table) a table runs over the
 * lines that hold a pipe.
 */
export function findCellLines(before: readonly string[], after: readonly string[], at: CellLines, lengths?: { before: TableLength; after: TableLength }): CellLines | null {
  const linesBefore = (head: number) => tableLines(before, head, lengths?.before(head));
  const linesAfter = (head: number) => tableLines(after, head, lengths?.after(head));
  return provenAgainstAllTables(before, after, at, alignedCell(before, after, at, linesAfter), linesBefore, linesAfter);
}

/** Where both alignments put the cell's table and row, as the module comment says, or null. */
function alignedCell(before: readonly string[], after: readonly string[], at: CellLines, linesAfter: (head: number) => string[]): CellLines | null {
  const ids = new Map<string, number>();
  const a = idsOf(before, ids), b = idsOf(after, ids);
  const lines = [at.table, at.table + 1, at.row];
  let found: CellLines | null = null;
  for (const alignment of [alignEarly(a, b), alignLate(a, b)]) {
    const mapped: number[] = [];
    let changed = 0;
    for (const line of new Set(lines)) {
      const k = line < before.length ? alignment.to[line] : -1;
      if (k < 0) return null;
      // The delimiter row says only how each column is aligned: "| ------- |"
      // padded by hand and "| --- |" written by Plainva are the same row
      // (review of 15.12., G6: a table normalized on another device).
      const cells = line === at.table + 1 ? changedCells(delimiterForm(before[line]), delimiterForm(after[k])) : changedCells(before[line], after[k]);
      if (cells === null) return null;
      changed += cells;
      mapped.push(k);
    }
    if (changed > 1) return null;
    if (mapped.length === 2) mapped.push(mapped[0]); // a head cell: its row is the head
    const [head, delimiter, row] = mapped;
    if (delimiter !== head + 1) return null;
    // A head cell stays on the head; a body row stays below the delimiter and
    // inside the table (round 5: both alignments put an open row on an equal
    // row of a table further down, and the head on the own one).
    if (at.row === at.table ? row !== head : row < head + 2 || row >= head + linesAfter(head).length) return null;
    const here = { table: head, row };
    if (found && (found.table !== here.table || found.row !== here.row)) return null;
    found = here;
  }
  return found;
}

/** A row of only delimiter cells (`---`, `:--`, `--:`, `:-:`). */
function isDelimiterRow(line: string): boolean {
  const cells = splitCells(line);
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c));
}

/**
 * The lines of the table whose head is at `head`: `length` lines where the
 * editor's reading gives them, otherwise the head and every following line
 * that is not blank and holds a pipe.
 */
function tableLines(lines: readonly string[], head: number, length?: number | null): string[] {
  const out: string[] = [];
  const end = length != null ? Math.min(lines.length, head + length) : lines.length;
  for (let i = head; i < end && (length != null || (lines[i].trim() !== "" && lines[i].includes("|"))); i++) {
    // The delimiter row counts by its alignments only (G6).
    out.push(i === head + 1 ? `\u0000${delimiterForm(lines[i])}` : lines[i]);
  }
  return out;
}

/** Every line of `lines` that is the head of a table: it holds a pipe, and a delimiter row follows it. */
function tableHeads(lines: readonly string[]): number[] {
  const heads: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (lines[i].includes("|") && !isDelimiterRow(lines[i]) && isDelimiterRow(lines[i + 1])) heads.push(i);
  }
  return heads;
}

/** How many lines of `own` stand in `table` as well, each line of `table` counted once. */
export function sharedLines(own: readonly string[], table: readonly string[]): number {
  const left = new Map<string, number>();
  for (const line of table) left.set(line, (left.get(line) ?? 0) + 1);
  let shared = 0;
  for (const line of own) {
    const n = left.get(line) ?? 0;
    if (n > 0) { shared++; left.set(line, n - 1); }
  }
  return shared;
}

/**
 * A line of a table as the twin rule and `accounted` compare it: the line
 * without what belongs to the table's containers and without its
 * indentation (`withoutContainer`), its row byte for byte as written. A table
 * and the same table in a quote, a callout or a list item are one head, and
 * twins (review of 18.12., tabelle-im-container, H1: a table that lost or got
 * its container beside an unchanged copy in a container sent what was typed
 * into the copy).
 */
function rowKey(line: string): string {
  return line.startsWith("\u0000") ? line : withoutContainer(line);
}
const tableKey = (lines: readonly string[]) => lines.map(rowKey).join("\n");

/**
 * The cell's table held against every table of the text now and of the text
 * before (review of 15.12., rounds 3 and 4: H1, H1-new, H2). A cell is
 * carried over only on proof; every doubt is "gone", and what was typed stays
 * within reach.
 *
 *  - Beside a table of the same head (`rowKey`: with or without a container)
 *    the text does not prove which one was open: the own table had another of its head before (a twin, a weekly
 *    template), or the text now has two tables of its head (a copy put beside
 *    it). Gone, whatever changed: two twins that changed places, or one of
 *    them moved, leave the text as it was, and no rule over the text can see
 *    it (measured in round 5: a rule taking a side of the note left untouched
 *    as proof sent about 200 of 5 000 cells into the other twin). Tables of
 *    different heads are the common case.
 *  - A table of the text now that stands whole as another table of the text
 *    before (`rowKey`) is that other table: it does not compete.
 *  - Of the rest, the one sharing the most lines with the own table is its
 *    candidate; a tie is doubt. (Round 5 also held the candidate against the
 *    other tables of the text before, as round 4 proposed for H2; H2 is a
 *    table of the same head, and where the heads differ the alignment never
 *    puts the own head on another table changed: no case in 40 000 and none
 *    by hand, so the rule went.)
 *  - The candidate standing whole as the own table is the own one, on the same
 *    row (also where the alignment found nothing: a table moved far, or with
 *    its delimiter row normalized), unless the alignment found another table
 *    that is not accounted for: the own one changed beside an untouched copy.
 *  - A changed candidate is the own one only where the alignment found it.
 */
function provenAgainstAllTables(
  before: readonly string[],
  after: readonly string[],
  at: CellLines,
  found: CellLines | null,
  linesBefore: (head: number) => string[],
  linesAfter: (head: number) => string[],
): CellLines | null {
  const own = linesBefore(at.table);
  const ownHead = rowKey(before[at.table]);
  const othersBefore = tableHeads(before)
    .filter((head) => head !== at.table)
    .map(linesBefore);
  const tables = tableHeads(after).map((head) => ({ head, lines: linesAfter(head) }));
  if (othersBefore.some((t) => rowKey(t[0]) === ownHead) || tables.filter((t) => rowKey(t.lines[0]) === ownHead).length > 1) return null;
  const accounted = new Set(othersBefore.map(tableKey));
  let best: { head: number; lines: string[] } | null = null;
  let bestShared = 0, tie = false;
  for (const t of tables) {
    if (accounted.has(tableKey(t.lines))) continue;
    const shared = sharedLines(own, t.lines);
    if (shared > bestShared) { best = t; bestShared = shared; tie = false; }
    else if (shared === bestShared && shared > 0) tie = true;
  }
  if (!best || tie) return null;
  const whole = best.lines.length === own.length && best.lines.every((line, i) => line === own[i]);
  if (whole) {
    // The alignment found another table that is not accounted for: it may be
    // the own one changed, beside an untouched copy. Doubt.
    if (found && found.table !== best.head && !tables.some((t) => t.head === found.table && accounted.has(tableKey(t.lines)))) return null;
    return { table: best.head, row: best.head + (at.row - at.table) };
  }
  return found && found.table === best.head ? found : null;
}
