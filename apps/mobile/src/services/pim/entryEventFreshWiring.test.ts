import { describe, expect, it, vi } from "vitest";
import type { MobileVault } from "../vaultService";

/**
 * The phone wires the mark of fresh files into the write-back of entries (second review of anker-wanduhr-je-geraet,
 * N10): the run asks the mark (`underFilesFreshness`), a held-back run runs again the moment the mark lets it
 * (`onFilesFresh`), and the PIM worker's return sets the mark waiting again (`onResume` → `filesLapsed`). The mark
 * itself is real here (`../filesFreshness`); the core and the shared reconcile are faked, as in
 * `entryEventFollow.test.ts`. Without any one of these lines the write-back writes right after a boot or a return
 * again, and no other test turns red.
 */

const { runEntryEventSync, captured } = vi.hoisted(() => ({
  runEntryEventSync: vi.fn(async (deps: { mayWrite?: boolean }) => ({ changedNotes: [] as string[], errors: [] as string[], deferred: deps.mayWrite === false ? 1 : 0 })),
  captured: { onStatusChange: null as null | ((status: string) => void), onResume: null as null | (() => void) },
}));

vi.mock("@plainva/ui", () => ({
  runEntryEventSync,
  entryEventWindow: () => ({ startDay: "2026-09-01", endDay: "2027-12-01" }),
  runTaskSync: vi.fn(),
  pendingTaskDeletions: () => [],
  taskDeletionsInFlight: () => [],
  resolveTaskDeletion: vi.fn(),
  initTaskDeletion: vi.fn(),
  cancelInFlightTaskDeletion: vi.fn(),
  plainvaProducer: async () => "test",
  afterTaskSyncResume: vi.fn(),
  formatTaskSync: () => "",
  logDiagnostic: vi.fn(),
}));
vi.mock("@capacitor/app", () => ({ App: { addListener: vi.fn(async () => ({ remove: vi.fn() })) } }));
vi.mock("../mobileSettings", () => ({ getMobileSettings: () => ({ taskDatabase: "" }) }));
vi.mock("../newNote", () => ({ configuredNoteType: () => "Note" }));
vi.mock("../templateVault", () => ({ phoneTemplateVault: async () => null }));
vi.mock("../syncService", () => ({ currentDeletionJournal: () => null, firstSyncSettled: () => true }));
vi.mock("../reminderScheduler", () => ({ rescheduleReminders: vi.fn() }));
vi.mock("@plainva/core", () => {
  class FakeCache {
    listAccounts = async () => [];
    setScopeState = async () => {};
  }
  class FakeWorker {
    constructor(opts: { onStatusChange: (status: string) => void; onResume?: () => void }) {
      captured.onStatusChange = opts.onStatusChange;
      captured.onResume = opts.onResume ?? null;
    }
    start() {}
    stop() {}
    triggerImmediate() {
      return Promise.resolve();
    }
  }
  return { PimCacheRepository: FakeCache, PimWorker: FakeWorker, updateVaultText: vi.fn() };
});

const asked = () => runEntryEventSync.mock.calls.map((c) => (c[0] as { mayWrite?: boolean }).mayWrite);

describe("the phone runs the write-back of entries under the mark of fresh files", () => {
  it("holds a run while the vault boots, runs it again once a file cycle ended, and waits again after a return", async () => {
    expect.hasAssertions();
    const { openFilesFreshness } = await import("../filesFreshness");
    const mark = openFilesFreshness("v1");
    const vault = { vaultId: "v1", db: { query: vi.fn(async () => []) }, files: { readTextFile: vi.fn() }, reindexPaths: vi.fn(async () => undefined) } as unknown as MobileVault;
    const pim = await import("./pimRuntime");
    await pim.startPimRuntime(vault, {
      buildTarget: async () => null,
      syncTarget: async () => null,
      accountAuthRevision: async () => undefined,
      parkedMessage: "sign-in required",
      onCycle: () => {},
    });

    // The boot announces a file worker; the first PIM cycle ends before any file cycle.
    const worker = { halted: false } as { halted: boolean; onCycleStart?: () => number; onCycleEnd?: (i: { started: number | undefined }) => void };
    mark.expectFiles();
    mark.fileWorker(worker);
    mark.settle();
    captured.onStatusChange!("idle");
    await vi.waitFor(() => expect(asked()).toEqual([false]));

    // The file cycle ends: the held-back run runs again, now allowed to write.
    worker.onCycleEnd!({ started: worker.onCycleStart!() });
    await vi.waitFor(() => expect(asked()).toEqual([false, true]));

    // Back from the background: waiting again for a file cycle that begins now.
    captured.onResume!();
    expect(mark.state()).toBe("waiting");
    captured.onStatusChange!("idle");
    await vi.waitFor(() => expect(asked()).toEqual([false, true, false]));

    // A paused sync brings no cycle: after the next return the run writes at once (N11).
    worker.onCycleEnd!({ started: worker.onCycleStart!() });
    await vi.waitFor(() => expect(asked()).toEqual([false, true, false, true]));
    worker.halted = true;
    captured.onResume!();
    captured.onStatusChange!("idle");
    await vi.waitFor(() => expect(asked()).toEqual([false, true, false, true, true]));
  });
});
