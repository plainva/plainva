/**
 * Dates and times as the app shows them to a person — the ONE place that turns
 * an instant, a day or a clock reading into text for a human (package O2 of the
 * interface plan, findings T6 and X4 of the review of 2026-11-10).
 *
 * Two sources, never mixed up:
 *
 *  - the WORDS and the ORDER (month names, "Mon", "yesterday", day before
 *    month) come from the app language the caller passes;
 *  - the HOUR CYCLE (14:05 or 2:05 PM) comes from the device. Whoever set their
 *    phone or computer to 24 hours reads 24 hours in every language, and the
 *    other way round. Each shell reads the device's own setting natively
 *    (`setDeviceClock`) because the WebViews do not see it: Android's WebView
 *    and Windows' WebView2 derive the hour cycle from the language region and
 *    ignore the system's 24-hour switch. Until a shell has answered (and in
 *    tests) the runtime's default region stands in.
 *
 * Display only. Nothing formatted here is ever written to a file, an index, a
 * `.base`, frontmatter, ICS or a server, nor compared or sorted on: those
 * places keep their fixed machine formats (ISO strings, `momentFormat.ts` for
 * file names and templates). The lint rule `plainva/date-time-through-formatter`
 * keeps every other display path in the shells and the shared UI on this module.
 */

/** 24 hours (`h23`) or 12 hours with a day period (`h12`). */
export type HourCycle = "h12" | "h23";

export interface DateTimeFormatOptions {
  /** The app's UI language (i18next code, e.g. "de", "en", "pt-BR"). */
  language: string;
  /** Overrides the device's hour cycle — tests only. */
  hourCycle?: HourCycle;
  /** Another time zone than the runtime's (IANA name) — a test that reads what a browser wrote. */
  timeZone?: string;
}

export interface TimeOptions extends DateTimeFormatOptions {
  /** With seconds — where two times of one minute must stay apart (conflict copies, logs). */
  seconds?: boolean;
}

/**
 * The shapes of a date, named by what they show. One name, one shape in every
 * language — a surface picks the shape its room allows, never its own options.
 */
