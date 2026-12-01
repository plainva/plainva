import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { refusalReason, reportingTo, unconfirmedEndpointOf } from "@plainva/ui";
import { newWriteAction, withWriteAttempt } from "../../services/pim/remotePimTarget";
import { useTranslation } from "react-i18next";
import { openExternalUrl as openUrl } from "../../services/openExternal";
import { CalendarRange, ChevronLeft, Diamond, ChevronRight, Link2, ListChecks, MapPin, Plus, RefreshCw, Repeat, Users } from "lucide-react";
import { buildInviteIcs } from "@plainva/ui/mail";
import { utf8ToBase64 } from "@plainva/ui/mail";
import { listMailAccounts, pickDefaultMailAccount } from "@plainva/ui/mail";
import { loadDefaultMailAccount } from "../../services/mail/defaultMailAccount";
import { createChange, errorText, eventWriteRefusalText, formCreateTries, etagStamp, formatClockTime, formatMinuteRange, seriesDeleteSubject, applyEventChanges, chunkWeeks, describeEventChanges, buildContiguousDays, buildMonthCells, buildWeekCells, Button, createCalendarEvent, isPendingEventUid, pendingEventRow, pendingEventWrites, showWrittenEvents, useShownEvents, writeEventOptimistically, DateJumpPicker, DateJumpPopover, DateJumpTrigger, draftToRow, dayRangeLabel, isoWeekLabel, isoWeeksForCells, useShowWeekNumbers, weekNumbersShown, WeekNumbersToggle, layoutSpanningEvents, EmptyState, ICON, IconButton, markdownToHtml, minutesToHHMM, Segmented, startOfMonth, toast, useWeekStartDay, writeNoteProperty, loadBaseOverlay, overlayCandidates, overlayKey, type OverlayCandidate, type OverlayEntry, logDiagnostic } from "@plainva/ui";
import { expandEventDraft, PimConflictError, newPimCreateUid, parseRRule, uniqueBlockRefs, type PimAccountRow, type PimEventRow, type PimCalendar, type PimEventCreate, type PimEventDraft, type PimSyncProblem } from "@plainva/core";
import {
  blockLinkKey,
  deleteEventWithBlockers,
  describeNewStart,
  detachBlockerAndUpdate,
  mayChangeEvent,
  movedInTime,
  recordBlockers,
  resolveBlockers,
  sourceDraftFromBlockerEdit,
  sourceOfBlocker,
  undoDraftFor,
  updateEventWithBlockers,
  type BlockFollowDeps,
  type BlockFollowReport,
  type ResolvedBlocker,
} from "@plainva/ui";
import { CalendarSyncNotice, syncProblemsFor, type EventChange, CALENDAR_COLORS_EVENT, calendarColor, type CalendarColorOverrides } from "@plainva/ui";
import { mailboxesSwitchedOn } from "@plainva/ui";
import { loadCloudAccounts } from "../../services/cloudAccounts";
import { loadCalendarColors } from "../../services/pim/calendarColors";
import { useVault, defaultCalendarKey } from "../../contexts/VaultContext";
import { vaultLabel } from "../../services/vaultNames";
import { getSettingsStore } from "../../services/settingsStore";
import { listExistingDailyNotes } from "../../services/dailyNotes";
import { useDailyNoteAction } from "../../hooks/useDailyNoteAction";
import { loadCalendarOverlays, saveCalendarOverlays } from "../../services/pim/calendarOverlays";
import { compareDueTasks, loadTaskOverlay, type DueTask } from "../../services/pim/taskOverlay";
import { tickNoteTask, toggleTaskDone } from "../../services/taskCompletion";
import type { TaskCompletionModel } from "../../services/taskDatabase";
import { usePageWheel } from "./pageWheel";
import { addLocalDays, localDayEnd, calendarDay, consumePendingNew, checkboxJumpTerm, setPendingSearchJump, TaskStateIcon, CALENDAR_GOTO_EVENT, consumeEventSeed, consumePendingCalendarDay, consumePendingCalendarEvent, eventFormFromSeed, takePendingNewEventDay, CALENDAR_REQUEST_TTL_MS, type CalendarEventRef } from "@plainva/ui";
import { isAuthorizationFailure, runCalendarBlocks } from "../../services/pim/blockCalendars";
import { eventColorVars, eventStateClass, eventStateLabelKey, eventVisualState } from "@plainva/ui";
import { applyIndexChanges } from "../../services/fileActions";
import { appConfirm } from "../../services/appDialogs";
import { activeDocument } from "../../services/activeDocument";
import { CALENDAR_TAB_PATH } from "../graph/virtualPaths";
import {
  bucketEventsByDay,
  emptyEventForm,
  eventDisplayTitle,
  eventFormFromEvent,
  eventFormToDraft,
  eventDayKeys,
  formatTimeRange,
  buildBlockDraft,
  buildEditCalendarOptions,
  linkCalendarBlocks,
  type EventFormValues,
} from "../../services/pim/calendarModel";
import { openMeetingNoteInVault } from "../../services/pim/meetingNoteOpen";
import { BasePeekModal } from "../BasePeekModal";
import { EventEditModal } from "./EventEditModal";
import { EventContextMenu } from "./EventContextMenu";
import { EventPeek } from "./EventPeek";
import { BlockCalendarsModal } from "./BlockCalendarsModal";
import { BlockerChangeModal, DeleteWithBlockersModal } from "./BlockerModals";
import { SeriesScopeModal } from "./SeriesScopeModal";
import { DayTimeGrid } from "./DayTimeGrid";
import { QuickCreatePopover, type QuickCreateValues } from "./QuickCreatePopover";

/**
 * Calendar tab (PIM stage 2c, virtual path plainva://calendar): a month grid
 * over the CACHED events of every connected account plus a day pane listing
 * the selected day. Strictly read-only in this stage — the one write action is
 * "Termin → Meeting-Notiz", which creates a NORMAL vault note anchored to the
 * event (see services/pim/meetingNote.ts). Data refresh rides the pim window
 * events; the manual refresh button triggers a worker cycle.
 */

/** One month-grid bar lane: the bar itself plus the gap under it. */
const MONTH_BAR_H = 18;

interface CalendarViewProps {
  onOpenPath: (path: string, newTab?: boolean) => void;
  /** Whether this pane is the focused one — only then does the calendar publish
   * its status-bar info line (so a background split pane never clobbers it). */
  isActivePane?: boolean;
}

type CalRow = PimCalendar & { accountId: string; selected: boolean };

type CalTask = DueTask;

const SHOW_TASKS_KEY = "plainva-calendar-show-tasks";
const VIEW_MODE_KEY = "plainva-calendar-view";

type CalViewMode = "day" | "3day" | "week" | "month" | "agenda";
const ALL_VIEW_MODES: CalViewMode[] = ["day", "3day", "week", "month", "agenda"];
const AGENDA_DAYS = 60;

/* draftToRow / sameEventRef live in @plainva/ui since S24 — both shells write
 * events the same way, so the optimistic row is the same row. */

/** The month's week numbers, one per row in the grid's first column (wish 2026-10-19). */
function MonthWeekColumn({ weeks }: { weeks: number[] }) {
  return (
    <>
      {weeks.map((weekNo, row) => (
        <div
          key={`week-${row}`}
          data-testid="calendar-week-number"
          style={{ gridRow: row + 1, gridColumn: 1, textAlign: "end", padding: "var(--space-1) var(--space-1) 0 0", fontSize: "var(--text-xs)", color: "var(--text-faint)", fontVariantNumeric: "tabular-nums" }}
        >
          {weekNo}
        </div>
      ))}
    </>
  );
}

