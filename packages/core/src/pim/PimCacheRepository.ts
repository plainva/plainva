import { scrubKeptParseExcerpts, withoutParseExcerpt } from "../parseErrorText.js";
import { BatchStatement, IDatabaseAdapter } from "../db/IDatabaseAdapter.js";
import type { PimAttendee, PimAttendeeStatus, PimCalendar, PimEvent, PimProviderId, PimTask, PimTaskList } from "./types.js";
import { isSignInFailure, type SyncErrorKind } from "../sync/errorKind.js";
import type { SignInVerdict } from "../sync/signInVerdict.js";
import { decodeBlockRefs, encodeBlockRefs } from "./blockLinks.js";
import { WALL_CLOCK_SPREAD_MS } from "./wallClockSpread.js";

/**
 * SQL layer of the PIM cache (index DB, appData — never the vault). Events are
 * replaced per (account, calendar, window) in one shot: the windowed full
 * refresh keeps reconcile logic trivial and cannot leak deleted remote events.
 * All statements are chunked multi-row inserts (the sqlx pool round-trips per
 * execute — same lesson as the indexer's P2.4 batching).
 *
 * **Every replace is ONE atomic step** (plan Befunde 2026-10-06, K1). A replace
 * used to be a DELETE followed by its INSERTs as separate, individually
 * committed statements — and the desktop adapter's `transaction()` is a
 * JavaScript queue, not a database transaction. So a reader that asked between
 * the two saw an empty calendar, and an insert that failed (a locked database
 * while the indexer wrote) left it empty for good: the rows were already gone.
 * The statements of a replace are now built first and handed over together
 * (`writeAtomic`); a reader sees the old state or the new one.
 */


/** An error as it is kept: never with the piece of input a parse failure quoted. */
function keptError(error: string | null | undefined): string | null {
  return typeof error === "string" ? withoutParseExcerpt(error) : null;
}

const SIGN_IN_VERDICTS: readonly SignInVerdict[] = ["rejected", "transient", "config", "unknown"];

/** A stored verdict as it reads: one of the four words, else none (an older build's row, or damage). */
function storedVerdict(raw: string | null | undefined): SignInVerdict | null {
  return SIGN_IN_VERDICTS.includes(raw as SignInVerdict) ? (raw as SignInVerdict) : null;
}

/**
 * Whether a kept failure is a sign-in the provider refused (review B-1). The
 * verdict the run gave it decides where one was stored: the kept text is cut
 * and has lost the HTTP status, so judged again it could read otherwise. A
 * row of an older build carries none and is read from its text, as before;
 * either way only a failure kept as `fatal` counts.
 */
export function keptSignInRefused(state: { lastError: string | null; lastErrorKind: SyncErrorKind | null; lastErrorVerdict?: SignInVerdict | null } | null | undefined): boolean {
  if (!state || state.lastErrorKind !== "fatal") return false;
  if (state.lastErrorVerdict) return state.lastErrorVerdict === "rejected";
  return isSignInFailure(state.lastError ?? "");
}

export interface PimAccountRow {
  id: string;
  provider: PimProviderId;
  label: string;
  /** Non-secret JSON config; OAuth compatibility fields are device-local and never shared. */
  config: Record<string, unknown>;
  enabled: boolean;
}

export interface PimEventRow extends PimEvent {
  accountId: string;
}

/** The reconciled field surface of a task note (stage 3 three-way merge). */
export interface PimTaskFields {
  title: string;
  due: string | null;
  completed: boolean;
  /**
   * Only in a stored base (B2): the date column whose property in the note
   * held `due` when it was agreed. A base without it, or naming another
   * column than the database's date column now - written while the database
   * had no date column, for a note without a date, by a build before this
   * field existed, or before the column was renamed - means a note that
   * carries NO due property does not speak for the due date: it is given the
   * agreed one instead of being read as "cleared". That reading pushed the
   * provider's dates away the moment a date column was added or renamed. A
   * note that carries a date always speaks for it.
   */
  dueHeldIn?: string;
  /**
   * Only in a stored base (issue 119, re-add): the etags this device wrote the
   * task away from with its own pushes. A provider that lists its own writes
   * late (iCloud) lists the task at one of them for a while after the push; that
   * listing is the state before the push, not a change made elsewhere, and is
   * not merged into the note - for `NOT_SHOWN_YET_MS` after the last push
   * (`pushedOn`), never longer: an etag that comes again (a field hash, a
   * version that does not move) cannot stop the task's sync.
   */
  pushedOver?: string[];
  /** Only with `pushedOver`: when this device last pushed the task (ms). */
  pushedOn?: number;
  /**
   * Only in a tombstone (issue 119, re-add): the etag at which this device
   * deleted the task at the provider. A listing at that etag is the deleted
   * task listed late; one at any other etag is a task the provider holds again.
   */
  deletedAt?: string;
  /**
   * Only in a tombstone: when this device deleted the task at the provider
   * (ms). A task still listed `NOT_SHOWN_YET_MS` later is one the provider holds
   * (restored unchanged, from a trash bin that keeps its etag; a provider
   * without etags) and is taken in again.
   */
  deletedOn?: number;
  /**
   * Only in the row of a task whose note was deleted in Plainva with the
   * deletion confirmed and its undo window over (`aufgaben-loeschung-ueber-neustart`):
   * the order to delete the task at the provider, kept on the device so it
   * survives the end of the session. `on` is when the window closed (ms),
   * `note` the path of the deleted note, `listed` the task as the cache
   * listed it at that moment - the state the person deleted it at: the
   * provider task is deleted only while it still is that. An older build
   * ignores the field.
   */
  confirmedDeletion?: {
    on: number;
    note: string;
    listed: { etag?: string; title: string; due: string | null; completed: boolean };
    /** How long it has waited in running sessions, and when that was last counted (`keptDeletionWaited`). */
    waited?: number;
    seen?: number;
  };
  /**
   * Only in a stored base: the task as the provider answered this device's
   * last write - its etag and fields (review F9 of
   * `aufgaben-loeschung-ueber-neustart`). A write that changed a field the
   * note cannot hold, or that the provider moved on inside the save, leaves
   * the row without an etag; a confirmed deletion still knows the state this
   * device put there. Kept only while the row has no etag; replaced by the
   * next write, dropped by the next agreement without one.
   */
  pushedAs?: { etag?: string; title: string; due: string | null; completed: boolean };
}

/** Reconcile bookkeeping of one remote task <-> vault note pair. A row with
 * `notePath: null` is a TOMBSTONE: the note was deleted locally, the remote
 * task stays untouched and is never re-imported. */
export interface PimTaskStateRow {
  accountId: string;
  listId: string;
  uid: string;
  notePath: string | null;
  remoteEtag: string | null;
  baseFields: PimTaskFields | null;
}

export interface PimAccountCacheSnapshot {
  version: 1;
  accountId: string;
  tables: Record<PimAccountCacheTable, Array<Record<string, unknown>>>;
}

type PimAccountCacheTable =
  | "pim_accounts"
  | "pim_calendars"
  | "pim_events"
  | "pim_tasklists"
  | "pim_tasks"
  | "pim_state"
  | "pim_task_state";

/** The `pim_state` scope that carries the account row's revision (F21). */
const ACCOUNT_ROW_SCOPE = "account-row";
/** The `pim_state` scope that carries when a refused sign-in is asked again (`PimSignInPlan`). */
const SIGN_IN_PLAN_SCOPE = "signin-plan";

/**
 * When an account whose sign-in the provider refused is asked again on its
 * own (review of `anmelde-urteil`, H1). Stored, so a restart does not ask it
 * again: a server that locks an account or an address after a few wrong
 * passwords must not be knocked on by every start of the app.
 */
export interface PimSignInPlan {
  /** Refusals in a row, the first one included. */
  refusals: number;
  /** Not asked on its own before this time. */
  next: number;
  /** The sign-in revision the refusals were about; a new sign-in starts over. */
  revision: string | null;
}
let accountRevisions = 0;

/**
 * Every table and column one account's snapshot carries (`snapshotAccount`, `restoreAccount`). A column missing here
 * is lost on a restore, so each table lists every column the schema gives it, the additive ones included; the guard
 * in `test/pim-account-snapshot-columns.test.ts` compares the lists with the schema.
 */
export const ACCOUNT_CACHE_TABLES: ReadonlyArray<{
  name: PimAccountCacheTable;
  accountColumn: "id" | "account_id";
  columns: readonly string[];
}> = [
  { name: "pim_accounts", accountColumn: "id", columns: ["id", "provider", "label", "config", "enabled"] },
  { name: "pim_calendars", accountColumn: "account_id", columns: ["account_id", "cal_id", "name", "color", "selected", "read_only"] },
  {
    name: "pim_events",
    accountColumn: "account_id",
    columns: [
      "account_id", "cal_id", "uid", "title", "start_ts", "end_ts", "start_date", "end_date",
      "all_day", "location", "description", "attendees", "status", "etag", "series_master",
      "recurrence", "href", "color", "rsvps", "block_of", "blocks", "reminders", "busy", "meeting_url", "categories",
      "status_kind", "working_loc", "wall_zone",
    ],
  },
  { name: "pim_tasklists", accountColumn: "account_id", columns: ["account_id", "list_id", "name", "selected"] },
  {
    name: "pim_tasks",
    accountColumn: "account_id",
    columns: ["account_id", "list_id", "uid", "title", "notes", "due", "completed", "etag", "updated_ts", "href", "recurring"],
  },
  { name: "pim_state", accountColumn: "account_id", columns: ["account_id", "scope", "cursor", "last_sync_ts", "last_error", "last_error_kind", "auth_revision", "last_error_verdict"] },
  {
    name: "pim_task_state",
    accountColumn: "account_id",
    columns: ["account_id", "list_id", "uid", "note_path", "remote_etag", "base_fields", "last_sync_ts"],
  },
];

const CHUNK = 80;

/**
 * The `wall_zone` of a row read in a zone nobody knows any more: an object stored before the cache knew, that could not
 * be read again (`markZoneUnknown`). No zone is called that, so the entry reconcile never judges such a row.
 */
export const WALL_ZONE_UNKNOWN = "?";
/**
 * The marks before it (review 2026-12-30, F11): an object not read again is asked twice more, each time at a full
 * refresh of its calendar (`unzonedEventObjects` with `marked`); a one-time failure does not make the mark final.
 */
