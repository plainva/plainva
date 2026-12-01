import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Settings2, Sparkles, Trash2, X, Plus, GripVertical, ArrowUp, ArrowDown, Filter, Eye, EyeOff, AlertTriangle } from "lucide-react";
import { Select, type SelectOption } from "../Select";
import { DatabaseSourceConfig } from "../DatabaseSourceConfig";
import { baseInputTypeOptions, defaultViewName } from "./baseViewerShared";
import { BASE_CONFIG_AREAS, baseConfigArea, baseViewTypeMeta, columnsForBaseSelector, ICON, offeredViewTypes, TextInput, type BaseConfigAreaId } from "@plainva/ui";
import { activeIn, ColumnSummarySelect, setViewFilters, useFilterRuleDraft } from "@plainva/ui";
import { baseFilterCatalog, baseFilterKind, baseFilterOperators, baseFilterOpLabels, MetadataFilterValue, type BaseFilterField } from "@plainva/ui";
import {
  addGroupWithRule,
  addRuleToGroup,
  addTopFilterRule,
  buildUIFilterModel,
  moveTopFilterEntries,
  removeFilterEntry,
  removeGroupRule,
  serializePropertyFilter,
  setGroupLogic,
  updateGroupRule,
  updateTopFilterRule,
  type FilterEntryRef,
  type FilterOp,
  type PropertyFilterRule,
} from "@plainva/ui";
import { inlineOptionsFrom, parseWikiLinkValue, columnValuesAreWikiLinks, type CuratedOption } from "@plainva/ui";
import type { BaseCells } from "./useBaseCells";
import { useRowDrag } from "./useRowDrag";
import { addContextFilter, getContextFilters, removeContextFilter, SELF_MARKER } from "@plainva/ui";
import { addFilterRules, useAiModule, IconButton, inferColumnType, type BaseAi } from "@plainva/ui";
import { deferredAiPart } from "../../lib/deferredParts";

// A filter in words needs the harness: drawn once the AI is loaded, nothing before (review of L5, 2026-11-25).
const FilterInWords = deferredAiPart("FilterInWords");

export interface SortRuleUI {
  property: string;
  direction: "ASC" | "DESC";
}

// Date-field controls shared by the calendar and timeline layout sections.
function DateViewControls({
  isTimeline,
  dateProp,
  endProp,
  currentType,
  availableColumns,
  cells,
  onSetDateField,
  onSetDateFieldType,
  onSetEndDateField,
  colorProp,
  onSetColorField,
}: {
  isTimeline: boolean;
  dateProp: string | null;
  endProp: string | null;
  colorProp: string | null;
  onSetColorField: (col: string) => void;
  currentType: "date" | "datetime";
  availableColumns: string[];
  cells: BaseCells;
  onSetDateField: (col: string) => void;
  onSetDateFieldType: (t: "date" | "datetime") => void;
  onSetEndDateField: (col: string) => void;
}) {
  const { t } = useTranslation();
  // Only date / date&time properties can place an entry — offer just those
  // (maintainer 2026-07-18). The active field stays selectable even if its type
  // is incompatible, so an existing config value never silently drops.
  const dateCols = columnsForBaseSelector("dateField", availableColumns, cells.getColumnInput, { current: dateProp });
  const endCols = columnsForBaseSelector("dateField", availableColumns.filter((c) => c !== dateProp), cells.getColumnInput, { current: endProp });
  // Colour comes from a value with a fixed set — the same kinds the board can
  // group by. Colouring by free text would give every entry its own colour and
  // say nothing.
  const colorCols = columnsForBaseSelector("boardGroup", availableColumns, cells.getColumnInput, { current: colorProp });
  return (
    <>
      <label className="base-cfg-field">{isTimeline ? t("database.startDateField", "Startdatum") : t("database.dateField", "Datumsfeld")}
        <Select
          ariaLabel={isTimeline ? t("database.startDateField", "Startdatum") : t("database.dateField", "Datumsfeld")}
          value={dateProp || ""}
          onChange={v => onSetDateField(v)}
          options={[
            ...(!dateProp ? [{ value: "", label: dateCols.length ? t("database.selectColumn", "Spalte wählen...") : t("database.noDateColumn", "Keine Datumseigenschaft") }] : []),
            ...dateCols.map(c => ({ value: c, label: cells.columnLabel(c) })),
          ]}
        />
      </label>
      <label className="base-cfg-field">{t("database.dateFieldType", "Format")}
        <Select
          ariaLabel={t("database.dateFieldType", "Format")}
          value={currentType}
          onChange={v => onSetDateFieldType(v as "date" | "datetime")}
          disabled={!dateProp}
          options={[
            { value: "date", label: t("database.typeDateOnly", "Nur Datum") },
            { value: "datetime", label: t("database.typeDateTime", "Datum & Uhrzeit") },
          ]}
        />
      </label>
      {isTimeline && (
        <label className="base-cfg-field">{t("database.colorField")}
          <Select
            ariaLabel={t("database.colorField")}
            value={colorProp || ""}
            onChange={v => onSetColorField(v)}
            options={[
              { value: "", label: t("database.noColorField") },
              ...colorCols.map(c => ({ value: c, label: cells.columnLabel(c) })),
            ]}
          />
        </label>
      )}
      {isTimeline && (
        <label className="base-cfg-field">{t("database.endDateField", "Enddatum")}
          <Select
            ariaLabel={t("database.endDateField", "Enddatum")}
            value={endProp || ""}
            onChange={v => onSetEndDateField(v)}
            options={[
              { value: "", label: t("database.noEndDate", "— keines —") },
              ...endCols.map(c => ({ value: c, label: cells.columnLabel(c) })),
            ]}
          />
        </label>
      )}
    </>
  );
}

// Typed value editor of one filter row: curated options become a picker, dates a
// date input, numbers a number input; free text commits on blur/Enter so typing
// does not rewrite the .base file per keystroke. Options come from the SOURCE
// rows (`rows`), not the filtered result — deriving them from the filtered rows
// would collapse the picker to the filter's own value (or to a bare text input
// at zero matches) right after selecting one.
function FilterValueEditor({
  column,
  fields,
  op,
  value,
  rows,
  cells,
  t,
  onCommit,
}: {
  column: string;
  fields: BaseFilterField[];
  op: FilterOp;
  value: string;
  rows: Record<string, any>[];
  cells: BaseCells;
  t: TFunction;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const input = column ? cells.getColumnInput(column) : undefined;
  const derived = column ? inlineOptionsFrom(cells.getColumnOptions(column) as CuratedOption[], rows, column) : [];
  // Keep the active value selectable even when it no longer occurs in the source.
  const options = derived.length > 0 && value && !derived.some((o) => o.value === value)
    ? [{ value }, ...derived]
    : derived;

  if ((fields.find(field => field.column === column)?.kind ?? baseFilterKind(column)) !== "property") {
    return <MetadataFilterValue column={column} rows={rows} value={value} onChange={onCommit} compact />;
  }

  // Relation-ish columns get a note dropdown (P11): the distinct raw link
  // values of the source rows, labeled by their display text. The stored
  // filter value is the full `[[...]]` string, so `contains` matches exact
  // membership without prefix false-positives.
  // A declared relation/link/reverse column — OR an untyped column whose values
  // are all wiki-links (a relation by data, e.g. a `project` link with no schema
  // entry). Both get the note dropdown: display-text labels and the "Diese Notiz"
  // option, instead of the raw "[[...]]" in a generic text picker.
  const isRelation =
    !!column &&
    (input === "relation" ||
      input === "link" ||
      cells.isReverseColumn?.(column) ||
      (input === undefined && columnValuesAreWikiLinks(rows, column)));
  if (isRelation) {
    const seen = new Set<string>();
    const linkOptions: SelectOption[] = [];
    for (const r of rows) {
      let v = r[column];
      if (v === undefined && column.startsWith("note.")) v = r[column.substring(5)];
      const arr = Array.isArray(v) ? v : v == null || v === "" ? [] : [v];
      for (const raw of arr.map(String)) {
        if (seen.has(raw)) continue;
        seen.add(raw);
        linkOptions.push({ value: raw, label: parseWikiLinkValue(raw)?.display ?? raw });
      }
    }
    linkOptions.sort((a, b) => String(a.label).localeCompare(String(b.label)));
    if (value && !seen.has(value)) linkOptions.unshift({ value, label: parseWikiLinkValue(value)?.display ?? value });
    return (
      <Select
        ariaLabel={t("database.filterValue", "Wert...")}
        value={value}
        size="sm"
        minWidth={60}
        onChange={onCommit}
        options={[
          { value: "", label: t("database.selectValue", "Wert wählen...") },
          { value: SELF_MARKER, label: t("database.filterThisNote", "Diese Notiz") },
          ...linkOptions,
        ]}
      />
    );
  }

  if (column && input === "checkbox") {
    return (
      <Select
        ariaLabel={t("database.filterValue", "Wert...")}
        value={value}
        size="sm"
        minWidth={60}
        onChange={onCommit}
        options={[
          { value: "", label: t("database.selectValue", "Wert wählen...") },
          { value: "true", label: t("database.boolTrue", "Ja") },
          { value: "false", label: t("database.boolFalse", "Nein") },
        ]}
      />
    );
  }
  if (column && (input === "date" || input === "datetime")) {
    return (
      <input
        type={input === "datetime" ? "datetime-local" : "date"}
        className="base-cfg-input"
        style={{ width: "100%", boxSizing: "border-box" }}
        aria-label={t("database.filterValue", "Wert...")}
        value={value}
        onChange={(e) => onCommit(e.target.value)}
      />
    );
  }
  if (column && options.length > 0 && op !== ">" && op !== "<" && op !== ">=" && op !== "<=") {
    return (
      <Select
        ariaLabel={t("database.filterValue", "Wert...")}
        value={value}
        size="sm"
        minWidth={60}
        onChange={onCommit}
        options={[
          { value: "", label: t("database.selectValue", "Wert wählen...") },
          // A value that is a wiki-link (a relation-by-data column with no schema)
          // shows its display text, never the raw "[[...]]"; the stored value stays
          // the full link.
          ...options.map((o) => ({ value: o.value, label: o.label ?? parseWikiLinkValue(o.value)?.display ?? o.value })),
        ]}
      />
    );
  }
  return (
    <input
      type={input === "number" ? "number" : "text"}
      className="base-cfg-input"
      style={{ width: "100%", boxSizing: "border-box" }}
      aria-label={t("database.filterValue", "Wert...")}
      placeholder={t("database.filterValue", "Wert...")}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => { if (draft !== value) onCommit(draft); }}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onCommit(draft); } }}
    />
  );
}

