import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * First setup on the phone (2026-07-25): the draft lifecycle and the activation
 * hand-off. Guards the two properties that matter for data safety —
 *   1. nothing is persisted before the user confirmed the recovery backup, and
 *      an abandoned draft is unusable afterwards (keys zeroed);
 *   2. activation publishes genesis + owner policy and queues every local file,
 *      with the device runtime in the keystore.
 * Runs the REAL core crypto against core's in-memory object/state stores.
 */

const prefs = new Map<string, string>();
/** A key prefix whose removal fails (a settings store that cannot be written). */
let failRemove: string | null = null;
/** A key prefix whose writing fails. */
let failSet: string | null = null;
vi.mock("@capacitor/preferences", () => ({
  Preferences: {
    get: async ({ key }: { key: string }) => ({ value: prefs.get(key) ?? null }),
    set: async ({ key, value }: { key: string; value: string }) => { if (failSet && key.startsWith(failSet)) throw new Error("preferences unwritable"); prefs.set(key, value); },
    remove: async ({ key }: { key: string }) => { if (failRemove && key.startsWith(failRemove)) throw new Error("preferences unwritable"); prefs.delete(key); },
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => "android", isNativePlatform: () => true },
  registerPlugin: () => ({}),
}));

const secrets = new Map<string, unknown>();
/** Set by the decommission tests to play a locked keystore. */
let keystoreError: Error | null = null;
vi.mock("../platform/secureStore", () => ({
  secureCredentialStore: {
    readSecret: async (key: string) => { if (keystoreError) throw keystoreError; return secrets.get(key) ?? null; },
    writeSecret: async (key: string, value: unknown) => { if (keystoreError) throw keystoreError; secrets.set(key, value); },
    removeSecret: async (key: string) => { if (keystoreError) throw keystoreError; secrets.delete(key); },
  },
}));

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type IVaultAdapter } from "@plainva/core";
import {
  FakeWorkspaceObjectStore,
  MemoryWorkspaceStateStore,
  createPersonalWorkspaceBootstrap,
  emptyPublicationManifest,
  personalWorkspaceRuntime,
  serializePersonalWorkspaceRuntime,
  workspaceDocumentHash,
  type PersonalWorkspaceRuntime,
  type PublishedSliceConfig,
  type WorkspacePublicationRecord,
} from "@plainva/core/workspace";
import {
  activateMobileWorkspaceOwnerTransfer,
  activatePreparedMobileWorkspace,
  decommissionMobileWorkspace,
  mobileDecommissionUnfinished,
  readMobileEncryptionLift,
  loadMobileWorkspaceRuntime,
  discardPreparedMobileWorkspace,
  getMobileWorkspaceStatus,
  inviteMobileWorkspaceMember,
  loadMobilePublicationRuntime,
  lockMobileWorkspace,
  persistMobilePublicationRuntime,
  prepareMobileWorkspace,
  prepareMobileWorkspaceOwnerTransfer,
  revokeMobileWorkspaceDevice,
  revokeMobileWorkspaceMember,
  unlockMobileWorkspace,
  withdrawMobilePublication,
} from "./mobileWorkspaceSecurity";

/** Minimal adapter surface the migration sweep touches (listDir + read). */
function vaultWith(files: Record<string, string>): IVaultAdapter {
  const encoder = new TextEncoder();
  return {
    listDir: async () => Object.keys(files).map((path) => ({ path, name: path.split("/").pop()!, isDirectory: false, mtime: 1, size: files[path].length })),
    readBinaryFile: async (path: string) => encoder.encode(files[path] ?? ""),
    readTextFile: async (path: string) => files[path] ?? "",
  } as unknown as IVaultAdapter;
}

/** A publication runtime is its OWN workspace - never the vault's. */
async function publicationRuntime(): Promise<PersonalWorkspaceRuntime> {
  return personalWorkspaceRuntime(
    await createPersonalWorkspaceBootstrap({
      ownerDisplayName: "Owner", deviceDisplayName: "Pixel",
      platform: "android", minimumClientVersion: "0.5.0",
    }),
  );
}

/** The record the publisher keeps about one published slice (S4b). */
function publicationRecord(publicationId: string): WorkspacePublicationRecord {
  const config: PublishedSliceConfig = {
    publicationId, sliceId: `slice-${publicationId}`, name: "Quarterly review",
    mode: "sanitized", access: "read", provider: "webdav",
    propertyAllowlist: ["title"], privateProperties: ["salary"],
    createdAt: "2026-08-30T08:00:00.000Z",
  };
  return {
    publicationId, sliceId: config.sliceId, config,
    manifest: emptyPublicationManifest(publicationId),
    lastError: null, lastRefreshedAt: null, createdAt: config.createdAt,
  };
}

/** The plaintext queue an activation clears; the tests that do not look at it pass this one. */
const noQueue = { clearAll: async () => undefined };

