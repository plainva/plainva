import { fetchWithTransferTimeout, TransferCancelledError, discardResponse } from "./transferTimeout.js";
import { ISyncTarget, RemoteStat, SyncOperation, PushResult, PullResult, SyncContentRef, SyncUploader, RemoteProbe, RemotePresence, ListingMetrics, RemoteChangedError } from "./ISyncTarget.js";
import { refreshTokenBody, readRefreshResponse } from "./oauthRefresh.js";
import type { FetchFn } from "./WebDavSyncTarget.js";
import { mimeTypeForPath } from "./fileType.js";
import { fetchWithRetry, parseRetryAfterMs } from "./httpRetry.js";
import { rateBrakeFor, WINDOW_CEILING, type RateBrake } from "./rateBrake.js";
import { SyncProviderError, SyncRootMissingError, UnsyncableFileError } from "./errorKind.js";
import { streamUpload } from "./streamUpload.js";
import { foldPathForCollision, foldPathNormalization } from "./pathIdentity.js";
import { foldsToSameName } from "./conditionalWrite.js";
import { trimChars } from "../textScan.js";
import { driveRootName } from "./targetIdentities.js";
export { driveRootName, driveFolderIdentity } from "./targetIdentities.js";

/** Quote one Drive query value; escaping quotes alone leaves backslashes active. */
function driveQueryString(value: string): string {
  return "'" + value.replace(/\\/g, "\\\\").replace(/'/g, "\\'") + "'";
}

/**
 * BYO Google Drive credentials. The user supplies their own OAuth "Desktop app"
 * client (see ADR 0006) plus the tokens obtained from the (maintainer-verified,
 * native) loopback OAuth flow. The client_secret is not confidential for installed
 * apps (PKCE carries the security), but Google's token endpoint still requires it.
 */
export interface DriveCredentials {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  accessToken?: string;
  /** Name of the app-managed root folder inside the user's Drive. May be a
   * nested path ("Apps/Plainva") since 2026-07-06 — resolved segment by
   * segment from My Drive's root, creating missing folders. */
  rootFolderName?: string;
  /** Explicitly selected existing folder. Missing access never creates a replacement. */
  rootFolderId?: string;
}

export interface DriveFolderSelection { path: string; id: string }
export function readDriveFolderSelection(value: unknown): DriveFolderSelection | null {
  if (value === undefined || value === null || typeof value === "string") return null;
  const selection = value as Partial<DriveFolderSelection>;
  if (typeof selection.path !== "string" || !selection.path.trim() || typeof selection.id !== "string" || !/^[\w-]+$/.test(selection.id)) {
    throw new Error("The stored Google Drive destination is invalid");
  }
  return { path: selection.path, id: selection.id };
}
export interface DriveFolderPreview {
  id: string;
  name: string;
  items: Array<{ id: string; name: string; folder: boolean; modifiedTime?: string }>;
  nextPageToken?: string;
}

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const FOLDER_MIME = "application/vnd.google-apps.folder";

/**
 * Folder listings asked for at once during a full listing (lever A2). A list
 * call costs 100 of the 325 000 quota units a user has a minute (Drive API,
 * "Usage limits"). At 150 ms a round trip, eight in flight make about 53
 * lists a second, some 318 000 units a minute: a tree of more than about
 * 3 000 folders can meet the quota (on a faster link sooner), and then the
 * brake (rateBrake.ts) holds the account until Google lets it go on.
 */
const FOLDER_LISTINGS_IN_FLIGHT = 8;

/** One folder of a full listing as Drive answered it, its subfolders by their place in `files`. */
interface ListedFolder { files: DriveFile[]; pages: number; children: Map<number, ListedFolder> }



/**
 * Folder names that hold device-local or VCS data and are never vault content: they must
 * not be walked during a remote listing. A Google Drive DESKTOP client that independently
 * mirrors the same folder uploads `.plainva/` (the SQLite index + hundreds of `.bak`
 * backup snapshots); recursing into it made every full listing crawl thousands of objects
 * the worker then skips anyway (`isLocalOnlyPath`) — slow, and it inflated the sync count.
 */
const INTERNAL_FOLDER_NAMES = new Set([
  ".plainva",
  ".git",
  ".trash",
  ".obsidian",
  "node_modules",
  ".smart-env",
]);
function isInternalFolderName(name: string): boolean {
  return INTERNAL_FOLDER_NAMES.has(name) || name.startsWith(".stfolder");
}

interface DriveFile {
  id: string;
  name: string;
  md5Checksum?: string;
  modifiedTime?: string;
  mimeType?: string;
  parents?: string[];
  trashed?: boolean;
  /** Bytes, as a decimal string — only when asked for in `fields`. */
  size?: string;
}

/** A folder came into being in the trash, or its parent is gone (F44). */
class TrashedParentError extends Error {
  constructor(name: string) {
    super(`Google Drive put the folder "${name}" into a folder in the trash, or its parent is gone`);
    this.name = "TrashedParentError";
  }
}

/** Google-native types (Docs/Sheets/Slides/Forms/...) have no binary content. */
function isGoogleNative(mimeType?: string): boolean {
  return !!mimeType && mimeType.startsWith("application/vnd.google-apps.") && mimeType !== FOLDER_MIME;
}

const DRIVE_RATE_LIMIT_REASONS = new Set(["userRateLimitExceeded", "rateLimitExceeded"]);
type DriveFailure = { detail: string; rateLimited: boolean };
// Retry and final reporting read the same body once, without cloning a stream.
const driveFailures = new WeakMap<Response, Promise<DriveFailure>>();
function driveFailure(res: Response): Promise<DriveFailure> {
  const existing = driveFailures.get(res);
  if (existing) return existing;
  const reading = (async () => {
    let detail = res.statusText?.trim() || "no error details returned by Google Drive";
    try {
      const json = await res.json() as { error?: { message?: unknown; errors?: unknown } };
      const errors = json?.error?.errors;
      const reasons = Array.isArray(errors) ? errors.map(error =>
        typeof error?.reason === "string" ? error.reason.trim() : "") : [];
      if (reasons.some(Boolean)) detail = reasons.filter(Boolean).join(", ");
      else if (typeof json?.error?.message === "string" && json.error.message.trim()) detail = json.error.message.trim();
      return { detail, rateLimited: res.status === 403 && reasons.length > 0 && reasons.every(reason => DRIVE_RATE_LIMIT_REASONS.has(reason)) };
    } catch { return { detail, rateLimited: false }; }
  })();
  driveFailures.set(res, reading); return reading;
}

/** Drive's 403 that names only rate limits (`rateLimitExceeded`, `userRateLimitExceeded`). */
const driveRateLimited = async (response: Response): Promise<boolean> => response.status === 403 && (await driveFailure(response)).rateLimited;

async function driveResponseError(operation: string, res: Response): Promise<Error> {
  const failure = await driveFailure(res);
  return new SyncProviderError(`Google Drive ${operation} failed (HTTP ${res.status}): ${failure.detail}`, res.status, failure.rateLimited, parseRetryAfterMs(res.headers?.get?.("Retry-After") ?? null) ?? undefined);
}

/**
 * Google Drive implementation of {@link ISyncTarget} (phase 5.1 group A, A4).
 *
 * Drive is id- and change-token-based, not path-based. This adapter bridges the two
 * models: it keeps an in-memory path<->id cache (seeded by the initial full listing)
 * and exposes the same path-keyed surface the path-based WebDAV worker expects, while
 * additionally supporting the optional cursor pull (`changes.list` with a
 * `startPageToken`) from the extended ISyncTarget contract.
 *
 * NATIVE VERIFICATION: the real end-to-end OAuth flow and live Drive API behaviour
 * (especially nested-folder semantics, multipart upload and changes pagination) are
 * maintainer-verified against the real API — this harness has no native build or live
 * credentials. The logic here is unit-tested against an injected fake fetch and the
 * documented request shapes (ADR 0006, Drive_Spike.md). The change marker stored in
 * `etagMap` is the file's `md5Checksum` (content hash, aligning with the worker's
 * sha-based reconciliation); it falls back to `modifiedTime` when md5 is absent.
 */
export class DriveSyncTarget implements ISyncTarget {
  private fetchFn: FetchFn;
  /** The service account's brake for throttling answers (lever A4, rateBrake.ts). */
  private readonly brake: RateBrake;
  /** Set once an uploader is injected (issue #48). */
  public acceptsContentRef = false;
  private accessToken?: string;
  private rootFolderId?: string;
  /** Relative file path -> Drive file id. */
  private pathToId = new Map<string, string>();
  /** Drive file id -> relative file path (reverse of pathToId, for changes.list). */
  private idToPath = new Map<string, string>();
  /** Relative folder path ("" = root) -> Drive folder id. */
  private folderToId = new Map<string, string>();
  /**
   * Drive folder id -> relative folder path (reverse of folderToId). Lets a
   * cursor pull resolve a BRAND-NEW file's path from its `parents[0]` — before
   * this, every remotely created file stayed invisible until the next full
   * listing, which on mobile practically only runs on app resume (2026-07-16).
   */
  private folderIdToPath = new Map<string, string>();
  /**
   * Ids of internal folders (.plainva, .git, … — see isInternalFolderName)
   * and their descendants. Changes under these must be skipped silently, NOT
   * escalate to a full listing: a desktop client mirroring `.plainva/` onto
   * the same remote would otherwise force a full listing on every backup write.
   */
  private ignoredFolderIds = new Set<string>();

  /** Optional hook so the app can persist a refreshed access token. */
  public onTokenRefreshed?: (accessToken: string, expiresInSec?: number) => void | Promise<void>;

  constructor(
    private creds: DriveCredentials,
    fetchFn?: FetchFn,
    private readonly timeoutMs: number = 30000,
    /** Streams a file straight from disk (issue #48); without it every write
     *  takes the buffer path, as before. */
    private readonly uploader?: SyncUploader
  ) {
    this.acceptsContentRef = Boolean(uploader);
    this.accessToken = creds.accessToken;
    // One brake per OAuth client (lever A4): every vault on it, and Google's
    // per-project quota, share it.
    this.brake = rateBrakeFor(`drive:${creds.clientId}`, WINDOW_CEILING.drive);
    this.fetchFn =
      fetchFn ||
      (typeof fetch !== "undefined"
        ? fetch
        : ((() => {
            throw new Error("No fetch available");
          }) as any));
  }

  private get rootName(): string {
    return driveRootName(this.creds.rootFolderName);
  }

  private async request(method: string, url: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetchWithTransferTimeout(this.fetchFn, url, { ...init, method }, this.timeoutMs);
    } catch (err) {
      const reason = (err as { name?: string; message?: string })?.name === "AbortError" && !(err as { message?: string })?.message
        ? `request timed out after ${Math.round(this.timeoutMs / 1000)}s`
        : err instanceof Error ? (err.message || String(err)) : String(err);
      console.error(`[Drive] ${method} ${url} failed: ${reason}`);
      if (err instanceof TransferCancelledError) throw err;
      throw new Error(`Google Drive ${reason}`, { cause: err });
    }
  }

  /**
   * Authenticated request. On a 401 it refreshes the access token once and retries,
   * so an expired short-lived token transparently recovers without surfacing as a
   * sync error.
   */
  private async authedFetch(
    method: string,
    url: string,
    init: RequestInit = {},
    isRetry = false,
    /** Stream this file as the body instead of `init.body` (issue #48). */
    stream?: SyncContentRef
  ): Promise<Response> {
    if (!this.accessToken) {
      await this.refreshAccessToken();
    }
    const headers = {
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${this.accessToken}`,
    };
    // Rate-limit/backoff handling (P3.2): 429 retries for every kind (the
    // server did not execute), 5xx/network only for reads — a failed write
    // keeps flowing through the queue's retry-next-cycle semantics.
    const res = stream && this.uploader
      ? await streamUpload(this.uploader, { ref: stream, url, method, headers }, { brake: this.brake, throttledResponse: driveRateLimited, signal: init.signal })
      : await fetchWithRetry(
          () => this.request(method, url, { ...init, headers }),
          method === "GET" ? "read" : "write",
          // A 403 rate limit holds the account for every kind; only a read is
          // repeated, since Google does not say a refused write did not run.
          { retryableReadResponse: driveRateLimited, throttledResponse: driveRateLimited, brake: this.brake, signal: init.signal },
        );
    if (res.status === 401 && !isRetry) {
      discardResponse(res);
      // force: the server has just rejected this token, so a broker must not
      // hand the same cached one back.
      await this.refreshAccessToken(true);
      return this.authedFetch(method, url, init, true, stream);
    }
    return res;
  }

  /**
   * Set by the shell when the account's refresh token is owned by a shared
   * broker (cloud accounts stage B): this target then never refreshes itself,
   * it only asks for an access token — the same contract OneDriveSyncTarget
   * has carried since stage B. Google needs it for a reason Microsoft did not:
   * one Google consent covers files, calendar and tasks, and the token used to
   * be COPIED into each service's slot. Copies drift — a renewal reached one
   * of them and left the others dead (finding 2026-07-28).
   */
  public accessTokenProvider?: (force: boolean) => Promise<string>;

  /**
   * Fired once when the vault's ROOT folder had to be created rather than
   * found. Creating it is correct for a genuinely new connection and quietly
   * wrong for a reconnected one: the vault then syncs into a fresh, empty
   * remote while its real folder sits untouched, and nothing on screen says so
   * (finding 2026-08-19). The shell turns this into a visible notice before the
   * first upload finishes.
   */
  public onRootFolderCreated?: (name: string) => void;

  /**
   * Fired once when the root was resolved BY NAME (no stored id): the shell
   * keeps the id and, once a listing of it has proved plausible, stores it —
   * from then on `creds.rootFolderId` addresses the folder and a rename or a
   * move in Drive can no longer send the vault into a fresh, empty folder
   * (finding 2026-09-20: the affected vault had neither a name nor an id
   * stored and resolved the built-in name on every start).
   */
  public onRootFolderResolved?: (info: { id: string; path: string; created: boolean }) => void;

  /**
   * False once the vault has synced files before: a root that cannot be found
   * is then an error with a way out (pick the folder), never a reason to
   * create an empty replacement and compare 1142 known files against it.
   */
  public allowRootCreation = true;

  /** Single-flight guard (P3.1): N parallel 401s must not stampede N refreshes. */
  private refreshInFlight: Promise<void> | null = null;

  private refreshAccessToken(force = false): Promise<void> {
    if (this.accessTokenProvider) {
      // The broker serialises across ALL services of the account, so the
      // per-target single-flight below would only add a second, weaker guard.
      return this.accessTokenProvider(force).then((token) => {
        this.accessToken = token;
      });
    }
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = this.doRefreshAccessToken().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private async doRefreshAccessToken(): Promise<void> {
    // The transport stays here (retry wrapper + this.request); the RULES come
    // from the shared reader (C6/S19). This path used to lack the "a 200
    // without a token is not a token" check that its own sibling in DriveAuth
    // carried — exactly the drift a second grant produces.
    const body = refreshTokenBody({
      clientId: this.creds.clientId,
      clientSecret: this.creds.clientSecret,
      refreshToken: this.creds.refreshToken,
    });
    const res = await fetchWithRetry(
      () =>
        this.request("POST", TOKEN_ENDPOINT, {
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: body.toString(),
        }),
      "read" // token POST is idempotent for a non-rotating Google refresh token
    );
    const { accessToken, expiresIn } = await readRefreshResponse("Google token refresh failed", res);
    this.accessToken = accessToken;
    // Awaited (P3.1b): the cycle must not proceed on a token whose persistence
    // silently failed — a lost rotation locks the next app start out of sync.
    if (this.onTokenRefreshed) await this.onTokenRefreshed(accessToken, expiresIn);
  }

  /** The vault folder being resolved: requests that run at once resolve it once (see `foldersUnderWay`). */
  private rootUnderWay: Promise<string> | null = null;

  private getRootFolderId(): Promise<string> {
    if (this.rootFolderId) return Promise.resolve(this.rootFolderId);
    if (!this.rootUnderWay) this.rootUnderWay = this.resolveRootFolderId().finally(() => { this.rootUnderWay = null; });
    return this.rootUnderWay;
  }

  private async resolveRootFolderId(): Promise<string> {
    if (this.rootFolderId) return this.rootFolderId;
    if (this.creds.rootFolderId) {
      const folder = await this.readFolderMetadata(this.creds.rootFolderId);
      this.rootFolderId = folder.id;
      this.cacheFolder("", folder.id);
      return folder.id;
    }
    // Since 2026-07-06 the folder setting may be a NESTED path ("Apps/Plainva",
    // written by the settings folder picker): resolve segment by segment,
    // creating as needed. A plain name ("Plainva") is the one-segment case and
    // behaves exactly as before.
    let parentId = "root";
    let created = false;
    for (const segment of this.rootName.replace(/\\/g, "/").split("/").filter((s) => s.length > 0)) {
      if (!this.allowRootCreation) {
        // A vault that has synced before never gets a replacement folder
        // (finding 2026-09-20): not found is an answer the user has to see.
        const found = await this.findFolder(segment, parentId);
        if (!found) throw new SyncRootMissingError(this.rootName, "Google Drive");
        parentId = found;
        continue;
      }
      const step = await this.findOrCreateFolderEx(segment, parentId);
      parentId = step.id;
      if (step.created) created = true;
    }
    this.rootFolderId = parentId;
    this.cacheFolder("", this.rootFolderId);
    // Announced AFTER the id is cached so the notice cannot repeat per call.
    if (created) this.onRootFolderCreated?.(this.rootName);
    this.onRootFolderResolved?.({ id: this.rootFolderId, path: this.rootName, created });
    return this.rootFolderId;
  }

  /**
   * Child folder names one level below `path` in MY DRIVE ("" = Drive root) —
   * picker support (2026-07-06). Browse-only: path segments are resolved
   * WITHOUT creating anything, and the walk is independent of the configured
   * `rootFolderName` (the picker chooses that setting; nested picks work
   * because getRootFolderId resolves the stored value segment-wise).
   */
  public async listFolders(path: string): Promise<string[]> {
    let parentId = "root";
    for (const segment of path.replace(/\\/g, "/").split("/").filter((s) => s.length > 0)) {
      const id = await this.findFolder(segment, parentId);
      if (!id) throw new Error(`Drive folder not found: ${segment}`);
      parentId = id;
    }

    const names: string[] = [];
    const q = `${driveQueryString(parentId)} in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    let pageToken: string | undefined;
    do {
      let url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent("nextPageToken, files(name)")}&pageSize=1000`;
      if (pageToken) url += `&pageToken=${encodeURIComponent(pageToken)}`;
      const res = await this.authedFetch("GET", url);
      if (!res.ok) throw await driveResponseError("folder listing", res);
      const json = (await res.json()) as { files?: { name: string }[]; nextPageToken?: string };
      for (const f of json.files ?? []) names.push(f.name);
      pageToken = json.nextPageToken || undefined;
    } while (pageToken);
    return names.sort((a, b) => a.localeCompare(b));
  }

  private async readFolderMetadata(id: string): Promise<{ id: string; name: string }> {
    if (!/^[\w-]+$/.test(id)) throw new Error("Invalid Google Drive folder id");
    const response = await this.authedFetch("GET", `${DRIVE_API}/files/${encodeURIComponent(id)}?fields=id,name,mimeType,trashed`);
    if (!response.ok) throw await driveResponseError("folder preview", response);
    const folder = await response.json() as { id?: string; name?: string; mimeType?: string; trashed?: boolean };
    if (typeof folder.id !== "string" || !/^[\w-]+$/.test(folder.id) || typeof folder.name !== "string" || folder.mimeType !== FOLDER_MIME || folder.trashed !== false) {
      throw new Error("The selected Google Drive folder is unavailable");
    }
    return { id: folder.id, name: folder.name };
  }

  /** Read-only, bounded metadata page. No download or folder creation. */
  public async previewFolder(id: string, pageToken?: string): Promise<DriveFolderPreview> {
    const folder = await this.readFolderMetadata(id);
    const params = new URLSearchParams({ q: `${driveQueryString(folder.id)} in parents and trashed=false`,
      fields: "nextPageToken,files(id,name,mimeType,modifiedTime)", pageSize: "100", orderBy: "name" });
    if (pageToken) params.set("pageToken", pageToken);
    const response = await this.authedFetch("GET", `${DRIVE_API}/files?${params}`);
    if (!response.ok) throw await driveResponseError("folder preview", response);
    const page = await response.json() as { files?: DriveFile[]; nextPageToken?: string };
    if (!Array.isArray(page.files) || page.files.some(file => !file.id || typeof file.name !== "string")) throw new Error("Invalid Google Drive folder preview");
    return { ...folder, items: page.files.map(file => ({ id: file.id, name: file.name, folder: file.mimeType === FOLDER_MIME,
      ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}) })), nextPageToken: page.nextPageToken };
  }

  /** Inspect the old destination without materializing a missing default. */
  public async previewConfiguredFolder(): Promise<DriveFolderPreview> {
    let id = this.creds.rootFolderId;
    if (!id) {
      id = "root";
      for (const segment of this.rootName.replace(/\\/g, "/").split("/").filter(Boolean)) {
        const child = await this.findFolder(segment, id);
        if (!child) throw new Error(`Drive folder not found: ${segment}`);
        id = child;
      }
    }
    return this.previewFolder(id);
  }

  /**
   * Creates (or finds) the folder chain for `path` in MY DRIVE — picker
   * "new folder" support (2026-07-13). Same coordinate system as listFolders.
   */
  public async createFolder(path: string): Promise<void> {
    let parentId = "root";
    for (const segment of path.replace(/\\/g, "/").split("/").filter((s) => s.length > 0)) {
      parentId = await this.findOrCreateFolder(segment, parentId);
    }
  }

  /**
   * Creates (or finds) the folder chain for a VAULT-RELATIVE `path` below the
   * vault's root folder — the sync's own coordinate system (issue #112).
   * Goes through the same resolver and id cache as every write, so a folder
   * that already exists is found, not duplicated.
   */
  public async createVaultFolder(path: string): Promise<void> {
    await this.resolveFolderId(path);
  }

  /** Folder lookup by name under a parent — null when it does not exist. */
  private async findFolder(name: string, parentId: string): Promise<string | null> {
    const q = `name=${driveQueryString(name)} and ${driveQueryString(parentId)} in parents and mimeType='${FOLDER_MIME}' and trashed=false`;
    const listUrl = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name)`;
    const res = await this.authedFetch("GET", listUrl);
    if (!res.ok) throw await driveResponseError("folder lookup", res);
    const json = (await res.json()) as { files: DriveFile[] };
    const candidates = json.files ?? [];
    if (candidates.length === 0) return null;

    // Drive resolves the name query case-insensitively, so a lookup of "Efforts"
    // also returns "efforts". Prefer the byte-exact folder.
    const exact = candidates.filter((f) => f.name === name);
    if (exact.length > 1) throw new Error(`Google Drive has several folders named "${name}". Select the existing destination in Sync settings.`);
    if (exact.length === 1) return exact[0].id;

    // Only near-misses. Unlike files, adopting one is harmless (a folder carries no
    // content that could be overwritten) and staying tolerant keeps existing vaults
    // whose remote folder is spelled differently working instead of duplicating the
    // whole tree. Ambiguity is still refused rather than guessed.
    if (candidates.length > 1) {
      throw new Error(
        `Google Drive has no folder named "${name}", but several whose names differ only in ` +
          `capitalization or accent spelling (${candidates.map((f) => `"${f.name}"`).join(", ")}). ` +
          `Rename them so the names differ, then sync again.`
      );
    }
    console.warn(
      `[DriveSyncTarget] using remote folder "${candidates[0].name}" for "${name}" — the spelling differs`
    );
    return candidates[0].id;
  }

  /**
   * Folders being looked up or created, by parent and name (sync throughput,
   * B1). Drive holds two folders of one name side by side: two writes into a
   * new folder that run at once must not each create it. The second waits for
   * the first and takes its folder.
   */
  private foldersUnderWay = new Map<string, Promise<string>>();
  /**
   * The last lookup of a name as Drive compares it (letter case and the
   * normalization form folded, as its name query does), by parent. A lookup
   * of `notes` while `Notes` is being created waits for it and then looks up
   * on its own: it finds `Notes` as one after the other does, instead of
   * creating a second folder beside it. Two spellings the remote both holds
   * still find each their own.
   */
  private foldsUnderWay = new Map<string, Promise<unknown>>();
  /** Counts `forgetFolders`: a lookup that began before it keeps its answer out of the cache. */
  private folderGeneration = 0;

  private findOrCreateFolder(name: string, parentId: string): Promise<string> {
    const key = `${parentId}/${name}`;
    const underWay = this.foldersUnderWay.get(key);
    if (underWay) return underWay;
    const fold = `${parentId}/${foldPathForCollision(name)}`;
    const before = this.foldsUnderWay.get(fold);
    const look = () => this.findOrCreateFolderEx(name, parentId);
    const made: Promise<string> = (before ? before.then(look, look) : look())
      .then((step) => step.id)
      .finally(() => {
        if (this.foldersUnderWay.get(key) === made) this.foldersUnderWay.delete(key);
        if (this.foldsUnderWay.get(fold) === made) this.foldsUnderWay.delete(fold);
      });
    this.foldersUnderWay.set(key, made);
    this.foldsUnderWay.set(fold, made);
    return made;
  }

  /**
   * Same as findOrCreateFolder, but says whether the folder had to be CREATED.
   * Only the root resolution cares (see `onRootFolderCreated`); everything else
   * uses the plain form.
   */
  private async findOrCreateFolderEx(name: string, parentId: string): Promise<{ id: string; created: boolean }> {
    const existing = await this.findFolder(name, parentId);
    if (existing) return { id: existing, created: false };

    const createRes = await this.authedFetch("POST", `${DRIVE_API}/files?fields=id,trashed`, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parentId] }),
    });
    // A parent gone for good, or one in the trash, where the new folder would
    // be in the trash too and what goes into it with it (F44).
    if (createRes.status === 404) throw new TrashedParentError(name);
    if (!createRes.ok)
      throw await driveResponseError("folder creation", createRes);
    const made = (await createRes.json()) as DriveFile;
    if (made.trashed) throw new TrashedParentError(name);
    return { id: made.id, created: true };
  }

  /**
   * Read-only variant of resolveFolderId for LOOKUPS (delete/rename/update
   * checks): resolves the folder id without ever creating missing segments.
   * A delete op for a child of an already-deleted folder must be a no-op —
   * resolving its parent through findOrCreateFolder resurrected the empty
   * folder structure on Drive. Returns null when any segment does not exist.
   */
  private async resolveFolderIdReadOnly(folderPath: string): Promise<string | null> {
    const normalized = trimChars(folderPath.replace(/\\/g, "/"), "/");
    if (normalized === "") return this.getRootFolderId();
    const cached = this.folderToId.get(normalized);
    if (cached) return cached;

    const segments = normalized.split("/").filter((s) => s.length > 0);
    const generation = this.folderGeneration;
    let parentId = await this.getRootFolderId();
    let acc = "";
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      const hit = this.folderToId.get(acc);
      if (hit) {
        parentId = hit;
        continue;
      }
      const found = await this.findFolder(seg, parentId);
      if (!found) return null;
      if (generation === this.folderGeneration) this.cacheFolder(acc, found);
      parentId = found;
    }
    return parentId;
  }

  /**
   * Resolves (creating as needed) the Drive folder id for a relative folder
   * path. A known id may name a folder another device has put into the trash
   * since: a folder created below it is in the trash too. Then the folders
   * are looked up afresh — the lookups ask `trashed=false` — and once more.
   */
  private async resolveFolderId(folderPath: string): Promise<string> {
    try {
      return await this.resolveFolderIdOnce(folderPath);
    } catch (e) {
      if (!(e instanceof TrashedParentError)) throw e;
      this.forgetFolders();
      return this.resolveFolderIdOnce(folderPath);
    }
  }

  private async resolveFolderIdOnce(folderPath: string): Promise<string> {
    const normalized = trimChars(folderPath.replace(/\\/g, "/"), "/");
    if (normalized === "") return this.getRootFolderId();
    const cached = this.folderToId.get(normalized);
    if (cached) return cached;

    const segments = normalized.split("/").filter((s) => s.length > 0);
    // Folders forgotten while this lookup runs (`forgetFolders`): what it
    // found may be from before, and the cache does not take it back.
    const generation = this.folderGeneration;
    let parentId = await this.getRootFolderId();
    let acc = "";
    for (const seg of segments) {
      acc = acc ? `${acc}/${seg}` : seg;
      const hit = this.folderToId.get(acc);
      if (hit) {
        parentId = hit;
        continue;
      }
      parentId = await this.findOrCreateFolder(seg, parentId);
      if (generation === this.folderGeneration) this.cacheFolder(acc, parentId);
    }
    return parentId;
  }

  private splitPath(filePath: string): { folder: string; name: string } {
    const normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    const idx = normalized.lastIndexOf("/");
    if (idx === -1) return { folder: "", name: normalized };
    return { folder: normalized.substring(0, idx), name: normalized.substring(idx + 1) };
  }

  private cachePath(path: string, id: string): void {
    this.pathToId.set(path, id);
    this.idToPath.set(id, path);
  }

  private uncachePath(path: string): void {
    const id = this.pathToId.get(path);
    if (id) this.idToPath.delete(id);
    this.pathToId.delete(path);
  }

  /** Records a folder in BOTH directions (see folderIdToPath). */
  private cacheFolder(path: string, id: string): void {
    this.folderToId.set(path, id);
    this.folderIdToPath.set(id, path);
  }

  /**
   * Whether `id` is a file, not a folder. One put into the trash since counts
   * too: it is not deleted for good from there either.
   */
  private async holdsFile(id: string): Promise<boolean> {
    const res = await this.authedFetch("GET", `${DRIVE_API}/files/${id}?fields=id,mimeType`);
    if (res.status === 404) return false;
    if (!res.ok) throw await driveResponseError("metadata lookup", res);
    return ((await res.json()) as DriveFile).mimeType !== FOLDER_MIME;
  }

  /**
   * True when the item `id` is a folder with a file anywhere below it — any
   * file, conflict copies included, which the sync's listing leaves out.
   */
  private async folderHoldsFiles(id: string): Promise<boolean> {
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({ q: `${driveQueryString(id)} in parents and trashed=false`, fields: "nextPageToken,files(id,mimeType)", pageSize: "1000" });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await this.authedFetch("GET", `${DRIVE_API}/files?${params.toString()}`);
      if (res.status === 404) return false;
      if (!res.ok) throw await driveResponseError("folder listing", res);
      const json = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      for (const f of json.files ?? []) {
        if (f.mimeType !== FOLDER_MIME) return true;
        if (await this.folderHoldsFiles(f.id)) return true;
      }
      pageToken = json.nextPageToken;
    } while (pageToken);
    return false;
  }

  private async findFileId(filePath: string): Promise<string | null> {
    const cached = this.pathToId.get(filePath);
    if (cached) return cached;
    const { folder, name } = this.splitPath(filePath);
    // Pure lookup: never create missing parents here. The query carries no
    // mimeType filter, so this resolves FOLDERS too (a folder delete op finds
    // the folder object and Drive deletes it recursively).
    const parentId = await this.resolveFolderIdReadOnly(folder);
    if (parentId === null) return null;
    const q = `name=${driveQueryString(name)} and ${driveQueryString(parentId)} in parents and trashed=false`;
    const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,md5Checksum)`;
    const res = await this.authedFetch("GET", url);
    if (!res.ok) throw await driveResponseError("file lookup", res);
    const json = (await res.json()) as { files: DriveFile[] };
    const candidates = json.files ?? [];
    if (candidates.length === 0) return null;

    // Drive resolves the name query case-INSENSITIVELY, so `candidates` can hold a
    // DIFFERENT note: a lookup of "mobile App.md" also returns "Mobile App.md".
    // Taking files[0] made a push overwrite the other note's content, and a delete
    // or rename hit the wrong file — the reported data loss. Accept the byte-exact
    // name only; never guess between near-misses.
    const exact = candidates.filter((f) => f.name === name);
    if (exact.length === 1) {
      this.cachePath(filePath, exact[0].id);
      return exact[0].id;
    }
    if (exact.length > 1) {
      throw new Error(
        `Google Drive holds ${exact.length} files named "${name}" in the same folder; ` +
          `Plainva cannot tell them apart. Remove or rename the duplicate in Drive, then sync again.`
      );
    }
    // The query asks for the name, so it is always there in practice. Should an API
    // change ever drop it, the spelling is unverifiable — adopt a lone candidate
    // (the pre-2026-08 behaviour) rather than stalling the whole sync, but never
    // guess between several.
    if (candidates.every((f) => !f.name) && candidates.length === 1) {
      console.warn(`[DriveSyncTarget] file lookup for "${name}" returned no name field; adopting the only match`);
      this.cachePath(filePath, candidates[0].id);
      return candidates[0].id;
    }
    // Same word, other Unicode form: ü as one code point and as u + combining
    // diaeresis are ONE name on every file system — macOS stores the decomposed
    // form and shows the same word. Refusing that pair stalled the push of a
    // file the user never duplicated: the phone had written the other form
    // itself (finding 2026-08-21). Adopt it, but only when it is unambiguous —
    // with two candidates the spelling no longer identifies the file.
    //
    // CASE stays refused, deliberately. `Bücher` and `bücher` LOOK different
    // and are two files on a case-sensitive disk; folding that here is how a
    // push lands on the wrong note, which is the data loss this whole function
    // was rewritten to stop.
    const sameWord = candidates.filter(
      (f) => f.name && foldPathNormalization(f.name) === foldPathNormalization(name),
    );
    if (sameWord.length === 1) {
      this.cachePath(filePath, sameWord[0].id);
      return sameWord[0].id;
    }
    throw new Error(
      `Google Drive has no file named "${name}", but ${candidates.length === 1 ? "one" : `${candidates.length}`} ` +
        `whose name differs only in capitalization or accent spelling ` +
        `(${candidates.map((f) => `"${f.name}"`).join(", ")}). Such names collide on Windows and macOS ` +
        `and in Drive's own search. Rename one of them so the names differ, then sync again.`
    );
  }

  private multipartBody(metadata: Record<string, unknown>, content: Uint8Array, boundary: string, contentType: string): Blob {
    if (typeof Blob === "undefined") {
      throw new Error("Blob is not available in this runtime; cannot build Drive multipart upload");
    }
    const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`;
    const tail = `\r\n--${boundary}--`;
    return new Blob([head, content as BlobPart, tail], {
      type: `multipart/related; boundary=${boundary}`,
    });
  }

  /** Creates `op`'s file under its parent; "parent-gone" when that parent is in the trash or gone. */
  private async createFile(op: SyncOperation, content: Uint8Array, mimeType: string): Promise<PushResult | "parent-gone"> {
    // Create a new file inside its (resolved/created) parent folder.
    const { folder, name } = this.splitPath(op.file_path);
    const parentId = await this.resolveFolderId(folder);

    if (op.contentRef && this.uploader) {
      // Multipart puts the bytes in the MIDDLE of a composed body, which
      // cannot be streamed. So create the file from metadata alone and then
      // send the content through the same media PATCH the update path uses
      // (issue #48). Deliberately not a resumable session: this reaches the
      // goal — the bytes never enter the renderer — with the request shapes
      // that already exist. If the upload dies in between, an empty file
      // stays behind and the next cycle's reconcile fills it in.
      const createRes = await this.authedFetch(
        "POST",
        `${DRIVE_API}/files?fields=id,trashed`,
        {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, parents: [parentId], mimeType }),
        }
      );
      if (createRes.status === 404) return "parent-gone";
      if (!createRes.ok) throw await driveResponseError("file creation", createRes);
      const created = (await createRes.json()) as DriveFile;
      if (created.trashed) return "parent-gone";
      const mediaRes = await this.authedFetch(
        "PATCH",
        `${DRIVE_UPLOAD}/files/${created.id}?uploadType=media&fields=id,md5Checksum,modifiedTime,trashed`,
        { headers: { "Content-Type": mimeType } },
        false,
        op.contentRef
      );
      if (!mediaRes.ok) throw await driveResponseError("file upload", mediaRes);
      const f = (await mediaRes.json()) as DriveFile;
      if (f.trashed) return "parent-gone";
      this.cachePath(op.file_path, f.id);
      return { etag: f.md5Checksum || f.modifiedTime, remoteId: f.id };
    }

    const boundary = `plainva-${name.length}-${op.file_path.length}`;
    // When the file was edited, as the new file's `modifiedTime`: the next
    // device to download it lists it by that time, not by this upload's. (An
    // update keeps Drive's own time — a media upload sets it — and so does
    // the streamed creation above, whose content arrives by media upload.)
    const edited = op.localModifiedAt !== undefined && Number.isFinite(op.localModifiedAt) && op.localModifiedAt > 0
      ? { modifiedTime: new Date(op.localModifiedAt).toISOString() }
      : {};
    const body = this.multipartBody({ name, parents: [parentId], mimeType, ...edited }, content, boundary, mimeType);
    const res = await this.authedFetch(
      "POST",
      `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,md5Checksum,modifiedTime,trashed`,
      { headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body: body as any as BodyInit }
    );
    if (res.status === 404) return "parent-gone";
    if (!res.ok) throw await driveResponseError("file creation", res);
    const f = (await res.json()) as DriveFile;
    if (f.trashed) return "parent-gone";
    this.cachePath(op.file_path, f.id);
    return { etag: f.md5Checksum || f.modifiedTime, remoteId: f.id };
  }

  /** Folder ids are looked up afresh: one of them went into the trash or away. */
  private forgetFolders(): void {
    this.folderToId.clear();
    this.folderIdToPath.clear();
    // A lookup on its way may answer from before: the next one asks afresh,
    // without waiting for it, and the one on its way keeps its answer out of
    // the cache.
    this.foldersUnderWay.clear();
    this.foldsUnderWay.clear();
    this.folderGeneration++;
  }

  public async push(op: SyncOperation): Promise<PushResult | void> {
    if (op.file_path.includes(".CONFLICT")) return;

    if (op.operation === "write") {
      const content = op.content || new Uint8Array();
      // The Content-Type/mimeType must reflect the actual file (Drive stores the upload
      // Content-Type as the file's mimeType); a fixed text/markdown made images upload as
      // text files.
      const mimeType = mimeTypeForPath(op.file_path);
      const existingId = await this.findFileId(op.file_path);

      // An upload that expects no file at its name (a new file of this
      // device, `absent`) finds one there: another device's, created under
      // this name meanwhile. Drive has no conditional write, so it is asked
      // right before, as for a deletion — the window of one request — and the
      // upload is refused, as the other services refuse it themselves; the
      // next reconcile compares the two (drive-ziel-ueberschrieben). Looked
      // up afresh: an id remembered from before may name a file deleted or
      // put into the trash since, which is no file there.
      if (existingId && op.expectedRemote?.kind === "absent") {
        this.uncachePath(op.file_path);
        if (await this.findFileId(op.file_path)) throw new RemoteChangedError(op.file_path, "a file this device never saw");
      } else if (existingId) {
        // Update content of an existing file (uploadType=media). A streamed
        // write sends the very same request with its body coming off disk.
        const res = await this.authedFetch(
          "PATCH",
          `${DRIVE_UPLOAD}/files/${existingId}?uploadType=media&fields=id,md5Checksum,modifiedTime,trashed`,
          { headers: { "Content-Type": mimeType }, body: op.contentRef ? undefined : (content as any as BodyInit) },
          false,
          op.contentRef
        );
        // A known id another device has put into the trash since: the bytes
        // went into the trashed file, where nobody sees them. Its path is free
        // again, and a fresh file takes it, as after a 404 (F44).
        if (res.ok) {
          const f = (await res.json()) as DriveFile;
          if (!f.trashed) {
            this.cachePath(op.file_path, f.id);
            return { etag: f.md5Checksum || f.modifiedTime, remoteId: f.id };
          }
          // Its folder may be in the trash with it: the folders are looked up afresh.
          this.forgetFolders();
        } else if (res.status !== 404) throw await driveResponseError("file update", res);
        // 404 or trashed: the cached id is stale (file removed/moved on the remote). Drop it and fall
        // through to create a fresh file at this path — unless another
        // device has put a file of that name there meanwhile: two of a name
        // would stop the sync ("holds 2 files named …"). That is an ordinary
        // change elsewhere, which the next reconcile merges or keeps as a
        // conflict copy.
        this.uncachePath(op.file_path);
        if (await this.findFileId(op.file_path)) throw new RemoteChangedError(op.file_path, "another file of this name took the place of the one that went");
      }

      // Create a new file inside its (resolved/created) parent folder. Its
      // parent may have gone into the trash since this device looked — Drive
      // marks what lies in a trashed folder `trashed` too, "either explicitly
      // or from a trashed parent folder" (File resource, `trashed`,
      // https://developers.google.com/drive/api/reference/rest/v3/files). What
      // files.create does with a trashed parent is not documented, so every
      // answer is asked: a file born in the trash, or a parent gone for good
      // (404), sends the folders to be looked up afresh — a trashed folder is
      // no folder — and the file is created once more where it is seen (F44).
      for (let attempt = 0; ; attempt++) {
        const created = await this.createFile(op, content, mimeType);
        if (created !== "parent-gone") return created;
        this.forgetFolders();
        if (attempt > 0) throw new Error(`Google Drive put ${op.file_path} into a folder in the trash twice; trying again later`);
      }
    }

    if (op.operation === "delete") {
      const id = await this.findFileId(op.file_path);
      if (!id) return;
      // What this device never knew at the remote (loeschen-ohne-basis): a
      // file there is another device's, created under this name meanwhile.
      if (op.expectedRemote?.kind === "absent" && await this.holdsFile(id)) throw new RemoteChangedError(op.file_path, "a file this device never saw");
      // A deletion removes only the version this device saw last
      // (Fehlerliste 0.9.0 A1). Drive has no conditional delete: the file is
      // asked right before — the window of one request, as for its uploads.
      const expected = op.expectedRemote?.kind === "marker" ? op.expectedRemote : undefined;
      // A folder's deletion takes everything below it: it goes only while
      // Drive holds no file in it (F44) — another device may have put a note
      // there since this one last looked, and that note decides on its own.
      if (!expected && await this.folderHoldsFiles(id)) throw new RemoteChangedError(op.file_path, "the folder holds files");
      if (expected) {
        const meta = await this.authedFetch("GET", `${DRIVE_API}/files/${id}?fields=id,md5Checksum,modifiedTime,trashed`);
        if (meta.status === 404) {
          this.uncachePath(op.file_path);
          return;
        }
        if (!meta.ok) throw await driveResponseError("metadata lookup", meta);
        const f = (await meta.json()) as DriveFile;
        if (f.trashed) {
          this.uncachePath(op.file_path);
          return;
        }
        if ((f.md5Checksum || f.modifiedTime || f.id) !== expected.marker) throw new RemoteChangedError(op.file_path, "found before the deletion");
      }
      const res = await this.authedFetch("DELETE", `${DRIVE_API}/files/${id}`);
      if (!res.ok && res.status !== 404)
        throw await driveResponseError("file deletion", res);
      this.uncachePath(op.file_path);
      return;
    }

    if (op.operation === "rename" && op.new_path) {
      if (op.new_path.includes(".CONFLICT")) return;
      const id = await this.findFileId(op.file_path);
      // Source gone remotely: NOT a success — the engine re-uploads at the new
      // path, otherwise the file would exist under no remote path at all.
      if (!id) return { renameSourceMissing: true };
      // A move never replaces what lies at its destination (A1) — on Drive it
      // would put a second file of the same name beside it, which Plainva
      // cannot tell apart. Asked right before; not for a change of letter
      // case only, where Drive's case-blind lookup finds the file itself.
      if (!foldsToSameName(op.file_path, op.new_path)) {
        const taken = await this.findFileId(op.new_path);
        if (taken && taken !== id) throw new RemoteChangedError(op.new_path, "the destination exists");
      }
      // A source this device never knew at the remote is another device's
      // (loeschen-ohne-basis): it stays, and the engine uploads this device's
      // file at the new name. A folder only where it holds a file.
      if (op.expectedRemote?.kind === "absent" && (await this.holdsFile(id) || await this.folderHoldsFiles(id))) return { renameSourceMissing: true };
      const from = this.splitPath(op.file_path);
      const to = this.splitPath(op.new_path);
      const params = new URLSearchParams({ fields: "id,md5Checksum,modifiedTime,trashed" });
      const metadata: Record<string, unknown> = {};
      if (from.name !== to.name) metadata.name = to.name;
      if (from.folder !== to.folder) {
        const oldParent = await this.resolveFolderId(from.folder);
        const newParent = await this.resolveFolderId(to.folder);
        params.set("addParents", newParent);
        params.set("removeParents", oldParent);
      }
      const res = await this.authedFetch("PATCH", `${DRIVE_API}/files/${id}?${params.toString()}`, {
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(metadata),
      });
      if (!res.ok && res.status !== 404)
        throw await driveResponseError("file rename", res);
      this.uncachePath(op.file_path);
      if (res.ok) {
        const f = (await res.json()) as DriveFile;
        // In the trash — put there in Drive since this device looked, itself
        // or a folder of it: as after a permanent deletion (the 404 below),
        // the source is missing, and the engine uploads this device's file at
        // the new name, where it is seen (F44). A named limit: where the
        // destination folder was the one put into the trash, the remote's
        // version lies there now, restorable in Drive for 30 days.
        if (f.trashed) {
          this.forgetFolders();
          return { renameSourceMissing: true };
        }
        this.cachePath(op.new_path, f.id);
        return { etag: f.md5Checksum || f.modifiedTime, remoteId: f.id };
      }
      // The PATCH answered 404 (id turned stale between lookup and rename).
      return { renameSourceMissing: true };
    }
  }

  /**
   * Without a cursor: full recursive listing of the app folder, rebuilding the
   * path<->id caches (returns `etagMap`, no `deleted`/`nextCursor`). With a cursor:
   * incremental `changes.list(startPageToken=cursor)`, returning changed files in
   * `etagMap`, removed/trashed files in `deleted`, and the follow-up token in
   * `nextCursor`.
   */
  public async pull(cursor?: string): Promise<PullResult> {
    // A selected folder can disappear between cycles. Validate before touching
    // caches or processing changes; an empty listing must never stand in for a
    // missing root and trigger local deletions.
    if (this.creds.rootFolderId) {
      if (this.rootFolderId) await this.readFolderMetadata(this.creds.rootFolderId);
      else await this.getRootFolderId();
    }
    if (cursor) return this.pullChanges(cursor);
    return this.pullFullListing();
  }

  private async pullFullListing(): Promise<PullResult> {
    // Rebuild the path<->id caches from scratch: entries for files deleted or moved on
    // the remote since the last listing must not linger, or a later push could target a
    // stale id and fail with a 404.
    this.pathToId.clear();
    this.idToPath.clear();
    this.folderToId.clear();
    this.folderIdToPath.clear();
    this.ignoredFolderIds.clear();
    const rootId = await this.getRootFolderId();
    this.cacheFolder("", rootId);
    const etagMap = new Map<string, string>();
    const mtimeMap = new Map<string, number>();
    const idMap = new Map<string, string>();
    // Counters only (finding 2026-09-20): a listing that answers 200 with a
    // fraction of the tree leaves nothing else behind to reason about.
    const walk = { folders: 0, pages: 0, files: 0 };
    const startedAt = Date.now();
    await this.listFolder(rootId, "", etagMap, mtimeMap, idMap, walk);
    // Empty-folder sync (2026-07-17): the walk above cached every remote
    // folder path — report them (minus the vault root "") so the worker can
    // create locally missing EMPTY folders.
    const folders = [...this.folderToId.keys()].filter((p) => p !== "");
    const listing: ListingMetrics = { ...walk, ms: Date.now() - startedAt, rootId: rootId.slice(0, 6) };
    return { etagMap, folders, mtimeMap, idMap, listing };
  }

  /**
   * The full listing of one folder and everything below it (sync throughput,
   * lever A2). The pages of different folders are asked for side by side, up
   * to {@link FOLDER_LISTINGS_IN_FLIGHT} at once — one after the other, a
   * vault of 500 folders took 500 round trips before the first download. The
   * answers are then taken in exactly the order the walk took them before
   * (depth first, each folder's pages in their order): the maps, the path and
   * folder caches and the counters come out the same, entry for entry and in
   * the same order. A failed folder fails the whole listing, as before; no
   * further folder is asked for after a failure.
   */
  private async listFolder(
    folderId: string,
    prefix: string,
    etagMap: Map<string, string>,
    mtimeMap?: Map<string, number>,
    idMap?: Map<string, string>,
    walk?: { folders: number; pages: number; files: number }
  ): Promise<void> {
    const tree = await this.fetchFolderTree(folderId);
    this.takeFolder(tree, prefix, etagMap, mtimeMap, idMap, walk);
  }

  /** Asks for the pages of `rootId` and of every folder below it, several folders at once. */
  private async fetchFolderTree(rootId: string): Promise<ListedFolder> {
    let inFlight = 0;
    const waiting: Array<() => void> = [];
    const failure: { failed: boolean; error?: unknown } = { failed: false };
    const turn = async <T>(ask: () => Promise<T>): Promise<T> => {
      while (inFlight >= FOLDER_LISTINGS_IN_FLIGHT) await new Promise<void>((r) => waiting.push(r));
      if (failure.failed) {
        // Passes the wake on: every folder still waiting gives up as well.
        waiting.shift()?.();
        throw failure.error;
      }
      inFlight++;
      try {
        return await ask();
      } catch (error) {
        if (!failure.failed) { failure.failed = true; failure.error = error; }
        throw error;
      } finally {
        inFlight--;
        waiting.shift()?.();
      }
    };
    const fetchNode = async (folderId: string): Promise<ListedFolder> => {
      const { files, pages } = await turn(() => this.fetchFolderPages(folderId));
      const node: ListedFolder = { files, pages, children: new Map() };
      const below = files.flatMap((f, i) => (f.mimeType === FOLDER_MIME && !isInternalFolderName(f.name) ? [{ f, i }] : []));
      const settled = await Promise.allSettled(below.map(({ f, i }) => fetchNode(f.id).then((child) => { node.children.set(i, child); })));
      const rejected = settled.find((r): r is PromiseRejectedResult => r.status === "rejected");
      if (rejected) throw rejected.reason;
      return node;
    };
    try {
      return await fetchNode(rootId);
    } catch (error) {
      // The failure reported is the first answer that failed.
      throw failure.failed ? failure.error : error;
    }
  }

  /** Every page of one folder, in order. */
  private async fetchFolderPages(folderId: string): Promise<{ files: DriveFile[]; pages: number }> {
    const files: DriveFile[] = [];
    let pages = 0;
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `${driveQueryString(folderId)} in parents and trashed=false`,
        fields: "nextPageToken,files(id,name,md5Checksum,modifiedTime,mimeType)",
        pageSize: "1000",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const res = await this.authedFetch("GET", `${DRIVE_API}/files?${params.toString()}`);
      if (!res.ok) throw await driveResponseError("folder listing", res);
      const json = (await res.json()) as { files: DriveFile[]; nextPageToken?: string };
      pages++;
      for (const f of json.files || []) files.push(f);
      pageToken = json.nextPageToken;
    } while (pageToken);
    return { files, pages };
  }

  /** Takes a listed folder into the maps and caches, in the walk's order. */
  private takeFolder(
    node: ListedFolder,
    prefix: string,
    etagMap: Map<string, string>,
    mtimeMap?: Map<string, number>,
    idMap?: Map<string, string>,
    walk?: { folders: number; pages: number; files: number }
  ): void {
    if (walk) { walk.folders++; walk.pages += node.pages; }
    node.files.forEach((f, i) => {
      const path = prefix ? `${prefix}/${f.name}` : f.name;
      if (f.mimeType === FOLDER_MIME) {
        // Never walk device-local/VCS trees (.plainva backups, .git, …): they are not
        // vault content and only slow the listing down. See INTERNAL_FOLDER_NAMES.
        if (isInternalFolderName(f.name)) {
          this.ignoredFolderIds.add(f.id);
          return;
        }
        this.cacheFolder(path, f.id);
        this.takeFolder(node.children.get(i)!, path, etagMap, mtimeMap, idMap, walk);
      } else if (isGoogleNative(f.mimeType)) {
        // Google-native files (Docs/Sheets/Slides/...) have no binary content and
        // cannot be downloaded with alt=media (they return 403). They are not vault
        // content, so skip them entirely.
        return;
      } else if (!path.includes(".CONFLICT")) {
        if (walk) walk.files++;
        this.cachePath(path, f.id);
        idMap?.set(path, f.id);
        etagMap.set(path, f.md5Checksum || f.modifiedTime || f.id);
        if (mtimeMap && f.modifiedTime) {
          const t = Date.parse(f.modifiedTime);
          if (!Number.isNaN(t)) mtimeMap.set(path, t);
        }
      }
    });
  }

  private async pullChanges(cursor: string): Promise<PullResult> {
    const etagMap = new Map<string, string>();
    const mtimeMap = new Map<string, number>();
    const idMap = new Map<string, string>();
    const deleted: string[] = [];
    // Empty-folder sync (2026-07-17): folders the cursor pull registers as
    // brand-new are reported so the worker creates them locally right away
    // (instead of waiting for the periodic full listing).
    const newFolders: string[] = [];
    let pageToken: string | undefined = cursor;
    let nextCursor = cursor;
    let needsFullListing = false;

    do {
      const params = new URLSearchParams({
        pageToken: pageToken as string,
        fields:
          "newStartPageToken,nextPageToken,changes(fileId,removed,file(id,name,md5Checksum,modifiedTime,mimeType,trashed,parents))",
      });
      const res = await this.authedFetch("GET", `${DRIVE_API}/changes?${params.toString()}`);
      if (!res.ok) throw await driveResponseError("changes listing", res);
      const json = (await res.json()) as {
        changes?: { fileId: string; removed?: boolean; file?: DriveFile }[];
        nextPageToken?: string;
        newStartPageToken?: string;
      };

      for (const ch of json.changes || []) {
        const known = this.idToPath.get(ch.fileId);
        const gone = ch.removed || ch.file?.trashed;
        if (gone) {
          if (known) {
            deleted.push(known);
            this.uncachePath(known);
          } else if (this.folderIdToPath.has(ch.fileId)) {
            // A known FOLDER vanished: Drive emits no individual change entries
            // for its (implicitly trashed) children, so only a full listing's
            // missing-from-listing mirror can propagate those deletions.
            needsFullListing = true;
          }
          this.ignoredFolderIds.delete(ch.fileId);
          continue;
        }
        const f = ch.file;
        if (!f) continue;

        if (f.mimeType === FOLDER_MIME) {
          if (this.ignoredFolderIds.has(ch.fileId)) continue;
          if (isInternalFolderName(f.name)) {
            this.ignoredFolderIds.add(ch.fileId);
            continue;
          }
          const parentId = f.parents?.[0];
          if (parentId && this.ignoredFolderIds.has(parentId)) {
            // New folder inside an internal tree (.plainva/…): ignore the whole subtree.
            this.ignoredFolderIds.add(ch.fileId);
            continue;
          }
          const knownFolderPath = this.folderIdToPath.get(ch.fileId);
          const parentPath = parentId !== undefined ? this.folderIdToPath.get(parentId) : undefined;
          if (knownFolderPath !== undefined) {
            // A KNOWN folder changed. A rename/move silently invalidates every
            // cached child path — resolvable only by a full listing.
            const expected =
              parentPath !== undefined ? (parentPath ? `${parentPath}/${f.name}` : f.name) : undefined;
            if (expected !== undefined && expected !== knownFolderPath) needsFullListing = true;
          } else if (parentPath !== undefined) {
            // Brand-new folder in a known parent: register it so files created
            // inside it (their changes follow chronologically) resolve below,
            // and report it so it appears locally even while still empty.
            const newFolderPath = parentPath ? `${parentPath}/${f.name}` : f.name;
            this.cacheFolder(newFolderPath, ch.fileId);
            newFolders.push(newFolderPath);
          } else {
            // New folder under an unknown parent (created together with its
            // parent in one go, or outside our cached tree): full listing.
            needsFullListing = true;
          }
          continue;
        }

        if (isGoogleNative(f.mimeType)) continue;

        let path = known;
        if (path !== undefined) {
          // Known file: keep the established path for reconcile, but detect a
          // remote rename/move (name/parent no longer matching) — the content
          // would otherwise keep landing under the stale local path until the
          // periodic full listing.
          const parentId = f.parents?.[0];
          const parentPath = parentId !== undefined ? this.folderIdToPath.get(parentId) : undefined;
          if (parentPath !== undefined) {
            const expected = parentPath ? `${parentPath}/${f.name}` : f.name;
            if (expected !== path) needsFullListing = true;
          }
        } else {
          // Brand-new file: resolve its path via the parent folder (2026-07-16).
          // Before this, new remote files were dropped here and stayed invisible
          // until the next full listing — on mobile effectively until app resume.
          const parentId = f.parents?.[0];
          if (parentId && this.ignoredFolderIds.has(parentId)) continue;
          const parentPath = parentId !== undefined ? this.folderIdToPath.get(parentId) : undefined;
          if (parentPath === undefined) {
            needsFullListing = true;
            continue;
          }
          path = parentPath ? `${parentPath}/${f.name}` : f.name;
          this.cachePath(path, ch.fileId);
        }

        if (path && !path.includes(".CONFLICT")) {
          etagMap.set(path, f.md5Checksum || f.modifiedTime || f.id);
          idMap.set(path, ch.fileId);
          const t = f.modifiedTime ? Date.parse(f.modifiedTime) : Number.NaN;
          if (!Number.isNaN(t)) mtimeMap.set(path, t);
        }
      }

      pageToken = json.nextPageToken;
      if (json.newStartPageToken) nextCursor = json.newStartPageToken;
    } while (pageToken);

    return {
      etagMap,
      mtimeMap,
      idMap,
      deleted,
      nextCursor,
      needsFullListing: needsFullListing || undefined,
      folders: newFolders.length > 0 ? newFolders : undefined,
    };
  }

  /**
   * Does this one file still exist — asked of the OBJECT, not of a search
   * (finding 2026-09-20). `files.get` by id reads the file's own metadata; the
   * listing and every lookup by name go through Drive's search, and on that day
   * both answered 200 with a fraction of the tree. So only the id gives a
   * negative answer worth acting on: 404 or `trashed` is `absent`. Without an
   * id a name lookup can still prove presence, but "not found" stays `unknown`.
   */
  public async probeExists(probe: RemoteProbe): Promise<RemotePresence> {
    if (probe.path.includes(".CONFLICT")) return "unknown";
    if (probe.remoteId) {
      const res = await this.authedFetch("GET", `${DRIVE_API}/files/${encodeURIComponent(probe.remoteId)}?fields=id,trashed`);
      if (res.status === 404) {
        discardResponse(res);
        return "absent";
      }
      if (!res.ok) throw await driveResponseError("existence probe", res);
      const f = (await res.json()) as { id?: string; trashed?: boolean };
      return f.trashed ? "absent" : "present";
    }
    try {
      return (await this.findFileId(probe.path)) ? "present" : "unknown";
    } catch (e) {
      // "Several files of that name" is a finding of its own, not an absence.
      if (e instanceof SyncProviderError) throw e;
      return "unknown";
    }
  }

  /**
   * The id of the one file of this exact name, or null. "Several files of that
   * name" and every failure are null as well: the name search proves presence
   * and nothing else (finding 2026-09-20).
   */
  public async lookupRemoteId(filePath: string): Promise<string | null> {
    if (filePath.includes(".CONFLICT")) return null;
    try {
      return await this.findFileId(filePath);
    } catch {
      return null;
    }
  }

  public async download(filePath: string): Promise<Uint8Array | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const id = await this.findFileId(filePath);
    if (!id) return null;
    const res = await this.authedFetch("GET", `${DRIVE_API}/files/${id}?alt=media`);
    if (res.status === 404) return null;
    if (!res.ok) {
      // A file whose bytes Drive will never hand out (flagged as abusive, or
      // without downloadable content) is skipped and named, never retried
      // into a stuck vault (device finding 2026-10-27).
      const failure = await driveFailure(res);
      if (res.status === 403 && /cannotDownloadAbusiveFile|fileNotDownloadable|cannotDownloadFile/.test(failure.detail)) {
        throw new UnsyncableFileError(filePath, failure.detail);
      }
      throw await driveResponseError("download", res);
    }
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  /**
   * Current remote change marker for a path (md5, falling back to modifiedTime), or null
   * if it no longer exists remotely. One lightweight metadata GET; used by the engine's
   * optimistic-concurrency guard right before a push (3b). The etag semantics match
   * `pull`/`push` (md5Checksum || modifiedTime).
   */
  public async remoteEtag(filePath: string): Promise<string | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const id = await this.findFileId(filePath);
    if (!id) return null;
    const res = await this.authedFetch("GET", `${DRIVE_API}/files/${id}?fields=md5Checksum,modifiedTime,trashed`);
    if (res.status === 404) return null;
    if (!res.ok) throw await driveResponseError("metadata lookup", res);
    const f = (await res.json()) as DriveFile;
    if (f.trashed) {
      this.uncachePath(filePath);
      return null;
    }
    return f.md5Checksum || f.modifiedTime || null;
  }

  /**
   * Metadata of one path without its bytes (C31): the same lookup as
   * `remoteEtag`, plus `size`. The marker keeps the listing's semantics
   * (md5Checksum || modifiedTime || id).
   */
  public async stat(filePath: string): Promise<RemoteStat | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const id = await this.findFileId(filePath);
    if (!id) return null;
    const res = await this.authedFetch("GET", `${DRIVE_API}/files/${id}?fields=id,md5Checksum,modifiedTime,size,trashed`);
    if (res.status === 404) return null;
    if (!res.ok) throw await driveResponseError("metadata lookup", res);
    const f = (await res.json()) as DriveFile;
    if (f.trashed) {
      this.uncachePath(filePath);
      return null;
    }
    const size = Number(f.size ?? "");
    const modifiedAt = f.modifiedTime ? Date.parse(f.modifiedTime) : Number.NaN;
    return {
      etag: f.md5Checksum || f.modifiedTime || f.id,
      size: Number.isFinite(size) && size >= 0 ? size : 0,
      ...(Number.isNaN(modifiedAt) ? {} : { modifiedAt }),
    };
  }

  /** Initial cursor for incremental change detection (Drive `changes.getStartPageToken`). */
  public async getStartCursor(): Promise<string> {
    const res = await this.authedFetch("GET", `${DRIVE_API}/changes/startPageToken`);
    if (!res.ok)
      throw await driveResponseError("start-page-token lookup", res);
    const json = (await res.json()) as { startPageToken: string };
    return json.startPageToken;
  }
}
