import React, { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BaseTableView } from "../../src/components/base/BaseTableView";
import { InlineMultiSelect, InlineRelationEditor } from "../../src/components/BaseInlineEditors";
import type { BaseCells } from "../../src/components/base/useBaseCells";
import { Rating } from "@plainva/ui";
import "../../../../packages/ui/src/styles/base-colors.css";
import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import "../../../../packages/ui/src/themes/index.css";
import "../../src/App.css";
import "../../src/components/base/base.css";
import "../../../../packages/ui/src/i18n";

/**
 * The desktop database table on its own, with the widths a view stores
 * (views[i].plainva.widths): the spec measures what the browser draws. A
 * resize reports the width it would persist; the probe feeds it back the way
 * BaseViewer does (the saved config re-renders the table). With `editing`,
 * one cell of the first row shows the real inline editor of its column
 * (tags: InlineMultiSelect, kunde: InlineRelationEditor). The column
 * `score` is the real Rating, pressed where it stands; with `subItems`, Gamma
 * nests under Alpha and the first column draws the disclosure toggle.
 */
const defaultColumns = ["file.name", "status", "owner", "notes"];
const rows = [
  { "file.path": "Projekte/Alpha.md", "file.name": "Alpha", status: "active", owner: "Ada", notes: "A longer note text that would take the space of the column if it could", score: 3, tags: ["one", "two", "three"], kunde: ["[[ACME]]", "[[Globex Corporation]]"], due: "2026-12-30" },
  { "file.path": "Projekte/Beta.md", "file.name": "Beta", status: "paused", owner: "Grace", notes: "https://example.com/a/very/long/link/without/any/space/to/wrap/at/all/and/more", tags: ["four"], kunde: [], due: "2027-01-04" },
];
const child = { "file.path": "Projekte/Gamma.md", "file.name": "Gamma", parent: "[[Alpha]]", status: "done", owner: "Lin", notes: "Nested", score: 1 };
const rated: number[] = [];
const LONG_PARAGRAPH = "A long paragraph in one cell, the kind a notes column carries: it says what happened at the meeting, who takes which step next, and why the date moved by a week, and it goes on well past any width a column would sensibly have.";
const t = (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k;
/** What the notes cell carries beside its text: a comments button, or a proposal standing for one 120 px wide. */
type Extra = "comment" | "proposal" | undefined;
/** The text of a cell as useBaseCells draws it: its text apart from the controls beside it. */
const textCell = (d: string, extra: Extra) => (
  <div className="base-cell">
    <span className="base-cell-text">{d}</span>
    {extra === "comment" ? <button type="button" className="base-cell-comments">123</button>
      : extra === "proposal" ? <span className="base-cell-proposed base-cell-proposed--beside"><button type="button" style={{ width: 120, flexShrink: 0 }}>Proposed</button></span> : null}
  </div>
);
const cellsFor = (editing: string | undefined, extra: Extra = undefined, ratingMax = 5, extraCol = "notes") => ({
  editingCell: editing ? { path: "Projekte/Alpha.md", col: editing } : null,
  columnLabel: (c: string) => c,
  formatValueForDisplay: (v: unknown) => ({ displayVal: Array.isArray(v) ? v.join(", ") : String(v ?? ""), isMissing: v === undefined }),
  cellDrawsControl: (_r: Record<string, unknown>, c: string) => c === "score" || (!!extra && c === extraCol),
  renderEditableCell: (r: Record<string, unknown>, c: string, v: unknown, d: string) =>
    c === "score" ? <Rating label="score" max={ratingMax} value={Number(v) || 0} onChange={(n) => rated.push(n)} />
    : !editing || c !== editing || r["file.path"] !== "Projekte/Alpha.md" ? textCell(d, c === extraCol ? extra : undefined)
    : c === "tags" ? <InlineMultiSelect value={v} options={[{ value: "four" }, { value: "a much longer option" }]} onCommit={() => {}} onClose={() => {}} t={t} />
    : <InlineRelationEditor value={v} search={async () => [{ title: "Initech Industries", path: "Kunden/Initech.md" }]} onCommit={() => {}} onClose={() => {}} t={t} />,
  resolveTarget: () => undefined,
  linksReady: false,
}) as unknown as BaseCells;

let root: Root | undefined;
/** Stores widths into the mounted table as a saved config would, e.g. in the middle of a pull. */
let setStoredWidths: ((w: Record<string, number>) => void) | undefined;
const persisted: { col: string; width: number }[] = [];

function Probe({ initial, selection, columns, editing, nested, extra, extraCol, title, shortText, emptyNotes, ratingMax }: { initial: Record<string, number>; selection: boolean; columns: string[]; editing?: string; nested: boolean; extra: Extra; extraCol?: string; title?: string; shortText?: boolean; emptyNotes?: boolean; ratingMax?: number }) {
  const [widths, setWidths] = useState(initial);
  useEffect(() => { setStoredWidths = setWidths; }, []);
  const first = { ...rows[0], ...(title ? { "file.name": title } : {}), ...(extra && !shortText ? { notes: LONG_PARAGRAPH } : {}), ...(emptyNotes ? { notes: "" } : {}) };
  const data = [first, ...rows.slice(1)];
  return (
    <BaseTableView
      dbData={nested ? [...data, child] : data}
      subItems={nested ? { property: "parent", expandedKeys: new Set(["Projekte/Alpha.md"]), onToggleExpand: () => {} } : undefined}
      visibleColumns={columns}
      colWidths={widths}
      cells={cellsFor(editing, extra, ratingMax, extraCol)}
      getSortState={() => null}
      onToggleHeaderSort={() => {}}
      onReorderColumns={() => {}}
      onPersistColumnWidth={(col, width) => { persisted.push({ col, width }); setWidths((w) => ({ ...w, [col]: width })); }}
      onOpenColumnEditor={() => {}}
      onToggleColumn={() => {}}
      selection={selection ? { selected: new Set(), allSelected: false, onToggleAll: () => {}, onClick: () => {} } : undefined}
    />
  );
}

const probe = {
  persisted,
  rated,
  mount(options: { widths: Record<string, number>; hostWidth: number; selection?: boolean; columns?: string[]; editing?: string; subItems?: boolean; extra?: Extra; extraCol?: string; title?: string; shortText?: boolean; emptyNotes?: boolean; ratingMax?: number }) {
    persisted.length = 0;
    rated.length = 0;
    document.documentElement.dataset.theme = "light";
    const host = document.getElementById("host")!;
    host.style.width = `${options.hostWidth}px`;
    root?.unmount();
    root = createRoot(host);
    root.render(<Probe key={Math.random()} initial={options.widths} selection={!!options.selection} columns={options.columns ?? defaultColumns} editing={options.editing} nested={!!options.subItems} extra={options.extra} extraCol={options.extraCol} title={options.title} shortText={options.shortText} emptyNotes={options.emptyNotes} ratingMax={options.ratingMax} />);
  },
  setWidths(widths: Record<string, number>) {
    setStoredWidths?.(widths);
  },
  /**
   * What each body cell of a column carries for its width: its class, the
   * styles the table sets, and whether its text takes a line. During a pull
   * the DOM must read as a fresh draw at the pulled width does.
   */
  cellState(col: string): string[] {
    return Array.from(document.querySelectorAll<HTMLElement>("td[data-col]")).filter((td) => td.dataset.col === col).map((td) => {
      const text = td.querySelector<HTMLElement>(".base-cell-text");
      return [td.className, td.style.maxWidth, td.style.overflow, td.style.overflowWrap, td.style.whiteSpace, td.style.getPropertyValue("--base-col-w"), text ? getComputedStyle(text).display : "-"].join(" | ");
    });
  },
  /** The drawn width of every column head, by column. */
  drawn(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const th of Array.from(document.querySelectorAll<HTMLElement>("th[data-col]"))) out[th.dataset.col!] = Math.round(th.getBoundingClientRect().width);
    return out;
  },
  /**
   * The open inline editor against its cell: how far the cell (or the scroll
   * pane) cuts it on the right, 0 when all of it shows.
   */
  editor() {
    const ed = document.querySelector<HTMLElement>(".base-inline-editor");
    const td = ed?.closest("td") as HTMLElement | null;
    if (!ed || !td) return null;
    const e = ed.getBoundingClientRect();
    const c = td.getBoundingClientRect();
    const pane = (td.closest(".custom-scrollbar") as HTMLElement).getBoundingClientRect();
    const clips = getComputedStyle(td).overflowX !== "visible";
    return {
      cellWidth: Math.round(c.width),
      editorWidth: Math.round(e.width),
      cutByCell: clips ? Math.max(0, Math.round(e.right - c.right)) : 0,
      insideCell: e.left >= c.left - 0.5 && e.right <= c.right + 0.5,
      paneRight: Math.round(pane.right),
      editorRight: Math.round(e.right),
    };
  },
  /** Per head: how far its last action button reaches past the head (px, 0 = inside). */
  headButtonsCut(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const th of Array.from(document.querySelectorAll<HTMLElement>("th[data-col]"))) {
      const btns = Array.from(th.querySelectorAll<HTMLElement>(".base-th-actions button"));
      if (!btns.length) continue;
      out[th.dataset.col!] = Math.max(0, Math.round(btns[btns.length - 1].getBoundingClientRect().right - th.getBoundingClientRect().right));
    }
    return out;
  },
  /**
   * Per body cell (column, row): how far its widest button reaches past what
   * the cell shows (px, 0 = all of it), counting the cell's clip.
   */
  controls(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const td of Array.from(document.querySelectorAll<HTMLElement>("td[data-col]"))) {
      const btns = Array.from(td.querySelectorAll<HTMLElement>("button"));
      if (!btns.length) continue;
      const c = td.getBoundingClientRect();
      const row = td.closest("tr")!.rowIndex;
      out[`${td.dataset.col}@${row}`] = Math.max(0, ...btns.map((b) => Math.round(b.getBoundingClientRect().right - c.right)));
    }
    return out;
  },
  /** The first row's cell of a column: its width and how many lines its text takes. */
  cell(col: string) {
    const td = document.querySelector<HTMLElement>(`tbody tr td[data-col="${CSS.escape(col)}"]`)!;
    const text = td.querySelector<HTMLElement>(".base-cell-text");
    const lh = text ? parseFloat(getComputedStyle(text).lineHeight) || 20 : 20;
    return { width: Math.round(td.getBoundingClientRect().width), lines: text ? Math.round(text.getBoundingClientRect().height / lh) : 0 };
  },
  table() {
    const t = document.querySelector<HTMLElement>('[data-testid="base-table"]')!;
    return { width: Math.round(t.getBoundingClientRect().width), host: Math.round(document.getElementById("host")!.getBoundingClientRect().width) };
  },
};
export type ColumnWidthsProbeWindow = Window & { columnWidthsProbe: typeof probe };
(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe = probe;
