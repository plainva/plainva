/**
 * One brake per service account for throttling answers (sync throughput,
 * lever A4).
 *
 * Before this, every request handled a 429 on its own: with four or more
 * requests in flight, each one met the limit, waited its own jittered delay
 * and came back at about the same time as the others, and a request that
 * was refused four times failed. Three failed files in a row then stopped
 * the pull (`MAX_CONSECUTIVE_PULL_FAILURES`). The brake makes every request
 * of the same account hold while the service asked us to wait:
 *
 * - A throttling answer (429, what a provider names, such as Drive's 403
 *   `rateLimitExceeded` or an S3 503 `SlowDown`, and a 503 that carries
 *   `Retry-After`) sets a hold: until `Retry-After` when the service sent
 *   one that asks for a wait (a `0` asks for none), otherwise 1 s, doubled
 *   for each further throttle with no success in between, plus up to 1 s of
 *   jitter (Google's truncated exponential backoff), and never longer than
 *   {@link BRAKE_MAX_HOLD_MS}. A 503 without `Retry-After` may be one broken
 *   path and holds nothing (`fetchWithRetry`).
 * - Served is an answer below 500 that is not a throttle: a 5xx never counts
 *   as the account's progress.
 * - Every request of the account waits out the hold before it is sent.
 * - Holding is not repeating: which answers are retried, and for which kind
 *   of request, stays as `fetchWithRetry` decides (a write is still only
 *   repeated after a 429).
 *
 * The scope is the service account as far as the target can tell without
 * asking the service: the OAuth client (Drive, OneDrive, Dropbox), the
 * server (WebDAV), the bucket (S3). Two vaults on the same account share a
 * brake. Wider than one account, on purpose:
 *
 * - Every account of the device on one OAuth client shares one brake. The
 *   providers also meter per client (Drive's per-project quota, Graph's
 *   per-app limits), and a hold of one account holds the others for at most
 *   {@link BRAKE_MAX_HOLD_MS}: slower, never more requests.
 * - Two users of one WebDAV server share one: servers such as Nextcloud
 *   limit by address, and both come from the same one.
 *
 * A brake lives in one JavaScript context: two desktop windows do not share
 * one.
 *
 * The brake also keeps the account's window (sync throughput, B2): how many
 * of its requests may be on their way at once, shared by every request of
 * the account (listings, downloads, uploads, folders):
 *
 * - It starts at {@link WINDOW_START}. Until the account's first throttle it
 *   grows by one for every answer served, so it doubles with every round of
 *   answers (a slow start, as TCP's): a listing that sends 16 at once, as
 *   Drive's does (A2), is at 16 after twelve answers, and the window lives
 *   with the account across cycles. After a throttle it grows by one for
 *   every {@link WINDOW_GROWTH_EVERY} answers served. Never past the ceiling
 *   the target names (`rateBrakeFor(scope, ceiling)`; without one it stays at
 *   the start).
 * - A throttling answer, and a 503 that says how long, halves it, never below
 *   one. Only the first throttle of a round halves: an answer to a request
 *   sent before the last halving does not halve again, so a burst of refusals
 *   that met one limit counts once.
 * - After a hold, the requests that waited it out do not go all at once: a
 *   request takes its place in the window before it waits out a hold, so at
 *   most the (halved) window goes when the hold ends, and the others follow
 *   one by one as answers come back.
 * - A place is held from before the hold until the answer (or the request's
 *   failure). The answer includes its body wherever the request goes through
 *   `fetchWithTransferTimeout`, which reads the whole body inside `doFetch`:
 *   a download holds its place for its whole transfer, and large downloads
 *   take places of the window from lists and other requests. A request that
 *   hangs holds its place until its own timeout ends it; a native streamed
 *   upload has no timeout here, and holds its place as long as the uploader
 *   takes.
 * - A request must not send another request through the same brake from
 *   inside its own (`doFetch` of `fetchWithRetry`): the inner one would wait
 *   for a place the outer one holds. None of the targets does (the token
 *   refresh goes past the brake).
 */

/** The longest hold one throttling answer sets. */
export const BRAKE_MAX_HOLD_MS = 32_000;
/** The first hold when the service sent no `Retry-After`. */
export const BRAKE_FIRST_HOLD_MS = 1_000;
/** The most jitter added to a hold without `Retry-After`. */
export const BRAKE_JITTER_MS = 1_000;
/** How many requests of an account may be on their way at once to begin with (B2). */
export const WINDOW_START = 4;
/** How many answers served without a throttle widen the window by one. */
export const WINDOW_GROWTH_EVERY = 8;

/**
 * How far each service's window may grow (B2): 16 for every service, the
 * most any caller sends at once today (Drive's listing, A2; downloads send 4,
 * writes one at a time until a number per service is measured, B1). Lower,
 * it would hold back what goes today without a throttle (a WebDAV download
 * window of 16 fell from 255 to 139 files a second at 8 in the model); the
 * window shrinks only where a service throttles. Drive's quota (325 000
 * units a minute per user; a listing costs 100, a read 1) leaves room far
 * beyond it; for the others a measurement on a device may raise it.
 */
