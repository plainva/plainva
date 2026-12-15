/**
 * The day as one stream (plan "Heute als Tagesstrom", 2026-12-07; mockup `Heute_Desktop_2026-12-07.html`, D and T1).
 *
 * "Today" used to be three lists side by side — appointments, what is due, the journal — and what happened when had to
 * be put together from all three. The stream puts everything that has a clock time on one line, in the order it
 * happens; what has no time (a task due on the day without one, a task that is late) stays beside it, so nothing that
 * is owed is lost in the stream (plan, risk 1).
 *
 * The ORDER is a judgement both shells make the same way, so it lives here and not in a screen:
 *
 *  - All-day appointments first: they frame the day. Among themselves in the agenda's order (by title).
 *  - Then by wall-clock minute of the shown day. A journal entry before the vault's day boundary (01:30 with a 04:00
 *    boundary) was written after midnight and belongs at the END of its diary day, not at its start.
 *  - Equal minutes: appointment before task before journal entry — where you had to be, what you owed, what you wrote
 *    about it. Then the order the source gave (stable).
 *
 * The place of "now" exists only on the diary's today. It is a minute of the shown day; the stream is split before
 * the first item that starts later. Every item before it is `past`, except an appointment still running.
 *
 * Minutes are wall-clock minutes of the shown day, counted from its local midnight: 09:00 is 540 on a day the clock
 * changes too, and the morning after midnight continues past 1440. No instant arithmetic in multiples of 24 hours
 * (finding c5 review 2026-12-01).
 */
import type { JournalEntry } from "@plainva/core";
import type { AgendaEvent, AgendaItem, AgendaTask } from "./dayAgenda";
import { calendarDaysBetween } from "./dateTimeFormat";
import { clampBoundary, journalDay } from "./today";

const DAY_MINUTES = 24 * 60;

/** Where a line stands against the clock. `plain` on a day that is not today: no place of now, nothing dims. */
export type DayStreamPhase = "allDay" | "past" | "running" | "upcoming" | "plain";

interface StreamBase {
  /** Stable across reads of the same day: the list keys rows by it, so the stream does not remount when time moves. */
  key: string;
  /** Wall-clock minute of the shown day; `null` for an all-day appointment. May exceed 1440 (after midnight). */
  minute: number | null;
  phase: DayStreamPhase;
}

export type DayStreamItem =
  | (StreamBase & { kind: "event"; event: AgendaEvent; /** End minute of the shown day, where the source has one. */ endMinute: number | null })
  | (StreamBase & { kind: "task"; task: AgendaTask })
  | (StreamBase & { kind: "journal"; entry: JournalEntry });

/** A task without a place in the stream: due on the day without a time, or late. */
export interface UntimedTask {
  task: AgendaTask;
  overdue: boolean;
}

export interface DayStream {
  items: DayStreamItem[];
  /** The place of now: the marker stands BEFORE `items[nowIndex]` (`items.length`: after the last). `null` off today. */
  nowIndex: number | null;
  /** The minute the stream was split at; `null` off today. */
  nowMinute: number | null;
  /** What has no set time, late first (`untimedTasks`): the order both shells show. */
  untimed: UntimedTask[];
}

export interface DayStreamInput {
  /** The shown day, `YYYY-MM-DD` — the DIARY day the surface shows. */
  dayKey: string;
  /** The day's agenda (`buildDayAgenda`): appointments and the tasks the day lists. */
  agenda: readonly AgendaItem[];
  /** The day's journal entries, as the day's note holds them. */
  journal: readonly JournalEntry[];
  /** The moment the stream is read at; `null` (or a moment on another diary day) leaves out the place of now. */
  now: Date | null;
  /** The vault's diary-day boundary in minutes after midnight (0 to 06:00). */
  boundaryMinutes?: number;
}

const KIND_RANK = { event: 0, task: 1, journal: 2 } as const;

function dateOfKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** The wall-clock minute of a moment, counted from the local midnight that starts `dayKey`. */
export function wallMinuteOfDay(dayKey: string, at: Date | number): number {
  const when = typeof at === "number" ? new Date(at) : at;
  return calendarDaysBetween(dateOfKey(dayKey), when) * DAY_MINUTES + when.getHours() * 60 + when.getMinutes();
}

/**
 * The minute of now on the shown day, or `null` when the shown day is not the diary's today at `now`. Before the
 * boundary the diary day is still yesterday, so "now" lies past 1440 of it.
 */
export function nowMinuteOnDay(dayKey: string, now: Date | null, boundaryMinutes = 0): number | null {
  if (!now) return null;
  if (journalDay(now, boundaryMinutes) !== dayKey) return null;
  return wallMinuteOfDay(dayKey, now);
}

/** A journal entry's minute on its diary day: before the boundary it was written after midnight. */
export function journalEntryMinute(entry: Pick<JournalEntry, "seconds">, boundaryMinutes = 0): number {
  const minute = Math.floor(entry.seconds / 60);
  const boundary = clampBoundary(boundaryMinutes);
  return boundary > 0 && minute < boundary ? minute + DAY_MINUTES : minute;
}

/**
 * Merges the day's sources into the stream. Pure: the same input gives the same stream, keys included, so a reader
 * that asks again a minute later moves the place of now and nothing else.
 */
export function buildDayStream(input: DayStreamInput): DayStream {
  const boundary = clampBoundary(input.boundaryMinutes ?? 0);
  const nowMinute = nowMinuteOnDay(input.dayKey, input.now, boundary);
  const allDay: DayStreamItem[] = [];
  const timed: Array<{ item: DayStreamItem; order: number }> = [];
  const untimed: UntimedTask[] = [];
  let order = 0;

  for (const entry of input.agenda) {
    if (entry.kind === "event") {
      const e = entry.event;
      if (e.allDay) {
        allDay.push({ kind: "event", key: `event:${e.uid}`, minute: null, endMinute: null, phase: "allDay", event: e });
        continue;
      }
      // An appointment that began the day before (over midnight) stands at the day's start.
      const minute = Math.max(0, wallMinuteOfDay(input.dayKey, e.startMs));
      const endMinute = e.endMs !== undefined && e.endMs > e.startMs ? wallMinuteOfDay(input.dayKey, e.endMs) : null;
      timed.push({ item: { kind: "event", key: `event:${e.uid}`, minute, endMinute, phase: "plain", event: e }, order: order++ });
      continue;
    }
    const task = entry.task;
    if (streamsTask(input.dayKey, entry)) {
      timed.push({ item: { kind: "task", key: `task:${task.id}`, minute: task.dueMinutes!, phase: "plain", task }, order: order++ });
    }
  }
  untimed.push(...untimedTasks(input.dayKey, input.agenda));
  for (const entry of input.journal) {
    // Line and source keep entries with the same time apart; the first line is the one that finds an entry again.
    timed.push({
      item: { kind: "journal", key: `journal:${entry.line}:${entry.source[0] ?? ""}`, minute: journalEntryMinute(entry, boundary), phase: "plain", entry },
      order: order++,
    });
  }

  timed.sort((a, b) =>
    (a.item.minute ?? 0) - (b.item.minute ?? 0) || KIND_RANK[a.item.kind] - KIND_RANK[b.item.kind] || a.order - b.order,
  );

  const items: DayStreamItem[] = [...allDay];
  let nowIndex: number | null = null;
  for (const { item } of timed) {
    if (nowMinute !== null && nowIndex === null && (item.minute ?? 0) > nowMinute) nowIndex = items.length;
    items.push(nowMinute === null ? item : { ...item, phase: phaseAt(item, nowMinute) });
  }
  if (nowMinute !== null && nowIndex === null) nowIndex = items.length;
  return { items, nowIndex, nowMinute, untimed };
}

