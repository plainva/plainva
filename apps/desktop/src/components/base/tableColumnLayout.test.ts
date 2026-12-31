import { describe, expect, it } from "vitest";
import { COLUMN_WIDTH_STEPS, columnWidthChoice, columnWidthPickChanges, drawnColumnWidth, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, pulledColumnWidth, RESIZE_DEAD_ZONE, resizedColumnWidth, tableColumnLayout } from "@plainva/ui";

// The one layout both database tables draw stored column widths with
// (packages/ui/src/base/tableColumnLayout.ts). What the browser makes of it is
// measured in e2e/baseColumnWidths.spec.ts (desktop, Chromium and WebKit) and
// apps/mobile/e2e-prod/base-column-widths.spec.ts (phone).
describe("tableColumnLayout", () => {
  const cols = ["file.name", "status", "owner"];

  it("draws no width while no shown column has one", () => {
    expect(tableColumnLayout(cols, {})).toEqual({ widths: {}, exactWidth: undefined });
    expect(tableColumnLayout(cols, undefined)).toEqual({ widths: {}, exactWidth: undefined });
    // A width of a column that is not shown changes nothing.
    expect(tableColumnLayout(cols, { hidden: 300 })).toEqual({ widths: {}, exactWidth: undefined });
  });

  it("draws every stored width; the table fills its pane until every column has one", () => {
    expect(tableColumnLayout(cols, { status: 300 })).toEqual({ widths: { status: 300 }, exactWidth: undefined });
    expect(tableColumnLayout(cols, { "file.name": 200, status: 100, owner: 120 })).toEqual({
      widths: { "file.name": 200, status: 100, owner: 120 },
      // Every column has its width: the table is as wide as they are, not the pane.
      exactWidth: 420,
    });
    expect(tableColumnLayout([], {}).exactWidth).toBeUndefined();
  });

  it("draws a hand-edited value within bounds and ignores what is not a width", () => {
    expect(drawnColumnWidth(10)).toBe(MIN_COLUMN_WIDTH);
    expect(drawnColumnWidth(1)).toBe(MIN_COLUMN_WIDTH);
    expect(drawnColumnWidth(MIN_COLUMN_WIDTH - 1)).toBe(MIN_COLUMN_WIDTH);
    expect(drawnColumnWidth(99999)).toBe(MAX_COLUMN_WIDTH);
    expect(drawnColumnWidth("250")).toBe(250);
    expect(drawnColumnWidth(180.6)).toBe(181);
    for (const bad of [0, -5, NaN, Infinity, "", "wide", null, true, {}]) expect(drawnColumnWidth(bad)).toBeUndefined();
    expect(tableColumnLayout(cols, { status: "wide", owner: 150 }).widths).toEqual({ owner: 150 });
    expect(tableColumnLayout(cols, { status: 10 }).widths).toEqual({ status: MIN_COLUMN_WIDTH });
    expect(tableColumnLayout(cols, [300])).toEqual({ widths: {}, exactWidth: undefined });
    // A key from the prototype is never a stored width.
    expect(tableColumnLayout(["constructor"], {})).toEqual({ widths: {}, exactWidth: undefined });
  });

  it("a resize pulls by the pointer's travel, never below the narrowest width", () => {
    expect(pulledColumnWidth(150, 37)).toBe(187);
    expect(pulledColumnWidth(150, -23.4)).toBe(127);
    expect(pulledColumnWidth(150, -400)).toBe(MIN_COLUMN_WIDTH);
    expect(pulledColumnWidth(70, -11)).toBe(MIN_COLUMN_WIDTH);
    // Stored: what is drawn when the head needs more than the pull, else the pull.
    expect(resizedColumnWidth(150, -400, 84)).toBe(84);
    expect(resizedColumnWidth(150, -400, 20)).toBe(MIN_COLUMN_WIDTH);
    expect(resizedColumnWidth(150, -400, undefined)).toBe(MIN_COLUMN_WIDTH);
    expect(resizedColumnWidth(150, 37, 186.6)).toBe(187);
    expect(resizedColumnWidth(150, 37, NaN)).toBe(187);
  });

  it("a press that barely moves stores no width (review 2026-12-29, F1)", () => {
    for (const travel of [0, 1, -1, 2.9, -2.9, NaN]) expect(resizedColumnWidth(189, travel, 189)).toBeUndefined();
    expect(resizedColumnWidth(189, RESIZE_DEAD_ZONE, 192)).toBe(192);
    expect(resizedColumnWidth(189, -RESIZE_DEAD_ZONE, 186)).toBe(186);
  });
});

