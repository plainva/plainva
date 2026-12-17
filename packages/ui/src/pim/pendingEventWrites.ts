import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { NOT_SHOWN_YET_MS, sameStoredValue, type PimEventDraft, type PimEventRow } from "@plainva/core";

/**
 * What the user just did to a calendar event, shown BEFORE the provider has
 * answered (issue 119).
 *
 * `eventWrite.ts` promised "a just-written event appears at once", but its row
 * only existed after the provider call had returned — and the phone threw even
 * that row away and waited for a whole sync cycle. Between the tap on Save and
 * the event on screen there was nothing at all, which is the moment a user
 * decides it did not work and enters it again.
 *
 * So a write has two lives here, and neither shell keeps its own copy of them:
 *
 *  - SENDING: the change is laid over the cached rows at once and marked
 *    `pending`. If the provider refuses, the overlay is dropped and the view is
 *    back where it was — the caller reports why.
 *  - SETTLED: the provider accepted it, but the cache does not know yet (the
 *    cycle that fetches it is still running, or one that started earlier is
 *    about to land and would take the event away again). The overlay stays
 *    until the cached rows agree with it, then it leaves on its own.
 *
 * The overlay is never written to the cache: the cache holds what the provider
 * said, and a cycle arriving mid-flight can neither duplicate an overlaid event
 * (it is matched by its ref once it has one) nor swallow it.
 */

export interface PendingEventRef {
  accountId: string;
  calendarId: string;
  uid: string;
  /** The etag the event had when the write was sent - a row passed as the ref carries it. */
  etag?: string;
}

export type PendingEventChange =
  | CreatedEventChange
  | { kind: "update"; ref: PendingEventRef; patch: Partial<PimEventRow>; from?: string }
  | { kind: "delete"; ref: PendingEventRef; from?: string }
  | EtagStamp;

/**
 * A created event (issue 119). `row` is the event itself - for a series its
 * own row, which the day views never draw. A series is drawn by
 * `occurrences`: the ones the series has, expanded the way a pull expands it
 * (`createChange`), so the screen shows from the start what the next sync
 * shows. `draft` is what the person typed, kept for "Try again" should the
 * provider turn out not to hold the event after all.
 */
export interface CreatedEventChange {
  kind: "create";
  row: PimEventRow;
  occurrences?: PimEventRow[];
  /** What the person typed - only for a new event, whose "Try again" creates exactly it again. */
  draft?: PimEventDraft;
  /**
   * What was created: a new event (the default), the copy a move made, or a
   * blocker. The message for one the provider does not have names it.
   */
  what?: "new" | "moved" | "blocker";
}

/**
 * The etag a write left an event with (issue 119, R2).
 *
 * Every write changes the etag of what it wrote, and the provider names the
 * new one in its answer. The rows the views hold kept the OLD one until the
 * next pull - so the next delete or edit, sent with it, was refused as
 * "changed elsewhere", and only a second try a minute later went through.
 *
 * A stamp replaces `from` by `etag` on the rows that still carry `from`:
 *
 *  - by `href` where there is one. A CalDAV object holds a whole series, and
 *    its master and every occurrence share its etag - deleting or moving ONE
 *    occurrence leaves all the others behind,
 *  - by the event's ref otherwise (Google and Microsoft give every occurrence
 *    its own etag).
 *
 * A row whose etag is no longer `from` has been pulled since, and the pull is
 * the newer word: the stamp leaves it alone, and leaves altogether once no row
 * carries `from` any more.
 */
export interface EtagStamp {
  kind: "stamp";
  ref: PendingEventRef;
  href?: string;
  /** The etag the write was sent against; `undefined` for a row that had none. */
  from?: string;
  etag: string;
}

export type PendingEventWrite = PendingEventChange & {
  id: number;
  state: "sending" | "settled";
  /** Set when the provider accepted it; a settled overlay does not wait forever. */
  settledAt?: number;
  /** A created event no sync listed yet: when the provider was last asked whether it holds it. */
  checkedAt?: number;
  /** How often in a row the provider said it does not have it. */
  denials?: number;
  /** A deleted event: since when every try to ask the provider about it went unanswered (`settleDeletedEvents`). */
  unansweredSince?: number;
};

