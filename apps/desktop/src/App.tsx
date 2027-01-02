import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { announceCredentials } from "./services/credentialsAnnouncement";
import { useTranslation } from "react-i18next";
import { getSettingsStore } from "./services/settingsStore";
import { useApp } from "./contexts/AppContext";
import { useWindowTitle } from "./services/windowTitle";
import { useVaultLabels } from "./services/vaultNames";
import { useVaultWeekStart } from "./services/weekStartVault";
import { useVault, okfPromptDismissedKey, type SyncProviderId } from "./contexts/VaultContext";
import { captureSyncErrorSnapshot, isSyncAuthenticationError, useDisplaySyncStatus, type SyncErrorSnapshot } from "./services/syncStatusStore";
import { scanVaultOkf, pendingOkfRun } from "./services/okfConversion";
import { AlertTriangle } from "lucide-react";
import { AreaBoundary, Button, EndpointConfirmBlock, ICON, migrateLegacyBarLayouts, Modal, toast, useEndpointConfirmation, useStableHandler, formatDateTime } from "@plainva/ui";
// The import wizard loads when it opens (performance plan L5).
const ImportWizardModal = deferredPart(() => import("./components/import/ImportWizardModal").then((m) => m.ImportWizardModal));
import { setNoteLinksVaultLoading } from "@plainva/ui";
import { requestAiSettingsIntent, type AiSettingsIntent } from "@plainva/ui";
import { WorkspaceActivationOverlay } from "./components/security/WorkspaceActivationOverlay";
import { appConfirm } from "./services/appDialogs";
import { IndexMdModal } from "./components/IndexMdModal";
import { WindowChromeStrip } from "./components/WindowControls";
import { WhatsNewModal } from "./components/whatsNew/WhatsNewModal";
import { getAppVersion, markWhatsNewSeen, readWhatsNewSeenVersion, requestWelcomeOnNextStart, shouldShowWhatsNew, takeReleaseDialogSlot, takeWelcomeRequest } from "./services/whatsNew";
import { scheduleStartupUpdateCheck } from "./services/appUpdate";
import { SplashScreen } from "./components/SplashScreen";
import {
  captureCurrentDesktopSnapshot,
  loadDesktopStartupSnapshot,
  loadLastDesktopVaultPath,
  saveDesktopStartupSnapshot,
} from "./services/startupSnapshot";
import { onBeforeLeaving } from "./services/beforeLeaving";
import { getRestoreWindowsSetting, listAuxWindows, restoreAuxWindows, setOwnerOpenContents } from "./services/windowManager";
import { AppShell } from "./AppShell";
import type { ShellCapabilities } from "./shellCapabilities";
import { deferredPart } from "./lib/deferredParts";
import i18n from "@plainva/ui/i18n";
// Rarely-shown surfaces load lazily (P2.9): none of these are needed to paint
// the first frame, and each becomes its own chunk that only ever downloads
// when the user opens it.
const SettingsModal = deferredPart(() => import("./components/SettingsModal").then((m) => m.SettingsModal));
const OkfConversionModal = deferredPart(() => import("./components/OkfConversionModal").then((m) => m.OkfConversionModal));

/**
 * The central window (multi-window P0; shell split out in stage C0).
 *
 * What is left here is what only the owner may do: the surfaces that start
 * background services, bind credentials, or write across the whole vault —
 * settings, the OKF conversion, index.md management, the import wizard, the
 * release dialogs, and the sync-error dialog. Everything a window DRAWS lives
 * in `AppShell`, which a full second window renders too.
 *
 * The shell reaches these through an explicit `ShellCapabilities` object
 * rather than a `mode` flag: a flag would spread `if (owner)` across thirty
 * call sites, while an object forces every surface to NAME the thing it
 * depends on — and makes the client's list of what it cannot do readable in
 * one place (`FullApp`).
 */
