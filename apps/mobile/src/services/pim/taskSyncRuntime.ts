import { App as CapApp } from "@capacitor/app";
import { filesFreshnessOf, onFilesFresh, underFilesFreshness } from "../filesFreshness";
import {
  runTaskSync,
  reportTaskListsBlocked,
  resetTaskDbHint,
  pendingTaskDeletions,
  taskDeletionsInFlight,
  resolveTaskDeletion,
  initTaskDeletion,
  endTaskDeletionSession,
  cancelInFlightTaskDeletion,
  recordConfirmedTaskDeletions,
  plainvaProducer,
  afterTaskSyncResume,
  formatTaskSync,
  logDiagnostic,
  entryEventWindow,
  runEntryEventSync,
  taskSyncHasNews,
  markTaskSyncInputChanged,
  type TaskDeletionOrder,
} from "@plainva/ui";
import { updateVaultText, type PimAccountRow, type PimCacheRepository, type IPimTarget } from "@plainva/core";
import { getMobileSettings } from "../mobileSettings";
import { configuredNoteType } from "../newNote";
import { phoneTemplateVault } from "../templateVault";
import { currentDeletionJournal, firstSyncSettled } from "../syncService";
import type { MobileVault } from "../vaultService";

/**
 * Task <-> note reconciler on the phone (stage 3) — the twin of what the
 * desktop wires inside VaultContext. The reconcile itself is shared
 * (`@plainva/ui`); what lives here is the wiring, and two parts of it are the
 * whole reason this module exists rather than a few lines in pimService.
 *
 * 1. **It hangs on the END OF A CYCLE, not on fresh data.** The core worker
 *    offers `onDataChanged`, which only fires when the provider actually wrote
 *    something. Hanging the reconciler there would mean a task ticked off on
 *    the phone while the provider is quiet never gets pushed — the edit would
 *    sit in the note forever. So the caller drives this from `onStatusChange`
 *    the moment the status leaves `syncing`, exactly as the desktop's
 *    pimRuntime does.
 *
 * 2. **Creating notes is gated on two signals, not one.** A reconcile that
 *    imports while the vault is still filling up produces precisely the
 *    duplicates this whole chain exists to prevent: the anchored note is on its
 *    way but not visible yet, so the task looks new. The desktop waits for the
 *    first sync cycle; the phone waits for that AND for the full index pass,
 *    because a freshly connected container is the normal case here, not the
 *    exception.
 *
 * Single-flight like the desktop: a cycle finishing mid-run queues exactly one
 * follow-up rather than stacking.
 */

interface Wiring {
  vault: MobileVault;
  cache: PimCacheRepository;
  buildTarget: (account: PimAccountRow) => Promise<IPimTarget | null>;
}

let wiring: Wiring | null = null;

/** The provider cycle changed data: the reconcile after it is news (F21). */
export function markPimDataChanged(cache: PimCacheRepository): void {
  markTaskSyncInputChanged(cache);
}

/** "Task sync done" for the screens and widgets - only when it is news (F21, `taskSyncHasNews`). */
async function announce(cache: PimCacheRepository, res: Parameters<typeof taskSyncHasNews>[1]): Promise<void> {
  if (await taskSyncHasNews(cache, res)) window.dispatchEvent(new CustomEvent("m-task-sync-done"));
}
let running = false;
let queued = false;

let stopFilesFresh: (() => void) | null = null;

/**
 * The PIM worker saw a return (`onResume`): the vault's mark falls back to waiting for a file cycle
 * (`filesFreshness.ts`). Here rather than in the PIM runtime, which imports only the core, the device trigger and
 * this module (`pimWiring.test.ts`).
 */
export function filesLapsed(vaultId: string): void {
  filesFreshnessOf(vaultId)?.lapse();
}

