import { sameStoredValue } from "@plainva/core";
import { Browser } from "@capacitor/browser";
import { openSignInPage } from "../platform/webAuth";
import { authorizeNativeGoogle, googleSignInFlow, hasGooglePlayServices } from "./googleNativeAuthorization";
import {
  buildAuthUrl,
  buildDropboxAuthUrl,
  buildOneDriveAuthUrl,
  exchangeCode,
  exchangeDropboxCode,
  exchangeOneDriveCode,
  generatePkcePair,
  DRIVE_DEFAULT_SCOPE,
} from "@plainva/core";
import { getPlatformServices, logDiagnostic, PLAINVA_DROPBOX_APP_KEY, PLAINVA_ONEDRIVE_CLIENT_ID, ServiceConnectionError, serviceConnectionMessage, toast, withAccountCredentialLock } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";
import { webdavFetch } from "../adapters/webdavHttp";
import { connectProvider, createProviderVault, createProviderFolder, listProviderFolders, getStoredProvider, reauthorizeVault, type MobileSyncProvider, type VaultSignInAdopter } from "./syncService";
import { adoptAddedVaultSignIn, beginMobileSignIn, dropboxDeviceKey } from "./accountSignIn";
import { fileGrantProbe, getAccountToken, tokenCoversService } from "./accountBroker";
import { loadCloudAccounts } from "./cloudAccountsStore";
import { getMobileVault } from "./vaultService";
import { enterFlowVault, releaseFlowVault } from "./flowVault";
import type { OAuthAccess, ServiceConnectionContext } from "@plainva/ui";
import { connectionContextFor, loadConnectQueue, markConnectSignedIn, outcomeBelongsToRun, recordConnectOutcome } from "./connectQueue";
import { getActiveVaultEntry } from "./vaultRegistry";
import { APP_ID, APP_URL, redirectAddress } from "./appScheme";
import { connectionFailureToast } from "./connectionToast";
import { setFilesConnectProgress } from "./filesConnectProgress";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Mobile OAuth: the system browser and PKCE with the custom-scheme callback,
 * for every provider on both phones. Android Google additionally has Play
 * services' AuthorizationClient, used only where it can work (the client this
 * build ships, or a vault that already holds a Play-services grant).
 * A received grant remains in protected storage until its destination is saved.
 *
 * Console prerequisites (maintainer, one-time):
 *  - Dropbox app: add redirect URI  com.plainva.app://oauth
 *  - Entra (OneDrive): platform "Mobile and desktop applications", add
 *    redirect URI  com.plainva.app://oauth
 *  - Google Drive, a user's own project (both phones): an OAuth client of type
 *    iOS with the app id as bundle ID; it has no secret. An Android-type client
 *    cannot be a user's: package + fingerprint are unique across all projects.
 *    See docs/engineering/Google_Mail.md.
 *  - The Labs build (com.plainva.app.labs) is a separate app to every provider:
 *    each of the above again with that id, see docs/engineering/Labs_Channel.md.
 */

export const OAUTH_REDIRECT_URI = `${APP_URL}oauth`;
/**
 * Google's installed-app redirect on both phones (the custom scheme of an
 * iOS-type client). A Play-services consent returns through the SDK's
 * activity result and does not use this URI.
 */
export const DRIVE_REDIRECT_URI = `${APP_ID}:/oauth2redirect`;

export type OAuthProviderId = "drive" | "onedrive" | "dropbox";

export interface OAuthExtras {
  serviceContext?: ServiceConnectionContext;
  clientId?: string;
  clientSecret?: string;
  /**
   * A wider consent than this one service needs (S0b3).
   *
   * When a connect run covers several OAuth services of one Google or Microsoft
   * account, the FIRST consent asks for all of them at once and the resulting
   * token becomes the account-wide one. Three services must not cost three
   * consents — that is the arrangement cloud accounts stage B established on
   * the desktop, and a phone syncing the same account should not ask more
   * often. Absent = the provider's default scope, exactly as before.
   */
  scope?: string;
  rootFolderName?: string;
  rootPath?: string;
  /**
   * "New vault in the cloud" (2026-07-13): the structure template picked
   * BEFORE the browser roundtrip ("" = empty vault). Lives in the persisted
   * transaction so a cold start during consent keeps the create context;
   * absent = plain connect to an existing vault.
   */
  createTemplateId?: string;
  /**
   * Re-authorize an EXISTING vault (dead refresh token) instead of creating a
   * new one. When set, the redirect writes the fresh token into this vault's
   * slot and restarts its worker — no folder pick, no new vault.
   */
  reconnectVaultId?: string;
  /**
   * This device's access the consent ran with, for a vault that does not exist
   * yet (account sign-in plan K4b): once the vault is made, the sign-in becomes
   * a card with its identity.
   */
  access?: OAuthAccess;
}

