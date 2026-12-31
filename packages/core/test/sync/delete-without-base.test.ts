import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { realSqlite } from "../helpers/realSqlite.js";
import { byteExactDav } from "../helpers/byteExactDav.js";
import { dropboxApiFake } from "../helpers/dropboxApiFake.js";
import { driveApiFake } from "../helpers/driveApiFake.js";
import type { ISyncTarget, SyncOperation } from "../../src/sync/ISyncTarget.js";
import { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";
import { BackupVaultAdapter } from "../../src/vault/BackupVaultAdapter.js";
import { QueueingVaultAdapter } from "../../src/vault/QueueingVaultAdapter.js";
import { ConflictAwareVaultAdapter } from "../../src/vault/ConflictAwareVaultAdapter.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { initializeSchema } from "../../src/db/Schema.js";
import { VaultIndexer } from "../../src/vault/VaultIndexer.js";
import { MAX_OWN_UPLOADS, SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { SyncWorker } from "../../src/sync/SyncWorker.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";
import { s3Bucket } from "../helpers/s3BucketFake.js";

/**
 * A deletion or a move of a file this device never synced must not touch
 * what another device put on the server under that name meanwhile
 * (loeschen-ohne-basis, 2026-12-24): the device creates a note, deletes or
 * renames it before its next cycle — or while it is offline — and another
 * device creates a note of the same name ("Note 1", today's daily note) and
 * syncs first. Before, the deletion went unconditionally and took the other
 * device's note; the move took it along under the new name.
 *
 * The whole chain of one device runs here — the app's adapters, its index,
 * its queue, the engine and the worker — against the fakes of three services;
 * the other two (OneDrive, S3) answer in `conditional-delete-move-targets`.
 */

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
});

type Kind = "webdav" | "drive" | "dropbox" | "s3";
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const enc = new TextEncoder();
const THEIRS = "written on the other device\n";

function server(kind: Kind) {
  if (kind === "webdav") {
    const dav = byteExactDav();
    const url = (q: string) => `${dav.url}${q.split("/").map(encodeURIComponent).join("/")}`;
    return {
      target: () => { const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, dav.fetch); t.allowRootCreation = false; return t as ISyncTarget; },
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
    return {
      target: () => new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, drive.fetchFn) as ISyncTarget,
      files: () => Object.fromEntries([...drive.files().entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v)])),
      put: async (p: string, t: string) => { drive.put(p, enc.encode(t)); },
    };
  }
  if (kind === "s3") {
    const bucket = s3Bucket();
    const creds = { endpoint: "http://127.0.0.1:9000", region: "us-east-1", bucket: "vault", accessKeyId: "k", secretAccessKey: "s" };
    return {
      target: () => new S3SyncTarget(creds as never, bucket.fetchFn as never, 30000) as ISyncTarget,
      files: () => Object.fromEntries([...bucket.objects.entries()].filter(([k]) => !k.startsWith(".plainva") && !k.endsWith("/")).map(([k, v]) => [k, text(v.body)])),
      put: async (p: string, t: string) => { bucket.objects.set(p, { body: enc.encode(t), etag: `x${Math.random().toString(36).slice(2)}`, at: Date.now() }); },
    };
  }
  const box = dropboxApiFake({ writeMs: 0, retryAfter: "0.001" });
  return {
    target: () => new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" } as never, box.fetchFn) as ISyncTarget,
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

/** One device: the app's chain of adapters, its index, its queue, its worker. `root` reopens a vault folder. */
async function device(target: ISyncTarget, root?: string) {
  for (const m of ["log", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation(process.env.DIAG ? (...a: unknown[]) => void process.stdout.write(`LOG ${a.map(String).join(" ").slice(0, 300)}\n`) : () => undefined);
  if (!root) {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-delete-without-base-"));
    const made = root;
    closers.push(async () => { await fs.rm(made, { recursive: true, force: true }); });
  }
  const db = await realSqlite();
  closers.push(async () => { await db.close(); });
  const vault = root;
  let queued: Promise<unknown> = Promise.resolve();
  const later = (work: () => Promise<unknown>) => { queued = queued.then(work); };
  const build = async () => {
    const raw = new LocalVaultAdapter(vault);
    await raw.initialize();
    const backup = new BackupVaultAdapter(raw);
    const queue = new SyncQueue(db);
    const repo = new SyncStateRepository(db);
    const app = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(backup, queue), repo);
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
    return { app, queue, repo, indexer, engine, worker, pulled };
  };
  let parts = await build();
  return {
    get app() { return parts.app; },
    get queue() { return parts.queue; },
    get repo() { return parts.repo; },
    get indexer() { return parts.indexer; },
    get engine() { return parts.engine; },
    root, db,
    async cycle() {
      await parts.worker.runCycle();
      for (const p of parts.pulled.splice(0)) await parts.indexer.indexPath(p);
      await queued;
    },
    /** The app closed and opened again: what lived in memory is gone, the index and queue stay. */
    async restart() { parts = await build(); await parts.indexer.indexVaultFull(); await queued; },
    async first() { await parts.indexer.indexVaultFull(); await queued; await this.cycle(); },
    /** Cycles enough for one path's queued operations (one goes per cycle) and the pull after them. */
    async settle() { for (let i = 0; i < 4; i++) await this.cycle(); },
    files: () => localFiles(root),
  };
}

const CONFIRMED = { confirmed: true } as never;
/** The device's own files, without its backups. */
const own = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([k]) => !k.startsWith(".plainva")));

/** A target whose pushes fail after the first `pass` of them: `before` the remote sees one, or `after` it applied it (the answer is lost). */
function failing(real: ISyncTarget) {
  const gate = { pass: Infinity, pushes: 0, mode: "before" as "before" | "after" };
  const push = real.push.bind(real);
  real.push = async (op: SyncOperation) => {
    if (++gate.pushes > gate.pass) {
      if (gate.mode === "after") await push(op);
      throw new Error(`network: the push broke off (${gate.mode})`);
    }
    return push(op);
  };
  return { target: real, gate };
}

