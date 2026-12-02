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
// `awaited`: the runtime of the open vault is on its way (the start); `reminderAwaitedRuntime.test.ts` drives the real state.
const pim = vi.hoisted(() => ({ cache: null as null | { listEvents: () => Promise<unknown[]> }, awaited: true }));
vi.mock("./services/pim/pimRuntime", () => ({ getPimCache: () => pim.cache, isPimRuntimeAwaited: () => pim.awaited }));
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
      pim.cache = { listEvents: async () => [] };
      notifications.getPending.mockResolvedValue({ notifications: planned } as never);
      loads.refuse = /vaultService/;
      await rescheduleReminders();
      expect(cancelled()).not.toContain(7);
      expect(cancelled()).toContain(8);
      loads.refuse = null;
      notifications.cancel.mockClear();
      await rescheduleReminders();
      expect(cancelled()).toEqual(expect.arrayContaining([7, 8]));
      pim.cache = null;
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

  it("what stands is not written over: the new plan takes no id a standing task reminder carries", async () => {
    expect.hasAssertions();
    const at = Date.now() + 3 * 3_600_000;
    // Three appointments with ids 1 and 3 standing: the plan must step over both, not only the first.
    pim.cache = {
      listEvents: async () =>
        ["x", "y", "z"].map((uid, i) => ({ uid, title: `Termin ${uid}`, start: { ts: at + i * 600_000 }, allDay: false, reminders: [10], accountId: "a", calendarId: "c" })),
    };
    Object.assign(settings, { remindEvents: true, remindCheckboxes: true, reminderLeadMinutes: 10, reminderAllDayLeadDays: 0, reminderAllDayAtMinutes: 540, reminderTaskLeadDays: 0, reminderTaskAtMinutes: 540, reminderTaskTimedLead: 10 });
    notifications.getPending.mockResolvedValue({ notifications: [{ id: 1, extra: { kind: "task" } }, { id: 2, extra: { kind: "event" } }, { id: 3, extra: { kind: "task" } }] } as never);
    loads.refuse = /vaultService/;
    await rescheduleReminders();
    const scheduled = notifications.schedule.mock.calls.flatMap((call) => ((call as unknown[])[0] as { notifications: { id: number }[] }).notifications.map((n) => n.id));
    expect(scheduled.length).toBeGreaterThanOrEqual(3);
    expect(scheduled).not.toContain(1);
    expect(scheduled).not.toContain(3);
    expect(cancelled()).toEqual([2]);
    expect(new Set(scheduled).size).toBe(scheduled.length);
    pim.cache = null;
  });

  it("the account cache is not up yet (the device's clock answered first): the appointments planned before stay", async () => {
    expect.hasAssertions();
    // Interface plan O2, review c1-1 rule 2: a run cancels only what it sets again in the same go.
    pim.cache = null;
    settings.remindEvents = true;
    settings.remindCheckboxes = true;
    notifications.getPending.mockResolvedValue({ notifications: planned } as never);
    await rescheduleReminders();
    expect(cancelled()).not.toContain(8);
    expect(cancelled()).toContain(7);
    // Once the cache is up, the appointments are planned anew.
    pim.cache = { listEvents: async () => [] };
    notifications.cancel.mockClear();
    await rescheduleReminders();
    expect(cancelled()).toEqual(expect.arrayContaining([7, 8]));
    pim.cache = null;
  });

  it("a notification without a kind is an appointment's: it stands with them, while the tasks are planned anew", async () => {
    expect.hasAssertions();
    // Review c1-2, rule 5 (Q28): the planner always writes a kind, but the system may hold one from before it did.
    pim.cache = null;
    settings.remindEvents = true;
    settings.remindCheckboxes = true;
    notifications.getPending.mockResolvedValue({ notifications: [...planned, { id: 9, extra: {} }, { id: 10 }] } as never);
    await rescheduleReminders();
    expect(cancelled()).toEqual([7]);
  });

  it("nothing awaited (a vault left, a vault without a calendar runtime): the appointments go, as on main", async () => {
    expect.hasAssertions();
    // Review c1-2, S-1 and rule 1.
    pim.cache = null;
    pim.awaited = false;
    settings.remindEvents = true;
    settings.remindCheckboxes = true;
    notifications.getPending.mockResolvedValue({ notifications: [...planned, { id: 9, extra: {} }] } as never);
    try {
      await rescheduleReminders();
      expect(cancelled().sort()).toEqual([7, 8, 9]);
    } finally {
      pim.awaited = true;
    }
  });
});