interface PendingFlow {
  provider: OAuthProviderId;
  verifier: string;
  state: string;
  extras: OAuthExtras;
  createdAt: number;
}

/**
 * Cold-start hardening (P4.4, finding M3): the flow used to live ONLY in this
 * module variable — Android killing the app during the browser consent made
 * the redirect restart Plainva with `pending === null` and the sign-in dead.
 * The transaction is now ALSO persisted in the secure store (PKCE verifier
 * included — it is a secret), restored on demand, single-use and TTL-bound.
 */
let pending: PendingFlow | null = null;
const PENDING_KEY = "oauth_pending_tx";
const PENDING_TTL_MS = 10 * 60 * 1000;

/** Cryptographically random state (finding M3 — Math.random is guessable). */
function randomState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function persistPending(flow: PendingFlow | null): Promise<void> {
    const creds = getPlatformServices().credentials;
    if (flow) await creds.writeSecret(PENDING_KEY, flow);
    else await creds.removeSecret(PENDING_KEY);
    if (!sameStoredValue(await creds.readSecret(PENDING_KEY) ?? null, flow)) throw new Error("storageFailed");
}

async function loadPending(): Promise<PendingFlow | null> {
  if (pending) return pending;
  try {
    const stored = await getPlatformServices().credentials.readSecret<PendingFlow>(PENDING_KEY);
    if (stored && typeof stored.state === "string") {
      if (Date.now() - (stored.createdAt ?? 0) < PENDING_TTL_MS) {
        pending = stored;
        return stored;
      }
      await persistPending(null); // expired transaction — never accept it
    }
  } catch {
    /* fall through: no restorable flow */
  }
  return null;
}

/**
 * Connect-time folder pick (#10): once OAuth returns a token we hold the
 * resolved provider here (folder still unset) instead of connecting straight
 * away, dispatch `plainva-oauth-choose-folder`, and let the React host browse
 * the cloud folders (listProviderFolders) with the fresh token before calling
 * finishConnect. The object is passed BY REFERENCE to the picker, so an
 * OneDrive/Dropbox refresh-token rotation during browsing stays on it.
 */
let pendingConnect: MobileSyncProvider | null = null;
/** Create-mode companion of pendingConnect (restored from the persisted flow). */
let pendingCreateTemplateId: string | null = null;
/** The access a pre-vault consent ran with (K4b); the card is made from it once the vault exists. */
let pendingAccess: OAuthAccess | undefined;
let pendingServiceContext: ServiceConnectionContext | undefined;
/**
 * Counts the connections put on the folder pick. The picker sheet is mounted
 * per run (`PendingConnectFolderPick`): a second sign-in returning while the
 * sheet is open showed the first account's folders, and the pick bound the
 * second (review of 2026-12-21).
 */
let pendingRun = 0;
export function getPendingConnectRun(): number { return pendingRun; }
const FOLDER_KEY = "oauth_pending_folder";
/**
 * One connection waits for its folder at a time. When another takes its place,
 * or it is given up, whatever it had waiting for a vault ends with it
 * (`flowVault.ts`).
 */
const FILE_FLOW = "file-connection";
interface PendingFolder { provider: MobileSyncProvider; createTemplateId: string | null; context?: ServiceConnectionContext; access?: OAuthAccess; createdAt: number }
export function getPendingConnectContext(): ServiceConnectionContext | undefined { return pendingServiceContext; }

/** Folder browsing can rotate a refresh token; persist that exact provider. */
export async function persistPendingConnect(provider: MobileSyncProvider): Promise<void> {
  await withAccountCredentialLock(FOLDER_KEY, async () => {
    if (provider !== pendingConnect) return;
    const credentials = getPlatformServices().credentials;
    const previous = await credentials.readSecret<PendingFolder>(FOLDER_KEY);
    if (!previous) return;
    const next = { ...previous, provider };
    await credentials.writeSecret(FOLDER_KEY, next);
    if (!sameStoredValue(await credentials.readSecret(FOLDER_KEY), next)) throw new ServiceConnectionError("storageFailed");
  });
}

