import { afterEach, describe, expect, it, vi } from "vitest";
import type { JournalEntry } from "@plainva/core";
import {
  buildDayStream,
  journalEntryMinute,
  nextStreamChange,
  nowMinuteOnDay,
  STREAM_FOLD_FROM,
  STREAM_FOLD_KEEP,
  streamFold,
  streamMoment,
  untimedTasks,
  wallMinuteOfDay,
  type AgendaEvent,
  type AgendaItem,
  type AgendaTask,
  type DayStream,
} from "@plainva/ui";
import { wallTimeToEpochMs } from "../../../../scripts/test-clock.mjs";

/**
 * The day as one stream (plan "Heute als Tagesstrom"): the order both shells draw, the place of now, the day boundary
 * and the clock changes. Every case hands the moment in — the builder never reads the clock itself, so each test runs
 * on a fixed clock of its own.
 */
const DAY = "2026-12-07";
const at = (day: string, hh: number, mm = 0) => {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d, hh, mm);
};
const ev = (uid: string, title: string, start: Date | null, end?: Date): AgendaItem => ({
  kind: "event",
  event: { uid, title, allDay: start === null, startMs: start ? start.getTime() : at(DAY, 0).getTime(), endMs: end?.getTime(), timeLabel: "" } satisfies AgendaEvent,
});
const task = (id: string, due: string | null, dueMinutes: number | null, overdue = false): AgendaItem => ({
  kind: "task",
  overdue,
  task: { id, source: "note", path: `${id}.md`, title: id, due, dueMinutes, state: "open", priority: 0, tags: [] } satisfies AgendaTask,
});
const entry = (time: string, text: string, line: number): JournalEntry => {
  const [h, m] = time.split(":").map(Number);
  return { line, lineCount: 1, time, seconds: h * 3600 + m * 60, text, task: null, tags: [], source: [`- ${time} ${text}`] };
};
const titles = (s: DayStream) => s.items.map((i) => (i.kind === "event" ? i.event.title : i.kind === "task" ? i.task.title : i.entry.text));

const original = process.env.TZ;
afterEach(() => {
  process.env.TZ = original;
});

describe("buildDayStream: the order", () => {
  it("puts all-day appointments first, then the clock; at one minute appointment, task, journal entry", () => {
    expect.hasAssertions();
    const stream = buildDayStream({
      dayKey: DAY,
      agenda: [ev("b", "Wochenrückblick", at(DAY, 9), at(DAY, 9, 45)), ev("a", "Konferenztag", null), task("Entwurf", DAY, 9 * 60)],
      journal: [entry("09:00", "Notiz um neun", 3), entry("08:40", "Angebot geprüft", 1)],
      now: null,
    });
    expect(titles(stream)).toEqual(["Konferenztag", "Angebot geprüft", "Wochenrückblick", "Entwurf", "Notiz um neun"]);
    expect(stream.items[0]).toMatchObject({ minute: null, phase: "allDay" });
  });

  it("keeps the source order for equal minutes of one kind, and keys that do not change with the clock", () => {
    expect.hasAssertions();
    const input = { dayKey: DAY, agenda: [], journal: [entry("10:15", "zweiter", 4), entry("10:15", "erster", 2)] };
    const early = buildDayStream({ ...input, now: at(DAY, 8) });
    const late = buildDayStream({ ...input, now: at(DAY, 11) });
    expect(titles(early)).toEqual(["zweiter", "erster"]);
    expect(early.items.map((i) => i.key)).toEqual(late.items.map((i) => i.key));
    expect(new Set(early.items.map((i) => i.key)).size).toBe(2);
  });

  it("streams only tasks due on the day at a time; the rest stays beside it, what is late first (mockups D and T1)", () => {
    expect.hasAssertions();
    const stream = buildDayStream({
      dayKey: DAY,
      agenda: [task("mittags", DAY, 12 * 60), task("ohne Zeit", DAY, null), task("spät", "2026-12-05", 9 * 60, true), task("spät ohne", "2026-12-04", null, true)],
      journal: [],
      now: null,
    });
    expect(titles(stream)).toEqual(["mittags"]);
    expect(stream.untimed.map((u) => [u.task.title, u.overdue])).toEqual([["spät", true], ["spät ohne", true], ["ohne Zeit", false]]);
    // The phone reads the same order from the same function.
    expect(untimedTasks(DAY, [task("ohne Zeit", DAY, null), task("spät", "2026-12-05", 9 * 60, true), task("mittags", DAY, 12 * 60)]).map((u) => u.task.title)).toEqual(["spät", "ohne Zeit"]);
  });

  it("draws an empty day as no lines, with the place of now on today only", () => {
    expect.hasAssertions();
    const today = buildDayStream({ dayKey: DAY, agenda: [], journal: [], now: at(DAY, 11, 20) });
    expect(today).toMatchObject({ items: [], untimed: [], nowIndex: 0, nowMinute: 680 });
    expect(buildDayStream({ dayKey: "2026-12-06", agenda: [], journal: [], now: at(DAY, 11, 20) })).toMatchObject({ items: [], nowIndex: null, nowMinute: null });
  });
});

