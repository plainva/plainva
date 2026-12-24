/**
 * How fast a sync cycle moves a vault (sync throughput measurement,
 * 2026-12-18): the shipped core — adapter chain, indexer, queue, engine,
 * worker, the real WebDAV and Google Drive targets, a real SQLite, a real
 * folder — against an in-memory stand-in server behind a modelled network
 * (`test/helpers/netModel.ts`: latency per request, a shared link, a rate
 * limit with 429 and `Retry-After`, a refusal of parallel writes).
 *
 * One line per run: files per second, requests per file by kind, and where
 * the time went — with at least one request in flight (`net busy`), the
 * device alone (`net idle`), the database statements and the file system
 * calls (summed; they overlap with the network where downloads are
 * prefetched). `--bridge <ms>` adds that much to every database and file
 * system call (and to each statement inside a transaction), as a stand-in for the phone's bridge; what one call costs on a
 * device is not known here and has to be measured there.
 *
 *   pnpm exec tsx scripts/perf/sync-throughput.ts --provider drive --scenario down --notes 500 --latency 150 --shell phone
 *   pnpm exec tsx scripts/perf/sync-throughput.ts --matrix quick
 *   pnpm exec tsx scripts/perf/sync-throughput.ts --provider webdav --scenario up --latency 50 --alongside 4
 *
 * Scenarios: `down` (first sync of an empty device against a full remote),
 * `up` (first sync of a full device against an empty remote), `mixed-down` /
 * `mixed-up` (the same with one attachment of 0.2-2 MB per 20 notes, or per
 * `--attach-every` notes), `follow-down` (after `down`, the remote changes
 * ten notes; the next cycle is measured), `follow-up` (after `up`, ten notes
 * change on the device). `--cut-after <n>` cuts a first sync off after n
 * transfers and starts it again until it is done; the line then says how
 * many transfers the whole took. Every run checks at the end that device and
 * remote hold the same files, byte for byte, and says so.
 */
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { realSqlite } from "../../test/helpers/realSqlite.js";
import { byteExactDav } from "../../test/helpers/byteExactDav.js";
import { driveApiFake, classifyDav, classifyDrive } from "../../test/helpers/driveApiFake.js";
import { netModel, type NetProfile, type NetStats } from "../../test/helpers/netModel.js";
import { LocalVaultAdapter } from "../../src/vault/LocalVaultAdapter.js";
import { BackupVaultAdapter } from "../../src/vault/BackupVaultAdapter.js";
import { QueueingVaultAdapter } from "../../src/vault/QueueingVaultAdapter.js";
import { ConflictAwareVaultAdapter } from "../../src/vault/ConflictAwareVaultAdapter.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { VaultIndexer } from "../../src/vault/VaultIndexer.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { PHONE_DOWNLOAD_WINDOW, SyncWorker } from "../../src/sync/SyncWorker.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { resetRateBrakesForTests } from "../../src/sync/rateBrake.js";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.js";
import type { ISyncTarget } from "../../src/sync/ISyncTarget.js";

const errors: string[] = [];
/** While a run measures, the core's console goes nowhere (its lines cost time too) and errors are kept for the report. */
function silenceConsole(): () => void {
  const saved = { log: console.log, warn: console.warn, info: console.info, debug: console.debug, error: console.error };
  if (!process.env.PLAINVA_DEBUG_SYNC) {
    console.log = () => undefined;
    console.warn = () => undefined;
    console.info = () => undefined;
    console.debug = () => undefined;
  }
  console.error = (...args: unknown[]) => void errors.push(args.map(String).join(" ").slice(0, 300));
  return () => Object.assign(console, saved);
}
const out = (line: string) => process.stdout.write(line + "\n");

// ---------------------------------------------------------------- options

export type Provider = "webdav" | "drive";
export type Scenario = "down" | "up" | "mixed-down" | "mixed-up" | "follow-down" | "follow-up";
export type Shell = "desktop" | "phone";

