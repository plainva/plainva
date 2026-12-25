import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { realSqlite } from "../helpers/realSqlite.js";
import { byteExactDav } from "../helpers/byteExactDav.js";
import { dropboxApiFake } from "../helpers/dropboxApiFake.js";
import { driveApiFake } from "../helpers/driveApiFake.js";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.js";
import type { ISyncTarget } from "../../src/sync/ISyncTarget.js";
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
import { DeletionJournal } from "../../src/sync/deletionJournal.js";
import { OwnDeletionRegister } from "../../src/sync/ownDeletions.js";
import { resetRateBrakesForTests } from "../../src/sync/rateBrake.js";
import { foldNamesOnDisk, tempDiskFoldsNames } from "../helpers/foldingDisk.js";

/**
 * Parallel writes against one after the other (sync throughput, B1), on the
 * real chain (disk, index, queue, engine, worker, target). The device edits,
 * adds, deletes and renames; another client changes the server between
 * cycles; the server refuses some writes for a while (a 429 that is
 * repeated, a 503 that is not); engines are started anew. Every random case
 * runs three times:
 *
 * - with one write at a time and with `k` at a time, no cycle cut off: once
 *   the refusals are over, both must end the same — the same files byte for
 *   byte on the device (conflict copies by name without their time) and on
 *   the server, the same folders, the same rows in `sync_state` (hashes,
 *   whether a version is known, the push journal, the recheck mark), nothing
 *   left in the queue, and the same number of writes per file at the server;
 * - with one and with `k` at a time and some cycles cut off after a few
 *   requests: a cut lands at another point of the work when more writes are
 *   on their way, so the runs are not compared file by file; `k` at a time
 *   may leave nothing unsettled (see `consistency`) that one at a time with
 *   the same cuts does not leave too. What one at a time leaves unsettled is
 *   main's own behaviour (`PARALLEL_ORACLE_REPORT=1` prints it).
 *
 * Half the cases run on a disk that folds names as macOS and Windows do
 * (drawn from the seed, `foldingFor`), so every runner meets the same disks;
 * `PARALLEL_ORACLE_FOLD=1` or `=0` runs all cases on one kind.
 *
 * WebDAV and Drive take writes together. Dropbox takes one per account at a
 * time and refuses the others with 429 `too_many_write_operations`; it stays
 * at one write at a time, and its case runs the new way at one.
 * Main's engine before B1 (9a2f14669) against this one, both at one write at
 * a time, ended the same in 40 cases per service (run once, not kept).
 */

