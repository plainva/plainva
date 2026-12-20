import { FatalSyncProtocolError } from "../settingsSync/errors.js";
import { connectionFailureCode } from "./connectionFailure.js";
import { parseRetryAfterMs } from "./httpRetry.js";
import { withoutParseExcerpt } from "../parseErrorText.js";

/**
 * Is a failure worth waiting out, or is it an answer? (mobile round 3.)
 *
 * Lives on its own since N1/S2, because the PIM worker needs the same
 * question. It used to sit inside `SyncWorker`, and the calendar side had no
 * classification at all: every throw became a string beside the account, so a
 * revoked sign-in and a dropped request looked identical — and a dead account
 * kept spending a network round every cycle, forever. Two classifiers would
 * have drifted; one is the point of this file.
 *
 * `SyncWorker` re-exports both symbols, so every existing import keeps working.
 */

/** Never let an empty WebView/native rejection degrade into a blank dialog. */
/**
 * Never with the piece of input a parse failure quoted (finding 2026-12-19):
 * the text is shown and kept, and the verdicts below read the same text a
 * kept one has, so a word only a parse failure quoted (`"Unauthorized"`) never
 * decides a sign-in, before or after it was kept.
 */
export function syncErrorMessage(error: unknown): string {
  return withoutParseExcerpt(rawSyncErrorMessage(error));
}

function rawSyncErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    const code = String((error as { code?: unknown }).code ?? "").trim();
    const message = String((error as { message?: unknown }).message ?? "").trim();
    if (code && message) return `${code}: ${message}`;
    if (message || code) return message || code;
  }
  return "Sync failed without error details; Plainva will retry automatically.";
}

/** A failure that the next attempt can plausibly survive, or one that needs a
 * human. See `classifySyncError`. */
export type SyncErrorKind = "transient" | "fatal";

/** A provider can identify a temporary cause even behind a normally fatal status. */
export class SyncProviderError extends Error {
  constructor(message: string, public readonly status: number, public readonly transient = false, public readonly retryAfterMs?: number) {
    super(message); this.name = "SyncProviderError";
  }
}

/**
 * The remote folder of a vault that HAS synced before cannot be found. Creating
 * a fresh one would be the quiet way into "every known file is missing"
 * (finding 2026-09-20), so the target refuses and the shell offers the folder
 * picker. Always fatal: waiting does not bring a folder back.
 */
export class SyncRootMissingError extends Error {
  constructor(public readonly root: string, provider: string) {
    super(`${provider} has no folder "${root}", and this vault has synced before. Plainva did not create a new one — choose the existing destination in the sync settings.`);
    this.name = "SyncRootMissingError";
  }
}

/**
 * One remote file this device can never take in - the provider refuses its
 * bytes (Google Drive: a file flagged as abusive, or one with no downloadable
 * content). Retrying does not change the answer, so the sync skips the file,
 * names it, and goes on with the rest: one such file must never hold up a
 * whole vault (device finding 2026-10-27).
 */
export class UnsyncableFileError extends Error {
  constructor(public readonly path: string, public readonly reason: string) {
    super(`${path} cannot be synced: ${reason}`);
    this.name = "UnsyncableFileError";
  }
}

/** Keep a server's retry delay when a provider turns a response into an error. */
export function syncHttpError(message: string, response: Response): SyncProviderError {
  return new SyncProviderError(message, response.status, false, parseRetryAfterMs(response.headers?.get?.("Retry-After") ?? null) ?? undefined);
}

/**
 * A request that never got an answer (finding 2026-09-24).
 *
 * "error sending request for url (…)" is how reqwest/hyper — the desktop's HTTP
 * stack — reports a request that failed before any response: DNS, a dropped
 * or refused connection, a network switch mid-flight. None of the network
 * words below appear in it, so it counted as FATAL, and the PIM worker parked
 * a Google account on it for days until someone signed in again. There is no
 * HTTP status behind it either: a number in the URL (`maxResults=500`) must not
 * pass for one. A certificate problem arrives in the same wrapper and is caught
 * earlier by `connectionFailureCode`, so it stays fatal.
 */
export function isRequestSendFailure(error: unknown): boolean {
  const text = syncErrorMessage(error).toLowerCase();
  return /error sending request|client error \((?:connect|sendrequest)\)/.test(text);
}

/**
 * The local database could not take a write right now.
 *
 * SQLite answers "database is locked" (SQLITE_BUSY, code 5) or "database table
 * is locked" (SQLITE_LOCKED, code 6) when another connection holds the write
 * lock longer than the busy timeout — the indexer in the middle of a large
 * batch is the ordinary case. Nothing is wrong with the account and nothing is
 * wrong with the provider; the next attempt finds the lock gone. None of the
 * network words below appear in the sentence, so it counted as FATAL, and the
 * calendar worker parked an account on it until someone refreshed by hand.
 */
export function isLocalStoreBusy(error: unknown): boolean {
  const text = syncErrorMessage(error).toLowerCase();
  return /database (?:table )?is locked|sqlite_busy|sqlite_locked|database is busy/.test(text);
}

