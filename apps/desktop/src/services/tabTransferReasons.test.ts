// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * "Return to main window" (issue #209): a rename on the way is no reason to
 * fail, and every other failure says why — to the source window's dialog and
 * to the diagnosis. Until then each of these reasons became one swallowed
 * `catch { status = "failed" }` and the same "did not complete".
 */
const relocated = vi.hoisted(() => [] as Array<{ vaultPath: string; moves: Array<{ from: string; to: string }> }>);
vi.mock("./draftJournal", () => ({
  recordDraft: vi.fn(async () => {}),
  relocateDrafts: vi.fn(async (vaultPath: string, moves: Array<{ from: string; to: string }>) => void relocated.push({ vaultPath, moves })),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setFocus: async () => {} }) }));
const said = vi.hoisted(() => [] as string[]);
vi.mock("@plainva/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@plainva/ui")>()),
  logDiagnostic: (source: string, message: string) => void said.push(`${source}: ${message}`),
}));

import { TabTransferError, TabTransferManager, mainTabTransferPorts, registerTabDocument, transferFailureOf, type TabTransfer } from "./tabTransfer";
import { mainTabTarget, transferReasonText } from "../hooks/useTabTransfer";
import { currentPathOf, tellPathChange } from "./fileMoved";

const snapshot = (path = "Notes/Offer.md"): TabTransfer => ({
  id: `t-${Math.random().toString(36).slice(2)}`, source: "aux-one", vaultPath: "/vault", path,
  tab: { history: ["Notes/Before.md", path], historyIndex: 1, pinned: false },
  document: { text: "typed", base: "base", shape: null, viewMode: "source", selection: null, scrollTop: 0 },
});

afterEach(() => {
  relocated.length = 0;
  said.length = 0;
  vi.useRealTimers();
});

describe("the hand-over's ledger keeps the reason it failed", () => {
  it.each([
    ["gone", new TabTransferError("gone", "The transferred file moved or disappeared", "Notes/Offer.md")],
    ["editor-not-ready", new TabTransferError("editor-not-ready", "The target editor did not become ready")],
    ["other-changes", new TabTransferError("other-changes", "The target editor has other pending changes")],
    ["view-not-ready", new TabTransferError("view-not-ready", "The target view did not become ready")],
    ["main-unavailable", new TabTransferError("main-unavailable", "The main window is unavailable")],
    ["main-holds-draft", new TabTransferError("main-holds-draft", "The main window holds unsaved work")],
    ["other", new Error("disk full")],
  ])("says %s to the source window, asked again as often as it asks, and to the diagnosis", async (reason, error) => {
    const failed = vi.fn();
    const manager = new TabTransferManager({ persist: async () => {}, adopt: async () => { throw error; }, failed });
    const sent = snapshot();
    await manager.begin(sent, "aux-one");
    await manager.whenIdle();
    const answer = manager.status(sent.id, "aux-one");
    expect(answer.status).toBe("failed");
    expect(answer.failure?.reason).toBe(reason);
    expect(answer.failure?.error).toBe(error.message);
    if (reason === "gone") expect(answer.failure?.path).toBe("Notes/Offer.md");
    // A lost answer asked again carries the reason as well.
    expect((await manager.begin(sent, "aux-one")).failure?.reason).toBe(reason);
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls[0][1]).toEqual(answer.failure);
  });

  it("names the reason in the diagnosis, without the note's path", () => {
    mainTabTransferPorts.failed!(snapshot(), transferFailureOf(new TabTransferError("gone", "The transferred file moved or disappeared", "Notes/Offer.md")));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(/^window: tab transfer .+ failed: gone \(The transferred file moved or disappeared\)$/);
    expect(said[0]).not.toContain("Offer");
  });

  it("says the main window is unavailable when it has no opener", async () => {
    await expect(mainTabTransferPorts.adopt(snapshot())).rejects.toMatchObject({ reason: "main-unavailable" });
  });
});

