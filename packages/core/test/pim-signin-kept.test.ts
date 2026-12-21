import { describe, expect, it, vi } from "vitest";
import { PIM_RESUME_GAP_INTERVALS, PimWorker, TRIGGER_COALESCE_MS, type PimCycleInfo } from "../src/pim/PimWorker.ts";
import { PimCacheRepository, keptSignInRefused } from "../src/pim/PimCacheRepository.ts";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";
import type { IPimTarget } from "../src/pim/types.ts";
import { judgeSignIn } from "../src/sync/signInVerdict.ts";

/**
 * `anmelde-urteil-speichern` (review of `anmelde-urteil`, round 3): the
 * verdict a run gives a failure is kept with it and read in the next cycle,
 * instead of judging the kept text again (B-1) — the kept text is cut and has
 * lost the HTTP status. With it B-2 (a trigger between the read of the flags
 * and the decision whom to skip), F-B (a damaged plan) and the tests the
 * mutants N10–N13 and N27 found missing. Invented data only.
 */

const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  constructor(public db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return ((await this.query<T>(sql, params))[0] ?? null) as T | null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {}
}

const boom = async () => {
  throw new Error("not under test");
};

function target(over: Partial<IPimTarget> = {}): IPimTarget {
  return {
    provider: "caldav",
    listCalendars: async () => [{ id: "cal1", name: "Privat" }],
    pullEvents: async () => ({ events: [] }),
    listTaskLists: async () => [],
    pullTasks: async () => ({ tasks: [] }),
    createEvent: boom,
    updateEvent: boom,
    deleteEvent: boom,
    createTask: boom,
    updateTask: boom,
    deleteTask: boom,
    ...over,
  };
}

async function freshCache(...ids: string[]): Promise<{ cache: PimCacheRepository; db: NodeSqliteAdapter }> {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  for (const id of ids.length ? ids : ["a1"]) await cache.upsertAccount({ id, provider: "caldav", label: id, config: {}, enabled: true });
  return { cache, db };
}

const v8Excerpt = (word: string) => { try { JSON.parse(word); } catch (e) { return (e as Error).message; } return ""; };

/** Every form an account failure takes: a status with a neutral sentence, a sentence without a status, a cut parse excerpt. */
function failureForms(): Array<{ name: string; error: unknown }> {
  const words = ["invalid_grant", "unauthorized", "401", "token revoked", "request failed", "try again later", "AADSTS700082 refresh token expired", "smtp 535 authentication failed", "smtp 454 temporary", "invalid_client"];
  const forms: Array<{ name: string; error: unknown }> = [];
  for (const status of [undefined, 401, 403, 429, 503]) {
    for (const word of words) {
      const plain = new Error(word);
      if (status !== undefined) Object.assign(plain, { status });
      forms.push({ name: `${status ?? "-"} ${word}`, error: plain });
      // Only in the excerpt of a parse failure: the cut takes the words away.
      for (const quoted of [v8Excerpt(word), v8Excerpt(`"${word}`), `JSON Parse error: Unexpected identifier "${word}"`, `JSON Parse error: Unrecognized token '${word[0]}'`]) {
        const excerpt = new Error(quoted);
        if (status !== undefined) Object.assign(excerpt, { status });
        forms.push({ name: `${status ?? "-"} parse(${word}): ${quoted}`, error: excerpt });
      }
    }
    const neutral = new Error("request failed");
    if (status !== undefined) Object.assign(neutral, { status });
    forms.push({ name: `${status ?? "-"} neutral`, error: neutral });
  }
  return forms;
}

