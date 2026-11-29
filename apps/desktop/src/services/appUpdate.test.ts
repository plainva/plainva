import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Which installation may update itself.
 *
 * A copy that a package manager installed (the Nix package sets
 * `PLAINVA_UPDATES_MANAGED_BY` in its wrapper) carries the release identifier
 * but lives where the app cannot write. Every way to an update — the quiet
 * check at start-up and the button in the settings — goes through
 * `checkForAppUpdate`, so that one function must not even ask the update feed
 * for such a copy: no offer means nothing to install over itself.
 */

const invoke = vi.hoisted(() => vi.fn());
const getIdentifier = vi.hoisted(() => vi.fn());
const check = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/app", () => ({ getIdentifier }));
vi.mock("@tauri-apps/plugin-updater", () => ({ check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: vi.fn() }));
const flushes = vi.hoisted(() => [] as string[]);
let settleTakes = 0;
let settleDone = true;
const settleLimits: number[] = [];
vi.mock("./leaveFlush", () => ({
  settleEveryWindowBeforeLeaving: async (limitMs: number) => {
    settleLimits.push(limitMs);
    if (settleTakes > 0) await new Promise((resolve) => setTimeout(resolve, settleTakes));
    flushes.push("flush");
    return settleDone;
  },
}));
vi.mock("./settingsStore", () => ({ getSettingsStore: vi.fn() }));
vi.mock("@plainva/ui", () => ({ logDiagnostic: vi.fn(), loadPart: <T,>(load: () => Promise<T>) => load(), toast: { info: vi.fn(), progress: vi.fn(), dismiss: vi.fn(), error: vi.fn() } }));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (k: string) => k } }));
// A module of the installation that does not load, or hangs (review of B1b, round 2).
const loads = vi.hoisted(() => ({ refuse: null as RegExp | null, hang: false }));
vi.mock("@plainva/ui/partLoad", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@plainva/ui/partLoad")>();
  return {
    ...actual,
    loadPart: <T,>(load: () => Promise<T>) => {
      if (loads.refuse && loads.refuse.test(load.toString())) {
        return loads.hang ? actual.loadPart<T>(() => new Promise<T>(() => undefined)) : Promise.reject(new actual.PartLoadError("failed", new TypeError("Failed to fetch dynamically imported module")));
      }
      return actual.loadPart(load);
    },
  };
});

import { checkForAppUpdate, classifyUpdateFailure, downloadAndInstallUpdate, UPDATE_SETTLE_MS, describeUpdateFailure, getUpdatesManagedBy, resetStartupUpdateCheckForTests, scheduleStartupUpdateCheck } from "./appUpdate";
import { logDiagnostic, toast } from "@plainva/ui";
import { PART_LOAD_TIMEOUT_MS, PartLoadError } from "@plainva/ui/partLoad";

const release = { version: "9.9.9" };

beforeEach(() => {
  invoke.mockReset();
  getIdentifier.mockReset().mockResolvedValue("com.plainva.desktop");
  check.mockReset().mockResolvedValue(release);
});