describe("mobile encrypted-workspace first setup", () => {
  beforeEach(() => { prefs.clear(); secrets.clear(); });

  it("prepares a readable recovery code without persisting anything", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const groups = prepared.recoveryCode.split("-");
    expect(groups[0]).toBe("PVR1");
    expect(groups.length).toBeGreaterThan(2);
    expect(prepared.recoveryPackage.byteLength).toBeGreaterThan(0);
    expect(prepared.fingerprint).toMatch(/^[0-9a-f]{16,}$/);
    // The point of the draft: the keystore and the status stay untouched until
    // the user confirmed the backup.
    expect(secrets.size).toBe(0);
    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    discardPreparedMobileWorkspace(prepared.draftId);
  });

  it("refuses a discarded or foreign draft", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const queue = { clearAll: vi.fn(async () => undefined) };
    const activate = (vaultId: string, draftId: string) => activatePreparedMobileWorkspace({
      vaultId, draftId,
      store: new FakeWorkspaceObjectStore(),
      vault: vaultWith({ "Note.md": "# Note" }),
      state: new MemoryWorkspaceStateStore(),
      queue,
    });
    // Another vault must never activate this vault's draft.
    await expect(activate("other", prepared.draftId)).rejects.toThrow("workspace-draft-expired");
    discardPreparedMobileWorkspace(prepared.draftId);
    await expect(activate("v1", prepared.draftId)).rejects.toThrow("workspace-draft-expired");
    expect(secrets.size).toBe(0);
    // A refused activation leaves the plaintext queue as it was.
    expect(queue.clearAll).not.toHaveBeenCalled();
  });

  it("activation publishes the workspace and queues the local files", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const state = new MemoryWorkspaceStateStore();
    const progress: Array<[number, number]> = [];
    const queue = { clearAll: vi.fn(async () => undefined) };
    const result = await activatePreparedMobileWorkspace({
      vaultId: "v1",
      draftId: prepared.draftId,
      store,
      vault: vaultWith({ "Note.md": "# Note", "Inbox/Second.md": "second" }),
      state,
      queue,
      onProgress: (done, total) => progress.push([done, total]),
    });
    expect(result.total).toBe(2);
    // The plaintext queue is cleared whole once the workspace stands, as on the desktop (review B9).
    expect(queue.clearAll).toHaveBeenCalledTimes(1);
    expect(result.queued).toBe(2);
    expect(progress[progress.length - 1]).toEqual([2, 2]);
    expect(await store.get(".pvws/genesis.pvgen")).not.toBeNull();
    // The device keys live in the keystore, and the status says the workspace
    // is this device's (phase active — the sweep continues in the worker).
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    const status = await getMobileWorkspaceStatus("v1");
    expect(status?.phase).toBe("active");
    expect(status?.workspaceId).toBe(result.runtime.workspaceId);
    expect(status?.deviceName).toBe("Pixel");
    // A spent draft cannot be replayed.
    await expect(activatePreparedMobileWorkspace({ vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({}), state, queue })).rejects.toThrow("workspace-draft-expired");
  });
});

/**
 * Decommission on the phone (S9, C14).
 *
 * The three properties below are the ones a mis-step here would cost, and each
 * has a red counter-check that fails if the ordering in
 * `decommissionMobileWorkspace` is undone:
 *   1. it never reaches the network — the cloud copy is deliberately left
 *      alone, so a phone with no signal can still stop being a workspace;
 *   2. a locked keystore REFUSES with everything still in place, rather than
 *      tearing down the state around a device key it cannot remove;
 *   3. the sync worker is stopped and drained BEFORE the first thing is
 *      cleared — a cycle mid-flight writes into the state being cleared.
 */
