import { deleteFrontmatterPath, readFrontmatterPath, readTasksMetadata, resolveTaskOrdinal, setChecklistTaskDue, setFrontmatterPath, setTasksDue, type TextChange } from "@plainva/core";
import i18n from "i18next";
import { parseDueValue } from "../pim/dueTime";
import { formatPickedDay } from "./dueLabel";
import { DUE_TIME, type DuePick } from "./dueQuickChoices";
import { errorText } from "./errorText";
import { isFileNotFound } from "./movedNote";
import { isOpenState, type PlannerRow } from "./taskPlanner";
import { formatMinuteOfDay } from "./dateTimeFormat";

/**
 * Moving a task's due day (plan Befunde 2026-10-06, W2/W3), shared by both
 * shells: a tap on a task's date opens the date picker, and "all overdue to
 * today" moves a whole section at once.
 *
 * Both task sources are written the way they are stored. A database entry
 * keeps its due value in the database's date column; a move changes the DAY
 * there, so a task due at 14:00 stays due at 14:00 — unless the change names a
 * time of day too (wishes 2026-10-24, E2: "Change due date" with a time). A
 * checkbox carries the Tasks plugin's `📅` field on its line, and its time
 * right after the date (`📅 2026-11-06 14:30`, plan Rückmeldungen 2026-11-05,
 * E3) — the one spelling Plainva reads and reminds of.
 *
 * Every write answers with what it would take to put things back — the same
 * kind of change, pointing at the day that was there — so "Undo" is this
 * function called again, not a second code path. A task that had NO date is put
 * back by taking the date away again: that is what `day: null` is for.
 */

/** What a checkbox line is found by; `text` is the line as the index listed it. */
export interface TaskDueLineRef {
  ordinal: number;
  text: string;
  taskId?: string;
}

/**
 * `day: null` takes the date away (and a checkbox's time with it).
 *
 * A database entry may name a time of day as well (`time`, 24-hour `HH:MM`):
 * absent — the time that is written stays as it is (a plain move, "All to
 * today"); `null` — the task is due all day, a time written there goes; a
 * time — it is written in the value's own spelling (`T` or a space, seconds and
 * a zone after it stay), or as `YYYY-MM-DDTHH:MM` where there was none, the
 * form a captured task gets. `exact` is what Undo carries: the whole value as
 * it stood, written back verbatim.
 *
 * A checkbox's `time` follows the same three meanings: absent keeps a time
 * written after the date, `null` removes it, a time writes `📅 YYYY-MM-DD HH:MM`.
 */
export type TaskDueChange =
  | { source: "database"; path: string; day: string | null; time?: string | null; exact?: string }
  | { source: "note"; path: string; task: TaskDueLineRef; day: string | null; time?: string | null };

/**
 * Both writes are the shell's entry for a change of a note where it lies
 * (`updateTextFile` of the vault's chain): the change gets the note's text as
 * it is at that moment and answers the new one — more than once where the
 * note has an open conflict, so it keeps nothing on the way. They resolve with
 * the text the note had, and what moved is read from that.
 */
export interface TaskDueDeps {
  /** The shell's change of a note that holds checkboxes; `null` leaves the note alone. */
  updateNoteText(path: string, change: TextChange): Promise<{ before: string }>;
  /** The shell's task-note write path (index, sync queue, the nudge to the provider). */
  writeDbNote(path: string, mutate: (raw: string) => string): Promise<{ before: string }>;
  /** The database's date column (`taskDbDueKey`); null: its entries cannot carry a date. */
  dueKey: string | null;
}

