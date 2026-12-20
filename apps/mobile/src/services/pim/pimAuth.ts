import {
  refreshDriveAccessToken,
  refreshOneDriveAccessToken,
  GRAPH_CALENDAR_SCOPES,
  GOOGLE_CALENDAR_SCOPES,
  SignInLookupError,
  type PimAuthProvider,
} from "@plainva/core";
import { webdavFetch } from "../../adapters/webdavHttp";
import { brokerTokenProvider } from "../accountBroker";
import { rotatePimCredentials, type PimStoredCredentials } from "./pimCredentials";
import { NO_STORED_SIGN_IN } from "@plainva/ui";
import { authorizeNativeGoogle, forgetNativeGoogleTokens } from "../googleNativeAuthorization";

/**
 * Mobile OAuth token provider for the Google/Microsoft PIM accounts. Refreshes
 * through the shared core PKCE helpers on the native fetch bridge and — crucial
 * for Microsoft's refresh-token ROTATION — persists a rotated token immediately
 * (the file-sync lesson: a dropped rotation kills the account). Single-flight
 * so parallel calendar pulls never race N refreshes.
 */
export function buildPimAuthProvider(
  vaultId: string,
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
     * The desktop's stage-B migration blanks the per-service refresh token once
     * the account-wide one is stored, and that blanked credential travels here
     * through the settings sync — where there is no broker to fall back to. So
     * the phone must not send the refresh either: it would ask the provider to
     * renew nothing and report AADSTS900144 forever (finding 2026-07-30).
     */
    if (!currentRefreshToken) {
      throw new Error(`${NO_STORED_SIGN_IN}: this account has no stored sign-in — connect it again.`);
    }
    const res = creds.kind === "google"
      ? await refreshDriveAccessToken({ clientId: creds.clientId, clientSecret: creds.clientSecret, refreshToken: currentRefreshToken }, webdavFetch)
      : await refreshOneDriveAccessToken({ clientId: creds.clientId, refreshToken: currentRefreshToken, scope: GRAPH_CALENDAR_SCOPES }, webdavFetch);
    if (res.refreshToken && res.refreshToken !== currentRefreshToken) {
      const previous = { ...creds, refreshToken: currentRefreshToken };
      const next = { ...creds, refreshToken: res.refreshToken };
      if (options.onRotation) await options.onRotation(previous, next);
      else await rotatePimCredentials(vaultId, accountId, previous, next);
      creds = next;
      currentRefreshToken = res.refreshToken;
    }
    // An unconfirmed rotation must never populate the access-token cache.
    accessToken = res.accessToken;
    expiresAt = Date.now() + Math.max(60, (res.expiresIn ?? 3600) - 60) * 1000;
    return accessToken;
  };

  /** Probed once: broker-backed accounts read through the broker. */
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
    const probe = brokerTokenProvider(vaultId, "calendar", accountId).catch((error: unknown) => {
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
      // permanent 401 that no re-authorisation could clear — the desktop fixed
      // that on 2026-07-30, the phone kept reading the shared token and made
      // every "sign in again" a no-op (finding 2026-08-19). Microsoft keeps the
      // broker first: its refresh token ROTATES, and a second copy renewing it
      // is what stage B removed.
      const ownGoogleSignIn = (!!currentRefreshToken && (creds.kind === "google" || !!options.onRotation))
        || (creds.kind === "google" && !!creds.nativeGoogle && !!options.onRotation);
      if ((creds.kind === "microsoft" || creds.kind === "google") && !ownGoogleSignIn) {
        if (!brokerProbe) brokerProbe = probeBroker();
        // A NEGATIVE probe is not trusted while there is no per-service token to
        // fall back on: repairing the account writes a slot while this provider
        // is alive, and a cached "no broker" kept the account broken until the
        // app restarted — which is what "I signed in again and nothing changed"
        // looked like.
        if (!currentRefreshToken && !(await brokerProbe)) {
          brokerProbe = probeBroker();
        }
        // A per-service sign-in of its own still serves when the lookup
        // failed, as before; without one, the failed lookup is the answer.
        const viaBroker = await (brokerProbe ?? (brokerProbe = probeBroker())).catch((error: unknown) => {
          if (currentRefreshToken) return undefined;
          throw error;
        });
        if (viaBroker) return viaBroker(force ?? false);
      }
      if (creds.kind === "google" && creds.nativeGoogle) {
        if (force) forgetNativeGoogleTokens();
        return (await authorizeNativeGoogle(GOOGLE_CALENDAR_SCOPES, false, creds)).accessToken;
      }
      if (!force && accessToken && Date.now() < expiresAt) return accessToken;
      if (!inFlight) {
        inFlight = refresh().finally(() => {
          inFlight = null;
        });
      }
      return inFlight;
    },
  };
}