const closers: Array<() => Promise<void>> = [];
beforeEach(() => {
  resetRateBrakesForTests();
  if (!process.env.PARALLEL_ORACLE_LOG) for (const m of ["log", "warn", "info", "error"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
});
afterEach(async () => {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A number from a string, stable across runs (for choices that must not depend on timing). */
function hashOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}

type Kind = "webdav" | "drive" | "dropbox";
type Fetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** The server of one case: a fetch for the device, one for the other client, and what it holds. */
function server(kind: Kind) {
  if (kind === "webdav") {
    const dav = byteExactDav();
    return {
      fetch: dav.fetch as Fetch,
      target: (f: Fetch): ISyncTarget => {
        const t = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, f);
        t.allowRootCreation = false;
        return t;
      },
      files: () => Object.fromEntries([...dav.files.entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v.bytes)]).sort()),
      // Another client: its folders made as needed, its bytes as bytes.
      put: async (p: string, t: string) => {
        const url = (q: string) => `${dav.url}${q.split("/").map(encodeURIComponent).join("/")}`;
        const parts = p.split("/");
        for (let i = 1; i < parts.length; i++) await dav.fetch(`${url(parts.slice(0, i).join("/"))}/`, { method: "MKCOL" });
        await dav.fetch(url(p), { method: "PUT", body: new TextEncoder().encode(t) });
      },
      remove: (p: string) => dav.fetch(`${dav.url}${p.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" }),
      isWrite: (url: string, method: string) => method === "PUT" && !url.includes(".plainva"),
      busy: (_res: Response) => false,
      pathOf: async (url: string) => decodeURIComponent(new URL(url).pathname.slice(new URL(dav.url).pathname.length)),
      folders: () => [...dav.folders].filter((f) => f !== "" && !f.startsWith(".plainva")).sort(),
    };
  }
  if (kind === "drive") {
    const drive = driveApiFake();
    const enc = new TextEncoder();
    return {
      fetch: drive.fetchFn as Fetch,
      target: (f: Fetch): ISyncTarget => new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, f),
      files: () => Object.fromEntries([...drive.files().entries()].filter(([k]) => !k.startsWith(".plainva")).map(([k, v]) => [k, text(v)]).sort()),
      put: async (p: string, t: string) => { drive.put(p, enc.encode(t)); },
      remove: async (p: string) => { drive.removePath(p); },
      // An upload: a new file (multipart) or new content (media); folder creation and moves are no writes here.
      isWrite: (url: string, method: string) => {
        const u = new URL(url);
        return u.pathname.startsWith("/upload/drive/v3/files") && (method === "POST" || method === "PATCH");
      },
      busy: (_res: Response) => false,
      pathOf: async (url: string, init?: RequestInit) => {
        const u = new URL(url);
        const id = u.pathname.match(/\/files\/([^/]+)$/)?.[1];
        if (id) return drive.pathOfId(decodeURIComponent(id)) ?? `?${id}`;
        const body = init?.body instanceof Blob ? await init.body.text() : String(init?.body ?? "");
        const meta = JSON.parse(body.match(/\r\n\r\n(\{.*?\})\r\n--/s)?.[1] ?? "{}") as { name?: string; parents?: string[] };
        const parent = meta.parents?.[0] ? drive.pathOfId(meta.parents[0]) : "";
        return parent ? `${parent}/${meta.name}` : String(meta.name);
      },
      folders: () => drive.folderPaths().filter((f) => !f.startsWith(".plainva")),
    };
  }
  const box = dropboxApiFake({ writeMs: 2, retryAfter: "0.001" });
  return {
    fetch: box.fetchFn as Fetch,
    target: (f: Fetch): ISyncTarget => new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" } as never, f),
    files: () => Object.fromEntries([...box.files().entries()].filter(([k]) => !k.includes("/.plainva")).map(([k, v]) => [k.replace(/^\/Plainva\//, ""), text(v)]).sort()),
    put: async (p: string, t: string) => { box.put(`/Plainva/${p}`, t); },
    remove: async (p: string) => { box.remove(`/Plainva/${p}`); },
    isWrite: (url: string) => /\/files\/(upload|upload_session\/finish)$/.test(new URL(url).pathname),
    busy: (res: Response) => res.status === 429,
    folders: () => [] as string[],
    pathOf: async (_url: string, init?: RequestInit) => {
      const arg = JSON.parse(new Headers(init?.headers).get("Dropbox-API-Arg") ?? "{}") as { path?: string; commit?: { path?: string } };
      return (arg.path ?? arg.commit?.path ?? "").replace(/^\/Plainva\//, "");
    },
  };
}

const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** The vault's files; conflict copies by name without their time unless `exact`. */
async function filesIn(root: string, dir = "", normalize = true): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (rel.startsWith(".plainva")) continue;
    if (e.isDirectory()) Object.assign(out, await filesIn(root, rel, normalize));
    else out[normalize ? rel.replace(/\.CONFLICT[^./]*/, ".CONFLICT") : rel] = await fs.readFile(path.join(root, rel), "utf8");
  }
  return Object.fromEntries(Object.entries(out).sort());
}

/**
 * Whether one run has settled: every file (conflict copies aside, which not
 * every service receives) is the same here and on the server, and its row
 * says so (base and local hash are the file's, its version is known).
 */
function consistency(here: Record<string, string>, remote: Record<string, string>, rows: Array<Record<string, unknown>>): string[] {
  const out: string[] = [];
  const plain = (m: Record<string, string>) => Object.fromEntries(Object.entries(m).filter(([k]) => !k.includes(".CONFLICT")));
  const h = plain(here);
  const r = plain(remote);
  for (const k of new Set([...Object.keys(h), ...Object.keys(r)])) {
    if (h[k] !== r[k]) out.push(`${k}: here ${JSON.stringify(h[k])?.slice(0, 60)} remote ${JSON.stringify(r[k])?.slice(0, 60)}`);
  }
  for (const [k, t] of Object.entries(h)) {
    const sha = createHash("sha256").update(t, "utf8").digest("hex");
    const row = rows.find((x) => x.path === k);
    if (!row || row.local_sha256 !== sha || row.base_sha256 !== sha || !row.known) out.push(`${k}: row ${JSON.stringify(row)?.slice(0, 200)}`);
  }
  return out;
}

/**
 * One case, run with `alongside` writes at a time. The server's refusals are
 * chosen per (file, attempt), so both runs meet the same ones whatever the
 * order their requests take.
 */
async function runCase(seed: number, kind: Kind, alongside: number, cutting: boolean, folding: boolean) {
  resetRateBrakesForTests();
  const random = rng(seed);
  const srv = server(kind);
  const attempts = new Map<string, number>();
  const writesAt = new Map<string, number>();
  let refusing = true;
  /** A cycle in which the service fails every write (a real failure streak); no attempt counts. */
  let burst = false;
  /** What each write put at the server, per path, in order (a write sent twice shows up as a repeat). */
  const serverWrites = new Map<string, string[]>();
  let cuts = 0;
  let requests = 0;
  let cutAfter = Infinity;
  let cut: (() => void) | null = null;
  const deviceFetch: Fetch = async (input, init) => {
    const url = String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    // A little latency, so parallel requests do overlap.
    await new Promise<void>((r) => setTimeout(r, Math.floor(hashOf(`${seed}:${requests}:${url}`) * 3)));
    if (++requests >= cutAfter && cut) { cut(); cut = null; }
    if (srv.isWrite(url, method)) {
      const p = await srv.pathOf(url, init);
      // The attempt counts what the server decided, not when: a write the
      // Dropbox fake refuses as busy (it depends on what else runs at that
      // moment) is no attempt, so both runs meet the same refusals.
      if (burst) return new Response("", { status: 503 });
      const n = (attempts.get(p) ?? 0) + 1;
      const roll = hashOf(`${seed}:${p}:${n}`);
      if (refusing && n <= 2 && roll < 0.12) { attempts.set(p, n); return new Response("", { status: 429, headers: { "Retry-After": "0.001" } }); }
      if (refusing && n <= 2 && roll < 0.2) { attempts.set(p, n); return new Response("", { status: 503 }); }
      const res = await srv.fetch(input, init);
      if (!srv.busy(res)) attempts.set(p, n);
      if (res.ok) {
        writesAt.set(p, (writesAt.get(p) ?? 0) + 1);
        const body = init?.body;
        const sent = body instanceof Uint8Array ? text(body) : typeof body === "string" ? body : body instanceof Blob ? await body.text() : "";
        serverWrites.set(p, [...(serverWrites.get(p) ?? []), createHash("sha256").update(sent).digest("hex")]);
      }
      if (process.env.PARALLEL_ORACLE_LOG) console.log(`[req ${alongside}] WRITE ${p} #${n} -> ${res.status}`);
      return res;
    }
    const res = await srv.fetch(input, init);
    if (process.env.PARALLEL_ORACLE_LOG) console.log(`[req ${alongside}] ${method} ${url.replace(/^https:\/\/[^/]+/, "")} -> ${res.status}`);
    return res;
  };

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-parallel-"));
  closers.push(() => fs.rm(root, { recursive: true, force: true }));
  const db: IDatabaseAdapter = await realSqlite();
  closers.push(() => db.close());
  const raw = new LocalVaultAdapter(root);
  if (folding) foldNamesOnDisk(raw, root);
  const backup = new BackupVaultAdapter(raw);
  const queue = new SyncQueue(db);
  const repo = new SyncStateRepository(db);
  const app = new ConflictAwareVaultAdapter(new QueueingVaultAdapter(backup, queue), repo);
  const journal = new DeletionJournal(raw, "device");
  const own = new OwnDeletionRegister();
  let queued: Promise<unknown> = Promise.resolve();
  const later = (work: () => Promise<unknown>) => { queued = queued.then(work); };
  const indexer = new VaultIndexer(raw, db, {
    isOwnWrite: (p, sha256) => app.wasWrittenByUs(p, sha256),
    onExternalModification: (p) => later(() => queue.queueWrite(p)),
    onNewLocalFile: (p) => later(() => queue.queueWrite(p)),
    onLocalFileDeleted: (p, row) => {
      if (p.startsWith(".plainva")) return;
      if (own.consume(p, row)) return;
      later(() => queue.queueDelete(p));
    },
  });
  const target = srv.target(deviceFetch);
  let engine!: SyncEngine;
  let worker!: SyncWorker;
  const pulled: string[] = [];
  /** Starts the engine and worker (anew: a restart keeps disk, index and queue). */
  const start = () => {
    engine = new SyncEngine(queue, target, app, repo);
    engine.pushConcurrency = alongside;
    worker = new SyncWorker(engine, target, repo, backup, queue, 60_000, { deletionJournal: journal, ownDeletions: own });
    (worker as unknown as { isRunning: boolean }).isRunning = true;
    worker.onFilesChanged = (paths) => void pulled.push(...paths);
  };
  start();
  await raw.initialize();
  await indexer.indexVaultFull("open");
  /** Changes the other client made, and whether this device has had each in hand. */
  const foreign = new Map<string, { path: string; seen: boolean; superseded: boolean }>();
  const lookForForeign = async () => {
    const all = Object.values(await filesIn(root, "", false)).join("\n");
    for (const [tag, f] of foreign) if (!f.seen && all.includes(tag)) f.seen = true;
  };
  const cycle = async () => {
    if (process.env.PARALLEL_ORACLE_LOG) console.log(`[cycle ${alongside}] requests ${requests} cutAfter ${cutAfter}`);
    await worker.runCycle().catch((e) => { if (process.env.PARALLEL_ORACLE_LOG) console.log(`[cycle ${alongside}] threw ${(e as Error).message}`); });
    (worker as unknown as { isRunning: boolean }).isRunning = true;
    for (const p of pulled.splice(0)) await indexer.indexPath(p);
    await queued;
    await lookForForeign();
  };

  // Names a service may take for one (a folder in two cases, two
  // normalization forms) and system junk, besides the plain ones.
  const names = [
    "Inbox/One.md", "Inbox/Two.md", "Area/Three.md", "Area/Topic/Four.md", "Five.md", "Six.md", "Seven.md", "Eight.md", "Nine.md", "Ten.md", "Inbox/Eleven.md", "Twelve.md",
    "area/Thirteen.md", "Caf\u00e9.md", "Cafe\u0301.md", ".DS_Store",
  ];
  const pick = () => names[Math.floor(random() * names.length)]!;
  const rounds = 3 + Math.floor(random() * 3);
  for (let round = 0; round < rounds; round++) {
    const steps = 2 + Math.floor(random() * 10);
    for (let i = 0; i < steps; i++) {
      const r = random();
      const p = pick();
      const here = await raw.exists(p).catch(() => false);
      const say = (what: string) => { if (process.env.PARALLEL_ORACLE_LOG) console.log(`[step ${alongside}] round ${round} step ${i}: ${what}`); };
      say(`r=${r.toFixed(2)} ${p} here=${here}`);
      // A file with an open conflict refuses the write (as the editor meets it).
      if (r < 0.5 || !here) await app.writeTextFile(p, `# ${p}\n\nround ${round} step ${i} ${Math.floor(random() * 1000)}\n`).catch(() => undefined);
      else if (r < 0.65) await app.deleteItem(p, false, { confirmed: true } as never).catch(() => undefined);
      else if (r < 0.8) {
        const to = pick();
        if (to !== p && !(await raw.exists(to).catch(() => false))) await app.renameItem(p, to).catch(() => undefined);
      } else await app.writeTextFile(p, `${p} edited ${Math.floor(random() * 1000)}\n`).catch(() => undefined);
    }
    // Another client changes the server between cycles.
    const supersede = (p: string) => { for (const f of foreign.values()) if (!f.seen && f.path.normalize("NFC").toLowerCase() === p.normalize("NFC").toLowerCase()) f.superseded = true; };
    if (random() < 0.5) {
      const p = pick();
      const tag = `from elsewhere ${round} ${seed}`;
      if (process.env.PARALLEL_ORACLE_LOG) console.log(`[step ${alongside}] elsewhere puts ${p}`);
      supersede(p);
      // System junk is never brought here, by design.
      if (p !== ".DS_Store") foreign.set(`${tag} ${p}`, { path: p, seen: false, superseded: false });
      await srv.put(p, `${tag} ${p}\n`);
    }
    if (random() < 0.2) { const p = pick(); if (process.env.PARALLEL_ORACLE_LOG) console.log(`[step ${alongside}] elsewhere removes ${p}`); supersede(p); await srv.remove(p); }
    // Some cycles meet a service that fails every write (drawn in both variants).
    burst = random() < 0.15;
    await queued;
    // Some cycles are cut off after a few requests, some engines start anew.
    // (Drawn in both variants, so the rounds stay the same.)
    if (random() < 0.3) {
      const after = 1 + Math.floor(random() * 12);
      if (cutting) {
        cuts++;
        cutAfter = requests + after;
        cut = () => { (worker as unknown as { isRunning: boolean }).isRunning = false; };
      }
    }
    await cycle();
    burst = false;
    cut = null;
    cutAfter = Infinity;
    if (random() < 0.2) start();
  }
  // The refusals end; retries are due at once; both runs settle.
  refusing = false;
  for (let i = 0; i < 6; i++) {
    await db.execute("UPDATE offline_queue SET next_retry_at = 0");
    await cycle();
  }
  const rows = await db.query<Record<string, unknown>>(
    "SELECT path, local_sha256, base_sha256, remote_etag IS NOT NULL AS known, pending_push_sha, recheck FROM sync_state ORDER BY path",
  );
  const exactHere = await filesIn(root, "", false);
  const rawRemote = srv.files();
  return {
    consistent: consistency(exactHere, rawRemote, rows),
    here: await filesIn(root),
    folders: srv.folders(),
    remote: Object.fromEntries(Object.entries(srv.files()).map(([k, v]) => [k.replace(/\.CONFLICT[^./]*/, ".CONFLICT"), v]).sort()),
    rows: rows.map((r) => ({ ...r, path: String(r.path).replace(/\.CONFLICT[^./]*/, ".CONFLICT") })),
    left: (await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).map((op) => `${op.operation} ${op.file_path}`),
    stuck: await db.query<{ n: number }>("SELECT COUNT(*) AS n FROM offline_queue WHERE COALESCE(requires_manual_intervention, 0) = 1"),
    writes: Object.fromEntries([...writesAt.entries()].sort()),
    requests,
    cuts,
    // A change of the other client this device never had in hand and that
    // is gone: written over at the server.
    lost: [...foreign.entries()].filter(([, f]) => !f.seen && !f.superseded).map(([tag]) => tag).sort(),
    // The same bytes written to a path twice in a row: an upload sent again.
    repeated: [...serverWrites.entries()].filter(([, w]) => w.some((h, i) => i > 0 && w[i - 1] === h)).map(([p]) => p).sort(),
  };
}

/** What a run left unsettled (see `consistency`), the queue and a stuck write included. */
function unsettled(r: { consistent: string[]; left: string[]; stuck: Array<{ n: number }>; lost: string[]; repeated: string[] }): string[] {
  return [
    ...r.consistent,
    ...r.left.map((l) => `left over: ${l}`),
    ...(r.stuck[0]?.n ? [`${r.stuck[0].n} waiting for a person`] : []),
    ...r.lost.map((t) => `lost: ${t}`),
    ...r.repeated.map((p) => `sent twice: ${p}`),
  ];
}

/**
 * What an unsettled entry is about, without its texts: its kind and its path
 * as the services fold it (case and composition), so `area/x.md` here and
 * `Area/x.md` there are one unsettled file, and a lost change of the other
 * client is known by its path.
 */
function unsettledClass(entry: string): string {
  const fold = (p: string) => p.normalize("NFC").toLowerCase();
  for (const kind of ["lost: ", "sent twice: "]) {
    if (entry.startsWith(kind)) return `${kind}${fold(entry.split(" ").pop()!)}`;
  }
  if (entry.startsWith("left over: ")) return fold(entry);
  if (/^\d+ waiting for a person$/.test(entry)) return "waiting for a person";
  return `unsettled: ${fold(entry.slice(0, entry.indexOf(": ")))}`;
}

/** Where two results differ, entry by entry. */
function differences(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const key of Object.keys(a)) {
    const x = a[key] as Record<string, unknown> | unknown[];
    const y = b[key] as Record<string, unknown> | unknown[];
    if (JSON.stringify(x) === JSON.stringify(y)) continue;
    if (Array.isArray(x) && Array.isArray(y)) {
      // As multisets: a folder Drive holds twice is a difference.
      const xs = x.map((v) => JSON.stringify(v));
      const ys = y.map((v) => JSON.stringify(v));
      const minus = (from: string[], take: string[]) => {
        const rest = [...take];
        return from.filter((v) => { const i = rest.indexOf(v); if (i < 0) return true; rest.splice(i, 1); return false; });
      };
      out.push(`${key}: one only ${minus(xs, ys).join(" ")}; eight only ${minus(ys, xs).join(" ")}`);
    } else {
      const keys = [...new Set([...Object.keys(x ?? {}), ...Object.keys(y ?? {})])];
      for (const k of keys) {
        const vx = JSON.stringify((x as Record<string, unknown>)?.[k]);
        const vy = JSON.stringify((y as Record<string, unknown>)?.[k]);
        if (vx !== vy) out.push(`${key}[${k}]: one ${vx?.slice(0, 80)} eight ${vy?.slice(0, 80)}`);
      }
    }
  }
  return out;
}

