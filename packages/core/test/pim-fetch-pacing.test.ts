import { describe, expect, it, vi } from "vitest";
import { GooglePimTarget } from "../src/pim/GooglePimTarget.ts";
import { GraphPimTarget, GRAPH_CONCURRENT_REQUESTS } from "../src/pim/GraphPimTarget.ts";
import { PIM_THROTTLE_ATTEMPTS, RequestGate } from "../src/pim/requestPacing.ts";
import { buildWorld, googleServer, graphServer, type Throttle } from "./fixtures/pimFakeProviders.ts";
import { cycleRig, fakeAuth } from "./fixtures/pimCycleHarness.ts";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const DAY = 86_400_000;
const START = NOW - 60 * DAY;
const END = NOW + 400 * DAY;
const SHAPE = { calendars: 1, singlesPerCalendar: 10, seriesPerCalendar: 6, taskLists: 1, tasksPerList: 2 };

/** Throttles the first `times` requests whose URL matches. */
function throttleFirst(match: (url: string) => boolean, times: number, t: Throttle) {
  let left = times;
  return (url: string) => (match(url) && left-- > 0 ? t : null);
}

describe("Google: series masters", () => {
  it("come from one listing without expansion instead of one read per series", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const srv = googleServer(world);
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("cal0", START, END);
    const masters = events.filter((e) => e.recurrence);
    expect(masters.map((m) => m.uid).sort()).toEqual([...world.calendar("cal0").series.keys()].sort());
    expect(masters.every((m) => m.recurrence!.startsWith("RRULE:FREQ=DAILY"))).toBe(true);
    expect(srv.stats.byKind.get("eventGet") ?? 0).toBe(0);
    expect(srv.stats.byKind.get("eventsSeries")).toBe(1);
  });

  it("reads a master the listing does not bring on its own, and only that one", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const missing = [...world.calendar("cal0").series.keys()][2]!;
    const srv = googleServer(world, { unlistedMaster: (id) => id === missing });
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("cal0", START, END);
    expect(events.filter((e) => e.recurrence).map((m) => m.uid)).toContain(missing);
    expect(srv.stats.byKind.get("eventGet")).toBe(1);
  });

  it("falls back to one read per master when the listing fails", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const srv = googleServer(world, { throttle: (url) => (url.includes("singleEvents=false") ? { status: 429, retryAfter: "600" } : null) });
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("cal0", START, END);
    expect(events.filter((e) => e.recurrence)).toHaveLength(world.calendar("cal0").series.size);
    expect(srv.stats.byKind.get("eventGet")).toBe(world.calendar("cal0").series.size);
  });

  it("gives the same rows as reading every master on its own", async () => {
    const world = buildWorld(SHAPE, NOW, 5);
    const listed = await new GooglePimTarget(fakeAuth(), googleServer(world).fetch).pullEvents("cal0", START, END);
    const single = await new GooglePimTarget(fakeAuth(), googleServer(world, { unlistedMaster: () => true }).fetch).pullEvents("cal0", START, END);
    expect(listed.events).toEqual(single.events);
  });
});

describe("throttled reads", () => {
  it("Google: a 429 is asked again after its Retry-After", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const srv = googleServer(world, { throttle: throttleFirst((u) => u.includes("singleEvents=true"), 2, { status: 429, retryAfter: "3" }) });
    const sleep = vi.fn(async () => {});
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch, { sleep }).pullEvents("cal0", START, END);
    expect(events.length).toBeGreaterThan(0);
    expect(sleep.mock.calls).toEqual([[3000], [3000]]);
  });

  it("Google: a 403 rateLimitExceeded backs off; any other 403 is an answer", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const srv = googleServer(world, { throttle: throttleFirst((u) => u.includes("calendarList"), 1, { status: 403 }) });
    const sleep = vi.fn(async () => {});
    await expect(new GooglePimTarget(fakeAuth(), srv.fetch, { sleep, random: () => 0.5 }).listCalendars()).resolves.toHaveLength(1);
    expect(sleep.mock.calls).toEqual([[500]]);

    const forbidden = vi.fn(async () => new Response(JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } }), { status: 403 }));
    await expect(new GooglePimTarget(fakeAuth(), forbidden, { sleep }).listCalendars()).rejects.toThrow(/403/);
    expect(forbidden).toHaveBeenCalledTimes(1);
  });

  it("gives up after the attempts and when Retry-After asks for longer than a minute", async () => {
    const sleep = vi.fn(async () => {});
    const always = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "1" } }));
    await expect(new GraphPimTarget(fakeAuth(), always, { sleep }).listCalendars()).rejects.toThrow(/429/);
    expect(always).toHaveBeenCalledTimes(PIM_THROTTLE_ATTEMPTS);

    const long = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "120" } }));
    await expect(new GraphPimTarget(fakeAuth(), long, { sleep }).listCalendars()).rejects.toThrow(/429/);
    expect(long).toHaveBeenCalledTimes(1);
  });

  it("never repeats a write, on either provider", async () => {
    const sleep = vi.fn(async () => {});
    const throttled = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "0" } }));
    const draft = { title: "x", start: { ts: NOW }, end: { ts: NOW + 3600_000 }, allDay: false };
    await expect(new GooglePimTarget(fakeAuth(), throttled, { sleep }).createEvent("c", draft as never)).rejects.toThrow();
    await expect(new GraphPimTarget(fakeAuth(), throttled, { sleep }).createEvent("c", draft as never)).rejects.toThrow();
    expect(throttled).toHaveBeenCalledTimes(2);
    expect(sleep).not.toHaveBeenCalled();
  });
});

describe("Graph: requests in flight", () => {
  it("one account's cycle never holds more than Graph's four concurrent requests", async () => {
    const world = buildWorld({ calendars: 6, singlesPerCalendar: 20, seriesPerCalendar: 10, taskLists: 2, tasksPerList: 3 }, NOW, 11);
    const srv = graphServer(world, { latencyMs: 2, pageSize: 7, concurrencyLimit: GRAPH_CONCURRENT_REQUESTS });
    const rig = await cycleRig("microsoft", () => new GraphPimTarget(fakeAuth(), srv.fetch), NOW);
    await rig.cycle();
    rig.clock.now += 2 * 60_000;
    world.touch("cal0", [...world.calendar("cal0").singles.keys()]);
    await rig.cycle();
    expect(await rig.errors()).toEqual([]);
    expect(srv.stats.maxInFlight).toBe(GRAPH_CONCURRENT_REQUESTS);
    expect(srv.stats.breaches).toBe(0);
  });

  it("the gate hands slots on in arrival order", async () => {
    const gate = new RequestGate(1);
    const order: number[] = [];
    let release!: () => void;
    const first = gate.run(() => new Promise<void>((r) => (release = r)).then(() => order.push(0)));
    const rest = [1, 2, 3].map((n) => gate.run(async () => order.push(n)));
    release();
    await Promise.all([first, ...rest]);
    expect(order).toEqual([0, 1, 2, 3]);
  });
});
