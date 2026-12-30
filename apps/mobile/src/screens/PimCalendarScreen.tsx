import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ChevronLeft, ChevronRight, Diamond, Link2, ListChecks, RefreshCw, CalendarPlus } from "lucide-react";
import { SheetGrip } from "../components/SheetGrip";
import { haptics } from "../services/haptics";
import { AreaBoundary, chunkWeeks, dayRangeLabel, formatTime, formatHourMark, formatMinuteOfDay, eventDayKeys, existingDailyNoteDays, layoutSpanningEvents, buildContiguousDays, Button, DateJumpPicker, EmptyState, eventColorVars, eventStateClass, eventStateLabelKey, eventVisualState, ICON, IconButton, blockHeightPx, layoutDayEvents, minutesInDay, nextLaneStartMin, minutesToPx, pxToMinutes, Segmented, snapMinutes, startOfMonth, useWeekStartDay, buildMonthCells, isoWeekLabel, isoWeeksForCells, useShowWeekNumbers, weekNumbersShown, WeekNumbersToggle, buildWeekCells, toast, Chip, loadBaseOverlay, overlayCandidates, overlayKey, type OverlayCandidate, type OverlayEntry , partitionStatus, statusLabel, ScrollEdge, fillAllDayRoom, planAllDayRows, CalendarSyncNotice, hiddenBeyondDots, syncProblemsFor, dueRowsByDay, isOpenState, setPendingSearchJump, TaskStateIcon, errorText, type PlannerRow, formatDate } from "@plainva/ui";
import { addLocalDays, CALENDAR_GOTO_EVENT, consumePendingCalendarDay, localDayEnd, msAtDayMinute } from "@plainva/ui";
import type { PimEventRow, PimSyncProblem } from "@plainva/core";
import { isoOf } from "../lib/dates";
import { usePullToRefresh } from "../lib/usePullToRefresh";
import { usePageSwipe } from "../lib/usePageSwipe";
import { reauthorizeCalendarAccount } from "../services/pim/pimReauth";
import { AccountAccessSheet } from "../components/AccountAccessSheet";
import type { AccessFamily } from "@plainva/ui";
import { calendarColor } from "@plainva/ui";
import { toastConnectionFailure } from "../services/connectionToast";
import {
  subscribePimStatus,
  getPimStatus,
  listShownPimEvents,
  listPimCalendars,
  listPimAccounts,
  pimSyncNow,
  pimForegroundSync,
  getPimCache,
} from "../services/pim/pimService";
import { useEventEditor } from "../components/useEventEditor";
import { getActiveVaultEntry } from "../services/vaultRegistry";
import { accountRowState, deviceSignInStates, isOAuthProvider, type DeviceSignInState } from "../services/deviceSignIn";
import { DeviceSignInCard } from "../components/DeviceSignInRow";
import { AppBar } from "../components/AppBar";
import { getMobileVault } from "../services/vaultService";
import { getMobileSettings, updateMobileSettings } from "../services/mobileSettings";
import { loadPhoneDueTasks, taskJumpTerm, tickPhoneDueTask } from "../services/dueTasks";
import type { CalendarFocus } from "../services/calendarFocus";

/**
 * Mobile PIM calendar (calendar-mobile branch): the phone twin of the desktop
 * time-grid, with Day / 3-day / Agenda views over the same shared @plainva/ui
 * time-grid math. Tapping an event opens an action sheet (RSVP when invited).
 * No accounts -> an empty state pointing at Settings. Daily notes have their
 * own Today screen, so this is the direct Calendar-tab destination.
 */

type PimView = "day" | "3day" | "week" | "month" | "agenda";
const ALL_VIEWS: PimView[] = ["day", "3day", "week", "month", "agenda"];
/**
 * The same key the desktop uses (`CalendarView.tsx`): device-local, not synced
 * — which view you like on a phone is a fact about the phone. It was a bare
 * `useState("day")` here while the overlays two lines down were persisted
 * (feedback round 2026-09-01, A1).
 */
const VIEW_KEY = "plainva-calendar-view";
/**
 * "Show tasks", device-local like the view - the desktop's key and its
 * meaning (TestFlight, build 125: "is it planned to show the tasks in the
 * calendar? Switching it on in the calendar does nothing"). The phone had no
 * such switch at all, and the database chip the tester found drew its entries
 * only in the month and the agenda.
 */
const SHOW_TASKS_KEY = "plainva-calendar-show-tasks";
function storedShowTasks(): boolean {
  try {
    return localStorage.getItem(SHOW_TASKS_KEY) === "1";
  } catch {
    return false;
  }
}
function storedView(): PimView {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    return (ALL_VIEWS as string[]).includes(v ?? "") ? (v as PimView) : "day";
  } catch {
    return "day";
  }
}

/** The hour gutter, one value for the header, the all-day strip and the grid. */
const GUTTER_PX = 44;
const PX_PER_HOUR = 40;

