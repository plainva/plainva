import { describe, expect, it, vi } from "vitest";
import { assertBaseConfigPath, BaseConfigChangeRefusedError, isBaseConfigPath, loadBaseConfigText, writeBaseConfigChange } from "@plainva/ui";

/**
 * A database config is never written into a file that is not a database (review home-bookmark-chips-1, 2026-12-07):
 * a list on the phone opened a CSV as a database, and "Add view" wrote YAML over it. The shared writer both shells use
 * refuses every path that is not a `.base`, before it reads or writes anything; the file stays byte for byte.
 */
const CSV = "a,b\n1,2\n";

function filesWith(path: string, text: string) {
  const store = new Map([[path, text]]);
  return {
    store,
    files: {
      exists: vi.fn(async (p: string) => store.has(p)),
      readTextFile: vi.fn(async (p: string) => store.get(p)!),
      writeTextFile: vi.fn(async (p: string, t: string) => { store.set(p, t); }),
    },
  };
}

describe("the database config writer", () => {
  it.each(["Data.csv", "Zoom.svg", "Doc.pdf", "Notes/Plan.md", "Table.base.bak", "base"])("refuses %s, writing and reading nothing", async (path) => {
    const { store, files } = filesWith(path, CSV);
    const shown = loadBaseConfigText("");
    const next = loadBaseConfigText("views:\n  - type: table\n    name: Second\n");
    const refused = await writeBaseConfigChange(files as never, path, shown, next).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(BaseConfigChangeRefusedError);
    expect((refused as BaseConfigChangeRefusedError).reason).toBe("notADatabase");
    expect(store.get(path)).toBe(CSV);
    expect(files.writeTextFile).not.toHaveBeenCalled();
    expect(files.readTextFile).not.toHaveBeenCalled();
  });

  it("still writes a .base, in any case of the extension", async () => {
    for (const path of ["Tasks.base", "Projects/Board.BASE"]) {
      const { store, files } = filesWith(path, "views:\n  - type: table\n    name: Table\n");
      const shown = loadBaseConfigText(store.get(path)!);
      const next = loadBaseConfigText("views:\n  - type: table\n    name: Table\n  - type: table\n    name: Second\n");
      await writeBaseConfigChange(files as never, path, shown, next);
      expect(store.get(path)).toContain("name: Second");
    }
  });

  it("names the rule once, for every writer", () => {
    expect(isBaseConfigPath("a.base")).toBe(true);
    expect(isBaseConfigPath("a.csv")).toBe(false);
    expect(() => assertBaseConfigPath("a.csv")).toThrow(/not a database/);
    expect(() => assertBaseConfigPath("a.base")).not.toThrow();
  });
});
