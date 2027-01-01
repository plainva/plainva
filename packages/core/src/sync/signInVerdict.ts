import { isLocalStoreBusy, isRequestSendFailure, syncErrorMessage } from "./errorKind.js";
import { saysNoAnswer } from "./noAnswer.js";

/**
 * Did the SIGN-IN say no? One answer for every account a vault holds: the
 * calendar and task worker, mail, file sync and the account surfaces of both
 * shells read it here (finding 2026-12-18).
 *
 * Until now two word lists answered it — `isSignInFailure` in the core and
 * `classifyAuthError` in the UI — and both answered "yes" too readily. A
 * keychain that could not be read, a mail server answering "try again later"
 * (SMTP 454) and a dropped connection in the middle of an IMAP AUTHENTICATE
 * all ended as "sign in again", and the calendar worker parked the account on
 * them. What the maintainer saw on the phone was exactly that: first the
 * message to reconnect, then the account syncing after all.
 *
 * The rule: `rejected` only when the sign-in service said no in so many
 * words, or when it is proven that no sign-in is stored. Never for an answer
 * that did not come, a server that is busy, or a lookup that failed.
 *
 * - `rejected`: the stored sign-in is no longer accepted (or there is none).
 *   Connecting the account again is the fix; asking again is not.
 * - `transient`: nothing was decided about the sign-in. Asking again is the fix.
 * - `config`: the app registration is wrong (client id, redirect, an API
 *   switched off in the person's own project). A trip to the console.
 * - `unknown`: no sign-in failure recognised. Whatever else the error says is
 *   for the caller's other classifiers (`classifySyncError`).
 */
export type SignInVerdict = "rejected" | "transient" | "config" | "unknown";

/** The verdict and the rule that gave it: a short code, no address, no secret. */
export interface SignInJudgement {
  verdict: SignInVerdict;
  /** Which rule decided, for "Info & Diagnose" (e.g. `invalid_grant`, `lookup`, `http_401`). */
  reason: string;
}

/**
 * The stable marker of a failed LOOKUP of a sign-in: the keychain could not be
 * read, the account registry did not load. It is no answer about the sign-in
 * at all. Kept in the message so it survives the trip through the PIM cache,
 * where failures are stored as plain text.
 */
export const SIGN_IN_LOOKUP_FAILED = "sign_in_lookup_failed";

/**
 * Thrown where a sign-in could not be looked up. Before, every such place
 * caught the failure and went on as if there were no sign-in — which then
 * became `no_stored_sign_in`, the one sentence that proves there is none.
 */
export class SignInLookupError extends Error {
  constructor(cause: unknown) {
    super(`${SIGN_IN_LOOKUP_FAILED}: ${lookupCauseText(cause)}`);
    this.name = "SignInLookupError";
  }
}

/**
 * The marker of a sign-in that could not be read for a long time in a row
 * (coordination 2026-12-18): one failed lookup is a moment — a keychain that
 * has not woken up yet — and says nothing; the same failure again and again
 * over a quarter of an hour is an entry that is gone, damaged or locked away,
 * and staying silent would leave the account never syncing without a word.
 * It is said as what it is — the sign-in could not be read — never as
 * "expired": the verdict stays `transient`, no "sign in again" is offered by
 * it, and the account keeps being asked, so it heals by itself.
 */
export const SIGN_IN_UNREADABLE = "sign_in_unreadable";

/** How many failed lookups in a row, over how long, before a sign-in counts as unreadable. */
export const SIGN_IN_UNREADABLE_AFTER = { failures: 4, ms: 15 * 60_000 } as const;

/**
 * Counts failed lookups per account, in a row. `failed` answers whether the
 * failure is now to be said (both thresholds reached); any other outcome of an
 * attempt — success, or a failure that got past the lookup — ends the row.
 */
export class SignInLookupStreak {
  private rows = new Map<string, { first: number; failures: number }>();

