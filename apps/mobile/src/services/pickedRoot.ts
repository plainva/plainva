import { nextcloudFilesFolder, webDavFolderUrl } from "@plainva/ui";
import type { MobileSyncProvider } from "./syncSlot";

/**
 * The folder the connect form binds without asking: an S3 prefix typed into
 * the form (second review of 2026-12-24, H-1). The form then connects there,
 * as the desktop's connect wizard does with a typed prefix, and opens no
 * sheet; without one the sheet asks, from the bucket's root. Null: ask.
 */
export function typedFolder(p: MobileSyncProvider): string | null {
  if (p.provider === "s3") return p.creds.prefix?.trim() || null;
  // A Nextcloud files address that names a folder below the drive's root is
  // where the vault goes (issue 231): connected there as typed, as the
  // desktop's wizard does. The root itself, or a server of its own, asks.
  if (p.provider === "webdav") return nextcloudFilesFolder(p.creds.url) ? "" : null;
  return null;
}

/**
 * Whether the sheet may bind the address itself (its root): not for a
 * Nextcloud files root, which is the whole drive (issue 231).
 */
export function rootIsPickable(p: MobileSyncProvider): boolean {
  return p.provider !== "webdav" || nextcloudFilesFolder(p.creds.url) !== "";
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
    return {
      provider: "webdav",
      creds: {
        ...p.creds,
        url: webDavFolderUrl(p.creds.url, folder),
      },
    };
  }
  if (p.provider === "s3") return { provider: "s3", creds: { ...p.creds, prefix: folder || p.creds.prefix?.trim() || undefined } };
  return p;
}