export async function beginStoredFilesConnection(context: ServiceConnectionContext, createTemplateId?: string): Promise<boolean> {
  if (!context.cloudAccountId) return false;
  const record = (await loadCloudAccounts(context.vaultId)).find(r => r.id === context.cloudAccountId);
  if (!record || (record.family !== "google" && record.family !== "microsoft")) return false;
  const token = await getAccountToken(context.vaultId, record.id, "files", record.family);
  if (!token?.clientId || !tokenCoversService(token, "files", record.family)) return false;
  try { await (await fileGrantProbe(context.vaultId, record.id, record.family, token)).getAccessToken(); } catch { return false; }
  pendingConnect = record.family === "google" ? { provider: "drive", creds: { clientId: token.clientId, clientSecret: token.clientSecret, refreshToken: "" } } : { provider: "onedrive", creds: { clientId: token.clientId, refreshToken: "" } };
  // A new vault in the cloud (E7 of the settings plan 2026-10-29) keeps its template through the folder pick.
  pendingCreateTemplateId = createTemplateId ?? null; pendingServiceContext = context; pendingAccess = undefined; pendingRun++;
  releaseFlowVault(FILE_FLOW);
  const saved: PendingFolder = { provider: pendingConnect, createTemplateId: createTemplateId ?? null, context, createdAt: Date.now() };
  // Under the key's lock, as every other writer of it: a restore that drops
  // the pick it read checks and removes under the same lock.
  await withAccountCredentialLock(FOLDER_KEY, async () => {
    await getPlatformServices().credentials.writeSecret(FOLDER_KEY, saved);
    if (!sameStoredValue(await getPlatformServices().credentials.readSecret(FOLDER_KEY), saved)) throw new ServiceConnectionError("storageFailed");
  });
  window.dispatchEvent(new CustomEvent("plainva-oauth-choose-folder"));
  return true;
}
/**
 * Puts back the folder pick an earlier start left waiting.
 *
 * A cold start back from a sign-in runs this beside the sign-in that just
 * finished, which puts its own pick on (strand `anmeldung-kaltstart-
 * ruecksprung`). The restore reads and waits; a pick put on meanwhile is
 * newer. So the run count is taken before the first wait: if it moved, the
 * restore neither puts the older pick back nor removes anything, and what it
 * drops it drops only while the stored pick is still the one it read.
 */
export async function restorePendingConnect(): Promise<void> {
  const run0 = pendingRun;
  const credentials = getPlatformServices().credentials;
  const saved = await credentials.readSecret<PendingFolder>(FOLDER_KEY);
  if (!saved || pendingRun !== run0) return;
  /** Drops the stored pick read above, never one a sign-in wrote since. */
  const dropRead = () =>
    withAccountCredentialLock(FOLDER_KEY, async () => {
      if (sameStoredValue(await credentials.readSecret(FOLDER_KEY), saved)) await credentials.removeSecret(FOLDER_KEY);
    });
  if (Date.now() - saved.createdAt < 0 || Date.now() - saved.createdAt > 24 * 60 * 60 * 1000) { await dropRead(); return; }
  if (saved.context?.runId) {
    const run = await loadConnectQueue();
    if (pendingRun !== run0) return;
    if (!run || !outcomeBelongsToRun(run, saved.context, "files")) { await dropRead(); return; }
  }
  pendingConnect = saved.provider; pendingCreateTemplateId = saved.createTemplateId; pendingServiceContext = saved.context; pendingAccess = saved.access; pendingRun++;
  releaseFlowVault(FILE_FLOW);
  window.dispatchEvent(new CustomEvent("plainva-oauth-choose-folder"));
}

export function getPendingConnect(): MobileSyncProvider | null {
  return pendingConnect;
}

/** Stable picker callbacks also checkpoint refresh-token rotation. */
export async function listPendingConnectFolders(path: string) {
  const provider = pendingConnect;
  if (!provider) return [];
  const folders = await listProviderFolders(provider, path, pendingServiceContext);
  await persistPendingConnect(provider);
  return folders;
}
export async function createPendingConnectFolder(path: string): Promise<void> {
  const provider = pendingConnect;
  if (!provider) return;
  await createProviderFolder(provider, path, pendingServiceContext);
  await persistPendingConnect(provider);
}

