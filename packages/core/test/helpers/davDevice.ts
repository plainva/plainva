import { afterEach, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { realSqlite } from "./realSqlite.js";
import { byteExactDav, type ByteExactDav, type ByteExactDavOptions } from "./byteExactDav.js";
import { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";
import { BackupVaultAdapter } from "../../src/vault/BackupVaultAdapter.js";
import { QueueingVaultAdapter } from "../../src/vault/QueueingVaultAdapter.js";
import { ConflictAwareVaultAdapter } from "../../src/vault/ConflictAwareVaultAdapter.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { VaultIndexer } from "../../src/vault/VaultIndexer.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { SyncWorker } from "../../src/sync/SyncWorker.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import type { ISyncTarget } from "../../src/sync/ISyncTarget.js";
import type { VaultFileInfo } from "../../src/vault/IVaultAdapter.js";

/**
 * One device of a two-device sync test: the real core (adapter chain,
 * indexer, queue, engine, worker, WebDAV target, SQLite, a real folder)
 * against a shared byte-exact in-memory WebDAV server. Files changed with
 * `put`/`remove`/`removeDir` are changed past the app, as another program
 * would; `app` writes through the chain.
 */
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
});

export async function walk(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).replace(/\\/g, "/");
    if (rel.startsWith(".")) continue;
    if (entry.isDirectory()) out.push(...await walk(full, base));
    else out.push(rel);
  }
  return out.sort();
}

export async function device(dav: ByteExactDav, options: {
  queueing?: ConstructorParameters<typeof QueueingVaultAdapter>[2];
  /** Acts as a remote that refuses to delete a folder holding a file (as S3 does). */
  deletesFolderOnlyWhileEmpty?: boolean;
  hides?: (rel: string) => boolean;
  /** false: the target never rests a cycle on the vault folder's tag (no store for it: every cycle lists, as before L7b). */
  shortcut?: boolean;
  /** The store the target keeps its folder-tag evidence and contradictions in, instead of this device's own. */
  meta?: import("../../src/sync/ISyncTarget.js").SyncMetaStore;
} = {}) {
  const target = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, (input, init) => dav.fetch(input, init));
  target.allowRootCreation = false;
  if (options.shortcut === false) (target as { useSyncMeta?: unknown }).useSyncMeta = undefined;
  // A store of its own, kept by the test across "restarts" (a new device on the same vault state).
  if (options.meta) {
    const meta = options.meta;
    const own = target.useSyncMeta.bind(target);
    (target as { useSyncMeta?: unknown }).useSyncMeta = () => own(meta);
  }
  if (options.deletesFolderOnlyWhileEmpty) (target as { deletesFolderOnlyWhileEmpty?: boolean }).deletesFolderOnlyWhileEmpty = true;
  return deviceOn(target, options);
}

/** A local vault whose `listDir` leaves out what `hides` names, as the shells' listings do. */
class HidingVaultAdapter extends LocalVaultAdapter {
  constructor(root: string, private readonly hides: (rel: string) => boolean) { super(root); }
  override async listDir(p = "", recursive = false): Promise<VaultFileInfo[]> {
    const base = p ? p + "/" : "";
    return (await super.listDir(p, recursive)).filter((e) => !this.hides(e.path.startsWith(base) ? e.path.slice(base.length) : e.path));
  }
}

/** The same device against any target (a Drive fake, say). */
export async function deviceOn(target: ISyncTarget, options: {
  queueing?: ConstructorParameters<typeof QueueingVaultAdapter>[2];
  /** Paths below a folder its listing leaves out (the phone: every dot-named entry). */
  hides?: (rel: string) => boolean;
} = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-dav-device-"));
  const db = await realSqlite();
  closers.push(async () => {
    await db.close();
    await fs.rm(root, { recursive: true, force: true });
  });
  const raw = options.hides ? new HidingVaultAdapter(root, options.hides) : new LocalVaultAdapter(root);
  await raw.initialize();
  const backup = new BackupVaultAdapter(raw);
  const queue = new SyncQueue(db);
  const repo = new SyncStateRepository(db);
  const app = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(backup, queue, options.queueing), repo);
  let queued: Promise<unknown> = Promise.resolve();
  const later = (work: () => Promise<unknown>) => { queued = queued.then(work); };
  const indexer = new VaultIndexer(raw, db, {
    isOwnWrite: (p, sha256) => app.wasWrittenByUs(p, sha256),
    onExternalModification: (p) => later(() => queue.queueWrite(p)),
    onNewLocalFile: (p) => later(() => queue.queueWrite(p)),
    onLocalFileDeleted: (p) => later(() => queue.queueDelete(p)),
  });
  const engine = new SyncEngine(queue, target, app, repo);
  const worker = new SyncWorker(engine, target, repo, backup, queue, 60_000);
  (worker as unknown as { isRunning: boolean }).isRunning = true;
  const pulled: string[] = [];
  worker.onFilesChanged = (paths) => void pulled.push(...paths);
  const file = (p: string) => path.join(root, p);
  return {
    app, repo, queue, indexer, db,
    /** The worker itself and the adapter below the chain (the sideband's), for tests that attach a settings runner. */
    worker, raw: backup, target,
    async cycle() {
      await indexer.indexVaultFull();
      await queued;
      await worker.runCycle();
      for (const p of pulled.splice(0)) await indexer.indexPath(p);
      await queued;
    },
    async put(p: string, text: string) {
      await fs.mkdir(path.dirname(file(p)), { recursive: true });
      await fs.writeFile(file(p), text, "utf8");
    },
    /** Another program removes the file, past the app (the indexer queues the deletion). */
    async remove(p: string) { await fs.rm(file(p)); },
    /** Another program removes the folder and everything in it, past the app. */
    async removeDir(p: string) { await fs.rm(file(p), { recursive: true }); },
    async makeDir(p: string) { await fs.mkdir(file(p), { recursive: true }); },
    async exists(p: string) { return fs.stat(file(p)).then(() => true, () => false); },
    async text(p: string) { return fs.readFile(file(p), "utf8"); },
    async files() { return walk(root); },
  };
}

export function world(options?: ByteExactDavOptions) {
  if (!process.env.PLAINVA_DEBUG_SYNC) {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  }
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const dav = byteExactDav(undefined, options);
  const remote = (p: string) => {
    const f = dav.files.get(p);
    return f ? new TextDecoder().decode(f.bytes) : null;
  };
  return { dav, remote };
}

