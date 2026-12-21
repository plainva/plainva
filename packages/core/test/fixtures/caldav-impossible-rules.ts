// Expands the impossible rules of `caldav-expansion-bound.test.ts` and prints
// what came of them. A child process, so a search that never ends is ended
// by the test's limit instead of holding the test run.
import { expandIcsEvents, type ExpansionWork, type SeriesExpansionCut } from "../../src/pim/CalDavPimTarget.ts";

const one = (rule: string) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "DTSTART:20200101T000000Z", "DURATION:PT1M", `RRULE:${rule}`, "SUMMARY:w", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

const start = Date.parse("2026-10-21T08:00:00Z");
const end = Date.parse("2028-01-24T08:00:00Z");
const out = ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30", "FREQ=HOURLY;BYMONTH=4;BYMONTHDAY=31"].map((rule) => {
  const cuts: SeriesExpansionCut[] = [];
  const work: ExpansionWork = { tested: 0, returned: 0 };
  const rows = expandIcsEvents(one(rule), "cal", "/cal/w.ics", undefined, start, end, (c) => cuts.push(c), work).filter((r) => r.seriesMaster).length;
  return { rows, cuts, work };
});
process.stdout.write(JSON.stringify(out));