describe("the main window takes a tab whose note was renamed on the way", () => {
  const disk = (paths: string[]) => ({ exists: async (p: string) => paths.includes(p) });

  it("finds the note under its new name, takes the tab there, and the journalled text moves with it", async () => {
    tellPathChange("/vault", { kind: "moved", from: "Notes/Offer.md", to: "Notes/Offer 2027.md" });
    const adopted: Array<{ text: string; id: string }> = [];
    const off = registerTabDocument("/vault", "Notes/Offer 2027.md", {
      capture: async () => { throw new Error("not asked"); },
      adopt: async (document, id) => void adopted.push({ text: document.text, id }),
    });
    const tabs: string[][] = [];
    const sent = snapshot("Notes/Offer.md");
    try {
      await mainTabTarget("/vault", disk(["Notes/Offer 2027.md", "Notes/Before.md"]), (tab) => void tabs.push(tab.history), () => true)(sent);
    } finally { off(); }
    expect(tabs).toEqual([["Notes/Before.md", "Notes/Offer 2027.md"]]);
    expect(adopted).toEqual([{ text: "typed", id: sent.id }]);
    expect(sent.path).toBe("Notes/Offer 2027.md");
    expect(relocated).toEqual([{ vaultPath: "/vault", moves: [{ from: "Notes/Offer.md", to: "Notes/Offer 2027.md" }] }]);
  });

  it("follows a folder's move as well", async () => {
    tellPathChange("/vault", { kind: "moved", from: "Drafts", to: "Archive/Drafts" });
    const off = registerTabDocument("/vault", "Archive/Drafts/Plan.md", { capture: async () => { throw new Error("not asked"); }, adopt: async () => {} });
    const tabs: string[] = [];
    try {
      await mainTabTarget("/vault", disk(["Archive/Drafts/Plan.md"]), (tab) => void tabs.push(tab.history[tab.historyIndex]), () => true)(snapshot("Drafts/Plan.md"));
    } finally { off(); }
    expect(tabs).toEqual(["Archive/Drafts/Plan.md"]);
  });

  it("is gone, with its path, when no move this window heard of explains where it went", async () => {
    const adoptTab = vi.fn();
    await expect(mainTabTarget("/vault", disk([]), adoptTab, () => true)(snapshot("Notes/Deleted.md")))
      .rejects.toMatchObject({ reason: "gone", path: "Notes/Deleted.md" });
    expect(adoptTab).not.toHaveBeenCalled();
    expect(relocated).toEqual([]);
  });

  it("is gone where the new name heard of is not there either", async () => {
    tellPathChange("/vault", { kind: "moved", from: "Notes/Gone.md", to: "Notes/Gone too.md" });
    await expect(mainTabTarget("/vault", disk([]), vi.fn(), () => true)(snapshot("Notes/Gone.md"))).rejects.toMatchObject({ reason: "gone" });
  });

  it("says the main window closed while it waited", async () => {
    await expect(mainTabTarget("/vault", disk(["Notes/Offer.md"]), vi.fn(), () => false)(snapshot())).rejects.toMatchObject({ reason: "main-unavailable" });
  });

  it("says when the main window's editor does not report in time", async () => {
    vi.useFakeTimers();
    const taking = mainTabTarget("/vault", disk(["Notes/Never.md"]), vi.fn(), () => true)(snapshot("Notes/Never.md"));
    const outcome = expect(taking).rejects.toMatchObject({ reason: "editor-not-ready" });
    await vi.advanceTimersByTimeAsync(31_000);
    await outcome;
  });
});

describe("what a path heard of is called now", () => {
  it("follows renames in order, and a name used again goes where it went last", () => {
    tellPathChange("/v2", { kind: "moved", from: "A.md", to: "B.md" });
    tellPathChange("/v2", { kind: "moved", from: "B.md", to: "C.md" });
    expect(currentPathOf("/v2", "A.md")).toBe("C.md");
    tellPathChange("/v2", { kind: "moved", from: "A.md", to: "D.md" });
    expect(currentPathOf("/v2", "A.md")).toBe("D.md");
    expect(currentPathOf("/v2", "Untouched.md")).toBe("Untouched.md");
    // Another vault's moves say nothing here.
    expect(currentPathOf("/other", "A.md")).toBe("A.md");
  });
});

describe("the dialog's one sentence for each reason", () => {
  const t = (key: string, options?: Record<string, unknown>) => (options ? `${key} ${JSON.stringify(options)}` : key);
  it.each([
    [{ reason: "gone", path: "Notes/Offer 2027.md" }, 'window.transferReason.gone {"name":"Offer 2027"}'],
    [{ reason: "gone", path: "Data/Tasks.base" }, 'window.transferReason.gone {"name":"Tasks.base"}'],
    [{ reason: "editor-not-ready" }, "window.transferReason.notOpenedInTime"],
    [{ reason: "view-not-ready" }, "window.transferReason.notOpenedInTime"],
    [{ reason: "other-changes" }, "window.transferReason.otherChanges"],
    [{ reason: "main-unavailable" }, "window.transferReason.mainUnavailable"],
    [{ reason: "main-holds-draft" }, "window.transferBlockedByDraft"],
    [{ reason: "other", error: "disk full" }, 'window.transferReason.other {"error":"disk full"}'],
  ] as const)("%o says %s", (failure, said) => {
    expect(transferReasonText(t, failure)).toBe(said);
  });
});