describe("chains through a refused or failed step, at four services (second review of loeschen-ohne-basis)", () => {
  for (const kind of ["webdav", "drive", "dropbox", "s3"] as const) {
    describe(kind, () => {
      it("a note changed and moved away, another note moved onto its name: the change goes up at the new name", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k.md", "K:v0\n");
        await d.app.writeTextFile("y.md", "Y:v0\n");
        await d.first(); await d.settle();
        await d.app.writeTextFile("k.md", "K:v1\n");
        await d.app.renameItem("k.md", "z.md");
        await d.app.renameItem("y.md", "k.md");
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "z.md": "K:v1\n", "k.md": "Y:v0\n" });
        expect(own(await d.files())).toEqual({ "z.md": "K:v1\n", "k.md": "Y:v0\n" });
      });

      // Seed 29 of the review oracle (Auflage 4), reduced: the change of a
      // synced note queued before its deletion went up with the bytes of the
      // new note written at the name since, and was recorded as that note's
      // version; its deletion then came back on WebDAV.
      it("a synced note moved and changed, then deleted and a new note written at its name; a cycle breaks off; the new note moved and deleted, another note moved onto that name: only that note stays (seed 29)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.app.createDir("S");
        for (const p of ["k.md", "S/a.md", "S/b.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.writeTextFile("n.md", "N:v0\n");
        await d.indexer.indexPath("n.md");
        await d.app.createDir("U");
        await d.app.renameItem("n.md", "U/r1.md");
        await d.app.renameItem("k.md", "r2.md");
        await d.app.writeTextFile("r2.md", "k.md:v1\n");
        await d.cycle();
        await d.app.deleteItem("r2.md", false, CONFIRMED);
        await d.app.writeTextFile("r2.md", "NEW:v0\n");
        await d.app.renameItem("U/r1.md", "n.md");
        await d.app.renameItem("n.md", "N.md");
        Object.assign(gate, { pass: 2, pushes: 0, mode: "before" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        await d.app.renameItem("r2.md", "r3.md");
        await d.app.deleteItem("r3.md", false, CONFIRMED);
        await d.app.renameItem("N.md", "r3.md");
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        const files = (f: Record<string, string>) => Object.fromEntries(Object.entries(f).filter(([k]) => !k.startsWith("U/") && k !== "U"));
        const left = { "keep.md": "keep\n", "S/a.md": "S/a.md:v0\n", "S/b.md": "S/b.md:v0\n", "r3.md": "N:v0\n" };
        expect(files(srv.files())).toEqual(left);
        expect(files(own(await d.files()))).toEqual(left);
      });

      // Seed 595 of the review oracle, reduced: the change queued before the
      // deletion went up with the bytes of the new note written at the name,
      // and the deletion, finding that note here, stayed here. That upload is
      // the new note's version at the remote, and its move takes it along
      // (the case-only move keeps the change queued apart from the deletion).
      it("a synced note moved by letter case and changed, deleted, a new note written at its name; the new note moved on, another note moved onto the name: each at its own name once (seed 595)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.createDir("S");
        for (const p of ["k.md", "S/a.md", "S/b.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.renameItem("k.md", "K.md");
        await d.app.writeTextFile("K.md", "k.md:v1\n");
        await d.app.deleteItem("K.md", false, CONFIRMED);
        await d.app.writeTextFile("K.md", "NEW:v0\n");
        await d.app.renameItem("S/b.md", "S/B.md");
        await d.cycle();
        await d.app.renameItem("S/B.md", "S/r1.md");
        await d.app.renameItem("S", "S2");
        await d.cycle();
        await d.app.createDir("U");
        await d.app.renameItem("S2/r1.md", "U/r3.md");
        await d.app.renameItem("K.md", "r4.md");
        await d.app.renameItem("U/r3.md", "K.md");
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        const left = { "keep.md": "keep\n", "S2/a.md": "S/a.md:v0\n", "r4.md": "NEW:v0\n", "K.md": "S/b.md:v0\n" };
        expect(srv.files()).toEqual(left);
        expect(own(await d.files())).toEqual(left);
      });

      // Seed 251 of the review oracle, reduced: after a deletion went, the
      // row at its name goes only where it is the deleted copy's
      // (`SyncQueue.forgetRowAt`); dropped there regardless, the row of
      // another device's file the refused folder move had placed at the name
      // went with it, and that file was lost at the remote. (That the file
      // does not come here at Drive, Dropbox and S3 is another matter, the
      // oracle's "foreign-not-here"; this test holds the remote.)
      it("another device's file in the folder a synced folder is moved to; the moved note moved on, deleted, a new note written at its name and moved: the other device's file stays at the remote (seed 251)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("S");
        for (const p of ["k1.md", "keep.md", "S/k2.md", "S/k3.md", "S/keepS.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.settle();
        await d.app.writeTextFile("n1.md", "N:v0\n");
        await srv.put("S2/k2.md", THEIRS);
        await d.app.renameItem("S", "S2");
        await d.app.renameItem("S2", "S23");
        await d.app.createDir("S2");
        await d.app.renameItem("S23/k2.md", "S2/r1.md");
        await d.app.deleteItem("S2/r1.md", false, CONFIRMED);
        await d.app.writeTextFile("S2/r1.md", "NEW:v0\n");
        await d.app.renameItem("S2/r1.md", "S2/r4.md");
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(Object.values(srv.files())).toContain(THEIRS);
      });

      // A deletion whose row gave way at its name to the row of a note moved
      // there (`SyncQueue.giveWay`), the moved note gone from the name again
      // before anything was sent: the deletion meets another device's version
      // and is refused. The row at the name is the moved note's, not the
      // deleted one's, and stays (`rowGaveWay`): dropped, the moved note's
      // move went as an upload of nothing to compare, the other device's
      // version was removed and the moved note came back under its old name.
      it("a note deleted, another moved onto its name and deleted there too, another device writes the name: its version stays, the moved note does not come back", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("a.md", "A:v0\n");
        await d.app.writeTextFile("b.md", "B:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.deleteItem("b.md", false, CONFIRMED);
        await d.app.renameItem("a.md", "b.md");
        await d.app.deleteItem("b.md", false, CONFIRMED);
        await srv.put("b.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "b.md": THEIRS, "keep.md": "keep\n" });
        expect(own(await d.files())).toEqual({ "b.md": THEIRS, "keep.md": "keep\n" });
      });

      it("a note deleted, another moved onto its name and from there by another program, another device writes the name: its version stays, the moved note is not doubled", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("a.md", "A:v0\n");
        await d.app.writeTextFile("b.md", "B:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.deleteItem("b.md", false, CONFIRMED);
        await d.app.renameItem("a.md", "b.md");
        await fs.rename(path.join(d.root, "b.md"), path.join(d.root, "c.md"));
        await d.restart();
        await srv.put("b.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "b.md": THEIRS, "c.md": "A:v0\n", "keep.md": "keep\n" });
        expect(own(await d.files())).toEqual({ "b.md": THEIRS, "c.md": "A:v0\n", "keep.md": "keep\n" });
      });

      // A row an older version left to be looked at again (`SyncState.recheck`,
      // lossyTextBaseMigration.ts): its remote copy may be the only original.
      // A note this device moves onto the name after the note went does not
      // replace it (`giveWay`): the move meets it as any other device's file,
      // and both are kept, however the note went — without the app (a deletion
      // that never goes out), or in the app, also after a new note was written
      // there in between (the form of seed 548 of the oracle over marked rows). Without the
      // mark the deletion counts, and the moved note takes the name.
      for (const how of ["gone without the app", "gone without the app, restarted after the move", "deleted in the app", "gone without the app, a new note written there and deleted in the app", "gone without the app, no mark"] as const) {
        it(`a note to be compared again, ${how}; another note moved onto its name: ${how.includes("no mark") ? "the moved note takes the name" : "the original stays at the remote"}`, async () => {
          const srv = server(kind);
          const d = await device(srv.target());
          await d.app.writeTextFile("a.md", "A:v0\n");
          await d.app.writeTextFile("b.md", "B:v0\n");
          await d.app.writeTextFile("keep.md", "keep\n");
          await d.first(); await d.settle();
          if (!how.includes("no mark")) await d.db.execute("UPDATE sync_state SET recheck = 1 WHERE path = 'b.md'");
          if (how === "deleted in the app") await d.app.deleteItem("b.md", false, CONFIRMED);
          else { await fs.rm(path.join(d.root, "b.md")); await d.restart(); }
          if (how.includes("a new note written there")) {
            await d.app.writeTextFile("b.md", "NEW\n");
            await d.app.deleteItem("b.md", false, CONFIRMED);
          }
          await d.app.renameItem("keep.md", "b.md");
          if (how.includes("restarted")) await d.restart();
          for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
          const here = own(await d.files());
          if (how.includes("no mark")) {
            expect(srv.files()).toEqual({ "a.md": "A:v0\n", "b.md": "keep\n" });
            expect(here).toEqual({ "a.md": "A:v0\n", "b.md": "keep\n" });
          } else {
            expect(srv.files()).toEqual({ "a.md": "A:v0\n", "b.md": "B:v0\n" });
            expect(Object.fromEntries(Object.entries(here).filter(([k]) => !k.includes(".CONFLICT")))).toEqual({ "a.md": "A:v0\n", "b.md": "B:v0\n" });
            expect(Object.entries(here).filter(([k]) => k.includes(".CONFLICT")).map(([, v]) => v)).toEqual(["keep\n"]);
          }
        });
      }

      // The same deletion, its row gone over to the moved note's (`giveWay`),
      // the moved note then deleted in the app and another device writing the
      // name: that deletion expects the moved note's version and is refused
      // there, so the other device's version stays. What it kept of the row
      // it meant (`owed_rows`) is kept for that, even where nothing of it may
      // replace a version later. (The marked note's own remote copy goes here
      // as on main: recheck-zeile-nach-ausweichen.)
      it("a note to be compared again, gone without the app; another note moved onto its name and deleted there; another device writes the name: its version stays", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("a.md", "A:v0\n");
        await d.app.writeTextFile("b.md", "B:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.db.execute("UPDATE sync_state SET recheck = 1 WHERE path = 'b.md'");
        await fs.rm(path.join(d.root, "b.md"));
        await d.restart();
        await d.app.renameItem("keep.md", "b.md");
        await d.app.deleteItem("b.md", false, CONFIRMED);
        await srv.put("b.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()["b.md"]).toBe(THEIRS);
        expect(own(await d.files())["b.md"]).toBe(THEIRS);
        expect(Object.values(srv.files())).not.toContain("keep\n");
      });

      // Seed 1896 of the oracle over chains without the app, reduced: the
      // remote lost the old name before this device's move went out, and
      // another device wrote the new name. The move finds its source
      // missing; the upload of the new name meets that note and compares
      // the two instead of replacing it (`replaceRefusedRename`).
      it("a synced note moved here; another device deleted the old name and wrote the new one: its note stays, the moved one beside it (seed 1896)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k1.md", "A:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        const e = await device(srv.target());
        await e.first(); await e.settle();
        await d.app.renameItem("k1.md", "r2.md");
        await e.app.deleteItem("k1.md", false, CONFIRMED);
        await e.app.writeTextFile("r2.md", THEIRS);
        await e.settle();

        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "r2.md": THEIRS });
        const here = own(await d.files());
        expect(Object.fromEntries(Object.entries(here).filter(([k]) => !k.includes(".CONFLICT")))).toEqual({ "keep.md": "keep\n", "r2.md": THEIRS });
        expect(Object.entries(here).filter(([k]) => k.includes(".CONFLICT")).map(([, v]) => v)).toEqual(["A:v0\n"]);
      });

      // The same, counted in cycles: the replaced rename asks the server
      // about its name again in the cycle after the one that replaced it
      // (`reconcileAgain`), not only once a later full listing happens to
      // come round. Without that, Drive and Dropbox put the moved note
      // beside the other device's a cycle later (review M4).
      it("a synced note moved here; another device deleted the old name and wrote the new one: the moved one is beside it three cycles on (seed 1896, M4)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k1.md", "A:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        const e = await device(srv.target());
        await e.first(); await e.settle();
        await d.app.renameItem("k1.md", "r2.md");
        await e.app.deleteItem("k1.md", false, CONFIRMED);
        await e.app.writeTextFile("r2.md", THEIRS);
        await e.settle();

        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.cycle(); }
        const here = own(await d.files());
        expect(here["r2.md"]).toBe(THEIRS);
        expect(Object.entries(here).filter(([k]) => k.includes(".CONFLICT")).map(([, v]) => v)).toEqual(["A:v0\n"]);
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "r2.md": THEIRS });
      });

      // As before with an attachment: its row knows the remote copy by the
      // hash of its bytes and its marker, without a text. The move still finds
      // its source missing, and the upload of the new name meets the other
      // device's file instead of replacing it unconditionally (review M3).
      it("an attachment moved here; another device deleted the old name and wrote the new one: its file stays, the moved one beside it (seed 1896, attachment)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeBinaryFile("k1.png", new TextEncoder().encode("PNG-A\n"));
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        const row = await d.repo.getSyncState("k1.png");
        // The row knows the copy by the hash of its bytes and its marker, no text.
        expect([!!row?.base_sha256, !!row?.base_etag, row?.base_text ?? null]).toEqual([true, true, null]);
        const e = await device(srv.target());
        await e.first(); await e.settle();
        await d.app.renameItem("k1.png", "r2.png");
        await e.app.deleteItem("k1.png", false, CONFIRMED);
        await e.app.writeBinaryFile("r2.png", new TextEncoder().encode(THEIRS));
        await e.settle();

        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()["r2.png"]).toBe(THEIRS);
        expect(own(await d.files())["r2.png"]).toBe(THEIRS);
        expect([...Object.values(srv.files()), ...Object.values(own(await d.files()))]).toContain("PNG-A\n");
      });

      // Chain 41063 of the second review's oracle `ore`, form "c": a synced
      // note moved onto a name another device wrote, then on again; a new
      // note moved onto the second name behind that move. The first move
      // carries the other device's note along; the new note's row at the
      // name must not take that version for its own, or its upload replaces
      // it unconditionally (`SyncQueue.unknownFileMovedOntoLater`).
      it("a note moved onto another device's name and on again; a new note moved onto the second name: the other device's note stays (chain 41063)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k1.md", "A:v0\n");
        await d.app.writeTextFile("k3.md", "C:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await srv.put("r2.md", THEIRS);
        await d.app.renameItem("k1.md", "r2.md");
        await d.app.writeTextFile("r2.md", "A:v1\n");
        await d.app.renameItem("r2.md", "r3.md");
        await d.app.writeTextFile("r3.md", "A:v2\n");
        await d.app.deleteItem("k3.md", false, CONFIRMED);
        await d.app.writeTextFile("k3.md", "NEW\n");
        await d.app.deleteItem("r3.md", false, CONFIRMED);
        await d.app.renameItem("k3.md", "r3.md");

        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(Object.values(srv.files())).toContain(THEIRS);
        expect(Object.values(own(await d.files()))).toContain("NEW\n");
      });

      it("a note deleted here and a new one written at its name, moved before it went up; another device wrote the new name: its note stays", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k1.md", "A:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.deleteItem("k1.md", false, CONFIRMED);
        await d.app.writeTextFile("k1.md", "NEW\n");
        await srv.put("r2.md", THEIRS);
        await d.app.renameItem("k1.md", "r2.md");

        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "r2.md": THEIRS });
        const here = own(await d.files());
        expect(Object.fromEntries(Object.entries(here).filter(([k]) => !k.includes(".CONFLICT")))).toEqual({ "keep.md": "keep\n", "r2.md": THEIRS });
        expect(Object.entries(here).filter(([k]) => k.includes(".CONFLICT")).map(([, v]) => v)).toEqual(["NEW\n"]);
      });

      // Seed 2421 of the review oracle, reduced: after the restart, the
      // index queues a change of the moved note before its deletion; it goes
      // up with the bytes of the new note written at the name, which the
      // folder move then takes along. The deletion waits behind that move
      // (`SyncQueue.uploadWaitsForMove`): gone first, it removed the new
      // note's only copy at the remote, and the move then had nothing to take.
      it("a synced note moved, the app restarted, the note deleted and a new note written at its name; its folder moved: the new note stays (seed 2421)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("S");
        for (const p of ["k.md", "S/k2.md", "S/a.md", "S/b.md", "keep.md", "S/keepS.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.settle();
        for (const p of ["n1.md", "n2.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.app.renameItem("S/k2.md", "S/r1.md");
        await d.restart();
        await d.app.deleteItem("S/r1.md", false, CONFIRMED);
        await d.app.writeTextFile("S/r1.md", "NEW:v0\n");
        await d.cycle(); await d.cycle();
        await d.app.renameItem("S", "S3");
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        const left = {
          "k.md": "k.md:v0\n", "keep.md": "keep.md:v0\n", "n1.md": "n1.md:v0\n", "n2.md": "n2.md:v0\n",
          "S3/a.md": "S/a.md:v0\n", "S3/b.md": "S/b.md:v0\n", "S3/keepS.md": "S/keepS.md:v0\n", "S3/r1.md": "NEW:v0\n",
        };
        expect(srv.files()).toEqual(left);
        expect(own(await d.files())).toEqual(left);
        // Once the move went, the deletion waits for nothing and settles.
        expect(await d.db.query("SELECT operation, file_path FROM offline_queue")).toEqual([]);
      });

      // The same, the folder's move failing for good (T20f of the second
      // review): the deletion keeps waiting behind it, and the new note's only
      // copy at the remote stays at its old name while the move cannot go
      // (`SyncQueue.deletionAfterUpload`, `brought`). At S3, where a folder
      // moves file by file, the new note goes up under the new name instead.
      it("as before, the folder's move failing for good: the new note's copy at the remote stays (seed 2421, T20f)", async () => {
        const srv = server(kind);
        const target = srv.target();
        const push = target.push.bind(target);
        let movesFail = false;
        target.push = async (op: SyncOperation) => {
          if (movesFail && op.operation === "rename") throw new Error("network: the push broke off (moves)");
          return push(op);
        };
        const d = await device(target);
        await d.first();
        await d.app.createDir("S");
        for (const p of ["k.md", "S/k2.md", "S/a.md", "S/b.md", "keep.md", "S/keepS.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.settle();
        for (const p of ["n1.md", "n2.md"]) await d.app.writeTextFile(p, `${p}:v0\n`);
        await d.app.renameItem("S/k2.md", "S/r1.md");
        await d.restart();
        await d.app.deleteItem("S/r1.md", false, CONFIRMED);
        await d.app.writeTextFile("S/r1.md", "NEW:v0\n");
        await d.cycle(); await d.cycle();
        movesFail = true;
        await d.app.renameItem("S", "S3");
        for (let i = 0; i < 4; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0 WHERE COALESCE(requires_manual_intervention, 0) = 0"); await d.settle(); }
        expect(own(await d.files())["S3/r1.md"]).toBe("NEW:v0\n");
        if (kind !== "s3") expect(srv.files()["S/r1.md"]).toBe("NEW:v0\n");
      });

      it("a synced note deleted, a new note under its name deleted too, another device's file at the name: it stays (the second deletion reads what the first settled)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("k.md", "K:v0\n");
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.first(); await d.settle();
        await d.app.deleteItem("k.md", false, CONFIRMED);
        await d.app.writeTextFile("k.md", "NEW:v0\n");
        await d.app.deleteItem("k.md", false, CONFIRMED);
        await srv.put("k.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "k.md": THEIRS });
        expect(own(await d.files())).toEqual({ "keep.md": "keep\n", "k.md": THEIRS });
      });

      it("a synced note deleted, another device changes it, another synced note moved onto its name: the other device's version stays, the moved note is kept here", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("a.md", "A:v0\n");
        await d.app.writeTextFile("b.md", "B:v0\n");
        await d.first(); await d.settle();
        await d.app.deleteItem("b.md", false, CONFIRMED);
        await d.app.renameItem("a.md", "b.md");
        await srv.put("b.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        const there = Object.values(srv.files()).sort();
        const here = Object.values(own(await d.files())).sort();
        expect(there).toEqual([THEIRS]);
        expect(here).toEqual(["A:v0\n", THEIRS].sort());
      });

      it("a new note moved and deleted, another note moved onto its name and changed, then deleted too: nothing comes back (seed 678)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.app.writeTextFile("S/k4.md", "K4:v0\n");
        await d.first(); await d.settle();
        await d.app.writeTextFile("n1.md", "N1:v0\n");
        await d.app.renameItem("n1.md", "r1.md");
        await d.app.writeTextFile("r1.md", "N1:v1\n");
        await d.app.writeTextFile("S/k4.md", "K4:v1\n");
        await d.app.deleteItem("r1.md", false, CONFIRMED);
        await d.cycle();
        await d.app.renameItem("S/k4.md", "r1.md");
        await d.app.writeTextFile("r1.md", "K4:v2\n");
        await d.cycle();
        await d.app.deleteItem("r1.md", false, CONFIRMED);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()).toEqual({});
        expect(own(await d.files())).toEqual({});
      });

      it("a new note renamed, its upload broken off, another device makes the old name, renamed back: that device's note stays (H1)", async () => {
        for (const pass of [0, 1, 2]) for (const mode of ["before", "after"] as const) {
          const srv = server(kind);
          const { target, gate } = failing(srv.target());
          const d = await device(target);
          await d.first();
          await d.app.writeTextFile("k1.md", "k1\n");
          await d.app.writeTextFile("keep.md", "k\n");
          await d.settle();
          await d.app.writeTextFile("n1.md", "mine n1\n");
          await d.app.renameItem("n1.md", "r1.md");
          Object.assign(gate, { pass, pushes: 0, mode });
          await d.cycle().catch(() => undefined);
          gate.pass = Infinity;
          await srv.put("n1.md", THEIRS);
          await d.app.renameItem("r1.md", "n1.md");
          for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
          const label = `${pass} ${mode}`;
          expect(Object.values(srv.files()), label).toContain(THEIRS);
          expect([...Object.values(srv.files()), ...Object.values(await d.files())], label).toContain("mine n1\n");
        }
      });

    });
  }

});

