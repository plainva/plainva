import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onWindowBackFromHidden, RESIZE_QUIET_MS, type AppWindowSight } from "./mailDue";

/** A document whose visibility the test sets. */
function fakeDocument(start: DocumentVisibilityState) {
  const target = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  target.visibilityState = start;
  const set = (state: DocumentVisibilityState) => {
    target.visibilityState = state;
    target.dispatchEvent(new Event("visibilitychange"));
  };
  return { doc: target as unknown as Document, set };
}

describe("the desktop's word that the mail may be stale (review of mail-abruf, F10)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("comes once each time the window is back from hidden, and not when it never went", () => {
    const { doc, set } = fakeDocument("visible");
    let calls = 0;
    const stop = onWindowBackFromHidden(() => calls++, doc);

    set("visible");
    expect(calls).toBe(0);
    set("hidden");
    expect(calls).toBe(0);
    set("visible");
    expect(calls).toBe(1);
    set("visible");
    expect(calls).toBe(1);
    set("hidden");
    set("hidden");
    set("visible");
    expect(calls).toBe(2);

    stop();
    set("hidden");
    set("visible");
    expect(calls).toBe(2);
  });

  it("comes for a window that opened hidden, when it is first shown", () => {
    const { doc, set } = fakeDocument("hidden");
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc);
    set("visible");
    expect(calls).toBe(1);
  });

  it("comes once when the window is back from the tray, which WebView2 does not report", async () => {
    const { doc } = fakeDocument("visible");
    const win = fakeWindow();
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc, win.sight);
    await settle();

    win.hideToTray();
    await settle();
    expect(calls).toBe(0);
    win.show(); // the tray's `show_main` or `bringWindowForward`: shown, then focused
    await settle();
    expect(calls).toBe(1);
    win.focus();
    await settle();
    expect(calls).toBe(1);
  });

  it("comes once when the window is back from minimised, as Tauri reports it", async () => {
    const { doc } = fakeDocument("visible");
    const win = fakeWindow();
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc, win.sight);
    await settle();

    win.minimise();
    await settle();
    expect(calls).toBe(0);
    win.restore();
    await settle();
    expect(calls).toBe(1);
  });

  it("reads once per return when the web view reports it too, and not on a focus that never went away", async () => {
    const { doc, set } = fakeDocument("visible");
    const win = fakeWindow();
    let calls = 0;
    const stop = onWindowBackFromHidden(() => calls++, doc, win.sight);
    await settle();

    win.focus(); // switching between windows says nothing about the mailbox
    win.resize();
    await settle();
    expect(calls).toBe(0);

    win.minimise();
    set("hidden");
    await settle();
    win.restore();
    set("visible");
    await settle();
    expect(calls).toBe(1);

    stop();
    win.minimise();
    await settle();
    win.restore();
    await settle();
    expect(calls).toBe(1);
  });

  it("counts only the answer to its latest question, so an answer out of turn marks nothing (review N9)", async () => {
    const { doc } = fakeDocument("visible");
    // A window whose answers the test hands out by hand, in any order.
    const answers: Array<(state: { minimised: boolean; visible: boolean }) => void> = [];
    let focusHandler: (focused: boolean) => void = () => undefined;
    const ask = () => {
      let give!: (state: { minimised: boolean; visible: boolean }) => void;
      const state = new Promise<{ minimised: boolean; visible: boolean }>((resolve) => (give = resolve));
      answers.push(give);
      return state;
    };
    // One question asks both (`look` asks `isMinimized` and then `isVisible` at once).
    let latest = ask();
    answers.length = 0;
    const sight: AppWindowSight = {
      isMinimized: () => (latest = ask()).then((s) => s.minimised),
      isVisible: () => latest.then((s) => s.visible),
      onResized: () => Promise.resolve(() => undefined),
      onFocusChanged: (f) => {
        focusHandler = f;
        return Promise.resolve(() => undefined);
      },
      onHiddenToTray: () => Promise.resolve(() => undefined),
    };
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc, sight);
    await settle();

    focusHandler(true); // question 1, asked while the window was being minimised
    await settle();
    focusHandler(true); // question 2, the window is back and in front
    await settle();
    answers[1]({ minimised: false, visible: true });
    await settle();
    answers[0]({ minimised: true, visible: false }); // the older answer comes in last
    await settle();
    expect(calls).toBe(0);

    focusHandler(true); // an ordinary focus: the window never went
    await settle();
    answers[2]({ minimised: false, visible: true });
    await settle();
    expect(calls).toBe(0);
  });

  it("asks where the window stands once after dragging an edge, not on every resize (review N10)", async () => {
    const { doc } = fakeDocument("visible");
    const win = fakeWindow();
    let asked = 0;
    const counted: AppWindowSight = { ...win.sight, isMinimized: () => (asked++, win.sight.isMinimized()) };
    onWindowBackFromHidden(() => undefined, doc, counted);
    await settle();

    for (let i = 0; i < 100; i++) {
      win.resize();
      await vi.advanceTimersByTimeAsync(10);
    }
    await settle();
    expect(asked).toBe(1);
  });

  it("does not take an answer \"visible\" that comes after the window went to the tray as its return (review N15)", async () => {
    const { doc } = fakeDocument("visible");
    let give: (visible: boolean) => void = () => undefined;
    let focusHandler: (focused: boolean) => void = () => undefined;
    let trayHandler: () => void = () => undefined;
    let visibleNow = true;
    let handOut = true;
    const sight: AppWindowSight = {
      isMinimized: async () => false,
      // Answered by hand while `handOut`, at once afterwards.
      isVisible: () => (handOut ? new Promise<boolean>((resolve) => (give = resolve)) : Promise.resolve(visibleNow)),
      onResized: () => Promise.resolve(() => undefined),
      onFocusChanged: (f) => ((focusHandler = f), Promise.resolve(() => undefined)),
      onHiddenToTray: (f) => ((trayHandler = f), Promise.resolve(() => undefined)),
    };
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc, sight);
    await settle();

    focusHandler(true); // a question, asked while the window is still in front
    await settle();
    visibleNow = false;
    trayHandler(); // the window goes to the tray before the answer comes
    give(true); // the answer to the question asked before: "visible"
    await settle();
    expect(calls).toBe(0);

    handOut = false;
    visibleNow = true;
    focusHandler(true); // the window back from the tray
    await settle();
    expect(calls).toBe(1);
  });

  it("asks where the window stands after the LAST resize of a stream, so one that ends minimised is seen (review N15)", async () => {
    const { doc } = fakeDocument("visible");
    const win = fakeWindow();
    let calls = 0;
    onWindowBackFromHidden(() => calls++, doc, win.sight);
    await settle();

    // Dragging an edge, and the stream ends with the window minimised, without a focus in between.
    for (let i = 0; i < 20; i++) {
      win.resize();
      await vi.advanceTimersByTimeAsync(10);
    }
    win.minimise();
    await settle();
    expect(calls).toBe(0);
    win.restore();
    await settle();
    expect(calls).toBe(1);
  });
});