describe("mobile encrypted-workspace decommission", () => {
  beforeEach(() => { prefs.clear(); secrets.clear(); keystoreError = null; failRemove = null; failSet = null; });
  // The app's settings, where the folder's departure is noted: a decommission that cannot note it is unfinished
  // (review B2, round 11, H-7), so every test here has a store.
  let platformBefore: unknown;
  beforeEach(async () => {
    const { getPlatformServices, setPlatformServices } = await import("@plainva/ui");
    try { platformBefore = getPlatformServices(); } catch { platformBefore = undefined; }
    const settings = new Map<string, unknown>();
    setPlatformServices({ ...(platformBefore as object), loadSettings: async () => ({
      keys: async () => [...settings.keys()], get: async (key: string) => settings.get(key) ?? null,
      set: async (key: string, value: unknown) => { settings.set(key, value); }, delete: async (key: string) => settings.delete(key), save: async () => {},
    }) } as Parameters<typeof setPlatformServices>[0]);
  });
  afterEach(async () => {
    const { setPlatformServices } = await import("@plainva/ui");
    if (platformBefore) setPlatformServices(platformBefore as Parameters<typeof setPlatformServices>[0]);
  });

  /** A joined workspace as it looks on disk: status, device key, state rows. */
  async function joined(): Promise<MemoryWorkspaceStateStore> {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const state = new MemoryWorkspaceStateStore();
    await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId,
      store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state,
    });
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    // The meta is what a later re-enable trips over ("belongs to another
    // workspace"), so it is what the teardown has to remove.
    expect(await state.loadMeta()).not.toBeNull();
    return state;
  }

  /*
   * Review B2, rounds 8 and 9: nothing lifts an encryption or ends a
   * workspace unless the person asks for it at that moment. That a
   * decommission passed its gate and stopped is a fact the decommission
   * writes itself (`leavingKey`); it is only shown, never acted on, read only
   * where the status is gone, and taken away by every status written
   * afterwards. Leftovers without it — a device key a reinstall kept, a setup
   * that stopped between the key and the status — behave as on `main`.
   */
  const stopsAfterTheGate = (state: MemoryWorkspaceStateStore) =>
    Object.assign(Object.create(state) as MemoryWorkspaceStateStore, { clearWorkspaceState: async () => { throw new Error("the database is closed"); } });

  it("Q1: a lift whose first teardown step fails leaves the workspace whole, and nothing shows a row", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    failRemove = "workspace_status_mobile_";
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime, intent: "lift" })).rejects.toThrow("preferences unwritable");
    failRemove = null;
    // "Lifting failed" is true: the status, the device key and the state are all there.
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    expect(await state.loadMeta()).not.toBeNull();
    // With the status there, the fact of the gate has no effect: a workspace, as it is.
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("P1: a setup that stops between the device key and the status is no decommission — no row, as on main", async () => {
    expect.hasAssertions();
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    failSet = "workspace_status_mobile_";
    const queue = { clearAll: vi.fn(async () => undefined) };
    await activatePreparedMobileWorkspace({ queue, vaultId: "v1", draftId: prepared.draftId, store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state: new MemoryWorkspaceStateStore() }).catch(() => undefined);
    failSet = null;
    // A setup that did not stand keeps the plaintext queue: its pending work is not lost (review B9).
    expect(queue.clearAll).not.toHaveBeenCalled();
    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    // THE DEFECT (round 9): read from the leftovers, a device with a good key was told a decommission did not finish.
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("P2: a device key a reinstall kept (the iOS keychain, the vault always called `local`) is no decommission — no row, as on main", async () => {
    expect.hasAssertions();
    secrets.set("workspace_runtime_mobile_local", { leftover: true });
    expect(await getMobileWorkspaceStatus("local")).toBeNull();
    expect(await mobileDecommissionUnfinished("local")).toBeNull();
  });

  it("a decommission that passed its gate and stopped is shown, and pressed again it asks again and goes on — never \"not a workspace\"", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {} })).rejects.toThrow("the database is closed");
    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    expect(await mobileDecommissionUnfinished("v1"), "the Security area says so").toBe("decommission");
    // Pressed again (the Security area asks for the vault's name first): it goes on from what is left.
    await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {} });
    expect(await state.loadMeta()).toBeNull();
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("a lift that passed its gate and stopped says it was a lift", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {}, runtime, intent: "lift" })).rejects.toThrow();
    expect(await mobileDecommissionUnfinished("v1")).toBe("lift");
  });

  it("stopped after the state was cleared and before the departure was noted: still shown, and pressed again it notes the departure", async () => {
    expect.hasAssertions();
    const settings = new Map<string, unknown>();
    const { getPlatformServices, setPlatformServices } = await import("@plainva/ui");
    let previous: ReturnType<typeof getPlatformServices> | undefined;
    try { previous = getPlatformServices(); } catch { previous = undefined; }
    setPlatformServices({ ...previous, loadSettings: async () => ({
      keys: async () => [...settings.keys()], get: async (key: string) => settings.get(key) ?? null,
      set: async (key: string, value: unknown) => { settings.set(key, value); }, delete: async (key: string) => settings.delete(key), save: async () => {},
    }) } as Parameters<typeof setPlatformServices>[0]);
    try {
      // What such a run leaves: the fact of the gate, and nothing else of the workspace.
      prefs.set("workspace_leaving_mobile_v1", "decommission");
      expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
      await decommissionMobileWorkspace({ vaultId: "v1", state: new MemoryWorkspaceStateStore(), stopSync: async () => {} });
      // Without a runtime nobody can tell whether other devices still use it: the folder stays theirs (R8).
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ v: 2, state: "left", peers: "unknown" });
      expect(await mobileDecommissionUnfinished("v1")).toBeNull();
      // What "then you decide what happens to its folder" leads to: the sync's gate says `leftUnknownPeers`, and the
      // Security area offers "Sync as a normal folder" (`encryptedRemoteDismissable`).
      const { encryptedRemoteDismissable, encryptedRemoteSettingsPorts, heldFolderMessageKey } = await import("@plainva/ui");
      const store = { get: async <T,>(key: string) => (settings.get(key) ?? null) as T, set: async (key: string, value: unknown) => { settings.set(key, value); }, delete: async (key: string) => settings.delete(key), save: async () => {} };
      expect(await encryptedRemoteDismissable(encryptedRemoteSettingsPorts(store, "v1"))).toBe(true);
      expect(heldFolderMessageKey({ kind: "left", peers: "unknown" })).toBe("workspaceSecurity.leftUnknownPeers");
    } finally { if (previous) setPlatformServices(previous); }
  });

  it("Q2: a workspace set up again after one that stopped midway is a workspace — the old fact shows nothing and touches nothing", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {} })).rejects.toThrow();
    const fresh = new MemoryWorkspaceStateStore();
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    await activatePreparedMobileWorkspace({ queue: noQueue, vaultId: "v1", draftId: prepared.draftId, store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state: fresh });
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    expect(await fresh.loadMeta()).not.toBeNull();
    expect(prefs.has("workspace_leaving_mobile_v1"), "the new status took the old fact away").toBe(false);
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("an open finishes nothing: it asks only the status and the runtime of the workspace", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {} })).rejects.toThrow();
    const before = { prefs: [...prefs.entries()], secrets: [...secrets.keys()], meta: await state.loadMeta() };
    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    expect(await loadMobileWorkspaceRuntime("v1")).toBeNull();
    expect({ prefs: [...prefs.entries()], secrets: [...secrets.keys()], meta: await state.loadMeta() }).toEqual(before);
    expect(await readMobileEncryptionLift("v1")).toBeNull();
    const boot = readFileSync(resolve("src/services/vaultService.ts"), "utf8");
    // Besides the two reads, the open cuts what a parse failure quoted out of
    // the stored status, where it lies (B1 of geheimnis-im-parse-fehler-nachzug-2);
    // that writes no step of a decommission.
    expect(boot).toContain('const { getMobileWorkspaceStatus, loadMobileWorkspaceRuntime, scrubMobileWorkspaceStatus } = await loadPart(() => import("./mobileWorkspaceSecurity"));');
    expect(boot).not.toMatch(/(?:finish|begun|end)MobileDecommission|decommissionMobileWorkspace\(|mobileDecommissionUnfinished\(/);
  });

  it("a decommission whose sync did not stop has begun nothing: the step did not run, and nothing is shown", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => { throw new Error("not run"); } })).rejects.toThrow("not run");
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(prefs.has("workspace_leaving_mobile_v1")).toBe(false);
  });

  /* Review B2, round 10: the cells the probes W1–W3 found, and H4. */
  /** The app's settings for `body`; `refuses` plays a store that will not take a write (it throws, or keeps nothing). */
  const withSettings = async (body: (settings: Map<string, unknown>) => Promise<void>, refuses?: "throws" | "keeps nothing") => {
    const settings = new Map<string, unknown>();
    const { getPlatformServices, setPlatformServices } = await import("@plainva/ui");
    let previous: ReturnType<typeof getPlatformServices> | undefined;
    try { previous = getPlatformServices(); } catch { previous = undefined; }
    setPlatformServices({ ...previous, loadSettings: async () => ({
      keys: async () => [...settings.keys()], get: async (key: string) => settings.get(key) ?? null,
      set: async (key: string, value: unknown) => {
        if (refuses === "throws") throw new Error("settings unwritable");
        if (!refuses) settings.set(key, value);
      },
      delete: async (key: string) => settings.delete(key), save: async () => {},
    }) } as Parameters<typeof setPlatformServices>[0]);
    try { await body(settings); } finally { if (previous) setPlatformServices(previous); }
  };

  it("W1: the keychain fails past the gate — the fact stands, so the step opens the vault anew and its sync stays held", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    const error = await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => { keystoreError = new Error("keychain locked"); }, runtime }).then(() => null, (e: Error) => e.message);
    keystoreError = null;
    expect(error).toBe("keychain locked");
    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    // What the step asks after it (`leaveWorkspaceStep`, `afterFailure`) and the sync's gate ask first (`holdForEncryptedRemote`).
    expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
  });

  it("W2a: the gate fails at the status — the workspace is whole, and the fact under it shows nothing", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    failRemove = "workspace_status_mobile_";
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime })).rejects.toThrow();
    failRemove = null;
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("W2b (MG2): only the fact's removal fails — pressed again without a runtime, the only device's \"released\" stays", async () => {
    expect.hasAssertions();
    await withSettings(async (settings) => {
      const state = await joined();
      const runtime = await loadMobileWorkspaceRuntime("v1");
      failRemove = "workspace_leaving_mobile_";
      await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime })).rejects.toThrow();
      failRemove = null;
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ state: "released" });
      expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
      // Pressed again after the vault opened anew (no runtime): nothing left to remove, the departure kept, the fact gone.
      await decommissionMobileWorkspace({ vaultId: "v1", state: new MemoryWorkspaceStateStore(), stopSync: async () => {} });
      // THE DEFECT (MG2): "unknown" wrote "left" over the release of the workspace's only device.
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ state: "released" });
      expect(await mobileDecommissionUnfinished("v1")).toBeNull();
    });
  });

  it("H-7: a departure that cannot be noted leaves the decommission unfinished — the fact stays, and pressing again notes it", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    const { getPlatformServices, setPlatformServices } = await import("@plainva/ui");
    let previous: ReturnType<typeof getPlatformServices> | undefined;
    try { previous = getPlatformServices(); } catch { previous = undefined; }
    setPlatformServices({ ...previous, loadSettings: async () => { throw new Error("settings unreachable"); } } as Parameters<typeof setPlatformServices>[0]);
    try {
      // THE DEFECT (H-7): the failure was swallowed, the fact taken away — "joined" stayed, and no row said anything.
      await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime })).rejects.toThrow("settings unreachable");
    } finally { if (previous) setPlatformServices(previous); }
    expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
    await withSettings(async (settings) => {
      await decommissionMobileWorkspace({ vaultId: "v1", state: new MemoryWorkspaceStateStore(), stopSync: async () => {} });
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ state: "left", peers: "unknown" });
      expect(await mobileDecommissionUnfinished("v1")).toBeNull();
    });
  });

  for (const refuses of ["throws", "keeps nothing"] as const) {
    it(`MG-2: a store that will not take the departure (${refuses}) leaves the decommission unfinished — the fact stays, without "noted"`, async () => {
      expect.hasAssertions();
      await withSettings(async (settings) => {
        const state = await joined();
        const runtime = await loadMobileWorkspaceRuntime("v1");
        // An older note of another kind stays there: it is no departure of this decommission (`encryptedRemoteDepartureNoted`).
        settings.set("encryptedRemote_v1", { v: 2, state: "left", peers: "others" });
        // THE DEFECT (MG-2): the shared mark swallowed the refused write, and the fact took "+departed" and went away.
        await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime })).rejects.toThrow("the folder's departure could not be noted");
        expect(prefs.get("workspace_leaving_mobile_v1")).toBe("decommission");
        expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
        expect(settings.get("encryptedRemote_v1")).toEqual({ v: 2, state: "left", peers: "others" });
      }, refuses);
      // Pressed again where the store takes it: the departure is noted (no runtime now: "left", "unknown"), the fact gone.
      await withSettings(async (settings) => {
        await decommissionMobileWorkspace({ vaultId: "v1", state: new MemoryWorkspaceStateStore(), stopSync: async () => {} });
        expect(settings.get("encryptedRemote_v1")).toMatchObject({ state: "left", peers: "unknown" });
        expect(await mobileDecommissionUnfinished("v1")).toBeNull();
      });
    });
  }

  it("MG-2: where the store takes the departure, the only device's release is read back and the decommission finishes", async () => {
    expect.hasAssertions();
    await withSettings(async (settings) => {
      const state = await joined();
      const runtime = await loadMobileWorkspaceRuntime("v1");
      await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime });
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ state: "released" });
      expect(prefs.has("workspace_leaving_mobile_v1")).toBe(false);
    });
  });

  it("Z4: the gate is told only once its fact is written — where writing it fails, nothing is retired and the workspace stays whole", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    let told = 0;
    failSet = "workspace_leaving_mobile_";
    try {
      await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime, passedGate: () => { told += 1; } })).rejects.toThrow("preferences unwritable");
    } finally { failSet = null; }
    // THE DEFECT (Z4): told first, a whole workspace would be retired and opened anew for a fact never written.
    expect(told).toBe(0);
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(prefs.has("workspace_leaving_mobile_v1")).toBe(false);
  });

  it("Z10: a lift that noted its departure (\"lift+departed\") and stopped is still a lift — its row says so", async () => {
    expect.hasAssertions();
    await withSettings(async () => {
      const state = await joined();
      const runtime = await loadMobileWorkspaceRuntime("v1");
      failRemove = "workspace_leaving_mobile_";
      await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime, intent: "lift" })).rejects.toThrow();
      failRemove = null;
      expect(prefs.get("workspace_leaving_mobile_v1")).toBe("lift+departed");
      // THE DEFECT (Z10): read as a decommission, the row said the wrong text.
      expect(await mobileDecommissionUnfinished("v1")).toBe("lift");
    });
  });

  it("H-3 (X9): a new setup whose removal of an old fact fails writes no key — the old row never takes a new key along", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {} })).rejects.toThrow();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(false);
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    failRemove = "workspace_leaving_mobile_";
    await activatePreparedMobileWorkspace({ queue: noQueue, vaultId: "v1", draftId: prepared.draftId, store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state: new MemoryWorkspaceStateStore() }).catch(() => undefined);
    failRemove = null;
    // The fact goes before the key: where it cannot go, no key is written under the old row.
    expect(secrets.has("workspace_runtime_mobile_v1") && (await mobileDecommissionUnfinished("v1")) !== null).toBe(false);
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(false);
  });

  it("W3: a fact dormant under a whole workspace is taken away by the next status written (a lock)", async () => {
    expect.hasAssertions();
    const state = await joined();
    const runtime = await loadMobileWorkspaceRuntime("v1");
    failRemove = "workspace_status_mobile_";
    await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {}, runtime, intent: "lift" }).catch(() => undefined);
    failRemove = null;
    expect(prefs.get("workspace_leaving_mobile_v1")).toBe("lift");
    await lockMobileWorkspace("v1");
    expect(prefs.has("workspace_leaving_mobile_v1")).toBe(false);
  });

  it("H4: an old fact, then a new setup that stops between its key and its status — the fact went before the key, nothing offers to take it", async () => {
    expect.hasAssertions();
    const state = await joined();
    await expect(decommissionMobileWorkspace({ vaultId: "v1", state: stopsAfterTheGate(state), stopSync: async () => {} })).rejects.toThrow();
    expect(await mobileDecommissionUnfinished("v1")).toBe("decommission");
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    failSet = "workspace_status_mobile_";
    await activatePreparedMobileWorkspace({ queue: noQueue, vaultId: "v1", draftId: prepared.draftId, store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state: new MemoryWorkspaceStateStore() }).catch(() => undefined);
    failSet = null;
    expect(secrets.has("workspace_runtime_mobile_v1"), "the new setup's key").toBe(true);
    // THE DEFECT (H4): the old fact stood over the new half setup, and its button took the new key along.
    expect(await mobileDecommissionUnfinished("v1")).toBeNull();
  });

  it("stops being a workspace without touching the network", async () => {
    const state = await joined();
    // Any remote call would go through fetch; nothing here may need it.
    const realFetch = globalThis.fetch;
    globalThis.fetch = (() => { throw new Error("decommission must not reach the network"); }) as typeof fetch;
    try {
      await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {} });
    } finally { globalThis.fetch = realFetch; }

    expect(await getMobileWorkspaceStatus("v1")).toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(false);
    expect(await state.loadMeta()).toBeNull();
  });

  it("records what the folder is afterwards: released only for the only device, left otherwise (R8)", async () => {
    const state = await joined();
    const settings = new Map<string, unknown>();
    const { getPlatformServices, setPlatformServices } = await import("@plainva/ui");
    let previous: ReturnType<typeof getPlatformServices> | undefined;
    try { previous = getPlatformServices(); } catch { previous = undefined; }
    setPlatformServices({ ...previous, loadSettings: async () => ({
      keys: async () => [...settings.keys()], get: async (key: string) => settings.get(key) ?? null,
      set: async (key: string, value: unknown) => { settings.set(key, value); }, delete: async (key: string) => settings.delete(key), save: async () => {},
    }) } as Parameters<typeof setPlatformServices>[0]);
    try {
      // Without the runtime nobody can tell whether other devices still use it: the folder stays theirs.
      await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {} });
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ v: 2, state: "left" });
      // The workspace's only device and member ends it: released for exactly that workspace.
      const again = await joined();
      const runtime = await loadMobileWorkspaceRuntime("v1");
      await decommissionMobileWorkspace({ vaultId: "v1", state: again, stopSync: async () => {}, runtime });
      expect(settings.get("encryptedRemote_v1")).toMatchObject({ v: 2, state: "released", workspace: expect.any(String) });
    } finally { if (previous) setPlatformServices(previous); }
  });

  it("refuses on a locked keystore and leaves everything in place", async () => {
    const state = await joined();
    keystoreError = new Error("keystore locked");
    let stopped = false;

    await expect(decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => { stopped = true; } }))
      .rejects.toThrow("keystore locked");

    // Nothing moved — not even the sync worker: the refusal comes first.
    expect(stopped).toBe(false);
    keystoreError = null;
    expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
    expect(secrets.has("workspace_runtime_mobile_v1")).toBe(true);
    expect(await state.loadMeta()).not.toBeNull();
  });

  /**
   * The row is only offered where a workspace exists, but the service is the
   * thing that must hold: a vault that is not a workspace HERE has nothing to
   * tear down, and saying so beats clearing state that belongs to someone else.
   */
  it("refuses a vault that is not a workspace on this device", async () => {
    const state = new MemoryWorkspaceStateStore();
    let stopped = false;
    await expect(decommissionMobileWorkspace({ vaultId: "never-joined", state, stopSync: async () => { stopped = true; } }))
      .rejects.toThrow("not an encrypted workspace");
    expect(stopped).toBe(false);
  });

  it("drains the sync worker before the first thing is cleared", async () => {
    const state = await joined();
    const order: string[] = [];
    // The state store records when it is cleared; the stop records when it ran.
    const watched = new Proxy(state, {
      get(target, prop, receiver) {
        if (prop === "clearWorkspaceState") return async () => { order.push("clear"); await target.clearWorkspaceState(); };
        return Reflect.get(target, prop, receiver) as unknown;
      },
    });

    await decommissionMobileWorkspace({
      vaultId: "v1", state: watched,
      stopSync: async () => {
        order.push("stop");
        // Whatever is still on disk when the worker stops is what the teardown
        // may find — the status must still be here, or a cycle could have run
        // against a half-cleared vault.
        expect(await getMobileWorkspaceStatus("v1")).not.toBeNull();
      },
    });

    expect(order).toEqual(["stop", "clear"]);
  });

  /**
   * A publication carries its own keys, and the keystore cannot be listed. So
   * the ids have to be read while the state table still exists - after
   * `clearWorkspaceState` the slots are unreachable and their keys would
   * outlive the workspace they belong to. Same shape as the vault-forget sweep
   * of 2026-08-19, and the reason the read sits before the clear.
   */
  it("takes the publication keys down with the workspace", async () => {
    const state = await joined();
    await state.savePublication(publicationRecord("pub-a"));
    await state.savePublication(publicationRecord("pub-b"));
    await persistMobilePublicationRuntime("v1", "pub-a", await publicationRuntime());
    await persistMobilePublicationRuntime("v1", "pub-b", await publicationRuntime());
    expect(secrets.has("workspace_pub_mobile_v1_pub-a")).toBe(true);
    expect(secrets.has("workspace_pub_mobile_v1_pub-b")).toBe(true);

    await decommissionMobileWorkspace({ vaultId: "v1", state, stopSync: async () => {} });

    expect(secrets.has("workspace_pub_mobile_v1_pub-a")).toBe(false);
    expect(secrets.has("workspace_pub_mobile_v1_pub-b")).toBe(false);
    expect(await loadMobilePublicationRuntime("v1", "pub-a")).toBeNull();
  });
});

