// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { usePathChangeFollow } from "./usePathChangeFollow";
import { closeByPrefixInPane, renamePrefixInPane, usePaneLayout, type Pane } from "./usePaneLayout";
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
