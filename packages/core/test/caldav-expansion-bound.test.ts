import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import ICAL from "ical.js";
import { describe, expect, it } from "vitest";
import { CalDavPimTarget, EXPANSION_WORK_LIMIT, expandIcsEvents, RETURN_WORK, type ExpansionWork, type SeriesExpansionCut } from "../src/pim/CalDavPimTarget.ts";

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
  it("an impossible rule (daily on 30 February, hourly on 31 April) ends at the limit, and says so", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", fileURLToPath(new URL("./fixtures/caldav-impossible-rules.ts", import.meta.url))], {
      encoding: "utf8",
      timeout: 20_000,
    });
    expect(run.error).toBeUndefined();
    expect(run.status).toBe(0);
    const results = JSON.parse(run.stdout) as Array<{ rows: number; cuts: SeriesExpansionCut[]; work: ExpansionWork }>;
    expect(results).toHaveLength(2);
    for (const { rows, cuts, work } of results) {
      expect(rows).toBe(0);
      expect(work.tested).toBeGreaterThan(EXPANSION_WORK_LIMIT / 2);
      expect(work.tested + RETURN_WORK * work.returned).toBeLessThanOrEqual(EXPANSION_WORK_LIMIT + RETURN_WORK + 1);
      expect(cuts).toEqual([{ limit: "work", freq: expect.any(String) }]);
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
    expect([EXPANSION_WORK_LIMIT, RETURN_WORK]).toEqual([50_000, 40]);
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

  it("an ical.js without the hook expands nothing, and says so", () => {
    const proto = ICAL.RecurIterator.prototype as unknown as { check_contracting_rules?: unknown };
    const kept = proto.check_contracting_rules;
    try {
      delete proto.check_contracting_rules;
      const { rows, cuts } = expand(one("20261201T090000Z", "FREQ=DAILY;COUNT=30"));
      expect(rows).toEqual([]);
      expect(cuts).toEqual([{ limit: "no-hook", freq: "DAILY" }]);
    } finally {
      proto.check_contracting_rules = kept;
    }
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
});
