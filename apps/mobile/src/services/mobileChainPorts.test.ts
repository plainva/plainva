// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { PLAIN_VAULT_CHAIN, StructureNeedsIndexError, SyncQueue, UNINDEXED_LOCAL_VAULT_CHAIN, UNINDEXED_VAULT_CHAIN, VaultPermissionDeniedError, WORKSPACE_VAULT_CHAIN, buildVaultChain } from "@plainva/core";
import { MemoryWorkspaceStateStore } from "@plainva/core/workspace";
import { MemoryVaultAdapter } from "../../../../packages/core/test/helpers/memoryVault";
import { realSqlite } from "../../../../packages/core/test/helpers/realSqlite";
import { mobileChainPorts } from "./mobileChainPorts";
import { FILE_MOVED_EVENT, FILE_REMOVED_EVENT, movedPathOf, removedWith, type FileMovedDetail, type FileRemovedDetail } from "./fileMoved";

/**
 * The phone's chain ports, by behaviour (stability plan R2, review of
 * 2026-11-12): what `boot` hands `buildVaultChain` gives a workspace vault its
 * permission check, a plain vault none, and a vault without its database the
 * chain without a queue. The desktop's twin is `vaultChainFactory.test.ts` there.
 */
async function opened(variant: "workspace" | "plain" | "no database" | "no database, remote") {
  const storage = new MemoryVaultAdapter(1_000);
  await storage.writeTextFile("Note.md", "shared\n");
  const db = await realSqlite();
  const chain = buildVaultChain(mobileChainPorts({
    storage, versions: {}, deviceId: "phone-a",
    index: variant.startsWith("no database") ? null : { db, queue: new SyncQueue(db) },
    // A workspace whose runtime is not there — locked: its check refuses every change.
    workspace: variant === "workspace" ? { state: new MemoryWorkspaceStateStore(), runtime: null } : null,
    kind: "container",
    remote: variant === "no database, remote",
    confirm: async () => false,
  }));
  return { storage, chain };
}

describe("the phone's chain ports", () => {
  it("give a workspace vault its permission check: a change the check refuses writes nothing", async () => {
    const { storage, chain } = await opened("workspace");
    expect(chain.links).toEqual(WORKSPACE_VAULT_CHAIN);
    await expect(chain.files.writeTextFile("Note.md", "changed\n")).rejects.toBeInstanceOf(VaultPermissionDeniedError);
    expect(await storage.readTextFile("Note.md")).toBe("shared\n");
  });

  it("give a plain vault none", async () => {
    const { storage, chain } = await opened("plain");
    expect(chain.links).toEqual(PLAIN_VAULT_CHAIN);
    await chain.files.writeTextFile("Note.md", "changed\n");
    expect(await storage.readTextFile("Note.md")).toBe("changed\n");
  });

  it("give a vault without its database the chain without a queue; one with a remote refuses what only the queue could carry", async () => {
    expect((await opened("no database")).chain.links).toEqual(UNINDEXED_LOCAL_VAULT_CHAIN);
    const { storage, chain } = await opened("no database, remote");
    expect(chain.links).toEqual(UNINDEXED_VAULT_CHAIN);
    await expect(chain.files.deleteItem("Note.md", false)).rejects.toBeInstanceOf(StructureNeedsIndexError);
    expect(await storage.readTextFile("Note.md")).toBe("shared\n");
  });
});

describe("a move that landed reaches the note screen (issue 209)", () => {
  it("is told under the vault's id for every rename and folder move, a removal not, and what is written stays as it was", async () => {
    const storage = new MemoryVaultAdapter(1_000);
    await storage.writeTextFile("Projekt/Plan.md", "plan\n");
    await storage.writeTextFile("Gone.md", "gone\n");
    const db = await realSqlite();
    const chain = buildVaultChain(mobileChainPorts({
      vaultId: "vault-1", storage, versions: {}, deviceId: "phone-a",
      index: { db, queue: new SyncQueue(db) }, workspace: null, kind: "container",
    }));
    const told: Array<{ from: string; to: string; vaultId: string }> = [];
    const hear = (event: Event) => void told.push((event as CustomEvent<FileMovedDetail>).detail);
    window.addEventListener(FILE_MOVED_EVENT, hear);
    try {
      await chain.files.renameItem("Projekt", "Archiv/Projekt");
      await chain.files.deleteItem("Gone.md", false, { confirmed: true });
    } finally { window.removeEventListener(FILE_MOVED_EVENT, hear); }
    expect(told).toEqual([{ from: "Projekt", to: "Archiv/Projekt", vaultId: "vault-1" }]);
    expect(await storage.readTextFile("Archiv/Projekt/Plan.md")).toBe("plan\n");
    expect(await storage.exists("Gone.md")).toBe(false);
  });

  it("tells a removal, of a note and of a folder, under the vault's id, so the open screen keeps its unsaved text (first review F3)", async () => {
    const storage = new MemoryVaultAdapter(1_000);
    await storage.writeTextFile("Box/In.md", "in\n");
    await storage.writeTextFile("Gone.md", "gone\n");
    const db = await realSqlite();
    const chain = buildVaultChain(mobileChainPorts({
      vaultId: "vault-2", storage, versions: {}, deviceId: "phone-a",
      index: { db, queue: new SyncQueue(db) }, workspace: null, kind: "container",
    }));
    const told: FileRemovedDetail[] = [];
    const hear = (event: Event) => void told.push((event as CustomEvent<FileRemovedDetail>).detail);
    window.addEventListener(FILE_REMOVED_EVENT, hear);
    try {
      await chain.files.deleteItem("Gone.md", false, { confirmed: true });
      await chain.files.deleteItem("Box", true, { confirmed: true });
    } finally { window.removeEventListener(FILE_REMOVED_EVENT, hear); }
    expect(told).toEqual([{ path: "Gone.md", vaultId: "vault-2" }, { path: "Box", vaultId: "vault-2" }]);
    expect(removedWith("Box/In.md", "Box")).toBe(true);
    expect(removedWith("Box 2/In.md", "Box")).toBe(false);
  });

  it("knows where an open note goes when its folder moves, and leaves a sibling of the same name start alone", () => {
    expect(movedPathOf("Projekt/a/Plan.md", "Projekt", "Archiv/Projekt")).toBe("Archiv/Projekt/a/Plan.md");
    expect(movedPathOf("Projekt.md", "Projekt.md", "Plan.md")).toBe("Plan.md");
    expect(movedPathOf("Projekt 2/Plan.md", "Projekt", "Archiv/Projekt")).toBeNull();
  });
});
