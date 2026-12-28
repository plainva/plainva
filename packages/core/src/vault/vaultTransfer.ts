import type { IVaultAdapter, VaultStorageReader } from "./IVaultAdapter.js";
import { isWorkspaceNamespacePath } from "../workspace/path.js";
import type { ISyncTarget } from "../sync/ISyncTarget.js";
import { sha256Hex } from "../workspace/encoding.js";

export interface TransferFile { path: string; bytes: Uint8Array; hash: string }
export interface TransferCollision { path: string; copyPath: string; local: TransferFile; remote: TransferFile }
export interface VaultTransferPlan {
  local: TransferFile[];
  remote: TransferFile[];
  collisions: TransferCollision[];
  files: TransferFile[];
  etags: Map<string, string>;
  targetFiles: TransferFile[];
  /** Source files the copy leaves behind (the starter content of a fresh vault); the source keeps them. */
  keptBack: TransferFile[];
}
const safePath = (path: string) => path.length > 0 && !path.startsWith("/") && !/[\\:]/.test(path) && ![...path].some(c => c.charCodeAt(0) < 32) && !path.split("/").some(p => !p || p === "." || p === "..");
const transferable = (path: string) => !(path === ".plainva" || path.startsWith(".plainva/") || isWorkspaceNamespacePath(path));

/** Fails closed when any directory cannot be read. Private vault metadata is
 * transferred through its own device-local stores, never as cloud file data. */
export async function readTransferFiles(adapter: VaultStorageReader): Promise<TransferFile[]> {
  const files: TransferFile[] = [];
  const seen = new Set<string>();
  const walk = async (path: string) => {
    const report = adapter.listDirReport ? await adapter.listDirReport(path, false) : null;
    if (report?.skipped.length) throw new Error("transfer_incomplete_inventory");
    const entries = report ? report.files : await adapter.listDir(path, false);
    for (const entry of entries) {
      const parent = entry.path.includes("/") ? entry.path.slice(0, entry.path.lastIndexOf("/")) : "";
      if (!safePath(entry.path) || parent !== path || seen.has(entry.path)) throw new Error("transfer_invalid_path");
      seen.add(entry.path);
      if (!transferable(entry.path)) continue;
      if (entry.isDirectory) await walk(entry.path);
      else { const bytes = await adapter.readBinaryFile(entry.path); files.push({ path: entry.path, bytes, hash: sha256Hex(bytes) }); }
    }
  };
  await walk("");
  return files;
}

/**
 * How many files a vault folder holds that a sync would upload as its own -
 * the files `readTransferFiles` takes, counted by their listing alone (no
 * file is read). For the question before a vault bound to a whole drive is
 * bound to a folder in it (review of 2026-12-28, F1). Unreadable directories
 * are counted as far as they list.
 */
export async function countTransferableFiles(adapter: VaultStorageReader): Promise<number> {
  let count = 0;
  const walk = async (path: string): Promise<void> => {
    const report = adapter.listDirReport ? await adapter.listDirReport(path, false) : null;
    const entries = report ? report.files : await adapter.listDir(path, false);
    for (const entry of entries) {
      if (!transferable(entry.path)) continue;
      if (entry.isDirectory) await walk(entry.path);
      else count += 1;
    }
  };
  await walk("");
  return count;
}

/**
 * Read-only preview. The caller must review every collision before commit.
 *
 * With a `remote`, every file of the cloud folder is read here, one after the
 * other, and `onProgress` says how far it got. Without one (`null`) only the
 * source and the destination are read: a new vault on an existing cloud folder
 * takes that folder's files through its sync - in the background, resumable,
 * one unreadable file skipped instead of stopping everything - and the copy
 * carries what is local (device finding 2026-10-27).
 */