export interface RunSpec {
  provider: Provider;
  scenario: Scenario;
  shell: Shell;
  notes: number;
  net: NetProfile;
  bridgeMs: number;
  seed: number;
  /** Overrides the shell's download window (a worker option today, not a change of behaviour). */
  downloadConcurrency?: number;
  downloadBufferBytes?: number;
  /** Writes sent at once (`SyncEngine.pushConcurrency`, sync throughput B1); unset, the target decides (one). */
  pushConcurrency?: number;
  /** Follow-up scenarios: how many notes change (default ten). */
  changes?: number;
  /** All notes in one folder instead of folders of twenty (the backups of a folder then lie in one directory). */
  flat?: boolean;
  /** Mixed scenarios: one attachment (0.2-2 MB) per this many notes (default 20). */
  attachEvery?: number;
  /**
   * A first sync cut off after this many transfers (uploads or downloads)
   * and started again until it is done: the cycle is all of them, and the
   * line says how many transfers it took for how many files.
   */
  cutAfter?: number;
}

/** What the shells hand the worker (desktop: the core's defaults; phone: `PHONE_DOWNLOAD_WINDOW`, which `apps/mobile/src/services/syncService.ts` passes). */
const SHELLS: Record<Shell, { downloadConcurrency: number; downloadBufferBytes: number }> = {
  desktop: { downloadConcurrency: 4, downloadBufferBytes: 32 * 1024 * 1024 },
  phone: { ...PHONE_DOWNLOAD_WINDOW },
};

// ---------------------------------------------------------------- vault content

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 0x100000000;
  };
}

const WORDS = "the a note link sync vault plain markdown task idea meeting draft review project garden river window paper light stone".split(" ");

function noteText(i: number, r: () => number, variant = 0): string {
  const lines = [`# Note ${i}${variant ? ` (v${variant})` : ""}`, ""];
  const paras = 2 + Math.floor(r() * 6);
  for (let p = 0; p < paras; p++) {
    const n = 20 + Math.floor(r() * 60);
    const words: string[] = [];
    for (let w = 0; w < n; w++) words.push(WORDS[Math.floor(r() * WORDS.length)]!);
    if (r() < 0.4) words.push(`[[Note ${Math.floor(r() * 1000)}]]`);
    lines.push(words.join(" ") + ".", "");
  }
  if (r() < 0.3) lines.push("- [ ] a task", "- [x] a done task", "");
  return lines.join("\n");
}

function notePath(i: number, flat = false): string {
  return flat ? `Inbox/Note ${i}.md` : `Area ${Math.floor(i / 200)}/Topic ${Math.floor(i / 20)}/Note ${i}.md`;
}

function attachmentBytes(r: () => number): Uint8Array {
  const size = Math.floor(200_000 + r() * 1_800_000);
  const b = new Uint8Array(size);
  let x = Math.floor(r() * 0xffffffff) >>> 0;
  for (let i = 0; i < size; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24; }
  return b;
}

/** The vault of a run: notes, and for the mixed scenarios one attachment per 20 notes. */
function vaultFiles(spec: RunSpec): Map<string, Uint8Array> {
  const r = rng(spec.seed);
  const files = new Map<string, Uint8Array>();
  const enc = new TextEncoder();
  for (let i = 0; i < spec.notes; i++) files.set(notePath(i, spec.flat), enc.encode(noteText(i, r)));
  if (spec.scenario.startsWith("mixed")) {
    const every = spec.attachEvery ?? 20;
    for (let i = 0; i < spec.notes; i += every) files.set(`Area ${Math.floor(i / 200)}/Attachments/file ${i}.bin`, attachmentBytes(r));
  }
  return files;
}

// ---------------------------------------------------------------- counting wrappers

