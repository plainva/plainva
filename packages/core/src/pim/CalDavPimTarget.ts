import { withoutParseExcerpt } from "../parseErrorText.js";
import { parseDavListing } from "../sync/xmlListing.js";
import { pimRequestError, PimRequestError } from "./requestError.js";
import { splitAtWordTags, tagAttributeWords, wordTagContent } from "./davTagScan.js";
import { trimEndChars } from "../textScan.js";
import ICAL from "ical.js";
import { recurrenceToRRule } from "./recurrence.js";
import { NOT_SHOWN_YET_MS, newPimCreateUid } from "./createUid.js";
import type { FetchFn, WebDavCredentials } from "../sync/WebDavSyncTarget.js";
import type { ConfirmedAccess } from "./confirmedAccess.js";
import type {
  IPimTarget,
  PimAttendee,
  PimAttendeeStatus,
  PimBlockRef,
  PimCalendar,
  PimEvent,
  PimEventCreate,
  PimEventDraft,
  PimEventLinks,
  PimEventRef,
  PimTask,
  PimTaskCreate,
  PimTaskDraft,
  PimTaskList,
  PimTaskRef,
  PimWriteResult,
  PullEventsResult,
  PullEventsDeltaResult,
  PullTasksResult,
  PullOptions,
} from "./types.js";
import { PimConflictError, PimNotShownYetError } from "./types.js";
import { inThreadExpander, type CalDavExpander, type CalDavExpandJob } from "./caldavExpansion.js";
import { htmlToMarkdown } from "./htmlToMarkdown.js";
import { normalizeTitle } from "./seriesTitle.js";
import { sortedMinutes } from "./eventFields.js";
import { decodeBlockRefs, encodeBlockRefs } from "./blockLinks.js";
import { eventSubstanceOf, sameEventSubstance, type PimEventSubstance } from "./eventSubstance.js";
import { deviceZone } from "./deviceZone.js";
import { parseRetryAfterMs } from "../sync/httpRetry.js";
import type { EventLookupResult, EventObjectRead, ReadEventObjectsResult } from "./types.js";
import { WALL_CLOCK_SPREAD_MS } from "./wallClockSpread.js";

/**
 * CalDAV read adapter (stage 2): RFC 4791 on top of the WebDAV conventions the
 * file sync already established (Basic auth app passwords, fast-xml-parser
 * with strict validation, namespace-stripped multistatus). Discovery follows
 * the standard chain — current-user-principal → calendar-home-set → the home's
 * calendar collections — and falls back to treating the configured URL as a
 * calendar collection directly. Recurring VEVENTs are expanded CLIENT-side via
 * ical.js (Thunderbird's calendar core) within the requested window; the
 * master is emitted once with its RRULE text for the recurrence badge.
 */

/**
 * A series begun long ago (caldav-alte-serien, review of 20.12.): the
 * expansion steps from DTSTART, and every step before the window costs as
 * much as one in it. Under the old limit of 500 steps a daily series begun
 * more than about 500 days before the window had no occurrence left in the
 * calendar at all; under the work budget (`EXPANSION_WORK_LIMIT`) it would
 * be cut about as early. So where it is certain, the expansion starts just
 * before the window instead (`jumpedStart`), and the budget is spent on the
 * occurrences a person reads.
 */
const DAY_MS = 24 * 3600_000;

/**
 * A time's wall clock read as UTC, in milliseconds: its fields only, no time
 * zone worked out (`jumpedStart`). NaN where the fields make no date.
 */
function wallClockMs(t: InstanceType<typeof ICAL.Time>): number {
  const at = new Date(0);
  at.setUTCFullYear(t.year, t.month - 1, t.day);
  at.setUTCHours(t.isDate ? 0 : t.hour, t.isDate ? 0 : t.minute, t.isDate ? 0 : t.second, 0);
  return at.getTime();
}

/**
 * Where an exception ends, as a wall clock (`wallClockMs`): its DTEND, or
 * its start plus its DURATION (a negative one as none), or a day for a date
 * without either. Undefined where that is no number. Nothing of it works a
 * zone out or steps a time, unlike `Event.endDate`.
 */
function exceptionEndWallMs(exception: InstanceType<typeof ICAL.Event>): number | undefined {
  const component = exception.component;
  const end = component.getFirstPropertyValue("dtend") as InstanceType<typeof ICAL.Time> | null;
  const start = component.getFirstPropertyValue("dtstart") as InstanceType<typeof ICAL.Time> | null;
  let ms = Number.NaN;
  if (end && typeof end === "object") ms = wallClockMs(end);
  else if (start && typeof start === "object") {
    const duration = component.getFirstPropertyValue("duration") as InstanceType<typeof ICAL.Duration> | null;
    const seconds = duration && typeof duration === "object" ? duration.toSeconds() : start.isDate ? 86_400 : 0;
    ms = wallClockMs(start) + Math.max(0, seconds) * 1000;
  }
  return Number.isFinite(ms) ? ms : undefined;
}

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

/** Where an expansion starts (`jumpedStart`), and how many of the rule's occurrences lie before it. */
export interface JumpedStart {
  from: InstanceType<typeof ICAL.Time>;
  /** Occurrences of the rule between DTSTART and `from`, for a COUNT; 0 where `from` is DTSTART. */
  skipped: number;
}

/** ical.js's numbers of the weekdays (`Time.dayOfWeek`, Sunday 1). */
const WEEKDAY_NUMBERS: Record<string, number> = { SU: 1, MO: 2, TU: 3, WE: 4, TH: 5, FR: 6, SA: 7 };

/**
 * The weekdays of a WEEKLY rule with INTERVAL 1 whose only BY part is BYDAY
 * with plain, distinct weekdays (no "1MO"); null for every other rule.
 */
function weekdaysOnly(rule: InstanceType<typeof ICAL.Recur>): Set<number> | null {
  const parts = rule.parts as Record<string, unknown> | undefined;
  if (rule.freq !== "WEEKLY" || (rule.interval ?? 1) !== 1 || !parts) return null;
  const keys = Object.keys(parts);
  if (keys.length !== 1 || keys[0] !== "BYDAY" || !Array.isArray(parts.BYDAY)) return null;
  const days = new Set<number>();
  for (const day of parts.BYDAY as unknown[]) {
    const n = typeof day === "string" ? WEEKDAY_NUMBERS[day] : undefined;
    if (n === undefined || days.has(n)) return null;
    days.add(n);
  }
  return days.size > 0 ? days : null;
}

/**
 * Where the expansion of a series may start instead of its DTSTART: the last
 * start before the range that the rule reaches in whole periods, so every
 * occurrence from there on is the one stepping from DTSTART would reach.
 *
 * Only where that is certain, otherwise DTSTART itself:
 * - one RRULE, no RDATE, no EXRULE, no BYSETPOS;
 * - with a COUNT (it counts from DTSTART) only where the occurrences
 *   stepped over are a proven number (`skipped`), which the expansion then
 *   counts as taken: a rule without any BY part (one occurrence a period),
 *   or a weekly one with INTERVAL 1 whose only BY part is a list of plain
 *   weekdays (every seven days from DTSTART hold each weekday once; a
 *   DTSTART on a day the list does not name is the same weekday as the new
 *   start, so whatever ical.js makes of the one it makes of the other);
 * - DAILY, WEEKLY, HOURLY or MINUTELY, moved in whole days that are a whole
 *   number of the rule's periods (ical.js steps the wall clock of DTSTART, and
 *   whole days keep both its time of day and the rule's phase; a week rule
 *   moves in whole weeks, so its week and WKST phase stay);
 * - far enough before the range that the new first instance (ical.js emits
 *   its start as one even where BYDAY would not) and anything it would have
 *   emitted before ends before the range: the event's length and two days;
 * - not past an exception (RECURRENCE-ID) whose own dates reach the range:
 *   ical.js finds it at its original time, so that time must still be
 *   stepped over;
 * - the range and the exceptions compared by wall clocks only
 *   (`wallClockMs`, as ical.js's own `toUnixTime` reads the fields): ical.js
 *   keeps every UTC offset between -12:59 and +14:00 (`UtcOffset` wraps any
 *   other; a floating time takes the device's), less than the period the new
 *   start stays short of the target (a day at least) and the two days of
 *   slack at an exception, so a wall clock is as good as the real time here.
 *   No time zone is worked out, so the jump never spends the object's budget
 *   on a date the expansion itself would not need (review of 24.12., H1: an
 *   exception moved to the year 9999 made the zone's work alone cut a daily
 *   series to nothing);
 * - only for a DTSTART from 1753 on, and the new start moved in ical.js's
 *   own calendar (`Time.adjust`): up to 1752 ical.js counts a February 29
 *   by the Julian rule where a JavaScript date does not, and its count of a
 *   COUNT over those years is not the one proven here (review of 25.12.,
 *   H1: set from a JavaScript date, a series begun before March 1700
 *   started a day late, and EXDATE and RECURRENCE-ID missed);
 * - an exception whose values cannot be read (ical.js decodes a value when
 *   it is first asked for, and throws) gives no jump: the series is stepped
 *   from DTSTART as without it, never lost for a value the expansion might
 *   not reach (review of 25.12., H2);
 * - no exception with RANGE=THISANDFUTURE (review of 21.12., H1): ical.js
 *   moves and lengthens every later occurrence by it, so an occurrence whose
 *   slot lies before the target can reach the range.
 *
 * Runs inside the counted expansion (`expandInto`). Exported for its tests
 * only: the result of an expansion is the same with or without the jump,
 * only its cost is not.
 */
export function jumpedStart(
  master: InstanceType<typeof ICAL.Component>,
  event: InstanceType<typeof ICAL.Event>,
  start: InstanceType<typeof ICAL.Time>,
  rangeStartTs: number,
  durationMs: number
): JumpedStart {
  const stay: JumpedStart = { from: start, skipped: 0 };
  const rules = master.getAllProperties("rrule");
  if (rules.length !== 1 || master.getAllProperties("rdate").length > 0 || master.getAllProperties("exrule").length > 0) return stay;
  const rule = rules[0].getFirstValue() as InstanceType<typeof ICAL.Recur> | null;
  if (!rule || rule.parts?.BYSETPOS) return stay;
  const parts = Object.keys(rule.parts ?? {});
  const days = weekdaysOnly(rule);
  if (rule.count && parts.length > 0 && days === null) return stay;
  if ((event as unknown as { rangeExceptions?: unknown[] }).rangeExceptions?.length) return stay;
  const interval = rule.interval && rule.interval > 0 ? rule.interval : 1;
  // Occurrences of the rule in a day (a WEEKLY rule without BYDAY: one a week).
  const perDay = rule.freq === "DAILY" ? 1 : rule.freq === "WEEKLY" ? 1 / 7 : rule.freq === "HOURLY" ? 24 : rule.freq === "MINUTELY" ? 1440 : null;
  const periodDays =
    rule.freq === "DAILY" ? interval
    : rule.freq === "WEEKLY" ? 7 * interval
    : rule.freq === "HOURLY" ? interval / gcd(interval, 24)
    : rule.freq === "MINUTELY" ? interval / gcd(interval, 1440)
    : null;
  if (!periodDays || !perDay || !Number.isInteger(periodDays)) return stay;
  // The latest real time the new start may have.
  let target = rangeStartTs - Math.max(0, durationMs) - 2 * DAY_MS;
  if (!(start.year > 1752)) return stay;
  const startWall = wallClockMs(start);
  if (!Number.isFinite(startWall)) return stay;
  // Whole periods of whole days from DTSTART's wall clock to a real time,
  // one period short: the new start's real time lies before it whatever its
  // zone's offset.
  const periodsBefore = (ts: number) => Math.floor((ts - startWall) / DAY_MS / periodDays) - 1;
  // A series begun shortly before the range is stepped from DTSTART, and its
  // exceptions are not read.
  if (!(periodsBefore(target) > 0)) return stay;
  const exceptions = event.exceptions as unknown as Record<string, InstanceType<typeof ICAL.Event>>;
  try {
    for (const id of Object.keys(exceptions)) {
      const exception = exceptions[id];
      const end = exceptionEndWallMs(exception);
      const slot = exception.component.getFirstPropertyValue("recurrence-id") as InstanceType<typeof ICAL.Time> | null;
      const original = slot && typeof slot === "object" ? wallClockMs(slot) : Number.NaN;
      if (end === undefined || !Number.isFinite(original)) return stay;
      // May it reach the range (two days, more than any offset)? Then its
      // slot is still stepped over, two days before its wall clock.
      if (end > rangeStartTs - 2 * DAY_MS) target = Math.min(target, original - 2 * DAY_MS);
    }
  } catch (error) {
    if (error === WORK_SPENT) throw error;
    return stay;
  }
  const periods = periodsBefore(target);
  if (!(periods > 0)) return stay;
  // A COUNT that ends before the new start counts as all taken: every one of
  // its occurrences, and the exceptions of their slots, end before the range
  // (an exception reaching it holds the target before its own slot).
  const proven =
    days === null ? Math.round((periods * periodDays * perDay) / interval)
    : periods * days.size;
  const skipped = rule.count ? Math.min(rule.count, proven) : 0;
  // That many days on in ical.js's calendar: whole days keep the time of
  // day, and no zone is worked out (`adjust` is counted, about one unit a
  // thousand days).
  const moved = start.clone();
  moved.adjust(periods * periodDays, 0, 0, 0);
  return { from: moved, skipped };
}

/**
 * The work an expansion may do for one object (caldav-entfaltung-grenze,
 * review of 21.12.). It runs on the UI thread in both shells, once per object
 * and full pull and again before a delete.
 *
 * A count of occurrences does not bound that: ical.js searches inside one
 * `next()` until a candidate passes the rule's filters, and checks UNTIL and
 * COUNT only after that search. Measured 21.12. on the desktop: hourly on 29
 * February since 2000 tests 245 000 candidates (0.3 s), minutely on 29
 * February 2.1 million (1.7 s); an impossible rule finer than a month
 * (`FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30`) searches forever (stopped after
 * 30 s) - only MONTHLY and YEARLY give up. One such object, shared or sent as
 * an invitation, held the calendar's pull.
 *
 * So what ical.js does for one object is counted (`withMeteredIcal`): every
 * candidate any of its searches tests (`check_contracting_rules`, the
 * constructor's first search included) is one unit, every year a YEARLY
 * search steps `YEAR_WORK`, every day a rule steps between two candidates one,
 * every occurrence that comes back `RETURN_WORK` more, for mapping it costs
 * that much. The object's time zones count into the same budget, and each
 * expansion of one has a smaller cap of its own (`ZONE_WORK_LIMIT`). Over
 * either the object keeps the rows it found and is reported
 * (`SeriesExpansionCut`); a single event whose zone cannot be worked out is
 * skipped; the other objects of the calendar come as ever. The five methods
 * are wrapped on their prototypes for the length of one call and restored in
 * a `finally`; an ical.js without one of them expands no series rather than
 * without a bound (`Dependency_Updates.md` names the test to run at an
 * update). A task's LAST-MODIFIED is worked out the same way (`meteredTs`).
 *
 * The numbers, measured 21.12. on the desktop: about 1 microsecond per tested
 * candidate, 36 per returned occurrence in UTC and up to 120 with a TZID; a
 * daily series spends about 460 returns in the calendar's window (with
 * `jumpedStart` also one begun long ago), about 20 000 units, and the budget
 * pays for about 1 200, so an hourly series is cut some six weeks into the
 * window and says so (caldav-alte-serien; until the expansion runs beside
 * the UI thread, follow-up `caldav-entfaltung-worker`). They are typical
 * costs, not a bound on time: the review of
 * 21.12. measured 50 to 750 ms for one cut object (once 2.7 s), and there is
 * no limit per calendar yet.
 *
 * Not done by this (follow-up `caldav-entfaltung-nachzug`): a limit per
 * calendar or pull, and a cut loses the occurrence found last, because
 * ical.js moves on after taking it - which can be one in the range, and
 * for a rule whose step alone spends the budget the only one (review of
 * 21.12., F9: `DAILY;INTERVAL=1000000` from today shows none).
 */
