import { syncHttpError, SyncRootMissingError } from "./errorKind.js";
import { fetchWithTransferTimeout, discardResponse } from "./transferTimeout.js";
import { ISyncTarget, RemoteStat, SyncOperation, PushResult, PullResult, SyncContentRef, SyncUploader, RemoteProbe, RemotePresence, RemoteChangedError, type ExpectedRemote } from "./ISyncTarget.js";
import { ConditionalWrites, foldsToSameName } from "./conditionalWrite.js";
import type { FetchFn } from "./WebDavSyncTarget.js";
import { fetchWithRetry } from "./httpRetry.js";
import { rateBrakeFor, type RateBrake } from "./rateBrake.js";
import { streamUpload } from "./streamUpload.js";
import { refreshDropboxAccessToken } from "./DropboxAuth.js";
import { trimEndChars } from "../textScan.js";
import { dropboxRootPath } from "./targetIdentities.js";
export { dropboxRootPath, dropboxFolderIdentity } from "./targetIdentities.js";

/**
 * Dropbox credentials. Public client (PKCE, no secret); Full-Dropbox access — an
 * app-folder-scoped app would miss existing vaults elsewhere in the tree (the same
 * lesson as Google's drive.file, phase-0 spike).
 */
export interface DropboxCredentials {
  appKey: string;
  refreshToken: string;
  accessToken?: string;
  /** Absolute Dropbox folder the vault lives in, e.g. "/Plainva" (default). */
  rootPath?: string;
}

const API = "https://api.dropboxapi.com/2";
const CONTENT = "https://content.dropboxapi.com/2";


/** files/upload hard limit is 150 MB; larger bodies go through an upload session. */
const SIMPLE_UPLOAD_LIMIT = 150 * 1024 * 1024;
const UPLOAD_CHUNK = 32 * 1024 * 1024;

/** Dropbox `WriteMode`: replace, create only, or replace only this revision. */
type DropboxWriteMode = "overwrite" | "add" | { ".tag": "update"; update: string };

interface DropboxEntry {
  ".tag": "file" | "folder" | "deleted";
  name: string;
  path_display?: string;
  path_lower?: string;
  content_hash?: string;
  rev?: string;
  id?: string;
  size?: number;
  server_modified?: string;
  /** The modification time the uploading client gave the file (Dropbox's own clients: the file's). */
  client_modified?: string;
}

/**
 * JSON for the Dropbox-API-Arg HTTP header must be HTTP-header-safe: all
 * non-ASCII (and DEL, 0x7f) characters escaped as \uXXXX.
 */
/**
 * `client_modified` of an upload: when the file was edited (`SyncOperation.
 * localModifiedAt`), in the whole-second UTC form Dropbox accepts. Absent
 * without a time — Dropbox then records the upload's.
 */
