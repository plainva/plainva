import React, { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Users } from "lucide-react";
import {
  Button,
  EmptyState,
  InfoTip,
  SettingCard,
  SettingCardBlock,
  SettingCardNote,
  SettingRow,
  SettingsPageHead,
  Switch,
  travelsWithVault,
  ICON,
  familyOfSyncProvider,
  hasCloudService,
  toast,
  type CloudServiceId,
  Banner,
  deviceStateKey,
  diagnosticsState,
  emptyDiagnostics,
  SETTINGS_SYNC_FAILURES_BEFORE_ERROR,
  settingsSyncFailureIsWaiting,
  travellingAreas,
  type CloudAccountRecord,
  type SyncDiagnostics,
  NameCollisionsNotice,
  UnverifiedFilesNotice,
  resolveNameCollisionCases,
  formatDateTime,
  formatTime,
  shownCloudFolder,
} from "@plainva/ui";
import { groupNameCollisions, type JournalCheckResult } from "@plainva/core";
import { renameToName } from "../../services/fileActions";
import { AreaHead } from "./AppPages";
import { useVault } from "../../contexts/VaultContext";
import { syncStatusStore, useSyncStatus } from "../../services/syncStatusStore";
import { getSettingsStore } from "../../services/settingsStore";
import {
  settingsSyncEnabledKey,
  isSettingsSyncEnabled,
  secretsSyncEnabledKey,
  loadSyncDiagnostics,
  requestLegacySecretsCleanup,
  secretsSyncStance,
  SYNC_DIAGNOSTICS_EVENT,
} from "../../services/settingsProfile";
import { appConfirm } from "../../services/appDialogs";
import {
  hasLocalKeyfile,
  loadCachedMasterKey,
  lockVault,
  isPassphraseEveryStart,
  setPassphraseEveryStart,
} from "../../services/encryptionSession";
import { EncryptionSetupModal } from "./EncryptionSetupModal";
import { CLOUD_ACCOUNTS_EVENT, loadCloudAccounts } from "../../services/cloudAccounts";
import { getSyncRootFolder } from "../../services/cloudAccountsActions";
import { AccountMark, accountDisplayName, familyLabel } from "./cloudAccountsShared";

/**
 * The Sync settings page after the cloud-accounts split (mockup screen 5):
 * NO connection forms anymore — the connection is a reference card onto the
 * account (managed in the Cloud-Konten area).
 *
 * Settings plan 2026-10-29 (§ 3.2): one "Connection" group (the account line,
 * the waiting transfers, the row into the chain), the chain "Accounts on all
 * your devices" as a page of its own as on the phone (move 19), and one folded
 * "Diagnostics" group at the end with what the sync last did, the error
 * history and the deletion-log check from About (moves 16, 20). The stored
 * credentials are app-wide and went to About › Keychain (move 15).
 */

export type SyncProvider = "none" | "webdav" | "drive" | "onedrive" | "dropbox" | "s3";

export interface SyncQueueItem { operation: string; file_path: string; retry_count: number }

export interface SyncPageProps {
  selectedVault: string;
  isActiveVault: boolean;
  activeProvider: SyncProvider;
  onOpenCloudAccounts: (accountRef?: string, service?: CloudServiceId) => void;
  hasSyncWorker: boolean;
  syncQueueSnapshot: { total: number; items: SyncQueueItem[] } | null;
  onLoadQueue: () => void;
  /** A search hit asks for the chain's sub-page (open) or the page itself (closed); applied once per nonce. */
  chainRequest?: { open: boolean; nonce: number } | null;
}

