import type { PimEventRow, TaskRecord } from "@plainva/core";
import type { AgendaEvent } from "./dayAgenda";
import { parseBaseConfig } from "../base/baseFormat";
import { checkboxJumpTerm, dueTaskRows } from "./dueTasks";
import { isMirroredNamespace, isRecurringAtProviderNamespace, repeatFromNamespace } from "./taskRecurrence";
import { resolveTaskCompletionModel, taskDbDueKey, taskDbRows, type TaskCompletionModel } from "./taskDatabase";
import type { PlannerRow } from "./taskPlanner";
import type { PlannerDbMeta } from "./taskPlannerRows";

/**
 * The day overview — "Today" — as both shells build it (plan C5, F1/O11).
 *
 * The phone's Today screen held these pieces alone; the desktop's Today view is
 * made of the same ones, so the two cannot disagree about a day: which tasks a
 * day shows and in which order is `buildDayAgenda`; what is loaded for it, how
 * an appointment row is read from the calendar cache and which edited notes
 * the log lists are answered here. Each shell hands in only how it reaches its
 * vault.
 */

/** The tasks a day surface shows, from both sources (TestFlight, build 136). */
export interface DayDueTasks {
  rows: PlannerRow[];
  /** The task database's date column, for a surface that moves a database task's day. */
  dueKey: string | null;
  /** A task database is set for this vault. */
  database: boolean;
  /**
   * The database can say "done" (it has a completion model). Without one a
   * tick on a database entry writes nothing, so its box is no control.
   */
  databaseTickable: boolean;
  /** The completion model behind `databaseTickable`, for a shell that writes it itself. */
  completion: TaskCompletionModel | null;
}

/** Before the first read, and after one that failed. */
export const NO_DAY_DUE_TASKS: DayDueTasks = { rows: [], dueKey: null, database: false, databaseTickable: false, completion: null };

/** What the loader reads; each shell hands in its own index and file reads. */
export interface DayDueTaskDeps {
  /** Vault-relative path of the task database (`.base`); empty without one. */
  taskDatabase: string;
  readTextFile: (path: string) => Promise<string>;
  /** Absent while the vault has no index yet: then nothing is due anywhere. */
  query: {
    queryDatabaseFiles(config: unknown): Promise<unknown[]>;
    listTasks(): Promise<TaskRecord[]>;
  } | null;
}

/**
 * Loads the tasks of the vault once, from both sources: the task database
 * when one is set, and the checkboxes in notes. Which of them belong to a day
 * is `dueTasksForDay`'s answer, the same the planner's Today list gives.
 *
 * Each source is best-effort on its own: an unreadable database costs its
 * rows, not the checkboxes, and the other way round — a day surface that
 * empties because one of two sources failed tells nobody anything.
 */
export async function loadDayDueTasks(deps: DayDueTaskDeps): Promise<DayDueTasks> {
  const db = deps.taskDatabase.trim();
  const service = deps.query;
  if (!service) return { ...NO_DAY_DUE_TASKS, database: db !== "" };
  const fromDatabase = async () => {
    if (!db) return null;
    try {
      const config = parseBaseConfig(await deps.readTextFile(db));
      const raw = (await service.queryDatabaseFiles(config)) as Record<string, unknown>[];
      const meta = new Map<string, PlannerDbMeta>();
      for (const row of raw) {
        const ns = row["plainva"];
        meta.set(String(row["file.path"] ?? ""), {
          repeats: repeatFromNamespace(ns) !== null,
          mirrored: isMirroredNamespace(ns),
          repeatsAtProvider: isRecurringAtProviderNamespace(ns),
        });
      }
      const completion = resolveTaskCompletionModel(config);
      return { rows: taskDbRows(raw, config, completion), meta, dueKey: taskDbDueKey(config), completion };
    } catch {
      return null;
    }
  };
  const [database, notes] = await Promise.all([fromDatabase(), service.listTasks().catch(() => [])]);
  return {
    rows: dueTaskRows({ database: database?.rows, databaseMeta: (path) => database?.meta.get(path), notes }),
    dueKey: database?.dueKey ?? null,
    database: db !== "",
    databaseTickable: (database?.completion ?? null) !== null,
    completion: database?.completion ?? null,
  };
}

/** Where the search jump lands for a task: a checkbox at its line, by the line's own text. */
export function taskJumpTerm(row: PlannerRow): string | null {
  // The raw line, not the title: the title drops tags and Tasks fields from
  // the middle of the text, and what is left need not stand in the note.
  return row.source === "note" && row.line ? checkboxJumpTerm(row.line.text) : null;
}

/**
 * The day's appointments as a day surface lists them, and each one's whole
 * row under the same key — the agenda carries only what is DISPLAYED, opening
 * an appointment needs the row.
 *
 * The key holds the start, so the occurrences of a series on one day stay apart.
 */
export function dayAgendaEvents(
  rows: readonly PimEventRow[],
  timeLabel: (startMs: number) => string,
): { events: AgendaEvent[]; rowByUid: Map<string, PimEventRow> } {
  const rowByUid = new Map<string, PimEventRow>();
  const events = rows.map((e) => {
    const uid = `${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`;
    rowByUid.set(uid, e);
    return {
      uid,
      title: e.title,
      allDay: e.allDay,
      startMs: e.start.ts,
      endMs: e.end.ts,
      timeLabel: e.allDay ? "" : timeLabel(e.start.ts),
      location: e.location,
    };
  });
  return { events, rowByUid };
}

/** One note edited on a day, as the index lists it (`listNotesModifiedBetween`). */
export interface EditedNote {
  path: string;
  title: string;
  editedAt: number;
}

/**
 * The notes edited on a day, without its daily note: that one has a place of
 * its own on the surface, and listing it twice reads as two notes.
 */
export function notesEditedOnDay<T extends EditedNote>(rows: readonly T[], dailyPath: string): T[] {
  return rows.filter((r) => r.path !== dailyPath);
}

/** A local midnight for a `YYYY-MM-DD` key. */
export function dateOfDayKey(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}
