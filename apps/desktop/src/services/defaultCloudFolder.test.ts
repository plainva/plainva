import { describe, expect, it } from "vitest";
import { defaultCloudFolderName, sameSyncTarget, shownCloudFolder, syncStateBindingFor } from "@plainva/ui";

/**
 * The root of a OneDrive, Drive or Dropbox binds the default folder (review of
 * 2026-12-24, F-1). The pickers of both shells name it at the root and hand on
 * the empty folder, as an earlier version stored it; a folder at the root
 * that is itself named "Plainva" is stored as that name. Both are one target:
 * the sync state, every "this folder is in use" check (`sameSyncTarget`, read
 * by `decideHeldFolder`, the closing places and the encrypted-remote gate)
 * and what the pages show read both spellings alike (condition a and b).
 */
const STORED: Record<string, { empty: string; named: string }> = {
  drive: { empty: "", named: "Plainva" },
  onedrive: { empty: "", named: "Plainva" },
  // The desktop's saveSyncRootFolder and the phone keep Dropbox's leading slash.
  dropbox: { empty: "", named: "/Plainva" },
};

describe("the default folder of a cloud account's root", () => {
  it("is Plainva for Drive, OneDrive and Dropbox, and none for S3 and WebDAV", () => {
    expect(defaultCloudFolderName("drive")).toBe("Plainva");
    expect(defaultCloudFolderName("onedrive")).toBe("Plainva");
    expect(defaultCloudFolderName("dropbox")).toBe("Plainva");
    expect(defaultCloudFolderName("s3")).toBeUndefined();
    expect(defaultCloudFolderName("webdav")).toBeUndefined();
  });

  it("is one target with the folder named Plainva, for the sync state and every in-use check", () => {
    for (const [provider, { empty, named }] of Object.entries(STORED)) {
      const a = syncStateBindingFor({ provider, folder: { path: empty } });
      const b = syncStateBindingFor({ provider, folder: { path: named } });
      expect(a, provider).toEqual(b);
      expect(sameSyncTarget(a, b), provider).toBe(true);
      // And not one with another folder.
      expect(sameSyncTarget(a, syncStateBindingFor({ provider, folder: { path: provider === "dropbox" ? "/Other" : "Other" } })), provider).toBe(false);
    }
  });

  it("shows an empty folder of those three by its name, and leaves S3 and WebDAV as they are", () => {
    expect(shownCloudFolder("onedrive", "")).toBe("Plainva");
    expect(shownCloudFolder("dropbox", "")).toBe("Plainva");
    // Dropbox reads a folder of slashes as the default one (dropboxRootPath), so it shows as it (F-B).
    expect(shownCloudFolder("dropbox", "/")).toBe("Plainva");
    expect(shownCloudFolder("dropbox", "/Notes")).toBe("/Notes");
    expect(shownCloudFolder("onedrive", "/")).toBe("/");
    expect(shownCloudFolder("drive", "Notes")).toBe("Notes");
    expect(shownCloudFolder("s3", "")).toBe("");
    expect(shownCloudFolder("webdav", "")).toBe("");
  });
});
