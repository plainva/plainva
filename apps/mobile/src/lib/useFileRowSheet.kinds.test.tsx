// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";

/**
 * What a row is, and what its swipe offers (review home-bookmark-chips-1): only a .base is a database; a picture, a
 * PDF or a CSV is a file. A database's and a file's swipe is the one action it was on main — their sheet's "Remove
 * bookmark" is no swipe (F3) — and a file's sheet carries no database verbs.
 */
// One `t` for every render, as react-i18next gives: the hook reads the bookmarks again when it changes.
vi.mock("react-i18next", () => {
  const t = (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k;
  const value = { t, i18n: { language: "en" } };
  return { initReactI18next: { type: "3rdParty", init() {} }, useTranslation: () => value };
});
vi.mock("../services/vaultService", () => ({
  vaultOps: { getBookmarks: async () => [{ type: "file", path: "Real.base" }, { type: "file", path: "Data.csv" }, { type: "file", path: "Alpha.md" }] },
  reportMoveFailure: () => undefined,
}));
vi.mock("../services/noteLinkRoute", () => ({ copyPhoneNoteLink: async () => undefined }));
vi.mock("../services/indexOverviews", () => ({ generateOverviewForFolder: async () => undefined, overviewState: async () => null }));
vi.mock("../services/mobileDialogs", () => ({ mConfirm: async () => false, mPrompt: async () => ({ cancelled: true }) }));
vi.mock("../services/haptics", () => ({ haptics: { medium: () => undefined, light: () => undefined } }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { fileRowKind, useFileRowSheet } = await import("./useFileRowSheet");

describe("a row's kind", () => {
  it("is a database only for a .base", () => {
    expect(fileRowKind("Notes/A.md")).toBe("note");
    expect(fileRowKind("Real.base")).toBe("base");
    expect(fileRowKind("Real.BASE")).toBe("base");
    for (const path of ["Data.csv", "Zoom.svg", "Doc.pdf", "Table.base.bak"]) expect(fileRowKind(path), path).toBe("file");
    expect(fileRowKind("Projects", true)).toBe("folder");
  });

  it("swipes a bookmarked database and file with the one action of main; a note keeps its two", async () => {
    let api!: ReturnType<typeof useFileRowSheet>;
    // One vault object for every render: the hook reads the bookmarks again when it changes.
    const vault = { vaultId: "v" } as never;
    const Probe = () => {
      api = useFileRowSheet({ vault, bump: 0, onOpenNote: () => undefined, onOpenFolder: () => undefined });
      return null;
    };
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const labels = (path: string, kind: "base" | "file" | "note") => api.swipeFor({ path, title: path }, kind).map((a) => a.label);
    expect(labels("Real.base", "base")).toHaveLength(1);
    expect(labels("Data.csv", "file")).toHaveLength(1);
    expect(labels("Alpha.md", "note")).toHaveLength(2);
    // The sheet still offers "Remove bookmark" for a bookmarked database and file.
    expect(api.rowActionsFor({ path: "Real.base", title: "Real" }, "base").map((a) => a.id)).toContain("bookmark");
    expect(api.rowActionsFor({ path: "Data.csv", title: "Data" }, "file").map((a) => a.id)).toContain("bookmark");
    await act(async () => root.unmount());
  });
});