export interface TaskDueOutcome {
  /** How many tasks now carry their new day. */
  moved: number;
  /** Tasks that were left alone: gone or changed since they were listed. */
  skipped: number;
  /**
   * Notes that are there and could not be read or written, with the reason
   * and how many of their tasks were to move: a properties block the writer
   * refuses, a file another program holds, an error of the vault. They used to
   * be counted as skipped, and the shells said of them that they had "changed
   * in the meantime" (finding 2026-10-12). One entry per note.
   */
  failed: Array<{ path: string; message: string; tasks: number }>;
  /** The same changes pointing back at the day each task had — hand it to `applyTaskDueChanges` to undo. */
  undo: TaskDueChange[];
  /** Notes with checkboxes that were rewritten, for the shell's index update. */
  notePaths: string[];
  /** The checkbox lines that moved, with the text they carry now — what a view shows until the index catches up. */
  lines: Array<{ path: string; ordinal: number; text: string; day: string | null; time?: string | null }>;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_PREFIX = /^(\d{4}-\d{2}-\d{2})/;

/**
 * A stored due value with another day. What follows the day — a time of day,
 * seconds, a zone — is kept as written; a value that is not a date is replaced.
 */
export function withDueDay(raw: unknown, day: string): string {
  const text = raw == null ? "" : String(raw).trim();
  const head = DAY_PREFIX.exec(text);
  return head ? day + text.slice(head[1].length) : day;
}

/**
 * A stored due value with another day and, where `time` says so, another
 * time of day (see `TaskDueChange`). `time: null` makes the task all-day; a
 * value the reader already takes as all-day — a bare day, or a tool's stamp
 * of midnight — keeps what follows its day, so nothing is reformatted that
 * did not change.
 */
export function withDueDayAndTime(raw: unknown, day: string, time: string | null | undefined): string {
  if (time === undefined) return withDueDay(raw, day);
  const text = raw == null ? "" : String(raw).trim();
  if (time === null) return parseDueValue(text)?.minutes === undefined ? withDueDay(text, day) : day;
  const clock = /^\d{4}-\d{2}-\d{2}([T ])\d{2}:\d{2}/.exec(text);
  return clock ? day + clock[1] + time + text.slice(clock[0].length) : `${day}T${time}`;
}

function storedDay(raw: unknown): string | null {
  const head = DAY_PREFIX.exec(raw == null ? "" : String(raw).trim());
  return head ? head[1] : null;
}

/**
 * Applies the changes. One file is written once however many of its tasks
 * move; a task that cannot be found any more is counted, not guessed at.
 */
export async function applyTaskDueChanges(deps: TaskDueDeps, changes: readonly TaskDueChange[]): Promise<TaskDueOutcome> {
  const out: TaskDueOutcome = { moved: 0, skipped: 0, failed: [], undo: [], notePaths: [], lines: [] };
  const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
  const byNote = new Map<string, Array<Extract<TaskDueChange, { source: "note" }>>>();

  for (const change of changes) {
    if (change.day !== null && !DAY.test(change.day)) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "database" && ((change.time != null && !DUE_TIME.test(change.time)) || (change.exact !== undefined && (change.day === null || storedDay(change.exact) !== change.day)))) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "note" && change.time != null && !DUE_TIME.test(change.time)) {
      out.skipped += 1;
      continue;
    }
    if (change.source === "note") {
      const list = byNote.get(change.path);
      if (list) list.push(change);
      else byNote.set(change.path, [change]);
      continue;
    }
    const key = deps.dueKey;
    if (!key) {
      out.skipped += 1;
      continue;
    }
    try {
      const { day, time, exact } = change;
      const moved = (raw: string): { previous: string | null; stored: string; empty: boolean; written: boolean; next: string } => {
        const current = readFrontmatterPath(raw, [key]);
        const previous = storedDay(current);
        const stored = current == null ? "" : String(current).trim();
        const empty = stored === "";
        if (day === null) return empty ? { previous, stored, empty, written: false, next: raw } : { previous, stored, empty, written: true, next: deleteFrontmatterPath(raw, [key]) };
        const next = exact ?? withDueDayAndTime(current, day, time);
        if (!empty && stored === next) return { previous, stored, empty, written: false, next: raw };
        return { previous, stored, empty, written: true, next: setFrontmatterPath(raw, [key], next) };
      };
      // What moved is read from the note as it was changed, not from inside the change.
      const seen = moved((await deps.writeDbNote(change.path, (raw) => moved(raw).next)).before);
      if (!seen.written) continue;
      out.moved += 1;
      // Back to the value that was there — day and time as written — or to no
      // date at all. A value that was there but was not a date cannot be
      // brought back, so nothing is offered.
      if (seen.previous) out.undo.push({ source: "database", path: change.path, day: seen.previous, exact: seen.stored });
      else if (seen.empty) out.undo.push({ source: "database", path: change.path, day: null });
    } catch (e) {
      // A note that is gone since it was listed is left alone; one that is
      // there and could not be read or written failed, with its reason.
      if (isFileNotFound(e)) out.skipped += 1;
      else out.failed.push({ path: change.path, message: reasonOf(e), tasks: 1 });
    }
  }

  for (const [path, list] of byNote) {
    try {
      const movedIn = (read: string): { content: string; undo: TaskDueChange[]; lines: TaskDueOutcome["lines"]; skipped: number } => {
        let content = read;
        const undo: TaskDueChange[] = [];
        const lines: TaskDueOutcome["lines"] = [];
        let skipped = 0;
        for (const change of list) {
          // The ordinal comes from a listing; the note may have changed since.
          const ordinal = resolveTaskOrdinal(content, change.task);
          const time = change.day === null ? undefined : change.time;
          const next = ordinal < 0 ? null : setChecklistTaskDue(content, ordinal, change.day, time);
          if (!next || !next.changed) {
            skipped += 1;
            continue;
          }
          content = next.content;
          const text = setTasksDue(change.task.text, change.day, time);
          lines.push({ path, ordinal, text, day: change.day, time: readTasksMetadata(text).dueTime });
          // Back to the day it had — and, where this change named a time or took the date, to the time it had (or none).
          const was = readTasksMetadata(change.task.text);
          undo.push({ source: "note", path, task: { ordinal, text, ...(change.task.taskId ? { taskId: change.task.taskId } : {}) }, day: was.due, ...(time !== undefined || change.day === null ? { time: was.due ? was.dueTime : null } : {}) });
        }
        return { content, undo, lines, skipped };
      };
      const { before } = await deps.updateNoteText(path, (read) => {
        const result = movedIn(read);
        return result.lines.length > 0 ? result.content : null;
      });
      // Which lines moved is read from the note as it was changed.
      const { undo, lines, skipped } = movedIn(before);
      if (lines.length > 0) {
        out.notePaths.push(path);
        out.moved += lines.length;
        out.undo.push(...undo);
        out.lines.push(...lines);
      }
      out.skipped += skipped;
    } catch (e) {
      if (isFileNotFound(e)) out.skipped += list.length;
      else out.failed.push({ path, message: reasonOf(e), tasks: list.length });
    }
  }
  return out;
}

