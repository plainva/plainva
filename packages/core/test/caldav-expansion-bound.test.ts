import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ICAL from "ical.js";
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
const ZONE_WORK_SEEN = 250;

function expand(ics: string) {
  const cuts: SeriesExpansionCut[] = [];
  const work: ExpansionWork = { tested: 0, returned: 0 };
  const rows = expandIcsEvents(ics, "cal", "/cal/w.ics", undefined, RANGE_START, RANGE_END, (c) => cuts.push(c), work).filter((r) => r.seriesMaster);
  return { rows, cuts, work };
}

/** What main showed: the first 500 returns from DTSTART, stepped by ical.js alone. */
function asMainShowed(ics: string): Array<[string, number]> {
  const comp = new ICAL.Component(ICAL.parse(ics));
  const master = comp.getAllSubcomponents("vevent").find((v) => !v.getFirstPropertyValue("recurrence-id"))!;
  const event = new ICAL.Event(master);
  const expansion = new ICAL.RecurExpansion({ component: master, dtstart: event.startDate });
  const out: Array<[string, number]> = [];
  for (let next = expansion.next(), n = 0; next && n < 500; next = expansion.next(), n++) {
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
    "daily every 100 000 days in Berlin": ["", 1],
    "weekly every 100 000 weeks in Berlin": ["zone", 1],
    "yearly every 100 000 years": ["", 1],
    "yearly every 100 000 years in Berlin": ["zone", 1],
    "weekly in the last week, begun on 31 December 9999": ["zone", 0],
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
    expect(berlin.work).toEqual({ tested: 29 + ZONE_WORK_SEEN, returned: 30, zone: ZONE_WORK_SEEN });
  });

  // Every series that main shows is shown the same where main needed less
  // than the limit (the ordinary ones by far).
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
    it(`${what}: as main showed it, uncut`, () => {
      const { rows, cuts } = expand(ics);
      expect(cuts).toEqual([]);
      expect(rows.map((r) => [r.uid.slice(r.uid.indexOf("#") + 1), r.start.ts])).toEqual(asMainShowed(ics));
    });
  }

  // ical.js 2.2.1 has the three methods the counter wraps; an update
  // without one of them is a red test here, and at run time a line in the
  // diagnostics (`no-hook`), never a throw.
  it("ical.js has the methods the counter wraps", () => {
    const iterator = ICAL.RecurIterator.prototype as unknown as Record<string, unknown>;
    const zone = ICAL.Timezone.prototype as unknown as Record<string, unknown>;
    expect([typeof iterator.check_contracting_rules, typeof iterator.expand_year_days, typeof zone._ensureCoverage]).toEqual(["function", "function", "function"]);
  });

  for (const [owner, method] of [["RecurIterator", "check_contracting_rules"], ["RecurIterator", "expand_year_days"], ["Timezone", "_ensureCoverage"]] as const) {
    it(`an ical.js without ${method} expands no series, maps a single event, and says so`, () => {
      const proto = (ICAL as unknown as Record<string, { prototype: Record<string, unknown> }>)[owner]!.prototype;
      const kept = proto[method];
      try {
        delete proto[method];
        // ical.js calls its own methods; without one it would throw, so the
        // test keeps it on the instance's way while the counter sees none.
        Object.defineProperty(proto, method, { value: undefined, configurable: true, writable: true });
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

  const originals = () => {
    const iterator = ICAL.RecurIterator.prototype as unknown as Record<string, unknown>;
    const zone = ICAL.Timezone.prototype as unknown as Record<string, unknown>;
    return [iterator.check_contracting_rules, iterator.expand_year_days, zone._ensureCoverage];
  };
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
    ["interval", "caldav: a WEEKLY series was expanded only in part (time zone limit)"],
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