/** A cached row as the views show it: `pending` while its write is on the way. */
export type ShownEventRow = PimEventRow & { pending?: true };

/** The uid of an event that has no provider id yet. Never sent anywhere. */
export const PENDING_EVENT_UID_PREFIX = "pending:";

export const isPendingEventUid = (uid: string): boolean => uid.startsWith(PENDING_EVENT_UID_PREFIX);

/**
 * How often a settled write is asked about at the provider
 * (`watchCreatedEvents`), and how long a change to an event whose etag the
 * write did not know waits for the cache to agree.
 *
 * It is no longer the end of a change, a delete or a stamp the cache can judge
 * (issue 119, re-add): a provider that lists its own writes late (iCloud) kept
 * the deleted event in the cache past this, and the event came back on screen -
 * beside the same event created again. Those end on evidence
 * (`unsettledEventWrites`).
 */
export const SETTLED_EVENT_WRITE_TTL_MS = 3 * 60_000;

/**
 * How long a settled change, delete or stamp waits for an event the cache does
 * not list at all (issue 119, re-add): a view's rows are only its range, and a
 * provider that lists its own writes late may list a deleted or changed event
 * once more when the next sync comes. The same clock as a create the provider
 * does not show yet (`NOT_SHOWN_YET_MS`).
 */
export const UNLISTED_WRITE_HOLD_MS = NOT_SHOWN_YET_MS;

const sameRef = (row: PendingEventRef, ref: PendingEventRef): boolean =>
  row.accountId === ref.accountId && row.calendarId === ref.calendarId && row.uid === ref.uid;

/**
 * Whether a row is an occurrence of the series `ref` names (issue 119, R7).
 *
 * "Delete all events" and "change all events" are written against the SERIES -
 * its own row, or its id where the cache lacks that row (`seriesDeleteSubject`).
 * The views never show that row: they show occurrences (`uid#...` on CalDAV,
 * the provider's own ids elsewhere), each carrying the series as
 * `seriesMaster`. Matched by uid alone, a deleted series stood on screen until
 * a pull removed it - and where the first pull after the delete still listed
 * it (a server slow to show its own writes), until the one after. The person
 * saw nothing happen, deleted again, and the second delete "worked".
 */
const occurrenceOf = (row: PimEventRow, ref: PendingEventRef): boolean =>
  !!row.seriesMaster && row.seriesMaster === ref.uid && row.accountId === ref.accountId && row.calendarId === ref.calendarId;

/** A delete or an update reaches the event itself and, for a series, every occurrence of it. */
const reaches = (row: PimEventRow, ref: PendingEventRef): boolean => sameRef(row, ref) || occurrenceOf(row, ref);

/**
 * Whether a row's etag speaks about the object a write was sent against
 * (issue 119, re-add, review 1): the event's own row, or a row stored in the
 * same object - on CalDAV a series and all its occurrences are one `href` and
 * share its etag. Google and Microsoft give every occurrence its own id and
 * etag, and the device's calendars give occurrences no address at all: there an
 * occurrence's etag says nothing about whether the series' change is listed,
 * and the desktop's day grid holds only occurrences (`recurrence IS NULL`).
 */
const sameObject = (row: PimEventRow, ref: PendingEventRef): boolean => {
  if (sameRef(row, ref)) return true;
  const href = (ref as Partial<PimEventRow>).href;
  return !!href && row.href === href && row.accountId === ref.accountId && row.calendarId === ref.calendarId;
};

/**
 * What a change to a whole series says about each of its occurrences. Not its
 * time: an occurrence keeps its own date, and a new start or rule is known per
 * occurrence only after the provider has expanded the series again - until then
 * the occurrences stay where they were, marked as on their way.
 */
const SERIES_WIDE_FIELDS = ["title", "location", "description", "color", "attendees"] as const satisfies ReadonlyArray<keyof PimEventRow>;

function seriesWidePatch(patch: Partial<PimEventRow>): Partial<PimEventRow> {
  const out: Partial<PimEventRow> = {};
  for (const key of SERIES_WIDE_FIELDS) if (key in patch) (out as Record<string, unknown>)[key] = patch[key];
  return out;
}