describe("what a deletion expects where its row gave way (owed_rows, abgleich-eigene-notiz-verloren)", () => {
  const world = async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    return { db, queue: new SyncQueue(db) };
  };
  const row = (db: Awaited<ReturnType<typeof realSqlite>>, p: string, etag: string, owed: number | null = null) =>
    db.execute(`INSERT INTO sync_state (path, base_etag, base_sha256, owed_delete_id) VALUES (?, ?, ?, ?)`, [p, etag, `sha-${etag}`, owed]);
  const opOf = async (db: Awaited<ReturnType<typeof realSqlite>>, id: number) =>
    (await db.queryOne<SyncOperation>(`SELECT * FROM offline_queue WHERE id = ?`, [id]))!;

  it("a deletion moved to the end of the queue keeps what it expects of a row that gave way", async () => {
    const { db, queue } = await world();
    await row(db, "a.md", "E1");
    await row(db, "b.md", "E2");
    await queue.queueDelete("a.md", CONFIRMED);
    const d = (await db.queryOne<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete'`))!.id;
    await queue.queueRename("b.md", "a.md");
    expect(await queue.owedRowOf(d)).toMatchObject({ path: null, base_etag: "E1" });
    await queue.requeueDeletionBehind(await opOf(db, d));
    const renewed = (await db.queryOne<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete'`))!.id;
    expect(renewed).toBeGreaterThan(d);
    expect(await queue.owedRowOf(renewed)).toMatchObject({ path: null, base_etag: "E1" });
  });

  // Review B8: the deletion moved behind a move is the same deletion. It used
  // to come back without the earlier deletion it waits on and without the
  // uploads of its own it may take at the name, as one that waited on nothing.
  it("a deletion moved to the end of the queue keeps the deletion it waits on, its own uploads and its journal mark", async () => {
    const { db, queue } = await world();
    await row(db, "a.md", "E1");
    await row(db, "b.md", "E2");
    await queue.queueDelete("b.md", CONFIRMED);
    await queue.queueDelete("a.md", CONFIRMED);
    const [first, d] = (await db.query<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete' ORDER BY id`)).map((r) => r.id);
    await db.execute(`UPDATE offline_queue SET owed_delete_id = ?, own_uploads = ?, delete_journaled = 1 WHERE id = ?`, [first, '["s1"]', d]);
    await queue.requeueDeletionBehind(await opOf(db, d!));
    const renewed = await db.queryOne<{ id: number; owed_delete_id: number | null; own_uploads: string | null; delete_journaled: number; delete_confirmed_at: number | null }>(
      `SELECT id, owed_delete_id, own_uploads, delete_journaled, delete_confirmed_at FROM offline_queue WHERE operation = 'delete' AND file_path = 'a.md'`
    );
    expect(renewed!.id).toBeGreaterThan(d!);
    expect(renewed).toMatchObject({ owed_delete_id: first, own_uploads: '["s1"]', delete_journaled: 1 });
    expect(renewed!.delete_confirmed_at).not.toBeNull();
    expect(await db.queryOne(`SELECT id FROM offline_queue WHERE id = ?`, [d])).toBeNull();
  });

  it("a move refused where its old name holds another file again: the deletion that marked the moved row keeps what it expects of it", async () => {
    const { db, queue } = await world();
    await db.execute(`INSERT INTO offline_queue (file_path, operation, queued_at, remote_known) VALUES ('a.md', 'delete', 1, 1)`);
    const d = (await db.queryOne<{ id: number }>(`SELECT max(id) AS id FROM offline_queue`))!.id;
    await db.execute(`INSERT INTO offline_queue (file_path, operation, new_path, queued_at, remote_known) VALUES ('a.md', 'rename', 'b.md', 2, 1)`);
    const m = (await db.queryOne<{ id: number }>(`SELECT max(id) AS id FROM offline_queue`))!.id;
    // The new note that came to a.md while its deletion waited was uploaded
    // and marked with it; it moved on to b.md, and another file lies at a.md.
    await row(db, "b.md", "ENEW", d);
    await row(db, "a.md", "EOTHER");
    await queue.replaceRefusedRename(await opOf(db, m));
    expect(await queue.owedRowOf(d)).toMatchObject({ path: null, base_etag: "ENEW" });
  });

  it("a mark that names more than one row gives the deletion no row to expect", async () => {
    const { db, queue } = await world();
    await db.execute(`INSERT INTO offline_queue (file_path, operation, queued_at, remote_known) VALUES ('a.md', 'delete', 1, 1)`);
    const d = (await db.queryOne<{ id: number }>(`SELECT max(id) AS id FROM offline_queue`))!.id;
    await row(db, "a.md", "E1", d);
    expect(await queue.owedRowOf(d)).toMatchObject({ path: "a.md", base_etag: "E1" });
    await db.execute(`INSERT INTO owed_rows (delete_id, base_etag, base_sha256) VALUES (?, 'E2', 'sha-E2')`, [d]);
    expect(await queue.owedRowOf(d)).toBeNull();
    await db.execute(`DELETE FROM owed_rows`);
    await row(db, "b.md", "E3", d);
    expect(await queue.owedRowOf(d)).toBeNull();
  });
});

describe("Google Drive: an upload that expects no file at its name (drive-ziel-ueberschrieben)", () => {
  it("is refused where a live file lies; an id remembered for a file deleted since is no file, and the upload creates it", async () => {
    for (const m of ["log", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
    const drive = driveApiFake();
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, drive.fetchFn);
    const op = (operation: "write" | "delete", content?: string): SyncOperation =>
      ({ id: 1, file_path: "a.md", operation, ...(content ? { content: enc.encode(content) } : {}), retry_count: 0, next_retry_at: 0, queued_at: 0, expectedRemote: { kind: "absent" } });
    drive.put("a.md", enc.encode(THEIRS));
    await expect(t.push(op("write", "mine\n"))).rejects.toThrow(/never saw/);
    expect(text(drive.files().get("a.md")!)).toBe(THEIRS);
    // The refused deletion leaves the id remembered; another device deletes the file then.
    await expect(t.push(op("delete"))).rejects.toThrow(/never saw/);
    drive.removePath("a.md");
    await t.push(op("write", "mine\n"));
    expect(text(drive.files().get("a.md")!)).toBe("mine\n");
  });
});

describe("what the queue records of a deletion or a move: whether this device knew the path at the remote (remote_known)", () => {
  async function recorded(db: Awaited<ReturnType<typeof realSqlite>>) {
    const rows = await db.query<{ operation: string; file_path: string; new_path: string | null; remote_known: number | null }>(
      "SELECT operation, file_path, new_path, remote_known FROM offline_queue ORDER BY id",
    );
    return rows.map((r) => `${r.operation} ${r.file_path}${r.new_path ? ` -> ${r.new_path}` : ""}: ${r.remote_known}`);
  }

  it("by a base on its row or on a row below it, letters byte for byte, characters as characters; an upload without answer only for a move, and as one to be proven (2)", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    const repo = new SyncStateRepository(db);
    const queue = new SyncQueue(db);
    await repo.updateBaseState("Known/a.md", "s1", null);
    await repo.updateBaseState("📁 Emoji/b.md", null, "e1");
    await repo.updateBaseState("Unseen/c.md", null, null);
    await repo.updateBaseState("Knownly.md", "s2", "e2");
    await repo.setPendingPushSha("Sent.md", "p1");
    for (const p of ["Known", "known", "Unseen", "Know", "📁 Emoji", "📁", "Knownly.md", "Sent.md", "Nothing.md"]) {
      await queue.queueDeletePaths([p], CONFIRMED);
    }
    expect(await recorded(db)).toEqual([
      "delete Known: 1", "delete known: 0", "delete Unseen: 0", "delete Know: 0", "delete 📁 Emoji: 1",
      "delete 📁: 0", "delete Knownly.md: 1", "delete Sent.md: 0", "delete Nothing.md: 0",
    ]);
    await db.execute("DELETE FROM offline_queue");
    await queue.queueRename("Sent.md", "Sent 2.md");
    await queue.queueRename("Unseen", "Unseen 2");
    await queue.queueRename("📁 Emoji", "Emoji");
    await queue.queueRename("Nothing.md", "Nothing 2.md");
    expect(await recorded(db)).toEqual([
      "rename Sent.md -> Sent 2.md: 2", "rename Unseen -> Unseen 2: 0", "rename 📁 Emoji -> Emoji: 1", "rename Nothing.md -> Nothing 2.md: 0",
    ]);
    // What a move on uploads without answer is to prove: the bytes of each, by its path below the source.
    expect((await db.query<{ own_uploads: string | null }>("SELECT own_uploads FROM offline_queue ORDER BY id")).map((r) => r.own_uploads))
      .toEqual([JSON.stringify({ "": "p1" }), null, null, null]);
    await db.execute("DELETE FROM offline_queue");
    await repo.setPendingPushSha("New/a.md", "p2");
    await repo.setPendingPushSha("New/sub/b.md", "p3");
    await queue.queueRename("New", "Newer");
    expect(await db.query("SELECT remote_known, own_uploads FROM offline_queue")).toEqual([
      { remote_known: 2, own_uploads: JSON.stringify({ "a.md": "p2", "sub/b.md": "p3" }) },
    ]);
    // A folder holding a file with a base and one with only an upload is known, as a folder with a base is.
    await db.execute("DELETE FROM offline_queue");
    await repo.updateBaseState("Mixed/seen.md", "s3", "e3");
    await repo.setPendingPushSha("Mixed/sent.md", "p4");
    await repo.setPendingPushSha("Mixed/__proto__", "p5");
    await queue.queueRename("Mixed", "Mixed 2");
    expect(await db.query("SELECT remote_known, own_uploads FROM offline_queue")).toEqual([{ remote_known: 1, own_uploads: null }]);
    // A name like `__proto__` is recorded as any other.
    await db.execute("DELETE FROM offline_queue");
    await repo.setPendingPushSha("Proto/__proto__", "p6");
    await queue.queueRename("Proto", "Proto 2");
    expect(await db.query("SELECT own_uploads FROM offline_queue")).toEqual([{ own_uploads: '{"__proto__":"p6"}' }]);
    // More uploads than a move records: none, and the move is proven by nothing.
    await db.execute("DELETE FROM offline_queue");
    for (let i = 0; i <= MAX_OWN_UPLOADS; i++) await repo.setPendingPushSha(`Big/n${i}.md`, `q${i}`);
    await queue.queueRename("Big", "Big 2");
    expect(await db.query("SELECT remote_known, own_uploads FROM offline_queue")).toEqual([{ remote_known: 2, own_uploads: null }]);
  });

  it("a database from before own_uploads gains the column, and a move on an upload without answer records it", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    await db.execute("ALTER TABLE offline_queue DROP COLUMN own_uploads");
    await initializeSchema(db);
    await new SyncStateRepository(db).setPendingPushSha("X.md", "p");
    await new SyncQueue(db).queueRename("X.md", "Y.md");
    expect(await db.query("SELECT remote_known, own_uploads FROM offline_queue")).toEqual([{ remote_known: 2, own_uploads: JSON.stringify({ "": "p" }) }]);
  });

  it("decided when queued, whatever row stands at the path later; a deletion moved behind keeps it; an older queue's rows read as not recorded", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    const repo = new SyncStateRepository(db);
    const queue = new SyncQueue(db);
    await repo.updateBaseState("x.md", "s1", "e1");
    await queue.queueRename("x.md", "y.md");
    await queue.queueRename("y.md", "z.md");
    await queue.queueDeletePaths(["z.md"], CONFIRMED);
    await queue.queueRename("n.md", "m.md");
    await queue.queueDeletePaths(["m.md"], CONFIRMED);
    expect(await recorded(db)).toEqual([
      "rename x.md -> y.md: 1", "rename y.md -> z.md: 1", "delete z.md: 1", "rename n.md -> m.md: 0", "delete m.md: 0",
    ]);
    for (const path of ["m.md", "z.md"]) {
      const op = await db.queryOne<SyncOperation>("SELECT * FROM offline_queue WHERE file_path = ? AND operation = 'delete'", [path]);
      await queue.requeueDeletionBehind(op!);
    }
    expect((await recorded(db)).slice(-2)).toEqual(["delete m.md: 0", "delete z.md: 1"]);
    // A queue from before: the column comes, its rows have none.
    await db.execute("ALTER TABLE offline_queue DROP COLUMN remote_known");
    await db.execute("INSERT INTO offline_queue (file_path, operation, queued_at) VALUES ('old.md', 'delete', 1)");
    await initializeSchema(db);
    await initializeSchema(db);
    expect((await recorded(db)).slice(-1)).toEqual(["delete old.md: null"]);
  });
});

