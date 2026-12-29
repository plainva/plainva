import i18n from "../i18n";
import { toast } from "../services/toastStore";
import { webDavAddressNeedsFolder } from "./cloudAccounts";

/**
 * A vault bound to a Nextcloud or ownCloud files root syncs the whole drive
 * (issue #231: the connect wizard bound the root and cut the typed folder
 * away). Such a binding is never changed by itself - moving it would compare
 * the drive's files with another folder - but the person is told, once per
 * vault and session, when its sync starts, with the way to the settings. Both
 * shells call this where the vault's WebDAV target is built.
 */
const told = new Set<string>();

export function sayDriveRootBound(vaultKey: string, url: string, openSettings: () => void): boolean {
  if (!webDavAddressNeedsFolder(url) || told.has(vaultKey)) return false;
  told.add(vaultKey);
  toast.warning(i18n.t("cloudAccounts.driveRootLine"), { label: i18n.t("sync.openSettings"), run: openSettings });
  return true;
}
