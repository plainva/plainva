import { usePimTick } from "../hooks/usePimTick";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { AreaBoundary, consumePendingNew, consumeEventSeed, getPlatformServices, formatDate, formatTime, formatMinuteOfDay, useDateTimeFormat } from "@plainva/ui";
import { useTranslation } from "react-i18next";
import { ArrowRight, CalendarClock, CalendarDays, ChevronDown, FileText, ListTodo, PenLine, Trash2 } from "lucide-react";
import { doneTasksOnDay, dueTimeOf, errorText, noteDisplayName, setPendingSearchJump, TaskCheckButton, TaskDoneFold, taskDueMovedText, TaskTitle, toast, useDoneFold, useTodayKey, type DuePick, type PlannerRow, type TaskDueChange } from "@plainva/ui";
import { TaskDueSheet } from "../components/TaskDueSheet";
import { useCheckboxReminders } from "../hooks/useCheckboxReminders";
import { announceTaskDue, moveTaskDueOnPhone } from "../services/taskDueAction";
import { loadPhoneDueTasks, taskJumpTerm, tickPhoneDueTask, type PhoneDueTasks } from "../services/dueTasks";
import { buildDayStream, streamMoment, untimedTasks, DAILY_NOTE_ICON, dailyNoteExcerpt, DayStreamList, nextStreamChange, StreamClock, streamFold, useDayBoundaryMinutes, useStreamNow, type AgendaItem, type DayStreamItem, type DayStreamRowView } from "@plainva/ui";
import { buildDayAgenda, dateOfDayKey, DayLine, dayAgendaEvents, NO_DAY_DUE_TASKS, notesEditedOnDay, buildDayStrip, Button, Chip, dailyNotePathFor, DateJumpPicker, dayWindow, DocIcon, existingDailyNoteDays, atLocalMinutes, GroupCard, ICON, isOpenState, journalToday, RowList, Row, SectionLabel, useJournalDayKey, useWeekStartDay } from "@plainva/ui";
import { SheetGrip } from "../components/SheetGrip";
import { isoOf } from "../lib/dates";
import { listShownPimEvents } from "../services/pim/pimService";
import { getMobileSettings } from "../services/mobileSettings";
import { usePullToRefresh } from "../lib/usePullToRefresh";
import { useLinkTargetLookup } from "../lib/useLinkTargetLookup";
import { useLongPress } from "../lib/useLongPress";
import { RowActionSheet } from "../components/RowActionSheet";
import { SwipeRow } from "../components/SwipeRow";
import { useTaskRowActions } from "../components/useTaskRowActions";
import { openLink } from "../services/openLink";
import { confirmDeleteFile } from "../lib/deleteFile";
import type { MobileVault } from "../services/vaultService";
import { AppBar } from "../components/AppBar";
import { useEventEditor } from "../components/useEventEditor";
import type { PimEventRow } from "@plainva/core";
import { TodayJournalSection, type TodayJournal } from "../components/TodayJournalSection";
import { journalHeading } from "../services/journalService";
import { vaultOps } from "../services/vaultService";

const noop = () => undefined;
const DailyIcon = DAILY_NOTE_ICON;


/**
 * Today tab as a day view (R3.5; M3E mockup 6): the strip SELECTS a day
 * (today preselected, dots mark days with an existing daily note); below it
 * a daily-note card (template + folder line, open/create) and the notes
 * edited on that day (`listNotesModifiedBetween` — a pulled note counts by
 * its remote time, not the download; folder · time meta).
 *
 * S32 makes it an actual DAY rather than a file listing with a date on it:
 * the day's appointments and the tasks due on it sit between the daily note
 * and the edit log, in the one order both shells agree on (`buildDayAgenda`).
 * A day surface that omits where you have to be answers half the question.
 */
