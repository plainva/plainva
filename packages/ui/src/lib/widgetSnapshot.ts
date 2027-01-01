import { scanTasks } from "@plainva/core";
import { sha256Bytes, toHex, utf8Encode } from "@plainva/core/workspace";
import { noteTaskTick } from "./dueTasks";
import { calendarDay } from "./today";
import type { PlannerRow, TaskPriority } from "./taskPlanner";

/**
 * What a home-screen widget gets to see (plan Widgets, W1/E2).
 *
 * A widget cannot compute anything. There is no JavaScript running when the
 * app is closed, so the Today screen's arithmetic — which task is due, which
 * appointment is next — is simply not available to it. Everything a widget
 * shows therefore has to be written down by the app while it was last open:
 * this is that snapshot, and the native side only reads it.
 *
 * Three rules follow from that, and they are the whole design:
 *
 * 1. **Seven days of supply.** Someone who does not open Plainva for two days
 *    must still see something true on Wednesday. The snapshot carries the
 *    overdue count plus the next week, and the widget works out "today" from
 *    the day keys itself — so it turns the page at midnight without the app.
 * 2. **No note text and no path.** A row carries a title, a day, a time, a
 *    priority and an index. The index is how a tap says which row it means;
 *    resolving it back to a note is the app's job, because a home screen is a
 *    place other people look at.
 * 3. **Locked means empty.** A sealed workspace writes a snapshot with no
 *    rows at all, not a snapshot the widget is asked to hide. A file that
 *    never held the titles cannot leak them.
 *
 * The few fixed words travel in the app's language; dates and times are
 * formatted natively, in the system's language, because that is what the rest
 * of the home screen does.
 */

/** Bumped when the shape changes; a native reader that sees a higher one shows "open Plainva". */
export const WIDGET_SNAPSHOT_VERSION = 1;

/** How many days of supply the snapshot carries beyond today. */
export const WIDGET_SNAPSHOT_DAYS = 7;

/** The ceiling on rows — a widget shows a handful; the rest is ballast in a file two processes read. */
export const WIDGET_SNAPSHOT_MAX_ROWS = 60;

export type WidgetRowKind = "task" | "event";

export interface WidgetRow {
  /**
   * Position in this snapshot, from 0. A tap travels as
   * `com.plainva.app://widget/open/<index>?at=<writtenAt>&k=<key>`; the app
   * resolves it against the table it last wrote (`widgetRefFor`). Never a
   * title, never a path.
   */
  index: number;
  kind: WidgetRowKind;
  /** Empty when the device asked for counters only (E4). */
  title: string;
  /** Day key `YYYY-MM-DD`. */
  day: string;
  /** Minutes after midnight, or null for something that has no time of day. */
  minutes: number | null;
  /** 0 = none, 3 = highest. Events carry 0. */
  priority: TaskPriority;
  /** A task that has been ticked in the widget and is waiting for the app (E3). */
  pending?: boolean;
  /**
   * A task row's key: sixteen random hex digits that mean nothing outside the
   * app, the same for as long as the row's ref stays the same from one
   * snapshot to the next (`buildWidgetSnapshot`, `previous`). A tap carries it
   * beside the index, so an order made on a snapshot the app has replaced since
   * still finds its row — and only the row with exactly that ref. Absent on
   * appointments, which nobody ticks off.
   */
  key?: string;
}

export interface WidgetSnapshot {
  version: number;
  /** When the app wrote this, as an epoch in ms — the widget's "as of" line. */
  writtenAt: number;
  /** The vault this belongs to, for the widget's header. */
  vaultName: string;
  /** A sealed workspace: no rows, and the widget says so instead of showing nothing. */
  locked: boolean;
  /**
   * Whether titles leave the app (the device switch, E4). Said outright, not
   * left to an empty title: the lock-screen widget offers its box only while
   * this is true (issue 248), and a task can have an empty title too.
   * False for a sealed workspace.
   */
  titles: boolean;
  /** How many tasks are due before today. A number, never a list. */
  overdue: number;
  rows: WidgetRow[];
  /** The handful of words the widget shows, in the app's language. */
  labels: WidgetLabels;
}

