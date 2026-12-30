import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import { accountRemovedHere, isUnreadableSecret, reportingTo } from "@plainva/ui";
import {
  ONEDRIVE_DEFAULT_SCOPE,
  refreshDriveAccessToken,
  refreshDropboxAccessToken,
  refreshOneDriveAccessToken,
  sameStoredValue,
  storedJson,
  type PimAccountRow,
} from "@plainva/core";
import {
  calendarSwitches,
  reconcileCloudAccounts,
  familyOfSyncProvider,
  looksLikeNextcloud,
  identityKey,
  parseDriveAboutIdentity,
  parseDropboxAccountIdentity,
  parseGoogleUserInfo,
  parseMicrosoftMe,
  familyOfWebDavUrl,
  familyOfCalDavUrl,
  familyOfImapHost,
  verifiedProviderIdentityOf,
  passwordAccountIdentity,
  pimPasswordIdentity,
  PLAINVA_ONEDRIVE_CLIENT_ID,
  PLAINVA_DROPBOX_APP_KEY,
  type CloudAccountRecord,
  type ObservedCloudState,
  type SyncProviderId,
} from "@plainva/ui";
import { getSettingsStore } from "./settingsStore";
import { loadProfileAccountMap } from "./profileAccountMap";
import { credentialManager } from "./CredentialManager";
import { listMailAccounts, mailAccountKind } from "@plainva/ui/mail";
import type { PimRuntime } from "./pim/pimRuntime";
import { getPimCredentials } from "./pim/pimCredentials";

/**
 * Desktop side of the cloud-account registry (stage A of the central
 * "Cloud-Konten" plan): a per-vault settings-store entry that GROUPS the three
 * subsystem stores (sync keychain slots, pim_accounts, mail accounts) into
 * user-visible accounts. References only — the subsystems stay the runtime
 * truth, reconciliation is additive and never re-authenticates or deletes
 * subsystem state.
 */

export const CLOUD_ACCOUNTS_EVENT = "plainva-cloud-accounts-changed";

export const cloudAccountsRegistryKey = (vaultPath: string) => `cloudAccounts_${btoa(unescape(encodeURIComponent(vaultPath)))}`;

export async function loadCloudAccounts(vaultPath: string): Promise<CloudAccountRecord[]> {
  const store = await getSettingsStore();
  const raw = await store.get<CloudAccountRecord[]>(cloudAccountsRegistryKey(vaultPath));
  return Array.isArray(raw) ? raw.filter((r) => r && typeof r.id === "string" && !!r.services) : [];
}

export async function saveCloudAccounts(vaultPath: string, records: CloudAccountRecord[]): Promise<void> {
  const store = await getSettingsStore();
  await store.set(cloudAccountsRegistryKey(vaultPath), records);
  await store.save();
  window.dispatchEvent(new CustomEvent(CLOUD_ACCOUNTS_EVENT, { detail: { vaultPath } }));
}

/**
 * The provider the settings show for a vault (`SettingsModal`): `unreadable`
 * where a sync slot could not be read, which says nothing about the provider
 * -- never "none" (finding 2026-12-28; review of 2026-12-29, F9).
 */
export async function shownSyncProvider(vaultPath: string): Promise<{ provider: NonNullable<ObservedCloudState["sync"]>["provider"] | "none" } | { unreadable: true }> {
  let observed: ObservedCloudState["sync"];
  try {
    observed = await observeSyncSlot(vaultPath);
  } catch {
    // silent: the answer is `unreadable`; the dialog says it and hides nothing on it.
    return { unreadable: true };
  }
  return { provider: observed?.provider ?? "none" };
}

/**
 * Reads the vault's sync slots and derives the active provider (same
 * precedence as the settings form: drive > onedrive > dropbox > s3 > webdav)
 * plus whatever identity/extra data is derivable WITHOUT network calls.
 */