interface CallCounter { calls: number; ms: number; byMethod: Map<string, number>; msByMethod: Map<string, number> }
const counter = (): CallCounter => ({ calls: 0, ms: 0, byMethod: new Map(), msByMethod: new Map() });
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Counts and times every async method call of `obj`; with `bridgeMs`, each
 * waits that long first. `transaction` bodies get a counted handle too, since
 * each statement in one crosses the phone's bridge on its own.
 */
function counted<T extends object>(obj: T, c: CallCounter, bridgeMs: () => number, skipTiming = new Set<string>()): T {
  const wrapFn = (name: string, fn: (...a: unknown[]) => unknown, self: unknown) =>
    async (...args: unknown[]) => {
      if (name === "transaction" && typeof args[0] === "function") {
        const body = args[0] as (tx: object) => Promise<unknown>;
        args[0] = (tx: object) => body(counted(tx, c, bridgeMs));
      }
      c.calls++;
      // Statements by their first words, file system calls by method: where the calls come from.
      const key = typeof args[0] === "string" && /^\s*(select|insert|update|delete|with|replace|create|pragma)/i.test(args[0])
        ? `${name}: ${args[0].replace(/\s+/g, " ").trim().slice(0, 70)}`
        : name;
      c.byMethod.set(key, (c.byMethod.get(key) ?? 0) + 1);
      const t0 = performance.now();
      try {
        const wait = bridgeMs();
        if (wait > 0) await sleep(wait);
        return await fn.apply(self, args);
      } finally {
        if (!skipTiming.has(name)) {
          const took = performance.now() - t0;
          c.ms += took;
          c.msByMethod.set(key, (c.msByMethod.get(key) ?? 0) + took);
        }
      }
    };
  return new Proxy(obj, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (typeof v !== "function" || typeof prop !== "string" || prop === "constructor") return v;
      return wrapFn(prop, v as (...a: unknown[]) => unknown, target);
    },
  });
}

// ---------------------------------------------------------------- one device

interface Remote {
  target: ISyncTarget;
  /** Puts files on the remote past the app, as another device. */
  seed(files: Map<string, Uint8Array>): void;
  files(): Map<string, Uint8Array>;
}

function makeRemote(provider: Provider, profile: NetProfile) {
  if (provider === "webdav") {
    const dav = byteExactDav();
    const model = netModel((i, init) => dav.fetch(i, init), profile, classifyDav);
    const target = new WebDavSyncTarget({ url: dav.url, user: "u", pass: "p" }, model.fetch);
    target.allowRootCreation = false;
    let n = 0;
    const remote: Remote = {
      target,
      seed(files) {
        for (const [p, bytes] of files) {
          const segs = p.split("/");
          for (let k = 1; k < segs.length; k++) dav.folders.add(segs.slice(0, k).join("/"));
          dav.files.set(p, { bytes, etag: `seed-${++n}-${bytes.length}`, modified: Date.UTC(2026, 11, 1) + n * 1000 });
        }
      },
      files() {
        return new Map([...dav.files].map(([p, f]) => [p, f.bytes]));
      },
    };
    return { remote, model };
  }
  const drive = driveApiFake();
  const model = netModel((i, init) => drive.fetchFn(i, init), profile, classifyDrive);
  const target = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, model.fetch);
  target.accessTokenProvider = async () => "a";
  target.allowRootCreation = false;
  const remote: Remote = {
    target,
    seed(files) { for (const [p, bytes] of files) drive.put(p, bytes); },
    files: () => drive.files(),
  };
  return { remote, model };
}