/**
 * Handing the workspace to someone else (S10, C14).
 *
 * The property is an ORDER, not a call: ownership and the recovery set move
 * together, and the replacement package has to exist and be readable before
 * this device stops being owner. A transfer that publishes the policy first
 * would leave a workspace nobody can recover once the new owner loses their
 * devices — which is the failure this test exists to make loud.
 */
describe("mobile encrypted-workspace owner transfer", () => {
  beforeEach(() => { prefs.clear(); secrets.clear(); keystoreError = null; });

  it("prepares a working replacement recovery set and publishes nothing yet", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const state = new MemoryWorkspaceStateStore();
    const { runtime } = await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({ "Note.md": "hello" }), state,
    });
    const owner = runtime.ownerMemberId;
    const target = await inviteMobileWorkspaceMember({ vaultId: "v1", store, runtime, displayName: "Ada", role: "Admin" });

    const transfer = await prepareMobileWorkspaceOwnerTransfer({
      store, runtime, targetMemberId: target,
      bytes: prepared.recoveryPackage, code: prepared.recoveryCode,
    });
    // Until activation this device still owns the workspace…
    expect(runtime.ownerMemberId).toBe(owner);
    // …and the replacement set is real, not a placeholder.
    expect(transfer.recoveryCode).not.toBe(prepared.recoveryCode);
    expect(transfer.bytes.byteLength).toBeGreaterThan(0);

    await activateMobileWorkspaceOwnerTransfer({ vaultId: "v1", store, runtime, activation: transfer.activation });
    expect(runtime.ownerMemberId).toBe(target);
    // The switch survives a restart: the keystore carries the new owner.
    const stored = secrets.get("workspace_runtime_mobile_v1") as { ownerMemberId?: string } | undefined;
    expect(stored?.ownerMemberId).toBe(target);
  });

  it("refuses a target that cannot own the workspace", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const { runtime } = await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({}), state: new MemoryWorkspaceStateStore(),
    });
    const owner = runtime.ownerMemberId;
    const attempt = (targetMemberId: string) => prepareMobileWorkspaceOwnerTransfer({
      store, runtime, targetMemberId, bytes: prepared.recoveryPackage, code: prepared.recoveryCode,
    });
    // Someone who is not a member, and the current owner: both are refused
    // BEFORE anything is built, so a mis-picked row cannot half-transfer.
    await expect(attempt("not-a-member")).rejects.toThrow();
    await expect(attempt(owner)).rejects.toThrow();
    expect(runtime.ownerMemberId).toBe(owner);
  });

  /**
   * The phone is the device most likely to lose its connection mid-action, so
   * "the upload failed" has to be a refusal and not a half state.
   */
  it("stays the owner when the new policy cannot be published", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const { runtime } = await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({}), state: new MemoryWorkspaceStateStore(),
    });
    const owner = runtime.ownerMemberId;
    const target = await inviteMobileWorkspaceMember({ vaultId: "v1", store, runtime, displayName: "Ada", role: "Admin" });
    const transfer = await prepareMobileWorkspaceOwnerTransfer({
      store, runtime, targetMemberId: target, bytes: prepared.recoveryPackage, code: prepared.recoveryCode,
    });

    // The anchor goes up first and the policy second; kill the second one.
    let uploads = 0;
    const offline = new Proxy(store, {
      get(t, p, r) {
        if (p === "putImmutable") return async (...args: unknown[]) => {
          if (++uploads > 1) throw new Error("network unreachable");
          return (t.putImmutable as (...a: unknown[]) => Promise<unknown>)(...args);
        };
        return Reflect.get(t, p, r) as unknown;
      },
    });

    await expect(activateMobileWorkspaceOwnerTransfer({ vaultId: "v1", store: offline, runtime, activation: transfer.activation }))
      .rejects.toThrow("network unreachable");

    // Still ours — in memory and on disk. Retrying the whole activation is
    // what the caller does; a half-transferred workspace is what it must not.
    expect(runtime.ownerMemberId).toBe(owner);
    const stored = secrets.get("workspace_runtime_mobile_v1") as { ownerMemberId?: string } | undefined;
    expect(stored?.ownerMemberId).toBe(owner);
  });

  /**
   * The deliberate consequence of putting the local copy LAST: if the keystore
   * refuses at the very end, the workspace HAS a new owner (that is published
   * and true for everyone) and only this device is out of date. Stale is
   * recoverable — it re-reads the policy; ownerless is not, which is what the
   * reverse order would risk.
   */
  it("leaves a stale device rather than an ownerless workspace when the keystore locks", async () => {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const { runtime } = await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({}), state: new MemoryWorkspaceStateStore(),
    });
    const target = await inviteMobileWorkspaceMember({ vaultId: "v1", store, runtime, displayName: "Ada", role: "Admin" });
    const transfer = await prepareMobileWorkspaceOwnerTransfer({
      store, runtime, targetMemberId: target, bytes: prepared.recoveryPackage, code: prepared.recoveryCode,
    });

    keystoreError = new Error("keystore locked");
    await expect(activateMobileWorkspaceOwnerTransfer({ vaultId: "v1", store, runtime, activation: transfer.activation }))
      .rejects.toThrow("keystore locked");
    keystoreError = null;

    // The handover IS published — the exact policy document sits in the store,
    // addressed by its own hash. Everyone else reads the new owner; only this
    // device's copy stayed behind, and that is the recoverable half.
    const hash = workspaceDocumentHash(transfer.activation.update.policy);
    const policies = await store.list(".pvws/policies/");
    expect(policies.items.some((item) => item.key.endsWith(`${hash}.pvpol`))).toBe(true);
    expect(transfer.activation.ownerMemberId).toBe(target);
  });
});

