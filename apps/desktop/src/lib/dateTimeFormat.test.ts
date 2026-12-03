import { afterEach, describe, expect, it, vi } from "vitest";
import {
  APP_LANGUAGES,
  DATE_STYLES,
  calendarDaysBetween,
  dateTimeLayout,
  deviceHourCycle,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatDayKey,
  formatEventWhen,
  formatHourMark,
  formatMinuteOfDay,
  formatMinuteRange,
  formatRelative,
  formatRelativeDay,
  formatRelativeUnit,
  formatTime,
  formatTimeRange,
  hourCycleOfIntl,
  hourCycleOfRegion,
  onDeviceHourCycleChange,
  setDeviceClock,
  type DateStyle,
  type HourCycle,
} from "@plainva/ui";

/**
 * The one formatter for dates and times (interface plan O2, findings T6 and
 * X4 of the review of 2026-11-10). The tests run on the fixed clock and zone of
 * scripts/test-clock.mjs (Europe/Berlin); instants that must not depend on it
 * name their zone.
 */

const LANGUAGES = APP_LANGUAGES.map((l) => l.code);
const CYCLES: HourCycle[] = ["h12", "h23"];
/** A day period ("AM", "午後", "p. m.") is the mark of 12 hours; a 24-hour clock never has one. */
const DAY_PERIOD = /AM|PM|a\.\s?m\.|p\.\s?m\.|午前|午後|上午|下午/i;

afterEach(() => {
  setDeviceClock(null);
  vi.restoreAllMocks();
});

