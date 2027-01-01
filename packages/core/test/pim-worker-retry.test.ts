import { beforeEach, describe, expect, it, vi } from "vitest";
import { PIM_HOLD_BACK_MAX_MS, PIM_REFUSED_RETRY_MS, PIM_RESUME_GAP_INTERVALS, PIM_RETRY_CAP_MS, PimWorker, pimRetryDelayMs, type PimCycleInfo } from "../src/pim/PimWorker.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter, SqlStatements } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IPimTarget, PimEvent } from "../src/pim/types.ts";
import { classifySyncError, isLocalStoreBusy, isSignInFailure } from "../src/sync/errorKind.ts";
import { SIGN_IN_UNREADABLE, SIGN_IN_UNREADABLE_AFTER, SignInLookupError, signInVerdict } from "../src/sync/signInVerdict.ts";

/**
 * Who is asked again, and when (decision E7, plan Befunde 2026-10-06, K1).
 *
 * Before: everything `classifySyncError` did not recognise as temporary parked
 * the account until someone pressed "refresh" — a locked local database, a 403
 * on ONE calendar, a 404. Now only a failed sign-in parks; the rest is retried
 * by the timer with a growing pause, and a calendar's failure is that
 * calendar's.
 */

const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return ((this.db.prepare(sql).all(...(params as never[])) as T[])[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (tx: SqlStatements) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

const T0 = Date.parse("2026-10-06T08:00:00Z");
const MIN = 60_000;
const INTERVAL = 2 * MIN;

const notUnderTest = async () => {
  throw new Error("not under test");
};

function ev(uid: string, calendarId: string): PimEvent {
  const ts = T0 + 3600_000;
  return { uid, calendarId, title: uid, start: { ts }, end: { ts: ts + 3600_000 }, allDay: false };
}

interface Knobs {
  listError?: Error | null;
  /** Per calendar id: the error its pull throws, while set. */
  pullError: Record<string, Error | undefined>;
  events: PimEvent[];
}

function target(knobs: Knobs) {
  const listCalendars = vi.fn(async () => {
    if (knobs.listError) throw knobs.listError;
    return [
      { id: "cal1", name: "Team" },
      { id: "cal2", name: "Private" },
    ];
  });
  const pullEvents = vi.fn(async (calendarId: string) => {
    const error = knobs.pullError[calendarId];
    if (error) throw error;
    return { events: knobs.events.filter((e) => e.calendarId === calendarId) };
  });
  const t: IPimTarget = {
    provider: "caldav",
    listCalendars,
    pullEvents,
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    createEvent: notUnderTest,
    updateEvent: notUnderTest,
    deleteEvent: notUnderTest,
    createTask: notUnderTest,
    updateTask: notUnderTest,
    deleteTask: notUnderTest,
  };
  return { t, listCalendars, pullEvents };
}

const pullsOf = (fn: ReturnType<typeof vi.fn>, calId: string) => fn.mock.calls.filter((c) => c[0] === calId).length;

describe("PimWorker: who is asked again (E7)", () => {
  let cache: PimCacheRepository;
  let clock: number;
  let cycles: PimCycleInfo[];
  let statuses: Array<[string, string | undefined]>;
  let knobs: Knobs;

  beforeEach(async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    await initializeSchema(db);
    cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "Work", config: {}, enabled: true });
    clock = T0;
    cycles = [];
    statuses = [];
    knobs = { pullError: {}, events: [ev("e1", "cal1"), ev("e2", "cal2")] };
  });

  function workerFor(t: IPimTarget): PimWorker {
    return new PimWorker({
      cache,
      buildTarget: async () => t,
      now: () => clock,
      intervalMs: INTERVAL,
      onCycle: (info) => cycles.push(info),
      onStatusChange: (s, m) => statuses.push([s, m]),
    });
  }
  /** What the interval timer does, one interval later. */
  async function tick(worker: PimWorker): Promise<void> {
    clock += INTERVAL;
    await (worker as unknown as { runCycle(cause: string): Promise<void> }).runCycle("timer");
  }
  const shown = async () => (await cache.listEvents(0, T0 + 365 * 86400_000)).map((e) => e.uid).sort();

  it("a locked database while writing does not park the account, and nothing is lost", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    await worker.triggerImmediate();
    expect(await shown()).toEqual(["e1", "e2"]);

    const replace = vi.spyOn(cache, "replaceEventWindow").mockRejectedValueOnce(new Error("database is locked"));
    await tick(worker);

    const st = await cache.getScopeState("a1", "account");
    expect(st?.lastError).toContain("database is locked");
    expect(st?.lastErrorKind).toBe("transient");
    // The old events are still there — the replace that failed changed nothing.
    expect(await shown()).toEqual(["e1", "e2"]);
    expect(cycles.at(-1)).toMatchObject({ hadError: true, accounts: [{ provider: "caldav", error: expect.stringContaining("database is locked") }] });

    // The very next tick asks again, on its own, and gets through.
    replace.mockRestore();
    const before = listCalendars.mock.calls.length;
    await tick(worker);
    expect(listCalendars.mock.calls.length).toBe(before + 1);
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBeNull();
    expect(statuses.at(-1)).toEqual(["idle", undefined]);
  });

  it("a lock error does not park even when its text looks like an answer", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    // A store error whose wording would classify as fatal anywhere else.
    vi.spyOn(cache, "replaceCalendars").mockRejectedValueOnce(new Error("constraint failed (code 401)"));
    await worker.triggerImmediate();
    expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("transient");
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(2);
  });

  it("a 403 on one calendar costs that calendar only: the others sync, its events stay, the account is not parked", async () => {
    const { t, listCalendars, pullEvents } = target(knobs);
    const worker = workerFor(t);
    await worker.triggerImmediate();
    const firstSync = (await cache.getScopeState("a1", "events:cal1"))?.lastSyncTs;

    knobs.pullError.cal1 = Object.assign(new Error("google api 403 forbidden for https://www.googleapis.com/calendar/v3/calendars/cal1/events"), { status: 403 });
    knobs.events = [ev("e1", "cal1"), ev("e2-new", "cal2")];
    await tick(worker);

    // cal2 moved on, cal1 kept what the cache held.
    expect(await shown()).toEqual(["e1", "e2-new"]);
    // The account itself got through: no verdict, so nothing parks it.
    const account = await cache.getScopeState("a1", "account");
    expect(account?.lastErrorKind).toBeNull();
    expect(account?.lastError).toContain("403");
    // The calendar says why, and since when it has been showing old data.
    expect(await cache.listSyncProblems()).toEqual([
      expect.objectContaining({ accountId: "a1", calendarId: "cal1", calendarName: "Team", since: firstSync, signIn: false, error: expect.stringContaining("403") }),
    ]);
    expect(statuses.at(-1)?.[0]).toBe("error");
    expect(cycles.at(-1)).toMatchObject({ accounts: [{ provider: "caldav", events: 1, calendarErrors: 1 }] });

    // Tick after tick the account is asked and cal2 is pulled…
    const lists = listCalendars.mock.calls.length;
    const cal2 = pullsOf(pullEvents, "cal2");
    await tick(worker);
    await tick(worker);
    expect(listCalendars.mock.calls.length).toBe(lists + 2);
    expect(pullsOf(pullEvents, "cal2")).toBe(cal2 + 2);

    // …and once the calendar answers again, its line is gone.
    knobs.pullError.cal1 = undefined;
    await worker.triggerImmediate();
    expect(await cache.listSyncProblems()).toEqual([]);
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBeNull();
  });

  it("a failing calendar is retried with a growing pause, the calendars beside it every cycle", async () => {
    const { t, pullEvents } = target(knobs);
    const worker = workerFor(t);
    knobs.pullError.cal1 = new Error("caldav report 404");
    await worker.triggerImmediate(); // failure 1
    const asked: number[] = [];
    for (let n = 1; n <= 7; n++) {
      const before = pullsOf(pullEvents, "cal1");
      await tick(worker);
      if (pullsOf(pullEvents, "cal1") > before) asked.push(n);
    }
    // One interval, then two, then four.
    expect(asked).toEqual([1, 3, 7]);
    expect(pullsOf(pullEvents, "cal2")).toBe(8);
    // While it waits, the cycle keeps saying that something is wrong.
    expect(cycles.every((c) => c.hadError)).toBe(true);
  });

  it("an account that failed is retried on its own, with a growing pause", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("caldav propfind 500");
    await worker.triggerImmediate(); // failure 1
    expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("transient");

    const asked: number[] = [];
    for (let n = 1; n <= 7; n++) {
      const before = listCalendars.mock.calls.length;
      await tick(worker);
      if (listCalendars.mock.calls.length > before) asked.push(n);
    }
    expect(asked).toEqual([1, 3, 7]);
    // A cycle that leaves the account alone still says what is wrong with it.
    expect(statuses.at(-1)).toEqual(["error", "Work: caldav propfind 500"]);
    expect(cycles.at(-2)).toMatchObject({ hadError: true, accounts: [{ skipped: "waiting", error: "caldav propfind 500" }] });

    // The person asking is always asked for.
    const before = listCalendars.mock.calls.length;
    await worker.triggerImmediate();
    expect(listCalendars.mock.calls.length).toBe(before + 1);

    // And once it answers, the count starts over: the next tick asks again.
    knobs.listError = null;
    await worker.triggerImmediate();
    expect(statuses.at(-1)).toEqual(["idle", undefined]);
    knobs.listError = new Error("caldav propfind 500");
    await tick(worker); // failure 1 of a new run
    const afterReset = listCalendars.mock.calls.length;
    await tick(worker);
    expect(listCalendars.mock.calls.length).toBe(afterReset + 1);
  });

  it("an answer that is not about the sign-in does not park either (404 on the listing)", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = Object.assign(new Error("graph list calendars: 404 Not Found"), { status: 404 });
    await worker.triggerImmediate();
    expect((await cache.getScopeState("a1", "account"))?.lastErrorKind).toBe("fatal");
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(2);
  });

  // Review of `anmelde-urteil`, H1: a refusal is asked again on its own only
  // after an hour, after six, then once a day; a doubling pause asked it 52
  // times a day. The plan is stored, so a restart does not ask it either.
  it("a refused sign-in is asked again after an hour, after six, then once a day", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    const askedAt: number[] = [0];
    for (let n = 1; n <= 16 * 30; n++) {
      const before = listCalendars.mock.calls.length;
      await tick(worker);
      if (listCalendars.mock.calls.length > before) askedAt.push(n * 2);
    }
    expect(askedAt).toEqual([0, PIM_REFUSED_RETRY_MS[0] / MIN, (PIM_REFUSED_RETRY_MS[0] + PIM_REFUSED_RETRY_MS[1]) / MIN]);
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 3, next: clock - (16 * 30 * INTERVAL - (PIM_REFUSED_RETRY_MS[0] + PIM_REFUSED_RETRY_MS[1])) + PIM_REFUSED_RETRY_MS[2] });
    // In between it is not asked, and says so.
    await tick(worker);
    expect(cycles.at(-1)).toMatchObject({ hadError: true, accounts: [{ skipped: "parked" }] });
    expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
    // Someone asking is asked at once, plan or not, and the plan stays.
    const plan = await cache.signInPlan("a1");
    const before = listCalendars.mock.calls.length;
    await worker.triggerImmediate();
    expect(listCalendars).toHaveBeenCalledTimes(before + 1);
    expect(await cache.signInPlan("a1")).toEqual(plan);
  });

  it("an automatic trigger never asks an account resting on its plan, and holds nothing back", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    expect(listCalendars).toHaveBeenCalledTimes(1);
    // Thirty screens opened (or device changes) within the hour: not one request.
    for (let n = 0; n < 30; n++) {
      clock += 2 * MIN - 1;
      await worker.triggerImmediate({ automatic: true });
      expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
    }
    expect(listCalendars).toHaveBeenCalledTimes(1);
    expect(cycles.at(-1)).toMatchObject({ cause: "automatic", accounts: [{ skipped: "parked" }] });
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 1 });
    // Its plan still asks it when due, and a hand still asks it at once.
    clock = T0 + PIM_REFUSED_RETRY_MS[0];
    await worker.triggerImmediate({ automatic: true });
    expect(listCalendars).toHaveBeenCalledTimes(2);
    await worker.triggerImmediate();
    expect(listCalendars).toHaveBeenCalledTimes(3);
  });

  it("an automatic trigger asks a healthy account every time, and one waiting out a pause", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    for (let n = 0; n < 30; n++) {
      clock += 2 * MIN - 1;
      await worker.triggerImmediate({ automatic: true });
    }
    expect(listCalendars).toHaveBeenCalledTimes(30);
    expect(await shown()).toEqual(["e1", "e2"]);
    // A 503 is a pause, not a refusal: the automatic trigger asks it like a hand would.
    knobs.listError = Object.assign(new Error("caldav propfind 503"), { status: 503 });
    await worker.triggerImmediate({ automatic: true });
    knobs.listError = null;
    await worker.triggerImmediate({ automatic: true });
    expect(listCalendars).toHaveBeenCalledTimes(32);
    expect(await cache.listSyncProblems()).toEqual([]);
  });

  // Second review, H-K20: a plan the app did not write (a damaged row) is no plan.
  it("a damaged plan is no plan: asked once, then a plan of its own decides", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    const db = (cache as unknown as { db: { execute(sql: string, params: unknown[]): Promise<void> } }).db;
    for (const cursor of ['{"refusals":"1","next":null}', '{"refusals":1}', '{"next":1}', '{"refusals":1,"next":"later"}', "not json"]) {
      await db.execute(`UPDATE pim_state SET cursor = ? WHERE account_id = ? AND scope = ?`, [cursor, "a1", "signin-plan"]);
      expect(await cache.signInPlan("a1"), cursor).toBeNull();
    }
    // A worker of a new run knows only what is stored.
    const restarted = workerFor(t);
    const before = listCalendars.mock.calls.length;
    for (let n = 0; n < 25; n++) await tick(restarted);
    expect(listCalendars.mock.calls.length - before).toBe(1);
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 1, next: expect.any(Number) });
  });

  // Second review, follow-up 1: a plan that cannot be written (disk full, a
  // database open read-only) still holds for as long as the worker runs.
  it("a plan that cannot be stored is kept in memory", async () => {
    const { t, listCalendars } = target(knobs);
    vi.spyOn(cache, "setSignInPlan").mockRejectedValue(new Error("database or disk is full"));
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    for (let n = 0; n < 24 * 30; n++) await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(3);
  });

  it("a success forgets the plan in memory too: the next refusal starts a plan of its own", async () => {
    const { t } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    knobs.listError = null;
    clock += MIN;
    await worker.triggerImmediate();
    expect(await cache.signInPlan("a1")).toBeNull();
    knobs.listError = new Error("invalid_grant");
    clock += MIN;
    await worker.triggerImmediate();
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 1, next: clock + PIM_REFUSED_RETRY_MS[0] });
  });

  // Second review, follow-up 3: a clock set back does not stretch the wait
  // past the plan's own step.
  it("a clock set back waits no longer than the plan's step", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    clock -= 2 * 24 * 60 * MIN;
    let asked = -1;
    for (let n = 1; n <= 40; n++) {
      await tick(worker);
      if (listCalendars.mock.calls.length > 1) {
        asked = n * 2;
        break;
      }
    }
    expect(asked).toBeGreaterThan(0);
    expect(asked).toBeLessThanOrEqual(PIM_REFUSED_RETRY_MS[0] / MIN + 2);
  });

  it("a start does not reset the plan of a refused sign-in, and a success drops it", async () => {
    const { t, listCalendars } = target(knobs);
    knobs.listError = new Error("invalid_grant");
    await workerFor(t).triggerImmediate();
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 1 });
    clock += 10 * MIN;
    const restarted = workerFor(t);
    restarted.start();
    try {
      await vi.waitFor(() => expect(cycles).toHaveLength(2));
      expect(listCalendars).toHaveBeenCalledTimes(1);
      expect(cycles[1]).toMatchObject({ cause: "start", accounts: [{ skipped: "parked" }] });
      // Not asked, so not held back: the refusal is the provider's answer.
      expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
    } finally {
      restarted.stop();
    }
    knobs.listError = null;
    await workerFor(t).triggerImmediate();
    expect(await cache.signInPlan("a1")).toBeNull();
  });

  it("a new sign-in is asked at once, and its refusal starts the plan over", async () => {
    const { t, listCalendars } = target(knobs);
    let revision = "r1";
    const worker = new PimWorker({ cache, buildTarget: async () => t, now: () => clock, intervalMs: INTERVAL, accountAuthRevision: async () => revision });
    knobs.listError = new Error("invalid_grant");
    await worker.triggerImmediate();
    clock += 2 * PIM_REFUSED_RETRY_MS[0];
    await tick(worker);
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 2, revision: "r1" });
    revision = "r2";
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(3);
    expect(await cache.signInPlan("a1")).toMatchObject({ refusals: 1, revision: "r2" });
  });

  it("a revoked sign-in is said at once, on the first attempt", async () => {
    const { t } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("Drive token refresh failed: 400 Bad Request — invalid_grant: Token has been expired or revoked.");
    await worker.triggerImmediate();
    expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
    expect(statuses.at(-1)?.[0]).toBe("error");
    expect(cycles.at(-1)?.accounts?.[0]?.signIn).toEqual({ verdict: "rejected", reason: "invalid_grant" });
  });

  it("a sign-in that could not be looked up neither parks nor reads as a sign-in problem", async () => {
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new SignInLookupError(new Error("secure store read failed"));
    await worker.triggerImmediate();
    // One failed lookup is a moment: nothing is written, nothing is shown.
    expect(await cache.getScopeState("a1", "account")).toBeNull();
    expect(await cache.listSyncProblems()).toEqual([]);
    // Said in the diagnostics as what it was.
    expect(cycles.at(-1)?.accounts?.[0]?.signIn).toEqual({ verdict: "transient", reason: "lookup" });
    // The keychain answers again: the very next tick heals the account.
    knobs.listError = null;
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(2);
    expect((await cache.getScopeState("a1", "account"))?.lastError ?? null).toBeNull();
  });

  // Coordination 2026-12-18: a lookup that fails for good must not leave the
  // account silent forever, and a few dropouts must not alarm anybody.
  describe("a sign-in that cannot be read for a long time", () => {
    /** One attempt after the longest pause, so the account is surely asked. */
    async function later(worker: PimWorker): Promise<void> {
      clock += PIM_RETRY_CAP_MS;
      await (worker as unknown as { runCycle(cause: string): Promise<void> }).runCycle("timer");
    }

    it("three failed lookups in a row say nothing", async () => {
      const { t, listCalendars } = target(knobs);
      const worker = workerFor(t);
      knobs.listError = new SignInLookupError(new Error("secure store read failed"));
      await worker.triggerImmediate();
      await later(worker);
      await later(worker);
      expect(listCalendars).toHaveBeenCalledTimes(3);
      expect(await cache.listSyncProblems()).toEqual([]);
    });

    it("many failed lookups within minutes say nothing", async () => {
      const { t, listCalendars } = target(knobs);
      const worker = workerFor(t);
      knobs.listError = new SignInLookupError(new Error("secure store read failed"));
      for (let i = 0; i < SIGN_IN_UNREADABLE_AFTER.failures + 2; i++) {
        clock += 60_000;
        await worker.triggerImmediate();
      }
      expect(listCalendars).toHaveBeenCalledTimes(SIGN_IN_UNREADABLE_AFTER.failures + 2);
      expect(await cache.listSyncProblems()).toEqual([]);
    });

    it("a lookup that keeps failing is said as unreadable, never as expired, and heals by itself", async () => {
      const { t } = target(knobs);
      const worker = workerFor(t);
      knobs.listError = new SignInLookupError(new Error("secure store read failed"));
      await worker.triggerImmediate();
      for (let i = 1; i < SIGN_IN_UNREADABLE_AFTER.failures; i++) await later(worker);
      const problems = await cache.listSyncProblems();
      expect(problems).toEqual([expect.objectContaining({ accountId: "a1", signIn: false })]);
      expect(problems[0]!.error).toContain(SIGN_IN_UNREADABLE);
      expect(cycles.at(-1)?.accounts?.[0]?.signIn).toEqual({ verdict: "transient", reason: "unreadable" });
      expect(signInVerdict(problems[0]!.error)).toBe("transient");
      // Still asked, so the day the keychain answers it is gone.
      knobs.listError = null;
      await later(worker);
      expect(await cache.listSyncProblems()).toEqual([]);
    });

    it("a failure past the lookup ends the row", async () => {
      const { t } = target(knobs);
      const worker = workerFor(t);
      const lookup = new SignInLookupError(new Error("secure store read failed"));
      knobs.listError = lookup;
      await worker.triggerImmediate();
      await later(worker);
      knobs.listError = new Error("caldav report 503");
      await later(worker);
      knobs.listError = lookup;
      await later(worker);
      await later(worker);
      expect((await cache.listSyncProblems()).map((p) => p.error).join()).not.toContain(SIGN_IN_UNREADABLE);
    });
  });

  it("the first cycle of a run asks an account the last run parked", async () => {
    await cache.setScopeState("a1", "account", { lastError: "no_stored_sign_in: this account has no stored sign-in", lastErrorKind: "fatal", authRevision: null });
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(1);
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBeNull();
  });

  it("after start, a stored failure is not shown as current until the account was asked", async () => {
    await cache.setScopeState("a1", "account", { lastError: "invalid_grant", lastErrorKind: "fatal", authRevision: null });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const { t } = target(knobs);
    const slow: IPimTarget = { ...t, listCalendars: async () => { await gate; return t.listCalendars(); } };
    const worker = workerFor(slow);
    worker.start();
    try {
      // The cycle is under way and has not answered yet: nothing old is shown.
      expect(await cache.listSyncProblems()).toEqual([]);
      expect((await cache.shownScopeState("a1", "account"))?.lastError).toBeNull();
      // The worker itself still reads what is stored.
      expect((await cache.getScopeState("a1", "account"))?.lastError).toBe("invalid_grant");
      release();
      await vi.waitFor(() => expect(cycles).toHaveLength(1));
      // Asked, and all was well: no failure, and the views heard of it.
      expect(cycles[0]).toMatchObject({ wroteData: true, hadError: false });
      expect(await cache.listSyncProblems()).toEqual([]);
    } finally {
      worker.stop();
    }
  });

  // Review F8: an attempt that hangs must not hide what was stored for good.
  it("a stored failure held back after start is shown again when the attempt hangs past the limit", async () => {
    await cache.setScopeState("a1", "account", { lastError: "caldav PROPFIND 503 for /dav/", lastErrorKind: "transient", authRevision: null });
    const { t } = target(knobs);
    const hanging: IPimTarget = { ...t, listCalendars: () => new Promise(() => {}) };
    let changed = 0;
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const worker = new PimWorker({ cache, buildTarget: async () => hanging, now: () => clock, intervalMs: INTERVAL, onDataChanged: () => changed++ });
    try {
      worker.start();
      expect(await cache.listSyncProblems()).toEqual([]);
      clock += PIM_HOLD_BACK_MAX_MS;
      await vi.advanceTimersByTimeAsync(PIM_HOLD_BACK_MAX_MS);
      expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", error: "caldav PROPFIND 503 for /dav/" })]);
      expect(changed).toBe(1);
    } finally {
      worker.stop();
      vi.useRealTimers();
    }
  });

  it("a failure found after start is shown at once", async () => {
    const { t } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("invalid_grant");
    worker.start();
    try {
      await vi.waitFor(() => expect(cycles).toHaveLength(1));
      expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
      expect((await cache.shownScopeState("a1", "account"))?.lastError).toBe("invalid_grant");
    } finally {
      worker.stop();
    }
  });

  it("back in the front, a stored failure waits for the cycle that asks again", async () => {
    const { t } = target(knobs);
    const worker = workerFor(t);
    knobs.listError = new Error("caldav PROPFIND 503 for /dav/");
    await worker.triggerImmediate();
    expect(await cache.listSyncProblems()).toHaveLength(1);
    knobs.listError = null;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const slow: IPimTarget = { ...t, listCalendars: async () => { await gate; return t.listCalendars(); } };
    (worker as unknown as { opts: { buildTarget: () => Promise<IPimTarget> } }).opts.buildTarget = async () => slow;
    const rechecked = worker.recheck();
    expect(await cache.listSyncProblems()).toEqual([]);
    release();
    await rechecked;
    expect(await cache.listSyncProblems()).toEqual([]);
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBeNull();
  });

  // Coordination 2026-12-18: the desktop has no "back to the front" event, but
  // a laptop waking from sleep is the same moment. The worker reads it from the
  // clock, in both shells: a tick long after the previous one is a return.
  describe("a timer tick long after the previous one (sleep, background)", () => {
    type Ticking = { tick(): Promise<void>; opts: { buildTarget: () => Promise<IPimTarget> } };
    async function startedWithStoredRefusal(error: Error = new Error("caldav PROPFIND 503 for /dav/")) {
      const { t } = target(knobs);
      const worker = workerFor(t);
      knobs.listError = error;
      worker.start();
      await vi.waitFor(() => expect(cycles).toHaveLength(1));
      expect(await cache.listSyncProblems()).toHaveLength(1);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => { release = resolve; });
      (worker as unknown as Ticking).opts.buildTarget = async () => ({ ...t, listCalendars: async () => { await gate; return t.listCalendars(); } });
      return { worker, release: () => release() };
    }

    // Review H1, round 2: a screen opening is no return. What it showed before
    // stays on it while the account is asked.
    it("an automatic trigger holds nothing back while it asks", async () => {
      const { worker, release } = await startedWithStoredRefusal();
      try {
        clock += INTERVAL;
        const asking = worker.triggerImmediate({ automatic: true });
        await vi.waitFor(() => expect((worker as unknown as { running: boolean }).running).toBe(true));
        expect(await cache.listSyncProblems()).toHaveLength(1);
        release();
        await asking;
        expect(cycles.map((c) => c.cause)).toEqual(["start", "automatic"]);
      } finally {
        worker.stop();
      }
    });

    // anker-wanduhr-je-geraet: the shells' mark for the calendar's write-back falls back to waiting at a return, before
    // the cycle that follows it runs; a tick in time and a screen opening are none.
    it("says a return before its cycle runs, and nothing else", async () => {
      const { worker, release } = await startedWithStoredRefusal();
      const said: string[] = [];
      (worker as unknown as { opts: { onResume?: () => void } }).opts.onResume = () => said.push(`resume after ${cycles.length}`);
      try {
        release();
        clock += INTERVAL;
        await (worker as unknown as Ticking).tick();
        await worker.triggerImmediate({ automatic: true });
        expect(said).toEqual([]);
        clock += (PIM_RESUME_GAP_INTERVALS + 1) * INTERVAL;
        await (worker as unknown as Ticking).tick();
        await worker.recheck();
        expect(said).toEqual(["resume after 3", "resume after 4"]);
      } finally {
        worker.stop();
      }
    });

    it("holds stored failures back until the account was asked again, and asks it", async () => {
      const { worker, release } = await startedWithStoredRefusal();
      try {
        clock += (PIM_RESUME_GAP_INTERVALS + 1) * INTERVAL;
        const ticking = (worker as unknown as Ticking).tick();
        await vi.waitFor(() => expect(cycles).toHaveLength(1));
        expect(await cache.listSyncProblems()).toEqual([]);
        expect((await cache.shownScopeState("a1", "account"))?.lastError ?? null).toBeNull();
        release();
        await ticking;
        // Asked again and still failing: now it is current, and shown.
        expect(cycles.map((c) => c.cause)).toEqual(["start", "resumed"]);
        expect(await cache.listSyncProblems()).toHaveLength(1);
      } finally {
        worker.stop();
      }
    });

    // Review H1: a return is no reason to knock on a refused sign-in.
    it("does not ask an account parked on a refused sign-in, and shows its refusal at once", async () => {
      const { worker, release } = await startedWithStoredRefusal(new Error("invalid_grant"));
      try {
        clock += (PIM_RESUME_GAP_INTERVALS + 1) * INTERVAL;
        await (worker as unknown as Ticking).tick();
        expect(cycles.map((c) => c.cause)).toEqual(["start", "resumed"]);
        expect(cycles[1]).toMatchObject({ accounts: [{ skipped: "parked" }] });
        expect(await cache.listSyncProblems()).toEqual([expect.objectContaining({ accountId: "a1", signIn: true })]);
      } finally {
        release();
        worker.stop();
      }
    });

    it("an ordinary tick shows what is stored while it runs", async () => {
      const { worker, release } = await startedWithStoredRefusal();
      try {
        clock += PIM_RESUME_GAP_INTERVALS * INTERVAL;
        const ticking = (worker as unknown as Ticking).tick();
        expect(await cache.listSyncProblems()).toHaveLength(1);
        release();
        await ticking;
        expect(cycles.map((c) => c.cause)).not.toContain("resumed");
      } finally {
        worker.stop();
      }
    });
  });

  it("an account an older build parked on something else is asked again at once", async () => {
    await cache.setScopeState("a1", "account", { lastError: "google api 403 forbidden for https://example.invalid/x", lastErrorKind: "fatal", authRevision: null });
    const { t, listCalendars } = target(knobs);
    const worker = workerFor(t);
    await tick(worker);
    expect(listCalendars).toHaveBeenCalledTimes(1);
    expect((await cache.getScopeState("a1", "account"))?.lastError).toBeNull();
  });

  it("a parked account beside a working one is named instead of passing for fresh", async () => {
    await cache.upsertAccount({ id: "a2", provider: "google", label: "Home", config: {}, enabled: true });
    await cache.setScopeState("a2", "account", { lastError: "invalid_grant", lastErrorKind: "fatal", authRevision: null });
    const { t } = target(knobs);
    const worker = new PimWorker({
      cache,
      buildTarget: async () => t,
      now: () => clock,
      intervalMs: INTERVAL,
      parkedMessage: "sign-in required",
      onCycle: (info) => cycles.push(info),
      onStatusChange: (s, m) => statuses.push([s, m]),
    });
    // The first cycle of a run asks it; parked it is from its second refusal on.
    const refused = new Error("invalid_grant");
    (worker as unknown as { opts: { buildTarget: (a: { id: string }) => Promise<IPimTarget> } }).opts.buildTarget = async (a) =>
      a.id === "a2" ? { ...t, listCalendars: async () => { throw refused; } } : t;
    await tick(worker);
    await tick(worker);
    await tick(worker);
    expect(statuses.at(-1)).toEqual(["error", "Home: sign-in required"]);
    // Accounts in label order: Home (parked), Work (asked, two events read).
    expect(cycles.at(-1)?.accounts).toEqual([
      { provider: "google", events: 0, skipped: "parked" },
      { provider: "caldav", events: 2 },
    ]);
  });
});