async function makeDevice(target: ISyncTarget, options: { downloadConcurrency: number; downloadBufferBytes: number }, bridgeMs: () => number, pushConcurrency?: number) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "plainva-sync-throughput-"));
  const dbCount = counter();
  const fsCount = counter();
  const rawDb = await realSqlite();
  const db = counted<IDatabaseAdapter>(rawDb, dbCount, bridgeMs, new Set(["transaction"]));
  const rawFs = new LocalVaultAdapter(root);
  await rawFs.initialize();
  const raw = counted(rawFs, fsCount, bridgeMs);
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
  if (pushConcurrency !== undefined) engine.pushConcurrency = pushConcurrency;
  const worker = new SyncWorker(engine, target, repo, backup, queue, 60_000, options);
  (worker as unknown as { isRunning: boolean }).isRunning = true;
  const pulled: string[] = [];
  worker.onFilesChanged = (paths) => void pulled.push(...paths);
  const statuses: string[] = [];
  worker.onStatusChange = (status, error) => void statuses.push(error ? `${status}: ${error}` : status);
  return {
    root, dbCount, fsCount, statuses,
    async indexAll() { await indexer.indexVaultFull(); await queued; },
    async cycle() { await worker.runCycle(); },
    /** Ends the running cycle as the app does when it stops (the cycle checks it between files). */
    stop() { (worker as unknown as { isRunning: boolean }).isRunning = false; },
    resume() { (worker as unknown as { isRunning: boolean }).isRunning = true; },
    async pending() { return (await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).length; },
    async indexPulled() { for (const p of pulled.splice(0)) await indexer.indexPath(p); await queued; },
    async put(p: string, bytes: Uint8Array) {
      await fs.mkdir(path.dirname(path.join(root, p)), { recursive: true });
      await fs.writeFile(path.join(root, p), bytes);
    },
    async files(): Promise<Map<string, Uint8Array>> {
      const outFiles = new Map<string, Uint8Array>();
      const walk = async (dir: string) => {
        for (const e of await fs.readdir(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          const rel = path.relative(root, full).replace(/\\/g, "/");
          if (rel.startsWith(".")) continue;
          if (e.isDirectory()) await walk(full);
          else outFiles.set(rel, new Uint8Array(await fs.readFile(full)));
        }
      };
      await walk(root);
      return outFiles;
    },
    async close() { await rawDb.close(); await fs.rm(root, { recursive: true, force: true }); },
  };
}

// ---------------------------------------------------------------- one run

export interface RunResult {
  spec: RunSpec;
  files: number;
  bytes: number;
  wallMs: number;
  /** Shell-side work outside the measured cycle (full index before an upload, indexing pulled files after). */
  indexMs: number;
  filesPerSec: number;
  /** With `cutAfter`: cycles to the end, and transfers (uploads and downloads) for the vault's files. */
  resumed?: { cycles: number; transfers: number };
  net: { requests: number; refused: number; peakInFlight: number; busyMs: number; bytes: number; byKind: Record<string, number> };
  /** `top`: the most frequent calls; `slowest`: where their time went (ms). */
  db: { calls: number; ms: number; top: Array<[string, number]>; slowest: Array<[string, number]> };
  fsCalls: { calls: number; ms: number; top: Array<[string, number]>; slowest: Array<[string, number]> };
  same: boolean;
  difference?: string;
  errors: string[];
  statuses: string[];
}

function sameFiles(a: Map<string, Uint8Array>, b: Map<string, Uint8Array>): string | null {
  for (const [p, bytes] of a) {
    const o = b.get(p);
    if (!o) return `missing on the other side: ${p}`;
    if (o.length !== bytes.length || o.some((x, i) => x !== bytes[i])) return `bytes differ: ${p}`;
  }
  for (const p of b.keys()) if (!a.has(p)) return `only on the other side: ${p}`;
  return null;
}

const snapshot = (s: NetStats) => ({
  requests: s.requests, refused: s.refused, peakInFlight: s.peakInFlight, busyMs: s.busyMs, bytes: s.bytes,
  byKind: Object.fromEntries([...s.byKind].map(([k, v]) => [k, v.count])),
});

