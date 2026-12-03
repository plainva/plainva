import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { scanDayArithmetic } from "../../../scripts/guards/dayArithmetic.mjs";

/**
 * The phone's run of the day guard (c5 review, round 3, rule 5): the same reading as
 * `apps/desktop/src/dayArithmetic.test.ts` (`scripts/guards/dayArithmetic.mjs`), here so that a change only on the
 * phone runs it in the phone's pre-commit.
 */
const ROOT = resolve(__dirname, "../../..");

describe("a day is two day keys, never start plus 24 hours — on the phone too", () => {
  it("finds no unnamed day in milliseconds, no day start plus minutes, and every site calls its day helpers", async () => {
    const scan = await scanDayArithmetic(ROOT);
    expect(scan.unnamed).toEqual([]);
    expect(scan.stale).toEqual([]);
    expect(scan.grid).toEqual([]);
    expect(scan.missing).toEqual([]);
  });
});
