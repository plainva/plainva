import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight, FileText, Plus } from "lucide-react";
import type { JournalEntry, PimEventRow, TaskBoxState } from "@plainva/core";
import { resolveTaskOrdinal, setChecklistTaskPriority, setChecklistTaskState, updateVaultText, type ChecklistMutationResult } from "@plainva/core";
import {
  applyTaskDueChanges,
  Button,
  DateJumpPicker,
  DateJumpPopover,
  DateJumpTrigger,
  DayLine,
  DayNames,
  DayQuietLine,
  dueTimeOf,
  DuePicker,
  EmptyState,
  errorText,
  existingDailyNoteDays,
  fileRowActions,
  ICON,
  IconButton,
  isOpenState,
  JournalCaptureField,
  JournalDayList,
  journalRowActions,
  loadImageBlob,
  MenuItem,
  MenuLabel,
  MenuSurface,
  minutesToHHMM,
  noteDisplayName,
  plannerRowCaps,
  RowActionList,
  SectionLabel,
  setDbTaskPriority,
  setPendingSearchJump,
  shiftDayKey,
  TaskCheckButton,
  taskDueFailureText,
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
import { JournalCaptureInline, type HandoverOutcome } from "../journal/JournalCaptureDialog";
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
  /** "New event" for a day: the calendar takes the request; absent without a calendar account. */
  onNewEvent?: (dayKey: string) => void;
  /** The capture's named exit: the task view takes what was typed. */
  onHandoverTask?: (text: string, outcome?: HandoverOutcome) => void;
}

/**
 * The view's dates and times, formatted in one place (so the shared formatter of plan O2 replaces one block).
 */