export async function run(spec: RunSpec): Promise<RunResult> {
  errors.length = 0;
  resetRateBrakesForTests();
  const restoreConsole = silenceConsole();
  // The set-up (seeding, a first cycle for the follow-up scenarios) runs on a
  // network without latency: only the measured part pays for it.
  const fast: NetProfile = { name: "setup", latencyMs: 0 };
  const profile: NetProfile = { ...fast };
  const { remote, model } = makeRemote(spec.provider, profile);
  const downloads = {
    downloadConcurrency: spec.downloadConcurrency ?? SHELLS[spec.shell].downloadConcurrency,
    downloadBufferBytes: spec.downloadBufferBytes ?? SHELLS[spec.shell].downloadBufferBytes,
  };
  const device = await makeDevice(remote.target, downloads, () => bridgeNow, spec.pushConcurrency);
  const files = vaultFiles(spec);
  const r = rng(spec.seed ^ 0x9e3779b9);
  let measuredFiles = files.size;
  let measuredBytes = [...files.values()].reduce((s, b) => s + b.length, 0);
  let indexMs = 0;
  const down = spec.scenario === "down" || spec.scenario === "mixed-down" || spec.scenario === "follow-down";
  try {
    if (down) remote.seed(files);
    else for (const [p, b] of files) await device.put(p, b);
    if (spec.scenario.startsWith("follow")) {
      // The vault is in sync first; then ten notes change on one side.
      await device.indexAll();
      await device.cycle();
      await device.indexPulled();
      const changed = new Map<string, Uint8Array>();
      const enc = new TextEncoder();
      const changes = Math.min(spec.notes, spec.changes ?? 10);
      for (let k = 0; k < changes; k++) {
        const i = Math.floor((k + 0.5) * (spec.notes / changes));
        changed.set(notePath(i, spec.flat), enc.encode(noteText(i, r, k + 1)));
      }
      if (down) remote.seed(changed);
      else for (const [p, b] of changed) await device.put(p, b);
      measuredFiles = changed.size;
      measuredBytes = [...changed.values()].reduce((s, b) => s + b.length, 0);
    }
    // The measured part, on the run's network and with its bridge.
    Object.assign(profile, spec.net);
    model.reset();
    device.dbCount.calls = 0; device.dbCount.ms = 0; device.dbCount.byMethod.clear(); device.dbCount.msByMethod.clear();
    device.fsCount.calls = 0; device.fsCount.ms = 0; device.fsCount.byMethod.clear(); device.fsCount.msByMethod.clear();
    setBridge(spec.bridgeMs);
    if (!down) {
      const t0 = performance.now();
      await device.indexAll();
      indexMs += performance.now() - t0;
    }
    const t0 = performance.now();
    let resumed: RunResult["resumed"];
    if (spec.cutAfter === undefined) {
      await device.cycle();
    } else {
      // Cut off after `cutAfter` transfers, then started again (as a person
      // who closes the app and opens it later), until nothing is left.
      const transfers = () => [...model.stats.byKind].filter(([k]) => k.startsWith("upload") || k === "download").reduce((n, [, v]) => n + v.count - v.refused, 0);
      const watch = setInterval(() => { if (transfers() >= spec.cutAfter!) device.stop(); }, 2);
      await device.cycle();
      clearInterval(watch);
      let cycles = 1;
      for (; cycles < 8; cycles++) {
        await device.indexPulled();
        if (!down && (await device.pending()) === 0) break;
        if (down && sameFiles(await device.files(), remote.files()) === null) break;
        device.resume();
        await device.cycle();
      }
      resumed = { cycles, transfers: transfers() };
    }
    const wallMs = performance.now() - t0;
    const netStats = snapshot(model.stats);
    const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const db = { calls: device.dbCount.calls, ms: device.dbCount.ms, top: top(device.dbCount.byMethod), slowest: top(device.dbCount.msByMethod) };
    const fsCalls = { calls: device.fsCount.calls, ms: device.fsCount.ms, top: top(device.fsCount.byMethod), slowest: top(device.fsCount.msByMethod) };
    const t1 = performance.now();
    await device.indexPulled();
    indexMs += performance.now() - t1;
    setBridge(0);
    Object.assign(profile, fast);
    const diff = sameFiles(await device.files(), remote.files());
    return {
      spec, files: measuredFiles, bytes: measuredBytes, wallMs, indexMs,
      filesPerSec: measuredFiles / (wallMs / 1000),
      ...(resumed ? { resumed } : {}),
      net: netStats, db, fsCalls,
      same: diff === null, ...(diff ? { difference: diff } : {}),
      errors: [...new Set(errors)].slice(0, 5),
      statuses: [...new Set(device.statuses)].slice(0, 8),
    };
  } finally {
    setBridge(0);
    await device.close();
    restoreConsole();
  }
}

