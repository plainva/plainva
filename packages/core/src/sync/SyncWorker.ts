import { SyncEngine } from "./SyncEngine.js";
import { ISyncTarget, type ListingMetrics, type PullResult, type RemotePresence } from "./ISyncTarget.js";
import type { OwnDeletionRegister } from "./ownDeletions.js";
import type { SyncStateRepository, SyncState } from "../vault/SyncStateRepository.js";
import { SyncQueue } from "./SyncQueue.js";
import { IVaultAdapter, type VaultFileInfo } from "../vault/IVaultAdapter.js";
import { mergeText, mergeWithoutBase } from "../conflict-resolver.js";
import { classifyTaskNotes, preserveDisplacedTask, taskNotesEquivalent } from "../pim/taskNoteIdentity.js";
import { isTextFile, mergeableText } from "./fileType.js";
import { editorTextOf } from "../textFileShape.js";
import { findCollidingPath, isTwinSpelling, toPathIdentity, type NameCollision } from "./pathIdentity.js";
import { withPathSpellings } from "./spellingSyncTarget.js";
import {
  describeNameCollisions,
  groupNameCollisions,
  resolveTwinSpellings,
  type NameCollisionAction,
  type NameCollisionCase,
  type NameTwinContext,
  type NameTwinResolution,
  type RemoteFacts,
} from "./nameTwins.js";
import { isSealedBlob } from "../crypto/sealedBlob.js";
import { FatalSyncProtocolError } from "../settingsSync/errors.js";
import { isWorkspaceGenesisPath, isWorkspaceNamespacePath } from "../workspace/path.js";
import { classifySyncError, syncErrorMessage, SyncRootMissingError, UnsyncableFileError, type SyncErrorKind } from "./errorKind.js";
import { nextUnsyncableRetry, type UnsyncableEntry } from "./unsyncablePaths.js";
import { localNameRefusal } from "./localNameRefusal.js";
import type { DeletionJournal } from "./deletionJournal.js";
import { withPathMutation } from "../vault/pathMutation.js";
import { CYCLE_STALE_ABANDON_MS } from "./syncStuck.js";
import { isMassDeletion as isMassDeletionOf, MASS_DELETE_MIN, MASS_DELETE_SHARE } from "./massDeletion.js";
import { contentSha256Of } from "../vault/localText.js";
import { ConflictSessions, conflictDiagnostic, type ConflictSessionGate } from "../vault/conflictSession.js";
import { isAppleDoubleCompanion, isSystemJunkPath } from "../vault/systemJunk.js";
import { ownRemovalStamps, type IndexedRowStamp } from "../vault/indexedRowStamp.js";
import { SYNC_BACKOFF_CAP_MS } from "./retryPause.js";

// Re-exported so every existing import keeps working: the rule moved out
// (N1/S2) because the PIM worker asks the same question, not because callers
// should now reach for a different module.
export { classifySyncError, syncErrorMessage, type SyncErrorKind };

/**
 * Fatal protocol reasons kept for the recovery UI (settings-sync plan §3.5),
 * plus the one state that needs a different way out than "retry": the remote
 * folder of a vault that has synced before is gone (finding 2026-09-20).
 */
/**
 * `stalled`: not a failure — the watchdog's notice that a cycle has shown no
 * activity for a while; the cycle goes on (fourth review of O8: the start of
 * an empty vault keeps saying "being loaded" through it).
 */
export type SyncErrorReason = FatalSyncProtocolError["reason"] | "root-missing" | "stalled" | "stuck";

/**
 * The structured reason of a fatal protocol error, or undefined for ordinary
 * failures. The desktop uses it to offer a connection-specific encryption reset
 * in the sync-error dialog (Stilllegen P2) — ordinary failures get no button.
 */
export function syncErrorReason(error: unknown): SyncErrorReason | undefined {
  if (error instanceof SyncRootMissingError) return "root-missing";
  return error instanceof FatalSyncProtocolError ? error.reason : undefined;
}

/**
 * The remote listing contradicts itself (finding 2026-09-20): files it does not
 * carry were asked for one by one and ARE there. Nothing is deleted and nobody
 * is asked — the listing is wrong, not the vault. Facts only; the shell has the
 * language. `empty` marks the case "the listing came back with no file at all".
 */
export interface ListingIncompleteInfo {
  /** Previously synced files the listing did not carry. */
  missing: number;
  /** Previously synced files altogether. */
  confirmed: number;
  /** How many of the missing were asked for directly. */
  probed: number;
  /** How many of those exist. At least one, or this state would not be raised. */
  present: number;
  empty: boolean;
}

/**
 * One full listing in numbers (finding 2026-09-20, plan A0) — never a name or a
 * path. `folders` of the worst-hit parents are keyed by a short hash of their
 * path, which says "one folder lost 412 files" without saying which.
 */
export interface ListingReport extends ListingMetrics {
  /** Previously synced files this device knows. */
  known: number;
  /** Of those, not in the listing. */
  missing: number;
  /** First full listing of this worker — after a start or a new sign-in. */
  firstOfSession: boolean;
  worstFolders: Array<{ key: string; missing: number }>;
}

/** What the person is asked when the pull-side guard trips (plan A5). */
export interface SuspendedDeletionInfo {
  missing: number;
  confirmed: number;
  /** Direct probes behind the question: how many were asked, how many are definitely gone. */
  probed: number;
  absent: number;
}

/** Outcome of `SyncWorker.verifyDeletionJournal`. */
export interface JournalCheckResult {
  checked: number;
  /** Entries taken back because their file exists remotely. */
  retracted: number;
  /** Entries whose file is definitely gone — they stay. */
  absent: number;
  /** Entries the provider could not answer for — they stay. */
  unknown: number;
}


// Defined next to the collision helpers since the push side reports them too
// (issue #112); re-exported so existing imports keep working.
export type { NameCollision } from "./pathIdentity.js";

export const TRANSIENT_FAILURES_BEFORE_ERROR = 3;

/**
 * Optional settings-sync hook. `run` is the profile/secrets sideband, executed
 * once per cycle after the file push (it transports `.plainva/sync/*` outside the
 * queue/reconcile path). `guardBeforeCycle` is the fail-closed pre-pull check: it
 * reads the encryption manifest and may throw FatalSyncProtocolError when this
 * device cannot legitimately continue (encrypted remote without a usable key, a
 * key-id switch, an invalid manifest, or a guard-too-old marker), aborting the
 * cycle BEFORE any pull or push (settings-sync plan §3.5, P0 guard).
 */
/** A sideband fingerprint read in this cycle, and the runner it was read from (`sidebandWritesWaiting`). */
interface SidebandSeen {
  runner?: SettingsSyncRunner;
  state?: string;
}

export interface SettingsSyncRunner {
  guardBeforeCycle?(target: ISyncTarget, vault: IVaultAdapter): Promise<void>;
  run(target: ISyncTarget, vault: IVaultAdapter): Promise<void>;
  /**
   * What this device holds for `run`, as a fingerprint read without the
   * network and without the keychain (`sidebandLocalState`). The worker keeps
   * the one taken right before each run that went through; a different one
   * means the sideband has something to write, and a WebDAV cycle that would
   * ask the tag alone lists in full and runs it (plan L7b). A runner without
   * it counts as always having something to write.
   */
  localState?(vault: IVaultAdapter): Promise<string>;
}

function bytesToHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** U+FFFD — what a decoder puts where the bytes were not UTF-8. */
const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

/** The byte order mark as text. Built here, so that this file does not carry the character itself. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

async function sha256Hash(text: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(text);
  return bytesToHex(await globalThis.crypto.subtle.digest("SHA-256", data));
}

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  return bytesToHex(await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/**
 * Paths that must never participate in sync. `.plainva/` holds device-local state
 * — the SQLite index (`vault.db` plus its `-wal`/`-shm` sidecars), graph pins and
 * bookmarks — and `.CONFLICT-<ts>` files are local conflict copies. The push side
 * already excludes these (SyncQueue's `NOT LIKE '.plainva%'` and the VaultContext
 * enqueue guards); the pull side must match. Otherwise a remote `.plainva/vault.db`
 * — e.g. uploaded to the same folder by a Google Drive / Dropbox / OneDrive
 * *desktop* client that mirrors the vault independently — gets downloaded on top of
 * the live local index and corrupts it ("database disk image is malformed").
 */
export function isLocalOnlyPath(path: string): boolean {
  // Operating-system bookkeeping (`.DS_Store`, `Thumbs.db`, …; issue #110,
  // E10) is neither downloaded nor mirrored as a deletion. A copy an older
  // version uploaded stays in the cloud: excluding a name deletes nothing.
  //
  // `.pvws/` is an encrypted workspace's object store (R8 follow-up). Its own
  // worker reads and writes it through the object store; the plain file sync
  // has nothing to do with it - pulling it put ciphertext objects into a plain
  // vault (a vault that lifted the encryption keeps syncing that folder, and
  // the objects stay there until the person removes them).
  return path.startsWith(".plainva") || isWorkspaceNamespacePath(path) || path.includes(".CONFLICT") || isSystemJunkPath(path);
}

export { dropCoveredDeletePaths } from "./massDeletion.js";

/**
 * `retrying` is a temporary failure the worker expects to survive: it is NOT
 * an error yet, and the surfaces show it neutrally (round 3, R4).
 */
export type SyncStatus = "idle" | "syncing" | "retrying" | "error";

/**
 * Coarse progress of the running cycle (WP6): which phase (pulling the remote
 * listing vs pushing the local queue) and how far through it. `total` is known
 * upfront (remote listing size / pending-operation count); emission is throttled
 * so a fast no-op poll never floods the UI. Surfaced only while "syncing" is
 * actually shown (past the anti-flicker delay), i.e. on long/initial syncs.
 */
export interface SyncProgress {
  phase: "pull" | "push";
  current: number;
  total: number;
}

/** Upper bound for the adaptive pull backoff (a failing server is retried at most this slowly). */
const MAX_BACKOFF_MS = SYNC_BACKOFF_CAP_MS;

/**
 * How many incremental (cursor) pulls to run between full listings for change-token
 * providers (Drive). The periodic full listing re-seeds the adapter's id<->path caches,
 * catches remote changes a bare change entry cannot resolve, and runs the
 * authoritative missing-from-listing deletion mirror. At the 15 s default this is a full
 * listing roughly every 5 minutes; every cycle in between is one cheap changes.list call.
 */
const FULL_LISTING_EVERY_N_CYCLES = 20;

/**
 * Wall-clock ceiling between full listings. The cycle counter above assumes
 * uninterrupted foreground polling; on mobile the WebView's timers freeze in
 * the background, so 20 cycles can take hours of calendar time and the
 * safety-net listing practically never came around (maintainer report,
 * 2026-07-16). Measured against real time instead, the first cycle after a
 * long background pause runs a full listing immediately.
 */
const FULL_LISTING_MAX_AGE_MS = 10 * 60 * 1000;

/** Milliseconds on a clock no change of the wall clock moves. */
const monotonicNow = (): number => (typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : Date.now());

/**
 * Stale-cycle watchdog (defense in depth behind the per-request timeouts): a
 * cycle whose awaited work stops making progress — a platform bridge that
 * lost a response, so the fetch promise never settles — would leave
 * `isSyncing` set forever and turn every future trigger into a no-op (the
 * mobile freeze class, 2026-07-16). Progress is measured as cycle ACTIVITY
 * (per-file reconcile steps, progress emissions), not total duration, so a
 * legitimately long first sync never trips it. After WARN ms of inactivity
 * the status surfaces the problem; after ABANDON ms the cycle is written off
 * and the worker frees itself. An abandoned cycle is invalidated via the
 * cycle generation: its remaining loop guards stop at the next boundary and
 * its cleanup no-ops, so it cannot double-schedule against the fresh cycle.
 */
const CYCLE_STALE_WARN_MS = 10 * 60 * 1000;
const WATCHDOG_TICK_MS = 60 * 1000;
/** A tick this much later than scheduled means the process was not running. */
const SUSPEND_SLACK_MS = 30 * 1000;

/**
 * Emit onFilesChanged in chunks of this many paths while the cycle is still running.
 * Deliberately below the desktop's incremental-index batch cap (50 paths), so every
 * chunk takes the cheap per-path index route; pulled files appear in the tree
 * progressively during a long first sync instead of only after the whole cycle.
 */
const CHANGED_PATHS_CHUNK = 25;

/**
 * Abort the pull phase after this many reconcile ATTEMPTS failing in a row (mirrors
 * SyncEngine's consecutive-failure breaker on the push side): one poisoned file must
 * not starve the rest of the pull, but an unbroken failure streak looks like a
 * provider/network outage — abort, back off, retry the whole cycle later.
 */
const MAX_CONSECUTIVE_PULL_FAILURES = 3;

// Push-side mass-deletion guard: the rule and its thresholds live in
// `massDeletion.ts`, shared with the encrypted workspace (release 0.9.0 A4).

/**
 * How many of the files a listing does not carry are asked for directly before
 * anything is deleted or anyone is asked (finding 2026-09-20). Twenty metadata
 * requests, and only in a cycle that is about to mirror deletions.
 */
const PROBE_SAMPLE = 20;

/**
 * At most this many names a listing brings for the first time are hashed to
 * recognise a move by content (E12). Beyond it — a whole new tree arriving —
 * a missing file is treated as before: probed, and at worst asked about.
 */
const MOVE_CONTENT_SCAN_LIMIT = 500;

/**
 * A journal entry is only taken back automatically once it is this old. The
 * deleting device writes the entry BEFORE its remote DELETE runs (the intent
 * must survive a crash in between), so for a moment "listed and journaled" is
 * the ordinary state of a real deletion — not a contradiction.
 */
const JOURNAL_RETRACT_GRACE_MS = 24 * 60 * 60 * 1000;

/** Probes that fail in a row before a journal check gives up (it is a network call each). */
const JOURNAL_CHECK_MAX_FAILURES = 3;

/** Short, stable, meaningless key for a folder path — FNV-1a, six hex digits. */
function folderKey(path: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < path.length; i++) {
    h ^= path.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0").slice(0, 6);
}

function parentFolder(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx > 0 ? path.substring(0, idx) : "";
}

/**
 * Which of the missing files to ask about. Files with a recorded provider id
 * come first — for an id-based provider they are the only ones that can answer
 * "definitely gone" — and within each group the choice is random, so a listing
 * that lost one folder cannot hide behind a sample drawn from another.
 * Everything is asked when there are no more than `size`.
 */
export function pickProbeSample<T extends { state: { remote_id: string | null } }>(
  missing: ReadonlyArray<T>,
  size: number,
  random: () => number = Math.random
): T[] {
  if (missing.length <= size) return [...missing];
  const shuffle = (items: T[]): T[] => {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  };
  const withId = shuffle(missing.filter((m) => m.state.remote_id));
  const withoutId = shuffle(missing.filter((m) => !m.state.remote_id));
  return [...withId, ...withoutId].slice(0, size);
}

/**
 * Download prefetch defaults (hardening P3.3). Only the network `download()`
 * is overlapped — write + merge + sync_state + the failure counters stay
 * strictly sequential in listing order, which keeps the WAL single-writer,
 * the breaker semantics and the cursor rules untouched. The BYTE budget
 * (counting actually buffered bytes, so no listing sizes are needed) caps
 * memory when a batch of large attachments arrives; the mobile shell passes
 * smaller values.
 */
const DEFAULT_DOWNLOAD_CONCURRENCY = 4;
const DEFAULT_DOWNLOAD_BUFFER_BYTES = 32 * 1024 * 1024;

/**
 * The phone's download window (sync throughput, lever A1): as many downloads
 * in flight as on the desktop, under a smaller byte budget. With two, the
 * phone's first pull of a Drive vault ran at about half the desktop's rate
 * while the network sat idle (measured with scripts/perf/sync-throughput.ts:
 * 11.6 against 20.6 notes a second at 150 ms a request). The budget, not the
 * number of requests, bounds the memory: a batch of large attachments still
 * stops new downloads at 8 MiB buffered.
 */
export const PHONE_DOWNLOAD_WINDOW = {
  downloadConcurrency: DEFAULT_DOWNLOAD_CONCURRENCY,
  downloadBufferBytes: 8 * 1024 * 1024,
} as const;

export interface SyncWorkerOptions {
  downloadConcurrency?: number;
  downloadBufferBytes?: number;
  /**
   * Optional profile-sync sideband (settings-sync plan P1). Run once per cycle
   * after the file push, in its own try/catch so a settings error never affects
   * the file sync. Undefined = feature off.
   */
  settingsSync?: SettingsSyncRunner;
  /**
   * Deletion journal (feedback round 2026-09-01, P1). Merged with its remote
   * twin at the start of every cycle, BEFORE the pull: a path the journal lists
   * is an explained absence — mirrored without counting towards the pull-side
   * guard — and a queued delete the journal lists does not count towards the
   * push-side guard either. Undefined = the guards behave exactly as before.
   */
  deletionJournal?: DeletionJournal;
  /**
   * Register of the deletions the worker carries out itself (plan A2). The
   * shell creates it, hands it over here and asks it in `onLocalFileDeleted`:
   * a file the WORKER removed must not come back as a queued remote delete.
   */
  ownDeletions?: OwnDeletionRegister;
  /**
   * Asked only when a listing shows an encrypted workspace's genesis (R8): it
   * returns when this device may sync next to exactly that workspace (it ended
   * it) and throws `FatalSyncProtocolError` ("encrypted-workspace") otherwise.
   * Without it, a listed genesis stops the worker. A listing without one costs
   * nothing: the folder's own listing is the probe, and the worker writes
   * nothing to the remote in a cycle before it has seen that cycle's listing.
   */
  workspaceListed?: PlainRemoteGuard;
}

/** What became of `pushSettingsNow` (R8): sent, waiting for the session's first clean listing, refused at a workspace, or failed. */
export type SettingsPushOutcome = "pushed" | "pending" | "held" | "failed";

/** See `SyncWorkerOptions.workspaceListed`. */
export type PlainRemoteGuard = (rawTarget: ISyncTarget, listedGenesisPath: string) => Promise<void>;

/**
 * What became of one remote deletion the worker tried to mirror locally.
 * `stillRemote`: a direct probe found the file alive — the listing was wrong
 * about it, and nothing was touched (finding 2026-09-20).
 */
export type MirrorDeletionOutcome =
  | "deleted"
  | "gone"
  | "keptLocalEdits"
  | "collision"
  | "localOnly"
  | "stillRemote"
  /** A rename or delete of this path (or a folder above it) still waits in the queue. */
  | "awaitingStructure"
  /**
   * The remote never confirmed this file (no sync row, or one without a remote
   * marker): its deletion there undoes nothing here, and the local file is
   * left to the push as it is.
   */
  | "untracked"
  /** The file carries local edits, and the remote could not say whether it still holds it: asked again next time. */
  | "unverified";

/** Per-cycle account of the deletions the worker mirrored — or deliberately did not. */
export interface DeletionReport {
  /** Local files removed because the remote no longer has them. */
  mirrored: number;
  /** Of those, the ones the journal explained (confirmed on another device). */
  explained: number;
  /**
   * Kept although the remote deleted them, because they carry unsynced local
   * edits — and queued to go up again as new files, so the next cycle does not
   * meet them a second time.
   */
  keptLocalEdits: string[];
}

/**
 * Overlaps target.download() calls for an ordered list of paths while the
 * caller consumes results strictly in order. New downloads start only while
 * (a) fewer than `concurrency` are in flight AND (b) the bytes already
 * buffered (downloaded but not yet consumed) stay under `maxBufferedBytes`.
 * Failures are delivered on consumption — exactly where the sequential code
 * expects them (guardPullStep).
 */
class DownloadPrefetcher {
  private queueIdx = 0;
  private inFlight = new Map<string, Promise<Uint8Array | null>>();
  private buffered = new Map<string, { bytes: Uint8Array | null } | { error: unknown }>();
  private bufferedBytes = 0;

