import { describe, expect, it } from "vitest";
import { REFUSED_SIGN_IN_RETRY_MS, SYNC_BACKOFF_CAP_MS, refusedSignInRetryDelayMs, syncBackoffDelayMs } from "../../src/sync/retryPause.js";
import { PIM_REFUSED_RETRY_MS, pimRefusedRetryDelayMs } from "../../src/pim/PimWorker.js";

/**
 * The pauses are shared by the calendar accounts, the settings-only sync and
 * the file sync's cap (`retryPause.ts`). Held here, so a later change to the
 * one file is a decision about all three ways, never a quiet one.
 */
describe("the shared pauses before a sync asks again on its own", () => {
  const HOUR = 60 * 60 * 1000;

  it("a refused sign-in: after 1, 6 and 24 hours, and 24 hours from then on", () => {
    expect([...REFUSED_SIGN_IN_RETRY_MS]).toEqual([HOUR, 6 * HOUR, 24 * HOUR]);
    expect([0, 1, 2, 3, 4, 10].map(refusedSignInRetryDelayMs)).toEqual([HOUR, HOUR, 6 * HOUR, 24 * HOUR, 24 * HOUR, 24 * HOUR]);
  });

  it("the calendar accounts follow the same plan, not a copy of it", () => {
    expect(PIM_REFUSED_RETRY_MS).toBe(REFUSED_SIGN_IN_RETRY_MS);
    expect(pimRefusedRetryDelayMs).toBe(refusedSignInRetryDelayMs);
  });

  it("a failure that may pass: the interval doubled per failure, at most five minutes", () => {
    expect(SYNC_BACKOFF_CAP_MS).toBe(5 * 60 * 1000);
    expect([0, 1, 2, 3, 4, 5, 20].map((n) => syncBackoffDelayMs(15_000, n))).toEqual([15_000, 30_000, 60_000, 120_000, 240_000, 300_000, 300_000]);
  });
});
