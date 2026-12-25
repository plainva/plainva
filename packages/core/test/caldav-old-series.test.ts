import { describe, expect, it } from "vitest";
import ICAL from "ical.js";
import { CalDavPimTarget, EXPANSION_WORK_LIMIT, RETURN_WORK, expandIcsEvents, jumpedStart, withMeteredIcal, type ExpansionWork, type SeriesExpansionCut } from "../src/pim/CalDavPimTarget.ts";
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
 *
 * Since the work budget (`EXPANSION_WORK_LIMIT`, caldav-entfaltung-grenze) an
 * hourly series no longer fits the calendar's window: it keeps the first of
 * its occurrences in the window, as many as the budget pays for, and says it
 * was cut. Every other form here fits whole.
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

function expandedOf(ics: string, cuts: SeriesExpansionCut[] = [], work?: ExpansionWork) {
  return expandIcsEvents(ics, "cal", "/cal/old.ics", '"1"', RANGE_START, RANGE_END, (c) => cuts.push(c), work)
    .filter((row) => row.seriesMaster)
    .map((row) => ({ start: row.start.ts, title: row.title }))
    .sort((a, b) => a.start - b.start);
}

/**
 * What the window shows: everything, uncut, for every form but an hourly
 * one; an hourly one shows the first of its occurrences in the window, at
 * least 1 000 (about six weeks; the old limit stopped at 500 steps from
 * DTSTART), and says it was cut at the work budget.
 */
function expectWindow(freq: Freq, ics: string, expected: Array<{ start: number; title: string }>) {
  const cuts: SeriesExpansionCut[] = [];
  const work: ExpansionWork = { tested: 0, returned: 0 };
  const rows = expandedOf(ics, cuts, work);
  if (!freq.startsWith("hourly") || cuts.length === 0) {
    expect(rows).toEqual(expected);
    expect(cuts).toEqual([]);
    return;
  }
  expect(cuts).toEqual([{ limit: "work", freq: "HOURLY" }]);
  // A prefix of the window, by the rule's order (an override moved in sorts
  // in among them; it was found at its own slot).
  const first = expected.filter((o) => o.title === "Series").slice(0, 1_000);
  expect(rows.length).toBeGreaterThanOrEqual(1_000);
  expect(rows.length).toBeLessThan(expected.length);
  for (const o of first) expect(rows).toContainEqual(o);
  for (const row of rows) expect(expected).toContainEqual(row);
}

/** The master of an ics object and its event, read by ical.js alone. */
function masterOf(ics: string) {
  const comp = new ICAL.Component(ICAL.parse(ics));
  const vevents = comp.getAllSubcomponents("vevent");
  const master = vevents.find((v) => !v.getFirstPropertyValue("recurrence-id"))!;
  const event = new ICAL.Event(master);
  for (const v of vevents) if (v !== master) event.relateException(v);
  return { master, event };
}

/** The rule's slots stepped from DTSTART by ical.js alone, no jump and no limit, before `until`. */
function* stepped(ics: string, until: number): Generator<InstanceType<typeof ICAL.Time>> {
  const { master, event } = masterOf(ics);
  const expansion = new ICAL.RecurExpansion({ component: master, dtstart: event.startDate });
  for (let next = expansion.next(); next && next.toJSDate().getTime() < until; next = expansion.next()) yield next;
}

/** What stepping from DTSTART shows in the window, by ical.js alone: the reference for every form. */
function steppedWindow(ics: string) {
  const { event } = masterOf(ics);
  const rows: Array<{ start: number; title: string }> = [];
  for (const slot of stepped(ics, RANGE_END)) {
    const details = event.getOccurrenceDetails(slot);
    const start = details.startDate.toJSDate().getTime();
    const end = details.endDate ? details.endDate.toJSDate().getTime() : start;
    if (end > RANGE_START) rows.push({ start, title: details.item.summary });
  }
  return rows.sort((a, b) => a.start - b.start);
}

const FREQS: Freq[] = ["daily", "weekdays", "weekly", "biweekly", "hourly", "hourly5"];
const YEARS = [1, 2, 5, 15];
const ENDINGS: Ending[] = ["none", "until-in", "until-before", "count-in", "count-before"];

