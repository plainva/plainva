import { dirtyStore } from "./dirtyStore";
import { saveLeftNotesNow } from "./leftNoteSaves";
import { pendingWritePaths, waitForPendingWrites } from "./pendingWrites";

/** A window-local request. Each matching editor joins before dispatch returns. */
export interface SaveFlushRequest {
  path: string;
  vaultPath?: string;
  /** Asked before a deletion: an editor whose file is gone (its card is up) does not join. */
  forDeletion?: boolean;
  waitUntil(write: Promise<void>): void;
}

/**
 * Waits for actual editor saves, including writes from an unmounted editor.
 * No listener means no open buffer; a slow or failed write is never converted
 * into a successful timeout. Multiple panes must all finish before a restore.
 */
export async function requestSaveFlush(path: string, vaultPath?: string, forDeletion = false): Promise<void> {
  const writes: Promise<void>[] = [];
  const detail: SaveFlushRequest = { path, vaultPath, forDeletion, waitUntil: (write) => { writes.push(write); } };
  window.dispatchEvent(new CustomEvent("plainva-flush-pending-save", { detail }));
  writes.push(waitForPendingWrites(path, vaultPath));
  const results = await Promise.allSettled(writes);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") throw failure.reason;
}

const under = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/**
 * Before a deletion made in this window (the tree, the cascade, a duplicate
 * task): every open note at or below `root` that holds unsaved text is saved
 * first, so the deletion keeps its last text where a deleted note comes back
 * from (its snapshot and the trash) and its tab can close (issue #209,
 * maintainer 2026-12-21: "save first"). Throws when a save fails: then
 * nothing is deleted, and the caller says the item is still there.
 */
export async function saveBeforeDeleting(root: string, vaultPath?: string): Promise<void> {
  const paths = new Set<string>([...dirtyStore.get()].filter((path) => under(path, root)));
  if (vaultPath) for (const path of pendingWritePaths(vaultPath)) if (under(path, root)) paths.add(path);
  for (const path of paths) await requestSaveFlush(path, vaultPath, true);
  // A note an editor left with a failed save: tried once now, awaited.
  if (vaultPath) await saveLeftNotesNow(vaultPath, root);
}