/** The reason as the outcome keeps it: the code `serviceConnectionMessage` turns into words. */
function failureCode(error: unknown): string {
  if (error instanceof ServiceConnectionError) return error.reason;
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}

/**
 * Bind the chosen cloud folder and create the (fresh, isolated) vault.
 *
 * Never ends in silence (device finding 2026-10-27): the picker hands over and
 * closes, so whatever fails after it was dropped - the wizard stood on its
 * files step again with nothing said, which looked like a loop. A failure is
 * the step's outcome now, said on its banner, logged for the diagnostics, and
 * a toast where no run carries a banner.
 */
export async function finishConnect(rootFolder: string): Promise<void> {
  const context = pendingServiceContext;
  setFilesConnectProgress({ phase: "checking" });
  try {
    await finishConnectSteps(rootFolder);
  } catch (error) {
    logDiagnostic("connect", `files step failed: ${failureCode(error)}`);
    const said = await recordConnectOutcome(context, "files", { state: "failed", message: failureCode(error) }).catch(() => false);
    if (!said) toast.error(serviceConnectionMessage(error, i18n.t));
  } finally {
    setFilesConnectProgress(null);
  }
}

async function finishConnectSteps(rootFolder: string): Promise<void> {
  const p = pendingConnect;
  const createTemplateId = pendingCreateTemplateId;
  const access = pendingAccess;
  // Nothing waits for a folder any more (given up, or taken by another pick):
  // said, not dropped - the person picked a folder and has to know it went nowhere.
  if (!p) throw new ServiceConnectionError("needsConsent");
  const context = pendingServiceContext;
  if (context?.runId) {
    const run = await loadConnectQueue();
    if (!run || !outcomeBelongsToRun(run, context, "files")) throw new Error("accountChanged");
  }
  // The connection belongs to the vault its sign-in was begun in. With another
  // one on screen by now it goes back there — offered rather than taken while
  // something unsaved is on screen there (`flowVault.ts`); the sign-in and the
  // folder that was picked wait.
  if (context && !(await enterFlowVault(context.vaultId, FILE_FLOW, {
    // The folder was picked for THIS sign-in: one that came after it gets its own pick.
    resume: async () => { if (pendingConnect === p) await finishConnect(rootFolder); },
    waits: () => pendingConnect === p,
    // Its vault was deleted: the connection has no home any more.
    gone: () => { if (pendingConnect === p) cancelConnect(); },
  }))) return;
  const folder = rootFolder.trim() || undefined;
  let withFolder: MobileSyncProvider;
  switch (p.provider) {
    case "dropbox":
      withFolder = { provider: "dropbox", creds: { ...p.creds, rootPath: folder } };
      break;
    case "onedrive":
      withFolder = { provider: "onedrive", creds: { ...p.creds, rootFolderName: folder } };
      break;
    case "drive":
      withFolder = { provider: "drive", creds: { ...p.creds, rootFolderName: folder } };
      break;
    default:
      withFolder = p; // s3/webdav never reach the OAuth picker
  }
  // Keep the provider used by the transfer as the durable picker object too:
  // a token rotated during identity validation must survive a failed copy.
  pendingConnect = withFolder;
  await persistPendingConnect(withFolder);
  if (createTemplateId === null) {
    await connectProvider(await getMobileVault(), withFolder, context, adoptFor(access, withFolder, context));
    const run = await loadConnectQueue();
    if (!context?.runId || run?.outcomes.files?.state === "connected") cancelConnect();
    return;
  }
  // Create mode: scaffold the pre-picked template into the fresh container
  // before the vault activates; the first sync uploads it.
  // The template catalogue loads when a vault is made from one (performance plan L5).
  const { getVaultTemplates } = await loadPart(async () => {
    const { getVaultTemplates } = await import("@plainva/ui");
    return { getVaultTemplates };
  });
  const template = getVaultTemplates(i18n.language).find((d) => d.id === createTemplateId) ?? null;
  await createProviderVault(await getMobileVault(), withFolder, {
    template,
    vaultName: folder?.split("/").pop() || "Plainva",
    subfoldersHeading: i18n.t("indexMd.subfoldersHeading"),
  }, adoptFor(access, withFolder, context));
  cancelConnect();
}

