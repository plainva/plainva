import { errorText } from "../lib/errorText";
import { reportVisible } from "../services/backgroundErrors";
import { UndoSendQueue, secondsLeft, UNDO_SEND_MS } from "../mail/undoSend";
import { toast } from "../services/toastStore";
import { readProviderTaskAnchor, type ProviderTaskAnchor } from "./providerTask";
import i18n from "../i18n";
import { __stopKeptDeletionCountingForTest, markTaskDeletionSessionStart } from "./taskDeletionSession";
import type { TaskDeletionDetail } from "./taskSync";

/**
 * Deleting a task in Plainva also deletes it at the provider (E4b), after a
 * window in which it can still be taken back (E4c).
 *
 * The rule until now was one-directional on purpose: a note that had vanished
 * NEVER deleted the remote task, because "the file is gone" has too many
 * innocent causes — a half-finished sync, a rebuilt index, a folder that has
 * not arrived yet. That reasoning still holds, and this does not weaken it.
 *
 * What changes is that a CONFIRMED deletion is a different fact from a missing
 * file. The user stood in front of the cascade dialog and said delete; treating
 * that as "local only" left the task alive at the provider and the next sync
 * imported it right back. Which is the same duplicate, arriving by a second
 * road.
 *
 * Three decisions worth keeping:
 *
 * 1. **The window is a delay, not an undo.** Nothing is sent to the provider
 *    while it runs — exactly the mail pattern, and the wording says so.
 *
 * 2. **The end of a session cancels, it does not flush.** Mail flushes on
 *    `beforeunload` because a message the writer asked to send must not vanish.
 *    Here the opposite is true: the safe end of an interrupted deletion is that
 *    the task still exists. A wrongly kept task is a nuisance; a wrongly
 *    deleted one is gone at the provider too.
 *
 * 3. **The provider call belongs to the reconciler, not to this module.** It
 *    owns the target, the etag and the CalDAV href, and it retries next cycle.
 *    This module records the intent for the specific provider task.
 *
 * 4. **Once the window has closed, the order outlives the session**
 *    (`aufgaben-loeschung-ueber-neustart`). Only what decision 2 lets through
 *    is kept: a window that ended with the session never got this far. The
 *    order is written to the task's state row on the device
 *    (`recordConfirmedTaskDeletions`), so that quitting, reloading or a crash
 *    between the window and the provider call does not turn it into a
 *    tombstone: the gap is no longer seconds — an account whose sign-in was
 *    refused, or no network, holds it for hours or days.
 */

/** One task whose note was deleted and whose provider copy should follow. */
export interface TaskDeletionOrder {
  notePath: string;
  uid: string;
  list: string;
  /** From the anchor; used to pick the account among several. */
  provider?: string;
  identity?: string;
  account?: string;
  /** The vault the order was confirmed in, as `pendingTaskDeletions` hands it out. */
  vault?: string;
}

/** The note as it was, so "undo" gives back the work and not just the file. */
interface PendingDeletion {
  order: TaskDeletionOrder;
  content: string;
}

/** One window's batch, with the deps of the vault it was confirmed in. */
interface PendingBatch {
  items: PendingDeletion[];
  deps: TaskDeletionDeps | null;
}

export interface TaskDeletionDeps {
  /**
   * Which vault these deps belong to. An order is carried out only by the
   * reconcile of the vault it was confirmed in: a window that opens another
   * vault leaves it waiting, and it never reaches the other vault's accounts.
   */
  vault?: string;
  /** Restores a note on undo. Injected so this module stays free of the vault. */
  writeTextFile(path: string, content: string): Promise<void>;
  /**
   * Keeps the orders whose window has closed on the device, so they survive
   * the end of the session (decision 4; `recordConfirmedTaskDeletions`). A
   * failure keeps them for the session alone, as before.
   */
  recordArmed?(orders: TaskDeletionOrder[]): Promise<void>;
  /** Pokes the reconciler once the window has closed. */
  runTaskSync?(): void;
  /** Re-index the restored notes so the tree and the databases see them again. */
  onRestored?(paths: string[]): void;
}

/** Identity of an order. JSON rather than a joined string: a CalDAV list id is
 *  an href and a uid travels through exports, so no single separator is safe —
 *  and a NUL byte, the usual trick, makes the source file count as binary. */
