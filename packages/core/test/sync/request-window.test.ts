import { afterEach, describe, expect, it } from "vitest";
import { fetchWithRetry } from "../../src/sync/httpRetry.js";
import { RateBrake, WINDOW_CEILING, WINDOW_GROWTH_EVERY, WINDOW_START, rateBrakeFor, resetRateBrakesForTests } from "../../src/sync/rateBrake.js";
import { DriveSyncTarget } from "../../src/sync/DriveSyncTarget.js";
import { DropboxSyncTarget } from "../../src/sync/DropboxSyncTarget.js";
import { OneDriveSyncTarget } from "../../src/sync/OneDriveSyncTarget.js";
import { S3SyncTarget } from "../../src/sync/S3SyncTarget.js";
import { WebDavSyncTarget } from "../../src/sync/WebDavSyncTarget.js";
import { TransferCancelledError } from "../../src/sync/transferTimeout.js";

/**
 * The account's window (sync throughput, B2): how many requests of one
 * service account are on their way at once, how it grows and shrinks, and
 * that after a hold the waiting requests do not all go at once.
 */

/** A clock that moves only when someone sleeps. */
function clock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms: number) => { t += ms; await Promise.resolve(); } };
}

/** A service whose answers the test hands out one by one. */
function heldService() {
  const open: Array<{ answer: (status: number, headers?: Record<string, string>) => void }> = [];
  let inFlight = 0;
  let most = 0;
  let sent = 0;
  const fetch = () => {
    sent++;
    inFlight++;
    most = Math.max(most, inFlight);
    return new Promise<Response>((resolve) => {
      open.push({
        answer: (status, headers = {}) => {
          inFlight--;
          resolve(new Response(status === 204 ? null : "x", { status, headers }));
        },
      });
    });
  };
  const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  return {
    fetch,
    open,
    settle,
    get inFlight() { return inFlight; },
    get most() { return most; },
    get sent() { return sent; },
    /** Answers the oldest open request. */
    async next(status = 200, headers?: Record<string, string>) {
      await settle();
      const one = open.shift();
      if (!one) throw new Error("no request is open");
      one.answer(status, headers);
      await settle();
    },
  };
}

afterEach(() => resetRateBrakesForTests());

