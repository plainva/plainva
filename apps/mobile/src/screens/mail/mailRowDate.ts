import { calendarDaysBetween, formatDate, formatTime } from "@plainva/ui";

/**
 * A mail row's date: the time of day for today's mail, the day for any other day, older or ahead (interface plan O2:
 * one formatter). `now` is the moment the list is drawn.
 */
export function mailRowDate(ts: number, lang: string, now: Date = new Date()): string {
  if (!ts) return "";
  const d = new Date(ts);
  return calendarDaysBetween(d, now) === 0 ? formatTime(d, { language: lang }) : formatDate(d, "dayMonthNumeric", { language: lang });
}
