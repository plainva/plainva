import { fetch as httpFetch } from "@tauri-apps/plugin-http";
import { adoptedPimConfig, ownConfirmedAccessConfig, reportingTo } from "@plainva/ui";
import { CalDavPimTarget, GooglePimTarget, GraphPimTarget, type PimAccountRow, type IPimTarget } from "@plainva/core";
import { isDevicePimSupported, requestDevicePimAccess, type DevicePimStatus } from "../../platform/devicePim";
import { calendarGrantProbe } from "../accountBroker";
import { restartPimAccountAfterLogin, type PimRuntime } from "./pimRuntime";
import { authorizeGooglePim, authorizeMicrosoftPim, buildPimAuthProvider } from "./pimAuth";
import { savePimCredentials, clearPimCredentials, getPimCredentials, type PimStoredCredentials } from "./pimCredentials";
import { getDeviceId, noteAccountRemovedLocally } from "../settingsProfile";
import {
  accountToAdoptInto,
  adoptAccountInto,
  parseGoogleUserInfo,
  parseMicrosoftMe,
  verifiedProviderIdentityOf,
  VERIFIED_PROVIDER_IDENTITY_KEY,
  assertConnectionIdentity,
  type VerifiedProviderIdentity,
  removeEmptyPasswordDuplicates,
  withAccountCredentialLock,
} from "@plainva/ui";
import { loadCloudAccounts } from "../cloudAccounts";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Account management used by the settings section: connect flows (validate by
 * actually listing the account's calendars — a connect that cannot list is a
 * failed connect and persists NOTHING), removal (cache + keychain), toggles.
 */

function newAccountId(): string {
  return crypto.randomUUID();
}

/**
 * Proves a CalDAV credential set without touching any stored slot — the
 * counterpart to the mail core's checkMailLogin. Used by the account-wide
 * password update (stage B / B1), which must validate EVERY service before it
 * writes the first one.
 */
/**
 * The desktop has no "device" account by decision (EventKit plan E3): macOS
 * would have EventKit, Windows and Linux have nothing comparable, and a
 * provider that exists on one desktop platform is the kind of asymmetry nobody
 * can explain. The desktop reaches the same calendars through CalDAV, Google
 * and Graph; a row with provider "device" cannot arrive here (the profile
 * never carries one, E8) and would build no target.
 */
export const DESKTOP_PIM_PROVIDERS = ["caldav", "google", "microsoft"] as const;

export async function checkCalDavLogin(opts: { url: string; user: string; pass: string }): Promise<void> {
  const calendars = await new CalDavPimTarget(opts, httpFetch).listCalendars();
  if (calendars.length === 0) throw new Error("No calendars found on this server.");
}

/**
 * Moves a validated connect onto an account this vault already holds, when the
 * provider says they are the same one.
 *
 * The move itself is shared with the phone (`adoptAccountInto`) — including the
 * re-read of the possibly rotated credential and the order the cascade demands.
 * What is local here is the question of WHETHER to adopt, and what the merged
 * account row should say afterwards.
 */
async function adoptIfKnown(
  runtime: PimRuntime,
  vaultPath: string,
  fresh: PimAccountRow,
  creds: PimStoredCredentials,
  prefer: string | undefined,
): Promise<PimAccountRow | null> {
  assertPimRuntime(runtime);
  const existing = await runtime.cache.listAccounts();
  assertPimRuntime(runtime);
  const target = accountToAdoptInto(existing, {
    id: fresh.id,
    provider: fresh.provider,
    identity: verifiedProviderIdentityOf(fresh),
    // A CalDAV row is the same account when server and user are (GitHub issue 174).
    config: fresh.config,
  }, prefer);
  if (!target) return null;

  await adoptAccountInto(
    {
      getCredentials: (v, id) => { assertPimRuntime(runtime); return getPimCredentials(v, id); },
      saveCredentials: (v, id, c) => { assertPimRuntime(runtime); return savePimCredentials(v, id, c as PimStoredCredentials); },
      clearCredentials: (v, id) => { assertPimRuntime(runtime); return clearPimCredentials(v, id); },
      reassignRows: (from, to) => { assertPimRuntime(runtime); return runtime.cache.reassignAccountRows(from, to); },
      deleteAccount: (id) => { assertPimRuntime(runtime); return runtime.cache.deleteAccount(id); },
    },
    { vault: vaultPath, freshId: fresh.id, targetId: target.id, validatedCreds: creds },
  );

  // Keep the target's identity, take the fresh label and config: a re-connect
  // is also how a renamed account gets its new name.
  // The accesses other devices confirmed for the row stay (`adoptedPimConfig`).
  return { ...target, label: fresh.label, config: adoptedPimConfig(target.config, fresh.config), enabled: true };
}

