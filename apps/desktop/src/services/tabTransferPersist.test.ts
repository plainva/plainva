import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The owner's side of a tab move journals the tab's text before the window's editor takes it (`mainTabTransferPorts`).
 * When the journal's module does not load, or hangs (review of B1b, round 2), the move fails: the text is never handed
 * over unjournaled, and the source window keeps its tab.
 */
const loads = vi.hoisted(() => ({ refuse: null as RegExp | null, hang: false }));
vi.mock("@plainva/ui/partLoad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui/partLoad")>();
  return {
    ...actual,
    loadPart: <T,>(load: () => Promise<T>) => {
      if (loads.refuse && loads.refuse.test(load.toString())) {
        return loads.hang ? actual.loadPart<T>(() => new Promise<T>(() => undefined)) : Promise.reject(new actual.PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module")));
      }
      return actual.loadPart(load);
    },
  };
});
const recorded: string[] = [];
vi.mock("./draftJournal", () => ({ recordDraft: vi.fn(async (_vault: string, _path: string, text: string) => void recorded.push(text)) }));

import { PART_LOAD_TIMEOUT_MS, PartLoadError } from "@plainva/ui/partLoad";
import { mainTabTransferPorts, TabTransferManager, type TabTransfer } from "./tabTransfer";

const snapshot = (): TabTransfer => ({ id: "one", source: "aux-one", vaultPath: "/vault", path: "Note.md", tab: { history: ["Note.md"], historyIndex: 0, pinned: false }, document: { text: "unsaved", base: "base", shape: null, viewMode: "source", selection: { anchor: 1, head: 4 }, scrollTop: 0 } });

afterEach(() => {
  loads.refuse = null;
  loads.hang = false;
  recorded.length = 0;
  vi.useRealTimers();
});

describe("the owner journals a moved tab's text", () => {
  it("fails to load: the journal step fails, and no editor is handed the text", async () => {
    expect.hasAssertions();
    loads.refuse = /draftJournal/;
    await expect(mainTabTransferPorts.persist(snapshot())).rejects.toBeInstanceOf(PartLoadError);
    const adopt = vi.fn(async () => undefined);
    const manager = new TabTransferManager({ persist: mainTabTransferPorts.persist, adopt });
    await manager.begin(snapshot(), "aux-one").catch(() => undefined);
    expect(adopt).not.toHaveBeenCalled();
    expect(recorded).toEqual([]);
  });

  it("hangs: after the part load's end the journal step fails the same way", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    loads.refuse = /draftJournal/;
    loads.hang = true;
    const persisting = mainTabTransferPorts.persist(snapshot()).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS + 10);
    expect(await persisting).toBeInstanceOf(PartLoadError);
    expect(recorded).toEqual([]);
  });

  it("with the journal there, the text is journaled", async () => {
    expect.hasAssertions();
    await mainTabTransferPorts.persist(snapshot());
    expect(recorded).toEqual(["unsaved"]);
  });
});