function App() {
  const { t } = useTranslation();
  const {
    vaultPath, loadingPath, loadingProgress, isLoading,
    openVault, closeVault, recentVaults,
    vaultAdapter, queryService, syncWorker, resetConnectionEncryption,
  } = useVault();
  const { heldVaults, isBooting, shownVault, recentVaults: appRecentVaults } = useApp();

  // The central window is a workplace too: with a second vault open, its
  // taskbar entry says which one it is (stage D).
  useWindowTitle({ vaultPath, vaultCount: heldVaults.length });
  // The week start of the vault this window shows (decision E4).
  useVaultWeekStart(vaultPath);
  // A note link that arrived waits while a vault loads; once the start is over
  // — a vault shown or the splash without one — its minute runs (F2).
  useEffect(() => setNoteLinksVaultLoading(isBooting || isLoading), [isBooting, isLoading]);

  const [showSettings, setShowSettings] = useState(false);
  // Deep link from the splash's online-vault chooser: open Settings with the
  // picked sync provider preselected once the vault has loaded. `area` (added
  // with the pages redesign) picks WHICH vault settings page opens — e.g. the
  // backup-error chip lands on Backup, the mail/calendar empty states on PIM.
  const [settingsInitialProvider, setSettingsInitialProvider] = useState<string | null>(null);
  const [settingsInitialArea, setSettingsInitialArea] = useState<string | null>(null);
  // accountId (D2): the reauth offers name the account they are about, and the
  // settings land on ITS detail page — the only place with the button.
  const [settingsInitialAccountId, setSettingsInitialAccountId] = useState<string | null>(null);
  // connect (settings plan 2026-10-29, E7): the calendar's and the mail's way in
  // opens the connect assistant with their service ticked.
  const [settingsInitialConnect, setSettingsInitialConnect] = useState<"calendar" | "mail" | "files" | null>(null);
  const openSettings = useCallback((opts?: { provider?: string; area?: string; accountId?: string; connect?: "calendar" | "mail" | "files" }) => {
    setSettingsInitialConnect(opts?.connect ?? null);
    setSettingsInitialProvider(opts?.provider ?? null);
    setSettingsInitialArea(opts?.area ?? null);
    setSettingsInitialAccountId(opts?.accountId ?? null);
    setShowSettings(true);
  }, []);
  useEffect(() => {
    const onOpenSyncSettings = (e: Event) => {
      const provider = (e as CustomEvent).detail?.provider;
      const area = (e as CustomEvent).detail?.area;
      const accountId = (e as CustomEvent).detail?.accountId;
      const connect = (e as CustomEvent).detail?.connect;
      // Another window's AI notice asked for one dialog of the AI page (C12): the page takes it from here.
      const aiIntent = (e as CustomEvent).detail?.aiIntent as AiSettingsIntent | undefined;
      if (aiIntent && typeof aiIntent === "object") requestAiSettingsIntent(aiIntent);
      openSettings({
        connect: connect === "calendar" || connect === "mail" || connect === "files" ? connect : undefined,
        provider: typeof provider === "string" ? provider : undefined,
        area: typeof area === "string" ? area : undefined,
        accountId: typeof accountId === "string" ? accountId : undefined,
      });
    };
    window.addEventListener("plainva-open-sync-settings", onOpenSyncSettings);
    return () => window.removeEventListener("plainva-open-sync-settings", onOpenSyncSettings);
  }, [openSettings]);
  // Arrangements that predate the shared bar model (rail order in the settings
  // store, sidebar orders in localStorage) become bar layouts on first sight.
  // Idempotent: it only writes where nothing is stored yet.
  useEffect(() => {
    void migrateLegacyBarLayouts(vaultPath);
  }, [vaultPath]);
  const [showOkfWizard, setShowOkfWizard] = useState(false);
  const [showIndexManager, setShowIndexManager] = useState(false);
  // .CONFLICT copies listed in the sync-error dialog (P3.11 "Sync-Dialog"
  // entry point): looked up from the index whenever the dialog opens.
  const [dialogConflicts, setDialogConflicts] = useState<string[]>([]);
  // "Was ist OKF?" — on demand only (E2). It used to open BY ITSELF once per
  // vault, for every vault, whether or not anything was wrong: four sections of
  // explanation in front of someone who had just come to write. The explaining
  // now lives in the handbook and behind the settings button; what remains
  // automatic is the one thing that is actionable — an offer to convert, and
  // only when there is something to convert.
  const okfPromptCheckedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!vaultPath || isLoading || !vaultAdapter || !queryService) return;
    if (okfPromptCheckedRef.current === vaultPath) return;
    okfPromptCheckedRef.current = vaultPath;
    void (async () => {
      try {
        // An interrupted conversion comes first — and instead of the offer,
        // never on top of it. It leaves a vault where some notes carry the OKF
        // fields and some do not, with nothing on screen saying so; the offer
        // to convert would be the wrong sentence for that state, and two
        // toasts about the same subject teach people to dismiss both.
        //
        // A persistent toast rather than a dialog, because that is what this
        // shell does with OKF: the automatic explain-modal was deliberately
        // removed and replaced by a toast with a button. The phone shows a
        // sheet for the same thing — different shell, same three ways out:
        // take a look, or decide later by dismissing it. The journal stays
        // until the run is finished or undone, so declining is not forgetting.
        const open = await pendingOkfRun({ vaultPath, queryService, adapter: vaultAdapter }).catch(() => null);
        if (open) {
          toast.progress(
            t("okf.recoveryBody", { started: formatDateTime(open.journal.startedAt, { language: i18n.language }) }),
            { label: t("okf.recoveryOpen"), run: () => setShowOkfWizard(true) }
          );
          return;
        }
        const store = await getSettingsStore();
        if (await store.get<boolean>(okfPromptDismissedKey(vaultPath))) return;
        const scan = await scanVaultOkf({ vaultPath, queryService, adapter: vaultAdapter });
        // Nothing to offer: say nothing. A vault that already conforms — every
        // vault Plainva created itself — never hears about OKF unasked.
        if (scan.violations.length === 0) {
          await store.set(okfPromptDismissedKey(vaultPath), true);
          await store.save();
          return;
        }
        // A toast, not a dialog: it does not stand between the user and their
        // notes, and its action leads to where the conversion lives anyway —
        // Maintenance › OKF format since the settings plan of 2026-10-29.
        // The settings section keeps showing the offer while violations exist.
        toast.info(t("okf.openPromptMsg", { count: scan.violations.length }), {
          label: t("okf.openPromptAction"),
          run: () =>
            window.dispatchEvent(
              new CustomEvent("plainva-open-sync-settings", { detail: { area: "maintenance" } })
            ),
        });
        await store.set(okfPromptDismissedKey(vaultPath), true);
        await store.save();
      } catch (e) {
        console.warn("[App] OKF vault-open check failed", e);
      }
    })();
  }, [vaultPath, isLoading, vaultAdapter, queryService, t]);
  const [showErrorModal, setShowErrorModal] = useState(false);
  const [syncErrorSnapshot, setSyncErrorSnapshot] = useState<SyncErrorSnapshot | null>(null);
  const openSyncError = useCallback(() => {
    setSyncErrorSnapshot(captureSyncErrorSnapshot(vaultPath));
    setShowErrorModal(true);
  }, [vaultPath]);
  // Fill the dialog's conflict rows from the index whenever it opens (P3.11).
  useEffect(() => {
    if (!showErrorModal || !queryService) {
      setDialogConflicts([]);
      return;
    }
    let alive = true;
    Promise.all([queryService.db
      .query<{ path: string }>(`SELECT path FROM files WHERE path LIKE ? ORDER BY path LIMIT 5`, ["%.CONFLICT-%"]), vaultAdapter?.listConflictSessions?.() ?? Promise.resolve([])])
      .then(([rows, sessions]) => { if (alive) setDialogConflicts([...new Set([...sessions.map(s => s.workingCopyPath), ...rows.map((r) => r.path)])].slice(0, 5)); })
      .catch(() => { if (alive) setDialogConflicts([]); });
    return () => { alive = false; };
  }, [showErrorModal, queryService, vaultAdapter]);
  // The status bar's "Offline" button routes here: same error dialog as the
  // vault-switcher warning triangle.
  useEffect(() => {
    const onShowSyncError = () => openSyncError();
    window.addEventListener("plainva-show-sync-error", onShowSyncError);
    return () => window.removeEventListener("plainva-show-sync-error", onShowSyncError);
  }, [openSyncError]);
  const [showImportWizard, setShowImportWizard] = useState(false);
  const [showWhatsNew, setShowWhatsNew] = useState(false);
  const [showFirstRun, setShowFirstRun] = useState(false);
  useEffect(() => {
    const onOpenImport = () => setShowImportWizard(true);
    const onShowWhatsNew = () => setShowWhatsNew(true);
    window.addEventListener("plainva-open-import-wizard", onOpenImport);
    window.addEventListener("plainva-show-whats-new", onShowWhatsNew);
    return () => {
      window.removeEventListener("plainva-open-import-wizard", onOpenImport);
      window.removeEventListener("plainva-show-whats-new", onShowWhatsNew);
    };
  }, []);
  // After an update, show existing users what changed; show newcomers a short
  // welcome instead. Both write the same marker, so neither reappears.
  // Runs once per app start, before any vault is required.
  useEffect(() => {
    // Module-level on purpose, and gated on the boot being over.
    //
    // Both halves are stage D. `App` now lives under a `VaultProvider` keyed by
    // the shown vault, so it REMOUNTS when that vault changes - including the
    // null -> vault step of an ordinary start. A component-local ref therefore
    // no longer means "once per app start", it means "once per mount", and the
    // dialog came back on every vault switch. And the branch below needs to
    // know whether this start has a vault at all, which is only true once the
    // boot has read the stored list - before that every start looked like a
    // first run.
    if (isBooting || !takeReleaseDialogSlot()) return;

    // The slot is the only guard on purpose. There used to be a `cancelled`
    // flag set from the cleanup as well, and under StrictMode the two cancelled
    // each other out: the first pass took the slot and started the read, the
    // cleanup set `cancelled`, the second pass returned at the slot — so the
    // resolved read always found `cancelled` and NEITHER dialog ever appeared
    // in dev or in any E2E. Production has no StrictMode, which is why the
    // dialogs worked there and this stayed invisible.
    void (async () => {
      // "Show the welcome again" from the settings arms it for exactly one
      // start without an open vault — which is the only place it can appear.
      if (await takeWelcomeRequest()) {
        if (!vaultPath && !showSnapshotOverlay) {
          setShowFirstRun(true);
          return;
        }
        // A vault opened automatically, so the splash never shows. Re-arm and
        // stay quiet rather than dropping the request on the floor.
        await requestWelcomeOnNextStart();
      }

      const [seen, version] = await Promise.all([readWhatsNewSeenVersion(), getAppVersion()]);
      if (!shouldShowWhatsNew(seen, version)) return;

      // No marker AND no vault history means this is a first run, not an update.
      // The app-level answer, not the vault-level one: `shownVault` is set the
      // moment the boot decides to auto-open, while `vaultPath` only follows
      // once that vault has finished loading.
      const isFirstRun = !seen && appRecentVaults.length === 0 && !shownVault;
      if (isFirstRun) setShowFirstRun(true);
      else setShowWhatsNew(true);
    })();
    // Intentionally start-only: the values are read once, after the boot has
    // settled, and the module-level flag keeps it at once per app start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isBooting]);

  const dismissReleaseDialog = useStableHandler(async () => {
    setShowWhatsNew(false);
    setShowFirstRun(false);
    void markWhatsNewSeen(await getAppVersion());
  });

  // Quiet startup update check (P3.8): one toast if a release is available;
  // failures (no feed yet, offline, dev build) stay silent. Opt-out lives in
  // the settings ("Updates" section).
  useEffect(() => {
    scheduleStartupUpdateCheck();
  }, []);

  /**
   * Put yesterday's windows back (multi-window P4, E5).
   *
   * Once per vault and only while none are open: the restore reads a stored
   * list, so running it twice would open every window twice. A window whose
   * saved position no longer lands on a monitor keeps its size and loses its
   * position — better placed by the OS than restored out of reach.
   */
  const restoredFor = useRef<string | null>(null);
  useEffect(() => {
    if (!vaultPath || isLoading) return;
    if (restoredFor.current === vaultPath) return;
    restoredFor.current = vaultPath;
    void (async () => {
      try {
        if (!(await getRestoreWindowsSetting())) return;
        if (listAuxWindows().some((w) => w.vaultPath === vaultPath)) return;
        await restoreAuxWindows(vaultPath);
      } catch (e) {
        // No backend, or a window that would not come up: the app is usable
        // without its extra windows, so this never blocks the start.
        console.warn("[App] could not restore the auxiliary windows", e);
      }
    })();
  }, [vaultPath, isLoading]);

  const openImport = useCallback(() => setShowImportWizard(true), []);
  // Memoised: the shell passes these into effects, and a fresh object on every
  // render would re-run them — exactly the fan-out the 2026-07-08 typing-lag
  // fix removed.
  const capabilities = useMemo<ShellCapabilities>(() => ({
    openSettings,
    openSyncError,
    openImport,
    reportOpenContents: setOwnerOpenContents,
    closeVault,
    openVault,
    recentVaults,
  }), [openSettings, openSyncError, openImport, closeVault, openVault, recentVaults]);

  // Show the vault being loaded (loadingPath), not the one we're leaving (vaultPath
  // stays set until the new vault finishes loading) — by the name it goes by.
  const loadingTarget = loadingPath ?? vaultPath ?? (isBooting ? loadLastDesktopVaultPath() : null);
  const loadingVaultLabel = useVaultLabels([loadingTarget]);

  // Capture a lightweight UI/data snapshot when leaving so the next launch can
  // render the left-off state immediately while the vault & sync load.
  useEffect(() => {
    if (!vaultPath || isLoading) return;
    const label = loadingVaultLabel(vaultPath) ?? "";
    const persist = () => {
      saveDesktopStartupSnapshot(captureCurrentDesktopSnapshot(vaultPath, label));
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") persist();
    };
    const offBeforeLeaving = onBeforeLeaving(async () => {
      persist();
    });
    window.addEventListener("beforeunload", persist);
    window.addEventListener("pagehide", persist);
    window.addEventListener("blur", persist);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      persist();
      offBeforeLeaving();
      window.removeEventListener("beforeunload", persist);
      window.removeEventListener("pagehide", persist);
      window.removeEventListener("blur", persist);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [vaultPath, isLoading, loadingVaultLabel]);

  const startupSnapshot = loadDesktopStartupSnapshot(loadingTarget);
  const [shellHydrated, setShellHydrated] = useState(false);

  // Keep the snapshot overlay on top while AppShell mounts and hydrates its
  // inner views underneath, then swap atomically so no partial loading is seen.
  useEffect(() => {
    if (isLoading || !vaultPath || !startupSnapshot) {
      setShellHydrated(false);
      return;
    }
    const timer = window.setTimeout(() => {
      requestAnimationFrame(() => setShellHydrated(true));
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [isLoading, vaultPath, Boolean(startupSnapshot)]);

  const showSnapshotOverlay = Boolean(startupSnapshot) && (isBooting || isLoading || !vaultPath || !shellHydrated);

  if (isLoading && !startupSnapshot) {
    const loadingVaultName = loadingTarget ? loadingVaultLabel(loadingTarget) : null;
    return (
      <div style={{ position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", height: "100vh", background: "var(--bg-primary)", color: "var(--text-main)" }}>
        {/* No regular title bar while loading — keep the window movable/closable. */}
        <WindowChromeStrip />
        <p style={{ fontSize: "var(--text-lg)", fontWeight: 500, margin: 0 }}>
          {loadingVaultName ? t("splash.loadingVault", { name: loadingVaultName }) : t("splash.initializing")}
        </p>
        {/* Fixed-width block: the (path-bearing) message is one ellipsized line
            and the bar spans the container, so nothing jumps with path length. */}
        <div style={{ margin: '1rem 0', width: 'min(480px, 80vw)' }}>
          <p
            style={{ margin: 0, height: '1.45em', lineHeight: '1.45em', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}
            data-tip={loadingProgress?.message}
          >
            {loadingProgress?.message ?? ''}
          </p>
          <div style={{ width: '100%', height: '4px', background: 'var(--bg-hover)', marginTop: '0.5rem', borderRadius: 'var(--radius-pill)', overflow: 'hidden' }}>
            {loadingProgress ? (
              <div style={{
                width: `${(loadingProgress.current / Math.max(1, loadingProgress.total)) * 100}%`,
                height: '100%',
                background: 'var(--accent-color)',
                borderRadius: 'var(--radius-pill)',
                transition: 'width var(--dur-2) var(--ease-1)'
              }} />
            ) : (
              <div className="indeterminate-progress" style={{
                height: '100%',
                background: 'var(--accent-color)',
                borderRadius: 'var(--radius-pill)'
              }} />
            )}
          </div>
        </div>

        <button
          onClick={closeVault}
          className="pv-btn pv-btn--danger-soft"
          style={{ marginTop: '2rem' }}
        >
          {t("splash.cancelLoad")}
        </button>
      </div>
    );
  }

  if (!vaultPath && !showSnapshotOverlay) {
    // The release dialogs render here too: a first run and the first start
    // after an update both land on the splash, before any vault is open.
    // The welcome is passed INTO the splash: its three actions are the splash's
    // own flows (open / new / import), and it can only ever appear here — a
    // first run is by definition a start without a vault.
    return (
      <>
        <SplashScreen showFirstRun={showFirstRun} onFirstRunDismiss={dismissReleaseDialog} />
        {showWhatsNew && <AreaBoundary area="dialog:whatsNew" size="dialog" exit={{ label: t("common.close"), onExit: dismissReleaseDialog }}><WhatsNewModal onClose={dismissReleaseDialog} /></AreaBoundary>}
      </>
    );
  }

  return (
    <>
      {showSnapshotOverlay && startupSnapshot && (
        <div style={{ position: "fixed", inset: 0, zIndex: 9000, display: "flex", flexDirection: "column", height: "100vh", background: "var(--bg-primary)", color: "var(--text-main)", overflow: "hidden" }}>
          {startupSnapshot.styles && <style>{startupSnapshot.styles}</style>}
          {startupSnapshot.activeHtml ? (
            <div
              style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", pointerEvents: "none" }}
              dangerouslySetInnerHTML={{ __html: startupSnapshot.activeHtml }}
            />
          ) : (
            <>
              <WindowChromeStrip />
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "0.75rem 1.25rem 0.75rem 5.25rem", borderBottom: "1px solid var(--border-subtle, rgba(128,128,128,0.18))" }}>
                <span style={{ fontSize: "var(--text-sm)", fontWeight: 600, opacity: 0.85 }}>
                  {startupSnapshot.vaultName || (loadingTarget ? loadingVaultLabel(loadingTarget) : null) || t("common.appName", { defaultValue: "Plainva" })}
                </span>
                {startupSnapshot.activeTabTitle && (
                  <span style={{ fontSize: "var(--text-sm)", opacity: 0.65, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "60vw" }}>
                    {startupSnapshot.activeTabTitle}
                  </span>
                )}
              </div>
              <div style={{ flex: 1, padding: "2rem 3rem", maxWidth: "780px", width: "100%", margin: "0 auto", overflow: "hidden" }}>
                {startupSnapshot.activeTabTitle && (
                  <h1 style={{ fontSize: "1.5rem", fontWeight: 600, margin: "0 0 1rem 0" }}>
                    {startupSnapshot.activeTabTitle}
                  </h1>
                )}
                {startupSnapshot.activeNotePreview && (
                  <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.6, fontSize: "var(--text-base)", color: "var(--text-main)" }}>
                    {startupSnapshot.activeNotePreview}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}
      {!isLoading && vaultPath && (
      <div style={showSnapshotOverlay ? { opacity: 0, pointerEvents: "none" } : undefined}>
      <AppShell capabilities={capabilities}>
      {/* Lazy modal chunks (P2.9): mounted conditionally, so the Suspense
          fallback is never visible longer than the chunk download. */}
      {/* Above the settings, not inside them: a running conversion must stay
          visible while the user navigates or closes the settings (K8). */}
      <AreaBoundary area="dialog:workspaceActivation" size="dialog"><WorkspaceActivationOverlay /></AreaBoundary>
      <Suspense fallback={null}>
        {showSettings && <AreaBoundary area="dialog:settings" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowSettings(false) }}><SettingsModal initialProvider={settingsInitialProvider ?? undefined} initialArea={settingsInitialArea ?? undefined} initialAccountId={settingsInitialAccountId ?? undefined} initialConnect={settingsInitialConnect ?? undefined} onClose={() => { setShowSettings(false); setSettingsInitialProvider(null); setSettingsInitialArea(null); setSettingsInitialAccountId(null); setSettingsInitialConnect(null); }} /></AreaBoundary>}
        {showOkfWizard && (
          <AreaBoundary area="dialog:okfConversion" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowOkfWizard(false) }}>
          <OkfConversionModal
            onClose={() => setShowOkfWizard(false)}
            onOpenIndexManager={() => setShowIndexManager(true)}
          />
          </AreaBoundary>
        )}
        {showIndexManager && <AreaBoundary area="dialog:indexManager" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowIndexManager(false) }}><IndexMdModal onClose={() => setShowIndexManager(false)} /></AreaBoundary>}
      </Suspense>
      {showErrorModal && (
        <AreaBoundary area="dialog:syncError" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowErrorModal(false) }}>
        <SyncErrorDialog
          dialogConflicts={dialogConflicts}
          error={syncErrorSnapshot}
          onClose={() => setShowErrorModal(false)}
          // The resolve dialog lives in the shell (it has to close the tabs of
          // the copy it merges), so this asks for it the same way the tree and
          // the editor banner do rather than reaching across.
          onResolveConflict={(p) => { setShowErrorModal(false); window.dispatchEvent(new CustomEvent("plainva-resolve-conflict", { detail: { path: p } })); }}
          onOpenSettings={(provider, accountId) => { setShowErrorModal(false); openSettings(accountId ? { accountId } : { provider: provider ?? undefined }); }}
          onRetry={() => syncWorker?.retryFailed()}
          onResetEncryption={resetConnectionEncryption}
        />
        </AreaBoundary>
      )}
      {showImportWizard && <AreaBoundary area="dialog:import" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowImportWizard(false) }}><Suspense fallback={null}><ImportWizardModal targetVaultPath={vaultPath || ""} onClose={() => setShowImportWizard(false)} /></Suspense></AreaBoundary>}
      {showWhatsNew && <AreaBoundary area="dialog:whatsNew" size="dialog" exit={{ label: t("common.close"), onExit: dismissReleaseDialog }}><WhatsNewModal onClose={dismissReleaseDialog} /></AreaBoundary>}
    </AppShell>
      </div>
      )}
    </>
  );
}