describe("a deletion or a move of a file this device never synced (loeschen-ohne-basis)", () => {
  for (const kind of ["drive", "dropbox", "webdav"] as const) {
    describe(kind, () => {
      it("deleting a new note before it is synced leaves another device's note of that name, and brings it here", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Note 1.md", "");
        await d.app.deleteItem("Note 1.md", false, CONFIRMED);
        await srv.put("Note 1.md", THEIRS);
        await d.settle();
        expect(srv.files()).toEqual({ "Note 1.md": THEIRS });
        expect(own(await d.files())).toEqual({ "Note 1.md": THEIRS });
      });

      it("lists in full once for a refused deletion, then by changes again", async () => {
        const srv = server(kind);
        const listings: Array<"full" | "changes"> = [];
        const target = srv.target();
        const pull = target.pull.bind(target);
        target.pull = (cursor?: string) => { listings.push(cursor === undefined ? "full" : "changes"); return pull(cursor); };
        const d = await device(target);
        await d.first();
        await d.cycle();
        await d.app.writeTextFile("Note 1.md", "");
        await d.app.deleteItem("Note 1.md", false, CONFIRMED);
        await srv.put("Note 1.md", THEIRS);
        listings.length = 0;
        await d.settle();
        await d.cycle();
        await d.cycle();
        expect(own(await d.files())).toEqual({ "Note 1.md": THEIRS });
        // Drive and Dropbox list by changes, and do so again after the one full listing.
        if (kind !== "webdav") {
          expect(listings.filter((l) => l === "full")).toHaveLength(1);
          expect(listings.slice(-2)).toEqual(["changes", "changes"]);
        }
      });

      it("a full listing for a refused deletion that cannot pull the file lists in full again, until the file is here (review F3)", async () => {
        const srv = server(kind);
        const target = srv.target();
        const download = target.download.bind(target);
        let failOnce = false;
        target.download = async (p: string) => {
          if (failOnce && p === "Note 1.md") { failOnce = false; throw new Error("network: the download broke off"); }
          return download(p);
        };
        const d = await device(target);
        await d.first();
        await d.cycle();
        await d.app.writeTextFile("Note 1.md", "");
        await d.app.deleteItem("Note 1.md", false, CONFIRMED);
        await srv.put("Note 1.md", THEIRS);
        failOnce = true;
        await d.settle();
        await d.cycle();
        expect(failOnce).toBe(false);
        expect(own(await d.files())).toEqual({ "Note 1.md": THEIRS });
      });

      it("renaming a new note before it is synced leaves another device's note of the old name, and uploads this one at the new name", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Note 1.md", "mine\n");
        await d.app.renameItem("Note 1.md", "Mine.md");
        await srv.put("Note 1.md", THEIRS);
        await d.settle();
        expect(srv.files()).toEqual({ "Note 1.md": THEIRS, "Mine.md": "mine\n" });
        expect(own(await d.files())).toEqual({ "Mine.md": "mine\n", "Note 1.md": THEIRS });
      });

      it("deleting a new folder before it is synced leaves another device's note in a folder of that name", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("Project");
        await d.app.writeTextFile("Project/Plan.md", "mine\n");
        await d.app.deleteItem("Project", true, CONFIRMED);
        await srv.put("Project/Plan.md", THEIRS);
        await d.settle();
        expect(srv.files()["Project/Plan.md"]).toBe(THEIRS);
      });

      it("renaming a new folder before it is synced moves nothing of another device's folder of that name", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("Project");
        await d.app.writeTextFile("Project/Plan.md", "mine\n");
        await d.app.renameItem("Project", "Mine");
        await srv.put("Project/Theirs.md", THEIRS);
        await d.settle();
        expect(srv.files()).toEqual({ "Project/Theirs.md": THEIRS, "Mine/Plan.md": "mine\n" });
        expect(own(await d.files())).toEqual({ "Mine/Plan.md": "mine\n", "Project/Theirs.md": THEIRS });
      });

      it("an empty folder this device made is still deleted: nothing of anyone's is in it", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("Empty");
        await d.settle();
        const folders = async () => ((await srv.target().pull()).folders ?? []).filter((f) => !f.startsWith(".plainva"));
        expect(await folders()).toEqual(["Empty"]);
        await d.app.deleteItem("Empty", true, CONFIRMED);
        await d.settle();
        expect(await folders()).toEqual([]);
      });

      it("a synced note and a synced folder are still deleted and moved, on the version this device saw", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Gone.md", "gone\n");
        await d.app.writeTextFile("Old.md", "old\n");
        await d.app.createDir("Folder");
        await d.app.writeTextFile("Folder/In.md", "in\n");
        await d.settle();
        expect(Object.keys(srv.files()).sort()).toEqual(["Folder/In.md", "Gone.md", "Old.md"]);
        await d.app.deleteItem("Gone.md", false, CONFIRMED);
        await d.app.renameItem("Old.md", "New.md");
        await d.app.renameItem("Folder", "Moved");
        await d.settle();
        expect(srv.files()).toEqual({ "New.md": "old\n", "Moved/In.md": "in\n" });
        expect(own(await d.files())).toEqual({ "New.md": "old\n", "Moved/In.md": "in\n" });
      });

      it("another device that mirrors a deletion keeps the note in its backups first", async () => {
        const srv = server(kind);
        const a = await device(srv.target());
        const b = await device(srv.target());
        await a.first();
        await b.first();
        // A vault of more than one note: one deletion in a vault of one is a
        // mass deletion, which no device mirrors without asking.
        const others = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`Other ${n}.md`, `other ${n}\n`]));
        for (const [p, t] of Object.entries(others)) await b.app.writeTextFile(p, t);
        await b.app.writeTextFile("Shared.md", "kept on b\n");
        await b.settle();
        await a.settle();
        expect(own(await a.files())).toEqual({ ...others, "Shared.md": "kept on b\n" });
        await a.app.deleteItem("Shared.md", false, CONFIRMED);
        await a.settle();
        expect(srv.files()).toEqual(others);
        await b.settle();
        const onB = await b.files();
        expect(own(onB)).toEqual(others);
        const backups = Object.entries(onB).filter(([k]) => k.startsWith(".plainva/backups/Shared.md."));
        expect(backups.map(([, v]) => v)).toEqual(["kept on b\n"]);
      });

      it("after the index is built anew, and after its database is lost, a synced note is still deleted", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("One.md", "one\n");
        await d.app.writeTextFile("Two.md", "two\n");
        await d.settle();
        // "Rebuild index" reads every file again; the sync rows stay.
        await d.indexer.rebuildIndex("index rebuild");
        expect((await d.repo.getSyncState("One.md"))?.base_etag).toBeTruthy();
        await d.app.deleteItem("One.md", false, CONFIRMED);
        await d.settle();
        expect(srv.files()).toEqual({ "Two.md": "two\n" });
        // A damaged database set aside: the vault opens on an empty one. Its
        // first cycle finds the note on both sides alike and records it.
        const again = await device(srv.target(), d.root);
        await again.first();
        expect((await again.repo.getSyncState("Two.md"))?.base_sha256).toBeTruthy();
        await again.app.deleteItem("Two.md", false, CONFIRMED);
        await again.settle();
        expect(srv.files()).toEqual({});
        expect(own(await again.files())).toEqual({});
      });

      it("a note whose upload went out but whose answer never came is still deleted: the remote copy is this device's own", async () => {
        const srv = server(kind);
        const inner = srv.target();
        let loseTheAnswer = false;
        const target = new Proxy(inner, {
          get(t, key, receiver) {
            if (key !== "push") return Reflect.get(t, key, receiver);
            return async (op: SyncOperation) => {
              const result = await t.push(op);
              if (loseTheAnswer && op.operation === "write") { loseTheAnswer = false; throw new Error("network: the answer was lost"); }
              return result;
            };
          },
        });
        const d = await device(target);
        await d.first();
        loseTheAnswer = true;
        await d.app.writeTextFile("Sent.md", "sent\n");
        // One cycle: the next one's pull would find the copy its own and record it.
        await d.cycle();
        expect(srv.files()).toEqual({ "Sent.md": "sent\n" });
        expect((await d.repo.getSyncState("Sent.md"))?.base_sha256 ?? null).toBeNull();
        await d.app.deleteItem("Sent.md", false, CONFIRMED);
        // The failed upload is due again (its back-off is a matter of time only).
        await d.db.execute("UPDATE offline_queue SET next_retry_at = 0");
        await d.settle();
        expect(srv.files()).toEqual({});
        expect(own(await d.files())).toEqual({});
      });

      it("a new note renamed onto a name another device holds, its old name held too: neither of that device's notes is replaced (drive-ziel-ueberschrieben)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Note 1.md", "mine\n");
        await d.app.renameItem("Note 1.md", "Note 2.md");
        await srv.put("Note 1.md", "theirs 1\n");
        await srv.put("Note 2.md", "theirs 2\n");
        await d.settle(); await d.settle();
        expect(srv.files()).toMatchObject({ "Note 1.md": "theirs 1\n", "Note 2.md": "theirs 2\n" });
        expect(Object.values(await d.files())).toContain("mine\n");
      });

      it("a new folder renamed onto a folder another device holds, with a note of the same name in it: that note is not replaced (drive-ziel-ueberschrieben)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.createDir("P");
        await d.app.writeTextFile("P/plan.md", "mine\n");
        await d.app.renameItem("P", "Q");
        await srv.put("P/theirs-p.md", "tp\n");
        await srv.put("Q/plan.md", "theirs plan\n");
        await d.settle(); await d.settle();
        expect(srv.files()).toMatchObject({ "P/theirs-p.md": "tp\n", "Q/plan.md": "theirs plan\n" });
        expect(Object.values(await d.files())).toContain("mine\n");
      });

      it("a new note renamed there and back while another device made its name: compared with that note, not stuck as a move (review F2)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Note 1.md", "mine\n");
        await d.app.renameItem("Note 1.md", "Tmp.md");
        await d.app.renameItem("Tmp.md", "Note 1.md");
        await srv.put("Note 1.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(srv.files()["Note 1.md"]).toBe(THEIRS);
        expect(Object.values(await d.files())).toContain("mine\n");
        expect(await d.db.query("SELECT operation, file_path FROM offline_queue")).toEqual([]);
      });

      it("a new note renamed there and back, its name taken by another device's note that goes again: this one is uploaded (review F2)", async () => {
        const srv = server(kind);
        const t = srv.target();
        const other = srv.target();
        const push = t.push.bind(t);
        let gone = false;
        t.push = async (op: SyncOperation) => {
          try { return await push(op); } catch (err) {
            if (!gone && op.operation === "write" && op.file_path === "Note 1.md") { gone = true; await other.push({ ...op, operation: "delete", content: undefined, expectedRemote: undefined }); }
            throw err;
          }
        };
        const d = await device(t);
        await d.first();
        await d.app.writeTextFile("Note 1.md", "mine\n");
        await d.app.renameItem("Note 1.md", "Tmp.md");
        await d.app.renameItem("Tmp.md", "Note 1.md");
        await srv.put("Note 1.md", THEIRS);
        for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
        expect(gone).toBe(true);
        expect(srv.files()["Note 1.md"]).toBe("mine\n");
        expect(own(await d.files())).toEqual({ "Note 1.md": "mine\n" });
      });

      it("a move of another device's folder onto a folder of files there is refused: its files would go up without condition (review F4)", async () => {
        for (const m of ["log", "warn", "info"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
        const srv = server(kind);
        await srv.put("Theirs/a.md", THEIRS);
        await srv.put("Q/plan.md", "theirs plan\n");
        const t = srv.target();
        const move = (to: string): SyncOperation =>
          ({ id: 1, file_path: "Theirs", new_path: to, operation: "rename", retry_count: 0, next_retry_at: 0, queued_at: 0, expectedRemote: { kind: "absent" } });
        await expect(t.push(move("Q"))).rejects.toThrow(/destination/);
        // A folder without a file at the destination is no refusal: the source stays, this device's files go up.
        await expect(t.push(move("Empty"))).resolves.toEqual({ renameSourceMissing: true });
        expect(srv.files()).toMatchObject({ "Theirs/a.md": THEIRS, "Q/plan.md": "theirs plan\n" });
      });

      it("a move and a deletion queued by an older version (nothing recorded) go as they did: the synced notes move and go at the server", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "x\n");
        await d.app.writeTextFile("gone.md", "g\n");
        await d.settle();
        await d.app.renameItem("x.md", "y.md");
        await d.app.deleteItem("gone.md", false, CONFIRMED);
        await d.db.execute("UPDATE offline_queue SET remote_known = NULL");
        await d.settle(); await d.settle();
        expect(srv.files()).toEqual({ "y.md": "x\n" });
        expect(own(await d.files())).toEqual({ "y.md": "x\n" });
      });

      // Chains of operations on one note before anything went out: the rows
      // move on with every move at once, and what this device knew at the
      // remote is decided when each operation is queued.
      it("a synced note renamed twice and then deleted is gone everywhere", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "x\n");
        await d.app.writeTextFile("keep.md", "k\n");
        await d.settle();
        await d.app.renameItem("x.md", "y.md");
        await d.app.renameItem("y.md", "z.md");
        await d.app.deleteItem("z.md", false, CONFIRMED);
        await d.settle(); await d.settle();
        expect(srv.files()).toEqual({ "keep.md": "k\n" });
        expect(own(await d.files())).toEqual({ "keep.md": "k\n" });
      });

      it("a synced note renamed twice on a server that sent no ETag (a base without a marker) ends under the last name only (review P12)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "x\n");
        await d.settle();
        await d.db.execute("UPDATE sync_state SET base_etag = NULL");
        await d.app.renameItem("x.md", "y.md");
        await d.app.renameItem("y.md", "z.md");
        await d.settle(); await d.settle();
        expect(srv.files()).toEqual({ "z.md": "x\n" });
        expect(own(await d.files())).toEqual({ "z.md": "x\n" });
      });

      it("a synced note renamed twice, renamed and deleted, renamed there and back, renamed and edited", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        for (const n of ["a", "b", "c", "e"]) await d.app.writeTextFile(`${n}.md`, `${n}\n`);
        await d.settle();
        await d.app.renameItem("a.md", "a2.md");
        await d.app.renameItem("a2.md", "a3.md");
        await d.app.renameItem("b.md", "b2.md");
        await d.app.deleteItem("b2.md", false, CONFIRMED);
        await d.app.renameItem("c.md", "c2.md");
        await d.app.renameItem("c2.md", "c.md");
        await d.app.renameItem("e.md", "e2.md");
        await d.app.writeTextFile("e2.md", "e edited\n");
        await d.settle(); await d.settle();
        const expected = { "a3.md": "a\n", "c.md": "c\n", "e2.md": "e edited\n" };
        expect(srv.files()).toEqual(expected);
        expect(own(await d.files())).toEqual(expected);
      });

      it("a synced note moved into a synced folder that is then renamed; a folder renamed and a note in it renamed or deleted", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "x\n");
        await d.app.createDir("F");
        await d.app.writeTextFile("F/a.md", "a\n");
        await d.app.createDir("P");
        await d.app.writeTextFile("P/p.md", "p\n");
        await d.app.writeTextFile("P/q.md", "q\n");
        await d.app.writeTextFile("P/r.md", "r\n");
        await d.settle();
        await d.app.renameItem("x.md", "F/x.md");
        await d.app.renameItem("F", "G");
        await d.app.renameItem("P", "Q");
        await d.app.renameItem("Q/p.md", "Q/p2.md");
        await d.app.deleteItem("Q/q.md", false, CONFIRMED);
        await d.settle(); await d.settle();
        const expected = { "G/a.md": "a\n", "G/x.md": "x\n", "Q/p2.md": "p\n", "Q/r.md": "r\n" };
        expect(srv.files()).toEqual(expected);
        expect(own(await d.files())).toEqual(expected);
      });

      it("a chain whose first note is new here leaves another device's note of that name, and ends with this one", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("Note 1.md", "mine\n");
        await d.app.renameItem("Note 1.md", "Mine.md");
        await d.app.renameItem("Mine.md", "Mine 2.md");
        await srv.put("Note 1.md", THEIRS);
        await d.settle(); await d.settle();
        const expected = { "Mine 2.md": "mine\n", "Note 1.md": THEIRS };
        expect(srv.files()).toEqual(expected);
        expect(own(await d.files())).toEqual(expected);
      });

      it("a new note moved onto the name of a synced note deleted just before takes its place", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "old\n");
        await d.app.writeTextFile("keep.md", "k\n");
        await d.settle();
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("n.md", "new\n");
        await d.app.renameItem("n.md", "x.md");
        await d.settle(); await d.settle();
        const expected = { "keep.md": "k\n", "x.md": "new\n" };
        expect(srv.files()).toEqual(expected);
        expect(own(await d.files())).toEqual(expected);
      });

      it("a note whose upload never reached the server is deleted, while another device's note took the name: that note stays", async () => {
        const srv = server(kind);
        const inner = srv.target();
        let failTheUpload = false;
        const target = new Proxy(inner, {
          get(t, key, receiver) {
            if (key !== "push") return Reflect.get(t, key, receiver);
            return async (op: SyncOperation) => {
              if (failTheUpload && op.operation === "write") { failTheUpload = false; throw new Error("network: unreachable"); }
              return t.push(op);
            };
          },
        });
        const d = await device(target);
        await d.first();
        failTheUpload = true;
        await d.app.writeTextFile("Sent.md", "sent\n");
        await d.cycle();
        expect(srv.files()).toEqual({});
        expect((await d.repo.getSyncState("Sent.md"))?.pending_push_sha ?? null).not.toBeNull();
        await d.app.deleteItem("Sent.md", false, CONFIRMED);
        await srv.put("Sent.md", THEIRS);
        await d.db.execute("UPDATE offline_queue SET next_retry_at = 0");
        await d.settle(); await d.settle();
        expect(srv.files()).toEqual({ "Sent.md": THEIRS });
        expect(own(await d.files())).toEqual({ "Sent.md": THEIRS });
      });

      it("a note whose upload went out but whose answer never came is moved: the remote copy is this device's own", async () => {
        const srv = server(kind);
        const inner = srv.target();
        let loseTheAnswer = false;
        const target = new Proxy(inner, {
          get(t, key, receiver) {
            if (key !== "push") return Reflect.get(t, key, receiver);
            return async (op: SyncOperation) => {
              const result = await t.push(op);
              if (loseTheAnswer && op.operation === "write") { loseTheAnswer = false; throw new Error("network: the answer was lost"); }
              return result;
            };
          },
        });
        const d = await device(target);
        await d.first();
        loseTheAnswer = true;
        await d.app.writeTextFile("Sent.md", "sent\n");
        await d.cycle();
        expect(srv.files()).toEqual({ "Sent.md": "sent\n" });
        await d.app.renameItem("Sent.md", "Moved.md");
        await d.db.execute("UPDATE offline_queue SET next_retry_at = 0");
        await d.settle(); await d.settle();
        expect(srv.files()).toEqual({ "Moved.md": "sent\n" });
        expect(own(await d.files())).toEqual({ "Moved.md": "sent\n" });
      });
    });
  }
});

