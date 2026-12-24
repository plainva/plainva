// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A cold start back from a sign-in (strand `anmeldung-kaltstart-ruecksprung`,
 * B3 of the review of 2026-12-21).
 *
 * The app starts, and two things run at once: `restorePendingConnect` puts
 * back the folder pick an earlier start left waiting, and the sign-in the
 * person just finished puts its own on the pick. The restore reads the stored
 * pick and waits on storage (and on the connection run); whatever arrives
 * meanwhile is newer. It must neither put the older pick back over it nor
 * remove its stored state.
 */

type Deferred = { promise: Promise<void>; release: () => void };
const deferred = (): Deferred => {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

const state = vi.hoisted(() => ({
  secrets: new Map<string, unknown>(),
  /** Holds the next read of this key until released. */
  holdRead: null as null | { key: string; until: Promise<void> },
  /** Holds the connection run's lookup until released. */
  holdQueue: null as null | Promise<void>,
  run: null as null | { id: string },
}));

vi.mock("@capacitor/browser", () => ({ Browser: { open: async () => {}, close: async () => {} } }));
vi.mock("../platform/webAuth", () => ({ openSignInPage: vi.fn() }));
vi.mock("./googleNativeAuthorization", () => ({ authorizeNativeGoogle: vi.fn(), hasGooglePlayServices: () => false, googleSignInFlow: () => "browser" }));
vi.mock("../adapters/webdavHttp", () => ({ webdavFetch: vi.fn() }));
vi.mock("@plainva/ui", async (original) => ({
  ...(await original<typeof import("@plainva/ui")>()),
  getPlatformServices: () => ({
    credentials: {
      readSecret: async (key: string) => {
        const value = structuredClone(state.secrets.get(key) ?? null);
        const hold = state.holdRead;
        if (hold && hold.key === key) {
          state.holdRead = null;
          await hold.until;
        }
        return value;
      },
      writeSecret: async (key: string, value: unknown) => {
        state.secrets.set(key, structuredClone(value));
      },
      removeSecret: async (key: string) => {
        state.secrets.delete(key);
      },
    },
  }),
}));
vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("./syncService", () => ({
  connectProvider: vi.fn(),
  createProviderVault: vi.fn(),
  createProviderFolder: vi.fn(),
  listProviderFolders: vi.fn(async () => []),
  getStoredProvider: vi.fn(async () => null),
  reauthorizeVault: vi.fn(),
}));
vi.mock("./accountSignIn", () => ({ adoptAddedVaultSignIn: vi.fn(), beginMobileSignIn: vi.fn(), dropboxDeviceKey: () => "" }));
vi.mock("./accountBroker", () => ({
  fileGrantProbe: async () => ({ getAccessToken: async () => "access" }),
  getAccountToken: async () => ({ clientId: "fresh-client", clientSecret: "s" }),
  tokenCoversService: () => true,
}));
vi.mock("./cloudAccountsStore", () => ({ loadCloudAccounts: async () => [{ id: "acc-fresh", family: "google" }] }));
vi.mock("./vaultService", () => ({ getMobileVault: async () => ({ vaultId: "v1" }), switchVault: vi.fn() }));
vi.mock("./connectQueue", () => ({
  connectionContextFor: vi.fn(),
  loadConnectQueue: async () => {
    if (state.holdQueue) await state.holdQueue;
    return state.run;
  },
  markConnectSignedIn: async () => {},
  outcomeBelongsToRun: () => true,
  recordConnectOutcome: async () => {},
}));
vi.mock("./vaultRegistry", () => ({ getActiveVaultEntry: async () => ({ id: "v1", name: "" }) }));

import { beginStoredFilesConnection, getPendingConnect, getPendingConnectRun, restorePendingConnect } from "./oauthService";

const KEY = "oauth_pending_folder";
const OLD = { provider: { provider: "onedrive", creds: { clientId: "old-client", refreshToken: "old" } }, createTemplateId: null, createdAt: 0 };
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** The fresh sign-in of this start: a stored Google account put on the folder pick. */
const freshSignIn = () => beginStoredFilesConnection({ vaultId: "v1", cloudAccountId: "acc-fresh" } as Parameters<typeof beginStoredFilesConnection>[0]);

beforeEach(() => {
  state.secrets.clear();
  state.holdRead = null;
  state.holdQueue = null;
  state.run = null;
  vi.spyOn(Date, "now").mockReturnValue(1_000_000);
});

describe("a cold start back from a sign-in (B3)", () => {
  it("does not put the older pick back over a sign-in that arrived while it read", async () => {
    state.secrets.set(KEY, { ...OLD, createdAt: 999_000 });
    const read = deferred();
    state.holdRead = { key: KEY, until: read.promise };
    const restoring = restorePendingConnect();
    await settle();
    expect(await freshSignIn()).toBe(true);
    const fresh = getPendingConnect();
    expect(fresh?.provider).toBe("drive");
    read.release();
    await restoring;
    expect(getPendingConnect(), "the fresh sign-in keeps the pick").toBe(fresh);
    expect((state.secrets.get(KEY) as { provider: { provider: string } }).provider.provider).toBe("drive");
  });

  it("does not remove the fresh sign-in's stored pick when the older one had expired", async () => {
    // Older than a day: the restore drops it -- and must drop only that one.
    state.secrets.set(KEY, { ...OLD, createdAt: 1_000_000 - 25 * 60 * 60 * 1000 });
    const read = deferred();
    state.holdRead = { key: KEY, until: read.promise };
    const restoring = restorePendingConnect();
    await settle();
    await freshSignIn();
    read.release();
    await restoring;
    expect(state.secrets.get(KEY), "the fresh pick is still stored").toBeTruthy();
    expect(getPendingConnect()?.provider).toBe("drive");
  });

  it("does not put back or remove anything after a sign-in that arrived while the run was looked up", async () => {
    state.secrets.set(KEY, { ...OLD, createdAt: 999_000, context: { vaultId: "v1", runId: "run-1" } });
    const queue = deferred();
    state.holdQueue = queue.promise;
    state.run = null; // the run is gone by now: the restore would drop the stored pick
    const restoring = restorePendingConnect();
    await settle();
    state.holdQueue = null;
    await freshSignIn();
    const fresh = getPendingConnect();
    const run = getPendingConnectRun();
    queue.release();
    await restoring;
    expect(getPendingConnect()).toBe(fresh);
    expect(getPendingConnectRun(), "no second pick was put on").toBe(run);
    expect(state.secrets.get(KEY), "the fresh pick is still stored").toBeTruthy();
  });

  it("does not put the older pick back after a sign-in that arrived while its run, still going, was looked up", async () => {
    state.secrets.set(KEY, { ...OLD, createdAt: 999_000, context: { vaultId: "v1", runId: "run-1" } });
    const queue = deferred();
    state.holdQueue = queue.promise;
    state.run = { id: "run-1" }; // the run still goes: the restore would put the older pick back
    const restoring = restorePendingConnect();
    await settle();
    state.holdQueue = null;
    await freshSignIn();
    const fresh = getPendingConnect();
    queue.release();
    await restoring;
    expect(getPendingConnect(), "the fresh sign-in keeps the pick").toBe(fresh);
  });

  it("drops only the pick it read: one written meanwhile by a sign-in that counts its run after the write stays", async () => {
    // A browser sign-in (`offerFolderPicker`) stores its pick first and counts
    // its run after: in between, the restore sees no new run, only the stored pick.
    state.secrets.set(KEY, { ...OLD, createdAt: 1_000_000 - 25 * 60 * 60 * 1000 });
    const read = deferred();
    state.holdRead = { key: KEY, until: read.promise };
    const restoring = restorePendingConnect();
    await settle();
    const fresher = { ...OLD, provider: { provider: "dropbox", creds: {} }, createdAt: 1_000_000 };
    state.secrets.set(KEY, fresher);
    read.release();
    await restoring;
    expect(state.secrets.get(KEY), "the pick written meanwhile is still stored").toEqual(fresher);
  });

  it("still puts back an older pick when nothing else arrived", async () => {
    state.secrets.set(KEY, { ...OLD, createdAt: 999_000 });
    const before = getPendingConnectRun();
    await restorePendingConnect();
    expect(getPendingConnect()?.provider).toBe("onedrive");
    expect(getPendingConnectRun()).toBe(before + 1);
  });

  it("still drops an expired older pick when nothing else arrived", async () => {
    state.secrets.set(KEY, { ...OLD, createdAt: 1_000_000 - 25 * 60 * 60 * 1000 });
    await restorePendingConnect();
    expect(state.secrets.has(KEY)).toBe(false);
  });
});
