/**
 * The body of the CalDAV expansion measurement (`caldav-expansion-time.ts`):
 * the objects it expands and the runs it times. Nothing here imports from
 * Node, so the same bundle runs in Node (main thread and `worker_threads`)
 * and in a browser engine (main thread and a Web Worker), and every side
 * measures the same code.
 *
 * Three corpora:
 * - `forms()`: the shapes the reviews of `caldav-alte-serien` (rounds 2 and 3)
 *   aimed at the work budget — old series, minutely and secondly rules, a
 *   jump over thousands of exceptions, zones from the year 1. They decide the
 *   deadline: the slowest object under the budget.
 * - `randomObjects(seed, n)`: random rules, zones, ages and exceptions in the
 *   app's window (60 days back, 400 ahead).
 * - `ordinaryCalendar(n, seed)`: a calendar as a server lists it — mostly
 *   single events, some weekly and daily series with a few exceptions. It
 *   decides what a worker costs on a full pull.
 */
import { expandIcsEvents } from "../../src/pim/CalDavPimTarget.js";
import type { PimEvent } from "../../src/pim/types.js";
import { inThreadExpander, workerExpander, type ExpansionWorker } from "../../src/pim/caldavExpansion.js";

const DAY = 86_400_000;
const MIN = 60_000;
/** A fixed "now", so every run expands the same instants. */
export const NOW = Date.parse("2026-12-20T08:00:00Z");
export const RANGE_START = NOW - 60 * DAY;
export const RANGE_END = NOW + 400 * DAY;

export interface ExpandJob {
  ics: string;
  href: string;
  rangeStartTs: number;
  rangeEndTs: number;
}
export interface ExpandAnswer {
  rows: PimEvent[];
  cut?: string;
  error?: string;
}

/** What a worker does with one job: expand it as the target does, report rows, a cut and an error. */
export function expandJob(job: ExpandJob): ExpandAnswer {
  let cut: string | undefined;
  try {
    const rows = expandIcsEvents(job.ics, "cal", job.href, '"e"', job.rangeStartTs, job.rangeEndTs, (c) => (cut ??= c.limit));
    return { rows, cut };
  } catch (error) {
    return { rows: [], cut, error: String((error as Error)?.message ?? error).slice(0, 80) };
  }
}

/**
 * The worker's side: one message is one job or a bundle of jobs; the answer keeps the order. With `asText` the
 * answers come back as one JSON string: a string crosses to the other thread as one block, where an object graph is
 * copied object by object.
 */
export function serveJobs(message: { id: number; jobs: ExpandJob[]; asText?: boolean }): { id: number; answers?: ExpandAnswer[]; text?: string } {
  const answers = message.jobs.map(expandJob);
  return message.asText ? { id: message.id, text: JSON.stringify(answers) } : { id: message.id, answers };
}

// ---- objects

const p2 = (n: number) => String(n).padStart(2, "0");
const p4 = (n: number) => String(n).padStart(4, "0");
const stamp = (d: Date) => `${p4(d.getUTCFullYear())}${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}T${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${p2(d.getUTCSeconds())}`;
const s15 = (d: Date) => d.toISOString().replace(/[-:]/g, "").slice(0, 15);

