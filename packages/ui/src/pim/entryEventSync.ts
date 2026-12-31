import {
  deleteFrontmatterPath,
  setFrontmatterPath,
  PLAINVA_NAMESPACE_KEY,
  deviceZone,
  hasFixedTimes,
  pimWindowRange,
  updateVaultText,
  type IVaultAdapter,
  type PimEventRow,
} from "@plainva/core";
import { withNoteProperty } from "../base/writeProperty";
import { entryDateValue, readEntryEvents, reconcileEntryEvents, withInstant, type EntryEventAnchor } from "./entryEvent";
import { eventDayKeys } from "./eventDays";

/**
 * The write-back of the writing connection (S19, plan P9b): an entry that was
 * put in the calendar follows its appointment.
 *
 * Both shells run it (open-items plan 3.87 no. 16): it lived in the desktop,
 * and on the phone nobody called it, so an entry kept only from the phone
 * kept its old date and an anchor whose appointment was gone.
 *
 * It runs on the same hook as the task reconciler (after every completed PIM
 * cycle) and touches ONLY notes that carry a `plainva.events` anchor — found in
 * the INDEX, so a vault without a single scheduled entry costs one query and no
 * file reads at all.
 *
 * Two rules keep it from destroying anything:
 *
 *  - It never deletes a note. A vanished appointment drops the anchor and
 *    leaves everything else — the date column keeps its value.
 *  - "I did not look there" is not "it is gone": accounts that were not loaded,
 *    and days outside the cached window, keep their anchors (see
 *    `reconcileEntryEvents`).
 */

export interface EntryEventSyncDeps {
  adapter: IVaultAdapter;
  /** Raw index access — the anchors are read from the indexed `plainva`
   * namespace, not from disk. */
  db: { query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]> };
  cache: {
    listAccounts(): Promise<{ id: string; enabled?: boolean; provider?: string }[]>;
    /** Whether the provider proved the event deleted; otherwise the question is put down (`PimCacheRepository`). */
    missingEventVerdict(accountId: string, calId: string, uid: string, now: number): Promise<"gone" | "asked">;
    getEventByUid(accountId: string, calId: string, uid: string): Promise<PimEventRow | null>;
  };
  /** The day range the event cache was filled for. */
  window: { startDay: string; endDay: string };
  /** The device's zone; `deviceZone()` when absent. */
  zone?: string;
  /** The clock a question about a missing event is put down with; `Date.now` when absent. */
  now?: () => number;
  /**
   * How long one run may spend filling `at` into anchors that only lack it (`ENTRY_EVENT_FILL_BUDGET_MS` when
   * absent), measured on `workClock` from the first fill on, the turns given away included. Moves and dropped
   * anchors are written first and do not count; what is left is filled in by the next run.
   */
  fillBudgetMs?: number;
  /** The clock the fill budget is measured on; `performance.now` when absent. */
  workClock?: () => number;
  /** Gives the turn away, every `ENTRY_EVENT_FILL_SLICE_MS` of filling; a macrotask when absent. */
  yieldTurn?: () => Promise<void>;
  /**
   * Whether the run may write (`FilesFreshness.mayWrite`; true when absent). False: every note is judged as always,
   * a question about a missing appointment is put down as always, and nothing is written; `deferred` counts the
   * notes left, which the next run judges anew. Until the file sync has ended a cycle since the vault opened or the
   * app came back, a note here may be older than what another device already wrote into it.
   */
  mayWrite?: boolean;
}

/**
 * The work one run of the write-back may spend filling `at` into anchors written before it existed (variant B of
 * anker-wanduhr-je-geraet; a note gets one write that adds the line `at:` and changes nothing else). A vault of old
 * anchors is filled over a few runs instead of in one long one; the coordination's start value, measured at the real
 * chain before landing.
 */
export const ENTRY_EVENT_FILL_BUDGET_MS = 2000;

/**
 * How long the fill works before it gives the turn away. Not after every note: a macrotask costs a millisecond in
 * Node and up to four in a WebView, which is more than one note's write (measured 2026-12-31).
 */
export const ENTRY_EVENT_FILL_SLICE_MS = 10;

