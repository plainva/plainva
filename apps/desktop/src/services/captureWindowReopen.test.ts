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
 * central window hides, and only with a tray icon), and it can hide the whole
 * application the way macOS does (Cmd+H): then no window of it reports itself
 * visible, ordering one to the front does not bring the application back, and
 * focusing one does nothing (tao's `set_focus` acts only on a visible window).
 * Each time the window has to be there once, on screen, focused, and empty
 * unless it still holds a text that was not written yet.
 */

vi.mock("@plainva/ui/i18n", () => ({ default: { t: (key: string) => key } }));
vi.mock("./settingsStore", () => ({ getSettingsStore: async () => ({ get: async () => undefined, set: async () => undefined, save: async () => undefined }) }));

import { CAPTURE_WINDOW_LABEL, openCaptureWindow, resetQuickCaptureForTest, type CaptureWindowApi, type CaptureWindowHandle } from "./quickCapture";

/** The rule of `src-tauri/src/tray.rs`, `may_hide_on_close`, as the platform applies it. */
const mayHideOnClose = (label: string, trayActive: boolean) => trayActive && label === "main";

interface FakeWindow { label: string; visible: boolean; minimized: boolean; focused: boolean; text: string; closing: boolean }

function platform(opts: { tray: boolean }) {
  const windows = new Map<string, FakeWindow>();
  const log: string[] = [];
  const app = { hidden: false };
  const onScreen = (w: FakeWindow) => windows.get(w.label) === w && w.visible && !app.hidden;
  const focus = (w: FakeWindow) => { for (const other of windows.values()) other.focused = false; w.focused = true; };
  const handle = (w: FakeWindow): CaptureWindowHandle => ({
    // NSWindow.isVisible: NO while the application is hidden.
    isVisible: async () => onScreen(w),
    unminimize: async () => { w.minimized = false; },
    // makeKeyAndOrderFront: orders the window in, does not unhide the application.
    show: async () => { w.visible = true; },
    // tao's set_focus (0.37.1, platform_impl/macos/window.rs:675-683): only a
    // window on screen and not minimised is made key.
    setFocus: async () => { log.push("focus"); if (onScreen(w) && !w.minimized) focus(w); },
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
    showApp: async () => { log.push("show-app"); app.hidden = false; },
  };
  /** What `getCurrentWindow().close()` in the capture window ends in. */
  const closeFromInside = (label: string) => {
    const w = windows.get(label);
    if (!w) return;
    if (mayHideOnClose(label, opts.tray)) { w.visible = false; w.focused = false; } else windows.delete(label);
  };
  /** Cmd+H, "Hide Others", Option-click in the Dock: every window of the application goes out of sight. */
  const hideApp = () => { app.hidden = true; for (const w of windows.values()) w.focused = false; };
  const capture = () => windows.get(CAPTURE_WINDOW_LABEL);
  return { api, windows, log, app, onScreen, closeFromInside, hideApp, capture };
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
  { name: "left with a text, then Plainva hidden as a whole (macOS Cmd+H)", act: (w) => { w.capture()!.text = "behind Cmd+H"; w.hideApp(); }, keepsText: true },
  { name: "refused, then hidden with the other applications (Hide Others)", act: (w) => { w.capture()!.text = "refused, hidden"; w.hideApp(); }, keepsText: true },
];

beforeEach(() => resetQuickCaptureForTest());

describe.each([{ tray: true }, { tray: false }])("the shortcut, pressed again (tray icon: $tray)", ({ tray }) => {
  it.each(OUTCOMES)("brings the capture window back after it was $name", async ({ act, keepsText }) => {
    const world = platform({ tray });
    await openCaptureWindow(world.api);
    const first = world.capture()!;
    act(world);
    const before = first.text;

    await openCaptureWindow(world.api);

    const now = world.capture();
    expect(now, "a capture window is there").toBeDefined();
    expect([...world.windows.keys()].filter((l) => l === CAPTURE_WINDOW_LABEL)).toHaveLength(1);
    expect(world.onScreen(now!), "on screen").toBe(true);
    expect(now!.minimized, "not minimised").toBe(false);
    expect(now!.focused, "focused").toBe(true);
    if (keepsText) {
      // Not written yet: the same window, with what was typed.
      expect(now).toBe(first);
      expect(now!.text).toBe(before);
    } else {
      // Closed for real: a new, empty window.
      expect(now).not.toBe(first);
      expect(now!.text).toBe("");
    }
  });

  it("opens it as often as it is pressed, every way of ending in turn", async () => {
    const world = platform({ tray });
    for (let round = 0; round < 3; round += 1) {
      for (const outcome of OUTCOMES) {
        await openCaptureWindow(world.api);
        const c = world.capture()!;
        expect(world.onScreen(c) && c.focused).toBe(true);
        outcome.act(world);
        // Whatever stayed open is closed for the next round.
        if (outcome.keepsText) world.closeFromInside(CAPTURE_WINDOW_LABEL);
      }
    }
    await openCaptureWindow(world.api);
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
    expect(world.app.hidden).toBe(false);
  });
});

describe("the opener on its own", () => {
  it("does not replace an open window: no second creation", async () => {
    const world = platform({ tray: true });
    await openCaptureWindow(world.api);
    world.capture()!.focused = false;
    world.log.length = 0;
    await openCaptureWindow(world.api);
    expect(world.log).toEqual(["show-app", "focus"]);
  });

  it("never brings back a window that was closed and waits, hidden, to be destroyed (macOS, finding 2026-12-19)", async () => {
    const world = platform({ tray: false });
    // Closed a moment ago: hidden, still listed, destroyed in a moment (src-tauri/src/window_retire.rs).
    const old: FakeWindow = { label: CAPTURE_WINDOW_LABEL, visible: false, minimized: false, focused: false, text: "", closing: true };
    world.windows.set(CAPTURE_WINDOW_LABEL, old);
    let polls = 0;
    world.api.retiring = async () => world.windows.get(CAPTURE_WINDOW_LABEL) === old;
    world.api.wait = async () => {
      // The backend destroys it after its wait.
      if (++polls === 4) world.windows.delete(CAPTURE_WINDOW_LABEL);
    };
    await openCaptureWindow(world.api);
    expect(old.visible).toBe(false);
    expect(world.log).toEqual(["show-app", "create"]);
    expect(world.capture()).not.toBe(old);
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
  });

  it("does not wait when the backend cannot say whether a window waits to go", async () => {
    const world = platform({ tray: false });
    let waits = 0;
    world.api.retiring = async () => {
      throw new Error("no answer");
    };
    const wait = world.api.wait;
    world.api.wait = async (ms) => {
      waits += 1;
      await wait(ms);
    };
    await openCaptureWindow(world.api);
    expect(waits).toBe(0);
    expect(world.capture()).toMatchObject({ visible: true, focused: true });
  });

  it("waits for a window on its way out instead of focusing nothing", async () => {
    const world = platform({ tray: true });
    // The last window was told to close, its label is not free yet, and the list no longer reports it.
    world.windows.set(CAPTURE_WINDOW_LABEL, { label: CAPTURE_WINDOW_LABEL, visible: false, minimized: false, focused: false, text: "old", closing: true });
    const find = world.api.find;
    let finds = 0;
    world.api.find = async (label) => (finds++ === 0 ? null : find(label));
    await openCaptureWindow(world.api);
    expect(world.log).toContain("create-refused");
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
  });

  it("brings a hidden application back before it focuses its window, and keeps the text", async () => {
    const world = platform({ tray: true });
    await openCaptureWindow(world.api);
    const first = world.capture()!;
    first.text = "typed, then Cmd+H";
    world.hideApp();
    world.log.length = 0;
    await openCaptureWindow(world.api);
    expect(world.log).toEqual(["show-app", "focus"]);
    expect(world.capture()).toBe(first);
    expect(world.capture()).toMatchObject({ focused: true, text: "typed, then Cmd+H" });
  });

  it("never replaces a window that is still out of sight, even when the application cannot be shown", async () => {
    const world = platform({ tray: true });
    await openCaptureWindow(world.api);
    const first = world.capture()!;
    first.text = "not lost";
    world.hideApp();
    world.api.showApp = async () => { throw new Error("not allowed"); };
    world.log.length = 0;
    await openCaptureWindow(world.api);
    expect(world.log).not.toContain("create");
    expect(world.log).not.toContain("create-refused");
    expect(world.capture()).toBe(first);
    expect(first.text).toBe("not lost");
  });

  it("asks again when a window cannot say whether it is visible (it is on its way out)", async () => {
    const world = platform({ tray: true });
    // The last window is going: its first answer is an error, then it is gone.
    world.windows.set(CAPTURE_WINDOW_LABEL, { label: CAPTURE_WINDOW_LABEL, visible: true, minimized: false, focused: false, text: "sent", closing: true });
    const dying = world.windows.get(CAPTURE_WINDOW_LABEL)!;
    const find = world.api.find;
    world.api.find = async (label) => {
      const h = await find(label);
      if (!h || world.windows.get(label) !== dying) return h;
      return { ...h, isVisible: async () => { world.windows.delete(label); throw new Error("the window is gone"); } };
    };
    await openCaptureWindow(world.api);
    expect(world.capture()).not.toBe(dying);
    expect(world.capture()).toMatchObject({ visible: true, focused: true, text: "" });
  });

  it("brings a window forward on the last round even if it never answers whether it is visible", async () => {
    const world = platform({ tray: true });
    await openCaptureWindow(world.api);
    const first = world.capture()!;
    first.focused = false;
    const find = world.api.find;
    world.api.find = async (label) => {
      const h = await find(label);
      return h && { ...h, isVisible: async () => { throw new Error("no answer"); } };
    };
    await openCaptureWindow(world.api);
    expect(world.capture()).toBe(first);
    expect(first.focused).toBe(true);
  });

  it("two presses in quick succession make one window", async () => {
    const world = platform({ tray: true });
    await Promise.all([openCaptureWindow(world.api), openCaptureWindow(world.api)]);
    expect(world.log.filter((entry) => entry === "create")).toHaveLength(1);
    expect(world.log).not.toContain("create-refused");
    expect(world.capture()).toMatchObject({ visible: true, focused: true });
  });

  it("gives up with the platform's reason when the window never comes up", async () => {
    const api: CaptureWindowApi = { find: async () => null, create: async () => { throw new Error("no display"); }, wait: async () => undefined, showApp: async () => undefined };
    await expect(openCaptureWindow(api)).rejects.toThrow("no display");
    // And the next press is not stuck behind the failed one.
    const world = platform({ tray: true });
    await openCaptureWindow(world.api);
    expect(world.capture()).toBeDefined();
  });
});