// The bridge delay is switched for the measured part only; the wrappers read it from here.
let bridgeNow = 0;
function setBridge(ms: number) { bridgeNow = ms; }

// ---------------------------------------------------------------- output

const KIND_ORDER = ["list", "propfind", "changes", "lookup", "metadata", "download", "upload-new", "upload-update", "upload", "create", "mkcol", "move", "delete", "token"];

export function line(res: RunResult): string {
  const s = res.spec;
  const kinds = Object.entries(res.net.byKind)
    .sort(([a], [b]) => (KIND_ORDER.indexOf(a) + 99) % 99 - (KIND_ORDER.indexOf(b) + 99) % 99)
    .map(([k, n]) => `${k} ${n}`).join(", ");
  const perFile = (res.net.requests / Math.max(1, res.files)).toFixed(2);
  const idle = Math.max(0, res.wallMs - res.net.busyMs);
  return [
    `${s.provider}`, s.scenario, `${s.shell}${s.downloadConcurrency ? ` c${s.downloadConcurrency}` : ""}${s.pushConcurrency ? ` w${s.pushConcurrency}` : ""}`, `${res.files}`, `${s.net.latencyMs} ms`,
    s.net.bandwidthBytesPerSec ? `${((s.net.bandwidthBytesPerSec * 8) / 1e6).toFixed(0)} Mbit/s` : "-",
    `${s.bridgeMs} ms`,
    `${(res.wallMs / 1000).toFixed(1)} s`, `${res.filesPerSec.toFixed(1)}`, `${(res.bytes / 1e6 / (res.wallMs / 1000)).toFixed(2)}`, perFile,
    `${(res.net.busyMs / 1000).toFixed(1)} s`, `${(idle / 1000).toFixed(1)} s`,
    `${res.db.calls} (${(res.db.calls / Math.max(1, res.files)).toFixed(1)}/file, ${(res.db.ms / 1000).toFixed(1)} s)`,
    `${res.fsCalls.calls} (${(res.fsCalls.calls / Math.max(1, res.files)).toFixed(1)}/file, ${(res.fsCalls.ms / 1000).toFixed(1)} s)`,
    `${res.net.peakInFlight}`, `${res.net.refused}`, `${(res.indexMs / 1000).toFixed(1)} s`,
    res.same ? "same" : `DIFFERENT (${res.difference})`, kinds,
    ...(res.resumed ? [`cut after ${s.cutAfter} transfers: ${res.resumed.cycles} cycles, ${res.resumed.transfers} transfers for ${res.files} files`] : []),
  ].join(" | ");
}

export const HEADER = "provider | scenario | shell | files | latency | link | bridge | cycle | files/s | MB/s | requests/file | net busy | net idle | db calls | fs calls | peak in flight | 429 | index | end state | requests by kind";

// ---------------------------------------------------------------- command line

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

