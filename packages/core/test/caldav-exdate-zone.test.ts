import { describe, expect, it } from "vitest";
import { CalDavPimTarget, expandIcsEvents } from "../src/pim/CalDavPimTarget.ts";

/**
 * caldav-exdate-zone (21.12.): deleting or changing one occurrence writes its
 * original time as the series' DTSTART spells it - with the series' TZID, in
 * UTC, floating, or as a DATE. Before, the EXDATE and the RECURRENCE-ID of a
 * zoned series were written floating: wrong in the person's calendar, and
 * never matched to the occurrence when read again.
 *
 * The oracle: after the write the object is expanded anew, and exactly the
 * one occurrence is gone (or moved); every other stays as it was. The tests
 * run in Europe/Berlin, so a New York series is in here too: there a floating
 * time cannot land on the occurrence by chance of the local zone.
 */

const NOW = Date.parse("2026-12-20T08:00:00Z");
const DAY = 86_400_000;
const RANGE_START = NOW - 60 * DAY;
const RANGE_END = NOW + 400 * DAY;
const HREF = "https://dav.example.com/cal/series.ics";
const CAL = "https://dav.example.com/cal/";

const ZONES: Record<string, string[]> = {
  "Europe/Berlin": [
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE",
  ],
  "America/New_York": [
    "BEGIN:VTIMEZONE", "TZID:America/New_York",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
    "END:VTIMEZONE",
  ],
};

type Shape = "berlin" | "new-york" | "utc" | "floating" | "date";

/** How the EXDATE and RECURRENCE-ID lines must look for each DTSTART. */
const LINE: Record<Shape, RegExp> = {
  berlin: /^;TZID=Europe\/Berlin:\d{8}T\d{6}$/,
  "new-york": /^;TZID=America\/New_York:\d{8}T\d{6}$/,
  utc: /^:\d{8}T\d{6}Z$/,
  floating: /^:\d{8}T\d{6}$/,
  date: /^;VALUE=DATE:\d{8}$/,
};

function seriesIcs(shape: Shape, firstDay: string, rule: string): string {
  const d = firstDay.replace(/-/g, "");
  const next = new Date(Date.parse(`${firstDay}T00:00:00Z`) + DAY).toISOString().slice(0, 10).replace(/-/g, "");
  const [start, end] =
    shape === "berlin" ? [`;TZID=Europe/Berlin:${d}T090000`, `;TZID=Europe/Berlin:${d}T093000`]
    : shape === "new-york" ? [`;TZID=America/New_York:${d}T090000`, `;TZID=America/New_York:${d}T093000`]
    : shape === "utc" ? [`:${d}T140000Z`, `:${d}T143000Z`]
    : shape === "floating" ? [`:${d}T090000`, `:${d}T093000`]
    : [`;VALUE=DATE:${d}`, `;VALUE=DATE:${next}`];
  const zone = shape === "berlin" ? ZONES["Europe/Berlin"] : shape === "new-york" ? ZONES["America/New_York"] : [];
  return [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone,
    "BEGIN:VEVENT", "UID:series", "DTSTAMP:20261201T000000Z", `DTSTART${start}`, `DTEND${end}`, `RRULE:${rule}`, "SUMMARY:Series", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");
}

function server(ics: string) {
  let text = ics;
  let etag = 1;
  const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
    if (url !== HREF) return new Response("", { status: 404 });
    if (!init?.method || init.method === "GET") return new Response(text, { status: 200, headers: { ETag: `"${etag}"` } });
    if (init.method === "PUT") {
      text = String(init.body);
      etag++;
      return new Response(null, { status: 204, headers: { ETag: `"${etag}"` } });
    }
    return new Response("", { status: 405 });
  };
  return { fetchFn, text: () => text, etag: () => `"${etag}"` };
}