export async function observeSyncSlot(vaultPath: string): Promise<ObservedCloudState["sync"]> {
  const drive = await credentialManager.getDriveCredentials(vaultPath);
  if (drive) return { provider: "drive", byoClientId: drive.clientId || undefined };
  const onedrive = await credentialManager.getOneDriveCredentials(vaultPath);
  if (onedrive) {
    return {
      provider: "onedrive",
      byoClientId: onedrive.clientId && onedrive.clientId !== PLAINVA_ONEDRIVE_CLIENT_ID ? onedrive.clientId : undefined,
    };
  }
  const dropbox = await credentialManager.getDropboxCredentials(vaultPath);
  if (dropbox) {
    return {
      provider: "dropbox",
      byoClientId: dropbox.appKey && dropbox.appKey !== PLAINVA_DROPBOX_APP_KEY ? dropbox.appKey : undefined,
    };
  }
  const s3 = await credentialManager.getS3Credentials(vaultPath);
  if (s3) return { provider: "s3", identity: s3.bucket || undefined };
  const webdav = await credentialManager.getWebDavCredentials(vaultPath);
  if (webdav) {
    // A catalog provider's WebDAV host (Fastmail/Yandex/…) makes the slot a
    // named suite family; the user field of those suites is the mail address.
    const catalogFamily = familyOfWebDavUrl(webdav.url) ?? undefined;
    let identity: string | undefined;
    if (catalogFamily && identityKey(webdav.user)) {
      identity = webdav.user;
    } else {
      try {
        identity = `${webdav.user}@${new URL(webdav.url).host}`;
      } catch {
        identity = webdav.user || undefined;
      }
    }
    const passwordIdentity = passwordAccountIdentity(webdav.url, webdav.user);
    return {
      provider: "webdav",
      identity,
      flavor: looksLikeNextcloud(webdav.url) ? "nextcloud" : undefined,
      family: catalogFamily,
      ...(passwordIdentity ? { passwordIdentity } : {}),
    };
  }
  return undefined;
}

async function observeState(vaultPath: string, pimRuntime: PimRuntime | null): Promise<ObservedCloudState> {
  const sync = await observeSyncSlot(vaultPath);
  let pim: ObservedCloudState["pim"] = [];
  if (pimRuntime) {
    const rows: PimAccountRow[] = await pimRuntime.cache.listAccounts();
    pim = rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      label: r.label,
      verifiedProviderIdentity: verifiedProviderIdentityOf(r) ?? undefined,
      byoClientId:
        typeof r.config?.clientId === "string" && r.config.clientId !== PLAINVA_ONEDRIVE_CLIENT_ID
          ? r.config.clientId
          : undefined,
      family:
        r.provider === "caldav" && typeof r.config?.url === "string"
          ? (familyOfCalDavUrl(r.config.url) ?? undefined)
          : undefined,
      passwordIdentity: pimPasswordIdentity(r) ?? undefined,
    }));
  }
  const mailAccounts = await listMailAccounts(vaultPath);
  const mail: ObservedCloudState["mail"] = mailAccounts.map((a) => ({
    id: a.id,
    kind: mailAccountKind(a),
    label: a.label,
    user: a.user,
    host: a.host,
    byoClientId: a.clientId && a.clientId !== PLAINVA_ONEDRIVE_CLIENT_ID ? a.clientId : undefined,
    family: mailAccountKind(a) === "imap" ? (familyOfImapHost(a.host) ?? undefined) : undefined,
  }));
  return { sync, pim, mail };
}

/**
 * Loads, reconciles against the live subsystem state and persists the result
 * when it changed. Safe without a pim runtime (closed vault): calendar
 * references are then carried through unverified rather than dropped.
 */
/** Rebuilt at the start, and the settings sync has not applied the document yet: an account's absence says nothing about it. */
async function pimAccountsHeldAfterRebuild(pimRuntime: PimRuntime): Promise<boolean> {
  return (await pimRuntime.cache.accountsAfterRebuild().catch(() => null)) === "held";
}