describe("app update check", () => {
  it("never asks the update feed when a package manager updates this installation", async () => {
    invoke.mockImplementation(async (cmd: string) => (cmd === "app_updates_managed_by" ? "Nix" : undefined));
    const result = await checkForAppUpdate();
    expect(result).toEqual({ status: "managed", by: "Nix" });
    expect(check).not.toHaveBeenCalled();
  });

  it("offers a release to a release installation that updates itself", async () => {
    invoke.mockResolvedValue(null);
    const result = await checkForAppUpdate();
    expect(result).toEqual({ status: "available", update: release });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("treats a shell that cannot answer as one that updates itself", async () => {
    // An older shell without the command: the release identifier still decides.
    invoke.mockRejectedValue(new Error("command app_updates_managed_by not found"));
    expect(await getUpdatesManagedBy()).toBeNull();
    expect(await checkForAppUpdate()).toEqual({ status: "available", update: release });
  });

  it("does not offer a release to a dev or Labs build, managed or not", async () => {
    getIdentifier.mockResolvedValue("com.plainva.desktop.labs");
    invoke.mockResolvedValue(null);
    expect(await checkForAppUpdate()).toEqual({ status: "no-release" });
    expect(check).not.toHaveBeenCalled();
  });
});

/**
 * What the person reads when an update fails (R11). Every sample is the text
 * the IPC hands over (`Error::to_string()`), taken from the sources of
 * tauri-plugin-updater 2.13.0, minisign-verify 0.2.5, base64 0.22 and
 * reqwest 0.13.4, or from the updater signature test's CI log.
 */
describe("a failed update, in words", () => {
  const t = (key: string, options?: Record<string, unknown>) => (options ? `${key}|${JSON.stringify(options)}` : key);
  const refused = [
    // CI log, U3 and U5 (minisign-verify `InvalidSignature`)
    "The signature verification failed",
    // CI log, U4 (`UnexpectedKeyId`)
    "The signature was created with a different key than the one provided",
    // CI log, U7 (plugin `SignedVersionMismatch`)
    "The update was signed for version 9.9.8 but the update endpoint announced version 9.9.9. The endpoint response may have been tampered with to force installing a different release.",
    // CI log, U8 (plugin `MissingSignedVersion`)
    "The update signature does not specify the version it was signed for, which `requireSignedVersion` requires. Re-sign and re-publish this release, or disable `requireSignedVersion`.",
    // minisign-verify `InvalidEncoding`, `UnexpectedAlgorithm`, `UnsupportedAlgorithm`
    "Invalid encoding in minisign data",
    "Unexpected signature algorithm",
    "This signature algorithm is not supported by this implementation",
    // plugin `SignatureUtf8`; base64 `DecodeError::InvalidByte`
    "The signature x could not be decoded, please check if it is a valid base64 string. The signature must be the contents of the `.sig` file generated by the Tauri bundler, as a string.",
    "Invalid symbol 33, offset 0.",
  ];

  it.each(refused)("names Plainva's refusal for: %s", (words) => {
    expect(classifyUpdateFailure(words)).toBe("refused");
    expect(describeUpdateFailure(words, "install", t)).toBe("settings.updateRefused");
    expect(describeUpdateFailure(new Error(words), "install", t)).toBe("settings.updateRefused");
  });

  it.each([
    // reqwest `Kind::Request` (connect, DNS, TLS and timeouts alike; the source is not displayed)
    "error sending request for url (https://github.com/plainva/plainva/releases/download/updater/latest.json)",
    // reqwest `Kind::Body`: the connection broke off during the download
    "request or response body error for url (https://api.github.com/repos/plainva/plainva/releases/assets/709099833)",
    // reqwest's timeout as a source's own words, should a version display it
    "operation timed out",
  ])("names a missing or broken connection for: %s", (words) => {
    expect(classifyUpdateFailure(words)).toBe("network");
    expect(describeUpdateFailure(words, "install", t)).toBe("settings.updateNoConnection");
  });

  it.each([
    ["`Download request failed with status: 404 Not Found`", "404 Not Found"],
    ["`Download request failed with status: 403 Forbidden`", "403 Forbidden"],
  ])("names the server's answer for a download it refused: %s", (words, status) => {
    expect(classifyUpdateFailure(words)).toBe("server");
    expect(describeUpdateFailure(words, "install", t)).toBe(`settings.updateServerStatus|${JSON.stringify({ status })}`);
  });

  it("keeps the plugin's own words for anything else, per step", () => {
    // plugin `TempDirNotOnSameMountPoint`; reqwest `Kind::Decode` (a manifest that is no JSON)
    for (const words of ["temp directory is not on the same mount point as the AppImage", "error decoding response body"]) {
      expect(classifyUpdateFailure(words)).toBe("other");
      expect(describeUpdateFailure(words, "install", t)).toBe(`settings.updateInstallError|${JSON.stringify({ error: words })}`);
      expect(describeUpdateFailure(words, "check", t)).toBe(`settings.updateCheckError|${JSON.stringify({ error: words })}`);
    }
  });

  it("never reads a refusal into an empty or unknown failure", () => {
    expect(classifyUpdateFailure("")).toBe("other");
    expect(classifyUpdateFailure(undefined)).toBe("other");
    expect(classifyUpdateFailure({})).toBe("other");
  });
});

describe("the start-up prompt, refused", () => {
  it("shows Plainva's refusal instead of the plugin's words and keeps them in the diagnostics", async () => {
    vi.useFakeTimers();
    // The schedule uses the window's timer; this suite runs without a DOM.
    vi.stubGlobal("window", globalThis);
    try {
      resetStartupUpdateCheckForTests();
      invoke.mockResolvedValue(null);
      const download = vi.fn().mockRejectedValue("The signature verification failed");
      const install = vi.fn();
      check.mockResolvedValue({ version: "9.9.9", download, install });
      scheduleStartupUpdateCheck();
      await vi.advanceTimersByTimeAsync(10_000);
      const info = vi.mocked(toast.info);
      expect(info).toHaveBeenCalledTimes(1);
      const action = info.mock.calls[0][1] as { run: () => void };
      action.run();
      await vi.advanceTimersByTimeAsync(0);
      expect(download).toHaveBeenCalledTimes(1);
      expect(install).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith("settings.updateRefused");
      expect(logDiagnostic).toHaveBeenCalledWith("update.install", "The signature verification failed");
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe("installing an update (A7)", () => {
  it("writes what the windows still buffer after the download and before the install ends the process", async () => {
    flushes.length = 0;
    const steps: string[] = [];
    const update = {
      download: vi.fn(async () => { steps.push("download"); }),
      install: vi.fn(async () => { steps.push(`install after ${flushes.length} flush`); }),
    };
    await downloadAndInstallUpdate(update as never);
    expect(steps).toEqual(["download", "install after 1 flush"]);
  });

  it("waits for the writes at most a bounded time, and tells the person what it waits for", async () => {
    vi.useFakeTimers();
    try {
      flushes.length = 0;
      settleLimits.length = 0;
      settleTakes = 2_000;
      const said: number[] = [];
      const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
      const done = downloadAndInstallUpdate(update as never, (seconds) => said.push(seconds));
      await vi.advanceTimersByTimeAsync(2_000);
      await done;
      expect(settleLimits).toEqual([UPDATE_SETTLE_MS]);
      expect(UPDATE_SETTLE_MS).toBeLessThanOrEqual(5_000);
      expect(said).toEqual([Math.ceil(UPDATE_SETTLE_MS / 1000)]);
      expect(update.install).toHaveBeenCalledTimes(1);
    } finally {
      settleTakes = 0;
      vi.useRealTimers();
    }
  });

  it("says when the installation starts after the wait, and that the limit ran out at the next start", async () => {
    vi.useFakeTimers();
    try {
      settleTakes = UPDATE_SETTLE_MS;
      settleDone = false;
      invoke.mockReset();
      const said: string[] = [];
      const steps: string[] = [];
      const update = { download: vi.fn(async () => {}), install: vi.fn(async () => { steps.push(`install after ${invoke.mock.calls.map(([cmd]) => cmd).join(",")}`); }) };
      const done = downloadAndInstallUpdate(update as never, (seconds) => said.push(`waiting ${seconds}`), () => said.push("installing"));
      await vi.advanceTimersByTimeAsync(UPDATE_SETTLE_MS);
      await done;
      expect(said).toEqual([`waiting ${Math.ceil(UPDATE_SETTLE_MS / 1000)}`, "installing"]);
      expect(steps).toEqual(["install after leave_mark_cut"]);
    } finally {
      settleTakes = 0;
      settleDone = true;
      vi.useRealTimers();
    }
  });

  it("takes the mark back when the installation fails and the app stays open (review 2026-11-17)", async () => {
    settleDone = false;
    invoke.mockReset();
    try {
      const update = { download: vi.fn(async () => {}), install: vi.fn(async () => { throw new Error("install failed"); }) };
      await expect(downloadAndInstallUpdate(update as never)).rejects.toThrow("install failed");
      expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["leave_mark_cut", "leave_clear_cut"]);
    } finally {
      settleDone = true;
    }
  });

  it("writes no mark, and takes none back, when the writes were done and the installation fails", async () => {
    invoke.mockReset();
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => { throw new Error("install failed"); }) };
    await expect(downloadAndInstallUpdate(update as never)).rejects.toThrow("install failed");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says nothing when the writes are done at once", async () => {
    const said: number[] = [];
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    await downloadAndInstallUpdate(update as never, (seconds) => said.push(seconds));
    expect(said).toEqual([]);
  });
});

describe("installing an update when the module that writes the windows does not load (review of B1b, round 2)", () => {
  afterEach(() => {
    loads.refuse = null;
    loads.hang = false;
    vi.useRealTimers();
  });

  it("fails to load: nothing is installed, the app stays open with what it holds, and the failure is a PartLoadError", async () => {
    expect.hasAssertions();
    loads.refuse = /leaveFlush/;
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    await expect(downloadAndInstallUpdate(update as never)).rejects.toBeInstanceOf(PartLoadError);
    expect(update.install).not.toHaveBeenCalled();
  });

  it("hangs: after the part load's end the same — nothing is installed", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    loads.refuse = /leaveFlush/;
    loads.hang = true;
    const update = { download: vi.fn(async () => {}), install: vi.fn(async () => {}) };
    const installing = downloadAndInstallUpdate(update as never).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS + 10);
    expect(await installing).toBeInstanceOf(PartLoadError);
    expect(update.install).not.toHaveBeenCalled();
  });
});
