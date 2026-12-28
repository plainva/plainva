/**
 * When this session began to carry out task deletions: the moment the shell
 * handed the deletion module its vault (`initTaskDeletion`). A deletion kept
 * from an earlier session goes out once it has waited `KEPT_DELETION_GRACE_MS`
 * of running sessions (review F2 of `aufgaben-loeschung-ueber-neustart`): a
 * vault kept in step by another sync tool may still be bringing back a note
 * restored on another device, and Plainva cannot see that tool's progress.
 *
 * The wait adds up over sessions and is kept at the mark (`waited`, `seen`):
 * counted from each start anew, sessions shorter than the grace - on the
 * phone the usual case - never let a kept deletion go, and it lapsed unsaid
 * (review F1 of `aufgaben-loeschung-nachzug`).
 *
 * A module of its own so the reconcile can read it without loading the
 * deletion module, which registers listeners when it is loaded.
 */
import type { PimCacheRepository } from "@plainva/core";

let startedAt: number | null = null;
/**
 * Which session this is: a new one with each vault handed over, and another
 * when the vault is closed. A reconcile or a count of an earlier session
 * counts nothing (review B2 of `aufgaben-loeschung-nachzug-2`: a closed
 * vault's mark counted on, and the same vault opened again let it go at once).
 */
let session = 0;

/** Long enough for a sync tool started with the device to catch up; a deletion that waits loses nothing. */
export const KEPT_DELETION_GRACE_MS = 15 * 60_000;

export function markTaskDeletionSessionStart(now: number = Date.now()): void {
  startedAt = now;
  session++;
  stopCounting();
}

/**
 * The vault is closed: nothing of it counts until a vault is handed over
 * again. Time with no vault open is no time the vault's sync tool was seen
 * running, as in a process that has ended.
 */
export function endTaskDeletionSession(): void {
  startedAt = null;
  session++;
  stopCounting();
}

/** The session now, for a reconcile to take at its start. */
export function keptDeletionSession(): number {
  return session;
}

/**
 * How often a kept deletion that waits has its wait written on between
 * reconciles. Counted only at reconciles, a session lost what ran after its
 * last one - with one reconcile seconds after a cold start, nearly all of it,
 * and the deletion lapsed after 30 days of such starts (review Q1 of
 * `aufgaben-loeschung-nachzug`). A session now loses at most this much.
 */
export const KEPT_DELETION_TICK_MS = 10_000;

type Counted = {
  cache: Pick<PimCacheRepository, "getTaskStates" | "advanceKeptDeletionWait">;
  accountId: string;
  listId: string;
  uid: string;
  /** The mark it counts for (its `on`): a mark written anew - the note restored and deleted again - is not this one (review B1). */
  on: number;
  /** The session of the reconcile that asked (`keptDeletionSession`). */
  session: number;
};
const counting = new Map<string, Counted>();
let tick: ReturnType<typeof setInterval> | null = null;
/** The count running now, if one is. */
let ticking: Promise<void> | null = null;
let reconciling = 0;

/**
 * Runs a task reconcile with no count beside it: a count waits for no
 * reconcile and is skipped while one runs, and a reconcile starts after the
 * count that runs. A reconcile reads its rows at its start and writes them
 * whole later; a count in between would be turned back by it. Between
 * processes (two desktop windows), the count's compare keeps what a reconcile
 * wrote; that a reconcile there may turn a count back is the known limit of
 * two windows writing one row.
 */
export async function whileNoKeptDeletionCounts<T>(run: (session: number) => Promise<T>): Promise<T> {
  reconciling++;
  const at = session;
  try {
    await ticking;
    return await run(at);
  } finally {
    reconciling--;
  }
}

/** Keeps a kept deletion's wait counting between reconciles, until it has waited the grace or its mark is gone. */
export function keepCountingKeptDeletion(entry: Counted): void {
  // A reconcile that outlived its session (the vault closed or another opened meanwhile).
  if (entry.session !== session) return;
  counting.set(`${entry.accountId}\u0000${entry.listId}\u0000${entry.uid}`, entry);
  tick ??= setInterval(() => void countOn(), KEPT_DELETION_TICK_MS);
}

function stopCounting(): void {
  counting.clear();
  if (tick !== null) clearInterval(tick);
  tick = null;
}

const counted = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);

function countOn(): Promise<void> {
  if (ticking || reconciling > 0) return Promise.resolve();
  ticking = countEach().finally(() => {
    ticking = null;
    if (counting.size === 0) stopCounting();
  });
  return ticking;
}

async function countEach(): Promise<void> {
  for (const [key, entry] of [...counting]) {
    try {
      const now = Date.now();
      const mark = (await entry.cache.getTaskStates(entry.accountId, entry.listId)).find((s) => s.uid === entry.uid)?.baseFields
        ?.confirmedDeletion as { on?: unknown; waited?: unknown; seen?: unknown } | undefined;
      // Gone, or another mark: what ran before a new confirmation is no wait of
      // the new one; its own reconcile starts counting it (review B1).
      if (entry.session !== session || !mark || typeof mark !== "object" || mark.on !== entry.on) {
        counting.delete(key);
        continue;
      }
      const was = { waited: counted(mark.waited), seen: counted(mark.seen) };
      const waited = keptDeletionWaited(was, now);
      if (waited === null) continue;
      await entry.cache.advanceKeptDeletionWait(entry.accountId, entry.listId, entry.uid, { waited: mark.waited, seen: mark.seen }, {
        waited,
        seen: Math.max(now, was.seen ?? now),
      });
      // The next reconcile lets it go; nothing more to count.
      if (waited >= KEPT_DELETION_GRACE_MS) counting.delete(key);
    } catch {
      // A cache that cannot be read now: the next reconcile asks again if
      // the mark still waits. A tick that fails on would run every ten
      // seconds until the next session (review, follow-up 2).
      counting.delete(key);
    }
  }
}

/**
 * How long a kept deletion has waited in running sessions, up to `now`: what
 * its mark says for earlier sessions and since its last look in this one, or
 * since this session's start. Null before the session has begun (nothing is
 * counted then). A clock set back counts nothing until it passes the last
 * look again; forward, what it skipped.
 */
export function keptDeletionWaited(mark: { waited?: number; seen?: number }, now: number = Date.now()): number | null {
  if (startedAt === null) return null;
  const from = mark.seen !== undefined && mark.seen >= startedAt ? mark.seen : startedAt;
  return (mark.waited ?? 0) + Math.max(0, now - from);
}

/** Test seam. */
export function __setTaskDeletionSessionStartForTest(at: number | null): void {
  startedAt = at;
}

/** Test seam: the app's process ends, its timers with it. */
export function __stopKeptDeletionCountingForTest(): void {
  stopCounting();
}
