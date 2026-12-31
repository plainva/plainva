import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Settings2, Sparkles, Trash2, GripVertical, ChevronDown, ChevronRight, ChevronUp } from "lucide-react";
import type { BaseCells } from "./useBaseCells";

import { buildSubItemsTree, cappedCellStyle, ICON, IconButton, pulledColumnWidth, resizedColumnWidth, tableColumnLayout, useStableHandler, type SubItemNode, type TableColumnLayout } from "@plainva/ui";
import { ColumnSummaryRow } from "@plainva/ui";

// Table view of the BaseViewer (structural split, plan C3), including the
// pointer-driven column reorder and column resize. Persistence stays in the
// BaseViewer: the view reports the final column order / width upward.

/** The cap of a body cell in a column without a width (as before stored widths were drawn). */
const UNSET_CELL_MAX = 420;

/**
 * A body cell's width rules (tableColumnLayout): in a column with a width its
 * content wraps anywhere and is capped at the width, so long text or a chip
 * never widens the column. A cell that holds something to press has no cap
 * and does not clip, so the column widens for it instead of cutting it off:
 * the cell being edited (its editor, review 2026-12-28, A-H1), a cell that
 * draws a control in place (`cellDrawsControl`: rating, proposal, comments)
 * and the first column of sub-items (its disclosure toggle and count, review
 * 2026-12-29, H1).
 */
function cellWidthStyle(width: number | undefined, uncapped: boolean): React.CSSProperties {
  if (width === undefined) return { maxWidth: UNSET_CELL_MAX };
  // The text beside the control does not widen the column (`.base-cell--controls`).
  // Its proposal chip is bounded by the column's width (`--base-col-w`, base.css).
  if (uncapped) return { "--base-col-w": `${width}px` } as React.CSSProperties;
  return cappedCellStyle(width);
}