describe("times of day: the device's clock, the language's words", () => {
  it("has ten languages to speak", () => {
    expect(LANGUAGES).toHaveLength(10);
  });

  for (const language of LANGUAGES) {
    it(`${language}: 24 hours never carry a day period, 12 hours always do — at noon, after midnight and before`, () => {
      for (const [h, m] of [[0, 5], [12, 0], [14, 5], [23, 59]] as const) {
        const at = new Date(2026, 10, 9, h, m);
        const h23 = formatTime(at, { language, hourCycle: "h23" });
        const h12 = formatTime(at, { language, hourCycle: "h12" });
        expect(h23, `${language} ${h}:${m}`).not.toMatch(DAY_PERIOD);
        expect(h23).toContain(String(h).padStart(2, "0"));
        expect(h12, `${language} ${h}:${m}`).toMatch(DAY_PERIOD);
        // 00:05 is "12:05" on a 12-hour clock, never "0:05" — except in Japanese, which counts from 0 ("午前0:05"); 14:05 is "2:05".
        const twelve = h % 12 === 0 ? (language === "ja" ? "0" : "12") : String(h % 12);
        expect(h12).toMatch(new RegExp(`(^|\\D)0?${twelve}[:.]${String(m).padStart(2, "0")}`));
        // Every clock time on one screen reads alike: the minute of the day says what the instant says.
        expect(formatMinuteOfDay(h * 60 + m, { language, hourCycle: "h23" })).toBe(h23);
        expect(formatMinuteOfDay(h * 60 + m, { language, hourCycle: "h12" })).toBe(h12);
      }
    });
  }

  it("says the exact words in German and English", () => {
    const at = new Date(2026, 10, 9, 14, 5, 7);
    expect(formatTime(at, { language: "de", hourCycle: "h23" })).toBe("14:05");
    expect(formatTime(at, { language: "en", hourCycle: "h23" })).toBe("14:05");
    expect(formatTime(at, { language: "en", hourCycle: "h12" })).toMatch(/^2:05\sPM$/);
    expect(formatTime(at, { language: "de", hourCycle: "h12" })).toMatch(/^2:05\sPM$/);
    expect(formatTime(at, { language: "de", hourCycle: "h23", seconds: true })).toBe("14:05:07");
    expect(formatTime(new Date(2026, 10, 9, 9, 0), { language: "de", hourCycle: "h23" })).toBe("09:00");
  });

  it("labels an hour line by its hour alone on a 12-hour clock", () => {
    expect(formatHourMark(14, { language: "de", hourCycle: "h23" })).toBe("14:00");
    expect(formatHourMark(14, { language: "en", hourCycle: "h12" })).toMatch(/^2\sPM$/);
    expect(formatHourMark(0, { language: "en", hourCycle: "h12" })).toMatch(/^12\sAM$/);
    // No word of the 24-hour clock in a 12-hour mark (WebKit's German says "2 Uhr PM"; the WebKit lane runs it there).
    expect(formatHourMark(14, { language: "de", hourCycle: "h12" })).toMatch(/^2\sPM$/);
    expect(formatHourMark(0, { language: "ja", hourCycle: "h12" })).toBe("午前0時");
  });

  it("keeps a minute of the day inside the day and ranges on one clock", () => {
    expect(formatMinuteOfDay(24 * 60, { language: "de", hourCycle: "h23" })).toBe("23:59");
    expect(formatMinuteOfDay(-5, { language: "de", hourCycle: "h23" })).toBe("00:00");
    // An unset minute is no time, and never a throw in a render.
    expect(formatMinuteOfDay(Number.NaN, { language: "de", hourCycle: "h23" })).toBe("");
    expect(formatHourMark(Number.NaN, { language: "en", hourCycle: "h12" })).toBe("");
    expect(formatMinuteRange(9 * 60, 10 * 60 + 30, { language: "de", hourCycle: "h23" })).toBe("09:00–10:30");
    expect(formatMinuteRange(23 * 60, 30, { language: "en", hourCycle: "h12" })).toMatch(/^11:00\sPM–12:30\sAM$/);
    expect(formatTimeRange(new Date(2026, 10, 9, 23, 30), new Date(2026, 10, 10, 0, 30), { language: "de", hourCycle: "h23" })).toBe("23:30–00:30");
  });

  it("reads a clock across the change to and from summer time in the zone it is told", () => {
    const zone = { language: "de", hourCycle: "h23" as const, timeZone: "Europe/Berlin" };
    // 29 March 2026: 02:00 becomes 03:00. 00:59:59Z is 01:59:59 local, 01:00Z already 03:00.
    expect(formatTime(Date.parse("2026-03-29T00:59:00Z"), zone)).toBe("01:59");
    expect(formatTime(Date.parse("2026-03-29T01:00:00Z"), zone)).toBe("03:00");
    // 25 October 2026: 03:00 becomes 02:00 — the hour from 02:00 to 03:00 runs twice.
    expect(formatTime(Date.parse("2026-10-25T00:30:00Z"), zone)).toBe("02:30");
    expect(formatTime(Date.parse("2026-10-25T01:30:00Z"), zone)).toBe("02:30");
    expect(formatTime(Date.parse("2026-10-25T01:30:00Z"), { ...zone, language: "en", hourCycle: "h12" })).toMatch(/^2:30\sAM$/);
  });

  it("gives nothing for an instant that is none", () => {
    expect(formatTime("not a time", { language: "en" })).toBe("");
    expect(formatTime(Number.NaN, { language: "en" })).toBe("");
    expect(formatDate("not a day", "medium", { language: "en" })).toBe("");
    expect(formatDateTime(new Date(Number.NaN), { language: "en" })).toBe("");
  });

  it("speaks English for a language tag it cannot read, instead of throwing in a render", () => {
    expect(formatTime(new Date(2026, 10, 9, 14, 5), { language: "no-such-locale-xx", hourCycle: "h23" })).toBe("14:05");
  });

  it("never throws in a render: an unknown zone shows the runtime's, a broken span and a broken step show nothing", () => {
    expect(formatTime(Date.parse("2026-11-09T13:05:00Z"), { language: "de", hourCycle: "h23", timeZone: "Not/AZone" })).toBe(formatTime(Date.parse("2026-11-09T13:05:00Z"), { language: "de", hourCycle: "h23" }));
    expect(formatDateRange(new Date(Number.NaN), new Date(2026, 10, 9), "dayMonth", { language: "de" })).toBe("");
    expect(formatDateRange(new Date(2026, 10, 9), new Date(Number.NaN), "dayMonth", { language: "de" })).toBe("");
    expect(formatRelativeUnit(Number.NaN, "day", { language: "de" })).toBe("");
    expect(formatRelativeUnit(-1, "day", { language: "de" })).toBe("gestern");
  });

  it("counts the hours of a 12-hour clock as the language does: Japanese from 0, the others from 12", () => {
    const night = new Date(2026, 10, 9, 0, 5);
    expect(formatTime(night, { language: "ja", hourCycle: "h12" })).toBe("午前0:05");
    expect(formatTime(new Date(2026, 10, 9, 12, 5), { language: "ja", hourCycle: "h12" })).toBe("午後0:05");
    expect(formatTime(night, { language: "zh-CN", hourCycle: "h12" })).toBe("上午12:05");
    expect(formatTime(night, { language: "en", hourCycle: "h12" })).toMatch(/^12:05\sAM$/);
    // A 24-hour clock is the same in every language.
    expect(formatTime(night, { language: "ja", hourCycle: "h23" })).toBe("00:05");
  });
});

