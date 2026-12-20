import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * The phone's download window comes from the core (sync throughput, lever
 * A1): `PHONE_DOWNLOAD_WINDOW` sits next to the desktop's default in
 * packages/core/src/sync/SyncWorker.ts, and the phone passes it as it is.
 * A number written here again would let the two shells drift apart unseen.
 */
const SOURCE = readFileSync(join(__dirname, "syncService.ts"), "utf8");

describe("the phone's download window", () => {
  it("is the core's PHONE_DOWNLOAD_WINDOW, not a number of its own", () => {
    expect.hasAssertions();
    expect(SOURCE).toMatch(/new sync\.SyncWorker\([^{]*\{\s*(?:\/\/[^\n]*\n\s*)*\.\.\.sync\.PHONE_DOWNLOAD_WINDOW,/);
    expect(SOURCE).not.toMatch(/downloadConcurrency\s*:/);
    expect(SOURCE).not.toMatch(/downloadBufferBytes\s*:/);
  });
});
