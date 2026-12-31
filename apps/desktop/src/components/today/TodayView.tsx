import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, FileText, PenLine, Plus } from "lucide-react";
import type { JournalEntry, PimEventRow, TaskBoxState } from "@plainva/core";
import { resolveTaskOrdinal, setChecklistTaskPriority, setChecklistTaskState, updateVaultText, type ChecklistMutationResult } from "@plainva/core";
import {
  applyTaskDueChanges,
  buildDayStream,
  streamMoment,
  Button,
  Chip,
  DAILY_NOTE_ICON,
  dailyNoteExcerpt,
  DayStreamList,
  DocIcon,
  journalStreamRow,
  TaskBoxGlyph,
  nextStreamChange,
  StreamClock,
  streamFold,
  useDayBoundaryMinutes,
  useStreamNow,
  WeekBar,
  weekOfDay,
  type DayStreamItem,
  type DayStreamRowView,
  DateJumpPicker,
  DateJumpPopover,
  DateJumpTrigger,
  DayLine,
  dueTimeOf,
  DuePicker,
  EmptyState,
  errorText,
  existingDailyNoteDays,
  fileRowActions,
  ICON,
  IconButton,
  isOpenState,
  journalRowActions,
  loadImageBlob,
  MenuItem,
  MenuLabel,
  MenuSurface,
  formatDate,
  formatMinuteOfDay,
  formatTime,
  noteDisplayName,
  plannerRowCaps,
  RowActionList,
  SectionLabel,
  setDbTaskPriority,
  setPendingSearchJump,
  shiftDayKey,
  TaskCheckButton,
  announceTaskDue,
  taskDueMovedText,
  taskJumpTerm,
  taskRowActions,
  TaskStateIcon,
  TaskTitle,
  toast,
  useDiscardGuard,
  journalEditDirty,
  useJournalActions,
  useJournalDay,
  JournalUnreadNotice,
  useJournalDayKey,
  useTodayKey,
  useWeekStartDay,
  dateOfDayKey,
  type DuePick,
  type JournalDay,
  type JournalRowCaps,
  type JournalWriteFailure,
  type PlannerRow,
  type TaskDueChange,
  type TaskPriority,
  type TaskRowSheet,
} from "@plainva/ui";
import { useVault } from "../../contexts/VaultContext";
import { journalFailureKey, readJournalHeading, useJournalFiles } from "../../hooks/useJournal";
import { useCheckboxReminders } from "../../hooks/useCheckboxReminders";
import { useWikiResolver } from "../../hooks/useWikiResolver";
import { applyIndexChanges } from "../../services/fileActions";
import { requestCascadeDelete } from "../../services/cascadeDelete";
import { TODAY_TAB_PATH } from "../graph/virtualPaths";
import { openExternalUrl as openUrl } from "../../services/openExternal";
import { openLink } from "../../services/openLink";
import { tickNoteTask, toggleTaskDone, writeTaskNote } from "../../services/taskCompletion";
import { JournalCaptureInline, type HandoverOutcome, type WaitingEntry } from "../journal/JournalCaptureDialog";
import { useTodayData } from "./useTodayData";

const NO_ANCHOR = { current: null };
const NO_DAYS: ReadonlySet<string> = new Set();

export interface TodayViewProps {
  onOpenPath: (path: string, newTab?: boolean) => void;
  /** The other pane of this window; absent where there is none to open into. */
  onOpenInSplit?: (path: string) => void;
  /** Opens — or creates, with the vault's template — the daily note of a day. */
  onOpenDaily: (date: Date) => void;
  /** Shows an appointment in the calendar tab, on its day, with its preview. */
  onOpenEvent: (dayKey: string, event: PimEventRow) => void;
  /** The journal stream of all days. */
  onOpenJournal: () => void;
  /** "New event" for a day: the calendar takes the request; absent without a calendar account. */
  onNewEvent?: (dayKey: string) => void;
  /** The capture's named exit: the task view takes what was typed. */
  onHandoverTask?: (text: string, outcome?: HandoverOutcome) => void;
}

/**
 * The view's dates and times, through the app's one formatter (plan O2, `dateTimeFormat.ts`): appointments, what is due
 * and the dates read alike, in the app's language and the device's clock (c5 review, round 3, rule 8; H-5).
 */
function useTodayFormats(language: string) {
  return useMemo(() => ({
    time: (ms: number) => formatTime(ms, { language }),
    minute: (minute: number) => formatMinuteOfDay(minute, { language }),
    headDate: (date: Date) => formatDate(date, "weekdayDayMonthLong", { language }),
    shortDate: (date: Date) => formatDate(date, "dayMonth", { language }),
    weekdayShort: (date: Date) => formatDate(date, "weekday", { language }),
  }), [language]);
}