export const WINDOW_CEILING = { drive: 16, onedrive: 16, webdav: 16, dropbox: 16, s3: 16 } as const;

/** A place in the account's window; `leave` gives it back (once, however often it is called). */
export interface WindowPlace {
  /** The round of the window the request was sent in (see `noteThrottled`). */
  readonly round: number;
  leave(): void;
}

export class RateBrake {
  private holdUntil = 0;
  private streak = 0;
  private successes = 0;
  private window = WINDOW_START;
  private ceiling = WINDOW_START;
  private servedThisStep = 0;
  private throttledOnce = false;
  private round = 0;
  private onTheirWay = 0;
  private readonly waiting: Array<() => void> = [];

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly random: () => number = Math.random,
  ) {}

  /** How many requests of this account may be on their way at once now. */
  windowSize(): number {
    return this.window;
  }

  /** How many requests of this account hold a place in its window now. */
  inFlight(): number {
    return this.onTheirWay;
  }

  /**
   * Lets the window grow up to `ceiling` (never shrinks one a target named
   * before: two targets of one account share the larger).
   */
  allowUpTo(ceiling: number): void {
    this.ceiling = Math.max(this.ceiling, Math.max(1, Math.floor(ceiling)));
  }

  /**
   * Takes a place in the window, waiting for one first when the window is
   * full (first come, first served). An abort of `signal` while it waits ends
   * the wait with `cancelled()` and takes no place.
   */
  enter(signal: AbortSignal | null, cancelled: () => Error): Promise<WindowPlace> {
    if (signal?.aborted) return Promise.reject(cancelled());
    if (this.onTheirWay < this.window && this.waiting.length === 0) return Promise.resolve(this.place());
    return new Promise<WindowPlace>((resolve, reject) => {
      const go = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(this.place());
      };
      const onAbort = () => {
        const i = this.waiting.indexOf(go);
        if (i >= 0) this.waiting.splice(i, 1);
        reject(cancelled());
        this.wake();
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiting.push(go);
    });
  }

  private place(): WindowPlace {
    this.onTheirWay++;
    let left = false;
    return {
      round: this.round,
      leave: () => {
        if (left) return;
        left = true;
        this.onTheirWay--;
        this.wake();
      },
    };
  }

  /** Hands free places to the requests waiting, in their order. */
  private wake(): void {
    while (this.onTheirWay < this.window && this.waiting.length > 0) this.waiting.shift()!();
  }

  /** How long a request must still hold before it may be sent, in ms. */
  remaining(): number {
    return Math.max(0, this.holdUntil - this.now());
  }

  /** How many answers of this account went through without throttling. */
  progress(): number {
    return this.successes;
  }

  /** An answer that was not a throttle: the service is serving again. */
  noteServed(): void {
    this.successes++;
    this.streak = 0;
    if (this.window < this.ceiling && ++this.servedThisStep >= (this.throttledOnce ? WINDOW_GROWTH_EVERY : 1)) {
      this.window++;
      this.servedThisStep = 0;
      this.wake();
    }
  }

  /**
   * A throttling answer. Sets (or extends, never shortens) the hold and
   * returns how long it now lasts. Halves the window, unless the request was
   * sent in an earlier `round` than the current one (a halving after it was
   * sent has already counted the limit it met); without a round it halves.
   */
  noteThrottled(retryAfterMs: number | null, sentInRound?: number): number {
    if (sentInRound === undefined || sentInRound === this.round) {
      this.window = Math.max(1, Math.floor(this.window / 2));
      this.throttledOnce = true;
      this.round++;
      this.servedThisStep = 0;
    }
    this.streak++;
    // A wait of 0 is no wait asked for (`waitAskedMs`): the hold backs off.
    const hold = retryAfterMs !== null && retryAfterMs > 0
      ? Math.min(BRAKE_MAX_HOLD_MS, retryAfterMs)
      : Math.min(BRAKE_MAX_HOLD_MS, BRAKE_FIRST_HOLD_MS * 2 ** Math.min(this.streak - 1, 16) + Math.round(this.random() * BRAKE_JITTER_MS));
    this.holdUntil = Math.max(this.holdUntil, this.now() + hold);
    return this.remaining();
  }
}

const brakes = new Map<string, RateBrake>();

/**
 * The brake of one service account (see the scope rules above). `ceiling`:
 * how far the account's window may grow (B2); without one it stays at
 * {@link WINDOW_START}.
 */
export function rateBrakeFor(scope: string, ceiling?: number): RateBrake {
  let brake = brakes.get(scope);
  if (!brake) {
    brake = new RateBrake();
    brakes.set(scope, brake);
  }
  if (ceiling !== undefined) brake.allowUpTo(ceiling);
  return brake;
}

/** Tests only: forgets every brake. */
export function resetRateBrakesForTests(): void {
  brakes.clear();
}
