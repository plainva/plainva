import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { realSqlite } from "../helpers/realSqlite.js";
import { MemoryVaultAdapter } from "../helpers/memoryVault.js";
import { driveApiFake } from "../helpers/driveApiFake.js";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.js";
import { RemoteChangedError, type ISyncTarget, type PushResult, type SyncOperation } from "../../src/sync/ISyncTarget.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import { SyncEngine } from "../../src/sync/SyncEngine.js";
import { SyncStateRepository } from "../../src/vault/SyncStateRepository.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";
import { OneDriveSyncTarget } from "../../src/sync/OneDriveSyncTarget.js";

/**
 * The window of parallel writes (sync throughput, B1), one rule per test:
 * writes of distinct files go out together and are booked in the order of the
 * queue; anything else is a barrier and runs alone; what is sent is booked,
 * an abort and a failure streak included. `parallel-writes-oracle.test.ts`
 * runs the whole chain against one write at a time.
 */

/** A target whose uploads wait until the test lets them finish. */
class HeldTarget implements ISyncTarget {
  writeConcurrency?: number;
  started: string[] = [];
  inFlight = 0;
  maxInFlight = 0;
  hold = true;
  failPaths = new Set<string>();
  refusePaths = new Set<string>();
  private waiting = new Map<string, () => void>();

  async push(op: SyncOperation): Promise<PushResult | void> {
    const name = `${op.operation} ${op.file_path}`;
    this.started.push(name);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      if (this.hold) await new Promise<void>((resolve) => this.waiting.set(op.file_path, resolve));
      if (this.failPaths.has(op.file_path)) throw new Error("Network error");
      if (this.refusePaths.has(op.file_path)) throw new RemoteChangedError(op.file_path);
      return { etag: `e-${op.file_path}` };
    } finally {
      this.inFlight--;
    }
  }
  /** Lets the upload of `path` finish. */
  release(path: string) {
    const go = this.waiting.get(path);
    if (!go) throw new Error(`no upload of ${path} waits`);
    this.waiting.delete(path);
    go();
  }
  waitingFor(): string[] {
    return [...this.waiting.keys()];
  }
  async pull() { return { etagMap: new Map<string, string>() }; }
  async download() { return new Uint8Array(); }
}

const enc = new TextEncoder();
let db: IDatabaseAdapter;
let queue: SyncQueue;
let repo: SyncStateRepository;
let vault: MemoryVaultAdapter;
let target: HeldTarget;
let engine: SyncEngine;
let booked: string[];

beforeEach(async () => {
  for (const m of ["log", "warn", "info", "error"] as const) vi.spyOn(console, m).mockImplementation(() => undefined);
  db = await realSqlite();
  queue = new SyncQueue(db);
  repo = new SyncStateRepository(db);
  vault = new MemoryVaultAdapter();
  target = new HeldTarget();
  engine = new SyncEngine(queue, target, vault, repo);
  booked = [];
  const markSynced = queue.markSynced.bind(queue);
  vi.spyOn(queue, "markSynced").mockImplementation(async (id, path, newPath) => {
    booked.push(newPath ?? path);
    return markSynced(id, path, newPath);
  });
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.close();
});

let edit = 0;
async function writes(...paths: string[]) {
  for (const p of paths) {
    await vault.writeBinaryFile(p, enc.encode(`# ${p}\n\nedit ${++edit}\n`));
    await queue.queueWrite(p);
  }
}

/**
 * The uploads started so far (the first `n`), sorted: uploads that go out
 * together are prepared at once, and which starts first is not fixed. The
 * order of the booking is.
 */
function sent(n?: number): string[] {
  return (n === undefined ? [...target.started] : target.started.slice(0, n)).sort();
}

/** Waits until `n` uploads are held (or fails after a while). */
async function untilWaiting(n: number) {
  for (let i = 0; i < 500 && target.waitingFor().length < n; i++) await new Promise((r) => setTimeout(r, 1));
  expect(target.waitingFor().length).toBe(n);
}

