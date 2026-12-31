import { createTryFor, createVaultKey, forgetCreateUid } from "./createUids";
import {
  setFrontmatterPath,
  readFrontmatterPath,
  updateVaultText,
  wikiTargetForPath,
  type IVaultAdapter,
  type PimEventCreate,
  type PimEventDraft,
  type PimEventRow,
} from "@plainva/core";
import { markdownToHtml } from "../lib/markdownToHtml";
import { splitCalendarKey } from "./taskTimeBlock";
import { instantText, judgeAnchorInstant } from "./entryEventInstant";

/**
 * Putting a database entry in the calendar for real (S19, plan P9b).
 *
 * "Block time" on a task (issue #34, wave 3) already does this shape, and the
 * hard decisions it made hold here too: the link is written on BOTH ends, each
 * in the form its side can read — the event carries a wiki link in its
 * description (readable in Google Calendar and Outlook as well), the note an
 * anchor in the Obsidian-inert `plainva` namespace. And the EVENT is the
 * delivery: if the anchor cannot be written the function says so rather than
 * hiding an appointment that already exists.
 *
 * It is a DIFFERENT anchor from both neighbours, and the difference is the
 * point rather than tidiness:
 *
 *  - `plainva.pim` belongs to the task reconciler and the meeting note. A
 *    foreign entry there confuses the mirror.
 *  - `plainva.blocks` means "I reserved time for this": many per note, and the
 *    note's own date never moves.
 *  - `plainva.events` means "this entry IS this appointment". That is a
 *    stronger claim, and it is what earns the write-back below: move the
 *    appointment at the provider and the entry's date column follows.
 */

export const ENTRY_EVENT_PATH = ["plainva", "events"] as const;

export interface EntryEventAnchor {
  uid: string;
  account: string;
  calendar: string;
  /** The column the entry's date lives in — so a moved appointment knows what
   * to write back. Without it the write-back would have to guess. */
  dateField: string;
  /** Local start (YYYY-MM-DD, plus HH:MM when the entry carries a time) —
   * human-readable in the properties panel, and the value the write-back
   * compares against. */
  start: string;
  /** The instant the appointment starts at, in UTC to the minute (`2027-03-11T19:00:00Z`), only for a timed
   * appointment with a fixed instant: what a move is judged by, so a device in another zone does not rewrite the
   * date (`entryEventInstant.ts`). Absent on all-day and floating appointments, and on anchors written before. */
  at?: string;
}

/** Anchors of one note. Anything malformed is ignored rather than thrown: a
 * hand-edited frontmatter must never break scheduling or deleting. */
export function readEntryEvents(content: string): EntryEventAnchor[] {
  const raw = readFrontmatterPath(content, [...ENTRY_EVENT_PATH]);
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is EntryEventAnchor =>
      !!a &&
      typeof a === "object" &&
      typeof (a as EntryEventAnchor).uid === "string" &&
      (a as EntryEventAnchor).uid.length > 0 &&
      typeof (a as EntryEventAnchor).dateField === "string"
  );
}

/** The draft for an entry's appointment. All-day when the entry names no time —
 * an entry that says "the 12th" must not claim to start at nine. Pure. */
