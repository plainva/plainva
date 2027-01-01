import { afterTaskSyncResume, clearPinboardCache, confirmationEndpoint, decideHeldFolder, encryptedRemoteFactFor, encryptedRemoteFilePorts, filesRunState, heldFolderMessageKey, holdBackStartersAtFirstListing, markEncryptedRemoteDeparted, markEncryptedRemoteJoined, plainWorkspaceListed, sayFirstSyncConflictCopies, settingsOnlyFolderCheck, filesStoppedStatus, InlineSuggestProvider, readStoredSignIn, rootCreationAllowed, syncStateBindingFor, workspaceDeparture, type EncryptedRemoteFact } from "@plainva/ui";
import { countWrites, uncounted } from "../services/inflightWrites";
import { errorText, isStepNoticeError, reportBackground, reportingTo, waitForClosingVault, type SyncStateBinding, reportTaskListsBlocked, resetTaskDbHint, taskSyncHasNews, parseFolderTemplateRules, parseTypeTemplateRules, templateNotesOf, followTemplateNotes, type TemplateNoteSettings } from "@plainva/ui";
import { FEATURES_SAVED_EVENT, featuresSavedFor } from "../services/vaultFeaturesRelay";
import { indexDatabaseFailureKind, indexDatabaseFailureMessage, indexDatabaseRebuildOffered, indexDatabaseWorkspace, type IndexDatabaseFailureKind, type IndexDatabaseWorkspace } from "@plainva/ui";
import { CLOUD_ACCOUNTS_EVENT } from "../services/cloudAccounts";
import { announceCredentials } from "../services/credentialsAnnouncement";
import { FILE_MOVED_EVENT, takeChainRelocated, type FileMovedDetail } from "../services/fileMoved";
import { MANUAL_REFRESH_TRIGGER, keptErrorText, readFullTextDamage, sameStoredValue, updateVaultText, vaultFolderIsThere } from "@plainva/core";
import { perfMeasure } from "../services/perfMetrics";
import { relocateDrafts } from "../services/draftJournal";
import { listenForPathChanges, pathChangesListening, receivePathChange } from "../services/pathChangeOrder";
import { desktopChainPorts } from "../services/vaultChainPorts";
import React, { createContext, useContext, useState, useEffect, useLayoutEffect, useMemo, useRef, ReactNode } from "react";
import { useApp } from "./AppContext";
import { TauriVaultAdapter } from "../adapters/TauriVaultAdapter";
import { TauriDatabaseAdapter } from "../adapters/TauriDatabaseAdapter";
import { VaultIndexer, VaultQueryService, GraphService, type BackupVaultAdapter, type BackupVaultAdapterOptions, type VaultVersionsControl, buildVaultChain, IVaultAdapter, ISyncTarget, formatFullScan, formatFullScanFailure } from "@plainva/core";
import type { SqlWorkspaceStateStore, EncryptedWorkspaceWorker, QuarantineRetryOutcome, listBrokenWorkspaceSlices, PublishedProjectionPreview, PublishedSliceMode, PublicationComment, WorkspaceRekeyMode, RotatedWorkspaceRecovery, WorkspaceRevisionRecord, WorkspaceCommentRecord, WorkspaceCommentAnchor, WorkspacePolicyMember, WorkspaceCapability, WorkspaceGovernanceUpdate, WorkspaceRole, WorkspaceDynamicSliceDefinition, WorkspaceSliceObject, PersonalWorkspaceRuntime, WorkspaceRuntimeMeta, WorkspacePublicationRecord, PublicationRecipient, PublishedSliceProvider } from "@plainva/core/workspace";
import type { SettingsOnlySync, SyncWorker } from "../services/syncModules";
// The sync loads with the first vault that syncs (performance plan L5).
let syncModulesLoaded: typeof import("../services/syncModules") | null = null;
// Bounded (`loadPart`, package B1b): a module that hangs or fails ends the open with the app's words.
const syncModules = async () => (syncModulesLoaded ??= await loadPart(() => import("../services/syncModules")));
// The encrypted workspace loads with the first vault that is one, or with the first step towards one (pairing,
// joining, recovery), not with the start (performance plan L5).
let workspaceModuleLoaded: typeof import("@plainva/core/workspace") | null = null;
const workspaceModule = async () => (workspaceModuleLoaded ??= await loadPart(() => import("@plainva/core/workspace")));
/**
 * The workspace's module where a workspace is open on this device — its runtime exists only after the load (the vault
 * open loads it with the workspace's status). Only for code behind a runtime check (`workspaceControlPlane`);
 * everything else awaits `workspaceModule()` (held by vaultContextWorkspaceModule.test.ts).
 */
const workspaceModuleNow = () => {
  if (!workspaceModuleLoaded) throw new Error("workspace-unavailable-or-locked");
  return workspaceModuleLoaded;
};
import { credentialManager } from "../services/CredentialManager";
import { rotateLegacyFileGrant } from "../services/accountGrantMigration";
import { migrateVaultKeychainSlots } from "../services/keychainSlots";
import { fileBrokerTokenProvider, settleOwedAccountSignIns } from "../services/accountBroker";
import { migrateVaultGrants } from "../services/accountGrantMigration";
import { resolveFileSyncAccess, unconfirmedSyncSlots } from "../services/fileSyncAccess";
import { settleVaultEndpointConfirmations } from "../services/endpointConfirmationSettle";
import { bindVaultSyncState, filesAccountIdForVault, filesIdentityForVault, filesOffForVault, isSyncPausedHere, markVaultSyncedBefore, queuesLocalChanges, syncedBeforeForVault, unreadableSlotOfVault, vaultSyncsThrough } from "../services/filesSwitch";
import { readDriveDestination, readSyncRootFolder, writeSyncRootFolder } from "../services/syncRootFolder";
import { syncStatusStore } from "../services/syncStatusStore";
import { closeVaultRuntime } from "../services/closeRuntime";
import { vaultLabel } from "../services/vaultNames";
import { awaitVaultTeardown } from "../services/vaultTeardown";
import { stopSyncForStep as stopSyncForStepIn } from "../services/stepSyncStop";
import { createStepPorts, leaveWorkspace, lockWorkspaceStep, rethrowCalledOff, withSyncStopped, type StepPorts } from "../services/workspaceSteps";
import { createSyncGate, retireSyncGates, runningVaultSyncStep, takeVaultSync, vaultSyncTaken } from "../services/syncGate";
import { askHeldWork, holdsUnsavedWork } from "../services/windowCloseGuard";
import { LoadStarts } from "../services/loadStarts";
import { currentWindowParams } from "../services/windowContext";
import { createContentRefResolver, tauriSyncUploader } from "../services/syncUpload";
import { createIndexNotices, indexFailureSaid, createFilesFreshness, underFilesFreshness, createLimiter, entryEventWindow, runEntryEventSync, formatListingReport, formatTaskSync, logDiagnostic, logIndexDiagnostics, noteLargeFileTrimmed, plainvaProducer, profileDefault, sayLineEndsConverted, setExtraTextExtensions, sayDriveRootBound, toast, useStableHandler } from "@plainva/ui";
import { appConfirm, appPrompt } from "../services/appDialogs";
import { askMassDeletion as askMassDeletionWith, askSuspendedDeletions as askSuspendedDeletionsWith, type MassDeletionAnswers, type SuspendedDeletionAnswers, type SuspendedDeletionInfo } from "@plainva/ui";

/**
 * The mass-deletion question for either worker (plain sync, encrypted
 * workspace — release 0.9.0 A4). Cancel/Escape takes the safe branch: the
 * deletions are discarded and the files restored.
 */
function askMassDeletion(worker: MassDeletionAnswers, info: { pendingDeletes: number; syncedTotal: number }): void {
  void askMassDeletionWith(worker, info, (question) => appConfirm({ ...question, kind: "danger" }));
}

function askSuspendedDeletions(worker: SuspendedDeletionAnswers, info: SuspendedDeletionInfo): void {
  void askSuspendedDeletionsWith(worker, info, (question) => appConfirm({ ...question, kind: "danger" }));
}
import i18n from "@plainva/ui/i18n";
import { keptDeletionsDiagnostic, keptDeletionsText, refusedChangesText, workspaceSyncFailureText } from "@plainva/ui";
import { loadBackupRetentionSettings } from "../services/backupPolicy";
import { buildSettingsSyncStep, getActiveConnectionId, getDeviceId, restoreDesktopAccountsAfterRebuild } from "../services/settingsProfile";
import { createDesktopCommentStore } from "../services/workspaceCommentStore";
import { adoptOwnRemovals, createVaultCallOff, type VaultCallOff, CommentStoreLockedError, commentSignedByPerson, sweepPlainOwed, sweepWorkspaceOwed, createLocalQueueing, queuesForTheRemote, type OwedSweepReport } from "@plainva/core";
import type { JournalCheckResult, NameCollisionAction, NameTwinResolution } from "@plainva/core";
import { desktopCommentOperations } from "../services/commentOperations";
import { clientCommentOperations } from "../services/clientCommentOperations";
import { installCommentFaultReporter } from "../services/commentFaults";
import type { CommentOperationInput, CommentOperationService, CommentPostInput, CommentPathMove, CommentStore, CommentStoreState } from "@plainva/core";
import type { FileOp } from "@plainva/ui";
import { saveConnectionState } from "../services/encryptionManifest";
import { workspaceActivationStore } from "../services/workspaceActivationStore";
import type { PreparedPersonalWorkspace } from "../services/workspaceSecurity/workspaceLifecycle";
import { workspaceProviderName } from "../services/workspaceSecurity/workspaceProvider";
const workspaceLifecycle = () => loadPart(() => import("../services/workspaceSecurity/workspaceLifecycle"));
import { WORKSPACE_MINIMUM_CLIENT_VERSION, changeWorkspaceFallbackPassphrase, clearPublicationRuntimes, clearWorkspaceRuntime, persistPublicationRuntime, readPublicationRuntime, describeWorkspaceKeyStorage, getWorkspaceSecurityStatus, scrubWorkspaceSecurityStatus, readWorkspaceRuntime, beginWorkspaceLock, lockWorkspaceRuntime, persistWorkspaceRuntime, saveWorkspaceSecurityStatus, unlockWorkspaceRuntime, updateWorkspaceRuntime, type WorkspaceKeyStorage, type WorkspaceSecurityPublicStatus } from "../services/workspaceSecurity/workspaceKeychain";
import { readWorkspaceAccess, workspaceWithoutRuntime } from "../services/workspaceSecurity/workspaceKeyUnreadable";
import { beginWorkspaceJoin as beginWorkspaceJoinFlow, cancelWorkspaceJoin, completeWorkspaceJoin, detectRemoteWorkspace, hasPendingWorkspaceJoin, type PendingJoin, type WorkspaceInvite } from "../services/workspaceSecurity/workspacePairing";
import { startBackupScheduler } from "../services/backupScheduler";
import { REMINDER_SOURCES_CHANGED, startReminderScheduler } from "../services/reminderScheduler";
import { requestCalendarDay } from "@plainva/ui";
import { forgetTrayNext, reportTrayNext } from "../services/trayNext";
import { showContentInVaultWindow } from "../services/windowManager";
import { CALENDAR_TAB_PATH } from "../components/graph/virtualPaths";
import { openClientVault, type ClientVaultServices } from "../services/clientVault";
import { readDailyDayOfPath } from "../services/dailyNaming";
import { getWindowBus } from "../services/windowBus";
import { onOwnerReady } from "../services/ownerReady";
import { applyMirroredSyncStatus, askSyncStatus, broadcastIndexChanged, installOwnerBus, installSyncStatusMirror, type OwnerCommentDeps, type OwnerWorkspaceHistoryDeps } from "../services/ownerBus";
import { createClientSyncWorker } from "../services/clientSyncWorker";
import { createRemoteIndexer, type IndexerApi } from "../services/remoteIndexer";
import { usePinboardDraftSweep } from "../services/usePinboardDraftSweep";
import { createClientPimRuntime } from "../services/pim/remotePimTarget";
import { fetch } from "@tauri-apps/plugin-http";
import { microsoftAuthFetch } from "../services/authFetch";
import { getSettingsStore } from "../services/settingsStore";
import { askHeldFolder, desktopSyncBranch } from "../services/encryptedRemoteStart";
import { templateVaultOf } from "../services/dailyNotes";
import { IndexDatabaseOpenError, indexDatabaseWasRebuilt, openIndexDatabase, resolveIndexDbUrl, setAsideDesktopIndexDatabase } from "../services/indexDatabase";
import { createIncrementalIndexQueue, IncrementalIndexQueue } from "../services/incrementalIndexQueue";
import { createWatchBatchCollector, toEnqueueArgs } from "../services/watchBatch";
import { AUTO_REFRESH_LIMITS, buildRefreshToast, planAutoRefresh, runVaultRefresh, type VaultRefreshResult } from "@plainva/ui";
import type { PimRuntime } from "../services/pim/pimRuntime";
import { recordConfirmedTaskDeletions, runTaskSync } from "../services/pim/taskSync";
import {
  endTaskDeletionSession,
  initTaskDeletion,
  pendingTaskDeletions,
  taskDeletionsInFlight,
  resolveTaskDeletion,
  type TaskDeletionOrder,
} from "../services/pim/taskDeletion";
import { loadSyncXmlTargets, needsSyncXmlTargets, requireSyncXmlTargets } from "../services/syncXmlTargetsLoad";
import { loadPart } from "@plainva/ui/partLoad";

/** Provider ids match the settings form selection (SettingsModal/Splash deep link). */
export type SyncProviderId = "webdav" | "drive" | "onedrive" | "dropbox" | "s3";

/** Common control surface shared by the legacy and encrypted sync workers. */
export interface VaultSyncWorker {
  start(): void;
  stop(): void;
  stopAndDrain(): Promise<void>;
  triggerImmediate(): void;
  retryFailed(): void;
  /**
   * Drop the delta cursor, revive parked pushes and sync now. Only the plain
   * sync worker has it (the encrypted workspace worker has no delta cursor);
   * "Vault neu einlesen" falls back to triggerImmediate without it.
   */
  fullResync?: () => Promise<void>;
  /**
   * Checks the synced deletion log against the remote and takes back entries
   * whose file exists (finding 2026-09-20). Only the plain sync worker keeps
   * such a log.
   */
  verifyDeletionJournal?: (onProgress?: (done: number, total: number) => void) => Promise<JournalCheckResult>;
  /**
   * The collision card's two actions for twin spellings (finding 2026-11-03).
   * Only the plain sync worker has them: the encrypted one stores no names.
   */
  resolveNameCollisions?: (action: NameCollisionAction) => Promise<NameTwinResolution>;
  /**
   * "Upload again" for the files Google Drive no longer reports and could not
   * be asked about (D7); the number queued. Only the plain sync worker has it.
   */
  uploadUnverifiedAgain?: (paths?: readonly string[]) => Promise<number>;
  listPendingOperations(limit?: number): Promise<{ total: number; items: Array<{ operation: string; file_path: string; retry_count: number }> }>;
  /** One settings push outside a cycle, the last act before files go off for the vault (review of plan "Verbinden", finding 4). */
  pushSettingsNow?: () => Promise<"pushed" | "pending" | "held" | "failed" | void>;
}

interface IndexDatabaseFailure {
  vaultPath: string;
  url: string;
  kind: IndexDatabaseFailureKind;
  /** The vault is an encrypted workspace, or could not be told not to be: its state lives in that database, which is never rebuilt here. */
  workspace: IndexDatabaseWorkspace;
}

interface VaultState {
  vaultPath: string | null;
  vaultAdapter: IVaultAdapter | null;
  /**
   * The versions layer's own controls (forceBackup/ensureSnapshot/updatePolicy)
   * and reads. Typed without a way to write (stability plan R2): a write goes
   * through `vaultAdapter`, the top of the chain (`buildVaultChain`).
   */
  backupAdapter: VaultVersionsControl | null;
  /**
   * The chain's lowest link, writable — below the conflict check and the sync
   * queue. For the sync's and the workspace's own steps and the app's sideband
   * files only; every place that takes it is listed with its reason in
   * `rawVaultAdapter.test.ts`. Never for a file the user sees.
   */
  belowChainAdapter: BackupVaultAdapter | null;
  dbAdapter: TauriDatabaseAdapter | null;
  // Typed by what the app calls, not by the class: an auxiliary window gets a
  // no-op stand-in (services/remoteIndexer.ts) because the owner indexes every
  // delegated write itself. The real VaultIndexer satisfies this structurally.
  indexer: IndexerApi | null;
  queryService: VaultQueryService | null;
  /** Read-model for the graph views (context graph, vault map, base graph). */
  graphService: GraphService | null;
  isLoading: boolean;
  error: string | null;
  /**
   * The index database of the vault that did not open (`openIndexDatabase`):
   * why, in words, and whether the start offers to build it anew
   * (`indexDatabaseRebuildOffered`). Null otherwise.
   */
  indexDatabaseFailure: IndexDatabaseFailure | null;
  fileTreeVersion: number;
  /**
   * Bumped only when the FOLDER structure may have changed (folder ops, full
   * re-index, vault load). The file tree's recursive disk listing (empty
   * folders) hangs on THIS version — file-only refreshes (every save) no
   * longer trigger a full-vault IPC walk (P2.5).
   */
  treeStructureVersion: number;
  /**
   * Paths behind the latest fileTreeVersion bump, or null when unknown/global.
   * Lets expensive consumers (open .base views) skip refreshes that cannot
   * affect them (P2.7).
   */
  fileTreeVersionPaths: string[] | null;
  syncWorker: VaultSyncWorker | null;
  workspaceSecurityStatus: WorkspaceSecurityPublicStatus | null;
  /**
   * PIM runtime (Gesamtplan PIM-Ausbau 2026-07-17): calendar/task object
   * cache + pull worker, bound to this vault's index DB. null until a vault
   * is open; the worker only starts when the vault has PIM accounts.
   */
  pimRuntime: PimRuntime | null;
  /**
   * Serialized incremental-index queue shared by the watcher and the sync
   * worker's onFilesChanged (services/incrementalIndexQueue.ts): batches never
   * run concurrently, and batches arriving during a run coalesce into one
   * follow-up pass instead of stacking redundant full scans.
   */
  indexQueue: IncrementalIndexQueue | null;
  // Sync status/message/provider live in services/syncStatusStore.ts (P3/E2):
  // the worker flips idle→syncing→idle on every 15-s poll cycle, which must
  // not re-render every useVault consumer.
  recentVaults: string[];
  /** Whether the app skips the splash screen and reopens the last vault on start. */
  autoOpenLastVault: boolean;
  /** Path currently being loaded (shown on the loading screen; the new vault, not the old one). */
  loadingPath?: string | null;
  loadingProgress?: { current: number; total: number; message: string };
}

/**
 * A recipient's remark, plus the name of the publication it came through (D7).
 *
 * The name is publisher-local - the record on this machine carries it, the
 * publication itself never does - so it is added HERE rather than in core: it
 * answers "which of my publications is this from", which only the publisher can
 * ask.
 */
export type PublicationCommentEntry = PublicationComment & { publicationName: string };

interface VaultContextType extends VaultState {
  selectVault: () => Promise<void>;
  /** True once the window shows `path`; false when it was left where it is (`AppContext`). */
  openVault: (path: string) => Promise<boolean>;
  /**
   * "Read the vault again" (P1): reconcile the index against the disk AND —
   * when the vault syncs — ask the cloud for a full listing. Returns the report
   * so the caller can show it; never throws for the cloud half.
   */
  refreshVault: (opts?: { silent?: boolean; skipCloud?: boolean }) => Promise<VaultRefreshResult>;
  /** Reconcile a single folder subtree (the fast path on huge vaults). */
  refreshFolder: (folderPath: string) => Promise<void>;
  /** Throw the index away and index every file from scratch (slow, with progress). */
  rebuildIndex: () => Promise<void>;
  /**
   * Refresh the tree/views. Passing the affected file paths marks this as a
   * FILE-ONLY refresh: the expensive folder-structure walk is skipped and
   * consumers can ignore irrelevant paths (P2.5/P2.7). Call without arguments
   * after folder operations or when unsure.
   */
  triggerFileTreeUpdate: (paths?: string[]) => void;
  closeVault: () => void;
  /** Forgets a vault in the recent list — files on disk are untouched. */
  removeRecentVault: (path: string) => Promise<void>;
  setAutoOpenLastVault: (value: boolean) => Promise<void>;
  /** Prepare a personal encrypted workspace and its recovery package. */
  /**
   * Rebuilds the runtime of the vault this window shows (K8, finding 2026-09-03).
   *
   * Every workspace flow used to end in `openVault(state.vaultPath)`, which
   * since the multi-window split only says WHICH vault the window shows — the
   * same path is a no-op, so nothing re-read the security status and the
   * settings kept saying "not set up" until the next app start. This is the
   * real reload; owner windows only.
   */
  reloadVault: () => Promise<void>;
  /**
   * The start's "Rebuild index" for a vault whose index database is damaged
   * (`indexDatabaseFailure`): the database is set aside, an empty one takes
   * its place, and the vault opens with its index built anew. Owner only.
   */
  rebuildIndexDatabase: () => Promise<void>;
  /**
   * The search's "Rebuild index" for the open vault whose full-text index
   * could not be made anew at its open (`readFullTextDamage`): the vault is
   * closed the ordinary way first (unsaved text asked about, a running cycle
   * drained), then the start's rebuild runs. Never in an encrypted workspace.
   * False: nothing happened (the question about unsaved text was answered no).
   * Owner only.
   */
  rebuildDamagedIndexDatabase: () => Promise<boolean>;
  /** Whether the open vault is an encrypted workspace, for the search's notice (`useFullTextDamageNotice`). */
  indexRebuildWorkspace: () => Promise<IndexDatabaseWorkspace>;
  preparePersonalWorkspace: (input: { ownerDisplayName: string; deviceDisplayName: string; fallbackPassphrase?: string }) => Promise<PreparedPersonalWorkspace>;
  activatePersonalWorkspace: (draftId: string, onProgress?: (done: number, total: number) => void) => Promise<{ queued: number; total: number }>;
  unlockPersonalWorkspace: (passphrase?: string) => Promise<void>;
  lockPersonalWorkspace: () => Promise<void>;
  removeRemotePlaintext: (onProgress?: (done: number, total: number) => void) => Promise<number>;
  /** Resumes a `setup-incomplete` conversion using the key bundle already on this device. */
  resumePersonalWorkspaceSetup: (onProgress?: (done: number, total: number) => void) => Promise<{ queued: number; total: number }>;
  changeWorkspacePassphrase: (currentPassphrase: string, nextPassphrase: string) => Promise<void>;
  getWorkspaceKeyStorage: () => Promise<{ stored: WorkspaceKeyStorage | null; available: WorkspaceKeyStorage }>;
  /**
   * Reset content-E2E for the active sync connection (Stilllegen P2): un-brick a
   * connection whose remote `encryption.json` is missing or invalid by dropping
   * this device's `knownEncrypted` pin and retrying the sync. Explicit, confirmed
   * user action — the fail-closed guard is otherwise never weakened.
   */
  resetConnectionEncryption: () => Promise<void>;
  /**
   * Decommission the encrypted workspace on this device (Stilllegen P4): lock +
   * drop the local runtime, status and workspace state, then reopen the vault so
   * it comes back as a plain (or local) vault. Also un-bricks an orphaned
   * workspace whose remote `.pvws/genesis` was deleted. Remote `.pvws/` objects
   * are NOT auto-removed (the object store is immutable) — the user deletes the
   * cloud folder afterwards. Explicit, confirmed action.
   */
  decommissionWorkspace: () => Promise<void>;
  /**
   * Lift encryption entirely (E8): the same teardown as
   * `decommissionWorkspace`, but reopen as a NEW plaintext connection so EVERY
   * local file is re-uploaded to the same cloud as plain text (not only
   * local-only files). The immutable `.pvws/` objects are NOT deleted — the user
   * removes the cloud folder afterwards. Local files are untouched and the
   * upload never deletes anything. Explicit, confirmed action.
   */
  liftWorkspaceEncryption: () => Promise<void>;
  getWorkspaceDiagnostics: () => Promise<{ meta: WorkspaceRuntimeMeta | null; queuedMutations: number; legacyPlaintextPaths: number; quarantine: number; localForks: number }>;
  getWorkspaceGovernance: () => Promise<{
    memberId: string;
    deviceId: string;
    members: PersonalWorkspaceRuntime["policy"]["payload"]["members"];
    devices: PersonalWorkspaceRuntime["policy"]["payload"]["devices"];
    groups: PersonalWorkspaceRuntime["policy"]["payload"]["groups"];
    assignments: PersonalWorkspaceRuntime["policy"]["payload"]["assignments"];
    slices: PersonalWorkspaceRuntime["policy"]["payload"]["slices"];
    /** Slices whose definition cannot be read — they grant nothing and the surface says so. */
    brokenSlices: ReturnType<typeof listBrokenWorkspaceSlices>;
    quarantine: Awaited<ReturnType<SqlWorkspaceStateStore["listQuarantine"]>>;
    localForks: Awaited<ReturnType<SqlWorkspaceStateStore["listLocalForks"]>>;
  }>;
  approveWorkspaceDevice: (tokenOrCode: string) => Promise<string>;
  inspectWorkspacePairingRequest: (tokenOrCode: string) => Promise<{ token: string; deviceName: string; platform: string; memberId: string; fingerprint: string; expiresAt: string }>;
  detectJoinableWorkspace: () => Promise<{ workspaceId: string; fingerprint: string } | null>;
  beginWorkspaceJoin: (invite: WorkspaceInvite, deviceName: string) => Promise<PendingJoin>;
  pollWorkspaceJoin: (fallbackPassphrase?: string) => Promise<boolean>;
  getPendingWorkspaceJoin: () => Promise<PendingJoin | null>;
  cancelPendingWorkspaceJoin: () => Promise<void>;
  revokeWorkspaceDevice: (deviceId: string, reason: string, mode?: WorkspaceRekeyMode) => Promise<void>;
  revokeWorkspaceMember: (memberId: string, reason: string, mode?: WorkspaceRekeyMode) => Promise<void>;
  inviteWorkspaceMember: (displayName: string, role: WorkspaceRole, scopeKind?: "workspace" | "slice" | "object", scopeId?: string | null) => Promise<string>;
  createWorkspaceGroup: (input: { name: string; memberIds: string[]; role: WorkspaceRole; scopeKind?: "workspace" | "slice" | "object"; scopeId?: string | null }) => Promise<string>;
  createWorkspaceSlice: (input: { name: string; definition: { kind: "folder"; folder: string } | { kind: "selection"; objectIds: string[] } | { kind: "dynamic"; definition: WorkspaceDynamicSliceDefinition }; materializedObjectIds: string[]; publication?: { mode: "exact" | "sanitized"; access: "read" | "comment" | "suggest"; provider: "google-drive" | "onedrive" | "nextcloud" | "dropbox" | "webdav" | "s3"; propertyAllowlist?: string[] | null; privateProperties?: string[] } }) => Promise<string>;
  previewWorkspaceSlice: (definition: { kind: "folder"; folder: string } | { kind: "selection"; objectIds: string[] } | { kind: "dynamic"; definition: WorkspaceDynamicSliceDefinition }) => Promise<Array<{ objectId: string; path: string }>>;
  /** Candidates a slice can be built FROM: every workspace object with the tags and properties a rule may ask about. The picker and the rule builder need the same list the preview matches against, so both come from one place. */
  listWorkspaceSliceObjects: () => Promise<WorkspaceSliceObject[]>;
  /** Turns a slice into a publication: its own workspace, its own keys, its own folder. Returns the derived publication id. */
  createSlicePublication: (input: { sliceId: string; name: string; mode: "exact" | "sanitized"; access: "read" | "comment" | "suggest"; provider: PublishedSliceProvider; propertyAllowlist?: string[] | null; privateProperties?: string[] }) => Promise<string>;
  listSlicePublications: () => Promise<WorkspacePublicationRecord[]>;
  /** How many objects the next refresh of each publication would publish, republish or retract - the number behind "N changes pending". */
  listPublicationPendingCounts: () => Promise<Record<string, number>>;
  /** What a publication of these objects would hand out: which properties, links and embeds are removed, plus one before/after sample. Answers before the publication exists, so the wizard can show it. */
  previewSlicePublication: (input: { objectIds: string[]; mode: PublishedSliceMode }) => Promise<PublishedProjectionPreview>;
  /** Mints a recipient of one publication and returns the code that lets them in. Their key opens the publication and nothing else. */
  invitePublicationRecipient: (input: { publicationId: string; displayName: string }) => Promise<{ memberId: string; invite: string }>;
  listPublicationRecipients: (publicationId: string) => Promise<PublicationRecipient[]>;
  /**
   * Closes the door behind one recipient and changes the lock.
   *
   * Does NOT reach the bytes they already hold - the store is put-only and a
   * deletion is a tombstone. The surface has to say that before the click.
   */
  revokePublicationRecipient: (input: { publicationId: string; memberId: string; reason: string }) => Promise<void>;
  /** Retracts everything a publication holds, then forgets it. The provider-side share stays for the publisher to remove. */
  removeSlicePublication: (publicationId: string) => Promise<{ retracted: number; error: string | null }>;
  restoreWorkspaceRecovery: (input: { bytes: Uint8Array; recoveryCode: string; deviceDisplayName: string; fallbackPassphrase?: string; revokeOtherDevices?: boolean }) => Promise<void>;
  rotateWorkspaceRecovery: (input: { bytes: Uint8Array; recoveryCode: string }) => Promise<{ bytes: Uint8Array; recoveryCode: string; activation: RotatedWorkspaceRecovery["anchor"] }>;
  activateWorkspaceRecovery: (activation: RotatedWorkspaceRecovery["anchor"]) => Promise<void>;
  prepareWorkspaceOwnerTransfer: (input: { targetMemberId: string; bytes: Uint8Array; recoveryCode: string }) => Promise<{ bytes: Uint8Array; recoveryCode: string; activation: { anchor: RotatedWorkspaceRecovery["anchor"]; update: WorkspaceGovernanceUpdate; ownerMemberId: string } }>;
  activateWorkspaceOwnerTransfer: (activation: { anchor: RotatedWorkspaceRecovery["anchor"]; update: WorkspaceGovernanceUpdate; ownerMemberId: string }) => Promise<void>;
  /** Acts on one entry or a whole group; a retry answers with what is still open (finding 2026-09-03). */
  updateWorkspaceQuarantine: (quarantineIds: string | readonly string[], action: "retry" | "ignore" | "repaired") => Promise<QuarantineRetryOutcome | null>;
  /** Forgets a local fork once it was compared and resolved (C36). */
  discardLocalFork: (forkId: string) => Promise<void>;
  exportWorkspaceQuarantine: (quarantineId: string) => Promise<Uint8Array | null>;
  /** The JSON diagnosis of the given entries (all when none are named): causes, details, times, keys - no ciphertext. */
  exportWorkspaceQuarantineDiagnostics: (quarantineIds?: readonly string[]) => Promise<string>;
  getWorkspaceCapabilities: (path: string) => Promise<WorkspaceCapability[] | null>;
  listWorkspaceComments: (path: string) => Promise<WorkspaceCommentRecord[]>;
  /** Tries a remark that failed to publish again, right away (K6). */
  retryWorkspaceComment: (outboxId: string) => Promise<void>;
  /** Drops a queued remark that never made it - the person's decision, never the worker's (K6). */
  discardWorkspaceComment: (outboxId: string) => Promise<void>;
  /**
   * Which store serves this vault and how it can hold comments right now
   * (N0/N3): `locked` is the one state the surface has to explain instead of
   * showing an empty list; `hasOutbox` decides whether retry/discard exist.
   */
  getCommentStoreState: () => Promise<CommentStoreState | null>;
  /**
   * What the people this note was published to have written back (D7).
   *
   * A publication is a workspace of its own, so their remarks live there and
   * never touch this vault - which is why they cannot simply appear in
   * `listWorkspaceComments`. Separate from that list on purpose: these come
   * from outside, carry their own author names, and cannot be replied to from
   * here, and a column that blurred the two would misrepresent all three facts.
   */
  listPublicationComments: (path: string) => Promise<PublicationCommentEntry[]>;
  /**
   * Every note of this vault that carries comments, path -> its records.
   * The overview (D9) asks one question about the whole vault; asking it note
   * by note would be one query per note.
   */
  listAllWorkspaceComments: () => Promise<Map<string, WorkspaceCommentRecord[]>>;
  /** Every guest remark in the vault, keyed by the source note's path (F4). */
  listAllPublicationComments: () => Promise<Map<string, PublicationCommentEntry[]>>;
  /** Notes this member wrote; empty without a workspace (F4). */
  listOwnedPaths: () => Promise<Set<string>>;
  /**
   * The member roster of the open workspace, for showing names instead of ids.
   * Deliberately NOT getWorkspaceGovernance: that one also refreshes slice
   * materialization counts and reads quarantine plus local forks — far too much
   * work for a label the editor needs on every note it opens.
   */
  listWorkspaceMembers: () => Promise<WorkspacePolicyMember[]>;
  /**
   * Who this device is as a comment author — the member id in a workspace, the
   * device id in a plain vault. Null when neither exists (no vault open), and
   * then nothing counts as addressed to you.
   */
  getCommentSelfId: () => Promise<string | null>;
  commentOperations: CommentOperationService | null;
  postWorkspaceCommentInput: (input: CommentPostInput) => Promise<void>;
  postWorkspaceComment: (path: string, body: string, parentCommentId?: string | null, anchor?: WorkspaceCommentAnchor | null, suggestion?: { replacement: string } | null, batch?: { batchId: string; index: number; note: string | null } | null) => Promise<void>;
  resolveWorkspaceComment: (path: string, commentId: string, suggestionOutcome?: "applied" | "declined" | null) => Promise<void>;
  /** Deletes a remark by appending a retraction marker (K7): its author, or a member who governs the workspace. */
  retractWorkspaceComment: (path: string, commentId: string) => Promise<void>;
  listWorkspaceRevisions: (path: string) => Promise<WorkspaceRevisionRecord[] | null>;
  readWorkspaceRevision: (revisionId: string) => Promise<Uint8Array>;
}