export interface EntryEventSyncResult {
  /** Notes whose anchors this run went through, and the working copy of an
   * open conflict that took the change too — for the index queue. */
  changedNotes: string[];
  errors: string[];
  /** Notes that only lack `at` and were left for the next run, the fill budget spent. */
  fillsLeft: number;
  /** Notes this run would have written and did not, the run not allowed to write (`mayWrite`). */
  deferred: number;
}

/** Path -> anchors, straight from the index. Malformed namespace JSON is
 * skipped, never thrown: a hand-edited frontmatter must not stop the cycle. */
export async function loadAnchoredNotes(
  db: EntryEventSyncDeps["db"]
): Promise<Map<string, EntryEventAnchor[]>> {
  const rows = await db.query(
    `SELECT f.path AS path, p.value AS value
       FROM properties p JOIN files f ON f.id = p.file_id
      WHERE p.key = ?`,
    [PLAINVA_NAMESPACE_KEY]
  );
  const out = new Map<string, EntryEventAnchor[]>();
  for (const row of rows) {
    const path = String(row.path ?? row.PATH ?? "");
    const raw = row.value ?? row.VALUE;
    if (!path || typeof raw !== "string" || !raw.includes("events")) continue;
    try {
      const ns = JSON.parse(raw) as Record<string, unknown>;
      const list = ns.events;
      if (!Array.isArray(list)) continue;
      const anchors = list.filter(
        (a): a is EntryEventAnchor =>
          !!a &&
          typeof a === "object" &&
          typeof (a as EntryEventAnchor).uid === "string" &&
          (a as EntryEventAnchor).uid.length > 0 &&
          typeof (a as EntryEventAnchor).dateField === "string"
      );
      if (anchors.length > 0) out.set(path, anchors);
    } catch {
      /* malformed namespace JSON — this note has no usable anchors */
    }
  }
  return out;
}

/** The value of the entry's date column for an anchor's start, which `reconcileEntryEvents` writes as the day, or the day and `HH:MM`. */
function dateOfStart(start: string): string {
  const [day, time] = start.split(" ");
  if (!time) return day;
  const [hours, minutes] = time.split(":").map(Number);
  return entryDateValue({ day, minutes: hours * 60 + minutes });
}

/**
 * Days at each edge of the worker's window on which an absent appointment never counts as gone (review 2026-12-29,
 * F-B). Near an edge the cache may lack an event the provider still has: the provider decides what it lists in
 * its own zone (an all-day or floating time), Plainva places the event's day in the device's, and the two readings
 * lie up to `WALL_CLOCK_SPREAD_MS` (27 hours) apart; the day the edge falls on is only partly read besides.
 *
 * The reckoning: the first day judged starts at a local midnight at least `n - 1` days after the one following the
 * edge, less an hour where summer time begins between them. Its first moment lies `(n - 1) * 24 - 1` hours or more
 * inside the window, and that must exceed the spread: with 27 hours, `n = 3` (47 hours). Then every provider, in
 * whatever zone, still lists the event, the pull writes its row, and only a real deletion leaves it absent. The
 * same holds at the far edge for the last day judged. The number is written out (a day in milliseconds is a day
 * key's business here, `scripts/guards/dayArithmetic.mjs`); the test of `entryEventWindow` checks it against
 * `WALL_CLOCK_SPREAD_MS` for every hour of a year.
 */
export const ENTRY_EVENT_EDGE_DAYS = 3;

/**
 * The days of the window the PIM worker fills its cache for (`pimWindowRange`, the reckoning of
 * `PimWorker.windowRange`), as local day keys, without `ENTRY_EVENT_EDGE_DAYS` at each edge: outside them an
 * absent appointment means "not looked at", not "gone". One answer for both shells.
 */
