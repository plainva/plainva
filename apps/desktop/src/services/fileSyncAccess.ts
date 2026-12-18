import type { S3Credentials, WebDavCredentials } from "@plainva/core";
import { confirmationEndpoint, isEndpointConfirmedIn, isSignedOutSlot, readStoredSignIn, type SyncProviderId } from "@plainva/ui";
import { fileBrokerTokenProvider } from "./accountBroker";
import {
  credentialManager,
  type DriveStoredCredentials,
  type DropboxStoredCredentials,
  type OneDriveStoredCredentials,
} from "./CredentialManager";

/**
 * One answer to "does THIS device reach the vault's file provider?".
 *
 * The question has two halves that used to be answered in two places: the
 * loader decided whether to build a sync target at all, and the account surface
 * decided what to render — from the mere EXISTENCE of a credential slot. Those
 * two drifted apart, and the gap was invisible by construction: an account
 * connected through the union consent leaves its per-service slot without a
 * refresh token ON PURPOSE (cloud accounts stage B), so the slot existed, the
 * card said "connected", the loader built nothing, and the vault came up local
 * with the file sync silently off (findings 2026-07-30 and 2026-08-19).
 *
 * The rule therefore lives here once, and both sides read it.
 */

export interface SyncSlots {
  drive: DriveStoredCredentials | null;
  onedrive: OneDriveStoredCredentials | null;
  dropbox: DropboxStoredCredentials | null;
  s3: S3Credentials | null;
  webdav: WebDavCredentials | null;
}

export interface FileSyncAccess {
  /** Provider this vault syncs through (slot precedence), null when none. */
  provider: SyncProviderId | null;
  /** Per provider: this device holds everything needed to open it. */
  ready: Record<SyncProviderId, boolean>;
  /**
   * A provider IS configured, but nothing on this device opens it — neither its
   * own token nor the broker. Worth saying out loud; going quiet here is what
   * made the failure invisible.
   */
  blocked: SyncProviderId | null;
  /**
   * The blocked provider lost its password, secret key or token to "Sign out
   * on this device" (plan "Verbinden", V2): signing in is the fix.
   */
  signedOut?: boolean;
  /**
   * The blocked provider's address has no TLS or is in a private network, and
   * this device never confirmed it (F57): its password stays here until the
   * account page's **Confirm address**.
   */
  unconfirmed?: boolean;
  /**
   * A slot of this provider could not be read, twice (finding 2026-12-18):
   * what it holds is unknown here, so nothing is claimed about it — the card
   * is not turned to "sign in", and opening the vault says it in its status.
   */
  unreadable?: SyncProviderId;
}

/** WebDAV and S3 addresses this device has not confirmed (`endpointConfirmation.ts`). */
export type UnconfirmedSlots = Partial<Record<"s3" | "webdav", boolean>>;

/** Which of the vault's password slots point at an address this device never confirmed. */
export async function unconfirmedSyncSlots(vaultPath: string, slots: Pick<SyncSlots, "s3" | "webdav">): Promise<UnconfirmedSlots> {
  const [s3, webdav] = await Promise.all([
    slots.s3 ? isEndpointConfirmedIn(vaultPath, confirmationEndpoint(slots.s3.endpoint)).then((ok) => !ok) : false,
    slots.webdav ? isEndpointConfirmedIn(vaultPath, confirmationEndpoint(slots.webdav.url)).then((ok) => !ok) : false,
  ]);
  return { ...(s3 ? { s3 } : {}), ...(webdav ? { webdav } : {}) };
}

