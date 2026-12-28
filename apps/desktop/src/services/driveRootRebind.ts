import { countTransferableFiles } from "@plainva/core";
import { webDavAddressNeedsFolder, webDavDriveFolder } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";
import { TauriVaultAdapter } from "../adapters/TauriVaultAdapter";
import { appConfirm } from "./appDialogs";
import { credentialManager } from "./CredentialManager";

/**
 * A vault bound to a whole cloud drive (issue #231) is never bound to a
 * folder in that drive in the same local folder without asking (review of
 * 2026-12-28, F1): its local folder holds the drive's other files it took in,
 * and the first sync at the folder uploads every one of them into it - 4 of
 * 4 foreign files landed as copies at a played server. Nothing is deleted,
 * but the folder fills with the drive. The question says how many local
 * files would go up and names the way that does not: connecting again in an
 * empty local folder. Cancel is the default; a cancel binds nothing and
 * changes nothing.
 *
 * Asked by every desktop path that writes a WebDAV binding into an existing
 * local folder: the connect wizard (both tiles: a typed folder address and
 * the folder picker) and "Open online vault". The phone binds a connect into
 * a new vault container and asks before it copies anything of the old vault
 * (`reviewVaultTransfer` in `apps/mobile/src/services/accountVaultTransfer.ts`).
 */
export interface DriveRootRebindPorts {
  /** The vault's stored WebDAV address, null without one. */
  storedUrl(vaultPath: string): Promise<string | null>;
  /** The files of the local folder a sync would upload as the vault's own. */
  countLocal(vaultPath: string): Promise<number>;
  /** The question; true binds. */
  ask(count: number, folder: string): Promise<boolean>;
}

const desktopPorts: DriveRootRebindPorts = {
  storedUrl: async (vaultPath) => (await credentialManager.getWebDavCredentials(vaultPath))?.url ?? null,
  countLocal: (vaultPath) => countTransferableFiles(new TauriVaultAdapter(vaultPath)),
  ask: (count, folder) =>
    appConfirm({
      title: i18n.t("cloudAccounts.rebindRootTitle"),
      message: i18n.t("cloudAccounts.rebindRootMsg", { folder, count }),
      kind: "danger",
      confirmLabel: i18n.t("cloudAccounts.rebindRootConfirm"),
    }),
};

/**
 * Resolves when binding `vaultPath` to `url` may go on; throws (nothing
 * bound, nothing changed) when the vault is bound to a drive's root, holds
 * files of its own, and the person did not say yes.
 */
export async function confirmRebindFromDriveRoot(vaultPath: string, url: string, ports: DriveRootRebindPorts = desktopPorts): Promise<void> {
  const stored = await ports.storedUrl(vaultPath);
  if (stored === null || stored === url || !webDavAddressNeedsFolder(stored)) return;
  const count = await ports.countLocal(vaultPath);
  if (count === 0) return;
  const folder = webDavDriveFolder(url) || url;
  if (!(await ports.ask(count, folder))) throw new Error(i18n.t("cloudAccounts.rebindRootDeclined"));
}