export const EXPANSION_WORK_LIMIT = 50_000;
export const RETURN_WORK = 40;

/**
 * The work one expansion of a time zone may do (caldav-entfaltung-nachzug):
 * iterations of its DAYLIGHT and STANDARD rules, its RDATEs and the changes
 * it sorts, counted apart from the series, for an ordinary zone spends it on
 * every object. Outlook and Exchange write zones that begin in 1601, about
 * 1 750 units to the end of the range; 5 000 cover a zone from 1601 to beyond
 * the year 4000 and cost about 0.15 s on the desktop where a zone's rule
 * never ends. Per expansion, not per object (review of 21.12., F2): ical.js
 * works a zone out again from its first year for every year past what it
 * covers, so an object with times years apart pays it more than once; all of
 * them together stay inside the object's `EXPANSION_WORK_LIMIT`.
 */
export const ZONE_WORK_LIMIT = 5_000;
/** What one year of a YEARLY rule's search counts (`withMeteredIcal`). */
export const YEAR_WORK = 30;

/** Thrown out of ical.js's search loop when an expansion has spent its work. */
const WORK_SPENT = new Error("caldav: expansion work spent");

/** What one expansion did, for its tests: units of the rules' searches, occurrences returned, units of the time zones. */
export interface ExpansionWork {
  tested: number;
  returned: number;
  /** The most one expansion of a time zone spent (each has its own `ZONE_WORK_LIMIT`). */
  zone?: number;
  /** How often a time zone of the object was worked out (again). */
  zoneExpansions?: number;
}

/** An object the expansion did not finish, and why. No title, no uid. */
export interface SeriesExpansionCut {
  /**
   * "work": over `EXPANSION_WORK_LIMIT`; "zone": its time zone over
   * `ZONE_WORK_LIMIT`; "no-hook": ical.js offers no way to count, the series
   * is not expanded.
   */
  limit: "work" | "zone" | "no-hook";
  /** The rule's frequency, for the diagnostics line; "" for a single event. */
  freq: string;
  /** A task's time (`meteredTs`) rather than an event. */
  what?: "task";
}

/** Optional parts of a CalDAV target. */
export interface CalDavTargetOptions {
  /** A line for the diagnostics log (no title, no address, nothing private). */
  onDiagnostic?: (line: string) => void;
  /**
   * Who expands the objects of a pull (`caldavExpansion.ts`): the shells pass
   * the session's worker, everything else expands on its own thread.
   */
  expander?: CalDavExpander;
}

/** The series already said to be cut in this session (`CalDavPimTarget.cutAt`): address and limit, in memory only. */
const cutSaid = new Set<string>();

type Hookable = Record<string, unknown>;
type Method = (this: unknown, ...args: unknown[]) => unknown;

/** Set while `withMeteredIcal` runs: it does not nest (the expansion is synchronous). */
let metering = false;

/**
 * What `withMeteredIcal` reports to: `count` takes the units of one step and
 * says whether there is work left; `zoneExpands` is said when a time zone
 * begins to work out its changes again (ical.js does that from the zone's
 * first year whenever a time lies past what it covers).
 */
export interface IcalMeter {
  /** `inZone`: the units count against the current zone expansion's cap too. */
  count(units: number, inZone: boolean): boolean;
  zoneExpands(): void;
}

/** Days `increment_monthday` steps for one unit: a day costs about a quarter of a candidate (review of 21.12.: 0.27 microseconds). */
const DAYS_PER_UNIT = 4;
/** Days a `Time.adjust` steps month by month before it counts (about four years; review of 21.12., B1). */
const ADJUST_FREE_DAYS = 1_500;
/** Days `Time.adjust` steps for one unit: a month costs about 30 ns (review of 21.12.: 10^9 days in 0.8 to 1.4 s). */
const ADJUST_DAYS_PER_UNIT = 1_000;

/** The fields of an ical.js time `adjust` steps (`Time._time`, or a zone change). */
interface TimeFields {
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** One change of an ical.js `Timezone` (`changes`): a local time and the offsets around it, in seconds. */
interface ZoneChange extends TimeFields {
  year: number;
  month: number;
  utcOffset?: number;
  prevUtcOffset?: number;
}

/**
 * The most changes a zone may have close to one time (review of 21.12., H4):
 * `Timezone.utcOffset` walks from where its search lands to the change that
 * applies, change by change and uncounted, over those that lie within the
 * zone's offsets of the time. A real zone has one or two there, each later
 * expansion of it one more copy (ical.js appends them again); a zone that
 * changes every second had 4 900 and held every time of the object for
 * seconds.
 */
const ZONE_CHANGES_NEAR = 200;

/**
 * The most changes of `changes` (sorted by ical.js) within one span the
 * walk in `Timezone.utcOffset` can cover: twice the largest offset, and a
 * day. Linear; the changes were counted when the zone made them.
 */
function mostChangesNear(changes: ZoneChange[]): number {
  if (changes.length <= ZONE_CHANGES_NEAR) return changes.length;
  let offset = 0;
  for (const c of changes) offset = Math.max(offset, Math.abs(c.utcOffset ?? 0), Math.abs(c.prevUtcOffset ?? 0));
  const span = 2 * offset + 86_400;
  // Seconds on a calendar of 31-day months: in the order ical.js sorts, a
  // little longer than the real span across a month's end.
  const at = (c: ZoneChange) => ((c.year * 12 + c.month - 1) * 31 + c.day) * 86_400 + c.hour * 3_600 + c.minute * 60 + c.second;
  let most = 0;
  for (let from = 0, to = 0; to < changes.length; to++) {
    const end = at(changes[to]!);
    while (end - at(changes[from]!) > span) from++;
    if (to - from + 1 > most) most = to - from + 1;
  }
  return most;
}

/**
 * Runs `body` with every search ical.js does counted against `meter`, and
 * puts ical.js back as it was afterwards, also when the count throws.
 *
 * Counted on the prototypes, for the time of one call (follow-up of 21.12.,
 * caldav-entfaltung-nachzug part 1): the searches that once ran past a hook
 * per iterator instance are reached so, the one `RecurExpansion` starts in its
 * constructor (the first `next()` of each new iterator, the year loop of a
 * YEARLY rule's `init`) and those of a VTIMEZONE's rules, which ical.js runs
 * whenever a time of the object is turned into UTC, for a single event with a
 * TZID too. The call is synchronous and never nested, and nothing outside
 * ical.js is called back from inside it (a cut is reported after it).
 *
 * - `check_contracting_rules`: one per candidate a search tests (1 unit).
 * - `expand_year_days`: one per year a YEARLY search looks at; it costs about
 *   30 candidates (measured 21.12.: the year loop of `init` to the year 20 000
 *   in 0.54 s), so it counts `YEAR_WORK` in a rule and 1 in a time zone.
 * - `increment_monthday`: steps day by day, as often as asked, between two
 *   candidates - `INTERVAL` days for a DAILY rule, seven times that for a
 *   WEEKLY one, the carry of an HOURLY or finer rule. One unit per
 *   `DAYS_PER_UNIT` days past the first few, counted before it steps (review of 21.12., H1:
 *   `INTERVAL=100000000` ran for minutes between two candidates).
 * - `Time.adjust`: steps month by month through the days it is given (a
 *   DURATION, the carry of a time); past `ADJUST_FREE_DAYS` one unit per
 *   `ADJUST_DAYS_PER_UNIT` days, counted before it steps (review of 21.12.,
 *   B1: `DURATION:P99999999999D` ran for minutes).
 * - `Timezone._ensureCoverage`: marks what runs inside it as the time zone's
 *   work. Where it works the zone out again, that is a new expansion of the
 *   zone, counted against `ZONE_WORK_LIMIT` on its own, and ical.js first
 *   turns every RDATE of the zone into a change (one unit each, in the zone's
 *   cap) and then sorts every change it has so far, the ones of all earlier
 *   expansions again (one unit each, in the object's budget only), counted
 *   before (review of 21.12., H2).
 *
 * False, and `body` not run, where ical.js lacks one of the five. Exported
 * for its tests (what the wrapping costs an ordinary expansion).
 */
export function withMeteredIcal(meter: IcalMeter, body: () => void): boolean {
  const ical = ICAL as unknown as { RecurIterator?: { prototype: Hookable }; Timezone?: { prototype: Hookable }; Time?: { prototype: Hookable } };
  const iterator = ical.RecurIterator?.prototype;
  const zone = ical.Timezone?.prototype;
  const time = ical.Time?.prototype;
  const check = iterator?.check_contracting_rules;
  const years = iterator?.expand_year_days;
  const days = iterator?.increment_monthday;
  const cover = zone?._ensureCoverage;
  const adjust = time?.adjust;
  if (!iterator || !zone || !time || typeof check !== "function" || typeof years !== "function" || typeof days !== "function" || typeof cover !== "function" || typeof adjust !== "function") return false;
  if (metering) throw new Error("caldav: expansions do not nest");
  let inZone = false;
  const spend = (units: number, zoneToo = inZone) => {
    if (!meter.count(units, zoneToo)) throw WORK_SPENT;
  };
  metering = true;
  try {
    // Each wrapper is called for nearly every step ical.js takes, `adjust` most
    // of all: fixed arguments, no helper and no rest array on the way, and the
    // counting itself only past a large span (review of 21.12., H5: the
    // first version made every expansion 1.56 times as slow).
    iterator.check_contracting_rules = function (this: unknown) {
      if (!meter.count(1, inZone)) throw WORK_SPENT;
      return (check as Method).call(this);
    };
    iterator.expand_year_days = function (this: unknown, year: unknown) {
      if (!meter.count(inZone ? 1 : YEAR_WORK, inZone)) throw WORK_SPENT;
      return (years as Method).call(this, year);
    };
    iterator.increment_monthday = function (this: unknown, inc: number) {
      // A step of a few days is part of the candidate it leads to.
      if (!(inc < DAYS_PER_UNIT)) spend(Number.isFinite(inc) ? Math.floor(inc / DAYS_PER_UNIT) : EXPANSION_WORK_LIMIT + 1);
      return (days as Method).call(this, inc);
    };
    time.adjust = function (this: { _time?: TimeFields }, d: number, h: number, m: number, s: number, at?: TimeFields) {
      const t = at || this._time;
      // The days the month loop will step, signed as ical.js carries them.
      const span = t ? t.day + d + (t.hour + h) / 24 + (t.minute + m) / 1_440 + (t.second + s) / 86_400 : 0;
      if (!(span < ADJUST_FREE_DAYS && span > -ADJUST_FREE_DAYS)) spend(span === span ? Math.ceil(Math.abs(span) / ADJUST_DAYS_PER_UNIT) : EXPANSION_WORK_LIMIT + 1);
      return (adjust as Method).call(this, d, h, m, s, at);
    };
    zone._ensureCoverage = function (this: unknown, year: number) {
      const was = inZone;
      inZone = true;
      try {
        const self = this as { changes?: unknown; expandedUntilYear?: unknown; component?: { getAllSubcomponents?: () => Array<{ getAllProperties?: (name: string) => unknown[] }> } };
        const changes = Array.isArray(self.changes) ? self.changes.length : 0;
        const covered = changes > 0 && typeof self.expandedUntilYear === "number" && self.expandedUntilYear >= year;
        if (covered) return (cover as Method).call(this, year);
        if (!was) meter.zoneExpands();
        let rdates = 0;
        for (const part of self.component?.getAllSubcomponents?.() ?? []) rdates += part.getAllProperties?.("rdate")?.length ?? 0;
        // The zone's own RDATEs against its cap; the changes it sorts again,
        // which grow with every expansion, against the object's budget.
        spend(1 + rdates);
        if (changes > 0) spend(changes, false);
        const done = (cover as Method).call(this, year);
        // Every time turned into UTC later walks the changes near it without
        // a count (`Timezone.utcOffset`): a zone with many of them close
        // together is not worked out (review of 21.12., H4).
        if (Array.isArray(self.changes) && mostChangesNear(self.changes as ZoneChange[]) > ZONE_CHANGES_NEAR) spend(ZONE_WORK_LIMIT + 1);
        return done;
      } finally {
        inZone = was;
      }
    };
    body();
  } finally {
    iterator.check_contracting_rules = check;
    iterator.expand_year_days = years;
    iterator.increment_monthday = days;
    time.adjust = adjust;
    zone._ensureCoverage = cover;
    metering = false;
  }
  return true;
}

/**
 * How long a read gives an object Plainva has just written to show up (issue
 * 119): the pauses between the reads, about five and a half seconds in all.
 * iCloud accepts a new object and answers a GET for it with 404 for a moment
 * after; a server that shows its writes at once never waits.
 */
const READ_AFTER_WRITE_WAITS_MS = [250, 750, 1_500, 3_000] as const;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The addresses of objects this app created that the server did not show at
 * the create - no etag in its answer and the read-back still 404 (issue 119).
 * A target is built per write, so this lives beside the class: the edit that
 * follows a create meets a new target. Every operation on such an address
 * reads a 404 as "not shown yet" - with the read-back's patience - never as
 * "gone".
 *
 * It ends as soon as the object is shown at its address: a read that finds
 * it, a delete that removes it (in this class, for events and tasks alike) -
 * and after `JUST_CREATED_MS` at the latest. A sync that lists it does not
 * end it: a server may list an object before a read at its address finds it
 * (and an edit has to read it). From then on
 * a 404 means gone, as everywhere else: an event deleted elsewhere is deleted
 * here at once, a blocker deleted elsewhere is passed over.
 */
const justCreated = new Map<string, number>();
/** See `NOT_SHOWN_YET_MS`. */
const JUST_CREATED_MS = NOT_SHOWN_YET_MS;

function noteCreated(href: string, now: number): void {
  for (const [known, at] of justCreated) if (now - at > JUST_CREATED_MS) justCreated.delete(known);
  justCreated.set(href, now);
}

function createdMomentsAgo(href: string, now: number): boolean {
  const at = justCreated.get(href);
  return at !== undefined && now - at <= JUST_CREATED_MS;
}

/** The server showed the object: from here on a 404 at its address means gone. */
function shown(href: string): void {
  justCreated.delete(href);
}

const isMissing = (status: number): boolean => status === 404 || status === 410;

/** The UID inside a calendar object's text, or null where it cannot be read. */
function uidOfObject(text: string): string | null {
  try {
    const cal = new ICAL.Component(ICAL.parse(text));
    const comp = cal.getFirstSubcomponent("vevent") ?? cal.getFirstSubcomponent("vtodo");
    const uid = comp?.getFirstPropertyValue("uid");
    return uid ? String(uid) : null;
  } catch {
    return null;
  }
}

/**
 * Whether two calendar objects say the same (issue 119): what a later try
 * compares the object it meets with what its earlier tries sent. Strict: the
 * only lines left out are the stamps a server sets on every store (`DTSTAMP`,
 * `CREATED`, `LAST-MODIFIED`); every other line counts with its parameters and
 * values - `X-` extras too (another Plainva device keeps its blockers in
 * `X-PLAINVA-BLOCKS`), alarms with their content, each occurrence on its own.
 * `SEQUENCE:0` is the same as no `SEQUENCE`. Anything that cannot be read
 * counts as changed. A server that rewrites what it stores therefore makes
 * its own object look changed: the later try then creates anew, as before
 * this change (`docs/engineering/Calendar_Create_Tries.md`) - a duplicate,
 * never a loss.
 */
const SERVER_STAMPS = new Set(["dtstamp", "created", "last-modified"]);

function componentContent(comp: InstanceType<typeof ICAL.Component>): string {
  const props = comp
    .getAllProperties()
    .filter((p) => !SERVER_STAMPS.has(p.name) && !(p.name === "sequence" && Number(p.getFirstValue()) === 0))
    .map((p) => {
      const [name, params, type, ...values] = p.toJSON() as [string, Record<string, unknown>, string, ...unknown[]];
      const sortedParams = Object.keys(params).sort().map((key) => [key, params[key]]);
      return JSON.stringify([name, sortedParams, type, values]);
    })
    .sort();
  const inner = comp.getAllSubcomponents().map(componentContent).sort();
  return JSON.stringify([comp.name, props, inner]);
}

function contentOf(text: string): string | null {
  try {
    const cal = new ICAL.Component(ICAL.parse(text));
    const parts = [...cal.getAllSubcomponents("vevent"), ...cal.getAllSubcomponents("vtodo")].map(componentContent);
    return parts.length > 0 ? parts.sort().join("\n") : null;
  } catch {
    return null;
  }
}

function sameObjectContent(a: string, b: string): boolean {
  const left = contentOf(a);
  return left !== null && left === contentOf(b);
}

/** What a later try found at its address was not provably one of its own: it creates anew. */
const NOT_PROVABLY_OURS = Symbol("not provably ours");

const xmlText = (text: string): string => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The pause before a read that got a 401 is sent once more (`davRequest`). */
export const CALDAV_UNAUTHORIZED_RETRY_MS = 1000;

/**
 * Where a pull expands the objects it read: a wall-clock spread before the window. The cache clears the rows of a
 * read object by the instants it STORED (`replaceEventWindow`, `applyEventDelta`), which for an all-day or floating
 * time are the device zone's of the pull that wrote them; this pull reads them in the device zone of now. After the
 * device's zone moved east, an unchanged occurrence that reached into the window by the old reckoning ends before
 * it by the new one, so an expansion from the window's start alone cleared it and wrote nothing back (review
 * 2026-12-29, H2). Two device zones read one wall clock at most the spread apart (`WALL_CLOCK_SPREAD_MS`), so from
 * here every row the cache clears comes back. The server's `time-range` stays the window: which objects are read is
 * unchanged, only how far back their occurrences are written.
 */
function expansionStart(rangeStartTs: number): number {
  return rangeStartTs - WALL_CLOCK_SPREAD_MS;
}

export class CalDavPimTarget implements IPimTarget {
  readonly provider = "caldav" as const;
  private base: URL;
  /** The principal the server named during the last discovery (`confirmedAccess`). */
  private principal: string | undefined;
  /** Whether a `listCalendars` succeeded: only then is the access confirmed. */
  private discovered = false;
  /** See `IPimTarget.signInRefusedBefore`: a 401 is the answer at once. */
  private refusedBefore = false;

