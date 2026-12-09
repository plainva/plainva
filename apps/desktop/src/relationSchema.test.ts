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

  // What both shells say (sayRelationWrite; texts approved 2026-12-08, "Wie empfohlen"): a failed reverse column by its
  // own sentence — the column is saved, the other database is named, the reason given in the app's language — never
  // "the database could not be saved", which the own one was.
  describe("the notice", () => {
    afterEach(() => toast.clearAll());
    const shown = () => toastStore.get().map((t) => [t.kind, t.message]);

    it("names the other database and says, in the app's language, that it is no database", async () => {
      const result = await applyRelationWrite(adapterWith({ "Projekte/Data.csv": "a,b" }), { basePath: "Tasks.base", property: "p", relationBase: "Projekte/Data.csv", reverseIntent: { action: "create", name: "tasks" } }, async () => {});
      sayRelationWrite(result);
      const refusal = i18n.t("writeFailed.databaseNotADatabase");
      expect(shown()).toEqual([["error", i18n.t("writeFailed.relationReverse", { base: "Data.csv", reason: refusal })]]);
      expect(shown()[0]![1]).toContain("Data.csv");
      expect(shown()[0]![1]).toContain(refusal);
      // Not the error's own (English) message, not the save of the own database.
      expect(shown()[0]![1]).not.toContain((result as { error: Error }).error.message);
      expect(shown()[0]![1]).not.toContain(i18n.t("writeFailed.databaseSave", { reason: "" }).trim());
    });

    it("says an ordinary failed write at the target the same way, naming the database without its .base", () => {
      sayRelationWrite({ status: "failed", error: new BaseConfigChangeRefusedError("fileChanging", ""), base: "Ordner/Projekte.base" });
      expect(shown()).toEqual([["error", i18n.t("writeFailed.relationReverse", { base: "Projekte", reason: i18n.t("writeFailed.databaseFileChanging", { name: "" }) })]]);
    });

    it("says nothing for a reverse column written or already as wanted", () => {
      sayRelationWrite({ status: "written" });
      sayRelationWrite({ status: "unchanged" });
      expect(shown()).toEqual([]);
    });
  });

  it("tells the refusal of a file that is no database in the app's language (writeFailed.databaseNotADatabase)", async () => {
    const error = new BaseConfigChangeRefusedError("notADatabase", "");
    const before = i18n.language;
    try {
      await i18n.changeLanguage("de");
      expect(errorText(error)).toBe("Diese Datei ist keine Datenbank (.base). Plainva schreibt keine Datenbank-Einstellungen hinein; die Datei bleibt unverändert.");
      await i18n.changeLanguage("en");
      expect(errorText(error)).toBe("This file is not a database (.base). Plainva writes no database settings into it; the file stays unchanged.");
      expect(errorText(error)).not.toBe(error.message);
    } finally {
      await i18n.changeLanguage(before);
    }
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
