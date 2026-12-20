import { describe, expect, it } from "vitest";
import { PIM_REFUSED_RETRY_MS, PimWorker } from "../src/pim/PimWorker.ts";
import { PimCacheRepository } from "../src/pim/PimCacheRepository.ts";
import { CalDavPimTarget } from "../src/pim/CalDavPimTarget.ts";
import type { IDatabaseAdapter, SqlStatements } from "../src/db/IDatabaseAdapter.ts";
import { initializeSchema } from "../src/db/Schema.ts";

/**
 * How often an account whose sign-in the provider refused is asked on its
 * own (review of `anmelde-urteil`, H1, after the reviewer's `storm.mts`).
 *
 * The finding: a pause that doubled up to half an hour, a fresh start of it on
 * every run and a second request after every 401 asked a CalDAV account with a
 * changed password 52 times a day, 208 requests with the wrong password, where
 * a Nextcloud or a fail2ban locks the whole household's address after five.
 * Real worker, real cache (node:sqlite), real CalDAV target against a server
 * that answers every request with 401; the desktop's two-minute timer, a set
 * clock, 24 hours. With `automatic`, the phone's two triggers nobody asked
 * for come on top: a screen opened every two minutes (30 an hour, the
 * foreground throttle's most) and a change in the device's store every six.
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

const MIN = 60_000;
const INTERVAL = 2 * MIN;
const DAY = 24 * 60 * MIN;

async function storm(kind: "caldav401" | "oauthInvalidGrant", restarts = 0, automatic = false, planUnwritable = false) {
  const db = new NodeSqliteAdapter(new DatabaseSync(":memory:"));
  await initializeSchema(db);
  const cache = new PimCacheRepository(db);
  // Disk full, or a database open read-only: the plan cannot be stored (second review, follow-up 1).
  if (planUnwritable) cache.setSignInPlan = async () => { throw new Error("database or disk is full"); };
  await cache.upsertAccount({ id: "a1", provider: kind === "caldav401" ? "caldav" : "google", label: "W", config: {}, enabled: true });
  const t0 = Date.parse("2026-12-18T08:00:00Z");
  let clock = t0;
  let requests = 0;
  const attemptsAt: number[] = [];
  const requestsAtAttempt: number[] = [];
  const fetchFn = async () => {
    requests++;
    return new Response("", { status: 401 });
  };
  const buildTarget = async () => {
    attemptsAt.push(Math.round((clock - t0) / MIN));
    requestsAtAttempt.push(requests);
    if (kind === "caldav401") return new CalDavPimTarget({ url: "https://dav.example.test/", user: "u", pass: "wrong" }, fetchFn, async () => {});
    requests++;
    throw new Error("google token refresh failed: 400 invalid_grant Token has been expired or revoked.");
  };
  type Cycling = { runCycle(cause: string): Promise<void>; triggerImmediate(opts?: { automatic?: boolean }): Promise<void> };
  const make = () => new PimWorker({ cache, buildTarget, now: () => clock, intervalMs: INTERVAL }) as unknown as Cycling;
  let worker = make();
  await worker.runCycle("start");
  const restartEvery = restarts ? DAY / restarts : Infinity;
  let nextRestart = restartEvery;
  while (clock - t0 < DAY) {
    clock += INTERVAL;
    if (clock - t0 >= nextRestart) {
      nextRestart += restartEvery;
      worker = make();
      await worker.runCycle("start");
      continue;
    }
    await worker.runCycle("timer");
    if (!automatic) continue;
    clock += 1;
    await worker.triggerImmediate({ automatic: true });
    if (Math.round((clock - t0) / INTERVAL) % 3 === 0) await worker.triggerImmediate({ automatic: true });
  }
  const afterFirst = requestsAtAttempt[1] ?? requests;
  return { attemptsAt, attemptsAfterFirst: attemptsAt.length - 1, requestsAfterFirst: requests - afterFirst, firstAttemptRequests: afterFirst };
}

describe("a refused sign-in is not knocked on (review H1)", () => {
  it.each([
    [0, false],
    [4, false],
    [0, true],
    [4, true],
  ])("CalDAV with a wrong password, %i restarts a day, automatic triggers %s: at most three attempts of one request each after the first refusal", async (restarts, automatic) => {
    const result = await storm("caldav401", restarts, automatic);
    expect(result.attemptsAfterFirst).toBeLessThanOrEqual(3);
    expect(result.requestsAfterFirst).toBeLessThanOrEqual(3);
    // The first refusal: asked once more after a moment, never a third time.
    expect(result.firstAttemptRequests).toBeLessThanOrEqual(2);
    // After an hour, after six more; the next falls on the next day.
    expect(result.attemptsAt).toEqual([0, PIM_REFUSED_RETRY_MS[0] / MIN, (PIM_REFUSED_RETRY_MS[0] + PIM_REFUSED_RETRY_MS[1]) / MIN]);
  });

  it.each([
    [0, false],
    [4, false],
    [0, true],
    [4, true],
  ])("OAuth invalid_grant, %i restarts a day, automatic triggers %s: the same plan", async (restarts, automatic) => {
    const result = await storm("oauthInvalidGrant", restarts, automatic);
    expect(result.attemptsAfterFirst).toBeLessThanOrEqual(3);
    expect(result.requestsAfterFirst).toBeLessThanOrEqual(3);
    expect(result.attemptsAt).toEqual([0, 60, 420]);
  });

  it.each(["caldav401", "oauthInvalidGrant"] as const)("%s with a plan that cannot be stored: the same plan, held in memory", async (kind) => {
    const result = await storm(kind, 0, true, true);
    expect(result.attemptsAt).toEqual([0, 60, 420]);
    expect(result.requestsAfterFirst).toBeLessThanOrEqual(3);
  });
});
