import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { Activity, CalendarDays, ChevronRight, Cloud, ListChecks, Mail, Pause, RefreshCw } from "lucide-react";
import { AreaBoundary,
  CalendarSyncNotice,
  TaskDatabaseHint,
  taskListProblemsOf,
  withoutTaskDatabaseLines,
  accountPageModel,
  Banner,
  Button,
  calendarColor,
  emptyTaskListHintKey,
  emptyTaskListHintVisible,
  calendarKey,
  InfoTip,
  travelsWithVault,
  webDavAddressNeedsFolder,
  defaultCloudFolderName,
  shownCloudFolder,
  taskListState,
  DriveDestinationDialog,
  familyLabel,
  GroupCard,
  ICON,
  isStepNoticeError,
  Row,
  RowList,
  SectionLabel,
  serviceLabel,
  SettingField,
  Switch,
  TextArea,
  toast,
  withCalendarColor,
  type CloudServiceId,
} from "@plainva/ui";
import { folderPickAllowed } from "../services/fileSyncAccess";
import { listMailAccounts, listMailboxesFor, normalizeSenderAddress, senderOptions, updateMailAccount, type MailAccountConfig } from "@plainva/ui/mail";
import type { PimCalendar, PimSyncProblem } from "@plainva/core";
import { AppBar } from "../components/AppBar";
import { CloudFolderPickerSheet } from "../components/CloudFolderPickerSheet";
import { ColorPickSheet } from "../components/ColorPickSheet";
import { syncStateLabel } from "../components/syncSubtitle";
import { findAccountCard, loadAccountCards, type AccountCard } from "../services/cloudAccountCards";
import { setMobileServiceOff } from "../services/accountPageFacts";
import { mSelect } from "../services/mobileDialogs";
import { getMobileSettings, applyVaultSettings, updateMobileSettings } from "../services/mobileSettings";
import { MIN_SYNC_INTERVAL_SECONDS } from "../services/mobileSettingsScope";
import {
  changeRemoteFolder,
  createStoredProviderFolder,
  getStoredProvider,
  getSyncStatus,
  listStoredProviderFolders,
  openDriveDestination,
  pauseSyncHere,
  restartSync,
  resumeSyncHere,
  subscribeSyncStatus,
  type MobileSyncProvider,
} from "../services/syncService";
import { readSyncRootFolder } from "../services/syncRootFolder";
import { getVaultEntry } from "../services/vaultRegistry";
import { listPimAccounts, listPimCalendars, listPimTaskLists, pimSyncNow, setPimCalendarSelected, setPimTaskListSelected } from "../services/pim/pimService";
import { getPimCache } from "../services/pim/pimRuntime";
import { MAIL_CHANGED_EVENT, mailVaultId } from "../services/mail/mailRuntime";
import type { MobileVault } from "../services/vaultService";
import { createStandardTaskDatabase } from "../services/taskDatabaseCreate";
import { useTaskDatabaseSetting } from "../hooks/useTaskDatabaseSetting";
import { errorText } from "@plainva/ui";

/**
 * One service of ONE account (plan "Verbinden", V3 - level 3), the phone's
 * twin of the desktop's account service page: only what belongs to this
 * account. The switch in the head is the same as on the account page (E3: for
 * the vault). Cross-account settings stay on the Calendar, E-Mail and vault
 * pages, which this screen links to (E4).
 */