describe("the verdict a run gives is the verdict the next cycle reads (B-1)", () => {
  it("over every error form: kept, parked, said, and after a restart alike", async () => {
    const mismatches: string[] = [];
    for (const { name, error } of failureForms()) {
      const { cache } = await freshCache();
      let clock = Date.parse("2026-12-21T08:00:00Z");
      let asked = 0;
      const options = {
        cache,
        buildTarget: async () => { asked++; throw error; },
        now: () => clock,
        intervalMs: 120_000,
      };
      const live = judgeSignIn(error).verdict;
      const worker = new PimWorker(options);
      await worker.triggerImmediate();
      const kept = await cache.getScopeState("a1", "account");
      if (kept?.lastErrorVerdict !== live) mismatches.push(`${name}: kept ${kept?.lastErrorVerdict} live ${live}`);
      if (keptSignInRefused(kept) !== (live === "rejected")) mismatches.push(`${name}: refused read ${keptSignInRefused(kept)} live ${live}`);
      const said = (await cache.listSyncProblems()).find((p) => p.accountId === "a1");
      if (said?.signIn !== (live === "rejected")) mismatches.push(`${name}: said signIn ${said?.signIn} live ${live}`);
      // The next cycle in the same run: a trigger nobody asked for asks every
      // account a hand would, except a refused sign-in.
      clock += 60_000;
      asked = 0;
      await worker.triggerImmediate({ automatic: true });
      if ((asked === 0) !== (live === "rejected")) mismatches.push(`${name}: next cycle asked ${asked} live ${live}`);
      worker.stop();
      // After a restart: the stored row alone decides.
      asked = 0;
      const again = new PimWorker(options);
      await again.triggerImmediate({ automatic: true });
      if ((asked === 0) !== (live === "rejected")) mismatches.push(`${name}: after restart asked ${asked} live ${live}`);
      again.stop();
    }
    expect(mismatches).toEqual([]);
    expect(failureForms().length).toBeGreaterThan(200);
  });

  it("a refused calendar pull is judged on the pull itself, status included", async () => {
    const { cache } = await freshCache();
    const refused = Object.assign(new Error("request failed"), { status: 401 });
    const worker = new PimWorker({ cache, buildTarget: async () => target({ pullEvents: async () => { throw refused; } }), now: () => Date.parse("2026-12-21T08:00:00Z") });
    await worker.triggerImmediate();
    worker.stop();
    const kept = await cache.getScopeState("a1", "account");
    expect(kept?.lastErrorVerdict).toBe("rejected");
    expect(keptSignInRefused(kept)).toBe(true);
    expect((await cache.getScopeState("a1", "events:cal1"))?.lastErrorVerdict).toBe("rejected");
  });

  it("a success clears the verdict with the failure", async () => {
    const { cache } = await freshCache();
    await cache.recordScopeFailure("a1", "account", { lastError: "request failed", lastErrorKind: "fatal", lastErrorVerdict: "rejected" });
    await cache.setScopeState("a1", "account", { lastError: null });
    expect((await cache.getScopeState("a1", "account"))?.lastErrorVerdict).toBeNull();
  });
});

describe("the transition: rows of older builds (B-1)", () => {
  it("a row without a verdict is read from its text, as before", async () => {
    const { cache, db } = await freshCache();
    db.db.prepare("INSERT INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision) VALUES ('a1','account',NULL,1,'invalid_grant','fatal',NULL)").run();
    expect(keptSignInRefused(await cache.getScopeState("a1", "account"))).toBe(true);
    db.db.prepare("UPDATE pim_state SET last_error = 'request failed' WHERE account_id = 'a1'").run();
    expect(keptSignInRefused(await cache.getScopeState("a1", "account"))).toBe(false);
    // A word that is no verdict is no verdict: the text decides.
    db.db.prepare("UPDATE pim_state SET last_error = 'invalid_grant', last_error_verdict = 'maybe' WHERE account_id = 'a1'").run();
    expect((await cache.getScopeState("a1", "account"))?.lastErrorVerdict).toBeNull();
    expect(keptSignInRefused(await cache.getScopeState("a1", "account"))).toBe(true);
    // Only a failure kept as fatal counts, whatever its verdict says.
    db.db.prepare("UPDATE pim_state SET last_error_kind = 'transient', last_error_verdict = 'rejected' WHERE account_id = 'a1'").run();
    expect(keptSignInRefused(await cache.getScopeState("a1", "account"))).toBe(false);
  });

  it("an index of an older build gains the column, and its refused account is asked once, then follows its plan", async () => {
    const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
    db.db.exec("CREATE TABLE pim_state (account_id TEXT NOT NULL, scope TEXT NOT NULL, cursor TEXT, last_sync_ts INTEGER, last_error TEXT, last_error_kind TEXT, auth_revision TEXT, PRIMARY KEY (account_id, scope))");
    db.db.exec("INSERT INTO pim_state VALUES ('a1','account',NULL,1,'invalid_grant','fatal',NULL)");
    await initializeSchema(db);
    const columns = db.db.prepare("PRAGMA table_info(pim_state)").all().map((c: { name: string }) => c.name);
    expect(columns).toContain("last_error_verdict");
    const cache = new PimCacheRepository(db);
    await cache.upsertAccount({ id: "a1", provider: "caldav", label: "a1", config: {}, enabled: true });
    let clock = Date.parse("2026-12-21T08:00:00Z");
    let asked = 0;
    const worker = new PimWorker({ cache, buildTarget: async () => { asked++; throw new Error("invalid_grant"); }, now: () => clock });
    // No storm, no lost report: one request makes the plan, the next waits for it.
    await worker.triggerImmediate({ automatic: true });
    expect(asked).toBe(1);
    expect((await cache.listSyncProblems())[0]?.signIn).toBe(true);
    clock += 60_000;
    await worker.triggerImmediate({ automatic: true });
    expect(asked).toBe(1);
    expect((await cache.getScopeState("a1", "account"))?.lastErrorVerdict).toBe("rejected");
    worker.stop();
  });
});

