// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PimEventRow } from "@plainva/core";
import { localIsoKey } from "@plainva/ui";
import { wallTimeToEpochMs } from "../../../../../scripts/test-clock.mjs";

/**
 * The desktop calendar's time grid writes what the user dragged (c5 review, round 2, S-1): a dragged block starts at
 * the wall-clock line it was dropped on and keeps its own duration in milliseconds; a resized block takes the length
 * the grid shows. Driven at the component with a real pointer sequence (down, move, up), on both days the clock
 * changes in three zones — Berlin, Lord Howe (a half-hour change) and Santiago (its change is at midnight) — and on
 * an ordinary day, where it writes exactly what it wrote before (`dayStart + minute · 60 000`).
 *
 * The grid's hour is 44 px (jsdom measures nothing, so the default stays), and every lane starts at y = 0.
 */

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (k: string, o?: { defaultValue?: string }) => o?.defaultValue ?? k, i18n: { language: "en" } }) }));

const { DayTimeGrid } = await import("./DayTimeGrid");

const PX_PER_HOUR = 44;
const yOf = (minute: number) => (minute / 60) * PX_PER_HOUR;
const MIN = 60_000;
const original = process.env.TZ;
let root: Root | null = null;
let host: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  process.env.TZ = original;
});
HTMLElement.prototype.setPointerCapture = () => undefined;
HTMLElement.prototype.releasePointerCapture = () => undefined;

const row = (start: number, end: number): PimEventRow =>
  ({ accountId: "a", calendarId: "c", uid: "u", title: "Block", allDay: false, start: { ts: start }, end: { ts: end }, seriesMaster: null }) as unknown as PimEventRow;

async function grid(day: Date, event: PimEventRow) {
  const onEventMove = vi.fn();
  const onEventResize = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      <DayTimeGrid
        days={[day]}
        byDay={new Map([[localIsoKey(day), [event]]])}
        colorOf={() => "#123456"}
        calName={() => "Cal"}
        nowTs={0}
        todayKey="2000-01-01"
        locale="en"
        canCreate
        canEditEvent={() => true}
        onEventClick={() => undefined}
        onCreateSlot={() => undefined}
        onEventMove={onEventMove}
        onEventResize={onEventResize}
        showColumnHeaders={false}
      />,
    );
  });
  return { onEventMove, onEventResize };
}

function pointer(el: Element, type: string, y: number) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 0, clientY: y, button: 0 });
  Object.defineProperty(e, "pointerId", { value: 1 });
  el.dispatchEvent(e);
}
async function drag(el: Element, fromY: number, toY: number, whileHeld?: () => void) {
  await act(async () => pointer(el, "pointerdown", fromY));
  await act(async () => pointer(el, "pointermove", toY));
  whileHeld?.();
  await act(async () => pointer(el, "pointerup", toY));
}
/** The minute an instant reads on the wall clock of its own day. */
const wallMinute = (ms: number) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };
/** The ghost a held drag draws: its top and bottom as minutes of the day. */
const ghostMinutes = () => {
  const g = host!.querySelector<HTMLElement>('[data-testid="calendar-drag-ghost"]')!;
  const top = parseFloat(g.style.top);
  return [Math.round((top / PX_PER_HOUR) * 60), Math.round(((top + parseFloat(g.style.height)) / PX_PER_HOUR) * 60)];
};

/** The zones and their two days the clock changes, with a wall time inside the changed hour. */
const ZONES = [
  { zone: "Europe/Berlin", spring: "2026-03-29", autumn: "2026-10-25", hourMin: 120 },
  { zone: "Australia/Lord_Howe", spring: "2026-10-04", autumn: "2026-04-05", hourMin: 120 },
  { zone: "America/Santiago", spring: "2026-09-06", autumn: "2026-04-05", hourMin: 0 },
];

