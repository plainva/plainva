// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { nextcloudEndpoints, sayDriveRootBound, syncStateBindingDecision, syncStateBindingFor } from "@plainva/ui";

/**
 * Issue #231: a vault connected to a Nextcloud through the wizard was bound
 * to the whole drive. The Nextcloud form derived the files root from the
 * server address and cut a typed folder away, and nothing asked for one, so
 * the first sync pulled every file of the drive and pushed the vault's own
 * files into the drive's root. A files root now binds only with a folder
 * picked below it, and a typed folder is kept.
 */
const h = vi.hoisted(() => ({
  secrets: new Map<string, unknown>(),
  calendarFails: false as false | Error,
  mailFails: false as false | Error,
  listed: [] as string[],
}));

vi.mock("./CredentialManager", () => ({
  credentialManager: {
    readSecret: vi.fn(async (key: string) => h.secrets.get(key) ?? null),
    writeSecret: vi.fn(async (key: string, value: unknown) => { h.secrets.set(key, value); }),
    saveWebDavCredentials: vi.fn(async (_v: string, creds: unknown) => { h.secrets.set("webdav", creds); }),
    getDropboxCredentials: vi.fn(async () => h.secrets.get("dropbox") ?? null),
    saveDropboxCredentials: vi.fn(async (_v: string, creds: unknown) => { h.secrets.set("dropbox", creds); }),
    clearWebDavCredentials: vi.fn(async () => undefined),
    clearDriveCredentials: vi.fn(async () => undefined),
    clearOneDriveCredentials: vi.fn(async () => undefined),
    clearDropboxCredentials: vi.fn(async () => undefined),
    clearS3Credentials: vi.fn(async () => undefined),
  },
}));
vi.mock("./dropboxAuth", () => ({ authorizeDropbox: vi.fn(async ({ appKey }: { appKey: string }) => ({ appKey, refreshToken: "dbx-refresh" })) }));
vi.mock("./oauthLoopback", () => ({ oauthErrorText: (error: unknown) => (error instanceof Error ? error.message : String(error)) }));
vi.mock("./syncTargets", () => ({
  buildWebDavTarget: (creds: { url: string }) => ({ listFolders: vi.fn(async () => { h.listed.push(creds.url); return []; }), createFolder: vi.fn(async () => undefined) }),
  buildS3Target: () => ({ listFolders: vi.fn(async () => []) }),
  buildDriveTarget: vi.fn(),
  buildOneDriveTarget: vi.fn(),
  buildDropboxTarget: vi.fn(),
}));
vi.mock("./pim/pimAccounts", () => ({
  connectCalDavAccount: vi.fn(async () => {
    if (h.calendarFails) throw h.calendarFails;
    return { id: "pim-1", label: "anna@fastmail.example" };
  }),
  removePimAccount: vi.fn(),
}));
vi.mock("@plainva/ui/mail", () => ({
  checkMailLogin: vi.fn(async () => {
    if (h.mailFails) throw h.mailFails;
    return [];
  }),
  saveMailAccount: vi.fn(async () => undefined),
  saveMicrosoftMailAccount: vi.fn(),
  removeMailAccount: vi.fn(),
  listMailAccounts: vi.fn(async () => []),
  graphMailAddress: vi.fn(),
  forgetGraphMailRuntime: vi.fn(),
  legacyMailSecretKey: () => "mail-legacy",
  mailSecretKey: () => "mail",
}));
vi.mock("./pim/pimRuntime", () => ({ restartPimAccountAfterLogin: vi.fn(async () => undefined) }));
vi.mock("./cloudAccounts", () => ({ loadCloudAccounts: vi.fn(async () => []), saveCloudAccounts: vi.fn(), refreshCloudAccounts: vi.fn(async () => []) }));
vi.mock("./accountBroker", () => ({
  brokerFamily: vi.fn(() => null),
  claimPendingMailbox: vi.fn(),
  claimPendingCalendar: vi.fn(),
  holdPendingBrokerAccount: vi.fn(() => () => undefined),
  fileBrokerTokenProvider: vi.fn(),
  clearAccountToken: vi.fn(),
  getAccountToken: vi.fn(async () => null),
  accountSecretKey: () => "account-slot",
}));
vi.mock("./syncRootFolder", () => ({ readDriveDestination: vi.fn(), readSyncRootFolder: vi.fn(async () => ""), writeSyncRootFolder: vi.fn() }));
vi.mock("./accountGrantMigration", () => ({ rotateLegacyFileGrant: vi.fn() }));
vi.mock("./accountCredentialStore", () => ({ accountCredentialStore: { read: vi.fn(async () => null), compareAndSet: vi.fn(async () => true) } }));
vi.mock("./credentialsAnnouncement", () => ({ announceCredentials: vi.fn(), holdCredentialsAnnouncements: vi.fn() }));
vi.mock("./pim/pimCredentials", () => ({ pimSecretKey: () => "pim-slot", getPimCredentials: vi.fn(async () => null) }));
vi.mock("./accountSignIn", () => ({
  deviceAccess: vi.fn(async () => ({ ok: true, access: { family: "dropbox", source: "own", clientId: "devicekey1234" } })),
  AccessUnavailableError: class extends Error {},
}));

const { runConnectSequence, bindWebDavFolder, filesNeedFolder } = await import("./cloudAccountsActions");
const { credentialManager } = await import("./CredentialManager");

const VAULT = "/vaults/issue-231";
const typed = "https://cloud.example.com/remote.php/dav/files/anna/Plainva/Work%20Notes/";

