import { closeWaitNoteName, parkClosingSyncPlace, type SyncStateBinding, waitForClosingVault, waitWithDeadline, type CloseWaitStep, templateNotesOf, followTemplateNotes, clearPinboardCache, followDailyNaming, logDiagnostic, logDiagnosticCounted, reportBackground, reportingTo, logIndexDiagnostics, vaultFolderKind, markFreshNote, planAutoRefresh, RESUME_REFRESH_LIMITS, runVaultRefresh, type AutoRefreshMarks } from "@plainva/ui";
import {
  type BackupVaultAdapter,
  ConflictError,
  DEFAULT_BACKUP_RETENTION,
  initializeSchema,
  type QueueingVaultAdapter,
  StructureNeedsIndexError,
  SyncQueue,
  type SyncStateRepository,
  OwnDeletionRegister,
  VaultIndexer,
  VaultQueryService,
  isSystemJunkFile,
  type IDatabaseAdapter,
  type IVaultAdapter,
  type DeletionConfirmation,
  type SearchResult,
  PimCacheRepository,
  toPathIdentity,
  formatFullScan,
  formatFullScanFailure,
  scanChangedNothing,
} from "@plainva/core";
import {
  type WorkspaceQueueingVaultAdapter,
  type PermissionedVaultAdapter,
  SqlWorkspaceStateStore,
  type PersonalWorkspaceRuntime,
} from "@plainva/core/workspace";
import { isHiddenPath, isInternalPath, linkTargetName, wikiLinkParts, resolveLinkTarget, updateVaultText, type TextChange, type TextFileUpdate, type TextUpdateFiles, buildLinkTargetIndex, markdownLinkTarget, resolveMarkdownLinkIndexed, type MarkdownLinkAnswer } from "@plainva/core";
import { buildVaultChain, MANUAL_REFRESH_TRIGGER, type BackupVaultAdapterOptions, type VaultStorageReader, type VaultVersionsControl, copyFileContent, NotTextFileError, VaultFileNotFoundError } from "@plainva/core";
import { adoptOwnRemovals, createVaultCallOff, isCalledOffError, sweepPlainOwed, sweepWorkspaceOwed, createLocalQueueing, queuesForTheRemote, readFullTextDamage, vaultFolderIsThere, watchFullTextDamage } from "@plainva/core";
import { mActions } from "./mobileDialogs";
import { ensureVaultsFolder, sandboxNewVaultPorts, writeWithRetry } from "./newVaultWrite";
import { vaultEntryName } from "./vaultEntryName";
import { CapacitorVaultAdapter } from "../adapters/CapacitorVaultAdapter";
import { ExternalVaultAdapter } from "../adapters/ExternalVaultAdapter";
import { currentVaultFolderPlatform, getVaultFolderPlugin, isVaultFolderSupported, pickVaultFolder, type VaultFolderAccess } from "../platform/vaultFolder";
import { CapacitorSqliteAdapter } from "../adapters/CapacitorSqliteAdapter";
import { FixtureSqliteAdapter, isFixtureSqliteAvailable } from "../adapters/FixtureSqliteAdapter";
import {
  addVault,
  consumeNewLocalVault,
  getActiveVaultEntry,
  newVaultId,
  removeVault,
  setActiveVault,
  LOCAL_VAULT_ID,
  type VaultEntry, isExternalVault, type ExternalFolderRef, getVaultEntry } from "./vaultRegistry";
import { phoneTemplateVault } from "./templateVault";
import type { DetachedSync } from "./syncService";
import { detachLoadedSync } from "./loadedSync";
import { holdVaultSync, syncReleased, vaultSyncHeld } from "./syncHolds";
// The sync loads with the first vault that syncs or asks for it, not with the start (performance plan L5).
const syncServiceModule = () => loadPart(() => import("./syncService"));
const startSyncIfConfigured = async (vault: MobileVault): Promise<void> => (await syncServiceModule()).startSyncIfConfigured(vault);
const getStoredProvider = async (vaultId: string) => (await syncServiceModule()).getStoredProvider(vaultId);
const purgeCredentials = async (vaultId: string): Promise<void> => (await syncServiceModule()).purgeCredentials(vaultId);
const syncSoon = (): void => void syncServiceModule().then((sync) => sync.syncSoon());

/** The sync taken off at once, as far as it is loaded (`loadedSync.ts`). */
function detachSync(): DetachedSync {
  return detachLoadedSync();
}
import { armedLeaveGuards, foreignInputArmed } from "./leaveGuard";
import { takeScreen } from "./screenStep";
import { clearMobileSyncState, mobileSyncDeviceId, restoreMobileAccountsAfterRebuild } from "./mobileSettingsSync";
import { recoverProfileImportIfNeeded } from "./profileImportJournal";
import { clearCloudAccounts } from "./cloudAccountsStore";
import { createSaveCoordinator, createSaveFailureTeller, saveFailureReason, writeEditorSave, type SaveCoordinator } from "@plainva/ui";
import { removeDataFolder } from "../platform/dataFiles";
import { createAnnouncer, createIndexTurns, createPathReindexer } from "./pathReindex";
import { writeDraft, clearDraft, flushDraftsBeforeClosing, forgetDraftMemory, relocateDrafts } from "./draftJournal";
import { loadCloudAccounts } from "./cloudAccountsStore";
import { listMailAccounts } from "@plainva/ui/mail";
import {
  collectVaultSecretKeys,
  forgetVaultFiles,
  forgetVaultMemories,
  forgetVaultSecrets,
  forgetVaultStoreKeys,
} from "./vaultForget";
import { getMobileSettings, getVaultSettings, reloadMobileSettingsForActiveVault } from "./mobileSettings";
import { vaultDefaults } from "./mobileSettingsScope";
import { configuredDailyNoteType, configuredNoteType } from "./newNote";
import { buildNewNoteFromTemplate, buildNewNoteFromTemplateText, applyTemplateInteractive } from "./templateInteractive";
import {
  buildNewNoteContent,
  ensureDailyNote as ensureSharedDailyNote,
  type EnsuredDailyNote,
  conflictCopyPath,
  importObsidianBookmarks,
  toggleBookmarkOnDisk,
  removeBookmarksOnDisk,
  renameBookmarksOnDisk,
  moveBookmarkOnDisk,
  type BookmarkEntry,
  readRecentsOnDisk,
  pushRecentOnDisk,
  forgetRecentOnDisk,
  renameFileWithLinkUpdates,
  parkTemplateCaret,
  sweepPinboardRefs,
  carryTemplateAssignments,
  toast,
  isImagePath,
  wikiTargetToPath,
  getPlatformServices,
  noteLargeFileTrimmed,
  notifyFileOps,
  scaffoldVaultTemplate,
  createIndexNotices,
  indexUnavailableText,
  indexDatabaseFailureKind,
  indexDatabaseFailureMessage,
  indexDatabaseRebuildOffered,
  type IndexDatabaseFailureKind,
  type VaultTemplateDefinition,
} from "@plainva/ui";
import { finishMobileSetAside, mobileIndexDatabaseWasRebuilt, removeSetAsideMobileIndexDatabases, setAsideMobileIndexDatabase } from "./indexDatabaseRebuild";
import { Capacitor } from "@capacitor/core";
import i18n from "@plainva/ui/i18n";
import { writeNewVault } from "@plainva/ui";
import { rememberLastOpen, errorText, landedAtDestination, MoveBlockedError, moveItemName, deleteWithNet, type DeletionNetAsk } from "@plainva/ui";
import { applyTextShape, DEFAULT_TEXT_SHAPE, keepTextBeside, openEditorText, type KeptText, type TextFileShape } from "@plainva/ui";
import { noteConflict } from "./conflictState";
import { mobileChainPorts } from "./mobileChainPorts";
import { awaitWholeIndex, beginIndexBuild, endIndexBuild, isIndexBuilding, reportIndexBuild } from "./indexBuild";
import { afterFirstPaint } from "./bootStagger";
import { retiredBoot } from "./bootRetirement";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * Mobile vault bootstrap (M2/M3): a real sandbox vault behind the SAME
 * adapter chain as the desktop — raw → backup snapshots → sync queue →
 * conflict-aware three-way merge — plus the shared indexer/query service on
 * SQLite. The SQLite plugin has no plain-web backing store, so in the
 * browser the app runs chainless with search and sync disabled; natively
 * the full stack is live.
 */

export interface MobileVault {
  /** Registry id of this vault ("local" or a connection id). */
  vaultId: string;
  /** True when this boot created the vault (first run) — gates the template offer. */
  freshlySeeded: boolean;
  /** Single-use creation opportunity, consumed before showing the chooser. */
  claimTemplateCreation(): boolean;
  /**
   * The sandbox folder of a container vault, relative to the app's data
   * folder; null for a picked folder. What a failed template writes there is
   * taken back by its path (third review of O8).
   */
  containerRoot: string | null;
  /**
   * The storage below the chain (listing, binary reads): the sandbox one, or
   * the external-folder one. Typed to READ only (stability plan R2): seven
   * writers once took it for `files` and wrote past the version, the conflict
   * check and the sync queue (finding 2026-10-09). A write goes through `files`.
   */
  adapter: MobileStorageReader;
  /** The picked folder this vault lives in, or null for a container vault (P4). */
  external: ExternalFolderRef | null;
  /** App-facing adapter: the top of the vault's chain (`buildVaultChain`) — every write of the app. */
  files: IVaultAdapter;
  /** The versions layer's own controls: take a version of a file as it is, how long versions are kept. */
  backup: VaultVersionsControl;
  /**
   * The lowest link of the chain, writable: the version history over the raw
   * storage, so even here a deletion happens only with a net (D1). Below the
   * conflict check and the queue — for the sync, the encrypted workspace and the
   * app's own sideband files only, each place listed with its reason in
   * `rawVaultAdapter.test.ts`. Never for a file the user sees.
   */
  belowChain: BackupVaultAdapter;
  syncQueue: SyncQueue | null;
  syncRepo: SyncStateRepository | null;
  /**
   * What the sync worker removes itself is not the user's deletion (finding
   * 2026-09-20, desktop twin in VaultContext): the worker marks a path before
   * it mirrors a remote deletion, and the indexer's delete callback asks once
   * and then queues nothing.
   */
  ownDeletions: OwnDeletionRegister;
  /** Calls this vault's runtime off (`createVaultCallOff`): a close that gave up waiting, before the next runtime starts. */
  callOff(): void;
  /** Calls the runtime off and resolves once none of its calls is open any more. */
  ended(): Promise<void>;
  /**
   * One last attempt for every entry still owed to the sync queue, while the
   * runtime may write (`QueueingVaultAdapter.flush`, bounded): a close that
   * calls the runtime off gives them this first, or they would meet a fenced
   * database. `dispose` makes the same attempt before it closes the database.
   */
  flushOwed(): Promise<void>;
  /**
   * Counts a request of this runtime's sync that the app gave up waiting for
   * while the native call still runs at the provider (`webdavFetchCountedIn`):
   * the runtime has not ended until it has.
   */
  countRequest?(call: Promise<unknown>): void;
  /** False once called off: a step that writes past the fenced storage (settings, keychain) applies nothing more. */
  allowsWrites?(): boolean;
  workspaceRuntime: PersonalWorkspaceRuntime | null;
  workspaceState: SqlWorkspaceStateStore | null;
  /**
   * The encrypted workspace's permission link of the chain, or null: what the
   * start-up reconcile asks before it queues a change made while the app was
   * closed (release 0.9.0 A3), the desktop's `permissionedWorkspaceAdapter`.
   */
  workspacePermissions: PermissionedVaultAdapter | null;
  /** Raw index DB (also carries the pim_* tables) — the calendar/PIM runtime. */
  db: IDatabaseAdapter | null;
  indexer: VaultIndexer | null;
  queryService: VaultQueryService | null;
  searchAvailable: boolean;
  /**
   * The vault syncs and runs without its index database (stability plan R5):
   * writing and creating notes work, deleting, renaming and moving are
   * refused by the chain (`StructureRefusingVaultAdapter`) — the sync queue
   * lives in that database and could not carry them. The screens say so up
   * front. False for a vault with no remote (a local vault, a picked folder):
   * nothing there needs the queue.
   */
  indexClosed: boolean;
  /**
   * Why this vault's index database did not open (`indexDatabaseFailureKind`),
   * on a device — and whether the strip offers to build it anew
   * (`indexDatabaseRebuildOffered`). Null where it opened.
   */
  indexDatabaseFailure: { kind: IndexDatabaseFailureKind; workspace: boolean; message: string } | null;
  /** Whether this vault is an encrypted workspace: then the index database is never built anew (`indexDatabaseRebuildOffered`). */
  isEncryptedWorkspace: boolean;
  /** Lets locally created files enqueue for push (called once sync starts). */
  enableSyncEnqueue(): void;
  /** Ends the initial-index enqueue deferral (3c) after the first pull. */
  markFirstSyncComplete(): void;
  /**
   * Queues what the index decided and committed while the queue never heard
   * of it — the app ended between the two (stability plan R22): deletions,
   * and in an encrypted workspace also changes. Run at the first cycle of the
   * vault's sync (desktop twin: `sweepOwedToRemote` in VaultContext).
   */
  sweepOwedToRemote(kind: "plain" | "workspace"): void;
  /**
   * Whether the full index pass has finished. The task reconciler gates note
   * CREATION on this: a vault whose notes are still being indexed would look
   * like it is missing them, and an anchored note that has not been seen yet
   * gets imported a second time — the duplicate 0.6.7 exists to prevent.
   */
  indexSettled(): boolean;
  /**
   * Resolves once the index holds the whole vault as far as a scan could read
   * it — at once for a vault whose index was there before it opened, after the
   * first scan for a new folder vault (issue 143). Never rejects.
   */
  whenIndexWhole(): Promise<void>;
  /**
   * The index follows these paths — written, moved here or removed, by the
   * app, a restore or a pull, and whatever kind of file they are. The ONE
   * door for it on the phone, which has no watcher to pass by later
   * (pathReindex.ts). Never rejects.
   */
  reindexPaths(paths: string[]): Promise<void>;
  /** Closes the per-vault database (used when switching vaults). */
  dispose(): Promise<void>;
}

/** One rule with the desktop and the sweep (review F3). */
const isInternal = (path: string) => !queuesForTheRemote(path);

/**
 * The vault's index database.
 *
 * Natively this is always the Capacitor SQLite plugin. On a plain web server
 * that plugin has no backing store, so the app used to run WITHOUT an index —
 * no search, no `.base` rows, no graph. That is precisely why the screenshot
 * baseline kept photographing empty states and calling them covered (rework
 * N0.1). When — and only when — the screenshot runner has installed its bridge
 * to a real `node:sqlite`, the index runs against that instead, so the
 * pictures show the surfaces they are supposed to prove.
 */
function createIndexDatabase(dbName: string): IDatabaseAdapter {
  return isFixtureSqliteAvailable() ? new FixtureSqliteAdapter(dbName) : new CapacitorSqliteAdapter(dbName);
}

/** Sent after a saved note was indexed again (search by meaning listens). */
export const NOTE_INDEXED_EVENT = "m-note-indexed";

/**
 * Removes the container a connect run prepared and the person then turned
 * down, before it ever became a vault. Never a listed or the active vault.
 */
export async function discardPreparedContainer(vaultId: string, sourceVaultId?: string): Promise<void> {
  if (vaultId === LOCAL_VAULT_ID || (await getActiveVaultEntry()).id === vaultId || (await getVaultEntry(vaultId).catch(() => null))) return;
  // The calendar rows a partial copy wrote name the slots to forget; they live in the prepared index.
  const prepared = await openPreparedVaultDatabase(vaultId)
    .then(async (db) => {
      try { return (await new PimCacheRepository(db).listAccounts()).map((row) => row.id); } finally { await db.close().catch(() => {}); }
    })
    .catch(() => [] as string[]);
  // A copy that broke off may have written a slot before the record naming it
  // (third review 2026-10-28): the copy takes its ids from the vault it came
  // from, so those name every slot it can have written.
  //
  // The vault the run started in need not be the one open now (Sammelplan
  // § 3.160 Nr. 2): the person may have switched before the copy was turned
  // down. Its index is read where it lies then - the open one, or its own
  // database opened for this (`openPreparedVaultDatabase`); only reading the
  // open one left the slots of such a copy behind.
  const current = sourceVaultId && bootPromise ? await bootPromise.catch(() => null) : null;
  const sourcePim = !sourceVaultId
    ? []
    : current && current.vaultId === sourceVaultId
      ? current.db
        ? await new PimCacheRepository(current.db).listAccounts().then((rows) => rows.map((row) => row.id)).catch(() => [] as string[])
        : []
      : await openPreparedVaultDatabase(sourceVaultId)
          .then(async (db) => {
            try { return (await new PimCacheRepository(db).listAccounts()).map((row) => row.id); } finally { await db.close().catch(() => {}); }
          })
          .catch(() => [] as string[]);
  const also = sourceVaultId
    ? {
        cloud: await loadCloudAccounts(sourceVaultId).then((rows) => rows.map((r) => r.id)).catch(() => [] as string[]),
        mail: await listMailAccounts(sourceVaultId).then((rows) => rows.map((r) => r.id)).catch(() => [] as string[]),
      }
    : {};
  // Nobody watches a discarded destination: what stays of it is written into the diagnostics (forgetVaultData).
  await forgetVaultData(vaultId, [...new Set([...prepared, ...sourcePim])], [], { ...also, keepSyncState: true });
  // A destination never written has no container (fine); one that stays is written down.
  await removeDataFolder(`vaults/${vaultId}`).catch(reportingTo("vault:discard:container"));
}

