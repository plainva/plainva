import { IVaultAdapter, VaultFileInfo, VaultListing, VaultWalkSkip, vaultFolderIsThere, type IndexReadRequest } from "./IVaultAdapter.js";
import { createReadAhead } from "./readAhead.js";
import { BatchStatement, IDatabaseAdapter, SqlStatements } from "../db/IDatabaseAdapter.js";
import { hasAppleDoubleHeader, isAppleDoubleCompanion, isAppleDoubleName } from "./systemJunk.js";
import { isInternalPath, isInternalSegment, isHiddenPath, visiblePathSql, INTERNAL_PATH_RULES, type InternalPathRules, contentPathRefusal, contentPathIsReal, checkedContentPath, foldSegment, isWindowsDeviceSegment, isShortNameAlias } from "./internalPath.js";
import { createYielder } from "./yielder.js";
import { readsCalledOffBy, writesRefusedAfter } from "./indexerCalledOff.js";
import { trimChars } from "../textScan.js";
import { runStatementsAtomic } from "../db/batch.js";
import { escapeLikePrefix } from "../db/likeEscape.js";
import { SyncStateRepository, SyncState } from "./SyncStateRepository.js";
import { parseMarkdownAst } from "../markdown-parser.js";
import { extractFrontmatterLinks, extractLinksAndTags } from "../ast-scanner.js";
import { extractFrontmatter } from "../metadata-extractor.js";
import { isTextFile } from "../sync/fileType.js";
import { contentSha256Of, isMarkerTakenWithoutMark, readLocalText, type LocalText } from "./localText.js";
import { decodeIndexedProperty, encodeIndexedProperty } from "./indexedProperty.js";
import { holdsTemplateToken } from "../templateTokens.js";
import { indexedRowStamp, type IndexedRowStamp } from "./indexedRowStamp.js";
import { segmentedIndexText } from "./spacelessText.js";
import { fullTextRowOf, INSERT_FULL_TEXT_ROW } from "../db/fullTextRows.js";
import { fillNoteTasks, noteTasksStatement } from "../db/noteTasks.js";
import { fillNoteUnread, noteUnreadStatement } from "../db/noteUnread.js";
import { budgetReadingFailed } from "../inlineParseBudget.js";
import { INDEX_REMOVED_TABLE } from "../sync/owedToRemote.js";
import { indexChangeMark, indexChangedSince, noteIndexChange, trimIndexChanges } from "../db/indexChanges.js";

/** U+0000, built here so that no source line has to carry the character. */
const NUL = String.fromCharCode(0);

/**
 * Minimal write sink. The cold full-scan (indexVaultFull) records its pure-write
 * statements into a buffer and flushes them as ONE atomic batch instead of issuing
 * one IPC execute() per row; every other path writes through the handle of its
 * transaction (`IDatabaseAdapter.transaction`, D3). A stray execute during the
 * scan's event-loop yields is NOT captured — only the bulk helpers that receive
 * the sink are redirected.
 */
type SqlWriter = { execute(query: string, params?: unknown[]): Promise<void> };
async function sha256Hash(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  const hashBuffer = await globalThis.crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
}


// The internal-path rules live in internalPath.ts (as data, shared with the
// native vault walk); re-exported so the many existing importers keep their path.
export { isInternalPath, isInternalSegment, isHiddenPath, visiblePathSql, INTERNAL_PATH_RULES, type InternalPathRules, contentPathRefusal, contentPathIsReal, checkedContentPath, foldSegment, isWindowsDeviceSegment, isShortNameAlias };

/** Re-exported so the many existing importers keep their path. */
export { escapeLikePrefix };

/**
 * What a full re-index actually did. Returned by `indexVaultFull` so the host can
 * tell the user whether the scan saw their file at all — previously the pass was
 * silent and a failed/blind scan was indistinguishable from "nothing changed".
 */
export interface IndexScanReport {
  /** Files indexed that had no row before. */
  added: number;
  /** Files re-indexed because their mtime differed from the indexed one. */
  changed: number;
  /** Indexed files that are gone from disk and were de-indexed. */
  removed: number;
  /**
   * Entries the directory walk left out, with reasons (empty when the adapter
   * cannot report them), and the files the scan could not read and left out
   * (reason `unreadable`, issue #125).
   */
  skipped: VaultWalkSkip[];
  /** Wall-clock duration of the pass in milliseconds. */
  durationMs: number;
  /** Files the walk saw on disk (after the internal-path filter). */
  walked: number;
  /**
   * The set of folders on disk differs from what the previous full scan of
   * this indexer saw — the one thing the tree draws from the disk rather than
   * from the index. True on the first scan: with nothing to compare against,
   * unknown counts as changed.
   * Together with the three counts this tells a host whether anything needs
   * reloading at all (issue #122: an unchanged scan must reload nothing).
   */
  foldersChanged: boolean;
}

/** True when a full scan left the index and the folder list exactly as they were. */
export function scanChangedNothing(report: IndexScanReport): boolean {
  return report.added === 0 && report.changed === 0 && report.removed === 0 && !report.foldersChanged;
}

/**
 * What a host learns about every full scan (issue #122). A full scan is the
 * expensive path, and until this existed it left no trace: a user whose typing
 * stalled could not show us that a scan ran, let alone why. `trigger` is a
 * short token chosen by the caller of `indexVaultFull` — never a path.
 */
export interface FullScanInfo extends IndexScanReport {
  trigger: string;
}

/**
 * One diagnostics line for a full scan — counts and a duration only, no file
 * names, no paths, no vault name. Shared so both shells write the same line.
 */
export function formatFullScan(info: FullScanInfo): string {
  const outcome = scanChangedNothing(info)
    ? "nothing changed"
    : `${info.added} added, ${info.changed} changed, ${info.removed} removed, folders ${info.foldersChanged ? "changed" : "unchanged"}`;
  const skipped = info.skipped.length > 0 ? `, ${info.skipped.length} skipped` : "";
  return `full scan (${info.trigger}): ${info.walked} files walked in ${Math.round(info.durationMs)} ms — ${outcome}${skipped}`;
}

/**
 * A full scan that did not get through (issue #125): what set it off and what
 * stopped it. The index keeps what the scan wrote before it stopped; until the
 * host was told, nobody learned of it — on the phone, the whole index went
 * with a scan that threw at the start of the app.
 */
export interface FullScanFailure {
  trigger: string;
  error: unknown;
}

/** The diagnostics line for a failed full scan — the kind of error only, never its message (it may name a file). */
export function formatFullScanFailure(info: FullScanFailure): string {
  const error = info.error as { code?: unknown; name?: unknown } | null | undefined;
  const kind = typeof error?.code === "string" && error.code
    ? error.code
    : typeof error?.name === "string" && error.name ? error.name : typeof info.error;
  return `full scan (${info.trigger}) failed: ${kind}`;
}

/** What `reconcileFolder` did (issue #110, E8). */
export interface FolderReconcileReport {
  /** Files (re)indexed because they were new or their mtime moved. */
  indexed: string[];
  /** Indexed files that are gone from disk (or became excluded) and left the index. */
  removed: string[];
  /** Entries the walk left out, and files the re-read could not read (issue #125); nothing under them was removed. */
  skipped: VaultWalkSkip[];
  /**
   * A subfolder that held indexed files is gone. The folder list the tree
   * draws from the disk changed, which a file-only refresh does not redraw.
   */
  foldersRemoved: boolean;
  /**
   * The folders found here differ from what the last full scan knew at this
   * place: a subfolder appeared or went, indexed files or not. An EMPTY folder
   * deleted outside the app leaves no file event behind — this is how its
   * disappearance reaches the tree (issue #122). False while no full scan has
   * run yet: there is nothing to compare with, and the scan itself reports.
   */
  foldersChanged?: boolean;
}

export interface VaultIndexerOptions {
  /**
   * Which notes are templates, by the shell's settings (the templates folder,
   * every template a setting names): a template's title that holds a
   * placeholder the engine fills in (`title: {{title}}`) names the notes made
   * from it, not the template, so the index takes its file's name for it
   * (Fehlerliste 0.9.0, B26). Every reader of `files.title` — links, graph,
   * lists, search — reads that one answer. Both shells pass it
   * (`apps/desktop/src/templateNotes.test.ts`); it changes with `setTemplateNotes`.
   * Without it no note is a template (tests, one-off scans).
   */
  templateNotes?: (path: string) => boolean;
  /**
   * The owner's "this vault is being closed". A full scan stops at its next
   * look at it; every read of the indexer under way is answered at once with
   * its reason, and after it the indexer writes nothing (indexerCalledOff.ts) —
   * so `whenIdle` does not wait for a read that never answers.
   */
  scanSignal?: AbortSignal;
  /**
   * This device's steady clock, in milliseconds (`performance.now`): what
   * tells whether a reading vouches for a file's timestamp (`readingVouches`).
   * For tests.
   */
  monotonicNow?: () => number;
  /**
   * The shell hears of no change to the vault's files (the phone has no
   * watcher). A file removed or moved from outside between a full scan's read
   * of it and the write of its row was a row for a file that is not there, and
   * the file at its new place had none, until the next scan: a scan that read
   * files looks at the vault once more, which reads nothing the rows already
   * stand for. Where a watcher reports such a change, the pass it starts sets
   * the reading aside (`changesSince`).
   */
  hearsNoChanges?: boolean;
  /**
   * The indexer comes back by itself to a row whose timestamp it could not
   * confirm, once its tick is over, and to a file owed a reading
   * (`readingVouches`, `READS_PER_PATH`), instead of waiting for the next pass
   * that comes by. Both shells' indexers do; one without it (a test, a
   * one-off scan) does nothing behind its passes.
   */
  comesBackByItself?: boolean;
  onExternalModification?: (path: string, oldHash: string | null, newHash: string) => void;
  /**
   * Answers whether `sha256` is content the app's own adapter wrote to `path`
   * (feedback Build 91, P1). The adapter records its hash AFTER the bytes hit
   * the disk, and a pass reading the file in that window used to report the
   * app's own save as a foreign change. Own content is never external.
   */
  isOwnWrite?: (path: string, sha256: string) => boolean;
  /**
   * Fired when indexing discovers a file with no prior sync state, i.e. one created
   * outside Plainva's own write path (another editor, the OS). The desktop uses this to
   * enqueue a push, since such files are indexed (and thus visible) but were never
   * queued for sync and would otherwise never reach the cloud.
   */
  onNewLocalFile?: (path: string) => void;
  /**
   * Fired when a full re-index finds a previously-indexed file gone from disk (deleted
   * or renamed externally). The desktop enqueues a remote delete so the deletion
   * propagates instead of the file being resurrected on the next pull. The indexer no
   * longer purges `sync_state` for such files itself — that is cleaned up only after the
   * remote delete succeeds.
   *
   * `row` is the index row that went, where a pass found the file gone; absent
   * where the app removed the file itself and said so (`removePathFromIndex`).
   */
  onLocalFileDeleted?: (path: string, row?: IndexedRowStamp) => void;
  onProgress?: (current: number, total: number, path: string) => void;
  /** Called after every completed full scan, changed or not (diagnostics, issue #122). */
  onFullScan?: (info: FullScanInfo) => void;
  /** Called once for a full scan that failed, not for one that was cancelled (issue #125). */
  onFullScanFailed?: (info: FullScanFailure) => void;
  /**
   * How many statements a full scan collects before it hands them over as
   * one batch (default 4000). Only a test sets it: the scan's handling of a
   * batch that fails is the same for forty statements as for four thousand,
   * and a scene of 560 real notes on disk ran into the 20 s limit under a
   * loaded commit hook (Sammelplan § 3.142 Nr. 1).
   */
  scanBatchStatements?: number;
  /**
   * How long one transaction of a full scan may read and write before it lets
   * the others have the database (default 100 ms; performance plan L4). A
   * test sets 0: one file per transaction.
   */
  scanTransactionMs?: number;
  /**
   * How many reads of the full scan are in flight at once (default 8 single
   * files; where the adapter reads many files in one call,
   * `readFilesForIndex`, two calls of up to that many files each). 1 reads
   * one file at a time, as the scan did before it read ahead; a test
   * compares the two.
   */
  scanReadsAhead?: number;
}

/**
 * Prefetched lookups for a bulk pass (P2.4): the per-file variants issued
 * THREE SELECT round-trips per file (existing file state, pending queue op,
 * sync state) — 30k round-trips for a 10k-file full index over the Tauri IPC
 * bridge. A bulk pass loads each table once and reads from these maps.
 */
interface BulkIndexLookups {
  /**
   * The row at each path, as the index held it BEFORE this pass wrote — what
   * decides whether a file is known, and with it whether its sync_state row
   * is orphaned. By PATH: that is where a row is. Its id is the hash of the
   * path it was last indexed under, and a row the app moved keeps it until a
   * pass has read the file again (`SyncQueue.queueRename`,
   * `relocatePathInIndex`). Asked by the id of the path it now has, a moved
   * row was not found: the scan a folder move ends in then replaced every
   * file's stored creation time by the file system's and dropped the mark
   * that an upload waits (finding 2026-10-12).
   */
  fileStateByPath: Map<string, { sync_state: string | null; ctime: number | null }>;
  /** Where each row sits now, by SQLite's rowid — how a scan tells a row that moved from a file that vanished (`movedAway`). */
  pathByRow: Map<number, string>;
  /** Where the row with each id sits — whether a path's own id is still another row's (`rowIdFor`). */
  pathById: Map<string, string>;
  queuedPaths: Set<string>;
  syncStateByPath: Map<string, SyncState>;
}

/**
 * A file's content as a pass read it, ahead of indexing it: a note or a file
 * that is text by its name (`readLocalText`), or the hash of a binary file's
 * bytes. A pass over many files reads first and indexes after, so that a file
 * that cannot be read is left out instead of ending the pass (`readOrLeaveOut`).
 */
type FileReading = (
  | { kind: "text"; read: LocalText }
  | { kind: "bytes"; sha256: string }
) & {
  /** When the read began, on this device's steady clock (`VaultIndexerOptions.monotonicNow`). */
  began: number;
  /** Since when, on the same clock, the file has had the timestamp and size it was read under, at the latest (`readingVouches`). */
  seenSince: number;
};

/** This device's steady clock: it does not jump with the time of day (`readingVouches`). */
const steadyNow = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now();

/**
 * The longest tick of a file system's clock a timestamp can have been taken
 * by: where it lies on a whole second, the coarsest clock a vault is commonly
 * kept on (FAT counts in 2 s; HFS+, ext3, many shares and some Android
 * versions in 1 s), with room; otherwise the coarsest of the clocks that count
 * finer (exFAT 10 ms, the 15.6 ms system tick NTFS stamps by, a kernel's
 * coarse clock), with room. A fine clock's timestamp that happens to lie on a
 * whole second only costs a longer wait.
 */
function timestampTickBound(mtime: number): number {
  return mtime % 1000 === 0 ? COARSE_TICK_BOUND_MS : FINE_TICK_BOUND_MS;
}
const COARSE_TICK_BOUND_MS = 3000;
const FINE_TICK_BOUND_MS = 100;

/** How long the indexer waits before it reads an owed file again by itself (`OWED_RETRY_MS`). */
function owedRetryDelay(tries: number): number {
  return Math.min(OWED_RETRY_MAX_MS, OWED_RETRY_MS * 2 ** Math.min(tries, 16));
}

/**
 * Whether a reading vouches for the file under its timestamp — confirmed
 * timestamps.
 *
 * Every pass skips a file whose timestamp and size are what the index holds
 * (the full scan, a folder re-read, the echo check of a single path). A
 * timestamp only tells two states of a file apart when they lie on different
 * ticks of its file system's clock: another program that writes a note twice
 * within one tick — a sync client, a script, an editor that saves in two
 * steps — leaves the second state under the timestamp of the first. A read
 * that fell between the two writes indexed the first, and every pass after it
 * found "unchanged": old text in the search, and no upload of the change until
 * the next one (the "racy timestamp" every content index meets).
 *
 * Whether a read fell within the tick cannot be told by this device's clock
 * against the file's timestamp: a share's clock runs ahead or behind, by
 * seconds or by hours. What tells it is time on this device's steady clock:
 * the file had its timestamp when this indexer saw it (`seenSince` — the
 * listing a pass read it from, or an earlier look), so the tick that
 * timestamp belongs to had begun by then, and it is surely over a tick bound
 * later. A reading that began after that vouches for the file; its row is
 * confirmed. A row written from an earlier reading carries the file's own
 * timestamp all the same — the sync's check of its own deletions, the change
 * time sent to a provider, the order of a view and `file.mtime` read it — and
 * a mark that it is not confirmed yet (`files.stamp_vouched` = 0). The
 * indexer reads such a file once more when the tick is surely over
 * (`confirmationDue`), compares the bytes, and either confirms the row or
 * indexes what it found; a pass that comes by sooner leaves it as it is, so
 * the echo of a save reads nothing. Rows of an older version count as
 * confirmed.
 */
function readingVouches(reading: FileReading, mtime: number): boolean {
  return hasStamp(mtime) && reading.began - reading.seenSince >= timestampTickBound(mtime);
}

/**
 * Whether the file system gave the file a timestamp at all. A file without
 * one (0 or none: Android's folder access for some providers) is never
 * vouched for: two states of it of the same size are told apart by their
 * bytes alone, so a full scan that compares (`compareUnstamped`) reads it
 * and compares its hash (`readingStandsUnstamped`) — a cost only such files
 * pay. That is the first full scan of a session (the vault's open) and a
 * manual refresh (`MANUAL_REFRESH_TRIGGER`); an automatic refresh, a folder
 * re-read and the phone's second scan after one that wrote do not, so a
 * change of the same size is found at the next open at the latest.
 */
function hasStamp(mtime: number): boolean {
  return Number.isFinite(mtime) && mtime > 0;
}

/** A file without a timestamp read once more by a pass over many, and found as its row says: nothing to write. */
function readingStandsUnstamped(row: ComparedRow | undefined | null, file: VaultFileInfo, reading: FileReading): boolean {
  return !hasStamp(file.mtime) && rowMatches(row, file) && row.sha256 === readingHash(reading);
}

/** The hash of the bytes a reading was made of (the one a row is written with). */
function readingHash(reading: FileReading): string {
  return reading.kind === "text" ? reading.read.sha256 : reading.sha256;
}

/** An index row as the passes compare it with a file. */
type ComparedRow = { mtime_local?: unknown; size_bytes?: unknown; sha256?: unknown; stamp_vouched?: unknown };

/** Whether a row was written for the file as listed: same timestamp and same size. */
function rowMatches(row: ComparedRow | undefined | null, file: VaultFileInfo): row is ComparedRow {
  if (!row) return false;
  return Number(row.mtime_local) === file.mtime && Number(row.size_bytes) === file.size;
}

/** Whether a row was written from a reading that did not vouch for its timestamp (`readingVouches`). */
function rowUnconfirmed(row: ComparedRow): boolean {
  return Number(row.stamp_vouched ?? 1) === 0 || !hasStamp(Number(row.mtime_local));
}

/** Whether a reading confirms a row: it vouches, and found the bytes the row was written from (`readingVouches`). */
function readingConfirms(row: ComparedRow | undefined | null, file: VaultFileInfo, reading: FileReading): boolean {
  return rowMatches(row, file) && rowUnconfirmed(row) && row.sha256 === readingHash(reading) && readingVouches(reading, file.mtime);
}

/** Confirms a row as it is (`readingConfirms`); a row written meanwhile is left alone. */
const CONFIRM_ROW_SQL = `UPDATE files SET stamp_vouched = 1 WHERE path = ? AND mtime_local = ? AND size_bytes = ? AND sha256 = ?`;
const confirmRowParams = (file: VaultFileInfo, reading: FileReading) => [file.path, file.mtime, file.size, readingHash(reading)];

/** A file the full scan read before the transaction that writes it, and where its read began (`changesSince`). */
interface ScanReading {
  file: VaultFileInfo;
  attachment: boolean;
  /** Null where the file was gone or could not be read (`readOrLeaveOut`). */
  reading: FileReading | null;
  from: number;
  /** The change journal as the read began (`changesSince`). */
  mark: number;
  /** How many readings of the file this scan set aside before this one (`READS_PER_PATH`). */
  asideBefore: number;
}

/**
 * What the read-ahead of the full scan hands out for one item, in the order
 * of the pass (`readScanGroup`): the file as it was read (looked at once more
 * where its earlier readings were set aside), its reading — null where it was
 * gone or could not be read —, the place of its read among this indexer's
 * reads (`readBegins`, taken as its read began), and what of it the pass
 * names as unreadable.
 */
