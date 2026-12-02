/**
 * Pure time-grid math shared by the desktop and mobile calendars (feedback
 * round 3): laying overlapping timed events into side-by-side lanes and the
 * pixel↔minute conversions the day/week columns use for positioning blocks
 * and for click/drag event creation. No DOM, no framework — unit tested.
 */

/** Minimal timed-event shape the grid positions. Timestamps are local ms. */
export interface TimeGridEvent {
  startMs: number;
  endMs: number;
}

/** A timed event placed into a lane (column) among its overlapping neighbours. */
export interface LaidOutEvent<T extends TimeGridEvent> {
  event: T;
  /** 0-based lane within the event's overlap cluster. */
  lane: number;
  /** Total lanes in that cluster — divide the column width by this. */
  lanes: number;
  /**
   * How many lanes the event may occupy, starting at `lane` and growing to the
   * right — every lane it can take is one no clustered neighbour uses while
   * this event runs. 1 means "its own lane only". Width = span / lanes.
   * Without it an event that overlapped nothing at its own time still got a
   * third of the column because the cluster had three lanes (finding
   * 2026-09-04: it read as a collision with the event above it).
   */
  span: number;
}

/** Point events get a 1 ms sliver so simultaneous starts still overlap. */
function effectiveEnd(e: TimeGridEvent): number {
  return Math.max(e.endMs, e.startMs + 1);
}

/** Half-open intervals: touching (end == start) is not overlapping. */
function overlaps(a: TimeGridEvent, b: TimeGridEvent): boolean {
  return a.startMs < effectiveEnd(b) && b.startMs < effectiveEnd(a);
}

/**
 * Assign overlapping timed events to side-by-side lanes (greedy interval-graph
 * colouring). Events are grouped into clusters of transitive overlap; within a
 * cluster each event takes the lowest lane whose previous event has already
 * ended, and every event in the cluster reports the cluster's lane count so the
 * caller divides the column width evenly. Deterministic: sorted by start, then
 * end, then the optional stable key.
 */
export function layoutDayEvents<T extends TimeGridEvent>(events: T[], keyOf?: (e: T) => string): LaidOutEvent<T>[] {
  const sorted = [...events].sort(
    (a, b) => a.startMs - b.startMs || a.endMs - b.endMs || (keyOf ? keyOf(a).localeCompare(keyOf(b)) : 0)
  );
  const out: LaidOutEvent<T>[] = [];
  let cluster: { event: T; lane: number }[] = [];
  let clusterMaxEnd = -Infinity;
  let laneEnds: number[] = []; // effectiveEnd of the last event in each lane

  const flush = () => {
    const lanes = laneEnds.length || 1;
    for (const c of cluster) {
      // Grow to the right while the next lane is free for the whole run.
      let span = 1;
      while (c.lane + span < lanes && !cluster.some((o) => o.lane === c.lane + span && overlaps(o.event, c.event))) span += 1;
      out.push({ event: c.event, lane: c.lane, lanes, span });
    }
    cluster = [];
    laneEnds = [];
    clusterMaxEnd = -Infinity;
  };

  for (const e of sorted) {
    if (cluster.length > 0 && e.startMs >= clusterMaxEnd) flush();
    // Lowest lane whose previous event has ended by this event's start.
    let lane = laneEnds.findIndex((end) => end <= e.startMs);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(effectiveEnd(e));
    } else {
      laneEnds[lane] = effectiveEnd(e);
    }
    cluster.push({ event: e, lane });
    clusterMaxEnd = Math.max(clusterMaxEnd, effectiveEnd(e));
  }
  flush();
  return out;
}

/**
 * When the next block in the same lane starts, in minutes — or null when
 * nothing follows. "Same lane" is the lane INDEX: two touching events in
 * consecutive clusters both sit in lane 0, and that is exactly the pair the
 * minimum height used to overpaint.
 */
export function nextLaneStartMin<T extends { lane: number; startMin: number; endMin: number }>(blocks: readonly T[], index: number): number | null {
  const me = blocks[index];
  let next: number | null = null;
  for (let i = 0; i < blocks.length; i += 1) {
    if (i === index) continue;
    const b = blocks[i];
    if (b.lane !== me.lane || b.startMin < me.endMin) continue;
    if (next === null || b.startMin < next) next = b.startMin;
  }
  return next;
}

/**
 * The pixel height a block is drawn with (finding 2026-09-04): never below
 * `minPx` so a short event stays clickable — but the padding may only grow
 * into FREE room. When the next block in the lane begins where this one ends,
 * the block keeps its true height and reports `compact`, so the caller sets
 * its label on one tight line instead of letting 5 px of border and corner
 * lie on the head of the following event (that read as an overlap).
 */