function profileFrom(latency: number, opts: { mbit?: number; throttle?: string; parallelWrites?: number; maxConcurrent?: number }): NetProfile {
  const p: NetProfile = { name: "run", latencyMs: latency };
  if (opts.mbit) p.bandwidthBytesPerSec = (opts.mbit * 1e6) / 8;
  if (opts.throttle) {
    const [rps, burst, retry] = opts.throttle.split(":").map(Number);
    p.throttle = { requestsPerSec: rps!, burst: burst ?? rps!, retryAfterSec: retry ?? 1 };
  }
  if (opts.parallelWrites !== undefined) p.parallelWrites = { retryAfterSec: opts.parallelWrites };
  if (opts.maxConcurrent) p.maxConcurrent = opts.maxConcurrent;
  return p;
}

const spec = (provider: Provider, scenario: Scenario, shell: Shell, notes: number, net: NetProfile, more: Partial<RunSpec> = {}): RunSpec =>
  ({ provider, scenario, shell, notes, net, bridgeMs: 0, seed: 1, ...more });

/** Round trip plus the service's own time, as assumed for the runs below (Drive answers slower than a WebDAV host). */
const DRIVE_MS = 150;
const DAV_MS = 50;

const MATRICES: Record<string, () => RunSpec[]> = {
  /** No latency, large vaults: the device's own cost per file, and whether it grows with the vault. */
  scale: () => {
    const specs: RunSpec[] = [];
    for (const provider of ["webdav", "drive"] as Provider[])
      for (const notes of [2000, 10000])
        for (const scenario of ["down", "up"] as Scenario[]) specs.push(spec(provider, scenario, "desktop", notes, profileFrom(0, {})));
    return specs;
  },
  /** The network: latency, the download window, the phone's bridge, attachments, a rate limit, a follow-up cycle. */
  network: () => {
    const d = profileFrom(DRIVE_MS, {});
    const w = profileFrom(DAV_MS, {});
    return [
      // First sync, both directions, both shells (uploads do not depend on the download window).
      spec("drive", "down", "desktop", 200, d), spec("drive", "down", "phone", 200, d), spec("drive", "up", "desktop", 200, d),
      spec("webdav", "down", "desktop", 200, w), spec("webdav", "down", "phone", 200, w), spec("webdav", "up", "desktop", 200, w),
      // The download window as a lever: the same pull with more requests in flight.
      spec("drive", "down", "desktop", 200, d, { downloadConcurrency: 8 }),
      spec("drive", "down", "desktop", 200, d, { downloadConcurrency: 16 }),
      spec("drive", "down", "desktop", 200, d, { downloadConcurrency: 32 }),
      spec("webdav", "down", "desktop", 200, w, { downloadConcurrency: 16 }),
      // The phone's bridge: 1 ms on every database and file system call (an assumption, see the header).
      spec("drive", "down", "phone", 200, d, { bridgeMs: 1 }),
      spec("webdav", "up", "desktop", 200, w, { bridgeMs: 1 }),
      // Attachments on a 50 Mbit/s link.
      spec("drive", "mixed-down", "desktop", 400, profileFrom(DRIVE_MS, { mbit: 50 })),
      spec("drive", "mixed-down", "phone", 400, profileFrom(DRIVE_MS, { mbit: 50 })),
      spec("drive", "mixed-up", "desktop", 400, profileFrom(DRIVE_MS, { mbit: 50 })),
      // A rate limit of 10 requests a second (burst 10, Retry-After 1 s), with today's window and a wide one.
      spec("drive", "down", "desktop", 200, profileFrom(DRIVE_MS, { throttle: "10:10:1" })),
      spec("drive", "down", "desktop", 200, profileFrom(DRIVE_MS, { throttle: "10:10:1" }), { downloadConcurrency: 16 }),
      // A follow-up cycle on a vault of 2 000 notes: ten changes on the remote, then ten on the device.
      spec("drive", "follow-down", "desktop", 2000, d), spec("drive", "follow-up", "desktop", 2000, d),
      spec("webdav", "follow-down", "desktop", 2000, w), spec("webdav", "follow-up", "desktop", 2000, w),
    ];
  },
  /**
   * What one call across the phone's bridge may cost before a wider download
   * window stops paying: the phone's pull with window 2 and 4 at 0, 1, 3 and
   * 10 ms a call (the apply step runs one file after the other, so its calls
   * add up while the downloads overlap).
   */
  bridge: () => {
    const d = profileFrom(DRIVE_MS, {});
    const specs: RunSpec[] = [];
    for (const bridgeMs of [0, 1, 3, 10])
      for (const downloadConcurrency of [2, 4]) specs.push(spec("drive", "down", "phone", 300, d, { bridgeMs, downloadConcurrency }));
    return specs;
  },
  /**
   * Whether the backup listing grows with the folder: a follow-up pull that
   * changes every note, once in folders of twenty and once in one folder.
   */
  backups: () => {
    const specs: RunSpec[] = [];
    for (const notes of [500, 1000, 2000])
      for (const flat of [false, true]) specs.push(spec("webdav", "follow-down", "desktop", notes, profileFrom(0, {}), { changes: notes, flat }));
    return specs;
  },
};