/**
 * Taking access away again (S11, C14).
 *
 * Two steps that are deliberately not one: the revoking policy is committed
 * first and the rewrite is queued second. The test that matters is what
 * happens when the second step fails — the revocation has to stand anyway,
 * because a device that keeps its keys because a long rewrite broke is the
 * failure this ordering exists to prevent.
 */
describe("mobile encrypted-workspace revocation", () => {
  beforeEach(() => { prefs.clear(); secrets.clear(); keystoreError = null; });

  async function workspace() {
    const prepared = await prepareMobileWorkspace({ vaultId: "v1", ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    const store = new FakeWorkspaceObjectStore();
    const state = new MemoryWorkspaceStateStore();
    const { runtime } = await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId: "v1", draftId: prepared.draftId, store, vault: vaultWith({ "Note.md": "hello" }), state,
    });
    return { store, state, runtime };
  }

  it("never lets this device revoke itself", async () => {
    const { store, state, runtime } = await workspace();
    await expect(revokeMobileWorkspaceDevice({
      vaultId: "v1", store, runtime, state,
      deviceId: runtime.device.publicIdentity.deviceId, reason: "test", mode: "future",
    })).rejects.toThrow("workspace-cannot-revoke-current-device");
    await expect(revokeMobileWorkspaceMember({
      vaultId: "v1", store, runtime, state,
      memberId: runtime.memberId, reason: "test", mode: "future",
    })).rejects.toThrow("workspace-cannot-revoke-current-member");
    // Refused before anything moved: this device is still active in the policy.
    const self = runtime.policy.payload.devices.find((d) => d.deviceId === runtime.device.publicIdentity.deviceId);
    expect(self?.state).toBe("active");
  });

  /**
   * The mirror of the test below. There the SECOND step fails and the
   * revocation must stand; here the FIRST one fails and nothing may have
   * happened — no local policy change, no rewrite queued for a device that
   * still has its keys. Together the two pin the order from both ends.
   */
  it("leaves the member active when the new policy cannot be published", async () => {
    const { store, state, runtime } = await workspace();
    const target = await inviteMobileWorkspaceMember({ vaultId: "v1", store, runtime, displayName: "Ada", role: "Editor" });
    const offline = new Proxy(store, {
      get(t, p, r) {
        if (p === "putImmutable") return async () => { throw new Error("network unreachable"); };
        return Reflect.get(t, p, r) as unknown;
      },
    });

    await expect(revokeMobileWorkspaceMember({
      vaultId: "v1", store: offline, runtime, state, memberId: target, reason: "test", mode: "full",
    })).rejects.toThrow("network unreachable");

    // Still a member — and no rewrite was queued for keys nobody lost.
    expect(runtime.policy.payload.members.find((m) => m.memberId === target)?.state).toBe("active");
    expect((await state.loadMeta())?.rekeyJob ?? null).toBeNull();
  });

  it("keeps the revocation even when queueing the rewrite fails", async () => {
    const { store, state, runtime } = await workspace();
    const target = await inviteMobileWorkspaceMember({ vaultId: "v1", store, runtime, displayName: "Ada", role: "Editor" });
    // The rewrite is queued through the state store; make that step fail.
    const broken = new Proxy(state, {
      get(t, p, r) {
        if (p === "saveMeta") return async () => { throw new Error("state write failed"); };
        return Reflect.get(t, p, r) as unknown;
      },
    });
    await expect(revokeMobileWorkspaceMember({
      vaultId: "v1", store, runtime, state: broken, memberId: target, reason: "test", mode: "full",
    })).rejects.toThrow("state write failed");
    // …and the member is revoked regardless, which is the whole point of the
    // order. A retry only has to redo the rewrite.
    const member = runtime.policy.payload.members.find((m) => m.memberId === target);
    expect(member?.state).not.toBe("active");
  });
});