  constructor(
    private creds: WebDavCredentials,
    private fetchFn: FetchFn = (...args) => globalThis.fetch(...args),
    /** The pause between two reads of a just-written object (tests pass their own clock). */
    private wait: (ms: number) => Promise<void> = pause,
    private options: CalDavTargetOptions = {}
  ) {
    this.base = new URL(creds.url.endsWith("/") ? creds.url : creds.url + "/");
  }

  /**
   * A series not expanded to the end of its range, said in the diagnostics
   * log once per object and session (`cutSaid`), not at every pull. Neither
   * the address nor the title goes into the line.
   */
  private cutAt(href: string): (c: SeriesExpansionCut) => void {
    return (c) => {
      // An ical.js without the hook is one fact for the whole session.
      const key = c.limit === "no-hook" ? "\u0000no-hook" : `${href}\u0000${c.limit}\u0000${c.what ?? ""}`;
      if (cutSaid.has(key)) return;
      if (cutSaid.size >= 1_000) cutSaid.clear();
      cutSaid.add(key);
      const what = c.freq ? `a ${c.freq} series` : "an event";
      this.options.onDiagnostic?.(
        c.limit === "no-hook"
          ? "caldav: series are not expanded (this ical.js offers no way to bound the expansion)"
          : c.what === "task"
            ? `caldav: the time a task was changed was not read (${c.limit === "zone" ? "time zone" : "work"} limit)`
            : c.freq
            ? `caldav: ${what} was expanded only in part (${c.limit === "zone" ? "time zone" : "work"} limit)`
            : `caldav: ${what} was skipped (${c.limit === "zone" ? "time zone" : "work"} limit)`
      );
    };
  }

  private authHeader(): string {
    return "Basic " + btoa(`${this.creds.user}:${this.creds.pass}`);
  }

  private async davRequest(url: string, method: string, depth: string, body: string): Promise<string> {
    const send = () => this.fetchFn(url, {
      method,
      headers: {
        Authorization: this.authHeader(),
        Depth: depth,
        "Content-Type": "application/xml; charset=utf-8",
      },
      body,
    });
    let res = await send();
    // A 401 is read as a refused sign-in, and a refused sign-in parks the
    // account. Google and Graph only conclude that after asking a second time
    // with a renewed token; a basic-auth server has nothing to renew, so it is
    // asked a second time with the same credentials after a moment (finding
    // 2026-12-18: one 401 parked a CalDAV account). Reads only: a write is
    // never sent twice by this. An account refused before is not asked twice
    // (review H1): that second request is the one that counts towards a lock.
    if (res.status === 401 && !this.refusedBefore) {
      await this.wait(CALDAV_UNAUTHORIZED_RETRY_MS);
      res = await send();
    }
    if (res.status === 207) return await res.text();
    // The status and the server's wish for a pause go with the error (`CalDavRequestError`): the reread of objects
    // waits by them (`readUnzonedAgain`).
    throw Object.assign(new Error(`caldav ${method} ${res.status} for ${new URL(url).pathname}`), {
      status: res.status,
      retryAfterMs: parseRetryAfterMs(res.headers.get("Retry-After")),
    } satisfies Omit<CalDavRequestError, keyof Error>);
  }

  /** Resolves an href from a multistatus against the server origin. */
  private resolve(href: string): string {
    return new URL(href, this.base).toString();
  }

  // ---- discovery ----------------------------------------------------------

  /**
   * Calendar collections of the account. Chain: configured URL → principal →
   * calendar home → Depth:1 listing. Every step tolerates servers that answer
   * the richer question directly (a configured calendar URL short-circuits).
   */
  signInRefusedBefore(): void {
    this.refusedBefore = true;
  }

  confirmedAccess(): ConfirmedAccess | undefined {
    if (!this.discovered) return undefined;
    return { url: this.creds.url, user: this.creds.user, ...(this.principal ? { principal: this.principal } : {}) };
  }

  async listCalendars(): Promise<PimCalendar[]> {
    const home = await this.findCalendarHome();
    const xml = await this.davRequest(
      home,
      "PROPFIND",
      "1",
      `<?xml version="1.0" encoding="utf-8"?>
       <d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://apple.com/ns/ical/">
         <d:prop>
           <d:resourcetype/>
           <d:displayname/>
           <cs:calendar-color/>
           <c:supported-calendar-component-set/>
           <d:current-user-privilege-set/>
         </d:prop>
       </d:propfind>`
    );
    const entries = parseCalDavMultistatus(xml);
    this.discovered = true;
    const out: PimCalendar[] = [];
    for (const e of entries) {
      if (!e.href || !e.isCalendar) continue;
      const comps = e.components ?? [];
      // A collection that only stores VTODO is a reminder list, not a calendar.
      // Both flags travel; the WORKER decides which picker a collection reaches
      // (issue #34: an Apple "Reminders" list used to show up as a calendar).
      // A server that omits the component set means "everything" per RFC 4791.
      const hasEvents = comps.length === 0 || comps.includes("VEVENT");
      const hasTasks = comps.length === 0 || comps.includes("VTODO");
      if (!hasEvents && !hasTasks) continue;
      out.push({
        id: this.resolve(e.href),
        name: e.displayName || decodeURIComponent(trimEndChars(e.href, "/").split("/").pop() ?? e.href),
        color: e.color,
        supportsTasks: hasTasks,
        supportsEvents: hasEvents,
        readOnly: e.readOnly,
      });
    }
    return out;
  }

  private async findCalendarHome(): Promise<string> {
    // 1) Is the configured URL itself a calendar (or a home)? Ask minimally.
    try {
      const xml = await this.davRequest(
        this.base.toString(),
        "PROPFIND",
        "0",
        `<?xml version="1.0" encoding="utf-8"?>
         <d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
           <d:prop><d:resourcetype/><d:current-user-principal/><c:calendar-home-set/></d:prop>
         </d:propfind>`
      );
      const entries = parseCalDavMultistatus(xml);
      const self = entries[0];
      // Recorded before any early return: a server that answers the home or
      // the calendar directly still says whose it is.
      if (self?.principal) this.principal = this.resolve(self.principal);
      if (self?.calendarHomeSet) return this.resolve(self.calendarHomeSet);
      if (self?.isCalendar) return this.base.toString();
      if (self?.principal) {
        const principalUrl = this.resolve(self.principal);
        const homeXml = await this.davRequest(
          principalUrl,
          "PROPFIND",
          "0",
          `<?xml version="1.0" encoding="utf-8"?>
           <d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
             <d:prop><c:calendar-home-set/></d:prop>
           </d:propfind>`
        );
        const homeEntries = parseCalDavMultistatus(homeXml);
        if (homeEntries[0]?.calendarHomeSet) return this.resolve(homeEntries[0].calendarHomeSet);
      }
    } catch (e) {
      // A refused sign-in is the answer: asking the configured URL directly
      // would send the same password once more (review H1).
      // Read on the cut text, as the sign-in verdict reads it: a 401 inside a
      // parse excerpt is no answer of the server.
      if (/\b401\b/.test(withoutParseExcerpt(e instanceof Error ? e.message : String(e)))) throw e;
      /* fall through to using the configured URL directly */
    }
    return this.base.toString();
  }

  // ---- events -------------------------------------------------------------

  async pullEvents(calendarId: string, rangeStartTs: number, rangeEndTs: number, options?: PullOptions): Promise<PullEventsResult> {
    const xml = await this.davRequest(
      calendarId,
      "REPORT",
      "1",
      `<?xml version="1.0" encoding="utf-8"?>
       <c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
         <d:prop><d:getetag/><c:calendar-data/></d:prop>
         <c:filter>
           <c:comp-filter name="VCALENDAR">
             <c:comp-filter name="VEVENT">
               <c:time-range start="${caldavStamp(rangeStartTs)}" end="${caldavStamp(rangeEndTs)}"/>
             </c:comp-filter>
           </c:comp-filter>
         </c:filter>
       </c:calendar-query>`
    );
    const jobs: CalDavExpandJob[] = [];
    // Once for the pull (F1 of the first review): every row is read in the same zone.
    const zone = deviceZone();
    for (const e of parseCalDavMultistatus(xml)) {
      if (!e.href || !e.calendarData) continue;
      const job = this.jobOf(e.href, e.calendarData, e.etag, calendarId, expansionStart(rangeStartTs), rangeEndTs, zone);
      if (job) jobs.push(job);
    }
    const events: PimEvent[] = [];
    const keptHrefs: string[] = [];
    const results = await this.expander().expand(jobs, options?.signal);
    results.forEach((result, i) => {
      const job = jobs[i]!;
      if ("rows" in result) {
        for (const cut of result.cuts) this.cutAt(job.href)(cut);
        events.push(...result.rows);
        return;
      }
      // One object that cannot be read must not lose the calendar (permissive
      // consumption, like the frontmatter reader), nor its own rows: the
      // server still lists it, so what the cache holds of it stays.
      if ("error" in result) console.warn(`[CalDavPimTarget] skipping unparseable object ${job.href}:`, result.error);
      keptHrefs.push(job.href);
    });
    markSelfRsvps(events, this.selfEmail());
    return keptHrefs.length > 0 ? { events, keptHrefs } : { events };
  }

  /** One listed object as a job; an address that cannot be resolved is skipped, as an unreadable object always was. */
  private jobOf(rawHref: string, ics: string, etag: string | undefined, calendarId: string, rangeStartTs: number, rangeEndTs: number, zone: string): CalDavExpandJob | null {
    try {
      return { ics, calendarId, href: this.resolve(rawHref), etag, rangeStartTs, rangeEndTs, zone };
    } catch (err) {
      console.warn(`[CalDavPimTarget] skipping unparseable object ${rawHref}:`, err);
      return null;
    }
  }

  /** Who expands the objects of a pull: the one the shell passed, else this thread. */
  private expander(): CalDavExpander {
    return this.options.expander ?? inThreadExpander;
  }

