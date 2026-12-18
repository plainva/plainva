import { beforeEach, describe, expect, it, vi } from "vitest";
import { VaultFileNotFoundError } from "@plainva/core";
import { TauriVaultAdapter } from "./TauriVaultAdapter";

const fs = vi.hoisted(() => ({ exists: vi.fn(), stat: vi.fn(), mkdir: vi.fn() }));
const native = vi.hoisted(() => ({ exists: vi.fn(), text: vi.fn(), binary: vi.fn(), stat: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (command: string) => {
  if (command === "register_write_root") return "root";
  if (command === "checked_path_exists") return native.exists();
  if (command === "checked_read_text_file") return native.text();
  if (command === "checked_read_binary_file") return native.binary();
  if (command === "checked_stat") return native.stat();
  throw new Error("Unexpected filesystem command");
} }));
vi.mock("@tauri-apps/plugin-fs", () => fs);
vi.mock("@tauri-apps/api/path", () => ({
  join: async (...parts: string[]) => parts.join("/"), normalize: async (path: string) => path, sep: () => "/",
}));

describe("desktop vault read failures", () => {
  const vault = new TauriVaultAdapter("/vault");
  beforeEach(() => { vi.resetAllMocks(); native.exists.mockResolvedValue(true); native.text.mockResolvedValue("note"); });
  it.each(["permission denied", "device unavailable"])("preserves %s instead of claiming absence", async (message) => {
    const error = new Error(message);
    native.binary.mockRejectedValue(error);
    native.text.mockRejectedValue(error);
    native.stat.mockRejectedValue(error);
    await expect(vault.readBinaryFile("note.md")).rejects.toBe(error);
    await expect(vault.readTextFile("note.md")).rejects.toBe(error);
    await expect(vault.getFileInfo("note.md")).rejects.toBe(error);
    native.exists.mockRejectedValue(error);
    await expect(vault.exists("note.md")).rejects.toBe(error);
    await expect(vault.readBinaryFile("note.md")).rejects.toBe(error);
  });
  it("reports actual absence with the shared missing-file error", async () => {
    native.exists.mockResolvedValue(false);
    await expect(vault.readBinaryFile("gone.md")).rejects.toBeInstanceOf(VaultFileNotFoundError);
    expect(native.binary).not.toHaveBeenCalled();
  });
  it("answers for the vault's own folder: there, absent, or not known", async () => {
    // The index asks this before it takes a missing path for a deletion
    // (finding 2026-10-13): the checked command answers an empty path for
    // the registered root, and a vault on a share that dropped must not look
    // like a vault emptied.
    await expect(vault.exists("")).resolves.toBe(true);
    native.exists.mockResolvedValue(false);
    await expect(vault.exists("")).resolves.toBe(false);
    const away = new Error("cannot inspect path: The device is not ready. (os error 21)");
    native.exists.mockRejectedValue(away);
    await expect(vault.exists("")).rejects.toBe(away);
  });
  it("does not trust an unsupported or malformed native existence response", async () => {
    native.exists.mockResolvedValue(undefined);
    await expect(vault.exists("note.md")).rejects.toThrow("could not be confirmed");
  });
  it("keeps an empty text file distinct from a missing native read", async () => {
    native.text.mockResolvedValue("");
    await expect(vault.readTextFile("empty.md")).resolves.toBe("");
    native.text.mockResolvedValue(null);
    await expect(vault.readTextFile("gone.md")).rejects.toBeInstanceOf(VaultFileNotFoundError);
    native.text.mockResolvedValue(false);
    await expect(vault.readTextFile("unknown.md")).rejects.toThrow("could not be confirmed");
  });
  it("a file that goes between the existence check and the read is missing, not unreadable (A13)", async () => {
    // A pass over many files lists, then reads: a file deleted in between was
    // named as "could not be read" because the plugin's error carries no code.
    const gone = new Error("failed to open file at path: /vault/scan.pdf with error: No such file or directory (os error 2)");
    native.exists.mockResolvedValueOnce(true).mockResolvedValue(false);
    native.binary.mockRejectedValue(gone);
    await expect(vault.readBinaryFile("scan.pdf")).rejects.toBeInstanceOf(VaultFileNotFoundError);
    native.exists.mockReset();
    native.exists.mockResolvedValueOnce(true).mockResolvedValue(false);
    native.stat.mockRejectedValue(gone);
    await expect(vault.getFileInfo("scan.pdf")).rejects.toBeInstanceOf(VaultFileNotFoundError);
  });
  it("a read that fails while the file is still there keeps its own error", async () => {
    const locked = new Error("The process cannot access the file because it is being used by another process. (os error 32)");
    native.binary.mockRejectedValue(locked);
    native.stat.mockRejectedValue(locked);
    await expect(vault.readBinaryFile("scan.pdf")).rejects.toBe(locked);
    await expect(vault.getFileInfo("scan.pdf")).rejects.toBe(locked);
    // A second question nobody can answer leaves the first answer standing.
    native.exists.mockResolvedValueOnce(true).mockRejectedValue(new Error("share dropped"));
    await expect(vault.readBinaryFile("scan.pdf")).rejects.toBe(locked);
  });
});