export function startTaskSyncRuntime(w: Wiring): void {
  wiring = w;
  // A write-back held back for a file cycle runs the moment it may (`filesFreshness.ts`).
  stopFilesFresh?.();
  stopFilesFresh = onFilesFresh(() => void runMobileEntryEventSync());
  // "Undo" has to hand the note back AND get it re-indexed; the reconciler is
  // poked so the provider deletion happens the moment the window closes rather
  // than waiting for the next poll.
  initTaskDeletion({
    // An order is carried out only by this vault's reconcile.
    vault: w.vault.vaultId,
    writeTextFile: (path, content) => w.vault.files.writeTextFile(path, content),
    // A deletion whose window has closed outlives the app being ended in the
    // background (`aufgaben-loeschung-ueber-neustart`): kept on the task's
    // state row in this vault's PIM data.
    recordArmed: (orders) => recordConfirmedTaskDeletions(w.cache, orders),
    runTaskSync: () => void runMobileTaskSync(),
    onRestored: (paths) => {
      void w.vault.reindexPaths(paths).then(() => window.dispatchEvent(new CustomEvent("m-vault-changed")));
    },
  });
}

export function stopTaskSyncRuntime(): void {
  wiring = null;
  stopFilesFresh?.();
  stopFilesFresh = null;
  queued = false;
  // A kept deletion of this vault counts no more while it is closed (review B2 of `aufgaben-loeschung-nachzug-2`).
  endTaskDeletionSession();
}

/**
 * Runs one reconcile. Safe to call on every cycle end: without a task database,
 * an index or a settled vault it returns immediately.
 */
