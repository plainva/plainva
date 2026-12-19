/**
 * Pacing for the calendar targets' requests: how many may be in flight at
 * once, and what a throttled READ does.
 *
 * A throttled answer used to end the calendar's pull as a failure, which the
 * worker then paused for two, four, eight minutes — the calendar stood still
 * although the provider had only asked for a moment. Now a read that is
 * throttled waits as the provider says (`Retry-After`) or, without that, an
 * exponential backoff with full jitter (at most 1, 2 and 4 s), and is asked
 * again — at most `PIM_THROTTLE_ATTEMPTS` times in all.
 *
 * The waiting is bounded so that a throttled cycle ends in bounded time and
 * never worse than it did before (review kalender-abruf, round 1, H1):
 *
 * - one wait is at most `PIM_THROTTLE_MAX_WAIT_MS`; a provider that asks for
 *   longer gets its answer handed on at once, and the worker's own pause
 *   takes over;
 * - all waits of one target together are at most `PIM_THROTTLE_BUDGET_MS`
 *   (a `ThrottleBudget` per target; both shells build one target per account
 *   and cycle, so this is the account's budget for the cycle). Once spent,
 *   every further throttled answer is handed on at once — exactly what the
 *   pull did before, so what reaches the cache is then what it was before;
 * - an `AbortSignal` ends a wait at once and hands the throttled answer on.
 *
 * Writes are never repeated here. A throttled write is answered exactly as
 * before (the caller sees the 429), so nothing reaches a provider that did
 * not reach it before; the rules of `docs/engineering/Calendar_Create_Tries.md`
 * stay with the write paths alone.
 */
import { parseRetryAfterMs, retryDelayMs } from "../sync/httpRetry.js";

/** Attempts of one read in all, the first included. */
export const PIM_THROTTLE_ATTEMPTS = 4;
/**
 * The longest single wait; a longer Retry-After is handed on as the answer.
 * Ten seconds covers a provider's short "slow down" (Google names no
 * Retry-After and the backoff here tops out at 4 s; Graph names one per
 * answer) and stays well inside the two-minute cadence.
 */
export const PIM_THROTTLE_MAX_WAIT_MS = 10_000;
/**
 * All waits of one target (one account in one cycle) together. Thirty
 * seconds is a quarter of the cadence: a throttled account delays the cycle
 * by at most that, and the next tick still finds the cycle done.
 */
export const PIM_THROTTLE_BUDGET_MS = 30_000;
/** The backoff without Retry-After: full jitter under 1, 2, 4 s. */
const BACKOFF_BASE_MS = 1000;
const BACKOFF_MAX_MS = 4000;

export interface PimPacingOptions {
  /** Injection point for tests; must end early when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Injection point for tests (defaults to Math.random). */
  random?: () => number;
  /** Ends every wait at once (the worker stopping). */
  signal?: AbortSignal;
  /** All waits of the target together (default `PIM_THROTTLE_BUDGET_MS`). */
  budgetMs?: number;
}

/** The waiting time a target may still spend; shared by all its requests. */
export class ThrottleBudget {
  private left: number;

  constructor(ms: number = PIM_THROTTLE_BUDGET_MS) {
    this.left = ms;
  }

  /** Takes `ms` when that much is left; otherwise takes nothing. */
  take(ms: number): boolean {
    if (ms > this.left) return false;
    this.left -= ms;
    return true;
  }

  get remainingMs(): number {
    return this.left;
  }
}

/** At most `limit` calls of `run` at once; the rest wait in arrival order. */
export class RequestGate {
  private active = 0;
  private waiting: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((resolve) => this.waiting.push(resolve));
    else this.active++;
    try {
      return await fn();
    } finally {
      const next = this.waiting.shift();
      // The slot passes straight to the next in line, so `active` never dips
      // and a newcomer cannot overtake someone already waiting.
      if (next) next();
      else this.active--;
    }
  }
}

const NULL_BODY = new Set([101, 103, 204, 205, 304]);

/**
 * The answer read to its end. A request holds its slot until then: the
 * provider counts a request as in flight until its body is delivered, not
 * until the headers arrive.
 */
export async function readToEnd(res: Response): Promise<Response> {
  const body = NULL_BODY.has(res.status) ? null : await res.arrayBuffer();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}

/**
 * Runs one request; a READ whose answer `isThrottled` names is asked again
 * after the wait described above, taken from `budget`. `send` must build a
 * fresh request per call.
 */
export async function paced(
  send: () => Promise<Response>,
  read: boolean,
  isThrottled: (res: Response) => Promise<boolean>,
  opts: PimPacingOptions = {},
  budget: ThrottleBudget = new ThrottleBudget(opts.budgetMs)
): Promise<Response> {
  const sleep = opts.sleep ?? abortableSleep;
  for (let attempt = 1; ; attempt++) {
    const res = await send();
    if (!read || attempt >= PIM_THROTTLE_ATTEMPTS || opts.signal?.aborted || !(await isThrottled(res))) return res;
    const asked = parseRetryAfterMs(res.headers?.get?.("Retry-After") ?? null);
    if (asked !== null && asked > PIM_THROTTLE_MAX_WAIT_MS) return res;
    const wait = asked ?? retryDelayMs(attempt, null, { baseDelayMs: BACKOFF_BASE_MS, maxDelayMs: BACKOFF_MAX_MS, random: opts.random });
    if (!budget.take(wait)) return res;
    await sleep(wait, opts.signal);
    if (opts.signal?.aborted) return res;
    await res.body?.cancel().catch(() => {});
  }
}