export async function planVaultTransfer(
  source: VaultStorageReader,
  remote: ISyncTarget | null,
  target?: IVaultAdapter,
  onProgress?: (done: number, total: number) => void,
  /** Source files that stay where they are (review 2026-10-27: a fresh vault's starter notes). */
  keepBack?: (file: TransferFile) => boolean,
): Promise<VaultTransferPlan> {
  const listing = remote ? await remote.pull() : { etagMap: new Map<string, string>(), needsFullListing: false };
  if (listing.needsFullListing) throw new Error("transfer_incomplete_inventory");
  const keptBack: TransferFile[] = [];
  const local = (await readTransferFiles(source)).filter((file) => {
    if (!keepBack?.(file)) return true;
    keptBack.push(file);
    return false;
  });
  const targetFiles = target ? await readTransferFiles(target) : [];
  const remoteFiles: TransferFile[] = [];
  const toRead = [...listing.etagMap.keys()].filter((path) => transferable(path));
  onProgress?.(0, toRead.length);
  for (const path of listing.etagMap.keys()) {
    if (!safePath(path)) throw new Error("transfer_invalid_path");
    if (!transferable(path)) continue;
    const bytes = await remote!.download(path);
    if (bytes === null) throw new Error("transfer_source_changed");
    remoteFiles.push({ path, bytes, hash: sha256Hex(bytes) });
    onProgress?.(remoteFiles.length, toRead.length);
  }
  const files = new Map(remoteFiles.map(file => [file.path, file]));
  const allLocal = [...targetFiles, ...local];
  const reserved = new Set([...files.keys(), ...allLocal.map(f => f.path)]);
  const collisions: TransferCollision[] = [];
  for (const file of allLocal) {
    const other = files.get(file.path);
    if (!other) { files.set(file.path, file); continue; }
    if (other.hash === file.hash) continue;
    const dot = file.path.lastIndexOf(".");
    const split = dot > file.path.lastIndexOf("/") ? dot : file.path.length;
    const copyPath = `${file.path.slice(0, split)} — ${file.hash}${file.path.slice(split)}`;
    const occupied = files.get(copyPath) ?? allLocal.find(f => f.path === copyPath);
    if (reserved.has(copyPath) && occupied?.hash !== file.hash) throw new Error("transfer_destination_changed");
    reserved.add(copyPath);
    files.set(copyPath, { ...file, path: copyPath });
    collisions.push({ path: file.path, copyPath, local: file, remote: other });
  }
  // Mobile and desktop may differ in case/Unicode filesystem behaviour. A
  // path that aliases another path must never overwrite it during transfer.
  const portable = new Map<string, string>();
  for (const path of files.keys()) {
    const key = path.normalize("NFC").toLowerCase();
    const previous = portable.get(key);
    if (previous && previous !== path) throw new Error("transfer_invalid_path");
    portable.set(key, path);
  }
  for (const key of portable.keys()) {
    let parent = key;
    while (parent.includes("/")) {
      parent = parent.slice(0, parent.lastIndexOf("/"));
      if (portable.has(parent)) throw new Error("transfer_invalid_path");
    }
  }
  return { local, remote: remoteFiles, files: [...files.values()], collisions, etags: listing.etagMap, targetFiles, keptBack };
}

/** Revalidate the displayed snapshot; never replace a pre-existing destination
 * with different bytes. A retry reuses identical files after an interruption. */
export async function commitVaultTransfer(plan: VaultTransferPlan, source: VaultStorageReader, target: IVaultAdapter, remote: ISyncTarget | null): Promise<void> {
  if (remote) {
    const listing = await remote.pull();
    if (listing.needsFullListing || listing.etagMap.size !== plan.etags.size || [...plan.etags].some(([p, tag]) => listing.etagMap.get(p) !== tag)) throw new Error("transfer_source_changed");
  }
  const left = new Set(plan.keptBack.map((file) => file.path));
  const latest = (await readTransferFiles(source)).filter((file) => !left.has(file.path));
  if (latest.length !== plan.local.length || latest.some(f => plan.local.find(p => p.path === f.path)?.hash !== f.hash)) throw new Error("transfer_source_changed");
  // Check every destination before the first write; protect existing local edits.
  const before = new Map(plan.targetFiles.map(f => [f.path, f.hash]));
  for (const f of plan.targetFiles) if (!await target.exists(f.path) || sha256Hex(await target.readBinaryFile(f.path)) !== f.hash) throw new Error("transfer_destination_changed");
  for (const f of plan.files) if (await target.exists(f.path)) {
    const hash = sha256Hex(await target.readBinaryFile(f.path));
    if (hash !== f.hash && hash !== before.get(f.path)) throw new Error("transfer_destination_changed");
  }
  // Copies first, originals last: an interruption always leaves every version.
  const ordered = [...plan.files].sort((a, b) => Number(before.has(a.path)) - Number(before.has(b.path)));
  for (const f of ordered) {
    if (await target.exists(f.path)) {
      const hash = sha256Hex(await target.readBinaryFile(f.path));
      if (hash !== f.hash) {
        if (hash !== before.get(f.path)) throw new Error("transfer_destination_changed");
        const preserved = plan.files.find(copy => copy.path !== f.path && copy.hash === hash);
        if (!preserved || !await target.exists(preserved.path) || sha256Hex(await target.readBinaryFile(preserved.path)) !== hash) throw new Error("transfer_copy_missing");
        await target.writeBinaryFile(f.path, f.bytes);
      }
    } else await target.writeBinaryFile(f.path, f.bytes);
    if (sha256Hex(await target.readBinaryFile(f.path)) !== f.hash) throw new Error("transfer_storage_failed");
  }
}
