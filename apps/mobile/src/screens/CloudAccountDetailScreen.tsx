import { useCallback, useEffect, useRef, useState } from "react";
import { notifyMailChanged } from "../services/mail/mailRuntime";
import { devicePermissionKey } from "../services/pim/devicePermission";
import { devicePimAuthorization, devicePimHasReminders, isDevicePimSupported, openDevicePimSettings, type DevicePimStatus } from "../platform/devicePim";
import { useTranslation } from "react-i18next";
import { Activity, CalendarDays, ChevronRight, Folder, KeyRound, ListChecks, LogOut, Mail, Merge, Server, Trash2, User } from "lucide-react";
import { AreaBoundary,
  AccountPasswordChangePanel,
  PLAINVA_DROPBOX_APP_KEY,
  accountSecretOf,
  connectSecretLabelKey,
  type AccessFamily,
  accessLineText,
  accessProblemKey,
  accountMonogram,
  accountPageModel,
  accountStateKey,
  manualMergeCandidates,
  Banner,
  Button,
  cx,
  accountDisplayName,
  familyLabel,
  filesCarrier,
  GroupCard,
  hasStoredAccountGrant,
  ICON,
  isOwnClientRejected,
  passwordServicesOf,
  removeAccountConfirm,
  Row,
  RowList,
  SectionLabel,
  serviceLabel,
  standardAccessAvailable,
  Switch,
  toast,
  type CloudAccountRecord,
  type CloudProviderFamily,
  type CloudServiceId,
  type ServiceCheck,
  confirmEndpointsIn,
  type UnconfirmedEndpoint,
  formatTime,
} from "@plainva/ui";
import { restartSyncIfActive } from "../services/syncService";
import { restartPimAccountAfterLogin } from "../services/pim/pimService";
import { MAIL_CHANGED_EVENT } from "../services/mail/mailRuntime";
import { findAccountCard, loadAccountCards, type AccountCard } from "../services/cloudAccountCards";
import { mobilePasswordChangePorts } from "../services/accountPassword";
import { canUnifyMobileAccount, getAccountLoginStatus, ACCOUNT_LOGIN_STATUS_EVENT, type AccountLoginStatus } from "../services/accountLogin";
import { AccessUnavailableError, beginMobileSignIn, deviceAccess, readDeviceAccess, saveDeviceAccess } from "../services/accountSignIn";
import { connectionFailureToast, toastConnectionFailure } from "../services/connectionToast";
import { devicePlatform } from "../services/devicePlatform";
import { getAccountToken } from "../services/accountBroker";
import { removeMobileAccount, signOutMobileAccountHere } from "../services/accountSignOut";
import { ensureCardRecord, readMobileAccountFacts, setMobileServiceOff, type MobileAccountFacts } from "../services/accountPageFacts";
import { mConfirm, mTargets } from "../services/mobileDialogs";
import { guideMobileAccountRepair } from "../services/accountRepair";
import { loadCloudAccounts } from "../services/cloudAccountsStore";
import { AccountAccessSheet } from "../components/AccountAccessSheet";
import { AccountCheckSheet } from "../components/AccountCheckSheet";
import { AppBar } from "../components/AppBar";
import { errorText } from "@plainva/ui";
import i18n from "@plainva/ui/i18n";

/**
 * One account (plan "Verbinden", V2) - the same five sections in the same
 * order for every provider, as on the desktop: the head with ONE state and at
 * most one button, the services with their switch and the way to this
 * account's settings of each, how this phone signs in, "Check connection",
 * and the end - "Sign out on this device" and "Remove account". What a
 * provider cannot do is missing; it is never placed somewhere else.
 *
 * The model of the page is shared (`accountPageModel`); this screen draws it.
 */

const SERVICE_ICON: Record<CloudServiceId, typeof Folder> = {
  files: Folder,
  calendar: CalendarDays,
  mail: Mail,
};

function Mark({ family }: { family: CloudProviderFamily }) {
  return (
    <span aria-hidden className={`m-acctmark m-acctmark--${family}`}>
      {accountMonogram(family)}
    </span>
  );
}

/** The last check per card in this session, for the line of section 4. */
// The moment of the last check, not its text: shown with the clock the device has when it is drawn (interface plan O2).
const lastChecks = new Map<string, { at: number; ok: boolean }>();

