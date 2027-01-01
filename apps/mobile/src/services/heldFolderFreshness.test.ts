// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudAccountRecord, HeldFolderVerdict } from "@plainva/ui";

/**
 * The phone's gate before the plain sync tells the mark of fresh files what it decided (third review of
 * anker-wanduhr-je-geraet, F3): a folder whose verdict is still to come makes the write-back of entries wait for the
 * file sync that follows (to the cap at most), a folder held for good makes it wait for nothing, as the desktop's held
 * branch does (`VaultContext`, `expectFiles` before `heldStart`, `noFiles` in `onHeld`). Before, the start returned
 * before its `expectFiles`, the boot settled the mark to "none", and the write-back wrote on the local state while the
 * verdict was still to come.
 *
 * The sync is the real `syncService` with fake workers and the real mark (`./filesFreshness`); the gate's verdict and
 * the folder's fact are set per test.
 */

const m = vi.hoisted(() => ({
  verdict: { kind: "waiting" } as { kind: string },
  /** Whether the vault knows something about its folder (`encryptedRemoteFactFor`). */
  fact: true,
  runtime: null as unknown,
  /** What `mobileDecommissionUnfinished` answers. */
  leaving: false as false | "decommission" | "lift" | "unreadable",
  /** The workspace status this phone keeps (`getMobileWorkspaceStatus`). */
  status: null as null | { phase: string },
  /** A runtime that carries a workspace in memory. */
  carries: false,
  workers: [] as Array<{ running: boolean; onCycleStart?: () => number; onCycleEnd?: (info: { started: number | undefined }) => void }>,
}));

vi.mock("@plainva/core", async (original) => {
  class FakeRunning {
    running = false;
    everStarted = false;
    get halted() { return this.everStarted && !this.running; }
    start() { this.running = true; this.everStarted = true; }
    stop() { this.running = false; }
    async stopAndDrain() { this.running = false; }
    triggerImmediate() {}
    async pushSettingsNow() {}
  }
  class FakeWorker extends FakeRunning {
    onCycleStart?: () => number;
    onCycleEnd?: (info: { started: number | undefined }) => void;
    constructor() { super(); m.workers.push(this); }
    verifyDeletionJournal() { return Promise.resolve(null); }
  }
  return {
    ...await original<typeof import("@plainva/core")>(),
    SyncWorker: FakeWorker,
    EncryptedWorkspaceWorker: FakeWorker,
    SettingsOnlySync: class extends FakeRunning {},
    SyncEngine: class {},
    DeletionJournal: class {},
    WebDavSyncTarget: class extends (await original<typeof import("@plainva/core")>()).WebDavSyncTarget {
      override async download(): Promise<Uint8Array | null> { return null; }
    },
  };
});
vi.mock("@plainva/ui", async (original) => ({
  ...await original<typeof import("@plainva/ui")>(),
  isEndpointConfirmedIn: async () => true,
  assertEndpointConfirmedIn: async () => {},
  encryptedRemoteFactFor: async () => (m.fact ? { kind: "joined" } : null),
  decideHeldFolder: async () => m.verdict,
  markEncryptedRemoteJoined: async () => {},
  getPlatformServices: () => ({
    credentials: {
      readSecret: async (key: string) => (key.startsWith("sync_provider_mobile_") ? { provider: "webdav", creds: { url: "https://dav.example.test/v", user: "u", pass: "p" } } : null),
      writeSecret: async () => undefined,
      removeSecret: async () => undefined,
    },
    loadSettings: async () => ({ get: async () => null, set: async () => {}, delete: async () => {}, save: async () => undefined }),
  }),
}));
vi.mock("./cloudAccountsStore", () => ({
  CLOUD_ACCOUNTS_EVENT: "test-cloud-accounts-changed",
  loadCloudAccounts: async (): Promise<CloudAccountRecord[]> => [{ id: "acct", family: "webdav", label: "Server", services: { files: { provider: "webdav" } } } as CloudAccountRecord],
}));
vi.mock("./vaultRegistry", async (original) => ({
  ...await original<typeof import("./vaultRegistry")>(),
  getActiveVaultEntry: async () => ({ id: "v1" }),
  getVaultEntry: async (id: string) => ({ id, name: id, provider: "webdav" }),
  updateVault: async () => undefined,
}));
vi.mock("./vaultService", () => ({
  getMobileVault: async () => m.runtime,
  switchVault: async () => undefined,
  renewAfterSyncGaveUp: async () => m.runtime,
  runtimeOnScreen: () => m.runtime,
  reloadActiveMobileVault: async () => true,
  transitionsSettled: async () => undefined,
}));
vi.mock("./flowVault", () => ({ enterMadeVault: async () => undefined }));
vi.mock("./mobileSettingsSync", () => ({ mobileSyncDeviceId: async () => "phone", prepareMobileSettingsSync: async (_v: unknown, _p: unknown, raw: unknown) => ({ target: raw, runner: { run: async () => undefined } }) }));
vi.mock("./mobileWorkspaceSecurity", () => ({
  loadMobilePublicationRuntime: async () => null,
  getMobileWorkspaceStatus: async () => m.status,
  mobileDecommissionUnfinished: async () => {
    if (m.leaving === "unreadable") throw new Error("the store does not answer");
    return m.leaving;
  },
}));
vi.mock("../adapters/webdavHttp", () => ({ webdavFetch: vi.fn(), allowHttpOrigin: vi.fn() }));
vi.mock("../adapters/syncUpload", () => ({ createContentRefResolver: () => ({}), mobileSyncUploader: {} }));

