/**
 * Told for every move or rename that landed through the vault's chain
 * (`mobileChainPorts`, issue 209), and by the sync for its own: the sync moved a file on this phone (third review 2026-10-27): the content of
 * a file the provider refused for good went to a copy that goes up. The note
 * open on `from` switches to `to` at once - carrying what it has not saved
 * yet - instead of finding the file gone at its next save.
 */
export const FILE_MOVED_EVENT = "m-file-moved";

export interface FileMovedDetail {
  from: string;
  to: string;
  vaultId: string;
}

/** Where `path` lives after `from` moved to `to` — a folder's move takes its notes along — or null. */
export function movedPathOf(path: string, from: string, to: string): string | null {
  if (path === from) return to;
  if (path.startsWith(`${from}/`)) return to + path.slice(from.length);
  return null;
}

/**
 * Told for every removal that landed through the vault's chain (issue 209,
 * first review F3), whoever asked for it — the note's own menu, a list, a
 * folder with the note in it, the assistant, the sync. The note screen open
 * on it, or on a note in the removed folder, keeps what it has not saved and
 * says the note is gone; only "Save here again" writes it back.
 */
export const FILE_REMOVED_EVENT = "m-file-removed";

export interface FileRemovedDetail {
  path: string;
  vaultId: string;
}

/** Whether `path` went with the removal of `removed` (itself, or a folder above it). */
export function removedWith(path: string, removed: string): boolean {
  return path === removed || path.startsWith(`${removed}/`);
}