export function CloudAccountDetailScreen({
  accountKey,
  onBack,
  onOpenService,
  onAddService,
  onReconnectVault,
  onAppPassword,
}: {
  accountKey: string;
  onBack: () => void;
  /** Level 3: one service page of THIS account. */
  onOpenService: (card: AccountCard, service: CloudServiceId) => void;
  onAddService: (card: AccountCard, service: CloudServiceId) => void;
  /** Signs a Dropbox vault in again through the provider. */
  onReconnectVault: (vaultId: string) => void;
  /** Gmail through an app password, where Google refuses it (E7). */
  onAppPassword: (card: AccountCard) => void;
}) {
  const { t } = useTranslation();
  const [card, setCard] = useState<AccountCard | null>(null);
  const [unifiable, setUnifiable] = useState(false);
  /** This phone holds a sign-in for the card it could drop. */
  const [signedInHere, setSignedInHere] = useState(false);
  /** The other cards of this provider the person may name "the same account" (E3/E6). */
  const [mergeCandidates, setMergeCandidates] = useState<CloudAccountRecord[]>([]);
  /** Another account that carries this vault's files: this one's files switch stays off. */
  const [filesTakenBy, setFilesTakenBy] = useState<CloudAccountRecord | undefined>();
  const [facts, setFacts] = useState<MobileAccountFacts | null>(null);
  const [ready, setReady] = useState(false);
  const [loginVaultId, setLoginVaultId] = useState<string | null>(null);
  const [loginStatus, setLoginStatus] = useState<AccountLoginStatus | undefined>();
  const [busy, setBusy] = useState(false);
  const loadGeneration = useRef(0);

  const reload = useCallback(() => {
    const turn = ++loadGeneration.current;
    void loadAccountCards()
      .then(async ({ cards }) => {
        const found = findAccountCard(cards, accountKey);
        let unifiable = false, here = false;
        const vaultId = found?.recordVaultId ?? null;
        if (found && vaultId) {
          if (found.record && (found.record.family === "google" || found.record.family === "microsoft")) {
            unifiable = await canUnifyMobileAccount(vaultId, found.record);
            // The grant, not its refresh token: Android's system sign-in holds none.
            here = hasStoredAccountGrant(await getAccountToken(vaultId, found.record.id).catch(() => null));
          } else {
            here = found.family !== "device" && !!found.signIn && found.signIn !== "signin";
          }
        }
        const nextFacts = found && vaultId ? await readMobileAccountFacts(vaultId, found).catch(() => null) : null;
        if (turn !== loadGeneration.current) return;
        const records = vaultId ? await loadCloudAccounts(vaultId).catch(() => []) : [];
        const others = found?.record ? manualMergeCandidates(records, found.record) : [];
        if (turn !== loadGeneration.current) return;
        setCard(found); setReady(true); setUnifiable(unifiable); setSignedInHere(here); setFacts(nextFacts); setMergeCandidates(others);
        setFilesTakenBy(filesCarrier(records, found?.record?.id));
        setLoginVaultId(vaultId);
        setLoginStatus(found?.record && vaultId ? getAccountLoginStatus(vaultId, found.record.id) : undefined);
      })
      .catch(() => {
        if (turn !== loadGeneration.current) return;
        setCard(null);
        setLoginVaultId(null);
        setReady(true);
      });
  }, [accountKey]);

  useEffect(() => {
    const changed = (event: Event) => {
      const status = (event as CustomEvent<AccountLoginStatus>).detail;
      if (status.vaultId === loginVaultId && status.accountId === card?.record?.id) setLoginStatus(status);
    };
    window.addEventListener(ACCOUNT_LOGIN_STATUS_EVENT, changed);
    return () => window.removeEventListener(ACCOUNT_LOGIN_STATUS_EVENT, changed);
  }, [loginVaultId, card?.record?.id]);

  useEffect(() => {
    const token = loadGeneration;
    reload();
    window.addEventListener("m-vaults-changed", reload);
    window.addEventListener("m-pim-changed", reload);
    window.addEventListener(MAIL_CHANGED_EVENT, reload);
    return () => {
      token.current++;
      window.removeEventListener("m-vaults-changed", reload);
      window.removeEventListener("m-pim-changed", reload);
      window.removeEventListener(MAIL_CHANGED_EVENT, reload);
    };
  }, [reload]);

  /** No usable access on this phone for Google/Microsoft: the sheet asks for it, then signs in (Befund 2026-08-20). */
  const [needClient, setNeedClient] = useState<AccessFamily | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [checking, setChecking] = useState(false);
  /** The record the password entry of section 3 writes for - made on demand for a card without one. */
  const [passwordRecord, setPasswordRecord] = useState<CloudAccountRecord | null>(null);

  // The device account's state is the system permission; read when the card shows.
  const [deviceStatus, setDeviceStatus] = useState<DevicePimStatus | null>(null);
  useEffect(() => {
    if (card?.family !== "device" || !isDevicePimSupported()) return;
    let alive = true;
    void devicePimAuthorization().then((st) => { if (alive) setDeviceStatus(st); }).catch(() => undefined);
    return () => { alive = false; };
  }, [card?.family]);

  const oauthFamily = card?.family === "google" || card?.family === "microsoft" ? card.family : null;
  /** The families whose sign-in this phone chooses - Dropbox's app key too (settings plan 2026-10-29, E6). */
  const accessFamily: AccessFamily | null = oauthFamily ?? (card?.family === "dropbox" ? "dropbox" : null);
  const model = card ? accountPageModel({
    family: card.family,
    services: card.services,
    off: card.record?.off,
    signIn: card.signIn,
    // Every provider signs in again from here, as on the desktop: OAuth
    // through the provider, Dropbox through its consent, a password account
    // through its password entry.
    canSignIn: !!loginVaultId && card.family !== "device" && (!oauthFamily || !!card.record),
    signedInHere,
    summaries: facts?.summaries,
    serviceStates: card.serviceStates,
  }) : null;

  /**
   * Which client this phone signs in with, named on the page (plan "Verbinden",
   * V0) - and whether the standard one could take over.
   */
  const [access, setAccess] = useState<{ family: AccessFamily; line: string; standard: boolean } | null>(null);
  const [accessTurn, setAccessTurn] = useState(0);
  useEffect(() => {
    if (!accessFamily) return;
    let alive = true;
    void (async () => {
      const vault = loginVaultId ?? undefined;
      const stored = await readDeviceAccess(accessFamily, vault);
      const resolved = await deviceAccess(accessFamily, vault);
      const env = import.meta.env as unknown as Record<string, unknown>;
      const standard = accessFamily === "dropbox" ? stored?.source === "own" && !!PLAINVA_DROPBOX_APP_KEY : standardAccessAvailable(accessFamily, devicePlatform(), stored, env);
      if (alive) setAccess({ family: accessFamily, line: accessLineText(resolved, (key, options) => t(key, options), accessProblemKey), standard });
    })().catch(() => undefined);
    return () => { alive = false; };
  }, [accessFamily, loginVaultId, accessTurn, t]);
  const standardAvailable = !!access && access.family === card?.family && access.standard;

  /** "Use standard sign-in": this phone's access becomes the standard one, then the card signs in with it. */
  function switchToStandardSignIn() {
    if (!oauthFamily) return;
    void (async () => {
      await saveDeviceAccess(oauthFamily, { source: "plainva" });
      setAccessTurn((turn) => turn + 1);
      signIn();
    })();
  }

  /** The one sign-in for everything a Google or Microsoft card carries (plan E2). */
  function signIn() {
    if (!card?.record || !loginVaultId || !oauthFamily) return;
    void (async () => {
      setSigningIn(true);
      try {
        await beginMobileSignIn(loginVaultId, { family: oauthFamily, cardId: card.record!.id, add: [] });
        setNeedClient(null);
      } catch (e) {
        if (e instanceof AccessUnavailableError) setNeedClient(e.family);
        // A refused own client is not retried: the way on is the standard sign-in.
        else if (isOwnClientRejected(e) && standardAvailable) toast.error(connectionFailureToast(e)[0], { label: t("accountAccess.useStandard"), run: switchToStandardSignIn });
        else toastConnectionFailure(e);
      } finally {
        setSigningIn(false);
      }
    })();
  }

  /**
   * **Confirm address** (F57): the person lets this phone send the stored
   * password to an address without TLS or in a private network; the sync,
   * the calendar and mail start again at once.
   */
  async function confirmAddress(entry: UnconfirmedEndpoint) {
    await confirmEndpointsIn(entry.vaultKey, [entry.endpoint]);
    if (card?.services.includes("files")) await restartSyncIfActive(entry.vaultKey).catch(() => undefined);
    if (card?.pimAccountId) await restartPimAccountAfterLogin(entry.vaultKey, card.pimAccountId).catch(() => undefined);
    if (card?.services.includes("mail")) notifyMailChanged();
    reload();
  }

  /** Section 3's password entry - and "Sign in" of a password account. */
  function openPassword() {
    if (!card || !loginVaultId) return;
    void ensureCardRecord(loginVaultId, card).then(setPasswordRecord).catch((e) => toast.error(errorText(e)));
  }

  /** The head's one button, the same act for every provider. */
  function headSignIn() {
    if (!model) return;
    if (model.access.kind === "oauth") signIn();
    else if (model.access.kind === "appKey") { if (card?.vaultId) onReconnectVault(card.vaultId); }
    else if (model.access.kind === "password" || model.access.kind === "keys") openPassword();
  }

  /** "Sign out on this device" - no confirmation (E2): signing in again undoes it. */
  const signOutHere = () => {
    if (!card || !loginVaultId) return;
    void (async () => {
      setBusy(true);
      try {
        // This phone only: no vault-wide record is written for it (review finding 6).
        await signOutMobileAccountHere(loginVaultId, card.record?.id, card);
        toast.success(t("cloudAccounts.signedOutHere"));
        reload();
      } catch (e) {
        toastConnectionFailure(e);
      } finally {
        setBusy(false);
      }
    })();
  };

  /**
   * E3's fallback on the phone (E6, approved for both shells): two cards of
   * ONE account that cannot be folded automatically, because neither carries
   * a provider-confirmed identity. The person names the other card; the
   * guided repair says what moves before it does anything - the same flow as
   * the desktop's "Same account".
   */
  const mergeManually = () => {
    const target = card?.record;
    if (!target || !loginVaultId || mergeCandidates.length === 0) return;
    void (async () => {
      // The card to fold in is the target of an action (E20), not a value.
      const sourceId = await mTargets({
        title: t("cloudAccounts.mergeManualPick"),
        message: t("cloudAccounts.mergeManualStep"),
        options: mergeCandidates.map((record) => ({ value: record.id, label: accountDisplayName(record) })),
      });
      if (!sourceId) return;
      setBusy(true);
      try {
        const result = await guideMobileAccountRepair(loginVaultId, { accountIds: [sourceId, target.id], targetId: target.id }, (plan) => mConfirm({
          title: t("cloudAccounts.repairConfirmTitle"),
          message: t("cloudAccounts.repairConfirmMessage", {
            target: accountDisplayName(target),
            sources: plan.merges[0].sourceIds.map((id) => { const record = mergeCandidates.find((entry) => entry.id === id); return record ? accountDisplayName(record) : id; }).join(", "),
            services: plan.merges[0].affectedServices.map(serviceLabel).join(" · "),
          }),
          confirmLabel: t("cloudAccounts.repairConfirmAction"),
        }));
        if (result.status === "repaired") {
          toast.success(t("cloudAccounts.repairDone"));
          onBack();
        }
      } catch {
        toast.error(t("cloudAccounts.repairFailed"));
      } finally {
        setBusy(false);
      }
    })();
  };

  /** "Remove account" - always asks, and says what goes and what stays (E2). */
  const removeAccount = () => {
    if (!card || !loginVaultId) return;
    void (async () => {
      const confirm = removeAccountConfirm(card.services);
      const ok = await mConfirm({
        title: t("cloudAccounts.removeConfirmTitle"),
        message: t("cloudAccounts.removeConfirmMsg", {
          account: accountDisplayName(card),
          goes: confirm.goes.map((key) => t(key)).join("; "),
          stays: confirm.stays.map((key) => t(key)).join("; "),
        }),
        confirmLabel: t("cloudAccounts.removeAccount"),
        danger: true,
      });
      if (!ok) return;
      try {
        await removeMobileAccount(loginVaultId, card.record, card);
        onBack();
      } catch (e) {
        toast.error(errorText(e));
      }
    })();
  };

  /** A service switch (E3): a carried service goes off or on for the vault, a missing one is added. */
  const switchService = (service: CloudServiceId, on: boolean) => {
    if (!card || !loginVaultId) return;
    if (on && !card.services.includes(service)) {
      onAddService(card, service);
      return;
    }
    void (async () => {
      setBusy(true);
      try {
        await setMobileServiceOff(loginVaultId, card, service, !on);
        reload();
      } catch (e) {
        toast.error(errorText(e));
      } finally {
        setBusy(false);
      }
    })();
  };

  // An account can disappear while its page is open, and a page saved before
  // an update can name it by a key no card has any more (review 2026-11-18,
  // R2): either way the page goes back to the list, never to an empty page.
  const missing = ready && !card;
  const wentBack = useRef(false);
  useEffect(() => {
    if (!missing || wentBack.current) return;
    wentBack.current = true;
    onBack();
  }, [missing, onBack]);
  if (missing) return null;

  const lastCheck = card ? lastChecks.get(card.key) : undefined;

  return (
    <div className="m-page" data-testid="cloudacct-detail">
      <AppBar onBack={onBack} title={card ? familyLabel(card.family) : t("settings.sectionCloudAccounts")} />
      <div className="m-settings">

      {card && model && (
        <>
          {/* 1 - the head: one state, at most one button. */}
          <SectionLabel>{t("cloudAccounts.accountGroup")}</SectionLabel>
          <GroupCard>
            <RowList>
              <Row
                icon={<Mark family={card.family} />}
                title={familyLabel(card.family)}
                subtitle={card.subtitle ? `${card.label} · ${card.subtitle}` : card.label}
                end={model.head.state ? (
                  <span className={cx("pv-acct-state", `pv-acct-state--${model.head.state}`)} data-testid="cloudacct-state" data-state={model.head.state}>
                    {t(accountStateKey(model.head.state))}
                  </span>
                ) : undefined}
              />
            </RowList>
          </GroupCard>
          {model.head.action && (
            <Button variant="primary" data-testid="cloudacct-signin" disabled={signingIn || busy} onClick={headSignIn}>
              {t(model.head.action.labelKey)}
            </Button>
          )}
          {unifiable && model.head.state === "connected" && <p className="m-hint">{t("cloudAccounts.legacySignIn")}</p>}
          {loginStatus?.message && (
            <Banner kind="warning" rounded actions={<Button size="sm" variant="secondary" disabled={signingIn} onClick={() => signIn()}>{t("cloudAccounts.reconnect")}</Button>}>
              {loginStatus.message}
            </Banner>
          )}

          {/* 2 - the services: switch, one line of state, the way to this account's settings. */}
          <SectionLabel>{t("cloudAccounts.servicesGroup")}</SectionLabel>
          <GroupCard>
            <RowList>
              {model.services.map((row) => {
                const Icon = SERVICE_ICON[row.service];
                const takenElsewhere = row.service === "files" && !row.on && !!filesTakenBy;
                return (
                  <Row
                    key={row.service}
                    data-testid={`cloudacct-service-${row.service}`}
                    data-on={row.on}
                    icon={<Icon size={ICON.ui} />}
                    title={serviceLabel(row.service)}
                    // What a sign-in said about a service stands only while the facts do not say it works:
                    // the line and the check read the same facts (device finding 2026-10-27).
                    subtitle={takenElsewhere && filesTakenBy
                      ? t("cloudAccounts.filesTakenDetail", { account: accountDisplayName(filesTakenBy) })
                      : (card.serviceStates?.[row.service] !== "active" ? loginStatus?.services[row.service] : undefined) ?? row.summary ?? t(row.stateKey)}
                    wrap
                    controls
                    onClick={row.target ? () => onOpenService(card, row.service) : undefined}
                    end={
                      <>
                        <Switch checked={row.on} disabled={busy || !loginVaultId || takenElsewhere} label={serviceLabel(row.service)} onChange={(next) => switchService(row.service, next)} testId={`cloudacct-switch-${row.service}`} />
                        {row.target && <ChevronRight className="m-chevron" size={ICON.ui} />}
                      </>
                    }
                  />
                );
              })}
            </RowList>
          </GroupCard>

          {/* 3 - how this phone signs in: the same place for every provider. */}
          <SectionLabel info={t("cloudAccounts.accessGroupInfo")}>{t("cloudAccounts.accessGroup")}</SectionLabel>
          <GroupCard>
            <RowList>
              {(model.access.kind === "oauth" || model.access.kind === "appKey") && accessFamily && (
                // Dropbox's app key is this phone's choice like the Google and Microsoft client (E6).
                <Row
                  data-testid="cloudacct-access"
                  icon={<KeyRound size={ICON.ui} />}
                  title={t("accountAccess.lineLabel")}
                  subtitle={access?.family === card.family ? access.line : ""}
                  end={<ChevronRight className="m-chevron" size={ICON.ui} />}
                  onClick={() => setNeedClient(accessFamily)}
                />
              )}
              {(model.access.kind === "password" || model.access.kind === "keys") && (
                <>
                  {facts?.server && <Row icon={<Server size={ICON.ui} />} title={t("cloudAccounts.accessServer")} subtitle={facts.server} wrap />}
                  {model.access.kind === "keys"
                    ? facts?.accessKeyId && <Row icon={<User size={ICON.ui} />} title={t("cloudAccounts.accessKeyId")} subtitle={facts.accessKeyId} />
                    : facts?.user && <Row icon={<User size={ICON.ui} />} title={t("cloudAccounts.accessUser")} subtitle={facts.user} />}
                  <Row
                    data-testid="cloudacct-password-change"
                    icon={<KeyRound size={ICON.ui} />}
                    title={t(connectSecretLabelKey(accountSecretOf(card.family, facts?.server) ?? "password"))}
                    subtitle={card.signIn === "signin" ? t("deviceSignIn.needed") : "••••••••"}
                    end={<ChevronRight className="m-chevron" size={ICON.ui} />}
                    onClick={openPassword}
                  />
                  {facts?.unconfirmed.map((entry) => (
                    <Row
                      key={`${entry.vaultKey}|${entry.endpoint}`}
                      data-testid="cloudacct-confirm-address"
                      icon={<Server size={ICON.ui} />}
                      title={t("cloudAccounts.confirmAddress", { address: entry.endpoint })}
                      subtitle={t("cloudAccounts.confirmAddressHint")}
                      wrap
                      end={<Button variant="secondary" size="sm" onClick={() => void confirmAddress(entry)}>{t("cloudAccounts.confirmAddressAction")}</Button>}
                    />
                  ))}
                </>
              )}
              {model.access.kind === "permission" && (
                <>
                  <Row
                    data-testid="cloudacct-device-events"
                    icon={<CalendarDays size={ICON.ui} />}
                    title={t("pim.devicePermissionRow")}
                    subtitle={deviceStatus ? t(devicePermissionKey(deviceStatus.events)) : undefined}
                    end={deviceStatus && deviceStatus.events !== "fullAccess" ? <ChevronRight className="m-chevron" size={ICON.ui} /> : undefined}
                    onClick={deviceStatus && deviceStatus.events !== "fullAccess" ? () => void openDevicePimSettings() : undefined}
                  />
                  {devicePimHasReminders() ? (
                    <Row
                      data-testid="cloudacct-device-reminders"
                      icon={<ListChecks size={ICON.ui} />}
                      title={t("pim.deviceRemindersRow")}
                      subtitle={deviceStatus ? t(devicePermissionKey(deviceStatus.reminders)) : undefined}
                      end={deviceStatus && deviceStatus.reminders !== "fullAccess" ? <ChevronRight className="m-chevron" size={ICON.ui} /> : undefined}
                      onClick={deviceStatus && deviceStatus.reminders !== "fullAccess" ? () => void openDevicePimSettings() : undefined}
                    />
                  ) : (
                    <Row icon={<ListChecks size={ICON.ui} />} title={t("pim.deviceRemindersRow")} subtitle={t("pim.deviceNoRemindersAndroid")} info={t("pim.deviceNoRemindersAndroidInfo")} />
                  )}
                </>
              )}
            </RowList>
          </GroupCard>
          {model.access.kind === "permission" && <p className="m-hint">{t("pim.deviceDualHint")}</p>}
          {passwordRecord && loginVaultId && passwordServicesOf(passwordRecord).length > 0 && (
            <AccountPasswordChangePanel secret={accountSecretOf(card.family, facts?.server) ?? "password"} ports={mobilePasswordChangePorts(loginVaultId, passwordRecord, (status) => { if (status.phase === "complete") reload(); })} />
          )}

          {/* 4 - check connection: one row per service, the action that helps. */}
          {model.check && loginVaultId && (
            <>
              {/* The explanations of action rows stand at their group heading: a row
                  that acts is tapped anywhere, an info button inside it would
                  take the tap (and the desktop puts them at the card too). */}
              <SectionLabel info={t("cloudAccounts.checkHint")}>{t("cloudAccounts.checkConnection")}</SectionLabel>
              <GroupCard>
                <RowList>
                  <Row
                    data-testid="cloudacct-check-open"
                    icon={<Activity className="m-accent" size={ICON.ui} />}
                    title={t("cloudAccounts.checkConnection")}
                    subtitle={lastCheck ? `${t("cloudAccounts.checkLast", { time: formatTime(lastCheck.at, { language: i18n.language }) })} · ${t(lastCheck.ok ? "cloudAccounts.checkAllOk" : "cloudAccounts.checkSomeFailed")}` : undefined}
                    end={<ChevronRight className="m-chevron" size={ICON.ui} />}
                    onClick={() => setChecking(true)}
                  />
                </RowList>
              </GroupCard>
            </>
          )}
          {checking && loginVaultId && (
            <AreaBoundary area="sheet:accountCheck" size="dialog" exit={{ label: t("common.close"), onExit: () => setChecking(false) }}>
            <AccountCheckSheet
              vaultId={loginVaultId}
              record={card.record}
              card={card}
              canSignIn={!!model.head.action || model.access.kind !== "permission"}
              standardAvailable={standardAvailable}
              onUseStandard={() => { setChecking(false); switchToStandardSignIn(); }}
              serviceLabel={serviceLabel}
              onSignInAgain={() => { setChecking(false); headSignIn(); }}
              onAppPassword={() => { setChecking(false); onAppPassword(card); }}
              onOpenService={(service) => { setChecking(false); onOpenService(card, service); }}
              onChecked={(rows: ServiceCheck[]) => { lastChecks.set(card.key, { at: Date.now(), ok: rows.every((row) => row.state === "ok") }); }}
              onClose={() => setChecking(false)}
            />
            </AreaBoundary>
          )}

          {/* E3's fallback, as on the desktop (E6): only where another card of the
              same provider can be named - under "Advanced", BEFORE the end
              (appendix 3.1 B2, move 24). */}
          {card.record && mergeCandidates.length > 0 && (
            <>
              <SectionLabel info={t("cloudAccounts.mergeManualHint")}>{t("cloudAccounts.advancedGroup")}</SectionLabel>
              <GroupCard>
                <RowList>
                  <Row
                    data-testid="cloudacct-merge-manual"
                    icon={<Merge size={ICON.ui} />}
                    title={t("cloudAccounts.mergeManualGroup")}
                    subtitle={t("cloudAccounts.mergeManualStep")}
                    wrap
                    disabled={busy}
                    end={<ChevronRight className="m-chevron" size={ICON.ui} />}
                    onClick={mergeManually}
                  />
                </RowList>
              </GroupCard>
            </>
          )}

          {/* 5 - the end: sign out here, or remove from the vault. The line under
              the card says the difference, as on the desktop (appendix 3.1 B5);
              what signing out leaves in place stands behind the heading's info. */}
          <SectionLabel info={t("cloudAccounts.signOutHereHint")}>{t("cloudAccounts.endGroup")}</SectionLabel>
          <GroupCard>
            <RowList>
              {model.end.signOut && (
                <Row
                  data-testid="cloudacct-signout"
                  icon={<LogOut size={ICON.ui} />}
                  title={t("cloudAccounts.signOutHere")}
                  disabled={busy || signingIn}
                  onClick={signOutHere}
                />
              )}
              <Row
                data-testid="cloudacct-remove"
                icon={<Trash2 className="m-danger" size={ICON.ui} />}
                title={<span className="m-danger">{t("cloudAccounts.removeAccount")}</span>}
                // The device's own calendars stay with the device; only the connection goes.
                subtitle={card.family === "device" ? t("pim.deviceRemoveNote") : undefined}
                wrap
                disabled={busy}
                onClick={removeAccount}
              />
            </RowList>
          </GroupCard>
          {card.family !== "device" && <p className="m-hint" data-testid="cloudacct-end-hint">{t("cloudAccounts.endHint")}</p>}
        </>
      )}
    </div>

      {needClient && (
        <AreaBoundary area="sheet:accountAccess" size="dialog" exit={{ label: t("common.close"), onExit: () => setNeedClient(null) }}>
        <AccountAccessSheet
          family={needClient}
          onCancel={() => setNeedClient(null)}
          onSaved={() => {
            const saved = needClient;
            setNeedClient(null);
            setAccessTurn((turn) => turn + 1);
            // Dropbox signs in again through its consent, with the key just chosen.
            if (saved === "dropbox") { if (card?.vaultId) onReconnectVault(card.vaultId); } else signIn();
          }}
        />
        </AreaBoundary>
      )}
      </div>
  );
}