/**
 * The disk of a case, drawn from its seed: half the cases run on a disk that
 * folds names (as macOS and Windows do, `foldNamesOnDisk`), half on one that
 * does not (Linux, Android). On a runner whose temporary folder folds names
 * itself, a case drawn for a non-folding disk cannot run and is skipped, so
 * every runner judges each case it runs the same (the macOS runner found
 * seed 23 at Drive while Linux never met a folding disk).
 */
const TEMP_DISK_FOLDS = tempDiskFoldsNames();
const foldingFor = (seed: number) => hashOf(`disk ${seed}`) < 0.5;

/** One case: what goes wrong at `k` at a time that does not at one at a time (empty when none). */
async function judge(seed: number, kind: Kind, k: number, folding: boolean): Promise<string[]> {
  const broken: string[] = [];
  // Without cut-off cycles both runs meet the same server at every
  // step, and must end the same in everything, the number of writes per
  // file and the push journal included.
  const { requests: _a, cuts: _c, ...a } = await runCase(seed, kind, 1, false, folding);
  const { requests: _b, cuts: _d, ...b } = await runCase(seed, kind, k, false, folding);
  const diff = differences(a as Record<string, unknown>, b as Record<string, unknown>);
  if (diff.length > 0) broken.push(`seed ${seed}: ${diff.slice(0, 8).join(" | ")}`);
  if (process.env.PARALLEL_ORACLE_REPORT && unsettled(a).length > 0) process.stdout.write(`[unsettled one at a time] ${kind} seed ${seed}: ${unsettled(a).join(" | ").slice(0, 1500)}` + "\n");
  // A cycle cut off after a number of requests stops at another point
  // of the work with more writes at a time (what is sent is booked, a
  // named limit), so the other client's changes meet another server
  // and the two runs may part ways for good. Each run is then held to
  // how far it settled: `k` at a time may leave nothing unsettled that
  // one at a time leaves neither with the same cuts nor without any.
  // (Seed 23 at Drive on a folding disk: with the cuts, one at a time
  // takes a pull the other runs never take and settles a file that every
  // run without cuts leaves unsettled, at one write at a time too; eight
  // at a time with the cuts ends byte for byte as one at a time without.)
  //
  // Compared by class (the kind and the path as the services fold
  // it), not by text: after another cut the same unsettled path holds
  // the text of another step, or lies on the other side.
  const one = unsettled(await runCase(seed, kind, 1, true, folding));
  const many = unsettled(await runCase(seed, kind, k, true, folding));
  const oneClasses = new Set([...one, ...unsettled(a)].map(unsettledClass));
  const only = many.filter((m) => !oneClasses.has(unsettledClass(m)));
  if (process.env.PARALLEL_ORACLE_REPORT) {
    const cutClasses = new Set(one.map(unsettledClass));
    const fromUncut = many.filter((m) => !cutClasses.has(unsettledClass(m)) && oneClasses.has(unsettledClass(m)));
    if (fromUncut.length > 0) process.stdout.write(`[accepted as one at a time leaves it without cuts] ${kind} seed ${seed}${folding ? " (folding disk)" : ""}: ${fromUncut.join(" | ").slice(0, 600)}` + "\n");
  }
  if (only.length > 0) broken.push(`seed ${seed} (cut off): ${only.slice(0, 8).join(" | ")}`);
  if (process.env.PARALLEL_ORACLE_REPORT && one.length > 0) process.stdout.write(`[unsettled one at a time, cut off] ${kind} seed ${seed}: ${one.join(" | ").slice(0, 1500)}` + "\n");
  return broken;
}

