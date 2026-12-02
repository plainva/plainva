import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CheckSquare, Diamond, Link2, MapPin, Repeat, Square } from "lucide-react";
import { Button, ICON, blockHeightPx, formatHourMark, formatMinuteOfDay, formatMinuteRange, layoutDayEvents, layoutSpanningEvents, minutesInDay, minutesToPx, moveEventMinutes, nextLaneStartMin, fillAllDayRoom, planAllDayRows, pxToMinutes, resizeEventEndMinutes, snapMinutes } from "@plainva/ui";
import { eventColorVars, eventStateClass, eventVisualState, partitionStatus, statusLabel } from "@plainva/ui";
import type { PimEventRow } from "@plainva/core";
import { gridMoveDrop, gridResizeEnd, localDayEnd, localIsoKey } from "@plainva/ui";
import { eventDayKeys, eventDisplayTitle, formatTimeRange } from "../../services/pim/calendarModel";
import type { DueTask } from "../../services/pim/taskOverlay";
import type { OverlayEntry } from "@plainva/ui";

/**
 * A Google-Calendar-style time grid for 1..7 day columns sharing one hour
 * gutter (feedback round 3). Timed events are positioned by start/duration and
 * fanned into lanes when they overlap; all-day events and due tasks sit in a
 * strip above the grid. Clicking an empty slot creates a 30-min event; dragging
 * sets the duration. An existing event can be dragged to reschedule (body →
 * move, incl. across day columns) or resized (bottom edge → change duration);
 * a tiny drag stays a click and opens the dialog. Layout math is the shared
 * @plainva/ui time-grid helpers.
 */

/** Default hour height before the container is measured; the grid then STRETCHES
 * the 24 hours to fill the pane (responsive) and only scrolls when the window is
 * too short for MIN_PX_PER_HOUR. */
const DEFAULT_PX_PER_HOUR = 44;
const MIN_PX_PER_HOUR = 34;
const MIN_BLOCK_PX = 16;
const DRAG_THRESHOLD_PX = 4;
/** A drag under one snap step (15 min) and without a column change is a click. */
const MOVE_SNAP = 15;
const RESIZE_HANDLE_PX = 7;

/** One all-day bar lane: the bar plus the gap under it. */
const ALLDAY_BAR_H = 20;

export interface DayTimeGridProps {
  days: Date[];
  byDay: Map<string, PimEventRow[]>;
  tasksByDay?: Map<string, DueTask[]>;
  /** Database entries shown alongside the appointments (S18, plan P9a). */
  overlayByDay?: Map<string, OverlayEntry[]>;
  onOpenOverlay?: (entry: OverlayEntry) => void;
  onOverlayDragStart?: (entry: OverlayEntry) => void;
  onOverlayDragEnd?: () => void;
  onOverlayDropDay?: (dayKey: string) => void;
  overlayDragActive?: boolean;
  colorOf: (e: PimEventRow) => string;
  calName: (e: PimEventRow) => string;
  /** Current wall-clock ms; events ending before it render dimmer (past). */
  nowTs: number;
  todayKey: string;
  locale: string;
  /** Whether new events can be created (a writable calendar exists). */
  canCreate: boolean;
  /** Whether THIS event can be dragged/resized (writable calendar, not a
   * series instance) — series stay read-only until the scope editor covers
   * them. Non-editable events are click-only. */
  canEditEvent: (e: PimEventRow) => boolean;
  onEventClick: (e: PimEventRow) => void;
  /** Right-click an event block → quick-action context menu. */
  onEventContextMenu?: (e: PimEventRow, at: { x: number; y: number }) => void;
  /** Opens a task where it lives — a database entry as its note, a checkbox at its line. */
  onOpenTask?: (task: DueTask) => void;
  /** Shared tick-off control from CalendarView — passed in rather than rebuilt
   * so all three calendar surfaces offer the identical gesture (issue #34). */
  renderTaskCheckbox?: (task: DueTask, size: number, dense?: boolean) => React.ReactNode;
  /** Shared task time appearance (overdue emphasised, future muted). */
  taskTone?: (task: DueTask) => { color: string; opacity: number };
  /** Click/drag on an empty slot → create. Minutes are snapped day-minutes;
   * `anchor` is the pointer position for the quick-create popover. */
  onCreateSlot: (dayKey: string, startMin: number, endMin: number, anchor: { x: number; y: number }) => void;
  /** Drop after dragging an event body — reschedule to absolute ms (duration
   * preserved; the day may change across columns). */
  onEventMove: (e: PimEventRow, newStartMs: number, newEndMs: number) => void;
  /** Drop after dragging an event's bottom edge — new absolute end ms. */
  onEventResize: (e: PimEventRow, newEndMs: number) => void;
  /** Show the weekday header row above each column (week/3-day); the month day
   * pane passes its own header outside and hides this. */
  showColumnHeaders: boolean;
}

interface DragState {
  dayKey: string;
  col: number;
  pointerId: number;
  y0: number;
  y1: number;
  moved: boolean;
}