export function AccountServiceScreen({
  accountKey,
  service,
  vault,
  onBack,
  onOpenGlobal,
}: {
  accountKey: string;
  service: CloudServiceId;
  vault: MobileVault;
  onBack: () => void;
  /** The page of the settings that holds what is shared by every account. */
  onOpenGlobal: (service: CloudServiceId) => void;
}) {
  const { t } = useTranslation();
  const [card, setCard] = useState<AccountCard | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => {
    // The card by its key - or by the calendar or mailbox it carries, for the way in from the Calendar and E-Mail pages.
    void loadAccountCards()
      .then(({ cards }) => setCard(findAccountCard(cards, accountKey)))
      .catch(() => setCard(null))
      .finally(() => setReady(true));
  }, [accountKey]);
  // No card by that key (gone, or a page saved before an update): back, never an empty page (review 2026-11-18, R2).
  const missing = ready && !card;
  const wentBack = useRef(false);
  useEffect(() => {
    if (!missing || wentBack.current) return;
    wentBack.current = true;
    onBack();
  }, [missing, onBack]);
  useEffect(() => {
    reload();
    window.addEventListener("m-pim-changed", reload);
    window.addEventListener("m-vaults-changed", reload);
    return () => {
      window.removeEventListener("m-pim-changed", reload);
      window.removeEventListener("m-vaults-changed", reload);
    };
  }, [reload]);

  const row = card ? accountPageModel({ family: card.family, services: card.services, off: card.record?.off, signIn: card.signIn, canSignIn: false, signedInHere: false, serviceStates: card.serviceStates }).services.find((entry) => entry.service === service) : undefined;
  const toggle = (on: boolean) => {
    if (!card?.recordVaultId) return;
    setBusy(true);
    void setMobileServiceOff(card.recordVaultId, card, service, !on).then(reload).catch((e) => toast.error(errorText(e))).finally(() => setBusy(false));
  };
  const Icon = service === "files" ? Cloud : service === "calendar" ? CalendarDays : Mail;
  if (missing) return null;

  return (
    <div className="m-page" data-testid={`account-service-${service}`}>
      <AppBar onBack={onBack} title={serviceLabel(service)} />
      <div className="m-settings">
        {card && (
          <GroupCard>
            <RowList>
              <Row
                icon={<Icon size={ICON.ui} />}
                title={serviceLabel(service)}
                subtitle={`${familyLabel(card.family)} · ${card.label}`}
                wrap
                controls
                end={<Switch checked={!!row?.on} disabled={busy} label={serviceLabel(service)} onChange={toggle} testId="account-service-switch" />}
              />
            </RowList>
          </GroupCard>
        )}
        {card && !row?.on && (
          <p className="m-hint">
            {t("cloudAccounts.serviceOffLine")}{" "}
            <InfoTip label={serviceLabel(service)} info={t("cloudAccounts.serviceOffHint")} testId="account-service-off-info" />
          </p>
        )}
        {card && service === "files" && card.vaultId && <FilesPart vaultId={card.vaultId} vault={vault} on={!!row?.on} />}
        {card && service === "calendar" && card.pimAccountId && <CalendarPart pimAccountId={card.pimAccountId} vault={vault} />}
        {card && service === "mail" && card.mailAccountId && <MailPart mailAccountId={card.mailAccountId} />}
        <GroupCard>
          <RowList>
            <Row
              data-testid="account-service-global"
              icon={<Activity size={ICON.ui} />}
              title={t(service === "files" ? "cloudAccounts.openSyncSettings" : service === "calendar" ? "cloudAccounts.openCalendarSettings" : "cloudAccounts.openMailSettings")}
              subtitle={t(service === "files" ? "cloudAccounts.allAccountsSync" : service === "calendar" ? "cloudAccounts.allAccountsCalendar" : "cloudAccounts.allAccountsMail")}
              wrap
              end={<ChevronRight className="m-chevron" size={ICON.ui} />}
              onClick={() => onOpenGlobal(service)}
            />
          </RowList>
        </GroupCard>
      </div>
    </div>
  );
}

/* ---------- files ---------- */

