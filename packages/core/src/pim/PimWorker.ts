import { keptSignInRefused, type PimCacheRepository, type PimAccountRow, type PimSignInPlan } from "./PimCacheRepository.js";
import { classifySyncError, isSignInFailure, type SyncErrorKind } from "../sync/errorKind.js";
import { withoutParseExcerpt } from "../parseErrorText.js";
import { SIGN_IN_UNREADABLE, SignInLookupStreak, judgeSignIn, signInVerdict, type SignInJudgement, type SignInVerdict } from "../sync/signInVerdict.js";
import type { EventLookupResult, IPimTarget, PimCalendar, PimEvent, PimProviderId, PimTask, PimTaskList, ReadEventObjectsResult } from "./types.js";
import { eventCalendarsOf } from "./types.js";
import { CONFIRMED_ACCESS_KEY, confirmedAccessOf, sameConfirmedAccess, withOwnConfirmedAccess } from "./confirmedAccess.js";
import { inheritSeriesTitles } from "./seriesTitle.js";
import { decodeEventCursor, encodeEventCursor, FULL_REFRESH_MAX_AGE_MS, needsFullRefresh } from "./eventCursor.js";
import { deviceZone } from "./deviceZone.js";
import { hasFixedTimes } from "./providerTimes.js";
// One wall clock in two zones lies at most this apart: the margin around the rows of an object read again.
import { WALL_CLOCK_SPREAD_MS } from "./wallClockSpread.js";
import { REFUSED_SIGN_IN_RETRY_MS, refusedSignInRetryDelayMs } from "../sync/retryPause.js";

/**
 * Periodic PIM pull loop (stage 2, read-only): refreshes calendars, the
 * rolling event window and task lists/tasks of every enabled account into the
 * cache. Deliberately simpler than the file SyncWorker — windowed full
 * refreshes have no reconcile state to corrupt — but keeps its safety
 * furniture: a generation guard against overlapping cycles, per-account
 * isolation — in errors AND in time, one failing or hanging account never
 * blocks the others — and error surfacing through the scope state + status
 * callback.
 *
 * **Who is asked, and when** (decision E7, plan Befunde 2026-10-06):
 *  - Only a SIGN-IN the provider refused parks an account. It is asked at
 *    once when the sign-in changes or the person refreshes by hand, and on
 *    its own only rarely: after an hour, after six, then once a day
 *    (`PIM_REFUSED_RETRY_MS`, stored, so a restart does not ask it). Asking a
 *    revoked authorisation again answers the same way, and a server that
 *    locks an account after a few wrong passwords must not be knocked on.
 *  - Every other account failure is asked again by the timer on its own,
 *    with a growing pause (`pimRetryDelayMs`): a server that is down for the
 *    night is not knocked on every two minutes, and nobody has to press a
 *    button in the morning.
 *  - A failure on ONE calendar is that calendar's: the account's other
 *    calendars sync, the failing one keeps what the cache holds and is
 *    retried with the same growing pause.
 *  - A failed write to the local cache is temporary by definition — it says
 *    nothing about the provider or the sign-in.
 */

export type PimStatus = "idle" | "syncing" | "error";

export interface PimWorkerOptions {
  cache: PimCacheRepository;
  /** Builds a ready-to-use target for the account (credentials live in the
   * shell's keychain — the worker never sees them). null = skip account. */
  buildTarget: (account: PimAccountRow) => Promise<IPimTarget | null>;
  /**
   * This device's stable id (the settings sync's). With it the worker records
   * how this device reached a password account (`confirmedAccess`); without it
   * nothing is recorded.
   */
  deviceId?: () => Promise<string>;
  /** Opaque sign-in revision, never a token or password. Refreshes retain it. */
  accountAuthRevision?: (account: PimAccountRow) => Promise<string | undefined>;
  onStatusChange?: (status: PimStatus, message?: string) => void;
  /**
   * What the status says when every account is parked on a dead sign-in
   * (N1/S2). The shell passes a translated sentence; the fallback exists so the
   * worker is usable without one.
   */
  parkedMessage?: string;
  /** Fired after a cycle that changed what the views show — new or changed
   * data, a selection, a failure that came or went; never after a quiet one
   * (F21). The UI re-queries the cache. */
  onDataChanged?: () => void;
  /**
   * One line per finished cycle, for the diagnostics log (finding 2026-09-20:
   * two provider pulls 14 s apart, and nothing on record said what had asked
   * for the second one). Never carries data — only why it ran and how long.
   */
  onCycle?: (info: PimCycleInfo) => void;
  /**
   * A return: the phone came to the front (`recheck`) or a timer tick came long after the last (a desktop waking
   * from sleep). Called before the cycle that follows it runs; the shells' `FilesFreshness` falls back to waiting.
   */
  onResume?: () => void;
  intervalMs?: number;
  /** Rolling event window around "now". */
  windowPastDays?: number;
  windowFutureDays?: number;
  now?: () => number;
}

/** Why a cycle ran: the worker starting, its timer, a manual refresh, or a
 *  manual refresh that arrived mid-cycle and was run afterwards. */
export type PimCycleCause = "start" | "timer" | "manual" | "automatic" | "queued" | "resumed";

export interface PimCycleInfo {
  cause: PimCycleCause;
  ms: number;
  /** Whether the cycle changed what the views show (see `onDataChanged`). */
  wroteData: boolean;
  hadError: boolean;
  /** Manual triggers the cycle answered without a second run (see TRIGGER_COALESCE_MS). */
  coalesced: number;
  /**
   * One entry per enabled account, in account order (K1): the cycle line used
   * to end in "with errors" and nothing on record said which account or why.
   * Deliberately without the account's label, calendar names or titles — the
   * provider and the position are enough to tell two accounts apart in a log.
   */
  accounts: PimCycleAccount[];
}

export interface PimCycleAccount {
  provider: PimProviderId;
  /** Events the providers handed over in this cycle (full pulls and deltas). */
  events: number;
  /** The account-level failure, in the provider's own words. */
  error?: string;
  /** How many of its calendars failed or are waiting for their retry. */
  calendarErrors?: number;
  /** How many of its task lists (and their listing) failed or are waiting. */
  taskListErrors?: number;
  /** The first of those failures, in the provider's own words. */
  taskListError?: string;
  /** Not asked this cycle: parked on its sign-in, or waiting for its retry. */
  skipped?: "parked" | "waiting";
  /**
   * The sign-in verdict of its failure and the rule that gave it, for "Info &
   * Diagnose" (finding 2026-12-18): whether "sign in again" came from the
   * provider or from a lookup that failed must be readable from an export.
   */
  signIn?: SignInJudgement;
}

/** A write to the local cache failed. Never the provider's fault and never
 * the sign-in's — the worker treats it as temporary whatever the text says. */
