import { cx } from "./cx";

/** The seven day keys of the week that holds `dayKey`, starting at `weekStart` (0 Sunday … 6 Saturday). */
export function weekOfDay(dayKey: string, weekStart: number): string[] {
  const [y, m, d] = dayKey.split("-").map(Number);
  const day = new Date(y, (m ?? 1) - 1, d ?? 1);
  const back = (day.getDay() - weekStart + 7) % 7;
  const pad = (n: number) => String(n).padStart(2, "0");
  return Array.from({ length: 7 }, (_, i) => {
    // By the calendar, never by 24-hour steps: the week a clock changes in has one day of 23 or 25 hours.
    const at = new Date(day.getFullYear(), day.getMonth(), day.getDate() - back + i);
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
  });
}

/**
 * The week of the shown day as seven buttons (plan "Heute als Tagesstrom", mockup D): the shown day filled, today
 * outlined, a dot under a day that has its daily note. The phone's date strip at the width of one week.
 */
export function WeekBar({ dayKey, todayKey, weekStart, marked, weekday, label, groupLabel, onPick, testId = "today-week" }: {
  dayKey: string;
  todayKey: string;
  weekStart: number;
  /** Days that have a daily note. */
  marked: ReadonlySet<string>;
  /** A day's short weekday name, in the app's language. */
  weekday: (dayKey: string) => string;
  /** The day's full name for screen readers. */
  label: (dayKey: string) => string;
  /** The bar's own name for screen readers. */
  groupLabel: string;
  onPick: (dayKey: string) => void;
  testId?: string;
}) {
  return (
    <div className="pv-weekbar" role="group" aria-label={groupLabel} data-testid={testId}>
      {weekOfDay(dayKey, weekStart).map((key) => (
        <button
          key={key}
          type="button"
          className={cx("pv-weekbar-day", key === dayKey && "pv-weekbar-day--on", key === todayKey && "pv-weekbar-day--today")}
          aria-pressed={key === dayKey}
          aria-label={label(key)}
          data-day={key}
          onClick={() => onPick(key)}
        >
          <span aria-hidden="true">{weekday(key)}</span>
          <span className="pv-weekbar-num" aria-hidden="true">{Number(key.slice(8, 10))}</span>
          <i className={cx("pv-weekbar-dot", !marked.has(key) && "pv-weekbar-dot--off")} aria-hidden="true" />
        </button>
      ))}
    </div>
  );
}
