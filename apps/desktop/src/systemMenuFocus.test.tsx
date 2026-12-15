// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MENU_BLUR_MS, heldFieldBlur, installSystemMenuFocusGuard, releaseHeldFieldBlur } from "@plainva/ui";

/**
 * A field keeps its edit while the system's own text menu stands over it
 * (GitHub issue 118, Linux, 07.12.2026). WebKitGTK's menu takes the keyboard
 * as it opens: the field gets a blur while it stays the active element, and
 * the table cell closed on it — "Copy" found no selection, "Paste" no field.
 * Measured in WebKitGTK 2.52 (the engine of the Linux shell): the right-click
 * gives mousedown and contextmenu, the menu's focus change a blur with the
 * field still active (no focusout), the menu closing a focus. jsdom moves no
 * focus for a dispatched event, which is exactly that state.
 */

let uninstall: () => void = () => {};
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  uninstall = installSystemMenuFocusGuard(window);
});
afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

/** A field like the table cell: it ends its edit on a native blur. */
function nativeField() {
  const field = document.createElement("textarea");
  field.value = "typed but not yet written";
  const ends: string[] = [];
  field.addEventListener("blur", () => ends.push(field.value));
  document.body.appendChild(field);
  field.focus();
  return { field, ends };
}

const rightClick = (field: HTMLElement, prevent = false) => {
  field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 2 }));
  field.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 2 }));
  const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
  if (prevent) menu.preventDefault();
  field.dispatchEvent(menu);
};
/** The window loses the focus: the field gets a blur and stays the active element. */
const focusLeavesWindow = (field: HTMLElement) => {
  field.dispatchEvent(new FocusEvent("blur"));
  field.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
};
/** The window has the focus back, and so has the field. */
const focusReturns = (field: HTMLElement) => {
  window.dispatchEvent(new FocusEvent("focus"));
  field.dispatchEvent(new FocusEvent("focus"));
  field.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
};

describe("the system's text menu over a field", () => {
  it("leaves the field its edit while the menu has the keyboard, and after it", async () => {
    const { field, ends } = nativeField();
    rightClick(field);
    focusLeavesWindow(field);
    expect(ends).toEqual([]);
    expect(heldFieldBlur()).toBe(field);
    focusReturns(field);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heldFieldBlur()).toBeNull();
    expect(ends).toEqual([]);
    // Later the field is left for real: it ends its edit once, as always.
    field.dispatchEvent(new FocusEvent("blur"));
    expect(ends).toEqual(["typed but not yet written"]);
  });

  it("holds the blur of a React field and its focus coming back, so it neither closes nor reopens", async () => {
    const seen: string[] = [];
    function Cell() {
      const [open, setOpen] = useState(true);
      return open
        ? <input data-testid="cell" defaultValue="Anna" onFocus={() => seen.push("focus")} onBlur={() => { seen.push("blur"); setOpen(false); }} />
        : <span data-testid="closed" />;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | null = null;
    await act(async () => {
      root = createRoot(host);
      root.render(<Cell />);
    });
    const field = host.querySelector<HTMLInputElement>("[data-testid=cell]")!;
    field.focus();
    seen.length = 0;
    rightClick(field);
    await act(async () => focusLeavesWindow(field));
    await act(async () => focusReturns(field));
    expect(seen).toEqual([]);
    expect(host.querySelector("[data-testid=cell]")).not.toBeNull();
    await act(async () => root!.unmount());
  });

  it("hands the blur over when the window comes back without the field getting the focus", async () => {
    const { field, ends } = nativeField();
    rightClick(field);
    focusLeavesWindow(field);
    vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
    window.dispatchEvent(new FocusEvent("focus"));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ends).toEqual(["typed but not yet written"]);
    expect(heldFieldBlur()).toBeNull();
  });

  it.each([
    ["the page goes", () => window.dispatchEvent(new Event("pagehide"))],
    ["the page is hidden", () => {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    }],
    ["the app leaves", () => releaseHeldFieldBlur()],
  ])("writes what was typed when %s while the menu holds the blur", (_when, leave) => {
    const { field, ends } = nativeField();
    rightClick(field);
    focusLeavesWindow(field);
    expect(ends).toEqual([]);
    leave();
    expect(ends).toEqual(["typed but not yet written"]);
    // Once: a second release finds nothing held.
    releaseHeldFieldBlur();
    expect(ends).toHaveLength(1);
  });

  it("lets the blur through when the focus moves on inside the page", () => {
    const { field, ends } = nativeField();
    rightClick(field);
    focusLeavesWindow(field);
    vi.spyOn(document, "activeElement", "get").mockReturnValue(document.body);
    field.dispatchEvent(new FocusEvent("blur"));
    expect(ends).toEqual(["typed but not yet written"]);
    expect(heldFieldBlur()).toBeNull();
  });
});

