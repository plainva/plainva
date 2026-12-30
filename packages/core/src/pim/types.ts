import type { PimEventSubstance } from "./eventSubstance.js";
import type { ConfirmedAccess } from "./confirmedAccess.js";

/**
 * PIM object sync (Gesamtplan PIM-Ausbau 2026-07-17): calendars and tasks
 * mirrored from external providers. This is a SEPARATE axis from the file
 * sync — objects are keyed by provider UID, live in cache tables of the index
 * DB (never as thousands of vault files), and only deliberately promoted
 * items become notes. The adapter contract mirrors the ISyncTarget philosophy
 * (injectable fetch, provider-agnostic shapes), but is object- not path-based.
 */

/**
 * Every provider there is, as a value: `providerCoverage.test.ts` reads it
 * and checks that each place that branches on the provider knows each one.
 * `device` is the phone's own calendar store (EventKit / CalendarContract,
 * 2026-09-04) — an account without a credential, held by the device.
 */
export const PIM_PROVIDER_IDS = ["caldav", "google", "microsoft", "device"] as const;
export type PimProviderId = (typeof PIM_PROVIDER_IDS)[number];

export interface PimCalendar {
  /** Provider-side calendar id (Google id, Graph id, CalDAV collection href). */
  id: string;
  name: string;
  /** Provider hex color when available (display tint). */
  color?: string;
  /** Primary/default calendar of the account. */
  primary?: boolean;
  /** CalDAV: the collection also stores VTODO items (task list capability). */
  supportsTasks?: boolean;
  /**
   * CalDAV: `false` for a collection that stores NO VEVENT — an Apple/Nextcloud
   * reminder list. Such a collection is a task list only and must never reach
   * the calendar picker: ticking it would make the worker run an event query
   * against a reminder list (issue #34). Undefined/true = event calendar, so
   * Google and Graph (whose calendars are always event calendars) need no flag.
   */
  supportsEvents?: boolean;
  /** Provider marks the calendar read-only for this user. */
  readOnly?: boolean;
}

/** Event calendars of a collection listing — see `PimCalendar.supportsEvents`. */
export function eventCalendarsOf(collections: PimCalendar[]): PimCalendar[] {
  return collections.filter((c) => c.supportsEvents !== false);
}

export interface PimEventTime {
  /** UTC instant in ms for timed events; for all-day events the UTC midnight
   * of `date` (kept filled so SQL range queries need one column pair). */
  ts: number;
  /** All-day events carry the civil date (YYYY-MM-DD) — a date must never
   * shift through timezone conversion. */
  date?: string;
}

/** iCal PARTSTAT-style participation status, provider-normalised. */
export type PimAttendeeStatus = "accepted" | "declined" | "tentative" | "needsAction";

export interface PimAttendee {
  name: string;
  email?: string;
  status: PimAttendeeStatus;
  /** True for the account user's own attendee entry. */
  self?: boolean;
  organizer?: boolean;
}

/**
 * One blocker of an event, as the event itself names it (K3).
 *
 * `href` is what CalDAV addresses an object by; `mode` says whether the blocker
 * is the opaque "Busy" placeholder or a copy with details — only the second
 * follows its event's title, place and description.
 */
export interface PimBlockRef {
  accountId: string;
  calendarId: string;
  uid: string;
  href?: string;
  mode?: "busy" | "details";
}

/**
 * What asking for events by uid found (`IPimTarget.lookUpEvents`). `found`: the event is there, with its row (a
 * series occurrence: with its series' master) wherever it lies, also outside the cache's window. `gone`: the provider
 * says it does not have it (404, 410, cancelled, no object with that UID in the calendar, an occurrence the series
 * lists as removed). A uid in neither list was not answered for and says nothing.
 */
export interface EventLookupResult {
  found: Array<{ uid: string; events: PimEvent[] }>;
  gone: string[];
}

