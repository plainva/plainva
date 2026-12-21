import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SettingsOnlySync } from "../../src/sync/SettingsOnlySync.js";
import { FatalSyncProtocolError } from "../../src/settingsSync/errors.js";

/**
 * Second review of plan "Verbinden", B3: while files are off for a vault, a
 * device keeps the settings profile moving on its interval - and nothing
 * else - so "off" and "on" reach every device. Runs are serialised; a failed
 * run is tried again after a pause (finding `einstellungs-abgleich-sturm`):
 * the interval doubled per failure up to five minutes, a refused sign-in
 * after 1, 6 and 24 hours.
 */
describe("the settings-only sync of a vault whose files are off", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const target = { download: vi.fn(), upload: vi.fn(), pull: vi.fn() } as never;
  const vault = {} as never;

  it("syncs the settings right away and then on every interval, and touches no file", async () => {
    const runner = { run: vi.fn().mockResolvedValue(undefined), guardBeforeCycle: vi.fn().mockResolvedValue(undefined) };
    const sync = new SettingsOnlySync(runner, target, vault, 1000);
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(runner.guardBeforeCycle).toHaveBeenCalledTimes(1);
    expect(runner.run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runner.run).toHaveBeenCalledTimes(2);
    sync.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(runner.run).toHaveBeenCalledTimes(2);
  });

  it("looks at the folder once per session, never per run (R8)", async () => {
    const runner = { run: vi.fn().mockResolvedValue(undefined) };
    const check = vi.fn().mockResolvedValue(undefined);
    const sync = new SettingsOnlySync(runner, target, vault, 1000, undefined, check);
    sync.start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(runner.run.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(check).toHaveBeenCalledTimes(1);
    await sync.stopAndDrain();
  });

  it("a workspace in the folder stops it with a held state; any other failure of the look skips one run (R8)", async () => {
    const runner = { run: vi.fn().mockResolvedValue(undefined) };
    const onHeld = vi.fn();
    const sync = new SettingsOnlySync(runner, target, vault, 1000, () => undefined, vi.fn(async () => { throw new FatalSyncProtocolError("encrypted-workspace", "workspace"); }), onHeld);
    sync.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(onHeld).toHaveBeenCalledTimes(1);
    expect(runner.run).not.toHaveBeenCalled();
    const flaky = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
    const again = new SettingsOnlySync(runner, target, vault, 1000, () => undefined, flaky);
    again.start();
    // One failure that may pass: the interval doubled.
    await vi.advanceTimersByTimeAsync(1999);
    expect(flaky).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(flaky).toHaveBeenCalledTimes(2);
    expect(runner.run).toHaveBeenCalledTimes(1);
    await again.stopAndDrain();
  });

  it("goes on after a failed run - the next run after a pause delivers what did not get through, then the interval returns", async () => {
    const errors: unknown[] = [];
    const runner = { run: vi.fn().mockRejectedValueOnce(new Error("Failed to fetch")).mockResolvedValue(undefined) };
    const sync = new SettingsOnlySync(runner, target, vault, 1000, (error) => errors.push(error));
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(runner.run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(runner.run).toHaveBeenCalledTimes(3);
    await sync.stopAndDrain();
  });

  it("never runs twice at once: a push waits for the run in flight", async () => {
    let release: () => void = () => {};
    let inFlight = 0;
    let most = 0;
    const runner = {
      run: vi.fn(async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await new Promise<void>((resolve) => { release = resolve; });
        inFlight -= 1;
      }),
    };
    const sync = new SettingsOnlySync(runner, target, vault, 60_000);
    sync.start();
    await vi.advanceTimersByTimeAsync(0);
    const push = sync.pushSettingsNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(runner.run).toHaveBeenCalledTimes(1);
    release();
    await vi.advanceTimersByTimeAsync(0);
    release();
    await push;
    expect(runner.run).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
    sync.stop();
  });

  it("a failure that may pass waits longer each time, up to five minutes: nine runs in the first 30 minutes at a 15 s interval", async () => {
    const runner = { run: vi.fn().mockRejectedValue(new Error("Failed to fetch")) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    // At 0 s, 30 s, 90 s, 210 s, 450 s, then every five minutes: 750, 1050, 1350, 1650 s.
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(runner.run).toHaveBeenCalledTimes(9);
    await vi.advanceTimersByTimeAsync(150_000 - 1);
    expect(runner.run).toHaveBeenCalledTimes(9);
    await vi.advanceTimersByTimeAsync(1);
    expect(runner.run).toHaveBeenCalledTimes(10);
    await sync.stopAndDrain();
  });
});

/**
 * Finding `einstellungs-abgleich-sturm`: a vault whose files are off kept
 * asking a server that refused its sign-in on every tick, 5 760 times a day at
 * the 15 s interval, ten times in two and a half minutes, where Nextcloud
 * answers an address with 429 after ten wrong ones in 30 minutes. A refused
 * sign-in now follows the calendar accounts' plan (`REFUSED_SIGN_IN_RETRY_MS`).
 */
describe("a refused sign-in is not knocked on by the settings-only sync", () => {
  beforeEach(() => vi.useFakeTimers({ now: Date.parse("2026-12-21T08:00:00Z") }));
  afterEach(() => vi.useRealTimers());

  const target = { download: vi.fn(), upload: vi.fn(), pull: vi.fn() } as never;
  const vault = {} as never;
  const HOUR = 60 * 60_000;
  const refused = () => Object.assign(new Error("WebDAV: HTTP 401 Unauthorized"), { status: 401 });

  it("counts the requests of a runner played as the shells' are: at most seven in 24 hours and three in any 30 minutes, at a 15 s interval", async () => {
    // As the shells' runners do (read): the guard reads the manifest and
    // swallows its failure on a plain connection, the run fails on the
    // keyfile's download; the look at the folder once a session.
    const requestsAt: number[] = [];
    const t0 = Date.now();
    const ask = () => { requestsAt.push(Date.now() - t0); return refused(); };
    const runner = {
      guardBeforeCycle: vi.fn(async () => { try { throw ask(); } catch { /* plain connection: proceeds */ } }),
      run: vi.fn(async () => { throw ask(); }),
    };
    const sessionCheck = vi.fn(async () => { ask(); });
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined, sessionCheck);
    sync.start();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(requestsAt.length).toBeLessThanOrEqual(7);
    for (const at of requestsAt) expect(requestsAt.filter((t) => t >= at && t < at + 30 * 60_000).length).toBeLessThanOrEqual(3);
    // Before: a run every 15 s, two requests each - 11 521 in the day.
    expect(requestsAt).toEqual([0, 0, 0, HOUR, HOUR, 7 * HOUR, 7 * HOUR]);
    await sync.stopAndDrain();
  });

  it.each([15_000, 5_000])("at a %i ms interval: three runs in 24 hours, never two in 30 minutes", async (interval) => {
    const runsAt: number[] = [];
    const t0 = Date.now();
    const runner = { run: vi.fn(async () => { runsAt.push(Date.now() - t0); throw refused(); }) };
    const sync = new SettingsOnlySync(runner, target, vault, interval, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    // At once, after an hour, after six more; the next falls on the next day.
    expect(runsAt).toEqual([0, HOUR, 7 * HOUR]);
    for (let i = 1; i < runsAt.length; i++) expect(runsAt[i]! - runsAt[i - 1]!).toBeGreaterThanOrEqual(30 * 60_000);
    await sync.stopAndDrain();
  });

  it("a run the person asks for goes at once; refused again, the plan stays where it was", async () => {
    const t0 = Date.now();
    const runsAt: number[] = [];
    const runner = { run: vi.fn(async () => { runsAt.push(Date.now() - t0); throw refused(); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await sync.pushSettingsNow();
    expect(runsAt).toEqual([0, 10 * 60_000]);
    await vi.advanceTimersByTimeAsync(HOUR - 10 * 60_000 - 1);
    expect(runsAt).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(runsAt).toEqual([0, 10 * 60_000, HOUR]);
    await sync.stopAndDrain();
  });

  it("a run the person asks for that goes through brings the interval back at once", async () => {
    let ok = false;
    const runner = { run: vi.fn(async () => { if (!ok) throw refused(); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runner.run).toHaveBeenCalledTimes(1);
    ok = true;
    await sync.pushSettingsNow();
    expect(runner.run).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(runner.run).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(runner.run).toHaveBeenCalledTimes(4);
    await sync.stopAndDrain();
  });

  it("an OAuth refresh the provider refuses follows the same plan", async () => {
    const runner = { run: vi.fn(async () => { throw new Error("google token refresh failed: 400 invalid_grant Token has been expired or revoked."); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(runner.run).toHaveBeenCalledTimes(3);
    await sync.stopAndDrain();
  });

  it("asked as on the real way, where the look at the folder throws the refusal itself: one request per step of the plan", async () => {
    const requestsAt: number[] = [];
    const t0 = Date.now();
    const ask = () => { requestsAt.push(Date.now() - t0); return refused(); };
    const runner = { guardBeforeCycle: vi.fn(async () => { ask(); }), run: vi.fn(async () => { throw ask(); }) };
    const sessionCheck = vi.fn(async () => { throw ask(); });
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined, sessionCheck);
    sync.start();
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(requestsAt).toEqual([0, HOUR, 7 * HOUR]);
    expect(runner.run).not.toHaveBeenCalled();
    await sync.stopAndDrain();
  });

  it("S3: the timer's run that waited behind a refused run by hand does not knock again right after it", async () => {
    const t0 = Date.now();
    const runsAt: number[] = [];
    const runner = { run: vi.fn(async () => { runsAt.push(Date.now() - t0); await new Promise((resolve) => setTimeout(resolve, 10)); throw refused(); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    // Each run takes 10 ms, so the plan's time is an hour after the first
    // refusal, at P. The hand's run starts just before it; the timer falls due
    // while it waits at the server.
    const P = HOUR + 10;
    await vi.advanceTimersByTimeAsync(P - 5);
    const push = sync.pushSettingsNow();
    await vi.advanceTimersByTimeAsync(60_000);
    await push;
    expect(runsAt).toEqual([0, P - 5]);
    // One step of the plan for the one refusal: six hours from it, not 24.
    await vi.advanceTimersByTimeAsync(6 * HOUR);
    expect(runsAt).toEqual([0, P - 5, P + 5 + 6 * HOUR]);
    await sync.stopAndDrain();
  });

  it("S12: two runs by hand queued just before the plan's time, the timer's run behind them - one step of the plan", async () => {
    const t0 = Date.now();
    const runsAt: number[] = [];
    const runner = { run: vi.fn(async () => { runsAt.push(Date.now() - t0); await new Promise((resolve) => setTimeout(resolve, 10)); throw refused(); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    const P = HOUR + 10; // as above: the plan's time, an hour after the first refusal
    await vi.advanceTimersByTimeAsync(P - 5);
    const pushes = [sync.pushSettingsNow(), sync.pushSettingsNow()];
    await vi.advanceTimersByTimeAsync(60_000);
    await Promise.all(pushes);
    // The first by hand is refused after the plan's time (step two), the second
    // by hand is asked at once and leaves the plan; the timer's is not asked.
    expect(runsAt).toEqual([0, P - 5, P + 5]);
    await vi.advanceTimersByTimeAsync(6 * HOUR);
    expect(runsAt).toEqual([0, P - 5, P + 5, P + 5 + 6 * HOUR]);
    await sync.stopAndDrain();
  });

  it("the plan's run that nobody answers waits a growing pause, never asks in a loop", async () => {
    let calls = 0;
    const runner = { run: vi.fn(async () => { calls++; if (calls === 1) throw refused(); throw new Error("Failed to fetch"); }) };
    const sync = new SettingsOnlySync(runner, target, vault, 15_000, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(calls).toBe(2);
    // After the plan's time: the pause doubles from the interval, as for any failure that may pass.
    await vi.advanceTimersByTimeAsync(29_999);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(3);
    await sync.stopAndDrain();
  });
});

describe("a run by hand next to the timer's run", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("leaves one timer, never two", async () => {
    // Each run takes 10 ms. The hand's run starts at 1005 ms; the timer's run
    // falls due at 1010 ms and waits behind it. Both plan the next run.
    const runner = { run: vi.fn(() => new Promise<void>((resolve) => setTimeout(resolve, 10))) };
    const sync = new SettingsOnlySync(runner, { download: vi.fn(), upload: vi.fn(), pull: vi.fn() } as never, {} as never, 1000);
    sync.start();
    await vi.advanceTimersByTimeAsync(1005);
    const push = sync.pushSettingsNow();
    await vi.advanceTimersByTimeAsync(30);
    await push;
    const before = runner.run.mock.calls.length;
    await vi.advanceTimersByTimeAsync(10_100);
    // One run a second: ten, not twenty.
    expect(runner.run.mock.calls.length - before).toBe(10);
    await sync.stopAndDrain();
  });
});

describe("an interval above the cap", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it.each([[900_000, 900_000], [3_600_000, 3_600_000], [15_000, 30_000]])("at a %i ms interval the run after a failure comes after %i ms, never sooner than the interval", async (interval, after) => {
    const runner = { run: vi.fn().mockRejectedValue(new Error("Failed to fetch")) };
    const sync = new SettingsOnlySync(runner, { download: vi.fn(), upload: vi.fn(), pull: vi.fn() } as never, {} as never, interval, () => undefined);
    sync.start();
    await vi.advanceTimersByTimeAsync(after - 1);
    expect(runner.run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(runner.run).toHaveBeenCalledTimes(2);
    await sync.stopAndDrain();
  });
});
