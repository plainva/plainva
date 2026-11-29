// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The phone's reminders when the vault's module does not load, or hangs (review of B1b, round 3): "not loaded" is no
 * "no tasks". The run stops before it clears what the system holds, and the reminders planned before stay; the next
 * run plans anew.
 */
const { notifications, settings, appListeners } = vi.hoisted(() => ({
  notifications: {
    checkPermissions: vi.fn(async () => ({ display: "granted" })),
    requestPermissions: vi.fn(),
    getPending: vi.fn(async () => ({ notifications: [] })),
    cancel: vi.fn(),
    schedule: vi.fn(),
    registerActionTypes: vi.fn(async () => {}),
    addListener: vi.fn(async () => ({ remove: async () => {} })),
  },
  settings: { remindEvents: false, remindTasks: false, remindCheckboxes: true, taskDatabase: "", reminderCalendars: [] as string[] },
  appListeners: [] as Array<(state: { isActive: boolean }) => void>,
}));
vi.mock("@capacitor/local-notifications", () => ({ LocalNotifications: notifications }));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async (_name: string, listener: (state: { isActive: boolean }) => void) => {
      appListeners.push(listener);
      return { remove: async () => {} };
    }),
  },
}));
vi.mock("./services/mobileSettings", () => ({ getMobileSettings: () => settings }));
// The scheduler reads the calendar's cache from the runtime, which the start carries (performance plan L5).
vi.mock("./services/pim/pimRuntime", () => ({ getPimCache: () => null }));
vi.mock("./services/vaultService", () => ({
  getMobileVault: async () => ({ vaultId: "v1", queryService: { listTasks: async () => [] } }),
  vaultOps: { read: async () => "" },
}));

// A module of the run that does not load, or hangs.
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

import { PART_LOAD_TIMEOUT_MS } from "@plainva/ui/partLoad";
import { rescheduleReminders } from "./services/reminderScheduler";

const planned = [
  { id: 7, extra: { kind: "task" } },
  { id: 8, extra: { kind: "event" } },
];
const cancelled = () => notifications.cancel.mock.calls.flatMap((call) => ((call as unknown[])[0] as { notifications: { id: number }[] }).notifications.map((n) => n.id));

describe("reminders when the vault's module does not load (review of B1b, round 4)", () => {
  afterEach(() => {
    loads.refuse = null;
    loads.hang = false;
    notifications.cancel.mockClear();
    notifications.schedule.mockClear();
    settings.remindTasks = false;
    settings.taskDatabase = "";
    vi.useRealTimers();
  });

  for (const source of ["task database", "checkbox tasks"] as const) {
    it(`the ${source}' module fails: the task reminders planned before stay, the appointments are planned anew`, async () => {
      expect.hasAssertions();
      settings.remindTasks = source === "task database";
      settings.taskDatabase = source === "task database" ? "Tasks.base" : "";
      settings.remindCheckboxes = source === "checkbox tasks";
      settings.remindEvents = true;
      notifications.getPending.mockResolvedValue({ notifications: planned } as never);
      loads.refuse = /vaultService/;
      await rescheduleReminders();
      expect(cancelled()).not.toContain(7);
      expect(cancelled()).toContain(8);
      loads.refuse = null;
      notifications.cancel.mockClear();
      await rescheduleReminders();
      expect(cancelled()).toEqual(expect.arrayContaining([7, 8]));
    });
  }

  it("hangs: after the part load's end the task reminders planned before stay", async () => {
    expect.hasAssertions();
    vi.useFakeTimers();
    settings.remindCheckboxes = true;
    settings.remindEvents = true;
    notifications.getPending.mockResolvedValue({ notifications: planned } as never);
    loads.refuse = /vaultService/;
    loads.hang = true;
    let done = false;
    const running = rescheduleReminders().then(() => (done = true));
    for (let i = 0; i < 200 && !done; i++) {
      await vi.advanceTimersByTimeAsync(PART_LOAD_TIMEOUT_MS);
      await vi.dynamicImportSettled();
    }
    await running;
    expect(cancelled()).not.toContain(7);
  });
});
