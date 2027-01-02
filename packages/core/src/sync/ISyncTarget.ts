/**
 * A file the shell can stream from disk without the bytes crossing into the
 * renderer (issue #48 — a 90 MB attachment froze the app on its way through the
 * IPC boundary). The provider gets a handle instead of a buffer and decides how
 * to send it; `size` and `sha256` come from the same native pass, so nothing has
 * to read the file a second time just to hash it.
 */
export interface SyncContentRef {
  /** Opaque handle of the registered vault root (never an absolute path). */
  rootId: string;
  /** Vault-relative path inside that root. */
  relPath: string;
  size: number;
  sha256: string;
}

/**
 * Streams a byte range of a vault file to a URL. Injected like `fetch`, so the
 * core stays free of shell APIs and the existing fake-fetch tests keep their
 * shape. Providers reach for it only when an operation carries a `contentRef`.
 */
export type SyncUploader = (req: {
  ref: SyncContentRef;
  url: string;
  method: string;
  headers?: Record<string, string>;
  /** Byte range of the file; defaults to the whole file. */
  offset?: number;
  length?: number;
}) => Promise<{ status: number; headers: Record<string, string>; body: string }>;

/**
 * `SyncOperation.remote_known` of a move queued where this device's only claim
 * to the path at the remote was an upload whose answer never came
 * (`pending_push_sha`): known only once the remote's bytes prove it
 * (umbenennen-nach-gescheitertem-hochladen, 2026-12-25).
 */
export const REMOTE_KNOWN_IF_OWN_UPLOAD = 2;

export interface SyncOperation {
  id: number;
  file_path: string;
  operation: "write" | "delete" | "rename" | "mkdir";
  content?: Uint8Array;
  /**
   * Set INSTEAD of `content` for large writes: the bytes stay on disk and the
   * target streams them. A target without a `SyncUploader` still finds `content`
   * — the engine only omits it when the shell can stream.
   */
  contentRef?: SyncContentRef;
  new_path?: string;
  retry_count: number;
  next_retry_at: number;
  queued_at: number;
  /**
   * Content-E2E migration/rotation sweep (settings-sync plan §3.5): when set the
   * engine pushes this write UNCONDITIONALLY — it bypasses the "already in sync,
   * skip" shortcut and the optimistic-concurrency deferral so the file is
   * re-uploaded (as ciphertext through the wrapping target) even though its
   * plaintext content is unchanged. The post-push base hashes stay plaintext.
   */
  force?: number;
  /** Durable confirmation of this exact local DELETE, not a reusable path grant. */
  delete_confirmed_at?: number | null;
  /** Its intent has been saved in the local deletion journal. */
  delete_journaled?: number;
  /**
   * Deletions and moves (loeschen-ohne-basis): whether this device knew a
   * version of the path at the remote when the operation was queued — a base
   * on its sync row, or for a folder on a row below it. 0: it did not; the
   * remote's file there is another device's, and is neither deleted nor moved
   * (`expectedRemote` `absent`). Decided when queued, because the rows move
   * on with every later move of the file before the push. 1: it did. Null:
   * not recorded (queued by an older version, or by the sync itself): the
   * operation goes as it did before. `REMOTE_KNOWN_IF_OWN_UPLOAD` (moves
   * only): only an upload of this device whose answer never came stood
   * there; the move goes as known only where the remote holds the bytes of
   * that upload (`own_uploads`), otherwise as 0.
   */
  remote_known?: number | null;
  /**
   * Moves queued as `REMOTE_KNOWN_IF_OWN_UPLOAD`: the uploads that stood at
   * the source, a JSON object from the path below the source ("" for the
   * source itself) to the SHA-256 of the bytes that upload sent. Recorded
   * when queued, like `remote_known`: the rows move on with every later move.
   */
  own_uploads?: string | null;
  /**
   * A move of a file, or a deletion of a name, whose row a deletion still
   * waiting had marked as the note it means: that deletion's id
   * (abgleich-eigene-notiz-verloren). Once that deletion removed the copy,
   * or the remote refused it because another device replaced the copy, this
   * operation no longer knows its source at the remote (`remote_known` 0).
   */
  owed_delete_id?: number | null;
  /**
   * Writes only: the version this upload expects the remote to hold — the one
   * of its merge base, or no file at all (Sammelplan § 3.103). The engine sets
   * it right before the push; a target that can make the write conditional
   * writes only while the remote still holds it, and throws
   * `RemoteChangedError` otherwise. Absent: the write is unconditional, as
   * before. Targets that cannot condition a write (Drive) ignore it; the
   * engine's probe (3b) is their guard.
   *
   * Deletions: the version of the merge base (`marker`), or `absent` where
   * this device never knew a version of the path — then a file the remote
   * holds there is another device's and is not deleted (`RemoteChangedError`);
   * a folder decides as without an expectation (F44). Moves: `absent` where
   * this device never knew the source — then a file there, or a folder holding
   * a file, is not moved: `renameSourceMissing`, and the engine uploads this
   * device's file at the new name (loeschen-ohne-basis, 2026-12-24).
   */
  expectedRemote?: ExpectedRemote;
  /**
   * Writes only: when the file was edited (epoch ms), as the index knows it.
   * A target whose store keeps a client-given modification time with the file
   * sends it along — Dropbox `client_modified`, Nextcloud/ownCloud
   * `X-OC-Mtime`, Drive `modifiedTime` on a new file — so a device that
   * downloads the file later sees when it was edited, not when it was
   * uploaded (Sammelplan § 3.164: a vault uploaded today would otherwise list
   * every note as edited today on the next device). Absent: the store keeps
   * its own time.
   */
  localModifiedAt?: number;
}

