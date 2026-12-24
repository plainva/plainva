// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";

/**
 * "Cloud folder" on an account page belongs to the vault it was opened in
 * (review of 2026-12-21, B2). The sheet listed the stored provider of the
 * vault it opened for, and its pick went to the vault on screen: with another
 * vault taking the screen while it was open, the old provider's folder was
 * bound to the new vault.
 */

const sync = vi.hoisted(() => ({ changed: [] as { vaultId: string; path: string }[], status: { state: "idle" }, listed: 0, listedFor: [] as string[], created: [] as { vaultId: string; path: string }[] }));
vi.mock("../services/syncService", async (original) => ({
  ...(await original<object>()),
  changeRemoteFolder: async (vault: { vaultId: string }, path: string) => { sync.changed.push({ vaultId: vault.vaultId, path }); },
  // The connect-time probes know no vault: for a OneDrive slot behind the one
  // Microsoft sign-in (refresh token blank) they have no token (B1).
  createProviderFolder: async () => { throw new Error("no sign-in to create with"); },
  createStoredProviderFolder: async (vaultId: string, path: string) => { sync.created.push({ vaultId, path }); },
  getStoredProvider: async () => ({ provider: "onedrive", creds: { clientId: "c", refreshToken: "" } }),
  getSyncStatus: () => sync.status,
  listProviderFolders: async () => { throw new Error("no sign-in to list with"); },
  listStoredProviderFolders: async (vaultId: string, path: string) => { sync.listed++; sync.listedFor.push(vaultId); return path === "" ? ["OneFolder"] : []; },
  openDriveDestination: async () => null,
  pauseSyncHere: async () => {},
  restartSync: async () => {},
  resumeSyncHere: async () => {},
  subscribeSyncStatus: () => () => {},
}));
vi.mock("../services/syncRootFolder", async (original) => ({ ...(await original<object>()), readSyncRootFolder: async () => "" }));
vi.mock("../services/vaultRegistry", async (original) => ({ ...(await original<object>()), getVaultEntry: async () => null }));
vi.mock("../services/fileSyncAccess", async (original) => ({ ...(await original<object>()), folderPickAllowed: async () => true }));
vi.mock("../hooks/useSheetGuard", () => ({ useSheetGuard: (_id: string, _dirty: boolean, onClose: () => void) => onClose }));

import { FilesPart } from "./AccountServiceScreen";
import type { MobileVault } from "../services/vaultService";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  sync.changed = [];
  sync.listed = 0;
  sync.listedFor = [];
  sync.created = [];
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const goUp = () => [...container.querySelectorAll("button.m-row")][0] as HTMLButtonElement;
const part = (active: string) => <FilesPart vaultId="one" vault={{ vaultId: active } as MobileVault} on />;

describe("FilesPart: the cloud folder pick", () => {
  it("closes when another vault takes the screen, and never binds the old provider's folder to it", async () => {
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    expect(button("OneFolder")).toBeDefined();
    const listedBefore = sync.listed;
    await act(async () => root.render(part("two")));
    // Not even for one frame under the new vault: no sheet mounts there to list the old provider.
    expect(sync.listed).toBe(listedBefore);
    expect(button("OneFolder")).toBeUndefined();
    expect(button("Use this folder")).toBeUndefined();
    // Back on the first vault, the pick does not come back by itself.
    await act(async () => root.render(part("one")));
    expect(button("OneFolder")).toBeUndefined();
    expect(sync.changed).toEqual([]);
  });

  it("is not drawn for another vault's account the page moves to, not even for one render, and binds nothing", async () => {
    // The page itself moves to another vault's account while the sheet is
    // open: the vault on screen matches the page again, so `active` alone let
    // the sheet stand with the first vault's provider (review of 2026-12-21).
    // The pick handler refuses such a vault as well; this guard keeps the
    // sheet from being drawn at all.
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    const listedBefore = sync.listed;
    await act(async () => root.render(<FilesPart vaultId="two" vault={{ vaultId: "two" } as MobileVault} on />));
    expect(button("OneFolder")).toBeUndefined();
    expect(button("Use this folder")).toBeUndefined();
    expect(sync.listed).toBe(listedBefore);
    expect(sync.changed).toEqual([]);
  });

  it("offers the root of a OneDrive only as the default folder it binds (B4; review of 2026-12-24, F-1)", async () => {
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    expect(button("Use this folder"), "the root is no folder of its own").toBeUndefined();
    await act(async () => button("OneFolder")!.click());
    expect(button("Use this folder")!.disabled).toBe(false);
    await act(async () => goUp().click());
    await act(async () => button("Use folder “Plainva”")!.click());
    // Stored empty, as an earlier version stored it: the target resolves the default folder.
    expect(sync.changed).toEqual([{ vaultId: "one", path: "" }]);
  });

  it("does not bring a pick back by itself when the page returns to the vault it was opened in (review of 2026-12-24, F-5)", async () => {
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    expect(button("OneFolder")).toBeDefined();
    await act(async () => root.render(<FilesPart vaultId="two" vault={{ vaultId: "two" } as MobileVault} on />));
    await act(async () => root.render(part("one")));
    expect(button("OneFolder"), "the sheet stays closed").toBeUndefined();
    expect(sync.changed).toEqual([]);
  });

  it("lists and creates through the vault's stored slot, so the one Microsoft sign-in opens them (B1)", async () => {
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    // Listed for the vault the sheet was opened in, and the root came through.
    expect(sync.listedFor).toEqual(["one"]);
    expect(button("OneFolder")).toBeDefined();
    const input = container.querySelector('[data-testid="cloud-folder-new-name"]') as HTMLInputElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Fresh");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Create")!.click());
    expect(sync.created).toEqual([{ vaultId: "one", path: "Fresh" }]);
    expect(container.textContent).not.toContain("no sign-in");
  });

  it("binds the folder to the vault it was opened in", async () => {
    await act(async () => root.render(part("one")));
    await act(async () => (container.querySelector('[data-testid="account-files-folder"]') as HTMLElement).click());
    await act(async () => button("OneFolder")!.click());
    await act(async () => button("Use this folder")!.click());
    expect(sync.changed).toEqual([{ vaultId: "one", path: "OneFolder" }]);
  });
});