function armedKey(vault: string | undefined, o: TaskDeletionOrder): string {
  return JSON.stringify([vault ?? null, o.list, o.uid]);
}

/**
 * Orders whose window has closed and that the reconciler has not carried out
 * yet, in this session. The lasting copy is the mark on the task's state row
 * (decision 4); this map carries an order whose mark could not be written —
 * no state row for the task, or a store that refused — through the session,
 * which is what it did for every order before. Keyed by vault and task.
 */
const armed = new Map<string, { order: TaskDeletionOrder; vault: string | undefined }>();

let deps: TaskDeletionDeps | null = null;
let toastId: number | null = null;

/**
 * The toast dies WITH the window: a visible "undo" that no longer works is
 * worse than no button at all.
 *
 * Every way a window ends comes through here — carried out, taken back, or
 * cancelled because the app is going away. The toast is persistent, so a way
 * out that skips this leaves it on screen for good.
 */
function dropNotice(): void {
  if (toastId === null) return;
  toast.dismiss(toastId);
  toastId = null;
}

const queue = new UndoSendQueue<PendingBatch>(async (batch) => {
  const vault = batch.deps?.vault;
  for (const p of batch.items) armed.set(armedKey(vault, p.order), { order: p.order, vault });
  dropNotice();
  // Written before the reconcile is poked: a reconcile that carried the order
  // out first would find its tombstone overwritten by the mark.
  const record = batch.deps?.recordArmed;
  if (record) {
    try {
      await record(batch.items.map((p) => p.order));
    } catch (e) {
      console.warn("[taskDeletion] keeping the confirmed deletion on the device failed; it is kept for this session", e);
    }
  }
  batch.deps?.runTaskSync?.();
});

/**
 * Ends a running window WITHOUT carrying the deletion out — decision 2 above,
 * and the one call each shell has to wire to its own "we are going away" event.
 *
 * It is deliberately NOT hooked up here. This module used to attach a
 * module-level `beforeunload` listener, which is right on the desktop and
 * silently wrong on the phone: a Capacitor WebView does not fire
 * `beforeunload` when the app is backgrounded, so the window would simply
 * keep running and a deletion the user walked away from would be carried out.
 *
 * The two shells therefore call this from opposite-looking places for the same
 * reason:
 *   - desktop: `beforeunload`
 *   - mobile:  `appStateChange` (isActive === false)
 *
 * Mail does the OPPOSITE on the phone and flushes on the same event, because
 * there the safe outcome is reversed: a message the writer asked to send must
 * not vanish, while an interrupted deletion is safest when the task survives.
 * Both follow from one question — "what is the safe outcome?" — so do not
 * unify them.
 *
 * The notice goes with the window. On the desktop nobody is left to read it;
 * on the phone the reader comes BACK to this screen, and would find it still
 * counting down to a deletion that is no longer going to happen, with an
 * "undo" that no longer brings the note back.
 */
export function cancelInFlightTaskDeletion(): void {
  const entry = queue.current();
  if (entry) queue.cancel(entry.id);
  dropNotice();
}

export function initTaskDeletion(d: TaskDeletionDeps): void {
  deps = d;
  markTaskDeletionSessionStart();
}

/** Reads the anchors of notes about to be deleted. Must run BEFORE the files
 *  are gone — that is the only moment their anchor is still readable. */
export function collectTaskAnchors(
  notes: ReadonlyArray<{ path: string; content: string }>
): Array<{ path: string; content: string; anchor: ProviderTaskAnchor }> {
  const out: Array<{ path: string; content: string; anchor: ProviderTaskAnchor }> = [];
  for (const n of notes) {
    const anchor = readProviderTaskAnchor(n.content);
    if (anchor) out.push({ path: n.path, content: n.content, anchor });
  }
  return out;
}

/**
 * Starts the window for a confirmed deletion.
 *
 * A second deletion while one is waiting flushes the first immediately (the
 * queue's own rule): the earlier one is clearly no longer what is being
 * reconsidered, and two countdowns would leave the reader guessing which
 * "undo" belongs to which.
 */
