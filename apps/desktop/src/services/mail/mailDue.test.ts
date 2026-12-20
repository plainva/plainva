import { describe, expect, it } from "vitest";
import { onWindowBackFromHidden, type AppWindowSight } from "./mailDue";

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
});

/** Lets the window's promised answers come in. */
const settle = () => new Promise((r) => setTimeout(r, 0));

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
