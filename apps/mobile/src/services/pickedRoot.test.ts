import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { typedFolder, withPickedRoot } from "./pickedRoot";
import type { MobileSyncProvider } from "./syncSlot";

const s3 = (prefix?: string): MobileSyncProvider =>
  ({ provider: "s3", creds: { endpoint: "https://s3.example", region: "us-east-1", bucket: "b", accessKeyId: "k", secretAccessKey: "s", prefix } }) as MobileSyncProvider;

describe("the folder the connect form's sheet picked", () => {
  it("connects a typed S3 prefix without a sheet, and asks with the sheet without one (second review of 2026-12-24, H-1)", () => {
    expect(typedFolder(s3("typed/prefix")), "a typed prefix is where the vault goes").toBe("typed/prefix");
    expect(typedFolder(s3("  ")), "blanks are no prefix").toBeNull();
    expect(typedFolder(s3()), "no prefix: the sheet asks").toBeNull();
    expect(typedFolder({ provider: "webdav", creds: { url: "https://dav.example/", user: "u", pass: "p" } } as MobileSyncProvider)).toBeNull();
    // The way the form goes with a typed prefix binds that prefix.
    const typed = s3("typed/prefix");
    expect((withPickedRoot(typed, typedFolder(typed) ?? "") as { creds: { prefix?: string } }).creds.prefix).toBe("typed/prefix");
  });

  it("never drops a typed S3 prefix for a folder nobody chose; a folder chosen is the prefix (H-1)", () => {
    const typed = s3("typed/prefix");
    expect((withPickedRoot(typed, "") as { creds: { prefix?: string } }).creds.prefix).toBe("typed/prefix");
    expect((withPickedRoot(typed, "Notes/Vault") as { creds: { prefix?: string } }).creds.prefix).toBe("Notes/Vault");
    // Without a typed prefix, "/" binds the bucket's root.
    expect((withPickedRoot(s3(), "") as { creds: { prefix?: string } }).creds.prefix).toBeUndefined();
  });

  it("is added to a WebDAV address, encoded, and the root leaves it as typed", () => {
    const dav = { provider: "webdav", creds: { url: "https://dav.example/files/", user: "u", pass: "p" } } as MobileSyncProvider;
    expect((withPickedRoot(dav, "My Notes/ä") as { creds: { url: string } }).creds.url).toBe("https://dav.example/files/My%20Notes/%C3%A4");
    expect((withPickedRoot(dav, "") as { creds: { url: string } }).creds.url).toBe("https://dav.example/files/");
  });

  it("is asked of the connect form before it opens the sheet (H-1)", () => {
    // The form itself is not rendered here; its one decision is read from it:
    // a typed folder connects, only none opens the sheet.
    const form = readFileSync(join(__dirname, "..", "AddVaultScreen.tsx"), "utf8");
    expect(form).toMatch(/const typed = typedFolder\(p\);\s*if \(typed !== null\) connectAt\(p, typed\);\s*else setPickFor\(p\);/);
    expect(form.match(/setPickFor\(p\)/g), "no other way to the sheet from the form").toHaveLength(1);
  });
});