/**
 * What an upload expects on the remote at the moment it writes (see
 * `SyncOperation.expectedRemote`). `marker` uses the change-marker semantics
 * of `pull()` for the same target — the value the row recorded as
 * `base_etag`.
 */
export type ExpectedRemote = { kind: "marker"; marker: string } | { kind: "absent" };

/**
 * The remote no longer holds the version an upload expected: another device
 * wrote (or created) the file after this device's last look at it. Nothing
 * was written. The engine leaves the upload queued for the next cycle, whose
 * reconcile runs before the push and merges the remote version in — or keeps
 * this device's version as a conflict copy.
 */
export class RemoteChangedError extends Error {
  constructor(public readonly path: string, detail?: string) {
    super(`The remote copy of ${path} changed since this device last saw it${detail ? ` (${detail})` : ""}`);
    this.name = "RemoteChangedError";
  }
}

export interface PushResult {
  etag?: string;
  /**
   * Optional: the remote provider id assigned to the pushed file (e.g. Google Drive
   * file id). Id-based providers return it so the worker can persist it as
   * `remote_id`; path-based providers (WebDAV) leave it undefined.
   */
  remoteId?: string;
  /**
   * Optional, rename pushes only: the remote source file no longer exists
   * (deleted or moved by another device). Reporting this instead of silent
   * success lets the engine fall back to uploading the local content at the
   * new path — otherwise the file would end up under NO remote path at all.
   */
  renameSourceMissing?: boolean;
}