/**
 * Where a row leads — deliberately NOT part of the snapshot.
 *
 * The snapshot file is read by another process and drawn on a screen other
 * people look at, so it carries an index and never a path. The app keeps the
 * matching paths in its own private storage, in the same order and of the same
 * length, and that is how a tap on row 3 becomes a note.
 */
export interface WidgetRowRef {
  path: string;
  /** Checkbox ordinal inside the note; absent for a database row. */
  ordinal?: number;
  /**
   * For a checkbox: a digest of the line's text (`widgetDigest`), and its
   * Tasks-plugin id, so a tick made on the home screen finds the line again in
   * the note as it lies there when the app redeems it (`widgetLineTick`) — an
   * ordinal alone would tick a neighbour once a line above it is gone. A
   * digest and not the text: the table lies in the app's preferences, which
   * go into the device backup, and the line holds the task's title also while
   * titles are off. Finding the line needs only "is this the same text".
   */
  textHash?: string;
  taskId?: string;
  /** The row's key (`WidgetRow.key`); kept here, beside the path, so an order can name the row by it. */
  key?: string;
  /**
   * A digest of what the row shows of its task — title (also while titles are
   * off), day, time and priority. Only the key reads it: a key stays with a
   * row only while this is the same too, so a task deleted and another made
   * under the same path keeps no key unless it looks exactly like the one that
   * was tapped (review of widget-stamp-followup, oracle with reused paths).
   */
  shown?: string;
}

/**
 * The paths behind the snapshot on disk, as the app keeps them in its own
 * storage: same order and same length as the snapshot's rows, stamped with the
 * snapshot they belong to.
 */
export interface WidgetRefTable {
  writtenAt: number;
  refs: (WidgetRowRef | null)[];
  /**
   * The highest stamp written before the table was emptied (`clearWidgets`):
   * the next snapshot is stamped above it, so no order of an earlier one can
   * ever name it.
   */
  floor?: number;
}

/** What the builder answers: the file, and the paths that stay behind. */
export interface WidgetSnapshotResult {
  snapshot: WidgetSnapshot;
  /** Parallel to `snapshot.rows`; null where a row is an appointment. */
  refs: (WidgetRowRef | null)[];
}

export interface WidgetLabels {
  today: string;
  overdue: string;
  empty: string;
  locked: string;
  pending: string;
  newTask: string;
  newJournal: string;
  /** What a screen reader says for the box that ticks a task off (issue 248). */
  tick: string;
}

export interface WidgetSnapshotInput {
  vaultName: string;
  /** Sealed and not unlocked: nothing but the lock notice travels. */
  locked?: boolean;
  /** The planner's rows — the same ones the tasks view shows. */
  tasks?: readonly PlannerRow[];
  /** Appointments, already flattened to a day and a time by the caller. */
  events?: readonly WidgetEventInput[];
  /** Device setting (E4): off = counters only, no titles leave the app. */
  showTitles?: boolean;
  /** Device setting: appointments may be left out entirely. */
  showEvents?: boolean;
  labels: WidgetLabels;
  /** Injected in tests; the vault's own clock otherwise. */
  now?: Date;
  /**
   * The table written with the snapshot before this one, of the same vault.
   * A task whose ref is the same as there keeps its key; and the new stamp is
   * above the old one even if the clock went back, so two snapshots never
   * share one (an order names its snapshot by the stamp).
   */
  previous?: WidgetRefTable | null;
  /** Injected in tests; sixteen random hex digits otherwise. */
  newKey?: () => string;
}

export interface WidgetEventInput {
  title: string;
  /** Day key `YYYY-MM-DD`. */
  day: string;
  /** Minutes after midnight; null for an all-day appointment. */
  minutes: number | null;
}

