import { sameStoredValue, SignInLookupError } from "@plainva/core";
import { filesFreshnessOf, openFilesFreshness } from "./filesFreshness";
import type { FilesFreshness } from "@plainva/ui/filesFreshness";
import { clearMobileCommentWorker, setMobileCommentWorker } from "./commentWorker";
import type { DeletionJournal, DriveSyncTarget, SettingsOnlySync, SyncWorker } from "./syncModules";
// The sync's engine, the providers' targets and the encrypted workspace load with the first vault that syncs, not
// with the start: this module's functions are asked of every screen, its engine only of a vault that syncs
// (performance plan L5).
let syncModulesLoaded: typeof import("./syncModules") | null = null;
const syncModules = async () => (syncModulesLoaded ??= await loadPart(() => import("./syncModules")));
let workspaceModuleLoaded: typeof import("@plainva/core/workspace") | null = null;
const workspaceModule = async () => (workspaceModuleLoaded ??= await loadPart(() => import("@plainva/core/workspace")));
import {
  type ISyncTarget,
  type NameCollision,
  type NameCollisionAction,
  type NameCollisionCase,
  type NameTwinResolution,
  type ListingIncompleteInfo,
  type JournalCheckResult,
  DRIVE_DEFAULT_SCOPE,
} from "@plainva/core";
import type { WorkspaceObjectStore } from "@plainva/core/workspace";
import { assertEndpointConfirmedIn, isStepNoticeError, StepNoticeError, stepInterrupted, stepNotRun, waitForClosingSyncPlace, waitWithDeadline, confirmEndpointsIn, isEndpointConfirmedIn, syncLineText, formatListingReport, sayFirstSyncConflictCopies, logDiagnostic, getPlatformServices, type CloudAccountRecord, scaffoldVaultTemplate, toast, type VaultTemplateDefinition, type ServiceConnectionContext, ServiceCheckError, isServiceOff, bindSyncState, rootCreationAllowed, syncStateBindingFor, vaultSyncedBefore, type SyncStateBinding, type SyncStateBindingDecision, decideHeldFolder, encryptedRemoteFactFor, encryptedRemoteRetryDelay, encryptedRemoteSettingsPorts, heldFolderMessageKey, markEncryptedRemoteJoined, plainWorkspaceListed, settingsOnlyFolderCheck, workspaceDeparture, type EncryptedRemotePorts, reportingTo, readStoredSignIn, sayDriveRootBound } from "@plainva/ui";
import { assertEmptyRemoteVault, firstPullFailedAfter, isFirstPullPending as isCoreFirstPullPending } from "@plainva/core";
import { syncProviderSlot, type MobileSyncProvider } from "./syncSlot";
import type { StoredAccountToken } from "@plainva/ui";
import { authorizeNativeGoogle, forgetNativeGoogleTokens } from "./googleNativeAuthorization";
import i18n from "@plainva/ui/i18n";
import { keptDeletionsDiagnostic, keptDeletionsText, refusedChangesText, workspaceSyncFailureText, writeNewVault } from "@plainva/ui";
import { ensureVaultsFolder, sandboxNewVaultPorts } from "./newVaultWrite";
import { mobileSyncStart, storedProviderEndpoint, type MobileSyncStart } from "./fileSyncAccess";
import { readDriveDestination, readSyncRootFolder, writeSyncRootFolder } from "./syncRootFolder";
import { mConfirm } from "./mobileDialogs";
import { askMassDeletion as askMassDeletionWith, askSuspendedDeletions as askSuspendedDeletionsWith, type MassDeletionAnswers, type SuspendedDeletionAnswers, type SuspendedDeletionInfo } from "@plainva/ui";

/**
 * The mass-deletion question for either worker (plain sync, encrypted
 * workspace — release 0.9.0 A4), on the app's own sheet: the safe branch
 * has a name and carries the emphasis, dismissing it takes that branch.
 */
function askMassDeletion(worker: MassDeletionAnswers, info: { pendingDeletes: number; syncedTotal: number }): void {
  void askMassDeletionWith(worker, info, (question) => mConfirm({ ...question, danger: true }));
}

function askSuspendedDeletions(worker: SuspendedDeletionAnswers, info: SuspendedDeletionInfo): void {
  void askSuspendedDeletionsWith(worker, info, (question) => mConfirm({ ...question, danger: true }));
}
import { allowHttpOrigin, webdavFetch, webdavFetchCountedIn } from "../adapters/webdavHttp";
import { createContentRefResolver, mobileSyncUploader } from "../adapters/syncUpload";
import { fileBrokerTokenProvider, fileGrantProbe } from "./accountBroker";
import { rotateLegacyFileGrant } from "./accountGrantMigration";
import { CapacitorVaultAdapter } from "../adapters/CapacitorVaultAdapter";
import { applyTemplateSettingsTo, getMobileSettings } from "./mobileSettings";
import { MIN_SYNC_INTERVAL_SECONDS } from "./mobileSettingsScope";
import { reloadActiveMobileVault, renewAfterSyncGaveUp, runtimeOnScreen, transitionsSettled, type MobileVault } from "./vaultService";
import { registerLoadedSync } from "./loadedSync";
import { holdVaultSync, registerSyncHolds, vaultSyncHeld } from "./syncHolds";
import { vaultEntryName } from "./vaultEntryName";
import { enterMadeVault } from "./flowVault";
import { mobileSyncDeviceId, prepareMobileSettingsSync } from "./mobileSettingsSync";
import { notifyPulledFiles } from "./pulledFiles";
import { FILE_MOVED_EVENT, type FileMovedDetail } from "./fileMoved";
import { getMobileWorkspaceStatus, loadMobilePublicationRuntime, mobileDecommissionUnfinished } from "./mobileWorkspaceSecurity";
import {
  addVault,
  getActiveVaultEntry,
  getVaultEntry,
  newVaultId,
  updateVault,
} from "./vaultRegistry";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * A broker lookup that failed is no answer about the sign-in (finding
 * 2026-12-18). With a refresh token of its own the target goes on with it, as
 * before; without one, every token request says the lookup failed — which
 * the sync waits out — instead of running without a token and reading as
 * signed out.
 */
function lookupFailedProvider(error: unknown, ownRefreshToken: string | undefined): ((force: boolean) => Promise<string>) | undefined {
  if (ownRefreshToken) return undefined;
  return async () => { throw new SignInLookupError(error); };
}

/**
 * Mobile sync bootstrap (M3), mirroring the desktop wiring: the engine
 * pushes through the conflict-aware chain, the worker pulls through the
 * backup adapter, and every core guard (three-way merge, .CONFLICT,
 * mass-deletion brake) applies unchanged. Requires the native SQLite
 * queue, so sync is unavailable on the plain web dev server (same rule as
 * search).
 *
 * Isolation rework (M3.5): every connection owns a dedicated vault
 * container — connecting creates a fresh, EMPTY vault and pulls into it;
 * nothing from another vault is ever enqueued toward a provider. One
 * credential slot per vault id.
 *
 * Providers: WebDAV/Nextcloud and S3 (form-based) plus Google Drive,
 * OneDrive and Dropbox (system-browser OAuth via oauthService).
 */

const credKeyFor = syncProviderSlot;

export interface DriveMobileCredentials extends Pick<StoredAccountToken, "nativeGoogle" | "providerIdentity"> {
  clientId: string;
  /** Only for BYO desktop-type clients; Android OAuth clients have none. */
  clientSecret?: string;
  refreshToken: string;
  rootFolderName?: string;
  /**
   * What the consent actually GRANTED, as the provider reported it.
   *
   * Google ignores a requested scope on refresh and answers with the consent's
   * own set, so a token can never be widened later. Recording the request
   * instead of the grant is what let a Drive-only token be handed to the
   * calendar as if it covered it (finding 2026-08-19).
   */
  grantedScope?: string;
}

export interface OneDriveMobileCredentials {
  clientId: string;
  refreshToken: string;
  rootFolderName?: string;
  /** See `DriveMobileCredentials.grantedScope`. */
  grantedScope?: string;
}

export interface DropboxMobileCredentials {
  appKey: string;
  refreshToken: string;
  rootPath?: string;
}

export type { MobileSyncProvider } from "./syncSlot";


export type MobileSyncStatus = "off" | "idle" | "syncing" | "retrying" | "error";

interface SyncState {
  status: MobileSyncStatus;
  message: string | null;
  /** Set only on the encrypted-workspace "pair/recover this device" error so the
   *  UI can offer a deep-link into Security & Sharing (package F2). */
  errorKind?: "pair-required" | "workspace-integrity" | "authentication" | "signed-out" | "unconfirmed";
  /** With `unconfirmed`: the file address waiting for this phone's **Confirm** (F57). */
  confirmEndpoint?: string;
  /** Wall clock of the next attempt, with `retrying` only (round 3, R4). */
  retryAt?: number;
  /** Wall-clock stamp of the last cycle that finished cleanly (P5). */
  lastSyncAt: number | null;
  /** Cycle progress while syncing (package I: the desktop status-bar x/y). */
  progress: { current: number; total: number } | null;
  /** Last few error messages, newest first (package I transparency). */
  errorHistory: Array<{ at: number; message: string }>;
  /**
   * Paths the remote cannot tell apart — a decision, not a failure (finding
   * 2026-08-21). Held beside the status rather than inside its message: the
   * sync keeps working for every other file, and the card that explains this
   * needs the pairs, not a sentence.
   */
  collisions: readonly NameCollision[];
  /**
   * The same collisions as cases the card shows and acts on (finding
   * 2026-11-03): one per name, with what tells the copies apart.
   */
  collisionCases: readonly NameCollisionCase[];
  /**
   * Files with changes of this device that Google Drive no longer reports and
   * that could not be asked about by an id (D7): kept, named on the sync
   * screen, with "Upload again". Empty once the set is settled.
   */
  unverifiedFiles: readonly string[];
  /**
   * The remote listing contradicts itself (finding 2026-09-20): files it does
   * not carry were asked for one by one and exist. Facts for the sync screen —
   * nothing was deleted, and the way on is "check again". Null otherwise.
   */
  listingIncomplete: ListingIncompleteInfo | null;
  /** The remote folder of a vault that has synced before is gone (plan A4). */
  rootMissing: boolean;
  /**
   * The running worker's first pull: `false` until it finished, `true` after,
   * `null` with no worker. Until then an empty vault is still arriving, and
   * Home says so instead of offering a first note (O8, review 2026-11-17).
   */
  firstPullDone: boolean | null;
  /**
   * The first pull of this vault failed at least once since it was opened
   * here (third review of O8): Home then shows the vault as it is, and the
   * sync line says what is wrong. Kept by `setState` through core's
   * `firstPullFailedAfter`; a worker for another opened vault starts it afresh.
   */
  firstPullFailed: boolean;
  /** The worker's reason beside the status: `stalled` is the watchdog's notice, not a failure (fourth review of O8). */
  reason: string | null;
}

let state: SyncState = { status: "off", message: null, lastSyncAt: null, progress: null, errorHistory: [], collisions: [], collisionCases: [], unverifiedFiles: [], listingIncomplete: null, rootMissing: false, firstPullDone: null, firstPullFailed: false, reason: null };
const listeners = new Set<() => void>();
type MobileSyncWorker = {
  start(): void;
  stop(): void;
  stopAndDrain(): Promise<void>;
  triggerImmediate(): void;
  retryFailed(): void | Promise<void>;
  fullResync?: () => Promise<void>;
  /** One awaited cycle; only the encrypted-workspace worker offers it. */
  runNow?: () => Promise<void>;
  /** One settings push outside a cycle, before files go off (review finding 4). */
  pushSettingsNow?: () => Promise<"pushed" | "pending" | "held" | "failed" | void>;
  onStatusChange?: SyncWorker["onStatusChange"];
  onProgress?: SyncWorker["onProgress"];
  onFilesChanged?: SyncWorker["onFilesChanged"];
};
let worker: MobileSyncWorker | null = null;
/** The running vault's deletion journal (P1); null until a sync worker exists. */
let deletionJournal: DeletionJournal | null = null;

/** For the task reconciler: the journal of the vault the worker currently serves. */
export function currentDeletionJournal(): DeletionJournal | null {
  return deletionJournal;
}

type JournalChecker = (onProgress?: (done: number, total: number) => void) => Promise<JournalCheckResult>;
let journalChecker: JournalChecker | null = null;

/**
 * "Check deletion log" of the diagnostics screen (finding 2026-09-20): asks the
 * remote about every synced deletion entry and takes back the ones whose file
 * still exists. Null while no plain file sync runs — the encrypted workspace
 * worker keeps no such log.
 */
export function deletionLogChecker(): JournalChecker | null {
  return journalChecker;
}