function nextcloudRequest(server: string) {
  const derived = nextcloudEndpoints(server, "anna")!;
  return {
    family: "webdav" as const,
    flavor: "nextcloud" as const,
    services: ["files"] as Array<"files">,
    webdav: { filesUrl: derived.files, caldavUrl: derived.caldav, user: "anna", pass: "secret" },
  };
}

describe("a Nextcloud vault binds its folder, never the whole drive (issue #231)", () => {
  it("the address of the report keeps its folder", async () => {
    h.secrets.clear();
    const req = nextcloudRequest(typed);
    expect(filesNeedFolder(req)).toBe(false);
    const result = await runConnectSequence(VAULT, null, req, () => undefined);
    expect(result.filesProvider).toBe("webdav");
    expect(h.secrets.get("webdav")).toEqual({ url: typed, user: "anna", pass: "secret" });
  });

  it("a server address alone signs in and binds nothing until a folder is picked", async () => {
    h.secrets.clear();
    vi.mocked(credentialManager.saveWebDavCredentials).mockClear();
    const req = nextcloudRequest("https://cloud.example.com");
    expect(filesNeedFolder(req)).toBe(true);
    const states: string[] = [];
    const result = await runConnectSequence(VAULT, null, req, (_s, st) => void states.push(st.state));
    expect(states).toEqual(["pending", "ok"]);
    expect(result.filesProvider, "nothing is bound to the drive's root").toBeUndefined();
    expect(result.filesAwaitFolder).toBe(true);
    expect(credentialManager.saveWebDavCredentials).not.toHaveBeenCalled();
    expect(h.listed[h.listed.length - 1], "the sign-in was tried at the files root").toBe("https://cloud.example.com/remote.php/dav/files/anna/");

    const url = await bindWebDavFolder(VAULT, req.webdav, "Plainva/Work Notes");
    expect(url).toBe("https://cloud.example.com/remote.php/dav/files/anna/Plainva/Work%20Notes");
    expect(h.secrets.get("webdav")).toEqual({ url, user: "anna", pass: "secret" });
  });

  it("the root itself is never bound", async () => {
    h.secrets.clear();
    const req = nextcloudRequest("https://cloud.example.com/remote.php/webdav/");
    expect(filesNeedFolder(req)).toBe(true);
    await expect(bindWebDavFolder(VAULT, req.webdav, "")).rejects.toThrow();
    expect(h.secrets.has("webdav")).toBe(false);
  });

  it("a files root typed into the plain WebDAV form asks as well; a server of its own binds as typed", async () => {
    h.secrets.clear();
    const root = { family: "webdav" as const, services: ["files"] as Array<"files">, webdav: { filesUrl: "https://cloud.example.com/remote.php/dav/files/anna/", caldavUrl: "", user: "anna", pass: "secret" } };
    expect((await runConnectSequence(VAULT, null, root, () => undefined)).filesAwaitFolder).toBe(true);
    expect(h.secrets.has("webdav")).toBe(false);
    const own = { ...root, webdav: { ...root.webdav, filesUrl: "https://dav.example.com/" } };
    expect((await runConnectSequence(VAULT, null, own, () => undefined)).filesProvider).toBe("webdav");
    expect(h.secrets.get("webdav")).toEqual({ url: "https://dav.example.com/", user: "anna", pass: "secret" });
  });

  it("a vault bound to the drive and connected again with its folder starts afresh: the root's records and queue go", () => {
    const root = syncStateBindingFor({ provider: "webdav", webdav: { url: "https://cloud.example.com/remote.php/dav/files/anna/", user: "anna" } });
    const folder = syncStateBindingFor({ provider: "webdav", webdav: { url: "https://cloud.example.com/remote.php/dav/files/anna/Plainva/Work%20Notes", user: "anna" } });
    expect(syncStateBindingDecision(root, folder)).toBe("reset");
    expect(syncStateBindingDecision(folder, folder)).toBe("keep");
  });
});

describe("a vault already bound to the whole drive is told, never changed (issue #231)", () => {
  it("says it once per vault and session, and only for a files root", () => {
    const open = vi.fn();
    expect(sayDriveRootBound("/v/folder", "https://cloud.example.com/remote.php/dav/files/anna/Plainva/v", open)).toBe(false);
    expect(sayDriveRootBound("/v/own", "https://dav.example.com/", open)).toBe(false);
    expect(sayDriveRootBound("/v/root", "https://cloud.example.com/remote.php/dav/files/anna/", open)).toBe(true);
    expect(sayDriveRootBound("/v/root", "https://cloud.example.com/remote.php/dav/files/anna/", open), "once").toBe(false);
    expect(sayDriveRootBound("/v/other-root", "https://cloud.example.com/remote.php/webdav", open)).toBe(true);
  });

  it("is asked where each shell builds the vault's WebDAV target, with the address it syncs", () => {
    const root = join(__dirname, "..", "..", "..");
    const desktop = readFileSync(join(root, "desktop", "src", "contexts", "VaultContext.tsx"), "utf8");
    expect(desktop).toMatch(/new xml\.WebDavSyncTarget\(webdavCreds,[^\n]*\n(?:[^\n]*\n){0,3}\s*sayDriveRootBound\(path, webdavCreds\.url,/);
    const phone = readFileSync(join(root, "mobile", "src", "services", "syncService.ts"), "utf8");
    expect(phone).toMatch(/const rawTarget = await buildTarget\(p, credKeyFor\(v\.vaultId\)[^\n]*\n(?:[^\n]*\n)?\s*if \(p\.provider === "webdav"\) sayDriveRootBound\(v\.vaultId, p\.creds\.url,/);
  });
});