/**
 * ONE SLOT PER PUBLICATION on the phone (stage B, S4b shells).
 *
 * The desktop twin lives in `publicationKeychain.test.ts`; the shape differs
 * because the platform does — Android Keystore and the iOS Keychain seal
 * natively, so there is no passphrase branch to refuse. What must hold is the
 * same: the slot name misses across vaults by construction (the keystore
 * cannot be enumerated afterwards to find a collision that already happened),
 * and locking the vault locks its publications AND drops the cached copy — the
 * publisher's bundle is the admin half, strictly more than any recipient may do.
 *
 * Mobile drops where desktop zeroes, and that is the platform speaking, not an
 * oversight: the desktop wipe is safe because every caller stops the sync
 * worker first, and mobile's lock (SecurityAreaScreen) deliberately does not —
 * zeroing key objects a running worker still signs with would corrupt what it
 * is in the middle of writing. Same guarantee for the user, different depth,
 * exactly as the vault runtime has always handled it.
 */
describe("mobile publication runtimes in the keystore", () => {
  beforeEach(async () => {
    prefs.clear(); secrets.clear(); keystoreError = null;
    await lockMobileWorkspace("v1"); await lockMobileWorkspace("v2");
  });

  /** Puts a vault runtime in place so the vault counts as set up and unlocked. */
  async function openVault(vaultId: string): Promise<void> {
    const prepared = await prepareMobileWorkspace({ vaultId, ownerDisplayName: "Marco", deviceDisplayName: "Pixel" });
    await activatePreparedMobileWorkspace({
      queue: noQueue,
      vaultId, draftId: prepared.draftId,
      store: new FakeWorkspaceObjectStore(), vault: vaultWith({ "Note.md": "hello" }), state: new MemoryWorkspaceStateStore(),
    });
  }

  it("round-trips a publication runtime and reports an unknown one as null", async () => {
    await openVault("v1");
    const runtime = await publicationRuntime();
    await persistMobilePublicationRuntime("v1", "pub-a", runtime);

    const read = await loadMobilePublicationRuntime("v1", "pub-a");
    expect(read?.memberId).toBe(runtime.memberId);
    expect(await loadMobilePublicationRuntime("v1", "pub-unknown")).toBeNull();
  });

  it("keys the slot by vault AND publication", async () => {
    await openVault("v1");
    await openVault("v2");
    await persistMobilePublicationRuntime("v1", "pub-a", await publicationRuntime());
    await persistMobilePublicationRuntime("v2", "pub-a", await publicationRuntime());

    // Same publication id, two vaults: two slots, never one shared bundle.
    expect(secrets.has("workspace_pub_mobile_v1_pub-a")).toBe(true);
    expect(secrets.has("workspace_pub_mobile_v2_pub-a")).toBe(true);
    const one = await loadMobilePublicationRuntime("v1", "pub-a");
    const two = await loadMobilePublicationRuntime("v2", "pub-a");
    expect(one?.memberId).not.toBe(two?.memberId);
  });

  it("locks its publications with the vault and forgets the cached copy", async () => {
    await openVault("v1");
    const before = await publicationRuntime();
    await persistMobilePublicationRuntime("v1", "pub-a", before);
    expect((await loadMobilePublicationRuntime("v1", "pub-a"))?.memberId).toBe(before.memberId);

    await lockMobileWorkspace("v1");
    expect(await loadMobilePublicationRuntime("v1", "pub-a")).toBeNull();

    // The lock also drops the in-memory copy, which is what the read guard
    // alone cannot give: something else re-persists the slot while the vault is
    // closed, and after unlocking we must serve THAT, not the stale cache.
    const after = await publicationRuntime();
    secrets.set("workspace_pub_mobile_v1_pub-a", serializePersonalWorkspaceRuntime(after));
    await unlockMobileWorkspace("v1");
    expect((await loadMobilePublicationRuntime("v1", "pub-a"))?.memberId).toBe(after.memberId);
  });
});