export function blockHeightPx(opts: { startMin: number; endMin: number; nextStartMin: number | null; pxPerHour: number; minPx: number }): { height: number; compact: boolean } {
  const natural = minutesToPx(Math.max(1, opts.endMin - opts.startMin), opts.pxPerHour);
  const padded = Math.max(natural, opts.minPx);
  if (opts.nextStartMin === null) return { height: padded, compact: false };
  const room = minutesToPx(opts.nextStartMin - opts.startMin, opts.pxPerHour);
  const height = Math.max(natural, Math.min(padded, room));
  return { height, compact: height < opts.minPx };
}

const DAY_MINUTES = 24 * 60;

/** Local-midnight ms of the civil day containing `ms`. */
export function startOfDayMs(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Minute of the given day by the wall clock, clamped to [0, 1440]: before the
 * day's local midnight is 0, from the next day's midnight on is 1440. Read off
 * the clock, not as elapsed time — on a day the clock changes a 14:00
 * appointment still sits at the 14:00 line of the grid (c5 review 2026-12-01).
 */
export function minutesInDay(ms: number, dayStartMs: number): number {
  // Before the day is 0; from its first instant on the clock is read — a day that begins at 01:00 (the clock skipped
  // midnight) has its first appointment at the 01:00 line, not at 00:00 (c5 review, round 2).
  if (ms < dayStartMs) return 0;
  const start = new Date(dayStartMs);
  if (ms >= new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1).getTime()) return DAY_MINUTES;
  const d = new Date(ms);
  return Math.max(0, Math.min(DAY_MINUTES, d.getHours() * 60 + d.getMinutes() + Math.round((d.getSeconds() * 1000 + d.getMilliseconds()) / 60000)));
}

/** The instant of minute `minutes` (0..1440) of the day starting at `dayStartMs`, by the wall clock; 1440 is the next day's midnight. */
export function msAtDayMinute(dayStartMs: number, minutes: number): number {
  const start = new Date(dayStartMs);
  return new Date(start.getFullYear(), start.getMonth(), start.getDate(), 0, minutes).getTime();
}

/**
 * Where a block dragged in the time grid lands (c5 review, round 2: a duration stays a duration). Its START is the
 * wall-clock minute it was dropped on — over a skipped time the next instant there is; its END is that start plus
 * the event's own duration in milliseconds, never a wall-clock minute: across a change of the clock the event keeps
 * the length it had. On an ordinary day this is what the grid always wrote (`dayStart + minute · 60 000`) for an
 * event on whole minutes; an event with seconds keeps them (main rounded its length to minutes).
 */
export function gridMoveTarget(dayStartMs: number, startMin: number, durationMs: number): { startMs: number; endMs: number } {
  const startMs = msAtDayMinute(dayStartMs, startMin);
  return { startMs, endMs: startMs + durationMs };
}

/**
 * A move as the grid shows it while the block is dragged AND as it is written (c5 review, round 3, rule 1): the
 * start minute the drag snapped to, the instants `gridMoveTarget` writes, and the end minute those instants read on
 * the day's wall clock — so the preview never shows a wall-clock length the write does not keep. When the real
 * duration would run past the day's end, the start moves back (in whole steps) until it fits, as the grid has
 * always kept a dragged block inside its day.
 */
export function gridMoveDrop(dayStartMs: number, startMin: number, durationMs: number, step = 15): { startMin: number; endMin: number; startMs: number; endMs: number } {
  const dayEndMs = msAtDayMinute(dayStartMs, DAY_MINUTES);
  let min = startMin;
  let { startMs, endMs } = gridMoveTarget(dayStartMs, min, durationMs);
  if (endMs > dayEndMs) {
    min = Math.max(0, Math.floor(minutesInDay(dayEndMs - durationMs, dayStartMs) / step) * step);
    ({ startMs, endMs } = gridMoveTarget(dayStartMs, min, durationMs));
  }
  const shownStart = minutesInDay(startMs, dayStartMs);
  return { startMin: shownStart, endMin: Math.max(shownStart + 1, minutesInDay(endMs, dayStartMs)), startMs, endMs };
}

const WALL_SCAN_STEP_MS = 5 * 60_000;
const WALL_SCAN_REACH_MS = 3 * 60 * 60_000;

