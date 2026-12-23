/**
 * The pauses before a sync that keeps failing is tried again on its own — one
 * definition for every way that asks a server by itself.
 *
 * A sign-in the provider REFUSED is asked again after the first, second and
 * every later refusal in a row (review of `anmelde-urteil`, H1): a pause that
 * only grows asks a server that said no every few minutes, and servers lock a
 * whole household's address after a handful of wrong passwords (Nextcloud:
 * ten in 30 minutes; fail2ban as commonly set up: five in ten). A new sign-in
 * and a run the person asked for are asked at once.
 *
 * Any other failure (a dropped request, a server that is down) is tried again
 * after a pause that doubles from the interval up to `SYNC_BACKOFF_CAP_MS`,
 * and the interval returns with the first run that goes through.
 */
export const REFUSED_SIGN_IN_RETRY_MS = [60 * 60 * 1000, 6 * 60 * 60 * 1000, 24 * 60 * 60 * 1000] as const;

/** The pause after the n-th refused sign-in in a row (1-based). */
export function refusedSignInRetryDelayMs(refusals: number): number {
  return REFUSED_SIGN_IN_RETRY_MS[Math.min(Math.max(1, refusals), REFUSED_SIGN_IN_RETRY_MS.length) - 1]!;
}

/** Upper bound for the growing pause after failures that may pass (a failing server is retried at most this slowly). */
export const SYNC_BACKOFF_CAP_MS = 5 * 60 * 1000;

/** The pause after `failures` failed runs in a row that may pass (0 = the interval itself). */
export function syncBackoffDelayMs(intervalMs: number, failures: number): number {
  return failures > 0 ? Math.min(intervalMs * 2 ** failures, SYNC_BACKOFF_CAP_MS) : intervalMs;
}