  /**
   * Incremental pull over `sync-collection` (RFC 6578, C2/S18).
   *
   * Two things make this different from Graph's feed. The report is
   * COLLECTION-wide, not windowed, so every changed object is re-filtered
   * against the window by `expandIcsEvents` — a cursor must never widen what
   * the cache holds. And a removed object is reported by HREF with a 404
   * status; its UID cannot be read any more, so deletions travel as
   * `deletedHrefs` (one resource can hold a series plus its overrides, and all
   * of them go together).
   *
   * The seed is the same report with an EMPTY token, which is how RFC 6578
   * says to start. That costs one listing of etags, and it buys the important
   * property: a server without the extension fails HERE, gets no cursor, and
   * is therefore never asked for a delta again — instead of failing on every
   * delta cycle and parking a permanent error on a calendar that works.
   */
  async pullEventsDelta(
    calendarId: string,
    cursor: string | null,
    rangeStartTs: number,
    rangeEndTs: number,
    options?: PullOptions
  ): Promise<PullEventsDeltaResult> {
    const xml = await this.davRequest(
      calendarId,
      "REPORT",
      "1",
      `<?xml version="1.0" encoding="utf-8"?>
       <d:sync-collection xmlns:d="DAV:">
         <d:sync-token>${cursor ? escapeXmlText(cursor) : ""}</d:sync-token>
         <d:sync-level>1</d:sync-level>
         <d:prop><d:getetag/></d:prop>
       </d:sync-collection>`
    );
    const { changed, removed, token } = parseCalDavSyncCollection(xml);
    // A report without a token cannot be resumed; "" tells the caller to keep
    // refreshing fully rather than store something it cannot continue from.
    if (!token) return { events: [], deletedUids: [], nextCursor: "" };
    // The seed only wants the token — the full pull runs in the same cycle and
    // already has the window, so fetching these bodies would be wasted work.
    if (!cursor) return { events: [], deletedUids: [], nextCursor: token };

    const events: PimEvent[] = [];
    const zone = deviceZone();
    const replaced: string[] = [];
    for (const group of chunkList(changed, 50)) {
      const body =
        `<?xml version="1.0" encoding="utf-8"?>
         <c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
           <d:prop><d:getetag/><c:calendar-data/></d:prop>
           ` +
        group.map((h) => `<d:href>${escapeXmlText(h)}</d:href>`).join("\n           ") +
        `
         </c:calendar-multiget>`;
      const multi = await this.davRequest(calendarId, "REPORT", "1", body);
      const jobs: CalDavExpandJob[] = [];
      for (const e of parseCalDavMultistatus(multi)) {
        if (!e.href || !e.calendarData) continue;
        const job = this.jobOf(e.href, e.calendarData, e.etag, calendarId, expansionStart(rangeStartTs), rangeEndTs, zone);
        if (job) jobs.push(job);
      }
      const results = await this.expander().expand(jobs, options?.signal);
      results.forEach((result, i) => {
        const job = jobs[i]!;
        // An object that cannot be read now is left as the cache holds it
        // (nothing upserted, nothing removed); the cursor moves on.
        if ("error" in result) console.warn(`[CalDavPimTarget] skipping unparseable object ${job.href}:`, result.error);
        if (!("rows" in result)) return;
        // Read anew: its rows replace every row this resource gave before, also
        // when it has none left in the window (a series moved out of it).
        replaced.push(job.href);
        for (const cut of result.cuts) this.cutAt(job.href)(cut);
        // `expandIcsEvents` bounds the OCCURRENCES of a series, but leaves a
        // single event as it is — for `pullEvents` the server's `time-range`
        // already did that filtering. `sync-collection` has no filter at all,
        // so the window has to be applied here or a cursor would slowly pull
        // the whole calendar's history into a windowed cache. Only there: the
        // occurrences and the series MASTER row are kept as the expansion gives
        // them, as a full refresh keeps them (review 2026-12-28, F3). The master
        // carries the recurrence badge, its DTSTART may sit years in the past,
        // and the cache query keeps it out of the day grid anyway; one no row
        // points to any more is removed by `applyEventDelta`, as by a full refresh.
        for (const ev of result.rows) {
          const inWindow = ev.start.ts < rangeEndTs && ev.end.ts > expansionStart(rangeStartTs);
          if (inWindow || ev.recurrence || ev.seriesMaster) events.push(ev);
        }
      });
    }
    markSelfRsvps(events, this.selfEmail());
    return {
      events,
      deletedUids: [],
      deletedHrefs: removed.map((h) => this.resolve(h)),
      ...(replaced.length > 0 ? { replacedHrefs: replaced } : {}),
      nextCursor: token,
    };
  }

  /**
   * Reads named objects again, each expanded over its own range (`ReadEventObjectsResult`). `gone` holds only what
   * the server answered 404 or 410 for; an object it did not answer for is in neither list, and says nothing.
   */
  async readEventObjects(calendarId: string, wanted: readonly EventObjectRead[]): Promise<ReadEventObjectsResult> {
    const found: ReadEventObjectsResult["found"] = [];
    const gone: string[] = [];
    const zone = deviceZone();
    for (const group of chunkList([...wanted], 50)) {
      // The answer is matched by the href's spelling as a path (`hrefKey`): a server may write it otherwise than it
      // listed it (review 2026-12-30, F8). It is asked by its path, as the server lists it.
      const byKey = new Map(group.map((w) => [hrefKey(w.href, this.base), w]));
      const body =
        `<?xml version="1.0" encoding="utf-8"?>
         <c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
           <d:prop><d:getetag/><c:calendar-data/></d:prop>
           ` +
        group.map((w) => `<d:href>${escapeXmlText(hrefPath(w.href, this.base))}</d:href>`).join("\n           ") +
        `
         </c:calendar-multiget>`;
      const xml = await this.davRequest(calendarId, "REPORT", "1", body);
      const jobs: CalDavExpandJob[] = [];
      for (const e of parseCalDavMultistatus(xml)) {
        if (!e.href || !e.calendarData) continue;
        const w = byKey.get(hrefKey(e.href, this.base));
        const job = w && this.jobOf(w.href, e.calendarData, e.etag, calendarId, 0, 0, zone);
        if (job && w) jobs.push({ ...job, href: w.href, rangeStartTs: w.rangeStartTs, rangeEndTs: w.rangeEndTs });
      }
      // Expanded as a pull expands (`expander`); an object that cannot be read, or not in time, is in neither list.
      const results = await this.expander().expand(jobs);
      results.forEach((result, i) => {
        const job = jobs[i]!;
        if ("error" in result) console.warn(`[CalDavPimTarget] skipping unparseable object ${job.href}:`, result.error);
        if (!("rows" in result)) return;
        for (const cut of result.cuts) this.cutAt(job.href)(cut);
        markSelfRsvps(result.rows, this.selfEmail());
        found.push({ href: job.href, events: result.rows });
      });
      for (const href of multistatusGone(xml)) {
        const w = byKey.get(hrefKey(href, this.base));
        if (w) gone.push(w.href);
      }
    }
    return { found, gone };
  }

  /** The account email for self-RSVP detection (only if the user is an email). */
  private selfEmail(): string | undefined {
    return this.creds.user.includes("@") ? this.creds.user.toLowerCase() : undefined;
  }

  /** RSVP: set the own ATTENDEE's PARTSTAT and PUT back. RFC 6638
   * auto-scheduling servers then notify the organiser; others simply record it. */
  async respondToEvent(ref: PimEventRef, response: "accepted" | "declined" | "tentative"): Promise<{ etag?: string } | void> {
    if (!ref.href) return;
    const me = this.selfEmail();
    if (!me) return; // cannot identify the account attendee (user is not an email)
    const partstat = response === "accepted" ? "ACCEPTED" : response === "declined" ? "DECLINED" : "TENTATIVE";
    return this.readModifyPut(ref.href, ref.etag, "vevent", (comp) => {
      for (const p of comp.getAllProperties("attendee")) {
        if (mailtoEmail(p) === me) {
          p.setParameter("partstat", partstat);
          break;
        }
      }
      bumpRevision(comp);
    });
  }

  // ---- tasks --------------------------------------------------------------

  /**
   * CalDAV task lists ARE calendar collections that store VTODO — so a listing
   * the caller already holds answers this without a second PROPFIND (and
   * without a second chance to fail; see `IPimTarget.listTaskLists`).
   */
  async listTaskLists(collections?: PimCalendar[]): Promise<PimTaskList[]> {
    const calendars = collections ?? (await this.listCalendars());
    return calendars.filter((c) => c.supportsTasks).map((c) => ({ id: c.id, name: c.name }));
  }

  async pullTasks(listId: string): Promise<PullTasksResult> {
    const xml = await this.davRequest(
      listId,
      "REPORT",
      "1",
      `<?xml version="1.0" encoding="utf-8"?>
       <c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
         <d:prop><d:getetag/><c:calendar-data/></d:prop>
         <c:filter>
           <c:comp-filter name="VCALENDAR">
             <c:comp-filter name="VTODO"/>
           </c:comp-filter>
         </c:filter>
       </c:calendar-query>`
    );
    const entries = parseCalDavMultistatus(xml);
    const tasks: PimTask[] = [];
    for (const e of entries) {
      if (!e.href || !e.calendarData) continue;
      try {
        const jcal = ICAL.parse(e.calendarData);
        const comp = new ICAL.Component(jcal);
        // One calendar object is one task (RFC 5545 § 3.8.4.4): a recurring
        // VTODO keeps its exceptions as further VTODOs with the same UID and a
        // RECURRENCE-ID. The task is the master; without one, the first part.
        const parts = comp.getAllSubcomponents("vtodo");
        const master = parts.find((part) => !part.hasProperty("recurrence-id")) ?? parts[0];
        for (const vtodo of master ? [master] : []) {
          const uid = String(vtodo.getFirstPropertyValue("uid") ?? e.href);
          const due = vtodo.getFirstPropertyValue("due");
          const lastMod = vtodo.getFirstPropertyValue("last-modified");
          tasks.push({
            uid,
            listId,
            title: String(vtodo.getFirstPropertyValue("summary") ?? ""),
            notes: str(vtodo.getFirstPropertyValue("description")),
            due: due instanceof ICAL.Time ? icalDateString(due) : undefined,
            completed: vtodoCompleted(vtodo),
            etag: e.etag,
            updatedTs: lastMod instanceof ICAL.Time ? meteredTs(lastMod, this.cutAt(this.resolve(e.href))) : undefined,
            href: this.resolve(e.href),
          });
        }
      } catch (err) {
        console.warn(`[CalDavPimTarget] skipping unparseable todo ${e.href}:`, err);
      }
    }
    return { tasks };
  }

  // ---- write side (stage 3) ----------------------------------------------

  /** Raw authorized request (writes bypass the 207-only davRequest helper). */
  private async rawRequest(url: string, init: RequestInit & { headers?: Record<string, string> }): Promise<Response> {
    const res = await this.fetchFn(url, {
      ...init,
      headers: { Authorization: this.authHeader(), ...init.headers },
    });
    // A read that finds the object, or a delete that removes it, ends "just created".
    if (res.ok && (init.method === "GET" || init.method === "DELETE")) shown(url);
    return res;
  }

  async createEvent(calendarId: string, draft: PimEventCreate): Promise<PimWriteResult> {
    const build = (uid: string, d: PimEventDraft) => buildIcsObject(uid, "vevent", (vevent) => applyEventDraft(vevent, d));
    const placed = await this.createObject(calendarId, draft.createAs, "event", (uid) => build(uid, draft), (draft.createSent ?? []).map((d) => build(draft.createAs, d)));
    return { uid: placed.uid, href: placed.href, ...(placed.etag ? { etag: placed.etag } : {}) };
  }

  /**
   * PUTs a new object (issue 119) and hands back its uid, where it stands and,
   * where the server shows it, its etag. The rules of a later try are in
   * `docs/engineering/Calendar_Create_Tries.md`.
   *
   * A server that rewrites what it is sent names no etag in its answer (RFC
   * 4791 5.3.4), so the object is read back - with patience, as iCloud answers
   * 404 for a while after a create. Where it still answers 404, the calendar is
   * asked for the UID, only to find an address of the server's own (a hit
   * that carries the UID and lies in the calendar). An object the server
   * accepted is held from then on, shown or not: it is never sent again in the
   * same call (a "not there" right after an accepted send is never certain),
   * and never reported as refused. Not shown, its address is noted
   * (`justCreated`); the screen asks the provider later (`watchCreatedEvents`).
   *
   * Every send carries `If-None-Match: *`, so nothing that stands at the
   * address is ever written over blindly. A 412 on a first try is not this
   * create's object - an error, as on main. On a later try (`sentBefore`: what
   * its earlier tries sent, or set out to send) something stands at the
   * create's own address: read, and
   *  - it says what this try sends: held as it is;
   *  - it says what one of the earlier tries sent: this try's draft is written
   *    over it, with `If-Match` on the etag the read named;
   *  - anything else - changed elsewhere since, not readable yet, or changed
   *    between the read and the write: not provably this create's, so nothing
   *    is written there, and the create is made anew under a uid of its own,
   *    exactly as on main. Whatever happens after the create (a sync that
   *    takes the provider's state for the note's, a follower of the event)
   *    then meets an object that is the person's draft and nothing else.
   */
  private async createObject(
    collection: string,
    uid: string,
    what: "event" | "task",
    bodyFor: (uid: string) => string,
    sentBefore: string[],
  ): Promise<{ uid: string; href: string; etag?: string }> {
    const placed = await this.putNewObject(collection, uid, what, bodyFor(uid), sentBefore.length > 0 ? sentBefore : null);
    if (placed === NOT_PROVABLY_OURS) {
      const fresh = newPimCreateUid();
      const anew = await this.putNewObject(collection, fresh, what, bodyFor(fresh), null);
      if (anew === NOT_PROVABLY_OURS) throw new Error(`caldav create ${what}: refused`);
      if (!anew.etag && !anew.shown) noteCreated(anew.href, Date.now());
      return { uid: fresh, href: anew.href, ...(anew.etag ? { etag: anew.etag } : {}) };
    }
    if (!placed.etag && !placed.shown) noteCreated(placed.href, Date.now());
    return { uid, href: placed.href, ...(placed.etag ? { etag: placed.etag } : {}) };
  }

  private async putNewObject(
    collection: string,
    uid: string,
    what: "event" | "task",
    body: string,
    sentBefore: string[] | null,
  ): Promise<{ href: string; etag?: string; shown?: true } | typeof NOT_PROVABLY_OURS> {
    const href = this.resolve(joinCollection(collection, `${uid}.ics`));
    const res = await this.rawRequest(href, {
      method: "PUT",
      headers: { "Content-Type": "text/calendar; charset=utf-8", "If-None-Match": "*" },
      body,
    });
    if (res.status === 412) {
      if (!sentBefore) throw await pimRequestError(`caldav create ${what}`, res);
      return this.settleLaterTry(href, what, body, sentBefore);
    }
    if (!res.ok) throw await pimRequestError(`caldav create ${what}`, res);
    // A server that names the address it chose is read there.
    const location = res.headers.get("Location");
    const at = location ? this.resolve(location) : href;
    const said = res.headers.get("ETag");
    if (said && at === href) return { href, etag: said };
    let read: Response;
    try {
      read = await this.readAfterWrite(at);
    } catch {
      return { href: at };
    }
    if (read.ok) {
      const etag = read.headers.get("ETag");
      return { href: at, shown: true, ...(etag ? { etag } : {}) };
    }
    if (!isMissing(read.status) || at !== href) return { href: at };
    // A server may keep the object under an address of its own without
    // saying so: found by its UID in the calendar, it is held there.
    const elsewhere = await this.findUid(collection, uid, what).catch(() => null);
    return { href: elsewhere?.inCalendar ?? href };
  }

  /** A later try met an object at its own address (412): see `createObject`. */
  private async settleLaterTry(
    href: string,
    what: "event" | "task",
    body: string,
    sentBefore: string[],
  ): Promise<{ href: string; etag?: string; shown: true } | typeof NOT_PROVABLY_OURS> {
    // A read that fails is no answer: the create fails, as a send would.
    const read = await this.readAfterWrite(href);
    if (!read.ok) {
      if (isMissing(read.status)) return NOT_PROVABLY_OURS;
      throw await pimRequestError(`caldav create ${what}`, read);
    }
    const etag = read.headers.get("ETag") ?? undefined;
    const stands = await read.text();
    if (sameObjectContent(stands, body)) return { href, shown: true, ...(etag ? { etag } : {}) };
    if (!sentBefore.some((sent) => sameObjectContent(stands, sent))) return NOT_PROVABLY_OURS;
    // One of this create's own earlier versions: this try's draft goes over
    // it. Without an etag the write goes without a precondition, as an
    // ordinary change does (`readModifyPutObject`) - the read just showed the
    // object is this create's own.
    const put = await this.rawRequest(href, {
      method: "PUT",
      headers: { "Content-Type": "text/calendar; charset=utf-8", ...(etag ? { "If-Match": etag } : {}) },
      body,
    });
    // Changed between the read and the write: no longer provably ours.
    if (put.status === 412) return NOT_PROVABLY_OURS;
    if (!put.ok) throw await pimRequestError(`caldav create ${what}`, put);
    const written = await this.etagAfterWrite(href, put);
    return { href, shown: true, ...(written ? { etag: written } : {}) };
  }