/** The lane a calendar connect and the removal of empty duplicates share. */
const pimConnectLane = (vaultPath: string) => `pim-connect:${vaultPath}`;

/**
 * Removes calendar rows that only duplicate another row of the same password
 * access and carry nothing — no sign-in here, nothing fetched, no card with
 * another service (GitHub issue 174, decided 2026-11-16; the rule is the shared
 * `planEmptyPasswordDuplicates`). They came with the settings of another
 * device that spelled the address differently. Local only: no deletion mark,
 * the other device keeps its row. Runs after a settings import and when a
 * vault opens; returns the removed ids.
 */
export function foldEmptyCalendarDuplicates(runtime: PimRuntime, vaultPath: string): Promise<string[]> {
  return withAccountCredentialLock(pimConnectLane(vaultPath), () => removeEmptyPasswordDuplicates({
    listAccounts: () => { assertPimRuntime(runtime); return runtime.cache.listAccounts(); },
    listCalendars: (id) => runtime.cache.listCalendars(id),
    listTaskLists: (id) => runtime.cache.listTaskLists(id),
    deleteAccount: (id) => { assertPimRuntime(runtime); return runtime.cache.deleteAccount(id); },
    listCards: () => loadCloudAccounts(vaultPath),
    hasCredentials: async (id) => (await getPimCredentials(vaultPath, id)) !== null,
  }));
}

function assertPimRuntime(runtime: PimRuntime): void {
  if (!runtime.isActive()) throw new Error("pim runtime changed");
}

async function finishConnect(
  runtime: PimRuntime,
  vaultPath: string,
  account: PimAccountRow,
  creds: PimStoredCredentials,
  options: { validationTarget?: IPimTarget; deferStart?: boolean; prefer?: string } = {},
): Promise<PimAccountRow> {
  assertPimRuntime(runtime);
  const target = options.validationTarget ?? await runtime.buildTarget(account);
  if (!target) throw new Error("Calendar validation is unavailable");
  const calendars = await target.listCalendars();
  const lists = await target.listTaskLists();
  // How THIS device reached the account and whose it is, as the server said
  // (GitHub issue 174): it decides which rows are one, under this device's id.
  const access = target.confirmedAccess?.();
  if (access) {
    const device = await Promise.resolve().then(() => getDeviceId()).catch(() => null);
    account = { ...account, config: { ...account.config, ...ownConfirmedAccessConfig(device, access) } };
  }
  assertPimRuntime(runtime);
  creds = { ...creds, loginRevision: crypto.randomUUID() };
  // One lane with the removal of empty duplicate rows (`foldEmptyCalendarDuplicates`):
  // a row this connect signs in is never taken away between the two steps.
  account = await withAccountCredentialLock(pimConnectLane(vaultPath), async () => {
    // Is this a repair of an account we already have? Connecting again is the
    // normal fix for an expired sign-in, and every connect mints a new id — so
    // without this the vault ends up with two rows for one account while the
    // task anchors and cursors stay with the old one (C22).
    const adopted = await adoptIfKnown(runtime, vaultPath, account, creds, options.prefer);
    let row = adopted ?? account;

    // Persist secret + account only after listCalendars proved the connection.
    assertPimRuntime(runtime);
    if (!adopted) await savePimCredentials(vaultPath, row.id, creds);
    assertPimRuntime(runtime);
    if (options.deferStart) row = { ...row, enabled: false };
    await runtime.cache.upsertAccount(row);
    return row;
  });
  assertPimRuntime(runtime);
  await runtime.cache.replaceCalendars(account.id, calendars);
  assertPimRuntime(runtime);
  await runtime.cache.replaceTaskLists(account.id, lists);
  // First data pull runs in the background — the section renders immediately.
  if (!options.deferStart) await restartPimAccountAfterLogin(runtime, account.id);
  return account;
}

