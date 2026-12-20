import { invoke } from "@tauri-apps/api/core";
import { openExternalUrl as openUrl } from "../openExternal";
import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import {
  generatePkcePair,
  generateCodeVerifier,
  buildAuthUrl,
  exchangeCode,
  refreshDriveAccessToken,
  buildOneDriveAuthUrl,
  exchangeOneDriveCode,
  refreshOneDriveAccessToken,
  GOOGLE_CALENDAR_SCOPES,
  GRAPH_CALENDAR_SCOPES,
  SignInLookupError,
  type PimAuthProvider,
} from "@plainva/core";
import { NO_STORED_SIGN_IN } from "@plainva/ui";
import { rotatePimCredentials, type PimStoredCredentials } from "./pimCredentials";
import { microsoftAuthFetch } from "../authFetch";
import { brokerTokenProvider, describeBrokerLookup } from "../accountBroker";

/**
 * Desktop OAuth glue for the PIM accounts. Reuses the file sync's building
 * blocks 1:1 — native loopback listener, PKCE cores of DriveAuth/OneDriveAuth
 * (both take a scope override) — only the SCOPES differ: Google calendar +
 * tasks ("sensitive", not restricted — no CASA), Microsoft delegated
 * Calendars/Tasks on the SAME public Entra app as the OneDrive sync.
 */

/** Runs the Google consent flow and returns the refresh token (not persisted —
 * the account id does not exist yet at authorize time). */
export async function authorizeGooglePim(opts: { clientId: string; clientSecret: string }): Promise<{ refreshToken: string }> {
  const port = await invoke<number>("oauth_loopback_start");
  const redirectUri = `http://127.0.0.1:${port}`;
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const state = generateCodeVerifier();
  const authUrl = buildAuthUrl({ clientId: opts.clientId, redirectUri, codeChallenge, state, scope: GOOGLE_CALENDAR_SCOPES });
  await openUrl(authUrl);
  const redirect = await invoke<{ code: string; state: string | null }>("oauth_loopback_wait", { timeoutSecs: 180 });
  if (redirect.state !== state) throw new Error("OAuth state mismatch — aborted.");
  const tokens = await exchangeCode(
    { clientId: opts.clientId, clientSecret: opts.clientSecret, code: redirect.code, codeVerifier, redirectUri },
    httpFetch
  );
  if (!tokens.refreshToken) {
    throw new Error("Google returned no refresh_token. Remove Plainva's access in the Google account settings, then connect again.");
  }
  return { refreshToken: tokens.refreshToken };
}

/** Runs the Microsoft consent flow (Graph calendar/tasks scopes). */
export async function authorizeMicrosoftPim(opts: { clientId: string }): Promise<{ refreshToken: string }> {
  const port = await invoke<number>("oauth_loopback_start");
  const redirectUri = `http://localhost:${port}`;
  const { codeVerifier, codeChallenge } = await generatePkcePair();
  const state = generateCodeVerifier();
  const authUrl = buildOneDriveAuthUrl({ clientId: opts.clientId, redirectUri, codeChallenge, state, scope: GRAPH_CALENDAR_SCOPES });
  await openUrl(authUrl);
  const redirect = await invoke<{ code: string; state: string | null }>("oauth_loopback_wait", { timeoutSecs: 180 });
  if (redirect.state !== state) throw new Error("OAuth state mismatch — aborted.");
  // microsoftAuthFetch, NOT the raw webview fetch: the token POST must carry no
  // Origin header (AADSTS90023 — maintainer finding 2026-07-20).
  const tokens = await exchangeOneDriveCode(
    { clientId: opts.clientId, code: redirect.code, codeVerifier, redirectUri, scope: GRAPH_CALENDAR_SCOPES },
    microsoftAuthFetch
  );
  if (!tokens.refreshToken) throw new Error("Microsoft returned no refresh_token — connect again.");
  return { refreshToken: tokens.refreshToken };
}

/**
 * PimAuthProvider for a stored account: caches the access token until shortly
 * before expiry, refreshes through the PKCE cores and — crucial for
 * Microsoft's refresh-token ROTATION — persists a rotated token immediately
 * (the file sync's hard-earned lesson: a dropped rotation kills the account).
 */
