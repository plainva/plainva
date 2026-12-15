import React from "react";
import ReactDOM from "react-dom/client";
import { i18nReady } from "@plainva/ui/i18n";
import { startDesktopAiIfOn } from "./services/ai/desktopAiLoader";
import "@plainva/ui/styles/base-colors.css";
import "@plainva/ui/styles/tokens.css";
import "@plainva/ui/styles/ui.css";
import "@plainva/ui/themes/index.css";
import App from "./App";
import { TooltipHost, setPlatformServices, keychainSlotName } from "@plainva/ui";
import { openExternalUrl } from "./services/openExternal";
import { getSettingsStore } from "./services/settingsStore";
import { requestSaveFlush } from "./services/saveFlush";
import { credentialManager } from "./services/CredentialManager";
import { registerDesktopMailPlatform } from "./services/mail/tauriMailTransport";
import { registerMailSignIn } from "./services/mail/mailSignIn";
import { getAppVersion } from "./services/whatsNew";
import { installDiscardQuestion } from "./services/discardQuestionInstall";
import { installDeletionNetQuestion } from "./services/deletionNetInstall";
import { ToastHost } from "@plainva/ui";
import { DialogHost } from "./components/ui/DialogHost";
import { DESKTOP_NOTE_BUDGET } from "@plainva/core";
import { EncryptionUnlockHost } from "./components/settings/EncryptionUnlockHost";
import { MailComposeHost } from "./components/mail/MailComposeHost";
import { ContextMenuHost } from "./components/ContextMenuHost";
import { AppProvider, ClientAppProvider } from "./contexts/AppContext";
import { ClientVaultHost, VaultHost } from "./contexts/VaultHost";
import { currentWindowParams } from "./services/windowContext";
import { initTheme } from "./services/theme";
import { initDensity } from "./services/density";
import { initTagColors } from "./services/tagColors";
import { initLinkStyle } from "./services/linkStyle";
import { initSpellcheck } from "./services/spellcheck";
import { initDeviceClock } from "./services/deviceClock";
import { initDefaultViewMode } from "./services/viewModeDefault";
import { initNewNotesInNewTab } from "./services/newNoteTab";
import { initAppFonts } from "./services/appFonts";
import { initUiZoom } from "./services/uiZoom";
import { initInputModality } from "./services/inputModality";
import { initWebviewHardening } from "./services/webviewHardening";
import { installGlobalDiagnostics, removeRetiredStorage, reportingTo, sealSecretsAtStart } from "@plainva/ui";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { loadPart } from "@plainva/ui/partLoad";

// Which window is this? An auxiliary window loads the same bundle and differs
// only in what it starts (multi-window P0): theme, density, fonts and the
// platform services apply everywhere, the background machinery does not.
const windowParams = currentWindowParams();
const isOwnerWindow = windowParams.role === "owner";

