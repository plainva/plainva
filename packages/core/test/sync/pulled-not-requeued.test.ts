import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { realSqlite } from "../helpers/realSqlite.js";
import { byteExactDav, type ByteExactDav } from "../helpers/byteExactDav.js";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.js";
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
import { DeletionJournal } from "../../src/sync/deletionJournal.js";
import { OwnDeletionRegister } from "../../src/sync/ownDeletions.js";

/**
 * A file the sync just pulled is not announced for an upload (sync
 * throughput, lever A5). Its sync row has a base the sync recorded, the
 * file's hash is that base and the row names the remote's version: the next
 * cycle would only have read it, hashed it, found it equal and taken it off
 * the queue again (SyncEngine, "already in sync with the server") — after a
 * first sync of 2 000 notes, a second pass "up 1 … 2 000" that sent nothing.
 *
 * Whatever the index cannot prove equal is announced as before. The oracle
 * runs every case twice on the real chain (disk, index, queue, engine,
 * worker, WebDAV): once as the shells run it now, once with every pulled
 * path queued for a write as before the lever (the old announcement of an
 * orphaned row is such a write). Both runs end with the same files, byte for
 * byte, on the device and on the server, with the same PUTs; only the queue
 * entries that sent nothing are gone.
 */

const closers: Array<() => Promise<void>> = [];
beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
});

type Variant = "now" | "before";

/** A device on its own folder and database, wired as the shells wire it. */
async function device(dav: ByteExactDav, id: string, variant: Variant = "now") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-pulled-"));
  closers.push(() => fs.rm(root, { recursive: true, force: true }));
  const db: IDatabaseAdapter = await realSqlite();
  closers.push(() => db.close());
  const raw = new LocalVaultAdapter(root);
  const backup = new BackupVaultAdapter(raw);
  const queue = new SyncQueue(db);
  const repo = new SyncStateRepository(db);
  const app = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(backup, queue), repo);
  const journal = new DeletionJournal(raw, id);
  const own = new OwnDeletionRegister();
  let queued: Promise<unknown> = Promise.resolve();
  const later = (work: () => Promise<unknown>) => { queued = queued.then(work); };
  const announced: string[] = [];
  let writesQueued = 0;
  const queueWrite = (p: string) => { writesQueued++; return queue.queueWrite(p); };
  const indexer = new VaultIndexer(raw, db, {
    isOwnWrite: (p, sha256) => app.wasWrittenByUs(p, sha256),
    onExternalModification: (p) => later(() => queueWrite(p)),
    onNewLocalFile: (p) => { announced.push(p); later(() => queueWrite(p)); },
    onLocalFileDeleted: (p, row) => {
      if (p.startsWith(".plainva")) return;
      if (own.consume(p, row)) return;
      later(() => queue.queueDelete(p));
    },
  });
  const target = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, dav.fetch);
  target.allowRootCreation = false;
  const engine = new SyncEngine(queue, target, app, repo);
  const worker = new SyncWorker(engine, target, repo, backup, queue, 60_000, { deletionJournal: journal, ownDeletions: own });
  (worker as unknown as { isRunning: boolean }).isRunning = true;
  const pulled: string[] = [];
  worker.onFilesChanged = (paths) => void pulled.push(...paths);
  await raw.initialize();
  await indexer.indexVaultFull("open");
  return {
    root, db, raw, app, queue, indexer, announced,
    get writesQueued() { return writesQueued; },
    /** The shells' answer to a pull: the pulled paths are read into the index. */
    async settle(how: "paths" | "full" = "paths") {
      const paths = pulled.splice(0);
      if (how === "full") await indexer.indexVaultFull("refresh");
      else for (const p of paths) await indexer.indexPath(p);
      if (variant === "before") for (const p of paths) later(() => queueWrite(p));
      await queued;
    },
    /** One cycle without reading what it pulled. */
    async pull() { await worker.runCycle(); },
    async cycle() { await worker.runCycle(); await this.settle(); },
  };
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);
async function filesIn(root: string, dir = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (rel.startsWith(".plainva")) continue;
    if (e.isDirectory()) Object.assign(out, await filesIn(root, rel));
    else out[rel] = await fs.readFile(path.join(root, rel), "utf8");
  }
  return out;
}
const remoteFiles = (dav: ByteExactDav) =>
  Object.fromEntries([...dav.files.entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v.bytes)]).sort());