/** Open an inactive connection's index while preparing its service bindings. */
export async function openPreparedVaultDatabase(vaultId: string): Promise<IDatabaseAdapter> {
  if ((await getActiveVaultEntry()).id === vaultId) throw new Error("transfer_destination_active");
  const db = createIndexDatabase(`plainva-${vaultId}`);
  try { await db.initialize(); await initializeSchema(db); return watchFullTextDamage(db, reportingTo("index:full-text-damaged")); }
  catch (error) { await db.close().catch(() => {}); throw error; }
}

/**
 * Says out loud when a version snapshot could not be written.
 *
 * It used to be a console line, which on a phone is nobody (finding
 * 2026-08-19): the file is saved either way, but the safety net silently is
 * not there — exactly the state a person has to know about. Throttled like the
 * desktop's, so a full disk cannot turn every keystroke into a toast.
 */
const SNAPSHOT_ERROR_TOAST_INTERVAL_MS = 60_000;
let lastSnapshotErrorToastAt = 0;
function reportSnapshotFailure(path: string): void {
  const now = Date.now();
  if (now - lastSnapshotErrorToastAt < SNAPSHOT_ERROR_TOAST_INTERVAL_MS) return;
  lastSnapshotErrorToastAt = now;
  console.warn("[mobile] backup snapshot failed", path);
  toast.warning(i18n.t("backup.snapshotFailed", { path }));
}

let bootPromise: Promise<MobileVault> | null = null;
/** Whether the boot behind `bootPromise` has an answer yet. */
let bootSettled = false;
/** Stops the scan of the boot that is running — a switch away does not wait it out. */
let bootAbort: AbortController | null = null;
/** The vault the running start opens, once known: a retired start is parked under it (`retireBoot`). */
let bootEntry: VaultEntry | null = null;
/** The registry's answer for the running start — which vault it opens — before the start itself answers. */
let bootEntryAnswer: Promise<VaultEntry | null> = Promise.resolve(null);
/**
 * Where the runtime on screen stands — one state, set where it changes, never
 * read off something else (review B2, round 6):
 *
 * - `none`: nothing is on screen — between a transition's end and the next
 *   start, and after a start that failed (`clearScreen`, the start's failure);
 * - `opening`: a start runs (`getMobileVault` begins one);
 * - `open`: that start answered, and nothing has begun to leave it since;
 * - `leaving`: a transition has begun to leave it — set by the transition as
 *   the first thing at its turn, before it waits for anything (`leaveScreen`),
 *   and set back to `open` only where the transition fails and the runtime
 *   stays (`stay`). A start a transition left never becomes `open`.
 *
 * Only an `open` runtime is on screen for a step and for the sync's start.
 */
type ScreenState = "none" | "opening" | "open" | "leaving";
let screen: { state: ScreenState; of: Promise<MobileVault> | null; runtime: MobileVault | null } = { state: "none", of: null, runtime: null };

/**
 * The vault runtime on screen now — the one the current start opened, while
 * it is `open` — or null. Read without waiting: a step compares its own
 * runtime with it after every wait, and the sync builds no worker for any
 * other (`syncService.startSyncDecided`).
 */
export function runtimeOnScreen(): MobileVault | null {
  return screen.state === "open" ? screen.runtime : null;
}

/** A transition begins to leave the runtime on screen (`leaving`), at its turn (`screenTransition`). */
function leaveScreen(): void {
  screen = { ...screen, state: "leaving" };
}

/**
 * The runtime a transition left stays on screen: `open` again, for the start
 * that opened it — only from `leaving`, and only for a runtime that was open
 * when the transition left it (`screenTransition` asks that).
 */
function backOnScreen(runtime: MobileVault): void {
  if (screen.state !== "leaving") return;
  screen = { state: "open", of: bootPromise, runtime };
}

/** A transition's end: nothing is on screen until the next start begins. */
function clearScreen(): void {
  bootPromise = null;
  screen = { state: "none", of: null, runtime: null };
}
/**
 * The saver's context for a vault without its runtime at hand: the saver keys
 * its entries by the vault alone (`noteSaver`, `contextKey`), so this names
 * every save of the vault — of any runtime of it — and no other.
 */
function savesOf(vaultId: string): MobileVault {
  return { vaultId } as MobileVault;
}

/** The vault the last switch left: where "back" on the boot surface leads (issue 143). */
let previousVaultId: string | null = null;

export function getMobileVault(): Promise<MobileVault> {
  if (!bootPromise) {
    const abort = new AbortController();
    const settle = () => { if (bootAbort === abort) bootSettled = true; };
    bootAbort = abort;
    bootSettled = false;
    bootEntry = null;
    const asked = getActiveVaultEntry();
    bootEntryAnswer = asked.then((entry) => entry, () => null);
    const starting: Promise<MobileVault> = asked.then((entry) => {
      if (bootAbort === abort) bootEntry = entry;
      if (abort.signal.aborted) throw retiredStart();
      return boot(entry, abort.signal);
    });
    bootPromise = starting;
    screen = { state: "opening", of: starting, runtime: null };
    // Open once it answers — unless a transition began to leave it meanwhile: a start left never comes on screen.
    starting.then(
      (vault) => { if (screen.of === starting && screen.state === "opening") screen = { state: "open", of: starting, runtime: vault }; },
      () => { if (screen.of === starting && screen.state === "opening") screen = { state: "none", of: starting, runtime: null }; },
    );
    bootPromise.then(settle, settle);
  }
  return bootPromise;
}

/**
 * How long a switch waits for a boot that has not answered, once its scan was
 * told to stop. What can still be open then is a call into the folder, and
 * that has a deadline of its own (`folderAnswerDeadline.ts`) — but the person
 * who pressed "back" should not wait for it.
 */
const ABANDON_BOOT_AFTER_MS = 2_000;

/**
 * The vault of the boot that is running, or null — and the boot is over when
 * this returns. A boot that is still running is told to stop its scan and
 * given a moment; whatever it brings then is closed, in time or late
 * (`bootRetirement.ts`): its index was called off, and a vault left open with
 * it would sync and take edits without one. Waiting for it here was a switch
 * that hung as long as the boot did.
 */
function retireBoot(): Promise<MobileVault | null> {
  const pending = bootPromise;
  if (!pending) return Promise.resolve(null);
  const entry = bootEntry;
  return retiredBoot(pending, bootSettled, () => bootAbort?.abort(), ABANDON_BOOT_AFTER_MS, (left) => {
    // A start that still opens after it was retired is a runtime at its vault all the same: closed once it
    // answers, and the next start of the vault waits for its end (`closingVaults`).
    if (!entry) return;
    const ended = left.then((vault) => vault.ended(), () => undefined).catch(reportingTo("vault:runtime-ended"));
    for (const key of closingKeys(entry.id, entry.external)) {
      closingVaults.set(key, ended);
      void ended.finally(() => {
        if (closingVaults.get(key) === ended) closingVaults.delete(key);
      });
    }
  });
}

/** What a retired start answers: it opened nothing (`retireBoot`). */
function retiredStart(): Error {
  return Object.assign(new Error("the start of this vault was retired before it opened"), { name: "AbortError" });
}

/**
 * Where "back" on the boot surface leads: the vault the last switch left, if
 * it is still registered. Null after a cold start — then the surface offers
 * the other registered vaults.
 */
export async function previousMobileVault(): Promise<VaultEntry | null> {
  if (!previousVaultId) return null;
  const entry = await getVaultEntry(previousVaultId);
  const active = await getActiveVaultEntry();
  return entry && entry.id !== active.id ? entry : null;
}

/**
 * Every transition that leaves or replaces the runtime on screen — a switch,
 * a step's renew after its sync gave up, a reload, an index rebuild — runs
 * here, one after the other (review B2, round 5). Each one checks at its turn
 * the start it was called for (`bootPromise` then, or the step's runtime)
 * and does nothing where that is no longer on screen; two of them never
 * close or open the screen's runtime across each other, so there are never
 * two runtimes at one vault and never one opened that nobody closes.
 *
 * A transition ends when the next start has begun (`bootPromise = null`, the
 * event), not when it has opened: the person who switches again does not wait
 * for a boot, which the next switch retires (`retireBoot`). And a transition
 * never waits on the sync's start chain (`syncService.inStartChain`): a step
 * inside that chain may wait here for its renew, and the two would wait on
 * each other. A guard test keeps `bootPromise = null` and `retireBoot(`
 * inside this queue.
 */
let screenTransitions: Promise<void> = Promise.resolve();
function inScreenTransitions<T>(run: () => Promise<T>): Promise<T> {
  const mine = screenTransitions.then(run);
  screenTransitions = mine.then(() => undefined, () => undefined);
  return mine;
}

/** Resolves once every transition queued so far has run (a step judges its failure only then: `withRuntimeStep`). */
export function transitionsSettled(): Promise<void> {
  return inScreenTransitions(async () => {});
}

/**
 * What a transition does to the runtime on screen, in its turn
 * (`screenTransition`): every way into `leaving` and out of it goes through
 * these, so that no way out is left to each transition's own care.
 */
interface ScreenTurn {
  /** Leaves the runtime on screen — synchronously, before anything waits — and retires its boot; answers the runtime that was open, or null. */
  leave(): Promise<MobileVault | null>;
  /** The close's wait for that runtime (`settleBeforeClosing`); what it takes of the sync is the turn's from then on. */
  settle(): Promise<SettledClose>;
  /** The runtime stays: open on screen again, its sync started anew once what was taken of it has drained. */
  stay(): Promise<void>;
  /** The runtime is left for good (`leaveVault`), with the close's wait as it ended (by default the turn's own). */
  leaveVault(settled?: Pick<SettledClose, "drain" | "gaveUp" | "place" | "vault">): Promise<void>;
  /** Nothing is on screen until the next start (`clearScreen`); the transition sends the event itself. */
  clear(): void;
  /**
   * The runtime may not stay, whatever else holds: the registry or the settings name another vault now (a switch
   * that could not go back). A throw after this leaves it for good, and what the registry names opens.
   */
  abandon(): void;
}

/**
 * One transition of the runtime on screen, in its turn of the queue
 * (`inScreenTransitions`) — the one frame every transition goes through, so
 * that every way out of `leaving` is one of the table's cells
 * (`docs/engineering/Screen_Runtime_Transitions.md`), by its form and not by
 * the care of four places (review B2, round 7, S1). Whatever `run` throws
 * after it left the runtime (`turn.leave`), the frame ends the turn before
 * it passes the failure on:
 *
 * - the runtime that was open is whole — not called off, not left: it stays,
 *   `open` again, and its sync starts anew once what the close took of it has
 *   drained (where something holds the vault's sync, the holder starts it);
 * - it was called off or left, or what came back was not open when the turn
 *   left it: it is left for good, and the vault on screen opens anew;
 * - nothing was open (a start the turn retired): the vault opens anew.
 *
 * A runtime stays only where it was `open` when the turn left it (`stay`
 * asks that too): one whose start answered while it was being left is never
 * put on screen.
 */
function screenTransition<T>(run: (turn: ScreenTurn) => Promise<T>): Promise<T> {
  return inScreenTransitions(async () => {
    let left = false;
    let wasOpen: MobileVault | null = null;
    let current: MobileVault | null = null;
    const taken: { sync?: DetachedSync } = {};
    let settled: SettledClose | null = null;
    let gone = false;
    let over = false;
    let abandoned = false;
    const leaveForGood = async () => {
      if (current && !gone) {
        gone = true;
        await leaveVault(current, settled ?? { drain: Promise.resolve(), gaveUp: false });
      }
      over = true;
      clearScreen();
      window.dispatchEvent(new CustomEvent("m-vault-switched", { detail: { id: current?.vaultId } }));
    };
    const turn: ScreenTurn = {
      leave: async () => {
        wasOpen = runtimeOnScreen();
        left = true;
        leaveScreen();
        current = await retireBoot();
        return current;
      },
      settle: async () => (settled = await settleBeforeClosing(current, taken)),
      stay: async () => {
        if (!current || current !== wasOpen || gone || abandoned || settled?.calledOff) return leaveForGood();
        over = true;
        backOnScreen(current);
        resumeOnScreen(current, taken.sync);
      },
      leaveVault: async (closed) => {
        if (!current || gone) return;
        gone = true;
        await leaveVault(current, closed ?? settled ?? { drain: Promise.resolve(), gaveUp: false });
      },
      clear: () => {
        over = true;
        clearScreen();
      },
      abandon: () => {
        abandoned = true;
      },
    };
    try {
      return await run(turn);
    } catch (error) {
      if (left && !over) await turn.stay();
      throw error;
    }
  });
}

/** The switch under way, by the vault it goes to. */
let switching: { id: string; done: Promise<void> } | null = null;

/**
 * Activates another registry vault: stops the sync worker, closes the
 * current per-vault database and reboots. Screens listen for the event and
 * reset their stacks.
 *
 * One switch at a time (finding 2026-10-22, § 3.139 Nr. 5). Two flows that
 * end in the same vault — a sign-in coming back to it, a connect run
 * activating it — each switched for itself: the second stopped the boot the
 * first had just begun (`bootPromise = null`, its vault never closed) and
 * dropped the stacks a second time, with whatever the first flow had put on
 * top after it. A switch to the vault already being switched to is now that
 * same switch; a switch to another waits for it — as every transition of the
 * screen's runtime waits for the one before it (`inScreenTransitions`).
 */
export function switchVault(id: string): Promise<void> {
  if (switching?.id === id) return switching.done;
  const mine = { id, done: screenTransition((turn) => switchTo(id, turn)) };
  switching = mine;
  const over = () => {
    if (switching === mine) switching = null;
  };
  mine.done.then(over, over);
  return mine.done;
}

/**
 * The runtimes of vaults that were left and are still ending, by vault:
 * the same vault opens again only once its previous runtime has ended
 * (`waitForClosingVault`, text 7). Never two runtimes at one vault.
 */
const closingVaults = new Map<string, Promise<void>>();

/**
 * Where a vault's runtime is, as `closingVaults` keys it: the vault itself,
 * and a folder picked on the device — two entries can be made for one folder,
 * and their runtimes would be two at one place. (A sync folder shared by two
 * entries is the sync's to wait for: `parkClosingSyncPlace`.)
 */
function closingKeys(vaultId: string, external: { handle: string } | null | undefined): string[] {
  return external?.handle ? [`vault:${vaultId}`, `folder:${external.handle}`] : [`vault:${vaultId}`];
}

/** The end of every runtime still closing at the place of this vault (`closingKeys`). */
function closingAt(vaultId: string, external: { handle: string } | null | undefined): Promise<void> {
  return Promise.all(closingKeys(vaultId, external).map((key) => closingVaults.get(key)?.catch(() => undefined))).then(() => undefined);
}

/**
 * What a close, a switch or a reload waits for before the vault goes, in this
 * order and within one deadline for the whole close (texts 1, 2, 4, 5): what
 * the draft journal buffers goes to disk (bounded), the pending saves land,
 * then the sync step finishes. Given up in the sync step, the runtime is
 * called off at once; given up on a save, the save finishes in the background
 * — a local write is never overtaken. A save that fails is passed on, as
 * before, and nothing is called off then. The caller that then leaves the
 * vault parks its end (`leaveVault`).
 */
async function settleBeforeClosing(current: MobileVault | null, taken: { sync?: DetachedSync } = {}): Promise<SettledClose> {
  // The sync is taken off this vault at once, before anything here awaits (`detachSync`): a save that hangs past
  // the deadline keeps nothing behind that would hold the next vault's sync, and the drain below reaches only this
  // vault's workers. The turn keeps what was taken (`taken`): a close that fails after this starts it again only
  // once it has drained (`resumeOnScreen`).
  const detached = drainedOnce(detachSync());
  taken.sync = detached;
  const vault = current ? vaultEntryName((await getVaultEntry(current.vaultId).catch(() => null))?.name) : "";
  let step = { kind: "saving", names: [] } as CloseWaitStep;
  const drain = (async () => {
    if (current) await flushDraftsBeforeClosing(current).catch(reportingTo("drafts:flush-before-closing"));
    step = { kind: "saving", names: [] };
    // The saves of this vault, and of no other (review B2, round 7, S4): a save pending for another vault never
    // holds this close up. Without a runtime there is nothing of this vault's to save — what an earlier one of it
    // left lands before it ends, and the vault opens again only after that (`leaveVault`).
    if (current) await noteSaver.flushAll(current);
    // Only what really runs is named: without a sync there is no sync step to wait for (texts 2 and 5).
    step = detached.running ? { kind: "sync", vault } : { kind: "index" };
    await detached.drain();
  })();
  const now = (): CloseWaitStep => (step.kind === "saving" ? { kind: "saving", names: (current ? noteSaver.pendingPaths(current) : []).map(closeWaitNoteName) } : step);
  const outcome = await waitWithDeadline(drain, now);
  const gaveUp = outcome === "gave-up";
  const calledOff = gaveUp && step.kind !== "saving" && !!current;
  if (calledOff) {
    // What is owed to the sync queue gets its last attempt first (bounded), then nothing of the runtime writes any
    // more: called off at once, the attempt would meet a fenced database and the entry would be gone. The person
    // does not wait for it.
    const left = current!;
    void left.flushOwed().catch(reportingTo("sync:owed-before-call-off")).finally(() => left.callOff());
  }
  return { drain, gaveUp, calledOff, place: detached.place, vault };
}

/** The sync a close took, drained once however often its drain is asked for (the close, then a resume after it). */
function drainedOnce(sync: DetachedSync): DetachedSync {
  let drained: Promise<void> | null = null;
  return { ...sync, drain: () => (drained ??= sync.drain()) };
}

/** How a close's wait ended (`settleBeforeClosing`). */
interface SettledClose {
  drain: Promise<void>;
  /** The deadline came first: the person goes on, and what was under way finishes in the background. */
  gaveUp: boolean;
  /** Given up in the sync step: the runtime is called off (after the owed entries' last attempt). */
  calledOff: boolean;
  /** The folder its sync used: the runtime's end is parked under it too (`parkClosingSyncPlace`). */
  place?: SyncStateBinding | null;
  /** The vault's name, for the notices. */
  vault?: string;
}

