import { describe, expect, it } from "vitest";
import { bulkSetProperty, isComputedCellColumn, writeNoteProperty, type PropertyWriteAdapter } from "@plainva/ui";

/**
 * A computed database column is never edited and never written (review
 * 2026-12-29, F6).
 *
 * Executed on `main` before the fix: a tap on a formula or a rollup cell opened
 * the phone's cell sheet, and its OK wrote `formula.dbl: "99"` and `offen: 99`
 * into the note — a key the database computes, now shadowed by a stale value
 * in the frontmatter. Both shells ask `isComputedCellColumn` before they open
 * an editor or offer a column to a selection; `writeNoteProperty` refuses a
 * file fact or a formula underneath every caller.
 */

const ROLLUP = { rollup: { through: "kunde", of: "prio", fn: "count" } };
const REVERSE = { reverseOf: { property: "kunde" } };

describe("isComputedCellColumn", () => {
  it.each([
    ["formula.dbl", undefined],
    ["file.mtime", undefined],
    ["file.size", undefined],
    ["file.name", undefined],
    ["file.path", undefined],
    ["okf_version", undefined],
    ["note.okf_version", undefined],
    ["offen", ROLLUP],
    ["note.offen", ROLLUP],
  ])("%s is computed", (column, schema) => {
    expect(isComputedCellColumn(column, schema)).toBe(true);
  });

  it.each([
    ["prio", undefined],
    ["note.prio", undefined],
    ["status", {}],
    // A reverse relation's editor writes the owning property of the OTHER
    // notes: it stays editable.
    ["projekte", REVERSE],
    ["note.projekte", REVERSE],
    // A property whose name only starts like a computed one.
    ["formulas", undefined],
    ["filename", undefined],
  ])("%s is written", (column, schema) => {
    expect(isComputedCellColumn(column, schema ?? null)).toBe(false);
  });
});

function vault(files: Record<string, string>) {
  const store = new Map(Object.entries(files));
  const writes: string[] = [];
  const adapter: PropertyWriteAdapter = {
    async readTextFile(path) {
      const text = store.get(path);
      if (text === undefined) throw new Error(`no such file: ${path}`);
      return text;
    },
    async writeTextFile(path, content) {
      writes.push(path);
      store.set(path, content);
    },
  };
  return { store, writes, adapter };
}

const NOTE = "---\nprio: 2\nkunde: \"[[ACME]]\"\n---\nText\n";

describe("writeNoteProperty refuses a computed key", () => {
  it.each(["formula.dbl", "note.formula.dbl", "file.mtime", "file.name"])("%s: nothing is written", async (column) => {
    const { adapter, store, writes } = vault({ "n.md": NOTE });
    await expect(writeNoteProperty(adapter, "n.md", column, "99")).rejects.toThrow(/computed by the database/);
    expect(writes).toEqual([]);
    expect(store.get("n.md")).toBe(NOTE);
  });

  it("still writes a plain property", async () => {
    const { adapter, store } = vault({ "n.md": NOTE });
    await writeNoteProperty(adapter, "n.md", "prio", 3);
    expect(store.get("n.md")).toBe(NOTE.replace("prio: 2", "prio: 3"));
  });

  it("a selection that reaches a formula column writes no note", async () => {
    const { adapter, store, writes } = vault({ "a.md": NOTE, "b.md": NOTE });
    const result = await bulkSetProperty(adapter, ["a.md", "b.md"], "formula.dbl", "99");
    expect(result.written).toEqual([]);
    expect(result.failed.map((f) => f.path).sort()).toEqual(["a.md", "b.md"]);
    expect(writes).toEqual([]);
    expect(store.get("a.md")).toBe(NOTE);
    expect(store.get("b.md")).toBe(NOTE);
  });
});