export const WALL_ZONE_ASK_AGAIN = ["?2", "?1"] as const;

/** `start_ts` of a row that is not a series master, else NULL (for the spans of `unzonedEventObjects`). */
const OCCURRENCE_START = "CASE WHEN recurrence IS NOT NULL AND series_master IS NULL THEN NULL ELSE start_ts END";
/**
 * The instant of the RECURRENCE-ID a CalDAV occurrence's uid carries after its last `#` (`<uid>#<recurrence-id>`),
 * read as UTC (a floating or zoned id lies within a day of it), else null.
 */
function recurrenceIdTs(uid: string): number | null {
  const rid = uid.slice(uid.lastIndexOf("#") + 1);
  const m = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}:\d{2}))?/.exec(rid);
  if (!m) return null;
  const ts = Date.parse(`${m[1]}T${m[2] ?? "00:00:00"}Z`);
  return Number.isFinite(ts) ? ts : null;
}

/**
 * The rows that lie in a window, as a server's `time-range` reads an instance (RFC 4791 9.9: it starts before the
 * window's end and ends after its start; one without an end, or with its end at its start, counts when it starts in
 * the window). An all-day or multi-day row that ends exactly at the window's start does not reach into it.
 *
 * A series master keeps the narrower rule (it starts in the window): its times are the first occurrence's, not an
 * instance a server lists, and a master before the window goes by its own rule (no row points at it any more).
 * A row without a start is never in a window.
 *
 * `STARTS_IN` and `REACHES_IN` are the two arms; `IN_WINDOW` is both, for the rows of an object read anew, whose
 * rows the step writes again by the same reckoning (`applyEventDelta`). A full refresh clears the second arm only
 * where that holds too (`replaceEventWindow`, review 2026-12-29, H1).
 */
const STARTS_IN = `(start_ts >= ? AND start_ts < ?)`;
const startsInParams = (windowStartTs: number, windowEndTs: number) => [windowStartTs, windowEndTs];
const REACHES_IN = `(start_ts < ? AND end_ts > ? AND NOT (recurrence IS NOT NULL AND series_master IS NULL))`;
const reachesInParams = (windowStartTs: number) => [windowStartTs, windowStartTs];
const IN_WINDOW = `(${STARTS_IN} OR ${REACHES_IN})`;
const inWindowParams = (windowStartTs: number, windowEndTs: number) => [...startsInParams(windowStartTs, windowEndTs), ...reachesInParams(windowStartTs)];

/** The event columns every read selects — one list, so a new field cannot reach one query and miss another. */
const EVENT_COLUMNS =
  "e.account_id, e.cal_id, e.uid, e.title, e.start_ts, e.end_ts, e.start_date, e.end_date, e.all_day, " +
  "e.location, e.description, e.attendees, e.status, e.etag, e.series_master, e.recurrence, e.href, e.color, e.rsvps, e.block_of, e.blocks, " +
  "e.reminders, e.busy, e.meeting_url, e.categories, e.status_kind, e.working_loc, e.wall_zone";

function eventRowOf(r: Record<string, unknown>): PimEventRow {
  return {
    accountId: String(r.account_id),
    calendarId: String(r.cal_id),
    uid: String(r.uid),
    title: String(r.title ?? ""),
    start: { ts: Number(r.start_ts), date: r.start_date ? String(r.start_date) : undefined },
    end: { ts: Number(r.end_ts), date: r.end_date ? String(r.end_date) : undefined },
    allDay: Number(r.all_day) !== 0,
    location: r.location ? String(r.location) : undefined,
    description: r.description ? String(r.description) : undefined,
    attendees: r.attendees ? (safeJson(String(r.attendees)) as string[] | null) ?? undefined : undefined,
    status: (r.status as PimEvent["status"]) ?? undefined,
    etag: r.etag ? String(r.etag) : undefined,
    seriesMaster: r.series_master ? String(r.series_master) : undefined,
    recurrence: r.recurrence ? String(r.recurrence) : undefined,
    href: r.href ? String(r.href) : undefined,
    color: r.color ? String(r.color) : undefined,
    blockOf: r.block_of ? String(r.block_of) : undefined,
    blocks: r.blocks ? decodeBlockRefs(String(r.blocks)) : undefined,
    // `r.reminders` is NULL only when the event said nothing; "[]" round-trips
    // as the empty array, which means "no reminder" (S9).
    reminders: r.reminders != null ? (safeJson(String(r.reminders)) as number[] | null) ?? undefined : undefined,
    busy: (r.busy as PimEvent["busy"]) ?? undefined,
    meetingUrl: r.meeting_url ? String(r.meeting_url) : undefined,
    categories: r.categories ? (safeJson(String(r.categories)) as string[] | null) ?? undefined : undefined,
    statusKind: (r.status_kind as PimEvent["statusKind"]) ?? undefined,
    workingLocation: r.working_loc ? String(r.working_loc) : undefined,
    // "" holds in every zone (undefined on the row), NULL is a row stored before the column (`null`, not known).
    wallZone: r.wall_zone == null ? null : r.wall_zone === "" ? undefined : String(r.wall_zone),
    ...rsvpFields(r.rsvps),
  };
}

/**
 * Something the calendar is not showing fresh, for the line above it (K1).
 * Either a whole account (`calendarId` absent) or one calendar of an account
 * that otherwise syncs.
 */
export interface PimSyncProblem {
  accountId: string;
  accountLabel: string;
  provider: PimProviderId;
  calendarId?: string;
  calendarName?: string;
  /**
   * A task list of the account, or `""` for the account's listing of its task
   * lists (finding B2, 19.10.): the tasks side failed while the calendars may
   * be fine, and the task views say so instead of showing old ticks as news.
   */
  taskListId?: string;
  taskListName?: string;
  /** The last time this scope synced without an error; null = never. */
  since: number | null;
  /** The provider's or the store's own words. */
  error: string;
  /** The account is parked on its sign-in: asking again does not help. */
  signIn: boolean;
}

/** Meta key of `PimCacheRepository.accountsAfterRebuild`. */
export const ACCOUNTS_AFTER_REBUILD_KEY = "pim_accounts_after_rebuild";

export class PimCacheRepository {
  constructor(private db: IDatabaseAdapter) {}

  /**
   * Whether stored failures are held back until their account has been asked
   * (finding 2026-12-18). In memory on purpose — it
   * says what THIS run has asked, and the worker that asks is the one that
   * shares this instance with the views.
   *
   * After the app started or came back to the front, the views read the
   * failure the last run stored and drew it ("sign in again") before the
   * cycle they had just asked for came back with the answer that all was well.
   * The worker holds them back at `start()` and `recheck()`, and lets each go
   * once that account has been asked.
   */
  private holding = false;
  /** Accounts asked since the last `holdBackFailures()`. */
  private askedSinceHold = new Set<string>();

  /** Until when the hold lasts at most (`holdBackFailures`), and the clock it is read against. */
  private holdUntil = Infinity;
  private holdClock: () => number = () => Date.now();

  /**
   * Holds back the stored failures of every account until it has been asked
   * — or until `until`, whichever comes first (review F8): an attempt that
   * hangs must not hide what was stored for longer than that.
   */
  holdBackFailures(opts: { until?: number; now?: () => number } = {}): void {
    this.holding = true;
    this.askedSinceHold.clear();
    this.holdUntil = opts.until ?? Infinity;
    if (opts.now) this.holdClock = opts.now;
  }

  /** The account was asked: its stored state is current. True when it had been held back. */
  confirmFailures(accountId: string): boolean {
    if (!this.holding || this.askedSinceHold.has(accountId)) return false;
    this.askedSinceHold.add(accountId);
    return true;
  }

  /** Whether this account's stored failures are from before its first attempt in this run. */
  isFailureHeldBack(accountId: string): boolean {
    return this.holding && !this.askedSinceHold.has(accountId) && this.holdClock() < this.holdUntil;
  }

  /** When a refused sign-in is asked again on its own; null when no plan is stored. */
  async signInPlan(accountId: string): Promise<PimSignInPlan | null> {
    const raw = (await this.getScopeState(accountId, SIGN_IN_PLAN_SCOPE))?.cursor;
    if (!raw) return null;
    try {
      const plan = JSON.parse(raw) as Partial<PimSignInPlan>;
      // A count below one is damage, not a plan (review F-B): read as one, it
      // would ask hourly until it climbed back to one.
      if (!Number.isInteger(plan.refusals) || plan.refusals! < 1 || !Number.isFinite(plan.next)) return null;
      return { refusals: plan.refusals!, next: plan.next!, revision: typeof plan.revision === "string" ? plan.revision : null };
    } catch {
      return null;
    }
  }

  async setSignInPlan(accountId: string, plan: PimSignInPlan | null): Promise<void> {
    if (!plan) {
      await this.db.execute(`DELETE FROM pim_state WHERE account_id = ? AND scope = ?`, [accountId, SIGN_IN_PLAN_SCOPE]);
      return;
    }
    await this.db.execute(
      `INSERT OR REPLACE INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision) VALUES (?, ?, ?, ?, NULL, NULL, NULL)`,
      [accountId, SIGN_IN_PLAN_SCOPE, JSON.stringify(plan), Date.now()]
    );
  }

  /**
   * `getScopeState` as a view may show it: the failure of an account that has
   * not been asked yet in this run reads as none. The worker itself reads
   * `getScopeState`, which is never held back.
   */
  async shownScopeState(accountId: string, scope: string): ReturnType<PimCacheRepository["getScopeState"]> {
    const state = await this.getScopeState(accountId, scope);
    if (!state || !this.isFailureHeldBack(accountId)) return state;
    return { ...state, lastError: null, lastErrorKind: null, lastErrorVerdict: null };
  }

  /**
   * Runs the statements of one replace as a unit: the adapter's native batch
   * where it has one (a real transaction on its own connection on the desktop,
   * one native call on the phone), a transaction otherwise. Pure writes only —
   * whatever a replace needs to read, it reads before it builds the list.
   */
  private async writeAtomic(statements: BatchStatement[]): Promise<void> {
    if (statements.length === 0) return;
    if (this.db.runBatch) {
      await this.db.runBatch(statements);
      return;
    }
    await this.db.transaction(async (tx) => {
      for (const s of statements) await tx.execute(s.sql, s.params ?? []);
    });
  }