/** Whether a stamp speaks about this row: the same object (or event), still at the etag the write replaced. */
const stamps = (row: PimEventRow, stamp: EtagStamp): boolean =>
  (stamp.href
    ? row.accountId === stamp.ref.accountId && row.calendarId === stamp.ref.calendarId && row.href === stamp.href
    : sameRef(row, stamp.ref)) && (row.etag ?? undefined) === stamp.from;

/**
 * Whether the cache lists a created event. A SERIES never appears under its
 * own uid in a day query - the views read occurrences (`uid#…`, carrying the
 * series as `seriesMaster`), and the master row stays out of the grid. Asked by
 * uid alone, a new weekly meeting was "not there yet" for the overlay's whole
 * life and stood on screen twice on its first day (issue 119).
 */
const listsCreated = (rows: readonly PimEventRow[], created: PimEventRow): boolean =>
  rows.some(
    (row) =>
      sameRef(row, created) ||
      (row.accountId === created.accountId && row.calendarId === created.calendarId && row.seriesMaster === created.uid),
  );

// An absent field and a null one are the same statement about a cached row.
const sameValue = (a: unknown, b: unknown): boolean => a === b || sameStoredValue(a ?? null, b ?? null);

/** True when the cached row already carries every field the patch set. */
function patchApplied(row: PimEventRow, patch: Partial<PimEventRow>): boolean {
  return (Object.keys(patch) as Array<keyof PimEventRow>).every((key) => sameValue(row[key], patch[key]));
}

/**
 * The cached rows with every pending write laid over them. `range` is the
 * window the caller shows: a created series is drawn by its occurrences in it
 * (without a window, by all of them the overlay holds).
 */
export function applyPendingEventWrites(
  rows: readonly PimEventRow[],
  writes: readonly PendingEventWrite[],
  range?: { startTs: number; endTs: number },
  /** Whether a calendar is shown here (account switched on, calendar selected) - as the cache query asks. */
  shownCalendar?: (accountId: string, calendarId: string) => boolean,
): ShownEventRow[] {
  if (writes.length === 0) return rows as ShownEventRow[];
  let shown: ShownEventRow[] = rows.slice();
  for (const write of writes) {
    const sending = write.state === "sending";
    if (write.kind === "delete") {
      shown = shown.filter((row) => !reaches(row, write.ref));
    } else if (write.kind === "stamp") {
      shown = shown.map((row) => (stamps(row, write) ? { ...row, etag: write.etag } : row));
    } else if (write.kind === "update") {
      const mark = sending ? { pending: true as const } : {};
      const wide = seriesWidePatch(write.patch);
      shown = shown.map((row) =>
        sameRef(row, write.ref) ? { ...row, ...write.patch, ...mark } : occurrenceOf(row, write.ref) ? { ...row, ...wide, ...mark } : row,
      );
    } else {
      if (listsCreated(shown, write.row)) continue;
      // A hidden calendar draws nothing - from the cache or from here.
      if (shownCalendar && !shownCalendar(write.row.accountId, write.row.calendarId)) continue;
      // A settled create carries its real uid: once the cache lists that
      // event, the cached row is the one shown and this one steps aside.
      const drawn = write.occurrences
        ? write.occurrences.filter((row) => !range || (row.start.ts < range.endTs && row.end.ts >= range.startTs))
        : [write.row];
      for (const row of drawn) shown.push(sending ? { ...row, pending: true } : row);
    }
  }
  return shown;
}

/**
 * Whether a cached row shows the event as it was BEFORE a write this overlay
 * holds (issue 119, re-add): its etag is one a settled change, delete or stamp
 * of that event was sent against. Such a row is not news from the provider -
 * it is a listing that has not caught up with the write yet. A provider that
 * lists its own writes late (iCloud) delivers exactly that, sometimes for
 * minutes; a row at any other etag is a newer word.
 */