describe("days: one shape per name, the language decides the words", () => {
  const day = new Date(2026, 10, 9, 14, 5);

  it("has a shape for every name, and each speaks all ten languages", () => {
    for (const language of LANGUAGES) {
      for (const style of Object.keys(DATE_STYLES) as DateStyle[]) {
        const text = formatDate(day, style, { language });
        expect(text, `${language} ${style}`).not.toBe("");
        // A date never carries a clock.
        expect(text, `${language} ${style}`).not.toMatch(DAY_PERIOD);
        expect(text, `${language} ${style}`).not.toMatch(/[:.]05\b/);
      }
    }
  });

  it("says the shapes in German and English exactly", () => {
    const de = (style: DateStyle) => formatDate(day, style, { language: "de" });
    const en = (style: DateStyle) => formatDate(day, style, { language: "en" });
    expect(de("full")).toBe("Montag, 9. November 2026");
    expect(en("full")).toBe("Monday, November 9, 2026");
    expect(de("medium")).toBe("09.11.2026");
    expect(en("medium")).toBe("Nov 9, 2026");
    expect(de("numeric")).toBe("09.11.2026");
    expect(en("numeric")).toBe("11/09/2026");
    expect(de("weekdayDayMonthLong")).toBe("Montag, 9. November");
    expect(de("weekdayDayMonth")).toBe("Mo., 9. Nov.");
    expect(en("weekdayDayMonth")).toBe("Mon, Nov 9");
    expect(de("dayMonthNumeric")).toBe("09.11.");
    expect(de("monthYear")).toBe("November 2026");
  });

  it("adds the year where it is asked for and the shape has none", () => {
    expect(formatDate(day, "dayMonth", { language: "de", year: true })).toBe("9. Nov. 2026");
    expect(formatDate(day, "dayMonthNumeric", { language: "de", year: true })).toBe("09.11.2026");
    expect(formatDate(day, "full", { language: "de", year: true })).toBe("Montag, 9. November 2026");
  });

  it("reads a day key as the civil day, in any zone — an all-day event is never shifted", () => {
    expect(formatDayKey("2026-12-31", "long", { language: "de" })).toBe("31. Dezember 2026");
    expect(formatDayKey("2027-01-01", "long", { language: "de", timeZone: "America/Los_Angeles" })).toBe("1. Januar 2027");
    expect(formatDayKey("not a day", "long", { language: "de" })).toBe("not a day");
    // West of UTC, too: a day key read as UTC midnight would be the evening before.
    const zone = process.env.TZ;
    try {
      process.env.TZ = "America/New_York";
      expect(new Date(2026, 0, 1).getTimezoneOffset()).toBe(300);
      // A language no other test asks for: the cached formatters were made in the zone before.
      expect(formatDayKey("2027-01-01", "long", { language: "de-AT" })).toBe("1. Jänner 2027");
    } finally {
      process.env.TZ = zone;
    }
    const allDay = { allDay: true, start: { ts: Date.parse("2026-12-31T23:00:00Z"), date: "2027-01-01" }, end: { ts: Date.parse("2027-01-01T23:00:00Z"), date: "2027-01-02" } };
    expect(formatEventWhen(allDay as never, "de")).toBe("Fr., 1. Januar");
  });

  it("joins a span of days by the language's own rules, across a year", () => {
    expect(formatDateRange(new Date(2026, 11, 28), new Date(2027, 0, 3), "dayMonth", { language: "de" })).toMatch(/28\. Dez\..*3\. Jan\./);
    expect(formatDateRange(new Date(2026, 10, 2), new Date(2026, 10, 8), "dayMonth", { language: "en" })).toMatch(/^Nov 2\s–\s8$/);
  });
});

