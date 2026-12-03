import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSync } from "vite";
import { scanShownEvents } from "../../../scripts/guards/shownEventsFollow.mjs";

/**
 * The phone's run of the guard "what a surface shows of the calendar follows the writes on their way" (c5 review,
 * round 3, rule 5): the same reading as `apps/desktop/src/shownEventsFollowWrites.test.ts`, here so that a change
 * only on the phone runs it in the phone's pre-commit.
 */
describe("every surface that lists appointments follows the writes on their way — on the phone too", () => {
  it("names no caller that does not listen to the store and to a sync", () => {
    const { deaf, callers } = scanShownEvents(resolve(__dirname, "../../.."), parseSync as never);
    expect(deaf).toEqual([]);
    expect(callers).toBeGreaterThanOrEqual(4);
  });
});