describe("parallel writes (sync throughput, B1)", () => {
  it("sends writes of distinct files together and books them in the order of the queue", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md");
    engine.pushConcurrency = 8;
    const run = engine.processQueue();
    await untilWaiting(5);
    expect(target.inFlight).toBe(5);
    for (const p of ["E.md", "C.md", "A.md", "D.md", "B.md"]) target.release(p);
    await run;
    expect(booked).toEqual(["A.md", "B.md", "C.md", "D.md", "E.md"]);
    for (const p of ["A.md", "B.md", "C.md", "D.md", "E.md"]) expect((await repo.getSyncState(p))?.remote_etag).toBe(`e-${p}`);
    expect(await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).toEqual([]);
  });

  it("keeps at most `pushConcurrency` uploads in flight; the next goes when the first is booked", async () => {
    await writes("A.md", "B.md", "C.md");
    engine.pushConcurrency = 2;
    const run = engine.processQueue();
    await untilWaiting(2);
    expect(sent()).toEqual(["write A.md", "write B.md"]);
    // B finishing first books nothing and sends nothing: A is first in the queue.
    target.release("B.md");
    // Turns of the event loop, not time: under load a wait of some
    // milliseconds may pass before anything had its turn.
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
    expect(booked).toEqual([]);
    expect(target.started).toHaveLength(2);
    target.release("A.md");
    await untilWaiting(1);
    expect(booked).toEqual(["A.md", "B.md"]);
    target.release("C.md");
    await run;
    expect(target.maxInFlight).toBe(2);
  });

  it("runs a deletion between writes alone: after the writes before it are booked, before the ones after it are sent", async () => {
    await writes("A.md", "B.md", "Gone.md");
    target.hold = false;
    engine.pushConcurrency = 1;
    await engine.processQueue();
    target.hold = true;
    target.started = [];
    booked = [];
    await writes("A.md", "B.md");
    await vault.deleteItem("Gone.md");
    await queue.queueDelete("Gone.md", { confirmed: true } as never);
    await writes("D.md");
    engine.pushConcurrency = 8;
    const run = engine.processQueue();
    await untilWaiting(2);
    expect(sent()).toEqual(["write A.md", "write B.md"]);
    target.release("B.md");
    target.release("A.md");
    await untilWaiting(1);
    expect(sent(2)).toEqual(["write A.md", "write B.md"]);
    expect(target.started[2]).toBe("delete Gone.md");
    expect(booked).toEqual(["A.md", "B.md"]);
    target.release("Gone.md");
    await untilWaiting(1);
    expect(target.started.at(-1)).toBe("write D.md");
    target.release("D.md");
    await run;
    expect(booked).toEqual(["A.md", "B.md", "Gone.md", "D.md"]);
  });

  it("does not send two writes of one name (case and composition folded) at once", async () => {
    await writes("Note.md", "note.md", "Other.md");
    engine.pushConcurrency = 8;
    const run = engine.processQueue();
    await untilWaiting(1);
    expect(target.started).toEqual(["write Note.md"]);
    target.release("Note.md");
    await untilWaiting(2);
    // Which of the two starts first is not fixed (both are prepared at once); the booking is.
    expect(sent()).toEqual(["write Note.md", "write Other.md", "write note.md"]);
    target.release("note.md");
    target.release("Other.md");
    await run;
    expect(booked).toEqual(["Note.md", "note.md", "Other.md"]);
  });

  it("does not send two writes whose folders are one name in two spellings at once: the queue decides which spelling comes first", async () => {
    await writes("Notes/a.md", "notes/b.md", "Notes/c.md", "Other/d.md", "OTHER/e.md");
    engine.pushConcurrency = 8;
    const run = engine.processQueue();
    await untilWaiting(1);
    expect(sent()).toEqual(["write Notes/a.md"]);
    target.release("Notes/a.md");
    await untilWaiting(1);
    expect(sent()).toEqual(["write Notes/a.md", "write notes/b.md"]);
    // `Notes/c.md` waited for `notes/b.md`; it goes with `Other/d.md`, whose
    // folder is another name, and `OTHER/e.md` waits for that one.
    target.release("notes/b.md");
    await untilWaiting(2);
    expect(sent()).toEqual(["write Notes/a.md", "write Notes/c.md", "write Other/d.md", "write notes/b.md"]);
    target.hold = false;
    target.release("Notes/c.md");
    target.release("Other/d.md");
    await run;
    expect(booked).toEqual(["Notes/a.md", "notes/b.md", "Notes/c.md", "Other/d.md", "OTHER/e.md"]);
  });

  it("sends one write at a time when neither the engine nor the target says otherwise", async () => {
    await writes("A.md", "B.md", "C.md");
    target.hold = false;
    await engine.processQueue();
    expect(target.maxInFlight).toBe(1);
    expect(booked).toEqual(["A.md", "B.md", "C.md"]);
  });

  it("takes the target's `writeConcurrency` when the engine sets none", async () => {
    await writes("A.md", "B.md", "C.md");
    target.writeConcurrency = 3;
    const run = engine.processQueue();
    await untilWaiting(3);
    for (const p of ["C.md", "B.md", "A.md"]) target.release(p);
    await run;
    expect(target.maxInFlight).toBe(3);
  });

  it("books what is on its way when the pass is cut off, and sends nothing after", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md");
    engine.pushConcurrency = 3;
    let aborted = false;
    const run = engine.processQueue(() => aborted);
    await untilWaiting(3);
    aborted = true;
    for (const p of ["C.md", "A.md", "B.md"]) target.release(p);
    await run;
    expect(sent()).toEqual(["write A.md", "write B.md", "write C.md"]);
    expect(booked).toEqual(["A.md", "B.md", "C.md"]);
    expect((await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).map((op) => op.file_path)).toEqual(["D.md", "E.md"]);
  });

  it("stops sending after a failure streak, and books every write already sent (failed or not)", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md", "F.md", "G.md", "H.md");
    for (const p of ["A.md", "B.md", "C.md"]) target.failPaths.add(p);
    engine.pushConcurrency = 4;
    const run = engine.processQueue();
    await untilWaiting(4);
    target.hold = false;
    for (const p of ["D.md", "C.md", "B.md", "A.md"]) target.release(p);
    await run;
    // A fails: nothing new joins the window until a write goes through, so
    // B and C are booked next and fail too (the limit is 3). D was on its
    // way (a named limit: up to k - 1 more after the streak) and is booked;
    // E to H wait.
    expect(sent()).toEqual(["write A.md", "write B.md", "write C.md", "write D.md"]);
    expect(booked).toEqual(["D.md"]);
    const rows = await db.query<{ file_path: string; retry_count: number }>(
      "SELECT file_path, retry_count FROM offline_queue ORDER BY file_path",
    );
    expect(rows).toEqual([
      { file_path: "A.md", retry_count: 1 },
      { file_path: "B.md", retry_count: 1 },
      { file_path: "C.md", retry_count: 1 },
      { file_path: "E.md", retry_count: 0 },
      { file_path: "F.md", retry_count: 0 },
      { file_path: "G.md", retry_count: 0 },
      { file_path: "H.md", retry_count: 0 },
    ]);
  });

  it("spends as many retries in a failure streak as one write after the other: a failure of what was on its way after the streak costs none", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md", "F.md");
    for (const p of ["A.md", "B.md", "C.md", "D.md"]) target.failPaths.add(p);
    engine.pushConcurrency = 4;
    const run = engine.processQueue();
    await untilWaiting(4);
    target.hold = false;
    for (const p of ["A.md", "B.md", "C.md", "D.md"]) target.release(p);
    await run;
    // One at a time, A, B and C fail and the pass stops: D is never sent.
    // Here D was on its way; its failure is not counted, as it would not
    // have been tried.
    const rows = await db.query<{ file_path: string; retry_count: number }>("SELECT file_path, retry_count FROM offline_queue ORDER BY file_path");
    expect(rows).toEqual([
      { file_path: "A.md", retry_count: 1 },
      { file_path: "B.md", retry_count: 1 },
      { file_path: "C.md", retry_count: 1 },
      { file_path: "D.md", retry_count: 0 },
      { file_path: "E.md", retry_count: 0 },
      { file_path: "F.md", retry_count: 0 },
    ]);
  });

  it("books a write as failed when its booking throws, and goes on with the window", async () => {
    await writes("A.md", "B.md", "C.md", "D.md");
    const markSynced = SyncQueue.prototype.markSynced.bind(queue);
    let broken = true;
    vi.spyOn(queue, "markSynced").mockImplementation(async (id, path, newPath) => {
      if (path === "B.md" && broken) {
        broken = false;
        throw new Error("database is locked");
      }
      booked.push(newPath ?? path);
      return markSynced(id, path, newPath);
    });
    engine.pushConcurrency = 4;
    target.hold = false;
    await engine.processQueue();
    expect(booked).toEqual(["A.md", "C.md", "D.md"]);
    const rows = await db.query<{ file_path: string; retry_count: number; last_error: string }>("SELECT file_path, retry_count, last_error FROM offline_queue");
    expect(rows).toEqual([{ file_path: "B.md", retry_count: 1, last_error: "database is locked" }]);
  });

  it("books a write as failed when the booking of a refused condition throws, and goes on with the window (K2)", async () => {
    await writes("A.md", "B.md", "C.md", "D.md");
    target.refusePaths.add("B.md");
    const deferToReconcile = SyncQueue.prototype.deferToReconcile.bind(queue);
    let broken = true;
    vi.spyOn(queue, "deferToReconcile").mockImplementation(async (...args: Parameters<SyncQueue["deferToReconcile"]>) => {
      if (broken) {
        broken = false;
        throw new Error("database is locked");
      }
      return deferToReconcile(...args);
    });
    engine.pushConcurrency = 4;
    target.hold = false;
    await engine.processQueue();
    expect(booked).toEqual(["A.md", "C.md", "D.md"]);
    const rows = await db.query<{ file_path: string; retry_count: number; last_error: string }>("SELECT file_path, retry_count, last_error FROM offline_queue");
    expect(rows).toEqual([{ file_path: "B.md", retry_count: 1, last_error: "database is locked" }]);
  });

  it("ends the pass with the error when a failure cannot be booked, after every upload on its way has ended", async () => {
    await writes("A.md", "B.md", "C.md", "D.md");
    target.failPaths.add("A.md");
    const lost = new Error("disk I/O error");
    vi.spyOn(queue, "incrementRetry").mockRejectedValue(lost);
    engine.pushConcurrency = 4;
    const run = engine.processQueue();
    let ended = false;
    void run.then(() => { ended = true; }, () => { ended = true; });
    await untilWaiting(4);
    target.release("A.md");
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
    // B, C and D are still on their way: the pass waits for them.
    expect(ended).toBe(false);
    for (const p of ["B.md", "C.md", "D.md"]) target.release(p);
    await expect(run).rejects.toBe(lost);
    expect(target.inFlight).toBe(0);
    // Sent and unbooked, as after an app exit: the journal covers them.
    expect(booked).toEqual([]);
    expect((await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).map((op) => op.file_path)).toEqual(["A.md", "B.md", "C.md", "D.md"]);
  });

  it("ends the pass with the error when a failure cannot be booked, one write at a time as before (A1)", async () => {
    await writes("A.md", "B.md");
    target.failPaths.add("A.md");
    target.hold = false;
    const lost = new Error("disk I/O error");
    const incrementRetry = vi.spyOn(queue, "incrementRetry").mockRejectedValueOnce(lost);
    await expect(engine.processQueue()).rejects.toBe(lost);
    expect(incrementRetry).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual(["write A.md"]);
  });

  it("runs a write of system junk alone, so its gate keeps it here", async () => {
    await writes("A.md", ".DS_Store", "C.md");
    engine.pushConcurrency = 8;
    target.hold = false;
    await engine.processQueue();
    expect(sent()).toEqual(["write A.md", "write C.md"]);
    expect(booked).toEqual(["A.md", ".DS_Store", "C.md"]);
  });

  it("runs a write of a twin spelling alone, so its gate keeps it off the remote", async () => {
    const twin = "Cafe\u0301.md";
    expect(twin).not.toBe(twin.normalize("NFC"));
    await writes("A.md", twin, "C.md");
    engine.pushConcurrency = 8;
    target.hold = false;
    await engine.processQueue();
    expect(sent()).toEqual(["write A.md", "write C.md"]);
    expect(target.maxInFlight).toBe(1);
  });

  it("reports no progress for a write after a failure streak", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md", "F.md", "G.md", "H.md");
    for (const p of ["A.md", "B.md", "C.md"]) target.failPaths.add(p);
    engine.pushConcurrency = 4;
    const progress: number[] = [];
    const run = engine.processQueue(undefined, (current) => progress.push(current));
    await untilWaiting(4);
    target.hold = false;
    for (const p of ["D.md", "C.md", "B.md", "A.md"]) target.release(p);
    await run;
    // Four writes were sent (see the streak above); E to H are not reported.
    expect(progress).toEqual([0, 1, 2, 3]);
  });

  it("lets a served write between failures end the streak, in the order of the queue", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md", "F.md");
    for (const p of ["A.md", "B.md", "D.md", "E.md"]) target.failPaths.add(p);
    // Two at a time: each booking happens while the next write is sent, so a
    // streak that held would keep F back.
    engine.pushConcurrency = 2;
    target.hold = false;
    await engine.processQueue();
    // A, B fail; C is served and ends the streak; D, E fail: two in a row, below the limit of 3.
    expect(sent()).toEqual(["write A.md", "write B.md", "write C.md", "write D.md", "write E.md", "write F.md"]);
    expect(booked).toEqual(["C.md", "F.md"]);
  });

  it("lets a served write between failures end the streak one write at a time too (review 2 of sync-durchsatz B, E3)", async () => {
    await writes("A.md", "B.md", "C.md", "D.md", "E.md", "F.md");
    for (const p of ["A.md", "B.md", "D.md", "E.md"]) target.failPaths.add(p);
    target.hold = false;
    await engine.processQueue();
    // A, B fail; C is served and ends the streak; D, E fail: two in a row, below the limit of 3.
    expect(sent()).toEqual(["write A.md", "write B.md", "write C.md", "write D.md", "write E.md", "write F.md"]);
    expect(booked).toEqual(["C.md", "F.md"]);
  });

  it("does not send a write of a name on its way once booking the window before it completes a failure streak", async () => {
    await writes("A.md", "B.md", "C.md", "a.md");
    for (const p of ["A.md", "B.md", "C.md"]) target.failPaths.add(p);
    engine.pushConcurrency = 8;
    const run = engine.processQueue();
    await untilWaiting(3);
    target.hold = false;
    for (const p of ["A.md", "B.md", "C.md"]) target.release(p);
    await run;
    expect(sent()).toEqual(["write A.md", "write B.md", "write C.md"]);
    expect((await queue.getPendingOperations(Number.MAX_SAFE_INTEGER)).map((op) => op.file_path)).toContain("a.md");
  });

  it("books a write the remote refused (it changed meanwhile) as a refusal, not a failure", async () => {
    await writes("A.md", "B.md", "C.md");
    target.refusePaths.add("B.md");
    engine.pushConcurrency = 8;
    target.hold = false;
    await engine.processQueue();
    const rows = await db.query<{ file_path: string; retry_count: number }>("SELECT file_path, retry_count FROM offline_queue ORDER BY file_path");
    expect(rows).toEqual([{ file_path: "B.md", retry_count: 0 }]);
    expect(booked).toEqual(["A.md", "C.md"]);
  });

  it("runs every write alone while a file is refused for good, so the gate keeps uploads off it", async () => {
    await writes("A.md", "Locked.md", "C.md");
    await repo.markUnsyncable("Locked.md", "the provider does not hand it out", "etag-1");
    engine.pushConcurrency = 8;
    target.hold = false;
    await engine.processQueue();
    expect(target.started).not.toContain("write Locked.md");
    expect(target.maxInFlight).toBe(1);
  });

  it("runs every write alone while starter files are held back, so the gate keeps them here", async () => {
    await writes("A.md", "Starter.md", "C.md");
    const bytes = await vault.readBinaryFile("Starter.md");
    await repo.holdBackStarters(new Map([["Starter.md", createHash("sha256").update(bytes).digest("hex")]]));
    engine.pushConcurrency = 8;
    target.hold = false;
    await engine.processQueue();
    expect(target.started).not.toContain("write Starter.md");
    expect(target.maxInFlight).toBe(1);
    expect(booked).toContain("Starter.md");
  });

  it("leaves no service sending together until its number is measured", () => {
    const targets: ISyncTarget[] = [
      new WebDavSyncTarget({ url: "https://dav.example.com/", user: "u", pass: "p" }),
      new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }),
      new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" } as never),
      new OneDriveSyncTarget({ clientId: "c", refreshToken: "r" } as never),
      new S3SyncTarget({ endpoint: "https://s3.example.com", region: "x", bucket: "b", accessKeyId: "a", secretAccessKey: "s" } as never),
    ];
    for (const t of targets) expect(t.writeConcurrency).toBeUndefined();
  });
});