describe("day and time together", () => {
  it("a pattern whose day and time interleave falls back to the day, \", \" and the time (review c1-2, rule 5)", () => {
    // No supported language interleaves them; the pattern is forced here, so the fallback is held to its words.
    const original = Intl.DateTimeFormat.prototype.formatToParts;
    const spy = vi.spyOn(Intl.DateTimeFormat.prototype, "formatToParts").mockImplementation(function (this: Intl.DateTimeFormat, date?: Date | number) {
      // Only the combined pattern (a time in it, by its parts or by its style); the day alone stays as it is.
      const resolved = this.resolvedOptions() as Intl.ResolvedDateTimeFormatOptions & { timeStyle?: string };
      if (resolved.hour === undefined && resolved.timeStyle === undefined) return original.call(this, date);
      return [
        { type: "hour", value: "14" },
        { type: "literal", value: " " },
        { type: "day", value: "9" },
        { type: "literal", value: " " },
        { type: "minute", value: "05" },
      ];
    });
    try {
      const at = new Date(2026, 10, 9, 14, 5);
      const layout = dateTimeLayout(at, { language: "de", hourCycle: "h23", date: "short" });
      expect(layout).toMatchObject({ fallback: true, joiner: ", ", order: "date-time", lead: "", trail: "" });
      expect(formatDateTime(at, { language: "de", hourCycle: "h23", date: "short" })).toBe(`${layout!.date}, 14:05`);
    } finally {
      spy.mockRestore();
    }
  });

  const at = new Date(2026, 10, 9, 14, 5, 7);
  /** Letters and digits only: "Mo." before a time and "Mo" alone are the same day. */
  const core = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

  // Review c1-1, S-1: the joint between day and time was cut out of a sample
  // string and swallowed a digit ("Mo., 014:05"). The class: every shape, every
  // language, both hour cycles, an hour before ten, after midnight and after noon.
  for (const language of LANGUAGES) {
    for (const hourCycle of CYCLES) {
      it(`${language} ${hourCycle}: every shape is the language's day, a joint without a digit, and the clock time`, () => {
        for (const style of Object.keys(DATE_STYLES) as DateStyle[]) {
          for (const hour of [0, 9, 14]) {
            const when = new Date(2026, 10, 9, hour, 5);
            const options = { language, hourCycle, date: style };
            const layout = dateTimeLayout(when, options)!;
            const label = `${language} ${hourCycle} ${style} ${hour}:05`;
            expect(layout.fallback, label).toBe(false);
            expect(layout.time, label).toBe(formatTime(when, { language, hourCycle }));
            expect(core(layout.date), label).toBe(core(formatDate(when, style, { language })));
            for (const literal of [layout.lead, layout.joiner, layout.trail]) expect(literal, label).not.toMatch(/\d/);
            const [first, second] = layout.order === "date-time" ? [layout.date, layout.time] : [layout.time, layout.date];
            expect(formatDateTime(when, options), label).toBe(`${layout.lead}${first}${layout.joiner}${second}${layout.trail}`);
          }
        }
      });
    }
  }

  it("keeps the date of zh-CN as it is when the hour cycle is forced (one Intl pattern would change it)", () => {
    expect(formatDateTime(at, { language: "zh-CN", hourCycle: "h23" }).startsWith(formatDate(at, "medium", { language: "zh-CN" }))).toBe(true);
  });

  it("uses the language's own joint and order", () => {
    expect(formatDateTime(at, { language: "de", hourCycle: "h23" })).toBe("09.11.2026, 14:05");
    expect(formatDateTime(at, { language: "en", hourCycle: "h12" })).toMatch(/^Nov 9, 2026, 2:05\sPM$/);
    expect(formatDateTime(at, { language: "ja", hourCycle: "h23" })).toBe("2026/11/09 14:05");
    expect(formatDateTime(at, { language: "de", hourCycle: "h23", date: "weekdayShortDayMonthLong", year: true })).toBe("Mo., 9. November 2026 um 14:05");
    expect(formatDateTime(at, { language: "de", hourCycle: "h23", seconds: true })).toBe("09.11.2026, 14:05:07");
    // The snooze toast's shape (S-1): the hour keeps its digits, before ten and after midnight.
    expect(formatDateTime(at, { language: "de", hourCycle: "h23", date: "weekday" })).toBe("Mo., 14:05");
    expect(formatDateTime(new Date(2026, 10, 9, 0, 5), { language: "de", hourCycle: "h23", date: "weekday" })).toBe("Mo., 00:05");
    expect(formatDateTime(new Date(2026, 10, 9, 9, 5), { language: "de", hourCycle: "h12", date: "weekday" })).toMatch(/^Mo\., 9:05\sAM$/);
    expect(formatDateTime(at, { language: "fr", hourCycle: "h23", date: "weekday" })).toBe("lun. 14:05");
    // Japanese puts the time before a weekday.
    expect(formatDateTime(at, { language: "ja", hourCycle: "h23", date: "weekday" })).toBe("14:05 (月)");
  });
});

