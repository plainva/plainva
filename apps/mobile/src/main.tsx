import { installBridgeMeter } from "./platform/bridgeMeter";
import { installBridgeLimit } from "./platform/bridgeLimit";
import React from "react";
import ReactDOM from "react-dom/client";
import { TransferReviewHost } from "./components/TransferReviewHost";
import { i18nReady } from "@plainva/ui/i18n";
import { initReminderScheduler } from "./services/reminderScheduler";
import { initWidgetService } from "./services/widgetService";
import { initMobileCommentNotifier } from "./services/commentNotifier";
import "@plainva/ui/styles/base-colors.css";
import "@plainva/ui/styles/tokens.css";
import "@plainva/ui/styles/ui.css";
import "@plainva/ui/themes/index.css";
import "./mobile.css";
import { withoutParseExcerpt } from "@plainva/core";
import { describeAreaError, installCompositionEnterGuard, installFieldHtmlOnlyPaste, installSystemMenuFocusGuard, logDiagnostic, removeRetiredStorage, sealSecretsAtStart, setPlatformServices, ToastHost } from "@plainva/ui";
import { initMobileSettings } from "./services/mobileSettings";
import { initWindowClass } from "./services/windowClass";
import { initDeviceClock } from "./platform/deviceClock";
import { capacitorSettingsStore } from "./platform/capacitorPlatform";
import { secureCredentialStore } from "./platform/secureStore";
import { MobileDialogHost } from "./components/MobileDialogHost";
import { PlatformSheet } from "./components/PlatformSheet";
import { registerMobileMailPlatform } from "./services/mail/mobileMailPlatform";
import { registerMailSignIn } from "./services/mail/mailSignIn";
import { applyMobileSlashSupport } from "./services/slashSupport";
import App from "./App";
import { registerSignInHandler } from "./services/accountSignIn";
import { installDeletionNetQuestion } from "./services/deletionNetInstall";

// A black screen on a real device (TestFlight) gives no clue why the app
// failed to mount. This overlay renders any boot/runtime error straight into
// the DOM on a light background, independent of React and the theme, so a
// failure is READABLE without a Mac / Safari web inspector. Remove once iOS
// boot is proven stable.
function showFatalError(label: string, err: unknown): void {
  // public/boot-guard.js runs BEFORE this module and listens for the same
  // errors. When it has already put its overlay up, stand down: it says more
  // (which engine probe failed, and what the user can do about it), and two
  // stacked overlays would bury the more specific one.
  if ((window as unknown as { __plainvaBootFailureShown?: boolean }).__plainvaBootFailureShown) return;
  const detail =
    withoutParseExcerpt(err instanceof Error ? `${err.name}: ${err.message}\n\n${err.stack ?? ""}` : String(err));
  let box = document.getElementById("m-fatal");
  if (!box) {
    box = document.createElement("div");
    box.id = "m-fatal";
    box.setAttribute(
      "style",
      "position:fixed;inset:0;z-index:99999;background:#ffffff;color:#a00000;" +
        "font:13px/1.45 ui-monospace,Menlo,monospace;padding:44px 16px 24px;" +
        "overflow:auto;white-space:pre-wrap;word-break:break-word;" +
        "-webkit-user-select:text;user-select:text;",
    );
    document.body.appendChild(box);
  }
  box.textContent = `Plainva startup error\n[${label}]\n\n${detail}`;
}

// The fatal overlay is a BOOT-failure safety net: a black screen on a real
// device gives no clue why the app failed to mount. Once the app HAS mounted,
// a stray background rejection — a failed sync/token refresh, a plugin error —
// must NOT cover the whole app; it is logged for diagnostics and the UI keeps
// running (sync surfaces its own error/reconnect state instead). Before mount,
// any error is a genuine boot failure and stays fatal + readable.
let appMounted = false;
window.addEventListener("error", (e) => {
  logDiagnostic("window.error", String(e.error ?? e.message));
  if (!appMounted) showFatalError("error", e.error ?? e.message);
});
window.addEventListener("unhandledrejection", (e) => {
  logDiagnostic("unhandledrejection", String(e.reason));
  if (!appMounted) showFatalError("promise", e.reason);
});

