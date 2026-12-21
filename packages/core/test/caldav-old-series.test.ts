import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { CalDavPimTarget, expandIcsEvents, jumpedStart, type SeriesExpansionCut } from "../src/pim/CalDavPimTarget.ts";
import { eventSubstanceOf } from "../src/pim/eventSubstance.ts";

/**
 * caldav-alte-serien (review of 20.12.): a series begun long ago keeps every
 * occurrence in the window. The expansion used to count each step from
 * DTSTART against a limit of 500, the skipped ones before the window too, so
 * a daily series older than about 500 days showed nothing at all.
 *
 * Measured against an oracle of its own: the occurrences are counted here by
 * plain date arithmetic (no ical.js), for daily, weekday, hourly and weekly
 * rules begun 1, 2, 5 and 15 years ago, with and without UNTIL and COUNT,
 * with EXDATE and with exceptions (RECURRENCE-ID) before and in the window.
 */

const NOW = Date.parse("2026-12-20T08:00:00Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;
const RANGE_START = NOW - 60 * DAY;
const RANGE_END = NOW + 400 * DAY;
const LENGTH = 30 * 60_000;

// ---- the oracle: Europe/Berlin wall time to UTC, by the EU rule ----------

function lastSunday(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0));
  return last.getUTCDate() - last.getUTCDay();
}
/** UTC of a wall time in Europe/Berlin (never in a gap or fold here: 09:00). */
function berlin(y: number, m: number, d: number, h: number, mi = 0): number {
  const wall = Date.UTC(y, m, d, h, mi);
  const dstStart = Date.UTC(y, 2, lastSunday(y, 2), 1);
  const dstEnd = Date.UTC(y, 9, lastSunday(y, 9), 1);
  const asWinter = wall - HOUR;
  return asWinter >= dstStart && asWinter < dstEnd ? wall - 2 * HOUR : asWinter;
}

type Freq = "daily" | "weekdays" | "weekly" | "biweekly" | "hourly" | "hourly5";
type Ending = "none" | "until-in" | "until-before" | "count-in" | "count-before";

interface Form {
  freq: Freq;
  years: number;
  ending: Ending;
  exceptions: boolean;
}

/** The rule's own times from DTSTART, as UTC, while `keep` says so. */
function* ruleTimes(freq: Freq, startDay: Date): Generator<number> {
  if (freq === "hourly" || freq === "hourly5") {
    const step = freq === "hourly" ? HOUR : 5 * HOUR;
    for (let t = startDay.getTime() + 9 * HOUR; ; t += step) yield t;
  }
  const stepDays = freq === "weekly" ? 7 : freq === "biweekly" ? 14 : 1;
  for (let day = new Date(startDay); ; day = new Date(day.getTime() + stepDays * DAY)) {
    const wd = day.getUTCDay();
    if (freq === "weekdays" && (wd === 0 || wd === 6)) continue;
    yield berlin(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 9);
  }
}

const icsStamp = (ts: number) => new Date(ts).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
/** The local wall form of a UTC time in Berlin, as ics writes it with TZID. */
function berlinLocal(ts: number): string {
  for (const off of [HOUR, 2 * HOUR]) {
    const wall = new Date(ts + off);
    if (berlin(wall.getUTCFullYear(), wall.getUTCMonth(), wall.getUTCDate(), wall.getUTCHours(), wall.getUTCMinutes()) === ts)
      return icsStamp(ts + off).slice(0, 15);
  }
  throw new Error("no wall time");
}

const VTIMEZONE = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "TZNAME:CEST", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "TZNAME:CET", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];

interface Built {
  ics: string;
  expected: Array<{ start: number; title: string }>;
}

