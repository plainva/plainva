/**
 * Content-E2E decorator for the settings-sync + encryption feature (v3 §3.5).
 * Wraps any `ISyncTarget`; it transforms exactly two methods and passes
 * everything else straight through:
 *
 *  - `push`: for a WRITE to a normal vault path, seals a COPY of `op.content`
 *    under K_content (the original plaintext must survive so the engine's
 *    post-push `base_sha256` stays a plaintext hash). Rename/delete/mkdir are
 *    metadata ops with no content — pure passthrough, which is why the path is
 *    NOT part of the AAD.
 *  - `download`: decrypts a sealed blob to plaintext; passes `null` through; in
 *    strict mode a plaintext (unsealed) result is a downgrade and throws
 *    FatalSyncProtocolError; in a mixed sweep plaintext is returned unchanged.
 *
 * The `.plainva/sync/*` control/sideband files are NEVER touched — `keyfile.json`
 * and `encryption.json` must be readable before unlock, and `settings.enc` /
 * `secrets.enc` carry their own AEAD layer (no double encryption).
 *
 * Optional provider methods (`remoteEtag`/`getStartCursor`/`listFolders`/
 * `createFolder`/`createVaultFolder`/`listVaultFolder`) are exposed only when the inner target has them, so the
 * worker's capability checks keep reflecting real abilities; token-refresh hooks
 * are forwarded.
 */
import type { ISyncTarget, RemoteStat, RemoteProbe, RemotePresence, PullResult, PushResult, SyncOperation } from "../sync/ISyncTarget.js";
import type { MasterKeyBundle } from "../crypto/keyfile.js";
import { isSealedBlob, openBlob, readBlobKeyId, sealBlob } from "../crypto/sealedBlob.js";
import { FatalSyncProtocolError } from "./errors.js";

/** Path prefix of the control/sideband files the content decorator never encrypts. */
export function isSidebandControlPath(path: string): boolean {
  return path.startsWith(".plainva/sync/");
}

export interface EncryptingSyncTargetOptions {
  /** Key used for new ciphertext writes. Kept for backwards compatibility. */
  contentKey?: MasterKeyBundle;
  /** Explicit write key. During rotation this is the new active key. */
  writeKey?: MasterKeyBundle;
  /** Every key accepted for reads, keyed by keyId. Required during rotation. */
  readKeys?: ReadonlyMap<string, MasterKeyBundle>;
  /** False during the reverse (decrypting) sweep so forced writes become plaintext. */
  encryptWrites?: boolean;
  /** True while the connection is in the strict state (only ciphertext allowed). */
  isStrict: () => boolean;
}