export async function refreshCloudAccounts(vaultPath: string, pimRuntime: PimRuntime | null): Promise<CloudAccountRecord[]> {
  const stored = await loadCloudAccounts(vaultPath);
  // A sign-in nobody could read is no observation (finding 2026-12-28): taken
  // as "no files service" the reconcile took it off its card and saved that.
  // The cards stay as stored, nothing is reconciled or written this round.
  let observed: ObservedCloudState;
  try {
    observed = await observeState(vaultPath, pimRuntime);
  } catch (error) {
    if (isUnreadableSecret(error)) return stored;
    throw error;
  }
  if (!pimRuntime) {
    // No runtime = no pim truth. Feed the stored calendar refs back as
    // observations so reconcile keeps them instead of treating them as gone.
    observed.pim = stored
      .filter((r) => r.services.calendar)
      .map((r) => ({ id: r.services.calendar!.pimAccountId, provider: "caldav" as const, label: r.label }));
  } else if (await pimAccountsHeldAfterRebuild(pimRuntime)) {
    // An index database rebuilt at the start: each account not back yet
    // keeps its card's reference until the settings sync has applied the
    // document (`restoreAccountsAfterRebuild`), one by one. Not one removed
    // here: its absence is the removal, not the rebuild.
    const back = new Set(observed.pim.map((p) => p.id));
    const map = await loadProfileAccountMap(vaultPath);
    for (const r of stored) {
      const id = r.services.calendar?.pimAccountId;
      if (id && !back.has(id) && !accountRemovedHere(map, "pim", id)) observed.pim.push({ id, provider: "caldav" as const, label: r.label });
    }
  }
  const next = reconcileCloudAccounts(stored, observed);
  // A calendar switched off for the vault on another device stops here too (E3).
  if (pimRuntime?.isActive()) {
    const rows = await pimRuntime.cache.listAccounts().catch(() => []);
    // One that fails is switched again by the next refresh, which asks the same question.
    for (const { row, enabled } of calendarSwitches(next, rows)) await pimRuntime.cache.upsertAccount({ ...row, enabled }).catch(reportingTo("pim:calendar-switch"));
  }
  // `stored` comes back from the store with sorted keys; a text comparison saw
  // a change on every refresh and saved again (finding 2026-09-24).
  if (!sameStoredValue(next, stored) && recordShape(next) !== lastSavedShape.get(vaultPath)) {
    lastSavedShape.set(vaultPath, recordShape(next));
    await saveCloudAccounts(vaultPath, next);
  }
  return next;
}

/**
 * Event-storm guard: saveCloudAccounts dispatches CLOUD_ACCOUNTS_EVENT, whose
 * listeners call refreshCloudAccounts again. When the settings store cannot
 * persist (readonly disk, mocked store), every round would re-derive the same
 * accounts under FRESH random ids and "change" forever. The id-less shape of
 * the last save therefore blocks re-saving the semantically identical result.
 */
const lastSavedShape = new Map<string, string>();
const recordShape = (records: CloudAccountRecord[]): string =>
  storedJson(records.map(({ id: _id, ...rest }) => rest));

/**
 * Identity backfill for an account that holds NO files service.
 *
 * `backfillSyncIdentity` below asks the FILES provider, so a card carrying only
 * calendar (and mail) can never earn a verified identity — and without one the
 * reconcile refuses to fold it into the card holding the same account's files,
 * because folding must never guess from a label. That is exactly how one Google
 * account stays two permanent cards: reported 2026-08-10 with `ml8ln2n0`
 * (calendar + mail) beside `ssqx75e5` (files), both without an identity, and a
 * repair prompt that could never be satisfied.
 *
 * The calendar credential of an OAuth family answers the same question the sync
 * token answers for files, so it is asked here.
 *
 * Deliberately Google-only for now. CalDAV is skipped because a user-entered
 * address is not provider-attested — that would be the label guessing the design
 * forbids. Microsoft is skipped because a calendar token does not necessarily
 * carry `User.Read`, and refreshing it against a foreign scope to find out is
 * not a silent best-effort operation.
 */
