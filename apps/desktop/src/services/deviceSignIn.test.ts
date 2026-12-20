import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPlatformServices, keychainSlotName } from "@plainva/ui";
import { setMailPassword } from "@plainva/ui/mail";
import { accountSignedInHere, deviceCredentialKey, deviceSignInState } from "./deviceSignIn";
import type { CloudAccountRecord } from "@plainva/ui";

/**
 * P2 — the desktop side of "is this account signed in on THIS device?".
 *
 * The rule is shared with mobile; what is NOT shared is where each shell keeps
 * its slots. These tests pin the two things that decide whether the desktop
 * surface tells the truth: that it looks in the desktop's own slot names, and
 * that signing in writes the credential WITHOUT touching the account record.
 */

const readSecret = vi.fn<(key: string) => Promise<unknown>>();
// The desktop's own store reads the same mock (`accountSignedInHere` reads through it).
vi.mock("./CredentialManager", () => ({ credentialManager: { readSecret: (key: string) => readSecret(key) } }));
const writeSecret = vi.fn<(key: string, value: unknown) => Promise<void>>();
const settingsSet = vi.fn<(key: string, value: unknown) => Promise<void>>();

function install(): void {
  setPlatformServices({
    loadSettings: async () => ({
      get: async () => undefined,
      set: (key: string, value: unknown) => settingsSet(key, value),
      delete: async () => true,
      keys: async () => [],
      save: async () => {},
    }),
    credentials: {
      readSecret: (key: string) => readSecret(key) as Promise<never>,
      writeSecret: (key: string, value: unknown) => writeSecret(key, value),
      removeSecret: async () => {},
    },
    openExternal: async () => {},
    // The desktop shell registers the readable namer (P6); without it the
    // shared mail builder would hand back the legacy shape and these
    // assertions would describe a shell that does not exist.
    keychainSlotName,
  });
}

beforeEach(() => {
  readSecret.mockReset();
  writeSecret.mockReset();
  settingsSet.mockReset();
  install();
});

const VAULT = "/home/marco/Vaults/wiki";

describe("desktop device sign-in", () => {
  it("reads the desktop slot names, which are not the mobile ones", async () => {
    // The desktop keys by vault PATH, mobile by vault id — and since P6 the
    // desktop names are readable while mobile keeps the legacy shape. A single
    // shared builder would report every working desktop account as "not signed
    // in" — the exact failure this module exists to prevent.
    expect(deviceCredentialKey("mail", VAULT, "acc-1")).toBe(
      keychainSlotName({ vaultKey: VAULT, service: "mail", account: "acc-1" }),
    );
    expect(deviceCredentialKey("pim", VAULT, "acc-1")).toBe(
      keychainSlotName({ vaultKey: VAULT, service: "calendar", account: "acc-1" }),
    );
    // ...and specifically NOT the mobile shape, which puts the vault first.
    expect(deviceCredentialKey("pim", VAULT, "acc-1")).not.toBe(`pim_${VAULT}_acc-1`);
  });

  it("never reads an unreadable slot as a missing sign-in, and never as an error (finding 2026-12-18)", async () => {
    // A keychain that does not answer for a moment is no missing sign-in:
    // the row then says what the last real attempt said (`accountRowState`).
    readSecret.mockRejectedValue(new Error("keychain locked"));
    await expect(deviceSignInState("mail", VAULT, "acc-1")).resolves.toBe("active");
  });

  // Review F10: the comment said "an unreadable slot is not proof of
  // absence" while the code answered "absent", and a WebDAV card turned to
  // "sign in" for a keychain that did not answer.
  it("a card whose own slot cannot be read is not 'not signed in here'", async () => {
    const record = { id: "card-1", family: "webdav", label: "dav", services: { files: { provider: "webdav" } } } as unknown as CloudAccountRecord;
    readSecret.mockRejectedValue(new Error("keychain locked"));
    await expect(accountSignedInHere(VAULT, record)).resolves.toBe(true);
  }, 15_000);

  it("a card whose own slot is empty is still not signed in here", async () => {
    const record = { id: "card-2", family: "webdav", label: "dav", services: { files: { provider: "webdav" } } } as unknown as CloudAccountRecord;
    readSecret.mockResolvedValue(null);
    await expect(accountSignedInHere("/home/marco/Vaults/other", record)).resolves.toBe(false);
  });

  it("still reads an empty slot as 'sign in'", async () => {
    readSecret.mockResolvedValue(null);
    await expect(deviceSignInState("mail", VAULT, "acc-1")).resolves.toBe("signin");
  });

  it("reports a mailbox with a stored password as active", async () => {
    readSecret.mockResolvedValue({ pass: "hunter2" });
    await expect(deviceSignInState("mail", VAULT, "acc-1")).resolves.toBe("active");
  });

  it("signing in stores the credential and leaves the account record alone", async () => {
    // The metadata arrived over the settings sync and may be NEWER on another
    // device. Writing it back while signing in would push this device's stale
    // copy over it — signing in is a statement about this device only.
    await setMailPassword(VAULT, "acc-1", "hunter2");
    expect(writeSecret).toHaveBeenCalledWith(
      keychainSlotName({ vaultKey: VAULT, service: "mail", account: "acc-1" }),
      { pass: "hunter2" },
    );
    expect(settingsSet).not.toHaveBeenCalled();
  });
});
