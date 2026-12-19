import { describe, expect, it } from "vitest";
import { run, type Provider, type Scenario } from "../../scripts/perf/sync-throughput.js";

/**
 * The sync throughput measurement itself (scripts/perf/sync-throughput.ts) on
 * a small vault: every scenario ends with device and remote holding the same
 * files, byte for byte, and the requests it counts are the ones the targets
 * send today. A change that moves a count fails here first — on purpose: the
 * number is then a finding to read, not noise.
 */
const NO_NET = { name: "none", latencyMs: 0 };

async function once(provider: Provider, scenario: Scenario, notes = 40) {
  return run({ provider, scenario, shell: "desktop", notes, net: NO_NET, bridgeMs: 0, seed: 7 });
}

describe("sync throughput tool", () => {
  it.each(["webdav", "drive"] as Provider[])("%s: down, up and the follow-up cycles end in the same files on both sides", async (provider) => {
    for (const scenario of ["down", "up", "mixed-down", "follow-down", "follow-up"] as Scenario[]) {
      const res = await once(provider, scenario);
      expect({ scenario, same: res.same, difference: res.difference }).toEqual({ scenario, same: true, difference: undefined });
      expect(res.files).toBeGreaterThan(0);
    }
  }, 120_000);

  it("counts one download per pulled file on both providers", async () => {
    const dav = await once("webdav", "down");
    expect(dav.net.byKind.download).toBe(dav.files);
    const drive = await once("drive", "down");
    expect(drive.net.byKind.download).toBe(drive.files);
  }, 60_000);

  it("counts what a first upload sends per new file: WebDAV one PUT, Drive a name lookup and a multipart create", async () => {
    const dav = await once("webdav", "up");
    // 40 notes in folders the server does not hold yet: the folder is made
    // before the first PUT into it (lever A3), never after a 409 — one PUT per
    // file, one MKCOL per folder level ("Area 0", "Area 0/Topic 0" and
    // "Area 0/Topic 1"), none for a level made before.
    expect(dav.net.byKind.upload).toBe(dav.files);
    expect(dav.net.byKind.mkcol).toBe(3);
    const drive = await once("drive", "up");
    expect(drive.net.byKind["upload-new"]).toBe(drive.files);
    expect(drive.net.byKind.lookup).toBeGreaterThanOrEqual(drive.files);
  }, 60_000);

  it("pulls on the phone with four downloads in flight, as on the desktop (lever A1)", async () => {
    for (const shell of ["phone", "desktop"] as const) {
      const res = await run({ provider: "drive", scenario: "down", shell, notes: 40, net: { name: "lan", latencyMs: 20 }, bridgeMs: 0, seed: 7 });
      expect({ shell, same: res.same, peak: res.net.peakInFlight }).toEqual({ shell, same: true, peak: 4 });
    }
  }, 60_000);

  it("pulls under a rate limit with sixteen downloads in flight without stopping, the account held as one (lever A4)", async () => {
    // 20 requests a second, a burst of 5, Retry-After 1 s: before the brake,
    // each request met the limit on its own and three refused files in a row
    // stopped the pull.
    const res = await run({
      provider: "drive", scenario: "down", shell: "desktop", notes: 60, seed: 7, bridgeMs: 0, downloadConcurrency: 16,
      net: { name: "throttled", latencyMs: 10, throttle: { requestsPerSec: 20, burst: 5, retryAfterSec: 1 } },
    });
    expect({ same: res.same, errors: res.errors }).toEqual({ same: true, errors: [] });
    expect(res.net.refused).toBeGreaterThan(0);
  }, 60_000);
});