async function main() {
  const json = arg("json");
  const matrix = arg("matrix");
  let specs: RunSpec[];
  if (matrix) {
    const m = MATRICES[matrix];
    if (!m) throw new Error(`unknown matrix ${matrix}; known: ${Object.keys(MATRICES).join(", ")}`);
    specs = m();
  } else {
    specs = [{
      provider: (arg("provider") ?? "webdav") as Provider,
      scenario: (arg("scenario") ?? "down") as Scenario,
      shell: (arg("shell") ?? "desktop") as Shell,
      notes: Number(arg("notes") ?? "500"),
      net: profileFrom(Number(arg("latency") ?? "0"), {
        mbit: arg("mbit") ? Number(arg("mbit")) : undefined,
        throttle: arg("throttle"),
        parallelWrites: arg("parallel-writes") ? Number(arg("parallel-writes")) : undefined,
        maxConcurrent: arg("max-concurrent") ? Number(arg("max-concurrent")) : undefined,
      }),
      bridgeMs: Number(arg("bridge") ?? "0"),
      seed: Number(arg("seed") ?? "1"),
      ...(arg("concurrency") ? { downloadConcurrency: Number(arg("concurrency")) } : {}),
      ...(arg("alongside") ? { pushConcurrency: Number(arg("alongside")) } : {}),
      ...(arg("changes") ? { changes: Number(arg("changes")) } : {}),
      ...(process.argv.includes("--flat") ? { flat: true } : {}),
      ...(arg("attach-every") ? { attachEvery: Number(arg("attach-every")) } : {}),
      ...(arg("cut-after") ? { cutAfter: Number(arg("cut-after")) } : {}),
    }];
  }
  out(HEADER);
  const results: RunResult[] = [];
  for (const spec of specs) {
    const res = await run(spec);
    results.push(res);
    out(line(res));
    if (res.errors.length) out(`  errors: ${res.errors.join(" / ")}`);
    if (process.argv.includes("--calls")) {
      for (const [k, n] of res.db.top) out(`  db ${n}: ${k}`);
      for (const [k, n] of res.fsCalls.top) out(`  fs ${n}: ${k}`);
      for (const [k, ms] of res.db.slowest.slice(0, 5)) out(`  db ${Math.round(ms)} ms: ${k}`);
      for (const [k, ms] of res.fsCalls.slowest.slice(0, 5)) out(`  fs ${Math.round(ms)} ms: ${k}`);
    }
    if (!res.same) out(`  statuses: ${res.statuses.join(" / ")}`);
  }
  if (json) await fs.writeFile(json, JSON.stringify(results, null, 2));
}

if (process.argv[1] && process.argv[1].endsWith("sync-throughput.ts")) {
  main().catch((e) => {
    process.stderr.write(String(e?.stack ?? e) + "\n");
    process.exit(1);
  });
}