/** One object to read again (`IPimTarget.readEventObjects`) and the range its rows are wanted for. */
export interface EventObjectRead {
  href: string;
  rangeStartTs: number;
  rangeEndTs: number;
}

/**
 * What reading objects again found. `found`: each object read, with its rows in the asked range (possibly none).
 * `gone`: the objects the server said it does not have (404, 410). One in neither list was not answered for.
 */
export interface ReadEventObjectsResult {
  found: Array<{ href: string; events: PimEvent[] }>;
  gone: string[];
}

export interface PimEvent {
  /** Instance key: the provider event/instance id; expanded recurrence
   * instances carry their own id (Google/Graph) or `uid#<recurrenceId>`
   * (CalDAV expansion). */
  uid: string;
  calendarId: string;
  title: string;
  start: PimEventTime;
  end: PimEventTime;
  allDay: boolean;
  location?: string;
  description?: string;
  /** Display names or addresses, provider-normalized. */
  attendees?: string[];
  /** Detailed attendees with their RSVP status — the "back-channel" that shows
   * who accepted/declined an invitation. `attendees` stays the plain name list
   * for compact display. */
  rsvps?: PimAttendee[];
  /** The account user's own RSVP status when they are an invited attendee
   * (drives the accept/decline buttons); undefined when they are the organiser
   * or not on the attendee list. */
  selfResponse?: PimAttendeeStatus;
  status?: "confirmed" | "tentative" | "cancelled";
  etag?: string;
  /** Master uid when this row is an expanded instance of a series. */
  seriesMaster?: string;
  /** RRULE text on series masters (display badge; expansion is provider- or
   * ical.js-side). */
  recurrence?: string;
  /** CalDAV object href (the write path addresses objects by href). */
  href?: string;
  /** Per-event colour override (CSS colour / hex), overriding the calendar
   * colour on the grid. CalDAV `COLOR` (RFC 7986) / Google `colorId` mapping. */
  color?: string;
  /** Stable provider-side id of the original event when this event is a
   * Plainva-created blocker in another calendar. */
  blockOf?: string;
  /**
   * The blockers of this event as the PROVIDER holds them (K3): the reverse of
   * `blockOf`, stored on the event itself so a blocker in a calendar that is
   * not shown can still be found. See `blockLinks.ts`.
   */
  blocks?: PimBlockRef[];
  /** Derived by the UI/cache consumer for originals; never written remotely. */
  blockedIn?: Array<{ accountId: string; calendarId: string; uid: string }>;
  /**
   * Minutes before the start at which the provider reminds, ascending and
   * de-duplicated (S9). The distinction between the two empty answers carries
   * meaning and must survive: `[]` is the event saying "remind me of NOTHING",
   * `undefined` is the event saying nothing at all — because it leans on the
   * calendar's own default, or because the provider does not expose one. A
   * reminder rule that falls back to a vault setting needs to tell those apart.
   */
  reminders?: number[];
  /** Whether the event blocks the calendar or leaves it free — CalDAV `TRANSP`,
   * Google `transparency`, Graph `showAs`. Absence means busy in all three
   * specs, so the adapters fill this in rather than leaving it open. */
  busy?: "busy" | "free";
  /** Join link of an online meeting, taken only from the field the provider
   * dedicates to it. Never guessed out of the location or the description. */
  meetingUrl?: string;
  /** Provider-side categories: Graph `categories`, CalDAV `CATEGORIES`. Google
   * Calendar has no equivalent — its colour is the closest thing, and that is
   * already `color`. */
  categories?: string[];
  /**
   * Google's status events (S24, plan P8b): a working location, focus time or
   * out-of-office entry. These are NOT appointments — nobody meets anybody at a
   * working location — so they get their own presentation rather than another
   * block in the grid.
   *
   * Only Google has them; Graph and CalDAV leave this open, and `undefined`
   * means "an ordinary event", never "unknown". Plainva reads them and never
   * writes them: creating an out-of-office entry has provider-side effects
   * (auto-decline of invitations) that a calendar view has no business
   * triggering as a side effect.
   */
  statusKind?: "workingLocation" | "focusTime" | "outOfOffice";
  /** For a working location: the place Google names — home, office or a text. */
  workingLocation?: string;
  /**
   * The device zone this row's instants were read in, where they depend on it (anker-nach-zonenwechsel,
   * 2026-12-30): a timed CalDAV time without a zone of its own (floating, or a TZID without its VTIMEZONE) is read in
   * the device's zone (`deviceZone`). Undefined where the instants hold in every zone (UTC, a VTIMEZONE, Google and
   * Graph, an all-day day); the cache stores that as "". `null` is a row stored before the cache knew it.
   */
  wallZone?: string | null;
}

