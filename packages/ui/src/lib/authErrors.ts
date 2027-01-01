import { connectionFailureCode, isRequestSendFailure, judgeSignIn, saysNoAnswer, signInVerdict, type SignInVerdict } from "@plainva/core";
import { logDiagnosticCounted } from "../services/diagnosticsLog";

/**
 * Turning a stored OAuth failure into something a person can act on.
 *
 * Account failures reach the surface as plain strings: the PIM worker writes
 * `lastError` into its scope state, and by the time the settings show it there
 * is no Error object left to inspect. So the classification works on the text —
 * which is exactly why the core keeps the provider's machine-readable `error`
 * code in the message (see `sync/oauthError.ts`).
 *
 * The distinction that matters is between "your sign-in is gone, connect the
 * account again" and "the app registration is wrong, fixing it is a trip to the
 * provider's console". Until now both arrived as `400 Bad Request` next to a
 * "Try again" button that could never help (finding 2026-07-28).
 */

export type AuthErrorKind =
  /** The authorisation is gone: revoked, expired, or the token was replaced. */
  | "expired"
  /** Client id/secret/redirect are wrong — the console, not the app. */
  | "config"
  /** Never reached the provider; retrying is genuinely the right move. */
  | "network"
  | "unknown";

/**
 * Thrown instead of a doomed refresh when there is no refresh token to send.
 *
 * An account migrated to the shared account slot keeps its per-service slots
 * EMPTY by design; asking the provider to renew nothing earned an
 * `AADSTS900144` that read like a broken account (finding 2026-07-30). The
 * marker is a constant so the thrower and the classifier cannot drift apart.
 */
export const NO_STORED_SIGN_IN = "no_stored_sign_in";

/**
 * "expired" and "config" are no longer decided here (finding 2026-12-18).
 * They come from the one sign-in verdict of the core (`judgeSignIn`), which
 * the calendar worker, mail and file sync read as well: two word lists had
 * drifted apart (`unauthorized_client` parked a calendar as an expired sign-in
 * while this file called it configuration), and both said "sign in again" to a
 * keychain that could not be read or a mail server that said "later".
 */
// A runtime's own sentence for "no answer" ("Failed to fetch", WebKit's "Load
// failed", the phone's native "HTTP_NETWORK_ERROR", the desktop's "error sending
// request") is read from the core's one table (`saysNoAnswer`, finding
// 2026-12-29: this list lacked "Load failed" and the desktop's sentences, so an
// iPhone without a network read "Did not complete"). These are the words besides.
const NETWORK = ["networkerror", "timed out", "timeout", "enotfound", "econnrefused", "econnreset", "offline"];

/**
 * Classifies a failure message. The sign-in part is the core's verdict; only
 * "network" (no answer came, retrying is the right move) is read here.
 *
 * `kept`: the verdict the run stored with a kept failure (review B-1). It
 * decides over the text, which is cut and has lost the HTTP status; a row of
 * an older build has none (null) and is read from its text.
 */
export function classifyAuthError(message: string | null | undefined, kept?: SignInVerdict | null): AuthErrorKind {
  if (!message) return "unknown";
  const verdict = kept ?? signInVerdict(message);
  if (verdict === "rejected") return "expired";
  if (verdict === "config") return "config";
  const text = message.toLowerCase();
  if (NETWORK.some((needle) => text.includes(needle))) return "network";
  // A certificate failure arrives in the desktop's wrapper of a request without
  // an answer ("error sending request … invalid peer certificate"): no "no connection".
  if (isRequestSendFailure(message) && connectionFailureCode(message)?.startsWith("TLS_")) return "unknown";
  if (saysNoAnswer(text) || isRequestSendFailure(message)) return "network";
  return "unknown";
}

/**
 * The narrow config case where the registration is FINE and the API itself is
 * switched off in the user's own Google Cloud project. It shares the "console,
 * not the app" family with the other config failures, but the advice differs:
 * checking client id, secret and redirect URI would send someone looking at
 * three things that are all correct (finding 2026-07-30).
 */
export function isApiNotEnabled(message: string): boolean {
  const text = message.toLowerCase();
  return text.includes("accessnotconfigured") || text.includes("service_disabled") || text.includes("has not been used in project");
}

/** Whether re-authorising the account is what this failure calls for. */
export function needsReauthorisation(message: string | null | undefined, kept?: SignInVerdict | null): boolean {
  return classifyAuthError(message, kept) === "expired";
}

/**
 * Writes which sign-in verdict a failure got, and by which rule, into "Info &
 * Diagnose" (finding 2026-12-18): a code and a place, never the account's
 * address or a secret. The next export then shows whether a "sign in again"
 * came from the provider or from a lookup that did not answer.
 */
export function logSignInVerdict(where: string, error: unknown): void {
  const { verdict, reason } = judgeSignIn(error);
  if (verdict === "unknown") return;
  logDiagnosticCounted("signin", `${where}: verdict=${verdict} reason=${reason}`);
}
