import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileVault } from "../vaultService";
import * as pim from "./pimRuntime";

/**
 * The phone brings the PIM cycle back when it comes back (plan
 * Mobile-PIM-Auffrischung, P1/P2).
 *
 * The finding this pins: a task created in Google Tasks took very long to reach
 * Plainva and its reminder never arrived at all. A WebView runs no timers in
 * the background, so the worker's two-minute interval is dead for as long as
 * the app is away — and the reminder run reads the task DATABASE, which the
 * mirror only fills at the END of a cycle. No cycle, no mirror, no reminder.
 *
 * Two things therefore have to happen on return, and both are asserted here:
 * the cycle is asked for, and the reminders are replanned even when that cycle
 * turns out to have nothing new (a quiet cycle fires no `onDataChanged`).
 *
 * The runtime lives in pimRuntime.ts, apart from the sign-ins, provider clients
 * and diagnostics of pimService (Befunde 2026-09-24, Z2): importing pimService
 * loaded the whole shared UI package, 23 to 45 seconds before the first test,
 * and under a loaded commit hook it ran past a 60-second hook timeout. This
 * file now loads the runtime, the core's worker and cache (both faked below)
 * and nothing else.
 */

const { triggered, rechecked, started, scopeState, workerOptions, triggerOpts, deviceChanged } = vi.hoisted(() => ({ triggered: { count: 0 }, rechecked: { count: 0 }, started: vi.fn(), scopeState: vi.fn(async () => {}), workerOptions: [] as Array<{ buildTarget?: (account: unknown) => Promise<unknown> }>, triggerOpts: [] as Array<{ automatic?: boolean; afterWrite?: boolean } | undefined>, deviceChanged: { fire: null as null | (() => void) } }));

// The device's own store says "something changed": the listener the runtime registers is kept to fire it.
vi.mock("../../platform/devicePim", () => ({
  isDevicePimSupported: () => true,
  onDevicePimChanged: (fire: () => void) => { deviceChanged.fire = fire; return () => {}; },
}));

const { rescheduleReminders } = vi.hoisted(() => ({ rescheduleReminders: vi.fn() }));
vi.mock("../reminderScheduler", () => ({ rescheduleReminders }));

// The task-sync runtime hangs off the same boot and reaches for the vault's
// files; it has nothing to do with the trigger under test.
vi.mock("./taskSyncRuntime", () => ({
  startTaskSyncRuntime: vi.fn(),
  stopTaskSyncRuntime: vi.fn(),
  runMobileTaskSync: vi.fn(),
  runMobileEntryEventSync: vi.fn(),
  filesLapsed: vi.fn(),
}));

// The runtime takes exactly two things from the core, so the fakes ARE the
// module: loading the real core only to replace these two would cost seconds.
vi.mock("@plainva/core", () => {
  class FakeCache {
    listAccounts = async () => [{ id: "a1", enabled: true }];
    setScopeState = scopeState;
  }
  class FakeWorker {
    constructor(options: { buildTarget?: (account: unknown) => Promise<unknown> }) { workerOptions.push(options); }
    start() { started(); }
    stop() {}
    triggerImmediate(opts?: { automatic?: boolean; afterWrite?: boolean }) {
      triggered.count += 1;
      triggerOpts.push(opts);
      return Promise.resolve();
    }
    recheck() {
      rechecked.count += 1;
      return Promise.resolve();
    }
  }
  return { PimCacheRepository: FakeCache, PimWorker: FakeWorker };
});

const vault = { vaultId: "v1", db: {} } as unknown as MobileVault;

// What pimService hands in. The fake worker runs no cycle, so none of it is called.
const wiring: pim.PimRuntimeWiring = {
  buildTarget: vi.fn(async () => null),
  syncTarget: vi.fn(async () => null),
  accountAuthRevision: async () => undefined,
  parkedMessage: "sign-in required",
  onCycle: () => {},
};

beforeAll(async () => {
  // Booted ONCE: the other tests start from this runtime, and the throttle
  // reset seam is what lets each of them start from a known throttle state.
  await pim.startPimRuntime(vault, wiring);
});

beforeEach(() => {
  triggered.count = 0;
  triggerOpts.length = 0;
  rechecked.count = 0;
  started.mockClear();
  scopeState.mockClear();
  rescheduleReminders.mockClear();
  pim.resetPimForegroundThrottle();
});