const puts = (dav: ByteExactDav) => dav.log.filter((l) => l.startsWith("PUT ") && !l.includes(".plainva")).length;

const NOTES: Record<string, string> = {
  "Inbox/One.md": "# One\n",
  "Inbox/Two.md": "# Two\n\ntext\n",
  "Area/Topic/Three.md": "# Three\n",
};

/**
 * A device `a` uploads NOTES; a fresh device `b` pulls them, then `step`
 * runs on both; returns how each side ended up.
 */
async function scenario(variant: Variant, step: (a: Awaited<ReturnType<typeof device>>, b: Awaited<ReturnType<typeof device>>, dav: ByteExactDav) => Promise<void>) {
  const dav = byteExactDav();
  const a = await device(dav, "device-a");
  for (const [p, t] of Object.entries(NOTES)) await a.app.writeTextFile(p, t);
  await a.cycle();
  const b = await device(dav, "device-b", variant);
  await step(a, b, dav);
  // Both sides settle: a few more cycles, nothing left over.
  for (let i = 0; i < 3; i++) { await b.cycle(); await a.cycle(); }
  return {
    here: await filesIn(b.root),
    there: await filesIn(a.root),
    remote: remoteFiles(dav),
    puts: puts(dav),
    left: (await b.queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).map((op) => `${op.operation} ${op.file_path}`),
    writesQueued: b.writesQueued,
    announced: [...b.announced].sort(),
  };
}

/** Runs a case as the shells run it now and as before the lever: the same files and PUTs; returns both. */
async function oracle(step: Parameters<typeof scenario>[1]) {
  const now = await scenario("now", step);
  const before = await scenario("before", step);
  expect({ here: now.here, there: now.there, remote: now.remote, puts: now.puts, left: now.left })
    .toEqual({ here: before.here, there: before.there, remote: before.remote, puts: before.puts, left: before.left });
  expect(now.left).toEqual([]);
  return { now, before };
}