/**
 * The vault is left. It closes once the close's drain is through — never
 * under a save still running — the way a close always did: the index done,
 * what is owed to the sync queue tried a last time, the database closed
 * (`dispose`); and only then is its runtime called off and its end parked:
 * the same vault opens again once none of its calls is open any more
 * (`MobileVault.ended`). The healthy close waits for all of it, as before; a
 * close that gave up does not wait.
 */
async function leaveVault(current: MobileVault, settled: Pick<SettledClose, "drain" | "gaveUp" | "place" | "vault">): Promise<void> {
  // A reload that waited behind someone's input for this runtime held its sync (`offerReload`): the runtime is gone
  // now, and with it what the hold was for — the next runtime of the vault starts its sync after its boot.
  if (deferredReload?.runtime === current) {
    const deferred = deferredReload;
    deferredReload = null;
    deferred.release();
  }
  const disposed = settled.drain
    .catch(() => undefined)
    .then(() => current.dispose())
    .catch(reportingTo("vault:dispose"));
  const ended = (async () => {
    await disposed;
    await current.ended();
  })().catch(reportingTo("vault:runtime-ended"));
  // Never two runtimes at one place: the same vault, the same picked folder, the same sync folder.
  for (const key of closingKeys(current.vaultId, current.external)) {
    closingVaults.set(key, ended);
    void ended.finally(() => {
      if (closingVaults.get(key) === ended) closingVaults.delete(key);
    });
  }
  parkClosingSyncPlace(settled.place, settled.vault ?? "", ended);
  if (!settled.gaveUp) await disposed;
}

/**
 * A step that stopped the sync to work on the vault gave up waiting for it
 * (`stopSyncForStep`): the vault is left as a close that gave up in the sync
 * step leaves it — what the editors still save lands first, never
 * overtaken, what is owed to the sync queue gets its last attempt, then
 * nothing of the runtime writes any more — and opens anew. The screens follow
 * as on a reload; the step goes on with the new runtime, which opens once the
 * old one has ended (text 7).
 */
export async function renewAfterSyncGaveUp(left: { drain: Promise<void>; place: SyncStateBinding | null; runtime: MobileVault; vault: string; notRun: () => Error }): Promise<MobileVault> {
  const { starting } = await screenTransition(async (turn) => {
    // Only the step's own runtime is left and opened anew — the very instance the step began with, checked at the
    // renew's turn. One on screen now that is another vault's, or the same vault's opened again meanwhile, is never
    // closed for it; nor is anything opened then.
    if (runtimeOnScreen() !== left.runtime) throw left.notRun();
    await turn.leave();
    const current = left.runtime;
    const saved = (async () => {
      await flushDraftsBeforeClosing(current).catch(reportingTo("drafts:flush-before-closing"));
      await noteSaver.flushAll(current);
    })();
    void saved
      .catch(() => undefined)
      .then(() => current.flushOwed())
      .catch(reportingTo("sync:owed-before-call-off"))
      .finally(() => current.callOff());
    await turn.leaveVault({ drain: Promise.all([left.drain, saved.catch(() => undefined)]).then(() => undefined), gaveUp: true, place: left.place, vault: left.vault });
    turn.clear();
    window.dispatchEvent(new CustomEvent("m-vault-switched", { detail: { id: current.vaultId } }));
    // The turn ends with the start begun, not opened: a switch meanwhile retires it as any start.
    return { starting: getMobileVault() };
  });
  // The step goes on only with the very runtime its renew opened, and only while that is on screen: one a switch
  // retired meanwhile (closed when it answers), one that did not open, or one of another vault is no vault to go on with.
  const fresh = await starting.catch(() => null);
  if (!fresh || runtimeOnScreen() !== fresh || fresh.vaultId !== left.runtime.vaultId) throw left.notRun();
  return fresh;
}
async function switchTo(id: string, turn: ScreenTurn): Promise<void> {
  // Already opening this very vault: stopping its boot to start it again would only lose the scan so far.
  if (screen.state === "opening" && bootEntry?.id === id) return;
  // Left from here on, before anything waits: no step and no start of the sync takes this runtime any more.
  const current = await turn.leave();
  if (current?.vaultId === id) {
    await turn.stay();
    return;
  }
  let leaving: string | undefined;
  const previous = previousVaultId;
  try {
    // Asked for the same vault, this is "try again" on the boot surface: no vault to go back to from there.
    leaving = (await getActiveVaultEntry()).id;
    if (leaving !== id) previousVaultId = leaving;
    // Pending editor saves must land BEFORE the worker stops and the database
    // closes — and they land in the vault they were typed in (the coordinator
    // captured that instance per schedule call).
    // Drain, don't just flag-stop (P3.4/M4): a cycle still downloading or
    // writing must finish before dispose() closes the per-vault database —
    // within the deadline, after which the runtime is called off.
    await turn.settle();
    await setActiveVault(id);
    // Swap the per-vault settings slice (folders, backup retention) to the new
    // vault BEFORE the next boot reads the backup policy / screens re-read
    // getMobileSettings() on the event below (package A vault isolation).
    await reloadMobileSettingsForActiveVault();
  } catch (error) {
    // A switch that did not happen leaves the vault on screen as it was
    // (finding 2026-10-22, § 3.139 Nr. 7): it is the active one in the list
    // again — whoever asked "am I in the new vault?" read "yes". What becomes
    // of its runtime and its sync is the frame's (`screenTransition`): open
    // again and its sync started anew, or — after a call-off, which never
    // stays on screen — opened anew once that runtime has ended.
    previousVaultId = previous;
    if (leaving !== undefined && leaving !== id) {
      const now = await getActiveVaultEntry().catch(() => null);
      if (now?.id !== leaving) {
        // Where the way back fails too (the registry wrote the other vault, and cannot be set back), the runtime does
        // not stay: open on screen while the registry names the other vault is no cell of the table (review B2,
        // round 8, MG4). It is left for good, and what the registry names opens.
        // (The settings slice keeps the old store where it cannot be read: `reloadMobileSettingsForActiveVault`
        // catches its own failures, so only the registry decides.)
        const back = await setActiveVault(leaving).then(() => true, (e: unknown) => { console.error("[switch] the vault on screen could not be made active again", e); return false; });
        await reloadMobileSettingsForActiveVault().catch(() => {});
        if (!back) turn.abandon();
      }
    }
    throw error;
  }
  await turn.leaveVault();
  turn.clear();
  window.dispatchEvent(new CustomEvent("m-vault-switched", { detail: { id } }));
}

/**
 * The sync of a runtime that stays on screen after a transition left it
 * (`ScreenTurn.stay`): started again through the one start (so a pause, files
 * off and a step's hold are still asked), once what the close had taken of it
 * has drained — never a second worker beside one still finishing its cycle.
 *
 * Inside a transition (`inScreenTransitions`): the start is begun, not waited
 * for — it runs in the sync's start chain, where a step may wait for the very
 * transition this is.
 */
function resumeOnScreen(current: MobileVault, taken?: DetachedSync): void {
  const drained = taken?.running ? taken.drain().catch(() => undefined) : Promise.resolve();
  void drained.then(() => startSyncIfConfigured(current)).catch((e: unknown) => console.error("[switch] sync restart failed", e));
}

/**
 * The strip's "Rebuild index" for the open vault whose index database is
 * damaged (`MobileVault.indexDatabaseFailure`): the database is set aside, an
 * empty one takes its place (`indexDatabaseRebuild.ts`), and the vault opens
 * again with its index built anew — over the cold index, as on a device that
 * never saw it. Asked first by the caller.
 */
export async function rebuildActiveIndexDatabase(): Promise<boolean> {
  // The start this rebuild is for: the reload checks it at its turn (`inScreenTransitions`).
  const of = bootPromise;
  const current = of ? await of.catch(() => null) : null;
  if (!current) return false;
  const failure = current.indexDatabaseFailure;
  if (failure) {
    const entry = await getActiveVaultEntry();
    if (entry.id !== current.vaultId || !indexDatabaseRebuildOffered(failure.kind, failure.workspace)) return false;
    // Nothing holds a database that did not open; it is set aside at the reload's turn, never for a vault left meanwhile.
    const name = entry.id === LOCAL_VAULT_ID ? "plainva-index" : `plainva-${entry.id}`;
    return reloadActiveMobileVault(undefined, { of, beforeReopen: () => setAsideMobileIndexDatabase(name).then(() => undefined) });
  }
  // The search's "Rebuild index": the open vault whose full-text index could not be made anew at its open.
  if (!current.db || (await readFullTextDamage(current.db)).state !== "rebuild-failed") return false;
  return rebuildOpenIndexDatabaseOf(of);
}

/**
 * The open vault's index database set aside and built anew, the strip's way
 * (`setAsideMobileIndexDatabase`) — for the search, where the open could not
 * make the full-text index anew, and for "Rebuild index" in Maintenance where
 * it fails at the database itself. The vault is closed the ordinary way first
 * — unsaved input asked about, the notes saved, the running cycle drained,
 * the database closed — and the file set aside only then. Never in an
 * encrypted workspace. Asked first by the caller.
 */
export function rebuildOpenMobileIndexDatabase(): Promise<boolean> {
  return rebuildOpenIndexDatabaseOf(bootPromise);
}

/** `rebuildOpenMobileIndexDatabase` for the start `of` — the one its caller was for. */
async function rebuildOpenIndexDatabaseOf(of: Promise<MobileVault> | null): Promise<boolean> {
  const current = of ? await of.catch(() => null) : null;
  if (!current?.db || current.isEncryptedWorkspace) return false;
  const entry = await getActiveVaultEntry();
  if (entry.id !== current.vaultId) return false;
  const name = entry.id === LOCAL_VAULT_ID ? "plainva-index" : `plainva-${entry.id}`;
  return reloadActiveMobileVault(undefined, { of, beforeReopen: () => setAsideMobileIndexDatabase(name).then(() => undefined) });
}

/** A reload waiting behind someone else's input (`screenStep.ts`). */
const RELOAD_STEP = "vault-reload";

/**
 * The reload that waits behind someone else's input, by the runtime it is to
 * replace, with the hold it keeps on that vault's sync (`syncHolds.ts`) until
 * the runtime is left — by the reload when its turn comes, or by any other
 * transition that leaves it (`leaveVault`).
 */
let deferredReload: { runtime: MobileVault; release: () => void } | null = null;

/**
 * Opens the vault on screen again: after its workspace was unlocked, paired,
 * recovered or lifted, its folder was picked anew, or its index rebuilt.
 * True: reloaded now. False: it waits, or it was not for the runtime on
 * screen at its turn — see below.
 *
 * Such a step begins at the screen on top and reloads after a key
 * derivation or the network (finding 2026-10-22, § 3.139 Nr. 2). The reload
 * drops every stack, so a message begun meanwhile somewhere else went with
 * it. While a surface that is not the step's own (`own`) holds unsaved input,
 * the reload waits behind a notice and runs once that input is sent, saved
 * or discarded — or when the person takes the notice's button, which asks
 * first. The vault keeps working in the meantime. Its sync does not start
 * again before the reload: a step that stopped it (lifting the encryption,
 * resuming a setup) did so because the vault's state changes under it, and
 * only the reloaded vault starts it in the new state — the waiting reload
 * holds it (`deferredReload`), one that still runs keeps running.
 *
 * Which runtime it reloads is decided at its turn, from what its caller had
 * (review B2, round 7, S3): `runtime` — that very instance, the step's own;
 * `vaultId` — a runtime of that vault; otherwise the start on screen as it
 * is called (`of`). A runtime switched away from or opened anew meanwhile is
 * never reloaded for it.
 */
export function reloadActiveMobileVault(own?: string | readonly string[], opts: ReloadOptions = {}): Promise<boolean> {
  // The start this reload is for, as it is called: at its turn, a vault switched away from or opened anew meanwhile
  // is not reloaded for it (`inScreenTransitions`) — it is no longer the vault the reload was asked for.
  const of = opts.of !== undefined ? opts.of : bootPromise;
  return screenTransition(async (turn) => {
    if (!(opts.runtime ? runtimeOnScreen() === opts.runtime : opts.vaultId ? runtimeOnScreen()?.vaultId === opts.vaultId : bootPromise === of)) return false;
    // Put off behind someone else's input, decided before anything waits: the vault is not left for it.
    if (foreignInputArmed(own)) {
      offerReload(own, { ...opts, of }, runtimeOnScreen());
      return false;
    }
    const current = await turn.leave();
    const vaultId = (await getActiveVaultEntry()).id;
    const settled = await turn.settle();
    // The drain can take a transfer's length: input begun in it is at stake too —
    // unless the runtime was called off: then there is only forwards. The vault stays on screen, open again (a step
    // pressed in the meantime was told it did not run: the vault "was being reloaded"), its sync held by the reload
    // that waits (taken before the runtime stays, so its resume starts nothing).
    if (current && !settled.calledOff && foreignInputArmed(own)) {
      offerReload(own, { ...opts, of }, current);
      await turn.stay();
      return false;
    }
    await turn.leaveVault(settled);
    turn.clear();
    try {
      // Between the close and the next open, once the old runtime has ENDED: nothing of this vault holds its files
      // or its database now — also after a close that gave up and left them to finish in the background (text 7).
      if (opts.beforeReopen) {
        const entry = current ? await getVaultEntry(current.vaultId).catch(() => null) : null;
        await waitForClosingVault(closingAt(vaultId, current?.external), vaultEntryName(entry?.name));
        await opts.beforeReopen();
      }
    } finally {
      // Opened again in any case — with the database as it is where the step failed — so nobody is left without a vault.
      window.dispatchEvent(new CustomEvent("m-vault-switched", { detail: { id: current?.vaultId } }));
    }
    return true;
  });
}

/** What a reload does between closing the vault and opening it again (the search's "Rebuild index"), and what it is for. */
interface ReloadOptions {
  beforeReopen?: () => Promise<void>;
  /** The start the reload is for (its caller read it before its own waits); by default the one on screen as it is called. */
  of?: Promise<MobileVault> | null;
  /** The runtime the reload is for — a step's own (`withRuntimeStep`): reloaded only while that very one is on screen. */
  runtime?: MobileVault;
  /** The vault the reload is for: reloaded only while a runtime of it is on screen. */
  vaultId?: string;
}

function offerReload(own: string | readonly string[] | undefined, opts: ReloadOptions, runtime: MobileVault | null): void {
  // The runtime it is to replace keeps its sync held until it is left (`deferredReload`, released in `leaveVault`).
  if (runtime && deferredReload?.runtime !== runtime) {
    const before = deferredReload;
    deferredReload = { runtime, release: holdVaultSync(runtime.vaultId) };
    before?.release();
  }
  takeScreen(RELOAD_STEP, {
    // A vault switched away from meanwhile, or opened anew, is not reloaded for it: the reload is for its start
    // (`opts.of`) or its runtime, which it checks at its turn.
    // What is armed when it runs was given up: by "Discard" at the notice's
    // button (the question keeps the guards until their surfaces go, and the
    // reload is what takes them), or there is nothing left by then.
    run: async () => {
      const given = armedLeaveGuards().map((g) => g.id);
      const mine = own === undefined ? [] : typeof own === "string" ? [own] : own;
      await reloadActiveMobileVault([...mine, ...given], opts);
    },
    offer: i18n.t("mobile.vaultReloadOffer"),
    label: i18n.t("mobile.vaultReloadOfferAction"),
    own,
    whenFree: true,
  });
}

/**
 * Publication ids of a vault, from the vault's own index database.
 *
 * Takes the open connection when the vault is the active one, and otherwise
 * opens the closed database for the length of one query. A vault that never
 * had a workspace has no such table; that is a normal answer ("none"), not a
 * failure, so it must not cost the caller its other slots.
 */
async function readPublicationIds(vaultId: string, open: IDatabaseAdapter | null): Promise<string[]> {
  const read = async (db: IDatabaseAdapter) =>
    (await new SqlWorkspaceStateStore(db).listPublications()).map((r) => r.publicationId);
  if (open) return read(open).catch(() => [] as string[]);
  const db = createIndexDatabase(`plainva-${vaultId}`);
  try {
    await db.initialize();
    return await read(db);
  } catch {
    return [];
  } finally {
    await db.close().catch(() => {});
  }
}

/**
 * Everything of a vault id on this device except its registry entry and its
 * container: the per-service secrets, the index database, the sync state, the
 * account registry, drafts, journals, settings records. Shared by deleting a
 * vault and by discarding a destination a connect run prepared and the person
 * turned down - a retry after a partial copy had written copies of real
 * credentials under that id (second review 2026-10-28).
 */