export function listedBeforeWrite(row: PimEventRow, writes: readonly PendingEventWrite[]): boolean {
  if (row.etag === undefined) return false;
  return writes.some((write) => {
    if (write.state !== "settled") return false;
    if (write.kind === "stamp") {
      const same = write.href
        ? row.accountId === write.ref.accountId && row.calendarId === write.ref.calendarId && row.href === write.href
        : sameRef(row, write.ref);
      return same && write.from === row.etag;
    }
    if (write.kind !== "update" && write.kind !== "delete") return false;
    return write.from === row.etag && reaches(row, write.ref);
  });
}

/**
 * Whether the provider can be asked about a deleted event as a whole
 * (`eventExists`): not one occurrence of a series, whose object - the series -
 * stays.
 */
export const askableDelete = (ref: PendingEventRef): boolean => !ref.uid.includes("#") && !(ref as Partial<PimEventRow>).seriesMaster;

/**
 * The writes that still have something to say, given what the cache holds
 * now. `rows` may be a view's range or the rows of the events the writes name.
 *
 * A settled change, delete or stamp ends on evidence, never on a clock alone
 * (issue 119, re-add): a deleted event came back after three minutes when the
 * provider still listed it - next to the same event created again.
 *
 *  - Listed as it was before the write (`listedBeforeWrite`): the write holds.
 *  - Listed at a newer etag of the same object (`sameObject`): the cache has
 *    the provider's newer word and the write leaves - except a delete of a
 *    whole event, which the provider is asked about (`settleDeletedEvents`):
 *    it is shown again where the provider holds it, or where it cannot be
 *    asked for long enough.
 *  - Listed only as occurrences with etags of their own (a series changed at
 *    Google, Microsoft or on the device, seen by the desktop's grid): a change
 *    holds until an occurrence carries it, at most `UNLISTED_WRITE_HOLD_MS`.
 *  - Not listed: the write waits `UNLISTED_WRITE_HOLD_MS` from the provider's
 *    answer for a listing that comes late, then leaves.
 *
 * A change sent without an etag (the device's own calendars) keeps the clock
 * it had: it leaves once the cache carries what it set, or after
 * `SETTLED_EVENT_WRITE_TTL_MS`.
 */
export function unsettledEventWrites(rows: readonly PimEventRow[], writes: readonly PendingEventWrite[], now: number): PendingEventWrite[] {
  const waiting = (write: PendingEventWrite) => now - (write.settledAt ?? now) <= UNLISTED_WRITE_HOLD_MS;
  return writes.filter((write) => {
    if (write.state === "sending") return true;
    // A created event is settled by `watchCreatedEvents`, not by a timeout:
    // the rows here are only the range a view shows.
    if (write.kind === "create") return !listsCreated(rows, write.row);
    if (write.kind === "stamp") {
      const listed = rows.filter((row) =>
        write.href ? row.accountId === write.ref.accountId && row.calendarId === write.ref.calendarId && row.href === write.href : sameRef(row, write.ref),
      );
      if (listed.length === 0) return waiting(write);
      return listed.some((row) => stamps(row, write));
    }
    // A deleted series waits until none of its occurrences is listed (R7).
    if (write.kind === "delete") {
      const listed = rows.filter((row) => reaches(row, write.ref));
      if (listed.length === 0) return waiting(write);
      if (listed.every((row) => listedBeforeWrite(row, writes))) return true;
      // A whole event is asked about (`settleDeletedEvents`), which also gives
      // it an end where the provider cannot be asked.
      if (askableDelete(write.ref)) return true;
      // One occurrence: listed at a newer etag, the cache has the newer word;
      // sent without an etag (the device), it keeps the clock it had.
      return write.from === undefined && now - (write.settledAt ?? now) <= SETTLED_EVENT_WRITE_TTL_MS;
    }
    const listed = rows.filter((row) => sameRef(row, write.ref) || occurrenceOf(row, write.ref));
    if (listed.length === 0) return waiting(write);
    if (write.from !== undefined) {
      // Rows of the object the change was sent against judge it by their etag.
      const comparable = listed.filter((row) => sameObject(row, write.ref));
      if (comparable.length > 0) return comparable.some((row) => listedBeforeWrite(row, writes));
      // Only occurrences with etags of their own (a series changed at Google or
      // Microsoft, seen from a view that never holds the series' row - review 1,
      // H1): the change holds until an occurrence carries what it said about
      // all of them, at most as long as an unlisted write waits.
      if (listed.some((row) => listedBeforeWrite(row, writes))) return true;
      return waiting(write) && !listed.some((row) => patchApplied(row, seriesWidePatch(write.patch)));
    }
    if (now - (write.settledAt ?? now) > SETTLED_EVENT_WRITE_TTL_MS) return false;
    const cached = listed.find((row) => sameRef(row, write.ref));
    if (cached) return !patchApplied(cached, write.patch);
    // A changed series whose own row is not among `rows` (the views never hold
    // it): settled once an occurrence carries what the change said about all
    // of them - the pull that brought it brought the whole series.
    const wide = seriesWidePatch(write.patch);
    return !listed.some((row) => patchApplied(row, wide));
  });
}

