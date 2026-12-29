import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck, CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { buildMonthCells, DateJumpPicker, DateJumpPopover, DateJumpTrigger, ICON, isoWeeksForCells, MenuItem, MenuLabel, MenuSurface, startOfMonth, useShowWeekNumbers, useWeekStartDay, WeekNumbersToggle, weekdayShortNames, formatDate, DAILY_NOTE_ICON } from "@plainva/ui";
import type { PimEventRow } from "@plainva/core";
import { calendarDay, checkboxJumpTerm, localDayEnd, listShownEvents, pendingEventWrites, setPendingSearchJump } from "@plainva/ui";
import { useVault } from "../contexts/VaultContext";
import { bucketEventsByDay, formatTimeRange } from "../services/pim/calendarModel";
import { compareDueTasks, loadDueTasks, type DueTask } from "../services/pim/taskOverlay";

/**
 * Sidebar calendar. Since the PIM calendar exists this widget is a day
 * OVERVIEW, not a daily-note launcher: a click opens a small day peek (events
 * + due tasks + the daily-note action), right-click offers the same as a
 * context menu. Day cells mark a daily note with a tiny sunrise glyph and
 * events with per-calendar color dots. The daily note itself is reachable
 * from the peek/menu (and the ribbon's own button).
 */

interface CalendarWidgetProps {
  /** Opens (or creates) the daily note of the given date. */
  onOpenDaily: (date: Date) => void;
  /** Opens the calendar tab focused on the given day. */
  onOpenCalendarDay?: (dayKey: string) => void;
  /**
   * What a click on a day does, where the host decides it (AppShell: the
   * calendar tab, or the daily note while no calendar account exists). Absent:
   * the calendar tab when there is one, else the daily note. The menu's
   * "Open calendar" always opens the calendar.
   */
  onPickDay?: (date: Date, dayKey: string) => void;
  /** Opens a vault note (task rows in the peek/menu). */
  onOpenNote?: (path: string) => void;
  /** Resolves which of the given dates already have a daily note. */
  loadMarkedDates?: (dates: Date[]) => Promise<Set<string>>;
  /** Date of the open daily note; highlighted with precedence over "today". */
  activeDate?: Date | null;
  /** Bump to force a refresh of the marked dates (e.g. after a note is created). */
  refreshToken?: number;
  /**
   * Very narrow sidebar: show ONE week instead of the month. A month grid below
   * ~232 px has cells of 14 px — not a calendar any more, just a pattern. The
   * week row keeps the days readable and moves the week number to the right.
   */
  weekRow?: boolean;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export const CalendarWidget: React.FC<CalendarWidgetProps> = ({ onOpenDaily, onOpenCalendarDay, onPickDay, onOpenNote, loadMarkedDates, activeDate, refreshToken, weekRow = false }) => {
  const { t, i18n } = useTranslation();
  const { pimRuntime, vaultPath, vaultAdapter, queryService, fileTreeVersion } = useVault();
  const today = new Date();
  const [viewDate, setViewDate] = useState<Date>(startOfMonth(today));
  const [marked, setMarked] = useState<Set<string>>(new Set());
  const [pickerOpen, setPickerOpen] = useState(false);
  // One choice for every calendar on this device (wish 2026-10-19).
  const [showWeeks] = useShowWeekNumbers();
  const weekStartDay = useWeekStartDay();
  const [menu, setMenu] = useState<{ dayKey: string; at: { x: number; y: number } } | null>(null);
  const [pimTick, setPimTick] = useState(0);
  const [events, setEvents] = useState<PimEventRow[]>([]);
  const [calColors, setCalColors] = useState<Map<string, string>>(new Map());
  // What was read, for the vault it was read in: kept while the menu is shut,
  // so the next opening shows it at once and the fresh read follows.
  const [taskRead, setTaskRead] = useState<{ vault: string; tasks: DueTask[] } | null>(null);
  const tasks = useMemo(() => (taskRead && taskRead.vault === vaultPath ? taskRead.tasks : []), [taskRead, vaultPath]);
  const navRef = useRef<HTMLDivElement | null>(null);
  const lang = i18n.language || "en";

  const monthLabel = formatDate(viewDate, "monthYear", { language: lang });

  // Weekday headers rotated to the chosen week start — the shared helper,
  // the same names the date jump picker shows.
  const weekdays = useMemo(() => weekdayShortNames(lang, weekStartDay), [lang, weekStartDay]);

  const monthCells = useMemo(() => buildMonthCells(viewDate, weekStartDay), [viewDate, weekStartDay]);
  /**
   * In the week row the seven days around the anchor are shown: the open daily
   * note if there is one, otherwise today — so the row always contains the day
   * the user is looking at, even after paging the month.
   */
  // `today` is a fresh Date on every render, so the memo keys on the DAY rather
  // than the instant; the same goes for the anchor.
  const anchorKey = (activeDate ?? today).toDateString();
  const weekCells = useMemo(() => {
    const anchor = new Date(anchorKey);
    const offset = (anchor.getDay() - weekStartDay + 7) % 7;
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - offset);
    return Array.from({ length: 7 }, (_, i) => new Date(first.getFullYear(), first.getMonth(), first.getDate() + i));
  }, [anchorKey, weekStartDay]);
  const cells = weekRow ? weekCells : monthCells;
  // ISO week numbers are defined on Monday rows — only offered there. They
  // survive the compact step on purpose: the DEFAULT panel width (250 px) falls
  // inside it, so dropping them there would mean a setting the user switched on
  // never shows up. The week row carries the single number instead.
  const weekNumbers = showWeeks && weekStartDay === 1 && !weekRow ? isoWeeksForCells(cells) : null;
  const rowWeekNumber = weekRow && weekStartDay === 1 ? isoWeeksForCells(cells)[0] : null;