describe("buildDayStream: the place of now", () => {
  const agenda = [ev("k", "Konferenztag", null), ev("w", "Wochenrückblick", at(DAY, 9), at(DAY, 9, 45)), ev("l", "Langes Treffen", at(DAY, 11), at(DAY, 12)), task("Entwurf", DAY, 12 * 60), ev("p", "Wochenplanung", at(DAY, 14), at(DAY, 15))];
  const journal = [entry("08:40", "Angebot", 1), entry("11:20", "gerade eben", 5)];

  it("splits before the first line that starts later; a running appointment stays before it and is not past", () => {
    expect.hasAssertions();
    const stream = buildDayStream({ dayKey: DAY, agenda, journal, now: at(DAY, 11, 20) });
    expect(titles(stream)).toEqual(["Konferenztag", "Angebot", "Wochenrückblick", "Langes Treffen", "gerade eben", "Entwurf", "Wochenplanung"]);
    expect(stream.nowIndex).toBe(5);
    expect(stream.items.map((i) => i.phase)).toEqual(["allDay", "past", "past", "running", "past", "upcoming", "upcoming"]);
  });

  it("has no place of now on another day, and nothing dims there", () => {
    expect.hasAssertions();
    for (const shown of ["2026-12-06", "2026-12-08"]) {
      const other = buildDayStream({ dayKey: shown, agenda: [], journal, now: at(DAY, 11, 20) });
      expect(other.nowIndex).toBeNull();
      expect(other.items.every((i) => i.phase === "plain")).toBe(true);
    }
  });

  it("stands after the last line late in the evening", () => {
    expect.hasAssertions();
    const stream = buildDayStream({ dayKey: DAY, agenda, journal, now: at(DAY, 23, 59) });
    expect(stream.nowIndex).toBe(stream.items.length);
    expect(nextStreamChange(stream)).toBeNull();
  });

  it("names the next minute the split changes at: a start or the end of what runs", () => {
    expect.hasAssertions();
    expect(nextStreamChange(buildDayStream({ dayKey: DAY, agenda, journal, now: at(DAY, 11, 20) }))).toBe(12 * 60);
    expect(nextStreamChange(buildDayStream({ dayKey: DAY, agenda, journal, now: at(DAY, 9, 10) }))).toBe(9 * 60 + 45);
    expect(nextStreamChange(buildDayStream({ dayKey: "2026-12-08", agenda, journal, now: at(DAY, 9, 10) }))).toBeNull();
  });
});

describe("buildDayStream: the day boundary (diary day after midnight)", () => {
  it("puts an entry written before the boundary at the end of its diary day, and now past 24:00", () => {
    expect.hasAssertions();
    const boundary = 4 * 60;
    expect(journalEntryMinute(entry("01:30", "spät", 9), boundary)).toBe(25 * 60 + 30);
    expect(journalEntryMinute(entry("01:30", "spät", 9), 0)).toBe(90);
    const now = at("2026-12-08", 1, 45);
    const stream = buildDayStream({
      dayKey: DAY,
      agenda: [ev("a", "Abendessen", at(DAY, 23), at(DAY, 23, 50))],
      journal: [entry("01:30", "nach Mitternacht", 9), entry("22:10", "abends", 7)],
      now,
      boundaryMinutes: boundary,
    });
    expect(nowMinuteOnDay(DAY, now, boundary)).toBe(25 * 60 + 45);
    expect(titles(stream)).toEqual(["abends", "Abendessen", "nach Mitternacht"]);
    expect(stream.nowIndex).toBe(3);
  });

  it("leaves the old day without a place of now once the diary day has changed", () => {
    expect.hasAssertions();
    expect(nowMinuteOnDay(DAY, at("2026-12-08", 0, 5), 0)).toBeNull();
    expect(nowMinuteOnDay("2026-12-08", at("2026-12-08", 0, 5), 0)).toBe(5);
    // With a boundary the same moment is still the evening of the day before.
    expect(nowMinuteOnDay(DAY, at("2026-12-08", 0, 5), 60)).toBe(24 * 60 + 5);
  });

  it("puts an appointment that began the day before at the day's start", () => {
    expect.hasAssertions();
    const stream = buildDayStream({ dayKey: DAY, agenda: [ev("n", "Nachtzug", at("2026-12-06", 22), at(DAY, 6))], journal: [entry("05:00", "früh", 1)], now: at(DAY, 5, 30) });
    expect(stream.items[0]).toMatchObject({ minute: 0, endMinute: 360, phase: "running" });
    expect(titles(stream)).toEqual(["Nachtzug", "früh"]);
  });
});