describe("every other way a field loses the focus writes as before", () => {
  it("a window switch without a right-click", () => {
    const { field, ends } = nativeField();
    focusLeavesWindow(field);
    expect(ends).toEqual(["typed but not yet written"]);
  });

  it("a window switch long after a right-click", () => {
    const { field, ends } = nativeField();
    const now = vi.spyOn(performance, "now").mockReturnValue(1000);
    rightClick(field);
    now.mockReturnValue(1000 + MENU_BLUR_MS + 1);
    focusLeavesWindow(field);
    expect(ends).toEqual(["typed but not yet written"]);
  });

  it("a right-click whose menu is Plainva's own (it prevented the system's)", () => {
    const { field, ends } = nativeField();
    rightClick(field, true);
    focusLeavesWindow(field);
    expect(ends).toEqual(["typed but not yet written"]);
  });

  it("a press or a key after the right-click", () => {
    for (const after of [new MouseEvent("pointerdown", { bubbles: true }), new KeyboardEvent("keydown", { bubbles: true, key: "Tab" })]) {
      const { field, ends } = nativeField();
      rightClick(field);
      field.dispatchEvent(after);
      focusLeavesWindow(field);
      expect(ends).toEqual(["typed but not yet written"]);
      field.remove();
    }
  });

  it("a right-click into a field that did not have the focus", () => {
    const { field, ends } = nativeField();
    const other = document.createElement("textarea");
    document.body.appendChild(other);
    rightClick(other);
    focusLeavesWindow(field);
    expect(ends).toEqual(["typed but not yet written"]);
  });
});

describe("a hold never outlasts the person coming back (review of 07.12., follow-up 6)", () => {
  // An engine that sends the field no focus when the window returns: the field
  // is still the active element, so the window's return hands nothing over.
  const windowReturnsWithoutFieldFocus = () => window.dispatchEvent(new FocusEvent("focus"));

  it.each([
    ["a key", (field: HTMLElement) => field.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "a" }))],
    ["a press", (field: HTMLElement) => field.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }))],
    ["an input", (field: HTMLElement) => field.dispatchEvent(new Event("input", { bubbles: true }))],
  ])("ends at %s without a blur, and a later window switch writes", async (_what, act) => {
    const { field, ends } = nativeField();
    rightClick(field);
    focusLeavesWindow(field);
    windowReturnsWithoutFieldFocus();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(heldFieldBlur()).toBe(field);
    act(field);
    expect(heldFieldBlur()).toBeNull();
    expect(ends, "ending the hold gives the field no blur").toEqual([]);
    // Much later a real window switch: written as always.
    focusLeavesWindow(field);
    expect(ends).toEqual(["typed but not yet written"]);
  });
});

describe("what the guard hands over and to whom", () => {
  it("hands a React field its blur as focusout, so it ends its edit when the page goes", async () => {
    const seen: string[] = [];
    function Cell() {
      const [open, setOpen] = useState(true);
      return open ? <input data-testid="cell" defaultValue="Anna" onBlur={() => { seen.push("blur"); setOpen(false); }} /> : <span data-testid="closed" />;
    }
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | null = null;
    await act(async () => { root = createRoot(host); root.render(<Cell />); });
    const field = host.querySelector<HTMLInputElement>("[data-testid=cell]")!;
    field.focus();
    rightClick(field);
    await act(async () => focusLeavesWindow(field));
    expect(seen).toEqual([]);
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    expect(seen).toEqual(["blur"]);
    expect(host.querySelector("[data-testid=closed]")).not.toBeNull();
    await act(async () => root!.unmount());
  });

  it("holds nothing for an editor that is not a text field (CodeMirror's content)", () => {
    const editor = document.createElement("div");
    editor.contentEditable = "true";
    editor.tabIndex = 0;
    const blurs: string[] = [];
    editor.addEventListener("blur", () => blurs.push("blur"));
    document.body.appendChild(editor);
    editor.focus();
    rightClick(editor);
    focusLeavesWindow(editor);
    expect(blurs).toEqual(["blur"]);
    expect(heldFieldBlur()).toBeNull();
  });
});
