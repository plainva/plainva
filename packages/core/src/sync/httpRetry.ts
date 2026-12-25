/**
 * Operation-classified HTTP retry (hardening P3.2). No provider had ANY
 * 429/Retry-After handling — a burst hitting a rate limit cascaded straight
 * into the failure breaker. Rules:
 *
 * - 429: the server did NOT execute the request — retry for EVERY kind,
 *   honoring Retry-After (seconds or HTTP date) when present.
 * - 5xx and network errors (fetch rejection): retry ONLY `read` operations
 *   (listings, downloads, PROPFIND). A write/structural request may have been
 *   executed before the failure surfaced — blind repetition risks duplicate
 *   creates/moves/deletes; those keep flowing through the queue's own
 *   retry-next-cycle semantics instead.
 *
 * Backoff: exponential with full jitter, capped; Retry-After wins when the
 * server sent one.
 *
 * With a {@link RateBrake} (sync throughput, lever A4), a throttling answer
 * holds every request of the same service account instead of only the one
 * that met it, and the wait comes from the brake:
 *
 * - Pacing (429, or what the provider names, such as Drive's 403
 *   `rateLimitExceeded`): holds the account, and the attempt is not counted
 *   against `maxAttempts` while other requests of the account were served in
 *   the meantime (the account makes progress, the service only paces it), at
 *   most `maxFreeRetries` times per request.
 * - A 503 holds the account only when it says how long (`Retry-After`), and
 *   is always counted: a 503 without it may be one broken path, which must
 *   neither hold the others nor be tried more than `maxAttempts` times.
 * - Served is an answer below 500 that is not pacing; a 5xx is neither
 *   served nor pacing, so it never counts as the account's progress.
 *
 * With a brake, every attempt also takes a place in the account's window
 * (sync throughput, B2; see `rateBrake.ts`): before it waits out a hold,
 * until its answer is classified. A wait for a place ends at once on an
 * abort, as every other wait here, and spends no attempt.
 *
 * Which answers are repeated for which kind of request does not change. A
 * `signal` that aborts ends every wait at once (a hold, a backoff) with
 * {@link TransferCancelledError}, and no further attempt is sent.
 *
 * The signal's way is laid but not used yet. The authenticated request of
 * Drive, OneDrive and Dropbox and the buffered request of WebDAV pass the
 * `signal` of their request on, the streamed uploads of Drive and Dropbox
 * included (the native uploader itself cannot be stopped, only the waits
 * around it). No signal reaches: S3 (its signed request takes none), the
 * streamed upload of WebDAV and the upload session of OneDrive (a push
 * carries none), and the token refresh of Drive (one refresh serves every
 * waiting request, so one request's abort must not end it for the others).
 * No caller of the five targets sets a signal today; only
 * `fetchWithTransferTimeout` reads it besides this function. A sync cycle
 * stops between operations (`isAborted` of `processQueue` and the worker's
 * `alive()`), and a close past its deadline fences the vault's database and
 * storage (`callOff.ts`), which does not wait for the network. So a request
 * held by the brake still sits out its waits before that fence or the next
 * check stops its cycle: each hold before an attempt waits at most 8 rounds
 * of up to 32 s (`BRAKE_MAX_HOLD_MS`), and a request makes at most
 * `maxAttempts` + `maxFreeRetries` attempts (4 + 16 by default). Whoever
 * hands a target a signal (a cancel button, a close that should not wait)
 * ends those waits at once through this path.
 */

import type { RateBrake } from "./rateBrake.js";
import { discardResponse, TransferCancelledError } from "./transferTimeout.js";

export type HttpOpKind = "read" | "write";

export interface HttpRetryOptions {
  maxAttempts?: number;
  /** Provider-specific temporary responses; used only for read operations. */
  retryableReadResponse?: (response: Response) => Promise<boolean>;
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Injection point for tests. */
  sleep?: (ms: number) => Promise<void>;
  /** Injection point for tests (defaults to Math.random). */
  random?: () => number;
  /** The service account's brake (lever A4); without one, every request backs off on its own as before. */
  brake?: RateBrake;
  /**
   * Answers the provider names as throttling besides 429 and 503, such as
   * Drive's 403 `rateLimitExceeded`. They set the brake; whether they are
   * repeated is still decided by `retryableReadResponse` (reads only).
   */
  throttledResponse?: (response: Response) => Promise<boolean>;
  /** With a brake: how many throttled attempts per request may go uncounted while the account makes progress. */
  maxFreeRetries?: number;
  /** The caller's cancellation: ends a wait at once and sends no further attempt. */
  signal?: AbortSignal | null;
}

/** The most throttled attempts per request that go uncounted while the account makes progress. */
export const DEFAULT_MAX_FREE_RETRIES = 16;

const RETRYABLE_READ_STATUS = new Set([500, 502, 503, 504]);

/**
 * How long a `Retry-After` asks to wait, in ms, or null when it asks for no
 * wait: no header, one that does not parse, `0`, or a date already past. A
 * zero is read as none (sync throughput, follow-up 3 to A): a service that
 * answers a throttle with `Retry-After: 0` would otherwise be asked again at
 * once, as often as the account is served meanwhile.
 */