describe.each([
  { zone: "Europe/Berlin", short: "2026-03-29", long: "2026-10-25" },
  { zone: "America/New_York", short: "2026-03-08", long: "2026-11-01" },
])("buildDayStream on the days the clock changes in $zone", ({ zone, short, long }) => {
  const wall = (iso: string, hm: string) => wallTimeToEpochMs(`${iso}T${hm}:00`, zone);

  it("orders and splits by the wall clock, not by elapsed hours", () => {
    expect.hasAssertions();
    process.env.TZ = zone;
    for (const day of [short, long]) {
      expect(wallMinuteOfDay(day, wall(day, "09:00"))).toBe(540);
      expect(wallMinuteOfDay(day, wall(day, "23:30"))).toBe(23 * 60 + 30);
      const stream = buildDayStream({
        dayKey: day,
        agenda: [
          { kind: "event", event: { uid: "m", title: "Morgen", allDay: false, startMs: wall(day, "09:00"), endMs: wall(day, "10:00") } },
          { kind: "event", event: { uid: "a", title: "Abend", allDay: false, startMs: wall(day, "20:00") } },
        ],
        journal: [entry("09:00", "neun", 1), entry("12:00", "mittag", 2)],
        now: new Date(wall(day, "09:30")),
      });
      expect(titles(stream)).toEqual(["Morgen", "neun", "mittag", "Abend"]);
      expect(stream.nowMinute).toBe(570);
      expect(stream.items.map((i) => i.phase)).toEqual(["running", "past", "upcoming", "upcoming"]);
    }
  });
});

describe("buildDayStream: a long day", () => {
  const fifty = Array.from({ length: 50 }, (_, n) => {
    const minute = 6 * 60 + n * 15;
    const time = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
    return entry(time, `Eintrag ${n}`, n);
  });

  it("keeps fifty entries in clock order and folds the past to the last few", () => {
    expect.hasAssertions();
    const stream = buildDayStream({ dayKey: DAY, agenda: [ev("k", "Konferenztag", null)], journal: [...fifty].reverse(), now: at(DAY, 14, 5) });
    expect(stream.items).toHaveLength(51);
    expect(stream.items.slice(1).map((i) => i.minute)).toEqual(fifty.map((_, n) => 6 * 60 + n * 15));
    // 06:00 to 14:00 is past: 33 lines.
    expect(stream.nowIndex).toBe(34);
    const fold = streamFold(stream);
    expect(fold).toEqual({ hidden: 33 - STREAM_FOLD_KEEP, firstShown: 1 + 33 - STREAM_FOLD_KEEP });
    expect(stream.items[fold.firstShown].phase).toBe("past");
  });

  it("does not fold a short past, a past day or a day ahead", () => {
    expect.hasAssertions();
    const few = fifty.slice(0, STREAM_FOLD_FROM);
    expect(streamFold(buildDayStream({ dayKey: DAY, agenda: [], journal: few, now: at(DAY, 23) })).hidden).toBe(0);
    expect(streamFold(buildDayStream({ dayKey: "2026-12-06", agenda: [], journal: fifty, now: at(DAY, 23) })).hidden).toBe(0);
    expect(streamFold(buildDayStream({ dayKey: DAY, agenda: [], journal: fifty, now: at(DAY, 5) })).hidden).toBe(0);
  });
});

describe("streamMoment: the stream is built with now, never with an older tick (review of the day stream, round 2, M17)", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("gives now when the last tick lies minutes back, and the tick when it lies ahead", () => {
    expect.hasAssertions();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 14, 5));
    // The last tick was at 10:30; an entry saved at 14:05 must stand before the line to write in at once (H2).
    expect(streamMoment(new Date(2026, 10, 11, 10, 30)).getTime()).toBe(new Date(2026, 10, 11, 14, 5).getTime());
    // A tick that a timer set for the next boundary already reached is not taken back.
    expect(streamMoment(new Date(2026, 10, 11, 14, 6)).getTime()).toBe(new Date(2026, 10, 11, 14, 6).getTime());
  });
});
