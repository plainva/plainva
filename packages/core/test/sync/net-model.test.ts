import { describe, expect, it } from "vitest";
import { netModel, type NetClock } from "../helpers/netModel.js";

/**
 * The network of the sync throughput measurement (scripts/perf/sync-throughput.ts):
 * what it adds to a request and what it counts. The model runs on a virtual
 * clock here, so the times are exact and no wall clock is read.
 */

/** Time moves only to the next sleep's end, once everything else has run. */
function virtualClock(): NetClock {
  let t = 0;
  const timers: { at: number; wake: () => void }[] = [];
  let scheduled = false;
  const pump = () => {
    scheduled = false;
    if (timers.length === 0) return;
    const at = Math.min(...timers.map((x) => x.at));
    t = at;
    for (const due of timers.filter((x) => x.at === at)) {
      timers.splice(timers.indexOf(due), 1);
      due.wake();
    }
    schedule();
  };
  const schedule = () => {
    if (scheduled || timers.length === 0) return;
    scheduled = true;
    setImmediate(pump);
  };
  return {
    now: () => t,
    sleep: (ms) => (ms <= 0 ? Promise.resolve() : new Promise<void>((wake) => { timers.push({ at: t + ms, wake }); schedule(); })),
  };
}

const answering = (calls: string[]) => async (input: RequestInfo | URL, init?: RequestInit) => {
  calls.push(`${init?.method ?? "GET"} ${new URL(String(input)).pathname}`);
  return new Response(init?.body ? new Uint8Array(await new Response(init.body).arrayBuffer()) : "ok", { status: 200 });
};
const byMethod = (method: string) => ({ kind: method.toLowerCase(), write: method !== "GET" });

describe("net model", () => {
  it("delays each request by its latency, lets requests in flight overlap and counts the time with one in flight once", async () => {
    const calls: string[] = [];
    const clock = virtualClock();
    const net = netModel(answering(calls), { name: "t", latencyMs: 60 }, byMethod, clock);
    await Promise.all([net.fetch("https://x/a"), net.fetch("https://x/b")]);
    expect(clock.now()).toBe(60);
    expect(net.stats.peakInFlight).toBe(2);
    expect(net.stats.busyMs).toBe(60);
    expect(net.stats.byKind.get("get")?.count).toBe(2);
    expect(calls).toEqual(["GET /a", "GET /b"]);
  });

  it("shares one link between requests: two transfers take twice the time of one", async () => {
    const clock = virtualClock();
    const net = netModel(answering([]), { name: "t", latencyMs: 0, bandwidthBytesPerSec: 100_000 }, byMethod, clock);
    const body = new Uint8Array(5_000);
    await Promise.all([net.fetch("https://x/a", { method: "PUT", body }), net.fetch("https://x/b", { method: "PUT", body })]);
    // 5 000 bytes up and the same 5 000 echoed down, twice: 20 000 bytes at 100 000 B/s.
    expect(clock.now()).toBe(200);
    expect(net.stats.bytes).toBe(20_000);
    expect(net.stats.byKind.get("put")?.bytesUp).toBe(10_000);
  });

  it("answers 429 with Retry-After once the rate limit's tokens are gone, without reaching the server", async () => {
    const calls: string[] = [];
    const net = netModel(answering(calls), { name: "t", latencyMs: 0, throttle: { requestsPerSec: 0.001, burst: 2, retryAfterSec: 3 } }, byMethod, virtualClock());
    const answers = [];
    for (const p of ["a", "b", "c"]) answers.push(await net.fetch(`https://x/${p}`));
    expect(answers.map((r) => r.status)).toEqual([200, 200, 429]);
    expect(answers[2]!.headers.get("Retry-After")).toBe("3");
    expect(calls).toEqual(["GET /a", "GET /b"]);
    expect(net.stats.refused).toBe(1);
    expect(net.stats.byKind.get("get")?.refused).toBe(1);
  });

  it("refuses a write while another write is in flight, and lets reads pass", async () => {
    const calls: string[] = [];
    const net = netModel(answering(calls), { name: "t", latencyMs: 40, parallelWrites: { retryAfterSec: 1 } }, byMethod, virtualClock());
    const [first, second, read] = await Promise.all([
      net.fetch("https://x/a", { method: "PUT", body: "1" }),
      net.fetch("https://x/b", { method: "PUT", body: "2" }),
      net.fetch("https://x/c"),
    ]);
    expect([first.status, second.status, read.status]).toEqual([200, 429, 200]);
    expect(calls.sort()).toEqual(["GET /c", "PUT /a"]);
    // One after the other is no parallel write.
    expect((await net.fetch("https://x/b", { method: "PUT", body: "2" })).status).toBe(200);
  });

  it("serves at most `maxConcurrent` requests at once; the others wait in line", async () => {
    const clock = virtualClock();
    const net = netModel(answering([]), { name: "t", latencyMs: 50, maxConcurrent: 1 }, byMethod, clock);
    await Promise.all([net.fetch("https://x/a"), net.fetch("https://x/b"), net.fetch("https://x/c")]);
    expect(clock.now()).toBe(150);
    expect(net.stats.peakInFlight).toBe(3);
  });

  it("starts the counters afresh on reset", async () => {
    const net = netModel(answering([]), { name: "t", latencyMs: 0 }, byMethod, virtualClock());
    await net.fetch("https://x/a");
    net.reset();
    expect(net.stats.requests).toBe(0);
    expect(net.stats.byKind.size).toBe(0);
    expect(net.stats.busyMs).toBe(0);
  });
});
