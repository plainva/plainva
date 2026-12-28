import { webDavDriveFolder, webDavFolderAddress } from "@plainva/ui";
import type { MobileSyncProvider } from "./syncSlot";

/**
 * The folder the connect form binds without asking: an S3 prefix typed into
 * the form (second review of 2026-12-24, H-1). The form then connects there,
 * as the desktop's connect wizard does with a typed prefix, and opens no
 * sheet; without one the sheet asks, from the bucket's root. Null: ask.
 */
export function typedFolder(p: MobileSyncProvider): string | null {
  if (p.provider === "s3") return p.creds.prefix?.trim() || null;
  // A cloud drive's address (Nextcloud, ownCloud, a drive the catalog
  // presets) that names a folder below the drive's root is where the vault
  // goes (issue 231): connected there as typed, as the desktop's wizard does.
  // The root itself, or a server of its own, asks.
  if (p.provider === "webdav") return webDavDriveFolder(p.creds.url) ? "" : null;
  return null;
}

/**
 * Whether the sheet may bind the address itself (its root): not for a cloud
 * drive's root, which is the whole drive (issue 231).
 */
export function rootIsPickable(p: MobileSyncProvider): boolean {
  return p.provider !== "webdav" || webDavDriveFolder(p.creds.url) !== "";
}

/**
 * Whether `folder` may be bound below the form's address: for WebDAV only
 * when the final address is that folder (`webDavFolderAddress`: never the
 * drive's root, never `.`, `..` or `a/..`; review of 2026-12-28, F4).
 */
export function folderIsBindable(p: MobileSyncProvider, folder: string): boolean {
  return p.provider !== "webdav" || webDavFolderAddress(p.creds.url, folder) !== null;
}

/**
 * What the connect form says when `folder` is not bindable: the desktop's
 * message for the same refusal (`cloudAccounts.folderAddressRefused`, thrown
 * by `OnlineVaultSetup` and `cloudAccountsActions`), never a silent stop
 * (second review of 2026-12-28, follow-up 10). Null: bindable.
 */
export function folderRefusal(p: MobileSyncProvider, folder: string): "cloudAccounts.folderAddressRefused" | null {
  return folderIsBindable(p, folder) ? null : "cloudAccounts.folderAddressRefused";
}

/**
 * The name a vault created at `folder` gets: the folder's last segment, for
 * a folder typed into the address (`typedFolder` hands on "") the one the
 * address names (review of 2026-12-28, F10), "Plainva" for a root.
 */
export function createdVaultName(p: MobileSyncProvider, folder: string): string {
  const named = folder || (p.provider === "webdav" ? (webDavDriveFolder(p.creds.url) ?? "") : "");
  return named.split("/").filter(Boolean).pop() || "Plainva";
}

/**
 * The provider of the connect form with the folder the sheet picked bound to
 * it. WebDAV adds it to the address; S3 takes it as the prefix. A prefix
 * typed into the form is never dropped by a folder nobody chose: the root
 * ("") keeps it (H-1; the sheet does not open over a typed prefix,
 * `typedFolder`). The OAuth providers never come here (they connect by the
 * redirect).
 */
export function withPickedRoot(p: MobileSyncProvider, folder: string): MobileSyncProvider {
  if (p.provider === "webdav") {
    const url = webDavFolderAddress(p.creds.url, folder);
    // Never the root instead of the folder: callers ask `folderIsBindable`.
    if (url === null) throw new Error("not a folder below the address");
    return {
      provider: "webdav",
      creds: {
        ...p.creds,
        url,
      },
    };
  }
  if (p.provider === "s3") return { provider: "s3", creds: { ...p.creds, prefix: folder || p.creds.prefix?.trim() || undefined } };
  return p;
}