describe.each(ZONES)("the time grid in $zone", ({ zone, spring, autumn, hourMin }) => {
  const wall = (iso: string, hm: string) => wallTimeToEpochMs(`${iso}T${hm}:00`, zone);
  const dateOf = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  };

  it("a dragged hour keeps its hour on both days the clock changes, wherever it is dropped", async () => {
    process.env.TZ = zone;
    for (const iso of [spring, autumn]) {
      for (const target of [hourMin, hourMin + 30, 600]) {
        const start = wall(iso, "15:00");
        const { onEventMove } = await grid(dateOf(iso), row(start, start + 60 * MIN));
        const block = host!.querySelector('[data-testid="calendar-timed-event"]')!;
        await drag(block, yOf(15 * 60), yOf(target));
        const [, s, e] = onEventMove.mock.calls[0]!;
        expect(e - s, `${iso} dropped at minute ${target}`).toBe(60 * MIN);
        // The start is the wall-clock line it was dropped on (or, over a skipped time, the next instant there is).
        const d = new Date(s);
        expect(d.getHours() * 60 + d.getMinutes()).toBeGreaterThanOrEqual(target);
        await act(async () => root!.unmount());
        root = null;
      }
    }
  });

  it("a block across the change keeps its real length when it is dragged", async () => {
    process.env.TZ = zone;
    // Three wall hours around the changed hour: really two, two and a half or four hours.
    const from = wall(spring, "01:00");
    const to = wall(spring, "04:00");
    const { onEventMove } = await grid(dateOf(spring), row(from, to));
    await drag(host!.querySelector('[data-testid="calendar-timed-event"]')!, yOf(60), yOf(600));
    const [, s, e] = onEventMove.mock.calls[0]!;
    expect(e - s).toBe(to - from);
  });

  it("a block at 15:00, away from the change, resized by one step ends on the line it was dropped on, on both change days", async () => {
    process.env.TZ = zone;
    for (const iso of [spring, autumn]) {
      const start = wall(iso, "15:00");
      const { onEventResize } = await grid(dateOf(iso), row(start, start + 60 * MIN));
      const handle = host!.querySelector('[data-testid="calendar-event-resize"]')!;
      await drag(handle, yOf(16 * 60), yOf(16 * 60 + 15));
      expect(onEventResize.mock.calls[0]![1] - start).toBe(75 * MIN);
      await act(async () => root!.unmount());
      root = null;
    }
  });

  it("on an ordinary day writes exactly what it always wrote: dayStart + minute · 60 000", async () => {
    process.env.TZ = zone;
    const iso = "2026-06-10";
    const dayStart = dateOf(iso).getTime();
    for (const [fromMin, toMin, len] of [[9 * 60, 13 * 60 + 15, 45], [0, 23 * 60, 60], [600, 615, 10]] as const) {
      const start = dayStart + fromMin * MIN;
      const { onEventMove } = await grid(dateOf(iso), row(start, start + len * MIN));
      await drag(host!.querySelector('[data-testid="calendar-timed-event"]')!, yOf(fromMin), yOf(toMin));
      const [, s, e] = onEventMove.mock.calls[0]!;
      const startMin = Math.round(toMin / 15) * 15;
      const duration = Math.max(15, len);
      const clamped = Math.max(0, Math.min(24 * 60 - duration, startMin));
      // What main wrote: msAtDayMinute was `dayStart + minute · 60 000` then.
      expect([s, e]).toEqual([dayStart + clamped * MIN, dayStart + (clamped + duration) * MIN]);
      await act(async () => root!.unmount());
      root = null;
    }
    const start = dayStart + 9 * 60 * MIN;
    const { onEventResize } = await grid(dateOf(iso), row(start, start + 60 * MIN));
    await drag(host!.querySelector('[data-testid="calendar-event-resize"]')!, yOf(10 * 60), yOf(11 * 60 + 30));
    expect(onEventResize.mock.calls[0]![1]).toBe(dayStart + (11 * 60 + 30) * MIN);
  });
});

/**
 * Resizing over the change (c5 review, round 3, rule 1): a dragged edge is an instant — the instant of the line it
 * was dropped on, by the day's wall clock — never a wall-clock length laid onto the start. Three zones, one with a
 * half-hour change, both days each: a block that begins before the change and ends after it, and a block whose edge
 * is pulled over the change. The written end reads the line on the clock, the edge stays where it was dropped (the
 * ghost showed the same), and the end is after the start.
 */
const OVER = [
  { zone: "Europe/Berlin", days: ["2026-03-29", "2026-10-25"] },
  { zone: "America/New_York", days: ["2026-03-08", "2026-11-01"] },
  { zone: "Australia/Lord_Howe", days: ["2026-10-04", "2026-04-05"] },
];
describe.each(OVER)("resizing over the change in $zone", ({ zone, days }) => {
  const wall = (iso: string, hm: string) => wallTimeToEpochMs(`${iso}T${hm}:00`, zone);
  const dateOf = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  it.each(days)("a block from before the change to after it ends on the line its edge was dropped on (%s)", async (iso) => {
    process.env.TZ = zone;
    for (const [targetMin, label] of [[5 * 60 + 45, "+15"], [5 * 60 + 15, "-15"], [6 * 60 + 30, "+60"]] as const) {
      const start = wall(iso, "00:30");
      const end = wall(iso, "05:30");
      const { onEventResize } = await grid(dateOf(iso), row(start, end));
      let ghost: number[] = [];
      await drag(host!.querySelector('[data-testid="calendar-event-resize"]')!, yOf(5 * 60 + 30), yOf(targetMin), () => { ghost = ghostMinutes(); });
      const written = onEventResize.mock.calls[0]![1] as number;
      const hm = `${String(Math.floor(targetMin / 60)).padStart(2, "0")}:${String(targetMin % 60).padStart(2, "0")}`;
      expect(written, `${iso} edge ${label}`).toBe(wall(iso, hm));
      expect(wallMinute(written)).toBe(targetMin);
      expect(ghost[1]).toBe(targetMin);
      expect(written).toBeGreaterThan(start);
      await act(async () => root!.unmount());
      root = null;
    }
  });
  it.each(days)("an edge pulled over the change lands on the line it was dropped on (%s)", async (iso) => {
    process.env.TZ = zone;
    for (const targetMin of [3 * 60 + 30, 4 * 60, 4 * 60 + 30]) {
      const start = wall(iso, "00:00");
      const { onEventResize } = await grid(dateOf(iso), row(start, wall(iso, "00:45")));
      await drag(host!.querySelector('[data-testid="calendar-event-resize"]')!, yOf(45), yOf(targetMin));
      const written = onEventResize.mock.calls[0]![1] as number;
      expect(wallMinute(written), `${iso} dropped at ${targetMin}`).toBe(targetMin);
      expect(written).toBeGreaterThan(start);
      await act(async () => root!.unmount());
      root = null;
    }
  });
});

