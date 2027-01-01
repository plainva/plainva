import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SyncWorker, isLocalOnlyPath, dropCoveredDeletePaths, classifySyncError, syncErrorMessage, syncErrorReason, TRANSIENT_FAILURES_BEFORE_ERROR } from "../../src/sync/SyncWorker.js";
import { SyncProviderError, UnsyncableFileError } from "../../src/sync/errorKind.js";
import { FatalSyncProtocolError } from "../../src/settingsSync/errors.js";
import { DeletionJournal, serializeDeletionJournal } from "../../src/sync/deletionJournal.js";
import { addConflictFixture } from "../helpers/conflictFixture.js";

describe("syncErrorMessage", () => {
  it("normalizes empty native/WebView rejections", () => {
    expect(syncErrorMessage(new Error(""))).toContain("without error details");
    expect(syncErrorMessage({ code: "OS-NET-1", message: "offline" })).toBe("OS-NET-1: offline");
    expect(syncErrorMessage("  timed out  ")).toBe("timed out");
  });
});

describe("syncErrorReason", () => {
  it("surfaces the fatal protocol reason, undefined for ordinary failures", () => {
    // The desktop uses this to offer a connection-specific encryption reset in
    // the sync-error dialog (Stilllegen P2) — only for fatal protocol errors.
    expect(syncErrorReason(new FatalSyncProtocolError("manifest-invalid", "x"))).toBe("manifest-invalid");
    expect(syncErrorReason(new FatalSyncProtocolError("encrypted-without-key", "x"))).toBe("encrypted-without-key");
    expect(syncErrorReason(new Error("network down"))).toBeUndefined();
    expect(syncErrorReason("timed out")).toBeUndefined();
  });
});

describe("classifySyncError", () => {
  /**
   * The question this answers is the whole of round 3's finding 4: the worker
   * used to treat EVERY throw as a final result, so a dropped request read
   * exactly like a revoked account.
   */
  it("calls a dropped, timed-out or overloaded attempt temporary", () => {
    const abort = new Error("Google Drive request timed out after 30s");
    abort.name = "AbortError";
    expect(classifySyncError(abort)).toBe("transient");
    expect(classifySyncError(new Error("Google Drive request failed: 503 Service Unavailable"))).toBe("transient");
    expect(classifySyncError(new Error("HTTP 429 Too Many Requests"))).toBe("transient");
    expect(classifySyncError(new Error("HTTP 500"))).toBe("transient");
    expect(classifySyncError(new TypeError("Failed to fetch"))).toBe("transient");
    expect(classifySyncError(new Error("network error"))).toBe("transient");
    expect(classifySyncError({ status: 502, message: "Bad Gateway" })).toBe("transient");
  });

  it("calls a revoked or refused access final, however it is worded", () => {
    // The one thing this must never do: hide a dead connection behind "retrying".
    expect(classifySyncError(new Error("401 Unauthorized"))).toBe("fatal");
    expect(classifySyncError(new Error("invalid_grant: token has been expired or revoked"))).toBe("fatal");
    expect(classifySyncError(new Error("403 Forbidden"))).toBe("fatal");
    expect(classifySyncError({ status: 404, message: "Not Found" })).toBe("fatal");
    expect(classifySyncError(new FatalSyncProtocolError("manifest-invalid", "x"))).toBe("fatal");
    // A refresh that failed for good stays fatal even inside a 5xx sentence.
    expect(classifySyncError(new Error("500: invalid_grant"))).toBe("fatal");
  });

  it("treats anything it does not recognise as final", () => {
    // Conservative on purpose: a wrong "fatal" is loud, a wrong "transient" is
    // silence, and silence is the failure mode that costs data.
    expect(classifySyncError(new Error("Google Drive holds 2 files named \"a.md\""))).toBe("fatal");
    expect(classifySyncError("something nobody has seen before")).toBe("fatal");
  });
});

describe("dropCoveredDeletePaths", () => {
  it("drops children covered by an ancestor and exact duplicates", () => {
    expect(dropCoveredDeletePaths(["a", "a/b/c.md", "a/d.md", "x.md", "a"]).sort()).toEqual(["a", "x.md"]);
  });

  it("keeps siblings whose name merely starts with the ancestor's name", () => {
    expect(dropCoveredDeletePaths(["a", "ab.md", "a!b.md"]).sort()).toEqual(["a", "a!b.md", "ab.md"]);
  });

  it("covers grandchildren through any ancestor level", () => {
    expect(dropCoveredDeletePaths(["deep/nest/leaf.md", "deep"])).toEqual(["deep"]);
  });
});