/**
 * The notice after a pick in the due picker, the same in both shells: the new
 * day with its time — "New due date: Mon, 10/26, 10:00" — or that the date is
 * gone.
 */
export function taskDueMovedText(pick: DuePick): string {
  if (pick.day === null) return i18n.t("tasks.dueRemoved");
  const lang = i18n.language || "en";
  let date = formatPickedDay(pick.day, lang);
  if (pick.time !== null && DUE_TIME.test(pick.time)) {
    const [h, m] = pick.time.split(":").map(Number);
    date += ", " + formatMinuteOfDay(h * 60 + m, { language: lang });
  }
  return i18n.t("tasks.dueMoved", { date });
}

/**
 * What to say of the notes a move could not write, or null when there is none:
 * the sentence a property write gets, with its reason, where one note failed
 * and nothing else happened — and one count where a section was moved. Both
 * shells say this; "not moved because they changed in the meantime"
 * (`tasks.dueSkipped`) is the sentence for `skipped`, and it was said of
 * these too.
 */
export function taskDueFailureText(outcome: TaskDueOutcome): string | null {
  if (outcome.failed.length === 0) return null;
  if (outcome.failed.length === 1 && outcome.moved === 0 && outcome.skipped === 0) {
    return i18n.t("mobile.propertyWriteFailed", { message: errorText(outcome.failed[0].message) });
  }
  // Tasks on both sides: `moved` counts tasks, and so does this.
  const failed = outcome.failed.reduce((sum, note) => sum + note.tasks, 0);
  return i18n.t("database.bulkSetPartial", { done: outcome.moved, failed });
}

/**
 * The changes that bring every open, overdue row of a planner section to `day`
 * (W3). `lineOf` hands in the listed checkbox line of a note row; a row whose
 * line is not known any more is simply not part of the move.
 */
export function overdueToDayChanges(rows: readonly PlannerRow[], day: string, lineOf: (row: PlannerRow) => TaskDueLineRef | undefined): TaskDueChange[] {
  const out: TaskDueChange[] = [];
  for (const row of rows) {
    if (!isOpenState(row.state) || !row.due || row.due >= day) continue;
    if (row.source === "database") out.push({ source: "database", path: row.path, day });
    else {
      const task = lineOf(row);
      if (task) out.push({ source: "note", path: row.path, task, day });
    }
  }
  return out;
}
