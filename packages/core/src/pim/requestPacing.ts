/**
 * Pacing for the calendar targets' requests: how many may be in flight at
 * once, and what a throttled READ does.
 *
 * A throttled answer used to end the calendar's pull as a failure, which the
 * worker then paused for two, four, eight minutes — the calendar stood still
 * although the provider had only asked for a moment. Now a read that is
 * throttled waits as the provider says (`Retry-After`) or, without that, an
 * exponential backoff with full jitter, and is asked again — at most
 * `PIM_THROTTLE_ATTEMPTS` times in all, and never longer than
 * `PIM_THROTTLE_MAX_WAIT_MS` at a time: a provider that asks for longer gets
 * its answer handed on, and the worker's own pause takes over.
 *
 * Writes are never repeated here. A throttled write is answered exactly as
 * before (the caller sees the 429), so nothing reaches a provider that did
 * not reach it before; the rules of `docs/engineering/Calendar_Create_Tries.md`
 * stay with the write paths alone.
 */
import { parseRetryAfterMs, retryDelayMs } from "../sync/httpRetry.js";

/** Attempts of one read in all, the first included. */
export const PIM_THROTTLE_ATTEMPTS = 4;
/** The longest single wait; a longer Retry-After is handed on as the answer. */
export const PIM_THROTTLE_MAX_WAIT_MS = 60_000;

export interface PimPacingOptions {
  /** Injection point for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injection point for tests (defaults to Math.random). */
  random?: () => number;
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

/**
 * Runs one request; a READ whose answer `isThrottled` names is asked again
 * after the wait described above. `send` must build a fresh request per call.
 */
export async function paced(
  send: () => Promise<Response>,
  read: boolean,
  isThrottled: (res: Response) => Promise<boolean>,
  opts: PimPacingOptions = {}
): Promise<Response> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    const res = await send();
    if (!read || attempt >= PIM_THROTTLE_ATTEMPTS || !(await isThrottled(res))) return res;
    const header = res.headers?.get?.("Retry-After") ?? null;
    const asked = parseRetryAfterMs(header);
    if (asked !== null && asked > PIM_THROTTLE_MAX_WAIT_MS) return res;
    const wait = asked ?? retryDelayMs(attempt, null, { baseDelayMs: 1000, maxDelayMs: 16_000, random: opts.random });
    await res.body?.cancel().catch(() => {});
    await sleep(wait);
  }
}
