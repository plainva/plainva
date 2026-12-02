import { useMemo, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import {
  deviceHourCycle,
  formatDate,
  formatDateRange,
  formatDateTime,
  formatDayKey,
  formatHourMark,
  formatMinuteOfDay,
  formatMinuteRange,
  formatRelative,
  formatRelativeDay,
  formatRelativeUnit,
  formatTime,
  formatTimeRange,
  onDeviceHourCycleChange,
  type DateStyle,
  type HourCycle,
} from "../lib/dateTimeFormat";

/**
 * The date/time formatter bound to the app language and the device's hour
 * cycle, for components. A component that formats through this hook draws
 * again when either changes — the language through i18next, the hour cycle
 * when the shell reports that the person flipped the system's switch.
 */
export function useDateTimeFormat() {
  const { i18n } = useTranslation();
  const language = i18n.language;
  const hourCycle: HourCycle = useSyncExternalStore(onDeviceHourCycleChange, deviceHourCycle, deviceHourCycle);
  return useMemo(() => {
    const base = { language, hourCycle };
    return {
      language,
      hourCycle,
      time: (at: Date | number | string, opts: { seconds?: boolean } = {}) => formatTime(at, { ...base, ...opts }),
      minuteOfDay: (minute: number) => formatMinuteOfDay(minute, base),
      minuteRange: (start: number, end: number) => formatMinuteRange(start, end, base),
      timeRange: (start: Date | number, end: Date | number) => formatTimeRange(start, end, base),
      hourMark: (hour: number) => formatHourMark(hour, base),
      date: (at: Date | number | string, style: DateStyle, opts: { year?: boolean } = {}) => formatDate(at, style, { ...base, ...opts }),
      dayKey: (dayKey: string, style: DateStyle, opts: { year?: boolean } = {}) => formatDayKey(dayKey, style, { ...base, ...opts }),
      dateRange: (start: Date, end: Date, style: DateStyle, opts: { year?: boolean } = {}) => formatDateRange(start, end, style, { ...base, ...opts }),
      dateTime: (at: Date | number | string, opts: { date?: DateStyle; seconds?: boolean; year?: boolean } = {}) => formatDateTime(at, { ...base, ...opts }),
      relative: (at: Date | number | string, now: number) => formatRelative(at, { ...base, now }),
      relativeDay: (day: Date, now: Date) => formatRelativeDay(day, { ...base, now }),
      relativeUnit: (value: number, unit: Intl.RelativeTimeFormatUnit) => formatRelativeUnit(value, unit, base),
    };
  }, [language, hourCycle]);
}

export type DateTimeFormatter = ReturnType<typeof useDateTimeFormat>;
