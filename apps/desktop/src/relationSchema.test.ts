// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "i18next";
import { applyRelationWrite, BaseConfigChangeRefusedError, errorText, reverseColumnState, reverseIntentFor, sayRelationWrite, serializeBaseConfig, toast, toastStore } from "@plainva/ui";

function adapterWith(files: Record<string, string>) {
  return {
    readTextFile: vi.fn(async (p: string) => files[p] ?? ""),
    writeTextFile: vi.fn(async (p: string, text: string) => {
      files[p] = text;
    }),
  };
}

const targetBase = () =>
  serializeBaseConfig({
    filters: { and: ['file.folder == "Projects"'] },
    views: [{ type: "table", name: "All", order: ["file.name"] }],
  } as any);

describe("relation writes", () => {
  it("writes the target base when the reverse column lives elsewhere", async () => {
    const files = { "Projects.base": targetBase() };
    const adapter = adapterWith(files);
    const saveOwn = vi.fn(async () => {});
    const result = await applyRelationWrite(
      adapter,
      { basePath: "Tasks.base", property: "project", relationBase: "Projects.base", reverseIntent: { action: "create", name: "tasks" } },
      saveOwn,
    );
    expect(result).toEqual({ status: "written" });
    // The owning base is saved on its own; the target gets the computed column.
    expect(saveOwn).toHaveBeenCalledWith(null);
    expect(files["Projects.base"]).toContain("tasks");
    expect(files["Projects.base"]).toContain("Tasks.base");
  });

  it("folds a self-relation into the ONE save", async () => {
    // Writing the same file twice would either lose the schema change or race
    // with it — the reverse column has to travel with the owning save.
    const adapter = adapterWith({});
    let folded: ((cfg: any) => any) | null = null;
    const result = await applyRelationWrite(
      adapter,
      { basePath: "Tasks.base", property: "parent", relationBase: "Tasks.base", reverseIntent: { action: "create", name: "subitems" } },
      async (f) => {
        folded = f;
      },
    );
    expect(result).toEqual({ status: "written" });
    expect(folded).toBeTypeOf("function");
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    const cfg = folded!({ views: [{ type: "table", name: "All" }] });
    expect(cfg.columns.subitems.reverseOf).toEqual({ base: "Tasks.base", property: "parent" });
  });

  it("saves the owning base even when the target cannot be written", async () => {
    const adapter = {
      readTextFile: vi.fn(async () => {
        throw new Error("gone");
      }),
      writeTextFile: vi.fn(async () => {}),
    };
    const saveOwn = vi.fn(async () => {});
    const result = await applyRelationWrite(
      adapter,
      { basePath: "Tasks.base", property: "project", relationBase: "Missing.base", reverseIntent: { action: "create", name: "tasks" } },
      saveOwn,
    );
    // A relation without its reverse column, not a half-written pair — and the failure comes back to be said.
    expect(result).toMatchObject({ status: "failed" });
    expect(String((result as { error: Error }).error.message)).toBe("gone");
    expect(saveOwn).toHaveBeenCalledOnce();
  });

  it("refuses a target that is no database: the owning base is saved, the file stays byte for byte, the refusal comes back (home-bookmark-chips-nachzug)", async () => {
    const csv = "a,b\r\n1,2\r\n";
    const files: Record<string, string> = { "Data.csv": csv };
    const adapter = adapterWith(files);
    const saveOwn = vi.fn(async () => {});
    const result = await applyRelationWrite(
      adapter,
      { basePath: "Tasks.base", property: "project", relationBase: "Data.csv", reverseIntent: { action: "create", name: "tasks" } },
      saveOwn,
    );
    expect(result).toMatchObject({ status: "failed", error: { name: "BaseConfigChangeRefusedError", reason: "notADatabase" } });
    // The forward column is in the owning base already: the relation exists, its reverse column does not.
    expect(saveOwn).toHaveBeenCalledWith(null);
    expect(adapter.readTextFile).not.toHaveBeenCalled();
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    expect(files["Data.csv"]).toBe(csv);
  });

  // Neither the add nor the remove of a reverse column comes back empty, so the old `false` came only from a failed
  // write — and the phone said "already exists" for it. A failure now comes back as one (above).

  it("does nothing beyond the own save without an intent", async () => {
    const adapter = adapterWith({});
    const saveOwn = vi.fn(async () => {});
    await applyRelationWrite(adapter, { basePath: "T.base", property: "p", relationBase: "P.base" }, saveOwn);
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    expect(saveOwn).toHaveBeenCalledWith(null);
  });

  // What both shells say (sayRelationWrite, home-bookmark-chips-nachzug): a failed reverse column as any database that
  // could not be saved, never as "already exists"; "already exists" only for a target already as wanted.
  describe("the notice", () => {
    afterEach(() => toast.clearAll());
    const shown = () => toastStore.get().map((t) => [t.kind, t.message]);

    it("says a target that is no database as a database that could not be saved", async () => {
      const result = await applyRelationWrite(adapterWith({ "Data.csv": "a,b" }), { basePath: "Tasks.base", property: "p", relationBase: "Data.csv", reverseIntent: { action: "create", name: "tasks" } }, async () => {});
      sayRelationWrite(result);
      expect(shown()).toHaveLength(1);
      expect(shown()[0]![0]).toBe("error");
      expect(shown()[0]![1]).toBe(i18n.t("writeFailed.databaseSave", { reason: errorText((result as { error: unknown }).error) }));
      expect(shown()[0]![1]).not.toBe(i18n.t("properties.relationReverseExists"));
    });

    it("says an ordinary failed write at the target the same way, not as 'already exists'", () => {
      sayRelationWrite({ status: "failed", error: new BaseConfigChangeRefusedError("fileChanging", "") });
      expect(shown()).toEqual([["error", i18n.t("writeFailed.databaseSave", { reason: i18n.t("writeFailed.databaseFileChanging", { name: "" }) })]]);
    });

    it("says 'already exists' only for a target already as wanted, and nothing when written", () => {
      sayRelationWrite({ status: "written" });
      expect(shown()).toEqual([]);
      sayRelationWrite({ status: "unchanged" });
      expect(shown()).toEqual([["warning", i18n.t("properties.relationReverseExists")]]);
    });
  });

  it("derives the intent from what the target already has", () => {
    expect(reverseIntentFor(true, null, " tasks ")).toEqual({ action: "create", name: "tasks" });
    expect(reverseIntentFor(false, "tasks", "x")).toEqual({ action: "remove", name: "tasks" });
    // Already there / already absent: nothing to write.
    expect(reverseIntentFor(true, "tasks", "tasks")).toBeUndefined();
    expect(reverseIntentFor(false, null, "")).toBeUndefined();
  });

  it("finds an existing reverse column in the target", () => {
    const cfg = { columns: { tasks: { reverseOf: { base: "Tasks.base", property: "project" } } } };
    expect(reverseColumnState(cfg, "Tasks.base", "project").existing).toBe("tasks");
    expect(reverseColumnState(cfg, "Tasks.base", "other").existing).toBeNull();
  });
});