// Localized operator words, shared by the editable row and the read-only chip
// sentence (config redesign P4). Date columns get temporal wording.
export const filterOpLabels = baseFilterOpLabels;

// Read-only chip SENTENCE of a committed filter rule (config redesign P4):
// "[Column] [op word] [value chip]" — click to expand the editor, ✕ to remove.
// Far more scannable than three stacked dropdowns per rule.
function FilterChip({
  rule,
  cells,
  t,
  onEdit,
  onRemove,
}: {
  rule: PropertyFilterRule;
  cells: BaseCells;
  t: TFunction;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const input = rule.column ? cells.getColumnInput(rule.column) : undefined;
  const isDate = input === "date" || input === "datetime";
  const op = filterOpLabels(t, isDate)[rule.op] ?? rule.op;
  const showValue = rule.op !== "empty" && rule.op !== "notEmpty";
  const valDisplay = parseWikiLinkValue(rule.value)?.display ?? rule.value;
  return (
    <div className="base-cfg-chiprow base-cfg-filterchip">
      <button type="button" className="base-cfg-chipsentence" onClick={onEdit} aria-label={t("database.editFilter", "Filter bearbeiten")} data-tip={t("database.editFilter", "Filter bearbeiten")}>
        <span className="base-cfg-chip-col">{cells.columnLabel(rule.column)}</span>
        <span className="base-cfg-chip-op">{op}</span>
        {showValue && <span className="base-cfg-chip-val">{valDisplay}</span>}
      </button>
      <button onClick={onRemove} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
    </div>
  );
}

// A filter entry the panel cannot edit, shown as written — and, when the
// query cannot apply it either, saying so visibly: such a condition stays in
// the file but filters nothing, so the view shows more rows than it reads.
function FilterRawText({ text, notApplied }: { text: string; notApplied: string | null }) {
  return (
    <span className="base-cfg-rawfilter">
      <span>{text}</span>
      {notApplied && (
        <span className="base-cfg-notapplied" data-testid="filter-not-applied">
          <AlertTriangle size={ICON.meta} aria-hidden="true" />
          {notApplied}
        </span>
      )}
    </span>
  );
}

// One editable property-filter row: [column] [operator] [typed value] [delete].
function FilterRow({
  rule: storedRule,
  fields,
  availableColumns,
  filterValueRows,
  cells,
  t,
  onChange: onCommit,
  onRemove,
}: {
  rule: PropertyFilterRule;
  fields: BaseFilterField[];
  availableColumns: string[];
  filterValueRows: Record<string, any>[];
  cells: BaseCells;
  t: TFunction;
  onChange: (rule: PropertyFilterRule) => void;
  onRemove?: () => void;
}) {
  const [rule, onChange] = useFilterRuleDraft(storedRule, onCommit);
  const input = rule.column ? cells.getColumnInput(rule.column) : undefined;
  const isDate = input === "date" || input === "datetime";
  // Relation-ish columns (owning or computed reverse) filter by linked note:
  // membership operators + is-empty, no free-text comparisons (P11).
  // Same relation detection as the value editor: declared relation/link/reverse,
  // or an untyped column whose values are all wiki-links (relation by data).
  const isRelation =
    !!rule.column &&
    (input === "relation" ||
      input === "link" ||
      cells.isReverseColumn?.(rule.column) ||
      (input === undefined && columnValuesAreWikiLinks(filterValueRows, rule.column)));
  const opLabels = filterOpLabels(t, isDate);
  const kindOf = (column: string) => fields.find(field => field.column === column)?.kind ?? baseFilterKind(column);
  const availableOps: FilterOp[] = baseFilterOperators(kindOf(rule.column)) ?? (isRelation
    ? ["contains", "notContains", "empty", "notEmpty"]
    : (Object.keys(opLabels) as FilterOp[]));
  // Keep a pre-existing operator selectable even if it is not in the relation set
  // (e.g. a data-relation column already filtered with `==`): otherwise the
  // operator dropdown would show a blank/first value and silently rewrite it.
  if (rule.op && !availableOps.includes(rule.op)) availableOps.unshift(rule.op);
  const columnOptions: SelectOption[] = [
    ...(!rule.column ? [{ value: "", label: t("database.selectColumn", "Spalte wählen...") }] : []),
    ...[...new Set([...availableColumns, ...(rule.column ? [rule.column] : [])])].map((c) => ({ value: c, label: cells.columnLabel(c) })),
  ];
  return (
    <div className="base-cfg-filterrow">
      <div style={{ flex: "1.2 1 0", minWidth: 0 }}>
        <Select ariaLabel={t("database.filterColumn", "Filterspalte")} value={rule.column} size="sm" minWidth={60} onChange={(v) => {
          const nextInput = v ? cells.getColumnInput(v) : undefined;
          const nextIsRelation = !!v && (nextInput === "relation" || nextInput === "link" || cells.isReverseColumn?.(v) || (nextInput === undefined && columnValuesAreWikiLinks(filterValueRows, v)));
          const metadataOps = baseFilterOperators(kindOf(v));
          const op = metadataOps && !metadataOps.includes(rule.op) ? metadataOps[0]
            : nextIsRelation && !["contains", "notContains", "empty", "notEmpty"].includes(rule.op)
            ? "contains"
            : rule.op === "==" && nextInput === "multiselect" ? "contains" : rule.op;
          onChange({ ...rule, column: v, op, value: "" });
        }} options={columnOptions} />
      </div>
      <div style={{ flex: "0.9 1 0", minWidth: 0 }}>
        <Select ariaLabel={t("database.filterOperator", "Filteroperator")} value={rule.op} size="sm" minWidth={50} onChange={(v) => onChange({ ...rule, op: v as FilterOp, value: v === "empty" || v === "notEmpty" ? "" : rule.value })} options={availableOps.map((op) => ({ value: op, label: opLabels[op] }))} />
      </div>
      <div style={{ flex: "1.3 1 0", minWidth: 0 }}>
        {rule.op === "empty" || rule.op === "notEmpty"
          ? <div className="base-cfg-empty" aria-hidden="true" />
          : <FilterValueEditor fields={fields} column={rule.column} op={rule.op} value={rule.value} rows={filterValueRows} cells={cells} t={t} onCommit={(value) => onChange({ ...rule, value })} />}
      </div>
      {onRemove && (
        <button onClick={onRemove} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
      )}
    </div>
  );
}

// Sort rules as reorderable rows (plan W2/P9): [drag grip] [column] [direction]
// [delete]; the row order is the sort priority. Reordering uses pointer events —
// HTML5 DnD is swallowed by Tauri (same reason as the column drag).
function SortSection({
  sortRules,
  availableColumns,
  cells,
  t,
  onSetSortRules,
}: {
  sortRules: SortRuleUI[];
  availableColumns: string[];
  cells: BaseCells;
  t: TFunction;
  onSetSortRules: (rules: SortRuleUI[]) => void;
}) {
  const rowEls = useRef<Record<number, HTMLElement>>({});
  const dragFrom = useRef<number | null>(null);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const sortableColumns = ["file.name", "file.mtime", "file.size", ...availableColumns];
  const rowAtY = (clientY: number): number | null => {
    for (let i = 0; i < sortRules.length; i++) {
      const el = rowEls.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) return i;
    }
    return null;
  };
  const endDrag = (e: React.PointerEvent) => {
    const from = dragFrom.current;
    dragFrom.current = null;
    try { (e.currentTarget as Element).releasePointerCapture(e.pointerId); } catch { /* unsupported */ }
    const to = rowAtY(e.clientY);
    setDragIdx(null);
    setOverIdx(null);
    if (from == null || to == null || from === to) return;
    const next = [...sortRules];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onSetSortRules(next);
  };

  return (
    <section className="base-cfg-section">
      <div className="base-cfg-card">
      {sortRules.length === 0 && <div className="base-cfg-filterrow"><span className="base-cfg-empty">{t("database.noSort", "Keine Sortierung – Standardreihenfolge")}</span></div>}
      {sortRules.map((rule, i) => (
        <div
          key={i}
          ref={(el) => { if (el) rowEls.current[i] = el; }}
          className={`base-cfg-filterrow${overIdx === i && dragIdx !== null && dragIdx !== i ? " base-cfg-row-drop" : ""}`}
          style={{ opacity: dragIdx === i ? 0.5 : 1 }}
        >
          <span
            className="base-cfg-grip"
            role="button"
            aria-label={t("database.reorderSort", "Priorität ändern (ziehen)")}
            data-tip={t("database.reorderSort", "Priorität ändern (ziehen)")}
            onPointerDown={(e) => { if (e.button === 0) { e.preventDefault(); try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* unsupported */ } dragFrom.current = i; setDragIdx(i); setOverIdx(i); } }}
            onPointerMove={(e) => { if (dragFrom.current != null) { const t2 = rowAtY(e.clientY); if (t2 != null) setOverIdx(t2); } }}
            onPointerUp={endDrag}
            onPointerCancel={() => { dragFrom.current = null; setDragIdx(null); setOverIdx(null); }}
          >
            <GripVertical size={ICON.meta} />
          </span>
          <div style={{ flex: "1.4 1 0", minWidth: 0 }}>
            <Select
              ariaLabel={t("database.sortColumn", "Sortierspalte")}
              value={rule.property}
              size="sm"
              minWidth={60}
              onChange={(v) => onSetSortRules(sortRules.map((r, j) => (j === i ? { ...r, property: v } : r)))}
              options={sortableColumns.map((c) => ({ value: c, label: cells.columnLabel(c), disabled: c !== rule.property && sortRules.some((r) => r.property === c) }))}
            />
          </div>
          <button
            className="base-cfg-dirbtn"
            onClick={() => onSetSortRules(sortRules.map((r, j) => (j === i ? { ...r, direction: r.direction === "ASC" ? "DESC" : "ASC" } : r)))}
            aria-label={rule.direction === "ASC" ? t("database.sortAsc", "Aufsteigend") : t("database.sortDesc", "Absteigend")}
            data-tip={rule.direction === "ASC" ? t("database.sortAsc", "Aufsteigend") : t("database.sortDesc", "Absteigend")}
          >
            {rule.direction === "ASC" ? <ArrowUp size={ICON.meta} /> : <ArrowDown size={ICON.meta} />}
            <span>{rule.direction === "ASC" ? t("database.sortAsc", "Aufsteigend") : t("database.sortDesc", "Absteigend")}</span>
          </button>
          <button onClick={() => onSetSortRules(sortRules.filter((_, j) => j !== i))} aria-label={t("database.removeSort", "Sortierung entfernen")} data-tip={t("database.removeSort", "Sortierung entfernen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
        </div>
      ))}
      </div>
      <button
        className="base-cfg-addrow"
        onClick={() => {
          const free = sortableColumns.find((c) => !sortRules.some((r) => r.property === c));
          if (free) onSetSortRules([...sortRules, { property: free, direction: "ASC" }]);
        }}
        disabled={sortableColumns.every((c) => sortRules.some((r) => r.property === c))}
      >
        <Plus size={ICON.meta} /> {t("database.addSort", "Sortierung hinzufügen")}
      </button>
    </section>
  );
}

// Single docked, view-adaptive config panel of the BaseViewer. Section order per
// plan Base-Erweiterungen W2 (P2): the data source sits at the very top and the
// former mixed "Filter" block is split into a source section and a property-
// filter section with editable rows.
export function BaseConfigPanel({
  currentViewType,
  extendedDbEnabled,
  dbConfig,
  activeViewIndex,
  embedScope,
  visibleColumns,
  availableColumns,
  columnCoverage,
  cells,
  filterValueRows,
  boardGroupBy,
  coverImageProperty,
  dateProp,
  endProp,
  dateFormat,
  sortRules,
  onClose,
  onSetViewType,
  onToggleColumn,
  onOpenColumnEditor,
  summaries,
  onSetSummary,
  onSaveConfig,
  onMutateFilters,
  onSetSortRules,
  onAddProperty,
  onReorderColumns,
  onSetBoardGroupBy,
  boardColorMode,
  onSetBoardColorMode,
  boardWipLimits,
  onSetBoardWipLimit,
  boardLaneBy,
  onSetBoardLaneBy,
  pinboardFilterBy,
  onSetPinboardFilterBy,
  onSetCoverImage,
  onSetDateField,
  onSetDateFieldType,
  onSetEndDateField,
  colorProp,
  onSetColorField,
  onSetDateFormat,
  subItemsProperty,
  onEnableSubItems,
  onSetSubItemsProperty,
  taskListChoice,
  ai,
  fillColumns,
  onFillColumn,
}: {
  /**
   * The assistant at this database (plan KI-Harness P5-4): a filter from a
   * sentence on top of the filter list, and — for the columns in
   * `fillColumns` — the door to a run that fills one. Absent while the AI is
   * off on this device: the panel then shows neither.
   */
  ai?: BaseAi | null;
  fillColumns?: ReadonlySet<string>;
  onFillColumn?: (col: string) => void;
  currentViewType: string;
  extendedDbEnabled: boolean;
  dbConfig: any;
  /** Index of the active view — property filter rules are edited per view. */
  activeViewIndex: number;
  /** Embed scope control (shown as a "Diese Notiz" row); only when embedded. */
  embedScope?: { selection: string; onChange: (v: string) => void; options: { value: string; label: string }[] };
  visibleColumns: string[];
  availableColumns: string[];
  /** In how many of the loaded entries each property is set (x/y badge). */
  columnCoverage: { counts: Record<string, number>; total: number };
  cells: BaseCells;
  /** Rows of the unfiltered SOURCE — the filter value dropdowns derive their options from these. */
  filterValueRows: Record<string, any>[];
  boardGroupBy: string | null;
  coverImageProperty: string | null;
  dateProp: string | null;
  endProp: string | null;
  dateFormat: string;
  sortRules: SortRuleUI[];
  onClose: () => void;
  onSetViewType: (type: string) => void;
  onToggleColumn: (col: string) => void;
  onOpenColumnEditor: (col: string) => void;
  /** Per-view column footers (Obsidian-native views[i].summaries). */
  summaries?: Record<string, string>;
  onSetSummary?: (col: string, name: string | null) => void;
  onSaveConfig: (config: any) => void;
  /** Apply one pure filter mutation (filterExpr helpers) to a config copy and save it. */
  onMutateFilters: (mutate: (cfg: any) => any) => void;
  onSetSortRules: (rules: SortRuleUI[]) => void;
  onAddProperty: (name: string, input: string) => void;
  /** Rewrites the active view's column order (drag-reorder in the properties list). */
  onReorderColumns: (cols: string[]) => void;
  onSetBoardGroupBy: (col: string) => void;
  /** Board column tint mode (WP3): "column" tints the whole list, "chip" only the header chip. */
  boardColorMode?: "chip" | "column";
  onSetBoardColorMode: (mode: "chip" | "column") => void;
  /** WIP limits per column (issue #83) — listed for option-typed groups; other
   * boards set them on the column header itself. */
  boardWipLimits?: Record<string, number>;
  onSetBoardWipLimit?: (groupKey: string, limit: number | null) => void;
  /** Swimlanes (issue #83): the second grouping property, null = none. */
  boardLaneBy?: string | null;
  onSetBoardLaneBy?: (col: string | null) => void;
  /** Pinboard label-chip source (plan Pinboard P1): "tags" (default) or a multiselect column key. */
  pinboardFilterBy?: string;
  onSetPinboardFilterBy?: (source: string) => void;
  onSetCoverImage: (col: string | null) => void;
  onSetDateField: (col: string) => void;
  onSetDateFieldType: (t: "date" | "datetime") => void;
  onSetEndDateField: (col: string) => void;
  colorProp: string | null;
  onSetColorField: (col: string) => void;
  onSetDateFormat: (fmt: string) => void;
  /** The active table view's sub-items parent property (null = flat, P10). */
  subItemsProperty?: string | null;
  /** Turn sub-items on: creates the parent self-relation + reverse column when missing. */
  onEnableSubItems?: () => void;
  /** Switch the parent property or turn nesting off (null). */
  onSetSubItemsProperty?: (col: string | null) => void;
  /**
   * Which provider list a task created in this database also goes to (C4/S15).
   * Absent when no PIM account offers a task list — then the row is not shown
   * at all rather than offering an empty picker.
   */
  taskListChoice?: {
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  };
}) {
  const { t } = useTranslation();

  // Config redesign 2026-07-18 (variant C): one AREA per tab instead of five
  // stacked sections — the panel stays docked beside the live view but no
  // longer scrolls a 30-45-control wall. `activeArea` is pure UI state.
  const [activeArea, setActiveArea] = useState<BaseConfigAreaId>("view");
  // The graph view renders no property columns at all (nodes + relation edges,
  // color/size via the graph toolbar), so its "columns" tab would only show
  // dead visible/hidden toggles — disable it and never sit on it (maintainer
  // 2026-07-18). The filter/source areas still apply (which rows become nodes).
  const disabledAreas: BaseConfigAreaId[] = currentViewType === "graph" ? ["columns"] : [];
  useEffect(() => {
    if (disabledAreas.includes(activeArea)) setActiveArea("view");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentViewType, activeArea]);
  // Property type -> localized label, for the compact type badge on each
  // property row (config redesign P3). Reuses the existing type option labels.
  const typeLabelMap: Record<string, string> = Object.fromEntries(baseInputTypeOptions(t).map((o) => [o.value, o.label]));

  // Pointer-drag reorder of the enabled property rows — dropping rewrites the
  // active view's `order` (plan UI-UX-Paket P3).
  const colDrag = useRowDrag((from, to) => {
    const next = [...visibleColumns];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    onReorderColumns(next);
  });

  // Per-view filters (plan Per-View-Filter 2026-07-07): property filter RULES
  // live in the active view (views[i].filters); folder/tag SOURCES and the
  // "Diese Notiz" contextFilters stay base-global. The filterExpr mutators only
  // touch `.filters`, so pointing them at the active view object scopes them per
  // view unchanged.
  // Through the shared view edits (R16): a database without views gets an
  // empty one for its filters.
  const activeViewFilters = (cfg: any, fn: (view: any) => unknown) => {
    const fallback = {};
    return setViewFilters(cfg, activeIn(cfg, activeViewIndex, fallback), (view) => {
      fn(view);
    }, { fallback }).config;
  };
  /** Apply a filterExpr mutator to the ACTIVE view and save. */
  const mutateViewFilters = (fn: (view: any) => any) => onMutateFilters((cfg) => activeViewFilters(cfg, fn));
  const activeView = dbConfig?.views?.[Math.max(0, Math.min(activeViewIndex, (dbConfig?.views?.length ?? 1) - 1))] ?? {};

  // Property-filter model (plan Base-Filtergruppen P9): top logic over loose
  // rules and one level of groups; source conditions never show here. Read from
  // the active view (per-view filters).
  const filterModel = buildUIFilterModel(activeView);

  // The local state only matters while no entry exists (it decides where the
  // NEXT filter is added); otherwise the logic derives from the lists.
  const [emptyLogic, setEmptyLogic] = useState<"all" | "any">("all");
  const filterLogic: "all" | "any" = filterModel.hasEntries ? filterModel.topLogic : emptyLogic;
  const setFilterLogic = (to: "all" | "any") => {
    setEmptyLogic(to);
    if (to !== filterLogic && filterModel.hasEntries) {
      mutateViewFilters((v) => moveTopFilterEntries(v, to));
    }
  };

  // A rule is complete once it has a column and either a value or an is-empty
  // operator (P11) — half-configured drafts never hit the .base and so never
  // empty the view.
  const ruleComplete = (rule: PropertyFilterRule) =>
    !!rule.column && (rule.value !== "" || rule.op === "empty" || rule.op === "notEmpty");

  // Draft rows: one loose rule, one fresh group (rule + its logic) and one
  // per existing group (keyed by list:idx), each committed only when complete.
  const filterFields = baseFilterCatalog(
    [...availableColumns, ...filterValueRows.flatMap((row) => Object.keys(row).filter((key) => !key.startsWith("file.") && key !== "plainva"))],
    cells.columnLabel, t, dbConfig?.views?.[activeViewIndex]?.pinboardFilterBy,
  );
  const filterColumns = filterFields.map((field) => field.column);
  // What a sentence may filter by (plan KI-Harness P5-4): the property columns, each with its kind — the declared
  // one, or what its values say where none is declared — and its choices. Built only while the assistant is offered.
  // The harness is loaded whenever the assistant is offered (`useBaseAi`): its schema reader is asked of it, and the
  // panel draws again when it arrives.
  const loadedAi = useAiModule();
  const aiHarness = ai ? loadedAi : null;
  const filterWordsColumns = aiHarness
    ? aiHarness.filterSchemaOf(
        filterFields.filter((field) => field.kind === "property").map((field) => field.column),
        cells.columnLabel,
        (column) => {
          const schema = cells.getColumnSchema(column);
          return schema?.input ? schema : { ...schema, input: inferColumnType(filterValueRows, column) };
        },
      )
    : [];
  const filterCells = { ...cells, columnLabel: (column: string) => filterFields.find((field) => field.column === column)?.label ?? cells.columnLabel(column) };
  const [draftFilter, setDraftFilter] = useState<PropertyFilterRule | null>(null);
  const [draftGroup, setDraftGroup] = useState<{ logic: "all" | "any"; rule: PropertyFilterRule } | null>(null);
  const [groupDrafts, setGroupDrafts] = useState<Record<string, PropertyFilterRule>>({});
  // Committed rules render as read-only chip sentences; clicking one expands its
  // inline editor (config redesign P4). One rule editable at a time by key.
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const groupKey = (ref: FilterEntryRef) => `${ref.list}:${ref.idx}`;

  // "Diese Notiz" is not a native filter (E1=B): it lands in the plainva-side
  // contextFilters (base-global), so Obsidian ignores it and it never fills the
  // .base with a literal @this clause.
  const isSelfDraft = (rule: PropertyFilterRule) => rule.value === SELF_MARKER && !!rule.column;
  const commitDraft = (rule: PropertyFilterRule) => {
    if (isSelfDraft(rule)) {
      onMutateFilters((cfg) => addContextFilter(cfg, rule.column));
      setDraftFilter(null);
      return;
    }
    if (ruleComplete(rule)) {
      mutateViewFilters((v) => addTopFilterRule(v, serializePropertyFilter(rule), filterLogic));
      setDraftFilter(null);
    } else {
      setDraftFilter(rule);
    }
  };
  const commitDraftGroup = (logic: "all" | "any", rule: PropertyFilterRule) => {
    if (isSelfDraft(rule)) {
      onMutateFilters((cfg) => addContextFilter(cfg, rule.column));
      setDraftGroup(null);
      return;
    }
    if (ruleComplete(rule)) {
      mutateViewFilters((v) => addGroupWithRule(v, logic, serializePropertyFilter(rule), filterLogic));
      setDraftGroup(null);
    } else {
      setDraftGroup({ logic, rule });
    }
  };
  const commitGroupDraft = (ref: FilterEntryRef, rule: PropertyFilterRule) => {
    const key = groupKey(ref);
    if (isSelfDraft(rule)) {
      onMutateFilters((cfg) => addContextFilter(cfg, rule.column));
      setGroupDrafts((prev) => { const next = { ...prev }; delete next[key]; return next; });
      return;
    }
    if (ruleComplete(rule)) {
      mutateViewFilters((v) => addRuleToGroup(v, ref, serializePropertyFilter(rule)));
      setGroupDrafts((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
    } else {
      setGroupDrafts((prev) => ({ ...prev, [key]: rule }));
    }
  };

  // New-property inline form (decision F1: schema-only column).
  const [showAddProp, setShowAddProp] = useState(false);
  const [newPropName, setNewPropName] = useState("");
  const [newPropType, setNewPropType] = useState("text");
  const newPropExists = availableColumns.includes(newPropName.trim()) || newPropName.trim().startsWith("file.");
  const commitNewProp = () => {
    const name = newPropName.trim();
    if (!name || newPropExists) return;
    onAddProperty(name, newPropType);
    setNewPropName("");
    setNewPropType("text");
    setShowAddProp(false);
  };

  const currentDateType = dateProp && cells.getColumnInput(dateProp) === "datetime" ? "datetime" : "date";

  // Context strip labels (which view is being configured) + the active area's
  // page head (title + one-line description conveying the per-view vs.
  // database-wide scope — the mockup treatment, like the settings menu).
  const CtxTypeIcon = baseViewTypeMeta(currentViewType).icon;
  const ctxTypeLabel = defaultViewName(t, currentViewType);
  const ctxViewName = activeView?.name || ctxTypeLabel;
  const activeAreaDef = baseConfigArea(activeArea);
  const areaTitle = activeAreaDef ? t(activeAreaDef.labelKey) : "";
  const areaDescKey =
    activeArea === "view" ? "database.pageDescView"
      : activeArea === "columns" ? "database.pageDescColumns"
        : activeArea === "filter" ? "database.pageDescFilter"
          : activeArea === "sort" ? "database.pageDescSort"
            : "database.pageDescSource";
  const areaDesc = t(areaDescKey);
  const PageHead = (
    <div className="base-cfg-pagehead">
      <div className="base-cfg-pagetitle">{areaTitle}</div>
      <div className="base-cfg-pagedesc">{areaDesc}</div>
    </div>
  );

  return (
    <aside className="base-config-panel" aria-label={t("database.configure", "Konfigurieren")}>
      <div className="base-cfg-ctx">
        <span className="base-cfg-ctx-icon"><CtxTypeIcon size={ICON.ui} /></span>
        <span className="base-cfg-ctx-name">{ctxViewName}</span>
        {activeView?.name && <span className="base-cfg-ctx-type">· {ctxTypeLabel}</span>}
        {!activeView?.name && <span className="base-cfg-ctx-type" />}
        <button onClick={onClose} aria-label={t("common.close", "Schließen")} data-tip={t("common.close", "Schließen")} className="base-cfg-close"><X size={ICON.ui} /></button>
      </div>

      {/* Reiter: one config area at a time as an icon-only segmented control
          (pill track, active tab lifts onto the surface; maintainer
          2026-07-18). The active area's title lives in its own section below. */}
      <div className="base-cfg-tabs" role="tablist" aria-label={t("database.configure", "Konfigurieren")}>
        {BASE_CONFIG_AREAS.map((area) => {
          const AreaIcon = area.icon;
          const label = t(area.labelKey);
          const isDisabled = disabledAreas.includes(area.id);
          return (
            <button
              key={area.id}
              type="button"
              role="tab"
              aria-selected={activeArea === area.id}
              aria-disabled={isDisabled}
              aria-label={label}
              data-tip={isDisabled ? t("database.graphNoColumns", "Der Graph zeigt keine Eigenschaftsspalten.") : label}
              className={`base-cfg-tab${activeArea === area.id ? " active" : ""}${isDisabled ? " disabled" : ""}`}
              onClick={() => { if (!isDisabled) setActiveArea(area.id); }}
            >
              <AreaIcon size={ICON.ui} />
            </button>
          );
        })}
      </div>
      <div className="base-cfg-body custom-scrollbar">
      {PageHead}

      {/* Data source — its own tab (config redesign P5), so render it always
          open instead of behind the component's internal collapse. Sub-items
          lives here too (maintainer 2026-07-18): it is a database-STRUCTURE
          change (a self-relation), not a per-view display option. */}
      {activeArea === "source" && (
      <section className="base-cfg-section">
        <DatabaseSourceConfig dbConfig={dbConfig} onSaveConfig={onSaveConfig} alwaysExpanded />
        {onEnableSubItems && onSetSubItemsProperty && (() => {
          // Sub-items (P10, Notion "Sub-items"): the switch nests rows under
          // their parent (a self-relation). Enabling creates the parent
          // property + reverse column when the base has none yet. It is a
          // database-STRUCTURE change (a self-relation), so the toggle lives in
          // the data-source area and shows for every view type (maintainer
          // 2026-07-18) — only the table view renders the nesting.
          const selfRelationColumns = Object.entries((dbConfig?.columns ?? {}) as Record<string, any>)
            .filter(([, c]) => c && typeof c === "object" && c.input === "relation" && !c.reverseOf)
            .map(([name]) => name);
          return (
            <div className="base-cfg-group">
              <div className="base-cfg-grouplabel">{t("database.subItems", "Unterelemente")}</div>
              <div className="base-cfg-card">
                <div className="base-cfg-cardrow base-cfg-cardrow--split">
                  <span className="base-cfg-rowlabel">{t("database.subItems", "Unterelemente")}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!!subItemsProperty}
                    aria-label={t("database.enableSubItems", "Unterelemente aktivieren")}
                    className={`pv-switch${subItemsProperty ? " pv-switch-on" : ""}`}
                    onClick={() => { if (subItemsProperty) onSetSubItemsProperty(null); else onEnableSubItems(); }}
                  >
                    <span className="pv-switch-knob" />
                  </button>
                </div>
                {subItemsProperty && selfRelationColumns.length > 1 && (
                  <div className="base-cfg-cardrow base-cfg-cardrow--split">
                    <span className="base-cfg-rowlabel">{t("database.subItemsProperty", "Eltern-Eigenschaft")}</span>
                    <Select
                      ariaLabel={t("database.subItemsProperty", "Eltern-Eigenschaft")}
                      value={subItemsProperty}
                      onChange={(v) => onSetSubItemsProperty(v || null)}
                      options={selfRelationColumns.map((c) => ({ value: c, label: cells.columnLabel(c) }))}
                    />
                  </div>
                )}
                <div className="base-cfg-cardrow"><span className="base-cfg-empty">{t("database.subItemsHint", "Verschachtelt: Einträge mit Eltern-Relation erscheinen aufklappbar unter ihrem Eltern-Eintrag. Aus = flache Liste; die Eigenschaften bleiben erhalten.")}</span></div>
              </div>
            </div>
          );
        })()}

        {/* Where a task created HERE also goes (C4/S15). It belongs to the
            database, not to each dialog: an account can have several lists,
            and the database already carries a storage folder and a template.
            No choice = the task stays a note, exactly as today — so the row
            leads with that, and the hint says it out loud. The row only
            appears when a PIM account actually offers a list; an empty picker
            would be a promise nothing can keep. */}
        {taskListChoice && (
          <div className="base-cfg-group">
            <div className="base-cfg-grouplabel">{t("tasks.providerList", "Aufgabenlisten")}</div>
            <div className="base-cfg-card">
              <div className="base-cfg-cardrow base-cfg-cardrow--split">
                <span className="base-cfg-rowlabel">{t("tasks.alsoCreateIn", "Neue Aufgaben auch anlegen bei")}</span>
                <Select
                  ariaLabel={t("tasks.alsoCreateIn", "Neue Aufgaben auch anlegen bei")}
                  value={taskListChoice.value}
                  onChange={taskListChoice.onChange}
                  options={[
                    { value: "", label: t("tasks.noProviderList", "Keine — bleibt eine Notiz") },
                    ...taskListChoice.options,
                  ]}
                />
              </div>
              <div className="base-cfg-cardrow"><span className="base-cfg-empty">{t("tasks.alsoCreateInHint", "Ohne Auswahl bleibt eine neue Aufgabe eine Notiz — wie bisher.")}</span></div>
            </div>
          </div>
        )}
      </section>
      )}

      {/* View — the view type WITH its view-specific options right below
          (layout redesign, maintainer 2026-07-03): board grouping, calendar/
          timeline date fields, gallery cover, table sub-items and the date
          format live here instead of a detached "Layout" section at the end. */}
      {activeArea === "view" && (
      <section className="base-cfg-section">
        <div className="base-cfg-group">
        <div className="base-cfg-grouplabel">{t("database.viewType", "Ansichtstyp")}</div>
        <div className="base-cfg-typegrid" role="radiogroup" aria-label={t("database.viewType", "Ansichtstyp")}>
          {offeredViewTypes(extendedDbEnabled).map((v) => {
            const TileIcon = v.icon;
            const label = defaultViewName(t, v.type);
            return (
              <button
                key={v.type}
                type="button"
                role="radio"
                aria-checked={currentViewType === v.type}
                className={`base-cfg-typetile${currentViewType === v.type ? " active" : ""}`}
                onClick={() => onSetViewType(v.type)}
              >
                <TileIcon size={ICON.head} />
                <span className="base-cfg-typetile-label">{label}</span>
              </button>
            );
          })}
        </div>
        </div>

        <div className="base-cfg-group">
        <div className="base-cfg-grouplabel">{t("database.displayOptions", "Anzeige")}</div>
        <div className="base-cfg-card">
        {currentViewType === "board" && (
          <label className="base-cfg-field">{t("database.groupBy", "Gruppieren nach")}
            {/* Only curated-option or relation columns make sensible board
                columns (maintainer 2026-07-18) — the active value stays. */}
            <Select ariaLabel={t("database.groupBy", "Gruppieren nach")} value={boardGroupBy || ""} onChange={(v) => onSetBoardGroupBy(v)} options={columnsForBaseSelector("boardGroup", availableColumns, cells.getColumnInput, { current: boardGroupBy, isReverse: cells.isReverseColumn }).map((c) => ({ value: c, label: cells.columnLabel(c) }))} />
          </label>
        )}
        {/* Swimlanes (issue #83): a second axis from the same kinds of property
            as the columns, never the column property itself. */}
        {currentViewType === "board" && boardGroupBy && onSetBoardLaneBy && (
          <label className="base-cfg-field">{t("database.laneBy")}
            <Select
              ariaLabel={t("database.laneBy")}
              value={boardLaneBy && boardLaneBy !== boardGroupBy ? boardLaneBy : ""}
              data-testid="cfg-lane-by"
              onChange={(v) => onSetBoardLaneBy(v || null)}
              options={[
                { value: "", label: t("database.laneNone") },
                ...columnsForBaseSelector("boardGroup", availableColumns, cells.getColumnInput, { current: boardLaneBy ?? null, isReverse: cells.isReverseColumn })
                  .filter((c) => c !== boardGroupBy)
                  .map((c) => ({ value: c, label: cells.columnLabel(c) })),
              ]}
            />
          </label>
        )}
        {/* Whole-column tint (WP3): only meaningful for a curated option group. */}
        {currentViewType === "board" && boardGroupBy && ["select", "status", "multiselect"].includes(dbConfig?.columns?.[boardGroupBy]?.input) && (
          <label className="base-cfg-field">{t("database.boardColor", "Spaltenfarbe")}
            <Select
              ariaLabel={t("database.boardColor", "Spaltenfarbe")}
              value={boardColorMode === "column" ? "column" : "chip"}
              onChange={(v) => onSetBoardColorMode(v === "column" ? "column" : "chip")}
              options={[
                { value: "chip", label: t("database.boardColorChip", "Nur Chip") },
                { value: "column", label: t("database.boardColorColumn", "Ganze Liste") },
              ]}
            />
          </label>
        )}
        {/* Card colour by property (finding 2026-09-19): the key the timeline
            already writes (`colorBy`), read by the board for its cards. Only
            option-typed properties carry colours; the note's own colour wins,
            and the hint says so where the choice is made. */}
        {currentViewType === "board" && (
          <label className="base-cfg-field">{t("database.boardCardColorField")}
            <Select
              ariaLabel={t("database.boardCardColorField")}
              value={colorProp || ""}
              onChange={(v) => onSetColorField(v)}
              options={[
                { value: "", label: t("database.noColorField") },
                ...columnsForBaseSelector("boardGroup", availableColumns, cells.getColumnInput, { current: colorProp })
                  .filter((c) => ["select", "status", "multiselect"].includes(cells.getColumnInput(c) ?? ""))
                  .map((c) => ({ value: c, label: cells.columnLabel(c) })),
              ]}
            />
            <span className="base-cfg-hint">{t("database.boardCardColorHint")}</span>
          </label>
        )}
        {/* WIP limits (issue #83): one number per option of the grouping column.
            The header badge edits the same value; this list is where a whole
            board is set up at once. */}
        {currentViewType === "board" && boardGroupBy && onSetBoardWipLimit && Array.isArray(dbConfig?.columns?.[boardGroupBy]?.options) && dbConfig.columns[boardGroupBy].options.length > 0 && (
          <div className="base-cfg-field">
            <span>{t("database.wipLimit")}</span>
            <div style={{ display: "grid", gap: "var(--space-1)" }}>
              {dbConfig.columns[boardGroupBy].options.map((o: any) => {
                const key = String(typeof o === "string" ? o : o?.value ?? "");
                if (!key) return null;
                const limit = boardWipLimits?.[key];
                return (
                  <label key={key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{cells.renderTypedDisplay(boardGroupBy, key) ?? key}</span>
                    <TextInput
                      compact
                      type="number"
                      min={1}
                      value={limit != null ? String(limit) : ""}
                      placeholder="–"
                      aria-label={`${t("database.wipLimit")}: ${key}`}
                      data-testid={`cfg-wip-${key}`}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        onSetBoardWipLimit(key, e.target.value.trim() === "" || !Number.isInteger(n) || n <= 0 ? null : n);
                      }}
                      style={{ width: "4.5rem" }}
                    />
                  </label>
                );
              })}
            </div>
            <span className="base-cfg-hint">{t("database.wipLimitHint")}</span>
          </div>
        )}
        {/* Pinboard label-chip source (plan Pinboard P1): tags (default) or a
            curated multiselect property — mirrors the board grouping pattern. */}
        {currentViewType === "pinboard" && onSetPinboardFilterBy && (
          <label className="base-cfg-field">{t("database.pinboardFilterBy", "Label-Quelle")}
            <Select
              ariaLabel={t("database.pinboardFilterBy", "Label-Quelle")}
              value={pinboardFilterBy && pinboardFilterBy !== "tags" ? pinboardFilterBy : "tags"}
              onChange={(v) => onSetPinboardFilterBy(v)}
              options={[
                { value: "tags", label: t("sidebar.tags", "Tags") },
                // Property candidates as BARE keys (the on-disk contract), deduped,
                // and never the built-in file tags column — that IS the fixed
                // "tags" option above (maintainer bug report 2026-07-17: "tags"
                // showed up twice).
                ...Array.from(new Set(availableColumns.map((c) => c.replace(/^note\./, ""))))
                  .filter(
                    (bare) =>
                      bare !== "tags" &&
                      (dbConfig?.columns?.[`note.${bare}`]?.input === "multiselect" ||
                        dbConfig?.columns?.[bare]?.input === "multiselect"),
                  )
                  .map((bare) => ({ value: bare, label: cells.columnLabel(bare) })),
              ]}
            />
          </label>
        )}
        {(currentViewType === "calendar" || currentViewType === "timeline") && (
          <DateViewControls
            isTimeline={currentViewType === "timeline"}
            dateProp={dateProp}
            endProp={endProp}
            currentType={currentDateType}
            availableColumns={availableColumns}
            cells={cells}
            onSetDateField={onSetDateField}
            onSetDateFieldType={onSetDateFieldType}
            onSetEndDateField={onSetEndDateField}
            colorProp={colorProp}
            onSetColorField={onSetColorField}
          />
        )}
        {currentViewType === "gallery" && (
          <label className="base-cfg-field">{t("database.coverImage", "Titelbild")}
            {/* A cover holds an image reference (path / ![[…]] / URL) — offer
                only text/url (and untyped = text) properties (maintainer 2026-07-18). */}
            <Select ariaLabel={t("database.coverImage", "Titelbild")} value={coverImageProperty || ""} onChange={(v) => onSetCoverImage(v || null)} options={[{ value: "", label: t("database.noCover", "Kein Titelbild") }, ...columnsForBaseSelector("galleryCover", availableColumns, cells.getColumnInput, { current: coverImageProperty }).map((c) => ({ value: c, label: cells.columnLabel(c) }))]} />
          </label>
        )}
        <label className="base-cfg-field">{t("database.dateFormat", "Datumsformat")}
          <Select
            ariaLabel={t("database.dateFormat", "Datumsformat")}
            value={dateFormat}
            onChange={onSetDateFormat}
            options={[
              { value: "default", label: t("database.dateFormatDefault", "Standard (03.07.2026)") },
              { value: "long", label: t("database.dateFormatLong", "Lang (3. Juli 2026)") },
              { value: "iso", label: t("database.dateFormatIso", "ISO (2026-07-03)") },
              { value: "relative", label: t("database.dateFormatRelative", "Relativ (vor 3 Tagen)") },
            ]}
          />
        </label>
        </div>
        </div>
      </section>
      )}

      {/* Properties — split into VISIBLE (drag-reorderable, in this view) and
          HIDDEN (config redesign P3, clearer than one mixed checkbox list). The
          visible/hidden state IS the per-view `order`; toggling moves a column
          between the groups (onToggleColumn). */}
      {activeArea === "columns" && !disabledAreas.includes("columns") && (
      <section className="base-cfg-section">
        {(() => {
          const disabled = [
            ...["file.name", "file.mtime", "file.tasks"].filter((c) => !visibleColumns.includes(c)),
            ...availableColumns.filter((c) => !visibleColumns.includes(c)),
          ];
          const typeLabelOf = (col: string): string | null => {
            if (col.startsWith("file.")) return null;
            const input = cells.getColumnInput?.(col);
            if (!input) return null;
            return typeLabelMap[input] ?? null;
          };
          const renderRow = (col: string, dragIndex: number | null) => {
            const visible = dragIndex != null;
            // Relation direction badge: "→ target" for owning relations, "← source"
            // for computed reverse columns (P8); the stem keeps the row compact.
            const schema = cells.getColumnSchema?.(col);
            const stemOf = (p: string) => p.split("/").pop()?.replace(/\.base$/i, "") || p;
            const relBadge = schema?.reverseOf
              ? { text: `← ${stemOf(schema.reverseOf.base)}`, tip: t("database.badgeReverse", "Rückrelation zu „{{property}}“ in „{{base}}“", { property: schema.reverseOf.property, base: schema.reverseOf.base }) }
              : schema?.input === "relation" && schema.relationBase
                ? { text: `→ ${stemOf(schema.relationBase)}`, tip: t("database.badgeRelation", "Relation zu „{{base}}“", { base: schema.relationBase }) }
                : null;
            const typeLabel = typeLabelOf(col);
            return (
              <div
                key={col}
                ref={dragIndex != null ? colDrag.rowRef(dragIndex) : undefined}
                className={`base-cfg-colrow base-cfg-colrow--stack${dragIndex != null && colDrag.overIdx === dragIndex && colDrag.dragIdx !== null && colDrag.dragIdx !== dragIndex ? " base-cfg-row-drop" : ""}`}
                style={{ opacity: dragIndex != null && colDrag.dragIdx === dragIndex ? 0.5 : 1 }}
              >
                <div className="base-cfg-colhead">
                {visible ? (
                  <span
                    className="base-cfg-grip"
                    role="button"
                    aria-label={t("database.reorderProperty", "Eigenschaft verschieben (ziehen)")}
                    data-tip={t("database.reorderProperty", "Eigenschaft verschieben (ziehen)")}
                    {...colDrag.gripProps(dragIndex)}
                  >
                    <GripVertical size={ICON.meta} />
                  </span>
                ) : (
                  <span style={{ width: 12, flexShrink: 0 }} aria-hidden="true" />
                )}
                <div className="base-cfg-colidentity">
                <span className="base-cfg-colname">{cells.columnLabel(col)}</span>
                <div className="base-cfg-colmeta">
                {relBadge && <span className="base-cfg-badge" data-tip={relBadge.tip}>{relBadge.text}</span>}
                {typeLabel && <span className="base-cfg-typebadge">{typeLabel}</span>}
                {availableColumns.includes(col) && (
                  <span
                    className="base-cfg-badge"
                    data-tip={t("database.coverageTooltip", "In {{count}} von {{total}} Einträgen vorhanden", { count: columnCoverage.counts[col] ?? 0, total: columnCoverage.total })}
                  >{columnCoverage.counts[col] ?? 0}/{columnCoverage.total}</span>
                )}
                </div>
                </div>
                {onFillColumn && fillColumns?.has(col) && (
                  <IconButton size="sm" label={t("database.fill.action", { column: cells.columnLabel(col) })} onClick={() => onFillColumn(col)} data-testid="base-cfg-fill-column">
                    <Sparkles size={ICON.meta} />
                  </IconButton>
                )}
                {!col.startsWith("file.") && (
                  <button onClick={() => onOpenColumnEditor(col)} aria-label={t("properties.editColumn", { column: col })} data-tip={t("properties.editColumn", { column: col })} className="base-cfg-iconbtn"><Settings2 size={ICON.meta} /></button>
                )}
                <button
                  onClick={() => onToggleColumn(col)}
                  aria-label={visible ? t("database.hideColumn", "Ausblenden") : t("database.showColumn", "Einblenden")}
                  data-tip={visible ? t("database.hideColumn", "Ausblenden") : t("database.showColumn", "Einblenden")}
                  className="base-cfg-iconbtn"
                >
                  {visible ? <Eye size={ICON.ui} /> : <EyeOff size={ICON.ui} />}
                </button>
                </div>
                {visible && onSetSummary && (
                  <div className="base-cfg-colsummary">
                    <span>{t("database.summary")}</span>
                    <ColumnSummarySelect
                      columnLabel={cells.columnLabel(col)}
                      value={summaries?.[col] ?? ""}
                      compact
                      onChange={(value) => onSetSummary(col, value)}
                    />
                  </div>
                )}
              </div>
            );
          };
          return (
            <>
              <div className="base-cfg-group">
                <div className="base-cfg-grouplabel">{t("database.visibleColumns", "Sichtbar")}</div>
                {onSetSummary && <p className="base-cfg-hint">{t("database.summaryHint")}</p>}
                <div className="base-cfg-card">
                  {visibleColumns.length === 0 && <div className="base-cfg-cardrow"><span className="base-cfg-empty">{t("database.noVisibleColumns", "Keine Spalte sichtbar")}</span></div>}
                  {visibleColumns.map((col, i) => renderRow(col, i))}
                </div>
              </div>
              {disabled.length > 0 && (
                <div className="base-cfg-group">
                  <div className="base-cfg-grouplabel">{t("database.hiddenColumns", "Ausgeblendet")}</div>
                  <div className="base-cfg-card">{disabled.map((col) => renderRow(col, null))}</div>
                </div>
              )}
            </>
          );
        })()}
        {!showAddProp && (
          <button className="base-cfg-addrow" onClick={() => setShowAddProp(true)}><Plus size={ICON.meta} /> {t("database.newProperty", "Neue Eigenschaft")}</button>
        )}
        {showAddProp && (
          // Stacked full-width card (layout redesign): the name, the type and
          // the confirm never fight for one narrow row, and the type dropdown
          // opens over the card instead of colliding with the filter section.
          <div className="base-cfg-newprop">
            <input
              autoFocus
              type="text"
              className="base-cfg-input"
              placeholder={t("database.propertyNamePlaceholder", "Name der Eigenschaft...")}
              value={newPropName}
              onChange={(e) => setNewPropName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") commitNewProp(); if (e.key === "Escape") setShowAddProp(false); }}
            />
            <Select
              ariaLabel={t("properties.type", { defaultValue: "Typ" })}
              value={newPropType}
              size="sm"
              minWidth={0}
              onChange={setNewPropType}
              options={baseInputTypeOptions(t)}
            />
            {newPropExists && <div className="base-cfg-empty">{t("database.propertyExists", "Diese Eigenschaft existiert bereits.")}</div>}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "6px" }}>
              <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setShowAddProp(false)}>{t("common.cancel", "Abbrechen")}</button>
              <button className="base-cfg-addbtn" onClick={commitNewProp} disabled={!newPropName.trim() || newPropExists} style={{ opacity: !newPropName.trim() || newPropExists ? 0.5 : 1 }}>{t("database.add", "Hinzufügen")}</button>
            </div>
          </div>
        )}
      </section>
      )}

      {/* Property filters — editable rows with an all/any toggle (P4, F3). */}
      {activeArea === "filter" && (
      <section className="base-cfg-section">
        {/* A filter from a sentence (plan KI-Harness P5-4): the rules it would be are shown first, and only "Apply" adds them. */}
        {ai && (
          <FilterInWords
            ai={ai}
            columns={filterWordsColumns}
            rows={filterValueRows}
            onApply={(rules, logic) => mutateViewFilters((v) => addFilterRules(v, rules, logic, filterLogic))}
          />
        )}
        <div className="base-cfg-seg" role="group" aria-label={t("database.filterLogic", "Verknüpfung")} style={{ alignSelf: "flex-start" }}>
          <button
            className={filterLogic === "all" ? "active" : ""}
            data-tip={t("database.filterMatchAllTip", "Alle Bedingungen müssen zutreffen")}
            onClick={() => setFilterLogic("all")}
          >{t("database.filterMatchAll", "Alle")}</button>
          <button
            className={filterLogic === "any" ? "active" : ""}
            data-tip={t("database.filterMatchAnyTip", "Mindestens eine Bedingung muss zutreffen")}
            onClick={() => setFilterLogic("any")}
          >{t("database.filterMatchAny", "Beliebige")}</button>
        </div>
        <div className="base-cfg-card">
        {!filterModel.hasEntries && getContextFilters(dbConfig).length === 0 && !embedScope && !draftFilter && !draftGroup && <div className="base-cfg-filterchip"><span className="base-cfg-empty">{t("database.noFilters", "Keine Filter aktiv")}</span></div>}
        {filterModel.entries.map((entry) => {
          const key = `${entry.ref.list}-${entry.ref.idx}`;
          if (entry.kind === "opaque") {
            return (
              <div key={key} className="base-cfg-chiprow" data-tip={entry.unapplied.length === 0 ? t("database.complexFilterTip", "Verschachtelter Filter aus Obsidian – bleibt erhalten und wird angewendet, ist hier aber nicht editierbar.") : undefined}>
                <span className="base-cfg-rawfilter">
                  <span style={{ fontStyle: "italic", color: "var(--text-muted)" }}>{t("database.complexFilter", "Komplexer Filter (nicht editierbar)")}</span>
                  {entry.unapplied.length > 0 && (
                    <span className="base-cfg-notapplied" data-testid="filter-not-applied">
                      <AlertTriangle size={ICON.meta} aria-hidden="true" />
                      {t("database.filterPartlyNotApplied", { conditions: entry.unapplied.join(", ") })}
                    </span>
                  )}
                </span>
                <button onClick={() => mutateViewFilters((v) => removeFilterEntry(v, entry.ref))} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
              </div>
            );
          }
          if (entry.kind === "rawString") {
            return (
              <div key={key} className="base-cfg-chiprow">
                <FilterRawText text={entry.raw} notApplied={entry.applied ? null : t("database.filterNotApplied")} />
                <button onClick={() => mutateViewFilters((v) => removeFilterEntry(v, entry.ref))} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
              </div>
            );
          }
          if (entry.kind === "rule") {
            if (editingKey !== key) {
              return (
                <FilterChip
                  key={key}
                  rule={entry.rule}
                  cells={filterCells}
                  t={t}
                  onEdit={() => setEditingKey(key)}
                  onRemove={() => mutateViewFilters((v) => removeFilterEntry(v, entry.ref))}
                />
              );
            }
            return (
              <div key={key} className="base-cfg-filteredit">
                <FilterRow fields={filterFields}
                  rule={entry.rule}
                  availableColumns={filterColumns}
                  filterValueRows={filterValueRows}
                  cells={filterCells}
                  t={t}
                  onChange={(rule) => {
                    if (rule.value === SELF_MARKER && rule.column) {
                      // Convert a per-view rule into a base-global context filter:
                      // remove from the active view, add to the config's contextFilters.
                      onMutateFilters((cfg) => addContextFilter(activeViewFilters(cfg, (v) => { removeFilterEntry(v, entry.ref); }), rule.column));
                      setEditingKey(null);
                      return;
                    }
                    if (rule.column && (rule.value !== "" || rule.op === "empty" || rule.op === "notEmpty" || entry.rule.value === rule.value)) {
                      mutateViewFilters((v) => updateTopFilterRule(v, entry.ref, serializePropertyFilter(rule)));
                    }
                  }}
                  onRemove={() => mutateViewFilters((v) => removeFilterEntry(v, entry.ref))}
                />
                <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setEditingKey(null)}>{t("database.filterDone", "Fertig")}</button>
              </div>
            );
          }
          // Group box: own all/any toggle, its rules, a per-group draft row.
          const draft = groupDrafts[groupKey(entry.ref)];
          return (
            <div key={key} className="base-cfg-filtergroup" style={{ border: "1px solid var(--border-color)", borderRadius: "var(--radius-sm)", padding: "6px", display: "flex", flexDirection: "column", gap: "4px", background: "var(--bg-secondary)" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
                <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)" }}>{t("database.filterGroup", "Gruppe")}</span>
                <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                  <div className="base-cfg-seg" role="group" aria-label={t("database.filterLogic", "Verknüpfung")}>
                    <button
                      className={entry.logic === "all" ? "active" : ""}
                      data-tip={t("database.filterMatchAllTip", "Alle Bedingungen müssen zutreffen")}
                      onClick={() => mutateViewFilters((v) => setGroupLogic(v, entry.ref, "all"))}
                    >{t("database.filterMatchAll", "Alle")}</button>
                    <button
                      className={entry.logic === "any" ? "active" : ""}
                      data-tip={t("database.filterMatchAnyTip", "Mindestens eine Bedingung muss zutreffen")}
                      onClick={() => mutateViewFilters((v) => setGroupLogic(v, entry.ref, "any"))}
                    >{t("database.filterMatchAny", "Beliebige")}</button>
                  </div>
                  <button onClick={() => mutateViewFilters((v) => removeFilterEntry(v, entry.ref))} aria-label={t("database.removeGroup", "Gruppe entfernen")} data-tip={t("database.removeGroup", "Gruppe entfernen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
                </div>
              </div>
              {entry.items.map((item) => {
                const itemKey = `${key}-${item.idx}`;
                if (item.rule && editingKey !== itemKey) {
                  return (
                    <FilterChip
                      key={item.idx}
                      rule={item.rule}
                      cells={filterCells}
                      t={t}
                      onEdit={() => setEditingKey(itemKey)}
                      onRemove={() => mutateViewFilters((v) => removeGroupRule(v, entry.ref, item.idx))}
                    />
                  );
                }
                return item.rule ? (
                  <div key={item.idx} className="base-cfg-filteredit">
                    <FilterRow fields={filterFields}
                      rule={item.rule}
                      availableColumns={filterColumns}
                      filterValueRows={filterValueRows}
                      cells={filterCells}
                      t={t}
                      onChange={(rule) => {
                        if (rule.value === SELF_MARKER && rule.column) {
                          // Convert a per-view group rule into a base-global context filter.
                          onMutateFilters((cfg) => addContextFilter(activeViewFilters(cfg, (v) => { removeGroupRule(v, entry.ref, item.idx); }), rule.column));
                          setEditingKey(null);
                          return;
                        }
                        if (rule.column && (rule.value !== "" || rule.op === "empty" || rule.op === "notEmpty" || item.rule!.value === rule.value)) {
                          mutateViewFilters((v) => updateGroupRule(v, entry.ref, item.idx, serializePropertyFilter(rule)));
                        }
                      }}
                      onRemove={() => mutateViewFilters((v) => removeGroupRule(v, entry.ref, item.idx))}
                    />
                    <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setEditingKey(null)}>{t("database.filterDone", "Fertig")}</button>
                  </div>
                ) : (
                  <div key={item.idx} className="base-cfg-chiprow">
                    <FilterRawText text={item.raw} notApplied={item.applied ? null : t("database.filterNotApplied")} />
                    <button onClick={() => mutateViewFilters((v) => removeGroupRule(v, entry.ref, item.idx))} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
                  </div>
                );
              })}
              {draft && (
                <FilterRow fields={filterFields}
                  rule={draft}
                  availableColumns={filterColumns}
                  filterValueRows={filterValueRows}
                  cells={filterCells}
                  t={t}
                  onChange={(rule) => commitGroupDraft(entry.ref, rule)}
                  onRemove={() => setGroupDrafts((prev) => { const next = { ...prev }; delete next[groupKey(entry.ref)]; return next; })}
                />
              )}
              {!draft && (
                <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setGroupDrafts((prev) => ({ ...prev, [groupKey(entry.ref)]: { column: "", op: "==", value: "" } }))}>
                  <Plus size={ICON.meta} /> {t("database.addRule", "Regel hinzufügen")}
                </button>
              )}
            </div>
          );
        })}
        {getContextFilters(dbConfig).map((prop) => (
          <div key={`ctx-${prop}`} className="base-cfg-chiprow" data-tip={t("database.filterThisNoteTip", "Filtert im eingebetteten Zustand auf die aktuelle Notiz; alleine geöffnet werden alle Zeilen gezeigt.")}>
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {cells.columnLabel(prop)} · {t("database.opContains", "enthält")} · <strong>{t("database.filterThisNote", "Diese Notiz")}</strong>
            </span>
            <button onClick={() => onMutateFilters((cfg) => removeContextFilter(cfg, prop))} aria-label={t("common.delete", "Löschen")} data-tip={t("common.delete", "Löschen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
          </div>
        ))}
        {/* Embed scope, unified into the filter list (maintainer 2026-07-07): the
            auto-scope of an embedded, related database as a "Diese Notiz" row —
            switch the relation or choose "Alle anzeigen". Runtime-only, not saved. */}
        {embedScope && (
          <div className="base-cfg-chiprow" data-tip={t("database.embedScopeLabel", "Diese Datenbank auf die aktuelle Notiz filtern")}>
            <Filter size={ICON.meta} aria-hidden="true" style={{ flexShrink: 0, color: "var(--text-muted)" }} />
            <Select
              ariaLabel={t("database.embedScopeLabel", "Diese Datenbank auf die aktuelle Notiz filtern")}
              value={embedScope.selection}
              size="sm"
              minWidth={60}
              onChange={embedScope.onChange}
              options={embedScope.options}
            />
          </div>
        )}
        {draftFilter && (
          <FilterRow fields={filterFields}
            rule={draftFilter}
            availableColumns={filterColumns}
            filterValueRows={filterValueRows}
            cells={filterCells}
            t={t}
            onChange={commitDraft}
            onRemove={() => setDraftFilter(null)}
          />
        )}
        {draftGroup && (
          <div className="base-cfg-filtergroup" style={{ border: "1px dashed var(--border-color)", borderRadius: "var(--radius-sm)", padding: "6px", display: "flex", flexDirection: "column", gap: "4px", background: "var(--bg-secondary)" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "6px" }}>
              <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.04em", color: "var(--text-muted)" }}>{t("database.filterGroup", "Gruppe")}</span>
              <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                <div className="base-cfg-seg" role="group" aria-label={t("database.filterLogic", "Verknüpfung")}>
                  <button className={draftGroup.logic === "all" ? "active" : ""} onClick={() => setDraftGroup({ ...draftGroup, logic: "all" })}>{t("database.filterMatchAll", "Alle")}</button>
                  <button className={draftGroup.logic === "any" ? "active" : ""} onClick={() => setDraftGroup({ ...draftGroup, logic: "any" })}>{t("database.filterMatchAny", "Beliebige")}</button>
                </div>
                <button onClick={() => setDraftGroup(null)} aria-label={t("database.removeGroup", "Gruppe entfernen")} data-tip={t("database.removeGroup", "Gruppe entfernen")} className="base-cfg-delbtn"><Trash2 size={ICON.meta} /></button>
              </div>
            </div>
            <FilterRow fields={filterFields}
              rule={draftGroup.rule}
              availableColumns={filterColumns}
              filterValueRows={filterValueRows}
              cells={filterCells}
              t={t}
              onChange={(rule) => commitDraftGroup(draftGroup.logic, rule)}
            />
          </div>
        )}
        </div>
        <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
          {!draftFilter && (
            <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setDraftFilter({ column: "", op: "==", value: "" })}><Plus size={ICON.meta} /> {t("database.addFilter", "Filter hinzufügen")}</button>
          )}
          {!draftGroup && (
            <button className="base-cfg-addrow" style={{ margin: 0 }} onClick={() => setDraftGroup({ logic: "all", rule: { column: "", op: "==", value: "" } })}><Plus size={ICON.meta} /> {t("database.addFilterGroup", "Gruppe hinzufügen")}</button>
          )}
        </div>
      </section>
      )}

      {/* Sort — rule rows for every view type (P9). */}
      {activeArea === "sort" && (
        <SortSection sortRules={sortRules} availableColumns={availableColumns} cells={cells} t={t} onSetSortRules={onSetSortRules} />
      )}

      </div>
    </aside>
  );
}