describe("a moved block's ghost shows what is written", () => {
  it("over the change the ghost has the real length, not the wall-clock one (Berlin, 2026-03-29)", async () => {
    process.env.TZ = "Europe/Berlin";
    // 01:00 CET to 04:00 CEST: three wall hours, two real ones.
    const from = wallTimeToEpochMs("2026-03-29T01:00:00", "Europe/Berlin");
    const to = wallTimeToEpochMs("2026-03-29T04:00:00", "Europe/Berlin");
    const { onEventMove } = await grid(new Date(2026, 2, 29), row(from, to));
    let ghost: number[] = [];
    await drag(host!.querySelector('[data-testid="calendar-timed-event"]')!, yOf(60), yOf(600), () => { ghost = ghostMinutes(); });
    const [, s, e] = onEventMove.mock.calls[0]!;
    expect(e - s).toBe(to - from);
    expect(ghost).toEqual([wallMinute(s), wallMinute(e)]);
    expect(ghost[1]! - ghost[0]!).toBe(120);
  });
});

describe("the second day of an appointment over midnight", () => {
  it("resizes on that day from the day's start: the edge lands on its line, the start stays", async () => {
    process.env.TZ = "Europe/Berlin";
    const start = new Date(2026, 5, 9, 22, 0).getTime();
    const end = new Date(2026, 5, 10, 2, 0).getTime();
    const { onEventResize } = await grid(new Date(2026, 5, 10), row(start, end));
    await drag(host!.querySelector('[data-testid="calendar-event-resize"]')!, yOf(120), yOf(15));
    expect(onEventResize.mock.calls[0]![1]).toBe(new Date(2026, 5, 10, 0, 15).getTime());
  });
});

describe("an appointment until midnight (24:00)", () => {
  it("is drawn to the bottom of the day, not as a one-minute block at the top", async () => {
    process.env.TZ = "Europe/Berlin";
    const start = new Date(2026, 5, 10, 23, 0).getTime();
    await grid(new Date(2026, 5, 10), row(start, new Date(2026, 5, 11).getTime()));
    const block = host!.querySelector<HTMLElement>('[data-testid="calendar-timed-event"]')!;
    expect(parseFloat(block.style.top) + parseFloat(block.style.height)).toBeCloseTo(yOf(24 * 60), 0);
  });
});

describe("a resize in the hour the clock repeats (Europe/Berlin, 2026-10-25)", () => {
  it("ends at the line's reading after the start — never a time before it", async () => {
    process.env.TZ = "Europe/Berlin";
    // 02:00 the second time (CET), 45 minutes; its bottom edge pulled up by 15 minutes.
    const start = Date.parse("2026-10-25T02:00:00+01:00");
    const { onEventResize } = await grid(new Date(2026, 9, 25), row(start, start + 45 * MIN));
    await drag(host!.querySelector('[data-testid="calendar-event-resize"]')!, yOf(165), yOf(150));
    expect(onEventResize.mock.calls[0]![1] - start).toBe(30 * MIN);
  });
});

describe("a day that begins at 01:00 (the clock skipped midnight)", () => {
  it("draws an appointment at 01:00 at the 01:00 line, not at 00:00", async () => {
    process.env.TZ = "America/Santiago";
    const start = wallTimeToEpochMs("2026-09-06T01:00:00", "America/Santiago");
    await grid(new Date(2026, 8, 6), row(start, start + 60 * MIN));
    const block = host!.querySelector<HTMLElement>('[data-testid="calendar-timed-event"]')!;
    expect(block.style.top).toBe(`${yOf(60)}px`);
  });
});