/**
 * The vault's file address waits for this device's confirmation (F57): the
 * dialog asks it instead of "Sign in", and the sync starts again on
 * **Confirm** (review of F57, O3).
 */
function SyncConfirmAddress({ vaultPath, endpoint, onConfirmed }: { vaultPath: string | null; endpoint: string; onConfirmed: () => void }) {
  const confirmation = useEndpointConfirmation(vaultPath ? [{ vaultKey: vaultPath, endpoint }] : [], useCallback(() => {
    announceCredentials(false);
    onConfirmed();
  }, [onConfirmed]));
  return <EndpointConfirmBlock confirmation={confirmation} testId="sync-error-confirm-address" />;
}

/**
 * Sync-error dialog, extracted as a leaf (2026-07-06 fix) so it can read the
 * error message/provider from the store WITHOUT App subscribing at the top
 * level. Mounted only while open, so its per-cycle re-render never reaches the
 * editor.
 */
function SyncErrorDialog({
  dialogConflicts,
  error,
  onClose,
  onResolveConflict,
  onOpenSettings,
  onRetry,
  onResetEncryption,
}: {
  dialogConflicts: string[];
  error: SyncErrorSnapshot | null;
  onClose: () => void;
  onResolveConflict: (path: string) => void;
  /** With an account: its page, where it signs in on this device (third review, finding 3). */
  onOpenSettings: (provider: SyncProviderId | null, accountId?: string) => void;
  onRetry: () => void;
  onResetEncryption: () => Promise<void>;
}) {
  const { t } = useTranslation();
  const { vaultPath } = useVault();
  const { status } = useDisplaySyncStatus(vaultPath);
  const message = error?.message || t("sync.unknownError", { defaultValue: "Unbekannter Fehler aufgetreten." });
  // Stated wins over guessed: the worker's raw provider texts still go through
  // the regex, but a failure that KNOWS it needs a sign-in says so (P3).
  const authError = error?.authRecoverable ?? isSyncAuthenticationError(message);
  const recovered = status === "idle";
  const retrying = status === "syncing";
  // A bricked content-E2E connection (missing/invalid remote manifest but a
  // pinned "known encrypted" flag) can only be un-bricked by an explicit,
  // confirmed reset — the fail-closed guard never downgrades on its own
  // (Stilllegen P2). Ordinary failures never show this.
  const encryptionBricked = error?.reason === "manifest-invalid" || error?.reason === "encrypted-without-key";
  // Two states that are not failures to retry (finding 2026-09-20): a listing
  // its own files contradict — nothing was deleted, and the way on is to list
  // again — and a cloud folder that is gone, which only the folder picker fixes.
  const incomplete = error?.listingIncomplete ?? null;
  const rootMissing = error?.reason === "root-missing";
  // An encrypted workspace this device has not joined, or a folder it left (R8):
  // no retry helps - the way on is Security & Sharing.
  const encryptedWorkspace = error?.reason === "encrypted-workspace";
  const shownMessage = incomplete
    ? t(incomplete.empty ? "sync.listingIncompleteEmpty" : "sync.listingIncompleteBody", {
        missing: incomplete.missing, total: incomplete.confirmed, present: incomplete.present, probed: incomplete.probed,
      })
    : rootMissing ? t("sync.rootMissingBody") : message;
  const handleResetEncryption = async () => {
    const ok = await appConfirm({
      title: t("sync.resetEncryptionTitle", { defaultValue: "Verschlüsselung zurücksetzen?" }),
      message: t("sync.resetEncryptionConfirm", { defaultValue: "Plainva merkt sich nicht mehr, dass diese Verbindung verschlüsselt war, und synchronisiert wieder als Klartext. Nur nutzen, wenn der verschlüsselte Vault absichtlich entfernt wurde. Trägt die Cloud noch verschlüsselte Inhalte, brich hier ab." }),
      kind: "danger",
      confirmLabel: t("sync.resetEncryptionAction", { defaultValue: "Verschlüsselung zurücksetzen" }),
    });
    if (!ok) return;
    await onResetEncryption();
    onClose();
  };
  return (
    <Modal
      onClose={onClose}
      size="sm"
      title={incomplete ? t("sync.listingIncompleteTitle") : t("sync.errorTitle", { defaultValue: "Sync-Fehler" })}
      icon={<AlertTriangle size={ICON.head} style={{ color: incomplete ? "var(--warning-text)" : "var(--error-text)" }} />}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>{t("common.close")}</Button>
          {!recovered && encryptionBricked && (
            <Button variant="danger-soft" onClick={handleResetEncryption}>{t("sync.resetEncryptionAction", { defaultValue: "Verschlüsselung zurücksetzen" })}</Button>
          )}
          {!recovered && encryptedWorkspace && (
            <>
              {/* A held folder is asked again at once (R8): never a reload of the vault. */}
              <Button variant="secondary" onClick={() => { window.dispatchEvent(new CustomEvent("plainva-recheck-held-folder")); onClose(); }} data-testid="sync-error-recheck">{t("sync.retryNow", { defaultValue: "Jetzt erneut versuchen" })}</Button>
              <Button variant="primary" onClick={() => { window.dispatchEvent(new CustomEvent("plainva-open-sync-settings", { detail: { area: "security" } })); onClose(); }} data-testid="sync-error-security">{t("workspaceSecurity.openSecurity")}</Button>
            </>
          )}
          {!recovered && !encryptionBricked && !encryptedWorkspace && (error?.confirmEndpoint
            ? <SyncConfirmAddress vaultPath={vaultPath} endpoint={error.confirmEndpoint} onConfirmed={onClose} />
            : error?.signInAccountId
            ? <Button variant="primary" onClick={() => onOpenSettings(error.provider ?? null, error.signInAccountId)} data-testid="sync-error-signin">{t("deviceSignIn.submit")}</Button>
            : authError || rootMissing
            ? <Button variant="primary" onClick={() => onOpenSettings(error?.provider ?? null)}>{t("sync.openSettings")}</Button>
            : <Button variant="primary" onClick={onRetry}>{incomplete ? t("sync.listingIncompleteRetry") : t("sync.retryNow", { defaultValue: "Jetzt erneut versuchen" })}</Button>)}
        </>
      }
    >
        <div data-testid={incomplete ? "sync-listing-incomplete" : undefined} style={{ padding: "1rem", background: incomplete ? "var(--warning-bg)" : "var(--error-bg)", color: incomplete ? "var(--warning-text)" : "var(--error-text)", borderRadius: "var(--radius-xs)", wordBreak: "break-word", fontSize: "var(--text-md)", maxHeight: "300px", overflowY: "auto" }}>
          {shownMessage}
        </div>
        {(recovered || retrying) && (
          <p style={{ margin: "0.85rem 0 0", color: recovered ? "var(--success-text)" : "var(--text-muted)", fontWeight: 600 }}>
            {recovered
              ? t("sync.recovered", { defaultValue: "Die Synchronisierung war beim erneuten Versuch erfolgreich." })
              : t("sync.retrying", { defaultValue: "Plainva versucht die Synchronisierung erneut …" })}
          </p>
        )}
        {!incomplete && !rootMissing && !encryptedWorkspace && !error?.signInAccountId && <p style={{ margin: "0.85rem 0 0", fontSize: "var(--text-md)", color: "var(--text-muted)" }}>
          {encryptionBricked
            ? t("sync.encryptionErrorHint", { defaultValue: "Diese Verbindung galt als verschlüsselt, aber die Verschlüsselungsdaten fehlen in der Cloud (z. B. weil der verschlüsselte Vault gelöscht wurde). Zum Schutz stoppt der Sync. Wurde der Vault absichtlich entfernt, setze die Verschlüsselung für diese Verbindung zurück." })
            : error?.workspaceFailure === "integrity"
              ? t("workspaceSync.integrity")
            : error?.workspaceFailure === "fatal"
              ? t("workspaceSync.fatal")
            : authError
              ? t("sync.authErrorHint", { defaultValue: "Die Anmeldung ist abgelaufen oder wurde widerrufen. Stelle die Verbindung in den Sync-Einstellungen neu her." })
              : t("sync.transientErrorHint", { defaultValue: "Das war wahrscheinlich ein vorübergehendes Netzwerk- oder Providerproblem. Plainva versucht solche Fehler automatisch erneut." })}
        </p>}
        {dialogConflicts.length > 0 && (
          <div style={{ marginTop: "0.85rem" }}>
            <div style={{ fontSize: "var(--text-md)", fontWeight: 600, marginBottom: "0.35rem" }}>
              {t("sync.conflictCopies", { defaultValue: "Gefundene Konfliktkopien:" })}
            </div>
            {dialogConflicts.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onResolveConflict(p)}
                style={{ display: "flex", alignItems: "center", gap: "0.5rem", width: "100%", textAlign: "left", padding: "0.35rem 0.5rem", marginBottom: "2px", background: "var(--bg-secondary)", color: "var(--text-main)", border: "1px solid var(--border-color)", borderRadius: "var(--radius-xs)", cursor: "pointer", fontSize: "var(--text-md)" }}
              >
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>{p}</span>
                <span style={{ color: "var(--accent-color)", flexShrink: 0 }}>{t("conflict.resolveAction")}</span>
              </button>
            ))}
          </div>
        )}
    </Modal>
  );
}

export default App;
