// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { PimCacheRepository, PimWorker, initializeSchema, type IDatabaseAdapter, type IPimTarget, type PimTask } from "@plainva/core";
import { recordConfirmedTaskDeletions, runTaskSync, type TaskSyncAdapter, type TaskSyncOptions } from "./taskSync";

/**
 * Finding `anmelde-plan-aufgaben-abgleich`: the task reconcile runs at the end
 * of every calendar cycle, also one that ended in a refused sign-in, and built
 * the account's target itself. An account the worker had parked on its plan
 * (1, 6, 24 hours) was signed in again by the reconcile on every cycle - about
 * every two minutes - as long as one task waited to be pushed or one deletion
 * was confirmed. The reconcile now asks no account whose stored verdict is
 * `rejected`: the only one who asks such an account on its own is the worker,
 * by its plan. What waits stays due and goes out once the refusal is over.
 */

class NodeSqliteAdapter implements IDatabaseAdapter {
  private db = new DatabaseSync(":memory:");
  async execute(sql: string, params: unknown[] = []): Promise<void> { this.db.prepare(sql).run(...(params as never[])); }
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> { return this.db.prepare(sql).all(...(params as never[])) as T[]; }
  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> { return ((await this.query<T>(sql, params))[0] ?? null) as T | null; }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> { return fn(this); }
  async initialize(): Promise<void> {}
  async close(): Promise<void> { this.db.close(); }
}

const TASK_DB = `properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Offen
        - value: Erledigt
views:
  - type: table
    name: Tabelle
filters:
  and:
    - file.folder == "Aufgaben"
`;

const MIN = 60_000;
const INTERVAL = 2 * MIN;
const DAY = 24 * 60 * MIN;
const refusal = () => new Error("google token refresh failed: 400 invalid_grant Token has been expired or revoked.");

function fakeVault(initial: Record<string, string>) {
  const files = new Map(Object.entries(initial));
  const adapter: TaskSyncAdapter = {
    readTextFile: async (p) => { const c = files.get(p); if (c === undefined) throw new Error("not found: " + p); return c; },
    writeTextFile: async (p, c) => { files.set(p, c); },
    exists: async (p) => files.has(p),
    createDir: async () => {},
  };
  return { adapter, files };
}

function okTarget(): IPimTarget {
  const boom = async () => { throw new Error("not under test"); };
  return {
    provider: "google", listCalendars: boom, pullEvents: boom, listTaskLists: boom, pullTasks: boom,
    createEvent: boom, updateEvent: boom, deleteEvent: boom, createTask: boom,
    updateTask: vi.fn(async () => ({ etag: '"pushed"' })),
    deleteTask: vi.fn(async () => {}),
  };
}

const task = (uid: string, title: string): PimTask => ({ listId: "l1", uid, title, completed: false, etag: `"${uid}"` });

/** An account with a ticked task waiting to be pushed and a confirmed deletion, both prepared before any request. */
async function setup() {
  const db = new NodeSqliteAdapter();
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
  await cache.replaceTaskLists("a1", [{ id: "l1", name: "Aufgaben" }]);
  await cache.setTaskListSelected("a1", "l1", true);
  await cache.replaceTasks("a1", "l1", [task("u1", "Ticked"), task("u2", "Deleted")]);
  const vault = fakeVault({ "Aufgaben.base": TASK_DB });
  const opts = (buildTarget: TaskSyncOptions["buildTarget"], pendingDeletions: TaskSyncOptions["pendingDeletions"] = []): TaskSyncOptions => ({
    adapter: vault.adapter, cache, buildTarget, taskDbPath: "Aufgaben.base", noteType: "Task",
    allNotePaths: [...vault.files.keys()].filter((p) => p.endsWith(".md")), anchorsByUid: new Map(), pendingDeletions,
  });
  // The notes come from the cache, without a request.
  await runTaskSync(opts(async () => null));
  vault.files.set("Aufgaben/Ticked.md", vault.files.get("Aufgaben/Ticked.md")!.replace("status: Offen", "status: Erledigt"));
  vault.files.delete("Aufgaben/Deleted.md");
  return { cache, vault, opts };
}