export function buildPimAuthProvider(
  vaultPath: string,
  accountId: string,
  creds: Extract<PimStoredCredentials, { kind: "google" | "microsoft" }>,
  options: { onRotation?: (previous: typeof creds, next: typeof creds) => Promise<void>; provisionalAuth?: PimAuthProvider } = {},
): PimAuthProvider {
  let accessToken: string | null = null;
  let expiresAt = 0;
  let currentRefreshToken = creds.refreshToken;
  let inFlight: Promise<string> | null = null;

  const refresh = async (): Promise<string> => {
    /**
     * An account migrated to the shared account slot keeps this slot EMPTY on
     * purpose (stage B blanks it after saving the account-wide token). Reaching
     * here with nothing means the broker above could not answer — no account
     * record, or an unreadable slot — and sending the refresh anyway asks
     * Microsoft to renew nothing: it answers AADSTS900144 ("the request body
     * must contain ... 'refresh_token'"), which reads like a broken account and
     * left the settings offering a retry that could never work (finding
     * 2026-07-30). Say what is actually missing instead.
     */
    if (!currentRefreshToken) {
      throw new Error(`${NO_STORED_SIGN_IN}: ${await describeBrokerLookup(vaultPath, "calendar", accountId)}`);
    }
    const res = creds.kind === "google"
      ? await refreshDriveAccessToken({ clientId: creds.clientId, clientSecret: creds.clientSecret, refreshToken: currentRefreshToken }, httpFetch)
      : await refreshOneDriveAccessToken({ clientId: creds.clientId, refreshToken: currentRefreshToken, scope: GRAPH_CALENDAR_SCOPES }, microsoftAuthFetch);
    if (res.refreshToken && res.refreshToken !== currentRefreshToken) {
      const previous = { ...creds, refreshToken: currentRefreshToken };
      const next = { ...creds, refreshToken: res.refreshToken };
      if (options.onRotation) await options.onRotation(previous, next);
      else await rotatePimCredentials(vaultPath, accountId, previous, next);
      creds = next;
      currentRefreshToken = res.refreshToken;
    }
    // An unconfirmed rotation must never populate the access-token cache.
    accessToken = res.accessToken;
    expiresAt = Date.now() + Math.max(60, (res.expiresIn ?? 3600) - 60) * 1000;
    return accessToken;
  };

  /**
   * Probed once, lazily: a Microsoft account connected through the union
   * consent keeps its refresh token in the shared broker, and the calendar
   * then only asks for an access token (cloud accounts stage B). Accounts
   * without an account slot keep the per-service refresh below.
   */
  let brokerProbe: Promise<((force: boolean) => Promise<string>) | undefined> | null = null;
  /**
   * A lookup that FAILED is no answer (finding 2026-12-18): it used to be
   * caught as "no broker", fell through to the blanked per-service token and
   * came out as `no_stored_sign_in` — the calendar parked the account and the
   * person was told to sign in again, though the keychain or the account list
   * had only not answered. Now it is thrown as a lookup failure, which nothing
   * reads as a rejection, and it is not kept: the next call looks again.
   */
  const probeBroker = (): Promise<((force: boolean) => Promise<string>) | undefined> => {
    const probe = brokerTokenProvider(vaultPath, "calendar", accountId).catch((error: unknown) => {
      if (brokerProbe === probe) brokerProbe = null;
      throw new SignInLookupError(error);
    });
    return probe;
  };

  return {
    async getAccessToken(force?: boolean): Promise<string> {
      if (options.provisionalAuth) return options.provisionalAuth.getAccessToken(force);
      // A Google calendar with a sign-in OF ITS OWN uses it, and asks nobody
      // else. This slot holds the complete, service-specific
      // sign-in just granted for THIS service, while the
      // shared account token may legitimately be narrower (Drive only) and can
      // never be widened, because Google ignores the scope of a refresh.
      // Preferring the shared one turned a freshly connected calendar into a
      // permanent 401 that no re-authorisation could clear (finding
      // 2026-07-30). Microsoft keeps the broker first: its refresh token
      // ROTATES, and a second copy renewing it is what stage B removed.
      const ownGoogleSignIn = !!currentRefreshToken && (creds.kind === "google" || !!options.onRotation);
      if ((creds.kind === "microsoft" || creds.kind === "google") && !ownGoogleSignIn) {
        if (!brokerProbe) brokerProbe = probeBroker();
        // A NEGATIVE probe is not trusted while there is no per-service token to
        // fall back on: repairing the account writes a slot while this provider
        // is alive, and a cached "no broker" kept the account broken until the
        // app restarted — which is what "I signed in again and nothing changed"
        // looked like (finding 2026-07-30).
        if (!currentRefreshToken && !(await brokerProbe)) {
          brokerProbe = probeBroker();
        }
        // A per-service sign-in of its own still serves when the lookup
        // failed, as before; without one, the failed lookup is the answer.
        const viaBroker = await (brokerProbe ?? (brokerProbe = probeBroker())).catch((error: unknown) => {
          if (currentRefreshToken) return undefined;
          throw error;
        });
        // The broker caches and single-flights across all services itself.
        if (viaBroker) return viaBroker(force ?? false);
      }
      if (!force && accessToken && Date.now() < expiresAt) return accessToken;
      // Single-flight: parallel calendar pulls must not race N refreshes
      // (Microsoft rotation would self-destruct).
      if (!inFlight) {
        inFlight = refresh().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}
