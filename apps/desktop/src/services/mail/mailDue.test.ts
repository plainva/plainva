import { describe, expect, it } from "vitest";
import { onWindowBackFromHidden } from "./mailDue";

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
});