export interface PimTaskList {
  id: string;
  name: string;
}

export interface PimTask {
  uid: string;
  listId: string;
  title: string;
  notes?: string;
  /** ISO date (YYYY-MM-DD); providers with datetimes are truncated to the day
   * (Plainva's task due is day-granular, matching the 📅 convention). */
  due?: string;
  completed: boolean;
  etag?: string;
  /** Provider modification stamp (ms) when available. */
  updatedTs?: number;
  /** CalDAV VTODO object href. */
  href?: string;
  /**
   * The provider says this task repeats (the phone's reminders:
   * `hasRecurrenceRules`). Undefined where the provider does not say - Google,
   * Microsoft and CalDAV leave it out, and a repetition there is only seen
   * when the same task comes round again with a later date.
   */
  recurring?: boolean;
}

/** Injectable token supply: the shell owns refresh + rotation persistence;
 * adapters just ask (force=true after a 401 to bypass caches). */
export interface PimAuthProvider {
  getAccessToken(force?: boolean): Promise<string>;
}

export interface PullEventsResult {
  events: PimEvent[];
  /**
   * Objects the pull listed but could not read this time (CalDAV: unreadable,
   * or not expanded in time by the worker, `caldavExpansion.ts`). Their rows
   * in the cache stay as they are on a full refresh (`replaceEventWindow`'s
   * `keepHrefs`); an object the server no longer lists is not here and loses
   * its rows as before.
   */
  keptHrefs?: string[];
}

/** What a pull may be handed besides its window. */
export interface PullOptions {
  /** Aborted when the cycle that asked is stopped or superseded: work not begun is dropped. */
  signal?: AbortSignal;
}

/**
 * One incremental step over a calendar (C2/S18).
 *
 * Modelled on the file sync's cursor pull, and it inherits its one hard rule:
 * **a delta run never derives a deletion from absence.** Only `deletedUids`
 * removes anything; an event that simply is not in this page is untouched.
 * Getting that wrong would empty a calendar quietly, and a windowed refresh —
 * which is what this replaces — cannot express "unchanged" at all.
 *
 * `nextCursor` is what to continue from. A provider that cannot answer
 * incrementally does not implement `pullEventsDelta` at all; the worker then
 * keeps doing the windowed full refresh, unchanged.
 */
export interface PullEventsDeltaResult {
  /** Events created or changed since the cursor, already expanded like `pullEvents`. */
  events: PimEvent[];
  /** Explicitly removed (or moved out of range). The ONLY source of deletions. */
  deletedUids: string[];
  /** Same, for providers that can only name the removed RESOURCE, not its UID.
   * CalDAV's `sync-collection` reports a deleted href with 404 — the object is
   * gone, so its UID cannot be read any more. */
  deletedHrefs?: string[];
  /** Resources this step read anew: their rows in the window are replaced by
   * `events`, as a full refresh replaces the window, and their rows before it
   * stay. Without this a moved series kept its old occurrences next to the new
   * ones until the next full refresh (review 2026-12-28, F3). An object that
   * could not be read is not named here and keeps its rows. Not a deletion
   * from absence: only rows of a resource the step has the new text of are
   * touched. */
  replacedHrefs?: string[];
  /** Cursor for the next run. Empty string means "this collection cannot do
   * deltas" — the caller stores no cursor and keeps refreshing fully. */
  nextCursor: string;
}

