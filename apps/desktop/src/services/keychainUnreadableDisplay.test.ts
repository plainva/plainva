import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * What a keychain that does not answer shows (finding 2026-12-28): never a
 * signed-out account. The real `CredentialManager` runs against a keychain
 * that does not answer; only Tauri is stood in for.
 */

const state = vi.hoisted(() => ({
  silent: false,
  /** Reads of these slots do not answer, the others do. */
  silentWhen: undefined as undefined | ((key: string) => boolean),
  files: new Map<string, Map<string, unknown>>(),
  saves: 0,
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(async (command: string, args?: { key?: string }) => {
    if (command.startsWith("keychain_") && state.silent) throw new Error("Platform secure storage failure: locked");
    if (command === "keychain_get" && state.silentWhen?.(args?.key ?? "")) throw new Error("Platform secure storage failure: locked");
    if (command === "keychain_get") return null;
    return undefined;
  }),
}));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => {
  const storeOf = (path: string) => {
    // Looked up at every call: the app keeps a loaded store, the tests replace the files.
    const fileOf = () => {
      const file = state.files.get(path) ?? new Map<string, unknown>();
      state.files.set(path, file);
      return file;
    };
    return {
      get: async <T,>(key: string) => (fileOf().has(key) ? (structuredClone(fileOf().get(key)) as T) : undefined),
      set: async (key: string, value: unknown) => {
        state.saves += 1;
        fileOf().set(key, structuredClone(value));
      },
      delete: async (key: string) => fileOf().delete(key),
      keys: async () => [...fileOf().keys()],
      save: async () => undefined,
    };
  };
  return { load: vi.fn(async (path: string) => storeOf(path)), Store: { load: vi.fn(async (path: string) => storeOf(path)) } };
});

const { cloudAccountsRegistryKey, refreshCloudAccounts, shownSyncProvider } = await import("./cloudAccounts");
const { readWorkspaceAccess, workspaceWithoutRuntime } = await import("./workspaceSecurity/workspaceKeyUnreadable");
const { WORKSPACE_KEY_BUNDLE_MISSING } = await import("./workspaceSecurity/workspaceClosed");
const { readWorkspaceRuntime, workspaceHere } = await import("./workspaceSecurity/workspaceKeychain");
const { SecretStoreUnreadableError } = await import("@plainva/ui");
const { desktopAccountRepairPorts } = await import("./accountRepair");
const { getSettingsStore } = await import("./settingsStore");

const VAULT = "/vaults/wiki";
const card = {
  id: "card-1",
  family: "webdav",
  label: "anna@cloud.example.com",
  services: { files: { provider: "webdav" } },
};

beforeEach(() => {
  state.silent = false;
  state.silentWhen = undefined;
  state.files = new Map();
  state.files.set("plainva-settings.json", new Map<string, unknown>([["settingsSyncSecretsMarkKeyHome", "keychain"]]));
  state.saves = 0;
});

describe("a keychain that does not answer is no signed-out account", () => {
  it("the account cards stay as stored: the files service is not taken off, nothing is saved", async () => {
    state.files.get("plainva-settings.json")!.set(cloudAccountsRegistryKey(VAULT), [card]);
    state.silent = true;
    const records = await refreshCloudAccounts(VAULT, null);
    expect(records).toEqual([card]);
    expect(state.files.get("plainva-settings.json")!.get(cloudAccountsRegistryKey(VAULT))).toEqual([card]);
    expect(state.saves).toBe(0);
  });

  it("an encrypted workspace's key bundle nobody could read is neither missing nor locked", async () => {
    state.silent = true;
    await expect(readWorkspaceRuntime(VAULT)).rejects.toBeInstanceOf(SecretStoreUnreadableError);
    expect(workspaceHere(VAULT)).not.toBe("no-key");
  });

  it("S3: the repair never takes a sign-in nobody could read for an unusable one", async () => {
    state.files.get("plainva-settings.json")!.set(cloudAccountsRegistryKey(VAULT), [card]);
    state.silent = true;
    const ports = desktopAccountRepairPorts(await getSettingsStore(), VAULT, "profileAccountMap");
    await expect(ports.usableBindings()).rejects.toBeDefined();
  });

  it("S3: a files sign-in nobody could read ends the repair, even where the account's own token answered", async () => {
    state.files.get("plainva-settings.json")!.set(cloudAccountsRegistryKey(VAULT), [card]);
    // The account slot answers (empty); only the files slot is silent.
    state.silentWhen = (key) => /Files|_credentials_/.test(key);
    const ports = desktopAccountRepairPorts(await getSettingsStore(), VAULT, "profileAccountMap");
    await expect(ports.usableBindings()).rejects.toBeDefined();
  });

  it("the settings dialog shows no \"no provider\" for sync slots nobody could read", async () => {
    await expect(shownSyncProvider(VAULT)).resolves.toEqual({ provider: "none" });
    state.silent = true;
    await expect(shownSyncProvider(VAULT)).resolves.toEqual({ unreadable: true });
  });

  it("a vault open saves neither \"missing\" nor \"locked\" for a key bundle nobody could read, and says the keychain's sentence", async () => {
    const status = { workspaceId: "ws-1", phase: "ready" } as never;
    state.silent = true;
    const read = await readWorkspaceAccess(() => readWorkspaceRuntime(VAULT));
    expect(read).toEqual({ access: null, unreadable: true });
    expect(workspaceWithoutRuntime(status, read.access, read.unreadable)).toEqual({ save: null, resolved: status, messageKey: "settings.storedAccessFailed" });
    // A bundle that is not there is still "missing", and one that is there "locked".
    expect(workspaceWithoutRuntime(status, { state: "absent" } as never, false).save).toMatchObject({ phase: "error", lastError: WORKSPACE_KEY_BUNDLE_MISSING });
    expect(workspaceWithoutRuntime(status, { state: "locked" } as never, false).save).toMatchObject({ phase: "locked" });
    // Any other failure is no unreadable store: it is thrown on, as before.
    await expect(readWorkspaceAccess(() => Promise.reject(new Error("other")))).rejects.toThrow("other");
  });
});