function build(form: Form): Built {
  const utcRule = form.freq === "hourly" || form.freq === "hourly5";
  const startDay = new Date(Date.UTC(2026 - form.years, 11, 20));
  const when = (ts: number) => (utcRule ? `:${icsStamp(ts)}` : `;TZID=Europe/Berlin:${berlinLocal(ts)}`);
  const rule =
    form.freq === "daily" ? "FREQ=DAILY"
    : form.freq === "weekdays" ? "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR"
    : form.freq === "weekly" ? "FREQ=WEEKLY"
    : form.freq === "biweekly" ? "FREQ=WEEKLY;INTERVAL=2"
    : form.freq === "hourly" ? "FREQ=HOURLY"
    : "FREQ=HOURLY;INTERVAL=5";

  // The rule's times, with its ending.
  const all: number[] = [];
  let ending = "";
  const untilIn = NOW + 100 * DAY;
  const untilBefore = RANGE_START - 30 * DAY;
  for (const t of ruleTimes(form.freq, startDay)) {
    if (t >= RANGE_END + 2 * DAY) break;
    all.push(t);
  }
  let times = all;
  if (form.ending === "until-in") {
    times = all.filter((t) => t <= untilIn);
    ending = `;UNTIL=${icsStamp(untilIn)}`;
  } else if (form.ending === "until-before") {
    times = all.filter((t) => t <= untilBefore);
    ending = `;UNTIL=${icsStamp(untilBefore)}`;
  } else if (form.ending === "count-in") {
    const count = all.filter((t) => t < NOW).length + 10;
    times = all.slice(0, count);
    ending = `;COUNT=${count}`;
  } else if (form.ending === "count-before") {
    const count = Math.max(1, all.filter((t) => t < untilBefore).length);
    times = all.slice(0, count);
    ending = `;COUNT=${count}`;
  }

  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...(utcRule ? [] : VTIMEZONE)];
  const series: Array<{ original: number; start: number; title: string }> = times.map((t) => ({ original: t, start: t, title: "Series" }));
  const exdates: number[] = [];
  const overrides: string[][] = [];
  if (form.exceptions) {
    const inWindow = series.filter((o) => o.original >= NOW);
    const beforeWindow = series.filter((o) => o.original < RANGE_START - 5 * DAY);
    // EXDATE: one in the window, one long before.
    for (const o of [inWindow[3], beforeWindow[1]]) if (o) exdates.push(o.original);
    // Overrides: one in the window moved by an hour; one from before the
    // window moved into it; one in the window moved out before it.
    const moves: Array<[typeof series[number] | undefined, number]> = [
      [inWindow[5], inWindow[5] ? inWindow[5].original + HOUR : 0],
      [beforeWindow.at(-1), RANGE_START + 3 * DAY + 7 * 60_000],
      [inWindow[8], RANGE_START - 20 * DAY],
    ];
    for (const [o, to] of moves) {
      if (!o || exdates.includes(o.original)) continue;
      o.start = to;
      o.title = `Moved ${overrides.length}`;
      overrides.push([
        "BEGIN:VEVENT", "UID:old-series", `RECURRENCE-ID${when(o.original)}`, `DTSTAMP:20261201T000000Z`,
        `DTSTART${when(to)}`, `DTEND${when(to + LENGTH)}`, `SUMMARY:${o.title}`, "END:VEVENT",
      ]);
    }
  }
  const start = times[0] ?? all[0];
  lines.push("BEGIN:VEVENT", "UID:old-series", "DTSTAMP:20261201T000000Z", `DTSTART${when(start)}`, `DTEND${when(start + LENGTH)}`, `RRULE:${rule}${ending}`, "SUMMARY:Series");
  for (const ex of exdates) lines.push(`EXDATE${when(ex)}`);
  lines.push("END:VEVENT");
  for (const o of overrides) lines.push(...o);
  lines.push("END:VCALENDAR");

  // What the window shows: an occurrence by its rule time inside the
  // range's end, by its own dates overlapping the range, not excluded.
  const expected = series
    .filter((o) => !exdates.includes(o.original))
    .filter((o) => o.original < RANGE_END && o.start + LENGTH > RANGE_START)
    .map((o) => ({ start: o.start, title: o.title }))
    .sort((a, b) => a.start - b.start);
  return { ics: lines.join("\r\n") + "\r\n", expected };
}

function expandedOf(ics: string, cuts: SeriesExpansionCut[] = []) {
  return expandIcsEvents(ics, "cal", "/cal/old.ics", '"1"', RANGE_START, RANGE_END, (c) => cuts.push(c))
    .filter((row) => row.seriesMaster)
    .map((row) => ({ start: row.start.ts, title: row.title }))
    .sort((a, b) => a.start - b.start);
}