/** Exported for its test (`AccountServiceFilesPart.test.tsx`). */
export function FilesPart({ vaultId, vault, on }: { vaultId: string; vault: MobileVault; on: boolean }) {
  const { t } = useTranslation();
  const status = useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
  const [folder, setFolder] = useState("");
  /** Whose folder `folder` is: an empty one of Drive, OneDrive or Dropbox is shown as the default folder. */
  const [storedProvider, setStoredProvider] = useState<string | null>(null);
  /** The stored WebDAV address: one at a Nextcloud files root is the whole drive (issue 231). */
  const [davUrl, setDavUrl] = useState("");
  const [paused, setPaused] = useState(false);
  const [interval, setIntervalSeconds] = useState(() => getMobileSettings().syncIntervalSeconds);
  // The pick remembers the vault it was opened for: its handler binds only
  // there, whatever vault a later render hands it (review of 2026-12-21, B2a).
  const [folderPick, setFolderPick] = useState<{ stored: MobileSyncProvider; forVault: string } | null>(null);
  const [drivePicker, setDrivePicker] = useState<Awaited<ReturnType<typeof openDriveDestination>> | null>(null);
  const [busy, setBusy] = useState(false);
  const active = vault.vaultId === vaultId;
  const reload = useCallback(async () => {
    const stored = await getStoredProvider(vaultId).catch(() => null);
    setFolder(stored ? await readSyncRootFolder(vaultId, stored.provider, stored).catch(() => "") : "");
    setStoredProvider(stored?.provider ?? null);
    setDavUrl(stored?.provider === "webdav" ? stored.creds.url : "");
    const entry = await getVaultEntry(vaultId);
    setPaused(!!entry?.pausedHere);
  }, [vaultId]);
  useEffect(() => { void reload(); }, [reload]);
  // A folder pick belongs to the vault it was opened in (review of
  // 2026-12-21, B2): it lists that vault's stored provider. What keeps it off
  // another vault is the render guard (`active &&` below): in the very render
  // in which another vault takes the screen, the sheet is not drawn, so no
  // handler of it holds that vault. This effect only clears the pick, so it
  // does not come back when the vault returns; the pick handler itself binds
  // only to the vault the sheet was opened for.
  // And when the page moves to another vault's account, the pick of the
  // first is cleared too: it is not drawn there (`forVault` below), and it
  // must not come back by itself when the page returns (review of 2026-12-24,
  // F-5).
  useEffect(() => {
    if (!active) {
      setFolderPick(null);
      setDrivePicker(null);
      return;
    }
    setFolderPick((pick) => (pick && pick.forVault !== vaultId ? null : pick));
  }, [active, vaultId]);

  const togglePause = (next: boolean) => {
    setBusy(true);
    // The person's own pause (review finding 5b); resuming also clears one an earlier version kept under the app's flag.
    void (next ? pauseSyncHere(vaultId) : resumeSyncHere(vaultId)).then(reload).finally(() => setBusy(false));
  };
  const pickInterval = () => {
    void mSelect({
      title: t("settings.syncInterval"),
      options: [15, 30, 60, 300, 900].map((seconds) => ({ value: String(seconds), label: t("mobile.syncIntervalValue", { seconds }) })),
      value: String(interval),
    }).then(async (picked) => {
      if (picked === null) return;
      const seconds = Math.max(MIN_SYNC_INTERVAL_SECONDS, Number(picked));
      await applyVaultSettings(vaultId, { syncIntervalSeconds: seconds });
      setIntervalSeconds(seconds);
      if (active) await restartSync(vault);
    });
  };
  const pickFolder = () => {
    const forVault = vaultId;
    setBusy(true);
    void getStoredProvider(vaultId)
      .then(async (stored) => {
        if (!stored || stored.provider === "webdav") return;
        if (stored.provider === "drive") { setDrivePicker(await openDriveDestination(vaultId)); return; }
        // The stored keys browse only an address this phone confirmed (F57);
        // until then the account page carries **Confirm address**.
        if (!(await folderPickAllowed(vaultId, stored))) return;
        setFolderPick({ stored, forVault });
      })
      .catch((error) => toast.warning(errorText(error)))
      .finally(() => setBusy(false));
  };
  const state = !on ? t("cloudAccounts.syncStateOff") : paused ? t("cloudAccounts.syncStatePaused") : active ? syncStateLabel(status, t) : t("cloudAccounts.syncStateIdle");

  return (
    <>
      <SectionLabel>{t("cloudAccounts.filesGroup")}</SectionLabel>
      <GroupCard>
        <RowList>
          <Row
            data-testid="account-files-folder"
            icon={<Cloud size={ICON.ui} />}
            title={t("cloudAccounts.cloudFolder")}
            subtitle={(storedProvider ? shownCloudFolder(storedProvider, folder) : folder) || undefined}
            wrap
            disabled={busy || !active}
            end={<ChevronRight className="m-chevron" size={ICON.ui} />}
            onClick={active ? pickFolder : undefined}
          />
          <Row
            data-testid="account-files-interval"
            icon={<RefreshCw size={ICON.ui} />}
            title={t("settings.syncInterval")}
            subtitle={t("mobile.syncIntervalValue", { seconds: interval })}
            end={<ChevronRight className="m-chevron" size={ICON.ui} />}
            onClick={pickInterval}
          />
          <Row icon={<Activity size={ICON.ui} />} title={t("cloudAccounts.syncState")} subtitle={state} wrap />
          <Row
            icon={<Pause size={ICON.ui} />}
            title={t("cloudAccounts.pauseSync")}
            info={t("cloudAccounts.pauseSyncHint")}
            // The pause is this phone's own (it never reaches the settings profile).
            deviceOnly={!travelsWithVault(undefined, "mobile")}
            wrap
            controls
            end={<Switch checked={paused} disabled={busy || !on} label={t("cloudAccounts.pauseSync")} onChange={togglePause} testId="account-files-pause" />}
          />
        </RowList>
      </GroupCard>
      {/* Bound to a whole Nextcloud drive (issue 231): said here, never changed by itself. */}
      {davUrl && webDavAddressNeedsFolder(davUrl) && (
        <p className="m-hint">
          <span data-testid="account-files-drive-root">{t("cloudAccounts.driveRootLine")}</span>{" "}
          <InfoTip label={t("cloudAccounts.cloudFolder")} info={t("cloudAccounts.driveRootHint")} testId="account-files-drive-root-info" />
        </p>
      )}
      {/* What "off" means for the other devices, said where it is switched (review finding 4). */}
      <p className="m-hint">
        <span data-testid="account-files-limit">{t("cloudAccounts.filesOffLimitLine")}</span>{" "}
        <InfoTip label={t("cloudAccounts.filesGroup")} info={t("cloudAccounts.filesOffLimit")} testId="account-files-limit-info" />
      </p>
      {drivePicker && active && <DriveDestinationDialog key={vaultId} session={drivePicker} onClose={() => setDrivePicker(null)}
        onSave={async (selected) => {
          // Where the vault was left meanwhile the step says so itself (`closing.stepNotRun`): nothing more to say here.
          try { await changeRemoteFolder(vault, selected.path, selected.id); } catch (error) { if (isStepNoticeError(error)) return; throw error; }
          await reload();
        }} />}
      {folderPick && active && folderPick.forVault === vaultId && (
        <AreaBoundary key={`${vaultId}\n${folderPick.stored.provider}`} area="sheet:cloudFolderPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setFolderPick(null) }}>
        <CloudFolderPickerSheet
          title={t("mobile.changeCloudFolder")}
          // Only an S3 bucket root, as on the desktop's AccountServicePage.
          allowRoot={folderPick.stored.provider === "s3"}
          rootDefault={defaultCloudFolderName(folderPick.stored.provider)}
          // The vault's stored slot, read the way its sync reads it: through
          // the one Microsoft sign-in where the slot keeps no token of its own
          // (review of 2026-12-20, B1; the desktop's AccountServicePage lists
          // with `listSyncFoldersFromSlots` the same way).
          listFolders={(path) => listStoredProviderFolders(folderPick.forVault, path)}
          createFolder={(path) => createStoredProviderFolder(folderPick.forVault, path)}
          onClose={() => setFolderPick(null)}
          onPick={(path) => {
            setFolderPick(null);
            // Not through the render guard alone: a handler of a render that
            // already holds another vault binds nothing.
            if (vault.vaultId !== folderPick.forVault) return;
            void changeRemoteFolder(vault, path).then(reload).catch((e) => { if (!isStepNoticeError(e)) toast.warning(errorText(e)); });
          }}
        />
        </AreaBoundary>
      )}
    </>
  );
}

