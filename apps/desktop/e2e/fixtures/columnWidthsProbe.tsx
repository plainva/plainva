import React, { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BaseTableView } from "../../src/components/base/BaseTableView";
import type { BaseCells } from "../../src/components/base/useBaseCells";
import "../../../../packages/ui/src/styles/base-colors.css";
import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import "../../../../packages/ui/src/themes/index.css";
import "../../src/App.css";
import "../../../../packages/ui/src/i18n";

/**
 * The desktop database table on its own, with the widths a view stores
 * (views[i].plainva.widths): the spec measures what the browser draws. A
 * resize reports the width it would persist; the probe feeds it back the way
 * BaseViewer does (the saved config re-renders the table).
 */
const columns = ["file.name", "status", "owner", "notes"];
const rows = [
  { "file.path": "Projekte/Alpha.md", "file.name": "Alpha", status: "active", owner: "Ada", notes: "A longer note text that would take the space of the column if it could" },
  { "file.path": "Projekte/Beta.md", "file.name": "Beta", status: "paused", owner: "Grace", notes: "https://example.com/a/very/long/link/without/any/space/to/wrap/at/all/and/more" },
];
const cells = {
  editingCell: null,
  columnLabel: (c: string) => c,
  formatValueForDisplay: (v: unknown) => ({ displayVal: String(v ?? ""), isMissing: v === undefined }),
  renderEditableCell: (_r: unknown, _c: string, _v: unknown, d: string) => <span>{d}</span>,
  resolveTarget: () => undefined,
  linksReady: false,
} as unknown as BaseCells;

let root: Root | undefined;
const persisted: { col: string; width: number }[] = [];

function Probe({ initial, selection }: { initial: Record<string, number>; selection: boolean }) {
  const [widths, setWidths] = useState(initial);
  return (
    <BaseTableView
      dbData={rows}
      visibleColumns={columns}
      colWidths={widths}
      cells={cells}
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
  mount(options: { widths: Record<string, number>; hostWidth: number; selection?: boolean }) {
    persisted.length = 0;
    document.documentElement.dataset.theme = "light";
    const host = document.getElementById("host")!;
    host.style.width = `${options.hostWidth}px`;
    root?.unmount();
    root = createRoot(host);
    root.render(<Probe key={Math.random()} initial={options.widths} selection={!!options.selection} />);
  },
  /** The drawn width of every column head, by column. */
  drawn(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const th of Array.from(document.querySelectorAll<HTMLElement>("th[data-col]"))) out[th.dataset.col!] = Math.round(th.getBoundingClientRect().width);
    return out;
  },
  table() {
    const t = document.querySelector<HTMLElement>('[data-testid="base-table"]')!;
    return { width: Math.round(t.getBoundingClientRect().width), host: Math.round(document.getElementById("host")!.getBoundingClientRect().width) };
  },
};
export type ColumnWidthsProbeWindow = Window & { columnWidthsProbe: typeof probe };
(window as unknown as ColumnWidthsProbeWindow).columnWidthsProbe = probe;
