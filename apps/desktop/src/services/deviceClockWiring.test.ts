// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { deviceHourCycle, setDeviceClock } from "@plainva/ui";

/**
 * The desktop's wiring of the device clock (interface plan O2,
 * src/services/deviceClock.ts): asked at start and whenever a window gets the
 * focus back (not when it loses it); a window that reads a changed setting
 * tells the other windows over the bus, and a window that hears it reads the
 * setting again. A first answer that changes nothing tells no one.
 */
const bus = vi.hoisted(() => ({
  answers: [] as ({ hourCycle?: "h12" | "h23" | null })[],
  sent: [] as unknown[],
  heard: [] as Array<(payload: { domain: string }) => void>,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => bus.answers.shift() ?? { hourCycle: null } }));
vi.mock("./windowBus", () => ({
  getWindowBus: async () => ({
    broadcast: (_event: string, payload: unknown) => {
      bus.sent.push(payload);
    },
    onBroadcast: (_event: string, listener: (payload: { domain: string }) => void) => {
      bus.heard.push(listener);
      return () => {};
    },
  }),
}));

import { initDeviceClock } from "./deviceClock";

const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  setDeviceClock(null);
  bus.answers.length = 0;
  bus.sent.length = 0;
  bus.heard.length = 0;
});

describe("device clock on the desktop", () => {
  it("asks again on focus, not on blur, and tells the other windows only of a real change", async () => {
    expect.hasAssertions();
    // The pinned test runtime says 24 hours: an answer of 24 hours is no change.
    bus.answers.push({ hourCycle: "h23" }, { hourCycle: "h12" });
    initDeviceClock();
    await settle();
    expect(bus.sent).toEqual([]);
    window.dispatchEvent(new Event("blur"));
    await settle();
    expect(deviceHourCycle()).toBe("h23");
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(deviceHourCycle()).toBe("h12");
    expect(bus.sent).toEqual([{ domain: "device-clock" }]);
  });

  it("a window that hears of a change from another window reads the setting again", async () => {
    expect.hasAssertions();
    bus.answers.push({ hourCycle: "h23" }, { hourCycle: "h12" });
    initDeviceClock();
    await settle();
    expect(bus.heard.length).toBeGreaterThan(0);
    for (const listener of bus.heard) listener({ domain: "device-clock" });
    await settle();
    expect(deviceHourCycle()).toBe("h12");
    // Another setting's message is not the clock's.
    bus.answers.push({ hourCycle: "h23" });
    for (const listener of bus.heard) listener({ domain: "appearance" });
    await settle();
    expect(deviceHourCycle()).toBe("h12");
  });
});
