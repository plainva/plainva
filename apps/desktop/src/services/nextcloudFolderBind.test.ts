// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SUITE_PROVIDERS, nextcloudEndpoints, sayDriveRootBound, syncStateBindingDecision, syncStateBindingFor, webDavFolderAddress } from "@plainva/ui";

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
  /** The vault's stored WebDAV address before this connect (F1). */
  stored: null as string | null,
  /** The local folder's listing, by directory (F1's count). */
  local: {} as Record<string, Array<{ path: string; isDirectory: boolean }>>,
  answer: false,
  asked: [] as Array<{ message: string }>,
}));

vi.mock("./CredentialManager", () => ({
  credentialManager: {
    readSecret: vi.fn(async (key: string) => h.secrets.get(key) ?? null),
    writeSecret: vi.fn(async (key: string, value: unknown) => { h.secrets.set(key, value); }),
    saveWebDavCredentials: vi.fn(async (_v: string, creds: unknown) => { h.secrets.set("webdav", creds); }),
    getWebDavCredentials: vi.fn(async () => (h.stored ? { url: h.stored, user: "anna", pass: "old" } : null)),
    getDropboxCredentials: vi.fn(async () => h.secrets.get("dropbox") ?? null),
    saveDropboxCredentials: vi.fn(async (_v: string, creds: unknown) => { h.secrets.set("dropbox", creds); }),
    clearWebDavCredentials: vi.fn(async () => undefined),
    clearDriveCredentials: vi.fn(async () => undefined),
    clearOneDriveCredentials: vi.fn(async () => undefined),
    clearDropboxCredentials: vi.fn(async () => undefined),
    clearS3Credentials: vi.fn(async () => undefined),
  },
}));
vi.mock("../adapters/TauriVaultAdapter", () => ({
  TauriVaultAdapter: class {
    async listDir(path: string) { return h.local[path] ?? []; }
  },
}));
vi.mock("./appDialogs", () => ({
  appConfirm: vi.fn(async (opts: { message: string }) => { h.asked.push(opts); return h.answer; }),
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
    expect(phone).toMatch(/function sayDriveRootOf\(v: MobileVault, p: MobileSyncProvider\): void \{\n\s*if \(p\.provider === "webdav"\) sayDriveRootBound\(v\.vaultId, p\.creds\.url,/);
    // Both starts say it: the file sync and the settings-only one (review of 2026-12-28, F3).
    for (const start of ["startWorker", "startSettingsOnly"]) {
      const body = phone.slice(phone.indexOf(`async function ${start}(`));
      const end = body.indexOf("\nasync function ", 10);
      expect(body.slice(0, end > 0 ? end : undefined), start).toMatch(/const rawTarget = await buildTarget\(p, credKeyFor\(v\.vaultId\)[^\n]*\n\s*sayDriveRootOf\(v, p\);/);
    }
  });
});

const suiteRequest = (family: (typeof SUITE_PROVIDERS)[number]["family"], filesUrl: string) => ({
  family,
  services: ["files"] as Array<"files">,
  webdav: { filesUrl, caldavUrl: "", user: "anna@example.com", pass: "secret" },
});

describe("every cloud drive's root asks for the vault's folder (review of 2026-12-28, F5)", () => {
  const suites = SUITE_PROVIDERS.filter((suite) => suite.endpoints.webdavUrl);

  it("covers the six catalog drives with WebDAV", () => {
    expect(suites.map((suite) => suite.family).sort()).toEqual(["fastmail", "koofr", "mailboxorg", "mailru", "pcloud", "yandex"]);
  });

  it.each(suites.map((suite) => [suite.family, suite.endpoints.webdavUrl!] as const))("%s: the catalog address signs in and binds nothing until a folder is picked", async (family, url) => {
    h.secrets.clear();
    h.stored = null;
    vi.mocked(credentialManager.saveWebDavCredentials).mockClear();
    const req = suiteRequest(family, url);
    expect(filesNeedFolder(req)).toBe(true);
    const seen: Array<{ state: string; awaitsFolder?: boolean }> = [];
    const result = await runConnectSequence(VAULT, null, req, (_s, st) => void seen.push(st));
    expect(result.filesAwaitFolder).toBe(true);
    expect(result.filesProvider).toBeUndefined();
    expect(credentialManager.saveWebDavCredentials).not.toHaveBeenCalled();
    // F6: waiting for the folder is never drawn as connected.
    expect(seen[seen.length - 1]).toEqual({ state: "ok", awaitsFolder: true });
    await expect(bindWebDavFolder(VAULT, req.webdav, "")).rejects.toThrow();
    const bound = await bindWebDavFolder(VAULT, req.webdav, "Plainva/vault");
    expect(bound).toBe(`${url.replace(/\/+$/, "")}/Plainva/vault`);
    expect(h.secrets.get("webdav")).toEqual({ url: bound, user: "anna@example.com", pass: "secret" });
  });

  it("a catalog address that names a folder binds as typed", async () => {
    h.secrets.clear();
    const req = suiteRequest("koofr", "https://app.koofr.net/dav/Koofr/Plainva/vault");
    expect(filesNeedFolder(req)).toBe(false);
    expect((await runConnectSequence(VAULT, null, req, () => undefined)).filesProvider).toBe("webdav");
    expect(h.secrets.get("webdav")).toMatchObject({ url: "https://app.koofr.net/dav/Koofr/Plainva/vault" });
  });
});

describe("a folder named \".\" or \"..\" never binds the root (review of 2026-12-28, F4)", () => {
  const root = "https://cloud.example.com/remote.php/dav/files/anna/";

  it.each([".", "..", "a/..", "a/./b", "a//b", "../anna/x"])("refuses the picked folder %j and saves nothing", async (folder) => {
    h.secrets.clear();
    h.stored = null;
    await runConnectSequence(VAULT, null, nextcloudRequest("https://cloud.example.com"), () => undefined);
    await expect(bindWebDavFolder(VAULT, { filesUrl: root, user: "anna", pass: "secret" }, folder)).rejects.toThrow();
    expect(h.secrets.has("webdav")).toBe(false);
  });

  it.each([`${root}.`, `${root}./`, `${root}Plainva/..`, `${root}..`, `${root}%2e%2e/`, "https://cloud.example.com/remote.php/dav/files//", "https://cloud.example.com/remote.php/dav/", "https://cloud.example.com/remote.php/dav/files/"])("refuses the typed address %s and saves nothing", async (filesUrl) => {
    h.secrets.clear();
    const req = { family: "webdav" as const, services: ["files"] as Array<"files">, webdav: { filesUrl, caldavUrl: "", user: "anna", pass: "secret" } };
    const result = await runConnectSequence(VAULT, null, req, () => undefined);
    expect(result.filesProvider, filesUrl).toBeUndefined();
    expect(h.secrets.has("webdav"), filesUrl).toBe(false);
  });

  it("checks the final address, not only the folder's name", () => {
    expect(webDavFolderAddress(root, "Plainva/vault")).toBe(`${root}Plainva/vault`);
    expect(webDavFolderAddress(root, "")).toBeNull();
    expect(webDavFolderAddress("https://dav.example.com/", "")).toBe("https://dav.example.com/");
    expect(webDavFolderAddress("https://cloud.example.com/remote.php/dav/files/", "anna")).toBeNull();
    expect(webDavFolderAddress("https://cloud.example.com/remote.php/dav/files/", "anna/Plainva")).toBe("https://cloud.example.com/remote.php/dav/files/anna/Plainva");
  });

  it("refuses a dot folder below a plain WebDAV server too, where no drive's root could catch it", () => {
    for (const folder of [".", "..", "notes/..", "notes//vault", "./notes"]) {
      expect(webDavFolderAddress("https://dav.example.com/notes/", folder), folder).toBeNull();
    }
    expect(webDavFolderAddress("https://dav.example.com/notes/", "vault")).toBe("https://dav.example.com/notes/vault");
  });

  it("refuses a typed address that walks up with a dot segment, also written %2e", () => {
    for (const url of ["https://dav.example.com/notes/../", "https://dav.example.com/notes/%2e%2e/", "https://dav.example.com/./notes", "https://dav.example.com/notes/%2E"]) {
      expect(webDavFolderAddress(url, ""), url).toBeNull();
      expect(webDavFolderAddress(url, "vault"), url).toBeNull();
    }
    // A dot inside a name is a name.
    expect(webDavFolderAddress("https://dav.example.com/notes.v2/", "")).toBe("https://dav.example.com/notes.v2/");
  });

  it("takes an ownCloud space's root as a drive's root", () => {
    const space = "https://cloud.example.com/remote.php/dav/spaces/a1b2c3/";
    expect(webDavFolderAddress(space, "")).toBeNull();
    expect(webDavFolderAddress(space, "Plainva")).toBe(`${space}Plainva`);
    expect(webDavFolderAddress("https://cloud.example.com/remote.php/dav/spaces/", "a1b2c3")).toBeNull();
  });
});

describe("binding a folder is confirmed and replaces every other file slot (review of 2026-12-28, F7)", () => {
  it("never sends the password to a folder of an address this vault has not confirmed (a server in the local network needs it)", async () => {
    h.secrets.clear();
    await expect(bindWebDavFolder("/vaults/never-confirmed", { filesUrl: "http://192.168.1.20/remote.php/dav/files/anna/", user: "anna", pass: "secret" }, "Plainva")).rejects.toThrow();
    expect(h.listed).not.toContain("http://192.168.1.20/remote.php/dav/files/anna/Plainva");
    expect(h.secrets.has("webdav")).toBe(false);
  });

  it("clears the other providers' slots when it binds", async () => {
    h.secrets.clear();
    h.stored = null;
    await runConnectSequence(VAULT, null, nextcloudRequest("https://cloud.example.com"), () => undefined);
    for (const clear of ["clearDriveCredentials", "clearOneDriveCredentials", "clearDropboxCredentials", "clearS3Credentials"] as const) vi.mocked(credentialManager[clear]).mockClear();
    await bindWebDavFolder(VAULT, { filesUrl: "https://cloud.example.com/remote.php/dav/files/anna/", user: "anna", pass: "secret" }, "Plainva");
    for (const clear of ["clearDriveCredentials", "clearOneDriveCredentials", "clearDropboxCredentials", "clearS3Credentials"] as const) expect(credentialManager[clear], clear).toHaveBeenCalledWith(VAULT);
  });

  it("is wired into the wizard's picker and into \"Open online vault\"", () => {
    const src = join(__dirname, "..", "components");
    const wizard = readFileSync(join(src, "settings", "CloudAccountsWizard.tsx"), "utf8");
    expect(wizard).toMatch(/\{showFolderPicker && awaitingFolder && pendingFilesRef\.current && \(\s*<SyncFolderPickerModal\s*listFolders=\{\(p\) => webDavFolderLister\(pendingFilesRef\.current!\)\.listFolders\(p\)\}/);
    expect(wizard).toMatch(/const url = await bindWebDavFolder\(vaultPath, pending, picked\);/);
    expect(wizard).toMatch(/if \(res\.filesAwaitFolder\) pendingFilesRef\.current = req\.webdav \?\? null;/);
    const online = readFileSync(join(src, "OnlineVaultSetup.tsx"), "utf8");
    // Both locks: the button waits for a folder, and the binding refuses the root itself.
    expect(online).toMatch(/disabled=\{busy \|\| \(rootNeedsFolder && !cloudFolder\?\.trim\(\)\)\}/);
    expect(online).toMatch(/if \(!folder && webDavAddressNeedsFolder\(c\.url\)\) throw new Error\(t\("connectRun\.chooseFolder"\)\);\s*const url = folderAddress\(c\.url, folder\);/);
    expect(online).toMatch(/buildWebDavTarget\(\{ \.\.\.c, url: folderAddress\(c\.url, folder\) \}\)/);
    expect(online).toMatch(/setRootNeedsFolder\(c\?\.provider === "webdav" && webDavAddressNeedsFolder\(c\.url\)\);/);
  });
});

describe("a vault bound to the whole drive is not bound to a folder in place without asking (review of 2026-12-28, F1)", () => {
  const root = "https://cloud.example.com/remote.php/dav/files/anna/";
  const pulled = () => {
    h.local = {
      "": [{ path: "Photos", isDirectory: true }, { path: "a.md", isDirectory: false }, { path: ".plainva", isDirectory: true }],
      Photos: [{ path: "Photos/c.jpg", isDirectory: false }, { path: "Photos/d.jpg", isDirectory: false }],
      ".plainva": [{ path: ".plainva/index.db", isDirectory: false }],
    };
  };

  it("asks with the number of local files, and a cancel binds nothing", async () => {
    h.secrets.clear();
    h.stored = root;
    pulled();
    h.answer = false;
    h.asked = [];
    await runConnectSequence(VAULT, null, nextcloudRequest("https://cloud.example.com"), () => undefined);
    await expect(bindWebDavFolder(VAULT, { filesUrl: root, user: "anna", pass: "secret" }, "Plainva/vault")).rejects.toThrow();
    expect(h.asked).toHaveLength(1);
    expect(h.asked[0]!.message).toContain("3");
    expect(h.secrets.has("webdav"), "nothing bound").toBe(false);
    // The typed folder address of either tile asks the same.
    h.asked = [];
    const result = await runConnectSequence(VAULT, null, nextcloudRequest(`${root}Plainva/vault/`), () => undefined);
    expect(h.asked).toHaveLength(1);
    expect(result.filesProvider).toBeUndefined();
    expect(h.secrets.has("webdav")).toBe(false);
  });

  it("binds on a yes", async () => {
    h.secrets.clear();
    h.stored = root;
    pulled();
    h.answer = true;
    h.asked = [];
    const url = await bindWebDavFolder(VAULT, { filesUrl: root, user: "anna", pass: "secret" }, "Plainva/vault");
    expect(h.asked).toHaveLength(1);
    expect(h.secrets.get("webdav")).toMatchObject({ url });
  });

  it("does not ask for a vault bound to a folder, a server of its own, or an empty local folder", async () => {
    h.answer = false;
    for (const [stored, local] of [[`${root}Plainva/other`, true], ["https://dav.example.com/", true], [root, false], [null, true]] as const) {
      h.secrets.clear();
      h.stored = stored;
      if (local) pulled();
      else h.local = { "": [{ path: ".plainva", isDirectory: true }] };
      h.asked = [];
      await runConnectSequence(VAULT, null, nextcloudRequest("https://cloud.example.com"), () => undefined);
      await bindWebDavFolder(VAULT, { filesUrl: root, user: "anna", pass: "secret" }, "Plainva/vault");
      expect(h.asked, String(stored)).toHaveLength(0);
    }
  });

  it("is asked by \"Open online vault\" before it writes the binding", () => {
    const online = readFileSync(join(__dirname, "..", "components", "OnlineVaultSetup.tsx"), "utf8");
    expect(online).toMatch(/const url = folderAddress\(c\.url, folder\);\s*(?:\/\/[^\n]*\n\s*)*await confirmRebindFromDriveRoot\(localDir, url\);\s*(?:\/\/[^\n]*\n\s*)*await confirmEndpointsIn\(localDir/);
  });
});

describe("removing the account at a vault bound to the whole drive (review of 2026-12-28, F2)", () => {
  // Deletions queued while sync was paused stay in the vault's queue when the
  // account is removed: nothing runs without a binding. They could only go
  // out bound to the same target again - and no path binds a drive's root
  // any more. Every other binding of the same local folder is another target,
  // and the queue is emptied before its first cycle (bindSyncState "reset";
  // the deletions reaching nothing then: core issue-231-recovery.test.ts).
  const roots = ["https://cloud.example.com/remote.php/dav/files/anna/", "https://cloud.example.com/remote.php/webdav/", ...SUITE_PROVIDERS.flatMap((s) => (s.endpoints.webdavUrl ? [s.endpoints.webdavUrl] : []))];

  it.each(roots)("%s can never be bound again, and every folder in it resets the queue", (root) => {
    expect(webDavFolderAddress(root, "")).toBeNull();
    const binding = syncStateBindingFor({ provider: "webdav", webdav: { url: root, user: "anna" } });
    const folder = webDavFolderAddress(root, "Plainva/vault")!;
    expect(syncStateBindingDecision(binding, syncStateBindingFor({ provider: "webdav", webdav: { url: folder, user: "anna" } }))).toBe("reset");
  });
});

