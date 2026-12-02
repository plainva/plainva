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

import { newRequestSerial, requestNew } from "./pendingNew";
import { PART_LOAD_TIMEOUT_MS } from "./partLoad";

let pendingDay: { day: string; at: number } | null = null;
let pendingEvent: (CalendarEventRef & { at: number }) | null = null;
let pendingNewEventDay: { day: string; serial: number; at: number } | null = null;

/**
 * A request to the calendar goes whole or not at all (c5 review, round 2, rule 5): a day and its appointment are
 * parked and taken together, with no clock between them — a calendar part that takes long to load still gets both —
 * and the calendar itself gives an appointment it cannot find a deadline counted from the moment it took the
 * request (`CalendarView`). "New event on a day" is one request: its day belongs to exactly the `requestNew("event")`
 * that carries it, so a later "New event" from anywhere else never opens on a day asked for long ago.
 */

/**
 * Shows a day; with `event`, also that appointment's preview once the calendar
 * has read it — the way a day surface opens an appointment on the desktop,
 * where the preview and the editor live in the calendar.
 */
export function requestCalendarDay(dayKey: string, opts: { event?: CalendarEventRef } = {}): void {
  const at = Date.now();
  pendingDay = { day: dayKey, at };
  // A day without an appointment drops an earlier request for one: it never opens a preview of another time.
  pendingEvent = opts.event ? { ...opts.event, at } : null;
  window.dispatchEvent(new CustomEvent(CALENDAR_GOTO_EVENT, { detail: { dayKey } }));
}

/**
 * How long a parked request to the calendar holds, counted from the REQUEST (c5 review, round 3, rule 4): long
 * enough for a calendar part that loads slowly — up to the part loader's own deadline — and then for the
 * appointment to turn up; a request the calendar takes later than that (its part failed and loaded hours after, or
 * nothing took it) is stale and never jumps to an old day or opens anything out of the blue.
 */
export const CALENDAR_REQUEST_REACH_MS = PART_LOAD_TIMEOUT_MS + 10_000;
const fresh = (at: number) => Date.now() - at <= CALENDAR_REQUEST_REACH_MS;

export function consumePendingCalendarDay(): string | null {
  const v = pendingDay;
  pendingDay = null;
  return v && fresh(v.at) ? v.day : null;
}

/** The appointment whose preview a day hand-off asked for, once, with the moment it was asked for. */
export function consumePendingCalendarEvent(): (CalendarEventRef & { at: number }) | null {
  const v = pendingEvent;
  pendingEvent = null;
  return v && fresh(v.at) ? v : null;
}

/**
 * "New event" for a chosen day (the desktop's Today view): the calendar's quick create starts on that day at 09:00 —
 * the phone's Today screen does the same — instead of now. One call parks the day and makes the request it belongs to.
 */
export function requestNewEventOnDay(dayKey: string): void {
  pendingNewEventDay = { day: dayKey, serial: newRequestSerial("event") + 1, at: Date.now() };
  requestNew("event");
}

/** The day of the "New event" request being taken now, if that request carried one; once. */
export function takePendingNewEventDay(): string | null {
  const v = pendingNewEventDay;
  pendingNewEventDay = null;
  return v && v.serial === newRequestSerial("event") && fresh(v.at) ? v.day : null;
}