/**
 * Whether a task of the agenda stands IN the stream: due on the shown day at a time. A late task, and on the diary's
 * today before the boundary the calendar's today, carries another day and stays beside the stream with its date.
 */
function streamsTask(dayKey: string, entry: Extract<AgendaItem, { kind: "task" }>): boolean {
  const { task } = entry;
  return !entry.overdue && task.due === dayKey && task.dueMinutes !== null && task.dueMinutes !== undefined;
}

/**
 * What has no set time, in the one order both shells show it (mockups D and T1): what is late first — oldest first, as
 * the agenda gives it —, then what is due on the day without a time. The phone and the desktop read it from here; the
 * desktop's own order after M10 (due first) is gone with the day stream (review of the day stream, round 1, rule 4).
 */
export function untimedTasks(dayKey: string, agenda: readonly AgendaItem[]): UntimedTask[] {
  const tasks = agenda.filter((i): i is Extract<AgendaItem, { kind: "task" }> => i.kind === "task" && !streamsTask(dayKey, i));
  return [...tasks.filter((i) => i.overdue), ...tasks.filter((i) => !i.overdue)].map((i) => ({ task: i.task, overdue: i.overdue }));
}

function phaseAt(item: DayStreamItem, now: number): DayStreamPhase {
  const start = item.minute ?? 0;
  if (start > now) return "upcoming";
  if (item.kind === "event" && item.endMinute !== null && item.endMinute > now) return "running";
  return "past";
}

/**
 * The next minute at which the split of `stream` changes: an item starts, or a running appointment ends. A reader
 * that keeps its clock to these minutes re-reads the stream only when a line changes side — in between the place of
 * now does not move, and nothing runs (plan, risk 2). `null`: nothing changes any more today.
 */
export function nextStreamChange(stream: DayStream): number | null {
  const now = stream.nowMinute;
  if (now === null) return null;
  let next: number | null = null;
  for (const item of stream.items) {
    if (item.minute === null) continue;
    for (const at of [item.minute, item.kind === "event" ? item.endMinute : null]) {
      if (at !== null && at > now && (next === null || at < next)) next = at;
    }
  }
  return next;
}

/**
 * The moment a stream is built at: now, and never earlier than the last tick of `useStreamNow`. The stream is built
 * with it whenever its inputs change, so an entry saved minutes after the last tick stands before the line to write in
 * at once (review of the day stream, round 1, H2); the tick only says WHEN to build again. Reading the clock here is
 * the point of the call, which is why it is one named place and not a `Date.now()` in a component.
 */
export function streamMoment(tick: Date): Date {
  return new Date(Math.max(Date.now(), tick.getTime()));
}

/** From how many past lines a long day folds the past away, and how many of the last it keeps showing. */
export const STREAM_FOLD_FROM = 12;
export const STREAM_FOLD_KEEP = 3;

/**
 * The lines a long day hides while folded (plan, risk 4): on today, once more than `STREAM_FOLD_FROM` timed lines lie
 * in the past, all but the last `STREAM_FOLD_KEEP` of them. All-day lines, running appointments and everything from
 * now on always show. Off today nothing folds: a past day is read as a whole.
 */
export function streamFold(stream: DayStream): { hidden: number; firstShown: number } {
  if (stream.nowIndex === null) return { hidden: 0, firstShown: 0 };
  const firstTimed = stream.items.findIndex((i) => i.minute !== null);
  if (firstTimed < 0) return { hidden: 0, firstShown: 0 };
  let pastEnd = firstTimed;
  while (pastEnd < stream.nowIndex && stream.items[pastEnd].phase === "past") pastEnd++;
  const past = pastEnd - firstTimed;
  if (past <= STREAM_FOLD_FROM) return { hidden: 0, firstShown: 0 };
  const hidden = past - STREAM_FOLD_KEEP;
  return { hidden, firstShown: firstTimed + hidden };
}