  failed(key: string, now: number): boolean {
    const row = this.rows.get(key) ?? { first: now, failures: 0 };
    row.failures += 1;
    this.rows.set(key, row);
    return row.failures >= SIGN_IN_UNREADABLE_AFTER.failures && now - row.first >= SIGN_IN_UNREADABLE_AFTER.ms;
  }

  ended(key: string): void {
    this.rows.delete(key);
  }
}

/** Whether a failure says the sign-in has been unreadable for a long time (`SignInLookupStreak`). */
export function isSignInUnreadable(error: unknown): boolean {
  return syncErrorMessage(error).includes(SIGN_IN_UNREADABLE);
}

/**
 * What of the cause is kept: its kind, never its words (review of
 * `anmelde-urteil`, F3). A damaged keychain entry fails in `JSON.parse`, and
 * the engines quote the start of the input in that message: the start of the
 * stored secret. The text travels into "Info & Diagnose" and the cache, so
 * only the error's name and a short code of its own go along.
 */
function lookupCauseText(cause: unknown): string {
  const name = cause instanceof Error && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(cause.name) ? cause.name : typeof cause;
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" && /^[A-Za-z0-9_.-]{1,40}$/.test(code) ? `${name} (${code})` : name;
}

/**
 * A mail server's refusal FOR NOW while authenticating: SMTP 454 or 421, an
 * IMAP `NO [UNAVAILABLE]`, "too many simultaneous connections". Shared with
 * the desktop's Rust transports, which write the same constant.
 */
export const MAIL_AUTH_UNAVAILABLE = "MAIL_AUTH_UNAVAILABLE";

/** Specific, unambiguous words of a rejected or absent sign-in. Checked first. */
const REJECTED: ReadonlyArray<readonly [string, RegExp]> = [
  ["invalid_grant", /invalid[_ -]?grant/],
  ["aadsts50173", /aadsts50173/],
  ["aadsts700082", /aadsts700082/],
  // Microsoft's answer to a refresh whose body carries no refresh_token: by the
  // time a person sees it, the stored sign-in is gone (finding 2026-07-30).
  ["aadsts900144", /aadsts900144/],
  ["token_expired", /token_expired/],
  ["token_revoked", /token_revoked/],
  // Dropbox's words for an access token it no longer takes.
  ["token_invalid", /(?:expired|invalid)[_ -](?:access[_ -])?token/],
  ["no_stored_sign_in", /no_stored_sign_in/],
  ["not_connected", /account is not connected/],
  ["mail_oauth_rejected", /mail_oauth_rejected/],
  ["scope_missing", /does not grant its required permissions|insufficient ?permissions?/],
  ["unauthenticated", /\bunauthenticated\b/],
  ["invalid_credentials", /invalid credentials/],
];

/** The app registration, not the sign-in. Checked before the generic 401 words. */
const CONFIG: ReadonlyArray<readonly [string, RegExp]> = [
  ["invalid_client", /invalid[_ -]client/],
  // Google's answer for a client the owner deleted: signing in again cannot help.
  ["deleted_client", /deleted[_ -]client/],
  ["unauthorized_client", /unauthori[sz]ed[_ -]client/],
  ["redirect_uri", /redirect_uri/],
  ["aadsts7000218", /aadsts7000218/],
  ["aadsts700016", /aadsts700016/],
  ["aadsts90023", /aadsts90023/],
  ["unsupported_grant_type", /unsupported_grant_type/],
  ["api_disabled", /accessnotconfigured|service_disabled|has not been used in project/],
  ["invalid_scope", /invalid_scope/],
];

/**
 * No answer, or an answer that says "later". A runtime's own sentence for "no
 * answer" is read from `noAnswer.ts`; one whose answer broke off (`breaksOff`)
 * is not, and stays "unknown" as before, for the sync classifier to decide.
 */
const TRANSIENT_WORDS =
  /timed out|timeout|\babort|network|offline|connection (?:reset|refused|closed|lost|aborted)|socket|\bdns\b|\beconn|enotfound|etimedout|eai_again|temporar|try again|broken pipe|unexpected eof|too many (?:simultaneous )?connections/;