describe("Drive folders under parallel writes (sync throughput, B1)", () => {
  it("creates a new folder once when two uploads into it run at once", async () => {
    const drive = driveApiFake();
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, drive.fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await Promise.all([t.push(op("New/Deep/One.md")), t.push(op("New/Deep/Two.md")), t.push(op("New/Three.md"))]);
    expect(drive.folderPaths()).toEqual(["New", "New/Deep"]);
    expect([...drive.files().keys()].sort()).toEqual(["New/Deep/One.md", "New/Deep/Two.md", "New/Three.md"]);
  });

  it("does not look a new folder up again when two uploads into it run at once: the others take the id of the one creating it", async () => {
    const drive = driveApiFake();
    let foundAgain = 0;
    const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const res = await drive.fetchFn(input, init);
      if ((init.method ?? "GET") === "GET" && decodeURIComponent(String(input)).includes("name='New'")) {
        const { files } = (await res.clone().json()) as { files?: unknown[] };
        if (files?.length) foundAgain++;
      }
      return res;
    };
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await Promise.all([t.push(op("New/One.md")), t.push(op("New/Two.md")), t.push(op("New/Three.md"))]);
    expect(foundAgain).toBe(0);
    expect(drive.folderPaths()).toEqual(["New"]);
  });

  it("does not keep a folder creation that failed: the next upload into it creates it", async () => {
    const drive = driveApiFake();
    let refuse = true;
    const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (refuse && (init.method ?? "GET") === "POST" && String(input).includes("/files?fields=id,trashed") && String(init.body ?? "").includes('"New"')) {
        refuse = false;
        return new Response("down", { status: 500 });
      }
      return drive.fetchFn(input, init);
    };
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await expect(t.push(op("New/One.md"))).rejects.toThrow();
    await t.push(op("New/Two.md"));
    expect(drive.folderPaths()).toEqual(["New"]);
  });

  it("looks a folder up afresh after its ids are forgotten, and a failed lookup from before does not end the new one", async () => {
    const drive = driveApiFake();
    const held: Array<() => void> = [];
    let lookups = 0;
    let refuse = true;
    const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      if (method === "GET" && decodeURIComponent(String(input)).includes("name='New'")) {
        lookups++;
        await new Promise<void>((go) => held.push(go));
      }
      if (refuse && method === "POST" && String(input).includes("/files?fields=id,trashed") && String(init.body ?? "").includes('"New"')) {
        refuse = false;
        return new Response("down", { status: 500 });
      }
      return drive.fetchFn(input, init);
    };
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn);
    // The single flight itself (an upload asks for its folder read-only first, past it).
    const inner = t as unknown as { getRootFolderId(): Promise<string>; findOrCreateFolder(name: string, parentId: string): Promise<string>; forgetFolders(): void };
    const root = await inner.getRootFolderId();
    const settle = async () => { for (let i = 0; i < 50; i++) await new Promise<void>((r) => setImmediate(r)); };
    const one = inner.findOrCreateFolder("New", root);
    const oneFailed = one.then(() => false, () => true);
    await settle();
    expect(lookups).toBe(1);
    // Another device moved a folder into the trash: the ids are looked up afresh.
    inner.forgetFolders();
    const two = inner.findOrCreateFolder("New", root);
    await settle();
    expect(lookups).toBe(2);
    // The lookup from before ends, and creating the folder fails; the lookup
    // on its way still serves the next caller.
    held.shift()!();
    expect(await oneFailed).toBe(true);
    const three = inner.findOrCreateFolder("New", root);
    await settle();
    expect(lookups).toBe(2);
    while (held.length > 0) { held.shift()!(); await settle(); }
    const ids = await Promise.all([two, three]);
    expect(ids[0]).toBe(ids[1]);
    expect(drive.folderPaths()).toEqual(["New"]);
  });

  it("creates one folder for two spellings that Drive takes for one name, as one after the other does (K1)", async () => {
    const drive = driveApiFake();
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, drive.fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await Promise.all([t.push(op("Notes/a.md")), t.push(op("notes/b.md"))]);
    expect(drive.folderPaths()).toEqual(["Notes"]);
    // A third spelling finds the one folder.
    await t.push(op("NOTES/d.md"));
    expect([...drive.files().keys()].sort()).toEqual(["Notes/a.md", "Notes/b.md", "Notes/d.md"]);
  });

  it("finds each spelling its own folder where the remote holds both", async () => {
    const drive = driveApiFake();
    drive.put("Notes/x.md", enc.encode("x"));
    drive.put("notes/y.md", enc.encode("y"));
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, drive.fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await Promise.all([t.push(op("Notes/a.md")), t.push(op("notes/b.md"))]);
    expect(drive.folderPaths()).toEqual(["Notes", "notes"]);
    expect([...drive.files().keys()].sort()).toEqual(["Notes/a.md", "Notes/x.md", "notes/b.md", "notes/y.md"]);
  });

  it.each(["resolveFolderIdOnce", "resolveFolderIdReadOnly"] as const)("keeps a folder looked up before its ids were forgotten out of the cache (%s)", async (lookUp) => {
    const drive = driveApiFake();
    const held: Array<() => void> = [];
    const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if ((init.method ?? "GET") === "GET" && decodeURIComponent(String(input)).includes("name='Old'")) await new Promise<void>((go) => held.push(go));
      return drive.fetchFn(input, init);
    };
    drive.put("Old/x.md", enc.encode("x"));
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn);
    const inner = t as unknown as Record<typeof lookUp, (path: string) => Promise<string | null>> & { getRootFolderId(): Promise<string>; forgetFolders(): void; folderToId: Map<string, string> };
    await inner.getRootFolderId();
    const settle = async () => { for (let i = 0; i < 50; i++) await new Promise<void>((r) => setImmediate(r)); };
    const lookup = inner[lookUp]("Old");
    await settle();
    expect(held).toHaveLength(1);
    inner.forgetFolders();
    held.shift()!();
    expect(await lookup).toBeTruthy();
    expect(inner.folderToId.has("Old")).toBe(false);
  });

  it("looks the vault folder up again after a lookup failed: the next upload finds it (review 2 of sync-durchsatz B, D4)", async () => {
    const drive = driveApiFake();
    let refuse = true;
    const fetchFn = async (input: RequestInfo | URL, init: RequestInit = {}) => {
      if (refuse && (init.method ?? "GET") === "GET" && decodeURIComponent(String(input)).includes("'Plainva'")) return new Response("bad", { status: 400 });
      return drive.fetchFn(input, init);
    };
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Plainva" }, fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await expect(t.push(op("One.md"))).rejects.toThrow();
    refuse = false;
    await t.push(op("Two.md"));
    expect(new TextDecoder().decode(drive.files().get("Two.md")!)).toBe("Two.md");
  });

  it("creates a new vault folder once when the first uploads run at once", async () => {
    const drive = driveApiFake();
    const t = new DriveSyncTarget({ clientId: "c", clientSecret: "s", refreshToken: "r", rootFolderName: "Fresh" }, drive.fetchFn);
    const op = (p: string): SyncOperation => ({ id: 0, file_path: p, operation: "write", content: enc.encode(p), retry_count: 0, next_retry_at: 0, queued_at: 0 } as SyncOperation);
    await Promise.all([t.push(op("One.md")), t.push(op("Two.md")), t.push(op("Three.md"))]);
    expect(drive.childFolders("root")).toEqual(["Fresh", "Plainva"]);
  });
});
