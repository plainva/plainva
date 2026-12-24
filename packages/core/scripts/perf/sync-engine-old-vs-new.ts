/**
 * The push of one engine against another (sync throughput, B1; written by the
 * first review of B1): the engine of an older commit (by default where this
 * branch left main) against this one, on the same scripted target, real
 * SQLite and a real disk. Compared: the trace (every call to the target with
 * its arguments, every read and move on disk, every writing SQL statement
 * with its parameters, in order), the error a pass ends with, and the end
 * state (queue, sync rows, disk). Faults: 503 and other errors, a remote that
 * moved, a rename whose source is gone, a streamed file gone, a failing
 * probe, a database error at the n-th write and at a failure's booking, a
 * read that fails, an abort after n checks; gates: twin spellings, system
 * junk, AppleDouble files, files refused for good, starters held back, rows
 * to be looked at again, forced writes, streamed files.
 *
 * With one write at a time (`k` unset or 1) the two engines must agree in
 * everything; with more, compare the end state only (`state`), and only in
 * cases without abort and database faults (`CLEAN=1`).
 *
 * Usage, from packages/core:
 *   npx tsx scripts/perf/sync-engine-old-vs-new.ts <fromSeed> <toSeed> [k] [trace|state]
 * `OLD_ENGINE_REF` names the older commit. The script places that commit's
 * `SyncEngine.ts` beside this one as `src/sync/SyncEngine.old.ts` for the
 * run and removes it at the end (also on Ctrl+C); never wrap the run in an
 * outer `timeout` that kills it before it removes the file. Exit code 1 when
 * any case differs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- proxies over the database and the disk, and an engine loaded at run time */
