import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's secure store and a damaged entry (second review of
 * `anmelde-urteil`, H-F3): no text of the secret leaves the read — not in a
 * throw, not on the console. The phone reads a damaged entry as absent, as it
 * always has (the desktop throws a fixed error; `readSlot` then says only its
 * kind). Invented data only.
 */

const SECRET = "Geheim-Passwort-4711";
const DAMAGED = `{"kind":"caldav","user":"u","pass":${SECRET}}`;

const native = { value: DAMAGED as string | null, legacy: null as string | null };
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => "android" },
  registerPlugin: () => ({
    get: async () => ({ value: native.value }),
    set: async () => {},
    remove: async () => {},
  }),
}));
vi.mock("@capacitor/preferences", () => ({
  Preferences: { get: async () => ({ value: native.legacy }), set: async () => {}, remove: async () => {} },
}));
vi.mock("./capacitorPlatform", () => ({ capacitorCredentialStore: {} }));

const { secureCredentialStore } = await import("./secureStore");

const consoleLines: string[] = [];
beforeEach(() => {
  consoleLines.length = 0;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => { consoleLines.push(args.map(String).join(" ")); });
  }
});
afterEach(() => vi.restoreAllMocks());

describe("a damaged entry in the phone's secure store", () => {
  it("reads as absent and says nothing of its text, in the entry and in a not yet migrated one", async () => {
    native.value = DAMAGED;
    let thrown = "";
    const value = await secureCredentialStore.readSecret("k").catch((e: unknown) => { thrown = String(e); return "threw"; });
    expect(value).toBeNull();
    native.value = null;
    native.legacy = DAMAGED;
    expect(await secureCredentialStore.readSecret("k").catch((e: unknown) => { thrown += String(e); return "threw"; })).toBeNull();
    for (const text of [thrown, ...consoleLines]) expect(text).not.toContain(SECRET.slice(0, 6));
  });
});
