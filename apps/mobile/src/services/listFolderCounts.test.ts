import { describe, expect, it } from "vitest";
import { getDiagnostics } from "@plainva/ui";
import { vaultOps, type MobileVault } from "./vaultService";

/**
 * The folder picker and the notes screen list a folder with `vaultOps.listFolder`;
 * the note counts beside each folder come from the index. A failing count
 * query failed the whole listing, so a passing database error took the folder
 * picker with it, though it shows no counts (review of 2026-12-21, F3).
 */
type Entry = { name: string; path: string; isDirectory: boolean };
const tree: Record<string, Entry[]> = {
  "": [{ name: "Alpha", path: "Alpha", isDirectory: true }, { name: "Top.md", path: "Top.md", isDirectory: false }],
  Alpha: [{ name: "One.md", path: "Alpha/One.md", isDirectory: false }, { name: "Two.md", path: "Alpha/Two.md", isDirectory: false }, { name: "pic.png", path: "Alpha/pic.png", isDirectory: false }],
};

function vault(queryService: unknown): MobileVault {
  return {
    vaultId: "list-folder-counts",
    files: { listDir: async (p: string) => tree[p] ?? [] },
    adapter: { readBinaryFile: async () => new Uint8Array() },
    queryService,
  } as unknown as MobileVault;
}

describe("listing a folder when the index cannot count", () => {
  it("lists the folders with the counts from the folder itself, and says why in the diagnostics", async () => {
    const broken = {
      countNotesPerSubfolder: async () => { throw new Error("database is locked"); },
      countAttachmentsPerSubfolder: async () => { throw new Error("database is locked"); },
    };
    const listed = await vaultOps.listFolder(vault(broken), "");
    // The attachment in Alpha is counted from the folder too (review of 2026-12-24, M4).
    expect(listed.folders).toEqual([{ name: "Alpha", count: 2, files: 1 }]);
    expect(listed.notes.map((n) => n.path)).toEqual(["Top.md"]);
    expect(getDiagnostics().some((d) => d.message.includes("counts per subfolder from the index failed") && d.message.includes("database is locked"))).toBe(true);
  });

  it("keeps the index's numbers where it answers", async () => {
    const counting = {
      countNotesPerSubfolder: async () => new Map([["Alpha", 40]]),
      countAttachmentsPerSubfolder: async () => new Map([["Alpha", 3]]),
    };
    expect((await vaultOps.listFolder(vault(counting), "")).folders).toEqual([{ name: "Alpha", count: 40, files: 3 }]);
  });

  it("keeps the deep note count when only the attachment count fails", async () => {
    const half = {
      countNotesPerSubfolder: async () => new Map([["Alpha", 40]]),
      countAttachmentsPerSubfolder: async () => { throw new Error("no such table"); },
    };
    expect((await vaultOps.listFolder(vault(half), "")).folders).toEqual([{ name: "Alpha", count: 40, files: 1 }]);
  });
});
