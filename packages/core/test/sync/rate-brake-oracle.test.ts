import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_FREE_RETRIES, fetchWithRetry } from "../../src/sync/httpRetry.js";
import { BRAKE_MAX_HOLD_MS, RateBrake, WINDOW_START } from "../../src/sync/rateBrake.js";
import { s3SlowDown } from "../../src/sync/S3SyncTarget.js";
import { TransferCancelledError } from "../../src/sync/transferTimeout.js";

/**
 * A random oracle for the rate brake (sync throughput, lever A4; follow-ups
 * F-A4-1 to F-A4-4, and follow-up 2). Each run sends 4 to 14 requests of one account at once,
 * reads and writes, against a service that answers each attempt at random:
 * served (200, 404), paced (429 with or without Retry-After, a provider's
 * named throttle, S3's 503 `SlowDown`), busy or broken (503 with or without Retry-After, 500), or
 * a network error, after a random latency. Some requests are aborted at a
 * random moment. Time is a simulated clock; nothing waits for real.
 *
 * What must hold in every run:
 *
 * - A write is sent again only after a 429 (never after a 5xx, a provider's
 *   throttle, S3's `SlowDown` among them, or a network error: it may have run).
 * - A request that met no pacing answer is sent at most 4 times.
 * - No request is sent more than 4 + {@link DEFAULT_MAX_FREE_RETRIES} times.
 * - A request answered is answered with the service's last answer to it.
 * - An aborted request ends at the moment of the abort, with an AbortError,
 *   and nothing of it is sent afterwards. Only an abort that comes while the
 *   request still runs counts towards the runs that test it.
 * - Every request ends; the whole run ends within a bound of simulated time.
 * - No request is sent while the account is held, unless it already waited
 *   out 8 holds in a row.
 * - No more requests are on their way at once than the account's window
 *   (sync throughput, B2): without a ceiling it never grows past its start,
 *   so never more than {@link WINDOW_START}, after a hold too.
 */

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

type Answer =
  | { kind: "status"; status: number; headers: Record<string, string>; body?: string }
  | { kind: "network" };

const res = (status: number, headers: Record<string, string>, body?: string) =>
  new Response(body ?? null, { status, headers });