const OPEN_STATES = new Set(["open", "progress"]);

/** What a row key looks like; anything else is no key at all. */
const KEY_SHAPE = /^[0-9a-f]{16}$/;

/** The key if it has the one shape a key has, else null. */
export function widgetRowKey(value: unknown): string | null {
  return typeof value === "string" && KEY_SHAPE.test(value) ? value : null;
}

/** Sixteen hex digits from the platform's random source: a key carries nothing about its row. */
function randomKey(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * SHA-256 of a text, hex: what the ref table keeps in place of a line or a
 * title (`WidgetRowRef.textHash`, `.shown`). It hides the text, it does not
 * make it unguessable — a short title can be found by trying words — which is
 * as far as a table that needs no key of its own can go.
 */
export function widgetDigest(text: string): string {
  return toHex(sha256Bytes(utf8Encode(text)));
}

/**
 * The change a redeemed tick makes to a checkbox's note: `noteTaskTick`, the
 * write of the box in the app, on the line the ref names. The ref keeps only
 * a digest of that line, so the line is read back from the note as it lies
 * there: the one at the ordinal, taken only if its text has the same digest —
 * exactly what `noteTaskTick` asks of a line by text. A line with a
 * Tasks-plugin id is found by the id, as `noteTaskTick` finds it. Null when
 * nothing matches: then nothing is written. A ref without a digest (a table
 * written before it had one) finds nothing.
 */
export function widgetLineTick(ref: WidgetRowRef): (fresh: string) => string | null {
  return (fresh) => {
    if (ref.ordinal === undefined || ref.textHash === undefined) return null;
    if (ref.taskId) return noteTaskTick({ ordinal: ref.ordinal, text: "", taskId: ref.taskId }, true)(fresh);
    const line = scanTasks(fresh)[ref.ordinal];
    if (!line || widgetDigest(line.text) !== ref.textHash) return null;
    return noteTaskTick({ ordinal: ref.ordinal, text: line.text }, true)(fresh);
  };
}

/**
 * What makes two refs the same row: everything the redeeming write reads, and
 * what the row showed. Two refs alike in all of it are ticked by the very same
 * write and looked the same on the screen, so a key that stays with such a ref
 * cannot make a tap tick anything a tap on the drawn row would not have ticked.
 */
function refIdentity(ref: WidgetRowRef): string {
  return JSON.stringify([ref.path, ref.ordinal ?? null, ref.textHash ?? null, ref.taskId ?? null, ref.shown ?? null]);
}

/** The stamp for a snapshot written now: above every stamp the previous table knew. */
function nextStamp(now: Date, previous: WidgetRefTable | null | undefined): number {
  const before = previous ? Math.max(previous.writtenAt || 0, previous.floor ?? 0) : 0;
  return Math.max(now.getTime(), before + 1);
}

/** `YYYY-MM-DD` plus `days`, on the calendar rather than on a timestamp. */
function dayPlus(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return calendarDay(new Date(year, (month ?? 1) - 1, (date ?? 1) + days, 12));
}

/**
 * A row's rank within its day: what someone glancing at a home screen wants at
 * the top. Timed things before untimed ones (they are the ones that pass),
 * earlier before later, then priority, then tasks before appointments — a task
 * is something you do, an appointment is something that happens.
 */
function rank(row: WidgetRow): number[] {
  return [
    row.minutes === null ? 1 : 0,
    row.minutes ?? 0,
    3 - row.priority,
    row.kind === "task" ? 0 : 1,
  ];
}

function compareRows(a: WidgetRow, b: WidgetRow): number {
  if (a.day !== b.day) return a.day < b.day ? -1 : 1;
  const left = rank(a);
  const right = rank(b);
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) return left[i] - right[i];
  }
  return 0;
}

/**
 * Builds the snapshot, and beside it the paths that must not be in it. Pure:
 * the same input gives the same file, which is what makes it testable and what
 * keeps the native side free of judgement calls.
 */
