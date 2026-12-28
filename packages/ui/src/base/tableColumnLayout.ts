/**
 * How a database table draws the column widths a view stores
 * (`views[i].plainva.widths`, read into `view.widths`). One definition for
 * both shells: the desktop table and the phone table call this and only
 * apply the answer.
 *
 * Why a fixed layout: with `table-layout: auto` and `width: 100%` the browser
 * treats a column width as a hint and spreads the free space over every
 * column in proportion, so as soon as two columns carry a width neither shows
 * its value (measured in Chromium and WebKit, 2026-12-28). With
 * `table-layout: fixed` a column with a width is exactly that wide.
 *
 * - No stored width among the shown columns: nothing changes, the table keeps
 *   the automatic layout that sizes columns by their content.
 * - Any stored width: fixed layout. A column with a width gets it; the others
 *   share what is left, never less than {@link UNSET_COLUMN_FLOOR}. The table's
 *   minimum width is the sum, so a table wider than its pane scrolls instead of
 *   squeezing columns to nothing.
 * - Every shown column has a width: the table is exactly as wide as its
 *   columns ({@link TableColumnLayout.fillsPane} is false). A fixed table that
 *   is asked to fill its pane would stretch every column in proportion again.
 *
 * Reading only: nothing here writes to the `.base`.
 */

/** The narrowest width a resize may set (and a stored width is drawn with). */
export const MIN_COLUMN_WIDTH = 60;
/** The widest a stored width is drawn with; a larger value in a hand-edited file is capped. */
export const MAX_COLUMN_WIDTH = 4000;
/** What a column without a stored width keeps at least, once the table is fixed. */
export const UNSET_COLUMN_FLOOR = 120;

export interface TableColumnLayout {
  /** True when the table draws with `table-layout: fixed`. */
  fixed: boolean;
  /** The drawn width per shown column that has one (px). Columns without one are absent. */
  widths: Record<string, number>;
  /**
   * The table's minimum width in px for the shown columns (stored widths plus
   * the floor of every other column), or `undefined` for the automatic layout.
   * A shell adds its own fixed columns (the selection column) on top.
   */
  minWidth: number | undefined;
  /**
   * True when the table fills its pane (`width: 100%`): the automatic layout,
   * or a fixed one with at least one column without a width to take the rest.
   * False when every shown column has a width: the table is then exactly
   * {@link minWidth} wide.
   */
  fillsPane: boolean;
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
  if (Object.keys(widths).length === 0) return { fixed: false, widths, minWidth: undefined, fillsPane: true };
  return { fixed: true, widths, minWidth: sum + unset * UNSET_COLUMN_FLOOR, fillsPane: unset > 0 };
}