const B = "Europe/Berlin";
const BERLIN = [
  "BEGIN:VTIMEZONE", "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "END:VTIMEZONE",
];
const NEW_YORK = [
  "BEGIN:VTIMEZONE", "TZID:America/New_York",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "END:VTIMEZONE",
];
const ST_JOHNS = [
  "BEGIN:VTIMEZONE", "TZID:America/St_Johns",
  "BEGIN:STANDARD", "TZOFFSETFROM:-0230", "TZOFFSETTO:-0330", "DTSTART:20071104T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0330", "TZOFFSETTO:-0230", "DTSTART:20070311T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
  "END:VTIMEZONE",
];
const simpleZone = (id: string, offset: string) => ["BEGIN:VTIMEZONE", `TZID:${id}`, "BEGIN:STANDARD", `TZOFFSETFROM:${offset}`, `TZOFFSETTO:${offset}`, "DTSTART:19700101T000000", "END:STANDARD", "END:VTIMEZONE"];
const OLD = [
  "BEGIN:VTIMEZONE", "TZID:X/Old",
  "BEGIN:STANDARD", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "DTSTART:00011025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "END:STANDARD",
  "BEGIN:DAYLIGHT", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "DTSTART:00010329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "END:DAYLIGHT",
  "END:VTIMEZONE",
];
const ZONES: Record<string, string[]> = {
  "Europe/Berlin": BERLIN,
  "America/New_York": NEW_YORK,
  "America/St_Johns": ST_JOHNS,
  "Pacific/Kiritimati": simpleZone("Pacific/Kiritimati", "+1400"),
  "Etc/GMT+12": simpleZone("Etc/GMT+12", "-1200"),
};

const cal = (lines: string[], zones: string[] = []) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//perf//EN", ...zones, ...lines, "END:VCALENDAR", ""].join("\r\n");
const ev = (uid: string, lines: string[], more: string[] = []) => ["BEGIN:VEVENT", `UID:${uid}`, "SUMMARY:Series", `DTSTAMP:20261201T000000Z`, ...lines, "END:VEVENT", ...more];
/** n exceptions of a daily series from 2011, each built by `make(i, slotStamp)`. */
const excs = (n: number, make: (i: number, slot: string) => string[]) => {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push("BEGIN:VEVENT", "UID:x", `SUMMARY:E${i}`, ...make(i, s15(new Date(Date.UTC(2011, 0, 5 + i, 9)))), "END:VEVENT");
  return out;
};
const daily2011 = [`DTSTART;TZID=${B}:20110105T090000`, "DURATION:PT30M", "RRULE:FREQ=DAILY"];

export interface NamedObject { name: string; ics: string }