export function buildEntryEventDraft(opts: {
  title: string;
  day: string;
  /** Minutes into the day; absent = all-day. */
  minutes?: number;
  durationMinutes?: number;
  noteTarget?: string;
}): PimEventDraft {
  const description = opts.noteTarget ? `[[${opts.noteTarget}]]` : undefined;
  const common = {
    title: opts.title,
    description,
    descriptionHtml: description ? markdownToHtml(description) : undefined,
  };
  if (opts.minutes === undefined) {
    // End date is EXCLUSIVE for all-day events (the calendar core's contract).
    const next = new Date(`${opts.day}T00:00:00`);
    next.setDate(next.getDate() + 1);
    const iso = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}-${String(next.getDate()).padStart(2, "0")}`;
    return {
      ...common,
      allDay: true,
      start: { ts: Date.parse(`${opts.day}T00:00:00Z`), date: opts.day },
      end: { ts: Date.parse(`${iso}T00:00:00Z`), date: iso },
    };
  }
  const hh = String(Math.floor(opts.minutes / 60)).padStart(2, "0");
  const mm = String(opts.minutes % 60).padStart(2, "0");
  const startTs = new Date(`${opts.day}T${hh}:${mm}:00`).getTime();
  const endTs = startTs + Math.max(5, Math.round(opts.durationMinutes ?? 60)) * 60 * 1000;
  return { ...common, allDay: false, start: { ts: startTs }, end: { ts: endTs } };
}

export interface CreateEntryEventOptions {
  adapter: IVaultAdapter;
  /**
   * Writes the appointment. A CALLBACK, not a provider target, because each
   * shell reaches the calendar its own way — the desktop through its runtime,
   * the phone through `createPimEvent`, which carries the shared write rules
   * (conflict guard, error surface, immediate re-pull). Everything that decides
   * what the LINK means stays here.
   */
  createEvent: (calendarKey: string, draft: PimEventCreate) => Promise<{ uid: string }>;
  /** "<accountId> <calendarId>" as picked. */
  calendarKey: string;
  notePath: string;
  title: string;
  day: string;
  minutes?: number;
  durationMinutes?: number;
  /** The column the entry's date lives in — stored in the anchor. */
  dateField: string;
  allPaths?: string[];
}

export interface CreateEntryEventResult {
  uid: string;
  accountId: string;
  calendarId: string;
  /** False when the appointment exists but the note could not be anchored. A
   * warning, never a failure: the appointment is the delivery. */
  anchored: boolean;
}

export async function createEntryEvent(opts: CreateEntryEventOptions): Promise<CreateEntryEventResult> {
  const key = splitCalendarKey(opts.calendarKey);
  if (!key) throw new Error("no calendar selected");

  const noteTarget = wikiTargetForPath(opts.notePath, opts.allPaths ?? [opts.notePath]);
  const draft = buildEntryEventDraft({
    title: opts.title,
    day: opts.day,
    minutes: opts.minutes,
    durationMinutes: opts.durationMinutes,
    noteTarget,
  });
  // The same appointment tried again keeps its uid (issue 119).
  const where = `${createVaultKey(opts.adapter)} ${opts.calendarKey}`;
  const res = await opts.createEvent(opts.calendarKey, { ...draft, ...createTryFor("entry-event", where, { note: opts.notePath, draft }, draft) });
  forgetCreateUid("entry-event", where, { note: opts.notePath, draft });

  // `anchored` is decided here and nowhere else: the appointment already
  // exists, so a note that cannot be written is a warning, not a rollback.
  let anchored: boolean;
  try {
    const anchor: EntryEventAnchor = {
      uid: res.uid,
      account: key.accountId,
      calendar: key.calendarId,
      dateField: opts.dateField,
      start: opts.minutes === undefined
        ? opts.day
        : `${opts.day} ${String(Math.floor(opts.minutes / 60)).padStart(2, "0")}:${String(opts.minutes % 60).padStart(2, "0")}`,
      // The instant Plainva creates the appointment at (every provider keeps it); an all-day entry has none.
      ...(draft.allDay || draft.start.ts === undefined ? {} : { at: instantText(draft.start.ts) }),
    };
    // setFrontmatterPath, NOT upsertFrontmatterKeys: the latter replaces the
    // whole `plainva` map and would drop a sibling `plainva.pim` or
    // `plainva.blocks` anchor. And into the note as it lies there now — the
    // provider call took its time.
    await updateVaultText(opts.adapter, opts.notePath, (content) =>
      setFrontmatterPath(content, [...ENTRY_EVENT_PATH], [...readEntryEvents(content), anchor])
    );
    anchored = true;
  } catch {
    anchored = false;
  }

  return { uid: res.uid, accountId: key.accountId, calendarId: key.calendarId, anchored };
}

/** What one note's anchors imply after looking at the loaded events. */
export interface EntryEventReconcile {
  /** The appointment moved: write this day into the entry's date column. */
  moves: { dateField: string; day: string; minutes?: number }[];
  /**
   * For each anchor of `keep`, what becomes of it: `move` (its date, `start` and `at` are written), `at` (only `at`
   * is filled in, the date stays; anker-wanduhr-je-geraet, variant B), or `keep` (nothing).
   */
  changes: ("keep" | "move" | "at")[];
  /** Anchors whose appointment the provider proved deleted — drop them. The NOTE
   * stays: a deleted appointment is not a deleted entry, and silently removing
   * someone's note because a calendar changed would be indefensible. */
  dropped: EntryEventAnchor[];
  /** The anchors that survive, in order, for writing back. */
  keep: EntryEventAnchor[];
}

/**
 * Compares a note's anchors against the loaded appointments.
 *
 * `known` names the accounts whose events are actually IN `events`, `window`
 * the day range they were loaded for. An anchor of an account that was not
 * loaded — or of a day outside the window — is left alone — "I did not look there" and
 * "it is gone" are different answers, and treating the first as the second
 * would drop anchors every time an account is briefly unreachable.
 *
 * `gone` names the anchors (`${account} ${uid}`) whose appointment the provider proved deleted (a deletion it
 * reported, or its answer to a question about that one event; anker-loeschurteil-ohne-beleg). Only these are
 * dropped: an appointment that has no row may as well have moved out of the window, and its link stays until the
 * provider has said which (the question is the caller's, `missingEventVerdict`).
 *
 * `zone` is the device's zone now (`deviceZone`). A timed row whose instants were
 * read in another zone, or in one not known (`wallZone`), says nothing about the
 * appointment's wall clock here: its anchor is left alone, as one that was not
 * looked at (anker-nach-zonenwechsel, 2026-12-30). Read in the new zone, a
 * floating 20:00 from Berlin would be 04:00 in Tokyo, and no pull writes a row
 * before the window again. Pure.
 */
export function reconcileEntryEvents(
  anchors: readonly EntryEventAnchor[],
  events: readonly PimEventRow[],
  known: ReadonlySet<string>,
  dayKeyOf: (row: PimEventRow) => string,
  minutesOf: (row: PimEventRow) => number | undefined,
  window: { startDay: string; endDay: string } | undefined,
  zone: string | undefined,
  gone: ReadonlySet<string>
): EntryEventReconcile {
  const byUid = new Map<string, PimEventRow>();
  for (const e of events) byUid.set(`${e.accountId} ${e.uid}`, e);

  const moves: EntryEventReconcile["moves"] = [];
  const dropped: EntryEventAnchor[] = [];
  const keep: EntryEventAnchor[] = [];
  const changes: EntryEventReconcile["changes"] = [];

  for (const a of anchors) {
    const row = byUid.get(`${a.account} ${a.uid}`);
    if (!row) {
      // Same distinction as the unknown account, one layer down: the cache only
      // holds a WINDOW of the calendar (past 60d / future 400d). An anchor whose
      // own day lies outside it was never looked for, so its absence says
      // nothing. Without this every appointment older than two months would
      // quietly lose its link on the next cycle.
      const outside = window ? a.start.slice(0, 10) < window.startDay || a.start.slice(0, 10) > window.endDay : false;
      if (known.has(a.account) && !outside && gone.has(`${a.account} ${a.uid}`)) dropped.push(a);
      else {
        keep.push(a);
        changes.push("keep");
      }
      continue;
    }
    if (zone !== undefined && !readHere(row, zone)) {
      keep.push(a);
      changes.push("keep");
      continue;
    }
    const day = dayKeyOf(row);
    const minutes = minutesOf(row);
    const start = minutes === undefined
      ? day
      : `${day} ${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
    const move = () => moves.push({ dateField: a.dateField, day, ...(minutes !== undefined ? { minutes } : {}) });
    // A row with a fixed instant is judged by it (`judgeAnchorInstant`): a row read here whose zone is not a name
    // holds in every zone (`wallZone` undefined; a provider with fixed times had its `null` made undefined by the
    // caller). A floating or all-day row is judged by its wall clock, as before.
    const verdict = judgeAnchorInstant(a, row, start, row.wallZone !== null);
    if (verdict.kind === "same") {
      keep.push(a);
      changes.push("keep");
    } else if (verdict.kind === "fill") {
      keep.push(withInstant(a, a.start, verdict.at));
      changes.push("at");
    } else if (verdict.kind === "moved" || verdict.kind === "legacy") {
      move();
      keep.push(withInstant(a, start, verdict.at));
      changes.push("move");
    } else if (start !== a.start) {
      // The wall clock decides; a write drops an `at` left from when the row was a fixed instant.
      move();
      keep.push(withInstant(a, start, undefined));
      changes.push("move");
    } else {
      keep.push(a);
      changes.push("keep");
    }
  }
  return { moves, dropped, keep, changes };
}

/**
 * An anchor on `start` with `at` (none where undefined), its other keys in their order and `at` behind them, the
 * order `createEntryEvent` writes. Pure.
 */
export function withInstant(anchor: EntryEventAnchor, start: string, at: string | undefined): EntryEventAnchor {
  const { at: _was, ...rest } = anchor;
  return at === undefined ? { ...rest, start } : { ...rest, start, at };
}

/** Whether a row's start reads as its wall clock in `zone`: an all-day day always, a timed row when its instants hold
 * in every zone or were read in this one. A row stored before the cache knew (`wallZone === null`) does not. */
function readHere(row: PimEventRow, zone: string): boolean {
  if (row.allDay) return true;
  return row.wallZone === undefined || row.wallZone === zone;
}

/** The date value to write into the entry's column for a move. Keeps the time
 * only when the appointment has one — writing "T00:00" onto an all-day entry
 * would turn a day into a midnight appointment. Pure. */
export function entryDateValue(move: { day: string; minutes?: number }): string {
  if (move.minutes === undefined) return move.day;
  const hh = String(Math.floor(move.minutes / 60)).padStart(2, "0");
  const mm = String(move.minutes % 60).padStart(2, "0");
  return `${move.day}T${hh}:${mm}`;
}
