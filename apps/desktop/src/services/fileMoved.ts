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
  /** Where this change stands among the changes this window heard (`followNote`). */
  seq: number;
}

/** Says `change` to this window's editors, then to its tab strips. */
export function tellPathChange(vaultPath: string, change: PathChange): void {
  say(vaultPath, change, hear(vaultPath, change));
}

/**
 * Several changes told at once, in the order they landed (`pathChangeOrder.ts`
 * releases what it held): all are in the record before the first is said, so
 * an editor carrying its text for one follows the note through the ones after
 * it, and never into a name another note took meanwhile (first review of the
 * follow-up, after H1).
 */
export function tellPathChanges(vaultPath: string, changes: readonly PathChange[]): void {
  const seqs = changes.map((change) => hear(vaultPath, change));
  changes.forEach((change, i) => say(vaultPath, change, seqs[i]));
}

function say(vaultPath: string, change: PathChange, seq: number): void {
  const detail: PathChangeDetail = { vaultPath, change, claimed: new Set(), seq };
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
 * The changes this window heard of, in the order it heard them, the last
 * 512 (`HEARD_MAX`; issue #209). They answer one question only: where does THE NOTE that a
 * known change left at `path` live now? Never "what is this name called now":
 * a name is used again — a note moved away, another made or moved onto it —
 * and following the name led a carried text into another note (first review,
 * H1). So a note is followed only from the change that put it at `path`, only
 * by the changes heard after it, and a removal of it, another file arriving
 * on its name, or a record that no longer reaches back ends the trail: then
 * nothing is proven, and the caller does what it did before (refuses).
 *
 * Named limits (first review, H1 notes):
 * - A tab handed over between windows is followed from `capturedAt`, the
 *   source's clock on the same machine. If the system clock jumps back
 *   between taking the tab and a move (a time sync, waking from sleep), moves
 *   after it fall out of the trail: the target finds the old or an
 *   in-between name and refuses. It follows wrongly only when the jump comes
 *   together with another note at that name whose text is word for word what
 *   the tab's editor last saved (the identity check holds otherwise).
 * - The trail is only sound on changes heard in the order they landed. The
 *   owner window hears them so, synchronously from its chain. An auxiliary
 *   window hears them over the bus, where Tauri runs every emit as a task of
 *   its own and two can arrive swapped (second review, F8): it tells them in
 *   the order the owner numbered them (`pathChangeOrder.ts`), and a change
 *   that came too late or never leaves a gap (`hearGap`) no trail crosses.
 *   Where the trail still points wrongly (the clock, above), the identity
 *   check before any write catches it, except where the other note holds
 *   word for word what the editor last saved (two empty notes, two notes
 *   fresh from one template).
 * - The delay between a change and the moment the sending window heard it:
 *   a tab handed over is followed from `capturedAt`, and a change the source
 *   had not heard yet when it took the tab lies before that point. It is not
 *   followed; the target finds the old name gone and refuses.
 * - A move that rewrites the moved note's own text (a link to itself, an
 *   `index.md` renamed by its title) leaves a file that is no longer what the
 *   editor last saved. Renamed again before the carry wrote (A to B to C), the
 *   derived place C is refused: the text stays in the editor and the draft
 *   journal, no copy is made, and the next save finds the old place gone and
 *   looks for where the note went, as for a move outside Plainva; a place it
 *   offers carries the text with one click.
 */
/** A change this window heard; `change: null` is a gap, where the order of what it heard is not proven (second review, F8). */
export interface HeardChange { seq: number; at: number; vaultPath: string; change: PathChange | null }
const heard: HeardChange[] = [];
const HEARD_MAX = 512;
let lastSeq = 0;
/**
 * When this window began to hear (first review, H1 notes): a window that
 * loaded again knows nothing from before, and a point before this moment on
 * another window's clock is not proven by what it heard.
 */
const recordStart = Date.now();
export function hear(vaultPath: string, change: PathChange, at = Date.now()): number {
  heard.push({ seq: ++lastSeq, at, vaultPath, change });
  if (heard.length > HEARD_MAX) heard.splice(0, heard.length - HEARD_MAX);
  return lastSeq;
}
/**
 * A gap in the record of `vaultPath` (second review, F8): a change of the
 * owner came out of the order it landed in, or never came. No trail from a
 * point before it is proven.
 */
export function hearGap(vaultPath: string, at = Date.now()): void {
  heard.push({ seq: ++lastSeq, at, vaultPath, change: null });
  if (heard.length > HEARD_MAX) heard.splice(0, heard.length - HEARD_MAX);
}
/** The newest change this window heard; a later `followNote` from it applies what came after. */
export function heardSeq(): number {
  return lastSeq;
}

/** A point on this window's record: after the change numbered `seq`, or from the moment `at` (another window's clock, the same machine). */
export type HeardSince = { seq: number } | { at: number };

/** `followNote` on a given record (exported for the oracle test). */
export function followNoteIn(log: readonly HeardChange[], vaultPath: string, path: string, since: HeardSince, start = Number.NEGATIVE_INFINITY): string | null {
  const after = (entry: HeardChange) => ("seq" in since ? entry.seq > since.seq : entry.at >= since.at);
  // A point before this window heard anything: what came before is unknown.
  if ("at" in since && since.at < start) return null;
  // The record must reach back to the point: an older part trimmed away
  // could have held the note's removal.
  const first = log[0];
  // In `at` mode it must keep a change from before the point: changes of the
  // point's own millisecond may have been trimmed (second review, F9).
  if (first && ("seq" in since ? first.seq > since.seq + 1 : first.at >= since.at) && log.length >= HEARD_MAX) return null;
  let current = path;
  // The move that put the note where it is now. The same move told again
  // (the bus and the chain both say it, the sync says its own twice) is no
  // new event: a file cannot move onto the note's name again while the note
  // is there, without the note leaving first, which would have been heard.
  let brought: PathChange | null = "seq" in since ? log.find((entry) => entry.seq === since.seq && entry.vaultPath === vaultPath)?.change ?? null : null;
  const again = (change: PathChange) => brought !== null && brought.kind === "moved" && change.kind === "moved" && change.from === brought.from && change.to === brought.to;
  for (const entry of log) {
    if (entry.vaultPath !== vaultPath || !after(entry)) continue;
    // Past a gap, what this window heard is not proven to be in order (F8).
    if (entry.change === null) return null;
    if (again(entry.change)) continue;
    const next = pathAfter(current, entry.change);
    if (next === null) return null;
    if (typeof next === "string") { current = next; brought = entry.change; continue; }
    // Something else arrived at the note's place while the note was there by
    // all this window heard: the note left without a word to this window.
    if (entry.change.kind === "moved" && (entry.change.to === current || current.startsWith(`${entry.change.to}/`))) return null;
  }
  return current;
}

/** Where the note at `path` lives by the changes this window heard since `since`, or `null` when that is not proven. */
export function followNote(vaultPath: string, path: string, since: HeardSince): string | null {
  return followNoteIn(heard, vaultPath, path, since, recordStart);
}

/**
 * Moves whose journal entries the chain's port already took along
 * (`vaultChainPorts.ts`, first review F4). The same move also reports itself
 * as a file operation (`plainva-file-ops`, after its reindex), and the draft
 * journal used to be moved twice: A to B to A could see the second, late copy
 * of "A to B" overtake "B to A" and leave the entries under B. A file
 * operation relocates only a move the chain did not take — one per move told.
 */
const relocatedByChain: Array<{ vaultPath: string; from: string; to: string; at: number }> = [];
const RELOCATED_KEEP_MS = 60_000;

export function noteChainRelocated(vaultPath: string, from: string, to: string, at = Date.now()): void {
  relocatedByChain.push({ vaultPath, from, to, at });
  if (relocatedByChain.length > HEARD_MAX) relocatedByChain.splice(0, relocatedByChain.length - HEARD_MAX);
}

/** Whether the chain took this move along already; each told move answers yes once. */
export function takeChainRelocated(vaultPath: string, from: string, to: string, at = Date.now()): boolean {
  while (relocatedByChain.length && at - relocatedByChain[0].at > RELOCATED_KEEP_MS) relocatedByChain.shift();
  const index = relocatedByChain.findIndex((entry) => entry.vaultPath === vaultPath && entry.from === from && entry.to === to);
  if (index < 0) return false;
  relocatedByChain.splice(index, 1);
  return true;
}