  const prevMonth = () => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() - 1, 1));
  const nextMonth = () => setViewDate(new Date(viewDate.getFullYear(), viewDate.getMonth() + 1, 1));
  const goToday = () => { setViewDate(startOfMonth(today)); setPickerOpen(false); };
  const togglePicker = () => setPickerOpen((o) => !o);
  const closePicker = useCallback(() => setPickerOpen(false), []);
  // Mark days that already have a daily note (tiny sunrise under the number).
  useEffect(() => {
    if (!loadMarkedDates) { setMarked(new Set()); return; }
    let active = true;
    loadMarkedDates(cells).then((s) => { if (active) setMarked(s); }).catch(() => { if (active) setMarked(new Set()); });
    return () => { active = false; };
  }, [cells, refreshToken, loadMarkedDates]);

  // Opening a daily note jumps the calendar to its month so the highlight is
  // visible. `activeDate`'s identity only changes when the open note changes
  // (App recomputes it on file/vault change), so this never fights the user's
  // manual month navigation while the same note stays open.
  useEffect(() => {
    if (activeDate) setViewDate(startOfMonth(activeDate));
  }, [activeDate]);

  // PIM events of the visible grid (color dots + the peek/menu content).
  useEffect(() => {
    const onChanged = () => setPimTick((v) => v + 1);
    window.addEventListener("plainva-pim-changed", onChanged);
    // A write on its way changes what is shown too (issue 119).
    const offWrites = pendingEventWrites.subscribe(onChanged);
    return () => {
      window.removeEventListener("plainva-pim-changed", onChanged);
      offWrites();
    };
  }, []);
  useEffect(() => {
    let alive = true;
    if (!pimRuntime || cells.length === 0) {
      setEvents([]);
      setCalColors(new Map());
      return;
    }
    void (async () => {
      try {
        const startTs = cells[0].getTime();
        const endTs = localDayEnd(cells[cells.length - 1]);
        // With the events on their way, as the calendar shows them (issue 119).
        const [evs, cals] = await Promise.all([listShownEvents(pimRuntime.cache, startTs, endTs), pimRuntime.cache.listCalendars()]);
        if (!alive) return;
        setEvents(evs);
        setCalColors(new Map(cals.map((c) => [`${c.accountId} ${c.id}`, c.color ?? ""])));
      } catch {
        /* cache unreadable — keep previous */
      }
    })();
    return () => {
      alive = false;
    };
  }, [pimRuntime, cells, pimTick]);

  // Due tasks — the task database and the checkboxes in notes — through the
  // calendar tab's loader, so both calendars answer "what is due on this day"
  // the same way (TestFlight 136). Read while the day menu is open, the one
  // place this widget shows them: reading the checkboxes scans every note's
  // indexed text, and the sidebar calendar stands open beside every edit — a
  // scan per save is what made typing slow (issue 122).
  const menuOpen = menu !== null;
  useEffect(() => {
    let alive = true;
    if (!menuOpen || !vaultPath || !vaultAdapter || !queryService) return;
    void loadDueTasks({ vaultPath, vaultAdapter, queryService }, { notes: true })
      .then((out) => {
        if (alive) setTaskRead({ vault: vaultPath, tasks: out });
      })
      .catch(() => {
        if (alive) setTaskRead({ vault: vaultPath, tasks: [] });
      });
    return () => {
      alive = false;
    };
  }, [menuOpen, vaultPath, vaultAdapter, queryService, fileTreeVersion, pimTick]);

  const eventsByDay = useMemo(() => bucketEventsByDay(events), [events]);
  const tasksByDay = useMemo(() => {
    const m = new Map<string, DueTask[]>();
    for (const task of tasks) {
      const arr = m.get(task.due);
      if (arr) arr.push(task);
      else m.set(task.due, [task]);
    }
    for (const list of m.values()) list.sort(compareDueTasks);
    return m;
  }, [tasks]);

  const colorOf = useCallback(
    (e: PimEventRow) => calColors.get(`${e.accountId} ${e.calendarId}`) || "var(--accent-color)",
    [calColors]
  );

  const dateOfKey = (key: string) => {
    const [y, m, d] = key.split("-").map(Number);
    return new Date(y, (m ?? 1) - 1, d ?? 1);
  };

  const renderDay = (d: Date, key: number) => {
    const dayKey = calendarDay(d);
    const inMonth = d.getMonth() === viewDate.getMonth();
    const isToday = sameDay(d, today);
    const isActive = activeDate ? sameDay(d, activeDate) : false;
    const hasDaily = marked.has(dayKey);
    const dayEvents = eventsByDay.get(dayKey) ?? [];
    // One dot per distinct calendar color (max 3 fit the cell).
    const dotColors = [...new Set(dayEvents.map(colorOf))].slice(0, 3);
    // Visual precedence: the open daily note (filled accent) wins over today,
    // which drops to an outline so it stays recognizable but subordinate.
    const outlined = isToday && !isActive;
    return (
      <button
        key={key}
        onClick={() => (onPickDay ? onPickDay(d, dayKey) : onOpenCalendarDay ? onOpenCalendarDay(dayKey) : onOpenDaily(d))}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setMenu({ dayKey, at: { x: e.clientX, y: e.clientY } });
        }}
        aria-current={isActive ? "date" : undefined}
        data-tip={formatDate(d, "full", { language: lang })}
        data-testid={`sidecal-day-${dayKey}`}
        className="pv-rowhover"
        style={{
          position: "relative", aspectRatio: "1 / 1", border: "none", borderRadius: "var(--radius-xs)", cursor: "pointer",
          fontSize: "var(--text-ui)", padding: 0, display: "flex", alignItems: "center", justifyContent: "center",
          background: isActive ? "var(--accent-color)" : undefined,
          color: isActive ? "var(--accent-on)" : outlined ? "var(--accent-color)" : inMonth ? "var(--text-main)" : "var(--text-faint)",
          // A day that HAS a daily note is set in bold with a quiet ring. Dots
          // belong to appointments, in both calendars — the sun said the same
          // thing in a second language (finding 2026-09-22, E19).
          fontWeight: isActive || hasDaily ? 700 : outlined ? 600 : 400,
          boxShadow: hasDaily
            ? `inset 0 0 0 1.5px ${isActive ? "var(--accent-on)" : "color-mix(in srgb, var(--accent-color) 55%, transparent)"}`
            : outlined ? "inset 0 0 0 1.5px var(--accent-color)" : undefined,
        }}
      >
        {d.getDate()}
        {dotColors.length > 0 && (
          <span
            aria-hidden="true"
            className="pv-cal-dots"
            style={{
              position: "absolute", bottom: "1px", left: "50%", transform: "translateX(-50%)",
              display: "flex", alignItems: "center", gap: "2px", lineHeight: 0,
            }}
          >
            {dotColors.map((c, i) => (
              <span key={i} style={{ width: "4px", height: "4px", borderRadius: "var(--radius-pill)", background: isActive ? "var(--accent-on)" : c }} />
            ))}
          </span>
        )}
      </button>
    );
  };

  const weekCellStyle: React.CSSProperties = {
    display: "flex", alignItems: "center", justifyContent: "center",
    fontSize: "var(--text-xs)", color: "var(--text-faint)", fontVariantNumeric: "tabular-nums",
    paddingRight: "2px", borderRight: "1px solid var(--border-color-light)", marginRight: "2px",
  };

  const menuEvents = menu ? eventsByDay.get(menu.dayKey) ?? [] : [];
  const menuTasks = menu ? tasksByDay.get(menu.dayKey) ?? [] : [];

  const weekLabel = formatDate(cells[0] ?? viewDate, "monthYear", { language: lang });

  return (
    <div style={{ position: "relative", padding: "0.75rem", borderBottom: "1px solid var(--border-color-light)", flexShrink: 0 }}>
      {weekRow && (
        <div style={{ display: "flex", alignItems: "center", gap: "4px", marginBottom: "0.4rem" }}>
          <span style={{ flex: 1, minWidth: 0, fontSize: "var(--text-ui)", fontWeight: 600, textTransform: "capitalize", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{weekLabel}</span>
          <button onClick={goToday} data-testid="calendar-today" className="pv-iconbtn pv-iconbtn--sm" aria-label={t("calendar.today")} data-tip={t("calendar.today")}><CalendarCheck size={ICON.ui} /></button>
        </div>
      )}
      <div ref={navRef} hidden={weekRow} style={{ position: "relative", display: weekRow ? "none" : "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "0.5rem", gap: "2px" }}>
        <button onClick={prevMonth} className="pv-iconbtn pv-iconbtn--sm" aria-label={t("calendar.prevMonth")} data-tip={t("calendar.prevMonth")}><ChevronLeft size={ICON.ui} /></button>
        <DateJumpTrigger
          label={monthLabel}
          open={pickerOpen}
          onClick={togglePicker}
          tip={t("calendar.selectMonthYear")}
          testId="calendar-month-label"
          className="pv-sidecal-title"
        />
        <button onClick={nextMonth} className="pv-iconbtn pv-iconbtn--sm" aria-label={t("calendar.nextMonth")} data-tip={t("calendar.nextMonth")}><ChevronRight size={ICON.ui} /></button>
        <button onClick={goToday} data-testid="calendar-today" className="pv-iconbtn pv-iconbtn--sm" aria-label={t("calendar.today")} data-tip={t("calendar.today")}><CalendarCheck size={ICON.ui} /></button>

        {/* The shared date jump picker in its sidebar variant (plan Kalender
            2026-09-10, P1): year and months only — the month itself is the
            grid right underneath, so a second day grid would repeat it. */}
        <DateJumpPopover open={pickerOpen} anchorRef={navRef} onClose={closePicker} ariaLabel={t("calendar.selectMonthYear")} testId="calendar-month-picker">
          <DateJumpPicker
            value={calendarDay(viewDate)}
            weekStart={weekStartDay}
            showDays={false}
            onPick={() => {}}
            onPickMonth={(y, m) => { setViewDate(new Date(y, m, 1)); setPickerOpen(false); }}
            onClose={closePicker}
            testId="calendar-picker"
            footer={weekStartDay === 1 ? <WeekNumbersToggle weekStart={weekStartDay} /> : undefined}
          />
        </DateJumpPopover>
      </div>
      {/* container-type scopes the day-dot container query to the grid only —
          never the widget root, whose fixed context menu must not be clipped. */}
      <div style={{ display: "grid", gridTemplateColumns: weekNumbers ? "auto repeat(7, minmax(0, 1fr))" : "repeat(7, minmax(0, 1fr))", gap: "1px", containerType: "inline-size", containerName: "cal-grid" }}>
        {weekNumbers && (
          <div style={{ ...weekCellStyle, fontSize: "var(--text-xs)", textTransform: "uppercase", padding: "0.2rem 2px 0.2rem 0" }}>{t("calendar.weekShort")}</div>
        )}
        {weekdays.map((w, i) => (
          <div key={`wd-${i}`} style={{ textAlign: "center", fontSize: "var(--text-xs)", color: "var(--text-faint)", padding: "0.2rem 0", textTransform: "uppercase", overflow: "hidden", whiteSpace: "nowrap" }}>{w}</div>
        ))}
        {Array.from({ length: weekRow ? 1 : 6 }, (_, row) => {
          const rowCells = cells.slice(row * 7, row * 7 + 7);
          return (
            <React.Fragment key={`row-${row}`}>
              {weekNumbers && (
                <div data-testid="calendar-week-number" data-tip={`${t("calendar.weekShort")} ${weekNumbers[row]}`} style={weekCellStyle}>
                  {weekNumbers[row]}
                </div>
              )}
              {rowCells.map((d, i) => renderDay(d, row * 7 + i))}
            </React.Fragment>
          );
        })}
      </div>
      {rowWeekNumber !== null && (
        <div data-testid="calendar-row-week" style={{ textAlign: "right", fontSize: "var(--text-xs)", color: "var(--text-faint)", padding: "2px 2px 0 0" }}>
          {t("calendar.weekShort")} {rowWeekNumber}
        </div>
      )}


      {menu && (
        <MenuSurface open onClose={() => setMenu(null)} at={menu.at} ariaLabel={t("rightPanel.calendar", { defaultValue: "Kalender" })}>
          <MenuLabel>
            {formatDate(dateOfKey(menu.dayKey), "weekdayDayMonthLong", { language: lang })}
          </MenuLabel>
          <MenuItem
            icon={<CalendarRange size={ICON.ui} />}
            data-testid="sidecal-menu-open"
            onSelect={() => {
              const key = menu.dayKey;
              setMenu(null);
              onOpenCalendarDay?.(key);
            }}
          >
            {t("pim.openCalendar", { defaultValue: "Kalender öffnen" })}
          </MenuItem>
          <MenuItem
            icon={<DAILY_NOTE_ICON size={ICON.ui} />}
            onSelect={() => {
              const d = dateOfKey(menu.dayKey);
              setMenu(null);
              onOpenDaily(d);
            }}
          >
            {t("sidebar.newDaily", { defaultValue: "Tagesnotiz" })}
          </MenuItem>
          {menuEvents.length > 0 && <MenuLabel>{t("pim.eventsLabel", { defaultValue: "Termine" })}</MenuLabel>}
          {menuEvents.map((e) => (
            <MenuItem
              key={`${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`}
              onSelect={() => {
                const key = menu.dayKey;
                setMenu(null);
                onOpenCalendarDay?.(key);
              }}
            >
              {`${e.allDay ? t("pim.allDay", { defaultValue: "Ganztägig" }) : formatTimeRange(e, lang)} · ${e.title}`}
            </MenuItem>
          ))}
          {menuTasks.length > 0 && <MenuLabel>{t("pim.calendarTasks", { defaultValue: "Aufgaben" })}</MenuLabel>}
          {menuTasks.map((task) => (
            <MenuItem
              key={task.id}
              onSelect={() => {
                setMenu(null);
                // A checkbox opens at its line, as in the task overview.
                if (task.source === "note" && task.line) setPendingSearchJump({ path: task.path, term: checkboxJumpTerm(task.line.text) });
                onOpenNote?.(task.path);
              }}
            >
              {/* The overdue rule of the task list: an open task whose day has
                  come is said in the warning tone (issues #83/#84). */}
              <span style={!task.done && task.due <= calendarDay(today) ? { color: "var(--warning-text)", fontWeight: 600 } : undefined}>{task.title}</span>
            </MenuItem>
          ))}
        </MenuSurface>
      )}
    </div>
  );
};