export interface PullTasksResult {
  tasks: PimTask[];
}

// ---- write side (stage 3: single events + tasks; recurrence is stage 4) ----

/** Simple recurrence choice for freshly CREATED events (stage 4). Editing an
 * existing series' rule stays provider-side — the write paths only ever touch
 * a series via "this instance" overrides or the master's non-rule fields. */
export type PimRecurrenceFreq = "daily" | "weekly" | "monthly" | "yearly";

/** Structured recurrence (Outlook-style). Serialized to an RRULE (CalDAV/Google)
 * or Graph's recurrence object per adapter. */
export interface PimRecurrence {
  freq: PimRecurrenceFreq;
  /** Every N periods (default 1). */
  interval?: number;
  /** Weekly only: weekday codes MO,TU,WE,TH,FR,SA,SU (empty = the start day). */
  byWeekday?: string[];
  /** End condition — at most one of `until` / `count`; neither = no end. */
  until?: string; // civil date YYYY-MM-DD (inclusive)
  count?: number;
}

/** The editable fields of an event. */
export interface PimEventDraft {
  title: string;
  start: PimEventTime;
  end: PimEventTime;
  allDay: boolean;
  location?: string;
  description?: string;
  /** Pre-rendered HTML of `description` (canonical Markdown) for providers that
   * accept HTML bodies (Graph, Google, CalDAV X-ALT-DESC). Set by the desktop
   * layer alongside `description`; undefined when the description is untouched. */
  descriptionHtml?: string;
  /** Per-event colour (CSS colour / hex). Written to the provider where
   * supported (CalDAV COLOR, Google colorId); undefined clears it. */
  color?: string;
  /** Invitees (email addresses). `undefined` leaves the remote list untouched
   * (drag reschedule); an array (incl. empty) REPLACES it — new invitees are
   * added as "needs action". iMIP sending stays with the mail client. */
  attendees?: string[];
  /** Recurrence rule. `undefined` = leave the remote rule untouched (drag /
   * single-instance edits); `null` = clear it; an object = set/replace it. */
  recurrence?: PimRecurrence | null;
  /** Ask the provider to email its attendees about this create/update (Google
   * `sendUpdates=all` — the native, standards-compliant invite Gmail renders as
   * an event with the SAME uid so RSVPs sync back). Providers without server
   * scheduling (CalDAV) ignore it; there the caller sends an iMIP email itself. */
  notifyAttendees?: boolean;
  /** Original provider event id for a mirrored blocker. Adapters persist this
   * in a provider-private/custom property so it survives round-trips.
   * `undefined` leaves the link as it is, `null` removes it — the blocker
   * becomes an ordinary event (K3: "move only this blocker"). */
  blockOf?: string | null;
  /**
   * Creates only: the uid the new event is to carry, where the provider lets
   * the client name it (CalDAV). Made once per create of the person
   * (`newPimCreateUid`) and sent with every try of it, so a "Try again" finds
   * the event it already left on the server instead of making a second one
   * (issue 119). Providers that name their own ids ignore it.
   */
  createAs?: string;
  /** The event's own list of its blockers (K3). `undefined` leaves the remote
   * list untouched — every ordinary write — and an array REPLACES it; an empty
   * one clears it. */
  blocks?: PimBlockRef[];
}

/** The two halves of the blocker linkage, as a write: see `PimEventDraft`. */
export type PimEventLinks = Pick<PimEventDraft, "blockOf" | "blocks">;

/** Addresses an existing event for update/delete. `etag` (when known) arms
 * the optimistic-concurrency guard; CalDAV additionally needs the `href`. */
