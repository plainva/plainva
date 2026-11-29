// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Forgetting a vault when a module of the key step does not load (review of B1b, round 2): the runtime slot is still
 * cleared, the step fails as itself, and the index database — where the publication ids live — is kept, so the next
 * "forget" finds them. A timeout takes nothing away.
 */
const state = vi.hoisted(() => ({ refuse: null as RegExp | null, hang: false }));
vi.mock("@plainva/ui/partLoad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui/partLoad")>();
  return {
    ...actual,
    loadPart: <T,>(load: () => Promise<T>) => {
      if (state.refuse && state.refuse.test(load.toString())) {
        return state.hang ? actual.loadPart<T>(() => new Promise<T>(() => undefined)) : Promise.reject(new actual.PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module")));
      }
      return actual.loadPart(load);
    },
  };
});

const store = new Map<string, unknown>();
vi.mock("./settingsStore", () => ({
  getSettingsStore: vi.fn(async () => ({
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: unknown) => void store.set(key, value),
    delete: async (key: string) => void store.delete(key),
    keys: async () => [...store.keys()],
    save: async () => undefined,
  })),
}));
const clearedRuntimes: string[] = [];
vi.mock("./workspaceSecurity/workspaceKeychain", () => ({
  clearWorkspaceRuntime: vi.fn(async (vaultPath: string) => void clearedRuntimes.push(vaultPath)),
  clearPublicationRuntimes: vi.fn(async () => undefined),
  workspaceHere: () => "locked",
  onWorkspaceHereChange: () => () => undefined,
}));
const removed: string[] = [];
vi.mock("@tauri-apps/plugin-fs", () => ({
  exists: vi.fn(async () => true),
  readDir: vi.fn(async () => []),
  remove: vi.fn(async (path: string) => void removed.push(path)),
}));
vi.mock("@tauri-apps/api/path", () => ({
  appDataDir: vi.fn(async () => "C:/AppData/Plainva"),
  join: vi.fn(async (...parts: string[]) => parts.join("/")),
}));
vi.mock("../adapters/TauriDatabaseAdapter", () => ({
  TauriDatabaseAdapter: class {
    async initialize() {}
    async query() {
      return [];
    }
    async queryOne() {
      return null;
    }
    async execute() {}
    async close() {}
  },
}));
vi.mock("./draftJournal", () => ({ removeVaultDrafts: vi.fn(async () => undefined) }));
vi.mock("./commentOperationLegacy", () => ({ removeLegacyCommentOperations: vi.fn(async () => undefined) }));
vi.mock("./ai/desktopAi", () => ({ forgetAiVaultData: vi.fn(async () => undefined) }));
vi.mock("./settingsProfile", () => ({ getActiveConnectionId: vi.fn(async () => null) }));
vi.mock("./CredentialManager", () => ({
  credentialManager: {
    removeSecret: vi.fn(async () => undefined),
    clearWebDavCredentials: vi.fn(async () => undefined),
    clearDriveCredentials: vi.fn(async () => undefined),
    clearS3Credentials: vi.fn(async () => undefined),
    clearOneDriveCredentials: vi.fn(async () => undefined),
    clearDropboxCredentials: vi.fn(async () => undefined),
  },
}));

import { PART_LOAD_TIMEOUT_MS, PartLoadError } from "@plainva/ui/partLoad";
import { forgetNotice, forgetVaultData, forgetVaultEverywhere, forgetWorkspaceCredentials, perVaultStoreSuffix } from "./vaultForget";

const VAULT = "C:/Vaults/Plainva";
const indexRemoved = () => removed.filter((path) => path.includes("/index/"));

beforeEach(() => {
  state.refuse = null;
  state.hang = false;
  clearedRuntimes.length = 0;
  removed.length = 0;
  store.clear();
  vi.useRealTimers();
});