async function forgetVaultData(id: string, pimIds: string[], publicationIds: string[], also: { cloud?: string[]; mail?: string[]; keepSyncState?: boolean } = {}): Promise<string[]> {
  // Each step goes on whatever the one before did; what did not go is named,
  // in the desktop's words for the same parts (its `forgetVaultData`), and
  // written into the diagnostics (stability plan R4).
  const errors: string[] = [];
  const attempt = async (what: string, step: () => Promise<unknown>) => {
    try {
      await step();
    } catch (error) {
      reportBackground(`vault:forget:${what}`, error);
      errors.push(what);
    }
  };
  // The per-service slots are named after account ids, so they have to be
  // collected while the registries that hold those ids still exist (finding
  // 2026-08-19): an account that is already gone cannot have its slot removed.
  const secretKeys = await collectVaultSecretKeys(id, {
    cloud: [...new Set([...await loadCloudAccounts(id).then((rows) => rows.map((r) => r.id)).catch(() => [] as string[]), ...(also.cloud ?? [])])],
    pim: pimIds,
    mail: [...new Set([...await listMailAccounts(id).then((rows) => rows.map((r) => r.id)).catch(() => [] as string[]), ...(also.mail ?? [])])],
    publications: publicationIds,
  }).catch(() => [] as string[]);

  await attempt("index-db", () => CapacitorSqliteAdapter.deleteDatabase(`plainva-${id}`));
  // And every copy the start set aside as damaged: it holds the notes' text too.
  await attempt("index-db-set-aside", () => removeSetAsideMobileIndexDatabases(`plainva-${id}`));
  // Drop the connection E2E pin + vault-scoped settings-sync state BEFORE the
  // provider secret is purged (the connection id is derived from it), so
  // re-connecting the same cloud folder never reanimates the fail-closed guard.
  // Not for a destination that never synced: its connection's state is keyed
  // by provider and folder, and may be another vault's (fourth review 2026-10-28).
  if (!also.keepSyncState) {
    await attempt("sync-state", () => getStoredProvider(id).then((provider) => clearMobileSyncState(id, provider)));
  }
  // The cloud-account registry is vault-scoped too; leaving it behind would
  // resurrect stale accounts if the same vault id were ever reused.
  await attempt("cloud-accounts", () => clearCloudAccounts(id));
  await attempt("credentials", () => purgeCredentials(id));
  // Everything the old delete left on the device: the per-service secrets, the
  // drafts, the repair/import journals, the settings record, the bar layout.
  await forgetVaultSecrets(secretKeys);
  await attempt("draft-journal", () => forgetVaultFiles(id));
  // AI conversations and the usage ledger live in app data per vault (plan
  // KI-Harness P1a); loaded late because the AI module imports this one.
  await attempt("ai-data", () => loadPart(() => import("./ai/mobileAi")).then((ai) => ai.forgetAiVaultData(id)));
  await attempt("settings", () => forgetVaultStoreKeys(id));
  forgetVaultMemories(id);
  return errors;
}

/**
 * Deletes a connection vault: device-local container, index database,
 * credential slot and registry entry. The cloud storage is never touched.
 */
/** Answers the parts of the vault's app data that could not be removed (empty when all went). */
export async function deleteVault(id: string): Promise<string[]> {
  if (id === LOCAL_VAULT_ID) throw new Error("the local vault cannot be deleted");
  // One deadline for the whole wait (texts 1, 3, 4 and 6), not one after the other: the pending saves, then a vault
  // still opening. A save given up on finishes in the background, and the removal waits for it below all the same —
  // the vault's runtime ends only after its saves (`leaveVault`). A vault still opening is left to the switch below,
  // which closes it once it answers (`retireBoot`).
  const booting = bootPromise;
  const name = booting ? vaultEntryName((await getVaultEntry(id).catch(() => null))?.name) : "";
  const got: { vault: MobileVault | null } = { vault: null };
  const waiting: { on: "saving" | "opening" } = { on: "saving" };
  const waited = (async () => {
    // The saves of this vault only: one pending for another never holds its removal up (S4).
    await noteSaver.flushAll(savesOf(id));
    if (!booting) return;
    waiting.on = "opening";
    await booting.then((v) => { got.vault = v; }, () => undefined);
  })();
  const outcome = await waitWithDeadline(waited, (): CloseWaitStep => (waiting.on === "saving"
    ? { kind: "saving", names: noteSaver.pendingPaths(savesOf(id)).map(closeWaitNoteName) }
    : { kind: "opening", vault: name }));
  if (outcome === "gave-up" && waiting.on === "opening") got.vault = null;
  const current = got.vault;
  // PIM rows live in the vault's own index database, which `switchVault` closes
  // — so they have to be read while it is still open. A vault that is not the
  // active one has a closed database anyway; its slots are then covered by the
  // registry ids alone, which is why this is best-effort rather than a hard
  // requirement (finding 2026-08-19).
  const pimIds =
    current?.vaultId === id && current.db
      ? await new PimCacheRepository(current.db)
          .listAccounts()
          .then((rows) => rows.map((r) => r.id))
          .catch(() => [] as string[])
      : [];
  // The publications' admin keys are named after ids that live ONLY in that
  // same database (finding 2026-08-30) — and unlike the PIM rows above there is
  // no registry that names them a second time, so "best effort" would mean an
  // orphaned publisher key nobody can find again (a keystore cannot be
  // enumerated). Hence the closed database of an inactive vault is opened for
  // the length of one query rather than skipped.
  const publicationIds = await readPublicationIds(id, current?.vaultId === id ? current?.db ?? null : null);
  const entry = await getVaultEntry(id).catch(() => null);
  // Its start ends in any case — also one still opening after the deadline (the
  // switch retires it) — and nothing of it is removed while its runtime runs.
  // Asked of the screen too, not of the registry alone: a registry that could
  // not be read must not leave the vault open and the delete waiting for the
  // end of a runtime nobody closes (found by the model of review B2, round 7).
  const onScreen = () => runtimeOnScreen()?.vaultId === id || (screen.state === "opening" && bootEntry?.id === id);
  // A switch that does not happen throws; one back to the vault afterwards is caught at the removal's turn below.
  if ((await getActiveVaultEntry().catch(() => null))?.id === id || current?.vaultId === id || onScreen()) await switchVault(LOCAL_VAULT_ID);
  if (booting) await booting.then((v) => (v.vaultId === id ? v.ended() : undefined), () => undefined);
  await closingAt(id, entry?.external);
  // Nothing of it is removed while something holds its sync (review B2, round 7, M2): a step's body may still reach
  // the vault's folder and its keys after the switch away, and a sign-in still writes them. The removal waits for
  // the last release — outside the queue, where a step waits for its own renew — and then runs in a turn of the
  // queue, holding the vault's sync itself: no transition opens the vault meanwhile, and no start of it runs.
  for (;;) {
    await syncReleased(id);
    const removed = await inScreenTransitions(async () => {
      // Opened again meanwhile (a switch back to it, a step's renew): nothing of it is removed under its runtime. Of a
      // start still opening only the registry's answer is waited for — which vault it opens (found by the model,
      // review B2, round 8) — never the start itself, which may wait for a runtime ending that only a later
      // transition retires (review B2, round 10, MG1).
      if (screen.state === "opening" && !bootEntry) await bootEntryAnswer;
      if (onScreen() || runtimeOnScreen()?.vaultId === id) throw new Error("the vault is still open");
      if (vaultSyncHeld(id)) return null;
      const release = holdVaultSync(id);
      try {
        return { errors: await removeVaultAndData(id, entry, pimIds, publicationIds) };
      } finally {
        release();
      }
    });
    if (removed) return removed.errors;
  }
}

/** The removal of `deleteVault`, once nothing of the vault runs or is held any more. */
async function removeVaultAndData(id: string, entry: VaultEntry | null, pimIds: string[], publicationIds: string[]): Promise<string[]> {
  // THE HARD LINE of the external-folder plan (§ 3.2, P6): the delete path
  // knows only containers. For a picked folder the connection goes and the
  // files stay — the same rmdir pointed at that folder would be the deletion
  // of the user's real notes. Guarded here, pinned by externalVaultGuard.test.
  let containerLeft = false;
  if (isExternalVault(entry)) {
    // silent: a grant the system no longer holds is released already; the folder and its files stay either way.
    await getVaultFolderPlugin().release({ handle: entry.external.handle }).catch(() => {});
  } else {
    // A container that was never synced may not exist; one that stays holds the notes and is named.
    containerLeft = await removeDataFolder(`vaults/${id}`).then(() => false, (error: unknown) => { reportBackground("vault:forget:container", error); return true; });
  }
  const errors = await forgetVaultData(id, pimIds, publicationIds);
  await removeVault(id);
  return containerLeft ? ["container", ...errors] : errors;
}

/**
 * Creates a NEW local vault (no provider): a fresh registry entry + its own
 * container. The chosen structure is written before registration and opening;
 * boot never supplements an existing container from a template.
 */
export async function createLocalVault(name: string, template: VaultTemplateDefinition | null = null): Promise<string | null> {
  // Each attempt in a container of its own: what a failed one wrote is taken
  // back — its files, then the folders it made, the container last — and the
  // person is asked whether to try again (third review of O8, as on the desktop).
  let id = "";
  const made = await writeWithRetry(async (onTakenBack) => {
    id = newVaultId();
    const root = `vaults/${id}`;
    const adapter = new CapacitorVaultAdapter(root);
    if (await adapter.exists("")) throw new Error("Vault container already exists");
    await ensureVaultsFolder();
    await writeNewVault(root, sandboxNewVaultPorts, async (track) => {
      await adapter.initialize();
      await scaffoldVaultTemplate({ adapter: track(adapter), isNewVault: true, template, vaultName: name, subfoldersHeading: i18n.t("indexMd.subfoldersHeading") });
    }, { makeFolder: true, onTakenBack });
  });
  if (!made) return null;
  await addVault({ id, name });
  await switchVault(id);
  return id;
}

/** Where a new vault should live — the first question of the create flow. */
export type VaultPlace = "local" | "online" | "folder";

/**
 * The place question of "create a vault" (2026-07-13 order: place → template →
 * destination), with the third answer of the external-folder plan (P7): a
 * folder that already exists on the device, kept by another app. Native only —
 * the web dev server has no picker. Lives here rather than in App.tsx because
 * of that file's line budget, and because the choice is vault logic.
 *
 * The first step of a flow that forks, so an ACTION list (E20, the borderline
 * case of the 24.09. plan): nothing is in force before the answer, and each
 * row starts a different way — the desktop's start screen shows the same
 * answers as cards to click, none preselected. The recommended way stands
 * first. A preselected ring claimed a setting that did not exist yet.
 */
export async function chooseVaultPlace(): Promise<VaultPlace | null> {
  const t = i18n.t.bind(i18n);
  const where = await mActions({
    title: t("mobile.vaultCreate"),
    options: [
      { value: "local", label: t("mobile.vaultLocal"), desc: t("mobile.vaultCreateLocalDesc") },
      { value: "online", label: t("mobile.vaultCreateOnline"), desc: t("mobile.vaultCreateOnlineDesc") },
      ...(isVaultFolderSupported() ? [{ value: "folder", label: t("mobile.vaultCreateFolder"), desc: t("mobile.vaultCreateFolderDesc") }] : []),
    ],
  });
  return where as VaultPlace | null;
}

/**
 * Picks a folder and makes it a vault. The folder's name is the vault's name;
 * no template — the content is whatever the folder already holds. A location
 * the platform refuses (Android 11's block list) is named, a cancel is silent.
 */
export async function createVaultInPickedFolder(): Promise<string | null> {
  const platform = currentVaultFolderPlatform();
  if (!platform) return null;
  const picked = await pickVaultFolder();
  if (!picked.picked) {
    if (picked.reason === "notPickable") toast.error(i18n.t("mobile.vaultFolderNotPickable"));
    return null;
  }
  return createExternalVault({ handle: picked.handle, label: picked.label, platform }, picked.label);
}

/**
 * Registers a folder the user picked as a vault of its own (E3) and switches
 * to it. Nothing is written into the folder here — its content is the vault,
 * the index is built in the app's own database on first boot.
 */
export async function createExternalVault(ref: ExternalFolderRef, name: string): Promise<string> {
  const id = newVaultId();
  await addVault({ id, name, external: ref });
  await switchVault(id);
  return id;
}

/**
 * Foreign changes on return to the app (P5, widened by issue 110, E9).
 *
 * Nothing watches a vault while the app is away — neither platform gives a
 * reliable watcher for it — so the rescan is the honest answer, not the lazy
 * one. It used to run for a vault in an EXTERNAL folder only; but the app's
 * own vault is visible in the iOS Files app, and a note moved there stayed at
 * its old place until the next start. Every vault is re-read now, through the
 * same throttle and refresh the desktop's window focus uses (shared in
 * packages/ui): at most once a minute, disk only — the foreground sync that
 * runs beside it on every return is the cloud half.
 */
const resumeMarks = new Map<string, AutoRefreshMarks>();

export async function rereadVaultOnResume(now: number = Date.now()): Promise<boolean> {
  const v = bootPromise ? await bootPromise.catch(() => null) : null;
  if (!v || !v.indexer) return false;
  const marks = resumeMarks.get(v.vaultId) ?? { local: 0, cloud: 0 };
  if (!planAutoRefresh(now, marks, RESUME_REFRESH_LIMITS).local) return false;
  resumeMarks.set(v.vaultId, { ...marks, local: now });
  const result = await runVaultRefresh({ indexer: v.indexer, syncWorker: null, skipCloud: true, trigger: "return to the app" }).catch(() => null);
  // Every list reloads on this event. A re-read that found the vault as it
  // was leaves them alone (issue 122) — the desktop's automatic refresh does
  // the same; a re-read that failed still announces itself, as before.
  if (!result || !scanChangedNothing(result.local)) window.dispatchEvent(new CustomEvent("m-vault-changed"));
  return true;
}

/**
 * Pull-to-refresh reads the vault on THIS device again (issue 110, E8/E9) —
 * it used to only sync. With a folder, just that folder (the browser's pull,
 * fast on a large vault); without one, the whole vault. Either way through the
 * core's reconcile, which also removes what vanished.
 */
export async function rereadVault(folder?: string): Promise<void> {
  const v = bootPromise ? await bootPromise.catch(() => null) : null;
  if (!v || !v.indexer) return;
  if (folder === undefined) await v.indexer.indexVaultFull(MANUAL_REFRESH_TRIGGER);
  else await v.indexer.reconcileFolder(folder);
}

/**
 * What the two raw adapters have in common, as far as the rest of the app
 * asks: the shared contract, plus the sandbox folder the streaming uploader
 * opens natively (absent for an external folder — no sync runs there, E4)
 * and the access state an external folder reports.
 */
export type MobileRawAdapter = IVaultAdapter & MobileStorageExtras;

/** What the phone's storage tells beyond the shared contract, all of it read-only. */
interface MobileStorageExtras {
  readonly sandboxRoot?: string;
  readonly accessState?: VaultFolderAccess | null;
  refreshAccess?(): Promise<VaultFolderAccess>;
}

/** The phone's storage as app code may hold it: it can ask, never write (`VaultStorageReader`). */
export type MobileStorageReader = VaultStorageReader & MobileStorageExtras;

