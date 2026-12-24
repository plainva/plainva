import { checkedPathExists, checkedReadTextFile, checkedReadDirectory, checkedReadBinaryFile, checkedStat, checkedRename, checkedMkdir, checkedRemove, checkedMoveToTrash, type CheckedDirEntry, type CheckedStat } from "./checkedFilesystem";
import { IVaultAdapter, VaultFileInfo, VaultFileNotFoundError, VaultFileExistsError, type IndexReadRequest, type IndexReadResult, VaultListing, VaultWalkSkip, type VaultWalkOptions, isInternalPath, INTERNAL_PATH_RULES, createYielder, trimEndChars, PathSpellings, withStoredSpelling, type SpellingSource } from "@plainva/core";
// Only the vault folder itself, picked by the person and opened before a root id exists. Everything inside it
// goes through the registered, canonical root (`checkedFilesystem.ts`; guard `vaultFilesystemGuard.test.ts`).
import { stat, mkdir, exists } from "@tauri-apps/plugin-fs";
import { join, normalize, sep } from "@tauri-apps/api/path";
import { Channel, invoke } from "@tauri-apps/api/core";
import { isWithinRoot } from "@plainva/ui";
import { logDiagnostic, toast } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";
import { createLimiter, type ConcurrencyLimiter } from "@plainva/ui";

/**
 * How many filesystem calls (stat/readDir/exists) may be in flight at once
 * during a directory walk. The walk used to stat every file strictly
 * sequentially, which on a network drive meant 500+ serial round-trips before
 * the first note could render. Bounding at 8 keeps the IPC bridge from being
 * overwhelmed while overlapping the network latency.
 */
const LIST_CONCURRENCY = 8;

/**
 * Hard depth cap for the directory walk. Symlinks/junctions ARE followed now
 * (P1e: a cloud folder mounted into the vault used to be invisible forever,
 * even after a restart), so a link pointing back at an ancestor would recurse
 * without end. `visited` catches that by directory identity (dev+ino) where the
 * platform reports one — a path-only guard could not, because every pass through
 * the loop builds a NEW, longer path string. Windows reports neither, so the cap
 * stays as the fallback there: it terminates such a loop and the walk reports the
 * cut-off point as a skipped entry instead of hanging or silently truncating.
 */
const MAX_WALK_DEPTH = 32;

type FsLimiter = ConcurrencyLimiter;

/**
 * Turns an absolute watcher path into a vault-relative one, or null if it does
 * not belong to this vault.
 *
 * The former implementation was a bare `p.startsWith(rootPath)`. It missed the
 * cases Windows actually produces — a drive letter in the other case, a
 * trailing separator on the root, the extended-length `\\?\` prefix — and then
 * pushed the ABSOLUTE path into the index queue, where it matches no indexed
 * row (worst case the existing row is treated as removed). Callers now fall
 * back to a full reconcile when this returns null, which is fail-safe.
 */
export function relativizeWatchPath(rootPath: string, absolutePath: string): string | null {
  const strip = (s: string) => trimEndChars(s.replace(/^\\\\\?\\/, "").replace(/\\/g, "/"), "/");
  const root = strip(rootPath);
  const full = strip(absolutePath);
  if (!root) return null;
  const startsWithRoot = (haystack: string, needle: string) =>
    haystack.slice(0, needle.length) === needle;
  let rest: string | null = null;
  if (startsWithRoot(full, root)) {
    rest = full.slice(root.length);
  } else if (startsWithRoot(full.toLowerCase(), root.toLowerCase())) {
    // Windows paths are case-insensitive; the watcher and the picker disagree
    // about the drive letter and about UNC host casing often enough to matter.
    rest = full.slice(root.length);
  }
  if (rest === null) return null;
  // The vault root itself — a change to the folder, not to a file in it.
  if (rest === "") return "";
  // Guard against a sibling that merely shares the prefix ("/vault-old/x" vs "/vault").
  if (rest[0] !== "/") return null;
  return rest.slice(1);
}

/**
 * Sentinel watch-event path meaning "I could not attribute this change to a
 * concrete file — reconcile the whole vault". `*` is not a legal filename on
 * Windows and never appears as a relative vault path, so it cannot collide.
 */
export const WATCH_RESCAN_MARKER = "*";

/** True for filesystem "access" (read/open) events, which must not re-trigger indexing. */
export function isAccessWatchEvent(type: unknown): boolean {
  if (typeof type === "string") return type.toLowerCase().includes("access");
  if (type && typeof type === "object") return Object.prototype.hasOwnProperty.call(type, "access");
  return false;
}

