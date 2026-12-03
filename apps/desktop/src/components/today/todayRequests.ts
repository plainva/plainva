import type { PimEventRow } from "@plainva/core";
import { requestCalendarDay, requestNew, requestNewEventOnDay } from "@plainva/ui";
import { CALENDAR_TAB_PATH, TASKS_TAB_PATH } from "../graph/virtualPaths";
import type { HandoverOutcome } from "../journal/JournalCaptureDialog";

/**
 * Opens a view of this window: `then` runs once the view is shown here — after the question, when leaving asked
 * one —, `onKeep` instead when the person kept what leaving would have taken, or another window shows the view.
 */
export type OpenViewHere = (path: string, then?: () => void, onKeep?: () => void) => void;

/**
 * What the Today view asks of other views, in one place for both windows (c5 review, round 3, rule 4: AppShell and
 * AuxPane used to wire it twice). Every request is parked only once the switch is decided: "keep writing" leaves
 * nothing behind that a calendar or the tasks view, opened hours later, would act on. "New event" carries its day —
 * the calendar's quick create starts on it —, an appointment its preview, a hand-over its text; a hand-over that does
 * not happen gives the text back (`outcome.kept`).
 */
export function todayRequests(openView: OpenViewHere, handedOver: () => void) {
  return {
    openEvent(dayKey: string, e: PimEventRow) {
      openView(CALENDAR_TAB_PATH, () => requestCalendarDay(dayKey, { event: { accountId: e.accountId, calendarId: e.calendarId, uid: e.uid, startTs: e.start.ts } }));
    },
    newEventOnDay(dayKey: string) {
      openView(CALENDAR_TAB_PATH, () => {
        requestCalendarDay(dayKey);
        requestNewEventOnDay(dayKey);
      });
    },
    handoverTask(text: string, outcome?: HandoverOutcome) {
      openView(TASKS_TAB_PATH, () => {
        requestNew("task", text);
        handedOver();
        outcome?.done?.();
      }, () => outcome?.kept?.());
    },
  };
}