// The phone sets a width by steps in the property's sheet (maintainer
// 2026-12-29, mockup Spaltenbreite_Telefon_setzen_2026-12-29); the desktop by
// pulling. Both write views[i].plainva.widths.
describe("column width steps", () => {
  it("offers narrow, medium and wide at 80, 140 and 220, each a width the table draws as it is", () => {
    expect(COLUMN_WIDTH_STEPS.map((s) => [s.step, s.width])).toEqual([["narrow", 80], ["medium", 140], ["wide", 220]]);
    for (const s of COLUMN_WIDTH_STEPS) expect(drawnColumnWidth(s.width)).toBe(s.width);
  });

  it("names a column without a usable width automatic, a step's width that step, any other width custom", () => {
    expect(columnWidthChoice(undefined, "status")).toEqual({ kind: "auto" });
    expect(columnWidthChoice({}, "status")).toEqual({ kind: "auto" });
    expect(columnWidthChoice({ owner: 140 }, "status")).toEqual({ kind: "auto" });
    expect(columnWidthChoice({ status: "wide" }, "status")).toEqual({ kind: "auto" });
    expect(columnWidthChoice({ status: 0 }, "status")).toEqual({ kind: "auto" });
    expect(columnWidthChoice({ status: 80 }, "status")).toEqual({ kind: "step", step: "narrow", width: 80 });
    expect(columnWidthChoice({ status: 140 }, "status")).toEqual({ kind: "step", step: "medium", width: 140 });
    expect(columnWidthChoice({ status: 220 }, "status")).toEqual({ kind: "step", step: "wide", width: 220 });
    // A pulled width that is no step is shown as it is.
    expect(columnWidthChoice({ status: 173 }, "status")).toEqual({ kind: "custom", width: 173 });
    // Read as the table draws it: a hand-edited text, a fraction, a value below the narrowest width.
    expect(columnWidthChoice({ status: "140" }, "status")).toEqual({ kind: "step", step: "medium", width: 140 });
    expect(columnWidthChoice({ status: 139.6 }, "status")).toEqual({ kind: "step", step: "medium", width: 140 });
    expect(columnWidthChoice({ status: 20 }, "status")).toEqual({ kind: "custom", width: MIN_COLUMN_WIDTH });
    expect(columnWidthChoice({ status: 99999 }, "status")).toEqual({ kind: "custom", width: MAX_COLUMN_WIDTH });
    // A key of the prototype is no column's width.
    expect(columnWidthChoice({}, "constructor")).toEqual({ kind: "auto" });
  });

  it("a pick that changes nothing writes nothing", () => {
    // The step the column is drawn with.
    expect(columnWidthPickChanges({ status: 140 }, "status", 140)).toBe(false);
    expect(columnWidthPickChanges({ status: "140" }, "status", 140)).toBe(false);
    // Automatic where the view keeps no entry for the column.
    expect(columnWidthPickChanges(undefined, "status", null)).toBe(false);
    expect(columnWidthPickChanges({ owner: 80 }, "status", null)).toBe(false);
  });

  it("a step replaces any other width, and automatic removes every entry, also one the table cannot draw", () => {
    expect(columnWidthPickChanges(undefined, "status", 80)).toBe(true);
    expect(columnWidthPickChanges({ status: 173 }, "status", 140)).toBe(true);
    expect(columnWidthPickChanges({ status: 80 }, "status", 220)).toBe(true);
    expect(columnWidthPickChanges({ status: 173 }, "status", null)).toBe(true);
    expect(columnWidthPickChanges({ status: "wide" }, "status", null)).toBe(true);
    expect(columnWidthPickChanges({ status: "wide" }, "status", 220)).toBe(true);
  });
});