interface ScanGroupReading {
  /** Null where a file looked at once more was gone, or a folder by now. */
  file: VaultFileInfo | null;
  reading: FileReading | null;
  from: number;
  unreadable: VaultWalkSkip[];
}

/** Reads in flight of the full scan by default (`VaultIndexerOptions.scanReadsAhead`). */
const SCAN_READS_AHEAD = 8;
/** Files in one call where the adapter reads many at once (`readFilesForIndex`). */
const SCAN_GROUP_SIZE = 8;
/** Calls in flight at once where the adapter reads many files in one call: two groups of eight. */
const SCAN_GROUPS_AHEAD = 2;

/** Whether a file is read as text for the index (a note, or text by its name), else only hashed. */
const readsAsText = (file: VaultFileInfo): boolean => file.name.endsWith(".md") || isTextFile(file.path);

/** A file the full scan reads (again, where `asideBefore`: that many of its readings were set aside, `changesSince`). */
interface ScanWork {
  file: VaultFileInfo;
  attachment: boolean;
  asideBefore?: number;
  /** When the scan saw `file` (its listing, or its look once more), on the steady clock (`readingVouches`). */
  seenAt: number;
}

/**
 * The text one transaction of the full scan writes at most, in characters
 * read before it opens (M1): the readings wait in memory for their
 * transaction, and a vault of large notes does not hold them all at once.
 * The file whose text reaches the limit is the last one read for the
 * transaction — a large file goes with the ones read before it, so a
 * transaction holds at most the limit and one file more.
 */
const SCAN_TRANSACTION_TEXT = 16 * 1024 * 1024;

/**
 * How often a pass reads a file whose readings keep being set aside
 * (`changesSince`) — the full scan and a single path alike. A reading is set
 * aside only where its own path changed, or a folder it lies in moved; a
 * folder that moved has nothing left at the old path. The last reading is
 * written all the same where the file is still there — the row is a moment
 * old, never missing, as it was before readings were set aside — and the
 * file stays owed a reading (`OWED_PATHS_KEY`): the indexer reads it again
 * by itself, any pass that comes by reads it, and until one has, the index
 * is not complete and both shells name the file where they name what could
 * not be read ("changing").
 */
const READS_PER_PATH = 4;

/**
 * How many changes the journal keeps before a full scan trims it (db/indexChanges.ts):
 * enough that a scan which finds nothing changed writes nothing, few enough
 * that the question each transaction asks of it stays small.
 */
const CHANGE_JOURNAL_KEPT = 4096;

/**
 * What ONE pass over the index has to say, and where it stood when it began.
 *
 * It belongs to the pass, not to the indexer (finding 2026-10-12). The lists
 * used to be fields of the indexer, emptied by every pass on its way in — and
 * passes overlap: a full scan runs for seconds and lets go in between, and a
 * single path a save, a pull or the watcher follows comes in meanwhile. That
 * pass emptied what the scan had found so far, even when its own transaction
 * was refused a moment later: files the scan had discovered were not
 * announced, so not queued for upload — a new file until the sweep of the
 * next sync start found it, a foreign change of a known file not at all.
 */
interface IndexPass {
  /**
   * Files without an earlier sync state, announced (`onNewLocalFile`) AFTER
   * the transaction committed: the host's handler does database work of its
   * own (enqueueing), which must not run inside the indexer's transaction.
   */
  newLocalFiles: string[];
  /** Foreign changes of known files (`onExternalModification`), announced after the transaction as well. */
  externalMods: { path: string; oldHash: string; newHash: string }[];
  /**
   * Single-file route: did anything the file tree / tag tree / doc icons
   * render change (title, mode, tags, plainva namespace)? `indexFile` hands it
   * back so the UI can skip its app-wide refresh on pure prose edits. True
   * until a comparison says otherwise.
   */
  metadataChanged: boolean;
  /** `touchClock` when the pass began — what `stillMine` measures against. */
  since: number;
}

/**
 * The `meta` key that says this index is owed a full scan (`VaultIndexer.indexComplete`):
 * set with the first rows a scan writes into an empty index, or once a scan
 * that began on it empty failed, or where a pass left out a file that changed
 * during every reading (`READS_PER_PATH`), and taken away with the last rows
 * of a scan that goes through without leaving one out.
 */
const INDEX_OWED_KEY = "index_scan_owed";

/**
 * The `meta` key that lists, as JSON, the files whose row was written from a
 * reading that changed under it (`READS_PER_PATH`): owed a reading, by any
 * pass. The index is not complete while one is listed (`indexComplete`).
 */
const OWED_PATHS_KEY = "index_owed_paths";

/** How long the indexer waits before it reads an owed file again by itself, the first time; each time after, twice as long, up to `OWED_RETRY_MAX_MS`. */
const OWED_RETRY_MS = 3000;
const OWED_RETRY_MAX_MS = 5 * 60_000;

/** A row of the index as a full scan finds it when it begins. */
interface IndexedAtScanStart {
  rowid?: number | null;
  path: string;
  mtime_local: number;
  size_bytes?: number | null;
  sha256?: string | null;
  stamp_vouched?: number | null;
}

/** The trigger of a full scan the person asked for: it compares the files without a timestamp too (`hasStamp`). */
export const MANUAL_REFRESH_TRIGGER = "manual refresh";

export class VaultIndexer {
  private readonly syncRepo: SyncStateRepository;
  /** `VaultIndexerOptions.templateNotes`, as it stands now (`setTemplateNotes`). */
  private templateNote: (path: string) => boolean;
  /**
   * Ticks whenever a pass sees a file at a path it was asked about, writes a
   * row for a path or reports a path gone; `touchedAt` holds the tick of a
   * path's last such moment. See `stillMine`.
   */
  private touchClock = 0;
  private readonly touchedAt = new Map<string, number>();
  private openPasses = 0;
  /**
   * The order in which this indexer's reads of files began, and for each path
   * the read whose reading was written last (`claimWrite`). Kept while a pass
   * is under way, like `touchedAt`.
   */
  private readClock = 0;
  private readonly writtenFrom = new Map<string, number>();
  /**
   * Paths announced as new outside a pass (a move no queue took,
   * `relocatePathInIndex`) and the tick of it, kept while a pass is under
   * way: a pass that began before does not announce them a second time.
   */
  private readonly announcedNewAt = new Map<string, number>();
  /**
   * The journal marks of the readings under way, how many of each
   * (`takeChangeMark`): the change journal is trimmed up to the oldest of
   * them and no further. A mark being asked for counts as 0.
   */
  private readonly openMarks = new Map<number, number>();

  private readonly vaultAdapter: IVaultAdapter;
  private readonly dbAdapter: IDatabaseAdapter;
  /** This device's steady clock (`readingVouches`). */
  private readonly clock: () => number;
  /** Rows not confirmed yet, by path: the file's timestamp and size, and since when this indexer has seen them (`confirmationDue`). */
  private readonly unconfirmed = new Map<string, { mtime: number; size: number; since: number }>();
  private confirmTimer: ReturnType<typeof setTimeout> | null = null;
  /** Whether a full scan of this session has compared the files without a timestamp yet (`hasStamp`). */
  private unstampedCompared = false;
  /** When the timer is due, on the steady clock: one that fires sooner by that clock is set again for the rest (`confirmDue`). */
  private confirmTimerDueAt = 0;
  /** The one run of the indexer's coming back that is under way (`startConfirming`), and whether a timer fired during it. */
  private confirming: Promise<void> | null = null;
  private confirmAgain = false;
  /** The files owed a reading (`OWED_PATHS_KEY`), as last read or written; null until a pass loads them. */
  private owedPaths: Set<string> | null = null;
  /** When the indexer reads an owed file again by itself, on the steady clock, and how often it has. */
  private readonly owedRetry = new Map<string, { at: number; tries: number }>();
  /**
   * How often a file was owed when its row was last written from a reading
   * that stood (`settleOwed`), and when: writing a file's last reading settles
   * it a moment before it is owed again (`owe`), and its pause must go on
   * growing from there, not start over.
   */
  private readonly settledTries = new Map<string, { tries: number; at: number }>();

  constructor(
    vaultAdapter: IVaultAdapter,
    dbAdapter: IDatabaseAdapter,
    private readonly options?: VaultIndexerOptions
  ) {
    this.templateNote = options?.templateNotes ?? (() => false);
    // Once the owner calls the index off, no read of it is waited for and
    // nothing of it is written any more (indexerCalledOff.ts): closing a
    // vault must not hang on a read that never answers, and a reading that
    // comes back after all must not land in a database.
    const signal = options?.scanSignal;
    this.vaultAdapter = signal ? readsCalledOffBy(vaultAdapter, signal) : vaultAdapter;
    this.dbAdapter = signal ? writesRefusedAfter(dbAdapter, signal) : dbAdapter;
    this.syncRepo = new SyncStateRepository(this.dbAdapter);
    this.clock = options?.monotonicNow ?? steadyNow;
    signal?.addEventListener("abort", () => {
      if (this.confirmTimer) clearTimeout(this.confirmTimer);
      this.confirmTimer = null;
      this.unconfirmed.clear();
      this.owedRetry.clear();
      this.settledTries.clear();
    }, { once: true });
  }

  /** Since when this indexer has seen the file under its timestamp and size: `at`, or an earlier look (`readingVouches`). */
  private seenSince(file: VaultFileInfo, at: number): number {
    const known = this.unconfirmed.get(file.path);
    return known && known.mtime === file.mtime && known.size === file.size ? Math.min(known.since, at) : at;
  }

  /** A row written from a reading that did not vouch: read once more when the tick is surely over (`confirmationDue`). */
  private awaitConfirmation(file: VaultFileInfo, since: number): void {
    if (this.options?.scanSignal?.aborted) return;
    // No timestamp to vouch for: the next pass over many compares the bytes (`hasStamp`).
    if (!hasStamp(file.mtime)) return;
    // Owed a reading: its own pause decides when it is read (`owe`), no other way reads past it.
    if (this.owedPaths?.has(file.path)) return;
    this.unconfirmed.set(file.path, { mtime: file.mtime, size: file.size, since });
    this.scheduleConfirmation();
  }

  /**
   * For a row that matches the file as listed (`rowMatches`): whether the
   * pass is to read the file now — the row is not confirmed, and its tick is
   * surely over. Sooner, the pass leaves it, and the indexer comes back to it
   * by itself once the tick is over; a confirmed row is never read for this.
   */
  private confirmationDue(file: VaultFileInfo, row: ComparedRow, compareUnstamped = false): boolean {
    if (!rowUnconfirmed(row)) {
      this.unconfirmed.delete(file.path);
      return false;
    }
    // Without a timestamp: read by a full scan that compares, and by no other pass (`hasStamp`).
    if (!hasStamp(file.mtime)) return compareUnstamped;
    const now = this.clock();
    const since = this.seenSince(file, now);
    if (now - since >= timestampTickBound(file.mtime)) return true;
    this.awaitConfirmation(file, since);
    return false;
  }

  /** Comes back to the rows not confirmed yet once the first one's tick is over (`confirmationDue`). */
  private scheduleConfirmation(): void {
    if (!this.options?.comesBackByItself) return;
    if (this.confirmTimer || (this.unconfirmed.size === 0 && this.owedRetry.size === 0) || this.options?.scanSignal?.aborted) return;
    let due = Infinity;
    for (const entry of this.unconfirmed.values()) due = Math.min(due, entry.since + timestampTickBound(entry.mtime));
    for (const retry of this.owedRetry.values()) due = Math.min(due, retry.at);
    if (due === Infinity) return;
    const timer = setTimeout(() => {
      this.confirmTimer = null;
      this.startConfirming();
    }, Math.max(0, due - this.clock()) + 1);
    // Nothing waits for it: a process that ends leaves the marks for the next one.
    (timer as { unref?: () => void }).unref?.();
    this.confirmTimer = timer;
    this.confirmTimerDueAt = due;
  }

  /**
   * One run of the indexer's coming back at a time: a timer that fires while
   * one runs — the rows of a full scan are written one after another, and
   * each sets one — is answered by that run going round once more, never by
   * a second run beside it reading the same files (each row not confirmed
   * yet is read once). When the run ends, the next timer is set for what is left.
   */
  private startConfirming(): void {
    if (this.confirming) {
      this.confirmAgain = true;
      return;
    }
    const run = (async () => {
      do {
        this.confirmAgain = false;
        await this.confirmDue();
      } while (this.confirmAgain && !this.options?.scanSignal?.aborted);
    })();
    this.confirming = run;
    void run.finally(() => {
      if (this.confirming === run) this.confirming = null;
      this.scheduleConfirmation();
    });
  }

  /** Looks at every path whose row's tick is over: the look reads it once more (`inspectPathIn`). */
  private async confirmDue(): Promise<void> {
    // A timer that fires before its time by the steady clock does nothing
    // now; the next one is set for the rest when the run ends (`startConfirming`).
    if (this.clock() < this.confirmTimerDueAt) return;
    // A full scan under way confirms what it reads itself; what is left, after it.
    await this.whenIdle();
    const now = this.clock();
    const due = [...this.unconfirmed].filter(([path, e]) => now - e.since >= timestampTickBound(e.mtime) && !this.owedPaths?.has(path));
    for (const [path, entry] of due) {
      if (this.options?.scanSignal?.aborted) return;
      // A full scan begun meanwhile reads these itself: never side by side with it.
      await this.whenIdle();
      await this.comeBackTo(path).catch((error: unknown) => {
        console.warn(`[VaultIndexer] could not confirm the timestamp of ${path}`, error);
      });
      // Gone, moved, or not to be read: nothing more to come back to under this timestamp.
      if (this.unconfirmed.get(path) === entry) this.unconfirmed.delete(path);
    }
    // The owed files whose time has come: a look reads each (`inspectPathIn`); one that changed again is owed again, later.
    for (const [path, retry] of [...this.owedRetry]) {
      if (this.options?.scanSignal?.aborted) return;
      if (retry.at > this.clock()) continue;
      await this.whenIdle();
      await this.comeBackTo(path).catch((error: unknown) => {
        console.warn(`[VaultIndexer] could not read ${path} again`, error);
      });
      // Not read this time (not there, or not to be read): the pause grows all the same.
      if (this.owedRetry.get(path) === retry) this.owedRetry.set(path, { at: this.clock() + owedRetryDelay(retry.tries + 1), tries: retry.tries + 1 });
    }
  }

  /**
   * The indexer's own look at a path it comes back to (`comesBackByItself`):
   * a row not confirmed yet is confirmed by one reading or the file indexed as
   * it is; a file owed a reading is read. It never removes a row and never
   * reports a file gone: a file that is not there, or that changed since,
   * belongs to the pass that follows the change — the watcher's, the app's
   * own after a move (`relocatePathInIndex`), the next scan. Looking for
   * itself, it would take a folder the app has just moved on the disk, and
   * not yet in the index, for files that were deleted.
   */
  private async comeBackTo(path: string): Promise<void> {
    await this.inPass(async (pass) => {
      const info = await this.lookAt(path).catch(() => undefined);
      const row = await this.dbAdapter.queryOne<ComparedRow>(
        `SELECT mtime_local, size_bytes, sha256, stamp_vouched FROM files WHERE path = ?`, [path]);
      // Owed, and neither a file nor a row is there any more: nothing is owed.
      if (info === null && !row) await this.settleOwed([path], this.dbAdapter);
      if (!info || info.isDirectory) return;
      if (!row) return;
      if (!this.owedPaths?.has(path)) {
        if (!rowMatches(row, info) || !this.confirmationDue(info, row)) return;
        const reading = await this.readForIndex(info);
        if (readingConfirms(row, info, reading)) {
          await this.dbAdapter.execute(CONFIRM_ROW_SQL, confirmRowParams(info, reading));
          this.unconfirmed.delete(path);
          return;
        }
      }
      await this.indexOne(info, pass);
      this.flushCallbacks(pass);
    });
  }

  /** The files owed a reading, loaded once per indexer (`OWED_PATHS_KEY`). */
  private async owed(): Promise<Set<string>> {
    if (this.owedPaths) return this.owedPaths;
    const row = await this.dbAdapter.queryOne<{ value?: string | null }>(`SELECT value FROM meta WHERE key = ?`, [OWED_PATHS_KEY]);
    let listed: unknown;
    try {
      listed = JSON.parse(row?.value ?? "[]");
    } catch {
      listed = [];
    }
    if (this.owedPaths) return this.owedPaths;
    this.owedPaths = new Set(Array.isArray(listed) ? listed.filter((p): p is string => typeof p === "string") : []);
    // Owed when an earlier session ended: read again soon.
    for (const path of this.owedPaths) if (!this.owedRetry.has(path)) this.owedRetry.set(path, { at: this.clock() + OWED_RETRY_MS, tries: 0 });
    this.scheduleConfirmation();
    return this.owedPaths;
  }

  /** The files owed a reading as the database holds them, loaded where no pass has yet (`owed`). */
  private owedNow(): Promise<Set<string>> {
    return this.owedPaths ? Promise.resolve(this.owedPaths) : this.owed();
  }

  /**
   * A move of the app's (`relocatePathInIndex`): what was owed under the old
   * path is owed under the new one, with its pause.
   */
  private async moveOwed(move: (path: string) => string | null, writer: SqlWriter): Promise<void> {
    const owed = await this.owedNow();
    let moved = false;
    for (const path of [...owed]) {
      const to = move(path);
      if (to === null || to === path) continue;
      owed.delete(path);
      owed.add(to);
      const retry = this.owedRetry.get(path);
      this.owedRetry.delete(path);
      if (retry) this.owedRetry.set(to, retry);
      moved = true;
    }
    if (moved) await this.writeOwed(writer);
  }

  /** What a scan names as left out: `skipped`, and every file owed a reading as the scan ends ("changing"). */
  private withOwed(skipped: VaultWalkSkip[]): VaultWalkSkip[] {
    const owed = this.owedPaths;
    if (!owed || owed.size === 0) return skipped;
    return [...skipped, ...[...owed].sort().map((path): VaultWalkSkip => ({ path, reason: "changing" }))];
  }

  /** Writes the list of owed files as it stands, with the writes of the pass that changed it. */
  private writeOwed(writer: SqlWriter): Promise<void> {
    const owed = this.owedPaths ?? new Set<string>();
    return owed.size > 0
      ? writer.execute(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [OWED_PATHS_KEY, JSON.stringify([...owed].sort())])
      : writer.execute(`DELETE FROM meta WHERE key = ?`, [OWED_PATHS_KEY]);
  }

  /** A file whose row was written from a reading that changed under it: owed a reading (`READS_PER_PATH`). */
  private async owe(path: string, writer: SqlWriter): Promise<void> {
    (await this.owedNow()).add(path);
    // Owed again after a reading of it: the pause doubles (`owedRetryDelay`).
    const settled = this.settledTries.get(path);
    this.settledTries.delete(path);
    const recent = settled && this.clock() - settled.at < OWED_RETRY_MAX_MS ? settled : undefined;
    const before = this.owedRetry.get(path) ?? recent;
    const tries = before ? before.tries + 1 : 0;
    this.owedRetry.set(path, { at: this.clock() + owedRetryDelay(tries), tries });
    // Its pause decides when it is read again, not a row's tick (`awaitConfirmation`).
    this.unconfirmed.delete(path);
    await this.writeOwed(writer);
    console.warn(`[VaultIndexer] ${path} changed during every reading; indexed as last read, and read again later`);
    this.scheduleConfirmation();
  }

  /** Files whose row was written from a reading that stood, or removed: owed nothing any more. */
  private async settleOwed(paths: Iterable<string>, writer: SqlWriter): Promise<void> {
    // Also after a pass that rolled back (`owedPaths` null): what it owed is read anew, from the database.
    const owed = await this.owedNow();
    if (owed.size === 0) return;
    let settled = false;
    for (const path of paths) {
      if (!owed.delete(path)) continue;
      const retry = this.owedRetry.get(path);
      if (retry) this.settledTries.set(path, { tries: retry.tries, at: this.clock() });
      this.owedRetry.delete(path);
      settled = true;
    }
    if (settled) await this.writeOwed(writer);
  }

  /** Runs one pass: what it finds is its own, and so is the moment it began. */
  private async inPass<T>(work: (pass: IndexPass) => Promise<T>): Promise<T> {
    this.openPasses++;
    try {
      await this.owed();
      return await work({ newLocalFiles: [], externalMods: [], metadataChanged: true, since: this.touchClock });
    } finally {
      // Nobody is left who read the index before one of these moments.
      if (--this.openPasses === 0) {
        this.touchedAt.clear();
        this.writtenFrom.clear();
        this.announcedNewAt.clear();
      }
    }
  }

