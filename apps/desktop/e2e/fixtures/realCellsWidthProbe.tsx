import React, { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BaseTableView } from "../../src/components/base/BaseTableView";
import { useBaseCells } from "../../src/components/base/useBaseCells";
import { VaultContext } from "../../src/contexts/VaultContext";
import type { ProposedCell } from "@plainva/ui";
import "../../../../packages/ui/src/styles/base-colors.css";
import "../../../../packages/ui/src/styles/tokens.css";
import "../../../../packages/ui/src/styles/ui.css";
import "../../../../packages/ui/src/themes/index.css";
import "../../src/App.css";
import "../../src/components/base/base.css";
import "../../../../packages/ui/src/i18n";

/**
 * The desktop database table with the REAL cell layer (useBaseCells), not a
 * stand-in: the cells under test draw what the app draws - the proposal chip
 * (ProposedValueChip), the button to a cell's comments, the editable rating -
 * at the widths a view stores (review 2026-12-29, column widths round 3).
 * No index and no vault: nothing here is written or looked up.
 */
const PATH = "Projekte/Alpha.md";
export const LONG_PARAGRAPH = "A long paragraph in one cell, the kind a notes column carries: it says what happened at the meeting, who takes which step next, and why the date moved by a week, and it goes on well past any width a column would sensibly have.";
type Extra = "comment" | "proposal";
const vault = { vaultAdapter: null, queryService: null, vaultPath: "/probe-vault", indexer: null, fileTreeVersion: 0, triggerFileTreeUpdate: () => {} } as unknown as React.ContextType<typeof VaultContext>;
const dbConfig = { columns: { score: { input: "rating" } } };
const opened: string[] = [];

function Probe({ widths, extra, long, proposal }: { widths: Record<string, number>; extra: Extra; long: boolean; proposal?: string }) {
  const [dbData, setDbData] = useState<Record<string, unknown>[]>(() => [
    { "file.path": PATH, "file.name": "Alpha", notes: long ? LONG_PARAGRAPH : "Short", score: 3 },
    { "file.path": "Projekte/Beta.md", "file.name": "Beta", notes: "Other", score: 1 },
  ]);
  const proposedCells = extra === "proposal"
    ? new Map([[PATH, new Map<string, ProposedCell>([["notes", { path: PATH, column: "notes", comment: { authorMemberId: "member-1" } as ProposedCell["comment"], value: proposal ?? "A proposed note text that is longer than a word", removed: false }]])]])
    : undefined;
  const commentedProperties = extra === "comment" ? new Map([[PATH, new Map([["notes", 3]])]]) : undefined;
  const cells = useBaseCells({
    dbConfig, dbData, setDbData,
    commentedProperties,
    onOpenPropertyComments: (_p, col) => opened.push(`comments:${col}`),
    proposedCells,
    onOpenProposedCell: (cell) => opened.push(`proposal:${cell.column}`),
  });
  return (
    <BaseTableView
      dbData={dbData}
      visibleColumns={["file.name", "notes", "score"]}
      colWidths={widths}
      cells={cells}
      getSortState={() => null}
      onToggleHeaderSort={() => {}}
      onReorderColumns={() => {}}
      onPersistColumnWidth={() => {}}
      onOpenColumnEditor={() => {}}
      onToggleColumn={() => {}}
    />
  );
}

let root: Root | undefined;
function mount(o: { widths: Record<string, number>; extra: Extra; long: boolean; hostWidth: number; proposal?: string }) {
  const host = document.getElementById("host")!;
  host.style.width = `${o.hostWidth}px`;
  root?.unmount();
  root = createRoot(host);
  root.render(<VaultContext.Provider value={vault}><Probe key={JSON.stringify(o)} widths={o.widths} extra={o.extra} long={o.long} proposal={o.proposal} /></VaultContext.Provider>);
}

/** Every pressable of the first row's cells: whether it lies whole in its cell and whether a press at its middle reaches it. */
function controls(cols: string[]) {
  const tr = document.querySelector<HTMLElement>(`tbody tr`)!;
  const out: { col: string; name: string; inside: boolean; hit: boolean; width: number }[] = [];
  for (const col of cols) {
    const td = tr.querySelector<HTMLElement>(`td[data-col="${col}"]`)!;
    for (const el of td.querySelectorAll<HTMLElement>("button, [role=button], [role=radio], input")) {
      if (el.getBoundingClientRect().width === 0) continue;
      // A long paragraph makes the row taller than the window: look where the control is.
      el.scrollIntoView({ block: "center", inline: "center" });
      const c = td.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      out.push({
        col,
        name: el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? el.tagName,
        inside: r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && r.top >= c.top - 0.5 && r.bottom <= c.bottom + 0.5,
        hit: !!at && (at === el || el.contains(at)),
        width: Math.round(r.width),
      });
    }
  }
  return out;
}
/** The first row's proposal chip: its width, whether its value is cut with the ellipsis. */
const chip = () => {
  const el = document.querySelector<HTMLElement>('tbody tr [data-testid="cell-proposed-notes"]');
  const text = el?.querySelector<HTMLElement>(".pv-chip-text");
  return { width: Math.round(el?.getBoundingClientRect().width ?? 0), ellipsis: !!text && text.scrollWidth > text.clientWidth + 1 };
};
const padding = (col: string) => {
  const td = document.querySelector<HTMLElement>(`tbody tr td[data-col="${col}"]`)!;
  const cs = getComputedStyle(td);
  return Math.round(parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight));
};
const column = (col: string) => Math.round(document.querySelector<HTMLElement>(`th[data-col="${col}"]`)!.getBoundingClientRect().width);
const lines = (col: string) => {
  const span = document.querySelector<HTMLElement>(`tbody tr td[data-col="${col}"] .base-cell-text`);
  if (!span) return 0;
  return Math.round(span.getBoundingClientRect().height / (parseFloat(getComputedStyle(span).lineHeight) || 20));
};

export const realCellsWidthProbe = { mount, controls, column, lines, opened, chip, padding };
export type RealCellsWidthProbeWindow = Window & { realCellsWidthProbe: typeof realCellsWidthProbe };
(window as RealCellsWidthProbeWindow).realCellsWidthProbe = realCellsWidthProbe;
