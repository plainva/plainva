// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePathChangeFollow } from "./usePathChangeFollow";
import { closeByPrefixInPane, renamePrefixInPane, usePaneLayout, type Pane } from "./usePaneLayout";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { dirtyStore } from "../services/dirtyStore";
import { PATH_CHANGE_EDITORS_EVENT, holdWhileCarrying, isCarrying, pathAfter, tellPathChange, type PathChangeDetail } from "../services/fileMoved";

/**
 * Every window's tab strips follow a move, rename or removal that landed
 * anywhere in the vault (issue #209) — before, only the surface that asked for
 * it retargeted its tabs, and an auxiliary window's tab stayed on the old path.
 * A tab whose editor holds unsaved text is that editor's to retarget, once the
 * text has landed at the new place.
 */
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => { for (const root of roots.splice(0)) act(() => root.unmount()); });

function renderHook<T>(hook: () => T): { result: { current: T } } {
  const result = { current: undefined as T };
  function Probe() { result.current = hook(); return null; }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  act(() => root.render(<Probe />));
  return { result };
}

async function waitFor(check: () => void): Promise<void> {
  for (let tries = 0; ; tries++) {
    try { check(); return; } catch (error) { if (tries > 100) throw error; }
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
}

const pane = (paths: string[]): Pane => ({ tabs: paths.map((p) => ({ history: [p], historyIndex: 0 })), activeIndex: 0 });
const paths = (p: Pane) => p.tabs.map((t) => t.history[t.historyIndex]);

describe("a window's tab strips hear every change in their vault", () => {
  it("retargets on a move, closes on a removal, and leaves another vault's change alone", () => {
    expect.hasAssertions();
    const rename = vi.fn(), close = vi.fn();
    renderHook(() => usePathChangeFollow("/vault", rename, close));
    tellPathChange("/vault", { kind: "moved", from: "Notes", to: "Archive" });
    tellPathChange("/vault", { kind: "removed", path: "Old.md" });
    tellPathChange("/other", { kind: "moved", from: "A.md", to: "B.md" });
    expect(rename).toHaveBeenCalledTimes(1);
    expect(rename.mock.calls[0].slice(0, 2)).toEqual(["Notes", "Archive"]);
    expect(close).toHaveBeenCalledTimes(1);
    expect(close.mock.calls[0][0]).toBe("Old.md");
  });

  it("leaves a path an editor claimed to that editor, for a move and for a removal", () => {
    expect.hasAssertions();
    const rename = vi.fn(), close = vi.fn();
    renderHook(() => usePathChangeFollow("/vault", rename, close));
    const claim = (event: Event) => {
      const detail = (event as CustomEvent<PathChangeDetail>).detail;
      detail.claimed.add("Notes/Dirty.md");
    };
    window.addEventListener(PATH_CHANGE_EDITORS_EVENT, claim);
    try {
      tellPathChange("/vault", { kind: "moved", from: "Notes", to: "Archive" });
      tellPathChange("/vault", { kind: "removed", path: "Notes" });
    } finally { window.removeEventListener(PATH_CHANGE_EDITORS_EVENT, claim); }
    const skip = rename.mock.calls[0][2] as (p: string) => boolean;
    const keep = close.mock.calls[0][1] as (p: string) => boolean;
    expect(skip("Notes/Dirty.md")).toBe(true);
    expect(skip("Notes/Clean.md")).toBe(false);
    expect(keep("Notes/Dirty.md")).toBe(true);
    expect(keep("Notes/Clean.md")).toBe(false);
    // What that means for the panes themselves.
    expect(paths(renamePrefixInPane(pane(["Notes/Dirty.md", "Notes/Clean.md"]), "Notes", "Archive", skip))).toEqual(["Notes/Dirty.md", "Archive/Clean.md"]);
    expect(paths(closeByPrefixInPane(pane(["Notes/Dirty.md", "Notes/Clean.md", "Other.md"]), "Notes", keep))).toEqual(["Notes/Dirty.md", "Other.md"]);
  });
});

describe("an editor carrying its text holds its tab", () => {
  it("is not retargeted under the editor, even by the rename that asked for the move, until it lets go", async () => {
    expect.hasAssertions();
    const { result } = renderHook(() => usePaneLayout({ vaultPath: "/vault-hold", validatePath: async () => true, layoutScope: "path-change-hold" }));
    await waitFor(() => expect(result.current.layoutReady).toBe(true));
    act(() => { result.current.openTab(0, "Notes/A.md", true); });
    act(() => { result.current.openTab(0, "Notes/B.md", true); });
    const shown = () => result.current.layout.panes.flatMap(paths);
    await waitFor(() => expect(shown()).toEqual(["Notes/A.md", "Notes/B.md"]));
    const release = holdWhileCarrying("Notes/A.md");
    act(() => { result.current.renameTabPrefix("Notes", "Archive"); });
    expect(shown()).toEqual(["Notes/A.md", "Archive/B.md"]);
    // The text landed: the editor retargets its own tab.
    release();
    act(() => { result.current.renameTabPrefix("Notes/A.md", "Archive/A.md"); });
    expect(shown()).toEqual(["Archive/A.md", "Archive/B.md"]);
  });

  it("is held until it lets go", () => {
    expect.hasAssertions();
    const release = holdWhileCarrying("Notes/A.md");
    expect(isCarrying("Notes/A.md")).toBe(true);
    release();
    expect(isCarrying("Notes/A.md")).toBe(false);
  });

  it("knows where a path goes, a folder's notes included, and what a removal takes", () => {
    expect.hasAssertions();
    expect(pathAfter("Notes/A.md", { kind: "moved", from: "Notes/A.md", to: "Notes/B.md" })).toBe("Notes/B.md");
    expect(pathAfter("Notes/A.md", { kind: "moved", from: "Notes", to: "Archive" })).toBe("Archive/A.md");
    expect(pathAfter("Notes-old/A.md", { kind: "moved", from: "Notes", to: "Archive" })).toBeUndefined();
    // Deep under the folder follows; a sibling that only shares the name's start does not.
    expect(pathAfter("Projekt/a/b/c/Tief.md", { kind: "moved", from: "Projekt", to: "Archiv/Projekt" })).toBe("Archiv/Projekt/a/b/c/Tief.md");
    expect(pathAfter("Projekt 2/Plan.md", { kind: "moved", from: "Projekt", to: "Archiv/Projekt" })).toBeUndefined();
    expect(paths(renamePrefixInPane(pane(["Projekt/a/b/Tief.md", "Projekt 2/Plan.md", "Projekt"]), "Projekt", "Archiv/Projekt")))
      .toEqual(["Archiv/Projekt/a/b/Tief.md", "Projekt 2/Plan.md", "Archiv/Projekt"]);
    expect(pathAfter("Notes/A.md", { kind: "removed", path: "Notes" })).toBeNull();
    expect(pathAfter("Other.md", { kind: "removed", path: "Notes" })).toBeUndefined();
  });
});

describe("a deletion never closes a tab that holds unsaved text (issue #209, first review F3)", () => {
  afterEach(() => dirtyStore.clearAll());

  it("keeps a tab with unsaved text and closes the clean ones, for a note and for a folder", async () => {
    expect.hasAssertions();
    const { result } = renderHook(() => usePaneLayout({ vaultPath: "/vault-del", validatePath: async () => true, layoutScope: "path-change-delete" }));
    await waitFor(() => expect(result.current.layoutReady).toBe(true));
    for (const path of ["Notes/A.md", "Notes/B.md", "Notes/Sub/C.md", "Other.md", "Clean.md"]) act(() => { result.current.openTab(0, path, true); });
    const shown = () => result.current.layout.panes.flatMap(paths);
    await waitFor(() => expect(shown()).toHaveLength(5));
    dirtyStore.set("Notes/Sub/C.md", true, "editor-1");
    dirtyStore.set("Other.md", true, "editor-2");
    act(() => { result.current.closeDeletedTabs("Notes"); });
    act(() => { result.current.closeDeletedTabs("Other.md"); });
    act(() => { result.current.closeDeletedTabs("Clean.md"); });
    expect(shown()).toEqual(["Notes/Sub/C.md", "Other.md"]);
  });

  it("keeps it when the chain tells the removal, whoever asked (a folder, the assistant, the sync)", async () => {
    expect.hasAssertions();
    const { result } = renderHook(() => {
      const layout = usePaneLayout({ vaultPath: "/vault-del2", validatePath: async () => true, layoutScope: "path-change-delete-2" });
      usePathChangeFollow("/vault-del2", layout.renameTabPrefix, layout.closeDeletedTabs);
      return layout;
    });
    await waitFor(() => expect(result.current.layoutReady).toBe(true));
    for (const path of ["Box/Kept.md", "Box/Gone.md"]) act(() => { result.current.openTab(0, path, true); });
    const shown = () => result.current.layout.panes.flatMap(paths);
    await waitFor(() => expect(shown()).toHaveLength(2));
    // No editor claims it here: the unsaved mark alone keeps the tab.
    dirtyStore.set("Box/Kept.md", true, "editor-3");
    act(() => { tellPathChange("/vault-del2", { kind: "removed", path: "Box" }); });
    expect(shown()).toEqual(["Box/Kept.md"]);
  });

  it("is the door every deletion of both window kinds goes through", () => {
    expect.hasAssertions();
    const shell = readFileSync(join(__dirname, "../AppShell.tsx"), "utf8");
    const aux = readFileSync(join(__dirname, "../AuxApp.tsx"), "utf8");
    // The tree, the cascade dialog and the chain's word, in the main window and the auxiliary one.
    expect(shell).toContain("onCloseTabsByPrefix={closeDeletedTabs}");
    expect(shell).toMatch(/const handleCascadeDeleted = useStableHandler\(\(paths: string\[\]\) => \{\s*for \(const p of paths\) closeDeletedTabs\(p\);/);
    expect(shell).toContain("usePathChangeFollow(vaultPath, renameTabPrefix, closeDeletedTabs);");
    expect(aux).toContain("<CascadeDeleteHost onDeleted={(paths) => { for (const p of paths) closeDeletedTabs(p); }} />");
    expect(aux).toContain("usePathChangeFollow(vaultPath, renameTabPrefix, closeDeletedTabs);");
    // The cascade dialog of the main window reports through handleCascadeDeleted.
    expect(shell).toMatch(/<CascadeDeleteHost onDeleted=\{handleCascadeDeleted\}/);
  });
});