export interface PullResult {
  /** Path -> ETag of the remote files. The path-based reconciliation path (WebDAV). */
  etagMap: Map<string, string>;
  /**
   * Optional: paths the remote reports as deleted since `cursor`. Only the
   * cursor/token-based path (Drive `changes.list`) sets this; the WebDAV
   * full-listing path leaves it undefined (the worker derives deletions from the
   * difference between known paths and `etagMap`).
   */
  deleted?: string[];
  /**
   * Optional: opaque follow-up cursor (e.g. Drive `startPageToken`) to pass to the
   * next `pull(cursor)`. Undefined for adapters that don't support incremental
   * change tokens (WebDAV).
   */
  nextCursor?: string;
  /**
   * Optional: the cursor pull saw changes it could NOT resolve to vault paths
   * (a brand-new file under a folder the id caches don't know, a remote folder
   * rename/move/trash whose children get no individual change entries). The
   * worker reacts by dropping the cursor and following up with a full listing
   * immediately instead of leaving the change invisible until the periodic
   * safety-net listing.
   */
  needsFullListing?: boolean;
  /**
   * Optional: the pull listed nothing at all (WebDAV on the vault folder's
   * tag alone, plan L7b). Such a cycle writes nothing - no push, no deletion
   * journal, no settings - since the remote may hold a change the tag did
   * not show, and a write on that view could replace it (finding S-1 of
   * 2026-11-27). Anything left to write sends the next cycle to a full
   * listing at once.
   */
  listedNothing?: boolean;
  /**
   * Optional: vault-relative FOLDER paths seen in a FULL listing (2026-07-17,
   * empty-folder sync). The worker creates locally missing ones so empty
   * remote folders appear without waiting for their first file. Cursor pulls
   * leave this undefined — the periodic full listing is the safety net.
   * Purely additive: the worker never derives folder deletions from it.
   */
  folders?: string[];
  /**
   * Optional: path -> when the file last changed on the remote (epoch ms), for
   * the files of this pull — a full listing or a cursor pull. Where the store
   * keeps the time the writing client gave the file (Dropbox `client_modified`,
   * OneDrive `fileSystemInfo`, Drive `modifiedTime`), that one; else the time
   * the store got the file (WebDAV `getlastmodified`, S3 `LastModified`).
   *
   * Two readers: the worker reconciles (and prefetches) the most recently
   * changed files first, and it records the time with every version it
   * downloads — "edited at" of a file this device only downloaded is this
   * time, not the moment of the download (Sammelplan § 3.164: a fresh
   * connection listed every pulled note as edited today). Every target sets
   * it; a path without a time is reconciled last and keeps its local time.
   */
  mtimeMap?: Map<string, number>;
  /**
   * Optional: path -> provider object id for id-based providers (Drive). The
   * worker persists it as `remote_id`, so a later existence probe can ask for
   * the OBJECT instead of trusting a listing or a name search (finding
   * 2026-09-20). Before this only pushed files carried an id; a vault that was
   * mostly pulled had none, and nothing could be verified.
   */
  idMap?: Map<string, string>;
  /**
   * Optional: what the listing cost and delivered — counters only, never a
   * name. The worker adds its own view (known files, missing files) and hands
   * the line to the host's diagnostics, so an incomplete listing that answers
   * with HTTP 200 leaves numbers behind (finding 2026-09-20).
   */
  listing?: ListingMetrics;
}

/** Counters of one full listing (see `PullResult.listing`). */
export interface ListingMetrics {
  /** Folders walked, the root included. 0 for flat stores. */
  folders: number;
  /** List requests answered, i.e. result pages. */
  pages: number;
  /** Files the listing returned BEFORE the worker's own filters. */
  files: number;
  /** Wall-clock duration of the listing. */
  ms: number;
  /** Shortened id of the listed root, for id-based providers. */
  rootId?: string;
}

/**
 * Answer of a direct existence probe (`ISyncTarget.probeExists`).
 *
 * `unknown` is a real answer, not an error: an id-based provider asked by PATH
 * can only search, and a search that finds nothing proves nothing when the
 * listing that raised the doubt came from the same search. Errors still throw.
 */
export type RemotePresence = "present" | "absent" | "unknown";

export interface RemoteProbe {
  path: string;
  /** Provider object id recorded for the path, when one is known. */
  remoteId?: string | null;
}

/**
 * Metadata of ONE remote path, answered without downloading it (C31).
 * `etag` uses exactly the change-marker semantics of `pull()` for the same
 * adapter (S3 ETag, WebDAV getetag, Drive md5, Graph cTag, Dropbox content
 * hash) so a value from `stat` compares against one from a listing; an empty
 * string means "the store has no marker" and callers hash the bytes instead.
 */