// Apply the persisted (or system) color theme before first paint.
initTheme();
// Apply the persisted UI density (comfortable/compact chrome metrics).
initDensity();
initTagColors();
// How links look on this device (Appearance -> Links).
initLinkStyle();
// The device's spell-checking switch (off until the store says otherwise).
initSpellcheck();
initDeviceClock();
// Fill the sync cache for the default editor view mode (read/live/source).
initDefaultViewMode();
initNewNotesInNewTab();
// Apply the persisted content font size/family (issue #5, a11y).
initAppFonts();
// Re-apply a persisted non-default UI zoom (issue #5 follow-up).
initUiZoom();
// Track keyboard vs. pointer so the editor focus ring shows only on keyboard.
initInputModality();
// Suppress the native WebView menu + reload/devtools keys (desktop-app feel,
// keeps the single-page state stable); adds our own "Copy" menu for text.
initWebviewHardening();
// Uncaught errors feed the diagnostics export (P4.2, no note content).
installGlobalDiagnostics();
// Local perf sampling (hardening P1.1): typing keystroke→frame latency for
// the "About & diagnostics" table — on-device only, never transmitted.
if (isOwnerWindow) {
  void loadPart(() => import("./services/perfMetrics")).then(({ installTypingLatencySampler }) => installTypingLatencySampler());
}
// One loader for the account services below: each load of its own puts another copy of the
// loader into the start entry (bundle budget, `scripts/perf/bundle-gate.mjs`).
const accountServices = () => loadPart(() => import("./services/settingsProfile"));
// Register the platform capabilities (ADR 0011): shared code in @plainva/ui
// reaches settings, secrets and URL-opening only through this injected bundle.
setPlatformServices({
  // The note's budget this shell reads with: one value for its index, its editor and its reading view, calibrated on
  // 512 MB with the reading view among its readers (the phone's is a quarter of it, parity entry note-read-formatted-up-to).
  noteBudget: DESKTOP_NOTE_BUDGET,
  loadSettings: getSettingsStore,
  credentials: credentialManager,
  // Only web, mail and phone addresses reach the opener (the shared rule, § 3.138).
  openExternal: openExternalUrl,
  // Shared write paths wait for the open editor's pending save before they
  // rewrite a file (graph connect, mention linking, …).
  flushPendingSave: (path) => requestSaveFlush(path),
  // Names the version in the `generated` stamps of the machine write paths
  // (import, mail capture, task sync) — OKF 0.2 provenance, plan P3b.
  appVersion: getAppVersion,
  // Names this device's own files under `.plainva/` (map pins, recently opened):
  // the id the sync sidebands use, so devices sharing a vault folder never
  // write one file (decision E7, Sammelplan § 3.127 Nr. 3).
  deviceId: () => accountServices().then((m) => m.getDeviceId()),
  // Readable keychain names (P6). Registered here so the shared mail module
  // uses them too — mobile registers nothing and keeps the legacy shape.
  keychainSlotName,
  // A removed mailbox stays removed on the other devices too (review of plan "Verbinden", finding 1).
  noteAccountRemoved: (vaultKey, kind, localId) => accountServices().then((m) => m.noteAccountRemovedLocally(vaultKey, kind, localId)),
  retireMailSecret: (vaultKey, mailbox, remove) => accountServices().then((m) => m.retireImapSecret(vaultKey, mailbox, remove)),
  noteAccountAdded: (vaultKey, kind, localId) => accountServices().then((m) => m.noteAccountAddedLocally(vaultKey, kind, localId)),
});
// "Discard your input?" for every dialog that holds typed input (finding 2026-10-22).
installDiscardQuestion();
// "Delete without a backup?" where a deletion has no net (D1, data-safety plan 2026-11-06).
installDeletionNetQuestion();

// The mail seam (feinplan G0.1): IMAP/SMTP go to the Rust commands, Graph HTTP
// to the Tauri http plugin with the Origin-free relay for token POSTs. The
// TOKEN half is owner-only — one refresher per account, because Microsoft
// rotates the refresh token. Auxiliary windows register the same seam minus
// that half (`registerClientMailPlatform`, finding 2026-08-23); sending still
// goes over the bus so the undo queue stays with the owner.
if (isOwnerWindow) {
  registerDesktopMailPlatform();

  // A mailbox draws its OAuth token from the shared account broker when a
  // cloud account card carries it (cloud accounts stage B) — asked for THAT
  // mailbox, which is why the registration is a function with a test of its
  // own rather than two lines here (`mailSignIn.ts`, finding 2026-10-12).
  registerMailSignIn();
}

/**
 * A mailbox connected, changed or removed in one window reaches the composers
 * and mail tabs of the others (Sammelplan § 3.47 (d)). Every window that draws
 * mail installs it; without a bus the local event still works.
 */
/**
 * A vault's features saved in one window reach the others (F8 of release
 * 0.9.0): the daily-note naming above all, which task lists and databases read.
 */
function installVaultFeaturesRelayQuietly(): void {
  void loadPart(() => import("./services/vaultFeaturesRelay"))
    .then(({ installVaultFeaturesRelay }) => installVaultFeaturesRelay())
    .catch(() => {
      /* no bus: one window, the local event is enough */
    });
}

function installMailAccountsRelayQuietly(): void {
  void loadPart(() => import("./services/mail/mailAccountsRelay"))
    .then(({ installMailAccountsRelay }) => installMailAccountsRelay())
    .catch(() => {
      /* no bus: one window, the local event is enough */
    });
}

