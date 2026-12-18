import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Every operation of the desktop's vault adapter on an item of the vault asks the host with the registered root and
 * the vault path (`checked_fs.rs`), never with an absolute path built here. Windows reads a path that is not verbatim
 * by its own rules: for `a.md.` the fs plugin read, renamed, removed and made the neighbour `a.md` (proof on
 * windows-latest). The Rust tests show the commands reach the right item on Windows; this test holds that
 * the adapter uses them, for every operation, and that no item reaches the fs plugin.
 */

const calls = vi.hoisted(() => [] as Array<{ command: string; args: Record<string, unknown> }>);
const fs = vi.hoisted(() => ({
  exists: vi.fn(async () => true),
  mkdir: vi.fn(async () => undefined),
  stat: vi.fn(async () => ({ isDirectory: true, isFile: false, size: 0, mtime: new Date(1), birthtime: new Date(1), dev: 1, ino: 1 })),
}));
vi.mock("@tauri-apps/plugin-fs", () => fs);
vi.mock("@tauri-apps/api/path", () => ({
  join: async (...parts: string[]) => parts.filter(Boolean).join("/"),
  normalize: async (p: string) => p.replace(/\/+$/, ""),
  sep: () => "/",
}));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    switch (command) {
      case "register_write_root": return "root-7";
      case "checked_path_exists": return !String(args.relPath).endsWith("-moved");
      case "checked_read_binary_file": return new Uint8Array([7, 8]).buffer;
      case "checked_stat": return { isFile: true, isDirectory: false, isSymlink: false, size: 2, mtime: 1000, birthtime: 900, dev: null, ino: null };
      case "checked_rename":
      case "checked_mkdir":
      case "checked_remove":
      case "checked_move_to_trash": return null;
      default: throw new Error(`Unexpected command ${command}`);
    }
  },
}));

import { TauriVaultAdapter } from "./TauriVaultAdapter";

const asked = (command: string) => calls.filter((c) => c.command === command).map((c) => c.args);

describe("the vault adapter reaches its items through the canonical root", () => {
  beforeEach(() => {
    calls.length = 0;
    fs.exists.mockClear();
    fs.mkdir.mockClear();
    fs.stat.mockClear();
  });

  // Names Windows would read as a neighbour, and an ordinary one: all go the same way.
  for (const name of ["a.md.", "a.md ", "P /x.md", "Notes/a.md"]) {
    it(`reads, inspects, renames, makes, trashes and removes ${JSON.stringify(name)} by root id and vault path`, async () => {
      expect.hasAssertions();
      const vault = new TauriVaultAdapter("/vault");
      await expect(vault.readBinaryFile(name)).resolves.toEqual(new Uint8Array([7, 8]));
      await expect(vault.getFileInfo(name)).resolves.toMatchObject({ mtime: 1000, ctime: 900, size: 2, isDirectory: false });
      await vault.renameItem(name, `${name}-moved`);
      await vault.createDir(`${name}-folder`);
      await expect(vault.moveToTrash(name)).resolves.toBe(true);
      await vault.deleteItem(".plainva/backups/x.md", true);

      expect(asked("checked_read_binary_file")).toEqual([{ rootId: "root-7", relPath: name }]);
      expect(asked("checked_stat")).toEqual([{ rootId: "root-7", relPath: name }]);
      expect(asked("checked_rename")).toEqual([{ rootId: "root-7", fromRelPath: name, toRelPath: `${name}-moved` }]);
      expect(asked("checked_mkdir")).toEqual([{ rootId: "root-7", relPath: `${name}-folder` }]);
      expect(asked("checked_move_to_trash")).toEqual([{ rootId: "root-7", relPath: name }]);
      expect(asked("checked_remove")).toEqual([{ rootId: "root-7", relPath: ".plainva/backups/x.md", recursive: true }]);
      // The fs plugin saw no item of the vault: only the vault folder itself, if anything.
      for (const mock of [fs.exists, fs.mkdir, fs.stat]) {
        for (const call of mock.mock.calls as unknown[][]) expect(call[0]).toBe("/vault");
      }
    });
  }

  it("a deletion of an item goes to the trash by root id and vault path, and nothing is removed besides", async () => {
    expect.hasAssertions();
    const vault = new TauriVaultAdapter("/vault");
    await vault.deleteItem("a.md.");
    expect(asked("checked_move_to_trash")).toEqual([{ rootId: "root-7", relPath: "a.md." }]);
    expect(asked("checked_remove")).toEqual([]);
  });
});
