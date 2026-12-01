import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight, FileText, ListTodo, Plus, Sun } from "lucide-react";
import type { JournalEntry, PimEventRow, TaskBoxState } from "@plainva/core";
import { resolveTaskOrdinal, setChecklistTaskPriority, setChecklistTaskState, updateVaultText, type ChecklistMutationResult } from "@plainva/core";
import {
  applyTaskDueChanges,
  Button,
  Chip,
  DateJumpPicker,
  DateJumpPopover,
  DateJumpTrigger,
  DocIcon,
  doneTasksOnDay,
  dueTimeOf,
  DuePicker,
  EmptyState,
  errorText,
  existingDailyNoteDays,
  fileRowActions,
  GroupCard,
  ICON,
  IconButton,
  isOpenState,
  JournalDaySection,
  journalRowActions,
  loadImageBlob,
  MenuItem,
  MenuLabel,
  MenuSurface,
  minutesToHHMM,
  newEntries,
  noteDisplayName,
  plannerRowCaps,
  Row,
  RowActionList,
  RowList,
  SectionLabel,
  setDbTaskPriority,
  setPendingSearchJump,
  shiftDayKey,
  TaskCheckButton,
  TaskDoneFold,
  taskDueFailureText,
  taskDueMovedText,
  taskJumpTerm,
  taskRowActions,
  TaskStateIcon,
  TaskTitle,
  toast,
  useDoneFold,
  useJournalActions,
  useJournalDay,
  useJournalDayKey,
  useTodayKey,
  useWeekStartDay,
  dateOfDayKey,
  type DuePick,
  type JournalDay,
  type JournalRowCaps,
  type JournalWriteFailure,
  type NewHandlers,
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
import { openExternalUrl as openUrl } from "../../services/openExternal";
import { openLink } from "../../services/openLink";
import { tickNoteTask, toggleTaskDone, writeTaskNote } from "../../services/taskCompletion";
import { DropdownMenu } from "../DropdownMenu";
import { JournalCaptureDialog } from "../journal/JournalCaptureDialog";
import { useTodayData } from "./useTodayData";

const NO_ANCHOR = { current: null };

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
  /** "New task": the task view takes the request. */
  onNewTask?: () => void;
  /** "New event" for a day: the calendar takes the request; absent without a calendar. */
  onNewEvent?: (dayKey: string) => void;
  /** The capture dialog's kind switch: the task view takes what was typed. */
  onHandoverTask?: (text: string) => void;
  /** The task view on its Today list — what is due and late, across both sources. */
  onOpenTasks?: () => void;
  /** Deletes a note through the app's own dialog; absent where the window has none. */
  onDeletePath?: (path: string) => void;
}

/**
 * "Today" as a tab (plan C5; Funktionsplan F1, mockup M10): one day on one
 * surface — its appointments and what is due in the one order both shells
 * agree on (`buildDayAgenda`), the notes edited on it, its journal and its
 * daily note. The phone's Today screen is the same day from the same blocks
 * (`dayOverview.ts`); a narrow pane stacks the two columns.
 *
 * The day moves with the arrows or the date picker (the journal's and the
 * calendar's); the tab keeps its day while it stays open.
 */