interface BlockDrag {
  ev: PimEventRow;
  mode: "move" | "resize";
  pointerId: number;
  pointerX: number;
  pointerY: number;
  originCol: number;
  /** Move only: minutes between the event start and the grab point. */
  grabOffsetMin: number;
  /** Move only: preserved duration, as the grid draws it (keeps the dragged block inside the day). */
  durationMin: number;
  /** Move only: the duration that is written — real milliseconds, not wall-clock minutes. */
  durationMs: number;
  /** The event's own start (clamped to its day), the instant a resize keeps. */
  startMs: number;
  /** The event's own start-of-day minutes (resize keeps it). */
  startMin: number;
  curCol: number;
  curStartMin: number;
  curEndMin: number;
  moved: boolean;
}

const eventKey = (e: PimEventRow) => `${e.accountId}-${e.calendarId}-${e.uid}-${e.start.ts}`;

export function DayTimeGrid(props: DayTimeGridProps) {
  const { days, byDay, tasksByDay, overlayByDay, onOpenOverlay, onOverlayDragStart, onOverlayDragEnd, onOverlayDropDay, overlayDragActive, colorOf, calName, nowTs, todayKey, locale, canCreate, canEditEvent, onEventClick, onEventContextMenu, onOpenTask, renderTaskCheckbox, taskTone, onCreateSlot, onEventMove, onEventResize, showColumnHeaders } = props;
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const laneRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [blockDrag, setBlockDrag] = useState<BlockDrag | null>(null);
  /** Set on a moved event drag so the trailing click does not open the dialog. */
  const suppressClickRef = useRef(false);
  // The 24 hours STRETCH to fill the pane: the hour height tracks the scroll
  // container's measured height (÷24), floored at MIN_PX_PER_HOUR so a short
  // window scrolls instead of squashing beyond legibility.
  const [pxPerHour, setPxPerHour] = useState(DEFAULT_PX_PER_HOUR);
  const dayHeight = 24 * pxPerHour;
  const [nowMin, setNowMin] = useState(() => {
    const n = new Date();
    return n.getHours() * 60 + n.getMinutes();
  });

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const h = el.clientHeight;
      if (h > 0) setPxPerHour(Math.max(MIN_PX_PER_HOUR, h / 24));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the "now" line current (minute granularity is plenty).
  useEffect(() => {
    const id = window.setInterval(() => {
      const n = new Date();
      setNowMin(n.getHours() * 60 + n.getMinutes());
    }, 60000);
    return () => window.clearInterval(id);
  }, []);

  // Auto-scroll near the current hour (or 7:00) once, when the day set changes.
  const dayKeys = useMemo(() => days.map(localIsoKey), [days]);
  const scrollKey = dayKeys.join("|");
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const focusHour = dayKeys.includes(todayKey) ? Math.max(0, new Date().getHours() - 1) : 7;
    el.scrollTop = focusHour * pxPerHour;
    // Only re-run when the visible days change, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollKey]);

  const hours = useMemo(() => Array.from({ length: 24 }, (_, h) => h), []);

  // Timed blocks per day, clamped to the day and laid out into lanes.
  const perDay = useMemo(() => {
    return days.map((day) => {
      const dayStartMs = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
      const dayEndMs = localDayEnd(day);
      const key = localIsoKey(day);
      const all = byDay.get(key) ?? [];
      const allDay = all.filter((e) => e.allDay);
      const timed = all.filter((e) => !e.allDay);
      const clamped = timed.map((e) => ({
        ev: e,
        startMs: Math.max(e.start.ts, dayStartMs),
        endMs: Math.min(Math.max(e.end.ts, e.start.ts + 1), dayEndMs),
      }));
      const laid = layoutDayEvents(clamped, (c) => eventKey(c.ev));
      const blocks = laid.map((l) => {
        const startMin = minutesInDay(l.event.startMs, dayStartMs);
        const endMin = Math.max(startMin + 1, minutesInDay(l.event.endMs, dayStartMs));
        // The real instants the block stands for (clamped to the day): a drag keeps the duration between them.
        return { ev: l.event.ev, startMin, endMin, startMs: l.event.startMs, endMs: l.event.endMs, lane: l.lane, lanes: l.lanes, span: l.span };
      });
      // A task with a time belongs IN the day, not above it (S6). Without one
      // nothing changes: it stays in the all-day strip, where a day-granular
      // due date belongs.
      const dayTasks = tasksByDay?.get(key) ?? [];
      return {
        key,
        dayStartMs,
        allDay,
        blocks,
        tasks: dayTasks.filter((t) => t.dueMinutes === undefined),
        timedTasks: dayTasks.filter((t) => t.dueMinutes !== undefined),
        // Same split as the tasks (S6): an entry WITHOUT a time is a day, and
        // belongs in the all-day strip; one WITH a time belongs in the day, or
        // the strip would claim it lasts all day.
        overlay: (overlayByDay?.get(key) ?? []).filter((e) => e.minutes === undefined),
        timedOverlay: (overlayByDay?.get(key) ?? []).filter((e) => e.minutes !== undefined),
      };
    });
  }, [days, byDay, tasksByDay, overlayByDay]);

  const hasAllDayRow = perDay.some((d) => d.allDay.length > 0 || d.tasks.length > 0 || d.overlay.length > 0);

  /**
   * Multi-day events across the visible days (S5). The same helper the month
   * grid uses — a week row and a three-day row are the same question.
   */
  const allDaySpans = useMemo(
    () => layoutSpanningEvents(perDay.map((d) => d.key), perDay.flatMap((d) => partitionStatus(d.allDay).appointments), { keysOf: eventDayKeys }),
    [perDay],
  );

  /**
   * What each day puts under the bars, in the order it is drawn: status
   * bands, single-day appointments, tasks, database entries. One list, so the
   * row can count what it shows and what it does not (E8).
   */
  const allDayItems = useMemo(
    () =>
      perDay.map((d) => {
        const split = partitionStatus(d.allDay);
        return {
          status: split.status,
          appointments: split.appointments.filter((e) => !allDaySpans.spanned.has(e)),
          tasks: d.tasks,
          overlay: d.overlay,
        };
      }),
    [perDay, allDaySpans],
  );
  // The row grows to five rows on its own; beyond that a day counts the rest
  // and one click opens the row for every day (plan Befunde 2026-10-06, K2).
  const [allDayOpen, setAllDayOpen] = useState(false);
  const allDayPlan = useMemo(() => {
    const input = {
      laneCount: allDaySpans.laneCount,
      bars: allDaySpans.bars,
      itemCounts: allDayItems.map((d) => d.status.length + d.appointments.length + d.tasks.length + d.overlay.length),
    };
    const closed = planAllDayRows({ ...input, expanded: false });
    const shown = allDayOpen ? planAllDayRows({ ...input, expanded: true }) : closed;
    const days = allDayItems.map((d, i) => {
      const [status, appointments, tasks, overlay] = fillAllDayRoom([d.status, d.appointments, d.tasks, d.overlay], shown.days[i]?.visibleItems ?? 0);
      return {
        status,
        appointments,
        tasks,
        overlay,
        hidden: shown.days[i]?.hidden ?? 0,
        // Open, the days that had a count offer the way back in its place.
        canClose: allDayOpen && (closed.days[i]?.hidden ?? 0) > 0,
      };
    });
    return { visibleLanes: shown.visibleLanes, days };
  }, [allDaySpans, allDayItems, allDayOpen]);

  // Pointer capture on the column keeps drag robust (move/up land on the same
  // element even outside its bounds) and free of the state/effect race a window
  // listener would have — so a plain click reliably fires create.
  const relY = (col: number, clientY: number) => {
    const lane = laneRefs.current[col];
    if (!lane) return 0;
    return Math.max(0, Math.min(dayHeight, clientY - lane.getBoundingClientRect().top));
  };
  const minAt = (col: number, clientY: number) => pxToMinutes(relY(col, clientY), pxPerHour);
  /** Which day column the pointer's x is over (clamped to the visible range). */
  const colAt = (clientX: number, fallback: number): number => {
    let best = fallback;
    for (let i = 0; i < perDay.length; i++) {
      const el = laneRefs.current[i];
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right) return i;
      if (i === 0 && clientX < r.left) best = 0;
      if (i === perDay.length - 1 && clientX > r.right) best = perDay.length - 1;
    }
    return best;
  };

  const onColDown = (col: number, dayKey: string, e: React.PointerEvent) => {
    if (!canCreate || e.button !== 0) return;
    laneRefs.current[col]?.setPointerCapture(e.pointerId);
    const y = relY(col, e.clientY);
    setDrag({ dayKey, col, pointerId: e.pointerId, y0: y, y1: y, moved: false });
  };
  const onColMove = (col: number, e: React.PointerEvent) => {
    setDrag((d) => {
      if (!d || d.col !== col || d.pointerId !== e.pointerId) return d;
      const y = relY(col, e.clientY);
      return { ...d, y1: y, moved: d.moved || Math.abs(y - d.y0) > DRAG_THRESHOLD_PX };
    });
  };
  const onColUp = (col: number, e: React.PointerEvent) => {
    laneRefs.current[col]?.releasePointerCapture?.(e.pointerId);
    // Read the current drag from state (not inside the updater) so onCreateSlot
    // — which sets CalendarView state — never runs during React's render phase.
    const d = drag;
    setDrag(null);
    if (d && d.col === col && d.pointerId === e.pointerId) {
      const top = Math.min(d.y0, d.y1);
      const bottom = Math.max(d.y0, d.y1);
      const startMin = snapMinutes(pxToMinutes(top, pxPerHour));
      let endMin = d.moved ? snapMinutes(pxToMinutes(bottom, pxPerHour)) : startMin + 30;
      if (endMin <= startMin) endMin = startMin + (d.moved ? 15 : 30);
      onCreateSlot(d.dayKey, startMin, Math.min(24 * 60, endMin), { x: e.clientX, y: e.clientY });
    }
  };

  // ---- existing-event drag: move (body) / resize (bottom edge) -------------
  const startBlockDrag = (mode: "move" | "resize", col: number, block: { ev: PimEventRow; startMin: number; endMin: number; startMs: number; endMs: number }, e: React.PointerEvent) => {
    e.stopPropagation(); // never let the column start a create-drag
    if (!canEditEvent(block.ev) || e.button !== 0) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const pointerMin = minAt(col, e.clientY);
    setBlockDrag({
      ev: block.ev,
      mode,
      pointerId: e.pointerId,
      pointerX: e.clientX,
      pointerY: e.clientY,
      originCol: col,
      grabOffsetMin: pointerMin - block.startMin,
      durationMin: Math.max(MOVE_SNAP, block.endMin - block.startMin),
      durationMs: Math.max(MOVE_SNAP * 60_000, block.endMs - block.startMs),
      startMs: block.startMs,
      startMin: block.startMin,
      curCol: col,
      curStartMin: block.startMin,
      curEndMin: block.endMin,
      moved: false,
    });
  };
  const onBlockMove = (e: React.PointerEvent) => {
    setBlockDrag((d) => {
      if (!d || d.pointerId !== e.pointerId) return d;
      const moved = d.moved || Math.hypot(e.clientX - d.pointerX, e.clientY - d.pointerY) > DRAG_THRESHOLD_PX;
      if (d.mode === "resize") {
        const endMin = resizeEventEndMinutes({ pointerMin: minAt(d.originCol, e.clientY), startMin: d.startMin });
        return { ...d, curEndMin: endMin, moved };
      }
      const col = colAt(e.clientX, d.originCol);
      const { startMin } = moveEventMinutes({ pointerMin: minAt(col, e.clientY), grabOffsetMin: d.grabOffsetMin, durationMin: d.durationMin });
      // The preview shows what is written (c5 review, round 3, rule 1): the real duration read on this day's clock.
      const drop = gridMoveDrop(perDay[col]?.dayStartMs ?? 0, startMin, d.durationMs);
      return { ...d, curCol: col, curStartMin: drop.startMin, curEndMin: drop.endMin, moved };
    });
  };
  const onBlockUp = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    const d = blockDrag;
    setBlockDrag(null);
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.moved) {
      // Pointer capture makes the browser-generated click after pointer-up
      // inconsistent across engines. Complete the click path here and swallow
      // the optional synthetic click below, so a sub-threshold drag always
      // opens exactly once.
      suppressClickRef.current = true;
      onEventClick(d.ev);
      return;
    }
    suppressClickRef.current = true; // a real drag happened; swallow the click
    if (d.mode === "resize") {
      onEventResize(d.ev, gridResizeEnd(perDay[d.originCol]?.dayStartMs ?? 0, d.startMs, d.curEndMin));
    } else {
      const dayStartMs = perDay[d.curCol]?.dayStartMs ?? perDay[d.originCol]?.dayStartMs ?? 0;
      const { startMs, endMs } = gridMoveDrop(dayStartMs, d.curStartMin, d.durationMs);
      onEventMove(d.ev, startMs, endMs);
    }
  };

  const untitledLabel = t("pim.untitledEvent", { defaultValue: "(ohne Titel)" });
  const gutterWidth = 76;

  return (
    <div data-testid="calendar-timegrid" style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", minHeight: 0 }}>
      {/* Column headers (week / 3-day) */}
      {showColumnHeaders && (
        <div style={{ display: "flex", flexShrink: 0, borderBottom: "1px solid var(--border-color-light)" }}>
          <div style={{ width: gutterWidth, flexShrink: 0 }} />
          {days.map((day) => {
            const key = localIsoKey(day);
            const isToday = key === todayKey;
            return (
              <div
                key={key}
                style={{
                  flex: 1,
                  minWidth: 0,
                  textAlign: "center",
                  padding: "6px 2px",
                  fontSize: "var(--text-xs)",
                  fontWeight: isToday ? 700 : 500,
                  color: isToday ? "var(--accent-color)" : "var(--text-muted)",
                  borderLeft: "1px solid var(--border-color-light)",
                }}
              >
                {new Intl.DateTimeFormat(locale, { weekday: "short", day: "numeric" }).format(day)}
              </div>
            );
          })}
        </div>
      )}

      {/* All-day / due-tasks strip */}
      {hasAllDayRow && (
        <div
          data-testid="calendar-allday-strip"
          style={{
            // A GRID, not a row of columns: a multi-day event is one bar that
            // spans them (S5), and a flex row has nothing for it to span.
            display: "grid",
            gridTemplateColumns: `${gutterWidth}px repeat(${perDay.length}, 1fr)`,
            flexShrink: 0,
            borderBottom: "1px solid var(--border-color-light)",
            background: "var(--bg-secondary)",
            // No fixed height and no scrollbar (E8): the row is as tall as
            // what `allDayPlan` lets it show, and says what it leaves out.
          }}
        >
          {/* Gutter label: the gutter (76) is wide enough for the widest
              single-word label ("GANZTÄGIG" ~65px at --text-xs, measured in the
              app font) to sit on one line. overflowWrap:normal never breaks a
              word mid-character — multi-word labels ("Toute la journée") still
              wrap between words. */}
          <div style={{ gridRow: 1, gridColumn: 1, fontSize: "var(--text-xs)", lineHeight: 1.1, color: "var(--text-faint)", textAlign: "right", padding: "4px 5px 2px 2px", textTransform: "uppercase", whiteSpace: "normal", overflowWrap: "normal" }}>
            {t("pim.allDay", { defaultValue: "Ganztägig" })}
          </div>
          {perDay.map((d, dayIndex) => (
            <div
              key={d.key}
              // Dragging a database entry here re-dates it (S18). Only armed
              // while one is actually being dragged, so nothing else changes.
              onDragOver={overlayDragActive ? (ev) => ev.preventDefault() : undefined}
              onDrop={overlayDragActive ? (ev) => { ev.preventDefault(); onOverlayDropDay?.(d.key); } : undefined}
              style={{ gridRow: 1, gridColumn: dayIndex + 2, minWidth: 0, borderLeft: "1px solid var(--border-color-light)", padding: 3, display: "flex", flexDirection: "column", gap: 2 }}
            >
              {allDayPlan.visibleLanes > 0 ? <span aria-hidden style={{ height: allDayPlan.visibleLanes * ALLDAY_BAR_H, flexShrink: 0 }} /> : null}
              {/* Status entries (S24) are a quiet band, not a block: a working
                  location is not a meeting, and a day with three of them and one
                  appointment must not look like four appointments. */}
              {allDayPlan.days[dayIndex].status.map((e) => (
                <span
                  key={`st-${e.accountId}-${e.calendarId}-${e.uid}`}
                  className={`pv-status-band pv-status-band--${e.statusKind}`}
                  data-testid="calendar-status-event"
                  data-status={e.statusKind}
                  data-tip={calName(e) || undefined}
                >
                  {statusLabel(e, t)}
                </span>
              ))}
              {allDayPlan.days[dayIndex].appointments.map((e) => (
                <button
                  key={`${e.accountId}-${e.calendarId}-${e.uid}`}
                  type="button"
                  onClick={() => onEventClick(e)}
                  onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); onEventContextMenu?.(e, { x: ev.clientX, y: ev.clientY }); }}
                  data-testid="calendar-allday-event"
                  data-state={eventVisualState(e)}
                  data-tip={`${eventDisplayTitle(e.title, untitledLabel)}${calName(e) ? ` · ${calName(e)}` : ""}`}
                  className={eventStateClass("pv-evt", eventVisualState(e), e)}
                  style={{ display: "block", textAlign: "left", border: "none", borderRadius: "var(--radius-xs)", padding: "2px 6px", cursor: "pointer", ...eventColorVars(colorOf(e)), fontSize: "var(--text-xs)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", opacity: e.end.ts <= nowTs ? 0.5 : 1 }}
                >
                  {(e.blockOf || e.blockedIn?.length) ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock", { defaultValue: "Verknüpfter Kalenderblock" })} style={{ marginRight: 3, verticalAlign: "text-bottom" }} /> : null}
                  <span className="pv-evt-title">{eventDisplayTitle(e.title, untitledLabel)}</span>
                </button>
              ))}
              {allDayPlan.days[dayIndex].tasks.map((task) => {
                const tone = taskTone?.(task) ?? { color: task.done ? "var(--text-muted)" : "var(--text-main)", opacity: 1 };
                // A container with role="button", not a <button>: the checkbox
                // inside is itself a button (nesting them is invalid HTML).
                return (
                  <div
                    key={`task-${task.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onOpenTask?.(task)}
                    onKeyDown={(ev) => {
                      if (ev.target !== ev.currentTarget) return;
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        onOpenTask?.(task);
                      }
                    }}
                    data-testid="calendar-task"
                    style={{ display: "flex", alignItems: "center", gap: 4, textAlign: "left", border: "none", background: "transparent", cursor: "pointer", padding: "1px 2px", fontSize: "var(--text-xs)", color: tone.color, opacity: tone.opacity, minWidth: 0 }}
                  >
                    {renderTaskCheckbox
                      ? renderTaskCheckbox(task, ICON.meta, true)
                      : task.done
                        ? <CheckSquare size={ICON.meta} style={{ flexShrink: 0, color: "var(--accent-color)" }} />
                        : <Square size={ICON.meta} style={{ flexShrink: 0, color: "var(--text-muted)" }} />}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: task.done ? "line-through" : "none" }}>{task.title}</span>
                  </div>
                );
              })}
              {allDayPlan.days[dayIndex].overlay.map((entry) => (
                // A database entry, drawn as a note: dashed edge, diamond, and
                // the view it came from in the tooltip. Never an event chip.
                <div
                  key={`ov-${entry.basePath}-${entry.path}`}
                  role="button"
                  tabIndex={0}
                  className="pv-overlay-entry"
                  data-testid="calendar-overlay-entry"
                  data-tip={entry.source}
                  draggable
                  onDragStart={() => onOverlayDragStart?.(entry)}
                  onDragEnd={() => onOverlayDragEnd?.()}
                  onClick={() => onOpenOverlay?.(entry)}
                  onKeyDown={(ev) => {
                    if (ev.target !== ev.currentTarget) return;
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      onOpenOverlay?.(entry);
                    }
                  }}
                >
                  <Diamond size={ICON.meta} aria-hidden style={{ flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.title}</span>
                </div>
              ))}
              {/* The day's last row when it holds more than fits: the count,
                  and — opened — the way back. Opening is for every day at
                  once; a row that is tall for one day is tall for all. */}
              {allDayPlan.days[dayIndex].hidden > 0 ? (
                <Button variant="ghost" size="sm" className="pv-allday-more" data-testid="calendar-allday-more" aria-expanded={false} onClick={() => setAllDayOpen(true)}>
                  {t("pim.allDayMore", { n: allDayPlan.days[dayIndex].hidden })}
                </Button>
              ) : allDayPlan.days[dayIndex].canClose ? (
                <Button variant="ghost" size="sm" className="pv-allday-more" data-testid="calendar-allday-less" aria-expanded onClick={() => setAllDayOpen(false)}>
                  {t("pim.allDayLess")}
                </Button>
              ) : null}
            </div>
          ))}
          {/* One bar per multi-day event, spanning the days it covers. It is a
              later grid sibling than the columns, so it paints above them
              without needing a stacking order of its own. */}
          {allDaySpans.bars.filter((bar) => bar.lane < allDayPlan.visibleLanes).map((bar) => (
            <button
              key={`span-${bar.event.accountId}-${bar.event.calendarId}-${bar.event.uid}-${bar.event.start.ts}`}
              type="button"
              onClick={() => onEventClick(bar.event)}
              onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); onEventContextMenu?.(bar.event, { x: ev.clientX, y: ev.clientY }); }}
              data-testid="calendar-allday-span"
              data-clipped-start={bar.clippedStart ? "1" : undefined}
              data-clipped-end={bar.clippedEnd ? "1" : undefined}
              data-state={eventVisualState(bar.event)}
              data-tip={`${eventDisplayTitle(bar.event.title, untitledLabel)}${calName(bar.event) ? ` · ${calName(bar.event)}` : ""}`}
              className={eventStateClass("pv-evt", eventVisualState(bar.event), bar.event)}
              style={{
                gridRow: 1,
                gridColumn: `${bar.startCol + 2} / span ${bar.endCol - bar.startCol + 1}`,
                alignSelf: "start",
                marginTop: 3 + bar.lane * ALLDAY_BAR_H,
                marginInlineStart: bar.clippedStart ? 0 : 3,
                marginInlineEnd: bar.clippedEnd ? 0 : 3,
                height: ALLDAY_BAR_H - 3,
                display: "flex",
                alignItems: "center",
                textAlign: "left",
                border: "none",
                borderStartStartRadius: bar.clippedStart ? 0 : "var(--radius-xs)",
                borderEndStartRadius: bar.clippedStart ? 0 : "var(--radius-xs)",
                borderStartEndRadius: bar.clippedEnd ? 0 : "var(--radius-xs)",
                borderEndEndRadius: bar.clippedEnd ? 0 : "var(--radius-xs)",
                padding: "0 6px",
                cursor: "pointer",
                ...eventColorVars(colorOf(bar.event)),
                fontSize: "var(--text-xs)",
                whiteSpace: "nowrap",
                overflow: "hidden",
                minWidth: 0,
                opacity: bar.event.end.ts <= nowTs ? 0.5 : 1,
              }}
            >
              {!bar.clippedStart ? (
                <span className="pv-evt-title" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                  {eventDisplayTitle(bar.event.title, untitledLabel)}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {/* Scrollable hour grid */}
      <div ref={scrollRef} style={{ flex: 1, minHeight: 0, overflow: "auto", position: "relative" }}>
        <div style={{ display: "flex", position: "relative", height: dayHeight }}>
          {/* Hour gutter */}
          <div style={{ width: gutterWidth, flexShrink: 0, position: "relative" }}>
            {hours.map((h) => (
              <div key={h} data-testid="calendar-hour-label" style={{ position: "absolute", top: h * pxPerHour, right: 6, transform: "translateY(-50%)", fontSize: "var(--text-xs)", color: "var(--text-faint)", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                {h > 0 ? formatHourMark(h, { language: locale }) : ""}
              </div>
            ))}
          </div>

          {/* Day columns. The small z-index literals below (4/5/6) order the
              create-preview, event-drag ghost and now-line ABOVE the plain
              (z-auto) event blocks — a local stacking context scoped to this
              single position:relative column, not page-level overlay/menu
              layering, so they intentionally stay small raw integers rather
              than the shared --z-* overlay scale. */}
          {perDay.map((d, col) => {
            const isToday = d.key === todayKey;
            return (
              <div
                key={d.key}
                ref={(el) => { laneRefs.current[col] = el; }}
                data-testid={`calendar-timecol-${d.key}`}
                onPointerDown={(e) => onColDown(col, d.key, e)}
                onPointerMove={(e) => onColMove(col, e)}
                onPointerUp={(e) => onColUp(col, e)}
                style={{ flex: 1, minWidth: 0, position: "relative", borderLeft: "1px solid var(--border-color-light)", cursor: canCreate ? "cell" : "default", touchAction: "none" }}
              >
                {/* Hour lines */}
                {hours.map((h) => (
                  <div key={h} style={{ position: "absolute", left: 0, right: 0, top: h * pxPerHour, borderTop: "1px solid var(--border-color-light)", opacity: 0.6 }} />
                ))}

                {/* Drag selection preview (create) */}
                {drag && drag.col === col && (() => {
                  const top = Math.min(drag.y0, drag.y1);
                  const height = Math.max(MIN_BLOCK_PX, Math.abs(drag.y1 - drag.y0));
                  const s = snapMinutes(pxToMinutes(top, pxPerHour));
                  const e = drag.moved ? snapMinutes(pxToMinutes(top + height, pxPerHour)) : s + 30;
                  return (
                    <div style={{ position: "absolute", left: 2, right: 2, top, height, background: "var(--accent-soft)", border: "1.5px dashed var(--accent-color)", borderRadius: "var(--radius-xs)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "var(--text-xs)", color: "var(--accent-color)", fontWeight: 600, pointerEvents: "none", zIndex: 4 }}>
                      {formatMinuteRange(s, e, { language: locale })}
                    </div>
                  );
                })()}

                {/* Event-drag ghost (move/resize) */}
                {blockDrag && blockDrag.moved && blockDrag.curCol === col && (() => {
                  const top = minutesToPx(blockDrag.curStartMin, pxPerHour);
                  const height = Math.max(MIN_BLOCK_PX, minutesToPx(blockDrag.curEndMin - blockDrag.curStartMin, pxPerHour));
                  return (
                    <div data-testid="calendar-drag-ghost" style={{ position: "absolute", left: 2, right: 2, top, height, background: "var(--accent-soft)", border: "1.5px dashed var(--accent-color)", borderRadius: "var(--radius-xs)", display: "flex", alignItems: "flex-start", padding: "2px 5px", fontSize: "var(--text-xs)", color: "var(--accent-color)", fontWeight: 600, pointerEvents: "none", zIndex: 6, whiteSpace: "nowrap", overflow: "hidden" }}>
                      {formatMinuteRange(blockDrag.curStartMin, blockDrag.curEndMin, { language: locale })}
                    </div>
                  );
                })()}

                {/* Timed event blocks */}
                {d.blocks.map((b, bi) => {
                  const top = minutesToPx(b.startMin, pxPerHour);
                  // The minimum height grows only into free room; a touching
                  // successor keeps this block at its true height, on one line.
                  const { height, compact } = blockHeightPx({ startMin: b.startMin, endMin: b.endMin, nextStartMin: nextLaneStartMin(d.blocks, bi), pxPerHour, minPx: MIN_BLOCK_PX });
                  const laneWidthPct = 100 / b.lanes;
                  const widthPct = laneWidthPct * b.span;
                  const leftPct = b.lane * laneWidthPct;
                  const editable = canEditEvent(b.ev);
                  const dragging = blockDrag?.moved && eventKey(blockDrag.ev) === eventKey(b.ev);
                  return (
                    <button
                      key={eventKey(b.ev)}
                      type="button"
                      data-testid="calendar-timed-event"
                      data-state={eventVisualState(b.ev)}
                      data-compact={compact ? "true" : undefined}
                      className={eventStateClass("pv-evt", eventVisualState(b.ev), b.ev)}
                      onPointerDown={(e) => {
                        // Clear a stale suppression left by a prior drag that
                        // ended off the block (resize) so this click still works.
                        suppressClickRef.current = false;
                        if (editable) startBlockDrag("move", col, b, e);
                        else e.stopPropagation();
                      }}
                      onPointerMove={onBlockMove}
                      onPointerUp={onBlockUp}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressClickRef.current) { suppressClickRef.current = false; return; }
                        onEventClick(b.ev);
                      }}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onEventContextMenu?.(b.ev, { x: e.clientX, y: e.clientY }); }}
                      data-tip={`${eventDisplayTitle(b.ev.title, untitledLabel)}${calName(b.ev) ? ` · ${calName(b.ev)}` : ""}`}
                      style={{
                        position: "absolute",
                        top,
                        height,
                        left: `calc(${leftPct}% + 2px)`,
                        width: `calc(${widthPct}% - 4px)`,
                        border: "none",
                        borderLeft: `3px solid var(--accent-on)`,
                        borderRadius: "var(--radius-xs)",
                        // The calendar colour is DATA; the state class decides
                        // whether it fills, hatches or only outlines (F7/F8).
                        ...eventColorVars(colorOf(b.ev)),
                        textAlign: "left",
                        padding: compact ? "0 5px" : "2px 5px",
                        justifyContent: compact ? "center" : undefined,
                        overflow: "hidden",
                        cursor: editable ? "grab" : "pointer",
                        opacity: dragging ? 0.4 : b.ev.end.ts <= nowTs ? 0.5 : 1,
                        touchAction: "none",
                        display: "flex",
                        flexDirection: "column",
                        gap: 1,
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "center", gap: 3, fontSize: "var(--text-xs)", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: compact ? 1 : undefined }}>
                        {b.ev.seriesMaster ? <Repeat size={ICON.meta} style={{ flexShrink: 0 }} /> : null}
                        {(b.ev.blockOf || b.ev.blockedIn?.length) ? <Link2 size={ICON.meta} aria-label={t("pim.linkedBlock", { defaultValue: "Verknüpfter Kalenderblock" })} style={{ flexShrink: 0 }} /> : null}
                        <span className="pv-evt-title" style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
                          {eventDisplayTitle(b.ev.title, untitledLabel)}
                        </span>
                      </span>
                      {height > 30 && <span style={{ fontSize: "var(--text-xs)", opacity: 0.9 }}>{formatTimeRange(b.ev, locale)}</span>}
                      {height > 48 && b.ev.location ? (
                        <span style={{ display: "flex", alignItems: "center", gap: 2, fontSize: "var(--text-xs)", opacity: 0.85, overflow: "hidden" }}>
                          <MapPin size={ICON.meta} style={{ flexShrink: 0 }} />
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{b.ev.location}</span>
                        </span>
                      ) : null}
                      {/* Resize handle (bottom edge) — only for editable, tall-enough blocks */}
                      {editable && height >= MIN_BLOCK_PX + RESIZE_HANDLE_PX && (
                        <span
                          data-testid="calendar-event-resize"
                          onPointerDown={(e) => startBlockDrag("resize", col, b, e)}
                          onPointerMove={(e) => { e.stopPropagation(); onBlockMove(e); }}
                          onPointerUp={(e) => { e.stopPropagation(); onBlockUp(e); }}
                          onClick={(e) => e.stopPropagation()}
                          aria-hidden
                          style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: RESIZE_HANDLE_PX, cursor: "ns-resize", touchAction: "none" }}
                        />
                      )}
                    </button>
                  );
                })}

                {/* Tasks with a time, at their position in the day (S6).
                    Visibly NOT an appointment: a dashed outline instead of a
                    fill, because a due moment is a deadline, not a span. The
                    checkbox ticks it off right here, through the same shared
                    path the task list uses — a second way to complete a task
                    would be a second way to get it wrong. */}
                {d.timedOverlay.map((entry) => (
                  <div
                    key={`timed-ov-${entry.basePath}-${entry.path}`}
                    role="button"
                    tabIndex={0}
                    className="pv-overlay-entry"
                    data-testid="calendar-overlay-entry"
                    data-tip={entry.source}
                    draggable
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onDragStart={() => onOverlayDragStart?.(entry)}
                    onDragEnd={() => onOverlayDragEnd?.()}
                    onClick={() => onOpenOverlay?.(entry)}
                    onKeyDown={(ev) => {
                      if (ev.target !== ev.currentTarget) return;
                      if (ev.key === "Enter" || ev.key === " ") {
                        ev.preventDefault();
                        onOpenOverlay?.(entry);
                      }
                    }}
                    style={{
                      position: "absolute",
                      top: minutesToPx(entry.minutes ?? 0, pxPerHour),
                      left: 2,
                      right: 2,
                      minHeight: MIN_BLOCK_PX,
                      background: "var(--bg-primary)",
                      borderRadius: "var(--radius-xs)",
                      padding: "1px 4px",
                    }}
                  >
                    <Diamond size={ICON.meta} aria-hidden style={{ flexShrink: 0 }} />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{entry.title}</span>
                  </div>
                ))}
                {d.timedTasks.map((task) => {
                  const top = minutesToPx(task.dueMinutes ?? 0, pxPerHour);
                  const tone = taskTone?.(task) ?? { color: task.done ? "var(--text-muted)" : "var(--text-main)", opacity: 1 };
                  return (
                    <div
                      key={`timed-task-${task.id}`}
                      role="button"
                      tabIndex={0}
                      data-testid="calendar-timed-task"
                      // The column starts a create-drag on pointerdown and
                      // captures the pointer; without this the browser never
                      // delivers the click to the checkbox inside, and ticking
                      // off silently does nothing. The event blocks stop it for
                      // the same reason.
                      onPointerDown={(ev) => ev.stopPropagation()}
                      onClick={() => onOpenTask?.(task)}
                      onKeyDown={(ev) => {
                        if (ev.target !== ev.currentTarget) return;
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          onOpenTask?.(task);
                        }
                      }}
                      style={{
                        position: "absolute",
                        top,
                        left: 2,
                        right: 2,
                        minHeight: MIN_BLOCK_PX,
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        border: "1.5px dashed var(--border-color)",
                        borderRadius: "var(--radius-xs)",
                        background: "var(--bg-primary)",
                        padding: "1px 4px",
                        cursor: "pointer",
                        fontSize: "var(--text-xs)",
                        color: tone.color,
                        opacity: tone.opacity,
                        overflow: "hidden",
                      }}
                    >
                      {renderTaskCheckbox
                        ? renderTaskCheckbox(task, ICON.meta, true)
                        : task.done
                          ? <CheckSquare size={ICON.meta} style={{ flexShrink: 0, color: "var(--accent-color)" }} />
                          : <Square size={ICON.meta} style={{ flexShrink: 0, color: "var(--text-muted)" }} />}
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textDecoration: task.done ? "line-through" : "none" }}>
                        {task.title}
                      </span>
                      <span style={{ marginInlineStart: "auto", flexShrink: 0, opacity: 0.75, fontVariantNumeric: "tabular-nums" }}>
                        {formatMinuteOfDay(task.dueMinutes ?? 0, { language: locale })}
                      </span>
                    </div>
                  );
                })}

                {/* Now line (today only).
                    It must not take pointer events: it is decoration that spans
                    the full column at exactly the current minute, so without
                    this it swallows clicks on whatever event is running RIGHT
                    NOW — the one moment an event is most likely to be clicked.
                    It cost a CI run to find, because the failure only exists
                    while the clock stands on the fixture's event. */}
                {isToday && (
                  <div aria-hidden data-testid="calendar-now-line" style={{ position: "absolute", left: 0, right: 0, top: minutesToPx(nowMin, pxPerHour), height: 0, borderTop: "2px solid var(--error-text)", pointerEvents: "none", zIndex: 5 }}>
                    <span style={{ position: "absolute", left: -3, top: -4, width: 7, height: 7, borderRadius: "var(--radius-pill)", background: "var(--error-text)" }} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
