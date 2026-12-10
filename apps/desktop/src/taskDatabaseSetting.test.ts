// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import i18n from "i18next";
import { refuseTaskDatabaseSetting, toast, toastStore } from "@plainva/ui";

/**
 * The desktop's task database field takes only a .base (review home-bookmark-chips-nachzug-1, N8): before, a path such
 * as Tasks.yml was held, and every priority and due-time write to it was then refused. It is refused where it is typed,
 * with the sentence the writers give (writeFailed.databaseNotADatabase, approved 2026-12-08), in the app's language.
 */
describe("the task database setting", () => {
  afterEach(() => toast.clearAll());
  const shown = () => toastStore.get().map((t) => [t.kind, t.message]);

  it("takes a .base in any case, and empty for unset", () => {
    for (const value of ["Tasks.base", "Work/Tasks.BASE", ""]) expect(refuseTaskDatabaseSetting(value), value).toBe(false);
    expect(shown()).toEqual([]);
  });

  it("refuses a file that is no database with the approved sentence", () => {
    expect(refuseTaskDatabaseSetting("Tasks.yml")).toBe(true);
    expect(shown()).toEqual([["error", i18n.t("writeFailed.databaseNotADatabase")]]);
  });

  it("refuses a path outside the vault as before", () => {
    expect(refuseTaskDatabaseSetting("../Tasks.base")).toBe(true);
    expect(shown()).toEqual([["error", i18n.t("settings.vaultPathRefused", { path: "../Tasks.base" })]]);
  });
});
