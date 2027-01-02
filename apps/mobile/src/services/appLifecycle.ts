import { flushGraphStates, flushTaskViewStates, leaveAllTableCells, releaseHeldFieldBlur } from "@plainva/ui";
import { foregroundSync } from "./syncService";
import { pimForegroundSync } from "./pim/pimService";
import { loadPart } from "@plainva/ui/partLoad";
import { MAIL_DUE_EVENT } from "./mail/mailDue";

/**
 * What the app does when it changes hands with the operating system.
 *
 * This lives outside `App.tsx` because it is a list that keeps growing: a phone
 * runs no timers in the background, so every cycle that would otherwise tick on
 * its own has to be caught up here. Each addition is one more line in a shell
 * file that is already at its structure budget — and, more to the point, each is
 * a behaviour worth naming rather than a detail of how the listener is wired.
 */

/**
 * Coming back to the front.
 *
 * Everything here answers the same question — what went stale while we were
 * away? — and every entry was added because something quietly did NOT happen:
 *
 * - the file sync, because remote files only arrive through a listing (2026-08-10);
 * - the PIM cycle, because it feeds the task mirror, which feeds the reminders,
 *   which is why a task created in Google Tasks took very long to show up and
 *   its reminder never arrived at all (finding D1, 2026-08-24);
 * - the scheduled archive, which is a CATCH-UP and not a clock (S36);
 * - the share target, because a warm share foregrounds the app (package J);
 * - the orders of the system's assistant, because an intent runs while the app
 *   is closed and can only leave word (AI harness P4.7).
 */
export function onAppForeground(): void {
  foregroundSync();
  // Stufe F: the second of the phone's two moments. A remark that arrived while
  // the app was away is noticed on return - the parity catalogue says so
  // plainly rather than promising the desktop's near-immediacy.
  void loadPart(() => import("./commentNotifier")).then((m) => m.runMobileCommentNotifications()).catch(() => {});
  pimForegroundSync(Date.now(), { resumed: true });
  // Somebody else may have written into the vault while the app was away —
  // another program in an external folder (P5), the iOS Files app in the
  // app's own one (issue 110, E9). EVERY vault is re-read on return,
  // throttled to once a minute.
  void loadPart(() => import("./vaultService")).then((m) => m.rereadVaultOnResume()).catch(() => {});
  // A note whose save rested after its last retry (`saveRetry.ts`) is tried
  // again now — the drive or the right may be back.
  void loadPart(() => import("./vaultService")).then(({ noteSaver }) => noteSaver.wake()).catch(() => {});
  // ...and so are the remarks (N2): another device's comment file may have
  // arrived through a foreign sync, which no cycle of ours announces. "*" is
  // every note; the open surfaces re-read.
  window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path: "*" } }));
  window.dispatchEvent(new CustomEvent("m-backup-due"));
  // The open mail list reads its mailbox again (`MAIL_DUE_EVENT`): mail may
  // have come while the app was away, and nothing else tells the list now.
  window.dispatchEvent(new CustomEvent(MAIL_DUE_EVENT));
  window.dispatchEvent(new CustomEvent("m-poll-share"));
  // The home screen went on showing whatever was true when we left, and a
  // tick made on it is still waiting (plan Widgets, E7/W5). Redeem FIRST,
  // then write: an order names the snapshot it was made against, so a fresh
  // one would strand every tap made while the app was away.
  void loadPart(() => import("./widgetService")).then((m) => m.catchUpWidgets()).catch(() => {});
  // What somebody asked the system's assistant for while the app was away
  // (AI harness P4.7): a journal entry, a task, a note to open. Redeemed
  // first, then the list of titles the system may know is written again.
  void loadPart(() => import("./intentService")).then((m) => m.catchUpIntents()).catch(() => {});
}

/**
 * Going away.
 *
 * Android may kill the process without any further callback (M1), so both of
 * these are best-effort and must not depend on each other: pending editor saves
 * are flushed NOW, and pooled IMAP sessions are dropped because the OS suspends
 * their sockets — a resumed connection is dead without saying so, and reusing it
 * would hang the next mail action instead of failing fast (P7.3).
 */
export function onAppBackground(): void {
  // A field whose edit waits behind the system's text menu writes now, as the
  // desktop's does when it leaves (lib/systemMenuFocus.ts).
  releaseHeldFieldBlur();
  // A table cell's field, or one carried over that waits for the tree, writes
  // now, before the editor's save is flushed below (strand
  // zelle-offen-beim-zerstoeren, review of 28.12., F3; the desktop does the
  // same when it leaves, `beforeLeaving.ts`).
  leaveAllTableCells();
  flushTaskViewStates();
  // Graph pins a person just placed (written 800 ms later otherwise).
  void flushGraphStates();
  void loadPart(() => import("./draftJournal")).then(({ flushDrafts }) => flushDrafts()).catch(() => {});
  void loadPart(() => import("./vaultService"))
    .then(({ noteSaver }) => noteSaver.flushAll())
    .catch(() => {});
  // The navigation the user is leaving from (P6) — written now, synchronously.
  void loadPart(() => import("./sessionState"))
    .then(({ flushNavSave }) => flushNavSave())
    .catch(() => {});
  void loadPart(() => import("@plainva/ui/mail"))
    .then(({ releaseMailSessions }) => releaseMailSessions())
    .catch(() => {});
  // Not debounced, unlike the return: Android may kill the process
  // without any further callback, and a widget then carries whatever
  // was last written for as long as the app stays closed.
  void loadPart(() => import("./widgetService")).then((m) => m.refreshWidgets()).catch(() => {});
  // The same for the titles the system's assistant may know: they are read
  // while the app is closed, so they are written as it leaves.
  void loadPart(() => import("./intentService")).then((m) => m.refreshIntentDirectory()).catch(() => {});
}
