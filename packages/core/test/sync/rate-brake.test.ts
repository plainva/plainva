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

  it("reads a Retry-After of 0 on a throttle as none: the hold starts at 1 s and doubles (follow-up 3 to A)", async () => {
    let t = 0;
    const brake = new RateBrake(() => t, () => 0);
    expect(brake.noteThrottled(0)).toBe(1000);
    t += 1000;
    expect(brake.noteThrottled(0)).toBe(2000);
    // Through the request: a 429 with `Retry-After: 0` waits each time, also
    // while the account is served meanwhile (which ends the doubling); before,
    // it was asked again at once, up to 20 times.
    const time = manualTime();
    const paced = new RateBrake(time.now, () => 0);
    let refusals = 0;
    const call = vi.fn(async () => {
      if (refusals < 3) { refusals++; paced.noteServed(); return res(429, { "Retry-After": "0" }); }
      return res(200);
    });
    const out = fetchWithRetry(call, "write", { brake: paced, sleep: time.sleep });
    const waits: number[] = [];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 20 && time.parked.length === 0; j++) await flush();
      waits.push(time.parked[0]?.ms ?? 0);
      time.advance(time.parked[0]?.ms ?? 0);
    }
    expect((await out).status).toBe(200);
    expect(waits).toEqual([1000, 1000, 1000]);
  });

  it("holds nothing after a 503 whose Retry-After asks for no wait", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const out = fetchWithRetry(vi.fn().mockResolvedValue(res(503, { "Retry-After": "0" })), "write", { brake, sleep: time.sleep });
    expect((await out).status).toBe(503);
    expect(brake.remaining()).toBe(0);
    expect(brake.windowSize()).toBe(4);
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
      return res(429, { "Retry-After": "1" });
    });
    const out = fetchWithRetry(paced, "read", { brake, sleep: time.sleep });
    // Another request of the account meets a 500 while this one is paced
    // (alongside it, not inside it: a request sent from inside another
    // through the same brake would wait for its own place in the window, B2).
    const others: Promise<Response>[] = [];
    for (let i = 0; i < 8; i++) {
      others.push(fetchWithRetry(elsewhere, "write", { brake, sleep: time.sleep }));
      await flush();
      time.advance(1000);
    }
    expect((await out).status).toBe(429);
    for (let i = 0; i < 8; i++) { await flush(); time.advance(1000); }
    expect((await Promise.all(others)).map((r) => r.status)).toEqual(Array(8).fill(500));
    expect(elsewhere).toHaveBeenCalled();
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

  it("holds the account for as long as a 503 says, and only a 503 (review M18, M20)", async () => {
    for (const status of [503, 500, 502, 504]) {
      const time = manualTime();
      const brake = new RateBrake(time.now, () => 0);
      const call = vi.fn().mockResolvedValue(res(status, { "Retry-After": "5" }));
      expect((await fetchWithRetry(call, "write", { brake, sleep: time.sleep })).status).toBe(status);
      // 5 s as said, not the brake's own first hold of 1 s; a 500, 502 or 504 holds nothing.
      expect([status, brake.remaining()]).toEqual([status, status === 503 ? 5000 : 0]);
    }
  });

  it("an abort that comes while an answer is on its way ends the wait after it at once (review M16)", async () => {
    const time = manualTime();
    const controller = new AbortController();
    // The answer arrives after the abort: the wait before the next attempt
    // begins on a signal that is already aborted.
    const call = vi.fn(async () => { controller.abort(); return res(503); });
    let outcome = "pending";
    void fetchWithRetry(call, "read", { sleep: time.sleep, signal: controller.signal, random: () => 1 })
      .then(() => { outcome = "answered"; }, (e: Error) => { outcome = e.name; });
    for (let i = 0; i < 4; i++) await flush();
    expect(outcome).toBe("AbortError");
    expect(time.parked).toEqual([]);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("leaves no listener on the signal once a wait is over (review M10)", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    const controller = new AbortController();
    let listening = 0;
    const add = controller.signal.addEventListener.bind(controller.signal);
    const remove = controller.signal.removeEventListener.bind(controller.signal);
    vi.spyOn(controller.signal, "addEventListener").mockImplementation((...a: Parameters<AbortSignal["addEventListener"]>) => { listening++; add(...a); });
    vi.spyOn(controller.signal, "removeEventListener").mockImplementation((...a: Parameters<AbortSignal["removeEventListener"]>) => { listening--; remove(...a); });
    const call = vi.fn().mockResolvedValueOnce(res(429, { "Retry-After": "1" })).mockResolvedValueOnce(res(503)).mockResolvedValue(res(200));
    const out = fetchWithRetry(call, "read", { brake, sleep: time.sleep, signal: controller.signal, random: () => 0 });
    for (let i = 0; i < 6; i++) { await flush(); time.advance(1000); }
    expect((await out).status).toBe(200);
    expect(call).toHaveBeenCalledTimes(3);
    expect(listening).toBe(0);
  });

  it("goes out after 8 holds in a row, however often others extend the hold (review M19)", async () => {
    const time = manualTime();
    const brake = new RateBrake(time.now, () => 0);
    brake.noteThrottled(BRAKE_MAX_HOLD_MS);
    const call = vi.fn().mockResolvedValue(res(200));
    const out = fetchWithRetry(call, "read", { brake, sleep: time.sleep });
    for (let round = 1; round <= 8; round++) {
      await flush();
      expect([round, call.mock.calls.length]).toEqual([round, 0]);
      time.advance(BRAKE_MAX_HOLD_MS);
      // Another request of the account meets a throttle just as this hold runs out.
      brake.noteThrottled(BRAKE_MAX_HOLD_MS);
    }
    expect((await out).status).toBe(200);
    expect(call).toHaveBeenCalledTimes(1);
    expect(brake.remaining()).toBe(BRAKE_MAX_HOLD_MS);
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
