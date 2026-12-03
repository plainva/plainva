import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "@plainva/ui/i18n";
import { deviceHourCycle, installDeviceClockSync, setDeviceClock, type DeviceClock } from "@plainva/ui";

/**
 * The shells hand the system's 12/24-hour setting to the formatter at start
 * and on every return to the front (interface plan O2). A change re-announces
 * the language, which is what makes every translated surface draw again.
 */
afterEach(() => {
  setDeviceClock(null);
  vi.restoreAllMocks();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("device clock sync", () => {
  it("asks at start and again on every return to the front, and redraws only on a change", async () => {
    const answers: (DeviceClock | null)[] = [{ hourCycle: "h12" }, { hourCycle: "h12" }, { hourCycle: "h23" }];
    const read = vi.fn(async () => answers.shift() ?? null);
    let front: () => void = () => {};
    const redraw = vi.spyOn(i18n, "changeLanguage");
    installDeviceClockSync(read, (refresh) => { front = refresh; });
    await flush();
    expect(deviceHourCycle()).toBe("h12");
    expect(redraw).toHaveBeenCalledTimes(1);
    front();
    await flush();
    expect(redraw).toHaveBeenCalledTimes(1);
    front();
    await flush();
    expect(deviceHourCycle()).toBe("h23");
    expect(redraw).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("a first answer that says what the runtime guessed is no change: no redraw, nothing told", async () => {
    // The pinned test runtime says 24 hours (scripts/test-clock.mjs).
    const redraw = vi.spyOn(i18n, "changeLanguage");
    const onChange = vi.fn();
    installDeviceClockSync(async () => ({ hourCycle: "h23" }), () => {}, onChange);
    await flush();
    expect(redraw).not.toHaveBeenCalled();
    expect(onChange).not.toHaveBeenCalled();
    // The same from a region.
    installDeviceClockSync(async () => ({ region: "de_DE.UTF-8" }), () => {}, onChange);
    await flush();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("tells what else carries a time of every real change, once", async () => {
    const onChange = vi.fn();
    const answers: DeviceClock[] = [{ hourCycle: "h12" }, { hourCycle: "h12" }, { hourCycle: "h23" }];
    let front: () => void = () => {};
    installDeviceClockSync(async () => answers.shift() ?? null, (refresh) => { front = refresh; }, onChange);
    await flush();
    front();
    await flush();
    front();
    await flush();
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("asks once while an answer is under way, however often the window comes back", async () => {
    let answer: (clock: DeviceClock) => void = () => {};
    const read = vi.fn(() => new Promise<DeviceClock>((resolve) => { answer = resolve; }));
    let front: () => void = () => {};
    installDeviceClockSync(read, (refresh) => { front = refresh; });
    front();
    front();
    expect(read).toHaveBeenCalledTimes(1);
    answer({ hourCycle: "h12" });
    await flush();
    front();
    expect(read).toHaveBeenCalledTimes(2);
    answer({ hourCycle: "h12" });
    await flush();
  });

  it("keeps the runtime's guess when the native side has no answer or fails", async () => {
    setDeviceClock({ hourCycle: "h12" });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    installDeviceClockSync(async () => { throw new Error("no such command"); }, () => {});
    await flush();
    expect(deviceHourCycle()).toBe("h12");
    installDeviceClockSync(async () => null, () => {});
    await flush();
    // Nothing native: the pinned test runtime (scripts/test-clock.mjs) says 24 hours.
    expect(deviceHourCycle()).toBe("h23");
  });

  it("runs on a pinned test device, never on the machine's region", () => {
    const cycle = (format: Intl.DateTimeFormat) => (format.resolvedOptions() as { hourCycle?: string }).hourCycle;
    expect((globalThis as { __plainvaRealDateTimeFormat?: unknown }).__plainvaRealDateTimeFormat).toBeTypeOf("function");
    expect(cycle(new Intl.DateTimeFormat(undefined, { hour: "numeric" }))).toBe("h23");
    // A caller that names its locale is left alone.
    expect(cycle(new Intl.DateTimeFormat("en-US", { hour: "numeric" }))).toBe("h12");
  });
});
