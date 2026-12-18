import { invoke } from "@tauri-apps/api/core";

export interface CheckedDirEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  /** Older native readers omit this; their caller falls back to a file stat. */
  metadata?: { size: number; mtime: number | null; ctime: number | null } | null;
  /**
   * Set when THIS entry could not be inspected (issue 110, E8): the native
   * side names it instead of failing the whole folder, and the walker protects
   * exactly this entry. Also set here for a name the vault's path scheme cannot
   * address (a backslash is a legal character on macOS and Linux) or an entry
   * that is neither file, folder nor link (a socket, a FIFO).
   */
  unreadable?: string;
}

/** Only the native NotFound result is absence; unknown responses also reject. */
export async function checkedPathExists(rootId: string, relPath: string): Promise<boolean> {
  const value = await invoke<unknown>("checked_path_exists", { rootId, relPath });
  if (typeof value !== "boolean") throw new Error("The filesystem existence check could not be confirmed");
  return value;
}

export async function checkedReadTextFile(rootId: string, relPath: string): Promise<string | null> {
  const value = await invoke<unknown>("checked_read_text_file", { rootId, relPath });
  if (value !== null && typeof value !== "string") throw new Error("The text file read could not be confirmed");
  return value;
}

const isSafeTime = (value: unknown) => value === null || Number.isSafeInteger(value);

/**
 * Validates one entry of a native listing. A malformed RESPONSE (no name, a
 * slash in a name, broken metadata) still rejects the whole listing — that is
 * the bridge failing, not the disk. An entry the walker merely cannot use is
 * marked `unreadable` and travels on.
 */
function checkEntry(entry: unknown): CheckedDirEntry {
  const e = entry as Partial<CheckedDirEntry> | null;
  if (!e || typeof e.name !== "string" || !e.name) throw new Error("The directory listing could not be confirmed");
  if (e.unreadable !== undefined) {
    if (typeof e.unreadable !== "string") throw new Error("The directory listing could not be confirmed");
    return { name: e.name, isFile: false, isDirectory: false, isSymlink: false, metadata: null, unreadable: e.unreadable };
  }
  if (e.name.includes("/") || typeof e.isFile !== "boolean" || typeof e.isDirectory !== "boolean" || typeof e.isSymlink !== "boolean"
    || (e.metadata != null && (!Number.isSafeInteger(e.metadata.size) || e.metadata.size < 0
      || !isSafeTime(e.metadata.mtime) || !isSafeTime(e.metadata.ctime)))) {
    throw new Error("The directory listing could not be confirmed");
  }
  if (e.name.includes("\\")) return { ...(e as CheckedDirEntry), unreadable: "name contains a backslash" };
  if (!e.isFile && !e.isDirectory && !e.isSymlink) return { ...(e as CheckedDirEntry), unreadable: "not a file, folder or link" };
  return e as CheckedDirEntry;
}

export async function checkedReadDirectory(rootId: string, relPath: string): Promise<CheckedDirEntry[] | null> {
  const value = await invoke<unknown>("checked_read_dir", { rootId, relPath });
  if (value === null) return null;
  if (!Array.isArray(value)) throw new Error("The directory listing could not be confirmed");
  return value.map(checkEntry);
}

/**
 * Every other access to vault content goes through the registered, canonical
 * root too (`checked_fs.rs`), never through an absolute path built here:
 * Windows reads a path that is not verbatim by its own rules, and a name that
 * ends in a dot or a space then names its neighbour (`a.md.` → `a.md`). The
 * guard `vaultFilesystemGuard.test.ts` holds that no other file of the app
 * reaches the vault through the fs plugin.
 */
export async function checkedReadBinaryFile(rootId: string, relPath: string): Promise<Uint8Array> {
  const value = await invoke<unknown>("checked_read_binary_file", { rootId, relPath });
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return Uint8Array.from(value as number[]);
  throw new Error("The binary file read could not be confirmed");
}

export interface CheckedStat {
  isFile: boolean;
  isDirectory: boolean;
  isSymlink: boolean;
  size: number;
  /** Milliseconds, or null where the file system names none. */
  mtime: number | null;
  birthtime: number | null;
  /** Unix only (the walk's identity guard); null on Windows. */
  dev: number | null;
  ino: number | null;
}

const isSafeOrNull = (value: unknown) => value === null || value === undefined || Number.isSafeInteger(value);

/** `relPath` "" is the vault folder itself. */
export async function checkedStat(rootId: string, relPath: string): Promise<CheckedStat> {
  const value = await invoke<unknown>("checked_stat", { rootId, relPath });
  const s = value as Partial<CheckedStat> | null;
  if (!s || typeof s.isFile !== "boolean" || typeof s.isDirectory !== "boolean" || typeof s.isSymlink !== "boolean"
    || !Number.isSafeInteger(s.size) || !isSafeOrNull(s.mtime) || !isSafeOrNull(s.birthtime)
    || (s.dev != null && typeof s.dev !== "number") || (s.ino != null && typeof s.ino !== "number")) {
    throw new Error("The file information could not be confirmed");
  }
  return { isFile: s.isFile, isDirectory: s.isDirectory, isSymlink: s.isSymlink, size: s.size!, mtime: s.mtime ?? null, birthtime: s.birthtime ?? null, dev: s.dev ?? null, ino: s.ino ?? null };
}

export async function checkedRename(rootId: string, fromRelPath: string, toRelPath: string): Promise<void> {
  await invoke("checked_rename", { rootId, fromRelPath, toRelPath });
}

/** Makes the folder and every missing parent, like `mkdir(…, { recursive: true })`. */
export async function checkedMkdir(rootId: string, relPath: string): Promise<void> {
  await invoke("checked_mkdir", { rootId, relPath });
}

/** As the fs plugin's `remove`: a folder that holds something goes only with `recursive`. */
export async function checkedRemove(rootId: string, relPath: string, recursive: boolean): Promise<void> {
  await invoke("checked_remove", { rootId, relPath, recursive });
}

/**
 * The system's trash for an item of the vault. Rejects, with nothing moved,
 * where the trash cannot take the item safely (Windows: a name that ends in a
 * dot or a space) or is not there (a network share).
 */
export async function checkedMoveToTrash(rootId: string, relPath: string): Promise<void> {
  await invoke("checked_move_to_trash", { rootId, relPath });
}
