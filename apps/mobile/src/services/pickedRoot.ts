import { trimEndChars } from "@plainva/core";
import type { MobileSyncProvider } from "./syncSlot";

/**
 * The folder the connect form binds without asking: an S3 prefix typed into
 * the form (second review of 2026-12-24, H-1). The form then connects there,
 * as the desktop's connect wizard does with a typed prefix, and opens no
 * sheet; without one the sheet asks, from the bucket's root. Null: ask.
 */
export function typedFolder(p: MobileSyncProvider): string | null {
  if (p.provider === "s3") return p.creds.prefix?.trim() || null;
  return null;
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
        url: folder ? trimEndChars(p.creds.url, "/") + "/" + folder.split("/").map(encodeURIComponent).join("/") : p.creds.url,
      },
    };
  }
  if (p.provider === "s3") return { provider: "s3", creds: { ...p.creds, prefix: folder || p.creds.prefix?.trim() || undefined } };
  return p;
}
