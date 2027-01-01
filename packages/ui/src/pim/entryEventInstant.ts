/**
 * The instant an entry's appointment starts at, kept in its anchor (`plainva.events[].at`; anker-wanduhr-je-geraet,
 * variant B, maintainer 2026-12-30): "the link remembers the instant; the date is written only on a real move".
 *
 * The entry's date column is a wall clock without a zone, and `start` repeats it. A timed appointment at the
 * provider is mostly a fixed instant (Plainva itself creates one: UTC at CalDAV and Graph, the device's zone at
 * Google). Compared as wall clocks, the same instant reads differently on a device in another zone, and two devices
 * in two zones wrote the note back and forth on every cycle. Compared as instants, a flight or a second device
 * changes nothing; only a move at the provider is written.
 *
 * `at` is an ISO instant in UTC to the minute (`2027-03-11T19:00:00Z`), a string so YAML never reads it as a local
 * date. It is written only from an instant Plainva knows: the draft it creates, or the start of a row with a fixed
 * instant. It is never inferred from `start`, whose zone is not known. All-day and floating appointments carry none
 * and are compared as today. Anything that is not exactly that form counts as no `at`, never as an error.
 */

const MINUTE_MS = 60_000;
const AT_FORM = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/;

/** The text of `at` for an instant (to the minute; seconds are dropped). */
export function instantText(ts: number): string {
  return new Date(Math.floor(ts / MINUTE_MS) * MINUTE_MS).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** The instant an anchor's `at` names, or undefined when it has none in exactly the written form. */
export function anchorInstant(anchor: { at?: unknown }): number | undefined {
  const at = anchor.at;
  if (typeof at !== "string" || !AT_FORM.test(at)) return undefined;
  const ts = Date.parse(at);
  if (!Number.isFinite(ts) || instantText(ts) !== at) return undefined;
  return ts;
}

/** What a row needs to say for the comparison: whether it has a time, its start, and the zone it was read in. */
export interface InstantRow {
  allDay: boolean;
  start?: { ts?: number };
  /** "" = zone-independent; a zone name = a floating time read there; null = stored before the cache knew. */
  wallZone?: string | null;
}

/**
 * Whether a row's start is a fixed instant: it has a time, and its instants hold in every zone. That is a row the
 * cache marks zone-independent (`wallZone === ""`), or, where the provider gives fixed instants only
 * (`providerFixed`), also one stored before the cache knew (`null`) or one no zone was ever recorded for.
 */
export function rowHasFixedInstant(row: InstantRow, providerFixed: boolean): boolean {
  const ts = row.start?.ts;
  if (row.allDay || ts === undefined || !Number.isFinite(ts)) return false;
  if (row.wallZone === "") return true;
  return providerFixed && (row.wallZone === null || row.wallZone === undefined);
}

/**
 * The verdict on one anchor against its row (the rule of variant B):
 *
 *  - `wall`: the row is all-day or floating; the wall clock decides, as before, and a write drops `at`.
 *  - `same`: the anchor's `at` is the row's instant (to the minute): nothing is written, in whatever zone.
 *  - `moved`: the row's instant differs from `at`: a real move; date, `start` and `at` are written.
 *  - `fill`: no `at`, the wall clock here is the anchor's `start`: only `at` is written, once.
 *  - `legacy`: no `at`, the wall clock here differs: written as before (a move), with `at` in the same write.
 *
 * `wallStart` is the row's start as this device reads it, in the form of `start`. `at` is the text to write for
 * every verdict but `wall` and `same`.
 */
export type AnchorInstantVerdict =
  | { kind: "wall" }
  | { kind: "same" }
  | { kind: "moved" | "fill" | "legacy"; at: string };

export function judgeAnchorInstant(anchor: { start: string; at?: unknown }, row: InstantRow, wallStart: string, providerFixed: boolean): AnchorInstantVerdict {
  if (!rowHasFixedInstant(row, providerFixed)) return { kind: "wall" };
  const ts = row.start!.ts!;
  const at = instantText(ts);
  const known = anchorInstant(anchor);
  if (known !== undefined) return Math.floor(known / MINUTE_MS) === Math.floor(ts / MINUTE_MS) ? { kind: "same" } : { kind: "moved", at };
  return wallStart === anchor.start ? { kind: "fill", at } : { kind: "legacy", at };
}