  constructor(
    private readonly download: (path: string) => Promise<Uint8Array | null>,
    private readonly order: string[],
    private readonly concurrency: number,
    private readonly maxBufferedBytes: number,
    /**
     * Whether the cycle still runs. A stopped cycle (paused, signed out, the
     * vault closed) starts no further download (issue #231: on a vault bound
     * to a whole drive the window kept pulling the drive into memory after
     * the stop, file after file, though nothing was written any more).
     */
    private readonly live: () => boolean = () => true
  ) {
    this.pump();
  }

  private pump(): void {
    while (
      this.live() &&
      this.queueIdx < this.order.length &&
      this.inFlight.size < this.concurrency &&
      this.bufferedBytes < this.maxBufferedBytes
    ) {
      const path = this.order[this.queueIdx++];
      const p = this.download(path).then(
        (bytes) => {
          this.inFlight.delete(path);
          this.buffered.set(path, { bytes });
          this.bufferedBytes += bytes?.length ?? 0;
          this.pump();
          return bytes;
        },
        (error) => {
          this.inFlight.delete(path);
          this.buffered.set(path, { error });
          this.pump();
          return null;
        }
      );
      this.inFlight.set(path, p);
    }
  }

  /** Consumes the result for `path` (starts an on-demand download if needed). */
  async get(path: string): Promise<Uint8Array | null> {
    if (!this.buffered.has(path) && !this.inFlight.has(path)) {
      // Not part of the prefetch order (or already consumed) — plain download.
      return this.download(path);
    }
    if (this.inFlight.has(path)) await this.inFlight.get(path)!.catch(() => {});
    const entry = this.buffered.get(path);
    this.buffered.delete(path);
    if (entry && "bytes" in entry) {
      this.bufferedBytes -= entry.bytes?.length ?? 0;
      this.pump();
      return entry.bytes;
    }
    this.pump();
    if (entry && "error" in entry) throw entry.error;
    return null;
  }
}

export class SyncWorker {
  private timeoutId: any;
  private isRunning = false;
  private isSyncing = false;
  private pendingSyncRequest = false;
  /** `retryAt` accompanies `retrying` only: the wall clock of the next attempt,
   * so a surface can say WHEN rather than only that something went wrong. The
   * sentence itself belongs to the shell — the core has no language. */
  public onStatusChange?: (
    status: SyncStatus,
    error?: string,
    reason?: SyncErrorReason,
    retryAt?: number,
  ) => void;
  /**
   * The name collisions this cycle saw, every cycle — an EMPTY array included.
   * A shell that only heard about them on discovery could never take the notice
   * down again; emitting the current truth means a renamed pair clears itself.
   */
  public onNameCollisions?: (collisions: readonly NameCollision[]) => void;
  /**
   * The same collisions as cases the card can show and act on, one per name
   * (nameTwins.ts): the facts that tell the copies apart and what can be done.
   * Emitted right after `onNameCollisions`, every cycle, empty included.
   */
  public onNameCollisionCases?: (cases: readonly NameCollisionCase[]) => void;
  /**
   * The cloud as the listings showed it: a full listing replaces it, a change
   * listing updates it. A change listing names only what changed, so a twin
   * the cloud holds is known between two full listings from here - the card
   * stays up instead of vanishing every cycle in between.
   */
  private readonly remoteView = new Map<string, RemoteFacts>();
  /** The cloud copies of twins, per ETag, so the card downloads each once. */
  private readonly twinDownloads = new Map<string, { etag: string; bytes: Uint8Array | null }>();
  /** A resolution of the card runs (one at a time). */
  private resolvingNames = false;
  /**
   * What the last cycle reported, push side included: a twin on this disk that
   * no sync row knows is reported only by the engine holding its upload.
   */
  private lastNameCollisions: readonly NameCollision[] = [];
  /**
   * Fired for local files changed by the running cycle (pulled writes, conflict
   * files or mirrored deletions). The desktop wires this to a re-index + file-tree
   * refresh so pulled changes become visible deterministically, independent of OS
   * filesystem-watch reliability. Delivery guarantee: paths are emitted in chunks
   * WHILE the cycle runs (progressive tree updates during a long first sync) and a
   * final flush runs even when the cycle aborts (error, breaker or stop) — each
   * file's sync_state advances the moment it is reconciled, so a write this cycle
   * never reports would otherwise stay invisible until an app restart. Each path
   * is reported exactly once per cycle.
   */
  public onFilesChanged?: (paths: string[]) => void;
  /**
   * Coarse cycle progress for the status bar (WP6). Throttled to ~7/s via
   * `lastProgressAt`; the terminal `null` marks "no active progress".
   */
  public onProgress?: (progress: SyncProgress | null) => void;
  private lastProgressAt = 0;
  private currentStatus: SyncStatus = "idle";
  /** Consecutive failed cycles; drives the adaptive pull backoff (reset on success). */
  private consecutiveFailures = 0;
  /** When the watchdog last ran — the gap to the next tick is time we were suspended. */
  private lastWatchdogTickAt = 0;
  /**
   * Fired once, after the first cycle whose pull succeeded. The desktop uses this to
   * enqueue genuinely local-only files (those the remote did not confirm) for push —
   * after a fresh index the initial push is deliberately deferred to the first pull so
   * a rebuilt DB cannot blindly overwrite a newer remote. See 3c / enqueueLocalOnlyFiles.
   */
  /**
   * The first pull whose only failures are files that can never be synced
   * here (device finding 2026-10-27). `skipped` names those files;
   * `conflictCopies` the copies the sync kept until then where both sides
   * had a different version of a file - so a first connect onto a folder that
   * already holds notes never makes them silently (review 2026-10-27).
   */
  public onFirstCycleComplete?: (outcome: { skipped: string[]; conflictCopies: string[] }) => void;
  /**
   * Every cycle that begins, and every one that ended, whether it got through or failed or was abandoned: what a
   * shell's `FilesFreshness` waits for before the calendar's write-back writes (anker-wanduhr-je-geraet). What
   * `onCycleStart` gives back comes back to `onCycleEnd` for the same cycle (a cycle the watchdog abandoned may end
   * after the next one began). Never thrown out of: a hook that throws is logged.
   */
  public onCycleStart?: () => number;
  public onCycleEnd?: (info: { started: number | undefined }) => void;
  private firstCycleComplete = false;
  /** The conflict copies the sync kept before its first complete cycle. */
  private firstCycleCopies: string[] = [];
  /**
   * Called once, with the paths of the first whole listing, before this
   * worker pushes anything (see where it is called).
   */
  public onFirstListing?: (remotePaths: ReadonlySet<string>) => Promise<void>;
  private firstListingTold = false;
  /**
   * Fired once when the mass-deletion guard trips (see MASS_DELETE_MIN/SHARE): the
   * queued remote deletions are held and the desktop must ask the user to either
   * approveMassDeletion() (execute them) or discardMassDeletion() (drop the deletes
   * and restore the files from the remote). Re-armed once the condition clears, so
   * a NEW mass deletion later signals again.
   */
  public onMassDeletionPending?: (info: { pendingDeletes: number; syncedTotal: number }) => void;
  /** Approval is scoped to the exact IDs shown by the current session. */
  private massDeletionApprovedIds = new Map<number, number>();
  private massDeletionPromptIds: number[] = [];
  /** The pending guard state was already signaled to the host (no re-fire every poll). */
  private massDeletionSignaled = false;
  /**
   * Fired once when the PULL-side guard trips: an implausible share of the
   * previously synced files is missing from the remote listing and the journal
   * does not explain them. Until the host answers, the files are kept locally
   * and their mirroring is suspended (status "error"). The host asks the user
   * and calls either approveSuspendedDeletions() (mirror them — they really were
   * deleted elsewhere) or keepSuspendedDeletionsLocal() (keep the local copies
   * and upload them again). Re-armed once the condition clears.
   */
  public onDeletionMirroringSuspended?: (info: SuspendedDeletionInfo) => void;
  private suspendedMirroringSignaled = false;
  /** The paths the last suspended cycle held back — what the two answers act on. */
  private suspendedMissingPaths: string[] = [];
  /**
   * The answer "delete them here too" covers exactly the files the question
   * was about (finding 2026-09-20). It used to be one flag for whatever the
   * NEXT listing was missing — a question about 38 files could have carried
   * out 974 deletions.
   */
  private approvedMissingPaths = new Set<string>();
  /**
   * The answer "keep them here" for a file that is still to be compared with
   * the server's copy (see `keepSuspendedDeletionsLocal`): it is never removed
   * on a listing's word, and goes up only once the server holds no copy of it.
   */
  private keptMissingPaths = new Set<string>();
  /**
   * The listing contradicts itself — raised with the facts, lowered with null
   * once a listing holds again. Never a question: there is nothing to decide.
   */
  public onListingIncomplete?: (info: ListingIncompleteInfo | null) => void;
  private listingIncompleteSignaled = false;
  /** One line of numbers per noteworthy full listing (plan A0). */
  public onListingMetrics?: (report: ListingReport) => void;
  private sawFullListing = false;
  private lastReportedFiles: number | null = null;
  /**
   * A full listing held: nothing it did not carry turned out to be alive. The
   * shell uses the moment to store what it learned by name only — the Drive
   * folder id (plan A4). Storing it on a listing that does NOT hold would make
   * a wrong folder permanent.
   */
  public onFullListingTrusted?: () => void;
  /** Fired after every cycle that mirrored or held back at least one deletion. */
  public onDeletionReport?: (report: DeletionReport) => void;
  /**
   * Files with changes of this device that the remote's listing no longer
   * carries and that could not be asked for by an id of their own (a Drive row
   * without an id, whose name search finds nothing): neither deleted nor
   * uploaded, because nothing says whether the original still exists. Reported
   * whenever the set changes, an empty list included, so the shell can name
   * them and offer "upload again" (`uploadUnverifiedAgain`).
   */
  public onUnverifiedFiles?: (paths: readonly string[]) => void;
  private unverifiedPaths = new Set<string>();
  private unverifiedSignaled = "";
  private readonly deletionJournal?: DeletionJournal;
  /**
   * The conflict copy the byte-wise reconcile wrote for a path, by the hash of
   * the bytes it holds, until the file itself has taken the remote version.
   * Where that write fails — a file another program holds open can be read
   * and not replaced — the next cycle arrives at the same place, and without
   * this it wrote one more copy of the same bytes, every cycle.
   */
  private readonly keptByteCopies = new Map<string, { sha: string; copy: string }>();
  /**
   * Incremental-pull state for change-token providers (Drive). `cursor` is the change
   * token from the last pull; `cyclesSinceFull` forces a periodic full listing. Both live
   * only in memory for the session: a full listing must run first each session anyway to
   * seed the adapter's id<->path caches that changes.list maps against, so there is nothing
   * to persist across restarts. An undefined `cursor` (WebDAV/S3/OneDrive/Dropbox, or any
   * target without getStartCursor) means every cycle is a full listing, exactly as before.
   */
  private cursor?: string;
  private cyclesSinceFull = 0;
  /** Wall-clock time of the last successful full listing (see FULL_LISTING_MAX_AGE_MS). */
  private lastFullListingAt = 0;
  /** The same moment on the monotonic clock (`performance.now()`), which no clock change moves. */
  private lastFullListingMono = 0;
  /**
   * Monotonic cycle generation. Each executeCycle() claims the next value; the
   * watchdog invalidates a stale cycle by bumping it, which turns the zombie's
   * loop guards false and makes its cleanup a no-op (see CYCLE_STALE_*).
   */
  private activeCycleGen = 0;
  private watchdogId: any;
  private lastCycleActivityAt = 0;
  private staleWarned = false;

  private emitProgress(phase: "pull" | "push", current: number, total: number) {
    this.noteCycleActivity();
    if (!this.onProgress || total <= 0) return;
    const now = Date.now();
    // Always emit the final tick; throttle the rest so no-op polls stay quiet.
    if (current < total && now - this.lastProgressAt < 150) return;
    this.lastProgressAt = now;
    this.onProgress({ phase, current, total });
  }

  /** Marks cycle liveness for the stale-cycle watchdog. */
  private noteCycleActivity() {
    this.lastCycleActivityAt = Date.now();
  }

  /**
   * The target as the file sync sees it: paths are identities (ADR 0016) and
   * are turned into the remote's own spelling at every call. The sidebands
   * (settings, deletion journal) talk to the plain target — their paths are
   * fixed `.plainva/…` names.
   */
  private readonly target: ISyncTarget;

  constructor(
    private readonly engine: SyncEngine,
    private readonly rawTarget: ISyncTarget,
    private readonly stateRepo: SyncStateRepository,
    /**
     * Raw vault adapter for the worker's own writes. This must NOT be the
     * queueing/conflict-aware adapter: the worker performs its own merge and
     * manages sync_state itself, so routing its writes through the queue would
     * re-enqueue every pulled file and run a redundant second merge on top of
     * the worker's merge. A backup-capable raw adapter keeps pre-overwrite
     * safety without those side effects.
     */
    private readonly vault: IVaultAdapter,
    private readonly queue: SyncQueue,
    private readonly intervalMs: number = 60000,
    private readonly options: SyncWorkerOptions = {}
  ) {
    this.target = withPathSpellings(rawTarget);
    // What a target keeps across restarts lives in the vault's sync state.
    const repo = stateRepo as Partial<SyncStateRepository> | undefined;
    if (typeof rawTarget.useSyncMeta === "function" && typeof repo?.readTargetMeta === "function" && typeof repo.writeTargetMeta === "function") {
      rawTarget.useSyncMeta({ get: (key) => repo.readTargetMeta!(key), set: (key, value) => repo.writeTargetMeta!(key, value) });
    }
    this.settingsSyncRunner = options.settingsSync;
    this.deletionJournal = options.deletionJournal;
  }

  /** Profile-sync sideband, toggled live when the vault opt-in changes. */
  private settingsSyncRunner?: SettingsSyncRunner;

  /** A listing of this session showed the folder without a workspace this device may not sync next to (R8). */
  private sessionListingClear = false;
  /** A listing showed such a workspace: the worker writes nothing more and stops (R8). */
  private workspaceHalt = false;

  /** Enables/disables the profile-sync sideband at runtime (opt-in toggle). */
  public setSettingsSync(runner?: SettingsSyncRunner) {
    this.settingsSyncRunner = runner;
    // A new runner has run nothing yet: what it would carry waits (plan L7b).
    this.sidebandStateSent = undefined;
  }

  /**
   * Pushes the settings profile once, outside a cycle - the last thing a
   * worker does before files are switched off for the vault (plan "Verbinden",
   * E3; review finding 4). The switch itself lives in the profile, and the
   * profile only ever travels inside this worker's cycles: without this push
   * the other devices never learned that files were off. A failure is reported
   * and left at that; the next cycle (files on again) pushes anyway.
   */
  public async pushSettingsNow(): Promise<SettingsPushOutcome> {
    if (!this.settingsSyncRunner) return "pushed";
    // Never next to a workspace this device may not sync next to (R8).
    if (this.workspaceHalt) return "held";
    // Not before a listing of this session has shown the folder (R8): the
    // request is remembered, and the first cycle whose listing clears runs it
    // (its settings step). Said as "pending", so no caller claims it went out.
    if (!this.sessionListingClear) {
      this.settingsPushPending = true;
      return "pending";
    }
    // Not behind a running file cycle (second review, B3): the settings step is
    // serialised on its own, so this waits at most for another settings run.
    try {
      await this.runSettingsSerially();
      return "pushed";
    } catch (e) {
      console.error("[SyncWorker] settings push before stopping failed:", e);
      return "failed";
    }
  }

  /** A settings push asked for before the session's first clean listing (R8); the next clean cycle runs it. */
  private settingsPushPending = false;
  /** Whether a settings push is still waiting for a clean listing (R8). */
  public get settingsPushWaiting(): boolean {
    return this.settingsPushPending;
  }

  /**
   * The sideband fingerprint taken right before the last settings run that
   * went through (`SettingsSyncRunner.localState`); undefined before the
   * first one, or when it could not be read.
   */
  private sidebandStateSent: string | undefined;

  /** The runner's fingerprint, or undefined when it has none or it cannot be read. */
  private async readSidebandState(runner: SettingsSyncRunner): Promise<string | undefined> {
    if (!runner.localState) return undefined;
    try {
      return await runner.localState(this.vault);
    } catch (e) {
      console.warn("[SyncWorker] the settings sideband's local state could not be read; it counts as waiting", e);
      return undefined;
    }
  }

  /**
   * Whether the settings sideband has something of this device's to write:
   * its fingerprint differs from the one taken before the last run that went
   * through. Read without the network. Where the sideband may not run at all
   * (a workspace this device may not sync next to), nothing waits for it.
   */
  private async sidebandWritesWaiting(seen?: SidebandSeen): Promise<boolean> {
    const runner = this.settingsSyncRunner;
    if (!runner || this.workspaceHalt) return false;
    const sent = this.sidebandStateSent;
    if (sent === undefined) return true;
    const state = await this.readSidebandState(runner);
    // Kept for this cycle's own settings run (`runSettingsSerially`): read
    // before it, so it may stand as its "before" - older, never younger.
    if (seen) Object.assign(seen, { runner, state });
    return state !== sent;
  }

  /**
   * The fingerprint a settings run keeps as "before". Read only where it can
   * ever decide anything: a target that can answer a cycle on the tag alone
   * (`shouldListFully`); any other target never asks, so it never reads. A
   * fingerprint this cycle already read before the run stands in for it: it
   * is older, which costs at most one more full cycle, never a lost change.
   */
  private async sidebandStateBefore(runner: SettingsSyncRunner, seen?: SidebandSeen): Promise<string | undefined> {
    if (seen?.runner === runner) return seen.state;
    if (!this.target.shouldListFully) return undefined;
    return this.readSidebandState(runner);
  }

  /** The tail of the settings runs: one at a time, whoever asks - a cycle or `pushSettingsNow`. */
  private settingsChain: Promise<void> = Promise.resolve();

  /**
   * Runs the settings step after any settings run already in flight, never
   * beside it: two profile syncs at once would each read, merge and write the
   * same document (second review, B3).
   */
  private runSettingsSerially(seen?: SidebandSeen): Promise<void> {
    const runner = this.settingsSyncRunner;
    if (!runner) return Promise.resolve();
    // The profile is written to the folder: not before a listing of this
    // session has shown that the folder holds no workspace this device may
    // not sync next to, and never after one did (R8).
    if (!this.sessionListingClear || this.workspaceHalt) return Promise.resolve();
    const run = this.settingsChain.then(async () => {
      // Taken BEFORE the run, kept only once it went through (plan L7b): a
      // change the run makes itself, or one made while it runs, differs from
      // it and goes out with the next full cycle - never after the minute.
      const before = await this.sidebandStateBefore(runner, seen);
      await runner.run(this.rawTarget, this.vault);
      // A runner replaced meanwhile has run nothing of its own yet.
      if (this.settingsSyncRunner === runner) this.sidebandStateSent = before;
    });
    this.settingsChain = run.catch(() => undefined);
    return run;
  }

  /**
   * The status a cycle reports — only while it is the worker's cycle. One the
   * watchdog abandoned (`armWatchdog`) says nothing more when it ends at last:
   * the notice of a stuck sync stands until the next cycle runs, as for a
   * worker that was detached.
   */
  private setCycleStatus(gen: number, status: SyncStatus, error?: string, reason?: SyncErrorReason, retryAt?: number) {
    if (this.activeCycleGen !== gen) return;
    this.setStatus(status, error, reason, retryAt);
  }

  private setStatus(status: SyncStatus, error?: string, reason?: SyncErrorReason, retryAt?: number) {
    if (this.currentStatus !== status) {
      this.currentStatus = status;
      if (this.onStatusChange) {
        this.onStatusChange(status, error, reason, retryAt);
      }
    } else if ((status === "error" || status === "retrying") && this.onStatusChange) {
      // Repeat these two even when the state does not change: the message and,
      // for `retrying`, the time of the next attempt both move on.
      this.onStatusChange(status, error, reason, retryAt);
    }
  }

  /** Started once and stopped since (paused, ended after an error it does not retry): no cycle of it will come. */
  public get halted(): boolean {
    return this.everStarted && !this.isRunning;
  }
  private everStarted = false;

