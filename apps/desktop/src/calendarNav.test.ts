// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { PimEventRow } from "@plainva/core";
import {
  consumePendingCalendarDay,
  consumePendingCalendarEvent,
  requestCalendarDay,
  requestNew,
  requestNewEventOnDay,
  takePendingNewEventDay,
  takePendingNewText,
  useCalendarPreviewRequest,
} from "@plainva/ui";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * The hand-off to the calendar (plan C5; review of c5, round 2, rule 5): a request goes whole or not at all. A day
 * and its appointment are taken together however long the calendar takes to load; the day of "New event" belongs to
 * exactly the request that carried it, so a later "New event" from the palette never opens on that day.
 */
const ref = { accountId: "acc", calendarId: "cal", uid: "u1", startTs: 1 };

afterEach(() => {
  vi.useRealTimers();
  consumePendingCalendarDay();
  consumePendingCalendarEvent();
  takePendingNewEventDay();
  takePendingNewText("event");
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

  it("gives a calendar part that loads for 11 s the whole request: the day, the preview and the new event's day", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    requestCalendarDay("2026-11-12", { event: ref });
    requestNewEventOnDay("2026-11-12");
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30, 11));
    expect(consumePendingCalendarDay()).toBe("2026-11-12");
    expect(consumePendingCalendarEvent()).toEqual(ref);
    expect(takePendingNewText("event")).toBe("");
    expect(takePendingNewEventDay()).toBe("2026-11-12");
  });

  it("never opens a later \"New event\" from elsewhere on a day an earlier request asked for", () => {
    requestNewEventOnDay("2026-11-12");
    // The calendar never took that one; the palette asks for a new event now.
    requestNew("event");
    expect(takePendingNewText("event")).toBe("");
    expect(takePendingNewEventDay()).toBeNull();
  });

  it("hands a new event's day over once", () => {
    requestNewEventOnDay("2026-11-12");
    expect(takePendingNewEventDay()).toBe("2026-11-12");
    expect(takePendingNewEventDay()).toBeNull();
  });
});

describe("the calendar's side: the preview of an asked-for appointment", () => {
  const row = { accountId: "acc", calendarId: "cal", uid: "u1", start: { ts: 1 } } as unknown as PimEventRow;
  async function calendar() {
    const onPreview = vi.fn();
    const days: unknown[] = [];
    const host = document.createElement("div");
    const root = createRoot(host);
    const Probe = ({ events }: { events: PimEventRow[] }) => {
      useCalendarPreviewRequest(events, (d: unknown) => days.push(d), onPreview);
      return null;
    };
    const render = (events: PimEventRow[]) => act(async () => root.render(createElement(Probe, { events })));
    return { onPreview, days, render, unmount: () => act(async () => root.unmount()) };
  }

  it("counts its deadline from the moment the calendar took the request: an 11-second load still opens the preview", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    requestCalendarDay("2026-11-12", { event: ref });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30, 11));
    const c = await calendar();
    await c.render([]);
    expect(c.days).toContain("2026-11-12");
    await c.render([row]);
    expect(c.onPreview).toHaveBeenCalledWith(row);
    await c.unmount();
  });

  it("drops an appointment that does not turn up within the deadline: it never opens later out of the blue", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30));
    requestCalendarDay("2026-11-12", { event: ref });
    const c = await calendar();
    await c.render([]);
    vi.setSystemTime(new Date(2026, 10, 11, 10, 30, 11));
    await c.render([]);
    await c.render([row]);
    expect(c.onPreview).not.toHaveBeenCalled();
    await c.unmount();
  });
});
