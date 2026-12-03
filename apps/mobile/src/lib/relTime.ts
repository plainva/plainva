import { formatRelativeUnit } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";

/**
 * "2 hours ago" for a timestamp, in the app language. Takes `now` as an
 * argument rather than reading the clock, so callers stay pure: the value is
 * computed in an effect and rendered from state (the React compiler rejects a
 * render that reads the clock, and the screenshot baseline needs a fixed one).
 * The words come from the shared formatter (lib/dateTimeFormat.ts).
 */
export function relTimeAt(now: number, ts?: number): string | null {
  if (!ts) return null;
  const language = { language: i18n.language };
  const mins = Math.round((ts - now) / 60000);
  if (mins > -60) return formatRelativeUnit(mins, "minute", language);
  const hours = Math.round(mins / 60);
  if (hours > -24) return formatRelativeUnit(hours, "hour", language);
  return formatRelativeUnit(Math.round(hours / 24), "day", language);
}
