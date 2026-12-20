import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { cardGrantHere, grantPresentHere, readStoredSignIn, STORED_SIGN_IN_RETRY_MS } from "@plainva/ui";
import { unreadableSlotOfVault } from "./filesSwitch";
import { SIGN_IN_LOOKUP_FAILED, signInVerdict } from "@plainva/core";

/**
 * A stored sign-in that could not be read is not a missing one (finding
 * 2026-12-18): the desktop opened a vault without its file sync, in silence,
 * when the keychain did not answer at once, and a card read "sign in" with
 * its sign-in intact.
 */
describe("readStoredSignIn", () => {
  const noWait = vi.fn(async () => {});

  it("a single dropout is asked once more and passes", async () => {
    noWait.mockClear();
    const read = vi.fn().mockRejectedValueOnce(new Error("keychain locked")).mockResolvedValueOnce({ token: "t" });
    expect(await readStoredSignIn("drive", read, { wait: noWait })).toEqual({ value: { token: "t" } });
    expect(read).toHaveBeenCalledTimes(2);
    expect(noWait).toHaveBeenCalledWith(STORED_SIGN_IN_RETRY_MS);
  });

  it("an empty slot is none, asked once", async () => {
    const read = vi.fn(async () => null);
    expect(await readStoredSignIn("drive", read, { wait: noWait })).toEqual({ value: null });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a slot that still cannot be read is said as unreadable, never as none, and never as refused", async () => {
    const read = vi.fn(async () => { throw new Error("keychain locked"); });
    const got = await readStoredSignIn("drive", read, { wait: noWait });
    expect(got.value).toBeNull();
    expect(got.unreadable?.message).toContain(SIGN_IN_LOOKUP_FAILED);
    expect(signInVerdict(got.unreadable)).toBe("transient");
  });

  it("a card whose own sign-in cannot be read is not shown as signed out", async () => {
    expect(await cardGrantHere(async () => { throw new Error("keychain locked"); }, { wait: noWait })).toBe(true);
    expect(await cardGrantHere(async () => null, { wait: noWait })).toBe(false);
  });

  it("a grant nobody could read is no answer for \"Check account\", so the service itself is asked", async () => {
    expect(await grantPresentHere(async () => { throw new Error("keychain locked"); }, { wait: noWait })).toBeNull();
    expect(await grantPresentHere(async () => null, { wait: noWait })).toBe(false);
    expect(await grantPresentHere(async () => ({ token: "t" }), { wait: noWait })).toBe(true);
  });
});

describe("the places that decide on a stored sign-in read it through the rule", () => {
  const source = (rel: string) => readFileSync(new URL(`../../../../${rel}`, import.meta.url), "utf8");

  it("opening a vault reads its file-sync slots with readStoredSignIn and says an unreadable one", () => {
    const text = source("apps/desktop/src/contexts/VaultContext.tsx");
    expect(text).not.toMatch(/credentialManager\.get\w+Credentials\(path\)\)\.catch\(\(\) => null\)/);
    expect(text.match(/readStoredSignIn\("(drive|webdav|onedrive|dropbox|s3)"/g)).toHaveLength(5);
    expect(text).toMatch(/!syncWorker && unreadableCredentials\)[\s\S]{0,400}settings\.storedAccessFailed/);
  });

  it("the phone decides its file sync on a read through readStoredSignIn, as the desktop opens a vault", () => {
    const text = source("apps/mobile/src/services/syncService.ts");
    expect(text).toMatch(/readStoredSignIn\("files", \(\) => getStoredProvider\(v\.vaultId\)\)/);
    expect(text).toMatch(/unreadable: !!read\.unreadable/);
  });

  it("\"Check account\" reads the card and its grants through the rule, in both shells", () => {
    for (const rel of ["apps/desktop/src/components/settings/AccountCheckModal.tsx", "apps/mobile/src/services/accountCheck.ts"]) {
      const text = source(rel);
      expect(text, rel).toMatch(/cardSignedIn: async \(\) => \(family \? await cardGrantHere\(/);
      expect(text, rel).toMatch(/return grantPresentHere\(\(\) => getAccountToken\(/);
      expect(text, rel).not.toMatch(/getAccountToken\([^)]*\)\.catch\(\(\) => null\)/);
    }
  });

  it("the account page's file card reads the slots through readStoredSignIn, and a card's own unreadable slot is no sign-out", () => {
    const text = source("apps/desktop/src/services/fileSyncAccess.ts");
    expect(text.match(/readStoredSignIn\("(drive|webdav|onedrive|dropbox|s3)"/g)).toHaveLength(5);
    expect(text).not.toMatch(/Credentials\(vaultPath\)\.catch\(\(\) => null\)/);
    // Review F10: no field nobody reads.
    expect(text).not.toMatch(/unreadable\?: SyncProviderId/);
    const cards = source("apps/desktop/src/services/deviceSignIn.ts");
    expect(cards).toMatch(/if \(got\.unreadable\) return true;/);
    const phone = source("apps/mobile/src/services/cloudAccountCards.ts");
    expect(phone).toMatch(/readStoredProviderSlot\(entry\.id\)/);
    expect(phone).toMatch(/!!slot\.unreadable,/);
  });

  // Review F2: a vault without a sync never shows a sync error for a damaged
  // slot of a provider it does not use.
  it("an unreadable slot is the vault's concern only where the vault syncs through it", () => {
    expect(unreadableSlotOfVault("s3", { provider: null }, true)).toBe("s3");
    expect(unreadableSlotOfVault("s3", { provider: null }, false)).toBeNull();
    expect(unreadableSlotOfVault("s3", { provider: "webdav" }, true)).toBeNull();
    expect(unreadableSlotOfVault(null, { provider: null }, true)).toBeNull();
    const text = source("apps/desktop/src/contexts/VaultContext.tsx");
    expect(text).toMatch(/const unreadableCredentials = unreadableSlotOfVault\(unreadableRead, fileAccess, !!unreadableRead && \(await vaultSyncsThrough\(path, unreadableRead\)\)\);/);
  });


  it("a card's own sign-in is read with cardGrantHere in both shells", () => {
    for (const rel of ["apps/desktop/src/services/deviceSignIn.ts", "apps/mobile/src/services/cloudAccountCards.ts", "apps/mobile/src/screens/CloudAccountDetailScreen.tsx"]) {
      const text = source(rel);
      expect(text, rel).toMatch(/cardGrantHere\(/);
      expect(text, rel).not.toMatch(/hasStoredAccountGrant\(await getAccountToken\([^)]*\)\.catch\(\(\) => null\)\)/);
    }
  });
});