const SLOW_DOWN = (code: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>${code}</Code><Message>Please reduce your request rate.</Message></Error>`;

/** A simulated clock with sleepers released in order of their wake time. */
function simulatedTime() {
  let now = 0;
  let seq = 0;
  const sleepers: { at: number; seq: number; release: () => void }[] = [];
  return {
    now: () => now,
    sleep(ms: number) {
      return new Promise<void>(release => sleepers.push({ at: now + Math.max(0, ms), seq: seq++, release }));
    },
    pending: () => sleepers.length,
    /** Moves to the next wake time and releases everything due then. */
    step() {
      sleepers.sort((a, b) => a.at - b.at || a.seq - b.seq);
      const at = sleepers[0].at;
      now = Math.max(now, at);
      while (sleepers.length && sleepers[0].at <= now) sleepers.shift()!.release();
    },
  };
}

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise<void>(r => setImmediate(r)); };

/** What the brake counts as pacing: a 429, the stand-in provider throttle (403) or S3's 503 SlowDown. */
const isPacing = (a: Answer) => a.kind === "status" && (a.status === 429 || (a.status === 403 && !!a.headers["X-Throttle"]) || (a.status === 503 && !!a.body));

function answerAt(random: () => number): Answer {
  const r = random();
  const after = (): Record<string, string> => (random() < 0.5 ? { "Retry-After": String(Math.floor(random() * 4)) } : {});
  if (r < 0.30) return { kind: "status", status: 200, headers: {} };
  if (r < 0.38) return { kind: "status", status: 404, headers: {} };
  if (r < 0.58) return { kind: "status", status: 429, headers: after() };
  if (r < 0.66) return { kind: "status", status: 403, headers: { "X-Throttle": "1" } };
  if (r < 0.72) return { kind: "status", status: 503, headers: after() };
  // S3's named throttle on a 503 (follow-up 2): a write is still not repeated.
  if (r < 0.78) return { kind: "status", status: 503, headers: after(), body: SLOW_DOWN(["SlowDown", "SlowDownRead", "SlowDownWrite"][Math.floor(random() * 3)]!) };
  if (r < 0.88) return { kind: "status", status: 500, headers: {} };
  return { kind: "network" };
}

interface Run {
  sends: number;
  answers: Answer[];
  sentWhileHeld: number;
  holdsBeforeSend: number;
  outcome?: { at: number; status?: number; error?: string };
  abortedAt?: number;
  abortedLive?: boolean;
  sendsAfterAbort: number;
}

async function oneRun(seed: number) {
  const random = rng(seed);
  const time = simulatedTime();
  const brake = new RateBrake(time.now, random);
  const count = 4 + Math.floor(random() * 11);
  const runs: Run[] = [];
  const throttledResponse = async (r: Response) => (r.status === 403 && r.headers.get("X-Throttle") === "1") || await s3SlowDown(r);
  const promises: Promise<void>[] = [];
  const aborts: { at: number; controller: AbortController; run: Run }[] = [];
  let onTheirWay = 0;
  let tooMany = 0;

  for (let i = 0; i < count; i++) {
    const kind = random() < 0.5 ? "read" : "write";
    const run: Run = { sends: 0, answers: [], sentWhileHeld: 0, holdsBeforeSend: 0, sendsAfterAbort: 0 };
    runs.push(run);
    const controller = new AbortController();
    if (random() < 0.25) aborts.push({ at: Math.floor(random() * 20_000), controller, run });
    // Counts the holds a request waits out before each send: a sleep of the
    // request while the account is held is a hold (the brake's remaining time).
    const sleep = (ms: number) => {
      if (brake.remaining() > 0 && ms === brake.remaining()) run.holdsBeforeSend++;
      return time.sleep(ms);
    };
    const doFetch = async (): Promise<Response> => {
      if (controller.signal.aborted) run.sendsAfterAbort++;
      if (brake.remaining() > 0 && run.holdsBeforeSend < 8) run.sentWhileHeld++;
      run.holdsBeforeSend = 0;
      run.sends++;
      if (++onTheirWay > WINDOW_START) tooMany++;
      const latency = Math.floor(random() * 400);
      try {
        await Promise.race([
          time.sleep(latency),
          new Promise<never>((_r, reject) => controller.signal.addEventListener("abort", () => reject(new TransferCancelledError("aborted")), { once: true })),
        ]);
      } finally {
        onTheirWay--;
      }
      const answer = answerAt(random);
      run.answers.push(answer);
      if (answer.kind === "network") throw new TypeError("network error");
      return res(answer.status, answer.headers, answer.body);
    };
    promises.push(
      fetchWithRetry(doFetch, kind, { brake, sleep, random, throttledResponse, signal: controller.signal }).then(
        (r) => { run.outcome = { at: time.now(), status: r.status }; },
        (e: Error) => { run.outcome = { at: time.now(), error: e.name }; },
      ),
    );
    (run as Run & { kind: string }).kind = kind;
  }

  for (const a of aborts) {
    void time.sleep(a.at).then(() => {
      a.run.abortedAt = time.now();
      // Only an abort while the request still runs tests the abort.
      a.run.abortedLive = !a.run.outcome;
      a.controller.abort();
    });
  }

  let steps = 0;
  await settle();
  while (time.pending() > 0) {
    time.step();
    await settle();
    if (++steps > 100_000) throw new Error(`seed ${seed}: the run does not end`);
  }
  await Promise.all(promises);
  return { runs: runs as Array<Run & { kind: "read" | "write" }>, end: time.now(), tooMany, placesLeft: brake.inFlight() };
}

describe("rate brake random oracle (lever A4, follow-ups)", () => {
  it("holds its invariants over 600 random runs", async () => {
    const broken: string[] = [];
    let aborted = 0;
    let paced = 0;
    let slowedDown = 0;
    for (let seed = 1; seed <= 600; seed++) {
      const { runs, end, tooMany, placesLeft } = await oneRun(seed);
      const fail = (what: string) => broken.push(`seed ${seed}: ${what}`);
      if (end > 2 * 60 * 60 * 1000) fail(`ran ${end} ms of simulated time`);
      if (tooMany > 0) fail(`${tooMany} sends found more than ${WINDOW_START} requests on their way`);
      if (placesLeft !== 0) fail(`${placesLeft} places of the window still taken at the end`);
      runs.forEach((run, i) => {
        const tag = `request ${i} (${run.kind})`;
        if (!run.outcome) { fail(`${tag} never ended`); return; }
        if (run.answers.some(isPacing)) paced++;
        if (run.answers.some(a => a.kind === "status" && a.status === 503 && !!a.body)) slowedDown++;
        // A write is repeated only after a 429.
        if (run.kind === "write") {
          run.answers.slice(0, -1).forEach((a, k) => {
            if (!(a.kind === "status" && a.status === 429)) fail(`${tag} sent again after answer ${k} (${a.kind === "status" ? a.status : "network"})`);
          });
        }
        const pacing = run.answers.some(isPacing);
        if (!pacing && run.sends > 4) fail(`${tag} sent ${run.sends} times without a pacing answer`);
        if (run.sends > 4 + DEFAULT_MAX_FREE_RETRIES) fail(`${tag} sent ${run.sends} times`);
        if (run.sentWhileHeld > 0) fail(`${tag} sent ${run.sentWhileHeld} times while the account was held`);
        if (run.sendsAfterAbort > 0) fail(`${tag} sent ${run.sendsAfterAbort} times after its abort`);
        if (run.abortedLive && run.outcome.error === "AbortError") aborted++;
        if (run.abortedLive && run.outcome.error === undefined && run.outcome.at !== run.abortedAt) fail(`${tag} aborted at ${run.abortedAt} answered only at ${run.outcome.at}`);
        if (run.abortedAt !== undefined && run.outcome.error !== undefined) {
          if (run.outcome.error !== "AbortError" && run.outcome.at > run.abortedAt) fail(`${tag} aborted at ${run.abortedAt} ended at ${run.outcome.at} with ${run.outcome.error}`);
          if (run.outcome.error === "AbortError" && run.outcome.at !== run.abortedAt) fail(`${tag} aborted at ${run.abortedAt} ended only at ${run.outcome.at}`);
        }
        if (run.abortedAt !== undefined && run.outcome.at > run.abortedAt) fail(`${tag} aborted at ${run.abortedAt} still ran until ${run.outcome.at}`);
        if (run.outcome.status !== undefined) {
          const last = run.answers[run.answers.length - 1];
          if (!(last?.kind === "status" && last.status === run.outcome.status)) fail(`${tag} answered ${run.outcome.status}, the service's last answer was ${last?.kind === "status" ? last.status : last?.kind}`);
        }
      });
    }
    expect(broken.slice(0, 20)).toEqual([]);
    // The runs did meet what they test.
    expect(aborted).toBeGreaterThan(100);
    expect(paced).toBeGreaterThan(1000);
    expect(slowedDown).toBeGreaterThan(300);
    expect(BRAKE_MAX_HOLD_MS).toBe(32_000);
  }, 120_000);
});