/**
 * "Today" as a tab (plan C5; Funktionsplan F1, mockup M10 — built after the mockup, maintainer 2026-12-01): one day
 * on one surface — its appointments and what is due in the one order both shells agree on (`buildDayAgenda`), the
 * notes edited on it, its journal with the capture line under it, and its daily note. The phone's Today screen is
 * the same day from the same blocks (`dayOverview.ts`); the desktop draws it as M10 does: two columns parted by a
 * rule, flat dense lines (`DayLine`), no cards. A narrow pane stacks the two columns.
 *
 * The day moves with the arrows or the date picker (the journal's and the calendar's). Without a day picked the view
 * follows the diary's day over midnight; a picked day stays.
 */
export function TodayView({ onOpenPath, onOpenInSplit, onOpenDaily, onOpenEvent, onOpenJournal, onNewEvent, onHandoverTask }: TodayViewProps) {
  const { t, i18n } = useTranslation();
  const { vaultPath, vaultAdapter, queryService, indexer, pimRuntime, triggerFileTreeUpdate, fileTreeVersion } = useVault();
  // The DIARY's day, not the calendar's (as on the phone): at 01:30 with a
  // 04:00 boundary the daily note and the journal are still yesterday's. What
  // is late is asked of the calendar.
  const diaryToday = useJournalDayKey();
  const calendarToday = useTodayKey();
  const [picked, setPicked] = useState<string | null>(null);
  const dayKey = picked ?? diaryToday;
  const date = dateOfDayKey(dayKey);
  const weekStart = useWeekStartDay();
  const formats = useTodayFormats(i18n.language);
  const data = useTodayData(dayKey, calendarToday, diaryToday, formats.time);
  // ---------------------------------------------------------------- journal
  const files = useJournalFiles();
  const [heading, setHeading] = useState("Journal");
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    void readJournalHeading(vaultPath).then((h) => { if (alive) setHeading(h); }).catch(() => undefined);
    return () => { alive = false; };
  }, [vaultPath, fileTreeVersion]);
  const journalSettings = useMemo(
    () => ({ folder: data.daily?.folder ?? "", format: data.daily?.format ?? "YYYY-MM-DD", heading }),
    [data.daily, heading],
  );
  const readTextFile = useCallback((path: string) => (vaultAdapter ? vaultAdapter.readTextFile(path) : Promise.reject(new Error("no vault"))), [vaultAdapter]);
  const journal = useJournalDay({ vaultKey: data.daily && vaultPath ? vaultPath : "", dayKey, settings: journalSettings, readTextFile, version: fileTreeVersion });
  const day: JournalDay = useMemo(() => ({ key: dayKey, date: journal.date, path: journal.path, entries: journal.entries, ...(journal.unread ? { unread: true as const } : {}) }), [dayKey, journal.date, journal.path, journal.entries, journal.unread]);

  // The day as one stream (plan "Heute als Tagesstrom", mockup D): appointments, tasks at a time and journal entries in
  // the order they happen; what has no time stands beside it. The moment it is split at moves only when a line changes
  // side (`useStreamNow`): nothing runs between two such minutes.
  const boundary = useDayBoundaryMinutes();
  const [nextChange, setNextChange] = useState<number | null>(null);
  // The timer only says WHEN to read again (a line changes side); the stream is always built with the moment it is
  // built at, so an entry saved a few minutes after the last tick stands before the line to write in at once
  // (review of the day stream, round 1, H2).
  const streamTick = useStreamNow(dayKey, nextChange);
  // Entries the capture line released (F7). A written one stays until the day's next read, which comes after its write
  // and holds it as a line of the stream: it is never drawn twice and never missing in between (before the paint).
  const [waiting, setWaiting] = useState<WaitingEntry[]>([]);
  useLayoutEffect(() => {
    setWaiting((list) => (list.some((w) => w.written) ? list.filter((w) => !w.written) : list));
  }, [journal.entries]);
  const stream = useMemo(
    () => buildDayStream({ dayKey, agenda: data.agenda, journal: journal.entries, now: streamMoment(streamTick), boundaryMinutes: boundary }),
    [dayKey, data.agenda, journal.entries, streamTick, boundary],
  );
  const now = streamTick;
  useEffect(() => setNextChange(nextStreamChange(stream)), [stream]);
  // A long day folds its past; a new day starts folded.
  const [foldOpen, setFoldOpen] = useState(false);
  useEffect(() => setFoldOpen(false), [dayKey]);
  const fold = streamFold(stream);
  // What has no time, in the one order both shells show (mockups D and T1): what is late first (`untimedTasks`).
  const untimed = stream.untimed;
  // Every task the surface shows, in the order their boxes stand on it: the stream's first, then those without a time.
  const dayTasks = useMemo(
    () => [
      ...stream.items.flatMap((i) => (i.kind === "task" ? [{ task: i.task, overdue: false }] : [])),
      ...untimed,
    ],
    [stream.items, untimed],
  );

  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpRef = useRef<HTMLButtonElement>(null);
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const dueRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const goTo = (key: string) => {
    setJumpOpen(false);
    setPicked(key === diaryToday ? null : key);
  };

  // The picker marks the days that have a daily note, as the phone's strip does.
  const loadDailyDays = useCallback(
    (dates: Date[]) => (data.daily && vaultAdapter ? existingDailyNoteDays(dates, { folder: data.daily.folder, format: data.daily.format }, (p) => vaultAdapter.exists(p)) : Promise.resolve(new Set<string>())),
    [data.daily, vaultAdapter],
  );

  // ---------------------------------------------------------------- tasks
  const deps = useCallback(
    () => ({ vaultAdapter: vaultAdapter!, indexer, triggerFileTreeUpdate, pimRuntime, onChanged: data.reloadTasks }),
    [vaultAdapter, indexer, triggerFileTreeUpdate, pimRuntime, data.reloadTasks],
  );
  /** A task opens where it lives: a checkbox at its line, a database entry as its note. */
  const openTask = useCallback((row: PlannerRow, newTab = false) => {
    const term = taskJumpTerm(row);
    if (term) setPendingSearchJump({ path: row.path, term });
    onOpenPath(row.path, newTab);
  }, [onOpenPath]);
  // A ticked task leaves the list; the focus that stood in it goes to the line that takes its place, or to the
  // section when none is left — never to the page (review of c5, round 1).
  const [focusAfterTick, setFocusAfterTick] = useState<{ id: string; index: number } | null>(null);
  useEffect(() => {
    if (!focusAfterTick || dayTasks.some((i) => i.task.id === focusAfterTick.id)) return;
    setFocusAfterTick(null);
    // Only a focus that was in the list, or went with the line: a focus elsewhere (the capture line) stays.
    const active = document.activeElement;
    if (active && active !== document.body && !bodyRef.current?.contains(active)) return;
    const boxes = bodyRef.current?.querySelectorAll<HTMLElement>("[data-testid='today-task-toggle']") ?? [];
    const next = boxes[Math.min(focusAfterTick.index, boxes.length - 1)];
    (next ?? dueRef.current)?.focus();
  }, [dayTasks, focusAfterTick]);

  /** A tick moves between open and done only; each source the way it is stored. */
  const tick = useCallback((row: PlannerRow, index = -1) => {
    if (!vaultAdapter) return;
    if (index >= 0) setFocusAfterTick({ id: row.id, index });
    const done = isOpenState(row.state);
    void (async () => {
      try {
        if (row.source === "database") {
          const completion = data.tasks.completion;
          if (!completion) return;
          const result = await toggleTaskDone({ ...deps(), completion, dueKey: data.tasks.dueKey }, row.path, done);
          if (result.spawnedDue) toast.info(t("tasks.repeatSpawned", { date: result.spawnedDue }));
          else if (result.spawnFailed) toast.error(t("tasks.repeatFailed"));
        } else if (row.line) {
          await tickNoteTask(deps(), row.path, row.line, done);
        }
      } catch (e) {
        if (row.source === "database") toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        else toast.error(t("writeFailed.checkbox", { reason: errorText(e) }));
      }
    })();
  }, [vaultAdapter, data.tasks.completion, data.tasks.dueKey, deps, t]);

  /** One change to a checkbox line, found again in the note as it lies there now. */
  const mutateLine = useCallback(async (row: PlannerRow, mutate: (fresh: string, ordinal: number) => ChecklistMutationResult) => {
    if (!vaultAdapter || !row.line) return;
    const line = row.line;
    try {
      await writeTaskNote({ ...deps(), pimRuntime: null }, row.path, (fresh) => {
        const ordinal = resolveTaskOrdinal(fresh, line);
        if (ordinal < 0) return null;
        const next = mutate(fresh, ordinal);
        return next.changed ? next.content : null;
      });
    } catch (e) {
      toast.error(errorText(e));
    }
  }, [vaultAdapter, deps]);

  const checkboxReminders = useCheckboxReminders();
  const [dueTarget, setDueTarget] = useState<{ anchorRef: { current: HTMLElement | null }; row: PlannerRow } | null>(null);
  const applyDue = useCallback(async (changes: readonly TaskDueChange[]) => {
    if (!vaultAdapter || changes.length === 0) return null;
    try {
      const outcome = await applyTaskDueChanges(
        {
          updateNoteText: (path, change) => updateVaultText(vaultAdapter, path, change),
          writeDbNote: (path, mutate) => writeTaskNote(deps(), path, mutate),
          dueKey: data.tasks.dueKey,
        },
        changes,
      );
      if (indexer && outcome.notePaths.length > 0) {
        await applyIndexChanges(indexer, { added: outcome.notePaths }).catch(() => undefined);
        triggerFileTreeUpdate(outcome.notePaths);
      }
      data.reloadTasks();
      return outcome;
    } catch (error) {
      toast.error(errorText(error));
      data.reloadTasks();
      return null;
    }
  }, [vaultAdapter, deps, data, indexer, triggerFileTreeUpdate]);
  /** The same move, notice and Undo as in the task view (plan Befunde 2026-10-06, W2). */
  const pickDue = (pick: DuePick) => {
    const target = dueTarget;
    setDueTarget(null);
    if (!target) return;
    const row = target.row;
    if (pick.day === row.due && pick.time === dueTimeOf(row.dueMinutes)) return;
    const change: TaskDueChange | null = row.source === "database"
      ? { source: "database", path: row.path, day: pick.day, time: pick.time }
      : row.line ? { source: "note", path: row.path, task: row.line, day: pick.day, time: pick.time } : null;
    if (!change) return;
    void applyDue([change]).then((outcome) => {
      if (!outcome) return;
      const words = { skipped: (count: number) => t("tasks.dueSkipped", { count }), undo: t("common.undo") };
      // Undo is the same write; what it could not put back is said as for any move.
      const undoDue = (back: readonly TaskDueChange[]) => void applyDue(back).then((again) => { if (again) announceTaskDue(again, { ...words, skipped: (count: number) => t("tasks.dueUndoSkipped", { count }), moved: null }, () => undefined); });
      announceTaskDue(outcome, { ...words, moved: taskDueMovedText(pick) }, undoDue);
    });
  };

  const [rowMenu, setRowMenu] = useState<{ at: { x: number; y: number }; caps: TaskRowSheet } | null>(null);
  const [priorityMenu, setPriorityMenu] = useState<{ at: { x: number; y: number }; row: PlannerRow } | null>(null);
  const [stateMenu, setStateMenu] = useState<{ at: { x: number; y: number }; row: PlannerRow } | null>(null);
  const anchorAt = (at: { x: number; y: number }) => ({ current: (document.elementFromPoint(at.x, at.y) as HTMLElement | null) ?? document.body });
  /**
   * What a task row can do here: the rules are the shared `plannerRowCaps`,
   * the list the shared `taskRowActions` — the same the task view and the
   * phone's Today build theirs from.
   */
  const capsOf = (row: PlannerRow, at: { x: number; y: number }): TaskRowSheet =>
    plannerRowCaps(
      row,
      {
        open: (r) => openTask(r),
        toggle: (r) => tick(r, dayTasks.findIndex((i) => i.task.id === r.id)),
        due: (r) => setDueTarget({ anchorRef: anchorAt(at), row: r }),
        priority: (r) => setPriorityMenu({ at, row: r }),
        state: (r) => setStateMenu({ at, row: r }),
      },
      { databaseTickable: data.tasks.databaseTickable, databaseDue: data.tasks.dueKey !== null },
    );
  const setPriority = async (row: PlannerRow, rank: TaskPriority) => {
    setPriorityMenu(null);
    if (row.source === "note") {
      await mutateLine(row, (fresh, ordinal) => setChecklistTaskPriority(fresh, ordinal, rank));
      return;
    }
    const db = data.taskDatabase;
    if (!db || !vaultAdapter) return;
    try {
      const { columnAdded } = await setDbTaskPriority(
        {
          readTextFile: (path) => vaultAdapter.readTextFile(path),
          writeTextFile: (path, content) => vaultAdapter.writeTextFile(path, content),
          updateTextFile: (path, change) => updateVaultText(vaultAdapter, path, change),
          writeNote: async (path, mutate) => { await writeTaskNote(deps(), path, mutate); },
        },
        db,
        row.path,
        rank,
        { key: t("tasks.dbPriorityKey"), options: [t("tasks.priorityHigh"), t("tasks.priorityMedium"), t("tasks.priorityLow")] },
      );
      if (columnAdded) {
        toast.info(t("tasks.priorityColumnAdded", { name: columnAdded }));
        if (indexer) await applyIndexChanges(indexer, { added: [db] }).catch(() => undefined);
      }
    } catch (e) {
      toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
    }
  };
  const setState = async (row: PlannerRow, state: TaskBoxState) => {
    setStateMenu(null);
    await mutateLine(row, (fresh, ordinal) => setChecklistTaskState(fresh, ordinal, state));
  };


  // Links in a task's title open their note (E3), read from the note the task stands in.
  const titleLinks = useMemo(() => ({
    onOpenNote: (target: string, newTab: boolean, kind?: "wiki" | "markdown", fromPath?: string) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { queryService, vaultAdapter, onOpenPath, newTab, t });
    },
    onOpenUrl: (url: string) => { void openUrl(url).catch((error) => toast.error(errorText(error))); },
  }), [queryService, vaultAdapter, onOpenPath, t]);
  const linkLookup = useWikiResolver();

  // ---------------------------------------------------------- edited notes
  const [fileMenu, setFileMenu] = useState<{ at: { x: number; y: number }; path: string } | null>(null);

  const showInNote = useCallback((target: Pick<JournalDay, "path">, entry: JournalEntry) => {
    setPendingSearchJump({ path: target.path, term: entry.source[0].slice(0, 80) });
    onOpenPath(target.path, false);
  }, [onOpenPath]);
  const journalActions = useJournalActions({
    files,
    heading,
    failureText: useCallback((reason: JournalWriteFailure) => t(journalFailureKey(reason)), [t]),
    onChanged: journal.refresh,
    onShowInNote: showInNote,
  });
  // An entry being edited in place asks before the tab goes (c5 review, round 2, S-3).
  useDiscardGuard(journalEditDirty(journalActions.editing), () => undefined, undefined, { path: TODAY_TAB_PATH });
  const [journalMenu, setJournalMenu] = useState<{ at: { x: number; y: number }; caps: JournalRowCaps } | null>(null);
  const loadImage = useMemo(() => (vaultAdapter ? (p: string) => loadImageBlob(vaultAdapter, p) : undefined), [vaultAdapter]);
  const journalLinks = useMemo(() => ({ ...titleLinks, onOpenTag: onOpenJournal }), [titleLinks, onOpenJournal]);

  // The week's dots: which of its days have a daily note (the picker's rule, `existingDailyNoteDays`).
  const week = useMemo(() => weekOfDay(dayKey, weekStart), [dayKey, weekStart]);
  const [marked, setMarked] = useState<{ key: string; days: Set<string> }>({ key: "", days: new Set() });
  const weekKey = `${week[0]}:${fileTreeVersion}`;
  useEffect(() => {
    let alive = true;
    void loadDailyDays(week.map(dateOfDayKey))
      .then((days) => { if (alive) setMarked({ key: weekKey, days }); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [loadDailyDays, week, weekKey]);
  const markedDays = marked.key === weekKey ? marked.days : NO_DAYS;

  // The first words of the daily note. Read after the surface stands, never before it (plan, risk 3): until it is
  // read the card shows only its name. A note that cannot be read here — a locked encrypted workspace — shows nothing.
  const [excerptRead, setExcerptRead] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    const path = data.dailyPath;
    if (!vaultAdapter || !path || !data.dailyExists) return;
    let alive = true;
    void vaultAdapter.readTextFile(path)
      .then((text) => { if (alive) setExcerptRead({ path, text: dailyNoteExcerpt(text, heading) }); })
      .catch(() => { if (alive) setExcerptRead(null); });
    return () => { alive = false; };
  }, [vaultAdapter, data.dailyPath, data.dailyExists, heading, fileTreeVersion]);
  const excerpt = data.dailyExists && excerptRead && excerptRead.path === data.dailyPath ? excerptRead.text : null;

  const kindName = (item: DayStreamItem) => t(item.kind === "event" ? "today.kindEvent" : item.kind === "task" ? "today.kindTask" : "today.kindJournal");
  const timeOf = (item: DayStreamItem): string => {
    if (item.minute === null) return t("pim.allDay");
    if (item.kind === "event") return item.event.timeLabel || formats.time(item.event.startMs);
    if (item.kind === "task") return formats.minute(item.task.dueMinutes ?? 0);
    return formats.minute(Math.floor(item.entry.seconds / 60));
  };
  const spoken = (item: DayStreamItem, title: string) => {
    const state = item.phase === "past" ? `, ${t("today.a11yPast")}` : item.phase === "running" ? `, ${t("today.a11yRunning")}` : "";
    return `${t("today.a11yRow", { time: timeOf(item), kind: kindName(item), title })}${state}`;
  };

  /** What a line of the stream is and does: the same actions as the sections had before (plan, "Bestand gegen neu"). */
  const rowView = (item: DayStreamItem): DayStreamRowView => {
    if (item.kind === "event") {
      const e = item.event;
      const row = data.eventRows.get(e.uid);
      const until = e.endMs !== undefined && !e.allDay && e.endMs > e.startMs ? t("today.eventUntil", { time: formats.time(e.endMs) }) : null;
      const sub = [until, e.location || null].filter(Boolean).join(" · ");
      return {
        node: <CalendarDays size={ICON.meta} />,
        color: (row && data.calendarColors.get(`${row.accountId} ${row.calendarId}`)) || "var(--accent-color)",
        title: e.title,
        sub: sub || undefined,
        spoken: spoken(item, e.title),
        onActivate: () => { if (row) onOpenEvent(dayKey, row); },
        testId: "today-event",
      };
    }
    if (item.kind === "task") {
      const row = item.task;
      const closed = !isOpenState(row.state);
      const index = dayTasks.findIndex((i) => i.task.id === row.id);
      return {
        node: <TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row, index)} disabled={row.source === "database" && !data.tasks.databaseTickable} testId="today-task-toggle" />,
        nodeIsControl: true,
        title: row.source === "database" ? noteDisplayName(row.title) : <TaskTitle text={row.title} notePath={row.path} links={titleLinks} linkLookup={linkLookup} />,
        sub: t("today.taskDue"),
        done: closed,
        spoken: spoken(item, noteDisplayName(row.title)),
        onActivate: () => openTask(row),
        onMenu: (at) => setRowMenu({ at, caps: capsOf(row, at) }),
        testId: "today-task-row",
        data: { "data-source": row.source, "data-state": row.state },
      };
    }
    const entry = item.entry;
    return journalStreamRow({
      t,
      day,
      entry,
      actions: journalActions,
      links: journalLinks,
      loadImage,
      spoken: spoken(item, entry.text.split("\n")[0]),
      onOpenEntry: showInNote,
      onMenu: (at) => setJournalMenu({ at, caps: journalActions.capsOf(day, entry) }),
    });
  };

  /**
   * A task without a time, as M10 drew it: its box, its title, after it the day it was due when it is late. Late is
   * what the agenda calls late (`overdue`: due before the day shown), never a due day that merely differs from it:
   * before the day boundary the diary's today also holds what is due on the calendar's today, and that is due, not
   * late (review of the phone's follow-up 5, F1 and B1; the phone reads it the same way).
   */
  const untimedLine = (row: PlannerRow, overdue: boolean, index: number) => {
    const closed = !isOpenState(row.state);
    const tag = overdue && row.due ? t("today.overdueSince", { date: formats.shortDate(dateOfDayKey(row.due)) }) : undefined;
    return (
      <DayLine
        key={row.id}
        testId="today-task-row"
        data-source={row.source}
        data-state={row.state}
        data-overdue={overdue ? "true" : undefined}
        leadKind="control"
        lead={<TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row, index)} disabled={row.source === "database" && !data.tasks.databaseTickable} testId="today-task-toggle" />}
        title={row.source === "database" ? noteDisplayName(row.title) : <TaskTitle text={row.title} notePath={row.path} links={titleLinks} linkLookup={linkLookup} />}
        tag={tag}
        tagTone="warning"
        done={closed}
        onActivate={() => openTask(row)}
        onMenu={(at) => setRowMenu({ at, caps: capsOf(row, at) })}
      />
    );
  };

  const capture = data.daily ? (
    <JournalCaptureInline dayKey={dayKey} inputRef={captureRef} onSaved={journal.refresh} onHandoverTask={onHandoverTask} onWaiting={setWaiting} />
  ) : null;
  // The entries on their way into this day's note, in the order they were typed (review of the day stream, round 2, F7).
  const waitingRows = waiting
    .filter((w) => w.dayKey === dayKey)
    .map((w) => {
      const time = formats.time(w.at);
      return {
        key: String(w.id),
        time,
        // A task entry shows its open box and is named a task, as its line will be (follow-up review, N4).
        node: w.task ? <TaskBoxGlyph state="open" size={ICON.ui} /> : <PenLine size={ICON.meta} />,
        title: w.text,
        sub: t("editor.saving"),
        spoken: `${t("today.a11yRow", { time, kind: t(w.task ? "today.kindTask" : "today.kindJournal"), title: w.text })}, ${t("editor.saving")}`,
      };
    });
  const streamTasks = dayTasks.length - untimed.length;
  const DailyIcon = DAILY_NOTE_ICON;
  const dayWord = dayKey === diaryToday ? t("mobile.tabToday") : dayKey === shiftDayKey(diaryToday, -1) ? t("journal.yesterday") : dayKey === shiftDayKey(diaryToday, 1) ? t("pim.agendaTomorrow") : null;
  return (
    <div className="pv-today" data-testid="today-view" data-day={dayKey}>
      <div className="pv-today-head pv-today-head--stream">
        <div className="pv-today-heading">
          {/* Over the date, the day in a word where the app has one: "Today", "Yesterday", "Tomorrow" (existing words);
              over any other day nothing is shown. The surface keeps its name for a screen reader. */}
          <h2 className="pv-sr-only">{t("mobile.tabToday")}</h2>
          {dayWord && <p className="pv-today-kicker" data-testid="today-kicker">{dayWord}</p>}
          <p className="pv-today-bigdate" data-testid="today-date">{formats.headDate(date)}</p>
        </div>
        <WeekBar
          dayKey={dayKey}
          todayKey={diaryToday}
          weekStart={weekStart}
          marked={markedDays}
          weekday={(key) => formats.weekdayShort(dateOfDayKey(key))}
          label={(key) => formats.headDate(dateOfDayKey(key))}
          groupLabel={t("today.weekBar")}
          onPick={goTo}
        />
        <div className="pv-today-actions">
          <IconButton label={t("today.prevDay")} onClick={() => goTo(shiftDayKey(dayKey, -1))} data-testid="today-prev">
            <ChevronLeft size={ICON.ui} />
          </IconButton>
          <DateJumpTrigger
            className="pv-datejump-trigger--pill"
            label={t("today.pickDay")}
            open={jumpOpen}
            onClick={() => setJumpOpen((o) => !o)}
            tip={t("journal.jumpToDay")}
            testId="today-jump"
            buttonRef={jumpRef}
          />
          <IconButton label={t("today.nextDay")} onClick={() => goTo(shiftDayKey(dayKey, 1))} data-testid="today-next">
            <ChevronRight size={ICON.ui} />
          </IconButton>
          {onNewEvent && (
            <IconButton label={t("pim.newEvent")} onClick={() => onNewEvent(dayKey)} data-testid="today-new-event">
              <CalendarPlus size={ICON.ui} />
            </IconButton>
          )}
          {/* "+ Entry": a journal entry for the shown day, written at the place of now (or under the day's last line). */}
          <Button variant="primary" size="sm" icon={<Plus size={ICON.ui} />} onClick={() => captureRef.current?.focus()} data-testid="today-new">
            {t("today.newEntry")}
          </Button>
        </div>
      </div>
      <DateJumpPopover open={jumpOpen} anchorRef={jumpRef} onClose={() => setJumpOpen(false)} ariaLabel={t("journal.jumpToDay")} testId="today-jump-picker">
        <DateJumpPicker
          value={dayKey}
          weekStart={weekStart}
          loadMarkedDays={loadDailyDays}
          marksRevision={fileTreeVersion}
          onPick={goTo}
          onToday={() => goTo(diaryToday)}
          onOpenDailyNote={(key) => { setJumpOpen(false); onOpenDaily(dateOfDayKey(key)); }}
          onClose={() => setJumpOpen(false)}
          autoFocus
          testId="today-jump-grid"
        />
      </DateJumpPopover>

      <div className="pv-today-scroll">
        <div className="pv-today-body" ref={bodyRef}>
          <section className="pv-today-stream" data-testid="today-stream" aria-label={t("today.dayStream")} data-tasks={streamTasks}>
            {journal.unread && <JournalUnreadNotice onOpen={() => onOpenDaily(dateOfDayKey(dayKey))} testId="today-journal-unread" />}
            <DayStreamList
              stream={stream}
              timeOf={timeOf}
              row={rowView}
              label={t("today.dayStream")}
              write={capture ? { clock: <StreamClock format={(d) => formats.time(d.getTime())} />, spoken: t("today.nowLabel", { time: formats.time(now.getTime()) }), slot: capture, status: waitingRows.length > 0 ? t("editor.saving") : "" } : undefined}
              waiting={waitingRows}
              empty={<EmptyState className="pv-today-empty" testId="today-stream-empty">{t("today.streamEmpty")}</EmptyState>}
              fold={fold.hidden > 0 ? { ...fold, open: foldOpen, onToggle: () => setFoldOpen((o) => !o), showLabel: t("today.earlierShow", { count: fold.hidden }), hideLabel: t("today.earlierHide") } : undefined}
              testId="today-stream-list"
            />
          </section>

          <aside className="pv-today-side" data-testid="today-side">
            <section className="pv-today-block" data-testid="today-due" ref={dueRef} tabIndex={-1} aria-label={t("today.noTime")}>
              {/* The count right after the heading, as mockup D draws it ("OHNE UHRZEIT 2"). */}
              <SectionLabel>{t("today.noTime")}{untimed.length > 0 && <span className="pv-today-count" data-testid="today-untimed-count">{untimed.length}</span>}</SectionLabel>
              {untimed.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-due-empty">{t("mobile.todayNoDue")}</EmptyState>
              ) : (
                untimed.map((u, i) => untimedLine(u.task, u.overdue, streamTasks + i))
              )}
            </section>

            <section className="pv-dailycard" data-testid="today-daily-sec">
              <div className="pv-dailycard-head">
                <DailyIcon size={ICON.ui} aria-hidden="true" />
                <span data-testid="today-daily">{t("mobile.todayDailyCard")}</span>
                {data.daily && (
                  <Button variant="ghost" size="sm" onClick={() => onOpenDaily(date)} data-testid={data.dailyExists ? "today-daily-open" : "today-daily-create"}>
                    {data.dailyExists ? t("mobile.open") : t("mobile.create")}
                  </Button>
                )}
              </div>
              {data.daily && (
                <p className="pv-dailycard-excerpt" data-testid="today-daily-excerpt">
                  {!data.dailyExists ? t("today.dailyMissing") : excerpt === "" ? t("today.dailyEmpty") : excerpt ?? ""}
                </p>
              )}
            </section>

            <section className="pv-today-block" data-testid="today-edited-sec">
              <SectionLabel>{t("mobile.todayEdited")}</SectionLabel>
              {data.edited.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-edited-empty">{t("mobile.todayNothing")}</EmptyState>
              ) : (
                <div className="pv-chips" data-testid="today-edited-line">
                  {data.edited.map((n) => {
                    const icon = data.docIcons.get(n.path);
                    return (
                      <span
                        key={n.path}
                        onContextMenu={(e) => { e.preventDefault(); setFileMenu({ at: { x: e.clientX, y: e.clientY }, path: n.path }); }}
                        onKeyDown={(e) => {
                          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
                            e.preventDefault();
                            const r = (e.target as HTMLElement).getBoundingClientRect();
                            setFileMenu({ at: { x: r.left + 12, y: r.bottom - 2 }, path: n.path });
                          }
                        }}
                      >
                        <Chip
                          size="sm"
                          icon={icon ? <DocIcon icon={icon.icon} color={icon.color} size={ICON.meta} /> : <FileText size={ICON.meta} />}
                          onClick={() => onOpenPath(n.path, false)}
                          testId="today-edited"
                        >
                          {n.title}
                        </Chip>
                      </span>
                    );
                  })}
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>

      <DateJumpPopover open={dueTarget !== null} anchorRef={dueTarget?.anchorRef ?? NO_ANCHOR} onClose={() => setDueTarget(null)} ariaLabel={t("tasks.dueChange")} testId="today-due-picker">
        {dueTarget && (
          <DuePicker
            day={dueTarget.row.due}
            time={dueTimeOf(dueTarget.row.dueMinutes)}
            checkboxReminders={dueTarget.row.source === "note" ? checkboxReminders ?? undefined : undefined}
            todayKey={calendarToday}
            weekStart={weekStart}
            onPick={pickDue}
            onClose={() => setDueTarget(null)}
            autoFocus
            testId="today-due"
          />
        )}
      </DateJumpPopover>

      {rowMenu && (
        <MenuSurface open onClose={() => setRowMenu(null)} at={rowMenu.at} ariaLabel={t("tasks.rowActions")}>
          <MenuItem icon={<FileText size={ICON.ui} />} data-testid="today-ctx-open" onSelect={rowMenu.caps.open}>{t("mobile.sheetOpen")}</MenuItem>
          <RowActionList build={(tt) => taskRowActions(tt, rowMenu.caps)}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`today-ctx-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}
      {priorityMenu && (
        <MenuSurface open onClose={() => setPriorityMenu(null)} at={priorityMenu.at} ariaLabel={t("tasks.prioritySet")}>
          <MenuLabel>{t("tasks.prioritySet")}</MenuLabel>
          {([1, 2, 3, 0] as const).map((rank) => (
            <MenuItem key={rank} data-testid={`today-priority-${rank}`} onSelect={() => void setPriority(priorityMenu.row, rank)}>
              {t(rank === 1 ? "tasks.priorityHigh" : rank === 2 ? "tasks.priorityMedium" : rank === 3 ? "tasks.priorityLow" : "tasks.priorityNone")}
            </MenuItem>
          ))}
        </MenuSurface>
      )}
      {stateMenu && (
        <MenuSurface open onClose={() => setStateMenu(null)} at={stateMenu.at} ariaLabel={t("tasks.setState")}>
          <MenuLabel>{t("tasks.setState")}</MenuLabel>
          {(["open", "progress", "done", "cancelled"] as const).map((state) => (
            <MenuItem key={state} icon={<TaskStateIcon state={state} size={ICON.ui} />} data-testid={`today-state-${state}`} onSelect={() => void setState(stateMenu.row, state)}>
              {t(state === "open" ? "tasks.open" : state === "progress" ? "tasks.stateProgress" : state === "done" ? "tasks.done" : "tasks.stateCancelled")}
            </MenuItem>
          ))}
        </MenuSurface>
      )}
      {fileMenu && (
        <MenuSurface open onClose={() => setFileMenu(null)} at={fileMenu.at} ariaLabel={t("common.moreActions")}>
          <MenuItem icon={<FileText size={ICON.ui} />} data-testid="today-file-open" onSelect={() => onOpenPath(fileMenu.path, false)}>{t("mobile.sheetOpen")}</MenuItem>
          <RowActionList build={(tt) => fileRowActions(tt, {
            openNewTab: () => onOpenPath(fileMenu.path, true),
            ...(onOpenInSplit ? { openSplitRight: () => onOpenInSplit(fileMenu.path) } : {}),
            // The app's one deletion flow (the cascade host of this window), as from the file tree.
            delete: () => void requestCascadeDelete({ paths: [fileMenu.path] }),
          })}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`today-file-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}
      {journalMenu && (
        <MenuSurface open onClose={() => setJournalMenu(null)} at={journalMenu.at} ariaLabel={t("common.moreActions")}>
          <RowActionList build={(tt) => journalRowActions(tt, journalMenu.caps)}>
            {(a) => (
              <MenuItem key={a.id} icon={<a.icon size={ICON.ui} />} danger={a.danger} data-testid={`journal-ctx-${a.id}`} onSelect={a.run}>
                {a.label}
              </MenuItem>
            )}
          </RowActionList>
        </MenuSurface>
      )}
    </div>
  );
}