export function TodayView({ onOpenPath, onOpenInSplit, onOpenDaily, onOpenEvent, onOpenJournal, onNewTask, onNewEvent, onHandoverTask, onOpenTasks, onDeletePath }: TodayViewProps) {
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
  const timeFormat = useMemo(() => new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }), [i18n.language]);
  const timeLabel = useCallback((ms: number) => timeFormat.format(new Date(ms)), [timeFormat]);
  const longDate = useMemo(() => new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "long", year: "numeric" }), [i18n.language]);
  const data = useTodayData(dayKey, calendarToday, diaryToday, timeLabel);
  const dayEvents = data.agenda.filter((i) => i.kind === "event");
  const dayTasks = data.agenda.filter((i) => i.kind === "task");
  // What was finished on the day, folded under Due — as on the phone.
  const doneOnDay = useMemo(
    () => doneTasksOnDay(data.tasks.rows, dayKey, dayKey === diaryToday && calendarToday > dayKey ? calendarToday : dayKey),
    [data.tasks.rows, dayKey, diaryToday, calendarToday],
  );
  const [doneOpen, toggleDone] = useDoneFold();

  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpRef = useRef<HTMLButtonElement>(null);
  const [newOpen, setNewOpen] = useState(false);
  const newRef = useRef<HTMLButtonElement>(null);
  const [capturing, setCapturing] = useState(false);
  const goTo = (key: string) => {
    setJumpOpen(false);
    setPicked(key === diaryToday ? null : key);
  };

  // The picker marks the days that have a daily note, as the phone's strip does.
  const loadDailyDays = useCallback(
    (dates: Date[]) => (data.daily && vaultAdapter ? existingDailyNoteDays(dates, { folder: data.daily.folder, format: data.daily.format }, (p) => vaultAdapter.exists(p)) : Promise.resolve(new Set<string>())),
    [data.daily, vaultAdapter],
  );
  const headDate = new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "long" }).format(date);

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
  /** A tick moves between open and done only; each source the way it is stored. */
  const tick = useCallback((row: PlannerRow) => {
    if (!vaultAdapter) return;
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
      if (outcome.skipped > 0) toast.warning(t("tasks.dueSkipped", { count: outcome.skipped }));
      const failed = taskDueFailureText(outcome);
      if (failed) toast.error(failed);
      if (outcome.moved === 0) return;
      const undo = outcome.undo;
      toast.success(taskDueMovedText(pick), undo.length > 0 ? { label: t("common.undo"), run: () => void applyDue(undo) } : undefined);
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
        toggle: tick,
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

  /**
   * A row's menu, by mouse or by keyboard: Shift+F10 and the menu key fire the
   * same `contextmenu` on the focused row, without a pointer position — then
   * the menu opens at the row.
   */
  const menuAt = (e: ReactMouseEvent<HTMLElement>): { x: number; y: number } => {
    e.preventDefault();
    if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY };
    const r = e.currentTarget.getBoundingClientRect();
    return { x: r.left + 24, y: r.bottom - 4 };
  };

  // Links in a task's title open their note (E3), read from the note the task stands in.
  const titleLinks = useMemo(() => ({
    onOpenNote: (target: string, newTab: boolean, kind?: "wiki" | "markdown", fromPath?: string) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { queryService, vaultAdapter, onOpenPath, newTab, t });
    },
    onOpenUrl: (url: string) => { void openUrl(url).catch((error) => toast.error(errorText(error))); },
  }), [queryService, vaultAdapter, onOpenPath, t]);
  const linkLookup = useWikiResolver();

  const taskRow = (row: PlannerRow, overdue: boolean, keyPrefix = "") => {
    const closed = !isOpenState(row.state);
    const caps = (at: { x: number; y: number }) => capsOf(row, at);
    const openMenu = (at: { x: number; y: number }) => setRowMenu({ at, caps: caps(at) });
    const canMove = caps({ x: 0, y: 0 }).due !== undefined;
    return (
      <Row
        key={keyPrefix + row.id}
        icon={<TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row)} disabled={row.source === "database" && !data.tasks.databaseTickable} testId="today-task-toggle" />}
        onClick={() => openTask(row)}
        onContextMenu={(e: ReactMouseEvent<HTMLElement>) => openMenu(menuAt(e))}
        controls
        data-testid="today-task-row"
        data-source={row.source}
        data-state={row.state}
        data-overdue={overdue ? "true" : undefined}
        subtitle={
          <>
            {row.due && (
              <Chip
                size="sm"
                tone={overdue ? "warning" : undefined}
                icon={canMove ? <CalendarClock size={ICON.meta} /> : undefined}
                testId="today-task-due"
                onClick={canMove ? (e?: ReactMouseEvent) => setDueTarget({ anchorRef: { current: (e?.currentTarget as HTMLElement | undefined) ?? null }, row }) : undefined}
              >
                {row.due !== dayKey || row.dueMinutes === null
                  ? t("pim.dueOn", { date: longDate.format(dateOfDayKey(row.due)) })
                  : t("pim.dueAt", { time: minutesToHHMM(row.dueMinutes) })}
              </Chip>
            )}
            {row.source === "note" && <Chip size="sm" tone="muted">{noteDisplayName(row.noteTitle ?? row.path)}</Chip>}
          </>
        }
        title={
          <span className={closed ? "pv-planner-closed" : undefined}>
            {row.source === "database" ? noteDisplayName(row.title) : <TaskTitle text={row.title} notePath={row.path} links={titleLinks} linkLookup={linkLookup} />}
          </span>
        }
        wrap
      />
    );
  };

  // ---------------------------------------------------------- edited notes
  const [fileMenu, setFileMenu] = useState<{ at: { x: number; y: number }; path: string } | null>(null);
  const folderOf = (path: string) => path.split("/").slice(0, -1).join("/") || t("mobile.vaultRoot");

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
  const day: JournalDay = useMemo(() => ({ key: dayKey, date: journal.date, path: journal.path, entries: journal.entries }), [dayKey, journal.date, journal.path, journal.entries]);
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
  const [journalMenu, setJournalMenu] = useState<{ at: { x: number; y: number }; caps: JournalRowCaps } | null>(null);
  const loadImage = useMemo(() => (vaultAdapter ? (p: string) => loadImageBlob(vaultAdapter, p) : undefined), [vaultAdapter]);
  const journalLinks = useMemo(() => ({ ...titleLinks, onOpenTag: onOpenJournal }), [titleLinks, onOpenJournal]);

  // ------------------------------------------------------------------- new
  /** "New …" for THIS day, from the one catalog (`newCatalog.ts`). */
  const newHandlers: NewHandlers = {
    journal: () => setCapturing(true),
    daily: () => onOpenDaily(date),
    ...(onNewTask ? { task: onNewTask } : {}),
    ...(onNewEvent ? { event: () => onNewEvent(dayKey) } : {}),
  };

  const dailyName = data.dailyPath ? data.dailyPath.replace(/\.md$/i, "") : "";
  return (
    <div className="pv-today" data-testid="today-view" data-day={dayKey}>
      <div className="pv-today-head">
        <h2 className="pv-today-title">{t("mobile.tabToday")}</h2>
        <span className="pv-today-date" data-testid="today-date">{headDate}</span>
        <span className="pv-today-spacer" />
        <IconButton label={t("today.prevDay")} onClick={() => goTo(shiftDayKey(dayKey, -1))} data-testid="today-prev">
          <ChevronLeft size={ICON.ui} />
        </IconButton>
        <DateJumpTrigger
          label={<><CalendarDays size={ICON.ui} /> {t("today.pickDay")}</>}
          open={jumpOpen}
          onClick={() => setJumpOpen((o) => !o)}
          tip={t("journal.jumpToDay")}
          testId="today-jump"
          buttonRef={jumpRef}
        />
        <IconButton label={t("today.nextDay")} onClick={() => goTo(shiftDayKey(dayKey, 1))} data-testid="today-next">
          <ChevronRight size={ICON.ui} />
        </IconButton>
        <Button
          ref={newRef}
          variant="primary"
          size="sm"
          icon={<Plus size={ICON.ui} />}
          aria-haspopup="menu"
          aria-expanded={newOpen}
          onClick={() => setNewOpen((o) => !o)}
          data-testid="today-new"
        >
          {t("sidebar.new")}
        </Button>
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
      <DropdownMenu
        open={newOpen}
        anchorRef={newRef}
        onClose={() => setNewOpen(false)}
        align="right"
        ariaLabel={t("sidebar.new")}
        items={newEntries(t, newHandlers).flatMap((g, gi) => [
          ...(gi > 0 ? (["separator"] as const) : []),
          ...g.items.map((it) => ({ id: it.id, label: it.label, icon: <it.icon size={ICON.ui} />, onSelect: it.run })),
        ])}
      />

      <div className="pv-today-scroll">
        <div className="pv-today-cols">
          <div className="pv-today-col" data-testid="today-col-day">
            <SectionLabel end={dayEvents.length > 0 ? dayEvents.length : undefined}>{t("mobile.todayEvents")}</SectionLabel>
            {dayEvents.length === 0 ? (
              <EmptyState
                className="pv-today-empty"
                testId="today-events-empty"
                action={onNewEvent ? <Button variant="secondary" size="sm" onClick={() => onNewEvent(dayKey)}>{t("pim.newEvent")}</Button> : undefined}
              >
                {t("mobile.todayNoEvents")}
              </EmptyState>
            ) : (
              <GroupCard>
                <RowList>
                  {dayEvents.map((item) => (
                    <Row
                      key={item.event.uid}
                      data-testid="today-event"
                      icon={<CalendarDays className="pv-today-accent" size={ICON.ui} />}
                      onClick={() => {
                        const row = data.eventRows.get(item.event.uid);
                        if (row) onOpenEvent(dayKey, row);
                      }}
                      subtitle={
                        <>
                          <Chip size="sm">{item.event.allDay ? t("pim.allDay") : item.event.timeLabel}</Chip>
                          {item.event.location ? <Chip size="sm">{item.event.location}</Chip> : null}
                        </>
                      }
                      title={item.event.title}
                      wrap
                    />
                  ))}
                </RowList>
              </GroupCard>
            )}

            <SectionLabel end={dayTasks.length > 0 ? dayTasks.length : undefined}>{t("mobile.todayDue")}</SectionLabel>
            {/* This section answers for the chosen day; the task view's lists go
                further (upcoming, inbox, done). A row, because it leads there — as on the phone. */}
            {onOpenTasks && (
              <GroupCard>
                <RowList>
                  <Row data-testid="today-open-planner" icon={<ListTodo size={ICON.ui} />} title={t("tasks.plannerOpenToday")} onClick={onOpenTasks} />
                </RowList>
              </GroupCard>
            )}
            {/* Empty says so even when the fold below holds what was finished, as on the phone. */}
            {dayTasks.length === 0 && <EmptyState className="pv-today-empty" testId="today-due-empty">{t("mobile.todayNoDue")}</EmptyState>}
            {(dayTasks.length > 0 || doneOnDay.length > 0) && (
              <GroupCard>
                <RowList>
                  {dayTasks.map((item) => taskRow(item.task, item.overdue))}
                  {doneOnDay.length > 0 && <TaskDoneFold count={doneOnDay.length} open={doneOpen} onToggle={toggleDone} />}
                  {doneOpen && doneOnDay.map((row) => taskRow(row, false, "done:"))}
                </RowList>
              </GroupCard>
            )}

            <SectionLabel>{t("mobile.todayEdited")}</SectionLabel>
            {data.edited.length === 0 ? (
              <EmptyState className="pv-today-empty" testId="today-edited-empty">{t("mobile.todayNothing")}</EmptyState>
            ) : (
              <GroupCard>
                <RowList>
                  {data.edited.map((n) => {
                    const icon = data.docIcons.get(n.path);
                    const openMenu = (at: { x: number; y: number }) => setFileMenu({ at, path: n.path });
                    return (
                      <Row
                        key={n.path}
                        data-testid="today-edited"
                        icon={icon ? <DocIcon color={icon.color} icon={icon.icon} size={ICON.ui} /> : <FileText className="pv-today-accent" size={ICON.ui} />}
                        onClick={() => onOpenPath(n.path, false)}
                        onContextMenu={(e: ReactMouseEvent<HTMLElement>) => openMenu(menuAt(e))}
                        subtitle={
                          <>
                            <Chip size="sm">{folderOf(n.path)}</Chip>
                            <Chip size="sm">{timeFormat.format(new Date(n.editedAt))}</Chip>
                          </>
                        }
                        title={n.title}
                        wrap
                      />
                    );
                  })}
                </RowList>
              </GroupCard>
            )}
          </div>

          <div className="pv-today-col" data-testid="today-col-notes">
            <JournalDaySection
              day={day}
              todayKey={diaryToday}
              actions={journalActions}
              links={journalLinks}
              loadImage={loadImage}
              onCapture={() => setCapturing(true)}
              onOpenAll={onOpenJournal}
              onOpenEntry={showInNote}
              onMenu={(target, entry, at) => setJournalMenu({ at, caps: journalActions.capsOf(target, entry) })}
            />

            <SectionLabel>{t("mobile.todayDailyCard")}</SectionLabel>
            <GroupCard>
              <RowList>
                <Row
                  data-testid="today-daily"
                  icon={<Sun size={ICON.ui} />}
                  title={dailyName}
                  subtitle={
                    data.daily ? (
                      <Chip size="sm" tone="muted">
                        {data.daily.template
                          ? `${t("mobile.todayFromTemplate", { name: noteDisplayName(data.daily.template) })} · ${t("mobile.todayInFolder", { folder: data.daily.folder })}`
                          : t("mobile.todayInFolder", { folder: data.daily.folder })}
                      </Chip>
                    ) : undefined
                  }
                  end={<span className="pv-today-dailyaction" data-testid={data.dailyExists ? "today-daily-open" : "today-daily-create"}>{data.dailyExists ? t("mobile.open") : t("mobile.create")}</span>}
                  onClick={() => onOpenDaily(date)}
                />
              </RowList>
            </GroupCard>
          </div>
        </div>
      </div>

      {capturing && (
        <JournalCaptureDialog
          date={date}
          onClose={() => setCapturing(false)}
          onHandoverTask={onHandoverTask ? (text) => { setCapturing(false); onHandoverTask(text); } : undefined}
        />
      )}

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
            ...(onDeletePath ? { delete: () => onDeletePath(fileMenu.path) } : {}),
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
