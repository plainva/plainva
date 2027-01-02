import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { vi } from "vitest";
import { realSqlite } from "./realSqlite.js";
import { byteExactDav } from "./byteExactDav.js";
import { dropboxApiFake } from "./dropboxApiFake.js";
import { driveApiFake } from "./driveApiFake.js";
import { s3Bucket } from "./s3BucketFake.js";
import type { ISyncTarget, SyncOperation } from "../../src/sync/ISyncTarget.js";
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
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";

/**
 * Two devices on one fake server, with the app's indexer driven as the shells
 * drive it, and pushes that fail before the remote sees them or after it
 * applied them (the answer lost). Forms of the third review of
 * abgleich-eigene-notiz-verloren (`chains-third-review.test.ts`).
 */

const closers: Array<() => Promise<void>> = [];
/** Closes what the chains opened: call after each test. */
export async function closeChains(): Promise<void> {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
}

export type Kind = "webdav" | "drive" | "dropbox" | "s3";
export const KINDS: Kind[] = ["drive", "dropbox", "webdav", "s3"];
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const enc = new TextEncoder();

export function server(kind: Kind) {
  let requests = 0;
  const count = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A): R => { requests++; return f(...a); };
  if (kind === "webdav") {
    const dav = byteExactDav();
    const url = (q: string) => `${dav.url}${q.split("/").map(encodeURIComponent).join("/")}`;
    const fetchFn = count(dav.fetch);
    return {
      requests: () => requests,
      target: () => { const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, fetchFn); t.allowRootCreation = false; return t as ISyncTarget; },
      files: () => Object.fromEntries([...dav.files.entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v.bytes)])),
      put: async (p: string, t: string) => {
        const parts = p.split("/");
        for (let i = 1; i < parts.length; i++) await dav.fetch(`${url(parts.slice(0, i).join("/"))}/`, { method: "MKCOL" });
        await dav.fetch(url(p), { method: "PUT", body: enc.encode(t) });
      },
    };
  }
  if (kind === "drive") {
    const drive = driveApiFake();
    const fetchFn = count(drive.fetchFn);
    return {
      requests: () => requests,
      target: () => new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn) as ISyncTarget,
      files: () => Object.fromEntries([...drive.files().entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v)])),
      put: async (p: string, t: string) => { drive.put(p, enc.encode(t)); },
    };
  }
  if (kind === "s3") {
    const b = s3Bucket();
    const fetchFn = count(b.fetchFn);
    const CREDS = { endpoint: "http://127.0.0.1:9000", region: "us-east-1", bucket: "vault", accessKeyId: "k", secretAccessKey: "s" };
    return {
      requests: () => requests,
      target: () => new S3SyncTarget(CREDS as never, fetchFn as never, 30000) as ISyncTarget,
      files: () => Object.fromEntries([...b.objects.entries()].filter(([k]) => !k.startsWith(".plainva") && !k.endsWith("/")).map(([k, v]) => [k, text(v.body)])),
      put: async (p: string, t: string) => { b.objects.set(p, { body: enc.encode(t), etag: `x${Math.random().toString(36).slice(2)}`, at: Date.now() }); },
    };
  }
  const box = dropboxApiFake({ writeMs: 0, retryAfter: "0.001" });
  const fetchFn = count(box.fetchFn);
  return {
    requests: () => requests,
    target: () => new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" } as never, fetchFn) as ISyncTarget,
    files: () => Object.fromEntries([...box.files().entries()].filter(([k]) => !k.includes("/.plainva")).map(([k, v]) => [k.replace(/^\/Plainva\//, ""), text(v)])),
    put: async (p: string, t: string) => { box.put(`/Plainva/${p}`, t); },
  };
}

async function localFiles(root: string, dir = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await localFiles(root, rel));
    else out[rel] = await fs.readFile(path.join(root, rel), "utf8");
  }
  return out;
}

/** The push of the target fails: `before` the remote sees it, or `after` it applied it (the answer is lost). */
interface PushGate { failAfter: number; pushes: number; mode: "before" | "after" }

function gated(real: ISyncTarget, gate: PushGate): ISyncTarget {
  return new Proxy(real as object, {
    get(t, k) {
      if (k === "push") {
        return async (op: SyncOperation) => {
          gate.pushes++;
          if (gate.pushes > gate.failAfter) {
            if (gate.mode === "after") await (t as ISyncTarget).push(op);
            throw new Error(`injected push failure (${gate.mode})`);
          }
          return (t as ISyncTarget).push(op);
        };
      }
      const v = (t as Record<string | symbol, unknown>)[k];
      return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
    set(t, k, v) { (t as Record<string | symbol, unknown>)[k] = v; return true; },
  }) as ISyncTarget;
}

/** One device; `restart()` builds the app anew on the same database and folder (memory gone, queue kept). */
export async function device(makeTarget: () => ISyncTarget) {
  for (const m of ["log", "warn", "info", "error"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-third-review-"));
  closers.push(async () => { await fs.rm(root, { recursive: true, force: true }); });
  const db = await realSqlite();
  closers.push(async () => { await db.close(); });
  const gate: PushGate = { failAfter: Infinity, pushes: 0, mode: "before" };
  const build = async () => {
    const raw = new LocalVaultAdapter(root);
    await raw.initialize();
    const backup = new BackupVaultAdapter(raw);
    const queue = new SyncQueue(db);
    const repo = new SyncStateRepository(db);
    const app = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(backup, queue), repo);
    let queued: Promise<unknown> = Promise.resolve();
    const later = (work: () => Promise<unknown>) => { queued = queued.then(work); };
    const indexer = new VaultIndexer(raw, db, {
      isOwnWrite: (p, sha256) => app.wasWrittenByUs(p, sha256),
      onExternalModification: (p) => later(() => queue.queueWrite(p)),
      onNewLocalFile: (p) => later(() => queue.queueWrite(p)),
      onLocalFileDeleted: (p) => later(() => queue.queueDelete(p)),
    });
    const target = gated(makeTarget(), gate);
    const engine = new SyncEngine(queue, target, app, repo);
    const worker = new SyncWorker(engine, target, repo, backup, queue, 60_000);
    (worker as unknown as { isRunning: boolean }).isRunning = true;
    worker.onFirstCycleComplete = () => { later(() => queue.enqueueLocalOnlyFiles()); };
    const pulled: string[] = [];
    worker.onFilesChanged = (paths) => void pulled.push(...paths);
    return { app, queue, repo, indexer, worker, engine, pulled, settled: () => queued };
  };
  let parts = await build();
  const d = {
    db, root, gate,
    get app() { return parts.app; },
    get queue() { return parts.queue; },
    get indexer() { return parts.indexer; },
    async cycle() {
      await parts.worker.runCycle();
      for (const p of parts.pulled.splice(0)) await parts.indexer.indexPath(p);
      await parts.settled();
    },
    async restart() {
      parts = await build();
      await parts.indexer.indexVaultFull();
      await parts.settled();
    },
    async first() { await parts.indexer.indexVaultFull(); await parts.settled(); await d.cycle(); },
    async settle(n = 4) { for (let i = 0; i < n; i++) await d.cycle(); },
    files: () => localFiles(root),
    idx: {
      write: async (p: string) => { await parts.indexer.indexPath(p); await parts.settled(); },
      moved: async (from: string, to: string) => { await parts.indexer.relocatePathInIndex(from, to); await parts.indexer.indexPath(to); await parts.settled(); },
      movedFolder: async (from: string, to: string) => { await parts.indexer.relocatePathInIndex(from, to); await parts.indexer.indexVaultFull("folder moved in the app"); await parts.settled(); },
      removed: async (p: string) => { await parts.indexer.removePathFromIndex(p); await parts.settled(); },
      full: async () => { await parts.indexer.indexVaultFull("folder deleted in the app"); await parts.settled(); },
    },
  };
  return d;
}

