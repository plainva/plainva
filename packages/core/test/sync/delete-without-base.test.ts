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
import { VaultIndexer } from "../../src/vault/VaultIndexer.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { SyncWorker } from "../../src/sync/SyncWorker.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";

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

type Kind = "webdav" | "drive" | "dropbox";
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
  const engine = new SyncEngine(queue, target, app, repo);
  const worker = new SyncWorker(engine, target, repo, backup, queue, 60_000);
  (worker as unknown as { isRunning: boolean }).isRunning = true;
  const pulled: string[] = [];
  worker.onFilesChanged = (paths) => void pulled.push(...paths);
  return {
    app, queue, repo, root, indexer, db,
    async cycle() {
      await worker.runCycle();
      for (const p of pulled.splice(0)) await indexer.indexPath(p);
      await queued;
    },
    async first() { await indexer.indexVaultFull(); await queued; await this.cycle(); },
    /** Cycles enough for one path's queued operations (one goes per cycle) and the pull after them. */
    async settle() { for (let i = 0; i < 4; i++) await this.cycle(); },
    files: () => localFiles(root),
  };
}

const CONFIRMED = { confirmed: true } as never;
/** The device's own files, without its backups. */
const own = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([k]) => !k.startsWith(".plainva")));

describe("whether this device knew a folder at the remote (SyncStateRepository.knowsBelow)", () => {
  it("only by a row with a base below it, its letters compared byte for byte, its characters counted as characters", async () => {
    const db = await realSqlite();
    closers.push(async () => { await db.close(); });
    const repo = new SyncStateRepository(db);
    await repo.updateBaseState("Known/a.md", "s1", null);
    await repo.updateBaseState("📁 Emoji/b.md", null, "e1");
    await repo.updateBaseState("Unseen/c.md", null, null);
    await repo.updateBaseState("Knownly.md", "s2", "e2");
    expect(await repo.knowsBelow("Known")).toBe(true);
    expect(await repo.knowsBelow("📁 Emoji")).toBe(true);
    expect(await repo.knowsBelow("known")).toBe(false);
    expect(await repo.knowsBelow("Unseen")).toBe(false);
    expect(await repo.knowsBelow("Know")).toBe(false);
    expect(await repo.knowsBelow("📁")).toBe(false);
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
    });
  }
});