/**
 * A patch says only what it sets. A draft leaves a field `undefined` to mean
 * "do not touch" (the provider keeps its description, its attendees), and a
 * patch built from such a draft carried those keys along: laid over the cached
 * row they blanked the description on screen, and because the cache never
 * agrees with "undefined" the overlay then stayed until it timed out.
 */
function statedChange(change: PendingEventChange): PendingEventChange {
  if (change.kind === "delete") return withFrom(change);
  if (change.kind !== "update") return change;
  const patch = Object.fromEntries(Object.entries(change.patch).filter(([, value]) => value !== undefined)) as Partial<PimEventRow>;
  return withFrom({ ...change, patch });
}

/** A change or delete names the etag it was sent against: the one its ref - the row it was made on - carries (issue 119, re-add). */
function withFrom<C extends { ref: PendingEventRef; from?: string }>(change: C): C {
  if (change.from !== undefined || change.ref.etag === undefined || change.ref.etag === null) return change;
  return { ...change, from: change.ref.etag };
}

export class PendingEventWrites {
  private writes: readonly PendingEventWrite[] = [];
  private readonly listeners = new Set<() => void>();
  private nextId = 1;

  /** Stable until something changes, so it can feed `useSyncExternalStore`. */
  snapshot = (): readonly PendingEventWrite[] => this.writes;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private set(next: readonly PendingEventWrite[]): void {
    this.writes = next;
    for (const listener of this.listeners) listener();
  }

  /** The id a create's placeholder row should carry as its uid. */
  reserve(): number {
    return this.nextId++;
  }

  begin(change: PendingEventChange, id: number = this.reserve()): number {
    this.set([...this.writes, { ...statedChange(change), id, state: "sending" }]);
    return id;
  }

  /**
   * The provider answered. Without `after` the write itself stays as settled;
   * with it, those changes take its place — a create returns the row under its
   * real uid, a move becomes "there now, gone here", a conflict becomes nothing.
   */
  settle(id: number, after?: readonly PendingEventChange[], now: number = Date.now()): void {
    const current = this.writes.find((write) => write.id === id);
    if (!current) return;
    const replaced: PendingEventChange[] = after ? after.map(statedChange) : [current];
    const settled = replaced.map((change, index): PendingEventWrite => ({ ...change, id: index === 0 ? id : this.reserve(), state: "settled", settledAt: now }));
    this.set(foldIntoCreates(this.writes.flatMap((write) => (write.id === id ? settled : [write])), settled));
  }

  /** The provider refused: the view goes back to what the cache says. */
  drop(id: number): void {
    if (this.writes.some((write) => write.id === id)) this.set(this.writes.filter((write) => write.id !== id));
  }

  /** Lets settled writes go once the cache agrees with them. */
  reconcile(rows: readonly PimEventRow[], now: number = Date.now()): void {
    const kept = unsettledEventWrites(rows, this.writes, now);
    if (kept.length !== this.writes.length) this.set(kept);
  }

  clear(): void {
    if (this.writes.length > 0) this.set([]);
  }

