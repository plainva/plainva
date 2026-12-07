// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { HOLD_CLICK_MS, LONG_PRESS_MS, useLongPress } from "./useLongPress";

vi.mock("../services/haptics", () => ({ haptics: { medium: () => undefined, light: () => undefined } }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The hold behind every row and chip on the phone (review home-bookmark-chips-1): two fingers that tap briefly open
 * nothing (F5), and a hold that ended without a click does not swallow the next activation by key (F6); the click
 * that comes with the release of a hold is still the hold's own.
 */
afterEach(() => vi.useRealTimers());

function mount() {
  const fired: string[] = [];
  let api!: ReturnType<typeof useLongPress<string>>;
  const Probe = () => {
    api = useLongPress<string>((x) => fired.push(x));
    return null;
  };
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<Probe />));
  return { fired, get: () => api };
}

describe("useLongPress", () => {
  it("lets a second finger replace the first: two short taps open nothing (F5)", () => {
    vi.useFakeTimers();
    const { fired, get } = mount();
    get().start("A");
    get().start("B");
    vi.advanceTimersByTime(120);
    get().clear(); // the first finger lifts
    vi.advanceTimersByTime(LONG_PRESS_MS * 2);
    expect(fired).toEqual([]);
  });

  it("swallows the click that ends a hold, and not a key's activation long after (F6)", () => {
    vi.useFakeTimers();
    const { fired, get } = mount();
    get().start("A");
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    expect(fired).toEqual(["A"]);
    get().clear(); // released
    expect(get().clicked()).toBe(false); // the release's own click
    get().start("A");
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    get().clear(); // released, and no click follows (a real touch)
    vi.advanceTimersByTime(HOLD_CLICK_MS + 50);
    expect(get().clicked()).toBe(true); // Enter later: a new activation
  });

  it("still holds: a press past the time fires once", () => {
    vi.useFakeTimers();
    const { fired, get } = mount();
    get().start("A");
    vi.advanceTimersByTime(LONG_PRESS_MS + 10);
    get().clear();
    expect(fired).toEqual(["A"]);
    expect(get().clicked()).toBe(false);
    expect(get().clicked()).toBe(true);
  });
});