const FREQS: Freq[] = ["daily", "weekdays", "weekly", "biweekly", "hourly", "hourly5"];
const YEARS = [1, 2, 5, 15];
const ENDINGS: Ending[] = ["none", "until-in", "until-before", "count-in", "count-before"];

describe("expandIcsEvents: a series begun long ago (caldav-alte-serien)", () => {
  for (const freq of FREQS) {
    for (const years of YEARS) {
      for (const ending of ENDINGS) {
        // COUNT is stepped from DTSTART (it counts from there): the hourly
        // rule 5 and 15 years back is measured below instead of here, where
        // it would cost seconds a case.
        if (freq.startsWith("hourly") && ending.startsWith("count") && years > 2) continue;
        for (const exceptions of [false, true]) {
          it(`${freq}, ${years} years back, ${ending}${exceptions ? ", with EXDATE and overrides" : ""}`, () => {
            const { ics, expected } = build({ freq, years, ending, exceptions });
            const cuts: SeriesExpansionCut[] = [];
            expect(expandedOf(ics, cuts)).toEqual(expected);
            expect(cuts).toEqual([]);
            if (ending === "none" || ending === "until-in" || ending === "count-in") expect(expected.length).toBeGreaterThanOrEqual(10);
          });
        }
      }
    }
  }

  it("the oracle itself: a daily series in the window has one occurrence a day", () => {
    const { expected } = build({ freq: "daily", years: 15, ending: "none", exceptions: false });
    expect(expected.length).toBeGreaterThanOrEqual(459);
    expect(expected.length).toBeLessThanOrEqual(461);
  });

  it("a series too dense for the window is cut at its limit and says so", () => {
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:dense", "DTSTAMP:20261201T000000Z",
      "DTSTART:20111220T090000Z", "DTEND:20111220T090030Z", "RRULE:FREQ=MINUTELY", "SUMMARY:x", "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n");
    const cuts: SeriesExpansionCut[] = [];
    const rows = expandedOf(ics, cuts);
    expect(rows.length).toBe(20_000);
    expect(rows[0].start).toBeGreaterThanOrEqual(RANGE_START - 60_000);
    expect(cuts).toEqual([{ limit: "window-instances", freq: "MINUTELY" }]);
  });
});

describe("expandIcsEvents: the oldest forms, with every exception", () => {
  // Their cost is measured outside the suite (report of 21.12.): a COUNT is
  // stepped from DTSTART, so the hourly one 15 years back is the slowest.
  for (const form of [
    { freq: "daily", years: 15, ending: "none" },
    { freq: "daily", years: 15, ending: "count-in" },
    { freq: "hourly", years: 15, ending: "none" },
    { freq: "hourly", years: 15, ending: "count-in" },
    { freq: "weekdays", years: 15, ending: "count-in" },
  ] as const) {
    it(`${form.freq} ${form.years}y ${form.ending}`, () => {
      const { ics, expected } = build({ ...form, exceptions: true });
      expect(expandedOf(ics)).toEqual(expected);
    });
  }
});

