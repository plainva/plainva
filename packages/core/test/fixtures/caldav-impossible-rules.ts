// Expands the forms of `caldav-expansion-bound.test.ts` that once froze the
// app (an expansion that never ends, or ends after many seconds) and prints
// what came of each. A child process, so a search that never ends is ended
// by the test's limit instead of holding the test run. Forms of the review of
// 21.12. (`gen-holes.mjs`), each with the name the test asserts on.
import { expandIcsEvents, type ExpansionWork, type SeriesExpansionCut } from "../../src/pim/CalDavPimTarget.ts";

const BERLIN = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];
const zoneWith = (start: string, rule: string) => [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", `DTSTART:${start}`, `RRULE:${rule}`, "END:STANDARD",
  "END:VTIMEZONE",
];

/** `start` as "…Z" (UTC) or "TZ:…" (Europe/Berlin, or the zone given). */
function object(start: string, rules: string[], zone = BERLIN): string {
  const zoned = start.startsWith("TZ:");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...(zoned ? zone : []),
    "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", zoned ? `DTSTART;TZID=Europe/Berlin:${start.slice(3)}` : `DTSTART:${start}`, "DURATION:PT30M",
    ...rules.map((r) => `RRULE:${r}`), "SUMMARY:w", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");
}

export const FORMS: Array<[string, string]> = [
  ["daily on 30 February", object("20200101T000000Z", ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30"])],
  ["hourly on 31 April", object("20200101T000000Z", ["FREQ=HOURLY;BYMONTH=4;BYMONTHDAY=31"])],
  ["daily on 30 February at 8, begun at 9 (the constructor's search)", object("20200101T090000Z", ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;BYHOUR=8"])],
  ["daily on 30 February at :00, begun at 9:30", object("20200101T093000Z", ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;BYMINUTE=0"])],
  ["hourly on 31 April at :00, begun at :30", object("20200101T093000Z", ["FREQ=HOURLY;BYMONTH=4;BYMONTHDAY=31;BYMINUTE=0"])],
  ["weekly on Mondays of February in week 30, begun on a Wednesday", object("20200101T090000Z", ["FREQ=WEEKLY;BYMONTH=2;BYDAY=MO;BYWEEKNO=30"])],
  ["daily in week 1 of June", object("20200101T090000Z", ["FREQ=DAILY;BYWEEKNO=1;BYMONTH=6"])],
  ["yearly on the first Monday of April that is the 15th", object("20200101T090000Z", ["FREQ=YEARLY;BYMONTH=4;BYDAY=1MO;BYMONTHDAY=15"])],
  ["yearly on day 366 that is a Monday", object("20200101T090000Z", ["FREQ=YEARLY;BYYEARDAY=366;BYDAY=MO"])],
  ["daily on 30 February in Berlin", object("TZ:20200101T090000", ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30"])],
  ["two rules, the second impossible", object("20200101T090000Z", ["FREQ=DAILY;COUNT=3", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30;BYHOUR=8"])],
  ["a single event whose time zone's rule is impossible", object("TZ:20261222T090000", [], zoneWith("19701025T030000", "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30"))],
  ["a single event whose time zone changes every minute", object("TZ:20261222T090000", [], zoneWith("20200101T000000", "FREQ=MINUTELY"))],
  ["a series whose time zone changes every second", object("TZ:20261201T090000", ["FREQ=DAILY;COUNT=5"], zoneWith("20200101T000000", "FREQ=SECONDLY"))],
  ["daily every 100 000 days in Berlin", object("TZ:20200101T090000", ["FREQ=DAILY;INTERVAL=100000"])],
  ["weekly every 100 000 weeks in Berlin", object("TZ:20200101T090000", ["FREQ=WEEKLY;INTERVAL=100000"])],
  ["yearly every 100 000 years", object("20200101T090000Z", ["FREQ=YEARLY;INTERVAL=100000"])],
  ["yearly every 100 000 years in Berlin", object("TZ:20200101T090000", ["FREQ=YEARLY;INTERVAL=100000"])],
  ["weekly in the last week, begun on 31 December 9999", object("TZ:99991231T090000", ["FREQ=WEEKLY;BYWEEKNO=-1"])],
];

const start = Date.parse("2026-10-21T08:00:00Z");
const end = Date.parse("2028-01-24T08:00:00Z");
const only = process.argv[2];
const out = FORMS.filter(([name]) => !only || name === only).map(([name, ics]) => {
  const cuts: SeriesExpansionCut[] = [];
  const work: ExpansionWork = { tested: 0, returned: 0 };
  let rows = -1;
  let error: string | undefined;
  try {
    rows = expandIcsEvents(ics, "cal", "/cal/w.ics", undefined, start, end, (c) => cuts.push(c), work).length;
  } catch (e) {
    error = String((e as Error)?.message ?? e).slice(0, 100);
  }
  return { name, rows, cuts, work, error };
});
process.stdout.write(JSON.stringify(out));
