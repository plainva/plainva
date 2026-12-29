import { syncHttpError } from "./errorKind.js";
import { fetchWithTransferTimeout, discardResponse } from "./transferTimeout.js";
import { ISyncTarget, RemoteStat, SyncOperation, PushResult, PullResult, SyncContentRef, SyncUploader, RemoteProbe, RemotePresence, RemoteChangedError, type ExpectedRemote } from "./ISyncTarget.js";
import { ConditionalWrites } from "./conditionalWrite.js";
import type { FetchFn } from "./WebDavSyncTarget.js";
import { mimeTypeForPath } from "./fileType.js";
import { fetchWithRetry } from "./httpRetry.js";
import { rateBrakeFor, type RateBrake } from "./rateBrake.js";
import { streamUpload } from "./streamUpload.js";
import { signS3Request, sha256Hex, encodeS3Key, rfc3986Encode } from "./sigv4.js";
import { parseListingRoot } from "./xmlListing.js";
import { trimChars } from "../textScan.js";
export { s3LocationIdentity } from "./targetIdentities.js";


/**
 * Credentials/config for an S3-compatible object store (AWS S3, Cloudflare R2,
 * Backblaze B2, MinIO, Wasabi, Hetzner, …). Key-based — no OAuth, no app review.
 */
export interface S3Credentials {
  /** Base endpoint, e.g. "https://s3.eu-central-1.amazonaws.com", "https://<acct>.r2.cloudflarestorage.com", "http://127.0.0.1:9000". */
  endpoint: string;
  /** SigV4 region; "us-east-1" works for most non-AWS stores, R2 uses "auto". */
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Optional key prefix (a "subfolder" inside the bucket) the vault lives under. */
  prefix?: string;
  /**
   * true (default): path-style URLs (endpoint/bucket/key) — works for MinIO, R2 and
   * most compatibles. false: virtual-hosted style (bucket.endpoint-host/key).
   */
  forcePathStyle?: boolean;
}

const EMPTY_HASH = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** One listed object: its key, change marker and, where the store says, when it last changed. */
interface S3ListedKey { key: string; etag: string; modifiedAt?: number }

