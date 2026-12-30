// What the counter costs an ordinary expansion (review of 21.12., H5: the
// first wrapping of `Time.adjust` made every expansion 1.56 times as slow).
// The same loop over ordinary series runs on the ical.js the CalDAV target
// wraps, inside `withMeteredIcal`, and on a second, untouched copy of
// ical.js, alternately in this one process: wrapping a prototype also
// changes how the engine treats the copy it is done to, so the plain side
// must be a copy that is never wrapped. Prints the ratio of the best rounds.
import ICAL from "ical.js";
import { withMeteredIcal } from "../../src/pim/CalDavPimTarget.ts";

type Ical = typeof ICAL;
const plainIcal: Ical = (await import(`${import.meta.resolve("ical.js")}?plain`)).default;

const zone = (tz: string, since: string) => [
  "BEGIN:VTIMEZONE", `TZID:${tz}`,
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", `DTSTART:${since}T030000`, "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", `DTSTART:${since}T020000`, "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT",
  "END:VTIMEZONE",
];
const object = (tz: string, since: string, start: string, rule: string) => [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone(tz, since),
  "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", `DTSTART;TZID=${tz}:${start}`, "DURATION:PT1H", `RRULE:${rule}`, "SUMMARY:w", "END:VEVENT",
  "END:VCALENDAR", "",
].join("\r\n");
const OBJECTS = [
  object("Europe/Berlin", "19700101", "19700105T090000", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"),
  object("W. Europe Standard Time", "16010101", "19700105T090000", "FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=1"),
  object("W. Europe Standard Time", "16010101", "20250101T090000", "FREQ=MINUTELY;INTERVAL=15;BYHOUR=9,10,11;BYDAY=MO,TU,WE,TH,FR"),
  object("Europe/Berlin", "19700101", "20200101T090000", "FREQ=WEEKLY;BYDAY=MO,WE,FR"),
  object("Europe/Berlin", "19700101", "19901220T090000", "FREQ=YEARLY"),
  object("Europe/Berlin", "19700101", "20261101T090000", "FREQ=DAILY"),
];
const RANGE_START = Date.parse("2026-12-01T00:00:00Z");
const RANGE_END = RANGE_START + 400 * 86_400_000;

// What `expandIcsEvents` does with ical.js for a series, without the rows.
const expand = (ical: Ical) => {
  let seen = 0;
  for (const ics of OBJECTS) {
    const master = new ical.Component(ical.parse(ics)).getFirstSubcomponent("vevent")!;
    const event = new ical.Event(master);
    const expansion = new ical.RecurExpansion({ component: master, dtstart: event.startDate });
    for (let next = expansion.next(), n = 0; next && n < 500; next = expansion.next(), n++) {
      if (next.toJSDate().getTime() >= RANGE_END) break;
      const details = event.getOccurrenceDetails(next);
      if (details.endDate.toJSDate().getTime() > RANGE_START) seen += details.startDate.toJSDate().getTime() > 0 ? 1 : 0;
    }
  }
  return seen;
};
const meter = { count: () => true, zoneExpands: () => {} };
const timed = (body: () => void) => {
  const t = performance.now();
  body();
  return performance.now() - t;
};
let plain = Infinity;
let counted = Infinity;
let same = true;
// Two rounds each to warm both copies up, then twelve, the order turned
// every round (the side measured second ran on a warmer engine, and a
// burst of load on a shared runner hit whichever side ran then): the best
// of each side.
const ROUNDS = 14;
for (let round = 0; round < ROUNDS; round++) {
  let a = 0;
  let b = 0;
  const plainRun = () => timed(() => (a = expand(plainIcal)));
  const countedRun = () => timed(() => withMeteredIcal(meter, () => (b = expand(ICAL))));
  const [p, c] = round % 2 === 0 ? [plainRun(), countedRun()] : (() => { const c = countedRun(); return [plainRun(), c]; })();
  if (round >= 2) {
    plain = Math.min(plain, p);
    counted = Math.min(counted, c);
  }
  same &&= a === b && a > 0;
}
process.stdout.write(JSON.stringify({ ratio: counted / plain, plainMs: Math.round(plain), same }));
