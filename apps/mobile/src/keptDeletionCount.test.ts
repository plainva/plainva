import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { phoneSqlite, type PhonePlatform } from "../../../packages/core/test/helpers/phoneSqlitePlugin";

vi.mock("@capacitor-community/sqlite", async () => (await import("../../../packages/core/test/helpers/phoneSqlitePlugin")).phoneSqlite.module);

const { CapacitorSqliteAdapter } = await import("./adapters/CapacitorSqliteAdapter");
const { resetDatabasesForTests } = await import("./adapters/sqliteConnections");
const { initializeSchema, PimCacheRepository } = await import("@plainva/core");
const { KEPT_DELETION_TICK_MS, __resetTaskDeletionsForTest, __setTaskDeletionSessionStartForTest, keepCountingKeptDeletion, keptDeletionSession, whileNoKeptDeletionCounts } =
  await import("@plainva/ui");

/** The shipped phone adapter, its turns over one connection; stood in for is the native side only (`phoneSqlitePlugin.ts`). */
const ADAPTERS = (["android", "ios"] as PhonePlatform[]).map(
  (platform) =>
    [
      `phone, ${platform}`,
      async () => {
        phoneSqlite.reset(platform);
        resetDatabasesForTests();
        const adapter = new CapacitorSqliteAdapter("plainva-index");
        await adapter.initialize();
        return adapter;
      },
    ] as const
);

/**
 * The count of a kept deletion's wait (`aufgaben-loeschung-nachzug-2`) is a
 * new writer of the task's state row, and a reconcile replaces that row
 * whole. Neither may lose what the other wrote: a count between a
 * reconcile's read and its write loses none of the reconcile's fields (its
 * etag, its own write, the mark itself), and a reconcile turns no count back.
 */
/** Lets what is on its way cross the bridge (real `setImmediate`; only the timers are faked). */
const hops = async (n: number) => {
  for (let i = 0; i < n; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};
const NOW = Date.parse("2026-12-24T12:00:00Z");

async function scene(adapter: import("@plainva/core").IDatabaseAdapter) {
  await initializeSchema(adapter);
  const cache = new PimCacheRepository(adapter);
  await cache.upsertAccount({ id: "a1", provider: "google", label: "W", config: {}, enabled: true });
  const mark = { on: NOW - 3600_000, note: "Aufgaben/Deleted.md", listed: { etag: '"u2"', title: "Deleted", due: null, completed: false }, waited: 60_000, seen: NOW - 10_000 };
  await cache.upsertTaskState({ accountId: "a1", listId: "l1", uid: "u2", notePath: "Aufgaben/Deleted.md", remoteEtag: null, baseFields: { title: "Deleted", due: null, completed: false, confirmedDeletion: mark } as never });
  const row = async () => (await cache.getTaskStates("a1", "l1"))[0]!;
  return { cache, mark, row };
}

/** The adapter with a step run once, right before the count's write reaches it. */
function beforeTheCountWrites(adapter: import("@plainva/core").IDatabaseAdapter, step: () => Promise<void>) {
  let pending: (() => Promise<void>) | null = step;
  return new Proxy(adapter, {
    get(target, prop, receiver) {
      if (prop === "execute") {
        return async (sql: string, params?: unknown[]) => {
          if (pending && sql.startsWith("UPDATE pim_task_state SET base_fields")) {
            const run = pending;
            pending = null;
            await run();
          }
          return target.execute(sql, params);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe.each(ADAPTERS)("the count of a kept deletion and a reconcile at one row (%s)", (_name, openAdapter) => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    vi.setSystemTime(NOW);
    __setTaskDeletionSessionStartForTest(NOW - 20_000);
  });
  afterEach(() => {
    __resetTaskDeletionsForTest();
    __setTaskDeletionSessionStartForTest(null);
    vi.useRealTimers();
  });

  it("a reconcile's write between the count's read and its write: the count writes nothing", async () => {
    const adapter = await openAdapter();
    const { cache, mark } = await scene(adapter);
    const reconciled = { title: "Deleted", due: null, completed: false, pushedAs: { etag: '"e9"', title: "Deleted", due: null, completed: false }, confirmedDeletion: { ...mark, waited: 70_000, seen: NOW } };
    const racing = new PimCacheRepository(
      beforeTheCountWrites(adapter, () =>
        cache.upsertTaskState({ accountId: "a1", listId: "l1", uid: "u2", notePath: "Aufgaben/Deleted.md", remoteEtag: '"e9"', baseFields: reconciled as never })
      )
    );
    expect(await racing.advanceKeptDeletionWait("a1", "l1", "u2", { waited: mark.waited, seen: mark.seen }, { waited: 80_000, seen: NOW })).toBe(false);
    const st = (await cache.getTaskStates("a1", "l1"))[0]!;
    expect(st.remoteEtag).toBe('"e9"');
    expect(st.baseFields).toEqual(reconciled);
  });

  it("a count while a reconcile runs is skipped, and the reconcile turns no count back", async () => {
    const adapter = await openAdapter();
    const { cache, row } = await scene(adapter);
    keepCountingKeptDeletion({ cache, accountId: "a1", listId: "l1", uid: "u2", on: NOW - 3600_000, session: keptDeletionSession() });
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_TICK_MS);
    // The count crosses the bridge; a reconcile asked for now starts after it.
    await whileNoKeptDeletionCounts(async () => {});
    const before = (await row()).baseFields!.confirmedDeletion!.waited!;
    expect(before).toBeGreaterThan(60_000);
    await whileNoKeptDeletionCounts(async () => {
      const read = await row();
      // Ticks fall due while the reconcile works: none of them writes.
      await vi.advanceTimersByTimeAsync(3 * KEPT_DELETION_TICK_MS);
      await hops(40); // a count that ran would have written by now
      expect((await row()).baseFields!.confirmedDeletion!.waited).toBe(before);
      await cache.upsertTaskState({ ...read, remoteEtag: '"e9"' });
    });
    const after = await row();
    expect(after.remoteEtag).toBe('"e9"');
    expect(after.baseFields!.confirmedDeletion!.waited).toBe(before);
    // The next tick counts on from what the reconcile left, the time it ran included.
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_TICK_MS);
    await whileNoKeptDeletionCounts(async () => {});
    expect((await row()).baseFields!.confirmedDeletion!.waited).toBe(before + 4 * KEPT_DELETION_TICK_MS);
  });

  it("a reconcile asked for while a count runs starts after it", async () => {
    const adapter = await openAdapter();
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reads = 0;
    const slow = new Proxy(adapter, {
      get(target, prop, receiver) {
        if (prop === "query") {
          return async (sql: string, params?: unknown[]) => {
            if (sql.includes("FROM pim_task_state WHERE account_id = ? AND list_id = ?") && reads++ === 0) await held;
            return target.query(sql, params);
          };
        }
        const value = Reflect.get(target, prop, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const { row } = await scene(adapter);
    const counting = new PimCacheRepository(slow);
    keepCountingKeptDeletion({ cache: counting, accountId: "a1", listId: "l1", uid: "u2", on: NOW - 3600_000, session: keptDeletionSession() });
    await vi.advanceTimersByTimeAsync(KEPT_DELETION_TICK_MS);
    let ran = false;
    const reconcile = whileNoKeptDeletionCounts(async () => { ran = true; });
    await Promise.resolve();
    expect(ran).toBe(false);
    release();
    await reconcile;
    expect(ran).toBe(true);
    expect((await row()).baseFields!.confirmedDeletion!.waited).toBeGreaterThan(60_000);
  });
});
