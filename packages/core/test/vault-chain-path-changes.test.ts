import { describe, expect, it, vi } from "vitest";
import { SyncQueue, StructureNeedsIndexError, buildVaultChain, type VaultPathChange } from "../src/index.js";
import { MemoryVaultAdapter } from "./helpers/memoryVault.js";
import { realSqlite } from "./helpers/realSqlite.js";

/**
 * Every move, rename and removal that lands through the chain's top is told
 * (issue #209): a shell turns this into "the tabs and editors on the old path,
 * in every window, follow". Until then a rename reached only the surface that
 * asked for it, and a second window saved on into a path that no longer was.
 */
async function chainWith(storage: MemoryVaultAdapter, indexed = true, listener?: (change: VaultPathChange) => void, remote = !indexed) {
  const changes: VaultPathChange[] = [];
  const db = indexed ? await realSqlite() : null;
  const chain = buildVaultChain({
    storage,
    deviceId: "device-a",
    index: db ? { db, queue: new SyncQueue(db) } : null,
    remote,
    kind: "external-folder",
    onPathChanged: (change) => { changes.push(change); listener?.(change); },
  });
  return { chain, changes };
}

describe("the chain tells every move and removal that landed", () => {
  it("tells a rename, a folder move and a removal, in their order", async () => {
    const storage = new MemoryVaultAdapter(1_000);
    await storage.writeTextFile("Notes/A.md", "a\n");
    await storage.writeTextFile("Notes/B.md", "b\n");
    const { chain, changes } = await chainWith(storage);

    await chain.files.renameItem("Notes/A.md", "Notes/A2.md");
    await chain.files.renameItem("Notes", "Archive");
    await chain.files.deleteItem("Archive/B.md", false, { confirmed: true });

    expect(changes).toEqual([
      { kind: "moved", from: "Notes/A.md", to: "Notes/A2.md" },
      { kind: "moved", from: "Notes", to: "Archive" },
      { kind: "removed", path: "Archive/B.md" },
    ]);
  });

  it("tells a removal only where the file was unchanged and went", async () => {
    const storage = new MemoryVaultAdapter(1_000);
    await storage.writeTextFile("C.md", "c\n");
    const { chain, changes } = await chainWith(storage);
    expect(await chain.files.deleteItemIfUnchanged("C.md", "0".repeat(64))).toBe(false);
    expect(changes).toEqual([]);
  });

  it("tells nothing for a rename the chain refused, and tells one that landed before a later step failed", async () => {
    const refused = new MemoryVaultAdapter(1_000);
    await refused.writeTextFile("D.md", "d\n");
    const unindexed = await chainWith(refused, false);
    await expect(unindexed.chain.files.renameItem("D.md", "E.md")).rejects.toBeInstanceOf(StructureNeedsIndexError);
    expect(unindexed.changes).toEqual([]);

    // The disk moved, then the storage reported a failure (V4): the move is told all the same.
    class FailsAfterMove extends MemoryVaultAdapter {
      override async renameItem(from: string, to: string) { await super.renameItem(from, to); throw new Error("a step after the move"); }
    }
    const storage = new FailsAfterMove(1_000);
    await storage.writeTextFile("F.md", "f\n");
    const { chain, changes } = await chainWith(storage);
    await expect(chain.files.renameItem("F.md", "G.md")).rejects.toThrow("a step after the move");
    // Said beside the failure, once the disk proves it (first review, F5).
    await vi.waitFor(() => expect(changes).toEqual([{ kind: "moved", from: "F.md", to: "G.md" }]));
  });
});

describe("the port only watches", () => {
  it("a listener that throws fails no rename and no removal: both land, and what is written is what was written without it", async () => {
    const plain = new MemoryVaultAdapter(1_000);
    const watched = new MemoryVaultAdapter(1_000);
    for (const storage of [plain, watched]) {
      await storage.writeTextFile("Projekt/Plan.md", "plan\n");
      await storage.writeTextFile("Projekt/Tief/Ganz/Unten.md", "deep\n");
      await storage.writeTextFile("Projekt 2/Other.md", "other\n");
    }
    const without = buildVaultChain({ storage: plain, deviceId: "device-a", index: null, kind: "external-folder" });
    const { chain, changes } = await chainWith(watched, false, () => { throw new Error("a listener that breaks"); }, false);
    for (const files of [without.files, chain.files]) {
      await files.renameItem("Projekt", "Archiv/Projekt");
      await files.writeTextFile("Archiv/Projekt/Plan.md", "plan, later\n");
      await files.deleteItem("Projekt 2/Other.md", false, { confirmed: true });
    }
    expect(changes).toEqual([
      { kind: "moved", from: "Projekt", to: "Archiv/Projekt" },
      { kind: "removed", path: "Projekt 2/Other.md" },
    ]);
    const files = async (storage: MemoryVaultAdapter) => {
      const out: Record<string, string> = {};
      for (const path of ["Archiv/Projekt/Plan.md", "Archiv/Projekt/Tief/Ganz/Unten.md", "Projekt/Plan.md", "Projekt 2/Other.md"]) {
        out[path] = (await storage.exists(path)) ? await storage.readTextFile(path) : "<none>";
      }
      return out;
    };
    expect(await files(watched)).toEqual(await files(plain));
    expect((await files(watched))["Archiv/Projekt/Plan.md"]).toBe("plan, later\n");
  });

  // Told after the lock, never awaited: the chain does not wait on a listener,
  // and every listener returns at once, so a listener's own write runs as any
  // other caller's (first review, F7: from outside, telling it inside or after
  // the lock cannot be told apart for such a listener; what is proven is that
  // the write lands at the new place and nothing waits on itself).
  it("lets a listener that writes to the new place at once do so, and waits on no listener", async () => {
    const storage = new MemoryVaultAdapter(1_000);
    await storage.writeTextFile("A.md", "a\n");
    let wrote: Promise<void> | null = null;
    const holder: { files?: { writeTextFile(path: string, text: string): Promise<void> } } = {};
    const { chain } = await chainWith(storage, true, (change) => {
      if (change.kind === "moved") wrote = holder.files!.writeTextFile(change.to, "carried\n");
    });
    holder.files = chain.files;
    await chain.files.renameItem("A.md", "B.md");
    expect(wrote).not.toBeNull();
    await wrote;
    expect(await storage.readTextFile("B.md")).toBe("carried\n");
    expect(await storage.exists("A.md")).toBe(false);
  });
});
