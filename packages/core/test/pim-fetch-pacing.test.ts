import { afterEach, describe, expect, it, vi } from "vitest";
import { GOOGLE_CONCURRENT_REQUESTS, GooglePimTarget, listingPays } from "../src/pim/GooglePimTarget.ts";
import { GraphPimTarget, GRAPH_CONCURRENT_REQUESTS } from "../src/pim/GraphPimTarget.ts";
import { paced, PIM_THROTTLE_ATTEMPTS, PIM_THROTTLE_BUDGET_MS, PIM_THROTTLE_MAX_WAIT_MS, RequestGate } from "../src/pim/requestPacing.ts";
import { buildWorld, googleServer, graphServer, type Throttle } from "./fixtures/pimFakeProviders.ts";
import { cycleRig, fakeAuth } from "./fixtures/pimCycleHarness.ts";
import type { FetchFn } from "../src/sync/WebDavSyncTarget.ts";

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
    const sleep = vi.fn(async (_ms: number) => {});
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch, { sleep }).pullEvents("cal0", START, END);
    expect(events.length).toBeGreaterThan(0);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([3000, 3000]);
  });

  it("Google: a 403 rateLimitExceeded backs off; any other 403 is an answer", async () => {
    const world = buildWorld(SHAPE, NOW, 3);
    const srv = googleServer(world, { throttle: throttleFirst((u) => u.includes("calendarList"), 1, { status: 403 }) });
    const sleep = vi.fn(async (_ms: number) => {});
    await expect(new GooglePimTarget(fakeAuth(), srv.fetch, { sleep, random: () => 0.5 }).listCalendars()).resolves.toHaveLength(1);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([500]);

    const forbidden = vi.fn(async () => new Response(JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } }), { status: 403 }));
    await expect(new GooglePimTarget(fakeAuth(), forbidden, { sleep }).listCalendars()).rejects.toThrow(/403/);
    expect(forbidden).toHaveBeenCalledTimes(1);
  });

  it("gives up after the attempts and when Retry-After asks for longer than ten seconds", async () => {
    const sleep = vi.fn(async () => {});
    const always = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": "1" } }));
    await expect(new GraphPimTarget(fakeAuth(), always, { sleep }).listCalendars()).rejects.toThrow(/429/);
    expect(always).toHaveBeenCalledTimes(PIM_THROTTLE_ATTEMPTS);

    const long = vi.fn(async () => new Response("{}", { status: 429, headers: { "Retry-After": String(PIM_THROTTLE_MAX_WAIT_MS / 1000 + 1) } }));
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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const SERIES = Array.from({ length: 40 }, (_, i) => `s${i}`);
const googleInstance = (id: string) => ({
  id: `${id}_20261210`,
  status: "confirmed",
  summary: id,
  recurringEventId: id,
  start: { dateTime: "2026-12-10T09:00:00Z" },
  end: { dateTime: "2026-12-10T10:00:00Z" },
});
const graphOccurrence = (id: string) => ({ id: `${id}-o`, subject: id, seriesMasterId: id, start: { dateTime: "2026-12-10T09:00:00" }, end: { dateTime: "2026-12-10T10:00:00" } });

/** Simulated seconds until `p` settles, on fake timers. */
async function simulatedSeconds(p: Promise<unknown>): Promise<number> {
  let done = false;
  p.then(
    () => (done = true),
    () => (done = true)
  );
  let s = 0;
  while (!done && s < 10_000) {
    await vi.advanceTimersByTimeAsync(1000);
    s++;
  }
  return s;
}

const BUDGET_S = PIM_THROTTLE_BUDGET_MS / 1000;

describe("a throttled pull ends in bounded time (review kalender-abruf, round 1, H1)", () => {
  afterEach(() => vi.useRealTimers());

  for (const retryAfter of ["60", "10", null] as const) {
    it(`Google, 40 series, the listing and every master throttled (Retry-After ${retryAfter ?? "none, 403 rateLimitExceeded"})`, async () => {
      vi.useFakeTimers();
      const fetch = vi.fn<FetchFn>(async (u) => {
        if (String(u).includes("singleEvents=true")) return json({ items: SERIES.map(googleInstance) });
        return retryAfter === null ? json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, 403) : json({}, 429, { "Retry-After": retryAfter });
      });
      let rows: number | undefined;
      const s = await simulatedSeconds(new GooglePimTarget(fakeAuth(), fetch).pullEvents("c", START, END).then((r) => (rows = r.events.length)));
      // Before this change the pull ended at once with the instances alone;
      // now it may wait, but never past the budget, and then ends the same way.
      expect(s).toBeLessThanOrEqual(retryAfter === "60" ? 1 : BUDGET_S + 1);
      expect(rows).toBe(SERIES.length);
    });
  }

  for (const retryAfter of ["60", "5"] as const) {
    it(`Graph, 40 series, every master GET throttled (Retry-After ${retryAfter})`, async () => {
      vi.useFakeTimers();
      const fetch = vi.fn<FetchFn>(async (u) => (String(u).includes("calendarView") ? json({ value: SERIES.map(graphOccurrence) }) : json({}, 429, { "Retry-After": retryAfter })));
      let rows: number | undefined;
      const s = await simulatedSeconds(new GraphPimTarget(fakeAuth(), fetch).pullEvents("c", START, END).then((r) => (rows = r.events.length)));
      expect(s).toBeLessThanOrEqual(retryAfter === "60" ? 1 : BUDGET_S + 1);
      expect(rows).toBe(SERIES.length);
    });
  }

  it("the budget belongs to the target: two calendars of one account share it", async () => {
    const waits: number[] = [];
    const sleep = async (ms: number) => void waits.push(ms);
    const fetch = vi.fn<FetchFn>(async (u) => (String(u).includes("singleEvents=true") ? json({ items: SERIES.map(googleInstance) }) : json({}, 429, { "Retry-After": "5" })));
    const target = new GooglePimTarget(fakeAuth(), fetch, { sleep });
    await Promise.all([target.pullEvents("a", START, END), target.pullEvents("b", START, END)]);
    expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PIM_THROTTLE_BUDGET_MS);
    expect(waits.length).toBe(PIM_THROTTLE_BUDGET_MS / 5000);
  });

  for (const seconds of [PIM_THROTTLE_MAX_WAIT_MS / 1000 + 1, 20, BUDGET_S]) {
    it(`a Retry-After of ${seconds} s (above the single cap, within the budget) is handed on at once`, async () => {
      const sleep = vi.fn(async (_ms: number) => {});
      for (const make of [(f: FetchFn) => new GooglePimTarget(fakeAuth(), f, { sleep }), (f: FetchFn) => new GraphPimTarget(fakeAuth(), f, { sleep })]) {
        const fetch = vi.fn<FetchFn>(async () => json({}, 429, { "Retry-After": String(seconds) }));
        await expect(make(fetch).listCalendars()).rejects.toThrow(/429/);
        expect(fetch).toHaveBeenCalledTimes(1);
      }
      expect(sleep).not.toHaveBeenCalled();
    });
  }

  it("each new target starts with the whole budget: a spent one does not carry over to the next cycle", async () => {
    for (const make of [
      (f: FetchFn, sleep: (ms: number) => Promise<void>) => new GooglePimTarget(fakeAuth(), f, { sleep }),
      (f: FetchFn, sleep: (ms: number) => Promise<void>) => new GraphPimTarget(fakeAuth(), f, { sleep }),
    ]) {
      const waits: number[] = [];
      const sleep = async (ms: number) => void waits.push(ms);
      const always = vi.fn<FetchFn>(async () => json({}, 429, { "Retry-After": "5" }));
      // This cycle's target spends its budget in full ...
      const spent = make(always, sleep);
      while (waits.reduce((a, b) => a + b, 0) < PIM_THROTTLE_BUDGET_MS) await spent.listCalendars().catch(() => {});
      const before = waits.length;
      await spent.listCalendars().catch(() => {});
      expect(waits.length).toBe(before);
      // ... and the next cycle's target waits again, as the first one did.
      await make(always, sleep).listCalendars().catch(() => {});
      expect(waits.slice(before)).toEqual([5000, 5000, 5000]);
    }
  });

  it("a listing still throttled when the budget is spent fails the pull, as before", async () => {
    const fetch = vi.fn(async () => json({}, 429, { "Retry-After": "1" }));
    await expect(new GooglePimTarget(fakeAuth(), fetch, { budgetMs: 0 }).pullEvents("c", START, END)).rejects.toThrow(/429/);
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(new GraphPimTarget(fakeAuth(), fetch, { budgetMs: 0 }).pullEvents("c", START, END)).rejects.toThrow(/429/);
  });

  it("an abort ends a wait at once and hands the throttled answer on", async () => {
    vi.useFakeTimers();
    const ctl = new AbortController();
    const fetch = vi.fn(async () => json({}, 429, { "Retry-After": "9" }));
    const p = new GraphPimTarget(fakeAuth(), fetch, { signal: ctl.signal }).listCalendars();
    const settled = p.catch((e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(2000);
    ctl.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(await settled).toMatch(/429/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("a wait never exceeds the single cap, and the backoff without Retry-After stays under 1, 2, 4 s", async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    await paced(async () => new Response("", { status: 429 }), true, async (r) => r.status === 429, { sleep, random: () => 0.999999 });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([1000, 2000, 4000]);
  });
});

describe("Google: when the listing pays", () => {
  it("only where it costs fewer rounds than the single reads", () => {
    expect(listingPays(1, 10)).toBe(false);
    expect(listingPays(GOOGLE_CONCURRENT_REQUESTS, 50)).toBe(false);
    expect(listingPays(GOOGLE_CONCURRENT_REQUESTS + 1, 50)).toBe(true);
    expect(listingPays(15, 80 + 15 * 30)).toBe(true);
    expect(listingPays(2, 2000)).toBe(false);
    expect(listingPays(2, 200)).toBe(false);
    expect(listingPays(50, 2000 + 50 * 30)).toBe(true);
    // A listing of 6 pages never replaces 20 single reads (5 rounds).
    expect(listingPays(20, 6 * 2500)).toBe(false);
  });

  // (singles, series) per calendar. The pull never sends more requests than
  // the single reads did (expanded pages + one GET per series in the window).
  for (const [singles, series, lists] of [
    [2000, 2, false],
    [2000, 50, true],
    [200, 2, false],
    [80, 15, true],
  ] as const) {
    it(`never more requests than the single reads: ${singles} single events, ${series} series`, async () => {
      const world = buildWorld({ calendars: 1, singlesPerCalendar: singles, seriesPerCalendar: series, taskLists: 0, tasksPerList: 0 }, NOW, 21);
      const srv = googleServer(world);
      const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("cal0", START, END);
      const inWindow = events.filter((e) => e.recurrence).length;
      const before = (srv.stats.byKind.get("eventsExpanded") ?? 0) + inWindow;
      if (process.env.PIM_COST_PRINT) console.log(`LISTING ${singles}/${series}`, JSON.stringify({ requests: srv.stats.requests, before, bytes: srv.stats.bytes, ...Object.fromEntries(srv.stats.byKind) }));
      expect(srv.stats.requests).toBeLessThanOrEqual(before);
      expect(srv.stats.byKind.has("eventsSeries")).toBe(lists);
    });
  }
});

describe("Google: what the listing brings (review kalender-abruf, round 1)", () => {
  const master = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    status: "confirmed",
    summary: `M ${id}`,
    start: { dateTime: "2026-01-05T09:00:00Z" },
    end: { dateTime: "2026-01-05T10:00:00Z" },
    recurrence: ["RRULE:FREQ=WEEKLY"],
    ...extra,
  });
  const ids = ["a", "b", "c", "d", "e"];
  function server(listing: unknown[][], listingPage?: (page: number) => Response | null) {
    const gets: string[] = [];
    const fetch = vi.fn<FetchFn>(async (input) => {
      const url = new URL(String(input));
      const m = url.pathname.match(/\/events\/([^/]+)$/);
      if (m) {
        gets.push(decodeURIComponent(m[1]!));
        return json(master(decodeURIComponent(m[1]!)));
      }
      if (url.searchParams.get("singleEvents") === "true") return json({ items: ids.map(googleInstance) });
      const page = Number(url.searchParams.get("pageToken") ?? "0");
      const o = listingPage?.(page);
      if (o) return o;
      return json({ items: listing[page] ?? [], ...(page + 1 < listing.length ? { nextPageToken: String(page + 1) } : {}) });
    });
    return { fetch, gets };
  }

  it("an exception or cancelled item carrying a master's id is never taken as the master", async () => {
    const hostile = [
      [
        { ...googleInstance("a"), id: "a", recurrence: ["RRULE:FREQ=DAILY"], status: "cancelled" },
        { id: "b", status: "cancelled", recurrence: ["RRULE:FREQ=DAILY"] },
        { ...googleInstance("c"), id: "c" },
        master("d"),
        master("e"),
      ],
    ];
    const srv = server(hostile);
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("x", START, END);
    expect(srv.gets.sort()).toEqual(["a", "b", "c"]);
    expect(events.filter((e) => e.recurrence).map((e) => [e.uid, e.recurrence])).toEqual(ids.map((id) => [id, "RRULE:FREQ=WEEKLY"]));
  });

  it("a listing that fails on its second page counts for nothing: every master is read on its own", async () => {
    const srv = server([[master("a"), master("b")], [master("c"), master("d"), master("e")]], (page) => (page === 1 ? json({}, 500) : null));
    const { events } = await new GooglePimTarget(fakeAuth(), srv.fetch).pullEvents("x", START, END);
    expect(srv.gets.sort()).toEqual(ids);
    expect(events.filter((e) => e.recurrence)).toHaveLength(ids.length);
  });
});

describe("gates", () => {
  it("a throwing call frees its slot; never above the limit", async () => {
    const gate = new RequestGate(4);
    let active = 0;
    let peak = 0;
    const jobs = Array.from({ length: 50 }, (_, i) =>
      gate
        .run(async () => {
          active++;
          peak = Math.max(peak, active);
          await new Promise((r) => setTimeout(r, i % 3));
          active--;
          if (i % 2) throw new Error("x");
          return i;
        })
        .catch(() => -1)
    );
    await Promise.all(jobs);
    expect(peak).toBe(4);
    expect(await gate.run(async () => 7)).toBe(7);
  });

  for (const provider of ["google", "microsoft"] as const) {
    it(`${provider}: a slot is held until the answer is read to its end`, async () => {
      let open = 0;
      let peak = 0;
      const answer = (body: unknown) => {
        open++;
        peak = Math.max(peak, open);
        const bytes = new TextEncoder().encode(JSON.stringify(body));
        // The body arrives a little after the headers.
        const stream = new ReadableStream<Uint8Array>({
          async pull(c) {
            await new Promise((r) => setTimeout(r, 3));
            c.enqueue(bytes);
            c.close();
            open--;
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
      };
      const fetch = vi.fn<FetchFn>(async (u) => {
        const s = String(u);
        if (provider === "google" && s.includes("singleEvents=false")) return answer({ items: [] });
        if (provider === "google") return answer(s.includes("singleEvents=true") ? { items: SERIES.map(googleInstance) } : { id: s.split("/events/")[1]!.split("?")[0], status: "confirmed", recurrence: ["RRULE:FREQ=DAILY"], start: { dateTime: "2026-01-01T09:00:00Z" }, end: { dateTime: "2026-01-01T10:00:00Z" } });
        return answer(s.includes("calendarView") ? { value: SERIES.map(graphOccurrence) } : { id: "m", subject: "m", start: { dateTime: "2026-01-01T09:00:00" }, end: { dateTime: "2026-01-01T10:00:00" }, recurrence: { pattern: { type: "daily" } } });
      });
      const limit = provider === "google" ? GOOGLE_CONCURRENT_REQUESTS : GRAPH_CONCURRENT_REQUESTS;
      // Google: a listing that names no master sends every master to its own read.
      const t = provider === "google" ? new GooglePimTarget(fakeAuth(), fetch) : new GraphPimTarget(fakeAuth(), fetch);
      await Promise.all([t.pullEvents("a", START, END), t.pullEvents("b", START, END)]);
      expect(peak).toBe(limit);
    });
  }
});