export interface PimEventRef {
  calendarId: string;
  uid: string;
  etag?: string;
  href?: string;
  /**
   * What the caller saw of the event — for a DELETE only (issue 119, R2).
   * A target that can read the object back after a refused guard (CalDAV)
   * repeats the delete once with the new etag when the object is still this
   * event in substance, and treats an object that is gone as deleted. Without
   * it, a refused guard is a conflict, as before.
   */
  expect?: PimEventSubstance;
  /**
   * The start the edit began from (the row the sheet was opened with). Only
   * the device calendars use it: a series-wide save moves the series by the
   * difference between this and the draft's start.
   */
  originalStartTs?: number;
  /** The row's own start date, for an all-day event (`YYYY-MM-DD`). */
  originalStartDate?: string;
}

export interface PimTaskDraft {
  title: string;
  /** ISO date (YYYY-MM-DD), day-granular like PimTask.due. */
  due?: string;
  /**
   * Left out, the provider keeps the task's notes as they are; an empty
   * string clears them. The task sync never sends notes - a provider that read
   * "absent" as "empty" erased the notes of every task Plainva ticked.
   */
  notes?: string;
  completed: boolean;
  /** Creates only: as `PimEventDraft.createAs`. */
  createAs?: string;
}

/**
 * What a create is sent with: the draft and the uid of this create of the
 * person (issue 119). Required, so no caller can create without one: "Try
 * again" sends the same uid, and a provider that lets the client name the
 * event (CalDAV) finds the event the first try left instead of making a
 * second one. `newPimCreateUid` makes one; `createUidFor` keeps one per
 * action across tries. `createSent` says a try is not the first of its
 * create, and carries every version its earlier tries sent or set out to send
 * (a try that failed may still have landed): CalDAV writes over the object it
 * meets at the address only where it says one of them, and otherwise creates
 * anew under a uid of its own (`docs/engineering/Calendar_Create_Tries.md`).
 * The uid in the result is the one the provider holds the create under.
 */
export type PimEventCreate = PimEventDraft & { createAs: string; createSent?: PimEventDraft[] };
export type PimTaskCreate = PimTaskDraft & { createAs: string; createSent?: PimTaskDraft[] };

/**
 * What a task update reports back.
 *
 * `task` is the task as the provider holds it right after the write, where
 * the provider answers with it. It need not be what was sent: the phone's
 * reminders move a completed recurring reminder on to its next occurrence
 * inside the very save that completed it (finding 2026-10-24). A provider that
 * does not answer with the task leaves it out.
 */
export interface PimTaskUpdateResult {
  etag?: string;
  task?: PimTask;
}

export interface PimTaskRef {
  listId: string;
  uid: string;
  etag?: string;
  href?: string;
}

export interface PimWriteResult {
  uid: string;
  etag?: string;
  href?: string;
}

/** The `PimNotShownYetError` an error is or carries in its message (over the bus only the message crosses). */
export function notShownYetOf(error: unknown): { what: "event" | "task"; action: "change" | "delete" } | null {
  if (error instanceof PimNotShownYetError) return { what: error.what, action: error.action };
  const m = error instanceof Error ? /does not show this new (event|task) yet - (nothing was deleted|the change was not saved)/.exec(error.message) : null;
  return m ? { what: m[1] as "event" | "task", action: m[2] === "nothing was deleted" ? "delete" : "change" } : null;
}

/**
 * An edit of an event this app created a moment ago, which the provider does
 * not show yet (issue 119). Not "gone" and not "refused": the change can be
 * sent again in a moment. Its message is what the person reads after "The
 * event was not saved:" - also in an auxiliary window, where only the message
 * crosses.
 */
