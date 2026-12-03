import { afterEach, describe, expect, it } from "vitest";
import { gridMoveDrop, gridResizeEnd, minutesInDay, msAtDayMinute, wallMinuteInstants } from "@plainva/ui";

/**
 * The grid's write path over every change of the clock in 2026 and 2027, in nine zones (c5 review, round 3, rule 1):
 * a dragged edge is the instant of the line it was dropped on. For every block near a change (starts in 15-minute
 * steps of real time, four lengths) and every line it can be dragged to:
 *   - the written end is after the start — at least one step;
 *   - where the day's clock reads the line exactly once (and that reading is a step after the start), the written end
 *     reads that line;
 *   - where it reads the line twice, the end is the earliest reading at least a step after the start;
 *   - where the clock skips the line, the end is the first instant after the gap.
 * And a move: the end it writes is its start plus the real duration, and the minutes it shows are the minutes the
 * written instants read.
 */

const ZONES = [
  "Europe/Berlin",
  "Europe/London",
  "America/New_York",
  "America/St_Johns",
  "America/Santiago",
  "Africa/Cairo",
  "Australia/Sydney",
  "Australia/Lord_Howe",
  "Pacific/Auckland",
];
const MIN = 60_000;
const original = process.env.TZ;
afterEach(() => {
  process.env.TZ = original;
});

function changeDays(): Date[] {
  const out: Date[] = [];
  for (let i = 0; i < 730; i++) {
    const day = new Date(2026, 0, 1 + i);
    const next = new Date(2026, 0, 2 + i);
    if (next.getTime() - day.getTime() !== 24 * 60 * MIN) out.push(day);
  }
  return out;
}

/** Where the day's clock changes: the first instant (in 5-minute steps) whose offset differs from the day's start. */
function changeAt(dayStartMs: number): number {
  const offset0 = new Date(dayStartMs).getTimezoneOffset();
  for (let t = dayStartMs; t < dayStartMs + 25 * 60 * MIN; t += 5 * MIN) if (new Date(t).getTimezoneOffset() !== offset0) return t;
  return dayStartMs;
}

describe.each(ZONES)("the grid's edges over the changes of %s, 2026–27", (zone) => {
  it("ends every resize on the line it was dropped on, after the start", () => {
    process.env.TZ = zone;
    const days = changeDays();
    expect(days.length, "the zone changes its clock").toBeGreaterThanOrEqual(2);
    let checked = 0;
    for (const day of days) {
      const ds = day.getTime();
      const change = changeAt(ds);
      for (let start = Math.max(ds, change - 3 * 60 * MIN); start <= change + 60 * MIN; start += 15 * MIN) {
        for (const length of [30, 60, 120, 180]) {
          const startMin = minutesInDay(start, ds);
          const endMin0 = minutesInDay(start + length * MIN, ds);
          for (let line = startMin + 15; line <= Math.min(1440, endMin0 + 240); line += 15) {
            const end = gridResizeEnd(ds, start, line);
            const label = `${zone} ${day.toDateString()} start ${new Date(start).toString()} line ${line}`;
            expect(end, label).toBeGreaterThanOrEqual(start + 15 * MIN);
            if (line === 1440) continue;
            const readings = wallMinuteInstants(ds, line).filter((t) => t >= start + 15 * MIN);
            if (wallMinuteInstants(ds, line).length > 0 && readings.length > 0) {
              expect(end, label).toBe(readings[0]);
              expect(minutesInDay(end, ds), label).toBe(line);
            } else if (wallMinuteInstants(ds, line).length === 0) {
              // Skipped by the clock: the first instant after the gap reads past the line, the one before it short.
              expect(minutesInDay(end, ds), label).toBeGreaterThan(line);
              if (end > start + 15 * MIN) expect(minutesInDay(end - MIN, ds), label).toBeLessThan(line);
            }
            checked++;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });

  it("writes a move as its start plus the real duration and shows the minutes that writes", () => {
    process.env.TZ = zone;
    for (const day of changeDays()) {
      const ds = day.getTime();
      for (let startMin = 0; startMin < 1440; startMin += 15) {
        for (const length of [15, 60, 150]) {
          const drop = gridMoveDrop(ds, startMin, length * MIN);
          const label = `${zone} ${day.toDateString()} ${startMin}+${length}`;
          expect(drop.endMs - drop.startMs, label).toBe(length * MIN);
          expect(drop.endMs, label).toBeLessThanOrEqual(msAtDayMinute(ds, 1440));
          expect(drop.startMin, label).toBe(minutesInDay(drop.startMs, ds));
          expect(drop.endMin, label).toBe(Math.max(drop.startMin + 1, minutesInDay(drop.endMs, ds)));
        }
      }
    }
  });
});

describe("an ordinary day", () => {
  it("writes every resize and move exactly as the grid always did: dayStart + minute · 60 000", () => {
    for (const zone of ZONES) {
      process.env.TZ = zone;
      const ds = new Date(2026, 5, 10).getTime();
      for (let startMin = 0; startMin < 1440; startMin += 15) {
        for (let line = startMin + 15; line <= 1440; line += 45) {
          expect(gridResizeEnd(ds, ds + startMin * MIN, line), `${zone} ${startMin}→${line}`).toBe(ds + line * MIN);
        }
        const drop = gridMoveDrop(ds, startMin, 60 * MIN);
        const clamped = Math.min(startMin, 1440 - 60);
        expect([drop.startMs, drop.endMs], `${zone} move ${startMin}`).toEqual([ds + clamped * MIN, ds + (clamped + 60) * MIN]);
      }
    }
  });
});

describe("the next day's midnight", () => {
  it("is minute 1440 of the day, not 0 — an appointment until 24:00 ends at the bottom", () => {
    process.env.TZ = "Europe/Berlin";
    const ds = new Date(2026, 5, 10).getTime();
    expect(minutesInDay(new Date(2026, 5, 11).getTime(), ds)).toBe(1440);
    expect(minutesInDay(new Date(2026, 5, 11).getTime() - MIN, ds)).toBe(1439);
  });
});