  /** The created events the provider accepted that the views still draw from this overlay (`watchCreatedEvents`). */
  settledCreates(): Array<CreatedEventChange & { id: number; settledAt: number; checkedAt?: number; denials: number }> {
    return this.writes
      .filter((write): write is PendingEventWrite & CreatedEventChange => write.kind === "create" && write.state === "settled")
      .map((write) => {
        const { id, state: _state, settledAt, checkedAt, denials, ...change } = write;
        return { ...change, id, settledAt: settledAt ?? 0, ...(checkedAt !== undefined ? { checkedAt } : {}), denials: denials ?? 0 };
      });
  }

  /** The provider was asked about a created event now: held (`false`, the count starts over), not there (`true`), or no answer (`null`). */
  markAsked(id: number, now: number, denied: boolean | null): void {
    this.writes = this.writes.map((write) => {
      if (write.id !== id) return write;
      const { unansweredSince: _gone, ...rest } = write;
      return { ...(denied === null ? write : rest), checkedAt: now, denials: denied === null ? (write.denials ?? 0) : denied ? (write.denials ?? 0) + 1 : 0 };
    });
  }

  /** A deleted event the provider could not be asked about now; returns since when it has gone unanswered. */
  markUnanswered(id: number, now: number): number {
    let since = now;
    this.writes = this.writes.map((write) => {
      if (write.id !== id) return write;
      since = write.unansweredSince ?? now;
      return { ...write, unansweredSince: since };
    });
    return since;
  }

  /** The deletes of whole events the provider accepted that still hide a listed row (`watchCreatedEvents` asks about them). */
  settledDeletes(): Array<{ id: number; ref: PendingEventRef; from?: string; settledAt: number; checkedAt?: number; unansweredSince?: number }> {
    return this.writes
      .filter((write): write is PendingEventWrite & { kind: "delete" } => write.kind === "delete" && write.state === "settled" && askableDelete(write.ref))
      .map((write) => ({
        id: write.id,
        ref: write.ref,
        ...(write.from !== undefined ? { from: write.from } : {}),
        settledAt: write.settledAt ?? 0,
        ...(write.checkedAt !== undefined ? { checkedAt: write.checkedAt } : {}),
        ...(write.unansweredSince !== undefined ? { unansweredSince: write.unansweredSince } : {}),
      }));
  }

  /** A settled write that has nothing more to say: the provider holds the event it deleted. */
  dropSettled(id: number): void {
    if (this.writes.some((write) => write.id === id && write.state === "settled")) this.set(this.writes.filter((write) => write.id !== id));
  }

  /** A created event that leaves the overlay: a sync has it, or it is not to be shown, or the provider does not hold it. */
  dropCreated(ref: PendingEventRef): void {
    const kept = this.writes.filter((write) => !(write.kind === "create" && sameRef(write.row, ref)));
    if (kept.length !== this.writes.length) this.set(kept);
  }
}

/**
 * Writes the provider already accepted, shown until the cache has them - for
 * the few writes that did not go through `writeEventOptimistically` (a block
 * created in other calendars, the list an event gains). Laid over the cached
 * rows like every other settled write: a view that keeps its own copy of what
 * it wrote loses it to the first reload from a cycle that started earlier,
 * which is how an event appeared, vanished and came back (issue 119).
 */
export function showWrittenEvents(store: PendingEventWrites, changes: readonly PendingEventChange[]): void {
  for (const change of changes) store.settle(store.begin(change));
}

/**
 * A settled write against an event the cache does not list yet - one created a
 * moment ago, shown only by its `create` overlay - is folded INTO that overlay
 * (issue 119, R2).
 *
 * Laid beside it, it was let go at the first reconcile: an update, a stamp or a
 * delete waits for the cache to agree, and a cache that has never seen the
 * event agrees with nothing. So a new event that was recoloured lost its new
 * etag at once, and one that was deleted came back from its create overlay for
 * up to three minutes.
 */