function useTodayFormats(language: string) {
  return useMemo(() => {
    const time = new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" });
    const head = new Intl.DateTimeFormat(language, { weekday: "long", day: "numeric", month: "long" });
    const short = new Intl.DateTimeFormat(language, { day: "numeric", month: "short" });
    return {
      time: (ms: number) => time.format(new Date(ms)),
      headDate: (date: Date) => head.format(date),
      shortDate: (date: Date) => short.format(date),
    };
  }, [language]);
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
  const dayEvents = data.agenda.filter((i): i is Extract<typeof i, { kind: "event" }> => i.kind === "event");
  // M10 lists what is due on the day before what is late (maintainer 1.12.2026); the phone leads with what is late.
  const dayTasks = useMemo(() => {
    const tasks = data.agenda.filter((i): i is Extract<typeof i, { kind: "task" }> => i.kind === "task");
    return [...tasks.filter((i) => !i.overdue), ...tasks.filter((i) => i.overdue)];
  }, [data.agenda]);

  const [jumpOpen, setJumpOpen] = useState(false);
  const jumpRef = useRef<HTMLButtonElement>(null);
  const captureRef = useRef<HTMLTextAreaElement>(null);
  const dueRef = useRef<HTMLElement>(null);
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
    if (active && active !== document.body && !dueRef.current?.contains(active)) return;
    const boxes = dueRef.current?.querySelectorAll<HTMLElement>("[data-testid='today-task-toggle']") ?? [];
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

  /**
   * A task as M10 draws it: its box, its title (links open their note), and after the title the time it is due on
   * the shown day, or — late — the day it was due, in the warning tone. The date is changed from the line's menu.
   */
  const taskLine = (row: PlannerRow, overdue: boolean, index: number) => {
    const closed = !isOpenState(row.state);
    const caps = (at: { x: number; y: number }) => capsOf(row, at);
    const tag = !row.due
      ? undefined
      : row.due !== dayKey
        ? formats.shortDate(dateOfDayKey(row.due))
        : row.dueMinutes !== null && row.dueMinutes !== undefined
          ? minutesToHHMM(row.dueMinutes)
          : undefined;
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
        tagTone={overdue ? "warning" : "quiet"}
        done={closed}
        onActivate={() => openTask(row)}
        onMenu={(at) => setRowMenu({ at, caps: caps(at) })}
      />
    );
  };

  // ---------------------------------------------------------- edited notes
  const [fileMenu, setFileMenu] = useState<{ at: { x: number; y: number }; path: string } | null>(null);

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
  // An entry being edited in place asks before the tab goes (c5 review, round 2, S-3).
  useDiscardGuard(journalEditDirty(journalActions.editing), () => undefined, undefined, { path: TODAY_TAB_PATH });
  const [journalMenu, setJournalMenu] = useState<{ at: { x: number; y: number }; caps: JournalRowCaps } | null>(null);
  const loadImage = useMemo(() => (vaultAdapter ? (p: string) => loadImageBlob(vaultAdapter, p) : undefined), [vaultAdapter]);
  const journalLinks = useMemo(() => ({ ...titleLinks, onOpenTag: onOpenJournal }), [titleLinks, onOpenJournal]);

  const dailyName = data.dailyPath ? data.dailyPath.replace(/\.md$/i, "") : "";
  return (
    <div className="pv-today" data-testid="today-view" data-day={dayKey}>
      <div className="pv-today-head">
        <h2 className="pv-today-title">{t("mobile.tabToday")}</h2>
        <span className="pv-today-date" data-testid="today-date">{formats.headDate(date)}</span>
        <span className="pv-today-spacer" />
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
        {/* "+ Entry" (mockup M10): a journal entry for the shown day, written in the line under the day's journal —
            the one capture surface, embedded; the button puts the focus into its field, which opens the line. */}
        <Button variant="primary" size="sm" icon={<Plus size={ICON.ui} />} onClick={() => captureRef.current?.focus()} data-testid="today-new">
          {t("today.newEntry")}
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

      <div className="pv-today-scroll">
        <div className="pv-today-cols">
          <div className="pv-today-col" data-testid="today-col-day">
            <section className="pv-today-sec" data-testid="today-events">
              <SectionLabel
                end={onNewEvent ? (
                  <IconButton label={t("pim.newEvent")} onClick={() => onNewEvent(dayKey)} data-testid="today-new-event">
                    <Plus size={ICON.ui} />
                  </IconButton>
                ) : undefined}
              >
                {t("mobile.todayEvents")}
              </SectionLabel>
              {dayEvents.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-events-empty">{t("mobile.todayNoEvents")}</EmptyState>
              ) : (
                dayEvents.map((item) => {
                  const row = data.eventRows.get(item.event.uid);
                  return (
                    <DayLine
                      key={item.event.uid}
                      testId="today-event"
                      lead={item.event.allDay ? t("pim.allDay") : item.event.timeLabel}
                      bar={(row && data.calendarColors.get(`${row.accountId} ${row.calendarId}`)) || "var(--accent-color)"}
                      title={item.event.title}
                      tag={item.event.location || undefined}
                      onActivate={() => { if (row) onOpenEvent(dayKey, row); }}
                    />
                  );
                })
              )}
            </section>

            <section className="pv-today-sec" data-testid="today-due" ref={dueRef} tabIndex={-1} aria-label={t("mobile.todayDue")}>
              <SectionLabel>{t("mobile.todayDue")}</SectionLabel>
              {dayTasks.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-due-empty">{t("mobile.todayNoDue")}</EmptyState>
              ) : (
                dayTasks.map((item, index) => taskLine(item.task, item.overdue, index))
              )}
            </section>

            <section className="pv-today-sec" data-testid="today-edited-sec">
              <SectionLabel>{t("mobile.todayEdited")}</SectionLabel>
              {data.edited.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-edited-empty">{t("mobile.todayNothing")}</EmptyState>
              ) : (
                <DayNames
                  testId="today-edited-line"
                  items={data.edited.map((n) => ({
                    key: n.path,
                    label: n.title,
                    testId: "today-edited",
                    onOpen: () => onOpenPath(n.path, false),
                    onMenu: (at) => setFileMenu({ at, path: n.path }),
                  }))}
                />
              )}
            </section>
          </div>

          <div className="pv-today-col" data-testid="today-col-notes">
            <section className="pv-today-sec" data-testid="journal-day-section">
              <SectionLabel>{t("journal.sectionTitle")}</SectionLabel>
              {day.entries.length === 0 ? (
                <EmptyState className="pv-today-empty" testId="today-journal-empty">{t("journal.sideEmpty")}</EmptyState>
              ) : (
                <JournalDayList
                  dense
                  headless
                  days={[day]}
                  todayKey={diaryToday}
                  links={journalLinks}
                  loadImage={loadImage}
                  onToggleTask={journalActions.toggle}
                  onOpenNote={() => undefined}
                  onOpenEntry={showInNote}
                  onMenu={(target, entry, at) => setJournalMenu({ at, caps: journalActions.capsOf(target, entry) })}
                  editing={journalActions.editing}
                  renderEditor={(d, entry) => (
                    <JournalCaptureField
                      testId="journal-edit"
                      autoFocus
                      time={entry.time}
                      value={journalActions.editing?.text ?? ""}
                      onChange={(text) => journalActions.setEditing((draft) => (draft ? { ...draft, text } : draft))}
                      asTask={journalActions.editing?.asTask ?? false}
                      onAsTask={(asTask) => journalActions.setEditing((draft) => (draft ? { ...draft, asTask } : draft))}
                      onCancel={() => journalActions.setEditing(null)}
                      onSubmit={() => journalActions.saveEdit(d, entry)}
                      extras={<Button variant="ghost" size="sm" onClick={() => journalActions.setEditing(null)}>{t("common.cancel")}</Button>}
                    />
                  )}
                />
              )}
              {data.daily && (
                <JournalCaptureInline
                  dayKey={dayKey}
                  inputRef={captureRef}
                  onSaved={journal.refresh}
                  onHandoverTask={onHandoverTask}
                />
              )}
            </section>

            <section className="pv-today-sec" data-testid="today-daily-sec">
              <SectionLabel>{t("mobile.todayDailyCard")}</SectionLabel>
              <DayQuietLine
                testId="today-daily"
                text={dailyName}
                action={data.daily ? {
                  label: data.dailyExists ? t("mobile.open") : t("mobile.create"),
                  onClick: () => onOpenDaily(date),
                  testId: data.dailyExists ? "today-daily-open" : "today-daily-create",
                } : undefined}
              />
            </section>
          </div>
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