/** A new vault's Google or Microsoft sign-in becomes a card (K4b); a run inside a card already has one. */
function adoptFor(access: OAuthAccess | undefined, provider: MobileSyncProvider, context?: ServiceConnectionContext): VaultSignInAdopter | undefined {
  if (!access || context?.runId || (provider.provider !== "drive" && provider.provider !== "onedrive")) return undefined;
  return (vaultId) => adoptAddedVaultSignIn(vaultId, access, provider);
}

/** The user backed out of the folder pick — discard the token, create no vault. */
export function cancelConnect(): void {
  pendingConnect = null;
  pendingCreateTemplateId = null;
  pendingServiceContext = undefined;
  pendingAccess = undefined;
  releaseFlowVault(FILE_FLOW);
  void withAccountCredentialLock(FOLDER_KEY, async () => {
    if (!pendingConnect) await getPlatformServices().credentials.removeSecret(FOLDER_KEY);
  }).catch(error => toast.error(serviceConnectionMessage(error, i18n.t)));
}

/**
 * Re-authorize an EXISTING vault whose OAuth token expired: run a fresh consent
 * for the vault's own provider and thread its id through the flow so the
 * redirect writes the new token into that vault's slot (no new vault, no folder
 * pick). Only OAuth providers (Drive/OneDrive/Dropbox) can be reconnected this
 * way; WebDAV/S3 use static form credentials.
 */
export async function reconnectVault(vaultId: string): Promise<void> {
  const stored = await getStoredProvider(vaultId);
  if (!stored) {
    toast.error(i18n.t("mobile.reconnectFailed", { defaultValue: "Kein Konto zum Neuanmelden gefunden." }));
    return;
  }
  if (stored.provider === "drive" || stored.provider === "onedrive") {
    const family = stored.provider === "drive" ? "google" : "microsoft";
    const records = (await loadCloudAccounts(vaultId)).filter((r) => r.family === family && r.services.files?.provider === stored.provider);
    // The vault's files belong to one account card: signing that card in again
    // is the one sign-in for everything it carries (account sign-in plan E2).
    if (records.length === 1) {
      await beginMobileSignIn(vaultId, { family, cardId: records[0].id, add: [] });
      return;
    }
  }
  if (stored.provider === "drive") {
    await beginOAuth("drive", {
      clientId: stored.creds.clientId,
      clientSecret: stored.creds.clientSecret,
      rootFolderName: stored.creds.rootFolderName,
      reconnectVaultId: vaultId,
    });
  } else if (stored.provider === "onedrive") {
    await beginOAuth("onedrive", { clientId: stored.creds.clientId, rootFolderName: stored.creds.rootFolderName, reconnectVaultId: vaultId });
  } else if (stored.provider === "dropbox") {
    // Signing in again uses this phone's choice (E6 of the settings plan), like Google and Microsoft.
    await beginOAuth("dropbox", { clientId: await dropboxDeviceKey(vaultId), rootPath: stored.creds.rootPath, reconnectVaultId: vaultId });
  }
}

/** Opens the provider consent page in the system browser. */
export async function beginOAuth(provider: OAuthProviderId, extras: OAuthExtras): Promise<void> {
  extras = { ...extras, serviceContext: extras.serviceContext ?? await connectionContextFor("files") ?? { vaultId: (await getActiveVaultEntry()).id } };
  if (provider === "drive" && await driveSignsInThroughPlayServices(extras)) {
    const captured = structuredClone(extras);
    return withAccountCredentialLock("native-google-consent", () => beginNativeDrive(captured));
  }
  return beginBrowserOAuth(provider, extras);
}

/**
 * Browser or Play services for Drive (`chooseGoogleSignInFlow`): a client ID
 * the user entered opens the browser. Play services is kept for the client
 * this build ships and for reconnecting a vault whose stored grant already is
 * a Play-services one with the same client.
 */
async function driveSignsInThroughPlayServices(extras: OAuthExtras): Promise<boolean> {
  if (!hasGooglePlayServices() || !extras.clientId) return false;
  const stored = extras.reconnectVaultId ? await getStoredProvider(extras.reconnectVaultId).catch(() => null) : null;
  const held = stored?.provider === "drive" && stored.creds.nativeGoogle?.email ? stored.creds.clientId : null;
  return googleSignInFlow(extras.clientId, [held]) === "native";
}

