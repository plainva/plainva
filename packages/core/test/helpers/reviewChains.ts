import { vi } from "vitest";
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
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";

/**
 * The chain oracles of the second review of abgleich-eigene-notiz-verloren
 * (`orc`, `orx`, `ore`, `ory`, `orr`), one generator with what sets them
 * apart as options (`ORACLES`), as the reviewer played them.
 * Chains of two to five operations on notes (synced or new), with cycles,
 * failing pushes (before or after the remote applied them), restarts with a
 * half-done queue, and another device's files under names the chain touches,
 * put at random moments. Each end state is judged by invariants; the line
 * `R2 …` carries everything to compare versions.
 */

const closers: Array<() => Promise<void>> = [];
/** Ends what the chains of a test opened (folders, databases, mocks); call it in `afterEach`. */
export async function closeReviewChains(): Promise<void> {
  vi.restoreAllMocks();
  while (closers.length > 0) await closers.pop()!();
}

export type Kind = "webdav" | "drive" | "dropbox" | "s3";
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const enc = new TextEncoder();


/** A small S3 bucket (path style, bucket "vault"): ListObjectsV2 with prefix and delimiter, GET/HEAD/PUT/DELETE with If-Match and If-None-Match, CopyObject. */
function s3Bucket() {
  const objects = new Map<string, { body: Uint8Array; etag: string; at: number }>();
  let seq = 0;
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const respond = (status: number, headers: Record<string, string> = {}, body: BodyInit | null = "") => new Response(status === 204 || status === 304 ? null : body, { status, headers });
  const fetchFn = async (url: string, init: any) => {
    const method = (init?.method ?? "GET") as string;
    const headers: Record<string, string> = {};
    const h = init?.headers ?? {};
    for (const [k, v] of (h instanceof Headers ? [...h.entries()] : Object.entries(h))) headers[k.toLowerCase()] = String(v);
    const u = new URL(url);
    const key = decodeURIComponent(u.pathname.replace(/^\/vault\/?/, ""));
    const current = objects.get(key);
    if (method === "GET" && u.searchParams.get("list-type") === "2") {
      const prefix = u.searchParams.get("prefix") ?? "";
      const delim = u.searchParams.get("delimiter");
      const contents: string[] = []; const prefixes = new Set<string>();
      for (const k of [...objects.keys()].sort()) {
        if (!k.startsWith(prefix)) continue;
        const rest = k.slice(prefix.length);
        if (delim && rest.includes(delim)) { prefixes.add(prefix + rest.slice(0, rest.indexOf(delim) + 1)); continue; }
        const o = objects.get(k)!;
        contents.push(`<Contents><Key>${esc(k)}</Key><ETag>"${o.etag}"</ETag><Size>${o.body.length}</Size><LastModified>${new Date(o.at).toISOString()}</LastModified></Contents>`);
      }
      const cps = [...prefixes].map((x) => `<CommonPrefixes><Prefix>${esc(x)}</Prefix></CommonPrefixes>`).join("");
      return respond(200, {}, `<?xml version="1.0"?><ListBucketResult>${contents.join("")}${cps}<IsTruncated>false</IsTruncated></ListBucketResult>`);
    }
    if (method === "HEAD") return current ? respond(200, { ETag: `"${current.etag}"`, "Content-Length": String(current.body.length), "Last-Modified": new Date(current.at).toUTCString() }, null) : respond(404, {}, null);
    if (method === "GET") {
      if (!current) return respond(404);
      if (headers["if-none-match"] && headers["if-none-match"].replace(/"/g, "") === current.etag) return respond(304, { ETag: `"${current.etag}"` });
      return respond(200, { ETag: `"${current.etag}"` }, current.body as unknown as BodyInit);
    }
    if (method === "DELETE") {
      const m = headers["if-match"];
      if (m && !current) return respond(404);
      if (m && current && m.replace(/"/g, "") !== current.etag) return respond(412);
      objects.delete(key);
      return respond(204);
    }
    if (method === "PUT" && headers["x-amz-copy-source"]) {
      const from = decodeURIComponent(headers["x-amz-copy-source"].replace(/^\/vault\//, ""));
      const src = objects.get(from);
      if (!src) return respond(404, {}, "<Error><Code>NoSuchKey</Code></Error>");
      const etag = `s${++seq}`;
      objects.set(key, { body: src.body, etag, at: Date.now() });
      return respond(200, {}, `<CopyObjectResult><ETag>"${etag}"</ETag></CopyObjectResult>`);
    }
    if (method === "PUT") {
      if (headers["if-none-match"] === "*" && current) return respond(412);
      const m = headers["if-match"];
      if (m && !current) return respond(404);
      if (m && current && m.replace(/"/g, "") !== current.etag) return respond(412);
      const body = init?.body == null ? new Uint8Array() : new Uint8Array(await new Response(init.body).arrayBuffer());
      const etag = `s${++seq}`;
      objects.set(key, { body, etag, at: Date.now() });
      return respond(200, { ETag: `"${etag}"` });
    }
    throw new Error(`s3 fake: unexpected ${method} ${url}`);
  };
  return { fetchFn, objects };
}

function server(kind: Kind) {
  let requests = 0;
  const count = <F extends (...a: any[]) => any>(f: F) => ((...a: any[]) => { requests++; return f(...a); }) as F;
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
async function device(makeTarget: () => ISyncTarget) {
  for (const m of ["log", "warn", "info", "error"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-review-lob2-"));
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
  };
  return d;
}

const CONFIRMED = { confirmed: true } as never;
const own = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([k]) => !k.startsWith(".plainva")));
const noConflict = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).filter(([k]) => !k.includes(".CONFLICT")));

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

interface Subject { markedGone?: boolean; id: number; path: string; ver: number; gone: boolean; isNew: boolean; was: string[]; left: number; contested?: boolean }
interface Foreign { path: string; content: string; seen: boolean; gone: boolean; at: number }

const contentOf = (s: Subject) => `S${s.id}:v${s.ver}\n`;
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);

/**
 * What sets the five oracles of the second review apart (`orc` … `orr`). Each
 * draw of the random source sits behind its option, so a chain with the
 * options of one oracle is the chain that oracle played under that seed.
 */
export interface ChainOptions {
  salt: number;
  restartAt: number;
  folderAt: number;
  /** The folder made again, with a new note under an old child's name or another note moved into it. */
  folderAgain: boolean;
  /** A move onto a name that differs only in case is skipped where that name is taken. */
  skipCaseOnto: boolean;
  /** How often a change is typed right after a move (0: never drawn). */
  editAfterMove: number;
  /** Sometimes onto the name of a note deleted here. */
  freed: boolean;
  /** Rows the lossy-base migration marked (`recheck`), drawn for half the notes. */
  marks: boolean;
  /** Files removed or renamed outside the app, and a last start of the app. */
  outside: boolean;
}

const BASE: ChainOptions = { salt: 0, restartAt: 0.31, folderAt: 0.12, folderAgain: false, skipCaseOnto: false, editAfterMove: 0, freed: false, marks: false, outside: false };
const Y: ChainOptions = { ...BASE, salt: 611953, restartAt: 0.4, folderAt: 0.2, folderAgain: true, skipCaseOnto: true, editAfterMove: 0.4, freed: true };
export const ORACLES = {
  /** `zz-lob2`: cycles, failures, restarts and another device's files. */
  orc: BASE,
  /** `zz-lob2x`: folders, case and another device's file at the target. */
  orx: { ...BASE, folderAt: 0.2, freed: true },
  /** `zz-lob2e`: a change typed right after a move, onto freed names. */
  ore: { ...BASE, salt: 104729, folderAt: 0.2, editAfterMove: 0.6, freed: true },
  /** `zz-lob2y`: failures after the push, restarts, folders made again. */
  ory: Y,
  /** `zz-lob2r`: with rows marked `recheck`, and changes outside the app. */
  orr: { ...Y, salt: 377191, marks: true, outside: true },
} satisfies Record<string, ChainOptions>;
export type OracleName = keyof typeof ORACLES;

export interface ChainEnd { ops: string[]; v: string[]; remote: Record<string, string>; device: Record<string, string>; queue: string[] }

export async function playReviewChain(name: OracleName, kind: Kind, seed: number): Promise<ChainEnd> {
  const opts: ChainOptions = ORACLES[name];
  const random = mulberry32(seed * 7919 + opts.salt + (kind === "drive" ? 1 : kind === "dropbox" ? 2 : 3) * 0);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)]!;
  const srv = server(kind);
  const d = await device(() => srv.target());
  await d.first();
  const subjects: Subject[] = [];
  let nextId = 0;
  const make = async (p: string, isNew: boolean) => {
    const s: Subject = { id: ++nextId, path: p, ver: 0, gone: false, isNew, was: [], left: 0 };
    if (dirOf(p) && !(await d.app.exists(dirOf(p)))) await d.app.createDir(dirOf(p));
    await d.app.writeTextFile(p, contentOf(s));
    subjects.push(s);
    return s;
  };
  // Synced: three or four notes, some in a folder; bystanders that nothing touches.
  await d.app.createDir("S");
  const syncedPaths = ["k1.md", "S/k2.md", random() < 0.5 ? "k3.md" : "S/k3.md", ...(random() < 0.5 ? ["S/k4.md"] : [])];
  for (const p of syncedPaths) await make(p, false);
  await make("keep.md", false);
  await make("S/keepS.md", false);
  await d.settle();
  // Rows the lossy-base migration marked (recheck): never compared with the remote copy.
  if (opts.marks) for (const s of subjects) if (random() < 0.5) await d.db.execute(`UPDATE sync_state SET recheck = 1 WHERE path = ?`, [s.path]);
  // New here: one or two notes, maybe in a new folder.
  const fresh = random() < 0.5 ? ["n1.md"] : ["n1.md", random() < 0.5 ? "T/n2.md" : "n2.md"];
  for (const p of fresh) await make(p, true);
  if (random() < 0.5) { for (const p of fresh) await d.indexer.indexPath(p); }
  const syncedSubjects = subjects.filter((s) => !s.isNew && !s.path.includes("keep"));
  const actors = [...new Set([pick(syncedSubjects), ...subjects.filter((s) => s.isNew && random() < 0.85), ...(random() < 0.4 ? [pick(syncedSubjects)] : [])])];
  for (const s of actors) s.left = 2 + Math.floor(random() * 4);
  const foreign: Foreign[] = [];
  const touched = new Set<string>();
  const ops: string[] = [];
  let counter = 0;
  const freshName = (dir: string) => `${dir ? `${dir}/` : ""}r${++counter}.md`;
  const localExists = (p: string) => d.app.exists(p);
  const folderNames = new Set<string>(["S", "T", "U"]);
  const putForeign = async (p: string, why: string) => {
    if (foreign.some((f) => f.path === p && !f.gone)) return;
    // Only where the server holds nothing of that name (letter case folded: Drive and Dropbox fold it),
    // and never a name that was a folder: a file of another device, created meanwhile, not an edit of a known one.
    const lower = p.toLowerCase();
    if (folderNames.has(p) || [...folderNames].some((f) => f.toLowerCase() === lower)) return;
    if (Object.keys(srv.files()).some((k) => k.toLowerCase() === lower || k.toLowerCase().startsWith(lower + "/") || lower.startsWith(k.toLowerCase() + "/"))) return;
    const content = `THEIRS-${foreign.length + 1} ${p}\n`;
    for (const s of subjects) if (!s.gone && s.path === p) s.contested = true;
    await srv.put(p, content);
    foreign.push({ path: p, content, seen: false, gone: false, at: ops.length });
    ops.push(`FOREIGN ${p} (${why})`);
  };
  const markSeen = async () => {
    const here = await d.files();
    for (const f of foreign) if (!f.gone && here[f.path] === f.content) f.seen = true;
  };
  const event = async () => {
    const r = random();
    if (r < 0.18) { ops.push("CYCLE"); await d.cycle(); await markSeen(); }
    else if (r < 0.26) {
      d.gate.failAfter = Math.floor(random() * 3); d.gate.pushes = 0; d.gate.mode = random() < 0.5 ? "before" : "after";
      ops.push(`FAILCYCLE ${d.gate.failAfter} ${d.gate.mode}`);
      try { await d.cycle(); } catch { /* the cycle may end in the failure */ }
      d.gate.failAfter = Infinity;
      await markSeen();
      if (random() < 0.5) { ops.push("RESTART"); await d.restart(); }
    } else if (r < opts.restartAt) { ops.push("RESTART"); await d.restart(); }
    if (random() < 0.22 && touched.size > 0) {
      const p = pick([...touched].sort());
      // Not a folder name this device holds as a folder here, nor where a folder of the remote lies.
      if (!(await localIsDir(d.root, p))) await putForeign(p, "touched");
    }
  };
  while (actors.some((s) => !s.gone && s.left > 0)) {
    const x = pick(actors.filter((s) => !s.gone && s.left > 0));
    x.left--;
    const dir = dirOf(x.path);
    touched.add(x.path);
    const r = random();
    try {
    if (opts.outside && r >= 0.9) {
      // Outside the app: the file goes, or gets another name; the app learns it at its next start.
      if (random() < 0.6) {
        const mark = await d.db.queryOne<{ recheck: number | null }>(`SELECT recheck FROM sync_state WHERE path = ?`, [x.path]);
        await fs.rm(path.join(d.root, x.path)); ops.push(`rm-outside ${x.path}${mark?.recheck ? " (marked)" : ""}`); x.gone = true; x.markedGone = !!mark?.recheck;
      } else {
        const to = freshName(dir);
        if (await localExists(to)) continue;
        await fs.rename(path.join(d.root, x.path), path.join(d.root, to)); ops.push(`mv-outside ${x.path} -> ${to}`); x.was.push(x.path); x.path = to; touched.add(to);
      }
      if (random() < 0.6) { ops.push("RESTART"); await d.restart(); }
    } else
    if (r < opts.folderAt) {
      await d.app.deleteItem(x.path, false, CONFIRMED);
      ops.push(`delete ${x.path}`);
      x.gone = true;
      // Sometimes a new note under the name it had.
      if (random() < 0.35) { const s = await make(x.path, true); ops.push(`create ${s.path} (S${s.id})`); s.left = 1 + Math.floor(random() * 2); actors.push(s); }
    } else if (r < 0.24) {
      x.ver++;
      await d.app.writeTextFile(x.path, contentOf(x));
      ops.push(`edit ${x.path}`);
    } else if (r < 0.34 && dir) {
      const to = `${dir}${++counter}`;
      if (await localExists(to)) continue;
      folderNames.add(to);
      if (random() < 0.25) await putForeign(`${to}/${baseOf(x.path)}`, "dest folder");
      await d.app.renameItem(dir, to);
      ops.push(`rename ${dir}/ -> ${to}/`);
      touched.add(dir); touched.add(to);
      for (const y of subjects) if (!y.gone && y.path.startsWith(`${dir}/`)) { y.was.push(y.path); y.path = to + y.path.slice(dir.length); touched.add(y.path); }
      for (const f of foreign) if (!f.gone && f.seen && f.path.startsWith(`${dir}/`)) f.path = to + f.path.slice(dir.length);
    } else if (r < 0.40 && dir) {
      await d.app.deleteItem(dir, true, CONFIRMED);
      ops.push(`delete ${dir}/`);
      for (const y of subjects) if (!y.gone && y.path.startsWith(`${dir}/`)) y.gone = true;
      for (const f of foreign) if (!f.gone && f.seen && f.path.startsWith(`${dir}/`)) f.gone = true;
      // Review 2: the folder made again here, with a new note under an old child's name, or another note moved into it.
      if (opts.folderAgain && random() < 0.5) {
        const olds = subjects.filter((y) => y.gone && dirOf(y.path) === dir);
        if (olds.length > 0 && random() < 0.6) { const s = await make(pick(olds).path, true); ops.push(`create ${s.path} (S${s.id}, folder again)`); s.left = 1 + Math.floor(random() * 2); actors.push(s); }
        else {
          const movers = subjects.filter((y) => !y.gone && !y.path.includes("keep") && !y.path.startsWith(`${dir}/`));
          if (movers.length > 0) {
            const y = pick(movers); const to = `${dir}/${baseOf(y.path)}`;
            if (!(await localExists(to))) {
              if (!(await localExists(dir))) await d.app.createDir(dir);
              await d.app.renameItem(y.path, to); ops.push(`rename ${y.path} -> ${to} (into folder again)`);
              y.was.push(y.path); y.path = to; touched.add(to); if (!actors.includes(y)) { actors.push(y); } y.left = Math.max(y.left, 1);
            }
          }
        }
      }
    } else if (r < 0.50) {
      // Letter case only.
      const b = baseOf(x.path);
      const flipped = b[0] === b[0]!.toUpperCase() ? b[0]!.toLowerCase() + b.slice(1) : b[0]!.toUpperCase() + b.slice(1);
      const to = dir ? `${dir}/${flipped}` : flipped;
      if (opts.skipCaseOnto && await localExists(to)) { ops.push(`SKIP case onto ${to}`); continue; }
      await d.app.renameItem(x.path, to);
      ops.push(`rename ${x.path} -> ${to} (case)`);
      x.was.push(x.path); x.path = to; touched.add(to);
      if (opts.editAfterMove > 0 && random() < opts.editAfterMove) { x.ver++; await d.app.writeTextFile(x.path, contentOf(x)); ops.push(`edit ${x.path} (after move)`); }
    } else {
      const back = x.was.length > 0 && random() < 0.35 ? x.was[x.was.length - 1]! : null;
      const where = random() < 0.35 ? pick(["", "S", "U"]) : dir;
      let to = back ?? freshName(where);
      // Review 1 of abgleich-eigene-notiz-verloren: sometimes onto the name of a note deleted here (another note takes the freed name).
      const freed = subjects.filter((y) => y.gone && y !== x && !y.path.includes("keep") && !subjects.some((z) => !z.gone && z.path === y.path));
      if (opts.freed && freed.length > 0 && random() < 0.45) to = pick(freed).path;
      if (await localExists(to)) to = freshName(dir);
      if (dirOf(to) && !(await localExists(dirOf(to)))) await d.app.createDir(dirOf(to));
      if (random() < 0.2) await putForeign(to, "destination");
      await d.app.renameItem(x.path, to);
      ops.push(`rename ${x.path} -> ${to}`);
      x.was.push(x.path); x.path = to; touched.add(to);
      if (opts.editAfterMove > 0 && random() < opts.editAfterMove) { x.ver++; await d.app.writeTextFile(x.path, contentOf(x)); ops.push(`edit ${x.path} (after move)`); }
    }
    } catch (e) {
      // The app refuses to move or delete a file with an open conflict, and an edit there goes to a copy.
      const m = String((e as Error)?.message ?? e);
      if (!/conflict/i.test(m)) throw e;
      ops.push(`REFUSED(${m.slice(0, 40)})`);
    }
    await event();
  }
  if (random() < 0.3 && touched.size > 0) {
    const p = pick([...touched].sort());
    if (!(await localIsDir(d.root, p))) await putForeign(p, "after");
  }
  // The app starts once more: what changed outside it is known.
  if (opts.outside) await d.restart();
  // Time passes: whatever waits for a retry is due; then the device settles.
  for (let i = 0; i < 4; i++) {
    await d.db.execute(`UPDATE offline_queue SET next_retry_at = 0 WHERE COALESCE(requires_manual_intervention, 0) = 0`);
    await d.settle(3);
  }
  const deviceAll = own(await d.files());
  const deviceFiles = noConflict(deviceAll);
  const remote = srv.files();
  const queueLeft = await d.db.query<{ operation: string; file_path: string; new_path: string | null; requires_manual_intervention: number | null; last_error: string | null }>(
    "SELECT operation, file_path, new_path, requires_manual_intervention, last_error FROM offline_queue ORDER BY id");
  // Judge.
  const v: string[] = [];
  const sorted = (o: Record<string, string>) => JSON.stringify(Object.entries(o).sort());
  if (sorted(remote) !== sorted(deviceFiles)) v.push("diverged");
  const allContent = (o: Record<string, string>) => Object.values(o);
  for (const s of subjects) {
    const versions = new Set(Array.from({ length: s.ver + 1 }, (_, k) => `S${s.id}:v${k}\n`));
    const onServer = Object.entries(remote).filter(([, c]) => versions.has(c));
    const onDevice = Object.entries(deviceFiles).filter(([, c]) => versions.has(c));
    if (s.gone && s.markedGone) {
      // Removed outside the app while never compared: that removal never reaches the remote; the copy must stay somewhere.
      if (!allContent(remote).includes(contentOf(s)) && !allContent(deviceAll).includes(contentOf(s))) v.push(`marked-lost S${s.id}`);
    } else if (s.gone) {
      if (onServer.length) v.push(`resurrected-server S${s.id}`);
      if (onDevice.length) v.push(`resurrected-device S${s.id}`);
    } else {
      const c = s.contested ? "(contested)" : "";
      if (!allContent(deviceAll).includes(contentOf(s))) v.push(`own-lost-device${c} S${s.id}`);
      if (!allContent(remote).includes(contentOf(s)) && !Object.values(deviceAll).includes(contentOf(s))) v.push(`own-lost${c} S${s.id}`);
      else if (!allContent(remote).includes(contentOf(s))) v.push(`own-not-on-server S${s.id}`);
      if (onServer.length > 1) v.push(`dup-server S${s.id}`);
      if (onDevice.length > 1) v.push(`dup-device S${s.id}`);
      if (onServer.some(([, c]) => c !== contentOf(s))) v.push(`stale-version-server S${s.id}`);
    }
  }
  for (const f of foreign) {
    if (f.gone) continue;
    const where = Object.entries(remote).filter(([, c]) => c === f.content).map(([p]) => p);
    if (where.length === 0) v.push(`foreign-lost-server ${f.path}${f.seen ? " (seen)" : ""}`);
    else if (!f.seen && !where.includes(f.path)) v.push(`foreign-moved ${f.path} -> ${where.join(",")}`);
    if (!allContent(deviceAll).includes(f.content) && where.length > 0) v.push(`foreign-not-here ${f.path}`);
  }
  const manual = queueLeft.filter((q) => q.requires_manual_intervention).length;
  if (queueLeft.length) v.push(`queue-left ${queueLeft.length}${manual ? ` manual ${manual}` : ""}`);
  return { ops, v, remote, device: deviceAll, queue: queueLeft.map((q) => `${q.operation} ${q.file_path}${q.new_path ? `->${q.new_path}` : ""}${q.requires_manual_intervention ? " MANUAL" : ""} ${q.last_error ?? ""}`) };
}

async function localIsDir(root: string, p: string): Promise<boolean> {
  try { return (await fs.stat(path.join(root, p))).isDirectory(); } catch { return false; }
}