export class PimNotShownYetError extends Error {
  constructor(
    readonly what: "event" | "task" = "event",
    readonly action: "change" | "delete" = "change",
  ) {
    // The message carries both, so a window that receives only the message
    // (over the bus) can still say the right sentence (`notShownYetOf`).
    super(`your provider does not show this new ${what} yet - ${action === "delete" ? "nothing was deleted" : "the change was not saved"}; try again in a moment`);
    this.name = "PimNotShownYetError";
  }
}

/** The remote object changed since we last saw it (HTTP 412 / etag mismatch).
 * Callers re-pull and re-reconcile instead of overwriting blindly — the same
 * philosophy as the file sync's remoteEtag guard. */
export class PimConflictError extends Error {
  /**
   * The object's etag as the target read it back after the refusal, where it
   * did (R2). It is the guard for "delete anyway": that deletes the state the
   * person was told about, and is refused again if it moves once more.
   */
  readonly currentEtag?: string;

  constructor(message = "remote object changed (etag mismatch)", currentEtag?: string) {
    super(message);
    this.name = "PimConflictError";
    if (currentEtag !== undefined) this.currentEtag = currentEtag;
  }
}

/**
 * Read side of a PIM provider (stage 2). Event pulls are WINDOWED full
 * refreshes: the caller passes a rolling time range and replaces the cache
 * window in one transaction — deliberately simpler and more robust than
 * per-provider delta cursors (personal calendars are small; deltas are a
 * later optimization, the cache schema already carries a cursor slot).
 */