describe("the pause between two attempts", () => {
  it("doubles from one interval and stops at the cap", () => {
    expect([1, 2, 3, 4, 5].map((n) => pimRetryDelayMs(n, INTERVAL))).toEqual([2, 4, 8, 16, 30].map((m) => m * MIN));
    expect(pimRetryDelayMs(40, INTERVAL)).toBe(PIM_RETRY_CAP_MS);
    expect(pimRetryDelayMs(0, INTERVAL)).toBe(INTERVAL);
    // An interval longer than the cap never waits longer than itself would.
    expect(pimRetryDelayMs(1, 60 * MIN)).toBe(PIM_RETRY_CAP_MS);
  });
});

describe("what kind of failure it was", () => {
  it("a busy local database is temporary, never an answer", () => {
    for (const text of ["database is locked", "error returned from database: (code: 5) database is locked", "SQLITE_BUSY: database is locked", "database table is locked"]) {
      expect(isLocalStoreBusy(new Error(text))).toBe(true);
      expect(classifySyncError(new Error(text))).toBe("transient");
      expect(isSignInFailure(new Error(text))).toBe(false);
    }
    expect(isLocalStoreBusy(new Error("google api 403"))).toBe(false);
  });

  it("only the sign-in is a sign-in failure", () => {
    const yes = [
      "invalid_grant",
      "caldav propfind 401",
      "google api 401 (UNAUTHENTICATED) for https://www.googleapis.com/calendar/v3/users/me/calendarList",
      "no_stored_sign_in: this account has no stored sign-in",
      "AADSTS700082: The refresh token has expired due to inactivity.",
      "The access token has expired",
    ];
    for (const text of yes) expect(isSignInFailure(new Error(text)), text).toBe(true);
    expect(isSignInFailure(Object.assign(new Error("request failed"), { status: 401 }))).toBe(true);

    const no = [
      "google api 403 forbidden for https://www.googleapis.com/calendar/v3/calendars/x/events",
      "graph list calendars: 404 Not Found",
      "caldav report 503",
      "network timeout",
      // A number in the address of a request that never got an answer.
      "error sending request for url (https://www.googleapis.com/calendar/v3/users/me/calendarList?maxResults=401)",
      "google api 500 for https://www.googleapis.com/calendar/v3/calendars/401/events",
      "something nobody has seen before",
      // The app registration, not the sign-in: a trip to the console, which
      // parking would not make any shorter (finding 2026-12-18).
      "unauthorized_client",
      // A sign-in that could not be looked up is no answer about it.
      "sign_in_lookup_failed: secure store read failed",
    ];
    for (const text of no) expect(isSignInFailure(new Error(text)), text).toBe(false);
  });

  it("the verdict of real provider errors is what it was", () => {
    expect(classifySyncError(new Error("invalid_grant"))).toBe("fatal");
    expect(classifySyncError(new Error("google api 403 forbidden"))).toBe("fatal");
    expect(classifySyncError(new Error("caldav report 503"))).toBe("transient");
    expect(classifySyncError(new Error("something nobody has seen before"))).toBe("fatal");
  });
});