/* ---------- calendar & tasks ---------- */

type CalendarRow = PimCalendar & { accountId: string; selected: boolean };

function CalendarPart({ pimAccountId, vault }: { pimAccountId: string; vault: MobileVault }) {
  const { t } = useTranslation();
  const [calendars, setCalendars] = useState<CalendarRow[]>([]);
  const [lists, setLists] = useState<{ id: string; name: string; accountId: string; selected: boolean }[]>([]);
  const [colorFor, setColorFor] = useState<CalendarRow | null>(null);
  const [colors, setColors] = useState(() => getMobileSettings().calendarColors);
  // Read at each render: the Calendar page sets it, this page only marks it (E13).
  const defaultCalendar = getMobileSettings().defaultCalendar;
  /** What the last cycle said about this account and its lists, and its provider (for the empty-list hint). */
  const [scope, setScope] = useState<{ account?: string; lists?: string; provider: string }>({ provider: "" });
  /** Why a switched-on list of this account does not reach the notes (issue 172). */
  const [listProblems, setListProblems] = useState<PimSyncProblem[]>([]);
  const taskDbSetting = useTaskDatabaseSetting();
  const reload = useCallback(async () => {
    setCalendars((await listPimCalendars()).filter((calendar) => calendar.accountId === pimAccountId));
    setLists((await listPimTaskLists()).filter((list) => list.accountId === pimAccountId));
    const cache = getPimCache();
    const [account, tasks, rows] = await Promise.all([
      cache?.shownScopeState(pimAccountId, "account").catch(() => null) ?? null,
      cache?.shownScopeState(pimAccountId, "tasklists").catch(() => null) ?? null,
      listPimAccounts().catch(() => []),
    ]);
    setScope({ account: account?.lastError ?? undefined, lists: tasks?.lastError ?? undefined, provider: rows.find((row) => row.id === pimAccountId)?.provider ?? "" });
    setListProblems(taskListProblemsOf((await cache?.listSyncProblems().catch(() => [])) ?? [], pimAccountId));
  }, [pimAccountId]);
  useEffect(() => { void reload(); }, [reload]);
  // The reconcile writes the lines a list carries (issue 172).
  useEffect(() => {
    const onDone = () => void reload();
    window.addEventListener("m-task-sync-done", onDone);
    return () => window.removeEventListener("m-task-sync-done", onDone);
  }, [reload]);

  const toggleCalendar = (calendar: CalendarRow, selected: boolean) => {
    void setPimCalendarSelected(pimAccountId, calendar.id, selected).then(reload);
  };
  const toggleList = (listId: string, selected: boolean) => {
    void setPimTaskListSelected(pimAccountId, listId, selected).then(reload);
  };
  const pickColor = (calendar: CalendarRow, color: string) => {
    const next = withCalendarColor(colors, pimAccountId, calendar.id, color);
    setColors(next);
    setColorFor(null);
    void updateMobileSettings({ calendarColors: next });
  };
  const listState = taskListState({ count: lists.length, listsError: scope.lists, accountError: scope.account });
  const lookAgain = () => { pimSyncNow(); window.setTimeout(() => void reload(), 1500); };
  // A list that waits for a standard task database can get one right here (issue 172).
  const createTaskDb = async () => {
    if (await createStandardTaskDatabase(vault, t)) lookAgain();
  };
  // E13 of the settings plan: the default calendar is set on the Calendar page
  // only; this page marks which of this account's calendars it is.
  const isDefault = (calendar: CalendarRow) => calendarKey(calendar) === defaultCalendar;

  return (
    <>
      <SectionLabel>{t("pim.calendars")}</SectionLabel>
      <GroupCard>
        <RowList>
          {calendars.length === 0 && <Row title={t("cloudAccounts.noCalendarsYet")} />}
          {calendars.map((calendar) => (
            <Row
              key={calendar.id}
              icon={<span className="pv-dot" style={{ color: calendarColor(calendar, colors) || "var(--accent-color)" }} />}
              title={calendar.name}
              subtitle={calendar.readOnly ? t("cloudAccounts.readOnlyCalendar") : isDefault(calendar) ? t("pim.defaultCalendar") : undefined}
              controls
              onClick={() => setColorFor(calendar)}
              end={<Switch checked={calendar.selected} label={calendar.name} onChange={(next) => toggleCalendar(calendar, next)} testId={`account-calendar-${calendar.id}`} />}
            />
          ))}
        </RowList>
      </GroupCard>
      {(scope.provider !== "device" || lists.length > 0) && (
        <>
          <SectionLabel>{t("pim.taskLists")}</SectionLabel>
          {listState === "failed" && (
            <Banner kind="error" actions={<Button size="sm" variant="ghost" onClick={lookAgain}>{t("pim.lookAgain")}</Button>}>
              {t("pim.taskListsFailed")} {scope.lists}
            </Banner>
          )}
          {listState === "unknown" && <p className="m-hint" data-testid="pim-tasklists-unknown">{t("pim.taskListsUnknown")}</p>}
          {listState === "empty" && (
            <>
              <p className="m-hint">
                <span data-testid="pim-tasklists-empty">{t("pim.noTaskLists")}{emptyTaskListHintVisible(scope.provider) && <> {t(emptyTaskListHintKey(scope.provider))}</>}</span>
                {!emptyTaskListHintVisible(scope.provider) && <> <InfoTip label={t("pim.taskLists")} info={t(emptyTaskListHintKey(scope.provider))} testId="pim-tasklists-empty-info" /></>}
              </p>
              <GroupCard>
                <RowList>
                  <Row icon={<RefreshCw className="m-accent" size={ICON.ui} />} title={t("pim.lookAgain")} onClick={lookAgain} />
                </RowList>
              </GroupCard>
            </>
          )}
          {lists.length > 0 && <GroupCard>
            <RowList>
              {lists.map((list) => (
                <Row key={list.id} icon={<ListChecks size={ICON.ui} />} title={list.name} controls
                  end={<Switch checked={list.selected} label={list.name} onChange={(next) => toggleList(list.id, next)} testId={`account-tasklist-${list.id}`} />} />
              ))}
            </RowList>
          </GroupCard>}
          <CalendarSyncNotice problems={withoutTaskDatabaseLines(listProblems)} onRetry={lookAgain} />
          <TaskDatabaseHint vault={vault.vaultId} problems={listProblems} taskDatabase={taskDbSetting} onCreate={() => void createTaskDb()} testId="account-task-db-hint" />
        </>
      )}
      <GroupCard>
        <RowList>
          <Row data-testid="account-calendar-sync" icon={<RefreshCw className="m-accent" size={ICON.ui} />} title={t("cloudAccounts.syncNow")} onClick={() => pimSyncNow()} />
        </RowList>
      </GroupCard>
      {colorFor && (
        <AreaBoundary area="sheet:colorPick" size="dialog" exit={{ label: t("common.close"), onExit: () => setColorFor(null) }}>
        <ColorPickSheet
          value={colors[`${pimAccountId} ${colorFor.id}`] ?? null}
          onPick={(hex) => pickColor(colorFor, hex)}
          onRemove={() => pickColor(colorFor, "")}
          onClose={() => setColorFor(null)}
        />
        </AreaBoundary>
      )}
    </>
  );
}

