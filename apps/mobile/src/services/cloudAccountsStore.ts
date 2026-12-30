import { sameStoredValue } from "@plainva/core";
import {
  accountRemovedHere,
  getPlatformServices,
  isUnreadableSecret,
  passwordAccountIdentity,
  pimPasswordIdentity,
  reconcileCloudAccounts,
  verifiedProviderIdentityOf,
  type CloudAccountRecord,
  type ObservedCloudState,
  type SyncProviderId,
} from "@plainva/ui";
import { listMailAccounts, mailAccountKind } from "@plainva/ui/mail";
import { listPimAccounts, pimAccountsHeldAfterRebuild } from "./pim/pimService";
import { getActiveVaultEntry } from "./vaultRegistry";
import { syncProviderSlot, type MobileSyncProvider } from "./syncSlot";
import { loadProfileAccountMap } from "./profileAccountMap";

/**
 * The phone's cloud-account registry — a real one, stored per vault, the same
 * `CloudAccountRecord[]` the desktop keeps (plan decision E4).
 *
 * The mobile Cloud accounts screen used to DERIVE its list from the PIM and
 * mail accounts it happened to find. Derivation cannot know two things that
 * matter: which provider family an account belongs to (a self-hosted CalDAV
 * server is not distinguishable from any other WebDAV by its URL alone), and
 * which services belong to the SAME account. The first one broke the secrets
 * sync — the desktop said "nextcloud", the phone said "webdav", and the
 * credential binding never matched. The second made one account look like two.
 *
 * The record set is also what travels in the settings profile, so a phone that
 * only derived its own view would silently drop the desktop's registry on every
 * round trip.
 */

const registryKey = (vaultId: string) => `cloudAccounts_${vaultId}`;
export const CLOUD_ACCOUNTS_EVENT = "m-cloud-accounts-changed";

async function store() {
  return getPlatformServices().loadSettings();
}

export async function loadCloudAccounts(vaultId: string): Promise<CloudAccountRecord[]> {
  const raw = await (await store()).get<CloudAccountRecord[]>(registryKey(vaultId));
  return Array.isArray(raw) ? raw.filter((r) => r && typeof r.id === "string" && !!r.services) : [];
}

export async function saveCloudAccounts(vaultId: string, records: CloudAccountRecord[]): Promise<void> {
  const s = await store();
  await s.set(registryKey(vaultId), records);
  await s.save();
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(CLOUD_ACCOUNTS_EVENT));
}

/** Drops the registry of a deleted vault (mirrors clearMobileSyncState). */
export async function clearCloudAccounts(vaultId: string): Promise<void> {
  const s = await store();
  await s.delete(registryKey(vaultId));
  await s.save();
}

/** What the subsystems on this device currently report. */
async function observe(vaultId: string): Promise<ObservedCloudState> {
  const active = await getActiveVaultEntry().catch(() => null);
  // Only the vault being reconciled says what its file sync is: another
  // vault's entry (a switch under way) is no observation of this one.
  const entry = active?.id === vaultId ? active : null;
  const pim = (await listPimAccounts()).map((a) => ({
    id: a.id,
    provider: a.provider,
    label: a.label,
    verifiedProviderIdentity: verifiedProviderIdentityOf(a) ?? undefined,
    ...(typeof a.config.clientId === "string" ? { byoClientId: a.config.clientId } : {}),
    ...(pimPasswordIdentity(a) ? { passwordIdentity: pimPasswordIdentity(a)! } : {}),
  }));
  const mail = (await listMailAccounts(vaultId)).map((a) => ({
    id: a.id,
    kind: mailAccountKind(a),
    label: a.label,
    user: a.user,
    host: a.host,
    ...(a.clientId ? { byoClientId: a.clientId } : {}),
  }));
  // The registry entry stores the provider as a plain string; only the five
  // known sync providers are meaningful here.
  const provider = entry?.provider as SyncProviderId | undefined;
  const knownProvider = provider && (["webdav", "drive", "onedrive", "dropbox", "s3"] as const).includes(provider) ? provider : undefined;
  // The identity of the files connection comes from the card the backfill
  // wrote — the sync slot itself stores a token and nothing else. Reporting it
  // is what lets the reconcile fold a files card and a calendar card of the
  // same account; without it the phone observed an anonymous connection and
  // kept them apart (finding 2026-08-19). Same fields the desktop observes.
  const filesRecord = knownProvider
    ? (await loadCloudAccounts(vaultId)).find((r) => r.services.files?.provider === knownProvider)
    : undefined;
  // Server and user of a WebDAV connection name its account as surely as a
  // verified identity (GitHub issue 174): the calendar of the same Nextcloud joins its card.
  const slot = knownProvider === "webdav"
    ? await getPlatformServices().credentials.readSecret<MobileSyncProvider>(syncProviderSlot(vaultId))
    : null;
  const passwordIdentity = slot?.provider === "webdav" ? passwordAccountIdentity(slot.creds?.url, slot.creds?.user) : null;
  return {
    ...(knownProvider
      ? {
          sync: {
            provider: knownProvider,
            ...(filesRecord?.label ? { identity: filesRecord.label } : {}),
            ...(filesRecord?.verifiedProviderIdentity
              ? { verifiedProviderIdentity: filesRecord.verifiedProviderIdentity }
              : {}),
            ...(filesRecord?.family ? { family: filesRecord.family } : {}),
            ...(passwordIdentity ? { passwordIdentity } : {}),
          },
        }
      : {}),
    pim,
    mail,
  };
}