  public start() {
    if (this.isRunning) return;
    this.isRunning = true;
    this.everStarted = true;
    console.log(`[SyncWorker] started (poll interval ${this.intervalMs}ms)`);
    // Recover operations that got stuck (manual-intervention / backoff) in a
    // previous session before running the first cycle, then sync.
    this.engine.resetRefusals?.();
    this.queue.resetStuckOperations()
      .catch((e) => console.error("[SyncWorker] resetStuckOperations failed:", e))
      .finally(() => { if (this.isRunning) void this.executeCycle(); });
  }

  /**
   * Manual "retry now": unblock any stuck/backed-off operations and sync
   * immediately. Wired to the sync status icon.
   */
  public async retryFailed() {
    if (!this.isRunning) {
      console.warn("[SyncWorker] retryFailed ignored: worker not running");
      return;
    }
    console.log("[SyncWorker] manual retry: resetting stuck operations");
    this.engine.resetRefusals?.();
    try {
      await this.queue.resetStuckOperations();
    } catch (e) {
      console.error("[SyncWorker] resetStuckOperations failed:", e);
    }
    this.triggerImmediate();
  }

  /**
   * Manual "sync now" entry point: unblocks stuck/backed-off queue operations,
   * drops the incremental cursor and syncs immediately with a full listing.
   * A user's explicit sync tap needs all three — a bare trigger neither
   * surfaces brand-new remote files (cursor pulls cannot always resolve them)
   * nor revives pushes parked in manual-intervention after repeated failures,
   * and mobile has no other button that would (2026-07-16).
   */
  public async fullResync(): Promise<void> {
    this.cursor = undefined;
    await this.retryFailed();
  }

