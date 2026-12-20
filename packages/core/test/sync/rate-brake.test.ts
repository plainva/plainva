import { describe, expect, it, vi } from "vitest";
import { fetchWithRetry } from "../../src/sync/httpRetry.js";
import { BRAKE_MAX_HOLD_MS, RateBrake, rateBrakeFor, resetRateBrakesForTests } from "../../src/sync/rateBrake.js";

const res = (status: number, headers: Record<string, string> = {}) =>
  ({ status, headers: { get: (k: string) => headers[k] ?? null } }) as unknown as Response;

/** A clock that only moves when a test moves it, and sleeps a test releases by hand. */
function manualTime() {
  let t = 0;
  const parked: { ms: number; release: () => void }[] = [];
  return {
    now: () => t,
    parked,
    sleep: (ms: number) => new Promise<void>(release => parked.push({ ms, release })),
    /** Moves the clock and releases every parked sleep. */
    advance(ms: number) {
      t += ms;
      for (const p of parked.splice(0)) p.release();
    },
  };
}

const flush = () => new Promise<void>(r => setImmediate(r));

describe("rate brake (sync throughput, lever A4)", () => {
  it("holds a request of the same account that starts while another one was throttled", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const a = vi.fn().mockResolvedValueOnce(res(429, { "Retry-After": "2" })).mockResolvedValue(res(200));
    const b = vi.fn().mockResolvedValue(res(200));
    const first = fetchWithRetry(a, "read", { brake, sleep: time.sleep });
    await flush();
    expect(time.parked.map(p => p.ms)).toEqual([2000]);
    const second = fetchWithRetry(b, "write", { brake, sleep: time.sleep });
    await flush();
    // The second request has not gone out: it holds for the same 2 s.
    expect(b).not.toHaveBeenCalled();
    expect(time.parked.map(p => p.ms)).toEqual([2000, 2000]);
    time.advance(2000);
    expect((await first).status).toBe(200);
    expect((await second).status).toBe(200);
    expect(a).toHaveBeenCalledTimes(2);
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("without Retry-After holds 1 s, doubles per throttle without a success between, and caps the hold", () => {
    let t = 0;
    const brake = new RateBrake(() => t, () => 0);
    expect(brake.noteThrottled(null)).toBe(1000);
    t += 1000;
    expect(brake.noteThrottled(null)).toBe(2000);
    t += 2000;
    expect(brake.noteThrottled(null)).toBe(4000);
    for (let i = 0; i < 10; i++) { t += BRAKE_MAX_HOLD_MS; brake.noteThrottled(null); }
    expect(brake.remaining()).toBe(BRAKE_MAX_HOLD_MS);
    t += BRAKE_MAX_HOLD_MS;
    brake.noteServed();
    expect(brake.noteThrottled(null)).toBe(1000);
  });

  it("caps a long Retry-After and never shortens a hold", () => {
    let t = 0;
    const brake = new RateBrake(() => t, () => 0);
    expect(brake.noteThrottled(600_000)).toBe(BRAKE_MAX_HOLD_MS);
    expect(brake.noteThrottled(1000)).toBe(BRAKE_MAX_HOLD_MS);
    t += 5000;
    expect(brake.remaining()).toBe(BRAKE_MAX_HOLD_MS - 5000);
  });

  it("does not count a throttle against the attempts while the account is served meanwhile", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    // Refused six times; each time another request of the account was served
    // while this one was in flight.
    let refusals = 0;
    const paced = vi.fn(async () => {
      if (refusals < 6) { refusals++; brake.noteServed(); return res(429, { "Retry-After": "1" }); }
      return res(200);
    });
    const out = fetchWithRetry(paced, "write", { brake, sleep: time.sleep });
    for (let i = 0; i < 6; i++) { await flush(); time.advance(1000); }
    expect((await out).status).toBe(200);
    expect(paced).toHaveBeenCalledTimes(7);
  });

  it("gives up after the attempts when nothing of the account is served", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const refused = vi.fn().mockResolvedValue(res(429, { "Retry-After": "1" }));
    const out = fetchWithRetry(refused, "read", { brake, sleep: time.sleep });
    for (let i = 0; i < 4; i++) { await flush(); time.advance(1000); }
    expect((await out).status).toBe(429);
    expect(refused).toHaveBeenCalledTimes(4);
  });

  it("holds the account after a 503 or a provider's throttle, but still does not repeat a write", async () => {
    for (const [status, named] of [[503, false], [403, true]] as const) {
      const time = manualTime();
      const brake = new RateBrake(time.now, () => 0);
      const write = vi.fn().mockResolvedValue(res(status));
      const throttledResponse = async (r: Response) => named && r.status === 403;
      expect((await fetchWithRetry(write, "write", { brake, sleep: time.sleep, throttledResponse })).status).toBe(status);
      expect(write).toHaveBeenCalledTimes(1);
      expect(brake.remaining()).toBe(1000);
      const next = vi.fn().mockResolvedValue(res(200));
      const later = fetchWithRetry(next, "read", { brake, sleep: time.sleep });
      await flush();
      expect(next).not.toHaveBeenCalled();
      time.advance(1000);
      expect((await later).status).toBe(200);
    }
  });

  it("repeats a read the provider names as throttled after the hold", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const read = vi.fn().mockResolvedValueOnce(res(403)).mockResolvedValue(res(200));
    const named = async (r: Response) => r.status === 403;
    const out = fetchWithRetry(read, "read", { brake, sleep: time.sleep, throttledResponse: named, retryableReadResponse: named });
    await flush();
    expect(time.parked.map(p => p.ms)).toEqual([1000]);
    time.advance(1000);
    expect((await out).status).toBe(200);
  });

  it("gives one brake per scope", () => {
    resetRateBrakesForTests();
    expect(rateBrakeFor("drive:a")).toBe(rateBrakeFor("drive:a"));
    expect(rateBrakeFor("drive:a")).not.toBe(rateBrakeFor("drive:b"));
  });
});