export function TodayScreen({
  onSearch,
  vault,
  bump = 0,
  onBack,
  onMenu,
  onOpenDate,
  onOpenTasks,
  onOpenJournal,
  onOpenNote,
}: {
  /** Absent when this surface is pushed — the root offers the search. */
  onSearch?: () => void;
  vault: MobileVault;
  bump?: number;
  onBack?: () => void;
  /** App settings in the leading slot of a root surface (N1.5). */
  onMenu?: () => void;
  onOpenDate: (iso: string) => void;
  /** Opens the tasks screen on its "Today" list (planner B1) — what is due and what is late, across both sources. */
  onOpenTasks?: () => void;
  /** Opens the journal screen — "all days" of the journal section (plan Journal, J5). */
  onOpenJournal?: () => void;
  onOpenNote: (path: string) => void;
}) {
  const { t, i18n: i18nInstance } = useTranslation();
  // The device's clock: the appointments' times below are made again when it changes (interface plan O2).
  const { hourCycle } = useDateTimeFormat();
  // Both directions (redesign § 3.6). It used to end at TOMORROW, which made
  // the surface a review tool: you could see what you had done and not what is
  // coming. Two weeks each way fits a month of context without an endless rail.
  // A day picked from the jump sheet outside these four weeks moves the strip
  // with it (issue 153): the strip then centres on that day, "Today" brings it back.
  const [stripCenter, setStripCenter] = useState<string | null>(null);
  const days = buildDayStrip(stripCenter ? dateOfDayKey(stripCenter) : journalToday(), 14, 14);
  // The DIARY day, not the calendar one (plan Journal-Erweiterungen, X1/X2):
  // this screen is where the daily note and the journal section live, and at
  // 01:30 with a 04:00 boundary they are still yesterday's. The calendar tab
  // and every due date keep asking the calendar.
  const todayIso = useJournalDayKey();
  // What is late is asked of the CALENDAR: a due date is a calendar date. On
  // the diary's today, the due section leads with it (`dueTasksForDay`).
  const calendarToday = useTodayKey();
  // A day picked stays; without one the screen follows the diary's day over midnight, as the desktop's Today does
  // (review of c5, round 1).
  const [pickedIso, setPickedIso] = useState<string | null>(null);
  const selectedIso = pickedIso ?? todayIso;
  const setSelectedIso = (key: string) => setPickedIso(key === todayIso ? null : key);
  const [jumpOpen, setJumpOpen] = useState(false);
  // Counts jumps, so the strip scrolls to the picked day after each one — a tap
  // on the strip itself does not move it under the finger.
  const [jumpCount, setJumpCount] = useState(0);
  const weekStart = useWeekStartDay();
  const jumpTo = (key: string) => {
    setJumpOpen(false);
    setSelectedIso(key);
    // Today puts the strip back where it starts; a day it already shows leaves
    // it; any other day becomes its centre.
    const shown = days.some((d) => isoOf(d) === key);
    setStripCenter(key === todayIso ? null : shown ? stripCenter : key);
    setJumpCount((n) => n + 1);
  };
  const loadDailyDays = useCallback(
    (dates: Date[]) => {
      const s = getMobileSettings();
      return existingDailyNoteDays(dates, { folder: s.dailyFolder, format: s.dailyFormat }, (p) => vault.files.exists(p));
    },
    [vault],
  );
  const [dailyExists, setDailyExists] = useState(false);
  const [dailyDays, setDailyDays] = useState<Set<string>>(new Set());
  const [edited, setEdited] = useState<Array<{ path: string; title: string; editedAt: number }>>([]);
  const [dayEventItems, setDayEventItems] = useState<Parameters<typeof buildDayAgenda>[1]>([]);
  // The tasks of the vault, both sources — loaded once per change, not per
  // selected day: a tap on the strip only chooses among them (`buildDayAgenda`).
  // Kept with the vault they were read in: after a switch the old vault's rows
  // are not offered for a tick in the new one while the fresh read runs.
  const [dueRead, setDueRead] = useState<{ vault: string; tasks: PhoneDueTasks } | null>(null);
  const dueTasks = dueRead && dueRead.vault === vault.vaultId ? dueRead.tasks : NO_DAY_DUE_TASKS;
  // A task's date on this screen is the way to change it (plan Befunde
  // 2026-10-06, W2), as in the tasks screen: the same sheet, the same write,
  // the same notice with Undo. The task then leaves the day it was listed under.
  const [dueTarget, setDueTarget] = useState<PlannerRow | null>(null);
  const checkboxReminders = useCheckboxReminders();
  const [dueTick, setDueTick] = useState(0);
  const moveDue = (changes: readonly TaskDueChange[], pick: DuePick | null) => {
    void moveTaskDueOnPhone(vault, taskDueKey, changes)
      .then((outcome) => {
        setDueTick((x) => x + 1);
        // An undo is confirmed by the row coming back; it needs no second notice.
        if (pick === null) return;
        announceTaskDue(
          outcome,
          { moved: taskDueMovedText(pick), skipped: (count) => t("tasks.dueSkipped", { count }), undo: t("common.undo") },
          (back) => moveDue(back, null),
        );
      })
      .catch((error) => toast.error(errorText(error)));
  };
  // The agenda carries only what a day surface DISPLAYS; opening an appointment
  // needs the whole row, so it is kept beside the list under the same key.
  const [eventRows, setEventRows] = useState<Map<string, PimEventRow>>(new Map());
  const [docIcons, setDocIcons] = useState<Map<string, { icon: string; color?: string }>>(new Map());
  const [sheet, setSheet] = useState<{ path: string; title: string; editedAt?: number } | null>(null);
  const rowPress = useLongPress<{ path: string; title: string; editedAt?: number }>((x) => setSheet(x));
  const settings = getMobileSettings();
  // Through the configured format, never hard ISO (Build-91 feedback, P4):
  // a vault set to `YY.MM.DD` had this card say "create" for a note that
  // existed — the tap went the right way and opened it.
  const dailySettings = { folder: settings.dailyFolder, format: settings.dailyFormat };
  const [selY, selM, selD] = selectedIso.split("-").map(Number);
  const dailyPath = dailyNotePathFor(new Date(selY, selM - 1, selD), dailySettings);
  // The same editor the calendar uses (N1.3) — an appointment opens the same
  // way from either surface, including the series question and the RSVPs.
  const editor = useEventEditor({ bump, onOpenNote });
  const taskDueKey = dueTasks.dueKey;
  const agenda = useMemo(
    () => buildDayAgenda(selectedIso, dayEventItems, dueTasks.rows, { today: calendarToday, diaryToday: todayIso }),
    [selectedIso, dayEventItems, dueTasks.rows, calendarToday, todayIso],
  );
  /** A database task's day moves through its date column; a checkbox's through its `📅`. */
  const canMoveDue = (row: PlannerRow) => (row.source === "database" ? taskDueKey !== null : row.line !== undefined);
  /** A task opens where it lives: a checkbox at its line, a database entry as its note. */
  const openTask = (row: PlannerRow) => {
    const term = taskJumpTerm(row);
    if (term) setPendingSearchJump({ path: row.path, term });
    onOpenNote(row.path);
  };
  const tick = (row: PlannerRow) => {
    void tickPhoneDueTask(vault, row)
      .then((result) => {
        setDueTick((x) => x + 1);
        if (result.spawnedDue) toast.info(t("tasks.repeatSpawned", { date: result.spawnedDue }));
        if (result.spawnFailed) toast.error(t("tasks.repeatFailed"));
      })
      // A database tick writes the note's completion property — the sentence a
      // property write gets, as on the task screen; a checkbox says its reason.
      .catch((e) => {
        if (row.source === "database") toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        else toast.error(t("writeFailed.checkbox", { reason: errorText(e) }));
      });
  };
  const reloadDue = useCallback(() => setDueTick((x) => x + 1), []);
  /**
   * What a task under Due can do (E1, 2026-10-24): the same as in the tasks tab
   * — one builder for both lists, so the hold opens the same sheet and the
   * swipe offers the same strip. This screen hands in its own tick, its own way
   * to open a task and its own date sheet.
   */
  const taskRows = useTaskRowActions({
    vault,
    taskDb: settings.taskDatabase.trim(),
    abilities: { databaseTickable: dueTasks.databaseTickable, databaseDue: taskDueKey !== null },
    reloadKey: `${bump}:${dueTick}`,
    open: openTask,
    toggle: tick,
    due: (row) => setDueTarget(row),
    onChanged: reloadDue,
  });
  // What was finished on the selected day (E5), folded under Due. On the
  // diary's today before the vault's day boundary, the calendar's today too —
  // as Due reaches up to it (`dueTasksForDay`).
  const doneOnDay = useMemo(
    () => doneTasksOnDay(dueTasks.rows, selectedIso, selectedIso === todayIso && calendarToday > selectedIso ? calendarToday : selectedIso),
    [dueTasks.rows, selectedIso, todayIso, calendarToday],
  );
  const [doneOpen, toggleDone] = useDoneFold();
  // What has no time (T1, "Ohne Uhrzeit"): every task the day lists that the stream does not — on today what is late
  // first, as the phone always led with it (`buildDayAgenda`'s order).
  const untimed = untimedTasks(selectedIso, agenda);

  // Links in a task's title open their note (E3), read from the note the task stands in.
  const titleLinks = useMemo(() => ({
    onOpenNote: (target: string, _newTab: boolean, kind?: "wiki" | "markdown", fromPath?: string) => {
      void openLink({ text: target, kind: kind ?? "wiki", sourcePath: fromPath }, { vault, onOpenNote }).catch(() => undefined);
    },
    onOpenUrl: (url: string) => { void getPlatformServices().openExternal(url).catch(() => undefined); },
  }), [vault, onOpenNote]);
  // A link to a note that does not exist yet reads as unresolved, as in the editor.
  const linkLookup = useLinkTargetLookup(vault, bump);
  /** One task row of Due — open, late or (in the fold) finished. */
  const taskRow = (row: PlannerRow, overdue: boolean, keyPrefix = "") => {
    const closed = !isOpenState(row.state);
    const [dy, dm, dd] = (row.due ?? selectedIso).split("-").map(Number);
    const move = canMoveDue(row) ? () => setDueTarget(row) : undefined;
    const acts = taskRows.capsOf(row);
    return (
      <SwipeRow actions={taskRows.swipeActions(acts)} key={keyPrefix + row.id}>
        <Row
          // The box ticks the task where it is stored (the task
          // screen's write); the row opens it.
          icon={<TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row)} disabled={row.source === "database" && !dueTasks.databaseTickable} testId="today-task-toggle" />}
          onClick={() => {
            if (taskRows.rowPress.clicked()) openTask(row);
          }}
          onPointerDown={(e: ReactPointerEvent) => taskRows.startRowPress(e, () => taskRows.setTaskSheet(acts))}
          onPointerUp={taskRows.rowPress.clear}
          onPointerLeave={taskRows.rowPress.clear}
          onPointerCancel={taskRows.rowPress.clear}
          // The date is a control of its own (W2): a tap on it opens
          // the date sheet, a tap beside it still opens the task.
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
                  icon={move ? <CalendarClock size={ICON.meta} /> : undefined}
                  className="m-today-duechip"
                  testId="today-task-due"
                  onClick={move}
                >
                  {/* Its own day: late, or — before the day boundary — the calendar's today. */}
                  {row.due !== selectedIso || row.dueMinutes === null
                    ? t("pim.dueOn", { date: longDate.format(new Date(dy, dm - 1, dd)) })
                    : t("pim.dueAt", { defaultValue: "fällig {{time}}", time: formatMinuteOfDay(row.dueMinutes, { language: i18nInstance.language }) })}
                </Chip>
              )}
              {/* A checkbox says which note it lives in, as in the planner. */}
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
      </SwipeRow>
    );
  };
  /**
   * A task without a time, as mockup T1 and the desktop draw it (`DayLine`, one line from `packages/ui` in both shells):
   * its box, its title, and when it is late the day it was due since — a control of its own that opens the date sheet.
   * A task due on the day shows no date; its date sheet is in its sheet (hold) and its swipe, as every task's. The
   * note a checkbox stands in is not named on the line any more, as on the desktop; a tap opens the task in it.
   */
  const untimedRow = (row: PlannerRow, overdue: boolean) => {
    const closed = !isOpenState(row.state);
    const acts = taskRows.capsOf(row);
    const late = row.due !== null && row.due !== undefined && row.due !== selectedIso;
    const move = canMoveDue(row) ? () => setDueTarget(row) : undefined;
    return (
      <SwipeRow actions={taskRows.swipeActions(acts)} key={row.id}>
        <DayLine
          testId="today-task-row"
          data-source={row.source}
          data-state={row.state}
          data-overdue={overdue ? "true" : undefined}
          leadKind="control"
          lead={<TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row)} disabled={row.source === "database" && !dueTasks.databaseTickable} testId="today-task-toggle" />}
          title={row.source === "database" ? noteDisplayName(row.title) : <TaskTitle text={row.title} notePath={row.path} links={titleLinks} linkLookup={linkLookup} />}
          tag={late ? t("today.overdueSince", { date: shortDate.format(dateOfDayKey(row.due!)) }) : undefined}
          tagTone={overdue ? "warning" : "quiet"}
          onTag={late ? move : undefined}
          tagTestId="today-task-due"
          tagClassName="m-today-overdue"
          done={closed}
          onActivate={() => {
            if (taskRows.rowPress.clicked()) openTask(row);
          }}
          // The hold's twin for a mouse, the menu key and a screen reader's long press: the same sheet.
          onMenu={() => taskRows.setTaskSheet(acts)}
          onPointerDown={(e: ReactPointerEvent) => taskRows.startRowPress(e, () => taskRows.setTaskSheet(acts))}
          onPointerUp={taskRows.rowPress.clear}
          onPointerLeave={taskRows.rowPress.clear}
          onPointerCancel={taskRows.rowPress.clear}
        />
      </SwipeRow>
    );
  };
  /** A task at a time as a line of the stream: its box in the node, the same swipe, hold and sheet as under Due. */
  const streamTaskRow = (row: PlannerRow): Omit<DayStreamRowView, "spoken"> => {
    const closed = !isOpenState(row.state);
    const acts = taskRows.capsOf(row);
    return {
      node: <TaskCheckButton state={row.state} label={closed ? t("tasks.open") : t("tasks.done")} onToggle={() => tick(row)} disabled={row.source === "database" && !dueTasks.databaseTickable} testId="today-task-toggle" />,
      nodeIsControl: true,
      title: row.source === "database" ? noteDisplayName(row.title) : <TaskTitle text={row.title} notePath={row.path} links={titleLinks} linkLookup={linkLookup} />,
      // The date stays a control of its own, as under "No set time" and on main (W2): a tap on it opens the date sheet.
      sub: (
        <span className="m-today-tasksub">
          {t("today.kindTask")}
          {row.due && (
            <Chip
              size="sm"
              icon={canMoveDue(row) ? <CalendarClock size={ICON.meta} /> : undefined}
              className="m-today-duechip"
              testId="today-task-due"
              onClick={canMoveDue(row) ? () => setDueTarget(row) : undefined}
            >
              {t("pim.dueAt", { time: formatMinuteOfDay(row.dueMinutes ?? 0, { language: i18nInstance.language }) })}
            </Chip>
          )}
        </span>
      ),
      done: closed,
      onActivate: () => { if (taskRows.rowPress.clicked()) openTask(row); },
      onMenu: () => taskRows.setTaskSheet(acts),
      testId: "today-task-row",
      data: { "data-source": row.source, "data-state": row.state },
      wrap: (element) => <SwipeRow actions={taskRows.swipeActions(acts)}>{element}</SwipeRow>,
      bodyProps: {
        onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => taskRows.startRowPress(e, () => taskRows.setTaskSheet(acts)),
        onPointerUp: taskRows.rowPress.clear,
        onPointerLeave: taskRows.rowPress.clear,
        onPointerCancel: taskRows.rowPress.clear,
      },
    };
  };
  /**
   * Where a new appointment starts when it is created from a day rather than
   * from a tapped slot: 09:00 on the SELECTED day, not "now" — on any day but
   * today, "now" would land the event on the wrong date entirely.
   */
  const newEventStart = () => atLocalMinutes(selectedIso, 9 * 60);
  // "New term" from the FAB or the palette (Design-Runde E4): the shell opened
  // this tab and parked the request; the editor opens for the selected day —
  // once it knows the writable calendars, or it would find none (E28).
  useEffect(() => consumePendingNew("event", () => editor.openCreate(atLocalMinutes(selectedIso, 9 * 60)), editor.ready), [editor, selectedIso]);
  // An appointment the assistant drafted and the user opened (AI harness P5-6): the same sheet, with its fields filled
  // in. It waits while a sheet or a preview is open — that one reads its fields once — and opens when it is gone.
  useEffect(() => consumeEventSeed((parked) => editor.openCreateWith(parked), editor.ready && editor.idle), [editor]);
  const ptrRef = useRef<HTMLDivElement>(null);
  const ptrIndicator = usePullToRefresh(ptrRef);

  const stripRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Land on today (the strip starts four weeks back). Runs before paint so the
    // strip is already centered when the enter animation plays — a post-paint
    // scroll fought the animation and read as a bounce (maintainer).
    stripRef.current
      ?.querySelector(".is-selected")
      ?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [jumpCount]);

  // The strip's dots: the expected path per day, asked of the disk — the
  // same rule as the desktop calendar (P4). A folder listing compared raw
  // file names against ISO keys and never lit under a dotted format.
  useEffect(() => {
    let stale = false;
    void existingDailyNoteDays(days, dailySettings, (p) => vault.files.exists(p))
      .then((set) => {
        if (!stale) setDailyDays(set);
      })
      .catch(() => {
        if (!stale) setDailyDays(new Set());
      });
    return () => {
      stale = true;
    };
    // `days` is rebuilt every render around the same today; the settings decide.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault, settings.dailyFolder, settings.dailyFormat, bump, stripCenter]);

  useEffect(() => {
    let stale = false;
    // Custom note icons (desktop tree parity) — same source as Home/folders.
    void vault.queryService
      ?.getDocumentIcons()
      .then((m) => {
        if (!stale) setDocIcons(m);
      })
      .catch(() => {});
    void vault.files.exists(dailyPath).then((yes) => {
      if (!stale) setDailyExists(yes);
    });
    const { start, end } = dayWindow(selectedIso);
    if (vault.queryService) {
      void vault.queryService.listNotesModifiedBetween(start, end).then((rows) => {
        if (!stale) setEdited(notesEditedOnDay(rows, dailyPath));
      });
    }
    return () => {
      stale = true;
    };
  }, [vault, selectedIso, dailyPath, bump]);

  // The first words of the daily note (T1): read after the screen stands, never before it; a note that cannot be read
  // here (a locked encrypted workspace) shows nothing.
  const [excerptRead, setExcerptRead] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!dailyExists) return;
    let stale = false;
    void vaultOps.read(vault, dailyPath)
      .then((text) => { if (!stale) setExcerptRead({ path: dailyPath, text: dailyNoteExcerpt(text, journalHeading()) }); })
      .catch(() => { if (!stale) setExcerptRead(null); });
    return () => { stale = true; };
  }, [vault, dailyPath, dailyExists, bump]);
  const excerpt = dailyExists && excerptRead && excerptRead.path === dailyPath ? excerptRead.text : null;

  // A sync or a write on its way changes the day's appointments, as on the
  // desktop (issue 119): the phone's runtime sends `m-pim-changed` for both.
  const pimTick = usePimTick();

  // The day's appointments. Best-effort: a vault without a calendar account
  // simply contributes nothing, and it may not keep the daily note from
  // rendering.
  useEffect(() => {
    let stale = false;
    void (async () => {
      const { start, end } = dayWindow(selectedIso);
      const rows = await listShownPimEvents(start, end).catch(() => []);
      // The rows the day lists, read as the desktop's Today view reads them (plan C5); times through the one formatter.
      const { events, rowByUid } = dayAgendaEvents(rows, (ms) => formatTime(new Date(ms), { language: i18nInstance.language }));

      if (!stale) {
        setDayEventItems(events);
        setEventRows(rowByUid);
      }
    })();
    return () => {
      stale = true;
    };
  }, [selectedIso, bump, pimTick, i18nInstance.language, hourCycle]);

  // What is due: both sources — the task database and the checkboxes in notes
  // — the way the planner's Today list reads them (TestFlight, build 136: a
  // checkbox due today was on the planner and missing here). No filtering
  // here: `buildDayAgenda` is the one place that decides what a day shows
  // (due on this day, on today what is late, unfinished).
  useEffect(() => {
    let stale = false;
    void loadPhoneDueTasks(vault)
      .catch(() => NO_DAY_DUE_TASKS)
      .then((tasks) => {
        if (!stale) setDueRead({ vault: vault.vaultId, tasks });
      });
    return () => {
      stale = true;
    };
  }, [vault, bump, dueTick]);

  const weekday = { format: (at: Date | number) => formatDate(at, "weekday", { language: i18nInstance.language }) };
  // The day a late task was due, as the desktop says it ("since Dec 5").
  const shortDate = { format: (at: Date) => formatDate(at, "dayMonth", { language: i18nInstance.language }) };
  const longDate = { format: (at: Date | number) => formatDate(at, "long", { language: i18nInstance.language }) };
  const timeOf = { format: (at: Date | number) => formatTime(at, { language: i18nInstance.language }) };
  const [sy, sm, sd] = selectedIso.split("-").map(Number);
  const selectedDate = new Date(sy, sm - 1, sd);
  /* The bar says WHICH day is selected (N5.1): the strip shows the choice as a
     highlight, and a highlight cannot say "Sonntag, 2. August". */
  const barDate = formatDate(selectedDate, "weekdayDayMonthLong", { language: i18nInstance.language });

  const folderOf = (path: string) => {
    const dir = path.split("/").slice(0, -1).join("/");
    return dir || t("mobile.vaultRoot");
  };

  return (
    <div className="m-page m-page--today" data-day={selectedIso} data-testid="today-screen" ref={ptrRef}>
      <AppBar
        large={!onBack}
        onBack={onBack}
        onMenu={onMenu}
        onSearch={onSearch}
        // The date under the title opens the jump sheet the journal and the
        // calendar have (issue 153): the strip only reaches two weeks either way.
        subtitle={
          <button
            aria-haspopup="dialog"
            aria-label={`${barDate} — ${t("journal.jumpToDay")}`}
            className="m-appbar-subbtn"
            data-testid="today-jump"
            onClick={() => setJumpOpen(true)}
            type="button"
          >
            {barDate}
            <ChevronDown aria-hidden="true" size={ICON.meta} />
          </button>
        }
        title={t("mobile.tabToday")}
      />
      {jumpOpen && (
        <div className="m-sheet-backdrop" onClick={() => setJumpOpen(false)}>
          <div className="pv-sheet m-sheet" data-testid="today-jump-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setJumpOpen(false)} />
            <p className="m-sheet-title">{t("journal.jumpToDay")}</p>
            <DateJumpPicker
              value={selectedIso}
              weekStart={weekStart}
              loadMarkedDays={loadDailyDays}
              marksRevision={bump}
              onPick={jumpTo}
              // As in the calendar's sheet: a tap marks the day, then "Go to
              // date" shows it here or the second button opens its daily note.
              onOpenDailyNote={(key) => {
                setJumpOpen(false);
                onOpenDate(key);
              }}
              onToday={() => jumpTo(todayIso)}
              onClose={() => setJumpOpen(false)}
              size="sheet"
              testId="today-jump-grid"
            />
          </div>
        </div>
      )}
      {ptrIndicator}
      <div className="m-datestrip" ref={stripRef}>
        {days.map((d) => {
          const iso = isoOf(d);
          const cls =
            `m-datestrip-day${iso === selectedIso ? " is-selected" : ""}` +
            (iso === todayIso ? " is-today" : "");
          return (
            <button aria-pressed={iso === selectedIso} className={cls} key={iso} onClick={() => setSelectedIso(iso)}>
              <span className="m-datestrip-wd">{weekday.format(d)}</span>
              <span className="m-datestrip-num">{d.getDate()}</span>
              {dailyDays.has(iso) ? <span className="m-datestrip-dot" /> : <span className="m-datestrip-dot is-off" />}
            </button>
          );
        })}
      </div>

      {/* T1 (plan "Heute als Tagesstrom", chosen 2026-12-07): the daily note on top, then the day as one stream, then
          what has no time, what was edited, and the way to all days. The journal reads the day's entries and owns
          what writing them needs; the stream draws them among the appointments and tasks. */}
      <TodayJournalSection bump={bump} dayKey={selectedIso} onOpenJournal={onOpenJournal ?? noop} onOpenNote={onOpenNote} onOpenTasks={onOpenTasks} vault={vault}>
        {(journal) => (
          <>
            <section className="pv-dailycard m-today-daily" data-testid="today-daily-sec">
              <div className="pv-dailycard-head">
                <DailyIcon aria-hidden="true" size={ICON.ui} />
                <span data-testid="today-daily">{t("mobile.todayDailyCard")}</span>
                <Button data-testid={dailyExists ? "today-daily-open" : "today-daily-create"} size="sm" variant="ghost" onClick={() => onOpenDate(selectedIso)}>
                  {dailyExists ? t("mobile.open") : t("mobile.create")}
                </Button>
              </div>
              <p className="pv-dailycard-excerpt" data-testid="today-daily-excerpt">
                {!dailyExists ? t("today.dailyMissing") : excerpt === "" ? t("today.dailyEmpty") : excerpt ?? ""}
              </p>
              {/* Where a new one comes from, as the old card said it (plan, "Bestand gegen neu"). */}
              {!dailyExists && (
                <p className="m-hint" data-testid="today-daily-source">
                  {settings.dailyTemplate
                    ? `${t("mobile.todayFromTemplate", { name: settings.dailyTemplate.replace(/\.md$/, "") })} · ${t("mobile.todayInFolder", { folder: settings.dailyFolder })}`
                    : t("mobile.todayInFolder", { folder: settings.dailyFolder })}
                </p>
              )}
            </section>

            <SectionLabel>{t("today.dayStream")}</SectionLabel>
            <GroupCard className="m-today-stream">
              <PhoneDayStream
                agenda={agenda}
                dayKey={selectedIso}
                journal={journal}
                eventRow={(item) => ({
                  node: <CalendarDays size={ICON.meta} />,
                  title: item.event.title,
                  sub: [item.event.endMs !== undefined && !item.event.allDay && item.event.endMs > item.event.startMs ? t("today.eventUntil", { time: timeOf.format(new Date(item.event.endMs)) }) : null, item.event.location || null].filter(Boolean).join(" · ") || undefined,
                  onActivate: () => {
                    const row = eventRows.get(item.event.uid);
                    if (row) void editor.openEvent(row);
                  },
                  testId: "pim-event",
                })}
                taskRow={(row) => streamTaskRow(row)}
                empty={
                  <div className="m-today-empty">
                    <p className="m-hint">{t("today.streamEmpty")}</p>
                  </div>
                }
              />
              {/* On a day without an appointment "New event" stands under the stream, as it stood in the empty
                  appointments section on main (review of the day stream, round 1, rule 6). */}
              {!agenda.some((i) => i.kind === "event") && editor.writableCount > 0 && (
                <Button className="pv-daystream-after" data-testid="today-new-event" onClick={() => editor.openCreate(newEventStart())} variant="tonal">
                  {t("pim.newEvent")}
                </Button>
              )}
            </GroupCard>
          </>
        )}
      </TodayJournalSection>

      <SectionLabel end={untimed.length > 0 ? untimed.length : undefined}>{t("today.noTime")}</SectionLabel>
      {/* This card answers for the SELECTED day, from both sources, and on today with what is late; the planner's
          lists go further (upcoming, inbox, done). A row, because it leads somewhere. */}
      {onOpenTasks && (
        <GroupCard>
          <RowList>
            <Row data-testid="today-open-planner" icon={<ListTodo size={ICON.head} />} title={t("tasks.plannerOpenToday")} onClick={onOpenTasks} />
          </RowList>
        </GroupCard>
      )}
      {untimed.length === 0 && doneOnDay.length === 0 && (
        <GroupCard className="m-daycard-empty">
          <p className="m-hint">{t("mobile.todayNoDue")}</p>
        </GroupCard>
      )}
      {untimed.length > 0 && (
        <GroupCard className="m-today-stream">
          <div className="m-today-untimed" data-testid="today-untimed">
            {untimed.map((item) => untimedRow(item.task, item.overdue))}
          </div>
        </GroupCard>
      )}
      {doneOnDay.length > 0 && (
        <GroupCard>
          <RowList>
            {/* What was finished on the day (E5): closed until opened, and the device remembers which. A tick in the
                fold takes the task back up. */}
            {doneOnDay.length > 0 && <TaskDoneFold count={doneOnDay.length} open={doneOpen} onToggle={toggleDone} />}
            {doneOpen && doneOnDay.map((row) => taskRow(row, false, "done:"))}
          </RowList>
        </GroupCard>
      )}

      {/* No counter here: a log whose length says nothing. The notes as chips (T1); a hold opens their sheet. */}
      <SectionLabel>{t("mobile.todayEdited")}</SectionLabel>
      {edited.length === 0 ? (
        <GroupCard className="m-daycard-empty">
          <p className="m-hint">{t("mobile.todayNothing")}</p>
        </GroupCard>
      ) : (
        <div className="pv-chips m-today-edited" data-testid="today-edited-line">
          {edited.map((n) => {
            const icon = docIcons.get(n.path);
            return (
              <Chip
                key={n.path}
                icon={icon ? <DocIcon color={icon.color} icon={icon.icon} size={ICON.meta} /> : <FileText size={ICON.meta} />}
                onClick={() => { if (rowPress.clicked()) onOpenNote(n.path); }}
                onPointerCancel={rowPress.clear}
                onPointerDown={() => rowPress.start(n)}
                onPointerLeave={rowPress.clear}
                onPointerUp={rowPress.clear}
                // The hold's twin for a mouse, the menu key and a screen reader's long press (as Home's bookmarks).
                onContextMenu={(e) => { e.preventDefault(); setSheet(n); }}
                actionsHint={t("common.moreActions")}
                size="sm"
                testId="today-edited"
                // What the old row said under the name — the folder and the time of the edit — as the chip's tip.
                tip={`${folderOf(n.path)} · ${timeOf.format(new Date(n.editedAt))}`}
              >
                {n.title}
              </Chip>
            );
          })}
        </div>
      )}
      {onOpenJournal && (
        <Button className="pv-journal-all" data-testid="journal-section-all" size="sm" variant="ghost" onClick={onOpenJournal}>
          {t("today.journalAllDays")}
          <ArrowRight size={ICON.meta} />
        </Button>
      )}
      {dueTarget && (
        <AreaBoundary area="sheet:taskDue" size="dialog" exit={{ label: t("common.close"), onExit: () => setDueTarget(null) }}>
        <TaskDueSheet
          value={dueTarget.due}
          time={dueTimeOf(dueTarget.dueMinutes)}
          checkboxReminders={dueTarget.source === "note" ? checkboxReminders : undefined}
          onClose={() => setDueTarget(null)}
          onPick={(pick) => {
            const target = dueTarget;
            setDueTarget(null);
            if (pick.day === target.due && pick.time === dueTimeOf(target.dueMinutes)) return;
            // Each source the way it stores its day: the date column of a
            // database entry, the `📅` of a checkbox line with its time after
            // it (`applyTaskDueChanges`; plan Rückmeldungen 2026-11-05, E3).
            if (target.source === "database") moveDue([{ source: "database", path: target.path, day: pick.day, time: pick.time }], pick);
            else if (target.line) moveDue([{ source: "note", path: target.path, task: target.line, day: pick.day, time: pick.time }], pick);
          }}
        />
        </AreaBoundary>
      )}
      {sheet && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setSheet(null) }}>
        <RowActionSheet
          title={sheet.title}
          // Where the note lives and when it was edited — what its row said on main, the chip only names it (review of
          // the day stream, round 1, rule 7).
          detail={sheet.editedAt !== undefined ? (
            <>
              <p className="m-sheet-title">{sheet.title}</p>
              <p className="m-hint" data-testid="today-edited-where">{`${folderOf(sheet.path)} · ${timeOf.format(new Date(sheet.editedAt))}`}</p>
            </>
          ) : undefined}
          onClose={() => setSheet(null)}
          actions={[
            { icon: <FileText size={ICON.head} />, label: t("mobile.sheetOpen"), onClick: () => { const s = sheet; setSheet(null); onOpenNote(s.path); } },
            { icon: <Trash2 size={ICON.head} />, label: t("common.delete"), danger: true, onClick: () => { const s = sheet; setSheet(null); void confirmDeleteFile(vault, s.path, s.title, t); } },
          ]}
        />
        </AreaBoundary>
      )}

      {taskRows.element}
      {editor.element}
    </div>
  );
}