// Catches errors thrown while rendering the tree (a mounted-but-crashing
// child), which window.onerror would not surface as readable text.
class FatalBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err: unknown, info: React.ErrorInfo) {
    // The last net, behind the boundary of every screen and sheet (stability plan R3).
    logDiagnostic("area:app", describeAreaError(err, info.componentStack));
    showFatalError("render", err);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

import { getMobileVault, noteSaver } from "./services/vaultService";
import { openExternalUrl } from "./services/openExternal";
import { mobileAppVersion } from "./services/mobileWhatsNew";
import { loadPart } from "@plainva/ui/partLoad";

// First: every plugin call from here on is measured (release list F51, `bridgeMeter.ts`).
installBridgeMeter();
// First: no plugin call leaves the page with more than the bridge can take (release list F51).
installBridgeLimit();

// The note's budget this shell reads with is the core's own, `NOTE_BUDGET`, calibrated on 128 MB, for its index, its
// note source and its editor: nothing to pass (the desktop passes four times it, parity entry
// note-read-formatted-up-to). Passed here, the line took the phone's entry 37 bytes past its gate (review of L14,
// round nine, SP-B; `readAsTextNotice.test.ts` holds the budget).

// One loader for the account services below: each load of its own puts another copy of the
// loader into the start entry (bundle budget, `scripts/perf/bundle-gate.mjs`).
const accountServices = () => loadPart(() => import("./services/mobileSettingsSync"));
setPlatformServices({
  loadSettings: async () => capacitorSettingsStore,
  credentials: secureCredentialStore,
  // The phone's editor queues its saves in the coordinator; a shared write
  // path must let that land first, or it overwrites the change a second later.
  flushPendingSave: async (path) => noteSaver.flush(path, await getMobileVault()),
  // Version for the `generated` stamps of import / mail capture / task sync
  // (OKF 0.2 provenance, plan P3b) — the same producer names as the desktop.
  appVersion: mobileAppVersion,
  // Names this device's own files under `.plainva/` (map pins, recently opened):
  // the id the sync sidebands use, so devices sharing a vault folder never
  // write one file (decision E7, Sammelplan § 3.127 Nr. 3).
  deviceId: () => accountServices().then((m) => m.mobileSyncDeviceId()),
  // A removed mailbox stays removed on the other devices too (review of plan "Verbinden", finding 1).
  noteAccountRemoved: (vaultKey, kind, localId) => accountServices().then((m) => m.noteAccountRemovedLocally(vaultKey, kind, localId)),
  retireMailSecret: (vaultKey, mailbox, remove) => accountServices().then((m) => m.retireImapSecret(vaultKey, mailbox, remove)),
  noteAccountAdded: (vaultKey, kind, localId) => accountServices().then((m) => m.noteAccountAddedLocally(vaultKey, kind, localId)),
  // Small panels opened by shared code (the info button of a setting) open as
  // this shell's sheet rather than as a popover (settings plan 2026-10-29).
  Sheet: PlatformSheet,
  // The phone's ONE way to hand an address to the system: only web, mail and
  // phone addresses get through (Sammelplan § 3.138).
  openExternal: openExternalUrl,
});

// The mail seam (feinplan G0.1/G1): registered once, before any mail screen
// can be opened. Stage one is Graph-only — the IMAP half refuses until the
// native plugin lands (G2).
registerMobileMailPlatform();

// Declare the editor commands this shell cannot serve, before an editor can
// open one from the slash menu.
applyMobileSlashSupport();

// A mailbox reads its OAuth token from the shared account broker when a cloud
// account card carries it (cloud accounts stage B) — asked for THAT mailbox,
// which is why the registration is a function with a test of its own rather
// than a line here (`mailSignIn.ts`, finding 2026-10-12).
registerMailSignIn();

// The one account sign-in (account sign-in plan K4): its consent may come back after a cold start.
registerSignInHandler();

// "Delete without a backup?" where a deletion has no net (D1, data-safety plan 2026-11-06).
installDeletionNetQuestion();

async function boot(): Promise<void> {
  // Never let an init failure blank the screen: log and render anyway, so an
  // i18n/settings problem degrades to defaults instead of a black screen.
  await i18nReady.catch((e) => console.error("[boot] i18n init failed", e));
  await initMobileSettings().catch((e) => console.error("[boot] settings init failed", e));
  // What retired features left in this device's storage goes, once per start
  // (E13: the task trace's provider rows) — the desktop does the same.
  removeRetiredStorage();
  // No password stays in the app's settings (F67): the marks of the secrets
  // sync are sealed once per start, before any vault syncs, first in the line
  // of secrets rounds (round nine). A failure is in the diagnostics, and the
  // next start tries again.
  await sealSecretsAtStart(() => loadPart(() => import("./services/mobileSecretsPort")).then(({ sealSecretsMetaAtStart }) => sealSecretsMetaAtStart())).catch((e) =>
    logDiagnostic("settings-sync", `seal marks failed: ${e instanceof Error ? e.message : String(e)}`),
  );
  // AFTER i18n, and that ordering is the fix, not an incidental detail: the
  // reminder action types are registered with the operating system once and
  // kept for the life of the process, so a registration that runs while `t()`
  // still returns keys leaves a raw key on the notification until the next cold
  // start (plan Mobile-Feedback, P1).
  initReminderScheduler();
  // Stufe F: after i18nReady for the same reason the reminder scheduler is -
  // an action type registered before the language file has loaded keeps the raw
  // key on its button for the life of the process (finding 2026-08-22).
  initMobileCommentNotifier();
  // Also after i18nReady: the handful of words a widget shows are
  // written INTO the snapshot, so a snapshot built before the language
  // file loaded would leave raw keys on the home screen until the next
  // write -- which, on a phone left alone, can be days.
  initWidgetService();
  // What the system's assistant may know and what it asked for (AI harness
  // P4.7) — after i18nReady for the same reason: a task somebody dictated is
  // read with the capture words of the app's language.
  // The system assistant's directory (iOS) loads after the start; it reads the AI's switch without loading the AI (performance plan L5).
  void loadPart(() => import("./services/intentService")).then(({ initIntentService }) => initIntentService(), () => undefined);
  // Before the first paint: a stylesheet keyed on the window class must not
  // see a phone layout for one frame on a tablet.
  initWindowClass();
  initDeviceClock();
  // The Enter that confirms a Japanese/Chinese/Korean composition is the input
  // method's, not a "submit" (lib/compositionEnter.ts).
  installCompositionEnterGuard();
  // A field keeps its edit while the system's own text menu stands over it
  // (lib/systemMenuFocus.ts); the desktop installs the same guard.
  installSystemMenuFocusGuard();
  // A paste with HTML and no text into an input or a text area inserts its text (issue 214, lib/smartPaste.ts);
  // the desktop installs the same at start.
  installFieldHtmlOnlyPaste();
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <FatalBoundary>
        <App />
        <ToastHost />
        <MobileDialogHost />
        <TransferReviewHost />
      </FatalBoundary>
    </React.StrictMode>,
  );
  // Mounted: from here on, a render crash is caught by FatalBoundary, and a
  // stray background rejection is logged rather than covering the app.
  appMounted = true;
}

void boot().catch((err) => showFatalError("boot", err));