export async function connectCalDavAccount(
  runtime: PimRuntime,
  vaultPath: string,
  /** `prefer`: the row the card being connected binds (`adoptPreferenceForCard`). */
  opts: { url: string; user: string; pass: string; prefer?: string }
): Promise<PimAccountRow> {
  const target = new CalDavPimTarget({ url: opts.url, user: opts.user, pass: opts.pass }, httpFetch);
  const calendars = await target.listCalendars();
  if (calendars.length === 0) throw new Error("No calendars found on this server.");
  const host = new URL(opts.url).host;
  const account: PimAccountRow = {
    id: newAccountId(),
    provider: "caldav",
    label: `${opts.user}@${host}`,
    config: { url: opts.url, user: opts.user },
    enabled: true,
  };
  return finishConnect(runtime, vaultPath, account, { kind: "caldav", url: opts.url, user: opts.user, pass: opts.pass }, { validationTarget: target, prefer: opts.prefer });
}

export async function connectGoogleAccount(
  runtime: PimRuntime,
  vaultPath: string,
  /**
   * `refreshToken` short-circuits the consent: the cloud-accounts wizard may
   * already hold one from a single union-scope run covering files AND calendar
   * (stage B / B2). `viaBroker` says that token now lives in the ACCOUNT slot,
   * so this slot must NOT keep a copy — copies were what drifted apart and left
   * a calendar dead while the file sync kept working (finding 2026-07-28).
   */
  opts: { clientId: string; clientSecret: string; refreshToken?: string; viaBroker?: boolean; brokerAccountId?: string; expectedIdentity?: VerifiedProviderIdentity; prefer?: string }
): Promise<PimAccountRow> {
  const { refreshToken } = opts.viaBroker
    ? { refreshToken: "" }
    : opts.refreshToken
      ? { refreshToken: opts.refreshToken }
      : await authorizeGooglePim(opts);
  const id = newAccountId();
  let creds: PimStoredCredentials = { kind: "google", clientId: opts.clientId, clientSecret: opts.clientSecret, refreshToken };
  const provisionalAuth = opts.viaBroker && opts.brokerAccountId ? await calendarGrantProbe(vaultPath, opts.brokerAccountId, "google", opts, true) : undefined;
  if (opts.viaBroker && !provisionalAuth) throw new Error("Missing explicit account for calendar connection");
  // Validate + derive the label: Google's primary calendar id IS the address.
  const auth = buildPimAuthProvider(vaultPath, id, creds, { provisionalAuth, onRotation: async (_previous, next) => { creds = next; } });
  const target = new GooglePimTarget(auth, httpFetch);
  const accessToken = await auth.getAccessToken();
  const [calendars, profileResponse] = await Promise.all([
    target.listCalendars(),
    httpFetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).catch(() => null),
  ]);
  const profile = profileResponse?.ok
    ? parseGoogleUserInfo(await profileResponse.json())
    : null;
  assertPimRuntime(runtime);
  assertConnectionIdentity(opts.expectedIdentity, profile?.identity ?? null);
  await target.listTaskLists();
  const label = profile?.label ?? calendars.find((c) => c.primary)?.id ?? "Google";
  const account: PimAccountRow = {
    id,
    provider: "google",
    label,
    config: {
      clientId: opts.clientId,
      ...(profile ? { [VERIFIED_PROVIDER_IDENTITY_KEY]: profile.identity } : {}),
    },
    enabled: true,
  };
  return finishConnect(runtime, vaultPath, account, creds, { validationTarget: target, deferStart: opts.viaBroker, prefer: opts.prefer });
}