  /** A read of a file begins: its place among this indexer's reads (`claimWrite`). */
  private readBegins(): number {
    return ++this.readClock;
  }

  /**
   * Whether the reading of `path` whose read began at `from` may be written
   * (stability plan R1, review M1). Files are read before the transaction that
   * writes them, so two passes over one path — a save's and a scan's, the
   * watcher's and a folder re-read — can write in another order than they
   * read. A reading is written unless a reading begun LATER was written
   * already: a save that lands between a read and its write is followed by a
   * pass whose read begins after it, and that pass's reading stands, whichever
   * transaction comes first. Called inside the writing transaction; returns
   * what undoes the claim when that transaction does not go through, or null
   * where the reading is not to be written.
   */
  private claimWrite(path: string, from: number): (() => void) | null {
    const before = this.writtenFrom.get(path);
    if (before !== undefined && before > from) return null;
    this.writtenFrom.set(path, from);
    return () => {
      if (this.writtenFrom.get(path) !== from) return;
      if (before === undefined) this.writtenFrom.delete(path);
      else this.writtenFrom.set(path, before);
    };
  }

  /**
   * The change journal's mark for readings about to begin (db/indexChanges.ts),
   * held until `release`: the journal is not trimmed past it meanwhile.
   */
  private async takeChangeMark(): Promise<{ mark: number; release: () => void }> {
    const hold = (mark: number) => this.openMarks.set(mark, (this.openMarks.get(mark) ?? 0) + 1);
    const drop = (mark: number) => {
      const left = (this.openMarks.get(mark) ?? 1) - 1;
      if (left > 0) this.openMarks.set(mark, left);
      else this.openMarks.delete(mark);
    };
    // Held at 0 while it is asked for: a trim in between keeps everything.
    hold(0);
    let mark: number;
    try {
      mark = await indexChangeMark(this.dbAdapter);
    } finally {
      drop(0);
    }
    hold(mark);
    let released = false;
    return { mark, release: () => { if (!released) { released = true; drop(mark); } } };
  }

  /**
   * Forgets the journal's changes no reading under way can be older than —
   * all of them where none is under way. At the start of a full scan, which
   * has taken no mark yet.
   */
  private async trimChangeJournal(): Promise<void> {
    // Only once it has grown: a scan that finds nothing changed writes nothing.
    const span = await this.dbAdapter.queryOne<{ lo?: number | null; hi?: number | null }>(
      `SELECT MIN(seq) AS lo, MAX(seq) AS hi FROM index_changes`);
    if (span?.lo == null || span.hi == null || Number(span.hi) - Number(span.lo) < CHANGE_JOURNAL_KEPT) return;
    const floor = this.openMarks.size === 0 ? null : Math.min(...this.openMarks.keys());
    await trimIndexChanges(this.dbAdapter, floor);
  }

  /**
   * The journal's changes since `mark`, read in the transaction that would
   * write the readings taken at it — the one rule for every reading of every
   * pass. Files are read before the transaction that writes them. A reading
   * is set aside where, since its mark, anybody changed its path or a folder
   * it lies in in the database:
   * moved or removed its row, recorded a save's hash, queued a move in either
   * sync queue (also one sent up since), placed or moved it in the encrypted
   * workspace — the journal's triggers do not ask who wrote — or this indexer
   * removed or moved a path it had no row for (`noteIndexChange`). Its pass
   * reads the file again (the full scan at its end, a single path at once; up
   * to `READS_PER_PATH` readings) rather than leave the row as it was. Among this
   * indexer's own readings the order of the reads decides as before
   * (`claimWrite`): an older reading written first is written over by the newer.
   */
  private changesSince(mark: number, tx: SqlStatements): Promise<(path: string, mark: number) => boolean> {
    return indexChangedSince(tx, mark);
  }

  /** A single path was asked about `path` and found a file there, a row was written for it, or it was reported gone. */
  private touch(path: string): void {
    // Remembered only while a pass is under way: nobody else can hold an older reading.
    if (this.openPasses > 0) this.touchedAt.set(path, ++this.touchClock);
  }

  /**
   * The paths of `paths` that are still this pass's to remove and to report
   * gone (finding 2026-10-12).
   *
   * A pass decides from what it read when it began, and removes and reports
   * when it is through; a full scan can be seconds away from its own reading.
   * Two things may have happened to a path in between, and each takes it out
   * of this pass's hands:
   *  - Another pass removed its row and said so — the single path a pull or
   *    the watcher followed, a folder that was reconciled, the app deleting
   *    the file itself. Told a second time, the host queued a remote deletion
   *    for a file the sync worker had removed itself: its "that deletion was
   *    mine" (`OwnDeletionRegister`) answers one question and no more.
   *  - Another pass saw a file there, or wrote a row for it. That is newer
   *    than this pass's reading: a file that came back after the scan had
   *    listed its folder had its fresh row removed and was reported gone
   *    while it lay on disk.
   * A row that is stale after all is found by the next pass, with a reading
   * of its own.
   */
  private stillMine(paths: readonly string[], pass: IndexPass): string[] {
    return paths.filter((path) => (this.touchedAt.get(path) ?? 0) <= pass.since);
  }

  /**
   * The paths of `paths` whose row the app MOVED since the scan read the
   * index (finding 2026-10-12): nothing sits at the path any more, and the row
   * that was indexed under it sits at another.
   *
   * The scan lists the disk after it read the index. A file the app moved in
   * between is missing at its old path — and was reported gone: a remote
   * DELETE queued behind the MOVE that was already queued, and for a folder
   * of some size the question whether that many files should be deleted.
   * Nobody had touched the old path in the sense of `stillMine`: the rows
   * move in the queue's own transaction (`SyncQueue.queueRename`), and the
   * index hears of the move only when the shell calls `relocatePathInIndex`
   * — on the desktop after the scan has decided, whose turn at the database
   * comes right behind the queue's. So the scan asks the index as it is now.
   * A move rewrites a row's path in place; the row stays the row it was, and
   * SQLite's rowid says so. (Its `id` would not do: it is the hash of the path
   * the row was last indexed under, and a row that moves a second time before
   * a pass has read it still carries the id of its first path.) A row that is
   * read again is deleted and inserted: under a new rowid, at the same path.
   * Where a moved row is now, this scan or the next one reads the file.
   *
   * `known` is the scan's first reading: the row each path had when it began.
   */
  private movedAway(
    paths: readonly string[],
    known: ReadonlyMap<string, { rowid?: number | null }>,
    lookups: { pathByRow: ReadonlyMap<number, string> },
  ): Set<string> {
    const moved = new Set<string>();
    for (const path of paths) {
      const row = known.get(path)?.rowid;
      if (row === undefined || row === null) continue;
      const now = lookups.pathByRow.get(Number(row));
      if (now !== undefined && now !== path) moved.add(path);
    }
    return moved;
  }

  /**
   * Tells the host that files left the vault (`onLocalFileDeleted`), once
   * their rows are gone. `since` is the moment the caller's knowledge is from:
   * a path somebody touched after it is left out, as in `stillMine`. `rowOf`
   * names the row that was removed for a path (`IndexedRowStamp`).
   */
  private reportRemoved(paths: readonly string[], since: number, rowOf?: (path: string) => IndexedRowStamp | undefined): void {
    for (const path of paths) {
      if ((this.touchedAt.get(path) ?? 0) > since) continue;
      this.touch(path);
      this.options?.onLocalFileDeleted?.(path, rowOf?.(path));
    }
  }