describe("CalDavPimTarget: one occurrence of a series begun long ago is written (caldav-alte-serien)", () => {
  const HREF = "https://dav.example.com/cal/old.ics";
  function server(ics: string) {
    let text = ics;
    let etag = 2;
    const fetchFn = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url !== HREF) return new Response("", { status: 404 });
      if (!init?.method || init.method === "GET") return new Response(text, { status: 200, headers: { ETag: `"${etag}"` } });
      if (init.method === "PUT") {
        const match = (init.headers as Record<string, string>)["If-Match"];
        if (match && match !== `"${etag}"`) return new Response("", { status: 412 });
        text = String(init.body);
        etag++;
        return new Response(null, { status: 204, headers: { ETag: `"${etag}"` } });
      }
      return new Response("", { status: 405 });
    };
    return { fetchFn, text: () => text, etag: () => `"${etag}"` };
  }
  const rowsOf = (ics: string) => expandIcsEvents(ics, "https://dav.example.com/cal/", HREF, undefined, RANGE_START, RANGE_END).filter((r) => r.seriesMaster);
  const pick = (ics: string) => rowsOf(ics).find((r) => r.start.ts >= NOW + 30 * DAY)!;

  // A UTC series: deleting one occurrence of a series with a TZID writes its
  // EXDATE floating (`icalTimeFromKey`), which ical.js does not match against
  // the zoned occurrence. That is the state of `main` for every zoned series,
  // old or young, and reported on its own (finding of 21.12.); here it is the
  // age of the series that is under test.
  it("deletes exactly that occurrence, also when the object moved meanwhile (isStill)", async () => {
    const { ics } = build({ freq: "hourly5", years: 15, ending: "none", exceptions: false });
    const s = server(ics);
    const victim = pick(ics);
    const before = rowsOf(ics);
    const t = new CalDavPimTarget({ url: "https://dav.example.com/cal/", user: "u", pass: "p" }, s.fetchFn as never, async () => {});
    // The caller holds the older etag "1": the object was spelled anew since.
    await t.deleteEvent({ calendarId: "https://dav.example.com/cal/", uid: victim.uid, href: HREF, etag: '"1"', expect: eventSubstanceOf(victim) });
    const after = rowsOf(s.text());
    expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid).filter((u) => u !== victim.uid));
  });

  it("changes and moves exactly that occurrence", async () => {
    const { ics } = build({ freq: "daily", years: 15, ending: "none", exceptions: false });
    const s = server(ics);
    const victim = pick(ics);
    const before = rowsOf(ics);
    const t = new CalDavPimTarget({ url: "https://dav.example.com/cal/", user: "u", pass: "p" }, s.fetchFn as never, async () => {});
    const start = victim.start.ts + 2 * HOUR;
    await t.updateEvent(
      { calendarId: "https://dav.example.com/cal/", uid: victim.uid, href: HREF, etag: s.etag() },
      { title: "Moved here", start: { ts: start }, end: { ts: start + LENGTH }, allDay: false }
    );
    const after = rowsOf(s.text());
    expect(after.map((r) => r.uid)).toEqual(before.map((r) => r.uid));
    const moved = after.find((r) => r.uid === victim.uid)!;
    expect(moved).toMatchObject({ title: "Moved here", start: { ts: start } });
    // Every other occurrence stayed as it was.
    const others = (rows: typeof before) => rows.filter((r) => r.uid !== victim.uid).map((r) => [r.uid, r.start.ts, r.title]);
    expect(others(after)).toEqual(others(before));
  });
});

describe("jumpedStart: where the expansion of an old series begins", () => {
  function startOf(form: Form) {
    const { ics } = build(form);
    const comp = new ICAL.Component(ICAL.parse(ics));
    const master = comp.getAllSubcomponents("vevent").find((v) => !v.getFirstPropertyValue("recurrence-id"))!;
    const event = new ICAL.Event(master);
    return { event, from: jumpedStart(master, event, event.startDate, RANGE_START, LENGTH).toJSDate().getTime() };
  }
  for (const freq of FREQS) {
    it(`${freq}: just before the window, in whole periods`, () => {
      const { from } = startOf({ freq, years: 15, ending: "none", exceptions: false });
      expect(from).toBeLessThan(RANGE_START - LENGTH - 2 * DAY);
      // Within two of its periods (one short of the target, for the clock
      // changes): a fortnightly rule moves in 14-day steps.
      const period = freq === "biweekly" ? 14 * DAY : freq === "weekly" || freq === "weekdays" ? 7 * DAY : freq === "hourly5" ? 5 * DAY : DAY;
      expect(from).toBeGreaterThan(RANGE_START - LENGTH - 2 * DAY - 2 * period - DAY);
    });
  }
  it("stays at DTSTART for a COUNT, and before an exception that reaches the window", () => {
    const counted = startOf({ freq: "daily", years: 15, ending: "count-in", exceptions: false });
    expect(counted.from).toBe(counted.event.startDate.toJSDate().getTime());
    const moved = startOf({ freq: "daily", years: 15, ending: "none", exceptions: true });
    // The override moved into the window was an occurrence about five days before it.
    expect(moved.from).toBeLessThan(RANGE_START - 7 * DAY);
    expect(moved.from).toBeGreaterThan(RANGE_START - 30 * DAY);
  });
});
