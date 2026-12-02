import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceHourCycle, setDeviceClock } from "@plainva/ui";

/**
 * The phone's wiring of the device clock (interface plan O2,
 * src/platform/deviceClock.ts): asked at start, asked again when the app comes
 * back to the front (not when it goes to the back), and a real change of the
 * shown hour cycle re-plans the reminders the system already holds — their
 * text carries a time. A first answer that changes nothing re-plans nothing.
 */
const native = vi.hoisted(() => ({
  answers: [] as ({ hourCycle?: "h12" | "h23" | null })[],
  appState: [] as Array<(state: { isActive: boolean }) => void>,
  reschedule: vi.fn(async () => {}),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => ({ read: async () => native.answers.shift() ?? { hourCycle: null } }),
}));
vi.mock("@capacitor/app", () => ({
  App: {
    addListener: vi.fn(async (_name: string, listener: (state: { isActive: boolean }) => void) => {
      native.appState.push(listener);
      return { remove: async () => {} };
    }),
  },
}));
vi.mock("./services/reminderScheduler", () => ({ rescheduleReminders: native.reschedule }));

import { initDeviceClock } from "./platform/deviceClock";

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  setDeviceClock(null);
  native.appState.length = 0;
  native.answers.length = 0;
  native.reschedule.mockClear();
});

describe("device clock on the phone", () => {
  it("a first answer that says what the runtime guessed re-plans nothing; a change on return to the front does", async () => {
    expect.hasAssertions();
    // The pinned test runtime says 24 hours (scripts/test-clock.mjs).
    native.answers.push({ hourCycle: "h23" }, { hourCycle: "h12" });
    initDeviceClock();
    await settle();
    expect(deviceHourCycle()).toBe("h23");
    expect(native.reschedule).not.toHaveBeenCalled();
    // Going to the back asks nothing.
    native.appState.forEach((listener) => listener({ isActive: false }));
    await settle();
    expect(deviceHourCycle()).toBe("h23");
    // Coming back to the front asks again: the switch was flipped meanwhile.
    native.appState.forEach((listener) => listener({ isActive: true }));
    await settle();
    expect(deviceHourCycle()).toBe("h12");
    expect(native.reschedule).toHaveBeenCalledTimes(1);
  });
});
