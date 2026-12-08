import { useEffect, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { dayMenuPoint } from "./DayLine";
import { cx } from "./cx";
import { eventColorVars } from "../../lib/eventInk";
import type { DayStream, DayStreamItem } from "../../lib/dayStream";

/**
 * The day as one stream, drawn (plan "Heute als Tagesstrom"; mockup `Heute_Desktop_2026-12-07.html`, D and T1;
 * Design_Language.md, "Day stream"). Both shells draw their Today with it: a time column, a line with a node per
 * entry, and the entry's title with one quiet line under it. What lies in the past steps back; the place of now is a
 * red node with the clock beside it and, in it, the way to write the next journal entry.
 *
 * The shells say what a row IS (`row`): its node (an icon, or the task's box as a control), its words, what a click
 * and the menu do. The list itself is an ordered list; each entry is spoken as "time, kind: title" plus its state, so
 * a screen reader hears the day in the order it went (plan, Tests).
 */
export interface DayStreamRowView {
  /** What stands in the node: an icon, or a control of its own (a task's box) with `nodeIsControl`. */
  node: ReactNode;
  nodeIsControl?: boolean;
  /** A calendar's colour: tints the node. */
  color?: string;
  title: ReactNode;
  sub?: ReactNode;
  /** A finished task: struck through. */
  done?: boolean;
  /** The row as a screen reader says it. */
  spoken: string;
  onActivate?: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
  testId: string;
  /** Data attributes for tests and themes (`data-*` only). */
  data?: Record<`data-${string}`, string | undefined>;
  /** Stands in place of the row's body (a journal entry being edited). */
  replace?: ReactNode;
  /** The phone wraps a row for its swipe actions. */
  wrap?: (element: ReactNode) => ReactNode;
  /** Pointer handlers of the phone's hold, on the whole drawn line. */
  bodyProps?: Omit<HTMLAttributes<HTMLDivElement>, "onClick" | "onContextMenu" | "onKeyDown" | "title" | "className">;
}

export interface DayStreamListProps {
  stream: DayStream;
  /** The first column of a row: a clock time, or the word for all day. */
  timeOf: (item: DayStreamItem) => string;
  row: (item: DayStreamItem) => DayStreamRowView;
  /**
   * The way to write onto the day (the journal's capture line). On the diary's today it stands at the place of now,
   * with the clock beside it; on any other day under the last line. It is ONE list item under one key in both places,
   * so moving between days moves it and never builds it anew: what is typed in it stays (c5 rule 4).
   */
  write?: { slot: ReactNode; clock: ReactNode; spoken: string };
  /** The list's name for screen readers. */
  label: string;
  /** Shown instead of the list when the day has nothing with a time (and no place of now). */
  empty?: ReactNode;
  /** A long day's past, folded (`streamFold`). */
  fold?: { hidden: number; firstShown: number; open: boolean; onToggle: () => void; showLabel: string; hideLabel: string };
  /** The phone's denser rows. */
  compact?: boolean;
  testId?: string;
}

export function DayStreamList({ stream, timeOf, row, write, label, empty, fold, compact, testId = "day-stream" }: DayStreamListProps) {
  const hasNow = stream.nowIndex !== null;
  // While the line to write in has the focus it keeps its place before the same line (or at the end): lines that
  // arrive are put before or after it, it is never moved itself. WebKit takes the focus from a moved element, and
  // the next entry would go nowhere (review of the day stream, round 1, H2). It finds its place again on blur.
  const [heldBefore, setHeldBefore] = useState<string | null>(null);
  const splitAt = hasNow ? stream.nowIndex! : stream.items.length;
  const heldAt = heldBefore === null ? -1 : heldBefore === WRITE_AT_END ? stream.items.length : stream.items.findIndex((i) => i.key === heldBefore);
  const writeAt = write ? (heldAt >= 0 ? heldAt : splitAt) : -1;
  const hold = () => setHeldBefore((held) => held ?? (stream.items[writeAt]?.key ?? WRITE_AT_END));
  const release = () => setHeldBefore(null);
  const foldFrom = fold && fold.hidden > 0 ? fold.firstShown - fold.hidden : -1;
  const lines: ReactNode[] = [];
  const total = stream.items.length + (write ? 1 : 0);
  let position = 0;
  stream.items.forEach((item, index) => {
    if (write && writeAt === index) lines.push(writeLine(write, hasNow, position++ === total - 1, hold, release));
    if (fold && index === foldFrom) lines.push(foldLine(fold));
    if (fold && !fold.open && foldFrom >= 0 && index >= foldFrom && index < fold.firstShown) {
      position++;
      return;
    }
    lines.push(<StreamRow key={item.key} item={item} time={timeOf(item)} view={row(item)} last={position++ === total - 1} />);
  });
  if (write && writeAt === stream.items.length) lines.push(writeLine(write, hasNow, true, hold, release));
  // The list stands on an empty day too: the line to write in keeps its place in it.
  return (
    <div className="pv-daystream-wrap" data-testid={testId}>
      {stream.items.length === 0 && empty !== undefined && <div className="pv-daystream-empty">{empty}</div>}
      {lines.length > 0 && (
        <ol className={cx("pv-daystream", compact && "pv-daystream--compact")} aria-label={label} data-testid={`${testId}-list`}>
          {lines}
        </ol>
      )}
    </div>
  );
}

const WRITE_AT_END = "\u0000end";

function writeLine(write: NonNullable<DayStreamListProps["write"]>, now: boolean, last: boolean, hold: () => void, release: () => void) {
  return (
    <li
      key="write"
      className="pv-daystream-item"
      data-testid={now ? "day-stream-now" : "day-stream-write"}
      aria-label={now ? write.spoken : undefined}
      onFocus={hold}
      onBlur={(e) => { if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget))) release(); }}
    >
      <div className={cx("pv-daystream-row", now ? "pv-daystream-row--now" : "pv-daystream-row--write", last && "pv-daystream-row--last")}>
        <span className="pv-daystream-time" aria-hidden="true">{now ? write.clock : null}</span>
        <span className="pv-daystream-node" aria-hidden="true">{now && <span className="pv-daystream-dot" />}</span>
        <div className="pv-daystream-body">{write.slot}</div>
      </div>
    </li>
  );
}