function foldIntoCreates(writes: readonly PendingEventWrite[], settled: readonly PendingEventWrite[]): PendingEventWrite[] {
  let out = writes.slice();
  for (const change of settled) {
    if (change.kind === "create") continue;
    const created = (write: PendingEventWrite): write is Extract<PendingEventWrite, { kind: "create" }> =>
      write.kind === "create" && write.state === "settled" && write.id !== change.id;
    if (change.kind === "delete") {
      // Gone: nothing of it is to be shown any more - or, for one occurrence
      // of a new series, that occurrence.
      out = out
        .filter((write) => !(created(write) && reaches(write.row, change.ref)))
        .map((write) => (created(write) && write.occurrences ? { ...write, occurrences: write.occurrences.filter((row) => !sameRef(row, change.ref)) } : write));
    } else if (change.kind === "update") {
      const touches = (write: PendingEventWrite): boolean =>
        created(write) && (sameRef(write.row, change.ref) || !!write.occurrences?.some((row) => sameRef(row, change.ref)));
      if (!out.some(touches)) continue;
      const wide = seriesWidePatch(change.patch);
      out = out
        .map((write) =>
          created(write) && touches(write)
            ? {
                ...write,
                row: sameRef(write.row, change.ref) ? { ...write.row, ...change.patch } : write.row,
                ...(write.occurrences
                  ? { occurrences: write.occurrences.map((row) => (sameRef(row, change.ref) ? { ...row, ...change.patch } : occurrenceOf(row, change.ref) ? { ...row, ...wide } : row)) }
                  : {}),
              }
            : write,
        )
        .filter((write) => write.id !== change.id);
    } else {
      const stamp = (row: PimEventRow): PimEventRow => (stamps(row, change) ? { ...row, etag: change.etag } : row);
      out = out.map((write) =>
        created(write) ? { ...write, row: stamp(write.row), ...(write.occurrences ? { occurrences: write.occurrences.map(stamp) } : {}) } : write,
      );
    }
  }
  return out;
}

/** What `listShownEvents` reads of the cache. */
export interface ShownEventsCache {
  listEvents(rangeStartTs: number, rangeEndTs: number): Promise<PimEventRow[]>;
  listAccounts(): Promise<ReadonlyArray<{ id: string; enabled: boolean }>>;
  listCalendars(): Promise<ReadonlyArray<{ accountId: string; id: string; selected: boolean }>>;
}

/**
 * The events a surface shows in a range: the cache with the writes on their
 * way laid over it - one reading for every surface of both shells (issue
 * 119): the calendars, the phone's Today, a database's backdrop, the
 * desktop's sidebar calendar. A created event is drawn only where its
 * calendar is shown (as the cache query asks), a new series by its
 * occurrences in the range. Where the cache cannot say which calendars are
 * shown, created events are not drawn.
 */
export async function listShownEvents(cache: ShownEventsCache, rangeStartTs: number, rangeEndTs: number, store: PendingEventWrites = pendingEventWrites): Promise<ShownEventRow[]> {
  const cached = await cache.listEvents(rangeStartTs, rangeEndTs);
  const writes = store.snapshot();
  if (writes.length === 0) return cached;
  const creates = writes.some((write) => write.kind === "create");
  const [accounts, calendars] = creates ? await Promise.all([cache.listAccounts(), cache.listCalendars()]).catch(() => [null, null] as const) : [null, null];
  // Where the cache cannot say which calendars are shown, created events are
  // not drawn: a hidden calendar must never show (issue 119, review 5); they
  // are drawn as soon as the cache can say it again.
  const shownCalendar = (accountId: string, calendarId: string) =>
    !!accounts &&
    !!calendars &&
    accounts.some((a) => a.id === accountId && a.enabled) &&
    calendars.some((c) => c.accountId === accountId && c.id === calendarId && c.selected);
  const shown = applyPendingEventWrites(cached, writes, { startTs: rangeStartTs, endTs: rangeEndTs }, creates ? shownCalendar : undefined);
  // A created event comes from the overlay, not from the range query.
  return shown === cached ? shown : shown.filter((row) => cached.includes(row) || (row.start.ts < rangeEndTs && row.end.ts >= rangeStartTs));
}

/** One overlay per app: the editor that writes and the views that show are different components. */
export const pendingEventWrites = new PendingEventWrites();

/** The placeholder a create shows until the provider has given the event its id. */
export function pendingEventRow(id: number, row: Omit<PimEventRow, "uid">): PimEventRow {
  return { ...row, uid: `${PENDING_EVENT_UID_PREFIX}${id}` } as PimEventRow;
}

