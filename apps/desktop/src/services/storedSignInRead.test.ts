import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { cardGrantHere, readStoredSignIn, STORED_SIGN_IN_RETRY_MS } from "@plainva/ui";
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

  it("a card's own sign-in is read with cardGrantHere in both shells", () => {
    for (const rel of ["apps/desktop/src/services/deviceSignIn.ts", "apps/mobile/src/services/cloudAccountCards.ts", "apps/mobile/src/screens/CloudAccountDetailScreen.tsx"]) {
      const text = source(rel);
      expect(text, rel).toMatch(/cardGrantHere\(/);
      expect(text, rel).not.toMatch(/hasStoredAccountGrant\(await getAccountToken\([^)]*\)\.catch\(\(\) => null\)\)/);
    }
  });
});