  /**
   * Generates a stable unique ID for a file based on its relative path.
   */
  /**
   * Fills in the task table's rows a note lacks — an index from before the
   * table, rows an older build wrote — from the index's own text, once the
   * pass is through (db/noteTasks.ts). Never fails the pass: the list of
   * tasks reads a note without its row from its text, as it always did.
   */
  private async fillTaskTable(): Promise<void> {
    const signal = this.options?.scanSignal;
    try {
      // Between its slices it asks the pass's signal: a vault being closed is
      // not filled in any further, and the next open goes on where it ended.
      await fillNoteTasks(this.dbAdapter, { signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn("[VaultIndexer] could not fill in the task table; the list of tasks reads those notes' text", error);
    }
    try {
      // The same for the table of notes with a part not read (db/noteUnread.ts): until it is filled, a rename reads
      // every large note.
      await fillNoteUnread(this.dbAdapter, { signal });
    } catch (error) {
      if (signal?.aborted) throw error;
      console.warn("[VaultIndexer] could not fill in the table of notes with unread parts; a rename reads every large note", error);
    }
  }

  /**
   * Writes a note's rows of the task table and of the table of notes with a part not read, after its `files` row
   * (db/noteTasks.ts, db/noteUnread.ts).
   */
  private async writeNoteTasks(path: string, sha256: string | null, content: string, writer: SqlWriter): Promise<void> {
    for (const statement of [noteTasksStatement(path, sha256, content), noteUnreadStatement(path, sha256, content)]) {
      await writer.execute(statement.sql, statement.params as unknown[]);
    }
  }

  private async generateFileId(path: string): Promise<string> {
    return await sha256Hash(path);
  }

  /**
   * The id the row for `path` is written under: the hash of the path — unless
   * a row the app moved away from `path` still carries it (a move keeps a
   * row's id: `SyncQueue.queueRename`, `relocatePathInIndex`). Then a new file
   * under the old name gets an id of its own. Written under the hash, its row
   * took the moved file's with it, because a write first deletes the id it
   * inserts: out of the index went the moved note, its creation time and its
   * sync label, until a full scan announced it as new (finding 2026-10-12).
   * An id is a key and nothing more — everything that refers to a row joins
   * through it.
   */
  private async rowIdFor(path: string, sql: SqlStatements, lookups?: BulkIndexLookups): Promise<string> {
    const id = await this.generateFileId(path);
    const holder = lookups
      ? lookups.pathById.get(id)
      : (await sql.queryOne<{ path: string }>(`SELECT path FROM files WHERE id = ?`, [id]))?.path;
    if (holder === undefined || holder === path) return id;
    return this.generateFileId(`${path}\u0000${holder}`);
  }

  /**
   * Loads the three per-pass lookup tables with one query each (P2.4).
   *
   * Called by the scan INSIDE its transaction, before its first write: one
   * reading of index, queue and sync rows that belongs together and is as old
   * as the scan's writes, not as its beginning. The scan used to judge a file
   * by the paths it had read before it listed the disk — seconds earlier on a
   * large vault — and a file the app had moved in between was unknown to that
   * list: announced as new, for an upload nobody needed (finding 2026-10-12).
   */
  private async loadBulkLookups(tx: SqlStatements, paths?: readonly string[]): Promise<BulkIndexLookups> {
    if (paths) return this.loadLookupsFor(tx, paths);
    const fileRows = await tx.query<{ rowid?: number | null; id?: string | null; path: string; sync_state: string | null; ctime?: number | null }>(
      `SELECT rowid, id, path, sync_state, ctime FROM files`
    );
    const fileStateByPath = new Map<string, { sync_state: string | null; ctime: number | null }>();
    const pathByRow = new Map<number, string>();
    const pathById = new Map<string, string>();
    for (const r of fileRows) {
      fileStateByPath.set(r.path, { sync_state: r.sync_state ?? null, ctime: r.ctime ?? null });
      if (r.rowid !== undefined && r.rowid !== null) pathByRow.set(Number(r.rowid), r.path);
      if (r.id) pathById.set(r.id, r.path);
    }

    const queueRows = await tx.query<{ file_path: string; new_path: string | null }>(
      `SELECT file_path, new_path FROM offline_queue`
    );
    const queuedPaths = new Set<string>();
    for (const r of queueRows) {
      queuedPaths.add(r.file_path);
      if (r.new_path) queuedPaths.add(r.new_path);
    }

    const syncStateByPath = await this.syncRepo.getAllStates(tx);
    return { fileStateByPath, pathByRow, pathById, queuedPaths, syncStateByPath };
  }

  /**
   * The lookups for the files of ONE transaction of a full scan (performance
   * plan L4): the same rows `loadBulkLookups` reads, for these paths only - a
   * file is looked up by its path and by the id its path hashes to, and by
   * nothing else. Read in each transaction, so that what another flow wrote
   * between two of them (a save, a pull, a move) is what the scan sees.
   * `pathByRow` stays empty: only the end of the scan asks it (`rowLocations`).
   */
  private async loadLookupsFor(tx: SqlStatements, paths: readonly string[]): Promise<BulkIndexLookups> {
    const fileStateByPath = new Map<string, { sync_state: string | null; ctime: number | null }>();
    const pathById = new Map<string, string>();
    const queuedPaths = new Set<string>();
    const syncStateByPath = new Map<string, SyncState>();
    const lookups = { fileStateByPath, pathByRow: new Map<number, string>(), pathById, queuedPaths, syncStateByPath };
    if (paths.length === 0) return lookups;
    const ids = await Promise.all(paths.map((path) => this.generateFileId(path)));
    const marks = (n: number) => Array.from({ length: n }, () => "?").join(", ");
    const fileRows = await tx.query<{ id?: string | null; path: string; sync_state: string | null; ctime?: number | null }>(
      `SELECT id, path, sync_state, ctime FROM files WHERE path IN (${marks(paths.length)}) OR id IN (${marks(ids.length)})`,
      [...paths, ...ids],
    );
    const wanted = new Set(paths);
    for (const r of fileRows) {
      if (wanted.has(r.path)) fileStateByPath.set(r.path, { sync_state: r.sync_state ?? null, ctime: r.ctime ?? null });
      if (r.id) pathById.set(r.id, r.path);
    }
    const queueRows = await tx.query<{ file_path: string; new_path: string | null }>(
      `SELECT file_path, new_path FROM offline_queue WHERE file_path IN (${marks(paths.length)}) OR new_path IN (${marks(paths.length)})`,
      [...paths, ...paths],
    );
    for (const r of queueRows) {
      queuedPaths.add(r.file_path);
      if (r.new_path) queuedPaths.add(r.new_path);
    }
    for (const [path, state] of await this.syncRepo.getStatesFor(paths, tx)) syncStateByPath.set(path, state);
    return lookups;
  }

  /**
   * The paths of `paths` a rename queued for the remote moves away - the path
   * itself or a folder it lies in (`SyncQueue.queueRename` keeps the old path
   * of a moved folder, not one row per file).
   */
  private async renamedAway(paths: readonly string[], tx: SqlStatements): Promise<string[]> {
    const renames = await tx.query<{ file_path: string }>(`SELECT file_path FROM offline_queue WHERE operation = 'rename'`);
    if (renames.length === 0) return [];
    const from = renames.map((r) => r.file_path);
    return paths.filter((path) => from.some((old) => path === old || path.startsWith(`${old}/`)));
  }

  /** Where every row of the index sits, by SQLite's rowid (`movedAway`). */
  private async rowLocations(tx: SqlStatements): Promise<Map<number, string>> {
    const rows = await tx.query<{ rowid?: number | null; path: string }>(`SELECT rowid, path FROM files`);
    const at = new Map<number, string>();
    for (const r of rows) if (r.rowid !== undefined && r.rowid !== null) at.set(Number(r.rowid), r.path);
    return at;
  }

  /**
   * How a file's sync_state row counts for this pass (feedback Build 91, P1).
   *
   * A row for a path the index does NOT know is ORPHANED: the file it belonged
   * to was deleted (the row stays behind on purpose, so a remote delete can
   * still be pushed) and a new file now reuses the name — "Notiz 1" after
   * "Notiz 1" was removed. Measured against the old row, the new file looked
   * like a foreign change of a note nobody but the app had touched, and
   * because a row existed its baseline was never written; the first save then
   * merged against the deleted note's text and produced a `.CONFLICT` copy.
   * An orphaned row counts as no row: the file is new, gets its baseline and
   * is announced as a new local file.
   *
   * With one exception, and it is a matter of data safety (finding
   * 2026-10-09): the merge base a SYNC recorded stays. A row is also without
   * an index entry while the file it describes is alive and well — a file
   * pulled a moment ago that no pass has looked at yet (on the phone a file
   * that is no note waited for the next full scan), and every file of the
   * vault once the index was dropped to be rebuilt. Writing the file's
   * current text over that base made a local change that had not gone up yet
   * look as if the remote already contained it: the next change from another
   * device replaced it, without a conflict copy. `base_sha256` is written by
   * a sync and by nothing else, so a row that carries one keeps the base text
   * the sync stored (`keepsSyncedBase`), whatever became of the index; only
   * the local marker is renewed. For the note that reuses a deleted note's
   * name this is the right base too: until the deletion has reached the
   * remote, the remote still holds the old note, and a change made to it
   * elsewhere has to meet the new note as a conflict, not replace it.
   *
   * `isOwnWrite` closes the other window: the app's own write reaching the
   * disk before the adapter recorded its hash — on an external folder a pass
   * runs on every note open and every return to the foreground.
   *
   * `markerNamesThisFile` closes a third: a marker a reader took of this very
   * file without its byte order mark, where the base the sync recorded is the
   * file as it lies there (`isMarkerTakenWithoutMark`, asked by the callers,
   * which hold the text). The file is the one on record. The marker itself is
   * left to whoever writes or opens the file next.
   *
   * A new local file is announced for an upload (`announce`) unless the row
   * proves the remote holds it already (sync throughput, lever A5): a file
   * the sync just pulled and no pass has read yet. The proof is the one the
   * engine skips an upload by ("already in sync with the server"): the file's
   * hash IS the base the sync recorded and the row names the remote's
   * version. Both hashes are of the file's bytes (`LocalText.sha256`, the
   * engine hashes what it would send). Announced all the same, as before: a
   * row with an upload under way (`pending_push_sha`), one left to be looked
   * at again (`recheck`), and a path the queue holds an operation for (a
   * deletion waiting while a note of the same name and text was made anew:
   * without its write the deletion would go up). The index row says `synced`
   * then, as the engine's skip would have left it.
   */
  private judgeSyncState(
    path: string,
    sha256: string,
    oldSyncState: SyncState | null,
    knownToIndex: boolean,
    pass: IndexPass,
    markerNamesThisFile = false,
    queued = true,
  ): { isNewLocalFile: boolean; announce: boolean; keepsSyncedBase: boolean; externallyModified: boolean } {
    const orphaned = !!oldSyncState && !knownToIndex;
    const differs = !!oldSyncState?.local_sha256 && oldSyncState.local_sha256 !== sha256;
    const externallyModified = differs && !orphaned && !markerNamesThisFile && !this.options?.isOwnWrite?.(path, sha256);
    if (externallyModified) {
      pass.externalMods.push({ path, oldHash: oldSyncState!.local_sha256!, newHash: sha256 });
    }
    const isNewLocalFile = !oldSyncState || orphaned;
    const onTheRemote = !!oldSyncState && !queued
      && oldSyncState.base_sha256 === sha256
      && !!oldSyncState.remote_etag && !oldSyncState.pending_push_sha && !oldSyncState.recheck;
    return { isNewLocalFile, announce: isNewLocalFile && !onTheRemote, keepsSyncedBase: orphaned && !!oldSyncState?.base_sha256, externallyModified };
  }

  /**
   * The `sync_state` a file's row is written with. A foreign change is written
   * as `local_ahead` in the very transaction that writes its new hash
   * (performance plan L4): the host hears of it only after that transaction,
   * and an app ended in between - killed by the system, swiped away - would
   * otherwise leave a row that matches the disk (the next scan skips it) and a
   * sync state that never learns of the change. `SyncQueue.enqueueLocalOnlyFiles`
   * queues every `local_ahead` row that has nothing queued.
   */
  private rowSyncState(indexed: string, externallyModified: boolean): string {
    return externallyModified ? "local_ahead" : indexed;
  }

  /**
   * Multi-row INSERT in chunks. 150 rows × up to 6 params stays safely under
   * SQLite's conservative 999-host-parameter floor.
   */
  private async executeBatch(
    prefix: string,
    rowPlaceholders: string,
    rows: unknown[][],
    writer: SqlWriter
  ): Promise<void> {
    if (rows.length === 0) return;
    const CHUNK = 150;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const slice = rows.slice(i, i + CHUNK);
      await writer.execute(
        prefix + slice.map(() => rowPlaceholders).join(", "),
        slice.flat() as unknown[]
      );
    }
  }

  /**
   * Indexes ONE file the caller knows was just written — a save, a restore, a
   * pull — without asking its timestamp first (`indexPath` asks, and is the
   * door for "something may have happened at this path").
   * Note: This method opens its own transaction.
   *
   * Every kind of file: a note as a note, anything else as an attachment —
   * the split `inspectPath`, `reconcileFolder` and the full scan make. It
   * used to take notes only and do nothing for the rest, without a word
   * (finding 2026-10-09). The desktop's watcher passed by a moment later and
   * covered for it; the phone has no watcher, and handed this method its
   * databases, its tables and every file a pull or a restore wrote, none of
   * which the index heard of before the next full scan. A path the index
   * never holds (internalPath.ts, an AppleDouble sidecar) and a directory are
   * left alone, as on every other route.
   *
   * Returns whether view-relevant data (title, mode, tags, plainva namespace,
   * frontmatter properties, or the file's links) changed, so the caller can
   * skip the app-wide UI refresh on pure prose edits. Links count: the
   * backlinks panel and the graph cache key off the index version. A file
   * that is no note has none of these: it counts as changed exactly when the
   * index did not know it yet. Nothing indexed returns false.
   */
  async indexFile(fileInfo: VaultFileInfo): Promise<boolean> {
    if (fileInfo.isDirectory || isInternalPath(fileInfo.path)) return false;
    if (await this.isAppleDoubleOnDisk(fileInfo)) return false;
    return this.inPass(async (pass) => {
      // The caller holds a file. A pass that misses it in an older listing
      // does not report it gone, and where it has not decided yet it leaves
      // the row too (stillMine) — also when this pass fails.
      this.touch(fileInfo.path);
      await this.indexOne(fileInfo, pass);
      this.flushCallbacks(pass);
      return pass.metadataChanged;
    });
  }

  /**
   * Internal method that indexes a file without starting a new transaction.
   * Useful for bulk indexing. Always re-reads the file from disk so the index
   * matches exactly what is on disk (incl. content the adapter may have merged).
   */
  private async _indexFileInternal(
    fileInfo: VaultFileInfo,
    pass: IndexPass,
    tx: SqlStatements,
    lookups?: BulkIndexLookups,
    writer: SqlWriter = tx,
    reading?: FileReading
  ): Promise<void> {
    // The hash is the one of the note's BYTES, and its text is a merge base
    // only where it IS the note (`readLocalText`). A note in another encoding
    // — Windows-1252 from an old tool, UTF-16 — is indexed from a reading with
    // replacement characters, which is good enough to find it; kept as the
    // merge base, that reading would be written back by the next merge (see
    // the end of this method). A pass over many files reads first
    // (`readOrLeaveOut`) and hands the reading in.
    const made = reading ?? (await this.readForIndex(fileInfo));
    const vouched = this.vouchedRow(fileInfo, made);
    await this.settleOwed([fileInfo.path], writer);
    const read = made.kind === "text" ? made.read : await readLocalText(this.vaultAdapter, fileInfo.path);
    // UTF-16 read as UTF-8 carries a NUL after every character; without them
    // the reading has the note's headings and links again.
    const content = read.exact ? read.text : read.text.split(NUL).join("");
    const sha256 = read.sha256;
    const existingFileState = lookups
      ? lookups.fileStateByPath.get(fileInfo.path) ?? null
      : // The row at this PATH, whatever id it carries. An in-app move or
        // rename keeps the row's id (SyncQueue.queueRename rewrites only
        // `path`, and relocatePathInIndex does the same), so a row sitting
        // here with an older id IS this file. Looked up by id alone it read
        // as "no row" — the move then counted as a brand-new file: its merge
        // base was overwritten with the current text and a spurious write
        // queued (issue 113). And a row that carries THIS path's id while it
        // sits elsewhere is not this file: it is one the app moved away from
        // here and no pass has read since. A new file under the old name used
        // to take that row for its own — the moved file's creation time, and
        // its title and tags to compare against (finding 2026-10-12).
        await tx.queryOne<{ sync_state: string | null; ctime?: number | null; title?: string | null; mode?: string | null }>(
          `SELECT sync_state, ctime, title, mode FROM files WHERE path = ? COLLATE BINARY`,
          [fileInfo.path]
        );
    const hasPendingQueueOp = lookups
      ? lookups.queuedPaths.has(fileInfo.path)
      : !!(await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? OR new_path = ? LIMIT 1`,
          [fileInfo.path, fileInfo.path]
        ));
    const indexedSyncState = hasPendingQueueOp
      ? "local_ahead"
      : existingFileState?.sync_state || "synced";
    // Creation time must stay STABLE across re-indexing: the stored value wins
    // so a mere save never changes the ctime sort key (the pinboard orders
    // un-arranged cards by ctime — a jumping ctime made it behave like mtime,
    // esp. on cloud-synced/network folders where FS birthtime is unreliable).
    // The adapter's birthtime seeds it on FIRST index, else the file's mtime as
    // a first-seen lower bound (graph time axis, format v3).
    const ctime = existingFileState?.ctime ?? fileInfo.ctime ?? fileInfo.mtime;

    // Detect external modifications before updating state. Buffered and fired AFTER the
    // transaction (the host handler enqueues, which must not nest inside our transaction).
    const oldSyncState = lookups
      ? lookups.syncStateByPath.get(fileInfo.path) ?? null
      : await this.syncRepo.getSyncState(fileInfo.path, tx);
    const knownToIndex = existingFileState !== null;
    const markerNamesThisFile = read.exact && await isMarkerTakenWithoutMark({ text: read.text, sha256 }, oldSyncState);
    const { isNewLocalFile, announce, keepsSyncedBase, externallyModified } = this.judgeSyncState(fileInfo.path, sha256, oldSyncState, knownToIndex, pass, markerNamesThisFile, hasPendingQueueOp);
    const rowSyncState = this.rowSyncState(indexedSyncState, externallyModified);
    // A row is written for the path: a pass that read the index earlier leaves it alone (stillMine).
    this.touch(fileInfo.path);
    // The id the row is written under (rowIdFor), asked after the lookups above.
    const fileId = await this.rowIdFor(fileInfo.path, tx, lookups);

    try {
      // Every note is read, however large: the parse budget reads what would cost the parser more than its budget as
      // text (`inlineParseBudget.ts`, L14). Until L14 a note with one line over 10 000 characters lost its links, its
      // tags and its properties here altogether.
      const ast = parseMarkdownAst(content, { preserveObsidianSyntax: true });
      // A note whose budget reading met an inner error is read whole as text (`budgetReadingFailed`): it is kept as a
      // note the parse could not read, below — its text searchable, its row in the table of notes with a part not
      // read, so that a rename reads it — and the pass goes on with the others.
      if (budgetReadingFailed(content)) throw new Error("the note's budget reading met an inner error");
      // With the note: the links and tags of the blocks the parse budget reads as text, read in pieces as a rename reads them (`forEachReadPiece`).
      const extracted = extractLinksAndTags(ast, content);
      const links: any[] = extracted.links;
      const tags: any[] = extracted.tags;
      const fmResult: any = extractFrontmatter(ast);

      let title = fileInfo.name.replace(/\.md$/, "");
      let mode = "obsidian";

      if (fmResult.success && fmResult.data) {
        if (fmResult.data.title) title = this.titleOf(fileInfo.path, fmResult.data.title, title);
        if (fmResult.data.type) mode = "okf";
      }

      // Link rows exactly as they are inserted below: body links (property_key
      // NULL) plus frontmatter relation links. Built up front so the change
      // detection compares the very same values that hit the DB.
      // The seventh column is the line (Build-91 feedback, P7): it existed in
      // the schema and was read by the graph and the backlinks, but never
      // written — every backlink came back without a place. Frontmatter links
      // carry none; they belong to the property, not to a line of prose.
      const linkRows: unknown[][] = links.map((link) => [
        fileId, link.target, link.rawTarget, link.type, link.anchor || null, null, link.line ?? null,
      ]);
      if (fmResult.success && fmResult.data) {
        for (const fmLink of extractFrontmatterLinks(fmResult.data)) {
          linkRows.push([fileId, fmLink.target, fmLink.rawTarget, "wikilink", fmLink.anchor || null, fmLink.propertyKey, null]);
        }
      }

      // Detect whether anything view-relevant changed: title, mode, tags, ANY
      // frontmatter property — or the file's LINKS. Views derive from exactly
      // these — the file tree (title/mode), tag tree (tags), doc icons
      // (plainva.*), `.base` tables/boards (arbitrary frontmatter columns like
      // `status`), and the backlinks panel / graph cache (links: loadGraphCached
      // keys off fileTreeVersion, so a hand-typed [[link]] must bump it or it
      // stays invisible until an app restart). Pure prose typing leaves every
      // signature unchanged and the editor can skip the app-wide
      // fileTreeVersion bump — that fan-out is what made typing lag. FTS is
      // rewritten to the DB regardless (search queries live, no bump needed).
      // Frontmatter is serialized exactly as it is stored below (same strValue
      // rule, sorted), so the comparison against the DB rows is
      // apples-to-apples. Only computed on the single-file path (bulk
      // full-index ignores it).
      if (!lookups) {
        const newTagSig = [...new Set((tags as { name: string }[]).map((tg) => tg.name))].sort().join("\n");
        const newPropPairs: string[] = [];
        if (fmResult.success && fmResult.data) {
          for (const [key, value] of Object.entries(fmResult.data)) {
            const encoded = encodeIndexedProperty(value);
            newPropPairs.push(`${key}\t${encoded.type}\t${encoded.value}`);
          }
        }
        const newPropSig = newPropPairs.sort().join("\n");
        const oldTagRows = await tx.query<{ tag: string }>(
          `SELECT tag FROM tags WHERE file_id = ?`,
          [fileId]
        );
        const oldTagSig = [...new Set(oldTagRows.map((r) => r.tag))].sort().join("\n");
        const oldPropRows = await tx.query<{ key: string; value: string; type: string }>(
          `SELECT key, value, type FROM properties WHERE file_id = ?`,
          [fileId]
        );
        const oldPropSig = oldPropRows.map((r) => `${r.key}\t${r.type ?? "string"}\t${r.value}`).sort().join("\n");
        // In the !lookups branch existingFileState comes from the extended
        // queryOne (has title/mode); the bulk union type does not, hence the cast.
        const efs = existingFileState as { title?: string | null; mode?: string | null } | null;
        let changed =
          !efs ||
          (efs.title ?? null) !== title ||
          (efs.mode ?? null) !== mode ||
          oldTagSig !== newTagSig ||
          oldPropSig !== newPropSig;
        if (!changed) {
          // Multiset compare (duplicates kept — backlinks count them) of the
          // full insert tuple, read BEFORE the cascading DELETE below.
          const linkSig = (target: unknown, raw: unknown, type: unknown, anchor: unknown, propKey: unknown) =>
            [target, raw, type, anchor, propKey].map((v) => String(v ?? "")).join("\t");
          const newLinkSig = linkRows.map((r) => linkSig(r[1], r[2], r[3], r[4], r[5])).sort().join("\n");
          const oldLinkRows = await tx.query<{
            target_path: string; target_raw: string; link_type: string; anchor: string | null; property_key: string | null;
          }>(
            `SELECT target_path, target_raw, link_type, anchor, property_key FROM links WHERE source_id = ?`,
            [fileId]
          );
          const oldLinkSig = oldLinkRows
            .map((r) => linkSig(r.target_path, r.target_raw, r.link_type, r.anchor, r.property_key))
            .sort()
            .join("\n");
          changed = oldLinkSig !== newLinkSig;
        }
        pass.metadataChanged = changed;
      }

      // Delete existing data for this file. The `OR path = ?` is not redundant:
      // `id` is sha256(path), but a row can carry an id derived from a DIFFERENT
      // path — `SyncQueue.queueRename` rewrites `path` in place and leaves `id`
      // alone (it must: `id` is the cascade parent of links/tags/properties).
      // Without this clause the DELETE misses that row and the INSERT below
      // collides on the UNIQUE path, which rolls back the whole atomic batch and
      // leaves the index permanently poisoned (issue #34).
      // Each deleted row takes its search row with it, by number (the trigger
      // `files_takes_its_full_text_row`, db/fullTextRows.ts). Named by path,
      // that delete read the whole search table on every save.
      await writer.execute(`DELETE FROM files WHERE id = ? OR path = ?`, [fileId, fileInfo.path]);

      // Insert into files
      await writer.execute(
        `INSERT INTO files (id, path, title, sha256, mtime_local, ctime, size_bytes, is_cached, mode, stamp_vouched, sync_state, fts_rowid)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0)`,
        [fileId, fileInfo.path, title, sha256, fileInfo.mtime, ctime, fileInfo.size, mode, vouched, rowSyncState]
      );

      // Insert into fts_notes — with the character-pair form of text written
      // without spaces (empty for other scripts), see spacelessText.ts.
      // Under the number of the row just inserted (db/fullTextRows.ts).
      await writer.execute(
        INSERT_FULL_TEXT_ROW,
        [content, title, fileInfo.path, segmentedIndexText(content), segmentedIndexText(String(title ?? "")), fileInfo.path]
      );
      // The note's tasks, from the same text (db/noteTasks.ts).
      await this.writeNoteTasks(fileInfo.path, sha256, content, writer);

      // Update sync state ONLY if this is a newly discovered file (an orphaned
      // row counts as none, see judgeSyncState). We must not overwrite
      // local_sha256 for existing files during index, as it would destroy the
      // knowledge of the "base text" for 3-way merges. A base the sync
      // recorded is never ours to write: only the local marker is renewed.
      //
      // Nor one the sync recorded after this pass looked at the row: the
      // statement itself leaves the text of a row that carries a base hash
      // by now (Sammelplan § 3.102 no. 3). A first upload that ended while a
      // full pass was under way got the text of a later version under its
      // own hash — the row named one version and held another.
      if (isNewLocalFile) {
        if (keepsSyncedBase) await this.syncRepo.updateLocalHash(fileInfo.path, sha256, writer);
        else await this.syncRepo.updateLocalHashAndUnsyncedBaseText(fileInfo.path, sha256, content, writer);
      }

      // Insert links (rows built above): ONE multi-row batch — inserting row
      // by row was 10-30 additional IPC round-trips per file (P2.4).
      await this.executeBatch(
        `INSERT INTO links (source_id, target_path, target_raw, link_type, anchor, property_key, line_number) VALUES `,
        `(?, ?, ?, ?, ?, ?, ?)`,
        linkRows,
        writer
      );

      // Insert tags
      await this.executeBatch(
        `INSERT OR IGNORE INTO tags (file_id, tag) VALUES `,
        `(?, ?)`,
        tags.map((tag) => [fileId, tag.name]),
        writer
      );

      // Insert properties
      if (fmResult.success && fmResult.data) {
        const propRows: unknown[][] = [];
        for (const [key, value] of Object.entries(fmResult.data)) {
          const encoded = encodeIndexedProperty(value);
          propRows.push([fileId, key, encoded.value, encoded.type]);
        }
        await this.executeBatch(
          `INSERT INTO properties (file_id, key, value, type) VALUES `,
          `(?, ?, ?, ?)`,
          propRows,
          writer
        );
      }
    } catch (e) {
      console.warn(`Failed to parse and index ${fileInfo.path}:`, e);
      // A delete and an insert, not a REPLACE: a REPLACE deletes without
      // firing delete triggers, and the search row of the row it replaced
      // would stay behind. The note's text stays searchable under the new
      // row — not a stale reading of it.
      await writer.execute(`DELETE FROM files WHERE id = ? OR path = ?`, [fileId, fileInfo.path]);
      await writer.execute(
        `INSERT INTO files (id, path, title, sha256, mtime_local, ctime, size_bytes, is_cached, mode, stamp_vouched, sync_state, fts_rowid)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'obsidian', ?, ?, 0)`,
        [fileId, fileInfo.path, fileInfo.name, sha256, fileInfo.mtime, ctime, fileInfo.size, vouched, rowSyncState]
      );
      await writer.execute(
        INSERT_FULL_TEXT_ROW,
        [content, fileInfo.name.replace(/\.md$/, ""), fileInfo.path, segmentedIndexText(content), segmentedIndexText(fileInfo.name.replace(/\.md$/, "")), fileInfo.path]
      );
      await this.writeNoteTasks(fileInfo.path, sha256, content, writer);
      if (!oldSyncState) {
        await this.syncRepo.updateLocalHashAndUnsyncedBaseText(fileInfo.path, sha256, content, writer);
      }
    }

    // What was indexed for a note in another encoding is a READING of it, not
    // the note. Where this pass just recorded that reading as the merge base —
    // or found one in a row an earlier file left under this name — the base
    // text goes: such a note has the hash of its bytes and nothing to merge
    // against (`mergeableText`).
    if (!read.exact && (isNewLocalFile || !oldSyncState)) {
      await this.syncRepo.clearBaseText(fileInfo.path, writer);
    }
    // And the row says the version it now names is no text (§ 3.86 no. 2):
    // no reading of it was handed out, so a text written over the file once
    // another program made it UTF-8 again did not start from it.
    if (!read.exact && isNewLocalFile) {
      await this.syncRepo.markNotText(fileInfo.path, sha256, writer);
    }

    // A brand-new local file is indexed (and visible) but was never enqueued for sync.
    // Buffer it; the host is notified after the transaction commits (see flush below).
    // Not one the remote holds already (lever A5, judgeSyncState).
    if (announce) {
      pass.newLocalFiles.push(fileInfo.path);
    }
  }

  /**
   * Lightweight indexing for non-markdown attachments (images, PDFs, …). Registers them
   * in the `files` table (mode='attachment') with a byte hash so they show in the tree,
   * get change-detected and — via the new/external callbacks — enqueued for sync. No
   * FTS/links/tags/properties parsing and no base_text (binary has no 3-way merge).
   */
  private async _indexAttachmentInternal(
    fileInfo: VaultFileInfo,
    pass: IndexPass,
    tx: SqlStatements,
    lookups?: BulkIndexLookups,
    writer: SqlWriter = tx,
    reading?: FileReading
  ): Promise<void> {
    // Text-like non-.md files (e.g. `.base`, `.canvas`) must be hashed the SAME way the
    // conflict-aware adapter and sync worker hash them, and need a base_text for 3-way
    // merges. Hashing them as raw bytes here, next to a write path that hashed the text
    // it had read, once produced a permanent hash mismatch, which made every save of a
    // `.base` file create a spurious .CONFLICT. The two agree for UTF-8 text — the hash
    // of the text IS the hash of the bytes — and `readLocalText` gives that one hash.
    // A file that is text by its name and not by its bytes (a `.csv` in Windows-1252,
    // a `.txt` in UTF-16) has the hash of its bytes and no base_text, like the truly
    // binary files (images, PDFs, …).
    const textLike = isTextFile(fileInfo.path);
    const { sha256, textContent, vouched } = await this.attachmentContent(fileInfo, textLike, reading);
    await this.settleOwed([fileInfo.path], writer);

    const existingFileState = lookups
      ? lookups.fileStateByPath.get(fileInfo.path) ?? null
      : // The row at this PATH, exactly as for a note (issue 113): a file
        // moved or renamed in the app keeps the id of its old path. Asked by
        // id alone, a database or a table that had just been moved read as
        // unknown to the index — its sync row (which travels with the move)
        // as orphaned, the file as brand-new: announced for an upload nobody
        // needed, its creation time reset, and its merge base replaced by
        // the current text (finding 2026-10-09; the fix for notes had left
        // this route behind).
        await tx.queryOne<{ sync_state: string | null; ctime?: number | null }>(
          `SELECT sync_state, ctime FROM files WHERE path = ? COLLATE BINARY`,
          [fileInfo.path]
        );
    const hasPendingQueueOp = lookups
      ? lookups.queuedPaths.has(fileInfo.path)
      : !!(await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? OR new_path = ? LIMIT 1`,
          [fileInfo.path, fileInfo.path]
        ));
    const indexedSyncState = hasPendingQueueOp
      ? "local_ahead"
      : existingFileState?.sync_state || "synced";
    // Creation time must stay STABLE across re-indexing: the stored value wins
    // so a mere save never changes the ctime sort key (the pinboard orders
    // un-arranged cards by ctime — a jumping ctime made it behave like mtime,
    // esp. on cloud-synced/network folders where FS birthtime is unreliable).
    // The adapter's birthtime seeds it on FIRST index, else the file's mtime as
    // a first-seen lower bound (graph time axis, format v3).
    const ctime = existingFileState?.ctime ?? fileInfo.ctime ?? fileInfo.mtime;

    const oldSyncState = lookups
      ? lookups.syncStateByPath.get(fileInfo.path) ?? null
      : await this.syncRepo.getSyncState(fileInfo.path, tx);
    const knownToIndex = existingFileState !== null;
    const markerNamesThisFile = textContent !== null && await isMarkerTakenWithoutMark({ text: textContent, sha256 }, oldSyncState);
    const { isNewLocalFile, announce, keepsSyncedBase, externallyModified } = this.judgeSyncState(fileInfo.path, sha256, oldSyncState, knownToIndex, pass, markerNamesThisFile, hasPendingQueueOp);
    const rowSyncState = this.rowSyncState(indexedSyncState, externallyModified);
    this.touch(fileInfo.path);
    // The id the row is written under (rowIdFor), asked after the lookups above.
    const fileId = await this.rowIdFor(fileInfo.path, tx, lookups);
    // What `indexFile` hands back: nothing a view draws from changes for a
    // file the index already held. Only the single-file route is asked.
    if (!lookups) pass.metadataChanged = existingFileState === null;

    // `OR path = ?` for the same reason as in _indexFileInternal: a renamed row
    // keeps its old id, so deleting by id alone would leave it and the INSERT
    // would collide on the UNIQUE path (issue #34). A row of that id may be a
    // note an in-app rename moved to another name: its search row goes with it
    // (the delete trigger, db/fullTextRows.ts).
    await writer.execute(`DELETE FROM files WHERE id = ? OR path = ?`, [fileId, fileInfo.path]);
    await writer.execute(
      `INSERT INTO files (id, path, title, sha256, mtime_local, ctime, size_bytes, is_cached, mode, stamp_vouched, sync_state, fts_rowid)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 0)`,
      [fileId, fileInfo.path, fileInfo.name, sha256, fileInfo.mtime, ctime, fileInfo.size, "attachment", vouched, rowSyncState]
    );

    if (isNewLocalFile) {
      if (textLike && textContent !== null && !keepsSyncedBase) {
        // Text-like file: store a base_text so it is mergeable, matching the
        // write path — unless a sync recorded a base since this pass looked
        // at the row (as for a note above).
        await this.syncRepo.updateLocalHashAndUnsyncedBaseText(fileInfo.path, sha256, textContent, writer);
      } else {
        // Hash only — true binary files have no base_text, and a text file the
        // sync knows keeps the base the sync recorded (see judgeSyncState).
        await this.syncRepo.updateLocalHash(fileInfo.path, sha256, writer);
      }
      // Not one the remote holds already (lever A5, judgeSyncState).
      if (announce) pass.newLocalFiles.push(fileInfo.path);
    }

    // Text by its name and not by its bytes: no base_text either — not even
    // the one an earlier file under this name left in its row.
    if (isNewLocalFile && textLike && textContent === null) {
      await this.syncRepo.clearBaseText(fileInfo.path, writer);
      // …and the row says that version is no text (§ 3.86 no. 2, as for a note above).
      await this.syncRepo.markNotText(fileInfo.path, sha256, writer);
    }
  }

  /**
   * Watcher-driven single-path refresh (P2.5): index, refresh or de-index
   * exactly ONE path instead of running a full-vault scan per event batch (the
   * former behavior — a recursive IPC listing of the whole vault after every
   * save echo). Returns "needs-full-scan" for directories (renames/creates of
   * folders change many paths at once; the caller falls back to the full scan).
   */
  /**
   * The title the index holds for a note: the one its properties give, but
   * the file's name for a template whose title holds a placeholder the engine
   * fills in (`templateNotes`, B26).
   */
  private titleOf<T>(path: string, given: T, fileName: string): T | string {
    return this.templateNote(path) && holdsTemplateToken(String(given)) ? fileName : given;
  }

  /**
   * Which notes are templates from now on (`VaultIndexerOptions.templateNotes`)
   * — a setting changed, in this window or another. The notes whose title
   * that changes are read again (`retitleTemplateNotes`).
   */
  async setTemplateNotes(templateNotes: (path: string) => boolean): Promise<number> {
    this.templateNote = templateNotes;
    return this.retitleTemplateNotes();
  }

  /**
   * Reads again every note whose title in the index is not the one
   * `templateNotes` gives it now: a template indexed with `{{title}}` as its
   * title before (an index built before B26, or before its folder was the
   * templates folder), or a note that is no template any more. Only notes
   * whose properties give a title with a placeholder can be such a note, and
   * one query finds them; where every title stands as it should, nothing is
   * read and nothing is written. Returns how many notes were read again.
   */
  async retitleTemplateNotes(): Promise<number> {
    const rows = await this.dbAdapter.query<{ path: string; title: string | null; type: string | null; value: string | null }>(
      `SELECT f.path AS path, f.title AS title, p.type AS type, p.value AS value
         FROM files f JOIN properties p ON p.file_id = f.id AND p.key = 'title'
        WHERE p.value LIKE '%{{%}}%' AND f.is_deleted = 0`,
    );
    const stale: string[] = [];
    for (const row of rows) {
      const given = decodeIndexedProperty(row.type, row.value);
      if (!given) continue;
      const fileName = (row.path.split("/").pop() ?? row.path).replace(/\.md$/, "");
      const wanted = String(this.titleOf(row.path, given, fileName));
      if (wanted !== String(row.title ?? "")) stale.push(row.path);
    }
    for (const path of stale) {
      await this.inPass(async (pass) => {
        const info = await this.lookAt(path);
        if (!info || info.isDirectory) return;
        await this.indexOne(info, pass);
        this.flushCallbacks(pass);
      });
    }
    return stale.length;
  }

  async indexPath(path: string): Promise<"indexed" | "removed" | "unchanged" | "needs-full-scan"> {
    const outcome = await this.inspectPath(path);
    return outcome === "directory" || outcome === "folder-gone" ? "needs-full-scan" : outcome;
  }

  /**
   * `indexPath`, but saying WHICH folder case it met instead of folding both
   * into "needs-full-scan" (issue #122). The two are not the same thing:
   *  - `directory` — the path is a folder that exists. Whether that needs a
   *    full scan depends on what happened to it: created, renamed or moved in,
   *    many paths changed at once; merely reported as modified — which Windows
   *    does for the parent of every file written, the app's own saves
   *    included — nothing below it moved, and a flat look at the folder is
   *    enough. Only the caller knows the event, so it decides.
   *  - `folder-gone` — nothing is on disk, but indexed files still live under
   *    the path: a folder deleted or moved away outside Plainva. That always
   *    needs the full scan, which purges the rows and reports every deletion
   *    to the sync layer.
   */
  async inspectPath(path: string): Promise<"indexed" | "removed" | "unchanged" | "directory" | "folder-gone"> {
    if (isInternalPath(path)) return "unchanged";
    return this.inPass((pass) => this.inspectPathIn(path, pass));
  }

  private async inspectPathIn(path: string, pass: IndexPass): Promise<"indexed" | "removed" | "unchanged" | "directory" | "folder-gone"> {
    // A look that fails throws (`lookAt`): nothing is known about the path,
    // its row stays and nobody is told. The caller sees a pass that could not
    // be made, as for any other failure in here; the two that follow files
    // on their own — the desktop's watcher queue, the phone's door — come again.
    const info = await this.lookAt(path);

    if (!info) {
      // Gone from disk. Asked and answered in ONE transaction of this pass's
      // own, and reported once that is through (finding 2026-10-12). On a
      // database with a single connection — the phone's — a statement outside
      // a transaction rides in whichever one is open. There the row's removal
      // was reported, the sync worker's "that deletion was mine" spent — and
      // the row back in the index when that transaction (a full scan's) was
      // rolled back, for the next scan to report to a register that had
      // answered already. And the question itself could be answered wrongly:
      // a scan's own removal of the row, not committed yet, read as "nothing
      // here", and nobody came back when that scan failed. A second
      // transaction waits for the first in both shells (the phone's since
      // 2026-10-12, when its adapter stopped passing the plugin's refusal on),
      // so this pass waits its turn.
      // The row that goes, for whoever asks whose deletion this was.
      let gone: IndexedRowStamp | undefined;
      const outcome = await this.dbAdapter.transaction(async (tx): Promise<"reported" | "removed" | "unchanged" | "folder-gone"> => {
        // Only fire the deletion flow if it was actually indexed.
        const known = await tx.queryOne<{ mtime_local: number | null }>(
          `SELECT mtime_local FROM files WHERE path = ?`,
          [path]
        );
        if (known && (await this.isVanishedAppleDouble(path, tx))) {
          // An AppleDouble sidecar an older version indexed: the header can no
          // longer be read, so the path-only rule decides (systemJunk.ts). It
          // leaves the index without a word to the sync layer — the copy in the
          // cloud stays where it is (E10).
          await this.deleteIndexRows([path], tx);
          return "removed";
        }
        if (!known) {
          // No exact row: this may have been a FOLDER — folders never get files rows,
          // only their contained files do. If any indexed file still lives under the
          // vanished path, the folder was deleted externally: hand off to the full
          // scan, which purges the stale child rows and fires onLocalFileDeleted for
          // each (so remote deletes propagate). The trailing "/" keeps a deleted FILE
          // named "a" from matching a sibling "a.md" or a folder "ab/".
          const child = await tx.queryOne<{ id: string }>(
            `SELECT id FROM files WHERE path LIKE ? ESCAPE '\\' LIMIT 1`,
            [escapeLikePrefix(path) + "/%"]
          );
          // A new file that went again before any pass wrote it: a reading of
          // it begun before this look — a full scan reads ahead of its
          // transactions — does not bring a row back (`changesSince`). Only
          // here: where a row goes, its trigger notes it; where the path is
          // somebody else's, nothing happens to it.
          if (child) return "folder-gone";
          await noteIndexChange([path], tx);
          return "unchanged";
        }
        // Somebody indexed the path, or reported it, since this pass began: not this pass's any more.
        if (this.stillMine([path], pass).length === 0) return "unchanged";
        // The look at the disk may be seconds old by now — where a second
        // transaction waits, this pass stood behind a full scan. A file that
        // is back is left alone; its own event, or the next pass, indexes it.
        // And only a file that is PROVEN gone leaves: a look that fails now
        // throws, and "not found" proves nothing in a vault whose own folder
        // is away. That folder is asked before AND after the look: a share
        // that comes back or drops once in between answers one of the two
        // (one that drops and returns between the two questions does not).
        if (!(await this.vaultIsThere()) || (await this.lookAt(path)) || !(await this.vaultIsThere())) return "unchanged";
        await this.deleteIndexRows([path], tx);
        await this.markRemoved([path], tx);
        gone = indexedRowStamp(known.mtime_local);
        return "reported";
      });
      if (outcome !== "reported") return outcome;
      this.reportRemoved([path], pass.since, () => gone);
      return "removed";
    }
    if (info.isDirectory) return "directory";

    if (await this.isAppleDoubleOnDisk(info)) {
      // macOS metadata, not a note (E10). A row an older version wrote goes,
      // silently: nothing was deleted, the file only stopped counting.
      const had = await this.dbAdapter.queryOne<{ id: string }>(`SELECT id FROM files WHERE path = ?`, [path]);
      if (!had) return "unchanged";
      await this.deleteIndexRows([path], this.dbAdapter);
      return "removed";
    }

    // The file is there. Whoever read the index before this moment and misses
    // the file in an older listing does not report it gone, and where it has
    // not decided yet it leaves the row too (stillMine) — also when this pass
    // does not get to write.
    this.touch(path);

    // Same mtime and size as indexed -> the event is an echo (our own save
    // already re-indexed the file, or a no-op touch): skip the re-parse —
    // unless the row's timestamp is to be confirmed now (`confirmationDue`):
    // one reading, and the row is confirmed or the file indexed as it is.
    const knownRow = await this.dbAdapter.queryOne<ComparedRow>(
      `SELECT mtime_local, size_bytes, sha256, stamp_vouched FROM files WHERE path = ?`,
      [path]
    );
    // A file owed a reading (`READS_PER_PATH`) is read whatever its row says.
    if (rowMatches(knownRow, info) && !this.owedPaths?.has(path)) {
      if (!this.confirmationDue(info, knownRow)) return "unchanged";
      const reading = await this.readForIndex(info);
      if (readingConfirms(knownRow, info, reading)) {
        await this.dbAdapter.execute(CONFIRM_ROW_SQL, confirmRowParams(info, reading));
        this.unconfirmed.delete(path);
        return "unchanged";
      }
    }

    if (info.name.endsWith(".md") || !isInternalPath(info.path)) await this.indexOne(info, pass);
    this.flushCallbacks(pass);
    return "indexed";
  }

  /**
   * One look at a path: the file or folder that is there, or null when the
   * adapter says nothing is there. A look that failed throws what the adapter
   * threw (finding 2026-10-13).
   *
   * Every failure used to count as "missing". The row left the index, the host
   * was told the file had been deleted and queued its deletion on the remote:
   * a file that was locked for a moment, sat on a share that had dropped or
   * behind a provider that did not answer was deleted on every other device.
   *
   * Absent is what the adapter SAYS is absent — its not-found error, or,
   * where the metadata call failed with something else, its existence check
   * (the desktop adapter asks "is it there" and then reads the metadata; a
   * file removed between the two fails with the platform's own message, and
   * that deletion must not stay in the index for good). Where the existence
   * check fails as well, or says the path is there, the answer is open, and
   * the pass fails with the metadata call's error: the desktop's watcher
   * queue and the phone's `pathReindex` try such a path again and then leave
   * it to the full scan; a caller that indexes a path it just wrote sees the
   * error, as it does when the file cannot be read.
   */
  private async lookAt(path: string): Promise<VaultFileInfo | null> {
    try {
      return await this.vaultAdapter.getFileInfo(path);
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code === "FILE_NOT_FOUND") return null;
      const there = await this.vaultAdapter.exists(path).catch(() => true);
      if (there) throw error;
      return null;
    }
  }

  /**
   * Indexes one file: read first, then written in a transaction of its own
   * (stability plan R1, review M1).
   *
   * The read used to happen inside the transaction. A file on a share that
   * answers slowly, a film of two gigabytes, a folder whose provider fetches
   * the file first: for as long as the read took, every other writer waited
   * for its turn — a save's entry in the sync queue, the sync marking an
   * upload done — and gave up after a minute; on the desktop the transaction
   * that sent nothing for two minutes was rolled back under its body. Nothing
   * is read inside a transaction now.
   *
   * A save that lands between the read and the write is followed by its own
   * pass, whose read begins later; whichever transaction comes first, the
   * reading begun later stands (`claimWrite`). The file's timestamps cannot
   * decide that: another program may set an older one.
   */
  private async indexOne(fileInfo: VaultFileInfo, pass: IndexPass): Promise<void> {
    let info = fileInfo;
    for (let reads = 1; ; reads++) {
      // The last reading is written whatever changed under it (`READS_PER_PATH`).
      const last = reads >= READS_PER_PATH;
      const { mark, release } = await this.takeChangeMark();
      try {
        const from = this.readBegins();
        const reading = await this.readForIndex(info);
        // Removed or moved during it: nothing here to write, and nothing owed.
        if (last && !(await this.stillThere(info.path))) return;
        let undo: (() => void) | null = null;
        const outcome = await this.dbAdapter.transaction(async (tx): Promise<"aside" | "stood" | "wrote"> => {
          // Changed since the read began: read again (`changesSince`).
          const changed = (await this.changesSince(mark, tx))(info.path, mark);
          if (changed && !last) return "aside";
          undo = this.claimWrite(info.path, from);
          if (!undo) return "stood";
          if (info.name.endsWith(".md")) await this._indexFileInternal(info, pass, tx, undefined, tx, reading);
          else await this._indexAttachmentInternal(info, pass, tx, undefined, tx, reading);
          if (changed) await this.owe(info.path, tx);
          return "wrote";
        }).catch((error: unknown) => {
          (undo as (() => void) | null)?.();
          // Rolled back: what it settled or owed is read anew.
          this.owedPaths = null;
          throw error;
        });
        if (outcome !== "aside") return;
      } finally {
        release();
      }
      // The file as it is now: moved or removed meanwhile, there is nothing here to index.
      const now = await this.lookAt(info.path);
      if (!now || now.isDirectory) return;
      info = now;
    }
  }

  /** Whether a file is still where it was read (the last reading, `READS_PER_PATH`); an answer that fails counts as there. */
  private async stillThere(path: string): Promise<boolean> {
    const now = await this.lookAt(path).catch(() => undefined);
    return now === undefined || (now !== null && !now.isDirectory);
  }

  /**
   * Reads a file the way its kind is indexed: as text where its name says so,
   * else as bytes. `seenAt`: when the caller saw the file as `fileInfo` lists
   * it, on the steady clock — a listing (`readingVouches`).
   */
  private async readForIndex(fileInfo: VaultFileInfo, seenAt?: number): Promise<FileReading> {
    const began = this.clock();
    const seenSince = this.seenSince(fileInfo, Math.min(seenAt ?? began, began));
    if (readsAsText(fileInfo)) {
      return { kind: "text", read: await readLocalText(this.vaultAdapter, fileInfo.path), began, seenSince };
    }
    // The hash only: on a phone the bytes of a picture would cross the WebView bridge for it.
    return { kind: "bytes", sha256: await contentSha256Of(this.vaultAdapter, fileInfo.path), began, seenSince };
  }

  /**
   * What the row written from a reading says of its timestamp (`stamp_vouched`):
   * confirmed where the reading vouches for it, else not yet — and then the
   * indexer comes back to the file once its tick is over (`readingVouches`).
   */
  private vouchedRow(fileInfo: VaultFileInfo, reading: FileReading): 0 | 1 {
    if (readingVouches(reading, fileInfo.mtime)) {
      this.unconfirmed.delete(fileInfo.path);
      return 1;
    }
    this.awaitConfirmation(fileInfo, reading.seenSince);
    return 0;
  }

  /** What an attachment is indexed with: the hash of its bytes, and its text where it is one. */
  private async attachmentContent(
    fileInfo: VaultFileInfo,
    textLike: boolean,
    reading?: FileReading,
  ): Promise<{ sha256: string; textContent: string | null; vouched: 0 | 1 }> {
    const read = reading ?? (await this.readForIndex(fileInfo));
    const vouched = this.vouchedRow(fileInfo, read);
    if (read.kind === "bytes") return { sha256: read.sha256, textContent: null, vouched };
    return { sha256: read.read.sha256, textContent: textLike && read.read.exact ? read.read.text : null, vouched };
  }

  /**
   * Reads one file for a pass over many — the full scan, a folder re-read —
   * or leaves it out of that pass (issue #125).
   *
   * Such a pass used to end at the first file whose read failed, and with it
   * everything it had found. On an iPhone one link in an iCloud vault that
   * pointed at a folder on the user's Mac did that to every scan: the folder
   * plugin listed the link as a file, its read failed, and the first scan of
   * the vault never completed — the phone ran the vault without an index.
   *
   * A file that is there and cannot be read is now named in `unreadable` and
   * left out; whatever the index held for it stays as it was, and the next
   * pass tries again. A file whose read fails because it is not there any
   * more — gone between the listing and the read, which the adapter's own
   * existence check confirms — is left out without a word: the next pass sees
   * it missing and says so then. Answers nobody can give count as "there".
   * A single path is one question and keeps its answer: a read that fails
   * fails it, and its caller comes again.
   */
  private async readOrLeaveOut(fileInfo: VaultFileInfo, unreadable: VaultWalkSkip[], seenAt?: number): Promise<FileReading | null> {
    try {
      return await this.readForIndex(fileInfo, seenAt);
    } catch (error) {
      // Called off: no file of this vault is "unreadable" for that.
      this.options?.scanSignal?.throwIfAborted();
      const missing = (error as { code?: unknown } | null)?.code === "FILE_NOT_FOUND";
      if (missing && !(await this.vaultAdapter.exists(fileInfo.path).catch(() => true))) return null;
      unreadable.push({ path: fileInfo.path, reason: "unreadable" });
      return null;
    }
  }

  /**
   * Reads one group of the full scan's files, ahead of the loop that writes
   * them (`createReadAhead`): in one call where the adapter has one for it
   * (`readFilesForIndex` — the desktop's bridge into Rust), one by one
   * otherwise. Every file that one call does not answer goes the ordinary way
   * (`readOrLeaveOut`), and so does the whole group where the call fails or
   * answers something it cannot mean: what a file that is gone, refused or no
   * UTF-8 text gets is decided in one place, and a file that cannot be read
   * leaves only itself out. Each read takes its place among this indexer's
   * reads as it begins (`readBegins`, `claimWrite`): the group's call as it
   * is sent, a file sent the ordinary way afterwards as that read begins.
   *
   * Rejects only when the pass was called off.
   */
  private async readScanGroup(group: readonly ScanWork[]): Promise<ScanGroupReading[]> {
    const signal = this.options?.scanSignal;
    signal?.throwIfAborted();
    // A file whose earlier readings were set aside is looked at once more, as
    // it is now: moved or removed meanwhile, whoever did it follows the path.
    const files = await Promise.all(group.map(async ({ file, seenAt, asideBefore = 0 }) => {
      if (asideBefore === 0) return { file, seenAt };
      const now = await this.lookAt(file.path).catch(() => null);
      return now && !now.isDirectory ? { file: now, seenAt: this.clock() } : null;
    }));
    signal?.throwIfAborted();
    const ordinary = async (file: VaultFileInfo, seenAt: number): Promise<ScanGroupReading> => {
      const unreadable: VaultWalkSkip[] = [];
      const from = this.readBegins();
      const reading = await this.readOrLeaveOut(file, unreadable, seenAt);
      return { file, reading, from, unreadable };
    };
    const asked = files.filter((entry): entry is { file: VaultFileInfo; seenAt: number } => entry !== null);
    const many = this.vaultAdapter.readFilesForIndex;
    const answers = new Map<VaultFileInfo, FileReading>();
    let groupFrom = 0;
    if (typeof many === "function" && asked.length > 0) {
      const requests: IndexReadRequest[] = asked.map(({ file }) => ({ path: file.path, text: readsAsText(file) }));
      const began = this.clock();
      groupFrom = this.readBegins();
      const answer = await many.call(this.vaultAdapter, requests).catch(() => null);
      signal?.throwIfAborted();
      if (Array.isArray(answer) && answer.length === requests.length) {
        asked.forEach(({ file, seenAt }, i) => {
          const one = answer[i];
          const seenSince = this.seenSince(file, Math.min(seenAt, began));
          if (one?.kind === "text" && requests[i].text && typeof one.text === "string" && typeof one.sha256 === "string") {
            answers.set(file, { kind: "text", read: { text: one.text, sha256: one.sha256, exact: true }, began, seenSince });
          } else if (one?.kind === "bytes" && !requests[i].text && typeof one.sha256 === "string") {
            answers.set(file, { kind: "bytes", sha256: one.sha256, began, seenSince });
          }
        });
      }
    }
    const out: ScanGroupReading[] = [];
    for (const entry of files) {
      if (!entry) { out.push({ file: null, reading: null, from: this.readBegins(), unreadable: [] }); continue; }
      const answered = answers.get(entry.file);
      out.push(answered ? { file: entry.file, reading: answered, from: groupFrom, unreadable: [] } : await ordinary(entry.file, entry.seenAt));
    }
    return out;
  }

  /**
   * Whether the vault's own folder is there (`exists("")`), asked before a
   * path's absence is taken for a deletion.
   *
   * Where it is not — a network drive that dropped, a removable disk, a picked
   * folder whose provider is away — every path in it honestly answers "not
   * found", and none of that is a deletion. Unknown counts as away. The full
   * scan needs no such question: it judges from a listing of that folder,
   * which fails or reports the folder unreadable.
   *
   * This knows the vault's own folder and nothing below it: a folder mounted
   * or linked INTO the vault whose target dropped, or a vault that is a mount
   * point left behind empty, still answers "not found" in a folder that is
   * there. Nothing here can tell that from a deletion.
   */
  private async vaultIsThere(): Promise<boolean> {
    // And the place it was opened at: the mount point a drive leaves behind
    // on Linux and macOS is a folder that is there, on another device
    // (`vaultFolderIsThere`, review 2026-11-18, F62). Unknown counts as away.
    return (await vaultFolderIsThere(this.vaultAdapter)) === true;
  }

  /**
   * De-indexes one path (files row cascades to links/tags/properties, plus FTS)
   * and tells the host: the door for a file the app itself removed. It always
   * reports — the caller knows the file went, row or no row. A pass that FINDS
   * a file gone is `inspectPathIn`, which asks first whether the path is still
   * its to judge.
   */
  /**
   * Whether a move of `from` the app made never reached the sync queue: the
   * queue's `queueRename` takes the sync rows and the queued uploads of
   * `from` along to the destination in one transaction, so a synced row or
   * an upload still waiting under `from` says the move was not queued. A
   * vault that never synced has neither, and its moves are followed as
   * before; one that no longer syncs hears of the move and queues nothing.
   */
  private async moveNeverQueued(from: string): Promise<boolean> {
    const under = `(path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY)`;
    const args = [from, from + "/", from + "/"];
    try {
      // A row the remote knows: synced before (the index writes rows of its own, with neither).
      const row = await this.dbAdapter.queryOne<{ n: number }>(
        `SELECT 1 AS n FROM sync_state WHERE ${under} AND (base_sha256 IS NOT NULL OR remote_etag IS NOT NULL) LIMIT 1`,
        args
      );
      if (row) return true;
      const write = await this.dbAdapter.queryOne<{ n: number }>(
        `SELECT 1 AS n FROM offline_queue WHERE operation = 'write' AND (file_path = ? COLLATE BINARY OR substr(file_path, 1, length(?)) = ? COLLATE BINARY) LIMIT 1`,
        args
      );
      return !!write;
    } catch {
      // A store without these tables (an index without sync): nothing was to be queued.
      return false;
    }
  }

  async removePathFromIndex(path: string): Promise<void> {
    // Keyed on the PATH, not on sha256(path). `path` is UNIQUE, so this hits
    // exactly the row being de-indexed — including one whose id went stale when
    // its folder was renamed (issue #34, which hardened only the insert side:
    // a delete keyed on the id matched nothing and orphaned the row, leaving a
    // file that is gone from disk in the tree and in search). Deleting by id
    // also reached too far in the other direction: after a rename, sha256 of the
    // OLD path is the id a row now sitting at the NEW path still carries, so
    // de-indexing the old path deleted a note that exists.
    // The row and the mark that it was reported go in one transaction (R22).
    // A reading of the file — or of one in it, for a folder — begun before
    // this does not bring a row back (`changesSince`), also where the index
    // held none yet: the journal's trigger notes the rows that go, and the
    // path itself is noted for a file no pass had written.
    await this.dbAdapter.transaction(async (tx) => {
      await noteIndexChange([path], tx);
      await this.deleteIndexRows([path], tx);
      if (!isInternalPath(path)) await this.markRemoved([path], tx);
    });
    // Same contract as the full scan: sync_state stays (the remote delete must
    // be pushed first); the host reacts via onLocalFileDeleted. Measured from
    // now: the caller knows the file went, whatever a pass under way has read.
    this.reportRemoved([path], this.touchClock);
  }

  /**
   * Follows a move or rename the app made itself (issue 113): the index rows
   * of `from` — and, for a folder, of everything under it — now describe
   * `to`. Nothing is reported to the sync layer: the rename already queued
   * its MOVE, and treating the old path as vanished (removePathFromIndex)
   * queued a DELETE for it besides. Idempotent: rows a queued rename already
   * re-keyed (SyncQueue.queueRename moves `files`, not the search index) are
   * left where they are. A row that happens to sit at a destination path is
   * the stale record of an earlier file there and gives way. The caller
   * re-indexes the destination afterwards (indexPath or the full scan), which
   * finds the row by its path and treats it as the known file it is.
   *
   * Both ends of every row's way count as touched (`stillMine`): a pass that
   * read the index before the move leaves the row at the destination alone,
   * and does not report the source gone — the file is not gone, it moved
   * (finding 2026-10-12). For the rows a queued rename has brought over
   * already, the source is counted back from where they are.
   */
  async relocatePathInIndex(from: string, to: string): Promise<void> {
    if (!from || !to || from === to) return;
    // A move the queue never got (Fehlerliste 0.9.0 A16): its entry was given
    // up after the file was on disk (owedQueueEntries.ts), and the shell
    // carried on because the file landed. Following the rows told nobody: the
    // remote kept the old file and never got the new one, and the next
    // listing brought the old one back here beside the new. Such a move is
    // still followed (the rows keep what they know), and reported as what the
    // disk shows besides — the old path gone, the new one new — the way the
    // next full scan would have found it.
    const unqueued = await this.moveNeverQueued(from);
    let moved: string[] = [];
    const fromPrefix = from + "/";
    const toPrefix = to + "/";
    const move = (p: string): string => (p === from ? to : to + p.substring(from.length));
    const back = (p: string): string => (p === to ? from : from + p.substring(to.length));
    await this.dbAdapter.transaction(async (tx) => {
      // Both ends of the move, as asked: a reading begun before it of a file
      // there, or in a folder there, is older than the move (`changesSince`)
      // — also of a file the index held no row for, which moved with its
      // folder all the same. The rows that move are noted by the journal's trigger.
      await noteIndexChange([from, to], tx);
      // Literal, case-sensitive prefix match — the same rule as queueRename.
      const rows = await tx.query<{ path: string }>(
        `SELECT path FROM files WHERE path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY`,
        [from, fromPrefix, fromPrefix]
      );
      const moving = new Set(rows.map((r) => r.path));
      const stale = rows.map((r) => move(r.path)).filter((p) => !moving.has(p));
      if (stale.length > 0) await this.deleteIndexRows(stale, tx);
      // What was owed a reading moves with its file, a folder's included.
      await this.moveOwed((p) => (p === from || p.startsWith(fromPrefix) ? move(p) : null), tx);
      for (const { path } of rows) {
        await tx.execute(`UPDATE files SET path = ?, mtime_local = 0 WHERE path = ?`, [move(path), path]);
      }
      // Every row now at the destination — moved here just now, or by a
      // queued rename before. A move keeps a row and the search row it names
      // (index format 9, db/fullTextRows.ts): that row takes the path its
      // file's row has, wherever it was named before. A stale search row at a
      // destination went with the stale row above (the delete trigger); no
      // search row outlives its file, so none is left lying there.
      const arrived = await tx.query<{ num: number | null; path: string }>(
        `SELECT ${fullTextRowOf("files")} AS num, path FROM files WHERE path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY`,
        [to, toPrefix, toPrefix]
      );
      for (const { num, path } of arrived) {
        if (num === null || num === undefined) continue;
        await tx.execute(`UPDATE fts_notes SET path = ? WHERE rowid = ? AND path IS NOT ?`, [path, Number(num), path]);
      }
      // Asked only while a pass is under way: nobody else holds an older reading.
      // A move no queue took is reported below, its source by this call: the
      // pass leaves the destination alone either way.
      if (this.openPasses > 0) {
        for (const { path } of arrived) {
          if (!unqueued) this.touch(back(path));
          this.touch(path);
        }
      }
      if (unqueued) await this.markRemoved(arrived.map(({ path }) => back(path)), tx);
      moved = arrived.map(({ path }) => path);
    });
    if (unqueued && moved.length > 0) {
      this.reportRemoved(moved.map(back), this.touchClock);
      for (const path of moved) {
        if (this.openPasses > 0) this.announcedNewAt.set(path, ++this.touchClock);
        this.options?.onNewLocalFile?.(path);
      }
    }
  }

  /**
   * Removes index rows by PATH (never by id — see removePathFromIndex) without
   * telling the sync layer anything. Callers decide whether the removal is a
   * deletion the remote must learn about; this only forgets.
   */
  /**
   * Records, in the transaction that removes their rows, that the index
   * decided these files left the vault and reports them (stability plan R22).
   * The host queues the remote deletion from the report, in a transaction of
   * its own; an app that ends in between leaves the mark, and the first cycle
   * of the next sync queues what is marked (`sync/owedToRemote.ts`). Only
   * what is reported is marked: a path the index removes silently — an
   * internal folder, a sidecar, one that became excluded — never is. Queueing
   * the deletion takes the mark off (`SyncQueue.queueDeletePaths`, the
   * workspace's `enqueue`). An index row written for the path again makes the
   * mark moot; the sweep drops such marks. An older build removes rows
   * without marking: what it left owed stays as inert as it always was.
   */
  private async markRemoved(paths: readonly string[], writer: SqlWriter): Promise<void> {
    const at = this.touchClock;
    for (const path of paths) {
      await writer.execute(`INSERT OR REPLACE INTO ${INDEX_REMOVED_TABLE} (path, removed_at) VALUES (?, ?)`, [path, at]);
    }
  }

  private async deleteIndexRows(paths: string[], writer: SqlWriter): Promise<void> {
    await this.settleOwed(paths, writer);
    const CHUNK = 400;
    for (let k = 0; k < paths.length; k += CHUNK) {
      const slice = paths.slice(k, k + CHUNK);
      const marks = slice.map(() => "?").join(", ");
      // Cascades to links, tags, properties; each row takes its search row
      // with it, by number (the delete trigger, db/fullTextRows.ts).
      await writer.execute(`DELETE FROM files WHERE path IN (${marks})`, slice);
    }
  }

  /**
   * Header verdicts per path, valid while mtime and size stand still. A share
   * where macOS left a sidecar beside every note would otherwise cost one read
   * per sidecar on every full scan — and the focus refresh runs one every 30 s.
   */
  private readonly appleDoubleVerdicts = new Map<string, { mtime: number; size: number; junk: boolean }>();

  /** An existing file whose name has the AppleDouble shape AND whose bytes carry the header. */
  private async isAppleDoubleOnDisk(info: VaultFileInfo): Promise<boolean> {
    if (info.isDirectory || !isAppleDoubleName(info.name)) return false;
    const cached = this.appleDoubleVerdicts.get(info.path);
    if (cached && cached.mtime === info.mtime && cached.size === info.size) return cached.junk;
    let junk: boolean;
    try {
      junk = hasAppleDoubleHeader(await this.vaultAdapter.readBinaryFile(info.path));
    } catch {
      // Called off (indexerCalledOff.ts): the pass ends here, it does not go on without the answer.
      this.options?.scanSignal?.throwIfAborted();
      // Unreadable is not evidence: the file keeps counting as the user's.
      return false;
    }
    this.appleDoubleVerdicts.set(info.path, { mtime: info.mtime, size: info.size, junk });
    return junk;
  }

  /**
   * A VANISHED AppleDouble-shaped path, where the header can no longer be
   * read: junk when its companion (`._x` → `x`) is known to the index or still
   * on disk — exactly when macOS writes one (systemJunk.ts, path-only rule).
   */
  private async isVanishedAppleDouble(path: string, sql: SqlStatements, known?: (p: string) => boolean): Promise<boolean> {
    const slash = path.lastIndexOf("/");
    if (!isAppleDoubleName(path.slice(slash + 1))) return false;
    const companion = `${path.slice(0, slash + 1)}${path.slice(slash + 3)}`;
    if (known) return isAppleDoubleCompanion(path, known);
    const row = await sql.queryOne<{ id: string }>(`SELECT id FROM files WHERE path = ?`, [companion]);
    if (row) return true;
    return this.vaultAdapter.exists(companion).catch(() => false);
  }

  /**
   * Reconciles ONE folder against the disk (issue #110, E8): new and changed
   * files are indexed, and — unlike walking the folder and calling indexPath
   * per entry, which only ever sees what IS there — rows whose file vanished
   * leave the index. Serves the folder refresh (desktop), the watcher's parent
   * check after a rename or removal, and the pull-to-refresh (phone).
   *
   * `recursive: false` looks at the folder's own files, plus the rows under
   * any subfolder that is no longer on disk (a folder moved away outside
   * Plainva); subfolders that still exist are left to their own events.
   *
   * The same safety rules as the full scan hold: an entry the walk could not
   * read protects everything under it, an excluded path (internal, OS junk,
   * AppleDouble) is forgotten without being reported, and only a genuinely
   * vanished file reaches `onLocalFileDeleted`. A folder that is itself gone
   * counts as empty only when the adapter says so (`exists` is false) and the
   * vault's own folder is there (`vaultIsThere`).
   */
  async reconcileFolder(folder: string, opts: { recursive?: boolean } = {}): Promise<FolderReconcileReport> {
    return this.inPass((pass) => this.reconcileFolderIn(folder, opts, pass));
  }

  private async reconcileFolderIn(folder: string, opts: { recursive?: boolean }, pass: IndexPass): Promise<FolderReconcileReport> {
    const recursive = opts.recursive ?? true;
    const root = trimChars(folder.replace(/\\/g, "/"), "/");
    const report: FolderReconcileReport = { indexed: [], removed: [], skipped: [], foldersRemoved: false, foldersChanged: false };
    if (root && isInternalPath(root)) return report;

    let listing: VaultListing;
    try {
      listing = this.vaultAdapter.listDirReport
        ? await this.vaultAdapter.listDirReport(root, recursive)
        : { files: await this.vaultAdapter.listDir(root, recursive), skipped: [] };
    } catch {
      listing = { files: [], skipped: [{ path: root, reason: "unreadable" }] };
    }
    // Every file listed had its timestamp by now (`readingVouches`).
    const listedAt = this.clock();
    let skipped = listing.skipped;
    // The folder itself could not be listed. Proven absent → it is empty (its
    // rows go); anything else → nothing here can be judged.
    if (skipped.some((s) => s.path === root || (!s.path && !root))) {
      const gone = root !== "" && (await this.vaultAdapter.exists(root).then((e) => !e, () => false)) && (await this.vaultIsThere());
      if (!gone) {
        report.skipped = skipped;
        return report;
      }
      listing = { files: [], skipped: [] };
      skipped = [];
      // The folder itself is gone, and so is its place in the folder list.
      if (this.lastScanFolders?.delete(root)) report.foldersChanged = true;
    }
    report.skipped = skipped;

    const inFolder = root ? `${root}/` : "";
    const diskDirs = new Set(listing.files.filter((f) => f.isDirectory).map((f) => f.path));
    if (this.syncScanFolders(inFolder, recursive, diskDirs, skipped)) report.foldersChanged = true;
    const diskFiles = listing.files.filter((f) => !f.isDirectory && !isInternalPath(f.path));
    const appleDouble = new Set<string>();
    for (const f of diskFiles) {
      if (await this.isAppleDoubleOnDisk(f)) appleDouble.add(f.path);
    }
    const onDisk = new Map(diskFiles.filter((f) => !appleDouble.has(f.path)).map((f) => [f.path, f]));

    // The rows this pass answers for. Prefix matching is literal and
    // case-sensitive (substr … COLLATE BINARY, as SyncQueue does): LIKE folds
    // ASCII case, and on a case-sensitive disk "Notes" and "notes" are two
    // folders — a sibling's rows must never look vanished here.
    const underRoot = (extra = "") => root
      ? { where: `substr(path, 1, length(?)) = ? COLLATE BINARY${extra}`, params: [inFolder, inFolder] as unknown[] }
      : { where: `1 = 1${extra}`, params: [] as unknown[] };
    const scoped = new Map<string, number>();
    // The size each row was written with, and whether its timestamp is confirmed (rowMatches, confirmationDue).
    const scopedRow = new Map<string, ComparedRow & { mtime_local: number }>();
    const hold = (r: ComparedRow & { path: string; mtime_local: number }) => {
      scoped.set(r.path, Number(r.mtime_local));
      scopedRow.set(r.path, r);
    };
    if (recursive) {
      const q = underRoot();
      for (const r of await this.dbAdapter.query<ComparedRow & { path: string; mtime_local: number }>(
        `SELECT path, mtime_local, size_bytes, sha256, stamp_vouched FROM files WHERE ${q.where}`, q.params)) hold(r);
    } else {
      // Own files: nothing after the folder's slash contains another slash.
      const own = underRoot(` AND instr(substr(path, length(?) + 1), '/') = 0`);
      for (const r of await this.dbAdapter.query<ComparedRow & { path: string; mtime_local: number }>(
        `SELECT path, mtime_local, size_bytes, sha256, stamp_vouched FROM files WHERE ${own.where}`, [...own.params, inFolder])) hold(r);
      // Subfolders the index knows, by their first segment below the folder.
      const deep = underRoot(` AND instr(substr(path, length(?) + 1), '/') > 0`);
      const segments = await this.dbAdapter.query<{ seg: string }>(
        `SELECT DISTINCT substr(substr(path, length(?) + 1), 1, instr(substr(path, length(?) + 1), '/') - 1) AS seg
           FROM files WHERE ${deep.where}`,
        [inFolder, inFolder, ...deep.params, inFolder]
      );
      for (const { seg } of segments) {
        const sub = `${inFolder}${seg}`;
        if (!seg || diskDirs.has(sub) || isInternalPath(sub)) continue;
        if (skipped.some((s) => !s.path || s.path === sub || sub.startsWith(`${s.path}/`))) continue;
        const prefix = `${sub}/`;
        for (const r of await this.dbAdapter.query<ComparedRow & { path: string; mtime_local: number }>(
          `SELECT path, mtime_local, size_bytes, sha256, stamp_vouched FROM files WHERE substr(path, 1, length(?)) = ? COLLATE BINARY`, [prefix, prefix]))
          hold(r);
        report.foldersRemoved = true;
      }
    }

    const vanished: string[] = [];
    const silent: string[] = [];
    for (const [path, indexedAt] of scoped) {
      if (onDisk.has(path)) continue;
      if (skipped.some((s) => !s.path || s.path === path || path.startsWith(`${s.path}/`))) continue;
      // A row the app moved here and no pass has read since — a move leaves
      // the timestamp at 0 for exactly that — can be younger than the listing
      // above: this pass lists the disk first and reads the index after. Such
      // files were taken for vanished, removed from the index and reported
      // gone under their NEW path while they lay there (finding 2026-10-12).
      // The file itself is asked for; an answer that fails proves nothing.
      if (indexedAt === 0 && (await this.vaultAdapter.exists(path).catch(() => true))) continue;
      const excluded = isInternalPath(path) || appleDouble.has(path)
        || (await this.isVanishedAppleDouble(path, this.dbAdapter, (p) => scoped.has(p) || onDisk.has(p)));
      (excluded ? silent : vanished).push(path);
    }
    const toIndex = [...onDisk.values()].filter((f) => {
      const row = scopedRow.get(f.path);
      return !rowMatches(row, f) || !!this.owedPaths?.has(f.path) || this.confirmationDue(f, row);
    });

    if (vanished.length === 0 && silent.length === 0 && toIndex.length === 0) return report;
    // The files this re-read indexed, and the ones that are there and could not be read (readOrLeaveOut).
    const indexed: string[] = [];
    const unreadable: VaultWalkSkip[] = [];
    // Read before the transaction, not inside it (review M1, `indexOne`).
    const readings: Array<{ f: VaultFileInfo; reading: FileReading; from: number }> = [];
    // What was changed since its read began is read again by its own pass, or the next one (`changesSince`).
    const { mark, release } = await this.takeChangeMark();
    try {
      for (const f of toIndex) {
        const from = this.readBegins();
        const reading = await this.readOrLeaveOut(f, unreadable, listedAt);
        if (reading) readings.push({ f, reading, from });
      }
    } catch (error) {
      release();
      throw error;
    }
    const claims: Array<() => void> = [];
    // The readings set aside: read once more, each in a pass of its own (`indexOne`).
    const aside: string[] = [];
    const mine = await this.dbAdapter.transaction(async (tx) => {
      aside.length = 0;
      // Asked as late as it can be: what another pass indexed or reported
      // since this one began is not this one's to remove (stillMine).
      const mine = new Set(this.stillMine([...vanished, ...silent], pass));
      const changed = await this.changesSince(mark, tx);
      for (const { f, reading, from } of readings) {
        if (changed(f.path, mark)) continue;
        // A reading begun later and written already stands (`claimWrite`).
        const undo = this.claimWrite(f.path, from);
        if (!undo) continue;
        claims.push(undo);
        // Read once more only to confirm its timestamp, and unchanged: no change.
        if (readingConfirms(scopedRow.get(f.path), f, reading)) {
          await tx.execute(CONFIRM_ROW_SQL, confirmRowParams(f, reading));
          this.unconfirmed.delete(f.path);
          continue;
        }
        // Without a timestamp, read to compare its bytes, and they are the row's: no change.
        if (readingStandsUnstamped(scopedRow.get(f.path), f, reading)) continue;
        if (f.name.endsWith(".md")) await this._indexFileInternal(f, pass, tx, undefined, tx, reading);
        else await this._indexAttachmentInternal(f, pass, tx, undefined, tx, reading);
        indexed.push(f.path);
      }
      aside.push(...readings.filter(({ f }) => changed(f.path, mark)).map(({ f }) => f.path));
      // The rows of what went leave last, as in the full scan: a re-read that
      // fails on a file has not removed what it never gets to report.
      await this.deleteIndexRows([...mine], tx);
      await this.markRemoved(vanished.filter((path) => mine.has(path)), tx);
      return mine;
    }).catch((error: unknown) => {
      // One transaction, rolled back: nothing of it stands, and nothing is said.
      for (const undo of claims) undo();
      this.announceWhatStays(pass, { news: 0, mods: 0 });
      throw error;
    }).finally(release);
    for (const path of aside) {
      // Moved or removed meanwhile: whoever did it follows the path. A look that fails proves nothing either way.
      const now = await this.lookAt(path).catch(() => null);
      if (!now || now.isDirectory) continue;
      await this.indexOne(now, pass);
      indexed.push(path);
    }
    this.flushCallbacks(pass);
    this.reportRemoved(vanished.filter((path) => mine.has(path)), pass.since, (path) => indexedRowStamp(scoped.get(path)));
    report.indexed = indexed;
    report.removed = [...vanished, ...silent].filter((path) => mine.has(path));
    if (unreadable.length > 0) report.skipped = [...report.skipped, ...unreadable];
    return report;
  }

  /**
   * Brings the folder list of the last full scan up to date with what a
   * folder reconcile just saw below `inFolder` ("" for the root, else with a
   * trailing slash), and says whether it differed. Flat: the folder's direct
   * subfolders are compared, and a subfolder that is gone takes everything the
   * list held below it along. Recursive: every folder below is compared.
   * A folder under an entry the walk could not read is left as it is.
   */
  private syncScanFolders(inFolder: string, recursive: boolean, diskDirs: Set<string>, skipped: VaultWalkSkip[]): boolean {
    const known = this.lastScanFolders;
    if (!known) return false;
    const unjudged = (p: string) => skipped.some((s) => !s.path || s.path === p || p.startsWith(`${s.path}/`));
    let changed = false;
    const gone: string[] = [];
    for (const folder of known) {
      if (!folder.startsWith(inFolder) || diskDirs.has(folder) || unjudged(folder)) continue;
      const rest = folder.slice(inFolder.length);
      if (!rest) continue;
      if (recursive) {
        gone.push(folder);
        continue;
      }
      const slash = rest.indexOf("/");
      const child = slash < 0 ? folder : folder.slice(0, inFolder.length + slash);
      // Flat: a deeper folder goes only together with the direct subfolder it sits in.
      if (!diskDirs.has(child) && !unjudged(child)) gone.push(folder);
    }
    for (const folder of gone) {
      known.delete(folder);
      changed = true;
    }
    for (const folder of diskDirs) {
      if (isInternalPath(folder) || known.has(folder)) continue;
      known.add(folder);
      changed = true;
    }
    return changed;
  }

  /**
   * What a pass that FAILED still has to say (finding 2026-10-12): what the
   * transactions that went through wrote. A full scan writes in several
   * (performance plan L4); the one that failed took back everything it wrote
   * on both shells (the desktop's transactions are real since stability plan
   * R1). Its finds are cut to what was committed, and said: a new file is
   * queued for upload, a change another program made to a known file goes up.
   * The rows of files that went are removed last by every pass and are never
   * part of it.
   */
  private announceWhatStays(pass: IndexPass, committed: { news: number; mods: number }): void {
    pass.newLocalFiles.length = Math.min(pass.newLocalFiles.length, committed.news);
    pass.externalMods.length = Math.min(pass.externalMods.length, committed.mods);
    this.flushCallbacks(pass);
  }

  /** Fires the new-file and external-modification callbacks of one pass (post-transaction). */
  private flushCallbacks(pass: IndexPass): void {
    if (this.options?.onExternalModification) {
      for (const m of pass.externalMods) this.options.onExternalModification(m.path, m.oldHash, m.newHash);
    }
    if (this.options?.onNewLocalFile) {
      for (const path of pass.newLocalFiles) {
        if ((this.announcedNewAt.get(path) ?? 0) > pass.since) continue;
        this.options.onNewLocalFile(path);
      }
    }
    pass.externalMods = [];
    pass.newLocalFiles = [];
  }

  /**
   * Scans the entire vault and updates the database index.
   * Performance Optimized: Only processes modified or new files, removes deleted ones,
   * and wraps everything in a single bulk transaction.
   */
  private fullScan: Promise<IndexScanReport> | null = null;

  /**
   * The folders the previous full scan saw on disk; null before the first one.
   * What `IndexScanReport.foldersChanged` is measured against.
   */
  private lastScanFolders: Set<string> | null = null;

  /**
   * `trigger` names why the scan runs, for the diagnostics line (`onFullScan`):
   * a short token such as "open", "manual refresh" or "watcher: folder
   * created or renamed" — never a path.
   *
   * A caller gets a scan that BEGAN after its call (open-items plan 3.118).
   * Whoever asks for a full scan has usually just changed something - moved
   * or removed a folder, written a daily note, converted notes - and wants
   * the index to see it. A scan already under way may have read the index and
   * listed the disk before that change, so it is not handed out; the caller
   * gets the scan that follows it. Every caller arriving during one scan
   * shares that one follow-up (its trigger is the first one's), so a burst
   * of requests still costs at most one extra scan.
   */
  indexVaultFull(trigger = "unspecified"): Promise<IndexScanReport> {
    if (!this.fullScan) return this.startFullScan(trigger);
    if (!this.nextFullScan) {
      const next: Promise<IndexScanReport> = this.fullScan
        .catch(() => undefined)
        .then(() => {
          if (this.nextFullScan === next) this.nextFullScan = null;
          // A scan that somebody started in the moment between the two began
          // after every call that is waiting here: joining it is enough.
          return this.fullScan ?? this.startFullScan(trigger);
        });
      this.nextFullScan = next;
    }
    return this.nextFullScan;
  }

  /** The scan that follows the one under way, shared by everyone who asked during it (indexVaultFull). */
  private nextFullScan: Promise<IndexScanReport> | null = null;

  private startFullScan(trigger: string): Promise<IndexScanReport> {
    // The files without a timestamp are compared by the session's first full scan and a manual refresh (`hasStamp`).
    const compareUnstamped = !this.unstampedCompared || trigger === MANUAL_REFRESH_TRIGGER;
    const run = this.inPass((pass) => this.indexVaultFullInternal(pass, compareUnstamped))
      // A full scan reads only what changed; a template whose title the index
      // still holds from before (B26) is read behind it, by one query that
      // writes nothing where every title stands as it should.
      .then(async (report) => {
        if (!this.options?.scanSignal?.aborted) await this.retitleTemplateNotes().catch((e) => console.warn("[VaultIndexer] reading the templates' titles again failed", e));
        return report;
      })
      .then((report) => {
        // Like a failure, not said for a vault that is being closed: a scan
        // past its last look at the signal still gets through, and its
        // notice — or the sweep it lifts — belongs to no open vault.
        if (this.options?.scanSignal?.aborted) return report;
        try {
          this.options?.onFullScan?.({ ...report, trigger });
        } catch (e) {
          console.warn("[VaultIndexer] onFullScan failed", e);
        }
        return report;
      }, (error: unknown) => {
        if (!this.options?.scanSignal?.aborted) {
          try {
            this.options?.onFullScanFailed?.({ trigger, error });
          } catch (e) {
            console.warn("[VaultIndexer] onFullScanFailed failed", e);
          }
        }
        throw error;
      })
      .finally(() => { if (this.fullScan === run) this.fullScan = null; });
    this.fullScan = run;
    return run;
  }

  /** The owner closes the shared database only after an already-started commit. */
  async whenIdle(): Promise<void> {
    // The scan that follows the one under way is part of being busy: a caller
    // is waiting on it, and it reads the index the owner wants to close.
    while (this.fullScan || this.nextFullScan) {
      await (this.nextFullScan ?? this.fullScan)!.catch(() => {});
    }
  }

  /**
   * Whether a full scan has gone through on this index since it was empty
   * (issue 125). The number of rows cannot tell: on the desktop a first scan
   * that fails keeps the rows it had written, after any failed first scan
   * saves and the watcher write rows of their own, and the next start took
   * that index for a whole one — the files the failed scan never reached were
   * then announced as new before the first pull, which is what the deferral
   * of a cold index exists to prevent. A scan that went through counts even
   * where it left out a folder it could not read: an index owed a scan until
   * that folder can be read would hold the task notes of a vault with one
   * dead link back for good. A file that changed during every reading
   * (`READS_PER_PATH`) is no such folder: it is there to be read, the next
   * scan reads it, and until then the index is not complete.
   */
  async indexComplete(): Promise<boolean> {
    if (await this.indexOwed(this.dbAdapter)) return false;
    const owed = await this.dbAdapter.queryOne<{ value?: string | null }>(`SELECT value FROM meta WHERE key = ?`, [OWED_PATHS_KEY]);
    return !owed?.value || owed.value === "[]";
  }

  /** Whether the mark that this index is owed a full scan stands (read with `query`, not a write). */
  private async indexOwed(sql: SqlStatements): Promise<boolean> {
    const rows = await sql.query<{ value?: string | null }>(`SELECT value FROM meta WHERE key = ?`, [INDEX_OWED_KEY]);
    return rows.some((row) => row.value === "1");
  }

  /**
   * "Rebuild the index" (Maintenance, the palette) — one way for both shells
   * (finding 2026-10-12).
   *
   * Every file is read again: the timestamp each row was last read at is
   * forgotten (a move in the app leaves 0 for the same purpose), so the full
   * scan that follows reads every file there is. What cannot be read again
   * stays — a row's creation time (the pinboard orders the cards nobody
   * arranged by it), its sync label, the merge base in its sync row — and a
   * file the sync knows is no new file to announce. A row whose file is gone
   * is removed and reported like in every scan. What belongs to no file goes:
   * search entries, links, tags and properties of rows that are gone.
   *
   * The phone used to run the ordinary scan, which reads only what changed
   * by its timestamp — a note changed under an unchanged timestamp, or
   * indexed wrongly, stayed as it was. The desktop dropped every row first:
   * every file came back as a new one, announced for an upload nobody
   * needed, its creation time and sync label lost, and a row whose file had
   * gone was forgotten without being reported.
   *
   * A scan under way has read the index already and is let finish first; the
   * scan this answers with begins after the reset.
   */
  async rebuildIndex(trigger = "index rebuild"): Promise<IndexScanReport> {
    await this.whenIdle();
    await this.dbAdapter.transaction(async (tx) => {
      await tx.execute(`UPDATE files SET mtime_local = 0`);
      // A search row belongs to the file that names its number and has its
      // path (index format 9); any other is left over — except the sentinel
      // at 0 (db/fullTextRows.ts).
      await tx.execute(
        `DELETE FROM fts_notes WHERE rowid <> 0 AND NOT EXISTS (SELECT 1 FROM files f WHERE f.path = fts_notes.path AND ${fullTextRowOf("f")} = fts_notes.rowid)`
      );
      await tx.execute(`DELETE FROM links WHERE source_id IS NULL OR source_id NOT IN (SELECT id FROM files)`);
      await tx.execute(`DELETE FROM tags WHERE file_id IS NULL OR file_id NOT IN (SELECT id FROM files)`);
      await tx.execute(`DELETE FROM properties WHERE file_id IS NULL OR file_id NOT IN (SELECT id FROM files)`);
    });
    // A scan that began before the reset read the old timestamps and would
    // read only what changed by them; the rebuild waits it out and runs its
    // own. One that begins after the reset reads everything.
    await this.whenIdle();
    return this.indexVaultFull(trigger);
  }

  private async indexVaultFullInternal(pass: IndexPass, compareUnstamped: boolean): Promise<IndexScanReport> {
    const signal = this.options?.scanSignal;
    signal?.throwIfAborted();
    const startedAt = Date.now();
    // What no reading under way can be older than goes (db/indexChanges.ts).
    await this.trimChangeJournal();
    // The row each path has as the scan begins: its timestamp decides what is
    // read again, its rowid tells a row the app moves meanwhile (movedAway).
    const dbFiles = await this.dbAdapter.query<IndexedAtScanStart>(
      `SELECT rowid, path, mtime_local, size_bytes, sha256, stamp_vouched FROM files`
    );
    // An index is owed a full scan from the moment one begins on it empty
    // until one goes through (indexComplete). A scan that gets to write says
    // so with its first batch and takes it back with its last; one that does
    // not go through says so here at the latest.
    const startsEmpty = dbFiles.length === 0;
    try {
      const report = await this.scanFrom(pass, dbFiles, startsEmpty, startedAt, compareUnstamped);
      if (compareUnstamped) this.unstampedCompared = true;
      if (!this.options?.hearsNoChanges || report.added + report.changed === 0) {
        // Once the pass has written all it writes.
        await this.fillTaskTable();
        return report;
      }
      // Once more, against the rows as they are now (`hearsNoChanges`).
      signal?.throwIfAborted();
      const after = await this.dbAdapter.query<IndexedAtScanStart>(
        `SELECT rowid, path, mtime_local, size_bytes, sha256, stamp_vouched FROM files`
      );
      // A pass of its own: what the first one wrote is what this one judges.
      // It does not compare the files without a timestamp again: the first one did (`hasStamp`).
      const again = await this.scanFrom({ newLocalFiles: [], externalMods: [], metadataChanged: true, since: this.touchClock }, after, false, Date.now(), false);
      await this.fillTaskTable();
      return {
        ...again,
        added: report.added + again.added,
        changed: report.changed + again.changed,
        removed: report.removed + again.removed,
        durationMs: Date.now() - startedAt,
        foldersChanged: report.foldersChanged || again.foldersChanged,
      };
    } catch (error) {
      // However far a first scan got — its walk, its lookups, a tail that was
      // its only batch —, the rows that saves and the watcher write after it
      // are no whole index, and the next start must not take them for one.
      // Not when it was called off: the vault is being closed.
      if (startsEmpty && !signal?.aborted) {
        await this.dbAdapter.execute(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, '1')`, [INDEX_OWED_KEY])
          .catch((e: unknown) => console.warn("[VaultIndexer] could not note that the index is owed a full scan", e));
      }
      throw error;
    }
  }

  /** The full scan, against the rows the index held as it began (indexVaultFullInternal). */
  private async scanFrom(pass: IndexPass, dbFiles: readonly IndexedAtScanStart[], startsEmpty: boolean, startedAt: number, compareUnstamped: boolean): Promise<IndexScanReport> {
    const signal = this.options?.scanSignal;
    const dbFileMap = new Map(dbFiles.map(f => [f.path, f]));

    // Prefer the reporting walk so skipped entries (link cycles, unreadable
    // folders) reach the report instead of vanishing silently.
    let skipped: VaultWalkSkip[] = [];
    let diskFiles: VaultFileInfo[];
    if (this.vaultAdapter.listDirReport) {
      const listing = await this.vaultAdapter.listDirReport("", true, { signal });
      diskFiles = listing.files;
      skipped = listing.skipped;
    } else {
      diskFiles = await this.vaultAdapter.listDir("", true, { signal });
    }
    // Every file listed had its timestamp by now (`readingVouches`).
    const listedAt = this.clock();
    signal?.throwIfAborted();
    // The exclusion has to hold HERE, in the shared core, not only in an adapter:
    // only TauriVaultAdapter skips internal folders during the walk, so on mobile
    // (and any host whose adapter lists everything) a `node_modules/pkg/README.md`
    // used to reach the index — markdown was filtered nowhere, attachments were.
    // The adapter-side skip stays as what it is: an optimisation that avoids
    // descending into the folder at all.
    // Everything from here to the report is plain synchronous work over every
    // file of the vault. It shares its thread with the user's typing, so each
    // loop lets go once it has run for a frame's worth of time (issue #122).
    const pause = createYielder();
    const candidates: VaultFileInfo[] = [];
    // The folders on disk: the ones the walk listed, plus every folder a
    // listed file sits in (for an adapter whose listing names files only).
    const folders = new Set<string>();
    for (const f of diskFiles) {
      const p = pause();
      if (p) await p;
      if (isInternalPath(f.path)) continue;
      if (f.isDirectory) {
        folders.add(f.path);
        continue;
      }
      candidates.push(f);
      for (let cut = f.path.lastIndexOf("/"); cut > 0; cut = f.path.lastIndexOf("/", cut - 1)) {
        const parent = f.path.slice(0, cut);
        if (folders.has(parent)) break;
        folders.add(parent);
      }
    }
    // AppleDouble sidecars (`._Note.md` on SMB/exFAT, E10): the header decides,
    // read once per `._*` file — a user's own `._notes.md` stays a note. Only a
    // name of that shape is looked at; every other file costs nothing here.
    const appleDouble = new Set<string>();
    for (const f of candidates) {
      if (!isAppleDoubleName(f.name)) continue;
      if (await this.isAppleDoubleOnDisk(f)) appleDouble.add(f.path);
    }
    signal?.throwIfAborted();
    // Markdown and non-markdown attachments (images, PDFs, …) are both tracked
    // for sync, except internal/VCS data. Conflict copies ARE indexed (kept
    // visible); push targets skip them.
    const diskFilePaths = new Set<string>();
    const mdToIndex: VaultFileInfo[] = [];
    const attachmentsToIndex: VaultFileInfo[] = [];
    let addedCount = 0;
    for (const file of candidates) {
      const p = pause();
      if (p) await p;
      if (appleDouble.has(file.path)) continue;
      diskFilePaths.add(file.path);
      // Equality instead of `>`: restoring an OLDER file version (Explorer copy,
      // backup restore, sync rollback) keeps the old mtime — a strictly-greater
      // check would never re-index it and the stale content would stick around.
      // And the size as well; and a row whose timestamp is not confirmed yet
      // is read once more when its tick is over (`readingVouches`).
      const row = dbFileMap.get(file.path);
      if (rowMatches(row, file) && !this.owedPaths?.has(file.path) && !this.confirmationDue(file, row, compareUnstamped)) continue;
      (file.name.endsWith(".md") ? mdToIndex : attachmentsToIndex).push(file);
    }
    const knownOrPresent = (p: string) => dbFileMap.has(p) || diskFilePaths.has(p);
    // Owed a reading, and neither on the disk nor in the index: nothing is owed
    // for it, and no notice names a file that is not there.
    const ghosts = [...(this.owedPaths ?? [])].filter((p) => !knownOrPresent(p));
    if (ghosts.length > 0) await this.settleOwed(ghosts, this.dbAdapter);
    const filesToDelete: string[] = [];

    // Paths that are indexed but no longer on the disk listing. Two very
    // different reasons land here, and telling them apart is a data-safety
    // matter: a file the user deleted must be mirrored to the remote, while a
    // file that merely became INTERNAL (because a name was added to the
    // exclusion list — issue #70 brought `.venv` and `.rumdl_cache`) must not.
    // Reporting the latter as a deletion would queue thousands of remote
    // deletes for a venv and trip the mass-deletion guard on an existing vault.
    const vanishedFromDisk: string[] = [];
    // A listing of a folder that is no longer the vault's place (the mount
    // point a drive left, F62) proves no deletion: nothing indexed goes.
    const judged = dbFileMap.size === 0 || (await this.vaultIsThere());
    for (const dbPath of judged ? dbFileMap.keys() : []) {
      const p = pause();
      if (p) await p;
      if (!diskFilePaths.has(dbPath)) {
        // An incomplete walk cannot prove a deletion. Keep the known index and
        // remote contents until this path's subtree can actually be inspected.
        if (skipped.some(entry => !entry.path || dbPath === entry.path || dbPath.startsWith(`${entry.path}/`))) continue;
        filesToDelete.push(dbPath);
        // An excluded path (internal, OS junk, an AppleDouble sidecar — present
        // or vanished beside its companion) is forgotten, never reported.
        if (isInternalPath(dbPath) || appleDouble.has(dbPath)) continue;
        if (await this.isVanishedAppleDouble(dbPath, this.dbAdapter, knownOrPresent)) continue;
        vanishedFromDisk.push(dbPath);
      }
    }
    signal?.throwIfAborted();

    const previousFolders = this.lastScanFolders;
    let foldersChanged = previousFolders === null || previousFolders.size !== folders.size;
    if (!foldersChanged) {
      for (const folder of folders) {
        if (!previousFolders!.has(folder)) {
          foldersChanged = true;
          break;
        }
      }
    }

    // The files this scan indexed: the ones it read (readOrLeaveOut).
    let scannedCount = 0;
    // Files that are there and could not be read: left out and named (issue #125).
    const unreadable: VaultWalkSkip[] = [];
    // The rows this scan removes: decided in its transaction (stillMine).
    let removedRows = new Set<string>();
    const report = (): IndexScanReport => {
      // Remembered only by a scan that ran to its end: an aborted or failed
      // one must not become the baseline the next scan is compared with.
      this.lastScanFolders = folders;
      return {
        added: addedCount,
        changed: scannedCount - addedCount,
        removed: removedRows.size,
        skipped: this.withOwed(unreadable.length > 0 ? [...skipped, ...unreadable] : skipped),
        durationMs: Date.now() - startedAt,
        walked: candidates.length,
        foldersChanged,
      };
    };

    if (mdToIndex.length === 0 && attachmentsToIndex.length === 0 && filesToDelete.length === 0) {
      // Nothing to do — but the walk still reports what it skipped, and an
      // index that was owed a scan has had one now.
      if (!startsEmpty && (await this.indexOwed(this.dbAdapter))) await this.dbAdapter.execute(`DELETE FROM meta WHERE key = ?`, [INDEX_OWED_KEY]);
      return report();
    }

    // The scan writes in SHORT transactions, one after the other (performance
    // plan L4, Sammelplan § 3.179 no. 1). It used to hold one transaction from
    // its first read to its last write: on the phone's single connection a
    // save, the sync worker and every write from elsewhere waited behind it,
    // up to a minute on a large vault; the desktop's transactions take turns
    // the same way. Each transaction now writes what was read for about
    // `scanTransactionMs` and lets the others have their turn.
    //
    // No file is read inside a transaction (stability plan R1, review M1 of
    // the tx strand): the files of a transaction are read one after the
    // other BEFORE it opens, as the single-path routes do (`indexOne`). A
    // read used to happen inside: a file on a share that hangs, a placeholder
    // whose provider fetches it first held the write lock for as long — every
    // other writer gave up after ten seconds on the desktop, and the
    // transaction that sent nothing for two minutes was rolled back under the
    // scan. Between a read and its write the file may change, go or move: a
    // reading changed in the database since its read began is set aside and
    // read once more at the end (`changesSince`), and among this indexer's own
    // readings the order of the reads decides whose state stands (`claimWrite`).
    //
    // What a transaction does stays whole: a file is looked up and written
    // inside one, so nothing between two of them sees half a file (the
    // lookups are read anew in every transaction). An interrupted scan leaves
    // the files it wrote with their timestamps: the next scan skips them and
    // does the rest; an index that began empty stays marked as owed one
    // (`INDEX_OWED_KEY`) until a scan gets through. The rows of vanished files
    // go last, with the last transaction, as they always did.
    const work: ScanWork[] = [
      ...mdToIndex.map((file) => ({ file, attachment: false, seenAt: listedAt })),
      ...attachmentsToIndex.map((file) => ({ file, attachment: true, seenAt: listedAt })),
    ];
    const FLUSH_AT = this.options?.scanBatchStatements ?? 4000;
    const TRANSACTION_MS = this.options?.scanTransactionMs ?? 100;
    // At most this many files are looked up for one transaction (bound parameters stay few).
    const LOOKUP_SLICE = 200;
    // Reads in flight at once, and whether the adapter reads many files in one call (`readScanGroup`).
    // A transaction of no time (`scanTransactionMs: 0`) is one file: nothing is read ahead of it.
    const readsAhead = TRANSACTION_MS <= 0 ? 1 : Math.max(1, Math.floor(this.options?.scanReadsAhead ?? SCAN_READS_AHEAD));
    const many = typeof this.vaultAdapter.readFilesForIndex === "function";
    // How far this scan's finds have been handed to the database
    // (`flushed`) and committed with a transaction that went through
    // (`committed`) - what stays when a later one fails (announceWhatStays).
    const flushed = { news: 0, mods: 0 };
    const committed = { news: 0, mods: 0 };
    let owedBefore = false;
    // Where every row sat before the scan wrote anything (a row it reads
    // again gets a new rowid): what `movedAway` asks, with where they sit at
    // the end.
    let rowsBefore: ReadonlyMap<number, string> = new Map<number, string>();
    let next = 0;
    let mdDone = 0;
    let attachmentsDone = 0;
    try {
      for (let first = true, done = false; !done; first = false) {
        // The readings this transaction writes, read before it opens: up to
        // `scanTransactionMs` of reading, `LOOKUP_SLICE` files and
        // `SCAN_TRANSACTION_TEXT` characters of text, at least one file.
        const readings: ScanReading[] = [];
        const began = Date.now();
        let text = 0;
        // The change journal as these reads begin (`changesSince`).
        const { mark, release } = await this.takeChangeMark();
        try {
          // The files this transaction may read are read ahead of the loop
          // below, a few at a time and bounded by bytes (`readAhead.ts`), and
          // handed out in the order of the pass: the rows are written in the
          // order they always were. Only within this transaction: every read
          // begins after the change mark above, and once the transaction's
          // time or text is reached nothing new is read — what was begun is
          // written here.
          const slice = work.slice(next, Math.min(work.length, next + LOOKUP_SLICE));
          // What is held counts against one bound, in characters of text:
          // the readings this transaction took and those still ahead,
          // together at most `SCAN_TRANSACTION_TEXT` — the bound of what a
          // transaction holds. A reading counts by its text once it is in,
          // taken or not; until then by the listing's size in bytes, which is
          // never below the characters of a UTF-8 text of that size. An
          // attachment is only hashed: once in, it holds nothing.
          const ahead = createReadAhead(slice, (group) => this.readScanGroup(group), {
            groups: many ? (readsAhead > 1 ? SCAN_GROUPS_AHEAD : 1) : readsAhead,
            groupSize: many ? Math.min(readsAhead, SCAN_GROUP_SIZE) : 1,
            maxWeight: SCAN_TRANSACTION_TEXT,
            weightOf: (item) => Math.max(0, item.file.size ?? 0),
            weighResult: (read) => (read.reading?.kind === "text" ? read.reading.read.text.length : 0),
            holdTaken: true,
            signal,
          });
          let reached = false;
          let taken = 0;
          try {
            for (; taken < slice.length; taken++) {
              if (reached && !ahead.started(taken)) break;
              const { attachment, asideBefore = 0 } = slice[taken];
              if (asideBefore > 0) {
                // Looked at once more as its read began (`readScanGroup`).
              } else if (!attachment) {
                if (this.options?.onProgress) {
                  this.options.onProgress(mdDone + 1, mdToIndex.length, slice[taken].file.path);
                }
                if (mdDone % 10 === 0) {
                  // Yield to event loop to allow UI updates
                  await new Promise(r => setTimeout(r, 0));
                  // A vault that is being left is not written any further (3.120):
                  // the loop used to run to its end for a vault nobody had open, and
                  // the open that was called off went on behind it.
                  signal?.throwIfAborted();
                }
                mdDone++;
              } else {
                // Attachment registration (lightweight, no parsing/FTS)
                if (attachmentsDone % 20 === 0) {
                  await new Promise(r => setTimeout(r, 0));
                  signal?.throwIfAborted();
                }
                attachmentsDone++;
              }
              const { file, reading, from, unreadable: notRead } = await ahead.take(taken);
              signal?.throwIfAborted();
              // Named in the order of the pass, whatever order the reads came back in.
              unreadable.push(...notRead);
              if (!file) continue;
              // The last reading is written whatever changed under it (`READS_PER_PATH`) — not for a file removed or moved during it.
              if (reading && asideBefore + 1 >= READS_PER_PATH && !(await this.stillThere(file.path))) continue;
              readings.push({ file, attachment, reading, from, mark, asideBefore });
              if (reading?.kind === "text") text += reading.read.text.length;
              if (!reached && (Date.now() - began >= TRANSACTION_MS || text >= SCAN_TRANSACTION_TEXT)) {
                reached = true;
                ahead.stop();
              }
            }
          } finally {
            ahead.stop();
            next += taken;
          }
          signal?.throwIfAborted();
          const claims: Array<() => void> = [];
          await this.dbAdapter.transaction(async (tx) => {
            // The scan's writes (file/fts/links/tags/properties rows + the
            // sync_state upsert for new files) are recorded into a buffer and
            // flushed as ONE atomic batch instead of one execute() — one IPC hop,
            // one pooled connection checkout, one auto-commit — per row, which
            // dominated the 20k cold-index budget (Performance_Notes). Reads are
            // pre-loaded in `lookups`, so the batch needs no interleaved reads.
            // Flushed in bounded chunks so a huge vault does not hold every
            // statement in memory or in one giant IPC payload. When the adapter
            // has no runBatch (tests, non-Tauri), the buffer is replayed
            // statement-by-statement in the exact same order.
            const batch: BatchStatement[] = [];
            const sink: SqlWriter = {
              execute: (query: string, params: unknown[] = []) => {
                batch.push({ sql: query, params });
                return Promise.resolve();
              },
            };
            // The flushes run inside this very transaction, on its handle: where a
            // batch is a transaction of its own (the phone's single connection), one
            // sent to the adapter would wait for the scan it belongs to.
            const flush = async () => {
              await runStatementsAtomic(tx, batch);
              batch.length = 0;
              // Each file's finds are noted after its statements: all of them so far are in.
              flushed.news = pass.newLocalFiles.length;
              flushed.mods = pass.externalMods.length;
            };
            // One reading of index, queue and sync rows for these files, as old as
            // the writes below and no older (loadBulkLookups): in the first
            // transaction of the whole index, before the scan has written, in
            // every later one of the files it is about to read.
            const lookups = first ? await this.loadBulkLookups(tx) : await this.loadBulkLookups(tx, readings.map((r) => r.file.path));
            if (first) {
              rowsBefore = lookups.pathByRow;
              // Whether an earlier scan left the index owed one (indexComplete).
              owedBefore = !startsEmpty && (await this.indexOwed(tx));
              // Owed with the first rows, not only once the scan failed: a
              // transaction that went through stays when the scan ends there -
              // the app was closed, the process ended - and no failure is ever said.
              if (startsEmpty) batch.push({ sql: `INSERT OR REPLACE INTO meta (key, value) VALUES (?, '1')`, params: [INDEX_OWED_KEY] });
            }
            signal?.throwIfAborted();
            // Added vs. changed: a file with no row was created outside Plainva, one
            // with a row just moved on. Against the index as it is now — a file
            // whose row the app moved here since the scan began is no new file.
            const counted = (file: VaultFileInfo) => {
              scannedCount += 1;
              if (!lookups.fileStateByPath.has(file.path)) addedCount += 1;
            };
            const changed = await this.changesSince(mark, tx);
            // Set aside in this transaction, to be read once more (`changesSince`); only when it goes through.
            const setAside: ScanWork[] = [];
            for (const { file, attachment, reading, from, asideBefore } of readings) {
              if (!reading) continue;
              // Changed in the database since the read began — saved, moved,
              // removed, by the app or the sync, the file or a folder it lies in:
              // written, the reading could bring back a row for a file that is
              // elsewhere or gone, or report the app's own save as a foreign
              // change. Read once more at the end, up to `READS_PER_PATH`
              // readings; the last is written, and the file stays owed a reading.
              const last = changed(file.path, mark);
              if (last && asideBefore + 1 < READS_PER_PATH) {
                setAside.push({ file, attachment, asideBefore: asideBefore + 1, seenAt: reading.seenSince });
                continue;
              }
              // A reading begun later by another pass and written already stands (`claimWrite`).
              const undo = this.claimWrite(file.path, from);
              if (!undo) continue;
              claims.push(undo);
              // Read once more only to confirm its timestamp, and unchanged: no change.
              if (!last && readingConfirms(dbFileMap.get(file.path), file, reading)) {
                await sink.execute(CONFIRM_ROW_SQL, confirmRowParams(file, reading));
                this.unconfirmed.delete(file.path);
                continue;
              }
              // Without a timestamp, read to compare its bytes, and they are the row's: no change.
              if (!last && readingStandsUnstamped(dbFileMap.get(file.path), file, reading)) continue;
              if (attachment) await this._indexAttachmentInternal(file, pass, tx, lookups, sink, reading);
              else await this._indexFileInternal(file, pass, tx, lookups, sink, reading);
              if (last) await this.owe(file.path, sink);
              counted(file);
              if (batch.length >= FLUSH_AT) await flush();
            }

            work.push(...setAside);
            if (next >= work.length) {
              // Process deletions — LAST, with the transaction that ends the scan
              // (finding 2026-10-12). They used to lead the first batch. Where batches
              // are committed one by one, a scan that failed on a later file had
              // removed the rows by then and never got to report them: the sync rows
              // stayed, no remote deletion was queued, and the next scan no longer
              // knew the paths. Nothing that reads a file comes after this point; a
              // scan that fails before it leaves the rows for the next one.
              //
              // We deliberately do NOT delete sync_state here: a file gone from disk
              // may need a remote delete pushed first (otherwise the next pull would
              // resurrect it). sync_state is cleaned only after the remote delete
              // succeeds; the deletion is surfaced via onLocalFileDeleted after this
              // transaction commits.
              //
              // Keyed on the PATH (issue #110, E8). It used to delete by sha256(path),
              // but a row moved inside Plainva keeps the id of its OLD path
              // (SyncQueue.queueRename rewrites `path` in place) — once such a file was
              // moved again outside Plainva, the delete matched nothing and the stale
              // row survived every full scan: a file that no longer exists stayed in
              // the tree for good. removePathFromIndex was moved to the path for the
              // same reason (issue #34); the full scan had been left behind.
              // The rows this scan removes, asked right before it removes them: a
              // path another pass indexed or reported since this scan read the index
              // — while it read every changed file — is not this scan's to remove
              // (stillMine); nor is a path the app has moved away meanwhile a file
              // that vanished. Two questions, because neither answers alone:
              //  - where the rows sat before the scan wrote, and where they sit
              //    now (movedAway). A row the app moved between two of the scan's
              //    transactions is found by the second - unless the scan has
              //    read the file at the new path since: reading a file again
              //    deletes its row and inserts it under a new rowid, and the
              //    moved row is then gone from both readings;
              //  - so also whether a rename AWAY from the path, or from a folder
              //    it lies in, waits in the queue (`renamedAway`). The queue
              //    keeps it until the move went to the remote; a remote deletion
              //    queued behind it would remove the moved file (finding
              //    2026-10-12). Once the move went up, the next scan decides.
              const moved = this.movedAway(filesToDelete, dbFileMap, { pathByRow: rowsBefore });
              if (!first) for (const path of this.movedAway(filesToDelete, dbFileMap, { pathByRow: await this.rowLocations(tx) })) moved.add(path);
              if (filesToDelete.length > moved.size) for (const path of await this.renamedAway(filesToDelete, tx)) moved.add(path);
              removedRows = new Set(this.stillMine(filesToDelete.filter((path) => !moved.has(path)), pass));
              if (removedRows.size > 0) {
                await this.deleteIndexRows([...removedRows], sink);
                // Marked where they are reported (below, once this commits): R22.
                await this.markRemoved(vanishedFromDisk.filter((path) => removedRows.has(path)), sink);
              }

              // The scan has gone through once its last rows are in: the index
              // owes no more full scan. A file owed a reading is owed it on its
              // own (`OWED_PATHS_KEY`), whoever left it so and when.
              if (startsEmpty || owedBefore) batch.push({ sql: `DELETE FROM meta WHERE key = ?`, params: [INDEX_OWED_KEY] });
              done = true;
            }

            // Flush the tail (all writes when runBatch is unavailable).
            await flush();
          }).catch((error: unknown) => {
            // Rolled back: what it claimed was never written (`claimWrite`).
            for (const undo of claims) undo();
            throw error;
          });
        } finally {
          release();
        }
        committed.news = flushed.news;
        committed.mods = flushed.mods;
      }
    } catch (error: unknown) {
      // What the transactions that went through wrote stays; the one that
      // failed took its flushes back with it, and what it settled or owed is read anew.
      this.announceWhatStays(pass, committed);
      this.owedPaths = null;
      throw error;
    }

    // Fire host callbacks AFTER the transaction so their DB work (enqueue) does not nest
    // inside it.
    this.flushCallbacks(pass);
    // Only genuinely vanished files — a newly excluded path is de-indexed
    // silently (see the split above) — and only the ones whose rows this
    // scan removed.
    this.reportRemoved(
      vanishedFromDisk.filter((path) => removedRows.has(path)),
      pass.since,
      (path) => indexedRowStamp(dbFileMap.get(path)?.mtime_local),
    );
    return report();
  }
}
