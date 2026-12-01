import { useCallback, useEffect, useMemo, useState } from "react";
import type { PimEventRow } from "@plainva/core";
import {
  buildDailyNotePath,
  buildDayAgenda,
  dateOfDayKey,
  dayAgendaEvents,
  dayWindow,
  listShownEvents,
  loadDayDueTasks,
  NO_DAY_DUE_TASKS,
  notesEditedOnDay,
  type AgendaItem,
  type DayDueTasks,
  type EditedNote,
} from "@plainva/ui";
import { useVault } from "../../contexts/VaultContext";
import { readDailyNoteConfig } from "../../services/dailyNotes";
import { getTaskDatabasePath } from "../../services/taskDatabase";

/** The daily note settings the view needs; `null` until read. */
export interface TodayDailyConfig {
  folder: string;
  format: string;
  template: string;
}

export interface TodayData {
  daily: TodayDailyConfig | null;
  /** Vault path of the day's daily note, and whether it exists yet. */
  dailyPath: string | null;
  dailyExists: boolean;
  agenda: AgendaItem[];
  /** The whole calendar row behind an agenda event, under the event's uid. */
  eventRows: Map<string, PimEventRow>;
  tasks: DayDueTasks;
  taskDatabase: string | null;
  edited: EditedNote[];
  docIcons: Map<string, { icon: string; color?: string }>;
  /** Reads the tasks again after a write of the view's own. */
  reloadTasks: () => void;
}

/**
 * What the desktop's Today view shows for one day (plan C5), read the way the
 * phone's Today screen reads it — the loaders are the shared ones of
 * `dayOverview.ts` — from the vault of THIS window: two windows on two vaults
 * each show their own day.
 *
 * Every source is best-effort on its own: a vault without a calendar account
 * contributes no appointments, an unreadable task database costs its rows and
 * not the checkboxes, and neither keeps the daily note from showing.
 */
export function useTodayData(dayKey: string, calendarToday: string, diaryToday: string, timeLabel: (ms: number) => string): TodayData {
  const { vaultPath, vaultAdapter, queryService, pimRuntime, fileTreeVersion } = useVault();
  const [daily, setDaily] = useState<TodayDailyConfig | null>(null);
  const [dailyExists, setDailyExists] = useState(false);
  const [events, setEvents] = useState<{ day: string; rows: PimEventRow[] }>({ day: "", rows: [] });
  const [pimTick, setPimTick] = useState(0);
  // Kept with the vault they were read in: after a switch the old vault's rows
  // are never offered for a tick in the new one while the fresh read runs.
  const [taskRead, setTaskRead] = useState<{ vault: string; tasks: DayDueTasks; db: string | null } | null>(null);
  const [taskTick, setTaskTick] = useState(0);
  const [edited, setEdited] = useState<EditedNote[]>([]);
  const [docIcons, setDocIcons] = useState<Map<string, { icon: string; color?: string }>>(new Map());

  // Folder, format and template of this vault. Read again when files changed:
  // a settings profile that syncs in arrives as a change, too.
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    void readDailyNoteConfig(vaultPath)
      .then((c) => {
        if (alive) setDaily((prev) => (prev && prev.folder === c.folder && prev.format === c.format && prev.template === c.template ? prev : { folder: c.folder, format: c.format, template: c.template }));
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [vaultPath, fileTreeVersion]);

  const dailyPath = useMemo(() => (daily ? buildDailyNotePath(dateOfDayKey(dayKey), daily.format, daily.folder).fullPath : null), [daily, dayKey]);

  useEffect(() => {
    if (!vaultAdapter || !dailyPath) return;
    let alive = true;
    void vaultAdapter.exists(dailyPath).then((yes) => { if (alive) setDailyExists(yes); }).catch(() => { if (alive) setDailyExists(false); });
    return () => { alive = false; };
  }, [vaultAdapter, dailyPath, fileTreeVersion]);

  // The notes edited on the day, without its daily note (it has its own place).
  useEffect(() => {
    if (!queryService || !dailyPath) return;
    let alive = true;
    const { start, end } = dayWindow(dayKey);
    void queryService.listNotesModifiedBetween(start, end)
      .then((rows) => { if (alive) setEdited(notesEditedOnDay(rows, dailyPath)); })
      .catch(() => { if (alive) setEdited([]); });
    void queryService.getDocumentIcons()
      .then((m) => { if (alive) setDocIcons(m); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [queryService, dayKey, dailyPath, fileTreeVersion]);

  // A sync cycle or a write on its way changes the day's appointments.
  useEffect(() => {
    const bump = () => setPimTick((x) => x + 1);
    window.addEventListener("plainva-pim-changed", bump);
    return () => window.removeEventListener("plainva-pim-changed", bump);
  }, []);

  useEffect(() => {
    let alive = true;
    const { start, end } = dayWindow(dayKey);
    if (!pimRuntime) {
      setEvents({ day: dayKey, rows: [] });
      return;
    }
    // The shared reading of every surface (issue 119): the cache, the writes on
    // their way, only the calendars that are shown.
    void listShownEvents(pimRuntime.cache, start, end)
      .then((rows) => { if (alive) setEvents({ day: dayKey, rows }); })
      .catch(() => { if (alive) setEvents({ day: dayKey, rows: [] }); });
    return () => { alive = false; };
  }, [pimRuntime, dayKey, pimTick]);

  // The tasks of the vault, both sources — read once per change, not per day:
  // choosing a day only chooses among them (`buildDayAgenda`).
  useEffect(() => {
    if (!vaultPath || !vaultAdapter) return;
    let alive = true;
    void (async () => {
      const db = await getTaskDatabasePath(vaultPath);
      const tasks = await loadDayDueTasks({
        taskDatabase: db ?? "",
        readTextFile: (path) => vaultAdapter.readTextFile(path),
        query: queryService ?? null,
      }).catch(() => NO_DAY_DUE_TASKS);
      if (alive) setTaskRead({ vault: vaultPath, tasks, db });
    })();
    return () => { alive = false; };
  }, [vaultPath, vaultAdapter, queryService, fileTreeVersion, taskTick]);

  const tasks = taskRead && taskRead.vault === vaultPath ? taskRead.tasks : NO_DAY_DUE_TASKS;
  const { agenda, eventRows } = useMemo(() => {
    // Only the rows read for THIS day: while a new day is read, the old one's are not shown under it.
    const shown = events.day === dayKey ? events.rows : [];
    const { events: items, rowByUid } = dayAgendaEvents(shown, timeLabel);
    return { agenda: buildDayAgenda(dayKey, items, tasks.rows, { today: calendarToday, diaryToday }), eventRows: rowByUid };
  }, [events, timeLabel, dayKey, tasks.rows, calendarToday, diaryToday]);

  const reloadTasks = useCallback(() => setTaskTick((x) => x + 1), []);
  return {
    daily,
    dailyPath,
    dailyExists,
    agenda,
    eventRows,
    tasks,
    taskDatabase: taskRead && taskRead.vault === vaultPath ? taskRead.db : null,
    edited,
    docIcons,
    reloadTasks,
  };
}
