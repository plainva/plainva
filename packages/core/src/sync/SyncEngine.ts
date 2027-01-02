import { SyncQueue, REMOTE_REFUSAL } from "./SyncQueue.js";
import { ISyncTarget, REMOTE_KNOWN_IF_OWN_UPLOAD, RemoteChangedError, SyncContentRef, type ExpectedRemote, type SyncOperation } from "./ISyncTarget.js";
import type { SyncStateRepository } from "../vault/SyncStateRepository.js";
import { IVaultAdapter, type VaultFileInfo } from "../vault/IVaultAdapter.js";
import { findCollidingPath, foldPathForCollision, foldPathNormalization, isTwinSpelling, toPathIdentity, type NameCollision } from "./pathIdentity.js";
import { withPathSpellings } from "./spellingSyncTarget.js";
import { isTextFile, mergeableText } from "./fileType.js";
import { hasAppleDoubleHeader, isAppleDoubleName, isSystemJunkPath } from "../vault/systemJunk.js";
import { unsyncableCopyPath } from "./unsyncablePaths.js";
import { isWorkspaceNamespacePath } from "../workspace/path.js";
import { UnsyncableFileError } from "./errorKind.js";

async function sha256Bytes(bytes: Uint8Array): Promise<string> {
  const hashBuffer = await globalThis.crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * From here on a write is streamed from disk instead of read into memory —
 * provided the shell can (`ContentRefResolver`) and the target accepts it.
 *
 * Below the threshold the buffer path stays: it keeps `base_text` for the
 * 3-way merge, and for ordinary notes the extra native round trip would cost
 * more than it saves. Eight megabytes is far above any note and far below the
 * size at which the IPC boundary becomes the problem (issue #48).
 */
export const STREAM_UPLOAD_MIN_BYTES = 8 * 1024 * 1024;

/**
 * Asks the shell for a streaming handle for `filePath`, or null when the file
 * is smaller than `minBytes`, unreachable, or the shell cannot stream at all.
 * Injected like `fetch`, so the core stays free of platform APIs.
 */
export type ContentRefResolver = (
  filePath: string,
  minBytes: number,
) => Promise<SyncContentRef | null>;

/**
 * What an upload of a file with this sync row expects on the remote
 * (Sammelplan § 3.103): the version of its merge base — the marker the row
 * recorded with it — or no file at all, where the row knows of no remote copy
 * (a new file; one kept although the cloud deleted it, whose row went,
 * § 3.115). A row with a base but no marker (a server that sent no ETag on
 * the last upload, until the next listing brings one) expects nothing: the
 * upload stays unconditional, as before.
 */
export function expectedRemoteOf(state: { base_sha256: string | null; base_etag: string | null; remote_etag: string | null } | null): ExpectedRemote | undefined {
  if (state?.base_sha256) return state.base_etag ? { kind: "marker", marker: state.base_etag } : undefined;
  if (!state || (!state.base_etag && !state.remote_etag)) return { kind: "absent" };
  return undefined;
}

/**
 * What a DELETE of a file with this sync row expects on the remote
 * (Fehlerliste 0.9.0 A1): the version of its merge base — the one this device
 * saw last. Another device's change since then is not deleted with it.
 *
 * Where this device never knew a version of the path when it queued the
 * deletion (`remote_known` 0: a file created here and deleted before it went
 * up, a folder it never synced): `absent`. A file the remote holds there is
 * then another device's, created under the same name meanwhile, and is not
 * deleted (loeschen-ohne-basis, 2026-12-24); a folder decides as before (F44).
 * Decided when queued, not from the row now: a later move takes the row
 * along, or brings another file's row to this path. Otherwise — known, or not
 * recorded (queued by an older version) — as before: a row without a marker
 * (a server that sent no ETag), or none, deletes unconditionally.
 */
export function expectedDeletionOf(
  op: Pick<SyncOperation, "remote_known">,
  state: { base_etag: string | null } | null
): ExpectedRemote | undefined {
  if (op.remote_known === 0) return { kind: "absent" };
  return state?.base_etag ? { kind: "marker", marker: state.base_etag } : undefined;
}

function isRemoteChanged(err: unknown): boolean {
  return err instanceof RemoteChangedError || (err instanceof Error && err.name === "RemoteChangedError");
}

export class SyncEngine {
  private readonly maxRetryCount = 5;
  /**
   * Stop the cycle after this many failures in a row: one poisoned file must
   * not starve the others (each op fails independently and we move on), but a
   * streak of failures looks like a provider/network outage where trying every
   * remaining op would only burn their retry budgets.
   */
  private readonly maxConsecutiveFailures = 3;

  /**
   * Uploads the remote refused because it moved (`RemoteChangedError`), by
   * path: how many times in a row. A refusal is no failure — the next cycle's
   * reconcile settles it — but one that comes back cycle after cycle is
   * settled by nothing (a remote deletion whose mirroring is on hold, a
   * service whose markers disagree with themselves). After `maxRetryCount`
   * in a row the write needs a person, as after as many failures, instead of
   * waiting unseen. Any upload of the path that goes through starts the count
   * again.
   */
  private readonly refusals = new Map<string, number>();
  /** Paths refused since the worker last asked: reconciled in its next pull whatever the listing says. */
  private readonly reconcileAgain = new Set<string>();
  private fullListingWished = false;

  /**
   * The paths whose upload the remote refused since the last call — the
   * worker reconciles them in its next pull even where the listing shows the
   * marker the row already has (Sammelplan § 3.103: an upload must not wait
   * on a reconcile that the listing never triggers).
   */
  takeRefusedPaths(): Set<string> {
    const paths = new Set(this.reconcileAgain);
    this.reconcileAgain.clear();
    return paths;
  }

  /**
   * Whether the next pull should list in full (loeschen-ohne-basis): a push
   * left another device's file at the remote — a deletion refused, a move
   * whose source this device never knew — which the pull before it skipped,
   * the deletion or move still waiting. A listing of changes only would not
   * carry it again, and it would come here only with the next full listing.
   */
  takeFullListingWish(): boolean {
    const wished = this.fullListingWished;
    this.fullListingWished = false;
    return wished;
  }

  /** The full listing the wish asked for did not answer it (a file could not be pulled): the next pull lists in full again. */
  keepFullListingWish(): void {
    this.fullListingWished = true;
  }

  /** Paths the worker took and could not reconcile (not listed, the cycle ended early): asked for again. */
  keepRefusedPaths(paths: Iterable<string>): void {
    for (const path of paths) this.reconcileAgain.add(path);
  }

  /** A person asked to try again (`resetStuckOperations`): every refused path starts counting anew. */
  resetRefusals(): void {
    this.refusals.clear();
  }

  /** Paths are identities here; the proxy finds the remote's spelling (ADR 0016). */
  private readonly target: ISyncTarget;

  constructor(
    private readonly queue: SyncQueue,
    target: ISyncTarget,
    private readonly vault: IVaultAdapter,
    private readonly stateRepo?: SyncStateRepository,
    /** Optional; without it every write takes the buffer path, as before. */
    private readonly resolveContentRef?: ContentRefResolver
  ) {
    this.target = withPathSpellings(target);
  }

  /**
   * Told when the engine moved a file on this device (a refused file's
   * content to its copy), so a shell can let the open editor follow it - the
   * chain does not report the engine's own writes (review 2026-10-27).
   */
  public onLocalMove?: (from: string, to: string) => void;
  /** Per refused path: the copy its content last went to, and that content's hash. */
  private readonly unsyncableCopies = new Map<string, { copy: string; sha: string }>();

  private tellMoved(from: string, to: string): void {
    try {
      this.onLocalMove?.(from, to);
    } catch (e) {
      console.error("[SyncEngine] onLocalMove consumer failed:", e);
    }
  }

  /**
   * Moves this device's content at a refused path to a copy that goes up -
   * once per content (second review 2026-10-27): an editor that saves the old
   * path again before it followed the file brings the same bytes, and those
   * are in the copy already. Then the stray file goes, and the editor is told
   * again where its file is.
   */
  private async moveOffUnsyncable(path: string): Promise<void> {
    const sha = await sha256Bytes(await this.vault.readBinaryFile(path));
    const kept = this.unsyncableCopies.get(path);
    if (kept && kept.sha === sha && await this.vault.exists(kept.copy)
      && await sha256Bytes(await this.vault.readBinaryFile(kept.copy)) === sha) {
      // Compare and delete as one step with the chain's other writes: a save
      // that lands after the read above is never deleted (third review
      // 2026-10-27). Where the file changed meanwhile - or this storage cannot
      // compare and delete - its content gets a copy of its own below.
      if (this.vault.deleteItemIfUnchanged && await this.vault.deleteItemIfUnchanged(path, sha)) {
        console.warn(`[SyncEngine] ${path} held what ${kept.copy} holds already; the stray file went`);
        this.tellMoved(path, kept.copy);
        return;
      }
      if (!(await this.vault.exists(path))) return;
    }
    let copy = unsyncableCopyPath(path, new Date());
    // Never onto another copy: two moves within a second get distinct names.
    for (let n = 2; await this.vault.exists(copy); n++) copy = unsyncableCopyPath(path, new Date(), n);
    console.warn(`[SyncEngine] not pushing ${path} over a remote file the provider never handed out; it goes up as ${copy}`);
    await this.vault.renameItem(path, copy);
    // What the copy holds now - a save may have landed since the read above.
    this.unsyncableCopies.set(path, { copy, sha: await sha256Bytes(await this.vault.readBinaryFile(copy)) });
    this.tellMoved(path, copy);
  }

  /** Starter files held back, by path; none where the store cannot say. */
  private async heldBackStarters(): Promise<Map<string, string>> {
    if (!this.stateRepo) return new Map();
    try {
      return await this.stateRepo.listHeldBackStarters();
    } catch {
      return new Map();
    }
  }

  /**
   * Whether this operation is held back as untouched starter content. A write
   * of the bytes held back is; anything else the person does to such a file -
   * changes it, moves it, deletes it - makes it theirs: the mark goes, and the
   * operation runs as any other.
   */
  private async keepsStarterBack(op: SyncOperation, held: Map<string, string>): Promise<boolean> {
    const path = op.file_path;
    const hash = held.get(path);
    if (hash === undefined) return false;
    if (op.operation === "write") {
      const bytes = await this.vault.readBinaryFile(path).catch(() => null);
      if (bytes && (await sha256Bytes(bytes)) === hash) return true;
    }
    held.delete(path);
    await this.stateRepo?.releaseHeldBackStarter(path).catch(() => undefined);
    return false;
  }

  /** The files the provider refused for good, as stored; none where the store cannot say. */
  private async unsyncablePaths(): Promise<Set<string>> {
    if (!this.stateRepo) return new Set();
    try {
      return new Set((await this.stateRepo.listUnsyncable()).map((entry) => entry.path));
    } catch {
      return new Set();
    }
  }

  /**
   * Keeps every upload off a file the provider will never hand out here
   * (review 2026-10-27). The remote copy at such a path is the only one; this
   * device never had its bytes, and Drive updates a file by its name:
   *
   * - a queued write there is not pushed. Content this device holds at the
   *   path moves to a sibling that says it is a conflicting copy, and goes up
   *   under that name (the move is queued like any rename);
   * - a rename FROM such a path moved local content only: it goes up as a new
   *   file under its new name, and the remote file stays where it is;
   * - a rename ONTO such a path goes to the copy's name instead, here and on
   *   the remote;
   * - a queued delete there is not pushed: what this device removed was never
   *   the remote file.
   *
   * `"done"` retires the operation; otherwise the operation to carry on with.
   */
  private async keepOffUnsyncable(op: SyncOperation, refused: ReadonlySet<string>): Promise<SyncOperation | "done"> {
    if (op.operation === "delete" && refused.has(op.file_path)) {
      console.warn(`[SyncEngine] not pushing deletion of ${op.file_path}: the provider never handed it out here`);
      return "done";
    }
    if (op.operation === "write" && refused.has(op.file_path)) {
      if (await this.vault.exists(op.file_path)) await this.moveOffUnsyncable(op.file_path);
      return "done";
    }
    if (op.operation === "rename" && op.new_path) {
      if (refused.has(op.file_path)) {
        console.warn(`[SyncEngine] not moving the remote file ${op.file_path}: the provider never handed it out; ${op.new_path} goes up as a new file`);
        return this.keepOffUnsyncable({ ...op, operation: "write", file_path: op.new_path, new_path: undefined }, refused);
      }
      if (refused.has(op.new_path)) {
        const copy = unsyncableCopyPath(op.new_path, new Date());
        console.warn(`[SyncEngine] not moving ${op.file_path} over a remote file the provider never handed out; it goes to ${copy}`);
        if (await this.vault.exists(op.new_path)) {
          await this.vault.renameItem(op.new_path, copy);
          this.unsyncableCopies.set(op.new_path, { copy, sha: await sha256Bytes(await this.vault.readBinaryFile(copy)) });
          this.tellMoved(op.new_path, copy);
        }
        return { ...op, new_path: copy };
      }
    }
    return op;
  }

  /**
   * A queued operation on operating-system bookkeeping (E10). Fixed names by
   * path; an AppleDouble sidecar only for a DELETE, where the bytes are gone
   * and the path-only rule applies: `._x` counts while `x` is still here or
   * still known to sync. Writes of `._*` are decided by their header instead.
   */
  private async isSystemJunkOperation(op: { operation: string; file_path: string; new_path?: string | null }): Promise<boolean> {
    if (op.operation === "rename") return !!op.new_path && isSystemJunkPath(op.new_path) && isSystemJunkPath(op.file_path);
    if (isSystemJunkPath(op.file_path)) return true;
    if (op.operation !== "delete") return false;
    const slash = op.file_path.lastIndexOf("/");
    const name = op.file_path.slice(slash + 1);
    if (!isAppleDoubleName(name)) return false;
    const companion = `${op.file_path.slice(0, slash + 1)}${name.slice(2)}`;
    if (await this.vault.exists(companion).catch(() => false)) return true;
    return !!(this.stateRepo && (await this.stateRepo.getSyncState(companion).catch(() => null)));
  }

  /**
   * Where `path` stands on this device (issue #112, ADR 0016): `present` when
   * the adapter lists exactly this identity, `{ twin }` when it lists a name
   * that differs only in letter case or — for a twin spelling — Unicode
   * normalization, `absent` otherwise. Walks the path one segment at a time
   * through the local listings, so a twin anywhere in the chain counts: an
   * exact segment is followed; a missing one without a twin ends the walk.
   * `listings` caches each folder for one pass.
   *
   * The adapter lists identities, so a folder stored decomposed on disk is
   * `present` under its composed identity — it is the same folder.
   *
   * A listing that fails for any reason other than a missing folder throws:
   * "could not look" must not be read as "no twin" in front of a DELETE.
   */
  private async localPresence(path: string, listings: Map<string, Promise<VaultFileInfo[] | null>>): Promise<"present" | "absent" | { twin: string }> {
    // An adapter without listings (test doubles) cannot hold a twin we could see.
    if (typeof this.vault.listDir !== "function") return "absent";
    const segments = path.replace(/\\/g, "/").split("/").filter((s) => s.length > 0);
    let dir = "";
    for (let i = 0; i < segments.length; i++) {
      let listing = listings.get(dir);
      if (!listing) {
        const folder = dir;
        listing = this.vault.listDir(folder, false).catch((err: unknown) => {
          if ((err as { name?: string } | null)?.name === "VaultFileNotFoundError") return null;
          throw err;
        });
        listings.set(folder, listing);
      }
      const entries = await listing;
      if (!entries) return "absent";
      const names = entries.map((e) => e.name ?? e.path.slice(e.path.lastIndexOf("/") + 1));
      const segment = segments[i]!;
      if (names.includes(segment)) {
        dir = dir ? `${dir}/${segment}` : segment;
        continue;
      }
      const twin = findCollidingPath(segment, names);
      if (!twin) return "absent";
      return { twin: [...(dir ? [dir] : []), twin, ...segments.slice(i + 1)].join("/") };
    }
    return segments.length > 0 ? "present" : "absent";
  }

  /**
   * The spelling under which the remote already holds a FOLDER that `path`
   * would twin — same name up to Unicode normalization or letter case, other
   * bytes — or null (issue #112). Evidence is the sync state: every folder
   * that carries a file the remote confirmed. Walks the chain, so a twin at any
   * level counts; an exact known folder is followed. `index` maps each folded
   * known folder to its actual spellings and is built once per pass.
   */
  private async findRemoteFolderTwin(path: string, index: { value?: Map<string, Set<string>> }): Promise<string | null> {
    if (!this.stateRepo) return null;
    if (!index.value) {
      const folders = new Map<string, Set<string>>();
      for (const [known, state] of await this.stateRepo.getAllStates()) {
        if (!state.remote_etag) continue;
        const parts = known.split("/");
        for (let i = 1; i < parts.length; i++) {
          const folder = parts.slice(0, i).join("/");
          const key = foldPathForCollision(folder);
          const set = folders.get(key) ?? new Set<string>();
          set.add(folder);
          folders.set(key, set);
        }
      }
      index.value = folders;
    }
    const segments = path.replace(/\\/g, "/").split("/").filter((s) => s.length > 0);
    for (let i = 1; i <= segments.length; i++) {
      const prefix = segments.slice(0, i).join("/");
      const spellings = index.value.get(foldPathForCollision(prefix));
      if (!spellings) return null;
      if (spellings.has(prefix)) continue;
      // The same name in the other normalization form is the same folder since
      // ADR 0016: the target finds the spelling the remote holds and writes
      // into it. Only letter case still makes a second folder on a
      // case-sensitive server.
      const nfc = foldPathNormalization(prefix);
      if ([...spellings].some((s) => foldPathNormalization(s) === nfc)) continue;
      const twin = [...spellings].sort()[0]!;
      return [twin, ...segments.slice(i)].join("/");
    }
    return null;
  }

  /**
   * Retires queued DELETEs of `path` and of every folder above it. The caller
   * has just found `path` on this device, and a DELETE of a path that is here
   * is stale by the rule in `processQueue` — dropped, never pushed. Done ahead
   * of its turn only where that turn would never come (a held write before it).
   */
  private async dropStaleDeletesOf(path: string): Promise<void> {
    for (const pending of await this.queue.getPendingDeleteOperations()) {
      if (pending.file_path !== path && !path.startsWith(`${pending.file_path}/`)) continue;
      console.warn(`[SyncEngine] dropping deletion of ${pending.file_path}: ${path} exists on this device`);
      await this.queue.markSynced(pending.id, pending.file_path, pending.file_path);
    }
  }

  public async processQueue(
    isAborted?: () => boolean,
    onProgress?: (current: number, total: number) => void,
    opts?: {
      /**
       * Leave queued DELETE operations untouched this pass (mass-deletion guard:
       * the worker holds remote deletions until the user confirms them). Writes
       * and renames of other files proceed normally; skipped deletes stay queued
       * and burn no retry budget.
       */
      skipDeletes?: boolean;
      /** The worker's guard snapshot. Later arrivals wait for its next decision. */
      allowedDeleteIds?: ReadonlySet<number>;
      /**
       * Receives the queued DELETEs held back because this device has a twin
       * of the path (issue #112) — the same facts, and so the same card, as the
       * pull side's collisions. Without it they are still held, only unreported.
       */
      collisions?: NameCollision[];
    }
  ): Promise<void> {
    let pending = await this.queue.getPendingOperations();
    if (opts?.skipDeletes) {
      pending = pending.filter((op) => op.operation !== "delete");
    }
    if (opts?.allowedDeleteIds) {
      pending = pending.filter((op) => op.operation !== "delete" || opts.allowedDeleteIds!.has(op.id));
    }
    if (pending.length > 0) {
      console.log(`[SyncEngine] pushing ${pending.length} pending operation(s)`);
    }
    let consecutiveFailures = 0;
    let pushIdx = 0;
    const refusedThisPass = new Set<string>();
    const refusedForGood = await this.unsyncablePaths();
    const heldBack = await this.heldBackStarters();
    const localListings = new Map<string, Promise<VaultFileInfo[] | null>>();
    const remoteFolders: { value?: Map<string, Set<string>> } = {};
    for (let op of pending) {
      if (isAborted && isAborted()) break;
      // Progress ticks for the status bar (WP6); the desktop throttles rendering.
      if (onProgress) onProgress(pushIdx, pending.length);
      pushIdx++;
      // The local marker recorded at push start; the guarded post-push update
      // only adopts the pushed hash while local_sha256 still equals this value,
      // so an editor save landing during the upload keeps its newer hash and the
      // follow-up save is not mistaken for an external modification (the
      // single-device autosave race that produced spurious .CONFLICT files).
      let expectedLocalSha: string | null = null;
      /** Hash of the bytes actually handed to the target, carried to the base
       *  update below. It used to be computed a second time from the same
       *  buffer, which on a large attachment means hashing it twice for nothing. */
      let pushedSha: string | null = null;
      try {
        // A deletion or a move: a deletion that went earlier in this pass may
        // have settled what it knows of its path at the remote
        // (`remote_known`, abgleich-eigene-notiz-verloren). Read as it stands
        // now, not as the pass loaded it (review 1, seed 508; seed 993).
        if (op.operation === "delete" || op.operation === "rename") op = { ...op, ...(await this.queue.knowledgeOf(op.id)) };
        // Empty-folder sync (2026-07-17): a queued mkdir creates the folder
        // remotely via the optional createVaultFolder every provider implements
        // ("already exists" counts as success there). A provider without it
        // completes the op as a no-op — folders then materialize with their
        // first file, the old behavior. No sync_state is involved: folder
        // existence is not tracked, only files are.
        // Vault-relative, never `createFolder`: that one is the pickers' call
        // and counts from the ACCOUNT root, which made every folder created in
        // Plainva appear a second time, empty, at the top of the cloud (#112).
        // Operating-system bookkeeping never travels (issue #110, E10). A
        // queued upload, folder or remote delete of `.DS_Store` & co. — left
        // over from before the rule, or written by an import — is dropped here.
        // A copy an older version uploaded stays in the cloud untouched.
        if (await this.isSystemJunkOperation(op)) {
          await this.queue.markSynced(op.id, op.file_path, op.file_path, op.operation === "delete" ? "there" : undefined);
          consecutiveFailures = 0;
          continue;
        }
        // A twin spelling (ADR 0016): a second name that looks like its
        // composed form and stands next to it. It is never synced — the pair
        // is reported every pass until one of the two is renamed. A queued
        // DELETE of one goes nowhere: this device never put a twin on the
        // remote, and what the remote holds under that spelling is not ours
        // to remove. A spelling that is no twin (a row from before the
        // identity was NFC, a caller's decomposed input) is the composed
        // identity and syncs as such.
        const twinPath = [op.file_path, op.new_path].find((p): p is string => !!p && isTwinSpelling(p));
        if (twinPath) {
          if (op.operation === "delete") {
            console.warn(`[SyncEngine] dropping deletion of the twin spelling ${op.file_path}: never synced under that name`);
            await this.queue.markSynced(op.id, op.file_path, op.file_path, "there");
            consecutiveFailures = 0;
            continue;
          }
          if ((await this.localPresence(twinPath, localListings)) === "present") {
            console.warn(`[SyncEngine] not pushing ${op.operation} of the twin spelling ${twinPath}`);
            const pair = { path: twinPath, twin: toPathIdentity(twinPath) };
            if (opts?.collisions && !opts.collisions.some((c) => c.path === pair.path && c.twin === pair.twin)) {
              opts.collisions.push(pair);
            }
            continue;
          }
          op = {
            ...op,
            file_path: toPathIdentity(op.file_path),
            ...(op.new_path ? { new_path: toPathIdentity(op.new_path) } : {}),
          };
        }
        // A file the provider never hands out here (unsyncablePaths.ts): its
        // remote copy is the only one, so nothing of this device goes over it.
        if (refusedForGood.size > 0) {
          const kept = await this.keepOffUnsyncable(op, refusedForGood);
          if (kept === "done") {
            await this.queue.markSynced(op.id, op.file_path, op.file_path, op.operation === "delete" ? "there" : undefined);
            consecutiveFailures = 0;
            continue;
          }
          op = kept;
        }
        // Starter content this vault keeps here (heldBackStarters.ts): while a
        // file still has the bytes it was held back with, it does not go up.
        if (heldBack.size > 0 && await this.keepsStarterBack(op, heldBack)) {
          console.log(`[SyncEngine] not pushing ${op.file_path}: starter content kept on this device`);
          await this.queue.markSynced(op.id, op.file_path, op.file_path, op.operation === "delete" ? "there" : undefined);
          consecutiveFailures = 0;
          continue;
        }
        // The twin lock on the push side (issue #112). A DELETE whose path has
        // a twin here that differs only in letter case is the SAME file for
        // Drive, OneDrive, Dropbox, Windows and macOS — and on a case-sensitive
        // server the one copy it still holds under the old spelling. The pull
        // side has refused to mirror such a deletion since 2026-08-21; pushing
        // it removed the remote file instead. It stays queued without spending
        // a retry and is reported every pass until one of the two names
        // changes.
        //
        // A DELETE of a path that is right here under the very same identity
        // is stale: the file was recreated, or the deletion was read from a
        // listing that saw another spelling (issue #112 before ADR 0016). It is
        // dropped, never pushed: the remote copy is the one this file syncs
        // with, and a recreated file queues its own upload.
        if (op.operation === "delete") {
          const presence = await this.localPresence(op.file_path, localListings);
          if (presence === "present") {
            console.warn(`[SyncEngine] not pushing deletion of ${op.file_path}: it exists on this device`);
            await this.queue.markSynced(op.id, op.file_path, op.file_path, "there");
            consecutiveFailures = 0;
            continue;
          }
          if (presence !== "absent") {
            const twin = presence.twin;
            console.warn(`[SyncEngine] not pushing deletion of ${op.file_path}: this device has ${twin} (capitalization/accents)`);
            if (opts?.collisions && !opts.collisions.some((c) => c.path === op.file_path && c.twin === twin)) {
              opts.collisions.push({ path: op.file_path, twin });
            }
            continue;
          }
          // An absence nobody confirmed — the file vanished from this device,
          // or was moved by another program — of a file that is still to be
          // compared with the remote copy (`SyncState.recheck`): what lay here
          // may have been the decoded text an older version wrote, and the
          // server's copy the only original. Its DELETE is not pushed. The row
          // goes instead, so that the next listing brings the server's copy
          // back under this name; a copy moved elsewhere goes up as a new file.
          if (op.delete_confirmed_at == null && this.stateRepo && (await this.stateRepo.getSyncState(op.file_path))?.recheck) {
            console.warn(`[SyncEngine] not pushing deletion of ${op.file_path}: it was never compared with the remote copy`);
            await this.stateRepo.deleteSyncState(op.file_path);
            await this.queue.markSynced(op.id, op.file_path, op.file_path, "there");
            consecutiveFailures = 0;
            continue;
          }
        }
        // The same lock for a folder the remote already holds in the other
        // spelling (issue #112): a Finder-made folder is decomposed, the
        // server's copy composed. A byte-exact WebDAV server (HiDrive) takes
        // the MKCOL as a second, identical-looking folder, and a desktop
        // client syncing the same folder renames it to "Name(1)", "Name(2)"…
        // Held and reported like a twin DELETE — since ADR 0016 only for a
        // letter-case twin: a folder the remote holds in the other
        // normalization form is the same folder, and the target writes into
        // the spelling the remote already has (as it does for every PUT).
        if (op.operation === "mkdir") {
          const twin = await this.findRemoteFolderTwin(op.file_path, remoteFolders);
          if (twin) {
            console.warn(`[SyncEngine] not creating folder ${op.file_path}: the remote holds ${twin} (capitalization/accents)`);
            if (opts?.collisions && !opts.collisions.some((c) => c.path === op.file_path && c.twin === twin)) {
              opts.collisions.push({ path: op.file_path, twin });
            }
            continue;
          }
        }
        if (op.operation === "mkdir") {
          if (this.target.createVaultFolder) await this.target.createVaultFolder(op.file_path);
          await this.queue.markSynced(op.id, op.file_path, op.file_path);
          consecutiveFailures = 0;
          continue;
        }
         if (op.operation === "write") {
            try {
              // Read the marker BEFORE the file content: `expected` may be older
              // than the pushed content, never newer, or the guard could still
              // clobber a concurrent save's hash.
              const state = this.stateRepo ? await this.stateRepo.getSyncState(op.file_path) : null;
              // A row an older version left to be looked at again
              // (`SyncState.recheck`, lossyTextBaseMigration.ts) waits for the
              // reconcile: what lies here may be the decoded text that version
              // wrote over the file, and a push — a forced one too — would put
              // it in place of the original the server still holds. The
              // reconcile runs before the push in every cycle, compares the two
              // and takes the mark off.
              if (state?.recheck) {
                // A file that is gone has nothing to carry: the write is retired,
                // as the read below would have retired it.
                if (!(await this.vault.exists(op.file_path))) {
                  await this.queue.markSynced(op.id, op.file_path, op.file_path);
                  consecutiveFailures = 0;
                  continue;
                }
                // The file is here, so a queued DELETE of it — or of a folder above
                // it — is stale by the rule further up. Left queued, it would wait
                // behind this write for good, and the reconcile for it in turn.
                await this.dropStaleDeletesOf(op.file_path);
                // Stays queued and spends no retry.
                console.log(`[SyncEngine] holding push of ${op.file_path}: it is compared with the remote copy first`);
                continue;
              }
              expectedLocalSha = state?.local_sha256 ?? null;
              // Before the bytes are read: a deletion queued until now was of
              // another copy than the one going up (`uploadReplacedDeleted`).
              const contentAt = Date.now();
              // A large file is handed over as a handle, not as bytes: carrying
              // 90 MB through the IPC boundary is what froze the app (issue
              // #48). The hash comes from the same native pass, so nothing reads
              // the file twice. Everything below the threshold — and every
              // target that has to see the bytes, such as the encryption
              // wrapper — keeps the buffer path unchanged.
              const ref = this.target.acceptsContentRef && this.resolveContentRef
                ? await this.resolveContentRef(op.file_path, STREAM_UPLOAD_MIN_BYTES)
                : null;
              if (ref) {
                op.contentRef = ref;
                op.content = undefined;
              } else {
                op.content = await this.vault.readBinaryFile(op.file_path);
                // An AppleDouble sidecar (E10): with the bytes at hand, the
                // header decides — a user's own `._notes.md` still uploads.
                if (isAppleDoubleName(op.file_path.slice(op.file_path.lastIndexOf("/") + 1)) && hasAppleDoubleHeader(op.content)) {
                  await this.queue.markSynced(op.id, op.file_path, op.file_path);
                  consecutiveFailures = 0;
                  continue;
                }
              }
              const currentSha = ref ? ref.sha256 : await sha256Bytes(op.content!);
              pushedSha = currentSha;

              // Skip push if local content is identical to base_sha256 (e.g. from a recent pull).
              // A forced re-encrypt write (content-E2E migration/rotation) bypasses
              // BOTH this shortcut and the optimistic-concurrency deferral below, so
              // the file is re-uploaded as ciphertext even though its plaintext is
              // unchanged and the remote may already hold ciphertext under a different
              // etag. The push journal + guarded base update below run unchanged.
              if (!op.force && state && state.base_sha256) {
                 if (currentSha === state.base_sha256 && state.remote_etag) {
                   // Already in sync with the server, skip push.
                   this.refusals.delete(op.file_path);
                   await this.queue.markSynced(op.id, op.file_path, op.file_path);
                   consecutiveFailures = 0;
                   continue;
                 }

                 // 3b — optimistic-concurrency guard. Local diverged from the base we
                 // last synced against (a real edit). If the target can cheaply report
                 // the CURRENT remote marker and it no longer matches our base_etag,
                 // another writer moved the remote after our base. Overwriting now would
                 // clobber that change with NO .CONFLICT (the reported data loss). Defer
                 // instead: the next cycle's reconcile (which runs before this push)
                 // downloads the remote and 3-way-merges it or preserves a conflict.
                 // Providers without remoteEtag fall back to the worker's
                 // reconcile-before-push guarantee (3a).
                 if (state.base_etag && this.target.remoteEtag) {
                   let currentRemote: string | null = null;
                   try {
                     currentRemote = await this.target.remoteEtag(op.file_path);
                   } catch (probeErr) {
                     // A metadata probe failure must not block the pipeline; fall through
                     // to the normal push and let its own error handling run.
                     console.warn(`[SyncEngine] remoteEtag probe failed for ${op.file_path}:`, probeErr);
                   }
                   if (currentRemote != null && currentRemote !== state.base_etag) {
                     console.warn(`[SyncEngine] deferring push of ${op.file_path}: remote moved since base (remote=${currentRemote.slice(0, 8)}, base=${state.base_etag.slice(0, 8)})`);
                     await this.queue.incrementRetry(op.id, Date.now() + 5000, "remote changed since base; deferring to reconcile");
                     continue;
                   }
                 }
              }

              // The upload names the version it expects on the remote, and a
              // target that can makes the write conditional on it (Sammelplan
              // § 3.103). Pulling first and pushing after is no comparison at
              // the moment of writing: another device that uploaded in between
              // had its version overwritten, and its change was lost on the
              // server and on both devices, without a conflict copy. A forced
              // re-encrypt write stays unconditional, as with 3b above.
              op.expectedRemote = op.force ? undefined : expectedRemoteOf(state);
              // A file at the name of a version this device deleted before it
              // moved the file there (`SyncQueue.movedOver`), with no version
              // of its own there yet: the upload replaces exactly the deleted
              // version, on its marker, and only while the remote still holds
              // it. A service whose uploads carry no condition (Drive) is
              // asked right before; another version there, or none, and the
              // record no longer holds — the upload expects no file, as for
              // any file this device never saw at the remote, and another
              // device's version is compared first (review 3, N2).
              if (op.expectedRemote?.kind === "absent" && this.stateRepo) {
                const over = await this.queue.movedOver(op.file_path);
                if (over?.base_etag) {
                  const there = this.target.remoteEtag ? await this.target.remoteEtag(op.file_path).catch(() => undefined) : over.base_etag;
                  if (there === over.base_etag) op.expectedRemote = { kind: "marker", marker: over.base_etag };
                  else if (there !== undefined) await this.queue.forgetMovedOver(op.file_path);
                }
              }

              // Push journal (2026-07-16): persist the content hash BEFORE the
              // upload starts. If the app dies (or the response is lost) after
              // the server committed the write but before the base advanced
              // below, the next reconcile finds the remote content equal to
              // this journal entry and adopts it as our own echo instead of
              // 3-way-merging it against the stale base — which fabricated
              // .CONFLICT files from nothing but typing with pauses.
              if (this.stateRepo) {
                // A new note going up under the name of a deletion still
                // waiting: its row is about to describe that note, never the
                // copy the deletion meant (`SyncQueue.uploadReplacedDeleted`).
                await this.queue.uploadReplacedDeleted(op.file_path, contentAt);
                await this.stateRepo.setPendingPushSha(op.file_path, currentSha);
              }
            } catch (err: any) {
              if (err.name === 'VaultFileNotFoundError') {
                // File deleted before we could sync the write. Skip this op.
                await this.queue.markSynced(op.id, op.file_path, op.file_path);
                consecutiveFailures = 0;
                continue;
              }
              throw err;
            }
         }
        if (op.operation === "delete" && this.stateRepo && await this.queue.uploadWaitsForMove(op.id, op.file_path)) {
          // What this deletion would remove is the version an upload of the
          // file written at its name since put there, and that file's move
          // away from the name is yet to go: it goes first.
          await this.queue.requeueDeletionBehind(op);
          consecutiveFailures = 0;
          continue;
        }
        if (op.operation === "delete" && this.stateRepo) {
          // The row this deletion marked when it was queued names the version
          // the deletion is meant for (abgleich-eigene-notiz-verloren), also
          // where it moved on with the file or gave way at the path to the row
          // of another file moved there: that row describes another note.
          // Another device's change there is then refused rather than deleted.
          op.expectedRemote = expectedDeletionOf(op, await this.rowOfDeletion(op));
        }
        let knownBeforeMove: string | null = null;
        if (op.operation === "rename" && this.stateRepo) {
          // The row may have moved with the file already (the app moves it at once).
          const before = (await this.stateRepo.getSyncState(op.file_path)) ?? (op.new_path ? await this.stateRepo.getSyncState(op.new_path) : null);
          knownBeforeMove = before?.remote_etag ?? null;
        }
        // A move of what this device did not know at the remote when it queued
        // the move (`remote_known` 0) moves nothing of another device's there
        // (loeschen-ohne-basis): the target finds the source missing for this
        // device, and the engine uploads this device's file at the new name
        // (below). Decided when queued: the rows move on with every later move
        // before the push. Like a deletion's condition, only with the rows
        // (`stateRepo`) the upload after it reads.
        //
        // Where only an upload of this device whose answer never came stood
        // there (`REMOTE_KNOWN_IF_OWN_UPLOAD`), the move goes as known only if
        // the remote holds that upload's bytes; otherwise as unknown: the
        // upload may never have arrived, and the file there is another
        // device's (umbenennen-nach-gescheitertem-hochladen, 2026-12-25).
        const proven = op.operation === "rename" && this.stateRepo && op.remote_known === REMOTE_KNOWN_IF_OWN_UPLOAD
          ? await this.provenOwnUploads(op)
          : null;
        if (op.operation === "rename" && this.stateRepo
          && (op.remote_known === 0 || (op.remote_known === REMOTE_KNOWN_IF_OWN_UPLOAD && !proven))) {
          op.expectedRemote = { kind: "absent" };
        }
        let result;
        let deletedOnNewMarker = false;
        try {
          result = await this.target.push(op);
        } catch (err) {
          // The remote holds another version than the one this device saw
          // last: another device changed the file after this one deleted it
          // (Fehlerliste 0.9.0 A1). Nothing was deleted, and the deletion does
          // not wait for another try — it would only meet the same version.
          // It retires, and so does the row: the next listing brings that
          // version back here, as any new file of the remote, and nothing of
          // it is lost.
          //
          // Unless only the server's marker moved and the bytes are the ones
          // this device saw (a re-upload of the same bytes, a change of the
          // server's metadata): then the deletion goes on the new marker.
          if (op.operation === "delete" && isRemoteChanged(err) && await this.deleteWhereOnlyTheMarkerMoved(op)) {
            deletedOnNewMarker = true;
          } else if (op.operation === "delete" && isRemoteChanged(err) && await this.ownDeletionsBelow(op.file_path)) {
            // A folder still holding files whose deletions this device has
            // queued too (F44): the shells queue the files and their folder
            // one by one, in no fixed order. The folder goes behind them, and
            // finds itself empty then — or holding a file of another device.
            await this.queue.requeueDeletionBehind(op);
            consecutiveFailures = 0;
            continue;
          } else if (op.operation === "delete" && isRemoteChanged(err)) {
            console.warn(`[SyncEngine] not deleting ${op.file_path}: ${(err as Error).message}; it comes back here instead`);
            // Not where the row there is another file's, moved onto the name
            // since (`rowGaveWay`): that file's move then meets the other
            // device's version there, and the two are compared.
            if (this.stateRepo && !(await this.rowGaveWay(op))) await this.stateRepo.deleteSyncState(op.file_path);
            // The copy the row that moved on from under it described is
            // replaced by another device's version: a marked move would move that one.
            await this.queue.markSynced(op.id, op.file_path, op.file_path, "gone");
            this.reconcileAgain.add(op.file_path);
            this.fullListingWished = true;
            consecutiveFailures = 0;
            continue;
          }
          // A move whose destination the remote already holds (A1): another
          // device created a file of that name. The move goes as a deletion
          // of the old name and an upload of the new one, which the
          // reconcile compares with that file (`replaceRefusedRename`).
          if (op.operation === "rename" && op.new_path && isRemoteChanged(err)) {
            console.warn(`[SyncEngine] not moving ${op.file_path} onto ${op.new_path}: ${(err as Error).message}; the old name is deleted and the new one compared instead`);
            // What lies at the destination, where the file moves on from
            // there: only bytes other than the file's own prove that the move
            // never arrived (`SyncQueue.replaceRefusedRename`, `atDestination`).
            // Only at a target whose move of a missing source says so
            // (`ISyncTarget.movesReportMissingSource`; not S3).
            const atDestination = this.target.movesReportMissingSource === true && await this.queue.movesOnFrom(op)
              ? await this.remoteSha(op.new_path) : null;
            await this.queue.replaceRefusedRename(op, proven, (path) => this.vault.exists(path), atDestination);
            this.reconcileAgain.add(op.new_path);
            consecutiveFailures = 0;
            continue;
          }
          // The remote no longer holds what the upload expected, and nothing
          // was written. Not a failure: the upload stays queued, due at once,
          // and spends no retry — the next cycle's reconcile, which runs
          // before its push, merges the remote version in or keeps this
          // device's version as a conflict copy, and the upload after it
          // expects the version it found.
          if (op.operation === "write" && isRemoteChanged(err)) {
            refusedThisPass.add(op.file_path);
            const message = (err as Error).message;
            if (this.stateRepo) await this.stateRepo.clearPendingPushSha(op.file_path);
            const inARow = (this.refusals.get(op.file_path) ?? 0) + 1;
            this.refusals.set(op.file_path, inARow);
            if (inARow >= this.maxRetryCount) {
              // From here the queue row is the record: it waits for a person
              // or for a newer write of the file, which starts at zero. Nor is
              // it reconciled again by force — that would queue it anew each
              // cycle.
              console.error(`[SyncEngine] not pushing ${op.file_path}: ${message}, ${inARow} times in a row; it needs attention`);
              await this.queue.markRequiresManualIntervention(op.id, `${REMOTE_REFUSAL} ${message} (${inARow} times in a row)`);
              this.refusals.delete(op.file_path);
            } else {
              console.warn(`[SyncEngine] not pushing ${op.file_path}: ${message}; it is reconciled first`);
              await this.queue.deferToReconcile(op.id, message);
              this.reconcileAgain.add(op.file_path);
            }
            continue;
          }
          if (!deletedOnNewMarker) throw err;
        }

        if (op.operation === "rename" && op.new_path && result && result.renameSourceMissing) {
          // The remote source vanished (deleted or moved by another device).
          // Treating that as success would leave the file under NO remote path;
          // upload the local content at the new path instead.
          console.warn(`[SyncEngine] rename source missing remotely, uploading ${op.new_path} instead`);
          // Left at the remote as another device's: it comes here (above).
          if (op.expectedRemote?.kind === "absent") this.fullListingWished = true;
          let directory = false;
          try {
            directory = (await this.vault.getFileInfo?.(op.new_path))?.isDirectory ?? false;
          } catch (err: any) {
            if (err.name !== 'VaultFileNotFoundError') throw err;
            // A later rename/delete may already have removed this local path.
            await this.queue.markSynced(op.id, op.file_path, op.new_path);
            consecutiveFailures = 0;
            continue;
          }
          if (directory) {
            if (!this.target.createVaultFolder) throw new Error("Sync target cannot recover a missing rename source folder");
            // A partial walk must not masquerade as a complete recovery.
            const report = this.vault.listDirReport ? await this.vault.listDirReport(op.new_path, true) : null;
            if (report?.skipped.length) throw new Error("Cannot recover renamed folder: local entries could not be read");
            const entries = report?.files ?? await this.vault.listDir(op.new_path, true);
            await this.target.createVaultFolder(op.new_path);
            for (const entry of entries) {
              if (entry.path.startsWith(".plainva") || isWorkspaceNamespacePath(entry.path) || entry.path.includes(".CONFLICT")) continue;
              if (entry.isDirectory) await this.queue.queueMkdir(entry.path);
              else await this.queue.queueWrite(entry.path, { force: true });
            }
            // Children are durable queue entries before the parent MOVE retires;
            // a restart or failed child upload can resume without losing them.
            await this.queue.markSynced(op.id, op.file_path, op.new_path);
            consecutiveFailures = 0;
            continue;
          }
          // Nothing of a file that is still to be compared with the remote copy
          // goes up (`SyncState.recheck`) — not this way either: a MOVE whose
          // answer was lost has put the server's copy under the new name, and
          // this upload would land on it. The MOVE is retired; the next listing
          // carries the file under its new name, or does not carry it, and then
          // the deletion mirror decides.
          if (this.stateRepo && (await this.stateRepo.getSyncState(op.new_path))?.recheck) {
            console.warn(`[SyncEngine] rename source missing remotely; ${op.new_path} is compared with the remote copy before anything of it goes up`);
            await this.queue.markSynced(op.id, op.file_path, op.new_path);
            consecutiveFailures = 0;
            continue;
          }
          // A move whose source this device knew (the move carries no
          // expectation then) finds the source gone: the row at the new name,
          // moved there with it, describes the copy at the old name, never one
          // at the new name. The move goes as a refused one does
          // (`replaceRefusedRename`): the old name is deleted on the version
          // this device saw there, the new name goes up as a file of its own,
          // expecting no file, and the reconcile compares it with what lies
          // there. Uploaded on the moved row instead, it replaced another
          // device's note created under the new name meanwhile — without a
          // condition, or, on the old name's version, refused and then taken
          // for unchanged by the reconcile, which replaced the moved note with
          // that one (seed 1896 of the oracle over chains without the app).
          // A row with a base is one with a hash or a marker of it, as
          // elsewhere in the queue: an attachment's row carries the hash of its
          // bytes, no text.
          const movedRow = this.stateRepo && op.expectedRemote?.kind !== "absent" ? await this.stateRepo.getSyncState(op.new_path) : null;
          if (this.stateRepo && (movedRow?.base_sha256 || movedRow?.base_etag)) {
            console.warn(`[SyncEngine] rename source missing remotely; ${op.new_path} goes up as a file of its own and is compared with what lies there`);
            await this.queue.replaceRefusedRename(op, proven, (path) => this.vault.exists(path));
            this.reconcileAgain.add(op.new_path);
            consecutiveFailures = 0;
            continue;
          }
          let content: Uint8Array;
          const contentAt = Date.now();
          try {
            content = await this.vault.readBinaryFile(op.new_path);
          } catch (err: any) {
            if (err.name === 'VaultFileNotFoundError') {
              // Local file is gone too (a delete op follows in the queue) — nothing to upload.
              await this.queue.markSynced(op.id, op.file_path, op.new_path);
              consecutiveFailures = 0;
              continue;
            }
            throw err;
          }
          // The upload expects what the row at the new name knows — this
          // device's own version, which it may overwrite, or no file, where
          // another device's is not replaced:
          // - for a move whose source this device did not know (`absent`).
          //   Not the move's `absent`: the new name may hold a version this
          //   device synced (a note deleted and a new one moved onto its name);
          // - for any move whose row at the new name carries no base: this
          //   device never saw a version there. A move counts as known when an
          //   upload of its source went out without an answer (the push
          //   journal) — that upload may also never have reached the server,
          //   and the missing source says so. Uploading without a condition
          //   then replaced another device's note created under the name
          //   meanwhile (review 2 of loeschen-ohne-basis, H1).
          // A move of a known source onto a row with a base went above.
          const rowAtNew = this.stateRepo ? await this.stateRepo.getSyncState(op.new_path) : null;
          const uploadExpects = this.stateRepo ? expectedRemoteOf(rowAtNew) : op.expectedRemote;
          // A version this device deleted at the new name before moving the
          // file there (`SyncQueue.movedOver`): the remote still holds it where
          // the deletion settled only as "the name is still here". The upload
          // replaces exactly that version, and another device's stays.
          const over = this.stateRepo && uploadExpects?.kind === "absent" ? await this.queue.movedOver(op.new_path) : null;
          const movedFrom = op.file_path;
          op = { ...op, operation: "write", file_path: op.new_path, new_path: undefined, content, expectedRemote: over?.base_etag ? { kind: "marker", marker: over.base_etag } : uploadExpects };
          pushedSha = await sha256Bytes(content);
          if (this.stateRepo) {
            await this.queue.uploadReplacedDeleted(op.file_path, contentAt);
            await this.stateRepo.setPendingPushSha(op.file_path, pushedSha);
          }
          try {
            // A service whose uploads carry no condition on a version (Drive:
            // `remoteEtag`) is asked right before, the window of one request,
            // as for its deletions and its regular uploads (3b above): the
            // upload replaces only the version it expects — the one this
            // device deleted at the name (`over`), or the one its row there
            // knows — never another device's version put there since (Drive
            // overwrote it: a note deleted, a new note moved onto its name).
            const expects = op.expectedRemote;
            if (expects?.kind === "marker" && this.target.remoteEtag && (await this.target.remoteEtag(op.file_path)) !== expects.marker) {
              throw new RemoteChangedError(op.file_path, "found before the upload");
            }
            result = await this.target.push(op);
          } catch (err) {
            if (!isRemoteChanged(err)) throw err;
            // The new name holds a file this upload did not expect — another
            // device's (loeschen-ohne-basis, review F2). The move retires, and
            // the new name goes as an upload of its own, which the next
            // cycle's reconcile compares with that file first, as any refused
            // upload (above): merged, or kept as a conflict copy. Not retried
            // as a move: it would only meet the same file, until it needed a
            // person, and the name would never be compared meanwhile. The
            // upload is queued, not only left to that reconcile: it outlives
            // a restart before it.
            console.warn(`[SyncEngine] not uploading ${op.file_path} for the move from ${movedFrom}: ${(err as Error).message}; it is compared with the remote copy first`);
            if (this.stateRepo) await this.stateRepo.clearPendingPushSha(op.file_path);
            await this.queue.markSynced(op.id, movedFrom, op.file_path);
            await this.queue.queueWrite(op.file_path);
            this.reconcileAgain.add(op.file_path);
            consecutiveFailures = 0;
            continue;
          }
        }
        const syncedPath = op.operation === "rename" && op.new_path ? op.new_path : op.file_path;
        // An upload a deletion of its name overtook carried another file's
        // bytes; what it put there is that deletion's to remove
        // (`SyncQueue.uploadWentForDeletion`), not the row's at the name.
        const overtaken = op.operation === "write" && this.stateRepo && (pushedSha || op.content)
          ? await this.queue.deletionAfterUpload(op.id, op.file_path)
          : null;
        // The row at the path of a deletion whose own row gave way there
        // (`SyncQueue.giveWay`) describes the file moved onto the name since,
        // not the copy that went: it stays (seed 993 of the reviewer's oracle).
        const otherFilesRow = op.operation === "delete" && (await this.rowGaveWay(op));
        console.log(`[SyncEngine] pushed ${op.operation} ${op.file_path}`);
        this.refusals.delete(syncedPath);
        // A deletion's marked row, moved on from under it, described the copy
        // it removed.
        await this.queue.markSynced(op.id, op.file_path, syncedPath, op.operation === "delete" ? "gone" : undefined);
        await this.queue.forgetMovedOver(op.file_path, syncedPath);

        // A delete is only safe to forget once the remote delete succeeded; clean the
        // sync_state here (the indexer no longer purges it eagerly, to avoid resurrection).
        if (this.stateRepo && op.operation === "delete" && !otherFilesRow) {
          await this.queue.forgetRowAt(op.file_path);
        }

        // A folder has no sync row (F60): the listing never carries one, and a
        // row the move of a folder recorded counted as a missing file in every
        // listing from then on — the listing looked incomplete, and no
        // deletion was mirrored any more.
        const folderMoved = (op.operation === "rename" || op.operation === "mkdir") && this.stateRepo
          && (await (async () => {
            try {
              return (await this.vault.getFileInfo?.(syncedPath))?.isDirectory === true;
            } catch {
              // silent: a path that cannot be asked about is no folder here; its state is recorded as before.
              return false;
            }
          })());
        const uploadedSha = overtaken ? pushedSha ?? await sha256Bytes(op.content!) : null;
        if (overtaken && !overtaken.brought && this.stateRepo) {
          await this.queue.uploadWentForDeletion(overtaken.id, syncedPath, false, result?.etag ?? null, uploadedSha!);
        }
        if (overtaken?.brought && this.stateRepo) {
          await this.queue.uploadWentForDeletion(overtaken.id, syncedPath, true, result?.etag ?? null, uploadedSha!);
        } else if (folderMoved && this.stateRepo) {
          await this.stateRepo.deleteSyncState(syncedPath);
        } else if (this.stateRepo) {
           const etag = result && result.etag ? result.etag : null;
           // Persist the remote id/etag for providers that return one (Drive always; many
           // WebDAV servers omit the ETag header on PUT). Only touch remote_etag when we
           // actually got one.
           if (op.operation === "rename" && (await this.queue.unknownFileMovedOntoLater(op, syncedPath))) {
             // A file the remote never had is moved onto the new name after
             // this move was queued: the version this move put there is not
             // its version. Recorded at the name, that file's upload took it
             // for one it had seen and replaced it unconditionally
             // (`expectedRemoteOf`) — another device's note this move had
             // carried there was lost (chain 41063 of the second review's
             // oracle `ore`). Nothing is recorded, and that upload meets what
             // lies there as any other device's file. A synced file moved
             // there later keeps the marker as before: without it, the next
             // pull took the version at the name for one of a new file and
             // wrote it over the moved note here (chains 326 and 496 of the
             // oracle over chains without the app).
           } else if (etag && op.operation === "rename" && knownBeforeMove && etag !== knownBeforeMove) {
             // A move takes the remote's version along, which may be newer
             // than the one this device knows — another device changed the
             // file in between (F44). That marker is not this device's: the
             // row keeps the one it knows, and the path is reconciled with
             // the remote in the next pull, which brings the newer version.
             await this.stateRepo.updateRemoteState(syncedPath, knownBeforeMove, (result && result.remoteId) ?? null, Date.now());
             this.reconcileAgain.add(syncedPath);
           } else if (etag) {
             await this.stateRepo.updateRemoteState(syncedPath, etag, (result && result.remoteId) ?? null, Date.now());
           }

           // A streamed write has no buffer — but its base MUST still advance,
           // or the next cycle would reconcile against a stale base and push
           // the same file forever.
           if (op.operation === "write" && (op.content || op.contentRef)) {
             // Computed once, above, on the very bytes that were pushed.
             const shaStr = pushedSha ?? await sha256Bytes(op.content!);

             // Advance the merge base to the just-pushed content. This MUST happen even
             // when the server returns no ETag on PUT: if the base never advances, the next
             // pull reconciles the user's *next* local edit against a stale base and
             // produces spurious .CONFLICT files (and overwrites local config such as a
             // .base file's view settings). Without an etag we leave remote_etag untouched;
             // the next pull reconciles once (local == base -> fast-forward, no conflict)
             // and records the etag then.
             //
             // Hash, ETag, text and the local marker in one statement
             // (`recordSyncedBase`, Sammelplan § 3.102 no. 7).
             //
             // Only text files keep a base_text for 3-way merge; decoding binary content
             // to text would corrupt the stored base. Guarded (P1 conflict-race):
             // local_sha256 is only adopted while it still equals the value read at
             // push start — a save that landed during the upload keeps its newer hash
             // (the base still advances unconditionally).
             //
             // The base is the file's text as every adapter reads it, mark
             // included: without it the base no longer hashed to the bytes
             // that were pushed, and the next change from elsewhere found
             // "no base version" for a file that starts with a mark.
             //
             // And it is a text only where the pushed bytes ARE one
             // (`mergeableText`). A `.csv` in Windows-1252 got the lossy
             // decode of its bytes as its base here — a text that hashes to
             // nothing that was ever pushed, kept for the next merge.
             //
             // A streamed file has no text in hand: decoding megabytes just to
             // store them would undo the point of streaming. Its row holds no
             // text from here on — the text of the version before, which it
             // used to keep under the new hash, is the text of another version
             // (§ 3.102 no. 2).
             const textContent = op.content ? mergeableText(syncedPath, op.content) : null;
             // Bytes in hand that are no UTF-8 under a name that says text: the row says so (§ 3.86 no. 2).
             const notText = !!op.content && textContent === null && isTextFile(syncedPath);
             await this.stateRepo.recordSyncedBase(syncedPath, { sha256: shaStr, etag, text: textContent, notText }, { sha256: shaStr, expected: expectedLocalSha });
             // The push round-trip completed and the base advanced: retire the
             // push-journal entry (see setPendingPushSha above).
             await this.stateRepo.clearPendingPushSha(syncedPath);
           }
        }
        consecutiveFailures = 0;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`[SyncEngine] push failed for ${op.operation} ${op.file_path}: ${message}`);
        const nextRetryCount = op.retry_count + 1;
        if (nextRetryCount >= this.maxRetryCount) {
          await this.queue.markRequiresManualIntervention(op.id, message);
        } else {
          // Exponential backoff strategy: 10s, 30s, 2m, 5m, 10m
          const backoffMinutes = [0.166, 0.5, 2, 5, 10];
          const index = Math.min(op.retry_count, backoffMinutes.length - 1);
          const delayMs = backoffMinutes[index] * 60 * 1000;
          const nextRetryAt = Date.now() + delayMs;

          await this.queue.incrementRetry(op.id, nextRetryAt, message);
        }

        // One failing file must not block the push of all the others (they are
        // independent) — but a failure streak means the provider itself is down.
        consecutiveFailures++;
        if (consecutiveFailures >= this.maxConsecutiveFailures) break;
      }
    }
    // A count belongs to one run of refusals of a file's upload: once no write
    // of the path waits any more — uploaded, retired because the file went,
    // superseded by a move or a deletion — the next run starts at zero.
    for (const path of [...this.refusals.keys()]) {
      if (!refusedThisPass.has(path) && !(await this.queue.hasPendingOperation(path))) this.refusals.delete(path);
    }
  }

  /** Does the queue still hold deletions of paths below `folder`? */
  private async ownDeletionsBelow(folder: string): Promise<boolean> {
    const prefix = folder + "/";
    return (await this.queue.getPendingDeletePaths()).some((path) => path.startsWith(prefix));
  }

  /**
   * The uploads of this device whose answers never came and that a move was
   * queued on (`own_uploads`), by their paths at its source, where the remote
   * holds the bytes of every one of them: for a file one download, for a
   * folder one per such file below it. Asked only for a move queued on those
   * uploads alone (`REMOTE_KNOWN_IF_OWN_UPLOAD`). Nothing recorded, a file
   * missing, other bytes, or a file the service will not hand out
   * (`UnsyncableFileError`, not this device's text): null, and the move goes
   * as one of a file the remote never had from this device. No answer decides
   * nothing: the error goes up, and the move waits and asks again like any
   * push that failed (nachzug, F1), until its last attempt: that one goes as
   * unknown rather than wait for a person (nachzug 2, Q2a). Named limit: a folder some of whose
   * uploads arrived and some not moves as unknown; the copies that arrived
   * stay at the old name and come here as the remote's files.
   */
  private async provenOwnUploads(op: SyncOperation): Promise<Map<string, string> | null> {
    let uploads: unknown;
    try {
      uploads = op.own_uploads ? JSON.parse(op.own_uploads) : {};
    } catch {
      return null;
    }
    // Valid JSON that is no record (`null`, a list, a number) is as broken as invalid JSON.
    if (typeof uploads !== "object" || uploads === null || Array.isArray(uploads)) return null;
    const proven = new Map<string, string>();
    for (const [below, sha] of Object.entries(uploads as Record<string, string>)) {
      const path = below ? `${op.file_path}/${below}` : op.file_path;
      let bytes: Uint8Array | null;
      try {
        bytes = await this.target.download(path);
      } catch (err) {
        if (err instanceof UnsyncableFileError) return null;
        // The last attempt before the move would wait for a person: it goes
        // as unknown instead, and holds up no write behind it (nachzug 2, Q2a).
        if (op.retry_count + 1 >= this.maxRetryCount) {
          console.warn(`[SyncEngine] could not compare ${op.file_path} with this device's uploads, the last time: ${(err as Error).message}; it moves as a file the remote never had from here`);
          return null;
        }
        throw err;
      }
      if (!bytes || (await sha256Bytes(bytes)) !== sha) return null;
      proven.set(path, sha);
    }
    return proven.size > 0 ? proven : null;
  }

  /**
   * A deletion the remote refused because its marker moved (A1), asked once
   * more: if the remote still holds the very bytes this device saw last — a
   * re-upload of the same bytes, a change of the server's metadata — the
   * file is deleted on the marker of that answer, and true is returned. Any
   * other answer leaves the deletion refused (false), and the file comes
   * back here (F44 no. 3).
   */
  /**
   * The row whose version a deletion expects at the remote: the one it marked
   * when it was queued, where that row no longer lies at its path (moved on
   * with the file, or gave way there to another file's row); else the row at
   * its path.
   */
  /** Whether the row this deletion marked gave way at its path to another file's row (`SyncQueue.giveWay`). */
  private async rowGaveWay(op: SyncOperation): Promise<boolean> {
    return (await this.queue.owedRowOf(op.id))?.path === null;
  }

  private async rowOfDeletion(op: SyncOperation): Promise<{ base_etag: string | null } | null> {
    const owed = await this.queue.owedRowOf(op.id);
    if (owed && owed.path !== op.file_path) return owed;
    return (this.stateRepo ? await this.stateRepo.getSyncState(op.file_path) : null) ?? owed;
  }

  /** The SHA-256 of the bytes the remote holds at `path`; null where that is not known. */
  private async remoteSha(path: string): Promise<string | null> {
    const bytes = await this.target.download(path).catch(() => null);
    return bytes ? sha256Bytes(bytes) : null;
  }

  private async deleteWhereOnlyTheMarkerMoved(op: SyncOperation): Promise<boolean> {
    // The bytes this device saw last: its base, or — for a file whose upload
    // went out but whose answer never came (the push journal) — those of that
    // upload: the remote copy is then this device's own.
    //
    // Where the row moved on with the file, the one this deletion marked, with
    // either of the two (abgleich-eigene-notiz-verloren): a move of its folder
    // gives the copy a new marker on some services (S3 copies), and an upload
    // whose answer never came leaves the base on the version before it.
    const owed = await this.queue.owedRowOf(op.id);
    const state = owed && owed.path !== op.file_path ? null : this.stateRepo ? await this.stateRepo.getSyncState(op.file_path) : null;
    // Both, also at the path: an upload whose answer never came may have
    // replaced the base's version at the remote with this device's own
    // (seed 2682: the deletion was refused there, and the note came back).
    // And the version this device deleted at the name before it moved another
    // file there (`SyncQueue.movedOver`): the remote may still hold it, where
    // the move never arrived (seed 752 of the reviewer's oracle).
    const over = await this.queue.movedOver(op.file_path);
    const ours = state
      ? [state.base_sha256, state.pending_push_sha, over?.base_sha256]
      : [owed?.base_sha256, owed?.pending_push_sha, over?.base_sha256];
    if (!ours.some(Boolean) || !this.target.stat) return false;
    const found = await this.target.stat(op.file_path);
    if (!found?.etag) return false;
    const bytes = await this.target.download(op.file_path);
    if (!bytes || !ours.includes(await sha256Bytes(bytes))) return false;
    try {
      await this.target.push({ ...op, expectedRemote: { kind: "marker", marker: found.etag } });
      return true;
    } catch (err) {
      if (isRemoteChanged(err)) return false;
      throw err;
    }
  }

}
