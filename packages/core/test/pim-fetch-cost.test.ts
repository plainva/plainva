import { describe, expect, it } from "vitest";
import { GooglePimTarget } from "../src/pim/GooglePimTarget.ts";
import { GraphPimTarget } from "../src/pim/GraphPimTarget.ts";
import { buildWorld, googleServer, graphServer, mutate, seeded, type ServerStats } from "./fixtures/pimFakeProviders.ts";
import { cycleRig, fakeAuth } from "./fixtures/pimCycleHarness.ts";

/**
 * What one calendar cycle costs against a played server: requests by kind,
 * the most requests in flight at once, and the wall time with a fixed latency
 * per request. The counts are deterministic and pinned below; the times are
 * printed for the measurement only (they depend on the machine).
 *
 * Shape: 4 calendars with 80 single events and 15 series each, 3 task lists.
 */
const NOW = Date.parse("2026-12-18T12:00:00Z");
const SHAPE = { calendars: 4, singlesPerCalendar: 80, seriesPerCalendar: 15, taskLists: 3, tasksPerList: 30 };
const LATENCY_MS = Number(process.env.PIM_COST_LATENCY_MS ?? 5);
const MINUTE = 60_000;

function summary(label: string, stats: ServerStats, ms: number): Record<string, unknown> {
  return { label, requests: stats.requests, maxInFlight: stats.maxInFlight, ms: Math.round(ms), ...Object.fromEntries(stats.byKind) };
}

export async function measure(
  provider: "google" | "microsoft",
  make: (fetch: import("../src/sync/WebDavSyncTarget.ts").FetchFn) => import("../src/pim/types.ts").IPimTarget = (f) =>
    provider === "google" ? new GooglePimTarget(fakeAuth(), f) : new GraphPimTarget(fakeAuth(), f)
) {
  const world = buildWorld(SHAPE, NOW, 7);
  const server = provider === "google" ? googleServer(world, { latencyMs: LATENCY_MS }) : graphServer(world, { latencyMs: LATENCY_MS });
  const rig = await cycleRig(
    provider,
    () => make(server.fetch),
    NOW
  );
  const rows: Record<string, unknown>[] = [];
  const run = async (label: string) => {
    server.stats.reset();
    const t0 = performance.now();
    await rig.cycle();
    rows.push(summary(label, server.stats, performance.now() - t0));
    expect(await rig.errors()).toEqual([]);
  };
  await run("first");
  rig.clock.now += 2 * MINUTE;
  await run("next");
  // Twelve changes spread over the calendars: a delta step with work in it.
  const rnd = seeded(99);
  for (let i = 0; i < 12; i++) mutate(world, rnd, rig.clock.now);
  rig.clock.now += 2 * MINUTE;
  await run("changed");
  rig.clock.now += 61 * MINUTE;
  await run("hourly");
  if (process.env.PIM_COST_PRINT) console.log(JSON.stringify(rows, null, 1));
  return rows;
}

describe("calendar fetch cost (played servers)", () => {
  it("google", async () => {
    const rows = await measure("google");
    // Before this change: 66, 66, 68, 68 (one GET per series master, every cycle).
    expect(rows.map((r) => r.requests)).toEqual([13, 13, 13, 13]);
    expect(rows.every((r) => !("eventGet" in r))).toBe(true);
    expect(rows.every((r) => (r.maxInFlight as number) <= 4)).toBe(true);
  });
  it("microsoft", async () => {
    const rows = await measure("microsoft");
    // Same counts as before; the masters are read in parallel now, and never
    // more than four requests are in flight (before: five in the delta step).
    expect(rows.map((r) => r.requests)).toEqual([82, 9, 30, 84]);
    expect(rows.every((r) => (r.maxInFlight as number) <= 4)).toBe(true);
  });
});