describe("expandIcsEvents: a series begun long ago (caldav-alte-serien)", () => {
  for (const freq of FREQS) {
    for (const years of YEARS) {
      for (const ending of ENDINGS) {
        for (const exceptions of [false, true]) {
          it(`${freq}, ${years} years back, ${ending}${exceptions ? ", with EXDATE and overrides" : ""}`, () => {
            const { ics, expected } = build({ freq, years, ending, exceptions });
            expectWindow(freq, ics, expected);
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

  it("a series too dense for the window is cut at the work budget and says so", () => {
    const ics = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:dense", "DTSTAMP:20261201T000000Z",
      "DTSTART:20111220T090000Z", "DTEND:20111220T090030Z", "RRULE:FREQ=MINUTELY", "SUMMARY:x", "END:VEVENT", "END:VCALENDAR", "",
    ].join("\r\n");
    const cuts: SeriesExpansionCut[] = [];
    const rows = expandedOf(ics, cuts);
    // The jump lands days before the window, and a minutely rule spends the
    // budget on those minutes (named limit): what is shown is minutes of the
    // window one after the other, and the cut is said.
    expect(cuts).toEqual([{ limit: "work", freq: "MINUTELY" }]);
    rows.forEach((row, i) => expect(row.start).toBe(rows[0]!.start + i * 60_000));
    if (rows[0]) expect(rows[0].start).toBeGreaterThanOrEqual(RANGE_START - 60_000);
  });
});

describe("expandIcsEvents: the oldest forms, with every exception", () => {
  for (const form of [
    { freq: "daily", years: 15, ending: "none" },
    { freq: "daily", years: 15, ending: "count-in" },
    { freq: "hourly", years: 15, ending: "none" },
    { freq: "hourly", years: 15, ending: "count-in" },
    { freq: "weekdays", years: 15, ending: "count-in" },
  ] as const) {
    it(`${form.freq} ${form.years}y ${form.ending}`, () => {
      const { ics, expected } = build({ ...form, exceptions: true });
      expectWindow(form.freq, ics, expected);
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

  // A series in Europe/Berlin: since caldav-exdate-zone the EXDATE is written
  // in the form of DTSTART, with its TZID.
  it("deletes exactly that occurrence, also when the object moved meanwhile (isStill)", async () => {
    const { ics } = build({ freq: "daily", years: 15, ending: "none", exceptions: false });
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
    const { master, event } = masterOf(ics);
    const jumped = jumpedStart(master, event, event.startDate, RANGE_START, LENGTH);
    return { event, from: jumped.from.toJSDate().getTime(), skipped: jumped.skipped };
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
  it("moves a COUNT whose skipped occurrences are proven, and counts them", () => {
    for (const freq of ["daily", "weekly", "biweekly", "hourly", "hourly5"] as const) {
      const form = { freq, years: 15, ending: "count-in", exceptions: false } as const;
      const counted = startOf(form);
      // Exactly the rule's occurrences before the new start.
      const { ics } = build(form);
      const before = [...stepped(ics, counted.from)].length;
      expect(counted.from).toBeLessThan(RANGE_START - LENGTH - 2 * DAY);
      expect(counted.skipped).toBe(before);
      expect(counted.skipped).toBeGreaterThan(0);
    }
    for (const freq of ["weekdays"] as const) {
      const form = { freq, years: 15, ending: "count-in", exceptions: false } as const;
      const counted = startOf(form);
      expect(counted.skipped).toBe([...stepped(build(form).ics, counted.from)].length);
    }
    // Without a COUNT nothing is counted.
    expect(startOf({ freq: "daily", years: 15, ending: "none", exceptions: false }).skipped).toBe(0);
    const moved = startOf({ freq: "daily", years: 15, ending: "none", exceptions: true });
    // The override moved into the window was an occurrence about five days before it.
    expect(moved.from).toBeLessThan(RANGE_START - 7 * DAY);
    expect(moved.from).toBeGreaterThan(RANGE_START - 30 * DAY);
  });
});

describe("expandIcsEvents: an exception with RANGE=THISANDFUTURE (review of 21.12., H1)", () => {
  // ical.js moves and lengthens every later occurrence by such an exception,
  // so one whose slot lies before the window can reach it: no jump then.
  const form = (dtstart: string, rule: string, recurrenceId: string, override: string[]) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0",
      "BEGIN:VEVENT", "UID:a", "SUMMARY:Standup", `DTSTART:${dtstart}`, "DURATION:PT1H", `RRULE:${rule}`, "END:VEVENT",
      "BEGIN:VEVENT", "UID:a", "SUMMARY:Standup", `RECURRENCE-ID;RANGE=THISANDFUTURE:${recurrenceId}`, ...override, "END:VEVENT",
      "END:VCALENDAR", "",
    ].join("\r\n");
  const cases: Array<[string, string]> = [
    ["young, moved five days on", form("20260601T090000Z", "FREQ=DAILY", "20260701T090000Z", ["DTSTART:20260706T090000Z", "DURATION:PT1H"])],
    ["young, ten days long", form("20260601T090000Z", "FREQ=DAILY", "20260701T090000Z", ["DTSTART:20260701T090000Z", "DURATION:P10D"])],
    ["old, moved five days on", form("20110601T090000Z", "FREQ=DAILY", "20120701T090000Z", ["DTSTART:20120706T090000Z", "DURATION:PT1H"])],
    ["old, ten days long", form("20110601T090000Z", "FREQ=DAILY", "20120701T090000Z", ["DTSTART:20120701T090000Z", "DURATION:P10D"])],
    ["old weekly on Mondays from a Wednesday", form("20110601T090000Z", "FREQ=WEEKLY;BYDAY=MO", "20120702T090000Z", ["DTSTART:20120707T090000Z", "DURATION:PT1H"])],
    ["old with a COUNT", form("20110601T090000Z", "FREQ=DAILY;COUNT=6000", "20120701T090000Z", ["DTSTART:20120706T090000Z", "DURATION:PT1H"])],
  ];
  for (const [name, ics] of cases) {
    it(`${name}: what stepping from DTSTART shows`, () => {
      const { master, event } = masterOf(ics);
      expect(jumpedStart(master, event, event.startDate, RANGE_START, 3_600_000).skipped).toBe(0);
      expect(jumpedStart(master, event, event.startDate, RANGE_START, 3_600_000).from.toJSDate().getTime()).toBe(event.startDate.toJSDate().getTime());
      const cuts: SeriesExpansionCut[] = [];
      const rows = expandedOf(ics, cuts);
      if (name.startsWith("young") || cuts.length === 0) {
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        return;
      }
      // An old one is stepped from DTSTART: what the budget pays for, and the
      // cut said (as without the jump; named limit, the worker strand).
      expect(cuts).toEqual([{ limit: "work", freq: expect.any(String) }]);
      for (const row of rows) expect(steppedWindow(ics)).toContainEqual(row);
    });
  }
  it("the young form shows the occurrence moved into the window", () => {
    expect(expandedOf(cases[0]![1]).map((r) => r.start)).toContain(Date.parse("2026-10-21T09:00:00Z"));
  });
});

describe("expandIcsEvents: the jump is the same as stepping from DTSTART", () => {
  // Every form of the oracle once more, against ical.js stepping without a
  // jump and without a limit (the hourly ones only where that fits the budget).
  for (const freq of FREQS) {
    for (const ending of ENDINGS) {
      it(`${freq}, 15 years back, ${ending}, with EXDATE and overrides`, () => {
        const { ics } = build({ freq, years: 15, ending, exceptions: true });
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        const reference = steppedWindow(ics);
        if (cuts.length === 0) expect(rows).toEqual(reference);
        else {
          // Only an hourly rule is too dense for the budget.
          expect(freq.startsWith("hourly") && cuts.every((c) => c.limit === "work")).toBe(true);
          for (const row of rows) expect(reference).toContainEqual(row);
        }
      });
    }
  }
});

describe("expandIcsEvents: an old series costs what a young one does (counted work)", () => {
  // The gate in counted work, not in time: stepping 15 years of a daily
  // series would spend the object's whole budget before the window.
  const cost = (form: Form) => {
    const work: ExpansionWork = { tested: 0, returned: 0 };
    expandedOf(build(form).ics, [], work);
    return work.tested + work.returned * RETURN_WORK;
  };
  for (const freq of ["daily", "weekdays", "weekly", "biweekly"] as const) {
    for (const ending of ["none", "count-in"] as const) {
      it(`${freq}, ${ending}`, () => {
        const young = cost({ freq, years: 1, ending, exceptions: true });
        const old = cost({ freq, years: 15, ending, exceptions: true });
        expect(young).toBeLessThan(EXPANSION_WORK_LIMIT / 2);
        expect(old).toBeLessThan(young * 1.1 + 200);
      });
    }
  }
});

describe("expandIcsEvents: a COUNT begun long ago, against stepping from DTSTART", () => {
  // DTSTART on a Saturday (20 August 2011), a day most BYDAY below do not
  // name (ical.js does not emit it then), and on a Sunday in the spring-forward
  // gap; in UTC, in Berlin and all-day.
  const object = (start: string, rule: string, extra: string[] = []) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", ...(start.includes("TZID") ? VTIMEZONE : []),
      "BEGIN:VEVENT", "UID:c", "SUMMARY:Series", `DTSTART${start}`, "DURATION:PT30M", `RRULE:${rule}`, ...extra, "END:VEVENT",
      "END:VCALENDAR", "",
    ].join("\r\n");
  const STARTS = [":20110820T090000Z", ";TZID=Europe/Berlin:20110820T020000", ";TZID=Europe/Berlin:20110327T023000", ";VALUE=DATE:20110820"];
  const RULES = [
    // Jump with a proven count.
    "FREQ=DAILY;COUNT=5800", "FREQ=DAILY;INTERVAL=3;COUNT=2000", "FREQ=WEEKLY;COUNT=900", "FREQ=WEEKLY;INTERVAL=3;COUNT=300",
    "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;COUNT=4300", "FREQ=WEEKLY;BYDAY=SA,SU;COUNT=1700", "FREQ=WEEKLY;BYDAY=TU;COUNT=820",
    "FREQ=WEEKLY;WKST=SU;BYDAY=MO,FR;COUNT=1700", "FREQ=HOURLY;INTERVAL=48;COUNT=2900",
    // Stepped from DTSTART: what the count stepped over is not proven.
    "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=900", "FREQ=WEEKLY;BYDAY=1MO;COUNT=200", "FREQ=DAILY;BYHOUR=9,10;COUNT=11600",
  ];
  for (const start of STARTS) {
    for (const rule of RULES) {
      if (start.includes("VALUE=DATE") && rule.includes("HOURLY")) continue;
      it(`${start} ${rule}`, () => {
        const ics = object(start, rule, ["EXDATE" + start.replace(/:.*/, "") + ":" + start.replace(/.*:/, "")]);
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        if (cuts.length === 0) {
          expect(rows).toEqual(steppedWindow(ics));
          return;
        }
        // Too many steps before the window without a proven jump: cut and said, as before.
        expect(cuts).toEqual([{ limit: "work", freq: expect.any(String) }]);
        expect(rule).toMatch(/INTERVAL=2;BYDAY|1MO|BYHOUR/);
        for (const row of rows) expect(steppedWindow(ics)).toContainEqual(row);
      });
    }
  }
});

describe("jumpedStart works no time zone out (review of 24.12., H1)", () => {
  // An exception far off, or in a zone that is costly to work out, made the
  // jump alone spend the object's budget on its zone: the series showed
  // nothing where main showed it whole. The jump reads wall clocks only now.
  const OLD_ZONE = [
    "BEGIN:VTIMEZONE", "TZID:X/Old",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:00011025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:00010329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "END:VTIMEZONE",
  ];
  const daily = (dtstart: string, recurrenceId: string, start: string) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...VTIMEZONE, ...OLD_ZONE,
      "BEGIN:VEVENT", "UID:x", "SUMMARY:Standup", `DTSTART;TZID=Europe/Berlin:${dtstart}`, "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
      "BEGIN:VEVENT", "UID:x", "SUMMARY:moved", `RECURRENCE-ID;TZID=Europe/Berlin:${recurrenceId}`, `DTSTART;TZID=${start}`, "DURATION:PT30M", "END:VEVENT",
      "END:VCALENDAR", "",
    ].join("\r\n");
  // The five forms of the review, from 1 October 2026 (three weeks before the
  // window) and from 2011, and a series begun the day before the window.
  const forms: Array<[string, string, string]> = [
    ["an occurrence of 3500", "35000101T090000", "Europe/Berlin:35000101T100000"],
    ["an occurrence of 4000", "40000101T090000", "Europe/Berlin:40000101T100000"],
    ["an occurrence of 9999", "99990101T090000", "Europe/Berlin:99990101T100000"],
    ["an occurrence of 2030 moved into a zone from the year 1", "20300105T090000", "X/Old:20300105T100000"],
    ["an occurrence of 2030 moved to 9999", "20300105T090000", "Europe/Berlin:99990101T090000"],
  ];
  const STARTS = [["three weeks before the window", "20261001T090000"], ["2011", "20110105T090000"], ["the day before the window", "20261020T090000"]] as const;
  for (const [what, recurrenceId, start] of forms) {
    for (const [when, dtstart] of STARTS) {
      const ics = daily(dtstart, recurrenceId, start);
      it(`begun ${when}, ${what}: every occurrence, uncut`, () => {
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        expect(rows.length).toBeGreaterThan(450);
      });
      it(`begun ${when}, ${what}: the jump works no zone out, and moving its start costs a unit a thousand days`, () => {
        const { master, event } = masterOf(ics);
        let units = 0;
        let zones = 0;
        const counted = withMeteredIcal(
          { count: (n) => ((units += n), true), zoneExpands: () => void zones++ },
          () => void jumpedStart(master, event, event.startDate, RANGE_START, LENGTH).from.year
        );
        expect(counted).toBe(true);
        expect(zones).toBe(0);
        // `Time.adjust` over the days from DTSTART (5 800 from 2011), counted.
        expect(units).toBeLessThanOrEqual(7);
      });
    }
  }
  it("an exception moved to 9999 from a slot in the window: as main, and the cut said there", () => {
    // ical.js works the exception's own time out where its slot is met: main
    // does so too (named, not the jump's: main 14 rows and a zone cut).
    const ics = daily("20261001T090000", "20261105T090000", "Europe/Berlin:99990101T090000");
    const cuts: SeriesExpansionCut[] = [];
    const rows = expandedOf(ics, cuts);
    const reference = steppedWindow(ics).filter((r) => r.start < Date.parse("2026-11-05T00:00:00Z"));
    for (const row of reference) expect(rows).toContainEqual(row);
    if (cuts.length > 0) expect(cuts).toEqual([{ limit: "zone", freq: "DAILY" }]);
  });
  // The jump compares wall clocks: ical.js keeps an offset between -12 and
  // +14 hours, which its slack covers. The farthest zones each way, with an
  // exception near the window.
  for (const offset of ["-1200", "+1400"]) {
    for (const [when, dtstart] of [["2011", "20110105T090000"], ["three weeks before the window", "20261001T090000"]] as const) {
      it(`in a zone ${offset} from UTC, begun ${when}: what stepping shows`, () => {
        const ics = [
          "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
          "BEGIN:VTIMEZONE", "TZID:X/Far", "BEGIN:STANDARD", `TZOFFSETFROM:${offset}`, `TZOFFSETTO:${offset}`, "DTSTART:19700101T000000", "END:STANDARD", "END:VTIMEZONE",
          "BEGIN:VEVENT", "UID:x", "SUMMARY:Standup", `DTSTART;TZID=X/Far:${dtstart}`, "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
          "BEGIN:VEVENT", "UID:x", "SUMMARY:moved", "RECURRENCE-ID;TZID=X/Far:20261015T090000", "DTSTART;TZID=X/Far:20261025T090000", "DURATION:PT30M", "END:VEVENT",
          "END:VCALENDAR", "",
        ].join("\r\n");
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        expect(rows.some((r) => r.title === "moved")).toBe(true);
      });
    }
  }
  const FAR_ZONE = (offset: string) => ["BEGIN:VTIMEZONE", "TZID:X/Far", "BEGIN:STANDARD", `TZOFFSETFROM:${offset}`, `TZOFFSETTO:${offset}`, "DTSTART:19700101T000000", "END:STANDARD", "END:VTIMEZONE"];
  for (const offset of ["-1200", "+1400"]) {
    for (const [when, dtstart] of [["2011", "20110105T090000"], ["three weeks before the window", "20261001T090000"]] as const) {
      it(`in a zone ${offset} from UTC, begun ${when}, no exception: the first day of the window too`, () => {
        const ics = [
          "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...FAR_ZONE(offset),
          "BEGIN:VEVENT", "UID:x", "SUMMARY:Standup", `DTSTART;TZID=X/Far:${dtstart}`, "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
          "END:VCALENDAR", "",
        ].join("\r\n");
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        expect(rows[0]!.start).toBeLessThan(RANGE_START + DAY);
      });
    }
  }
  // An exception moved into the zone farthest behind UTC, its wall clock
  // before the window's start and its real time in it: it holds the jump.
  for (const [what, ending] of [["DURATION", "DURATION:PT1H"], ["DTEND", "DTEND;TZID=X/Far:20261021T040000"]] as const) {
    for (const [when, dtstart] of [["2011", "20110105T090000Z"], ["2026-10-01", "20261001T090000Z"]] as const) {
      it(`a UTC series from ${when}, an exception moved into a zone -1200 (${what}): shown`, () => {
        const ics = [
          "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...FAR_ZONE("-1200"),
          "BEGIN:VEVENT", "UID:x", "SUMMARY:Standup", `DTSTART:${dtstart}`, "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
          "BEGIN:VEVENT", "UID:x", "SUMMARY:moved", "RECURRENCE-ID:20261010T090000Z", "DTSTART;TZID=X/Far:20261021T030000", ending, "END:VEVENT",
          "END:VCALENDAR", "",
        ].join("\r\n");
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        expect(rows.some((r) => r.title === "moved" && r.start > RANGE_START)).toBe(true);
      });
    }
  }
  it("the jump of every form with exceptions works no zone out either", () => {
    for (const freq of FREQS)
      for (const ending of ENDINGS) {
        const { master, event } = masterOf(build({ freq, years: 15, ending, exceptions: true }).ics);
        let zones = 0;
        withMeteredIcal({ count: () => true, zoneExpands: () => void zones++ }, () => void jumpedStart(master, event, event.startDate, RANGE_START, LENGTH).from.year);
        expect({ freq, ending, zones }).toEqual({ freq, ending, zones: 0 });
      }
  });
});

describe("expandIcsEvents: long occurrences and long exceptions before the window (review of 24.12.)", () => {
  const utcDaily = (dtstart: string, duration: string, exception?: string[]) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
      "BEGIN:VEVENT", "UID:x", "SUMMARY:Daily", `DTSTART:${dtstart}`, `DURATION:${duration}`, "RRULE:FREQ=DAILY", "END:VEVENT",
      ...(exception ? ["BEGIN:VEVENT", "UID:x", "SUMMARY:moved long", ...exception, "END:VEVENT"] : []),
      "END:VCALENDAR", "",
    ].join("\r\n");
  // M3: the series' own length goes off the target, or an occurrence that
  // began before the window and lasts into it is lost.
  for (const [when, dtstart] of [["2011", "20110105T090000Z"], ["2026-09-01", "20260901T090000Z"]] as const) {
    for (const duration of ["P10D", "P20D", "P40D"]) {
      it(`daily from ${when}, each ${duration} long: what stepping shows`, () => {
        const ics = utcDaily(dtstart, duration);
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        // The first row began a whole length before the window.
        expect(rows[0]!.start).toBeLessThan(RANGE_START - 9 * DAY);
      });
    }
  }
  // M5: an exception that begins before the window and lasts into it holds
  // the jump by its end, not its start (the review's form `m5case.ts`).
  for (const [when, dtstart, slot, start] of [
    ["2026-10-01", "20261001T090000Z", "20261005T090000Z", "20261012T090000Z"],
    ["2011", "20110105T090000Z", "20261005T090000Z", "20261012T090000Z"],
  ] as const) {
    for (const ending of ["DURATION:P12D", "DURATION:P20D", "DTEND:20261024T090000Z", "DTEND:20261101T090000Z"]) {
      it(`daily from ${when}, an exception from 12 October to ${ending}: shown`, () => {
        const ics = utcDaily(dtstart, "PT1H", [`RECURRENCE-ID:${slot}`, `DTSTART:${start}`, ending]);
        const cuts: SeriesExpansionCut[] = [];
        const rows = expandedOf(ics, cuts);
        expect(cuts).toEqual([]);
        expect(rows).toEqual(steppedWindow(ics));
        expect(rows.some((r) => r.title === "moved long")).toBe(true);
      });
    }
  }
});

describe("jumpedStart: ical.js's own calendar, and values it cannot read (review of 25.12.)", () => {
  // H1: ical.js counts February 29 by the Julian rule up to 1752; the new
  // start is moved in that calendar, so it is a day stepping reaches.
  const utc = (dtstart: string, rule: string, inner: string[] = [], more: string[] = []) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
      "BEGIN:VEVENT", "UID:x", "SUMMARY:S", `DTSTART:${dtstart}`, "DURATION:PT1H", `RRULE:${rule}`, ...inner, "END:VEVENT",
      ...more,
      "END:VCALENDAR", "",
    ].join("\r\n");
  const early: Array<[string, string]> = [
    ["DAILY INTERVAL=450 from 1700-02-01", utc("17000201T090000Z", "FREQ=DAILY;INTERVAL=450")],
    ["DAILY INTERVAL=300 from 1700-02-20", utc("17000220T090000Z", "FREQ=DAILY;INTERVAL=300")],
    ["WEEKLY INTERVAL=40 from 1700-02-20", utc("17000220T090000Z", "FREQ=WEEKLY;INTERVAL=40")],
    ["DAILY INTERVAL=400 from 1600-01-05", utc("16000105T090000Z", "FREQ=DAILY;INTERVAL=400")],
    ["WEEKLY INTERVAL=60 from 1600-01-05", utc("16000105T090000Z", "FREQ=WEEKLY;INTERVAL=60")],
    ["DAILY INTERVAL=3 from 1589-02-28", utc("15890228T090000Z", "FREQ=DAILY;INTERVAL=3")],
    ["WEEKLY INTERVAL=3 WKST=WE from 1589-02-28", utc("15890228T090000Z", "FREQ=WEEKLY;INTERVAL=3;WKST=WE")],
    ["DAILY COUNT=739700 from the year 1", utc("00010101T090000Z", "FREQ=DAILY;COUNT=739700")],
    ["DAILY INTERVAL=3 from 1701", utc("17010105T090000Z", "FREQ=DAILY;INTERVAL=3")],
  ];
  for (const [name, ics] of early) {
    it(`${name}: on the days stepping from DTSTART gives`, () => {
      const { master, event } = masterOf(ics);
      // Before 1753 no jump; stepped from DTSTART as on main, what the
      // budget pays for.
      if (event.startDate.year <= 1752) expect(jumpedStart(master, event, event.startDate, RANGE_START, LENGTH).from.toString()).toBe(event.startDate.toString());
      const cuts: SeriesExpansionCut[] = [];
      const rows = expandedOf(ics, cuts);
      const reference = steppedWindow(ics);
      if (cuts.length === 0) {
        expect(rows).toEqual(reference);
        expect(rows.length).toBeGreaterThan(0);
        return;
      }
      expect(cuts).toEqual([{ limit: "work", freq: expect.any(String) }]);
      expect(rows).toEqual(reference.slice(0, rows.length));
    }, 30_000);
  }
  // What ical.js (main, any client on ical.js) wrote for such a series still
  // meets its occurrence: an EXDATE and a RECURRENCE-ID at stepping's slot.
  it("DAILY INTERVAL=300 from 1700-02-20: an EXDATE and an exception at the slot stepping gives still meet it", () => {
    const base = utc("17000220T090000Z", "FREQ=DAILY;INTERVAL=300");
    const first = [...stepped(base, RANGE_END)].find((slot) => slot.toJSDate().getTime() > RANGE_START)!;
    const key = first.toString().replace(/[-:]/g, "");
    const excluded = utc("17000220T090000Z", "FREQ=DAILY;INTERVAL=300", [`EXDATE:${key}`]);
    expect(expandedOf(excluded)).toEqual(steppedWindow(excluded));
    expect(expandedOf(excluded).map((r) => r.start)).not.toContain(first.toJSDate().getTime());
    const moved = utc("17000220T090000Z", "FREQ=DAILY;INTERVAL=300", [], ["BEGIN:VEVENT", "UID:x", "SUMMARY:moved", `RECURRENCE-ID:${key}`, "DTSTART:20270601T120000Z", "DURATION:PT1H", "END:VEVENT"]);
    expect(expandedOf(moved)).toEqual(steppedWindow(moved));
    expect(expandedOf(moved).some((r) => r.title === "moved")).toBe(true);
  });

  // H2: a value of an exception ical.js cannot read; the jump reads every
  // exception, the expansion only those whose slot it reaches.
  const berlinDaily = (masterStart: string, exception: string[]) =>
    [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN", ...VTIMEZONE,
      "BEGIN:VEVENT", "UID:x", "SUMMARY:Standup", `DTSTART;TZID=Europe/Berlin:${masterStart}`, "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
      "BEGIN:VEVENT", "UID:x", "SUMMARY:E", ...exception, "END:VEVENT",
      "END:VCALENDAR", "",
    ].join("\r\n");
  const B = "TZID=Europe/Berlin";
  const unreadable: Array<[string, string[]]> = [
    ["DTEND in the year 10000, slot after the window", [`RECURRENCE-ID;${B}:20290105T090000`, `DTSTART;${B}:99991231T233000`, `DTEND;${B}:100000101T003000`]],
    ["DTEND not a time, slot after the window", [`RECURRENCE-ID;${B}:20290105T090000`, `DTSTART;${B}:20290105T100000`, `DTEND;${B}:2029-01-05 11:00`]],
    ["DTEND not a time, slot in 2015", [`RECURRENCE-ID;${B}:20150105T090000`, `DTSTART;${B}:20150105T100000`, `DTEND;${B}:2015-01-05 11:00`]],
    ["DTSTART not a time and no DTEND, slot after the window", [`RECURRENCE-ID;${B}:20290105T090000`, `DTSTART;${B}:2029-01-05 10:00`]],
    ["DURATION not a duration, slot after the window", [`RECURRENCE-ID;${B}:20290105T090000`, `DTSTART;${B}:20290105T100000`, "DURATION:PXYZ"]],
  ];
  for (const [name, exception] of unreadable) {
    it(`begun three weeks before the window, ${name}: the series, as stepping shows it`, () => {
      const ics = berlinDaily("20261001T090000", exception);
      const cuts: SeriesExpansionCut[] = [];
      const rows = expandedOf(ics, cuts);
      expect(cuts).toEqual([]);
      expect(rows).toEqual(steppedWindow(ics));
      expect(rows.length).toBeGreaterThan(450);
    });
    it(`begun in 2011, ${name}: stepped from DTSTART as on main, never thrown`, () => {
      const ics = berlinDaily("20110105T090000", exception);
      const cuts: SeriesExpansionCut[] = [];
      const all = expandIcsEvents(ics, "cal", "/cal/old.ics", '"1"', RANGE_START, RANGE_END, (c) => cuts.push(c));
      // The master row at least; what the budget pays for, the cut said.
      expect(all.some((row) => !row.seriesMaster)).toBe(true);
      for (const cut of cuts) expect(cut.limit).toBe("work");
    });
  }
  // N10: an exception without any time gives no jump (where its slot is
  // reached, ical.js itself throws, as on main).
  it("an exception without DTSTART: no jump", () => {
    for (const masterStart of ["20261001T090000", "20110105T090000"])
      for (const slot of ["20261003T090000", "20290105T090000"]) {
        const ics = berlinDaily(masterStart, [`RECURRENCE-ID;${B}:${slot}`, "SUMMARY:no start"]);
        const { master, event } = masterOf(ics);
        expect(jumpedStart(master, event, event.startDate, RANGE_START, LENGTH).from.toString()).toBe(event.startDate.toString());
      }
    const young = berlinDaily("20261001T090000", [`RECURRENCE-ID;${B}:20290105T090000`, "SUMMARY:no start"]);
    expect(expandedOf(young)).toEqual(steppedWindow(young));
  });

  // N8: the two days at an exception's end are more than any offset, -12:59
  // included: an exception whose wall clock ends 12 h 20 min before the
  // window and whose real end lies ten minutes in it holds the jump.
  for (const offset of ["-1230", "-1259"]) {
    it(`an exception in a zone ${offset} that reaches the window only by its offset: shown`, () => {
      const ics = [
        "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//t//EN",
        "BEGIN:VTIMEZONE", "TZID:X/Far", "BEGIN:STANDARD", `TZOFFSETFROM:${offset}`, `TZOFFSETTO:${offset}`, "DTSTART:19700101T000000", "END:STANDARD", "END:VTIMEZONE",
        "BEGIN:VEVENT", "UID:x", "SUMMARY:S", "DTSTART:20110105T090000Z", "DURATION:PT30M", "RRULE:FREQ=DAILY", "END:VEVENT",
        "BEGIN:VEVENT", "UID:x", "SUMMARY:moved", "RECURRENCE-ID:20261001T090000Z", "DTSTART;TZID=X/Far:20261020T180000", "DTEND;TZID=X/Far:20261020T194000", "END:VEVENT",
        "END:VCALENDAR", "",
      ].join("\r\n");
      const cuts: SeriesExpansionCut[] = [];
      const rows = expandedOf(ics, cuts);
      expect(cuts).toEqual([]);
      expect(rows).toEqual(steppedWindow(ics));
      expect(rows.some((r) => r.title === "moved")).toBe(true);
    });
  }
});