describe("pimForegroundSync", () => {
  it("does not revive a vault closed while clearing its previous failure", async () => {
    scopeState.mockImplementationOnce(async () => { pim.stopPim(); throw new Error("database closed"); });
    await pim.restartPimAccountAfterLogin("v1", "a1");
    expect(started).not.toHaveBeenCalled();
    expect(triggered.count).toBe(0);
    await pim.startPimRuntime(vault, wiring);
  });
  it("reconnect clears the captured vault's calendar failure and starts its worker", async () => {
    await pim.restartPimAccountAfterLogin("v1", "a1");
    expect(scopeState).toHaveBeenCalledWith("a1", "account", { lastError: null });
    expect(started).toHaveBeenCalledTimes(1);
    expect(triggered.count).toBe(1);
  });

  it("a reconnect for another vault cannot wake or clear this runtime", async () => {
    await pim.restartPimAccountAfterLogin("other-vault", "a1");
    expect(scopeState).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(triggered.count).toBe(0);
  });

  it("an unconfirmed failure reset does not report a resumed worker", async () => {
    scopeState.mockRejectedValueOnce(new Error("cache unavailable"));
    await expect(pim.restartPimAccountAfterLogin("v1", "a1")).rejects.toThrow("cache unavailable");
    expect(started).not.toHaveBeenCalled();
    expect(triggered.count).toBe(0);
  });
  it("asks for a cycle", () => {
    pim.pimForegroundSync(1_000_000);
    expect(triggered.count).toBe(1);
    // The reminder replanning that rides along is asserted in
    // pimWiring.test.ts, at source level: the scheduler is reached through a
    // LAZY import, and a mocked module only invokes on its first dynamic
    // import — so a runtime assertion here stays green with the call deleted.
    // Found by the red counter-check, which is what it is for.
  });

  // Finding 2026-12-18 (anmelde-urteil): a return from the background holds
  // the stored failures back until each account was asked again, so "sign in
  // again" from before the pause is not shown as the current state.
  it("a return from the background asks again with the stored failures held back", async () => {
    pim.pimForegroundSync(1_000_000, { resumed: true });
    expect(rechecked.count).toBe(1);
    expect(triggered.count).toBe(0);
    const { readFileSync } = await import("node:fs");
    const lifecycle = readFileSync(new URL("../appLifecycle.ts", import.meta.url), "utf8");
    expect(lifecycle).toMatch(/pimForegroundSync\(Date\.now\(\), \{ resumed: true \}\)/);
  });

  // Review H1 (anmelde-urteil, round 2): nobody asked, so an account resting on
  // a refused sign-in is not knocked on; every other account is asked now.
  it("a screen opening asks as nobody asking, a hand as a hand", () => {
    pim.pimForegroundSync(1_000_000);
    pim.pimSyncNow();
    pim.pimSyncNow({ afterWrite: true });
    expect(triggerOpts).toEqual([{ automatic: true }, {}, { afterWrite: true }]);
    expect(rechecked.count).toBe(0);
  });

  it("a change in the device's store asks as nobody asking", () => {
    expect(deviceChanged.fire).toBeTypeOf("function");
    deviceChanged.fire!();
    expect(triggerOpts).toEqual([{ automatic: true }]);
  });

  it("a new sign-in asks as a hand", async () => {
    await pim.restartPimAccountAfterLogin("v1", "a1");
    expect(triggerOpts).toEqual([undefined]);
  });

  it("throttles a burst of returns to one cycle", () => {
    const t0 = 1_000_000;
    pim.pimForegroundSync(t0);
    pim.pimForegroundSync(t0 + 1_000);
    pim.pimForegroundSync(t0 + 59_999);
    expect(triggered.count).toBe(1);
  });

  it("lets the next return through once the window has passed", () => {
    const t0 = 1_000_000;
    pim.pimForegroundSync(t0);
    pim.pimForegroundSync(t0 + 60_000);
    expect(triggered.count).toBe(2);
  });

  it("an explicit 'refresh now' ignores the throttle", () => {
    const t0 = 1_000_000;
    pim.pimForegroundSync(t0);
    // The person in front of the phone just said "now" — a silent no-op is
    // exactly what the D9 finding was.
    pim.pimSyncNow();
    pim.pimSyncNow();
    expect(triggered.count).toBe(3);
  });

  it("does nothing without a running PIM runtime", async () => {
    // The state the app boots into, and the one a vault switch passes through.
    pim.stopPim();
    pim.pimForegroundSync(2_000_000);
    expect(triggered.count).toBe(0);
    expect(rescheduleReminders).not.toHaveBeenCalled();
    await pim.startPimRuntime(vault, wiring); // leave the module as the other tests expect it
  });
});

describe("the worker's builder (review of F57, round three, O-B)", () => {
  it("is the one that refuses an unconfirmed calendar with its address, so the account waits visibly", async () => {
    const account = { id: "a1", provider: "caldav" };
    await workerOptions[workerOptions.length - 1]!.buildTarget!(account);
    expect(wiring.syncTarget).toHaveBeenCalledWith("v1", account);
    expect(wiring.buildTarget).not.toHaveBeenCalled();
  });
});