export class PimCacheWriteError extends Error {
  constructor(cause: unknown) {
    super(`local calendar cache: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = "PimCacheWriteError";
  }
}

const DEFAULT_INTERVAL_MS = 2 * 60 * 1000;
/**
 * A timer tick this many intervals after the previous one means the process
 * was not running in between: a desktop woke from sleep, a phone's WebView came
 * back from the background. What was stored before is then not current
 * (finding 2026-12-18): it is held back until each account has been asked.
 */
export const PIM_RESUME_GAP_INTERVALS = 3;
/** The longest pause between two automatic attempts on something that keeps failing. */
export const PIM_RETRY_CAP_MS = 30 * 60 * 1000;

/**
 * When a sign-in the provider REFUSED is asked again on its own, after the
 * first, second and every later refusal in a row (review of `anmelde-urteil`,
 * H1). The plan is stored with the account (`PimSignInPlan`): a start of the
 * app does not reset it. A pause that doubled up to half an hour asked a
 * CalDAV account with a changed password 52 times a day, four requests each,
 * where servers lock an address after five wrong ones; asking never again
 * left a refusal read from a captive portal standing for good. A new sign-in
 * and a refresh by hand are asked at once, as before.
 */
export const PIM_REFUSED_RETRY_MS = REFUSED_SIGN_IN_RETRY_MS;

/** The pause after the n-th refusal in a row (1-based). */
export const pimRefusedRetryDelayMs = refusedSignInRetryDelayMs;

/**
 * The longest a stored failure is held back after a start or a return while
 * its account is being asked (review F8/F9): an attempt that hangs must not
 * hide what was stored. Then it is shown again, and the views hear of it.
 */
export const PIM_HOLD_BACK_MAX_MS = 2 * 60 * 1000;

/**
 * How long to leave a failing account or calendar alone after its n-th
 * failure in a row: one interval, then two, four, eight — capped, so even a
 * permanently broken one is asked twice an hour and heals without a hand.
 */
export function pimRetryDelayMs(failures: number, intervalMs: number): number {
  const doublings = Math.max(0, Math.min(failures, 16) - 1);
  return Math.min(PIM_RETRY_CAP_MS, intervalMs * 2 ** doublings);
}

/** A failure's text as it is shown, kept and judged: never with what a parse failure quoted. */
function messageOf(e: unknown): string {
  return withoutParseExcerpt(e instanceof Error ? e.message : String(e));
}
/**
 * A manual trigger this soon after a cycle started is ANSWERED by that cycle:
 * nothing has been read from a provider yet that could be older than the
 * request. Queueing it anyway ran every such request twice — `start()` followed
 * by `triggerImmediate()` is a common pair (a login finishing, an account being
 * enabled, a view opening right after the vault), and each pair cost two full
 * pulls of every calendar and task list (finding 2026-09-20). Later triggers
 * still queue: by then the cycle may have passed the list the person changed.
 */
export const TRIGGER_COALESCE_MS = 1500;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * The rolling event window both shells fill the cache for, in days around now.
 * Whoever reads the cache for "is this appointment gone?" asks inside it only
 * (the entry-event reconcile, `entryEventWindow` in @plainva/ui).
 */
export const PIM_WINDOW_PAST_DAYS = 60;
export const PIM_WINDOW_FUTURE_DAYS = 400;

/**
 * The window a cycle at `now` fills the cache for: whole 24-hour days, not calendar days (across a change of
 * summer time the two differ by an hour). The one reckoning of it: the worker's `windowRange` and the entry-event
 * reconcile (`entryEventWindow` in @plainva/ui) both read it from here.
 */
export function pimWindowRange(now: number, pastDays = PIM_WINDOW_PAST_DAYS, futureDays = PIM_WINDOW_FUTURE_DAYS): { startTs: number; endTs: number } {
  return { startTs: now - pastDays * DAY_MS, endTs: now + futureDays * DAY_MS };
}
/**
 * Events of anchors without a row asked about per account and cycle (`answerLookups`): one request each at Google,
 * Graph and CalDAV (a query by UID). The rest wait for the next cycle.
 */
const LOOKUPS_PER_CYCLE = 10;
/**
 * How long a question or a proof no anchor needs any more is kept (`pruneLookups`), and how long a question goes
 * unanswered before it is asked only about once a week (`lookupPauseMs`).
 */
const LOOKUP_KEEP_MS = 30 * 86_400_000;
/** The pause after a question went unanswered once; it doubles with every further try (`lookupPauseMs`). */
export const LOOKUP_FIRST_PAUSE_MS = 10 * 60_000;
/** The longest pause of a question in its first thirty days: about one try a day. */
export const LOOKUP_DAY_PAUSE_MS = 24 * 60 * 60_000;
/** The longest pause of a question unanswered for longer: about one try a week. */
export const LOOKUP_WEEK_PAUSE_MS = 7 * LOOKUP_DAY_PAUSE_MS;
/**
 * The longest pause of an account's questions the worker sets itself after throttled answers (`answerLookups`): an
 * hour, so a provider that throttles without end gets at most 24 a day, and one that asks for longer is obeyed.
 */
export const LOOKUP_REST_MAX_MS = 60 * 60_000;
/** The longest a question can wait (`wantedLookups`): a pause further ahead was set by a clock that ran ahead. */
const LOOKUP_BOUNDS = { day: LOOKUP_DAY_PAUSE_MS, week: LOOKUP_WEEK_PAUSE_MS, keep: LOOKUP_KEEP_MS };

/**
 * How long a question waits after its `attempts`-th unanswered try, `sinceAskedMs` after it was first put down: ten
 * minutes, doubling, at most a day, and at most a week once it has gone unanswered for thirty days (first review of
 * anker-loeschurteil-ohne-beleg, H1). With a two-minute timer that is eight tries on the first day, then one a day,
 * then one a week. A question is never closed for good: a provider that fails for weeks is still asked, only rarely.
 */
export function lookupPauseMs(attempts: number, sinceAskedMs: number): number {
  const longest = sinceAskedMs >= LOOKUP_KEEP_MS ? LOOKUP_WEEK_PAUSE_MS : LOOKUP_DAY_PAUSE_MS;
  return Math.min(longest, LOOKUP_FIRST_PAUSE_MS * 2 ** Math.min(Math.max(attempts - 1, 0), 20));
}

/**
 * Whether a failed lookup is the provider asking for a pause rather than a failure of the question: 429 or 503, a
 * `Retry-After`, or what the target named as throttling (Google's 403 `rateLimitExceeded`). With the pause the
 * provider asked for, if any.
 */
function lookupThrottle(e: unknown): { askedMs: number } | null {
  const err = (e ?? {}) as { throttled?: unknown; status?: unknown; retryAfterMs?: unknown };
  const askedMs = typeof err.retryAfterMs === "number" && Number.isFinite(err.retryAfterMs) && err.retryAfterMs > 0 ? err.retryAfterMs : 0;
  return err.throttled === true || err.status === 429 || err.status === 503 || askedMs > 0 ? { askedMs } : null;
}
/** Objects with rows of a zone not known read again per calendar and cycle (`readUnzonedAgain`): one request. */
const UNZONED_READS_PER_CYCLE = 50;
/** Failed requests of an object asked about alone before it is left out (`readUnzonedAgain`). */
const UNZONED_STRIKES = 2;
/** Failed cycles in a row before a calendar's reread pauses, the first pause, and the longest. */
const UNZONED_FAILURES_BEFORE_PAUSE = 3;
const UNZONED_PAUSE_MS = 5 * 60_000;
const UNZONED_PAUSE_MAX_MS = 6 * 60 * 60_000;
/** Accounts refreshed at once; each of them pulls its calendars in batches too. */
const ACCOUNT_CONCURRENCY = 3;

/**
 * A short fingerprint of what one calendar or list pulled (F21), independent
 * of the order the provider listed it in. FNV-1a over the sorted rows: cheap,
 * in memory, and nothing of the cache is read for it.
 */
function fingerprint(rows: readonly unknown[]): string {
  const lines = rows.map((row) => JSON.stringify(row)).sort();
  let h = 0x811c9dc5;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      h ^= line.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    h ^= 0x0a;
    h = Math.imul(h, 0x01000193);
  }
  return `${lines.length}:${(h >>> 0).toString(36)}`;
}

export class PimWorker {
  private timer: ReturnType<typeof setInterval> | null = null;
  private generation = 0;
  /**
   * Aborted when the running cycle is stopped or superseded: a pull hands it
   * on (`PullOptions.signal`), so work it has not begun, such as objects
   * waiting for the expansion worker, is dropped rather than done for nobody.
   */
  private cycleAbort = new AbortController();
  /** The next generation: the cycle of the one before is over, and its pulls are told. */
  private nextGeneration(): number {
    this.cycleAbort.abort();
    this.cycleAbort = new AbortController();
    return ++this.generation;
  }
  /** The orphan sweep is a per-run housekeeping job, not a per-cycle one. */
  private pruned = false;
  private running = false;
  /** Only an explicit stop() parks the worker — a manual triggerImmediate()
   * must work without (before) start(), e.g. on opening the calendar tab. */
  private stopped = false;
  /** A manual trigger that arrived while a cycle was running: re-runs at the end
   * so "Jetzt aktualisieren" during a cycle is never a silent no-op. */
  private pendingTrigger = false;
  /** Next cycle asks parked accounts again — set by a manual refresh (N1/S2). */
  private retryParked = false;
  /**
   * Next cycle asks the accounts and calendars that wait out a pause, but not
   * the ones parked on a refused sign-in — set by a return (sleep, the phone's
   * front): a return is no reason to knock on a refusal (review H1).
   */
  private askWaiting = false;
  /** Fires when the hold-back after a start or a return runs out (`PIM_HOLD_BACK_MAX_MS`). */
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Cycles finished since the last hold-back began. */
  private cyclesSinceHold = 0;
  /** Accounts whose stored refusal plan was dropped in this run, after a success. */
  private planCleared = new Set<string>();
  /**
   * The plans of this run, kept beside the stored ones: a plan that could not
   * be written (disk full, a database open read-only) still holds for as long
   * as the worker runs (second review, follow-up 1).
   */
  private plans = new Map<string, PimSignInPlan>();
  /** When the running cycle began, and how many triggers it absorbed. */
  private cycleStartedAt = 0;
  private coalesced = 0;
  /**
   * Accounts (key: account id) and calendars (key: account id + calendar id)
   * whose last attempts failed for a reason that may pass. In memory on
   * purpose: a restart is a reason to ask once, and the count that matters is
   * "in a row, in this run".
   */
  private retries = new Map<string, { failures: number; notBefore: number; message: string }>();
  /** Per account and calendar, how the reread of rows without a zone goes (`readUnzonedAgain`); for this run only. */
  private rereads = new Map<string, { size: number; succeeded: boolean; failures: number; notBefore: number; strikes: Map<string, number>; skip: Set<string> }>();
  /** Per account, until when its event lookups rest after a throttled answer, and how many came in a row; for this run (`answerLookups`). */
  private lookupRests = new Map<string, { until: number; streak: number }>();
  /**
   * What each account looked like at the end of its last cycle, part by part
   * (F21): the calendars and lists with their selection, a fingerprint of
   * what every calendar and list pulled, and the failures. A cycle reports
   * "data changed" only when one of these differs.
   *
   * Every cycle rewrites the cache whether or not anything changed, so "it
   * wrote" said nothing - and on the phone each such report cleared and
   * rescheduled every reminder and reloaded the views, every two minutes.
   * Comparing the cache before and after each write (a first attempt) read
   * the whole event cache twice per cycle and still missed what the write
   * does not show: a selection made in the settings, a failure that passed,
   * an appointment that began before the window. The fingerprint is taken
   * from what the provider answered, which is everything the cache gets.
   *
   * In memory on purpose, like `retries`: a restart reports once.
   */
  private seen = new Map<string, Map<string, string>>();

  /** Tells two feed answers apart that arrived in the same millisecond. */
  private deltaSeen = 0;

  constructor(private opts: PimWorkerOptions) {}

  /**
   * The account row itself and its revision: a rename, an account made again
   * under its old id (its cache emptied in between), one switched off and on
   * again between two cycles - nothing the provider says shows any of these.
   */
  private async accountParts(account: PimAccountRow): Promise<Array<[string, string]>> {
    let revision: string | null;
    try {
      revision = await this.opts.cache.accountRevision(account.id);
    } catch {
      revision = "?"; // never worth losing the account's cycle over
    }
    return [
      ["account", JSON.stringify([account.provider, account.label, account.config, account.enabled])],
      ["revision", revision ?? ""],
    ];
  }

  /** Stores what the account looks like now; true when any part differs from the last cycle. */
  private settle(accountId: string, parts: Map<string, string>): boolean {
    const before = this.seen.get(accountId);
    this.seen.set(accountId, parts);
    if (!before || before.size !== parts.size) return true;
    for (const [key, value] of parts) if (before.get(key) !== value) return true;
    return false;
  }

  private noteFailure(key: string, message: string): void {
    const failures = (this.retries.get(key)?.failures ?? 0) + 1;
    const interval = this.opts.intervalMs ?? DEFAULT_INTERVAL_MS;
    // Half an interval of slack: the timer ticks a moment later than the
    // failure it follows, and "one interval" must mean the very next tick.
    this.retries.set(key, { failures, notBefore: this.clock() + pimRetryDelayMs(failures, interval) - interval / 2, message });
  }

  /** The stored failure while its pause is still running, else null. */
  /**
   * Asks the provider about the events of anchors that have no row (`wantedLookups`), at most
   * `LOOKUPS_PER_CYCLE` per account and cycle, one request each, those never asked first. What it finds goes into
   * the cache wherever it lies, outside the window too, so the anchor follows it and the next cycle does not ask
   * again; what it proves deleted (`EventLookupResult.gone`) is kept as the anchor's proof. A calendar the account no
   * longer lists, in a listing that went through this cycle, proves its events deleted.
   *
   * A question that goes unanswered waits before it is asked again (`lookupPauseMs`). Each answer is stored as it
   * comes (F4 of the first review): a request that fails ends the questions of its calendar for this cycle, the
   * other calendars go on. A provider that asks for a pause (`lookupThrottle`) ends the account's questions: none
   * goes out before its `Retry-After` (at most a day), nor before a pause of the worker's own that doubles with each
   * throttled answer in a row (ten minutes to an hour). Nor is a calendar asked about while its pull waits out its
   * own pause (`waitingOn`).
   *
   * A question that may not be asked in this cycle takes no place (second review, H-Verhungern): the calendars whose
   * pull waits or whose question failed in this cycle are left out of the query, and the places they would have taken
   * are filled from the other calendars. Otherwise ten questions of a calendar whose pull fails for good would stay the
   * most due ones and keep every other calendar's questions from ever being asked. Every place is still one question
   * answered or asked: at most `LOOKUPS_PER_CYCLE` per account and cycle.
   *
   * Named limit (G-Zehn, third review): a failing calendar takes at most one place per cycle, so from ten calendars
   * of one account that refuse every question at the same time (400, 5xx), each with a question due in every cycle,
   * all ten places are taken. A new question of a good calendar then waits in the line of questions never asked, as
   * behind ten good calendars with as many questions (the throughput of ten per cycle, as meant); but the retry of
   * one that went unanswered once waits behind the failing calendars' overdue questions, as the query goes by
   * `next_at`. It lasts only while more than about 7 200 questions a day fall due (the day's pause, 720 cycles a
   * day). Follow-up `anker-loeschurteil-nachzug`: the places in turn per calendar, or one kept for calendars without
   * a failure.
   */
  private async answerLookups(
    accountId: string,
    target: IPimTarget,
    cache: PimCacheRepository,
    listed: ReadonlySet<string>,
    pulling: (calId: string) => boolean,
    now: number
  ): Promise<void> {
    await cache.pruneLookups(accountId, now - LOOKUP_KEEP_MS, now + LOOKUP_KEEP_MS).catch(() => {});
    if (!target.lookUpEvents) return;
    const rest = this.lookupRests.get(accountId);
    // A rest is never longer than a day; one that ends further ahead was set by a clock that ran ahead.
    if (rest && now < rest.until && rest.until - now <= LOOKUP_DAY_PAUSE_MS) return;
    const skip = new Set([...listed].filter((calId) => pulling(calId)));
    const handled = new Set<string>();
    let places = LOOKUPS_PER_CYCLE;
    while (places > 0) {
      const wanted = (await cache.wantedLookups(accountId, places, now, LOOKUP_BOUNDS, [...skip]).catch(() => [])).filter((w) => !handled.has(`${w.calId}\n${w.uid}`));
      if (wanted.length === 0) return;
      const before = places;
      for (const w of wanted) {
        // A calendar whose question failed earlier in this page: left for the next cycle, without taking a place.
        if (skip.has(w.calId)) continue;
        if (places === 0) return;
        places--;
        handled.add(`${w.calId}\n${w.uid}`);
        if (await this.answerLookup(accountId, target, cache, listed, w, now, skip)) return;
      }
      // A page that took no place cannot be followed by one that does: the next would bring the same questions.
      if (places === before) return;
    }
  }

  /** One question of `answerLookups`; true where the provider asked for a pause, which ends the account's questions. */
  private async answerLookup(
    accountId: string,
    target: IPimTarget,
    cache: PimCacheRepository,
    listed: ReadonlySet<string>,
    w: { calId: string; uid: string; attempts: number; askedAt: number },
    now: number,
    failed: Set<string>
  ): Promise<boolean> {
    if (!target.lookUpEvents) return true;
    // Taken as proof here, before the target is asked, also for the device: EventKit lists no calendar where it may
    // not read, so a revoked permission proves its questions deleted (F3 of the first review). The same as `main`:
    // a question has only anchors without a row, which `main` drops as well, and the rows of a calendar no longer
    // listed stay in the cache (`replaceCalendars` deletes no event), so the other anchors keep theirs.
    if (!listed.has(w.calId)) {
      await this.store(() => cache.settleLookup(accountId, w.calId, w.uid, "gone", now));
      return false;
    }
    const unanswered = { tried: true as const, until: now + lookupPauseMs(w.attempts + 1, now - w.askedAt) };
    let answer: EventLookupResult;
    try {
      answer = await target.lookUpEvents(w.calId, [w.uid]);
    } catch (e) {
      const throttle = lookupThrottle(e);
      if (throttle) {
        const streak = (this.lookupRests.get(accountId)?.streak ?? 0) + 1;
        const own = Math.min(LOOKUP_REST_MAX_MS, LOOKUP_FIRST_PAUSE_MS * 2 ** Math.min(streak - 1, 20));
        const until = now + Math.max(own, Math.min(throttle.askedMs, LOOKUP_DAY_PAUSE_MS));
        this.lookupRests.set(accountId, { until, streak });
        await this.store(() => cache.restLookups(accountId, until, now, LOOKUP_BOUNDS));
        return true;
      }
      await this.store(() => cache.settleLookup(accountId, w.calId, w.uid, unanswered, now));
      failed.add(w.calId);
      return false;
    }
    this.lookupRests.delete(accountId);
    const events = answer.found.find((f) => f.uid === w.uid)?.events;
    const outcome = events ? { found: inheritSeriesTitles(events) } : answer.gone.includes(w.uid) ? ("gone" as const) : unanswered;
    await this.store(() => cache.settleLookup(accountId, w.calId, w.uid, outcome, now));
    return false;
  }

  /**
   * Reads again the objects whose timed rows were stored before the cache knew the zone they were read in
   * (`unzonedEventObjects`), at most `UNZONED_READS_PER_CYCLE` of a calendar per cycle in one request, and writes their
   * rows back in this zone. Until then those rows are not judged (`readHere` in the entry reconcile). An object the
   * server does not give back keeps its rows, marked as read in a zone not known; it is asked twice more, each time
   * at a full refresh of its calendar (`marked`), then the mark stays.
   *
   * A request that fails as a whole changes no row (review 2026-12-30, F6): the next cycle asks half as many, down
   * to one object; an object that fails a request on its own twice, in a calendar where a request went through in
   * this run, is left out for the run of this worker, so it does not hold the others back. From the third failed cycle in a row the calendar waits before it asks again (five
   * minutes, doubling, at most six hours), and never sooner than a server's `Retry-After`. A request that succeeds
   * asks as many as before again.
   */
  private async readUnzonedAgain(accountId: string, calId: string, target: IPimTarget, cache: PimCacheRepository, full: boolean, now: number): Promise<void> {
    if (!target.readEventObjects) return;
    const key = `${accountId} ${calId}`;
    const state = this.rereads.get(key) ?? { size: UNZONED_READS_PER_CYCLE, succeeded: false, failures: 0, notBefore: 0, strikes: new Map<string, number>(), skip: new Set<string>() };
    this.rereads.set(key, state);
    if (now < state.notBefore) return;
    const objects = await cache.unzonedEventObjects(accountId, calId, state.size, { marked: full, skip: [...state.skip] }).catch(() => []);
    if (objects.length === 0) return;
    const wanted = objects.map((o) => ({ href: o.href, rangeStartTs: o.firstStartTs - WALL_CLOCK_SPREAD_MS, rangeEndTs: o.lastStartTs + WALL_CLOCK_SPREAD_MS + 1 }));
    let read: ReadEventObjectsResult;
    try {
      read = await target.readEventObjects(calId, wanted);
    } catch (e) {
      state.failures++;
      // Alone and failing, while a request of this calendar went through in this run: the object, not the server.
      if (wanted.length === 1 && state.succeeded) {
        const href = wanted[0]!.href;
        const strikes = (state.strikes.get(href) ?? 0) + 1;
        state.strikes.set(href, strikes);
        if (strikes >= UNZONED_STRIKES) state.skip.add(href);
      }
      state.size = Math.max(1, Math.floor(wanted.length / 2));
      const asked = (e as { retryAfterMs?: unknown }).retryAfterMs;
      const serverPause = typeof asked === "number" && asked > 0 ? asked : 0;
      const ownPause = state.failures >= UNZONED_FAILURES_BEFORE_PAUSE ? Math.min(UNZONED_PAUSE_MAX_MS, UNZONED_PAUSE_MS * 2 ** (state.failures - UNZONED_FAILURES_BEFORE_PAUSE)) : 0;
      if (serverPause > 0 || ownPause > 0) state.notBefore = now + Math.max(serverPause, ownPause);
      return;
    }
    state.size = UNZONED_READS_PER_CYCLE;
    state.succeeded = true;
    state.failures = 0;
    state.notBefore = 0;
    const found = new Map(read.found.map((f) => [f.href, f.events]));
    for (const w of wanted) {
      const events = found.get(w.href);
      await this.store(() => (events ? cache.replaceObjectRows(accountId, calId, w.href, inheritSeriesTitles(events)) : cache.markZoneUnknown(accountId, calId, w.href)));
    }
  }

  private waitingOn(key: string, now: number): string | null {
    const retry = this.retries.get(key);
    return retry && retry.notBefore > now ? retry.message : null;
  }

  /**
   * A refusal moves the account's plan on (`PIM_REFUSED_RETRY_MS`). One that
   * came before the planned time (a refresh by hand) leaves the plan as it
   * is; a new sign-in starts it over.
   */
  private async planRefusal(accountId: string, revision: string | null): Promise<void> {
    const now = this.clock();
    this.planCleared.delete(accountId);
    this.retries.delete(accountId);
    const plan = await this.planOf(accountId, now);
    const refusals = !plan || plan.revision !== revision ? 1 : plan.next <= now ? plan.refusals + 1 : null;
    if (refusals === null) return;
    const next: PimSignInPlan = { refusals, next: now + pimRefusedRetryDelayMs(refusals), revision };
    this.plans.set(accountId, next);
    await this.opts.cache.setSignInPlan(accountId, next).catch(() => {});
  }

  /**
   * An account's plan: this run's where it made one (it is the newest; the
   * stored one may be older, when writing it failed), else the stored one. A
   * plan never waits longer than its own step from now: a clock set back would
   * otherwise stretch the wait without end (second review, follow-up 3). The
   * shortened plan is kept, so its time stands and comes due.
   */
  private async planOf(accountId: string, now: number): Promise<PimSignInPlan | null> {
    const plan = this.plans.get(accountId) ?? (await this.opts.cache.signInPlan(accountId).catch(() => null));
    if (!plan) return null;
    const longest = now + pimRefusedRetryDelayMs(plan.refusals);
    if (plan.next <= longest) return plan;
    const shortened = { ...plan, next: longest };
    this.plans.set(accountId, shortened);
    await this.opts.cache.setSignInPlan(accountId, shortened).catch(() => {});
    return shortened;
  }

  /** The account was asked in this run: its stored state is current. True when that is news for the views. */
  private confirm(accountId: string): boolean {
    return this.opts.cache.confirmFailures(accountId);
  }

  /** A cache write, marked as one: see `PimCacheWriteError`. */
  private async store<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (e) {
      throw new PimCacheWriteError(e);
    }
  }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    // What the last run stored is not what this run found (finding
    // 2026-12-18): until an account has been asked once, its stored failure is
    // not shown as current. The first cycle asks every account, parked or not.
    this.holdBack();
    this.lastTickAt = this.clock();
    this.timer = setInterval(() => void this.tick(), this.opts.intervalMs ?? DEFAULT_INTERVAL_MS);
    // Errors kept by an older version may quote a stored secret's start.
    void Promise.resolve().then(() => this.opts.cache.scrubStoredErrors()).catch(() => {});
    void this.runCycle("start");
  }

  /** Failed lookups of each account's sign-in, in a row (`SignInLookupStreak`). */
  private lookupStreak = new SignInLookupStreak();

  /** When the timer last fired (or the worker started): the clock a gap is measured against. */
  private lastTickAt = 0;

  /**
   * One timer tick. A tick long after the previous one is a return — the same
   * rule as the phone's return to the front (`recheck`), read here from the
   * clock so both shells see it alike, also where no event says so (a desktop
   * waking from sleep).
   */
  private async tick(): Promise<void> {
    const now = this.clock();
    const gap = now - this.lastTickAt;
    this.lastTickAt = now;
    if (gap > PIM_RESUME_GAP_INTERVALS * (this.opts.intervalMs ?? DEFAULT_INTERVAL_MS)) {
      await this.resume();
      return;
    }
    await this.runCycle("timer");
  }

  /**
   * Holds back what the last run stored until each account was asked — at
   * most `PIM_HOLD_BACK_MAX_MS`; if no cycle has finished by then, the views
   * are told, so the stored failure is shown again (review F8).
   */
  private holdBack(): void {
    this.opts.cache.holdBackFailures({ until: this.clock() + PIM_HOLD_BACK_MAX_MS, now: () => this.clock() });
    this.cyclesSinceHold = 0;
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      if (this.cyclesSinceHold === 0 && !this.stopped) this.opts.onDataChanged?.();
    }, PIM_HOLD_BACK_MAX_MS);
  }

  /**
   * A return: the stored failures are held back and every account that waits
   * out a pause is asked now — the ones parked on a refused sign-in follow
   * their plan. A return during a cycle queues one right after it, never
   * rides along: the running cycle may have asked an account before the hold
   * began (review F9).
   */
  private async resume(): Promise<void> {
    try {
      this.opts.onResume?.();
    } catch (e) {
      console.warn("[PimWorker] onResume failed", e);
    }
    this.holdBack();
    this.askWaiting = true;
    if (this.running) {
      this.pendingTrigger = true;
      return;
    }
    await this.runCycle("resumed");
  }

  stop(): void {
    this.stopped = true;
    this.nextGeneration();
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** Manual refresh ("Jetzt aktualisieren" / opening the calendar tab). A trigger
   * during a running cycle is queued and drained when that cycle ends.
   *
   * A manual trigger also gives every parked account one more go (N1/S2): the
   * user asking is exactly the moment to stop assuming the sign-in is still
   * dead — they may have just repaired it elsewhere.
   *
   * `afterWrite`: the request follows a write Plainva just made at a provider.
   * No running cycle can answer it — whatever that cycle has read, it may have
   * read before the write landed, and a cycle that lands with the event missing
   * took it off the screen again until the next timer (issue 119). It always
   * gets a cycle of its own.
   *
   * `automatic`: nobody asked — a screen opened, the device's store changed.
   * It asks every account a hand would, except the ones resting on a refused
   * sign-in: their plan decides (review H1), and thirty screens opened in an
   * hour are not thirty requests to a service that said no. Nothing is held
   * back for it: what the screen showed before stays on it. */
  async triggerImmediate(opts: { afterWrite?: boolean; automatic?: boolean } = {}): Promise<void> {
    if (opts.automatic) {
      // Pauses that may pass are asked, as a hand would; refused sign-ins are
      // not (no `retryParked`). The running cycle answers it as it answers a
      // hand: before it has decided whom to skip, or when it skipped nobody.
      if (this.running) {
        const early = !opts.afterWrite && this.clock() - this.cycleStartedAt <= TRIGGER_COALESCE_MS;
        if (early && this.ridesAlong()) {
          if (!this.flagsTaken) this.askWaiting = true;
          this.coalesced++;
          return;
        }
        this.askWaiting = true;
        this.pendingTrigger = true;
        return;
      }
      this.askWaiting = true;
      await this.runCycle("automatic");
      return;
    }
    if (this.running) {
      // The cycle that just began answers this request (TRIGGER_COALESCE_MS) —
      // provided it also gives parked accounts their go, which is half of what
      // a manual refresh promises. Before the cycle has decided whom to skip,
      // the request simply rides along (`retryParked` is read at that point);
      // afterwards only a cycle that skipped nobody may swallow it.
      const early = !opts.afterWrite && this.clock() - this.cycleStartedAt <= TRIGGER_COALESCE_MS;
      if (early && this.ridesAlong()) {
        if (!this.flagsTaken) this.retryParked = true;
        this.coalesced++;
        return;
      }
      this.retryParked = true;
      this.pendingTrigger = true;
      return;
    }
    this.retryParked = true;
    await this.runCycle("manual");
  }

  /**
   * The app came back to the front (the phone): what was stored before it
   * went away is held back until each account has been asked again, and the
   * cycle that asks them runs now (`resume`). An account parked on a refused
   * sign-in is not knocked on for it (review H1): its plan decides.
   */
  async recheck(): Promise<void> {
    await this.resume();
  }

  private clock(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  get windowRange(): { startTs: number; endTs: number } {
    const now = this.opts.now ? this.opts.now() : Date.now();
    return pimWindowRange(now, this.opts.windowPastDays ?? PIM_WINDOW_PAST_DAYS, this.opts.windowFutureDays ?? PIM_WINDOW_FUTURE_DAYS);
  }

  /** Whether the running cycle skipped a parked account: null = not decided yet. */
  private parkedSkipped: boolean | null = null;

  /**
   * Whether the running cycle has read the trigger flags (`retryParked`,
   * `askWaiting`). Between that read and the decision whom to skip lie
   * awaits: a trigger there can neither set a flag this cycle still reads nor
   * know that nobody will be skipped, so it is queued (review B-2; before, it
   * set a flag only the next cycle read, and a hand waited for the timer).
   */
  private flagsTaken = false;

  /** A trigger now is answered by the running cycle: its flags are still unread, or it skipped nobody. */
  private ridesAlong(): boolean {
    return !this.flagsTaken || this.parkedSkipped === false;
  }

  private async runCycle(cause: PimCycleCause): Promise<void> {
    if (this.running || this.stopped) return;
    this.running = true;
    this.cycleStartedAt = this.clock();
    this.coalesced = 0;
    this.parkedSkipped = null;
    this.flagsTaken = false;
    const gen = this.nextGeneration();
    const { cache, buildTarget } = this.opts;
    let hadError: boolean;
    let firstError: string | undefined;
    let wroteData = false;
    let report: PimCycleAccount[];
    this.opts.onStatusChange?.("syncing");
    try {
      // Once per run, before anything reads the cache: rows of accounts that no
      // longer exist are dead weight today and would surface as ghost entries
      // the day a query stops filtering by account (finding 2026-07-30). A
      // failure here is never worth losing a cycle over.
      if (!this.pruned) {
        this.pruned = true;
        await cache.pruneOrphanedRows().catch(() => {});
      }
      const enabled = (await cache.listAccounts()).filter((a) => a.enabled);
      // Capture before constructing targets. A late failure from an old login
      // must never claim the revision of a newly saved login.
      const revisions = new Map(await Promise.all(enabled.map(async (account) => [
        account.id, await this.opts.accountAuthRevision?.(account).catch(() => undefined),
      ] as const)));
      /**
       * An account whose last failure was an ANSWER is skipped (N1/S2).
       *
       * A revoked or expired sign-in does not heal by being asked again: it
       * spends a connection, its timeouts and its retries, and fails the same
       * way every cycle — forever, on a phone that is paying for those rounds.
       * Its state stays exactly as it is, so the account keeps saying what is
       * wrong; only the pointless network trip is gone.
       *
       * Four things bring it back: a manual refresh (the user asking is reason
       * enough to try), a fresh sign-in revision, even in a closed vault, the
       * first cycle of a run, and the end of its pause — doubling from one
       * interval up to `PIM_RETRY_CAP_MS`, as for every other failure (finding
       * 2026-12-18: a parked account was asked neither at start nor ever on
       * the timer, so one wrongly read failure stood until someone opened a
       * view). A row from before this column existed reads as unknown and is
       * retried — an upgrade must never park a working account.
       *
       * "An answer" means the SIGN-IN said no (E7). The stored verdict alone
       * is not enough: `fatal` is also what a 403 on one calendar, a 404 or an
       * unrecognised sentence got, and older builds parked on all of them —
       * and on a request that was never answered (finding 2026-09-24). Reading
       * the text again releases every such account on the first cycle after
       * the update.
       */
      // Read HERE, not at the top of the cycle: a manual trigger that arrives
      // while the accounts are still being listed rides along with this cycle
      // (see triggerImmediate), and its half of the promise is this flag.
      const retryParked = this.retryParked;
      this.retryParked = false;
      const askWaiting = retryParked || this.askWaiting;
      this.askWaiting = false;
      this.flagsTaken = true;
      const parkedAt = this.clock();
      // Accounts whose last attempt was a refused sign-in: asked, they get one
      // request, not a second after a moment (`signInRefusedBefore`).
      const refusedBefore = new Set<string>();
      const parkedIds = await Promise.all(
        enabled.map(async (a) => {
          const st = await cache.getScopeState(a.id, "account").catch(() => null);
          const revision = revisions.get(a.id);
          // The verdict the run kept decides (review B-1), the text only for a row of an older build.
          if (!keptSignInRefused(st)) return null;
          // A fresh sign-in is asked at once, plan or not.
          if (revision && revision !== st?.authRevision) {
            this.retries.delete(a.id);
            return null;
          }
          refusedBefore.add(a.id);
          if (retryParked) return null;
          // A refusal stored by a build without a plan is asked once now,
          // which makes its plan; otherwise the plan decides (review H1).
          const plan = await this.planOf(a.id, parkedAt);
          return !plan || plan.next <= parkedAt ? null : a.id;
        })
      );
      const parked = new Set(parkedIds.filter((id): id is string => id !== null));
      // An account whose last attempts failed for a reason that may pass is
      // left alone until its pause is over — unless the person asked.
      const cycleNow = this.clock();
      const waiting = new Map<string, string>();
      if (!askWaiting) {
        for (const a of enabled) {
          const message = parked.has(a.id) ? null : this.waitingOn(a.id, cycleNow);
          if (message !== null) waiting.set(a.id, message);
        }
      }
      const accounts = enabled.filter((a) => !parked.has(a.id) && !waiting.has(a.id));
      // "Skipped" covers both: a manual refresh promises to ask everyone, and
      // a cycle that left an account out for either reason cannot answer it.
      this.parkedSkipped = parked.size > 0 || waiting.size > 0;
      const parkedMessage = this.opts.parkedMessage ?? "sign-in required";
      // What the cycle says about each enabled account, in account order: the
      // ones it does not ask keep saying what is wrong with them. Saying "ok"
      // would read as though their calendars were fresh. NOT an early return
      // when nobody is left to ask: the tail below drains a manual trigger
      // that arrived mid-cycle, and dropping that would make "refresh" a no-op
      // exactly when the user is trying to get out of this state.
      const errors = new Map<string, string>();
      const stats = new Map<string, PimCycleAccount>();
      for (const a of enabled) {
        stats.set(a.id, { provider: a.provider, events: 0 });
        if (parked.has(a.id)) {
          stats.get(a.id)!.skipped = "parked";
          errors.set(a.id, enabled.length === 1 ? parkedMessage : `${a.label}: ${parkedMessage}`);
          // Its refusal is the provider's answer and stays current until the
          // plan asks again: held back after a start or a return, it would
          // read as fresh for hours.
          if (this.confirm(a.id)) wroteData = true;
        } else if (waiting.has(a.id)) {
          stats.get(a.id)!.skipped = "waiting";
          stats.get(a.id)!.error = waiting.get(a.id);
          errors.set(a.id, `${a.label}: ${waiting.get(a.id)}`);
        }
      }
      report = enabled.map((a) => stats.get(a.id)!);
      // An account that is gone or switched off takes its rows out of every
      // view: that is a change, once.
      for (const id of [...this.seen.keys()]) {
        if (enabled.some((a) => a.id === id)) continue;
        this.seen.delete(id);
        wroteData = true;
      }
      // Accounts refresh CONCURRENTLY. They share nothing but the cache, and
      // every write inside is scoped to one account, so there is no order to
      // preserve between them — while sequentially a single slow or dead
      // account held up every account behind it. An expired sign-in is the bad
      // case: it spends its timeouts and retries before failing, and the next
      // account's calendars only appear afterwards ("the second calendar takes
      // forever", finding 2026-07-30).
      for (let i = 0; i < accounts.length; i += ACCOUNT_CONCURRENCY) {
        if (gen !== this.generation) return; // stopped/superseded mid-cycle
        const batch = accounts.slice(i, i + ACCOUNT_CONCURRENCY);
        const settled = await Promise.all(
          batch.map(async (account) => {
            const stat = stats.get(account.id)!;
            try {
              const target = await buildTarget(account);
              if (!target) return this.confirm(account.id);
              if (refusedBefore.has(account.id)) target.signInRefusedBefore?.();
              const done = await this.refreshAccount(account, target, gen, askWaiting);
              stat.events = done.events;
              if (done.calendarErrors.length > 0) stat.calendarErrors = done.calendarErrors.length;
              const taskListErrors = done.taskListErrors ?? [];
              if (taskListErrors.length > 0) {
                stat.taskListErrors = taskListErrors.length;
                stat.taskListError = taskListErrors[0];
              }
              const firstFailure = done.calendarErrors[0] ?? taskListErrors[0];
              if (firstFailure !== undefined) errors.set(account.id, `${account.label}: ${firstFailure}`);
              if (!done.superseded) this.retries.delete(account.id);
              this.lookupStreak.ended(account.id);
              if (!done.superseded && !this.planCleared.has(account.id)) {
                this.planCleared.add(account.id);
                this.plans.delete(account.id);
                await cache.setSignInPlan(account.id, null).catch(() => this.planCleared.delete(account.id));
              }
              const shown = done.superseded ? false : this.confirm(account.id);
              return done.wrote || shown;
            } catch (e) {
              if (gen !== this.generation) return false;
              let msg = messageOf(e);
              // The sign-in is the one thing that parks (E7). A failed write
              // to the local cache is never it, whatever its text contains.
              const cacheWrite = e instanceof PimCacheWriteError;
              let judged = cacheWrite ? undefined : judgeSignIn(e);
              if (judged?.reason === "lookup") {
                // The stored sign-in could not be read. Once is a moment (a
                // keychain not awake yet): the account is asked again after its
                // pause, and the views keep what they showed. For a long row of
                // them it is said, as what it is (`SIGN_IN_UNREADABLE`).
                this.noteFailure(account.id, msg);
                stat.signIn = judged;
                stat.error = msg;
                if (!this.lookupStreak.failed(account.id, this.clock())) return false;
                msg = `${SIGN_IN_UNREADABLE}: ${msg}`;
                judged = judgeSignIn(msg);
              } else {
                this.lookupStreak.ended(account.id);
              }
              const signIn = judged?.verdict === "rejected";
              if (judged && judged.verdict !== "unknown") stat.signIn = judged;
              // A failed sign-in is an answer however its sentence classifies
              // otherwise — a verdict of "transient" would leave it neither
              // parked nor paused, asked every cycle for good.
              const kind: SyncErrorKind = cacheWrite ? "transient" : signIn ? "fatal" : classifySyncError(e);
              await cache
                .recordScopeFailure(account.id, "account", { lastError: msg, lastErrorKind: kind, lastErrorVerdict: judged?.verdict ?? "unknown", authRevision: revisions.get(account.id) ?? null })
                .catch(() => {});
              // A refused sign-in follows its stored plan (`parked` above,
              // review H1); every other failure pauses in memory. An
              // unreadable sign-in has had its pause noted with the lookup.
              if (signIn) await this.planRefusal(account.id, revisions.get(account.id) ?? null);
              else if (judged?.reason !== "unreadable") this.noteFailure(account.id, msg);
              stat.error = msg;
              errors.set(account.id, `${account.label}: ${msg}`);
              // The failure is now on the account's row: news once, not
              // every time the same failure comes back.
              const shown = this.confirm(account.id);
              return this.settle(account.id, new Map([["failed", msg], ...(await this.accountParts(account))])) || shown;
            }
          })
        );
        for (const wrote of settled) wroteData = wrote || wroteData;
      }
      // Report the first failure in ACCOUNT order: which one lost the race must
      // not decide what the status bar says.
      firstError = enabled.map((a) => errors.get(a.id)).find(Boolean);
      hadError = firstError !== undefined;
    } finally {
      this.running = false;
    }
    if (gen !== this.generation) return;
    this.cyclesSinceHold++;
    try {
      this.opts.onCycle?.({ cause, ms: this.clock() - this.cycleStartedAt, wroteData, hadError, coalesced: this.coalesced, accounts: report });
    } catch {
      /* diagnostics are best effort */
    }
    if (wroteData) this.opts.onDataChanged?.();
    this.opts.onStatusChange?.(hadError ? "error" : "idle", firstError);
    // Drain a manual trigger that arrived mid-cycle (never a silent no-op).
    if (this.pendingTrigger && !this.stopped) {
      this.pendingTrigger = false;
      void this.runCycle("queued");
    }
  }

  /**
   * One account's cycle. THROWS for a failure of the account itself — the
   * listing, a write to the cache, a sign-in that died mid-cycle; the caller
   * records the verdict. Failures of single calendars come back in
   * `calendarErrors` and cost only those calendars.
   */
  private async refreshAccount(
    account: PimAccountRow,
    target: IPimTarget,
    gen: number,
    askEveryone: boolean
  ): Promise<{ wrote: boolean; events: number; calendarErrors: string[]; taskListErrors?: string[]; superseded: boolean }> {
    const { cache } = this.opts;
    const { startTs, endTs } = this.windowRange;
    // The signal of this cycle; a cycle already superseded hands on one that is aborted.
    const cycleSignal = gen === this.generation ? this.cycleAbort.signal : AbortSignal.abort();
    let eventCount = 0;
    const calendarErrors: string[] = [];
    // A superseded cycle reports nothing: the cycle that replaces it does.
    const stoppedHere = () => ({ wrote: false, events: eventCount, calendarErrors, superseded: true });
    const before = this.seen.get(account.id);
    const parts = new Map<string, string>(await this.accountParts(account));
    /** A part this cycle did not look at keeps what it was: the cache kept it too. */
    const keep = (key: string) => {
      const was = before?.get(key);
      if (was !== undefined) parts.set(key, was);
    };

    // ONE collection listing per cycle. CalDAV reminder lists arrive in the same
    // listing as the calendars and are told apart here — a VTODO-only collection
    // must never reach the calendar picker (issue #34).
    const collections = await target.listCalendars();
    if (gen !== this.generation) return stoppedHere();
    await this.store(() => cache.replaceCalendars(account.id, eventCalendarsOf(collections)));
    // How THIS device reached the account (GitHub issue 174): a row connected
    // before it was recorded gets it on its first successful fetch, and from
    // then on it decides which rows are one account. Only this device's own
    // entry is written, from the row's current value, so another device's
    // entry and an import that ran meanwhile stay (see confirmedAccess.ts).
    // Best effort — a row without it is only compared more strictly.
    const access = target.confirmedAccess?.();
    if (access && this.opts.deviceId) {
      await Promise.resolve()
        .then(() => this.opts.deviceId!())
        .then((device) => cache.updateAccountConfigValue(account.id, CONFIRMED_ACCESS_KEY, (current) => {
          const map = confirmedAccessOf({ [CONFIRMED_ACCESS_KEY]: current });
          const next = withOwnConfirmedAccess(map, device, access);
          return sameConfirmedAccess(map, next) ? undefined : next;
        }))
        .catch(() => {});
    }

    // Pull the selected calendars CONCURRENTLY (network-bound), in small batches,
    // then apply the writes serially (SQLite is a single writer). A windowed full
    // refresh has no reconcile state to corrupt, so parallel pulls are safe; this
    // is the main per-cycle cost, so it drives the "faster sync" win.
    const calendars = await cache.listCalendars(account.id);
    // Names, colours and the selection (a calendar switched on or off in the
    // settings changes nothing the provider says, but every view).
    parts.set("calendars", JSON.stringify(calendars));
    const selected = calendars.filter((c) => c.selected);
    const PULL_CONCURRENCY = 4;
    const supportsDelta = typeof target.pullEventsDelta === "function";
    // The worker's OWN clock, not the wall clock: the window range already
    // uses it, and two time sources in one cycle would age the cursor against
    // a different "now" than the events it guards.
    const now = this.opts.now ? this.opts.now() : Date.now();
    // The zone this cycle reads floating times in: a calendar last read fully in another goes full now (`needsFullRefresh`).
    // Only where times can float (CalDAV): a provider of instants reads the same in every zone (review 2026-12-30, F13).
    const zone = hasFixedTimes(account.provider) ? undefined : deviceZone();
    type Pulled = {
      calId: string;
      /** Full refresh: replace the window. Delta: upsert + the named deletions. */
      full: boolean;
      events?: PimEvent[];
      deletedUids?: string[];
      deletedHrefs?: string[];
      /** Delta: resources read anew, whose earlier rows the step replaces (`PullEventsDeltaResult.replacedHrefs`). */
      replacedHrefs?: string[];
      /** Full refresh: objects listed but not read this time, whose rows stay (`PullEventsResult.keptHrefs`). */
      keptHrefs?: string[];
      /** What to store; `null` drops the cursor so the next cycle re-anchors.
       * Required, not optional: every path must say so out loud, because
       * leaving it out at the write site would mean "keep the old one". */
      cursor: string | null;
      error?: string;
      /** The verdict for `error`, and whether it was the sign-in that failed. */
      kind?: SyncErrorKind;
      signIn?: boolean;
      /** The sign-in verdict, kept with the failure (review B-1). */
      verdict?: SignInVerdict;
      /** The failed pull itself: a refused sign-in is the account's failure, judged on it. */
      cause?: unknown;
    };
    const calKey = (calId: string) => `${account.id}\n${calId}`;
    // A calendar whose pull keeps failing waits out its own pause (E7): it
    // keeps what the cache holds, keeps saying why, and the calendars beside
    // it are pulled as if it were not there.
    const due = selected.filter((cal) => {
      const waitingOn = askEveryone ? null : this.waitingOn(calKey(cal.id), now);
      if (waitingOn !== null) {
        calendarErrors.push(waitingOn);
        keep(`events:${cal.id}`);
      }
      return waitingOn === null;
    });
    const pulled: Pulled[] = [];
    for (let i = 0; i < due.length; i += PULL_CONCURRENCY) {
      if (gen !== this.generation) return stoppedHere();
      const batch = due.slice(i, i + PULL_CONCURRENCY);
      const settled = await Promise.all(
        batch.map(async (cal): Promise<Pulled> => {
          const scope = `events:${cal.id}`;
          const stored = decodeEventCursor((await cache.getScopeState(account.id, scope).catch(() => null))?.cursor);
          const full = needsFullRefresh(stored, now, supportsDelta, FULL_REFRESH_MAX_AGE_MS, zone);
          try {
            if (full) {
              // Seed the cursor BEFORE the listing, so a change landing during
              // it is caught next cycle rather than dropped in the gap — the
              // file sync's rule, and the reason a delta may not start "after"
              // a refresh. Seeding must never cost the refresh itself.
              let token: string | null = null;
              if (target.pullEventsDelta) {
                token = await target
                  .pullEventsDelta(cal.id, null, startTs, endTs)
                  .then((r) => r.nextCursor)
                  .catch(() => null);
              }
              const { events, keptHrefs } = await target.pullEvents(cal.id, startTs, endTs, { signal: cycleSignal });
              // A series occurrence without its own title borrows the series'
              // (S8). Applied here rather than in each adapter: this is where
              // every provider's rows converge, so a future adapter cannot forget
              // it, and both shells run this worker.
              return {
                calId: cal.id,
                full: true,
                events: inheritSeriesTitles(events),
                keptHrefs,
                cursor: token ? encodeEventCursor({ token, fullAt: now, zone }) : null,
              };
            }
            const res = await target.pullEventsDelta!(cal.id, stored!.token, startTs, endTs, { signal: cycleSignal });
            return {
              calId: cal.id,
              full: false,
              events: inheritSeriesTitles(res.events),
              deletedUids: res.deletedUids,
              deletedHrefs: res.deletedHrefs,
              replacedHrefs: res.replacedHrefs,
              cursor: encodeEventCursor({ token: res.nextCursor, fullAt: stored!.fullAt, zone: stored!.zone }),
            };
          } catch (e) {
            // One calendar failing (permissions, transient 5xx) must not lose the
            // account's other calendars — record, continue, surface at the end.
            // The cursor goes with it: a rejected or expired token must not park
            // the calendar on a feed it can no longer follow, so the next cycle
            // is a full refresh and heals itself.
            return { calId: cal.id, full, cursor: null, error: messageOf(e), kind: classifySyncError(e), signIn: isSignInFailure(e), verdict: signInVerdict(e), cause: e };
          }
        })
      );
      pulled.push(...settled);
    }
    if (gen !== this.generation) return stoppedHere();
    // An account removed while its calendars were read gets nothing written:
    // a pull may take long (objects waiting for the expansion worker), and
    // what it brings belongs to nobody now.
    if (!(await cache.listAccounts()).some((row) => row.id === account.id)) return stoppedHere();
    // The failures first: they are bookkeeping only, and recording them must
    // not depend on a write further down getting through.
    // The refused pull itself, not its kept (cut) text: the account is judged
    // on what the provider said, status included (review B-1).
    let signInError: unknown;
    for (const r of pulled) {
      if (gen !== this.generation) return stoppedHere();
      if (!r.error) continue;
      keep(`events:${r.calId}`);
      calendarErrors.push(r.error);
      if (r.signIn) signInError = signInError ?? r.cause;
      else this.noteFailure(calKey(r.calId), r.error);
      await cache
        // `cursor` is what the pull decided, never coalesced here: a failed
        // step returns null, and null means "drop it" while `undefined`
        // would mean "keep it". Coalescing would hide that distinction.
        // Through `recordScopeFailure`, so the row keeps saying since when.
        .recordScopeFailure(account.id, `events:${r.calId}`, { cursor: r.cursor, lastError: r.error, lastErrorKind: r.kind ?? null, lastErrorVerdict: r.verdict ?? null })
        .catch(() => {});
    }
    for (const r of pulled) {
      if (gen !== this.generation) return stoppedHere();
      if (r.error) continue;
      // A write that fails here THROWS and ends the account's cycle as a
      // temporary failure. Each replace is one atomic step, so every calendar
      // not reached keeps exactly what it had; going on would only wait out
      // the same lock once per calendar.
      await this.store(async () => {
        if (r.full) await cache.replaceEventWindow(account.id, r.calId, startTs, endTs, r.events!, r.keptHrefs ?? []);
        else await cache.applyEventDelta(account.id, r.calId, r.events!, r.deletedUids ?? [], r.deletedHrefs ?? [], { hrefs: r.replacedHrefs ?? [], windowStartTs: startTs, windowEndTs: endTs }, now);
        await cache.setScopeState(account.id, `events:${r.calId}`, { cursor: r.cursor, lastError: null });
      });
      eventCount += r.events!.length;
      this.retries.delete(calKey(r.calId));
      const key = `events:${r.calId}`;
      if (r.full) parts.set(key, fingerprint(r.events!));
      else if (r.events!.length > 0 || (r.deletedUids?.length ?? 0) > 0 || (r.deletedHrefs?.length ?? 0) > 0 || (r.replacedHrefs?.length ?? 0) > 0) {
        // A feed names only what changed: anything it names is news. What
        // the window holds then is not known here, so the next full refresh
        // is compared against nothing and reports once.
        parts.set(key, `delta:${now}:${++this.deltaSeen}`);
      } else keep(key);
    }
    // Rows stored before the cache knew the zone of their times are read again, a few objects per calendar and cycle
    // (H2 of the first review of anker-nach-zonenwechsel): no pull writes a row before the window again.
    if (target.readEventObjects) {
      for (const r of pulled) {
        if (gen !== this.generation) return stoppedHere();
        if (!r.error) await this.readUnzonedAgain(account.id, r.calId, target, cache, r.full, now);
      }
    }
    // Anchors whose event has no row asked whether it is deleted (anker-loeschurteil-ohne-beleg): asked of the
    // provider here, a few per cycle, after the pulls, so a row the pull brought back has answered the question.
    if (target.lookUpEvents) {
      if (gen !== this.generation) return stoppedHere();
      await this.answerLookups(account.id, target, cache, new Set(eventCalendarsOf(collections).map((c) => c.id)), (calId) => this.waitingOn(calKey(calId), now) !== null, now);
    }
    // The task side runs whatever happened to the calendars (finding B2,
    // 19.10.): it used to sit behind the sign-in check below and behind every
    // calendar, so one failure there meant no task list was asked at all —
    // while a tick made in Plainva still reached the provider by its own way.
    // "Ticked here goes, ticked there does not" was the result, and nothing on
    // screen said why.
    const tasks = await this.refreshTaskLists(account, target, collections, gen, askEveryone, parts, keep);
    if (tasks === null) return stoppedHere();
    signInError = signInError ?? tasks.signInError;

    // A sign-in that died on a pull is the ACCOUNT's failure: every other
    // calendar and list would answer the same way next time. What did get
    // through is already stored; the caller parks the account.
    if (signInError !== undefined) throw signInError;
    await this.store(() =>
      cache.setScopeState(account.id, "account", {
        // No verdict on purpose: the account itself got through. A calendar
        // or task list that failed is named here as the account's summary
        // (the settings show this line) and carries its own verdict on its
        // own row; a row WITHOUT a verdict is how `listSyncProblems` tells
        // "one calendar" from "the account". On the clean path the repository
        // default (null) clears the previous verdict, which matters: a
        // cleared error that kept its kind would still read "fatal".
        lastError: calendarErrors[0] ?? tasks.errors[0] ?? null,
      })
    );
    // The failures as the views read them: one that passed is news as much
    // as one that came (the line above the calendar goes).
    parts.set("errors", JSON.stringify([calendarErrors, tasks.errors]));
    return { wrote: this.settle(account.id, parts), events: eventCount, calendarErrors, taskListErrors: tasks.errors, superseded: false };
  }

  /**
   * The account's task lists and the tasks of every selected one. Each list
   * stands on its own, like a calendar (E7): a list that fails keeps what the
   * cache holds, records why on its own row (`tasks:<list>`, which the line
   * above the task views reads), waits out its own pause, and the lists
   * beside it are pulled as if it were not there. Only a failed write to the
   * local cache still ends the account's cycle — as it does for calendars.
   *
   * Returns null when the cycle was superseded.
   */
  private async refreshTaskLists(
    account: PimAccountRow,
    target: IPimTarget,
    collections: PimCalendar[],
    gen: number,
    askEveryone: boolean,
    parts: Map<string, string>,
    keep: (key: string) => void
  ): Promise<{ errors: string[]; signInError?: unknown } | null> {
    const { cache } = this.opts;
    const errors: string[] = [];
    let signInError: unknown;
    // Task lists: a failure here used to be swallowed (`.catch(() => null)`),
    // which silently meant "this account has no task lists" — for good, and
    // without a word to the user (issue #34). Now the previously known lists
    // stay put and the reason is recorded, with its verdict and without
    // touching the stamp of the last listing that got through.
    // The listing waits out its own pause like a list does: an account that
    // offers no task lists at all (a Google sign-in without the Tasks scope)
    // must not be asked - and turn the status red - every two minutes.
    const now = this.clock();
    const listingKey = `${account.id}\ntasklists`;
    const listingWaits = askEveryone ? null : this.waitingOn(listingKey, now);
    let lists: PimTaskList[] | null = null;
    if (listingWaits !== null) {
      errors.push(listingWaits);
    } else {
      try {
        lists = await target.listTaskLists(collections);
        await this.store(() => cache.setScopeState(account.id, "tasklists", { lastError: null }));
        this.retries.delete(listingKey);
      } catch (e) {
        if (e instanceof PimCacheWriteError) throw e;
        const msg = messageOf(e);
        errors.push(msg);
        if (isSignInFailure(e)) signInError = e;
        else this.noteFailure(listingKey, msg);
        await cache.recordScopeFailure(account.id, "tasklists", { lastError: msg, lastErrorKind: classifySyncError(e), lastErrorVerdict: signInVerdict(e) }).catch(() => {});
      }
    }
    if (gen !== this.generation) return null;
    // A sign-in that the listing already refused refuses every list too.
    if (signInError !== undefined) return { errors, signInError };
    if (lists) {
      const fresh = lists;
      await this.store(() => cache.replaceTaskLists(account.id, fresh));
    }
    // Even when the listing failed: the lists known from before are still
    // selected, and their tasks can still be asked for.
    const listKey = (listId: string) => `${account.id}\ntasks\n${listId}`;
    const known = await cache.listTaskLists(account.id);
    parts.set("tasklists", JSON.stringify(known));
    for (const list of known) {
      if (gen !== this.generation) return null;
      if (!list.selected) continue;
      const waitingOn = askEveryone ? null : this.waitingOn(listKey(list.id), now);
      if (waitingOn !== null) {
        errors.push(waitingOn);
        keep(`tasks:${list.id}`);
        continue;
      }
      let pulled: PimTask[];
      try {
        pulled = (await target.pullTasks(list.id)).tasks;
      } catch (e) {
        if (gen !== this.generation) return null;
        const msg = messageOf(e);
        errors.push(msg);
        if (isSignInFailure(e)) signInError = signInError ?? e;
        else this.noteFailure(listKey(list.id), msg);
        await cache.recordScopeFailure(account.id, `tasks:${list.id}`, { lastError: msg, lastErrorKind: classifySyncError(e), lastErrorVerdict: signInVerdict(e) }).catch(() => {});
        keep(`tasks:${list.id}`);
        continue;
      }
      if (gen !== this.generation) return null;
      await this.store(async () => {
        await cache.replaceTasks(account.id, list.id, pulled);
        await cache.setScopeState(account.id, `tasks:${list.id}`, { lastError: null });
      });
      this.retries.delete(listKey(list.id));
      parts.set(`tasks:${list.id}`, fingerprint(pulled));
    }
    return { errors, ...(signInError !== undefined ? { signInError } : {}) };
  }
}
