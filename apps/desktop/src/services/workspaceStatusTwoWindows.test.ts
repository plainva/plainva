// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The cut of a kept workspace status at the vault's open (review B1) and two
 * windows of one vault (review N1, first round of
 * `geheimnis-im-parse-fehler-nachzug-3`). The settings store is one store for
 * all windows; each "window" here is its own instance of the module over one
 * shared store. A save or delete of the other window that lands between the
 * cut's read and its write waited for nothing: the cut put the older status
 * back over a newer one, or a deleted one back. The turn is now a lock the
 * windows share (`navigator.locks`). The windows here share one lock
 * manager of the test's own, so the test does not hang on whether the Node
 * that runs it has `navigator.locks` (Node 24 has, the CI's Node 22 may not).
 */

const shared = new Map<string, unknown>();
const fileStore = {
  get: vi.fn(async (k: string) => { const v = shared.get(k); return v === undefined ? undefined : structuredClone(v); }),
  set: vi.fn(async (k: string, v: unknown) => { shared.set(k, structuredClone(v)); }),
  save: vi.fn(async () => {}),
  delete: vi.fn(async (k: string) => { shared.delete(k); }),
};
const realGet = fileStore.get.getMockImplementation()!;
const realSet = fileStore.set.getMockImplementation()!;
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-store", () => ({ load: vi.fn(async () => fileStore), Store: { load: vi.fn(async () => fileStore) } }));
vi.mock("./settingsStore", () => ({ getSettingsStore: async () => fileStore }));
vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));

const parseMessage = (() => { try { JSON.parse("αβγδεζ-not-json"); } catch (e) { return (e as Error).message; } return ""; })();
const OLD = { version: 1, workspaceId: "w1", fingerprint: "ab", phase: "error", recoveryConfirmedAt: "2026-01-01", keyStorage: "native", deviceName: "Laptop", lastError: `start: ${parseMessage}` };
const NEWER = { ...OLD, phase: "active", lastError: null };
/** A lock manager both "windows" share: one queue per name, as the browser's is one per origin. */
function sharedLocks() {
  const tails = new Map<string, Promise<unknown>>();
  return {
    request<T>(name: string, fn: () => Promise<T>): Promise<T> {
      const run = (tails.get(name) ?? Promise.resolve()).then(() => fn());
      tails.set(name, run.then(() => undefined, () => undefined));
      return run;
    },
  };
}
const withSharedLocks = () => vi.stubGlobal("navigator", { locks: sharedLocks() });
const hops = async (n: number) => { for (let i = 0; i < n; i++) await new Promise<void>((r) => setImmediate(r)); };

async function aWindow() {
  vi.resetModules();
  return await import("./workspaceSecurity/workspaceKeychain");
}

afterEach(() => {
  fileStore.get.mockImplementation(realGet);
  fileStore.set.mockImplementation(realSet);
  shared.clear();
  vi.unstubAllGlobals();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { dispatchEvent: () => true }));
});

describe("the cut of a kept workspace status and a second window of the vault", () => {
  it("a save of the other window asked for between the cut's read and its write lands after it", async () => {
    withSharedLocks();
    const A = await aWindow();
    const B = await aWindow();
    const key = A.workspaceSecurityStatusKey("/v");
    shared.set(key, OLD);
    let saving: Promise<void> | null = null;
    fileStore.set.mockImplementationOnce(async (k: string, v: unknown) => {
      saving = B.saveWorkspaceSecurityStatus("/v", NEWER as never);
      await hops(8); // a save that does not wait would land here
      return realSet(k, v);
    });
    expect(await A.scrubWorkspaceSecurityStatus("/v")).toBe(true);
    await saving;
    expect(shared.get(key)).toEqual(NEWER);
  });

  it("a delete of the other window (dissolving the workspace) in the same gap: the status stays deleted", async () => {
    withSharedLocks();
    const A = await aWindow();
    const B = await aWindow();
    const key = A.workspaceSecurityStatusKey("/w");
    shared.set(key, OLD);
    let clearing: Promise<void> | null = null;
    fileStore.set.mockImplementationOnce(async (k: string, v: unknown) => {
      clearing = B.clearWorkspaceRuntime("/w");
      await hops(8);
      return realSet(k, v);
    });
    expect(await A.scrubWorkspaceSecurityStatus("/w")).toBe(true);
    await clearing;
    expect(shared.has(key)).toBe(false);
  });

  it("without a shared lock manager, a save of the other window seen at the second read: nothing is written", async () => {
    vi.stubGlobal("navigator", {});
    const A = await aWindow();
    const B = await aWindow();
    const key = A.workspaceSecurityStatusKey("/x");
    shared.set(key, OLD);
    let reads = 0;
    fileStore.get.mockImplementation(async (k: string) => {
      if (++reads === 2) await B.saveWorkspaceSecurityStatus("/x", NEWER as never);
      return realGet(k);
    });
    expect(await A.scrubWorkspaceSecurityStatus("/x")).toBe(false);
    expect(shared.get(key)).toEqual(NEWER);
  });

  it("a failing write leaves the stored value as it was, is not tried again this session and holds no later save", async () => {
    withSharedLocks();
    const A = await aWindow();
    const key = A.workspaceSecurityStatusKey("/y");
    shared.set(key, OLD);
    fileStore.set.mockImplementationOnce(async () => { throw new Error("disk full"); });
    await expect(A.scrubWorkspaceSecurityStatus("/y")).rejects.toThrow("disk full");
    expect(shared.get(key)).toEqual(OLD);
    expect(await A.scrubWorkspaceSecurityStatus("/y")).toBe(false);
    await A.saveWorkspaceSecurityStatus("/y", NEWER as never);
    expect(shared.get(key)).toEqual(NEWER);
  });
});