function foldLine(fold: NonNullable<DayStreamListProps["fold"]>) {
  const open = fold.open;
  return (
    <li key="fold" className="pv-daystream-fold">
      <button type="button" className="pv-daystream-foldbtn" aria-expanded={open} onClick={fold.onToggle} data-testid="day-stream-fold">
        {open ? fold.hideLabel : fold.showLabel}
      </button>
    </li>
  );
}

function StreamRow({ item, time, view, last }: { item: DayStreamItem; time: string; view: DayStreamRowView; last: boolean }) {
  const acts = view.onActivate !== undefined;
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    if ((e.key === "Enter" || e.key === " ") && view.onActivate) {
      e.preventDefault();
      view.onActivate();
    } else if (view.onMenu && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      view.onMenu({ x: r.left + 24, y: r.bottom - 4 });
    }
  };
  // The whole line answers a click and the menu — time, node and words — so the target is the row; a control or a link
  // inside it (the task's box, a link in the title) keeps its own click. An entry being edited answers neither.
  const live = view.replace === undefined;
  const onClick = (e: MouseEvent<HTMLLIElement>) => {
    if ((e.target as HTMLElement).closest("a,button,input,textarea,select,label,audio,video") !== null) return;
    view.onActivate?.();
  };
  // The list item is plain, so the list stays a list of items for a screen reader; what the phone wraps for its swipe
  // is the drawn line inside it.
  const line = (
    <div
      // The phone's hold answers on the whole drawn line — time, node and words —, not only on the words (review of
      // the day stream, round 1, rule 7: every target at least 40 px).
      {...view.bodyProps}
      className={cx("pv-daystream-row", `pv-daystream-row--${item.kind}`, item.phase !== "plain" && `pv-daystream-row--${item.phase}`, last && "pv-daystream-row--last")}
    >
      <span className="pv-daystream-time" aria-hidden="true">{time}</span>
      <span className="pv-daystream-node">
        <span className={cx("pv-daystream-dot", view.nodeIsControl && "pv-daystream-dot--control")} style={view.color ? (eventColorVars(view.color) as CSSProperties) : undefined} aria-hidden={view.nodeIsControl ? undefined : true}>
          {view.node}
        </span>
      </span>
      {view.replace ?? (
        <div
          className={cx("pv-daystream-body", acts && "pv-daystream-body--acts")}
          role={acts ? "button" : undefined}
          tabIndex={acts ? 0 : undefined}
          aria-label={view.spoken}
          onKeyDown={onKeyDown}
        >
          <span className={cx("pv-daystream-title", view.done && "pv-daystream-title--done")}>{view.title}</span>
          {view.sub !== undefined && view.sub !== null && <span className="pv-daystream-sub">{view.sub}</span>}
        </div>
      )}
    </div>
  );
  return (
    <li
      className="pv-daystream-item"
      data-testid={view.testId}
      data-phase={item.phase}
      data-kind={item.kind}
      {...view.data}
      onClick={live && acts ? onClick : undefined}
      onContextMenu={live && view.onMenu ? (e) => { e.preventDefault(); view.onMenu!(dayMenuPoint(e)); } : undefined}
    >
      {view.wrap ? view.wrap(line) : line}
    </li>
  );
}

/**
 * The moment a day stream is split at, renewed only when the split changes: at `nextChange` (a minute of `dayKey`,
 * `nextStreamChange`), when the page becomes visible again, and when the day changes. In between nothing runs — no
 * interval, no re-render of the list (plan, risk 2).
 */
export function useStreamNow(dayKey: string, nextChange: number | null): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    setNow(new Date());
  }, [dayKey]);
  useEffect(() => {
    if (nextChange === null) return;
    const [y, m, d] = dayKey.split("-").map(Number);
    // The wall clock of the shown day; minutes past 24:00 run into the next morning (the Date normalises them).
    const at = new Date(y, (m ?? 1) - 1, d ?? 1, 0, nextChange).getTime();
    const timer = setTimeout(() => setNow(new Date()), Math.max(0, at - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [dayKey, nextChange]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") setNow(new Date());
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  return now;
}

/**
 * The clock beside the place of now: its own minute, renewed once a minute while the page is visible and not at all
 * while it is hidden. Only this text changes; the list around it does not render again.
 */
export function StreamClock({ format }: { format: (at: Date) => string }) {
  const [at, setAt] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      const current = new Date();
      setAt(current);
      timer = setTimeout(schedule, 60_000 - (current.getSeconds() * 1000 + current.getMilliseconds()) + 20);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, []);
  return <time className="pv-daystream-clock">{format(at)}</time>;
}
