import { DATE_STYLES, dateTimeLayout, formatDate, formatDateTime, formatHourMark, formatTime, type DateStyle, type HourCycle } from "../../../../packages/ui/src/lib/dateTimeFormat";
import { APP_LANGUAGES } from "../../../../packages/ui/src/services/languages";

/**
 * The date/time formatter in the page's own engine (interface plan O2, review
 * c1-1 S-1): the WebKit job is the engine of the Linux shell, of macOS and the
 * iPhone; the Chromium suite the engine of Android and WebView2. Each engine
 * brings its own ICU, and the joint between a day and its time is read from
 * the engine's own patterns — so the class is checked where it runs.
 */
export interface DateTimeProbeWindow {
  dateTimeProbe: {
    /** Every shape × ten languages × both hour cycles × 0, 9, 14 o'clock: what does not hold. */
    jointFailures(): string[];
    hourMark(hour: number, language: string, hourCycle: HourCycle): string;
    dateTime(at: number, language: string, hourCycle: HourCycle, date: DateStyle): string;
  };
}

const core = (text: string) => text.replace(/[^\p{L}\p{N}]/gu, "");

(window as unknown as DateTimeProbeWindow).dateTimeProbe = {
  jointFailures() {
    const failures: string[] = [];
    for (const { code: language } of APP_LANGUAGES) {
      for (const hourCycle of ["h12", "h23"] as const) {
        for (const style of Object.keys(DATE_STYLES) as DateStyle[]) {
          for (const hour of [0, 9, 14]) {
            const when = new Date(2026, 10, 9, hour, 5);
            const options = { language, hourCycle, date: style };
            const layout = dateTimeLayout(when, options);
            const label = `${language} ${hourCycle} ${style} ${hour}:05`;
            if (!layout) {
              failures.push(`${label}: no layout`);
              continue;
            }
            if (layout.fallback) failures.push(`${label}: fell back`);
            if (layout.time !== formatTime(when, { language, hourCycle })) failures.push(`${label}: time "${layout.time}"`);
            if (core(layout.date) !== core(formatDate(when, style, { language }))) failures.push(`${label}: day "${layout.date}" against "${formatDate(when, style, { language })}"`);
            for (const literal of [layout.lead, layout.joiner, layout.trail]) if (/\d/.test(literal)) failures.push(`${label}: a digit in "${literal}"`);
            const [first, second] = layout.order === "date-time" ? [layout.date, layout.time] : [layout.time, layout.date];
            const shown = formatDateTime(when, options);
            if (shown !== `${layout.lead}${first}${layout.joiner}${second}${layout.trail}`) failures.push(`${label}: shown "${shown}"`);
          }
        }
      }
    }
    return failures;
  },
  hourMark: (hour, language, hourCycle) => formatHourMark(hour, { language, hourCycle }),
  dateTime: (at, language, hourCycle, date) => formatDateTime(at, { language, hourCycle, date }),
};
