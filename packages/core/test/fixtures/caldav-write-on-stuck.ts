// Deletes one occurrence of an ordinary series whose object was changed on
// the server meanwhile into one that once froze the app (`caldav-expansion-
// bound.test.ts`): the guard is refused (412), and the check whether the
// object is still the one the person saw (`isStill`) expands the new text. A
// child process, so a search that never ends is ended by the test's limit.
// Prints how the delete ended and what was written.
import { CalDavPimTarget, expandIcsEvents } from "../../src/pim/CalDavPimTarget.ts";
import { eventSubstanceOf } from "../../src/pim/eventSubstance.ts";

const CAL = "https://dav.example.com/cal/";
const HREF = "https://dav.example.com/cal/w.ics";
const zone = (rule: string) => [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", `RRULE:${rule}`, "END:STANDARD",
  "END:VTIMEZONE",
];
const object = (zoneRule: string) =>
  [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone(zoneRule),
    "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "DTSTART;TZID=Europe/Berlin:20261201T090000", "DURATION:PT30M", "RRULE:FREQ=DAILY;COUNT=30", "SUMMARY:w", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");

const seen = object("FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU");
const changed = object(process.argv[2] === "rule" ? "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30" : "FREQ=MINUTELY");

const start = Date.parse("2026-11-01T00:00:00Z");
const end = Date.parse("2027-02-01T00:00:00Z");
const victim = expandIcsEvents(seen, CAL, HREF, '"1"', start, end).filter((r) => r.seriesMaster)[3]!;

let text = seen;
let puts = 0;
const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
  if (url !== HREF) return new Response("", { status: 404 });
  if (!init?.method || init.method === "GET") return new Response(text, { status: 200, headers: { ETag: puts === 0 ? '"1"' : '"2"' } });
  if (init.method === "PUT") {
    puts++;
    // Someone else changed the object since the person saw it.
    if (puts === 1) {
      text = changed;
      return new Response(null, { status: 412 });
    }
    text = String(init.body);
    return new Response(null, { status: 204, headers: { ETag: '"3"' } });
  }
  return new Response("", { status: 405 });
};

const target = new CalDavPimTarget({ url: CAL, user: "u", pass: "p" }, fetchFn as never, async () => {});
let ended: string;
try {
  await target.deleteEvent({ calendarId: CAL, uid: victim.uid, href: HREF, etag: '"1"', expect: eventSubstanceOf(victim) });
  ended = "deleted";
} catch (e) {
  ended = (e as Error).name || "Error";
}
process.stdout.write(JSON.stringify({ ended, puts, written: text !== changed }));