  public stop() {
    this.isRunning = false;
    this.disarmWatchdog();
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = undefined;
    }
  }

  /**
   * Executes the held mass deletion: the next cycle pushes the queued remote
   * DELETEs. Session-scoped — still-pending mass deletes trip the guard again
   * after a restart (deliberate: destructive intent must not outlive the session).
   */
  public approveMassDeletion(): void {
    const at = Date.now();
    for (const id of this.massDeletionPromptIds) this.massDeletionApprovedIds.set(id, at);
    this.massDeletionPromptIds = [];
    this.massDeletionSignaled = false;
    this.triggerImmediate();
  }

  /** Persist intent before its queue row can be retired by a remote DELETE. */
  private async recordQueuedDeletionIntents(): Promise<void> {
    if (!this.deletionJournal) return;
    const pending = (await this.queue.getPendingDeleteOperations()).filter((op) =>
      !op.delete_journaled && (op.delete_confirmed_at != null || this.massDeletionApprovedIds.has(op.id)));
    if (!pending.length) return;
    await this.deletionJournal.recordPathEntries(pending.map((op) => ({
      path: op.file_path,
      deletedAt: op.delete_confirmed_at ?? this.massDeletionApprovedIds.get(op.id)!,
    })));
    await this.queue.markDeletesJournaled(pending.map((op) => op.id));
  }

  /**
   * Answer to onDeletionMirroringSuspended: the files really were deleted
   * elsewhere — mirror them on the next (full-listing) cycle.
   *
   * Nothing is written to the journal HERE any more (finding 2026-09-20). The
   * click used to put every path into the synced journal at once, before a
   * single file had been checked or removed — and a confirmation given on the
   * word of an incomplete listing became the truth for every other device,
   * which mirror a journaled absence without asking. The entry is now written
   * per file, by the cycle, after a direct probe found the file gone and the
   * local copy was removed (see the mirroring loop).
   */
  public approveSuspendedDeletions(): void {
    for (const p of this.suspendedMissingPaths) this.approvedMissingPaths.add(p);
    this.suspendedMissingPaths = [];
    this.suspendedMirroringSignaled = false;
    this.cursor = undefined; // full listing next cycle -> the missing set is re-derived
    this.triggerImmediate();
  }

  /**
   * Answer to onDeletionMirroringSuspended: keep the local copies and upload
   * them again (the remote lost them, whatever the cause). Their sync_state is
   * cleared so the push treats them as new files instead of as an update to a
   * remote that no longer exists. Returns how many files were queued.
   */
  public async keepSuspendedDeletionsLocal(): Promise<number> {
    const paths = this.suspendedMissingPaths;
    this.suspendedMissingPaths = [];
    for (const p of paths) {
      this.approvedMissingPaths.delete(p);
      if (!(await this.vault.exists(p))) continue;
      // A file still to be compared with the server's copy
      // (`SyncState.recheck`) keeps its row, and with it the mark (Sammelplan
      // § 3.86 b). What lies here may be the decoded text an older version
      // wrote over the file, and a listing that left the file out says
      // nothing about whether the server still holds the original: cleared
      // here, the mark went before anything had been compared, and the copy
      // went up as a new file — over the original, wherever a server does not
      // look at the condition of an upload. Such a file takes the way of a
      // file kept for its local edits instead (`keptMissingPaths`): asked for
      // on its own first, it goes up only where the server holds no copy.
      if ((await this.stateRepo.getSyncState(p))?.recheck) {
        this.keptMissingPaths.add(p);
        continue;
      }
      await this.stateRepo.deleteSyncState(p);
      await this.queue.queueWrite(p);
    }
    this.cursor = undefined;
    if (paths.length > 0) this.triggerImmediate();
    return paths.length;
  }

  /**
   * Discards the held mass deletion and restores the files from the remote:
   * drops the displayed queued DELETEs, clears their sync_state (the reconcile skips
   * paths whose recorded remote_etag still matches — a stale row would block the
   * re-download forever) and forces the next cycle onto a full listing so the
   * files come back immediately instead of at the next periodic full pass.
   */
  public async discardMassDeletion(): Promise<number> {
    // The entries and their sync rows in one transaction (R22, review B1).
    const paths = await this.queue.discardDeletesForRestore(new Set(this.massDeletionPromptIds));
    this.massDeletionPromptIds = [];
    this.massDeletionSignaled = false;
    this.cursor = undefined; // full listing next cycle -> immediate restore
    if (paths.length > 0) this.triggerImmediate();
    return paths.length;
  }

  /**
   * Forces the NEXT cycle to run a full listing (dropping the incremental
   * cursor) and triggers it. A user-facing "sync now" should call THIS: a
   * bare cursor cycle lists only CHANGES and defers brand-new remote files
   * to the periodic full listing — on mobile, where the app rarely stays
   * foregrounded for 20 consecutive cycles, that reads as "new files never
   * arrive until an app restart" (maintainer report, Pixel 2026-07-10).
   */
  public triggerFullListing() {
    this.cursor = undefined;
    this.triggerImmediate();
  }

  public triggerImmediate() {
    if (!this.isRunning) {
      console.warn("[SyncWorker] triggerImmediate ignored: worker not running");
      return;
    }
    if (this.isSyncing) {
      console.log("[SyncWorker] trigger while syncing -> queued for next slot");
      this.pendingSyncRequest = true;
      return;
    }
    console.log("[SyncWorker] immediate sync triggered");
    if (this.timeoutId) {
      clearTimeout(this.timeoutId);
      this.timeoutId = undefined;
    }
    void this.executeCycle();
  }

  /** The wait before the next cycle. Named because the failure path has to
   * report the SAME number it will actually wait — a promised time that the
   * scheduler then ignores is worse than no promise. */
  private nextDelayMs(): number {
    return this.consecutiveFailures > 0
      ? Math.min(this.intervalMs * 2 ** this.consecutiveFailures, MAX_BACKOFF_MS)
      : this.intervalMs;
  }

  private scheduleNext() {
    if (!this.isRunning) return;
    // Adaptive backoff: after consecutive failures (e.g. server down) the poll interval
    // grows exponentially up to a cap instead of hammering every interval. A successful
    // cycle resets it; manual triggers / local changes still fire immediately.
    const delay = this.nextDelayMs();
    if (this.consecutiveFailures > 0) {
      console.log(`[SyncWorker] backoff: next cycle in ${Math.round(delay / 1000)}s after ${this.consecutiveFailures} failure(s)`);
    }
    this.timeoutId = setTimeout(() => {
      void this.executeCycle();
    }, delay);
  }

  private async executeCycle() {
    if (!this.isRunning || this.isSyncing) return;
    this.isSyncing = true;
    const gen = ++this.activeCycleGen;
    this.armWatchdog(gen);
    let started: number | undefined;
    try {
      started = this.onCycleStart?.();
    } catch (e) {
      console.error("[SyncWorker] onCycleStart failed:", e);
    }
    const cycle = (async () => {
      try {
        await this.runCycle(gen);
      } finally {
        // Said for a cycle the watchdog abandoned too, once it settles, with what its own start was given.
        try {
          this.onCycleEnd?.({ started });
        } catch (e) {
          console.error("[SyncWorker] onCycleEnd failed:", e);
        }
        // A watchdog abandon bumped the generation and already freed the
        // worker — a zombie cycle settling later must not clear the fresh
        // cycle's state or double-schedule.
        if (this.activeCycleGen === gen) {
          this.disarmWatchdog();
          this.isSyncing = false;
          if (this.isRunning) {
            if (this.pendingSyncRequest) {
              this.pendingSyncRequest = false;
              // Schedule immediately instead of next interval
              this.timeoutId = setTimeout(() => this.executeCycle(), 0);
            } else {
              this.scheduleNext();
            }
          }
        }
      }
    })();
    this.currentCycle = cycle;
    try {
      await cycle;
    } finally {
      if (this.currentCycle === cycle) this.currentCycle = null;
    }
  }

  /**
   * Arms the stale-cycle watchdog for cycle `gen` (see CYCLE_STALE_*): warn
   * after prolonged INACTIVITY, then abandon the cycle — reset `isSyncing`,
   * invalidate the zombie via the generation bump and schedule a fresh cycle.
   * With working per-request timeouts this never fires; it exists so a
   * platform bridge that loses a response (the request promise never settles)
   * cannot wedge the worker until an app restart.
   */
  private armWatchdog(gen: number) {
    this.disarmWatchdog();
    this.lastCycleActivityAt = Date.now();
    this.lastWatchdogTickAt = Date.now();
    this.staleWarned = false;
    const tick = () => {
      if (!this.isSyncing || this.activeCycleGen !== gen || !this.isRunning) return;
      const now = Date.now();
      // A phone in a pocket runs no timers. Wall-clock alone therefore reads a
      // twenty-minute suspension as twenty minutes of a hung request, and the
      // first tick after waking abandoned a perfectly healthy cycle and put a
      // red triangle on the screen (device report 2026-08-15, point 8). The
      // gap between two ticks tells us how long we were not running; that time
      // is not the cycle being unresponsive.
      const slept = now - this.lastWatchdogTickAt - WATCHDOG_TICK_MS;
      if (slept > SUSPEND_SLACK_MS) this.lastCycleActivityAt += slept;
      this.lastWatchdogTickAt = now;

      const idleMs = now - this.lastCycleActivityAt;
      if (idleMs >= CYCLE_STALE_ABANDON_MS) {
        console.error(
          `[SyncWorker] abandoning a sync cycle after ${Math.round(idleMs / 60000)} min without activity (a request the platform never answered)`
        );
        // Abandoned: its generation goes, so it stops at its next look at
        // `alive()`. But no second cycle starts beside it while it runs — a
        // request of it that the provider answers late would land over what
        // the next cycle uploaded (never two cycles at one vault). The next
        // one is scheduled once this one has ended.
        const next = ++this.activeCycleGen;
        this.pendingSyncRequest = false;
        this.cursor = undefined; // re-establish ground truth on recovery
        const abandoned = this.currentCycle;
        // An abandoned cycle is a failure like any other, and its own message
        // says "retrying" — so it follows the same rule: the surfaces say
        // "trying again" until it has failed often enough to be a result.
        this.consecutiveFailures++;
        // `stuck`: no attempt at a time — the next cycle starts when this one's
        // running step ends. The surfaces say so, in place of the status line,
        // until the next cycle runs.
        this.setStatus("retrying", "sync cycle was unresponsive and has been abandoned; the next starts once its running step ends", "stuck");
        void (abandoned ?? Promise.resolve()).catch(() => undefined).then(() => {
          if (this.activeCycleGen !== next) return;
          this.isSyncing = false;
          if (this.isRunning) this.scheduleNext();
        });
        return;
      }
      if (idleMs >= CYCLE_STALE_WARN_MS && !this.staleWarned) {
        this.staleWarned = true;
        console.warn(`[SyncWorker] sync cycle has shown no activity for ${Math.round(idleMs / 60000)} min`);
        // "Appears stuck, will be abandoned if it stays unresponsive" is a
        // warning about a possible problem, not a failed sync.
        this.setStatus("retrying", "sync cycle appears stuck; it will be abandoned if it stays unresponsive", "stalled");
      }
      this.watchdogId = setTimeout(tick, WATCHDOG_TICK_MS);
    };
    this.watchdogId = setTimeout(tick, WATCHDOG_TICK_MS);
  }

  private disarmWatchdog() {
    if (this.watchdogId) {
      clearTimeout(this.watchdogId);
      this.watchdogId = undefined;
    }
  }

  /** The in-flight cycle promise, for stopAndDrain (hardening P3.4). */
  private currentCycle: Promise<void> | null = null;

  /**
   * Stops the worker AND waits for a running cycle to finish (hardening
   * P3.4, mobile finding M4): callers that close or delete the database /
   * vault container right after stopping (vault switch, vault delete, app
   * teardown) must not race a cycle that is still downloading or writing.
   * `stop()` alone only prevents FUTURE cycles.
   */
  public async stopAndDrain(): Promise<void> {
    this.stop();
    const cycle = this.currentCycle;
    if (cycle) await cycle.catch(() => {});
    // A settings push started outside a cycle finishes too: whoever syncs the
    // profile next (the settings-only sync of a vault whose files just went
    // off) must not run beside it (second review, B3).
    await this.settingsChain;
  }

  /** Read-only queue snapshot for the settings UI (P3.4 queue visibility). */
  public listPendingOperations(
    limit = 20
  ): Promise<{ total: number; items: Array<{ operation: string; file_path: string; retry_count: number }> }> {
    return this.queue.listAllPending(limit);
  }

  private conflictPathFor(path: string): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
    const extMatch = path.match(/(\.[^.]+)$/);
    const ext = extMatch ? extMatch[1] : "";
    const base = extMatch ? path.substring(0, path.length - ext.length) : path;
    return `${base}.CONFLICT-${timestamp}${ext}`;
  }

  /**
   * Preserves the local version of a diverged file as a .CONFLICT-<ts> sibling so
   * no local edits are lost when we adopt the remote version. .CONFLICT files are
   * excluded from pushes by the sync target, so they stay local-only.
   *
   * `knownBase` is handed in where the caller has already judged the row's
   * base text — `null` for one that is not the common ancestor: the copy is
   * then kept without a starting version rather than with a wrong one.
   *
   * Where a conflict of the file is open already, its working copy holds the
   * person's own version (the draft), and the session keeps that — not the
   * text the file itself holds now. That text can carry changes made after the
   * conflict began and not uploaded yet: a change from outside an editor goes
   * into the file as well as into the draft (§ 3.87), and another program can
   * change the file. The remote version is written over it next, so it is
   * kept as a copy of its own beside the file, byte for byte, unless it is the
   * draft (Sammelplan § 3.102 no. 5; it used to be lost — a snapshot of the
   * versions layer held it only where the last one was older than its
   * interval).
   */
  private async preserveLocalAsConflict(path: string, localContent: string, external: string, state: SyncState | null, gate: ConflictSessionGate, changedPaths: string[], knownBase?: string | null): Promise<string> {
    const base = knownBase !== undefined ? knownBase : state?.base_text ?? await this.stateRepo.getBaseText(path);
    const open = gate.session;
    const session = await new ConflictSessions(this.vault, this.stateRepo, this.stateRepo).preserveLocked(gate, {
      path, text: localContent, base, external, writer: "sync-pull",
      diagnostic: await conflictDiagnostic({ path, adapter: "cloud", writer: "sync-pull", disk: localContent,
        expectedLocalHash: state?.local_sha256 ?? null, base, baseSource: base === null ? "none" : "captured", wasWrittenByUs: false }),
    });
    // Not where the text is the draft, in whatever shape (line ends, mark).
    // Not skipped where it equals the session's "external" version either:
    // for a conflict the write chain opened, that is what another program
    // wrote on this device — never uploaded.
    if (open && session === open && editorTextOf(localContent) !== editorTextOf(session.draftText)) {
      // The text is the file's own, decoded from UTF-8 with its mark and line
      // ends (`mergeableText`): encoded again, it is the file's bytes.
      const bytes = new TextEncoder().encode(localContent);
      await this.keepByteCopy(path, bytes, await sha256Bytes(bytes), changedPaths);
    }
    this.noteConflictCopy(session.workingCopyPath);
    return session.workingCopyPath;
  }

  private noteConflictCopy(path: string): void {
    if (!this.firstCycleComplete && !this.firstCycleCopies.includes(path)) this.firstCycleCopies.push(path);
  }

  /** The files the provider refused for good, as stored; none where the store cannot say. */
  private async storedUnsyncable(): Promise<UnsyncableEntry[]> {
    try {
      return (await this.stateRepo.listUnsyncable()) ?? [];
    } catch {
      return [];
    }
  }

  /**
   * Two diverging versions and no common ancestor. One case is not in doubt:
   * both devices created today's daily note and each appended to its journal —
   * the two differ only in journal entries, and those are united by their time
   * (`mergeWithoutBase`). Every other divergence keeps the careful path: the
   * local version is preserved as .CONFLICT and the remote one adopted.
   */
  private async reconcileWithoutBase(path: string, localContent: string, remoteContent: string, state: SyncState | null, gate: ConflictSessionGate, changedPaths: string[], knownBase?: string | null): Promise<string> {
    const united = mergeWithoutBase(localContent, remoteContent);
    if (!united.hasConflicts) return united.mergedText;
    changedPaths.push(await this.preserveLocalAsConflict(path, localContent, remoteContent, state, gate, changedPaths, knownBase));
    return remoteContent;
  }

  /**
   * The base text of `path` — where it IS the version `base_sha256` names.
   *
   * A three-way merge takes its ancestor on trust: against a text that is not
   * the common ancestor it hands back a clean, wrong result. Against this
   * device's own current text nothing has changed here at all — the remote
   * version comes out, every local change is gone, and no conflict copy is
   * written (finding 2026-10-11). More than one writer has put such a text
   * into a row over time: the index, the write chain after a merge of its own,
   * and this worker, which recorded a merge as the base before its upload had
   * gone through. Rows they left are still out there, and a streamed upload
   * moves the hash on without a text. So the text is asked what it is before
   * anything is merged against it; one that is another version counts as
   * none, and the file takes the careful way without an ancestor.
   *
   * One kind of row is let through. Until 2026-10-09 the base text of an
   * upload was kept without the file's byte order mark while the hash was
   * taken with it (and a database layer that drops a leading mark from a
   * bound text leaves the same row). That text is the ancestor's, short of
   * its mark — which is put back in front of it.
   */
  private async commonAncestorText(path: string, baseSha256: string): Promise<string | null> {
    const text = await this.stateRepo.getBaseText(path);
    if (text === null) return null;
    if ((await sha256Hash(text)) === baseSha256) return text;
    // With its mark the text IS the version the hash names: that is the ancestor handed out.
    if (!text.startsWith(BYTE_ORDER_MARK) && (await sha256Hash(BYTE_ORDER_MARK + text)) === baseSha256) return BYTE_ORDER_MARK + text;
    console.warn(`[SyncWorker] ${path}: the stored base text is not the version the base hash names (base=${baseSha256.slice(0, 8)}); reconciling without an ancestor`);
    return null;
  }

  /**
   * The hash of a file on this device, as `base_sha256` holds it: the one of
   * its bytes, whatever its name says it is. For a text file this used to be
   * the hash of what the platform's text reader handed out — for a file in
   * another encoding the hash of no file, or no answer at all.
   */
  private async localSha(path: string): Promise<string> {
    return sha256Bytes(await this.vault.readBinaryFile(path));
  }

  /**
   * Byte-wise reconciliation for binary files (no text decode, no 3-way merge). If the
   * local copy diverged from both the base and the remote, it is preserved as a binary
   * `.CONFLICT` sibling and the remote is adopted; where only the local copy changed
   * since the base, it stays and its upload is queued; otherwise the remote is
   * fast-forwarded in. Nothing is pushed from here — a local change goes up via the queue.
   *
   * Also the way of a file that is text by its name and not by its bytes on
   * either side (`mergeableText`). The remote content becomes the common
   * ancestor here, so the merge base text follows it: its text where the
   * remote version is one — the file was converted to UTF-8 elsewhere, and is
   * text from here on —, and none where it is not. What the row held from the
   * time the file was text, or from a version that kept the lossy decode, is
   * not the ancestor of anything any more.
   */
  /**
   * Whether the remote's version at `path`, with marker `remoteEtag`, is the
   * one this device deleted there before it moved another file onto the name
   * (`SyncQueue.movedOver`): that file then replaces it, and nothing of it
   * is lost. Proven by the marker alone, at this listing: the deletion may
   * have arrived without its answer, and another device written the name
   * since. Any other version there ends the record, and the file is compared
   * with it as with any other device's file — kept as a conflict copy where
   * they differ (review 3, N2).
   */
  private async replacesOwnDeletedVersion(path: string, remoteEtag: string): Promise<boolean> {
    const over = await this.queue.movedOver(path);
    if (!over?.base_etag) return false;
    if (over.base_etag === remoteEtag) return true;
    await this.queue.forgetMovedOver(path);
    return false;
  }

  private async reconcileBinaryFile(
    path: string,
    contentBytes: Uint8Array,
    remoteEtag: string,
    state: SyncState | null,
    now: number,
    changedPaths: string[],
    remoteModifiedAt?: number
  ): Promise<void> {
    // The remote version as the merge base — its hash, its ETag and its text
    // where it is one, in one statement (§ 3.102 no. 7). A file that is no
    // text keeps none: the text of another content is no ancestor of this one.
    const remoteText = isTextFile(path) ? mergeableText(path, contentBytes) : null;
    const remoteSha = await sha256Bytes(contentBytes);
    // Text by its name and not by its bytes: the row says so (§ 3.86 no. 2).
    const recordRemoteAsBase = () => this.stateRepo.recordSyncedBase(path, { sha256: remoteSha, etag: remoteEtag, text: remoteText, notText: isTextFile(path) && remoteText === null });
    const localExists = await this.vault.exists(path);
    let writeNeeded = !localExists;
    // Local hash at read time — the no-write path below only adopts the marker
    // while it is still current (P1 conflict-race; see the guarded repo update).
    let localShaAtRead: string | null = null;

    if (localExists) {
      // The hash where the file lies; its bytes only on the branches that keep them (a phone
      // would carry a whole picture across the WebView bridge for nothing).
      const localSha = await contentSha256Of(this.vault, path);
      const localBytes = () => this.vault.readBinaryFile(path);
      localShaAtRead = localSha;
      if (localSha === remoteSha) {
        writeNeeded = false; // identical content
      } else if (state?.pending_push_sha && remoteSha === state.pending_push_sha) {
        // Own-push echo (2026-07-16, see reconcilePulledFile): the local bytes
        // are newer unsynced work — keep them, adopt the echoed content as the
        // base and re-queue the local push instead of writing a .CONFLICT.
        console.log(`[SyncWorker] adopting own echoed binary push for ${path} (response was lost)`);
        await this.stateRepo.updateRemoteState(path, remoteEtag, state?.remote_id ?? null, now);
        await recordRemoteAsBase();
        await this.stateRepo.clearPendingPushSha(path);
        await this.lookedAt(path, state);
        await this.queue.queueWrite(path, { supersedeRefused: false });
        return;
      } else if (state && state.base_sha256 && remoteSha === state.base_sha256 && !state.recheck) {
        // Changed here, unchanged on the remote: the remote only got a new
        // ETag — a server that re-stamped the file, or one that sends no ETag
        // on an upload, so that the next listing is the first to bring one
        // (Sammelplan § 3.102 no. 6). The local version is the newer one: it
        // stays, and goes up. It used to be taken for "changed on both
        // sides": the change became a conflict copy and the file went back to
        // the remote's version. Text files have had this since § 3.93.
        //
        // Not for a row marked to be looked at again (`SyncState.recheck`):
        // its base hash may be the one an older version took of the file's
        // decoded text, and what lies here that text written back — nothing
        // of it may go up before it was compared with the server's copy, which
        // the branches below do.
        console.log(`[SyncWorker] ${path}: unchanged on the remote, changed here -> keeping the local version`);
        await this.stateRepo.updateRemoteState(path, remoteEtag, state.remote_id ?? null, now);
        await recordRemoteAsBase();
        await this.queue.queueWrite(path, { supersedeRefused: false });
        return;
      } else if (state && state.base_sha256 && localSha === state.base_sha256) {
        writeNeeded = true; // local unchanged since base -> fast-forward to remote
        // A net for as long as some device still runs a version that syncs
        // such a file as decoded text: what comes in is UTF-8 with replacement
        // characters in it, and what lies here is a file in another encoding
        // — in all likelihood the incoming version is a decode of this one,
        // changed or not. It is adopted like any other version, and the file
        // that cannot be rebuilt from it stays next to it.
        if (isTextFile(path) && (mergeableText(path, contentBytes)?.includes(REPLACEMENT_CHARACTER) ?? false)) {
          const bytes = await localBytes();
          if (mergeableText(path, bytes) === null) {
            console.warn(`[SyncWorker] ${path}: the incoming version carries replacement characters; the local file in another encoding is kept as a copy`);
            await this.keepByteCopy(path, bytes, localSha, changedPaths);
          }
        }
      } else if (!state?.base_sha256 && await this.replacesOwnDeletedVersion(path, remoteEtag)) {
        // As for text (`reconcileDownloadedFile`): the remote holds the
        // version this device deleted before it moved this file onto the name.
        await this.lookedAt(path, state);
        await this.queue.queueWrite(path, { supersedeRefused: false });
        return;
      } else {
        // Diverged (both changed, or no reliable base): keep local as .CONFLICT, adopt remote.
        console.warn(`[SyncWorker] CONFLICT (binary): ${path} diverged (localSha=${localSha.slice(0, 8)}, remoteSha=${remoteSha.slice(0, 8)}, base=${state?.base_sha256?.slice(0, 8) ?? "none"})`);
        await this.keepByteCopy(path, await localBytes(), localSha, changedPaths);
        writeNeeded = true;
      }
    }

    if (!this.isRunning) return;

    if (writeNeeded) {
      await this.vault.writeBinaryFile(path, contentBytes);
      changedPaths.push(path);
    }

    // Local is now aligned with the remote; record state with a byte hash (the
    // base text follows below, where the file is text by its name).
    // When we did NOT rewrite the file, adopt the marker only while no concurrent
    // app save changed it since our read (guarded, P1 conflict-race); after our own
    // write the disk state IS remoteSha and the update stays unconditional.
    //
    // A row marked to be looked at again (`SyncState.recheck`) is the exception
    // to the guard: its marker may be the hash an older version took of the
    // file's decoded text, which equals nothing the guard could wait for. The
    // bytes were read a moment ago and are the server's — that is the marker.
    if (writeNeeded || state?.recheck) {
      await this.stateRepo.updateLocalHash(path, remoteSha);
    } else {
      await this.stateRepo.updateLocalHashGuarded(path, remoteSha, localShaAtRead);
    }
    await this.stateRepo.updateRemoteState(path, remoteEtag, state?.remote_id ?? null, now);
    await recordRemoteAsBase();
    // What was written here is the remote's version: when it changed there is
    // when it was edited, not now (see `recordPulledVersion`).
    if (writeNeeded) await this.stateRepo.recordPulledVersion(path, remoteSha, remoteModifiedAt ?? null);
    await this.lookedAt(path, state);
    this.keptByteCopies.delete(path);
  }

  /**
   * Keeps the local bytes of `path` as a `.CONFLICT` copy before the remote
   * version replaces them — once: a copy of exactly these bytes that an
   * earlier attempt left (see `keptByteCopies`) is the copy.
   */
  private async keepByteCopy(path: string, localBytes: Uint8Array, localSha: string, changedPaths: string[]): Promise<void> {
    const kept = this.keptByteCopies.get(path);
    if (kept && kept.sha === localSha && (await this.vault.exists(kept.copy))) return;
    const copy = this.conflictPathFor(path);
    await this.vault.writeBinaryFile(copy, localBytes);
    changedPaths.push(copy);
    this.noteConflictCopy(copy);
    this.keptByteCopies.set(path, { sha: localSha, copy });
  }

  /**
   * The reconcile has compared a file with the server's copy and recorded what
   * it found: a row an older version left to be looked at again
   * (`SyncState.recheck`, lossyTextBaseMigration.ts) loses its mark, and the
   * push may carry the file again.
   */
  private async lookedAt(path: string, state: SyncState | null): Promise<void> {
    if (state?.recheck) await this.stateRepo.clearRecheck(path);
  }

  /**
   * Mirrors a remote deletion for one path, but only when the local copy is UNCHANGED
   * since the last sync — a locally-modified file is kept (it resurfaces as a local-ahead
   * change) rather than destroyed. Device-local paths (.plainva/*, .CONFLICT) are never
   * touched. Shared by the full-listing (missing-from-listing) and incremental (explicit
   * `deleted[]`) deletion paths.
   */
  private async mirrorRemoteDeletion(
    path: string,
    stateMap: Map<string, SyncState>,
    changedPaths: string[],
    collisions?: NameCollision[],
    /** Ask the remote for this one file first (listing-derived absences only). */
    verify = false
  ): Promise<MirrorDeletionOutcome> {
    return withPathMutation(this.stateRepo, [path], () => this.mirrorRemoteDeletionLocked(path, stateMap, changedPaths, collisions, verify));
  }

  /**
   * One full listing in numbers for the host's diagnostics (plan A0). Emitted
   * for the first listing of this worker, whenever something is missing, and
   * when the file count moved noticeably — a provider without a change token
   * lists every cycle, and a line every thirty seconds would push everything
   * else out of a 200-entry log.
   */
  private reportListing(
    metrics: ListingMetrics | undefined,
    pullMs: number,
    listedFiles: number,
    known: number,
    missingPaths: string[]
  ): void {
    const firstOfSession = !this.sawFullListing;
    this.sawFullListing = true;
    const files = metrics?.files ?? listedFiles;
    const previous = this.lastReportedFiles;
    const moved = previous === null || Math.abs(files - previous) > Math.max(10, previous * 0.05);
    if (!this.onListingMetrics || (!firstOfSession && missingPaths.length === 0 && !moved)) return;
    this.lastReportedFiles = files;
    const perFolder = new Map<string, number>();
    for (const p of missingPaths) {
      const key = folderKey(parentFolder(p));
      perFolder.set(key, (perFolder.get(key) ?? 0) + 1);
    }
    const worstFolders = [...perFolder]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([key, missing]) => ({ key, missing }));
    try {
      this.onListingMetrics({
        folders: metrics?.folders ?? 0,
        pages: metrics?.pages ?? 0,
        files,
        ms: metrics?.ms ?? pullMs,
        ...(metrics?.rootId ? { rootId: metrics.rootId } : {}),
        known,
        missing: missingPaths.length,
        firstOfSession,
        worstFolders,
      });
    } catch (e) {
      console.error("[SyncWorker] onListingMetrics consumer failed:", e);
    }
  }

  /**
   * Checks the deletion journal against the remote (plan A3, "Löschprotokoll
   * prüfen"): every entry that still explains something is asked for by path,
   * and an entry whose file EXISTS is taken back — that repairs a journal a
   * wrong confirmation filled (finding 2026-09-20), on this device and, through
   * the journal's own sync, on every other. An entry the provider cannot answer
   * for stays. Paths with a DELETE still queued here are skipped: that deletion
   * simply has not happened yet.
   */
  public async verifyDeletionJournal(onProgress?: (done: number, total: number) => void): Promise<JournalCheckResult> {
    const result: JournalCheckResult = { checked: 0, retracted: 0, absent: 0, unknown: 0 };
    if (!this.deletionJournal) return result;
    await this.deletionJournal.load();
    const queued = await this.queue.getPendingDeletePaths();
    const entries = this.deletionJournal
      .activePathEntries()
      .filter((e) => !queued.some((p) => e.path === p || e.path.startsWith(p + "/")));
    if (entries.length === 0 || !this.target.probeExists) {
      result.unknown = entries.length;
      return result;
    }
    const alivePaths: string[] = [];
    let failures = 0;
    for (const entry of entries) {
      let presence: RemotePresence;
      try {
        presence = await this.target.probeExists({ path: entry.path, remoteId: null });
        failures = 0;
      } catch (e) {
        if (++failures >= JOURNAL_CHECK_MAX_FAILURES) throw e;
        presence = "unknown";
      }
      result.checked++;
      if (presence === "present") alivePaths.push(entry.path);
      else if (presence === "absent") result.absent++;
      else result.unknown++;
      onProgress?.(result.checked, entries.length);
    }
    result.retracted = (await this.deletionJournal.retractPaths(alivePaths)).length;
    // Publish the corrected journal now rather than at the next poll.
    if (result.retracted > 0) this.triggerImmediate();
    return result;
  }

  /**
   * Which of the files a full listing no longer carries MOVED rather than
   * vanished (plan Befunde 2026-09-24, E12), as old path -> new path.
   *
   * By id first: a provider id names one file, so a missing path whose recorded
   * id the listing carries under another name has moved (Drive keeps the id
   * through a rename). By content for stores without ids: a name the listing
   * brings for the FIRST time, whose bytes here — downloaded this cycle — are
   * exactly what the missing path held at the last agreement. Only new names
   * count: a short listing of a vault full of identical notes must still read
   * as a short listing, and it brings no new names. Each new name explains at
   * most one missing path.
   *
   * `byId` tells the two apart: an id listed under a new name is the
   * provider's own statement, a content match is still an inference from the
   * listing — the caller asks the provider about the old name before it goes.
   */
  private async recognizeRemoteMoves(
    missing: ReadonlyArray<{ path: string; state: SyncState }>,
    remotePaths: ReadonlySet<string>,
    idMap: ReadonlyMap<string, string> | undefined,
    stateMap: ReadonlyMap<string, SyncState>,
  ): Promise<Map<string, { to: string; byId: boolean }>> {
    const moves = new Map<string, { to: string; byId: boolean }>();
    if (missing.length === 0) return moves;
    const claimed = new Set<string>();
    if (idMap && idMap.size > 0) {
      const pathById = new Map<string, string>();
      for (const [path, id] of idMap) if (!isLocalOnlyPath(path)) pathById.set(id, path);
      for (const { path, state } of missing) {
        const to = state.remote_id ? pathById.get(state.remote_id) : undefined;
        if (!to || to === path || claimed.has(to)) continue;
        moves.set(path, { to, byId: true });
        claimed.add(to);
      }
    }
    const byBase = new Map<string, string[]>();
    const extensions = new Set<string>();
    const extOf = (p: string) => (p.includes(".") ? p.slice(p.lastIndexOf(".")).toLowerCase() : "");
    for (const { path, state } of missing) {
      if (moves.has(path) || !state.base_sha256) continue;
      const list = byBase.get(state.base_sha256);
      if (list) list.push(path);
      else byBase.set(state.base_sha256, [path]);
      extensions.add(extOf(path));
    }
    if (byBase.size === 0) return moves;
    const fresh: string[] = [];
    for (const path of remotePaths) {
      if (stateMap.has(path) || claimed.has(path) || isLocalOnlyPath(path) || !extensions.has(extOf(path))) continue;
      fresh.push(path);
    }
    if (fresh.length === 0 || fresh.length > MOVE_CONTENT_SCAN_LIMIT) return moves;
    for (const to of fresh) {
      let hash: string;
      try {
        if (!(await this.vault.exists(to))) continue;
        hash = await this.localSha(to);
      } catch {
        continue;
      }
      const from = byBase.get(hash)?.shift();
      if (from) moves.set(from, { to, byId: false });
    }
    return moves;
  }

  /**
   * Asks the target for ONE file, by the id this device recorded for it
   * (finding 2026-09-20). "unknown" covers a target that cannot be asked, an
   * id-based provider without an id for the path, and a probe that failed:
   * none of them is evidence, and the callers treat it as none.
   */
  private async probePresence(path: string, state: SyncState | null | undefined): Promise<RemotePresence> {
    const presence = await this.probePresenceOrFailure(path, state);
    return presence === "failed" ? "unknown" : presence;
  }

  /**
   * `probePresence` for the caller that has to tell a probe that FAILED from a
   * target that could not say: the first may answer a moment later, the second
   * never will.
   */
  private async probePresenceOrFailure(path: string, state: SyncState | null | undefined): Promise<RemotePresence | "failed"> {
    if (!this.target.probeExists) return "unknown";
    this.noteCycleActivity();
    try {
      let remoteId = state?.remote_id ?? null;
      // A row without an id leaves an id-based provider nothing to ask the
      // object about. A name search that finds exactly one file of that name
      // proves it is there and gives the id to remember: from then on the file
      // is asked for by its id like any other, and an answer of "gone" is the
      // object's own (finding 2026-09-20; D7). A search that finds nothing
      // proves nothing and leaves the file "unknown".
      if (!remoteId && state && this.target.lookupRemoteId) {
        const found = await this.target.lookupRemoteId(path);
        if (found) {
          remoteId = found;
          state.remote_id = found;
          await this.stateRepo.updateRemoteId(path, found).catch((e) => console.warn(`[SyncWorker] could not record the remote id of ${path}`, e));
        }
      }
      return await this.target.probeExists({ path, remoteId });
    } catch (e) {
      console.warn(`[SyncWorker] existence probe failed for ${path}; treated as unknown`, e);
      return "failed";
    }
  }

  /** Is `path` a folder on this device? Anything that cannot say counts as no. */
  private async isLocalFolder(path: string): Promise<boolean> {
    try {
      return typeof this.vault.getFileInfo === "function" && (await this.vault.getFileInfo(path))?.isDirectory === true;
    } catch {
      // silent: a path that cannot be asked about is no folder here; it is weighed as a file, as before.
      return false;
    }
  }

  /** The files the remote does not report any more and could not be asked about (see `onUnverifiedFiles`). */
  public getUnverifiedFiles(): string[] {
    return [...this.unverifiedPaths].sort();
  }

  private publishUnverified(next: Iterable<string>): void {
    this.unverifiedPaths = new Set(next);
    const signature = this.getUnverifiedFiles().join("\n");
    if (signature === this.unverifiedSignaled) return;
    this.unverifiedSignaled = signature;
    try {
      this.onUnverifiedFiles?.(this.getUnverifiedFiles());
    } catch (e) {
      console.error("[SyncWorker] onUnverifiedFiles consumer failed:", e);
    }
  }

  /**
   * "Upload again" for files that stay unverified (D7): the row goes, so the
   * push treats the file as new instead of as an update to a remote file it
   * cannot find, and the write is queued. Nothing is deleted anywhere. If the
   * old file still exists in Drive there are two of them afterwards, which the
   * person was told. A file still to be compared with the server's copy
   * (`SyncState.recheck`) takes the way of a kept file instead. Returns how
   * many files were queued.
   */
  public async uploadUnverifiedAgain(paths?: readonly string[]): Promise<number> {
    const wanted = (paths ?? this.getUnverifiedFiles()).filter((p) => this.unverifiedPaths.has(p));
    let queued = 0;
    const rest = new Set(this.unverifiedPaths);
    for (const p of wanted) {
      if (!(await this.vault.exists(p))) {
        rest.delete(p);
        continue;
      }
      if ((await this.stateRepo.getSyncState(p))?.recheck) {
        this.keptMissingPaths.add(p);
        continue;
      }
      await this.stateRepo.deleteSyncState(p);
      await this.queue.queueWrite(p);
      this.keptMissingPaths.delete(p);
      rest.delete(p);
      queued++;
    }
    this.publishUnverified(rest);
    if (queued > 0) this.triggerImmediate();
    return queued;
  }

  /**
   * Whether this cycle has something to write: a queued operation that is
   * due, settings to push, or anything of this device's the settings
   * sideband would carry (plan L7b). A queue that cannot say counts as one.
   */
  private async writesWaiting(sideband: SidebandSeen | false = {}): Promise<boolean> {
    if (this.settingsPushPending) return true;
    if (sideband !== false && (await this.sidebandWritesWaiting(sideband))) return true;
    const queue = this.queue as Partial<SyncQueue>;
    return typeof queue.hasOperationDue === "function" ? await queue.hasOperationDue() : true;
  }

  /**
   * Whether the last full listing is `maxAgeMs` old. Measured on both
   * clocks: the wall clock runs on while the app sleeps in the background
   * (the monotonic one may not), and the monotonic one runs on when the wall
   * clock is set back. A wall clock that went back past the last listing
   * counts as due (plan L7b, finding M-2 of 2026-11-27: the minute of the
   * WebDAV shortcut must hold whatever the clock does).
   */
  private fullListingDue(maxAgeMs: number): boolean {
    const wall = Date.now() - this.lastFullListingAt;
    const mono = this.lastFullListingMono > 0 ? monotonicNow() - this.lastFullListingMono : 0;
    return wall < 0 || wall >= maxAgeMs || mono >= maxAgeMs;
  }

  /** Keeps `remoteView` in step with a listing (see there). */
  private updateRemoteView(result: PullResult, full: boolean): void {
    if (full) this.remoteView.clear();
    for (const [path, etag] of result.etagMap) {
      const modifiedMs = result.mtimeMap?.get(path);
      this.remoteView.set(path, modifiedMs === undefined ? { etag } : { etag, modifiedMs });
    }
    for (const path of result.deleted ?? []) this.remoteView.delete(path);
  }

  /** What the card's facts and actions need of this worker (nameTwins.ts). */
  private nameTwinContext(): NameTwinContext {
    const vault = this.vault as IVaultAdapter & { keepSnapshot?: (path: string, bytes: Uint8Array) => Promise<void> };
    return {
      vault: this.vault,
      target: this.target,
      queue: this.queue,
      stateRepo: this.stateRepo,
      remote: (path) => this.remoteView.get(path),
      remotePaths: () => this.remoteView.keys(),
      ...(typeof vault.keepSnapshot === "function" ? { keepSnapshot: (path: string, bytes: Uint8Array) => vault.keepSnapshot!(path, bytes) } : {}),
      touch: () => this.noteCycleActivity(),
      relist: async () => {
        const listing = await this.target.pull();
        this.updateRemoteView(listing, true);
        return new Set(listing.etagMap.keys());
      },
    };
  }

  /**
   * The card's two actions (finding 2026-11-03): removes the twin spellings
   * whose bytes are the same as their composed file, or keeps the differing
   * ones as files of their own (`resolveTwinSpellings`). Runs between cycles,
   * never beside one, on a fresh full listing; the next cycle follows at once
   * and takes the card down for what was resolved. Letter-case cases are the
   * shell's: it renames them through its own rename path.
   */
  public async resolveNameCollisions(action: NameCollisionAction): Promise<NameTwinResolution> {
    if (!this.isRunning) throw new Error("the sync is not running");
    if (this.resolvingNames) throw new Error("a resolution is already running");
    this.resolvingNames = true;
    try {
      while (this.isSyncing) {
        const cycle = this.currentCycle;
        await (cycle ? cycle.catch(() => undefined) : new Promise((r) => setTimeout(r, 50)));
      }
      if (!this.isRunning) throw new Error("the sync is not running");
      // Holds the next cycle back: executeCycle returns while this is set.
      this.isSyncing = true;
      try {
        const ctx = this.nameTwinContext();
        const listing = await this.target.pull();
        this.updateRemoteView(listing, true);
        const collisions: NameCollision[] = [...this.lastNameCollisions];
        await this.reportTwinSpellings(new Set(listing.etagMap.keys()), await this.stateRepo.getAllStates(), false, collisions);
        const changed: string[] = [];
        const result = await resolveTwinSpellings(ctx, groupNameCollisions(collisions), action, changed);
        if (changed.length > 0) {
          try {
            this.onFilesChanged?.([...new Set(changed)]);
          } catch (e) {
            console.error("[SyncWorker] onFilesChanged failed:", e);
          }
        }
        return result;
      } finally {
        this.isSyncing = false;
      }
    } finally {
      this.resolvingNames = false;
      if (this.isRunning) this.triggerFullListing();
    }
  }

  /**
   * Twin spellings (ADR 0016): a name the remote lists, or this device's sync
   * state still carries, that is not NFC is a second spelling standing next
   * to its composed form. It is not synced; it is reported on the "Two
   * spellings, one file" card for as long as it exists somewhere. A sync row
   * for a twin that neither the remote (by a full listing) nor this device
   * holds any more is forgotten — nothing on disk or remote is touched. Such
   * rows come from the identity migration, which keeps both rows of a pair
   * rather than merge them.
   */
  private async reportTwinSpellings(
    remotePaths: ReadonlySet<string>,
    stateMap: Map<string, SyncState>,
    fullListing: boolean,
    collisions: NameCollision[],
  ): Promise<void> {
    const report = (path: string) => {
      const pair = { path, twin: toPathIdentity(path) };
      if (!collisions.some((c) => c.path === pair.path && c.twin === pair.twin)) collisions.push(pair);
    };
    // What the cloud holds is known from the last full listing on (a change
    // listing carries only what changed).
    const inCloud = (path: string) => remotePaths.has(path) || this.remoteView.has(path);
    for (const path of new Set([...remotePaths, ...this.remoteView.keys()])) {
      if (isTwinSpelling(path) && !isLocalOnlyPath(path)) report(path);
    }
    for (const path of [...stateMap.keys()]) {
      if (!isTwinSpelling(path) || inCloud(path) || isLocalOnlyPath(path)) continue;
      let here: boolean;
      try {
        here = await this.holdsLocalIdentity(path);
      } catch (e) {
        console.warn(`[SyncWorker] could not look for the twin spelling ${path}; keeping its sync row`, e);
        report(path);
        continue;
      }
      if (here) {
        report(path);
      } else if (fullListing) {
        console.warn(`[SyncWorker] forgetting the sync row of the twin spelling ${path}: gone here and on the remote`);
        await this.stateRepo.deleteSyncState(path);
        stateMap.delete(path);
      } else {
        report(path);
      }
    }
  }

  /**
   * Whether the local copy of a text file says what the synced base says,
   * read the way an editor reads it: `\n` line ends, no byte order mark — a
   * file an older version rewrote in another form (§ 3.50) is then not taken
   * for an edit made here.
   *
   * The stored base text is trusted only where it IS the synced base: the
   * remote confirmed the file, and the text hashes to the recorded base. A
   * row the remote never confirmed holds this device's own text (the indexer
   * writes it for every new file), and a streamed push advances the hash but
   * leaves the text of an earlier version behind — on either, "same text"
   * would remove a file nobody deleted.
   */
  private async sameTextAsBase(path: string, state: SyncState): Promise<boolean> {
    if (!state.remote_etag || !state.base_sha256 || !isTextFile(path)) return false;
    const baseText = await this.stateRepo.getBaseText(path);
    if (baseText == null) return false;
    if ((await sha256Bytes(new TextEncoder().encode(baseText))) !== state.base_sha256) return false;
    const localText = mergeableText(path, await this.vault.readBinaryFile(path));
    if (localText == null) return false;
    return editorTextOf(localText) === editorTextOf(baseText);
  }

  /** Whether this device's listing carries exactly the identity `path`. */
  private async holdsLocalIdentity(path: string): Promise<boolean> {
    const slash = path.lastIndexOf("/");
    const parent = slash < 0 ? "" : path.slice(0, slash);
    let entries: VaultFileInfo[];
    try {
      entries = await this.vault.listDir(parent, false);
    } catch (e) {
      if ((e as { name?: string } | null)?.name === "VaultFileNotFoundError") return false;
      throw e;
    }
    return entries.some((entry) => entry.path === path);
  }

  /**
   * The read stamps an index row of the file at `path` can carry while the
   * worker removes it: the row the index holds now, and the file's own time —
   * the stamp of every row a pass writes for exactly this file, also one it
   * writes or reads again after this question (a scan that had read the file
   * before it went). Without either, nothing will be reported.
   */
  private async ownRemovalStamps(path: string): Promise<IndexedRowStamp[]> {
    return ownRemovalStamps(() => this.queue.indexedRow(path), this.vault, path);
  }

  private async mirrorRemoteDeletionLocked(
    path: string,
    stateMap: Map<string, SyncState>,
    changedPaths: string[],
    collisions?: NameCollision[],
    verify = false
  ): Promise<MirrorDeletionOutcome> {
    if (isLocalOnlyPath(path)) return "localOnly";

    // Never delete while a name collision is in play. Two known paths that differ
    // only in capitalization or accent spelling are ONE file for Drive's search and
    // for Windows/macOS file systems, so "the remote no longer lists this path" may
    // simply mean "the remote lists the twin instead" — mirroring it deleted a note
    // the user still had. Report it and keep both files.
    const twin = findCollidingPath(path, stateMap.keys());
    if (twin) {
      collisions?.push({ path, twin });
      console.warn(
        `[SyncWorker] not mirroring deletion of ${path}: collides with ${twin} (capitalization/accents)`
      );
      return "collision";
    }

    // No deletion is ever concluded from a listing for a path whose own rename
    // or delete has not reached the remote yet (issue 113). queueRename moves
    // the sync_state row — remote ETag and merge base included (#59) — to the
    // DESTINATION, so until the MOVE is pushed that row reads "was up there,
    // is missing now", and the provider honestly answers "absent". Deleting on
    // that evidence removed every note moved or renamed in the app with WebDAV
    // and S3, one cycle before the MOVE would have gone up. The listing is
    // believed again once the queue no longer holds the operation. Checked here,
    // under the path lock, because the caller's snapshot can predate a move.
    if (await this.queue.hasPendingStructuralOp(path)) {
      console.log(`[SyncWorker] not mirroring deletion of ${path}: its rename/delete is still queued`);
      return "awaitingStructure";
    }

    const state = await this.stateRepo.getSyncState(path);
    const localExists = await this.vault.exists(path);
    if (!localExists) {
      await this.stateRepo.deleteSyncState(path);
      this.keptMissingPaths.delete(path);
      return "gone";
    }
    const localSha = await this.localSha(path);
    // Unchanged since the last sync — by its hash, or by its text where only
    // the form differs from the recorded base (line ends, byte order mark,
    // § 3.50). Bytes that differ from a base this device once recorded in
    // another form are no edit, and keeping such a file would carry a
    // deletion made on purpose elsewhere back to every device (finding
    // 2026-10-19).
    //
    // A file the person said to keep (`keptMissingPaths`) is kept whatever it
    // holds: it takes the way of a local edit below.
    const unchanged = !this.keptMissingPaths.has(path) && (Boolean(state?.base_sha256 && localSha === state.base_sha256)
      || (state != null && (await this.sameTextAsBase(path, state))));
    if (unchanged) {
      // The invariant of plan A1: no local file is removed on the word of a
      // listing while the target can be asked about the file itself. A probe
      // that finds it alive ends the matter — for this file, and the cycle
      // treats it as proof that the listing cannot be trusted.
      if (verify && (await this.probePresence(path, state)) === "present") return "stillRemote";
      // The indexer will report this file as vanished; the shell must be able
      // to tell that the WORKER removed it (plan A2) — marked before, not after.
      // Marked for the rows that can be reported for this file, not for the
      // path: a mark that answered by name answered the next file of that
      // name instead (finding 2026-10-12).
      const register = this.options.ownDeletions;
      const stamps = register ? await this.ownRemovalStamps(path) : [];
      if (stamps.length > 0) register!.mark(path, stamps);
      // In the database too, before the file goes: a runtime that ends (a
      // crash, a close) between the removal and its record leaves the next one
      // to find the file missing, and it must not take that for the person's deletion.
      // Optional: a sync state kept elsewhere than in the index database has no next runtime to tell.
      await this.stateRepo.noteOwnRemoval?.(path, stamps);
      try {
        await this.vault.deleteItem(path);
      } catch (e) {
        if (stamps.length > 0) register!.unmark(path);
        await this.stateRepo.forgetOwnRemoval?.(path).catch((error: unknown) => {
          // silent: a note left over is dropped by the next start, which finds the file still there (`adoptOwnRemovals`).
          console.error("[SyncWorker] forgetting the note of an own removal failed", error);
        });
        throw e;
      }
      await this.stateRepo.deleteSyncState(path);
      await this.stateRepo.forgetOwnRemoval?.(path);
      changedPaths.push(path);
      return "deleted";
    }
    // Nothing of ours was up there: a row the remote never confirmed (or none
    // at all) has no deletion to mirror. The local file stays as it is and
    // goes up, if at all, the way any local file does.
    if (!state?.remote_etag) return "untracked";

    // Local has unsynced edits -> keep it. Counted and reported (P1): a silent
    // skip is how a "deleted" note used to reappear without anyone knowing why.
    //
    // Where the absence is only a listing's word, the file is asked for first
    // (plan A1, as for a deletion): one that is still up there is the
    // listing's mistake. Only "gone" counts as gone. No answer, and the
    // "unknown" of a provider that can only search by name for a file without
    // its id (the search that lost files on 2026-09-20), are asked again with
    // the next listing — carried up as new next to a living original, the
    // file would stand twice under one name on Drive.
    if (verify) {
      const presence = await this.probePresenceOrFailure(path, state);
      if (presence === "present") return "stillRemote";
      if (presence !== "absent") return "unverified";
    }
    // Keeping it means carrying it up again (finding 2026-10-19). The row
    // still pointed at a remote file that no longer exists: nothing queued the
    // upload, the next full listing found the same file missing again, and the
    // shell said "kept" every cycle while the file lived on this device only.
    // As `keepSuspendedDeletionsLocal` does for the files of a held mass
    // deletion, the row goes — the push then treats the file as new instead of
    // as an update to a remote file that is gone — and the write is queued.
    // That also ends a `SyncState.recheck` mark: once the remote holds no copy,
    // there is nothing left to compare the local one with.
    await this.stateRepo.deleteSyncState(path);
    await this.queue.queueWrite(path);
    this.keptMissingPaths.delete(path);
    return "keptLocalEdits";
  }

  /**
   * Reconciles ONE pulled file against local state: download, binary or 3-way text
   * merge (conflict copies on divergence), local write and sync_state advance.
   * Extracted from the cycle loop so a per-file failure can be caught and skipped
   * without aborting the whole pull.
   */
  private async reconcilePulledFile(
    path: string,
    remoteEtag: string,
    _state: SyncState | null,
    now: number,
    changedPaths: string[],
    download?: () => Promise<Uint8Array | null>,
    remoteModifiedAt?: number
  ): Promise<void> {
    // A pending DELETE or RENAME must still short-circuit reconcile: re-downloading
    // and rewriting a file the user is deleting/renaming would resurrect it.
    //
    // A pending WRITE, however, must NOT skip reconcile. The old blanket skip let the
    // subsequent processQueue push the local version straight over a concurrently
    // changed remote — a silent overwrite with no .CONFLICT (the reported data loss).
    // We reconcile the file here instead; the reconciled state (base advanced to the
    // remote) makes the queued write self-cancel in the engine's push guard when
    // local == remote, or carry a clean 3-way merge when it doesn't. A genuinely
    // conflicting remote change is preserved as a .CONFLICT rather than lost. (Merges
    // resolve cleanly for the common single-writer echo case because remote == base.)
    if (await this.queue.hasPendingStructuralOp(path)) {
      console.log(`[SyncWorker] skip reconcile for ${path}: pending delete/rename`);
      return;
    }

    const contentBytes = await (download ? download() : this.target.download(path));
    if (!contentBytes) return;

    await new ConflictSessions(this.vault, this.stateRepo, this.stateRepo).withMutation(path, async gate => {
      if (await this.queue.hasPendingStructuralOp(path)) return;
      // The listing snapshot can predate a local save or another window's
      // conflict resolution. Re-read only after entering their shared gate.
      const current = await this.stateRepo.getSyncState(path);
      await this.reconcileDownloadedFile(path, contentBytes, remoteEtag, current, now, changedPaths, gate, remoteModifiedAt);
    });
  }

  private async reconcileDownloadedFile(
    path: string, contentBytes: Uint8Array, remoteEtag: string,
    state: SyncState | null, now: number, changedPaths: string[], gate: ConflictSessionGate,
    remoteModifiedAt?: number
  ): Promise<void> {

    // Defensive end-to-end-encryption guard (A3): if the remote bytes are a PVE1
    // sealed blob, another device encrypted this vault and we cannot decrypt.
    // Throw before ANY local write so ciphertext never lands in a file. This is a
    // FatalSyncProtocolError, so guardPullStep rethrows it immediately and ends
    // the whole cycle before the push (no plaintext leaves this device either).
    if (isSealedBlob(contentBytes))
      throw new FatalSyncProtocolError(
        "encrypted-without-key",
        `remote content is end-to-end encrypted and this device cannot decrypt it (${path})`
      );

    // Binary files (images, PDFs, …) must never be decoded to text and merged —
    // that corrupts them. Reconcile them byte-wise with conflict-copy on divergence.
    //
    // So does a file that is text by its name and not by its bytes
    // (`mergeableText`): a `.csv` in Windows-1252, a `.txt` in UTF-16. The name
    // alone used to decide, and what was written here was the decoded text —
    // every byte that is not UTF-8 replaced, on a device that had done nothing
    // but pull (finding 2026-10-09). One side being such a file is enough:
    // there is no text to merge the other side into.
    //
    // The text is taken with its byte order mark, where it has one: it is what
    // gets written here, and a decoder left to itself drops the mark — the file
    // arrived on the second device without it, and a merge with the local
    // version, which still had it, saw a changed first line on both sides.
    //
    // Both sides are read as BYTES and asked the same question. What a
    // platform's text reader makes of a file — whether it replaces what is not
    // UTF-8, refuses the file, or hands the text out without its mark — has no
    // part in what the sync decides.
    const remoteContent = mergeableText(path, contentBytes);
    const localBytes = remoteContent !== null && await this.vault.exists(path) ? await this.vault.readBinaryFile(path) : null;
    const localContent = localBytes === null ? null : mergeableText(path, localBytes);
    if (remoteContent === null || (localBytes !== null && localContent === null)) {
      await this.reconcileBinaryFile(path, contentBytes, remoteEtag, state, now, changedPaths, remoteModifiedAt);
      return;
    }
    const remoteSha = await sha256Hash(remoteContent);
    const localExists = localBytes !== null;
    let mergedContent = remoteContent;
    // Local hash at read time — the no-write path below only adopts the marker
    // while it is still current (P1 conflict-race; see the guarded repo update).
    let localShaAtRead: string | null = null;

    if (localBytes !== null && localContent !== null) {
      const localSha = await sha256Bytes(localBytes);
      localShaAtRead = localSha;

      if (classifyTaskNotes(localContent, remoteContent) === "different") {
        const copyPath = await preserveDisplacedTask(this.vault, path, localContent);
        changedPaths.push(copyPath);
        await this.queue.queueWrite(copyPath);
        // The old canonical path remains attached to the remote task. Its
        // existing links survive; the displaced task takes the next free number
        // of its title ("Title 2"), decided by the anchors found there.
        // A crash before here leaves the source; after here its copy is queued.
        if (mergeableText(path, await this.vault.readBinaryFile(path)) !== localContent) throw new Error("task_source_changed");
        mergedContent = remoteContent;
      } else if (localSha === remoteSha || taskNotesEquivalent(localContent, remoteContent)) {
        mergedContent = remoteContent; // identical content
      } else if (state?.pending_push_sha && remoteSha === state.pending_push_sha) {
        // Own-push echo (2026-07-16): the remote content IS the upload whose
        // response we lost (app killed/backgrounded mid-push, timed-out call
        // that the server still committed). The local file already carries
        // NEWER edits typed since then. Merging the echo against the stale
        // base fabricated a .CONFLICT holding the typing-pause snapshot and
        // reset the main file — instead, adopt the echo as the new common
        // ancestor, leave the local file untouched and (re-)queue its push
        // (the original queue op may have been consumed before the kill).
        console.log(`[SyncWorker] adopting own echoed push for ${path} (response was lost)`);
        await this.stateRepo.recordSyncedBase(path, { sha256: remoteSha, etag: remoteEtag, text: remoteContent });
        await this.stateRepo.updateRemoteState(path, remoteEtag, state?.remote_id ?? null, now);
        await this.stateRepo.clearPendingPushSha(path);
        await this.lookedAt(path, state);
        await this.queue.queueWrite(path, { supersedeRefused: false });
        return;
      } else if (state && state.base_sha256 && localSha === state.base_sha256) {
        mergedContent = remoteContent; // local unchanged since base -> fast-forward
      } else if (state && state.base_sha256) {
        // Both sides changed -> attempt a 3-way merge against the base — the
        // text that is the version `base_sha256` names, and no other.
        //
        // Where the remote is unchanged since the base — a new ETag and
        // nothing else: a server that re-stamped the file, or one that sends
        // no ETag on an upload, so that the next listing is the first to bring
        // one — its content IS that version, whatever text the row holds. The
        // local change then merges against it and stands; a row without a
        // usable text must not turn a change nobody else touched into a
        // conflict copy.
        const baseText = remoteSha === state.base_sha256 ? remoteContent : await this.commonAncestorText(path, state.base_sha256);
        if (baseText !== null) {
          const mergeRes = mergeText(baseText, localContent, remoteContent);
          if (mergeRes.hasConflicts) {
            const cp = await this.preserveLocalAsConflict(path, localContent, remoteContent, state, gate, changedPaths, baseText);
            changedPaths.push(cp);
            mergedContent = remoteContent; // adopt remote; local kept as .CONFLICT
          } else {
            mergedContent = mergeRes.mergedText;
          }
        } else {
          mergedContent = await this.reconcileWithoutBase(path, localContent, remoteContent, state, gate, changedPaths, null);
        }
      } else if (await this.replacesOwnDeletedVersion(path, remoteEtag)) {
        // The remote holds exactly the version this device deleted at the
        // name before it moved this file there: the file stays, and its
        // upload replaces that version on its marker. No base is recorded:
        // the deleted version is no ancestor of the moved file.
        console.log(`[SyncWorker] ${path}: the remote holds the version deleted here before a file was moved onto the name -> keeping the local file`);
        await this.lookedAt(path, state);
        await this.queue.queueWrite(path, { supersedeRefused: false });
        return;
      } else {
        // No reliable base (e.g. first connect) and content diverges. Never
        // silently overwrite the working copy: preserve it as .CONFLICT and
        // adopt remote as canonical local.
        mergedContent = await this.reconcileWithoutBase(path, localContent, remoteContent, state, gate, changedPaths);
      }
    }

    if (!this.isRunning) return;

    // Only rewrite the local file when the reconciled content actually differs
    // from what is on disk. Skipping the no-op write is what stops a just-pushed
    // change (or our own etag flux) from echoing back into the open editor.
    const writeNeeded = !localExists || mergedContent !== localContent;
    // Push when our reconciled content differs from what the remote has.
    const pushMerge = mergedContent !== remoteContent;

    if (writeNeeded) {
      await this.vault.writeTextFile(path, mergedContent);
      changedPaths.push(path);
    }

    const newLocalSha = await sha256Hash(mergedContent);
    // When we did NOT rewrite the file, adopt the local marker only while no
    // concurrent app save changed it since our read (guarded, P1 conflict-race);
    // base_text still advances unconditionally. After our own write the update
    // stays unconditional.
    //
    // The base text is the REMOTE version — the one the base hash recorded
    // below names. Where the reconciled content is ahead of it (both sides
    // merged, or a local change that still waits for its upload), that content
    // is this device's text and no common ancestor until its upload has gone
    // through; the push records it as the base then. It used to be recorded
    // here already. An upload that was refused, deferred or cut off left the
    // row naming the remote version and holding the local one — and the next
    // change from the other device was merged against this device's own text:
    // its version came out, the change made here was gone, and no conflict
    // copy was written (finding 2026-10-12).
    //
    // Hash, ETag, text and local marker in one statement (§ 3.102 no. 7).
    await this.stateRepo.recordSyncedBase(path, { sha256: remoteSha, etag: remoteEtag, text: remoteContent },
      writeNeeded ? { sha256: newLocalSha } : { sha256: newLocalSha, expected: localShaAtRead });

    if (pushMerge) {
      // Our reconciled content is ahead of the remote -> enqueue a push so
      // processQueue (below) propagates it this same cycle.
      await this.stateRepo.updateRemoteState(path, remoteEtag, null, now);
      await this.queue.queueWrite(path, { supersedeRefused: false });
    } else {
      // Fully in sync with the remote version.
      await this.stateRepo.updateRemoteState(path, remoteEtag, null, now);
      // Written here AS the remote's version: when it changed there is when it
      // was edited, not the moment of this download (Sammelplan § 3.164). A
      // merge is this device's work and keeps the local time.
      if (writeNeeded) await this.stateRepo.recordPulledVersion(path, newLocalSha, remoteModifiedAt ?? null);
    }
    await this.lookedAt(path, state);
  }

  public async runCycle(gen = this.activeCycleGen) {
    // A folder that showed a workspace this device may not sync next to gets nothing more (R8).
    if (this.workspaceHalt) return;
    // Cycle liveness: false once the worker stops OR the watchdog abandoned
    // THIS cycle (generation bump). Every loop boundary below checks it, so a
    // zombie cycle whose hung await eventually settles stops writing at the
    // next opportunity instead of racing the fresh cycle.
    const alive = () => this.isRunning && this.activeCycleGen === gen;
    // Paths changed locally by THIS cycle plus the emission cursor for chunked
    // onFilesChanged delivery. Hoisted out of the try so the finally can flush
    // whatever was already written before an abort: sync_state advances per file,
    // so a write this cycle never reports would never be reported again.
    const changedPaths: string[] = [];
    let emittedCount = 0;
    const flushChangedPaths = (force = false) => {
      if (!this.onFilesChanged) return;
      while (
        changedPaths.length - emittedCount >= CHANGED_PATHS_CHUNK ||
        (force && changedPaths.length > emittedCount)
      ) {
        const chunk = changedPaths.slice(emittedCount, emittedCount + CHANGED_PATHS_CHUNK);
        // Advance the cursor BEFORE invoking the consumer: a throwing consumer
        // must not re-consume its chunk on the next flush.
        emittedCount += chunk.length;
        try {
          this.onFilesChanged(chunk);
        } catch (e) {
          console.error("[SyncWorker] onFilesChanged consumer failed:", e);
        }
      }
    };
    // Per-file pull resilience (mirrors the push side's continue-past-poison
    // behavior): one failing download/merge/deletion-mirror skips that file instead
    // of aborting the cycle; an unbroken streak of failing ATTEMPTS aborts (outage
    // heuristic — etag-skips don't touch the streak). Any failure blocks cursor
    // adoption below, so skipped files are re-listed and retried next cycle.
    let pullFailureCount = 0;
    let pullFailure: { path: string; error: unknown } | undefined;
    let consecutivePullFailures = 0;
    // Files that can never be synced here: skipped, named, and no reason to
    // hold the vault - a file that fails for a reason waiting can fix does.
    // They are no pull failure: they neither hold the cursor nor the first
    // cycle, and they are asked for again on their own (review 2026-10-27).
    const known = new Map((await this.storedUnsyncable()).map((entry) => [entry.path, entry]));
    const refusedForGood = (e: unknown): UnsyncableFileError | null =>
      e instanceof UnsyncableFileError ? e : e instanceof Error && e.cause instanceof UnsyncableFileError ? e.cause : null;
    const markRefused = async (path: string, reason: string, etag: string) => {
      console.error(`[SyncWorker] skipped ${path}: ${reason}`);
      const now = Date.now();
      // Kept in memory too, so the status names it even where the store failed.
      const previous = known.get(path);
      known.set(path, { path, reason, etag, attempts: (previous?.attempts ?? 0) + 1, retryAt: nextUnsyncableRetry((previous?.attempts ?? 0) + 1, now) });
      try {
        known.set(path, await this.stateRepo.markUnsyncable(path, reason, etag, now));
      } catch (e) {
        // silent: kept in memory above, so this cycle's status names it; the next cycle records it again.
        console.warn(`[SyncWorker] could not record ${path} as unsyncable`, e);
      }
    };
    const clearRefused = async (path: string) => {
      if (!known.delete(path)) return;
      try {
        await this.stateRepo.clearUnsyncable(path);
      } catch (e) {
        // silent: the mark in memory is gone for this cycle; the stored one is asked again and cleared by the next pull that gets through.
        console.warn(`[SyncWorker] could not clear the unsyncable mark of ${path}`, e);
      }
    };
    const guardPullStep = async (path: string, step: () => Promise<void>, etag = "") => {
      this.noteCycleActivity();
      try {
        await step();
        consecutivePullFailures = 0;
        await clearRefused(path);
      } catch (e) {
        // A protocol violation (encrypted remote we can't read, plaintext in
        // strict mode, key/manifest mismatch) is fatal: never counted as an
        // ordinary single-file failure — rethrow so it ends the whole cycle
        // before the push, fail-closed (settings-sync plan §3.5/A3).
        if (e instanceof FatalSyncProtocolError) throw e;
        const never = refusedForGood(e);
        // A name this device's file system will not store is refused for good
        // too (Sammelplan § 3.158 Nr. 7): it used to count as an ordinary
        // failure and hold the vault's first cycle for a file no retry brings.
        const reason = never?.reason ?? await localNameRefusal(path, e, (p) => this.vault.exists(p));
        if (reason) {
          await markRefused(path, reason, etag);
          flushChangedPaths();
          return;
        }
        pullFailureCount++;
        if (!pullFailure || (classifySyncError(e) === "fatal" && classifySyncError(pullFailure.error) === "transient"))
          pullFailure = { path, error: e };
        consecutivePullFailures++;
        console.error(`[SyncWorker] pull step failed for ${path}:`, e);
        if (consecutivePullFailures >= MAX_CONSECUTIVE_PULL_FAILURES) {
          const cause = pullFailure?.error ?? e;
          throw new AggregateError(cause === e ? [e] : [cause, e],
            `pull aborted after ${MAX_CONSECUTIVE_PULL_FAILURES} consecutive file failures (${pullFailureCount} failed this cycle): ${syncErrorMessage(cause)}`,
            { cause: e }
          );
        }
      }
      flushChangedPaths();
    };
    try {
      console.log("[SyncWorker] cycle start");
      this.setCycleStatus(gen, "syncing");

      // 0. Fail-closed protocol guard (opt-in): inspect the encryption manifest
      // before touching data. A FatalSyncProtocolError here ends the cycle in the
      // outer catch (error status + cursor reset) — never a pull, never a push.
      if (this.settingsSyncRunner?.guardBeforeCycle && alive()) {
        await this.settingsSyncRunner.guardBeforeCycle(this.rawTarget, this.vault);
      }

      // 1. Pull the remote change set. Change-token providers (Drive) pull only what
      // changed since the last cursor — a single cheap changes.list instead of walking the
      // whole tree every cycle — with a periodic full listing as a safety net. Every other
      // provider (no getStartCursor) always takes the full-listing path, exactly as before.
      const cadence = this.target.fullListingCadence;
      // The target may send this cycle to a full listing before any pull
      // (WebDAV: the vault folder's tag moved, or this device wrote). Asked
      // whenever a cursor is held, also before a due full listing: its probe
      // is what that listing is checked against. A question that fails lists
      // in full.
      let targetWantsFull = false;
      // The sideband fingerprint this cycle read before its pull, if any: its
      // settings run takes it as "before" instead of reading again, so a
      // cycle reads it at most once (L7b review, rule 1).
      const sidebandSeen: SidebandSeen = {};
      if (this.cursor && this.target.shouldListFully) {
        try {
          // Anything to write lists first, as every cycle did before: a
          // cycle on the tag alone writes nothing (`listedNothing`).
          //
          // The probe is asked even then (note H1 of the L7b review): a full
          // listing is checked against the tag it saw right before, and
          // without one a listing that sends this cycle in full for its own
          // writes - after every change to the settings, since L7b - would
          // earn and test nothing. Its PROPFIND costs one small request.
          const writes = await this.writesWaiting(sidebandSeen);
          const moved = await this.target.shouldListFully();
          targetWantsFull = writes || moved;
        } catch (e) {
          console.warn("[SyncWorker] the target could not tell whether anything changed; listing in full", e);
          targetWantsFull = true;
        }
      }
      // Another device's file the last push left at the remote, which this
      // device skipped while its deletion or move waited: a listing of
      // changes only would not carry it (loeschen-ohne-basis). Taken in every
      // cycle; a full listing that could not pull every file gives it back
      // (below), so a wish lasts until a listing has answered it.
      const pushWantsFull = this.engine.takeFullListingWish?.() ?? false;
      const doFullListing =
        !this.cursor ||
        targetWantsFull ||
        pushWantsFull ||
        this.cyclesSinceFull >= (cadence?.cursorPullsBetween ?? FULL_LISTING_EVERY_N_CYCLES) ||
        // Wall-clock safety net: background pauses freeze the cycle counter,
        // so measure real time too (see FULL_LISTING_MAX_AGE_MS).
        (this.lastFullListingAt > 0 && this.fullListingDue(cadence?.maxAgeMs ?? FULL_LISTING_MAX_AGE_MS));
      let seededCursor: string | undefined;
      if (doFullListing && this.target.getStartCursor) {
        // Fetch the change token BEFORE the listing so the next incremental pull OVERLAPS
        // the listing (a change landing mid-listing is caught next cycle, never dropped in
        // a gap). The overlap only costs an idempotent re-reconcile.
        try {
          seededCursor = await this.target.getStartCursor();
        } catch (e) {
          console.warn("[SyncWorker] getStartCursor failed; staying on full listings", e);
        }
      }
      const pullStartedAt = Date.now();
      const pullResult = doFullListing
        ? await this.target.pull()
        : await this.target.pull(this.cursor);
      // The folder's own listing is the probe (R8): one that carries a genesis
      // (any case) shows a folder that is - or just became - an encrypted
      // workspace. `.pvws/` is local-only and drops out below, so this is the
      // one place it shows, and nothing has been written to the remote yet in
      // this cycle. A listing without one costs nothing.
      const listedGenesis = [...pullResult.etagMap.keys()].find((path) => isWorkspaceGenesisPath(path));
      if (listedGenesis !== undefined) {
        if (this.options.workspaceListed) await this.options.workspaceListed(this.rawTarget, listedGenesis);
        else throw new FatalSyncProtocolError("encrypted-workspace", "the cloud folder holds an encrypted workspace");
      }
      // A cursor pull that could not resolve every change may have missed a
      // brand-new folder - a workspace's `.pvws/` among them: this cycle writes
      // nothing, and the full listing follows at once.
      //
      // What it costs: on Drive (the only target with an unresolved change),
      // each folder rename, move or new folder whose parent the cursor cannot
      // place delays the local pushes by one full walk. It is kept rather than
      // narrowed because the target does not say WHICH change it could not
      // place: the cycle cannot prove the unplaced item is not a `.pvws`
      // folder or its genesis, so it cannot prove a push here is safe.
      // `recordQueuedDeletionIntents` belongs to the journal step and goes
      // with it: the deletes it would record are still queued, and the full
      // cycle right after records them before its own journal merge.
      const writesDeferred = !doFullListing && (!!pullResult.needsFullListing || !!pullResult.listedNothing);
      if (!writesDeferred) this.sessionListingClear = true;

      // 0b. Deletion journal (P1): merged right after the listing (R8: nothing
      // is written before it) and before the reconcile, so the reconcile
      // already knows which absences a human confirmed. Its own try/catch: a
      // journal hiccup falls back to the local journal and never stops the
      // file sync.
      if (this.deletionJournal && alive() && !writesDeferred) {
        // Local persistence must succeed before any confirmed row can retire.
        await this.recordQueuedDeletionIntents();
        try {
          await this.deletionJournal.sync(this.rawTarget);
        } catch (e) {
          console.warn("[SyncWorker] deletion-journal sync failed; using the local journal only:", e);
        }
      }
      const now = Date.now();
      const pullMs = now - pullStartedAt;
      const remotePaths = new Set(pullResult.etagMap.keys());
      this.updateRemoteView(pullResult, doFullListing);
      // The first whole listing this worker sees, before anything of this
      // device goes up in the cycle: what a binding decides from the folder it
      // found (third review 2026-10-27, starter content held back).
      if (doFullListing && !this.firstListingTold && alive()) {
        this.firstListingTold = true;
        try {
          await this.onFirstListing?.(remotePaths);
        } catch (e) {
          console.error("[SyncWorker] onFirstListing consumer failed:", e);
        }
      }
      const structuralPending = await this.queue.getPendingStructuralPaths();
      const awaitingStructure = (path: string): boolean =>
        structuralPending.some((p) => path === p || path.startsWith(p + "/"));

      // Empty-folder sync (2026-07-17): full listings report the remote FOLDER
      // paths; create locally missing ones so an empty remote folder appears
      // without waiting for its first file. Purely additive and best-effort —
      // folder deletions are never derived from this list (folders carry no
      // sync_state), and the raw adapter keeps the creation out of the push
      // queue (no echo mkdir). Desktop trees refresh via the OS watcher, the
      // mobile browser lists the live file system on entry.
      // A folder the user just deleted here must not be resurrected by the next
      // full listing. Issue #34 ("folders can't be deleted", no error message,
      // empty or not): the remote copy is still listed while its DELETE waits in
      // the queue — or stays listed because the provider keeps empty folders —
      // and this loop faithfully recreated it minutes later.
      const deletionPending = (pullResult.folders ?? []).length > 0 ? await this.queue.getPendingDeletePaths() : [];
      const awaitingDeletion = (folder: string): boolean =>
        deletionPending.some((p) => folder === p || folder.startsWith(p + "/"));

      // And an empty folder deleted here OUTSIDE the app (Fehlerliste 0.9.0
      // A2) queued nothing — folders have no sync row — so the listing
      // brought it back. The worker remembers the folders it saw both here and
      // on the remote (seenFolders.ts): one of those that is gone here was
      // deleted here, and its deletion goes up instead. Only while the remote
      // copy holds no file: a file in it decides on its own (its deletion is
      // queued by the index, or it comes down), and the folder with it.
      // Only where the remote itself refuses to delete a folder that holds a
      // file (`ISyncTarget.deletesFolderOnlyWhileEmpty`, F44): elsewhere a
      // check before the DELETE leaves a window of one request, in which a
      // note another device puts there goes with the folder — on every
      // device. There the folder comes back here instead, as before A2: an
      // empty folder too many costs nothing, the other way can cost a note.
      const deleteUpstream = this.rawTarget.deletesFolderOnlyWhileEmpty === true;
      const listedFolders = pullResult.folders ?? [];
      // A cursor pull lists only the folders that changed: seen folders are
      // only weighed against a full listing.
      const seenRecord = doFullListing && listedFolders.length > 0 && typeof this.stateRepo.listSeenFolders === "function";
      const seenFolders = seenRecord ? await this.stateRepo.listSeenFolders().catch(() => new Set<string>()) : new Set<string>();
      const seenNow: string[] = [];
      const deletedHere: string[] = [];
      // A remote file whose deletion this device has queued does not count: it
      // is going (a folder moved away here whose queue entry was given up,
      // F44). Its folder's deletion queues behind it and goes once it is empty.
      const deletionQueued = new Set(deletionPending);
      let foldersWithFiles: Set<string> | null = null;
      const holdsRemoteFile = (folder: string): boolean => {
        if (!foldersWithFiles) {
          foldersWithFiles = new Set<string>();
          for (const p of remotePaths) {
            if (deletionQueued.has(p)) continue;
            for (let i = p.indexOf("/"); i > 0; i = p.indexOf("/", i + 1)) foldersWithFiles.add(p.slice(0, i));
          }
        }
        return foldersWithFiles.has(folder);
      };

      // Outer folders first: a folder inside one deleted here goes with it,
      // seen here or not — creating it would bring its parent back, too.
      for (const folder of [...listedFolders].sort((x, y) => x.length - y.length)) {
        if (!folder || isLocalOnlyPath(folder)) continue;
        if (deletedHere.some((d) => folder.startsWith(d + "/"))) continue;
        // A twin spelling on the remote (ADR 0016) is reported below, not
        // copied: on this device it would be the composed folder again, or a
        // second one next to it.
        if (isTwinSpelling(folder)) continue;
        if (awaitingDeletion(folder) || awaitingStructure(folder)) continue;
        try {
          if (await this.vault.exists(folder)) {
            if (!seenFolders.has(folder)) seenNow.push(folder);
          } else if (deleteUpstream && seenFolders.has(folder) && !holdsRemoteFile(folder)) {
            deletedHere.push(folder);
          } else {
            await this.vault.createDir(folder);
            seenNow.push(folder);
            console.log(`[SyncWorker] created remote-only empty folder locally: ${folder}`);
          }
        } catch (e) {
          console.warn(`[SyncWorker] could not create remote folder locally: ${folder}`, e);
        }
      }
      if (seenRecord && alive()) {
        try {
          if (deletedHere.length > 0) {
            // Only the outermost are in the list: a folder's DELETE takes its
            // empty subfolders along, and goes only while it holds no file (F44).
            console.log(`[SyncWorker] ${deletedHere.length} empty folder(s) deleted on this device; deleting them on the remote too`);
            await this.queue.queueDeletePaths(deletedHere);
          }
          const listed = new Set(listedFolders);
          const gone = [...seenFolders].filter((f) => !listed.has(f) || deletedHere.some((d) => f === d || f.startsWith(d + "/")));
          // A folder seen here and on the remote that the remote no longer
          // lists was deleted elsewhere: it goes here too once it holds
          // nothing at all (F44) — the files in it go one by one as the
          // remote's deletions reach them, so it is weighed again until then.
          // One that holds anything stays, and a file in it brings it back to
          // the remote. Deepest first, so that emptied subfolders go before
          // their parent is asked.
          const keptSeen = new Set<string>();
          for (const folder of [...gone].sort((x, y) => y.length - x.length)) {
            if (listed.has(folder) || !alive()) continue;
            if (awaitingDeletion(folder) || awaitingStructure(folder)) continue;
            try {
              if (!(await this.vault.exists(folder))) continue;
              // Only a folder that holds nothing at all on the disk, never
              // recursively: every listing of the app leaves something out
              // (`.git`, a dot file on the phone), and what it leaves out
              // would go with the folder. Without the adapter's own test the
              // folder stays.
              if (!this.vault.removeEmptyDir || !(await this.vault.removeEmptyDir(folder))) {
                keptSeen.add(folder);
                continue;
              }
              console.log(`[SyncWorker] removed an empty folder the remote deleted: ${folder}`);
            } catch (e) {
              keptSeen.add(folder);
              console.warn(`[SyncWorker] could not remove a folder the remote deleted: ${folder}`, e);
            }
          }
          await this.stateRepo.forgetSeenFolders(gone.filter((f) => !keptSeen.has(f)));
          await this.stateRepo.rememberSeenFolders(seenNow);
        } catch (e) {
          console.warn("[SyncWorker] could not record the folders seen here", e);
        }
      }

      // One-query state snapshot for the whole cycle (P2.2): querying per
      // remote file was 10k single SELECT round-trips per no-op tick. Each
      // path is reconciled at most once per cycle, so the snapshot cannot go
      // stale within the loop.
      const stateMap = await this.stateRepo.getAllStates();
      // AppleDouble sidecars (`._Note.md`, E10). The header cannot be read
      // without downloading the file, so the path-only rule decides here: `._x`
      // stays out while `x` is in the listing or known locally.
      // A twin spelling (ADR 0016) — a second name the remote or this device
      // holds next to its composed form — is reported, never reconciled.
      const excludedFromSync = (path: string): boolean =>
        isLocalOnlyPath(path) || isTwinSpelling(path) || isAppleDoubleCompanion(path, (p) => remotePaths.has(p) || stateMap.has(p));

      // 2. Reconcile each remote file against local state. Device-local paths
      // (.plainva/*, .CONFLICT copies — e.g. an index DB a desktop client independently
      // mirrored onto the same remote) are never reconciled and must not inflate the
      // progress count either: "Sync x/y" should reflect real vault files, not thousands
      // of mirrored backup snapshots. Count only the reconcilable entries.
      const pullTotal = [...pullResult.etagMap.keys()].filter((p) => !excludedFromSync(p)).length;
      // Overlap the network downloads for the files this cycle will actually
      // reconcile (P3.3): everything AFTER the download — merge, writes,
      // sync_state, the failure counters — stays strictly sequential below.
      // Files whose upload the remote refused in the last push (Sammelplan
      // § 3.103) are reconciled whatever the listing says: the upload waits
      // for this reconcile, and a listing that shows the marker the row
      // already has — a service whose answers disagree, a listing that lags —
      // would otherwise never bring it.
      const refused = this.engine.takeRefusedPaths?.() ?? new Set<string>();
      // Those this pull does not reach (not listed — an incremental listing, a
      // deletion — or the cycle ends early) are asked for again next time.
      const unreached = new Set(refused);
      const unchanged = (s: SyncState | null, remoteEtag: string, path: string) =>
        !!s && s.remote_etag === remoteEtag && !s.recheck && !refused.has(path);
      const reconcileOrder: string[] = [];
      for (const [path, remoteEtag] of pullResult.etagMap.entries()) {
        if (excludedFromSync(path)) continue;
        // No speculative download for a file with a queued delete/rename —
        // reconcile skips those (live-checked below), so downloading would be
        // wasted bandwidth at best and a resurrection vector at worst.
        if (awaitingStructure(path)) continue;
        if (unchanged(stateMap.get(path) ?? null, remoteEtag, path)) continue;
        reconcileOrder.push(path);
      }
      // Prefer the most-recently-modified remote files first (every target
      // reports mtimes) so recent edits reconcile — and appear — first.
      if (pullResult.mtimeMap) {
        const m = pullResult.mtimeMap;
        reconcileOrder.sort((a, b) => (m.get(b) ?? 0) - (m.get(a) ?? 0));
      }
      const prefetcher = new DownloadPrefetcher(
        (p) => this.target.download(p),
        reconcileOrder,
        Math.max(1, this.options.downloadConcurrency ?? DEFAULT_DOWNLOAD_CONCURRENCY),
        Math.max(1024 * 1024, this.options.downloadBufferBytes ?? DEFAULT_DOWNLOAD_BUFFER_BYTES),
        alive
      );
      // Reconcile in the same newest-first order as the prefetch above.
      const pullMtime = pullResult.mtimeMap;
      const pullPaths = pullMtime
        ? [...pullResult.etagMap.keys()].sort((a, b) => (pullMtime.get(b) ?? 0) - (pullMtime.get(a) ?? 0))
        : [...pullResult.etagMap.keys()];
      let pullIdx = 0;
      for (const path of pullPaths) {
        if (!alive()) break;
        const remoteEtag = pullResult.etagMap.get(path)!;

        // Never pull device-local state (.plainva/*, .CONFLICT copies): downloading a
        // remote index DB over the live local one corrupts it. See isLocalOnlyPath.
        // Nor operating-system bookkeeping (E10).
        unreached.delete(path);
        if (excludedFromSync(path)) continue;
        this.emitProgress("pull", ++pullIdx, pullTotal);

        const state = stateMap.get(path) ?? null;

        // Remote unchanged since our last recorded sync -> nothing to do. Unless
        // the row is marked to be looked at again (`SyncState.recheck`): an
        // older version left it for a file it had synced as decoded text, and
        // what lies here may be that text, written back. Such a file is
        // compared with the server's copy once, whatever its ETag says.
        if (unchanged(state, remoteEtag, path)) continue;

        await guardPullStep(path, () =>
          this.reconcilePulledFile(path, remoteEtag, state, now, changedPaths, () => prefetcher.get(path), pullMtime?.get(path))
        , remoteEtag);
      }
      // A full listing that ran to its end carried every file the remote
      // has: a path it did not carry is not there, and nothing is left to
      // reconcile. One a listing of changes did not carry may lie there
      // unchanged — another device's file this device skipped while its own
      // move waited (nachzug F3): only a full listing brings it.
      if (unreached.size > 0 && !(doFullListing && alive())) {
        this.engine.keepRefusedPaths?.(unreached);
        if (!doFullListing) this.engine.keepFullListingWish?.();
      }

      // 2'. Files refused for good in an earlier cycle and not listed in this
      // one (a cursor pull lists only what changed): each is asked for again on
      // its own, spaced out - no full listing for them (review 2026-10-27). A
      // download that works clears the mark; one that fails otherwise waits for
      // its next turn without counting as a pull failure.
      // A download that finds nothing - the file is gone remotely - clears the
      // mark and leaves this device's file alone: a remote deletion reaches it
      // only on the deletion path below, with its guards (second review).
      for (const entry of [...known.values()]) {
        if (!alive()) break;
        if (pullResult.etagMap.has(entry.path) || entry.retryAt > Date.now()) continue;
        // Deleted remotely: the deletion path below takes it, with all its guards.
        if (pullResult.deleted?.includes(entry.path)) continue;
        if (excludedFromSync(entry.path) || awaitingStructure(entry.path)) continue;
        this.noteCycleActivity();
        try {
          await this.reconcilePulledFile(entry.path, entry.etag, stateMap.get(entry.path) ?? null, now, changedPaths, () => this.target.download(entry.path));
          await clearRefused(entry.path);
        } catch (e) {
          if (e instanceof FatalSyncProtocolError) throw e;
          const never = refusedForGood(e);
          if (never) await markRefused(entry.path, never.reason, entry.etag);
          else console.warn(`[SyncWorker] retry of ${entry.path} failed; asked again later`, e);
        }
        flushChangedPaths();
      }

      // 2a. Provider ids (finding 2026-09-20). Only pushes used to record one, so
      // a vault this device mostly PULLED had none — and without an id an
      // id-based provider cannot be asked about one particular file. The
      // snapshot keeps this to the rows that actually differ: after the first
      // listing a no-op cycle issues no statement at all.
      if (pullResult.idMap && alive()) {
        for (const [path, id] of pullResult.idMap) {
          if (isLocalOnlyPath(path)) continue;
          const known = stateMap.get(path);
          if (known && known.remote_id === id) continue;
          try {
            await this.stateRepo.updateRemoteId(path, id);
            if (known) known.remote_id = id;
          } catch (e) {
            console.warn(`[SyncWorker] could not record the remote id of ${path}`, e);
          }
        }
      }

      // 2a'. A path the remote LISTS is alive, whatever the journal says about it
      // (finding 2026-09-20: some 900 living files were journaled as deleted).
      // Entries younger than the grace period are left alone — the deleting
      // device journals before its remote DELETE runs — and so is a path whose
      // DELETE still waits in this device's own queue.
      if (this.deletionJournal && alive()) {
        try {
          const cutoff = now - JOURNAL_RETRACT_GRACE_MS;
          const stale = this.deletionJournal.activePathEntries().filter((e) => e.deletedAt <= cutoff);
          if (stale.length > 0) {
            const queuedDeletes = await this.queue.getPendingDeletePaths();
            const awaitsOwnDelete = (path: string) => queuedDeletes.some((p) => path === p || path.startsWith(p + "/"));
            const alivePaths: string[] = [];
            for (const path of remotePaths) {
              if (isLocalOnlyPath(path) || awaitsOwnDelete(path)) continue;
              const entry = this.deletionJournal.explainsPath(path);
              if (entry && entry.deletedAt <= cutoff) alivePaths.push(path);
            }
            const retracted = await this.deletionJournal.retractPaths(alivePaths);
            if (retracted.length > 0) {
              console.warn(`[SyncWorker] took back ${retracted.length} journal entr${retracted.length === 1 ? "y" : "ies"}: the remote lists the file(s)`);
            }
          }
        } catch (e) {
          console.warn("[SyncWorker] journal self-check failed; the journal stays as it is", e);
        }
      }

      // 2b. Mirror remote deletions.
      let deletionMirroringSuspended: string | null = null;
      let listingIncomplete: ListingIncompleteInfo | null = null;
      // Assigned from inside closures below; read through this accessor wherever
      // the VALUE is needed, because control-flow analysis cannot see those
      // assignments and would type the variable as `null` for good.
      const incompleteListing = (): ListingIncompleteInfo | null => listingIncomplete;
      const deletionReport: DeletionReport = { mirrored: 0, explained: 0, keptLocalEdits: [] };
      // Files of this full listing the remote could not be asked about (D7).
      const unverifiedNow = new Set<string>();
      const noteMirror = (path: string, outcome: MirrorDeletionOutcome, explained: boolean) => {
        if (outcome === "unverified") unverifiedNow.add(path);
        if (outcome === "deleted") {
          deletionReport.mirrored++;
          if (explained) deletionReport.explained++;
        } else if (outcome === "keptLocalEdits") {
          deletionReport.keptLocalEdits.push(path);
        }
      };
      // Paths the remote knows under a spelling that only differs in case/accents.
      // Deleting on that evidence destroyed user notes, so they are reported instead.
      const nameCollisions: NameCollision[] = [];
      await this.reportTwinSpellings(remotePaths, stateMap, doFullListing, nameCollisions);
      if (alive() && !doFullListing) {
        // INCREMENTAL pull: the provider tells us EXACTLY which files were deleted/trashed
        // (pullResult.deleted). We must NOT infer deletions from "missing from etagMap"
        // here — a cursor pull lists only CHANGED files, so every unchanged file would look
        // "missing" and get destroyed. Act only on the explicit list, with the same
        // per-file safety (never delete a locally-modified file).
        for (const path of pullResult.deleted ?? []) {
          if (!alive()) break;
          if (excludedFromSync(path)) continue;
          // Our own queued rename/delete explains the absence (issue 113).
          if (awaitingStructure(path)) continue;
          // The same pull also lists the path: a file deleted under one id and
          // put back under another (a device that kept its edits carries it up
          // as new) is alive, and the reconcile above already has it. Acting on
          // the stale deletion removed the fresh copy here.
          if (remotePaths.has(path)) continue;
          // Guarded like reconcile: an explicit deleted[] entry is delivered exactly
          // once per cursor position, so a failed mirror must block cursor adoption
          // below (otherwise the deletion stays unmirrored until the next full listing).
          await guardPullStep(path, async () => {
            const outcome = await this.mirrorRemoteDeletion(path, stateMap, changedPaths, nameCollisions);
            noteMirror(path, outcome, this.deletionJournal?.explainsPath(path) != null);
          });
        }
      } else if (alive() && (remotePaths.size > 0 || Boolean(this.target.probeExists))) {
        // FULL listing: derive deletions from files we confirmed before that are now
        // missing.
        //
        // An EMPTY listing only takes part when the target can be asked about single
        // files (finding 2026-09-20): then it is a listing like any other — probed,
        // and at most a QUESTION, never a silent mass delete (see `emptyListing`
        // below). A target that cannot be asked keeps the old rule: an empty listing
        // derives nothing, because it cannot be told from a failed one.
        const emptyListing = remotePaths.size === 0;
        const confirmed: Array<{ path: string; state: SyncState }> = [];
        for (const [path, state] of stateMap) {
          if (excludedFromSync(path)) continue;
          // A path whose rename or delete still waits in this device's queue is
          // not "confirmed" by the listing either way (issue 113): after an
          // in-app move its sync row already sits at the destination, which the
          // remote cannot list before the MOVE is pushed. It takes part again
          // once the queue has carried the operation up.
          if (awaitingStructure(path)) continue;
          if (state.remote_etag) confirmed.push({ path, state });
        }
        // A path the listing does not carry while the remote DOES hold a twin that
        // differs only in capitalization or accent spelling is a name collision, not a
        // deletion: Drive's search cannot tell the two apart, so our own push may have
        // landed on the twin. Keep the file and report it instead of deleting it.
        const missing: Array<{ path: string; state: SyncState }> = [];
        for (const candidate of confirmed) {
          if (remotePaths.has(candidate.path)) continue;
          // A row for a FOLDER — the move of a folder recorded one before
          // (F60) — is no missing file: the listing never carries folders
          // there. It goes, and does not count.
          if (await this.isLocalFolder(candidate.path)) {
            await this.stateRepo.deleteSyncState(candidate.path).catch((e) => {
              // silent: the row is skipped this cycle all the same and dropped again next cycle; nothing of the user's is touched.
              console.warn(`[SyncWorker] could not drop the folder row ${candidate.path}`, e);
            });
            continue;
          }
          const twin = findCollidingPath(candidate.path, remotePaths);
          if (twin) {
            nameCollisions.push({ path: candidate.path, twin });
            console.warn(
              `[SyncWorker] not mirroring deletion of ${candidate.path}: the remote lists ${twin} (capitalization/accents)`
            );
            continue;
          }
          missing.push(candidate);
        }

        // A rename made on another device (plan Befunde 2026-09-24, E12): the
        // listing no longer carries the old name, but it carries the file under
        // a new one. That is a MOVE, not a deletion — not counted by the guard
        // below, which exists for listings that LOSE files. The old copy goes
        // only once the new one is here, and only without unsynced edits (the
        // same rule as a mirrored deletion).
        //
        // A move by id is not probed: the listing itself names the file's new
        // place (and Drive would answer "present" — the id is alive). A move by
        // content is an inference, so the invariant of plan A1 holds for it:
        // the provider is asked about the old name first. Still there means a
        // copy was made elsewhere and the listing lost the original — it goes
        // back among the missing files and meets the probes like any other.
        const moves = await this.recognizeRemoteMoves(missing, remotePaths, pullResult.idMap, stateMap);
        const movedButPresent: string[] = [];
        if (moves.size > 0) {
          const moved = missing.filter((m) => moves.has(m.path));
          for (let i = missing.length - 1; i >= 0; i--) if (moves.has(missing[i]!.path)) missing.splice(i, 1);
          const canVerify = Boolean(this.target.probeExists);
          for (const candidate of moved) {
            if (!alive()) break;
            const { to, byId } = moves.get(candidate.path)!;
            await guardPullStep(candidate.path, async () => {
              if (!(await this.vault.exists(to))) return;
              const outcome = await this.mirrorRemoteDeletion(
                candidate.path, stateMap, changedPaths, nameCollisions, !byId && canVerify
              );
              if (outcome === "stillRemote") {
                missing.push(candidate);
                movedButPresent.push(candidate.path);
              }
              else if (outcome === "keptLocalEdits") deletionReport.keptLocalEdits.push(candidate.path);
              else if (outcome === "unverified") unverifiedNow.add(candidate.path);
            });
          }
        }

        // Numbers first (plan A0): whatever happens below, this listing leaves its
        // counters behind — never a name.
        this.reportListing(pullResult.listing, pullMs, remotePaths.size, confirmed.length, missing.map((m) => m.path));

        // Plan A1 — ask before believing (finding 2026-09-20). A listing that does
        // not carry a file is a CLAIM about it. Up to PROBE_SAMPLE of the missing
        // files are asked for directly, preferring those with a recorded id (the
        // only definitive answer an id-based provider can give). One that is
        // alive settles it: the listing is wrong, nothing is deleted, nobody asked.
        const canProbe = Boolean(this.target.probeExists);
        const verdicts = new Map<string, RemotePresence>(movedButPresent.map((p) => [p, "present"]));
        if (canProbe) {
          for (const candidate of pickProbeSample(missing.filter((m) => !verdicts.has(m.path)), PROBE_SAMPLE)) {
            if (!alive()) break;
            verdicts.set(candidate.path, await this.probePresence(candidate.path, candidate.state));
          }
        }
        const alivePaths = [...verdicts].filter(([, v]) => v === "present").map(([p]) => p);
        const absentCount = [...verdicts.values()].filter((v) => v === "absent").length;
        const contradict = (path: string) => {
          if (!alivePaths.includes(path)) alivePaths.push(path);
          listingIncomplete = {
            missing: missing.length,
            confirmed: confirmed.length,
            probed: Math.max(verdicts.size, alivePaths.length),
            present: alivePaths.length,
            empty: emptyListing,
          };
        };
        for (const path of [...alivePaths]) contradict(path);

        if (!listingIncomplete) {
          // An absence the journal explains — a human confirmed the deletion on
          // another device (or here, before a restart) — is mirrored regardless of
          // how many there are: the guard below exists for listings that LOOK
          // broken, and a confirmed deletion is not one. An entry older than our
          // last sync of the file does not count: the file was recreated since.
          //
          // Since 2026-09-20 that privilege needs corroboration: at least one probe
          // that found a file definitely GONE (or a target that cannot be asked at
          // all — then the journal is all there is, as before). A journal can be
          // wrong; with nothing to back it, its absences are asked about like any
          // other. An empty listing never gets the privilege.
          const corroborated = !emptyListing && (!canProbe || absentCount > 0);
          const explained: Array<{ path: string; state: SyncState }> = [];
          const unexplained: Array<{ path: string; state: SyncState }> = [];
          for (const candidate of missing) {
            const entry = this.deletionJournal?.explainsPath(candidate.path, candidate.state.last_sync_ts ?? null) ?? null;
            (entry && corroborated ? explained : unexplained).push(candidate);
          }

          // Every listing-derived deletion is verified per file right before the
          // local copy goes (`verify`) — a sampled file that already answered
          // "absent" is not asked twice. A file found alive ends the mirroring
          // for this cycle on the spot.
          const mirrorVerified = async (
            candidates: Array<{ path: string; state: SyncState }>,
            explainedByJournal: boolean
          ): Promise<string[]> => {
            const removed: string[] = [];
            for (const { path } of candidates) {
              if (!alive() || listingIncomplete) break;
              await guardPullStep(path, async () => {
                const outcome = await this.mirrorRemoteDeletion(
                  path, stateMap, changedPaths, nameCollisions, canProbe && verdicts.get(path) !== "absent"
                );
                if (outcome === "stillRemote") {
                  contradict(path);
                  return;
                }
                noteMirror(path, outcome, explainedByJournal);
                if (outcome === "deleted") removed.push(path);
              });
            }
            return removed;
          };

          await mirrorVerified(explained, true);

          // What the person already said yes to — exactly those files, nothing the
          // question did not show. The journal entry follows the ACT (plan A3).
          const approved = unexplained.filter((c) => this.approvedMissingPaths.has(c.path));
          // And what the person said to keep: those files were answered too.
          // Each is asked for on its own before it goes up (see `keptMissingPaths`).
          const kept = unexplained.filter((c) => !this.approvedMissingPaths.has(c.path) && this.keptMissingPaths.has(c.path));
          const open = unexplained.filter((c) => !this.approvedMissingPaths.has(c.path) && !this.keptMissingPaths.has(c.path));
          if (kept.length > 0 && !listingIncomplete) await mirrorVerified(kept, false);
          if (approved.length > 0 && !listingIncomplete) {
            const removed = await mirrorVerified(approved, false);
            for (const c of approved) this.approvedMissingPaths.delete(c.path);
            if (removed.length > 0 && this.deletionJournal) {
              try {
                await this.deletionJournal.recordPaths(removed);
              } catch (e) {
                console.error("[SyncWorker] recording carried-out deletions in the journal failed:", e);
              }
            }
          }
          // An approval for a path that is no longer missing has nothing left to do.
          const stillMissing = new Set(missing.map((m) => m.path));
          for (const p of [...this.approvedMissingPaths]) if (!stillMissing.has(p)) this.approvedMissingPaths.delete(p);
          // Nor the answer "keep it" for a file the listing carries again — it
          // was compared with the server's copy on the way.
          for (const p of [...this.keptMissingPaths]) if (!stillMissing.has(p)) this.keptMissingPaths.delete(p);

          // Sanity guard: when an implausibly large share of previously confirmed files
          // vanishes at once WITHOUT the journal explaining it, this needs a human —
          // suspend mirroring, surface a sync error and ask the host ONCE (P1: a dead
          // end with no exit was how a wanted deletion kept coming back). By now the
          // probes have found none of them alive; the question carries that result.
          // The answer arrives as approveSuspendedDeletions() or
          // keepSuspendedDeletionsLocal(). An empty listing always asks.
          const looksBroken = open.length > 0 && (emptyListing ||
            (open.length > MASS_DELETE_MIN && open.length > confirmed.length * MASS_DELETE_SHARE));
          if (listingIncomplete) {
            // handled below
          } else if (looksBroken) {
            deletionMirroringSuspended = `${open.length} of ${confirmed.length} previously synced files are missing from the remote listing; deletion mirroring suspended for safety`;
            console.warn(`[SyncWorker] ${deletionMirroringSuspended}`);
            this.suspendedMissingPaths = open.map((m) => m.path);
            if (!this.suspendedMirroringSignaled) {
              this.suspendedMirroringSignaled = true;
              try {
                this.onDeletionMirroringSuspended?.({
                  missing: open.length,
                  confirmed: confirmed.length,
                  probed: verdicts.size,
                  absent: absentCount,
                });
              } catch (e) {
                console.error("[SyncWorker] onDeletionMirroringSuspended consumer failed:", e);
              }
            }
          } else {
            await mirrorVerified(open, false);
            // Replaced only by a pass that went through every file: a pass cut
            // short by a contradicting listing says nothing about the rest.
            if (!listingIncomplete && alive()) {
              for (const p of unverifiedNow) if (excludedFromSync(p)) unverifiedNow.delete(p);
              this.publishUnverified(unverifiedNow);
            }
            if (!listingIncomplete) {
              // Condition cleared (listing complete again, or the answer was carried
              // out): re-arm the guard for a NEW incident.
              this.suspendedMirroringSignaled = false;
              this.suspendedMissingPaths = [];
            }
          }
        }

        const info = incompleteListing();
        if (info) {
          console.warn(
            `[SyncWorker] the remote listing is incomplete: ${info.missing} of ${info.confirmed} synced files are missing from it, ` +
              `but ${info.present} of ${info.probed} asked for directly exist; nothing is deleted`
          );
          // A file that is alive is not deleted, whatever the journal says about it.
          if (this.deletionJournal) {
            try {
              await this.deletionJournal.retractPaths(alivePaths);
            } catch (e) {
              console.warn("[SyncWorker] could not take back journal entries for living files", e);
            }
          }
        }
      }
      // Raised with the facts, lowered once a full listing holds again.
      if (doFullListing && alive()) {
        const incomplete = incompleteListing();
        if (incomplete) {
          this.listingIncompleteSignaled = true;
          try {
            this.onListingIncomplete?.(incomplete);
          } catch (e) {
            console.error("[SyncWorker] onListingIncomplete consumer failed:", e);
          }
        } else if (this.listingIncompleteSignaled) {
          this.listingIncompleteSignaled = false;
          try {
            this.onListingIncomplete?.(null);
          } catch (e) {
            console.error("[SyncWorker] onListingIncomplete consumer failed:", e);
          }
        }
      }
      if (deletionReport.keptLocalEdits.length > 0) {
        console.warn(
          `[SyncWorker] ${deletionReport.keptLocalEdits.length} file(s) deleted on the remote were kept locally (unsynced edits): ${deletionReport.keptLocalEdits.join(", ")}`
        );
      }
      if (deletionReport.mirrored > 0 || deletionReport.keptLocalEdits.length > 0) {
        try {
          this.onDeletionReport?.(deletionReport);
        } catch (e) {
          console.error("[SyncWorker] onDeletionReport consumer failed:", e);
        }
      }

      if (!alive()) return;

      // Everything pulled so far must be visible before the (potentially long) push
      // phase starts; the finally below only backstops aborts.
      flushChangedPaths(true);

      // Push-side mass-deletion guard (mirror of the pull side's sanity guard): a
      // local mass deletion — the vault folder emptied, moved or unmounted while the
      // app knows the vault — floods the queue with remote DELETEs, and executing
      // them would wipe the remote copy. Hold ALL deletes (writes/renames proceed)
      // until the user explicitly approves or discards them; signal the host once.
      let deletionsHeld: string | null = null;
      const pendingDeletes = await this.queue.getPendingDeleteOperations();
      const pendingIds = new Set(pendingDeletes.map((op) => op.id));
      for (const id of this.massDeletionApprovedIds.keys()) {
        if (!pendingIds.has(id)) this.massDeletionApprovedIds.delete(id);
      }
      const syncedTotal = [...stateMap.keys()].filter((p) => !isLocalOnlyPath(p)).length;
      const unconfirmed = pendingDeletes.filter((op) =>
        op.delete_confirmed_at == null && !this.massDeletionApprovedIds.has(op.id));
      const isMassDeletion = isMassDeletionOf(unconfirmed.map((op) => op.file_path), syncedTotal);
      if (isMassDeletion) {
        deletionsHeld = `${unconfirmed.length} of ${syncedTotal} synced files are queued for remote deletion; deletions are paused until confirmed`;
        console.warn(`[SyncWorker] ${deletionsHeld}`);
        if (!this.massDeletionSignaled) {
          this.massDeletionSignaled = true;
          this.massDeletionPromptIds = unconfirmed.map((op) => op.id);
          try {
            this.onMassDeletionPending?.({ pendingDeletes: unconfirmed.length, syncedTotal });
          } catch (e) {
            console.error("[SyncWorker] onMassDeletionPending consumer failed:", e);
          }
        }
      } else {
        this.massDeletionSignaled = false;
        this.massDeletionPromptIds = [];
      }
      const allowedDeleteIds = new Set(pendingDeletes.filter((op) => {
        const confirmed = op.delete_confirmed_at != null || this.massDeletionApprovedIds.has(op.id);
        // A confirmation arriving during the pull will first be journaled in
        // the next cycle. It must not disappear from the queue before that.
        if (confirmed && this.deletionJournal && !op.delete_journaled) return false;
        return confirmed || !isMassDeletion;
      }).map((op) => op.id));

      // 3. Push the local queue (offline writes, renames, deletes, merge results).
      // Not in a cycle whose listing may have missed a new folder (R8).
      if (!writesDeferred) await this.engine.processQueue(
        () => !alive(),
        (current, total) => this.emitProgress("push", current, total),
        // Held-back twin DELETEs join the pull side's collisions (issue #112).
        { skipDeletes: deletionsHeld !== null && allowedDeleteIds.size === 0, allowedDeleteIds, collisions: nameCollisions }
      );

      // 4. Profile-sync sideband (opt-in): transport `.plainva/sync/settings.json`
      // directly, outside the queue/reconcile path. Its own try/catch so a
      // settings hiccup never fails or slows the file sync.
      if (this.settingsSyncRunner && alive() && !writesDeferred) {
        try {
          await this.runSettingsSerially(sidebandSeen);
          this.settingsPushPending = false;
        } catch (e) {
          console.error("[SyncWorker] settings-sync sideband failed:", e);
        }
      }

      console.log(`[SyncWorker] cycle done (${changedPaths.length} local change(s) from remote, ${pullFailureCount} pull failure(s))`);
      this.onProgress?.(null); // clear progress; the cycle's work is done
      // An incomplete listing keeps counting (see the status block below): every
      // re-check is a full tree walk, so they are spaced out like failures.
      if (!listingIncomplete) this.consecutiveFailures = 0;

      // Advance the incremental-pull state for the NEXT cycle — but ONLY when every
      // pull step succeeded. A skipped file's sync_state did not advance, so replaying
      // the SAME cursor (or, after a full listing, running another full listing because
      // the seeded token was not adopted) re-lists exactly the failed files next cycle;
      // adopting the next token would hide them for up to FULL_LISTING_EVERY_N_CYCLES
      // cycles. (A failure that ABORTS the cycle instead resets the cursor in the catch
      // below.) After a clean full listing, adopt the token we seeded before it
      // (undefined for non-token providers -> stays on full listings); after a clean
      // cursor pull, adopt the follow-up token and count toward the next full pass.
      if (pullFailureCount === 0) {
        if (doFullListing && listingIncomplete) {
          // A listing its own files contradict establishes nothing: no cursor is
          // adopted, so the next cycle lists in full again (finding 2026-09-20).
          this.cursor = undefined;
        } else if (doFullListing) {
          this.cursor = seededCursor;
          this.cyclesSinceFull = 0;
          this.lastFullListingAt = Date.now();
          this.lastFullListingMono = monotonicNow();
          // A refused file a whole listing no longer holds is gone remotely.
          for (const path of [...known.keys()]) if (!remotePaths.has(path)) await clearRefused(path);
          if (!deletionMirroringSuspended) {
            try {
              this.onFullListingTrusted?.();
            } catch (e) {
              console.error("[SyncWorker] onFullListingTrusted consumer failed:", e);
            }
          }
        } else {
          if (pullResult.nextCursor) this.cursor = pullResult.nextCursor;
          this.cyclesSinceFull++;
        }
      } else if (pushWantsFull) {
        // The cursor stays where it was, and may lie after the file the wish
        // is for: the next pull lists in full again (review F3).
        this.engine.keepFullListingWish?.();
      }

      // The cursor pull saw changes it could not resolve on its own (a brand-new
      // file in an unknown folder, a remote folder rename/move/trash): drop the
      // cursor and follow up with a full listing right away instead of leaving
      // the change invisible until the periodic safety net.
      if (!doFullListing && pullResult.needsFullListing) {
        console.log("[SyncWorker] cursor pull could not resolve every change; scheduling a full listing");
        this.cursor = undefined;
        this.pendingSyncRequest = true;
      } else if (!doFullListing && pullResult.listedNothing && (await this.writesWaiting(false))) {
        // Something to write came in while this cycle asked the tag alone:
        // it goes out after a full listing, at once. The settings sideband's
        // fingerprint is not read again here (L7b review, rule 1): a setting
        // changed during the question waits for the next cycle's start, one
        // interval, where it is read.
        this.cursor = undefined;
        this.pendingSyncRequest = true;
      }

      // First fully-clean pull: the remote base is now established for files that exist
      // remotely. Let the host enqueue any genuinely local-only files (deferred after a
      // fresh index so a rebuilt DB never blindly overwrites a newer remote — 3c). Gated
      // on zero pull failures: a file whose reconcile failed has no remote base yet and
      // would be misclassified as local-only, i.e. pushed over a possibly newer remote.
      if (!this.firstCycleComplete && pullFailureCount === 0) {
        this.firstCycleComplete = true;
        const conflictCopies = this.firstCycleCopies;
        this.firstCycleCopies = [];
        try {
          this.onFirstCycleComplete?.({ skipped: [...known.keys()], conflictCopies });
        } catch (e) {
          console.error("[SyncWorker] onFirstCycleComplete failed:", e);
        }
      }

      // Reported every cycle, empty included: a collision is not a sync failure
      // — nothing is lost, and every other file keeps syncing — so it no longer
      // paints the status red. It is a state that needs a DECISION, and the
      // shell is the only side that can ask for one in the user's language
      // (finding 2026-08-21). An empty list is what takes the notice down again
      // once the pair has been renamed.
      this.lastNameCollisions = [...nameCollisions];
      try {
        this.onNameCollisions?.(nameCollisions);
      } catch (e) {
        console.error("[SyncWorker] onNameCollisions failed:", e);
      }
      if (this.onNameCollisionCases && alive()) {
        let cases: NameCollisionCase[];
        try {
          cases = await describeNameCollisions(this.nameTwinContext(), nameCollisions, this.twinDownloads);
        } catch (e) {
          console.warn("[SyncWorker] could not describe the name collisions", e);
          cases = groupNameCollisions(nameCollisions);
        }
        const reported = new Set(nameCollisions.flatMap((c) => [c.path, c.twin]));
        for (const path of [...this.twinDownloads.keys()]) if (!reported.has(path)) this.twinDownloads.delete(path);
        try {
          this.onNameCollisionCases(cases);
        } catch (e) {
          console.error("[SyncWorker] onNameCollisionCases failed:", e);
        }
      }

      const incompleteNow = incompleteListing();
      if (deletionsHeld) {
        // The user has a pending decision (execute or discard the held remote
        // deletions); keep the error status visible until it is made.
        this.setCycleStatus(gen, "error", deletionsHeld);
      } else if (incompleteNow) {
        // Not a question and not a failure of ours: the remote answered with a
        // listing that its own files contradict. Say so with the numbers; the
        // next cycle lists in full again, a little later each time.
        this.consecutiveFailures++;
        this.setCycleStatus(gen, 
          "error",
          `The remote listing is incomplete: ${incompleteNow.missing} of ${incompleteNow.confirmed} synced files are missing from it, but ${incompleteNow.present} of ${incompleteNow.probed} checked directly exist. Nothing was deleted; Plainva will list again.`
        );
      } else if (deletionMirroringSuspended) {
        // Pull/push worked, but the listing looked broken — the user must learn
        // why deletions are not being mirrored (clicking the status opens the
        // sync error dialog). A healthy next cycle clears this automatically.
        this.setCycleStatus(gen, "error", deletionMirroringSuspended);
      } else if (pullFailureCount === 0 && known.size > 0) {
        // Only files that can never be synced here: the rest is in, those are
        // named - first three, then the count - until a download works.
        const skipped = [...known.values()];
        const names = skipped.slice(0, 3).map((entry) => entry.path).join(", ");
        const more = skipped.length > 3 ? ` and ${skipped.length - 3} more` : "";
        this.setCycleStatus(gen, "error", `${skipped.length} file(s) cannot be synced here and are skipped: ${names}${more} (${skipped[0].reason})`);
      } else if (pullFailureCount > 0) {
        // The cycle completed, but some files could not be pulled. Surface it (the
        // frozen cursor retries them next cycle) WITHOUT counting toward the
        // consecutive-failure backoff: one permanently poisoned file must not slow
        // down all syncing. A fully clean next cycle clears this automatically.
        // Keep the concrete cause visible. Refused access needs attention even
        // though the cursor still allows the next cycle to try the file again.
        const transient = pullFailure && classifySyncError(pullFailure.error) === "transient";
        const detail = pullFailure ? ` (${pullFailure.path}: ${syncErrorMessage(pullFailure.error)})` : "";
        this.setCycleStatus(gen, 
          transient ? "retrying" : "error",
          `${pullFailureCount} file(s) could not be pulled; they will be retried next cycle${detail}`,
          undefined,
          transient ? Date.now() + this.intervalMs : undefined,
        );
      } else {
        this.setCycleStatus(gen, "idle");
      }
    } catch (error) {
      // The folder holds an encrypted workspace this device may not sync next
      // to (R8): nothing more is written, and the worker stops - the shell's
      // gate says what to do. Not counted as a failure: no retry helps.
      if (syncErrorReason(error) === "encrypted-workspace") {
        this.workspaceHalt = true;
        // Should this worker ever list again, it lists in full: a cursor would
        // not show a genesis it already passed, and the full listing is what
        // shows the folder as it is.
        this.cursor = undefined;
        this.onProgress?.(null);
        this.stop();
        this.setCycleStatus(gen, "error", syncErrorMessage(error), "encrypted-workspace");
        return;
      }
      this.consecutiveFailures++;
      // Drop the incremental cursor so the NEXT cycle does a full listing. This self-heals
      // an invalidated/expired change token (Drive answers 410 for a stale startPageToken)
      // and re-establishes ground truth after any failure — a full listing always works and
      // re-seeds a fresh cursor. Without this, a bad cursor would fail every cycle forever
      // (the periodic full-listing counter only advances on success). Cost: at most one
      // extra full listing per error recovery.
      this.cursor = undefined;
      console.error("[SyncWorker] cycle error:", error);
      this.onProgress?.(null);
      // A temporary failure is not a result yet. It becomes one after
      // TRANSIENT_FAILURES_BEFORE_ERROR attempts in a row — until then the
      // surfaces say "trying again", with the time the scheduler will use.
      const kind = classifySyncError(error);
      if (kind === "transient" && this.consecutiveFailures < TRANSIENT_FAILURES_BEFORE_ERROR) {
        this.setCycleStatus(gen, 
          "retrying",
          syncErrorMessage(error),
          syncErrorReason(error),
          Date.now() + this.nextDelayMs(),
        );
      } else {
        this.setCycleStatus(gen, "error", syncErrorMessage(error), syncErrorReason(error));
      }
    } finally {
      // Loss-proofing: report files already written this cycle even when the cycle
      // aborted (error, breaker or stop()) — their sync_state has already advanced,
      // so an unreported write would stay invisible in the app until a restart.
      flushChangedPaths(true);
    }
  }
}