export const SyncPage: React.FC<SyncPageProps> = (p) => {
  const { t, i18n } = useTranslation();
  const { belowChainAdapter, syncWorker, vaultAdapter, queryService } = useVault();
  const [records, setRecords] = useState<CloudAccountRecord[]>([]);
  const [rootFolder, setRootFolder] = useState("");
  const [settingsSyncOn, setSettingsSyncOn] = useState(false);
  const [secretsSyncOn, setSecretsSyncOn] = useState(false);
  const [secretsDecided, setSecretsDecided] = useState(true);
  const [pendingSecretsEnable, setPendingSecretsEnable] = useState(false);
  const [encState, setEncState] = useState<"none" | "locked" | "unlocked">("none");
  /** What the settings sync last did here (P1/S10) — a report, not a control. */
  const [diag, setDiag] = useState<SyncDiagnostics>(emptyDiagnostics());
  const [everyStart, setEveryStart] = useState(false);
  const [encModal, setEncModal] = useState<null | "create" | "unlock">(null);
  /** The chain's own page (move 19): UI state only, the page returns to it on a re-render. */
  const [chainOpen, setChainOpen] = useState(false);
  const chainApplied = useRef(0);
  useEffect(() => {
    if (!p.chainRequest || chainApplied.current === p.chainRequest.nonce) return;
    chainApplied.current = p.chainRequest.nonce;
    setChainOpen(p.chainRequest.open);
  }, [p.chainRequest]);
  const provider = p.activeProvider;

  // "Check deletion log" (finding 2026-09-20), here since 2026-10-29 (move 16):
  // it concerns this vault's cloud, and only the plain file sync keeps a log —
  // the encrypted workspace worker stores sealed objects and has none.
  const [journalBusy, setJournalBusy] = useState(false);
  const [journalNote, setJournalNote] = useState<string | null>(null);
  const checkDeletionLog = async () => {
    if (!syncWorker?.verifyDeletionJournal || journalBusy) return;
    setJournalBusy(true);
    try {
      const result: JournalCheckResult = await syncWorker.verifyDeletionJournal((done, total) => setJournalNote(t("sync.journalCheckProgress", { done, total })));
      setJournalNote(result.checked === 0 && result.unknown === 0
        ? t("sync.journalCheckEmpty")
        : t("sync.journalCheckDone", { retracted: result.retracted, absent: result.absent, unknown: result.unknown }));
    } catch (e) {
      console.error("[settings] deletion log check failed", e);
      setJournalNote(t("sync.journalCheckFailed"));
    } finally {
      setJournalBusy(false);
    }
  };

  /**
   * Asks the next cycle to drop the retired entries (P7). The question in the
   * dialog is the whole point: a device still on an older version would simply
   * publish them again, so only the user can answer it.
   */
  const requestCleanup = useCallback(async () => {
    const ok = await appConfirm({
      title: t("settingsSync.legacyEntriesCleanup"),
      message: t("settingsSync.legacyEntriesCleanupConfirm"),
      confirmLabel: t("settingsSync.legacyEntriesCleanup"),
    });
    if (!ok) return;
    await requestLegacySecretsCleanup(p.selectedVault);
    syncWorker?.triggerImmediate();
  }, [p.selectedVault, syncWorker, t]);

  // Encryption state for this vault (only meaningful for the active, open vault).
  // The record is read here rather than pushed: it changes on a sync cycle,
  // which nobody is watching this page for, and re-reading on the event keeps
  // an open page honest without polling.
  useEffect(() => {
    let alive = true;
    const read = () => {
      void loadSyncDiagnostics(p.selectedVault).then((d) => {
        if (alive) setDiag(d);
      });
    };
    read();
    window.addEventListener(SYNC_DIAGNOSTICS_EVENT, read);
    return () => {
      alive = false;
      window.removeEventListener(SYNC_DIAGNOSTICS_EVENT, read);
    };
  }, [p.selectedVault]);

  useEffect(() => {
    if (!p.isActiveVault || !belowChainAdapter) {
      setEncState("none");
      return;
    }
    let alive = true;
    const refresh = async () => {
      const hasKf = await hasLocalKeyfile(belowChainAdapter);
      const mk = await loadCachedMasterKey(p.selectedVault);
      const every = await isPassphraseEveryStart(p.selectedVault);
      if (!alive) return;
      setEveryStart(every);
      setEncState(mk ? "unlocked" : hasKf ? "locked" : "none");
    };
    void refresh();
    window.addEventListener("plainva-encryption-changed", refresh);
    window.addEventListener("plainva-keyfile-arrived", refresh);
    return () => {
      alive = false;
      window.removeEventListener("plainva-encryption-changed", refresh);
      window.removeEventListener("plainva-keyfile-arrived", refresh);
    };
  }, [p.isActiveVault, p.selectedVault, belowChainAdapter]);

  const doLock = useCallback(async () => {
    await lockVault(p.selectedVault);
    window.dispatchEvent(new CustomEvent("plainva-encryption-changed"));
  }, [p.selectedVault]);

  const toggleEveryStart = useCallback(
    async (on: boolean) => {
      setEveryStart(on);
      await setPassphraseEveryStart(p.selectedVault, on);
    },
    [p.selectedVault]
  );

  useEffect(() => {
    void getSettingsStore().then(async (s) => {
      // Through the shared reader, not a raw store read: the default lives in
      // ONE place, so the switch can never show "off" while the sideband syncs.
      setSettingsSyncOn(await isSettingsSyncEnabled(p.selectedVault, s));
      const secrets = await s.get<boolean>(secretsSyncEnabledKey(p.selectedVault));
      setSecretsSyncOn(secrets === true);
      // E5: "never asked" is not "switched off". The distinction is what lets a
      // NEW encrypted connection start with credentials travelling while an
      // EXISTING vault gets a question instead of a silent change of behaviour.
      setSecretsDecided(secrets !== undefined);
    });
  }, [p.selectedVault]);

  const toggleSettingsSync = useCallback(
    async (on: boolean) => {
      setSettingsSyncOn(on);
      const s = await getSettingsStore();
      await s.set(settingsSyncEnabledKey(p.selectedVault), on);
      await s.save();
      // Live-swap the sideband into the running worker (VaultContext handles it).
      window.dispatchEvent(new CustomEvent("plainva-settings-sync-toggled"));
    },
    [p.selectedVault]
  );

  const toggleSecretsSync = useCallback(
    async (on: boolean) => {
      if (on && encState !== "unlocked") {
        setPendingSecretsEnable(true);
        setEncModal(encState === "none" ? "create" : "unlock");
        return;
      }
      setSecretsSyncOn(on);
      setSecretsDecided(true);
      const s = await getSettingsStore();
      await s.set(secretsSyncEnabledKey(p.selectedVault), on);
      await s.save();
      window.dispatchEvent(new CustomEvent("plainva-settings-sync-toggled"));
    },
    [encState, p.selectedVault]
  );

  const reload = useCallback(async () => {
    setRecords(await loadCloudAccounts(p.selectedVault));
    if (provider !== "none") setRootFolder(await getSyncRootFolder(p.selectedVault, provider));
  }, [p.selectedVault, provider]);

  useEffect(() => {
    void reload();
    const onChanged = () => void reload();
    window.addEventListener(CLOUD_ACCOUNTS_EVENT, onChanged);
    window.addEventListener("plainva-credentials-saved", onChanged);
    return () => {
      window.removeEventListener(CLOUD_ACCOUNTS_EVENT, onChanged);
      window.removeEventListener("plainva-credentials-saved", onChanged);
    };
  }, [reload]);

  const filesAccount = records.find((r) => r.services.files);
  const connected = provider !== "none";
  // Registry label when known, family name otherwise — never the raw provider id.
  const accountName = filesAccount
    ? accountDisplayName(filesAccount)
    : connected
      ? familyLabel(familyOfSyncProvider(provider))
      : "";

  // The cases the worker described; the bare pairs, grouped, until it has.
  // Subscribed: the card follows the worker's report, and goes once a pair is resolved.
  const liveSync = useSyncStatus(p.isActiveVault ? p.selectedVault : null);
  const syncSnapshot = p.isActiveVault ? liveSync : null;
  const collisionCases = !syncSnapshot
    ? []
    : syncSnapshot.collisionCases.length > 0 || syncSnapshot.collisions.length === 0
      ? syncSnapshot.collisionCases
      : groupNameCollisions(syncSnapshot.collisions);
  const errorHistory = p.isActiveVault ? syncStatusStore.getErrorHistory(p.selectedVault) : [];
  /** The chain in one word, for its row on the page (B2) — the same words as the phone's row. */
  const chainState = !settingsSyncOn
    ? t("common.off")
    : encState === "locked"
      ? t("settingsSync.needsPassphrase")
      : encState === "unlocked"
        ? t("settingsSync.chainStateEncrypted")
        : t("common.on");
  /** The one info of the chain (Q8): what the three steps are for, once, at its title. */
  const chainInfo = [t("settingsSync.chainIntro"), t("settingsSync.step1Desc"), t("settingsSync.step3Desc")].join("\n\n");
  // The chain's switches are this device's decision: no profile field carries them (E14).
  const chainDeviceOnly = !travelsWithVault(undefined, "desktop");

  const encryptionModal = encModal && p.isActiveVault && belowChainAdapter && (
    <EncryptionSetupModal
      vaultPath={p.selectedVault}
      raw={belowChainAdapter}
      mode={encModal}
      onDone={() => {
        const wasCreate = encModal === "create";
        setEncModal(null);
        // E5: credentials travel by default on a FRESHLY encrypted vault —
        // without that, every further device sits in "account here,
        // sign-in missing", which is the exact pain this plan started
        // from. Never silent: the switch is visible right above, and the
        // toast says what just changed.
        const stance = secretsSyncStance(secretsDecided ? secretsSyncOn : undefined, {
          freshlyEncrypted: wasCreate,
          unlocked: true,
          settingsSync: settingsSyncOn,
        });
        const enable = pendingSecretsEnable || stance === "enable-by-default";
        if (enable) {
          setPendingSecretsEnable(false);
          setSecretsSyncOn(true);
          setSecretsDecided(true);
          void getSettingsStore().then(async (s) => {
            await s.set(secretsSyncEnabledKey(p.selectedVault), true);
            await s.save();
            window.dispatchEvent(new CustomEvent("plainva-settings-sync-toggled"));
          });
          if (!pendingSecretsEnable) toast.info(t("settingsSync.secretsOnByDefault"));
        }
      }}
      onCancel={() => { setEncModal(null); setPendingSecretsEnable(false); }}
    />
  );

  /* The chain is a page of its own (settings plan 2026-10-29, move 19), as on
     the phone: five explaining texts stood before its switches, a second topic
     on a page about the files. The page keeps one row that says its state. */
  if (chainOpen && connected) {
    return (
      <div data-testid="sync-chain-page">
        <div style={{ marginBottom: "var(--space-2)" }}>
          <Button variant="ghost" size="sm" onClick={() => setChainOpen(false)} data-testid="sync-chain-back">
            ‹ {t("settings.syncSection")}
          </Button>
        </div>
        <SettingsPageHead title={t("settingsSync.chainLabel")} info={{ text: chainInfo, guide: "Sync_Setup.md" }} />

        {/* One chain instead of three switches in two places (plan P5). The
            steps build on each other, and the page says so: a user who only
            set the passphrase waited forever for accounts that were never
            going to travel. */}
        <SettingCard label={t("settingsSync.chainLabel")} deviceOnly={chainDeviceOnly} testId="sync-chain-card">
            <div className="pv-chain">
              {/* Step 1 stands alone: syncing settings and accounts needs NO
                  passphrase — without one the profile is plaintext JSON in the
                  vault. Only step 3 carries passwords and therefore needs a key.
                  …with ONE exception, and it has to be visible: once any device
                  has set a passphrase, the profile in the vault is sealed, so a
                  locked device can neither read nor write it. */}
              <div className={`pv-chain-step ${settingsSyncOn && encState === "locked" ? "is-todo" : settingsSyncOn ? "is-done" : "is-todo"}`}>
                <div className="pv-chain-node">{settingsSyncOn && encState !== "locked" ? "✓" : settingsSyncOn ? "!" : "1"}</div>
                <div className="pv-chain-body">
                  <div className="pv-chain-head">
                    <span className="pv-chain-title">
                      {t("settingsSync.step1")}
                      {settingsSyncOn && encState === "locked" && (
                        <span className="pv-chain-chip is-excluded">{t("settingsSync.needsPassphrase")}</span>
                      )}
                    </span>
                    <Switch checked={settingsSyncOn} onChange={(on) => void toggleSettingsSync(on)} label={t("settingsSync.step1")} />
                  </div>
                  {settingsSyncOn && encState === "locked" && (
                    <p className="pv-chain-desc">
                      {t("settingsSync.step1SealedShort")}
                      <InfoTip label={t("settingsSync.step1")} info={t("settingsSync.step1Sealed")} />
                    </p>
                  )}
                  {/* Generated from the shared field catalog, not written by
                      hand: a list that promises more than the code delivers is
                      worse than none. */}
                  <div className="pv-chain-carries">
                    {travellingAreas("desktop").map((area) => (
                      <span className="pv-chain-chip" key={area}>{t(`settingsSync.area_${area}`)}</span>
                    ))}
                    <span className="pv-chain-chip is-excluded">{t("settingsSync.chipPasswords")}</span>
                    <span className="pv-chain-chip is-excluded">{t("settingsSync.chipPaths")}</span>
                  </div>
                </div>
              </div>

              {/* Step 2 is OPTIONAL — it exists for step 3, and encrypts step 1
                  as a side effect. The only passphrase surface on this page. */}
              {p.isActiveVault && belowChainAdapter && (
                <div className={`pv-chain-step ${encState === "unlocked" ? "is-done" : ""}`}>
                  <div className="pv-chain-node">{encState === "unlocked" ? "✓" : "2"}</div>
                  <div className="pv-chain-body">
                    <div className="pv-chain-head">
                      <span className="pv-chain-title">
                        {t("settingsSync.step2")}
                        {encState !== "unlocked" && <span className="pv-chain-chip">{t("settingsSync.step2Optional")}</span>}
                      </span>
                      <span className="pv-chain-extra">
                        {encState === "none" && (
                          <Button variant="secondary" onClick={() => setEncModal("create")} data-testid="encryption-set">
                            {t("encryption.setPassphrase")}
                          </Button>
                        )}
                        {encState === "locked" && (
                          <Button variant="primary" onClick={() => setEncModal("unlock")} data-testid="encryption-unlock-open">
                            {t("encryption.enterPassphrase")}
                          </Button>
                        )}
                        {encState === "unlocked" && (
                          <Button variant="ghost" onClick={() => void doLock()} data-testid="encryption-lock">{t("encryption.lock")}</Button>
                        )}
                      </span>
                    </div>
                    <p className="pv-chain-desc">
                      {encState === "unlocked" ? t("encryption.statusUnlocked") : t("settingsSync.step2Hint")}
                      {encState !== "unlocked" && <InfoTip label={t("settingsSync.step2")} info={t("settingsSync.step2Desc")} />}
                    </p>
                    {encState !== "none" && (
                      <span className="pv-chain-extra">
                        <Switch checked={everyStart} onChange={(on) => void toggleEveryStart(on)} label={t("encryption.everyStart")} />
                        <span className="pv-chain-desc">{t("encryption.everyStart")}</span>
                        <InfoTip label={t("encryption.everyStart")} info={t("encryption.everyStartDesc")} />
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* E3: locked, not uselessly switchable. It needs BOTH — the
                  accounts from step 1 (a password can only reach an account
                  this device knows) and the key from step 2. */}
              <div className={`pv-chain-step ${secretsSyncOn && settingsSyncOn ? "is-done" : !settingsSyncOn || encState !== "unlocked" ? "is-locked" : ""}`}>
                <div className="pv-chain-node">{secretsSyncOn && settingsSyncOn ? "✓" : "3"}</div>
                <div className="pv-chain-body">
                  <div className="pv-chain-head">
                    <span className="pv-chain-title">
                      {t("settingsSync.step3")}
                      {!settingsSyncOn && <span className="pv-chain-chip is-excluded">{t("settingsSync.needsStep1")}</span>}
                      {settingsSyncOn && encState !== "unlocked" && <span className="pv-chain-chip is-excluded">{t("settingsSync.needsPassphrase")}</span>}
                    </span>
                    <Switch
                      checked={secretsSyncOn && settingsSyncOn}
                      disabled={!settingsSyncOn}
                      onChange={(on) => void toggleSecretsSync(on)}
                      label={t("settingsSync.step3")}
                    />
                  </div>
                  {!settingsSyncOn && <p className="pv-chain-desc">{t("settingsSync.needsStep1Body")}</p>}
                  {settingsSyncOn && <p className="pv-chain-desc">{t("settingsSync.oauthNote")}</p>}
                  {/* E5: an EXISTING vault is never switched over silently.
                      Moving credentials into the sealed sideband puts them in
                      the user's cloud — a change of behaviour that deserves one
                      question. Answering it either way makes it go away. */}
                  {secretsSyncStance(secretsDecided ? secretsSyncOn : undefined, {
                    freshlyEncrypted: false,
                    unlocked: encState === "unlocked",
                    settingsSync: settingsSyncOn,
                  }) === "ask" && (
                    <Banner kind="info" data-testid="secrets-offer">
                      <p>
                        {t("settingsSync.secretsOfferQuestion")}
                        <InfoTip label={t("settingsSync.step3")} info={t("settingsSync.secretsOfferTitle")} />
                      </p>
                      <div className="pv-banner-actions">
                        <Button variant="primary" onClick={() => void toggleSecretsSync(true)} data-testid="secrets-offer-yes">
                          {t("settingsSync.step3")}
                        </Button>
                        <Button variant="ghost" onClick={() => void toggleSecretsSync(false)} data-testid="secrets-offer-no">
                          {t("settingsSync.secretsOfferDecline")}
                        </Button>
                      </div>
                    </Banner>
                  )}
                </div>
              </div>
            </div>

          {settingsSyncOn && p.isActiveVault && (
            <SettingRow label={t("settingsSync.pullNow")} info={t("settingsSync.pullNowDesc")}>
              <Button
                variant="secondary"
                onClick={() => {
                  toast.info(t("settingsSync.pullStarted"));
                  window.dispatchEvent(new CustomEvent("plainva-sync-queued"));
                }}
                data-testid="chain-pull-now"
              >
                {t("mobile.syncNow")}
              </Button>
            </SettingRow>
          )}
        </SettingCard>
        {encryptionModal}
      </div>
    );
  }

  return (
    <div>
      <AreaHead areaId="sync" />

      {/* A decision, not a failure (finding 2026-08-21): every other file keeps
          syncing. On top of the page, where a bar belongs (B1). One case per
          name with what tells the copies apart, and the two actions (finding
          2026-11-03) - the same card as the phone's. */}
      <NameCollisionsNotice
        cases={collisionCases}
        confirm={appConfirm}
        onResolve={(action) =>
          resolveNameCollisionCases(action, collisionCases, {
            ...(syncWorker?.resolveNameCollisions ? { resolveTwins: syncWorker.resolveNameCollisions.bind(syncWorker) } : {}),
            listPaths: async (folder) => (vaultAdapter ? (await vaultAdapter.listDir(folder, false)).map((e) => e.path) : []),
            rename: async (from, to) => {
              if (!vaultAdapter) return false;
              const result = await renameToName({ adapter: vaultAdapter, queryService, oldPath: from, newName: to.slice(to.lastIndexOf("/") + 1), isFolder: false });
              return result.ok;
            },
          })
        }
      />

      {/* Files Google Drive no longer reports and that could not be asked about
          (D7): kept as they are, named here, "Upload again" per file or all. */}
      {syncSnapshot && (
        <UnverifiedFilesNotice
          paths={syncSnapshot.unverifiedFiles}
          vaultKey={p.selectedVault}
          onUploadAgain={async (paths) => (await syncWorker?.uploadUnverifiedAgain?.(paths)) ?? 0}
        />
      )}

      {/* "Connection" and "Behaviour" are one group since the cloud folder and
          the interval moved to the account's files page (B1, move 18): the
          account line, the waiting transfers, and the row into the chain. */}
      <SettingCard label={t("settings.groupConnection", { defaultValue: "Verbindung" })}>
        {!connected && (
          <EmptyState title={t("cloudAccounts.noneYet")} icon={<Users size={ICON.empty} />}>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "var(--space-2)" }}>
              {t("settings.syncNeedsFilesAccount")}
              <Button variant="primary" onClick={() => p.onOpenCloudAccounts()} data-testid="sync-open-cloudaccounts">
                {t("cloudAccounts.openArea")}
              </Button>
            </div>
          </EmptyState>
        )}
        {connected && (
          <div className="pv-acct">
            {filesAccount ? (
              <AccountMark family={filesAccount.family} flavor={filesAccount.flavor} />
            ) : (
              <AccountMark family={provider === "drive" ? "google" : provider === "onedrive" ? "microsoft" : provider === "dropbox" ? "dropbox" : provider === "s3" ? "s3" : "webdav"} />
            )}
            <div className="pv-acct-who">
              <div className="pv-acct-name">{t("cloudAccounts.filesVia", { name: accountName || provider })}</div>
              {/* The folder, or "/" for the root — the old fallback line only
                  repeated what the row already says (3.2, cloudFolderHint).
                  An empty folder of Drive, OneDrive and Dropbox is the default
                  one and shows as its name (review of 2026-12-24, F-A). */}
              <div className="pv-acct-id">{shownCloudFolder(provider, rootFolder) || "/"}</div>
            </div>
            {/* Cloud folder, interval and pausing belong to the files of THIS account (plan "Verbinden", V3). */}
            <Button variant="ghost" onClick={() => p.onOpenCloudAccounts(filesAccount?.id, "files")} data-testid="sync-manage-account">
              {t("cloudAccounts.openAccountFiles")}
            </Button>
          </div>
        )}
        {connected && p.isActiveVault && p.hasSyncWorker && (
          <SettingRow
            label={t("settings.syncQueue", { defaultValue: "Ausstehende Übertragungen" })}
            info={t("settings.syncQueueDesc")}
          >
            <Button variant="secondary" size="sm" onClick={p.onLoadQueue}>
              {t("settings.perfMetricsRefresh", { defaultValue: "Anzeigen/Aktualisieren" })}
            </Button>
          </SettingRow>
        )}
        {connected && p.isActiveVault && p.syncQueueSnapshot && (
          <SettingCardNote>
            {p.syncQueueSnapshot.total === 0
              ? t("settings.syncQueueEmpty", { defaultValue: "Nichts ausstehend — alles übertragen." })
              : (
                <>
                  <div style={{ marginBottom: "0.3rem" }}>
                    {t("settings.syncQueueCount", { defaultValue: "{{n}} Operation(en) ausstehend:", n: p.syncQueueSnapshot.total })}
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.15rem", maxHeight: 140, overflowY: "auto", border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-sm)", padding: "0.4rem 0.6rem" }}>
                    {p.syncQueueSnapshot.items.map((it, i) => (
                      <div key={`${it.file_path}-${i}`} style={{ overflowWrap: "anywhere" }}>
                        <span style={{ color: "var(--text-faint)" }}>{it.operation}</span>{" "}
                        {it.file_path}
                        {it.retry_count > 0 ? ` (${t("settings.syncQueueRetries", { defaultValue: "Versuch {{n}}", n: it.retry_count + 1 })})` : ""}
                      </div>
                    ))}
                  </div>
                </>
              )}
          </SettingCardNote>
        )}
        {connected && (
          <SettingRow label={t("settingsSync.chainLabel")} desc={chainState} info={{ text: chainInfo, guide: "Sync_Setup.md" }}>
            <Button variant="secondary" size="sm" onClick={() => setChainOpen(true)} data-testid="sync-open-chain">
              {t("mobile.open")} ›
            </Button>
          </SettingRow>
        )}
      </SettingCard>

      {/* What the sync actually did (P1/S11), the error history and the
          deletion-log check (move 16, from About) — rare, but they belong
          together: one folded group at the end of the page (Q6, move 20). */}
      {connected && (
        <SettingCard label={t("settings.groupDiagnostics", { defaultValue: "Diagnose" })} collapsible testId="sync-diagnostics">
          {(() => {
            const state = diagnosticsState(diag, {
              enabled: settingsSyncOn,
              encrypted: encState !== "none",
              unlocked: encState === "unlocked",
            });
            const when = (iso?: string) => (iso ? formatDateTime(iso, { language: i18n.language }) : t("settingsSync.diagNever"));
            return (
              <>
                <SettingRow label={t("settingsSync.diagTitle")} info={t("settingsSync.diagStays")}>
                  <span />
                </SettingRow>
                <SettingCardBlock>
                  <Banner
                    kind={state === "running" ? "success" : state === "locked" ? "warning" : "info"}
                    data-testid="sync-diag-state"
                  >
                    {t(deviceStateKey(state))}
                  </Banner>
                </SettingCardBlock>
                {/* The field NAMES below the count: "12 fields" cannot tell a
                    working sync from one that re-publishes the same setting on
                    every cycle, and the import line names what changed. */}
                {/* An older version called a check "sent": the explanation of that
                    earlier time stamp stands behind the row's info (3.2). */}
                <SettingRow label={t("settingsSync.diagLastCheck")} info={diag.previousClientActivity ? t("settingsSync.diagPreviousActivity") : undefined}>
                  <span className="pv-chain-desc" data-testid="sync-diag-check">
                    {when(diag.lastCheck?.at)}
                    {diag.lastCheck ? ` · ${t("settingsSync.diagFields")}: ${diag.lastCheck.fields}` : ""}
                    {diag.lastCheck?.names?.length ? <><br />{diag.lastCheck.names.join(", ")}</> : null}
                  </span>
                </SettingRow>
                <SettingRow label={t("settingsSync.diagLastDownload")}>
                  <span className="pv-chain-desc" data-testid="sync-diag-download">
                    {when(diag.lastDownload?.at)}
                    {diag.lastDownload ? ` · ${t("settingsSync.diagFields")}: ${diag.lastDownload.fields}` : ""}
                    {diag.lastDownload?.deviceId ? ` · ${t("settingsSync.diagFromDevice", { device: diag.lastDownload.deviceId })}` : ""}
                    {diag.lastDownload?.names?.length ? <><br />{diag.lastDownload.names.join(", ")}</> : null}
                  </span>
                </SettingRow>
                <SettingRow label={t("settingsSync.diagLastApply")}>
                  <span className="pv-chain-desc" data-testid="sync-diag-apply">
                    {when(diag.lastApply?.at)}
                    {diag.lastApply ? ` · ${t("settingsSync.diagFields")}: ${diag.lastApply.fields}` : ""}
                    {diag.lastApply?.deviceId ? ` · ${t("settingsSync.diagFromDevice", { device: diag.lastApply.deviceId })}` : ""}
                    {diag.lastApply?.names?.length ? <><br />{t("settingsSync.diagChanged")}: {diag.lastApply.names.join(", ")}</> : null}
                  </span>
                </SettingRow>
                <SettingRow label={t("settingsSync.diagLastUpload")}>
                  <span className="pv-chain-desc" data-testid="sync-diag-upload">
                    {when(diag.lastUpload?.at)}
                    {diag.lastUpload ? ` · ${t("settingsSync.diagFields")}: ${diag.lastUpload.fields}` : ""}
                    {diag.lastUpload?.names?.length ? <><br />{diag.lastUpload.names.join(", ")}</> : null}
                  </span>
                </SettingRow>
                <SettingRow label={t("settingsSync.diagSecretResult")}>
                  <span className="pv-chain-desc" data-testid="sync-diag-secrets">
                    {when(diag.lastSecrets?.at)}
                    {diag.lastSecrets ? (
                      <>
                        <br />
                        {t("settingsSync.diagSecretImported")}: {diag.lastSecrets.imported}
                        {" · "}{t("settingsSync.diagSecretUnchanged")}: {diag.lastSecrets.unchanged}
                        {" · "}{t("settingsSync.diagSecretRejected")}: {diag.lastSecrets.rejected}
                        {" · "}{t("settingsSync.diagSecretStale")}: {diag.lastSecrets.stale}
                        {" · "}{t("settingsSync.diagSecretErrors")}: {diag.lastSecrets.errors}
                        {" · "}{t("settingsSync.diagSecretWaiting")}: {diag.lastSecrets.waiting}
                        {/* Was missing from the line, so the count that decides
                            whether the warning above is still true could not be
                            read anywhere (finding 2026-08-19). */}
                        {" · "}{t("settingsSync.diagSecretLegacy")}: {diag.lastSecrets.legacy}
                        {diag.lastSecrets.reasons.length > 0 ? (
                          <><br />{t("settingsSync.diagReasons")}: {diag.lastSecrets.reasons.map((item) => `${item.reason} (${item.count})`).join(", ")}</>
                        ) : null}
                      </>
                    ) : null}
                  </span>
                </SettingRow>
                {/* One banner per finding, and only the removable one offers a
                    way out. The CURRENT count decides, not the history: the
                    last cycle read the shared document (finding 2026-08-19). */}
                {(diag.lastSecrets
                  ? diag.lastSecrets.legacy > 0
                  : diag.legacyClient?.reasons.includes("legacy-google-client-entry")) && (
                  <SettingCardBlock>
                    <Banner kind="warning" data-testid="sync-diag-legacy-client">
                      <div>{t("settingsSync.legacyEntriesCleanupDesc")}</div>
                      <div style={{ marginTop: "0.4rem" }}>
                        <Button variant="secondary" size="sm" onClick={() => void requestCleanup()}>
                          {t("settingsSync.legacyEntriesCleanup")}
                        </Button>
                      </div>
                    </Banner>
                  </SettingCardBlock>
                )}
                {diag.legacyClient?.reasons.includes("legacy-profile-capability-remote") && (
                  <SettingCardBlock>
                    <Banner kind="info" data-testid="sync-diag-legacy-profile-remote">
                      {t("settingsSync.legacyProfileRemote")}
                    </Banner>
                  </SettingCardBlock>
                )}
                {diag.skipped && (
                  <SettingCardBlock>
                    <Banner kind="warning" data-testid="sync-diag-refused">
                      {t("settingsSync.diagRefused")}: {diag.skipped.reasons.join("; ")}
                    </Banner>
                  </SettingCardBlock>
                )}
                {diag.lastError && (
                  <SettingCardBlock>
                    {settingsSyncFailureIsWaiting(diag.lastError) ? (
                      // A dropped request is a wait, not an answer (finding
                      // 2026-08-21): neutral, with the count, until the third one.
                      <Banner kind="info" data-testid="sync-diag-retrying">
                        {t("settingsSync.diagRetrying", {
                          error: diag.lastError.message,
                          count: diag.lastError.streak ?? 1,
                          max: SETTINGS_SYNC_FAILURES_BEFORE_ERROR,
                          time: formatTime(diag.lastError.at, { language: i18n.language, seconds: true }),
                        })}
                      </Banner>
                    ) : (
                      <Banner kind="error" data-testid="sync-diag-error">
                        {t("settingsSync.diagError", { error: diag.lastError.message })}
                      </Banner>
                    )}
                  </SettingCardBlock>
                )}
                {/* The comment step's own record (issue 113), by the same rule. */}
                {diag.lastCommentsError && (
                  <SettingCardBlock>
                    {settingsSyncFailureIsWaiting(diag.lastCommentsError) ? (
                      <Banner kind="info" data-testid="sync-diag-comments-retrying">
                        {t("settingsSync.commentsDiagRetrying", {
                          error: diag.lastCommentsError.message,
                          count: diag.lastCommentsError.streak ?? 1,
                          max: SETTINGS_SYNC_FAILURES_BEFORE_ERROR,
                          time: formatTime(diag.lastCommentsError.at, { language: i18n.language, seconds: true }),
                        })}
                      </Banner>
                    ) : (
                      <Banner kind="error" data-testid="sync-diag-comments-error">
                        {t("settingsSync.commentsFailed", { error: diag.lastCommentsError.message })}
                      </Banner>
                    )}
                  </SettingCardBlock>
                )}
                {errorHistory.length > 0 && (
                  <SettingCardNote>
                    <div style={{ fontSize: "var(--text-ui)", fontWeight: 600, color: "var(--text-main)", marginBottom: "0.3rem" }}>{t("settings.syncErrorHistory")}</div>
                    <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem", maxHeight: 140, overflowY: "auto", border: "1px solid var(--border-color-light)", borderRadius: "var(--radius-sm)", padding: "0.4rem 0.6rem" }}>
                      {[...errorHistory].reverse().map((e, i) => (
                        <div key={`${e.ts}-${i}`} style={{ fontSize: "var(--text-sm)", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
                          <span style={{ color: "var(--text-faint)" }}>{formatDateTime(new Date(e.ts), { language: i18n.language, seconds: true })}</span>{" — "}{e.message}
                        </div>
                      ))}
                    </div>
                  </SettingCardNote>
                )}
                {/* The deletion log travels to every device and explains
                    absences there without a question — so a wrong entry is
                    worth a way to find it (finding 2026-09-20). Only the plain
                    file sync keeps one; the result replaces nothing visible. */}
                {p.isActiveVault && syncWorker?.verifyDeletionJournal && (
                  <SettingRow label={t("sync.journalCheck")} desc={journalNote ?? undefined} info={t("sync.journalCheckHint")}>
                    <Button variant="secondary" size="sm" disabled={journalBusy} onClick={() => void checkDeletionLog()} data-testid="check-deletion-log">
                      {t("sync.journalCheck")}
                    </Button>
                  </SettingRow>
                )}
              </>
            );
          })()}
        </SettingCard>
      )}

      {encryptionModal}
    </div>
  );
};

/** Gating helper for the settings nav: does any account carry files? */
export function vaultHasFilesService(records: readonly CloudAccountRecord[]): boolean {
  return hasCloudService(records, "files");
}