/** Uint8Array → base64 for the atomic-write IPC (chunked: no stack overflow
 *  on multi-MB images, and a JSON number-array would be ~4x the size). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export class TauriVaultAdapter implements IVaultAdapter {
  constructor(public readonly rootPath: string) {}

  /**
   * Path identity vs. stored spelling (ADR 0016): the app names every file by
   * its NFC identity; the disk keeps the form it was created in (Finder and
   * iOS decompose accents). Resolved here, before every native call, and
   * never renamed. Paths without accents never pay for it.
   */
  private readonly spellings = new PathSpellings();
  private readonly spellingSource: SpellingSource = {
    exists: async (raw) => checkedPathExists(await this.rootId(), raw),
    listNames: async (raw) => {
      const entries = await checkedReadDirectory(await this.rootId(), raw);
      return entries ? entries.map((e) => e.name) : null;
    },
  };

  /** The spelling `path` is stored under on this disk (ADR 0016). */
  async realPath(path: string): Promise<string> {
    return this.spellings.resolve(path, this.spellingSource);
  }

  private stored<T>(path: string, io: (raw: string) => Promise<T>): Promise<T> {
    return withStoredSpelling(this.spellings, path, this.spellingSource, io);
  }

  /** Cached normalize(rootPath): the vault root never changes, but getAbsolutePath
   *  used to re-normalize it via IPC on EVERY read/write/exists/stat call (WP5). */
  private normalizedRootPromise: Promise<string> | null = null;
  private normalizedRoot(): Promise<string> {
    if (!this.normalizedRootPromise) this.normalizedRootPromise = normalize(this.rootPath);
    return this.normalizedRootPromise;
  }

  /** Opaque write-root handle for the atomic write command (hardening P2).
   *  Registered lazily and cached; Rust owns path validation from here on. */
  private rootIdPromise: Promise<string> | null = null;
  private rootId(): Promise<string> {
    if (!this.rootIdPromise) {
      this.rootIdPromise = invoke<string>("register_write_root", { path: this.rootPath }).catch((e) => {
        this.rootIdPromise = null; // retry on the next write (e.g. root created later)
        throw e;
      });
    }
    return this.rootIdPromise;
  }

  async initialize(): Promise<void> {
    const isExist = await exists(this.rootPath);
    if (!isExist) {
      await mkdir(this.rootPath, { recursive: true });
    }
    const opened = await this.rootPlace().catch(() => null);
    this.openedDevice = opened?.device ?? null;
    this.openedBirth = opened?.birth ?? null;
  }

  /** The file system the vault's folder was on when it was opened (`stat`'s `dev`, Linux and macOS), or null. */
  private openedDevice: number | null = null;
  /** When the vault's folder came to be (`stat`'s `birthtime`), as it was at opening; null where the file system names none. */
  private openedBirth: number | null = null;

  private async rootPlace(): Promise<{ device: number | null; birth: number | null }> {
    const info = await stat(this.rootPath);
    const birth = info.birthtime instanceof Date ? info.birthtime.getTime() : null;
    return { device: typeof info.dev === "number" ? info.dev : null, birth: birth !== null && Number.isFinite(birth) ? birth : null };
  }

  /**
   * Whether the vault's folder is still the place it was opened at (review
   * 2026-11-18). A drive that went on Linux or macOS leaves its mount point, a
   * folder of the file system above — another device, and another folder.
   * A drive that comes back may come back under another device number (a USB
   * disk plugged in again, a FUSE or NFS mount mounted anew): the folder it
   * brings is the vault's when it came to be at the same moment as the one
   * opened (`birthtime`), and the new number is taken on. The mount point,
   * and a folder a stray write made there, came to be at another moment.
   *
   * Where the file system names no birth time, a folder on another device
   * stays "not the same place" until the vault is opened again — the named
   * limit of this check. Null where the platform names no device (Windows:
   * there the folder goes with the drive). A folder that cannot be read is
   * not the same place.
   */
  async sameRootAsOpened(): Promise<boolean | null> {
    if (this.openedDevice === null) return null;
    const now = await this.rootPlace();
    if (now.device === this.openedDevice) return true;
    if (this.openedBirth === null || now.birth !== this.openedBirth) return false;
    this.openedDevice = now.device;
    return true;
  }

  async dispose(): Promise<void> {
    // No-op for FS
  }

  private async getAbsolutePath(relativePath: string): Promise<string> {
    const absolute = await join(this.rootPath, relativePath);
    const normalized = await normalize(absolute);
    const normalizedRoot = await this.normalizedRoot();
    if (!isWithinRoot(normalizedRoot, normalized, sep())) {
      throw new Error(`Path traversal detected: ${relativePath}`);
    }
    return normalized;
  }

  async readTextFile(path: string): Promise<string> {
    await this.getAbsolutePath(path);
    return this.stored(path, async (raw) => {
      const text = await checkedReadTextFile(await this.rootId(), raw);
      if (text === null) throw new VaultFileNotFoundError(path);
      return text;
    });
  }

  /**
   * Many files for a pass of the index in one bridge call: Rust reads them a
   * few at a time, hashes their bytes and hands back a note's text with its
   * hash and an attachment's hash alone (`src-tauri/src/index_read.rs`).
   * Each `readTextFile` is three calls (two path calls and the read), each
   * attachment its whole bytes over the bridge only to be hashed here.
   *
   * Only the plain case is answered there; every other file comes back as
   * `fallback` and the index reads it the ordinary way — so does the whole
   * group where the answer is not one this method can trust (another build
   * of the Rust side, a test double).
   */
  async readFilesForIndex(requests: readonly IndexReadRequest[]): Promise<IndexReadResult[]> {
    if (requests.length === 0) return [];
    const files = await Promise.all(requests.map(async (request) => ({ relPath: await this.realPath(request.path), text: request.text })));
    const answer = await invoke<unknown>("read_files_for_index", { rootId: await this.rootId(), files });
    if (!Array.isArray(answer) || answer.length !== requests.length) return requests.map(() => ({ kind: "fallback" }));
    return answer.map((value: unknown, i): IndexReadResult => {
      const one = value as { kind?: unknown; text?: unknown; sha256?: unknown } | null;
      const hash = typeof one?.sha256 === "string" && /^[0-9a-f]{64}$/.test(one.sha256) ? one.sha256 : null;
      if (one?.kind === "text" && requests[i].text && typeof one.text === "string" && hash) return { kind: "text", text: one.text, sha256: hash };
      if (one?.kind === "bytes" && !requests[i].text && hash) return { kind: "bytes", sha256: hash };
      return { kind: "fallback" };
    });
  }

  // Writes go through the native atomic command (hardening P2): exclusive
  // temp in the target folder → fsync → rename. A crash, full disk or a
  // network-share drop can no longer leave a torn or zero-byte note. Also
  // ONE IPC round-trip instead of the former exists+mkdir+write triple —
  // the command creates parent folders and validates the relative path.
  async writeTextFile(path: string, content: string): Promise<void> {
    await invoke("write_file_atomic", {
      rootId: await this.rootId(),
      relPath: await this.realPath(path),
      contents: content,
      encoding: "utf8",
    });
  }

  async readBinaryFile(path: string): Promise<Uint8Array> {
    const raw = await this.realPath(path);
    await this.getAbsolutePath(raw);
    const rootId = await this.rootId();
    if (!(await checkedPathExists(rootId, raw))) throw new VaultFileNotFoundError(path);
    return this.missingAfter(path, raw, () => checkedReadBinaryFile(rootId, raw));
  }

  /**
   * A read that failed because the file went after the existence check — a
   * pass over many files lists, then reads — says so with the shared error
   * (A13 of release 0.9.0): the plugin's own error carries no code, and the
   * index named a deleted file as one it could not read. Only a second check
   * that answers "gone" turns the error; anything else keeps it.
   */
  private async missingAfter<T>(path: string, raw: string, read: () => Promise<T>): Promise<T> {
    try {
      return await read();
    } catch (error) {
      const there = await checkedPathExists(await this.rootId(), raw).catch(() => true);
      if (!there) throw new VaultFileNotFoundError(path);
      throw error;
    }
  }

  async writeBinaryFile(path: string, content: Uint8Array): Promise<void> {
    await invoke("write_file_atomic", {
      rootId: await this.rootId(),
      relPath: await this.realPath(path),
      contents: bytesToBase64(content),
      encoding: "base64",
    });
  }

  // Used by the import path so notes keep the dates they had in the app they
  // came from. Modification time is portable; creation time only lands on
  // Windows, which is why importers also write the date into the frontmatter.
  async setFileTimes(
    path: string,
    times: { createdMs?: number; modifiedMs?: number }
  ): Promise<void> {
    if (times.modifiedMs === undefined && times.createdMs === undefined) return;
    await invoke("set_file_times", {
      rootId: await this.rootId(),
      relPath: await this.realPath(path),
      modifiedMs: times.modifiedMs ?? times.createdMs,
      createdMs: times.createdMs ?? null,
    });
  }



  /**
   * Items the system's trash refused a moment ago (`moveToTrash`), by path:
   * the deletion that follows — after the backup adapter has snapshotted what
   * goes (D1) — goes straight to the permanent removal instead of asking the
   * trash a second time.
   */
  private readonly trashRefused = new Set<string>();

  /**
   * The system's trash for a file or folder of the vault (D1). True where the
   * item went there or was gone already; false where the trash refused it — a
   * network share without a recycle bin, a disabled trash — and it is still in
   * place. The backup adapter then snapshots every file that would go before
   * it deletes for good, and asks first where it cannot.
   */
  async moveToTrash(path: string): Promise<boolean> {
    const raw = await this.realPath(path);
    await this.getAbsolutePath(raw);
    const rootId = await this.rootId();
    if (!(await checkedPathExists(rootId, raw))) return true;
    try {
      await checkedMoveToTrash(rootId, raw);
      this.spellings.forget(path);
      return true;
    } catch (err) {
      // Both outcomes of a failed trash used to end up on screen as "something
      // went wrong", and they mean the OPPOSITE: here the item is still there,
      // while a permanent removal after it means it is gone (issue #34). Each
      // writes its own diagnostics line.
      console.warn(`[TauriVaultAdapter] OS trash unavailable for ${raw}`, err);
      logDiagnostic("vault", `trash unavailable for ${path}: ${String(err)}`);
      this.trashRefused.add(path.replace(/\\/g, "/"));
      return false;
    }
  }

  /** See `IVaultAdapter.removeEmptyDir`: the raw listing hides nothing, and `remove` without `recursive` is rmdir. */
  async removeEmptyDir(path: string): Promise<boolean> {
    const raw = await this.realPath(path);
    try {
      const entries = await checkedReadDirectory(await this.rootId(), raw);
      if (entries === null) return true;
      if (entries.length > 0) return false;
      await checkedRemove(await this.rootId(), raw, false);
    } catch (err) {
      // silent: a folder that holds something, or one the system will not remove, stays where it is — nothing is lost, and the sync weighs it again next cycle.
      console.warn(`[TauriVaultAdapter] could not remove the empty folder ${path}`, err);
      return false;
    }
    this.spellings.forget(path);
    return true;
  }

  async deleteItem(path: string, recursive: boolean = false): Promise<void> {
    const raw = await this.realPath(path);
    this.spellings.forget(path);
    await this.getAbsolutePath(raw);
    const rootId = await this.rootId();
    const norm = path.replace(/\\/g, "/");
    const refused = this.trashRefused.delete(norm);
    // Idempotent: a target that is already gone (e.g. a folder the sync removed
    // remotely, or an external deletion) is a successful delete — same contract
    // as every remote sync target ("not found = success"). Throwing here left a
    // phantom tree row that could never be cleared. The caller still runs its
    // index/tree cleanup on this success path.
    if (!(await checkedPathExists(rootId, raw))) return;

    // Internal housekeeping (backup rotation, pruning) must not flood the OS
    // trash — hard-delete everything under .plainva; user content keeps
    // going to the trash.
    if (norm === ".plainva" || norm.startsWith(".plainva/")) {
      await checkedRemove(rootId, raw, recursive);
      return;
    }

    if (!refused) {
      try {
        await checkedMoveToTrash(rootId, raw);
        return;
      } catch (err) {
        console.warn(`[TauriVaultAdapter] OS trash unavailable for ${raw}; deleting permanently`, err);
        logDiagnostic("vault", `trash unavailable for ${path}: ${String(err)} — deleting permanently instead`);
      }
    }
    // The trash is not there for this item. A user who confirmed "delete"
    // expects the TRASH, so the permanent removal is said on screen. The net
    // is the snapshot of every file that goes, which the backup adapter wrote
    // before it came here — or the person's "Delete anyway" to its question
    // where it could not (D1).
    try {
      await checkedRemove(rootId, raw, recursive);
    } catch (hardErr) {
      logDiagnostic("vault", `delete FAILED for ${path}: ${String(hardErr)} — the item is still there`);
      throw hardErr;
    }
    toast.warning(i18n.t("dialogs.trashUnavailableMsg", { name: path.split(/[/\\]/).pop() }));
  }

  async renameItem(oldPath: string, newPath: string): Promise<void> {
    const oldRaw = await this.realPath(oldPath);
    const newRaw = await this.realPath(newPath);
    await this.getAbsolutePath(oldRaw);
    await this.getAbsolutePath(newRaw);
    const rootId = await this.rootId();
    if (!(await checkedPathExists(rootId, oldRaw))) throw new VaultFileNotFoundError(oldPath);
    if (await checkedPathExists(rootId, newRaw)) throw new VaultFileExistsError(newPath);
    this.spellings.forget(oldPath);
    this.spellings.forget(newPath);
    await checkedRename(rootId, oldRaw, newRaw);
  }

  async exists(path: string): Promise<boolean> {
    await this.getAbsolutePath(path);
    return checkedPathExists(await this.rootId(), await this.realPath(path));
  }

  async getFileInfo(path: string): Promise<VaultFileInfo> {
    const raw = await this.realPath(path);
    await this.getAbsolutePath(raw);
    const rootId = await this.rootId();
    if (!(await checkedPathExists(rootId, raw))) throw new VaultFileNotFoundError(path);
    const entryStat = await this.missingAfter(path, raw, () => checkedStat(rootId, raw));
    const identity = this.spellings.identityOfStored(raw);
    return {
      name: identity.split(/[/\\]/).pop() || "",
      path: identity,
      isDirectory: entryStat.isDirectory,
      mtime: entryStat.mtime || Date.now(),
      ctime: entryStat.birthtime || undefined,
      size: entryStat.size
    };
  }

  // Internal method to handle recursion, symlink cycles and skip reporting
  private async _listDirInternal(
    path: string,
    absPath: string,
    recursive: boolean,
    visited: Set<string>,
    limit: FsLimiter,
    skipped: VaultWalkSkip[],
    depth: number,
    /** True once the walk is inside an explicitly requested internal folder. */
    insideInternal: boolean,
    signal?: AbortSignal,
    /**
     * The walk of what a recursive delete takes (`followLinks: false`): a
     * link is neither listed nor followed — the delete removes the link and
     * leaves its target —, and dot-named folders the vault's walk leaves out
     * (`.git`, `.obsidian`) are listed, because the delete takes them too.
     */
    takes = false
  ): Promise<VaultFileInfo[]> {
    signal?.throwIfAborted();
    if (visited.has(absPath)) {
      skipped.push({ path, reason: "cycle" });
      return [];
    }
    visited.add(absPath);

    if (depth > MAX_WALK_DEPTH) {
      skipped.push({ path, reason: "cycle" });
      return [];
    }

    // Identity guard. `visited` used to hold PATHS, and two different paths can
    // be the same directory: a venv's `lib64 -> lib` was walked twice, so every
    // note under it reached the index — and the sync queue — under two paths.
    // dev+ino name the directory itself, so whichever path arrives first wins
    // and the order of the walk stops mattering. This stat() REPLACES the
    // exists() that used to guard here (stat throws for a missing path, which is
    // what exists() was checking), so the identity costs no extra filesystem
    // call. dev/ino are null on Windows, where the path guard above and
    // MAX_WALK_DEPTH below remain the fallback.
    let dirStat: CheckedStat;
    try {
      dirStat = await limit.run(async () => { signal?.throwIfAborted(); return checkedStat(await this.rootId(), path); });
    } catch {
      signal?.throwIfAborted();
      skipped.push({ path, reason: "unreadable" });
      return [];
    }
    if (dirStat.dev != null && dirStat.ino != null) {
      const identity = `id:${dirStat.dev}:${dirStat.ino}`;
      if (visited.has(identity)) {
        skipped.push({ path, reason: "cycle" });
        return [];
      }
      visited.add(identity);
    }

    let entries: CheckedDirEntry[];
    try {
      const snapshot = await limit.run(async () => { signal?.throwIfAborted(); return checkedReadDirectory(await this.rootId(), path); });
      if (snapshot === null) throw new VaultFileNotFoundError(path);
      entries = snapshot;
    } catch {
      // Permission denied, offline network share, torn-down mount: report it
      // instead of returning an empty folder that looks legitimately empty.
      signal?.throwIfAborted();
      skipped.push({ path, reason: "unreadable" });
      return [];
    }

    signal?.throwIfAborted();
    // Filter valid entries. Symlinks/junctions are FOLLOWED (P1e) — a cloud or
    // network folder mounted into the vault used to be dropped here, so its
    // notes never reached the index and no restart could fix that. Exclusions
    // now use the shared internal-path semantics, so a user's own dot-file
    // (`.env-notes.md`) stays visible while `.git`/`.obsidian`/… stay out.
    const validEntries = entries.filter(e => {
      const name = e.name;
      if (!name) return false;
      const childPath = path ? `${path}/${name}` : name;
      if (takes && e.isSymlink) return false;
      if (!takes && !insideInternal && isInternalPath(childPath)) return false;
      if (e.unreadable) {
        // ONE entry the walk cannot use (issue 110, E8): it is reported and
        // protected on its own. The whole folder used to count as unreadable,
        // and the index then refused every deletion under it.
        skipped.push({ path: childPath, reason: "unreadable" });
        return false;
      }
      return true;
    });

    const separator = absPath.includes('\\') ? '\\' : '/';
    const basePath = absPath.endsWith(separator) ? absPath : absPath + separator;

    // Stat the files of this folder CONCURRENTLY (bounded by the shared limiter).
    // The stats used to run strictly one after another — on a network drive that
    // was the dominant vault-load cost. Directories carry no stat (mtime/size are
    // unused for them). Order is preserved via Promise.all over validEntries.
    //
    // Stat every file (not just .md): attachments need a real mtime/size too, or
    // the indexer's mtime-based change detection treats them as changed every
    // pass and re-reads + re-hashes them. A stat() is far cheaper than that.
    //
    // readDir's `isDirectory` doesn't follow symlinks; stat()'s does, and must
    // win — otherwise a symlinked directory (e.g. a venv's `lib64 -> lib`) is
    // walked as a "file" and readTextFile crashes on it with EISDIR.
    type ResolvedEntry = VaultFileInfo & { absPath: string };
    const inspected: Array<ResolvedEntry | null> = await Promise.all(
      validEntries.map((entry) => {
        const relativeChildPath = path ? `${path}/${entry.name}` : entry.name!;
        const childAbsPath = basePath + entry.name;
        if (entry.isDirectory) {
          return Promise.resolve<ResolvedEntry>({
            name: entry.name!, path: relativeChildPath, absPath: childAbsPath, isDirectory: true,
            mtime: Date.now(), ctime: undefined, size: 0,
          });
        }
        if (!entry.isSymlink && entry.metadata?.mtime != null) {
          return Promise.resolve<ResolvedEntry>({
            name: entry.name, path: relativeChildPath, absPath: childAbsPath, isDirectory: false,
            mtime: entry.metadata.mtime, ctime: entry.metadata.ctime ?? undefined, size: entry.metadata.size,
          });
        }
        return limit.run(async () => {
          try {
            signal?.throwIfAborted();
            const entryStat = await checkedStat(await this.rootId(), relativeChildPath);
            const isDirectory = entryStat.isDirectory;
            const mtime = entryStat.mtime || Date.now();
            const ctime = isDirectory ? undefined : entryStat.birthtime || undefined;
            const size = isDirectory ? 0 : entryStat.size;
            return { name: entry.name!, path: relativeChildPath, absPath: childAbsPath, isDirectory, mtime, ctime, size };
          } catch {
            signal?.throwIfAborted();
            skipped.push({ path: relativeChildPath, reason: "unreadable" });
            return null;
          }
        });
      })
    );

    const resolved = inspected.filter((entry): entry is ResolvedEntry => entry !== null);
    const results: VaultFileInfo[] = resolved.map(({ absPath: _absPath, ...info }) => info);

    // Recurse into subdirectories concurrently too; the shared limiter keeps the
    // total in-flight FS calls across the whole tree at LIST_CONCURRENCY. No call
    // holds a slot while awaiting children, so there is no deadlock. `visited`
    // guards symlink loops (the check+add is synchronous, before the first await).
    // Filtered on the resolved isDirectory so a symlinked directory is descended into.
    if (recursive) {
      const childLists = await Promise.all(
        resolved
          .filter((e) => e.isDirectory)
          .map((entry) =>
            this._listDirInternal(entry.path, entry.absPath, true, visited, limit, skipped, depth + 1, insideInternal, signal, takes)
          )
      );
      for (const cl of childLists) results.push(...cl);
    }

    return results;
  }

  async listDir(path: string = "", recursive: boolean = false, options?: { signal?: AbortSignal }): Promise<VaultFileInfo[]> {
    return (await this.listDirReport(path, recursive, options)).files;
  }

  /**
   * Whether this host has the native walk. Unknown until the first listing;
   * false for a host that answers the command with nothing (the browser
   * fixtures and the E2E mock) — the walker above stays in charge there.
   */
  private nativeWalk: boolean | null = null;

  /**
   * The whole listing in ONE native call (issue 122, vault_walk.rs). The
   * walker above costs two IPC round-trips per folder, each resolved on the
   * thread that also handles typing; a vault with a few thousand folders kept
   * that thread busy for the length of the walk. The native walk follows the
   * same rules — links followed, loops cut and reported, internal folders not
   * entered, unreadable entries named — and takes the internal-path rules
   * from here, so there is one list. Returns null when the walker above must
   * do the work: no native command on this host, or a call that failed.
   */
  private async walkNative(
    raw: string, recursive: boolean, insideInternal: boolean, signal?: AbortSignal,
  ): Promise<{ found: VaultFileInfo[]; skipped: VaultWalkSkip[] } | null> {
    if (this.nativeWalk === false) return null;
    signal?.throwIfAborted();
    const rootId = await this.rootId();
    const walkId = nextWalkId();
    // A walk on a share that stopped answering must not hold a closing vault.
    const cancel = () => void invoke("vault_walk_cancel", { walkId }).catch(() => {});
    signal?.addEventListener("abort", cancel, { once: true });
    let value: unknown;
    try {
      value = await invoke<unknown>("vault_walk", { rootId, relPath: raw, recursive, insideInternal, rules: INTERNAL_PATH_RULES, walkId });
    } catch (e) {
      signal?.throwIfAborted();
      console.warn("[TauriVaultAdapter] native walk failed; walking from the frontend instead", e);
      return null;
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
    signal?.throwIfAborted();
    if (value == null) {
      this.nativeWalk = false;
      return null;
    }
    const parsed = await parseNativeWalk(value);
    if (!parsed) {
      console.warn("[TauriVaultAdapter] native walk answered in an unknown shape; walking from the frontend instead");
      return null;
    }
    this.nativeWalk = true;
    return parsed;
  }

  async listDirReport(path: string = "", recursive: boolean = false, options?: VaultWalkOptions): Promise<VaultListing> {
    // The vault's walk follows links (#72) and lists dot-named entries that
    // are not internal; it cannot leave dot-named entries out, and nothing
    // asks it to. Asked not to follow links, it is the walk of what a
    // recursive delete takes: the snapshot of every file of a folder before
    // it is deleted for good where the trash refused it (D1) — links left
    // out, `.git` and the like listed. The native walk knows only the vault's
    // rules, so the walker here does that one.
    if (options?.dotEntries === false) throw new Error("The desktop's folder walk lists dot-named entries; it cannot leave them out");
    const takes = options?.followLinks === false;
    const raw = path ? await this.realPath(path) : "";
    const absPath = await this.getAbsolutePath(raw);
    // The internal-path filter hides `.plainva`, `.git`, … from a walk over the
    // VAULT. It must not fire when the caller deliberately walks INSIDE such a
    // folder — the version history lists `.plainva/backups/...` and would come
    // back empty. Asking for an internal path is an explicit request for it.
    const insideInternal = isInternalPath(path);
    const native = takes ? null : await this.walkNative(raw, recursive, insideInternal, options?.signal);
    const skipped: VaultWalkSkip[] = native ? native.skipped : [];
    const found = native ? native.found : await this._listDirInternal(
      raw, absPath, recursive, new Set<string>(), createLimiter(LIST_CONCURRENCY), skipped, 0,
      insideInternal, options?.signal, takes
    );
    // Stored spellings become identities (ADR 0016), the walk's skip list too.
    const anchor = { raw, identity: raw ? this.spellings.identityOfStored(raw) : "" };
    const ids = this.spellings.observe([...found.map((f) => f.path), ...skipped.map((s) => s.path)], anchor);
    const files = found.map((f) => {
      const id = ids.get(f.path);
      return id === undefined || id === f.path ? f : { ...f, path: id, name: id.slice(id.lastIndexOf("/") + 1) };
    });
    return { files, skipped: skipped.map((s) => ({ ...s, path: ids.get(s.path) ?? (s.path === raw ? path : this.spellings.identityOfStored(s.path)) })) };
  }

  async createDir(path: string): Promise<void> {
    const raw = await this.realPath(path);
    await this.getAbsolutePath(raw);
    await checkedMkdir(await this.rootId(), raw);
  }

  /**
   * The vault watcher (issue 110, E8): the app's own native command on
   * `notify`, without the fs plugin's debouncer — which, on macOS, lost the
   * old side of a rename and swallowed watcher errors. Every path of every
   * event arrives here; errors do too. Debouncing stays in VaultContext.
   */
  async watch(callback: (events: import("@plainva/core").WatchEvent[]) => void): Promise<() => void> {
    try {
      const rootId = await this.rootId();
      // Event paths start with the directory the native side actually
      // watches — canonical, which is not always the path the vault was
      // opened with. Both are tried; the canonical one is known once started.
      let roots = [this.rootPath];
      const channel = new Channel<NativeWatchChange[]>();
      channel.onmessage = (batch) => {
        const mapped = mapNativeWatchBatch(Array.isArray(batch) ? batch : [], roots);
        const errors = mapped.errors;
        // Stored spellings become identities (ADR 0016); a remembered spelling
        // under a changed path may be stale now.
        const events = mapped.events.map((event) => {
          if (event.path === WATCH_RESCAN_MARKER) {
            this.spellings.clear();
            return event;
          }
          const identity = this.spellings.identityOfStored(event.path);
          this.spellings.forget(identity);
          return identity === event.path ? event : { ...event, path: identity };
        });
        for (const message of errors) {
          // Never swallowed: an error can mean lost events. The rescan the
          // batch carries repairs the index; the diagnostics keep the reason.
          console.warn("[TauriVaultAdapter] watcher error:", message);
          logDiagnostic("vault", `watcher error: ${message} — reconciling the vault`);
        }
        if (events.length > 0) callback(events);
      };
      const started = await invoke<{ id?: unknown; root?: unknown } | null>("vault_watch_start", { rootId, onEvent: channel });
      if (!started || typeof started.id !== "number") {
        // Only a host without the native command answers like this (the
        // browser fixtures). There is nothing to stop.
        console.warn("[TauriVaultAdapter] no native watcher available; relying on the refresh net");
        return () => {};
      }
      if (typeof started.root === "string" && started.root) roots = [started.root, this.rootPath];
      const id = started.id;
      return () => {
        void invoke("vault_watch_stop", { id }).catch((e) => console.warn("[TauriVaultAdapter] stopping the watcher failed", e));
      };
    } catch (err: any) {
      console.error("Tauri watch failed to start:", err);
      throw err;
    }
  }
}