/** Lets the window's promised answers come in, after the resize has rested. */
const settle = () => vi.advanceTimersByTimeAsync(RESIZE_QUIET_MS + 10);

/** A Tauri window the test moves: what `tauriWindowSight` would report. */
function fakeWindow() {
  let minimised = false;
  let visible = true;
  const resized = new Set<() => void>();
  const focused = new Set<(f: boolean) => void>();
  const tray = new Set<() => void>();
  const on = <T,>(set: Set<T>, f: T) => {
    set.add(f);
    return Promise.resolve(() => void set.delete(f));
  };
  const sight: AppWindowSight = {
    isMinimized: async () => minimised,
    isVisible: async () => visible,
    onResized: (f) => on(resized, f),
    onFocusChanged: (f) => on(focused, f),
    onHiddenToTray: (f) => on(tray, f),
  };
  const fire = <T extends unknown[]>(set: Set<(...a: T) => void>, ...a: T) => set.forEach((f) => f(...a));
  return {
    sight,
    hideToTray() {
      visible = false;
      fire(tray);
      fire(focused, false);
    },
    show() {
      visible = true;
      fire(focused, true);
    },
    focus: () => fire(focused, true),
    resize: () => fire(resized),
    minimise() {
      minimised = true;
      fire(resized);
      fire(focused, false);
    },
    restore() {
      minimised = false;
      fire(resized);
      fire(focused, true);
    },
  };
}