export function buildWidgetSnapshot(input: WidgetSnapshotInput): WidgetSnapshotResult {
  const now = input.now ?? new Date();
  const labels = input.labels;
  const base: WidgetSnapshot = {
    version: WIDGET_SNAPSHOT_VERSION,
    writtenAt: nextStamp(now, input.previous),
    vaultName: input.vaultName,
    locked: input.locked === true,
    titles: input.locked !== true && input.showTitles !== false,
    overdue: 0,
    rows: [],
    labels,
  };
  // A locked workspace writes an EMPTY snapshot, not a full one the widget is
  // trusted to hide: the file is read by another process, and a file that
  // never held the titles cannot leak them.
  if (base.locked) return { snapshot: base, refs: [] };

  const today = calendarDay(now);
  const last = dayPlus(today, WIDGET_SNAPSHOT_DAYS);
  const withTitles = input.showTitles !== false;

  const open = (input.tasks ?? []).filter((task) => OPEN_STATES.has(task.state) && task.due);
  base.overdue = open.filter((task) => task.due! < today).length;

  // Row and ref travel together until the cut, so the two lists cannot drift
  // apart — which they would the moment anyone rebuilt the mapping afterwards.
  const draft: { row: Omit<WidgetRow, "index">; ref: WidgetRowRef | null }[] = [];
  for (const task of open) {
    const day = task.due!;
    if (day < today || day > last) continue;
    draft.push({
      row: {
        kind: "task",
        title: withTitles ? task.title : "",
        day,
        minutes: task.dueMinutes,
        priority: task.priority,
      },
      ref: {
        ...(task.ordinal === undefined
          ? { path: task.path }
          : { path: task.path, ordinal: task.ordinal, ...(task.line ? { textHash: widgetDigest(task.line.text), ...(task.line.taskId ? { taskId: task.line.taskId } : {}) } : {}) }),
        shown: widgetDigest(JSON.stringify([task.title, day, task.dueMinutes ?? null, task.priority])),
      },
    });
  }
  if (input.showEvents !== false) {
    for (const event of input.events ?? []) {
      if (event.day < today || event.day > last) continue;
      draft.push({
        row: {
          kind: "event",
          title: withTitles ? event.title : "",
          day: event.day,
          minutes: event.minutes,
          priority: 0,
        },
        // An appointment lives at the provider, not in a note.
        ref: null,
      });
    }
  }

  // Sorted first, THEN cut: the ceiling must drop the far end of the week, not
  // an arbitrary handful of whatever the caller happened to pass first.
  draft.sort((a, b) => compareRows({ ...a.row, index: 0 }, { ...b.row, index: 0 }));
  const kept = draft.slice(0, WIDGET_SNAPSHOT_MAX_ROWS);

  // Keys: a ref the previous table held keeps its key, every other task row
  // gets a fresh one. Alike refs in one table each keep one of theirs, in order.
  const inherited = new Map<string, string[]>();
  for (const ref of input.previous?.refs ?? []) {
    const key = ref ? widgetRowKey(ref.key) : null;
    if (!ref || !key) continue;
    const identity = refIdentity(ref);
    inherited.set(identity, [...(inherited.get(identity) ?? []), key]);
  }
  const used = new Set<string>();
  const fresh = input.newKey ?? randomKey;
  const keyFor = (ref: WidgetRowRef): string => {
    const old = inherited.get(refIdentity(ref));
    let key = old?.shift() ?? null;
    // A fresh key that is taken (or a source that answers nonsense) is asked
    // again, a bounded number of times: a table with two rows of one key
    // would let a tap on one tick the other.
    for (let attempt = 0; key === null || used.has(key); attempt++) {
      if (attempt >= 32) throw new Error("widget: no fresh row key");
      const next = widgetRowKey(fresh());
      key = next !== null && !used.has(next) ? next : null;
    }
    used.add(key);
    return key;
  };
  const keyed = kept.map(({ row, ref }) => {
    if (!ref || row.kind !== "task") return { row, ref };
    const key = keyFor(ref);
    return { row: { ...row, key }, ref: { ...ref, key } };
  });
  base.rows = keyed.map(({ row }, index) => ({ ...row, index }));
  return { snapshot: base, refs: keyed.map(({ ref }) => ref) };
}