let walkSequence = 0;
/** Ids for cancellable native walks; unique within this window's lifetime. */
function nextWalkId(): number {
  walkSequence = (walkSequence + 1) % 0x7fffffff;
  return walkSequence;
}

const isSafeCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/**
 * Validates and unpacks the native walk's answer (vault_walk.rs): entries as
 * `[path, isDirectory, mtimeMs, ctimeMs | null, size]` tuples, skips as
 * `{ path, reason }`. Anything else is not a listing — null, and the caller
 * walks from the frontend: a listing that cannot be trusted completely is not
 * used at all, because what is missing from it would read as deleted.
 * Unpacking tens of thousands of entries lets go of the thread as it goes.
 */
export async function parseNativeWalk(value: unknown): Promise<{ found: VaultFileInfo[]; skipped: VaultWalkSkip[] } | null> {
  const v = value as { entries?: unknown; skipped?: unknown } | null;
  if (!v || !Array.isArray(v.entries) || !Array.isArray(v.skipped)) return null;
  const pause = createYielder();
  const now = Date.now();
  const found: VaultFileInfo[] = [];
  for (const entry of v.entries as unknown[]) {
    const p = pause();
    if (p) await p;
    if (!Array.isArray(entry) || entry.length < 5) return null;
    const [path, isDirectory, mtime, ctime, size] = entry as [unknown, unknown, unknown, unknown, unknown];
    if (typeof path !== "string" || !path || typeof isDirectory !== "boolean" || !isSafeCount(mtime)
      || !(ctime === null || isSafeCount(ctime)) || !isSafeCount(size)) return null;
    const name = path.slice(path.lastIndexOf("/") + 1);
    if (!name) return null;
    // A folder carries no times; the frontend walker stamps it with "now" too.
    found.push(isDirectory
      ? { name, path, isDirectory: true, mtime: now, ctime: undefined, size: 0 }
      : { name, path, isDirectory: false, mtime, ctime: ctime ?? undefined, size });
  }
  const skipped: VaultWalkSkip[] = [];
  for (const skip of v.skipped as unknown[]) {
    const s = skip as { path?: unknown; reason?: unknown } | null;
    if (!s || typeof s.path !== "string" || (s.reason !== "cycle" && s.reason !== "unreadable")) return null;
    skipped.push({ path: s.path, reason: s.reason });
  }
  return { found, skipped };
}

