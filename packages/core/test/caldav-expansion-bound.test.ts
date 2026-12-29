import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ICAL from "ical.js";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { CalDavPimTarget, EXPANSION_WORK_LIMIT, expandIcsEvents, RETURN_WORK, YEAR_WORK, ZONE_WORK_LIMIT, type ExpansionWork, type SeriesExpansionCut } from "../src/pim/CalDavPimTarget.ts";

/**
 * caldav-entfaltung-grenze (review of 21.12.): the expansion of one object is
 * bounded by the work ical.js does, not by what it returns. Counted in units,
 * never timed, so it does not depend on the machine: a candidate tested by the
 * rule's search is one unit, a returned occurrence `RETURN_WORK`.
 *
 * An impossible rule searches forever without the bound, synchronously, so no
 * test timeout could stop it: it is expanded in a child process with its own
 * limit (`fixtures/caldav-impossible-rules.ts`), and a hook that counts
 * nothing is a red test, not a standing one.
 */

const NOW = Date.parse("2026-12-20T08:00:00Z");
const DAY = 86_400_000;
const RANGE_START = NOW - 60 * DAY;
const RANGE_END = NOW + 400 * DAY;

const one = (start: string, rule: string, extra: string[] = []) =>
  [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
    "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", `DTSTART:${start}`, "DURATION:PT1M", `RRULE:${rule}`, ...extra, "SUMMARY:w", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");

const BERLIN_ONE = (start: string, rule: string) =>
  [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN",
    "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
    "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", `DTSTART;TZID=Europe/Berlin:${start}`, "DURATION:PT1M", `RRULE:${rule}`, "SUMMARY:w", "END:VEVENT",
    "END:VCALENDAR", "",
  ].join("\r\n");
/** The zone work of Berlin since 1970 for a series in 2026 (measured, then pinned). */
const ZONE_WORK_SEEN = 251;

function expand(ics: string) {
  const cuts: SeriesExpansionCut[] = [];
  const work: ExpansionWork = { tested: 0, returned: 0 };
  const rows = expandIcsEvents(ics, "cal", "/cal/w.ics", undefined, RANGE_START, RANGE_END, (c) => cuts.push(c), work).filter((r) => r.seriesMaster);
  return { rows, cuts, work };
}

/**
 * What stepping from DTSTART by ical.js alone shows in the window: with
 * `limit` 500 what main showed before caldav-alte-serien, without one the
 * whole series.
 */
function asMainShowed(ics: string, limit = 500): Array<[string, number]> {
  const comp = new ICAL.Component(ICAL.parse(ics));
  const master = comp.getAllSubcomponents("vevent").find((v) => !v.getFirstPropertyValue("recurrence-id"))!;
  const event = new ICAL.Event(master);
  const expansion = new ICAL.RecurExpansion({ component: master, dtstart: event.startDate });
  const out: Array<[string, number]> = [];
  for (let next = expansion.next(), n = 0; next && n < limit; next = expansion.next(), n++) {
    if (next.toJSDate().getTime() >= RANGE_END) break;
    const d = event.getOccurrenceDetails(next);
    if (d.endDate.toJSDate().getTime() > RANGE_START) out.push([d.recurrenceId.toString(), d.startDate.toJSDate().getTime()]);
  }
  return out;
}

describe("the expansion of one object is bounded by the work ical.js does", () => {
  // What each form of `fixtures/caldav-impossible-rules.ts` comes to: the
  // limit it is cut at ("" is not cut at all), and how many rows it gives (a
  // cut series keeps its master row; a single event or a series whose time
  // zone cannot be worked out gives none).
  const HOLES: Record<string, [string, number]> = {
    "daily on 30 February": ["work", 1],
    "hourly on 31 April": ["work", 1],
    "daily on 30 February at 8, begun at 9 (the constructor's search)": ["work", 1],
    "daily on 30 February at :00, begun at 9:30": ["work", 1],
    "hourly on 31 April at :00, begun at :30": ["work", 1],
    "weekly on Mondays of February in week 30, begun on a Wednesday": ["work", 1],
    "daily in week 1 of June": ["work", 1],
    "yearly on the first Monday of April that is the 15th": ["work", 1],
    "yearly on day 366 that is a Monday": ["", 1],
    "daily on 30 February in Berlin": ["work", 1],
    "two rules, the second impossible": ["work", 1],
    "a single event whose time zone's rule is impossible": ["zone", 0],
    "a single event whose time zone changes every minute": ["zone", 0],
    "a series whose time zone changes every second": ["zone", 0],
    // Steps of 100 000 days and more count by the day (review of 21.12., H1):
    // two of them spend the budget, and nothing of these lies in the range.
    "daily every 100 000 days in Berlin": ["work", 1],
    "weekly every 100 000 weeks in Berlin": ["work", 1],
    "yearly every 100 000 years": ["", 1],
    "yearly every 100 000 years in Berlin": ["zone", 1],
    "weekly in the last week, begun on 31 December 9999": ["zone", 0],
    "daily every 100 000 000 days": ["work", 1],
    "weekly every 2 000 000 000 weeks": ["work", 1],
    "hourly every 2 000 000 000 hours": ["work", 1],
    "a single event whose time zone's rule steps 2 000 000 000 days": ["zone", 0],
    "a series in a zone of 1 000 RDATEs, with RDATEs every six years": ["work", 1],
    "the same with EXDATEs": ["work", 1],
    "a single event lasting 99 999 999 999 days": ["work", 0],
    "a series of events lasting 99 999 999 999 days": ["work", 0],
    "a single event lasting 1 000 000 000 days": ["work", 0],
    // Changes close together are not worked out (review of 21.12., H4).
    "every second, in a zone that changes every second": ["zone", 0],
    "every minute, in a zone that changes every second": ["zone", 0],
    "a daily series with 600 EXDATEs, in a zone that changes every second": ["zone", 0],
    "a daily series with 1 000 EXDATEs, in a zone of 4 900 RDATEs a second apart": ["zone", 0],
  };

  it("a form that once froze the app (searches in rule, constructor and time zone) ends at its limit, and says so", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/caldav-impossible-rules.ts", import.meta.url))], {
      encoding: "utf8",
      timeout: 60_000,
    });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    const results = JSON.parse(run.stdout) as Array<{ name: string; rows: number; cuts: SeriesExpansionCut[]; work: ExpansionWork; error?: string }>;
    expect(results.map((r) => r.name)).toEqual(Object.keys(HOLES));
    for (const { name, rows, cuts, work, error } of results) {
      const [limit, rowCount] = HOLES[name]!;
      expect({ name, error, rows }).toEqual({ name, error: undefined, rows: rowCount });
      expect({ name, cuts: cuts.map((c) => c.limit) }).toEqual({ name, cuts: limit ? [limit] : [] });
      expect(work.tested + RETURN_WORK * work.returned).toBeLessThanOrEqual(EXPANSION_WORK_LIMIT + YEAR_WORK + 1);
      expect(work.zone ?? 0).toBeLessThanOrEqual(ZONE_WORK_LIMIT + 1);
      // The hook counts what ical.js tests: one that counts nothing fails here.
      if (limit === "work") expect(work.tested).toBeGreaterThan(EXPANSION_WORK_LIMIT / 2);
      if (limit === "zone") expect(work.zone).toBeGreaterThan(ZONE_WORK_LIMIT);
    }
  });

  const spends: Array<[string, string]> = [
    ["minutely on 29 February since 1900", one("19000301T000000Z", "FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000")],
    ["minutely on 29 February since 2000", one("20000301T000000Z", "FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000")],
  ];
  for (const [what, ics] of spends) {
    it(`${what}: ends at the limit, and says so`, () => {
      const { cuts, work } = expand(ics);
      // The hook counts what ical.js tests: an ical.js without it fails here.
      expect(work.tested).toBeGreaterThan(EXPANSION_WORK_LIMIT / 2);
      expect(work.tested + RETURN_WORK * work.returned).toBeLessThanOrEqual(EXPANSION_WORK_LIMIT + RETURN_WORK + 1);
      expect(cuts).toEqual([{ limit: "work", freq: expect.any(String) }]);
    });
  }

  // The limit is a measured value (the comment above EXPANSION_WORK_LIMIT):
  // moving it is a decision with new numbers, not an edit that passes.
  it("the limit is 50 000 units, a return 40: a cut series stops right there", () => {
    expect([EXPANSION_WORK_LIMIT, RETURN_WORK, ZONE_WORK_LIMIT, YEAR_WORK]).toEqual([50_000, 40, 5_000, 30]);
    const { cuts, work } = expand(one("20000301T000000Z", "FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000"));
    expect(cuts).toHaveLength(1);
    const spent = work.tested + 40 * work.returned;
    expect(spent).toBeGreaterThan(50_000 - 40);
    expect(spent).toBeLessThanOrEqual(50_000 + 40 + 1);
  });

  it("the work of a known series is a fixed number: a daily one for 30 days", () => {
    const { rows, cuts, work } = expand(one("20261201T090000Z", "FREQ=DAILY;COUNT=30"));
    expect(rows).toHaveLength(30);
    expect(cuts).toEqual([]);
    // One candidate per day (no filter), the first one given without a search.
    expect(work).toEqual({ tested: 29, returned: 30 });
    // In Berlin the zone is worked out once for the years it spans: the
    // same rows, and its work counted with the rest.
    const berlin = expand(BERLIN_ONE("20261201T090000", "FREQ=DAILY;COUNT=30"));
    expect(berlin.rows).toHaveLength(30);
    expect(berlin.cuts).toEqual([]);
    expect(berlin.work).toEqual({ tested: 29 + ZONE_WORK_SEEN, returned: 30, zone: ZONE_WORK_SEEN, zoneExpansions: 1 });
  });

  // Every series that main showed is shown with at least those rows: whole
  // where it fits the budget (the ordinary ones by far), and an hourly one
  // to the end of the window does not (named limit; it says so).
  const ordinary: Array<[string, string]> = [
    ["daily, begun this year", one("20260101T090000Z", "FREQ=DAILY")],
    ["three days a week", one("20260101T090000Z", "FREQ=WEEKLY;BYDAY=MO,WE,FR")],
    ["the second Tuesday of every month since 2011", one("20111213T090000Z", "FREQ=MONTHLY;BYDAY=2TU")],
    ["every year since 1990", one("19901220T090000Z", "FREQ=YEARLY")],
    ["hourly, begun last month", one("20261101T090000Z", "FREQ=HOURLY")],
    ["hourly at 9 and 17 on weekdays", one("20261101T090000Z", "FREQ=HOURLY;BYHOUR=9,17;BYDAY=MO,TU,WE,TH,FR")],
    ["daily in February only", one("20240201T090000Z", "FREQ=DAILY;BYMONTH=2")],
    ["hourly with an RDATE", one("20261201T090000Z", "FREQ=HOURLY;COUNT=200", ["RDATE:20261215T103000Z"])],
  ];
  for (const [what, ics] of ordinary) {
    it(`${what}: at least as main showed it, ${what === "hourly, begun last month" ? "cut at the budget" : "whole"}`, () => {
      const { rows, cuts } = expand(ics);
      const shown = rows.map((r) => [r.uid.slice(r.uid.indexOf("#") + 1), r.start.ts]);
      for (const row of asMainShowed(ics)) expect(shown).toContainEqual(row);
      if (what === "hourly, begun last month") {
        expect(cuts).toEqual([{ limit: "work", freq: "HOURLY" }]);
        expect(shown).toEqual(asMainShowed(ics, Infinity).slice(0, shown.length));
        return;
      }
      expect(cuts).toEqual([]);
      expect(shown).toEqual(asMainShowed(ics, Infinity));
    });
  }

  // ical.js 2.2.1 has the five methods the counter wraps; an update
  // without one of them is a red test here, and at run time a line in the
  // diagnostics (`no-hook`), never a throw.
  const WRAPPED = [
    ["RecurIterator", "check_contracting_rules"],
    ["RecurIterator", "expand_year_days"],
    ["RecurIterator", "increment_monthday"],
    ["Time", "adjust"],
    ["Timezone", "_ensureCoverage"],
  ] as const;
  const prototypeOf = (owner: string) => (ICAL as unknown as Record<string, { prototype: Record<string, unknown> }>)[owner]!.prototype;
  it("ical.js has the methods the counter wraps", () => {
    expect(WRAPPED.map(([owner, method]) => typeof prototypeOf(owner)[method])).toEqual(WRAPPED.map(() => "function"));
  });

  for (const [owner, method] of WRAPPED) {
    it(`an ical.js without ${method} expands no series, maps a single event, and says so`, () => {
      const proto = (ICAL as unknown as Record<string, { prototype: Record<string, unknown> }>)[owner]!.prototype;
      const kept = proto[method];
      try {
        delete proto[method];
        // ical.js calls its own methods and cannot work without one, so the
        // method stays where ical.js looks for it, and only the counter
        // (`withMeteredIcal`) finds none: an update that renamed it.
        Object.defineProperty(proto, method, {
          configurable: true,
          get: () => (new Error().stack?.includes("withMeteredIcal") ? undefined : kept),
          set: () => {},
        });
        const { rows, cuts } = expand(one("20261201T090000Z", "FREQ=DAILY;COUNT=30"));
        expect(rows).toEqual([]);
        expect(cuts).toEqual([{ limit: "no-hook", freq: "DAILY" }]);
        const single = expandIcsEvents(one("20261222T090000Z", "FREQ=DAILY").replace(/RRULE:[^\r]*\r\n/, ""), "cal", "/cal/w.ics", undefined, RANGE_START, RANGE_END, (c) => cuts.push(c));
        expect(single).toHaveLength(1);
      } finally {
        delete proto[method];
        proto[method] = kept;
      }
    });
  }

  const originals = () => WRAPPED.map(([owner, method]) => prototypeOf(owner)[method]);
  it("the methods are ical.js's own again after an expansion ends, is cut, or throws", () => {
    const before = originals();
    expand(BERLIN_ONE("20261201T090000", "FREQ=DAILY;COUNT=30"));
    expect(originals()).toEqual(before);
    expand(one("20200101T000000Z", "FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000"));
    expect(originals()).toEqual(before);
    // ical.js refuses BYMONTHDAY in a weekly rule: its own error goes on.
    expect(() => expand(one("20261201T090000Z", "FREQ=WEEKLY;BYMONTHDAY=3"))).toThrow();
    expect(originals()).toEqual(before);
  });

  it("an expansion begun while the counter sits is refused, not counted twice", () => {
    const before = originals();
    let inner: unknown;
    const work = {
      returned: 0,
      get tested() {
        return 0;
      },
      set tested(_v: number) {
        try {
          expandIcsEvents(one("20261201T090000Z", "FREQ=DAILY;COUNT=3"), "cal", "/cal/x.ics", undefined, RANGE_START, RANGE_END);
        } catch (e) {
          inner = e;
        }
      },
    } as ExpansionWork;
    expandIcsEvents(one("20261201T090000Z", "FREQ=DAILY;COUNT=3"), "cal", "/cal/w.ics", undefined, RANGE_START, RANGE_END, undefined, work);
    expect(String((inner as Error)?.message)).toMatch(/do not nest/);
    expect(originals()).toEqual(before);
  });

  // A time zone left half expanded by a cut is never read again (ical.js
  // sets how far it reaches only after the loop): a row of the object comes
  // with the time a healthy zone of the same offsets gives, or not at all.
  it("after a cut in a time zone no time of that object is worked out from it", () => {
    // The zone changes daily (offsets unchanged) from 2021: enough for the
    // years now, more than its budget for an occurrence moved to 2090.
    const zone = (rule: string) => ["BEGIN:VTIMEZONE", "TZID:Z", "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "DTSTART:20210101T000000", `RRULE:${rule}`, "END:STANDARD", "END:VTIMEZONE"];
    const ics = (rule: string) =>
      ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone(rule),
        "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "DTSTART;TZID=Z:20261201T090000", "DURATION:PT30M", "RRULE:FREQ=DAILY;COUNT=40", "SUMMARY:w", "END:VEVENT",
        "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID;TZID=Z:20261220T090000", "DTSTART;TZID=Z:20900101T090000", "DURATION:PT30M", "SUMMARY:moved", "END:VEVENT",
        "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID;TZID=Z:20261225T090000", "DTSTART;TZID=Z:20261225T150000", "DURATION:PT30M", "SUMMARY:later", "END:VEVENT",
        "END:VCALENDAR", ""].join("\r\n");
    const healthy = new Map(expand(ics("FREQ=YEARLY")).rows.map((r) => [r.uid, r.start.ts]));
    const { rows, cuts, work } = expand(ics("FREQ=DAILY"));
    expect(cuts).toEqual([{ limit: "zone", freq: "DAILY" }]);
    expect(work.zone).toBeGreaterThan(ZONE_WORK_LIMIT);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([r.uid, r.start.ts]).toEqual([r.uid, healthy.get(r.uid)]);
    // Nothing after the moved occurrence: the one at 15:00 on the 25th is not
    // shown at 9:00, it is not shown.
    expect(rows.some((r) => r.uid.endsWith("2026-12-25T09:00:00"))).toBe(false);
  });

  it("a cut object leaves the rest of the calendar, and is said once per object and session", async () => {
    const cal = (body: string) =>
      body.replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const xml = (href: string, ics: string) =>
      `<d:response><d:href>${href}</d:href><d:propstat><d:prop><d:getetag>"1"</d:getetag><c:calendar-data>${cal(ics)}</c:calendar-data></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
    const body = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${xml("/cal/stuck.ics", one("20000301T000000Z", "FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000"))}${xml("/cal/fine.ics", one("20261201T090000Z", "FREQ=DAILY;COUNT=30").replace("UID:w", "UID:fine"))}</d:multistatus>`;
    const fetchFn = async () => new Response(body, { status: 207, headers: { "Content-Type": "application/xml" } });
    const lines: string[] = [];
    let fine = 0;
    for (let i = 0; i < 3; i++) {
      const t = new CalDavPimTarget({ url: "https://dav.example.com/cal/", user: "u", pass: "p" }, fetchFn as never, async () => {}, { onDiagnostic: (l) => lines.push(l) });
      const { events } = await t.pullEvents("https://dav.example.com/cal/", RANGE_START, RANGE_END);
      fine = events.filter((e) => e.seriesMaster && e.uid.startsWith("fine#")).length;
    }
    expect(fine).toBe(30);
    expect(lines).toEqual(["caldav: a MINUTELY series was expanded only in part (work limit)"]);
  });

  // ical.js 2.2.1 catches nothing the counter throws (one `catch`, in the
  // RecurIterator constructor, and it rethrows). Were a later one to catch it
  // and go on, the rows it worked out after are not kept: here an ical.js
  // whose time zone swallows the throw and answers "no offset".
  it("where ical.js caught the counter's throw and went on, no row it worked out after is kept", () => {
    const zone = ["BEGIN:VTIMEZONE", "TZID:Z", "BEGIN:STANDARD", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0100", "DTSTART:20210101T000000", "RRULE:FREQ=DAILY", "END:STANDARD", "END:VTIMEZONE"];
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...zone,
      "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "DTSTART;TZID=Z:20261201T090000", "DURATION:PT30M", "RRULE:FREQ=DAILY;COUNT=40", "SUMMARY:w", "END:VEVENT",
      "BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID;TZID=Z:20261220T090000", "DTSTART;TZID=Z:20900101T090000", "DURATION:PT30M", "SUMMARY:moved", "END:VEVENT",
      "END:VCALENDAR", ""].join("\r\n");
    const proto = ICAL.Timezone.prototype as unknown as { utcOffset: (this: unknown, ...a: unknown[]) => number };
    const kept = proto.utcOffset;
    let swallowed = 0;
    let result: ReturnType<typeof expand>;
    try {
      proto.utcOffset = function (this: unknown, ...a: unknown[]) {
        try {
          return kept.apply(this, a);
        } catch {
          swallowed++;
          return 0;
        }
      };
      result = expand(ics);
    } finally {
      proto.utcOffset = kept;
    }
    expect(swallowed).toBeGreaterThan(0);
    expect(result.cuts).toEqual([{ limit: "zone", freq: "DAILY" }]);
    // Nine o'clock at +01:00 is 8:00 UTC; "no offset" would say 9:00.
    expect(result.rows.length).toBeGreaterThan(0);
    for (const r of result.rows) expect(new Date(r.start.ts).getUTCHours()).toBe(8);
    expect(result.rows.some((r) => r.uid.endsWith("2026-12-20T09:00:00"))).toBe(false);
  });

  // An Outlook zone begins in 1601, and ical.js works it out again from there
  // for every year past what it covers (review of 21.12., F2): each expansion
  // has its own cap, so two occurrences moved years ahead cut nothing.
  it("a weekly Outlook series with two occurrences moved to 2035 and 2045 shows what main showed", () => {
    const tz = "W. Europe Standard Time";
    const outlook = ["BEGIN:VTIMEZONE", `TZID:${tz}`,
      "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:16010101T030000", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10", "END:STANDARD",
      "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:16010101T020000", "RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3", "END:DAYLIGHT",
      "END:VTIMEZONE"];
    const ev = (lines: string[]) => ["BEGIN:VEVENT", "UID:w", "DTSTAMP:20261201T000000Z", "SUMMARY:w", "DURATION:PT1H", ...lines, "END:VEVENT"];
    const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...outlook,
      ...ev([`DTSTART;TZID=${tz}:20261201T090000`, "RRULE:FREQ=WEEKLY"]),
      ...ev([`RECURRENCE-ID;TZID=${tz}:20261222T090000`, `DTSTART;TZID=${tz}:20350101T090000`]),
      ...ev([`RECURRENCE-ID;TZID=${tz}:20261229T090000`, `DTSTART;TZID=${tz}:20450101T090000`]),
      "END:VCALENDAR", ""].join("\r\n");
    const { rows, cuts, work } = expand(ics);
    expect(cuts).toEqual([]);
    expect(rows.length).toBeGreaterThan(50);
    expect(rows.map((r) => [r.uid.slice(r.uid.indexOf("#") + 1), r.start.ts])).toEqual(asMainShowed(ics));
    expect(work.zoneExpansions).toBeGreaterThanOrEqual(3);
    expect(work.zone).toBeLessThan(ZONE_WORK_LIMIT / 2);
  });

  // Every time ical.js works out from a server's object runs counted
  // (review of 21.12., H3): a call that can expand a time zone or step a
  // rule sits in a function that runs inside `withMeteredIcal`, or is named
  // here with the reason it cannot. And ical.js is read in this one file.
  it("every time of ical.js the CalDAV target works out is counted, or named with its reason", () => {
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === "node_modules" || name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx|mts)$/.test(name) && !/\.test\./.test(name)) sources.push(path);
      }
    };
    for (const top of ["packages", "apps"]) for (const pkg of readdirSync(join(root, top))) {
      const src = join(root, top, pkg, "src");
      if (statSync(join(root, top, pkg)).isDirectory() && readdirSync(join(root, top, pkg)).includes("src")) walk(src);
    }
    const readers = sources.filter((path) => /from "ical\.js"/.test(readFileSync(path, "utf8"))).map((path) => path.slice(root.length));
    expect(readers).toEqual(["packages/core/src/pim/CalDavPimTarget.ts"]);

    // Read from the syntax tree (review of 21.12., F10): which function a
    // call sits in does not hang on how its head is written.
    const file = join(root, "packages/core/src/pim/CalDavPimTarget.ts");
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    // What ical.js does that can turn a time into UTC, step one, or expand a
    // rule or a zone: called, constructed, or read as a getter.
    const CALLED = new Set(["toJSDate", "toUnixTime", "utcOffset", "convertToZone", "subtractDate", "subtractDateTz", "iterator", "getOccurrenceDetails", "addDuration", "adjust", "compare", "compareDateOnlyTz", "isRecurring", "getNextOccurrence", "convert_time", "findRangeException", "relateException", "getEnd", "getDuration", "fromData", "resetTo", "normalize"]);
    const CONSTRUCTED = new Set(["RecurExpansion", "Event", "Period"]);
    const GETTERS = new Set(["endDate", "duration"]);
    // Functions whose every call runs counted (checked below), and the uses
    // that need no counter, each with its reason.
    const COUNTED_FUNCTIONS = new Set(["expandInto", "mapVevent", "jumpedStart"]);
    const NAMED: Record<string, string> = {
      "isStill: icalTimeFromKey(key).toJSDate": "Plainva's own occurrence key, a floating time: no zone is worked out",
      "meteredTs: t.toJSDate": "where ical.js offers no way to count, only a time without a zone of its own (UTC, floating)",
    };
    const nameOf = (node: ts.Node): string | undefined => {
      if ((ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) && node.name) return node.name.getText(source);
      if ((ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent))) return node.parent.name.getText(source);
      return undefined;
    };
    const isMeteredBody = (node: ts.Node) => (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) && ts.isCallExpression(node.parent) && node.parent.expression.getText(source) === "withMeteredIcal" && node.parent.arguments.includes(node as ts.Expression);
    const where = (node: ts.Node) => {
      let fn = "";
      let metered = false;
      for (let at: ts.Node | undefined = node.parent; at; at = at.parent) {
        if (isMeteredBody(at)) metered = true;
        if (!fn && ts.isFunctionLike(at)) fn = nameOf(at) ?? "";
      }
      return { fn, metered };
    };
    const uses: string[] = [];
    const callers: Record<string, Array<{ fn: string; metered: boolean; text: string }>> = { mapVevent: [], expandInto: [], jumpedStart: [] };
    const visit = (node: ts.Node) => {
      let use: string | undefined;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && CALLED.has(node.expression.name.text)) use = node.expression.getText(source);
      if (ts.isNewExpression(node) && ts.isPropertyAccessExpression(node.expression) && CONSTRUCTED.has(node.expression.name.text) && node.expression.expression.getText(source) === "ICAL") use = `new ${node.expression.getText(source)}`;
      if (ts.isPropertyAccessExpression(node) && GETTERS.has(node.name.text) && !(ts.isBinaryExpression(node.parent) && node.parent.left === node && node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken)) use = node.getText(source);
      if (use) {
        const { fn, metered } = where(node);
        if (!metered && !COUNTED_FUNCTIONS.has(fn)) uses.push(`${fn}: ${use}`);
      }
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text in callers) callers[node.expression.text]!.push({ ...where(node), text: node.getText(source) });
      ts.forEachChild(node, visit);
    };
    visit(source);
    for (const use of uses) expect({ use, named: use in NAMED }).toEqual({ use, named: true });
    expect(new Set(uses)).toEqual(new Set(Object.keys(NAMED)));
    // The counted functions run only where the counter sits: `mapVevent`
    // and `jumpedStart` from `expandInto`, `expandInto` inside `withMeteredIcal` - or, where
    // ical.js offers no way to count, once more for a single event alone
    // (its last argument `false`; `Dependency_Updates.md`).
    expect(callers.mapVevent!.map((c) => c.fn)).toEqual(expect.arrayContaining(["expandInto"]));
    expect(new Set(callers.mapVevent!.map((c) => c.fn))).toEqual(new Set(["expandInto"]));
    expect(callers.jumpedStart!.map((c) => c.fn)).toEqual(["expandInto"]);
    for (const call of callers.expandInto!) expect({ call: call.text.slice(0, 40), counted: call.metered || /,\s*false\s*\)$/.test(call.text) }).toEqual({ call: call.text.slice(0, 40), counted: true });
    expect(callers.expandInto!.filter((c) => c.metered)).toHaveLength(1);
  });

  // The wrapping sits on ical.js's hottest calls, `Time.adjust` above all
  // (review of 21.12., H5: the first version made every expansion 1.56
  // times as slow). A ratio in one child process, the same work with and
  // without the counter, so the machine does not matter; the first version
  // measured 1.5 there, this one 1.03.
  it("counting costs an ordinary expansion little", () => {
    // A shared runner can be slow for a whole process (twice on 25.12.:
    // 1.268 and 1.281, nine other runs 0.94 to 1.13): up to three processes,
    // the lowest ratio counts. The limit stays; a counter that really costs
    // more is over it in every process.
    const ratios: number[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/caldav-counting-cost.ts", import.meta.url))], { encoding: "utf8", timeout: 120_000 });
      expect(run.status).toBe(0);
      const { ratio, same } = JSON.parse(run.stdout) as { ratio: number; same: boolean };
      expect(same).toBe(true);
      ratios.push(ratio);
      if (ratio < 1.25) break;
    }
    const ratio = Math.min(...ratios);
    // Said on every run, so a ratio that wavers near the line can be read.
    console.info(`caldav counting cost: ratio ${ratios.map((r) => r.toFixed(3)).join(", ")} (limit 1.25)`);
    expect(ratio, `counting cost ratios ${ratios.map((r) => r.toFixed(3)).join(", ")}`).toBeLessThan(1.25);
  }, 360_000);

  it("a task whose LAST-MODIFIED carries a zone that never ends is read without its time, and the list comes", () => {
    for (const form of ["minute", "rule"]) {
      expect(child("caldav-task-zone.ts", form)).toEqual({
        tasks: [["stuck", null], ["zoned", Date.parse("2026-11-30T23:00:00Z")], ["fine", Date.parse("2026-12-01T00:00:00Z")]],
        lines: ["caldav: the time a task was changed was not read (time zone limit)"],
      });
    }
  });

  const child = (fixture: string, arg: string) => {
    const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL(`./fixtures/${fixture}`, import.meta.url)), arg], { encoding: "utf8", timeout: 30_000 });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    return JSON.parse(run.stdout);
  };

  // The cycle ends and stores the calendar's cursor: the next start does not
  // pull the object again (and on main froze again, at every start).
  for (const [form, line] of [
    ["rule", "caldav: a DAILY series was expanded only in part (work limit)"],
    ["zone", "caldav: an event was skipped (time zone limit)"],
    ["interval", "caldav: a WEEKLY series was expanded only in part (work limit)"],
  ] as const) {
    it(`a cycle over a calendar with such an object (${form}) ends, loads the rest and stores its cursor`, () => {
      const out = child("caldav-cycle-on-stuck.ts", form);
      expect(out).toEqual({ cursor: expect.any(String), lastError: null, fine: 30, stuck: expect.any(Number), lines: [line] });
      expect(JSON.parse(out.cursor).t).toBe("token-1");
    });
  }

  // `isStill` expands through `expandIcsEvents`: an object changed on the
  // server into one that once froze is not taken for the one the person saw,
  // and nothing is written.
  for (const form of ["rule", "minute"]) {
    it(`a delete whose object became one that froze (zone ${form}) ends as a conflict, nothing written`, () => {
      expect(child("caldav-write-on-stuck.ts", form)).toEqual({ ended: "PimConflictError", puts: 1, written: false });
    });
  }
});