export function CalendarView({ onOpenPath, isActivePane = true }: CalendarViewProps) {
  const { t, i18n } = useTranslation();
  const { pimRuntime, vaultAdapter, vaultPath, indexer, triggerFileTreeUpdate, queryService, fileTreeVersion } = useVault();
  const openDailyNote = useDailyNoteAction(onOpenPath);
  const loadDailyDays = useCallback(async (dates: Date[]) => {
    if (!vaultPath || !vaultAdapter) return new Set<string>();
    return listExistingDailyNotes(dates, { vaultPath, adapter: vaultAdapter });
  }, [vaultPath, vaultAdapter]);

  const todayKey = calendarDay(new Date());
  const tomorrowKey = ((): string => {
    const [ty, tm, td] = todayKey.split("-").map(Number);
    return calendarDay(new Date(ty ?? 1970, (tm ?? 1) - 1, (td ?? 1) + 1));
  })();
  // Per-minute "now" so past events dim live (Google-Calendar style) without a
  // re-query; the value drives only presentation.
  const [nowTs, setNowTs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);
  const isPast = useCallback((e: PimEventRow) => e.end.ts <= nowTs, [nowTs]);
  const [viewDate, setViewDate] = useState(() => startOfMonth(new Date()));
  const [selectedDay, setSelectedDay] = useState(todayKey);
  const [viewMode, setViewMode] = useState<CalViewMode>(() => {
    try {
      const v = localStorage.getItem(VIEW_MODE_KEY);
      return (ALL_VIEW_MODES as string[]).includes(v ?? "") ? (v as CalViewMode) : "month";
    } catch {
      return "month";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_MODE_KEY, viewMode);
    } catch {
      /* preference simply doesn't persist */
    }
  }, [viewMode]);
  // App-wide first-day-of-week (settings; shared with the sidebar widget).
  const weekStartDay = useWeekStartDay();
  // Week numbers: one choice for every calendar on the device, ISO weeks only
  // on Monday rows (wish 2026-10-19).
  const [showWeeksChoice] = useShowWeekNumbers();
  const showWeeks = weekNumbersShown(showWeeksChoice, weekStartDay);
  // The date jump picker under the title (plan Kalender 2026-09-10, P2).
  const [jumpOpen, setJumpOpen] = useState(false);
  const titleRef = useRef<HTMLButtonElement>(null);
  const closeJump = useCallback(() => setJumpOpen(false), []);
  const [accounts, setAccounts] = useState<PimAccountRow[]>([]);
  const [calendars, setCalendars] = useState<CalRow[]>([]);
  /** The calendars' own colours, chosen on their account's calendar page (plan "Verbinden", V3). */
  const [colorOverrides, setColorOverrides] = useState<CalendarColorOverrides>({});
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    const read = () => void loadCalendarColors(vaultPath).then((next) => { if (alive) setColorOverrides(next); }).catch(() => undefined);
    read();
    window.addEventListener(CALENDAR_COLORS_EVENT, read);
    return () => { alive = false; window.removeEventListener(CALENDAR_COLORS_EVENT, read); };
  }, [vaultPath]);
  // What the cache holds, and on top of it what the user just did (issue 119):
  // a write shows from the moment it is made, not from the provider's answer.
  const [cachedEvents, setEvents] = useState<PimEventRow[]>([]);
  const [status, setStatus] = useState<{ status: string; message?: string }>({ status: "idle" });
  // Accounts and calendars that are not being synced — the line above the grid.
  const [syncProblems, setSyncProblems] = useState<PimSyncProblem[]>([]);
  const [tick, setTick] = useState(0);
  // Optional: overlay the due-dated tasks (device-local view preference, like
  // the graph pins) — the task database's entries and the checkboxes in notes.
  // Always offered: it used to need a task database, and every vault can hold
  // checkboxes with a due date (TestFlight 136).
  const [taskError, setTaskError] = useState<string | null>(null);
  const [showTasks, setShowTasks] = useState(() => {
    try {
      return localStorage.getItem(SHOW_TASKS_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [tasks, setTasks] = useState<CalTask[]>([]);
  // The database's completion model + date column, so a checkbox here can WRITE
  // the flip back through the shared path (issue #34, wave 4).
  const [taskCompletion, setTaskCompletion] = useState<TaskCompletionModel | null>(null);
  const [taskDueKey, setTaskDueKey] = useState<string | null>(null);

  // Database views shown alongside the appointments (S18, plan P9a). The
  // SELECTION is a vault setting, not a device preference: the calendar of one
  // vault should look the same on both machines, and the settings profile
  // carries it (`calendarOverlays`).
  const [overlayCands, setOverlayCands] = useState<OverlayCandidate[]>([]);
  const [overlayKeys, setOverlayKeys] = useState<string[]>([]);
  const [overlayEntries, setOverlayEntries] = useState<OverlayEntry[]>([]);
  const [draggingOverlay, setDraggingOverlay] = useState<OverlayEntry | null>(null);
  /** An overlay entry opens the preview a database entry already has — it looks,
   * it does not edit, exactly like the event preview from S2. */
  const [peekPath, setPeekPath] = useState<string | null>(null);

  const selectedDate = useMemo(() => {
    const [y, m, d] = selectedDay.split("-").map(Number);
    return new Date(y, (m ?? 1) - 1, d ?? 1);
  }, [selectedDay]);

  const { cells, gridDays, rangeStartTs, rangeEndTs } = useMemo(() => {
    // The queried cache window follows the view: a day, three days, the
    // selected week, the month grid, or the rolling agenda range (today .. +60d).
    if (viewMode === "day" || viewMode === "3day") {
      const dd = buildContiguousDays(selectedDate, viewMode === "3day" ? 3 : 1);
      return { cells: [] as Date[], gridDays: dd, rangeStartTs: dd[0].getTime(), rangeEndTs: localDayEnd(dd[dd.length - 1]) };
    }
    if (viewMode === "week") {
      const wk = buildWeekCells(selectedDate, weekStartDay);
      return { cells: [] as Date[], gridDays: wk, rangeStartTs: wk[0].getTime(), rangeEndTs: localDayEnd(wk[6]) };
    }
    if (viewMode === "agenda") {
      const today = new Date();
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      return { cells: [] as Date[], gridDays: [] as Date[], rangeStartTs: start.getTime(), rangeEndTs: addLocalDays(start, AGENDA_DAYS).getTime() };
    }
    const grid = buildMonthCells(viewDate, weekStartDay);
    return { cells: grid, gridDays: [] as Date[], rangeStartTs: grid[0].getTime(), rangeEndTs: localDayEnd(grid[grid.length - 1]) };
  }, [viewMode, viewDate, selectedDate, weekStartDay]);
  // A new series is drawn by its occurrences in this window until a sync lists
  // it, and a hidden calendar draws nothing from the overlay either (issue 119).
  const shownCalendar = useCallback(
    (accountId: string, calendarId: string) =>
      accounts.some((a) => a.id === accountId && a.enabled) && calendars.some((c) => c.accountId === accountId && c.id === calendarId && c.selected),
    [accounts, calendars],
  );
  const events = useShownEvents(cachedEvents, pendingEventWrites, { startTs: rangeStartTs, endTs: rangeEndTs }, shownCalendar);
  // The month's week column: a narrow first column, so cells and bars move
  // one column right (their placement is explicit).
  const monthWeeks = showWeeks && cells.length > 0 ? isoWeeksForCells(cells) : null;
  const weekCol = monthWeeks ? 1 : 0;
  const monthColumns = monthWeeks ? "24px repeat(7, minmax(0, 1fr))" : "repeat(7, 1fr)";

  // Sidebar calendar hand-off: "show this day in the calendar tab". A freshly
  // mounting tab consumes the parked day (the event fired before the listener
  // existed); an already-open tab reacts to the event directly.
  // ONE way to land on a day — the sidebar hand-off, the goto event and the
  // date jump picker all call it, so every view reacts the same way.
  const applyDay = useCallback((key: unknown) => {
    if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
    setSelectedDay(key);
    const [y, m] = key.split("-").map(Number);
    setViewDate(new Date(y, (m ?? 1) - 1, 1));
  }, []);
  // An appointment a day surface asked to see (plan C5): its preview opens
  // once the calendar has read the day.
  const [peekRequest, setPeekRequest] = useState<(CalendarEventRef & { at: number }) | null>(null);
  useEffect(() => {
    applyDay(consumePendingCalendarDay());
    // Only a request that is there: an effect that runs twice (React's strict
    // mode) must not take back on its second run what its first one took.
    const parked = consumePendingCalendarEvent();
    if (parked) setPeekRequest({ ...parked, at: Date.now() });
    const onGoto = (e: Event) => {
      applyDay((e as CustomEvent).detail?.dayKey);
      const event = consumePendingCalendarEvent();
      if (event) setPeekRequest({ ...event, at: Date.now() });
    };
    window.addEventListener(CALENDAR_GOTO_EVENT, onGoto);
    return () => window.removeEventListener(CALENDAR_GOTO_EVENT, onGoto);
  }, [applyDay]);

  // Cache re-query: worker cycles announce fresh data over the window event.
  //
  // And the END of every cycle re-reads too (plan Befunde 2026-10-06, K1) —
  // also one that failed or wrote nothing. `plainva-pim-changed` only fires
  // when a cycle wrote, so after a failed cycle the view stayed on whatever it
  // had read last, and nothing told it that an account had stopped syncing.
  // Coming back to the window does the same: a calendar in a background window
  // is not a reason to show what it knew an hour ago.
  useEffect(() => {
    const onChanged = () => setTick((v) => v + 1);
    const onStatus = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d && typeof d.status === "string") {
        setStatus({ status: d.status, message: d.message });
        if (d.status !== "syncing") onChanged();
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onChanged();
    };
    window.addEventListener("plainva-pim-changed", onChanged);
    window.addEventListener("plainva-pim-status", onStatus);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.removeEventListener("plainva-pim-changed", onChanged);
      window.removeEventListener("plainva-pim-status", onStatus);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  // The pane becoming the active one is the third occasion: a calendar that
  // sat in the other half of a split is read again when it is turned to.
  useEffect(() => {
    if (isActivePane) setTick((v) => v + 1);
  }, [isActivePane]);

  useEffect(() => {
    let stale = false;
    void (async () => {
      if (!pimRuntime) return;
      try {
        const [acc, cals, evs, notFresh] = await Promise.all([
          pimRuntime.cache.listAccounts(),
          pimRuntime.cache.listCalendars(),
          pimRuntime.cache.listEvents(rangeStartTs, rangeEndTs),
          // Its own catch: the line above the calendar must never cost the
          // calendar its events.
          pimRuntime.cache.listSyncProblems().catch(() => [] as PimSyncProblem[]),
        ]);
        if (stale) return;
        setAccounts(acc);
        setCalendars(cals);
        setEvents(evs);
        // The task lists have their line above the task view (B2).
        setSyncProblems(syncProblemsFor(notFresh, "calendar"));
      } catch {
        /* cache unreadable — leave the previous state */
      }
    })();
    return () => {
      stale = true;
    };
  }, [pimRuntime, rangeStartTs, rangeEndTs, tick]);

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_TASKS_KEY, showTasks ? "1" : "0");
    } catch {
      /* private mode — the preference simply doesn't persist */
    }
  }, [showTasks]);

  // Task overlay: due-dated rows of the standard task database, classified with
  // the SAME shared status model the reconciler uses (so "done" is consistent),
  // and the checkboxes in notes with a `📅`, chosen by the shared rule.
  useEffect(() => {
    let alive = true;
    if (!showTasks || !vaultPath || !queryService || !vaultAdapter) {
      setTasks([]);
      return;
    }
    void (async () => {
      try {
        const out = await loadTaskOverlay({ vaultPath, vaultAdapter, queryService }, { notes: true });
        if (alive) {
          setTasks(out.tasks);
          setTaskCompletion(out.completion);
          setTaskDueKey(out.dueKey);
          setTaskError(out.error !== undefined ? errorText(out.error) : null);
        }
      } catch (err) {
        // S18: the tasks simply vanished from the grid. A calendar missing its
        // tasks looks exactly like a calendar with none — nothing on screen
        // distinguished a failed query from an empty week.
        if (alive) { setTasks([]); setTaskError(errorText(err)); }
      }
    })();
    return () => {
      alive = false;
    };
  }, [showTasks, vaultPath, queryService, vaultAdapter, fileTreeVersion, tick]);

  // Which database views COULD be shown, and which are. The candidates are read
  // from the databases themselves (a view qualifies when it is a calendar or a
  // timeline AND names its date column); the selection comes from the settings
  // profile so both machines show the same calendar.
  useEffect(() => {
    let alive = true;
    if (!vaultPath || !queryService || !vaultAdapter) {
      setOverlayCands([]);
      return;
    }
    void (async () => {
      try {
        const bases = await queryService.listBases();
        const out: OverlayCandidate[] = [];
        for (const b of bases) {
          try {
            out.push(...overlayCandidates(b.path, b.title, await vaultAdapter.readTextFile(b.path)));
          } catch {
            /* one unreadable database costs its own views, not the bar */
          }
        }
        if (alive) setOverlayCands(out);
      } catch {
        if (alive) setOverlayCands([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [vaultPath, queryService, vaultAdapter, fileTreeVersion]);

  // The stored selection is read ONCE per vault. Without the guard the async
  // read can land AFTER a click and quietly undo it — the settings store is
  // slower than the user.
  const overlaysHydrated = useRef<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (!vaultPath || overlaysHydrated.current === vaultPath) return;
    void loadCalendarOverlays(vaultPath)
      .then((keys) => {
        if (!alive || overlaysHydrated.current === vaultPath) return;
        overlaysHydrated.current = vaultPath;
        setOverlayKeys(keys);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [vaultPath]);

  useEffect(() => {
    let alive = true;
    if (overlayKeys.length === 0 || !vaultPath || !queryService || !vaultAdapter) {
      setOverlayEntries([]);
      return;
    }
    void (async () => {
      try {
        const bases = await queryService.listBases();
        const rows = await loadBaseOverlay(overlayKeys, bases, { vaultAdapter, queryService });
        if (alive) setOverlayEntries(rows);
      } catch {
        if (alive) setOverlayEntries([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [overlayKeys, vaultPath, queryService, vaultAdapter, fileTreeVersion, tick]);

  const toggleOverlay = useCallback(
    (key: string) => {
      overlaysHydrated.current = vaultPath ?? null;
      setOverlayKeys((prev) => {
        const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
        if (vaultPath) void saveCalendarOverlays(vaultPath, next).catch(reportingTo("settings:calendar-overlays"));
        return next;
      });
    },
    [vaultPath]
  );

  /** Entries by day — same shape the task overlay uses, so the cells merge them. */
  const overlayByDay = useMemo(() => {
    const map = new Map<string, OverlayEntry[]>();
    for (const e of overlayEntries) {
      const list = map.get(e.day) ?? [];
      list.push(e);
      map.set(e.day, list);
    }
    for (const list of map.values()) list.sort((a, b) => (a.minutes ?? -1) - (b.minutes ?? -1) || a.title.localeCompare(b.title));
    return map;
  }, [overlayEntries]);

  /** Dragging an entry to another day writes its date column (plan P9a). The
   * write goes through the SAME helper the table's cell editor uses. */
  const moveOverlayEntry = useCallback(
    async (entry: OverlayEntry, day: string) => {
      if (!vaultAdapter || day === entry.day) return;
      // Optimistic: the calendar shows the new day at once, the re-index trues it up.
      setOverlayEntries((prev) => prev.map((e) => (e.path === entry.path && e.basePath === entry.basePath ? { ...e, day } : e)));
      try {
        await writeNoteProperty(vaultAdapter, entry.path, entry.dateField, day);
        if (indexer) await applyIndexChanges(indexer, { added: [entry.path] });
      } catch (e) {
        // The sentence every refused property write gets, with the reason as
        // `errorText` reads it: the bare message of a block that is no YAML
        // quotes the note's own line.
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        setOverlayEntries((prev) => prev.map((x) => (x.path === entry.path && x.basePath === entry.basePath ? { ...x, day: entry.day } : x)));
      }
    },
    [vaultAdapter, indexer, t]
  );

  /**
   * Ticking a task off from the calendar (issue #34, wave 4). It writes through
   * `services/taskCompletion` — the same path the Tasks overview uses — because
   * the gesture is more than a frontmatter flip: it re-indexes, nudges the PIM
   * worker so a mirrored provider task is pushed, and creates the next
   * occurrence of a repeating task. A second implementation would drift, and a
   * drift can un-complete a remote task.
   */
  /** A task opens where it lives: a database entry as its note, a checkbox at its line. */
  const openTask = useCallback(
    (task: CalTask) => {
      if (task.source === "note" && task.line) setPendingSearchJump({ path: task.path, term: checkboxJumpTerm(task.line.text) });
      onOpenPath(task.path, false);
    },
    [onOpenPath]
  );

  const toggleTaskFromCalendar = useCallback(
    (task: CalTask) => {
      if (!vaultAdapter) return;
      if (task.source === "database" && !taskCompletion) return;
      const done = !task.done;
      // Optimistic: the row answers immediately, the reload confirms it.
      setTasks((prev) => prev.map((x) => (x.id === task.id ? { ...x, done, state: done ? "done" : "open" } : x)));
      void (async () => {
        try {
          // A checkbox is ticked in its note's line — the editor's and the task
          // overview's mutation, through the same step of the chain.
          if (task.source === "note") {
            if (task.line) await tickNoteTask({ vaultAdapter, indexer, triggerFileTreeUpdate, onChanged: () => setTick((x) => x + 1) }, task.path, task.line, done);
            return;
          }
          if (!taskCompletion) return;
          const result = await toggleTaskDone(
            {
              vaultAdapter,
              indexer,
              triggerFileTreeUpdate,
              pimRuntime,
              onChanged: () => setTick((x) => x + 1),
              completion: taskCompletion,
              dueKey: taskDueKey,
            },
            task.path,
            done
          );
          if (result.spawnedDue) {
            toast.info(t("tasks.repeatSpawned", { defaultValue: "Nächste Fälligkeit: {{date}}", date: result.spawnedDue }));
          } else if (result.spawnFailed) {
            toast.error(t("tasks.repeatFailed", { defaultValue: "Die nächste Aufgabe konnte nicht angelegt werden." }));
          }
        } catch (e) {
          console.error("[CalendarView] toggling a task failed", task.path, e);
          setTasks((prev) => prev.map((x) => (x.id === task.id ? { ...x, done: task.done, state: task.state } : x)));
          // A database tick writes the note's completion property: the
          // sentence of a property write, with its reason (finding
          // 2026-10-12). A checkbox says its reason.
          if (task.source === "database") toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
          else toast.error(t("writeFailed.checkbox", { reason: errorText(e) }));
        }
      })();
    },
    [vaultAdapter, taskCompletion, taskDueKey, indexer, triggerFileTreeUpdate, pimRuntime, t]
  );

  /**
   * Time appearance of a task, which is the INVERSE of an event's (issue #34,
   * wave 4). A past event is over, so it dims; an overdue task is more urgent,
   * not less. Events keep `isPast` — this scale belongs to tasks alone, and it
   * is identical in the month grid and the agenda.
   */
  const taskTone = useCallback(
    (task: CalTask): { color: string; opacity: number } => {
      if (task.done) return { color: "var(--text-muted)", opacity: 0.65 };
      if (task.due < todayKey) return { color: "var(--warning-text)", opacity: 1 };
      if (task.due === todayKey) return { color: "var(--text-main)", opacity: 1 };
      return { color: "var(--text-muted)", opacity: 0.75 };
    },
    [todayKey]
  );

  const tasksByDay = useMemo(() => {
    const m = new Map<string, CalTask[]>();
    for (const task of tasks) {
      const arr = m.get(task.due);
      if (arr) arr.push(task);
      else m.set(task.due, [task]);
    }
    for (const list of m.values()) list.sort(compareDueTasks);
    return m;
  }, [tasks]);

  // Month cell density: how many event/task lines fit a cell is derived from the
  // MEASURED row height (the grid fills the pane), so a tall window shows more
  // rows before collapsing the rest into "+N" instead of a hardcoded cap of 3.
  const monthGridRef = useRef<HTMLDivElement | null>(null);
  const [maxCellItems, setMaxCellItems] = useState(3);
  const monthRows = Math.max(1, Math.round(cells.length / 7));

  useLayoutEffect(() => {
    const el = monthGridRef.current;
    if (!el || viewMode !== "month" || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const rowH = el.clientHeight / monthRows;
      // day number (~16px) + "+N" reserve (~14px); each line ~16px.
      setMaxCellItems(Math.max(1, Math.min(12, Math.floor((rowH - 30) / 16))));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode, monthRows]);

  const linkedEvents = useMemo(() => linkCalendarBlocks(events), [events]);
  const byDay = useMemo(() => bucketEventsByDay(linkedEvents), [linkedEvents]);

  /**
   * Multi-day events, laid out per week row (S5).
   *
   * They used to be drawn once per day they touched — three chips for one trip,
   * each with its own title, none of them knowing about the others. Now the row
   * decides: one bar, one label, one click target, cut at the week edge.
   */
  const monthSpans = useMemo(() => {
    if (viewMode !== "month") return [];
    return chunkWeeks(cells).map((week) =>
      layoutSpanningEvents(
        week.map(calendarDay),
        linkedEvents,
        { keysOf: eventDayKeys },
      ),
    );
  }, [viewMode, cells, linkedEvents]);
  /** Every event already drawn as a bar — a cell must not repeat it as a chip. */
  const spannedEvents = useMemo(() => {
    const all = new Set<PimEventRow>();
    for (const w of monthSpans) for (const e of w.spanned) all.add(e);
    return all;
  }, [monthSpans]);
  const calColor = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of calendars) map.set(`${c.accountId} ${c.id}`, calendarColor(c, colorOverrides));
    return map;
  }, [calendars, colorOverrides]);
  const calName = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of calendars) map.set(`${c.accountId} ${c.id}`, c.name);
    return map;
  }, [calendars]);
  const colorOf = useCallback(
    (e: PimEventRow) => e.color || calColor.get(`${e.accountId} ${e.calendarId}`) || "var(--accent-color)",
    [calColor]
  );

  // Status-bar info line (#4): show a live "N Termine · M Aufgaben" for the
  // visible range instead of the last-opened file's stale stats. Only the
  // focused pane publishes; leaving the tab resets it via App's activePath
  // effect. `events` already reflects the queried range window.
  useEffect(() => {
    if (!isActivePane) return;
    const parts = [`${events.length} ${t("pim.eventsLabel", { defaultValue: "Termine" })}`];
    if (showTasks) parts.push(`${tasks.length} ${t("tasks.title", { defaultValue: "Aufgaben" })}`);
    activeDocument.set({ path: CALENDAR_TAB_PATH, content: "", kind: "virtual", meta: { info: parts.join(" · ") } });
  }, [isActivePane, events.length, showTasks, tasks.length, t]);

  const monthTitle = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { month: "long", year: "numeric" }).format(viewDate),
    [i18n.language, viewDate]
  );
  const weekdayNames = useMemo(() => {
    const fmt = new Intl.DateTimeFormat(i18n.language, { weekday: "short" });
    // 2024-01-01 was a Monday (getDay() === 1); rotate to the chosen start.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2024, 0, 1 + ((weekStartDay - 1 + 7 + i) % 7))));
  }, [i18n.language, weekStartDay]);
  const dayTitle = useMemo(() => {
    const [y, m, d] = selectedDay.split("-").map(Number);
    return new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(
      new Date(y, (m ?? 1) - 1, d ?? 1)
    );
  }, [i18n.language, selectedDay]);

  // Period label per mode (a single day, a day range, the month, or Agenda).
  const periodTitle = useMemo(() => {
    if (viewMode === "agenda") return t("pim.viewAgenda", { defaultValue: "Agenda" });
    if (viewMode === "month") return monthTitle;
    // A time grid names its week when week numbers are on; the month has its
    // own column for them.
    const week = showWeeks && gridDays.length > 0 ? ` · ${isoWeekLabel(gridDays, t("calendar.weekShort"))}` : "";
    if (viewMode === "day") return `${dayTitle}${week}`;
    const first = gridDays[0];
    const last = gridDays[gridDays.length - 1];
    if (!first || !last) return monthTitle;
    return `${dayRangeLabel(first, last, i18n.language, "long")}${week}`;
  }, [viewMode, monthTitle, dayTitle, gridDays, i18n.language, t, showWeeks]);

  // Prev/next steps by the visible period (1 / 3 / 7 days, or one month).
  const navPeriod = useCallback(
    (dir: -1 | 1) => {
      if (viewMode === "month") {
        setViewDate((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
        return;
      }
      const step = viewMode === "3day" ? 3 : viewMode === "week" ? 7 : 1;
      const next = addLocalDays(selectedDate, dir * step);
      setSelectedDay(calendarDay(next));
      setViewDate(startOfMonth(next));
    },
    [viewMode, selectedDate]
  );

  // The trackpad's page gesture (P4, decision E4): a horizontal two-finger
  // swipe pages like the arrows; the agenda has no period to page.
  const onPageWheel = usePageWheel(useCallback((dir: -1 | 1) => { if (viewMode !== "agenda") navPeriod(dir); }, [viewMode, navPeriod]));

  const refresh = useCallback(() => {
    pimRuntime?.worker.triggerImmediate().catch(() => undefined);
  }, [pimRuntime]);
  /**
   * The cycle after a write (issue 119). Never answered by a cycle that was
   * already running: that one may have read before the write landed.
   */
  const refreshAfterWrite = useCallback(() => {
    pimRuntime?.worker.triggerImmediate({ afterWrite: true }).catch(() => undefined);
  }, [pimRuntime]);

  // ---- event writes (stage 3: single events; series stay read-only) -------

  const [editState, setEditState] = useState<{ mode: "create" | "edit"; event?: PimEventRow } | null>(null);
  // Prefilled create form (from quick-create "more options"); null = fresh form.
  const [createInitial, setCreateInitial] = useState<EventFormValues | null>(null);
  /** A save on a series instance, waiting for "this one or all?" (S3). */
  const [savePrompt, setSavePrompt] = useState<
    { event: PimEventRow; values: EventFormValues; before: EventFormValues; changes: EventChange[] } | null
  >(null);
  // Quick-create popover after a click/drag on an empty slot.
  const [quickCreate, setQuickCreate] = useState<{ dayKey: string; startMin: number; endMin: number; anchor: { x: number; y: number } } | null>(null);
  // "New term" from anywhere (Design-Runde E4): the shell opens this view and
  // parks the request; the quick-create opens for the next half hour of
  // today, anchored mid-screen because no click placed it.
  useEffect(
    () =>
      consumePendingNew("event", () => {
        const now = new Date();
        // From a chosen day (the Today view): 09:00 on it, as the phone's Today screen does.
        const onDay = takePendingNewEventDay();
        const startMin = onDay ? 9 * 60 : Math.min(23 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30);
        setQuickCreate({
          dayKey: onDay ?? calendarDay(now),
          startMin,
          endMin: Math.min(24 * 60, startMin + 60),
          anchor: { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 3) },
        });
      }),
    [],
  );
  const enabledAccounts = useMemo(() => new Set(accounts.filter((a) => a.enabled).map((a) => a.id)), [accounts]);
  const writableCalendars = useMemo(
    () =>
      calendars.filter((c) => c.selected && !c.readOnly && enabledAccounts.has(c.accountId)),
    [calendars, enabledAccounts]
  );
  // How many calendars one could WRITE a block into (across ALL enabled
  // accounts), regardless of visibility (`selected`). Blocking into a calendar
  // you don't currently display is valid, so the block action / dialog must not
  // hide it — the visibility toggle is not a write-permission gate.
  const writableAnyKeys = useMemo(
    () => new Set(calendars.filter((c) => !c.readOnly && enabledAccounts.has(c.accountId)).map((c) => `${c.accountId} ${c.id}`)),
    [calendars, enabledAccounts]
  );
  const writableAnyCount = writableAnyKeys.size;
  const accountLabel = useMemo(() => new Map(accounts.map((a) => [a.id, a.label])), [accounts]);
  const calendarOptions = useMemo(
    () =>
      writableCalendars.map((c) => ({
        value: `${c.accountId} ${c.id}`,
        label: accounts.length > 1 ? `${c.name} · ${accountLabel.get(c.accountId) ?? ""}` : c.name,
      })),
    [writableCalendars, accounts.length, accountLabel]
  );
  // Default calendar for new events (settings preference); re-read when the
  // preference changes in settings while the calendar tab stays open.
  const [prefDefaultCal, setPrefDefaultCal] = useState("");
  useEffect(() => {
    if (!vaultPath) return;
    let alive = true;
    const load = async () => {
      const store = await getSettingsStore();
      const v = ((await store.get<string>(defaultCalendarKey(vaultPath))) ?? "").trim();
      if (alive) setPrefDefaultCal(v);
    };
    void load();
    const onChanged = () => void load();
    window.addEventListener("plainva-default-calendar-changed", onChanged);
    return () => { alive = false; window.removeEventListener("plainva-default-calendar-changed", onChanged); };
  }, [vaultPath]);
  // The preferred default calendar if it is still a writable option, else the
  // first writable calendar.
  const defaultCalKey = useMemo(
    () => (calendarOptions.some((c) => c.value === prefDefaultCal) ? prefDefaultCal : calendarOptions[0]?.value ?? ""),
    [calendarOptions, prefDefaultCal]
  );
  // An appointment somebody else wrote down (AI harness P5-6: a draft of the
  // assistant's the user opened): the editor opens with its fields filled in,
  // in the calendar a new event starts in. Nothing is saved before the user
  // saves. The seed stays parked until the writable calendars are known, and
  // while another editor is open — that one reads its fields once.
  const editorFree = editState === null;
  /** What the sender of that seed hears once the appointment was SAVED; a cancelled editor forgets it. */
  const seedSaved = useRef<(() => void) | null>(null);
  useEffect(
    () =>
      consumeEventSeed((parked) => {
        seedSaved.current = parked.onSaved ?? null;
        setCreateInitial(eventFormFromSeed(parked.seed, defaultCalKey));
        setEditState({ mode: "create" });
      }, calendarOptions.length > 0 && editorFree),
    [calendarOptions.length, defaultCalKey, editorFree],
  );
  // The edit dialog always shows the event's own calendar as the current
  // selection (see buildEditCalendarOptions — even a read-only/subscribed one),
  // so the picker never falls back to the raw key; create uses the writable list.
  const editCalendarOptions = useMemo(
    () =>
      editState?.mode === "edit" && editState.event
        ? buildEditCalendarOptions(editState.event, calendarOptions, calName, accountLabel, accounts.length > 1)
        : calendarOptions,
    [editState, calendarOptions, calName, accountLabel, accounts.length]
  );

  const targetFor = useCallback(
    async (accountId: string) => {
      const account = accounts.find((a) => a.id === accountId);
      if (!account || !pimRuntime) return null;
      try {
        return await pimRuntime.syncTarget(account);
      } catch (error) {
        // An unconfirmed address is refused with its name: the write says Confirm address (F57; round four).
        if (unconfirmedEndpointOf(error)) throw error;
        return null;
      }
    },
    [accounts, pimRuntime]
  );

  // A retry calls the write it belongs to — and a callback cannot name itself.
  // The current set of writes is kept here and read when the user asks again.
  const retryWrites = useRef<{
    save(e: PimEventRow, values: EventFormValues, action?: string): void;
    reschedule(e: PimEventRow, startMs: number, endMs: number, action?: string): void;
    color(e: PimEventRow, color: string): void;
    remove(e: PimEventRow, blockers: readonly ResolvedBlocker[]): void;
    /** The reverse of a write that took blockers along (K3): no second "undo" for the undo. */
    apply(e: PimEventRow, draft: PimEventDraft, moveTo: { accountId: string; calendarId: string } | null, shape: "time" | "form", action?: string): void;
    write(e: PimEventRow, draft: PimEventDraft, moveTo: { accountId: string; calendarId: string } | null, shape: "time" | "form", action?: string): void;
  } | null>(null);

  // What the blocker rules need from this view (K3): the targets and two
  // questions to the cache. The rules themselves are shared with the phone.
  const followDeps = useMemo<BlockFollowDeps>(
    () => ({
      targets: { targetFor },
      blockersOf: async (uids) => (pimRuntime ? pimRuntime.cache.listBlockersOf(uids) : []),
      eventsByUid: async (uid) => (pimRuntime ? pimRuntime.cache.findEventsByUid(uid) : []),
      busyLabel: t("pim.busyTitle", { defaultValue: "Beschäftigt" }),
    }),
    [targetFor, pimRuntime, t]
  );
  /**
   * The same, for ONE action of the person (A15): every create it sends names
   * the action — a move is "create there, delete here" — so "Try again" after
   * "it may still land" does not create the event twice in another window. A
   * retry passes the action it repeats; anything else is a new one.
   */
  const depsFor = useCallback(
    (action: string): BlockFollowDeps => ({ ...followDeps, targets: { targetFor: async (account: string) => withWriteAttempt(await targetFor(account), action) } }),
    [followDeps, targetFor]
  );
  // The loaded rows as a write finds them: read when it starts, never in render.
  const loadedEvents = useRef<readonly PimEventRow[]>([]);
  useEffect(() => {
    loadedEvents.current = cachedEvents;
  }, [cachedEvents]);

  /** A blocker that was moved or changed, while the question about it is open. */
  const [blockerPrompt, setBlockerPrompt] = useState<{
    blocker: PimEventRow;
    source: PimEventRow;
    draft: PimEventDraft;
    moveTo: { accountId: string; calendarId: string } | null;
    shape: "time" | "form";
    /** The overlay that keeps the blocker where it was put until the answer. */
    hold: number;
    /** The action the answer goes on with. */
    action: string;
  } | null>(null);
  /** An event with blockers that is about to be deleted. */
  const [deletePrompt, setDeletePrompt] = useState<{ event: PimEventRow; blockers: ResolvedBlocker[] } | null>(null);

  /**
   * What the blockers did, said once (K3): how many went along — with the way
   * back — and, by calendar, which did not. A blocker the provider would not
   * change is named, never passed over in silence.
   */
  const reportBlockers = useCallback(
    (report: BlockFollowReport, message: string | null, undo?: () => void) => {
      if (message && report.followed.length > 0) {
        toast.info(message, undo ? { label: t("common.undo", { defaultValue: "Rückgängig" }), run: undo } : undefined);
      }
      if (report.failed.length > 0) {
        const cals = report.failed
          .map((failure) => {
            const name = calName.get(`${failure.ref.accountId} ${failure.ref.calendarId}`) || failure.ref.calendarId;
            const reason = failure.hidden ? t("pim.blockCalendarHidden", { defaultValue: "Kalender wird nicht angezeigt" }) : failure.reason;
            return `${name} (${reason})`;
          })
          .join(", ");
        toast.error(t("pim.blocksNotFollowed", { cals, defaultValue: "Blocker in {{cals}} nicht angepasst." }));
      }
    },
    [calName, t]
  );

  // A written row is never put into `cachedEvents` (issue 119). The shared
  // overlay holds it until the cache lists it; a copy here made the overlay
  // step aside at once, and the next reload from a cycle that had started
  // before the write took the event off the screen until the cycle after.

  /**
   * ONE update of one event, with its blockers (K3). The event and every
   * blocker on screen are at their new place before anything is awaited; the
   * shared rule decides what a blocker takes over and writes the event's list.
   */
  const applyEventWrite = useCallback(
    async (e: PimEventRow, draft: PimEventDraft, moveTo: { accountId: string; calendarId: string } | null, shape: "time" | "form", announce: boolean, action: string) => {
      const out = await updateEventWithBlockers(depsFor(action), e, draft, { moveTo, loaded: loadedEvents.current });
      if (out.kind === "conflict") {
        toast.info(t("pim.eventConflict", { defaultValue: "Der Termin wurde extern geändert — Ansicht aktualisiert." }));
        refresh();
        return;
      }
      if (out.kind === "duplicate") toast.error(errorText(out.error));
      const moved = !!moveTo && (moveTo.accountId !== e.accountId || moveTo.calendarId !== e.calendarId);
      const followed = out.blockers.followed;
      const n = followed.length;
      const message = !announce
        ? null
        : movedInTime(e, draft)
          ? t("pim.blocksMoved", { time: describeNewStart(e, draft, i18n.language), n, defaultValue: "Auf {{time}} verschoben, {{n}} Blocker mit verschoben" })
          : t("pim.blocksUpdated", { n, defaultValue: "Gespeichert, {{n}} Blocker angepasst" });
      // The way back is the same write in reverse: the event as it was, and
      // its blockers follow it there. Offered only where that is the whole
      // truth — see `undoDraftFor`.
      const back = announce && n > 0 ? undoDraftFor(e, draft) : null;
      const row = out.rows[0];
      const after: PimEventRow | null = !row ? null : { ...(moved ? row : { ...e, ...row }), etag: undefined, blocks: followed };
      reportBlockers(
        out.blockers,
        message,
        back && after ? () => retryWrites.current?.apply(after, back, moved ? { accountId: e.accountId, calendarId: e.calendarId } : null, shape) : undefined,
      );
      refreshAfterWrite();
    },
    [depsFor, reportBlockers, refresh, refreshAfterWrite, t, i18n.language]
  );

  /**
   * The gate every update passes (K3). An ordinary event is written. A BLOCKER
   * whose event can be found asks first what was meant — and stands where it
   * was put while the question is open, instead of springing back.
   */
  const writeEvent = useCallback(
    async (e: PimEventRow, draft: PimEventDraft, moveTo: { accountId: string; calendarId: string } | null, shape: "time" | "form", action: string) => {
      if (e.blockOf) {
        const hold = pendingEventWrites.begin({ kind: "update", ref: e, patch: { start: draft.start, end: draft.end, allDay: draft.allDay } });
        const source = await sourceOfBlocker(followDeps, e).catch(() => null);
        if (source) {
          setBlockerPrompt({ blocker: e, source, draft, moveTo, shape, hold, action });
          return;
        }
        // Its event is gone or out of reach: an ordinary entry as far as anyone can tell.
        pendingEventWrites.drop(hold);
      }
      await applyEventWrite(e, draft, moveTo, shape, true, action);
    },
    [followDeps, applyEventWrite]
  );

  /**
   * Writes an edited form against ONE event — the occurrence or the series
   * master, whichever the caller decided on. Split out of `submitEventForm` in
   * S3 so the scope answer can pick the subject after the save, not before the
   * form ever opened.
   */
  const writeEventForm = useCallback(
    async (e: PimEventRow, values: EventFormValues, action: string) => {
      const draft = eventFormToDraft(values);
      // The rules around the provider calls (move = create+delete, a moved
      // remote means re-pull, a written event shows at once, blockers follow)
      // are SHARED — a second shell guessing at them produces duplicates and
      // lost edits on somebody's real calendar.
      const currentKey = `${e.accountId} ${e.calendarId}`;
      const newKey = values.calendarKey.trim();
      const [moveAcc, ...moveRest] = newKey.split(" ");
      const moveCal = moveRest.join(" ");
      const moveTo = newKey && newKey !== currentKey && moveAcc && moveCal ? { accountId: moveAcc, calendarId: moveCal } : null;
      // A move carries the fields the form does not edit; the copy has to be
      // faithful, not a stripped-down version of the event.
      const writeDraft: PimEventDraft = moveTo
        ? {
            ...draft,
            description: draft.description ?? e.description ?? undefined,
            descriptionHtml: draft.descriptionHtml ?? (e.description ? markdownToHtml(e.description) : undefined),
            attendees: draft.attendees ?? (e.attendees && e.attendees.length ? [...e.attendees] : undefined),
          }
        : draft;
      // The dialog closes with the save; the provider's answer arrives on the
      // event itself, and a refusal comes back as a message with a retry.
      setEditState(null);
      setCreateInitial(null);
      await writeEvent(e, writeDraft, moveTo, "form", action);
    },
    [writeEvent]
  );

  /** A refused write, said once, with the way to try it again. */
  const reportWriteFailure = useCallback(
    (error: unknown, retry: () => void, what: "save" | "delete" = "save") => {
      const reason = refusalReason(error);
      logDiagnostic("calendar", `event ${what === "delete" ? "delete" : "write"} refused: ${reason}`);
      // A refused deletion said "was not saved" (issue 119) - true of nothing
      // the person had done; and an event not shown yet says just that.
      const message = eventWriteRefusalText(error, what);
      toast.error(message, {
        label: t("pim.eventWriteRetry", { defaultValue: "Erneut versuchen" }),
        run: retry,
      });
    },
    [t]
  );

  /** `writeEventForm` in the background: the form is already closed. */
  const saveEventForm = useCallback(
    (e: PimEventRow, values: EventFormValues, action: string = newWriteAction("event-save")) => {
      void writeEventForm(e, values, action).catch((error) => reportWriteFailure(error, () => retryWrites.current?.save(e, values, action)));
    },
    [writeEventForm, reportWriteFailure]
  );

  /**
   * Creates an event the person typed. One action of the person: this form's
   * event. "Try again" on a failed write is the same action — in another
   * window the central one then does not create it twice (A15), and the draft
   * keeps its uid (`createAs`) for the same reason at the provider.
   */
  const startCreate = useCallback(
    (accountId: string, calId: string, draft: PimEventCreate, seeded?: () => void) => {
      const action = newWriteAction("event-create");
      const actionTargets = { targetFor: async (account: string) => withWriteAttempt(await targetFor(account), action) };
      // "Try again" is a later try of the same create (issue 119): it names
      // what the try before it sent, and the provider is written over only
      // where nobody changed the event since.
      const nextTry = formCreateTries(draft);
      const create = () => {
        const attempt: PimEventCreate = nextTry();
        const id = pendingEventWrites.reserve();
        const { uid: _uid, ...shown } = draftToRow(accountId, calId, "", attempt);
        void writeEventOptimistically(
          pendingEventWrites,
          // A series shows its occurrences from the first moment (issue 119).
          createChange(pendingEventRow(id, shown), attempt, expandEventDraft),
          () => createCalendarEvent(actionTargets, accountId, calId, attempt),
          (out) => out.rows.map((row) => createChange(row, attempt, expandEventDraft)),
          id,
        ).then(
          () => {
            refreshAfterWrite();
            seeded?.();
          },
          (error) => reportWriteFailure(error, create),
        );
      };
      create();
    },
    [reportWriteFailure, targetFor, refreshAfterWrite]
  );

  /**
   * The save gate. A create writes straight away. An edit on a SERIES instance
   * first asks what it should apply to — but only when something actually
   * changed: a form closed unchanged writes nothing and shows no dialog.
   */
  const submitEventForm = useCallback(
    async (values: EventFormValues) => {
      if (editState?.mode === "edit" && editState.event) {
        const e = editState.event;
        if (e.seriesMaster) {
          const before = eventFormFromEvent(e);
          const changes = describeEventChanges(before, values);
          if (changes.length === 0) {
            setEditState(null);
            return;
          }
          setEditState(null);
          setSavePrompt({ event: e, values, before, changes });
          return;
        }
        saveEventForm(e, values);
        return;
      }
      // One uid for this create, kept by "Try again": a create that did land
      // after all is found under it, never made twice (issue 119).
      const draft: PimEventCreate = { ...eventFormToDraft(values), createAs: newPimCreateUid() };
      const [accountId, ...rest] = values.calendarKey.split(" ");
      const calId = rest.join(" ");
      if (!accountId || !calId) throw new Error(t("pim.noWritableCalendar", { defaultValue: "Kein beschreibbarer Kalender ausgewählt." }));
      setEditState(null);
      setCreateInitial(null);
      // Whoever handed this appointment over hears of it once the calendar took it — not before, and not on a failure.
      const seeded = seedSaved.current;
      seedSaved.current = null;
      startCreate(accountId, calId, draft, seeded ?? undefined);
    },
    [editState, saveEventForm, startCreate, t]
  );

  // ---- drag reschedule (move/resize existing single events) ----------------

  const canEditEvent = useCallback(
    (e: PimEventRow) => {
      if (e.seriesMaster) return false; // series instances stay read-only (v1)
      if (isPendingEventUid(e.uid)) return false; // no provider id yet: nothing to write against
      const key = `${e.accountId} ${e.calendarId}`;
      return writableCalendars.some((c) => `${c.accountId} ${c.id}` === key);
    },
    [writableCalendars]
  );

  const rescheduleEvent = useCallback(
    async (e: PimEventRow, newStartMs: number, newEndMs: number, action: string = newWriteAction("event-time")) => {
      // Direct draft from the event's current fields with new times; the
      // adapter GET-modify-PUTs, so attendees/alarms/color are preserved.
      const draft: PimEventDraft = {
        title: e.title,
        allDay: false,
        start: { ts: newStartMs },
        end: { ts: Math.max(newStartMs + 60000, newEndMs) },
        location: e.location ?? undefined,
        // Description is left untouched on a pure time move (undefined): the
        // adapter GET-modify-PUT / PATCH preserves the remote body, so rich HTML
        // is never overwritten with the cached Markdown.
        color: e.color,
      };
      try {
        // The block lands at its new time with the drop — before anything is
        // awaited — and so do the blockers that mirror it (K3). A blocker that
        // is dragged asks first; a moved remote is said inside.
        await writeEvent(e, draft, null, "time", action);
      } catch (err) {
        reportWriteFailure(err, () => retryWrites.current?.reschedule(e, newStartMs, newEndMs, action));
      }
    },
    [writeEvent, reportWriteFailure]
  );

  const onEventMove = useCallback(
    (e: PimEventRow, newStartMs: number, newEndMs: number) => void rescheduleEvent(e, newStartMs, newEndMs),
    [rescheduleEvent]
  );
  const onEventResize = useCallback(
    (e: PimEventRow, newEndMs: number) => void rescheduleEvent(e, e.start.ts, newEndMs),
    [rescheduleEvent]
  );

  // ---- RSVP (accept/decline an invitation; provider-native scheduling) ------
  const respondToEventAs = useCallback(
    async (e: PimEventRow, response: "accepted" | "declined" | "tentative") => {
      const target = await targetFor(e.accountId);
      if (!target?.respondToEvent) {
        throw new Error(t("pim.rsvpUnsupported", { defaultValue: "Zu-/Absagen wird für dieses Konto nicht unterstützt." }));
      }
      const respond = target.respondToEvent.bind(target);
      const change = { kind: "update" as const, ref: e, patch: { selfResponse: response } };
      // The answer changes the event's etag; the view holds the new one (R2).
      await writeEventOptimistically(
        pendingEventWrites,
        change,
        () => respond({ calendarId: e.calendarId, uid: e.uid, etag: e.etag, href: e.href }, response),
        (written) => [change, ...etagStamp(e, written ? written.etag : undefined)],
      );
      refreshAfterWrite();
    },
    [targetFor, refreshAfterWrite, t]
  );

  // ---- quick colour set (context menu): set/clear the per-event colour without
  // opening the full dialog. A minimal draft leaves description/attendees/
  // recurrence undefined so the adapter GET-modify-PUT preserves them; passing
  // color:"" clears back to the calendar colour (same contract as the dialog).
  const setEventColor = useCallback(
    async (e: PimEventRow, color: string) => {
      const draft: PimEventDraft = {
        title: e.title,
        allDay: e.allDay,
        start: e.start,
        end: e.end,
        location: e.location ?? undefined,
        color,
      };
      try {
        const change = { kind: "update" as const, ref: e, patch: { color } };
        await writeEventOptimistically(
          pendingEventWrites,
          change,
          async () => {
            const target = await targetFor(e.accountId);
            if (!target) throw new Error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
            return target.updateEvent({ calendarId: e.calendarId, uid: e.uid, etag: e.etag, href: e.href }, draft);
          },
          // The new colour, and the etag it left the event with (R2).
          (written) => [change, ...etagStamp(e, written.etag)],
        );
      } catch (err) {
        if (err instanceof PimConflictError) {
          toast.info(t("pim.eventConflict", { defaultValue: "Der Termin wurde extern geändert — Ansicht aktualisiert." }));
          refresh();
          return;
        }
        reportWriteFailure(err, () => retryWrites.current?.color(e, color));
        return;
      }
      refreshAfterWrite();
    },
    [targetFor, refresh, refreshAfterWrite, reportWriteFailure, t]
  );

  // ---- quick create (feedback round 3: click/drag on an empty slot) --------

  const timedForm = useCallback(
    (dayKey: string, startMin: number, endMin: number, v: QuickCreateValues): EventFormValues => ({
      ...emptyEventForm(dayKey, v.calendarKey || defaultCalKey || ""),
      title: v.title,
      startTime: minutesToHHMM(startMin),
      endTime: minutesToHHMM(endMin),
      location: v.location,
    }),
    [defaultCalKey]
  );

  const onCreateSlot = useCallback(
    (dayKey: string, startMin: number, endMin: number, anchor: { x: number; y: number }) => {
      if (calendarOptions.length === 0) return;
      setSelectedDay(dayKey);
      setQuickCreate({ dayKey, startMin, endMin, anchor });
    },
    [calendarOptions.length]
  );

  const quickSave = useCallback(
    async (v: QuickCreateValues) => {
      const qc = quickCreate;
      if (!qc) return;
      setQuickCreate(null);
      const title = v.title.trim() || t("pim.untitledEvent", { defaultValue: "(ohne Titel)" });
      try {
        await submitEventForm(timedForm(qc.dayKey, qc.startMin, qc.endMin, { ...v, title }));
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [quickCreate, submitEventForm, timedForm, t]
  );

  const openMoreFromQuick = useCallback(
    (v: QuickCreateValues) => {
      const qc = quickCreate;
      if (!qc) return;
      setCreateInitial(timedForm(qc.dayKey, qc.startMin, qc.endMin, v));
      setQuickCreate(null);
      setEditState({ mode: "create" });
    },
    [quickCreate, timedForm]
  );

  /** Provider delete WITHOUT its own confirmation (callers confirm) — the
   * event and, where the user left the box ticked, its blockers (K3). */
  const performDelete = useCallback(
    async (e: PimEventRow, blockers: readonly ResolvedBlocker[] = []) => {
      let subject = e;
      let anyway = false;
      for (;;) {
        try {
          // Gone from view with the confirmation; a refusal brings it back.
          const report = await deleteEventWithBlockers(followDeps, subject, blockers, { anyway });
          reportBlockers(report, null);
        } catch (err) {
          if (err instanceof PimConflictError) {
            // Changed elsewhere for real - the provider already let a guard
            // that was merely behind pass (issue 119, R2). The person decides;
            // "delete anyway" deletes the state the provider just named.
            const ok = await appConfirm({
              title: t("pim.deleteEvent", { defaultValue: "Termin löschen" }),
              message: t("pim.eventChangedDeleteAnyway", { title: e.title, defaultValue: "„{{title}}“ wurde extern geändert. Trotzdem löschen?" }),
              kind: "danger",
              confirmLabel: t("common.delete", { defaultValue: "Löschen" }),
            });
            if (ok) {
              subject = { ...subject, etag: err.currentEtag };
              anyway = true;
              continue;
            }
          } else {
            reportWriteFailure(err, () => retryWrites.current?.remove(e, blockers), "delete");
          }
        }
        break;
      }
      refreshAfterWrite();
    },
    [followDeps, reportBlockers, refreshAfterWrite, reportWriteFailure, t]
  );

  useEffect(() => {
    retryWrites.current = {
      save: saveEventForm,
      reschedule: (e, startMs, endMs, action) => void rescheduleEvent(e, startMs, endMs, action),
      color: (e, color) => void setEventColor(e, color),
      remove: (e, blockers) => void performDelete(e, blockers),
      // Called for an undo (a new action) or for "Try again" (the action it repeats).
      apply: (e, draft, moveTo, shape, action = newWriteAction("event-undo")) =>
        void applyEventWrite(e, draft, moveTo, shape, false, action).catch((error) => reportWriteFailure(error, () => retryWrites.current?.apply(e, draft, moveTo, shape, action))),
      write: (e, draft, moveTo, shape, action = newWriteAction("event-write")) =>
        void writeEvent(e, draft, moveTo, shape, action).catch((error) => reportWriteFailure(error, () => retryWrites.current?.write(e, draft, moveTo, shape, action))),
    };
  }, [saveEventForm, rescheduleEvent, setEventColor, performDelete, applyEventWrite, writeEvent, reportWriteFailure]);

  /**
   * Deletes after asking what a deletion has to ask. An event with blockers
   * gets the dialog that also asks about them (K3); one without keeps the
   * plain confirmation — or none, where the series question already was it.
   */
  const deleteAsking = useCallback(
    async (e: PimEventRow, confirmed: boolean) => {
      const found = await resolveBlockers(followDeps, e, loadedEvents.current).catch(() => null);
      if (found && found.blockers.length > 0) {
        setDeletePrompt({ event: e, blockers: found.blockers });
        return;
      }
      if (!confirmed) {
        const ok = await appConfirm({
          title: t("pim.deleteEvent", { defaultValue: "Termin löschen" }),
          message: t("pim.deleteEventMsg", { defaultValue: "„{{title}}“ wird im Kalender des Anbieters gelöscht.", title: e.title }),
          kind: "danger",
        });
        if (!ok) return;
      }
      await performDelete(e);
    },
    [followDeps, performDelete, t]
  );

  const deleteEvent = useCallback((e: PimEventRow) => deleteAsking(e, false), [deleteAsking]);

  /** The answer to the question a moved or changed blocker asked (K3). */
  const onBlockerChoice = useCallback(
    async (choice: "blocker" | "source") => {
      const prompt = blockerPrompt;
      setBlockerPrompt(null);
      if (!prompt) return;
      const { blocker, source, draft, moveTo, shape, hold, action } = prompt;
      try {
        if (choice === "source") {
          // The event takes the change and every blocker — this one included —
          // follows it. Started before the hold is let go, so nothing flickers.
          const run = applyEventWrite(source, sourceDraftFromBlockerEdit(source, blocker, draft), null, shape, true, action);
          pendingEventWrites.drop(hold);
          await run;
          return;
        }
        const run = detachBlockerAndUpdate(depsFor(action), blocker, draft, { moveTo, source });
        pendingEventWrites.drop(hold);
        const out = await run;
        if (out.kind === "conflict") {
          toast.info(t("pim.eventConflict", { defaultValue: "Der Termin wurde extern geändert — Ansicht aktualisiert." }));
        } else {
          if (out.kind === "duplicate") toast.error(errorText(out.error));
        }
        refreshAfterWrite();
      } catch (error) {
        reportWriteFailure(error, () => retryWrites.current?.write(blocker, draft, moveTo, shape, action));
      }
    },
    [blockerPrompt, depsFor, applyEventWrite, refreshAfterWrite, reportWriteFailure, t]
  );

  const cancelBlockerPrompt = useCallback(() => {
    setBlockerPrompt((prompt) => {
      // Back to where the cache says it is: nothing was written.
      if (prompt) pendingEventWrites.drop(prompt.hold);
      return null;
    });
  }, []);

  // ---- series scope (stage 4): "only this event" vs. "all events" ---------

  const [seriesPrompt, setSeriesPrompt] = useState<{ action: "delete"; event: PimEventRow } | null>(null);
  // "Block in other calendars" (#1): the event being mirrored, or null.
  const [blockEvent, setBlockEvent] = useState<PimEventRow | null>(null);
  // Right-click context menu on an event (quick actions), or null.
  const [ctxMenu, setCtxMenu] = useState<{ event: PimEventRow; x: number; y: number } | null>(null);
  const [peekEvent, setPeekEvent] = useState<PimEventRow | null>(null);
  const openEventContextMenu = useCallback(
    (e: PimEventRow, at: { x: number; y: number }) => {
      if (isPendingEventUid(e.uid)) return;
      setCtxMenu({ event: e, x: at.x, y: at.y });
    },
    []
  );

  const resolveSeriesMaster = useCallback(
    async (e: PimEventRow): Promise<PimEventRow | null> => {
      if (!pimRuntime || !e.seriesMaster) return null;
      try {
        return await pimRuntime.cache.getEventByUid(e.accountId, e.calendarId, e.seriesMaster);
      } catch {
        return null;
      }
    },
    [pimRuntime]
  );

  const onSeriesScope = useCallback(
    async (scope: "this" | "all") => {
      const prompt = seriesPrompt;
      setSeriesPrompt(null);
      if (!prompt) return;
      const instance = prompt.event;
      // "all" targets the MASTER row (cache keeps it despite the day-grid
      // filtering it out); an unresolvable master degrades to an error toast.
      const provider = accounts.find((a) => a.id === instance.accountId)?.provider;
      const subject = scope === "this" ? instance : seriesDeleteSubject(instance, await resolveSeriesMaster(instance), provider);
      if (!subject) {
        toast.error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
        return;
      }
      // The scope dialog already confirmed the deletion.
      await deleteAsking(subject, true);
    },
    [seriesPrompt, resolveSeriesMaster, deleteAsking, accounts, t]
  );

  /**
   * The answer to "this one or all?" AFTER a save (S3). "This one" writes the
   * edited occurrence; "all" applies only the CHANGED fields onto the master,
   * so the series keeps its own start date and everything the user left alone.
   */
  const onSaveScope = useCallback(
    async (scope: "this" | "all") => {
      const prompt = savePrompt;
      setSavePrompt(null);
      if (!prompt) return;
      if (scope === "this") {
        saveEventForm(prompt.event, prompt.values);
        return;
      }
      const master = await resolveSeriesMaster(prompt.event);
      if (!master) {
        toast.error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
        return;
      }
      saveEventForm(master, applyEventChanges(eventFormFromEvent(master), prompt.values, prompt.changes));
    },
    [savePrompt, resolveSeriesMaster, saveEventForm, t]
  );

  /**
   * The EDIT path. Until S2 this was what a click did; now it is what the
   * preview's "Termin bearbeiten" does. On a series the scope question still
   * comes first — S3 moves it to the moment a change is saved.
   */
  const requestEdit = useCallback((e: PimEventRow) => {
    setPeekEvent(null);
    // The occurrence opens — always. Whether an edit applies to it alone or to
    // the whole series is a question about WRITING, and it is asked at save
    // time, where it can name what changed (S3).
    setEditState({ mode: "edit", event: e });
  }, []);

  /**
   * What a CLICK does (S2): open the preview. Reading an event is not editing
   * it, and a series is named rather than questioned.
   */
  const requestPreview = useCallback((e: PimEventRow) => {
    // An event the provider has not named yet has nothing to open: every
    // action in the preview writes against an id it does not have. It gets
    // one within the moment it takes the write to return.
    if (isPendingEventUid(e.uid)) return;
    setPeekEvent(e);
  }, []);

  useEffect(() => {
    if (!peekRequest) return;
    // A request whose appointment did not turn up in time goes stale: it never opens later out of the blue.
    if (Date.now() - peekRequest.at > CALENDAR_REQUEST_TTL_MS) {
      setPeekRequest(null);
      return;
    }
    const hit = events.find((e) => e.accountId === peekRequest.accountId && e.calendarId === peekRequest.calendarId && e.uid === peekRequest.uid && e.start.ts === peekRequest.startTs);
    if (!hit) return;
    setPeekRequest(null);
    requestPreview(hit);
  }, [peekRequest, events, requestPreview]);

  const requestDelete = useCallback(
    (e: PimEventRow) => {
      if (e.seriesMaster) setSeriesPrompt({ action: "delete", event: e });
      else void deleteEvent(e);
    },
    [deleteEvent]
  );

  const openMeetingNote = useCallback(
    async (e: PimEventRow) => {
      if (!vaultAdapter || !vaultPath) return;
      try {
        // Folder, template and rules are read by the vault-bound service; the
        // note itself comes from the builder the phone shares (E24).
        const res = await openMeetingNoteInVault(vaultPath, vaultAdapter, e);
        // Cancelled questions wrote nothing; the caret and the mark of a new note are set where it was made.
        if (!res) return;
        if (res.created) {
          if (indexer) await applyIndexChanges(indexer, { added: [res.path] }).catch(() => undefined);
          triggerFileTreeUpdate([res.path]);
          toast.info(t("pim.meetingNoteCreated", { defaultValue: "Meeting-Notiz erstellt: {{name}}", name: res.path.split("/").pop() }));
        }
        onOpenPath(res.path, true);
      } catch {
        toast.error(t("pim.meetingNoteFailed", { defaultValue: "Meeting-Notiz konnte nicht erstellt werden." }));
      }
    },
    [vaultAdapter, vaultPath, indexer, triggerFileTreeUpdate, onOpenPath, t]
  );

  /** A link in an event's description, or its Join button (E25): the system
   *  browser opens exactly the address the event carries. */
  const openEventUrl = useCallback(
    (url: string) => {
      openUrl(url).catch((err) => toast.error(t("dialogs.openWebLinkErrorMsg", { error: err })));
    },
    [t]
  );

  const viewMonth = viewDate.getMonth();

  // Agenda: upcoming days (events and/or due tasks) inside the rolling range.
  const agendaDays = useMemo(() => {
    if (viewMode !== "agenda") return [] as { key: string; events: PimEventRow[]; tasks: CalTask[] }[];
    const keys = new Set<string>([...byDay.keys(), ...(showTasks ? tasksByDay.keys() : [])]);
    return [...keys]
      .filter((k) => k >= todayKey)
      .sort()
      .map((k) => ({ key: k, events: byDay.get(k) ?? [], tasks: showTasks ? tasksByDay.get(k) ?? [] : [] }));
  }, [viewMode, byDay, tasksByDay, showTasks, todayKey]);

  const formatDayLong = useCallback(
    (key: string) => {
      const [y, m, d] = key.split("-").map(Number);
      return new Intl.DateTimeFormat(i18n.language, { weekday: "long", day: "numeric", month: "long" }).format(new Date(y, (m ?? 1) - 1, d ?? 1));
    },
    [i18n.language]
  );

  /** The full event card (times, location, meeting-note/edit/delete actions) —
   * shared between the month view's day pane and the agenda list. */
  // "Per Mail versenden" (mail-client E6): build an iCal REQUEST invite and open
  // the compose dialog with it attached, recipients pre-filled from the event's
  // attendees (rsvps emails, else the plain attendee list). The recipients' own
  // calendar apps handle the RSVP (iMIP); Plainva tracks replies only for events
  // it owns.
  const emailInvite = useCallback(
    async (e: PimEventRow) => {
      if (!vaultPath) return;
      try {
        const accounts = await listMailAccounts(vaultPath);
        if (accounts.length === 0) {
          toast.info(t("mail.empty", { defaultValue: "Kein E-Mail-Konto verbunden" }));
          return;
        }
        // The invitation leaves from the default mailbox (finding 2026-11-06,
        // M1) - the composer it opens starts there, so the organizer is the same.
        const sender = pickDefaultMailAccount(mailboxesSwitchedOn(accounts, await loadCloudAccounts(vaultPath).catch(() => [])), await loadDefaultMailAccount(vaultPath).catch(() => "")) ?? accounts[0];
        const ics = buildInviteIcs(e, { organizer: sender.user, stampMs: Date.now(), descriptionHtml: e.description ? markdownToHtml(e.description) : undefined });
        const timeText = e.allDay ? t("pim.allDay", { defaultValue: "Ganztägig" }) : formatTimeRange(e, i18n.language);
        const body = [e.title, timeText, e.location].filter(Boolean).join("\n");
        // Recipients = the event's invitees (the plain attendee list); the
        // organizer's own rsvp entry is deliberately not a recipient.
        const to = (e.attendees ?? []).join(", ");
        window.dispatchEvent(
          new CustomEvent("plainva-compose-mail", {
            detail: {
              subject: t("pim.inviteSubject", { defaultValue: "Einladung: {{title}}", title: e.title }),
              markdown: body,
              to,
              attachments: [{ name: "invite.ics", mime: "text/calendar; method=REQUEST; charset=UTF-8", contentBase64: utf8ToBase64(ics) }],
            },
          })
        );
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [vaultPath, t, i18n.language]
  );

  // "Block in other calendars" (#1): mirror the event into each chosen calendar
  // as a Busy placeholder or a full copy. A series is mirrored from its master
  // (start/end + recurrence) so the block recurs too.
  const blockInCalendars = useCallback(
    async (event: PimEventRow, selectedKeys: string[], mode: "busy" | "details") => {
      setBlockEvent(null);
      const master = event.seriesMaster ? await resolveSeriesMaster(event) : null;
      const source = master ?? event;
      const recurrence = master ? parseRRule(master.recurrence) : null;
      const busyLabel = t("pim.busyTitle", { defaultValue: "Beschäftigt" });
      const bd = buildBlockDraft(source, mode, busyLabel, recurrence);
      // Every failure keeps its reason (K9, finding 2026-09-03). Before, the
      // target builder swallowed any error into null and the write was caught
      // without binding the error - a missing scope, a calendar that is gone
      // and a dead network all read "could not block in X".
      const { ok, failed, created } = await runCalendarBlocks({
        keys: selectedKeys,
        labelFor: (key) => calName.get(key) || key,
        targetFor: async (accountId) => {
          const account = accounts.find((a) => a.id === accountId);
          if (!account || !pimRuntime) return { target: null, reason: t("pim.blockNoTarget", { defaultValue: "Konto nicht angemeldet" }) };
          try {
            return { target: await pimRuntime.syncTarget(account) };
          } catch (error) {
            return { target: null, reason: refusalReason(error) };
          }
        },
        draft: bd,
        mode,
        onCreated: (accountId, calId, res) => {
          // Shown until the cache has it, like every other written event (issue
          // 119). A recurring block expands at the provider; the overlay knows
          // its occurrences by their series and steps aside for them.
          showWrittenEvents(pendingEventWrites, [{ kind: "create", what: "blocker", row: { ...draftToRow(accountId, calId, res.uid, bd), etag: res.etag, href: res.href } }]);
        },
      });
      if (ok > 0) {
        toast.info(t("pim.blocked", { n: ok, defaultValue: "In {{n}} Kalender(n) blockiert" }));
        // The event learns of its blockers (K3): written to its own list at
        // the provider — not for an invitation of somebody else, which is not
        // the user's to write — and shown on the loaded rows at once.
        if (mayChangeEvent(source, writableAnyKeys)) void recordBlockers(followDeps, source, created);
        showWrittenEvents(
          pendingEventWrites,
          loadedEvents.current
            .filter((ev) => ev.accountId === source.accountId && ev.calendarId === source.calendarId && !ev.blockOf && blockLinkKey(ev) === source.uid)
            .map((ev) => ({ kind: "update" as const, ref: ev, patch: { blocks: uniqueBlockRefs([...(ev.blocks ?? []), ...created]) } })),
        );
        refreshAfterWrite();
      }
      if (failed.length > 0) {
        for (const failure of failed) logDiagnostic("calendar", `block in ${failure.label}: ${failure.reason}`);
        const cals = failed.map((failure) => `${failure.label} (${failure.reason})`).join(", ");
        const message = t("pim.blockFailedFor", { cals, defaultValue: "Konnte in {{cals}} nicht blockieren." });
        // A 401/403 is a right the token does not carry: the fix is a fresh
        // sign-in on that account, and the toast takes the reader there.
        const refused = failed.find(isAuthorizationFailure);
        if (refused) {
          toast.error(message, {
            label: t("cloudAccounts.reconnect"),
            run: () => window.dispatchEvent(new CustomEvent("plainva-open-sync-settings", { detail: { area: "cloudAccounts", accountId: refused.accountId } })),
          });
        } else {
          toast.error(message);
        }
      } else if (ok === 0) {
        toast.error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
      }
    },
    [resolveSeriesMaster, accounts, pimRuntime, refreshAfterWrite, calName, followDeps, writableAnyKeys, t]
  );

  /** The OTHER writable calendars (never the event's own) for the block dialog.
   * Unlike the create/move picker (`calendarOptions`), this deliberately drops
   * the `selected` VISIBILITY gate: you can block into a calendar you don't
   * currently show. Only read-only / disabled-account calendars are excluded. */
  const blockTargetsFor = useCallback(
    (e: PimEventRow) => {
      const own = `${e.accountId} ${e.calendarId}`;
      return calendars
        .filter((c) => !c.readOnly && enabledAccounts.has(c.accountId) && `${c.accountId} ${c.id}` !== own)
        .map((c) => ({
          value: `${c.accountId} ${c.id}`,
          label: accounts.length > 1 ? `${c.name} · ${accountLabel.get(c.accountId) ?? ""}` : c.name,
        }));
    },
    [calendars, enabledAccounts, accounts.length, accountLabel]
  );

  const calNameOf = (e: PimEventRow) => calName.get(`${e.accountId} ${e.calendarId}`) ?? "";

  /** The one-word state ("Abgesagt", "Offen", "Vielleicht") where a row has room
   * for it — the agenda. Confirmed events say nothing (report 2026-07-29 F7/F8). */
  const stateLabel = (e: PimEventRow) => {
    const key = eventStateLabelKey(eventVisualState(e), e);
    return key ? t(key) : null;
  };

  // ---- agenda: a dense timeline (date rail + compact rows) -----------------

  const agendaStartTime = (e: PimEventRow) =>
    formatClockTime(e.start.ts, { language: i18n.language });

  /** One compact agenda row: time · colour bar + title (+ location/attendee
   * meta) · calendar name. The whole row opens the edit dialog — the per-row
   * actions live in that dialog's ⋮ menu, keeping the timeline dense. */
  const agendaEventRow = (e: PimEventRow) => (
    <button
      key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
      type="button"
      onClick={() => requestPreview(e)}
      onContextMenu={(ev) => { ev.preventDefault(); openEventContextMenu(e, { x: ev.clientX, y: ev.clientY }); }}
      data-testid="calendar-event"
      data-state={eventVisualState(e)}
      className={`pv-rowhover ${eventStateClass("pv-evt", eventVisualState(e), e)}`}
      style={{
        ...eventColorVars(colorOf(e)),
        display: "grid",
        gridTemplateColumns: "58px 1fr auto",
        gap: 12,
        alignItems: "baseline",
        width: "100%",
        textAlign: "left",
        border: "none",
        cursor: "pointer",
        padding: "7px 8px",
        borderRadius: "var(--radius-md)",
        color: "var(--text-main)",
        // The row is text, not a block: the state shows on the mark and title,
        // so the shared fill is neutralised here.
        background: "transparent",
        backgroundImage: "none",
        boxShadow: "none",
        opacity: isPast(e) ? 0.5 : 1,
      }}
    >
      <span style={{ fontVariantNumeric: "tabular-nums", fontSize: "var(--text-xs)", color: "var(--text-muted)", fontFamily: "var(--font-mono, ui-monospace, monospace)" }}>
        {agendaStartTime(e)}
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ fontSize: "var(--text-sm)", fontWeight: 500, display: "flex", alignItems: "center", gap: 8 }}>
          <span
            aria-hidden
            className={`pv-evt-mark ${eventVisualState(e) === "confirmed" ? "" : `pv-evt-mark--${eventVisualState(e)}`}`}
            style={{ width: 4, height: 15, borderRadius: "var(--radius-pill)", flex: "0 0 auto" }}
          />
          {e.seriesMaster ? <Repeat size={ICON.meta} aria-label={t("pim.seriesTitle", { defaultValue: "Serientermin" })} style={{ flexShrink: 0 }} /> : null}
          {(e.blockOf || e.blockedIn?.length) ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock", { defaultValue: "Verknüpfter Kalenderblock" })} style={{ flexShrink: 0 }} /> : null}
          <span className="pv-evt-title" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{eventDisplayTitle(e.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}</span>
          {stateLabel(e) ? <span className="pv-evt-state" data-testid="calendar-event-state">{stateLabel(e)}</span> : null}
        </span>
        {e.location || (e.attendees?.length ?? 0) > 0 ? (
          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)", marginTop: 2, display: "flex", gap: 12, flexWrap: "wrap", paddingLeft: 12 }}>
            {e.location ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, overflowWrap: "anywhere" }}>
                <MapPin size={ICON.meta} style={{ flexShrink: 0 }} />
                {e.location}
              </span>
            ) : null}
            {(e.attendees?.length ?? 0) > 0 ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, color: "var(--text-faint)" }} aria-label={t("pim.attendees", { defaultValue: "Teilnehmer" })}>
                <Users size={ICON.meta} style={{ flexShrink: 0 }} />
                {e.attendees!.length}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
      <span style={{ fontSize: "var(--text-xs)", color: "var(--text-faint)", whiteSpace: "nowrap" }}>{calNameOf(e)}</span>
    </button>
  );

  /**
   * The tick-off control both calendar surfaces share. It is a real button that
   * stops the click from reaching the row — which would otherwise open the note
   * at the same time.
   *
   * The hit area differs by surface on purpose. In the agenda there is room for
   * a full touch target; a month cell is deliberately dense and derives how many
   * entries it shows from its measured line height, so forcing 44px there would
   * cost visible entries — the very overview that view exists for. It therefore
   * widens horizontally (where there IS room) and keeps the row height.
   *
   * Without a completion model the database cannot express "done", so the box
   * renders as a plain indicator rather than a control that does nothing.
   */
  const renderTaskCheckbox = (task: CalTask, size: number, dense = false) => {
    // The box as it stands — in progress and cancelled too, as on the phone.
    const icon = (
      <span style={{ display: "grid", placeItems: "center", color: task.done ? "var(--accent-color)" : task.due < todayKey ? "var(--warning-text)" : "var(--text-muted)" }}>
        <TaskStateIcon state={task.state} size={size} />
      </span>
    );
    if (task.source === "database" && !taskCompletion) return <span style={{ display: "grid", placeItems: "center" }}>{icon}</span>;
    return (
      <button
        type="button"
        data-testid="calendar-task-checkbox"
        aria-label={task.done ? t("tasks.open", { defaultValue: "Offen" }) : t("tasks.done", { defaultValue: "Erledigt" })}
        aria-pressed={task.done}
        onClick={(ev) => {
          ev.stopPropagation();
          toggleTaskFromCalendar(task);
        }}
        style={{
          display: "grid",
          placeItems: "center",
          background: "transparent",
          border: "none",
          padding: 0,
          margin: 0,
          minWidth: dense ? "var(--control-sm)" : "var(--touch-sm)",
          minHeight: dense ? undefined : "var(--touch-sm)",
          cursor: "pointer",
          borderRadius: "var(--radius-sm)",
        }}
      >
        {icon}
      </button>
    );
  };

  /** One agenda task row: checkbox · title · due pill. */
  const agendaTaskRow = (task: CalTask, dayKey: string) => {
    const [dy, dm, dd] = dayKey.split("-").map(Number);
    const dueLabel =
      dayKey === todayKey
        ? t("pim.dueToday", { defaultValue: "fällig heute" })
        : t("pim.dueOn", {
            defaultValue: "fällig {{date}}",
            date: new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "short" }).format(new Date(dy ?? 1970, (dm ?? 1) - 1, dd ?? 1)),
          });
    const tone = taskTone(task);
    // A container with role="button", NOT a <button>: the checkbox inside is
    // itself a button, and nesting buttons is invalid HTML — the same trap that
    // made the month cell's contents unclickable (issue #34, wave 2).
    return (
      <div
        key={task.id}
        role="button"
        tabIndex={0}
        onClick={() => openTask(task)}
        onKeyDown={(ev) => {
          if (ev.target !== ev.currentTarget) return;
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            openTask(task);
          }
        }}
        data-testid="calendar-task"
        className="pv-rowhover"
        style={{
          display: "grid",
          gridTemplateColumns: "58px 1fr auto",
          gap: 12,
          alignItems: "center",
          width: "100%",
          textAlign: "left",
          border: "none",
          cursor: "pointer",
          padding: "6px 8px",
          borderRadius: "var(--radius-md)",
          opacity: tone.opacity,
        }}
      >
        <span style={{ display: "grid", placeItems: "center" }}>
          {renderTaskCheckbox(task, ICON.ui)}
        </span>
        <span style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0, fontSize: "var(--text-sm)", color: tone.color, textDecoration: task.done ? "line-through" : "none" }}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{task.title}</span>
          {task.repeats ? <Repeat size={ICON.meta} aria-label={t("tasks.repeat", { defaultValue: "Wiederholung" })} style={{ flexShrink: 0, opacity: 0.7 }} /> : null}
        </span>
        <span style={{ fontSize: "var(--text-xs)", color: "var(--warning-text)", background: "var(--warning-bg)", padding: "1px 8px", borderRadius: "var(--radius-pill)", fontWeight: 600, whiteSpace: "nowrap" }}>
          {dueLabel}
        </span>
      </div>
    );
  };

  /** The shared time grid for the day / 3-day / week views and the month day
   * pane (feedback round 3). */
  const renderTimeGrid = (gridDaysArg: Date[], showColumnHeaders: boolean) => (
    <DayTimeGrid
      days={gridDaysArg}
      byDay={byDay}
      tasksByDay={showTasks ? tasksByDay : undefined}
      overlayByDay={overlayByDay}
      onOpenOverlay={(entry) => setPeekPath(entry.path)}
      onOverlayDragStart={setDraggingOverlay}
      onOverlayDragEnd={() => setDraggingOverlay(null)}
      onOverlayDropDay={(day) => {
        const entry = draggingOverlay;
        setDraggingOverlay(null);
        if (entry) void moveOverlayEntry(entry, day);
      }}
      overlayDragActive={!!draggingOverlay}
      colorOf={colorOf}
      calName={calNameOf}
      nowTs={nowTs}
      todayKey={todayKey}
      locale={i18n.language}
      canCreate={calendarOptions.length > 0}
      canEditEvent={canEditEvent}
      onEventClick={requestPreview}
      onEventContextMenu={openEventContextMenu}
      onOpenTask={openTask}
      renderTaskCheckbox={renderTaskCheckbox}
      taskTone={taskTone}
      onCreateSlot={onCreateSlot}
      onEventMove={onEventMove}
      onEventResize={onEventResize}
      showColumnHeaders={showColumnHeaders}
    />
  );

  if (accounts.length === 0) {
    return (
      <div data-testid="calendar-view" style={{ flex: 1, minHeight: 0, overflow: "auto", background: "var(--bg-primary)" }}>
        <EmptyState
          title={t("cloudAccounts.noServiceCalTitle")}
          icon={<CalendarRange size={ICON.empty} />}
          action={
            <Button
              variant="primary"
              onClick={() => window.dispatchEvent(new CustomEvent("plainva-open-sync-settings", { detail: { area: "cloudAccounts", connect: "calendar" } }))}
              data-testid="calendar-open-settings"
            >
              {t("cloudAccounts.openArea")}
            </Button>
          }
        >
          {t("cloudAccounts.noServiceCalBody")}
        </EmptyState>
      </div>
    );
  }

  return (
    <div data-testid="calendar-view" onWheel={onPageWheel} style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--bg-primary)" }}>
      {/* Header: view segment + period navigation + status + refresh */}
      <div className="pv-appbar">
        {viewMode !== "agenda" && (
          <IconButton label={t("pim.prevPeriod", { defaultValue: "Zurück" })} onClick={() => navPeriod(-1)} data-testid="calendar-prev">
            <ChevronLeft size={ICON.ui} />
          </IconButton>
        )}
        {/* The title IS the date jump (plan Kalender 2026-09-10, P2): a
            button that opens the shared picker; a picked day goes through the
            same applyDay as the sidebar hand-off, so every view lands right. */}
        <DateJumpTrigger
          label={periodTitle}
          open={jumpOpen}
          onClick={() => setJumpOpen((o) => !o)}
          tip={t("calendar.jumpToDate", { defaultValue: "Zu Datum springen" })}
          testId="calendar-month-title"
          buttonRef={titleRef}
          className="pv-cal-title"
        />
        <DateJumpPopover open={jumpOpen} anchorRef={titleRef} onClose={closeJump} ariaLabel={t("calendar.jumpToDate", { defaultValue: "Zu Datum springen" })} testId="calendar-jump-picker">
          <DateJumpPicker
            value={selectedDay}
            weekStart={weekStartDay}
            loadMarkedDays={loadDailyDays}
            marksRevision={fileTreeVersion}
            onOpenDailyNote={(key) => { setJumpOpen(false); void openDailyNote(new Date(`${key}T00:00:00`)); }}
            band={
              (viewMode === "week" || viewMode === "3day") && gridDays.length > 0
                ? { from: calendarDay(gridDays[0]), to: calendarDay(gridDays[gridDays.length - 1]) }
                : null
            }
            onPick={(key) => { applyDay(key); setJumpOpen(false); titleRef.current?.focus(); }}
            onToday={() => { applyDay(calendarDay(new Date())); setJumpOpen(false); titleRef.current?.focus(); }}
            onClose={() => { setJumpOpen(false); titleRef.current?.focus(); }}
            autoFocus
            showWeekNumbers={showWeeks}
            footer={<WeekNumbersToggle weekStart={weekStartDay} />}
            testId="calendar-jump"
          />
        </DateJumpPopover>
        {viewMode !== "agenda" && (
          <IconButton label={t("pim.nextPeriod", { defaultValue: "Weiter" })} onClick={() => navPeriod(1)} data-testid="calendar-next">
            <ChevronRight size={ICON.ui} />
          </IconButton>
        )}
        <Button
          variant="ghost"
          onClick={() => {
            setViewDate(startOfMonth(new Date()));
            setSelectedDay(calendarDay(new Date()));
          }}
        >
          {t("calendar.today", { defaultValue: "Heute" })}
        </Button>
        <div style={{ marginLeft: "var(--space-2)" }}>
          <Segmented<CalViewMode>
            ariaLabel={t("pim.viewSwitch", { defaultValue: "Kalenderansicht" })}
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: "day", label: t("pim.viewDay", { defaultValue: "Tag" }), testId: "calendar-mode-day" },
              { value: "3day", label: t("pim.view3Day", { defaultValue: "3 Tage" }), testId: "calendar-mode-3day" },
              { value: "week", label: t("pim.viewWeek", { defaultValue: "Woche" }), testId: "calendar-mode-week" },
              { value: "month", label: t("pim.viewMonth", { defaultValue: "Monat" }), testId: "calendar-mode-month" },
              { value: "agenda", label: t("pim.viewAgenda", { defaultValue: "Agenda" }), testId: "calendar-mode-agenda" },
            ]}
          />
        </div>
        <span style={{ flex: 1 }} />
        {/* A failed cycle is said once, in the line under this bar
            (`CalendarSyncNotice`): which account, since when, why. The chip
            that used to stand here said the same in two words, beside it —
            and the phone never had it (Sammelplan § 3.43). */}
        {status.status === "syncing" && (
          <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>{t("pim.syncing", { defaultValue: "Aktualisiere…" })}</span>
        )}
        <IconButton
          label={t("pim.showTasks", { defaultValue: "Aufgaben anzeigen" })}
          onClick={() => setShowTasks((v) => !v)}
          aria-pressed={showTasks}
          data-testid="calendar-toggle-tasks"
        >
          <ListChecks size={ICON.ui} style={{ color: showTasks ? "var(--accent-color)" : undefined }} />
        </IconButton>
        {viewMode !== "month" && viewMode !== "agenda" && calendarOptions.length > 0 && (
          <IconButton label={t("pim.newEvent", { defaultValue: "Neuer Termin" })} onClick={() => setEditState({ mode: "create" })} data-testid="calendar-new-event-top">
            <Plus size={ICON.ui} />
          </IconButton>
        )}
        <IconButton label={t("pim.refreshNow", { defaultValue: "Jetzt aktualisieren" })} onClick={refresh} data-testid="calendar-refresh">
          <RefreshCw size={ICON.ui} />
        </IconButton>
      </div>

      {/* Who is not being synced, since when and why (K1). The events stay
          where they are — this line is what tells them apart from fresh ones. */}
      <CalendarSyncNotice problems={syncProblems} onRetry={refresh} busy={status.status === "syncing"} />

      {showTasks && taskError && (
        <p
          data-testid="calendar-tasks-error"
          style={{ margin: 0, padding: "var(--space-2) var(--space-3)", fontSize: "var(--text-sm)", color: "var(--error-text)" }}
        >
          {t("common.loadFailed", { message: taskError })}
        </p>
      )}

      {/* The "show" bar (S18): database views that can join the picture. The
          chips stay DASHED whether on or off — the outline is what says "these
          are notes, not appointments", and it must not disappear the moment one
          is switched on. */}
      {overlayCands.length > 0 && (
        <div className="pv-overlaybar" data-testid="calendar-overlay-bar">
          <span className="pv-overlaybar-label">{t("pim.overlayShow", { defaultValue: "Einblenden:" })}</span>
          {overlayCands.map((c) => {
            const key = overlayKey(c);
            const on = overlayKeys.includes(key);
            return (
              <button
                key={key}
                type="button"
                className={`pv-overlaychip${on ? " is-on" : ""}`}
                aria-pressed={on}
                data-testid={`calendar-overlay-${key}`}
                onClick={() => toggleOverlay(key)}
              >
                <Diamond size={ICON.meta} aria-hidden />
                {c.label}
              </button>
            );
          })}
        </div>
      )}

      <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
        {viewMode === "month" && (
        <>
        {/* Month grid */}
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", padding: "var(--space-2)" }}>
          <div style={{ display: "grid", gridTemplateColumns: monthColumns, gap: 2, flexShrink: 0 }}>
            {showWeeks && (
              <div style={{ textAlign: "end", fontSize: "var(--text-xs)", color: "var(--text-faint)", padding: "2px var(--space-1) 2px 0" }}>{t("calendar.weekShort")}</div>
            )}
            {weekdayNames.map((w) => (
              <div key={w} style={{ textAlign: "center", fontSize: "var(--text-xs)", color: "var(--text-muted)", padding: "2px 0" }}>
                {w}
              </div>
            ))}
          </div>
          <div
            ref={monthGridRef}
            data-testid="calendar-grid"
            style={{ display: "grid", gridTemplateColumns: monthColumns, gridAutoRows: "minmax(72px, 1fr)", gap: 2, flex: 1, minHeight: 0 }}
          >
            {monthWeeks !== null && <MonthWeekColumn weeks={monthWeeks} />}
            {cells.map((cell, cellIndex) => {
              const key = calendarDay(cell);
              // A spanning event is drawn ONCE as a bar across the row, so the
              // cells it passes through must not repeat it (S5).
              const list = (byDay.get(key) ?? []).filter((e) => !spannedEvents.has(e));
              const dayTaskList = showTasks ? tasksByDay.get(key) ?? [] : [];
              const dayOverlay = overlayByDay.get(key) ?? [];
              // The bars sit above the chips and eat into the cell's lines.
              const lanes = monthSpans[Math.floor(cellIndex / 7)]?.laneCount ?? 0;
              const cellLines = Math.max(1, maxCellItems - lanes);
              // Events fill the available lines first; remaining lines show tasks.
              const shownEvents = list.slice(0, cellLines);
              const shownTasks = dayTaskList.slice(0, Math.max(0, cellLines - shownEvents.length));
              const shownOverlay = dayOverlay.slice(0, Math.max(0, cellLines - shownEvents.length - shownTasks.length));
              const overflow =
                list.length + dayTaskList.length + dayOverlay.length - shownEvents.length - shownTasks.length - shownOverlay.length;
              const inMonth = cell.getMonth() === viewMonth;
              const isToday = key === todayKey;
              const isSelected = key === selectedDay;
              return (
                // A container, not a <button> (issue #34): the event and task
                // rows inside are themselves clickable, and a button inside a
                // button is invalid HTML. Keyboard behaviour is kept by hand —
                // the cell stays one tab stop that selects the day, the rows
                // are their own stops.
                <div
                  key={key}
                  role="button"
                  tabIndex={0}
                  aria-label={cell.toLocaleDateString(i18n.language, { dateStyle: "full" })}
                  data-testid={`calendar-day-${key}`}
                  onClick={() => setSelectedDay(key)}
                  // Dragging an overlay entry onto another day writes its date
                  // column (plan P9a). Only overlay entries are draggable, so a
                  // cell that never sees one behaves exactly as before.
                  onDragOver={draggingOverlay ? (ev) => ev.preventDefault() : undefined}
                  onDrop={
                    draggingOverlay
                      ? (ev) => {
                          ev.preventDefault();
                          const entry = draggingOverlay;
                          setDraggingOverlay(null);
                          void moveOverlayEntry(entry, key);
                        }
                      : undefined
                  }
                  onKeyDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedDay(key);
                    }
                  }}
                  style={{
                    // Explicit placement, because the bars below are placed
                    // explicitly too — and a grid flows its AUTO-placed items
                    // around occupied slots. Left to auto-placement the cells
                    // would shuffle past every bar, and the day numbers would
                    // drift out from under their own dates.
                    gridRow: Math.floor(cellIndex / 7) + 1,
                    gridColumn: (cellIndex % 7) + 1 + weekCol,
                    border: isSelected ? "1px solid var(--accent-color)" : "1px solid var(--border-color-light)",
                    borderRadius: "var(--radius-sm)",
                    background: isSelected ? "var(--bg-hover)" : "var(--bg-primary)",
                    padding: "3px 4px",
                    textAlign: "left",
                    display: "flex",
                    flexDirection: "column",
                    gap: 2,
                    minWidth: 0,
                    overflow: "hidden",
                    cursor: "pointer",
                    opacity: inMonth ? 1 : 0.45,
                  }}
                >
                  <span
                    data-testid={`calendar-day-number-${key}`}
                    style={{
                      fontSize: "var(--text-xs)",
                      fontWeight: isToday ? 700 : 400,
                      color: isToday ? "var(--accent-color)" : "var(--text-muted)",
                    }}
                  >
                    {cell.getDate()}
                  </span>
                  {lanes > 0 ? <span aria-hidden style={{ height: lanes * MONTH_BAR_H, flexShrink: 0 }} /> : null}
                  {/* Every row opens its own object (issue #34): an event its
                      dialog, a task its note. The free area of the cell and the
                      "+n" line keep opening the day. */}
                  {shownEvents.map((e) => (
                    <button
                      type="button"
                      key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
                      data-testid="calendar-month-event"
                      data-state={eventVisualState(e)}
                      className={eventStateClass("pv-evt", eventVisualState(e), e)}
                      onClick={(ev) => { ev.stopPropagation(); requestPreview(e); }}
                      onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); openEventContextMenu(e, { x: ev.clientX, y: ev.clientY }); }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 3,
                        border: "none",
                        // A month row is text: the dot and the title carry the
                        // state, so the shared fill stays off here.
                        background: "transparent",
                        backgroundImage: "none",
                        boxShadow: "none",
                        ...eventColorVars(colorOf(e)),
                        padding: 0,
                        textAlign: "left",
                        cursor: "pointer",
                        font: "inherit",
                        fontSize: "var(--text-xs)",
                        color: "var(--text-main)",
                        whiteSpace: "nowrap",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        minWidth: 0,
                        opacity: isPast(e) ? 0.5 : 1,
                      }}
                    >
                      <span
                        aria-hidden
                        className={`pv-evt-mark ${eventVisualState(e) === "confirmed" ? "" : `pv-evt-mark--${eventVisualState(e)}`}`}
                        style={{ width: 6, height: 6, borderRadius: "var(--radius-pill)", flexShrink: 0 }}
                      />
                      {(e.blockOf || e.blockedIn?.length) ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock", { defaultValue: "Verknüpfter Kalenderblock" })} style={{ flexShrink: 0 }} /> : null}
                      <span className="pv-evt-title" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{eventDisplayTitle(e.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}</span>
                    </button>
                  ))}
                  {shownTasks.map((task) => {
                    const tone = taskTone(task);
                    return (
                      <div
                        key={`task-${task.id}`}
                        role="button"
                        tabIndex={0}
                        data-testid="calendar-month-task"
                        onClick={(ev) => { ev.stopPropagation(); openTask(task); }}
                        onKeyDown={(ev) => {
                          if (ev.target !== ev.currentTarget) return;
                          if (ev.key === "Enter" || ev.key === " ") {
                            ev.preventDefault();
                            ev.stopPropagation();
                            openTask(task);
                          }
                        }}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 3,
                          border: "none",
                          background: "transparent",
                          padding: 0,
                          textAlign: "left",
                          cursor: "pointer",
                          font: "inherit",
                          fontSize: "var(--text-xs)",
                          color: tone.color,
                          opacity: tone.opacity,
                          textDecoration: task.done ? "line-through" : "none",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          minWidth: 0,
                        }}
                      >
                        {renderTaskCheckbox(task, ICON.meta, true)}
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{task.title}</span>
                        {task.repeats ? <Repeat size={ICON.meta} aria-label={t("tasks.repeat", { defaultValue: "Wiederholung" })} style={{ flexShrink: 0, opacity: 0.7 }} /> : null}
                      </div>
                    );
                  })}
                  {shownOverlay.map((entry) => (
                    // A note, drawn as one: dashed edge, diamond, and the view
                    // it came from in the tooltip. Never a filled event chip.
                    <div
                      key={`ov-${entry.basePath}-${entry.path}`}
                      role="button"
                      tabIndex={0}
                      className="pv-overlay-entry"
                      data-testid="calendar-overlay-entry"
                      data-tip={entry.source}
                      draggable
                      onDragStart={(ev) => {
                        ev.stopPropagation();
                        setDraggingOverlay(entry);
                      }}
                      onDragEnd={() => setDraggingOverlay(null)}
                      onClick={(ev) => { ev.stopPropagation(); setPeekPath(entry.path); }}
                      onKeyDown={(ev) => {
                        if (ev.target !== ev.currentTarget) return;
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          ev.stopPropagation();
                          setPeekPath(entry.path);
                        }
                      }}
                    >
                      <Diamond size={ICON.meta} aria-hidden style={{ flexShrink: 0 }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{entry.title}</span>
                    </div>
                  ))}
                  {overflow > 0 ? (
                    <span style={{ fontSize: "var(--text-xs)", color: "var(--text-muted)" }}>+{overflow}</span>
                  ) : null}
                </div>
              );
            })}
            {/* The bars live in the SAME grid as the cells, placed by row and
                column span. That is what makes them one element: a single node
                the reader clicks, not a chip per day pretending to be a chain.
                They sit above the cell (zIndex) but leave the rest of it
                clickable, so the free area still opens the day. */}
            {monthSpans.flatMap((week, weekIndex) =>
              week.bars.map((bar) => (
                <button
                  type="button"
                  key={`span-${weekIndex}-${bar.event.accountId}-${bar.event.calendarId}-${bar.event.uid}-${bar.event.start.ts}`}
                  data-testid="calendar-month-span"
                  data-clipped-start={bar.clippedStart ? "1" : undefined}
                  data-clipped-end={bar.clippedEnd ? "1" : undefined}
                  data-state={eventVisualState(bar.event)}
                  className={eventStateClass("pv-evt", eventVisualState(bar.event), bar.event)}
                  data-tip={eventDisplayTitle(bar.event.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}
                  onClick={(ev) => { ev.stopPropagation(); requestPreview(bar.event); }}
                  onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); openEventContextMenu(bar.event, { x: ev.clientX, y: ev.clientY }); }}
                  style={{
                    gridRow: weekIndex + 1,
                    gridColumn: `${bar.startCol + 1 + weekCol} / span ${bar.endCol - bar.startCol + 1}`,
                    alignSelf: "start",
                    // Clear the day number, then stack by lane.
                    marginTop: 20 + bar.lane * MONTH_BAR_H,
                    marginInline: 3,
                    border: "none",
                    height: MONTH_BAR_H - 3,
                    ...eventColorVars(colorOf(bar.event)),
                    // A clipped edge is cut straight — that is how the reader
                    // sees "this continues" without the title being repeated.
                    borderStartStartRadius: bar.clippedStart ? 0 : "var(--radius-xs)",
                    borderEndStartRadius: bar.clippedStart ? 0 : "var(--radius-xs)",
                    borderStartEndRadius: bar.clippedEnd ? 0 : "var(--radius-xs)",
                    borderEndEndRadius: bar.clippedEnd ? 0 : "var(--radius-xs)",
                    marginInlineStart: bar.clippedStart ? 0 : 3,
                    marginInlineEnd: bar.clippedEnd ? 0 : 3,
                    display: "flex",
                    alignItems: "center",
                    gap: 3,
                    padding: "0 5px",
                    textAlign: "left",
                    cursor: "pointer",
                    font: "inherit",
                    fontSize: "var(--text-xs)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    minWidth: 0,
                    opacity: isPast(bar.event) ? 0.5 : 1,
                  }}
                >
                  {/* Only the FIRST row carries the label. Repeating it in every
                      week is precisely the chain this replaces. */}
                  {!bar.clippedStart ? (
                    <span className="pv-evt-title" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                      {eventDisplayTitle(bar.event.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}
                    </span>
                  ) : null}
                </button>
              )),
            )}
          </div>
        </div>

        {/* Day pane: single-day time grid for the selected day — wide enough to
            read event titles and times comfortably (maintainer: give it more room). */}
        <div
          data-testid="calendar-day-pane"
          style={{ width: 360, flexShrink: 0, borderLeft: "1px solid var(--border-color-light)", display: "flex", flexDirection: "column", minHeight: 0 }}
        >
          <div className="pv-appbar">
            <h3 style={{ margin: 0, fontSize: "var(--text-sm)", fontWeight: 600, flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dayTitle}</h3>
            {calendarOptions.length > 0 && (
              <IconButton
                label={t("pim.newEvent", { defaultValue: "Neuer Termin" })}
                onClick={() => setEditState({ mode: "create" })}
                data-testid="calendar-new-event"
              >
                <Plus size={ICON.ui} />
              </IconButton>
            )}
          </div>
          {renderTimeGrid([selectedDate], false)}
        </div>
        </>
        )}

        {(viewMode === "day" || viewMode === "3day" || viewMode === "week") &&
          renderTimeGrid(gridDays, viewMode !== "day")}

        {viewMode === "agenda" && (
          <div data-testid="calendar-agenda" style={{ flex: 1, minWidth: 0, overflow: "auto" }}>
            {agendaDays.length === 0 ? (
              <EmptyState>{t("pim.agendaEmpty", { defaultValue: "Keine anstehenden Termine." })}</EmptyState>
            ) : (
              agendaDays.map(({ key, events: evs, tasks: tks }, gi) => {
                const [yy, mm, dd] = key.split("-").map(Number);
                const dateObj = new Date(yy ?? 1970, (mm ?? 1) - 1, dd ?? 1);
                const isToday = key === todayKey;
                const isTomorrow = key === tomorrowKey;
                const kicker = isToday
                  ? t("pim.agendaToday", { defaultValue: "Heute" })
                  : isTomorrow
                    ? t("pim.agendaTomorrow", { defaultValue: "Morgen" })
                    : new Intl.DateTimeFormat(i18n.language, { weekday: "short" }).format(dateObj);
                const subline =
                  isToday || isTomorrow
                    ? new Intl.DateTimeFormat(i18n.language, { weekday: "long" }).format(dateObj)
                    : new Intl.DateTimeFormat(i18n.language, { month: "long" }).format(dateObj);
                const timed = evs.filter((e) => !e.allDay);
                const allDay = evs.filter((e) => e.allDay);
                const countParts = [`${evs.length} ${t("pim.eventsLabel", { defaultValue: "Termine" })}`];
                if (tks.length > 0) countParts.push(`${tks.length} ${t("tasks.title", { defaultValue: "Aufgaben" })}`);
                return (
                  <div
                    key={key}
                    data-testid="agenda-day"
                    style={{ display: "grid", gridTemplateColumns: "92px 1fr", borderTop: gi > 0 ? "1px solid var(--border-color-light)" : "none" }}
                  >
                    {/* date rail */}
                    <div style={{ padding: "14px 6px 14px 16px" }}>
                      <div style={{ fontSize: "var(--text-xs)", letterSpacing: ".06em", textTransform: "uppercase", color: "var(--text-faint)", fontWeight: 700 }}>{kicker}</div>
                      <div style={{ fontSize: "var(--text-headline)", fontWeight: 700, lineHeight: 1.05, letterSpacing: "-.02em", color: isToday ? "var(--accent-color)" : "var(--text-main)" }}>{dd}</div>
                      <div style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)" }}>{subline}</div>
                      <div style={{ marginTop: 8, fontSize: "var(--text-xs)", color: "var(--text-faint)" }}>{countParts.join(" · ")}</div>
                    </div>
                    {/* events + tasks along the spine */}
                    <div style={{ padding: "12px 16px 14px 20px", borderLeft: "1px solid var(--border-color-light)", minWidth: 0 }}>
                      {allDay.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                          {allDay.map((e) => (
                            <button
                              key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
                              type="button"
                              onClick={() => requestPreview(e)}
                              onContextMenu={(ev) => { ev.preventDefault(); openEventContextMenu(e, { x: ev.clientX, y: ev.clientY }); }}
                              data-testid="agenda-allday"
                              data-state={eventVisualState(e)}
                              className={`${eventStateClass("pv-evt", eventVisualState(e), e)} pv-evt--soft`}
                              style={{
                                fontSize: "var(--text-xs)",
                                padding: "2px 9px",
                                borderRadius: "var(--radius-pill)",
                                fontWeight: 600,
                                border: "none",
                                cursor: "pointer",
                                ...eventColorVars(colorOf(e)),
                                opacity: isPast(e) ? 0.55 : 1,
                                maxWidth: "100%",
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                            >
                              <span className="pv-evt-title">{eventDisplayTitle(e.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {timed.map(agendaEventRow)}
                      {tks.map((tk) => agendaTaskRow(tk, key))}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>

      {quickCreate && (
        <QuickCreatePopover
          anchor={quickCreate.anchor}
          dateLabel={formatDayLong(quickCreate.dayKey)}
          timeLabel={formatMinuteRange(quickCreate.startMin, quickCreate.endMin, { language: i18n.language })}
          calendarOptions={calendarOptions}
          initialCalendarKey={defaultCalKey}
          onCancel={() => setQuickCreate(null)}
          onSave={(v) => void quickSave(v)}
          onMore={openMoreFromQuick}
        />
      )}
      {editState && (
        <EventEditModal
          mode={editState.mode}
          initial={
            editState.mode === "edit" && editState.event
              ? eventFormFromEvent(editState.event)
              : createInitial ?? emptyEventForm(selectedDay, defaultCalKey)
          }
          calendarOptions={editCalendarOptions}
          noteLinks={queryService ? { listNotes: () => queryService.listNotes(), vaultName: vaultPath ? vaultLabel(vaultPath) : null } : undefined}
          onCancel={() => { setEditState(null); setCreateInitial(null); seedSaved.current = null; }}
          onSubmit={submitEventForm}
          onMeetingNote={
            editState.mode === "edit" && editState.event
              ? () => { const ev = editState.event!; setEditState(null); void openMeetingNote(ev); }
              : undefined
          }
          onDelete={
            editState.mode === "edit" && editState.event
              ? () => { const ev = editState.event!; setEditState(null); requestDelete(ev); }
              : undefined
          }
          onBlock={
            editState.mode === "edit" && editState.event && writableAnyCount > 1
              ? () => { const ev = editState.event!; setEditState(null); setBlockEvent(ev); }
              : undefined
          }
          onEmailInvite={
            editState.mode === "edit" && editState.event
              ? () => { const ev = editState.event!; setEditState(null); void emailInvite(ev); }
              : undefined
          }
          rsvps={editState.mode === "edit" ? editState.event?.rsvps : undefined}
          selfResponse={editState.mode === "edit" ? editState.event?.selfResponse : undefined}
          onRespond={
            editState.mode === "edit" && editState.event
              ? (response) => respondToEventAs(editState.event!, response)
              : undefined
          }
        />
      )}
      {savePrompt && (
        <SeriesScopeModal
          action="save"
          eventTitle={savePrompt.event.title}
          changes={savePrompt.changes}
          onPick={(scope) => void onSaveScope(scope)}
          onCancel={() => setSavePrompt(null)}
        />
      )}
      {seriesPrompt && (
        <SeriesScopeModal
          action={seriesPrompt.action}
          eventTitle={seriesPrompt.event.title}
          onPick={(scope) => void onSeriesScope(scope)}
          onCancel={() => setSeriesPrompt(null)}
        />
      )}
      {blockerPrompt && (
        <BlockerChangeModal
          kind={blockerPrompt.shape === "time" ? "move" : "edit"}
          blockerCalendar={calNameOf(blockerPrompt.blocker)}
          sourceTitle={eventDisplayTitle(blockerPrompt.source.title, t("pim.untitledEvent", { defaultValue: "(ohne Titel)" }))}
          sourceCalendar={calNameOf(blockerPrompt.source)}
          canChangeSource={mayChangeEvent(blockerPrompt.source, writableAnyKeys)}
          onPick={(choice) => void onBlockerChoice(choice)}
          onCancel={cancelBlockerPrompt}
        />
      )}
      {deletePrompt && (
        <DeleteWithBlockersModal
          eventTitle={deletePrompt.event.title}
          blockerCount={deletePrompt.blockers.length}
          blockerCalendars={[...new Set(deletePrompt.blockers.map((b) => calName.get(`${b.ref.accountId} ${b.ref.calendarId}`) || b.ref.calendarId))].join(", ")}
          onConfirm={(alsoBlockers) => {
            const prompt = deletePrompt;
            setDeletePrompt(null);
            void performDelete(prompt.event, alsoBlockers ? prompt.blockers : []);
          }}
          onCancel={() => setDeletePrompt(null)}
        />
      )}
      {blockEvent && (
        <BlockCalendarsModal
          eventTitle={blockEvent.title}
          calendars={blockTargetsFor(blockEvent)}
          isSeries={!!blockEvent.seriesMaster}
          onConfirm={(keys, mode) => void blockInCalendars(blockEvent, keys, mode)}
          onCancel={() => setBlockEvent(null)}
        />
      )}
      {peekEvent && (
        <EventPeek
          event={peekEvent}
          rows={events}
          calendarName={calNameOf(peekEvent)}
          color={peekEvent.color}
          onClose={() => setPeekEvent(null)}
          onEdit={() => requestEdit(peekEvent)}
          onMeetingNote={() => void openMeetingNote(peekEvent)}
          onEmailInvite={() => void emailInvite(peekEvent)}
          onDelete={() => { setPeekEvent(null); requestDelete(peekEvent); }}
          resolveSeriesMaster={resolveSeriesMaster}
          onSetColor={canEditEvent(peekEvent) ? (hex) => void setEventColor(peekEvent, hex) : undefined}
          onRespond={
            peekEvent.selfResponse
              ? (r) => void respondToEventAs(peekEvent, r).catch((err) => toast.error(errorText(err)))
              : undefined
          }
          onBlock={writableAnyCount > 1 ? () => { setPeekEvent(null); setBlockEvent(peekEvent); } : undefined}
          onOpenUrl={openEventUrl}
        />
      )}
      {ctxMenu && (
        <EventContextMenu
          event={ctxMenu.event}
          at={{ x: ctxMenu.x, y: ctxMenu.y }}
          onClose={() => setCtxMenu(null)}
          onEdit={() => requestEdit(ctxMenu.event)}
          onMeetingNote={() => void openMeetingNote(ctxMenu.event)}
          onEmailInvite={() => void emailInvite(ctxMenu.event)}
          onDelete={() => requestDelete(ctxMenu.event)}
          onSetColor={canEditEvent(ctxMenu.event) ? (hex) => void setEventColor(ctxMenu.event, hex) : undefined}
          onRespond={
            ctxMenu.event.selfResponse
              ? (r) => void respondToEventAs(ctxMenu.event, r).catch((err) => toast.error(errorText(err)))
              : undefined
          }
          onBlock={writableAnyCount > 1 ? () => setBlockEvent(ctxMenu.event) : undefined}
        />
      )}
      {peekPath && (
        <BasePeekModal
          path={peekPath}
          onClose={() => setPeekPath(null)}
          onMaximize={(p) => { onOpenPath(p, true); setPeekPath(null); }}
        />
      )}
    </div>
  );
}
