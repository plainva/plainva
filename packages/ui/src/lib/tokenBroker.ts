import { oauthScopeFor, oauthScopesCover, normalizeOAuthScopes, type OAuthFamily } from "./oauthScopes";
import { createTokenRefreshCoordinator } from "./tokenRefreshCoordinator";
import { verifiedProviderIdentityKey, type VerifiedProviderIdentity } from "./accountProfile";

/** One stored OAuth grant per account, with separate access tokens for its
 * services. Refreshes include confirmed persistence, not just the network call. */

export interface StoredAccountToken {
  clientId: string;
  refreshToken: string;
  /** Android Google Identity Services owns renewal; no fabricated refresh token. */
  nativeGoogle?: { email: string };
  /**
   * Google's token endpoint requires the client secret alongside the refresh
   * token; Microsoft's public-client flow has none. Optional for that reason.
   */
  clientSecret?: string;
  /** Scopes the account consented to, so an audience can be checked up front. */
  scopes?: string;
  /** Proven by an authenticated provider API response, never a decoded JWT. */
  providerIdentity?: VerifiedProviderIdentity;
  verifiedAt?: number;
}

/** The installation-local half of an OAuth grant. */
export interface OAuthClientRegistration {
  clientId: string;
  clientSecret?: string;
}

export function sameOAuthClient(
  current: Pick<StoredAccountToken, "clientId" | "clientSecret">,
  next: OAuthClientRegistration,
): boolean {
  return current.clientId === next.clientId && (current.clientSecret ?? "") === (next.clientSecret ?? "");
}

/**
 * Changes the local OAuth client as one credential-slot write.
 *
 * A refresh token is bound to the client that minted it. Keeping it while
 * changing either half of the client registration creates an invalid mixed
 * credential, so the grant and its scopes are deliberately discarded. The
 * caller must complete a fresh local consent before the slot is connected
 * again.
 */
export function replaceOAuthClientRegistration(
  current: StoredAccountToken | null,
  next: OAuthClientRegistration,
): StoredAccountToken {
  if (current && sameOAuthClient(current, next)) return current;
  return {
    clientId: next.clientId,
    ...(next.clientSecret ? { clientSecret: next.clientSecret } : {}),
    refreshToken: "",
  };
}

export interface AccountTokenStore {
  read(audience?: string, client?: OAuthClientRegistration): Promise<StoredAccountToken | null>;
  /** Must have completed before the broker hands the access token out. */
  write(next: StoredAccountToken, expected: StoredAccountToken): Promise<void>;
}

export interface RefreshResult {
  /** Actual permissions returned by the provider; absence follows its protocol. */
  scope?: string;
  accessToken: string;
  /** Present when the provider rotated the refresh token. */
  refreshToken?: string;
  /** Seconds until the access token expires. */
  expiresIn?: number;
}

export interface TokenBrokerDeps {
  family?: OAuthFamily;
  /** Detach new callers from older shared work after reconnect or forced refresh. */
  onForget?(): void;
  /** Optional cross-vault coordinator; execute includes reading and persistence. */
  coordinateRefresh?(stored: StoredAccountToken, scope: string, execute: () => Promise<RefreshResult>): Promise<RefreshResult>;
  store: AccountTokenStore;
  /** Provider call; the broker never talks to the network itself. */
  refresh(opts: StoredAccountToken & { scope: string }): Promise<RefreshResult>;
  /** Scope string per audience — supplied by the shell that knows the provider. */
  scopeFor(audience: string): string;
  /** Injectable clock so the cache can be tested deterministically. */
  now?: () => number;
}

export interface TokenBroker {
  /**
   * Cached access token for one audience, refreshing (once) when needed.
   *
   * `force`: the provider refused the token it was given, so a fresh one is
   * minted even before the cached one expires. Several callers that each got
   * that refusal share one renewal, and nobody else's renewal is cancelled:
   * `forget()` used to do this job, and it detached every parallel pull of the
   * same account, which then failed with "account sign-in changed during token
   * renewal" over the calendar (finding 2026-12-18).
   */
  getAccessToken(audience: string, client?: OAuthClientRegistration, opts?: { force?: boolean }): Promise<string>;
  /** Invalidates cached and in-flight answers; stored credentials are untouched. */
  forget(): void;
}

/** Refresh this many milliseconds before the provider's stated expiry. */
const EXPIRY_MARGIN_MS = 60_000;
/** Fallback lifetime when the provider does not state one. */
const DEFAULT_LIFETIME_MS = 55 * 60_000;

export function sameStoredAccountToken(a: StoredAccountToken | null, b: StoredAccountToken): boolean {
  return !!a && a.clientId === b.clientId && (a.clientSecret ?? "") === (b.clientSecret ?? "")
    && a.refreshToken === b.refreshToken && a.scopes === b.scopes
    && (a.providerIdentity ? verifiedProviderIdentityKey(a.providerIdentity) : null) === (b.providerIdentity ? verifiedProviderIdentityKey(b.providerIdentity) : null)
    && a.verifiedAt === b.verifiedAt && a.nativeGoogle?.email === b.nativeGoogle?.email;
}

export function hasStoredAccountGrant(token: StoredAccountToken | null | undefined): token is StoredAccountToken {
  return !!token && (!!token.refreshToken || (!!token.nativeGoogle?.email && token.providerIdentity?.issuer === "google"));
}