export function BaseTableView({
  dbData,
  visibleColumns,
  colWidths,
  cells,
  getSortState,
  onToggleHeaderSort,
  onReorderColumns,
  onPersistColumnWidth,
  onOpenColumnEditor,
  onToggleColumn,
  fillColumns,
  onFillColumn,
  summaries,
  subItems,
  selection,
}: {
  dbData: any[];
  visibleColumns: string[];
  colWidths: Record<string, number>;
  cells: BaseCells;
  getSortState: (col: string) => "ASC" | "DESC" | null;
  onToggleHeaderSort: (col: string) => void;
  onReorderColumns: (newCols: string[]) => void;
  onPersistColumnWidth: (col: string, width: number) => void;
  onOpenColumnEditor: (col: string) => void;
  onToggleColumn: (col: string) => void;
  /**
   * The columns the assistant can fill, and the door to that (plan KI-Harness
   * P5-4): a third control in the column's head, beside its settings. Absent
   * while the AI is off — the head then looks as it always did.
   */
  fillColumns?: ReadonlySet<string>;
  onFillColumn?: (col: string) => void;
  /** Obsidian-native per-view column summaries: property -> summary name. */
  summaries?: Record<string, string>;
  /** Sub-items nesting (P10, Notion model): set when this table view has a
   * `subItemsProperty` — rows whose parent is in the result nest under it. */
  subItems?: {
    property: string;
    expandedKeys: ReadonlySet<string>;
    onToggleExpand: (path: string) => void;
  };
  /** Multi-selection (plan Mehrfachauswahl, P3). Absent = no checkbox column. */
  selection?: {
    selected: ReadonlySet<string>;
    allSelected: boolean;
    onToggleAll: () => void;
    onClick: (path: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => void;
  };
}) {
  const { t } = useTranslation();
  const { editingCell, cellDrawsControl, columnLabel, formatValueForDisplay, renderEditableCell, resolveTarget, linksReady } = cells;

  const displayRows: SubItemNode<any>[] = subItems
    ? buildSubItemsTree(dbData, {
        keyOf: (r) => String(r["file.path"] ?? ""),
        titleOf: (r) => String(r["file.name"] ?? r["file.path"] ?? ""),
        parentRefOf: (r) => r[subItems.property],
        expandedKeys: subItems.expandedKeys,
        // A row nests under the note its parent link LEADS to — the answer a
        // click on the chip gives. Until the link lookup is there, the rows of
        // the result stand in for the vault.
        resolveRef: linksReady ? (fromPath, target) => resolveTarget(target, fromPath) ?? null : undefined,
      })
    : dbData.map((row) => ({ row, depth: 0, hasChildren: false, childCount: 0, isExpanded: false }));

  // --- Column drag & drop reorder (point 1) ---
  // HTML5 DnD is swallowed by Tauri's native drag-drop handler, so the reorder is
  // driven by pointer events (same approach as the right sidebar) — engine- and
  // Tauri-config-independent. The drag source lives in a ref so pointer handlers
  // never read stale React state; `colOverId` only feeds the drop indicator.
  const thEls = useRef<Record<string, HTMLElement>>({});
  const colDragRef = useRef<string | null>(null);
  const [colDragId, setColDragId] = useState<string | null>(null);
  const [colOverId, setColOverId] = useState<string | null>(null);

  const reorderColumns = (from: string, to: string) => {
    const cols = visibleColumns.filter((c) => c !== from);
    const ti = cols.indexOf(to);
    if (ti < 0) return;
    cols.splice(ti, 0, from);
    onReorderColumns(cols);
  };

  const colAtX = (clientX: number): string | null => {
    for (const c of visibleColumns) {
      const el = thEls.current[c];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right) return c;
    }
    return null;
  };
  const beginColDrag = (col: string, e: React.PointerEvent) => {
    e.preventDefault();
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* unsupported */ }
    colDragRef.current = col;
    setColDragId(col);
    setColOverId(col);
  };
  const onColMove = (e: React.PointerEvent) => {
    if (!colDragRef.current) return;
    const target = colAtX(e.clientX);
    if (target) setColOverId(target);
  };
  const endColDrag = (e: React.PointerEvent) => {
    const from = colDragRef.current;
    colDragRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* unsupported */ }
    const to = colAtX(e.clientX); // computed fresh, never from stale state
    if (from && to && from !== to) reorderColumns(from, to);
    setColDragId(null);
    setColOverId(null);
  };
  const cancelColDrag = () => { colDragRef.current = null; setColDragId(null); setColOverId(null); };

  // --- Column widths: drawn from views[i].plainva.widths through the shared
  // layout (tableColumnLayout — the phone table calls the same): a column with
  // a width is exactly that wide, also when several carry one; the others keep
  // sizing by their content. ---
  const layout = tableColumnLayout(visibleColumns, colWidths);
  const tableEl = useRef<HTMLTableElement | null>(null);
  // While a resize runs the table draws the width under the pointer through
  // the same layout, applied to the DOM (no re-render per pointer move): the
  // head of each column and the cap of its body cells.
  const applyLayoutToDom = (l: TableColumnLayout) => {
    const table = tableEl.current;
    if (!table) return;
    table.style.width = tableWidth(l);
    for (const col of visibleColumns) {
      const w = l.widths[col];
      const el = thEls.current[col];
      if (el) {
        el.style.width = w !== undefined ? `${w}px` : "";
        el.style.minWidth = w !== undefined ? `${w}px` : "";
      }
      for (const td of Array.from(table.querySelectorAll<HTMLElement>("td[data-col]"))) {
        if (td.dataset.col !== col) continue;
        // A cell that holds something to press keeps no cap (cellWidthStyle).
        const uncapped = w !== undefined && td.dataset.uncapped === "true";
        // All of cellWidthStyle, not only the cap: a capped cell clips and
        // wraps from the first move on, not only once React draws it (review
        // 2026-12-29, F4).
        const capped = w !== undefined && !uncapped ? cappedCellStyle(w) : undefined;
        td.style.maxWidth = w === undefined ? `${UNSET_CELL_MAX}px` : capped ? `${capped.maxWidth}px` : "";
        td.style.overflow = capped?.overflow ?? "";
        td.style.overflowWrap = capped?.overflowWrap ?? "";
        // Set as React sets it, so the DOM during a pull reads as a fresh draw
        // at the pulled width. No desktop rule keeps a cell on one line, so it
        // draws nothing different here; on the phone, where cells do not wrap
        // by default, the same cappedCellStyle makes a capped cell wrap
        // (review round 1 of the follow-up, F-F, ML3).
        td.style.whiteSpace = capped?.whiteSpace ?? "";
        td.classList.toggle("base-cell--controls", uncapped && td.dataset.editing !== "true");
        if (uncapped) td.style.setProperty("--base-col-w", `${w}px`);
        else td.style.removeProperty("--base-col-w");
      }
    }
  };
  const tableWidth = (l: TableColumnLayout): string =>
    l.exactWidth === undefined ? "100%" : selection ? `calc(${l.exactWidth}px + var(--control-md))` : `${l.exactWidth}px`;
  const colResizeRef = useRef<{ col: string; startX: number; startW: number } | null>(null);
  const beginColResize = (col: string, e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* unsupported */ }
    // The pull starts from the width that lasts, not from one an open editor
    // or a proposal widens for now: from a column drawn at 296 for its editor
    // a pull of -120 stored 176 where the same pull without it stored 84
    // (review 2026-12-29, F1, head-against-main oracle).
    const startW = lastingWidth(col) ?? 120;
    colResizeRef.current = { col, startX: e.clientX, startW };
  };
  const onColResizeMove = (e: React.PointerEvent) => {
    const d = colResizeRef.current;
    if (!d) return;
    const el = thEls.current[d.col];
    if (!el) return;
    const w = pulledColumnWidth(d.startW, e.clientX - d.startX);
    applyLayoutToDom(tableColumnLayout(visibleColumns, { ...colWidths, [d.col]: w }));
  };
  const endColResize = (e: React.PointerEvent) => {
    const d = colResizeRef.current;
    colResizeRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* unsupported */ }
    if (!d) return;
    const travel = e.clientX - d.startX;
    // A press that barely moved stores nothing (RESIZE_DEAD_ZONE).
    if (resizedColumnWidth(d.startW, travel, undefined) === undefined) { applyLayoutToDom(layout); return; }
    // Persist what is drawn: a column is never narrower than its head's
    // buttons, so a pull below that keeps the width the head needs.
    applyLayoutToDom(tableColumnLayout(visibleColumns, { ...colWidths, [d.col]: pulledColumnWidth(d.startW, travel) }));
    const width = resizedColumnWidth(d.startW, travel, lastingWidth(d.col));
    if (width !== undefined) onPersistColumnWidth(d.col, width);
  };
  /**
   * The width the column's head is drawn at when only what the column always
   * carries counts: its head's buttons, a rating's marks, the disclosure of
   * sub-items. A proposal, a comments button and an open editor in this
   * column widen what is drawn while they are there, never what is stored: a
   * pull to 60 beside a proposal stored 184 and kept it once the proposal was
   * decided (review 2026-12-29, F1). A pull starts from this width and stores
   * no less than it. Measured in one synchronous layout, never painted.
   *
   * Only this column's own temporary parts are taken out. Those of another
   * column stay as drawn: taking them out too let a table that fits share its
   * free room anew, so the pulled edge jumped away from the pointer (an editor
   * open in `notes`, a pull at `mail` drawn 369 started at 402; review round 1
   * of the follow-up, F-A). A proposal in this column still moves the edge
   * when the pull begins, to the width without it (F-B): that is the width
   * that is stored, and proposals only come with Plainva AI (Beta).
   */
  const lastingWidth = (col: string): number | undefined => {
    const table = tableEl.current;
    const el = thEls.current[col];
    if (!table || !el) return undefined;
    const cells = Array.from(table.querySelectorAll<HTMLElement>("td[data-col]")).filter((td) => td.dataset.col === col);
    for (const td of cells) td.classList.add("base-cell--lasting");
    try {
      return el.getBoundingClientRect().width;
    } finally {
      for (const td of cells) td.classList.remove("base-cell--lasting");
    }
  };
  const cancelColResize = () => {
    if (colResizeRef.current) applyLayoutToDom(layout);
    colResizeRef.current = null;
  };
  // Escape, or the window losing focus, gives a running pull up: it draws the
  // width it had and stores nothing, as a cancelled pointer does (review
  // 2026-12-29, F7; before, both stored the width under the pointer).
  const cancelResize = useStableHandler(cancelColResize);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !colResizeRef.current) return;
      e.preventDefault();
      e.stopPropagation();
      cancelResize();
    };
    const onBlur = () => { if (colResizeRef.current) cancelResize(); };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [cancelResize]);

  if (visibleColumns.length === 0) {
    return <div style={{ padding: '1rem', color: 'var(--text-muted)' }}>{t("database.noColumns", "No columns selected.")}</div>;
  }

  return (
    // Horizontal scroll container (plan W5/P13-P14): when the configured column
    // widths exceed the pane, the table overflows into a VISIBLE scrollbar so
    // the last column stays reachable; long cell text still wraps (capped by the
    // per-cell max width). The former 100px bottom padding was a workaround for
    // the absolute-positioned date popover, which is fixed-positioned now.
    <div className="custom-scrollbar" style={{ overflowX: 'auto' }}>
      <table
        ref={tableEl}
        data-testid="base-table"
        className={selection && selection.selected.size > 0 ? "is-selecting" : undefined}
        style={{ width: tableWidth(layout), borderCollapse: 'collapse', textAlign: 'left', fontSize: 'var(--text-md)' }}
      >
        <thead>
          <tr>
            {selection && (
              // The select-all box lives in the header the way it does in every
              // mail client. It is NOT ghosted: a header is read once, not per
              // row, so it costs nothing to leave standing.
              <th
                className="pv-selcol"
                style={{ borderBottom: '2px solid var(--border-color)', background: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: "var(--z-popover)" as unknown as number }}
              >
                <input
                  type="checkbox"
                  className="pv-check"
                  checked={selection.allSelected}
                  onChange={selection.onToggleAll}
                  aria-label={t("database.selectAllRows", { defaultValue: "Alle Zeilen auswählen" })}
                  data-tip={t("database.selectAllRows", { defaultValue: "Alle Zeilen auswählen" })}
                  data-testid="base-select-all"
                />
              </th>
            )}
            {visibleColumns.map((col: string) => (
              <th
                key={col}
                ref={(el) => { if (el) thEls.current[col] = el; }}
                className={colOverId === col && colDragId && colDragId !== col ? "base-col-drop" : undefined}
                style={{ borderBottom: '2px solid var(--border-color)', padding: 'var(--pad-cell)', fontWeight: 600, color: 'var(--text-main)', whiteSpace: 'nowrap', background: 'var(--bg-secondary)', position: 'sticky', top: 0, zIndex: "var(--z-popover)" as unknown as number, opacity: colDragId === col ? 0.5 : 1, width: layout.widths[col], minWidth: layout.widths[col] }}
                data-col={col}
              >
                <div
                  onClick={() => onToggleHeaderSort(col)}
                  data-tip={t("database.sortByColumn", "Nach dieser Spalte sortieren")}
                  style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", cursor: "pointer" }}
                >
                  {/* With a width, the label never widens the column: it takes
                      what the head's buttons leave and ends in an ellipsis. */}
                  <span style={{ display: "flex", alignItems: "center", gap: "4px", minWidth: 0, ...(layout.widths[col] !== undefined ? { flex: "1 1 0", width: 0 } : {}) }}>
                    <span
                      className="base-col-grip"
                      onPointerDown={(e) => { if (e.button === 0) beginColDrag(col, e); }}
                      onPointerMove={onColMove}
                      onPointerUp={endColDrag}
                      onPointerCancel={cancelColDrag}
                      onClick={(e) => e.stopPropagation()}
                      role="button"
                      aria-label={t("database.reorderColumn", { defaultValue: "Spalte verschieben" })}
                      data-tip={t("database.reorderColumn", { defaultValue: "Spalte verschieben" })}
                      style={{ display: "flex", cursor: "grab", touchAction: "none", color: "var(--text-muted)", flexShrink: 0 }}
                    >
                      <GripVertical size={ICON.meta} />
                    </span>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{columnLabel(col)}</span>
                    {getSortState(col) === "ASC" && <ChevronUp size={ICON.meta} style={{ flexShrink: 0 }} />}
                    {getSortState(col) === "DESC" && <ChevronDown size={ICON.meta} style={{ flexShrink: 0 }} />}
                  </span>
                  {!col.startsWith('file.') && (
                    <span className="base-th-actions" style={{ display: "flex", alignItems: "center", gap: "4px", flexShrink: 0 }}>
                      {onFillColumn && fillColumns?.has(col) && (
                        <IconButton size="sm" label={t("database.fill.action", { column: columnLabel(col) })} onClick={(e) => { e.stopPropagation(); onFillColumn(col); }} data-testid="base-fill-column">
                          <Sparkles size={ICON.meta} />
                        </IconButton>
                      )}
                      <button onClick={(e) => { e.stopPropagation(); onOpenColumnEditor(col); }} aria-label={t("properties.editColumn", { column: col })} data-tip={t("properties.editColumn", { column: col })} className="pv-iconbtn pv-iconbtn--sm">
                        <Settings2 size={ICON.meta} />
                      </button>
                      <button onClick={(e) => { e.stopPropagation(); onToggleColumn(col); }} aria-label={t("database.removeColumn", { defaultValue: "Spalte entfernen" })} data-tip={t("database.removeColumn", { defaultValue: "Spalte entfernen" })} className="pv-iconbtn pv-iconbtn--sm">
                        <Trash2 size={ICON.meta} />
                      </button>
                    </span>
                  )}
                </div>
                <div
                  className="base-col-resize"
                  onPointerDown={(e) => beginColResize(col, e)}
                  onPointerMove={onColResizeMove}
                  onPointerUp={endColResize}
                  onPointerCancel={cancelColResize}
                  onClick={(e) => e.stopPropagation()}
                  aria-hidden="true"
                  style={{ position: "absolute", top: 0, right: 0, width: "7px", height: "100%", cursor: "col-resize", touchAction: "none" }}
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {displayRows.map(({ row, depth, hasChildren, childCount, isExpanded }, idx) => (
            <tr
              key={row['file.path'] || idx}
              style={{ borderBottom: '1px solid var(--border-color)' }}
              data-testid="base-row"
              onContextMenu={(e) => cells.onRowContextMenu?.(row['file.path'], e)}
              className={[
                "table-row-hover",
                selection?.selected.has(String(row['file.path'])) ? "is-selected" : "",
              ].filter(Boolean).join(" ")}
            >
              {selection && (
                <td className="pv-selcol">
                  <input
                    type="checkbox"
                    className="pv-check"
                    checked={selection.selected.has(String(row['file.path']))}
                    // The checkbox is the ONLY selection affordance in the
                    // table: a click anywhere else opens the inline cell editor
                    // and always has (S18). Shift here extends the range.
                    onClick={(e) => { e.stopPropagation(); selection.onClick(String(row['file.path']), e); }}
                    onChange={() => { /* click handler owns it — onChange would fire twice */ }}
                    aria-label={t("database.selectRow", { defaultValue: "Zeile auswählen" })}
                    data-testid="base-select-row"
                  />
                </td>
              )}
              {visibleColumns.map((col: string, colIdx: number) => {
                const isEditing = editingCell?.path === row['file.path'] && editingCell?.col === col;

                let val = row[col];
                if (val === undefined && col.startsWith('note.')) val = row[col.substring(5)];

                const { displayVal, isMissing } = formatValueForDisplay(val, col, row['file.path']);
                const cell = renderEditableCell(row, col, val, displayVal);

                // Sub-items mode: the first visible column carries the indent,
                // the disclosure toggle (or an equal-width spacer) and the
                // child-count badge (P10).
                const nested = subItems && colIdx === 0;
                const uncapped = isEditing || nested || cellDrawsControl(row, col, val);

                return (
                  <td
                    key={col}
                    data-col={col}
                    data-editing={isEditing ? "true" : undefined}
                    data-uncapped={uncapped ? "true" : undefined}
                    className={uncapped && !isEditing && layout.widths[col] !== undefined ? "base-cell--controls" : undefined}
                    style={{ padding: isEditing ? '4px 8px' : 'var(--pad-cell)', color: isMissing ? 'var(--text-muted)' : 'var(--text-main)', verticalAlign: 'middle', ...cellWidthStyle(layout.widths[col], uncapped) }}
                  >
                    {nested ? (
                      <div style={{ display: "flex", alignItems: "center", gap: 4, paddingLeft: depth * 18 }}>
                        {hasChildren ? (
                          <button
                            type="button"
                            className="base-subitem-toggle"
                            aria-label={t(isExpanded ? "database.collapseRow" : "database.expandRow", { defaultValue: isExpanded ? "Zuklappen" : "Aufklappen" })}
                            data-tip={t(isExpanded ? "database.collapseRow" : "database.expandRow", { defaultValue: isExpanded ? "Zuklappen" : "Aufklappen" })}
                            onClick={(e) => { e.stopPropagation(); subItems!.onToggleExpand(String(row["file.path"])); }}
                          >
                            {isExpanded ? <ChevronDown size={ICON.ui} /> : <ChevronRight size={ICON.ui} />}
                          </button>
                        ) : (
                          <span style={{ width: 19, flexShrink: 0 }} aria-hidden="true" />
                        )}
                        <div style={{ flex: 1, minWidth: 0 }}>{cell}</div>
                        {hasChildren && (
                          <span
                            className="base-subitem-badge"
                            data-tip={t("database.subItemsCountTooltip", { count: childCount, defaultValue: "{{count}} Unterelemente" })}
                          >{childCount}</span>
                        )}
                      </div>
                    ) : cell}
                  </td>
                );
              })}
            </tr>
          ))}
          {dbData.length === 0 && (
            <tr><td colSpan={visibleColumns.length + (selection ? 1 : 0)} style={{ padding: '16px', textAlign: 'center', color: 'var(--text-muted)' }}>{t("database.noMatchingFiles", "No matching files found.")}</td></tr>
          )}
        </tbody>
        <ColumnSummaryRow rows={dbData} columns={visibleColumns} summaries={summaries} selection={!!selection} />
      </table>
    </div>
  );
}