describe("parallel writes against one after the other (sync throughput, B1)", () => {
  // Dropbox takes one write per account at a time and refuses the others
  // (`too_many_write_operations`): eight sent together meet those refusals,
  // and still end as one at a time. (No service sends together for users yet:
  // no `writeConcurrency`.)
  const ALONGSIDE: Record<Kind, number> = { webdav: 8, drive: 8, dropbox: 8 };
  for (const kind of ["webdav", "drive", "dropbox"] as const) {
    const skip = !!process.env.PARALLEL_ORACLE_KIND && process.env.PARALLEL_ORACLE_KIND !== kind;
    it.skipIf(skip)(`${kind}: ${ALONGSIDE[kind]} at a time ends as one at a time`, async () => {
      const seeds = Number(process.env.PARALLEL_ORACLE_SEEDS ?? 24);
      const broken: string[] = [];
      const only = process.env.PARALLEL_ORACLE_ONLY ? Number(process.env.PARALLEL_ORACLE_ONLY) : null;
      const k = Number(process.env.PARALLEL_ORACLE_K ?? ALONGSIDE[kind]);
      let ran = 0;
      for (let seed = only ?? 1; seed <= (only ?? seeds); seed++) {
        const folding = process.env.PARALLEL_ORACLE_FOLD ? process.env.PARALLEL_ORACLE_FOLD === "1" : foldingFor(seed);
        if (!folding && TEMP_DISK_FOLDS) continue;
        ran++;
        broken.push(...(await judge(seed, kind, k, folding)));
      }
      expect(ran).toBeGreaterThan(0);
      expect(broken.slice(0, 6)).toEqual([]);
    }, 600_000);
  }

  // Found by the macOS runner (25.12.): seed 23 at Drive on a folding disk,
  // judged as a fault of eight at a time by the rule before (cut-off runs
  // compared with the cut-off run at one only). Kept whatever the seeds drawn.
  it.skipIf(!!process.env.PARALLEL_ORACLE_KIND && process.env.PARALLEL_ORACLE_KIND !== "drive")("drive: seed 23 on a folding disk ends as one at a time", async () => {
    expect(await judge(23, "drive", ALONGSIDE.drive, true)).toEqual([]);
  }, 600_000);
});
