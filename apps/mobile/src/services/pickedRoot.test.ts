import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SUITE_PROVIDERS, nextcloudEndpoints, nextcloudFilesFolder } from "@plainva/ui";
import { folderNameOf } from "../components/CloudFolderPickerSheet";
import { createdVaultName, folderIsBindable, rootIsPickable, typedFolder, withPickedRoot } from "./pickedRoot";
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

  it("a Nextcloud address with a folder connects there; the drive's root is never bound (issue #231)", () => {
    const dav = (url: string) => ({ provider: "webdav", creds: { url, user: "u", pass: "p" } }) as MobileSyncProvider;
    const vault = dav("https://cloud.example.com/remote.php/dav/files/u/Plainva/Work%20Notes/");
    expect(typedFolder(vault), "a typed folder is where the vault goes, as typed").toBe("");
    expect((withPickedRoot(vault, typedFolder(vault)!) as { creds: { url: string } }).creds.url).toBe("https://cloud.example.com/remote.php/dav/files/u/Plainva/Work%20Notes/");
    expect(rootIsPickable(vault)).toBe(true);
    for (const root of ["https://cloud.example.com/remote.php/dav/files/u/", "https://cloud.example.com/remote.php/webdav", "https://cloud.example.com/nc/remote.php/dav/files/u"]) {
      expect(typedFolder(dav(root)), root).toBeNull();
      expect(rootIsPickable(dav(root)), root).toBe(false);
    }
    expect(rootIsPickable(dav("https://dav.example/files/")), "a server of its own: the address is the folder").toBe(true);
  });
});

describe("the Nextcloud form's files address (issue #231)", () => {
  it("keeps a typed folder and the user id in it", () => {
    expect(nextcloudEndpoints("https://cloud.example.com/remote.php/dav/files/u-id/Plainva/vault", "anna@example.com")).toEqual({
      files: "https://cloud.example.com/remote.php/dav/files/u-id/Plainva/vault/",
      caldav: "https://cloud.example.com/remote.php/dav",
      folder: "Plainva/vault",
    });
    expect(nextcloudEndpoints("cloud.example.com/nc/remote.php/webdav/Plainva/?x=1#y", "u")).toEqual({
      files: "https://cloud.example.com/nc/remote.php/webdav/Plainva/",
      caldav: "https://cloud.example.com/nc/remote.php/dav",
      folder: "Plainva",
    });
  });

  it("derives the files root from a server address or the DAV endpoint", () => {
    for (const server of ["https://cloud.example.com", "https://cloud.example.com/", "https://cloud.example.com/remote.php/dav", "https://cloud.example.com/remote.php/dav/files/"]) {
      expect(nextcloudEndpoints(server, " u s "), server).toEqual({ files: "https://cloud.example.com/remote.php/dav/files/u%20s/", caldav: "https://cloud.example.com/remote.php/dav", folder: "" });
    }
    expect(nextcloudEndpoints("  ", "u")).toBeNull();
  });

  it("names the folder below a files root, decoded", () => {
    expect(nextcloudFilesFolder("https://h/remote.php/dav/files/u/")).toBe("");
    expect(nextcloudFilesFolder("https://h/Remote.PHP/WebDAV")).toBe("");
    expect(nextcloudFilesFolder("https://h/remote.php/dav/files/u/My%20Notes/%C3%A4")).toBe("My Notes/ä");
    expect(nextcloudFilesFolder("https://h/remote.php/dav/files/")).toBeNull();
    expect(nextcloudFilesFolder("https://h/remote.php/dav/calendars/u/")).toBeNull();
    expect(nextcloudFilesFolder("https://dav.example/files/")).toBeNull();
    expect(nextcloudFilesFolder("not a url")).toBeNull();
  });
});

describe("every cloud drive's root and every dot folder, on the phone (review of 2026-12-28, F4, F5, F10)", () => {
  const dav = (url: string) => ({ provider: "webdav", creds: { url, user: "u", pass: "p" } }) as MobileSyncProvider;
  const catalog = SUITE_PROVIDERS.flatMap((suite) => (suite.endpoints.webdavUrl ? [suite.endpoints.webdavUrl] : []));

  it("never binds a dot folder, below a plain WebDAV server or a drive's root", () => {
    for (const folder of [".", "..", "notes/..", "notes//vault"]) {
      expect(folderIsBindable(dav("https://dav.example.com/notes/"), folder), folder).toBe(false);
      expect(folderIsBindable(dav("https://webdav.yandex.ru"), folder), folder).toBe(false);
    }
    expect(folderIsBindable(dav("https://dav.example.com/notes/../"), ""), "typed ..").toBe(false);
    expect(folderIsBindable(dav("https://dav.example.com/notes/"), "vault")).toBe(true);
  });

  it("asks for the folder at each catalog drive's root and never offers the root", () => {
    expect(catalog).toHaveLength(6);
    for (const root of catalog) {
      expect(typedFolder(dav(root)), root).toBeNull();
      expect(rootIsPickable(dav(root)), root).toBe(false);
      expect(folderIsBindable(dav(root), ""), root).toBe(false);
      expect(folderIsBindable(dav(root), "Plainva/vault"), root).toBe(true);
    }
    // A catalog address that names a folder connects there, as typed.
    const typed = dav("https://webdav.yandex.ru/Plainva/vault");
    expect(typedFolder(typed)).toBe("");
    expect(folderIsBindable(typed, "")).toBe(true);
  });

  it("never binds the root through \".\", \"..\" or \"a/..\"", () => {
    const root = dav("https://cloud.example.com/remote.php/dav/files/u/");
    for (const folder of [".", "..", "a/..", "a/./b", "a//b"]) {
      expect(folderIsBindable(root, folder), folder).toBe(false);
      expect(() => withPickedRoot(root, folder), folder).toThrow();
    }
    expect(folderIsBindable(dav("https://cloud.example.com/remote.php/dav/files/u/./"), "")).toBe(false);
    expect(folderIsBindable(dav("https://cloud.example.com/remote.php/dav/files/u/x/.."), "")).toBe(false);
    expect(folderNameOf(" .. ")).toBe("");
    expect(folderNameOf(".")).toBe("");
    expect(folderNameOf("a/..")).toBe("a..");
  });

  it("names a vault made at a typed folder after that folder (F10)", () => {
    expect(createdVaultName(dav("https://cloud.example.com/remote.php/dav/files/u/Plainva/Work%20Notes/"), "")).toBe("Work Notes");
    expect(createdVaultName(dav("https://cloud.example.com/remote.php/dav/files/u/"), "Plainva/vault")).toBe("vault");
    expect(createdVaultName(dav("https://dav.example/"), "")).toBe("Plainva");
  });

  it("is the one check of the connect form before it binds (F4)", () => {
    const form = readFileSync(join(__dirname, "..", "AddVaultScreen.tsx"), "utf8");
    expect(form).toMatch(/const connectAt = \(p: MobileSyncProvider, folder: string\) => \{\s*(?:\/\/[^\n]*\n\s*)*if \(!folderIsBindable\(p, folder\)\) return;/);
    expect(form).toMatch(/vaultName: createdVaultName\(p, folder\),/);
  });
});