async function beginNativeDrive(extras: OAuthExtras): Promise<void> {
    if (!extras.clientId) throw new Error("Google client registration is missing");
    const result = await authorizeNativeGoogle(extras.scope ?? DRIVE_DEFAULT_SCOPE, true);
    const nativeProvider: MobileSyncProvider = { provider: "drive", creds: { clientId: extras.clientId, refreshToken: "",
      nativeGoogle: { email: result.profile.label! }, providerIdentity: result.profile.identity, grantedScope: result.scope,
      rootFolderName: extras.rootFolderName || undefined } };
    if (extras.reconnectVaultId) {
      await reauthorizeVault(extras.reconnectVaultId, nativeProvider);
      return;
    }
    await offerFolderPicker(nativeProvider, extras);
}

async function beginBrowserOAuth(provider: OAuthProviderId, extras: OAuthExtras): Promise<void> {
  const pkce = await generatePkcePair();
  const state = randomState();
  pending = { provider, verifier: pkce.codeVerifier, state, extras, createdAt: Date.now() };
  await persistPending(pending);
  const url =
    provider === "dropbox"
      ? buildDropboxAuthUrl({
          appKey: extras.clientId || PLAINVA_DROPBOX_APP_KEY,
          redirectUri: OAUTH_REDIRECT_URI,
          codeChallenge: pkce.codeChallenge,
          state,
        })
      : provider === "onedrive"
        ? buildOneDriveAuthUrl({
            clientId: extras.clientId || PLAINVA_ONEDRIVE_CLIENT_ID,
            redirectUri: OAUTH_REDIRECT_URI,
            codeChallenge: pkce.codeChallenge,
            state,
            ...(extras.scope ? { scope: extras.scope } : {}),
          })
        : buildAuthUrl({
            clientId: extras.clientId ?? "",
            redirectUri: DRIVE_REDIRECT_URI,
            codeChallenge: pkce.codeChallenge,
            state,
            ...(extras.scope ? { scope: extras.scope } : {}),
          });
  await openSignInPage(url);
}

