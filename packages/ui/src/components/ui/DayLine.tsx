import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from "react";
import { eventColorVars } from "../../lib/eventInk";
import { cx } from "./cx";

/** Where a row's menu opens: the pointer, or — Shift+F10 and the menu key send no position — under the row's start. */
export function dayMenuPoint(e: MouseEvent<HTMLElement>): { x: number; y: number } {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + 24, y: r.bottom - 4 };
}

/**
 * The dense line of a day surface (mockup M10, "Today" on the desktop; Design_Language.md, "Day lines"): one line
 * per appointment, task or journal entry, flat on the page — no card, no second line, no icon column.
 *
 *   [lead] [bar] title  [tag]
 *
 * `lead` is the line's fixed first column — a clock time or a task's box — so titles start on one edge down a
 * section. `bar` is a calendar's colour as a short vertical stroke. `tag` is a small label after the title: a time
 * (`quiet`) or a date that matters (`warning`, late).
 *
 * A line that leads somewhere is a container with `role="button"` (it may hold its own control, the task box —
 * nested buttons are invalid, the same rule as `Row` with `controls`): a click that starts on a control of its own
 * is left to it, Enter and Space on the line itself act. A right click — or Shift+F10 and the menu key on the
 * focused line — opens its menu at the pointer or under the line.
 */
export function DayLine({
  lead,
  leadKind = "text",
  bar,
  title,
  tag,
  tagTone = "quiet",
  done,
  onActivate,
  onMenu,
  onTag,
  tagTestId,
  tagClassName,
  className,
  testId,
  ...rest
}: {
  lead?: ReactNode;
  /** `text` (a clock time) keeps the fixed column; `control` (a task's box) is as wide as the box, the title right after it. */
  leadKind?: "text" | "control";
  /** A calendar's colour: the stroke between lead and title. */
  bar?: string;
  title: ReactNode;
  tag?: ReactNode;
  tagTone?: "quiet" | "warning";
  /** A finished task: the title struck through, as in the planner. */
  done?: boolean;
  onActivate?: () => void;
  onMenu?: (at: { x: number; y: number }) => void;
  /**
   * The tag is a control of its own: a late task's date opens the date sheet on the phone (mockup T1). A tap on it is
   * the tag's, a tap beside it still the line's.
   */
  onTag?: () => void;
  tagTestId?: string;
  /** The tag's own class, where a shell lets its hit area grow (`.m-today-overdue`). */
  tagClassName?: string;
  className?: string;
  testId?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "onClick" | "title" | "className" | "onContextMenu" | "onKeyDown">) {
  const body = (
    <>
      {lead !== undefined && lead !== null && <span className={cx("pv-dayline-lead", leadKind === "control" && "pv-dayline-lead--control")}>{lead}</span>}
      {bar !== undefined && <i className="pv-dayline-bar" aria-hidden="true" style={eventColorVars(bar) as CSSProperties} />}
      <span className={cx("pv-dayline-title", done && "pv-dayline-title--done")}>
        <bdi>{title}</bdi>
        {tag !== undefined && tag !== null && tag !== "" && (onTag ? (
          <button type="button" className={cx("pv-dayline-tag", `pv-dayline-tag--${tagTone}`, tagClassName)} data-testid={tagTestId} onClick={onTag}>{tag}</button>
        ) : (
          <span className={cx("pv-dayline-tag", `pv-dayline-tag--${tagTone}`, tagClassName)} data-testid={tagTestId}>{tag}</span>
        ))}
      </span>
    </>
  );
  const onContextMenu = onMenu
    ? (e: MouseEvent<HTMLElement>) => {
        e.preventDefault();
        onMenu(dayMenuPoint(e));
      }
    : undefined;
  if (!onActivate) {
    return (
      <div className={cx("pv-dayline", leadKind === "control" && "pv-dayline--control", className)} data-testid={testId} onContextMenu={onContextMenu} {...rest}>
        {body}
      </div>
    );
  }
  return (
    <div
      className={cx("pv-dayline", "pv-dayline--acts", leadKind === "control" && "pv-dayline--control", className)}
      role="button"
      tabIndex={0}
      data-testid={testId}
      onClick={(e) => {
        // A click that started on one of the line's own controls belongs to it.
        if ((e.target as HTMLElement).closest("button,a,input,select,textarea,label")) return;
        onActivate();
      }}
      onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
        if (e.target !== e.currentTarget) return;
        // Shift+F10 and the menu key open the line's menu here, not through the browser's own `contextmenu`: WebKit
        // sends none for them (found by the Today E2E in WebKit, 2026-12-08), Chromium does.
        if (onMenu && (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey))) {
          e.preventDefault();
          const r = e.currentTarget.getBoundingClientRect();
          onMenu({ x: r.left + 24, y: r.bottom - 4 });
          return;
        }
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        onActivate();
      }}
      onContextMenu={onContextMenu}
      {...rest}
    >
      {body}
    </div>
  );
}

/**
 * A quiet line with one action after a middle dot (mockup M10, the daily note: "Journal/2026-11-10 · open"): the
 * text says what, the link-like button does it.
 */
export function DayQuietLine({
  text,
  action,
  testId,
}: {
  text: ReactNode;
  action?: { label: ReactNode; onClick: () => void; testId?: string };
  testId?: string;
}) {
  return (
    <p className="pv-daynames pv-daynames--quiet" data-testid={testId}>
      <bdi>{text}</bdi>
      {action && (
        <>
          <span className="pv-daynames-sep" aria-hidden="true">·</span>
          <button type="button" className="pv-daynames-item pv-daynames-item--action" data-testid={action.testId} onClick={action.onClick}>
            {action.label}
          </button>
        </>
      )}
    </p>
  );
}

/**
 * Names on one line, parted by "·" (mockup M10, "edited today"): each name a quiet link-like button that opens its
 * note, with its own menu. The line wraps between names, never inside one's button.
 */
export function DayNames({
  items,
  className,
  testId,
}: {
  items: ReadonlyArray<{ key: string; label: ReactNode; onOpen: () => void; onMenu?: (at: { x: number; y: number }) => void; testId?: string }>;
  className?: string;
  testId?: string;
}) {
  return (
    <p className={cx("pv-daynames", className)} data-testid={testId}>
      {items.map((item, i) => (
        <span key={item.key} className="pv-daynames-cell">
          {i > 0 && <span className="pv-daynames-sep" aria-hidden="true">·</span>}
          <button
            type="button"
            className="pv-daynames-item"
            data-testid={item.testId}
            onClick={item.onOpen}
            onContextMenu={
              item.onMenu
                ? (e) => {
                    e.preventDefault();
                    item.onMenu!(dayMenuPoint(e));
                  }
                : undefined
            }
          >
            <bdi>{item.label}</bdi>
          </button>
        </span>
      ))}
    </p>
  );
}
