// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import i18n from "@plainva/ui/i18n";
import { ColumnWidthSection, ColumnWidthSheet } from "./ColumnWidthSection";
import { closeTopSheet, openSheetCount } from "../../services/sheetStack";

/**
 * "Width in this view" (maintainer 2026-12-29, mockup
 * Spaltenbreite_Telefon_setzen_2026-12-29): which chip is marked, what a pick
 * hands the screen to write, and that a pick that changes nothing hands it
 * nothing - the screen writes the file only from `onPick`.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  await i18n.changeLanguage("en");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const chips = () => Array.from(host.querySelectorAll<HTMLElement>(".pv-chip")).map((c) => ({ text: c.textContent, on: c.classList.contains("is-on") }));
const press = async (text: string) => {
  const chip = Array.from(host.querySelectorAll<HTMLButtonElement>("button.pv-chip")).find((c) => c.textContent === text);
  if (!chip) throw new Error(`no chip ${text}`);
  await act(async () => chip.click());
};
const mount = async (widths: unknown, onPick = vi.fn()) => {
  await act(async () => root.render(<ColumnWidthSection column="status" widths={widths} onPick={onPick} />));
  return onPick;
};

describe("width in this view", () => {
  it("marks Automatic where the view keeps no width, with the hint of the steps", async () => {
    expect.hasAssertions();
    await mount(undefined);
    expect(chips()).toEqual([
      { text: "Automatic", on: true },
      { text: "Narrow · 80", on: false },
      { text: "Medium · 140", on: false },
      { text: "Wide · 220", on: false },
    ]);
    expect(host.textContent).toContain("Width in this view");
    expect(host.textContent).toContain("Applies to this view only. With “Automatic” the column is sized by its content.");
  });

  it("marks the step the column is drawn with", async () => {
    expect.hasAssertions();
    await mount({ status: 140, owner: 80 });
    expect(chips().filter((c) => c.on)).toEqual([{ text: "Medium · 140", on: true }]);
  });

  it("shows a width that is no step as its own marked chip, a label that does nothing, with its hint", async () => {
    expect.hasAssertions();
    await mount({ status: 173 });
    expect(chips()).toEqual([
      { text: "Automatic", on: false },
      { text: "Narrow · 80", on: false },
      { text: "Medium · 140", on: false },
      { text: "Wide · 220", on: false },
      { text: "Custom · 173 px", on: true },
    ]);
    expect(host.querySelector('[data-testid="column-width-custom"]')?.tagName).toBe("SPAN");
    expect(host.textContent).toContain("A custom width, for example dragged on the desktop. A step replaces it, “Automatic” removes it.");
  });

  it("hands a step's width or null to write, and nothing for a pick that changes nothing", async () => {
    expect.hasAssertions();
    const onPick = await mount({ status: 140 });
    await press("Medium · 140");
    expect(onPick).not.toHaveBeenCalled();
    await press("Wide · 220");
    await press("Automatic");
    expect(onPick.mock.calls).toEqual([[220], [null]]);

    const none = await mount(undefined, vi.fn());
    await press("Automatic");
    expect(none).not.toHaveBeenCalled();
    await press("Narrow · 80");
    expect(none.mock.calls).toEqual([[80]]);
  });

  it("the name column's sheet holds only the width, titled with the column", async () => {
    expect.hasAssertions();
    const onPick = vi.fn();
    await act(async () => root.render(<ColumnWidthSheet column="file.name" label="Name" widths={{ "file.name": 173 }} onPick={onPick} onClose={() => {}} />));
    expect(host.querySelector(".m-sheet-title")?.textContent).toBe("Column: Name");
    expect(host.querySelectorAll(".m-sectionlabel")).toHaveLength(1);
    await press("Narrow · 80");
    expect(onPick.mock.calls).toEqual([[80]]);
  });

  it("is a dialog on the sheet stack: Back closes the sheet and nothing below it, and writes nothing", async () => {
    expect.hasAssertions();
    const onPick = vi.fn();
    const onClose = vi.fn();
    await act(async () => root.render(<ColumnWidthSheet column="file.name" label="Name" widths={undefined} onPick={onPick} onClose={onClose} />));
    expect(host.querySelector(".m-sheet")?.getAttribute("role")).toBe("dialog");
    expect(host.querySelector(".m-sheet")?.getAttribute("aria-label")).toBe("Column: Name");
    expect(openSheetCount()).toBe(1);
    // The Back handler (App.tsx) asks the stack first and stops when a sheet took the press.
    let consumed = false;
    await act(async () => { consumed = closeTopSheet(); });
    expect(consumed).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });
});