describe("a pulled file is not queued for an upload that sends nothing (lever A5)", () => {
  it("a first pull announces none of the files it pulled, and no cycle sends one back", async () => {
    const { now, before } = await oracle(async (_a, b) => { await b.cycle(); });
    expect(now.announced).toEqual([]);
    expect(now.writesQueued).toBe(0);
    expect(before.writesQueued).toBeGreaterThanOrEqual(Object.keys(NOTES).length);
    expect(now.here).toEqual(NOTES);
  });

  it("the files' rows in the index say synced, as the queue's skip left them", async () => {
    const dav = byteExactDav();
    const a = await device(dav, "device-a");
    for (const [p, t] of Object.entries(NOTES)) await a.app.writeTextFile(p, t);
    await a.cycle();
    const b = await device(dav, "device-b");
    await b.cycle();
    const rows = await b.db.query<{ path: string; sync_state: string }>("SELECT path, sync_state FROM files ORDER BY path");
    expect(rows.filter((r) => r.path in NOTES)).toEqual(Object.keys(NOTES).sort().map((p) => ({ path: p, sync_state: "synced" })));
  });

  it("a file changed here between the pull and the index is announced, and goes up", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      await b.raw.writeTextFile("Inbox/One.md", "# One\n\nchanged before the index read it\n");
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/One.md"]);
    expect(now.remote["Inbox/One.md"]).toBe("# One\n\nchanged before the index read it\n");
  });

  it("a pull that ended after writing a file and before writing its row: the file is announced as before", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      await b.db.execute("DELETE FROM sync_state WHERE path = ?", ["Inbox/Two.md"]);
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/Two.md"]);
  });

  it("a pull that ended after writing a row and before writing its file: what lies there is announced, nothing is lost", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      // The file is not the version the row names: an older text lies there.
      await b.raw.writeTextFile("Inbox/Two.md", "# Two\n\nan older text\n");
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/Two.md"]);
  });

  it("\"Vault neu einlesen\" after a pull: the full pass announces none of the pulled files", async () => {
    const { now } = await oracle(async (_a, b) => { await b.pull(); await b.settle("full"); });
    expect(now.announced).toEqual([]);
  });

  it("another device changed the same note meanwhile: this device takes its text, no upload, no conflict copy", async () => {
    const { now } = await oracle(async (a, b) => {
      await b.pull();
      await a.app.writeTextFile("Inbox/One.md", "# One\n\nchanged on the other device\n");
      await a.cycle();
      await b.settle();
    });
    expect(now.announced).toEqual([]);
    expect(now.here["Inbox/One.md"]).toBe("# One\n\nchanged on the other device\n");
    expect(Object.keys(now.here).filter((p) => p.includes("CONFLICT"))).toEqual([]);
  });

  it("a row with an upload under way (push journal) is announced as before", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      await b.db.execute("UPDATE sync_state SET pending_push_sha = 'f00' WHERE path = ?", ["Inbox/One.md"]);
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/One.md"]);
  });

  it("a row that names no version of the remote is announced as before", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      await b.db.execute("UPDATE sync_state SET remote_etag = NULL WHERE path = ?", ["Inbox/One.md"]);
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/One.md"]);
  });

  it("a pulled attachment is not announced either", async () => {
    const dav = byteExactDav();
    const a = await device(dav, "device-a");
    const bytes = new Uint8Array(4096).map((_, i) => (i * 7) % 256);
    await a.app.writeBinaryFile("Files/picture.png", bytes);
    await a.cycle();
    const b = await device(dav, "device-b");
    await b.cycle();
    expect(b.announced).toEqual([]);
    expect(b.writesQueued).toBe(0);
    expect(new Uint8Array(await fs.readFile(path.join(b.root, "Files/picture.png")))).toEqual(bytes);
  });

  it("a row left to be looked at again (recheck) is announced as before", async () => {
    const { now } = await oracle(async (_a, b) => {
      await b.pull();
      await b.db.execute("UPDATE sync_state SET recheck = 1 WHERE path = ?", ["Inbox/One.md"]);
      await b.settle();
    });
    expect(now.announced).toEqual(["Inbox/One.md"]);
  });

  it("a note deleted here and made anew with the same text while its deletion waits: announced, and the note stays on the server", async () => {
    const dav = byteExactDav();
    const a = await device(dav, "device-a");
    for (const [p, t] of Object.entries(NOTES)) await a.app.writeTextFile(p, t);
    await a.cycle();
    await a.app.deleteItem("Inbox/One.md", false, { confirmed: true });
    await a.indexer.indexVaultFull("open");
    await a.raw.writeTextFile("Inbox/One.md", NOTES["Inbox/One.md"]!);
    a.announced.length = 0;
    await a.indexer.indexPath("Inbox/One.md");
    expect(a.announced).toEqual(["Inbox/One.md"]);
    for (let i = 0; i < 3; i++) await a.cycle();
    expect(remoteFiles(dav)["Inbox/One.md"]).toBe(NOTES["Inbox/One.md"]);
    expect((await filesIn(a.root))["Inbox/One.md"]).toBe(NOTES["Inbox/One.md"]);
  });

  it("a vault whose sync keeps no rows here (an encrypted workspace) announces every new file as before", async () => {
    const dav = byteExactDav();
    const a = await device(dav, "device-a");
    await a.raw.writeTextFile("Inbox/New.md", "# New\n");
    await a.indexer.indexPath("Inbox/New.md");
    expect(a.announced).toEqual(["Inbox/New.md"]);
  });
});