export const VaultContext = createContext<VaultContextType | undefined>(undefined);

/**
 * The comment surface of an auxiliary window (Vorschlagsmodus, V7): every call
 * is a request to the owner, which answers with its own functions. Module
 * level on purpose - nothing here depends on this window's state, and a
 * memoised object would only add a dependency the context value has to track.
 */
function clientComments(vaultPath: string | null): Pick<VaultContextType, "postWorkspaceCommentInput" | "getWorkspaceCapabilities" | "listWorkspaceComments" | "listPublicationComments" | "listWorkspaceMembers" | "getCommentSelfId" | "postWorkspaceComment" | "resolveWorkspaceComment" | "retractWorkspaceComment" | "retryWorkspaceComment" | "discardWorkspaceComment" | "getCommentStoreState"> {
  const scope = { vaultPath };
  return {
  getWorkspaceCapabilities: (path) => getWindowBus().then((bus) => bus.request("comment-capabilities", { path }, scope)),
  listWorkspaceComments: (path) => getWindowBus().then((bus) => bus.request("comment-list", { path }, scope)),
  listPublicationComments: (path) => getWindowBus().then((bus) => bus.request("comment-list-publication", { path }, scope)),
  listWorkspaceMembers: () => getWindowBus().then((bus) => bus.request("comment-members", {}, scope)),
  getCommentSelfId: () => getWindowBus().then((bus) => bus.request("comment-self", {}, scope)),
  // A remark with its operation's identity is that operation, however often it is tried (A15).
  postWorkspaceCommentInput: (input) => getWindowBus().then((bus) => bus.request("comment-post", input, input.identity ? { ...scope, attempt: `comment-${input.identity.commentId}` } : scope)),
  postWorkspaceComment: (path, body, parentCommentId = null, anchor = null, suggestion = null, batch = null) =>
    getWindowBus().then((bus) => bus.request("comment-post", { path, body, parentCommentId, anchor, suggestion, batch }, scope)),
  resolveWorkspaceComment: (path, commentId, suggestionOutcome = null) => getWindowBus().then((bus) => bus.request("comment-resolve", { path, commentId, suggestionOutcome }, scope)),
  retractWorkspaceComment: (path, commentId) => getWindowBus().then((bus) => bus.request("comment-retract", { path, commentId }, scope)),
  retryWorkspaceComment: (outboxId) => getWindowBus().then((bus) => bus.request("comment-retry", { outboxId }, scope)),
  discardWorkspaceComment: (outboxId) => getWindowBus().then((bus) => bus.request("comment-discard", { outboxId }, scope)),
  getCommentStoreState: () => getWindowBus().then((bus) => bus.request("comment-state", {}, scope)),
};
}

/**
 * The revision history of a workspace note, from an auxiliary window (finding
 * 2026-09-07): the version history of a popped-out note in an encrypted
 * workspace. The runtime is the owner's, so both reads are requests; bytes
 * come back base64 because a Uint8Array does not survive the wire.
 */
const CLIENT_WORKSPACE_HISTORY: Pick<VaultContextType, "listWorkspaceRevisions" | "readWorkspaceRevision"> = {
  listWorkspaceRevisions: (path) => getWindowBus().then((bus) => bus.request("workspace-revisions", { path })),
  readWorkspaceRevision: (revisionId) =>
    getWindowBus()
      .then((bus) => bus.request("workspace-revision-read", { revisionId }))
      .then(({ base64 }) => {
        const binary = atob(base64);
        const out = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
        return out;
      }),
};

// Store filename lives with the desktop settings adapter now (ADR 0011);
// re-exported here because many modules import their store KEYS from this hub.
export { STORE_KEY } from "../services/settingsStore";

/**
 * Default sync poll interval in seconds, and the lowest value we allow.
 *
 * A FUNCTION rather than a constant on purpose (C20). Reading the shared
 * defaults table while THIS module loads reaches across a package boundary, and
 * stage D gave the bundler a chunk order that evaluates this module before the
 * one holding the table: the production bundle then died on startup with an
 * empty window, which is precisely the failure moduleInitBoundary.test.ts
 * describes and its budget used to tolerate here. Inside a function the same
 * read is safe - by the time anything calls it, every chunk is loaded.
 */
export function defaultSyncIntervalSeconds(): number {
  return profileDefault<number>("syncIntervalSeconds")!;
}
export const MIN_SYNC_INTERVAL_SECONDS = 5;

// Snapshot failures (full disk, blocked .plainva dir) must be visible but not
// spammy — a full disk would otherwise toast on every debounced save. The
// write itself is NOT blocked by a failing snapshot (BackupVaultAdapter P1.1).
const SNAPSHOT_ERROR_TOAST_INTERVAL_MS = 60_000;
let lastSnapshotErrorToastAt = 0;
function reportSnapshotFailure(path: string): void {
  const now = Date.now();
  if (now - lastSnapshotErrorToastAt < SNAPSHOT_ERROR_TOAST_INTERVAL_MS) return;
  lastSnapshotErrorToastAt = now;
  toast.warning(i18n.t("backup.snapshotFailed", { path }));
}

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
    run: () => window.dispatchEvent(new CustomEvent("plainva-open-sync-settings")),
  });
}

/** Per-vault sync-interval store key (interval is configured per vault). */
export const syncIntervalKey = (vaultPath: string) =>
  `syncIntervalSeconds_${btoa(unescape(encodeURIComponent(vaultPath)))}`;

// The daily-note naming lives beside the window that may need it without this
// context (an auxiliary window's vault, F8 of release 0.9.0).
export { dailyNotesFolderKey, dailyNotesFormatKey, readDailyDayOfPath, readDailyNaming } from "../services/dailyNaming";
export const templateFolderKey = (vaultPath: string) => `templateFolder_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Folder → template mapping (plan Vorlagen-Engine P4), a `FolderTemplateRule[]`. */
export const folderTemplatesKey = (vaultPath: string) => `folderTemplates_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** OKF type → template mapping (P4b), a `TypeTemplateRule[]`. */
export const typeTemplatesKey = (vaultPath: string) => `typeTemplates_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Where dropped/pasted files land (S17); empty = beside the note, as before. */
export const inboxFolderKey = (vaultPath: string) => `inboxFolder_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const attachmentFolderKey = (vaultPath: string) => `attachmentFolder_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/**
 * Extra file extensions this vault opens as text (C15). A `string[]`; the
 * built-in list in `openTarget.ts` is never reduced by it.
 */
export const textFileExtensionsKey = (vaultPath: string) => `textFileExtensions_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const dailyNoteTemplateKey = (vaultPath: string) => `dailyNoteTemplate_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const extendedDatabasesKey = (vaultPath: string) => `extendedDatabases_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Standard task database (PIM plan 1a): vault-relative path of the `.base`
 * that promoted checkbox tasks (and later synced external tasks) land in. */
export const taskDatabaseKey = (vaultPath: string) => `taskDatabase_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Meetings folder (PIM stage 2c): vault-relative folder for notes created via
 * "Termin → Meeting-Notiz" in the calendar tab. Default "Meetings". */
export const meetingFolderKey = (vaultPath: string) => `meetingFolder_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Meeting-note template (plan Befunde 24.09., E24): a template name in the
 * templates folder, or a vault path; "" = the built-in note. */
export const meetingNoteTemplateKey = (vaultPath: string) => `meetingNoteTemplate_${btoa(unescape(encodeURIComponent(vaultPath)))}`;

/** What this vault's settings say about its templates (`templateNotesOf`, B26). */
export async function readTemplateNoteSettings(vaultPath: string): Promise<TemplateNoteSettings> {
  const store = await getSettingsStore();
  const [templateFolder, dailyTemplate, meetingTemplate, folderTemplates, typeTemplates] = await Promise.all([
    store.get<string>(templateFolderKey(vaultPath)),
    store.get<string>(dailyNoteTemplateKey(vaultPath)),
    store.get<string>(meetingNoteTemplateKey(vaultPath)),
    store.get(folderTemplatesKey(vaultPath)),
    store.get(typeTemplatesKey(vaultPath)),
  ]);
  return {
    templateFolder: templateFolder ?? "Templates",
    dailyTemplate: dailyTemplate ?? "",
    meetingTemplate: meetingTemplate ?? "",
    folderTemplates: parseFolderTemplateRules(folderTemplates),
    typeTemplates: parseTypeTemplateRules(typeTemplates),
  };
}
/** Default calendar for new events ("<accountId> <calId>"): new events preselect
 * it. Empty/invalid falls back to the first writable calendar. */
export const defaultCalendarKey = (vaultPath: string) => `defaultCalendar_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const DEFAULT_MEETING_FOLDER = "Meetings";
/** Mail capture folder (PIM stage 5): captured e-mail notes + .eml files. */
export const mailFolderKey = (vaultPath: string) => `mailFolder_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const DEFAULT_MAIL_FOLDER = "Mail";
/** Per-vault opt-in: always load remote https images in the mail viewer.
 * Default OFF — loading a remote image is a tracking beacon by definition. */
export const mailRemoteImagesKey = (vaultPath: string) => `mailRemoteImages_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/**
 * Per-vault: may a comment write its anchor pair into the Markdown (Stufe D,
 * SD2)? Default ON - an anchor that survives an edit is the whole point of
 * anchoring. Off falls back to the stored quote, which still resolves but
 * drifts once the passage around it changes. A VAULT setting, not a per-device
 * one: the markers land in the note, so one device writing them while another
 * does not would leave the same vault half-marked.
 */
export const commentAnchorsKey = (vaultPath: string) => `commentAnchors_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Whether open suggestions are drawn in the text of this vault's notes (K5). */
export const commentInlineKey = (vaultPath: string) => `commentInline_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** "open" | "closed": the last hand-set state of the comment column in this vault (K3). */
export const commentColumnKey = (vaultPath: string) => `commentColumn_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const SHOW_COMPATIBILITY_WARNING_KEY = "showCompatibilityWarning";
/**
 * Global (not per-vault) opt-in: reopen the last vault on start instead of the
 * splash screen. Default OFF — the splash is the standard entry (maintainer,
 * 2026-07-04); the checkbox lives on the splash and in Settings/General.
 */
export const AUTO_OPEN_LAST_VAULT_KEY = "autoOpenLastVault";

/** OKF write rule: every file Plainva creates gets at least `type` (the bundle's
 * `okf_version` lives in the root index.md only — OKF v0.2, E1 2026-08-20). */
export const defaultNoteTypeKey = (vaultPath: string) => `defaultNoteType_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const dailyNoteTypeKey = (vaultPath: string) => `dailyNoteType_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** Heading the journal entries of a daily note stand under (plan Journal, E3); empty = "Journal". */
export const journalHeadingKey = (vaultPath: string) => `journalHeading_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/**
 * When this vault's day ends, minutes after midnight (plan Journal-Erweiterungen,
 * E1). 0 - the default - means midnight, and everything behaves as it always
 * did. It moves the DIARY only: the daily note and the journal. An appointment
 * at 01:30 is still on the day the clock says.
 */
export const dayEndsAtKey = (vaultPath: string) => `dayEndsAt_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/**
 * Which frontmatter property rates a day (plan Journal-Erweiterungen, E5);
 * empty = this vault rates no days, and the journal head shows no marks.
 */