/**
 * Chains of two to four operations on one note before anything went out —
 * renamed (to a new name, back, into a folder), its folder renamed, edited,
 * deleted —, on notes this device synced and on notes new here, in random
 * order (loeschen-ohne-basis, review round 1: the rows move on with every
 * move, so what this device knew must be decided when each operation is
 * queued). Without another device: whatever the order, the server ends as
 * this device's vault. With another device's note under a name a new note
 * held for a moment: that note stays, and comes here.
 *
 * `CHAIN_ORACLE_SEEDS` runs more seeds (from `CHAIN_ORACLE_FROM`),
 * `CHAIN_ORACLE_TIMEOUT` gives them time; `CHAIN_ORACLE_DUMP` prints each end
 * state, for comparing two versions of the engine.
 */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface ChainPlan { ops: string[]; foreign: string | null }

/**
 * `failed`: the new notes' first uploads fail — `before` the remote saw them,
 * or `after` it applied them and only the answer was lost — before the chain
 * goes on (umbenennen-nach-gescheitertem-hochladen): their rows carry the mark
 * of an upload without answer, which proves nothing of the remote.
 */
async function playChains(d: Awaited<ReturnType<typeof device>>, srv: ReturnType<typeof server>, seed: number, withForeign: boolean, failed?: { gate: ReturnType<typeof failing>["gate"]; mode: "before" | "after" }): Promise<ChainPlan> {
  const random = mulberry32(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
  const ops: string[] = [];
  // Synced: two or three notes, some in a folder.
  const synced = ["k1.md", "S/k2.md", ...(random() < 0.5 ? ["k3.md"] : ["S/k3.md"])];
  await d.app.createDir("S");
  for (const p of synced) await d.app.writeTextFile(p, `${p} synced\n`);
  await d.app.writeTextFile("keep.md", "keep\n");
  await d.settle();
  // New here: one or two notes, one maybe in a new folder.
  const fresh = random() < 0.5 ? ["n1.md"] : ["n1.md", random() < 0.5 ? "T/n2.md" : "n2.md"];
  for (const p of fresh) {
    if (p.includes("/")) await d.app.createDir(p.slice(0, p.lastIndexOf("/")));
    await d.app.writeTextFile(p, `${p} new\n`);
  }
  if (failed) {
    failed.gate.mode = failed.mode;
    failed.gate.pass = failed.gate.pushes;
    await d.cycle().catch(() => undefined);
    failed.gate.pass = Infinity;
  }
  const exists = async (p: string) => d.app.exists(p);
  let counter = 0;
  const freshName = (dir: string) => `${dir ? `${dir}/` : ""}r${seed}-${++counter}.md`;
  // Each subject's current path and its earlier names.
  const subjects = [...new Set([pick(synced), ...fresh.filter(() => random() < 0.8), ...(random() < 0.4 ? [pick(synced)] : [])])]
    .map((p) => ({ path: p, was: [] as string[], left: 2 + Math.floor(random() * 3), gone: false, isNew: fresh.includes(p) }));
  // Names a new note held for a moment, and when; folder moves, and when.
  const passedNames: { path: string; at: number }[] = [];
  const folderMoves: { from: string; at: number }[] = [];
  while (subjects.some((x) => !x.gone && x.left > 0)) {
    const x = pick(subjects.filter((y) => !y.gone && y.left > 0));
    x.left--;
    const dir = x.path.includes("/") ? x.path.slice(0, x.path.lastIndexOf("/")) : "";
    const r = random();
    if (r < 0.15) {
      await d.app.deleteItem(x.path, false, CONFIRMED);
      ops.push(`delete ${x.path}`);
      x.gone = true;
    } else if (r < 0.3) {
      await d.app.writeTextFile(x.path, `${x.path} edited ${seed}\n`);
      ops.push(`edit ${x.path}`);
    } else if (r < 0.45 && dir) {
      // Its folder renamed: every subject in it moves along.
      const to = `${dir}${++counter}`;
      if (await exists(to)) continue;
      await d.app.renameItem(dir, to);
      ops.push(`rename ${dir} -> ${to}`);
      folderMoves.push({ from: dir, at: ops.length });
      for (const y of subjects) if (!y.gone && y.path.startsWith(`${dir}/`)) { y.was.push(y.path); y.path = to + y.path.slice(dir.length); }
    } else if (r < 0.55 && dir) {
      // Its folder deleted, with every note in it, synced or not.
      await d.app.deleteItem(dir, true, CONFIRMED);
      ops.push(`delete ${dir}/`);
      for (const y of subjects) if (!y.gone && y.path.startsWith(`${dir}/`)) y.gone = true;
    } else {
      const back = x.was.length > 0 && random() < 0.3 ? x.was[x.was.length - 1]! : null;
      const where = random() < 0.3 ? pick(["", "S", "U"]) : dir;
      let to = back ?? freshName(where);
      if (to.includes("/") && !(await exists(to.slice(0, to.lastIndexOf("/"))))) await d.app.createDir(to.slice(0, to.lastIndexOf("/")));
      if (await exists(to)) to = freshName(dir);
      await d.app.renameItem(x.path, to);
      ops.push(`rename ${x.path} -> ${to}`);
      if (x.isNew) passedNames.push({ path: x.path, at: ops.length });
      x.was.push(x.path);
      x.path = to;
    }
  }
  let foreign: string | null = null;
  if (withForeign) {
    // A name a new note held for a moment, and that nothing here holds now —
    // not in a folder this device moved later: a folder's move takes
    // whatever lies in it along, another device's note too, as before.
    const here = await d.files();
    const free = passedNames
      .filter(({ path, at }) => !folderMoves.some((m) => m.at > at && path.startsWith(`${m.from}/`)))
      .map(({ path }) => path)
      .filter((p) => !(p in here) && !Object.keys(here).some((k) => k.startsWith(`${p}/`)));
    if (free.length > 0) {
      foreign = pick(free);
      await srv.put(foreign, THEIRS);
    }
  }
  return { ops, foreign };
}

describe("a move after an upload whose answer never came (umbenennen-nach-gescheitertem-hochladen)", () => {
  it("a path to reconcile that a full listing to its end did not carry is not at the remote: it asks for no further full listing (nachzug F3)", async () => {
    const srv = server("dropbox");
    const target = srv.target();
    const d = await device(target);
    await d.first();
    const pull = vi.spyOn(target, "pull");
    d.engine.keepRefusedPaths(["gone.md"]);
    for (let i = 0; i < 6; i++) await d.cycle();
    const full = pull.mock.calls.filter(([cursor]) => cursor === undefined).length;
    expect(pull.mock.calls.length).toBe(6);
    expect(full).toBe(1);
  });

  it("a folder of exactly as many uploads without answer as a move records moves once, without copies (nachzug 2, review Q4)", async () => {
    const srv = server("drive");
    const d = await device(srv.target());
    await d.first();
    await d.app.createDir("Big");
    for (let i = 0; i < MAX_OWN_UPLOADS; i++) await d.app.writeTextFile(`Big/n${i}.md`, `note ${i}\n`);
    await d.settle();
    // Every upload arrived, every answer was lost: the rows carry only the mark.
    for (let i = 0; i < MAX_OWN_UPLOADS; i++) {
      const sha = createHash("sha256").update(`note ${i}\n`).digest("hex");
      await d.db.execute("UPDATE sync_state SET base_sha256 = NULL, base_etag = NULL, base_text = NULL, pending_push_sha = ? WHERE path = ?", [sha, `Big/n${i}.md`]);
    }
    await d.app.renameItem("Big", "Bigger");
    const queued = await d.db.queryOne<{ remote_known: number; own_uploads: string | null }>("SELECT remote_known, own_uploads FROM offline_queue WHERE operation = 'rename'");
    expect(queued?.remote_known).toBe(2);
    expect(Object.keys(JSON.parse(queued!.own_uploads!))).toHaveLength(MAX_OWN_UPLOADS);
    for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
    const count = (o: Record<string, string>, pre: string) => Object.keys(o).filter((k) => k.startsWith(pre)).length;
    const atServer = srv.files(), here = own(await d.files());
    expect([count(atServer, "Big/"), count(atServer, "Bigger/"), count(here, "Big/"), count(here, "Bigger/")]).toEqual([0, MAX_OWN_UPLOADS, 0, MAX_OWN_UPLOADS]);
  }, 120_000);

  // The device uploads a new note and gets no answer; before its next cycle it
  // renames the note. The upload marked the row (`pending_push_sha`), which
  // is no proof the remote has it: whether it does, the move learns from the
  // remote's bytes before it moves anything.
  async function failedUpload(kind: Kind, landed: boolean) {
    const srv = server(kind);
    const { target, gate } = failing(srv.target());
    const d = await device(target);
    await d.first();
    gate.mode = landed ? "after" : "before";
    gate.pass = gate.pushes;
    await d.app.writeTextFile("X.md", "mine X\n");
    await d.cycle().catch(() => undefined);
    gate.pass = Infinity;
    expect((await d.repo.getSyncState("X.md"))?.pending_push_sha).toBeTruthy();
    return { srv, d, gate };
  }
  const settled = async (d: Awaited<ReturnType<typeof device>>) => {
    for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
  };
  for (const kind of ["webdav", "drive", "dropbox", "s3"] as const) {
    it(`${kind}: the upload never arrived and another device created the name: its note stays, this one goes up at the new name`, async () => {
      const { srv, d } = await failedUpload(kind, false);
      await srv.put("X.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      await settled(d);
      expect(srv.files()).toEqual({ "X.md": THEIRS, "Y.md": "mine X\n" });
      expect(own(await d.files())).toEqual({ "X.md": THEIRS, "Y.md": "mine X\n" });
    });
    it(`${kind}: another device's note seen while this one's move waited comes here once the move is through (nachzug F3, seed 92)`, async () => {
      const { srv, d, gate } = await failedUpload(kind, true);
      await srv.put("X.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      // One more cycle that breaks off after one push went through.
      gate.mode = "after"; gate.pass = gate.pushes + 1;
      await d.cycle().catch(() => undefined);
      gate.pass = Infinity;
      await d.app.renameItem("Y.md", "Z.md");
      await d.app.renameItem("Z.md", "W.md");
      await d.app.deleteItem("W.md", false, CONFIRMED);
      await settled(d);
      expect(srv.files()).toEqual({ "X.md": THEIRS });
      expect(own(await d.files())).toEqual({ "X.md": THEIRS });
    });
    // Moved back and forth while the first moves are refused at another
    // device's note: a refused move deletes no old name that holds the file
    // here again (nachzug F2 and F4, seed 102). Without that, the deletion
    // waits behind the file's own write, keeps the reconcile away from it and
    // the write ends waiting for a person.
    for (const [shape, landed] of [["arrived", true], ["never arrived", false]] as const) {
      it(`${kind}: the upload ${shape}, the move goes back and forth at another device's note: it ends here as a copy, nothing waits (nachzug F2, seed 102)`, async () => {
        const { srv, d, gate } = await failedUpload(kind, landed);
        await srv.put("X.md", THEIRS);
        await d.app.renameItem("X.md", "Y.md");
        gate.mode = "after"; gate.pass = gate.pushes + 1;
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        await d.app.renameItem("Y.md", "X.md");
        await d.app.renameItem("X.md", "Y.md");
        await d.app.renameItem("Y.md", "X.md");
        await settled(d);
        const here = own(await d.files());
        expect(srv.files()).toEqual({ "X.md": THEIRS });
        expect(Object.entries(here).filter(([p]) => !p.includes(".CONFLICT"))).toEqual([["X.md", THEIRS]]);
        expect(Object.values(here)).toContain("mine X\n");
        expect(await d.db.query("SELECT file_path FROM offline_queue")).toEqual([]);
      });
    }
    it(`${kind}: a proven old name another device writes after the refused move keeps that device's text (nachzug 2, review Q1f)`, async () => {
      const { srv, d } = await failedUpload(kind, true);
      await srv.put("Y.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      await d.app.renameItem("Y.md", "Z.md");
      await d.cycle().catch(() => undefined);
      await srv.put("X.md", "third device at X\n");
      await settled(d);
      const all = [...Object.values(srv.files()), ...Object.values(own(await d.files()))];
      expect(all).toContain("third device at X\n");
      expect(all).toContain(THEIRS);
      expect(all).toContain("mine X\n");
    });
    it(`${kind}: the upload arrived, only its answer was lost: the move moves it, without a copy`, async () => {
      const { srv, d } = await failedUpload(kind, true);
      await d.app.renameItem("X.md", "Y.md");
      await settled(d);
      expect(srv.files()).toEqual({ "Y.md": "mine X\n" });
      expect(own(await d.files())).toEqual({ "Y.md": "mine X\n" });
    });
    it(`${kind}: the upload arrived, the move is refused at a name another device took: the old name goes, nothing comes back (nachzug F2)`, async () => {
      const { srv, d } = await failedUpload(kind, true);
      await srv.put("Y.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      await settled(d);
      const remote = srv.files();
      const here = own(await d.files());
      expect(remote["X.md"]).toBeUndefined();
      expect(here["X.md"]).toBeUndefined();
      expect(remote["Y.md"]).toBe(THEIRS);
      expect([...Object.values(remote), ...Object.values(here)]).toContain("mine X\n");
    });
    it(`${kind}: the upload arrived, the move is refused, and the note moved on before it went: the old name goes too (nachzug F2, seed 52)`, async () => {
      const { srv, d } = await failedUpload(kind, true);
      await srv.put("Y.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      await d.app.renameItem("Y.md", "Z.md");
      await settled(d);
      expect(srv.files()).toEqual({ "Y.md": THEIRS, "Z.md": "mine X\n" });
      expect(own(await d.files())).toEqual({ "Y.md": THEIRS, "Z.md": "mine X\n" });
    });
    it(`${kind}: the upload never arrived, the move is refused, another device's note at both names: both stay`, async () => {
      const { srv, d } = await failedUpload(kind, false);
      await srv.put("X.md", THEIRS);
      await srv.put("Y.md", "second other device\n");
      await d.app.renameItem("X.md", "Y.md");
      await settled(d);
      const remote = srv.files();
      expect(remote["X.md"]).toBe(THEIRS);
      expect(remote["Y.md"]).toBe("second other device\n");
      expect([...Object.values(remote), ...Object.values(own(await d.files()))]).toContain("mine X\n");
    });
    it(`${kind}: the upload arrived and another device wrote over it: its note stays`, async () => {
      const { srv, d } = await failedUpload(kind, true);
      await srv.put("X.md", THEIRS);
      await d.app.renameItem("X.md", "Y.md");
      await settled(d);
      expect(srv.files()).toEqual({ "X.md": THEIRS, "Y.md": "mine X\n" });
      expect(own(await d.files())).toEqual({ "X.md": THEIRS, "Y.md": "mine X\n" });
    });
  }
});

describe("a deletion that waits while the note at its name moves on (abgleich-eigene-notiz-verloren)", () => {
  /** Every queued operation due now, and cycles enough for all of them. */
  const drain = async (d: Awaited<ReturnType<typeof device>>) => {
    for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
  };
  const values = (files: Record<string, string>) => Object.values(files).sort();

  for (const kind of ["webdav", "drive", "dropbox", "s3"] as const) {
    describe(kind, () => {
      it("a move refused for another device's note, the note moved back, on into a folder, the folder renamed: the note stays, here and there (chain 195)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("r1.md", "S1\n");
        await d.settle();
        await srv.put("k.md", THEIRS);
        await d.app.renameItem("r1.md", "k.md");
        // The move is refused at its destination: the old name is to go, the new name to get this note.
        await d.cycle();
        await d.app.renameItem("k.md", "r1.md");
        await d.app.renameItem("r1.md", "U/r3.md");
        await d.app.renameItem("U", "U4");
        await drain(d);
        expect(values(srv.files())).toContain("S1\n");
        expect(values(srv.files())).toContain(THEIRS);
        expect(values(own(await d.files()))).toContain("S1\n");
        expect(await d.queue.getPendingOperations()).toEqual([]);
      });

      it("deleted, a new note under the name, moved away and back: the new note replaces the old one there, without a copy (chains 97, 30)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "old\n");
        await d.settle();
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "new\n");
        await d.app.renameItem("x.md", "y.md");
        await d.app.renameItem("y.md", "x.md");
        await drain(d);
        expect(srv.files()).toEqual({ "x.md": "new\n" });
        expect(own(await d.files())).toEqual({ "x.md": "new\n" });
      });

      it("deleted, a new note under the name, moved away; another device then makes the old name: its note stays there, this one at the new name (chain 226)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("k4.md", "old\n");
        await d.settle();
        await d.app.deleteItem("k4.md", false, CONFIRMED);
        await d.app.writeTextFile("k4.md", "new\n");
        await d.app.renameItem("k4.md", "r1.md");
        await d.cycle();
        await srv.put("k4.md", THEIRS);
        await drain(d);
        expect(srv.files()).toEqual({ "k4.md": THEIRS, "r1.md": "new\n" });
        expect(own(await d.files())).toEqual({ "k4.md": THEIRS, "r1.md": "new\n" });
      });

      it("a folder moved, a note in it deleted, a new note under its name moved on: the old note goes at the remote, though the move gave it a new marker there (chain 28)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("S/r1.md", "old\n");
        await d.app.writeTextFile("S/keep.md", "keep\n");
        await d.settle();
        await d.app.renameItem("S", "S2");
        await d.app.deleteItem("S2/r1.md", false, CONFIRMED);
        await d.app.writeTextFile("S2/r1.md", "new\n");
        await d.app.renameItem("S2/r1.md", "S/r3.md");
        await drain(d);
        expect(srv.files()).toEqual({ "S2/keep.md": "keep\n", "S/r3.md": "new\n" });
        expect(own(await d.files())).toEqual({ "S2/keep.md": "keep\n", "S/r3.md": "new\n" });
      });

      it("a note never synced, deleted; a new note under its name goes up, another device changes it, this one moves it on: that device's note stays there, this one at the new name", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.settle();
        await d.app.writeTextFile("n1.md", "first\n");
        await d.app.deleteItem("n1.md", false, CONFIRMED);
        await d.app.writeTextFile("n1.md", "new\n");
        await d.cycle();
        expect(srv.files()["n1.md"]).toBe("new\n");
        await d.app.renameItem("n1.md", "r2.md");
        await srv.put("n1.md", THEIRS);
        await drain(d);
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "n1.md": THEIRS, "r2.md": "new\n" });
        expect(own(await d.files())).toEqual({ "keep.md": "keep\n", "n1.md": THEIRS, "r2.md": "new\n" });
      });

      it("an edit gone up without answer, the note deleted, a new note under its name moved on: the edit goes at the remote, not back here (chain 833)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.app.writeTextFile("x.md", "v0\n");
        await d.settle();
        await d.app.writeTextFile("x.md", "v1\n");
        Object.assign(gate, { pass: 0, pushes: 0, mode: "after" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        expect(srv.files()["x.md"]).toBe("v1\n");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "new\n");
        await d.app.renameItem("x.md", "y.md");
        await drain(d);
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "y.md": "new\n" });
        expect(own(await d.files())).toEqual({ "keep.md": "keep\n", "y.md": "new\n" });
      });

      it("a new note gone up without answer, deleted, a new note under its name moved on: the first goes at the remote, not back here (no base, only the upload)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.settle();
        await d.app.writeTextFile("x.md", "v0\n");
        Object.assign(gate, { pass: 0, pushes: 0, mode: "after" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        expect(srv.files()["x.md"]).toBe("v0\n");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "new\n");
        await d.app.renameItem("x.md", "y.md");
        await drain(d);
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "y.md": "new\n" });
        expect(own(await d.files())).toEqual({ "keep.md": "keep\n", "y.md": "new\n" });
      });

      it("a note never synced, deleted; a new note under its name, a cycle, the note moved on: one note, at the new name (chain 113)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.settle();
        await d.app.writeTextFile("n1.md", "first\n");
        await d.app.deleteItem("n1.md", false, CONFIRMED);
        await d.app.writeTextFile("n1.md", "new\n");
        await d.cycle();
        await d.app.renameItem("n1.md", "r2.md");
        await drain(d);
        expect(srv.files()).toEqual({ "keep.md": "keep\n", "r2.md": "new\n" });
        expect(own(await d.files())).toEqual({ "keep.md": "keep\n", "r2.md": "new\n" });
      });

      it("deleted, a new note under the name, moved away, and another device changed the old note meanwhile: its version is not deleted and comes here", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        await d.app.writeTextFile("x.md", "old\n");
        await d.settle();
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "new\n");
        await d.app.renameItem("x.md", "y.md");
        await srv.put("x.md", THEIRS);
        await drain(d);
        expect(srv.files()).toEqual({ "x.md": THEIRS, "y.md": "new\n" });
        expect(own(await d.files())).toEqual({ "x.md": THEIRS, "y.md": "new\n" });
      });
    });
  }

  // A mark covers only the note the deletion meant when it was queued (review 1).
  for (const kind of ["webdav", "drive", "dropbox", "s3"] as const) {
    describe(`${kind}: only the note the deletion meant`, () => {
      const start = async (seed: Record<string, string>) => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        for (const [path, body] of Object.entries({ ...seed, "keep.md": "keep\n" })) await d.app.writeTextFile(path, body);
        await d.settle();
        return { srv, d };
      };
      const ends = async (srv: ReturnType<typeof server>, d: Awaited<ReturnType<typeof device>>, files: Record<string, string>) => {
        await drain(d);
        expect(srv.files()).toEqual({ ...files, "keep.md": "keep\n" });
        expect(own(await d.files())).toEqual({ ...files, "keep.md": "keep\n" });
        expect(await d.db.query(`SELECT operation, file_path FROM offline_queue`)).toEqual([]);
      };

      it("deleted, another note takes the name and moves on: the deleted note stays gone, the other moves once (H1, T15)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n", "q.md": "Q0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.renameItem("q.md", "x.md");
        await d.app.renameItem("x.md", "y.md");
        await ends(srv, d, { "y.md": "Q0\n" });
      });

      it("the same with a change under the taken name (H1, T15b)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n", "q.md": "Q0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.renameItem("q.md", "x.md");
        await d.app.writeTextFile("x.md", "Q1\n");
        await d.app.renameItem("x.md", "y.md");
        await ends(srv, d, { "y.md": "Q1\n" });
      });

      it("a note moved into a folder deleted and made anew, changed, the folder renamed: the change reaches the remote (H2, T13)", async () => {
        const { srv, d } = await start({ "D/a.md": "old-a\n", "q.md": "Q0\n" });
        await d.app.deleteItem("D", true, CONFIRMED);
        await d.app.createDir("D");
        await d.app.renameItem("q.md", "D/q.md");
        await d.app.writeTextFile("D/q.md", "Q1\n");
        await d.app.renameItem("D", "F");
        await ends(srv, d, { "F/q.md": "Q1\n" });
      });

      it("the same, moved out again and the folder deleted again: one copy (H3, T14)", async () => {
        const { srv, d } = await start({ "D/a.md": "old-a\n", "q.md": "Q0\n" });
        await d.app.deleteItem("D", true, CONFIRMED);
        await d.app.createDir("D");
        await d.app.renameItem("q.md", "D/q.md");
        await d.app.renameItem("D/q.md", "r.md");
        await d.app.deleteItem("D", true, CONFIRMED);
        await ends(srv, d, { "r.md": "Q0\n" });
      });

      it("a folder deleted, a new note under a child's name moved out, the folder deleted again: the note goes up, nothing waits (H4, T2)", async () => {
        const { srv, d } = await start({ "D/a.md": "old-a\n", "D/b.md": "old-b\n" });
        await d.app.deleteItem("D", true, CONFIRMED);
        await d.app.writeTextFile("D/a.md", "NEW\n");
        await d.app.renameItem("D/a.md", "z.md");
        await d.app.deleteItem("D", true, CONFIRMED);
        await ends(srv, d, { "z.md": "NEW\n" });
      });

      it("the same, and another device puts a note into the folder: it stays and comes here (H4, T3)", async () => {
        const { srv, d } = await start({ "D/a.md": "old-a\n", "D/b.md": "old-b\n" });
        await d.app.deleteItem("D", true, CONFIRMED);
        await d.app.writeTextFile("D/a.md", "NEW\n");
        await d.app.renameItem("D/a.md", "z.md");
        await d.app.deleteItem("D", true, CONFIRMED);
        await srv.put("D/x.md", THEIRS);
        await ends(srv, d, { "D/x.md": THEIRS, "z.md": "NEW\n" });
      });

      it("a folder deleted, a new note under a child's name, the folder renamed: the note goes up there (H4, T3c)", async () => {
        const { srv, d } = await start({ "D/a.md": "old-a\n" });
        await d.app.deleteItem("D", true, CONFIRMED);
        await d.app.writeTextFile("D/a.md", "NEW\n");
        await d.app.renameItem("D", "E");
        await ends(srv, d, { "E/a.md": "NEW\n" });
      });

      it("deleted twice with a new note between, the last one moved away, and another device changed the old note: its version stays and comes here (the earliest deletion marks)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "N1\n");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "NEW\n");
        await d.app.renameItem("x.md", "y.md");
        await srv.put("x.md", THEIRS);
        await ends(srv, d, { "x.md": THEIRS, "y.md": "NEW\n" });
      });

      it("moved onto a name another device then takes, moved back, deleted: the deletion goes, that device's note stays and comes here (seed 508)", async () => {
        const { srv, d } = await start({ "r1.md": "S1\n" });
        await d.app.renameItem("r1.md", "r4.md");
        await srv.put("r4.md", THEIRS);
        await d.app.renameItem("r4.md", "r1.md");
        await d.app.deleteItem("r1.md", false, CONFIRMED);
        await ends(srv, d, { "r4.md": THEIRS });
      });

      it("deleted, a new note under the name moved on, deleted there too: nothing comes back (H5 without another device)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "NEW\n");
        await d.app.renameItem("x.md", "y.md");
        await d.app.deleteItem("y.md", false, CONFIRMED);
        await ends(srv, d, {});
      });

      it("deleted, a new note under the name moved on twice, deleted there: nothing comes back", async () => {
        const { srv, d } = await start({ "x.md": "X0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "NEW\n");
        await d.app.renameItem("x.md", "y.md");
        await d.app.renameItem("y.md", "z.md");
        await d.app.deleteItem("z.md", false, CONFIRMED);
        await ends(srv, d, {});
      });

      it("both deleted, a new note under the second name moved onto the first and deleted there: nothing comes back (seed 99 of the reviewer's oracle)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n", "k.md": "K0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.deleteItem("k.md", false, CONFIRMED);
        await d.app.writeTextFile("k.md", "NEW\n");
        await d.app.renameItem("k.md", "x.md");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await ends(srv, d, {});
      });

      it("deleted, a note whose upload went without answer moved onto the name and deleted there, another device changes the old note: its change comes here (the row the deletion marked, not the one moved there)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.app.writeTextFile("x.md", "X0\n");
        await d.settle();
        await d.app.writeTextFile("k.md", "NEW\n");
        Object.assign(gate, { pass: 0, pushes: 0, mode: "after" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        expect(srv.files()["k.md"]).toBe("NEW\n");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.renameItem("k.md", "x.md");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await srv.put("x.md", THEIRS);
        await ends(srv, d, { "x.md": THEIRS });
      });

      it("deleted, another synced note moved onto the name and deleted there, another device writes the old bytes again: both go (the bytes of the row the deletion marked)", async () => {
        const { srv, d } = await start({ "x.md": "X0\n", "k.md": "K0\n" });
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.renameItem("k.md", "x.md");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await srv.put("x.md", "X0\n");
        await ends(srv, d, {});
      });

      it("a note moved onto a name freed by a deletion, deleted there, another device writes that name: its note stays (`main` deleted it)", async () => {
        const { srv, d } = await start({ "r1.md": "R1\n", "S/k2.md": "K2\n" });
        await d.app.renameItem("S/k2.md", "S/r2.md");
        await d.app.deleteItem("S/r2.md", false, CONFIRMED);
        await d.cycle();
        await d.app.renameItem("r1.md", "S/r2.md");
        await d.app.deleteItem("S/r2.md", false, CONFIRMED);
        await d.cycle();
        await srv.put("S/r2.md", THEIRS);
        await drain(d);
        // That the first note comes back at its old name is `main`'s too: not this class.
        expect(srv.files()["S/r2.md"]).toBe(THEIRS);
        expect(own(await d.files())["S/r2.md"]).toBe(THEIRS);
      });

      it("a new note moved onto a name freed by a deletion, deleted there, another device writes that name: its note stays, nothing else (seed 993 of the reviewer's oracle)", async () => {
        const { srv, d } = await start({ "S/k2.md": "K2\n" });
        await d.app.writeTextFile("n1.md", "N1\n");
        await d.app.renameItem("n1.md", "r1.md");
        await d.app.renameItem("S/k2.md", "S/r2.md");
        await d.app.deleteItem("S/r2.md", false, CONFIRMED);
        await d.cycle();
        await d.app.renameItem("r1.md", "S/r2.md");
        await d.app.deleteItem("S/r2.md", false, CONFIRMED);
        await d.cycle();
        await srv.put("S/r2.md", THEIRS);
        await ends(srv, d, { "S/r2.md": THEIRS });
      });

      it("deleted, a new note under its name gone up, moved onto a deleted name, the folder deleted: nothing comes back (seed 752 of the reviewer's oracle)", async () => {
        const { srv, d } = await start({ "n1.md": "N1\n", "S/k3.md": "K3\n", "S/k2.md": "K2\n" });
        await d.app.deleteItem("n1.md", false, CONFIRMED);
        await d.app.writeTextFile("n1.md", "new\n");
        await d.cycle();
        await d.app.deleteItem("S/k3.md", false, CONFIRMED);
        await d.app.renameItem("n1.md", "S/k3.md");
        await d.cycle();
        await d.app.deleteItem("S", true, CONFIRMED);
        await ends(srv, d, {});
      });

      it("moved onto a name another device took, deleted there, a new note moved onto the name: that device's note stays at the remote", async () => {
        const { srv, d } = await start({ "k1.md": "K1\n" });
        await d.app.renameItem("k1.md", "r1.md");
        await srv.put("r1.md", THEIRS);
        await d.app.deleteItem("r1.md", false, CONFIRMED);
        await d.app.writeTextFile("n.md", "N\n");
        await d.app.renameItem("n.md", "r1.md");
        await drain(d);
        expect(Object.values(srv.files())).toContain(THEIRS);
      });

      it("moved onto a name another device took and back, broken off, moved there again: no note is lost", async () => {
        for (const pass of [0, 1, 2, 3]) for (const mode of ["before", "after"] as const) {
          const srv = server(kind);
          const { target, gate } = failing(srv.target());
          const d = await device(target);
          await d.first();
          await d.app.writeTextFile("k1.md", "K1\n");
          await d.app.writeTextFile("keep.md", "k\n");
          await d.settle();
          await srv.put("U/r3.md", THEIRS);
          await d.app.renameItem("k1.md", "U/r3.md");
          await d.cycle().catch(() => undefined);
          await d.app.renameItem("U/r3.md", "k1.md");
          Object.assign(gate, { pass, pushes: 0, mode });
          await d.cycle().catch(() => undefined);
          gate.pass = Infinity;
          await d.app.renameItem("k1.md", "U/r3.md");
          await drain(d);
          const everywhere = [...Object.values(srv.files()), ...Object.values(own(await d.files()))];
          expect(everywhere, `pass ${pass} ${mode}`).toContain("K1\n");
          expect(Object.values(srv.files()), `pass ${pass} ${mode}`).toContain(THEIRS);
        }
      });

      it("a move gone up without answer, deleted, a note moved onto its name, the folder deleted: nothing comes back (seed 1796 of the reviewer's oracle)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.first();
        for (const [path, body] of Object.entries({ "keep.md": "keep\n", "n1.md": "N1\n", "S/k2.md": "K2\n", "S/k4.md": "K4\n" })) await d.app.writeTextFile(path, body);
        await d.settle();
        await d.app.renameItem("n1.md", "r1.md");
        await srv.put("n1.md", THEIRS);
        await d.app.deleteItem("S/k2.md", false, CONFIRMED);
        Object.assign(gate, { pass: 2, pushes: 0, mode: "after" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        await d.app.deleteItem("S/k4.md", false, CONFIRMED);
        await d.app.renameItem("r1.md", "S/k4.md");
        await d.cycle().catch(() => undefined);
        await d.app.deleteItem("S", true, CONFIRMED);
        await drain(d);
        expect(srv.files()["S/k4.md"]).toBeUndefined();
        expect(own(await d.files())["S/k4.md"]).toBeUndefined();
      });

      // A note moved onto the name of one deleted before it went (`moved_over`):
      // the move replaces exactly the version the deletion meant, on that
      // version's marker, never another device's version and never without a
      // marker — whether the moved note was at the remote (a refused move,
      // then its upload) or never was (the move goes as an upload).
      // Not yet on S3, as on main: a move of a note never at the remote is
      // asked about its destination first, refused, and its upload compared
      // with the version deleted there, which comes back (follow-up
      // `s3-zug-auf-geloeschten-namen`; asking the source first brought other
      // deleted versions back in the review oracle).
      for (const synced of [true, false]) for (const theirs of [false, true]) {
        (kind === "s3" && !synced && !theirs ? it.fails : it)(`deleted, ${synced ? "a synced" : "a new"} note moved onto its name${theirs ? ", another device changes the deleted one" : ""}: the move replaces only the deleted version, on its marker${kind === "s3" && !synced && !theirs ? " (not yet)" : ""}`, async () => {
          const srv = server(kind);
          const real = srv.target();
          const writes: SyncOperation[] = [];
          const push = real.push.bind(real);
          real.push = async (op: SyncOperation) => {
            if (op.operation === "write" && op.file_path === "x.md") writes.push({ ...op, content: undefined });
            return push(op);
          };
          const d = await device(real);
          await d.first();
          await d.app.writeTextFile("keep.md", "keep\n");
          await d.app.writeTextFile("x.md", "X0\n");
          if (synced) await d.app.writeTextFile("k.md", "K\n");
          await d.settle();
          const meant = (await d.db.queryOne<{ base_etag: string | null }>(`SELECT base_etag FROM sync_state WHERE path = 'x.md'`))?.base_etag;
          expect(meant).toBeTruthy();
          await d.app.deleteItem("x.md", false, CONFIRMED);
          if (!synced) await d.app.writeTextFile("k.md", "K\n");
          await d.app.renameItem("k.md", "x.md");
          if (theirs) await srv.put("x.md", THEIRS);
          await drain(d);
          const there = srv.files();
          const here = own(await d.files());
          expect(Object.values(there)).not.toContain("X0\n");
          expect(Object.values(here)).not.toContain("X0\n");
          expect([...Object.values(here), ...Object.values(there)]).toContain("K\n");
          if (theirs) expect(Object.values(there)).toContain(THEIRS);
          else {
            expect(there["x.md"]).toBe("K\n");
            expect(here["x.md"]).toBe("K\n");
            expect(there["k.md"]).toBeUndefined();
          }
          // The writes that replaced a version at the name carried a condition:
          // the deleted version's marker, or "no file" after it went.
          for (const op of writes) expect(op.expectedRemote, JSON.stringify(op.expectedRemote)).toBeTruthy();
          if (!theirs) expect(writes.some((op) => op.expectedRemote?.kind === "marker" && op.expectedRemote.marker === meant)).toBe(true);
        });
      }

      // What `main` does as well, with no deletion in the chain (seed 1140 of
      // the reviewer's oracle, Drive and Dropbox, reduced): the move refused
      // onto another device's note leaves this device's row at the new name,
      // the next move takes that device's note at the remote without asking
      // which version lies there (folgestrang verschieben-nur-eigene-fassung),
      // and the listing then replaces this device's note with it. On WebDAV the
      // note stays at its first name. Expected to fail until that strand lands.
      (kind === "webdav" ? it : it.fails)("a move refused onto another device's note, moved on: this device's note stays here (seed 1140, reduced; not yet)", async () => {
        const srv = server(kind);
        const d = await device(srv.target());
        await d.first();
        for (const [path, body] of Object.entries({ "k1.md": "K1\n", "keep.md": "keep\n" })) await d.app.writeTextFile(path, body);
        await d.settle();
        await srv.put("r2.md", THEIRS);
        await d.app.renameItem("k1.md", "r1.md");
        await d.app.renameItem("r1.md", "r2.md");
        await d.app.renameItem("r2.md", "r5.md");
        await drain(d);
        expect(Object.values(own(await d.files()))).toContain("K1\n");
      });

      it("a folder moved where another device made one, a note in it deleted: the move is refused, the note goes at its old name (seed 540)", async () => {
        const { srv, d } = await start({ "S/x.md": "X\n", "S/y.md": "Y\n" });
        await d.app.renameItem("S", "S1");
        await d.app.deleteItem("S1/x.md", false, CONFIRMED);
        await srv.put("S1/o.md", THEIRS);
        await drain(d);
        expect(srv.files()["S/x.md"]).toBeUndefined();
        expect(srv.files()["S1/x.md"]).toBeUndefined();
        expect(own(await d.files())["S/x.md"]).toBeUndefined();
        expect(own(await d.files())["S1/x.md"]).toBeUndefined();
        expect(srv.files()["S1/o.md"]).toBe(THEIRS);
      });

      it("an edit gone up without answer, the note deleted, a new note under its name whose upload breaks off, deleted too: nothing comes back (seed 2682)", async () => {
        const srv = server(kind);
        const { target, gate } = failing(srv.target());
        const d = await device(target);
        await d.first();
        await d.app.writeTextFile("keep.md", "keep\n");
        await d.app.writeTextFile("x.md", "X0\n");
        await d.settle();
        await d.app.writeTextFile("x.md", "X1\n");
        Object.assign(gate, { pass: 0, pushes: 0, mode: "after" });
        await d.cycle().catch(() => undefined);
        expect(srv.files()["x.md"]).toBe("X1\n");
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await d.app.writeTextFile("x.md", "NEW\n");
        Object.assign(gate, { pass: 0, pushes: 0, mode: "before" });
        await d.cycle().catch(() => undefined);
        gate.pass = Infinity;
        await d.app.deleteItem("x.md", false, CONFIRMED);
        await ends(srv, d, {});
      });

      // On S3 `main` deletes that note too: not this class (review 1, H5).
      if (kind !== "s3") {
        it("deleted, a new note moved onto a name another device holds, then deleted here: that device's note stays and comes here (H5, T17)", async () => {
          const { srv, d } = await start({ "x.md": "X0\n" });
          await d.app.deleteItem("x.md", false, CONFIRMED);
          await d.app.writeTextFile("x.md", "NEW\n");
          await srv.put("y.md", THEIRS);
          await d.app.renameItem("x.md", "y.md");
          await d.app.deleteItem("y.md", false, CONFIRMED);
          await ends(srv, d, { "y.md": THEIRS });
        });

        it("the same, the other device's note made only after the deletion here (H5, T17b)", async () => {
          const { srv, d } = await start({ "x.md": "X0\n" });
          await d.app.deleteItem("x.md", false, CONFIRMED);
          await d.app.writeTextFile("x.md", "NEW\n");
          await d.app.renameItem("x.md", "y.md");
          await d.app.deleteItem("y.md", false, CONFIRMED);
          await srv.put("y.md", THEIRS);
          await ends(srv, d, { "y.md": THEIRS });
        });
      }
    });
  }

  it("the mark outlives a restart between queueing and sending, and follows a deletion queued behind its files", async () => {
    const srv = server("webdav");
    const d = await device(srv.target());
    await d.first();
    await d.app.writeTextFile("r1.md", "S1\n");
    await d.settle();
    await srv.put("k.md", THEIRS);
    await d.app.renameItem("r1.md", "k.md");
    await d.cycle();
    await d.app.renameItem("k.md", "r1.md");
    await d.app.renameItem("r1.md", "U/r3.md");
    const marked = async () => ({
      rows: await d.db.query<{ path: string; owed_delete_id: number | null }>(`SELECT path, owed_delete_id FROM sync_state WHERE owed_delete_id IS NOT NULL`),
      ops: await d.db.query<{ id: number; operation: string; file_path: string; owed_delete_id: number | null }>(`SELECT id, operation, file_path, owed_delete_id FROM offline_queue ORDER BY id`),
    });
    const before = await marked();
    const deletion = before.ops.find((o) => o.operation === "delete" && o.file_path === "r1.md")!;
    expect(before.rows).toEqual([{ path: "U/r3.md", owed_delete_id: deletion.id }]);
    expect(before.ops.find((o) => o.operation === "rename" && o.file_path === "r1.md")?.owed_delete_id).toBe(deletion.id);
    // A restart: the schema opens again on the same database.
    await initializeSchema(d.db);
    expect(await marked()).toEqual(before);
    // The deletion goes behind (F44), with a new id: the marks follow it.
    await d.queue.requeueDeletionBehind(deletion as unknown as SyncOperation);
    const after = await marked();
    const renewed = after.ops.find((o) => o.operation === "delete" && o.file_path === "r1.md")!;
    expect(renewed.id).toBeGreaterThan(deletion.id);
    expect(after.rows).toEqual([{ path: "U/r3.md", owed_delete_id: renewed.id }]);
    expect(after.ops.find((o) => o.operation === "rename" && o.file_path === "r1.md")?.owed_delete_id).toBe(renewed.id);
    await drain(d);
    expect(values(srv.files())).toEqual([THEIRS, "S1\n"].sort());
    expect(values(own(await d.files()))).toContain("S1\n");
  });

  for (const kind of ["webdav", "drive"] as const) {
    it(`${kind}: a deletion discarded for a restore leaves its mark behind; a later deletion of the note there marks it anew`, async () => {
      const srv = server(kind);
      const d = await device(srv.target());
      await d.first();
      await d.app.writeTextFile("x.md", "old\n");
      await d.settle();
      await d.app.deleteItem("x.md", false, CONFIRMED);
      await d.app.writeTextFile("x.md", "n1\n");
      await d.app.renameItem("x.md", "y.md");
      const first = (await d.db.query<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete'`))[0]!;
      await d.queue.discardPendingDeletes(new Set([first.id]));
      await d.app.deleteItem("y.md", false, CONFIRMED);
      await d.app.writeTextFile("y.md", "n2\n");
      await d.app.renameItem("y.md", "z.md");
      const second = (await d.db.query<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete'`))[0]!;
      expect(await d.db.query(`SELECT path, owed_delete_id FROM sync_state WHERE owed_delete_id IS NOT NULL`)).toEqual([{ path: "z.md", owed_delete_id: second.id }]);
      await drain(d);
      expect(srv.files()).toEqual({ "z.md": "n2\n" });
      expect(own(await d.files())).toEqual({ "z.md": "n2\n" });
    });
  }

  it("a deletion marks only the row at exactly its path, and only one with a base: never a folder's files, never a row of an upload alone", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    await initializeSchema(db);
    await db.execute(`INSERT INTO sync_state (path, base_sha256, base_etag) VALUES ('D/a.md', 'a', 'e1'), ('m.md', 'm', 'e2')`);
    await db.execute(`INSERT INTO sync_state (path, pending_push_sha) VALUES ('n.md', 'n')`);
    const queue = new SyncQueue(db);
    await queue.queueDeletePaths(["D", "D/a.md", "n.md", "m.md"]);
    const ids = Object.fromEntries((await db.query<{ id: number; file_path: string }>(`SELECT id, file_path FROM offline_queue`)).map((o) => [o.file_path, o.id]));
    expect(await db.query(`SELECT path, owed_delete_id FROM sync_state ORDER BY path`)).toEqual([
      { path: "D/a.md", owed_delete_id: ids["D/a.md"] },
      { path: "m.md", owed_delete_id: ids["m.md"] },
      { path: "n.md", owed_delete_id: null },
    ]);
    expect(await queue.owedRowOf(ids["D"]!)).toBeNull();
    expect(await db.query(`SELECT owed_delete_id FROM offline_queue WHERE owed_delete_id IS NOT NULL`)).toEqual([]);
  });

  it("a database from before the marks gains both columns, empty, and the table of rows kept for a deletion", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    await initializeSchema(db);
    await db.execute(`DROP TABLE owed_rows`);
    await db.execute(`DROP INDEX idx_offline_queue_owed_delete`);
    await db.execute(`DROP INDEX idx_sync_state_owed_delete`);
    await db.execute(`ALTER TABLE offline_queue DROP COLUMN owed_delete_id`);
    await db.execute(`ALTER TABLE sync_state DROP COLUMN owed_delete_id`);
    await db.execute(`INSERT INTO sync_state (path, base_sha256) VALUES ('a.md', 'x')`);
    await db.execute(`INSERT INTO offline_queue (file_path, operation, queued_at) VALUES ('a.md', 'delete', 1)`);
    await initializeSchema(db);
    expect(await db.query(`SELECT owed_delete_id FROM sync_state`)).toEqual([{ owed_delete_id: null }]);
    expect(await db.query(`SELECT owed_delete_id FROM offline_queue`)).toEqual([{ owed_delete_id: null }]);
    expect(await db.query(`SELECT * FROM owed_rows`)).toEqual([]);
  });
});