/* ---------- mail ---------- */

function MailPart({ mailAccountId }: { mailAccountId: string }) {
  const { t } = useTranslation();
  const vaultId = mailVaultId();
  const [account, setAccount] = useState<MailAccountConfig | null>(null);
  const [folders, setFolders] = useState<string[] | null>(null);
  const [sigAddress, setSigAddress] = useState("");
  const [signature, setSignature] = useState("");
  const [senders, setSenders] = useState("");
  const reload = useCallback(async () => {
    if (!vaultId) return;
    setAccount((await listMailAccounts(vaultId)).find((entry) => entry.id === mailAccountId) ?? null);
  }, [vaultId, mailAccountId]);
  useEffect(() => {
    void reload();
    window.addEventListener(MAIL_CHANGED_EVENT, reload);
    return () => window.removeEventListener(MAIL_CHANGED_EVENT, reload);
  }, [reload]);
  useEffect(() => {
    if (!account || !vaultId) return;
    setSenders((account.senders ?? []).join("\n"));
    let alive = true;
    void listMailboxesFor(vaultId, account).then((boxes) => { if (alive) setFolders(boxes.map((box) => box.name)); }).catch(() => { if (alive) setFolders([]); });
    return () => { alive = false; };
  }, [account, vaultId]);
  useEffect(() => {
    if (!account) return;
    setSignature(sigAddress ? (account.signatures?.[normalizeSenderAddress(sigAddress)] ?? "") : (account.signature ?? ""));
  }, [account, sigAddress]);
  if (!account || !vaultId) return null;

  const persist = async (patch: Partial<MailAccountConfig>) => {
    await updateMailAccount(vaultId, account.id, patch);
    await reload();
  };
  /** An emptied per-address signature is REMOVED - the address falls back to the default. */
  const persistSignature = async (text: string) => {
    if (!sigAddress) return persist({ signature: text });
    const key = normalizeSenderAddress(sigAddress);
    const next = { ...(account.signatures ?? {}) };
    if (text.trim()) next[key] = text;
    else delete next[key];
    return persist({ signatures: next });
  };
  const pickAddress = () => {
    void mSelect({
      title: t("mail.signatureAddress"),
      options: [{ value: "", label: t("mail.signatureDefault") }, ...senderOptions(account).map((address) => ({ value: address, label: address }))],
      value: sigAddress,
    }).then((picked) => { if (picked !== null) setSigAddress(picked); });
  };

  return (
    <>
      <SectionLabel>{t("cloudAccounts.mailFolders")}</SectionLabel>
      <GroupCard>
        <RowList>
          <Row title={folders === null ? t("cloudAccounts.checkRunning") : folders.length ? folders.join(" · ") : t("cloudAccounts.mailFoldersUnavailable")} wrap data-testid="account-mail-folders" />
        </RowList>
      </GroupCard>
      <SectionLabel>{t("mail.sendingGroup")}</SectionLabel>
      {senderOptions(account).length > 1 && (
        <GroupCard>
          <RowList>
            <Row
              data-testid="mail-signature-address"
              title={t("mail.signatureAddress")}
              end={<><span className="m-prop-val">{sigAddress || t("mail.signatureDefault")}</span><ChevronRight className="m-chevron" size={ICON.ui} /></>}
              onClick={pickAddress}
            />
          </RowList>
        </GroupCard>
      )}
      <GroupCard><RowList>
        <SettingField label={t("mail.signature")} info={t("mail.signatureHint")}>
          <TextArea rows={4} value={signature} onChange={(e) => setSignature(e.target.value)} onBlur={() => void persistSignature(signature)} data-testid="mail-signature" />
        </SettingField>
      </RowList></GroupCard>
      <GroupCard><RowList>
        <SettingField label={t("mail.senders")} hint={t("mail.sendersEnter")} info={t("mail.sendersHint")}>
          <TextArea rows={3} value={senders} onChange={(e) => setSenders(e.target.value)} onBlur={() => void persist({ senders: senders.split("\n").map((line) => line.trim()).filter(Boolean) })} data-testid="mail-senders" purpose="address" inputMode="email" />
        </SettingField>
      </RowList></GroupCard>
    </>
  );
}