export interface IPimTarget {
  readonly provider: PimProviderId;
  /** Every collection of the account — event calendars AND (CalDAV) reminder
   * lists, told apart by `supportsEvents` / `supportsTasks`. */
  listCalendars(): Promise<PimCalendar[]>;
  /**
   * How this device reached the account, after a successful `listCalendars`:
   * the address and user it signed in with and, when the server stated one,
   * the account's own address (CalDAV: the `current-user-principal`, resolved
   * to an absolute URL). It names the account the credentials signed in to —
   * whether "Anna" and "anna" are one account is the server's to say. Only a
   * password target has one (see `confirmedAccess.ts`).
   */
  confirmedAccess?(): ConfirmedAccess | undefined;
  /**
   * The account's last attempt was a sign-in the provider refused (review of
   * `anmelde-urteil`, H1): a refusal now is taken as the answer at once, never
   * asked a second time after a moment. Each attempt on a refused password
   * costs ONE request; a server may lock the account after a few.
   */
  signInRefusedBefore?(): void;
  /** All event instances of the calendar overlapping [rangeStart, rangeEnd)
   * (UTC ms). Recurring series arrive EXPANDED (server-side for Google/Graph,
   * ical.js for CalDAV) plus one master row carrying `recurrence`. */
  pullEvents(calendarId: string, rangeStartTs: number, rangeEndTs: number, options?: PullOptions): Promise<PullEventsResult>;
  /**
   * Incremental variant (C2/S18) — optional: a provider without a change feed
   * simply omits it and keeps getting full refreshes.
   *
   * `cursor` is what a previous run returned. Passing `null` asks for a fresh
   * one WITHOUT expecting the events (the worker seeds the cursor next to a
   * full refresh, exactly as the file sync does, so the first delta run cannot
   * miss what happened in between).
   *
   * Throwing is the self-healing move: the worker drops the cursor and the next
   * cycle is a full refresh again. An expired or rejected cursor must therefore
   * never be swallowed.
   */
  pullEventsDelta?(
    calendarId: string,
    cursor: string | null,
    rangeStartTs: number,
    rangeEndTs: number,
    options?: PullOptions
  ): Promise<PullEventsDeltaResult>;
  /**
   * Reads named objects of a calendar again, each expanded over its own range: the way to bring single rows back
   * that no window refresh writes. Only a provider whose objects have an address offers it (CalDAV, by `href`).
   */
  readEventObjects?(calendarId: string, wanted: readonly EventObjectRead[]): Promise<ReadEventObjectsResult>;
  /**
   * Asks for single events by uid, wherever they lie now: how an anchor whose row is missing learns whether its
   * event moved or is deleted (`EventLookupResult`). `gone` is proof, nothing else is; a uid the provider gave no
   * answer about is in neither list, and a request that fails throws.
   */
  lookUpEvents?(calendarId: string, uids: readonly string[]): Promise<EventLookupResult>;
  /**
   * Task lists of the account. `collections` is the result of a `listCalendars`
   * call the caller already made: for CalDAV task lists ARE collections, so
   * passing it saves a second full PROPFIND per cycle — and, more importantly,
   * removes a second failure point that used to swallow the task lists whole
   * (issue #34). Providers whose task lists live behind their own API (Google
   * Tasks, Microsoft To Do) ignore the argument.
   */
  listTaskLists(collections?: PimCalendar[]): Promise<PimTaskList[]>;
  pullTasks(listId: string): Promise<PullTasksResult>;
  /** Creates a single event; recurring events are out of scope until stage 4. */
  createEvent(calendarId: string, draft: PimEventCreate): Promise<PimWriteResult>;
  /** Updates a single event. Throws PimConflictError when the remote object
   * moved past `ref.etag`. Providers preserve fields the draft does not carry
   * (partial update / read-modify-write). */
  updateEvent(ref: PimEventRef, draft: PimEventDraft): Promise<{ etag?: string }>;
  /**
   * Deletes an event. Deleting ONE occurrence of a CalDAV series rewrites the
   * series object, and its new etag — shared by every other occurrence — is
   * returned so the views can hold it (R2). Everything else returns nothing.
   */
  deleteEvent(ref: PimEventRef): Promise<{ etag?: string } | void>;
  /**
   * Writes ONLY the blocker linkage of an event (K3) — `blockOf`, `blocks`,
   * or both — and nothing else about it.
   *
   * Recording that an event has a blocker is bookkeeping, and `updateEvent`
   * is the wrong tool for it: it takes a whole draft and rewrites title,
   * times and place from the cached row, which for a series also re-anchors
   * its start to this device's time zone. A provider without a place for the
   * link (the phone's own calendar store) leaves this undefined.
   */
  linkEvent?(ref: PimEventRef, links: PimEventLinks): Promise<{ etag?: string }>;
  /** RSVP to an invitation as the account user: set the own PARTSTAT and let
   * the provider notify the organiser. Providers without native scheduling
   * (or where the user is not an attendee) may leave this undefined. */
  respondToEvent?(ref: PimEventRef, response: "accepted" | "declined" | "tentative"): Promise<{ etag?: string } | void>;
  /**
   * Whether the provider holds this event now (issue 119): a created event
   * that no sync has listed for a while is asked about before it leaves the
   * screen. `false` only for "not there"; anything else the provider says is
   * thrown. Providers that cannot be asked leave it undefined - their event
   * stays on screen.
   *
   * `afterDelete`: the event is one this app deleted and the cache still lists
   * (issue 119, re-add). Only what stands at its address counts then: a
   * listing - a query by its UID included - may be the deleted event listed
   * late.
   */
  eventExists?(ref: PimEventRef, opts?: { afterDelete?: boolean }): Promise<boolean>;
  createTask(listId: string, draft: PimTaskCreate): Promise<PimWriteResult>;
  /** Updates a task (title/due/completed/notes). Etag-guarded where the
   * provider supports it (CalDAV, Graph); Google Tasks is last-write-wins. */
  updateTask(ref: PimTaskRef, draft: PimTaskDraft): Promise<PimTaskUpdateResult>;
  /**
   * Deletes a task at the provider.
   *
   * Etag-guarded where the provider supports it. A task that is already gone
   * counts as deleted (404/410 are success) — the not-found-on-delete lesson
   * the file sync learned: the caller's goal is "it is not there", and an error
   * would make a retry loop out of an achieved state.
   */
  deleteTask(ref: PimTaskRef): Promise<void>;
}
