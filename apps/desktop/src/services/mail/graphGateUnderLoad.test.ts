// @vitest-environment node
import { appendFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { graphMailboxLoad, resetGraphMailboxGatesForTests } from "@plainva/core";
import { graphCall } from "@plainva/ui/mail";

/**
 * The mailbox's gate under throttling, against the rule it replaced (review of
 * the mail fetch follow-up, round 1: H1, N12; the reviewer's oracle
 * `oracle-graph-gate.ts`, A4a and A4b).
 *
 * A played Graph service limits one mailbox the two ways Microsoft does: a
 * rate (so many requests in a window, then a throttle for a while, 429 with or
 * without `Retry-After`) and concurrency (four per app and mailbox, 429 after
 * 15 ms above it). Load of the same app that is not this gate's — the
 * calendar with its own four slots, a second device — comes in bursts.
 *
 * `graphCall` and the gate run for real. The rule before, waiting out each
 * 429 in its slot (`graphJson` at `ab39e89f7`), runs as a copy below. In every
 * case the gate's rule may not fail more requests, nor meet more 429s, than
 * the rule before. No real mailbox ever answered: how fast Graph says 429, and
 * what `Retry-After` it sends, is the model's assumption.
 *
 * `ORACLE_SEEDS=<n>` runs n seeds per case (default 8; the review ran 40);
 * `ORACLE_OUT=<file>` appends the table to that file.
 */

// ---- virtual clock: timers, Date.now and Math.random are the test's ----------
let now = 0;
let timers: Array<{ at: number; seq: number; fn: () => void; id: number }> = [];
let seq = 0;
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, now: Date.now, random: Math.random };
function installClock(random: () => number): void {
  now = 0;
  timers = [];
  globalThis.setTimeout = ((fn: () => void, ms?: number) => {
    const id = ++seq;
    timers.push({ at: now + Math.max(0, Math.floor(ms ?? 0)), seq: id, fn, id });
    return id;
  }) as unknown as typeof setTimeout;
  globalThis.clearTimeout = ((id: number) => {
    timers = timers.filter((t) => t.id !== id);
  }) as unknown as typeof clearTimeout;
  Date.now = () => now;
  Math.random = random;
}
function restoreClock(): void {
  globalThis.setTimeout = real.setTimeout;
  globalThis.clearTimeout = real.clearTimeout;
  Date.now = real.now;
  Math.random = real.random;
}
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
async function runClock(limitMs: number): Promise<void> {
  for (;;) {
    await flush();
    await flush();
    if (timers.length === 0) return;
    timers.sort((a, b) => a.at - b.at || a.seq - b.seq);
    const t = timers.shift()!;
    if (t.at > limitMs) {
      timers = [];
      return;
    }
    now = t.at;
    t.fn();
  }
}
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function rng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5;
    s >>>= 0;
    return s / 4294967296;
  };
}

// ---- the rule before (`ab39e89f7`): the gate and `graphJson`, copied ---------
const OLD_SLOTS = 4;
const oldGates = new Map<string, { inFlight: number; waiting: Array<() => void> }>();
async function oldSlot<T>(key: string, fn: () => Promise<T>): Promise<T> {
  let g = oldGates.get(key);
  if (!g) oldGates.set(key, (g = { inFlight: 0, waiting: [] }));
  const gate = g;
  if (gate.inFlight < OLD_SLOTS && gate.waiting.length === 0) gate.inFlight++;
  else await new Promise<void>((resolve) => gate.waiting.push(resolve));
  try {
    return await fn();
  } finally {
    const next = gate.waiting.shift();
    if (next) next();
    else if (--gate.inFlight === 0) oldGates.delete(key);
  }
}
function oldRetryDelayMs(res: Response, attempt: number): number {
  const header = Number(res.headers.get("Retry-After"));
  return (Number.isFinite(header) && header > 0 ? Math.min(header, 30) : 2 ** attempt) * 1000;
}
async function oldCall(api: Api, key: string): Promise<unknown> {
  return oldSlot(key, async () => {
    let res = await api("u", {});
    for (let attempt = 0; res.status === 429 && attempt < 3; attempt++) {
      await sleep(oldRetryDelayMs(res, attempt));
      res = await api("u", {});
    }
    if (!res.ok) throw new Error(`failed: ${res.status}`);
    return res.status;
  });
}

