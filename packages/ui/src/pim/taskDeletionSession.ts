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
let startedAt: number | null = null;

/** Long enough for a sync tool started with the device to catch up; a deletion that waits loses nothing. */
export const KEPT_DELETION_GRACE_MS = 15 * 60_000;

export function markTaskDeletionSessionStart(now: number = Date.now()): void {
  startedAt = now;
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
