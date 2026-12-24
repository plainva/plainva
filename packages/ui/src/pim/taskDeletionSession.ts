/**
 * When this session began to carry out task deletions: the moment the shell
 * handed the deletion module its vault (`initTaskDeletion`). A deletion kept
 * from an earlier session waits `KEPT_DELETION_GRACE_MS` past it before it
 * goes out (review F2 of `aufgaben-loeschung-ueber-neustart`): a vault kept
 * in step by another sync tool may still be bringing back a note restored on
 * another device, and Plainva cannot see that tool's progress.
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

/** Whether a deletion kept from an earlier session may go out now. False before the session has begun. */
export function keptDeletionsMayGo(now: number = Date.now()): boolean {
  return startedAt !== null && now - startedAt >= KEPT_DELETION_GRACE_MS;
}

/** Test seam. */
export function __setTaskDeletionSessionStartForTest(at: number | null): void {
  startedAt = at;
}