async function boot(entry: VaultEntry, signal?: AbortSignal): Promise<MobileVault> {
  // Paths are vault-relative: a stale lastPersisted entry from another vault
  // must never classify this vault's disk content as our own echo.
  clearPersistedTextCache();
  // The default local vault keeps the legacy container/db paths (existing
  // data); every other vault — cloud OR an additional local vault — gets its
  // own vaults/<id>. "Local" (no provider) means there is no remote to pull
  // from, so an empty one is seeded (and may then be templated).
  const isDefaultLocal = entry.id === LOCAL_VAULT_ID;
  const isLocal = !entry.provider;
  // An external folder is addressed by its handle, everything else by its
  // sandbox folder. Same chain above either way (backup, queue, conflict) —
  // never the permissioned/workspace links (E5: no encrypted workspace there).
  // Set when the vault closes or a switch leaves it while it opens (retireBoot).
  const indexAbort = new AbortController();
  signal?.addEventListener("abort", () => indexAbort.abort(), { once: true });
  const containerRoot = isExternalVault(entry) ? null : isDefaultLocal ? "vault" : `vaults/${entry.id}`;
  // Never two runtimes at one vault: a previous one of this vault ends first (text 7).
  await waitForClosingVault(closingAt(entry.id, entry.external), vaultEntryName(entry.name), { signal });
  // A start that a switch, a reload or a delete retired while it waited opens nothing: the next start of this vault
  // is the one that opens it — never two runtimes at one vault.
  if (signal?.aborted) throw retiredStart();
  // Fenced: a close that gives up waiting calls this runtime off, and then
  // nothing of it writes the vault or its index database any more (`createVaultCallOff`).
  const callOff = createVaultCallOff();
  const opened: MobileRawAdapter = isExternalVault(entry)
    ? new ExternalVaultAdapter(getVaultFolderPlugin(), entry.external.handle, {
      // Closing waits for the scan; a call it hangs on fails at once then.
      signal: indexAbort.signal,
      // A provider that stops answering is named with the call it left open
      // (issue 143) — vault-relative, like every path in the diagnostics.
      onStalled: (call, path, afterMs) => logDiagnostic("folder", `no answer to ${call} "${path}" after ${Math.round(afterMs / 1000)} s — further calls fail at once until the folder answers again`),
      onRecovered: (refused) => logDiagnostic("folder", `the folder answers again (${refused} call(s) failed at once meanwhile)`),
    })
    : new CapacitorVaultAdapter(containerRoot ?? "vault");
  const adapter: MobileRawAdapter = callOff.storage(opened);
  const containerExisted = await adapter.exists("");
  await adapter.initialize();
  // The encrypted workspace's keys and runtime load with the vault, not with the start (performance plan L5).
  const { getMobileWorkspaceStatus, loadMobileWorkspaceRuntime, scrubMobileWorkspaceStatus } = await loadPart(() => import("./mobileWorkspaceSecurity"));
  // Read as it is: nothing at an open lifts an encryption or ends a workspace (review B2, round 8) — a decommission
  // that stopped midway is the Security area's to offer again (`mobileDecommissionUnfinished`).
  const workspaceStatus = await getMobileWorkspaceStatus(entry.id);
  // A status an older version kept with a parse failure's words is cut where it lies (review B1); shown cut already.
  if (workspaceStatus) void scrubMobileWorkspaceStatus(entry.id).catch(reportingTo("workspace:status-cut"));
  const workspaceRuntime = workspaceStatus ? await loadMobileWorkspaceRuntime(entry.id) : null;

  // Registry creation intent AND a previously absent container are required.
  // Empty existing vaults (also legacy installs) stay empty on every boot.
  const creationIntent = consumeNewLocalVault(entry.id);
  const freshlySeeded = isLocal && !isExternalVault(entry) && creationIntent && !containerExisted &&
    (await adapter.listDir("")).length === 0 && !getMobileSettings().onboarded;
  let templateCreationClaimed = false;
  // Set when the full index pass is through — see MobileVault.indexSettled.
  let indexPassSettled = false;
  /** Resolved once the index is whole enough for what needs ALL of it — see MobileVault.whenIndexWhole. */
  let indexWhole: Promise<void> = Promise.resolve();

  // Enqueue guards mirror the desktop: nothing enqueues before sync is
  // configured, and the initial full index defers new-file pushes until the
  // first pull established the remote base (3c — a fresh index must never
  // mass-push over a possibly newer remote).
  let syncEnqueueEnabled = false;
  let deferInitialEnqueue = true;
  let queue: SyncQueue | null = null;
  let workspaceState: SqlWorkspaceStateStore | null = null;
  let permissioned: PermissionedVaultAdapter | null = null;

  // A pass over a path and what a pass sets off each take a turn, in the
  // order they were asked for (pathReindex.ts); the database itself has its
  // transactions wait for one another (CapacitorSqliteAdapter). The hooks
  // below queued without waiting, each in a transaction of its own — of
  // several files one pass announced, the second ran into the first.
  const indexTurns = createIndexTurns();
  // An entry that fails all the same is tried once more and then named in the
  // diagnostics: for a file changed or removed outside the app, the index's
  // word is the only one the sync gets.
  const announce = createAnnouncer(indexTurns, {
    whenIdle: async () => { await indexer?.whenIdle(); },
    onDropped: () => logDiagnostic("index", "an upload or a deletion the index announced could not be queued"),
  });
  // A deletion is asked before each attempt whether the file is still gone:
  // the entry can be seconds old by the time its turn comes, and a file that
  // is back has nothing to delete remotely.
  const stillGone = (path: string) => () => adapter.exists(path).then((there) => !there);

  /**
   * A file that left the vault, queued the way its index pass reports it. The
   * index's `onLocalFileDeleted` and the sweep of what an ended app left owed
   * (`sweepOwedToRemote`, R22) both come here.
   */
  const localQueueing = createLocalQueueing({
    queuesChanges: () => syncEnqueueEnabled,
    permission: () => {
      const check = permissioned;
      return check ? (path, isChange) => check.authorizeExternalChange(path, isChange) : null;
    },
    workspace: () => workspaceState,
    plain: () => queue,
    run: (entry, due) => announce(entry, due),
    stillGone: (path) => stillGone(path)(),
  });
  const queueLocalDeletion = (path: string) => localQueueing.deletion(path);
  const enqueueLocal = (path: string) => localQueueing.change(path);

  let files: IVaultAdapter;
  let backup: BackupVaultAdapter;
  /** The plain vault's queueing link: its owed entries get their last attempt before the database closes. */
  let ownQueue: QueueingVaultAdapter | WorkspaceQueueingVaultAdapter | null = null;
  let syncRepo: SyncStateRepository | null;
  const ownDeletions = new OwnDeletionRegister();
  let indexer: VaultIndexer | null;
  let queryService: VaultQueryService | null;
  /** Ends the following of the daily-note naming (`followDailyNaming`) with the vault. */
  let stopFollowingNaming = (): void => {};
  let searchAvailable = false;

  /** Where this vault's conflict copies and diagnostics say they come from. */
  const chainKind = isExternalVault(entry) ? "external-folder" : isLocal ? "container" : "cloud";
  let db: IDatabaseAdapter | null = null;
  const indexDatabaseName = isDefaultLocal ? "plainva-index" : `plainva-${entry.id}`;
  let indexDatabaseFailure: MobileVault["indexDatabaseFailure"] = null;
  try {
    // A set-aside that stopped half-way is finished first: the database never opens without its log.
    await finishMobileSetAside(indexDatabaseName);
    db = createIndexDatabase(indexDatabaseName);
    await db.initialize();
    await initializeSchema(db);
    // A damaged full-text index met while the vault is open is noted, and the next open makes it anew.
    db = callOff.database(watchFullTextDamage(db, reportingTo("index:full-text-damaged")));
    // What a runtime that ended (a crash, a close) left removed and not recorded stays the sync's: taken over before the index looks.
    await adoptOwnRemovals(db, ownDeletions, { vaultIsThere: () => vaultFolderIsThere(adapter).then((there) => there === true), exists: (p) => adapter.exists(p) }).catch(reportingTo("sync:own-removals"));
    // What the index recorded about itself (a failed numbering of its full-text rows) goes into the diagnostics export.
    await logIndexDiagnostics(db, vaultFolderKind(isExternalVault(entry) ? entry.external : null, "app storage"));
    // Built anew at the start: its calendar and task accounts come back from the vault's copy of the profile, before anything reads them.
    if (await mobileIndexDatabaseWasRebuilt(indexDatabaseName)) {
      await restoreMobileAccountsAfterRebuild(entry.id, db, adapter, !isLocal).catch(reportingTo("accounts:restore-after-rebuild"));
    }

    // Retention comes from the global mobile settings (package G); the
    // desktop keeps this per vault, mobile applies one policy to the active
    // vault (updatePolicy also reacts to live settings changes below).
    const ms = getMobileSettings();
    const versionsOptions: BackupVaultAdapterOptions = {
      policy: {
        ...DEFAULT_BACKUP_RETENTION,
        minSnapshotIntervalSeconds: ms.backupIntervalSeconds,
        maxBackupsPerFile: ms.backupMaxPerFile,
        maxAgeDays: ms.backupMaxAgeDays,
      },
      onBackupError: reportSnapshotFailure,
      onLargeFileTrimmed: (file, size) => {
        void (async () => {
          const store = await getPlatformServices().loadSettings();
          await noteLargeFileTrimmed(
            {
              store,
              vaultKey: entry.id,
              notify: (p, mb) => toast.info(i18n.t("backup.largeFileTrimmed", { path: p, mb })),
            },
            file,
            size
          );
        })();
      },
      // No `moveToTrash` here: this device has no trash, so every file a
      // deletion takes — a folder's included — gets a snapshot first, and a
      // deletion whose snapshot fails asks before it goes (S4, D1).
    };
    queue = new SyncQueue(db);
    workspaceState = workspaceStatus ? new SqlWorkspaceStateStore(db) : null;
    // The chain every write of the app goes through, in its one order
    // (`buildVaultChain`, stability plan R2), the desktop's own. With the
    // workspace's state: what the worker brought from another device is
    // nothing the index reports for this one (finding 2026-10-12). An entry of
    // the sync queue that fails after its change is on disk is made up for
    // while its write waits; one given up fails its write and is named in the
    // diagnostics, like on the desktop — the workspace's queue the same (D2).
    const chain = buildVaultChain(mobileChainPorts({
      storage: adapter,
      vaultId: entry.id,
      versions: versionsOptions,
      deviceId: await mobileSyncDeviceId(),
      index: { db, queue },
      workspace: workspaceState ? { state: workspaceState, runtime: workspaceRuntime } : null,
      kind: chainKind,
    }));
    backup = chain.belowChain;
    permissioned = chain.permissions;
    ownQueue = chain.queueing;
    syncRepo = chain.syncRepo;
    const conflictAware = chain.files;
    files = conflictAware;

    // What a full scan left out, or why it failed, said once on screen (issue 125).
    const indexNotices = createIndexNotices(toast);
    // Which notes are templates, by this vault's settings (B26): the index
    // takes a file's name for a template's `{{title}}`. A change of the
    // settings (`m-settings-changed`) changes it.
    // Settings that cannot be read are the vault's defaults: the index opens all the same.
    const templateNotes = followTemplateNotes({
      read: async () => templateNotesOf(await getVaultSettings(entry.id).catch(() => vaultDefaults())),
      event: "m-settings-changed",
      signal: indexAbort.signal,
      onError: reportingTo("index:template-titles"),
    });
    indexer = new VaultIndexer(files, db, {
      scanSignal: indexAbort.signal,
      templateNotes: await templateNotes.first,
      // No watcher here: what changes from outside while a scan reads is looked at once more.
      hearsNoChanges: true,
      // A row whose timestamp a reading could not vouch for is read once more by itself, and so is a file owed a reading.
      comesBackByItself: true,
      // Counted only while the first index is built (services/indexBuild.ts).
      onProgress: (done, total) => reportIndexBuild(entry.id, done, total),
      // One line per full scan (issue 122), the same one the desktop writes:
      // what set it off, how much it walked, how long it took, what it changed.
      // On screen, what it left out, by name (issue 125).
      onFullScan: (info) => {
        // The index is whole once a full scan has gone through — the gate the
        // task reconciler waits for before it creates a note (taskSyncRuntime).
        // Said first: a line or a notice that fails must not keep it closed.
        indexPassSettled = true;
        logDiagnostic("index", formatFullScan(info));
        indexNotices.scanned(info);
      },
      // A scan that failed is said once, with its reason (issue 125): the
      // index keeps what it got, and the next scan tries again.
      onFullScanFailed: (info) => {
        logDiagnostic("index", formatFullScanFailure(info));
        indexNotices.failed(info);
      },
      // The app's own save is never a foreign change (P1): a pass reading the
      // file between the write and its hash update asks the adapter first.
      isOwnWrite: (path, sha256) => conflictAware.wasWrittenByUs(path, sha256),
      onExternalModification: (path) => {
        void enqueueLocal(path);
        window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path } }));
      },
      onNewLocalFile: (path) => {
        if (deferInitialEnqueue) return;
        void enqueueLocal(path);
      },
      onLocalFileDeleted: (path, row) => {
        // A note screen that shows this file learns that it vanished (issue
        // 110, E9) — moved or deleted outside Plainva while open, found by the
        // re-read on return or the pull. The editor looks for it.
        if (!isInternal(path)) window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path, vaultId: entry.id } }));
        // The worker mirrored a remote deletion (finding 2026-09-20): nothing is
        // left to delete remotely, and queueing it is how a wrongly mirrored
        // file went back up as a remote deletion. Asked first, so the mark is
        // consumed whether or not enqueueing is on yet — and asked for the row
        // the index removed: the mark answers for the file the worker took
        // away, not for a later one of that name (finding 2026-10-12).
        if (ownDeletions.consume(path, row)) return;
        void queueLocalDeletion(path);
      },
    });
    templateNotes.attach(indexer);
    queryService = new VaultQueryService(db);
    // `file.day` (plan Journal-Erweiterungen, X8): the two settings that name a
    // daily note tell every query which day a file name stands for. Set on the
    // service rather than per call - there are five call sites and they all
    // want the same answer.
    // A changed naming follows at once, and reloads what lists notes by it
    // (followDailyNaming): before, the phone kept the naming it opened with.
    const service = queryService;
    const follow = followDailyNaming((resolver) => service.setDayOfPath(resolver));
    const naming = () => ({ folder: getMobileSettings().dailyFolder, format: getMobileSettings().dailyFormat });
    follow(naming());
    const onSettings = () => {
      if (follow(naming())) window.dispatchEvent(new CustomEvent("m-vault-changed"));
    };
    window.addEventListener("m-settings-changed", onSettings);
    stopFollowingNaming = () => window.removeEventListener("m-settings-changed", onSettings);
    // Warm index (P5): a vault that was indexed before boots straight from
    // the database — the full pass runs in the background and refreshes the
    // UI when done. A cold/empty index still blocks so the tree is never
    // empty on first open.
    const warm = ((await db.queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM files"))?.n ?? 0) > 0;
    if (warm) {
      // Begun with the vault's first picture, not before it: the screen's own
      // reads come first on the one connection (bootStagger.ts, performance
      // plan L4). A scan asked for meanwhile - a pull to refresh - starts it.
      const warmIndexer = indexer;
      afterFirstPaint(() => {
        if (indexAbort.signal.aborted) return;
        void warmIndexer
          .indexVaultFull("open")
          .then(() => {
            // Got through after the vault began to close: it belongs to no open
            // vault (as on the desktop).
            if (indexAbort.signal.aborted) return;
            indexPassSettled = true;
            window.dispatchEvent(new CustomEvent("m-vault-changed"));
          })
          .catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ });
      });
    } else if (isExternalVault(entry)) {
      // A folder another app keeps is read through the platform's storage
      // access, one call per folder and per file (issue 143): minutes for a
      // large vault, where the desktop's walk takes seconds. Waiting for it
      // before the first picture was a blank screen for as long, and for good
      // when one call never answered. It runs behind the open app now, like
      // the warm pass; the strip on top counts it, and what needs the whole
      // index waits for it (`awaitWholeIndex`).
      beginIndexBuild(entry.id);
      indexWhole = indexer
        .indexVaultFull("open, empty index")
        .then(() => {
          if (indexAbort.signal.aborted) return;
          window.dispatchEvent(new CustomEvent("m-vault-changed"));
        })
        .catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ })
        .finally(() => endIndexBuild(entry.id));
    } else {
      // A scan that fails leaves the index as far as it got (issue 125). It
      // used to throw into the catch below, which took the whole database with
      // it — search, tags, databases, the sync queue and the calendar — for
      // one link to a folder that was not on the phone, and said nothing. The
      // failure is on screen now (onFullScanFailed); the next full scan, at the
      // return to the app or a pull to refresh, tries again, and only one that
      // goes through counts the index as settled (onFullScan).
      //
      // The app's own container still blocks: it is read through the file
      // system, not a provider, and is empty or small the first time (a new
      // vault, or one the first pull fills). The boot surface counts it.
      beginIndexBuild(entry.id);
      await indexer.indexVaultFull("open, empty index").catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ }).finally(() => endIndexBuild(entry.id));
    }
    searchAvailable = true;
  } catch (err) {
    console.warn("[mobile] index unavailable (expected on the plain web dev server)", err);
    // The failure can come after the database opened (a malformed file fails
    // its first query): nothing built on it outlives it. The workspace's state
    // and permission check and the queueing link read that database; the chain
    // below is built without them, and the database is closed.
    workspaceState = null;
    permissioned = null;
    ownQueue = null;
    const half = db;
    db = null;
    if (half) await half.close().catch(reportingTo("index:close"));
    // Why, into the diagnostics, in every case.
    reportBackground("index:open", err);
    // On a device the database not opening is no expected case. A vault that
    // syncs says so once, standing, in the strip on top (`indexClosed`, with
    // what is unavailable), and a refused action says its own sentence; a
    // vault without a remote has no strip, so this toast is its one notice.
    if (Capacitor.isNativePlatform()) {
      // Why, in words, and — for a damaged file outside an encrypted workspace — the offer to build it anew (both shells).
      const kind = indexDatabaseFailureKind(err);
      indexDatabaseFailure = { kind, workspace: !!workspaceStatus, message: indexDatabaseFailureMessage(kind, err, !!workspaceStatus) };
      if (isLocal) toast.error(indexUnavailableText(err));
    }
    // The search index is optional; durable conflict editing is not. The
    // same file journal is used before and after the database recovers.
    const settings = getMobileSettings();
    const chain = buildVaultChain(mobileChainPorts({
      storage: adapter,
      vaultId: entry.id,
      versions: { policy: { ...DEFAULT_BACKUP_RETENTION,
        minSnapshotIntervalSeconds: settings.backupIntervalSeconds, maxBackupsPerFile: settings.backupMaxPerFile, maxAgeDays: settings.backupMaxAgeDays },
      onBackupError: reportSnapshotFailure },
      deviceId: await mobileSyncDeviceId(),
      index: null,
      workspace: null,
      // Only a vault with a remote loses a deletion, a rename or a move made now (R5).
      remote: !isLocal,
      kind: chainKind,
    }));
    backup = chain.belowChain;
    files = chain.files;
    queue = null;
    syncRepo = null;
    indexer = null;
    queryService = null;
    db = null;
  }

  const v: MobileVault = {
    vaultId: entry.id,
    freshlySeeded,
    containerRoot,
    claimTemplateCreation: () => {
      if (!freshlySeeded || templateCreationClaimed) return false;
      templateCreationClaimed = true;
      return true;
    },
    adapter,
    external: entry.external ?? null,
    files,
    backup,
    belowChain: backup,
    syncQueue: queue,
    syncRepo,
    ownDeletions,
    callOff: () => callOff.callOff(),
    allowsWrites: () => callOff.allows(),
    ended: () => {
      callOff.callOff();
      return callOff.ended();
    },
    flushOwed: async () => {
      await ownQueue?.flush();
    },
    countRequest: (call) => {
      void callOff.track(call);
    },
    workspaceRuntime,
    workspaceState,
    workspacePermissions: permissioned,
    db,
    indexer,
    queryService,
    searchAvailable,
    indexClosed: db === null && !isLocal,
    indexDatabaseFailure,
    isEncryptedWorkspace: !!workspaceStatus,
    enableSyncEnqueue: () => {
      syncEnqueueEnabled = true;
    },
    markFirstSyncComplete: () => {
      deferInitialEnqueue = false;
    },
    sweepOwedToRemote: (kind) => {
      if (!db || !syncEnqueueEnabled) return;
      const handlers = {
        vaultIsThere: () => vaultFolderIsThere(files).then((there) => there === true),
        stillGone: async (p: string) => !(await adapter.exists(p)),
        remove: queueLocalDeletion,
        removeAll: (paths: readonly string[], stillGone: (path: string) => Promise<boolean>) => localQueueing.deletions(paths, stillGone),
        write: enqueueLocal,
      };
      (kind === "plain" ? sweepPlainOwed(db, handlers) : sweepWorkspaceOwed(db, handlers))
        .then((report) => {
          if (report.deletions + report.writes > 0) logDiagnostic("sync", `queued what the index had found and nobody queued: ${report.deletions} deletion(s), ${report.writes} change(s)`);
          if (report.failed > 0) logDiagnostic("sync", `could not queue ${report.failed} change(s) or deletion(s) the index had found; they wait for the next start`);
        })
        .catch(() => {});
    },
    indexSettled: () => indexPassSettled,
    whenIndexWhole: () => indexWhole,
    // Every kind of file, a removed one included, one path at a time (pathReindex.ts).
    reindexPaths: createPathReindexer(indexer, adapter, {
      turns: indexTurns,
      // Counts only, like every line of the diagnostics export.
      onLeftBehind: (count) => logDiagnostic("index", `${count} path(s) the index was told of could not be followed — left to the next full scan`),
      // The batch was announced to the screens when it was handed over; what
      // got through only now is not in the lists they drew then.
      onFollowedLate: () => window.dispatchEvent(new CustomEvent("m-vault-changed")),
      // A saved file sends no m-vault-changed: whoever plans work on the index hears of it by this —
      // the AI's search by meaning (AI harness P2a-4) and the reminders, which re-plan from it (E3).
      onFollowed: () => {
        window.dispatchEvent(new CustomEvent(NOTE_INDEXED_EVENT));
        window.dispatchEvent(new CustomEvent("m-paths-indexed"));
      },
    }),
    dispose: async () => {
      stopFollowingNaming();
      // The journal's picture of this vault's files: they may be removed before it opens again.
      forgetDraftMemory(entry.id);
      clearPinboardCache(queryService ?? files);
      indexAbort.abort();
      await indexer?.whenIdle();
      // An entry that waits for its next attempt is no transaction the
      // database could wait for: it gets its last one while the database is open.
      await ownQueue?.flush();
      if (db) await db.close().catch(() => {});
    },
  };
  // An import that died mid-apply left a journal behind; roll it back before
  // anything reads the half state. It lives HERE rather than in the sync path
  // because that one only runs with a provider configured — someone who
  // crashed and then paused the sync would never see a recovery.
  //
  // A failing rollback is logged, not thrown: the desktop lets it fail the
  // vault open, but on the phone that would mean an app that will not start.
  // The journal stays behind on purpose, so the next start tries again.
  try {
    await recoverProfileImportIfNeeded(v);
  } catch (e) {
    console.error("[boot] profile import rollback failed", e);
  }
  return v;
}