export class EncryptingSyncTarget implements ISyncTarget {
  constructor(
    private readonly inner: ISyncTarget,
    private readonly options: EncryptingSyncTargetOptions
  ) {
    // Forward token-refresh hooks (class fields, not interface methods).
    const anyInner = inner as unknown as Record<string, unknown>;
    for (const hook of ["onTokenRefreshed", "onTokensRefreshed"]) {
      if (hook in anyInner) {
        Object.defineProperty(this, hook, {
          get: () => anyInner[hook],
          set: (v) => {
            anyInner[hook] = v;
          },
          configurable: true,
        });
      }
    }
    // Conditionally expose optional methods so worker capability checks match.
    if (inner.remoteEtag) this.remoteEtag = (p) => inner.remoteEtag!(p);
    // The sealed object is what is stored, so its size and marker are the
    // honest answer; workspace objects are sideband paths and never sealed.
    if (inner.stat) this.stat = (p) => inner.stat!(p);
    // Names are never sealed, so an existence probe passes straight through —
    // without it, turning content encryption on would switch the deletion
    // safeguard off (finding 2026-09-20).
    if (inner.probeExists) this.probeExists = (probe) => inner.probeExists!(probe);
    if (inner.getStartCursor) this.getStartCursor = () => inner.getStartCursor!();
    // How a move of a missing source answers is the inner target's; sealing
    // changes no name.
    if (inner.movesReportMissingSource) this.movesReportMissingSource = true;
    // The WebDAV shortcut's three parts (`shouldListFully`, `fullListingCadence`,
    // `useSyncMeta`, plan L7b) go through a wrapper together or not at all: one
    // without the others would run cursor pulls without a probe, or at Drive's
    // pace. None goes through here, so the inner target gets no store, hands out
    // no cursor, and a vault with content encryption lists in full every cycle,
    // as before L7b.
    if (inner.listFolders) this.listFolders = (p) => inner.listFolders!(p);
    if (inner.createFolder) this.createFolder = (p) => inner.createFolder!(p);
    // Folder names are never sealed; the sync's own folder creation (issue
    // #112) passes straight through like the picker's.
    if (inner.createVaultFolder) this.createVaultFolder = (p) => inner.createVaultFolder!(p);
    // Names are not sealed, only content: the spelling lookup sees the real ones.
    if (inner.listVaultFolder) this.listVaultFolder = (p) => inner.listVaultFolder!(p);
    // `acceptsContentRef` is deliberately NOT forwarded, even when the inner
    // target can stream: sealing needs the plaintext bytes in hand, so a
    // streamed handle would arrive here unencrypted. Large writes therefore
    // keep the buffer path while content encryption is on — the honest cost
    // until there is a chunked AEAD format for it.
  }

  async push(op: SyncOperation): Promise<PushResult | void> {
    if (op.operation !== "write" || !op.content || isSidebandControlPath(op.file_path)) {
      return this.inner.push(op);
    }
    if (this.options.encryptWrites === false) return this.inner.push(op);
    const writeKey = this.options.writeKey ?? this.options.contentKey;
    if (!writeKey) {
      throw new FatalSyncProtocolError("encrypted-without-key", "no active content-encryption key is available");
    }
    // Encrypt a COPY; never mutate the op (its plaintext content is re-hashed
    // after the push for base_sha256).
    const sealed = sealBlob(writeKey, op.content, "content");
    return this.inner.push({ ...op, content: sealed });
  }

  pull(cursor?: string): Promise<PullResult> {
    return this.inner.pull(cursor);
  }

  async download(filePath: string): Promise<Uint8Array | null> {
    const bytes = await this.inner.download(filePath);
    if (bytes === null || isSidebandControlPath(filePath)) return bytes;
    if (isSealedBlob(bytes)) {
      const keyId = readBlobKeyId(bytes);
      const key = (keyId ? this.options.readKeys?.get(keyId) : undefined)
        ?? (this.options.writeKey?.keyId === keyId ? this.options.writeKey : undefined)
        ?? (this.options.contentKey?.keyId === keyId ? this.options.contentKey : undefined);
      if (!key) {
        throw new FatalSyncProtocolError("key-mismatch", `no unlocked key can decrypt ${filePath} (${keyId ?? "unknown key"})`);
      }
      return openBlob(key, bytes, "content");
    }
    // Unsealed (plaintext) content.
    if (this.options.isStrict()) {
      throw new FatalSyncProtocolError("plaintext-in-strict", `unencrypted content in strict mode: ${filePath}`);
    }
    return bytes; // mixed sweep: plaintext allowed
  }

  // Optional methods assigned in the constructor when the inner target has them.
  remoteEtag?: (filePath: string) => Promise<string | null>;
  stat?: (filePath: string) => Promise<RemoteStat | null>;
  probeExists?: (probe: RemoteProbe) => Promise<RemotePresence>;
  getStartCursor?: () => Promise<string>;
  movesReportMissingSource?: boolean;
  listFolders?: (path: string) => Promise<string[]>;
  createFolder?: (path: string) => Promise<void>;
  createVaultFolder?: (path: string) => Promise<void>;
  listVaultFolder?: (path: string) => Promise<string[] | null>;
}