  /**
   * The calendar asked for an object carrying `uid`, by a calendar-query on
   * its UID (RFC 4791 9.7.5). `held`: an object the calendar answers with
   * carries the UID in its own data, wherever its address points.
   * `inCalendar`: such an object's address where it lies in the calendar (not
   * the calendar itself) - the only kind of address written to.
   *
   * Without a hit the answer is "not there" (`held` false) where the
   * server showed what it holds: no entries, or entries whose data can all be
   * read - a server that ignores the filter lists everything, and ours is not
   * among it. It is no answer at all (thrown) where an entry comes without
   * data, its data cannot be read, or the server says it cut the list short.
   * A wrong "not there" is cheap (a later try of the same create writes the
   * same address); a wrong silence would keep a lost event for good.
   */
  private async findUid(collection: string, uid: string, what: "event" | "task"): Promise<{ held: boolean; inCalendar: string | null }> {
    const base = this.resolve(collection);
    let inCalendar: string | null = null;
    const objects = await this.objectsWithUid(collection, uid, what);
    for (const o of objects) {
      // Any object the calendar answers with that carries our UID: it is
      // there. Only one in the calendar is an address to write to.
      if (!inCalendar && o.href.startsWith(base)) inCalendar = o.href;
    }
    return { held: objects.length > 0, inCalendar };
  }

  /**
   * The objects a calendar answers a query by UID with that carry exactly that UID. An empty list is the calendar's
   * word that it holds none; an answer cut short, or one with an object that cannot be read while none carries the
   * UID, throws.
   */
  private async objectsWithUid(
    collection: string,
    uid: string,
    what: "event" | "task"
  ): Promise<Array<{ href: string; etag?: string; calendarData: string }>> {
    const base = this.resolve(collection);
    const xml = await this.davRequest(
      base,
      "REPORT",
      "1",
      `<?xml version="1.0" encoding="utf-8"?>
       <c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
         <d:prop><d:getetag/><c:calendar-data/></d:prop>
         <c:filter>
           <c:comp-filter name="VCALENDAR">
             <c:comp-filter name="${what === "task" ? "VTODO" : "VEVENT"}">
               <c:prop-filter name="UID"><c:text-match collation="i;octet">${xmlText(uid)}</c:text-match></c:prop-filter>
             </c:comp-filter>
           </c:comp-filter>
         </c:filter>
       </c:calendar-query>`,
    );
    if (/number-of-matches-within-limits/.test(xml)) throw new Error("caldav: the calendar cut its answer to a UID query short");
    // The calendar itself, where a server lists it, is no object.
    const objects = parseCalDavMultistatus(xml).filter((e) => !!e.href && this.resolve(e.href) !== base);
    let unreadable = false;
    const out: Array<{ href: string; etag?: string; calendarData: string }> = [];
    for (const e of objects) {
      const carried = e.calendarData ? uidOfObject(e.calendarData) : null;
      if (carried === null) {
        unreadable = true;
        continue;
      }
      if (carried !== uid) continue;
      out.push({ href: this.resolve(e.href!), ...(e.etag ? { etag: e.etag } : {}), calendarData: e.calendarData! });
    }
    if (out.length === 0 && unreadable) throw new Error("caldav: the calendar's answer to a UID query cannot be read");
    return out;
  }

  /**
   * Asks the calendar for each event by its UID (an occurrence: by its series' UID), wherever it lies now. Gone: no
   * object in the calendar carries the UID, or the series lists the occurrence as removed (EXDATE). An occurrence the
   * series no longer brings for another reason (a shortened rule), or one its expansion was cut before, says nothing.
   *
   * What the server answers is believed (F2 of the first review of anker-loeschurteil-ohne-beleg): a server that
   * ignores the filter and gives back a subset without the event, one that matches the UID as a substring and gives
   * only another object, a 207 that names only the calendar with 507 and no precondition, or one with only a
   * `responsedescription`, is taken as "no object carries the UID". In each the anchor has no row in the window, and
   * `main` drops it at once; this is no worse, only named as proof.
   */
  async lookUpEvents(calendarId: string, uids: readonly string[]): Promise<EventLookupResult> {
    const out: EventLookupResult = { found: [], gone: [] };
    const zone = deviceZone();
    for (const uid of uids) {
      const hash = uid.indexOf("#");
      const objectUid = hash < 0 ? uid : uid.slice(0, hash);
      const recurrenceId = hash < 0 ? undefined : uid.slice(hash + 1);
      const objects = await this.objectsWithUid(calendarId, objectUid, "event");
      if (objects.length === 0) {
        out.gone.push(uid);
        continue;
      }
      // A single event and a series' master come back whatever the range; an occurrence is looked for within a
      // year and a month of the start it was made for (its RECURRENCE-ID, read in any zone).
      const at = recurrenceId === undefined ? 0 : Date.parse(recurrenceId);
      if (!Number.isFinite(at)) continue;
      const [from, to] = recurrenceId === undefined ? [0, 1] : [at - LOOKUP_REACH_MS, at + LOOKUP_REACH_MS];
      let cut = false;
      let removed = false;
      let row: PimEvent | undefined;
      let master: PimEvent | undefined;
      // Expanded as a pull expands (`expander`): an object that cannot be read, or not in time, proves nothing.
      const jobs: CalDavExpandJob[] = objects.map((o) => ({ ics: o.calendarData, calendarId, href: o.href, etag: o.etag, rangeStartTs: from, rangeEndTs: to, zone }));
      const results = await this.expander().expand(jobs);
      for (const [i, result] of results.entries()) {
        if (!("rows" in result)) {
          cut = true;
          continue;
        }
        if (result.cuts.length > 0) cut = true;
        row = result.rows.find((e) => e.uid === uid);
        if (row) {
          master = recurrenceId === undefined ? undefined : result.rows.find((e) => e.uid === objectUid && e.recurrence);
          break;
        }
        if (recurrenceId !== undefined && excludesOccurrence(objects[i]!.calendarData, recurrenceId)) removed = true;
      }
      if (row) {
        const events = master ? [row, master] : [row];
        markSelfRsvps(events, this.selfEmail());
        out.found.push({ uid, events });
      } else if (removed && !cut) out.gone.push(uid);
    }
    return out;
  }



  /**
   * GET of an object Plainva has just created. A 404 is asked again after a
   * pause, a few times, before it counts: a server that shows its own writes
   * late (iCloud) must not turn a create into "written" that it does not hold.
   * Edits and deletes wait only for an object this app created a moment ago
   * (`justCreated`); for any other an event gone there is gone at once (a
   * blocker deleted elsewhere is passed over without waiting).
   */
  private async readAfterWrite(href: string): Promise<Response> {
    let res = await this.rawRequest(href, { method: "GET", headers: {} });
    for (const ms of READ_AFTER_WRITE_WAITS_MS) {
      if (res.status !== 404 && res.status !== 410) return res;
      await this.wait(ms);
      res = await this.rawRequest(href, { method: "GET", headers: {} });
    }
    return res;
  }

  async updateEvent(ref: PimEventRef, draft: PimEventDraft): Promise<{ etag?: string }> {
    const recurrenceId = instanceRecurrenceId(ref.uid);
    if (recurrenceId) {
      // "Only this event": write/refresh the RECURRENCE-ID override component
      // inside the series object; the master (and every other instance) stays.
      return this.readModifyPutObject(ref.href, ref.etag, (cal) => {
        const master = findComponent(cal, "vevent", null);
        if (!master) throw new Error("caldav object has no vevent");
        let override = findComponent(cal, "vevent", recurrenceId);
        if (!override) {
          override = new ICAL.Component("vevent");
          override.updatePropertyWithValue("uid", String(master.getFirstPropertyValue("uid") ?? ""));
          // The occurrence's original time, spelled as DTSTART is: with the
          // series' TZID, in UTC, floating or as a DATE (`writeOccurrenceTime`).
          writeOccurrenceTime(override, "recurrence-id", master, recurrenceId);
          override.updatePropertyWithValue("dtstamp", ICAL.Time.fromJSDate(new Date(), true));
          cal.addSubcomponent(override);
        }
        applyEventDraft(override, draft);
        bumpRevision(override);
      });
    }
    return this.readModifyPut(ref.href, ref.etag, "vevent", (comp) => applyEventDraft(comp, draft));
  }

  /**
   * The linkage lives on the series, never on a single occurrence: an
   * occurrence ref is answered on its master component. No SEQUENCE bump —
   * nothing an attendee would care about has changed.
   */
  async linkEvent(ref: PimEventRef, links: PimEventLinks): Promise<{ etag?: string }> {
    return this.readModifyPutObject(ref.href, ref.etag, (cal) => {
      const master = findComponent(cal, "vevent", null);
      if (!master) throw new Error("caldav object has no vevent");
      applyEventLinks(master, links);
    });
  }

  /**
   * Deletes an event, or one occurrence of a series.
   *
   * A refused guard (412) is not yet a conflict (issue 119, R2). The object is
   * read once more: gone means deleted; still the event the caller saw
   * (`ref.expect`, compared by `sameEventSubstance`) means the server only
   * spelled it anew - iCloud rewrites what it is sent - and the delete is
   * repeated once with the new etag. Anything else is a conflict that carries
   * the new etag, so the person can be asked and "delete anyway" is sent
   * against exactly the state they were told about.
   */
  async deleteEvent(ref: PimEventRef): Promise<{ etag?: string } | void> {
    const href = ref.href;
    if (!href) throw new Error("caldav delete needs the object href");
    const recurrenceId = instanceRecurrenceId(ref.uid);
    if (recurrenceId) {
      // "Only this event": EXDATE on the master + drop a matching override.
      // The series object itself survives - with a new etag, which every other
      // occurrence shares and which is therefore handed back.
      return this.readModifyPutObject(
        href,
        ref.etag,
        (cal) => {
          const master = findComponent(cal, "vevent", null);
          if (!master) throw new Error("caldav object has no vevent");
          writeOccurrenceTime(master, "exdate", master, recurrenceId);
          const override = findComponent(cal, "vevent", recurrenceId);
          if (override) cal.removeSubcomponent(override);
          bumpRevision(master);
        },
        { expect: ref.expect ? { substance: ref.expect, calendarId: ref.calendarId, uid: ref.uid } : undefined, goneIsDone: true },
      );
    }
    let guard = ref.etag;
    for (let attempt = 0; ; attempt++) {
      const res = await this.rawRequest(href, {
        method: "DELETE",
        headers: guard ? { "If-Match": guard } : {},
      });
      // Already gone = success (the file sync's not-found-on-delete lesson) -
      // except for an object this app just created: there a 404 is "not shown
      // yet", and the object is waited for and deleted then (issue 119).
      // Once shown, a later 404 is a deletion like any other.
      if (attempt === 0 && isMissing(res.status) && createdMomentsAgo(href, Date.now())) {
        guard = await this.shownAfterCreate(href, "event");
        continue;
      }
      if (res.ok || isMissing(res.status)) return;
      if (res.status !== 412) throw new Error(`caldav delete ${res.status}`);
      const current = await this.readObject(href);
      if (current.gone) return;
      const same = attempt === 0 && !!ref.expect && current.text !== undefined && (await this.isStill(current.text, href, current.etag, ref.calendarId, ref.uid, ref.expect));
      if (!same) throw new PimConflictError(undefined, current.etag);
      guard = current.etag;
    }
  }

  /**
   * Whether the server holds an event (issue 119): read at its address with
   * the read-back's patience, and where that answers 404, asked for its UID in
   * the calendar - a server may keep it under an address of its own.
   */
  async eventExists(ref: PimEventRef, opts: { afterDelete?: boolean } = {}): Promise<boolean> {
    const uid = ref.uid.split("#")[0]!;
    if (opts.afterDelete && ref.href) {
      // Deleted here: one read at the address, no patience and no UID query -
      // both would take a late listing for the event (issue 119, re-add).
      const res = await this.rawRequest(ref.href, { method: "GET" });
      if (res.ok) return true;
      if (isMissing(res.status)) return false;
      throw await pimRequestError("caldav read", res);
    }
    if (ref.href) {
      const res = await this.readAfterWrite(ref.href);
      if (res.ok) return true;
      if (!isMissing(res.status)) throw new PimRequestError(`caldav read ${res.status}`, res.status);
    }
    return (await this.findUid(ref.calendarId, uid, "event")).held;
  }

  async createTask(listId: string, draft: PimTaskCreate): Promise<PimWriteResult> {
    const build = (uid: string, d: PimTaskDraft) => buildIcsObject(uid, "vtodo", (vtodo) => applyTaskDraft(vtodo, d));
    const placed = await this.createObject(listId, draft.createAs, "task", (uid) => build(uid, draft), (draft.createSent ?? []).map((d) => build(draft.createAs, d)));
    return { uid: placed.uid, href: placed.href, ...(placed.etag ? { etag: placed.etag } : {}) };
  }

  async updateTask(ref: PimTaskRef, draft: PimTaskDraft): Promise<{ etag?: string }> {
    return this.readModifyPut(ref.href, ref.etag, "vtodo", (comp) => applyTaskDraft(comp, draft));
  }

  async deleteTask(ref: PimTaskRef): Promise<void> {
    if (!ref.href) throw new Error("caldav delete needs the object href");
    let guard = ref.etag;
    for (let attempt = 0; ; attempt++) {
      const res = await this.rawRequest(ref.href, {
        method: "DELETE",
        headers: guard ? { "If-Match": guard } : {},
      });
      // A task this app just created answers 404 while it is not shown yet (issue 119).
      // Once shown, a later 404 is a deletion like any other.
      if (attempt === 0 && isMissing(res.status) && createdMomentsAgo(ref.href, Date.now())) {
        guard = await this.shownAfterCreate(ref.href, "task");
        continue;
      }
      if (res.status === 412) throw new PimConflictError();
      if (!res.ok && !isMissing(res.status)) throw await pimRequestError("caldav delete task", res);
      return;
    }
  }

  /** The etag of an object this app just created, once the server shows it; `PimNotShownYetError` where it still does not. */
  private async shownAfterCreate(href: string, what: "event" | "task"): Promise<string | undefined> {
    const read = await this.readAfterWrite(href);
    if (isMissing(read.status)) throw new PimNotShownYetError(what, "delete");
    return read.ok ? (read.headers.get("ETag") ?? undefined) : undefined;
  }

  /**
   * GET–modify–PUT on the MASTER component: fetch the current object, mutate
   * ONLY the draft-carried properties (alarms, attendees and unknown
   * properties survive untouched), then PUT with If-Match.
   */
  private async readModifyPut(
    href: string | undefined,
    knownEtag: string | undefined,
    componentName: "vevent" | "vtodo",
    mutate: (comp: InstanceType<typeof ICAL.Component>) => void
  ): Promise<{ etag?: string }> {
    return this.readModifyPutObject(
      href,
      knownEtag,
      (cal) => {
        const target = findComponent(cal, componentName, null);
        if (!target) throw new Error(`caldav object has no ${componentName}`);
        mutate(target);
        bumpRevision(target);
      },
      { what: componentName === "vtodo" ? "task" : "event" },
    );
  }

