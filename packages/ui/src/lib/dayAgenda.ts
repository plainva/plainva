/**
 * What belongs on one day, and in what order (S32).
 *
 * "Today" is not one list. It is three sources that answer the same question —
 * the daily note (what I wrote), the calendar (where I have to be) and the due
 * tasks (what I owe) — and until now the phone showed only the first, plus the
 * notes that happened to be edited that day. A day surface that omits the
 * appointments is not a day surface; it is a file listing with a date on it.
 *
 * The merge lives here rather than in the screen because the ORDER is a
 * judgement, not a rendering detail, and both shells have to make it the same
 * way:
 *
 *  - All-day events come first. They frame the day rather than sit inside it;
 *    an all-day event sorted by its 00:00 start would collide with an early
 *    meeting and read as if it were happening at midnight.
 *  - Timed events follow in clock order, because that is the order they will
 *    happen in.
 *  - Due tasks come last: on today what is late first, oldest first, then
 *    what is due on the day, in the planner's order (priority, then a chosen
 *    time, then the name). Which tasks those are is `dueTasksForDay`'s
 *    answer — both sources, the database and the checkboxes in notes — so the
 *    Today screen cannot disagree with the planner's Today list again
 *    (TestFlight, build 136).
 *
 * Ties keep a stable order by title so the list does not reshuffle between two
 * reads of the same day.
 */
import { dueTasksForDay } from "./dueTasks";
import type { PlannerRow } from "./taskPlanner";

export interface AgendaEvent {
  uid: string;
  title: string;
  allDay: boolean;
  /** Epoch ms of the start; ignored for all-day entries. */
  startMs: number;
  /** Calendar-local label, e.g. "09:30". Empty for all-day. */
  timeLabel?: string;
  location?: string;
}

/** A task on a day: the planner's row — a database entry or a checkbox in a note. */
export type AgendaTask = PlannerRow;

export type AgendaItem =
  | { kind: "event"; event: AgendaEvent }
  /** `overdue`: due before today and listed on today because it is late. */
  | { kind: "task"; task: AgendaTask; overdue: boolean };

export interface DayAgendaOptions {
  /** Lists the day's finished tasks too. */
  includeDone?: boolean;
  /** Today on the calendar. Without it no day counts as today and nothing as late. */
  today?: string;
  /** Today in the diary, for a surface that selects days by it (`dueTasksForDay`). */
  diaryToday?: string;
}

/**
 * Epoch-ms window of one local ISO day — the range a cache query needs: from
 * the day's local midnight to the next day's. Never "start plus 24 hours": the
 * days a clock changes are 23 or 25 hours long (finding c5 review 2026-12-01).
 */
export function dayWindow(iso: string): { start: number; end: number } {
  const [y, m, d] = iso.split("-").map(Number);
  return { start: new Date(y, (m ?? 1) - 1, d ?? 1).getTime(), end: new Date(y, (m ?? 1) - 1, (d ?? 1) + 1).getTime() };
}

/** Local midnight at the start of the day of `date`. */
export function localDayStart(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Local midnight at the end of the day of `date` — the next day's start. */
export function localDayEnd(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
}

/**
 * `date` moved by `days` calendar days at the same wall-clock time — a step by
 * days, never by multiples of 24 hours (which land on the wrong day across a
 * clock change when the time is near midnight).
 */
export function addLocalDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds(), date.getMilliseconds());
}

/**
 * Calendar days from the day of `from` to the day of `to` (negative when `to`
 * is earlier). Two local midnights differ by 23, 24 or 25 hours a day, so the
 * rounded quotient is exact.
 */
export function calendarDaysBetween(from: Date, to: Date): number {
  return Math.round((localDayStart(to) - localDayStart(from)) / 86_400_000);
}

/** Epoch ms of `minutes` past local midnight on the day `iso`, by the wall clock (09:00 is 09:00 on a short day too). */
export function atLocalMinutes(iso: string, minutes: number): number {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1, Math.floor(minutes / 60), minutes % 60).getTime();
}

/**
 * Merges events and due tasks into the one ordered list a day surface shows.
 *
 * Events are filtered by the caller's window (the cache query already does
 * that); tasks are chosen here by `dueTasksForDay`, because a task list is
 * never day-scoped at the source.
 */
export function buildDayAgenda(
  iso: string,
  events: readonly AgendaEvent[],
  tasks: readonly AgendaTask[],
  opts: DayAgendaOptions = {},
): AgendaItem[] {
  const byTitle = (a: string, b: string) => a.localeCompare(b);

  const allDay = events
    .filter((e) => e.allDay)
    .sort((a, b) => byTitle(a.title, b.title));

  const timed = events
    .filter((e) => !e.allDay)
    .sort((a, b) => a.startMs - b.startMs || byTitle(a.title, b.title));

  // A task finished today still belongs to today's record, but it is not
  // something to do — the caller decides, and the default is the actionable
  // list, because that is what a day surface is for.
  const { overdue, due } = dueTasksForDay(tasks, iso, {
    // Without a today, no day is today: a sentinel no day key equals.
    today: opts.today ?? "",
    diaryToday: opts.diaryToday,
    includeDone: opts.includeDone,
  });

  return [
    ...allDay.map((event) => ({ kind: "event" as const, event })),
    ...timed.map((event) => ({ kind: "event" as const, event })),
    ...overdue.map((task) => ({ kind: "task" as const, task, overdue: true })),
    ...due.map((task) => ({ kind: "task" as const, task, overdue: false })),
  ];
}

/**
 * The strip runs in BOTH directions (redesign § 3.6). It used to end at
 * tomorrow, which quietly made the surface a review tool: you could see what
 * you had done and not what is coming. A day view whose future is one day long
 * cannot answer "what does next week look like".
 */
export function buildDayStrip(today: Date, back: number, forward: number): Date[] {
  const days: Date[] = [];
  for (let offset = -back; offset <= forward; offset++) {
    const d = new Date(today);
    d.setDate(d.getDate() + offset);
    days.push(d);
  }
  return days;
}