export async function runMobileTaskSync(): Promise<void> {
  const w = wiring;
  if (!w) return;
  if (running) {
    queued = true;
    return;
  }
  running = true;
  try {
    const taskDbPath = getMobileSettings().taskDatabase.trim();
    if (!taskDbPath) {
      // Switched-on lists cannot reach any note without a standard task
      // database: they say so instead of staying empty (issue 172) - once
      // the vault has filled up; during a first sync the setting may simply
      // not have arrived yet.
      if (firstSyncSettled() && w.vault.indexSettled()) await reportTaskListsBlocked(w.cache, "no-task-db");
      await announce(w.cache, null);
      return;
    }
    // A task database again: should it go missing later, that is a new
    // state, and the quiet hint may say so (issue 172).
    resetTaskDbHint(w.vault.vaultId);
    const query = w.vault.queryService;
    if (!query) {
      // Identical lines collapse in the log, so a vault that is still opening
      // leaves one line, not one per cycle.
      logDiagnostic("tasks", "reconcile skipped: no index yet");
      // Without its index database the phone stays here for good: the lists
      // say why they stay empty (issue 172).
      await reportTaskListsBlocked(w.cache, "no-index");
      await announce(w.cache, null);
      return;
    }
    const started = performance.now();
    const mayCreateNotes = firstSyncSettled() && w.vault.indexSettled();

    const res = await runTaskSync({
      // Through the sync chain, not the raw adapter: a note written raw would
      // never reach the remote (the import-hardening finding, R2).
      adapter: {
        readTextFile: (p) => w.vault.files.readTextFile(p),
        writeTextFile: (p, c) => w.vault.files.writeTextFile(p, c),
        // A mirrored note takes its fields as it lies there (one step of the chain).
        updateTextFile: (p, change) => updateVaultText(w.vault.files, p, change),
        exists: (p) => w.vault.files.exists(p),
        createDir: (p) => w.vault.files.createDir(p),
        // A note whose task a person deleted elsewhere (journal, P1) goes
        // through the same chain, so the deletion reaches the remote too.
        deleteFile: (p) => w.vault.files.deleteItem(p),
      },
      // The sync deletion journal: records a task deletion carried out here
      // for the other devices, and answers whether one happened elsewhere.
      deletionJournal: currentDeletionJournal() ?? undefined,
      cache: w.cache,
      buildTarget: w.buildTarget,
      taskDbPath,
      noteType: configuredNoteType(),
      templateVault: await phoneTemplateVault(),
      allNotePaths: (await query.listNotes()).map((n) => n.path),
      // OKF 0.2 provenance (plan P3b): the same `plainva-task-sync/<version>`
      // actor the desktop writes — one producer name for both shells.
      generatedBy: await plainvaProducer("task-sync"),
      // One query instead of reading every note once per task.
      anchorsByUid: await query.getTaskAnchors(),
      mayCreateNotes,
      // Deletions the reader confirmed here whose provider task should follow.
      // The reconciler owns the call — it has the target, the etag and the
      // CalDAV href, and it retries next cycle.
      pendingDeletions: pendingTaskDeletions(),
      deletionsInFlight: taskDeletionsInFlight(),
      onDeletionResolved: (intent, outcome, detail) => resolveTaskDeletion(intent as TaskDeletionOrder, outcome, detail),
    });

    // Task notes are being renamed in bulk (E12): come back once that is done.
    if (res.paused) afterTaskSyncResume(() => void runMobileTaskSync());
    const touched = [...res.createdNotes, ...res.changedNotes];
    if (touched.length > 0) {
      await w.vault.reindexPaths(touched);
      window.dispatchEvent(new CustomEvent("m-vault-changed"));
    }
    for (const err of res.errors) console.warn("[mobile] task sync:", err);
    // What the reconcile did, for the diagnostics export (T4): until now the
    // way from a task to the provider left nothing a tester could send.
    const line = formatTaskSync(res, performance.now() - started, mayCreateNotes);
    if (line) logDiagnostic("tasks", `reconcile: ${line}`);
    // The task screens listen for this to re-query — the index diff alone is
    // not a reliable refresh signal for them. Only when there is something to
    // re-query (F21): this runs every cycle.
    await announce(w.cache, res);
  } catch (e) {
    console.warn("[mobile] task sync failed", e);
    logDiagnostic("tasks", `reconcile failed: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    running = false;
    if (queued) {
      queued = false;
      void runMobileTaskSync();
    }
  }
}

let entryEventsRunning = false;
let entryEventsQueued = false;

/**
 * An entry that was put in the calendar follows its appointment: the new date
 * into its date column, the anchor gone when the provider dropped the
 * appointment (open-items plan 3.87 no. 16). The reconcile is shared
 * (`runEntryEventSync` in @plainva/ui); until it was wired here only the
 * desktop ran it, and an entry kept only from the phone kept its old date.
 *
 * On the same hook as the task reconcile (the end of every PIM cycle) and
 * independent of the task database, as on the desktop; single-flight like it.
 */
export async function runMobileEntryEventSync(): Promise<void> {
  const w = wiring;
  if (!w) return;
  if (entryEventsRunning) {
    entryEventsQueued = true;
    return;
  }
  entryEventsRunning = true;
  try {
    const db = w.vault.db;
    if (!db) return;
    // Not before a file cycle has ended since the boot or the return, and again once it may (`filesFreshness.ts`);
    // a vault booted without a mark writes as before.
    const res = await underFilesFreshness(filesFreshnessOf(w.vault.vaultId), (mayWrite) =>
      runEntryEventSync({
        // Through the sync chain, so the moved date reaches the other devices.
        adapter: w.vault.files,
        db,
        cache: w.cache,
        window: entryEventWindow(),
        mayWrite,
      })
    );
    if (res.changedNotes.length > 0) {
      await w.vault.reindexPaths(res.changedNotes);
      window.dispatchEvent(new CustomEvent("m-vault-changed"));
      window.dispatchEvent(new CustomEvent("m-pim-changed"));
    }
    for (const err of res.errors) console.warn("[mobile] entry event sync:", err);
  } catch (e) {
    console.warn("[mobile] entry event sync failed", e);
  } finally {
    entryEventsRunning = false;
    if (entryEventsQueued) {
      entryEventsQueued = false;
      void runMobileEntryEventSync();
    }
  }
}

/**
 * Going into the background CANCELS a running deletion window — the opposite of
 * what mail does on the very same event, and deliberately so.
 *
 * Mail flushes: a message the writer asked to send must not disappear because
 * they switched apps. Here the safe outcome is reversed — a wrongly kept task
 * is a nuisance, a wrongly deleted one is gone at the provider too. The desktop
 * draws the same line at `beforeunload`; the phone only meets the question far
 * more often, because being swept out of the background is the normal case here
 * rather than the exception.
 *
 * Both rules answer one question ("what is the safe outcome?"), so they look
 * inconsistent only from the outside. Do not unify them.
 */
if (typeof document !== "undefined") {
  void CapApp.addListener("appStateChange", ({ isActive }) => {
    if (!isActive) cancelInFlightTaskDeletion();
  });
}

/** Test seam. */
export function __resetTaskSyncRuntimeForTest(): void {
  wiring = null;
  running = false;
  queued = false;
  entryEventsRunning = false;
  entryEventsQueued = false;
}
