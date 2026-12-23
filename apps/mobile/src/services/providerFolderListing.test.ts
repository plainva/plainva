import { beforeEach, describe, expect, it, vi } from "vitest";
import { getPlatformServices, setPlatformServices } from "@plainva/ui";

/**
 * "Change cloud folder" on the phone's account page listed and created through
 * the connect-time probes (`listProviderFolders`, `createProviderFolder`):
 * no vault, so a OneDrive slot behind the one Microsoft sign-in - its own
 * refresh token left blank on purpose - had no token, and the sheet failed at
 * the root (review of 2026-12-20, B1). The stored variants read the slot the
 * way its sync reads it, through the broker.
 */
const built = vi.hoisted(() => ({ targets: [] as { creds: { refreshToken: string }; accessTokenProvider?: unknown; made: string[] }[] }));
vi.mock("./syncModules", () => ({
  OneDriveSyncTarget: class {
    accessTokenProvider?: (force: boolean) => Promise<string>;
    made: string[] = [];
    constructor(public creds: { refreshToken: string }) { built.targets.push(this); }
    private signedIn(): void {
      if (!this.accessTokenProvider && !this.creds.refreshToken) throw new Error("no sign-in");
    }
    async listFolders(): Promise<string[]> { this.signedIn(); return ["Vault"]; }
    async createFolder(path: string): Promise<void> { this.signedIn(); this.made.push(path); }
  },
}));
vi.mock("./accountBroker", async (original) => ({
  ...(await original<object>()),
  fileBrokerTokenProvider: async (vaultId: string) => (vaultId === "v" ? async () => "access-from-the-one-sign-in" : null),
}));

import { createProviderFolder, createStoredProviderFolder, listProviderFolders, listStoredProviderFolders } from "./syncService";

const last = () => built.targets[built.targets.length - 1];
const slot = { provider: "onedrive" as const, creds: { clientId: "client", refreshToken: "" } };

beforeEach(() => {
  built.targets = [];
  let previous: ReturnType<typeof getPlatformServices> | undefined;
  try { previous = getPlatformServices(); } catch { previous = undefined; }
  const settings = new Map<string, unknown>();
  setPlatformServices({
    ...previous,
    credentials: { readSecret: async () => structuredClone(slot) },
    loadSettings: async () => ({
      get: async (k: string) => structuredClone(settings.get(k)),
      set: async (k: string, v: unknown) => void settings.set(k, structuredClone(v)),
      delete: async (k: string) => void settings.delete(k),
      keys: async () => [...settings.keys()],
      save: async () => undefined,
    }),
  } as unknown as Parameters<typeof setPlatformServices>[0]);
});

describe("a stored OneDrive slot behind the one Microsoft sign-in", () => {
  it("the connect-time probes have no sign-in for it (why the account page must not use them)", async () => {
    await expect(listProviderFolders(slot, "")).rejects.toThrow("no sign-in");
    await expect(createProviderFolder(slot, "Fresh")).rejects.toThrow("no sign-in");
  });

  it("lists through the vault's stored slot, signed in by the one sign-in", async () => {
    expect(await listStoredProviderFolders("v", "")).toEqual(["Vault"]);
    expect(last()?.accessTokenProvider).toBeTypeOf("function");
  });

  it("creates a folder through the vault's stored slot, signed in by the one sign-in", async () => {
    await createStoredProviderFolder("v", "Fresh");
    expect(last()?.made).toEqual(["Fresh"]);
    expect(last()?.accessTokenProvider).toBeTypeOf("function");
  });

  it("refuses to create where nothing on this device signs the slot in", async () => {
    await expect(createStoredProviderFolder("other", "Fresh")).rejects.toMatchObject({ name: "ServiceCheckError" });
    expect(built.targets.flatMap((t) => t.made)).toEqual([]);
  });
});