export function entryEventWindow(now: Date = new Date()): { startDay: string; endDay: string } {
  const dayOf = (ts: number, offset: number) => {
    const d = new Date(ts);
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const { startTs, endTs } = pimWindowRange(now.getTime());
  return { startDay: dayOf(startTs, ENTRY_EVENT_EDGE_DAYS), endDay: dayOf(endTs, -ENTRY_EVENT_EDGE_DAYS) };
}

/** Whether an anchor's day lies in the window (`reconcileEntryEvents` reads the same). */
function inWindow(start: string, window: { startDay: string; endDay: string }): boolean {
  const day = start.slice(0, 10);
  return day >= window.startDay && day <= window.endDay;
}

export async function runEntryEventSync(deps: EntryEventSyncDeps): Promise<EntryEventSyncResult> {
  const result: EntryEventSyncResult = { changedNotes: [], errors: [], fillsLeft: 0, deferred: 0 };
  const anchored = await loadAnchoredNotes(deps.db);
  if (anchored.size === 0) return result;

  // The zone the rows' wall clocks are read in here, once for the run (`reconcileEntryEvents`).
  const zone = deps.zone ?? deviceZone();
  const now = deps.now?.() ?? Date.now();
  const accounts = await deps.cache.listAccounts();
  const known = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
  // Only a CalDAV time can lean on the device's zone (floating, or a TZID the object does not define). A row of
  // another provider stored before the cache knew (`wallZone === null`) holds in every zone, and is judged as one.
  const fixedTimes = new Set(accounts.filter((a) => hasFixedTimes(a.provider)).map((a) => a.id));

  // In the order of their paths, so a run that stops at its fill budget goes on where it stopped.
  const notes = [...anchored].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const fills: Array<() => Promise<void>> = [];
  for (const [path, anchors] of notes) {
    try {
      // Look each anchor's appointment up by uid — NOT through the visible
      // event list: an unselected calendar is hidden, not deleted.
      const events: PimEventRow[] = [];
      const proven = new Set<string>();
      for (const a of anchors) {
        if (!known.has(a.account)) continue;
        const row = await deps.cache.getEventByUid(a.account, a.calendar, a.uid);
        if (row) events.push(row.wallZone === null && fixedTimes.has(a.account) ? { ...row, wallZone: undefined } : row);
        // Outside the window an absent row is "not looked at" (`reconcileEntryEvents`), and nothing is asked.
        else if (inWindow(a.start, deps.window) && (await deps.cache.missingEventVerdict(a.account, a.calendar, a.uid, now)) === "gone") {
          proven.add(`${a.account} ${a.uid}`);
        }
      }
      const out = reconcileEntryEvents(
        anchors,
        events,
        known,
        (row) => eventDayKeys(row)[0] ?? "",
        (row) => {
          if (row.allDay || row.start.ts === undefined) return undefined;
          const d = new Date(row.start.ts);
          return d.getHours() * 60 + d.getMinutes();
        },
        deps.window,
        zone,
        proven
      );
      if (out.moves.length === 0 && out.dropped.length === 0 && !out.changes.includes("at")) continue;
      // Not yet: the note may be older here than at the provider of the files (`mayWrite`). Judged, not written;
      // the fill budget is not touched. Named bounds (anker-wanduhr-je-geraet, part 1 of the coordination's variant):
      //  - two devices in two zones that judge an anchor without `at` for the first time within the same window of
      //    about 30 s (one's write uploaded, the other's pull not yet run): one conflict copy per note, nothing lost
      //    silently;
      //  - a device still on a version without `at`, in another zone, until it is updated;
      //  - a folder service outside Plainva: Plainva does not know when another device's writes arrive (no file sync
      //    target, so `mayWrite` holds at once).
      if (deps.mayWrite === false) {
        result.deferred++;
        continue;
      }

      // A move is the date in the entry's own column AND the anchor's new
      // start, and both go into a text in ONE change: a date that could not be
      // written leaves the anchor on its old start, so the next cycle sees the
      // move again — an anchor moved without its date would forget it.
      //
      // The change is made of the text that carries the anchors — the note as
      // it lies there, and where it has an open conflict the user's own
      // version, which the index never read. So it goes by what that text
      // says: a dropped anchor goes wherever it stands; a moved one gets its
      // date and its start where it still stands on the start AND the `at`
      // this run judged it on; every other anchor — one only that version has,
      // one that stands elsewhere there for another reason — stays, and so does
      // its date.
      //
      // The verdict was made of the anchor in the index, which can lag behind the text (a file cycle has just
      // fetched another device's version and the index has not read it yet; second review of
      // anker-wanduhr-je-geraet, H1). The verdict depends on nothing of the note but the anchor's `start` and `at`
      // (`judgeAnchorInstant`): where the text carries the same two, the verdict on the text is the same; where it
      // carries others, nothing is written, and the next run judges the text the index has read by then. A date
      // changed by hand meanwhile therefore stays where the anchor has `at` (an `at` filled in elsewhere makes it
      // another anchor), as the user guide says. A dropped anchor needs no such care: it goes because the provider
      // proved its appointment deleted, which no version of the note can make otherwise.
      const key = (a: EntryEventAnchor) => JSON.stringify([a.account, a.uid, a.dateField]);
      const gone = new Set(out.dropped.map(key));
      // `keep` holds the anchors that survive, in the order they came in: the
      // n-th of them belongs to the n-th anchor that was not dropped. Where
      // that does not hold, nothing is paired by guessing — a wrong pair would
      // write one appointment's day into another entry's date.
      // An anchor as the run judged it: its key, the start it is on (an anchor written by hand may have none, which
      // reads `null` here) and its `at`. A move and a fill are both found by it: one that got another start or another
      // `at` meanwhile is another device's or the user's, and stays.
      const filling = (a: EntryEventAnchor) => JSON.stringify([a.account, a.uid, a.dateField, a.start, typeof a.at === "string" ? a.at : null]);
      const dropped = new Set<EntryEventAnchor>(out.dropped);
      const moved = new Map<string, EntryEventAnchor>();
      const filled = new Map<string, string>();
      let n = 0;
      for (const anchor of anchors) {
        if (dropped.has(anchor)) continue;
        const change = out.changes[n];
        const kept = out.keep[n++];
        if (!kept || key(kept) !== key(anchor)) throw new Error("entry_event_anchors_out_of_order");
        if (change === "move") moved.set(filling(anchor), kept);
        else if (change === "at" && typeof kept.at === "string") filled.set(filling(anchor), kept.at);
      }
      // Collects its own failure: a fill runs after this loop, outside its `try`.
      const write = async () => {
        try {
          const update = await updateVaultText(deps.adapter, path, (content) => {
            const own = readEntryEvents(content);
            let text = content;
            let touched = false;
            const next: EntryEventAnchor[] = [];
            for (const anchor of own) {
              if (gone.has(key(anchor))) {
                touched = true;
                continue;
              }
              const to = moved.get(filling(anchor));
              const at = filled.get(filling(anchor));
              if (to !== undefined) {
                text = withNoteProperty(text, anchor.dateField, dateOfStart(to.start));
                next.push(withInstant(anchor, to.start, to.at));
                touched = true;
              } else if (at !== undefined) {
                next.push(withInstant(anchor, anchor.start, at));
                touched = true;
              } else {
                next.push(anchor);
              }
            }
            if (!touched) return null;
            // The last anchor gone takes its key with it (3.87 no. 18): setting the
            // path to nothing wrote `events: null` into the note.
            return next.length > 0
              ? setFrontmatterPath(text, ["plainva", "events"], next)
              : deleteFrontmatterPath(text, ["plainva", "events"]);
          });
          result.changedNotes.push(path);
          if (update.conflict?.changed) result.changedNotes.push(update.conflict.workingCopyPath);
        } catch (e) {
          result.errors.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
        }
      };
      // A note with a move or a dropped anchor is written now, its fills with it; one that only lacks `at` waits for
      // the fill budget below.
      if (moved.size > 0 || out.dropped.length > 0) await write();
      else fills.push(write);
    } catch (e) {
      result.errors.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // The fills, in the order of their paths, as long as the budget lasts; the turn is given away every slice.
  const clock = deps.workClock ?? (() => performance.now());
  const budget = deps.fillBudgetMs ?? ENTRY_EVENT_FILL_BUDGET_MS;
  const yieldTurn = deps.yieldTurn ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const started = clock();
  let turn = started;
  for (const [i, fill] of fills.entries()) {
    if (clock() - started >= budget) {
      result.fillsLeft = fills.length - i;
      break;
    }
    await fill();
    if (clock() - turn >= ENTRY_EVENT_FILL_SLICE_MS) {
      await yieldTurn();
      turn = clock();
    }
  }
  return result;
}

/** The anchors a note carries, read from DISK — for the cascade deletion plan,
 * which must show what a delete would leave behind at the provider even for a
 * note the index has not caught up with. */
export async function entryEventsOf(adapter: IVaultAdapter, path: string): Promise<EntryEventAnchor[]> {
  try {
    return readEntryEvents(await adapter.readTextFile(path));
  } catch {
    return [];
  }
}