  // ---- accounts -----------------------------------------------------------

  /**
   * The accounts of an index database rebuilt at the start (both shells):
   * `"held"` from its first open until a settings-sync cycle has applied the
   * document's accounts — until then what this device exports for them is no
   * edit of its own (`ProfileSettingsPort.heldBack`) — then `"settled"`.
   * Null: a database that was never rebuilt, or not opened since.
   */
  async accountsAfterRebuild(): Promise<"held" | "settled" | null> {
    const row = await this.db.queryOne<{ value: string }>(`SELECT value FROM meta WHERE key = ?`, [ACCOUNTS_AFTER_REBUILD_KEY]);
    return row?.value === "held" || row?.value === "settled" ? row.value : null;
  }

  async setAccountsAfterRebuild(state: "held" | "settled"): Promise<void> {
    await this.db.execute(`INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)`, [ACCOUNTS_AFTER_REBUILD_KEY, state]);
  }

  async listAccounts(): Promise<PimAccountRow[]> {
    const rows = await this.db.query<{ id: string; provider: string; label: string | null; config: string | null; enabled: number }>(
      `SELECT id, provider, label, config, enabled FROM pim_accounts ORDER BY label`
    );
    return rows.map((r) => {
      const parsed = safeJson(r.config);
      return {
        id: r.id,
        provider: r.provider as PimProviderId,
        label: r.label ?? "",
        config: parsed && !Array.isArray(parsed) ? parsed : {},
        enabled: r.enabled !== 0,
      };
    });
  }

  /**
   * Writes the account row IN PLACE (finding 2026-09-24).
   *
   * Never `INSERT OR REPLACE`: SQLite resolves that conflict by deleting the old
   * row, and with foreign keys on the delete cascades to `pim_calendars` and
   * `pim_tasklists`. Every re-save — the connect wizard enabling the account,
   * every settings sync, every profile import — emptied both; the next pull
   * brought them back with every calendar and task list selected again, so
   * lists the person had switched off were imported into the vault once more.
   */
  async upsertAccount(row: PimAccountRow): Promise<void> {
    const values = [row.id, row.provider, row.label, JSON.stringify(row.config ?? {}), row.enabled ? 1 : 0] as const;
    const stored = await this.db.queryOne<{ provider: string; label: string | null; config: string | null; enabled: number }>(
      `SELECT provider, label, config, enabled FROM pim_accounts WHERE id = ?`,
      [row.id]
    );
    await this.db.execute(
      `INSERT INTO pim_accounts (id, provider, label, config, enabled) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET provider = excluded.provider, label = excluded.label,
         config = excluded.config, enabled = excluded.enabled`,
      [...values]
    );
    const same =
      stored !== null &&
      stored.provider === values[1] &&
      (stored.label ?? "") === values[2] &&
      (stored.config ?? "{}") === values[3] &&
      stored.enabled === values[4];
    // A new revision for every row that is new or changed (F21): the worker
    // reports a cycle as news when it meets one, so a rename, an account made
    // again under its old id, or one switched off and on between two cycles
    // reaches the views open beside it. A re-save of the same row - every
    // settings sync does one - leaves it alone.
    if (!same) {
      await this.db.execute(
        `INSERT OR REPLACE INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision) VALUES (?, ?, ?, ?, NULL, NULL, NULL)`,
        [row.id, ACCOUNT_ROW_SCOPE, `${Date.now().toString(36)}-${(++accountRevisions).toString(36)}-${Math.random().toString(36).slice(2, 8)}`, Date.now()]
      );
    }
  }

  /** The account row's revision (see `upsertAccount`); null for a row written before revisions existed. */
  async accountRevision(accountId: string): Promise<string | null> {
    return (await this.getScopeState(accountId, ACCOUNT_ROW_SCOPE))?.cursor ?? null;
  }