export interface FolderListing {
  /** `count` notes and `files` attachments below each subfolder, recursively once the index is ready. */
  folders: Array<{ name: string; count: number; files: number }>;
  notes: Array<{ path: string; title: string; mtime?: number; ctime?: number }>;
  /** Read-only databases (M4): .base files in this folder. */
  bases: Array<{ path: string; title: string }>;
  /**
   * Everything else in the folder (S42).
   *
   * The navigator listed notes and databases only, so a photo inserted into a
   * note was invisible the moment you left the note — the file was in the
   * vault, synced and backed up, and no screen on the phone would admit it
   * existed. Dot-files stay hidden: `.plainva` is machinery, not content.
   */
  attachments: Array<{ path: string; name: string; isImage: boolean }>;
}

const noteTitle = (path: string) => path.split("/").pop()!.replace(/\.md$/i, "");

/** Reports a newly created note to the managed-overview updater (P6). */
const reportCreated = (path: string) => notifyFileOps([{ type: "create", path }]);

/** What one note rename did — `vaultOps.renameReport` hands it back instead of telling the person. */
export interface NoteRenameReport {
  newPath: string;
  renamedLinks: number;
  changedFiles: number;
  linkUpdateFailed: boolean;
  /** Renamed — the note IS at `newPath` — but a step after the rename failed (V4). */
  followUpError?: string;
}

/**
 * Unsaved text lands before a path moves, or nothing moves (issue 113, V3 —
 * the desktop tree's rule). The coordinator's explicit flush rejects when the
 * write fails; the refusal is said once, here, and the caller stops on the
 * {@link MoveBlockedError}.
 */
async function flushBeforeMove(v: MobileVault, path: string, whole: boolean): Promise<void> {
  try {
    if (whole) await noteSaver.flushAll(v);
    else await noteSaver.flush(path, v);
  } catch (reason) {
    toast.error(i18n.t("dialogs.moveBlockedUnsaved", { name: moveItemName(path), error: errorText(reason) }));
    throw new MoveBlockedError(path, reason);
  }
}

/**
 * The move itself: the disk rename and the queued MOVE are two steps. When a
 * later one fails, the item has moved all the same (V4) — the error is kept
 * for an honest "moved, but …" and the follow-ups still run.
 */
async function moveStep(v: MobileVault, from: string, to: string, step: () => Promise<void>): Promise<string | undefined> {
  try {
    await step();
    return undefined;
  } catch (e) {
    if (!(await landedAtDestination(v.files, from, to))) throw e;
    console.error("[vaultOps] the move landed, a later step failed", e);
    return errorText(e);
  }
}

function reportFollowUp(to: string, error: string | undefined): void {
  if (error) toast.warning(i18n.t("dialogs.movedWithFollowUpError", { name: moveItemName(to), error }));
}

/**
 * The template assignments (`plainva.templateFor`) of the databases a move
 * carried follow them (open-items plan 3.71 no. 4) — the sweep the desktop
 * runs, from @plainva/ui. A template that could not follow is said with the
 * sentence of a rename whose links could not all be updated. Returns the
 * templates it changed, for the index.
 */
async function carryTemplatesAfterMove(v: MobileVault, moves: Array<{ from: string; to: string }>): Promise<string[]> {
  try {
    const sweep = await carryTemplateAssignments({ adapter: v.files, queryService: v.queryService }, getMobileSettings().templateFolder, moves);
    if (sweep.failed.length > 0) toast.warning(i18n.t("dialogs.renameLinksFailed"));
    return sweep.changedPaths;
  } catch (e) {
    console.warn("[vaultService] templateFor sweep after move failed", e);
    toast.warning(i18n.t("dialogs.renameLinksFailed"));
    return [];
  }
}

/** Callers of a move: the refusal was already said; everything else is a failed move. */
export function reportMoveFailure(error: unknown): void {
  if (error instanceof MoveBlockedError) return;
  toast.error(i18n.t("dialogs.renameErrorMsg", { error: errorText(error) }));
}

/**
 * The vault's text files as the shared writers take them (`TextUpdateFiles`):
 * its read, the plain write of a whole text, and the ONE way for a change of a
 * file that exists (`vaultOps.update`) — each with the index following. One
 * definition, so no screen hands a shared writer a read and a write without
 * the entry: such a pair reads the file itself and writes it back as if an
 * editor had held it since (finding 2026-10-12).
 */
export function vaultTextFiles(v: MobileVault): Required<Pick<TextUpdateFiles, "readTextFile" | "writeTextFile" | "updateTextFile">> & { exists(path: string): Promise<boolean> } {
  return {
    readTextFile: (path) => vaultOps.read(v, path),
    writeTextFile: (path, content) => vaultOps.save(v, path, content),
    updateTextFile: (path, change) => vaultOps.update(v, path, change),
    exists: (path) => v.files.exists(path),
  };
}