  /**
   * Whole-object GET–modify–PUT (series overrides/EXDATEs need access beyond
   * the master). Both the etag pre-check (fetched vs. known) and a 412 raise
   * PimConflictError.
   */
  private async readModifyPutObject(
    href: string | undefined,
    knownEtag: string | undefined,
    mutate: (cal: InstanceType<typeof ICAL.Component>) => void,
    options: {
      /** Deleting an occurrence (R2): an object that moved but is still this event is written anyway, once. */
      expect?: { substance: PimEventSubstance; calendarId: string; uid: string };
      /** Deleting an occurrence: a series that is gone has nothing left to delete. */
      goneIsDone?: boolean;
      /** What the object is, for the "not shown yet" reason. */
      what?: "event" | "task";
    } = {}
  ): Promise<{ etag?: string }> {
    if (!href) throw new Error("caldav update needs the object href");
    const expect = options.expect;
    let known = knownEtag;
    for (let attempt = 0; ; attempt++) {
      // An object this app created a moment ago may not show yet (issue 119):
      // it is given the read-back's patience - also a delete of one of its
      // occurrences, which would otherwise take "not shown" for "done".
      const fresh = createdMomentsAgo(href, Date.now());
      const getRes = fresh ? await this.readAfterWrite(href) : await this.rawRequest(href, { method: "GET", headers: {} });
      // Still not shown, though this app just created it: not gone, not
      // refused - the provider has not caught up yet, and the person is told
      // exactly that (`PimNotShownYetError`).
      if (fresh && isMissing(getRes.status)) throw new PimNotShownYetError(options.what ?? "event", options.goneIsDone ? "delete" : "change");
      if (options.goneIsDone && (getRes.status === 404 || getRes.status === 410)) return {};
      // With its status (K3): a blocker that is gone answers 404 here, and the
      // caller has to tell "gone" from "refused".
      if (!getRes.ok) throw new PimRequestError(`caldav read ${getRes.status} before update`, getRes.status);
      const currentEtag = getRes.headers.get("ETag") ?? undefined;
      const text = await getRes.text();
      // The guard the caller holds is behind. Only a write that may go ahead
      // over a moved object that is still the same event (`expect`) does -
      // with the etag just read, so a third writer is still caught by the PUT.
      if (known && currentEtag && known !== currentEtag) {
        if (!expect || !(await this.isStill(text, href, currentEtag, expect.calendarId, expect.uid, expect.substance))) {
          throw new PimConflictError(undefined, currentEtag);
        }
        known = currentEtag;
      }

      const jcal = ICAL.parse(text);
      const cal = new ICAL.Component(jcal);
      mutate(cal);

      const guard = known ?? currentEtag;
      const putRes = await this.rawRequest(href, {
        method: "PUT",
        headers: { "Content-Type": "text/calendar; charset=utf-8", ...(guard ? { "If-Match": guard } : {}) },
        body: cal.toString(),
      });
      if (putRes.status === 412) {
        // Moved between the read and the write: where the caller allows it,
        // read once more and judge the new state (one more PUT at most);
        // otherwise it is a conflict.
        if (expect && attempt === 0) {
          known = guard;
          continue;
        }
        throw new PimConflictError();
      }
      if (!putRes.ok) throw new Error(`caldav update ${putRes.status}`);
      return { etag: await this.etagAfterWrite(href, putRes) };
    }
  }

  /**
   * The etag an object has after Plainva wrote it (issue 119, R2).
   *
   * RFC 4791 section 5.3.4: a server that stores what it was sent may name its
   * etag in the answer; one that changed it on the way in must NOT. iCloud is
   * the second kind. Without the etag the views held the previous one - or
   * none - and the next delete or edit was refused as "changed elsewhere". So
   * where the answer is silent, the object is read back. A read that fails
   * leaves the etag unknown, which the 412 handling of a delete copes with.
   */
  private async etagAfterWrite(href: string, res: Response): Promise<string | undefined> {
    const said = res.headers.get("ETag");
    if (said) return said;
    try {
      return (await this.readObject(href)).etag;
    } catch {
      return undefined;
    }
  }

  /** One object as the server holds it now: gone, or its etag and text. */
  private async readObject(href: string): Promise<{ gone: boolean; etag?: string; text?: string }> {
    const res = await this.rawRequest(href, { method: "GET", headers: {} });
    if (res.status === 404 || res.status === 410) return { gone: true };
    if (!res.ok) throw new PimRequestError(`caldav read ${res.status}`, res.status);
    return { gone: false, etag: res.headers.get("ETag") ?? undefined, text: await res.text() };
  }

