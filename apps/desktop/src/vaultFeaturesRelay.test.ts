// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Every window follows a saved daily-note naming (F8 of release 0.9.0). The
 * window that saved it and the phone did; another full window on the vault
 * reloaded with the naming it had opened with, and an auxiliary window began
 * with none at all.
 */
type Handler = (payload: { domain: string }, from: string, vaultPath: string | null) => void;
const bus = vi.hoisted(() => ({ handlers: [] as Array<(payload: { domain: string }, from: string, vaultPath: string | null) => void>, sent: [] as unknown[][] }));
vi.mock("./services/windowBus", () => ({
  getWindowBus: async () => ({
    broadcast: async (...args: unknown[]) => void bus.sent.push(args),
    onBroadcast: async (_channel: string, handler: Handler) => void bus.handlers.push(handler),
  }),
}));
import { announceVaultFeaturesSaved, FEATURES_SAVED_EVENT, installVaultFeaturesRelay } from "./services/vaultFeaturesRelay";
import { code } from "@plainva/ui/testing/sourceFacts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const source = (rel: string) => readFileSync(join(ROOT, rel), "utf8");

describe("a vault's saved features reach every window", () => {
  it("a save is told to the others, for its vault", async () => {
    announceVaultFeaturesSaved("/v/Notes");
    await vi.waitFor(() => expect(bus.sent).toEqual([["settings-changed", { domain: "vault-features" }, "/v/Notes"]]));
  });

  it("a save in another window reads as one here", async () => {
    await installVaultFeaturesRelay();
    const seen: unknown[] = [];
    const listener = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(FEATURES_SAVED_EVENT, listener);
    bus.handlers[0]({ domain: "mail-accounts" }, "w2", "/v/Notes");
    bus.handlers[0]({ domain: "vault-features" }, "w2", "/v/Notes");
    window.removeEventListener(FEATURES_SAVED_EVENT, listener);
    expect(seen).toEqual([{ vaultPath: "/v/Notes" }]);
  });

  it("every window installs it, the settings and a profile from another device announce it", () => {
    // Both start paths of the app install the relay (the full window and the auxiliary one).
    const main = code("apps/desktop/src/main.tsx");
    expect(main.callCount("installVaultFeaturesRelayQuietly"), `every window installs the relay once per start path — ${main.where}`).toBe(2);
    // The settings announce what they saved: from the debounce timer and from the flush on close. The dialog has far
    // too many parts to widen the question to them, so it asks the dialog's own file.
    const settings = code("apps/desktop/src/components/SettingsModal.tsx");
    expect(settings.callCount("announceVaultFeaturesSaved"), `the settings announce a save from the timer and from the flush on close — ${settings.where}`).toBeGreaterThanOrEqual(2);
    // A profile adopted from another device announces the vault whose features it changed.
    const profile = code("apps/desktop/src/services/settingsProfile.ts");
    expect(profile.calls("announceVaultFeaturesSaved", (arg) => /path/i.test(arg)), `a profile from another device announces the vault's path — ${profile.where}`).toBe(true);
  });

  it("an auxiliary window's vault knows the naming from its first query", () => {
    expect(source("apps/desktop/src/services/clientVault.ts")).toMatch(
      /const queryService = new VaultQueryService\(dbAdapter\);[\s\S]{0,400}queryService\.setDayOfPath\(readDailyDayOfPath\(vaultPath\)\);/,
    );
  });
});
