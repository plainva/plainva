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

  it("holds the account after a 503 that says how long or a provider's throttle, but still does not repeat a write", async () => {
    for (const [status, named, headers] of [[503, false, { "Retry-After": "1" }], [403, true, {}]] as const) {
      const time = manualTime();
      const brake = new RateBrake(time.now, () => 0);
      const write = vi.fn().mockResolvedValue(res(status, headers));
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

  it("a 503 without Retry-After holds no other request and is tried 4 times, however much the account is served (F-A4-2)", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const broken = vi.fn(async () => { brake.noteServed(); return res(503); });
    const out = fetchWithRetry(broken, "read", { brake, sleep: time.sleep, random: () => 0 });
    await flush();
    // After the first 503 the account is not held: another request goes at once.
    expect(broken).toHaveBeenCalledTimes(1);
    expect(brake.remaining()).toBe(0);
    const meanwhile = vi.fn().mockResolvedValue(res(200));
    const between = fetchWithRetry(meanwhile, "read", { brake, sleep: time.sleep });
    await flush();
    expect(meanwhile).toHaveBeenCalledTimes(1);
    expect((await between).status).toBe(200);
    for (let i = 0; i < 6; i++) { await flush(); time.advance(1000); }
    expect((await out).status).toBe(503);
    expect(broken).toHaveBeenCalledTimes(4);
    expect(brake.remaining()).toBe(0);
    const other = vi.fn().mockResolvedValue(res(200));
    expect((await fetchWithRetry(other, "read", { brake, sleep: time.sleep })).status).toBe(200);
    expect(time.parked).toEqual([]);
  });

  it("a 5xx is not the account's progress: a paced request then counts its attempts (F-A4-4)", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const elsewhere = vi.fn().mockResolvedValue(res(500));
    let calls = 0;
    const paced = vi.fn(async () => {
      calls++;
      // Another request of the account meets a 500 while this one is paced.
      await fetchWithRetry(elsewhere, "write", { brake, sleep: time.sleep });
      return res(429, { "Retry-After": "1" });
    });
    const out = fetchWithRetry(paced, "read", { brake, sleep: time.sleep });
    for (let i = 0; i < 8; i++) { await flush(); time.advance(1000); }
    expect((await out).status).toBe(429);
    expect(calls).toBe(4);
    expect(brake.progress()).toBe(0);
  });

  it("an abort ends a hold at once and sends nothing more (F-A4-1)", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    brake.noteThrottled(BRAKE_MAX_HOLD_MS);
    const controller = new AbortController();
    const held = vi.fn().mockResolvedValue(res(200));
    const out = fetchWithRetry(held, "read", { brake, sleep: time.sleep, signal: controller.signal });
    const settled = out.then(() => "answered", (e: Error) => e.name);
    await flush();
    expect(time.parked.map(p => p.ms)).toEqual([BRAKE_MAX_HOLD_MS]);
    controller.abort();
    // Settled with the clock unmoved: the hold did not run out.
    expect(await settled).toBe("AbortError");
    expect(held).not.toHaveBeenCalled();
  });

  it("an abort ends the backoff after a 429 and a 5xx too, and an aborted signal sends nothing (F-A4-1)", async () => {
    for (const [status, brake] of [[429, new RateBrake(() => 0, () => 0)], [503, undefined], [429, undefined]] as const) {
      const time = manualTime();
      const controller = new AbortController();
      const call = vi.fn().mockResolvedValue(res(status));
      const settled = fetchWithRetry(call, "read", { brake, sleep: time.sleep, signal: controller.signal })
        .then(() => "answered", (e: Error) => e.name);
      await flush();
      expect(call).toHaveBeenCalledTimes(1);
      controller.abort();
      expect(await settled).toBe("AbortError");
      expect(call).toHaveBeenCalledTimes(1);
    }
    const controller = new AbortController();
    controller.abort();
    const never = vi.fn().mockResolvedValue(res(200));
    await expect(fetchWithRetry(never, "write", { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(never).not.toHaveBeenCalled();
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
