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

/** `start` as "…Z" (UTC) or "TZ:…" (Europe/Berlin, or the zone given); `extra` lines of the event, a DURATION among them replacing the half hour. */
function object(start: string, rules: string[], zone = BERLIN, extra: string[] = []): string {
  const zoned = start.startsWith("TZ:");
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...(zoned ? zone : []),
    "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", zoned ? `DTSTART;TZID=Europe/Berlin:${start.slice(3)}` : `DTSTART:${start}`,
    ...(extra.some((l) => l.startsWith("DURATION")) ? [] : ["DURATION:PT30M"]),
    ...rules.map((r) => `RRULE:${r}`), ...extra, "SUMMARY:w", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");
}

const year = (n: number) => String(n).padStart(4, "0");
/**
 * A zone of RDATE parts only, 1 000 of them, and an event whose 1 000 RDATEs
 * reach a new year every six years: ical.js works the whole zone out again
 * for each (review of 21.12., H2: 12.8 s, nothing counted).
 */
const rdateZone = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "DTSTART:19700101T000000",
  ...Array.from({ length: 1_000 }, (_, i) => `RDATE:${year(1971 + i)}0101T000000`),
  "END:STANDARD", "END:VTIMEZONE",
];
/**
 * A zone that changes every second, 4 900 times (review of 21.12., H4): it
 * fits one expansion's cap, and then every time turned into UTC near those
 * changes walks all of them, uncounted.
 */
const everySecond = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0500", "DTSTART:19700101T000000", "RRULE:FREQ=SECONDLY;COUNT=4900", "END:STANDARD",
  "END:VTIMEZONE",
];
const everySecondByRdate = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0500", "DTSTART:19700101T000000",
  ...Array.from({ length: 4_900 }, (_, i) => `RDATE:19700101T${String(Math.floor(i / 3600)).padStart(2, "0")}${String(Math.floor(i / 60) % 60).padStart(2, "0")}${String(i % 60).padStart(2, "0")}`),
  "END:STANDARD", "END:VTIMEZONE",
];
const exdatesAtTwo = (n: number) => Array.from({ length: n }, () => "EXDATE;TZID=Europe/Berlin:19700101T020000");
const rdatesEverySixYears = Array.from({ length: 1_000 }, (_, i) => `RDATE;TZID=Europe/Berlin:${year(2032 + 6 * i)}0101T090000`);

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
  // The review of 21.12.: steps ical.js took without a candidate (H1), a
  // zone worked out again and again (H2), a duration stepped month by month (B1).
  ["daily every 100 000 000 days", object("20261222T090000Z", ["FREQ=DAILY;INTERVAL=100000000"])],
  ["weekly every 2 000 000 000 weeks", object("20261222T090000Z", ["FREQ=WEEKLY;INTERVAL=2000000000"])],
  ["hourly every 2 000 000 000 hours", object("20261222T090000Z", ["FREQ=HOURLY;INTERVAL=2000000000"])],
  ["a single event whose time zone's rule steps 2 000 000 000 days", object("TZ:20261222T090000", [], zoneWith("19701025T030000", "FREQ=DAILY;INTERVAL=2000000000"))],
  ["a series in a zone of 1 000 RDATEs, with RDATEs every six years", object("TZ:20261222T090000", ["FREQ=YEARLY;COUNT=2"], rdateZone, rdatesEverySixYears)],
  ["the same with EXDATEs", object("TZ:20261222T090000", ["FREQ=YEARLY;COUNT=2"], rdateZone, rdatesEverySixYears.map((l) => l.replace("RDATE", "EXDATE")))],
  ["a single event lasting 99 999 999 999 days", object("20261222T090000Z", [], BERLIN, ["DURATION:P99999999999D"])],
  ["a series of events lasting 99 999 999 999 days", object("20261222T090000Z", ["FREQ=DAILY;COUNT=3"], BERLIN, ["DURATION:P99999999999D"])],
  ["a single event lasting 1 000 000 000 days", object("20261222T090000Z", [], BERLIN, ["DURATION:P1000000000D"])],
  ["every second, in a zone that changes every second", object("TZ:19700101T020000", ["FREQ=SECONDLY"], everySecond, ["DURATION:PT1S"])],
  ["every minute, in a zone that changes every second", object("TZ:19700101T020000", ["FREQ=MINUTELY"], everySecond, ["DURATION:PT1S"])],
  ["a daily series with 600 EXDATEs, in a zone that changes every second", object("TZ:20261201T090000", ["FREQ=DAILY"], everySecond, exdatesAtTwo(600))],
  ["a daily series with 1 000 EXDATEs, in a zone of 4 900 RDATEs a second apart", object("TZ:20261201T090000", ["FREQ=DAILY"], everySecondByRdate, exdatesAtTwo(1_000))],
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
