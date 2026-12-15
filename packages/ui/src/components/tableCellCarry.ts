import { splitCells } from "./tableModel";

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
 * G4): of two tables or rows that are equal line for line, the text says
 * nothing about which one was the open one. The common start and end are
 * matched the same way in both alignments, so there the earlier and the later
 * one cannot disagree; a copy kept as it was beside an original edited
 * elsewhere reads as the smallest change — an edited copy put beside an
 * untouched table — and the untouched one is taken, wherever in the note it
 * stands (review of 15.12., round 3, F5); the field opening there is brought
 * into view. Either way the cell taken
 * holds the same text as the one opened, and a field with nothing typed
 * writes nothing. Named limit, in the words of a person: when a change from
 * outside puts an unchanged copy of the table beside it and changes the
 * original, Plainva writes into the unchanged one; the changed table stays as
 * the change left it.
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
 * Where the table and the row of a cell are in `after`, proven as the module
 * comment says, or null when they are not proven (gone, or not certain).
 */
export function findCellLines(before: readonly string[], after: readonly string[], at: CellLines): CellLines | null {
  return provenAgainstAllTables(before, after, at, alignedCell(before, after, at));
}

/** Where both alignments put the cell's table and row, as the module comment says, or null. */
function alignedCell(before: readonly string[], after: readonly string[], at: CellLines): CellLines | null {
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
    // A head cell stays on the head; a body row stays below the delimiter.
    if (at.row === at.table ? row !== head : row < head + 2) return null;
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

/** The lines of the table whose head is at `head`: the head and every following line that is not blank and holds a pipe. */
function tableLines(lines: readonly string[], head: number): string[] {
  const out: string[] = [];
  for (let i = head; i < lines.length && lines[i].trim() !== "" && lines[i].includes("|"); i++) {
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
function sharedLines(own: readonly string[], table: readonly string[]): number {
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
 * The cell's table held against every table of the text now (review of
 * 15.12., round 3, H1: two tables of the same build swapped places, and the
 * three lines the alignment proves — head, delimiter row, the cell's row —
 * stood in the other table as well).
 *
 *  - Where the own table stands whole, line for line, in exactly one place of
 *    the text now, that table is the own one, and the cell is on the same row
 *    of it, whatever the alignment found (also where it found nothing: a
 *    table moved far, or moved with its delimiter row normalized). Where it stands whole in two places
 *    or more, the text cannot tell which one was open: gone.
 *  - Where the own table had a twin before, equal line for line, and it no
 *    longer stands whole, only the place told the two apart: gone.
 *  - A table that stands whole as ANOTHER table of the text before is that
 *    other table: it does not compete, and when the alignment found it, that
 *    is doubt: gone.
 *  - Otherwise the table the alignment found must share more lines with the
 *    own table than any other table of the text: its other rows speak for it.
 *    A tie, or another table sharing more, is doubt: gone.
 */
function provenAgainstAllTables(before: readonly string[], after: readonly string[], at: CellLines, found: CellLines | null): CellLines | null {
  const own = tableLines(before, at.table);
  const tables = tableHeads(after).map((head) => ({ head, lines: tableLines(after, head) }));
  const whole = tables.filter((t) => t.lines.length === own.length && t.lines.every((line, i) => line === own[i]));
  if (whole.length === 1) return { table: whole[0].head, row: whole[0].head + (at.row - at.table) };
  if (whole.length > 1 || !found) return null;
  // A table of the text now that stands whole as another table of the text
  // before is that table, not a changed own one: it does not compete, and
  // when the alignment found it, the alignment was misled.
  const ownKey = own.join("\n");
  const beforeKeys = tableHeads(before).filter((head) => head !== at.table).map((head) => tableLines(before, head).join("\n"));
  // The own table had a twin, equal line for line: only its place told them
  // apart, and neither stands whole any more. Which one was open is not in
  // the text: gone.
  if (beforeKeys.includes(ownKey)) return null;
  const otherTables = new Set(beforeKeys);
  let mine = -1, others = -1;
  for (const t of tables) {
    // (Found by the alignment, it keeps `mine` at -1, and it never wins.)
    if (otherTables.has(t.lines.join("\n"))) continue;
    const shared = sharedLines(own, t.lines);
    if (t.head === found.table) mine = shared;
    else others = Math.max(others, shared);
  }
  return mine > others ? found : null;
}