function parseS3Listing(xml: string): { keys: S3ListedKey[]; prefixes: string[]; nextToken?: string } {
  const root = parseListingRoot(xml, "ListBucketResult", ["Contents", "CommonPrefixes"]);
  if (root.IsTruncated !== "true" && root.IsTruncated !== "false") throw new Error("invalid S3 listing: missing IsTruncated");
  const nextToken = root.IsTruncated === "true" ? root.NextContinuationToken : undefined;
  if (root.IsTruncated === "true" && (typeof nextToken !== "string" || !nextToken)) {
    throw new Error("invalid S3 listing: truncated page has no continuation token");
  }
  const keys = (root.Contents ?? []).map((entry: any): S3ListedKey => {
    if (!entry || typeof entry.Key !== "string" || !entry.Key) throw new Error("invalid S3 listing: object has no key");
    const etag = entry.ETag ?? entry.LastModified;
    if (typeof etag !== "string" || !etag) throw new Error("invalid S3 listing: object has no change marker");
    const modifiedAt = typeof entry.LastModified === "string" ? Date.parse(entry.LastModified) : Number.NaN;
    return { key: entry.Key, etag: etag.replace(/"/g, ""), ...(Number.isNaN(modifiedAt) ? {} : { modifiedAt }) };
  });
  const prefixes = (root.CommonPrefixes ?? []).map((entry: any) => {
    if (!entry || typeof entry.Prefix !== "string" || !entry.Prefix) throw new Error("invalid S3 listing: folder has no prefix");
    return entry.Prefix as string;
  });
  return { keys, prefixes, nextToken };
}

/** Minimal XML entity decoder for S3 listing payloads (keys are XML-escaped, not URL-encoded). */
function decodeXmlEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/**
 * The codes an S3-compatible store names throttling with on a 503 (sync
 * throughput, follow-up 2). The sources, read 2026-12-20:
 *
 * - MinIO, `cmd/api-errors.go`: 503 `SlowDownRead` and `SlowDownWrite`
 *   ("please reduce your request rate"), without `Retry-After`.
 * - AWS, "Best practices design patterns: optimizing Amazon S3 performance":
 *   "503 (Slow Down)" errors while S3 scales a prefix. The page of error codes
 *   did not load, so the code `SlowDown` itself is not read word for word there.
 * - Google Cloud Storage, XML API "HTTP status and error codes": `SlowDown`
 *   under 429 and under 503, `RateLimitExceeded` under 429.
 * - Cloudflare R2, "Error codes": throttling is 429 `TooManyRequests`.
 * - Backblaze B2: no documented code found.
 *
 * A 429 is pacing anyway (`fetchWithRetry`). A 503 with any other code, such
 * as `ServiceUnavailable`, holds the bucket only when it says how long
 * (`Retry-After`). Naming a 503 as throttling sets the brake and nothing
 * else: a write is still repeated only after a 429, so a write met by a
 * `SlowDown` fails for this cycle. A HEAD carries no body, so its 503 is
 * never named.
 */
const S3_SLOW_DOWN_CODES = new Set(["SlowDown", "SlowDownRead", "SlowDownWrite"]);

/** Whether the answer is a 503 whose S3 error `<Code>` names throttling; reads a copy of the body. */
export async function s3SlowDown(response: Response): Promise<boolean> {
  if (response.status !== 503) return false;
  let text: string;
  try {
    text = await response.clone().text();
  } catch {
    return false;
  }
  const code = /<Code>\s*([^<\s]+)\s*<\/Code>/.exec(text)?.[1];
  return code !== undefined && S3_SLOW_DOWN_CODES.has(code);
}

/**
 * S3-compatible implementation of {@link ISyncTarget} (sync-provider plan 2026-07-04,
 * P2). Path-keyed like WebDAV: `pull()` is always a full ListObjectsV2 sweep (the
 * worker's model), `ETag` is the change marker (single-part PUTs keep it
 * content-derived), and there is no cursor mode.
 *
 * Object stores have no real folders, so the folder cases are handled key-wise:
 * a rename/delete of a path that has no exact object sweeps all keys under
 * `<path>/` (copy+delete per key for renames). Zero-byte "folder marker" keys
 * (ending in "/") are skipped in listings.
 *
 * NATIVE VERIFICATION: request shapes are unit-tested against an injected fake
 * fetch; the roundtrip against a real bucket (R2/MinIO/AWS) is maintainer-verified
 * (M-C in the plan), matching the Drive adapter's verification model.
 */
export class S3SyncTarget implements ISyncTarget {
  private fetchFn: FetchFn;
  /** The service account's brake for throttling answers (lever A4, rateBrake.ts). */
  private readonly brake: RateBrake;
  private readonly endpointUrl: URL;
  private readonly pathStyle: boolean;
  private readonly prefix: string;
  /** Set once an uploader is injected (issue #48). */
  public acceptsContentRef = false;
  /** A folder is its keys: only empty markers go, a file key never with them (F44). */
  public readonly deletesFolderOnlyWhileEmpty = true;

  constructor(
    private creds: S3Credentials,
    fetchFn?: FetchFn,
    private readonly timeoutMs: number = 30000,
    private readonly nowFn: () => Date = () => new Date(),
    /** Streams a file straight from disk (issue #48); without it every write
     *  takes the buffer path, as before. */
    private readonly uploader?: SyncUploader
  ) {
    this.acceptsContentRef = Boolean(uploader);
    this.fetchFn =
      fetchFn ||
      (typeof fetch !== "undefined"
        ? fetch
        : ((() => {
            throw new Error("No fetch available");
          }) as any));
    this.endpointUrl = new URL(creds.endpoint);
    // One brake per bucket (lever A4): S3 paces per prefix, a small store per server.
    this.brake = rateBrakeFor(`s3:${this.endpointUrl.host}/${creds.bucket}`);
    this.pathStyle = creds.forcePathStyle !== false;
    this.prefix = trimChars((creds.prefix ?? "").replace(/\\/g, "/"), "/");
  }

  /** Host header value (includes a non-default port, e.g. MinIO on :9000). */
  private get host(): string {
    return this.pathStyle ? this.endpointUrl.host : `${this.creds.bucket}.${this.endpointUrl.host}`;
  }

  private get origin(): string {
    return `${this.endpointUrl.protocol}//${this.host}`;
  }

  /** Bucket-relative canonical URI for an (already encoded) key path; "" = bucket root. */
  private canonicalUriFor(encodedKey: string): string {
    const keyPart = encodedKey ? `/${encodedKey}` : "";
    return this.pathStyle ? `/${this.creds.bucket}${keyPart || "/"}` : keyPart || "/";
  }

  private keyFor(filePath: string): string {
    let normalized = filePath.replace(/\\/g, "/").replace(/^\/+/, "");
    return this.prefix ? `${this.prefix}/${normalized}` : normalized;
  }

  private relPathFor(key: string): string | null {
    if (!this.prefix) return key;
    const want = `${this.prefix}/`;
    return key.startsWith(want) ? key.substring(want.length) : null;
  }

  /** Builds the request URL for a canonical URI + sorted query (same string is signed). */
  private urlFor(canonicalUri: string, queryParams?: Record<string, string>): string {
    // Same encoding as the signature's canonical query string (rfc3986, "/" -> %2F),
    // so the URL on the wire and the signed form can never diverge.
    const qs = queryParams
      ? Object.entries(queryParams)
          .map(([k, v]) => [rfc3986Encode(k), rfc3986Encode(v)] as const)
          .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
          .map(([k, v]) => `${k}=${v}`)
          .join("&")
      : "";
    return `${this.origin}${canonicalUri}${qs ? `?${qs}` : ""}`;
  }

  private async request(method: string, url: string, init?: RequestInit): Promise<Response> {
    try {
      return await fetchWithTransferTimeout(this.fetchFn, url, { ...init, method }, this.timeoutMs);
    } catch (err) {
      const reason = err instanceof Error ? (err.message || String(err)) : String(err);
      console.error(`[S3] ${method} ${url} failed: ${reason}`);
      throw err instanceof Error ? err : new Error(reason);
    }
  }

  /**
   * Signed request. `signedHeaders` become part of the signature (all x-amz-* headers
   * must be signed); `unsignedHeaders` (e.g. Content-Type) are sent but not signed, so
   * an HTTP layer that rewrites them cannot break the signature.
   */
  private async signedFetch(
    method: string,
    encodedKey: string,
    opts: {
      queryParams?: Record<string, string>;
      signedHeaders?: Record<string, string>;
      unsignedHeaders?: Record<string, string>;
      body?: Uint8Array;
      /**
       * Stream this file as the body instead of `body` (issue #48). SigV4 signs
       * the payload HASH, and the ref already carries it from the native pass —
       * so a streamed PUT needs no multipart upload and no UNSIGNED-PAYLOAD
       * (which some S3-compatible stores reject anyway). The 5 GB single-PUT
       * limit is the remaining ceiling.
       */
      bodyRef?: SyncContentRef;
    } = {}
  ): Promise<Response> {
    const canonicalUri = this.canonicalUriFor(encodedKey);
    const payloadHash = opts.bodyRef
      ? opts.bodyRef.sha256
      : opts.body
        ? await sha256Hex(opts.body)
        : EMPTY_HASH;
    const { headers } = await signS3Request({
      method,
      host: this.host,
      canonicalUri,
      queryParams: opts.queryParams,
      headers: opts.signedHeaders,
      payloadHash,
      credentials: {
        accessKeyId: this.creds.accessKeyId,
        secretAccessKey: this.creds.secretAccessKey,
        region: this.creds.region,
      },
      now: this.nowFn(),
    });
    // Rate-limit/backoff (P3.2): GETs (listing, download) retry on 429/5xx/
    // network; writes only on 429. Replaying the same SigV4 signature is fine
    // within its validity window — retry delays cap far below it.
    const url = this.urlFor(canonicalUri, opts.queryParams);
    const allHeaders = { ...headers, ...(opts.unsignedHeaders ?? {}) };
    if (opts.bodyRef && this.uploader) {
      // streamUpload brings its own retry rules (write: 429 only).
      return streamUpload(this.uploader, {
        ref: opts.bodyRef,
        url,
        method,
        headers: allHeaders,
      }, { brake: this.brake, throttledResponse: s3SlowDown });
    }
    return fetchWithRetry(
      () =>
        this.request(method, url, {
          headers: allHeaders,
          body: opts.body ? ((opts.body as unknown) as BodyInit) : undefined,
        }),
      method === "GET" ? "read" : "write",
      { brake: this.brake, throttledResponse: s3SlowDown }
    );
  }

  /** One ListObjectsV2 page for a raw (un-encoded) key prefix. */
  private async listPage(
    rawPrefix: string,
    continuationToken?: string
  ): Promise<{ keys: { key: string; etag: string }[]; nextToken?: string }> {
    const queryParams: Record<string, string> = { "list-type": "2" };
    if (rawPrefix) queryParams["prefix"] = rawPrefix;
    if (continuationToken) queryParams["continuation-token"] = continuationToken;

    const res = await this.signedFetch("GET", "", { queryParams });
    if (!res.ok) {
      throw syncHttpError(`S3 list failed: ${res.status} ${res.statusText}`, res);
    }
    return parseS3Listing(await res.text());
  }

  /** All keys under a raw prefix (paginated). */
  private async listAll(rawPrefix: string): Promise<S3ListedKey[]> {
    const all: S3ListedKey[] = [];
    const seen = new Set<string>();
    let token: string | undefined;
    do {
      const page = await this.listPage(rawPrefix, token);
      all.push(...page.keys);
      token = page.nextToken;
      if (token && seen.has(token)) throw new Error("invalid S3 listing: repeated continuation token");
      if (token) seen.add(token);
    } while (token);
    return all;
  }

  /**
   * Child folder names one level below `path` (bucket-root-relative, "" = bucket
   * root) via delimiter listing — CommonPrefixes need no folder-marker objects.
   * Picker support (2026-07-06): deliberately ignores `creds.prefix`, because the
   * picker's job is to CHOOSE that prefix.
   */
  public async listFolders(path: string): Promise<string[]> {
    const clean = trimChars(path.replace(/\\/g, "/"), "/");
    const rawPrefix = clean ? `${clean}/` : "";
    const names: string[] = [];
    const seen = new Set<string>();
    let token: string | undefined;
    do {
      const queryParams: Record<string, string> = { "list-type": "2", delimiter: "/" };
      if (rawPrefix) queryParams["prefix"] = rawPrefix;
      if (token) queryParams["continuation-token"] = token;
      const res = await this.signedFetch("GET", "", { queryParams });
      if (!res.ok) throw syncHttpError(`S3 list failed: ${res.status} ${res.statusText}`, res);
      const page = parseS3Listing(await res.text());
      for (const prefix of page.prefixes) {
        const name = prefix.substring(rawPrefix.length).replace(/\/$/, "");
        if (name) names.push(name);
      }
      token = page.nextToken;
      if (token && seen.has(token)) throw new Error("invalid S3 listing: repeated continuation token");
      if (token) seen.add(token);
    } while (token);
    return names.sort((a, b) => a.localeCompare(b));
  }

  /**
   * "Creates" the folder at `path` (bucket-root-relative) — picker "new folder"
   * support (2026-07-13). S3 has no folder concept: a zero-byte marker object
   * (`path/`) makes the new prefix show up in delimiter listings; pull() already
   * skips such markers.
   */
  public async createFolder(path: string): Promise<void> {
    const clean = trimChars(path.replace(/\\/g, "/"), "/");
    if (!clean) return;
    const res = await this.signedFetch("PUT", encodeS3Key(`${clean}/`), { body: new Uint8Array() });
    if (!res.ok) throw syncHttpError(`S3 folder create failed: ${res.status} ${res.statusText}`, res);
  }

  /**
   * "Creates" the folder at a VAULT-RELATIVE `path` under the configured
   * prefix — the sync's own coordinate system (issue #112). The same zero-byte
   * marker as `createFolder`, which `pull()` reports as an empty folder.
   */
  public async createVaultFolder(path: string): Promise<void> {
    const clean = trimChars(path.replace(/\\/g, "/"), "/");
    if (!clean) return; // the vault root is the prefix itself
    const res = await this.signedFetch("PUT", encodeS3Key(`${this.keyFor(clean)}/`), { body: new Uint8Array() });
    if (!res.ok) throw syncHttpError(`S3 folder create failed: ${res.status} ${res.statusText}`, res);
  }

  // S3 has no incremental change token in the worker's model: always a full listing
  // (the optional `cursor` from the ISyncTarget contract is ignored, like WebDAV).
  public async pull(_cursor?: string): Promise<PullResult> {
    const rawPrefix = this.prefix ? `${this.prefix}/` : "";
    const etagMap = new Map<string, string>();
    // Empty-folder sync (2026-07-17): the zero-byte "key/" marker objects our
    // createFolder/createVaultFolder write ARE the empty folders — report them so the worker
    // can create them locally. S3 has no real directories, so folders without
    // a marker only materialize through their files (unchanged).
    const folders: string[] = [];
    // `LastModified` of each object: what the index shows as "edited" for a
    // file this device only downloaded.
    const mtimeMap = new Map<string, number>();
    for (const { key, etag, modifiedAt } of await this.listAll(rawPrefix)) {
      if (key.endsWith("/")) {
        const rel = this.relPathFor(key.slice(0, -1));
        if (rel && !rel.includes(".CONFLICT")) folders.push(rel);
        continue;
      }
      const rel = this.relPathFor(key);
      if (!rel || rel.includes(".CONFLICT")) continue;
      etagMap.set(rel, etag);
      if (modifiedAt !== undefined) mtimeMap.set(rel, modifiedAt);
    }
    console.log(`[S3] list ${this.creds.bucket}/${rawPrefix} -> ${etagMap.size} file(s), ${folders.length} folder marker(s)`);
    return { etagMap, folders, mtimeMap };
  }

  public async download(filePath: string): Promise<Uint8Array | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const res = await this.signedFetch("GET", encodeS3Key(this.keyFor(filePath)));
    if (res.status === 404) return null;
    if (!res.ok) throw syncHttpError(`S3 GET failed: ${res.status} ${res.statusText}`, res);
    const buf = await res.arrayBuffer();
    return new Uint8Array(buf);
  }

  public async downloadConditional(filePath: string, etag?: string) {
    const res = await this.signedFetch("GET", encodeS3Key(this.keyFor(filePath)), { signedHeaders: etag ? { "if-none-match": etag } : {} });
    if (res.status === 304 && etag) return { notModified: true as const, etag: res.headers.get("ETag") ?? etag };
    if (res.status === 404) return { notModified: false as const, bytes: null };
    if (!res.ok) throw syncHttpError(`S3 GET failed: ${res.status} ${res.statusText}`, res);
    return { notModified: false as const, bytes: new Uint8Array(await res.arrayBuffer()), etag: res.headers.get("ETag") ?? undefined };
  }

  /** Whether the store evaluates conditional writes; see `ConditionalWrites`. */
  private readonly conditions = new ConditionalWrites("S3");

  /**
   * The condition for an upload that expects `expected` (Sammelplan § 3.103):
   * the ETag of its merge base, or "no object". A marker the listing took
   * from `LastModified` (a store that lists no ETag) is no entity tag and
   * gets none; the upload then asks right before it writes.
   */
  private static conditionFor(expected: ExpectedRemote): Record<string, string> | null {
    if (expected.kind === "absent") return { "if-none-match": "*" };
    if (!expected.marker || S3SyncTarget.isTimeMarker(expected.marker)) return null;
    return { "if-match": `"${expected.marker}"` };
  }

  private static isTimeMarker(marker: string): boolean {
    return /^\d{4}-\d{2}-\d{2}T/.test(marker) && !Number.isNaN(Date.parse(marker));
  }

  /**
   * `stat`, its marker compared the way the listing wrote it. A listing
   * without ETags carries `LastModified` as the store spelled it (with
   * milliseconds, as an ISO string); the HEAD answer carries the same moment
   * to the second — and an ETag where the store has one there. So a time
   * marker is compared with the HEAD's modification time at whole seconds,
   * whatever else the HEAD says.
   */
  private async statLikeListing(filePath: string, expected: ExpectedRemote | undefined): Promise<RemoteStat | null> {
    const current = await this.stat(filePath);
    if (current && expected?.kind === "marker" && S3SyncTarget.isTimeMarker(expected.marker)) {
      const second = (ms: number) => Math.floor(ms / 1000);
      const same = current.modifiedAt !== undefined && second(current.modifiedAt) === second(Date.parse(expected.marker));
      return same ? { ...current, etag: expected.marker } : { ...current, etag: current.modifiedAt === undefined ? current.etag : new Date(current.modifiedAt).toISOString() };
    }
    return current;
  }

  /**
   * One HEAD (C31). The marker mirrors the listing: the ETag, or — for the
   * rare store that omits it — the last-modified time in the ISO form the
   * listing's `<LastModified>` uses, so both paths name the same version.
   */
  public async stat(filePath: string): Promise<RemoteStat | null> {
    if (filePath.includes(".CONFLICT")) return null;
    const res = await this.signedFetch("HEAD", encodeS3Key(this.keyFor(filePath)));
    if (res.status === 404) return null;
    if (!res.ok) throw syncHttpError(`S3 HEAD failed: ${res.status} ${res.statusText}`, res);
    const lastModified = res.headers.get("Last-Modified");
    const modifiedAt = lastModified ? Date.parse(lastModified) : Number.NaN;
    const rawEtag = res.headers.get("ETag");
    const etag = rawEtag
      ? rawEtag.replace(/"/g, "")
      : Number.isNaN(modifiedAt) ? "" : new Date(modifiedAt).toISOString();
    const size = Number(res.headers.get("Content-Length") ?? "");
    return {
      etag,
      size: Number.isFinite(size) && size >= 0 ? size : 0,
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

  private async headExists(encodedKey: string): Promise<boolean> {
    const res = await this.signedFetch("HEAD", encodedKey);
    if (res.status === 404) return false;
    if (!res.ok) throw syncHttpError(`S3 HEAD failed: ${res.status} ${res.statusText}`, res);
    return true;
  }

  /** Copies one object (encoded keys); returns the new ETag when the store reports it. */
  private async copyObject(encodedFromKey: string, encodedToKey: string): Promise<string | undefined> {
    const res = await this.signedFetch("PUT", encodedToKey, {
      signedHeaders: {
        "x-amz-copy-source": `/${this.creds.bucket}/${encodedFromKey}`,
      },
    });
    if (!res.ok) throw syncHttpError(`S3 copy failed: ${res.status} ${res.statusText}`, res);
    // S3 quirk: a copy can return 200 with an <Error> body (e.g. timeout mid-copy).
    const xml = await res.text();
    if (/<Error>/.test(xml)) throw new Error(`S3 copy failed: error body on 200`);
    const etagMatch = /<ETag>([\s\S]*?)<\/ETag>/.exec(xml);
    return etagMatch ? decodeXmlEntities(etagMatch[1]).replace(/"/g, "") : undefined;
  }

  private async deleteObject(encodedKey: string): Promise<void> {
    const res = await this.signedFetch("DELETE", encodedKey);
    // S3 DELETE is idempotent (204 even for missing keys); tolerate 404 for dialects.
    if (!res.ok && res.status !== 404) {
      throw syncHttpError(`S3 DELETE failed: ${res.status} ${res.statusText}`, res);
    }
  }

  public async push(op: SyncOperation): Promise<PushResult | void> {
    if (op.file_path.includes(".CONFLICT")) return;

    if (op.operation === "write") {
      const content = op.content || new Uint8Array();
      const put = (condition: Record<string, string>) => this.signedFetch("PUT", encodeS3Key(this.keyFor(op.file_path)), {
        body: op.contentRef ? undefined : content,
        bodyRef: op.contentRef,
        signedHeaders: condition,
        unsignedHeaders: { "Content-Type": mimeTypeForPath(op.file_path) },
      });
      const expected = op.expectedRemote;
      const stat = () => this.statLikeListing(op.file_path, expected);
      const condition = expected && this.conditions.conditionsHold ? S3SyncTarget.conditionFor(expected) : null;
      if (expected && !condition) await this.conditions.askFirst(op.file_path, expected, stat);
      let res = await put(condition ?? {});
      if (expected && condition && !res.ok) {
        // 409 ConditionalRequestConflict: another conditional write to the
        // same key is in flight — the remote is changing under this upload.
        if (res.status === 409) throw new RemoteChangedError(op.file_path, "409");
        // AWS answers an If-Match on a key that is gone (or a delete marker)
        // with 404, not 412: asked, the remote holds nothing — another device
        // deleted the file meanwhile, and the reconcile decides.
        if (res.status === 404 && expected.kind === "marker") {
          discardResponse(res);
          await this.conditions.refused(op.file_path, expected, stat, "404");
          res = await put({});
        } else if (res.status === 412) {
          discardResponse(res);
          await this.conditions.refused(op.file_path, expected, stat, "412");
          res = await put({});
        } else if (res.status === 501) {
          discardResponse(res);
          // A store without conditional writes (AWS has them since 2024,
          // MinIO and R2 too; other S3-compatible stores may not).
          this.conditions.notSupported("501");
          await this.conditions.askFirst(op.file_path, expected, stat);
          res = await put({});
        }
      }
      if (!res.ok) throw syncHttpError(`S3 PUT failed: ${res.status} ${res.statusText}`, res);
      const etag = res.headers.get("ETag") || undefined;
      return { etag: etag?.replace(/"/g, "") };
    }

    if (op.operation === "delete") {
      const key = this.keyFor(op.file_path);
      // Folder case first: a folder is the keys under "<path>/". It goes only
      // while none of them is a file (F44) — another device may have put a
      // note there since this one last looked, and that note decides on its
      // own. Then only its folder markers are deleted, the deepest first.
      const children = await this.listAll(`${key}/`);
      if (children.some((child) => !child.key.endsWith("/"))) throw new RemoteChangedError(op.file_path, "the folder holds files");
      for (const child of [...children].sort((x, y) => y.key.length - x.key.length)) {
        await this.deleteObject(encodeS3Key(child.key));
      }
      // A file's deletion removes only the version this device saw last
      // (Fehlerliste 0.9.0 A1): asked right before, and `If-Match` on its
      // ETag where the store keeps one (AWS since 2024; a store without
      // conditional deletes answers 501 and has had the question).
      const expected = op.expectedRemote?.kind === "marker" ? op.expectedRemote : undefined;
      // What this device never knew at the remote (loeschen-ohne-basis): a
      // file there is another device's, created under this name meanwhile.
      if (op.expectedRemote?.kind === "absent" && await this.headExists(encodeS3Key(key))) throw new RemoteChangedError(op.file_path, "a file this device never saw");
      if (!expected) {
        await this.deleteObject(encodeS3Key(key));
        return;
      }
      const stat = () => this.statLikeListing(op.file_path, expected);
      if (!(await this.conditions.askBeforeDelete(op.file_path, expected, stat))) return;
      const condition = this.conditions.conditionsHold ? S3SyncTarget.conditionFor(expected) : null;
      if (condition) {
        const res = await this.signedFetch("DELETE", encodeS3Key(key), { signedHeaders: condition });
        if (res.ok || res.status === 404) return;
        discardResponse(res);
        if (res.status === 412) {
          if (!(await this.conditions.refusedDelete(op.file_path, expected, stat, "412"))) return;
        } else if (res.status === 501) {
          this.conditions.notSupported("501");
        } else if (res.status === 409) {
          throw new RemoteChangedError(op.file_path, "409");
        } else {
          throw syncHttpError(`S3 DELETE failed: ${res.status} ${res.statusText}`, res);
        }
      }
      await this.deleteObject(encodeS3Key(key));
      return;
    }

    if (op.operation === "rename" && op.new_path) {
      if (op.new_path.includes(".CONFLICT")) return;
      const fromKey = this.keyFor(op.file_path);
      const toKey = this.keyFor(op.new_path);
      // The source first, as every other service answers it: a move whose
      // source is gone goes as an upload of this device's file at the new
      // name (`renameSourceMissing`), and that upload carries what this device
      // knows of the new name — the version it deleted there, which it may
      // replace, or no file. Asked about the destination first, such a move
      // was refused, and its upload compared with the very version this
      // device had deleted there, which then came back (move onto a deleted
      // name, abgleich-eigene-notiz-verloren).
      const sourceIsFile = await this.headExists(encodeS3Key(fromKey));
      const children = sourceIsFile ? [] : await this.listAll(`${fromKey}/`);
      // Neither an object nor a key under the prefix: the source is gone
      // (deleted or moved by another device, or by a deletion of this one).
      // Answered as done, the file lay under no name at the remote, and the
      // next listing took it here (seed 392 of the reviewer's oracle).
      if (!sourceIsFile && children.length === 0) return { renameSourceMissing: true };
      // A source this device never knew at the remote is another device's
      // (loeschen-ohne-basis): it stays, and the engine uploads this device's
      // file at the new name. A folder only where it holds a file.
      if (op.expectedRemote?.kind === "absent" && (sourceIsFile || children.some((child) => !child.key.endsWith("/")))) {
        return { renameSourceMissing: true };
      }

      // A move never replaces what lies at its destination (A1): a copy
      // writes over any object, so the store is asked right before.
      if (fromKey !== toKey && (await this.headExists(encodeS3Key(toKey)) || (await this.listAll(`${toKey}/`)).length > 0)) {
        throw new RemoteChangedError(op.new_path, "the destination exists");
      }

      if (sourceIsFile) {
        // Single file: copy + delete.
        const etag = await this.copyObject(encodeS3Key(fromKey), encodeS3Key(toKey));
        await this.deleteObject(encodeS3Key(fromKey));
        return etag ? { etag } : undefined;
      }

      // Folder: copy+delete every key under the old prefix.
      for (const child of children) {
        const childTo = `${toKey}/${child.key.substring(fromKey.length + 1)}`;
        await this.copyObject(encodeS3Key(child.key), encodeS3Key(childTo));
        await this.deleteObject(encodeS3Key(child.key));
      }
      return;
    }
  }
}
