import { afterEach, describe, expect, it } from "vitest";
import { addLocalDays, atLocalMinutes, calendarDaysBetween, dayWindow, localDayEnd, localDayStart, minutesInDay, msAtDayMinute } from "@plainva/ui";
import { wallTimeToEpochMs } from "../../../../scripts/test-clock.mjs";

/**
 * A day runs from its local midnight to the next (review of c5, round 1): on the days a clock changes it is 23 or 25
 * hours long — or 23½ and 24½ where the change is half an hour. Every surface that asks for "a day" (Today on both
 * shells, both calendars, the widget, the reminders) takes its window from these helpers.
 *
 * Each case runs in its zone: Europe/Berlin and America/New_York (an hour), Australia/Adelaide (a half-hour offset
 * that changes by an hour) and Australia/Lord_Howe (a half-hour offset that changes by half an hour).
 */
const ZONES: Array<{ zone: string; short: string; long: string; shortHours: number; longHours: number }> = [
  { zone: "Europe/Berlin", short: "2026-03-29", long: "2026-10-25", shortHours: 23, longHours: 25 },
  { zone: "America/New_York", short: "2026-03-08", long: "2026-11-01", shortHours: 23, longHours: 25 },
  { zone: "Australia/Adelaide", short: "2026-10-04", long: "2026-04-05", shortHours: 23, longHours: 25 },
  { zone: "Australia/Lord_Howe", short: "2026-10-04", long: "2026-04-05", shortHours: 23.5, longHours: 24.5 },
];

const H = 3_600_000;
const next = (iso: string, n = 1) => {
  const [y, m, d] = iso.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
};

const original = process.env.TZ;
afterEach(() => {
  process.env.TZ = original;
});

describe.each(ZONES)("the day in $zone", ({ zone, short, long, shortHours, longHours }) => {
  const wall = (iso: string, hm = "00:00") => wallTimeToEpochMs(`${iso}T${hm}:00`, zone);

  it("starts and ends at local midnight on both days the clock changes", () => {
    process.env.TZ = zone;
    for (const [iso, hours] of [[short, shortHours], [long, longHours]] as const) {
      const { start, end } = dayWindow(iso);
      expect(start).toBe(wall(iso));
      expect(end).toBe(wall(next(iso)));
      expect((end - start) / H).toBe(hours);
      // The day before and after meet it exactly: no instant falls between two days or into two.
      expect(dayWindow(next(iso, -1)).end).toBe(start);
      expect(dayWindow(next(iso)).start).toBe(end);
    }
  });

  it("puts an appointment at 23:30 on the long day on exactly one day, and the next day's 00:30 not on the short one", () => {
    process.env.TZ = zone;
    const onDays = (from: number, to: number) =>
      [-1, 0, 1].map((n) => next(long, n)).filter((iso) => {
        const { start, end } = dayWindow(iso);
        return to > start && from < end;
      });
    expect(onDays(wall(long, "23:30"), wall(long, "23:45"))).toEqual([long]);
    const early = wall(next(short), "00:30");
    const { end } = dayWindow(short);
    expect(early >= end).toBe(true);
    expect(dayWindow(next(short)).start <= early).toBe(true);
  });

  it("steps days by the calendar at the same wall-clock time", () => {
    process.env.TZ = zone;
    const before = new Date(wall(next(long, -1), "23:30"));
    expect(addLocalDays(before, 1).getTime()).toBe(wall(long, "23:30"));
    expect(addLocalDays(before, 2).getTime()).toBe(wall(next(long), "23:30"));
    expect(addLocalDays(new Date(wall(next(short), "00:30")), -1).getTime()).toBe(wall(short, "00:30"));
    expect(localDayStart(new Date(wall(long, "23:30")))).toBe(wall(long));
    expect(localDayEnd(new Date(wall(long, "23:30")))).toBe(wall(next(long)));
    for (const iso of [short, long]) expect(calendarDaysBetween(new Date(wall(next(iso, -1), "23:59")), new Date(wall(next(iso), "00:01")))).toBe(2);
    expect(calendarDaysBetween(new Date(wall(short, "23:59")), new Date(wall(next(short), "00:00")))).toBe(1);
    expect(calendarDaysBetween(new Date(wall(long, "00:00")), new Date(wall(long, "23:59")))).toBe(0);
  });

  it("starts a new appointment at 09:00 by the clock on both days", () => {
    process.env.TZ = zone;
    expect(atLocalMinutes(short, 9 * 60)).toBe(wall(short, "09:00"));
    expect(atLocalMinutes(long, 9 * 60)).toBe(wall(long, "09:00"));
  });

  it("puts 14:00 at the grid's 14:00 line and reads it back as 14:00", () => {
    process.env.TZ = zone;
    for (const iso of [short, long]) {
      const start = dayWindow(iso).start;
      expect(minutesInDay(wall(iso, "14:00"), start)).toBe(14 * 60);
      expect(msAtDayMinute(start, 14 * 60)).toBe(wall(iso, "14:00"));
      expect(minutesInDay(wall(iso, "23:30"), start)).toBe(23 * 60 + 30);
      // Seconds round to the nearest minute, as the grid always did.
      expect(minutesInDay(wall(iso, "14:00") + 40_000, start)).toBe(14 * 60 + 1);
      expect(minutesInDay(wall(iso, "14:00") + 20_000, start)).toBe(14 * 60);
      expect(minutesInDay(wall(next(iso), "00:30"), start)).toBe(24 * 60);
      expect(minutesInDay(start - 60_000, start)).toBe(0);
      expect(msAtDayMinute(start, 24 * 60)).toBe(wall(next(iso)));
    }
  });
});