/** The snapshot as the bytes the bridge writes. */
export function serializeWidgetSnapshot(snapshot: WidgetSnapshot): string {
  return JSON.stringify(snapshot);
}

/**
 * Reads a snapshot back — used by the app to resolve `widget/open/<index>`,
 * and by the tests. A file from a newer version, or one that does not parse,
 * answers `null`: the caller then opens the app rather than guessing.
 */
export function parseWidgetSnapshot(raw: string): WidgetSnapshot | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const snapshot = value as Partial<WidgetSnapshot>;
  if (snapshot.version !== WIDGET_SNAPSHOT_VERSION) return null;
  if (!Array.isArray(snapshot.rows)) return null;
  return snapshot as WidgetSnapshot;
}

/** One ticked-in-the-widget task, as the native queue holds it (E3). */
export interface WidgetPendingAction {
  /** Which row of the snapshot named below. */
  index: number;
  /** The snapshot this index belongs to; a stale action is dropped rather than applied to the wrong row. */
  snapshotAt: number;
  /** When the tap happened. */
  at: number;
  /** The tapped row's key, when the widget drew one (`WidgetRow.key`). */
  key?: string;
}

/**
 * The ref an order (or a tapped link) means in the table the app holds NOW,
 * or null when nothing can be trusted to be the row that was tapped.
 *
 * - It names no snapshot (stamp 0, or none at all): null. An index alone means
 *   nothing, and guessing would open or tick whatever sits there today.
 * - It names the table's own snapshot: the row at its index — provided that
 *   row carries the key the tap carried, if it carried one.
 * - It names another snapshot: only its key can find the row, and only a row
 *   whose ref has stayed exactly the same since (keys travel with unchanged
 *   refs alone). Without a key it is dropped, as an index of a replaced
 *   snapshot names another row.
 */
export function widgetRefFor(
  order: { index: number; snapshotAt: number | null; key?: string | null },
  table: WidgetRefTable | null,
): WidgetRowRef | null {
  if (!table || !table.writtenAt) return null;
  if (!order.snapshotAt || !Number.isSafeInteger(order.snapshotAt) || order.snapshotAt < 0) return null;
  const key = widgetRowKey(order.key);
  if (order.snapshotAt === table.writtenAt) {
    if (!Number.isInteger(order.index) || order.index < 0) return null;
    const ref = table.refs[order.index] ?? null;
    if (!ref || !ref.path) return null;
    return key === null || ref.key === key ? ref : null;
  }
  if (key === null) return null;
  return table.refs.find((ref) => ref !== null && ref.path !== "" && ref.key === key) ?? null;
}

/**
 * Which orders still mean a task, and which: each usable order with the ref it
 * means now. An order that names an appointment, a row that is gone or a
 * replaced snapshot without a key falls out silently: the alternative is a
 * dialogue about a tap someone made yesterday on a home screen.
 *
 * Generic on purpose: the native queue puts an id on each order so that
 * clearing it can name the ones it drops, and the caller gets its own rows
 * back rather than a copy stripped down to this model. Two orders that mean
 * the same row are one tick, not two.
 */
export function usableWidgetActions<T extends WidgetPendingAction>(
  actions: readonly T[],
  table: WidgetRefTable | null,
): { action: T; ref: WidgetRowRef }[] {
  const seen = new Set<string>();
  const out: { action: T; ref: WidgetRowRef }[] = [];
  for (const action of actions) {
    const ref = widgetRefFor(action, table);
    if (!ref) continue;
    const identity = refIdentity(ref);
    if (seen.has(identity)) continue;
    seen.add(identity);
    out.push({ action, ref });
  }
  return out;
}
