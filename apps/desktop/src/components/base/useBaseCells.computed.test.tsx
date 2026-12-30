// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { toast, toastStore } from "@plainva/ui";

/**
 * The one write of the desktop's database views, `commitCellValue`, never
 * writes a computed column (review 2026-12-29, F6 follow-up).
 *
 * The cell editor asks first (`handleCellSave`), but a board card regrouped
 * by a relation calls `commitCellValue` directly, and so would the next way
 * to write a cell. A rollup's key in the note's frontmatter would shadow the
 * value the database computes. The hook and the shared writer run for real
 * over a map of files.
 */

const files = new Map<string, string>();
const writes: string[] = [];
const vaultAdapter = {
  async readTextFile(path: string): Promise<string> {
    const text = files.get(path);
    if (text === undefined) throw new Error(`no such file: ${path}`);
    return text;
  },
  async writeTextFile(path: string, content: string): Promise<void> {
    writes.push(path);
    files.set(path, content);
  },
};

vi.mock("../../contexts/VaultContext", () => ({
  useVault: () => ({ vaultAdapter, queryService: null, vaultPath: "/vault", indexer: null, fileTreeVersion: 0, triggerFileTreeUpdate: () => {} }),
}));
vi.mock("../../services/newNote", () => ({
  buildNewNoteContent: () => "",
  getConfiguredNoteType: async () => "Note",
}));

import { useBaseCells, type BaseCells } from "./useBaseCells";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CONFIG = {
  columns: {
    status: { input: "text" },
    offen: { rollup: { through: "projekte", of: "status", fn: "count" } },
    start: { rollup: { through: "projekte", of: "date", fn: "earliest" } },
  },
};
const PATH = "Kunden/ACME.md";
const NOTE = "---\nbranche: tech\n---\n# ACME\n";
const ROW = { "file.path": PATH, "file.name": "ACME", status: "open", offen: 1, start: "2026-11-09", "formula.doppelt": 4 };

let container: HTMLDivElement;
let root: Root;
const view = {} as { cells: BaseCells; rows: any[] };

function Table() {
  const [dbData, setDbData] = useState<any[]>([ROW]);
  const cells = useBaseCells({ dbConfig: CONFIG, dbData, setDbData });
  useEffect(() => {
    view.cells = cells;
    view.rows = dbData;
  });
  return <div />;
}

const flush = async () => {
  for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); });
};

beforeEach(async () => {
  await i18n.changeLanguage("en");
  files.clear();
  writes.length = 0;
  toast.clearAll();
  files.set(PATH, NOTE);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(<Table />); });
  await flush();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

describe("commitCellValue: a computed column", () => {
  it.each([
    ["a rollup", "offen", 0],
    ["a rollup's date (a timeline or calendar drag)", "start", "2026-11-07"],
    ["a formula", "formula.doppelt", 9],
    ["a file fact", "file.mtime", 1],
  ])("%s: not written, the row keeps its value, nothing is said", async (_label, column, value) => {
    let written: boolean | undefined;
    await act(async () => { written = await view.cells.commitCellValue(PATH, column, value); });
    await flush();
    expect(written).toBe(false);
    expect(writes).toEqual([]);
    expect(files.get(PATH)).toBe(NOTE);
    expect(view.rows[0]).toEqual(ROW);
    expect(toastStore.get()).toEqual([]);
  });

  it("a plain property is still written", async () => {
    let written: boolean | undefined;
    await act(async () => { written = await view.cells.commitCellValue(PATH, "status", "done"); });
    await flush();
    expect(written).toBe(true);
    expect(files.get(PATH)).toBe("---\nbranche: tech\nstatus: done\n---\n# ACME\n");
  });
});

describe("handleCellSave: what a timeline or calendar drag calls", () => {
  it("a rollup's date is not written, and the drag's end write never follows", async () => {
    // BaseTimelineView: `if (!(await handleCellSave(path, dateProp, start))) return;`
    let written: boolean | undefined;
    await act(async () => { written = await view.cells.handleCellSave(PATH, "start", "2026-11-07"); });
    await flush();
    expect(written).toBe(false);
    expect(writes).toEqual([]);
    expect(files.get(PATH)).toBe(NOTE);
    expect(view.rows[0]).toEqual(ROW);
  });
});
