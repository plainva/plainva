import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Issue #210: the global quick capture opened ONCE per start. With "keep
 * running in the tray" on, Rust hid every window on close, the capture window
 * included; the next press found the hidden window, focused it without showing
 * it, and returned. The suites before only ever pressed once, with `open`
 * replaced by a stub — so it never showed.
 *
 * What is pinned here: the shortcut pressed twice, after every way the first
 * window can end, against a window list that behaves like the platform's. The
 * list closes windows the way `tray::may_hide_on_close` decides (only the
 * central window hides, and only with a tray icon) — and, to keep the opener
 * honest on its own, also the way the old build did (every window hides).
 * Each time the window has to be there once, on screen, focused, and empty
 * unless it still holds a text that was not written yet.
 */

vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("./settingsStore", () => ({ getSettingsStore: async () => ({ get: async () => undefined, set: async () => undefined, save: async () => undefined }) }));

import { CAPTURE_WINDOW_LABEL, openCaptureWindow, resetQuickCaptureForTest, type CaptureWindowApi, type CaptureWindowHandle } from "./quickCapture";

/** The rule of `src-tauri/src/tray.rs`, `may_hide_on_close`, as the platform applies it. */
const mayHideOnClose = (label: string, trayActive: boolean) => trayActive && label === "main";

interface FakeWindow { label: string; visible: boolean; minimized: boolean; focused: boolean; text: string; closing: boolean }

type CloseRule = "fixed" | "old-build";

function platform(opts: { tray: boolean; rule: CloseRule }) {
  const windows = new Map<string, FakeWindow>();
  const log: string[] = [];
  const focus = (w: FakeWindow) => { for (const other of windows.values()) other.focused = false; w.focused = true; };
  const handle = (w: FakeWindow): CaptureWindowHandle => ({
    isVisible: async () => windows.get(w.label) === w && w.visible,
    unminimize: async () => { w.minimized = false; },
    show: async () => { w.visible = true; },
    // The platform focuses what is there; a hidden window takes the focus and stays unseen.
    setFocus: async () => { log.push("focus"); focus(w); },
    destroy: async () => { log.push("destroy"); if (windows.get(w.label) === w) windows.delete(w.label); },
  });
  const api: CaptureWindowApi = {
    find: async (label) => { const w = windows.get(label); return w ? handle(w) : null; },
    create: async (label) => {
      const there = windows.get(label);
      if (there) {
        log.push("create-refused");
        // A window on its way out gives its label back a moment later.
        if (there.closing) windows.delete(label);
        throw new Error(`a window with label \`${label}\` already exists`);
      }
      log.push("create");
      const w: FakeWindow = { label, visible: true, minimized: false, focused: false, text: "", closing: false };
      windows.set(label, w);
      focus(w);
    },
    wait: async () => undefined,
  };
  /** What `getCurrentWindow().close()` in the capture window ends in. */
  const closeFromInside = (label: string) => {
    const w = windows.get(label);
    if (!w) return;
    const hides = opts.rule === "fixed" ? mayHideOnClose(label, opts.tray) : opts.tray;
    if (hides) { w.visible = false; w.focused = false; } else windows.delete(label);
  };
  const capture = () => windows.get(CAPTURE_WINDOW_LABEL);
  return { api, windows, log, closeFromInside, capture };
}

type World = ReturnType<typeof platform>;

/** The ways the first capture window can end, and whether its text is still unwritten afterwards. */
const OUTCOMES: { name: string; act: (world: World) => void; keepsText: boolean }[] = [
  { name: "written (Enter, then the window closes)", act: (w) => { w.capture()!.text = "milk"; w.closeFromInside(CAPTURE_WINDOW_LABEL); }, keepsText: false },
  { name: "discarded with Esc", act: (w) => { w.capture()!.text = "half"; w.closeFromInside(CAPTURE_WINDOW_LABEL); }, keepsText: false },
  { name: "closed with its x", act: (w) => w.closeFromInside(CAPTURE_WINDOW_LABEL), keepsText: false },
  { name: "left: the focus went to another window", act: (w) => { const c = w.capture()!; c.text = "a thought"; c.focused = false; }, keepsText: true },
  { name: "refused by the central window (the text stays)", act: (w) => { w.capture()!.text = "refused"; w.capture()!.focused = false; }, keepsText: true },
  { name: "still writing (no answer yet)", act: (w) => { w.capture()!.text = "on its way"; w.capture()!.focused = false; }, keepsText: true },
  { name: "minimised by the system", act: (w) => { const c = w.capture()!; c.text = "kept"; c.minimized = true; c.focused = false; }, keepsText: true },
];