export async function connectMicrosoftAccount(
  runtime: PimRuntime,
  vaultPath: string,
  /**
   * `viaBroker` marks an account whose refresh token lives in the shared
   * account slot (union consent, stage B): no consent of our own, and the
   * per-service slot deliberately stores an empty token because every read
   * goes through the broker.
   */
  opts: { clientId: string; viaBroker?: boolean; brokerAccountId?: string; expectedIdentity?: VerifiedProviderIdentity; prefer?: string }
): Promise<PimAccountRow> {
  const { refreshToken } = opts.viaBroker ? { refreshToken: "" } : await authorizeMicrosoftPim(opts);
  const id = newAccountId();
  let creds: PimStoredCredentials = { kind: "microsoft", clientId: opts.clientId, refreshToken };
  const provisionalAuth = opts.viaBroker && opts.brokerAccountId ? await calendarGrantProbe(vaultPath, opts.brokerAccountId, "microsoft", opts, true) : undefined;
  if (opts.viaBroker && !provisionalAuth) throw new Error("Missing explicit account for calendar connection");
  const auth = buildPimAuthProvider(vaultPath, id, creds, { provisionalAuth, onRotation: async (_previous, next) => { creds = next; } });
  // Label from Graph /me (User.Read is part of the requested scopes).
  let label = "Microsoft";
  let profile: ReturnType<typeof parseMicrosoftMe> = null;
  try {
    const res = await httpFetch("https://graph.microsoft.com/v1.0/me", {
      headers: { Authorization: `Bearer ${await auth.getAccessToken()}` },
    });
    if (res.ok) {
      const me = await res.json();
      profile = parseMicrosoftMe(me);
      const displayName = (me as { displayName?: unknown }).displayName;
      label = profile?.label
        ?? (typeof displayName === "string" && displayName.trim() ? displayName.trim() : label);
    }
  } catch {
    /* label fallback is fine */
  }
  const target = new GraphPimTarget(auth, httpFetch);
  await target.listCalendars(); // validate before persisting anything
  assertPimRuntime(runtime);
  assertConnectionIdentity(opts.expectedIdentity, profile?.identity ?? null);
  await target.listTaskLists();
  const account: PimAccountRow = {
    id,
    provider: "microsoft",
    label,
    config: {
      clientId: opts.clientId,
      ...(profile ? { [VERIFIED_PROVIDER_IDENTITY_KEY]: profile.identity } : {}),
    },
    enabled: true,
  };
  return finishConnect(runtime, vaultPath, account, creds, { validationTarget: target, deferStart: opts.viaBroker, prefer: opts.prefer });
}

export async function removePimAccount(runtime: PimRuntime, vaultPath: string, accountId: string): Promise<void> {
  // Before it is gone: the tombstone stops the next profile import putting it
  // back, which is what made deleted calendar accounts keep returning (P2).
  await noteAccountRemovedLocally(vaultPath, "pim", accountId).catch(reportingTo("pim:remove-tombstone"));
  // Its password leaves the secrets sync by this act (review 2026-11-18): a
  // comparison of lists cannot tell it from "alice" beside a removed "Alice".
  await retireRemovedCalDavSecret(runtime, vaultPath, accountId).catch(reportingTo("pim:remove-secret"));
  await runtime.cache.deleteAccount(accountId);
  // A sign-in left in the keychain of an account that is gone: for the diagnostics.
  await clearPimCredentials(vaultPath, accountId).catch(reportingTo("pim:remove-credentials"));
}

async function retireRemovedCalDavSecret(runtime: PimRuntime, vaultPath: string, accountId: string): Promise<void> {
  const row = (await runtime.cache.listAccounts()).find((account) => account.id === accountId);
  if (row?.provider !== "caldav") return;
  const creds = await getPimCredentials(vaultPath, accountId).catch(() => null);
  const url = creds?.kind === "caldav" ? creds.url : typeof row.config.url === "string" ? row.config.url : "";
  const user = creds?.kind === "caldav" ? creds.user : typeof row.config.user === "string" ? row.config.user : "";
  if (!url || !user) return;
  const { retireCalDavSecret } = await loadPart(() => import("../settingsSecrets"));
  await retireCalDavSecret(vaultPath, url, user);
}

export async function hasDevicePimAccount(runtime: PimRuntime): Promise<boolean> {
  const rows = await runtime.cache.listAccounts();
  return rows.some((r) => r.provider === "device");
}

export async function connectDevicePimAccount(
  runtime: PimRuntime,
  label: string,
): Promise<{ ok: true; account: PimAccountRow } | { ok: false; status: DevicePimStatus }> {
  if (!isDevicePimSupported()) {
    return { ok: false, status: { events: "unsupported", reminders: "unsupported" } };
  }
  const existing = (await runtime.cache.listAccounts()).find((r) => r.provider === "device");
  if (existing) return { ok: true, account: existing };
  const status = await requestDevicePimAccess();
  if (status.events !== "fullAccess" && status.reminders !== "fullAccess") {
    return { ok: false, status };
  }
  const account: PimAccountRow = {
    id: newAccountId(),
    provider: "device",
    label,
    config: { device: true, platform: "macos" },
    enabled: true,
  };
  await runtime.cache.upsertAccount(account);
  runtime.worker.start();
  void runtime.worker.triggerImmediate();
  return { ok: true, account };
}

export async function setPimAccountEnabled(runtime: PimRuntime, account: PimAccountRow, enabled: boolean): Promise<void> {
  await runtime.cache.upsertAccount({ ...account, enabled });
  if (enabled) void runtime.worker.triggerImmediate();
}