describe("forgetting a vault when a module of its key step does not load", () => {
  it("fails to load: the runtime slot is cleared, the step fails, and the index database stays", async () => {
    expect.hasAssertions();
    state.refuse = /TauriDatabaseAdapter/;
    await expect(forgetWorkspaceCredentials(VAULT)).rejects.toBeInstanceOf(PartLoadError);
    expect(clearedRuntimes).toEqual([VAULT]);
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(result.errors).toEqual(expect.arrayContaining(["workspace-credentials", "index-db"]));
    expect(indexRemoved()).toEqual([]);
  });

  it("hangs: after the part load's end the same — the step fails and the index database stays", async () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    state.refuse = /TauriDatabaseAdapter/;
    state.hang = true;
    let done = false;
    const forgetting = forgetVaultData(VAULT, { deleteZipBackups: false }).then((result) => {
      done = true;
      return result;
    });
    // Until the way is done: a load may start only after a module was imported, so the clock moves on in steps,
    // and each step waits for the imports under way.
    for (let i = 0; i < 200 && !done; i++) {
      await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS);
      await vi.dynamicImportSettled();
    }
    const result = await forgetting;
    expect(result.errors).toEqual(expect.arrayContaining(["workspace-credentials", "index-db"]));
    expect(indexRemoved()).toEqual([]);
    expect(clearedRuntimes).toEqual([VAULT]);
  });

  it("the key step's own module fails: nothing of the keys is cleared, and the index database stays", async () => {
    expect.hasAssertions();
    state.refuse = /workspaceKeychain/;
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(clearedRuntimes).toEqual([]);
    expect(result.errors).toEqual(expect.arrayContaining(["workspace-credentials", "index-db"]));
    expect(indexRemoved()).toEqual([]);
  });

  it("the draft journal's module fails: its step fails as itself, and the drafts are not counted as gone", async () => {
    expect.hasAssertions();
    state.refuse = /draftJournal/;
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(result.ok).toBe(false);
    expect(result.errors).toContain("draft-journal");
  });

  it("a step a later one depends on failed: the vault stays in the list, to be forgotten again (round 3)", async () => {
    expect.hasAssertions();
    state.refuse = /TauriDatabaseAdapter/;
    const removeRecent = vi.fn(async () => undefined);
    const result = await forgetVaultEverywhere(VAULT, { deleteZipBackups: false }, removeRecent);
    expect(result.kept).toBe(true);
    expect(removeRecent).not.toHaveBeenCalled();
    state.refuse = null;
    const again = await forgetVaultEverywhere(VAULT, { deleteZipBackups: false }, removeRecent);
    expect(again.kept).toBe(false);
    expect(removeRecent).toHaveBeenCalledWith(VAULT);
  });

  it("the encryption pin's module fails: the settings that find it stay, and the vault stays in the list", async () => {
    expect.hasAssertions();
    const key = `cloudAccounts${perVaultStoreSuffix(VAULT)}`;
    store.set(key, { provider: "onedrive" });
    state.refuse = /settingsProfile/;
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(result.errors).toEqual(expect.arrayContaining(["encryption-state", "settings"]));
    expect(result.kept).toBe(true);
    expect(store.has(key)).toBe(true);
  });

  it("with every module there, the index database is removed as before", async () => {
    expect.hasAssertions();
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(result.errors).not.toContain("workspace-credentials");
    expect(result.errors).not.toContain("index-db");
    expect(indexRemoved().length).toBeGreaterThan(0);
  });

  it("tells the person what happened, in one place for the start screen and the settings", () => {
    expect.hasAssertions();
    expect(forgetNotice({ ok: false, errors: ["workspace-credentials", "index-db"], kept: true })).toEqual({ tone: "warning", key: "splash.removeForgetKept" });
    expect(forgetNotice({ ok: true, errors: [], kept: false })).toEqual({ tone: "info", key: "splash.removeForgotten" });
    expect(forgetNotice({ ok: false, errors: ["zip-backups"], kept: false })).toEqual({ tone: "warning", key: "splash.removeForgetPartial", what: "zip-backups" });
  });

  it("the encryption pin's step failed: the sync credentials it is found by stay too", async () => {
    expect.hasAssertions();
    state.refuse = /settingsProfile/;
    const result = await forgetVaultData(VAULT, { deleteZipBackups: false });
    expect(result.errors).toEqual(expect.arrayContaining(["encryption-state", "settings", "credentials"]));
  });
});