/** The aimed shapes of review rounds 2 and 3 of `caldav-alte-serien`, and a few more of the same kind. */
export function forms(): NamedObject[] {
  const list: Array<[string, string]> = [
    ["minutely 29.2. COUNT since 1900", cal(ev("x", ["DTSTART:19000301T000000Z", "DURATION:PT1M", "RRULE:FREQ=MINUTELY;BYMONTH=2;BYMONTHDAY=29;COUNT=100000000"]))],
    ["minutely COUNT Berlin since 1990", cal(ev("x", [`DTSTART;TZID=${B}:19900101T000000`, "DURATION:PT1M", "RRULE:FREQ=MINUTELY;COUNT=100000000"]), BERLIN)],
    ["secondly since 2025", cal(ev("x", ["DTSTART:20250101T000000Z", "DURATION:PT1S", "RRULE:FREQ=SECONDLY"]))],
    ["hourly Berlin since 2011", cal(ev("x", [`DTSTART;TZID=${B}:20110101T090000`, "DURATION:PT30M", "RRULE:FREQ=HOURLY"]), BERLIN)],
    ["daily Berlin since 2011", cal(ev("x", daily2011), BERLIN)],
    ["daily Berlin + RDATE since 2015", cal(ev("x", [`DTSTART;TZID=${B}:20150105T090000`, "DURATION:PT30M", "RRULE:FREQ=DAILY", `RDATE;TZID=${B}:20261215T103000`]), BERLIN)],
    ["monthly BYSETPOS since 1996", cal(ev("x", ["DTSTART:19960105T090000Z", "DURATION:PT30M", "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"]))],
    ["monthly BYSETPOS Berlin since 1970", cal(ev("x", [`DTSTART;TZID=${B}:19700105T090000`, "DURATION:PT30M", "RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1"]), BERLIN)],
    ["yearly 29.2. BYDAY since 1900", cal(ev("x", ["DTSTART:19000301T090000Z", "DURATION:PT30M", "RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO"]))],
    ["daily since year 0001", cal(ev("x", ["DTSTART:00010101T090000Z", "DURATION:PT30M", "RRULE:FREQ=DAILY"]))],
    ["daily since 1601 Berlin", cal(ev("x", [`DTSTART;TZID=${B}:16010101T090000`, "DURATION:PT30M", "RRULE:FREQ=DAILY"]), BERLIN)],
    ["5000 exceptions UTC", cal(ev("x", ["DTSTART:20110105T090000Z", "DURATION:PT30M", "RRULE:FREQ=DAILY"], excs(5000, (_i, s) => [`RECURRENCE-ID:${s}Z`, `DTSTART:${s.slice(0, 9)}100000Z`, "DURATION:PT1H"])))],
    ["5000 exceptions Berlin", cal(ev("x", daily2011, excs(5000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=${B}:${s.slice(0, 9)}100000`, "DURATION:PT1H"])), BERLIN)],
    ["5000 EXDATE", cal(ev("x", ["DTSTART:20110105T090000Z", "DURATION:PT30M", "RRULE:FREQ=DAILY", ...Array.from({ length: 5000 }, (_, i) => `EXDATE:${s15(new Date(Date.UTC(2011, 0, 5 + i, 9)))}Z`)]))],
    ["10000 exceptions Berlin, DTEND", cal(ev("x", daily2011, excs(10000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=${B}:${s.slice(0, 9)}100000`, `DTEND;TZID=${B}:${s.slice(0, 9)}110000`])), BERLIN)],
    ["10000 exceptions moved to 9999", cal(ev("x", daily2011, excs(10000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=${B}:9999${s.slice(4, 9)}100000`, "DURATION:PT1H"])), BERLIN)],
    ["10000 exceptions, slots of 3500+", cal(ev("x", daily2011, excs(10000, (i, s) => [`RECURRENCE-ID;TZID=${B}:${String(3500 + (i % 6000)).padStart(4, "0")}0105T090000`, `DTSTART;TZID=${B}:${s}`, "DURATION:PT1H"])), BERLIN)],
    ["10000 exceptions in a zone from the year 1", cal(ev("x", daily2011, excs(10000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=X/Old:${s.slice(0, 9)}100000`, "DURATION:P99999D"])), [...BERLIN, ...OLD])],
    ["10000 exceptions, huge DURATION", cal(ev("x", daily2011, excs(10000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=${B}:${s.slice(0, 9)}100000`, "DURATION:P99999999W"])), BERLIN)],
    ["20000 exceptions UTC, slots 1 to 9999", cal(ev("x", ["DTSTART:20110105T090000Z", "DURATION:PT30M", "RRULE:FREQ=DAILY"], excs(20000, (i) => [`RECURRENCE-ID:${String(1 + (i % 9998)).padStart(4, "0")}0105T090000Z`, "DTSTART:20200101T090000Z", "DURATION:PT1H"])))],
    ["daily from 0001 Berlin, an exception of 9999", cal(ev("x", [`DTSTART;TZID=${B}:00010101T090000`, "DURATION:PT30M", "RRULE:FREQ=DAILY"], excs(1, () => [`RECURRENCE-ID;TZID=${B}:99990101T090000`, `DTSTART;TZID=${B}:99990101T100000`, "DURATION:PT1H"])), BERLIN)],
    ["minutely from 0001 UTC", cal(ev("x", ["DTSTART:00010101T000000Z", "DURATION:PT1M", "RRULE:FREQ=MINUTELY;INTERVAL=7"]))],
    ["weekly INTERVAL=3 from 1601 Berlin", cal(ev("x", [`DTSTART;TZID=${B}:16010101T090000`, "DURATION:PT30M", "RRULE:FREQ=WEEKLY;INTERVAL=3;WKST=SU"]), BERLIN)],
    ["3000 exceptions each spanning into the window", cal(ev("x", daily2011, excs(3000, (_i, s) => [`RECURRENCE-ID;TZID=${B}:${s}`, `DTSTART;TZID=${B}:${s}`, "DURATION:P6000D"])), BERLIN)],
    ["hourly St. John's since 2007", cal(ev("x", ["DTSTART;TZID=America/St_Johns:20070101T000000", "DURATION:PT15M", "RRULE:FREQ=HOURLY"]), ST_JOHNS)],
    ["minutely Kiritimati since 2020", cal(ev("x", ["DTSTART;TZID=Pacific/Kiritimati:20200101T000000", "DURATION:PT1M", "RRULE:FREQ=MINUTELY;INTERVAL=3"]), ZONES["Pacific/Kiritimati"])],
    ["daily Etc/GMT+12 since 1800", cal(ev("x", ["DTSTART;TZID=Etc/GMT+12:18000101T090000", "DURATION:PT1H", "RRULE:FREQ=DAILY;BYDAY=MO,WE,FR"]), ZONES["Etc/GMT+12"])],
  ];
  return list.map(([name, ics]) => ({ name, ics }));
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAYS = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];

/** Random series in the app's window: any frequency, age back to the year 1, any of the five zones, exceptions and EXDATEs. */
export function randomObjects(seed: number, n: number): NamedObject[] {
  const r = rng(seed * 7919 + 13);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const out: NamedObject[] = [];
  for (let k = 0; k < n; k++) {
    const freq = pick(["DAILY", "DAILY", "WEEKLY", "WEEKLY", "HOURLY", "MINUTELY", "MONTHLY", "YEARLY", "SECONDLY"]);
    const interval = freq === "MINUTELY" ? pick([1, 7, 15, 61, 1441]) : freq === "SECONDLY" ? pick([1, 60, 3601, 86400]) : freq === "HOURLY" ? pick([1, 2, 5, 25]) : pick([1, 1, 2, 3, 7]);
    const parts = [`FREQ=${freq}`, ...(interval > 1 ? [`INTERVAL=${interval}`] : [])];
    if ((freq === "WEEKLY" || freq === "DAILY") && r() < 0.5) parts.push(`BYDAY=${[...new Set([pick(DAYS), pick(DAYS), pick(DAYS)])].join(",")}`);
    if ((freq === "MONTHLY" || freq === "YEARLY") && r() < 0.6) parts.push(`BYDAY=${pick(["1MO", "-1FR", "2TU", "MO,TU,WE,TH,FR", "5FR"])}`);
    if (freq === "MONTHLY" && r() < 0.3 && parts.some((p) => p.startsWith("BYDAY"))) parts.push(`BYSETPOS=${pick(["1", "-1", "2"])}`);
    if (freq === "YEARLY" && r() < 0.2) parts.push("BYMONTH=2;BYMONTHDAY=29");
    if (r() < 0.1) parts.push(`COUNT=${pick([10, 1000, 100000000])}`);
    else if (r() < 0.15) parts.push(`UNTIL=${stamp(new Date(NOW + (r() * 800 - 400) * DAY))}Z`);
    const ageYears = pick([0.1, 1, 5, 15, 40, 120, 400, 2025]);
    const start = new Date(Math.max(Date.UTC(1, 0, 1), NOW - Math.round((ageYears * 365 * DAY * (0.5 + r())) / MIN) * MIN));
    const zoneName = r() < 0.25 ? undefined : pick(Object.keys(ZONES));
    const dt = zoneName ? `DTSTART;TZID=${zoneName}:${stamp(start)}` : `DTSTART:${stamp(start)}Z`;
    const extra: string[] = [];
    const nExc = r() < 0.3 ? Math.floor(r() * r() * 3000) : 0;
    for (let i = 0; i < nExc; i++) {
      const slot = new Date(start.getTime() + Math.floor(r() * 2000) * DAY);
      const rid = zoneName ? `RECURRENCE-ID;TZID=${zoneName}:${stamp(slot)}` : `RECURRENCE-ID:${stamp(slot)}Z`;
      extra.push("BEGIN:VEVENT", "UID:r", `SUMMARY:E${i}`, rid, `DTSTART:${stamp(new Date(slot.getTime() + 3_600_000))}Z`, "DURATION:PT45M", "END:VEVENT");
    }
    const exdates = r() < 0.2 ? Array.from({ length: Math.floor(r() * 500) }, () => `EXDATE:${stamp(new Date(start.getTime() + Math.floor(r() * 3000) * DAY))}Z`) : [];
    const lines = [dt, `DURATION:PT${pick([1, 15, 30, 60, 1440])}M`, `RRULE:${parts.join(";")}`, ...exdates];
    out.push({ name: `seed ${seed} #${k} ${parts.join(";").slice(0, 60)} from ${start.getUTCFullYear()}${zoneName ? " " + zoneName : ""}${nExc ? ` +${nExc} exc` : ""}`, ics: cal(ev("r", lines, extra), zoneName ? ZONES[zoneName] : []) });
  }
  return out;
}

/** A calendar as a server lists it: about 70 % single events, the rest weekly, daily and monthly series with a few exceptions. */
export function ordinaryCalendar(n: number, seed = 1): NamedObject[] {
  const r = rng(seed * 104729 + 7);
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(r() * a.length)]!;
  const out: NamedObject[] = [];
  for (let k = 0; k < n; k++) {
    const zoneName = pick(["Europe/Berlin", "Europe/Berlin", "Europe/Berlin", "America/New_York", undefined]);
    const zone = zoneName ? ZONES[zoneName]! : [];
    const at = (d: Date) => (zoneName ? `;TZID=${zoneName}:${stamp(d)}` : `:${stamp(d)}Z`);
    const w = r();
    const body = [
      "DESCRIPTION:Agenda\\n- item one\\n- item two\\nhttps://example.invalid/meeting",
      "LOCATION:Room 4",
      `ORGANIZER;CN=Someone:mailto:someone@example.invalid`,
      `ATTENDEE;CN=A;PARTSTAT=ACCEPTED:mailto:a@example.invalid`,
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "DESCRIPTION:Reminder", "END:VALARM",
    ];
    if (w < 0.7) {
      const start = new Date(NOW + Math.round(((r() * 900 - 450) * DAY) / (15 * MIN)) * 15 * MIN);
      const allDay = r() < 0.15;
      const lines = allDay
        ? [`DTSTART;VALUE=DATE:${stamp(start).slice(0, 8)}`, `DTEND;VALUE=DATE:${stamp(new Date(start.getTime() + DAY)).slice(0, 8)}`]
        : [`DTSTART${at(start)}`, `DTEND${at(new Date(start.getTime() + pick([30, 60, 90]) * MIN))}`];
      out.push({ name: `single #${k}`, ics: cal(["BEGIN:VEVENT", `UID:o${k}`, `SUMMARY:Event ${k}`, "DTSTAMP:20261201T000000Z", ...lines, ...body, "END:VEVENT"], allDay ? [] : zone) });
      continue;
    }
    const start = new Date(NOW - Math.round((r() * 6 * 365 * DAY) / (15 * MIN)) * 15 * MIN);
    const rule = w < 0.9 ? `FREQ=WEEKLY;BYDAY=${pick(DAYS)}` : w < 0.97 ? `FREQ=DAILY;UNTIL=${stamp(new Date(NOW + r() * 200 * DAY))}Z` : "FREQ=MONTHLY;BYDAY=1MO";
    const extra: string[] = [];
    const nExc = Math.floor(r() * 4);
    for (let i = 0; i < nExc; i++) {
      const slot = new Date(start.getTime() + 7 * DAY * Math.floor(r() * 300));
      extra.push("BEGIN:VEVENT", `UID:o${k}`, `SUMMARY:Event ${k} moved`, "DTSTAMP:20261201T000000Z", `RECURRENCE-ID${at(slot)}`, `DTSTART${at(new Date(slot.getTime() + 3_600_000))}`, `DTEND${at(new Date(slot.getTime() + 2 * 3_600_000))}`, "END:VEVENT");
    }
    out.push({
      name: `series #${k}`,
      ics: cal(["BEGIN:VEVENT", `UID:o${k}`, `SUMMARY:Series ${k}`, "DTSTAMP:20261201T000000Z", `DTSTART${at(start)}`, `DTEND${at(new Date(start.getTime() + 3_600_000))}`, `RRULE:${rule}`, ...body, "END:VEVENT", ...extra], zone),
    });
  }
  return out;
}

// ---- runs

export interface ObjectTime { name: string; ms: number; rows: number; cut?: string; error?: string; bytes: number }

/** Each object `repeat` times on this thread, the median: what one job costs a worker. */
export function timeObjects(objects: NamedObject[], repeat = 3): ObjectTime[] {
  return objects.map(({ name, ics }) => {
    const times: number[] = [];
    let last: ExpandAnswer = { rows: [] };
    for (let i = 0; i < repeat; i++) {
      const t0 = performance.now();
      last = expandJob({ ics, href: "/h", rangeStartTs: RANGE_START, rangeEndTs: RANGE_END });
      times.push(performance.now() - t0);
    }
    times.sort((a, b) => a - b);
    return { name, ms: times[Math.floor(times.length / 2)]!, rows: last.rows.length, cut: last.cut, error: last.error, bytes: ics.length };
  });
}

/** One side of a worker: send a message, get its answer. */
export interface WorkerLike {
  ask(message: { id: number; jobs: ExpandJob[]; asText?: boolean }): Promise<{ id: number; answers?: ExpandAnswer[]; text?: string }>;
}

export interface Throughput { mode: string; ms: number; rows: number }

const jobsOf = (objects: NamedObject[]): ExpandJob[] => objects.map((o, i) => ({ ics: o.ics, href: `/cal/${i}.ics`, rangeStartTs: RANGE_START, rangeEndTs: RANGE_END }));

/** A full pull on this thread: every object expanded one after the other, as `pullEvents` does today. */
export function pullInThread(objects: NamedObject[]): Throughput {
  const jobs = jobsOf(objects);
  let rows = 0;
  const t0 = performance.now();
  for (const job of jobs) rows += expandJob(job).rows.length;
  return { mode: "in thread", ms: performance.now() - t0, rows };
}

/** A full pull through a worker: `bundle` objects per message, one message in flight (a deadline per message); with `asText` the answers come as JSON text and are parsed here. */
export async function pullThroughWorker(objects: NamedObject[], worker: WorkerLike, bundle: number, asText = false): Promise<Throughput> {
  const jobs = jobsOf(objects);
  let rows = 0;
  let id = 0;
  const t0 = performance.now();
  for (let i = 0; i < jobs.length; i += bundle) {
    const answer = await worker.ask({ id: ++id, jobs: jobs.slice(i, i + bundle), asText });
    const answers: ExpandAnswer[] = answer.text !== undefined ? (JSON.parse(answer.text) as ExpandAnswer[]) : answer.answers!;
    for (const a of answers) rows += a.rows.length;
  }
  return { mode: `worker, ${bundle} per message${asText ? ", as text" : ""}`, ms: performance.now() - t0, rows };
}

/**
 * The copy alone: a full pull on this thread that also copies every bundle of
 * jobs and its answers with `structuredClone`, as a message does. Against
 * `pullInThread`, it says how much of a worker's extra cost is the copy and
 * how much the messages themselves.
 */
export function pullInThreadCopied(objects: NamedObject[], bundle: number): Throughput {
  const jobs = jobsOf(objects);
  let rows = 0;
  const t0 = performance.now();
  for (let i = 0; i < jobs.length; i += bundle) {
    const sent = structuredClone({ id: i, jobs: jobs.slice(i, i + bundle) });
    const answer = structuredClone(serveJobs(sent));
    for (const a of answer.answers ?? []) rows += a.rows.length;
  }
  return { mode: `in thread, copied as ${bundle} per message`, ms: performance.now() - t0, rows };
}

// ---- the expander as the shells run it

export { inThreadExpander, serveExpansionRequest, workerExpander } from "../../src/pim/caldavExpansion.js";

/**
 * Heavy but legitimate series: monthly rules with `BYSETPOS` from decades
 * ago, the slowest shape under the work budget (`forms()`: 0.5 s in V8).
 * Requirement 3 of the review: a calendar of these must not lose time to
 * deadlines on a full pull.
 */
export function heavyCalendar(n: number): NamedObject[] {
  const out: NamedObject[] = [];
  for (let k = 0; k < n; k++) {
    const year = 1960 + (k % 40);
    const pos = ["-1", "1", "2", "-2"][k % 4]!;
    const days = ["MO,TU,WE,TH,FR", "MO,WE,FR", "TU,TH", "SA,SU"][(k >> 2) % 4]!;
    out.push({
      name: `heavy #${k}`,
      ics: cal(ev(`h${k}`, [`DTSTART;TZID=${B}:${year}0105T090000`, "DURATION:PT30M", `RRULE:FREQ=MONTHLY;BYDAY=${days};BYSETPOS=${pos}`]), BERLIN),
    });
  }
  return out;
}

/** A full pull through an expander (`workerExpander` with the engine's worker, or this thread). */
export async function pullThroughExpander(objects: NamedObject[], spawn: (() => ExpansionWorker | null) | null): Promise<Throughput & { overdue: number }> {
  const expander = spawn ? workerExpander({ spawn }) : inThreadExpander;
  const jobs = objects.map((o, i) => ({ ics: o.ics, calendarId: "cal", href: `/cal/${i}.ics`, etag: `"${i}"`, rangeStartTs: RANGE_START, rangeEndTs: RANGE_END }));
  const t0 = performance.now();
  const results = await expander.expand(jobs);
  const ms = performance.now() - t0;
  let rows = 0;
  let overdue = 0;
  for (const r of results) {
    if ("rows" in r) rows += r.rows.length;
    else if ("overdue" in r) overdue++;
  }
  return { mode: spawn ? "workerExpander" : "in thread", ms, rows, overdue };
}

/** A full pull through an expander already made: a second pull through the same one finds its worker started. */
export async function pullWith(objects: NamedObject[], expander: { expand: typeof inThreadExpander.expand }): Promise<{ ms: number; rows: number }> {
  const jobs = objects.map((o, i) => ({ ics: o.ics, calendarId: "cal", href: `/cal/${i}.ics`, etag: `"${i}"`, rangeStartTs: RANGE_START, rangeEndTs: RANGE_END }));
  const t0 = performance.now();
  const results = await expander.expand(jobs);
  const ms = performance.now() - t0;
  return { ms, rows: results.reduce((n, r) => n + ("rows" in r ? r.rows.length : 0), 0) };
}

/** From `new Worker` to its `{ ready: true }`: the worker's start alone (ical.js loaded and evaluated). */
export async function workerStartMs(spawn: () => ExpansionWorker | null): Promise<number> {
  const t0 = performance.now();
  const worker = spawn();
  if (!worker) return NaN;
  await new Promise<void>((resolve) => (worker.onmessage = () => resolve()));
  const ms = performance.now() - t0;
  worker.terminate();
  return ms;
}

export { workerExpander as makeWorkerExpander };