describe("chains of operations on one note before anything went out (oracle)", () => {
  // Where the new notes' uploads arrived and only their answers were lost,
  // and another device then wrote a note under a name one of them held, a
  // chain may end apart from this vault — on `main` alike, seed for seed: a
  // move refused at its destination (`replaceRefusedRename`) earlier in the
  // chain leaves a note this device deleted or an older version of it at
  // the remote, or another device's note there without bringing it here.
  // Named follow-up `umbenennen-kette-nach-verweigerung`. There nothing may
  // be lost: the other device's note stays at the remote, and every note of
  // this vault stays here as it was, or in a conflict copy beside it.
  const keptAll = (expected: Record<string, string>, remote: Record<string, string>, after: Record<string, string>, foreign: string) =>
    remote[foreign] === THEIRS && Object.entries(expected).every(([p, t]) => p === foreign || after[p] === t
      || Object.entries(after).some(([q, u]) => u === t && q.startsWith(`${p.replace(/\.md$/, "")}.CONFLICT-`)));
  const first = Number(process.env.CHAIN_ORACLE_FROM ?? 1);
  const seeds = first - 1 + Number(process.env.CHAIN_ORACLE_SEEDS ?? 10);
  for (const kind of ["drive", "dropbox", "webdav"] as const) {
    it(`${kind}: the server ends as this vault, and another device's note under a name a new note held stays and comes here`, async () => {
      const failures: string[] = [];
      for (let seed = first; seed <= seeds; seed++) {
        for (const [withForeign, mode] of [[false, null], [true, null], [false, "before"], [true, "before"], [false, "after"], [true, "after"]] as const) {
          const srv = server(kind);
          const { target, gate } = failing(srv.target());
          const d = await device(target);
          await d.first();
          const plan = await playChains(d, srv, seed, withForeign, mode ? { gate, mode } : undefined);
          if (withForeign && plan.foreign === null) continue;
          const before = own(await d.files());
          for (let i = 0; i < 3; i++) { await d.db.execute("UPDATE offline_queue SET next_retry_at = 0"); await d.settle(); }
          const after = own(await d.files());
          const remote = srv.files();
          const expected = plan.foreign ? { ...before, [plan.foreign]: THEIRS } : before;
          if (process.env.CHAIN_ORACLE_DUMP) process.stdout.write(`CHAIN ${kind} ${seed} ${withForeign} ${mode} ${JSON.stringify(plan.ops)} ${JSON.stringify(Object.entries(remote).sort())} ${JSON.stringify(Object.entries(after).sort())}\n`);
          const sorted = (o: Record<string, string>) => JSON.stringify(Object.entries(o).sort());
          const off = sorted(remote) !== sorted(expected) || sorted(after) !== sorted(expected);
          if (off && !(mode === "after" && plan.foreign && keptAll(expected, remote, after, plan.foreign))) {
            failures.push(`seed ${seed}${mode ? ` uploads failed ${mode}` : ""} foreign ${plan.foreign}: ${plan.ops.join("; ")}\n  expected ${sorted(expected)}\n  server   ${sorted(remote)}\n  here     ${sorted(after)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    }, Number(process.env.CHAIN_ORACLE_TIMEOUT ?? 120_000));
  }
});

describe("the rules of the marks, one at a time (abgleich-eigene-notiz-verloren, review 2)", () => {

  it("an upload whose bytes were read before the deletion was queued is of the copy the deletion meant: the mark stays", async () => {
    const d = await device(server("webdav").target());
    await d.first();
    await d.app.writeTextFile("x.md", "X0\n");
    await d.settle();
    const before = Date.now() - 1000;
    await d.app.deleteItem("x.md", false, CONFIRMED);
    const deletion = (await d.db.queryOne<{ id: number }>(`SELECT id FROM offline_queue WHERE operation = 'delete' AND file_path = 'x.md'`))!.id;
    await d.queue.uploadReplacedDeleted("x.md", before);
    expect((await d.db.queryOne<{ owed_delete_id: number | null }>(`SELECT owed_delete_id FROM sync_state WHERE path = 'x.md'`))?.owed_delete_id).toBe(deletion);
    expect(await d.db.queryOne(`SELECT 1 FROM owed_rows WHERE delete_id = ?`, [deletion])).toBeFalsy();
    // Read after it: a new note's bytes; the deletion keeps what it expected, the row is the new note's.
    await d.queue.uploadReplacedDeleted("x.md", Date.now() + 1000);
    expect((await d.db.queryOne<{ owed_delete_id: number | null }>(`SELECT owed_delete_id FROM sync_state WHERE path = 'x.md'`))?.owed_delete_id).toBeNull();
    expect(await d.db.queryOne(`SELECT 1 FROM owed_rows WHERE delete_id = ?`, [deletion])).toBeTruthy();
  });

  it("a deletion settled as the name still here keeps the remote's version only with a marker", async () => {
    const d = await device(server("webdav").target());
    await d.first();
    for (const [etag, path] of [[null, "a.md"], ["e-b", "b.md"]] as const) {
      await d.db.execute(`INSERT INTO offline_queue (file_path, operation, queued_at, remote_known) VALUES (?, 'delete', ?, 1)`, [path, Date.now()]);
      const id = (await d.db.queryOne<{ id: number }>(`SELECT max(id) AS id FROM offline_queue`))!.id;
      await d.db.execute(`INSERT INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha, moved_onto) VALUES (?, ?, 'sha-of-it', NULL, 1)`, [id, etag]);
      await d.queue.markSynced(id, path, path, "there");
    }
    expect(await d.queue.movedOver("a.md")).toBeNull();
    expect(await d.queue.movedOver("b.md")).toEqual({ base_etag: "e-b", base_sha256: "sha-of-it", pending_push_sha: null });
  });

  it("a push at the name ends what a deletion there expected of the remote", async () => {
    const d = await device(server("webdav").target());
    await d.first();
    await d.app.writeTextFile("x.md", "X0\n");
    await d.settle();
    await d.db.execute(`INSERT INTO moved_over (path, base_etag, base_sha256, pending_push_sha) VALUES ('x.md', 'old', 'old-sha', NULL)`);
    await d.app.writeTextFile("x.md", "X1\n");
    await d.settle();
    expect(await d.queue.movedOver("x.md")).toBeNull();
  });
});