describe("a damaged plan (F-B)", () => {
  it("a count below one, or not whole, is no plan", async () => {
    const { cache, db } = await freshCache();
    for (const refusals of [-5, 0, 1.5]) {
      db.db.prepare("INSERT OR REPLACE INTO pim_state (account_id, scope, cursor, last_sync_ts) VALUES ('a1','signin-plan',?,1)").run(JSON.stringify({ refusals, next: 1, revision: null }));
      expect(await cache.signInPlan("a1"), String(refusals)).toBeNull();
    }
    db.db.prepare("INSERT OR REPLACE INTO pim_state (account_id, scope, cursor, last_sync_ts) VALUES ('a1','signin-plan',?,1)").run(JSON.stringify({ refusals: 2, next: 1, revision: null }));
    expect(await cache.signInPlan("a1")).toEqual({ refusals: 2, next: 1, revision: null });
  });
});

/** A target whose calendar listing waits until the test lets it go. */
function gated() {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const listCalendars = vi.fn(async () => {
    await gate;
    return [{ id: "cal1", name: "Privat" }];
  });
  return { t: target({ listCalendars }), listCalendars, release: () => release() };
}

/**
 * a1 syncs (its calendar listing gated), a2's sign-in was refused and is
 * planned, a3 failed for a reason that may pass and waits out its pause; all
 * in THIS run. Then a cycle of the timer starts: it skips a2 and a3.
 */
async function timerCycleSkipping() {
  const { cache } = await freshCache("a1", "a2", "a3");
  let clock = Date.parse("2026-12-21T08:00:00Z");
  const asked: string[] = [];
  const cycles: PimCycleInfo[] = [];
  let g = gated();
  g.release();
  const worker = new PimWorker({
    cache,
    buildTarget: async (account) => {
      asked.push(account.id);
      if (account.id === "a2") throw new Error("invalid_grant");
      if (account.id === "a3") throw new Error("503 Service Unavailable");
      return g.t;
    },
    now: () => clock,
    intervalMs: 600_000,
    onCycle: (info) => cycles.push(info),
  });
  await worker.triggerImmediate();
  expect(asked.sort()).toEqual(["a1", "a2", "a3"]);
  asked.length = 0;
  cycles.length = 0;
  clock += 60_000; // inside a3's pause, long before a2's plan
  g = gated();
  const gate = g;
  // The timer's cycle, as `tick` starts it.
  const run = (worker as unknown as { runCycle(cause: string): Promise<void> }).runCycle("timer");
  return {
    worker,
    asked,
    cycles,
    gate,
    run,
    tick: (ms: number) => { clock += ms; },
    /** Lets the gated cycle finish, then every cycle queued behind it. */
    async settle(count: number) {
      gate.release();
      await run;
      await vi.waitFor(() => expect(cycles.length).toBe(count));
      // No cycle beyond these: one queued for nothing would ask again.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(cycles.length).toBe(count);
      worker.stop();
    },
  };
}