/** Handles an incoming app URL; returns true when it was an OAuth redirect. */
export async function handleOAuthRedirect(urlStr: string): Promise<boolean> {
  // EXACT redirect prefixes (P4.4): any app can register the same custom
  // scheme — only URLs matching one of OUR registered redirect URIs are
  // treated as OAuth at all; everything else is not our business.
  const base = redirectAddress(urlStr);
  if (base !== redirectAddress(OAUTH_REDIRECT_URI) && base !== redirectAddress(DRIVE_REDIRECT_URI)) return false;
  const flow = await loadPending(); // module var OR secure store (cold start)
  void Browser.close().catch(() => {});
  const params = new URLSearchParams(urlStr.split("?")[1] ?? "");
  try {
    if (!flow) throw new Error("no OAuth flow pending");
    if (params.get("state") !== flow.state) throw new Error("OAuth state mismatch");
    const error = params.get("error");
    const code = params.get("code");
    if (!code && !error) throw new Error("OAuth state mismatch");
    const claimed = await withAccountCredentialLock(PENDING_KEY, async () => {
      const stored = await getPlatformServices().credentials.readSecret<PendingFlow>(PENDING_KEY);
      if (stored?.state !== flow.state) return false;
      await persistPending(null);
      return true;
    });
    if (!claimed) return true;
    pending = null;
    if (error) {
      // The user explicitly denied — the transaction is over.
      await recordConnectOutcome(flow.extras.serviceContext, "files", { state: "cancelled" });
      if (error === "access_denied") return true;
      throw new Error(error);
    }
    if (!code || params.get("state") !== flow.state) {
      // A forged/garbled intent must NOT burn the real pending flow — the
      // genuine redirect may still arrive. Reject this delivery only.
      throw new Error("OAuth state mismatch");
    }
    // Validated — single use: consume the transaction BEFORE the exchange.

    let mp: MobileSyncProvider;
    if (flow.provider === "dropbox") {
      // The app key has to survive into the stored credentials: every token
      // refresh runs on it, so a key used only for the first handshake would
      // work once and then lock the vault out.
      const appKey = flow.extras.clientId || PLAINVA_DROPBOX_APP_KEY;
      const tok = await exchangeDropboxCode(
        { appKey, code, codeVerifier: flow.verifier, redirectUri: OAUTH_REDIRECT_URI },
        webdavFetch,
      );
      if (!tok.refreshToken) throw new Error("provider returned no refresh token");
      mp = {
        provider: "dropbox",
        creds: {
          appKey,
          refreshToken: tok.refreshToken,
          rootPath: flow.extras.rootPath || undefined,
        },
      };
    } else if (flow.provider === "onedrive") {
      const clientId = flow.extras.clientId || PLAINVA_ONEDRIVE_CLIENT_ID;
      const tok = await exchangeOneDriveCode(
        {
          clientId,
          code,
          codeVerifier: flow.verifier,
          redirectUri: OAUTH_REDIRECT_URI,
          // Microsoft issues the token for the scope it is ASKED for at the
          // exchange, not for the one on the consent page — a widened consent
          // that redeems with the default scope would silently narrow again.
          ...(flow.extras.scope ? { scope: flow.extras.scope } : {}),
        },
        webdavFetch,
      );
      if (!tok.refreshToken) throw new Error("provider returned no refresh token");
      mp = {
        provider: "onedrive",
        creds: {
          clientId,
          refreshToken: tok.refreshToken,
          rootFolderName: flow.extras.rootFolderName || undefined,
          ...(tok.scope !== undefined ? { grantedScope: tok.scope } : {}),
        },
      };
    } else {
      const tok = await exchangeCode(
        {
          clientId: flow.extras.clientId ?? "",
          // Android OAuth clients have no secret; the token endpoint accepts
          // an empty client_secret for them.
          clientSecret: flow.extras.clientSecret ?? "",
          code,
          codeVerifier: flow.verifier,
          redirectUri: DRIVE_REDIRECT_URI,
        },
        webdavFetch,
      );
      if (!tok.refreshToken) throw new Error("provider returned no refresh token");
      mp = {
        provider: "drive",
        creds: {
          clientId: flow.extras.clientId ?? "",
          clientSecret: flow.extras.clientSecret || undefined,
          refreshToken: tok.refreshToken,
          rootFolderName: flow.extras.rootFolderName || undefined,
          // The GRANT, not the request — see DriveMobileCredentials.
          ...(tok.scope !== undefined ? { grantedScope: tok.scope } : {}),
        },
      };
    }
    // Reconnect an EXISTING vault (dead token): write the fresh token into its
    // slot and restart its worker — no folder pick, no new vault.
    if (flow.extras.reconnectVaultId) {
      await reauthorizeVault(flow.extras.reconnectVaultId, mp);
      toast.info(i18n.t("mobile.reconnected", { defaultValue: "Konto neu verbunden." }));
      return true;
    }
    // Two-phase folder pick (#10): don't create the vault yet — hold the fresh
    // token and let the React host browse the cloud folders, then finishConnect.
    await offerFolderPicker(mp, flow.extras);
  } catch (e) {
    if (flow && params.get("state") === flow.state) await recordConnectOutcome(flow.extras.serviceContext, "files", { state: "failed", message: e instanceof Error ? e.message : String(e) }).catch(() => {});
    toast.error(...connectionFailureToast(e));
  }
  return true;
}

async function offerFolderPicker(provider: MobileSyncProvider, extras: OAuthExtras): Promise<void> {
  const folderState: PendingFolder = { provider, createTemplateId: extras.createTemplateId ?? null, context: extras.serviceContext, ...(extras.access ? { access: extras.access } : {}), createdAt: Date.now() };
  await withAccountCredentialLock(FOLDER_KEY, async () => {
    await getPlatformServices().credentials.writeSecret(FOLDER_KEY, folderState);
    if (!sameStoredValue(await getPlatformServices().credentials.readSecret(FOLDER_KEY), folderState)) throw new ServiceConnectionError("storageFailed");
  });
  pendingConnect = provider;
  pendingCreateTemplateId = folderState.createTemplateId;
  pendingAccess = folderState.access;
  pendingServiceContext = folderState.context;
  pendingRun++;
  // A run that started before its sign-in (Dropbox) is signed in now.
  await markConnectSignedIn(folderState.context).catch(() => undefined);
  releaseFlowVault(FILE_FLOW);
  window.dispatchEvent(new CustomEvent("plainva-oauth-choose-folder"));
}