const rowsOf = (ics: string) => expandIcsEvents(ics, CAL, HREF, undefined, RANGE_START, RANGE_END).filter((r) => r.seriesMaster);
const target = (fetchFn: unknown) => new CalDavPimTarget({ url: CAL, user: "u", pass: "p" }, fetchFn as never, async () => {});
const linesOf = (ics: string, name: string) => ics.split("\r\n").filter((l) => l.startsWith(name)).map((l) => l.slice(name.length));

const SHAPES: Shape[] = ["berlin", "new-york", "utc", "floating", "date"];
// A series begun long ago is tested with caldav-alte-serien, which lands second.
const SERIES: Array<[string, string, string]> = [
  ["begun last month", "2026-11-25", "FREQ=DAILY"],
  ["weekly with COUNT", "2026-01-05", "FREQ=WEEKLY;COUNT=80"],
  // Two occurrences a day: a floating EXDATE read in the test zone hit the
  // other one of the day in winter (review of 21.12.).
  ["at 9 and 10 every day", "2026-11-25", "FREQ=DAILY;BYHOUR=9,10;COUNT=200"],
];

describe("CalDavPimTarget: one occurrence is deleted in its series' own spelling (caldav-exdate-zone)", () => {
  for (const shape of SHAPES) {
    for (const [what, firstDay, rule] of SERIES) {
      if (shape === "date" && rule.includes("BYHOUR")) continue;
      it(`${shape}, ${what}: deleting it leaves every other occurrence`, async () => {
        const ics = seriesIcs(shape, firstDay, rule);
        const s = server(ics);
        const before = rowsOf(ics);
        const victims = before.filter((r) => r.start.ts >= NOW + 20 * DAY).slice(0, 2);
        expect(victims).toHaveLength(2);
        for (const victim of victims) {
          await target(s.fetchFn).deleteEvent({ calendarId: CAL, uid: victim.uid, href: HREF, etag: s.etag() });
        }
        const exdates = linesOf(s.text(), "EXDATE");
        expect(exdates).toHaveLength(2);
        for (const line of exdates) expect(line).toMatch(LINE[shape]);
        const gone = new Set(victims.map((v) => v.uid));
        expect(rowsOf(s.text()).map((r) => [r.uid, r.start.ts])).toEqual(before.filter((r) => !gone.has(r.uid)).map((r) => [r.uid, r.start.ts]));
      });

      it(`${shape}, ${what}: changing it moves only that occurrence`, async () => {
        const ics = seriesIcs(shape, firstDay, rule);
        const s = server(ics);
        const before = rowsOf(ics);
        const victim = before.find((r) => r.start.ts >= NOW + 20 * DAY)!;
        const allDay = shape === "date";
        const start = victim.start.ts + (allDay ? DAY : 2 * 3_600_000);
        await target(s.fetchFn).updateEvent(
          { calendarId: CAL, uid: victim.uid, href: HREF, etag: s.etag() },
          { title: "Moved", start: { ts: start }, end: { ts: start + (allDay ? DAY : 1_800_000) }, allDay }
        );
        const ids = linesOf(s.text(), "RECURRENCE-ID");
        expect(ids).toHaveLength(1);
        expect(ids[0]).toMatch(LINE[shape]);
        const after = rowsOf(s.text());
        expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid));
        expect(after.find((r) => r.uid === victim.uid)).toMatchObject({ title: "Moved" });
        const others = (rows: typeof before) => rows.filter((r) => r.uid !== victim.uid).map((r) => [r.uid, r.start.ts, r.title]);
        expect(others(after)).toEqual(others(before));
        // A second change of the same occurrence finds its override again.
        await target(s.fetchFn).updateEvent(
          { calendarId: CAL, uid: victim.uid, href: HREF, etag: s.etag() },
          { title: "Moved twice", start: { ts: start }, end: { ts: start + (allDay ? DAY : 1_800_000) }, allDay }
        );
        expect(linesOf(s.text(), "RECURRENCE-ID")).toHaveLength(1);
        expect(rowsOf(s.text()).filter((r) => r.uid === victim.uid).map((r) => r.title)).toEqual(["Moved twice"]);
      });
    }
  }
});