describe("an automatic trigger while a cycle runs (N10–N13)", () => {
  it("before the cycle read its flags: rides along, asks the paused account, not the refused one (N10)", async () => {
    const s = await timerCycleSkipping();
    // Still synchronous with the cycle's start: its flags are unread.
    await s.worker.triggerImmediate({ automatic: true });
    await s.settle(1);
    expect(s.cycles.map((c) => c.cause)).toEqual(["timer"]);
    expect(s.asked.sort()).toEqual(["a1", "a3"]);
  });

  it("early, after the cycle skipped someone: queued, and the queued cycle asks the paused account (N13)", async () => {
    const s = await timerCycleSkipping();
    await vi.waitFor(() => expect(s.gate.listCalendars).toHaveBeenCalledTimes(1));
    expect(s.asked).toEqual(["a1"]);
    await s.worker.triggerImmediate({ automatic: true });
    await s.settle(2);
    expect(s.cycles.map((c) => c.cause)).toEqual(["timer", "queued"]);
    expect(s.asked).toContain("a3");
    expect(s.asked).not.toContain("a2");
  });

  it("late: queued, and the queued cycle asks the paused account, not the refused one (N11, N12)", async () => {
    const s = await timerCycleSkipping();
    await vi.waitFor(() => expect(s.gate.listCalendars).toHaveBeenCalledTimes(1));
    s.tick(TRIGGER_COALESCE_MS + 1);
    await s.worker.triggerImmediate({ automatic: true });
    await s.settle(2);
    expect(s.cycles.map((c) => c.cause)).toEqual(["timer", "queued"]);
    expect(s.asked).toContain("a3");
    expect(s.asked).not.toContain("a2");
  });

  it("a hand early after the cycle skipped someone: queued, and its cycle asks the refused account too", async () => {
    const s = await timerCycleSkipping();
    await vi.waitFor(() => expect(s.gate.listCalendars).toHaveBeenCalledTimes(1));
    await s.worker.triggerImmediate();
    await s.settle(2);
    expect(s.cycles.map((c) => c.cause)).toEqual(["timer", "queued"]);
    expect(s.asked).toContain("a3");
    expect(s.asked).toContain("a2");
  });
});

describe("a trigger between the read of the flags and the decision whom to skip (B-2)", () => {
  it("a hand there is queued, and its cycle asks the refused account", async () => {
    const { cache } = await freshCache("a1", "a2");
    let clock = Date.parse("2026-12-21T08:00:00Z");
    const asked: string[] = [];
    const cycles: PimCycleInfo[] = [];
    const worker = new PimWorker({
      cache,
      buildTarget: async (account) => {
        asked.push(account.id);
        if (account.id === "a2") throw new Error("invalid_grant");
        return target();
      },
      now: () => clock,
      intervalMs: 600_000,
      onCycle: (info) => cycles.push(info),
    });
    await worker.triggerImmediate(); // a2 refused and planned in this run
    asked.length = 0;
    cycles.length = 0;
    clock += 60_000;
    // The hand arrives while the cycle reads a2's stored state: after the
    // flags, before whom to skip is decided.
    const read = cache.getScopeState.bind(cache);
    let fired = false;
    vi.spyOn(cache, "getScopeState").mockImplementation(async (accountId, scope) => {
      if (!fired && scope === "account" && accountId === "a2") {
        fired = true;
        void worker.triggerImmediate();
      }
      return read(accountId, scope);
    });
    await worker.triggerImmediate({ automatic: true });
    await vi.waitFor(() => expect(cycles.length).toBe(2));
    worker.stop();
    expect(fired).toBe(true);
    expect(cycles.map((c) => c.cause)).toEqual(["automatic", "queued"]);
    expect(asked.filter((id) => id === "a2")).toEqual(["a2"]);
  });
});

describe("the real timer (N27)", () => {
  it("a tick long after the last one is a return, not a timer cycle", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T08:00:00Z") });
    try {
      const { cache } = await freshCache();
      const cycles: PimCycleInfo[] = [];
      const interval = 60_000;
      const worker = new PimWorker({ cache, buildTarget: async () => target(), intervalMs: interval, onCycle: (info) => cycles.push(info) });
      worker.start();
      await vi.advanceTimersByTimeAsync(10);
      await vi.advanceTimersByTimeAsync(interval);
      expect(cycles.map((c) => c.cause)).toEqual(["start", "timer"]);
      // The machine slept: the clock jumps, the next tick comes late.
      vi.setSystemTime(Date.now() + (PIM_RESUME_GAP_INTERVALS + 2) * interval);
      await vi.advanceTimersByTimeAsync(interval);
      worker.stop();
      expect(cycles.map((c) => c.cause)).toEqual(["start", "timer", "resumed"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