  /**
   * Rewrites one key of an account's config from its CURRENT value and nothing
   * else, so a worker that learned a fact about the account neither writes
   * back a row it read earlier nor drops what an import wrote meanwhile. The
   * read and the write run in one transaction. `next` returns undefined to
   * leave the row alone; a missing row stays missing. True when it wrote.
   */
  async updateAccountConfigValue(accountId: string, key: string, next: (current: unknown) => unknown): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const rows = await tx.query<{ config: string | null }>(`SELECT config FROM pim_accounts WHERE id = ?`, [accountId]);
      if (rows.length === 0) return false;
      const parsed = safeJson(rows[0].config);
      const config = parsed && !Array.isArray(parsed) ? { ...parsed } : {};
      const value = next(config[key]);
      if (value === undefined) return false;
      config[key] = value;
      await tx.execute(`UPDATE pim_accounts SET config = ? WHERE id = ?`, [JSON.stringify(config), accountId]);
      return true;
    });
  }

  /** Removes the account and every cached object belonging to it. The
   * calendars/tasklists rows cascade; events/tasks/state are keyed loosely and
   * are swept explicitly. */
  async deleteAccount(accountId: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const table of [...ACCOUNT_CACHE_TABLES].reverse()) {
        await tx.execute(`DELETE FROM ${table.name} WHERE ${table.accountColumn} = ?`, [accountId]);
      }
      // Not in a snapshot (a lost question is asked again), but gone with its account.
      await tx.execute(`DELETE FROM pim_event_lookups WHERE account_id = ?`, [accountId]);
    });
  }

  /**
   * Captures the complete non-secret local PIM state before a confirmed
   * account repair removes an orphan. The snapshot is device-local and must
   * never be written to the shared profile or diagnostics.
   */
  async snapshotAccount(accountId: string): Promise<PimAccountCacheSnapshot> {
    const tables = {} as PimAccountCacheSnapshot["tables"];
    for (const table of ACCOUNT_CACHE_TABLES) {
      tables[table.name] = await this.db.query<Record<string, unknown>>(
        `SELECT ${table.columns.join(", ")} FROM ${table.name} WHERE ${table.accountColumn} = ?`,
        [accountId],
      );
    }
    return { version: 1, accountId, tables };
  }

  /** Restores a snapshot exactly, including selection and sync cursors. */
  async restoreAccount(snapshot: PimAccountCacheSnapshot): Promise<void> {
    if (snapshot.version !== 1) throw new Error("unsupported-pim-account-cache-snapshot");
    await this.db.transaction(async (tx) => {
      for (const table of [...ACCOUNT_CACHE_TABLES].reverse()) {
        await tx.execute(`DELETE FROM ${table.name} WHERE ${table.accountColumn} = ?`, [snapshot.accountId]);
      }
      for (const table of ACCOUNT_CACHE_TABLES) {
        const rows = snapshot.tables[table.name] ?? [];
        for (const row of rows) {
          await tx.execute(
            `INSERT OR REPLACE INTO ${table.name} (${table.columns.join(", ")}) VALUES (${table.columns.map(() => "?").join(", ")})`,
            table.columns.map((column) => row[column] ?? null),
          );
        }
      }
    });
  }

  /**
   * Moves every cached row of one account onto another — the write half of
   * merging two sign-ins that turned out to be the same account.
   *
   * This is the dangerous one. `pim_task_state` is the ONLY thing that ties a
   * task note to the task it came from; drop a row here and the reconcile no
   * longer recognises the note, imports the task a second time and stops
   * propagating its deletion. That is why the rows are moved rather than
   * dropped and re-earned, and why this runs in one transaction.
   *
   * **The target wins every collision.** Where both accounts hold the same
   * (list, uid), the target's row is the one with the history — the note path
   * it learned, the etag it last saw. The source has at most half a cycle
   * behind it. `UPDATE OR IGNORE` skips the colliding row; the `DELETE` after
   * it clears what stayed behind, so the source is left with nothing either
   * way.
   *
   * The account row itself is not moved: the caller deletes it, and the order
   * matters — `pim_calendars` and `pim_tasklists` cascade on that delete, so
   * moving has to happen first or their rows go with it.
   */
  async reassignAccountRows(fromId: string, toId: string): Promise<void> {
    if (fromId === toId) return;
    await this.db.transaction(async (tx) => {
      for (const table of ACCOUNT_CACHE_TABLES) {
        if (table.accountColumn !== "account_id") continue;
        await tx.execute(`UPDATE OR IGNORE ${table.name} SET account_id = ? WHERE account_id = ?`, [toId, fromId]);
        await tx.execute(`DELETE FROM ${table.name} WHERE account_id = ?`, [fromId]);
      }
      // Not a table of the account's snapshot (a lost question is asked again), but the account's all the same: its
      // questions and proofs move with it (first review of anker-loeschurteil-ohne-beleg, F6).
      await tx.execute(`UPDATE OR IGNORE pim_event_lookups SET account_id = ? WHERE account_id = ?`, [toId, fromId]);
      await tx.execute(`DELETE FROM pim_event_lookups WHERE account_id = ?`, [fromId]);
    });
  }

  /**
   * Removes cached rows whose account no longer exists.
   *
   * `deleteAccount` above is thorough, but it is not the only way an account
   * leaves: the settings profile replaces the account list wholesale when it
   * arrives from another device, and an id that changes on reconnect leaves the
   * old one behind. A vault was found holding 1918 events and their state rows
   * from two accounts that were long gone (finding 2026-07-30).
   *
   * They hurt nothing while every query filters by account — which is exactly
   * what makes this the dangerous kind of leftover. The moment one query widens
   * its view (a search across calendars, a count, an "all calendars" list, the
   * way "all inboxes" widened the mail list), ghosts from deleted accounts would
   * appear as real entries. Sweeping by subquery rather than by a passed-in list
   * keeps it honest even if the caller's idea of "known accounts" is wrong.
   */
  async pruneOrphanedRows(): Promise<void> {
    for (const table of ["pim_events", "pim_tasks", "pim_state", "pim_task_state", "pim_calendars", "pim_tasklists", "pim_event_lookups"]) {
      await this.db.execute(`DELETE FROM ${table} WHERE account_id NOT IN (SELECT id FROM pim_accounts)`);
    }
  }

  // ---- calendars ----------------------------------------------------------

  async replaceCalendars(accountId: string, calendars: PimCalendar[]): Promise<void> {
    // Keep the user's selection across refreshes: capture, replace, re-apply.
    const prev = await this.db.query<{ cal_id: string; selected: number }>(
      `SELECT cal_id, selected FROM pim_calendars WHERE account_id = ?`,
      [accountId]
    );
    const prevSel = new Map(prev.map((r) => [r.cal_id, r.selected !== 0]));
    const account = await this.db.queryOne<{ config: string | null }>(`SELECT config FROM pim_accounts WHERE id = ?`, [accountId]);
    const config = safeJson(account?.config ?? null) as Record<string, unknown> | null;
    const pending = config?.plainvaPendingCalendarSelections as Record<string, unknown> | undefined;
    const statements: BatchStatement[] = [{ sql: `DELETE FROM pim_calendars WHERE account_id = ?`, params: [accountId] }];
    for (const group of chunk(calendars, CHUNK)) {
      const values: unknown[] = [];
      for (const c of group) {
        const pendingSelected = typeof pending?.[c.id] === "boolean" ? pending[c.id] as boolean : undefined;
        values.push(accountId, c.id, c.name, c.color ?? null, (pendingSelected ?? prevSel.get(c.id) ?? true) ? 1 : 0, c.readOnly ? 1 : 0);
      }
      statements.push({
        sql:
          `INSERT INTO pim_calendars (account_id, cal_id, name, color, selected, read_only) VALUES ` +
          group.map(() => `(?, ?, ?, ?, ?, ?)`).join(", "),
        params: values,
      });
    }
    if (config && pending) {
      delete config.plainvaPendingCalendarSelections;
      statements.push({ sql: `UPDATE pim_accounts SET config = ? WHERE id = ?`, params: [JSON.stringify(config), accountId] });
    }
    // One step: `listEvents` JOINs this table, so a reader between a separate
    // DELETE and its INSERTs saw a calendar with no events at all.
    await this.writeAtomic(statements);
  }

  async listCalendars(accountId?: string): Promise<Array<PimCalendar & { accountId: string; selected: boolean }>> {
    const rows = await this.db.query<{ account_id: string; cal_id: string; name: string | null; color: string | null; selected: number; read_only: number }>(
      accountId
        ? `SELECT account_id, cal_id, name, color, selected, read_only FROM pim_calendars WHERE account_id = ? ORDER BY name`
        : `SELECT account_id, cal_id, name, color, selected, read_only FROM pim_calendars ORDER BY name`,
      accountId ? [accountId] : []
    );
    return rows.map((r) => ({
      accountId: r.account_id,
      id: r.cal_id,
      name: r.name ?? "",
      color: r.color ?? undefined,
      selected: r.selected !== 0,
      readOnly: r.read_only !== 0,
    }));
  }

  async setCalendarSelected(accountId: string, calId: string, selected: boolean): Promise<void> {
    await this.db.execute(`UPDATE pim_calendars SET selected = ? WHERE account_id = ? AND cal_id = ?`, [
      selected ? 1 : 0,
      accountId,
      calId,
    ]);
    await this.forgetParkedSelection(accountId, "plainvaPendingCalendarSelections", calId);
  }

  /**
   * A choice the user makes NOW beats one parked for later (feedback round
   * 2026-09-01, M1). The parked map — a selection imported before the account's
   * first sync created its rows — used to be applied on the next `replace…`
   * regardless, so a still-pending `false` overwrote a toggle the user had set
   * in the meantime. Once the user has spoken, the parked value for that id is
   * moot and is dropped.
   */
  private async forgetParkedSelection(
    accountId: string,
    key: "plainvaPendingCalendarSelections" | "plainvaPendingTaskListSelections",
    id: string
  ): Promise<void> {
    const account = await this.db.queryOne<{ config: string | null }>(`SELECT config FROM pim_accounts WHERE id = ?`, [accountId]);
    const config = safeJson(account?.config ?? null) as Record<string, unknown> | null;
    const parked = config?.[key] as Record<string, unknown> | undefined;
    if (!config || !parked || !Object.prototype.hasOwnProperty.call(parked, id)) return;
    const rest = { ...parked };
    delete rest[id];
    if (Object.keys(rest).length) config[key] = rest;
    else delete config[key];
    await this.db.execute(`UPDATE pim_accounts SET config = ? WHERE id = ?`, [JSON.stringify(config), accountId]);
  }

  // ---- events -------------------------------------------------------------

  /** Replaces every cached event of (account, calendar) that starts in the
   * window (`STARTS_IN`) with the fresh pull — one delete + chunked
   * inserts, applied as ONE step (see the class comment): a failed insert
   * leaves the previous window in place. Rows outside the window (older
   * cache) stay, with one exception: a series master before the window that
   * no row of the calendar points at any more.
   *
   * A master starts at the series' first occurrence, so it often lies before
   * the window and the window's delete never reached it: once its series had
   * no occurrence left in the window (moved, shortened, deleted), the row
   * stayed for good, read by nobody (`listEvents` shows no masters, and a
   * write to a series starts from one of its occurrences). A master an
   * occurrence still points at, inside the window or in the older cache,
   * stays: it carries the series' rule and what a write needs.
   *
   * A row that starts before the window and reaches into it (`REACHES_IN`)
   * goes only where the pull certainly writes it again while the provider
   * still has it (review 2026-12-29, H1). The provider decides what it lists,
   * in ITS zone for an all-day or floating time; Plainva decides what reaches
   * in, in its own. Cleared by that alone, an all-day event whose day the
   * provider has already ended would go and never come back, though the
   * provider has it unchanged. So such a row goes when
   * - its object was read in this pull (`href` among the events'): the
   *   object's rows are written by Plainva's own reckoning (the expansion
   *   keeps what reaches into the window, a single event is written as it
   *   is), so what is still there comes back; or
   * - it reaches further in than any two readings of a wall clock lie apart
   *   (`WALL_CLOCK_SPREAD_MS`): then every provider lists it, in whatever
   *   zone, and so it is read.
   * Google and Graph rows carry no `href`, so for them only the second rule
   * decides; raising the spread from 26 to 27 hours (review 2026-12-29, F-1)
   * only narrowed it there: a row that reaches 26 to 27 hours in now stays.
   * Anything else that reaches in stays as it did before: what moved or went
   * is not told from what a provider merely did not list. Limit, named: an
   * event deleted or moved on the server, or an object no longer listed,
   * keeps a row that reaches less than that far into the window, until the
   * window has passed it (as before this rule).
   *
   * `keepHrefs`: objects the pull listed but could not read this time
   * (`PullEventsResult.keptHrefs`). Their rows are left exactly as they are,
   * in the window and before it. Limit, named: a kept series does not grow
   * past the window its rows were last read in; it is read again at the next
   * full refresh. */
  async replaceEventWindow(
    accountId: string,
    calId: string,
    windowStartTs: number,
    windowEndTs: number,
    events: PimEvent[],
    keepHrefs: readonly string[] = []
  ): Promise<void> {
    // `href NOT IN (...)` per group, all of them together: a row is kept when
    // any group names it. A row without an href is never kept.
    const kept = chunk([...keepHrefs], CHUNK).filter((group) => group.length > 0);
    const notKept = kept.map((group) => ` AND (href IS NULL OR href NOT IN (${group.map(() => "?").join(", ")}))`).join("");
    const keptParams = kept.flat();
    // The addresses this pull read: their rows are written again by Plainva's own reckoning.
    const keptSet = new Set(keepHrefs);
    const read = new Set(events.map((ev) => ev.href).filter((href): href is string => !!href && !keptSet.has(href)));
    // Which of them have a row that reaches in no further than the spread: the only rows the second arm decides. Read
    // once before the batch (one pass over the calendar; a statement per group of all read addresses would be one pass
    // each). A row written between this read and the batch is not in the list and stays, the side of the named limit;
    // the statements below test the row again, so none goes that does not reach in now.
    const reaching = read.size
      ? await this.db.query<{ href: string }>(
          `SELECT DISTINCT href FROM pim_events WHERE account_id = ? AND cal_id = ? AND ${REACHES_IN} AND end_ts <= ? AND href IS NOT NULL`,
          [accountId, calId, ...reachesInParams(windowStartTs), windowStartTs + WALL_CLOCK_SPREAD_MS]
        )
      : [];
    const readReaching = reaching.map((r) => r.href).filter((href) => read.has(href));
    await this.writeAtomic([
      {
        sql:
          `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND (${STARTS_IN} OR (${REACHES_IN} AND end_ts > ?))${notKept}`,
        params: [
          accountId, calId, ...startsInParams(windowStartTs, windowEndTs), ...reachesInParams(windowStartTs),
          windowStartTs + WALL_CLOCK_SPREAD_MS, ...keptParams,
        ],
      },
      // Those addresses in groups, one statement each, before the inserts (they must not clear a fresh row). No
      // `notKept` here: an address read is never one kept (`read` leaves the kept out).
      ...chunk(readReaching, CHUNK).map((group) => ({
        sql: `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND ${REACHES_IN} AND href IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, ...reachesInParams(windowStartTs), ...group],
      })),
      ...this.eventInsertStatements(accountId, calId, events),
      {
        // After the inserts, so the fresh occurrences count; one pass over the
        // calendar's rows for the referenced masters (the subquery runs once).
        sql:
          `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND recurrence IS NOT NULL AND series_master IS NULL ` +
          `AND start_ts < ? ` +
          `AND uid NOT IN (SELECT series_master FROM pim_events WHERE account_id = ? AND cal_id = ? AND series_master IS NOT NULL)${notKept}`,
        params: [accountId, calId, windowStartTs, accountId, calId, ...keptParams],
      },
    ]);
  }

  /**
   * Applies ONE incremental step (C2/S18).
   *
   * The whole difference to `replaceEventWindow` is the deletion rule: there a
   * window is cleared and rewritten, here nothing is removed except the uids
   * the provider explicitly named. An event that is merely absent from this
   * page stays — it is unchanged, not gone, and a delta feed has no way to say
   * "still there" for every row it did not send.
   *
   * `replaced` names resources the step read anew (CalDAV) and the window it
   * read them for. Each is treated as `replaceEventWindow` treats an object
   * its pull read: its rows in the window (`IN_WINDOW`, also what reaches in;
   * the step writes them again by the same reckoning) go before the new ones are
   * written, and afterwards its series masters before the window that no row
   * points to any more. Its rows before the window stay, as a full refresh
   * keeps them: the calendar reads the cache for any range, and a delta that
   * cleared a changed series' past lost it for good (review 2026-12-28, H1).
   * So a changed series is what a full refresh would make of it, not its old
   * occurrences next to the new (F3).
   *
   * Named limit (review 2026-12-29, F1): a single event before the window
   * that becomes a series, still before the window, leaves the delta no row to
   * show (the master, with the old row's uid, overwrites it and then goes, as
   * no row points at it), where a full refresh, which does not read an object
   * without an instance in the window, keeps the stale single row. Neither has the true
   * occurrences before the window, as the pull reads only the window; the
   * delta's empty past is the lesser wrong and stays.
   */
  async applyEventDelta(
    accountId: string,
    calId: string,
    events: PimEvent[],
    deletedUids: string[],
    deletedHrefs: string[] = [],
    replaced?: { hrefs: string[]; windowStartTs: number; windowEndTs: number },
    now: number = Date.now()
  ): Promise<void> {
    const statements: BatchStatement[] = [];
    const replacedGroups = chunk(replaced?.hrefs ?? [], CHUNK).filter((group) => group.length > 0);
    for (const group of replacedGroups) {
      statements.push({
        sql: `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND ${IN_WINDOW} AND href IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, ...inWindowParams(replaced!.windowStartTs, replaced!.windowEndTs), ...group],
      });
    }
    statements.push(...this.eventInsertStatements(accountId, calId, events));
    // A resource the server reports deleted (CalDAV sync-collection, 404) proves every row that came from it deleted,
    // before those rows go. A uid removed from a listing (`deletedUids`: Graph's `@removed`, which also says an event
    // left the view) proves nothing; its anchor asks the provider (`missingEventVerdict`).
    // One proof per row of a deleted object, anchored or not (F7 of the first review): the worker does not know which
    // uids notes anchor (the reconcile asks only once the row is gone), and a proof here saves the anchor one request.
    // The table holds at most the rows of the objects deleted in the last thirty days, until `pruneLookups` drops
    // those no anchor wanted.
    for (const group of chunk(deletedHrefs, CHUNK)) {
      if (group.length === 0) continue;
      statements.push({
        sql:
          `INSERT OR REPLACE INTO pim_event_lookups (account_id, cal_id, uid, verdict, asked_at, tried_at, wanted_at) ` +
          `SELECT account_id, cal_id, uid, 'gone', ?, ?, ? FROM pim_events WHERE account_id = ? AND cal_id = ? AND href IN (${group.map(() => "?").join(", ")})`,
        params: [now, now, now, accountId, calId, ...group],
      });
    }
    for (const group of chunk(deletedUids, CHUNK)) {
      if (group.length === 0) continue;
      statements.push({
        sql: `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND uid IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, ...group],
      });
    }
    // A CalDAV resource can hold several VEVENTs (a series and its overrides),
    // so one removed href drops every row that came from it.
    for (const group of chunk(deletedHrefs, CHUNK)) {
      if (group.length === 0) continue;
      statements.push({
        sql: `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND href IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, ...group],
      });
    }
    // After the inserts, as in `replaceEventWindow`: a master before the window
    // stays while any row of the calendar points to it.
    for (const group of replacedGroups) {
      statements.push({
        sql:
          `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND recurrence IS NOT NULL AND series_master IS NULL ` +
          `AND start_ts < ? AND href IN (${group.map(() => "?").join(", ")}) ` +
          `AND uid NOT IN (SELECT series_master FROM pim_events WHERE account_id = ? AND cal_id = ? AND series_master IS NOT NULL)`,
        params: [accountId, calId, replaced!.windowStartTs, ...group, accountId, calId],
      });
    }
    // One step, like the window replace: half a delta is a state the provider
    // never had, and the cursor that would repeat it is only stored afterwards.
    await this.writeAtomic(statements);
  }

  /**
   * What is known about an anchored event that has no row (anker-loeschurteil-ohne-beleg): "gone" only once the
   * provider proved it deleted. Otherwise the question is put down for the worker (`wantedLookups`), once, and the
   * answer is "asked": the anchor stays as it is. Asking again only notes that an anchor still needs the answer
   * (`wanted_at`); a question already there keeps its tries and its pause (first review, H1).
   */
  async missingEventVerdict(accountId: string, calId: string, uid: string, now: number): Promise<"gone" | "asked"> {
    await this.db.execute(
      `INSERT INTO pim_event_lookups (account_id, cal_id, uid, verdict, asked_at, wanted_at) VALUES (?, ?, ?, NULL, ?, ?) ` +
        `ON CONFLICT(account_id, cal_id, uid) DO UPDATE SET wanted_at = excluded.wanted_at`,
      [accountId, calId, uid, now, now]
    );
    const row = await this.db.queryOne<{ verdict: string | null }>(
      `SELECT verdict FROM pim_event_lookups WHERE account_id = ? AND cal_id = ? AND uid = ?`,
      [accountId, calId, uid]
    );
    return row?.verdict === "gone" ? "gone" : "asked";
  }

  /**
   * The questions the worker may ask the provider for an account at `now`: those never asked first, then those whose
   * pause ended longest ago; each with how often it went unanswered and when it was first put down.
   *
   * A pause that ends further ahead than the longest a question can wait from `now` (`bounds`: a day, a week once
   * unanswered for `keep`) was set by a clock that ran ahead: it counts as ended, so a clock put right does not keep
   * the question waiting for as long as the clock was wrong.
   *
   * Named limit (second review of anker-loeschurteil-ohne-beleg, H-N1): a clock that swings from cycle to cycle
   * between two times more than a day apart makes every open question count as ended in every cycle; with ten open
   * questions that is 7 200 requests a day at a two-minute timer, 720 under a throttle despite `Retry-After`. The
   * worker's limit of ten questions per account and cycle caps it; it is no ordinary use. A clock of its own that
   * cannot run back is the follow-up strand `anker-loeschurteil-nachzug` (it stands still on the phone while the app
   * rests, and needs its own design).
   *
   * `skip`: calendars none of whose questions may be asked in this cycle. Their questions take no place in the
   * `limit`, so they do not crowd out the questions of other calendars cycle after cycle (H-Verhungern).
   */
  async wantedLookups(
    accountId: string,
    limit: number,
    now: number,
    bounds: LookupBounds,
    skip: readonly string[] = []
  ): Promise<Array<{ calId: string; uid: string; attempts: number; askedAt: number }>> {
    const beyond = lookupPauseBeyond(now, bounds);
    const skipped = skip.length > 0 ? `AND cal_id NOT IN (${skip.map(() => "?").join(", ")}) ` : "";
    const rows = await this.db.query<{ cal_id: string; uid: string; attempts: number | null; asked_at: number }>(
      `SELECT cal_id, uid, attempts, asked_at FROM pim_event_lookups WHERE account_id = ? AND verdict IS NULL ` +
        `AND (next_at IS NULL OR next_at <= ? OR ${beyond.sql}) ${skipped}` +
        `ORDER BY CASE WHEN next_at IS NULL THEN 0 WHEN ${beyond.sql} THEN ? ELSE next_at END, asked_at, cal_id, uid LIMIT ?`,
      [accountId, now, ...beyond.params, ...skip, ...beyond.params, now, limit]
    );
    return rows.map((r) => ({ calId: String(r.cal_id), uid: String(r.uid), attempts: Number(r.attempts ?? 0), askedAt: Number(r.asked_at) }));
  }

  /**
   * Settles a question (`wantedLookups`). Found: the event's rows go into the cache wherever they lie, and the
   * question is answered. Gone: the proof is kept for the anchor. Tried: no answer this time; one more try counted,
   * and asked again from `until` on.
   */
  async settleLookup(
    accountId: string,
    calId: string,
    uid: string,
    outcome: { found: PimEvent[] } | "gone" | { tried: true; until: number },
    now: number
  ): Promise<void> {
    const key = [accountId, calId, uid];
    if (outcome === "gone") {
      await this.db.execute(`UPDATE pim_event_lookups SET verdict = 'gone', tried_at = ? WHERE account_id = ? AND cal_id = ? AND uid = ?`, [now, ...key]);
    } else if ("tried" in outcome) {
      await this.db.execute(
        `UPDATE pim_event_lookups SET tried_at = ?, attempts = attempts + 1, next_at = ? WHERE account_id = ? AND cal_id = ? AND uid = ? AND verdict IS NULL`,
        [now, outcome.until, ...key]
      );
    } else {
      // The rows found are written wherever they lie, outside the window too, and the question is closed. A row
      // outside the window is not read again by any pull: if its event is later deleted, the anchor keeps its link; if
      // it is moved, the row keeps its old time until the event lies in the window again (named bound F5 of the first review of
      // anker-loeschurteil-ohne-beleg; `main` has the same for every row that ages out of the window). Asking such
      // events again every day would be a load that grows with every linked entry of the past, so it is not done.
      await this.writeAtomic([
        ...this.eventInsertStatements(accountId, calId, outcome.found),
        { sql: `DELETE FROM pim_event_lookups WHERE account_id = ? AND cal_id = ? AND uid = ?`, params: key },
      ]);
    }
  }

  /**
   * No question of the account goes out before `until` (a provider that asked for a pause): every open one waits at
   * least that long, its tries unchanged.
   */
  async restLookups(accountId: string, until: number, now: number, bounds: LookupBounds): Promise<void> {
    // A pause a clock that ran ahead set is not kept as the longer one (`wantedLookups`).
    const beyond = lookupPauseBeyond(now, bounds);
    await this.db.execute(
      `UPDATE pim_event_lookups SET next_at = CASE WHEN next_at IS NULL OR ${beyond.sql} THEN ? ELSE MAX(next_at, ?) END WHERE account_id = ? AND verdict IS NULL`,
      [...beyond.params, until, until, accountId]
    );
  }

  /**
   * Forgets questions and proofs no anchor needed since `before`. One an anchor still needs stays, however long it has
   * gone unanswered: deleting it would only have the reconcile put it down afresh, with its tries forgotten.
   */
  async pruneLookups(accountId: string, before: number, after: number): Promise<void> {
    // Also one last needed after `after`: a clock that ran ahead wrote that, and the reconcile writes `wanted_at` anew
    // for every anchor that still needs it, so only a question no anchor needs keeps such a time.
    await this.db.execute(`DELETE FROM pim_event_lookups WHERE account_id = ? AND (COALESCE(wanted_at, asked_at) < ? OR COALESCE(wanted_at, asked_at) > ?)`, [accountId, before, after]);
  }

  /**
   * The objects of a calendar whose timed rows say nothing about the zone they were read in (`wallZone === null`:
   * stored before the cache knew), each with the span to read it again over, at most `limit` of them, those not in
   * `skip`. With `marked`, also objects whose rows are marked to be asked again (`WALL_ZONE_ASK_AGAIN`). Rows the
   * server writes again lose the mark by themselves; the rest are what `replaceObjectRows` or `markZoneUnknown` settle.
   *
   * The span covers the rows' starts and, for an occurrence, the start it was made for (its RECURRENCE-ID, the part
   * of the uid after `#`): an occurrence moved away from its place comes back from an expansion over its RECURRENCE-ID,
   * not over its own start (review 2026-12-30, H3). The id is read as UTC; the caller widens by a day either way.
   */
  async unzonedEventObjects(
    accountId: string,
    calId: string,
    limit: number,
    opts: { marked?: boolean; skip?: readonly string[] } = {}
  ): Promise<Array<{ href: string; firstStartTs: number; lastStartTs: number }>> {
    const pending = opts.marked ? `(wall_zone IS NULL OR wall_zone IN (${WALL_ZONE_ASK_AGAIN.map(() => "?").join(", ")}))` : "wall_zone IS NULL";
    const skip = opts.skip ?? [];
    const rows = await this.db.query<{ href: string; first_start: number; last_start: number }>(
      // A series master starts at its DTSTART, maybe years back; its span would ask for the whole series again. The
      // span is the occurrences' (the master comes back with them), the master's own only when it is alone.
      `SELECT href, COALESCE(MIN(${OCCURRENCE_START}), MIN(start_ts)) AS first_start, ` +
        `COALESCE(MAX(${OCCURRENCE_START}), MAX(start_ts)) AS last_start FROM pim_events ` +
        `WHERE account_id = ? AND cal_id = ? AND ${pending} AND all_day = 0 AND href IS NOT NULL AND href <> '' ` +
        (skip.length > 0 ? `AND href NOT IN (${skip.map(() => "?").join(", ")}) ` : "") +
        `GROUP BY href ORDER BY href LIMIT ?`,
      [accountId, calId, ...(opts.marked ? WALL_ZONE_ASK_AGAIN : []), ...skip, limit]
    );
    const spans = new Map(rows.map((r) => [String(r.href), { first: Number(r.first_start), last: Number(r.last_start) }]));
    for (const group of chunk([...spans.keys()], CHUNK)) {
      const occurrences = await this.db.query<{ href: string; uid: string }>(
        `SELECT href, uid FROM pim_events WHERE account_id = ? AND cal_id = ? AND ${pending} AND all_day = 0 AND instr(uid, '#') > 0 ` +
          `AND href IN (${group.map(() => "?").join(", ")})`,
        [accountId, calId, ...(opts.marked ? WALL_ZONE_ASK_AGAIN : []), ...group]
      );
      for (const o of occurrences) {
        const at = recurrenceIdTs(String(o.uid));
        const span = spans.get(String(o.href));
        if (span && at !== null) [span.first, span.last] = [Math.min(span.first, at), Math.max(span.last, at)];
      }
    }
    return [...spans].map(([href, span]) => ({ href, firstStartTs: span.first, lastStartTs: span.last }));
  }

  /**
   * Writes an object read again (`IPimTarget.readEventObjects`) over the rows it had without a known zone, in one
   * step. Only those rows are touched, and only the ones the reading brings back (by uid: an occurrence's uid names its
   * RECURRENCE-ID, so a moved one is the same row): a row of the object that a full refresh or a delta wrote in its
   * zone stays as it is, and so does one the reading did not bring (it is marked, `markZoneUnknown`), never lost
   * (review 2026-12-30, H3). A row the reading brings that the cache did not hold without a zone is not written here;
   * the window's own refreshes write what lies in the window.
   */
  async replaceObjectRows(accountId: string, calId: string, href: string, events: PimEvent[]): Promise<void> {
    const pending = `(wall_zone IS NULL OR wall_zone IN (${WALL_ZONE_ASK_AGAIN.map(() => "?").join(", ")}))`;
    const held = new Set(
      (
        await this.db.query<{ uid: string }>(`SELECT uid FROM pim_events WHERE account_id = ? AND cal_id = ? AND href = ? AND ${pending}`, [
          accountId,
          calId,
          href,
          ...WALL_ZONE_ASK_AGAIN,
        ])
      ).map((r) => String(r.uid))
    );
    const again = events.filter((e) => e.href === href && held.has(e.uid));
    const statements: BatchStatement[] = [];
    for (const group of chunk(again, CHUNK)) {
      statements.push({
        sql: `DELETE FROM pim_events WHERE account_id = ? AND cal_id = ? AND href = ? AND ${pending} AND uid IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, href, ...WALL_ZONE_ASK_AGAIN, ...group.map((e) => e.uid)],
      });
    }
    statements.push(...this.eventInsertStatements(accountId, calId, again));
    // What is still without a zone was not brought back: it stays, marked, as an object not read again.
    statements.push(this.markStatement(accountId, calId, href));
    await this.writeAtomic(statements);
  }

  /**
   * Marks an object's rows without a known zone as read in a zone that cannot be known now: a row never asked about
   * gets the first mark to be asked again, each later mark the next, the last is final (`WALL_ZONE_UNKNOWN`). Rows
   * with a zone are left as they are.
   */
  async markZoneUnknown(accountId: string, calId: string, href: string): Promise<void> {
    const m = this.markStatement(accountId, calId, href);
    await this.db.execute(m.sql, m.params);
  }

  private markStatement(accountId: string, calId: string, href: string): BatchStatement {
    const [first, second] = WALL_ZONE_ASK_AGAIN;
    return {
      sql:
        `UPDATE pim_events SET wall_zone = CASE WHEN wall_zone IS NULL THEN ? WHEN wall_zone = ? THEN ? ELSE ? END ` +
        `WHERE account_id = ? AND cal_id = ? AND href = ? AND (wall_zone IS NULL OR wall_zone IN (?, ?))`,
      params: [first, first, second, WALL_ZONE_UNKNOWN, accountId, calId, href, first, second],
    };
  }

  /** The insert both paths share — one column list, so a new field cannot
   * reach a full refresh and miss a delta. Built, not run: the caller hands
   * the statements over together with its deletions. */
  private eventInsertStatements(accountId: string, calId: string, events: PimEvent[]): BatchStatement[] {
    const statements: BatchStatement[] = [];
    for (const group of chunk(events, CHUNK)) {
      const values: unknown[] = [];
      for (const e of group) {
        values.push(
          accountId,
          calId,
          e.uid,
          e.title,
          e.start.ts,
          e.end.ts,
          e.start.date ?? null,
          e.end.date ?? null,
          e.allDay ? 1 : 0,
          e.location ?? null,
          e.description ?? null,
          e.attendees && e.attendees.length > 0 ? JSON.stringify(e.attendees) : null,
          e.status ?? null,
          e.etag ?? null,
          e.seriesMaster ?? null,
          e.recurrence ?? null,
          e.href ?? null,
          e.color ?? null,
          e.rsvps && e.rsvps.length > 0 ? JSON.stringify(e.rsvps) : null,
          e.blockOf ?? null,
          e.blocks && e.blocks.length > 0 ? encodeBlockRefs(e.blocks) : null,
          // `[]` is stored as "[]", not as NULL: the event said "no reminder",
          // which is a different statement from "the event said nothing".
          e.reminders ? JSON.stringify(e.reminders) : null,
          e.busy ?? null,
          e.meetingUrl ?? null,
          e.categories && e.categories.length > 0 ? JSON.stringify(e.categories) : null,
          e.statusKind ?? null,
          e.workingLocation ?? null,
          // A row read back unchanged keeps "not known"; undefined is "holds in every zone".
          e.wallZone === null ? null : (e.wallZone ?? "")
        );
      }
      statements.push({
        sql:
          `INSERT OR REPLACE INTO pim_events (account_id, cal_id, uid, title, start_ts, end_ts, start_date, end_date, all_day, location, description, attendees, status, etag, series_master, recurrence, href, color, rsvps, block_of, blocks, reminders, busy, meeting_url, categories, status_kind, working_loc, wall_zone) VALUES ` +
          group.map(() => `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).join(", "),
        params: values,
      });
      // A row written says the event is there: a question about it is answered, and a proof that it was deleted is
      // spent (an event deleted and put back, or a deletion seen late). Its absence later asks afresh.
      statements.push({
        sql: `DELETE FROM pim_event_lookups WHERE account_id = ? AND cal_id = ? AND uid IN (${group.map(() => "?").join(", ")})`,
        params: [accountId, calId, ...group.map((e) => e.uid)],
      });
    }
    return statements;
  }

  /** Event instances overlapping [rangeStartTs, rangeEndTs), selected
   * calendars of enabled accounts only, masters-without-instances excluded
   * (they exist purely to carry the recurrence text). */
  async listEvents(rangeStartTs: number, rangeEndTs: number): Promise<PimEventRow[]> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${EVENT_COLUMNS}
       FROM pim_events e
       JOIN pim_calendars c ON c.account_id = e.account_id AND c.cal_id = e.cal_id
       JOIN pim_accounts a ON a.id = e.account_id
       WHERE a.enabled = 1 AND c.selected = 1
         AND e.end_ts > ? AND e.start_ts < ?
         AND (e.status IS NULL OR e.status != 'cancelled')
         AND e.recurrence IS NULL
       ORDER BY e.start_ts`,
      [rangeStartTs, rangeEndTs]
    );
    return rows.map(eventRowOf);
  }

  // ---- task lists / tasks (read cache; the note reconcile is stage 3) ------

  async replaceTaskLists(accountId: string, lists: PimTaskList[]): Promise<void> {
    const prev = await this.db.query<{ list_id: string; selected: number }>(
      `SELECT list_id, selected FROM pim_tasklists WHERE account_id = ?`,
      [accountId]
    );
    const prevSel = new Map(prev.map((r) => [r.list_id, r.selected !== 0]));
    const account = await this.db.queryOne<{ config: string | null }>(`SELECT config FROM pim_accounts WHERE id = ?`, [accountId]);
    const config = safeJson(account?.config ?? null) as Record<string, unknown> | null;
    const pending = config?.plainvaPendingTaskListSelections as Record<string, unknown> | undefined;
    const statements: BatchStatement[] = [{ sql: `DELETE FROM pim_tasklists WHERE account_id = ?`, params: [accountId] }];
    for (const group of chunk(lists, CHUNK)) {
      const values: unknown[] = [];
      for (const l of group) {
        const pendingSelected = typeof pending?.[l.id] === "boolean" ? pending[l.id] as boolean : undefined;
        // `?? true`, like the calendars four hundred lines up (feedback round
        // 2026-09-01, M1/E4). It was `?? false` here and `?? true` there, so the
        // moment a previous selection failed to match an id — a re-created
        // account row, an adopted account, a profile re-import — the calendar
        // came back ON and the task list came back OFF, silently. One shared
        // code path, one default.
        values.push(accountId, l.id, l.name, (pendingSelected ?? prevSel.get(l.id) ?? true) ? 1 : 0);
      }
      statements.push({
        sql:
          `INSERT INTO pim_tasklists (account_id, list_id, name, selected) VALUES ` +
          group.map(() => `(?, ?, ?, ?)`).join(", "),
        params: values,
      });
    }
    if (config && pending) {
      delete config.plainvaPendingTaskListSelections;
      statements.push({ sql: `UPDATE pim_accounts SET config = ? WHERE id = ?`, params: [JSON.stringify(config), accountId] });
    }
    // Same shape as the calendars, same reason: a list that is briefly gone
    // reads as "this account has no task lists" to whoever asks in between.
    await this.writeAtomic(statements);
  }

  async listTaskLists(accountId?: string): Promise<Array<PimTaskList & { accountId: string; selected: boolean }>> {
    const rows = await this.db.query<{ account_id: string; list_id: string; name: string | null; selected: number }>(
      accountId
        ? `SELECT account_id, list_id, name, selected FROM pim_tasklists WHERE account_id = ? ORDER BY name`
        : `SELECT account_id, list_id, name, selected FROM pim_tasklists ORDER BY name`,
      accountId ? [accountId] : []
    );
    return rows.map((r) => ({ accountId: r.account_id, id: r.list_id, name: r.name ?? "", selected: r.selected !== 0 }));
  }

  async setTaskListSelected(accountId: string, listId: string, selected: boolean): Promise<void> {
    await this.db.execute(`UPDATE pim_tasklists SET selected = ? WHERE account_id = ? AND list_id = ?`, [
      selected ? 1 : 0,
      accountId,
      listId,
    ]);
    await this.forgetParkedSelection(accountId, "plainvaPendingTaskListSelections", listId);
  }

  async replaceTasks(accountId: string, listId: string, tasks: PimTask[]): Promise<void> {
    const statements: BatchStatement[] = [{ sql: `DELETE FROM pim_tasks WHERE account_id = ? AND list_id = ?`, params: [accountId, listId] }];
    for (const group of chunk(tasks, CHUNK)) {
      const values: unknown[] = [];
      for (const t of group) {
        values.push(accountId, listId, t.uid, t.title, t.notes ?? null, t.due ?? null, t.completed ? 1 : 0, t.etag ?? null, t.updatedTs ?? null, t.href ?? null, t.recurring === undefined ? null : t.recurring ? 1 : 0);
      }
      statements.push({
        sql:
          `INSERT INTO pim_tasks (account_id, list_id, uid, title, notes, due, completed, etag, updated_ts, href, recurring) VALUES ` +
          group.map(() => `(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).join(", "),
        params: values,
      });
    }
    await this.writeAtomic(statements);
  }

  async listTasks(accountId: string, listId: string): Promise<PimTask[]> {
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT uid, title, notes, due, completed, etag, updated_ts, href, recurring FROM pim_tasks WHERE account_id = ? AND list_id = ? ORDER BY title`,
      [accountId, listId]
    );
    return rows.map((r) => ({
      uid: String(r.uid),
      listId,
      title: String(r.title ?? ""),
      notes: r.notes ? String(r.notes) : undefined,
      due: r.due ? String(r.due) : undefined,
      completed: Number(r.completed) !== 0,
      etag: r.etag ? String(r.etag) : undefined,
      updatedTs: r.updated_ts != null ? Number(r.updated_ts) : undefined,
      href: r.href ? String(r.href) : undefined,
      ...(r.recurring != null ? { recurring: Number(r.recurring) !== 0 } : {}),
    }));
  }

  /** Single cached event row by key — series-scope actions ("all events")
   * need the MASTER row (etag/href for the write), which listEvents excludes. */
  async getEventByUid(accountId: string, calId: string, uid: string): Promise<PimEventRow | null> {
    const r = await this.db.queryOne<Record<string, unknown>>(
      `SELECT ${EVENT_COLUMNS}
       FROM pim_events e WHERE e.account_id = ? AND e.cal_id = ? AND e.uid = ?`,
      [accountId, calId, uid]
    );
    return r ? eventRowOf(r) : null;
  }

  /**
   * Every cached row that names one of `uids` as the event it blocks (K3).
   *
   * Deliberately NOT narrowed to shown calendars or to a time window: a
   * blocker follows its event wherever it is, and the question "what points
   * at this event" has nothing to do with what the grid shows. Masters are
   * included — a series is followed at its series. Only enabled accounts: a
   * switched-off account has no target to write through.
   */
  async listBlockersOf(uids: readonly string[]): Promise<PimEventRow[]> {
    const wanted = [...new Set(uids.filter(Boolean))];
    const out: PimEventRow[] = [];
    for (const group of chunk(wanted, CHUNK)) {
      if (group.length === 0) continue;
      const rows = await this.db.query<Record<string, unknown>>(
        `SELECT ${EVENT_COLUMNS}
         FROM pim_events e
         JOIN pim_accounts a ON a.id = e.account_id
         WHERE a.enabled = 1 AND e.block_of IN (${group.map(() => "?").join(", ")})
         ORDER BY e.start_ts`,
        group
      );
      out.push(...rows.map(eventRowOf));
    }
    return out;
  }

  /**
   * The cached rows of one provider event id in whatever calendar holds it:
   * the row itself and, for a series, its occurrences (K3). A blocker names
   * its event by id alone — the calendar it lives in is not part of the link,
   * and after a move it is a different one.
   */
  async findEventsByUid(uid: string): Promise<PimEventRow[]> {
    if (!uid) return [];
    const rows = await this.db.query<Record<string, unknown>>(
      `SELECT ${EVENT_COLUMNS}
       FROM pim_events e
       JOIN pim_accounts a ON a.id = e.account_id
       WHERE a.enabled = 1 AND (e.uid = ? OR e.series_master = ?)
       ORDER BY e.start_ts`,
      [uid, uid]
    );
    return rows.map(eventRowOf);
  }

  // ---- task <-> note reconcile state (stage 3) ----------------------------

  async getTaskStates(accountId: string, listId: string): Promise<PimTaskStateRow[]> {
    const rows = await this.db.query<{ uid: string; note_path: string | null; remote_etag: string | null; base_fields: string | null }>(
      `SELECT uid, note_path, remote_etag, base_fields FROM pim_task_state WHERE account_id = ? AND list_id = ?`,
      [accountId, listId]
    );
    return rows.map((r) => ({
      accountId,
      listId,
      uid: r.uid,
      notePath: r.note_path,
      remoteEtag: r.remote_etag,
      baseFields: r.base_fields ? (safeJson(r.base_fields) as unknown as PimTaskFields | null) : null,
    }));
  }

  /**
   * Which note the reconciler maintains for each task, across every account and
   * list (finding 2026-09-20): the clean-up of duplicate task notes keeps
   * exactly that note and never has to guess. Tombstones (no note) are left out.
   */
  async listBoundTaskNotes(): Promise<Array<{ listId: string; uid: string; notePath: string }>> {
    const rows = await this.db.query<{ list_id: string; uid: string; note_path: string | null }>(
      `SELECT list_id, uid, note_path FROM pim_task_state WHERE note_path IS NOT NULL`
    );
    return rows.flatMap((r) => (r.note_path ? [{ listId: r.list_id, uid: r.uid, notePath: r.note_path }] : []));
  }

  /**
   * Moves on how long a kept task deletion has waited (`confirmedDeletion`'s
   * `waited` and `seen`), only if the row still holds what was read: the one
   * statement compares the whole stored fields, so a reconcile that wrote the
   * row in between - its etag, its own write, the mark itself - is never
   * written over, on any adapter, in a transaction or not
   * (`aufgaben-loeschung-nachzug-2`). Returns whether it wrote.
   */
  async advanceKeptDeletionWait(
    accountId: string,
    listId: string,
    uid: string,
    from: { waited: unknown; seen: unknown },
    to: { waited: number; seen: number }
  ): Promise<boolean> {
    const key = [accountId, listId, uid];
    const row = await this.db.queryOne<{ base_fields: string | null }>(
      `SELECT base_fields FROM pim_task_state WHERE account_id = ? AND list_id = ? AND uid = ?`,
      key
    );
    const read = row?.base_fields ?? null;
    const base = read ? (safeJson(read) as Record<string, unknown> | null) : null;
    const mark = base?.confirmedDeletion as Record<string, unknown> | undefined;
    if (!read || !base || !mark || typeof mark !== "object" || mark.waited !== from.waited || mark.seen !== from.seen) return false;
    const next = JSON.stringify({ ...base, confirmedDeletion: { ...mark, waited: to.waited, seen: to.seen } });
    await this.db.execute(
      `UPDATE pim_task_state SET base_fields = ? WHERE account_id = ? AND list_id = ? AND uid = ? AND base_fields = ?`,
      [next, ...key, read]
    );
    const after = await this.db.queryOne<{ base_fields: string | null }>(
      `SELECT base_fields FROM pim_task_state WHERE account_id = ? AND list_id = ? AND uid = ?`,
      key
    );
    return after?.base_fields === next;
  }

  async upsertTaskState(row: PimTaskStateRow): Promise<void> {
    await this.db.execute(
      `INSERT OR REPLACE INTO pim_task_state (account_id, list_id, uid, note_path, remote_etag, base_fields, last_sync_ts) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [row.accountId, row.listId, row.uid, row.notePath, row.remoteEtag, row.baseFields ? JSON.stringify(row.baseFields) : null, Date.now()]
    );
  }

  /**
   * A task note moved (plan Befunde 2026-09-24, E12 — the clean-up of names
   * with an id renames in bulk): every task bound to `from` is bound to `to`.
   * Idempotent; a path nothing is bound to changes nothing.
   */
  async moveTaskNotePath(from: string, to: string): Promise<void> {
    if (from === to) return;
    await this.db.execute(`UPDATE pim_task_state SET note_path = ? WHERE note_path = ?`, [to, from]);
  }

  async deleteTaskState(accountId: string, listId: string, uid: string): Promise<void> {
    await this.db.execute(`DELETE FROM pim_task_state WHERE account_id = ? AND list_id = ? AND uid = ?`, [accountId, listId, uid]);
  }

  // ---- per-account sync bookkeeping ---------------------------------------

  /**
   * Writes one scope's bookkeeping.
   *
   * `cursor` distinguishes THREE cases, and the distinction is the point (S18):
   * omitted means "leave whatever is there", `null` means "throw it away, the
   * next cycle does a full refresh", a string means "continue from here". Until
   * S18 the column had no reader, so `INSERT OR REPLACE` with a null default was
   * harmless — the moment it has one, every one of the eight callers that only
   * records an error would silently wipe it, and the delta would never survive
   * a single cycle.
   */
  async setScopeState(
    accountId: string,
    scope: string,
    opts: { cursor?: string | null; lastSyncTs?: number; lastError?: string | null; lastErrorKind?: SyncErrorKind | null; lastErrorVerdict?: SignInVerdict | null; authRevision?: string | null }
  ): Promise<void> {
    const cursor =
      opts.cursor === undefined ? (await this.getScopeState(accountId, scope))?.cursor ?? null : opts.cursor;
    await this.db.execute(
      `INSERT OR REPLACE INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision, last_error_verdict) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [accountId, scope, cursor, opts.lastSyncTs ?? Date.now(), keptError(opts.lastError), opts.lastErrorKind ?? null, opts.authRevision ?? null, opts.lastError == null ? null : opts.lastErrorVerdict ?? null]
    );
  }

  /**
   * Records that a scope FAILED, and leaves `last_sync_ts` alone (K1).
   *
   * `setScopeState` stamps "now" on every write, failures included, so the
   * column said when the scope was last *touched* — and nothing on record said
   * since when a calendar had been showing old data. A failure written through
   * here keeps the stamp of the last write that got through (null when there
   * never was one), which is exactly the "since" the calendar's line names.
   *
   * `cursor` keeps its three meanings: omitted leaves it, `null` drops it.
   */
  async recordScopeFailure(
    accountId: string,
    scope: string,
    opts: { lastError: string; lastErrorKind?: SyncErrorKind | null; lastErrorVerdict?: SignInVerdict | null; authRevision?: string | null; cursor?: string | null }
  ): Promise<void> {
    const keepCursor = opts.cursor === undefined;
    await this.db.execute(
      `INSERT INTO pim_state (account_id, scope, cursor, last_sync_ts, last_error, last_error_kind, auth_revision, last_error_verdict) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)
       ON CONFLICT(account_id, scope) DO UPDATE SET last_error = excluded.last_error, last_error_kind = excluded.last_error_kind,
         last_error_verdict = excluded.last_error_verdict,
         auth_revision = excluded.auth_revision${keepCursor ? "" : ", cursor = excluded.cursor"}`,
      [accountId, scope, opts.cursor ?? null, keptError(opts.lastError), opts.lastErrorKind ?? null, opts.authRevision ?? null, opts.lastErrorVerdict ?? null]
    );
  }

  /**
   * Cuts what a parse failure quoted out of the errors already kept (a stored
   * secret's start, written by a version that passed the parser's words on).
   * Once per start; a row written meanwhile is left to its writer, which
   * keeps its error cut anyway (`keptError`).
   */
  async scrubStoredErrors(): Promise<number> {
    return scrubKeptParseExcerpts(this.db, ["pim_state"]);
  }

  /**
   * What the calendar is NOT showing fresh, for the line above it (K1): every
   * enabled account whose last attempt failed, and — for accounts that
   * otherwise sync — every selected calendar whose own pull failed. The task
   * side the same way (B2): the account's listing of its task lists, every
   * selected list whose pull failed (`tasks:`), and every list whose provider
   * changes the reconciler could not carry into the notes (`tasknotes:`).
   *
   * An account-level failure always carries a verdict (`last_error_kind`); a
   * row without one is the summary the worker leaves when only single
   * calendars failed, and those are reported per calendar instead.
   */
  async listSyncProblems(): Promise<PimSyncProblem[]> {
    let rows = await this.db.query<{
      account_id: string;
      scope: string;
      last_sync_ts: number | null;
      last_error: string;
      last_error_kind: string | null;
      last_error_verdict: string | null;
      label: string | null;
      provider: string;
    }>(
      `SELECT s.account_id, s.scope, s.last_sync_ts, s.last_error, s.last_error_kind, s.last_error_verdict, a.label, a.provider
       FROM pim_state s JOIN pim_accounts a ON a.id = s.account_id
       WHERE a.enabled = 1 AND s.last_error IS NOT NULL
         AND (s.scope = 'account' OR s.scope = 'tasklists' OR s.scope LIKE 'events:%' OR s.scope LIKE 'tasks:%' OR s.scope LIKE 'tasknotes:%')
       ORDER BY a.label, s.scope`
    );
    // An account not asked yet in this run has nothing current to report.
    rows = rows.filter((r) => !this.isFailureHeldBack(r.account_id));
    if (rows.length === 0) return [];
    const failedAccounts = new Set(rows.filter((r) => r.scope === "account" && r.last_error_kind !== null).map((r) => r.account_id));
    const calendars = rows.some((r) => r.scope.startsWith("events:")) ? await this.listCalendars() : [];
    const taskLists = rows.some((r) => r.scope.startsWith("tasks:") || r.scope.startsWith("tasknotes:")) ? await this.listTaskLists() : [];
    const out: PimSyncProblem[] = [];
    for (const r of rows) {
      const base = { accountId: r.account_id, accountLabel: r.label ?? "", provider: r.provider as PimProviderId, since: r.last_sync_ts, error: r.last_error };
      if (r.scope === "account") {
        if (failedAccounts.has(r.account_id)) out.push({ ...base, signIn: keptSignInRefused({ lastError: r.last_error, lastErrorKind: r.last_error_kind === "fatal" ? "fatal" : null, lastErrorVerdict: storedVerdict(r.last_error_verdict) }) });
        continue;
      }
      // The account's own line already says its calendars and lists are stale.
      if (failedAccounts.has(r.account_id)) continue;
      if (r.scope === "tasklists") {
        out.push({ ...base, taskListId: "", signIn: false });
        continue;
      }
      const listScope = r.scope.startsWith("tasks:") ? "tasks:" : r.scope.startsWith("tasknotes:") ? "tasknotes:" : null;
      if (listScope) {
        const listId = r.scope.slice(listScope.length);
        const list = taskLists.find((l) => l.accountId === r.account_id && l.id === listId);
        // A list that is switched off or gone is not on screen to be stale.
        if (!list?.selected) continue;
        out.push({ ...base, taskListId: listId, taskListName: list.name, signIn: false });
        continue;
      }
      const calId = r.scope.slice("events:".length);
      const cal = calendars.find((c) => c.accountId === r.account_id && c.id === calId);
      // A calendar that is switched off or gone is not on screen to be stale.
      if (!cal?.selected) continue;
      out.push({ ...base, calendarId: calId, calendarName: cal.name, signIn: false });
    }
    return out;
  }

  async getScopeState(
    accountId: string,
    scope: string
  ): Promise<{ cursor: string | null; lastSyncTs: number | null; lastError: string | null; lastErrorKind: SyncErrorKind | null; lastErrorVerdict: SignInVerdict | null; authRevision: string | null } | null> {
    const row = await this.db.queryOne<{
      cursor: string | null;
      last_sync_ts: number | null;
      last_error: string | null;
      last_error_kind: string | null;
      last_error_verdict: string | null;
      auth_revision: string | null;
    }>(
      `SELECT cursor, last_sync_ts, last_error, last_error_kind, last_error_verdict, auth_revision FROM pim_state WHERE account_id = ? AND scope = ?`,
      [accountId, scope]
    );
    if (!row) return null;
    // Anything but the two known words reads as unknown, so a row written by an
    // older build is retried rather than parked.
    const kind = row.last_error_kind === "fatal" || row.last_error_kind === "transient" ? row.last_error_kind : null;
    return { cursor: row.cursor, lastSyncTs: row.last_sync_ts, lastError: row.last_error, lastErrorKind: kind, lastErrorVerdict: storedVerdict(row.last_error_verdict), authRevision: row.auth_revision ?? null };
  }
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function safeJson(raw: string | null): Record<string, unknown> | string[] | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** Parses the cached RSVP JSON and derives the account user's own status. */
function rsvpFields(raw: unknown): { rsvps?: PimAttendee[]; selfResponse?: PimAttendeeStatus } {
  if (!raw) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(String(raw));
  } catch {
    return {};
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return {};
  const rsvps = parsed as PimAttendee[];
  return { rsvps, selfResponse: rsvps.find((a) => a.self)?.status };
}

/** The longest pauses of an event lookup (`wantedLookups`): `day` in its first `keep`, `week` after. */
export interface LookupBounds {
  day: number;
  week: number;
  keep: number;
}

/** SQL that is true for a question whose `next_at` lies further from `now` than its longest pause (a clock that ran ahead). */
function lookupPauseBeyond(now: number, bounds: LookupBounds): { sql: string; params: number[] } {
  return { sql: `next_at > ? + CASE WHEN asked_at <= ? THEN ? ELSE ? END`, params: [now, now - bounds.keep, bounds.week, bounds.day] };
}