  /**
   * Whether the object text still holds the event the caller saw. Read through
   * the same expansion a pull uses, so the comparison is between two things
   * spelled alike: the row the view holds and the row a pull would produce now.
   *
   * Through the expander, like a pull. An object it could not read or did
   * not expand in time is not "still the same": the write takes the conflict
   * path (`PimConflictError`; the views say "The event changed remotely —
   * view refreshed.", `pim.eventConflict`, and a delete asks whether to delete
   * anyway, `pim.eventChangedDeleteAnyway`). Nothing is written from the
   * expander's rows: the comparison is all it is asked for. Limit, named: an
   * event of an object found overdue cannot be changed over a moved ETag in
   * that session.
   */
  private async isStill(ics: string, href: string, etag: string | undefined, calendarId: string, uid: string, expected: PimEventSubstance): Promise<boolean> {
    let around: number;
    try {
      const key = instanceRecurrenceId(uid);
      // An occurrence is looked for around its original time - a moved one up
      // to a year either side. A series or a single event is emitted whatever
      // the window.
      around = key ? icalTimeFromKey(key).toJSDate().getTime() : 0;
    } catch {
      return false;
    }
    const year = 366 * 24 * 3600_000;
    const [result] = await this.expander().expand([{ ics, calendarId, href, etag, rangeStartTs: around - year, rangeEndTs: around + year }]);
    if (!result || !("rows" in result)) return false;
    for (const cut of result.cuts) this.cutAt(href)(cut);
    const now = result.rows.find((row) => row.uid === uid);
    return !!now && sameEventSubstance(expected, eventSubstanceOf(now));
  }
}

/**
 * The occurrences a new series has in a window, expanded exactly as a pull
 * expands it (issue 119): the object Plainva sends for the draft, read by
 * `expandIcsEvents`. The series' own row is left out, as the day query leaves
 * it out. For the screen until a sync lists the series - not a second
 * expansion that could disagree with the one after it.
 */
export function expandEventDraft(
  draft: PimEventDraft,
  ids: { uid: string; calendarId: string; href?: string; etag?: string },
  rangeStartTs: number,
  rangeEndTs: number,
): PimEvent[] {
  const ics = buildIcsObject(ids.uid, "vevent", (vevent) => applyEventDraft(vevent, draft));
  return expandIcsEvents(ics, ids.calendarId, ids.href ?? "", ids.etag, rangeStartTs, rangeEndTs).filter((row) => !!row.seriesMaster);
}

/** Instance key suffix of an expanded occurrence uid (`uid#<recurrenceId>`). */
function instanceRecurrenceId(uid: string): string | null {
  const idx = uid.indexOf("#");
  return idx > 0 ? uid.slice(idx + 1) : null;
}

/** ICAL.Time from the expansion's toString() key ("2026-08-08T09:00:00" or
 * "2026-08-08"). fromString's typings demand the optional property argument;
 * the runtime accepts one. */
function icalTimeFromKey(key: string): InstanceType<typeof ICAL.Time> {
  return (ICAL.Time.fromString as unknown as (v: string) => InstanceType<typeof ICAL.Time>)(key);
}

/**
 * The original time of one occurrence, spelled as its series' DTSTART is
 * (caldav-exdate-zone, 21.12.): with the series' TZID, in UTC, floating, or as
 * a DATE. The expansion's key ("2026-08-08T09:00:00") drops the zone of a
 * zoned series; an EXDATE or RECURRENCE-ID written from it alone is floating,
 * which RFC 5545 does not let stand beside a zoned DTSTART, and which ical.js -
 * and with it every later read in Plainva - never matches to the occurrence.
 */
function writeOccurrenceTime(
  comp: InstanceType<typeof ICAL.Component>,
  name: "exdate" | "recurrence-id",
  master: InstanceType<typeof ICAL.Component>,
  key: string,
): void {
  const time = icalTimeFromKey(key);
  const startProp = master.getFirstProperty("dtstart");
  const start = startProp?.getFirstValue() as InstanceType<typeof ICAL.Time> | undefined;
  const tzid = startProp?.getParameter("tzid");
  // The key of a UTC series ends in "Z" and of a DATE series is a date: both
  // read back as they were. Only the TZID is lost from the key, and is named
  // again here. Written once per new override, or once per deleted date.
  const prop = new ICAL.Property(name);
  prop.setValue(time);
  if (start && !start.isDate && !time.isDate && time.zone !== ICAL.Timezone.utcTimezone && typeof tzid === "string" && tzid) prop.setParameter("tzid", tzid);
  comp.addProperty(prop);
}

/** RECURRENCE-ID of a component as the expansion's toString() key; a broken
 * foreign value must not blow up the lookup. */
function recurrenceIdString(comp: InstanceType<typeof ICAL.Component>): string {
  try {
    return String(comp.getFirstPropertyValue("recurrence-id") ?? "");
  } catch {
    return "";
  }
}

/** Component lookup: `recurrenceId === null` finds the master (no
 * RECURRENCE-ID; falls back to the first component), a string finds the
 * matching override — matching on the expansion's toString() convention. */
function findComponent(
  cal: InstanceType<typeof ICAL.Component>,
  name: "vevent" | "vtodo",
  recurrenceId: string | null
): InstanceType<typeof ICAL.Component> | null {
  const comps = cal.getAllSubcomponents(name);
  if (recurrenceId === null) {
    return comps.find((c) => recurrenceIdString(c) === "") ?? comps[0] ?? null;
  }
  return comps.find((c) => recurrenceIdString(c) === recurrenceId) ?? null;
}

// ---- write helpers --------------------------------------------------------


/** Object path inside a collection (collection ids/hrefs end with "/"). */
function joinCollection(collection: string, name: string): string {
  return (collection.endsWith("/") ? collection : collection + "/") + name;
}

/** Minimal VCALENDAR wrapper around one freshly built component. */
function buildIcsObject(uid: string, componentName: "vevent" | "vtodo", fill: (comp: InstanceType<typeof ICAL.Component>) => void): string {
  const cal = new ICAL.Component(["vcalendar", [], []]);
  cal.updatePropertyWithValue("prodid", "-//Plainva//Plainva//EN");
  cal.updatePropertyWithValue("version", "2.0");
  const comp = new ICAL.Component(componentName);
  comp.updatePropertyWithValue("uid", uid);
  comp.updatePropertyWithValue("dtstamp", ICAL.Time.fromJSDate(new Date(), true));
  fill(comp);
  cal.addSubcomponent(comp);
  return cal.toString();
}

/** Sets a DTSTART/DTEND/DUE property to either a civil date (all-day, keeps
 * VALUE=DATE) or a UTC datetime — stripping a stale TZID either way (a TZID
 * parameter next to a Z time or a date is invalid). */
function setTimeProperty(comp: InstanceType<typeof ICAL.Component>, name: string, t: { ts: number; date?: string }, allDay: boolean): void {
  const value = allDay && t.date ? ICAL.Time.fromDateString(t.date) : ICAL.Time.fromJSDate(new Date(t.ts), true);
  comp.updatePropertyWithValue(name, value);
  comp.getFirstProperty(name)?.removeParameter("tzid");
}

function applyEventDraft(vevent: InstanceType<typeof ICAL.Component>, draft: PimEventDraft): void {
  vevent.updatePropertyWithValue("summary", draft.title);
  setTimeProperty(vevent, "dtstart", draft.start, draft.allDay);
  // DURATION and DTEND are mutually exclusive — the draft always carries an
  // explicit end, so a master using DURATION switches representation.
  vevent.removeAllProperties("duration");
  setTimeProperty(vevent, "dtend", draft.end, draft.allDay);
  if (draft.location) vevent.updatePropertyWithValue("location", draft.location);
  else vevent.removeAllProperties("location");
  // Description follows the touched-guard: undefined leaves DESCRIPTION (and any
  // X-ALT-DESC) untouched; a value writes the Markdown source as the plain
  // DESCRIPTION plus an HTML alternative (X-ALT-DESC), so HTML-aware clients show
  // formatting while others read the readable Markdown.
  if (draft.description !== undefined) {
    vevent.removeAllProperties("x-alt-desc");
    if (draft.description) {
      vevent.updatePropertyWithValue("description", draft.description);
      if (draft.descriptionHtml) {
        const alt = vevent.addPropertyWithValue("x-alt-desc", draft.descriptionHtml);
        alt.setParameter("fmttype", "text/html");
      }
    } else {
      vevent.removeAllProperties("description");
    }
  }
  // Per-event colour (RFC 7986 COLOR). We store a CSS colour / hex; other
  // clients that expect a CSS3 name simply ignore an unknown value.
  if (draft.color) vevent.updatePropertyWithValue("color", draft.color);
  else vevent.removeAllProperties("color");
  // Invitees: a provided list REPLACES the ATTENDEE lines (undefined = leave
  // them, e.g. a drag reschedule). New invitees are marked NEEDS-ACTION; iMIP
  // scheduling stays with the mail client.
  if (draft.attendees !== undefined) {
    vevent.removeAllProperties("attendee");
    for (const email of draft.attendees) {
      const addr = email.trim();
      if (!addr) continue;
      const p = vevent.addPropertyWithValue("attendee", `mailto:${addr}`);
      p.setParameter("cn", addr);
      p.setParameter("role", "REQ-PARTICIPANT");
      p.setParameter("partstat", "NEEDS-ACTION");
      p.setParameter("rsvp", "TRUE");
    }
  }
  // Recurrence: undefined leaves the rule, null clears it, an object sets it —
  // so an existing series' rule CAN now be edited from the field dialog.
  if (draft.recurrence !== undefined) {
    if (draft.recurrence === null) vevent.removeAllProperties("rrule");
    else vevent.updatePropertyWithValue("rrule", ICAL.Recur.fromString(recurrenceToRRule(draft.recurrence)));
  }
  applyEventLinks(vevent, draft);
}

function applyEventLinks(vevent: InstanceType<typeof ICAL.Component>, links: PimEventLinks): void {
  // `undefined` leaves the link, `null` removes it (a detached blocker).
  if (links.blockOf) vevent.updatePropertyWithValue("x-plainva-block-of", links.blockOf);
  else if (links.blockOf === null) vevent.removeAllProperties("x-plainva-block-of");
  // The reverse half (K3): the event's own list of its blockers.
  if (links.blocks !== undefined) {
    if (links.blocks.length > 0) vevent.updatePropertyWithValue("x-plainva-blocks", icalBlocksValue(links.blocks));
    else vevent.removeAllProperties("x-plainva-blocks");
  }
}

/**
 * The blocker list as an iCalendar property value. Percent-encoded: the list
 * is JSON, full of commas, colons, quotes and — in a CalDAV href — slashes,
 * and an `X-` property has no declared value type, so neither ical.js nor a
 * server in between would know how to escape it. What is left is plain ASCII
 * that every line folder leaves alone.
 */
function icalBlocksValue(refs: PimBlockRef[]): string {
  return encodeURIComponent(encodeBlockRefs(refs));
}

type IcalComponent = InstanceType<typeof ICAL.Component>;

/**
 * Both halves of the blocker linkage of a component. An occurrence that has
 * its own override component (a single moved occurrence) does not repeat the
 * series' `X-` properties, so `fallback` — the master — answers for it:
 * the link belongs to the series.
 */
function icalLinks(component: IcalComponent, fallback?: IcalComponent): Pick<PimEvent, "blockOf" | "blocks"> {
  const read = (name: string): string | undefined => {
    const own = component.getFirstPropertyValue(name);
    if (typeof own === "string" && own) return own;
    const inherited = fallback?.getFirstPropertyValue(name);
    return typeof inherited === "string" && inherited ? inherited : undefined;
  };
  const stored = read("x-plainva-blocks");
  let blocks: PimBlockRef[] | undefined;
  if (stored) {
    try {
      blocks = decodeBlockRefs(decodeURIComponent(stored));
    } catch {
      blocks = undefined; // not ours, or mangled on the way: no blockers known
    }
  }
  return { blockOf: read("x-plainva-block-of"), blocks };
}

/**
 * Whether a VTODO is done (finding B2, 19.10.). `STATUS` says it where it is
 * present, and then it is the answer — a client that reopens a task sets
 * `NEEDS-ACTION` and may leave a stale `COMPLETED` stamp behind. Without
 * `STATUS`, RFC 5545 still has two ways to say it, and clients use them: a
 * `COMPLETED` date-time and `PERCENT-COMPLETE:100`. Both were read as "open",
 * so a task ticked off by such a client stayed open in Plainva for good.
 */
export function vtodoCompleted(vtodo: InstanceType<typeof ICAL.Component>): boolean {
  const status = vtodo.getFirstPropertyValue("status");
  if (status != null && String(status).trim() !== "") return String(status).trim().toUpperCase() === "COMPLETED";
  if (vtodo.getFirstProperty("completed")) return true;
  const percent = Number(vtodo.getFirstPropertyValue("percent-complete"));
  return Number.isFinite(percent) && percent >= 100;
}

function applyTaskDraft(vtodo: InstanceType<typeof ICAL.Component>, draft: PimTaskDraft): void {
  vtodo.updatePropertyWithValue("summary", draft.title);
  if (draft.due) setTimeProperty(vtodo, "due", { ts: 0, date: draft.due.slice(0, 10) }, true);
  else vtodo.removeAllProperties("due");
  // Notes left out of the draft are no instruction: the task sync never sends
  // them, and reading "absent" as "empty" erased the description of every
  // task it ticked. Only an empty string clears it.
  if (draft.notes) vtodo.updatePropertyWithValue("description", draft.notes);
  else if (draft.notes !== undefined) vtodo.removeAllProperties("description");
  if (draft.completed) {
    vtodo.updatePropertyWithValue("status", "COMPLETED");
    vtodo.updatePropertyWithValue("completed", ICAL.Time.fromJSDate(new Date(), true));
    vtodo.updatePropertyWithValue("percent-complete", 100);
  } else {
    vtodo.updatePropertyWithValue("status", "NEEDS-ACTION");
    vtodo.removeAllProperties("completed");
    vtodo.removeAllProperties("percent-complete");
  }
}

/** SEQUENCE bump + fresh LAST-MODIFIED/DTSTAMP on every rewrite (RFC 5545's
 * change-management contract; clients use it to detect updates). */
function bumpRevision(comp: InstanceType<typeof ICAL.Component>): void {
  const seq = Number(comp.getFirstPropertyValue("sequence") ?? 0);
  comp.updatePropertyWithValue("sequence", Number.isFinite(seq) ? seq + 1 : 1);
  const now = ICAL.Time.fromJSDate(new Date(), true);
  comp.updatePropertyWithValue("last-modified", now);
  comp.updatePropertyWithValue("dtstamp", now);
}

// ---- ics → PimEvent -------------------------------------------------------

/**
 * Expands the VEVENTs of one ics object into window instances. Non-recurring
 * events map 1:1. Recurring events emit their master (recurrence badge) plus
 * every occurrence inside [rangeStartTs, rangeEndTs) — RECURRENCE-ID overrides
 * are honored by ical.js' RecurExpansion.
 */
export function expandIcsEvents(
  ics: string,
  calendarId: string,
  href: string,
  etag: string | undefined,
  rangeStartTs: number,
  rangeEndTs: number,
  /** Told when a series could not be expanded to the end of the range (`SeriesExpansionCut`). */
  onCut?: (cut: SeriesExpansionCut) => void,
  /** Filled with the work the expansion did (for its tests). */
  work: ExpansionWork = { tested: 0, returned: 0 },
  /** The device zone the pull reads floating times in, worked out once by the caller; else once here. */
  zone?: string
): PimEvent[] {
  // Synchronous to the end, so the zone set here is the one every row of this object is stamped with.
  const outer = stampZone;
  stampZone = zone;
  try {
    return expandIcsObject(ics, calendarId, href, etag, rangeStartTs, rangeEndTs, onCut, work);
  } finally {
    stampZone = outer;
  }
}

/** The device zone the expansion running now stamps its rows with (`expandIcsEvents`), found at most once for it. */
let stampZone: string | undefined;

function expandIcsObject(
  ics: string,
  calendarId: string,
  href: string,
  etag: string | undefined,
  rangeStartTs: number,
  rangeEndTs: number,
  onCut: ((cut: SeriesExpansionCut) => void) | undefined,
  work: ExpansionWork
): PimEvent[] {
  const jcal = ICAL.parse(ics);
  const comp = new ICAL.Component(jcal);
  const vevents = comp.getAllSubcomponents("vevent");
  if (vevents.length === 0) return [];

  const out: PimEvent[] = [];
  const master = vevents.find((v) => !v.getFirstPropertyValue("recurrence-id")) ?? vevents[0];
  const rrule = master.getFirstPropertyValue("rrule");
  const freq = String((rrule as { freq?: string } | null)?.freq ?? "");
  // One budget for the object: its rules' searches, every rule of it, and
  // its time zones share it, and once spent it stays spent - every later
  // search throws at once, and no row worked out after that is kept, so no
  // time of this object comes from a zone left half expanded. Each expansion
  // of a zone has a smaller cap of its own (ical.js works a zone out again
  // from its first year for every year past what it covers; the review of
  // 21.12. counted three for a weekly Outlook series with two moved
  // occurrences, F2).
  let spentIn: "work" | "zone" | null = null;
  let zoneNow = 0;
  const within = () => spentIn === null && work.tested + work.returned * RETURN_WORK <= EXPANSION_WORK_LIMIT;
  const meter: IcalMeter = {
    count(units, inZone) {
      if (spentIn) return false;
      // A step asked for past the budget is not taken: what is counted is
      // what ical.js did, up to one unit over the limit it stopped at.
      const room = EXPANSION_WORK_LIMIT - work.tested - work.returned * RETURN_WORK + 1;
      const zoneRoom = ZONE_WORK_LIMIT - zoneNow + 1;
      const taken = Math.max(1, Math.min(units, room, inZone ? zoneRoom : units));
      work.tested += taken;
      if (inZone) {
        zoneNow += taken;
        work.zone = Math.max(work.zone ?? 0, zoneNow);
      }
      if (inZone && zoneNow > ZONE_WORK_LIMIT) spentIn = "zone";
      else if (!within()) spentIn = "work";
      return spentIn === null;
    },
    zoneExpands() {
      zoneNow = 0;
      work.zoneExpansions = (work.zoneExpansions ?? 0) + 1;
    },
  };
  // Everything ical.js does for the object runs counted: the rows found so
  // far stay where it is spent, and the rest of the calendar comes as ever.
  // The cut is told after the prototypes are back (`onCut` leaves this file).
  let cut: SeriesExpansionCut | null = null;
  try {
    const counted = withMeteredIcal(meter, () => {
      if (expandInto(out, master, rrule, calendarId, href, etag, rangeStartTs, rangeEndTs, work, within, true) === "cut") cut = { limit: spentIn ?? "work", freq };
    });
    if (!counted) {
      // An ical.js without the five methods: said once (`cutAt`), never
      // thrown; a single event is mapped as before, a series not expanded.
      onCut?.({ limit: "no-hook", freq });
      expandInto(out, master, rrule, calendarId, href, etag, rangeStartTs, rangeEndTs, work, within, false);
    }
  } catch (error) {
    if (error !== WORK_SPENT) throw error;
    cut = { limit: spentIn ?? "work", freq };
  }
  if (cut) onCut?.(cut);
  return out;
}

/**
 * A time of a server's object in milliseconds, worked out counted as an
 * expansion is (review of 21.12., H3): a `LAST-MODIFIED;TZID=X` makes ical.js
 * expand zone X, whose rule may never end. Undefined where that zone does not
 * fit one expansion's cap, or where ical.js offers no way to count and the
 * time has a zone of its own.
 */
export function meteredTs(t: InstanceType<typeof ICAL.Time>, onCut?: (cut: SeriesExpansionCut) => void): number | undefined {
  let spent = 0;
  let zoneNow = 0;
  let ts: number | undefined;
  const meter: IcalMeter = {
    count(units, inZone) {
      spent += units;
      if (inZone) zoneNow += units;
      return zoneNow <= ZONE_WORK_LIMIT && spent <= EXPANSION_WORK_LIMIT;
    },
    zoneExpands() {
      zoneNow = 0;
    },
  };
  let cut = false;
  try {
    if (withMeteredIcal(meter, () => (ts = t.toJSDate().getTime()))) return ts;
  } catch (error) {
    if (error !== WORK_SPENT) throw error;
    cut = true;
  }
  if (cut) {
    onCut?.({ limit: zoneNow > ZONE_WORK_LIMIT ? "zone" : "work", freq: "", what: "task" });
    return undefined;
  }
  const zone = t.zone;
  return !zone || zone === ICAL.Timezone.utcTimezone || zone === ICAL.Timezone.localTimezone ? t.toJSDate().getTime() : undefined;
}

/**
 * The body of `expandIcsEvents`, run inside `withMeteredIcal` (`counted`) or,
 * where ical.js offers no hook, without it: then a single event is mapped as
 * before and a series is not expanded at all.
 */
function expandInto(
  out: PimEvent[],
  master: InstanceType<typeof ICAL.Component>,
  rrule: unknown,
  calendarId: string,
  href: string,
  etag: string | undefined,
  rangeStartTs: number,
  rangeEndTs: number,
  work: ExpansionWork,
  within: () => boolean,
  counted: boolean
): "cut" | void {
  const masterEvent = new ICAL.Event(master);
  const uid = String(master.getFirstPropertyValue("uid") ?? href);

  // A row is kept only while the budget holds (`within`): where ical.js
  // caught the counter's throw and went on, what it worked out after is not
  // shown (review of 21.12., F7).
  if (!masterEvent.isRecurring()) {
    const mapped = mapVevent(masterEvent, uid, calendarId, href, etag);
    if (!within()) return "cut";
    if (mapped) out.push(mapped);
    return;
  }

  // Master row: carries the RRULE text for the badge; excluded from the
  // day-grid by the cache query (`recurrence IS NULL` filter).
  const masterRow = mapVevent(masterEvent, uid, calendarId, href, etag);
  if (!within()) return "cut";
  if (masterRow) {
    masterRow.recurrence = rrule ? `RRULE:${String(rrule)}` : "RRULE";
    out.push(masterRow);
  }
  if (!counted) return;

  const durationSec = masterEvent.duration ? masterEvent.duration.toSeconds() : 0;
  // A series begun long ago starts just before the range (`jumpedStart`); a
  // COUNT goes on counting the occurrences stepped over. Every step is
  // counted against the object's budget, there is no other limit.
  const { from, skipped } = jumpedStart(master, masterEvent, masterEvent.startDate, rangeStartTs, durationSec * 1000);
  let expansion = new ICAL.RecurExpansion({ component: master, dtstart: from });
  if (skipped > 0) {
    const iterators = (expansion as unknown as { ruleIterators?: { occurrence_number?: unknown }[] }).ruleIterators;
    // `jumpedStart` gives a COUNT only for one RRULE. An ical.js whose
    // iterator does not keep its count there would count anew from the new
    // start: then the series steps from DTSTART as without the jump.
    const iterator = iterators?.length === 1 ? iterators[0] : undefined;
    if (iterator && typeof iterator.occurrence_number === "number") iterator.occurrence_number += skipped;
    else expansion = new ICAL.RecurExpansion({ component: master, dtstart: masterEvent.startDate });
  }
  let next: InstanceType<typeof ICAL.Time> | null;
  for (;;) {
    next = expansion.next();
    if (!next) break;
    work.returned++;
    if (!within()) return "cut";
    const occStart = next.toJSDate().getTime();
    if (occStart >= rangeEndTs) break;
    const details = masterEvent.getOccurrenceDetails(next);
    const startTs = details.startDate.toJSDate().getTime();
    const endTs = details.endDate ? details.endDate.toJSDate().getTime() : startTs + durationSec * 1000;
    if (endTs <= rangeStartTs) continue;
    const allDay = details.startDate.isDate;
    const row: PimEvent = {
      uid: `${uid}#${details.recurrenceId.toString()}`,
      calendarId,
      // `??` was not enough (S7, measured at ical.js): a MISSING `SUMMARY:` line
      // yields null and falls through, but an EMPTY one yields "" and does not.
      // A client that clears the title of a single occurrence writes exactly the
      // second shape.
      title: normalizeTitle(details.item.summary) || normalizeTitle(masterEvent.summary),
      start: { ts: startTs, date: allDay ? icalDateString(details.startDate) : undefined },
      end: { ts: endTs, date: allDay && details.endDate ? icalDateString(details.endDate) : undefined },
      allDay,
      location: details.item.location ?? undefined,
      description: caldavDescription(details.item.component, details.item.description),
      attendees: veventAttendees(details.item.component),
      status: veventStatus(details.item.component),
      etag,
      seriesMaster: uid,
      href,
      ...icalLinks(details.item.component, master),
      // An occurrence without an override IS the master component here, so it
      // inherits the series' alarms and transparency — which is what a calendar
      // means by a recurring reminder.
      ...veventExtras(details.item.component),
      ...wallZoneOf(details.startDate),
    };
    if (!within()) return "cut";
    out.push(row);
  }
}

/** Event description as Markdown: prefer an HTML alternative (X-ALT-DESC, e.g.
 * from Outlook/Apple) converted to Markdown, else the plain DESCRIPTION which is
 * already valid Markdown source. */
function caldavDescription(component: InstanceType<typeof ICAL.Component>, plain: string | null | undefined): string | undefined {
  const html = component.getFirstPropertyValue("x-alt-desc");
  if (typeof html === "string" && html.trim()) return htmlToMarkdown(html) || undefined;
  return plain?.trim() || undefined;
}

function mapVevent(ev: InstanceType<typeof ICAL.Event>, uid: string, calendarId: string, href: string, etag: string | undefined): PimEvent | null {
  if (!ev.startDate) return null;
  const allDay = ev.startDate.isDate;
  const startTs = ev.startDate.toJSDate().getTime();
  const endTs = ev.endDate ? ev.endDate.toJSDate().getTime() : startTs;
  return {
    uid,
    calendarId,
    title: ev.summary ?? "",
    start: { ts: startTs, date: allDay ? icalDateString(ev.startDate) : undefined },
    end: { ts: endTs, date: allDay && ev.endDate ? icalDateString(ev.endDate) : undefined },
    allDay,
    location: ev.location ?? undefined,
    description: caldavDescription(ev.component, ev.description),
    attendees: veventAttendees(ev.component),
    rsvps: veventRsvps(ev.component),
    status: veventStatus(ev.component),
    etag,
    href,
    color: (ev.component.getFirstPropertyValue("color") as string | null) ?? undefined,
    ...icalLinks(ev.component),
    ...veventExtras(ev.component),
    ...wallZoneOf(ev.startDate),
  };
}

/**
 * The device zone a timed start was read in, where its instants depend on it (anker-nach-zonenwechsel, 2026-12-30):
 * ical.js reads a time without a zone it knows (floating, or a TZID without its VTIMEZONE) in the zone of the
 * thread that expands it, and the row records that zone so the entry reconcile does not read the instants in
 * another one. An all-day day is judged by its date and needs none.
 */
function wallZoneOf(start: InstanceType<typeof ICAL.Time>): Pick<PimEvent, "wallZone"> {
  if (start.isDate) return {};
  const zone = start.zone;
  return !zone || zone === ICAL.Timezone.localTimezone ? { wallZone: (stampZone ??= deviceZone()) } : {};
}

/**
 * The four fields every provider carries and Plainva used to drop (S9), read
 * from the standard iCalendar properties.
 *
 * VALARM triggers come in three shapes and only one of them answers "how many
 * minutes before the start": a negative duration relative to the START.
 * `RELATED=END` would need the event's duration and an absolute DATE-TIME only
 * ever describes the FIRST occurrence of a series — turning either into a
 * number here would be arithmetic on an assumption, so they are skipped rather
 * than guessed at. A POSITIVE duration fires after the start and is not a
 * reminder in this sense at all.
 */
function veventExtras(vevent: InstanceType<typeof ICAL.Component>): Pick<PimEvent, "reminders" | "busy" | "meetingUrl" | "categories"> {
  const alarms = vevent.getAllSubcomponents("valarm");
  const minutes: number[] = [];
  for (const alarm of alarms) {
    const trigger = alarm.getFirstProperty("trigger");
    if (!trigger) continue;
    const related = String(trigger.getParameter("related") ?? "").toUpperCase();
    const value = trigger.getFirstValue();
    if (related === "END" || !(value instanceof ICAL.Duration)) continue;
    const seconds = value.toSeconds();
    if (seconds > 0) continue;
    minutes.push(Math.round(-seconds / 60));
  }

  const categories: string[] = [];
  for (const prop of vevent.getAllProperties("categories")) {
    for (const value of prop.getValues()) {
      const text = String(value ?? "").trim();
      if (text) categories.push(text);
    }
  }

  return {
    // No VALARM at all is the event saying "no reminder" — iCalendar has no
    // "inherit from the calendar", so absence here is a statement, not silence.
    reminders: sortedMinutes(minutes),
    // RFC 5545: TRANSP defaults to OPAQUE, so an absent property means busy.
    busy: String(vevent.getFirstPropertyValue("transp") ?? "").toUpperCase() === "TRANSPARENT" ? "free" : "busy",
    // RFC 7986 CONFERENCE. Deliberately not scraped out of LOCATION or the
    // description — a link found by guessing is a link we cannot stand behind.
    meetingUrl: (vevent.getFirstPropertyValue("conference") as string | null) || undefined,
    categories: categories.length > 0 ? [...new Set(categories)] : undefined,
  };
}

function veventAttendees(vevent: InstanceType<typeof ICAL.Component>): string[] | undefined {
  const props = vevent.getAllProperties("attendee");
  if (props.length === 0) return undefined;
  const out: string[] = [];
  for (const p of props) {
    const cn = p.getParameter("cn");
    const value = String(p.getFirstValue() ?? "");
    out.push(typeof cn === "string" && cn ? cn : value.replace(/^mailto:/i, ""));
  }
  return out.filter(Boolean);
}

/** iCal PARTSTAT -> normalised status. */
function partstatToStatus(partstat: string | undefined): PimAttendeeStatus {
  switch ((partstat ?? "").toUpperCase()) {
    case "ACCEPTED":
      return "accepted";
    case "DECLINED":
      return "declined";
    case "TENTATIVE":
      return "tentative";
    default:
      return "needsAction";
  }
}

/** The mailto email from an ATTENDEE/ORGANIZER property value, lowercased. */
function mailtoEmail(p: InstanceType<typeof ICAL.Property> | null): string | undefined {
  if (!p) return undefined;
  const v = String(p.getFirstValue() ?? "").toLowerCase();
  return v.startsWith("mailto:") ? v.slice(7) : undefined;
}

function veventRsvps(vevent: InstanceType<typeof ICAL.Component>): PimAttendee[] | undefined {
  const props = vevent.getAllProperties("attendee");
  if (props.length === 0) return undefined;
  const organizerEmail = mailtoEmail(vevent.getFirstProperty("organizer"));
  const out: PimAttendee[] = [];
  for (const p of props) {
    const cn = p.getParameter("cn");
    const email = mailtoEmail(p);
    const name = typeof cn === "string" && cn ? cn : email ?? "";
    if (!name) continue;
    out.push({
      name,
      email,
      status: partstatToStatus(p.getParameter("partstat") as string | undefined),
      organizer: !!organizerEmail && email === organizerEmail,
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Marks the account user's own attendee entry and derives selfResponse. */
export function markSelfRsvps(events: PimEvent[], selfEmail: string | undefined): void {
  if (!selfEmail) return;
  const me = selfEmail.toLowerCase();
  for (const e of events) {
    const mine = e.rsvps?.find((a) => a.email === me);
    if (mine) {
      mine.self = true;
      if (!mine.organizer) e.selfResponse = mine.status;
    }
  }
}

function veventStatus(vevent: InstanceType<typeof ICAL.Component>): PimEvent["status"] {
  const s = String(vevent.getFirstPropertyValue("status") ?? "").toUpperCase();
  if (s === "TENTATIVE") return "tentative";
  if (s === "CANCELLED") return "cancelled";
  return "confirmed";
}

function icalDateString(t: InstanceType<typeof ICAL.Time>): string {
  const y = String(t.year).padStart(4, "0");
  const m = String(t.month).padStart(2, "0");
  const d = String(t.day).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function str(v: unknown): string | undefined {
  const s = v == null ? "" : String(v);
  return s.trim() ? s : undefined;
}

function caldavStamp(ts: number): string {
  // 20260801T000000Z — RFC 5545 UTC stamp.
  return new Date(ts).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

// ---- multistatus parsing --------------------------------------------------

interface CalDavEntry {
  href?: string;
  etag?: string;
  isCalendar: boolean;
  displayName?: string;
  color?: string;
  components?: string[];
  calendarData?: string;
  principal?: string;
  calendarHomeSet?: string;
  readOnly?: boolean;
}

/** CalDAV-aware multistatus parse (superset of the file sync's props). */
/** Escapes text destined for an XML element body (sync tokens and hrefs both
 * legitimately contain `&`, and an unescaped one makes the whole report
 * invalid — the same class of bug as the `&amp;` filenames in WebDAV PROPFIND). */
export function escapeXmlText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function chunkList<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * The `sync-collection` answer: changed hrefs, removed hrefs, and the token for
 * the next run.
 *
 * Kept apart from `parseCalDavMultistatus` on purpose — that one drops the
 * per-response `<d:status>` (which is exactly what marks a deletion) and the
 * collection-level `<d:sync-token>`, and it has seven callers whose behaviour
 * must not shift for this.
 *
 * A response counts as REMOVED only on an explicit 404/410 status. Anything
 * else — including a status this parser does not recognise — counts as changed,
 * so an unfamiliar answer costs a re-fetch rather than a deletion.
 */
export function parseCalDavSyncCollection(xml: string): {
  changed: string[];
  removed: string[];
  token: string;
} {
  const ms = parseDavListing(xml);
  const changed: string[] = [];
  const removed: string[] = [];
  for (const resp of (Array.isArray(ms.response) ? ms.response : []) as Array<Record<string, unknown>>) {
    const href = typeof resp?.href === "string" ? resp.href : "";
    if (!href) continue;
    const status = typeof resp?.status === "string" ? resp.status : "";
    if (/\b(404|410)\b/.test(status)) removed.push(href);
    else changed.push(href);
  }
  const token = typeof ms["sync-token"] === "string" ? ms["sync-token"] : "";
  return { changed, removed, token };
}

/** How far from the start it was made for an occurrence is looked for (`lookUpEvents`): a year and a month. */
const LOOKUP_REACH_MS = 400 * 86_400_000;

/** Whether a series object lists the occurrence made for `recurrenceId` as removed (an EXDATE of its master). */
function excludesOccurrence(ics: string, recurrenceId: string): boolean {
  try {
    const comp = new ICAL.Component(ICAL.parse(ics));
    const master = comp.getAllSubcomponents("vevent").find((v) => !v.getFirstPropertyValue("recurrence-id"));
    if (!master) return false;
    return master.getAllProperties("exdate").some((p) => p.getValues().some((v) => String(v) === recurrenceId));
  } catch {
    return false;
  }
}

/** What a failed CalDAV request says: its status, and the pause a server asks for (`Retry-After`), if any. */
export interface CalDavRequestError extends Error {
  status: number;
  retryAfterMs: number | null;
}

/** An href as the path it names, as sent in a request (against the server's base). */
function hrefPath(href: string, base: string | URL): string {
  try {
    const url = new URL(href, base);
    return url.pathname + url.search;
  } catch {
    return href;
  }
}

/**
 * The spelling of an href two answers are compared by: the path alone (absolute or relative, any host), every escape
 * decoded (so `%40` is `@` and `%3a` is `%3A`), without a slash at the end.
 */
export function hrefKey(href: string, base: string | URL): string {
  let path = href;
  try {
    path = new URL(href, base).pathname;
  } catch {
    // An href no URL reads is compared as it is.
  }
  const segments = path.split("/").map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
  // The slashes at the end cut in one pass from the end: a pattern like `/\/+$/` is quadratic on an href of many
  // slashes followed by anything else, and the href comes from the server (third review of anker-nach-zonenwechsel).
  const joined = segments.join("/");
  let end = joined.length;
  while (end > 0 && joined.charCodeAt(end - 1) === 0x2f) end--;
  return joined.slice(0, end);
}

/** The hrefs a multistatus answers 404 or 410 for, on the response or on every one of its propstats. */
export function multistatusGone(xml: string): string[] {
  const multistatus = parseDavListing(xml, ["comp", "privilege"]);
  const responses: any[] = Array.isArray(multistatus.response) ? multistatus.response : [];
  const goneStatus = (s: unknown) => typeof s === "string" && /\s(404|410)\b/.test(s);
  const out: string[] = [];
  for (const resp of responses) {
    if (typeof resp?.href !== "string") continue;
    const propstats: any[] = Array.isArray(resp?.propstat) ? resp.propstat : [];
    if (goneStatus(resp.status) || (propstats.length > 0 && propstats.every((ps) => goneStatus(ps?.status)))) out.push(resp.href);
  }
  return out;
}

export function parseCalDavMultistatus(xml: string): CalDavEntry[] {
  const multistatus = parseDavListing(xml, ["comp", "privilege"]);
  const rawResponses: any[] = Array.isArray(multistatus.response) ? multistatus.response : [];
  const componentNamesByHref = componentNamesPerResponse(xml);

  const entries: CalDavEntry[] = [];
  for (const resp of rawResponses) {
    const entry: CalDavEntry = { isCalendar: false };
    entry.href = typeof resp?.href === "string" ? resp.href : undefined;
    const propstats: any[] = Array.isArray(resp?.propstat) ? resp.propstat : [];
    for (const ps of propstats) {
      const prop = ps?.prop;
      if (!prop) continue;
      if (prop.resourcetype && typeof prop.resourcetype === "object" && "calendar" in prop.resourcetype) {
        entry.isCalendar = true;
      }
      if (typeof prop.displayname === "string" && prop.displayname) entry.displayName = prop.displayname;
      const color = prop["calendar-color"];
      if (typeof color === "string" && color) entry.color = color.slice(0, 7);
      if (prop.getetag != null) entry.etag = String(prop.getetag);
      const calData = prop["calendar-data"];
      if (typeof calData === "string" && calData) entry.calendarData = calData;
      if (prop["supported-calendar-component-set"] !== undefined) {
        // With ignoreAttributes the <c:comp name="VEVENT"/> elements parse to
        // empty strings — re-extract the names from the raw XML instead. The
        // presence check must not require an ARRAY: a collection that supports
        // exactly one component type can parse to a plain value, and demanding
        // an array there is what let Apple's VTODO-only reminder lists pass as
        // ordinary calendars (issue #34).
        entry.components = componentNamesByHref.get(entry.href ?? "") ?? [];
      }
      const principal = prop["current-user-principal"]?.href;
      if (typeof principal === "string" && principal) entry.principal = principal;
      const home = prop["calendar-home-set"]?.href;
      if (typeof home === "string" && home) entry.calendarHomeSet = home;
      const privileges = ps?.prop?.["current-user-privilege-set"]?.privilege;
      if (Array.isArray(privileges)) {
        const canWrite = privileges.some((p: any) => p && typeof p === "object" && ("write" in p || "write-content" in p || "all" in p));
        entry.readOnly = !canWrite;
      }
    }
    entries.push(entry);
  }
  return entries;
}

/**
 * The component names live in ATTRIBUTES (<c:comp name="VEVENT"/>), which the
 * namespace-stripped, attribute-ignoring parse drops — so they are recovered
 * from the raw XML. The multistatus is split into its response blocks ONCE and
 * each block's names are keyed by its own href.
 *
 * Splitting beats the previous per-entry search on two counts (issue #34):
 * a failed lookup used to fall back to scanning the WHOLE document, which
 * handed every collection the union of all component names; and the attribute
 * pattern only matched double quotes, so a server writing name='VTODO' left the
 * set empty — which reads as "no component set" and turns a reminder list into
 * a calendar. Quoting style and attribute order no longer matter here.
 *
 * The three tag patterns this used to run are read by linear scans now
 * (davTagScan): as patterns, a server answer with a long run of "<" cost
 * quadratic time. What they match is unchanged.
 */
function componentNamesPerResponse(xml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const block of splitAtWordTags(xml, "response")) {
    const href = wordTagContent(block, "href");
    if (href === undefined) continue;
    const names = new Set<string>();
    for (const name of tagAttributeWords(block, "comp", "name")) names.add(name.toUpperCase());
    // A block without a component set stays absent from the map: "not stated"
    // must not collapse into "stated as empty" (RFC 4791: absent = all types).
    // The key is entity-decoded so it matches the href the XML parser produced
    // (a collection path containing "&" would otherwise never line up).
    if (names.size > 0) out.set(decodeXmlEntities(href.trim()), [...names]);
  }
  return out;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}