type Cycling = { runCycle(cause: string): Promise<void> };

describe("the task reconcile asks no account whose sign-in was refused (anmelde-plan-aufgaben-abgleich)", () => {
  it.each([
    ["in the session", false],
    // `aufgaben-loeschung-ueber-neustart`: the order kept on the device over a restart, no order in memory.
    ["kept on the device", true],
  ])("over 24 hours, the deletion %s: no request from the reconcile, the plan's three from the worker", async (_how, keptOnDevice) => {
    const { cache, opts } = await setup();
    if (keptOnDevice) await recordConfirmedTaskDeletions(cache, [{ uid: "u2", list: "l1", notePath: "Aufgaben/Deleted.md" }]);
    const t0 = Date.parse("2026-12-21T08:00:00Z");
    let clock = t0;
    let source = "";
    const asked = { worker: 0, reconcile: 0 };
    const buildTarget = async () => { asked[source as keyof typeof asked]++; throw refusal(); };
    const worker = new PimWorker({ cache, buildTarget, now: () => clock, intervalMs: INTERVAL }) as unknown as Cycling;
    const order = { uid: "u2", list: "l1" };
    const cycle = async (cause: string) => {
      source = "worker";
      await worker.runCycle(cause);
      // The end of every cycle runs the reconcile, as both shells wire it.
      source = "reconcile";
      await runTaskSync(opts(buildTarget, keptOnDevice ? [] : [order]));
    };
    await cycle("start");
    while (clock - t0 < DAY) {
      clock += INTERVAL;
      await cycle("timer");
    }
    // Before: the reconcile signed in on every cycle, 721 times.
    expect(asked).toEqual({ worker: 3, reconcile: 0 });
    // The order is still due when the plan gets through.
    if (keptOnDevice) expect((await cache.getTaskStates("a1", "l1")).find((r) => r.uid === "u2")?.baseFields?.confirmedDeletion).toBeDefined();
  });

  it("what waits stays due while the refusal stands and goes out exactly once after it", async () => {
    const { cache, opts } = await setup();
    await cache.setScopeState("a1", "account", { lastError: "google token refresh failed: 400 invalid_grant", lastErrorKind: "fatal", lastErrorVerdict: "rejected" });
    const target = okTarget();
    const built = vi.fn(async () => target);
    const resolved: string[] = [];
    const order = { uid: "u2", list: "l1" };
    const run = () => runTaskSync({ ...opts(built, [order]), onDeletionResolved: (_o, outcome) => resolved.push(outcome) });

    const before = await cache.getTaskStates("a1", "l1");
    const res = await run();
    // Not asked, nothing resolved, nothing written to the base: "not this time, next time again".
    expect(built).not.toHaveBeenCalled();
    expect(resolved).toEqual([]);
    expect(res.pushed).toBe(0);
    expect(await cache.getTaskStates("a1", "l1")).toEqual(before);
    expect(await cache.listAccounts()).toHaveLength(1);

    // The worker's plan asked and got through: the verdict is gone.
    await cache.setScopeState("a1", "account", { lastError: null });
    await run();
    expect(target.updateTask).toHaveBeenCalledTimes(1);
    expect(target.deleteTask).toHaveBeenCalledTimes(1);
    expect(resolved).toEqual(["done"]);
    // The next cycle lists the task as pushed and the deleted one no more.
    await cache.replaceTasks("a1", "l1", [{ ...task("u1", "Ticked"), completed: true, etag: "\"pushed\"" }]);
    await run();
    expect(target.updateTask).toHaveBeenCalledTimes(1);
    expect(target.deleteTask).toHaveBeenCalledTimes(1);
  });

  it("an account with a failure that may pass is still asked by the reconcile, as before", async () => {
    const { cache, opts } = await setup();
    await cache.setScopeState("a1", "account", { lastError: "Failed to fetch", lastErrorKind: null, lastErrorVerdict: "transient" });
    const target = okTarget();
    await runTaskSync(opts(async () => target));
    expect(target.updateTask).toHaveBeenCalledTimes(1);
  });
});