/**
 * Reconciles the stored registry against what this device actually has.
 *
 * Deliberately conservative in one place: when the PIM runtime is not up yet,
 * its accounts are fed back from the STORED registry instead of being observed
 * as absent — otherwise a boot race would drop every calendar account from the
 * registry and, through the profile, from the other devices too.
 */
export async function refreshCloudAccounts(vaultId: string, pimReady: boolean): Promise<CloudAccountRecord[]> {
  const stored = await loadCloudAccounts(vaultId);
  // A sign-in nobody could read is no observation (finding 2026-12-28): the
  // cards stay as stored, nothing is reconciled or written this round.
  let observed: ObservedCloudState;
  try {
    observed = await observe(vaultId);
  } catch (error) {
    if (isUnreadableSecret(error)) return stored;
    throw error;
  }
  if (!pimReady) {
    observed.pim = stored
      .filter((r) => r.services.calendar)
      .map((r) => ({ id: r.services.calendar!.pimAccountId, provider: "caldav" as const, label: r.label }));
  } else if (await pimAccountsHeldAfterRebuild()) {
    // An index database rebuilt at the start: each account not back yet
    // keeps its card's reference until the settings sync has applied the
    // document (`restoreAccountsAfterRebuild`), one by one. Not one removed
    // here: its absence is the removal, not the rebuild.
    const back = new Set(observed.pim.map((p) => p.id));
    const map = await loadProfileAccountMap(vaultId);
    for (const r of stored) {
      const id = r.services.calendar?.pimAccountId;
      if (id && !back.has(id) && !accountRemovedHere(map, "pim", id)) observed.pim.push({ id, provider: "caldav" as const, label: r.label });
    }
  }
  if (!observed.sync && (await getActiveVaultEntry().catch(() => null))?.id !== vaultId) {
    // Not the open vault: its file sync cannot be observed here, so a stored
    // files reference is carried through rather than dropped.
    const files = stored.find((r) => r.services.files);
    if (files?.services.files) observed.sync = { provider: files.services.files.provider };
  }
  const next = reconcileCloudAccounts(stored, observed);
  if (!sameStoredValue(next, stored)) await saveCloudAccounts(vaultId, next);
  return next;
}

/** The subsystem events after which the cards may no longer match what this device has. */
const RECONCILE_EVENTS = ["m-mail-changed", "m-pim-changed", "m-accounts-imported"] as const;

/**
 * Keeps the open vault's cards in step with its calendars and mailboxes, as
 * the desktop does on opening a vault and after every change (Sammelplan
 * § 3.105).
 *
 * The phone's only caller of `refreshCloudAccounts` sat in the settings
 * export and was taken out on 31.07. - rightly: an export is a projection and
 * must not write. Nothing took its place, so a card kept naming a mailbox that
 * was removed (connecting mail again at that card was refused as "the account
 * changed"), and two cards naming one mailbox both stayed. It runs now when
 * the vault opens and after the events that change a calendar or a mailbox,
 * one run at a time, and writes only when something changed.
 * `isPimReady` says whether the calendar list can be read yet; until then the
 * stored calendar references are kept, never dropped.
 */
export function startCloudAccountsReconcile(vaultId: string, isPimReady: () => boolean): () => void {
  let stopped = false;
  let running: Promise<unknown> | null = null;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const run = () => {
    if (stopped) return;
    if (running) { again = true; return; }
    running = refreshCloudAccounts(vaultId, isPimReady())
      .catch((e) => console.error("[cloudAccounts] reconcile failed", e))
      .finally(() => {
        running = null;
        if (again && !stopped) { again = false; run(); }
      });
  };
  // Events come in bursts (a calendar cycle writes many); one run answers them.
  const soon = () => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; run(); }, 250);
  };
  run();
  if (typeof window !== "undefined") for (const name of RECONCILE_EVENTS) window.addEventListener(name, soon);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    if (typeof window !== "undefined") for (const name of RECONCILE_EVENTS) window.removeEventListener(name, soon);
  };
}
