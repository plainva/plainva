import { CalendarFold, Sun, type LucideIcon } from "lucide-react";

/**
 * The two signs of a day, one source each (maintainer, 2026-12-07: "Tageseintrag: Variante A bitte";
 * mockup `Tageseintrag_Icon` 2026-12-07). "Today" — the view of one day, its tab, its rail button, its command and the
 * task list of today — is the sun. The daily note — the entry "Daily note" in the rail and the "New" menu, the card of
 * the day in the journal, the calendar's day menu, a note of the daily-notes folder in the phone's lists — is a
 * calendar leaf with a folded corner. The two never share a sign; `apps/desktop/src/dayIcons.test.ts` (and its twin in
 * the phone's package) fails a daily-note place that draws the sun, or any place that takes the sun from lucide
 * instead of from here.
 */
export const TODAY_ICON: LucideIcon = Sun;
export const DAILY_NOTE_ICON: LucideIcon = CalendarFold;
