import { describe, expect, it } from "vitest";
import { PIM_PROVIDER_IDS } from "../src/pim/types.ts";
import { hasFixedTimes, PIM_PROVIDER_FIXED_TIMES } from "../src/pim/providerTimes.ts";

// Whose times are fixed instants (anker-nach-zonenwechsel, review 2026-12-30, F9): every provider is a decision, and
// one the list does not know is never "fixed".
describe("hasFixedTimes", () => {
  it("names every provider", () => {
    expect.hasAssertions();
    expect(Object.keys(PIM_PROVIDER_FIXED_TIMES).sort()).toEqual([...PIM_PROVIDER_IDS].sort());
  });

  it("is true only for a known provider of instants", () => {
    expect.hasAssertions();
    expect(PIM_PROVIDER_IDS.filter((p) => hasFixedTimes(p))).toEqual(["google", "microsoft", "device"]);
    for (const other of [undefined, "", "caldav", "icloud", "toString", "__proto__", "constructor"]) expect(hasFixedTimes(other), String(other)).toBe(false);
  });
});
