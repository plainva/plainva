import { describe, expect, it } from "vitest";
import { drawnColumnWidth, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, tableColumnLayout } from "@plainva/ui";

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
});
