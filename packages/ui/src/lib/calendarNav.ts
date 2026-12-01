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
let pendingEvent: CalendarEventRef | null = null;
let pendingNewEventDay: string | null = null;

/**
 * Shows a day; with `event`, also that appointment's preview once the calendar
 * has read it — the way a day surface opens an appointment on the desktop,
 * where the preview and the editor live in the calendar.
 */
export function requestCalendarDay(dayKey: string, opts: { event?: CalendarEventRef } = {}): void {
  pendingDay = dayKey;
  pendingEvent = opts.event ?? null;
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
  return v;
}

/**
 * "New event" for a chosen day (the desktop's Today view): parked before the
 * shell's `requestNew("event")`, so the calendar's quick create starts on that
 * day at 09:00 — the phone's Today screen does the same — instead of now.
 */
export function requestCalendarNewEventDay(dayKey: string): void {
  pendingNewEventDay = dayKey;
}

export function takePendingNewEventDay(): string | null {
  const v = pendingNewEventDay;
  pendingNewEventDay = null;
  return v;
}