// ---- the rule now: the real `graphCall` and gate ----------------------------
type Api = (url: string, init: RequestInit) => Promise<Response>;
const rt = { gateKey: "box", getAccessToken: async () => "t" };
const newCall = (api: Api) =>
  graphCall(api, rt, "u", () => ({}), async (res) => {
    if (!res.ok) throw new Error(`failed: ${res.status}`);
    return res.status;
  });

const answer = (status: number, retryAfter: string | null) =>
  ({ status, ok: status < 300, headers: { get: (h: string) => (h === "Retry-After" ? retryAfter : null) } }) as unknown as Response;

type Rule = "now" | "before";

/** What one run saw of its own requests, beside the service's counts. */
interface Seen {
  /** When the last request settled. */
  endMs: number;
  /** The most of this mailbox's own requests in the air at once. */
  maxOwn: number;
}
function watched(api: Api, seen: Seen): Api {
  let own = 0;
  return async (url, init) => {
    own++;
    seen.maxOwn = Math.max(seen.maxOwn, own);
    try {
      return await api(url, init);
    } finally {
      own--;
    }
  };
}
const call = (rule: Rule, api: Api) => (rule === "now" ? newCall(api) : oldCall(api, "box"));

function freshRun(seed: number): void {
  installClock(rng(seed ^ 0x9e3779b9));
  resetGraphMailboxGatesForTests();
  oldGates.clear();
}

// ---- A4a: a rate limit -------------------------------------------------------
interface RateCase {
  name: string;
  n: number;
  budget: number;
  windowMs: number;
  throttleMs: number;
  retryAfter: boolean;
  /** Every request in the throttle sets it to its full length again (assumed variant). */
  extend: boolean;
}
async function rateRun(rule: Rule, seed: number, c: RateCase): Promise<{ total: number; throttled: number; failed: number; ok: number } & Seen> {
  freshRun(seed);
  let sent: number[] = [];
  let until = -1;
  let total = 0;
  let throttled = 0;
  const api: Api = async () => {
    total++;
    if (now < until) {
      throttled++;
      if (c.extend) until = now + c.throttleMs;
      const rest = Math.ceil((until - now) / 1000);
      await sleep(20);
      return answer(429, c.retryAfter ? String(rest) : null);
    }
    sent = sent.filter((t) => t > now - c.windowMs);
    sent.push(now);
    if (sent.length > c.budget) {
      until = now + c.throttleMs;
      throttled++;
      await sleep(20);
      return answer(429, c.retryAfter ? String(Math.ceil(c.throttleMs / 1000)) : null);
    }
    await sleep(100);
    return answer(200, null);
  };
  let ok = 0;
  let failed = 0;
  const seen: Seen = { endMs: 0, maxOwn: 0 };
  const own = watched(api, seen);
  const done = () => (seen.endMs = now);
  for (let i = 0; i < c.n; i++) void call(rule, own).then(() => ok++, () => failed++).finally(done);
  await runClock(10_000_000);
  return { total, throttled, failed, ok, ...seen };
}

const RATE_CASES: RateCase[] = [
  { name: "9 requests, 5/s, throttle 10 s", n: 9, budget: 5, windowMs: 1000, throttleMs: 10_000, retryAfter: true, extend: false },
  { name: "9, the same, extended", n: 9, budget: 5, windowMs: 1000, throttleMs: 10_000, retryAfter: true, extend: true },
  { name: "9, without Retry-After", n: 9, budget: 5, windowMs: 1000, throttleMs: 10_000, retryAfter: false, extend: false },
  { name: "100, 20/s, throttle 10 s", n: 100, budget: 20, windowMs: 1000, throttleMs: 10_000, retryAfter: true, extend: false },
  { name: "100, the same, extended", n: 100, budget: 20, windowMs: 1000, throttleMs: 10_000, retryAfter: true, extend: true },
  { name: "100, without Retry-After", n: 100, budget: 20, windowMs: 1000, throttleMs: 10_000, retryAfter: false, extend: false },
  { name: "100, 60 per 10 s, throttle 30 s", n: 100, budget: 60, windowMs: 10_000, throttleMs: 30_000, retryAfter: true, extend: false },
  { name: "100, the same, extended", n: 100, budget: 60, windowMs: 10_000, throttleMs: 30_000, retryAfter: true, extend: true },
];