import { execFileSync } from "node:child_process";
import { existsSync, unlinkSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { createHash } from "node:crypto";
import { realSqlite } from "../../test/helpers/realSqlite.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";
import { SyncEngine as NewEngine } from "../../src/sync/SyncEngine.js";
import { RemoteChangedError, type ISyncTarget, type SyncOperation } from "../../src/sync/ISyncTarget.js";
import { VaultFileNotFoundError, type IVaultAdapter } from "../../src/vault/IVaultAdapter.js";

for (const m of ["log", "warn", "info", "error"] as const) (console as unknown as Record<string, () => void>)[m] = () => undefined;

const OLD_FILE = path.join(import.meta.dirname, "../../src/sync/SyncEngine.old.ts");
let OldEngine: any;
const FIXED = Date.parse("2026-12-21T12:00:00Z");
Date.now = () => FIXED;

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
function hashOf(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return h / 4294967296;
}
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const enc = new TextEncoder();
const APPLE = new Uint8Array([0x00, 0x05, 0x16, 0x07, 1, 2, 3]);

const NAMES = ["a.md", "b.md", "F/c.md", "F/d.md", "G/H/e.md", "big.bin", "._x.md", "x.md", ".DS_Store", "F/.DS_Store", "Café.md", "Café.md", "gone.md", "s.md", "u.md", "B.md", "f/k.md", "F/K2.md"];

type Scenario = ReturnType<typeof makeScenario>;
function makeScenario(seed: number) {
  const r = rng(seed);
  const files: Record<string, Uint8Array> = {};
  const rows: Array<Record<string, unknown>> = [];
  const ops: Array<{ kind: string; path: string; to?: string; force?: boolean }> = [];
  for (const name of NAMES) {
    if (name === "gone.md") continue;
    if (name === "._x.md") { if (r() < 0.5) files[name] = r() < 0.7 ? APPLE : enc.encode("user note"); continue; }
    if (name === "Café.md" && r() < 0.5) continue;
    if (r() < 0.8) files[name] = enc.encode(`${name} v${Math.floor(r() * 5)}`);
  }
  const present = Object.keys(files);
  for (const name of NAMES) {
    const x = r();
    if (x < 0.35) continue;
    const content = files[name];
    const cur = content ? sha(content) : null;
    const base = x < 0.5 && cur ? cur : sha(`${name} older`);
    rows.push({
      path: name,
      local_sha256: cur ?? base,
      base_sha256: r() < 0.85 ? base : null,
      base_etag: r() < 0.8 ? `e-${name}-0` : null,
      remote_etag: r() < 0.85 ? `e-${name}-0` : null,
      recheck: r() < 0.08 ? 1 : null,
    });
  }
  const nOps = 4 + Math.floor(r() * 12);
  for (let i = 0; i < nOps; i++) {
    const x = r();
    const p = NAMES[Math.floor(r() * NAMES.length)]!;
    if (x < 0.6) ops.push({ kind: "write", path: p, force: r() < 0.1 });
    else if (x < 0.72) ops.push({ kind: "delete", path: p });
    else if (x < 0.86) { const to = NAMES[Math.floor(r() * NAMES.length)]!; if (to !== p) ops.push({ kind: "rename", path: p, to }); }
    else ops.push({ kind: "mkdir", path: ["F", "G", "G/H", "N", "n", ".DS_Store"][Math.floor(r() * 6)]! });
  }
  const unsyncable = r() < 0.15 ? [NAMES[Math.floor(r() * NAMES.length)]!] : [];
  const heldBack = r() < 0.15 ? present.slice(0, 1) : [];
  const bigStreams = r() < 0.6;
  const abortAfter = r() < 0.35 ? 1 + Math.floor(r() * 20) : Infinity;
  const dbFaultAt = r() < 0.3 ? 1 + Math.floor(r() * 40) : -1;
  const retryFault = r() < 0.15 && !process.env.NO_RETRY_FAULT;
  const vaultFault = r() < 0.15 ? NAMES[Math.floor(r() * NAMES.length)]! : null;
  const passes = 1 + Math.floor(r() * 4);
  const clean = !!process.env.CLEAN;
  return { seed, files, rows, ops, unsyncable, heldBack, bigStreams, abortAfter: clean ? Infinity : abortAfter, dbFaultAt: clean ? -1 : dbFaultAt, vaultFault, passes, retryFault: clean ? false : retryFault, p503: r() * (clean ? 0.12 : 0.5), pChanged: r() * 0.4 };
}

/** Outcome of the nth call (per path and kind) of the scripted target. */
function outcome(sc: Scenario, kind: string, p: string, n: number): string {
  const h = hashOf(`${sc.seed}:${kind}:${p}:${n}`);
  if (h < sc.p503) return "503";
  if (h < sc.p503 + sc.pChanged) return "changed";
  if (kind === "rename" && h > 0.9) return "missing";
  if (kind === "write" && h > 0.95) return "notfound";
  if (kind === "write" && h > 0.92) return "plain-error";
  return "ok";
}

async function runOnce(sc: Scenario, which: "old" | "new", k: number | undefined) {
  const trace: string[] = [];
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "review-b1-"));
  try {
    const rawDb = await realSqlite();
    let writes = 0;
    let retryFaulted = false;
    const isWrite = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)/i.test(sql);
    const fault = (sql: string) => {
      if (!isWrite(sql)) return;
      writes++;
      if (sc.dbFaultAt >= 0 && writes === sc.dbFaultAt) throw new Error("db fault");
      if (sc.retryFault && !retryFaulted && /retry_count = retry_count \+ 1/.test(sql)) { retryFaulted = true; trace.push("retry fault"); throw new Error("db fault (retry)"); }
    };
    let live = false;
    const wrapStatements = (s: any): any => new Proxy(s, {
      get(t, prop) {
        const v = t[prop];
        if (typeof v !== "function") return v;
        if (prop === "execute") return async (sql: string, params?: unknown) => { if (live) { trace.push(`db ${sql.replace(/\s+/g, " ").trim()} ${JSON.stringify(params)}`.replace(/\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}/g, 'T')); fault(sql); } return v.call(t, sql, params); };
        if (prop === "runBatch") return async (stmts: any[]) => { if (live) for (const st of stmts) { trace.push(`dbb ${JSON.stringify(st)}`); fault(String(st.sql ?? st.query ?? "UPDATE")); } return v.call(t, stmts); };
        if (prop === "transaction") return (fn: any) => v.call(t, (tx: any) => fn(wrapStatements(tx)));
        return v.bind(t);
      },
    });
    const db = wrapStatements(rawDb);
    const queue = new SyncQueue(db);
    const repo = new SyncStateRepository(db);
    for (const [p, b] of Object.entries(sc.files)) {
      await fs.mkdir(path.join(root, path.dirname(p)), { recursive: true });
      await fs.writeFile(path.join(root, p), b);
    }
    const local = new LocalVaultAdapter(root);
    await local.initialize();
    for (const row of sc.rows) {
      await rawDb.execute(`INSERT INTO sync_state (path, local_sha256, base_sha256, base_etag, remote_etag, recheck) VALUES (?, ?, ?, ?, ?, ?)`,
        [row.path, row.local_sha256, row.base_sha256, row.base_etag, row.remote_etag, row.recheck]);
    }
    for (const p of sc.unsyncable) await repo.markUnsyncable(p, "test", "e-x");
    if (sc.heldBack.length) await repo.holdBackStarters(new Map(sc.heldBack.map((p) => [p, sha(sc.files[p]!)])));
    for (const op of sc.ops) {
      if (op.kind === "write") await queue.queueWrite(op.path, { force: op.force });
      else if (op.kind === "delete") await queue.queueDelete(op.path);
      else if (op.kind === "rename") await queue.queueRename(op.path, op.to!);
      else await queue.queueMkdir(op.path);
    }
    const vault: IVaultAdapter = new Proxy(local, {
      get(t: any, prop) {
        const v = t[prop];
        if (prop === "readBinaryFile") return async (p: string) => {
          trace.push(`vault read ${p.replace(/\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}/, 'T')}`);
          if (sc.vaultFault === p) throw Object.assign(new Error("EACCES"), { name: "VaultError" });
          return v.call(t, p);
        };
        if (prop === "renameItem") return async (a: string, b: string) => { trace.push(`vault rename ${a} ${b.replace(/\d{4}-\d{2}-\d{2} \d{2}-\d{2}-\d{2}/, 'T')}`); return v.call(t, a, b); };
        return typeof v === "function" ? v.bind(t) : v;
      },
    }) as IVaultAdapter;
    const counts = new Map<string, number>();
    const next = (kind: string, p: string) => { const key = `${kind}:${p}`; const n = (counts.get(key) ?? 0) + 1; counts.set(key, n); return outcome(sc, kind, p, n); };
    const target: ISyncTarget = {
      acceptsContentRef: sc.bigStreams,
      async pull() { throw new Error("no pull"); },
      async download() { throw new Error("no download"); },
      async remoteEtag(p: string) {
        const o = next("etag", p);
        trace.push(`target remoteEtag ${p} -> ${o}`);
        if (o === "503") throw new Error("probe 503");
        if (o === "changed") return `e-${p}-moved`;
        return `e-${p}-0`;
      },
      async createVaultFolder(p: string) {
        const o = next("mkdir", p);
        trace.push(`target mkdir ${p} -> ${o}`);
        if (o === "503") throw new Error("mkdir 503");
      },
      async push(op: SyncOperation) {
        const o = next(op.operation, op.file_path);
        trace.push(`target push ${op.operation} ${op.file_path} ${op.new_path ?? ""} content=${op.content ? sha(op.content).slice(0, 8) : "-"} ref=${op.contentRef ? op.contentRef.relPath + ":" + op.contentRef.sha256.slice(0, 8) : "-"} exp=${JSON.stringify(op.expectedRemote)} force=${op.force} -> ${o}`);
        if (o === "503") throw Object.assign(new Error("HTTP 503"), { status: 503 });
        if (o === "plain-error") throw new Error("boom");
        if (o === "changed") throw new RemoteChangedError(op.file_path, "test");
        if (o === "notfound" && op.contentRef) throw new VaultFileNotFoundError(op.file_path);
        if (o === "missing" && op.operation === "rename") return { renameSourceMissing: true };
        return { etag: `e-${op.new_path ?? op.file_path}-${counts.get(`${op.operation}:${op.file_path}`)}`, remoteId: `id-${op.file_path}` };
      },
    } as unknown as ISyncTarget;
    const resolveRef = async (p: string) => {
      if (p !== "big.bin") return null;
      try { const b = await fs.readFile(path.join(root, p)); return { rootId: "r", relPath: p, size: b.length, sha256: sha(b) }; } catch { return null; }
    };
    const Engine = which === "old" ? OldEngine : NewEngine;
    const errors: string[] = [];
    const engine: any = new Engine(queue, target, vault, repo, resolveRef);
    if (which === "new" && k !== undefined) engine.pushConcurrency = k;
    live = true;
    let calls = 0;
    for (let pass = 0; pass < sc.passes; pass++) {
      trace.push(`-- pass ${pass}`);
      try {
        await engine.processQueue(() => ++calls > sc.abortAfter, undefined, { collisions: [] });
      } catch (e) {
        errors.push(`pass ${pass}: ${(e as Error).message}`);
        trace.push(`threw ${(e as Error).message}`);
      }
      trace.push(`refused ${JSON.stringify([...engine.takeRefusedPaths()].sort())}`);
      await rawDb.execute("UPDATE offline_queue SET next_retry_at = 0");
    }
    live = false;
    const q = await rawDb.query("SELECT id, file_path, operation, new_path, retry_count, next_retry_at, requires_manual_intervention, last_error, force FROM offline_queue ORDER BY id");
    const s = await rawDb.query("SELECT path, local_sha256, remote_etag, base_sha256, base_etag, remote_id, base_text, pending_push_sha, recheck, not_text_sha256 FROM sync_state ORDER BY path");
    const disk: Record<string, string> = {};
    const walk = async (dir: string) => {
      for (const e of await fs.readdir(path.join(root, dir), { withFileTypes: true })) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (rel.startsWith(".plainva")) continue;
        if (e.isDirectory()) await walk(rel); else disk[rel.replace(/\d{8}-\d{6}|\d{4}-\d{2}-\d{2}[^.]*/g, "T")] = sha(await fs.readFile(path.join(root, rel))).slice(0, 8);
      }
    };
    await walk("");
    await rawDb.close();
    return { trace, errors, end: { q, s, disk } };
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}

