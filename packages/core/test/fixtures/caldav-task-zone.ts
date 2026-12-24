// Pulls a task list holding one task whose LAST-MODIFIED carries a TZID of a
// zone that changes every minute or never can (review of 21.12., H3): ical.js
// expands that zone to turn the time into UTC, which once held every cycle
// with tasks. A child process, so a search that never ends is ended by the
// test's limit. Prints what came of the list.
import { CalDavPimTarget } from "../../src/pim/CalDavPimTarget.ts";

const LIST = "https://dav.example.com/tasks/";
const task = (uid: string, lastModified: string, zoneRule?: string) =>
  [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
    ...(zoneRule ? ["BEGIN:VTIMEZONE", "TZID:X", "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "DTSTART:20200101T000000", `RRULE:${zoneRule}`, "END:STANDARD", "END:VTIMEZONE"] : []),
    "BEGIN:VTODO", `UID:${uid}`, "DTSTAMP:20261201T000000Z", `SUMMARY:${uid}`, lastModified, "END:VTODO",
    "END:VCALENDAR", "",
  ].join("\r\n");
const rule = process.argv[2] === "rule" ? "FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30" : "FREQ=MINUTELY";
const objects: Array<[string, string]> = [
  ["/tasks/stuck.ics", task("stuck", "LAST-MODIFIED;TZID=X:20261201T000000", rule)],
  ["/tasks/zoned.ics", task("zoned", "LAST-MODIFIED;TZID=X:20261201T000000", "FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU")],
  ["/tasks/fine.ics", task("fine", "LAST-MODIFIED:20261201T000000Z")],
];
const escape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const body = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${objects
  .map(([href, ics]) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${escape(ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`)
  .join("")}</d:multistatus>`;
const fetchFn = async () => new Response(body, { status: 207, headers: { "Content-Type": "application/xml" } });
const lines: string[] = [];
const target = new CalDavPimTarget({ url: LIST, user: "u", pass: "p" }, fetchFn as never, async () => {}, { onDiagnostic: (l) => lines.push(l) });
const { tasks } = await target.pullTasks(LIST);
process.stdout.write(JSON.stringify({ tasks: tasks.map((t) => [t.uid, t.updatedTs ?? null]), lines }));
