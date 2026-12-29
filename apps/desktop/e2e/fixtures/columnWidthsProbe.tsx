import React, { useState } from "react";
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
const t = (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k;
const cellsFor = (editing: string | undefined) => ({
  editingCell: editing ? { path: "Projekte/Alpha.md", col: editing } : null,
  columnLabel: (c: string) => c,
  formatValueForDisplay: (v: unknown) => ({ displayVal: Array.isArray(v) ? v.join(", ") : String(v ?? ""), isMissing: v === undefined }),
  cellDrawsControl: (_r: Record<string, unknown>, c: string) => c === "score",
  renderEditableCell: (r: Record<string, unknown>, c: string, v: unknown, d: string) =>
    c === "score" ? <Rating label="score" max={5} value={Number(v) || 0} onChange={(n) => rated.push(n)} />
    : !editing || c !== editing || r["file.path"] !== "Projekte/Alpha.md" ? <span>{d}</span>
    : c === "tags" ? <InlineMultiSelect value={v} options={[{ value: "four" }, { value: "a much longer option" }]} onCommit={() => {}} onClose={() => {}} t={t} />
    : <InlineRelationEditor value={v} search={async () => [{ title: "Initech Industries", path: "Kunden/Initech.md" }]} onCommit={() => {}} onClose={() => {}} t={t} />,
  resolveTarget: () => undefined,
  linksReady: false,
}) as unknown as BaseCells;

let root: Root | undefined;
const persisted: { col: string; width: number }[] = [];

function Probe({ initial, selection, columns, editing, nested }: { initial: Record<string, number>; selection: boolean; columns: string[]; editing?: string; nested: boolean }) {
  const [widths, setWidths] = useState(initial);
  return (
    <BaseTableView
      dbData={nested ? [...rows, child] : rows}
      subItems={nested ? { property: "parent", expandedKeys: new Set(["Projekte/Alpha.md"]), onToggleExpand: () => {} } : undefined}
      visibleColumns={columns}
      colWidths={widths}
      cells={cellsFor(editing)}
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
  mount(options: { widths: Record<string, number>; hostWidth: number; selection?: boolean; columns?: string[]; editing?: string; subItems?: boolean }) {
    persisted.length = 0;
    rated.length = 0;
    document.documentElement.dataset.theme = "light";
    const host = document.getElementById("host")!;
    host.style.width = `${options.hostWidth}px`;
    root?.unmount();
    root = createRoot(host);
    root.render(<Probe key={Math.random()} initial={options.widths} selection={!!options.selection} columns={options.columns ?? defaultColumns} editing={options.editing} nested={!!options.subItems} />);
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
  table() {
    const t = document.querySelector<HTMLElement>('[data-testid="base-table"]')!;
    return { width: Math.round(t.getBoundingClientRect().width), host: Math.round(document.getElementById("host")!.getBoundingClientRect().width) };
  },
};
export type ColumnWidthsProbeWindow = Window & { columnWidthsProbe: typeof probe };
(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe = probe;