/**
 * Runs a provider write with its change on screen from the first moment.
 *
 * `after` turns the provider's answer into what stays overlaid until the cache
 * catches up (see {@link PendingEventWrites.settle}); returning nothing keeps
 * the change itself. A rejected write drops the overlay and rethrows.
 */
export async function writeEventOptimistically<T>(
  store: PendingEventWrites,
  change: PendingEventChange,
  write: () => Promise<T>,
  after?: (result: T) => readonly PendingEventChange[] | undefined,
  id?: number,
): Promise<T> {
  const writeId = store.begin(change, id);
  try {
    const result = await write();
    store.settle(writeId, after?.(result));
    return result;
  } catch (error) {
    store.drop(writeId);
    throw error;
  }
}

/** The cached rows as a view should draw them, kept current while writes come and go. */
export function useShownEvents(
  rows: readonly PimEventRow[],
  store: PendingEventWrites = pendingEventWrites,
  range?: { startTs: number; endTs: number },
  shownCalendar?: (accountId: string, calendarId: string) => boolean,
): ShownEventRow[] {
  const writes = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => {
    store.reconcile(rows);
  }, [rows, writes, store]);
  const startTs = range?.startTs;
  const endTs = range?.endTs;
  return useMemo(
    () => applyPendingEventWrites(rows, writes, startTs !== undefined && endTs !== undefined ? { startTs, endTs } : undefined, shownCalendar),
    [rows, writes, startTs, endTs, shownCalendar],
  );
}

/** The window event each shell sends when a sync wrote to the calendar cache: the desktop's runtime and the phone's. */
export const PIM_CACHE_CHANGED_EVENTS = ["plainva-pim-changed", "m-pim-changed"] as const;

/**
 * The one way a surface shows the appointments of a range (review of c5, round 1; issue 119's class): it reads
 * `listShownEvents` — the cache with the writes on their way laid over it — and reads again on BOTH signals: a sync
 * that wrote to the cache (`PIM_CACHE_CHANGED_EVENTS`) and every change of the writes on their way (`store`). An
 * appointment being created, changed or deleted therefore stands right from the first moment, without a network.
 *
 * Rows are kept with the cache and the range they were read for: while another day or another vault is read, the
 * old rows are not shown under it (`null` cache: nothing). `refresh` reads again when it changes (a window regaining
 * focus, a vault's file tree).
 */
export function useShownEventRange(
  cache: ShownEventsCache | null | undefined,
  startTs: number,
  endTs: number,
  opts: { store?: PendingEventWrites; refresh?: unknown } = {},
): { rows: ShownEventRow[]; ready: boolean } {
  const store = opts.store ?? pendingEventWrites;
  const [tick, setTick] = useState(0);
  const [read, setRead] = useState<{ cache: ShownEventsCache; startTs: number; endTs: number; rows: ShownEventRow[] } | null>(null);
  useEffect(() => {
    const bump = () => setTick((v) => v + 1);
    const off = store.subscribe(bump);
    for (const name of PIM_CACHE_CHANGED_EVENTS) window.addEventListener(name, bump);
    return () => {
      off();
      for (const name of PIM_CACHE_CHANGED_EVENTS) window.removeEventListener(name, bump);
    };
  }, [store]);
  useEffect(() => {
    if (!cache) return;
    let alive = true;
    void listShownEvents(cache, startTs, endTs, store)
      .then((rows) => {
        if (alive) setRead({ cache, startTs, endTs, rows });
      })
      .catch(() => {
        // A failed read empties nothing (c5 review, round 2, rule 7): the rows of this range stay as they were, as the
        // calendar keeps its own; a range never read before shows none.
        if (alive) setRead((prev) => (prev && prev.cache === cache && prev.startTs === startTs && prev.endTs === endTs ? prev : { cache, startTs, endTs, rows: [] }));
      });
    return () => {
      alive = false;
    };
  }, [cache, startTs, endTs, store, tick, opts.refresh]);
  const current = !!cache && read !== null && read.cache === cache && read.startTs === startTs && read.endTs === endTs;
  return useMemo(() => ({ rows: current ? read!.rows : [], ready: current }), [current, read]);
}
