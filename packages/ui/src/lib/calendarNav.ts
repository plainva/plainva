/**
 * Hand-off "show this day in the calendar" — from the sidebar calendar, a
 * reminder, the assistant's `open-calendar` with a day (plan KI-Harness P4-4),
 * the desktop's Today view (plan C5). The calendar may not be mounted yet when
 * it is asked (searchJump park pattern): the day is parked here AND announced
 * via the window event — a mounted calendar reacts to the event, a freshly
 * mounting one consumes the park. Both shells share it since the assistant
 * opens the calendar in both.
 */

export const CALENDAR_GOTO_EVENT = "plainva-calendar-goto-day";

/** One appointment, as the cache names it: an occurrence of a series by its start. */
export interface CalendarEventRef {
  accountId: string;
  calendarId: string;
  uid: string;
  startTs: number;
}

let pendingDay: string | null = null;
let pendingEvent: { ref: CalendarEventRef; at: number } | null = null;
let pendingNewEventDay: { day: string; at: number } | null = null;

/**
 * How long a parked appointment preview or "new event on this day" waits for the calendar (review of c5, round 1):
 * a request the calendar never took — it failed to load, or it was not opened after all — goes stale, so a later
 * "New event" from the palette starts now and not on a day asked for long ago, and a preview never opens out of the
 * blue when its appointment turns up later.
 */
export const CALENDAR_REQUEST_TTL_MS = 10_000;
const fresh = (at: number) => Date.now() - at <= CALENDAR_REQUEST_TTL_MS;

/**
 * Shows a day; with `event`, also that appointment's preview once the calendar
 * has read it — the way a day surface opens an appointment on the desktop,
 * where the preview and the editor live in the calendar.
 */
export function requestCalendarDay(dayKey: string, opts: { event?: CalendarEventRef } = {}): void {
  pendingDay = dayKey;
  // A day without an appointment drops an earlier request for one: it never opens a preview of another time.
  pendingEvent = opts.event ? { ref: opts.event, at: Date.now() } : null;
  window.dispatchEvent(new CustomEvent(CALENDAR_GOTO_EVENT, { detail: { dayKey } }));
}

export function consumePendingCalendarDay(): string | null {
  const v = pendingDay;
  pendingDay = null;
  return v;
}

/** The appointment whose preview a day hand-off asked for, once. */
export function consumePendingCalendarEvent(): CalendarEventRef | null {
  const v = pendingEvent;
  pendingEvent = null;
  return v && fresh(v.at) ? v.ref : null;
}

/**
 * "New event" for a chosen day (the desktop's Today view): parked before the
 * shell's `requestNew("event")`, so the calendar's quick create starts on that
 * day at 09:00 — the phone's Today screen does the same — instead of now.
 */
export function requestCalendarNewEventDay(dayKey: string): void {
  pendingNewEventDay = { day: dayKey, at: Date.now() };
}

export function takePendingNewEventDay(): string | null {
  const v = pendingNewEventDay;
  pendingNewEventDay = null;
  return v && fresh(v.at) ? v.day : null;
}
