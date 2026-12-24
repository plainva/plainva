import { driveRootName, dropboxRootPath, oneDriveRootName } from "@plainva/core";

/**
 * The folder a Drive, OneDrive or Dropbox vault syncs with when its stored
 * folder is empty: the default folder ("Plainva"), resolved by the targets
 * themselves. Undefined for S3 and WebDAV, whose root is the root.
 *
 * "The root" of those three accounts never meant the account's root: an empty
 * folder binds the default one (review of 2026-12-24, B-1). The folder pickers
 * of both shells name it at the root ("Use folder “Plainva”") and still bind
 * the empty folder, as a vault bound by an earlier version is; and wherever a
 * bound folder is shown, an empty one shows as this name.
 */
export function defaultCloudFolderName(provider: string): string | undefined {
  switch (provider) {
    case "drive":
      return driveRootName();
    case "onedrive":
      return oneDriveRootName();
    case "dropbox":
      return dropboxRootPath().replace(/^\/+/, "");
    default:
      return undefined;
  }
}

/** The folder a vault is bound to, as it is shown: an empty folder of those three providers by its default name. */
export function shownCloudFolder(provider: string, folder: string): string {
  // A Dropbox folder of only slashes is the default one too (`dropboxRootPath`; review of 2026-12-24, F-B).
  const bound = provider === "dropbox" && folder.replace(/[\\/\s]/g, "") === "" ? "" : folder;
  return bound || defaultCloudFolderName(provider) || "";
}