export const vaultOps = {
  async listFolder(v: MobileVault, folder: string): Promise<FolderListing> {
    // Operating-system bookkeeping is not content (issue 110, E10): the one
    // list from the core, and an AppleDouble `._Note.md` by its header — a
    // note of the user's that merely starts with `._` stays listed.
    const listed = await v.files.listDir(folder);
    const junk = await Promise.all(
      listed.map((e) => (e.isDirectory ? false : isSystemJunkFile(e.path, (p) => v.adapter.readBinaryFile(p)))),
    );
    // A dot file or dot folder is hidden (E8) — whichever adapter listed it.
    const entries = listed.filter((e, i) => !junk[i] && !e.name.startsWith("."));
    // Note counts per subfolder (mockup 1 "24 Notizen").
    //
    // S21: this counted ONE level with a directory listing, so a folder holding
    // nothing but subfolders said "0 Notizen" beside a chevron that leads to
    // hundreds. The index knows every path, and one query answers the whole
    // listing recursively — cheaper than the listings it replaces. Without an
    // index (first run, before the initial scan) the shallow count still beats
    // showing nothing.
    const folderNames = entries
      .filter((e) => e.isDirectory && !e.name.startsWith("."))
      .map((e) => e.name)
      .sort();
    // Half an index counts half the notes (issue 143): while the first one is
    // built, the shallow count below says what lies in the folder itself.
    //
    // The counts are a caption, the folders are the listing: an index query
    // that fails falls back to the shallow count instead of failing the list,
    // so a passing database error never takes the folder picker or the notes
    // screen with it (review of 2026-12-21, F3; the desktop's vault pickers
    // list the file system alone, `listVaultFolders`).
    const fromIndex = async <T,>(count: Promise<T>): Promise<T | null> => {
      try {
        return await count;
      } catch (error) {
        // Counted: a listing that keeps failing (every folder opened) is one line with its count (review of 2026-12-24, F-6).
        logDiagnosticCounted("folder", `counts per subfolder from the index failed, counted from the folder instead: ${errorText(error)}`);
        return null;
      }
    };
    const deep = v.queryService && !isIndexBuilding(v.vaultId) ? await fromIndex(v.queryService.countNotesPerSubfolder(folder)) : null;
    const shallowCount = async (path: string): Promise<number> => {
      try {
        return (await v.files.listDir(path)).filter((e) => !e.isDirectory && /\.md$/i.test(e.name)).length;
      } catch {
        return 0;
      }
    };
    // Attachments beside the notes (finding X10, review 2026-11-10): a folder
    // of pictures said "0 notes" and nothing else, as if it were empty. Same
    // predicate as the listing's own `attachments` below.
    const deepFiles = deep && v.queryService ? await fromIndex(v.queryService.countAttachmentsPerSubfolder(folder)) : null;
    const shallowFiles = async (path: string): Promise<number> => {
      try {
        return (await v.files.listDir(path)).filter((e) => !e.isDirectory && !e.name.startsWith(".") && !/\.(md|base)$/i.test(e.name)).length;
      } catch {
        return 0;
      }
    };
    const folders = await Promise.all(
      folderNames.map(async (name) => ({
        name,
        count: deep ? (deep.get(name) ?? 0) : await shallowCount(folder ? `${folder}/${name}` : name),
        files: deepFiles ? (deepFiles.get(name) ?? 0) : await shallowFiles(folder ? `${folder}/${name}` : name),
      })),
    );
    const notes = entries
      .filter((e) => !e.isDirectory && /\.md$/i.test(e.name))
      .map((e) => ({ path: e.path, title: noteTitle(e.path), mtime: e.mtime, ctime: e.ctime }))
      // Title A–Z is the listing's neutral order; the screen re-sorts under the
      // user's choice (P11), which is why the times ride along.
      .sort((a, b) => a.title.localeCompare(b.title));
    const bases = entries
      .filter((e) => !e.isDirectory && /\.base$/i.test(e.name))
      .map((e) => ({ path: e.path, title: e.name.replace(/\.base$/i, "") }))
      .sort((a, b) => a.title.localeCompare(b.title));
    const attachments = entries
      .filter(
        (e) =>
          !e.isDirectory &&
          !e.name.startsWith(".") &&
          !/\.(md|base)$/i.test(e.name),
      )
      .map((e) => ({ path: e.path, name: e.name, isImage: isImagePath(e.path) }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return { folders, notes, bases, attachments };
  },

  /** Renames a note within its folder; sync mirrors it via the queueing chain.
   * With a warm index every vault link onto the note is retargeted through the
   * SHARED renameFileWithLinkUpdates (package C — a mobile rename used to break
   * [[links]] silently); rewrites run through v.files, so backups + sync queue
   * see every touched referencing note. */
  async rename(v: MobileVault, oldPath: string, newTitle: string): Promise<string> {
    const result = await vaultOps.renameReport(v, oldPath, newTitle);
    if (result.followUpError) reportFollowUp(result.newPath, result.followUpError);
    else if (result.linkUpdateFailed) toast.warning(i18n.t("dialogs.renameLinksFailed"));
    else if (result.changedFiles > 0)
      toast.success(i18n.t("dialogs.renameLinksUpdated", { links: result.renamedLinks, files: result.changedFiles }));
    return result.newPath;
  },

  /**
   * The rename itself, reporting instead of telling — what a batch needs (the
   * clean-up of task-note names, E12): one message at the end, not one per note.
   */
  async renameReport(v: MobileVault, oldPath: string, newTitle: string): Promise<NoteRenameReport> {
    // S2: land the editor's pending text BEFORE the path moves. A queued save
    // that settles afterwards writes to the OLD path — which recreates the file
    // we just renamed away, and the sync queue then pushes that ghost.
    await flushBeforeMove(v, oldPath, false);
    const dir = oldPath.includes("/") ? oldPath.slice(0, oldPath.lastIndexOf("/") + 1) : "";
    // A name typed here is created in NFC, like the desktop (ADR 0016, P6e).
    const newPath = `${dir}${toPathIdentity(newTitle)}.md`;
    if (newPath === oldPath) return { newPath, renamedLinks: 0, changedFiles: 0, linkUpdateFailed: false };
    let changedPaths: string[] = [];
    let report = { renamedLinks: 0, changedFiles: 0, linkUpdateFailed: false };
    await awaitWholeIndex(v);
    const queryService = v.queryService;
    const followUpError = await moveStep(v, oldPath, newPath, async () => {
      if (queryService) {
        const result = await renameFileWithLinkUpdates({
          adapter: v.files,
          queryService,
          oldPath,
          newPath,
        });
        changedPaths = result.changedPaths;
        report = { renamedLinks: result.renamedLinks, changedFiles: result.changedFiles, linkUpdateFailed: result.linkUpdateFailed };
      } else {
        await v.files.renameItem(oldPath, newPath);
      }
    });
    if (v.indexer) {
      // The index follows the rename (issue 113): reporting the old name as
      // deleted queued a remote DELETE next to the queued MOVE.
      await v.indexer.relocatePathInIndex(oldPath, newPath).catch(reportingTo("index:relocate"));
      await v.reindexPaths([newPath, ...changedPaths]);
    }
    await renameBookmarksOnDisk(v.belowChain, oldPath, newPath).catch(() => toast.error(i18n.t("sidebar.bookmarkSaveFailed")));
    await relocateDrafts(v, [{ from: oldPath, to: newPath }]);
    notifyFileOps([{ type: "move", from: oldPath, to: newPath }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    return { newPath, ...report, ...(followUpError ? { followUpError } : {}) };
  },

  /** Unsaved text of `path` lands before it moves, or nothing moves — as before a rename. */
  async flushBeforeNoteMove(v: MobileVault, path: string): Promise<void> {
    await flushBeforeMove(v, path, false);
  },

  /**
   * What follows a note that another door moved: the index, the bookmarks,
   * the drafts, the open screens — the steps `renameReport` takes after its
   * own move. The overview manager's adoption moved a note past all of them
   * (Sammelplan § 3.135 Nr. 1); `pendingSaveFlush.test.ts` holds both to the
   * order of the journal and the notice.
   */
  async followNoteMove(v: MobileVault, oldPath: string, newPath: string, changedPaths: readonly string[] = []): Promise<void> {
    if (v.indexer) {
      // The index follows the rename (issue 113): reporting the old name as
      // deleted queued a remote DELETE next to the queued MOVE.
      await v.indexer.relocatePathInIndex(oldPath, newPath).catch(reportingTo("index:relocate"));
      await v.reindexPaths([newPath, ...changedPaths]);
    }
    await renameBookmarksOnDisk(v.belowChain, oldPath, newPath).catch(() => toast.error(i18n.t("sidebar.bookmarkSaveFailed")));
    await relocateDrafts(v, [{ from: oldPath, to: newPath }]);
    notifyFileOps([{ type: "move", from: oldPath, to: newPath }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  },

  /**
   * Deletes a note; with sync active the deletion reaches the cloud too.
   * Answers whether it was deleted: a deletion the person confirmed asks
   * "Delete without a backup?" where the snapshot before it could not be
   * written (D1), and "Cancel" keeps the file. One without the person's
   * confirmation, or a clean-up nobody watches (`ask` false), is not
   * carried out without a net and throws. A batch hands in its own
   * question (`deleteEachWithNet`), so a selection asks once.
   */
  async remove(v: MobileVault, path: string, confirmation?: DeletionConfirmation, ask: boolean | DeletionNetAsk = true): Promise<boolean> {
    // S2: a queued save landing after the delete resurrects the note. Flushing
    // (rather than discarding) also awaits a write already in flight, which
    // `discard` cannot recall — and it leaves a snapshot of the last state.
    await noteSaver.flush(path, v);
    if (confirmation?.confirmed && ask) {
      if (!(await deleteWithNet(v.files, path, undefined, confirmation, typeof ask === "function" ? ask : undefined))) return false;
    } else {
      await v.files.deleteItem(path, undefined, confirmation);
    }
    if (v.indexer) await v.indexer.removePathFromIndex(path).catch(reportingTo("index:remove"));
    // Without a sync target nobody ever cleans the sync_state row — the sync
    // layer owns it and does not exist here — and a new note reusing the name
    // inherited the deleted note's baseline: a `.CONFLICT` copy on the first
    // save (TestFlight feedback Build 91, P1). The desktop drops the row in
    // the same case (VaultContext.onLocalFileDeleted).
    if (!v.syncQueue && !v.workspaceState && v.syncRepo) await v.syncRepo.deleteSyncState(path).catch(reportingTo("sync:state-delete"));
    // Keep the bookmark visible as missing; deletion is not an unstar action.
    notifyFileOps([{ type: "delete", path }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    return true;
  },

  /* ---- P3: full file/folder operations (all through the sync chain) ---- */

  async createFolder(v: MobileVault, typed: string): Promise<void> {
    // A name typed here is created in NFC, like the desktop (ADR 0016, P6e).
    const path = toPathIdentity(typed);
    // An empty folder made without the index database would never reach the
    // sync (R5); a file written into a new folder carries its folder, this does not.
    if (v.indexClosed) throw new StructureNeedsIndexError("mkdir", path);
    await v.files.createDir(path);
    notifyFileOps([{ type: "create", path, isFolder: true }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  },

  /** Folder renames/deletes re-run the full index (children change paths). */
  async renameFolder(v: MobileVault, oldPath: string, newName: string): Promise<void> {
    const dir = oldPath.includes("/") ? oldPath.slice(0, oldPath.lastIndexOf("/") + 1) : "";
    return vaultOps.moveFolder(v, oldPath, `${dir}${toPathIdentity(newName)}`);
  },

  async moveFolder(v: MobileVault, oldPath: string, newPath: string): Promise<void> {
    if (newPath === oldPath) return;
    if (newPath.startsWith(oldPath + "/")) throw new Error("Cannot move a folder inside itself");
    // S2, whole-queue variant: every note UNDER the folder changes path, and
    // we do not know which of them the editor holds — so everything pending
    // lands first. With nothing pending this costs nothing.
    await flushBeforeMove(v, oldPath, true);
    await awaitWholeIndex(v);
    const followUpError = await moveStep(v, oldPath, newPath, () => v.files.renameItem(oldPath, newPath));
    // Pinboard arrangements store vault-relative paths (plan Pinboard P5):
    // rewrite them by prefix so cards under the folder keep position and pin.
    await sweepPinboardRefs({ adapter: v.files, queryService: v.queryService }, [], [{ from: oldPath, to: newPath }]).catch(reportingTo("pinboard:sweep"));
    // The databases in the folder take their template assignments along
    // (3.71 no. 4); before, the phone carried none, and a qualified entry
    // named a file that was no longer there. The full pass below indexes them.
    await carryTemplatesAfterMove(v, [{ from: oldPath, to: newPath }]);
    if (v.indexer) {
      // Rows follow first, so the full pass finds every note at its new place
      // and reports nothing as vanished (issue 113).
      await v.indexer.relocatePathInIndex(oldPath, newPath).catch(reportingTo("index:relocate"));
      await v.indexer.indexVaultFull("folder moved in the app").catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ });
    }
    await renameBookmarksOnDisk(v.belowChain, oldPath, newPath).catch(() => toast.error(i18n.t("sidebar.bookmarkSaveFailed")));
    await relocateDrafts(v, [{ from: oldPath, to: newPath }]);
    notifyFileOps([{ type: "move", from: oldPath, to: newPath, isFolder: true }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    reportFollowUp(newPath, followUpError);
  },

  /** A folder and everything in it, with the net rule of `remove` (D1); answers whether it was deleted. */
  async removeFolder(v: MobileVault, path: string, confirmation?: DeletionConfirmation): Promise<boolean> {
    // S2: same reasoning as renameFolder — a queued save for any note inside
    // would recreate it after the folder is gone.
    await noteSaver.flushAll(v);
    if (confirmation?.confirmed) {
      if (!(await deleteWithNet(v.files, path, true, confirmation))) return false;
    } else {
      await v.files.deleteItem(path, true, confirmation);
    }
    if (v.indexer) await v.indexer.indexVaultFull("folder deleted in the app").catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ });
    notifyFileOps([{ type: "delete", path, isFolder: true }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    return true;
  },

  async moveNote(v: MobileVault, path: string, targetFolder: string): Promise<string> {
    // S2: identical to rename — the path moves, a late save would write to the
    // old one and leave a ghost the sync queue then pushes.
    await flushBeforeMove(v, path, false);
    const name = path.split("/").pop()!;
    const newPath = targetFolder ? `${targetFolder}/${name}` : name;
    if (newPath === path) return path;
    await awaitWholeIndex(v);
    const followUpError = await moveStep(v, path, newPath, () => v.files.renameItem(path, newPath));
    // Retarget pinboard arrangements (vault-relative paths, plan Pinboard P5).
    const sweptBases = await sweepPinboardRefs({ adapter: v.files, queryService: v.queryService }, [{ from: path, to: newPath }]).catch((error: unknown) => { reportBackground("pinboard:sweep", error); return [] as string[]; });
    // A database that moved takes its template assignments along (3.71 no. 4).
    sweptBases.push(...(await carryTemplatesAfterMove(v, [{ from: path, to: newPath }])));
    if (v.indexer) {
      // Follows the move as a rename, never as a deletion (issue 113). The
      // databases whose pinboard places were rewritten are files like any
      // other: the index hears of them here, not at the next start.
      await v.indexer.relocatePathInIndex(path, newPath).catch(reportingTo("index:relocate"));
      await v.reindexPaths([newPath, ...sweptBases]);
    }
    await renameBookmarksOnDisk(v.belowChain, path, newPath).catch(() => toast.error(i18n.t("sidebar.bookmarkSaveFailed")));
    await relocateDrafts(v, [{ from: path, to: newPath }]);
    notifyFileOps([{ type: "move", from: path, to: newPath }]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    reportFollowUp(newPath, followUpError);
    return newPath;
  },

  async duplicateNote(v: MobileVault, path: string): Promise<string> {
    // S2, and here the damage is different in kind: without the flush the copy
    // is taken from the LAST SAVED text, so a duplicate made while typing
    // silently loses whatever came after the last autosave.
    await noteSaver.flush(path, v);
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
    const base = path.split("/").pop()!.replace(/\.md$/i, "");
    let candidate = `${dir}${base} 2.md`;
    for (let n = 2; await v.files.exists(candidate); n++) {
      candidate = `${dir}${base} ${n + 1}.md`;
    }
    // The note as it lies there: its text where it is text, its bytes where
    // not — a note in another encoding is copied, not re-encoded (the
    // desktop's duplicate asks the same function).
    await copyFileContent(v.files, path, candidate);
    reportCreated(candidate);
    if (v.indexer) await v.reindexPaths([candidate]);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    return candidate;
  },

  /* ---- P3: bookmarks (device-local, .plainva/bookmarks.json) ---- */

  async getBookmarks(v: MobileVault): Promise<BookmarkEntry[]> {
    return importObsidianBookmarks(v.belowChain);
  },
  async toggleBookmark(v: MobileVault, path: string, type: BookmarkEntry["type"] = "file"): Promise<boolean> {
    const marks = await toggleBookmarkOnDisk(v.belowChain, path, type);
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
    window.dispatchEvent(new CustomEvent("m-bookmarks-changed"));
    return marks.some((m) => m.path === path && m.type === type);
  },
  /** One entry in front of another, or to the end (plan Befunde 2026-10-06, W6); keys are `bookmarkKey`s. */
  async moveBookmark(v: MobileVault, key: string, beforeKey: string | null): Promise<BookmarkEntry[]> {
    const marks = await moveBookmarkOnDisk(v.belowChain, key, beforeKey);
    window.dispatchEvent(new CustomEvent("m-bookmarks-changed"));
    return marks;
  },
  async removeBookmark(v: MobileVault, path: string): Promise<void> {
    await removeBookmarksOnDisk(v.belowChain, [path]);
    window.dispatchEvent(new CustomEvent("m-bookmarks-changed"));
  },

  async recent(v: MobileVault, limit: number): Promise<Array<{ path: string; title: string; mtime: number }>> {
    const all = await v.files.listDir("", true);
    return all
      .filter((e) => !e.isDirectory && /\.md$/i.test(e.name) && !isHiddenPath(e.path))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, limit)
      .map((e) => ({ path: e.path, title: noteTitle(e.path), mtime: e.mtime }));
  },

  /* ---- B2: real MRU (last OPENED, this device's own `.plainva/recents.<device>.json`
     — decision E7 — shared contract with the desktop in @plainva/ui). mtime `recent()` above
     stays the first-run fallback: it surfaces synced files, not opens. ---- */

  async getRecents(
    v: MobileVault,
    limit: number,
  ): Promise<Array<{ path: string; title: string; openedAt?: number }>> {
    try {
      const entries = await readRecentsOnDisk(v.adapter);
      const out: Array<{ path: string; title: string; openedAt?: number }> = [];
      for (const e of entries) {
        if (out.length >= limit) break;
        // Deleted/renamed notes silently fall out of the strip.
        if (await v.adapter.exists(e.path))
          out.push({ path: e.path, title: noteTitle(e.path), openedAt: e.openedAt });
      }
      return out;
    } catch {
      return [];
    }
  },

  /**
   * A NOTE was opened: the real MRU (B2) and the last-open memory the next
   * cold start picks up (T6). Bases and attachments only join the MRU.
   */
  async noteOpened(v: MobileVault, path: string): Promise<void> {
    rememberLastOpen(v.vaultId, path);
    await this.pushRecent(v, path);
    // Foreign changes, stage 2 (P5): opening a note in an external folder
    // checks its timestamp against the index, so search, links and graph do
    // not describe a note somebody else has since rewritten.
    if (v.external && v.indexer) {
      const outcome = await v.indexer.indexPath(path).catch((error: unknown) => { reportBackground("index:path", error); return "unchanged" as const; });
      if (outcome === "needs-full-scan") await v.indexer.indexVaultFull("note opened in an external folder").catch(() => { /* silent: a failed full scan is said by the indexer itself (onFullScanFailed: the notice and the diagnostics line) */ });
    }
    // Desktop parity (P1): the content the editor just loaded IS what the app
    // knows about — record its hash so a stale row cannot turn the first save
    // into a conflict. Never advances the merge base.
    if (v.files.acknowledgeExternalUpdate) await v.files.acknowledgeExternalUpdate(path).catch(() => {});
  },

  /**
   * "Remove from list" on a row of the full Recent list (plan Rückmeldungen
   * 2026-10-24, E8) — the entry the desktop's Recently opened menu has had
   * since P4. It drops the entry, never the file.
   */
  async forgetRecent(v: MobileVault, path: string): Promise<void> {
    await forgetRecentOnDisk(v.belowChain, path);
    window.dispatchEvent(new CustomEvent("m-recents-changed"));
  },

  async pushRecent(v: MobileVault, path: string): Promise<void> {
    if (!/\.(md|base)$/i.test(path) || isHiddenPath(path)) return;
    try {
      await pushRecentOnDisk(v.belowChain, path, Date.now());
      window.dispatchEvent(new CustomEvent("m-recents-changed"));
    } catch {
      /* recents are best-effort; never block opening a note */
    }
  },

  async read(v: MobileVault, path: string): Promise<string> {
    return v.files.readTextFile(path);
  },

  /**
   * The file as an editor holds it: `\n` line ends, no byte order mark — the
   * ONE text everything on a note screen works with and compares against
   * (finding 2026-10-08, desktop twin in Editor.tsx's load). It used to be the
   * raw file, while the editor it was handed to held it without `\r`: a note
   * from Windows counted as edited the moment it was opened, a pull that
   * rewrote it ended in a conflict copy, its comment marks sat a character
   * further right with every line, and no suggestion on it could be accepted.
   *
   * The shape the editor's save puts back is remembered here, per file. A file
   * whose name says text and whose bytes do not is refused (`NotTextFileError`)
   * — by the vault's read, where its bytes are not UTF-8 (a `.csv` in
   * Windows-1252, a note in UTF-16), and by the first bytes, where a text view
   * was asked to show something else (`openEditorText`). The phone used to
   * open the first kind with replacement characters, and its first save wrote
   * that reading over the file (finding 2026-10-11).
   */
  async readEditor(v: MobileVault, path: string): Promise<string> {
    const session = await v.files.getConflictSession?.(path);
    if (session) noteConflict(path, session.workingCopyPath, v.vaultId, session);
    const opened = openEditorText(path, await v.files.readTextFile(session?.workingCopyPath ?? path));
    if (!opened) throw new NotTextFileError(path);
    editorTextShape.set(JSON.stringify([v.vaultId, path]), opened.shape);
    return opened.text;
  },

  /**
   * The plain write of a text an editor holds, in the shape its file was read
   * in — for the two places that write around the save coordinator on purpose
   * ("save here again" for a file that vanished, the overview handed back to
   * the user). Everything else an editor holds goes through `noteSaver`.
   */
  async saveEditorText(v: MobileVault, path: string, text: string): Promise<void> {
    await this.save(v, path, editorDiskText(v, path, text));
  },

  async save(v: MobileVault, path: string, text: string): Promise<void> {
    await v.files.writeTextFile(path, text);
    // Whatever kind of file it is — "save here again" also writes a table or
    // a settings file. An index that lags is acceptable; the next full pass
    // repairs it.
    if (v.indexer) await v.reindexPaths([path]);
  },

  /**
   * A change of a text file where it lies — the phone's ONE way for whoever
   * reads a file, changes a place of it and writes it back: a property, a
   * task's box, a link, a line of a list (finding 2026-10-12). The pending
   * text of an open editor goes to the file first; then the vault's chain
   * reads, changes and writes in one step (`updateTextFile`), so the change
   * starts from the file as it lies there — whoever wrote it last — and a
   * note with an open conflict takes it in the person's own version as well.
   * The index follows what was written.
   *
   * `save` above stays the way for a whole text somebody holds or makes: a
   * new file, a generated one, a file put back.
   */
  async update(v: MobileVault, path: string, change: TextChange): Promise<TextFileUpdate> {
    await noteSaver.flush(path, v);
    const update = await updateVaultText(v.files, path, change);
    if (v.indexer) {
      const written = [
        ...(update.changed ? [path] : []),
        ...(update.conflict?.changed && update.conflict.workingCopyPath !== path ? [update.conflict.workingCopyPath] : []),
      ];
      if (written.length > 0) await v.reindexPaths(written);
    }
    return update;
  },

  /**
   * New note in a folder. Since the Vorlagen-Engine (P6) this goes through the
   * template rules: a folder or type rule set on the desktop seeds the body
   * here too, questions are asked in one sheet, and `{{cursor}}` is parked for
   * the editor that opens next. Cancelling the questions creates nothing —
   * hence the nullable return.
   *
   * Without a template the note is the skeleton the desktop writes: the
   * header, and the heading directly under it. The phone had a string of its
   * own for this, with a blank line above the heading and two below it
   * (finding 2026-10-09).
   *
   * The note's `type` is the vault's type for new notes, asked here and not
   * handed in: the capture button passed `Note`, so the setting never reached
   * the note it is named after, and a "note type → template" rule for the
   * configured type did not apply on capture (finding 2026-10-09).
   */
  async createNote(v: MobileVault, folder: string): Promise<string | null> {
    const type = configuredNoteType();
    for (let n = 1; ; n++) {
      // The name follows the APP's language (issue 105): the phone invents
      // where the desktop asks for it, and an invented name that is always
      // German is wrong for nine of the ten languages. The number is placed
      // by the catalog, not appended here, because not every language puts it
      // at the end.
      const title = i18n.t("mobile.newNoteName", { n });
      const path = `${folder}/${title}.md`;
      if (await v.files.exists(path)) continue;
      const built = await buildNewNoteFromTemplate({
        read: (p) => this.read(v, p),
        exists: (p) => v.files.exists(p),
        vaultName: (await phoneTemplateVault()).name,
        folder,
        title,
        type,
        fallbackBody: `# ${title}\n`,
      });
      if (!built) return null;
      await this.save(v, path, built.content);
      reportCreated(path);
      parkTemplateCaret(path, built.content, built.caret);
      return path;
    }
  },

  /**
   * A note written whole under a free name in `folder` — an AI answer kept as
   * a note (plan KI-Harness P4-6). Where it goes and what it is called is the
   * shared `writeCapturedNote`; what this adds is what every new note of the
   * phone gets: the index, and the report that a file was created. A note
   * that is there is never touched.
   */
  async createNoteWithContent(v: MobileVault, folder: string, stem: string, content: string): Promise<string> {
    // The shared writer of a captured note comes with the AI that hands one over (performance plan L5).
    const { writeCapturedNote } = await loadPart(async () => {
      const { writeCapturedNote } = await import("@plainva/ui/ai");
      return { writeCapturedNote };
    });
    const path = await writeCapturedNote(
      { exists: (p) => v.files.exists(p), createDir: (p) => v.files.createDir(p), writeTextFile: (p, text) => this.save(v, p, text) },
      folder,
      stem,
      content,
    );
    reportCreated(path);
    return path;
  },

  /**
   * New note from a template (R3.4): the full template text with the
   * placeholders interpolated against the chosen title, and the OKF header as
   * every new note gets it — `type` also goes into a block the template
   * carries without one. Name collisions count up ("Name 2", "Name 3", …).
   */
  async createNoteFromTemplate(
    v: MobileVault,
    folder: string,
    title: string,
    templateRaw: string,
  ): Promise<string | null> {
    let name = title;
    let n = 2;
    while (await v.files.exists(`${folder}/${name}.md`)) name = `${title} ${n++}`;
    const path = `${folder}/${name}.md`;
    // The raw text is already in hand (picked template / share capture), so the
    // engine runs on it directly — the file-based rule lookup would only find
    // the same thing, and the share path has no file at all.
    const built = await buildNewNoteFromTemplateText({
      raw: templateRaw,
      vaultName: (await phoneTemplateVault()).name,
      folder,
      title: name,
      type: configuredNoteType(),
    });
    if (!built) return null; // cancelled → nothing is created
    await this.save(v, path, built.content);
    reportCreated(path);
    parkTemplateCaret(path, built.content, built.caret);
    return path;
  },

  /**
   * Create-and-return the note a click on an unresolved wiki link points to
   * (maintainer 2026-07-18, Obsidian parity). Same placement rules as desktop
   * (shared wikiTargetToPath): explicit folder, else the host note's folder,
   * else the vault root. Existing target = just return it (race-safe).
   * The note starts with the vault's type for new notes, as on the desktop
   * (`createNoteFromLink`); it was `Note` here whatever the setting said
   * (finding 2026-10-09).
   */
  async createNoteFromWikiTarget(v: MobileVault, target: string, hostPath?: string): Promise<string | null> {
    const { path, title } = wikiTargetToPath(target, hostPath);
    if (!title) return null;
    return this.createNoteAt(v, path, title);
  },

  /**
   * The note at `path`, created with `title` where it does not exist yet — the
   * place a link's rule chose (`planLinkOpen`): a Markdown link's name keeps
   * every character there, which the wiki rule's reading of its target would
   * cut at a `#` (`Draft #1`, review 2026-10-22).
   */
  async createNoteAt(v: MobileVault, path: string, title: string): Promise<string | null> {
    if (await v.files.exists(path)) return path;
    await this.save(v, path, buildNewNoteContent(configuredNoteType(), title));
    reportCreated(path);
    // It opens next, to be written in (wish 2026-10-19).
    markFreshNote(path);
    return path;
  },

  /**
   * Daily note create-or-open. The rule is the shared `ensureDailyNote` of
   * packages/ui (plan Journal, J2) — the desktop runs the same one. This used
   * to be the phone's own way, and it had drifted: the template was read
   * against "now" (so `{{date}}` in a note opened for last Tuesday said today),
   * the configured note type was ignored when there was no template, and a
   * template with frontmatter but no `type` never got one.
   *
   * "interactive" is a PERSON opening the note: a `{{prompt:…}}` in the daily
   * template asks (P6). "headless" is the journal capture creating the note on
   * the way: questions resolve to nothing (decision E4).
   *
   * A blank "type for daily notes" is an unset one (`configuredDailyNoteType`);
   * it used to reach the note as a blank `type` (finding 2026-10-09).
   */
  async ensureDailyNote(v: MobileVault, date: Date, mode: "interactive" | "headless" = "interactive"): Promise<EnsuredDailyNote | null> {
    const ms = getMobileSettings();
    const vaultName = (await phoneTemplateVault()).name;
    const ensured = await ensureSharedDailyNote(
      date,
      { folder: ms.dailyFolder, format: ms.dailyFormat, templateFolder: ms.templateFolder, template: ms.dailyTemplate, noteType: configuredDailyNoteType() },
      { exists: (path) => v.files.exists(path), readTextFile: (path) => this.read(v, path), createNote: (path, content) => this.save(v, path, content) },
      {
        resolveTemplate: mode === "interactive" ? (raw, ctx) => applyTemplateInteractive(raw, { ...ctx, vaultName }) : undefined,
        templateContext: { vaultName },
      },
    );
    if (!ensured?.created) return ensured;
    reportCreated(ensured.path);
    if (ensured.content !== null) parkTemplateCaret(ensured.path, ensured.content, ensured.cursor);
    return ensured;
  },

  /**
   * Where a MARKDOWN link in the note at `hostPath` leads — the phone's side
   * of the Markdown rule (`resolveMarkdownLinkIndexed` in the core): the file,
   * the folder with the `index.md` in it, or null. `target` is what
   * `markdownLinkTarget` reads from the link's URL.
   *
   * The phone used to try the note's folder and the vault's root on disk and
   * stop there (2026-07-15): `[Letter](Letter.md)` for a note in a third
   * folder led nowhere, and the tap went on to create a second `Letter.md`
   * beside the linking note, where the desktop's editor opened the real one
   * (finding 2026-10-12). A path that climbed out of the vault was folded back
   * into it, and a folder was handed on as if it were a note. The index
   * answers now, as it does on the desktop; where it knows nothing — it
   * follows a save by one pass, and the web build has none — the same rule
   * reads the files on disk.
   */
  async resolveMarkdownLink(v: MobileVault, target: string, hostPath?: string): Promise<MarkdownLinkAnswer> {
    if (!target.trim()) return null;
    const viaIndex = v.queryService ? await v.queryService.resolveMarkdownLink(target, hostPath).catch(() => null) : null;
    if (viaIndex) return viaIndex;
    // The app's own folders are no link targets — the index never holds them,
    // and the listing must not hand them in.
    const listed = (await v.files.listDir("", true)).filter((e) => !e.isDirectory && !isInternalPath(e.path)).map((e) => e.path);
    return resolveMarkdownLinkIndexed(hostPath ?? "", target, buildLinkTargetIndex(listed));
  },

  /**
   * Where a link in the note at `hostPath` leads — the phone's side of the ONE
   * link rule (`LinkResolver.ts` in the core); null where it leads nowhere and
   * a tap offers to create the note.
   *
   * The phone used to follow a link by a rule of its own: the first note of
   * that FILE NAME in the directory listing, while the desktop asked the index
   * for a note's title. `[[Brief]]` opened a note here that the desktop
   * offered to create a second time, and a link written with a title did the
   * reverse (finding 2026-10-08). Both ask `resolveNotePath` now.
   *
   * `kind` says how the link is written. A wiki link names a note and is the
   * wiki rule's alone. A Markdown link — `target` being its URL — is read by
   * the Markdown rule (`resolveMarkdownLink`); for a folder the answer is the
   * `index.md` in it. A caller that cannot say how the link was written gets
   * what it always got: a name without a folder and without `.md` or `.base`
   * goes by the wiki rule; any other target is read like a Markdown link,
   * from the note's folder first, then by the wiki rule.
   */
  async resolveWikiTarget(v: MobileVault, target: string, hostPath?: string, kind?: "wiki" | "markdown"): Promise<string | null> {
    if (!target.trim()) return null;
    // Without a kind the text may carry a wiki link's alias: the name ends at the bar.
    const named = markdownLinkTarget(kind === undefined ? target.slice(0, wikiLinkParts(target).headEnd) : target).target;
    const asMarkdown = kind === "markdown" || (kind === undefined && (named.includes("/") || /\.(md|base)$/i.test(named)));
    if (asMarkdown) {
      const answer = await this.resolveMarkdownLink(v, named, hostPath);
      if (answer !== null) return answer.kind === "file" ? answer.path : answer.index;
      if (kind === "markdown") return null;
    }
    const viaIndex = v.queryService ? await v.queryService.resolveNotePath(target, hostPath).catch(() => null) : null;
    if (viaIndex) return viaIndex;
    // The index follows a save by one pass, and the web build has none: the
    // same rule over the files on disk, so a note that exists is opened
    // instead of created a second time. The title of a note's properties is
    // all a listing cannot know. The app's own folders are no link targets —
    // the index never holds them, and the listing must not hand them in.
    const listed = (await v.files.listDir("", true)).filter((e) => !e.isDirectory && !isInternalPath(e.path)).map((e) => e.path);
    return resolveLinkTarget(hostPath ?? "", linkTargetName(target), listed);
  },

  async search(v: MobileVault, query: string): Promise<SearchResult[]> {
    if (!v.queryService) return [];
    return v.queryService.searchFullText(query, 30);
  },
};

/**
 * Text of the editor's last own write (or load) per path — the mobile side of
 * the desktop's lastPersisted tracking (2026-07-16). decideDirtyExternalUpdate
 * compares the on-disk content against this to tell our own save echo from a
 * genuinely foreign version reaching the disk (sync pull, auto-merge).
 *
 * Both maps hold the EDITOR's text (`\n`, no byte order mark), never the raw
 * file: they are compared with what the editor holds, and two texts in two
 * shapes are never equal (finding 2026-10-08). The way back to the file is the
 * third map — the shape taken when the file was read for the editor
 * (`vaultOps.readEditor`), which the save below puts around the text again.
 */
const lastPersistedText = new Map<string, string>();
const editorBaseText = new Map<string, string>();
const editorTextShape = new Map<string, TextFileShape>();
/**
 * What the editor of a note kept beside its file because the file had turned
 * into no text (`keepTextBeside`): typing that goes on is kept into the same
 * copy. Gone as soon as the editor and its file agree on a text again — a
 * load, a save the file took, a version adopted from the disk.
 */
const keptTexts = new Map<string, KeptText>();

/**
 * The name says text, the bytes do not (C15): nothing of the file may be shown
 * or saved. The refusal is the core's — the vault's read throws it for bytes
 * that are not UTF-8, `readEditor` above for a text view over other bytes —,
 * handed on from here because this is where the note screen takes it from.
 */
export { NotTextFileError };

/** An editor's text as its file holds it: in the shape the file was read in. */
export function editorDiskText(vault: MobileVault, path: string, text: string): string {
  return applyTextShape(text, editorTextShape.get(JSON.stringify([vault.vaultId, path])) ?? DEFAULT_TEXT_SHAPE);
}

/** A file that moved is still saved in the shape it was read in. */
export function keepTextShape(vault: MobileVault, from: string, to: string): void {
  const shape = editorTextShape.get(JSON.stringify([vault.vaultId, from]));
  if (shape) editorTextShape.set(JSON.stringify([vault.vaultId, to]), shape);
}

export function rememberPersistedText(vault: MobileVault, path: string, text: string): void {
  const key = JSON.stringify([vault.vaultId, path]);
  lastPersistedText.set(key, text);
  editorBaseText.set(key, text);
  // Editor and file agree on a text: a copy kept beside the file before holds
  // another one, and is never written into again.
  keptTexts.delete(key);
}

/**
 * A text that takes an editor's place — a restored draft — is another text
 * than one kept beside its file before (`keepTextBeside`): it is never
 * written into that copy.
 */
export function forgetKeptText(vault: MobileVault, path: string): void {
  keptTexts.delete(JSON.stringify([vault.vaultId, path]));
}

/** A confirmed comment write is our echo; newer typing still needs its old merge base. */
export function rememberCommentWrite(vault: MobileVault, path: string, text: string): void {
  lastPersistedText.set(JSON.stringify([vault.vaultId, path]), text);
}

export function getLastPersistedText(vault: MobileVault, path: string): string | null {
  return lastPersistedText.get(JSON.stringify([vault.vaultId, path])) ?? null;
}

/**
 * Notes whose screen saw the file gone while it held unsaved text (issue
 * 209, second review H2, F11): from then on nothing is saved at the path by
 * itself — a file there may be another note made or put under the name, and
 * a new note is often empty or fresh from a template, so no text proves it
 * is this one. Only "Save here again" writes, where nothing lies, and lifts
 * it. The desktop keeps the same in its editor's save lifetime (`goneUnder`).
 */
const goneUnder = new Set<string>();
export function markGoneUnder(vault: MobileVault, path: string): void {
  goneUnder.add(JSON.stringify([vault.vaultId, path]));
}
export function liftGoneUnder(vault: MobileVault, path: string): void {
  goneUnder.delete(JSON.stringify([vault.vaultId, path]));
}
export function isGoneUnder(vault: MobileVault, path: string): boolean {
  return goneUnder.has(JSON.stringify([vault.vaultId, path]));
}

export function clearPersistedTextCache(): void {
  goneUnder.clear();
  lastPersistedText.clear();
  editorBaseText.clear();
  editorTextShape.clear();
  keptTexts.clear();
}

/**
 * Shared note-save coordinator (hardening P2 mobile, finding M1): owns the
 * pending text outside any component lifecycle — single-flight per note,
 * latest-write-wins revisions, retry with backoff, and the text survives
 * until a write CONFIRMED. EditorHost schedules here; app background and
 * vault switch/delete flush it. A first failure surfaces one toast; retries
 * keep running silently in the background.
 */
export const noteSaver: SaveCoordinator<MobileVault> = (() => {
  // Made on first use, not while this module loads: the coordinator lives in
  // another package (C20, moduleInitBoundary.test.ts).
  let made: SaveCoordinator<MobileVault> | null = null;
  // What a failing save has told the person, by note (`createSaveFailureTeller`); made on first use as well.
  let failureTellerMade: ReturnType<typeof createSaveFailureTeller> | null = null;
  const failureTeller = () => (failureTellerMade ??= createSaveFailureTeller());
  const saver = () => (made ??= createSaveCoordinator<MobileVault>({
    contextKey: (vault) => vault.vaultId,
    write: async (vault, path, text, revision) => {
      const key = JSON.stringify([vault.vaultId, path]);
      // The file went while the screen held unsaved text: nothing goes into
      // another note under its name (`goneUnder`, issue 209 H2).
      if (goneUnder.has(key)) throw new VaultFileNotFoundError(path);
      // One save, the desktop's own (`writeEditorSave` in @plainva/ui, stability
      // plan R6): no write of an unchanged text (finding 2026-10-08), the text in
      // the shape its file was read in and the disk's answer read back into the
      // editor's text, the chain's three-way merge, and a file that turned into
      // no text kept beside instead of written over (finding 2026-10-11).
      const base = editorBaseText.get(key);
      const outcome = await writeEditorSave({
        files: vault.files,
        path,
        text,
        base: base ?? null,
        persisted: lastPersistedText.get(key) ?? null,
        shape: editorTextShape.get(key) ?? DEFAULT_TEXT_SHAPE,
        kept: keptTexts.get(key) ?? null,
        keep: keepTextBeside,
      });
      if (outcome.kind === "unchanged") return;
      if (outcome.kind === "kept-beside") {
        // Typing that goes on is kept into the same copy — one copy for one buffer, the one the card points to.
        const { kept, earlier } = outcome;
        keptTexts.set(key, kept);
        // Nothing of this text is unsaved any more: it lies beside the file. The
        // merge base stays what editor and file last agreed on, as on the
        // desktop — should the file be text again by the next save, that save
        // brings all of the typing into it.
        lastPersistedText.set(key, text);
        noteConflict(path, kept.copy, vault.vaultId);
        try { await vault.reindexPaths([kept.copy]); } catch (error) { reportBackground("index:paths", error); /* a later index pass repairs the derived data */ }
        if (kept.copy !== earlier?.copy) toast.warning(i18n.t("dialogs.conflictSavedMsg", { path: kept.copy }));
        window.dispatchEvent(new CustomEvent("m-note-not-text", { detail: { vaultId: vault.vaultId, path, kept: kept.copy } }));
        return;
      }
      const { stored, session } = outcome;
      if (session) noteConflict(path, session.workingCopyPath, vault.vaultId, session);
      editorBaseText.set(key, text);
      lastPersistedText.set(key, stored);
      // The file took this text: a copy kept beside it before holds another.
      keptTexts.delete(key);
      try { await vault.reindexPaths([session?.workingCopyPath ?? path]); } catch (error) { reportBackground("index:paths", error); /* a later index pass repairs the derived data */ }
      window.dispatchEvent(new CustomEvent("m-editor-save-confirmed", { detail: { vaultId: vault.vaultId, path, input: text, stored, revision } }));
    },
    onSchedule: (vault, path, text, revision) => writeDraft(vault, path, text, revision),
    onSaved: (path, vault, revision) => {
      // Only up to the revision that was written: typing on while the save was in
      // flight journals a newer text, and that one has to survive.
      clearDraft(vault, path, revision);
      failureTeller().saved(JSON.stringify([vault.vaultId, path]));
      syncSoon();
    },
    // S5: a conflict is not a transient failure. The adapter has already written
    // the user's text to a `.CONFLICT` sibling; retrying writes another one every
    // backoff round, and none of them is anywhere on screen.
    // Nor is a note whose file vanished under the editor (issue 110, E9): the
    // adapter refuses to recreate it at its old place, and retrying cannot
    // change that. The text stays in the editor and the draft journal; the note
    // screen looks for the file and asks where the text goes.
    // (Asked by the error code: a vanished file is the adapter's FILE_NOT_FOUND.)
    // Nor is a file that is no text any more (NOT_TEXT_FILE): the adapter writes
    // no text over it, however often it is asked. The write above keeps the text
    // beside such a file; what still arrives here met the change between its
    // read and its write.
    // Everything else is tried again, at most about five minutes, then the
    // saver rests until the next edit or the app's return (`wake`). The rule
    // is the one both shells share (`saveRetry.ts`, @plainva/ui), the
    // coordinator's default.
    onError: (path, err, attempt, vault, _revision, retryIn) => {
      // A save for a runtime that was called off (an editor that typed while its vault closed): it ends at once
      // (`saveRetry.ts`), the text stays in the draft journal and is offered when the note opens again. Nothing to
      // say now — the vault on screen is another runtime by then, and this one's failure is none of its.
      if (isCalledOffError(err)) {
        console.warn(`[noteSaver] the save of ${path} was for a runtime that was called off; the text stays in the draft journal`);
        return;
      }
      if ((err as { code?: string } | null)?.code === "FILE_NOT_FOUND") {
        window.dispatchEvent(new CustomEvent("m-external-update", { detail: { path, vaultId: vault.vaultId } }));
        return;
      }
      if (["NOT_TEXT_FILE", "KEEP_BESIDE_FAILED"].includes((err as { code?: string } | null)?.code ?? "")) {
        // The text stays in the editor and the draft journal; the file stays as
        // the other program left it. Said in the words the screen uses for it.
        toast.warning(i18n.t("editor.notTextTitle"));
        return;
      }
      console.error(`[noteSaver] save failed for ${path} (attempt ${attempt})`, err);
      if (err instanceof ConflictError) {
        // An end state, shown as a banner at the note itself — not a toast that
        // fades before the user can act on it.
        noteConflict(path, err.conflictPath ?? conflictCopyPath(path), vault.vaultId);
        return;
      }
      // Said only while a try is really planned; once the saver rests, why. A
      // run of failures speaks once, however often the person pauses typing.
      const say = failureTeller().failed(JSON.stringify([vault.vaultId, path]), err, retryIn);
      if (say === "resting") toast.error(i18n.t("mobile.saveFailedWhy", { reason: saveFailureReason(err) }));
      else if (say === "retrying") toast.warning(i18n.t("mobile.saveRetry"));
    },
  }));
  return {
    schedule: (vault, path, text) => saver().schedule(vault, path, text),
    flush: (path, vault) => saver().flush(path, vault),
    flushAll: (vault) => saver().flushAll(vault),
    hasPending: (path, vault) => saver().hasPending(path, vault),
    pendingPaths: (vault) => saver().pendingPaths(vault),
    getRevision: (path, vault) => saver().getRevision(path, vault),
    withWriteLock: (path, vault, work) => saver().withWriteLock(path, vault, work),
    discard: (path, vault, upToRevision) => saver().discard(path, vault, upToRevision),
    wake: (vault) => saver().wake(vault),
  };
})();