function setState(next: {
  status: MobileSyncStatus;
  message: string | null;
  errorKind?: "pair-required" | "workspace-integrity" | "authentication" | "signed-out" | "unconfirmed";
  /** With `unconfirmed`: the file address waiting for this phone's **Confirm** (F57). */
  confirmEndpoint?: string;
  retryAt?: number;
  rootMissing?: boolean;
  reason?: string;
}): void {
  // Cut like the desktop's status line (`syncStatusStore.set`): the line, its
  // history and the diagnostics never carry what a parse failure quoted (review F-B1).
  if (next.message) next = { ...next, message: syncLineText(next.message) };
  const finished = state.status === "syncing" && next.status === "idle";
  // A temporary failure is recorded too: the surface stops shouting about it,
  // and that is exactly when the history has to keep the raw provider string —
  // otherwise "it fails sometimes" would have nothing behind it.
  const errorHistory =
    (next.status === "error" || next.status === "retrying") && next.message && next.message !== state.message
      ? [{ at: Date.now(), message: next.message }, ...state.errorHistory].slice(0, 5)
      : state.errorHistory;
  if (errorHistory !== state.errorHistory && next.message) logDiagnostic("sync", next.message);
  state = {
    ...next,
    lastSyncAt: finished ? Date.now() : state.lastSyncAt,
    progress: next.status === "syncing" ? state.progress : null,
    errorHistory,
    // Survives a status change: the pair is still there whether the cycle
    // succeeded or failed, and only the worker's next report clears it.
    collisions: state.collisions,
    collisionCases: state.collisionCases,
    // Raised and lowered by the worker's own report; a stopped sync has none.
    unverifiedFiles: next.status === "off" ? [] : state.unverifiedFiles,
    // Same rule: raised and lowered by the worker's own report, not by a status.
    listingIncomplete: next.status === "off" ? null : state.listingIncomplete,
    rootMissing: next.rootMissing ?? false,
    firstPullDone: next.status === "off" ? null : state.firstPullDone,
    // A folder held for pairing is a hold, not a failed pull (fourth review of O8).
    firstPullFailed: firstPullFailedAfter(state, next.status, next.reason ?? (next.errorKind === "pair-required" ? "encrypted-workspace" : null)),
    reason: next.reason ?? null,
  };
  for (const l of listeners) l();
}

/**
 * The opened vault the kept `firstPullFailed` belongs to — the instance, not
 * its id: switching to a vault or reloading it opens a new one and starts
 * afresh, while a restart of its sync (settings, a return to the app) keeps
 * the instance and with it the failure.
 */
let firstPullVault: object | null = null;

/** A worker exists for `vault`: its first pull begins; a failure of an earlier pull of the same opened vault stays. */
function beginFirstPull(vault: object): void {
  if (firstPullVault !== vault) {
    firstPullVault = vault;
    state = { ...state, firstPullFailed: false };
  }
  setFirstPullDone(false);
}

function setFirstPullDone(firstPullDone: boolean | null): void {
  if (state.firstPullDone === firstPullDone) return;
  state = { ...state, firstPullDone };
  for (const l of listeners) l();
}

/**
 * Whether the vault syncs and its first pull is running or about to start —
 * core's `isFirstPullPending`, the desktop asks the same. A first pull that failed
 * once is not "pending" again in this session: Home shows the vault as it is,
 * and the sync line says what broke.
 */
export function isFirstPullPending(s: Pick<SyncState, "status" | "firstPullDone" | "firstPullFailed" | "reason">): boolean {
  return isCoreFirstPullPending(s);
}

function setListingIncomplete(info: ListingIncompleteInfo | null): void {
  if (state.listingIncomplete === info) return;
  state = { ...state, listingIncomplete: info };
  for (const fn of listeners) fn();
}

function setProgress(progress: { current: number; total: number } | null): void {
  state = { ...state, progress };
  for (const l of listeners) l();
}