export interface RemoteStat {
  etag: string;
  /** Size in bytes of the remote object as stored. */
  size: number;
  /** Remote modification time (epoch ms) where the provider reports one. */
  modifiedAt?: number;
}

export interface ISyncTarget {
  push(op: SyncOperation): Promise<PushResult | void>;
  /**
   * Does this target know how to stream a `contentRef`? Only then does the
   * engine hand one over instead of a buffer.
   *
   * The content-encryption wrapper deliberately leaves it unset: it has to seal
   * the bytes before they go anywhere, so streaming past it is not possible
   * without a chunked AEAD format.
   */
  acceptsContentRef?: boolean;
  /**
   * Does the remote itself refuse to delete a folder while a file lies in it?
   * Only then does a folder deleted on this device outside the app go from
   * the remote too (F44). A check before the DELETE is not enough: a note
   * another device uploads between the check and the DELETE would go with
   * the folder, on every device. S3 has no folders of its own — a folder
   * there is its keys, and the target removes only the empty markers.
   * WebDAV, OneDrive, Dropbox and Drive delete a folder with everything in
   * it, unconditionally as far as their documentation goes.
   */
  deletesFolderOnlyWhileEmpty?: boolean;
  /**
   * Does a move whose source the remote does not hold answer
   * `renameSourceMissing` (or fail), never a success that moved nothing? Only
   * then does a refused move whose file comes back onto its source drop the
   * moves back (`SyncQueue.replaceRefusedRename`, `atDestination`): dropped,
   * they no longer bring the note back to a source the remote lost, and a move
   * on from there must not report it moved when it did not. S3 moves a missing
   * source as an empty folder, without an error (`s3-zug-ohne-quelle`); unset,
   * a wrapper or a new target keeps the moves as they were queued.
   */
  movesReportMissingSource?: boolean;
  /**
   * Pull the remote change set. `cursor` is an optional opaque token for adapters
   * that support incremental change detection (Drive); adapters without it (WebDAV)
   * ignore the argument and always return a full listing.
   */
  pull(cursor?: string): Promise<PullResult>;
  download(filePath: string): Promise<Uint8Array | null>;
  /** Atomic HTTP validator and content, for bounded sideband caches. */
  downloadConditional?(filePath: string, etag?: string): Promise<
    { notModified: true; etag: string } | { notModified: false; bytes: Uint8Array | null; etag?: string }
  >;
  /**
   * Optional: the CURRENT remote change marker (etag/hash) for a single path, or null if
   * the file does not exist remotely. Used by the engine's optimistic-concurrency guard
   * to detect that the remote moved since our merge base right before a push would
   * overwrite it (3b). Adapters that cannot cheaply probe a single file leave this
   * undefined; the worker's reconcile-before-push (3a) is the fallback guarantee.
   */
  remoteEtag?(filePath: string): Promise<string | null>;
  /**
   * Optional: metadata of a single path without its bytes — S3 HEAD, WebDAV
   * PROPFIND Depth 0, a Drive/Graph/Dropbox metadata call. Null when the path
   * does not exist remotely. The workspace object store answers `head()`
   * through this; without it, "does this key exist and what does it carry"
   * costs a full listing plus a download — per immutable object, twice per
   * comment (C31, 2026-09-04). The verification itself is unchanged: the
   * store still re-reads what it wrote; only the existence probe got cheaper.
   */
  stat?(filePath: string): Promise<RemoteStat | null>;
  /**
   * Optional: does this ONE file still exist remotely — answered without the
   * listing that raised the doubt (finding 2026-09-20: a Drive listing came
   * back with HTTP 200 and 168 of 1142 files; the worker offered to delete the
   * other 974 locally). Path-addressed stores answer through their metadata
   * call; an id-based provider asks for the object by `remoteId` and answers
   * `unknown` when all it could do is search by name. The worker never deletes
   * a local file on a listing alone when the target can be asked.
   */
  probeExists?(probe: RemoteProbe): Promise<RemotePresence>;
  /**
   * Optional, for an id-based provider: the id of the ONE file that carries
   * this path's exact name, found by a name search; null when the search finds
   * none or cannot say. A hit is evidence of presence and gives the worker an id
   * to ask the object about (`probeExists`); null is never evidence of absence.
   */
  lookupRemoteId?(path: string): Promise<string | null>;
  /**
   * Optional: a fresh change token representing "now", for change-token providers (Drive
   * `changes.getStartPageToken`). The worker fetches one right before a full listing and
   * then passes it to `pull(cursor)` on subsequent cycles to fetch only what changed —
   * turning a full-tree walk every cycle into a single incremental call. Adapters without
   * incremental change detection (WebDAV/S3/OneDrive/Dropbox) leave this undefined and the
   * worker always does a full listing.
   */
  getStartCursor?(): Promise<string>;
  /**
   * Optional: asked before every cursor pull. True sends the worker to a full
   * listing in this same cycle instead (WebDAV: the vault folder's tag moved,
   * this device wrote, or the server is not or no longer trusted). A target
   * that answers here never needs `needsFullListing` for the same reason.
   */
  shouldListFully?(): Promise<boolean>;
  /**
   * Optional: how many cursor pulls may run between two full listings, and
   * the longest time between them. Absent: the worker's own defaults (20
   * pulls, ten minutes).
   */
  fullListingCadence?: { cursorPullsBetween: number; maxAgeMs: number };
  /**
   * Optional: a small store in the vault's sync state that survives restarts
   * (WebDAV keeps there which hosts contradicted their folder tags). Handed
   * over by the worker before its first cycle.
   */
  useSyncMeta?(store: SyncMetaStore): void;
  /**
   * Optional folder browsing for the settings' remote-folder picker (2026-07-06):
   * child folder NAMES one level below `path` ("" = the account/bucket root).
   * Deliberately independent of the configured vault folder/prefix — the picker's
   * job is to CHOOSE that setting. Adapters whose folder setting is a single
   * root-level name (Google Drive) only ever get called with "".
   */
  listFolders?(path: string): Promise<string[]>;
  /**
   * Optional folder creation for the pickers' "new folder" row (2026-07-13):
   * creates the folder chain for `path` in the SAME coordinate system as
   * `listFolders` (account/bucket root, NOT the configured vault folder).
   * Idempotent — an already existing folder is success. S3 writes a zero-byte
   * folder-marker object so the new prefix shows up in listings.
   */
  createFolder?(path: string): Promise<void>;
  /**
   * Optional folder creation for the SYNC (issue #112): creates the folder
   * chain for a VAULT-RELATIVE `path` inside the configured vault folder /
   * prefix — the coordinate system of `push`, `pull` and `download`, never the
   * account root. Idempotent, like `createFolder`. The engine uses it for a
   * queued `mkdir` and for recovering a renamed folder whose remote source is
   * gone.
   *
   * Kept apart from `createFolder` on purpose: that one answers the pickers,
   * whose job is to CHOOSE the vault folder and therefore browse from the
   * account root. Using it for the sync created every folder made in Plainva a
   * second time, empty, at the top of Google Drive, OneDrive, Dropbox and S3.
   */
  createVaultFolder?(path: string): Promise<void>;
  /**
   * Optional: the names directly inside the VAULT-RELATIVE folder `path`
   * ("" = the vault folder), exactly as the remote stores them, or null when
   * the folder does not exist. The path-identity layer (ADR 0016) asks it for
   * a folder the cycle's listing did not show, to find a name the remote holds
   * in the other Unicode normalization form before it writes next to it.
   * Providers whose full listing is the only view leave it undefined.
   */
  listVaultFolder?(path: string): Promise<string[] | null>;
}

/** See `ISyncTarget.useSyncMeta`. */
export interface SyncMetaStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
}