// ---- A4b: concurrency, with load of the same app beside the gate ------------
interface LoadCase {
  name: string;
  /** Mail requests per wave, waves, ms between waves. */
  n: number;
  waves: number;
  waveGap: number;
  /** The other client's bursts: requests per burst, their length, ms between bursts (randomised). */
  burst: number;
  extLat: number;
  gapMs: number;
  retryAfter: string | null;
}
async function loadRun(rule: Rule, seed: number, c: LoadCase): Promise<{ total: number; c429: number; failed: number; ok: number } & Seen> {
  freshRun(seed);
  const r = rng(seed);
  let air = 0;
  let c429 = 0;
  let total = 0;
  const api: Api = async () => {
    total++;
    air++;
    if (air > 4) {
      await sleep(15);
      air--;
      c429++;
      return answer(429, c.retryAfter);
    }
    await sleep(150 * (0.5 + r()));
    air--;
    return answer(200, null);
  };
  const horizon = c.waves * c.waveGap + 60_000;
  const other = () => {
    if (now > horizon) return;
    for (let k = 0; k < c.burst; k++) {
      air++;
      setTimeout(() => air--, c.extLat * (0.5 + r()));
    }
    setTimeout(other, c.gapMs * (0.5 + r()));
  };
  if (c.burst > 0) setTimeout(other, Math.floor(r() * c.gapMs));
  let ok = 0;
  let failed = 0;
  let pending = c.n * c.waves;
  const seen: Seen = { endMs: 0, maxOwn: 0 };
  const own = watched(api, seen);
  for (let w = 0; w < c.waves; w++) {
    setTimeout(() => {
      for (let i = 0; i < c.n; i++)
        void call(rule, own)
          .then(() => ok++, () => failed++)
          .finally(() => {
            seen.endMs = now;
            if (--pending === 0) timers = [];
          });
    }, w * c.waveGap);
  }
  await runClock(horizon + 600_000);
  return { total, c429, failed, ok, ...seen };
}

const LOAD_CASES: LoadCase[] = [
  { name: "open a folder (7) every 5 s ×20, calendar", n: 7, waves: 20, waveGap: 5000, burst: 4, extLat: 400, gapMs: 3000, retryAfter: "1" },
  { name: "the same without Retry-After", n: 7, waves: 20, waveGap: 5000, burst: 4, extLat: 400, gapMs: 3000, retryAfter: null },
  { name: "a page (2) every 2 s ×30, calendar", n: 2, waves: 30, waveGap: 2000, burst: 4, extLat: 400, gapMs: 3000, retryAfter: "1" },
  { name: "open a folder (7) ×20, second device 2", n: 7, waves: 20, waveGap: 5000, burst: 2, extLat: 300, gapMs: 1000, retryAfter: "1" },
  { name: "100 messages, calendar", n: 100, waves: 1, waveGap: 1000, burst: 4, extLat: 400, gapMs: 3000, retryAfter: "1" },
  { name: "100 messages, second device 2", n: 100, waves: 1, waveGap: 1000, burst: 2, extLat: 300, gapMs: 1000, retryAfter: "1" },
  { name: "folder tree, 30 on one level, calendar", n: 30, waves: 1, waveGap: 1000, burst: 4, extLat: 400, gapMs: 3000, retryAfter: "1" },
  { name: "folder tree 30, second device 2", n: 30, waves: 1, waveGap: 1000, burst: 2, extLat: 300, gapMs: 1000, retryAfter: "1" },
  { name: "folder tree 30, second device 1", n: 30, waves: 1, waveGap: 1000, burst: 1, extLat: 300, gapMs: 1000, retryAfter: "1" },
  { name: "folder tree 30, second device 2, Retry-After 2", n: 30, waves: 1, waveGap: 1000, burst: 2, extLat: 300, gapMs: 1000, retryAfter: "2" },
  { name: "100 messages, no other load", n: 100, waves: 1, waveGap: 1000, burst: 0, extLat: 300, gapMs: 1000, retryAfter: "1" },
];

