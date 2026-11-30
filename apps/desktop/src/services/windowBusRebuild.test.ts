import { describe, expect, it, vi } from "vitest";

/**
 * The window bus keeps only a bus that came up (review of B1b, round 4): when its making failed — a module of it did
 * not load, the window could not be asked —, the next use makes it anew instead of failing until the window closes.
 */
const calls = vi.hoisted(() => ({ window: 0 }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => {
    calls.window += 1;
    if (calls.window === 1) throw new Error("the window could not be asked");
    return { label: "main" };
  },
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: async () => undefined,
  emitTo: async () => undefined,
  listen: async () => () => undefined,
}));

import { getWindowBus } from "./windowBus";

describe("the window bus after a failed making", () => {
  it("is made anew at the next use", async () => {
    expect.hasAssertions();
    await expect(getWindowBus()).rejects.toThrow("the window could not be asked");
    const bus = await getWindowBus();
    expect(bus).toBeTruthy();
    expect(calls.window).toBe(2);
  });
});