export function PimCalendarScreen({
  onSearch,
  bump,
  onBack,
  onMenu,
  onOpenSettings,
  onOpenNote,
  onOpenDate,
  focus,
}: {
  /** Absent when this surface is pushed — the root offers the search. */
  onSearch?: () => void;
  bump: number;
  /** Land on this appointment (a tapped reminder); see CalendarFocus. */
  focus?: CalendarFocus;
  onBack?: () => void;
  /** App settings in the leading slot of a root surface (N1.5). */
  onMenu?: () => void;
  onOpenSettings?: () => void;
  /** Opens a vault note — used by "Besprechungsnotiz" (S27). */
  onOpenNote?: (path: string) => void;
  /** Opens (or creates) the daily note of an ISO day — the month grid's daily mark (P4). */
  onOpenDate?: (iso: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const status = useSyncExternalStore(subscribePimStatus, getPimStatus);
  const [view, setView] = useState<PimView>(storedView);
  const [anchor, setAnchor] = useState(() => (focus ? new Date(focus.startTs) : new Date()));
  // "Show this day" from elsewhere — the assistant's open-calendar with a date (plan KI-Harness P4-4): parked for a
  // calendar that mounts now, announced to one that shows already. The desktop's calendar takes the same hand-off.
  useEffect(() => {
    const show = (dayKey: unknown) => {
      const m = typeof dayKey === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey) : null;
      if (m) setAnchor(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    };
    show(consumePendingCalendarDay());
    const onGoto = (event: Event) => show((event as CustomEvent<{ dayKey?: string }>).detail?.dayKey);
    window.addEventListener(CALENDAR_GOTO_EVENT, onGoto);
    return () => window.removeEventListener(CALENDAR_GOTO_EVENT, onGoto);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view);
    } catch {
      /* preference simply doesn't persist */
    }
  }, [view]);
  const [events, setEvents] = useState<PimEventRow[]>([]);
  // Accounts and calendars that are not being synced — the line above the
  // calendar, the same one the desktop shows (plan Befunde 2026-10-06, K1).
  const [syncProblems, setSyncProblems] = useState<PimSyncProblem[]>([]);
  // Calendar colours, so an event without its own colour still reads as
  // belonging to its calendar (desktop parity).
  const [calColor, setCalColor] = useState<Map<string, string>>(new Map());
  const [hasAccounts, setHasAccounts] = useState<boolean | null>(null);
  /**
   * The account that came through the settings sync but never signed in HERE
   * (plan P7). Only set when NO account on this device is signed in — a partly
   * working calendar must never be replaced by an explanation.
   */
  /**
   * The account whose sign-in this screen has to explain, when NO account works
   * here. `state` distinguishes "never signed in on this device" from "the
   * sign-in expired" — the second used to be invisible: the row said "aktiv",
   * the calendar stayed empty, and the reason sat unread in the cache (§2.9).
   */
  /** This phone has no usable access for the account's provider: the sheet asks, then the sign-in runs. */
  const [accessFor, setAccessFor] = useState<AccessFamily | null>(null);
  const [needsSignIn, setNeedsSignIn] = useState<{ id: string; label: string; provider: string; state: DeviceSignInState; reason?: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const ptrRef = useRef<HTMLDivElement>(null);
  const ptrIndicator = usePullToRefresh(ptrRef, async () => { pimSyncNow(); });

  // The week and the month follow the SHARED first-day-of-week setting (S26):
  // a vault whose week starts on Sunday must start on Sunday everywhere.
  const weekStart = useWeekStartDay();
  // Week numbers: one choice for every calendar on the device, ISO weeks only
  // on Monday rows - the desktop's calendar tab does the same (wish 2026-10-19).
  const [showWeeksChoice] = useShowWeekNumbers();
  const showWeeks = weekNumbersShown(showWeeksChoice, weekStart);
  // The all-day row: five rows, then a count that opens it for every day -
  // the desktop's rule (wish 2026-10-19).
  const [allDayOpen, setAllDayOpen] = useState(false);

  // Database views shown alongside the appointments (S18b, plan P9a). The
  // selection is a vault setting and arrives through the settings sync — who
  // picks it on the desktop finds it here.
  const [ovCands, setOvCands] = useState<OverlayCandidate[]>([]);
  const [ovKeys, setOvKeys] = useState<string[]>([]);
  const [ovEntries, setOvEntries] = useState<OverlayEntry[]>([]);
  // The due tasks, when "Show tasks" is on (TestFlight 125) — the task
  // database's entries and the checkboxes in notes (TestFlight 136).
  const [showTasks, setShowTasks] = useState(storedShowTasks);
  const [dueTasks, setDueTasks] = useState<PlannerRow[]>([]);
  // Without a completion model a database entry's tick writes nothing: its box is no control.
  const [dbTickable, setDbTickable] = useState(false);
  const [tasksTick, setTasksTick] = useState(0);
  // The date jump sheet under the app bar's period (plan Kalender 2026-09-10,
  // P3): the same picker the desktop opens under its title.
  const [jumpOpen, setJumpOpen] = useState(false);

  /**
   * The banner's own action (N9.3). It used to call `onOpenSettings()` — the
   * most prominent button on the surface changed the screen and signed nothing
   * in, and on the accounts list the real action then looked like a paragraph.
   * Both places now run the SAME chain, so a renewal always binds the same
   * account id and the row keeps its calendars.
   *
   * CalDAV is the one case that genuinely needs the form: renewing it means
   * typing a server and a password, not granting a consent. Then — and only
   * then — the button says so and leads there.
   */
  const renewSignIn = useCallback(async () => {
    if (!needsSignIn) return;
    const out = await reauthorizeCalendarAccount(needsSignIn);
    if (out.kind === "needsForm") {
      toast.info(t("pim.reconnectCaldavHint"));
      onOpenSettings?.();
      return;
    }
    if (out.kind === "needsAccess") { setAccessFor(out.family); return; }
    if (out.kind === "failed") toastConnectionFailure(out.error);
  }, [needsSignIn, onOpenSettings, t]);

  const days = useMemo(() => {
    if (view === "day") return [anchor];
    if (view === "3day") return buildContiguousDays(anchor, 3);
    if (view === "week") return buildWeekCells(anchor, weekStart);
    if (view === "month") return buildMonthCells(startOfMonth(anchor), weekStart);
    return buildContiguousDays(anchor, 60); // agenda window
  }, [view, anchor, weekStart]);

  const rangeStart = useMemo(() => new Date(days[0].getFullYear(), days[0].getMonth(), days[0].getDate()).getTime(), [days]);
  const rangeEnd = useMemo(() => {
    const last = days[days.length - 1];
    return localDayEnd(last);
  }, [days]);

  const reload = useCallback(() => {
    void listShownPimEvents(rangeStart, rangeEnd).then(setEvents).catch(() => setEvents([]));
    // The task lists have their line above the task screen (B2).
    void (getPimCache()?.listSyncProblems() ?? Promise.resolve([])).then((problems) => setSyncProblems(syncProblemsFor(problems, "calendar"))).catch(() => setSyncProblems([]));
    void listPimCalendars()
      // A calendar's own colour, chosen on its account's calendar page, wins (plan "Verbinden", V3).
      .then((cals) => setCalColor(new Map(cals.map((c) => [`${c.accountId} ${c.id}`, calendarColor(c, getMobileSettings().calendarColors)]))))
      .catch(() => setCalColor(new Map()));
    void listPimAccounts().then(async (a) => {
      setHasAccounts(a.length > 0);
      if (a.length === 0) {
        setNeedsSignIn(null);
        return;
      }
      const vault = await getActiveVaultEntry();
      // A "device" account signs in through the system permission, not a slot (its rows default to active below).
      const states = await deviceSignInStates("pim", vault.id, a.filter((r) => r.provider !== "device").map((r) => r.id));
      const cache = getPimCache();
      const rows = await Promise.all(
        a.map(async (r) => {
          const scope = cache ? await cache.shownScopeState(r.id, "account").catch(() => null) : null;
          const reason = scope?.lastError ?? undefined;
          return { ...r, reason, state: accountRowState(states.get(r.id) ?? "active", reason, scope?.lastErrorVerdict) };
        })
      );
      const working = rows.find((r) => r.state === "active");
      // A single working account is enough to show a calendar — only when NONE
      // works does the screen owe an explanation, and then the one it names is
      // the account it can actually say something about.
      const broken = rows.find((r) => r.state === "expired") ?? rows[0];
      setNeedsSignIn(working ? null : { id: broken.id, label: broken.label, provider: broken.provider, state: broken.state, reason: broken.reason });
    });
  }, [rangeStart, rangeEnd]);

  // `status.status` is a dependency on purpose (K1): the screen reads the
  // cache again when a cycle begins and when it ENDS — also one that failed or
  // wrote nothing. `m-pim-changed` only fires when a cycle wrote, so after a
  // failed cycle the screen stayed on what it had read last and never learned
  // that an account had stopped syncing.
  useEffect(() => { reload(); }, [reload, bump, status.status]);
  // Coming back to the app reads again as well; the cycle that resume starts
  // may take a while, and what is cached is better than what was on screen.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);
  // Opening a screen that shows PIM data pulls fresh (plan
  // Mobile-PIM-Auffrischung, P3). The worker comment promised exactly this
  // — "opening the calendar tab" — and it was never wired; the two-minute
  // interval is dead while the app is away, so without it the first thing a
  // reader sees can be minutes old. Throttled inside the service.
  useEffect(() => { pimForegroundSync(); }, []);
  useEffect(() => {
    const onChanged = () => reload();
    window.addEventListener("m-pim-changed", onChanged);
    return () => window.removeEventListener("m-pim-changed", onChanged);
  }, [reload]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const vault = await getMobileVault();
        const qs = vault.queryService;
        if (!qs) return;
        const bases = await qs.listBases();
        const cands: OverlayCandidate[] = [];
        for (const b of bases) {
          try {
            cands.push(...overlayCandidates(b.path, b.title, await vault.files.readTextFile(b.path)));
          } catch {
            /* one unreadable database costs its own views, not the row */
          }
        }
        const keys = getMobileSettings().calendarOverlays ?? [];
        if (!alive) return;
        setOvCands(cands);
        setOvKeys(keys);
        setOvEntries(keys.length ? await loadBaseOverlay(keys, bases, { vaultAdapter: vault.files, queryService: qs }) : []);
      } catch {
        if (alive) setOvCands([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const toggleOverlay = useCallback(
    (key: string) => {
      const next = ovKeys.includes(key) ? ovKeys.filter((k) => k !== key) : [...ovKeys, key];
      setOvKeys(next);
      void updateMobileSettings({ calendarOverlays: next }).catch(() => {});
      void (async () => {
        try {
          const vault = await getMobileVault();
          const qs = vault.queryService;
          if (!qs) return;
          setOvEntries(next.length ? await loadBaseOverlay(next, await qs.listBases(), { vaultAdapter: vault.files, queryService: qs }) : []);
        } catch {
          setOvEntries([]);
        }
      })();
    },
    [ovKeys]
  );

  useEffect(() => {
    try {
      localStorage.setItem(SHOW_TASKS_KEY, showTasks ? "1" : "0");
    } catch {
      /* preference simply doesn't persist */
    }
  }, [showTasks]);

  // Due tasks from both sources, loaded the way the Today screen loads them
  // (`loadPhoneDueTasks`), so "due" and "done" mean here what they mean there.
  useEffect(() => {
    if (!showTasks) {
      setDueTasks([]);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const vault = await getMobileVault();
        const { rows, databaseTickable } = await loadPhoneDueTasks(vault);
        if (alive) {
          setDueTasks(rows);
          setDbTickable(databaseTickable);
        }
      } catch {
        if (alive) setDueTasks([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [showTasks, bump, tasksTick]);
  useEffect(() => {
    const onChanged = () => setTasksTick((x) => x + 1);
    window.addEventListener("m-task-sync-done", onChanged);
    return () => window.removeEventListener("m-task-sync-done", onChanged);
  }, []);

  /** Ticks a task off where it stands - each source the way the task screen writes it. */
  const toggleTask = useCallback(
    (row: PlannerRow) => {
      void getMobileVault()
        .then((vault) => tickPhoneDueTask(vault, row))
        .then((result) => {
          setTasksTick((x) => x + 1);
          if (result.spawnedDue) toast.info(t("tasks.repeatSpawned", { date: result.spawnedDue }));
          if (result.spawnFailed) toast.error(t("tasks.repeatFailed"));
        })
        // A database tick writes the note's completion property: the sentence
        // a property write gets, with the reason as `errorText` reads it, as
        // on the task screen (finding 2026-10-12) — the bare message of a
        // block that is no YAML quotes the note's own line. A checkbox says
        // its reason.
        .catch((e) => {
          if (row.source === "database") toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
          else toast.error(t("writeFailed.checkbox", { reason: errorText(e) }));
        });
    },
    [t]
  );

  const tasksByDay = useMemo(() => dueRowsByDay(dueTasks), [dueTasks]);
  /** A task opens where it lives: a checkbox at its line, a database entry as its note. */
  const openTaskRow = (row: PlannerRow) => {
    const term = taskJumpTerm(row);
    if (term) setPendingSearchJump({ path: row.path, term });
    onOpenNote?.(row.path);
  };

  /** Entries by day, so the day lists can merge them with the appointments. */
  const ovByDay = useMemo(() => {
    const map = new Map<string, OverlayEntry[]>();
    for (const e of ovEntries) {
      const list = map.get(e.day) ?? [];
      list.push(e);
      map.set(e.day, list);
    }
    return map;
  }, [ovEntries]);

  const byDay = useMemo(() => {
    const map = new Map<string, PimEventRow[]>();
    for (const e of events) {
      // EVERY day the event touches, not just the one it starts on (S5). The
      // phone kept a shortcut here, so a three-day trip existed on day one and
      // nowhere else — the days literally did not know about each other.
      for (const civil of eventDayKeys(e)) {
        const list = map.get(civil);
        if (list) list.push(e);
        else map.set(civil, [e]);
      }
    }
    return map;
  }, [events]);

  // The month's week column (wish 2026-10-19): days and bars move one column
  // right, their placement is explicit.
  const monthWeeks = view === "month" && showWeeks ? isoWeeksForCells(days) : null;
  const weekCol = monthWeeks ? 1 : 0;

  /** Multi-day events per week row of the month grid — the shared helper. */
  const monthSpans = useMemo(() => {
    if (view !== "month") return [];
    return chunkWeeks(days).map((week) => layoutSpanningEvents(week.map(isoOf), events, { keysOf: eventDayKeys }));
  }, [view, days, events]);

  const navPeriod = (dir: -1 | 1) => {
    if (view === "month") {
      // Months are not a number of days — stepping by 30 skips February.
      setAnchor((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1));
      return;
    }
    const step = view === "3day" ? 3 : view === "week" ? 7 : view === "agenda" ? 30 : 1;
    setAnchor((d) => addLocalDays(d, dir * step));
  };

  const colorOf = (e: PimEventRow) => e.color || calColor.get(`${e.accountId} ${e.calendarId}`) || "var(--accent-color)";
  /** Database entries and tasks of a day, as keys - what the month's hollow dots count. */
  const notesOf = (key: string): string[] => [
    ...(ovByDay.get(key) ?? []).map((entry) => `ov-${entry.basePath}-${entry.path}`),
    ...(tasksByDay.get(key) ?? []).map((row) => `task-${row.id}`),
  ];
  /** The entries and tasks of a day that carry no time: the all-day strip's. */
  const allDayNotesOf = (key: string) => ({
    overlay: (ovByDay.get(key) ?? []).filter((entry) => entry.minutes === undefined),
    tasks: (tasksByDay.get(key) ?? []).filter((row) => row.dueMinutes === null),
  });
  // Compact: a task in a day column is one line high; the shared icon says
  // done or open exactly as the task screen does.
  const taskBox = (row: PlannerRow) => (
    <button
      type="button"
      className="m-cal-note-box"
      aria-label={t(isOpenState(row.state) ? "tasks.done" : "tasks.open")}
      data-testid="pim-task-toggle"
      data-state={row.state}
      data-source={row.source}
      disabled={row.source === "database" && !dbTickable}
      onClick={() => toggleTask(row)}
    >
      <TaskStateIcon state={row.state} size={ICON.meta} />
    </button>
  );
  /** The one-word state ("Abgesagt", "Offen", "Vielleicht") for an agenda row;
   * confirmed events say nothing (report 2026-07-29 F7/F8). */
  const stateLabel = (e: PimEventRow) => {
    const key = eventStateLabelKey(eventVisualState(e), e);
    return key ? t(key) : null;
  };
  const todayIso = isoOf(new Date());
  // Days that already have a daily note (P4, Build-91 feedback): the month
  // grid marks them like the desktop calendar does, through the configured
  // folder and format — a tap on the mark opens the note, the day itself
  // still opens the day view.
  const [dailyDays, setDailyDays] = useState<Set<string>>(new Set());
  const loadDailyDays = useCallback(async (dates: Date[]) => {
    const s = getMobileSettings();
    const v = await getMobileVault();
    return existingDailyNoteDays(dates, { folder: s.dailyFolder, format: s.dailyFormat }, (path) => v.files.exists(path));
  }, []);
  useEffect(() => {
    if (view !== "month") return;
    let stale = false;
    void loadDailyDays(days)
      .then((set) => {
        if (!stale) setDailyDays(set);
      })
      .catch(() => { if (!stale) setDailyDays(new Set()); });
    return () => {
      stale = true;
    };
  }, [view, days, bump, loadDailyDays]);

  // ── Writing events (S24) ──────────────────────────────────────────────────
  // The calendar could show and answer; it could not write. A tapped slot
  // creates, a tapped event edits, and both go through the shared write rules.
  // Opening, editing, deleting, the series question, the meeting note and the
  // RSVP replies all live in the shared editor now (N1.3), so "Today" can open
  // an appointment without a second copy of the same decisions.
  const editor = useEventEditor({ bump, onOpenNote, rows: events });
  // A tapped reminder lands on ITS appointment: the day view at its day, and
  // the appointment opened — not "today" (feedback round 2026-09-01, M4).
  // Looked up in the cache by its ids; a moved or deleted appointment says so
  // and leaves the day view where the reminder pointed.
  const focusedKey = focus ? `${focus.accountId}|${focus.calendarId}|${focus.uid}|${focus.startTs}` : null;
  useEffect(() => {
    if (!focus) return;
    let alive = true;
    setView("day");
    setAnchor(new Date(focus.startTs));
    void (async () => {
      const cache = getPimCache();
      const row = cache ? await cache.getEventByUid(focus.accountId, focus.calendarId, focus.uid).catch(() => null) : null;
      if (!alive) return;
      if (row) editor.openEvent(row);
      else toast.error(t("reminders.eventGone"));
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedKey]);

  // The period between the arrows that move it (feedback 2026-10-29). Short
  // forms, because the row is about 150pt wide on a small phone; the week
  // number is not part of it, it stands in the corner of the time grid.
  const periodTitle = () => {
    if (view === "day") return formatDate(anchor, "weekdayDayMonth", { language: i18n.language });
    if (view === "month") return formatDate(anchor, "monthYear", { language: i18n.language });
    if (days.length === 0) return t("pim.viewAgenda", { defaultValue: "Agenda" });
    // The agenda names the days it lists, like the time grids.
    return dayRangeLabel(days[0], days[days.length - 1], i18n.language);
  };
  // "Today" has nothing to do while today is on screen: it stays in place,
  // faded, so the button beside it never moves.
  const todayShown =
    view === "month"
      ? anchor.getFullYear() === new Date().getFullYear() && anchor.getMonth() === new Date().getMonth()
      : days.some((day) => isoOf(day) === todayIso);

  // The period is the button between the arrows (P3 made it the way to the
  // date jump). It used to be the app bar's subtitle, because the toolbar had
  // no room; the room came from moving sync up next to search and dropping the
  // settings shortcut, which no other surface has (feedback 2026-10-29).
  const periodNode = (
    <button
      type="button"
      className="m-pimbar-period"
      data-testid="pim-title"
      aria-haspopup="dialog"
      aria-expanded={jumpOpen}
      onClick={() => setJumpOpen(true)}
    >
      <span>{periodTitle()}</span>
      <ChevronDown size={ICON.meta} aria-hidden="true" />
    </button>
  );
  const jumpTo = (d: Date) => {
    setAnchor(d);
    haptics.light();
    setJumpOpen(false);
  };
  // A horizontal drag on the calendar page means paging (P4) — the same
  // step the arrows take, through the same navPeriod.
  const [swipe, swipeHandlers] = usePageSwipe(navPeriod);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, h) => h), []);

  // Auto-scroll to ~07:00 (or now) when the day set changes.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || view === "agenda") return;
    const focusHour = days.some((d) => isoOf(d) === todayIso) ? Math.max(0, new Date().getHours() - 1) : 7;
    // Half an hour of air above the focus hour: its label is centred ON the
    // hour line, and landing exactly on the line put the upper half of the
    // label under the pinned head (finding X2).
    el.scrollTop = Math.max(0, (focusHour - 0.5) * PX_PER_HOUR);
  }, [view, rangeStart, days, todayIso]);

  // What the all-day row of a time grid holds per day, in the order it draws
  // it, and how much of it fits (the shared plan; the phone draws no bars).
  const allDayGroups = days.map((day) => {
    const key = isoOf(day);
    const split = partitionStatus((byDay.get(key) ?? []).filter((e) => e.allDay));
    const notes = allDayNotesOf(key);
    // The desktop's order (DayTimeGrid): what does not fit is the same there.
    return [split.status, split.appointments, notes.tasks, notes.overlay] as const;
  });
  const hasAllDay = allDayGroups.some((groups) => groups.some((g) => g.length > 0));
  const allDayInput = { laneCount: 0, bars: [], itemCounts: allDayGroups.map((groups) => groups.reduce((n, g) => n + g.length, 0)) };
  const allDayClosed = planAllDayRows({ ...allDayInput, expanded: false });
  const allDayShown = allDayOpen ? planAllDayRows({ ...allDayInput, expanded: true }) : allDayClosed;
  const allDayDays = allDayGroups.map((groups, i) => {
    const [status, appointments, tasks, overlay] = fillAllDayRoom(groups, allDayShown.days[i]?.visibleItems ?? 0);
    return { status, appointments, overlay, tasks, hidden: allDayShown.days[i]?.hidden ?? 0, canClose: allDayOpen && (allDayClosed.days[i]?.hidden ?? 0) > 0 };
  });

  return (
    <div className="m-page m-page--pimcal">
      {/* Pushed from "More": the back header. On the Calendar TAB the shell's
          large app bar is the only top bar (see .m-pimbar). */}
      <AppBar
        large={!onBack}
        onBack={onBack}
        onMenu={onMenu}
        onSearch={onSearch}
        /* The same head as every other area: menu, title, and on the right
           what concerns the whole area — search and sync, as in Tasks. */
        actions={
          <IconButton label={t("mobile.syncNow")} onClick={() => pimSyncNow()} data-testid="pim-sync">
            <RefreshCw size={ICON.head} className={status.status === "syncing" ? "m-spin" : undefined} />
          </IconButton>
        }
        title={t("mobile.tabCalendar", { defaultValue: "Kalender" })}
      />
      {jumpOpen && (
        <div className="m-sheet-backdrop" onClick={() => setJumpOpen(false)}>
          <div className="pv-sheet m-sheet" data-testid="pim-jump-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setJumpOpen(false)} />
            <p className="m-sheet-title">{t("calendar.jumpToDate")}</p>
            <DateJumpPicker
              value={isoOf(anchor)}
              weekStart={weekStart}
              size="sheet"
              loadMarkedDays={loadDailyDays}
              marksRevision={bump}
              onOpenDailyNote={onOpenDate ? (key) => { setJumpOpen(false); onOpenDate(key); } : undefined}
              band={(view === "week" || view === "3day") && days.length > 0 ? { from: isoOf(days[0]), to: isoOf(days[days.length - 1]) } : null}
              // Without any calendar account the calendar can only say that
              // none is connected: "Go to date" opens the day's daily note,
              // as a click on a day of the desktop's sidebar calendar does
              // then (Rückmeldung 2026-12-28 no. 10, issue 222).
              onPick={(key) => {
                if (hasAccounts === false && onOpenDate) {
                  setJumpOpen(false);
                  onOpenDate(key);
                  return;
                }
                jumpTo(new Date(`${key}T00:00:00`));
              }}
              onToday={() => jumpTo(new Date())}
              onClose={() => setJumpOpen(false)}
              showWeekNumbers={showWeeks}
              footer={<WeekNumbersToggle weekStart={weekStart} />}
              testId="pim-jump"
            />
          </div>
        </div>
      )}
      <div className="m-pimbar">
        <IconButton label={t("pim.prevPeriod", { defaultValue: "Zurück" })} onClick={() => navPeriod(-1)}>
          <ChevronLeft size={ICON.head} />
        </IconButton>
        {periodNode}
        <IconButton label={t("pim.nextPeriod", { defaultValue: "Weiter" })} onClick={() => navPeriod(1)}>
          <ChevronRight size={ICON.head} />
        </IconButton>
        <span className="m-pimbar-spacer" />
        <IconButton
          label={t("pim.today", { defaultValue: "Heute" })}
          className="m-pimbar-today"
          disabled={todayShown}
          onClick={() => setAnchor(new Date())}
          data-testid="pim-today"
        >
          {t("pim.today", { defaultValue: "Heute" })}
        </IconButton>
        {/* Creating lives in the calendar's own bar, not in a second floating
            button (S24): the tab already carries the vault's capture FAB, and
            two stacked FABs mean the surface has no primary action at all. */}
        <IconButton
          label={t("pim.newEvent")}
          onClick={() => {
            const d = new Date(anchor);
            d.setMinutes(0, 0, 0);
            if (isoOf(d) === todayIso) d.setHours(new Date().getHours() + 1);
            else d.setHours(9);
            editor.openCreate(d.getTime());
          }}
        >
          <CalendarPlus size={ICON.head} />
        </IconButton>
        {/* No shortcut into the calendar accounts here (feedback 2026-10-29):
            no other area jumps into its settings from its toolbar, and the
            desktop has none. The accounts are under Settings -> Calendar; the
            sign-in banner and the empty calendar keep their own way there,
            because they fix a state rather than navigate. */}
      </div>

      {/* View segment */}
      <Segmented
        ariaLabel={t("pim.viewSwitch", { defaultValue: "Ansicht" })}
        options={[
          { value: "day", label: t("pim.viewDay", { defaultValue: "Tag" }), testId: "pim-view-day" },
          { value: "3day", label: t("pim.view3Day", { defaultValue: "3 Tage" }), testId: "pim-view-3day" },
          { value: "week", label: t("pim.viewWeek"), testId: "pim-view-week" },
          { value: "month", label: t("pim.viewMonth"), testId: "pim-view-month" },
          { value: "agenda", label: t("pim.viewAgenda", { defaultValue: "Agenda" }), testId: "pim-view-agenda" },
        ]}
        value={view}
        onChange={(v) => setView(v as PimView)}
      />

      {/* The "show" row (S18b): a scrolling chip row instead of the desktop's
          bar. The chips carry a diamond in BOTH states — it is what says
          "notes", and switching one on must not take that away.
          "Show tasks" is always there: it used to need a task database, and
          every vault can hold checkboxes with a due date (TestFlight 136). */}
      <ScrollEdge axis="x" className="m-chiprow" data-testid="pim-overlay-row">
        <Chip
          icon={<ListChecks size={ICON.meta} />}
          selected={showTasks}
          onClick={() => setShowTasks((v) => !v)}
          testId="pim-show-tasks"
        >
          {t("pim.showTasks")}
        </Chip>
        {ovCands.map((c) => {
          const key = overlayKey(c);
          return (
            <Chip
              key={key}
              icon={<Diamond size={ICON.meta} />}
              selected={ovKeys.includes(key)}
              onClick={() => toggleOverlay(key)}
              testId={`pim-overlay-${key}`}
            >
              {c.label}
            </Chip>
          );
        })}
      </ScrollEdge>

      {/* Who is not being synced, since when and why (K1) — only above an
          actual calendar: without accounts, or with none that signs in, the
          surface below already is the explanation. */}
      {hasAccounts !== false && !needsSignIn && <CalendarSyncNotice problems={syncProblems} onRetry={pimSyncNow} busy={status.status === "syncing"} />}

      {/* The paging surface (P4): a horizontal drag pages to the neighbouring
          period — what the arrows do — and the page follows the finger. It
          wraps every state, so a phone without accounts pages the period
          exactly as its arrows already do. */}
      <div
        className={`m-pager${swipe.settling ? " is-settling" : ""}`}
        data-testid="pim-pager"
        style={{ transform: swipe.offset ? `translateX(${swipe.offset}px)` : undefined }}
        {...swipeHandlers}
      >
      {hasAccounts === false ? (
        <EmptyState
          icon={<CalendarPlus size={ICON.empty} />}
          action={
            onOpenSettings ? (
              <Button variant="primary" onClick={onOpenSettings}>
                {t("pim.connectAccount", { defaultValue: "Konto verbinden" })}
              </Button>
            ) : undefined
          }
        >
          {t("pim.noAccountsMobile", { defaultValue: "Noch kein Kalenderkonto verbunden." })}
        </EmptyState>
      ) : needsSignIn ? (
        <div className="m-scroll">
          <DeviceSignInCard
            accountLabel={needsSignIn.label}
            oauth={isOAuthProvider(needsSignIn.provider)}
            state={needsSignIn.state}
            reason={needsSignIn.reason}
            onSignIn={() => void renewSignIn()}
            providerLabel={needsSignIn.provider}
          />
        </div>
      ) : view === "month" ? (
        // The month is a grid of days with dots, not a squeezed time grid: at
        // 375 px a full month of positioned blocks is unreadable, and what one
        // wants from a month is "which days are busy" plus a way in.
        <div key="month" ref={ptrRef} className="m-scroll">
          {ptrIndicator}
          <div className={`m-cal-grid m-cal-grid--month${monthWeeks ? " m-cal-grid--weeks" : ""}`}>
            {monthWeeks && <div className="m-cal-wd m-cal-week" style={{ gridRow: 1, gridColumn: 1 }}>{t("calendar.weekShort")}</div>}
            {monthWeeks?.map((week, row) => (
              <div className="m-cal-week" key={`week-${row}`} data-testid="pim-week-number" style={{ gridRow: row + 2, gridColumn: 1 }}>
                {week}
              </div>
            ))}
            {days.slice(0, 7).map((d) => (
              <div className="m-cal-wd" key={`wd-${d.getDay()}`}>
                {formatDate(d, "weekday", { language: i18n.language })}
              </div>
            ))}
            {days.map((d, cellIndex) => {
              const key = isoOf(d);
              const spans = monthSpans[Math.floor(cellIndex / 7)];
              // A spanning event is drawn once as a bar; its dot would repeat it.
              const list = (byDay.get(key) ?? []).filter((e) => !spans?.spanned.has(e));
              const outside = d.getMonth() !== anchor.getMonth();
              return (
                <button
                  className={`m-cal-day${outside ? " is-outside" : ""}${key === todayIso ? " is-today" : ""}`}
                  key={key}
                  style={{ gridRow: Math.floor(cellIndex / 7) + 2, gridColumn: (cellIndex % 7) + 1 + weekCol }}
                  onClick={() => {
                    // A tapped day opens that day — the month answers "when",
                    // the day answers "what".
                    setAnchor(d);
                    setView("day");
                  }}
                >
                  <span>{d.getDate()}</span>
                  <span className="m-cal-dots">
                    {dailyDays.has(key) && onOpenDate && (
                      <span
                        aria-label={t("mobile.todayDailyCard")}
                        className="m-cal-dot m-cal-dot--daily"
                        data-testid="cal-daily-mark"
                        role="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          onOpenDate(key);
                        }}
                      />
                    )}
                    {list.slice(0, 3).map((e) => (
                      <span
                        className="m-cal-dot"
                        key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
                        style={{ background: colorOf(e) }}
                      />
                    ))}
                    {/* A database entry gets a HOLLOW dot — a month cell has
                        room for a mark, not for a label, and the difference
                        between note and appointment has to survive it. */}
                    {/* Tasks are notes too: the same hollow dot (TestFlight 125). */}
                    {notesOf(key).slice(0, 2).map((noteKey) => (
                      <span className="m-cal-dot m-cal-dot--note" key={noteKey} />
                    ))}
                    {/* What lies beyond the dots (plan Befunde 2026-10-06, K2):
                        three dots said "three" for a day with nine entries. */}
                    {hiddenBeyondDots(list.length, 3) + hiddenBeyondDots(notesOf(key).length, 2) > 0 && (
                      <span className="m-cal-more" data-testid="pim-month-more">
                        +{hiddenBeyondDots(list.length, 3) + hiddenBeyondDots(notesOf(key).length, 2)}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
            {/* One bar per multi-day event, spanning its columns — the same
                shared layout the desktop month grid uses. A dot per day said
                nothing about the days belonging together. */}
            {monthSpans.flatMap((week, weekIndex) =>
              week.bars.map((bar) => (
                <button
                  className={`m-cal-span${bar.clippedStart ? " is-cut-start" : ""}${bar.clippedEnd ? " is-cut-end" : ""}`}
                  key={`span-${weekIndex}-${bar.event.accountId}-${bar.event.calendarId}-${bar.event.uid}-${bar.event.start.ts}`}
                  data-testid="pim-month-span"
                  onClick={() => void editor.openEvent(bar.event)}
                  style={{
                    gridRow: weekIndex + 2,
                    gridColumn: `${bar.startCol + 1 + weekCol} / span ${bar.endCol - bar.startCol + 1}`,
                    background: colorOf(bar.event),
                    marginTop: `calc(var(--m-cal-span-top) + ${bar.lane} * var(--m-cal-span-h))`,
                  }}
                  type="button"
                >
                  {!bar.clippedStart ? <span className="m-cal-span-title">{bar.event.title}</span> : null}
                </button>
              )),
            )}
          </div>
        </div>
      ) : view === "agenda" ? (
        // Each view keeps its OWN scroller (finding X1, review 2026-11-10):
        // the views are siblings of one conditional, and without a key React
        // handed the time grid's scroller - scrolled to the morning - to the
        // agenda, which opened part-way down, its first row under the day head.
        <div key="agenda" ref={ptrRef} className="m-scroll" data-testid="pim-agenda">
          {ptrIndicator}
          {days.filter((d) => (byDay.get(isoOf(d)) ?? []).length > 0 || notesOf(isoOf(d)).length > 0).map((d) => {
            const key = isoOf(d);
            // Status entries (S24) come first and read as STATES of the day,
            // not as things happening in it. A list has no "behind", so where
            // the desktop puts a band this puts a row with its own mark.
            const split = partitionStatus([...(byDay.get(key) ?? [])]);
            const list = split.appointments.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.ts - b.start.ts);
            return (
              <div key={key}>
                <div className="m-agenda-day" data-testid="pim-agenda-day" style={{ color: key === todayIso ? "var(--accent-color)" : "var(--text-muted)" }}>
                  {formatDate(d, "weekdayShortDayMonthLong", { language: i18n.language })}
                </div>
                {split.status.map((e) => (
                  <div
                    key={`st-${e.accountId}-${e.calendarId}-${e.uid}`}
                    className={`m-row m-status-row m-status-row--${e.statusKind}`}
                    data-testid="pim-status-event"
                    data-status={e.statusKind}
                  >
                    <span aria-hidden className="m-status-mark" />
                    <span className="m-status-label">{statusLabel(e, t)}</span>
                  </div>
                ))}
                {list.map((e) => (
                  <button key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`} type="button" className="m-row" data-testid="pim-event" data-state={eventVisualState(e)} onClick={() => void editor.openEvent(e)} style={{ width: "100%", textAlign: "left", ["--evt-color" as string]: colorOf(e) }}>
                    <span aria-hidden className={`m-evt-mark ${eventVisualState(e) === "confirmed" ? "" : `m-evt-mark--${eventVisualState(e)}`}`} data-testid="pim-event-mark" />
                    <span className={`m-evt-title ${eventVisualState(e) === "cancelled" ? "m-evt--cancelled" : ""}`} style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.title}</span>
                    {/* The chain mark of a blocker and of an event that has blockers (K3). */}
                    {e.blockOf || e.blockedIn?.length ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock")} data-testid="pim-event-linked" style={{ flexShrink: 0, verticalAlign: "text-bottom", marginRight: "var(--space-1)" }} /> : null}
                    {stateLabel(e) ? <span className="m-evt-state">{stateLabel(e)}</span> : null}
                    <span style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", flexShrink: 0 }}>
                      {e.allDay ? t("pim.allDay", { defaultValue: "Ganztägig" }) : formatTime(e.start.ts, { language: i18n.language })}
                    </span>
                  </button>
                ))}
                {(ovByDay.get(key) ?? []).map((entry) => (
                  // A note, not an appointment: dashed edge and a diamond, and
                  // it opens the note rather than the event sheet.
                  <button
                    key={`ov-${entry.basePath}-${entry.path}`}
                    type="button"
                    className="m-row m-overlay-entry"
                    data-testid="pim-overlay-entry"
                    onClick={() => onOpenNote?.(entry.path)}
                    style={{ width: "100%", textAlign: "left" }}
                  >
                    <Diamond size={ICON.meta} style={{ flexShrink: 0 }} />
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.title}</span>
                    <span style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", flexShrink: 0 }}>{entry.source}</span>
                  </button>
                ))}
                {(tasksByDay.get(key) ?? []).map((row) => (
                  <div key={`task-${row.id}`} className="m-row m-overlay-entry" data-testid="pim-task">
                    {taskBox(row)}
                    <button type="button" className={`m-cal-note-title${isOpenState(row.state) ? "" : " is-done"}`} onClick={() => openTaskRow(row)}>
                      {row.title}
                    </button>
                    <span style={{ color: "var(--text-muted)", fontSize: "var(--text-xs)", flexShrink: 0 }}>
                      {row.dueMinutes !== null ? formatMinuteOfDay(row.dueMinutes, { language: i18n.language }) : t("pim.allDay", { defaultValue: "Ganztägig" })}
                    </span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <div key="grid" ref={scrollRef} className="m-scroll" style={{ position: "relative" }} data-testid="pim-timegrid">
          {/* The column says WHICH day, same as the desktop. Without it the
              grid answered "at what time" and left "on what date" to the
              period label above it — fine for one day, unreadable for three
              (device report 2026-08-15, point 2). The header and the all-day
              strip stay pinned above the hours together, as on the desktop
              (wish 2026-10-19); the strip is held to five rows, so the hours
              keep the screen. */}
          <div style={{ position: "sticky", top: 0, zIndex: "var(--z-m-bar)", background: "var(--bg-primary)" }} data-testid="pim-timegrid-head">
          <div style={{ display: "flex", borderBottom: "1px solid var(--border-color-light)" }}>
            {/* The corner over the hours carries the week number when week
                numbers are on: it left the period label, which has no room. */}
            <div className="m-pimcal-week" style={{ width: GUTTER_PX }} data-testid="pim-week-label">
              {showWeeks && days.length > 0 ? isoWeekLabel(days, t("calendar.weekShort")) : null}
            </div>
            {days.map((day) => {
              const key = isoOf(day);
              const isToday = key === todayIso;
              return (
                <div
                  data-testid="pim-daycol-head"
                  key={key}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    textAlign: "center",
                    padding: "var(--space-1)",
                    fontSize: "var(--text-xs)",
                    fontWeight: isToday ? 700 : 500,
                    color: isToday ? "var(--accent-color)" : "var(--text-muted)",
                    borderLeft: "1px solid var(--border-color-light)",
                  }}
                >
                  {formatDate(day, "weekdayDay", { language: i18n.language })}
                </div>
              );
            })}
          </div>

          {/* All-day events had nowhere to go in this view: the grid draws only
              timed blocks, so a whole-day appointment was simply invisible
              here. */}
          {hasAllDay && (
            <div
              // Opened, the pinned strip scrolls in itself past half the
              // screen, so the hours and "Show less" stay in reach.
              style={{ display: "flex", borderBottom: "1px solid var(--border-color-light)", ...(allDayOpen ? { maxHeight: "50vh", overflowY: "auto" } : null) }}
              data-testid="pim-allday-strip"
            >
              <div style={{ width: GUTTER_PX, flexShrink: 0, fontSize: "var(--text-xs)", color: "var(--text-faint)", padding: "var(--space-1)", textAlign: "right" }}>
                {t("pim.allDay", { defaultValue: "Ganztägig" })}
              </div>
              {days.map((day, dayIndex) => (
                <div
                  key={isoOf(day)}
                  style={{ flex: 1, minWidth: 0, borderLeft: "1px solid var(--border-color-light)", padding: "var(--space-1)", display: "flex", flexDirection: "column", gap: "var(--space-1)" }}
                >
                  {/* A working location or an out-of-office entry is a STATE of
                      the day, not an appointment in it (K2): the same split
                      and the same band as the desktop's all-day row, where
                      this strip used to draw "Home" as a meeting. */}
                  {allDayDays[dayIndex].status.map((e) => (
                    <span
                      className={`pv-status-band pv-status-band--${e.statusKind}`}
                      data-status={e.statusKind}
                      data-testid="pim-status-band"
                      key={`st-${e.accountId}-${e.calendarId}-${e.uid}`}
                    >
                      {statusLabel(e, t)}
                    </span>
                  ))}
                  {allDayDays[dayIndex].appointments.map((e) => (
                    <button
                      className={eventStateClass("m-evt", eventVisualState(e), e)}
                      data-state={eventVisualState(e)}
                      data-testid="pim-event"
                      key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
                      onClick={() => void editor.openEvent(e)}
                      style={{ ...eventColorVars(colorOf(e)), border: "none", borderRadius: "var(--radius-xs)", padding: "var(--space-1)", textAlign: "left", overflow: "hidden", fontSize: "var(--text-xs)", fontWeight: 600, lineHeight: 1.15, whiteSpace: "nowrap", textOverflow: "ellipsis" }}
                      type="button"
                    >
                      {e.blockOf || e.blockedIn?.length ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock")} data-testid="pim-event-linked" style={{ flexShrink: 0, verticalAlign: "text-bottom", marginRight: "var(--space-1)" }} /> : null}
                      <span className="m-evt-title">{e.title}</span>
                    </button>
                  ))}
                  {allDayDays[dayIndex].tasks.map((row) => (
                    <div key={`task-${row.id}`} className="m-overlay-entry m-cal-note m-cal-note--task" data-testid="pim-task">
                      {taskBox(row)}
                      <button type="button" className={`m-cal-note-title${isOpenState(row.state) ? "" : " is-done"}`} onClick={() => openTaskRow(row)}>
                        {row.title}
                      </button>
                    </div>
                  ))}
                  {/* A database entry and a task without a time belong to the
                      day, not to an hour - here, as in the desktop's row. */}
                  {allDayDays[dayIndex].overlay.map((entry) => (
                    <button
                      key={`ov-${entry.basePath}-${entry.path}`}
                      type="button"
                      className="m-overlay-entry m-cal-note"
                      data-testid="pim-overlay-entry"
                      onClick={() => onOpenNote?.(entry.path)}
                    >
                      <Diamond size={ICON.meta} style={{ flexShrink: 0 }} />
                      <span className="m-cal-note-title">{entry.title}</span>
                    </button>
                  ))}
                  {/* The day's last row when it holds more than fits, and -
                      opened - the way back; for every day at once. */}
                  {allDayDays[dayIndex].hidden > 0 ? (
                    <Button variant="ghost" size="sm" className="pv-allday-more" data-testid="pim-allday-more" aria-expanded={false} onClick={() => setAllDayOpen(true)}>
                      {t("pim.allDayMore", { n: allDayDays[dayIndex].hidden })}
                    </Button>
                  ) : allDayDays[dayIndex].canClose ? (
                    <Button variant="ghost" size="sm" className="pv-allday-more" data-testid="pim-allday-less" aria-expanded onClick={() => setAllDayOpen(false)}>
                      {t("pim.allDayLess")}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          )}
          </div>

          <div style={{ display: "flex", position: "relative", height: 24 * PX_PER_HOUR }}>
            <div style={{ width: GUTTER_PX, flexShrink: 0, position: "relative" }}>
              {hours.map((h) => (
                <div key={h} data-testid="pim-hour-label" style={{ position: "absolute", top: h * PX_PER_HOUR, right: 5, transform: "translateY(-50%)", fontSize: "var(--text-xs)", color: "var(--text-faint)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                  {h > 0 ? formatHourMark(h, { language: i18n.language }) : ""}
                </div>
              ))}
            </div>
            {days.map((day) => {
              const key = isoOf(day);
              const dayStartMs = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
              const dayEndMs = localDayEnd(day);
              const all = byDay.get(key) ?? [];
              const timed = all.filter((e) => !e.allDay);
              const clamped = timed.map((e) => ({ ev: e, startMs: Math.max(e.start.ts, dayStartMs), endMs: Math.min(Math.max(e.end.ts, e.start.ts + 1), dayEndMs) }));
              const laid = layoutDayEvents(clamped, (c) => `${c.ev.accountId}-${c.ev.calendarId}-${c.ev.uid}-${c.ev.start.ts}`);
              const isToday = key === todayIso;
              const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
              return (
                <div
                  key={key}
                  onClick={(ev) => {
                    // Only the empty grid creates — an event, an entry and a task handle their own tap.
                    if ((ev.target as HTMLElement).closest("[data-testid='pim-event'], [data-testid='pim-overlay-entry'], [data-testid='pim-task']")) return;
                    const rect = (ev.currentTarget as HTMLElement).getBoundingClientRect();
                    const min = snapMinutes(pxToMinutes(ev.clientY - rect.top, PX_PER_HOUR), 30);
                    editor.openCreate(msAtDayMinute(dayStartMs, min));
                  }}
                  style={{ flex: 1, minWidth: 0, position: "relative", borderLeft: "1px solid var(--border-color-light)" }}
                >
                  {hours.map((h) => (
                    <div key={h} style={{ position: "absolute", left: 0, right: 0, top: h * PX_PER_HOUR, borderTop: "1px solid var(--border-color-light)", opacity: 0.5 }} />
                  ))}
                  {laid.map((l, li) => {
                    const startMin = minutesInDay(l.event.startMs, dayStartMs);
                    const endMin = Math.max(startMin + 1, minutesInDay(l.event.endMs, dayStartMs));
                    const top = minutesToPx(startMin, PX_PER_HOUR);
                    // Same rule as the desktop: the minimum height grows only
                    // into free room; a touching successor keeps the true height.
                    const nextStartMin = nextLaneStartMin(
                      laid.map((o) => ({ lane: o.lane, startMin: minutesInDay(o.event.startMs, dayStartMs), endMin: Math.max(minutesInDay(o.event.startMs, dayStartMs) + 1, minutesInDay(o.event.endMs, dayStartMs)) })),
                      li,
                    );
                    const { height, compact } = blockHeightPx({ startMin, endMin, nextStartMin, pxPerHour: PX_PER_HOUR, minPx: 15 });
                    const laneWidthPct = 100 / l.lanes;
                    const widthPct = laneWidthPct * l.span;
                    const e = l.event.ev;
                    return (
                      <button
                        key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
                        type="button"
                        data-testid="pim-event"
                        data-state={eventVisualState(e)}
                        data-compact={compact ? "true" : undefined}
                        className={eventStateClass("m-evt", eventVisualState(e), e)}
                        onClick={() => void editor.openEvent(e)}
                        style={{ position: "absolute", top, height, left: `calc(${l.lane * laneWidthPct}% + 1px)`, width: `calc(${widthPct}% - 2px)`, ...eventColorVars(colorOf(e)), border: "none", borderRadius: "var(--radius-xs)", padding: compact ? "0 4px" : "1px 4px", textAlign: "left", overflow: "hidden", fontSize: "var(--text-xs)", fontWeight: 600, lineHeight: compact ? 1 : 1.15 }}
                      >
                        {e.blockOf || e.blockedIn?.length ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock")} data-testid="pim-event-linked" style={{ flexShrink: 0, verticalAlign: "text-bottom", marginRight: "var(--space-1)" }} /> : null}
                        <span className="m-evt-title">{e.title}</span>
                      </button>
                    );
                  })}
                  {/* Entries and tasks with a time stand at their minute (TestFlight
                      125): visibly not an appointment - an outline, a diamond or
                      a box - because a due moment is not a span. */}
                  {(ovByDay.get(key) ?? []).filter((entry) => entry.minutes !== undefined).map((entry) => (
                    <button
                      key={`timed-ov-${entry.basePath}-${entry.path}`}
                      type="button"
                      className="m-overlay-entry m-cal-note m-cal-note--timed"
                      data-testid="pim-overlay-entry"
                      onClick={() => onOpenNote?.(entry.path)}
                      style={{ top: minutesToPx(entry.minutes ?? 0, PX_PER_HOUR) }}
                    >
                      <Diamond size={ICON.meta} style={{ flexShrink: 0 }} />
                      <span className="m-cal-note-title">{entry.title}</span>
                    </button>
                  ))}
                  {(tasksByDay.get(key) ?? []).filter((row) => row.dueMinutes !== null).map((row) => (
                    <div
                      key={`timed-task-${row.id}`}
                      className="m-overlay-entry m-cal-note m-cal-note--timed m-cal-note--task"
                      data-testid="pim-task"
                      style={{ top: minutesToPx(row.dueMinutes ?? 0, PX_PER_HOUR) }}
                    >
                      {taskBox(row)}
                      <button type="button" className={`m-cal-note-title${isOpenState(row.state) ? "" : " is-done"}`} onClick={() => openTaskRow(row)}>
                        {row.title}
                      </button>
                    </div>
                  ))}
                  {isToday && (
                    // Above the events, BELOW the pinned head and all-day strip
                    // (finding X2): it shared their layer and, coming later,
                    // was drawn across the strip whenever "now" scrolled under it.
                    <div aria-hidden data-testid="pim-now-line" style={{ position: "absolute", left: 0, right: 0, top: minutesToPx(nowMin, PX_PER_HOUR), borderTop: "2px solid var(--error-text)", zIndex: "var(--z-m-grid-now)", pointerEvents: "none" }} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      </div>

      {editor.element}
      {accessFor && (
        <AreaBoundary area="sheet:accountAccess" size="dialog" exit={{ label: t("common.close"), onExit: () => setAccessFor(null) }}>
        <AccountAccessSheet
          family={accessFor}
          onCancel={() => setAccessFor(null)}
          onSaved={() => { setAccessFor(null); void renewSignIn(); }}
        />
        </AreaBoundary>
      )}
    </div>
  );
}