/**
 * "The day" on the phone (T1): the shared stream (`buildDayStream`, `DayStreamList`) with the journal's entries in it.
 * The place of now moves only when a line changes side (`useStreamNow`); tapping there opens the capture sheet for the
 * shown day — on another day the same line stands under the last one.
 */
function PhoneDayStream({ agenda, dayKey, journal, eventRow, taskRow, empty }: {
  agenda: readonly AgendaItem[];
  dayKey: string;
  journal: TodayJournal;
  eventRow: (item: Extract<DayStreamItem, { kind: "event" }>) => Omit<DayStreamRowView, "spoken">;
  taskRow: (row: PlannerRow) => Omit<DayStreamRowView, "spoken">;
  empty: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const boundary = useDayBoundaryMinutes();
  const [nextChange, setNextChange] = useState<number | null>(null);
  // The timer only says when to read again; the stream is built with the moment it is built at (as on the desktop).
  const tick = useStreamNow(dayKey, nextChange);
  const stream = useMemo(
    () => buildDayStream({ dayKey, agenda, journal: journal.day.entries, now: streamMoment(tick), boundaryMinutes: boundary }),
    [dayKey, agenda, journal.day.entries, tick, boundary],
  );
  const now = tick;
  useEffect(() => setNextChange(nextStreamChange(stream)), [stream]);
  const [foldOpen, setFoldOpen] = useState(false);
  useEffect(() => setFoldOpen(false), [dayKey]);
  const fold = streamFold(stream);
  const timeOf = (item: DayStreamItem): string => {
    if (item.minute === null) return t("pim.allDay");
    if (item.kind === "event") return item.event.timeLabel || formatTime(new Date(item.event.startMs), { language });
    if (item.kind === "task") return formatMinuteOfDay(item.task.dueMinutes ?? 0, { language });
    return formatMinuteOfDay(Math.floor(item.entry.seconds / 60), { language });
  };
  const spoken = (item: DayStreamItem, title: string) => {
    const kind = t(item.kind === "event" ? "today.kindEvent" : item.kind === "task" ? "today.kindTask" : "today.kindJournal");
    const state = item.phase === "past" ? `, ${t("today.a11yPast")}` : item.phase === "running" ? `, ${t("today.a11yRunning")}` : "";
    return `${t("today.a11yRow", { time: timeOf(item), kind, title })}${state}`;
  };
  const row = (item: DayStreamItem): DayStreamRowView => {
    if (item.kind === "event") return { ...eventRow(item), spoken: spoken(item, item.event.title) };
    if (item.kind === "task") return { ...taskRow(item.task), spoken: spoken(item, noteDisplayName(item.task.title)) };
    return journal.row(item.entry, spoken(item, item.entry.text.split("\n")[0]));
  };
  const write = (
    <button className="pv-daystream-write" data-testid="today-capture-open" onClick={journal.openCapture} type="button">
      <PenLine aria-hidden="true" size={ICON.meta} />
      {t("journal.capturePlaceholder")}
    </button>
  );
  return (
    <DayStreamList
      compact
      empty={empty}
      fold={fold.hidden > 0 ? { ...fold, open: foldOpen, onToggle: () => setFoldOpen((o) => !o), showLabel: t("today.earlierShow", { count: fold.hidden }), hideLabel: t("today.earlierHide") } : undefined}
      label={t("today.dayStream")}
      row={row}
      stream={stream}
      testId="today-stream"
      timeOf={timeOf}
      write={{ slot: write, clock: <StreamClock format={(d) => formatTime(d, { language })} />, spoken: t("today.nowLabel", { time: formatTime(now, { language }) }) }}
    />
  );
}