/** One change as the native watcher reports it (src-tauri/src/vault_watch.rs). */
export interface NativeWatchChange {
  /** create | modify | remove | rename | any | rescan | error */
  kind: string;
  /** Absolute paths, exactly as the platform delivered them. */
  paths: string[];
  message?: string;
}

const WATCH_KINDS = new Set(["create", "modify", "remove", "rename", "any"]);

/**
 * Turns one native batch into vault-relative watch events. Every path is
 * kept — a rename that carries only its target (FSEvents) is a `rename` event
 * for that path, and its parent folder gets reconciled downstream. A path
 * outside every known root, a `rescan` notice and an error each become the
 * rescan marker: slower, never wrong.
 */
export function mapNativeWatchBatch(
  batch: NativeWatchChange[],
  roots: string[],
): { events: import("@plainva/core").WatchEvent[]; errors: string[] } {
  const events: import("@plainva/core").WatchEvent[] = [];
  const errors: string[] = [];
  const rescan = () => events.push({ path: WATCH_RESCAN_MARKER, type: "any" });
  for (const change of batch) {
    if (!change || typeof change.kind !== "string") continue;
    if (isAccessWatchEvent(change.kind)) continue;
    if (change.kind === "error") {
      errors.push(change.message || "unknown watcher error");
      rescan();
      continue;
    }
    if (change.kind === "rescan" || !WATCH_KINDS.has(change.kind)) {
      rescan();
      continue;
    }
    const type = change.kind as "create" | "modify" | "remove" | "rename" | "any";
    for (const p of Array.isArray(change.paths) ? change.paths : []) {
      if (typeof p !== "string") continue;
      let rel: string | null = null;
      for (const root of roots) {
        rel = relativizeWatchPath(root, p);
        if (rel !== null) break;
      }
      if (rel === null) {
        // Not attributable to this vault (unexpected casing, a mount point,
        // a truncated path). Enqueuing the raw absolute path would address a
        // row that does not exist — worse, it can read as "removed". Ask for
        // a full reconcile instead: slower, but never wrong.
        console.warn("[TauriVaultAdapter] watcher path outside the vault root, forcing a full reconcile:", p);
        rescan();
        continue;
      }
      events.push({ path: rel, type });
    }
  }
  return { events, errors };
}