export const DATE_STYLES = {
  /** "Montag, 9. November 2026" · "Monday, November 9, 2026" — a whole day, spelled out. */
  full: { dateStyle: "full" },
  /** "9. November 2026" · "November 9, 2026" */
  long: { day: "numeric", month: "long", year: "numeric" },
  /** "09.11.2026" · "Nov 9, 2026" — the default for a moment in a list or a hint. */
  medium: { dateStyle: "medium" },
  /** "09.11.2026" · "11/09/2026" — numbers only, where columns line up (tables, date tokens). */
  numeric: { day: "2-digit", month: "2-digit", year: "numeric" },
  /** "Montag, 9. November" · "Monday, November 9" — a day heading without the year. */
  weekdayDayMonthLong: { weekday: "long", day: "numeric", month: "long" },
  /** "Mo., 9. November" · "Mon, November 9" */
  weekdayShortDayMonthLong: { weekday: "short", day: "numeric", month: "long" },
  /** "Mo., 9. Nov." · "Mon, Nov 9" */
  weekdayDayMonth: { weekday: "short", day: "numeric", month: "short" },
  /** "Mo., 09.11." · "Mon, 11/09" — compact rows. */
  weekdayDayMonthNumeric: { weekday: "short", day: "2-digit", month: "2-digit" },
  /** "Mo., 9." · "Mon 9" — a calendar column head. */
  weekdayDay: { weekday: "short", day: "numeric" },
  /** "9. November" · "November 9" */
  dayMonthLong: { day: "numeric", month: "long" },
  /** "9. Nov." · "Nov 9" */
  dayMonth: { day: "numeric", month: "short" },
  /** "09.11." · "11/09" — the narrowest day, a phone row. */
  dayMonthNumeric: { day: "2-digit", month: "2-digit" },
  /** "November 2026" */
  monthYear: { month: "long", year: "numeric" },
  /** "Mo." · "Mon" */
  weekday: { weekday: "short" },
  /** "Montag" · "Monday" */
  weekdayLong: { weekday: "long" },
  /** "Nov." · "Nov" */
  month: { month: "short" },
  /** "November" */
  monthLong: { month: "long" },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type DateStyle = keyof typeof DATE_STYLES;

export interface DateOptions extends DateTimeFormatOptions {
  /** Adds the year to a shape that has none (a date outside the current year). */
  year?: boolean;
}

// ---------------------------------------------------------------------------
// The device's clock

/** What a shell learned from its operating system. */
export interface DeviceClock {
  /** The system's own hour-cycle setting, where the system has one. */
  hourCycle?: HourCycle | null;
  /** The region the system formats times in (BCP 47 or POSIX, e.g. "en_GB.UTF-8"), where it has no switch. */
  region?: string | null;
}

let nativeCycle: HourCycle | null = null;
const listeners = new Set<() => void>();

/**
 * The two cycles the app shows, from what `Intl` reports: `h11` (0–11, a few
 * Japanese settings) reads as 12 hours, `h24` (1–24) as 24; nothing is no answer.
 */
export function hourCycleOfIntl(reported: string | undefined): HourCycle | null {
  if (!reported) return null;
  return reported === "h12" || reported === "h11" ? "h12" : "h23";
}

function cycleOfRegion(region: string | undefined): HourCycle | null {
  try {
    const tag = region === undefined ? undefined : region.split(/[.@]/)[0].replace(/_/g, "-");
    if (tag === "C" || tag === "POSIX") return "h23";
    // `hourCycle` is in every engine Plainva runs in, not in the TypeScript lib it targets.
    return hourCycleOfIntl((new Intl.DateTimeFormat(tag, { hour: "numeric" }).resolvedOptions() as { hourCycle?: string }).hourCycle);
  } catch {
    return null;
  }
}

/**
 * The hour cycle of the device: the system's own setting as the shell read it,
 * else the runtime's default region (`Intl` without a locale resolves to the
 * WebView's region — the operating system's on every platform Plainva runs on).
 * An environment that reports nothing (or `h11`/`h24`, which no supported
 * region uses for display) maps onto the nearest of the two.
 */
export function deviceHourCycle(): HourCycle {
  return nativeCycle ?? cycleOfRegion(undefined) ?? "h23";
}

/**
 * A shell hands over what its system said (at start, and again whenever the app
 * comes back to the front: the person may have flipped the switch meanwhile).
 * Returns whether the hour cycle changed; listeners hear of every change.
 */
export function setDeviceClock(clock: DeviceClock | null): boolean {
  const next = clock?.hourCycle ?? (clock?.region ? cycleOfRegion(clock.region) : null) ?? null;
  if (next === nativeCycle) return false;
  nativeCycle = next;
  for (const listener of [...listeners]) listener();
  return true;
}

/** Hears every change of the device's hour cycle. Returns the unsubscribe. */
export function onDeviceHourCycleChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function cycleOf(options: DateTimeFormatOptions): HourCycle {
  return options.hourCycle ?? deviceHourCycle();
}

// ---------------------------------------------------------------------------
// Formatter cache

const cache = new Map<string, Intl.DateTimeFormat>();
function dtf(language: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${language}|${JSON.stringify(options)}`;
  let made = cache.get(key);
  if (!made) {
    try {
      made = new Intl.DateTimeFormat(language, options);
    } catch {
      // An unknown language tag (a hand-edited setting) speaks English rather than throwing in a render.
      made = new Intl.DateTimeFormat("en", options);
    }
    cache.set(key, made);
  }
  return made;
}

const relCache = new Map<string, Intl.RelativeTimeFormat>();
function rtf(language: string): Intl.RelativeTimeFormat {
  let made = relCache.get(language);
  if (!made) {
    try {
      made = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
    } catch {
      made = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    }
    relCache.set(language, made);
  }
  return made;
}

/** A Date from what callers hold: a Date, a timestamp, or an ISO string. Invalid → null. */
function toDate(at: Date | number | string): Date | null {
  const date = at instanceof Date ? at : new Date(at);
  return Number.isNaN(date.getTime()) ? null : date;
}

function zoned(options: Intl.DateTimeFormatOptions, timeZone: string | undefined): Intl.DateTimeFormatOptions {
  return timeZone ? { ...options, timeZone } : options;
}

function timeParts(cycle: HourCycle, seconds: boolean): Intl.DateTimeFormatOptions {
  return {
    hour: cycle === "h23" ? "2-digit" : "numeric",
    minute: "2-digit",
    ...(seconds ? { second: "2-digit" } : {}),
    hourCycle: cycle,
  };
}

// ---------------------------------------------------------------------------
// Times of day

/** A local date at a minute of an arbitrary day: only its clock is read. */
function atMinute(minuteOfDay: number): Date {
  const m = Math.max(0, Math.min(24 * 60 - 1, Math.round(minuteOfDay)));
  return new Date(2000, 0, 1, Math.floor(m / 60), m % 60);
}

/**
 * A time of day: "14:05" on a 24-hour device, "2:05 PM" (in the app language's
 * words) on a 12-hour one. Invalid input gives "".
 */
export function formatTime(at: Date | number | string, options: TimeOptions): string {
  const date = toDate(at);
  if (!date) return "";
  return dtf(options.language, zoned(timeParts(cycleOf(options), !!options.seconds), options.timeZone)).format(date);
}

/** A time of day given as minutes after midnight (the calendar grids' and the tasks' unit). No zone applies. */
export function formatMinuteOfDay(minute: number, options: DateTimeFormatOptions): string {
  // A minute that is no number (an unset field) is no time; Intl would throw on it in a render.
  if (!Number.isFinite(minute)) return "";
  return dtf(options.language, timeParts(cycleOf(options), false)).format(atMinute(minute));
}

/** A start–end range of the same day: "09:00–10:30" or "9:00 AM–10:30 AM". */
export function formatMinuteRange(startMinute: number, endMinute: number, options: DateTimeFormatOptions): string {
  return `${formatMinuteOfDay(startMinute, options)}–${formatMinuteOfDay(endMinute, options)}`;
}

/** "14:00–15:30" for two instants of one day (`formatTime` on both ends). */
export function formatTimeRange(start: Date | number, end: Date | number, options: DateTimeFormatOptions): string {
  return `${formatTime(start, options)}–${formatTime(end, options)}`;
}

/**
 * The label of an hour line on a time axis: "14:00" on a 24-hour device, the
 * hour alone with its day period ("2 PM") on a 12-hour one — the minutes of an
 * hour line are always zero, and the narrow gutter has no room for them.
 */
export function formatHourMark(hour: number, options: DateTimeFormatOptions): string {
  if (!Number.isFinite(hour)) return "";
  const cycle = cycleOf(options);
  if (cycle === "h23") return formatMinuteOfDay(hour * 60, options);
  return dtf(options.language, { hour: "numeric", hourCycle: cycle }).format(atMinute(hour * 60));
}

// ---------------------------------------------------------------------------
// Days

function dateOptions(style: DateStyle, year: boolean | undefined): Intl.DateTimeFormatOptions {
  const shape: Intl.DateTimeFormatOptions = DATE_STYLES[style];
  return year && !("year" in shape) && !("dateStyle" in shape) ? { ...shape, year: "numeric" } : shape;
}

/** A day in one of the named shapes. Invalid input gives "". */
export function formatDate(at: Date | number | string, style: DateStyle, options: DateOptions): string {
  const date = toDate(at);
  if (!date) return "";
  return dtf(options.language, zoned(dateOptions(style, options.year), options.timeZone)).format(date);
}

/** A local calendar day given as `YYYY-MM-DD` (a daily note, a due date): no zone shifts it. */
export function formatDayKey(dayKey: string, style: DateStyle, options: DateOptions): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dayKey);
  if (!m) return dayKey;
  return formatDate(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), style, { ...options, timeZone: undefined });
}

/** "9.–15. Nov." · "Nov 9 – 15" — a span of days, with the language's own range rules. */
export function formatDateRange(start: Date, end: Date, style: DateStyle, options: DateOptions): string {
  const fmt = dtf(options.language, zoned(dateOptions(style, options.year), options.timeZone));
  const range = (fmt as Intl.DateTimeFormat & { formatRange?: (a: Date, b: Date) => string }).formatRange;
  if (typeof range === "function") return range.call(fmt, start, end);
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

// ---------------------------------------------------------------------------
// Day and time together

/**
 * What stands between a day and its time in this language and shape — ", " in
 * German and English, a space in Japanese — read off the language's own
 * combined pattern once. The two halves are formatted apart, because a single
 * Intl pattern with a forced hour cycle can change the DATE (zh-CN medium turns
 * "2026/11/9" into "2026年11月9日" once `hourCycle` is set).
 */
const joiners = new Map<string, string>();
function joinerOf(language: string, style: DateStyle): string {
  const key = `${language}|${style}`;
  const known = joiners.get(key);
  if (known !== undefined) return known;
  const probe = new Date(2001, 1, 3, 4, 5);
  const shape = DATE_STYLES[style] as Intl.DateTimeFormatOptions;
  const combinedOptions: Intl.DateTimeFormatOptions = "dateStyle" in shape ? { ...shape, timeStyle: "short" } : { ...shape, hour: "numeric", minute: "2-digit" };
  const combined = dtf(language, combinedOptions).format(probe);
  const day = dtf(language, shape).format(probe);
  const time = dtf(language, "dateStyle" in shape ? { timeStyle: "short" } : { hour: "numeric", minute: "2-digit" }).format(probe);
  let joiner = ", ";
  if (combined.startsWith(day) && combined.endsWith(time) && combined.length >= day.length + time.length) {
    joiner = combined.slice(day.length, combined.length - time.length);
  }
  joiners.set(key, joiner);
  return joiner;
}

/**
 * A day and its time of day: the day in the named shape (`medium` unless the
 * caller asks otherwise), the clock through `formatTime`, so the time reads the
 * same as every other clock time on the screen. Invalid input gives "".
 */
export function formatDateTime(at: Date | number | string, options: TimeOptions & { date?: DateStyle; year?: boolean }): string {
  const date = toDate(at);
  if (!date) return "";
  const style = options.date ?? "medium";
  return `${formatDate(date, style, options)}${joinerOf(options.language, style)}${formatTime(date, options)}`;
}

// ---------------------------------------------------------------------------
// Relative

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** One relative step in the language's words: "yesterday", "in 3 days", "vor 2 Stunden". */
export function formatRelativeUnit(value: number, unit: Intl.RelativeTimeFormatUnit, options: Pick<DateTimeFormatOptions, "language">): string {
  return rtf(options.language).format(value, unit);
}

/**
 * "2 hours ago", "yesterday", "3 Nov" — how long ago (or until) a moment is.
 * Near times are relative because that is how people think of them; after a
 * week the relative phrase stops helping and the date takes over (with the year
 * when it is another year). Takes `now` where the caller holds one; without it
 * the moment of the call counts (a card that is drawn once, like a comment).
 */
export function formatRelative(at: Date | number | string, options: DateTimeFormatOptions & { now?: number }): string {
  const date = toDate(at);
  if (!date) return typeof at === "string" ? at : "";
  const now = options.now ?? Date.now();
  const diff = date.getTime() - now;
  const abs = Math.abs(diff);
  if (abs < MINUTE) return formatRelativeUnit(0, "second", options);
  if (abs < HOUR) return formatRelativeUnit(Math.round(diff / MINUTE), "minute", options);
  if (abs < DAY) return formatRelativeUnit(Math.round(diff / HOUR), "hour", options);
  if (abs < 7 * DAY) return formatRelativeUnit(Math.round(diff / DAY), "day", options);
  return formatDate(date, "dayMonth", { ...options, year: date.getFullYear() !== new Date(now).getFullYear() });
}

/**
 * A calendar day relative to today in whole days: "today", "tomorrow",
 * "in 3 days" — counted on local midnights, so 23:59 to 00:01 is one day.
 */
export function formatRelativeDay(day: Date, options: DateTimeFormatOptions & { now: Date }): string {
  return formatRelativeUnit(calendarDaysBetween(options.now, day), "day", options);
}

/** Whole local calendar days from `from` to `to` (DST-safe: counted on dates, not on milliseconds). */
export function calendarDaysBetween(from: Date, to: Date): number {
  const a = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
  const b = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
  return Math.round((b - a) / DAY);
}

// ---------------------------------------------------------------------------
// Old names of the mail surfaces, which another strand of work is changing at
// the same time. They are this module's functions under their former names and
// go once the mail surfaces call `formatTime`/`formatDateTime` directly.

/** @deprecated `formatTime`. */
export const formatClockTime = (at: Date | number, options: TimeOptions): string => formatTime(at, options);

/** @deprecated `formatDateTime` with a named date style. */
export function formatDateAndTime(at: Date | number, options: TimeOptions & { date?: Intl.DateTimeFormatOptions }): string {
  const day = toDate(at);
  if (!day) return "";
  return `${dtf(options.language, zoned(options.date ?? { dateStyle: "medium" }, options.timeZone)).format(day)}, ${formatTime(day, options)}`;
}