export const journalMoodPropertyKey = (vaultPath: string) => `journalMoodProperty_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
export const DEFAULT_NOTE_TYPE = "Note";
export const DEFAULT_DAILY_NOTE_TYPE = "Daily Note";
/**
 * The name "Mark as reviewed" writes as `verified: human:<name>` (OKF 0.2,
 * plan P3b, D1). Per vault and DEVICE-LOCAL on purpose — it is not in the
 * profile catalogue: the reviewer is the person at this keyboard, and a
 * second device (or a second person sharing the vault) must not inherit it.
 */
export const verifierNameKey = (vaultPath: string) => `verifierName_${btoa(unescape(encodeURIComponent(vaultPath)))}`;
/** One-time vault-open conversion offer; a dismissal is remembered per vault. */
export const okfPromptDismissedKey = (vaultPath: string) => `okfPromptDismissed_${btoa(unescape(encodeURIComponent(vaultPath)))}`;

/**
 * How this window runs the vault (multi-window P0).
 *
 * "owner" is the central window: it builds the indexer, the file watcher, the
 * sync chain, the workspace worker, the PIM worker, the schedulers and the undo
 * queues, and it holds every write path. "client" is an auxiliary window: it
 * reads the vault and the index directly and hands mutations to the owner over
 * the window bus (services/clientVault.ts). There is deliberately no third mode
 * and no half-owner — two windows running the same background service is the
 * failure this architecture exists to prevent.
 */
export type VaultMode = "owner" | "client";

/** The vault-lifecycle half of the context — owner-only in a client window. */
type VaultLifecycleApi = Pick<
  VaultContextType,
  | "selectVault"
  | "openVault"
  | "closeVault"
  | "refreshVault"
  | "rebuildIndex"
  | "removeRecentVault"
  | "setAutoOpenLastVault"
>;

const ownerOnly = (name: string) => `${name} is owner-only; an auxiliary window cannot run it`;

export const VaultProvider: React.FC<{
  /** Absent for a background runtime: a vault another window is showing. */
  children?: ReactNode;
  mode?: VaultMode;
  /** Client mode only: which vault this window shows. */
  clientVaultPath?: string | null;
  /**
   * Owner mode: the vault this instance runs (stage D). One provider per held
   * vault, so the path is fixed for the life of the instance — switching vaults
   * mounts another provider rather than reloading this one, which is why the
   * runtime can be torn down by simply unmounting.
   */
  vaultPath?: string | null;
  /**
   * The app layer is still reading which vault to reopen. Without it the very
   * first paint would be the splash for the few milliseconds the settings read
   * takes, and an auto-opening start would flash it before the loading screen.
   */
  appBooting?: boolean;
}> = ({ children, mode = "owner", clientVaultPath = null, vaultPath: ownerVaultPath = null, appBooting = false }) => {
  // Per instance, not per process (stage D): with one provider per held vault
  // a module-level tracker would let the second vault's load abort the first.
  // It still does what it always did — swallow React Strict Mode's double call.
  const activeLoadPathRef = useRef<string | null>(null);
  /** The background ask of a held folder (R8): cancelled on every load and teardown, asked again by hand. */
  const encryptedRemoteRetryRef = useRef<{ cancel: () => void; askNow: () => void } | null>(null);
  useEffect(() => {
    const askNow = () => encryptedRemoteRetryRef.current?.askNow();
    window.addEventListener("plainva-recheck-held-folder", askNow);
    return () => window.removeEventListener("plainva-recheck-held-folder", askNow);
  }, []);
  const loadAbortRef = useRef<AbortController | null>(null);
  // The fence of the running vault's runtime (`createVaultCallOff`): a close that gives up waiting calls it off.
  const callOffRef = useRef<VaultCallOff | null>(null);
  // What the running vault owes its sync queue (`chain.queueing`): a close gives it its last attempt before the call-off.
  const owedRef = useRef<{ flush(): Promise<void> } | null>(null);
  // The folder the running vault's sync uses: a close parks the runtime's end under it too (`parkClosingSyncPlace`).
  const syncPlaceRef = useRef<SyncStateBinding | null>(null);
  // The runtime of the vault on screen as the last load left it — read by a reload and by a step that left the
  // vault (`stopSyncForStep`): React's state of the render that began them may be older than the runtime.
  const runtimeRef = useRef<{ path: string; load: AbortSignal; worker: VaultState["syncWorker"]; indexer: VaultState["indexer"]; indexQueue: VaultState["indexQueue"]; db: VaultState["dbAdapter"]; belowChain: VaultState["belowChainAdapter"]; workspaceState?: SqlWorkspaceStateStore | null } | null>(null);
  // Set exactly when this provider is taken down (its unmount): a step still running opens the vault no more. A
  // teardown inside the provider (the index rebuilt, then the vault loaded again) is no leaving.
  const providerGoneRef = useRef(false);
  useEffect(() => {
    providerGoneRef.current = false;
    return () => {
      providerGoneRef.current = true;
    };
  }, []);
  // Recents, the last-vault memory, auto-open and the three lifecycle entry
  // points live one level up (contexts/AppContext.tsx) — they outlive any
  // single vault. They are re-exported through this context so the sixty-one
  // useVault() consumers keep the shape they already had.
  const {
    shownVault,
    recentVaults,
    autoOpenLastVault,
    openVault,
    selectVault,
    closeVault,
    removeRecentVault,
    setAutoOpenLastVault,
  } = useApp();
  const [state, setState] = useState<VaultState>({
    vaultPath: null,
    vaultAdapter: null,
    backupAdapter: null,
    belowChainAdapter: null,
    dbAdapter: null,
    indexer: null,
    queryService: null,
    graphService: null,
    pimRuntime: null,
    isLoading: true,
    error: null,
    indexDatabaseFailure: null,
    fileTreeVersion: 0,
    treeStructureVersion: 0,
    fileTreeVersionPaths: null,
    syncWorker: null,
    workspaceSecurityStatus: null,
    indexQueue: null,
    recentVaults: [],
    autoOpenLastVault: false,
  });

  useEffect(() => () => clearPinboardCache(state.queryService), [state.queryService]);

  // Raw (unwrapped) sync target of the open vault, captured before the content-E2E
  // decorator wraps it. Held on a ref (not state) so the encryption activation can
  // write the remote manifest + drive the migration sweep synchronously, without
  // waiting for a state update. null when no vault/sync connection is open.
  /** Coalesces overlapping refresh requests (F5 spam, focus + interval landing together). */
  const refreshInFlightRef = useRef<Promise<VaultRefreshResult> | null>(null);
  /** Last automatic refresh per half, for the focus/interval throttles (E4/E11). */
  const autoRefreshMarksRef = useRef({ local: 0, cloud: 0 });
  const syncTargetRef = useRef<ISyncTarget | null>(null);
  /** The settings-only sync of a vault whose files are off (E3; second review, B3). */
  const settingsOnlyRef = useRef<SettingsOnlySync | null>(null);
  const stopSettingsOnly = async () => {
    const running = settingsOnlyRef.current;
    settingsOnlyRef.current = null;
    await running?.stopAndDrain();
  };
  /** Whether files were off for the vault when it was opened - a change arriving with the profile reopens it. */
  const filesOffAtLoadRef = useRef<{ path: string; filesOff: boolean } | null>(null);
  const syncProviderRef = useRef<SyncProviderId | null>(null);
  const workspaceStateRef = useRef<SqlWorkspaceStateStore | null>(null);
  const workspaceRuntimeRef = useRef<PersonalWorkspaceRuntime | null>(null);
  const workspacePlaneVaultRef = useRef<string | null>(null);
  const commentLifetimeRef = useRef({ vaultPath: state.vaultPath, adapter: state.vaultAdapter });
  useLayoutEffect(() => { commentLifetimeRef.current = { vaultPath: state.vaultPath, adapter: state.vaultAdapter }; }, [state.vaultPath, state.vaultAdapter]);
  /** Client mode: the read/render services, kept for disposal on unmount. */
  const clientServicesRef = useRef<ClientVaultServices | null>(null);
  const isClient = mode === "client";
  /** This window's label — the key the owner refcounts its runtimes by. */
  const windowLabel = isClient ? currentWindowParams().label : null;

  // Incremental indexing for changed-path batches (watcher events, sync pulls)
  // lives in services/incrementalIndexQueue.ts (P2.5): loadVault creates one
  // serialized queue per vault and maps its batch results to version bumps.

  const loadVault = async (path: string, isNewConnection?: boolean) => {
    // The owner path below builds indexer, watcher, sync worker, workspace
    // worker, PIM runtime and the schedulers. A client window must never run
    // it — loud rather than silent, because a second set of services shows up
    // as duplicate reminders and a token refresh race, not as an error.
    if (isClient) throw new Error(ownerOnly("loadVault"));
    encryptedRemoteRetryRef.current?.cancel();
    encryptedRemoteRetryRef.current = null;

    // If we're already loading this exact path, ignore the duplicate call — and say so: a step's reopen asks
    // whether the load it called is the one that opens the vault (`workspaceSteps.ts`, `step.reopen`).
    if (activeLoadPathRef.current === path) {
      console.log(`[VaultContext] Already loading ${path}, skipping duplicate call`);
      return false;
    }
    
    // If we are loading a DIFFERENT path, abort the old one (basic tracking)
    if (activeLoadPathRef.current && activeLoadPathRef.current !== path) {
      console.log(`[VaultContext] Aborting previous load of ${activeLoadPathRef.current} in favor of ${path}`);
      loadAbortRef.current?.abort();
    }

    activeLoadPathRef.current = path;
    // The load that opened the vault on screen: a reload of it calls that load off first, as a close does.
    const previousLoad = loadAbortRef.current;
    const loadController = new AbortController();
    loadAbortRef.current = loadController;
    const currentAbortSignal = loadController.signal;
    // What this load starts on its way; a load that is called off stops it
    // again instead of leaving it running for a vault nobody has open (3.120).
    const loadStarts = new LoadStarts(path, currentAbortSignal);

    try {
      setState(s => ({ ...s, isLoading: true, error: null, indexDatabaseFailure: null, loadingProgress: undefined, loadingPath: path }));
      syncStatusStore.reset(path);

      // A previous runtime for this very vault may still be draining (stage D):
      // the last window looking away starts the drain and cannot await it, so
      // the next open does. Without this wait, closing and reopening a vault in
      // quick succession would put two workers on one queue.
      // A runtime of this very vault still running (a reload): it closes the way
      // a close does — drafts, saves, then the sync step — never called off
      // before its saves had their chance.
      const live = runtimeRef.current?.path === path ? runtimeRef.current : state.vaultPath === path ? { worker: state.syncWorker, indexer: state.indexer, indexQueue: state.indexQueue } : null;
      if (live && (live.worker || callOffRef.current)) {
        const fence = callOffRef.current;
        callOffRef.current = null;
        const owed = owedRef.current;
        owedRef.current = null;
        const syncPlace = syncPlaceRef.current;
        syncPlaceRef.current = null;
        const settingsOnly = settingsOnlyRef.current;
        settingsOnlyRef.current = null;
        settingsOnly?.stop();
        live.worker?.stop();
        runtimeRef.current = null;
        // As `teardownVault`: the previous load's signal goes, so its index stops scanning and the close does not
        // wait out a full scan (nor name it as a sync step).
        previousLoad?.abort();
        await closeVaultRuntime({ path, worker: live.worker, settingsOnly, indexer: live.indexer, indexQueue: live.indexQueue, fence, owed, syncPlace }).closed;
      }
      // Never two runtimes at one vault: a previous one opens the way only once
      // it has ended — its close through and none of its calls open (text 7).
      await perfMeasure("vault open: previous drain", () => waitForClosingVault(awaitVaultTeardown(path), vaultLabel(path), { signal: currentAbortSignal }));
      // Called off while it waited (its provider went): it opens nothing.
      if (currentAbortSignal.aborted) return;

      // Which extra file types this vault opens as text (C15). It belongs to
      // the vault, so it is installed with the vault and not by whoever first
      // renders a path — a surface that had to remember to pass it would be
      // the second truth `openTarget` exists to prevent.
      setExtraTextExtensions(await (await getSettingsStore()).get<string[]>(textFileExtensionsKey(path)) ?? []);

      // The settings-only sync of a vault with files off goes with it (second review, B3).
      await stopSettingsOnly();

      // Keychain entries move to their readable names (P6) — deliberately NOT
      // awaited. It is a dozen keychain round-trips, and putting them in front
      // of the vault would make every open wait for housekeeping. It can run
      // alongside because readers try both names: whichever one exists at the
      // moment of the read is found, and the old entry is only deleted after
      // the new one has been read back, so there is no window with neither.
      void migrateVaultKeychainSlots(path, credentialManager).catch((e) =>
        console.error("[VaultContext] keychain slot migration failed", e),
      );
      state.pimRuntime?.stop();

      if (currentAbortSignal.aborted) return;

      // Counted, so the way out waits for a write on its way (`inflightWrites.ts`):
      // every write of the chain above ends here. Whose it is, is counted at the
      // top (`personVaultAdapter` below); here it is the sync's as much as the person's.
      // Fenced: a close that gives up waiting calls this runtime off, and then
      // nothing of it writes the vault or its index database any more (`createVaultCallOff`).
      const callOff = createVaultCallOff();
      callOffRef.current = callOff;
      loadStarts.fence(callOff);
      const tauriVaultAdapter = countWrites(callOff.storage(new TauriVaultAdapter(path)), "background");
      await perfMeasure("vault open: native filesystem", () => tauriVaultAdapter.initialize());
      await tauriVaultAdapter.createDir(".plainva");

      // Retention (snapshot interval / max count / max age) is per-vault
      // configurable; settings changes are pushed in via updatePolicy without
      // a vault reload (plainva-backup-settings-changed listener below).
      const retentionStore = await getSettingsStore();
      const retentionPolicy = await loadBackupRetentionSettings(retentionStore, path);
      const versionsOptions: BackupVaultAdapterOptions = {
        policy: retentionPolicy,
        onBackupError: reportSnapshotFailure,
        onLargeFileTrimmed: (file, size) => {
          void noteLargeFileTrimmed(
            {
              store: retentionStore,
              vaultKey: btoa(unescape(encodeURIComponent(path))),
              notify: (p, mb) => toast.info(i18n.t("backup.largeFileTrimmed", { path: p, mb })),
            },
            file,
            size
          );
        },
      };

      // The SQLite index lives in the OS app-data dir, not in the vault (WP5 5b):
      // a network-drive vault paid a round-trip per index statement on every save.
      // Backups stay in the vault; an existing in-vault DB is migrated once.
      // One that does not open is said in words at the start, and set aside there when it is damaged (`IndexDatabaseOpenError`).
      const { dbPath, dbAdapter: openedDatabase } = await perfMeasure("vault open: database", () => openIndexDatabase(path));
      const dbAdapter = callOff.database(openedDatabase);
      // What the index recorded about itself (a failed numbering of its full-text rows) goes into the diagnostics export.
      await logIndexDiagnostics(dbAdapter, "desktop folder");
      // Built anew at the start: its calendar and task accounts come back from the vault's copy of the profile, before anything reads them.
      if (await indexDatabaseWasRebuilt(dbPath)) {
        await restoreDesktopAccountsAfterRebuild(path, dbAdapter, tauriVaultAdapter).catch(reportingTo("accounts:restore-after-rebuild"));
      }

      // The sync's modules load once, here (review of L5, 2026-11-25): no check of the open's abort below waits on
      // a module's load between the check and what it guards.
      const sync = await syncModules();
      const syncQueue = new sync.SyncQueue(dbAdapter);
      const workspaceSecurityStatus = await perfMeasure("vault open: workspace status", () => getWorkspaceSecurityStatus(path));
      // A status an older version kept with a parse failure's words is cut where it lies (review B1); shown cut already.
      if (workspaceSecurityStatus) void scrubWorkspaceSecurityStatus(path).catch(reportingTo("workspace:status-cut"));
      // "Locked" and "no key bundle here" are different answers and need different offers
      // (finding 2026-08-25, B6). They used to arrive as the same null.
      // A key bundle nobody could read is neither missing nor locked (finding
      // 2026-12-28): the vault says the keychain could not be read, and the
      // saved status stays as it was.
      const { access: workspaceAccess, unreadable: workspaceKeyUnreadable } = workspaceSecurityStatus
        ? await readWorkspaceAccess(() => readWorkspaceRuntime(path))
        : { access: null, unreadable: false };
      const workspaceRuntime = workspaceAccess?.state === "unlocked" ? workspaceAccess.runtime : null;
      // The module before the runtime: whatever reads the runtime from here on finds the module loaded.
      if (workspaceSecurityStatus) await workspaceModule();
      workspacePlaneVaultRef.current = path;
      workspaceRuntimeRef.current = workspaceRuntime;
      let resolvedWorkspaceSecurityStatus = workspaceSecurityStatus;
      const workspaceStateStore = workspaceSecurityStatus ? new (await workspaceModule()).SqlWorkspaceStateStore(dbAdapter) : null;
      workspaceStateRef.current = workspaceStateStore;
      // With the workspace's state: what the worker brought from another
      // device is nothing the index reports for this one (finding 2026-10-12).
      // The chain every write of the app goes through, in its one order
      // (`buildVaultChain`, stability plan R2): the versions over the files,
      // with the workspace's permission check above them, the queue, and the
      // conflict guard on top. What the worker brings from another device is
      // nothing the index reports for this one (finding 2026-10-12).
      const chain = buildVaultChain(desktopChainPorts({
        vaultPath: path,
        storage: tauriVaultAdapter,
        versions: versionsOptions,
        deviceId: await getDeviceId(),
        db: dbAdapter,
        queue: syncQueue,
        workspace: workspaceStateStore ? { state: workspaceStateStore, runtime: workspaceRuntime } : null,
        confirm: (question) => appConfirm({ ...question, kind: "warning" }),
      }));
      owedRef.current = chain.queueing;
      loadStarts.owes(chain.queueing);
      const backupVaultAdapter = chain.belowChain;
      const permissionedWorkspaceAdapter = chain.permissions;
      const syncRepo = chain.syncRepo!;
      const vaultAdapter = chain.files;
      // What the surfaces write through — the editor, a field, a remark, another
      // window by way of the owner bus: the person's writes. A write of theirs
      // the way out did not see land is said at the next start; the sync and the
      // index, which take `vaultAdapter` itself, are not (review 2026-11-17).
      const personVaultAdapter = countWrites(vaultAdapter, "person");
      // The same for the lowest writable link: remarks, the workspace's steps
      // and a restored version write there for the person; the sync, the
      // settings sync and the deletion journal take `backupVaultAdapter` itself.
      // Every handoff of a link of the chain is named in `writeOwners.test.ts`.
      const personBelowChain = countWrites(backupVaultAdapter, "person");

      // F57: the one-time switch-over takes what already worked here as
      // confirmed, before the sync, the calendar or mail send a password.
      await settleVaultEndpointConfirmations(path, dbAdapter).catch((e) =>
        console.error("[VaultContext] confirming the addresses in use failed", e),
      );

      // Read this vault's sync credentials once: decides whether locally-detected changes
      // get enqueued for push, and which target the worker uses below. The five
      // slots are independent keychain entries: read side by side, not one
      // after the other (performance plan L4, finding B10).
      // A slot that could not be read is not an empty one (finding
      // 2026-12-18): it is asked once more, and if it still fails the vault
      // says so instead of opening without its file sync in silence.
      const credentialReads = await Promise.all([
        readStoredSignIn("drive", () => perfMeasure("vault open: drive credentials", () => credentialManager.getDriveCredentials(path))),
        readStoredSignIn("webdav", () => perfMeasure("vault open: webdav credentials", () => credentialManager.getWebDavCredentials(path))),
        readStoredSignIn("onedrive", () => perfMeasure("vault open: onedrive credentials", () => credentialManager.getOneDriveCredentials(path))),
        readStoredSignIn("dropbox", () => perfMeasure("vault open: dropbox credentials", () => credentialManager.getDropboxCredentials(path))),
        readStoredSignIn("s3", () => perfMeasure("vault open: s3 credentials", () => credentialManager.getS3Credentials(path))),
      ] as const);
      const [driveCreds, webdavCreds, oneDriveCreds, dropboxCreds, s3Creds] = [
        credentialReads[0].value, credentialReads[1].value, credentialReads[2].value, credentialReads[3].value, credentialReads[4].value,
      ] as const;
      const unreadableRead = (["drive", "webdav", "onedrive", "dropbox", "s3"] as const).find((_, i) => !!credentialReads[i]!.unreadable) ?? null;
      // Whether this device can open the vault's provider is ONE rule, shared
      // with the account surface — see `fileSyncAccess.ts` for why it may not
      // be restated per caller.
      const [driveTokenProvider, oneDriveTokenProvider] = await Promise.all([
        driveCreds ? fileBrokerTokenProvider(path, { provider: "drive", ...driveCreds }) : undefined,
        oneDriveCreds ? fileBrokerTokenProvider(path, { provider: "onedrive", ...oneDriveCreds }) : undefined,
      ]);
      const filesViaBroker = { drive: !!driveTokenProvider, onedrive: !!oneDriveTokenProvider };
      const fileAccess = resolveFileSyncAccess(
        { drive: driveCreds, onedrive: oneDriveCreds, dropbox: dropboxCreds, s3: s3Creds, webdav: webdavCreds },
        filesViaBroker,
        await unconfirmedSyncSlots(path, { s3: s3Creds, webdav: webdavCreds }),
      );
      // Files switched off for the vault (E3) or paused on this device: the
      // vault opens without a target and queues nothing (plan "Verbinden", V2/V3).
      // Files off for the vault keeps the settings profile moving (settings
      // only, second review B3); paused here or signed out stops everything.
      const [filesOffHere, pausedHere] = await Promise.all([filesOffForVault(path), isSyncPausedHere(path)]);
      // Said only for a vault that syncs through that provider (review F2).
      const unreadableCredentials = unreadableSlotOfVault(unreadableRead, fileAccess, !!unreadableRead && (await vaultSyncsThrough(path, unreadableRead)));
      const filesRun = filesRunState({ filesOff: filesOffHere, pausedHere, signedOut: !!fileAccess.signedOut });
      // Standing still is said the way the phone says it: paused reads as off,
      // signed out here as "Sign-in needed", with the way to the sign-in (third
      // review, finding 3). Signed out used to end as plain idle.
      // An address this device has not confirmed is no sign-out: the status
      // names it and the dialog asks for the confirmation (review of F57, O3).
      const unconfirmed = fileAccess.unconfirmed ? confirmationEndpoint(fileAccess.blocked === "s3" ? s3Creds?.endpoint : webdavCreds?.url) : null;
      const stoppedStatus = filesRun === "stopped" ? filesStoppedStatus({ pausedHere, signedOut: !!fileAccess.signedOut, unconfirmed }) : null;
      const signInAccountId = stoppedStatus?.signInNeeded && fileAccess.blocked ? await filesAccountIdForVault(path, fileAccess.blocked) : undefined;
      filesOffAtLoadRef.current = { path, filesOff: filesOffHere };
      // The target is built for a settings-only vault too - it carries the profile.
      const filesStopped = filesRun === "stopped";
      const driveReady = !filesStopped && fileAccess.ready.drive;
      const oneDriveReady = !filesStopped && fileAccess.ready.onedrive;
      const dropboxReady = !filesStopped && fileAccess.ready.dropbox;
      const s3Ready = !filesStopped && fileAccess.ready.s3;
      const webdavReady = !filesStopped && fileAccess.ready.webdav;
      // S3 and WebDAV read their listings as XML (about 100 KB with the parser): their module loads only for a vault that
      // uses one — here, with the open's other modules and before any check of its abort (package B1b).
      const xmlTargets = await loadSyncXmlTargets(needsSyncXmlTargets({ s3Ready, s3Creds, webdavReady, webdavUrl: webdavCreds?.url }));
      /**
       * A provider IS configured for this vault, but nothing can open it.
       * Without saying so the load ended as plain "idle" with no provider: the
       * account card kept claiming "connected" while the file sync was silently
       * off, and the only symptom was that nothing ever arrived (finding
       * 2026-08-19, same class as 2026-07-30). Being unable to reach an account
       * is a state worth showing, not a reason to go quiet.
       */
      const unusableProvider = filesRun === "running" ? fileAccess.blocked : null;
      const filesConfiguredWithoutAccess = unusableProvider !== null;
      // Changes are queued for a vault with a provider even while its files stand still (review finding 4).
      const queuesChanges = queuesLocalChanges(fileAccess);

      // Files created/modified outside Plainva's own write path (another editor, the OS)
      // are indexed but were never enqueued. Push them when this vault has a sync target.
      // The index's callbacks and the sweep of what an ended app left owed
      // (`sweepOwedToRemote`, R22) queue through this one place, which says
      // what came of each entry: queued, refused, or failed (review F1).
      const localQueueing = createLocalQueueing({
        queuesChanges: () => queuesChanges,
        permission: () => permissionedWorkspaceAdapter
          ? (p, isChange) => permissionedWorkspaceAdapter.authorizeExternalChange(p, isChange)
          : null,
        workspace: () => workspaceStateStore,
        plain: () => syncQueue,
        // No sync target: just drop the stale state row.
        withoutTarget: (p) => syncRepo.deleteSyncState(p),
        onQueued: () => window.dispatchEvent(new CustomEvent("plainva-sync-queued")),
        // Into the diagnostics as every failure on a write path (stability plan R4).
        onError: (what, e) => reportBackground(`sync:queue-${what}`, e),
      });
      const enqueueLocalChange = (changedPath: string) => localQueueing.change(changedPath);

      // Only the initial full index below reports progress into React state (P3).
      let reportInitialProgress = true;
      // Defer the initial-index push enqueue until the first pull establishes the base
      // (3c). A COLD/rebuilt index sees EVERY local file as "new"; enqueuing them all as
      // pushes let a rebuilt DB blindly overwrite a possibly-newer remote (the reported
      // mass data loss). The first pull's reconcile adopts/merges the remote instead, and
      // onFirstCycleComplete then sweeps only the genuinely local-only files.
      let deferInitialEnqueue = true;
      // The index is owed a full scan until it is known to have had one — a
      // cold index until its first scan goes through, a warm one on which none
      // ever did (`indexComplete`; issue 125). Every file such a scan did not
      // reach is still "new" to it, so the deferral above holds until then, and
      // the task reconciler creates no notes either: the anchors it looks for
      // come from the index. Owed from the start, so no cycle runs before the
      // open has looked.
      let coldIndexOwed = true;
      // Whether the first sync has swept the local-only files (onFirstCycleComplete).
      let localOnlySwept = false;
      // What a full scan left out, or why it failed, said once on screen (issue 125).
      const indexNotices = createIndexNotices(toast);
      // A file that left the vault, queued the way its index pass reports it:
      // the remote deletion, or — without a sync target — the stale sync row.
      // The index's `onLocalFileDeleted` and the sweep of what an ended app
      // left owed (`sweepOwedToRemote`, R22) both come here.
      const queueLocalDeletion = (deletedPath: string) => localQueueing.deletion(deletedPath);
      // What the index decided and committed while the queue never heard of it
      // — the app ended between the two (stability plan R22): deletions, and in
      // an encrypted workspace also changes. Run at the first cycle of the
      // vault's sync, through the handlers the index's callbacks use.
      const sweepOwedToRemote = (kind: "plain" | "workspace") => {
        if (!queuesChanges) return;
        const handlers = {
          vaultIsThere: () => vaultFolderIsThere(vaultAdapter).then((there) => there === true),
          stillGone: async (p: string) => !(await vaultAdapter.exists(p)),
          remove: queueLocalDeletion,
          removeAll: (paths: readonly string[], stillGone: (path: string) => Promise<boolean>) => localQueueing.deletions(paths, stillGone),
          write: enqueueLocalChange,
        };
        (kind === "plain" ? sweepPlainOwed(dbAdapter, handlers) : sweepWorkspaceOwed(dbAdapter, handlers))
          .then((report: OwedSweepReport) => {
            if (report.deletions + report.writes > 0) logDiagnostic("sync", `queued what the index had found and nobody queued: ${report.deletions} deletion(s), ${report.writes} change(s)`);
            if (report.failed > 0) logDiagnostic("sync", `could not queue ${report.failed} change(s) or deletion(s) the index had found; they wait for the next start`);
          })
          .catch((e) => console.error("[VaultContext] sweep of owed changes failed", e));
      };
      // What the sync worker removes itself is not the user's deletion (finding
      // 2026-09-20): the worker marks a path before it mirrors a remote deletion,
      // and `onLocalFileDeleted` below asks once and then queues nothing. Without
      // this, 898 wrongly mirrored files went back up as 898 remote deletions.
      const ownDeletions = new sync.OwnDeletionRegister();
      // What a runtime that ended (a crash, a close) left removed and not recorded stays the sync's: taken over before the index looks.
      await adoptOwnRemovals(dbAdapter, ownDeletions, { vaultIsThere: () => vaultFolderIsThere(tauriVaultAdapter).then((there) => there === true), exists: (p) => tauriVaultAdapter.exists(p) }).catch(reportingTo("sync:own-removals"));
      // Which notes are templates, by this vault's settings (B26): the index
      // takes a file's name for a template's `{{title}}`. A save of the
      // settings here or in another window (`vaultFeaturesRelay`) changes it.
      // Settings that cannot be read are the defaults: the index opens all the same.
      const templateNotes = followTemplateNotes({
        read: async () => templateNotesOf(await readTemplateNoteSettings(path).catch(() => ({ templateFolder: "Templates", dailyTemplate: "", meetingTemplate: "", folderTemplates: [], typeTemplates: [] }))),
        event: FEATURES_SAVED_EVENT,
        forVault: (event) => featuresSavedFor(event, path),
        signal: currentAbortSignal,
        onError: reportingTo("index:template-titles"),
      });
      const indexer = new VaultIndexer(vaultAdapter, dbAdapter, {
        scanSignal: currentAbortSignal,
        templateNotes: await templateNotes.first,
        // A row whose timestamp a reading could not vouch for is read once more by itself, and so is a file owed a reading.
        comesBackByItself: true,
        onExternalModification: (path) => {
          console.log(`VaultContext: External modification detected for ${path}`);
          window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path } }));
          void enqueueLocalChange(path);
        },
        // The app's own save is never a foreign change (Build-91 feedback, P1):
        // a pass reading the file between the write and its hash update asks
        // the adapter first.
        isOwnWrite: (path, sha256) => vaultAdapter.wasWrittenByUs(path, sha256),
        onNewLocalFile: (path) => {
          // During the initial index, defer to the first pull (3c). Runtime discoveries
          // (files created while running) enqueue normally.
          if (deferInitialEnqueue) return;
          void enqueueLocalChange(path);
        },
        onLocalFileDeleted: (path, row) => {
          // An editor that shows this file learns that it vanished (issue 110,
          // E9) — moved or deleted outside Plainva while open. It looks for
          // the file; the owner bridge carries the event to other windows.
          if (!path.includes(".plainva")) window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path } }));
          if (!queuesForTheRemote(path)) return;
          // The worker mirrored a remote deletion: its sync_state is already
          // gone and the remote has nothing left to delete. Asked for the row
          // the index removed: the mark answers for the file the worker took
          // away, not for a later one of that name (finding 2026-10-12).
          if (ownDeletions.consume(path, row)) return;
          void queueLocalDeletion(path);
        },
        // One line per full scan (issue 122): what set it off, how much it
        // walked, how long it took and what it changed. Counts only. On
        // screen, what it left out, by name (issue 125).
        onFullScan: (info) => {
          // First, so that a line or a notice that fails cannot keep the
          // deferral up for the rest of the session.
          if (coldIndexOwed) {
            coldIndexOwed = false;
            deferInitialEnqueue = false;
            // The first sync may have swept the local-only files already, over
            // what the failed scan had reached: the ones this scan found only
            // now go up as well (the sweep passes over what is queued).
            if (localOnlySwept) {
              syncQueue.enqueueLocalOnlyFiles()
                .then(() => window.dispatchEvent(new CustomEvent("plainva-sync-queued")))
                .catch(reportingTo("sync:queue-local-only"));
              sweepOwedToRemote("plain");
            }
          }
          logDiagnostic("index", formatFullScan(info));
          indexNotices.scanned(info);
        },
        // A scan that failed is said once, with its reason (issue 125): the
        // index keeps what it got, and the next scan tries again.
        onFullScanFailed: (info) => {
          logDiagnostic("index", formatFullScanFailure(info));
          indexNotices.failed(info);
        },
        onProgress: (current, total, msgPath) => {
          // Only the INITIAL vault load reports progress into React state (P3):
          // background re-indexes (watcher echo of our own saves, sync pulls)
          // fired one state update per indexed file and re-rendered every
          // useVault consumer for an invisible loading bar.
          if (!reportInitialProgress) return;
          setState(s => ({
            ...s,
            loadingProgress: { current, total, message: `Indexing ${current}/${total}: ${msgPath}` }
          }));
        }
      });
      templateNotes.attach(indexer);
      const queryService = new VaultQueryService(dbAdapter);
      queryService.setDayOfPath(readDailyDayOfPath(path));
      const graphService = new GraphService(dbAdapter);

      // Serialized incremental indexing for watcher events and sync pulls (P2.5):
      // one batch at a time, concurrent producers coalesce into one follow-up
      // pass, redundant full scans collapse. Batch results map to the version
      // bumps here: a changed folder list bumps both versions, changed files
      // the file version only (with the batch's paths; null after a full scan,
      // which may have touched any), and a batch that changed nothing — a pure
      // echo, or a full scan that found the vault as it was — bumps nothing
      // (issue 122: every bump reloads the tree and each view that hangs on it).
      const indexQueue = createIncrementalIndexQueue({
        indexer,
        exists: (p) => tauriVaultAdapter.exists(p),
        onEscalation: ({ reason, sources, paths: n }) =>
          logDiagnostic("index", `batch of ${n} path(s) from ${sources.join("+") || "the app"} escalated to a full scan: ${reason}`),
        onBatchDone: ({ anyChange, paths: batchPaths, structureChanged }) => {
          if (structureChanged) {
            setState(s => ({ ...s, fileTreeVersion: s.fileTreeVersion + 1, treeStructureVersion: s.treeStructureVersion + 1, fileTreeVersionPaths: null }));
          } else if (anyChange) {
            setState(s => ({ ...s, fileTreeVersion: s.fileTreeVersion + 1, fileTreeVersionPaths: batchPaths }));
          }
        },
      });
      // The index's own runs end at their next look at the signal; the next
      // open waits until they have, and until the queue has let go.
      loadStarts.adopt({ stop: () => indexQueue.stop(), stopAndDrain: () => indexQueue.whenIdle() });
      loadStarts.adopt({ stop: () => {}, stopAndDrain: () => indexer.whenIdle() });

      // PIM runtime (calendar/task cache + pull worker). The worker only runs
      // when the vault actually has accounts — an unconfigured vault pays
      // nothing. Account connects start it via the settings section. After
      // every completed cycle the stage-3 task reconciler mirrors the selected
      // task lists into the standard task database and pushes local note edits
      // back (single-flight; a cycle finishing mid-run queues one follow-up).
      // E7: while a synced vault is still filling up, the task reconciler must
      // not IMPORT anything — a task whose note is still on its way would come
      // back as a new note, which is the duplicate this all exists to prevent.
      // A vault without a sync target has nothing to wait for.
      let firstSyncSettled = true;
      // Whether the notes here are as fresh as the file sync can make them, for this vault in this window from its
      // opening on (`createFilesFreshness`): the write-back of calendar entries waits for a file cycle that began
      // after the open or after a wake from sleep (`onResume` below) to end, failed or not. Set waiting by each file
      // worker this load builds, settled to "none" once the sync setup below ran without one; a new load (another
      // vault, a reload, a step) makes a new one. A held-back write-back runs again the moment it may.
      const filesFresh = createFilesFreshness({ onReady: () => void runTaskSyncNow() });
      let taskSyncRunning = false;
      let taskSyncQueued = false;
      // Deletion journal (feedback round 2026-09-01, P1): the deletions a person
      // confirmed here, so the other devices mirror them instead of guarding
      // against them — and vice versa. Written through the raw adapter (it is a
      // sideband file, not a note); the sync worker merges it every cycle.
      const deletionJournal = new sync.DeletionJournal(backupVaultAdapter, await getDeviceId());
      const runTaskSyncNow = async () => {
        if (currentAbortSignal.aborted) return;
        if (taskSyncRunning) {
          taskSyncQueued = true;
          return;
        }
        taskSyncRunning = true;
        try {
          const store = await getSettingsStore();
          const taskDbPath = ((await store.get<string>(taskDatabaseKey(path))) ?? "").trim() || null;
          if (taskDbPath) {
            // A task database again: should it go missing later, that is a
            // new state, and the quiet hint may say so (issue 172).
            resetTaskDbHint(path);
            const noteType = ((await store.get<string>(defaultNoteTypeKey(path))) ?? "").trim() || DEFAULT_NOTE_TYPE;
            const allNotePaths = (await queryService.listNotes()).map((n) => n.path);
            const taskSyncStarted = performance.now();
            const res = await runTaskSync({
              adapter: {
                readTextFile: (p) => vaultAdapter.readTextFile(p),
                writeTextFile: (p, c) => vaultAdapter.writeTextFile(p, c),
                updateTextFile: (p, change) => updateVaultText(vaultAdapter, p, change),
                exists: (p) => vaultAdapter.exists(p),
                createDir: (p) => vaultAdapter.createDir(p),
                // A note whose task a person deleted elsewhere (journal, P1)
                // goes through the same chain, so the deletion reaches the remote.
                deleteFile: (p) => vaultAdapter.deleteItem(p),
              },
              deletionJournal,
              cache: pimRuntime.cache,
              buildTarget: pimRuntime.buildTarget,
              taskDbPath,
              noteType,
              templateVault: await templateVaultOf(path),
              allNotePaths,
              // OKF 0.2 provenance (plan P3b): a mirrored task names its producer.
              generatedBy: await plainvaProducer("task-sync"),
              // One query instead of reading every note once per task.
              anchorsByUid: await queryService.getTaskAnchors(),
              mayCreateNotes: firstSyncSettled && !coldIndexOwed,
              // Deletions the user confirmed here whose provider task should
              // follow (E4b). The reconciler owns the call: it has the target,
              // the etag and the CalDAV href, and it retries next cycle.
              pendingDeletions: pendingTaskDeletions(),
              deletionsInFlight: taskDeletionsInFlight(),
              onDeletionResolved: (intent, outcome, detail) =>
                resolveTaskDeletion(intent as TaskDeletionOrder, outcome, detail),
            });
            // Task notes are being renamed in bulk (E12): come back once that is done.
            if (res.paused) afterTaskSyncResume(() => void runTaskSyncNow());
            const touched = [...res.createdNotes, ...res.changedNotes];
            if (touched.length > 0) indexQueue.enqueue(touched, { source: "tasks" });
            for (const err of res.errors) console.warn("[VaultContext] task sync:", err);
            // The same line the phone writes (plan Befunde 2026-10-06, T4):
            // what the reconcile did, readable from a diagnostics export.
            const taskSyncLine = formatTaskSync(res, performance.now() - taskSyncStarted, firstSyncSettled);
            if (taskSyncLine) logDiagnostic("tasks", `reconcile: ${taskSyncLine}`);
            // The Tasks view listens for this to re-query — the index-diff
            // chain alone is not a reliable refresh signal for it. Only when
            // there is something to re-query (F21): this runs every cycle.
            if (await taskSyncHasNews(pimRuntime.cache, res)) window.dispatchEvent(new CustomEvent("plainva-task-sync-done"));
          } else {
            // No standard task database: switched-on lists cannot reach any
            // note, and they say so instead of staying empty (issue 172) -
            // once the vault has filled up; during a first sync the setting
            // may simply not have arrived yet.
            if (firstSyncSettled && !coldIndexOwed) await reportTaskListsBlocked(pimRuntime.cache, "no-task-db");
            if (await taskSyncHasNews(pimRuntime.cache, null)) window.dispatchEvent(new CustomEvent("plainva-task-sync-done"));
          }
          // The writing connection (S19): entries that were put in the calendar
          // follow their appointment. Runs on the same hook and independently of
          // the task database — an entry needs no task database to be scheduled.
          // Under the mark: not before a file cycle has ended since the open or the return, and a held-back run
          // runs again once it may (`underFilesFreshness`).
          const ev = await underFilesFreshness(filesFresh, (mayWrite) =>
            runEntryEventSync({
              adapter: vaultAdapter,
              db: queryService.db,
              cache: pimRuntime.cache,
              // The same window the worker fills the cache for — outside it an
              // absent appointment means "not looked at", not "deleted".
              window: entryEventWindow(),
              mayWrite,
            })
          );
          if (ev.changedNotes.length > 0) {
            indexQueue.enqueue(ev.changedNotes, { source: "tasks" });
            window.dispatchEvent(new CustomEvent("plainva-pim-changed"));
          }
          for (const err of ev.errors) console.warn("[VaultContext] entry event sync:", err);
        } catch (e) {
          console.warn("[VaultContext] task sync failed", e);
        } finally {
          taskSyncRunning = false;
          if (taskSyncQueued) {
            taskSyncQueued = false;
            void runTaskSyncNow();
          }
        }
      };
      // "Undo" has to give the note back and get it re-indexed; the reconciler
      // is poked so the provider deletion happens the moment the window closes
      // instead of waiting for the next poll.
      initTaskDeletion({
        // An order is carried out only by this vault's reconcile.
        vault: path,
        // "Undo" is the person's: a write of theirs, also when the way out cuts it short.
        writeTextFile: (p, c) => personVaultAdapter.writeTextFile(p, c),
        // A deletion whose window has closed outlives quitting, reloading and a
        // crash (`aufgaben-loeschung-ueber-neustart`): kept on the task's state
        // row in this vault's PIM data. Only called once a window has closed,
        // seconds after the runtime below exists.
        recordArmed: (orders) => recordConfirmedTaskDeletions(pimRuntime.cache, orders),
        runTaskSync: () => void runTaskSyncNow(),
        onRestored: (paths) => indexQueue.enqueue(paths, { source: "tasks" }),
      });

      // A sign-in "Remove account" could not delete is tried again first: it
      // must be gone before anything reads the vault's sign-ins.
      await settleOwedAccountSignIns(path).catch((e) =>
        console.error("[VaultContext] deleting owed sign-ins failed", e),
      );
      // A calendar or mailbox that still signs in on its own hands that sign-in
      // to its card before the calendar starts (account sign-in plan K2).
      await perfMeasure("vault open: account grants", () => migrateVaultGrants(path)).catch((e) =>
        console.error("[VaultContext] moving sign-ins to their accounts failed", e),
      );
      // The calendars, mailboxes and task lists load with the first vault, not with the start (performance plan L5).
      const { createPimRuntime } = await loadPart(() => import("../services/pim/pimRuntime"));
      const pimRuntime = createPimRuntime({ db: dbAdapter, vaultPath: path, onCycleEnd: () => void runTaskSyncNow(), onResume: () => filesFresh.lapse() });
      try {
        if ((await pimRuntime.cache.listAccounts()).length > 0) loadStarts.start(pimRuntime, () => pimRuntime.worker.start());
      } catch (e) {
        console.warn("[VaultContext] starting the PIM worker failed", e);
      }

      // Time-to-first-note: don't block the whole load on the full index when the
      // index is already WARM. After the app-data relocation an existing vault's
      // DB carries over, so the file tree (files come from the DB, folders from
      // disk) is fully populated at open; the full index is then just a
      // reconciliation pass that can run in the background — the vault renders
      // immediately and any changes reconcile in with a single fileTreeVersion
      // bump when it finishes. A COLD/empty index (a genuinely fresh vault, or a
      // first index) still blocks WITH the progress bar so the tree is not empty
      // while hundreds of files are parsed.
      const indexedCount = await queryService.db
        .query<{ n: number }>(`SELECT COUNT(*) AS n FROM files`)
        .then((r) => (r[0]?.n ?? 0))
        .catch(() => 0);
      // Warm index ⇒ the notes are already on screen, so the encrypted-workspace
      // reconcile sweep (A2) can run in the background instead of blocking open.
      const deferWorkspaceReconcile = indexedCount > 0;

      if (indexedCount > 0) {
        reportInitialProgress = false; // background reconcile: no loading bar
        // Warm index: files are already known, so the background pass discovers no mass
        // of "new" files — let any genuinely new ones (created while closed) enqueue.
        // Unless no full scan has gone through on it: a first scan that failed
        // keeps the rows it wrote, and the files it never reached are still new
        // to it (issue 125) — the deferral holds until a scan goes through.
        if (await indexer.indexComplete().catch(() => false)) {
          coldIndexOwed = false;
          deferInitialEnqueue = false;
        }
        void indexer
          .indexVaultFull("open")
          .then((report) => {
            if (currentAbortSignal.aborted) return;
            // The tree was drawn from the index before this pass; it only
            // needs redrawing when the pass changed files. The folder list is
            // read from the disk once loading ends, so it is current already.
            if (report.added + report.changed + report.removed === 0) return;
            setState((s) => ({
              ...s,
              fileTreeVersion: s.fileTreeVersion + 1,
              treeStructureVersion: s.treeStructureVersion + 1,
              fileTreeVersionPaths: null,
            }));
          })
          .catch((e) => { if (!currentAbortSignal.aborted) console.error("[VaultContext] background full index failed", e); });
      } else {
        // Fresh/empty index: block with progress so the tree isn't empty. Every file is
        // "new" here — the deferred enqueue (3c) keeps this from mass-pushing over the
        // remote; the first pull reconciles and onFirstCycleComplete sweeps local-only.
        // A scan that fails no longer keeps the vault from opening (issue 125): the
        // index holds what it got, the failure is on screen (onFullScanFailed), and
        // the next full scan — the watcher's, a refresh — tries again. The index
        // is owed that scan from the start (coldIndexOwed), and onFullScan settles it.
        await perfMeasure("initial full index (cold)", () => indexer.indexVaultFull("open, empty index"))
          .catch((error: unknown) => {
            // Called off because another vault opens: the load ends here, as at every other step.
            if (currentAbortSignal.aborted) throw error;
          });
        reportInitialProgress = false;
      }

      // If it's a new WebDAV connection, we enqueue all local files to trigger an initial push
      if (isNewConnection && !workspaceStateStore) {
        await syncQueue.enqueueAllLocalFiles();
      }

      let syncWorker: SyncWorker | EncryptedWorkspaceWorker | null = null;
      /** A held folder's background ask, kicked once the load's own status is written (R8). */
      let heldStart: (() => void) | null = null;
      let syncProvider: SyncProviderId | null = null;
      try {
        // Target selection per vault: the settings UI enforces one provider per vault
        // (saving one clears the others), so this order only decides ties in corrupt
        // states: Drive > OneDrive > Dropbox > S3 > WebDAV. Drive additionally drives the
        // worker's incremental cursor pull (getStartCursor + pull(cursor)); the others use
        // the full-listing model.
        syncTargetRef.current = null; // cleared each load; set to the raw target below
        syncPlaceRef.current = null;
        syncProviderRef.current = null;
        let target: ISyncTarget | null = null;
        // A vault that has synced before never gets a freshly created remote
        // folder (finding 2026-09-20): not finding the folder is then an error
        // with a way out, not a reason to compare 1142 known files against an
        // empty one.
        // A fact of the vault, not of its records: a reset of the sync state
        // never makes a vault that synced before "new" again (fifth review, 2).
        const hasSyncedBefore = !rootCreationAllowed(await syncedBeforeForVault(path, syncRepo).catch(() => true));
        // Drive only: the folder id learned by NAME, kept until a listing of it
        // has held (see onFullListingTrusted below).
        let resolvedDriveRoot: { id: string; path: string } | null = null;
        // Microsoft accounts connected through the union consent keep ONE
        // refresh token in the account slot; the file sync then only asks the
        // broker for an access token instead of rotating a copy of its own
        // (cloud accounts stage B). Undefined for every other account.
        if (driveReady && driveCreds && (driveCreds.refreshToken || driveTokenProvider)) {
          syncProvider = "drive";
          const driveDestination = await readDriveDestination(path);
          const driveTarget = new sync.DriveSyncTarget(
            {
              clientId: driveCreds.clientId,
              clientSecret: driveCreds.clientSecret,
              // Empty for broker-backed accounts: the provider below supplies
              // the access token and this field is never read.
              refreshToken: driveCreds.refreshToken ?? "",
              // From the per-vault settings, not the slot: the slot's copy dies
              // with the account, and the default that took over then created a
              // second folder in the cloud (finding 2026-08-19).
              rootFolderName: driveDestination.path || undefined,
              rootFolderId: driveDestination.id,
            },
            fetch,
            undefined,
            tauriSyncUploader
          );
          if (driveTokenProvider) driveTarget.accessTokenProvider = driveTokenProvider;
          driveTarget.onRootFolderCreated = (name) => reportRootFolderCreated(name);
          driveTarget.allowRootCreation = !hasSyncedBefore;
          // Resolved by name because no id is stored yet — the affected vault of
          // 2026-09-20 had neither name nor id and looked "Plainva" up on every
          // start. The id is stored once a full listing of this folder has held.
          if (!driveDestination.id) driveTarget.onRootFolderResolved = (info) => { resolvedDriveRoot = { id: info.id, path: info.path }; };
          target = driveTarget;
        } else if (oneDriveReady && oneDriveCreds && (oneDriveCreds.refreshToken || oneDriveTokenProvider)) {
          syncProvider = "onedrive";
          const oneDriveTarget = new sync.OneDriveSyncTarget(
            {
              clientId: oneDriveCreds.clientId,
              // Empty for broker-backed accounts: the provider below supplies
              // the access token and this field is never read.
              refreshToken: oneDriveCreds.refreshToken ?? "",
              rootFolderName: (await readSyncRootFolder(path, "onedrive")) || undefined,
            },
            microsoftAuthFetch,
            undefined,
            tauriSyncUploader
          );
          if (oneDriveTokenProvider) {
            // The broker owns the refresh token and its rotation for every
            // service of the account; this target never refreshes on its own.
            oneDriveTarget.accessTokenProvider = oneDriveTokenProvider;
          } else {
            // Microsoft ROTATES refresh tokens: persist every rotation immediately or the
            // stored token goes stale and the user is forced through the consent flow again.
            oneDriveTarget.onTokensRefreshed = async (_accessToken, refreshToken) => {
              if (!refreshToken || refreshToken === oneDriveCreds.refreshToken) return;
              await rotateLegacyFileGrant(path, "onedrive", { ...oneDriveCreds, refreshToken: oneDriveCreds.refreshToken ?? "" }, refreshToken);
              oneDriveCreds.refreshToken = refreshToken;
            };
          }
          oneDriveTarget.onRootFolderCreated = (name) => reportRootFolderCreated(name);
          oneDriveTarget.allowRootCreation = !hasSyncedBefore;
          target = oneDriveTarget;
        } else if (dropboxReady && dropboxCreds && dropboxCreds.refreshToken) {
          syncProvider = "dropbox";
          const dropboxTarget = new sync.DropboxSyncTarget(
            {
              appKey: dropboxCreds.appKey,
              refreshToken: dropboxCreds.refreshToken,
              rootPath: (await readSyncRootFolder(path, "dropbox")) || undefined,
            },
            fetch,
            undefined,
            undefined,
            tauriSyncUploader
          );
          dropboxTarget.onTokensRefreshed = async (_accessToken, refreshToken) => {
            if (!refreshToken || refreshToken === dropboxCreds.refreshToken) return;
            await rotateLegacyFileGrant(path, "dropbox", { clientId: dropboxCreds.appKey, refreshToken: dropboxCreds.refreshToken ?? "" }, refreshToken);
            dropboxCreds.refreshToken = refreshToken;
          };
          dropboxTarget.onRootFolderCreated = (name) => reportRootFolderCreated(name);
          dropboxTarget.allowRootCreation = !hasSyncedBefore;
          target = dropboxTarget;
        } else if (s3Ready && s3Creds) {
          // Loaded above for exactly this case; a vault that syncs through S3 never goes on without its target.
          const xml = requireSyncXmlTargets(xmlTargets, "s3");
          syncProvider = "s3";
          target = new xml.S3SyncTarget(s3Creds, fetch, undefined, undefined, tauriSyncUploader);
        } else if (webdavReady && webdavCreds && webdavCreds.url) {
          const xml = requireSyncXmlTargets(xmlTargets, "webdav");
          syncProvider = "webdav";
          // The fourth argument makes large writes stream from disk instead of
          // travelling through the webview (issue #48).
          const webdavTarget = new xml.WebDavSyncTarget(webdavCreds, fetch, undefined, tauriSyncUploader);
          webdavTarget.allowRootCreation = !hasSyncedBefore;
          target = webdavTarget;
          // Bound to a whole Nextcloud drive (issue #231): said once, never changed by itself.
          sayDriveRootBound(path, webdavCreds.url, () => window.dispatchEvent(new CustomEvent("plainva-open-sync-settings")));
        }

        if (target) {
          syncTargetRef.current = target;
          syncProviderRef.current = syncProvider;
          const settingsStore = await getSettingsStore();
          // Per-vault interval, falling back to the legacy global value, then the default.
          const perVaultInterval = await settingsStore.get<number>(syncIntervalKey(path));
          const globalInterval = await settingsStore.get<number>("syncIntervalSeconds");
          const savedInterval = perVaultInterval ?? globalInterval;
          const intervalMs = Math.max(MIN_SYNC_INTERVAL_SECONDS, savedInterval ?? defaultSyncIntervalSeconds()) * 1000;
          // The folder the plain sync would use, in the form both shells compare.
          const binding = syncStateBindingFor({
            provider: syncProvider!,
            webdav: syncProvider === "webdav" && webdavCreds ? { url: webdavCreds.url, user: webdavCreds.user } : undefined,
            s3: syncProvider === "s3" && s3Creds ? { endpoint: s3Creds.endpoint, bucket: s3Creds.bucket, prefix: s3Creds.prefix } : undefined,
            folder: syncProvider === "drive"
              ? await readDriveDestination(path)
              : syncProvider === "onedrive" || syncProvider === "dropbox" ? { path: await readSyncRootFolder(path, syncProvider) } : undefined,
            identity: await filesIdentityForVault(path, syncProvider!),
          });
          // Never two runtimes at one place, and the folder at the provider is one: another vault bound to the
          // same folder that still closes is waited for before anything of this sync starts (text 8). The vault
          // opens meanwhile; only its sync waits, as on the phone.
          syncPlaceRef.current = binding;
          // Everything of this sync that reaches the folder goes through the gate (`syncGate.ts`): once the folder
          // is free and no step holds the sync, and never once this load is called off.
          const syncGate = createSyncGate({ path, place: binding, signal: currentAbortSignal });
          /** A sync start of this load, through the gate: again after every step that took the sync. */
          const startSyncOf = (begin: () => void) => () => syncGate.start(begin);
          // The plain sync and an encrypted workspace in its folder (R8). A
          // vault that knows nothing about its folder - nearly every vault -
          // costs one local read: its worker starts as before, and its first
          // listing answers before its first write. Only a vault with a fact is
          // held, in the background, never as part of opening it. A member keeps
          // its knowledge as membership; a member without its keys is held by
          // the locked branch below whatever the files switch says.
          const remotePorts = encryptedRemoteFilePorts(backupVaultAdapter);
          let remoteFact: EncryptedRemoteFact | null = null;
          if (workspaceSecurityStatus) await markEncryptedRemoteJoined(remotePorts, workspaceDeparture(workspaceRuntime).workspace);
          else remoteFact = await encryptedRemoteFactFor(remotePorts, binding);
          const branch = desktopSyncBranch({ held: !!remoteFact, filesRun, member: !!workspaceSecurityStatus, hasRuntime: !!workspaceRuntime });
          const workspaceListed = plainWorkspaceListed({ ports: remotePorts, binding });
          if (branch === "settingsOnly") {
            // Files are off for the vault (E3): no file worker, only the
            // settings profile on the interval (second review, B3). No file
            // target is published either, so nothing here offers a file sync.
            syncTargetRef.current = null;
            syncProviderRef.current = null;
            const runner = await buildSettingsSyncStep(path, { pimRuntime, rawVault: backupVaultAdapter, allows: callOff.allows, ...(workspaceRuntime ? { memberId: workspaceRuntime.memberId } : {}) });
            if (runner) {
              const sessionCheck = workspaceRuntime ? undefined : settingsOnlyFolderCheck({ ports: remotePorts, binding, provider: syncProvider!, target });
              const settingsOnly = new sync.SettingsOnlySync(runner, target, backupVaultAdapter, intervalMs, undefined, sessionCheck, () => {
                syncStatusStore.set(path, { status: "error", message: i18n.t("workspaceSecurity.mobilePairRequired"), provider: syncProvider, reason: "encrypted-workspace" });
              });
              loadStarts.start(
                {
                  stop: () => {
                    settingsOnly.stop();
                    if (settingsOnlyRef.current === settingsOnly) settingsOnlyRef.current = null;
                  },
                  stopAndDrain: () => settingsOnly.stopAndDrain(),
                },
                () => {
                  settingsOnlyRef.current = settingsOnly;
                  // Once the folder is free; held for a step (`stopSyncForStep`), the step's reload starts it.
                  startSyncOf(() => settingsOnly.start())();
                },
              );
            }
          } else if (branch === "workspace" && workspaceSecurityStatus && workspaceStateStore) {
            const runtime = workspaceRuntime;
            if (!runtime) {
              // A locked workspace can be opened with what is on this device; a missing key
              // bundle cannot, and offering "enter your passphrase" for a bundle that is not
              // there sends the user looking for the wrong thing (finding 2026-08-25, B6).
              // One nobody could read is neither (finding 2026-12-28).
              const outcome = workspaceWithoutRuntime(workspaceSecurityStatus, workspaceAccess, workspaceKeyUnreadable);
              resolvedWorkspaceSecurityStatus = outcome.resolved;
              if (outcome.save) await saveWorkspaceSecurityStatus(path, outcome.save);
              syncStatusStore.set(path, { status: "error", message: i18n.t(outcome.messageKey), provider: syncProvider });
            } else {
              if (runtime.workspaceId !== workspaceSecurityStatus.workspaceId) {
                throw new Error("The stored workspace key bundle does not match this vault.");
              }
              const workspace = await workspaceModule();
              const objectStore = workspace.createProviderWorkspaceObjectStore(workspaceProviderName(syncProvider!), target);
              const activeSecurityStatus = workspaceSecurityStatus;
              // The open-time reconcile sweep (A1 mtime-skip) is O(changed files),
              // but on a network mount the listDir alone can be slow. When the
              // index is WARM the notes are already on screen (they come from the
              // DB), so run the sweep + worker start in the BACKGROUND (A2) — like
              // the warm full-index pass right above. A COLD open still blocks with
              // a determinate splash bar so the encrypted setup shows progress.
              const startEncryptedWorkspace = async (signal: AbortSignal = currentAbortSignal): Promise<EncryptedWorkspaceWorker | null> => {
                filesFresh.expectFiles();
                const { perfMeasure } = await loadPart(() => import("../services/perfMetrics"));
                await perfMeasure("encrypted workspace reconcile (open)", () =>
                  workspace.initializePersonalWorkspaceMigration({
                    store: objectStore,
                    state: workspaceStateStore,
                    vault: backupVaultAdapter,
                    runtime,
                    recoveryConfirmedAt: activeSecurityStatus.recoveryConfirmedAt,
                    signal,
                    // What changed while Plainva was closed is asked like a
                    // change from outside while it runs (release 0.9.0 A3).
                    permissions: permissionedWorkspaceAdapter,
                    onProgress: deferWorkspaceReconcile
                      ? undefined
                      : (done, total) => setState((s) => s.loadingPath === path
                        ? { ...s, loadingProgress: { current: done, total, message: i18n.t("workspaceSecurity.reconcileProgress") } }
                        : s),
                  }));
                if (signal.aborted || currentAbortSignal.aborted) return null;
                const sideband = (await buildSettingsSyncStep(path, { pimRuntime, rawVault: backupVaultAdapter, memberId: runtime.memberId, allows: callOff.allows })) ?? undefined;
                const worker = new workspace.EncryptedWorkspaceWorker(objectStore, workspaceStateStore, backupVaultAdapter, runtime, {
                  intervalMs,
                  ownDeletions,
                  sideband: sideband ? () => sideband.run(target!, backupVaultAdapter) : undefined,
                  // Only whether THIS device holds the publication's keys. The
                  // folder it lives in is derived inside core from the vault's
                  // workspace id - a publication bootstraps a workspace whose id
                  // is its own publication id, and deriving from that here would
                  // address a folder nobody joined, silently.
                  openPublicationRuntime: async (record) => {
                    const access = await readPublicationRuntime(path, record.publicationId);
                    // "locked" is not "missing": a locked vault locks its
                    // publications too, and the next cycle after unlocking
                    // refreshes them.
                    return access.state === "unlocked" ? access.runtime : null;
                  },
                });
                // A worker exists: until its first cycle is done the vault is arriving (O8).
                syncStatusStore.set(path, { firstPullDone: false });
                worker.onStatusChange = (status, errorMsg, _reason, retryAt, failureKind) => {
                  const message = workspaceSyncFailureText(errorMsg, failureKind);
                  syncStatusStore.set(path, { status, message, retryAt, workspaceFailure: failureKind, authRecoverable: failureKind === "authentication", ...(status !== "syncing" ? { progress: null } : {}) });
                  void workspaceStateStore.loadMeta().then(async (meta) => {
                    if (!meta) return;
                    const publicStatus: WorkspaceSecurityPublicStatus = {
                      ...activeSecurityStatus,
                      phase: status === "error" ? "error" : meta.phase,
                      lastError: message || meta.lastError,
                    };
                    await saveWorkspaceSecurityStatus(path, publicStatus);
                    setState((s) => s.vaultPath === path ? { ...s, workspaceSecurityStatus: publicStatus } : s);
                  });
                };
                worker.onProgress = (progress) => syncStatusStore.set(path, { progress });
                // The plain sync's question, word for word (release 0.9.0 A4).
                worker.onMassDeletionPending = (info) => askMassDeletion(worker, info);
                // And the pull-side one: another device's mass deletion waits for an answer.
                worker.onDeletionMirroringSuspended = (info) => askSuspendedDeletions(worker, info);
                // A change the workspace's policy refused stays here as a local fork: said, not only listed.
                worker.onChangesRefused = (paths, restorePending) => { const text = refusedChangesText(paths, restorePending); if (text) toast.info(text); };
                // The first cycle has looked: what the index found and an ended
                // app never queued goes into the workspace's queue (R22).
                filesFresh.fileWorker(worker);
                worker.onFirstCycleComplete = () => {
                  syncStatusStore.set(path, { firstPullDone: true });
                  sweepOwedToRemote("workspace");
                };
                // A queued remark published or failed, or one arrived from another
                // device: the open column and the overview refresh themselves (K6).
                worker.onCommentsChanged = (paths) => {
                  for (const changedPath of paths) {
                    window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path: changedPath } }));
                  }
                };
                worker.onFilesChanged = (paths) => {
                  indexQueue.enqueue(paths, { source: "sync" });
                  for (const changedPath of paths) {
                    if (!changedPath.includes(".CONFLICT")) {
                      window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path: changedPath } }));
                    }
                  }
                };
                // Once the folder is free; held for a step (`stopSyncForStep`), the step's reload starts it.
                if (!loadStarts.start(worker, startSyncOf(() => worker.start()))) return null;
                return worker;
              };
              // The reconcile writes to the folder at the provider: it waits for the gate, in the background where
              // the folder is not free now or a step holds the sync — the vault opens meanwhile.
              if (deferWorkspaceReconcile || !syncGate.freeNow() || vaultSyncTaken(path)) {
                // Announced now, not once the gate lets it start: the load settles the mark meanwhile, and a
                // write-back of entries would otherwise write before the first cycle (second review, N12).
                filesFresh.expectFiles();
                // A step that begins while it runs stops it within its deadline, and it runs again after the step.
                void syncGate.stoppable((signal) => startEncryptedWorkspace(signal))
                  .then((worker) => {
                    if (!worker || currentAbortSignal.aborted) { if (worker) loadStarts.late(worker); return; }
                    if (runtimeRef.current?.path === path) runtimeRef.current = { ...runtimeRef.current, worker };
                    setState((s) => (s.vaultPath === path ? { ...s, syncWorker: worker } : s));
                  })
                  .catch(async (e) => {
                    console.error("[VaultContext] background encrypted workspace start failed", e);
                    const message = keptErrorText(e instanceof Error ? e.message : String(e));
                    const errored = { ...activeSecurityStatus, phase: "error" as const, lastError: message.slice(0, 1000) };
                    await saveWorkspaceSecurityStatus(path, errored).catch(reportingTo("workspace:status"));
                    syncStatusStore.set(path, { status: "error", message, provider: syncProvider });
                    setState((s) => (s.vaultPath === path ? { ...s, workspaceSecurityStatus: errored } : s));
                  });
              } else {
                syncWorker = await startEncryptedWorkspace();
              }
            }
          } else if (branch === "plain" || branch === "held") {
            const startPlainWorker = async (): Promise<SyncWorker | null> => {
            filesFresh.expectFiles();
            // The queue and the per-file records belong to the folder they were
            // made with: kept for the same one, dropped for another - before the
            // worker below can push or compare anything (third review, finding 1).
            // A reset never allows creating the folder: that stays a decision of
            // its own (a new vault, a new folder chosen in the wizard), and the
            // 2026-09-20 protection for a known vault holds (fourth review, 1c).
            await bindVaultSyncState(path, binding, { queue: syncQueue, records: syncRepo });
            // Large writes stream from disk instead of travelling through the
            // IPC boundary as a number array (issue #48). The resolver only
            // answers for files past the threshold, and only targets that can
            // stream ever get asked — everything else keeps the buffer path.
            const engine = new sync.SyncEngine(
              syncQueue,
              target,
              vaultAdapter,
              syncRepo,
              createContentRefResolver(path, tauriVaultAdapter),
            );
            // A refused file's content moved to its copy: the editor open on it
            // switches to the copy at once (third review 2026-10-27).
            engine.onLocalMove = (from, to) => window.dispatchEvent(new CustomEvent(FILE_MOVED_EVENT, { detail: { from, to, vaultPath: path } satisfies FileMovedDetail }));
            // Profile-sync sideband (opt-in): transports .plainva/sync/settings.json
            // through the same target, outside the file queue/merge path. null when
            // the vault has not opted in.
            const settingsSync = (await buildSettingsSyncStep(path, { pimRuntime, rawVault: backupVaultAdapter, allows: callOff.allows })) ?? undefined;
            // The worker writes pulled content through the raw backup adapter (not
            // the queueing/conflict-aware one): it does its own merge and manages
            // sync_state, so routing through the queue would re-enqueue every pull.
            const fileWorker = new sync.SyncWorker(engine, target, syncRepo, backupVaultAdapter, syncQueue, intervalMs, { settingsSync, deletionJournal, ownDeletions, workspaceListed });
            filesFresh.fileWorker(fileWorker);
            // Bound to this folder now (no file confirmed with it yet): where the
            // folder already holds notes, the starter content nobody changed stays
            // here - the one rule the phone's copy follows too (third review 2026-10-27).
            if (!(await syncRepo.hasConfirmedRemoteFiles().catch(() => true))) holdBackStartersAtFirstListing(fileWorker, backupVaultAdapter, syncRepo);
            firstSyncSettled = false;
            // The listing contradicts itself: facts for the dialog, null once a
            // listing holds again. Set BEFORE the status, so the error entry the
            // status creates already carries them (finding 2026-09-20).
            fileWorker.onListingIncomplete = (info) => {
              syncStatusStore.set(path, { listingIncomplete: info });
            };
            // One line of numbers per noteworthy listing — never a name (plan A0).
            fileWorker.onListingMetrics = (report) => {
              logDiagnostic("sync", formatListingReport(report, syncProvider));
            };
            // A full listing of the folder resolved by name has held: from now on
            // the ID addresses it, and a rename or move in Drive cannot send this
            // vault into a fresh, empty folder any more (plan A4).
            fileWorker.onFullListingTrusted = () => {
              const root = resolvedDriveRoot;
              if (!root) return;
              resolvedDriveRoot = null;
              writeSyncRootFolder(path, "drive", root.path, root.id)
                // The folder stays addressed by name until the next listing that holds.
                .catch(reportingTo("sync:drive-folder-id"));
            };
            // Reported every cycle, empty included, so a renamed pair takes the
            // card down again by itself. Not on the encrypted worker: that one
            // stores sealed objects under content hashes, so the remote never
            // carries a human file name and two Unicode forms of one cannot
            // exist (finding 2026-08-21).
            fileWorker.onNameCollisions = (collisions) => {
              syncStatusStore.set(path, { collisions });
            };
            // The same, as cases the card can tell apart and act on (finding 2026-11-03).
            fileWorker.onNameCollisionCases = (collisionCases) => {
              syncStatusStore.set(path, { collisionCases });
            };
            // Files Drive no longer reports and could not be asked about (D7); an empty list takes the notice down.
            fileWorker.onUnverifiedFiles = (unverifiedFiles) => {
              syncStatusStore.set(path, { unverifiedFiles });
            };
            // A worker exists: until its first cycle is done the vault is arriving (O8).
            syncStatusStore.set(path, { firstPullDone: false });
            fileWorker.onStatusChange = (status, errorMsg, reason, retryAt) => {
              // Store instead of context state (P3/E2): idle→syncing→idle fires
              // every poll cycle and must not re-render the whole app. `reason`
              // (a fatal-protocol kind) rides along so the error dialog can offer
              // a connection-specific encryption reset (Stilllegen P2).
              if (reason === "encrypted-workspace") {
                // The folder is (or just became) a workspace this device has not
                // joined (R8): the worker stops for good, and the status says so.
                fileWorker.stop();
                syncStatusStore.set(path, { status: "error", message: i18n.t("workspaceSecurity.mobilePairRequired"), reason, progress: null });
                return;
              }
              syncStatusStore.set(path, { status, message: errorMsg || null, reason, retryAt, ...(status !== "syncing" ? { progress: null } : {}) });
            };
            fileWorker.onProgress = (progress) => {
              // Coarse cycle progress for the status bar (WP6); throttled in core.
              syncStatusStore.set(path, { progress });
            };
            fileWorker.onFirstCycleComplete = (outcome) => {
              // From now on a missing cloud folder is an error, never a new one (fifth review, 2).
              void markVaultSyncedBefore(path).catch((e) => console.error("[VaultContext] could not record the first sync", e));
              // The vault has its remote content now, so anchored notes exist
              // and can be adopted rather than imported a second time (E7).
              firstSyncSettled = true;
              // The first pull established the remote base. Now enqueue genuinely
              // local-only files (no remote_etag) — including those whose initial-index
              // enqueue we deferred (3c) — so new local files still reach the remote,
              // without the fresh-index mass-overwrite risk.
              syncQueue.enqueueLocalOnlyFiles()
                .then(() => window.dispatchEvent(new CustomEvent("plainva-sync-queued")))
                .catch(reportingTo("sync:queue-local-only"));
              sweepOwedToRemote("plain");
              localOnlySwept = true;
              // Never silently: the copies kept where both sides differed (review 2026-10-27).
              sayFirstSyncConflictCopies(outcome.conflictCopies, (key, options) => i18n.t(key, options), (copy) =>
                window.dispatchEvent(new CustomEvent("plainva-resolve-conflict", { detail: { path: copy } })));
              syncStatusStore.set(path, { firstPullDone: true }); // empty now, not arriving (O8)
            };
            fileWorker.onFilesChanged = (paths) => {
              // Pulled writes/deletions happen outside the editor; re-index so the
              // file tree and search reflect them deterministically. The worker
              // emits in chunks while the cycle runs (and flushes on abort), so the
              // tree fills progressively during a long first sync and an aborted
              // cycle can no longer hide already-written files until a restart.
              indexQueue.enqueue(paths, { source: "sync" });
              for (const p of paths) {
                if (!p.includes(".CONFLICT")) {
                  window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path: p } }));
                }
              }
            };
            const guardedWorker = fileWorker;
            fileWorker.onMassDeletionPending = (info) => askMassDeletion(guardedWorker, info);
            // The pull-side guard tripped and the journal does not explain the
            // absences; the shared question says what was checked
            // (`askSuspendedDeletions`). Cancel/Escape and the focus sit on the
            // safe branch: keep the local copies.
            fileWorker.onDeletionMirroringSuspended = (info) => askSuspendedDeletions(guardedWorker, info);
            fileWorker.onDeletionReport = (report) => {
              // A remote deletion the worker did NOT mirror because the local
              // copy carries unsynced edits used to be silent — and silence is
              // how a "deleted" note came back without anyone knowing why. The
              // notice names the files and what happens to them (finding
              // 2026-10-19), and the diagnostics keep the paths.
              const kept = keptDeletionsText(report.keptLocalEdits);
              if (kept) {
                logDiagnostic("sync", keptDeletionsDiagnostic(report.keptLocalEdits));
                toast.info(kept);
              }
            };
            // Once the folder is free; held for a step (`stopSyncForStep`), the step's reload starts it.
            if (!loadStarts.start(fileWorker, startSyncOf(() => fileWorker.start()))) return null;
            return fileWorker;
            };
            if (branch === "plain") {
              syncWorker = await startPlainWorker();
            } else {
              // Held: asked in the background once the load has settled; a
              // verdict that allows it starts the sync step, nothing else.
              const fact = remoteFact!;
              // A file sync is about to run once the folder is confirmed: the write-back of entries waits for it
              // (to the cap at most), and for nothing once the folder is held for good (second review, N12).
              filesFresh.expectFiles();
              // The look at the folder reads the provider: through the gate as well.
              heldStart = () => void syncGate.once(async () => {
                encryptedRemoteRetryRef.current?.cancel();
                encryptedRemoteRetryRef.current = askHeldFolder({
                  signal: currentAbortSignal,
                  decide: async () => {
                    const now = await encryptedRemoteFactFor(remotePorts, binding);
                    if (!now) return { kind: "plain" };
                    return decideHeldFolder({ ports: remotePorts, binding, fact: now ?? fact, provider: syncProvider!, readGenesis: (path) => target!.download(path) });
                  },
                  onWaiting: (verdict, retryAt) => syncStatusStore.set(path, { status: "retrying", message: i18n.t(heldFolderMessageKey(verdict)), provider: syncProvider, reason: "encrypted-workspace", retryAt }),
                  onHeld: (verdict) => {
                    filesFresh.noFiles();
                    syncStatusStore.set(path, { status: "error", message: i18n.t(heldFolderMessageKey(verdict)), provider: syncProvider, reason: "encrypted-workspace" });
                  },
                  onStart: () => {
                    void startPlainWorker().then((worker) => {
                      if (!worker || currentAbortSignal.aborted) { if (worker) loadStarts.late(worker); return; }
                      syncStatusStore.set(path, { status: "idle", message: null, provider: syncProvider, reason: undefined });
                      if (runtimeRef.current?.path === path) runtimeRef.current = { ...runtimeRef.current, worker };
                      setState((st) => (st.vaultPath === path ? { ...st, syncWorker: worker } : st));
                    }).catch((error) => console.error("[VaultContext] starting the sync of a held folder failed", error));
                  },
                });
              });
            }
          }
        }
      } catch (e) {
        console.error("Failed to start SyncWorker", e);
        if (workspaceSecurityStatus) {
          const message = keptErrorText(e instanceof Error ? e.message : String(e));
          resolvedWorkspaceSecurityStatus = { ...workspaceSecurityStatus, phase: "error", lastError: message.slice(0, 1000) };
          await saveWorkspaceSecurityStatus(path, resolvedWorkspaceSecurityStatus).catch(reportingTo("workspace:status"));
          syncStatusStore.set(path, { status: "error", message, provider: syncProvider });
        }
      }

      // The sync is set up: a load that built no file worker (no target, files off, a locked workspace) has none to
      // wait for; one started in the background or a held folder has said so already.
      filesFresh.settle();

      if (currentAbortSignal.aborted) {
        void loadStarts.abandon();
        return;
      }

      // Preserve the explicit locked status when an encrypted workspace has no
      // key material. The final load-state update below must not turn it idle.
      if (syncWorker || !workspaceSecurityStatus) {
        if (!syncWorker && (stoppedStatus?.signInNeeded || stoppedStatus?.confirmEndpoint)) {
          syncStatusStore.set(path, {
            status: stoppedStatus.status,
            message: i18n.t(stoppedStatus.messageKey, "params" in stoppedStatus ? stoppedStatus.params : undefined),
            provider: fileAccess.blocked,
            authRecoverable: stoppedStatus.signInNeeded,
            signInAccountId,
            confirmEndpoint: stoppedStatus.confirmEndpoint,
          });
        } else if (!syncWorker && unreadableCredentials) {
          // The keychain did not give this vault's sign-in, twice: said as
          // that, not as "signed out" and not as idle (finding 2026-12-18).
          syncStatusStore.set(path, { status: "error", message: i18n.t("settings.storedAccessFailed"), provider: unreadableCredentials, authRecoverable: false });
        } else if (!syncWorker && heldStart) {
          syncStatusStore.set(path, { status: "retrying", message: i18n.t("workspaceSecurity.folderUnconfirmed"), provider: syncProvider, reason: "encrypted-workspace" });
        } else if (!syncWorker && filesConfiguredWithoutAccess) {
          // Saying nothing here is what made the failure invisible: the card
          // still read "connected", the status bar stayed idle, and only the
          // absence of arriving files gave it away.
          syncStatusStore.set(path, {
            status: "error",
            message: i18n.t("sync.noFileAccess"),
            provider: unusableProvider,
            authRecoverable: true,
          });
        } else {
          syncStatusStore.set(path, { status: "idle", message: null, provider: syncWorker ? syncProvider : null });
        }
      }
      // A held folder is asked only now, in the background: opening the vault
      // never waits for the network (R8, review point B).
      if (!currentAbortSignal.aborted) heldStart?.();
      runtimeRef.current = {
        path, load: currentAbortSignal, worker: syncWorker, indexer, indexQueue, db: dbAdapter,
        belowChain: personBelowChain,
        workspaceState: workspaceStateRef.current,
      };
      setState(s => ({
        ...s,
        vaultPath: path,
        vaultAdapter: personVaultAdapter,
        backupAdapter: personBelowChain,
        belowChainAdapter: personBelowChain,
        dbAdapter,
        indexer,
        queryService,
        graphService,
        isLoading: false,
        error: null,
        fileTreeVersion: 0,
        treeStructureVersion: s.treeStructureVersion + 1,
        fileTreeVersionPaths: null,
        syncWorker,
        workspaceSecurityStatus: resolvedWorkspaceSecurityStatus,
        pimRuntime,
        indexQueue,
        loadingProgress: undefined,
        loadingPath: null,
      }));
      
      // The open vault owns what this load started now; its teardown stops it.
      loadStarts.settle();

      if (activeLoadPathRef.current === path) {
        activeLoadPathRef.current = null;
      }
    } catch (error: any) {
      if (currentAbortSignal.aborted) {
        void loadStarts.abandon();
        return;
      }
      // A load that failed leaves no open vault behind either: nothing it
      // started may keep running — its index included, which is called off
      // like a closed vault's, so the drain does not wait for a read of it
      // that never answers (indexerCalledOff.ts).
      loadController.abort();
      void loadStarts.abandon();
      console.error("Failed to load vault", error);
      if (error instanceof IndexDatabaseOpenError) {
        // Why it did not open, in words, and what can be done (both shells, `indexDatabaseFailureKind`).
        const kind = indexDatabaseFailureKind(error.cause);
        // A status that cannot be read is no "not a workspace": then nothing is offered (`indexDatabaseWorkspace`).
        const workspace = await indexDatabaseWorkspace(() => getWorkspaceSecurityStatus(path));
        setState(s => ({
          ...s,
          isLoading: false,
          error: indexDatabaseFailureMessage(kind, error.cause, workspace),
          indexDatabaseFailure: { vaultPath: path, url: error.url, kind, workspace },
          loadingProgress: undefined,
        }));
      } else {
        // In the app's words (`errorText`): a module of the open that could not be loaded is not the browser's sentence.
        setState(s => ({ ...s, isLoading: false, error: errorText(error), loadingProgress: undefined }));
      }
      if (activeLoadPathRef.current === path) {
        activeLoadPathRef.current = null;
      }
    }
  };

  // Owner: answer the auxiliary windows' requests. Re-installed per vault,
  // because the adapter chain and the indexer belong to the open vault.
  useEffect(() => {
    if (isClient) return;
    if (!state.vaultPath || !state.vaultAdapter) return;
    let dispose: (() => void) | null = null;
    let cancelled = false;
    const commentOps = (): OwnerCommentDeps => {
      const ops = commentOpsRef.current;
      if (!ops || ops.vaultPath !== state.vaultPath) throw new Error("vault not ready");
      return ops;
    };
    void installOwnerBus({
      vaultPath: state.vaultPath,
      db: state.queryService?.db,
      vaultAdapter: state.vaultAdapter,
      indexer: state.indexer,
      pimRuntime: state.pimRuntime,
      refresh: triggerFileTreeUpdate,
      // Through the ref, not captured: the bus is re-installed only when the
      // vault changes, and both of these read state that moves more often than
      // that — a captured `refreshVault` would keep skipping the cloud step
      // because it still held yesterday's sync worker.
      refreshVault: () => vaultOpsRef.current.refreshVault(),
      rebuildIndex: () => vaultOpsRef.current.rebuildIndex(),
      // The comment surface for auxiliary windows (Vorschlagsmodus, V7): the
      // owner holds the workspace runtime and the sideband bundle, so a client
      // asks here. Through the ref, for the same reason as the two above.
      comments: {
        get operations() { return commentOps().operations; },
        capabilities: (path) => commentOps().capabilities(path),
        list: (path) => commentOps().list(path),
        listPublication: (path) => commentOps().listPublication(path),
        members: () => commentOps().members(),
        selfId: () => commentOps().selfId(),
        post: (args) => commentOps().post(args),
        resolve: (args) => commentOps().resolve(args),
        retract: (args) => commentOps().retract(args),
        retry: (outboxId) => commentOps().retry(outboxId),
        discard: (outboxId) => commentOps().discard(outboxId),
        status: () => commentOps().status(),
        state: () => commentOps().state(),
        move: (args) => commentOps().move(args),
      },
      // The revision history of a workspace note (finding 2026-09-07), for the
      // version history in an auxiliary window. Through the ref, like above.
      workspaceHistory: {
        list: (path) => {
          const ops = workspaceHistoryRef.current;
          if (!ops) throw new Error("vault not ready");
          return ops.list(path);
        },
        read: (revisionId) => {
          const ops = workspaceHistoryRef.current;
          if (!ops) throw new Error("vault not ready");
          return ops.read(revisionId);
        },
      },
      // Same reason, one step further: the worker is created AFTER the vault
      // has loaded, so a captured one would always be the null it was at
      // install time — and "sync now" from another window would do nothing.
      syncWorker: {
        triggerImmediate: () => vaultOpsRef.current.syncWorker?.triggerImmediate(),
        retryFailed: () => vaultOpsRef.current.syncWorker?.retryFailed(),
      },
    })
      .then((off) => {
        if (cancelled) off();
        else dispose = off;
      })
      .catch((e) => console.warn("[VaultContext] window bus unavailable (single window?)", e));
    return () => {
      cancelled = true;
      dispose?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClient, state.vaultPath, state.vaultAdapter, state.indexer, state.pimRuntime]);

  // Owner: every status the sync worker reaches goes out to the other windows
  // (C3), addressed with the vault it belongs to — a window on another vault
  // would otherwise draw this one's progress bar (stage D).
  useEffect(() => {
    if (isClient || !state.vaultPath) return;
    return installSyncStatusMirror(state.vaultPath);
  }, [isClient, state.vaultPath]);
  // Client: the owner owns the index, so its broadcast is what makes the views
  // in this window refresh. Without it an auxiliary window would show whatever
  // the index held when it opened.
  useEffect(() => {
    if (!isClient) return;
    let stop: (() => void) | null = null;
    let cancelled = false;
    const offs: Array<() => void> = [];
    void getWindowBus()
      .then(async (bus) => {
        offs.push(
          await bus.onBroadcast("index-changed", ({ paths, structural }) => {
            triggerFileTreeUpdate(structural || paths.length === 0 ? undefined : paths);
          }),
        );
        // A saved BODY is not an index change (fix C), so it travels on its own
        // channel and is re-dispatched here as the local event the pinboard
        // already listens for — the view code stays identical in both windows.
        offs.push(
          await bus.onBroadcast("note-saved", ({ path }) => {
            window.dispatchEvent(new CustomEvent("plainva-note-saved", { detail: { path } }));
          }),
        );
        // The owner's chain turned a file's line ends — perhaps for a save from
        // this very window: said here as well, where this window's user looks.
        offs.push(
          await bus.onBroadcast("line-ends-converted", ({ path, eol }) => sayLineEndsConverted(path, eol)),
        );
        // A move, rename or removal the owner's chain made — perhaps one this
        // window asked for (issue #209): this window's tabs and editors follow,
        // as the owner's do.
        offs.push(
          // Filed under the vault the owner named; the bus already left out another vault's.
          // Told in the order the owner's chain landed them (F8), not as the bus delivers them.
          await bus.onBroadcast("path-changed", (message, from, vault) => {
            if (vault) receivePathChange(vault, from, message);
          }),
        );
        // Listening now: what the owner tells from here on, this window hears;
        // it asks where the owner's count stands (second review of the follow-up, H1).
        if (!cancelled) pathChangesListening(true);
        // There is one sync worker, in the owner. This window has no way to
        // observe it, so without the mirror its status bar would say "local"
        // for a vault that syncs — honest-looking and wrong (C3).
        offs.push(
          await bus.onBroadcast("sync-status", (s, _from, vault) => {
            // Filed under the vault the OWNER named, not under whatever this
            // window last knew: the two can differ for a moment while a window
            // moves, and a status filed under the wrong vault outlives that
            // moment (stage D).
            if (!vault) return;
            applyMirroredSyncStatus(vault, s);
          }),
        );
        // The watcher lives in the owner. Without this an auxiliary window would
        // never learn that the file under its editor changed on disk — the very
        // case the editor's external-update logic exists for.
        offs.push(
          await bus.onBroadcast("file-changed", ({ path }) => {
            window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path } }));
          }),
        );
        // Remarks live in the owner (V7): its bridged event becomes the local
        // one the editor already listens for, and a moved security status is
        // read again rather than mirrored - the status is what gates the column.
        offs.push(
          await bus.onBroadcast("comments-changed", ({ path }) => {
            window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path } }));
          }),
          await bus.onBroadcast("comment-operation-changed", (detail, _from, vaultPath) => {
            window.dispatchEvent(new CustomEvent("plainva-comment-operation-changed", { detail: { ...detail, vaultPath } }));
          }),
        );
        offs.push(
          await bus.onBroadcast("workspace-security-changed", (_p, _from, vault) => {
            if (!vault) return;
            void bus.request("workspace-status", {}).then((status) => {
              setState((s) => (s.vaultPath === vault ? { ...s, workspaceSecurityStatus: status } : s));
            }).catch(() => {});
          }),
        );
        if (cancelled) for (const off of offs.splice(0)) off();
        else stop = () => { for (const off of offs.splice(0)) off(); };
      })
      .catch((e) => console.warn("[VaultContext] no window bus in this window", e));
    return () => {
      cancelled = true;
      pathChangesListening(false);
      stop?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClient]);
  // The vault this window listens for: at its first load and back from another,
  // it asks where the owner's count stands there.
  useEffect(() => {
    if (isClient) listenForPathChanges(state.vaultPath);
  }, [isClient, state.vaultPath]);

  /**
   * Client mode: open the vault read-mostly (services/clientVault.ts) and put
   * the services into the same state shape the rest of the app reads. The
   * owner-only slots (indexer, backup adapter, index queue, sync worker, PIM
   * runtime) stay null, which is what keeps the effects below inert.
   */
  /**
   * The vault this window shows. Seeded from the query it was opened with and
   * changed by this window's own switcher (stage D) — a window belongs to the
   * vault it shows and keeps it, whatever any other window does.
   */
  const [clientVault, setClientVault] = useState<string | null>(clientVaultPath);
  useEffect(() => setClientVault(clientVaultPath), [clientVaultPath]);

  /**
   * Client: tell the central window which vault this one holds (stage D).
   *
   * Every runtime lives over there, so a hold that never arrives leaves this
   * window drawing a tree with no indexer, no watcher and no sync worker behind
   * it — correct at the moment it opened and never again. The release on the
   * way out is the other half: a runtime nobody holds has to be able to go.
   */
  useEffect(() => {
    if (!isClient || !windowLabel) return;
    const tell = (vaultPath: string | null) => {
      void getWindowBus()
        .then(async (bus) => {
          await bus.request("hold-vault", { label: windowLabel, vaultPath });
          // Held: the status as it is now, once — the mirror sends changes only (third review of O8).
          if (vaultPath) await askSyncStatus(bus, vaultPath);
        })
        .catch(() => {
          /* no bus (browser/test): nothing holds anything there */
        });
    };
    tell(clientVault);
    // A central page that reloaded starts with no holders: told again (F10).
    const offReady = onOwnerReady(() => tell(clientVault));
    // Released on the way out, never in the cleanup: this effect re-runs on
    // every switch, and a release there would tear the old runtime down before
    // the new hold arrives — for a switch back to the same vault, twice over.
    const drop = () => tell(null);
    window.addEventListener("beforeunload", drop);
    return () => {
      offReady();
      window.removeEventListener("beforeunload", drop);
    };
  }, [isClient, windowLabel, clientVault]);

  const loadClientVault = async (path: string) => {
    setState((s) => ({ ...s, isLoading: true, error: null }));
    try {
      const bus = await getWindowBus();
      const services = await openClientVault(path, bus);
      clientServicesRef.current = services;
      // The owner's public security status (V7): with it the editor asks for
      // capabilities and shows the column; without it a note in its own window
      // could neither comment nor suggest (finding 2026-09-03).
      const workspaceSecurityStatus = await bus.request("workspace-status", {}).catch(() => null);
      setState((s) => ({
        ...s,
        vaultPath: path,
        workspaceSecurityStatus,
        vaultAdapter: services.vaultAdapter,
        dbAdapter: services.dbAdapter,
        queryService: services.queryService,
        graphService: services.graphService,
        // Not null: the editor treats a missing indexer as "vault not ready"
        // and refuses to save, which would make an auxiliary window silently
        // read-only. See remoteIndexer.ts for why every method is a no-op.
        indexer: createRemoteIndexer(),
        // The calendar and task views read the PIM cache from this window's own
        // database connection; only the provider round trips travel to the owner
        // (one refresh token per account since stage B).
        pimRuntime: createClientPimRuntime(services.dbAdapter),
        // Not null either, and for a sharper reason than the indexer: null
        // would make this window claim the vault does not sync at all. See
        // services/clientSyncWorker.ts.
        syncWorker: createClientSyncWorker(),
        isLoading: false,
        error: null,
      }));
    } catch (e) {
      console.error("[VaultContext] client vault failed to open", e);
      setState((s) => ({ ...s, isLoading: false, error: errorText(e) }));
    }
  };

  useEffect(() => {
    if (!isClient) return;
    if (!clientVault) {
      // A blank auxiliary window is a legitimate state (a P4 restore can open
      // one before the content is known) — it simply shows nothing yet. The
      // same branch catches the owner closing the vault (C5): the services this
      // window held are disposed by the cleanup below, so the state has to let
      // go of them too. Leaving them would draw a tree over adapters nobody
      // owns any more.
      setState((s) => ({
        ...s,
        vaultPath: null,
        vaultAdapter: null,
        dbAdapter: null,
        queryService: null,
        graphService: null,
        indexer: null,
        pimRuntime: null,
        syncWorker: null,
        workspaceSecurityStatus: null,
        fileTreeVersion: 0,
        isLoading: false,
        error: null,
      }));
      return;
    }
    void loadClientVault(clientVault);
    return () => {
      void clientServicesRef.current?.dispose();
      clientServicesRef.current = null;
    };
  }, [isClient, clientVault]);

  useEffect(() => {
    // The owner runs the vault it was mounted for (stage D). The path never
    // changes for an instance: showing a different vault mounts a different
    // provider, which is what makes the teardown below a plain unmount.
    if (isClient) return;
    if (!ownerVaultPath) {
      if (!appBooting) setState(s => ({ ...s, isLoading: false }));
      return;
    }
    void loadVault(ownerVaultPath);
    return () => {
      void teardownVaultRef.current?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isClient, ownerVaultPath, appBooting]);

  useEffect(() => {
    if (!state.vaultAdapter || !state.indexQueue) return;
    const indexQueue = state.indexQueue;

    let unwatchFn: (() => void) | undefined;
    let debounceTimer: ReturnType<typeof setTimeout>;
    let commentWatchTimer: ReturnType<typeof setTimeout> | undefined;
    // Events accumulated across the debounce window, each path with what
    // happened to it: the timer only sees the LAST delivery otherwise, and the
    // queue needs all of them — and the kinds (issue 122, watchBatch.ts).
    const watchBatch = createWatchBatchCollector();

    const startWatching = async () => {
      if (!state.vaultAdapter?.watch) return;

      try {
        unwatchFn = await state.vaultAdapter.watch((events) => {
          // A comment file another device wrote into the folder (N2) - a
          // network share, Dropbox, iCloud, Git - reaches the open column
          // through this, and only this: no sync cycle runs for a foreign
          // sync. The index does not care; the column re-reads every note.
          if (events.some((e) => e.path.replace(/\\/g, "/").includes(".plainva/sync/comments."))) {
            clearTimeout(commentWatchTimer);
            commentWatchTimer = setTimeout(() => window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path: "*" } })), 500);
          }
          // Internal paths never get further than the collector — crucially
          // the writes inside .plainva (the SQLite db + its -wal/-shm files),
          // which the app makes on every index and sync pass, and the temp
          // file of its own atomic save.
          if (watchBatch.add(events)) {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
              const batch = watchBatch.take();
              console.log("[VaultContext] vault watcher detected changes", batch.paths, batch.modifiedOnly);
              // Incremental per-path indexing (P2.5) — the former full scan
              // walked the ENTIRE vault over IPC after every save echo. The
              // shared queue serializes this with concurrent sync-pull batches.
              indexQueue.enqueue(...toEnqueueArgs(batch));
            }, 1000);
          }
        });
      } catch (err: any) {
        // Used to land in `state.error`, which nothing renders during normal
        // operation — so a vault silently stopped noticing external changes.
        // The interval net below keeps working; the user just needs to know
        // that changes now arrive late instead of instantly.
        console.error("[VaultContext] vault watcher failed to start", err);
        toast.warning(
          i18n.t("refresh.watcherFailed", {
            defaultValue: "Externe Änderungen werden nicht mehr sofort erkannt. Plainva gleicht jetzt regelmäßig ab — F5 liest sofort neu ein.",
          })
        );
        setState(s => ({ ...s, error: errorText(err) }));
      }
    };

    void startWatching();

    return () => {
      clearTimeout(debounceTimer);
      if (unwatchFn) unwatchFn();
    };
  }, [state.vaultAdapter, state.indexQueue]);

  // Per-vault background backups: daily ZIP + daily snapshot pruning. The
  // scheduler re-reads its settings from the store on every tick, so only the
  // vault switch needs a restart.
  useEffect(() => {
    // Owner-only: a second scheduler would write a second daily ZIP and prune
    // the same snapshot folder from two sides.
    if (isClient) return;
    if (!state.vaultPath || !state.vaultAdapter) return;
    // Clearing out old snapshots is no work of the person's: the next start does it again (`uncounted`).
    const stop = startBackupScheduler({ vaultPath: state.vaultPath, adapter: uncounted(state.vaultAdapter) });
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.vaultPath, state.vaultAdapter]);

  // Reminders belong to the RUNTIME, not to the shell (stage D).
  //
  // They used to hang in AppShell, which only the vault a window SHOWS renders.
  // With two vaults open that meant the one the other window shows had a sync
  // worker, an indexer and a watcher — and no clock: its appointments would
  // simply never have fired. A scheduler that runs where the vault runs cannot
  // be forgotten by whichever window happens to look elsewhere.
  useEffect(() => {
    if (isClient) return;
    const vaultPath = state.vaultPath;
    const adapter = state.vaultAdapter;
    if (!vaultPath || !adapter) return;
    const ownerShows = shownVault === vaultPath;
    const show = (path: string, term?: string) => {
      void showContentInVaultWindow({ vaultPath, path, ownerShows, ...(term ? { term } : {}) }).catch((e) =>
        console.warn("[VaultContext] could not show the reminder's note", e),
      );
    };
    const stop = startReminderScheduler({
      vaultPath,
      cache: state.pimRuntime?.cache ?? null,
      vaultAdapter: adapter,
      queryService: state.queryService ?? null,
      openNote: (path) => show(path),
      openNoteAt: (path, term) => show(path, term),
      onNextChanged: (text, at) => reportTrayNext(vaultPath, text, at),
      openCalendar: (day) => {
        // Park the day first: the calendar tab reads it when it mounts, so a
        // tab that is not open yet still lands on the right day.
        requestCalendarDay(day);
        show(CALENDAR_TAB_PATH);
      },
    });
    return () => {
      stop();
      forgetTrayNext(vaultPath);
    };
  }, [isClient, shownVault, state.vaultPath, state.vaultAdapter, state.queryService, state.pimRuntime]);

  // The index moved on: task reminders may have changed with it — a checkbox
  // given a time, ticked, deleted or moved (E3). The scheduler re-plans after
  // a quiet spell; addressed with the vault, as two runtimes share a window.
  useEffect(() => {
    if (isClient || !state.vaultPath || state.fileTreeVersion === 0) return;
    window.dispatchEvent(new CustomEvent(REMINDER_SOURCES_CHANGED, { detail: { vaultPath: state.vaultPath } }));
  }, [isClient, state.vaultPath, state.fileTreeVersion]);

  // Retention settings changed in the settings modal: push the new policy into
  // the live BackupVaultAdapter without reloading the vault.
  useEffect(() => {
    const handler = async () => {
      if (!state.vaultPath || !state.backupAdapter) return;
      try {
        const store = await getSettingsStore();
        state.backupAdapter.updatePolicy(await loadBackupRetentionSettings(store, state.vaultPath));
      } catch (e) {
        console.warn("[VaultContext] applying backup settings failed", e);
      }
    };
    window.addEventListener("plainva-backup-settings-changed", handler);
    return () => window.removeEventListener("plainva-backup-settings-changed", handler);
  }, [state.vaultPath, state.backupAdapter]);

  useEffect(() => {
    // Owner-only: every handler here reopens the vault or drives the sync
    // worker. In a client window there is neither.
    if (isClient) return;
    const handleCredentialsSaved = (e: Event) => {
      if (state.vaultPath) {
        if (state.syncWorker) {
          state.syncWorker.stop();
        }
        const customEvent = e as CustomEvent;
        const isNew = customEvent.detail?.isNewConnection;
        void loadVault(state.vaultPath, isNew);
      }
    };

    // Files switched off or on for the vault - here, or on another device and
    // arriving with the settings profile (second review, B3): the vault opens
    // again in the other mode. Through the announcement, so an open account
    // page keeps its place until it is left.
    const handleFilesSwitch = (e: Event) => {
      const detail = (e as CustomEvent).detail as { vaultPath?: string } | undefined;
      const atLoad = filesOffAtLoadRef.current;
      if (!state.vaultPath || !atLoad || atLoad.path !== state.vaultPath) return;
      if (detail?.vaultPath && detail.vaultPath !== state.vaultPath) return;
      void filesOffForVault(state.vaultPath).then((off) => { if (off !== atLoad.filesOff) announceCredentials(false); });
    };

    const handleSyncQueued = () => {
      if (state.syncWorker) {
        state.syncWorker.triggerImmediate();
      }
    };

    const handleSettingsSyncToggled = () => {
      // Opt-in changed: rebuild the sideband step and swap it into the running
      // worker (no vault reload), then sync now so the change takes effect at
      // once. With no worker (no cloud sync configured), nothing to do.
      if (!state.vaultPath || !state.syncWorker) return;
      const worker = state.syncWorker;
      // A worker of this window's own sync exists only once the sync's module is loaded.
      if (!(syncModulesLoaded && worker instanceof syncModulesLoaded.SyncWorker)) {
        void loadVault(state.vaultPath);
        return;
      }
      buildSettingsSyncStep(state.vaultPath, { pimRuntime: state.pimRuntime, rawVault: uncounted(state.belowChainAdapter), memberId: workspaceRuntimeRef.current?.memberId ?? null, allows: callOffRef.current?.allows })
        .then((step) => {
          worker.setSettingsSync(step ?? undefined);
          if (step) worker.triggerImmediate();
        })
        .catch((err) => console.error("[VaultContext] settings-sync toggle failed", err));
    };

    const handleEncryptionChanged = () => {
      // Encryption state changed (passphrase set / unlocked / locked): reopen so
      // the sync target is (re-)wrapped in the correct mode. An unlock on a second
      // device must rewrap the target to DECRYPT content — a runner swap alone
      // cannot do that. Activation/complete reopen themselves (they do not fire
      // this event, to avoid a double reload).
      if (!state.vaultPath) return;
      if (state.syncWorker) state.syncWorker.stop();
      void loadVault(state.vaultPath);
    };

    const handleWorkspaceSecurityChanged = () => {
      // The status on disk changed (activation, a failed sweep, lock/unlock).
      // Read it back into state so the settings page shows what is true NOW —
      // including `lastError` after a failure. The event had no listener at
      // all before K8; the reload above is the main path, this is the one
      // that survives a flow which does not reload.
      const path = state.vaultPath;
      if (!path) return;
      void getWorkspaceSecurityStatus(path).then((status) => {
        setState((s) => {
          if (s.vaultPath !== path) return s;
          if (sameStoredValue(s.workspaceSecurityStatus, status)) return s;
          return { ...s, workspaceSecurityStatus: status };
        });
      }).catch(() => undefined);
    };

    window.addEventListener("plainva-workspace-security-changed", handleWorkspaceSecurityChanged);
    window.addEventListener("plainva-credentials-saved", handleCredentialsSaved);
    window.addEventListener(CLOUD_ACCOUNTS_EVENT, handleFilesSwitch);
    window.addEventListener("plainva-sync-queued", handleSyncQueued);
    window.addEventListener("plainva-settings-sync-toggled", handleSettingsSyncToggled);
    // Encryption state changed (passphrase set/unlocked/locked): reopen the vault
    // so the target is (re-)wrapped. A remote keyfile arriving (locked 2nd device)
    // only needs the runner rebuilt so the "enter passphrase" UI can appear.
    window.addEventListener("plainva-encryption-changed", handleEncryptionChanged);
    window.addEventListener("plainva-keyfile-arrived", handleSettingsSyncToggled);

    return () => {
      window.removeEventListener("plainva-workspace-security-changed", handleWorkspaceSecurityChanged);
      window.removeEventListener("plainva-credentials-saved", handleCredentialsSaved);
      window.removeEventListener(CLOUD_ACCOUNTS_EVENT, handleFilesSwitch);
      window.removeEventListener("plainva-sync-queued", handleSyncQueued);
      window.removeEventListener("plainva-settings-sync-toggled", handleSettingsSyncToggled);
      window.removeEventListener("plainva-encryption-changed", handleEncryptionChanged);
      window.removeEventListener("plainva-keyfile-arrived", handleSettingsSyncToggled);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.vaultPath, state.syncWorker, isClient]);

  /**
   * Stops everything this vault runs. Called when the provider unmounts, which
   * happens when the last window showing this vault looks away — closing the
   * vault, switching to another one, or the window going away are all the same
   * event from here, so there is only one teardown path to keep correct.
   */
  const teardownVault = async () => {
    encryptedRemoteRetryRef.current?.cancel();
    encryptedRemoteRetryRef.current = null;
    const path = state.vaultPath;
    const worker = state.syncWorker;
    // Stop the CLOCK synchronously, before anything below awaits: the drain at
    // the end of this function takes time, and a timer that is still live would
    // start a fresh cycle right in the middle of it.
    worker?.stop();
    state.indexQueue?.stop();
    state.pimRuntime?.stop();
    // A kept task deletion of this vault counts no more while it is closed
    // (review B2 of `aufgaben-loeschung-nachzug-2`); the next vault handed over begins anew.
    endTaskDeletionSession();
    syncTargetRef.current = null;
    syncProviderRef.current = null;
    workspacePlaneVaultRef.current = null;
    workspaceStateRef.current = null;
    loadAbortRef.current?.abort();
    activeLoadPathRef.current = null;
    runtimeRef.current = null;

    if (state.vaultPath) syncStatusStore.reset(state.vaultPath);
    setState(s => ({
      ...s,
      vaultPath: null,
      vaultAdapter: null,
      backupAdapter: null,
      belowChainAdapter: null,
      dbAdapter: null,
      indexer: null,
      queryService: null,
      graphService: null,
      fileTreeVersion: 0,
      syncWorker: null,
      workspaceSecurityStatus: null,
      pimRuntime: null,
      indexQueue: null,
      isLoading: false,
      error: null,
      loadingProgress: undefined,
      loadingPath: null
    }));

    // Drain what is already under way, in this order: a note the editor was
    // still writing when it unmounted must be ON DISK before this vault counts
    // as gone (that write is also what puts the push into the queue), and only
    // then may the running cycle finish. `stop()` alone would leave both
    // hanging in the air while the app keeps running with another vault open.
    //
    // The caller is a React unmount cleanup and cannot await, so the promise is
    // parked: whoever opens this vault next waits for it (`loadVault`).
    const settingsOnly = settingsOnlyRef.current;
    settingsOnlyRef.current = null;
    settingsOnly?.stop();
    const fence = callOffRef.current;
    callOffRef.current = null;
    const owed = owedRef.current;
    owedRef.current = null;
    const syncPlace = syncPlaceRef.current;
    syncPlaceRef.current = null;
    // In order, within one deadline for the whole close; the same vault opens
    // again only once this runtime has ended (`closeVaultRuntime`).
    const { closed } = closeVaultRuntime({ path, worker, settingsOnly, indexer: state.indexer, indexQueue: state.indexQueue, fence, owed, syncPlace });
    await closed;
  };

  // Read through a ref so the unmount cleanup always runs the CURRENT teardown:
  // the effect that owns it is keyed on the vault path, not on every render.
  const teardownVaultRef = useRef(teardownVault);
  useEffect(() => {
    teardownVaultRef.current = teardownVault;
  });

  const bumpTree = () =>
    setState(s => ({
      ...s,
      fileTreeVersion: s.fileTreeVersion + 1,
      treeStructureVersion: s.treeStructureVersion + 1,
      fileTreeVersionPaths: null,
    }));

  /**
   * P1: reconcile the index with the disk and — on a synced vault — ask the
   * cloud for a full listing, then report what happened. Deliberately does NOT
   * take over the loading screen: this runs from F5 and on window focus, and
   * blanking the app on every alt-tab would be worse than the problem.
   */
  const refreshVault = async (opts?: { silent?: boolean; skipCloud?: boolean }): Promise<VaultRefreshResult> => {
    const indexer = state.indexer;
    if (!indexer) {
      return { local: { added: 0, changed: 0, removed: 0, skipped: [], durationMs: 0, walked: 0, foldersChanged: false }, cloud: "none" };
    }
    if (refreshInFlightRef.current) return refreshInFlightRef.current;
    const run = (async () => {
      try {
        const result = await runVaultRefresh({
          indexer,
          syncWorker: state.syncWorker,
          skipCloud: opts?.skipCloud,
          trigger: opts?.silent ? "automatic refresh" : MANUAL_REFRESH_TRIGGER,
        });
        // The automatic pass (window focus, the interval net) runs while
        // somebody may be typing: it reloads only what it found changed, and
        // nothing when the vault is as it was (issue 122). A pass somebody
        // asked for redraws everything, as it always did.
        if (!opts?.silent) bumpTree();
        else if (result.local.foldersChanged) bumpTree();
        else if (result.local.added + result.local.changed + result.local.removed > 0) {
          setState(s => ({ ...s, fileTreeVersion: s.fileTreeVersion + 1, fileTreeVersionPaths: null }));
        }
        if (!opts?.silent) toast.success(buildRefreshToast(result, i18n.t.bind(i18n)));
        return result;
      } catch (e) {
        console.error("[VaultContext] vault refresh failed", e);
        // One notice for one failure: the scan's own names the reason.
        if (!opts?.silent && !indexFailureSaid(e)) {
          toast.error(i18n.t("refresh.failed", { defaultValue: "Vault konnte nicht neu eingelesen werden." }));
        }
        throw e;
      } finally {
        refreshInFlightRef.current = null;
      }
    })();
    refreshInFlightRef.current = run;
    return run;
  };

  /**
   * Reconcile ONE folder subtree — the fast path when the vault has 20.000
   * files. Through the core's reconcileFolder (issue 110, E8): walking the
   * folder and indexing each entry only ever saw what IS there, so a file
   * moved away outside Plainva stayed in the tree after "refresh folder".
   */
  const refreshFolder = async (folderPath: string) => {
    const indexer = state.indexer;
    if (!indexer) return;
    try {
      const report = await indexer.reconcileFolder(folderPath);
      const touched = report.indexed.length + report.removed.length;
      bumpTree();
      toast.success(
        i18n.t("refresh.folderDone", {
          defaultValue: "Ordner neu eingelesen · {{n}} Dateien aktualisiert",
          n: touched,
        })
      );
    } catch (e) {
      console.error("[VaultContext] folder refresh failed", e);
      toast.error(i18n.t("refresh.failed", { defaultValue: "Vault konnte nicht neu eingelesen werden." }));
    }
  };

  /**
   * The expensive sibling of refreshVault: read every file of the vault again
   * ("Index neu aufbauen"). The way both shells rebuild is the core's
   * (`VaultIndexer.rebuildIndex`): it used to drop every indexed row first,
   * and every file then came back as a new one — announced for an upload
   * nobody needed, its creation time and its sync label lost (finding
   * 2026-10-12). sync_state stays, as it always did: it carries the remote
   * base for every file.
   */
  const rebuildIndex = async () => {
    const indexer = state.indexer;
    if (!indexer) return;
    setState(s => ({ ...s, isLoading: true }));
    let damagedDatabase = false;
    try {
      await indexer.rebuildIndex("index rebuild");
      bumpTree();
      toast.success(i18n.t("refresh.rebuildDone", { defaultValue: "Index vollständig neu aufgebaut." }));
    } catch (e) {
      // Reading everything again cannot heal the database itself: where that is
      // what failed, the start's way of setting it aside is offered, asked first.
      damagedDatabase = indexDatabaseFailureKind(e) === "damaged" && indexDatabaseRebuildOffered("damaged", await indexRebuildWorkspace());
      console.error("[VaultContext] index rebuild failed", e);
      if (!damagedDatabase && !indexFailureSaid(e)) toast.error(i18n.t("refresh.failed", { defaultValue: "Vault konnte nicht neu eingelesen werden." }));
    } finally {
      setState(s => ({ ...s, isLoading: false }));
    }
    if (!damagedDatabase) return;
    const yes = await appConfirm({ title: i18n.t("indexDatabase.rebuildTitle"), message: i18n.t("indexDatabase.rebuildConfirm"), confirmLabel: i18n.t("settings.rebuildIndexAction") });
    if (!yes) return;
    await rebuildOpenIndexDatabase().catch((error: unknown) => toast.error(i18n.t("indexDatabase.rebuildFailed", { reason: errorText(error) })));
  };

  // P1b/P1c: one mechanism, several triggers. The manual ones (F5, the tree
  // button, the command palette) arrive as an event; the automatic ones are
  // window focus and a slow interval net. Both automatic paths are throttled
  // (30 s local, 5 min for the cloud listing) so alt-tabbing costs nothing.
  const stableRefresh = useStableHandler(refreshVault);
  useEffect(() => {
    if (!state.indexer) return;

    const manual = () => {
      void stableRefresh().catch(() => {});
    };
    const auto = () => {
      if (document.hidden) return;
      const now = Date.now();
      const plan = planAutoRefresh(now, autoRefreshMarksRef.current);
      if (!plan.local) return;
      autoRefreshMarksRef.current.local = now;
      if (plan.cloud) autoRefreshMarksRef.current.cloud = now;
      void stableRefresh({ silent: true, skipCloud: !plan.cloud }).catch(() => {});
    };

    window.addEventListener("plainva-refresh-vault", manual);
    window.addEventListener("focus", auto);
    const intervalId = window.setInterval(auto, AUTO_REFRESH_LIMITS.cloudMs / 2);
    return () => {
      window.removeEventListener("plainva-refresh-vault", manual);
      window.removeEventListener("focus", auto);
      window.clearInterval(intervalId);
    };
  }, [state.indexer, stableRefresh]);

  const triggerFileTreeUpdate = (paths?: string[]) => {
    // Every write path ends here, which makes it the one place that cannot
    // forget to tell the other windows. Only the owner broadcasts: a client's
    // own bump is a consequence, not a cause, and re-broadcasting it would
    // bounce between auxiliary windows.
    // Addressed with the vault of THIS runtime (stage D): with two of them in
    // the process, an unaddressed "the index moved" would refresh the other
    // window's tree over a vault that never changed.
    if (!isClient && state.vaultPath)
      broadcastIndexChanged(paths ?? [], !paths || paths.length === 0, state.vaultPath);
    if (paths && paths.length > 0) {
      // File-only refresh (P2.5): no folder-structure walk, and consumers may
      // skip refreshes whose paths cannot affect them (P2.7).
      setState(s => ({ ...s, fileTreeVersion: s.fileTreeVersion + 1, fileTreeVersionPaths: paths }));
    } else {
      setState(s => ({ ...s, fileTreeVersion: s.fileTreeVersion + 1, treeStructureVersion: s.treeStructureVersion + 1, fileTreeVersionPaths: null }));
    }
  };

  // What an app that was closed or killed during a pinboard entry left
  // behind (plan Befunde 2026-09-24, E15), finished once per opened vault in
  // the main window, which holds the adapter chain and the index.
  usePinboardDraftSweep({
    owner: !isClient,
    ready: !state.isLoading,
    vaultPath: state.vaultPath,
    adapter: state.vaultAdapter,
    indexer: state.indexer,
    onRemoved: triggerFileTreeUpdate,
  });

  // Kept current for the owner bus (C1). Written in an effect, never during
  // render, so the value the handler reads is the one the last render produced.
  const vaultOpsRef = useRef<{
    refreshVault: typeof refreshVault;
    rebuildIndex: typeof rebuildIndex;
    syncWorker: VaultSyncWorker | null;
  }>({ refreshVault, rebuildIndex, syncWorker: null });
  useEffect(() => {
    vaultOpsRef.current = { refreshVault, rebuildIndex, syncWorker: state.syncWorker };
  });
  /** The comment functions an auxiliary window is served with (V7); filled below, once they exist. */
  const commentOpsRef = useRef<OwnerCommentDeps | null>(null);
  /** Same for the workspace revision history (finding 2026-09-07). */
  const workspaceHistoryRef = useRef<OwnerWorkspaceHistoryDeps | null>(null);

  // Build recovery material before any remote state is created. Activation is a
  // separate, recovery-confirmed step in the Security Center.
  const prepareWorkspace = async (input: { ownerDisplayName: string; deviceDisplayName: string; fallbackPassphrase?: string }) => {
    if (!state.vaultPath || !syncTargetRef.current) throw new Error("workspace-no-connection");
    return (await workspaceLifecycle()).preparePersonalWorkspace({ vaultPath: state.vaultPath, ...input });
  };

  /**
   * `loadVault` on the vault already shown. `openVault` cannot do this any
   * more (it only picks the vault a window shows), and the seven workspace
   * flows below were written against the contract it had before the split.
   */
  const reloadVault = async (): Promise<void> => {
    if (!state.vaultPath) return;
    await loadVault(state.vaultPath);
  };

  /**
   * Stops the vault's sync for a step that then works on the vault — the
   * security wizard, locking, restoring or lifting a workspace — within the
   * close's deadline (texts 2 and 5), never without end. A cycle that does
   * not end in time is left: what is owed to the sync queue gets its last
   * attempt, the runtime is called off, and the vault opens anew with its sync
   * held; the step goes on with the new runtime and starts the sync with its
   * own reload. Never two runtimes at one vault: the new one opens once the
   * old one and the cycle it left have ended (text 7).
   *
   * Answers what the step works on — the runtime on screen, or the new one.
   */
  /** The runtime of the vault on screen, as a step that stopped the sync works on it (`workspaceSteps.ts`). */
  type StepRuntime = { db: VaultState["dbAdapter"]; belowChain: VaultState["belowChainAdapter"]; target: ISyncTarget | null; provider: SyncProviderId | null; workspaceState: SqlWorkspaceStateStore | null };
  const stepPorts = (path: string): StepPorts<StepRuntime> => createStepPorts<StepRuntime>({
    vault: vaultLabel(path),
    // The step holds the vault's sync for its length, against every start — also one still waiting for its folder.
    take: () => takeVaultSync(path),
    stop: (step) => stopSyncForStepIn({
      path,
      vault: vaultLabel(path),
      // The worker — or, before there is one, the reconcile of the encrypted workspace still running (`stoppable`).
      worker: (runtimeRef.current?.path === path ? runtimeRef.current.worker : null) ?? runningVaultSyncStep(path),
      fence: callOffRef.current,
      // Only the step's own runtime forgets its worker: one another reload opened keeps its own.
      forgetWorker: () => {
        const live = runtimeRef.current;
        if (live?.path === path && step.mine()) runtimeRef.current = { ...live, worker: null };
      },
      // A window that left the vault meanwhile does not open it again: nothing of the step runs then (`runtime()`).
      // Only the step's own runtime is left and opened anew (`step.reopen`), and the runtime it opened is the step's.
      reopen: () => (providerGoneRef.current ? Promise.resolve() : step.reopen(() => loadVault(path))),
    }),
    // The runtime on screen as the last load left it, with that load — the step goes on only on its own (the one it
    // began on, or the one its reopen opened), never on what the step's caller held or another reload opened: without
    // it (the window left the vault, another load replaced it, it did not open again) the step does not run.
    current: () => {
      const live = runtimeRef.current;
      if (providerGoneRef.current || live?.path !== path) return null;
      return { load: live.load, runtime: { db: live.db, belowChain: live.belowChain, target: syncTargetRef.current, provider: syncProviderRef.current, workspaceState: live.workspaceState ?? null } };
    },
    // That load's sync gates start nothing more (`retireSyncGates`): its workspace is being torn down.
    retire: (load) => retireSyncGates(load),
  });
  /**
   * Opens the vault anew at the end of a step — unless its window has left it: the step is done then, and says so
   * itself (its own "done"); the vault opens as usual the next time it is opened.
   */
  const reopenAfterStep = async (path: string, isNewConnection?: boolean): Promise<void> => {
    if (providerGoneRef.current) return;
    await loadVault(path, isNewConnection);
  };

  /** The start's rebuild: set the damaged file aside and open the vault again (its accounts come back in `loadVault`). */
  const rebuildIndexDatabaseAt = async (vaultPath: string, url: string): Promise<void> => {
    // Whatever of the failed open, or of the ordinary close, still drains goes first: nothing may hold the file.
    await awaitVaultTeardown(vaultPath);
    await setAsideDesktopIndexDatabase(url);
    setState(s => ({ ...s, error: null, indexDatabaseFailure: null }));
    await loadVault(vaultPath);
  };

  const rebuildIndexDatabase = async (): Promise<void> => {
    if (isClient) throw new Error(ownerOnly("rebuildIndexDatabase"));
    const failure = state.indexDatabaseFailure;
    if (!failure || !indexDatabaseRebuildOffered(failure.kind, failure.workspace)) return;
    await rebuildIndexDatabaseAt(failure.vaultPath, failure.url);
  };

  const indexRebuildWorkspace = async (): Promise<IndexDatabaseWorkspace> =>
    state.vaultPath ? indexDatabaseWorkspace(() => getWorkspaceSecurityStatus(state.vaultPath!)) : "unknown";

  const rebuildDamagedIndexDatabase = async (): Promise<boolean> => {
    if (isClient) throw new Error(ownerOnly("rebuildDamagedIndexDatabase"));
    const db = state.dbAdapter;
    // Only where the open's own attempt failed.
    if (!db || (await readFullTextDamage(db)).state !== "rebuild-failed") return false;
    return rebuildOpenIndexDatabase();
  };

  /**
   * The open vault's index database set aside and built anew, the start's way
   * (`rebuildIndexDatabaseAt`) — for the search, where the open could not
   * make the full-text index anew, and for "Rebuild index" in the settings
   * where it fails at the database itself. Asked first by the caller.
   */
  const rebuildOpenIndexDatabase = async (): Promise<boolean> => {
    const path = state.vaultPath;
    if (!path || !state.dbAdapter) return false;
    // Never in an encrypted workspace, nor where that cannot be told.
    if (!indexDatabaseRebuildOffered("damaged", await indexRebuildWorkspace())) return false;
    // The ordinary close's safeguards: a changed draft is asked about, then the
    // vault's runtime drains — the draft journal, pending writes, the running
    // cycle, the index — before anything touches the file.
    if (holdsUnsavedWork() && !(await askHeldWork())) return false;
    const url = await resolveIndexDbUrl(path);
    await teardownVault();
    try {
      await rebuildIndexDatabaseAt(path, url);
    } catch (error) {
      // Not opened again: the start, with what went wrong — never half a vault.
      setState(s => ({ ...s, isLoading: false, error: i18n.t("indexDatabase.rebuildFailed", { reason: errorText(error) }) }));
      throw error;
    }
    return true;
  };

  /**
   * Runs one conversion step under the app-level progress surface: the numbers
   * go to the store the overlay reads, a failure lands there too (and is
   * rethrown for the caller), and the slot is released only after the reload
   * that makes the new status visible — otherwise the window would close onto
   * a settings page still saying "not set up".
   */
  const underActivationOverlay = async <T,>(vaultPath: string, kind: "activate" | "resume", onProgress: ((done: number, total: number) => void) | undefined, run: (report: (done: number, total: number) => void) => Promise<T>): Promise<T> => {
    workspaceActivationStore.start(vaultPath, kind);
    try {
      // The run opens the vault anew itself, inside the stopped sync (`withSyncStopped`).
      const result = await run((done, total) => { workspaceActivationStore.progress(done, total); onProgress?.(done, total); });
      workspaceActivationStore.finish();
      return result;
    } catch (error) {
      // A step's own notice (not run, did not finish) is the one word: the overlay goes without a second one.
      if (isStepNoticeError(error)) workspaceActivationStore.finish();
      else workspaceActivationStore.fail(error instanceof Error ? error.message : String(error));
      throw error;
    }
  };

  const activateWorkspace = async (draftId: string, onProgress?: (done: number, total: number) => void): Promise<{ queued: number; total: number }> => {
    if (!state.vaultPath || !state.dbAdapter || !state.belowChainAdapter || !syncTargetRef.current || !syncProviderRef.current) {
      throw new Error("workspace-no-connection");
    }
    const vaultPath = state.vaultPath;
    const provider = workspaceProviderName(syncProviderRef.current);
    // The workspace's module loads before the step takes the sync (performance plan L5): nothing the step writes waits for it.
    const workspace = await workspaceModule();
    return underActivationOverlay(vaultPath, "activate", onProgress, (report) => withSyncStopped(stepPorts(vaultPath), async (on) => {
      // Every handle from the runtime on screen now (`workspaceSteps.ts`).
      if (!on.db || !on.belowChain || !on.target) throw new Error("workspace-no-connection");
      // The sync's modules came with the open of the vault this step runs on;
      // none loads here (`syncModules`).
      const sync = syncModulesLoaded;
      if (!sync) throw new Error("workspace-no-connection");
      const workspaceState = new workspace.SqlWorkspaceStateStore(on.db);
      workspaceStateRef.current = workspaceState;
      const result = await (await workspaceLifecycle()).activatePreparedPersonalWorkspace({
        draftId,
        vaultPath,
        provider,
        rawTarget: on.target,
        rawVault: on.belowChain,
        state: workspaceState,
        onProgress: report,
      });
      // Keep the legacy queue intact until encrypted initialization succeeds. It
      // is ignored from now on, but clearing it earlier could lose pending work if
      // the selected remote turns out to contain another workspace. Cleared
      // with what the queue keeps beside it (owed_rows, moved_over, the marks
      // on the rows): left behind, they spoke for deletions that no longer
      // exist (review B9).
      await new sync.SyncQueue(on.db).clearAll();
      await reopenAfterStep(vaultPath);
      return { queued: result.queued, total: result.total };
    }));
  };

  const unlockWorkspace = async (passphrase?: string): Promise<void> => {
    if (!state.vaultPath || !state.dbAdapter || !state.workspaceSecurityStatus) throw new Error("workspace-not-configured");
    await unlockWorkspaceRuntime(state.vaultPath, passphrase);
    const workspaceState = workspaceStateRef.current ?? new (await workspaceModule()).SqlWorkspaceStateStore(state.dbAdapter);
    const meta = await workspaceState.loadMeta();
    await saveWorkspaceSecurityStatus(state.vaultPath, {
      ...state.workspaceSecurityStatus,
      phase: meta?.phase ?? "migrating",
      lastError: null,
    });
    await reloadVault();
  };

  const lockWorkspace = async (): Promise<void> => {
    if (!state.vaultPath || !state.workspaceSecurityStatus) throw new Error("workspace-not-configured");
    const vaultPath = state.vaultPath;
    const status = state.workspaceSecurityStatus;
    // Closed for every app from the moment the lock begins, while the sync still drains with the keys (round 11 of the
    // review of wave 2, § 3.2); undone only where the lock does not go through.
    await lockWorkspaceStep(stepPorts(vaultPath), {
      begin: () => beginWorkspaceLock(vaultPath),
      lock: async () => {
        lockWorkspaceRuntime(vaultPath);
        await saveWorkspaceSecurityStatus(vaultPath, { ...status, phase: "locked", lastError: null });
      },
      reopen: () => reopenAfterStep(vaultPath),
    });
  };

  const cleanupRemotePlaintext = async (onProgress?: (done: number, total: number) => void): Promise<number> => {
    if (!syncTargetRef.current) throw new Error("workspace-no-connection");
    return (await workspaceLifecycle()).removeLegacyRemotePlaintext(syncTargetRef.current, onProgress);
  };

  /** Picks an interrupted conversion back up; the key bundle is already on this device. */
  const resumeWorkspaceSetup = async (onProgress?: (done: number, total: number) => void): Promise<{ queued: number; total: number }> => {
    if (!state.vaultPath || !state.dbAdapter || !state.belowChainAdapter || !syncTargetRef.current || !syncProviderRef.current) {
      throw new Error("workspace-no-connection");
    }
    const vaultPath = state.vaultPath;
    const provider = workspaceProviderName(syncProviderRef.current);
    // The workspace's module loads before the step takes the sync (performance plan L5).
    const workspace = await workspaceModule();
    return underActivationOverlay(vaultPath, "resume", onProgress, (report) => withSyncStopped(stepPorts(vaultPath), async (on) => {
      // Every handle from the runtime on screen now (`workspaceSteps.ts`).
      if (!on.db || !on.belowChain || !on.target) throw new Error("workspace-no-connection");
      // The state store of the step's own runtime (`on`).
      const workspaceState = on.workspaceState ?? new workspace.SqlWorkspaceStateStore(on.db);
      workspaceStateRef.current = workspaceState;
      const result = await (await workspaceLifecycle()).resumePersonalWorkspaceSetup({
        vaultPath,
        provider,
        rawTarget: on.target,
        rawVault: on.belowChain,
        state: workspaceState,
        onProgress: report,
      });
      await reopenAfterStep(vaultPath);
      return { queued: result.queued, total: result.total };
    }));
  };

  const changeWorkspacePassphrase = async (currentPassphrase: string, nextPassphrase: string): Promise<void> => {
    if (!state.vaultPath) throw new Error("workspace-not-configured");
    await changeWorkspaceFallbackPassphrase(state.vaultPath, currentPassphrase, nextPassphrase);
  };

  const workspaceKeyStorage = async (): Promise<{ stored: WorkspaceKeyStorage | null; available: WorkspaceKeyStorage }> => {
    if (!state.vaultPath) throw new Error("workspace-not-configured");
    return describeWorkspaceKeyStorage(state.vaultPath);
  };

  const getWorkspaceDiagnostics = async (): Promise<{ meta: WorkspaceRuntimeMeta | null; queuedMutations: number; legacyPlaintextPaths: number; quarantine: number; localForks: number }> => {
    const workspaceState = workspaceStateRef.current;
    const [meta, queuedMutations, quarantine, localForks] = workspaceState
      ? await Promise.all([workspaceState.loadMeta(), workspaceState.listQueue().then((entries) => entries.length), workspaceState.listQuarantine("pending").then((entries) => entries.length), workspaceState.listLocalForks().then((entries) => entries.length)])
      : [null, 0, 0, 0];
    const legacyPlaintextPaths = syncTargetRef.current ? (await (await workspaceLifecycle()).listLegacyRemotePlaintext(syncTargetRef.current)).length : 0;
    return { meta, queuedMutations, legacyPlaintextPaths, quarantine, localForks };
  };

  const workspaceControlPlane = () => {
    const runtime = workspaceRuntimeRef.current;
    const workspaceState = workspaceStateRef.current;
    const target = syncTargetRef.current;
    const provider = syncProviderRef.current;
    if (!state.vaultPath || workspacePlaneVaultRef.current !== state.vaultPath || !runtime || !workspaceState || !target || !provider) throw new Error("workspace-unavailable-or-locked");
    return { runtime, workspaceState, store: workspaceModuleNow().createProviderWorkspaceObjectStore(workspaceProviderName(provider), target), vaultPath: state.vaultPath };
  };

  const commitGovernance = async (update: WorkspaceGovernanceUpdate): Promise<void> => {
    const { runtime, workspaceState, store, vaultPath } = workspaceControlPlane();
    await (await workspaceModule()).publishWorkspaceGovernanceUpdate(store, update);
    (await workspaceModule()).applyWorkspaceGovernanceUpdate(runtime, update);
    await updateWorkspaceRuntime(vaultPath, runtime);
    const meta = await workspaceState.loadMeta();
    if (meta) { meta.policyHash = (await workspaceModule()).workspaceDocumentHash(update.policy); meta.needsPublication = true; await workspaceState.saveMeta(meta); }
    state.syncWorker?.triggerImmediate();
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
  };

  const getWorkspaceGovernance = async () => {
    await refreshWorkspaceSliceCounts();
    const { runtime, workspaceState } = workspaceControlPlane();
    return {
      memberId: runtime.memberId,
      deviceId: runtime.device.publicIdentity.deviceId,
      members: runtime.policy.payload.members,
      devices: runtime.policy.payload.devices,
      groups: runtime.policy.payload.groups,
      assignments: runtime.policy.payload.assignments,
      slices: runtime.policy.payload.slices,
      brokenSlices: (await workspaceModule()).listBrokenWorkspaceSlices(runtime.policy.payload),
      quarantine: await workspaceState.listQuarantine(),
      localForks: await workspaceState.listLocalForks(),
    };
  };

  const approveWorkspaceDevice = async (tokenOrCode: string): Promise<string> => {
    const control = workspaceControlPlane();
    const token = tokenOrCode.trim().startsWith("PVPAIR1.") ? tokenOrCode.trim() : await (await workspaceModule()).findWorkspacePairingRequest(control.store, tokenOrCode.trim());
    if (!token) throw new Error("workspace-pairing-request-not-found");
    const previousPolicy = control.runtime.policy;
    const approval = await (await workspaceModule()).approveWorkspacePairing({ token, runtime: control.runtime });
    const update: WorkspaceGovernanceUpdate = { policy: approval.policy, grants: approval.grants, groupKeys: control.runtime.groupKeys };
    await commitGovernance(update);
    await (await workspaceModule()).publishWorkspacePairingApproval(control.store, { version: 1, genesis: control.runtime.genesis, previousPolicy, approval });
    return approval.request.payload.device.deviceId;
  };

  // Device-JOIN (pairing request) — the counterpart to approve (package C1). A
  // joining device has a sync connection but no workspace runtime yet, so the
  // object store is built directly from the raw target (no control plane).
  // It loads the workspace's module itself (review of L5, 2026-11-25): a vault with a plain sync has none loaded,
  // and the check for a workspace to join found none for it — the module was asked for synchronously and threw.
  const joinObjectStore = async () => {
    const target = syncTargetRef.current;
    const provider = syncProviderRef.current;
    if (!state.vaultPath || !target || !provider) throw new Error("workspace-no-connection");
    const vaultPath = state.vaultPath;
    return { store: (await workspaceModule()).createProviderWorkspaceObjectStore(workspaceProviderName(provider), target), vaultPath };
  };

  const detectJoinableWorkspace = async (): Promise<{ workspaceId: string; fingerprint: string } | null> => {
    if (!syncTargetRef.current || !syncProviderRef.current || state.workspaceSecurityStatus) return null;
    try { return await detectRemoteWorkspace((await joinObjectStore()).store); }
    catch (error) { console.warn("[VaultContext] detectJoinableWorkspace failed", error); return null; }
  };

  const beginWorkspaceJoin = async (invite: WorkspaceInvite, deviceName: string): Promise<PendingJoin> => {
    const { store, vaultPath } = await joinObjectStore();
    const result = await beginWorkspaceJoinFlow({ vaultPath, store, invite, deviceName });
    return { shortCode: result.shortCode, fingerprint: result.fingerprint, expiresAt: result.expiresAt };
  };

  const pollWorkspaceJoin = async (fallbackPassphrase?: string): Promise<boolean> => {
    const { store, vaultPath } = await joinObjectStore();
    const runtime = await completeWorkspaceJoin({ vaultPath, store, fallbackPassphrase });
    if (!runtime) return false;
    await loadVault(vaultPath);
    return true;
  };

  const getPendingWorkspaceJoin = async () => (state.vaultPath ? hasPendingWorkspaceJoin(state.vaultPath) : null);
  const cancelPendingWorkspaceJoin = async () => { if (state.vaultPath) await cancelWorkspaceJoin(state.vaultPath); };

  const inspectWorkspacePairingRequest = async (tokenOrCode: string) => {
    const control = workspaceControlPlane();
    const token = tokenOrCode.trim().startsWith("PVPAIR1.") ? tokenOrCode.trim() : await (await workspaceModule()).findWorkspacePairingRequest(control.store, tokenOrCode.trim());
    if (!token) throw new Error("workspace-pairing-request-not-found");
    const request = (await workspaceModule()).parseWorkspacePairingRequest(token);
    if (request.payload.workspaceId !== control.runtime.workspaceId || request.payload.workspaceFingerprint !== (await workspaceModule()).workspaceDocumentHash(control.runtime.genesis)) throw new Error("workspace-pairing-request-mismatch");
    return { token, deviceName: request.payload.device.displayName, platform: request.payload.device.platform, memberId: request.payload.memberId, fingerprint: (await workspaceModule()).pairingFingerprint(request), expiresAt: request.payload.expiresAt };
  };

  const removeWorkspaceDevice = async (deviceId: string, reason: string, mode: WorkspaceRekeyMode = "future"): Promise<void> => {
    const { runtime, workspaceState } = workspaceControlPlane();
    if (deviceId === runtime.device.publicIdentity.deviceId) throw new Error("workspace-cannot-revoke-current-device");
    await commitGovernance(await (await workspaceModule()).revokeWorkspaceDeviceAndRotate({ runtime, deviceId, reason }));
    await (await workspaceModule()).startWorkspaceRekey({ state: workspaceState, mode, subjectKind: "device", subjectId: deviceId });
    state.syncWorker?.triggerImmediate();
  };

  const removeWorkspaceMember = async (memberId: string, reason: string, mode: WorkspaceRekeyMode = "future"): Promise<void> => {
    const { runtime, workspaceState } = workspaceControlPlane();
    if (memberId === runtime.memberId) throw new Error("workspace-cannot-revoke-current-member");
    await commitGovernance(await (await workspaceModule()).revokeWorkspaceMemberAndRotate({ runtime, memberId, reason }));
    await (await workspaceModule()).startWorkspaceRekey({ state: workspaceState, mode, subjectKind: "member", subjectId: memberId });
    state.syncWorker?.triggerImmediate();
  };

  const addWorkspaceMember = async (displayName: string, role: WorkspaceRole, scopeKind: "workspace" | "slice" | "object" = "workspace", scopeId: string | null = null): Promise<string> => {
    const { runtime } = workspaceControlPlane();
    const result = await (await workspaceModule()).inviteWorkspaceMember({ runtime, displayName, role, scopeKind, scopeId });
    await commitGovernance(result);
    return result.memberId;
  };

  const addWorkspaceGroup = async (input: { name: string; memberIds: string[]; role: WorkspaceRole; scopeKind?: "workspace" | "slice" | "object"; scopeId?: string | null }): Promise<string> => {
    const { runtime } = workspaceControlPlane();
    const result = await (await workspaceModule()).createWorkspaceGroup({ runtime, ...input });
    await commitGovernance(result);
    return result.groupId;
  };

  const addWorkspaceSlice = async (input: { name: string; definition: { kind: "folder"; folder: string } | { kind: "selection"; objectIds: string[] } | { kind: "dynamic"; definition: WorkspaceDynamicSliceDefinition }; materializedObjectIds: string[]; publication?: { mode: "exact" | "sanitized"; access: "read" | "comment" | "suggest"; provider: "google-drive" | "onedrive" | "nextcloud" | "dropbox" | "webdav" | "s3"; propertyAllowlist?: string[] | null; privateProperties?: string[] } }): Promise<string> => {
    const { runtime } = workspaceControlPlane();
    const result = (await workspaceModule()).createWorkspaceSlice({ runtime, ...input });
    await commitGovernance({ policy: result.policy, grants: [], groupKeys: runtime.groupKeys });
    return result.sliceId;
  };

  /**
   * Opens one publication for writing: its own runtime out of the credential
   * store, and the store its objects live in.
   *
   * A publication is a workspace of its own. Its governance successors have to
   * be published INTO it - writing one into the main vault's store would leave
   * the recipients on the policy they were invited under, forever, while the
   * publisher believed the change had landed. The two stores are never
   * interchangeable, so this is the one place that pairs them.
   */
  const publicationControlPlane = async (publicationId: string) => {
    const { runtime, workspaceState, store, vaultPath } = workspaceControlPlane();
    const record = await workspaceState.getPublication(publicationId);
    if (!record) throw new Error("publication-unknown");
    const access = await readPublicationRuntime(vaultPath, publicationId);
    // Three outcomes, three answers. A locked vault locks its publications with
    // it - saying "unknown" there would invite a caller to create a second one.
    // And a record whose key is gone from this device is neither: the
    // publication exists, this machine just cannot speak for it any more.
    if (access.state === "locked") throw new Error("publication-locked");
    if (access.state !== "unlocked") throw new Error("publication-key-missing");
    const publicationRuntime = access.runtime;
    const publicationStore = (await workspaceModule()).publicationStoreFor(store, runtime.workspaceId, record.config.sliceId);
    return { vaultPath, workspaceState, record, publicationRuntime, publicationStore };
  };

  /**
   * Turns an existing slice into a publication: its own workspace, its own
   * keys, in a folder that carries no trace of this vault's id.
   *
   * The id is derived inside `createPublication` and comes back on the handle -
   * never passed in, so what is persisted here is what was actually written.
   */
  const addSlicePublication = async (input: { sliceId: string; name: string; mode: "exact" | "sanitized"; access: "read" | "comment" | "suggest"; provider: PublishedSliceProvider; propertyAllowlist?: string[] | null; privateProperties?: string[] }): Promise<string> => {
    const { runtime, workspaceState, store, vaultPath } = workspaceControlPlane();
    if (!(await workspaceModule()).evaluateWorkspaceAccess(runtime.policy.payload, { memberId: runtime.memberId, deviceId: runtime.device.publicIdentity.deviceId, capability: "members.invite" }).allowed) throw new Error("workspace-publication-not-permitted");
    const deviceDisplayName = runtime.policy.payload.devices.find((device) => device.deviceId === runtime.device.publicIdentity.deviceId)?.displayName ?? "Desktop";
    const handle = await (await workspaceModule()).createPublication({
      runtime,
      store,
      config: {
        sliceId: input.sliceId,
        name: input.name,
        mode: input.mode,
        access: input.access,
        provider: input.provider,
        propertyAllowlist: input.propertyAllowlist ?? null,
        privateProperties: input.privateProperties ?? [],
      },
      deviceDisplayName,
      platform: "desktop",
      minimumClientVersion: WORKSPACE_MINIMUM_CLIENT_VERSION,
    });
    // Key material goes to the OS credential store, like the vault's own - the
    // record that follows carries config and manifest, and nothing openable.
    await persistPublicationRuntime(vaultPath, handle.publicationId, handle.runtime);
    await workspaceState.savePublication({
      publicationId: handle.publicationId,
      sliceId: handle.config.sliceId,
      config: handle.config,
      manifest: (await workspaceModule()).emptyPublicationManifest(handle.publicationId),
      lastError: null,
      lastRefreshedAt: null,
      createdAt: handle.config.createdAt,
    });
    // The next cycle fills it: `refreshPublications` runs after the checkpoint,
    // so a publication never hands out a revision the vault has not accepted.
    state.syncWorker?.triggerImmediate();
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
    return handle.publicationId;
  };

  const slicePublications = async (): Promise<WorkspacePublicationRecord[]> => {
    const { workspaceState } = workspaceControlPlane();
    return workspaceState.listPublications();
  };

  /**
   * How far behind each publication is (Stufe B, S7).
   *
   * The record already carries WHEN the last refresh ran and WHY it stopped;
   * what it cannot carry is how much has changed since, because that depends on
   * the vault as it is right now. Core answers it from the slice's materialised
   * list and the manifest - no file reads, so the publication surface can ask on
   * every open.
   *
   * `listObjects()` rather than the enriched `workspaceSliceObjects()`: coverage
   * comes from `materializedObjectIds`, so tags and properties would be work
   * nobody reads here.
   */
  const publicationPendingCounts = async (): Promise<Record<string, number>> => {
    const { runtime, workspaceState } = workspaceControlPlane();
    const records = await workspaceState.listPublications();
    if (records.length === 0) return {};
    const objects = await workspaceState.listObjects();
    const slices = new Map(runtime.policy.payload.slices.map((slice) => [slice.sliceId, slice]));
    const pending: Record<string, number> = {};
    for (const record of records) {
      pending[record.publicationId] = (await workspaceModule()).pendingPublicationChanges({ slice: slices.get(record.sliceId), objects, manifest: record.manifest, mode: record.config.mode });
    }
    return pending;
  };

  /**
   * Mints a recipient and returns the code that lets them in.
   *
   * The successor is published into the PUBLICATION's store and the updated
   * runtime goes back to the credential store; both have to happen, because a
   * policy the publisher cannot re-sign from is a publication nobody can be
   * added to afterwards.
   */
  const addPublicationRecipient = async (input: { publicationId: string; displayName: string }): Promise<{ memberId: string; invite: string }> => {
    const { vaultPath, publicationRuntime, publicationStore } = await publicationControlPlane(input.publicationId);
    const recipientGroupId = (await workspaceModule()).publicationRecipientGroupId(publicationRuntime.policy.payload);
    if (!recipientGroupId) throw new Error("publication-recipient-group-missing");
    const update = await (await workspaceModule()).invitePublicationRecipient({ runtime: publicationRuntime, recipientGroupId, displayName: input.displayName });
    await (await workspaceModule()).publishWorkspaceGovernanceUpdate(publicationStore, update);
    (await workspaceModule()).applyWorkspaceGovernanceUpdate(publicationRuntime, update);
    await persistPublicationRuntime(vaultPath, input.publicationId, publicationRuntime);
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
    return { memberId: update.memberId, invite: update.invite };
  };

  const publicationRecipientList = async (publicationId: string): Promise<PublicationRecipient[]> => {
    const { publicationRuntime } = await publicationControlPlane(publicationId);
    const recipientGroupId = (await workspaceModule()).publicationRecipientGroupId(publicationRuntime.policy.payload);
    if (!recipientGroupId) return [];
    return (await workspaceModule()).publicationRecipients(publicationRuntime.policy.payload, recipientGroupId);
  };

  /**
   * Takes one recipient back out of a publication.
   *
   * Runs against the PUBLICATION's runtime, never the vault's - the same
   * pairing every other publication operation depends on. `publicationControlPlane`
   * is what guarantees it, which is why the runtime is never passed in.
   *
   * What the caller has to have said BEFORE offering this: the bytes that
   * recipient already downloaded stay readable to them. The object store is
   * put-only, a deletion there is a tombstone rather than an erasure, and no
   * amount of key rotation reaches a copy on someone else's disk. What the
   * rotation does buy is that nothing new ever arrives and the next epoch is
   * unreadable to them. Saying that after the click would be saying it too
   * late.
   */
  const revokePublicationRecipientById = async (input: { publicationId: string; memberId: string; reason: string }): Promise<void> => {
    const { vaultPath, publicationRuntime, publicationStore } = await publicationControlPlane(input.publicationId);
    const update = await (await workspaceModule()).revokePublicationRecipient({ runtime: publicationRuntime, memberId: input.memberId, reason: input.reason });
    await (await workspaceModule()).publishWorkspaceGovernanceUpdate(publicationStore, update);
    (await workspaceModule()).applyWorkspaceGovernanceUpdate(publicationRuntime, update);
    await persistPublicationRuntime(vaultPath, input.publicationId, publicationRuntime);
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
  };

  /**
   * Withdraws a publication entirely: tombstones over everything it holds, then
   * the record, then the key.
   *
   * The order is the whole design. Tombstones need the runtime, so the key is
   * cleared LAST - a device that dropped its key first would leave a folder
   * full of readable content and no way left to retract it. And the record is
   * removed only after the tombstones landed, so a run that dies half-way
   * leaves a publication the manifest still describes and the next attempt can
   * finish rather than a record pointing at a folder nobody can reason about.
   *
   * What stays behind, deliberately: the publication's own `.pvws/` objects.
   * The store is put-only; there is no delete. The provider-side share is not
   * touched either - Plainva does not manage other systems' ACLs, and pretending
   * to would be worse than saying so. The surface tells the publisher to remove
   * the share themselves, and that instruction is the last step of this flow,
   * not a footnote under it.
   */
  const removePublication = async (publicationId: string): Promise<{ retracted: number; error: string | null }> => {
    const { vaultPath, workspaceState, record, publicationRuntime, publicationStore } = await publicationControlPlane(publicationId);
    const plan = (await workspaceModule()).planPublicationTeardown(record.manifest);
    let manifest = record.manifest;
    let retracted = 0;

    if (plan.length > 0) {
      const result = await (await workspaceModule()).runPublicationRefresh({
        handle: { publicationId, runtime: publicationRuntime, store: publicationStore },
        manifest,
        plan,
        // A teardown plan is retractions only, so the runner never reaches this.
        // It throws rather than returning something plausible: if it ever fires,
        // the plan is not a teardown, and publishing invented content into a
        // folder somebody is still reading is the one outcome worth crashing over.
        project: async () => { throw new Error("publication-teardown-projection"); },
        persist: async (next) => { await workspaceState.savePublication({ ...record, manifest: next }); },
      });
      manifest = result.manifest;
      retracted = result.applied.length;
      const { error } = result;
      if (error) {
        // Stop with the record intact. The manifest now describes what actually
        // stayed published, so a second attempt retracts exactly the remainder.
        await workspaceState.savePublication({ ...record, manifest, lastError: error });
        return { retracted, error };
      }
    }

    await workspaceState.deletePublication(publicationId);
    // Last, because it wipes the runtime this function was holding.
    await clearPublicationRuntimes(vaultPath, [publicationId]);
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
    return { retracted, error: null };
  };

  /** Every workspace object with the tags and properties a dynamic slice rule can ask about. */
  const workspaceSliceObjects = async () => {
    const { workspaceState } = workspaceControlPlane();
    return (await workspaceModule()).loadWorkspaceSliceObjects(await workspaceState.listObjects(), state.dbAdapter);
  };

  const previewSlice = async (definition: { kind: "folder"; folder: string } | { kind: "selection"; objectIds: string[] } | { kind: "dynamic"; definition: WorkspaceDynamicSliceDefinition }): Promise<Array<{ objectId: string; path: string }>> => {
    const previewObjects = await workspaceSliceObjects();
    const preview = (await workspaceModule()).previewWorkspaceSlice({ sliceId: (await workspaceModule()).createWorkspaceObjectId(), name: "Preview", kind: definition.kind, definition: (await workspaceModule()).createWorkspaceSliceDefinition(definition), materializedObjectIds: definition.kind === "selection" ? [...definition.objectIds].sort() : [] }, previewObjects);
    const matched = new Set(preview.matchedObjectIds);
    return previewObjects.filter((object) => matched.has(object.objectId)).map(({ objectId, path }) => ({ objectId, path }));
  };

  /**
   * What a publication would actually let out of the vault (Stufe B, S7, finding F).
   *
   * The projection core has been able to answer this since S3; nothing called it,
   * so the wizard's last step described a publication in terms of a count and a
   * mode name while staying silent about the one thing the publisher is deciding:
   * which properties, links and embeds leave the vault, and which are removed.
   *
   * Deliberately built from the same pieces the refresh uses, because a preview
   * that computes differently from the run it previews is worse than no preview:
   * the same three filters (`publishableObjects`), and the same default property
   * policy a slice is created with. `mode: "exact"` runs no projection at all and
   * comes back marked unchanged - that IS the honest preview for it.
   *
   * Reads every covered note. That is the cost of an answer about content rather
   * than about ids, so it runs once, on an explicit step, with the reads
   * overlapped and bounded; the pending-count path above stays revision-id-only
   * for exactly this reason.
   */
  const previewSlicePublication = async (input: { objectIds: string[]; mode: PublishedSliceMode }): Promise<PublishedProjectionPreview> => {
    const { workspaceState } = workspaceControlPlane();
    const vaultAdapter = state.vaultAdapter;
    if (!vaultAdapter) throw new Error("workspace-no-connection");
    const records = (await workspaceModule()).publishableObjects(input.objectIds, await workspaceState.listObjects());
    const limiter = createLimiter(8);
    const objects = await Promise.all(
      records.map((record) => limiter.run(async () => ({ path: record.path, markdown: await vaultAdapter.readTextFile(record.path) }))),
    );
    return (await workspaceModule()).previewPublishedProjection({ mode: input.mode, objects, ...(await workspaceModule()).defaultPublishedPropertyPolicy() });
  };

  /**
   * Brings the slice counters back in line with the vault before anyone reads them.
   * `materializeWorkspaceSlices` had no caller since it was written, so a folder slice kept
   * showing the object count it had on the day it was created (finding 2026-08-25).
   * Publishes only when a list actually changed.
   */
  const refreshWorkspaceSliceCounts = async (): Promise<void> => {
    const { runtime } = workspaceControlPlane();
    if (runtime.policy.payload.slices.length === 0) return;
    const refreshed = (await workspaceModule()).refreshWorkspaceSliceMaterialization({ runtime, objects: await workspaceSliceObjects() });
    if (!refreshed) return;
    await commitGovernance({ policy: refreshed.policy, grants: [], groupKeys: runtime.groupKeys });
  };

  const restoreWorkspaceRecovery = async (input: { bytes: Uint8Array; recoveryCode: string; deviceDisplayName: string; fallbackPassphrase?: string; revokeOtherDevices?: boolean }): Promise<void> => {
    if (!state.vaultPath || !state.dbAdapter || !state.belowChainAdapter || !syncTargetRef.current || !syncProviderRef.current) throw new Error("workspace-no-connection");
    const vaultPath = state.vaultPath;
    // The workspace's module loads before the step takes the sync (performance plan L5).
    const workspace = await workspaceModule();
    await withSyncStopped(stepPorts(vaultPath), async (on) => {
      // Every handle from the runtime on screen now (`workspaceSteps.ts`).
      if (!on.db || !on.belowChain || !on.target || !on.provider) throw new Error("workspace-no-connection");
      const store = workspace.createProviderWorkspaceObjectStore(workspaceProviderName(on.provider), on.target);
      const restored = await workspace.restoreWorkspaceFromRecoveryPackage({ bytes: input.bytes, recoveryCode: input.recoveryCode, deviceDisplayName: input.deviceDisplayName, platform: "desktop", revokeOtherDevices: input.revokeOtherDevices, store });
      await workspace.publishWorkspaceGovernanceUpdate(store, restored);
      await persistWorkspaceRuntime({ vaultPath, runtime: restored.runtime, fingerprint: workspace.workspaceDocumentHash(restored.runtime.genesis), recoveryConfirmedAt: new Date().toISOString(), fallbackPassphrase: input.fallbackPassphrase });
      // The state store of the step's own runtime (`on`), never the one a load opened meanwhile.
      const workspaceState = on.workspaceState ?? new workspace.SqlWorkspaceStateStore(on.db);
      await workspace.initializePersonalWorkspaceMigration({ store, state: workspaceState, vault: on.belowChain, runtime: restored.runtime, recoveryConfirmedAt: new Date().toISOString() });
      await reopenAfterStep(vaultPath);
    });
  };

  const rotateWorkspaceRecovery = async (input: { bytes: Uint8Array; recoveryCode: string }): Promise<{ bytes: Uint8Array; recoveryCode: string; activation: RotatedWorkspaceRecovery["anchor"] }> => {
    const { runtime, store } = workspaceControlPlane();
    if (!(await workspaceModule()).evaluateWorkspaceAccess(runtime.policy.payload, { memberId: runtime.memberId, deviceId: runtime.device.publicIdentity.deviceId, capability: "recovery.manage" }).allowed) throw new Error("workspace-recovery-manage-not-permitted");
    const rotated = await (await workspaceModule()).rotateWorkspaceRecoveryPackage({ ...input, runtime, store });
    return { bytes: rotated.bytes, recoveryCode: rotated.recoveryCode, activation: rotated.anchor };
  };

  const activateWorkspaceRecovery = async (activation: RotatedWorkspaceRecovery["anchor"]): Promise<void> => {
    const { runtime, store } = workspaceControlPlane();
    await (await workspaceModule()).publishWorkspaceRecoveryRotation({ runtime, store, anchor: activation });
    state.syncWorker?.triggerImmediate();
  };

  const prepareWorkspaceOwnerTransfer = async (input: { targetMemberId: string; bytes: Uint8Array; recoveryCode: string }) => {
    const { runtime, store } = workspaceControlPlane();
    const transfer = await (await workspaceModule()).transferWorkspaceOwnership({ runtime, targetMemberId: input.targetMemberId });
    const rotated = await (await workspaceModule()).rotateWorkspaceRecoveryPackage({ bytes: input.bytes, recoveryCode: input.recoveryCode, runtime, store, replacement: { ownerMemberId: transfer.ownerMemberId, ownerGroup: transfer.ownerGroup, policy: transfer.policy, grants: [...runtime.grants, ...transfer.grants] } });
    return { bytes: rotated.bytes, recoveryCode: rotated.recoveryCode, activation: { anchor: rotated.anchor, update: transfer, ownerMemberId: transfer.ownerMemberId } };
  };

  const activateWorkspaceOwnerTransfer = async (activation: { anchor: RotatedWorkspaceRecovery["anchor"]; update: WorkspaceGovernanceUpdate; ownerMemberId: string }): Promise<void> => {
    const { runtime, store, vaultPath } = workspaceControlPlane();
    await (await workspaceModule()).publishWorkspaceRecoveryRotation({ runtime, store, anchor: activation.anchor });
    await (await workspaceModule()).publishWorkspaceGovernanceUpdate(store, activation.update);
    (await workspaceModule()).applyWorkspaceGovernanceUpdate(runtime, activation.update);
    runtime.ownerMemberId = activation.ownerMemberId;
    await updateWorkspaceRuntime(vaultPath, runtime);
    state.syncWorker?.triggerImmediate();
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
  };

  // The service owns retry/ignore/repaired (finding 2026-09-03) - this used
  // to reimplement them and fire a trigger nobody waited for. Only the
  // encrypted worker promises a cycle; a plain sync worker has nothing to
  // re-check and gets the bare trigger.
  const quarantineService = () => {
    const { workspaceState } = workspaceControlPlane();
    const worker = state.syncWorker;
    const runNow = worker && "runNow" in worker ? (worker as { runNow?: () => Promise<void> }).runNow : undefined;
    return new (workspaceModuleNow().WorkspaceQuarantineService)(workspaceState, {
      trigger: () => worker?.triggerImmediate(),
      runNow: typeof runNow === "function" ? () => runNow.call(worker) : undefined,
    });
  };

  const updateWorkspaceQuarantine = async (quarantineIds: string | readonly string[], action: "retry" | "ignore" | "repaired"): Promise<QuarantineRetryOutcome | null> => {
    const service = quarantineService();
    let outcome: QuarantineRetryOutcome | null = null;
    if (action === "retry") outcome = await service.retry(quarantineIds);
    else if (action === "ignore") await service.ignore(quarantineIds);
    else await service.markRepaired(quarantineIds);
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
    return outcome;
  };

  const discardLocalFork = async (forkId: string): Promise<void> => {
    const { workspaceState } = workspaceControlPlane();
    await workspaceState.deleteLocalFork(forkId);
    window.dispatchEvent(new CustomEvent("plainva-workspace-governance-changed"));
  };

  const exportWorkspaceQuarantine = async (quarantineId: string): Promise<Uint8Array | null> => quarantineService().exportCiphertext(quarantineId);

  const exportWorkspaceQuarantineDiagnostics = async (quarantineIds?: readonly string[]): Promise<string> => {
    const { runtime } = workspaceControlPlane();
    return quarantineService().exportDiagnostics(quarantineIds, { workspaceId: runtime.workspaceId, deviceId: runtime.device.publicIdentity.deviceId });
  };

  /**
   * ONE store per vault (Nachschaerfung, N0): the sealed path inside an
   * encrypted workspace, the sideband bundle everywhere else. This is the only
   * place `workspaceSecurityStatus` decides anything about comments - and
   * there is no fall-back from the sealed store to the open one: a locked
   * workspace throws, it does not quietly write a plaintext bundle beside the
   * signed objects.
   *
   * The open store reads through the BACKUP adapter, exactly what the sync
   * worker hands the sideband step: until 2026-10-20 the conflict-aware app
   * adapter would have minted sync_state rows and `.CONFLICT` copies of the
   * comment bundle (since then it leaves the app's own files alone).
   * `BackupVaultAdapter` skips `.plainva` for snapshots anyway, so nothing
   * here lands in the version history either.
   */
  // Through a ref, not captured: the store lives as long as the vault, the
  // worker is replaced when sync starts or stops.
  const syncWorkerRef = useRef(state.syncWorker);
  syncWorkerRef.current = state.syncWorker;
  const commentStoreMemo = useMemo((): CommentStore | null => {
    const vaultPath = state.vaultPath;
    if (!vaultPath || !state.belowChainAdapter) return null;
    return createDesktopCommentStore({
      vaultPath, raw: state.belowChainAdapter, workspaceId: state.workspaceSecurityStatus?.workspaceId,
      authorName: async () => (await getSettingsStore()).get<string>(verifierNameKey(vaultPath)),
      plane: () => {
        if (workspacePlaneVaultRef.current !== vaultPath) throw new Error("workspace-comment-runtime-changed");
        const runtime = workspaceRuntimeRef.current, workspaceState = workspaceStateRef.current;
        if (!runtime || !workspaceState) throw new CommentStoreLockedError();
        return { runtime, workspaceState };
      },
      worker: () => syncWorkerRef.current as (VaultSyncWorker & { publishQueuedComments?: () => Promise<void> }) | null,
      changed: (path) => window.dispatchEvent(new CustomEvent("plainva-workspace-comments-changed", { detail: { path } })),
    });
    // The store is chosen by these three and nothing else; the control plane
    // reads its runtime through refs at call time.
  }, [state.vaultPath, state.belowChainAdapter, state.workspaceSecurityStatus]);
  const commentStore = (): CommentStore | null => commentStoreMemo;

  const getCommentStoreState = async (): Promise<CommentStoreState | null> => commentStore()?.state() ?? null;

  /**
   * A renamed or moved note keeps its remarks (N1). Every rename path of the
   * shell - the tree's inline rename, the editor menu, drag and drop, "Move
   * to..." - reports itself through `plainva-file-ops` AFTER it succeeded, so
   * this is the one place that turns those reports into move markers. A client
   * window has no store of its own and hands the moves to the owner; a failure
   * leaves the rename standing and says so.
   */
  const recordCommentMoves = async (moves: CommentPathMove[]): Promise<void> => {
    if (moves.length === 0) return;
    const at = new Date().toISOString();
    moves = moves.map(move => ({ ...move, at: move.at ?? at }));
    if (isClient) {
      const bus = await getWindowBus();
      await bus.request("comment-move", { moves });
      return;
    }
    await commentStore()?.recordMoves(moves);
  };
  const recordCommentMovesRef = useRef(recordCommentMoves);
  recordCommentMovesRef.current = recordCommentMoves;
  useEffect(() => {
    const vaultPath = state.vaultPath;
    if (!vaultPath) return;
    const onOps = (event: Event) => {
      const ops = ((event as CustomEvent<{ ops?: FileOp[] }>).detail?.ops ?? []);
      const moves: CommentPathMove[] = [];
      for (const op of ops) if (op.type === "move") moves.push({ from: op.from, to: op.to, folder: op.isFolder === true });
      if (moves.length === 0) return;
      // The draft journal follows the same reports (issue 113, V3): an entry
      // left under the old path would never be offered again. A client
      // window hands the moves to the owner inside relocateDrafts. A move the
      // vault's chain told took its entries along already (`noteChainRelocated`,
      // first review F4): moved twice, a late copy could overtake a move back.
      const untold = moves.filter((move) => !takeChainRelocated(vaultPath, move.from, move.to));
      if (untold.length) void relocateDrafts(vaultPath, untold);
      void recordCommentMovesRef.current(moves).catch((error) => {
        console.error("[VaultContext] comment moves not recorded", error);
        toast.warning(i18n.t("comments.commentMoveFailed"));
      });
    };
    window.addEventListener("plainva-file-ops", onOps);
    return () => window.removeEventListener("plainva-file-ops", onOps);
  }, [state.vaultPath]);
  // A comment file that could not be read is said once, with the reason and
  // a diagnosis to export (N3). Owner only: a client has no store.
  useEffect(() => {
    if (!state.vaultPath || isClient) return;
    return installCommentFaultReporter(state.vaultPath);
  }, [state.vaultPath, isClient]);

  // A vault without a workspace still gets the comment surface - the same
  // threads, anchors and suggestions, only stored in the sideband bundle
  // instead of signed objects. Null switches the whole column off, and only a
  // vault that is not open yet answers that.
  const getWorkspaceCapabilities = async (path: string): Promise<WorkspaceCapability[] | null> => commentStore()?.capabilities(path) ?? null;

  const listWorkspaceComments = async (path: string): Promise<WorkspaceCommentRecord[]> => (await commentStore()?.list(path)) ?? [];

  /**
   * Collects what the recipients of this note's publications wrote back (D7).
   *
   * Which publications carry this note is answered from the manifests already
   * in the local record - no key material, no network - so a note that was
   * never published costs one lookup and stops. Only a publication that really
   * carries it gets unlocked, because unlocking is the expensive half.
   *
   * A publication whose key is gone from this device, or that is locked with
   * the vault, is skipped rather than raised: the column beside the note is not
   * the place to learn that a key is missing - the security surface says that
   * plainly, and failing here would take the note's own comments down with it.
   */
  const listPublicationComments = async (path: string): Promise<PublicationCommentEntry[]> => {
    // A publication only exists inside an encrypted workspace, so a plain vault
    // has nothing to collect - not an error, just an empty answer.
    if (!state.workspaceSecurityStatus) return [];
    const { workspaceState } = workspaceControlPlane();
    const object = await workspaceState.getObjectByPath(path);
    if (!object) return [];
    const collected: PublicationCommentEntry[] = [];
    for (const record of await workspaceState.listPublications()) {
      if (!record.manifest.objects.some((entry) => entry.sourceObjectId === object.objectId)) continue;
      try {
        const { publicationRuntime, publicationStore } = await publicationControlPlane(record.publicationId);
        const found = await (await workspaceModule()).collectPublicationComments({
          publicationId: record.publicationId,
          runtime: publicationRuntime,
          store: publicationStore,
          manifest: record.manifest,
          mode: record.config.mode,
          sourceObjectIds: [object.objectId],
        });
        collected.push(...found.map((entry) => ({ ...entry, path, publicationName: record.config.name })));
      } catch {
        continue;
      }
    }
    return (await workspaceModule()).projectPublicationFeedbackForOwner(collected, await workspaceState.listRawComments());
  };

  /** Every note that carries comments, for the vault-wide overview (D9). */
  const listAllWorkspaceComments = async (): Promise<Map<string, WorkspaceCommentRecord[]>> => (await commentStore()?.listAll()) ?? new Map();

  /**
   * Every remark guests wrote back, across the whole vault (Stufe F, F4).
   *
   * The per-note variant above answers "what came back for THIS note" and pays
   * one unlock per publication carrying it. A notification cycle asks the same
   * question of every note at once, so it must not multiply that: this walks
   * the publications ONCE, unlocking each at most a single time, and hands back
   * every remark keyed by the source note's path.
   *
   * A publication whose key is gone from this device, or that is locked with
   * the vault, is skipped rather than raised - the same rule the column
   * follows. A missing key is something the security surface says plainly; a
   * notification cycle is not the place to learn it.
   */
  const listAllPublicationComments = async (): Promise<Map<string, PublicationCommentEntry[]>> => {
    const byPath = new Map<string, PublicationCommentEntry[]>();
    if (!state.workspaceSecurityStatus) return byPath;
    const { workspaceState } = workspaceControlPlane();
    const localDecisions = await workspaceState.listRawComments();
    const pathOf = new Map<string, string>();
    for (const object of await workspaceState.listObjects()) pathOf.set(object.objectId, object.path);
    for (const record of await workspaceState.listPublications()) {
      const sourceObjectIds = record.manifest.objects
        .map((entry) => entry.sourceObjectId)
        .filter((objectId) => pathOf.has(objectId));
      if (sourceObjectIds.length === 0) continue;
      try {
        const { publicationRuntime, publicationStore } = await publicationControlPlane(record.publicationId);
        const found = await (await workspaceModule()).collectPublicationComments({
          publicationId: record.publicationId,
          runtime: publicationRuntime,
          store: publicationStore,
          manifest: record.manifest,
          mode: record.config.mode,
          sourceObjectIds,
        });
        for (const entry of (await workspaceModule()).projectPublicationFeedbackForOwner(found, localDecisions)) {
          // `path` is the publisher's own path, filled by core - no second
          // lookup, and no chance of disagreeing with the column's grouping.
          const path = pathOf.get(entry.comment.targetObjectId)!;
          const list = byPath.get(path);
          const withName = { ...entry, path, publicationName: record.config.name };
          if (list) list.push(withName);
          else byPath.set(path, [withName]);
        }
      } catch {
        continue;
      }
    }
    return byPath;
  };

  /**
   * Notes this member wrote (Stufe F, F4).
   *
   * Feeds the "remarks on my notes" half of level 2 and the "a suggestion is
   * waiting on me" case. An EMPTY `authorMemberId` is not a match: rows written
   * before that column existed carry one, and treating them as mine would
   * notify somebody about every old note in the vault. A plain vault has no
   * members at all and answers with nothing rather than guessing.
   */
  const listOwnedPaths = async (): Promise<Set<string>> => {
    const owned = new Set<string>();
    if (!state.workspaceSecurityStatus) return owned;
    const { runtime, workspaceState } = workspaceControlPlane();
    for (const object of await workspaceState.listObjects()) {
      if (object.authorMemberId && object.authorMemberId === runtime.memberId) owned.add(object.path);
    }
    return owned;
  };

  /**
   * Who can be named: the policy's members in a workspace, and elsewhere what
   * each device (or named author) calls itself - never a claim about who
   * somebody is. Every consumer reads names only, so one shape serves both.
   */
  const listWorkspaceMembers = async (): Promise<WorkspacePolicyMember[]> => {
    const names = (await commentStore()?.authors()) ?? new Map<string, string>();
    return [...names].map(([memberId, displayName]) => ({ memberId, displayName, state: "active" as const }));
  };

  // Two honest answers to one question, and each store owns its own: the
  // workspace signs with the member id, the plain vault writes the device id.
  const getCommentSelfId = async (): Promise<string | null> => (await commentStore()?.selfId()) ?? null;

  /**
   * The name a remark is signed with, asked for ONCE where it is first needed
   * (finding 2026-09-09: every own remark read "Unknown member" because the
   * field was empty). Only in a vault without a workspace - a workspace signs
   * with the member -, only for a remark or a proposal of the person's own
   * (never for a resolve or retract marker, never for what a named author
   * writes through this device - `commentSignedByPerson` in the core is the
   * one rule), and only until the person answered or declined: a
   * declined question is not asked again this session, and the device then
   * signs with its own label. The answer lands in the one field the app has,
   * "Your name (remarks and reviews)" - the same field "mark as reviewed"
   * fills the same way.
   */
  const commentNameAskedRef = useRef(new Set<string>());
  const ensureCommentAuthorName = async (store: CommentStore, vaultPath: string): Promise<void> => {
    if (commentNameAskedRef.current.has(vaultPath)) return;
    if ((await store.state()).mode === "workspace") return;
    const settings = await getSettingsStore();
    if ((await settings.get<string>(verifierNameKey(vaultPath)))?.trim()) return;
    commentNameAskedRef.current.add(vaultPath);
    const answer = await appPrompt({
      title: i18n.t("comments.authorNamePromptTitle"),
      message: i18n.t("comments.authorNamePromptBody"),
      placeholder: i18n.t("comments.authorNamePlaceholder"),
    });
    if (!answer?.trim()) return;
    await settings.set(verifierNameKey(vaultPath), answer.trim());
    await settings.save();
  };

  const ensureOperationAuthor = useStableHandler(async (store: CommentStore, vaultPath: string, input: CommentOperationInput) => {
    // Only for what the person signs: a proposal of the assistant or of an external agent carries its own name (finding 2026-10-07).
    if (input.markers.some(commentSignedByPerson)) await ensureCommentAuthorName(store, vaultPath);
  });
  const refreshOperationIndex = useStableHandler((path: string) => triggerFileTreeUpdate([path]));
  const commentOperations = useMemo((): CommentOperationService | null => {
    const vaultPath = state.vaultPath, adapter = state.vaultAdapter, indexer = state.indexer, backup = state.belowChainAdapter;
    if (!vaultPath) return null;
    if (isClient) return clientCommentOperations(vaultPath);
    if (!adapter || !commentStoreMemo) return null;
    const store = commentStoreMemo;
    return desktopCommentOperations({ vaultPath, adapter, store, backup,
      assertCurrent: () => {
        const current = commentLifetimeRef.current;
        if (current.vaultPath !== vaultPath || current.adapter !== adapter) throw new Error("The comment vault changed");
      },
      ensureAuthorName: (input) => ensureOperationAuthor(store, vaultPath, input),
      noteWritten: async (path) => {
        if (indexer && await indexer.indexFile(await adapter.getFileInfo(path))) refreshOperationIndex(path);
      },
    });
  }, [state.vaultPath, state.vaultAdapter, state.indexer, state.belowChainAdapter, isClient, commentStoreMemo, ensureOperationAuthor, refreshOperationIndex]);
  const clientCommentApi = useMemo(() => clientComments(state.vaultPath), [state.vaultPath]);

  const postWorkspaceCommentInput = async (input: CommentPostInput): Promise<void> => {
    const captured = structuredClone(input);
    const store = commentStore();
    if (!store) throw new Error("comments-unavailable");
    if (state.vaultPath && commentSignedByPerson(captured)) await ensureCommentAuthorName(store, state.vaultPath);
    await store.post(captured);
  };

  const postWorkspaceCommentRecord = async (path: string, body: string, parentCommentId: string | null = null, resolvedCommentId: string | null = null, anchor: WorkspaceCommentAnchor | null = null, suggestion: { replacement: string } | null = null, suggestionOutcome: "applied" | "declined" | null = null, retractsCommentId: string | null = null, batch: { batchId: string; index: number; note: string | null } | null = null): Promise<void> => {
    await postWorkspaceCommentInput({ path, body, parentCommentId, resolvedCommentId, anchor, suggestion, suggestionOutcome, retractsCommentId, batch });
  };

  const retryWorkspaceComment = async (outboxId: string): Promise<void> => commentStore()?.retry(outboxId);

  const discardWorkspaceComment = async (outboxId: string): Promise<void> => commentStore()?.discard(outboxId);

  const postWorkspaceComment = (path: string, body: string, parentCommentId: string | null = null, anchor: WorkspaceCommentAnchor | null = null, suggestion: { replacement: string } | null = null, batch: { batchId: string; index: number; note: string | null } | null = null) => postWorkspaceCommentRecord(path, body, parentCommentId, null, anchor, suggestion, null, null, batch);
  // A resolve marker is a fact, not a message: it carries no body. The literal
  // English "Resolved" that used to travel here appeared verbatim in all ten
  // languages, on every device, for good — a marker has no text to translate.
  // Accepting and declining close the thread the same way a plain resolve does;
  // the outcome rides ALONG on the marker instead of re-signing the proposal.
  const resolveWorkspaceComment = (path: string, commentId: string, suggestionOutcome: "applied" | "declined" | null = null) => postWorkspaceCommentRecord(path, "", null, commentId, null, null, suggestionOutcome);
  // Deleting is an appended fact too (K7): the remark stays in the sealed
  // ledger, every device stops showing it. Who may say it is decided by the
  // worker on the receiving side and by the column on this one.
  const retractWorkspaceComment = (path: string, commentId: string) => postWorkspaceCommentRecord(path, "", null, null, null, null, null, commentId);

  const listWorkspaceRevisions = async (path: string): Promise<WorkspaceRevisionRecord[] | null> => {
    if (!state.workspaceSecurityStatus) return null;
    const { workspaceState } = workspaceControlPlane();
    const object = await workspaceState.getObjectByPath(path);
    return object ? workspaceState.listRevisionsForObject(object.objectId) : [];
  };

  const readWorkspaceRevision = async (revisionId: string): Promise<Uint8Array> => {
    const { runtime, workspaceState, store } = workspaceControlPlane();
    return new (await workspaceModule()).WorkspaceRevisionHistoryService(store, workspaceState, runtime.groupKeys).read(revisionId);
  };

  const resetConnectionEncryption = async (): Promise<void> => {
    // Un-brick a content-E2E connection whose remote manifest is gone/invalid:
    // drop the local `knownEncrypted` pin (fail-closed -> trust-on-first-use)
    // and kick a resync. The remote A3 magic-byte guard still blocks a plaintext
    // push into a remote that actually carries sealed content.
    if (!state.vaultPath) return;
    const connectionId = await getActiveConnectionId(state.vaultPath);
    if (!connectionId) return;
    await saveConnectionState({ connectionId, knownEncrypted: false });
    state.syncWorker?.triggerImmediate();
  };

  /**
   * Everything a workspace owns, taken down in the one order that works.
   *
   * The two callers below differed only in how they reopened the vault, and
   * kept five identical steps side by side — which is how the publication
   * slots came to be missing from both at once (finding 2026-08-30). One
   * function now, so a step can no longer be added to one and forgotten in the
   * other.
   *
   * The ordering is the load-bearing part: a publication's credential slot is
   * named after an id that exists ONLY in `workspace_publication`, and
   * `clearWorkspaceState()` drops that table. Read first, clear afterwards —
   * a keychain cannot be enumerated to find a slot whose id is gone.
   */
  const tearDownWorkspace = async (path: string, workspaceState: SqlWorkspaceStateStore | null): Promise<void> => {
    // The worker is stopped first, by the step (`leaveWorkspace`), so no cycle races the teardown. The state store is
    // the step's runtime's (`on`); one called off meanwhile — the vault was closed — ends the teardown here, said by
    // the step (`stepInterrupted`), before anything of the keychain goes.
    const publicationIds = await workspaceState
      ?.listPublications()
      .then((records) => records.map((record) => record.publicationId))
      .catch((error: unknown) => { rethrowCalledOff(error); return [] as string[]; });
    await workspaceState?.clearWorkspaceState().catch((error: unknown) => { rethrowCalledOff(error); reportBackground("workspace:teardown", error); });
    lockWorkspaceRuntime(path);
    await clearPublicationRuntimes(path, publicationIds ?? []);
    await clearWorkspaceRuntime(path);
  };

  const decommissionWorkspace = async (): Promise<void> => {
    const path = state.vaultPath;
    if (!path) return;
    // Drop the local workspace state (SQL) + runtime/status (keychain +
    // settings); reopening re-derives the vault WITHOUT the workspace (plain
    // sync or local). The remote `.pvws/` objects stay (immutable store); the
    // user deletes the cloud folder afterwards — the handbook documents the order.
    // What the folder is afterwards (R8): the remote is not touched, so the
    // workspace lives on for every other device. Read before the teardown.
    const departure = workspaceDeparture(workspaceRuntimeRef.current);
    await leaveWorkspace(stepPorts(path), {
      tearDown: (on) => tearDownWorkspace(path, on.workspaceState),
      // Through the lowest link of the runtime on screen now — after "renewed" the old one refuses every write.
      markDeparted: (belowChain) => markEncryptedRemoteDeparted(encryptedRemoteFilePorts(belowChain), departure),
      reopen: () => reopenAfterStep(path),
    });
  };

  const liftWorkspaceEncryption = async (): Promise<void> => {
    const path = state.vaultPath;
    if (!path) return;
    // Same teardown as decommission, but reopen with isNewConnection=true so the
    // plaintext worker enqueues EVERY local file (enqueueAllLocalFiles, gated on
    // the now-null workspaceStateStore) and uploads it to the same cloud folder
    // as plain text — not just local-only files. The `.pvws/` objects are
    // immutable and stay; the user deletes the cloud folder afterwards. This is
    // additive: local files are untouched and no upload deletes anything.
    // Lifting puts every note into the folder as plain text: only where this
    // device is the workspace's only one, never next to other devices' encrypted
    // notes (R8). Asked before anything is torn down.
    const departure = workspaceDeparture(workspaceRuntimeRef.current);
    if (departure.sole !== true) throw new Error(i18n.t("workspaceSecurity.liftNotSole"));
    await leaveWorkspace(stepPorts(path), {
      tearDown: (on) => tearDownWorkspace(path, on.workspaceState),
      // Through the lowest link of the runtime on screen now — after "renewed" the old one refuses every write.
      markDeparted: (belowChain) => markEncryptedRemoteDeparted(encryptedRemoteFilePorts(belowChain), departure),
      reopen: () => reopenAfterStep(path, true),
    });
  };

  /**
   * Client mode: the vault lifecycle stays with the central window. These
   * throw instead of quietly doing nothing — an auxiliary window that silently
   * ignored "switch vault" would leave the user staring at the old one.
   */
  // What the owner serves auxiliary windows with (V7): the very functions the
  // owner's own editor calls, so both windows take one path per remark.
  useEffect(() => {
    commentOpsRef.current = {
      vaultPath: state.vaultPath,
      operations: commentOperations,
      capabilities: getWorkspaceCapabilities,
      list: listWorkspaceComments,
      listPublication: listPublicationComments,
      members: listWorkspaceMembers,
      selfId: getCommentSelfId,
      post: postWorkspaceCommentInput,
      resolve: ({ path, commentId, suggestionOutcome }) => resolveWorkspaceComment(path, commentId, suggestionOutcome),
      retract: ({ path, commentId }) => retractWorkspaceComment(path, commentId),
      retry: retryWorkspaceComment,
      discard: discardWorkspaceComment,
      status: async () => state.workspaceSecurityStatus,
      state: getCommentStoreState,
      move: ({ moves }) => recordCommentMoves(moves),
    };
    workspaceHistoryRef.current = { list: listWorkspaceRevisions, read: readWorkspaceRevision };
  });

  const clientLifecycle: VaultLifecycleApi = useMemo(
    () => ({
      selectVault: async () => {
        throw new Error(ownerOnly("selectVault"));
      },
      openVault: async () => {
        throw new Error(ownerOnly("openVault"));
      },
      closeVault: () => {
        throw new Error(ownerOnly("closeVault"));
      },
      // These two are not owner-only in the sense the others are: the ACTION is
      // legitimate from any window, only the writing is not (C1). So the client
      // asks instead of refusing — the button in its tree header would
      // otherwise be a button that throws.
      refreshVault: async () => {
        const bus = await getWindowBus();
        await bus.request("reindex", { scope: "refresh" });
        // The owner reports what it found; this window learns of the result
        // through `index-changed`, so there is nothing local to hand back.
        return { local: { added: 0, changed: 0, removed: 0, skipped: [], durationMs: 0, walked: 0, foldersChanged: false }, cloud: "none" };
      },
      rebuildIndex: async () => {
        const bus = await getWindowBus();
        await bus.request("reindex", { scope: "rebuild" });
      },
      removeRecentVault: async () => {
        throw new Error(ownerOnly("removeRecentVault"));
      },
      setAutoOpenLastVault: async () => {
        throw new Error(ownerOnly("setAutoOpenLastVault"));
      },
    }),
    [],
  );

  // One value identity per state change: renders of the provider itself (e.g.
  // parent re-renders) must not fan out to every useVault consumer (P3).
  const value = useMemo(
    () => ({ ...state, recentVaults, autoOpenLastVault, selectVault, openVault, refreshVault, refreshFolder, rebuildIndex, triggerFileTreeUpdate, closeVault, removeRecentVault, setAutoOpenLastVault, reloadVault, rebuildIndexDatabase, rebuildDamagedIndexDatabase, indexRebuildWorkspace, preparePersonalWorkspace: prepareWorkspace, activatePersonalWorkspace: activateWorkspace, unlockPersonalWorkspace: unlockWorkspace, lockPersonalWorkspace: lockWorkspace, removeRemotePlaintext: cleanupRemotePlaintext, resumePersonalWorkspaceSetup: resumeWorkspaceSetup, changeWorkspacePassphrase, getWorkspaceKeyStorage: workspaceKeyStorage, resetConnectionEncryption, decommissionWorkspace, liftWorkspaceEncryption, getWorkspaceDiagnostics, getWorkspaceGovernance, inspectWorkspacePairingRequest, approveWorkspaceDevice, detectJoinableWorkspace, beginWorkspaceJoin, pollWorkspaceJoin, getPendingWorkspaceJoin, cancelPendingWorkspaceJoin, revokeWorkspaceDevice: removeWorkspaceDevice, revokeWorkspaceMember: removeWorkspaceMember, inviteWorkspaceMember: addWorkspaceMember, createWorkspaceGroup: addWorkspaceGroup, createWorkspaceSlice: addWorkspaceSlice, previewWorkspaceSlice: previewSlice, listWorkspaceSliceObjects: workspaceSliceObjects, createSlicePublication: addSlicePublication, listSlicePublications: slicePublications, listPublicationPendingCounts: publicationPendingCounts, previewSlicePublication, invitePublicationRecipient: addPublicationRecipient, listPublicationRecipients: publicationRecipientList, revokePublicationRecipient: revokePublicationRecipientById, removeSlicePublication: removePublication, restoreWorkspaceRecovery, rotateWorkspaceRecovery, activateWorkspaceRecovery, prepareWorkspaceOwnerTransfer, activateWorkspaceOwnerTransfer, updateWorkspaceQuarantine, discardLocalFork, exportWorkspaceQuarantine, exportWorkspaceQuarantineDiagnostics, getWorkspaceCapabilities, listWorkspaceComments, listPublicationComments, listAllWorkspaceComments, listAllPublicationComments, listOwnedPaths, listWorkspaceMembers, getCommentSelfId, commentOperations, postWorkspaceCommentInput, postWorkspaceComment, resolveWorkspaceComment, retractWorkspaceComment, retryWorkspaceComment, discardWorkspaceComment, getCommentStoreState, listWorkspaceRevisions, readWorkspaceRevision, ...(isClient ? { ...clientLifecycle, ...clientCommentApi, ...CLIENT_WORKSPACE_HISTORY } : null) }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state, isClient, clientLifecycle, clientCommentApi, commentOperations, recentVaults, autoOpenLastVault, selectVault, openVault, closeVault, removeRecentVault, setAutoOpenLastVault]
  );

  return (
    <VaultContext.Provider value={value}>
      {/* `[[` and `#` in the capture fields read this vault's index (W5). */}
      <InlineSuggestProvider source={state.queryService}>{children}</InlineSuggestProvider>
    </VaultContext.Provider>
  );
};

export const useVault = () => {
  const context = useContext(VaultContext);
  if (context === undefined) {
    throw new Error("useVault must be used within a VaultProvider");
  }
  return context;
};