// First render waits for the active locale bundle (P2.8): locales are lazy
// chunks now, and rendering before the bundle arrives would flash raw keys.
void i18nReady.then(async () => {
  // What retired features left in this device's storage goes, once per start
  // (E13: the task trace's provider rows). HERE, not at module level: it
  // reaches into another package, and only inside a function is every chunk
  // loaded (C20).
  removeRetiredStorage();
  // No password stays in the settings file (F67): the marks of the secrets
  // sync are sealed once per start, by the owner window only, so a second
  // window never makes a second key — first in the line of secrets rounds, so
  // none begins before it (round nine). A failure is in the diagnostics, and
  // the next start tries again.
  if (isOwnerWindow) {
    void sealSecretsAtStart(() => loadPart(() => import("./services/settingsSecrets")).then(({ sealSecretsMetaAtStart }) => sealSecretsMetaAtStart())).catch(
      reportingTo("settings-sync:seal-marks"),
    );
  }
  // The AI loads beside the vault's open when its switch is on (performance plan L5), not with the start: it is
  // ready by the time the window is, as it was when it came with the start.
  if (isOwnerWindow) void startDesktopAiIfOn().catch(reportingTo("ai:start"));
  const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);

  // A note link clicked in any window but the central one opens in the central
  // window, which knows the vaults and the tabs (F2): the capture window, an
  // auxiliary or compose window. A full window shows a vault of its own and
  // registers its own handler over this one (AppShell).
  if (!isOwnerWindow) {
    const { forwardNoteLinksToCentralWindow } = await loadPart(() => import("./services/noteLinkReceiver"));
    forwardNoteLinksToCentralWindow();
  }

  if (windowParams.role === "capture") {
    // The quick-capture window of the global shortcut (plan Journal, J7): one
    // field, no vault, no providers — it opens while the user is somewhere else
    // and has to be there at once. What it captures travels the bus.
    const { QuickCaptureApp } = await loadPart(() => import("./QuickCaptureApp"));
    const { installAppearanceSync } = await loadPart(() => import("./services/appearanceSync"));
    void installAppearanceSync().catch(() => {
      /* no bus: nothing to follow */
    });
    root.render(
      <React.StrictMode>
        <ErrorBoundary>
          <QuickCaptureApp />
          <TooltipHost />
        </ErrorBoundary>
      </React.StrictMode>,
    );
    return;
  }

  if (!isOwnerWindow) {
    // Client window: the client-mode provider reads the vault and hands writes
    // to the owner. The shell is imported here, not at module level, so the
    // central window's start path stays exactly what it was.
    //
    // Which shell depends on the role: `full` (stage C) draws the whole app —
    // sidebars, ribbon, status bar — while `aux`/`compose` draw content and
    // nothing else. Both run in the same client mode; only what they SHOW
    // differs.
    const Shell = windowParams.role === "full"
      ? (await loadPart(() => import("./FullApp"))).FullApp
      : (await loadPart(() => import("./AuxApp"))).AuxApp;
    // Theme/density/font/zoom changes happen in the central window's settings;
    // this keeps the look of this window in step with them.
    const { installAppearanceSync } = await loadPart(() => import("./services/appearanceSync"));
    void installAppearanceSync().catch(() => {
      /* no bus: nothing to follow */
    });
    // Mail reads and writes the mailbox from here too — the message list stayed
    // empty otherwise (finding 2026-08-23). Token refresh is NOT part of that:
    // this registration routes it to the owner, which stays the only refresher.
    const { registerClientMailPlatform } = await loadPart(() => import("./services/mail/tauriMailTransport"));
    registerClientMailPlatform();
    installMailAccountsRelayQuietly();
    installVaultFeaturesRelayQuietly();
    root.render(
      <React.StrictMode>
        <ErrorBoundary>
          <ClientAppProvider vaultPath={windowParams.vaultPath}>
            <ClientVaultHost>
              <Shell />
            </ClientVaultHost>
          </ClientAppProvider>
          <DialogHost />
          <ToastHost />
          <TooltipHost />
          <ContextMenuHost />
        </ErrorBoundary>
      </React.StrictMode>,
    );
    return;
  }

  installMailAccountsRelayQuietly();
  installVaultFeaturesRelayQuietly();
  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <AppProvider>
          <VaultHost>
            <App />
            {/* Beside the shell, not in it: `App` replaces the shell with the
                loading screen whenever the vault is loaded again, and a
                message being written must not go with it. */}
            <MailComposeHost />
            <EncryptionUnlockHost />
          </VaultHost>
        </AppProvider>
        <DialogHost />
        <ToastHost />
        <TooltipHost />
        <ContextMenuHost />
      </ErrorBoundary>
    </React.StrictMode>
  );
});