describe("the account's window (sync throughput, B2)", () => {
  it("lets no more than the start of the window go at once, and the next goes when an answer comes", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    const service = heldService();
    const all = Array.from({ length: 10 }, () => fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep }));
    await service.settle();
    expect(service.inFlight).toBe(WINDOW_START);
    await service.next();
    expect(service.inFlight).toBe(WINDOW_START);
    expect(service.sent).toBe(WINDOW_START + 1);
    while (service.open.length > 0) await service.next();
    await Promise.all(all);
    expect(service.most).toBe(WINDOW_START);
    expect(brake.inFlight()).toBe(0);
  });

  it("gives a place back when reading the answer's headers throws (review 2 of sync-durchsatz B)", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    const broken = async () => {
      const res = new Response("x", { status: 200 });
      Object.defineProperty(res, "headers", { value: { get: () => { throw new Error("broken headers"); } } });
      return res;
    };
    for (let i = 0; i < WINDOW_START + 1; i++) {
      await expect(fetchWithRetry(broken, "read", { brake, sleep: c.sleep })).rejects.toThrow("broken headers");
    }
    expect(brake.inFlight()).toBe(0);
    await expect(fetchWithRetry(async () => new Response("x", { status: 200 }), "read", { brake, sleep: c.sleep })).resolves.toBeInstanceOf(Response);
  });

  it("grows by one for every served answer until the first throttle, then by one for every few, never past the ceiling", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    brake.allowUpTo(16);
    const ok = async () => new Response("x", { status: 200 });
    await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(WINDOW_START + 1);
    for (let i = 0; i < 2; i++) await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(WINDOW_START + 3);
    // A throttle halves (7 to 3); from then on it takes a few answers per step.
    await fetchWithRetry(async () => new Response(null, { status: 429 }), "write", { brake, sleep: c.sleep, maxAttempts: 1 });
    expect(brake.windowSize()).toBe(3);
    for (let i = 0; i < WINDOW_GROWTH_EVERY - 1; i++) await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(3);
    await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(4);
    for (let i = 0; i < WINDOW_GROWTH_EVERY * 40; i++) await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(16);
  });

  it("is at sixteen after twelve answers when the ceiling allows it (a listing that sends sixteen at once)", async () => {
    expect.hasAssertions();
    const brake = new RateBrake(() => 0, () => 0);
    brake.allowUpTo(16);
    for (let i = 0; i < 12; i++) brake.noteServed();
    expect(brake.windowSize()).toBe(16);
  });

  it("without a ceiling stays at the start", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    const ok = async () => new Response("x", { status: 200 });
    for (let i = 0; i < WINDOW_GROWTH_EVERY * 4; i++) await fetchWithRetry(ok, "read", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(WINDOW_START);
  });

  it("halves once for a burst of refusals that met one limit, and again for a refusal sent after that", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    brake.allowUpTo(8);
    for (let i = 0; i < 4; i++) brake.noteServed();
    expect(brake.windowSize()).toBe(8);
    const service = heldService();
    const all = Array.from({ length: 8 }, () => fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep, maxAttempts: 1 }));
    await service.settle();
    expect(service.inFlight).toBe(8);
    // Four answers of the same round: one halving.
    for (let i = 0; i < 4; i++) await service.next(429);
    expect(brake.windowSize()).toBe(4);
    while (service.open.length > 0) await service.next();
    await Promise.all(all);
    // A request sent after the halving halves again.
    const again = fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep, maxAttempts: 1 });
    await service.next(429);
    await again;
    expect(brake.windowSize()).toBe(2);
  });

  it("never goes below one", async () => {
    expect.hasAssertions();
    const brake = new RateBrake(() => 0, () => 0);
    for (let i = 0; i < 10; i++) brake.noteThrottled(0);
    expect(brake.windowSize()).toBe(1);
  });

  it("halves on a 503 that says how long, not on a 503 without it nor on a 500", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    const answer = (status: number, headers: Record<string, string> = {}) => async () => new Response("x", { status, headers });
    await fetchWithRetry(answer(503), "write", { brake, sleep: c.sleep });
    await fetchWithRetry(answer(500), "write", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(WINDOW_START);
    await fetchWithRetry(answer(503, { "Retry-After": "1" }), "write", { brake, sleep: c.sleep });
    expect(brake.windowSize()).toBe(WINDOW_START / 2);
  });

  it("after a hold lets only the window go, and the others one by one as answers come", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    brake.allowUpTo(16);
    const service = heldService();
    // A throttle while nothing is on its way: a hold of 5 s, the window halved to 2.
    brake.noteThrottled(5_000);
    expect(brake.windowSize()).toBe(2);
    const all = Array.from({ length: 12 }, () => fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep }));
    await service.settle();
    expect(service.inFlight).toBe(2);
    // The window grows back as answers are served, never past what it is.
    while (service.open.length > 0) {
      expect(service.inFlight).toBeLessThanOrEqual(brake.windowSize());
      await service.next();
    }
    await Promise.all(all);
    expect(service.sent).toBe(12);
    // From 2 it grows by one for every few answers: 12 requests never see more than 3.
    expect(service.most).toBeLessThanOrEqual(3);
  });

  it("ends a wait for a place at once on an abort, takes no place, and the others go on", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    const service = heldService();
    const first = Array.from({ length: WINDOW_START }, () => fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep }));
    const control = new AbortController();
    const waiting = fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep, signal: control.signal });
    const after = fetchWithRetry(service.fetch, "read", { brake, sleep: c.sleep });
    await service.settle();
    expect(service.sent).toBe(WINDOW_START);
    control.abort();
    await expect(waiting).rejects.toBeInstanceOf(TransferCancelledError);
    await service.next();
    expect(service.sent).toBe(WINDOW_START + 1);
    while (service.open.length > 0) await service.next();
    await Promise.all([...first, after]);
    expect(brake.inFlight()).toBe(0);
  });

  it("gives the place back when a request fails on the network", async () => {
    expect.hasAssertions();
    const c = clock();
    const brake = new RateBrake(c.now, () => 0);
    await expect(fetchWithRetry(async () => { throw new TypeError("network down"); }, "write", { brake, sleep: c.sleep })).rejects.toThrow("network down");
    await expect(fetchWithRetry(async () => { throw new TypeError("network down"); }, "read", { brake, sleep: c.sleep, maxAttempts: 2 })).rejects.toThrow("network down");
    expect(brake.inFlight()).toBe(0);
  });

  it("lets two targets of one account share the larger ceiling", () => {
    expect.hasAssertions();
    const a = rateBrakeFor("drive:client", 16);
    const b = rateBrakeFor("drive:client", 8);
    expect(a).toBe(b);
    for (let i = 0; i < WINDOW_GROWTH_EVERY * 20; i++) a.noteServed();
    expect(a.windowSize()).toBe(16);
  });

  it.each([
    ["Google Drive", "drive:cid", WINDOW_CEILING.drive, () => new DriveSyncTarget({ clientId: "cid", clientSecret: "s", refreshToken: "r", rootFolderId: "root-id" }, fetch)],
    ["OneDrive", "onedrive:cid", WINDOW_CEILING.onedrive, () => new OneDriveSyncTarget({ clientId: "cid", refreshToken: "r", accessToken: "a" }, fetch)],
    ["Dropbox", "dropbox:key", WINDOW_CEILING.dropbox, () => new DropboxSyncTarget({ appKey: "key", refreshToken: "r", accessToken: "a" }, fetch)],
    ["S3", "s3:store.example:9000/bucket", WINDOW_CEILING.s3, () => new S3SyncTarget({ endpoint: "http://store.example:9000", region: "us-east-1", bucket: "bucket", accessKeyId: "k", secretAccessKey: "s" }, fetch)],
    ["WebDAV", "webdav:https://dav.example", WINDOW_CEILING.webdav, () => new WebDavSyncTarget({ url: "https://dav.example/remote.php/webdav", user: "u", pass: "p" }, fetch)],
  ] as const)("%s lets its account's window grow to its ceiling", (_name, scope, ceiling, make) => {
    expect.hasAssertions();
    make();
    const brake = rateBrakeFor(scope);
    for (let i = 0; i < 200; i++) brake.noteServed();
    expect(brake.windowSize()).toBe(ceiling);
    expect(ceiling).toBeGreaterThan(WINDOW_START);
  });
});