/**
 * Withdrawing a publication from the phone (M5).
 *
 * The property under test is not "it deletes the row" — it is that a run which
 * does NOT get through leaves the publication alive and finishable. The
 * object store is put-only and the recipients' keys stop working only once the
 * epoch moves, so a withdraw that reported success over a half-retracted folder
 * would be the one lie this surface cannot afford.
 *
 * Ordering mirrors the desktop's `removePublication`: tombstones need the
 * publication runtime, so the key slot is cleared LAST and the state row only
 * after the tombstones landed.
 */
describe("mobile publication withdrawal", () => {
  beforeEach(() => { prefs.clear(); secrets.clear(); keystoreError = null; });

  /** 16-byte lowercase hex, distinct per seed. */
  function hexId(seed: number): string {
    return seed.toString(16).padStart(2, "0").repeat(16);
  }

  /** A publication that actually holds something, so teardown has work to plan. */
  function carrying(publicationId: string, paths: readonly string[]): WorkspacePublicationRecord {
    const base = publicationRecord(publicationId);
    return {
      ...base,
      manifest: {
        ...emptyPublicationManifest(publicationId),
        // Ids are 16-byte lowercase hex by protocol - a retraction names the
        // published revision as its parent, so placeholders would be rejected
        // before the store ever sees the write.
        objects: paths.map((path, i) => ({
          sourceObjectId: hexId(0xa0 + i),
          path,
          sourceRevisionId: hexId(0xb0 + i),
          publishedRevisionId: hexId(0xc0 + i),
        })),
      },
    };
  }

  it("retracts every object, then forgets the publication and its key", async () => {
    const state = new MemoryWorkspaceStateStore();
    const store = new FakeWorkspaceObjectStore();
    const runtime = await publicationRuntime();
    await state.savePublication(carrying("pub-a", ["Notes/One.md", "Notes/Two.md"]));
    await persistMobilePublicationRuntime("v1", "pub-a", await publicationRuntime());

    const result = await withdrawMobilePublication({
      vaultId: "v1", store, state, runtime, publicationId: "pub-a",
    });

    expect(result).toEqual({ retracted: 2, error: null });
    expect(await state.getPublication("pub-a")).toBeNull();
    expect(secrets.has("workspace_pub_mobile_v1_pub-a")).toBe(false);
  });

  /**
   * The resumable half. A provider outage mid-teardown is normal; what must not
   * happen is that the row and the key disappear around objects still standing
   * in the publication, because then nothing on this device could ever finish
   * the retraction.
   */
  it("keeps the publication and its key when a retraction cannot be written", async () => {
    const state = new MemoryWorkspaceStateStore();
    const store = new FakeWorkspaceObjectStore();
    const runtime = await publicationRuntime();
    await state.savePublication(carrying("pub-a", ["Notes/One.md", "Notes/Two.md"]));
    await persistMobilePublicationRuntime("v1", "pub-a", await publicationRuntime());

    // A retraction is exactly one write - it seals no frame, only the operation
    // that tells a syncing recipient the object left. So the second object is
    // the second write, and that is where this run has to fall over.
    let writes = 0;
    const offline = new Proxy(store, {
      get(t, p, r) {
        if (p === "putImmutable") return async (...args: unknown[]) => {
          if (++writes > 1) throw new Error("network unreachable");
          return (t.putImmutable as (...a: unknown[]) => Promise<unknown>)(...args);
        };
        return Reflect.get(t, p, r) as unknown;
      },
    });

    const result = await withdrawMobilePublication({
      vaultId: "v1", store: offline, state, runtime, publicationId: "pub-a",
    });

    expect(result.error).toContain("network unreachable");
    const kept = await state.getPublication("pub-a");
    expect(kept).not.toBeNull();
    expect(kept?.lastError).toContain("network unreachable");
    // The key outlives the failed run on purpose — without it the next attempt
    // could not seal the remaining tombstones.
    expect(secrets.has("workspace_pub_mobile_v1_pub-a")).toBe(true);
  });

  /**
   * A vault runtime was handed in, so the vault is open. A missing publication
   * runtime therefore means one thing only: this device does not hold the key
   * for THIS publication — and a device that cannot seal a tombstone must not
   * pretend it withdrew anything.
   */
  it("refuses when the publication key is not on this device", async () => {
    const state = new MemoryWorkspaceStateStore();
    const runtime = await publicationRuntime();
    await state.savePublication(carrying("pub-nokey", ["Notes/One.md"]));

    await expect(withdrawMobilePublication({
      vaultId: "v-nokey", store: new FakeWorkspaceObjectStore(), state, runtime, publicationId: "pub-nokey",
    })).rejects.toThrow("publication-key-missing");

    expect(await state.getPublication("pub-nokey")).not.toBeNull();
  });
});
