import { useEffect, useState } from "react";
import type { PimEventRow } from "@plainva/core";
import { CALENDAR_GOTO_EVENT, CALENDAR_REQUEST_TTL_MS, consumePendingCalendarDay, consumePendingCalendarEvent, type CalendarEventRef } from "./calendarNav";

/**
 * The calendar's side of a day hand-off (plan C5; c5 review, round 2, rule 5): the day it is asked to show, and the
 * preview of an appointment on it once the calendar has read that appointment. Taken whole — a day and its
 * appointment together, on mount and on every later hand-off. An appointment that does not turn up within
 * `CALENDAR_REQUEST_TTL_MS` from the moment the calendar TOOK the request goes stale: it never opens later out of the
 * blue. A calendar part that took long to load loses nothing, because the deadline starts when it is there.
 */
export function useCalendarPreviewRequest(events: readonly PimEventRow[], applyDay: (dayKey: unknown) => void, onPreview: (event: PimEventRow) => void): void {
  const [request, setRequest] = useState<(CalendarEventRef & { at: number }) | null>(null);
  useEffect(() => {
    applyDay(consumePendingCalendarDay());
    // Only a request that is there: an effect that runs twice (React's strict mode) must not take back on its second
    // run what its first one took.
    const parked = consumePendingCalendarEvent();
    if (parked) setRequest({ ...parked, at: Date.now() });
    const onGoto = (e: Event) => {
      applyDay((e as CustomEvent).detail?.dayKey);
      const event = consumePendingCalendarEvent();
      if (event) setRequest({ ...event, at: Date.now() });
    };
    window.addEventListener(CALENDAR_GOTO_EVENT, onGoto);
    return () => window.removeEventListener(CALENDAR_GOTO_EVENT, onGoto);
  }, [applyDay]);
  useEffect(() => {
    if (!request) return;
    if (Date.now() - request.at > CALENDAR_REQUEST_TTL_MS) {
      setRequest(null);
      return;
    }
    const hit = events.find((e) => e.accountId === request.accountId && e.calendarId === request.calendarId && e.uid === request.uid && e.start.ts === request.startTs);
    if (!hit) return;
    setRequest(null);
    onPreview(hit);
  }, [request, events, onPreview]);
}