export function createTokenBroker(deps: TokenBrokerDeps): TokenBroker {
  const now = deps.now ?? (() => Date.now());
  const cache = new Map<string, { token: string; expiresAt: number }>();
  const inFlight = new Map<string, Promise<string>>();
  /** Renewals started by a forced request: they answer later forced requests too. */
  const forcedFlights = new WeakSet<Promise<string>>();
  const coordinator = createTokenRefreshCoordinator<RefreshResult>();
  let generation = 0;

  async function refreshFor(audience: string, capturedGeneration: number, client: OAuthClientRegistration | undefined, cacheKey: string): Promise<string> {
    const assertCurrent = () => {
      if (generation !== capturedGeneration) throw new Error("account sign-in changed during token renewal");
    };
    const initial = await deps.store.read(audience, client);
    if (!hasStoredAccountGrant(initial)) throw new Error("account is not connected");
    assertCurrent();
    const scope = deps.scopeFor(audience);
    const execute = async (): Promise<RefreshResult> => {
      assertCurrent();
      // A previous audience may have rotated the grant while this one waited.
      const stored = await deps.store.read(audience, client);
      if (!hasStoredAccountGrant(stored)) throw new Error("account is not connected");
      assertCurrent();
      if (!sameOAuthClient(stored, initial)) throw new Error("account client changed during token renewal");
      const result = await deps.refresh({
        ...(stored.nativeGoogle ? { nativeGoogle: stored.nativeGoogle, providerIdentity: stored.providerIdentity } : {}),
        clientId: stored.clientId,
        ...(stored.clientSecret ? { clientSecret: stored.clientSecret } : {}),
        refreshToken: stored.refreshToken,
        scope,
      });
      assertCurrent();
      if (typeof result.accessToken !== "string" || !result.accessToken.trim()) {
        throw new Error(`the ${audience} token request returned no access token`);
      }
      if ((result.scope !== undefined && typeof result.scope !== "string")
        || (result.refreshToken !== undefined && typeof result.refreshToken !== "string")) {
        throw new Error(`the ${audience} token request returned an invalid grant`);
      }
      // An explicit narrowed answer is authoritative. If omitted, Google uses
      // its original consent; Microsoft's scope-specific refresh uses its request.
      const granted = result.scope ?? (deps.family === "google" ? stored.scopes : scope);
      const covered = oauthScopesCover(granted, scope, deps.family);
      if (!sameStoredAccountToken(await deps.store.read(audience, client), stored)) {
        throw new Error("account sign-in changed during token renewal");
      }
      assertCurrent();
      if (result.refreshToken && result.refreshToken !== stored.refreshToken) {
        await deps.store.write({ ...stored, refreshToken: result.refreshToken }, stored);
      }
      assertCurrent();
      // Retain a returned rotation even if this particular access token lacks
      // rights; never use or cache that access token for the requested service.
      if (!covered) throw new Error(`the ${audience} token does not grant its required permissions`);
      return result;
    };
    const result = await (deps.coordinateRefresh
      ? deps.coordinateRefresh(initial, scope, execute)
      : coordinator.run("account", JSON.stringify([normalizeOAuthScopes(scope, deps.family), initial.refreshToken]), execute));
    assertCurrent();
    const lifetime = result.expiresIn ? result.expiresIn * 1000 : DEFAULT_LIFETIME_MS;
    cache.set(cacheKey, { token: result.accessToken, expiresAt: now() + Math.max(lifetime - EXPIRY_MARGIN_MS, 0) });
    return result.accessToken;
  }

  return {
    async getAccessToken(audience: string, client?: OAuthClientRegistration, opts?: { force?: boolean }): Promise<string> {
      const cacheKey = JSON.stringify([audience, client?.clientId, client?.clientSecret ?? ""]);
      const track = (pending: Promise<string>, forced: boolean): Promise<string> => {
        const tracked = pending.finally(() => {
          if (inFlight.get(cacheKey) === tracked) inFlight.delete(cacheKey);
        });
        if (forced) forcedFlights.add(tracked);
        inFlight.set(cacheKey, tracked);
        return tracked;
      };
      if (opts?.force) {
        cache.delete(cacheKey);
        const running = inFlight.get(cacheKey);
        if (!running) {
          // The native Google sign-in keeps an access token of its own; a
          // forced request must not be answered from it either.
          deps.onForget?.();
        } else if (deps.onForget && !forcedFlights.has(running)) {
          // A renewal running WITHOUT force may hand back what the native
          // sign-in still holds: the very token just refused, when the
          // broker's margin ran out before the native one did (review F1). A
          // forced request waits for it, forgets the native token and renews
          // once more. Without a native cache (`onForget`) a running renewal
          // asks the token endpoint and answers a forced request as well.
          deps.onForget();
          const gen = generation;
          return track(running.catch(() => undefined).then(() => {
            cache.delete(cacheKey);
            return refreshFor(audience, gen, client, cacheKey);
          }), true);
        }
      }
      const hit = cache.get(cacheKey);
      if (hit && hit.expiresAt > now()) return hit.token;
      const existing = inFlight.get(cacheKey);
      if (existing) return existing;
      return track(refreshFor(audience, generation, client, cacheKey), !!opts?.force);
    },
    forget(): void {
      generation += 1;
      cache.clear();
      inFlight.clear();
      coordinator.forget("account");
      deps.onForget?.();
    },
  };
}

/** Only an evidenced service grant may replace that service's own sign-in.
 * Older Microsoft slots without recorded scopes still refresh explicitly for
 * the audience; their actual access-token answer is checked before use. */
export function tokenCoversService(
  token: StoredAccountToken | null | undefined,
  service: string,
  family: OAuthFamily,
): boolean {
  if (!hasStoredAccountGrant(token)) return false;
  const requested = oauthScopeFor(family, service);
  if (!requested) return false;
  if (family === "microsoft" && token.scopes === undefined) return true;
  return oauthScopesCover(token.scopes, requested, family);
}

export function googleScopeFor(service: string): string | null {
  return oauthScopeFor("google", service);
}
