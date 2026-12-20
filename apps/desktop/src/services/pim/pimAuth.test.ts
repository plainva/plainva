import { describe, it, expect, vi, beforeEach } from "vitest";

const { brokerTokenProvider } = vi.hoisted(() => ({ brokerTokenProvider: vi.fn() }));
const { refreshDrive } = vi.hoisted(() => ({ refreshDrive: vi.fn() }));

vi.mock("../accountBroker", () => ({
  brokerTokenProvider,
  describeBrokerLookup: async () => "no shared sign-in",
}));
vi.mock("@plainva/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@plainva/core")>()),
  refreshDriveAccessToken: refreshDrive,
}));
vi.mock("./pimSecrets", () => ({ savePimCredentials: vi.fn(), getPimCredentials: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: vi.fn() }));
vi.mock("../authFetch", () => ({ microsoftAuthFetch: vi.fn() }));

import { buildPimAuthProvider } from "./pimAuth";
import { signInVerdict } from "@plainva/core";

/**
 * Which sign-in the calendar uses — the question behind "I connected the
 * calendar again and it still fails" (finding 2026-07-30).
 *
 * The shared account token can legitimately be NARROWER than the service needs:
 * a Google consent granted for Drive covers Drive and nothing else, and no
 * refresh widens it, because Google returns exactly what was consented. Letting
 * that token speak for a calendar that holds its own, valid sign-in produced a
 * 401 that looked like an expired account and survived every re-authorisation.
 */
describe("google calendar auth", () => {
  beforeEach(() => {
    brokerTokenProvider.mockReset();
    refreshDrive.mockReset();
    refreshDrive.mockResolvedValue({ accessToken: "own-token", expiresIn: 3600 });
  });

  it("uses its own sign-in and never asks the shared account token", async () => {
    brokerTokenProvider.mockResolvedValue(async () => "shared-drive-token");
    const auth = buildPimAuthProvider("/vault", "pim1", {
      kind: "google",
      clientId: "cid",
      clientSecret: "sec",
      refreshToken: "own-refresh",
    });

    expect(await auth.getAccessToken()).toBe("own-token");
    expect(brokerTokenProvider).not.toHaveBeenCalled();
  });

  it("falls back to the shared token when its own slot was blanked by the migration", async () => {
    brokerTokenProvider.mockResolvedValue(async () => "shared-token");
    const auth = buildPimAuthProvider("/vault", "pim1", {
      kind: "google",
      clientId: "cid",
      clientSecret: "sec",
      refreshToken: "",
    });

    expect(await auth.getAccessToken()).toBe("shared-token");
    expect(refreshDrive).not.toHaveBeenCalled();
  });
});

describe("a sign-in that could not be looked up (finding 2026-12-18)", () => {
  beforeEach(() => {
    brokerTokenProvider.mockReset();
    refreshDrive.mockReset();
    refreshDrive.mockResolvedValue({ accessToken: "own-token", expiresIn: 3600 });
  });

  it("is said as a failed lookup, never as a missing sign-in", async () => {
    brokerTokenProvider.mockRejectedValue(new Error("keychain locked"));
    const auth = buildPimAuthProvider("/vault", "pim1", { kind: "google", clientId: "cid", clientSecret: "sec", refreshToken: "" });
    const failure = await auth.getAccessToken().then(() => null, (error: unknown) => error);
    expect(String(failure)).toMatch(/sign_in_lookup_failed/);
    expect(String(failure)).not.toMatch(/no_stored_sign_in/);
    expect(signInVerdict(failure)).toBe("transient");
    expect(refreshDrive).not.toHaveBeenCalled();
  });

  it("is looked up again on the next call", async () => {
    brokerTokenProvider.mockRejectedValueOnce(new Error("keychain locked")).mockResolvedValue(async () => "shared-token");
    const auth = buildPimAuthProvider("/vault", "pim1", { kind: "google", clientId: "cid", clientSecret: "sec", refreshToken: "" });
    await expect(auth.getAccessToken()).rejects.toThrow(/sign_in_lookup_failed/);
    expect(await auth.getAccessToken()).toBe("shared-token");
  });

  it("still proves a missing sign-in when the lookup answered", async () => {
    brokerTokenProvider.mockResolvedValue(undefined);
    const auth = buildPimAuthProvider("/vault", "pim1", { kind: "google", clientId: "cid", clientSecret: "sec", refreshToken: "" });
    const failure = await auth.getAccessToken().then(() => null, (error: unknown) => error);
    expect(signInVerdict(failure)).toBe("rejected");
  });
});
