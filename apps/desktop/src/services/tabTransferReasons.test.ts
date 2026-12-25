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
import { captureTabContent, mainTabTarget, transferReasonText } from "../hooks/useTabTransfer";
import { followNote, heardSeq, tellPathChange } from "./fileMoved";

const snapshot = (path = "Notes/Offer.md", capturedAt = 0): TabTransfer => ({
  id: `t-${Math.random().toString(36).slice(2)}`, source: "aux-one", vaultPath: "/vault", path, capturedAt,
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
  /** Files that are there, each holding what the sending editor last saved ("base") unless said otherwise. */
  const disk = (paths: string[], texts: Record<string, string> = {}) => ({
    exists: async (p: string) => paths.includes(p),
    readTextFile: async (p: string) => { if (!paths.includes(p)) throw new Error(`File not found: ${p}`); return texts[p] ?? "base"; },
    getFileInfo: async (p: string): Promise<never> => { throw new Error(`not asked: ${p}`); },
  });

  it("finds the note under its new name, takes the tab there, and the journalled text moves with it", async () => {
    // The source took the tab, then the note was renamed on the way.
    const takenAt = Date.now();
    tellPathChange("/vault", { kind: "moved", from: "Notes/Offer.md", to: "Notes/Offer 2027.md" });
    const adopted: Array<{ text: string; id: string }> = [];
    const off = registerTabDocument("/vault", "Notes/Offer 2027.md", {
      capture: async () => { throw new Error("not asked"); },
      adopt: async (document, id) => void adopted.push({ text: document.text, id }),
    });
    const tabs: string[][] = [];
    const sent = snapshot("Notes/Offer.md", takenAt);
    try {
      await mainTabTarget("/vault", disk(["Notes/Offer 2027.md", "Notes/Before.md"]), (tab) => void tabs.push(tab.history), () => true)(sent);
    } finally { off(); }
    expect(tabs).toEqual([["Notes/Before.md", "Notes/Offer 2027.md"]]);
    expect(adopted).toEqual([{ text: "typed", id: sent.id }]);
    expect(sent.path).toBe("Notes/Offer 2027.md");
    expect(relocated).toEqual([{ vaultPath: "/vault", moves: [{ from: "Notes/Offer.md", to: "Notes/Offer 2027.md" }] }]);
  });

  it("follows a folder's move as well", async () => {
    const takenAt = Date.now();
    tellPathChange("/vault", { kind: "moved", from: "Drafts", to: "Archive/Drafts" });
    const off = registerTabDocument("/vault", "Archive/Drafts/Plan.md", { capture: async () => { throw new Error("not asked"); }, adopt: async () => {} });
    const tabs: string[] = [];
    try {
      await mainTabTarget("/vault", disk(["Archive/Drafts/Plan.md"]), (tab) => void tabs.push(tab.history[tab.historyIndex]), () => true)(snapshot("Drafts/Plan.md", takenAt));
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

describe("a hand-over never lands in another note of the same name (first review, H1b)", () => {
  const disk = (paths: string[], texts: Record<string, string> = {}) => ({
    exists: async (p: string) => paths.includes(p),
    readTextFile: async (p: string) => { if (!paths.includes(p)) throw new Error(`File not found: ${p}`); return texts[p] ?? "base"; },
    getFileInfo: async (p: string): Promise<never> => { throw new Error(`not asked: ${p}`); },
  });

  it("refuses a move heard before the tab was taken: that was another note, which merely had the name", async () => {
    vi.useFakeTimers({ now: 1_000 });
    // P moves away; later a new note Q is made under the old name, opened in
    // the side window, given unsaved text, and deleted there.
    tellPathChange("/vault", { kind: "moved", from: "Ideen.md", to: "Archiv/Ideen.md" });
    vi.setSystemTime(2_000);
    tellPathChange("/vault", { kind: "removed", path: "Ideen.md" });
    vi.setSystemTime(3_000);
    const adoptTab = vi.fn();
    const sent = snapshot("Ideen.md", Date.now());
    // Even with the same text in both (Q began as a copy of P): only the trail decides.
    await expect(mainTabTarget("/vault", disk(["Archiv/Ideen.md"], { "Archiv/Ideen.md": "base" }), adoptTab, () => true)(sent))
      .rejects.toMatchObject({ reason: "gone", path: "Ideen.md" });
    expect(adoptTab).not.toHaveBeenCalled();
    expect(relocated).toEqual([]);
    expect(sent.path).toBe("Ideen.md");
  });

  it("refuses even a move heard after the tab was taken when the file there is not the note the editor held", async () => {
    vi.useFakeTimers({ now: 10_000 });
    const sent = snapshot("Idee.md", Date.now());
    vi.setSystemTime(11_000);
    tellPathChange("/vault", { kind: "moved", from: "Idee.md", to: "Archiv/Idee.md" });
    const adoptTab = vi.fn();
    await expect(mainTabTarget("/vault", disk(["Archiv/Idee.md"], { "Archiv/Idee.md": "another note's text" }), adoptTab, () => true)(sent))
      .rejects.toMatchObject({ reason: "gone" });
    expect(adoptTab).not.toHaveBeenCalled();
    expect(relocated).toEqual([]);
  });

  it("refuses a tab taken before this window began to hear: a window that loaded again knows nothing from before (first review, H1 notes)", async () => {
    expect.hasAssertions();
    tellPathChange("/vault", { kind: "moved", from: "Vorher.md", to: "Nachher.md" });
    // Taken at a moment before this window's record starts.
    const sent = snapshot("Vorher.md", 0);
    await expect(mainTabTarget("/vault", disk(["Nachher.md"]), vi.fn(), () => true)(sent)).rejects.toMatchObject({ reason: "gone" });
  });

  it("follows a tab without a text (a database) only to the file the source window showed (second review, B4)", async () => {
    expect.hasAssertions();
    // On this window's record, which began when it loaded (a point before proves nothing).
    const base = Date.now() + 60_000;
    vi.useFakeTimers({ now: base });
    const taken = { size: 812, mtime: 15_000 };
    const sent = { ...snapshot("Tasks.base", Date.now()), document: undefined, stamp: taken };
    sent.tab = { history: ["Tasks.base"], historyIndex: 0, pinned: false };
    vi.setSystemTime(base + 1_000);
    tellPathChange("/vault", { kind: "moved", from: "Tasks.base", to: "Archiv/Tasks.base" });
    const at = (info: { size: number; mtime: number } | null) => ({
      exists: async (p: string) => p === "Archiv/Tasks.base",
      readTextFile: async () => { throw new Error("not asked"); },
      getFileInfo: async (p: string) => {
        if (p !== "Archiv/Tasks.base" || !info) throw new Error(`File not found: ${p}`);
        return { path: p, name: "Tasks.base", isDirectory: false, ...info };
      },
    });
    const adoptTab = vi.fn();
    // Another file at the place the trail points to: not followed.
    for (const other of [{ size: 812, mtime: 18_000 }, { size: 90, mtime: 15_000 }, null]) {
      await expect(mainTabTarget("/vault", at(other), adoptTab, () => true)(structuredClone(sent))).rejects.toMatchObject({ reason: "gone" });
    }
    // A source that sent no stamp proves nothing either.
    await expect(mainTabTarget("/vault", at(taken), adoptTab, () => true)({ ...structuredClone(sent), stamp: undefined })).rejects.toMatchObject({ reason: "gone" });
    expect(adoptTab).not.toHaveBeenCalled();
    // The file the source showed, under its new name: followed.
    const following = mainTabTarget("/vault", at(taken), adoptTab, () => true)(structuredClone(sent));
    await vi.advanceTimersByTimeAsync(200);
    await following;
    expect(adoptTab).toHaveBeenCalledTimes(1);
    expect(adoptTab.mock.calls[0][0].history).toEqual(["Archiv/Tasks.base"]);
  });

  it("the source sends the size and time of change of the file a tab without a text shows (second review, B4)", async () => {
    expect.hasAssertions();
    const info = (p: string, isDirectory = false) => ({ path: p, name: p, isDirectory, size: 812, mtime: 15_000 });
    const table = { ...snapshot("Tasks.base"), document: undefined };
    expect(await captureTabContent(table, { getFileInfo: async (p) => info(p) })).toBeUndefined();
    expect(table.stamp).toEqual({ size: 812, mtime: 15_000 });
    // Nothing it can say: no stamp, and the main window will not follow it.
    for (const adapter of [{ getFileInfo: async (p: string) => info(p, true) }, { getFileInfo: async (): Promise<never> => { throw new Error("gone"); } }, null]) {
      const other = { ...snapshot("Tasks.base"), document: undefined };
      await captureTabContent(other, adapter);
      expect(other.stamp).toBeUndefined();
    }
  });

  it("refuses a tab taken by a window that did not say when (an older source)", async () => {
    tellPathChange("/vault", { kind: "moved", from: "Alt.md", to: "Neu.md" });
    const sent = { ...snapshot("Alt.md"), capturedAt: undefined };
    await expect(mainTabTarget("/vault", disk(["Neu.md"]), vi.fn(), () => true)(sent)).rejects.toMatchObject({ reason: "gone" });
  });
});

describe("where a note went, by the changes heard after the one that put it there", () => {
  it("follows the note through renames in order, never back along its name", () => {
    expect.hasAssertions();
    tellPathChange("/v2", { kind: "moved", from: "A.md", to: "B.md" });
    const since = heardSeq();
    tellPathChange("/v2", { kind: "moved", from: "B.md", to: "C.md" });
    expect(followNote("/v2", "B.md", { seq: since })).toBe("C.md");
    // Another vault's moves say nothing here.
    expect(followNote("/other", "B.md", { seq: since })).toBe("B.md");
    expect(followNote("/v2", "Untouched.md", { seq: since })).toBe("Untouched.md");
  });
});

describe("a reason's text never carries what a parse failure quoted, nor the note's path into the diagnosis (first review, F1)", () => {
  const parseFailure = () => { try { JSON.parse("hunter2-secret-token-value"); } catch (error) { return error as Error; } throw new Error("parsed"); };

  it("cuts the quoted input out of the reason the dialog shows and the ledger keeps", async () => {
    expect.hasAssertions();
    const error = parseFailure();
    expect(error.message).toContain("hunter2");   // what the runtime says, before the cut
    const failure = transferFailureOf(error);
    expect(failure.reason).toBe("other");
    expect(failure.error).not.toContain("hunter2");
    const manager = new TabTransferManager({ persist: async () => {}, adopt: async () => { throw error; } });
    const sent = snapshot();
    await manager.begin(sent, "aux-one");
    await manager.whenIdle();
    expect(manager.status(sent.id, "aux-one").failure?.error).not.toContain("hunter2");
    // And the dialog cuts what an older main window kept uncut.
    expect(transferReasonText((key, options) => `${key} ${JSON.stringify(options)}`, { reason: "other", error: error.message })).not.toContain("hunter2");
  });

  it("keeps a long reason short, after the cut", () => {
    expect.hasAssertions();
    expect(transferFailureOf(new Error("x".repeat(5000))).error!.length).toBeLessThanOrEqual(301);
  });

  it("says in the diagnosis what kind of error it was, but not a text that names the note", () => {
    expect.hasAssertions();
    class VaultFileNotFoundError extends Error { name = "VaultFileNotFoundError"; }
    const sent = snapshot("Private/Salary 2027.md");
    mainTabTransferPorts.failed!(sent, transferFailureOf(new VaultFileNotFoundError("File not found: Private/Salary 2027.md")));
    mainTabTransferPorts.failed!(sent, transferFailureOf(new Error("Salary 2027 could not be parked")));
    mainTabTransferPorts.failed!(sent, transferFailureOf(new Error("disk full")));
    expect(said).toEqual([
      expect.stringMatching(/failed: other \(VaultFileNotFoundError\)$/),
      expect.stringMatching(/failed: other \(Error\)$/),
      expect.stringMatching(/failed: other \(Error\)$/),
    ]);
    for (const line of said) expect(line).not.toContain("Salary");
  });

  it("keeps no name of another note or folder either, with or without a slash (second review, F12)", () => {
    expect.hasAssertions();
    const sent = snapshot("Notes/Offer.md");
    for (const text of ["File not found: Salary.md", "no such dir: Finances", "Google Drive has several folders named \"Health\"", "missing Diary", "Cannot rename 'Taxes' to 'Taxes 2'"]) {
      mainTabTransferPorts.failed!(sent, transferFailureOf(new Error(text)));
    }
    expect(said).toHaveLength(5);
    for (const line of said) {
      expect(line).toMatch(/failed: other \(Error\)$/);
      for (const name of ["Salary", "Finances", "Health", "Diary", "Taxes"]) expect(line).not.toContain(name);
    }
    // The dialog, the person's own surface, still says what happened.
    expect(transferFailureOf(new Error("missing Diary")).error).toBe("missing Diary");
  });
});