describe("SyncWorker", () => {
  let engine: any;
  let target: any;
  let stateRepo: any;
  let vault: any;
  let queue: any;
  let worker: SyncWorker;

  // Trigger tests can arm the real poll timer. Stop it before a later test
  // advances a fake clock, or an earlier worker keeps running through it.
  afterEach(() => { worker?.stop(); });

  beforeEach(() => {
    engine = { processQueue: vi.fn().mockResolvedValue(undefined) };
    target = {
      pull: vi.fn().mockResolvedValue({ etagMap: new Map() }),
      download: vi.fn().mockResolvedValue(new Uint8Array())
    };
    stateRepo = {
      // The worker reads the whole per-cycle state through ONE snapshot (P2.2).
      getAllStates: vi.fn().mockResolvedValue(new Map()),
      getSyncState: vi.fn(async (path: string) => (await stateRepo.getAllStates.mock.results.at(-1)?.value)?.get(path) ?? null),
      recordSyncedBase: vi.fn().mockResolvedValue(undefined),
      updateLocalHash: vi.fn().mockResolvedValue(undefined),
      updateLocalHashGuarded: vi.fn().mockResolvedValue(undefined),
      updateRemoteState: vi.fn().mockResolvedValue(undefined),
      recordPulledVersion: vi.fn().mockResolvedValue(undefined),
      clearPendingPushSha: vi.fn().mockResolvedValue(undefined),
      deleteSyncState: vi.fn().mockResolvedValue(undefined),
      getBaseText: vi.fn().mockResolvedValue(null)
    };
    vault = {
      exists: vi.fn().mockResolvedValue(false),
      readTextFile: vi.fn().mockResolvedValue(""),
      // The worker reads a local file as bytes; here they are the bytes of
      // whatever text a test put there.
      readBinaryFile: vi.fn(async (p: string) => new TextEncoder().encode(await vault.readTextFile(p))),
      writeTextFile: vi.fn().mockResolvedValue(undefined),
      deleteItem: vi.fn().mockResolvedValue(undefined)
    };
    queue = {
      queueWrite: vi.fn().mockResolvedValue(undefined),
      // No version this device deleted at a name before moving a file there (`moved_over`).
      movedOver: vi.fn().mockResolvedValue(null),
      forgetMovedOver: vi.fn().mockResolvedValue(undefined),
      resetStuckOperations: vi.fn().mockResolvedValue(undefined),
      hasPendingOperation: vi.fn().mockResolvedValue(false),
      hasPendingStructuralOp: vi.fn().mockResolvedValue(false),
      getPendingStructuralPaths: vi.fn().mockResolvedValue([]),
      getPendingDeletePaths: vi.fn().mockResolvedValue([]),
      getPendingDeleteOperations: vi.fn(async () => (await queue.getPendingDeletePaths()).map((file_path: string, i: number) => ({
        id: i + 1, file_path, operation: "delete", queued_at: 1, retry_count: 0, next_retry_at: 0, delete_confirmed_at: null,
      }))),
      markDeletesJournaled: vi.fn().mockResolvedValue(undefined),
      discardPendingDeletes: vi.fn().mockResolvedValue([]),
      discardDeletesForRestore: vi.fn().mockResolvedValue([])
    };

    addConflictFixture(stateRepo, vault);
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100);
    worker["isRunning"] = true;
  });

  it("separates two provider tasks at one path and resumes an interrupted copy without conflicts", async () => {
    const task = (uid: string, status: string) => `---\nplainva:\n  pim:\n    kind: task\n    provider: google\n    identity: google:subject\n    list: tasks\n    uid: ${uid}\nstatus: ${status}\ncustom: retain me\n---\n# Daily task\nMy own text\n`;
    const original = "Tasks/Daily task.md", local = task("today", "open"), remote = task("yesterday", "done");
    const files = new Map([[original, local]]);
    vault.exists.mockImplementation(async (p: string) => files.has(p));
    vault.readTextFile.mockImplementation(async (p: string) => files.get(p));
    vault.writeTextFile.mockImplementation(async (p: string, c: string) => { files.set(p, c); });
    const download = async () => new TextEncoder().encode(remote);
    queue.queueWrite.mockRejectedValueOnce(new Error("interrupted"));
    await expect(worker["reconcilePulledFile"](original, "e2", null, 1, [], download)).rejects.toThrow("interrupted");
    expect(files.get(original)).toBe(local);
    expect(files.size).toBe(2);
    const changed: string[] = [];
    await worker["reconcilePulledFile"](original, "e2", null, 1, changed, download);
    expect(files.size).toBe(2);
    expect(files.get(original)).toBe(remote);
    const displaced = [...files.keys()].find(p => p !== original)!;
    // Named like any other second note of that title (E11), not by an id.
    expect(displaced).toBe("Tasks/Daily task 2.md");
    expect(files.get(displaced)).toBe(local);
    expect(displaced).not.toContain(".CONFLICT");
    expect(queue.queueWrite).toHaveBeenCalledWith(displaced);
    expect(changed).toContain(displaced);
    expect(stateRepo.recordSyncedBase).toHaveBeenCalledWith(original, expect.objectContaining({ etag: "e2" }), expect.anything());
    await worker["reconcilePulledFile"](original, "e2", null, 2, [], download);
    expect(files.size).toBe(2);
  });

  it("still preserves an actual same-task content conflict", async () => {
    const content = (status: string) => `---\nplainva:\n  pim:\n    kind: task\n    provider: google\n    identity: google:subject\n    list: tasks\n    uid: today\nstatus: ${status}\n---\n# Daily task\n`;
    const files = new Map([["Task.md", content("open")]]);
    vault.exists.mockImplementation(async (p: string) => files.has(p));
    vault.readTextFile.mockImplementation(async (p: string) => files.get(p));
    vault.writeTextFile.mockImplementation(async (p: string, c: string) => { files.set(p, c); });
    await worker["reconcilePulledFile"]("Task.md", "e2", null, 1, [], async () => new TextEncoder().encode(content("done")));
    expect([...files.keys()].some(p => p.includes(".CONFLICT-"))).toBe(true);
    expect([...files.values()]).toContain(content("open"));
    expect([...files.values()]).toContain(content("done"));
  });

  it("asks nothing extra for a listing without a genesis, and writes the journal only after the listing (R8)", async () => {
    const order: string[] = [];
    const journal = { sync: vi.fn(async () => { order.push("journal"); }), load: vi.fn(), activePathEntries: () => [], recordPathEntries: vi.fn(), explainsPath: () => null };
    const workspaceListed = vi.fn(async () => undefined);
    target.pull.mockImplementation(async () => { order.push("listing"); return { etagMap: new Map() }; });
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { workspaceListed, deletionJournal: journal as never });
    worker["isRunning"] = true;
    await worker.runCycle();
    expect(workspaceListed).not.toHaveBeenCalled();
    expect(target.download).not.toHaveBeenCalled();
    expect(order).toEqual(["listing", "journal"]);
  });

  it("a listing that carries a genesis (any case) stops the worker before any write, with no rule to ask (R8)", async () => {
    const seen: Array<string | undefined> = [];
    const journal = { sync: vi.fn().mockResolvedValue(undefined), load: vi.fn(), activePathEntries: () => [], recordPathEntries: vi.fn(), explainsPath: () => null };
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal as never });
    worker["isRunning"] = true;
    target.pull.mockResolvedValue({ etagMap: new Map([[".PVWS/Genesis.pvgen", "e1"], ["note.md", "e2"]]) });
    worker.onStatusChange = (_status, _message, reason) => seen.push(reason);
    await worker.runCycle();
    expect(journal.sync).not.toHaveBeenCalled();
    expect(engine.processQueue).not.toHaveBeenCalled();
    expect(target.download).not.toHaveBeenCalled();
    expect(seen).toContain("encrypted-workspace");
  });

  it("a listed genesis the rule allows (the workspace this device ended) lets the cycle on (R8)", async () => {
    const workspaceListed = vi.fn(async () => undefined);
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { workspaceListed });
    worker["isRunning"] = true;
    target.pull.mockResolvedValue({ etagMap: new Map([[".pvws/genesis.pvgen", "e1"]]) });
    await worker.runCycle();
    expect(workspaceListed).toHaveBeenCalledTimes(1);
    expect(engine.processQueue).toHaveBeenCalledTimes(1);
    expect(target.download).not.toHaveBeenCalledWith(".pvws/genesis.pvgen", expect.anything());
  });

  it("a cursor pull that could not resolve every change writes nothing in that cycle - no journal, no push, no settings - and the full cycle right after does (R8)", async () => {
    const journal = { sync: vi.fn().mockResolvedValue(undefined), load: vi.fn(), activePathEntries: () => [], recordPathEntries: vi.fn(), explainsPath: () => null };
    const settingsSync = { run: vi.fn().mockResolvedValue(undefined) };
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal as never, settingsSync });
    worker["isRunning"] = true;
    target.getStartCursor = vi.fn().mockResolvedValue("c1");
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), nextCursor: "c1" });
    await worker.runCycle();
    expect([engine.processQueue.mock.calls.length, journal.sync.mock.calls.length, settingsSync.run.mock.calls.length]).toEqual([1, 1, 1]);
    // The deferred cycle: an unresolvable change.
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), nextCursor: "c2", needsFullListing: true });
    await worker.runCycle();
    expect([engine.processQueue.mock.calls.length, journal.sync.mock.calls.length, settingsSync.run.mock.calls.length]).toEqual([1, 1, 1]);
    // The full cycle that follows at once pushes what was held back.
    target.pull.mockResolvedValueOnce({ etagMap: new Map() });
    await worker.runCycle();
    expect(target.pull).toHaveBeenLastCalledWith();
    expect([engine.processQueue.mock.calls.length, journal.sync.mock.calls.length, settingsSync.run.mock.calls.length]).toEqual([2, 2, 2]);
  });

  it("a settings push asked for before the session's first clean listing waits, says so, and goes with that listing's cycle (R8)", async () => {
    const runner = { run: vi.fn().mockResolvedValue(undefined) };
    worker = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { settingsSync: runner });
    worker["isRunning"] = true;
    expect(await worker.pushSettingsNow()).toBe("pending");
    expect(worker.settingsPushWaiting).toBe(true);
    expect(runner.run).not.toHaveBeenCalled();
    await worker.runCycle();
    expect(runner.run).toHaveBeenCalledTimes(1);
    expect(worker.settingsPushWaiting).toBe(false);
    expect(await worker.pushSettingsNow()).toBe("pushed");
    expect(runner.run).toHaveBeenCalledTimes(2);
  });

  it("reports a temporary failure as retrying with the time of the next attempt, not as an error", async () => {
    // The reported symptom, exactly: one dropped Drive request produced a red
    // "error" with the raw provider string, and syncing again cleared it.
    const seen: Array<{ status: string; message?: string; retryAt?: number }> = [];
    worker.onStatusChange = (status, message, _reason, retryAt) => seen.push({ status, message, retryAt });
    target.pull.mockRejectedValueOnce(new Error("Google Drive request failed: 503 Service Unavailable"));

    const before = Date.now();
    await worker.runCycle();

    const last = seen.at(-1)!;
    expect(last.status, "a 503 still reports as a final error").toBe("retrying");
    // The raw provider string is not thrown away — the diagnostics and the
    // error history keep it; only the SURFACE stops shouting it.
    expect(last.message).toContain("503");
    expect(last.retryAt, "no time for the next attempt").toBeGreaterThanOrEqual(before);
  });

  it("turns a temporary failure into an error after three in a row", async () => {
    const seen: string[] = [];
    worker.onStatusChange = (status) => seen.push(status);
    target.pull.mockRejectedValue(new Error("HTTP 503"));

    for (let i = 0; i < TRANSIENT_FAILURES_BEFORE_ERROR; i += 1) await worker.runCycle();

    // The THIRD failure is the one that becomes an error, so two quiet attempts
    // precede it — on the mobile backoff (5 min cap) that is the ~10 minutes of
    // self-healing E4 asked for, not fifteen.
    expect(seen.filter((s) => s === "retrying").length).toBe(TRANSIENT_FAILURES_BEFORE_ERROR - 1);
    expect(seen.at(-1)).toBe("error");
  });

  it("reports a revoked access as an error on the very first attempt", async () => {
    const seen: string[] = [];
    worker.onStatusChange = (status) => seen.push(status);
    target.pull.mockRejectedValueOnce(new Error("invalid_grant: token has been expired or revoked"));

    await worker.runCycle();

    expect(seen.at(-1), "a dead connection was hidden behind retrying").toBe("error");
  });

  it("creates locally missing folders from PullResult.folders and skips existing/internal ones (empty-folder sync)", async () => {
    vault.createDir = vi.fn().mockResolvedValue(undefined);
    vault.exists = vi.fn().mockImplementation(async (p: string) => p === "Vorhanden");
    target.pull.mockResolvedValueOnce({
      etagMap: new Map(),
      folders: ["Neu/Leer", "Vorhanden", ".plainva/backups", ""],
    });

    await worker.runCycle();

    expect(vault.createDir).toHaveBeenCalledTimes(1);
    expect(vault.createDir).toHaveBeenCalledWith("Neu/Leer");
  });

  // Issue #34: "folders can't be deleted" — no error, the folder simply came
  // back. The full listing still reported it (its DELETE was queued, or the
  // provider keeps empty folders) and this loop recreated it minutes later.
  it("does not recreate a folder whose deletion is still pending", async () => {
    vault.createDir = vi.fn().mockResolvedValue(undefined);
    vault.exists = vi.fn().mockResolvedValue(false);
    queue.getPendingDeletePaths = vi.fn().mockResolvedValue(["Tasks"]);
    target.pull.mockResolvedValueOnce({
      etagMap: new Map(),
      folders: ["Tasks", "Tasks/Archiv", "Andere"],
    });

    await worker.runCycle();

    expect(vault.createDir).toHaveBeenCalledTimes(1);
    expect(vault.createDir).toHaveBeenCalledWith("Andere");
  });

  it("allows a remote folder to reappear once no concrete deletion is pending", async () => {
    vault.createDir = vi.fn().mockResolvedValue(undefined);
    vault.exists = vi.fn().mockResolvedValue(false);
    // A previous deletion grants no authority over newly created remote contents.
    target.pull.mockResolvedValueOnce({
      etagMap: new Map(),
      folders: ["Tasks", "Tasks/Archiv", "Tasksammlung"],
    });

    await worker.runCycle();

    // "Tasksammlung" merely starts with the same letters — it is a sibling.
    expect(vault.createDir).toHaveBeenCalledTimes(3);
    expect(vault.createDir).toHaveBeenCalledWith("Tasksammlung");
  });

  it("should pull from target and write new files to vault", async () => {
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["test.md", "12345"]])
    });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("hello world"));

    await worker.runCycle();

    expect(target.pull).toHaveBeenCalled();
    expect(target.download).toHaveBeenCalledWith("test.md");
    expect(vault.writeTextFile).toHaveBeenCalledWith("test.md", "hello world");
    expect(stateRepo.updateRemoteState).toHaveBeenCalled();
    expect(engine.processQueue).toHaveBeenCalled();
  });

  it("never writes an encrypted (PVE1) remote file locally; the cycle aborts before pushing (A3)", async () => {
    // Sealed remote files: the reconcile throws a FatalSyncProtocolError before
    // any write, guardPullStep rethrows it immediately (it is never counted as an
    // ordinary single-file failure), so the very first sealed file ends the cycle
    // — no local write, and no plaintext gets pushed into the encrypted remote.
    const sealed = new TextEncoder().encode("PVE1\x01\x08ciphertext-bytes");
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "1"], ["b.md", "2"], ["c.md", "3"]]) });
    target.download.mockResolvedValue(sealed);

    await worker.runCycle();

    expect(vault.writeTextFile).not.toHaveBeenCalled();
    expect(engine.processQueue).not.toHaveBeenCalled();
  });

  it("runs the profile-sync sideband after the file push when configured", async () => {
    const settingsSync = { run: vi.fn().mockResolvedValue(undefined) };
    const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { settingsSync });
    w["isRunning"] = true;

    await w.runCycle();

    expect(engine.processQueue).toHaveBeenCalled();
    expect(settingsSync.run).toHaveBeenCalledWith(target, vault);
  });

  it("pushes the settings profile once on request, without a file cycle - the last act before files go off (review finding 4)", async () => {
    const settingsSync = { run: vi.fn().mockResolvedValue(undefined) };
    const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { settingsSync });
    // A cycle of this session has listed the folder (R8: no profile goes up before one).
    w["isRunning"] = true;
    await w.runCycle();
    settingsSync.run.mockClear();
    engine.processQueue.mockClear();

    expect(await w.pushSettingsNow()).toBe("pushed");

    expect(settingsSync.run).toHaveBeenCalledWith(target, vault);
    expect(engine.processQueue).not.toHaveBeenCalled();
    // Nothing to push without a profile sync.
    await new SyncWorker(engine, target, stateRepo, vault, queue, 100).pushSettingsNow();
    // A failing push is reported, not thrown: files go off all the same.
    settingsSync.run.mockRejectedValueOnce(new Error("settings boom"));
    await expect(w.pushSettingsNow()).resolves.toBe("failed");
  });

  it("does not keep the settings push waiting behind a running file cycle, and never syncs the profile twice at once (second review, B3)", async () => {
    let releaseRun: () => void = () => {};
    let inFlight = 0;
    let maxInFlight = 0;
    const settingsSync = {
      run: vi.fn(async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise<void>((resolve) => { releaseRun = resolve; });
        inFlight -= 1;
      }),
    };
    const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { settingsSync });
    // A cycle of this session has listed the folder (R8), with its own settings run.
    w["isRunning"] = true;
    const cycle = w.runCycle();
    await vi.waitFor(() => expect(settingsSync.run).toHaveBeenCalledTimes(1));
    releaseRun();
    await cycle;
    settingsSync.run.mockClear();
    // A long file cycle is running.
    (w as unknown as { currentCycle: Promise<void> }).currentCycle = new Promise<void>(() => {});
    const first = w.pushSettingsNow();
    const second = w.pushSettingsNow();
    await vi.waitFor(() => expect(settingsSync.run).toHaveBeenCalledTimes(1));
    releaseRun();
    await first;
    await vi.waitFor(() => expect(settingsSync.run).toHaveBeenCalledTimes(2));
    releaseRun();
    await second;
    expect(maxInFlight).toBe(1);
  });

  it("a failing profile-sync sideband never fails the file cycle", async () => {
    const settingsSync = { run: vi.fn().mockRejectedValue(new Error("settings boom")) };
    const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { settingsSync });
    w["isRunning"] = true;
    const statuses: string[] = [];
    w.onStatusChange = (s) => statuses.push(s);

    await w.runCycle();

    expect(settingsSync.run).toHaveBeenCalled();
    expect(statuses[statuses.length - 1]).toBe("idle"); // file cycle still succeeded
  });

  it("emits pull progress carrying the remote listing size, then clears it (WP6)", async () => {
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "1"], ["b.md", "2"]]) });
    target.download.mockResolvedValue(new TextEncoder().encode("x"));
    const progress: Array<{ phase: string; current: number; total: number } | null> = [];
    worker.onProgress = (p) => progress.push(p);

    await worker.runCycle();

    const pullTicks = progress.filter((p): p is { phase: string; current: number; total: number } => p?.phase === "pull");
    expect(pullTicks.length).toBeGreaterThan(0);
    expect(pullTicks.every((p) => p.total === 2)).toBe(true);
    expect(pullTicks[pullTicks.length - 1].current).toBe(2);
    // The cycle clears progress with a terminal null.
    expect(progress[progress.length - 1]).toBeNull();
  });

  it("passes an abort + progress callback into the push engine (WP6)", async () => {
    await worker.runCycle();
    expect(engine.processQueue).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      expect.objectContaining({ skipDeletes: false })
    );
  });

  it("should skip re-downloading when the remote etag is unchanged", async () => {
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["stable.md", "etag-1"]])
    });
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["stable.md", {
      local_sha256: "x",
      base_sha256: "x",
      remote_etag: "etag-1"
    }]]));

    await worker.runCycle();

    expect(target.download).not.toHaveBeenCalled();
    expect(vault.writeTextFile).not.toHaveBeenCalled();
  });

  it("adopts the local marker only while unchanged when reconcile did not rewrite the file (P1)", async () => {
    // Remote equals local -> writeNeeded=false -> the guarded update must carry
    // the hash read locally, so a save landing mid-reconcile keeps its newer marker.
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["same.md", "etag-2"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("same content"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["same.md", {
      local_sha256: "whatever",
      base_sha256: "whatever",
      remote_etag: "etag-1"
    }]]));
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce("same content");

    await worker.runCycle();

    expect(vault.writeTextFile).not.toHaveBeenCalled();
    expect(stateRepo.recordSyncedBase).toHaveBeenCalledTimes(1);
    const [path, base, local] = stateRepo.recordSyncedBase.mock.calls[0];
    expect(path).toBe("same.md");
    expect(base.text).toBe("same content");
    expect(local.expected).toBe(local.sha256); // no-write case: the guard is the locally read hash
  });

  it("updates the local marker unconditionally when the reconcile wrote the file (P1)", async () => {
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["new.md", "e1"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("remote content"));

    await worker.runCycle();

    expect(vault.writeTextFile).toHaveBeenCalledWith("new.md", "remote content");
    expect(stateRepo.recordSyncedBase).toHaveBeenCalledTimes(1);
    const [, , local] = stateRepo.recordSyncedBase.mock.calls[0];
    expect(local).toEqual({ sha256: await sha("remote content") });
  });

  it("should handle conflicts when local has pending edits", async () => {
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["conflict.md", "new-etag"]])
    });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("remote line"));

    // Simulate local edits with a known base — the hash names the base text,
    // or the worker would not take that text for the ancestor at all.
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["conflict.md", {
      local_sha256: "local-hash",
      base_sha256: await sha("base line"),
      remote_etag: "old-etag"
    }]]));
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce("local line");
    stateRepo.getBaseText.mockResolvedValueOnce("base line");

    await worker.runCycle();

    // The local version must be preserved as a .CONFLICT file.
    expect(vault.writeTextFile).toHaveBeenCalled();
    const callArgs = vault.writeTextFile.mock.calls[0];
    expect(callArgs[0]).toMatch(/\.CONFLICT-.*\.md$/);
    expect(callArgs[1]).toBe("local line");
  });

  it("should preserve local edits as a conflict on first connect with no base", async () => {
    // No sync_state yet (first connection) but a divergent local file exists.
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["note.md", "remote-etag"]])
    });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("remote content"));
    // default empty state map: no sync_state yet
    vault.exists.mockResolvedValueOnce(true); // local file exists
    vault.readTextFile.mockResolvedValueOnce("local content"); // and differs

    await worker.runCycle();

    const calls = vault.writeTextFile.mock.calls;
    // First write preserves the local version as a conflict file (no data loss).
    expect(calls[0][0]).toMatch(/note\.CONFLICT-.*\.md$/);
    expect(calls[0][1]).toBe("local content");
    // Second write adopts the remote version as the canonical local file.
    expect(calls[1]).toEqual(["note.md", "remote content"]);
  });

  it("merges disjoint local + remote edits instead of dropping the local change", async () => {
    const base = "Line 1\n\nLine 2\n\nLine 3";
    const local = "Line 1 (local)\n\nLine 2\n\nLine 3";
    const remote = "Line 1\n\nLine 2 (external)\n\nLine 3";
    const baseSha = await sha(base);
    const localSha = await sha(local);

    target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-remote"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode(remote));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
      local_sha256: localSha,
      base_sha256: baseSha,
      remote_etag: "etag-old"
    }]]));
    stateRepo.getBaseText.mockResolvedValueOnce(base);
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce(local);

    await worker.runCycle();

    // The merged content keeps BOTH edits; the local change must not be lost.
    const writeCall = vault.writeTextFile.mock.calls.find((c: any[]) => c[0] === "note.md");
    expect(writeCall).toBeDefined();
    expect(writeCall![1]).toContain("Line 1 (local)");
    expect(writeCall![1]).toContain("Line 2 (external)");
    // The merge result is queued so it propagates back to the remote.
    expect(queue.queueWrite).toHaveBeenCalledWith("note.md", { supersedeRefused: false });
    // Until that upload is through, the common ancestor is the REMOTE version
    // — hash and text. The merged text recorded in its place made the next
    // remote change replace the local one (finding 2026-10-12).
    expect(stateRepo.recordSyncedBase).toHaveBeenCalledWith("note.md",
      { sha256: await sha(remote), etag: "etag-remote", text: remote }, { sha256: await sha(writeCall![1]) });
  });

  it("does not take a base text for the ancestor that is not the version the base hash names", async () => {
    // What a row looks like that an older version left behind: the device's
    // own text where the common ancestor belongs. Merged against it, nothing
    // changed here and the remote version would simply win.
    const local = "Line 1 (local)\n\nLine 2\n\nLine 3";
    const remote = "Line 1\n\nLine 2 (external)\n\nLine 3";
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-remote"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode(remote));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
      local_sha256: await sha(local),
      base_sha256: await sha("Line 1\n\nLine 2\n\nLine 3"),
      remote_etag: "etag-old"
    }]]));
    stateRepo.getBaseText.mockResolvedValueOnce(local);
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce(local);

    await worker.runCycle();

    const calls = vault.writeTextFile.mock.calls;
    expect(calls[0][0]).toMatch(/note\.CONFLICT-.*\.md$/);
    expect(calls[0][1]).toBe(local);
    expect(calls[1]).toEqual(["note.md", remote]);
  });

  describe("two devices append to the journal of the same daily note (plan Journal, E6)", () => {
    const day = "Journal/2026-09-20.md";
    const base = "# 2026-09-20\n\n## Journal\n\n- 08:00 breakfast\n\n## Notes\n";
    const desk = base.replace("- 08:00 breakfast\n", "- 08:00 breakfast\n- 10:45 call with the workshop\n");
    const phone = base.replace("- 08:00 breakfast\n", "- 08:00 breakfast\n- 09:10 on the train\n- 12:30 lunch\n");

    it("unites both sides by time, writes no .CONFLICT copy and pushes the result", async () => {
      target.pull.mockResolvedValueOnce({ etagMap: new Map([[day, "etag-phone"]]) });
      target.download.mockResolvedValueOnce(new TextEncoder().encode(phone));
      stateRepo.getAllStates.mockResolvedValueOnce(new Map([[day, { local_sha256: await sha(desk), base_sha256: await sha(base), remote_etag: "etag-old" }]]));
      stateRepo.getBaseText.mockResolvedValueOnce(base);
      vault.exists.mockResolvedValueOnce(true);
      vault.readTextFile.mockResolvedValueOnce(desk);

      await worker.runCycle();

      const writes = vault.writeTextFile.mock.calls;
      expect(writes.map((c: any[]) => c[0])).toEqual([day]);
      expect(writes[0][1]).toBe("# 2026-09-20\n\n## Journal\n\n- 08:00 breakfast\n- 09:10 on the train\n- 10:45 call with the workshop\n- 12:30 lunch\n\n## Notes\n");
      expect(queue.queueWrite).toHaveBeenCalledWith(day, { supersedeRefused: false });
    });

    it("unites two daily notes that were created apart, with no common ancestor", async () => {
      target.pull.mockResolvedValueOnce({ etagMap: new Map([[day, "etag-phone"]]) });
      target.download.mockResolvedValueOnce(new TextEncoder().encode(phone));
      vault.exists.mockResolvedValueOnce(true);
      vault.readTextFile.mockResolvedValueOnce(desk);

      await worker.runCycle();

      const writes = vault.writeTextFile.mock.calls;
      expect(writes.map((c: any[]) => c[0])).toEqual([day]);
      expect(writes[0][1]).toContain("- 09:10 on the train\n- 10:45 call with the workshop\n- 12:30 lunch\n");
      expect(queue.queueWrite).toHaveBeenCalledWith(day, { supersedeRefused: false });
    });

    it("still preserves the local note when the two differ in anything but journal entries", async () => {
      target.pull.mockResolvedValueOnce({ etagMap: new Map([[day, "etag-phone"]]) });
      target.download.mockResolvedValueOnce(new TextEncoder().encode(phone.replace("## Notes\n", "## Notes\n\nA paragraph from the phone.\n")));
      vault.exists.mockResolvedValueOnce(true);
      vault.readTextFile.mockResolvedValueOnce(desk.replace("# 2026-09-20", "# Sunday"));

      await worker.runCycle();

      const writes = vault.writeTextFile.mock.calls;
      expect(writes[0][0]).toMatch(/2026-09-20\.CONFLICT-.*\.md$/);
      expect(writes[0][1]).toContain("# Sunday");
    });
  });

  it("does not rewrite the local file when reconciled content equals local (no echo)", async () => {
    const base = "A\n\nB\n\nC";
    const local = "A\n\nB-mine\n\nC";
    const remote = base; // remote still has the base version (e.g. our own etag flux)
    const baseSha = await sha(base);

    target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-new"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode(remote));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
      local_sha256: await sha(local),
      base_sha256: baseSha,
      remote_etag: "etag-old"
    }]]));
    stateRepo.getBaseText.mockResolvedValueOnce(base);
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce(local);

    await worker.runCycle();

    // merge(base, local, remote=base) = local -> nothing new for disk (no echo),
    // but the still-unsynced local change is queued for push.
    const wroteNote = vault.writeTextFile.mock.calls.some((c: any[]) => c[0] === "note.md");
    expect(wroteNote).toBe(false);
    expect(queue.queueWrite).toHaveBeenCalledWith("note.md", { supersedeRefused: false });
    // The local change is not the common ancestor before it has been uploaded:
    // the base text stays the remote version (finding 2026-10-12).
    expect(stateRepo.recordSyncedBase).toHaveBeenCalledWith("note.md",
      expect.objectContaining({ text: remote }), { sha256: await sha(local), expected: await sha(local) });
  });

  it("reconciles a pending-write file against a changed remote instead of clobbering it (3a)", async () => {
    // The user edited a file locally (a WRITE is queued) AND the remote changed
    // concurrently. The old blanket skip let processQueue push the stale local version
    // straight over the newer remote with no .CONFLICT (the reported data loss). The
    // worker must reconcile it: with no reliable base to merge (e.g. after a DB rebuild),
    // it preserves the local copy as a .CONFLICT and adopts the remote — nothing is lost.
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-new"]]) });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("remote edit"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
      local_sha256: "local-hash",
      base_sha256: null,        // no reliable base
      remote_etag: "etag-old",  // differs -> reconcile
    }]]));
    queue.hasPendingOperation.mockResolvedValue(true);       // a write is queued...
    queue.hasPendingStructuralOp.mockResolvedValue(false);   // ...but not a delete/rename
    vault.exists.mockResolvedValueOnce(true);
    vault.readTextFile.mockResolvedValueOnce("local edit");

    await worker.runCycle();

    const calls = vault.writeTextFile.mock.calls;
    // Local preserved as .CONFLICT, remote adopted as the canonical local. No silent clobber.
    expect(calls[0][0]).toMatch(/note\.CONFLICT-.*\.md$/);
    expect(calls[0][1]).toBe("local edit");
    expect(calls.some((c: any[]) => c[0] === "note.md" && c[1] === "remote edit")).toBe(true);
    expect(engine.processQueue).toHaveBeenCalled();
  });

  it("still skips reconcile for a file with a pending DELETE/RENAME (no resurrection) (3a)", async () => {
    // A pending structural op must still short-circuit reconcile — re-downloading and
    // rewriting a file the user is deleting/renaming would resurrect it. Only pending
    // WRITES now fall through to reconcile.
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["gone.md", "etag-new"]]) });
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["gone.md", {
      local_sha256: "x",
      base_sha256: "x",
      remote_etag: "etag-old", // differs -> would reconcile if not for the pending delete
    }]]));
    queue.hasPendingStructuralOp.mockResolvedValueOnce(true);
    // The prefetcher consults the batch query (P3.3): the same pending
    // delete/rename must also keep the SPECULATIVE download from starting.
    queue.getPendingStructuralPaths.mockResolvedValueOnce(["gone.md"]);

    await worker.runCycle();

    expect(queue.hasPendingStructuralOp).toHaveBeenCalledWith("gone.md");
    expect(target.download).not.toHaveBeenCalled();
    expect(vault.writeTextFile).not.toHaveBeenCalled();
    expect(engine.processQueue).toHaveBeenCalled(); // the push (delete/rename) still runs
  });

  it("excludes device-local paths from the pull progress count (2a)", async () => {
    // A desktop client mirroring the same folder uploads .plainva/**; those entries are
    // skipped during reconcile and must not inflate "Sync x/y" — only real files count.
    target.pull.mockResolvedValueOnce({ etagMap: new Map([
      [".plainva/backups/note.md.bak", "b1"],
      [".plainva/vault.db", "b2"],
      ["note.md", "etag-note"],
    ]) });
    target.download.mockResolvedValue(new TextEncoder().encode("x"));
    const totals = new Set<number>();
    worker.onProgress = (p) => { if (p?.phase === "pull") totals.add(p.total); };

    await worker.runCycle();

    // Only the single real file is counted (not the two device-local entries).
    expect([...totals]).toEqual([1]);
  });

  it("says every cycle that began and ended, a failed one too, the end with what its start gave (anker-wanduhr-je-geraet)", async () => {
    // The calendar's write-back waits for a file cycle to END since the vault opened or the app came back; a device
    // whose sync never gets through must not wait for ever, so a failed cycle is said like one that went through.
    const ended: Array<number | undefined> = [];
    let begun = 0;
    worker.onCycleStart = () => ++begun;
    worker.onCycleEnd = ({ started }) => ended.push(started);
    target.pull.mockRejectedValueOnce(new Error("offline"));
    await worker["executeCycle"]().catch(() => undefined);
    expect(ended).toEqual([1]);
    await worker["executeCycle"]().catch(() => undefined);
    expect(ended).toEqual([1, 2]);
    worker.stop();
  });

  it("is halted only once it started and stopped: one built and not started yet may still bring a cycle", () => {
    // The mark of fresh files waits for no cycle of a worker that stopped (paused, ended after an error it does not
    // retry); one a gate still holds is waited for (second review of anker-wanduhr-je-geraet, N11).
    // The fixture marks its worker running without starting it; this one starts from built.
    worker["isRunning"] = false;
    expect(worker.halted).toBe(false);
    worker.start();
    expect(worker.halted).toBe(false);
    worker.stop();
    expect(worker.halted).toBe(true);
    worker.start();
    expect(worker.halted).toBe(false);
    worker.stop();
  });

  it("fires onFirstCycleComplete once after the first successful cycle (3c)", async () => {
    const spy = vi.fn();
    worker.onFirstCycleComplete = spy;

    await worker.runCycle();
    await worker.runCycle();

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("should mirror a remote deletion when the local copy is unchanged", async () => {
    // gone.md still exists locally and is unchanged vs its recorded base.
    const goneSha = await sha("orphan");

    // Remote listing has one file; a previously synced file is gone remotely.
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["kept.md", "etag-kept"]])
    });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("kept content"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      ["gone.md", { remote_etag: "etag-old", base_sha256: goneSha }],
      // kept.md has no recorded state -> reconciled as a new remote file
    ]));
    vault.exists.mockImplementation(async (p: string) => p === "gone.md");
    vault.readTextFile.mockResolvedValue("orphan");

    await worker.runCycle();

    expect(vault.deleteItem).toHaveBeenCalledWith("gone.md");
    expect(stateRepo.deleteSyncState).toHaveBeenCalledWith("gone.md");
  });

  // Reported data loss (2026-08-02): a note was deleted over and over, whatever the
  // user restored. Its twin differed only in the first letter's case — one name for
  // Drive's case-insensitive search, so the listing never carried both. The old code
  // read that as "remotely deleted" and removed the local file.
  it("never mirrors a deletion when the remote lists a name differing only in case", async () => {
    const baseSha = await sha("note body");

    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["Efforts/Pinboard/Mobile App.md", "etag-twin"]])
    });
    target.download.mockResolvedValue(new TextEncoder().encode("note body"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      ["Efforts/Pinboard/mobile App.md", { remote_etag: "etag-old", base_sha256: baseSha }],
    ]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("note body");
    const statusSpy = vi.fn();
    worker.onStatusChange = statusSpy;
    const collisionSpy = vi.fn();
    worker.onNameCollisions = collisionSpy;

    await worker.runCycle();

    expect(vault.deleteItem).not.toHaveBeenCalled();
    expect(stateRepo.deleteSyncState).not.toHaveBeenCalledWith("Efforts/Pinboard/mobile App.md");
    // Reported as FACTS, not as a red status (finding 2026-08-21): nothing is
    // lost and every other file keeps syncing, so this is a decision waiting to
    // be made, not a failure. The sentence used to be built here in English and
    // rendered unchanged, which left German users with English prose and both
    // shells with nothing to act on.
    expect(collisionSpy).toHaveBeenCalled();
    const reported = collisionSpy.mock.calls.at(-1)![0];
    expect(reported).toEqual([
      { path: "Efforts/Pinboard/mobile App.md", twin: "Efforts/Pinboard/Mobile App.md" },
    ]);
    expect(statusSpy.mock.calls.find(([status]) => status === "error")).toBeUndefined();
  });

  it("reports an empty collision list too, so a resolved pair clears the notice", async () => {
    // A shell that only heard about collisions on discovery could never take
    // the card down again. The cycle reports the CURRENT truth.
    const collisionSpy = vi.fn();
    worker.onNameCollisions = collisionSpy;
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: [], nextCursor: undefined });
    stateRepo.getAllStates.mockResolvedValueOnce(new Map());

    await worker.runCycle();

    expect(collisionSpy).toHaveBeenCalledWith([]);
  });

  it("treats a name differing only in accent spelling (NFC/NFD) as a collision too", async () => {
    // "Verschlüsselung" with a precomposed ü vs. u + combining diaeresis: one file
    // for macOS/iOS, two for us. Deleting on that evidence is never safe.
    // Built by normalizing, so a tool that rewrites this file cannot silently turn
    // the fixture into two identical strings (which would make the test tautological).
    const nfc = "Efforts/Pinboard/Verschlüsselung ToDos.md".normalize("NFC");
    const nfd = nfc.normalize("NFD");
    expect(nfc).not.toBe(nfd);
    const baseSha = await sha("body");

    target.pull.mockResolvedValueOnce({ etagMap: new Map([[nfc, "etag-nfc"]]) });
    target.download.mockResolvedValue(new TextEncoder().encode("body"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      [nfd, { remote_etag: "etag-old", base_sha256: baseSha }],
    ]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("body");

    await worker.runCycle();

    expect(vault.deleteItem).not.toHaveBeenCalled();
  });

  it("ignores an explicit deleted[] entry whose twin is still known locally", async () => {
    // Cursor pull path: the provider names the deleted file. On Windows/macOS both
    // spellings are ONE file, so obeying this would delete the note the user kept.
    const baseSha = await sha("body");
    worker["cursor"] = "cursor-1";
    target.pull.mockResolvedValueOnce({
      etagMap: new Map(),
      deleted: ["Efforts/Pinboard/Mobile App.md"],
      nextCursor: "cursor-2",
    });
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      ["Efforts/Pinboard/mobile App.md", { remote_etag: "e1", base_sha256: baseSha }],
      ["Efforts/Pinboard/Mobile App.md", { remote_etag: "e2", base_sha256: baseSha }],
    ]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("body");

    await worker.runCycle();

    expect(vault.deleteItem).not.toHaveBeenCalled();
  });

  it("suspends deletion mirroring when the listing looks incomplete (P1.4)", async () => {
    // 12 previously synced files, but the listing suddenly contains only one:
    // that smells like a broken/partial listing, not a genuine mass deletion.
    const known = Array.from({ length: 12 }, (_, i) => `note-${i}.md`);
    const baseSha = await sha("same");

    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["note-0.md", "etag-0"]])
    });
    stateRepo.getAllStates.mockResolvedValueOnce(
      new Map(known.map((p) => [p, { remote_etag: "etag-old", base_sha256: baseSha }]))
    );
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("same");
    target.download.mockResolvedValue(new TextEncoder().encode("same"));
    const statusSpy = vi.fn();
    worker.onStatusChange = statusSpy;

    await worker.runCycle();

    // NOTHING got deleted locally, and the cycle surfaced a sync error.
    expect(vault.deleteItem).not.toHaveBeenCalled();
    const errorCall = statusSpy.mock.calls.find(([status]) => status === "error");
    expect(errorCall).toBeDefined();
    expect(String(errorCall![1])).toContain("suspended");
  });

  it("still mirrors deletions below the suspicion threshold", async () => {
    // 12 known files, 1 missing: plausible single deletion -> mirrored.
    const known = Array.from({ length: 12 }, (_, i) => `note-${i}.md`);
    const listed = known.slice(0, 11); // note-11.md missing
    const baseSha = await sha("same");

    target.pull.mockResolvedValueOnce({
      etagMap: new Map(listed.map((p, i) => [p, `etag-${i}`]))
    });
    stateRepo.getAllStates.mockResolvedValueOnce(
      new Map(known.map((p) => [p, { remote_etag: "etag-old", base_sha256: baseSha }]))
    );
    // Reconcile path would try to download the 11 listed files; keep them unchanged.
    target.download.mockResolvedValue(new TextEncoder().encode("same"));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("same");

    await worker.runCycle();

    expect(vault.deleteItem).toHaveBeenCalledWith("note-11.md");
  });

  it("never pulls device-local state (.plainva/vault.db) from the remote (index-corruption guard)", async () => {
    // A Google Drive / Dropbox / OneDrive desktop client that independently mirrors the
    // same folder uploads the SQLite index. If the worker pulled it back over the live
    // local DB the index corrupts ("database disk image is malformed"). The pull side
    // must skip .plainva just like the push side already does.
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([
        [".plainva/vault.db", "etag-db"],
        ["note.md", "etag-note"],
      ]),
    });
    target.download.mockResolvedValue(new TextEncoder().encode("hello"));

    await worker.runCycle();

    // The real note is pulled; the device-local index DB is never even downloaded.
    expect(target.download).toHaveBeenCalledWith("note.md");
    expect(target.download).not.toHaveBeenCalledWith(".plainva/vault.db");
    const touchedPlainva = vault.writeTextFile.mock.calls.some((c: any[]) => String(c[0]).includes(".plainva"));
    expect(touchedPlainva).toBe(false);
    const wroteConflict = vault.writeTextFile.mock.calls.some((c: any[]) => String(c[0]).includes(".CONFLICT"));
    expect(wroteConflict).toBe(false);
  });

  it("never deletion-mirrors a device-local file absent from the remote listing", async () => {
    // .plainva/graph.json can linger in sync_state from an older build; a remote that no
    // longer lists it must not make the worker delete the local device-local file.
    target.pull.mockResolvedValueOnce({
      etagMap: new Map([["kept.md", "etag-kept"]]),
    });
    target.download.mockResolvedValueOnce(new TextEncoder().encode("kept"));
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      [".plainva/graph.json", { remote_etag: "etag-old", base_sha256: await sha("pins") }],
    ]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("pins");

    await worker.runCycle();

    expect(vault.deleteItem).not.toHaveBeenCalledWith(".plainva/graph.json");
  });

  it("isLocalOnlyPath classifies device-local and conflict paths", () => {
    expect(isLocalOnlyPath(".plainva/vault.db")).toBe(true);
    expect(isLocalOnlyPath(".plainva/graph.json")).toBe(true);
    expect(isLocalOnlyPath("notes/a.CONFLICT-2026-07-08T00-00-00-000Z.md")).toBe(true);
    expect(isLocalOnlyPath("notes/index.md")).toBe(false);
    expect(isLocalOnlyPath("Projects.base")).toBe(false);
    // An encrypted workspace's object store is never the plain sync's (R8 follow-up).
    expect(isLocalOnlyPath(".pvws/genesis.pvgen")).toBe(true);
    expect(isLocalOnlyPath(".pvws")).toBe(true);
    expect(isLocalOnlyPath(".PVWS/objects/x")).toBe(true);
    expect(isLocalOnlyPath(".pvwsnotes.md")).toBe(false);
  });

  it("does a full listing first, then pulls incrementally with the seeded cursor (1a)", async () => {
    target.getStartCursor = vi.fn().mockResolvedValue("cursor-A");
    target.download.mockResolvedValue(new TextEncoder().encode("x"));
    // Cycle 1: full listing (no cursor yet) -> seeds the cursor.
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
    await worker.runCycle();
    // Cycle 2: incremental pull with the seeded cursor.
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: [], nextCursor: "cursor-B" });
    await worker.runCycle();

    expect(target.getStartCursor).toHaveBeenCalledTimes(1); // only before the full listing
    expect(target.pull.mock.calls[0][0]).toBeUndefined();   // cycle 1 = full listing
    expect(target.pull.mock.calls[1][0]).toBe("cursor-A");  // cycle 2 = incremental
  });

  it("an incremental cycle deletes only explicit deleted[] paths, never missing-from-listing (1a safety)", async () => {
    // Force incremental mode (cursor already seeded). Two previously-synced files exist
    // locally, unchanged vs base: in a FULL listing an empty etagMap would make BOTH look
    // "missing" and delete them. The incremental path must ignore that and delete ONLY the
    // explicitly-deleted one.
    worker["cursor"] = "c0";
    const sameSha = await sha("same");
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([
      ["keep.md", { remote_etag: "e-keep", base_sha256: sameSha }],
      ["gone.md", { remote_etag: "e-gone", base_sha256: sameSha }],
    ]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("same");
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: ["gone.md"], nextCursor: "c1" });

    await worker.runCycle();

    expect(target.pull).toHaveBeenCalledWith("c0"); // incremental
    expect(vault.deleteItem).toHaveBeenCalledWith("gone.md");
    expect(vault.deleteItem).not.toHaveBeenCalledWith("keep.md");
  });

  it("does not mirror a deletion the same incremental pull contradicts by listing the path (review of finding 2026-10-19)", async () => {
    // Deleted under one id and put back under another — a device that kept its
    // edits carries the file up as new — the feed reports both. The file is
    // alive; acting on the stale deletion removed the fresh copy here.
    worker["cursor"] = "c0";
    const sameSha = await sha("same");
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["back.md", { remote_etag: "e-old", base_sha256: sameSha }]]));
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("same");
    target.download.mockResolvedValue(new TextEncoder().encode("same"));
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["back.md", "e-new"]]), deleted: ["back.md"], nextCursor: "c1" });

    await worker.runCycle();

    expect(target.pull).toHaveBeenCalledWith("c0");
    expect(vault.deleteItem).not.toHaveBeenCalledWith("back.md");
  });

  it("never removes a file the remote never confirmed, although its stored text equals the local one (review of finding 2026-10-19)", async () => {
    // A note made here and not yet uploaded: the indexer stored this device's
    // own text as its base text. Another device deletes its own file of the
    // same name, and the feed reports that path. Nothing of ours was up there.
    worker["cursor"] = "c0";
    stateRepo.getAllStates.mockResolvedValueOnce(new Map([["Untitled.md", { local_sha256: await sha("mine"), remote_etag: null, base_sha256: null }]]));
    stateRepo.getBaseText.mockResolvedValue("mine");
    vault.exists.mockResolvedValue(true);
    vault.readTextFile.mockResolvedValue("mine");
    target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: ["Untitled.md"], nextCursor: "c1" });
    const report = vi.fn();
    worker.onDeletionReport = report;

    await worker.runCycle();

    expect(vault.deleteItem).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("runs a periodic full listing after N incremental cycles (1a)", async () => {
    worker["cursor"] = "c0";
    worker["cyclesSinceFull"] = 20; // at the threshold -> the next cycle must be a full listing
    target.getStartCursor = vi.fn().mockResolvedValue("c-fresh");
    target.pull.mockResolvedValueOnce({ etagMap: new Map() });

    await worker.runCycle();

    expect(target.getStartCursor).toHaveBeenCalled(); // full listing re-seeds the cursor
    expect(target.pull.mock.calls[0][0]).toBeUndefined(); // full pull (no cursor arg)
    expect(worker["cyclesSinceFull"]).toBe(0);
    expect(worker["cursor"]).toBe("c-fresh");
  });

  it("stays on full listings when the target has no getStartCursor (1a fallback)", async () => {
    // The shared mock has no getStartCursor (like WebDAV/S3/OneDrive/Dropbox).
    target.download.mockResolvedValue(new TextEncoder().encode("x"));
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
    target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
    await worker.runCycle();
    await worker.runCycle();

    expect(target.pull.mock.calls[0][0]).toBeUndefined();
    expect(target.pull.mock.calls[1][0]).toBeUndefined();
    expect(worker["cursor"]).toBeUndefined();
  });

  it("drops the cursor after a failed pull so the next cycle re-syncs via full listing (1a self-heal)", async () => {
    // A stale/expired change token (Drive 410) or any pull error must not wedge the worker
    // on a broken cursor forever — the cursor is reset so the next cycle does a full listing.
    worker["cursor"] = "stale-token";
    target.pull.mockRejectedValueOnce(new Error("410 change token expired"));

    await worker.runCycle();

    expect(target.pull).toHaveBeenCalledWith("stale-token"); // it did try the incremental pull
    expect(worker["cursor"]).toBeUndefined();                // ...and reset the cursor on failure
  });

  describe("chunked, loss-proof onFilesChanged (tree-refresh fix)", () => {
    it("emits onFilesChanged in chunks during the cycle and never double-reports", async () => {
      const paths = Array.from({ length: 60 }, (_, i) => `note-${String(i).padStart(2, "0")}.md`);
      target.pull.mockResolvedValueOnce({ etagMap: new Map(paths.map((p, i) => [p, `e${i}`])) });
      target.download.mockResolvedValue(new TextEncoder().encode("x"));
      const batches: string[][] = [];
      worker.onFilesChanged = (p) => batches.push(p);

      await worker.runCycle();

      // 60 written files -> chunks of <= 25, at least two of them mid-cycle.
      expect(batches.length).toBeGreaterThanOrEqual(2);
      expect(batches.every((b) => b.length <= 25)).toBe(true);
      const flat = batches.flat();
      expect(flat.length).toBe(60);
      expect(new Set(flat).size).toBe(60); // no double-reporting
      expect(new Set(flat)).toEqual(new Set(paths));
    });

    it("reports pulled files even when the push phase fails (the reported bug)", async () => {
      // THE reported failure mode: files were written and their sync_state advanced,
      // then the cycle errored -> the old end-of-cycle emission never ran and the next
      // cycle skipped the files via the etag match. They stayed invisible until restart.
      const paths = ["a.md", "b.md", "c.md", "d.md", "e.md"];
      target.pull.mockResolvedValueOnce({ etagMap: new Map(paths.map((p, i) => [p, `e${i}`])) });
      target.download.mockResolvedValue(new TextEncoder().encode("x"));
      engine.processQueue.mockRejectedValueOnce(new Error("push exploded"));
      const batches: string[][] = [];
      worker.onFilesChanged = (p) => batches.push(p);
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();

      expect(new Set(batches.flat())).toEqual(new Set(paths));
      expect(statusSpy.mock.calls.some(([s]) => s === "error")).toBe(true);
    });

    it("reports files written before a mid-pull abort (finally flush)", async () => {
      // a+b download fine, then three consecutive failures trip the breaker and abort
      // the cycle. The finally flush must still deliver a+b.
      const paths = ["a.md", "b.md", "c.md", "d.md", "e.md"];
      target.pull.mockResolvedValueOnce({ etagMap: new Map(paths.map((p, i) => [p, `e${i}`])) });
      target.download.mockImplementation(async (p: string) => {
        if (p === "a.md" || p === "b.md") return new TextEncoder().encode("x");
        throw new Error("503 unavailable");
      });
      const batches: string[][] = [];
      worker.onFilesChanged = (p) => batches.push(p);

      await worker.runCycle();

      expect(target.download).toHaveBeenCalledTimes(5); // a, b ok; c, d, e fail -> abort
      expect(batches.flat()).toEqual(["a.md", "b.md"]);
      expect(worker["consecutiveFailures"]).toBe(1); // the abort engages the backoff
    });

    it("reports pulled files when the worker is stopped mid-cycle", async () => {
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["b.md", "e2"]]) });
      target.download.mockResolvedValue(new TextEncoder().encode("x"));
      vault.writeTextFile.mockImplementation(async () => {
        worker["isRunning"] = false; // stop() lands right after the first write
      });
      const batches: string[][] = [];
      worker.onFilesChanged = (p) => batches.push(p);

      await worker.runCycle();

      expect(batches.flat()).toEqual(["a.md"]);
      expect(engine.processQueue).not.toHaveBeenCalled(); // the cycle really did stop early
    });

    it("a throwing onFilesChanged consumer does not fail the cycle", async () => {
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
      target.download.mockResolvedValue(new TextEncoder().encode("x"));
      worker.onFilesChanged = () => { throw new Error("consumer bug"); };
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();

      expect(statusSpy.mock.calls.at(-1)?.[0]).toBe("idle");
      expect(worker["consecutiveFailures"]).toBe(0);
    });
  });

  describe("per-file pull resilience", () => {
    it("continues past a single failing download and does not adopt the seeded cursor", async () => {
      target.getStartCursor = vi.fn().mockResolvedValue("cursor-A");
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["b.md", "e2"], ["c.md", "e3"]]) });
      target.download.mockImplementation(async (p: string) => {
        if (p === "b.md") throw new SyncProviderError("403 userRateLimitExceeded", 403, true);
        return new TextEncoder().encode("x");
      });
      const batches: string[][] = [];
      worker.onFilesChanged = (p) => batches.push(p);
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();

      // The neighbors were pulled and reported; the poisoned file was skipped.
      expect(new Set(batches.flat())).toEqual(new Set(["a.md", "c.md"]));
      expect(stateRepo.updateRemoteState.mock.calls.every((c: any[]) => c[0] !== "b.md")).toBe(true);
      // The seeded cursor is NOT adopted -> the next cycle full-lists and retries b.md.
      expect(worker["cursor"]).toBeUndefined();
      // Named, and named as a retry: the cursor stays put so the next cycle
      // fetches exactly this file again, which is not a stopped sync.
      const call = statusSpy.mock.calls.find(([s]) => s === "retrying");
      expect(String(call?.[1])).toContain("1 file(s)");
      expect(statusSpy.mock.calls.some(([s]) => s === "error")).toBe(false);
      // A completed cycle with partial failures must NOT engage the backoff.
      expect(worker["consecutiveFailures"]).toBe(0);
    });

    it("aborts the pull after 3 consecutive file failures and resets the cursor", async () => {
      worker["cursor"] = "c0";
      const paths = ["a.md", "b.md", "c.md", "d.md", "e.md"];
      target.pull.mockResolvedValueOnce({
        etagMap: new Map(paths.map((p, i) => [p, `e${i}`])),
        nextCursor: "c1",
      });
      target.download.mockRejectedValue(new Error("network down"));
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();

      // Breaker semantics: the cycle aborts after 3 CONSUMED consecutive
      // failures (outage, not per-file poison). The prefetcher may have
      // STARTED more speculative downloads than were consumed — the abort is
      // observable through the backoff/cursor/status, not the start count.
      expect(target.download.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(worker["cursor"]).toBeUndefined();          // catch resets -> full-listing self-heal
      expect(worker["consecutiveFailures"]).toBe(1);     // backoff engaged
      // Since round 3 the FIRST outage is reported as `retrying`, not `error`:
      // "network down" is the textbook temporary failure, and on a phone it is
      // the normal case rather than the exception. The breaker itself is
      // unchanged — it is observable here through cursor and backoff.
      expect(statusSpy.mock.calls.some(([s]) => s === "retrying")).toBe(true);
    });

    it("prefetches downloads but PROCESSES files strictly in listing order (P3.3)", async () => {
      const order = ["a.md", "b.md", "c.md", "d.md"];
      target.pull.mockResolvedValueOnce({
        etagMap: new Map(order.map((p, i) => [p, `e${i}`])),
      });
      // First download resolves LAST — with naive parallel processing d.md
      // would finish first; the worker must still write in listing order.
      const resolvers = new Map<string, (b: Uint8Array) => void>();
      target.download.mockImplementation(
        (p: string) =>
          new Promise<Uint8Array>((resolve) => {
            resolvers.set(p, resolve);
            if (p !== "a.md") resolve(new TextEncoder().encode(`content ${p}`));
          })
      );
      const cycle = worker.runCycle();
      // Let the prefetcher start, then release the slow head-of-line file.
      await new Promise((r) => setTimeout(r, 10));
      resolvers.get("a.md")?.(new TextEncoder().encode("content a.md"));
      await cycle;

      const writtenOrder = vault.writeTextFile.mock.calls.map((c: any[]) => c[0]);
      expect(writtenOrder).toEqual(order);
    });

    it("keeps the incremental cursor for replay when a file failed", async () => {
      worker["cursor"] = "c0";
      target.pull.mockResolvedValueOnce({
        etagMap: new Map([["a.md", "e1"], ["b.md", "e2"]]),
        nextCursor: "c1",
      });
      target.download.mockImplementation(async (p: string) => {
        if (p === "b.md") throw new Error("timeout");
        return new TextEncoder().encode("x");
      });

      await worker.runCycle();

      // Replaying the SAME cursor next cycle re-lists exactly the failed file.
      expect(worker["cursor"]).toBe("c0");
      expect(worker["cyclesSinceFull"]).toBe(0);
    });

    it("keeps the cursor when an explicit deletion fails to mirror", async () => {
      worker["cursor"] = "c0";
      const sameSha = await sha("same");
      target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: ["a.md", "b.md"], nextCursor: "c1" });
      stateRepo.getAllStates.mockResolvedValueOnce(new Map([
        ["a.md", { remote_etag: "ea", base_sha256: sameSha }],
        ["b.md", { remote_etag: "eb", base_sha256: sameSha }],
      ]));
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue("same");
      vault.deleteItem.mockImplementation(async (p: string) => {
        if (p === "a.md") throw new Error("locked");
      });
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();

      // The other deletion still ran; the unadvanced cursor replays the failed one.
      expect(vault.deleteItem).toHaveBeenCalledWith("b.md");
      expect(worker["cursor"]).toBe("c0");
      // An unexplained lock needs attention; the concrete path/cause remains
      // visible while the unadvanced cursor still permits automatic recovery.
      expect(statusSpy.mock.calls.at(-1)?.[0]).toBe("error");
      expect(statusSpy.mock.calls.at(-1)?.[1]).toContain("a.md: locked");
    });

    it("defers onFirstCycleComplete until a cycle with zero pull failures", async () => {
      // A failed reconcile leaves that file without a remote base; enqueueLocalOnlyFiles
      // would misclassify it as local-only and push it over a possibly newer remote (3c).
      const spy = vi.fn();
      worker.onFirstCycleComplete = spy;
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
      target.download.mockRejectedValueOnce(new Error("flaky"));

      await worker.runCycle();
      expect(spy).not.toHaveBeenCalled();

      target.pull.mockResolvedValueOnce({ etagMap: new Map() });
      await worker.runCycle();
      expect(spy).toHaveBeenCalledTimes(1);
    });
    it("skips a file that can never be synced, names it, and lets the first cycle complete with the rest (device finding 2026-10-27)", async () => {
      const spy = vi.fn();
      worker.onFirstCycleComplete = spy;
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["flagged.md", "e2"], ["c.md", "e3"]]) });
      target.download.mockImplementation(async (p: string) => {
        if (p === "flagged.md") throw new UnsyncableFileError(p, "cannotDownloadAbusiveFile");
        return new TextEncoder().encode(`content ${p}`);
      });

      await worker.runCycle();

      const written = vault.writeTextFile.mock.calls.map((c: any[]) => c[0]);
      expect(written).toEqual(expect.arrayContaining(["a.md", "c.md"]));
      expect(written).not.toContain("flagged.md");
      // The vault is not held up: its first cycle is done, and the skipped file is named.
      expect(spy).toHaveBeenCalledWith({ skipped: ["flagged.md"], conflictCopies: [] });
      expect(statusSpy.mock.calls.at(-1)?.[0]).toBe("error");
      expect(statusSpy.mock.calls.at(-1)?.[1]).toContain("cannot be synced here and are skipped: flagged.md");
    });

    describe("a name this device's file system refuses (Sammelplan § 3.158 Nr. 7)", () => {
      const listing = () => target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["Q: what.md", "e2"], ["c.md", "e3"]]) });
      beforeEach(() => {
        target.download.mockImplementation(async (p: string) => new TextEncoder().encode(`content ${p}`));
      });

      it("is skipped and named when the write says the name is invalid, and the first cycle completes", async () => {
        const spy = vi.fn();
        worker.onFirstCycleComplete = spy;
        listing();
        vault.writeTextFile.mockImplementation(async (p: string) => {
          if (p === "Q: what.md") throw new Error("temp create failed: The filename, directory name, or volume label syntax is incorrect. (os error 123)");
        });

        await worker.runCycle();

        expect(vault.writeTextFile.mock.calls.map((c: any[]) => c[0])).toEqual(expect.arrayContaining(["a.md", "c.md"]));
        expect(spy).toHaveBeenCalledWith({ skipped: ["Q: what.md"], conflictCopies: [] });
      });

      it("is skipped when the platform gives no reason but the name breaks a file-system rule and no such file exists here", async () => {
        const spy = vi.fn();
        worker.onFirstCycleComplete = spy;
        listing();
        vault.exists.mockResolvedValue(false);
        vault.writeTextFile.mockImplementation(async (p: string) => {
          if (p === "Q: what.md") throw new Error("Unable to write file");
        });

        await worker.runCycle();

        expect(spy).toHaveBeenCalledWith({ skipped: ["Q: what.md"], conflictCopies: [] });
      });

      it("a write that fails for an ordinary name still holds the first cycle", async () => {
        const spy = vi.fn();
        worker.onFirstCycleComplete = spy;
        target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["b.md", "e2"]]) });
        vault.writeTextFile.mockImplementation(async (p: string) => {
          if (p === "b.md") throw new Error("Unable to write file");
        });

        await worker.runCycle();

        expect(spy).not.toHaveBeenCalled();
      });

      it("a portable-rule name whose write failed on the network still holds the first cycle", async () => {
        const spy = vi.fn();
        worker.onFirstCycleComplete = spy;
        listing();
        vault.exists.mockResolvedValue(false);
        target.download.mockImplementation(async (p: string) => {
          if (p === "Q: what.md") throw new Error("network timeout");
          return new TextEncoder().encode(`content ${p}`);
        });

        await worker.runCycle();

        expect(spy).not.toHaveBeenCalled();
      });
    });

    describe("a file refused for good (review 2026-10-27)", () => {
      // The vault database's store of refused files, as SyncStateRepository keeps it.
      let refused: Map<string, { path: string; reason: string; etag: string; attempts: number; retryAt: number }>;
      beforeEach(() => {
        refused = new Map();
        stateRepo.listUnsyncable = vi.fn(async () => [...refused.values()]);
        stateRepo.markUnsyncable = vi.fn(async (path: string, reason: string, etag: string, now: number) => {
          const attempts = (refused.get(path)?.attempts ?? 0) + 1;
          const entry = { path, reason, etag, attempts, retryAt: now + 60_000 };
          refused.set(path, entry);
          return entry;
        });
        stateRepo.clearUnsyncable = vi.fn(async (path: string) => { refused.delete(path); });
        target.getStartCursor = vi.fn().mockResolvedValue("cursor-A");
        target.download.mockImplementation(async (p: string) => {
          if (p === "flagged.md") throw new UnsyncableFileError(p, "cannotDownloadAbusiveFile");
          return new TextEncoder().encode(`content ${p}`);
        });
      });

      it("does not keep the vault on full listings: the cursor is adopted and the listing trusted", async () => {
        const trusted = vi.fn();
        worker.onFullListingTrusted = trusted;
        target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["flagged.md", "e2"]]) });

        await worker.runCycle();

        expect(worker["cursor"]).toBe("cursor-A");
        expect(trusted).toHaveBeenCalledTimes(1);
        // ... and the refusal is stored, with the marker it was refused at.
        expect(refused.get("flagged.md")).toMatchObject({ reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 1 });
      });

      it("is asked for again on its own, without a full listing, once its turn has come - and a download that works clears it", async () => {
        refused.set("flagged.md", { path: "flagged.md", reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 1, retryAt: 0 });
        worker["cursor"] = "c0";
        target.pull.mockResolvedValueOnce({ etagMap: new Map(), nextCursor: "c1" });
        target.download.mockImplementation(async (p: string) => new TextEncoder().encode(`content ${p}`));
        const statusSpy = vi.fn();
        worker.onStatusChange = statusSpy;

        await worker.runCycle();

        expect(target.pull).toHaveBeenCalledWith("c0");
        expect(target.download).toHaveBeenCalledWith("flagged.md");
        expect(vault.writeTextFile.mock.calls.map((c: any[]) => c[0])).toContain("flagged.md");
        expect(refused.has("flagged.md")).toBe(false);
        expect(worker["cursor"]).toBe("c1");
        expect(statusSpy.mock.calls.at(-1)?.[0]).toBe("idle");
      });

      it("waits for its turn, and the status keeps naming it in a cycle that does not list it", async () => {
        refused.set("flagged.md", { path: "flagged.md", reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 1, retryAt: Date.now() + 60_000 });
        worker["cursor"] = "c0";
        target.pull.mockResolvedValueOnce({ etagMap: new Map(), nextCursor: "c1" });
        const statusSpy = vi.fn();
        worker.onStatusChange = statusSpy;

        await worker.runCycle();

        expect(target.download).not.toHaveBeenCalled();
        expect(worker["cursor"]).toBe("c1");
        expect(statusSpy.mock.calls.at(-1)?.[0]).toBe("error");
        expect(statusSpy.mock.calls.at(-1)?.[1]).toContain("cannot be synced here and are skipped: flagged.md");
      });

      it("deleted remotely, its mark goes and this device's file stays (second review 2026-10-27)", async () => {
        refused.set("flagged.md", { path: "flagged.md", reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 1, retryAt: 0 });
        worker["cursor"] = "c0";
        target.pull.mockResolvedValueOnce({ etagMap: new Map(), nextCursor: "c1" });
        target.download.mockImplementation(async () => null);
        vault.exists.mockImplementation(async (p: string) => p === "flagged.md");
        vault.readTextFile.mockResolvedValue("this device's text");

        await worker.runCycle();

        expect(refused.has("flagged.md")).toBe(false);
        expect(vault.deleteItem).not.toHaveBeenCalled();
        expect(vault.writeTextFile).not.toHaveBeenCalled();
      });

      it("deleted remotely and reported so, it goes through the deletion path, which keeps a file changed here", async () => {
        refused.set("flagged.md", { path: "flagged.md", reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 1, retryAt: 0 });
        worker["cursor"] = "c0";
        target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: ["flagged.md"], nextCursor: "c1" });
        // Synced once, changed here since.
        stateRepo.getAllStates.mockResolvedValue(new Map([["flagged.md", { remote_etag: "e1", base_sha256: await sha("synced text"), local_sha256: await sha("synced text") }]]));
        vault.exists.mockImplementation(async (p: string) => p === "flagged.md");
        vault.readTextFile.mockResolvedValue("changed here");

        await worker.runCycle();

        // The retry did not ask for it: the deletion path had it.
        expect(target.download).not.toHaveBeenCalledWith("flagged.md");
        expect(refused.has("flagged.md")).toBe(false);
        expect(vault.deleteItem).not.toHaveBeenCalled();
      });

      it("is forgotten when a whole listing no longer holds it", async () => {
        refused.set("flagged.md", { path: "flagged.md", reason: "cannotDownloadAbusiveFile", etag: "e2", attempts: 3, retryAt: Date.now() + 60_000 });
        target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });

        await worker.runCycle();

        expect(refused.size).toBe(0);
      });
    });

    it("tells the first whole listing once, before anything of this device goes up (third review 2026-10-27)", async () => {
      const order: string[] = [];
      const seen: string[][] = [];
      worker.onFirstListing = async (paths) => { order.push("listing"); seen.push([...paths]); };
      engine.processQueue.mockImplementation(async () => { order.push("push"); });
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"]]) });
      target.download.mockResolvedValue(new TextEncoder().encode("a"));

      await worker.runCycle();
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["a.md", "e1"], ["b.md", "e2"]]) });
      await worker.runCycle();

      expect(seen).toEqual([["a.md"]]);
      expect(order.indexOf("listing")).toBeLessThan(order.indexOf("push"));
    });

    it("names the conflict copies its first complete cycle kept (review 2026-10-27)", async () => {
      const spy = vi.fn();
      worker.onFirstCycleComplete = spy;
      // A note both sides hold, differently, with no common base: the local version is kept as a copy.
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["both.md", "e1"]]) });
      target.download.mockResolvedValue(new TextEncoder().encode("remote text\n"));
      vault.exists.mockImplementation(async (p: string) => p === "both.md");
      vault.readTextFile.mockResolvedValue("local text\n");

      await worker.runCycle();

      expect(spy).toHaveBeenCalledTimes(1);
      const { conflictCopies } = spy.mock.calls[0][0];
      expect(conflictCopies).toHaveLength(1);
      expect(conflictCopies[0]).toMatch(/^both\.CONFLICT-/);
    });
  });

  describe("deletion journal (feedback round 2026-09-01, P1)", () => {
    // 12 previously synced files, the listing suddenly carries only one. Without
    // an explanation that is a broken listing; WITH the journal it is what it
    // is: eleven deletions somebody confirmed on another device.
    const knownTwelve = Array.from({ length: 12 }, (_, i) => `note-${i}.md`);
    async function arrangeListingWithOnlyOne() {
      const baseSha = await sha("same");
      target.pull.mockResolvedValue({ etagMap: new Map([["note-0.md", "etag-0"]]) });
      stateRepo.getAllStates.mockResolvedValue(
        new Map(knownTwelve.map((p) => [p, { remote_etag: "etag-old", base_sha256: baseSha }]))
      );
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue("same");
      target.download.mockResolvedValue(new TextEncoder().encode("same"));
      target.push = vi.fn().mockResolvedValue(undefined);
    }
    function journalFor(deviceId: string) {
      const files = new Map<string, string>();
      const journalVault = {
        exists: async (p: string) => files.has(p),
        readTextFile: async (p: string) => files.get(p) ?? "",
        writeTextFile: async (p: string, c: string) => void files.set(p, c),
      };
      return new DeletionJournal(journalVault as any, deviceId, { now: () => 5_000 });
    }

    it("RED CHECK: without a journal the same listing trips the guard and nothing is deleted", async () => {
      await arrangeListingWithOnlyOne();
      const suspended = vi.fn();
      worker.onDeletionMirroringSuspended = suspended;

      await worker.runCycle();

      expect(vault.deleteItem).not.toHaveBeenCalled();
      // This target cannot be asked about single files, so the question carries no probe result.
      expect(suspended).toHaveBeenCalledWith({ missing: 11, confirmed: 12, probed: 0, absent: 0 });
    });

    it("mirrors deletions the journal explains without tripping the guard", async () => {
      await arrangeListingWithOnlyOne();
      // Device B's journal already carries what device A confirmed. The remote
      // journal says so, the local one is empty: the cycle merges it in first.
      const remoteJournal = journalFor("dev-A");
      await remoteJournal.recordPaths(knownTwelve.slice(1));
      target.download.mockImplementation(async (p: string) =>
        new TextEncoder().encode(p === ".plainva/sync/deletions.json" ? serializeDeletionJournal(remoteJournal.list()) : "same")
      );
      const journal = journalFor("dev-B");
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      w["isRunning"] = true;
      const suspended = vi.fn();
      w.onDeletionMirroringSuspended = suspended;
      const report = vi.fn();
      w.onDeletionReport = report;
      const statusSpy = vi.fn();
      w.onStatusChange = statusSpy;

      await w.runCycle();

      for (const p of knownTwelve.slice(1)) expect(vault.deleteItem).toHaveBeenCalledWith(p);
      expect(suspended).not.toHaveBeenCalled();
      expect(statusSpy.mock.calls.find(([s]) => s === "error")).toBeUndefined();
      expect(report).toHaveBeenCalledWith({ mirrored: 11, explained: 11, keptLocalEdits: [] });
    });

    it("a journal entry older than the file's last sync does not explain it", async () => {
      await arrangeListingWithOnlyOne();
      const baseSha = await sha("same");
      // The files were synced AFTER the journal entry: recreated since -> unexplained.
      stateRepo.getAllStates.mockResolvedValue(
        new Map(knownTwelve.map((p) => [p, { remote_etag: "etag-old", base_sha256: baseSha, last_sync_ts: 9_000 }]))
      );
      const journal = journalFor("dev-B");
      await journal.recordPaths(knownTwelve.slice(1)); // deletedAt 5_000 < last_sync_ts 9_000
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      w["isRunning"] = true;
      const suspended = vi.fn();
      w.onDeletionMirroringSuspended = suspended;

      await w.runCycle();

      expect(vault.deleteItem).not.toHaveBeenCalled();
      expect(suspended).toHaveBeenCalledTimes(1);
    });

    it("the suspended guard has an exit: approve mirrors them and journals the confirmation", async () => {
      await arrangeListingWithOnlyOne();
      const journal = journalFor("dev-B");
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      w["isRunning"] = true;
      const suspended = vi.fn();
      w.onDeletionMirroringSuspended = suspended;

      await w.runCycle();
      expect(suspended).toHaveBeenCalledTimes(1);
      expect(vault.deleteItem).not.toHaveBeenCalled();

      w.approveSuspendedDeletions();
      await w.runCycle();

      for (const p of knownTwelve.slice(1)) expect(vault.deleteItem).toHaveBeenCalledWith(p);
      // Confirmed here -> journaled for the next device.
      expect(journal.explainsPath("note-5.md")).not.toBeNull();
      // Asked exactly once; a later NEW incident may ask again (re-armed).
      expect(suspended).toHaveBeenCalledTimes(1);
    });

    it("the other exit keeps the local copies and queues them for upload as new files", async () => {
      await arrangeListingWithOnlyOne();
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journalFor("dev-B") });
      w["isRunning"] = true;
      w.onDeletionMirroringSuspended = vi.fn();

      await w.runCycle();
      const queued = await w.keepSuspendedDeletionsLocal();

      expect(queued).toBe(11);
      expect(queue.queueWrite).toHaveBeenCalledTimes(11);
      expect(stateRepo.deleteSyncState).toHaveBeenCalledWith("note-3.md");
      expect(vault.deleteItem).not.toHaveBeenCalled();
    });

    it("a deletion kept because of unsynced local edits is counted and reported, not silent", async () => {
      // One known file missing from a full listing of the other one; the local
      // copy diverged from the base -> kept, and the report says so.
      target.pull.mockResolvedValue({ etagMap: new Map([["keep.md", "e1"]]) });
      stateRepo.getAllStates.mockResolvedValue(
        new Map([
          ["keep.md", { remote_etag: "e1", base_sha256: await sha("same") }],
          ["edited.md", { remote_etag: "e2", base_sha256: await sha("old") }],
        ])
      );
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue("same");
      target.download.mockResolvedValue(new TextEncoder().encode("same"));
      const report = vi.fn();
      worker.onDeletionReport = report;

      await worker.runCycle();

      expect(vault.deleteItem).not.toHaveBeenCalled();
      expect(report).toHaveBeenCalledWith({ mirrored: 0, explained: 0, keptLocalEdits: ["edited.md"] });
      // Kept means carried up again: the row that pointed at the deleted remote
      // file goes, and the file is queued as a new one (finding 2026-10-19).
      expect(stateRepo.deleteSyncState).toHaveBeenCalledWith("edited.md");
      expect(queue.queueWrite).toHaveBeenCalledWith("edited.md");
    });

    it("a kept file is announced once, even when the provider repeats its deletion (finding 2026-10-19)", async () => {
      // An incremental pull delivers `deleted[]` again while the cursor cannot
      // move on. Before, the kept file stayed tied to the deleted remote copy
      // and was announced in every cycle; once it is carried up as a new file,
      // a repeated deletion of the old copy has nothing left to say about it.
      const states = new Map<string, any>([["edited.md", { remote_etag: "e2", base_sha256: await sha("old") }]]);
      stateRepo.getAllStates.mockImplementation(async () => new Map(states));
      stateRepo.getSyncState.mockImplementation(async (p: string) => states.get(p) ?? null);
      stateRepo.deleteSyncState.mockImplementation(async (p: string) => void states.delete(p));
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue("typed here");
      target.pull.mockResolvedValue({ etagMap: new Map(), deleted: ["edited.md"], nextCursor: "c0" });
      const report = vi.fn();
      worker.onDeletionReport = report;

      for (let i = 0; i < 3; i++) {
        worker["cursor"] = "c0";
        await worker.runCycle();
      }

      expect(target.pull).toHaveBeenCalledWith("c0");
      expect(vault.deleteItem).not.toHaveBeenCalled();
      expect(queue.queueWrite).toHaveBeenCalledWith("edited.md");
      expect(report).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith({ mirrored: 0, explained: 0, keptLocalEdits: ["edited.md"] });
    });

    it("a historical journal entry does not authorize a new queued delete", async () => {
      queue.getPendingDeletePaths.mockResolvedValue(Array.from({ length: 12 }, (_, i) => `del-${i}.md`));
      stateRepo.getAllStates.mockResolvedValue(
        new Map(Array.from({ length: 20 }, (_, i) => [`s-${i}.md`, { remote_etag: `e${i}` }]))
      );
      const journal = journalFor("dev-A");
      target.push = vi.fn().mockResolvedValue(undefined);
      // Historical paths cannot prove confirmation of these new operation IDs.
      await journal.recordPaths(Array.from({ length: 12 }, (_, i) => `del-${i}.md`));
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      w["isRunning"] = true;
      const pendingSpy = vi.fn();
      w.onMassDeletionPending = pendingSpy;

      await w.runCycle();

      expect(pendingSpy).toHaveBeenCalledOnce();
      expect(engine.processQueue.mock.calls[0][2]).toMatchObject({ skipDeletes: true, allowedDeleteIds: new Set() });
    });

    it("writes confirmed queue operations into the journal before retiring them", async () => {
      const journal = journalFor("dev-A");
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      const operation = { id: 1, file_path: "Projekte/Alt", operation: "delete", delete_confirmed_at: 4000, delete_journaled: 0 };
      queue.getPendingDeleteOperations.mockResolvedValue([operation]);
      queue.markDeletesJournaled.mockImplementation(async () => { operation.delete_journaled = 1; });
      target.push = vi.fn().mockResolvedValue(undefined);
      w["isRunning"] = true;
      await w.runCycle();
      expect(journal.explainsPath("Projekte/Alt/notiz.md")).toMatchObject({ deviceId: "dev-A" });
      expect(queue.markDeletesJournaled).toHaveBeenCalledWith([1]);
    });

    it("a failing journal sync never stops the file cycle", async () => {
      const journal = journalFor("dev-B");
      const w = new SyncWorker(engine, target, stateRepo, vault, queue, 100, { deletionJournal: journal });
      w["isRunning"] = true;
      target.download.mockImplementation(async (p: string) => {
        if (p === ".plainva/sync/deletions.json") throw new Error("journal unreachable");
        return new Uint8Array();
      });
      const statusSpy = vi.fn();
      w.onStatusChange = statusSpy;

      await w.runCycle();

      expect(engine.processQueue).toHaveBeenCalledTimes(1);
      expect(statusSpy.mock.calls.find(([s]) => s === "error")).toBeUndefined();
    });
  });

  describe("push-side mass-deletion guard", () => {
    const syncedBaseline = (n: number) =>
      new Map(Array.from({ length: n }, (_, i) => [`s-${i}.md`, { remote_etag: `e${i}` }]));

    it("holds queued remote deletes and signals the host exactly once", async () => {
      // 12 queued deletes against 20 synced files: > 10 AND > 20% -> a local mass
      // deletion (e.g. the vault folder was emptied). Executing it would wipe the
      // remote copy — exactly the abandoned-vault incident this guard prevents.
      queue.getPendingDeletePaths.mockResolvedValue(
        Array.from({ length: 12 }, (_, i) => `del-${i}.md`)
      );
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));
      const pendingSpy = vi.fn();
      worker.onMassDeletionPending = pendingSpy;
      const statusSpy = vi.fn();
      worker.onStatusChange = statusSpy;

      await worker.runCycle();
      await worker.runCycle();

      const calls = engine.processQueue.mock.calls;
      expect(calls[0][2]).toMatchObject({ skipDeletes: true });
      expect(calls[1][2]).toMatchObject({ skipDeletes: true });
      expect(pendingSpy).toHaveBeenCalledTimes(1); // no re-prompt every poll cycle
      expect(pendingSpy).toHaveBeenCalledWith({ pendingDeletes: 12, syncedTotal: 20 });
      const errorCall = statusSpy.mock.calls.find(([s]) => s === "error");
      expect(String(errorCall?.[1])).toContain("queued for remote deletion");
    });

    it("lets small, plausible deletions through untouched", async () => {
      queue.getPendingDeletePaths.mockResolvedValue(["one.md", "two.md"]);
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));
      const pendingSpy = vi.fn();
      worker.onMassDeletionPending = pendingSpy;

      await worker.runCycle();

      expect(engine.processQueue.mock.calls[0][2]).toMatchObject({ skipDeletes: false });
      expect(pendingSpy).not.toHaveBeenCalled();
    });

    it("deletions confirmed in-app bypass the guard by operation ID", async () => {
      // A deliberate folder deletion confirmed in the app: 1 folder op + 11
      // child ops. The guard must neither hold nor prompt — the in-app flow
      // already ran its own (double) confirmation.
      queue.getPendingDeletePaths.mockResolvedValue([
        ...Array.from({ length: 12 }, (_, i) => `proj/f-${i}.md`),
      ]);
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));
      const pendingSpy = vi.fn();
      worker.onMassDeletionPending = pendingSpy;

      queue.getPendingDeleteOperations.mockImplementation(async () => (await queue.getPendingDeletePaths()).map((file_path: string, i: number) => ({
        id: i + 1, file_path, operation: "delete", delete_confirmed_at: 1,
      })));
      await worker.runCycle();

      expect(engine.processQueue.mock.calls[0][2]).toMatchObject({ skipDeletes: false });
      expect(pendingSpy).not.toHaveBeenCalled();
    });

    it("children covered by a queued ancestor folder delete do not inflate the count", async () => {
      // Even WITHOUT the session allowlist (e.g. after a restart), one folder
      // deletion is ONE unexplained deletion, not twelve — the N+1 inflation
      // used to trip the guard on ordinary folders.
      queue.getPendingDeletePaths.mockResolvedValue([
        "folder",
        ...Array.from({ length: 11 }, (_, i) => `folder/f-${i}.md`),
      ]);
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));
      const pendingSpy = vi.fn();
      worker.onMassDeletionPending = pendingSpy;

      await worker.runCycle();

      expect(engine.processQueue.mock.calls[0][2]).toMatchObject({ skipDeletes: false });
      expect(pendingSpy).not.toHaveBeenCalled();
    });

    it("a genuine external mass deletion still trips the guard despite unrelated user deletions", async () => {
      queue.getPendingDeletePaths.mockResolvedValue([
        "user-folder",
        ...Array.from({ length: 12 }, (_, i) => `ext-${i}.md`),
      ]);
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));
      const pendingSpy = vi.fn();
      worker.onMassDeletionPending = pendingSpy;

      queue.getPendingDeleteOperations.mockImplementation(async () => (await queue.getPendingDeletePaths()).map((file_path: string, i: number) => ({
        id: i + 1, file_path, operation: "delete", delete_confirmed_at: i === 0 ? 1 : null,
      })));
      await worker.runCycle();

      expect(engine.processQueue.mock.calls[0][2]).toMatchObject({ skipDeletes: false, allowedDeleteIds: new Set([1]) });
      // The confirmed operation proceeds; the dialog covers only the others.
      expect(pendingSpy).toHaveBeenCalledWith({ pendingDeletes: 12, syncedTotal: 20 });
    });

    it("two folders emptied outside the app reach the queue file by file: held, and asked again after a restart (release 0.9.0 A4 review)", async () => {
      // The index reports vanished files, never their folders
      // (`onLocalFileDeleted`), so the plain queue counts what disappears —
      // unlike the encrypted workspace, whose folders are objects of their own.
      const files = [...Array.from({ length: 30 }, (_, i) => `Notes/n${i}.md`), ...Array.from({ length: 20 }, (_, i) => `Projects/p${i}.md`)];
      queue.getPendingDeletePaths.mockResolvedValue(files);
      stateRepo.getAllStates.mockResolvedValue(new Map(files.map((file) => [file, { remote_etag: "e" }])));
      const asked = vi.fn();
      worker.onMassDeletionPending = asked;
      await worker.runCycle();
      expect(engine.processQueue.mock.calls.at(-1)![2]).toMatchObject({ skipDeletes: true });
      expect(asked).toHaveBeenCalledWith({ pendingDeletes: 50, syncedTotal: 50 });

      // No answer; the app restarts with the same queue.
      const restarted = new SyncWorker(engine, target, stateRepo, vault, queue, 100);
      restarted["isRunning"] = true;
      const askedAgain = vi.fn();
      restarted.onMassDeletionPending = askedAgain;
      await restarted.runCycle();
      expect(engine.processQueue.mock.calls.at(-1)![2]).toMatchObject({ skipDeletes: true });
      expect(askedAgain).toHaveBeenCalledWith({ pendingDeletes: 50, syncedTotal: 50 });
    });

    it("approveMassDeletion executes the held deletes on the next cycle", async () => {
      queue.getPendingDeletePaths.mockResolvedValue(
        Array.from({ length: 12 }, (_, i) => `del-${i}.md`)
      );
      stateRepo.getAllStates.mockResolvedValue(syncedBaseline(20));

      await worker.runCycle();
      expect(engine.processQueue.mock.calls.at(-1)![2]).toMatchObject({ skipDeletes: true });

      worker["isRunning"] = false; // keep triggerImmediate from racing the unit test
      worker.approveMassDeletion();
      worker["isRunning"] = true;
      await worker.runCycle();

      expect(engine.processQueue.mock.calls.at(-1)![2]).toMatchObject({ skipDeletes: false });
    });

    it("discardMassDeletion drops the deletes, clears their sync_state and forces a full listing", async () => {
      queue.discardDeletesForRestore.mockResolvedValue(["a.md", "b.md"]);
      worker["massDeletionPromptIds"] = [4, 5];
      worker["cursor"] = "c0";
      worker["isRunning"] = false; // triggerImmediate is a no-op in the unit test

      const discarded = await worker.discardMassDeletion();

      expect(discarded).toBe(2);
      // Clearing sync_state is what makes the restore work: the reconcile skips
      // paths whose recorded remote_etag still matches, so a stale row would
      // block the re-download forever. The queue drops the entries and the
      // sync rows in ONE transaction (R22, review B1: one by one, an ended
      // app left sync rows of files nobody had queued).
      expect(queue.discardDeletesForRestore).toHaveBeenCalledWith(new Set([4, 5]));
      expect(stateRepo.deleteSyncState).not.toHaveBeenCalled();
      expect(worker["cursor"]).toBeUndefined(); // next cycle full-lists -> immediate restore
    });
  });

  it("triggerFullListing drops the cursor so the next cycle lists everything", async () => {
    // Cursor-mode provider: seed a cursor via getStartCursor + full listing.
    target.getStartCursor = vi.fn().mockResolvedValue("cursor-1");
    target.pull = vi.fn().mockResolvedValue({ etagMap: new Map() });
    await worker["runCycle"]();
    // Steady state: the next cycle pulls INCREMENTALLY with the cursor.
    await worker["runCycle"]();
    expect(target.pull).toHaveBeenLastCalledWith("cursor-1");

    // A user-facing "sync now" must see brand-new remote files, which only
    // a full listing can deliver — triggerFullListing drops the cursor.
    worker.triggerFullListing();
    await worker["runCycle"]();
    // The full-listing branch calls pull() with no argument at all.
    expect(target.pull.mock.calls.at(-1)).toEqual([]);
  });

  describe("own-push echo adoption via the push journal (2026-07-16)", () => {
    it("adopts its own echoed push instead of fabricating a .CONFLICT", async () => {
      // The upload of P1 committed remotely (new etag) but the response was
      // lost (app killed/backgrounded); the user kept typing (P2 on disk).
      // Without the journal this merged P1 against the stale base and wrote a
      // .CONFLICT holding the typing-pause snapshot — the maintainer report.
      const p1 = "note v1 (pushed, response lost)";
      const p2 = "note v1 (pushed, response lost)\nplus newer typing";
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-p1"]]) });
      target.download.mockResolvedValueOnce(new TextEncoder().encode(p1));
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue(p2);
      stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
        local_sha256: await sha(p2),
        base_sha256: "sha-p0-stale",
        base_etag: "etag-p0",
        remote_etag: "etag-p0",
        pending_push_sha: await sha(p1),
      }]]));

      await worker.runCycle();

      // No conflict copy, the (newer) local file untouched…
      expect(vault.writeTextFile).not.toHaveBeenCalled();
      // …the echo became the new common ancestor…
      expect(stateRepo.recordSyncedBase).toHaveBeenCalledWith("note.md", { sha256: await sha(p1), etag: "etag-p1", text: p1 });
      expect(stateRepo.clearPendingPushSha).toHaveBeenCalledWith("note.md");
      // …and the newer local content is (re-)queued for push.
      expect(queue.queueWrite).toHaveBeenCalledWith("note.md", { supersedeRefused: false });
    });

    it("a genuinely foreign remote change still preserves a .CONFLICT despite a stale journal entry", async () => {
      const foreign = "someone else's version";
      const local = "my diverged local version";
      target.pull.mockResolvedValueOnce({ etagMap: new Map([["note.md", "etag-x"]]) });
      target.download.mockResolvedValueOnce(new TextEncoder().encode(foreign));
      vault.exists.mockResolvedValue(true);
      vault.readTextFile.mockResolvedValue(local);
      stateRepo.getAllStates.mockResolvedValueOnce(new Map([["note.md", {
        local_sha256: await sha(local),
        base_sha256: "sha-p0-stale",
        base_etag: "etag-p0",
        remote_etag: "etag-p0",
        pending_push_sha: await sha("what we pushed, NOT what came back"),
      }]]));

      await worker.runCycle();

      const conflictWrite = vault.writeTextFile.mock.calls.find(([p]: [string]) => p.includes(".CONFLICT"));
      expect(conflictWrite).toBeDefined();
      expect(conflictWrite![1]).toBe(local);
      expect(vault.writeTextFile).toHaveBeenCalledWith("note.md", foreign);
      expect(stateRepo.clearPendingPushSha).not.toHaveBeenCalled();
    });
  });

  describe("mobile responsiveness + freeze recovery (2026-07-16)", () => {
    it("fullResync resets stuck queue ops, drops the cursor and full-lists immediately", async () => {
      worker["cursor"] = "c1";

      await worker.fullResync();
      await worker["currentCycle"];
      worker.stop();

      expect(queue.resetStuckOperations).toHaveBeenCalled();
      expect(target.pull).toHaveBeenCalledTimes(1);
      expect(target.pull.mock.calls[0]).toEqual([]); // full listing, not pull("c1")
    });

    it("forces a full listing once the last one is older than the wall-clock ceiling", async () => {
      // The cycle counter freezes with the WebView in the background; wall-clock
      // time does not — a stale cursor session must re-list on the first cycle back.
      worker["cursor"] = "c1";
      worker["lastFullListingAt"] = Date.now() - 11 * 60_000;
      await worker.runCycle();
      expect(target.pull.mock.calls[0]).toEqual([]);
    });

    it("stays on the cheap cursor pull while the last full listing is fresh", async () => {
      worker["cursor"] = "c1";
      worker["lastFullListingAt"] = Date.now() - 60_000;
      target.pull.mockResolvedValueOnce({ etagMap: new Map(), deleted: [], nextCursor: "c2" });
      await worker.runCycle();
      expect(target.pull.mock.calls[0]).toEqual(["c1"]);
    });

    it("drops the cursor and queues an immediate follow-up when the cursor pull could not resolve a change", async () => {
      worker["cursor"] = "c1";
      worker["lastFullListingAt"] = Date.now();
      target.pull.mockResolvedValueOnce({
        etagMap: new Map(),
        deleted: [],
        nextCursor: "c2",
        needsFullListing: true,
      });

      await worker.runCycle();

      expect(worker["cursor"]).toBeUndefined();
      expect(worker["pendingSyncRequest"]).toBe(true);
    });

    /**
     * Wait for a cycle to actually be in flight under fake timers.
     *
     * `advanceTimersByTimeAsync(0)` flushes the microtasks that are queued at
     * that moment — but the way into the first pull runs real async work
     * (resetStuckOperations, state lookups), and on a loaded CI runner that
     * takes more than one flush. Asserting right after the single flush is a
     * race that only shows up on the slowest machine in the matrix: it cost
     * the Windows job of the v0.4.0 and v0.6.0 release builds. Waiting for the
     * condition costs nothing when it is already true.
     */
    const flushUntil = async (cond: () => boolean, tries = 100) => {
      for (let i = 0; i < tries && !cond(); i++) await vi.advanceTimersByTimeAsync(1);
    };

    it("watchdog warns on a stuck cycle and abandons it after the inactivity ceiling — but starts no second cycle beside it while its request is open", async () => {
      vi.useFakeTimers();
      try {
        let pullCalls = 0;
        let answer!: () => void;
        // A request the platform does not answer for a long time: the first pull hangs until released.
        target.pull = vi.fn(() => {
          pullCalls++;
          if (pullCalls === 1) return new Promise((resolve) => { answer = () => resolve({ files: [], deletedPaths: [], cursor: undefined } as never); });
          return Promise.resolve({ files: [], deletedPaths: [], cursor: undefined } as never);
        });
        const statuses: Array<{ s: string; e?: string; r?: string }> = [];
        worker.onStatusChange = (s, e, r) => statuses.push({ s, e, r });
        worker["isRunning"] = false; // start() guards on an already-running worker
        worker.start();
        await flushUntil(() => worker["isSyncing"] === true); // resetStuckOperations -> first cycle
        expect(pullCalls).toBe(1);

        // 10 min of inactivity: warn, but do not abandon yet.
        await vi.advanceTimersByTimeAsync(10 * 60_000);
        // "Appears stuck, will be abandoned if it stays unresponsive" is a
        // warning about a possible problem, so it reports as `retrying`.
        expect(statuses.some((x) => x.s === "retrying" && /stuck/i.test(x.e ?? ""))).toBe(true);
        expect(statuses.some((x) => x.s === "error")).toBe(false);

        // 15 min: the cycle is written off — and while its request is still open,
        // no second cycle goes to the provider beside it (its late answer would
        // land over what the second one uploaded).
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(statuses.some((x) => x.s === "retrying" && /abandoned/i.test(x.e ?? ""))).toBe(true);
        // Said as stuck (`sync.stuck`), with no time of a next attempt: there is none until the step ends.
        expect(statuses.at(-1)).toMatchObject({ s: "retrying", r: "stuck" });
        expect(worker["cursor"]).toBeUndefined();
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(pullCalls, "no second cycle beside the open request").toBe(1);

        // The provider answers at last: the abandoned cycle ends, and only then the next one runs.
        answer();
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(pullCalls, "the worker runs again once the abandoned cycle has ended").toBeGreaterThanOrEqual(2);
        // The notice goes once the next cycle runs.
        const afterStuck = statuses.slice(statuses.findIndex((x) => x.r === "stuck") + 1);
        expect(afterStuck.some((x) => x.s === "syncing"), "the next cycle is said").toBe(true);
        // THE DEFECT: the abandoned cycle, ending at last, said its own status over the notice of a stuck sync.
        expect(afterStuck[0]?.s, "the abandoned cycle says nothing more: the next cycle is the first word after the notice").toBe("syncing");
        expect(statuses.at(-1)?.r, "and the notice is gone").not.toBe("stuck");
        worker.stop();
      } finally {
        vi.useRealTimers();
      }
    }, 30_000);

    it("does not count the time the process was suspended as a stuck cycle", async () => {
      /**
       * A phone in a pocket runs no timers. Measured on the wall clock alone,
       * twenty minutes of suspension look exactly like twenty minutes of a
       * request nobody answered — so the first tick after waking abandoned a
       * healthy cycle and raised a red triangle (device report 2026-08-15,
       * point 8). The gap between two ticks says how long we were not running.
       */
      vi.useFakeTimers();
      try {
        target.pull = vi.fn(() => new Promise(() => {}));
        const statuses: Array<{ s: string; e?: string }> = [];
        worker.onStatusChange = (s, e) => statuses.push({ s, e });
        worker["isRunning"] = false;
        worker.start();
        await flushUntil(() => worker["isSyncing"] === true);

        // Suspended: the clock moves, no timer fires.
        vi.setSystemTime(Date.now() + 20 * 60_000);
        // Waking up runs the tick that was due.
        await vi.advanceTimersByTimeAsync(60_000);

        expect(statuses.some((x) => /stuck|abandoned/i.test(x.e ?? ""))).toBe(false);
        expect(worker["isSyncing"]).toBe(true);
        worker.stop();
      } finally {
        vi.useRealTimers();
      }
    }, 30_000);

    it("cycle ACTIVITY resets the watchdog idle clock — a slow but alive cycle is never abandoned", async () => {
      // The watchdog measures INACTIVITY, not total duration: a long first
      // sync bumps activity on every per-file step (guardPullStep /
      // emitProgress), so 25 min of wall clock with steady progress must
      // neither warn nor abandon. (Simulated via noteCycleActivity — mixing
      // fake timers with real crypto digests inside a full runCycle races
      // the virtual clock against real async work and flakes under load.)
      vi.useFakeTimers();
      try {
        target.pull = vi.fn(() => new Promise(() => {})); // the cycle "runs" the whole test
        const statuses: Array<{ s: string; e?: string }> = [];
        worker.onStatusChange = (s, e) => statuses.push({ s, e });
        worker["isRunning"] = false;
        worker.start();
        await flushUntil(() => worker["isSyncing"] === true);
        expect(worker["isSyncing"]).toBe(true);

        for (let i = 0; i < 5; i++) {
          await vi.advanceTimersByTimeAsync(5 * 60_000);
          worker["noteCycleActivity"](); // per-file progress, every 5 virtual minutes
        }

        // 25 min total, but idle never reached the 10-min warn threshold.
        expect(statuses.some((x) => /stuck|abandoned/i.test(x.e ?? ""))).toBe(false);
        expect(worker["isSyncing"]).toBe(true);
        worker.stop();
      } finally {
        vi.useRealTimers();
      }
    }, 30_000);
  });
});

async function sha(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const buf = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
