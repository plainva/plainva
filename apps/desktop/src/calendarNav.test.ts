// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CALENDAR_REQUEST_TTL_MS,
  consumePendingCalendarDay,
  consumePendingCalendarEvent,
  requestCalendarDay,
  requestCalendarNewEventDay,
  takePendingNewEventDay,
} from "@plainva/ui";

/**
 * The hand-off to the calendar (plan C5; review of c5, round 1, H-4 and R18): a day, an appointment's preview, a new
 * appointment on a day. What the calendar does not take goes stale, and a later day without an appointment never
 * opens the preview an earlier request asked for.
 */
const ref = { accountId: "acc", calendarId: "cal", uid: "u1", startTs: 1 };

afterEach(() => {
  vi.useRealTimers();
  consumePendingCalendarDay();
  consumePendingCalendarEvent();
  takePendingNewEventDay();
});

describe("the calendar hand-off", () => {
  it("parks a day and its appointment once, and a later day without one drops it", () => {
    requestCalendarDay("2026-11-12", { event: ref });
    requestCalendarDay("2026-11-13");
    expect(consumePendingCalendarDay()).toBe("2026-11-13");
    expect(consumePendingCalendarEvent()).toBeNull();
    requestCalendarDay("2026-11-12", { event: ref });
    expect(consumePendingCalendarEvent()).toEqual(ref);
    expect(consumePendingCalendarEvent()).toBeNull();
  });

  it("lets an appointment's preview and a new appointment's day go stale when the calendar does not take them", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    requestCalendarDay("2026-11-12", { event: ref });
    requestCalendarNewEventDay("2026-11-12");
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30).getTime() + CALENDAR_REQUEST_TTL_MS + 1);
    expect(consumePendingCalendarEvent()).toBeNull();
    expect(takePendingNewEventDay()).toBeNull();
  });

  it("hands a fresh new appointment's day over once", () => {
    requestCalendarNewEventDay("2026-11-12");
    expect(takePendingNewEventDay()).toBe("2026-11-12");
    expect(takePendingNewEventDay()).toBeNull();
  });
});
