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
 *   `rateLimitExceeded`, and a 503 that carries `Retry-After`) sets a hold:
 *   until `Retry-After` when the service sent one, otherwise 1 s, doubled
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
 */

/** The longest hold one throttling answer sets. */
export const BRAKE_MAX_HOLD_MS = 32_000;
/** The first hold when the service sent no `Retry-After`. */
export const BRAKE_FIRST_HOLD_MS = 1_000;
/** The most jitter added to a hold without `Retry-After`. */
export const BRAKE_JITTER_MS = 1_000;

export class RateBrake {
  private holdUntil = 0;
  private streak = 0;
  private successes = 0;

  constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly random: () => number = Math.random,
  ) {}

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
  }

  /**
   * A throttling answer. Sets (or extends, never shortens) the hold and
   * returns how long it now lasts.
   */
  noteThrottled(retryAfterMs: number | null): number {
    this.streak++;
    const hold = retryAfterMs !== null
      ? Math.min(BRAKE_MAX_HOLD_MS, retryAfterMs)
      : Math.min(BRAKE_MAX_HOLD_MS, BRAKE_FIRST_HOLD_MS * 2 ** Math.min(this.streak - 1, 16) + Math.round(this.random() * BRAKE_JITTER_MS));
    this.holdUntil = Math.max(this.holdUntil, this.now() + hold);
    return this.remaining();
  }
}

const brakes = new Map<string, RateBrake>();

/** The brake of one service account (see the scope rules above). */
export function rateBrakeFor(scope: string): RateBrake {
  let brake = brakes.get(scope);
  if (!brake) {
    brake = new RateBrake();
    brakes.set(scope, brake);
  }
  return brake;
}

/** Tests only: forgets every brake. */
export function resetRateBrakesForTests(): void {
  brakes.clear();
}
