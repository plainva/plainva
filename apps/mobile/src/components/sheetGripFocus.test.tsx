// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { returnsFocusTo, SheetGrip } from "./SheetGrip";
import { registerSheet } from "../services/sheetStack";

/**
 * A closing sheet gives the focus back to what opened it — without a side
 * effect: never to a field that brings up the keyboard, and not while another
 * sheet is open (coordination, review of mail-list-view-menu-nachzug, F4).
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

let root: Root;
let host: HTMLDivElement;
let outside: HTMLDivElement;
beforeEach(() => {
  outside = document.createElement("div");
  document.body.appendChild(outside);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  outside.remove();
});

/**
 * Opens a sheet with `opener` focused, closes it, and says where the focus is then.
 * `byKeyboard` stands for the engine's `:focus-visible` (jsdom does not track how a focus came).
 */
async function openAndClose(opener: HTMLElement, { byKeyboard = true } = {}): Promise<Element | null> {
  outside.appendChild(opener);
  const matches = opener.matches.bind(opener);
  Object.defineProperty(opener, "matches", {
    value: (selector: string) => (selector === ":focus-visible" ? byKeyboard && document.activeElement === opener : matches(selector)),
  });
  opener.focus();
  act(() => root.render(<div className="m-sheet"><SheetGrip onClose={() => {}} /><button type="button">row</button></div>));
  // The sheet's own row takes the focus, and closing takes it away with the sheet.
  (host.querySelector("button") as HTMLButtonElement).focus();
  act(() => root.render(<></>));
  await settle();
  return document.activeElement;
}

describe("a closing sheet and the focus", () => {
  it("goes back to the button that opened it from the keyboard", async () => {
    const button = document.createElement("button");
    expect(await openAndClose(button)).toBe(button);
  });

  it("does not go back to a button that was tapped: a tap leaves no focus a person follows", async () => {
    const button = document.createElement("button");
    expect(await openAndClose(button, { byKeyboard: false })).not.toBe(button);
  });

  it("does not go back to a field that brings up the keyboard, nor into the editor", async () => {
    for (const make of [
      () => document.createElement("input"),
      () => Object.assign(document.createElement("input"), { type: "search" }),
      () => document.createElement("textarea"),
      () => document.createElement("select"),
      () => {
        const editor = document.createElement("div");
        editor.setAttribute("contenteditable", "true");
        editor.tabIndex = 0;
        return editor;
      },
    ]) {
      const opener = make();
      expect(await openAndClose(opener), opener.outerHTML).not.toBe(opener);
    }
  });

  it("does not go back while another sheet is open", async () => {
    const button = document.createElement("button");
    const other = registerSheet(() => {});
    try {
      expect(await openAndClose(button)).not.toBe(button);
    } finally {
      other();
    }
  });

  it("names a control that opens no keyboard, and nothing else", () => {
    const checkbox = Object.assign(document.createElement("input"), { type: "checkbox" });
    expect(returnsFocusTo(checkbox)).toBe(checkbox);
    expect(returnsFocusTo(document.createElement("input"))).toBeNull();
    const inEditor = document.createElement("span");
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.appendChild(inEditor);
    expect(returnsFocusTo(inEditor)).toBeNull();
    expect(returnsFocusTo(document.body)).toBeNull();
    expect(returnsFocusTo(null)).toBeNull();
  });
});