/**
 * The verdict for one failure, and why. Pure; never throws.
 *
 * Order matters and is the whole point: a failed lookup, an unanswered
 * request and a busy server are decided BEFORE any word that could read as a
 * rejection, because the sentences that wrap them may quote one ("…while
 * renewing an unauthorized token…"). The specific rejection codes come next,
 * then the registration, and only then the generic 401: a 401 from the token
 * endpoint with `invalid_client` is a registration problem.
 */
export function judgeSignIn(error: unknown): SignInJudgement {
  const text = syncErrorMessage(error).toLowerCase();
  if (text.includes(SIGN_IN_UNREADABLE)) return { verdict: "transient", reason: "unreadable" };
  if (error instanceof SignInLookupError || text.includes(SIGN_IN_LOOKUP_FAILED)) return { verdict: "transient", reason: "lookup" };
  if (isRequestSendFailure(error)) return { verdict: "transient", reason: "unanswered" };
  if (isLocalStoreBusy(error)) return { verdict: "transient", reason: "local_store_busy" };
  if (text.includes(MAIL_AUTH_UNAVAILABLE.toLowerCase())) return { verdict: "transient", reason: "mail_auth_unavailable" };
  // The broker detached a renewal while it ran: nothing was asked of the provider.
  if (/sign-in changed during token renewal|client changed during token renewal/.test(text)) return { verdict: "transient", reason: "renewal_superseded" };
  for (const [reason, words] of REJECTED) if (words.test(text)) return { verdict: "rejected", reason };
  for (const [reason, words] of CONFIG) if (words.test(text)) return { verdict: "config", reason };
  const status = typeof (error as { status?: unknown } | null)?.status === "number" ? (error as { status: number }).status : null;
  if (status === 401) return { verdict: "rejected", reason: "http_401" };
  if (/\bunauthori[sz]ed\b/.test(text)) return { verdict: "rejected", reason: "unauthorized" };
  if (tokenGone(text)) return { verdict: "rejected", reason: "token_gone" };
  // A mail server's reply codes are SMTP's, not HTTP's (review F5): 530, 534
  // and 535 refuse the sign-in, a 4xx refuses it for now, every other 5xx says
  // nothing about the sign-in (a message too large, a mechanism not offered).
  const smtp = /\bsmtp\b/.test(text) ? /\b([45]\d\d)\b/.exec(withoutUrls(text)) : null;
  if (smtp) {
    const code = Number(smtp[1]);
    if (code === 530 || code === 534 || code === 535) return { verdict: "rejected", reason: `smtp_${code}` };
    if (code < 500) return { verdict: "transient", reason: `smtp_${code}` };
    return { verdict: "unknown", reason: `smtp_${code}` };
  }
  // The number is only read outside of URLs, so `maxResults=401` does not pass for one.
  const bare = withoutUrls(text);
  if (/\b401\b/.test(bare)) return { verdict: "rejected", reason: "http_401" };
  if (status !== null && (status === 408 || status === 429 || (status >= 500 && status <= 599))) return { verdict: "transient", reason: `http_${status}` };
  const named = /\b(408|429|5\d\d)\b/.exec(bare);
  if (named) return { verdict: "transient", reason: `http_${named[1]}` };
  const name = error instanceof Error ? error.name : "";
  if (name === "AbortError" || name === "TimeoutError" || TRANSIENT_WORDS.test(text) || saysNoAnswer(text)) return { verdict: "transient", reason: "network" };
  return { verdict: "unknown", reason: "unrecognised" };
}

/** The verdict alone. */
export function signInVerdict(error: unknown): SignInVerdict {
  return judgeSignIn(error).verdict;
}

/** A lookup of a sign-in failed: no answer about the sign-in. */
export function isSignInLookupFailure(error: unknown): boolean {
  return judgeSignIn(error).reason === "lookup";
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