import { restartSyncIfActive, startSyncAfterBoot, stopSync } from "./syncService";
import { filesFreshnessOf } from "./filesFreshness";

function runtime() {
  return {
    vaultId: "v1", external: null, db: {}, isEncryptedWorkspace: false,
    dispose: async () => {}, callOff: () => {}, ended: async () => {}, flushOwed: async () => {},
    enableSyncEnqueue: () => {}, markFirstSyncComplete: () => {}, sweepOwedToRemote: () => {}, reindexPaths: async () => {},
    syncQueue: { clearAll: async () => {}, enqueueLocalOnlyFiles: async () => {} },
    syncRepo: { clearAll: async () => {}, hasConfirmedRemoteFiles: async () => false },
    adapter: { sandboxRoot: "" }, files: {}, workspaceRuntime: m.carries ? {} : null,
  };
}

async function boot(verdict: HeldFolderVerdict | null, setup: { leaving?: typeof m.leaving; status?: typeof m.status; carries?: boolean } = {}) {
  m.workers.length = 0;
  m.leaving = setup.leaving ?? false;
  m.status = setup.status ?? null;
  m.carries = setup.carries ?? false;
  m.fact = verdict !== null;
  if (verdict) m.verdict = verdict;
  m.runtime = runtime();
  await startSyncAfterBoot(m.runtime as never);
  return filesFreshnessOf("v1")!;
}

afterEach(() => {
  // Stops the worker and the gate's timer for asking again.
  stopSync();
});

describe("the phone's gate before the plain sync tells the mark of fresh files what it decided (F3)", () => {
  it("a folder whose verdict is still to come: the write-back waits for the file sync that follows", async () => {
    expect.hasAssertions();
    const mark = await boot({ kind: "waiting" });
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("waiting");
    expect(mark.mayWrite()).toBe(false);

    // The verdict comes: the plain worker starts, and the write-back waits for a cycle of it, not one before.
    m.verdict = { kind: "plain" };
    await restartSyncIfActive("v1");
    expect(m.workers).toHaveLength(1);
    const w = m.workers[0];
    expect(mark.mayWrite()).toBe(false);
    const began = w.onCycleStart!();
    w.onCycleEnd!({ started: began });
    expect(mark.state()).toBe("fresh");
    expect(mark.mayWrite()).toBe(true);
  });

  it.each([
    { kind: "pair-required" },
    { kind: "left", peers: "others" },
    { kind: "refused" },
  ] as HeldFolderVerdict[])("a folder held for good ($kind): nothing to wait for", async (verdict) => {
    expect.hasAssertions();
    const mark = await boot(verdict);
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
  });

  it("a folder that waited and is then held for good: the wait ends", async () => {
    expect.hasAssertions();
    const mark = await boot({ kind: "waiting" });
    expect(mark.mayWrite()).toBe(false);
    m.verdict = { kind: "pair-required" };
    await restartSyncIfActive("v1");
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
  });

  it.each([
    ["a decommission not finished", { leaving: "decommission" as const }],
    ["a lift not finished", { leaving: "lift" as const }],
    ["a member without its keys (locked)", { status: { phase: "locked" } }],
    ["a member without its keys (key bundle missing)", { status: { phase: "key-missing" } }],
  ])("%s: held until the person acts, nothing to wait for", async (_name, setup) => {
    expect.hasAssertions();
    const mark = await boot({ kind: "waiting" }, setup);
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
  });

  it.each([
    ["a decommission not finished", { leaving: "decommission" as const }],
    ["a member without its keys", { status: { phase: "locked" } }],
    ["a runtime whose workspace status went after it opened", { carries: true }],
  ])("a folder that waited, asked again: %s ends the wait", async (_name, then) => {
    expect.hasAssertions();
    const mark = await boot({ kind: "waiting" });
    expect(mark.mayWrite()).toBe(false);
    if ("leaving" in then) m.leaving = then.leaving;
    if ("status" in then) m.status = then.status;
    if ("carries" in then) (m.runtime as { workspaceRuntime: unknown }).workspaceRuntime = {};
    await restartSyncIfActive("v1");
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("none");
    expect(mark.mayWrite()).toBe(true);
  });

  it("a runtime whose workspace status went after it opened: opened anew, nothing to wait for here", async () => {
    expect.hasAssertions();
    const mark = await boot({ kind: "waiting" }, { carries: true });
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("none");
  });

  it("a store that does not answer, for a runtime carrying a workspace: asked again by itself, so it waits", async () => {
    expect.hasAssertions();
    const mark = await boot({ kind: "plain" }, { leaving: "unreadable", carries: true });
    expect(m.workers).toHaveLength(0);
    expect(mark.state()).toBe("waiting");
    expect(mark.mayWrite()).toBe(false);
  });

  it("a vault that knows nothing of its folder starts as before: it waits for its worker's cycle", async () => {
    expect.hasAssertions();
    const mark = await boot(null);
    expect(m.workers).toHaveLength(1);
    expect(mark.state()).toBe("waiting");
    const w = m.workers[0];
    w.onCycleEnd!({ started: w.onCycleStart!() });
    expect(mark.state()).toBe("fresh");
  });
});