beforeEach(() => resetQuickCaptureForTest());

describe.each([
  { tray: true, rule: "fixed" as const },
  { tray: false, rule: "fixed" as const },
  { tray: true, rule: "old-build" as const },
])("the shortcut, pressed again (tray icon: $tray, close rule: $rule)", ({ tray, rule }) => {
  it.each(OUTCOMES)("brings the capture window back after it was $name", async ({ act, keepsText }) => {
    const world = platform({ tray, rule });
    await openCaptureWindow(world.api);
    const first = world.capture()!;
    act(world);
    const before = first.text;

    await openCaptureWindow(world.api);

    const now = world.capture();
    expect(now, "a capture window is there").toBeDefined();
    expect([...world.windows.keys()].filter((l) => l === CAPTURE_WINDOW_LABEL)).toHaveLength(1);
    expect(now!.visible, "on screen").toBe(true);
    expect(now!.minimized, "not minimised").toBe(false);
    expect(now!.focused, "focused").toBe(true);
    if (keepsText) {
      // Not written yet: the same window, with what was typed.
      expect(now).toBe(first);
      expect(now!.text).toBe(before);
    } else {
      // Gone, or out of sight with an old text: a new, empty window.
      expect(now).not.toBe(first);
      expect(now!.text).toBe("");
    }
  });

  it("opens it as often as it is pressed, every way of ending in turn", async () => {
    const world = platform({ tray, rule });
    for (let round = 0; round < 3; round += 1) {
      for (const outcome of OUTCOMES) {
        await openCaptureWindow(world.api);
        const c = world.capture()!;
        expect(c.visible && c.focused).toBe(true);
        outcome.act(world);
        // Whatever stayed open is closed for the next round.
        if (outcome.keepsText) world.closeFromInside(CAPTURE_WINDOW_LABEL);
      }
    }
    await openCaptureWindow(world.api);
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
  });
});

describe("the opener on its own", () => {
  it("does not replace an open window: no second creation, no destroy", async () => {
    const world = platform({ tray: true, rule: "fixed" });
    await openCaptureWindow(world.api);
    world.capture()!.focused = false;
    world.log.length = 0;
    await openCaptureWindow(world.api);
    expect(world.log).toEqual(["focus"]);
  });

  it("waits for a window on its way out instead of focusing nothing", async () => {
    const world = platform({ tray: true, rule: "fixed" });
    // The last window was told to close, its label is not free yet, and the list no longer reports it.
    world.windows.set(CAPTURE_WINDOW_LABEL, { label: CAPTURE_WINDOW_LABEL, visible: false, minimized: false, focused: false, text: "old", closing: true });
    const find = world.api.find;
    let finds = 0;
    world.api.find = async (label) => (finds++ === 0 ? null : find(label));
    await openCaptureWindow(world.api);
    expect(world.log).toContain("create-refused");
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
  });

  it("two presses in quick succession make one window", async () => {
    const world = platform({ tray: true, rule: "fixed" });
    await Promise.all([openCaptureWindow(world.api), openCaptureWindow(world.api)]);
    expect(world.log.filter((entry) => entry === "create")).toHaveLength(1);
    expect(world.log).not.toContain("create-refused");
    expect(world.capture()).toMatchObject({ visible: true, focused: true });
  });

  it("gives up with the platform's reason when the window never comes up", async () => {
    const api: CaptureWindowApi = { find: async () => null, create: async () => { throw new Error("no display"); }, wait: async () => undefined };
    await expect(openCaptureWindow(api)).rejects.toThrow("no display");
    // And the next press is not stuck behind the failed one.
    const world = platform({ tray: true, rule: "fixed" });
    await openCaptureWindow(world.api);
    expect(world.capture()).toBeDefined();
  });
});