export async function backfillCalendarIdentity(vaultPath: string): Promise<CloudAccountRecord[] | null> {
  const records = await loadCloudAccounts(vaultPath);
  const target = records.find(
    (record) => !record.services.files
      && record.services.calendar
      && (!identityKey(record.label) || !record.verifiedProviderIdentity),
  );
  if (!target) return null;
  try {
    const creds = await getPimCredentials(vaultPath, target.services.calendar!.pimAccountId);
    if (creds?.kind !== "google") return null;
    const { accessToken } = await refreshDriveAccessToken(
      { clientId: creds.clientId, clientSecret: creds.clientSecret, refreshToken: creds.refreshToken },
      httpFetch,
    );
    const res = await httpFetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const profile = parseGoogleUserInfo(await res.json());
    const email = profile?.label ?? null;
    const verifiedProviderIdentity = profile?.identity;
    if (!email && !verifiedProviderIdentity) return null;
    const next = records.map((record) => record.id === target.id
      ? {
          ...record,
          ...(email ? { label: email } : {}),
          ...(verifiedProviderIdentity ? { verifiedProviderIdentity } : {}),
        }
      : record);
    await saveCloudAccounts(vaultPath, next);
    return next;
  } catch {
    return null;
  }
}

/**
 * Best-effort identity backfill for the files-only account of this vault
 * (sync slots store tokens without any identity). Cheap where the existing
 * scopes allow it: Google/Microsoft userinfo and Dropbox
 * `get_current_account`. Legacy tokens without the newer identity scope remain
 * unverified until their next consent. Silent on every failure.
 */
export async function backfillSyncIdentity(vaultPath: string): Promise<CloudAccountRecord[] | null> {
  const records = await loadCloudAccounts(vaultPath);
  const target = records.find(
    (record) => record.services.files
      && (!identityKey(record.label) || !record.verifiedProviderIdentity),
  );
  if (!target) return null;
  const provider = target.services.files!.provider;
  try {
    let email: string | null = null;
    let verifiedProviderIdentity: CloudAccountRecord["verifiedProviderIdentity"];
    if (provider === "drive") {
      const creds = await credentialManager.getDriveCredentials(vaultPath);
      if (!creds?.refreshToken) return null;
      const { accessToken } = await refreshDriveAccessToken(
        { clientId: creds.clientId, clientSecret: creds.clientSecret, refreshToken: creds.refreshToken },
        httpFetch
      );
      const profileResponse = await httpFetch(
        "https://openidconnect.googleapis.com/v1/userinfo",
        { headers: { Authorization: `Bearer ${accessToken}` } },
      );
      if (profileResponse.ok) {
        const profile = parseGoogleUserInfo(await profileResponse.json());
        email = profile?.label ?? null;
        verifiedProviderIdentity = profile?.identity;
      }
      if (!email) {
        const res = await httpFetch("https://www.googleapis.com/drive/v3/about?fields=user", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (res.ok) email = parseDriveAboutIdentity(await res.json());
      }
    } else if (provider === "onedrive") {
      const creds = await credentialManager.getOneDriveCredentials(vaultPath);
      if (!creds?.refreshToken) return null;
      const { accessToken } = await refreshOneDriveAccessToken(
        {
          clientId: creds.clientId,
          refreshToken: creds.refreshToken,
          scope: ONEDRIVE_DEFAULT_SCOPE,
        },
        httpFetch,
      );
      const res = await httpFetch("https://graph.microsoft.com/v1.0/me", {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const profile = parseMicrosoftMe(await res.json());
        email = profile?.label ?? null;
        verifiedProviderIdentity = profile?.identity;
      }
    } else if (provider === "dropbox") {
      const creds = await credentialManager.getDropboxCredentials(vaultPath);
      if (!creds?.refreshToken) return null;
      const { accessToken } = await refreshDropboxAccessToken(
        { appKey: creds.appKey, refreshToken: creds.refreshToken },
        httpFetch
      );
      const res = await httpFetch("https://api.dropboxapi.com/2/users/get_current_account", {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) email = parseDropboxAccountIdentity(await res.json());
    }
    if (!email && !verifiedProviderIdentity) return null;
    const next = records.map((record) => record.id === target.id
      ? {
          ...record,
          ...(email ? { label: email } : {}),
          ...(verifiedProviderIdentity ? { verifiedProviderIdentity } : {}),
        }
      : record);
    await saveCloudAccounts(vaultPath, next);
    return next;
  } catch {
    return null;
  }
}

/** Display family of the vault's active sync provider (slim sync page card). */
export function syncProviderFamily(provider: SyncProviderId) {
  return familyOfSyncProvider(provider);
}