export function subscribeSyncStatus(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The cases the worker described (finding 2026-11-03); an empty list stays the same array. */
function setCollisionCases(collisionCases: readonly NameCollisionCase[]): void {
  if (collisionCases.length === 0 && state.collisionCases.length === 0) return;
  state = { ...state, collisionCases };
  for (const fn of listeners) fn();
}

const NO_FILES: readonly string[] = [];

function setUnverifiedFiles(unverifiedFiles: readonly string[]): void {
  if (unverifiedFiles.length === 0 && state.unverifiedFiles.length === 0) return;
  state = { ...state, unverifiedFiles: unverifiedFiles.length === 0 ? NO_FILES : unverifiedFiles };
  for (const fn of listeners) fn();
}

let unverifiedUploader: ((paths?: readonly string[]) => Promise<number>) | null = null;

/**
 * "Upload again" for the files Google Drive no longer reports (D7): null while
 * no plain file sync runs - the encrypted workspace worker has no such files.
 */
export function unverifiedFilesUploader(): ((paths?: readonly string[]) => Promise<number>) | null {
  return unverifiedUploader;
}

// The phone's production test run has no Drive to say "I no longer know this
// file": it hands the notice its facts through this seam, which exists in the
// e2e build only (`vite build --mode e2e`) and is dead code in every other.
if (import.meta.env.MODE === "e2e") {
  (globalThis as Record<string, unknown>).__plainvaFixtureUnverified = {
    set: (paths: readonly string[], upload?: (paths?: readonly string[]) => Promise<number>) => {
      unverifiedUploader = upload ?? null;
      setUnverifiedFiles(paths);
    },
  };
}

type NameTwinResolver = (action: NameCollisionAction) => Promise<NameTwinResolution>;
let nameTwinResolver: NameTwinResolver | null = null;

/**
 * The collision card's two actions for twin spellings (finding 2026-11-03):
 * null while no plain file sync runs - the encrypted workspace worker stores
 * no names, so it has no twins.
 */
export function nameCollisionResolver(): NameTwinResolver | null {
  return nameTwinResolver;
}

function setCollisions(collisions: readonly NameCollision[]): void {
  // Identity matters: the worker reports every cycle, and a fresh empty array
  // each time would re-render every subscriber twice a minute for nothing.
  const same =
    state.collisions.length === collisions.length &&
    state.collisions.every((c, i) => c.path === collisions[i].path && c.twin === collisions[i].twin);
  if (same) return;
  state = { ...state, collisions };
  for (const fn of listeners) fn();
}

export function getSyncStatus(): SyncState {
  return state;
}

export async function getStoredProvider(vaultId: string): Promise<MobileSyncProvider | null> {
  const store = getPlatformServices().credentials;
  const stored = await store.readSecret<MobileSyncProvider>(credKeyFor(vaultId));
  return stored && stored.provider ? stored : null;
}

export function syncPossible(v: MobileVault): boolean {
  return v.syncQueue !== null && v.syncRepo !== null;
}

/**
 * Starts the vault's sync for stored credentials; no-op without
 * credentials/queue. The ONE way a sync starts on the phone (second review of
 * plan "Verbinden", B2): every other path - a sign-in again, a password
 * change, a switch - stops what runs and calls this, so "Pause sync", files
 * off and a sign-out here are always asked. A guard test keeps it that way.
 */
export function startSyncIfConfigured(v: MobileVault): Promise<void> {
  // One start at a time: two callers (the app coming to the front, a switch
  // arriving) must not both get past the check below and start two workers.
  return inStartChain(() => startSyncDecided(v));
}

/**
 * The start after a vault opened (`useVaultBoot`). The same start: where a
 * step holds this vault's sync (`holdVaultSync`) it puts nothing in place,
 * and the step's last release starts it.
 */
export function startSyncAfterBoot(v: MobileVault): Promise<void> {
  // Opened before the chain, so a calendar cycle that ends while the start waits in it already waits too.
  const fresh = openFilesFreshness(v.vaultId);
  const started = inStartChain(() => startSyncDecided(v));
  // Decided: a start that built no file worker (no provider, files off, paused, held) has none to wait for.
  void started.then(() => fresh.settle(), () => fresh.settle());
  return started;
}

let startChain: Promise<void> = Promise.resolve();

/**
 * Every step that starts, or stops and starts again, runs here, one after
 * the other: a restart's stop, its decision and its start are ONE step (third
 * review, finding 4). A stop outside the chain ran while a start that had
 * already decided was still building its worker - the restart then found
 * nothing to stop, its own start found the new worker and left it, and the
 * vault synced its files although they had just been switched off.
 */
function inStartChain(step: () => Promise<void>): Promise<void> {
  const run = startChain.then(step);
  startChain = run.catch(() => undefined);
  return run;
}

/**
 * Counts the stops. A plain stop (pause, vault switch) does not wait in the
 * chain behind a start that may be waiting on the network; instead a start
 * that began before it puts nothing in place after it.
 */
let startGeneration = 0;

/**
 * Runtimes a decommission or lift has taken past its gate (`retireWorkspaceRuntime`): whatever follows — the step
 * failing, its reload put off or failing — none of them gets a sync again (review B2, round 11). The workspace they
 * carry in memory is half or wholly gone; their encrypted worker would write "joined" over the departure and work
 * on it. Only the vault opened anew syncs, as its own state has it. Where such a runtime stays on screen — its
 * step's reload failed — "Sync now", coming back and coming online open it anew, never the sync on it (review B2,
 * round 12, MG-3; `askHeldAgain`).
 */
const retiredWorkspaceRuntimes = new WeakSet<MobileVault>();

/** A decommission's gate opened on this runtime: it never gets a sync again (`retiredWorkspaceRuntimes`). */
export function retireWorkspaceRuntime(runtime: MobileVault): void {
  retiredWorkspaceRuntimes.add(runtime);
}

async function startSyncDecided(v: MobileVault): Promise<void> {
  // A step holds the vault's sync (`holdVaultSync`): nothing starts before its last release, which starts it. And
  // no worker is built for a runtime that is not the open one on screen — one a transition is leaving, one still
  // opening: that start belongs to the next one (the start after its boot, or the release, or `resumeOnScreen`).
  if (runtimeOnScreen() !== v) return;
  if (retiredWorkspaceRuntimes.has(v)) {
    // Its sync stays off until the vault opens anew; the status says so (paused), never the last word of its worker.
    // Held, so that the triggers that ask a held vault again open it anew (`askHeldAgain`).
    if (!worker && !settingsOnlySync) {
      held = { vaultId: v.vaultId, attempt: 0, reopen: v };
      setState({ status: "off", message: null });
    }
    return;
  }
  if (syncHeld(v.vaultId)) {
    sayHeld(v.vaultId);
    return;
  }
  if (worker || settingsOnlySync || !syncPossible(v)) return;
  const generation = startGeneration;
  watchFilesSwitch();
  const { decision, stored } = await decideStart(v);
  if (!decision.start || !stored) {
    // Standing still is no reason to forget what changes here (review finding
    // 4): a vault with a provider queues its changes while files are off, so
    // turning them on sends them. Its first-sync deferral stays - a cold index
    // must not queue every file as new before the first pull has looked.
    if (!decision.start && decision.queueLocalChanges) v.enableSyncEnqueue();
    else v.markFirstSyncComplete();
    setState(standingStatus(decision));
    return;
  }
  if (decision.settingsOnly) {
    await startSettingsOnly(v, stored, generation);
    return;
  }
  await startWorker(v, stored, generation);
}

/**
 * The one decision whether the vault's sync starts here, and with what.
 * "Off" and "configured but unreachable here" used to look the same, and the
 * second one is the one worth saying (finding 2026-08-19): the card reads the
 * registry, so it kept claiming a connection while nothing came through. A
 * paused vault is a decision, not a failure; one signed out on this phone
 * starts no worker at all (review of plan "Verbinden", finding 3).
 */
async function decideStart(v: MobileVault): Promise<{ decision: MobileSyncStart; stored: MobileSyncProvider | null }> {
  const entry = await getVaultEntry(v.vaultId);
  const filesOff = await filesOffForVault(v.vaultId);
  // A slot that could not be read is asked once more and then said as that,
  // never taken for no slot (finding 2026-12-18).
  const read = entry?.pausedHere ? { value: null } : await readStoredSignIn("files", () => getStoredProvider(v.vaultId));
  const stored = read.value;
  const unconfirmed = !(await isEndpointConfirmedIn(v.vaultId, storedProviderEndpoint(stored)));
  return { decision: mobileSyncStart({ pausedHere: entry?.pausedHere, filesOff, entryProvider: entry?.provider, stored, unconfirmed, unreadable: !!read.unreadable }), stored };
}

/** What the status says while nothing runs, as the decision has it. */
function standingStatus(decision: MobileSyncStart): Parameters<typeof setState>[0] {
  return decision.start ? { status: "off", message: null } : {
    status: decision.status,
    message: decision.messageKey ? i18n.t(decision.messageKey, decision.messageParams) : null,
    // Signed out on this phone: the vault screen leads to the sign-in (finding 3).
    ...(decision.signInNeeded ? { errorKind: "signed-out" as const } : {}),
    // An address this phone has not confirmed: the vault screen asks for Confirm, not a sign-in (review of F57, O3).
    ...(decision.confirmEndpoint ? { errorKind: "unconfirmed" as const, confirmEndpoint: decision.confirmEndpoint } : {}),
  };
}

/**
 * A start that a stop overtook while it showed "syncing" (the encrypted
 * workspace's join): the status goes back to what the decision says now, not
 * "syncing" for a worker that never came (fourth review, finding 3).
 */
async function settleCancelledStart(v: MobileVault): Promise<void> {
  if (worker || settingsOnlySync) return;
  setState(standingStatus((await decideStart(v)).decision));
}

/** Files switched off for the vault (plan "Verbinden", E3) - on every device, carried in the settings profile. */
async function filesOffForVault(vaultId: string): Promise<boolean> {
  const { loadCloudAccounts } = await loadPart(() => import("./cloudAccountsStore"));
  return (await loadCloudAccounts(vaultId).catch(() => [])).some((record) => record.services.files && isServiceOff(record, "files"));
}

/** The settings-only sync of a vault whose files are off (second review, B3). */
let settingsOnlySync: SettingsOnlySync | null = null;

/**
 * Files off for the vault: no file worker, but the settings profile keeps
 * travelling on the interval (second review, B3) - so "off" and "on", and
 * the calendar and mail switches made meanwhile, reach every device. Local
 * changes queue meanwhile (finding 4) and the first-sync deferral holds.
 */
/** The sync folder of what runs now (`detachSync` parks a closing runtime's end under it). */
let syncPlace: SyncStateBinding | null = null;

/**
 * Before a sync starts at its folder: never beside a runtime that closes at the same folder — another vault entry
 * on it, still draining (`waitForClosingSyncPlace`, text 8). Answers the folder, or null where it cannot be told;
 * false when a stop came meanwhile.
 */
async function waitForSyncPlace(v: MobileVault, p: MobileSyncProvider, generation: number): Promise<SyncStateBinding | null | false> {
  const signal = startsSignal;
  const place = await mobileSyncBinding(v, p).catch(() => null);
  // A stop called meanwhile ends the wait, and its notice (text 8) with it.
  if (place) await waitForClosingSyncPlace(place, { signal });
  return generation === startGeneration ? place : false;
}

/** Aborted by every stop (`startGeneration`): a start still waiting for its folder stops waiting. */
let startsAbort = new AbortController();
let startsSignal = startsAbort.signal;
function stopStarts(): void {
  startsAbort.abort();
  startsAbort = new AbortController();
  startsSignal = startsAbort.signal;
}

/**
 * Bound to a whole cloud drive (issue 231): said once per vault and session,
 * never changed by itself. Both starts say it - the file sync and the
 * settings-only one (review of 2026-12-28, F3: the file sync did not).
 */
function sayDriveRootOf(v: MobileVault, p: MobileSyncProvider): void {
  if (p.provider === "webdav") sayDriveRootBound(v.vaultId, p.creds.url, () => window.dispatchEvent(new CustomEvent("m-open-settings")));
}

async function startSettingsOnly(v: MobileVault, p: MobileSyncProvider, generation: number): Promise<void> {
  // The sync's modules load first (review of L5, 2026-11-25): between a check of the generation and what it guards
  // no load of a module may wait — a stop in that wait would let a stale start build its service.
  const sync = await syncModules();
  // Then the folder: never beside a runtime that still closes at it (text 8).
  const place = await waitForSyncPlace(v, p, generation);
  if (place === false) return;
  v.enableSyncEnqueue();
  if (p.provider === "webdav") void allowHttpOrigin(p.creds.url);
  else if (p.provider === "s3") void allowHttpOrigin(p.creds.endpoint);
  const rawTarget = await buildTarget(p, credKeyFor(v.vaultId), v.vaultId, undefined, v.countRequest);
  sayDriveRootOf(v, p);
  // The profile is plain text: it never goes next to a workspace this device
  // has not joined (R8) - the same gate as the file worker's, before the
  // target is used for anything.
  if (await holdForEncryptedRemote(v, p, rawTarget, generation)) return;
  const { target, runner } = await prepareMobileSettingsSync(v, p, rawTarget);
  if (worker || settingsOnlySync || generation !== startGeneration) return;
  // No listing shows a genesis here: one look per session, never one per run.
  const sessionCheck = v.workspaceRuntime ? undefined : await mobileSettingsOnlyCheck(v, p, rawTarget).catch(() => undefined);
  syncPlace = place;
  settingsOnlySync = new sync.SettingsOnlySync(runner, target, v.belowChain, syncIntervalMs(), undefined, sessionCheck, () => {
    setState({ status: "error", message: i18n.t("workspaceSecurity.mobilePairRequired"), errorKind: "pair-required" });
  });
  settingsOnlySync.start();
  setState({ status: "off", message: null });
}

let filesSwitchWatched = false;

/**
 * Files switched off or on for the vault - on this phone, or on another device
 * and arriving with the settings profile (second review, B3): the sync starts
 * again in the other mode. What stands still on purpose (paused, signed out)
 * is left alone; `startSyncIfConfigured` decides.
 */
function watchFilesSwitch(): void {
  if (filesSwitchWatched || typeof window === "undefined") return;
  filesSwitchWatched = true;
  void loadPart(() => import("./cloudAccountsStore")).then(({ CLOUD_ACCOUNTS_EVENT }) => {
    window.addEventListener(CLOUD_ACCOUNTS_EVENT, () => {
      void followFilesSwitch().catch((e) => console.error("[sync] following the files switch failed", e));
    });
  });
}

/**
 * In the chain, like the start it may have to undo: a switch that arrives
 * while a start is still building its worker is looked at once that start is
 * done, not dismissed because nothing runs yet (third review, finding 4).
 */
function followFilesSwitch(): Promise<void> {
  return inStartChain(async () => {
    if (!worker && !settingsOnlySync) return;
    // The sync that runs is the vault on screen's: the restart is for that runtime.
    const v = runtimeOnScreen();
    // A step holds this vault's sync: it starts it with its last release, in the mode the files have then.
    if (!v || syncHeld(v.vaultId)) return;
    const off = await filesOffForVault(v.vaultId);
    if ((off && worker) || (!off && settingsOnlySync)) {
      const renewed = await stopAndDrainNow(v);
      if (renewed === LEFT) return;
      await startSyncDecided(renewed ?? v);
    }
  });
}

/** Stops what runs for the active vault and starts it again, decided as `startSyncIfConfigured` decides - one step. */
export function restartSyncIfActive(vaultId: string): Promise<void> {
  return inStartChain(async () => {
    const v = runtimeOnScreen();
    // A step holds the vault's sync: a restart stops nothing and starts nothing — the step's last release starts it.
    if (v?.vaultId !== vaultId || syncHeld(vaultId)) return;
    const renewed = await stopAndDrainNow(v);
    if (renewed === LEFT) return;
    await startSyncDecided(renewed ?? v);
  });
}

/** Human-readable vault name for a fresh connection. */
function providerVaultName(p: MobileSyncProvider): string {
  switch (p.provider) {
    case "webdav": {
      try {
        return `WebDAV · ${new URL(p.creds.url).hostname}`;
      } catch {
        return "WebDAV";
      }
    }
    case "s3":
      return `S3 · ${p.creds.bucket}`;
    case "drive":
      return `Google Drive · ${p.creds.rootFolderName || "Plainva"}`;
    case "onedrive":
      return `OneDrive · ${p.creds.rootFolderName || "Plainva"}`;
    default:
      return `Dropbox · ${p.creds.rootPath || "/"}`;
  }
}

/**
 * Creates a fresh, EMPTY vault container for this connection, stores the
 * credentials under its slot and switches to it — the first cycle pulls
 * the remote content into the new vault. Files from other vaults are
 * never enqueued (isolation requirement, maintainer 2026-07-10).
 */
export async function connectProvider(
  v: MobileVault,
  p: MobileSyncProvider,
  selectedContext?: ServiceConnectionContext,
  /** Runs once the slot exists and before the vault is listed (account sign-in plan K4b); a failure leaves no vault. */
  adopt?: VaultSignInAdopter,
): Promise<void> {
  if (!syncPossible(v)) throw new Error("sync requires the native SQLite queue");
  const { connectionContextFor } = await loadPart(() => import("./connectQueue"));
  const context = selectedContext ?? await connectionContextFor("files");
  if (context?.runId) {
    const { connectAccountFiles } = await loadPart(() => import("./accountVaultTransfer"));
    await connectAccountFiles(v, p, context, () => buildTarget(p, null, undefined, context), providerVaultName(p));
    return;
  }
  const id = newVaultId();
  // No probe here (R8): the new vault's first listing shows a workspace's
  // genesis before its worker writes anything, and records it.
  // Typed here for this vault: its address counts as confirmed (F57).
  await confirmEndpointsIn(id, [storedProviderEndpoint(p)]);
  await getPlatformServices().credentials.writeSecret(credKeyFor(id), p);
  await adoptAndList(id, adopt, () => addVault({ id, name: providerVaultName(p), provider: p.provider }));
  // Offered instead of taken while something else's unsaved input is on screen
  // (`flowVault.ts`): the vault is connected either way.
  await enterMadeVault(id);
}

/**
 * "New vault with an online service" (2026-07-13): like connectProvider, but
 * the chosen structure template is scaffolded into the fresh container BEFORE
 * the vault becomes active — the worker only starts after switchVault, so no
 * cycle can observe a half-written structure. Against the (new, empty) cloud
 * folder the first pull is empty and `enqueueLocalOnlyFiles` uploads the
 * scaffold (the same first-sync path a filled local vault always takes).
 */
export async function createProviderVault(
  v: MobileVault,
  p: MobileSyncProvider,
  opts: { template: VaultTemplateDefinition | null; vaultName: string; subfoldersHeading: string },
  adopt?: VaultSignInAdopter,
): Promise<void> {
  if (!syncPossible(v)) throw new Error("sync requires the native SQLite queue");
  if (p.provider === "webdav") await allowHttpOrigin(p.creds.url);
  else if (p.provider === "s3") await allowHttpOrigin(p.creds.endpoint);
  // A creation check has no vault identity yet: use exactly the selected
  // destination, never a root left in the settings by an earlier probe.
  await assertEmptyRemoteVault(await buildTarget(p, null));
  const id = newVaultId();
  const root = `vaults/${id}`;
  const adapter = new CapacitorVaultAdapter(root);
  if (await adapter.exists("")) throw new Error("Vault container already exists");
  await ensureVaultsFolder();
  // The whole attempt, sign-in included: what a failed one wrote into its
  // container is taken back, and nothing of it stays unregistered (fourth
  // review of O8 — the desktop's twin is OnlineVaultSetup).
  await writeNewVault(root, sandboxNewVaultPorts, async (track) => {
    await adapter.initialize();
    await scaffoldVaultTemplate({
      adapter: track(adapter),
      isNewVault: true,
      template: opts.template,
      vaultName: opts.vaultName,
      subfoldersHeading: opts.subfoldersHeading,
      // Made for this new cloud folder: the template is what it is to hold.
      recordStarter: false,
    });
    await confirmEndpointsIn(id, [storedProviderEndpoint(p)]);
    await getPlatformServices().credentials.writeSecret(credKeyFor(id), p);
    // Listed inside the attempt: a vault entry that cannot be written takes the sign-in, the slot and the container back.
    await adoptAndList(id, adopt, () => addVault({ id, name: providerVaultName(p), provider: p.provider }));
  }, { makeFolder: true });
  // The template's settings are the new vault's own: written into it now, they
  // are there whether it opens at once or waits at its offer (`flowVault.ts`)
  // — and an app that ends in between loses nothing.
  await applyTemplateSettingsTo(id, opts.template?.settings);
  await enterMadeVault(id);
}

/** Makes a new vault's Google or Microsoft sign-in a card; hands back how to take that again (fifth review of O8). */
export type VaultSignInAdopter = (vaultId: string) => Promise<(() => Promise<void>) | undefined | void>;

/**
 * Hands a new vault's sign-in to its card, then lists the vault. Whatever of
 * the two fails, nothing stays that no vault entry points to (fifth review of
 * O8): the sign-in takes back the grant and the card it made, and the slot
 * goes. A part that cannot be taken back is reported, never swallowed; the
 * first error is the one thrown.
 */
export async function adoptAndList(vaultId: string, adopt: VaultSignInAdopter | undefined, list: () => Promise<void>): Promise<void> {
  let undo: (() => Promise<void>) | undefined | void;
  try {
    undo = adopt ? await adopt(vaultId) : undefined;
    await list();
  } catch (error) {
    if (undo) await undo().catch(reportingTo("signin:take-back"));
    await getPlatformServices().credentials.removeSecret(credKeyFor(vaultId)).catch(reportingTo("credentials:forget"));
    throw error;
  }
}

/**
 * "Pause sync" on the account's files page (plan "Verbinden", V3): the
 * person's own pause, on this phone only - the desktop keeps it under its own
 * key too (`filesSwitch.ts`). Only the person ends it: no sign-in, password
 * change or switch does (second review, B4). The flag older versions wrote
 * for "Trennen" (`paused`) becomes this one when the registry is read.
 */
export async function pauseSyncHere(vaultId: string): Promise<void> {
  await updateVault(vaultId, { pausedHere: true });
  if ((await getActiveVaultEntry()).id === vaultId) {
    stopSync();
    setState({ status: "off", message: null });
  }
}

/** Ends the person's own pause; restarts the sync when the vault is active. */
export async function resumeSyncHere(vaultId: string): Promise<void> {
  await updateVault(vaultId, { pausedHere: false });
  await restartSyncIfActive(vaultId);
}

/**
 * Re-authorize an EXISTING vault after its OAuth refresh token died
 * (revoked/rotated away). Unlike connectProvider it never mints a new vault:
 * it merges the fresh token into the vault's stored credentials (keeping its
 * cloud folder), un-pauses it, and restarts the worker when it is active — so
 * a dead token is fixed in place instead of forcing delete + re-create.
 */
export async function reauthorizeVault(vaultId: string, fresh: MobileSyncProvider): Promise<void> {
  const existing = await getStoredProvider(vaultId);
  let merged: MobileSyncProvider = fresh;
  if (existing && existing.provider === fresh.provider) {
    if (fresh.provider === "drive" && existing.provider === "drive") {
      merged = { provider: "drive", creds: { ...existing.creds, clientId: fresh.creds.clientId, clientSecret: fresh.creds.clientSecret, refreshToken: fresh.creds.refreshToken } };
    } else if (fresh.provider === "onedrive" && existing.provider === "onedrive") {
      merged = { provider: "onedrive", creds: { ...existing.creds, clientId: fresh.creds.clientId, refreshToken: fresh.creds.refreshToken } };
    } else if (fresh.provider === "dropbox" && existing.provider === "dropbox") {
      merged = { provider: "dropbox", creds: { ...existing.creds, appKey: fresh.creds.appKey, refreshToken: fresh.creds.refreshToken } };
    }
  }
  await getPlatformServices().credentials.writeSecret(credKeyFor(vaultId), merged);
  // Through the one start: a sign-in never undoes "Pause sync" or files off (second review, B2/B4).
  await restartSyncIfActive(vaultId);
}

/**
 * Hands the file sync over to the account broker: the per-service refresh token
 * is emptied, and the worker restarts so the target picks up the broker-backed
 * access-token provider. Called after a union consent (accountLogin) — a copy
 * left behind here would keep refreshing on the side, which is exactly the
 * arrangement that let one service go stale while another stayed alive.
 */
export async function switchProviderToAccountBroker(
  vaultId: string,
  record: CloudAccountRecord,
  clientId: string,
  /**
   * The one sign-in (account sign-in plan K4) may have used another access of
   * this device than the slot names: the slot then takes the new client, so it
   * names the sign-in that serves it instead of refusing as "changed".
   */
  adopt?: { clientSecret?: string },
): Promise<void> {
  if (!record.services.files) return;
  const files = record.services.files;
  // A step on the vault's sign-in: its sync is held from before the first write to the slot to the last, and what
  // runs of it is stopped first — no cycle signs in with a slot half handed over.
  await withVaultSyncStopped(vaultId, async () => {
    const stored = await getStoredProvider(vaultId);
    if (!stored || stored.provider !== files.provider
      || (stored.provider !== "drive" && stored.provider !== "onedrive") || (!adopt && stored.creds.clientId !== clientId)) throw new Error(i18n.t("cloudAccounts.loginBindingChanged"));
    const existing: MobileSyncProvider = adopt && stored.creds.clientId !== clientId
      ? (stored.provider === "drive"
        ? { provider: "drive", creds: { ...stored.creds, clientId, clientSecret: adopt.clientSecret ?? "", refreshToken: "", nativeGoogle: undefined } }
        : { provider: "onedrive", creds: { ...stored.creds, clientId, refreshToken: "" } })
      : stored;
    if (existing !== stored) await getPlatformServices().credentials.writeSecret(credKeyFor(vaultId), existing);
    const probe = await fileGrantProbe(vaultId, record.id, existing.provider === "drive" ? "google" : "microsoft", existing.creds);
    await probe.getAccessToken();
    if (!sameStoredValue(await getStoredProvider(vaultId), existing)) throw new Error(i18n.t("cloudAccounts.loginBindingChanged"));
    // Password- or key-based providers have nothing to hand over.
    if (existing.provider === "drive" || existing.provider === "onedrive") await rotateLegacyFileGrant(credKeyFor(vaultId), existing.provider, existing.creds, "");
  });
  // The hold's release starts the sync through the one start: a sign-in never undoes "Pause sync" or files off
  // (second review, B2/B4).
}

/**
 * Takes the files of a removed account out of the vault on this phone
 * (review of plan "Verbinden", finding 5a): the worker stops, the stored
 * sign-in goes - as the desktop clears its sync slots - and the vault stays,
 * with its notes, as a vault without a provider. A pause would have kept the
 * password on the phone and let a later "resume" sync again for an account
 * the vault no longer has.
 */
export async function disconnectFiles(vaultId: string): Promise<void> {
  // A step on the vault's sign-in: the vault's sync is held from here to the end, and what runs of it is stopped —
  // nothing of it starts again for an account the vault no longer has.
  await withVaultSyncStopped(vaultId, async () => {
    if (runtimeOnScreen()?.vaultId === vaultId) setState({ status: "off", message: null });
    // The queue and the per-file records stay: they belong to the folder, not the
    // account, and the next file sync keeps them for the same folder and drops
    // them for another (third review, finding 1). The desktop does the same.
    await purgeCredentials(vaultId);
    await updateVault(vaultId, { provider: undefined, pausedHere: false });
  });
}

/**
 * Binds the vault's sync queue and per-file records to the target about to
 * start (third review, finding 1): the same folder keeps both, another drops
 * both - before the worker can push or compare anything. The rule is shared
 * with the desktop (`bindSyncState`).
 */
/** The folder a vault syncs with, in the form both shells compare. */
async function mobileSyncBinding(v: MobileVault, p: MobileSyncProvider): Promise<SyncStateBinding> {
  const records = await loadVaultCloudAccounts(v.vaultId);
  const identity = records.find((record) => record.services.files?.provider === p.provider)?.verifiedProviderIdentity;
  return syncStateBindingFor({
    provider: p.provider,
    webdav: p.provider === "webdav" ? { url: p.creds.url, user: p.creds.user } : undefined,
    s3: p.provider === "s3" ? { endpoint: p.creds.endpoint, bucket: p.creds.bucket, prefix: p.creds.prefix } : undefined,
    folder: p.provider === "drive"
      ? await readDriveDestination(v.vaultId, p)
      : p.provider === "onedrive" || p.provider === "dropbox" ? { path: await readSyncRootFolder(v.vaultId, p.provider, p) } : undefined,
    identity,
  });
}

/**
 * Whether this vault sits on an encrypted workspace it has not joined (R8
 * follow-up): kept in the settings, beside the sync binding and outside the
 * records a reset clears.
 */
export async function mobileEncryptedRemotePorts(vaultId: string): Promise<EncryptedRemotePorts> {
  return encryptedRemoteSettingsPorts(await getPlatformServices().loadSettings(), vaultId);
}

/** Asked by the plain worker only when its listing shows a genesis (R8). */
async function mobileWorkspaceListed(v: MobileVault, p: MobileSyncProvider) {
  return plainWorkspaceListed({ ports: await mobileEncryptedRemotePorts(v.vaultId), binding: await mobileSyncBinding(v, p) });
}

/** The settings-only sync's one look at the folder per session (R8). */
async function mobileSettingsOnlyCheck(v: MobileVault, p: MobileSyncProvider, target: ISyncTarget) {
  return settingsOnlyFolderCheck({ ports: await mobileEncryptedRemotePorts(v.vaultId), binding: await mobileSyncBinding(v, p), provider: p.provider, target });
}

/**
 * The vault the start is held for, and how often in a row (R8, review point 5):
 * per vault, and forgotten on every stop and switch. `reopen`: the runtime is
 * no valid one any more (past a decommission's gate) — asked again, it is
 * opened anew.
 */
let held: { vaultId: string; attempt: number; reopen?: MobileVault } | null = null;

/**
 * A held vault is asked again at once: "Sync now", the foreground sync, coming online. A runtime past a
 * decommission's gate still on screen (its step's reload failed) is not given a sync: it is opened anew (review B2,
 * round 12, MG-3) — unless something holds the vault's sync, a step still at work or a reload that waits behind
 * someone's input: theirs is the reload. A trigger is no surface that typed: input on any surface, the Security
 * area's recovery or invite code included, puts the reload off behind its notice (review B2, round 13, SP-1).
 */
function askHeldAgain(): boolean {
  if (worker || settingsOnlySync || !held) return false;
  const vaultId = held.vaultId;
  const reopen = held.reopen;
  if (reopen) {
    // Only that very runtime is reloaded, checked at the reload's turn (`reloadActiveMobileVault` with `runtime`).
    if (!vaultSyncHeld(vaultId)) {
      void reloadActiveMobileVault(undefined, { runtime: reopen }).catch((e: unknown) => console.error("[sync] opening the vault anew failed", e));
    }
    return true;
  }
  held = { vaultId, attempt: 0 };
  void restartSyncIfActive(vaultId);
  return true;
}
if (typeof window !== "undefined") window.addEventListener("online", () => { askHeldAgain(); });

/**
 * The gate before the plain sync (R8). Costs a vault that knows nothing about
 * its folder one local read: its worker starts as before, and its listing is
 * the probe. Only a vault that knows something - and a member without its keys
 * - is held, and only for it is the genesis read. Never rejects. A store that
 * cannot be read is "nothing known" for a vault without a workspace in memory;
 * a runtime with one is held and asked again by itself (review B2, round 12).
 */
async function holdForEncryptedRemote(v: MobileVault, p: MobileSyncProvider, rawTarget: ISyncTarget, generation: number, mark: FilesFreshness | null = null): Promise<boolean> {
  try {
    const ports = await mobileEncryptedRemotePorts(v.vaultId);
    // A decommission (or a lift) that passed its gate and stopped (review B2, rounds 8 to 10): never a sync on it —
    // held, and said, until the person finishes it in the Security area. Asked first, before the workspace a runtime
    // still carries in memory: past the gate that runtime is no valid one any more, and its encrypted worker never
    // runs again on a workspace half gone. Only that fact holds it, never leftovers.
    const leaving = await mobileDecommissionUnfinished(v.vaultId).catch(() => "unreadable" as const);
    // Whether a runtime with a workspace in memory still has its status (`unreadable` where the store fails).
    const carried = v.workspaceRuntime ? await getMobileWorkspaceStatus(v.vaultId).then((s) => s, () => "unreadable" as const) : null;
    if (leaving === "unreadable" || carried === "unreadable") {
      // The store does not answer (review B2, round 12). A runtime with a workspace in memory is held — its status or
      // the fact of a gate may be gone, and the encrypted worker must not run on a workspace half gone — and asked
      // again by itself, as a folder that waits is (`encryptedRemoteRetryDelay`), and at "Sync now", coming back and
      // coming online. Any other vault is "nothing known", as before: its folder's own gate and the plain worker's
      // listing guard what is beyond.
      if (v.workspaceRuntime) {
        const attempt = held?.vaultId === v.vaultId ? held.attempt : 0;
        held = { vaultId: v.vaultId, attempt: attempt + 1 };
        setState({ status: "error", message: null });
        // Asked again by itself: a file sync may follow, so the write-back waits for it (to the cap at most).
        mark?.expectFiles();
        const delay = encryptedRemoteRetryDelay(attempt);
        encryptedRemoteRetry = setTimeout(() => {
          encryptedRemoteRetry = null;
          if (generation === startGeneration) void restartSyncIfActive(v.vaultId);
        }, delay);
        return true;
      }
    } else if (leaving) {
      held = { vaultId: v.vaultId, attempt: 0 };
      mark?.noFiles();
      setState({ status: "error", message: i18n.t(leaving === "lift" ? "workspaceSecurity.liftUnfinished" : "workspaceSecurity.decommissionUnfinished"), errorKind: "pair-required" });
      return true;
    }
    // A runtime that carries a workspace whose status went after it opened (the start loads the workspace only with
    // its status) is past a decommission's gate, finished or not (review B2, round 11, SP-A): never its encrypted
    // worker, and never "joined" over the departure. Only the vault opened anew syncs, as its own state has it — the
    // step that took it past the gate opens it anew.
    if (v.workspaceRuntime && carried === null) {
      // Asked again, it is opened anew (`askHeldAgain`), also where no step retired it (review B2, round 12, H-3).
      held = { vaultId: v.vaultId, attempt: 0, reopen: v };
      mark?.noFiles();
      setState({ status: "off", message: null });
      return true;
    }
    if (v.workspaceRuntime) {
      // A member with its keys: the encrypted worker runs. The knowledge stays.
      await markEncryptedRemoteJoined(ports, workspaceDeparture(v.workspaceRuntime).workspace);
      held = null;
      return false;
    }
    // A member without its keys - locked, or the key went with a reinstall:
    // the desktop's locked and key-missing branch. Never the plain sync.
    const status = await getMobileWorkspaceStatus(v.vaultId).catch(() => null);
    if (status) {
      await markEncryptedRemoteJoined(ports);
      held = { vaultId: v.vaultId, attempt: 0 };
      mark?.noFiles();
      setState({ status: "error", message: i18n.t(status.phase === "locked" ? "workspaceSecurity.lockedMessage" : "workspaceSecurity.keyBundleMissingMessage"), errorKind: "pair-required" });
      return true;
    }
    const binding = await mobileSyncBinding(v, p);
    const fact = await encryptedRemoteFactFor(ports, binding);
    if (!fact) {
      held = null;
      return false;
    }
    const verdict = await decideHeldFolder({ ports, binding, fact, provider: p.provider, readGenesis: (path) => rawTarget.download(path) });
    if (verdict.kind === "plain" || verdict.kind === "root-missing") {
      held = null;
      return false;
    }
    const attempt = held?.vaultId === v.vaultId ? held.attempt : 0;
    held = { vaultId: v.vaultId, attempt: attempt + 1 };
    if (verdict.kind === "waiting") {
      // A file sync runs once the folder is confirmed: the write-back waits for it (to the cap at most).
      mark?.expectFiles();
      // A calm wait with its reason, never a red error for a retry.
      const delay = encryptedRemoteRetryDelay(attempt);
      setState({ status: "retrying", message: i18n.t(heldFolderMessageKey(verdict)), errorKind: "pair-required", retryAt: Date.now() + delay });
      encryptedRemoteRetry = setTimeout(() => {
        encryptedRemoteRetry = null;
        if (generation === startGeneration) void restartSyncIfActive(v.vaultId);
      }, delay);
    } else {
      // Held for good: no file sync to wait for.
      mark?.noFiles();
      setState({ status: "error", message: i18n.t(heldFolderMessageKey(verdict)), errorKind: "pair-required" });
    }
    return true;
  } catch (error) {
    // Nothing in the gate stops a start.
    console.warn("[sync] the encrypted-workspace gate failed; starting as before", error);
    return false;
  }
}

let encryptedRemoteRetry: ReturnType<typeof setTimeout> | null = null;

async function bindMobileSyncState(v: MobileVault, p: MobileSyncProvider): Promise<SyncStateBindingDecision> {
  const binding = await mobileSyncBinding(v, p);
  const store = await getPlatformServices().loadSettings();
  const key = `syncStateBinding_${v.vaultId}`;
  return bindSyncState({
    load: async () => (await store.get<SyncStateBinding>(key)) ?? null,
    save: async (next) => { await store.set(key, next); await store.save(); },
    clear: async () => { await v.syncQueue?.clearAll(); await v.syncRepo?.clearAll(); },
  }, binding);
}

/** Whether the vault synced before, read before the binding so a reset cannot hide it; the registry keeps it. */
async function mobileSyncedBefore(v: MobileVault): Promise<boolean> {
  return vaultSyncedBefore({
    recorded: async () => (await getVaultEntry(v.vaultId))?.syncedBefore === true,
    record: () => markMobileSyncedBefore(v.vaultId),
    confirmedRemoteFiles: async () => (await v.syncRepo?.hasConfirmedRemoteFiles()) ?? false,
  });
}

async function markMobileSyncedBefore(vaultId: string): Promise<void> {
  if ((await getVaultEntry(vaultId))?.syncedBefore === true) return;
  await updateVault(vaultId, { syncedBefore: true });
}

async function loadVaultCloudAccounts(vaultId: string): Promise<CloudAccountRecord[]> {
  const { loadCloudAccounts } = await loadPart(() => import("./cloudAccountsStore"));
  return loadCloudAccounts(vaultId).catch(() => []);
}

/**
 * Pushes the settings profile once, before files go off for the vault (plan
 * "Verbinden", E3; review finding 4): the switch travels in the profile, which
 * only the running worker carries. The desktop does the same in
 * `setAccountServiceOff`.
 */
export async function pushSettingsNow(): Promise<"pushed" | "pending" | "held" | "failed" | "none"> {
  // "pending": no clean listing this session yet - the first clean cycle, or
  // the settings-only sync that follows once files are off, sends it (R8).
  if (worker) return (await worker.pushSettingsNow?.()) || "none";
  if (settingsOnlySync) return settingsOnlySync.pushSettingsNow();
  return "none";
}

/** Final credential cleanup when a vault is deleted. */
export async function purgeCredentials(vaultId: string): Promise<void> {
  await getPlatformServices().credentials.removeSecret(credKeyFor(vaultId));
}

/**
 * True when nothing is still on its way in: either the vault has no sync target
 * at all, or its first full cycle has landed. The task reconciler gates note
 * CREATION on this (mobile matters more than desktop here — a freshly connected
 * container fills up over minutes, and a task whose note has not arrived yet
 * would be imported as a new one).
 */
let firstCycleSettled = true;

export function firstSyncSettled(): boolean {
  return firstCycleSettled;
}

/**
 * The sync the quarantine list can ask for a "check again" (finding
 * 2026-09-03): a trigger always, an awaited cycle where the worker promises
 * one. Read at call time - the worker is swapped when the vault changes.
 */
export function quarantineSync(): { trigger(): void; runNow?(): Promise<void> } {
  return {
    trigger: () => worker?.triggerImmediate(),
    runNow: worker?.runNow ? () => worker!.runNow!() : undefined,
  };
}

export function syncNow(): void {
  // A held vault: the gate asks again at once (R8).
  if (askHeldAgain()) return;
  // Full resync, not a bare cursor cycle: brand-new remote files only arrive
  // through a listing, and pushes parked in manual-intervention/backoff after
  // repeated failures must be revived by the user's explicit action — mobile
  // has no other button that would (2026-07-16). fullResync = reset stuck
  // queue ops + drop the cursor + immediate cycle.
  if (worker?.fullResync) void worker.fullResync().catch((e) => console.error("[sync] resync failed", e));
  else { void worker?.retryFailed(); worker?.triggerImmediate(); }
}

let lastForegroundSyncAt = 0;

/**
 * Sync on app start / return-to-foreground, throttled to once per minute so
 * frequent app switching can't loop. A full resync also revives stuck pushes,
 * so the user no longer has to trigger a sync by hand after opening the app.
 */
export function foregroundSync(): void {
  if (!worker) { askHeldAgain(); return; }
  const now = Date.now();
  if (now - lastForegroundSyncAt < 60_000) return;
  lastForegroundSyncAt = now;
  if (worker.fullResync) void worker.fullResync().catch((e) => console.error("[sync] foreground resync failed", e));
  else { void worker.retryFailed(); worker.triggerImmediate(); }
}

let kickTimer: ReturnType<typeof setTimeout> | null = null;

/** Debounced push kick after local edits — no waiting for the 30 s tick. */
export function syncSoon(): void {
  if (!worker) return;
  if (kickTimer) clearTimeout(kickTimer);
  kickTimer = setTimeout(() => {
    kickTimer = null;
    worker?.triggerImmediate();
  }, 2000);
}

export function stopSync(): void {
  startGeneration += 1;
  stopStarts();
  syncPlace = null;
  if (encryptedRemoteRetry) { clearTimeout(encryptedRemoteRetry); encryptedRemoteRetry = null; }
  held = null;
  clearMobileCommentWorker();
  worker?.stop();
  worker = null;
  setFirstPullDone(null);
  settingsOnlySync?.stop();
  settingsOnlySync = null;
  deletionJournal = null;
  journalChecker = null;
  nameTwinResolver = null;
  unverifiedUploader = null;
}


/** The workers a close detached (`detachSync`): what they report while they drain is no longer the sync on screen. */
const detachedWorkers = new WeakSet<object>();

/**
 * The sync of the vault that closes, taken off at once — synchronously, as
 * the close begins: its worker, its settings-only sync and its comment
 * worker are no longer the app's, a start begun before puts nothing in
 * place, and their clocks are stopped. Answers the drain, which the close
 * runs once its saves have landed (`settleBeforeClosing`).
 *
 * So the sync belongs to the runtime it started for. A close that goes on
 * while a save still hangs leaves nothing behind that would keep the next
 * vault's sync from starting (`startSyncDecided` sees no worker), and the
 * drain, however late it comes, reaches only the workers it took — never the
 * next vault's.
 */
export function detachSync(): DetachedSync {
  return takeSync(true);
}

// A close in vaultService takes the sync off at once, before it waits for anything — which a lazily loaded module
// cannot be asked for: the sync registers its detach there as it loads (performance plan L5).
registerLoadedSync({ detachSync });

// The holds of a vault's sync (`syncHolds.ts`): what a hold says while the vault is on screen, and what the last
// release starts — told there as the sync loads.
registerSyncHolds({
  held: (vaultId) => sayHeld(vaultId),
  released: (vaultId) => {
    const now = runtimeOnScreen();
    if (now?.vaultId === vaultId) void startSyncIfConfigured(now).catch((e: unknown) => console.error("[sync] start after a step failed", e));
  },
});

/** Re-exported for the screens and the tests: whether something holds the vault's sync now. */
export { vaultSyncHeld };

const syncHeld = vaultSyncHeld;

/**
 * While something holds the sync of the vault on screen and nothing of its
 * sync runs any more, its status says so: paused (`mobile.syncDisconnected`),
 * never the last word of another vault or of the cycle the step stopped
 * (review B2, round 7, M1). The start after the last release says what
 * follows.
 */
function sayHeld(vaultId: string): void {
  if (!syncHeld(vaultId) || runtimeOnScreen()?.vaultId !== vaultId || worker || settingsOnlySync) return;
  setState({ status: "off", message: null });
}

/**
 * Stops the sync of the vault on screen for a step that then works on the
 * vault's runtime — the security wizard, resuming, lifting or leaving a
 * workspace, a new remote folder — within the close's deadline (texts 2 and
 * 5), never without end. A cycle that does not end in time is left: the
 * vault's runtime is called off (after its saves and its owed queue
 * entries), the vault opens anew, and the step goes on with the new runtime,
 * whose sync waits for the step (`startSyncAfterBoot`) until it starts it
 * again. Never two runtimes at one vault: the new one opens once the old one
 * has ended (text 7).
 *
 * Answers the vault the step goes on with: null — the one it has (the sync
 * ended in time, or none ran); after the deadline, the new runtime. Where the
 * step's runtime is not on screen — before the call, in the wait, or when the
 * renew's turn comes — nothing is done and the step did not run (`notRun`).
 * A step on a vault's sign-ins has no runtime of its own: `withVaultSyncStopped`.
 */
export async function stopSyncForStep(step: StepTarget, options: { say?: boolean } = {}): Promise<MobileVault | null> {
  // The step's vault and runtime come with it, from the press on: nothing here reads "the active vault" to learn
  // what the step is for. Before the sync is taken (no wait in between), and after every wait, the runtime on screen
  // is compared with the step's own — the same instance — and a switch, also away and back, never lets the step go
  // on with another runtime.
  const { runtime } = step;
  const onScreen = () => runtime !== null && runtime.vaultId === step.vaultId && runtimeOnScreen() === runtime;
  const named = async () => vaultEntryName((await getVaultEntry(step.vaultId).catch(() => null))?.name);
  const notRunIn = (vault: string) => () => (options.say === false ? new StepNoticeError(i18n.t("closing.stepNotRun", { vault }), "not-run") : stepNotRun(vault));
  if (!onScreen()) throw notRunIn(await named())();
  const taken = takeSync(false);
  // Nothing ran: nothing to wait for — the step goes on with its runtime as it is now.
  if (!taken.running) {
    sayHeld(step.vaultId);
    return null;
  }
  const drain = taken.drain();
  const vault = await named();
  const notRun = notRunIn(vault);
  const outcome = await waitWithDeadline(drain, () => ({ kind: "sync", vault }));
  if (!onScreen()) throw notRun();
  if (outcome === "done") {
    sayHeld(step.vaultId);
    return null;
  }
  // The one way of leaving the vault and opening it anew (vaultService), for this very runtime only. Its new
  // runtime's sync waits for the step's hold (`withRuntimeStep`), or, for a restart, for the start chain it runs in.
  return renewAfterSyncGaveUp({ drain: drain.catch(() => undefined), place: taken.place, runtime: runtime!, vault, notRun });
}

/**
 * A step that stops a vault's sync to work on its runtime — the security
 * wizard, resuming, lifting or leaving a workspace, a new remote folder. It
 * holds the vault's sync for its whole length (`holdVaultSync`); `work` stops
 * the sync when it is ready to (`stop`, within the deadline, answering the
 * runtime it goes on with) and does the step.
 *
 * `reload`: the step's own reload, still within the hold — of the runtime
 * the step went on with, and of that one only (`reloadActiveMobileVault`
 * with `runtime`, checked at the reload's turn). Where that runtime is not
 * on screen any more when the reload's turn comes (the person switched away,
 * or the vault was opened anew), nothing is reloaded: the step's work is
 * done, and the vault opens in its new state whenever it opens next. A reload
 * that waits behind someone's input holds the sync from there on itself, so
 * the step's release starts nothing on the runtime it changed.
 *
 * A failure of `work` while the step's runtime is no longer the open one on
 * screen — once the transitions under way have run (a reload that failed
 * gives its runtime back) — is that the step did not finish
 * (`stepInterrupted`), never a raw error.
 */
export async function withRuntimeStep<T>(
  step: StepTarget,
  run: {
    work(stop: () => Promise<MobileVault>): Promise<T>;
    /**
     * The step's own reload: after it succeeded (`when`), and — `afterFailure` — after a failure that left the
     * runtime no valid one (a decommission past its gate): that runtime is never given its sync back, it is opened
     * anew, as the desktop does (`leaveWorkspace`).
     */
    reload?: { own: string; when?: (result: T) => boolean; afterFailure?: () => Promise<boolean> };
  },
  options: { say?: boolean } = {},
): Promise<T> {
  const release = holdVaultSync(step.vaultId);
  let on: MobileVault | null = step.runtime;
  try {
    let result: T;
    try {
      result = await run.work(async () => {
        on = (await stopSyncForStep(step, options)) ?? step.runtime!;
        return on;
      });
    } catch (error) {
      if (isStepNoticeError(error)) throw error;
      // Judged once what is under way has run: a transition that failed and gave the runtime back closed nothing.
      await transitionsSettled();
      if (runtimeOnScreen() === on) {
        // The runtime stays, but where the step's failure left it no valid one, it is opened anew before the hold is
        // given back (review B2, round 10, SP1): the release starts nothing on it.
        if (run.reload?.afterFailure && on && (await run.reload.afterFailure().catch(() => true))) {
          await reloadActiveMobileVault(run.reload.own, { runtime: on }).catch((e: unknown) => console.error("[step] reload after a failure failed", e));
        }
        throw error;
      }
      const vault = vaultEntryName((await getVaultEntry(step.vaultId).catch(() => null))?.name);
      throw options.say === false ? new StepNoticeError(i18n.t("closing.stepInterrupted", { vault }), "interrupted") : stepInterrupted(vault);
    }
    if (run.reload && on && (run.reload.when?.(result) ?? true)) await reloadActiveMobileVault(run.reload.own, { runtime: on });
    return result;
  } finally {
    release();
  }
}

/** What a step that stops the sync works on: its vault, and the runtime of it as the step's caller had it. */
export interface StepTarget {
  vaultId: string;
  runtime: MobileVault | null;
}

/**
 * A step on a vault's sign-ins — a new password, the broker taking over, the
 * files taken out — belongs to the vault, not to a runtime of it: it changes
 * what the vault's sync signs in with. So it holds the vault's sync from the
 * first line to its end (`holdVaultSync`). What runs for this vault on screen
 * at that moment is taken, in the same synchronous run as the hold, and
 * stopped within the close's deadline; a cycle that does not end in time is
 * left as for any step (`renewAfterSyncGaveUp`, its runtime opened anew).
 * Where the vault is not on screen nothing of another vault is stopped. The
 * step never says it did not run: it runs either way, and nothing of this
 * vault's sync runs meanwhile. Its release starts the sync again as the new
 * state has it — on success and on failure alike.
 */
export async function withVaultSyncStopped<T>(vaultId: string, body: () => Promise<T>): Promise<T> {
  const release = holdVaultSync(vaultId);
  try {
    const runtime = runtimeOnScreen();
    if (runtime?.vaultId === vaultId) await stopForSignIn(runtime);
    return await body();
  } finally {
    release();
  }
}

/** The stop of `withVaultSyncStopped`: taken at once (no wait before it), then drained within the deadline. */
async function stopForSignIn(runtime: MobileVault): Promise<void> {
  const taken = takeSync(false);
  if (!taken.running) {
    sayHeld(runtime.vaultId);
    return;
  }
  const drain = taken.drain();
  const vault = vaultEntryName((await getVaultEntry(runtime.vaultId).catch(() => null))?.name);
  if ((await waitWithDeadline(drain, () => ({ kind: "sync", vault }))) === "done") {
    sayHeld(runtime.vaultId);
    return;
  }
  // Given up: the runtime is left and opened anew where it is still on screen; its sync stays held by the step.
  // Where it is not (a switch meanwhile), nothing of it runs either — a quiet notice, never said, is all that comes.
  const quiet = () => new StepNoticeError(i18n.t("closing.stepNotRun", { vault }), "not-run");
  await renewAfterSyncGaveUp({ drain: drain.catch(() => undefined), place: taken.place, runtime, vault, notRun: quiet }).catch((error: unknown) => {
    if (!isStepNoticeError(error)) throw error;
  });
}

/** What a close took off (`detachSync`). */
export interface DetachedSync {
  /** Stops and waits for the workers it took — only those. */
  drain: () => Promise<void>;
  /** The folder they synced with: the close parks its runtime's end under it (`parkClosingSyncPlace`). */
  place: SyncStateBinding | null;
  /** Whether it took anything: a close without a sync names no sync step (texts 2 and 5). */
  running: boolean;
}

/** Takes the running sync off the app's state; `quiet`: what it reports while it drains is not said any more. */
function takeSync(quiet: boolean): DetachedSync {
  startGeneration += 1;
  stopStarts();
  const place = syncPlace;
  syncPlace = null;
  if (encryptedRemoteRetry) { clearTimeout(encryptedRemoteRetry); encryptedRemoteRetry = null; }
  held = null;
  clearMobileCommentWorker();
  const w = worker;
  worker = null;
  setFirstPullDone(null);
  const settingsOnly = settingsOnlySync;
  settingsOnlySync = null;
  deletionJournal = null;
  journalChecker = null;
  nameTwinResolver = null;
  unverifiedUploader = null;
  if (w && quiet) detachedWorkers.add(w);
  w?.stop();
  settingsOnly?.stop();
  return {
    drain: async () => {
      await settingsOnly?.stopAndDrain();
      if (w) await w.stopAndDrain();
    },
    place: w || settingsOnly ? place : null,
    running: !!(w || settingsOnly),
  };
}

/**
 * The stop itself; inside the chain a restart calls it directly, and waiting on the chain there would wait on itself.
 * Within the deadline (`stopSyncForStep`): answers the vault's new runtime where it had to leave the old one.
 */
async function stopAndDrainNow(runtime: MobileVault | null): Promise<MobileVault | null | typeof LEFT> {
  // Inside the start chain the step is a restart of the sync of `runtime`: where that runtime is not on screen any
  // more there is nothing to restart, and nothing to say.
  if (!runtime) return LEFT;
  try {
    return await stopSyncForStep({ vaultId: runtime.vaultId, runtime }, { say: false });
  } catch (error) {
    if (isStepNoticeError(error)) return LEFT;
    throw error;
  }
}

/** A restart whose vault was left meanwhile (`stopAndDrainNow`): it starts nothing. */
const LEFT = Symbol("left");

/**
 * Per-request timeout handed to every sync target on device. The native
 * bridge delivers a response in one piece (no streaming), so — unlike the
 * desktop, where the 30 s default only bounds the header phase — this signal
 * bounds the WHOLE transfer. 120 s keeps large attachment up/downloads on
 * slow mobile links alive while still guaranteeing that no single request
 * can wedge a sync cycle for longer (the freeze class fixed 2026-07-16).
 */
const MOBILE_REQUEST_TIMEOUT_MS = 120_000;

/**
 * Says it out loud when the sync had to CREATE the vault's remote folder.
 *
 * For a genuinely new connection that is unremarkable. For a reconnected one it
 * means the configured folder was lost and a fresh, empty remote just took its
 * place — the vault then uploads into the wrong place while its real folder
 * sits untouched, and until this notice existed nothing on screen said so
 * (finding 2026-08-19). A warning, not an error: nothing is broken, but the
 * person has to decide whether that folder is the one they meant.
 */
function reportRootFolderCreated(name: string): void {
  toast.warning(i18n.t("sync.remoteFolderCreated", { name }), {
    label: i18n.t("sync.openSettings"),
    run: () => window.dispatchEvent(new CustomEvent("m-open-settings")),
  });
}

async function buildTarget(p: MobileSyncProvider, credKey: string | null, vaultId?: string, context?: ServiceConnectionContext, counted?: MobileVault["countRequest"]): Promise<ISyncTarget> {
  // A vault's sync: what it gives up waiting for still counts for its runtime (`webdavFetchCountedIn`).
  const fetcher = counted ? webdavFetchCountedIn(counted) : webdavFetch;
  // A stored sign-in goes only to an address this phone confirmed (F57); a
  // probe before saving (`credKey === null`) sends what was typed here.
  if (credKey !== null && vaultId) await assertEndpointConfirmedIn(vaultId, storedProviderEndpoint(p));
  // Confirm rotations before using the new access token. A stale runtime must
  // never overwrite a newer sign-in or a source already adopted by the broker.
  const persistRotation = async (refreshToken: string) => {
    // A creation probe owns its pending object and has no stored source yet.
    if (credKey === null || (p.provider !== "onedrive" && p.provider !== "dropbox")) return;
    await rotateLegacyFileGrant(credKey, p.provider, {
      clientId: p.provider === "dropbox" ? p.creds.appKey : p.creds.clientId,
      refreshToken: p.creds.refreshToken,
    }, refreshToken);
  };
  switch (p.provider) {
    case "s3":
      return new (await syncModules()).S3SyncTarget(p.creds, fetcher, MOBILE_REQUEST_TIMEOUT_MS, undefined, mobileSyncUploader);
    case "drive": {
      const destination = credKey === null ? { path: p.creds.rootFolderName, id: undefined } : await readDriveDestination(vaultId ?? "", p);
      const target = new (await syncModules()).DriveSyncTarget(
        {
          clientId: p.creds.clientId,
          clientSecret: p.creds.clientSecret ?? "",
          refreshToken: p.creds.refreshToken,
          // From the settings, not the slot: the slot's copy dies with the
          // account, and the default that took over then created a second
          // folder in the cloud (finding 2026-08-19).
          rootFolderName: destination.path || undefined,
          rootFolderId: destination.id,
        },
        fetcher,
        MOBILE_REQUEST_TIMEOUT_MS,
        mobileSyncUploader,
      );
      target.onRootFolderCreated = (name) => reportRootFolderCreated(name);
      // Google joined the broker on 2026-07-28: an account connected through
      // the union consent keeps ONE refresh token, and every service asks for
      // an access token instead of holding a copy that can go stale.
      if (p.creds.nativeGoogle) {
        target.accessTokenProvider = async force => {
          if (force) forgetNativeGoogleTokens();
          return (await authorizeNativeGoogle(DRIVE_DEFAULT_SCOPE, false, p.creds)).accessToken;
        };
      } else if (context?.cloudAccountId && !p.creds.refreshToken) {
        const probe = await fileGrantProbe(context.vaultId, context.cloudAccountId, "google", p.creds);
        target.accessTokenProvider = force => probe.getAccessToken(force);
      } else if (vaultId) {
        // Awaited, not handed in later: a broker account leaves its own
        // refresh token blank on purpose, so a cycle that started before the
        // provider arrived ran without any token at all and fell into backoff.
        const provider = await fileBrokerTokenProvider(vaultId, { provider: p.provider, ...p.creds }).catch((error: unknown) => lookupFailedProvider(error, p.creds.refreshToken));
        if (provider) target.accessTokenProvider = provider;
      }
      return target;
    }
    case "onedrive": {
      const target = new (await syncModules()).OneDriveSyncTarget(
        {
          clientId: p.creds.clientId,
          refreshToken: p.creds.refreshToken,
          rootFolderName: (credKey === null ? p.creds.rootFolderName : await readSyncRootFolder(vaultId ?? "", "onedrive", p)) || undefined,
        },
        fetcher,
        MOBILE_REQUEST_TIMEOUT_MS,
        mobileSyncUploader,
      );
      // Broker-backed accounts (cloud accounts stage B): the account slot owns
      // the rotating refresh token, this target only asks for access tokens.
      if (context?.cloudAccountId && !p.creds.refreshToken) {
        const probe = await fileGrantProbe(context.vaultId, context.cloudAccountId, "microsoft", p.creds);
        target.accessTokenProvider = force => probe.getAccessToken(force);
      } else if (vaultId) {
        // Awaited, not handed in later: a broker account leaves its own
        // refresh token blank on purpose, so a cycle that started before the
        // provider arrived ran without any token at all and fell into backoff.
        const provider = await fileBrokerTokenProvider(vaultId, { provider: p.provider, ...p.creds }).catch((error: unknown) => lookupFailedProvider(error, p.creds.refreshToken));
        if (provider) target.accessTokenProvider = provider;
      }
      target.onRootFolderCreated = (name) => reportRootFolderCreated(name);
      target.onTokensRefreshed = async (_accessToken, refreshToken) => {
        if (!refreshToken || refreshToken === p.creds.refreshToken) return;
        await persistRotation(refreshToken);
        p.creds.refreshToken = refreshToken;
      };
      return target;
    }
    case "dropbox": {
      const target = new (await syncModules()).DropboxSyncTarget(
        {
          appKey: p.creds.appKey,
          refreshToken: p.creds.refreshToken,
          rootPath: (credKey === null ? p.creds.rootPath : await readSyncRootFolder(vaultId ?? "", "dropbox", p)) || undefined,
        },
        fetcher,
        MOBILE_REQUEST_TIMEOUT_MS,
        undefined,
        mobileSyncUploader,
      );
      target.onRootFolderCreated = (name) => reportRootFolderCreated(name);
      target.onTokensRefreshed = async (_accessToken, refreshToken) => {
        if (!refreshToken || refreshToken === p.creds.refreshToken) return;
        await persistRotation(refreshToken);
        p.creds.refreshToken = refreshToken;
      };
      return target;
    }
    default:
      return new (await syncModules()).WebDavSyncTarget(p.creds, fetcher, MOBILE_REQUEST_TIMEOUT_MS, mobileSyncUploader);
  }
}

function workspaceProvider(provider: MobileSyncProvider["provider"]) {
  return provider === "drive" ? "google-drive" as const : provider;
}

/**
 * The cloud store of a vault's workspace, or null when the vault has no sync
 * provider — a vault on this device only, or one in a picked folder. For what
 * merely LOOKS (a screen counting publications, a cycle collecting comments):
 * no provider is "there is nothing out there", not a failure. "Security &
 * Sharing" asked the throwing variant below on every open and left an
 * unhandled "sync connection required" in the diagnostics of every vault
 * without sync (issue 143).
 */
export async function findMobileWorkspaceObjectStore(vaultId: string): Promise<WorkspaceObjectStore | null> {
  const provider = await getStoredProvider(vaultId);
  if (!provider) return null;
  return (await workspaceModule()).createProviderWorkspaceObjectStore(workspaceProvider(provider.provider), await buildTarget(provider, credKeyFor(vaultId), vaultId));
}

/** The same store for what has to WRITE there — pairing, publishing, revoking: without a provider that is a failure with a reason. */
export async function getMobileWorkspaceObjectStore(vaultId: string): Promise<WorkspaceObjectStore> {
  const store = await findMobileWorkspaceObjectStore(vaultId);
  if (!store) throw new Error("sync connection required");
  return store;
}

export async function getMobileRemoteWorkspaceInfo(vaultId: string): Promise<{ workspaceId: string; fingerprint: string } | null> {
  const store = await getMobileWorkspaceObjectStore(vaultId);
  const bytes = await store.get(".pvws/genesis.pvgen");
  if (!bytes) return null;
  const genesis = (await workspaceModule()).parseWorkspaceDocument(bytes);
  if (genesis.kind !== "genesis") throw new Error("remote workspace genesis is invalid");
  return { workspaceId: genesis.workspaceId, fingerprint: (await workspaceModule()).workspaceDocumentHash(genesis) };
}

/**
 * Lists remote folders under `path` for a NOT-yet-connected provider — feeds
 * the connect-time folder picker (#10). Builds a throwaway target from the
 * given credentials (Drive/OneDrive/Dropbox after OAuth, S3 from the form).
 * WebDAV browses relative to the entered base URL (core listFolders since
 * 2026-07-13). Passing the SAME provider object across calls matters:
 * OneDrive/Dropbox rotate the refresh token on use, and `buildTarget`'s
 * `onTokensRefreshed` mutates `p.creds` in place, so the eventual connect
 * uses the current token.
 */
export async function listProviderFolders(p: MobileSyncProvider, path: string, context?: ServiceConnectionContext): Promise<string[]> {
  // Awaited here (unlike the worker start): this runs behind a button and a
  // lost race would show the user a bare "could not list" instead of retrying.
  if (p.provider === "webdav") await allowHttpOrigin(p.creds.url);
  else if (p.provider === "s3") await allowHttpOrigin(p.creds.endpoint);
  const target = await buildTarget(p, null, undefined, context);
  return target.listFolders ? target.listFolders(path) : [];
}

/**
 * The folders of a vault's CONNECTED provider, read the way its sync reads
 * them: from the stored slot, through the card's sign-in where the slot leaves
 * its own token blank (the phone's twin of the desktop's `syncTargetFromSlots`).
 *
 * "Check connection" used `listProviderFolders`, the probe of a connection
 * that does not exist yet: no vault, no account, so a slot whose refresh token
 * the one sign-in emptied (K2) renewed nothing and failed every time - files
 * read as not connected while they synced (plan "Verbinden", V0).
 */
export async function listStoredProviderFolders(vaultId: string, path: string): Promise<string[]> {
  const target = await storedProviderTarget(vaultId);
  return target.listFolders ? target.listFolders(path) : [];
}

/**
 * The picker's "new folder" row for a vault's CONNECTED provider, made the way
 * `listStoredProviderFolders` lists (the phone's twin of the desktop's
 * `createSyncFolderFromSlots`). "Change cloud folder" made it with
 * `createProviderFolder`, the connect-time probe: no vault, so a OneDrive slot
 * behind the one Microsoft sign-in had no token to make it with (review of
 * 2026-12-20, B1).
 */
export async function createStoredProviderFolder(vaultId: string, path: string): Promise<void> {
  const target = await storedProviderTarget(vaultId);
  if (target.createFolder) await target.createFolder(path);
}

/** The target of a vault's stored slot, refused where nothing on this device signs it in. */
async function storedProviderTarget(vaultId: string): Promise<Awaited<ReturnType<typeof buildTarget>>> {
  const stored = await getStoredProvider(vaultId);
  if (!stored) throw new ServiceCheckError("signin");
  if (stored.provider === "webdav") await allowHttpOrigin(stored.creds.url);
  else if (stored.provider === "s3") await allowHttpOrigin(stored.creds.endpoint);
  const target = await buildTarget(stored, credKeyFor(vaultId), vaultId);
  const ownSignIn = stored.provider === "drive" ? !!stored.creds.refreshToken || !!stored.creds.nativeGoogle
    : stored.provider === "onedrive" || stored.provider === "dropbox" ? !!stored.creds.refreshToken
      : true;
  // Nothing on this device opens it: not the slot, not the card.
  if (!ownSignIn && !(target as { accessTokenProvider?: unknown }).accessTokenProvider) throw new ServiceCheckError("signin");
  return target;
}

/**
 * Does a sideband file exist in the cloud for this vault? Used before the phone
 * creates a settings keyfile (H2e): one may already be up there, unpulled, and
 * publishing a second would lock every other device out of the sealed profile.
 * A transport failure PROPAGATES — the caller must treat "cannot tell" as "do
 * not create", never as "no".
 */
export async function remoteSidebandFileExists(vaultId: string, path: string): Promise<boolean> {
  const provider = await getStoredProvider(vaultId);
  if (!provider) throw new Error("sync connection required");
  return (await (await buildTarget(provider, credKeyFor(vaultId), vaultId)).download(path)) !== null;
}

/** The picker's "new folder" row for a NOT-yet-connected provider (2026-07-13). */
export async function createProviderFolder(p: MobileSyncProvider, path: string, context?: ServiceConnectionContext): Promise<void> {
  if (p.provider === "webdav") await allowHttpOrigin(p.creds.url);
  else if (p.provider === "s3") await allowHttpOrigin(p.creds.endpoint);
  const target = await buildTarget(p, null, undefined, context);
  if (target.createFolder) await target.createFolder(path);
}

/**
 * Cycle interval in ms (H2a). Was hard-coded to 30 s at both worker call sites;
 * it is now the per-vault, syncable `syncIntervalSeconds` setting — same field
 * name and same lower bound as the desktop, so a value set there arrives here
 * through the settings sync instead of being silently ignored.
 */
function syncIntervalMs(): number {
  const seconds = getMobileSettings().syncIntervalSeconds;
  return Math.max(MIN_SYNC_INTERVAL_SECONDS, Number.isFinite(seconds) ? seconds : 30) * 1000;
}

/**
 * Points an existing connection at a different remote folder (H2d) — the
 * desktop has had this on its sync page; mobile could only pick a folder while
 * connecting. Local files are untouched; the next cycle reconciles against the
 * new remote. WebDAV is deliberately not supported: there the chosen folder is
 * baked into the base URL at connect time, so "changing" it means reconnecting.
 */
export function canChangeRemoteFolder(provider: string | undefined): boolean {
  return provider === "drive" || provider === "onedrive" || provider === "dropbox" || provider === "s3";
}

export function remoteFolderOf(p: MobileSyncProvider): string {
  switch (p.provider) {
    case "drive":
    case "onedrive": return p.creds.rootFolderName ?? "";
    case "dropbox": return p.creds.rootPath ?? "";
    case "s3": return p.creds.prefix ?? "";
    default: return "";
  }
}

function withRemoteFolder(p: MobileSyncProvider, folder: string): MobileSyncProvider {
  const value = folder.trim() || undefined;
  switch (p.provider) {
    case "drive": return { provider: "drive", creds: { ...p.creds, rootFolderName: value } };
    case "onedrive": return { provider: "onedrive", creds: { ...p.creds, rootFolderName: value } };
    case "dropbox": return { provider: "dropbox", creds: { ...p.creds, rootPath: value } };
    case "s3": return { provider: "s3", creds: { ...p.creds, prefix: value } };
    default: return p;
  }
}

export async function changeRemoteFolder(v: MobileVault, folder: string, folderId?: string): Promise<void> {
  const stored = await getStoredProvider(v.vaultId);
  if (!stored || !canChangeRemoteFolder(stored.provider)) throw new Error("remote folder is not changeable for this provider");
  await inStartChain(() => withRuntimeStep({ vaultId: v.vaultId, runtime: v }, {
    // A step on the runtime it was asked for (`v`): where that is not on screen any more, the folder is not changed,
    // and the step says so (`closing.stepNotRun`). Its release starts the sync with the new folder, after this link
    // of the chain.
    work: async (stop) => {
      await stop();
      // The three OAuth providers keep the folder in the settings now, so it
      // survives an account being removed; WebDAV and S3 keep theirs in the
      // connection, where a reconnect shows it in the form.
      await writeSyncRootFolder(v.vaultId, stored.provider, folder.trim(), folderId);
      if (stored.provider === "s3") {
        await getPlatformServices().credentials.writeSecret(credKeyFor(v.vaultId), withRemoteFolder(stored, folder));
      }
    },
  }));
}

export async function openDriveDestination(vaultId: string) {
  const stored = await getStoredProvider(vaultId);
  if (!stored || stored.provider !== "drive") throw new Error("Google Drive is not connected");
  const target = await buildTarget(stored, credKeyFor(vaultId), vaultId) as DriveSyncTarget;
  const destination = await readDriveDestination(vaultId, stored);
  return { currentPath: destination.path || "Plainva", previewCurrent: () => target.previewConfiguredFolder(),
    loadFolder: (id: string, page?: string) => target.previewFolder(id, page) };
}

async function startWorker(v: MobileVault, p: MobileSyncProvider, generation: number): Promise<void> {
  // The sync's modules, and the workspace's for an encrypted vault, load first (review of L5, 2026-11-25): between a
  // check of the generation and what it guards no load of a module may wait.
  const sync = await syncModules();
  const workspace = v.workspaceRuntime || v.workspaceState ? await workspaceModule() : null;
  // Then the folder: never beside a runtime that still closes at it (text 8).
  const place = await waitForSyncPlace(v, p, generation);
  if (place === false) return;
  v.enableSyncEnqueue();
  // Origin policy (P4.3): user-configured servers must be allowed on the
  // native bridge before requests fly. Fire-and-forget is safe — a request
  // racing the registration fails ONE cycle and the next one self-heals.
  if (p.provider === "webdav") void allowHttpOrigin(p.creds.url);
  else if (p.provider === "s3") void allowHttpOrigin(p.creds.endpoint);
  const rawTarget = await buildTarget(p, credKeyFor(v.vaultId), v.vaultId, undefined, v.countRequest);
  sayDriveRootOf(v, p);
  // A vault that has synced before never gets a freshly created remote folder
  // (finding 2026-09-20): not finding it is then an error with a way out, not
  // a reason to compare every known file against an empty one. Probes and
  // pickers build their targets elsewhere and keep the default.
  // A fact of the vault, not of its records: a reset of the sync state never
  // makes a vault that synced before "new" again (fifth review, finding 2).
  const hasSyncedBefore = !rootCreationAllowed(await mobileSyncedBefore(v).catch(() => true));
  if ("allowRootCreation" in rawTarget) (rawTarget as { allowRootCreation: boolean }).allowRootCreation = !hasSyncedBefore;
  // Drive only: the folder id learned by NAME, kept until a full listing of it
  // has held — then stored, so the id addresses the folder from now on (A4).
  let resolvedDriveRoot: { id: string; path: string } | null = null;
  if (rawTarget instanceof sync.DriveSyncTarget && !(await readDriveDestination(v.vaultId, p)).id) {
    rawTarget.onRootFolderResolved = (info) => { resolvedDriveRoot = { id: info.id, path: info.path }; };
  }
  // The mark of this boot learns what the gate decides: a folder whose verdict is still to come makes the write-back
  // wait for its file sync (to the cap at most), one held for good for nothing, as the desktop's held branch does
  // (third review, F3).
  if (await holdForEncryptedRemote(v, p, rawTarget, generation, filesFreshnessOf(v.vaultId))) return;
  const { target, runner: settingsSync } = await prepareMobileSettingsSync(v, p, rawTarget);
  if (workspace && v.workspaceRuntime && v.workspaceState) {
    const objectStore = workspace.createProviderWorkspaceObjectStore(workspaceProvider(p.provider), rawTarget);
    // Encrypting/indexing the local vault at join time can take minutes on a
    // large vault; surface it as determinate sync progress instead of a silent
    // freeze (package F1, Punkt 14).
    setState({ status: "syncing", message: null });
    // What changed while Plainva was closed is asked like a change from
    // outside while it runs (release 0.9.0 A3).
    await workspace.initializePersonalWorkspaceMigration({ store: objectStore, state: v.workspaceState, vault: v.belowChain, runtime: v.workspaceRuntime, recoveryConfirmedAt: new Date().toISOString(), onProgress: (done, total) => setProgress({ current: done, total }), permissions: v.workspacePermissions });
    if (generation !== startGeneration) {
      // Stopped meanwhile (finding 4): no worker, and no "syncing" left standing.
      await settleCancelledStart(v);
      return;
    }
    // The mark of this boot, held by the worker's hooks: a cycle of a worker a later boot replaced ends on its own.
    const encryptedFresh = filesFreshnessOf(v.vaultId);
    encryptedFresh?.expectFiles();
    const encrypted = new workspace.EncryptedWorkspaceWorker(objectStore, v.workspaceState, v.belowChain, v.workspaceRuntime, {
      intervalMs: syncIntervalMs(),
      ownDeletions: v.ownDeletions,
      // The workspace worker runs its sideband AFTER pull and push, so the
      // manifest guard is not a pre-pull check here. That is fine and not a
      // gap: what it protects against is a PLAINTEXT sync pushing into a remote
      // that has meanwhile become encrypted, and in an encrypted workspace
      // everything leaves sealed by construction. It still runs, so a manifest
      // that has gone missing surfaces as a cycle error (verified 2026-08-19).
      sideband: async () => { await settingsSync.guardBeforeCycle?.(rawTarget, v.belowChain); await settingsSync.run(rawTarget, v.belowChain); },
      // Only whether THIS device holds the publication's keys; the folder it
      // lives in is derived inside core from the vault's workspace id. Null
      // covers both "never published from here" and "vault locked" - and
      // neither is an error the publisher could act on from this device.
      openPublicationRuntime: (record) => loadMobilePublicationRuntime(v.vaultId, record.publicationId),
    });
    // No name-collision channel here on purpose: an encrypted workspace stores
    // sealed objects under content hashes, so the remote never carries a human
    // file name and two Unicode forms of one cannot exist (finding 2026-08-21).
    encrypted.onStatusChange = (status, errorMsg, _reason, retryAt, failureKind) => {
      // A worker a close detached reports nothing over the next vault's sync.
      if (detachedWorkers.has(encrypted)) return;
      setState({
        status, message: workspaceSyncFailureText(errorMsg, failureKind), retryAt,
        errorKind: failureKind === "integrity" ? "workspace-integrity" : failureKind === "authentication" ? "authentication" : undefined,
      });
    };
    encrypted.onProgress = (progress) => setProgress(progress ? { current: progress.current, total: progress.total } : null);
    // The plain sync's question, word for word (release 0.9.0 A4).
    encrypted.onMassDeletionPending = (info) => askMassDeletion(encrypted, info);
    // And the pull-side one: another device's mass deletion waits for an answer.
    encrypted.onDeletionMirroringSuspended = (info) => askSuspendedDeletions(encrypted, info);
    // A change the workspace's policy refused stays here as a local fork: said, not only listed.
    encrypted.onChangesRefused = (paths, restorePending) => { const text = refusedChangesText(paths, restorePending); if (text) toast.info(text); };
    encrypted.onFilesChanged = (paths) => { void v.reindexPaths(paths); notifyPulledFiles(paths); };
    // The first cycle has looked: a file the index finds as new from now on
    // goes into the workspace queue at once, as with the plain worker (3.119).
    encryptedFresh?.fileWorker(encrypted);
    encrypted.onFirstCycleComplete = () => {
      setFirstPullDone(true);
      v.markFirstSyncComplete();
      // What the index found and an ended app never queued (R22).
      v.sweepOwedToRemote("workspace");
    };
    worker = encrypted;
    syncPlace = place;
    beginFirstPull(v);
    setMobileCommentWorker(v, encrypted);
    setState({ status: "idle", message: null });
    encrypted.start();
    encrypted.triggerImmediate();
    lastForegroundSyncAt = Date.now();
    return;
  }
  // Large writes stream from disk instead of crossing the bridge as base64
  // (issue #48); below the threshold nothing changes.
  const engine = new sync.SyncEngine(
    v.syncQueue!,
    target,
    v.files,
    v.syncRepo!,
    // An external folder has no sandbox root — and no sync either (E4), so
    // this resolver is never asked for one; the fallback only satisfies the type.
    createContentRefResolver(v.adapter.sandboxRoot ?? "", v.adapter),
  );
  // A refused file's content moved to its copy: the note open on it switches
  // to the copy at once (third review 2026-10-27).
  engine.onLocalMove = (from, to) => {
    window.dispatchEvent(new CustomEvent(FILE_MOVED_EVENT, { detail: { from, to, vaultId: v.vaultId } satisfies FileMovedDetail }));
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  };
  // Pulls write through the backup adapter (not the queueing chain) — the
  // worker does its own merge and manages sync_state (desktop pattern).
  // Smaller download windows than the desktop (P3.3): phones have tighter
  // memory budgets, and a batch of large attachments must not balloon RAM.
  // The queue and the records belong to the folder they were made with (finding 1).
  // A reset never allows creating the folder: that stays a decision of its own
  // (a new vault, a new folder chosen in the wizard), and the 2026-09-20
  // protection for a known vault holds (fourth review, finding 1c).
  await bindMobileSyncState(v, p);
  if (generation !== startGeneration) return; // stopped meanwhile (finding 4)
  firstCycleSettled = false;
  // Deletion journal (feedback round 2026-09-01, P1): the deletions a person
  // confirmed here reach the other devices as an intent, and theirs reach us.
  // Raw adapter — it is a sideband file, not a note.
  const journal = new sync.DeletionJournal(v.belowChain, await mobileSyncDeviceId());
  if (generation !== startGeneration) return; // stopped meanwhile (finding 4)
  deletionJournal = journal;
  // The mark of this boot, held by the worker's hooks: a cycle of a worker a later boot replaced ends on its own.
  const filesFresh = filesFreshnessOf(v.vaultId);
  filesFresh?.expectFiles();
  const w = new sync.SyncWorker(engine, target, v.syncRepo!, v.belowChain, v.syncQueue!, syncIntervalMs(), {
    // The phone's download window comes from the core (lever A1), next to the desktop's default.
    ...sync.PHONE_DOWNLOAD_WINDOW,
    settingsSync,
    deletionJournal: journal,
    ownDeletions: v.ownDeletions,
    workspaceListed: await mobileWorkspaceListed(v, p),
  });
  w.onStatusChange = (status, errorMsg, reason, retryAt) => {
    // A worker a close detached reports nothing over the next vault's sync.
    if (detachedWorkers.has(w)) return;
    // The folder became (or was) a workspace this phone has not joined: the
    // worker stops, and the start's gate says what to do (R8).
    if (reason === "encrypted-workspace") {
      // With the waiting verdict's backoff, never at once: a fact that could
      // not be stored would otherwise loop start, listing, halt (R8).
      const attempt = held?.vaultId === v.vaultId ? held.attempt : 0;
      held = { vaultId: v.vaultId, attempt: attempt + 1 };
      const delay = encryptedRemoteRetryDelay(attempt);
      setState({ status: "error", message: i18n.t("workspaceSecurity.mobilePairRequired"), errorKind: "pair-required" });
      if (encryptedRemoteRetry) clearTimeout(encryptedRemoteRetry);
      encryptedRemoteRetry = setTimeout(() => {
        encryptedRemoteRetry = null;
        void restartSyncIfActive(v.vaultId);
      }, delay);
      return;
    }
    setState({ status, message: errorMsg ?? null, retryAt, rootMissing: reason === "root-missing", reason });
  };
  // The listing contradicts itself: facts for the sync screen, null once a
  // listing holds again (finding 2026-09-20). Never a question.
  w.onListingIncomplete = setListingIncomplete;
  // One line of numbers per noteworthy listing — never a name (plan A0).
  w.onListingMetrics = (report) => logDiagnostic("sync", formatListingReport(report, p.provider));
  w.onFullListingTrusted = () => {
    const root = resolvedDriveRoot;
    if (!root) return;
    resolvedDriveRoot = null;
    void writeSyncRootFolder(v.vaultId, "drive", root.path, root.id)
      // The next start finds the folder by its path again.
      .catch(reportingTo("sync:drive-folder"));
  };
  journalChecker = (onProgress) => w.verifyDeletionJournal(onProgress);
  nameTwinResolver = (action) => w.resolveNameCollisions(action);
  unverifiedUploader = (paths) => w.uploadUnverifiedAgain(paths);
  w.onUnverifiedFiles = setUnverifiedFiles;
  w.onNameCollisions = setCollisions;
  w.onNameCollisionCases = setCollisionCases;
  w.onProgress = (p) => {
    setProgress(p ? { current: p.current, total: p.total } : null);
  };
  filesFresh?.fileWorker(w);
  w.onFirstCycleComplete = (outcome) => {
    setFirstPullDone(true);
    // From now on a missing cloud folder is an error, never a new one (fifth review, 2).
    void markMobileSyncedBefore(v.vaultId).catch((e) => console.error("[syncService] could not record the first sync", e));
    // Owed changes not queued now are queued by the next start's first cycle; a trace says why they waited.
    void v.syncQueue!.enqueueLocalOnlyFiles().catch(reportingTo("sync:queue-owed"));
    // The deletions the index committed and an ended app never queued (R22).
    v.sweepOwedToRemote("plain");
    v.markFirstSyncComplete();
    // The remote content is here now, so anchored notes exist and can be
    // ADOPTED rather than imported a second time.
    firstCycleSettled = true;
    // Never silently: the copies kept where both sides differed (review 2026-10-27).
    sayFirstSyncConflictCopies(outcome.conflictCopies, (key, options) => i18n.t(key, options), (copy) =>
      window.dispatchEvent(new CustomEvent("m-reveal-file", { detail: { path: copy, vaultId: v.vaultId } })));
  };
  w.onFilesChanged = (paths) => {
    void v.reindexPaths(paths);
    // Not just the lists: the open editor has to hear about a pulled note, or
    // its next save overwrites it. See notifyPulledFiles for why the indexer
    // cannot do this (S45).
    notifyPulledFiles(paths);
  };
  w.onMassDeletionPending = (info) => askMassDeletion(w, info);
  // Pull-side guard with an exit (P1): the journal does not explain these
  // absences, so a person decides — the shared question, as on the desktop.
  // Dismissing keeps the local copies.
  w.onDeletionMirroringSuspended = (info) => askSuspendedDeletions(w, info);
  w.onDeletionReport = (report) => {
    // Same rule as the desktop: a deletion kept back because of unsynced local
    // edits is said, not swallowed — with the names of the files and what
    // happens to them (finding 2026-10-19), and the paths in the diagnostics.
    const kept = keptDeletionsText(report.keptLocalEdits);
    if (kept) {
      logDiagnostic("sync", keptDeletionsDiagnostic(report.keptLocalEdits));
      toast.info(kept);
    }
  };
  worker = w;
  syncPlace = place;
  beginFirstPull(v);
  setState({ status: "idle", message: null });
  w.start();
  w.triggerImmediate();
  // The startup cycle counts as the foreground sync so a resume within a minute
  // of a cold start doesn't fire a second one.
  lastForegroundSyncAt = Date.now();
}

/** Rebuilds the worker after unlocking or changing the settings-sync opt-in - stop and start as one step (finding 4). */
export function restartSync(v: MobileVault): Promise<void> {
  return inStartChain(async () => {
    if (syncHeld(v.vaultId)) return;
    const renewed = await stopAndDrainNow(v);
    if (renewed === LEFT) return;
    await startSyncDecided(renewed ?? v);
  });
}