/** Pure decision, so both callers can be tested without a keychain. */
export function resolveFileSyncAccess(slots: SyncSlots, filesViaBroker: { drive: boolean; onedrive: boolean }, unconfirmed: UnconfirmedSlots = {}): FileSyncAccess {
  const { drive, onedrive, dropbox, s3, webdav } = slots;
  const ready: Record<SyncProviderId, boolean> = {
    // Broker-backed accounts keep their ONE refresh token in the account slot
    // and leave this one empty on purpose — demanding a token here declared
    // exactly those accounts "not ready".
    drive: !!(drive && drive.clientId && drive.clientSecret && (drive.refreshToken || filesViaBroker.drive)),
    onedrive: !!(onedrive && onedrive.clientId && (onedrive.refreshToken || filesViaBroker.onedrive)),
    // Dropbox has no broker family: its token is always its own.
    dropbox: !!(dropbox && dropbox.appKey && dropbox.refreshToken),
    s3: !!(s3 && s3.endpoint && s3.bucket && s3.accessKeyId && s3.secretAccessKey && s3.region) && !unconfirmed.s3,
    webdav: !!(webdav && webdav.url && !isSignedOutSlot(webdav)) && !unconfirmed.webdav,
  };

  // Same precedence as the settings form; the XOR rule means at most one slot
  // is filled anyway, so this only decides which half-filled one to name.
  const provider: SyncProviderId | null = ready.drive
    ? "drive"
    : ready.onedrive
      ? "onedrive"
      : ready.dropbox
        ? "dropbox"
        : ready.s3
          ? "s3"
          : ready.webdav
            ? "webdav"
            : null;

  const blocked: SyncProviderId | null =
    provider !== null
      ? null
      : drive
        ? "drive"
        : onedrive
          ? "onedrive"
          : dropbox
            ? "dropbox"
            : s3
              ? "s3"
              : webdav
                ? "webdav"
                : null;

  const blockedSlot = blocked ? slots[blocked] : null;
  // Only the mark sign-out leaves says "signed out"; an empty password alone is a server without one.
  const notConfirmed = (blocked === "s3" || blocked === "webdav") && !!unconfirmed[blocked];
  // Unconfirmed reads as signed out: nothing of the vault goes there, the settings profile included.
  const signedOut = (!!blockedSlot && isSignedOutSlot(blockedSlot)) || notConfirmed;
  return { provider, ready, blocked, ...(signedOut ? { signedOut } : {}), ...(notConfirmed ? { unconfirmed: true } : {}) };
}

/**
 * Reads this vault's slots. A missing slot counts as absent; one that could
 * not be read is asked once more (`readStoredSignIn`) and then named in
 * `unreadable` — never taken for a vault without that provider, and never for
 * one signed out (finding 2026-12-18).
 */
export async function loadSyncSlots(vaultPath: string): Promise<SyncSlots & { unreadable: SyncProviderId | null }> {
  const reads = await Promise.all([
    readStoredSignIn("drive", () => credentialManager.getDriveCredentials(vaultPath)),
    readStoredSignIn("onedrive", () => credentialManager.getOneDriveCredentials(vaultPath)),
    readStoredSignIn("dropbox", () => credentialManager.getDropboxCredentials(vaultPath)),
    readStoredSignIn("s3", () => credentialManager.getS3Credentials(vaultPath)),
    readStoredSignIn("webdav", () => credentialManager.getWebDavCredentials(vaultPath)),
  ] as const);
  const order = ["drive", "onedrive", "dropbox", "s3", "webdav"] as const;
  const unreadable = order.find((_, i) => !!reads[i]!.unreadable) ?? null;
  return { drive: reads[0].value, onedrive: reads[1].value, dropbox: reads[2].value, s3: reads[3].value, webdav: reads[4].value, unreadable };
}

/** The full answer for a vault, broker included. */
export async function readFileSyncAccess(vaultPath: string): Promise<FileSyncAccess> {
  const { unreadable, ...slots } = await loadSyncSlots(vaultPath);
  const viaBroker = {
    drive: !!(slots.drive && await fileBrokerTokenProvider(vaultPath, { provider: "drive", ...slots.drive })),
    onedrive: !!(slots.onedrive && await fileBrokerTokenProvider(vaultPath, { provider: "onedrive", ...slots.onedrive })),
  };
  const access = resolveFileSyncAccess(slots, viaBroker, await unconfirmedSyncSlots(vaultPath, slots));
  return unreadable ? { ...access, unreadable } : access;
}
