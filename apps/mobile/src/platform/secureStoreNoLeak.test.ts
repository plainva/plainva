import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's secure store and a damaged entry (second review of
 * `anmelde-urteil`, H-F3): no text of the secret leaves the read — not in a
 * throw, not on the console. Since the finding of 2026-12-28 a damaged entry
 * is no absent one: it throws `StoredSecretDamagedError` with a fixed text, as
 * on the desktop, and a store that does not answer throws as well — neither
 * is ever "no entry". Invented data only.
 */

const SECRET = "Geheim-Passwort-4711";
const DAMAGED = `{"kind":"caldav","user":"u","pass":${SECRET}}`;

const native = { value: DAMAGED as string | null, legacy: null as string | null, silent: false, moved: 0 };
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
  registerPlugin: () => ({
    get: async () => {
      if (native.silent) throw new Error("secure store read failed");
      return { value: native.value };
    },
    set: async () => { native.moved += 1; },
    remove: async () => {},
  }),
}));
vi.mock("@capacitor/preferences", () => ({
  Preferences: { get: async () => ({ value: native.legacy }), set: async () => {}, remove: async () => {} },
}));
vi.mock("./capacitorPlatform", () => ({ capacitorCredentialStore: {} }));

const { secureCredentialStore } = await import("./secureStore");
const { StoredSecretDamagedError } = await import("@plainva/ui");

const consoleLines: string[] = [];
beforeEach(() => {
  consoleLines.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); });
  }
});
afterEach(() => vi.restoreAllMocks());

describe("a damaged entry in the phone's secure store", () => {
  it("throws StoredSecretDamagedError and says nothing of its text, in the entry and in a not yet migrated one", async () => {
    native.value = DAMAGED;
    native.legacy = null;
    native.moved = 0;
    const first = await secureCredentialStore.readSecret("k").catch((e: unknown) => e);
    expect(first).toBeInstanceOf(StoredSecretDamagedError);
    native.value = null;
    native.legacy = DAMAGED;
    const second = await secureCredentialStore.readSecret("k").catch((e: unknown) => e);
    expect(second).toBeInstanceOf(StoredSecretDamagedError);
    // A damaged legacy entry is not moved into the secure store.
    expect(native.moved).toBe(0);
    for (const text of [String(first), String(second), ...consoleLines]) expect(text).not.toContain(SECRET.slice(0, 6));
  });

  it("a store that does not answer throws, never null", async () => {
    native.silent = true;
    await expect(secureCredentialStore.readSecret("k")).rejects.toBeDefined();
    native.silent = false;
  });
});