/** The minute `ms` reads on the wall clock, counted from the local midnight that begins the civil day `day`. */
function wallMinuteFrom(day: Date, ms: number): number {
  const d = new Date(ms);
  const sameDay = d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate();
  const minute = d.getHours() * 60 + d.getMinutes();
  if (sameDay) return d.getSeconds() === 0 && d.getMilliseconds() === 0 ? minute : minute + 0.5;
  return ms < day.getTime() ? minute - DAY_MINUTES : minute + DAY_MINUTES;
}

/**
 * Every instant at which the wall clock of the day starting at `dayStartMs` reads minute `minute`, earliest first:
 * none where the clock skips the minute, two where it repeats it, one on any other day.
 */
export function wallMinuteInstants(dayStartMs: number, minute: number): number[] {
  const day = new Date(dayStartMs);
  const civil = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const base = msAtDayMinute(dayStartMs, minute);
  const found: number[] = [];
  for (let t = base - WALL_SCAN_REACH_MS; t <= base + WALL_SCAN_REACH_MS; t += WALL_SCAN_STEP_MS) {
    if (wallMinuteFrom(civil, t) === minute) found.push(t);
  }
  return found;
}

/**
 * The new end of a block whose bottom edge was dragged in the time grid onto the line `endMin` (c5 review, round 3,
 * rule 1): a dragged edge is an INSTANT — the instant that line stands for on the day's wall clock, not a length laid
 * onto the start. Where the clock reads the line twice, the earliest reading at least one step after the start; where
 * the line does not exist (the clock skips it), the next instant there is; never on or before the start — at least
 * one step after it. The edge then stands on the line it was dragged to. On an ordinary day this is what the grid
 * always wrote (`dayStart + endMinute · 60 000`), byte for byte.
 */
export function gridResizeEnd(dayStartMs: number, startMs: number, endMin: number, step = 15): number {
  const earliest = startMs + step * 60_000;
  if (endMin >= DAY_MINUTES) return Math.max(earliest, msAtDayMinute(dayStartMs, DAY_MINUTES));
  const readings = wallMinuteInstants(dayStartMs, endMin);
  for (const t of readings) if (t >= earliest) return t;
  if (readings.length === 0) {
    // The clock skips the line: the first instant after the gap, where the clock reads past it.
    const day = new Date(dayStartMs);
    const civil = new Date(day.getFullYear(), day.getMonth(), day.getDate());
    let t = msAtDayMinute(dayStartMs, endMin);
    for (let back = 0; back < 180 && wallMinuteFrom(civil, t - 60_000) > endMin; back++) t -= 60_000;
    if (t >= earliest) return t;
  }
  return earliest;
}

/** Snap a minute value to the nearest `step` (default 15), clamped to the day. */
export function snapMinutes(min: number, step = 15): number {
  const snapped = Math.round(min / step) * step;
  return Math.max(0, Math.min(DAY_MINUTES, snapped));
}

/** Pixel offset within the grid → minute of day, given the row height per hour. */
export function pxToMinutes(px: number, pxPerHour: number): number {
  if (pxPerHour <= 0) return 0;
  return Math.max(0, Math.min(DAY_MINUTES, (px / pxPerHour) * 60));
}

/** Minute of day → pixel offset within the grid. */
export function minutesToPx(min: number, pxPerHour: number): number {
  return (min / 60) * pxPerHour;
}

/** "HH:MM" (24h, zero-padded) for a minute-of-day value. */
export function minutesToHHMM(min: number): string {
  const m = Math.max(0, Math.min(DAY_MINUTES, Math.round(min)));
  const h = Math.floor(m / 60) % 24;
  return `${String(h).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * Drag an existing block to a new time, keeping its duration. `pointerMin` is
 * the pointer's minute-of-day; `grabOffsetMin` is how far inside the block it
 * was grabbed (pointerMin − startMin at grab time). The result is snapped and
 * clamped so the whole block stays within the day.
 */
export function moveEventMinutes(opts: { pointerMin: number; grabOffsetMin: number; durationMin: number; step?: number }): { startMin: number; endMin: number } {
  const step = opts.step ?? 15;
  const duration = Math.max(step, Math.round(opts.durationMin));
  const raw = Math.round((opts.pointerMin - opts.grabOffsetMin) / step) * step;
  const startMin = Math.max(0, Math.min(DAY_MINUTES - duration, raw));
  return { startMin, endMin: startMin + duration };
}

/**
 * Drag a block's bottom edge to a new end, keeping the start and at least one
 * snap step of height. Snapped and clamped to the day.
 */
export function resizeEventEndMinutes(opts: { pointerMin: number; startMin: number; step?: number }): number {
  const step = opts.step ?? 15;
  const raw = Math.round(opts.pointerMin / step) * step;
  return Math.max(opts.startMin + step, Math.min(DAY_MINUTES, raw));
}
