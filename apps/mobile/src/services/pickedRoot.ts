import { trimEndChars } from "@plainva/core";
import type { MobileSyncProvider } from "./syncSlot";

/**
 * The provider of the connect form with the folder the sheet picked bound to
 * it. The folder picked is the folder bound, as on the desktop's
 * `OnlineVaultSetup`: WebDAV adds it to the address; S3 takes it as the
 * prefix. The sheet lists an S3 bucket from its root, so "/" binds the bucket
 * root, and a prefix typed into the form before is not kept behind a pick
 * that does not show it (review of 2026-12-24, point 5; until then "/" kept
 * the typed prefix while the sheet showed the root). The OAuth providers
 * never come here (they connect by the redirect).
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
  if (p.provider === "s3") return { provider: "s3", creds: { ...p.creds, prefix: folder || undefined } };
  return p;
}