async function loadOldEngine() {
  if (existsSync(OLD_FILE)) throw new Error(`${OLD_FILE} exists already: remove it first (a run that did not end?)`);
  const ref = process.env.OLD_ENGINE_REF
    ?? execFileSync("git", ["merge-base", "HEAD", "origin/main"], { encoding: "utf8" }).trim();
  const old = execFileSync("git", ["show", `${ref}:packages/core/src/sync/SyncEngine.ts`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  writeFileSync(OLD_FILE, old);
  const removeOld = () => { if (existsSync(OLD_FILE)) unlinkSync(OLD_FILE); };
  process.on("exit", removeOld);
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => { removeOld(); process.exit(130); });
  OldEngine = (await import(pathToFileURL(OLD_FILE).href)).SyncEngine;
  removeOld();
  process.stdout.write(`old engine: ${ref.slice(0, 9)}\n`);
}

async function main() {
  await loadOldEngine();
  const from = Number(process.argv[2] ?? 1);
  const to = Number(process.argv[3] ?? from);
  const k = process.argv[4] ? Number(process.argv[4]) : undefined;
  const mode = process.argv[5] ?? "trace";
  const hits = new Map<string, number>();
  let diffs = 0;
  for (let seed = from; seed <= to; seed++) {
    const sc = makeScenario(seed);
    const a = await runOnce(sc, "old", undefined);
    const b = await runOnce(sc, "new", k);
    for (const line of a.trace) {
      const m = line.match(/^target push (\w+) .* -> (\S+)$/) ?? line.match(/^target (remoteEtag|mkdir) .* -> (\S+)$/);
      if (m) hits.set(`${m[1]}:${m[2]}`, (hits.get(`${m[1]}:${m[2]}`) ?? 0) + 1);
      if (line.startsWith("threw")) hits.set("threw", (hits.get("threw") ?? 0) + 1);
      if (line.includes("db fault")) hits.set("dbfault", (hits.get("dbfault") ?? 0) + 1);
    }
    if (sc.abortAfter !== Infinity) hits.set("abort", (hits.get("abort") ?? 0) + 1);
    if (sc.unsyncable.length) hits.set("unsyncable", (hits.get("unsyncable") ?? 0) + 1);
    if (sc.heldBack.length) hits.set("heldBack", (hits.get("heldBack") ?? 0) + 1);
    if (a.trace.includes("retry fault")) hits.set("retryFaultHit", (hits.get("retryFaultHit") ?? 0) + 1);
    if (sc.dbFaultAt >= 0) hits.set("dbFaultCase", (hits.get("dbFaultCase") ?? 0) + 1);
    if (sc.vaultFault) hits.set("vaultFaultCase", (hits.get("vaultFaultCase") ?? 0) + 1);
    if (a.trace.some((l) => l.includes("pending_push_sha = NULL") || l.includes("recheck"))) hits.set("traceHasRecheckOrJournal", (hits.get("traceHasRecheckOrJournal") ?? 0) + 1);
    const sameTrace = JSON.stringify(a.trace) === JSON.stringify(b.trace);
    const sameEnd = JSON.stringify(a.end) === JSON.stringify(b.end) && JSON.stringify(a.errors) === JSON.stringify(b.errors);
    if ((mode === "trace" && !sameTrace) || !sameEnd) {
      diffs++;
      let i = 0;
      while (i < Math.max(a.trace.length, b.trace.length) && a.trace[i] === b.trace[i]) i++;
      process.stdout.write(`DIFF seed ${seed} abort=${sc.abortAfter} dbFault=${sc.dbFaultAt} vaultFault=${sc.vaultFault} ${sameTrace ? "same" : "differs at " + i} end=${sameEnd ? "same" : "differs"}\n`);
      if (!sameTrace) {
        process.stdout.write(`  old: ${a.trace.slice(Math.max(0, i - 3), i + 4).join("\n       ")}\n`);
        process.stdout.write(`  new: ${b.trace.slice(Math.max(0, i - 3), i + 4).join("\n       ")}\n`);
      }
      if (!sameEnd && process.env.DUMP) { await fs.writeFile(`${process.env.DUMP}/end-${seed}-old.json`, JSON.stringify(a.end, null, 1)); await fs.writeFile(`${process.env.DUMP}/end-${seed}-new.json`, JSON.stringify(b.end, null, 1)); }
      if (!sameEnd) process.stdout.write(`  errors old ${JSON.stringify(a.errors)} new ${JSON.stringify(b.errors)}\n  end old ${JSON.stringify(a.end).slice(0, 600)}\n  end new ${JSON.stringify(b.end).slice(0, 600)}\n`);
    }
  }
  process.stdout.write(`seeds ${from}..${to} k=${k ?? "unset"} mode=${mode}: ${diffs} differing\n`);
  process.stdout.write(`gates hit (old run, counts over cases/calls): ${JSON.stringify(Object.fromEntries([...hits].sort()))}\n`);
  if (diffs > 0) process.exitCode = 1;
}
main().catch((e) => { process.stdout.write(`FATAL ${e?.stack ?? e}\n`); process.exit(2); });