export function requestTaskDeletion(
  anchored: ReadonlyArray<{ path: string; content: string; anchor: ProviderTaskAnchor }>
): void {
  if (anchored.length === 0) return;
  const batch: PendingDeletion[] = anchored.map((a) => ({
    content: a.content,
    order: {
      notePath: a.path,
      uid: a.anchor.uid,
      list: a.anchor.list,
      ...(a.anchor.provider ? { provider: a.anchor.provider } : {}),
      ...(a.anchor.identity ? { identity: a.anchor.identity } : {}),
      ...(a.anchor.account ? { account: a.anchor.account } : {}),
    },
  }));
  const own = deps;
  const entry = queue.enqueue({ items: batch, deps: own });
  const t = i18n.t.bind(i18n);
  toastId = toast.progress(
    t("tasks.deletingWithUndo", { count: batch.length, seconds: secondsLeft(entry) }),
    {
      label: t("common.undo"),
      run: () => {
        if (!queue.cancel(entry.id)) return;
        void restore(batch, own);
      },
    }
  );
}

async function restore(batch: PendingDeletion[], own: TaskDeletionDeps | null): Promise<void> {
  dropNotice();
  const restored: string[] = [];
  for (const p of batch) {
    try {
      await own?.writeTextFile(p.order.notePath, p.content);
      restored.push(p.order.notePath);
    } catch (e) {
      // "Undo" said the note comes back: one that did not is named (stability plan R4).
      const name = (p.order.notePath.split("/").pop() ?? p.order.notePath).replace(/\.md$/i, "");
      reportVisible("tasks:undo-delete", e, i18n.t("errors.background.taskNoteNotRestored", { name, reason: errorText(e) }));
    }
  }
  if (restored.length > 0) own?.onRestored?.(restored);
  const t = i18n.t.bind(i18n);
  toast.info(t("tasks.deleteCancelled", { count: batch.length }));
}

/**
 * Orders whose window is still RUNNING — nothing to carry out yet, but the
 * reconciler must not tombstone them either.
 *
 * Without this a cycle inside the window would see a state row whose note is
 * gone and write "never import this again". Undo would then hand the note back
 * as an orphan: present in the vault, ignored by every later cycle.
 */
export function taskDeletionsInFlight(): TaskDeletionOrder[] {
  const current = queue.current()?.payload;
  if (!current || current.deps?.vault !== deps?.vault) return [];
  return current.items.map((p) => p.order);
}

/** The orders the reconciler of the open vault should carry out this cycle. */
export function pendingTaskDeletions(): TaskDeletionOrder[] {
  const vault = deps?.vault;
  // Each order names its vault: a reconcile that outlives a switch of vaults
  // still resolves it in the vault it was confirmed in (review F7).
  return [...armed.values()].filter((a) => a.vault === vault).map((a) => ({ ...a.order, ...(vault !== undefined ? { vault } : {}) }));
}

/**
 * Reports what happened to one order.
 *
 * `retry` keeps it: a network failure is worth another cycle. Everything else
 * drops it — a task that is gone is done, and a conflict must not turn into an
 * endless loop against a note the user has already removed.
 */
export function resolveTaskDeletion(order: TaskDeletionOrder, outcome: "done" | "conflict" | "dropped" | "retry", detail?: TaskDeletionDetail): void {
  if (outcome === "retry") return;
  armed.delete(armedKey(order.vault ?? deps?.vault, order));
  // A deletion the person confirmed that does not happen is said, in both
  // shells (review F4, B4): the handbook promises it.
  if (!detail) return;
  const name = noteName(order.notePath);
  const message =
    detail.why === "changed"
      ? i18n.t("tasks.deleteNotDoneChanged", { name })
      : detail.why === "lapsed"
        ? i18n.t("tasks.deleteNotDoneLapsed", { name })
        : i18n.t("tasks.deleteNotDoneOtherNote", { name, other: otherNoteName(detail.path, name) });
  reportVisible("tasks:delete-not-done", new Error(`task deletion not carried out: ${detail.why}`), message);
}

function noteName(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.md$/i, "");
}

/** The other note by its name, or by its path in the vault where the names are the same (review F4: duplicates in other folders). */
function otherNoteName(path: string, name: string): string {
  const own = noteName(path);
  return own === name ? path.replace(/\.md$/i, "") : own;
}

/** Test seam: drops everything waiting. */
export function __resetTaskDeletionsForTest(): void {
  armed.clear();
  const entry = queue.current();
  if (entry) queue.cancel(entry.id);
  toastId = null;
  __stopKeptDeletionCountingForTest();
}

export { UNDO_SEND_MS };