function clientModified(ms: number | undefined): { client_modified?: string } {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return {};
  return { client_modified: new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z") };
}

export function httpHeaderSafeJson(value: unknown): string {
  let out = "";
  for (const ch of JSON.stringify(value)) {
    const code = ch.charCodeAt(0);
    out += code >= 0x7f ? "\\u" + code.toString(16).padStart(4, "0") : ch;
  }
  return out;
}

/**
 * Dropbox implementation of {@link ISyncTarget} (sync-provider plan 2026-07-04, P6).
 * Path-addressed; `pull()` without a cursor is a full recursive `files/list_folder`
 * (+continue) sweep — the worker's model. With a cursor it is an incremental
 * `files/list_folder/continue` delta (only changes since the cursor, deletions as
 * `deleted` entries), so the worker does one cheap call per cycle (2026-07-09). The
 * change marker is `content_hash` (content-stable: a rename doesn't change it, an edit
 * does), falling back to `rev`.
 *
 * Folder semantics are native: move_v2/delete_v2 are recursive, and uploads create
 * missing parent folders implicitly — no MKCOL-style dance needed. Non-downloadable
 * entries (Dropbox Paper etc.) are excluded from listings.
 *
 * NATIVE VERIFICATION: request shapes are unit-tested against an injected fake
 * fetch; the real OAuth + file roundtrip is maintainer-verified (M-B in the plan).
 */
export class DropboxSyncTarget implements ISyncTarget {
  private fetchFn: FetchFn;
  /** The service account's brake for throttling answers (lever A4, rateBrake.ts). */
  private readonly brake: RateBrake;
  /** Set once an uploader is injected (issue #48). */
  public acceptsContentRef = false;
  /** A move of a missing source answers `renameSourceMissing` (`ISyncTarget.movesReportMissingSource`). */
  public readonly movesReportMissingSource = true;
  private accessToken?: string;

  /** Fired after a successful token refresh (persistence hook, rotation-safe). */
  public onTokensRefreshed?: (accessToken: string, refreshToken?: string, expiresInSec?: number) => void | Promise<void>;

  private readonly simpleUploadLimit: number;
  private readonly uploadChunk: number;

  constructor(
    private creds: DropboxCredentials,
    fetchFn?: FetchFn,
    private readonly timeoutMs: number = 30000,
    /** Test-only override of the upload thresholds (production uses the API limits). */
    limits?: { simpleUpload?: number; chunk?: number },
    /** Streams a file straight from disk (issue #48); without it every write
     *  takes the buffer path, as before. */
    private readonly uploader?: SyncUploader
  ) {
    this.acceptsContentRef = Boolean(uploader);
    // One brake per app key (lever A4).
    this.brake = rateBrakeFor(`dropbox:${creds.appKey}`);
    this.simpleUploadLimit = limits?.simpleUpload ?? SIMPLE_UPLOAD_LIMIT;
    this.uploadChunk = limits?.chunk ?? UPLOAD_CHUNK;
    this.accessToken = creds.accessToken;
    this.fetchFn =
      fetchFn ||
      (typeof fetch !== "undefined"
        ? fetch
        : ((() => {
            throw new Error("No fetch available");
          }) as any));
  }

  /**
   * Fired once when the vault's ROOT folder had to be created rather than
   * found — see the note on the same hook in DriveSyncTarget.
   */
  public onRootFolderCreated?: (name: string) => void;

  /**
   * False once the vault has synced files before: a root that cannot be found
   * is then an error with a way out, never a reason to create an empty
   * replacement and compare every known file against it (finding 2026-09-20).
   */
  public allowRootCreation = true;

  private announcedRootCreated = false;

  private get rootPath(): string {
    return dropboxRootPath(this.creds.rootPath);
  }

  private dropboxPath(relPath: string): string {
    const normalized = relPath.replace(/\\/g, "/").replace(/^\/+/, "");
    return normalized ? `${this.rootPath}/${normalized}` : this.rootPath;
  }

  /** path_display of an entry -> vault-relative path (case-robust via path_lower). */
  private relPathFor(entry: DropboxEntry): string | null {
    const lower = entry.path_lower;
    const display = entry.path_display;
    if (!lower || !display) return null;
    const rootLower = this.rootPath.toLowerCase();
    if (!lower.startsWith(`${rootLower}/`)) return null;
    return display.substring(this.rootPath.length + 1);
  }

  private async request(method: string, url: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetchWithTransferTimeout(this.fetchFn, url, { ...init, method }, this.timeoutMs);
    } catch (err) {
      const reason = err instanceof Error ? (err.message || String(err)) : String(err);
      console.error(`[Dropbox] ${method} ${url} failed: ${reason}`);
      throw err instanceof Error ? err : new Error(reason);
    }
  }

  /**
   * Single-flight guard (P3.1). CRITICAL for Dropbox: the refresh token
   * ROTATES — two concurrent refreshes race for the one valid token, and the
   * loser can invalidate the winner's replacement.
   */
  private refreshInFlight: Promise<void> | null = null;

  private refreshAccessToken(): Promise<void> {
    if (this.refreshInFlight) return this.refreshInFlight;
    this.refreshInFlight = this.doRefreshAccessToken().finally(() => {
      this.refreshInFlight = null;
    });
    return this.refreshInFlight;
  }

  private pendingRefresh: Awaited<ReturnType<typeof refreshDropboxAccessToken>> | null = null;

  private async doRefreshAccessToken(): Promise<void> {
    const result = this.pendingRefresh ?? await refreshDropboxAccessToken(
      { appKey: this.creds.appKey, refreshToken: this.creds.refreshToken },
      this.fetchFn
    );
    this.pendingRefresh = result;
    this.accessToken = undefined;
    if (result.refreshToken) {
      this.creds.refreshToken = result.refreshToken;
    }
    if (this.onTokensRefreshed) {
      // Awaited (P3.1b): a ROTATED refresh token that fails to persist locks
      // the next app start out of sync — surface that as a cycle error now.
      await this.onTokensRefreshed(result.accessToken, result.refreshToken, result.expiresIn);
    }
    this.accessToken = result.accessToken;
    this.pendingRefresh = null;
  }

  /** Every Dropbox call is a POST — classify read vs. write by endpoint path. */
  private static readonly READ_ENDPOINTS = [
    "files/list_folder",
    "files/get_latest_cursor",
    "files/download",
    "files/get_metadata",
  ];

  private async authedFetch(
    url: string,
    init: RequestInit,
    isRetry = false,
    /** Stream this byte range from disk instead of sending `init.body` (issue #48). */
    stream?: { ref: SyncContentRef; offset: number; length: number }
  ): Promise<Response> {
    if (!this.accessToken) {
      await this.refreshAccessToken();
    }
    const headers = {
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `Bearer ${this.accessToken}`,
    };
    const kind = DropboxSyncTarget.READ_ENDPOINTS.some((p) => url.includes(`/${p}`)) ? "read" : "write";
    // Rate-limit handling (P3.2): Dropbox throttles with 429 + Retry-After.
    const res = stream && this.uploader
      ? await streamUpload(this.uploader, {
          ref: stream.ref,
          url,
          method: "POST",
          headers,
          offset: stream.offset,
          length: stream.length,
        }, { brake: this.brake, signal: init.signal })
      : await fetchWithRetry(() => this.request("POST", url, { ...init, headers }), kind, { brake: this.brake, signal: init.signal });
    if (res.status === 401 && !isRetry) {
      discardResponse(res);
      await this.refreshAccessToken();
      return this.authedFetch(url, init, true, stream);
    }
    return res;
  }

  /** RPC endpoint (api.dropboxapi.com): JSON in, JSON out. */
  /**
   * True when `path` is a folder on Dropbox with a file anywhere below it —
   * any file, conflict copies included, which the sync's listing leaves out.
   */
  private async folderHoldsFiles(path: string): Promise<boolean> {
    let res = await this.rpc("files/list_folder", { path: this.dropboxPath(path), recursive: true, include_deleted: false });
    for (;;) {
      if (res.status === 409) {
        // path/not_found, path/not_folder: no folder there, nothing below.
        const summary = await this.errorSummary(res);
        if (summary.includes("not_found") || summary.includes("not_folder")) return false;
        throw new Error(`Dropbox folder listing failed: ${summary || "409"}`);
      }
      if (!res.ok) throw syncHttpError(`Dropbox folder listing failed: ${res.status} ${res.statusText}`, res);
      const json = (await res.json()) as { entries: DropboxEntry[]; cursor: string; has_more: boolean };
      if ((json.entries ?? []).some((entry) => entry[".tag"] === "file")) return true;
      if (!json.has_more) return false;
      res = await this.rpc("files/list_folder/continue", { cursor: json.cursor });
    }
  }

  private async rpc(path: string, body: unknown): Promise<Response> {
    return this.authedFetch(`${API}/${path}`, {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  /**
   * Child folder names one level below `path` ("" or "/" = Dropbox root) —
   * picker support (2026-07-06). Deliberately independent of `rootPath` (the
   * picker chooses that setting). Non-recursive list_folder + continue.
   */
  public async listFolders(path: string): Promise<string[]> {
    const clean = trimEndChars(path.replace(/\\/g, "/"), "/");
    // Dropbox addresses the root as "" (an empty path), never "/".
    const dbxPath = !clean || clean === "/" ? "" : clean.startsWith("/") ? clean : `/${clean}`;
    const names: string[] = [];
    let res = await this.rpc("files/list_folder", {
      path: dbxPath,
      recursive: false,
      include_deleted: false,
      include_non_downloadable_files: false,
    });
    for (;;) {
      if (!res.ok) throw syncHttpError(`Dropbox folder listing failed: ${res.status} ${res.statusText}`, res);
      const json = (await res.json()) as { entries: DropboxEntry[]; cursor: string; has_more: boolean };
      for (const entry of json.entries || []) {
        if (entry[".tag"] === "folder") names.push(entry.name);
      }
      if (!json.has_more) break;
      res = await this.rpc("files/list_folder/continue", { cursor: json.cursor });
    }
    return names.sort((a, b) => a.localeCompare(b));
  }

  /**
   * Creates the folder at `path` (Dropbox-root-relative) — picker "new folder"
   * support (2026-07-13). Same coordinate system as listFolders; a 409
   * (path/conflict = already exists) is success.
   */
  public async createFolder(path: string): Promise<void> {
    const clean = trimEndChars(path.replace(/\\/g, "/"), "/");
    const dbxPath = !clean || clean === "/" ? "" : clean.startsWith("/") ? clean : `/${clean}`;
    if (!dbxPath) return; // the Dropbox root always exists
    const res = await this.rpc("files/create_folder_v2", { path: dbxPath, autorename: false });
    if (!res.ok && res.status !== 409) {
      throw syncHttpError(`Dropbox folder create failed: ${res.status} ${res.statusText}`, res);
    }
  }

  /**
   * Creates the folder at a VAULT-RELATIVE `path` inside the vault's root
   * folder — the sync's own coordinate system (issue #112). Dropbox creates
   * missing parents itself; a 409 (path/conflict = already exists) is success.
   */
  public async createVaultFolder(path: string): Promise<void> {
    const rel = trimEndChars(path.replace(/\\/g, "/").replace(/^\/+/, ""), "/");
    const res = await this.rpc("files/create_folder_v2", { path: this.dropboxPath(rel), autorename: false });
    if (!res.ok && res.status !== 409) {
      throw syncHttpError(`Dropbox folder create failed: ${res.status} ${res.statusText}`, res);
    }
  }

  /** Content endpoint (content.dropboxapi.com): args in the Dropbox-API-Arg header. */
  private async contentCall(
    path: string,
    arg: unknown,
    body?: Uint8Array,
    stream?: { ref: SyncContentRef; offset: number; length: number }
  ): Promise<Response> {
    return this.authedFetch(
      `${CONTENT}/${path}`,
      {
        headers: {
          "Dropbox-API-Arg": httpHeaderSafeJson(arg),
          "Content-Type": "application/octet-stream",
        },
        body: body ? ((body as unknown) as BodyInit) : undefined,
      },
      false,
      stream
    );
  }

  /** Best-effort error_summary from a Dropbox 409 (logical error) response. */
  private async errorSummary(res: Response): Promise<string> {
    try {
      const json = (await res.json()) as { error_summary?: string };
      return json.error_summary ?? "";
    } catch {
      return "";
    }
  }

  private fileEtag(entry: DropboxEntry): string {
    return entry.content_hash || entry.rev || entry.id || "";
  }

  /**
   * When the file last changed (epoch ms) — the time its client gave it, else
   * the time Dropbox got it. What the index shows as "edited" for a file this
   * device only downloaded.
   */
  private fileModifiedAt(entry: DropboxEntry): number | undefined {
    for (const value of [entry.client_modified, entry.server_modified]) {
      const t = value ? Date.parse(value) : Number.NaN;
      if (!Number.isNaN(t)) return t;
    }
    return undefined;
  }

  /**
   * A change cursor representing "now" for the vault root (`files/list_folder/get_latest_cursor`
   * returns a cursor without enumerating anything). The worker seeds this right before a
   * full listing and then passes it to `pull(cursor)`. On first connect the root may not
   * exist yet — this throws, the worker stays on the full listing (which creates the root),
   * and the next cycle seeds successfully.
   */
  public async getStartCursor(): Promise<string> {
    const res = await this.rpc("files/list_folder/get_latest_cursor", {
      path: this.rootPath,
      recursive: true,
      include_deleted: false,
      include_non_downloadable_files: false,
    });
    if (!res.ok) {
      const summary = await this.errorSummary(res);
      throw new Error(`Dropbox get_latest_cursor failed: ${summary || res.status}`);
    }
    const json = (await res.json()) as { cursor: string };
    return json.cursor;
  }

  /**
   * Incremental delta: only entries changed since `cursor` (deletions arrive as `deleted`
   * entries). A 409 means the cursor was reset/expired — surfaced as an error so the worker
   * drops it and re-syncs via a full listing next cycle (self-heal).
   */
  private async pullDelta(cursor: string): Promise<PullResult> {
    const etagMap = new Map<string, string>();
    const mtimeMap = new Map<string, number>();
    const deleted: string[] = [];
    let currentCursor = cursor;
    for (;;) {
      const res = await this.rpc("files/list_folder/continue", { cursor: currentCursor });
      if (!res.ok) {
        const summary = await this.errorSummary(res);
        throw new Error(`Dropbox list_folder/continue failed: ${summary || res.status}`);
      }
      const json = (await res.json()) as { entries: DropboxEntry[]; cursor: string; has_more: boolean };
      for (const entry of json.entries || []) {
        const rel = this.relPathFor(entry);
        if (!rel || rel.includes(".CONFLICT")) continue;
        if (entry[".tag"] === "deleted") deleted.push(rel);
        else if (entry[".tag"] === "file") {
          etagMap.set(rel, this.fileEtag(entry));
          const modifiedAt = this.fileModifiedAt(entry);
          if (modifiedAt !== undefined) mtimeMap.set(rel, modifiedAt);
        }
        // folder entries are ignored
      }
      currentCursor = json.cursor;
      if (!json.has_more) return { etagMap, deleted, nextCursor: currentCursor, mtimeMap };
    }
  }

  public async pull(cursor?: string): Promise<PullResult> {
    if (cursor) return this.pullDelta(cursor);
    const etagMap = new Map<string, string>();
    const mtimeMap = new Map<string, number>();

    let res = await this.rpc("files/list_folder", {
      path: this.rootPath,
      recursive: true,
      include_deleted: false,
      include_non_downloadable_files: false,
    });

    if (res.status === 409) {
      const summary = await this.errorSummary(res);
      if (summary.includes("not_found")) {
        if (!this.allowRootCreation) throw new SyncRootMissingError(this.rootPath, "Dropbox");
        // First connect: the vault root doesn't exist yet — create it, report empty.
        const create = await this.rpc("files/create_folder_v2", { path: this.rootPath, autorename: false });
        if (!create.ok && create.status !== 409) {
          throw syncHttpError(`Dropbox create root failed: ${create.status} ${create.statusText}`, create);
        }
        // Said out loud: for a reconnected vault this fresh, empty folder is
        // not the one the person meant, and their real one sits untouched.
        if (create.ok && !this.announcedRootCreated) {
          this.announcedRootCreated = true;
          this.onRootFolderCreated?.(this.rootPath);
        }
        return { etagMap };
      }
      throw new Error(`Dropbox list failed: ${summary || "409"}`);
    }

    // Empty-folder sync (2026-07-17): folder entries of the recursive listing
    // are reported so the worker can create locally missing (possibly empty)
    // folders.
    const folders: string[] = [];
    const startedAt = Date.now();
    let pages = 0;
    for (;;) {
      if (!res.ok) throw syncHttpError(`Dropbox list failed: ${res.status} ${res.statusText}`, res);
      const json = (await res.json()) as { entries: DropboxEntry[]; cursor: string; has_more: boolean };
      pages++;
      for (const entry of json.entries || []) {
        if (entry[".tag"] === "folder") {
          const rel = this.relPathFor(entry);
          if (rel && !rel.includes(".CONFLICT")) folders.push(rel);
          continue;
        }
        if (entry[".tag"] !== "file") continue;
        const rel = this.relPathFor(entry);
        if (!rel || rel.includes(".CONFLICT")) continue;
        etagMap.set(rel, this.fileEtag(entry));
        const modifiedAt = this.fileModifiedAt(entry);
        if (modifiedAt !== undefined) mtimeMap.set(rel, modifiedAt);
      }
      if (!json.has_more) break;
      res = await this.rpc("files/list_folder/continue", { cursor: json.cursor });
    }

    console.log(`[Dropbox] list ${this.rootPath} -> ${etagMap.size} file(s), ${folders.length} folder(s)`);
    return { etagMap, folders, mtimeMap, listing: { folders: folders.length + 1, pages, files: etagMap.size, ms: Date.now() - startedAt } };
  }

  /** One `files/get_metadata` (C31); marker as in `pull` (`fileEtag`). */
  public async stat(filePath: string): Promise<RemoteStat | null> {
    const entry = await this.statEntry(filePath);
    return entry ? this.statOf(entry) : null;
  }

  /** The file's metadata as Dropbox answers it, or null (no file, a folder, a conflict copy). */
  private async statEntry(filePath: string): Promise<DropboxEntry | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const res = await this.rpc("files/get_metadata", { path: this.dropboxPath(filePath) });
    if (res.status === 409) {
      const summary = await this.errorSummary(res);
      if (summary.includes("not_found")) return null;
      throw new Error(`Dropbox metadata lookup failed: ${summary || "409"}`);
    }
    if (!res.ok) throw syncHttpError(`Dropbox metadata lookup failed: ${res.status} ${res.statusText}`, res);
    const entry = (await res.json()) as DropboxEntry;
    return entry[".tag"] === "file" ? entry : null;
  }

  private statOf(entry: DropboxEntry): RemoteStat {
    const modifiedAt = entry.server_modified ? Date.parse(entry.server_modified) : Number.NaN;
    return {
      etag: this.fileEtag(entry),
      size: typeof entry.size === "number" && entry.size >= 0 ? entry.size : 0,
      ...(Number.isNaN(modifiedAt) ? {} : { modifiedAt }),
    };
  }

  /**
   * Path-addressed store: the metadata call reads the object itself, so both
   * answers are definitive (the worker asks before it deletes a local file on
   * the word of a listing — finding 2026-09-20).
   */
  public async probeExists(probe: RemoteProbe): Promise<RemotePresence> {
    return (await this.stat(probe.path)) ? "present" : "absent";
  }

  public async download(filePath: string): Promise<Uint8Array | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const res = await this.contentCall("files/download", { path: this.dropboxPath(filePath) });
    if (res.status === 409) {
      const summary = await this.errorSummary(res);
      if (summary.includes("not_found")) return null;
      throw new Error(`Dropbox download failed: ${summary || "409"}`);
    }
    if (!res.ok) throw syncHttpError(`Dropbox download failed: ${res.status} ${res.statusText}`, res);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  /**
   * Large upload via an upload session: start -> append_v2* -> finish (with commit).
   *
   * With a `ref` every chunk is streamed straight from disk by byte range, so a
   * large attachment never exists in memory (issue #48); the session protocol
   * is identical either way.
   */
  /** Whether Dropbox evaluates the write modes below; see `ConditionalWrites`. */
  private readonly conditions = new ConditionalWrites("Dropbox");

  /**
   * The write mode of an upload that expects `expected` (Sammelplan
   * § 3.103). The marker of the listing is the `content_hash`; Dropbox makes a
   * write conditional on the `rev`. So the file is asked first, its
   * `content_hash` compared with the merge base, and the upload commits with
   * `update` on the `rev` of that very answer — whatever changes the file
   * after the question, Dropbox refuses the commit. "No file" is `add`.
   */
  private async modeFor(filePath: string, expected: ExpectedRemote): Promise<DropboxWriteMode> {
    if (expected.kind === "absent") {
      if (this.conditions.conditionsHold) return "add";
      await this.conditions.askFirst(filePath, expected, () => this.stat(filePath));
      return "overwrite";
    }
    const entry = await this.statEntry(filePath);
    if (!ConditionalWrites.holds(expected, entry ? this.statOf(entry) : null)) throw new RemoteChangedError(filePath, "found before the upload");
    return this.conditions.conditionsHold && entry?.rev ? { ".tag": "update", update: entry.rev } : "overwrite";
  }

  /**
   * Dropbox refused the write mode `tried` (`path/conflict`). Throws
   * `RemoteChangedError` when the content really moved. Answers the mode for
   * one more attempt: `update` on the new `rev` where only the revision moved,
   * `overwrite` where Dropbox did not evaluate the mode as meant.
   */
  private async afterRefusal(filePath: string, expected: ExpectedRemote, tried: DropboxWriteMode, answer: string): Promise<DropboxWriteMode> {
    if (typeof tried === "object" && expected.kind === "marker") {
      const entry = await this.statEntry(filePath);
      if (!ConditionalWrites.holds(expected, entry ? this.statOf(entry) : null)) throw new RemoteChangedError(filePath, answer);
      if (entry?.rev && entry.rev !== tried.update) return { ".tag": "update", update: entry.rev };
    }
    await this.conditions.refused(filePath, expected, () => this.stat(filePath), answer);
    return "overwrite";
  }

  /**
   * The `error_summary` of a refused write mode — 409 `path/conflict/file`:
   * another file holds the path — or null for any other answer. A folder at
   * the path (`path/conflict/folder`) is no refusal of the mode; the upload
   * fails as it always did.
   */
  private async refusedMode(res: Response, mode: DropboxWriteMode): Promise<string | null> {
    if (mode === "overwrite" || res.status !== 409) return null;
    const summary = await this.errorSummary(res);
    return summary.includes("path/conflict/file") ? summary : null;
  }

  /**
   * One upload under the mode `expected` asks for, and once more where Dropbox
   * refused it without the content having moved (`afterRefusal`). Answers the
   * last response, unchecked.
   */
  private async writeConditionally(filePath: string, expected: ExpectedRemote | undefined, attempt: (mode: DropboxWriteMode) => Promise<Response>): Promise<Response> {
    if (!expected) return attempt("overwrite");
    const mode = await this.modeFor(filePath, expected);
    const res = await attempt(mode);
    const refused = await this.refusedMode(res, mode);
    if (!refused) return res;
    const next = await this.afterRefusal(filePath, expected, mode, refused);
    const again = await attempt(next);
    const refusedAgain = await this.refusedMode(again, next);
    if (refusedAgain) throw new RemoteChangedError(filePath, refusedAgain);
    return again;
  }

  /**
   * Large upload via an upload session (see `uploadLarge`): the commit's
   * response, unchecked — a refused write mode is answered at the commit.
   */
  private async uploadLarge(
    path: string,
    content: Uint8Array | undefined,
    ref: SyncContentRef | undefined,
    mode: DropboxWriteMode,
    modifiedAt?: number
  ): Promise<Response> {
    const total = ref ? ref.size : content!.length;
    /** One chunk: from disk when streaming, from the buffer otherwise. */
    const chunkArgs = (start: number, end: number): [Uint8Array | undefined, { ref: SyncContentRef; offset: number; length: number } | undefined] =>
      ref
        ? [undefined, { ref, offset: start, length: end - start }]
        : [content!.subarray(start, end), undefined];

    const firstEnd = Math.min(this.uploadChunk, total);
    const [firstBody, firstStream] = chunkArgs(0, firstEnd);
    const startRes = await this.contentCall("files/upload_session/start", { close: false }, firstBody, firstStream);
    if (!startRes.ok) {
      throw syncHttpError(`Dropbox upload session start failed: ${startRes.status} ${startRes.statusText}`, startRes);
    }
    const { session_id } = (await startRes.json()) as { session_id: string };

    let offset = firstEnd;
    while (total - offset > this.uploadChunk) {
      const end = offset + this.uploadChunk;
      const [chunkBody, chunkStream] = chunkArgs(offset, end);
      const appendRes = await this.contentCall(
        "files/upload_session/append_v2",
        { cursor: { session_id, offset }, close: false },
        chunkBody,
        chunkStream
      );
      if (!appendRes.ok) {
        throw syncHttpError(`Dropbox upload append failed: ${appendRes.status} ${appendRes.statusText}`, appendRes);
      }
      offset = end;
    }

    const [restBody, restStream] = chunkArgs(offset, total);
    return this.contentCall(
      "files/upload_session/finish",
      {
        cursor: { session_id, offset },
        commit: { path, mode, autorename: false, mute: true, ...clientModified(modifiedAt) },
      },
      restBody,
      restStream
    );
  }

  public async push(op: SyncOperation): Promise<PushResult | void> {
    if (op.file_path.includes(".CONFLICT")) return;

    if (op.operation === "write") {
      const content = op.content || new Uint8Array();
      const path = this.dropboxPath(op.file_path);
      const size = op.contentRef ? op.contentRef.size : content.length;

      if (size > this.simpleUploadLimit) {
        const finishRes = await this.writeConditionally(op.file_path, op.expectedRemote,
          (mode) => this.uploadLarge(path, op.contentRef ? undefined : content, op.contentRef, mode, op.localModifiedAt));
        if (!finishRes.ok) {
          throw syncHttpError(`Dropbox upload finish failed: ${finishRes.status} ${finishRes.statusText}`, finishRes);
        }
        const entry = (await finishRes.json()) as DropboxEntry;
        return { etag: this.fileEtag(entry), remoteId: entry.id };
      }

      // files/upload creates missing parent folders implicitly.
      const res = await this.writeConditionally(op.file_path, op.expectedRemote, (mode) => this.contentCall(
        "files/upload",
        // When the file was edited travels with it: the next device to
        // download it lists it by that time, not by this upload's.
        { path, mode, autorename: false, mute: true, ...clientModified(op.localModifiedAt) },
        content
      ));
      if (!res.ok) throw syncHttpError(`Dropbox upload failed: ${res.status} ${res.statusText}`, res);
      const entry = (await res.json()) as DropboxEntry;
      return { etag: this.fileEtag(entry), remoteId: entry.id };
    }

    if (op.operation === "delete") {
      // A deletion removes only the version this device saw last
      // (Fehlerliste 0.9.0 A1): the file is asked first, its `content_hash`
      // compared with the merge base, and deleted on the `rev` of that very
      // answer (`parent_rev`) — Dropbox refuses it when the file changed after.
      const expected = op.expectedRemote?.kind === "marker" ? op.expectedRemote : undefined;
      let parentRev: string | undefined;
      // A folder's deletion takes everything below it: it goes only while
      // Dropbox holds no file in it (F44) — another device may have put a
      // note there since this one last looked, and that note decides on its own.
      // What this device never knew at the remote (loeschen-ohne-basis): a
      // file there is another device's, created under this name meanwhile.
      if (op.expectedRemote?.kind === "absent" && await this.statEntry(op.file_path)) throw new RemoteChangedError(op.file_path, "a file this device never saw");
      if (!expected && await this.folderHoldsFiles(op.file_path)) throw new RemoteChangedError(op.file_path, "the folder holds files");
      if (expected) {
        const entry = await this.statEntry(op.file_path);
        if (!entry) return;
        if (!ConditionalWrites.holds(expected, this.statOf(entry))) throw new RemoteChangedError(op.file_path, "found before the deletion");
        parentRev = entry.rev;
      }
      const res = await this.rpc("files/delete_v2", { path: this.dropboxPath(op.file_path), ...(parentRev ? { parent_rev: parentRev } : {}) });
      if (res.status === 409) {
        const summary = await this.errorSummary(res);
        if (summary.includes("not_found")) return;
        if (expected && parentRev) {
          // Refused on the revision: asked again, a moved file is no failure but a comparison.
          const entry = await this.statEntry(op.file_path);
          if (!entry) return;
          if (!ConditionalWrites.holds(expected, this.statOf(entry))) throw new RemoteChangedError(op.file_path, summary || "409");
        }
        throw new Error(`Dropbox delete failed: ${summary || "409"}`);
      }
      if (!res.ok) throw syncHttpError(`Dropbox delete failed: ${res.status} ${res.statusText}`, res);
      return;
    }

    if (op.operation === "rename" && op.new_path) {
      if (op.new_path.includes(".CONFLICT")) return;
      // A source this device never knew at the remote is another device's
      // (loeschen-ohne-basis): it stays, and the engine uploads this device's
      // file at the new name — unless a file, or a folder holding one, lies
      // there (A1; review F4: a folder's files go up without condition). A
      // folder source only where it holds a file.
      if (op.expectedRemote?.kind === "absent" && (await this.statEntry(op.file_path) || await this.folderHoldsFiles(op.file_path))) {
        if (!foldsToSameName(op.file_path, op.new_path) && (await this.statEntry(op.new_path) || await this.folderHoldsFiles(op.new_path))) throw new RemoteChangedError(op.new_path, "the destination exists");
        return { renameSourceMissing: true };
      }
      const res = await this.rpc("files/move_v2", {
        from_path: this.dropboxPath(op.file_path),
        to_path: this.dropboxPath(op.new_path),
        autorename: false,
      });
      if (res.status === 409) {
        const summary = await this.errorSummary(res);
        // Source gone remotely: NOT a success — the engine uploads at the new
        // path, otherwise the file would exist under no remote path at all
        // (as on WebDAV, OneDrive and Drive; F44).
        if (summary.includes("from_lookup/not_found")) return { renameSourceMissing: true };
        if (summary.includes("not_found")) return;
        // A move never replaces what lies at its destination (A1): with
        // `autorename: false` Dropbox refuses an existing name.
        if (summary.includes("to/conflict") && !foldsToSameName(op.file_path, op.new_path)) {
          throw new RemoteChangedError(op.new_path, `${summary}: the destination exists`);
        }
        throw new Error(`Dropbox move failed: ${summary || "409"}`);
      }
      if (!res.ok) throw syncHttpError(`Dropbox move failed: ${res.status} ${res.statusText}`, res);
      const json = (await res.json()) as { metadata?: DropboxEntry };
      const meta = json.metadata;
      if (meta && meta[".tag"] === "file") {
        return { etag: this.fileEtag(meta), remoteId: meta.id };
      }
      return;
    }
  }
}
