/**
 * The sync moved a file on this device (third review 2026-10-27): the content
 * of a file the provider refused for good went to a copy that goes up. The
 * editor open on `from` switches to `to` at once - carrying what it has not
 * saved yet - instead of finding the file gone at its next save.
 */
export const FILE_MOVED_EVENT = "plainva-file-moved";

export interface FileMovedDetail {
  from: string;
  to: string;
  vaultPath: string;
}

/**
 * Plainva moved a note in a place that has no tabs of its own to retarget —
 * the overview manager's adoption (Sammelplan § 3.135 Nr. 1). The window's
 * tabs follow the note, as after a rename in the file tree.
 */
export const PATH_RENAMED_EVENT = "plainva-path-renamed";

/** Says that `from` is now `to`, for the tabs of this window. */
export function announcePathRenamed(detail: FileMovedDetail): void {
  window.dispatchEvent(new CustomEvent(PATH_RENAMED_EVENT, { detail }));
}

/**
 * A move, rename or removal that landed in the vault, whoever asked for it and
 * in whichever window (issue #209): the owner's chain tells it
 * (`VaultChainPorts.onPathChanged`), and every window on the vault hears it —
 * the owner on its own, the others over the bus. Until then a rename reached
 * the one surface that asked for it: a second window's tab stayed on the old
 * path, its next save was refused, and "Return to main window" failed.
 *
 * Told in two steps, on one detail object. First the editors: one that holds
 * unsaved text on an affected path, or that has no tab to retarget, takes the
 * change on itself (`claim`), carries its text to the new place and follows.
 * Then the window's tab strips: every other tab follows, a removed path's tab
 * closes — except the ones an editor claimed, which it retargets itself once
 * its text has landed.
 */
export const PATH_CHANGE_EDITORS_EVENT = "plainva-path-change-editors";
export const PATH_CHANGE_TABS_EVENT = "plainva-path-change-tabs";

export type PathChange = { kind: "moved"; from: string; to: string } | { kind: "removed"; path: string };

export interface PathChangeDetail {
  vaultPath: string;
  change: PathChange;
  /** Paths an editor of this window took on itself; the tab strips leave them alone. */
  claimed: Set<string>;
}

/** Says `change` to this window's editors, then to its tab strips. */
export function tellPathChange(vaultPath: string, change: PathChange): void {
  if (change.kind === "moved") rememberMove(vaultPath, change.from, change.to);
  const detail: PathChangeDetail = { vaultPath, change, claimed: new Set() };
  window.dispatchEvent(new CustomEvent(PATH_CHANGE_EDITORS_EVENT, { detail }));
  window.dispatchEvent(new CustomEvent(PATH_CHANGE_TABS_EVENT, { detail }));
}

/** Where `path` lives after `change`, `null` when it is removed, `undefined` when the change does not touch it. */
export function pathAfter(path: string, change: PathChange): string | null | undefined {
  if (change.kind === "removed") return path === change.path || path.startsWith(`${change.path}/`) ? null : undefined;
  if (path === change.from) return change.to;
  if (path.startsWith(`${change.from}/`)) return change.to + path.slice(change.from.length);
  return undefined;
}

/**
 * Paths an editor of this window is carrying its unsaved text away from right
 * now. A tab on one of them is not retargeted under the editor — it would
 * unmount it mid-write — not even by the rename that asked for the move; the
 * editor retargets it once the text has landed.
 */
const carrying = new Set<string>();
export function holdWhileCarrying(path: string): () => void {
  carrying.add(path);
  return () => { carrying.delete(path); };
}
export function isCarrying(path: string): boolean {
  return carrying.has(path);
}

/**
 * The moves this window heard of, newest last, a bounded few: what a path
 * named a moment ago is called now (issue #209). A tab handed to the main
 * window names its path as it was when the hand-over began; a rename on the
 * way must not make the hand-over fail. Asked only for a path that is no
 * longer there — a new file at the old name is that file, not the moved one.
 */
const heardMoves: Array<{ vaultPath: string; from: string; to: string }> = [];
const HEARD_MOVES_MAX = 256;
export function rememberMove(vaultPath: string, from: string, to: string): void {
  heardMoves.push({ vaultPath, from, to });
  if (heardMoves.length > HEARD_MOVES_MAX) heardMoves.splice(0, heardMoves.length - HEARD_MOVES_MAX);
}
/**
 * Where `path` went by the moves heard, or `path` itself when none touched it.
 * The newest move of the path counts, then every one after it: a name used
 * twice (moved away, made again, moved again) resolves to where it went last.
 */
export function currentPathOf(vaultPath: string, path: string): string {
  let start = -1;
  let current = path;
  for (let i = heardMoves.length - 1; i >= 0; i--) {
    const move = heardMoves[i];
    if (move.vaultPath !== vaultPath) continue;
    const next = pathAfter(path, { kind: "moved", from: move.from, to: move.to });
    if (typeof next === "string") { start = i; current = next; break; }
  }
  if (start < 0) return path;
  for (const move of heardMoves.slice(start + 1)) {
    if (move.vaultPath !== vaultPath) continue;
    const next = pathAfter(current, { kind: "moved", from: move.from, to: move.to });
    if (typeof next === "string") current = next;
  }
  return current;
}
