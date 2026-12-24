import { describe, expect, it } from "vitest";
import { withPickedRoot } from "./pickedRoot";
import type { MobileSyncProvider } from "./syncSlot";

const s3 = (prefix?: string): MobileSyncProvider =>
  ({ provider: "s3", creds: { endpoint: "https://s3.example", region: "us-east-1", bucket: "b", accessKeyId: "k", secretAccessKey: "s", prefix } }) as MobileSyncProvider;

describe("the folder the connect form's sheet picked", () => {
  it("is the S3 prefix bound, as on the desktop: the bucket root drops a prefix typed before (review of 2026-12-24, point 5)", () => {
    const typed = s3("typed/prefix");
    expect((withPickedRoot(typed, "") as { creds: { prefix?: string } }).creds.prefix, "the sheet showed the bucket root").toBeUndefined();
    expect((withPickedRoot(typed, "Notes/Vault") as { creds: { prefix?: string } }).creds.prefix).toBe("Notes/Vault");
    expect((withPickedRoot(s3(), "") as { creds: { prefix?: string } }).creds.prefix).toBeUndefined();
  });

  it("is added to a WebDAV address, encoded, and the root leaves it as typed", () => {
    const dav = { provider: "webdav", creds: { url: "https://dav.example/files/", user: "u", pass: "p" } } as MobileSyncProvider;
    expect((withPickedRoot(dav, "My Notes/ä") as { creds: { url: string } }).creds.url).toBe("https://dav.example/files/My%20Notes/%C3%A4");
    expect((withPickedRoot(dav, "") as { creds: { url: string } }).creds.url).toBe("https://dav.example/files/");
  });
});