/** The provider's own words for "this sign-in no longer works". */
const SIGN_IN_WORDS =
  /invalid[_ -]?grant|invalid[_ -]client|unauthori[sz]ed|unauthenticated|invalid credentials|insufficient ?permissions?|no_stored_sign_in|aadsts(?:50173|700082|900144)|account is not connected|does not grant its required permissions/;

/**
 * Is the SIGN-IN what failed? (decision E7, plan Befunde 2026-10-06.)
 *
 * The calendar worker parks an account only on this: an expired or revoked
 * authorisation does not heal by being asked again, everything else does or
 * may. `classifySyncError` cannot answer it — its "fatal" also covers a 403 on
 * one calendar, a 404 and every sentence it does not recognise, and parking on
 * those is how a whole account went quiet over one unreadable calendar.
 *
 * A 401 counts wherever it comes from; the number is only read outside of
 * URLs, so `maxResults=401` in an unanswered request does not pass for one.
 */
export function isSignInFailure(error: unknown): boolean {
  if (isRequestSendFailure(error) || isLocalStoreBusy(error)) return false;
  if ((error as { status?: unknown } | null)?.status === 401) return true;
  const text = syncErrorMessage(error).toLowerCase();
  if (SIGN_IN_WORDS.test(text) || tokenGone(text)) return true;
  return /\b401\b/.test(withoutUrls(text));
}

function tokenGone(text: string): boolean {
  return text.split(/[\r\n\u2028\u2029]/).some(line => { const token = line.indexOf("token"); return token >= 0 && /revoked|expired/.test(line.slice(token + 5)); });
}

/** Drops every `scheme://…` run up to the next whitespace or bracket. Linear. */
function withoutUrls(text: string): string {
  let out = "";
  let from = 0;
  for (;;) {
    const at = text.indexOf("://", from);
    if (at < 0) return out + text.slice(from);
    let start = at;
    while (start > from && /[a-z0-9+.-]/.test(text[start - 1]!)) start--;
    let end = at + 3;
    while (end < text.length && !/[\s()<>"']/.test(text[end]!)) end++;
    out += text.slice(from, start);
    from = end;
  }
}

/**
 * Is this failure worth waiting out, or is it an answer?
 *
 * Until round 3 of the mobile rework the worker had no such question: EVERY
 * throw became the state `error` with the raw provider string beside it. A
 * phone changes network constantly, so a dropped request, a 503 or a token
 * refresh caught mid-rotation produced the same red message as a revoked
 * account — and because the backoff retries within five minutes, the message
 * was usually gone by the time anyone looked. What the maintainer reported was
 * not a Drive fault; it was Plainva treating the first failed attempt as a
 * final result.
 *
 * Deliberately conservative: anything not recognised as temporary counts as
 * fatal, so a genuinely broken connection is never hidden behind "retrying".
 * The one thing this must never do is stay quiet about a revoked access.
 */
export function classifySyncError(error: unknown): SyncErrorKind {
  // A protocol/manifest refusal is the definition of "needs a human".
  if (error instanceof FatalSyncProtocolError) return "fatal";
  const connection = connectionFailureCode(error);
  if (connection?.startsWith("TLS_") || connection === "HTTP_ORIGIN_BLOCKED") return "fatal";

  const name = error instanceof Error ? error.name : "";
  const text = syncErrorMessage(error).toLowerCase();

  // Authentication is fatal even when it arrives wrapped in a 5xx-looking
  // sentence: `invalid_grant` means the refresh token is gone for good.
  if (/invalid[_ -]?grant|unauthori[sz]ed/.test(text) || tokenGone(text)) return "fatal";

  // The local database being busy is the one failure that has nothing to do
  // with the other side at all (plan Befunde 2026-10-06, K1).
  if (isLocalStoreBusy(error)) return "transient";

  if (error instanceof AggregateError && error.errors.length > 0)
    return error.errors.every(cause => classifySyncError(cause) === "transient") ? "transient" : "fatal";

  // Only a provider's parsed cause can override its HTTP status. This also
  // survives the worker's consecutive-file-failure wrapper.
  const provider = error instanceof SyncProviderError ? error
    : error instanceof Error && error.cause instanceof SyncProviderError ? error.cause : undefined;
  if (provider?.transient) return "transient";

  // Sent, never answered: waiting is exactly what fixes it.
  if (isRequestSendFailure(error)) return "transient";

  // An explicit status wins over any wording. `status` is what a thrown
  // Response-like error carries; the providers also put the code in the text.
  const status =
    typeof (error as { status?: unknown })?.status === "number"
      ? ((error as { status: number }).status)
      : Number(/\b(4\d\d|5\d\d)\b/.exec(text)?.[1] ?? NaN);
  if (Number.isFinite(status)) {
    if (status === 408 || status === 429 || (status >= 500 && status <= 599)) return "transient";
    return "fatal";
  }

  if (name === "AbortError" || name === "TimeoutError") return "transient";
  return /timed out|timeout|abort|network|offline|failed to fetch|load failed|connection|socket|dns|econn|enotfound|etimedout|eai_again|temporarily/.test(
    text,
  )
    ? "transient"
    : "fatal";
}

/**
 * Consecutive temporary failures before the worker stops calling it temporary
 * (maintainer decision E4, round 3): roughly ten minutes of quiet self-healing
 * on the mobile backoff before anyone is bothered.
 */
