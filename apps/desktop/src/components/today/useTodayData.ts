import { useCallback, useEffect, useMemo, useState } from "react";
import type { PimEventRow } from "@plainva/core";
import {
  buildDailyNotePath,
  CALENDAR_COLORS_EVENT,
  calendarColor,
  PIM_CACHE_CHANGED_EVENTS,
  buildDayAgenda,
  dateOfDayKey,
  dayAgendaEvents,
  dayWindow,
  useShownEventRange,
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
import { loadCalendarColors } from "../../services/pim/calendarColors";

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
  /** The colour each calendar is painted in, as the calendar paints it (its own colour, else the provider's). */
  calendarColors: Map<string, string>;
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
const NO_ICONS = new Map<string, { icon: string; color?: string }>();
const NO_COLORS = new Map<string, string>();

export function useTodayData(dayKey: string, calendarToday: string, diaryToday: string, timeLabel: (ms: number) => string): TodayData {
  const { vaultPath, vaultAdapter, queryService, pimRuntime, fileTreeVersion } = useVault();
  const [dailyRead, setDailyRead] = useState<{ vault: string; config: TodayDailyConfig } | null>(null);
  const [existsRead, setExistsRead] = useState<{ vault: string; path: string; yes: boolean } | null>(null);
  // Kept with the vault they were read in: after a switch the old vault's rows
  // are never offered for a tick in the new one while the fresh read runs.
  const [taskRead, setTaskRead] = useState<{ vault: string; tasks: DayDueTasks; db: string | null } | null>(null);
  const [taskTick, setTaskTick] = useState(0);
  // The edit log and the icons are kept with the vault and day they were read for, as the tasks are: after a vault
  // switch no row of the old vault stands there, and no click opens its path in the new one.
  const [editedRead, setEditedRead] = useState<{ vault: string; day: string; rows: EditedNote[] } | null>(null);
  const [iconRead, setIconRead] = useState<{ vault: string; icons: Map<string, { icon: string; color?: string }> } | null>(null);

  // Folder, format and template of this vault. Read again when files changed:
  // a settings profile that syncs in arrives as a change, too.
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    void readDailyNoteConfig(vaultPath)
      .then((c) => {
        if (alive) setDailyRead((prev) => (prev && prev.vault === vaultPath && prev.config.folder === c.folder && prev.config.format === c.format && prev.config.template === c.template ? prev : { vault: vaultPath, config: { folder: c.folder, format: c.format, template: c.template } }));
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [vaultPath, fileTreeVersion]);

  const daily = dailyRead && dailyRead.vault === vaultPath ? dailyRead.config : null;
  const dailyPath = useMemo(() => (daily ? buildDailyNotePath(dateOfDayKey(dayKey), daily.format, daily.folder).fullPath : null), [daily, dayKey]);

  useEffect(() => {
    if (!vaultAdapter || !dailyPath || !vaultPath) return;
    let alive = true;
    void vaultAdapter.exists(dailyPath).then((yes) => { if (alive) setExistsRead({ vault: vaultPath, path: dailyPath, yes }); }).catch(() => { if (alive) setExistsRead({ vault: vaultPath, path: dailyPath, yes: false }); });
    return () => { alive = false; };
  }, [vaultAdapter, vaultPath, dailyPath, fileTreeVersion]);

  // The notes edited on the day, without its daily note (it has its own place).
  useEffect(() => {
    if (!queryService || !dailyPath || !vaultPath) return;
    let alive = true;
    const { start, end } = dayWindow(dayKey);
    void queryService.listNotesModifiedBetween(start, end)
      .then((rows) => { if (alive) setEditedRead({ vault: vaultPath, day: dayKey, rows: notesEditedOnDay(rows, dailyPath) }); })
      .catch(() => { if (alive) setEditedRead({ vault: vaultPath, day: dayKey, rows: [] }); });
    void queryService.getDocumentIcons()
      .then((m) => { if (alive) setIconRead({ vault: vaultPath, icons: m }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [queryService, vaultPath, dayKey, dailyPath, fileTreeVersion]);
  const edited = useMemo(() => (editedRead && editedRead.vault === vaultPath && editedRead.day === dayKey ? editedRead.rows : []), [editedRead, vaultPath, dayKey]);
  const docIcons = useMemo(() => (iconRead && iconRead.vault === vaultPath ? iconRead.icons : NO_ICONS), [iconRead, vaultPath]);

  // The day's appointments, read the one way every calendar surface reads them (issue 119, c5 review): the cache with
  // the writes on their way laid over it, again on a sync that wrote and on every write that begins, settles or is
  // refused. Kept with the day and the vault's cache they were read for.
  const { start: dayStart, end: dayEnd } = useMemo(() => dayWindow(dayKey), [dayKey]);
  const shownEvents = useShownEventRange(pimRuntime?.cache ?? null, dayStart, dayEnd);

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
    // Only the rows read for THIS day (the hook keeps them with their range).
    const { events: items, rowByUid } = dayAgendaEvents(shownEvents.rows, timeLabel);
    return { agenda: buildDayAgenda(dayKey, items, tasks.rows, { today: calendarToday, diaryToday }), eventRows: rowByUid };
  }, [shownEvents.rows, timeLabel, dayKey, tasks.rows, calendarToday, diaryToday]);

  // The calendars' colours: the cache's, with the vault's own choices over them — as the calendar tab paints them.
  const [colorRead, setColorRead] = useState<{ vault: string; colors: Map<string, string> } | null>(null);
  const [colorTick, setColorTick] = useState(0);
  useEffect(() => {
    const bump = () => setColorTick((x) => x + 1);
    const names = [CALENDAR_COLORS_EVENT, ...PIM_CACHE_CHANGED_EVENTS];
    for (const name of names) window.addEventListener(name, bump);
    return () => { for (const name of names) window.removeEventListener(name, bump); };
  }, []);
  useEffect(() => {
    if (!pimRuntime || !vaultPath) return;
    let alive = true;
    void Promise.all([pimRuntime.cache.listCalendars(), loadCalendarColors(vaultPath).catch(() => ({}))])
      .then(([calendars, overrides]) => {
        if (alive) setColorRead({ vault: vaultPath, colors: new Map(calendars.map((c) => [`${c.accountId} ${c.id}`, calendarColor(c, overrides)])) });
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [pimRuntime, vaultPath, colorTick]);
  const calendarColors = useMemo(() => (colorRead && colorRead.vault === vaultPath ? colorRead.colors : NO_COLORS), [colorRead, vaultPath]);

  const reloadTasks = useCallback(() => setTaskTick((x) => x + 1), []);
  return {
    daily,
    dailyPath,
    dailyExists: !!existsRead && existsRead.vault === vaultPath && existsRead.path === dailyPath && existsRead.yes,
    agenda,
    eventRows,
    tasks,
    taskDatabase: taskRead && taskRead.vault === vaultPath ? taskRead.db : null,
    edited,
    docIcons,
    calendarColors,
    reloadTasks,
  };
}