export function waitAskedMs(value: string | null, now: number = Date.now()): number | null {
  const ms = parseRetryAfterMs(value, now);
  return ms !== null && ms > 0 ? ms : null;
}

/** Parses a Retry-After header (delta-seconds or HTTP date) into ms, or null. */
export function parseRetryAfterMs(value: string | null, now: number = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - now);
  return null;
}

export function retryDelayMs(
  attempt: number,
  retryAfter: string | null,
  opts: HttpRetryOptions = {}
): number {
  const base = opts.baseDelayMs ?? 1000;
  const max = opts.maxDelayMs ?? 30_000;
  const fromHeader = waitAskedMs(retryAfter);
  if (fromHeader !== null) return Math.min(max, fromHeader);
  const random = opts.random ?? Math.random;
  const ceiling = Math.min(max, base * 2 ** (attempt - 1));
  return Math.round(random() * ceiling); // full jitter
}

/**
 * Runs `doFetch` with the retry rules above. `doFetch` must build a FRESH
 * request per call (bodies of consumed requests cannot be replayed).
 */
export async function fetchWithRetry(
  doFetch: () => Promise<Response>,
  kind: HttpOpKind,
  opts: HttpRetryOptions = {}
): Promise<Response> {
  const maxAttempts = opts.maxAttempts ?? 4;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const brake = opts.brake;
  const maxFree = opts.maxFreeRetries ?? DEFAULT_MAX_FREE_RETRIES;
  const signal = opts.signal ?? null;
  const pause = (ms: number) => waitUnlessCancelled(ms, sleep, signal);
  let attempt = 0;
  let free = 0;
  while (true) {
    throwIfCancelled(signal);
    // The account's window (B2): a place is taken before the hold is waited
    // out, so that after a hold no more than the window go at once.
    const place = brake ? await brake.enter(signal, () => new TransferCancelledError(signal?.reason)) : null;
    try {
      // An abort during the hold ends it with the error (waitUnlessCancelled).
      if (brake) await holdWhileBraked(brake, pause);
    } catch (err) {
      place?.leave();
      throw err;
    }
    attempt++;
    const progressBefore = brake?.progress() ?? 0;
    let res: Response;
    try {
      res = await doFetch();
    } catch (err) {
      place?.leave();
      if (err instanceof TransferCancelledError) throw err;
      // Network-level failure: the request may never have left — but for a
      // write we cannot know, so only reads retry.
      if (kind === "read" && attempt < maxAttempts) {
        await pause(retryDelayMs(attempt, null, opts));
        continue;
      }
      throw err;
    }
    let retryAfter: string | null;
    let uncounted = false;
    // The place goes back whatever reading the answer throws, its headers
    // included (review 2 of sync-durchsatz B: a throwing `headers.get` kept it).
    try {
      retryAfter = res.headers?.get?.("Retry-After") ?? null;
      if (brake) {
        const pacing = res.status === 429 || (await opts.throttledResponse?.(res)) === true;
        const busyFor = res.status === 503 ? waitAskedMs(retryAfter) : null;
        if (pacing) {
          brake.noteThrottled(waitAskedMs(retryAfter), place?.round);
          uncounted = brake.progress() > progressBefore && free < maxFree;
        } else if (busyFor !== null) {
          brake.noteThrottled(busyFor, place?.round);
        } else if (res.status < 500) {
          brake.noteServed();
        }
      }
    } finally {
      place?.leave();
    }
    if (res.status === 429 && (attempt < maxAttempts || uncounted)) {
      discardResponse(res);
      if (brake) {
        if (uncounted) { attempt--; free++; }
        continue; // the hold at the top of the loop is the wait
      }
      await pause(retryDelayMs(attempt, retryAfter, opts));
      continue;
    }
    if (kind === "read" && (attempt < maxAttempts || uncounted) && (RETRYABLE_READ_STATUS.has(res.status) || await opts.retryableReadResponse?.(res))) {
      discardResponse(res);
      if (uncounted) { attempt--; free++; }
      if (brake && brake.remaining() > 0) continue; // the hold at the top of the loop is the wait
      await pause(retryDelayMs(attempt, retryAfter, opts));
      continue;
    }
    return res;
  }
}

/** Waits out the brake's hold; a hold another request extends meanwhile is waited out too (a bounded number of times). */
async function holdWhileBraked(brake: RateBrake, pause: (ms: number) => Promise<void>): Promise<void> {
  for (let round = 0; round < 8; round++) {
    const wait = brake.remaining();
    if (wait <= 0) return;
    await pause(wait);
  }
}

function throwIfCancelled(signal: AbortSignal | null): void {
  if (signal?.aborted) throw new TransferCancelledError(signal.reason);
}

/** `sleep(ms)`, ended at once by the signal (TransferCancelledError). */
async function waitUnlessCancelled(ms: number, sleep: (ms: number) => Promise<void>, signal: AbortSignal | null): Promise<void> {
  throwIfCancelled(signal);
  if (!signal) return sleep(ms);
  let onAbort = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new TransferCancelledError(signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    await Promise.race([sleep(ms), cancelled]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}
