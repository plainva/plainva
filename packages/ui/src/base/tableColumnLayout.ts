/**
 * How a database table draws the column widths a view stores
 * (`views[i].plainva.widths`, read into `view.widths`). One definition for
 * both shells: the desktop table and the phone table call this and only
 * apply the answer.
 *
 * The table keeps the automatic layout (`table-layout: auto`) in every case,
 * so a column without a width is sized by its content as before. A column
 * with a width gets that width as its head's `width` AND `min-width`, and its
 * body cells get it as `max-width` (measured in Chromium and WebKit,
 * 2026-12-28):
 *
 * - the automatic layout gives the free space of a pane to the columns
 *   without a width first, so a column with one keeps exactly its value, also
 *   when several carry one;
 * - `min-width` keeps it when the columns do not fit the pane: the table then
 *   scrolls instead of squeezing it;
 * - `max-width` keeps a cell's long text or chip from widening it.
 *
 * A column is never narrower than what its head needs for its buttons, nor
 * than an open cell editor (a shell leaves the edited cell without the cap):
 * the automatic layout widens it for that, rather than cutting either off
 * (review 2026-12-28, A-H1: with `table-layout: fixed` a cell editor of 170 px
 * was clipped in every narrower column).
 *
 * When every shown column has a width, the table is exactly as wide as they
 * are ({@link TableColumnLayout.exactWidth}); asked to fill its pane it would
 * spread the free space over them.
 *
 * Reading only: nothing here writes to the `.base`.
 */

/** The narrowest width a resize may set (and a stored width is drawn with). */
export const MIN_COLUMN_WIDTH = 60;
/** The widest a stored width is drawn with; a larger value in a hand-edited file is capped. */
export const MAX_COLUMN_WIDTH = 4000;

/**
 * How far the pointer has to travel on a column's grip before a resize means
 * a width (px). A press that barely moves stores nothing: it would turn a
 * column that sizes by its content into one with a width nobody pulled
 * (review 2026-12-29, column widths round 2, F1).
 */
export const RESIZE_DEAD_ZONE = 3;

/**
 * A body cell in a column with a width, the same in both tables: capped at
 * the width, a long value wraps anywhere onto more lines, and nothing runs
 * past the cell's edge. The phone draws its rows one line high otherwise; in
 * a column someone gave a width it wraps as the desktop does, so a link behind
 * text stays visible and can be tapped (review 2026-12-29, F7). No limit on
 * the lines, as on the desktop. A cell that holds something to press (the
 * desktop's edited cell, a rating, a proposal) takes no cap; the shells decide
 * that and leave this out.
 */
export function cappedCellStyle(width: number): { maxWidth: number; overflow: "hidden"; overflowWrap: "anywhere"; whiteSpace: "normal" } {
  return { maxWidth: width, overflow: "hidden", overflowWrap: "anywhere", whiteSpace: "normal" };
}

/** The width a resize pulls a column to: its width at the press plus the pointer's travel, never below MIN_COLUMN_WIDTH. */
export function pulledColumnWidth(startWidth: number, travel: number): number {
  return Math.max(MIN_COLUMN_WIDTH, Math.round(startWidth + travel));
}

/**
 * The width a finished resize stores, or `undefined` when the pointer did not
 * travel far enough to mean one. `drawn` is the head's width once the pulled
 * width is laid out: a column never gets narrower than its head's buttons, so
 * a pull below that stores what is drawn and the file says what the screen does.
 */
export function resizedColumnWidth(startWidth: number, travel: number, drawn: number | undefined): number | undefined {
  if (!(Math.abs(travel) >= RESIZE_DEAD_ZONE)) return undefined;
  const pulled = pulledColumnWidth(startWidth, travel);
  return drawn !== undefined && Number.isFinite(drawn) ? Math.max(pulled, Math.round(drawn)) : pulled;
}

export interface TableColumnLayout {
  /** The drawn width per shown column that has one (px). Columns without one are absent. */
  widths: Record<string, number>;
  /**
   * When every shown column has a width: the table's width in px (their sum;
   * a shell adds its own fixed columns, the selection column, on top).
   * Otherwise `undefined`: the table fills its pane.
   */
  exactWidth: number | undefined;
}

/** A stored width as it is drawn, or `undefined` when the value is not a usable width. */
export function drawnColumnWidth(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(n)));
}

export function tableColumnLayout(columns: readonly string[], stored: unknown): TableColumnLayout {
  const source = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const widths: Record<string, number> = {};
  let sum = 0;
  let unset = 0;
  for (const col of columns) {
    const w = Object.prototype.hasOwnProperty.call(source, col) ? drawnColumnWidth(source[col]) : undefined;
    if (w === undefined) {
      unset += 1;
    } else {
      widths[col] = w;
      sum += w;
    }
  }
  return { widths, exactWidth: unset === 0 && columns.length > 0 ? sum : undefined };
}

/**
 * The steps the phone offers for a column's width, in the sheet of the
 * property ("Breite in dieser Ansicht"; maintainer 2026-12-29, after the
 * mockup Spaltenbreite_Telefon_setzen_2026-12-29). The desktop sets any width
 * by pulling; the phone picks one of these, or "automatic", which removes the
 * width. A width pulled on the desktop that is none of them is shown as it is
 * ("custom") until a step replaces it.
 */
export const COLUMN_WIDTH_STEPS = [
  { step: "narrow", width: 80 },
  { step: "medium", width: 140 },
  { step: "wide", width: 220 },
] as const;

export type ColumnWidthStep = (typeof COLUMN_WIDTH_STEPS)[number]["step"];

/** What a column's stored width is, in the words of the steps. */
export type ColumnWidthChoice =
  | { kind: "auto" }
  | { kind: "step"; step: ColumnWidthStep; width: number }
  | { kind: "custom"; width: number };

const ownWidth = (stored: unknown, column: string): { has: boolean; drawn: number | undefined } => {
  const source = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const has = Object.prototype.hasOwnProperty.call(source, column);
  return { has, drawn: has ? drawnColumnWidth(source[column]) : undefined };
};

/**
 * A column's width as the steps name it, read like the table draws it
 * ({@link drawnColumnWidth}): no usable width is "auto", a drawn width equal
 * to a step is that step, any other is "custom". A custom chip names the
 * drawn width, not the stored one (55 shows as 60, 9999 as 4000): the chip
 * says how wide the column stands on this screen, and a step replaces the
 * stored value whatever it was (review 2026-12-30, F5).
 */
export function columnWidthChoice(stored: unknown, column: string): ColumnWidthChoice {
  const { drawn } = ownWidth(stored, column);
  if (drawn === undefined) return { kind: "auto" };
  const step = COLUMN_WIDTH_STEPS.find((s) => s.width === drawn);
  return step ? { kind: "step", step: step.step, width: step.width } : { kind: "custom", width: drawn };
}

/**
 * Whether picking `width` (a step's width, or `null` for "automatic") changes
 * the file: a step the column is already drawn with writes nothing, and
 * neither does "automatic" where the view keeps no entry for the column. An
 * entry the table cannot draw (a hand-edited text) is removed by "automatic".
 */
export function columnWidthPickChanges(stored: unknown, column: string, width: number | null): boolean {
  const { has, drawn } = ownWidth(stored, column);
  return width === null ? has : drawn !== width;
}