describe("relative", () => {
  // Local wall times: New Year's Eve is the same evening in every zone the tests run in.
  const NOW = new Date(2026, 11, 31, 23).getTime();

  it("turns to a date after a week, with the year across New Year", () => {
    expect(formatRelative(new Date(2026, 11, 31, 22).getTime(), { language: "de", now: NOW })).toBe("vor 1 Stunde");
    expect(formatRelative(new Date(2027, 0, 1, 2).getTime(), { language: "en", now: NOW })).toBe("in 3 hours");
    expect(formatRelative(new Date(2026, 11, 20, 10).getTime(), { language: "de", now: NOW })).toBe("20. Dez.");
    expect(formatRelative(new Date(2027, 0, 20, 10).getTime(), { language: "de", now: NOW })).toBe("20. Jan. 2027");
  });

  it("counts calendar days on dates, not on 24-hour steps — over midnight and over the change of summer time", () => {
    expect(calendarDaysBetween(new Date(2026, 10, 9, 23, 59), new Date(2026, 10, 10, 0, 1))).toBe(1);
    expect(calendarDaysBetween(new Date(2026, 2, 28, 12), new Date(2026, 2, 30, 0, 30))).toBe(2);
    expect(calendarDaysBetween(new Date(2026, 9, 24, 0, 30), new Date(2026, 9, 26, 23, 30))).toBe(2);
    expect(formatRelativeDay(new Date(2026, 10, 10), { language: "de", now: new Date(2026, 10, 9, 23, 59) })).toBe("morgen");
  });
});

describe("the device's clock", () => {
  it("takes the system's own setting over the runtime's region", () => {
    expect(setDeviceClock({ hourCycle: "h12" })).toBe(true);
    expect(deviceHourCycle()).toBe("h12");
    expect(formatTime(new Date(2026, 10, 9, 14, 5), { language: "de" })).toMatch(/^2:05\sPM$/);
    expect(setDeviceClock({ hourCycle: "h23" })).toBe(true);
    expect(formatTime(new Date(2026, 10, 9, 14, 5), { language: "en" })).toBe("14:05");
  });

  it("reads a region where the system has no switch (Linux LC_TIME, macOS without the switch)", () => {
    setDeviceClock({ region: "en_GB.UTF-8" });
    expect(deviceHourCycle()).toBe("h23");
    setDeviceClock({ region: "en_US.UTF-8" });
    expect(deviceHourCycle()).toBe("h12");
    setDeviceClock({ region: "C" });
    expect(deviceHourCycle()).toBe("h23");
  });

  it("reads a POSIX region as Linux writes it: C and POSIX are 24 hours, the encoding and the modifier are dropped", () => {
    for (const [region, expected] of [
      ["C", "h23"],
      ["C.UTF-8", "h23"],
      ["POSIX", "h23"],
      ["de_DE@euro", "h23"],
      ["en_US.UTF-8@x", "h12"],
      ["en_US@euro", "h12"],
      ["en_DK.UTF-8", "h23"],
    ] as const) {
      expect(hourCycleOfRegion(region), region).toBe(expected);
    }
  });

  it("falls back to the runtime's region when the shell has no answer", () => {
    for (const [reported, expected] of [["h12", "h12"], ["h11", "h12"], ["h23", "h23"], ["h24", "h23"], [undefined, null]] as const) {
      expect(hourCycleOfIntl(reported), String(reported)).toBe(expected);
    }
    setDeviceClock(null);
    // The runtime of the tests is a pinned 24-hour device (scripts/test-clock.mjs).
    expect(deviceHourCycle()).toBe("h23");
  });

  it("a first answer that says what the runtime guessed is no change", () => {
    const heard = vi.fn();
    const stop = onDeviceHourCycleChange(heard);
    // The pinned test runtime says 24 hours.
    expect(setDeviceClock({ hourCycle: "h23" })).toBe(false);
    expect(setDeviceClock({ region: "de_DE.UTF-8" })).toBe(false);
    expect(setDeviceClock(null)).toBe(false);
    stop();
    expect(heard).not.toHaveBeenCalled();
  });

  it("tells listeners of a change, and only of a change", () => {
    const heard = vi.fn();
    const stop = onDeviceHourCycleChange(heard);
    setDeviceClock({ hourCycle: "h12" });
    setDeviceClock({ hourCycle: "h12" });
    setDeviceClock({ hourCycle: "h23" });
    stop();
    setDeviceClock({ hourCycle: "h12" });
    expect(heard).toHaveBeenCalledTimes(2);
  });
});