const SEEDS = Number(process.env.ORACLE_SEEDS) || 8;
const OUT = process.env.ORACLE_OUT;

interface Sum {
  total: number;
  c429: number;
  failed: number;
  ok: number;
  endMs: number;
  maxOwn: number;
}
const zero = (): Sum => ({ total: 0, c429: 0, failed: 0, ok: 0, endMs: 0, maxOwn: 0 });
function add(a: Sum, x: { total: number; failed: number; ok: number } & Seen, c429: number): void {
  a.total += x.total;
  a.c429 += c429;
  a.failed += x.failed;
  a.ok += x.ok;
  a.endMs += x.endMs;
  a.maxOwn = Math.max(a.maxOwn, x.maxOwn);
}
function report(table: string, name: string, sum: { now: Sum; before: Sum }): void {
  if (!OUT) return;
  const slower = sum.now.endMs > sum.before.endMs * 1.2 ? " SLOWER>20%" : "";
  appendFileSync(OUT, `${table}\t${name}\t${SEEDS}\tnow ${JSON.stringify(sum.now)}\tbefore ${JSON.stringify(sum.before)}${slower}\n`);
}
/** Whatever ran, the gate gives back every slot and keeps no one in line. */
function expectNothingLeft(): void {
  expect(graphMailboxLoad("box")).toEqual({ inFlight: 0, waiting: 0 });
}

afterEach(() => {
  restoreClock();
  resetGraphMailboxGatesForTests();
});

describe("the mailbox's gate under throttling, against waiting in the slot (review of the mail fetch follow-up, H1)", () => {
  it.each(RATE_CASES)("a rate limit: $name", async (c) => {
    expect.hasAssertions();
    const sum = { now: zero(), before: zero() };
    for (let seed = 1; seed <= SEEDS; seed++) {
      for (const rule of ["now", "before"] as const) {
        const x = await rateRun(rule, seed * 104_729, c);
        add(sum[rule], x, x.throttled);
        if (rule === "now") expectNothingLeft();
      }
    }
    report("A4a", c.name, sum);
    expect(sum.now.ok + sum.now.failed).toBe(c.n * SEEDS);
    // Both rules reached the service and were mostly served: a run that fails before sending proves nothing.
    expect(sum.now.ok).toBeGreaterThan(sum.now.failed);
    expect(sum.before.ok).toBeGreaterThan(sum.before.failed);
    expect(sum.now.maxOwn).toBeGreaterThan(0);
    expect(sum.now.failed).toBeLessThanOrEqual(sum.before.failed);
    expect(sum.now.c429).toBeLessThanOrEqual(sum.before.c429);
    expect(sum.now.maxOwn).toBeLessThanOrEqual(4);
  });

  it.each(LOAD_CASES)("concurrency with load beside the gate: $name", async (c) => {
    expect.hasAssertions();
    const sum = { now: zero(), before: zero() };
    for (let seed = 1; seed <= SEEDS; seed++) {
      for (const rule of ["now", "before"] as const) {
        const x = await loadRun(rule, seed * 104_729, c);
        add(sum[rule], x, x.c429);
        if (rule === "now") expectNothingLeft();
      }
    }
    report("A4b", c.name, sum);
    expect(sum.now.ok + sum.now.failed).toBe(c.n * c.waves * SEEDS);
    // Both rules reached the service and were mostly served: a run that fails before sending proves nothing.
    expect(sum.now.ok).toBeGreaterThan(sum.now.failed);
    expect(sum.before.ok).toBeGreaterThan(sum.before.failed);
    expect(sum.now.maxOwn).toBeGreaterThan(0);
    expect(sum.now.failed).toBeLessThanOrEqual(sum.before.failed);
    expect(sum.now.c429).toBeLessThanOrEqual(sum.before.c429);
    expect(sum.now.maxOwn).toBeLessThanOrEqual(4);
  });
});
