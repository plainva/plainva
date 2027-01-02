import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { isBaseConfigPath, loadPart, newEntries, type NewHandlers, reportingTo, reportVisible, writeNewVault, type TrackWrites } from "@plainva/ui";
import { sandboxNewVaultPorts, writeWithRetry } from "./services/newVaultWrite";
import { NavBar } from "./components/NavBar";
import { newInTab, tabTapped } from "./services/tabTap";
import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { OnboardingChoice, type OnboardingWay } from "./components/OnboardingChoice";
import { chooseExistingVault, pickVaultTemplate } from "./services/firstStart";
import {
  AreaBoundary,
  BAR_LAYOUT_CHANGED_EVENT,
  barDef,
  ICON,
  journalTodayKey,
  setPlaceProvider,
  sanitizeAreaOrder,
  scaffoldVaultTemplate,
  toast,
  type AreaOrder,
} from "@plainva/ui";
import { useCommentShell } from "./hooks/useCommentShell";
import { AdaptiveLayout } from "./components/AdaptiveLayout";
import { makeOpenAttachment, routeVaultPath } from "./services/openAttachment";
import { vaultOps, getMobileVault, createLocalVault, chooseVaultPlace, createVaultInPickedFolder, rebuildActiveIndexDatabase } from "./services/vaultService";
import { useVaultBoot } from "./hooks/useVaultBoot";
import { VaultBootSurface } from "./components/VaultBootSurface";
import { StartupSnapshotOverlay } from "./components/StartupSnapshotOverlay";
import { loadMobileStartupSnapshot, saveMobileStartupSnapshot } from "./services/startupSnapshot";
import { IndexBuildNotice } from "./components/IndexBuildNotice";
import { useBackupSchedule } from "./services/useBackupSchedule";
import { backupVaultNow } from "./services/vaultBackup";
import { rebuildVaultIndex } from "./services/indexMaintenance";
import { useIndexAutoUpdate } from "./services/useIndexAutoUpdate";
import { usePinboardDraftSweep } from "./services/usePinboardDraftSweep";
import { onAppBackground, onAppForeground } from "./services/appLifecycle";
import { recordProcessExitsOnBoot } from "./services/processExits";
import { useConnectRun } from "./hooks/useConnectRun";
import { useConnectionRun } from "./hooks/useConnectionRun";
import { useDeepLinkNav } from "./hooks/useDeepLinkNav";
import { useFolderLinkNav } from "./hooks/useFolderLinkNav";
import { useSoftKeyboard } from "./hooks/useSoftKeyboard";
import { restorePendingConnect } from "./services/oauthService";
import { routeAppUrl } from "./services/appUrlRoutes";
import { PendingConnectFolderPick } from "./components/PendingConnectFolderPick";
import { App as CapApp } from "@capacitor/app";
import { mActions, mPrompt } from "./services/mobileDialogs";
import { askBeforeLeaving, leaveThen } from "./services/leaveQuestion";
import { createNavActions, restoreSession } from "./services/navActions";
import { useNavPersistence } from "./services/sessionState";
import { TemplatePickSheet } from "./components/TemplatePickSheet";
import { JournalCaptureSheet } from "./components/JournalCaptureSheet";
import { createDatabase } from "./services/baseOps";
import { createTemplatePrompt, newNoteFromTemplate } from "./services/templatePrompt";
import { applyTemplateSettings, getMobileSettings, updateMobileSettings } from "./services/mobileSettings";
import {
  loadMobileBar,
  migrateMobileBarLayout,
  mirrorLegacyBarFields,
  shownBarTabs,
  saveMobileBar,
} from "./services/mobileBar";
import { createFolderPrompt } from "./screens/BrowseScreen";
import { getActiveVaultEntry } from "./services/vaultRegistry";
import { AreasSheet } from "./components/AreasSheet";
import { StartupSheets } from "./components/StartupSheets";
import { markReleaseDialogSeen, pendingReleaseDialog, type ReleaseDialog } from "./services/mobileWhatsNew";
import {
  activeFolderPath,
  backStep, calendarEntry, currentArea,
  ensureVisibleTab,
  hidesTabBar, isFocusedSetup,
  initialNavState,
  navTop,
  pushCapturedNote,
  pushEntry,
  commandNotePath,
  reservesFabStrip, showsCaptureFab,
  tapTab,
  type TabScreenId,
  SCREEN_ENTRY,
  barMark,
  type NavState,
} from "./navigation";
import { PendingIntentRunner } from "./PendingIntentRunner";
import { ShareInbox } from "./components/ShareInbox";
import { haptics } from "./services/haptics";
import { closeTopSheet } from "./services/sheetStack";
import { buildMobileCommands } from "./services/mobileCommands";
import { getWindowClass, isRailClass, subscribeWindowClass } from "./services/windowClass";
import { useAdaptiveSplit } from "./hooks/useAdaptiveSplit";
import { FabMenu } from "./components/FabMenu";
import { aiShellRoutes, MobileAiShell, ShellProviders, useMobileAiHosted, withoutAiArea } from "./components/MobileAiEntry";
import { vaultEntryName } from "./services/vaultEntryName";
import { useNavFollowsDeletions } from "./hooks/useNavFollowsDeletions";

// Tab/stack shell (rebuilt in R2): the bottom bar carries up to four
// user-chosen screens around the fixed ＋ (M3 navigation bar); search and
// the More menu live in the top app bar. Every tab keeps its own stack; the
// bar hides while a note is open (editor focus). R3.1 moved app-wide screens
// (search/More/settings/vault) into an overlay stack ABOVE the tabs — any
// bottom-bar tap dismisses them, tapping the active tab returns to its root.

/** The local day an ISO key names. Path and file name come from the shared daily-note rule (S14, plan Journal J2). */
const dayOfIso = (iso: string): Date => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};

export default function App() {
  const { t } = useTranslation();
  // The bar's arrangement, from the shared bar model (S10). Starts at the
  // model's default and is replaced once the vault's own value is read — a
  // synchronous first paint matters more here than a moment of the default,
  // because this state decides which tab the app opens on.
  const [barLayout, setBarLayout] = useState<AreaOrder>(() =>
    sanitizeAreaOrder(undefined, barDef("mobileBar").spec),
  );
  /** Areas sheet: the one place that reaches every area (E10). */
  const [areasOpen, setAreasOpen] = useState(false);
  // The shape decides the list, and the list decides which tab opens first.
  // Both shapes start from the same arranged head, but reading the rule rather
  // than one of its two answers is what keeps that true if the rule changes.
  const [nav, setNav] = useState<NavState>(() =>
    initialNavState(shownBarTabs(barLayout, isRailClass(getWindowClass()))[0]),
  );
  const [bump, setBump] = useState(0);
  const [onboarded, setOnboarded] = useState(getMobileSettings().onboarded);
  /** Release highlights / welcome on this start (H5) — resolved once. */
  const [releaseDialog, setReleaseDialog] = useState<ReleaseDialog>("none");
  const [quickCreate, setQuickCreate] = useState(false);
  // Which layout the window is in (S13) — read here, with the other stores, so
  // it is never behind a conditional return.
  const windowClass = useSyncExternalStore(subscribeWindowClass, getWindowClass);
  const slots = shownBarTabs(barLayout, isRailClass(windowClass));
  const [fromTemplate, setFromTemplate] = useState(false);
  // The capture sheet's journal kind (plan Journal, J4). `null` = closed; the text is what a kind switch brought along.
  const [journalCapture, setJournalCapture] = useState<{ text: string } | null>(null);
  // The Android back listener registers once; it reads the live state here.
  const navRef = useRef(nav);
  useEffect(() => {
    navRef.current = nav;
  }, [nav]);
  // Package J intents: the [] URL effect and the resume poll only park them
  // here; the PendingIntentRunner below (rendered after the vault guard)
  // executes them with the real capture/openDaily closures.
  const [pendingShortcut, setPendingShortcut] = useState<string | null>(null);
  useEffect(() => {
    const onShortcut = (e: Event) => setPendingShortcut(String((e as CustomEvent).detail?.which ?? ""));
    window.addEventListener("m-shortcut", onShortcut);
    return () => {
      window.removeEventListener("m-shortcut", onShortcut);
    };
  }, []);

  /**
   * Where this phone can find a position (plan Journal-Erweiterungen, X7).
   *
   * The native plugin, not `navigator.geolocation`: a WKWebView answers that
   * with nothing at all. The permission is asked for on the first press of the
   * button, never at startup - the plugin's own request runs inside the call.
   */
  useEffect(() => {
    setPlaceProvider(async () => {
      const { Geolocation } = await loadPart(() => import("@capacitor/geolocation"));
      const permitted = await Geolocation.checkPermissions().catch(() => null);
      if (permitted?.location !== "granted") {
        const asked = await Geolocation.requestPermissions({ permissions: ["location"] });
        if (asked.location !== "granted") throw new Error("permission denied");
      }
      const position = await Geolocation.getCurrentPosition({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 });
      return { latitude: position.coords.latitude, longitude: position.coords.longitude };
    });
    return () => setPlaceProvider(null);
  }, []);

  // What this start owes the user (H5). Runs once: an existing install that
  // just updated sees the highlights; a fresh one sees nothing here, because
  // the onboarding screen below is this platform's welcome (BS5).
  useEffect(() => {
    void pendingReleaseDialog(getMobileSettings().onboarded).then(setReleaseDialog);
  }, []);

  /** The vault list's name of the open vault — "" for an entry without one. */
  const [entryName, setEntryName] = useState("");
  // The name the vault goes by in the app (F7 of release 0.9.0): the header,
  // the share preview and every place the shell names it, by the rule the
  // templates and the desktop use. Read at render, so a language change follows.
  const vaultName = vaultEntryName(entryName);
  // The backup archives keep the name they were always written under: their
  // file names must not change with the language or a vault without a name.
  const archiveName = entryName || "Plainva"; // file name, not a vault name
  /** Which vault the bar was read for — the change listener has no props. */
  const barVaultRef = useRef<string | null>(null);
  /**
   * Reads the bar for a vault — migrating the phone's two legacy settings into
   * the shared model the first time (S10), which is why this runs on boot and
   * on every vault switch rather than once.
   */
  const adoptBar = useCallback(async (vaultId: string) => {
    barVaultRef.current = vaultId;
    await migrateMobileBarLayout(vaultId);
    const next = await loadMobileBar(vaultId);
    setBarLayout(next);
    // Read, not closed over: this callback is deliberately dependency-free.
    setNav((s) => ensureVisibleTab(s, shownBarTabs(next, isRailClass(getWindowClass()))));
  }, []);
  // The vault's boot and the services on it (hooks/useVaultBoot); while it has
  // none, the shell shows where the boot stands (issue 143).
  const { vault, boot } = useVaultBoot({
    onOpened: (v, first) => {
      if (first) void restoreSession(v, setNav, navRef.current).finally(() => window.dispatchEvent(new Event("m-connect-run-changed")));
      else setBump((n) => n + 1);
      void adoptBar(v.vaultId);
    },
    onSwitching: () => setNav((s) => initialNavState(s.activeTab)),
    onAccountsImported: () => setBump((n) => n + 1),
  });

  /**
   * A deliberate change to the bar — kept, mirrored and stored. Reads the vault
   * from state, not from the ref: `renderRoute` receives this during render, so
   * as far as the compiler knows it could be called there.
   */
  const onBarLayout = useCallback((next: AreaOrder) => {
    setBarLayout(next);
    mirrorLegacyBarFields(next);
    void saveMobileBar(vault?.vaultId ?? null, next).catch((error: unknown) => reportVisible("settings:bar", error, t("mobile.settingSaveFailed")));
  }, [vault, t]);

  useBackupSchedule(vault, archiveName);
  usePinboardDraftSweep(vault); // what a crash left of a pinboard entry (E15)
  useIndexAutoUpdate(vault, vaultName);
  useNavFollowsDeletions(setNav); // a deleted note or folder leaves the stacks, as its desktop tabs close
  useNavPersistence(vault, nav); // the session outlives the app (P6)
  const connectionRun = useConnectionRun();

  useEffect(() => {
    void getActiveVaultEntry().then((e) => setEntryName(e.name ?? ""));
    const onChanged = () => setBump((n) => n + 1);
    const onSwitched = () => void getActiveVaultEntry().then((e) => setEntryName(e.name ?? ""));
    const onSettings = () => {
      void getActiveVaultEntry().then((e) => setEntryName(e.name ?? ""));
    };
    /**
     * The bar changed — here, on the desktop, or through the settings sync.
     * Re-read rather than trust the event payload: the value may have come
     * from another device, and the model is the only thing that knows whether
     * it is still valid for this pool.
     */
    const onBarLayout = () => {
      const id = barVaultRef.current;
      if (id) void adoptBar(id);
    };
    const onRevealFile = (event: Event) => {
      const { path, vaultId } = (event as CustomEvent<{ path: string; vaultId: string }>).detail;
      if (barVaultRef.current !== vaultId) return;
      const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      leaveThen(() => setNav(st => pushEntry(st, { kind: "folder", path: folder })));
    };
    window.addEventListener("m-reveal-file", onRevealFile);
    window.addEventListener("m-vault-changed", onChanged);
    window.addEventListener("m-vault-switched", onSwitched);
    window.addEventListener("m-settings-changed", onSettings);
    window.addEventListener(BAR_LAYOUT_CHANGED_EVENT, onBarLayout);
    return () => {
      window.removeEventListener("m-vault-changed", onChanged);
      window.removeEventListener("m-vault-switched", onSwitched);
      window.removeEventListener("m-settings-changed", onSettings);
      window.removeEventListener("m-reveal-file", onRevealFile);
      window.removeEventListener(BAR_LAYOUT_CHANGED_EVENT, onBarLayout);
    };
  }, [adoptBar]);

  // Live snapshot retention (package G): settings changes reach the active
  // vault's backup adapter without a reboot.
  useEffect(() => {
    if (!vault?.backup) return;
    const onSettings = () => {
      const ms = getMobileSettings();
      vault.backup?.updatePolicy({
        minSnapshotIntervalSeconds: ms.backupIntervalSeconds,
        maxBackupsPerFile: ms.backupMaxPerFile,
        maxAgeDays: ms.backupMaxAgeDays,
      });
    };
    window.addEventListener("m-settings-changed", onSettings);
    return () => window.removeEventListener("m-settings-changed", onSettings);
  }, [vault]);

  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);

  useSoftKeyboard(setIsKeyboardOpen);

  // Connect-time folder pick (#10): the OAuth redirect fires this event once it
  // holds a token; the picker browses the cloud folders and finishConnect then
  // creates the (fresh, isolated) vault with the chosen root.
  // The sheet listens itself (`PendingConnectFolderPick`, an effect of a
  // child, so it listens before this one restores).
  useEffect(() => {
    void restorePendingConnect().catch(reportingTo("connect:pending"));
  }, []);

  // OAuth redirect (M3): the system browser returns via the custom scheme.
  // appUrlOpen covers the warm app; getLaunchUrl covers a cold start where
  // the redirect itself launched the app.
  useEffect(() => {
    let removed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener("appUrlOpen", ({ url }) => {
      void routeAppUrl(url);
    }).then((h) => {
      if (removed) void h.remove();
      else handle = h;
    });
    // What the system says about the last time this app ended (Android 17's
    // memory limiter kills without a word) — folded into the diagnostics once
    // per start, before anything else can be blamed (plan 2026-09-04, P1).
    void recordProcessExitsOnBoot();
    void CapApp.getLaunchUrl().then((r) => {
      if (r?.url) void routeAppUrl(r.url);
    });
    // A WebView pauses its timers in the background, so every cycle that would
    // tick on its own has to be caught up on return. What that means in detail
    // lives in services/appLifecycle.
    let stateHandle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) onAppForeground();
      else {
        saveMobileStartupSnapshot(barVaultRef.current);
        onAppBackground();
      }
    }).then((h) => {
      if (removed) void h.remove();
      else stateHandle = h;
    });
    const onHide = () => {
      if (document.visibilityState === "hidden") saveMobileStartupSnapshot(barVaultRef.current);
    };
    const onPageHide = () => saveMobileStartupSnapshot(barVaultRef.current);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      removed = true;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      if (handle) void handle.remove();
      if (stateHandle) void stateHandle.remove();
    };
  }, []);

  // Android back gesture/button: overlay first, then the active tab's stack;
  // minimize only from a tab root (platform convention).
  useEffect(() => {
    let removed = false;
    let handle: { remove: () => Promise<void> } | undefined;
    void CapApp.addListener("backButton", () => {
      // A sheet is navigation state (S12): back closes the topmost one and
      // stops there, instead of popping the screen out from under it.
      if (closeTopSheet()) return;
      const { next, minimize } = backStep(navRef.current);
      if (minimize) {
        void CapApp.minimizeApp();
        return;
      }
      void askBeforeLeaving().then((ok) => {
        if (!ok) return;
        setNav(next);
        setBump((n) => n + 1);
      });
    }).then((h) => {
      if (removed) void h.remove();
      else handle = h;
    });
    return () => {
      removed = true;
      if (handle) void handle.remove();
    };
  }, []);

  useConnectRun(setNav);
  useDeepLinkNav(setNav);
  useFolderLinkNav(setNav, barVaultRef);

  // Whether a tablet stands two columns, and whether the navigator is folded
  // away. Above the early return with the rest: it holds state and a
  // subscription, so skipping it on the render without a vault would change
  // the hook order on the next one.
  const { splitPossible, twoColumn, navCollapsed, toggleNav } = useAdaptiveSplit(onboarded);

  useCommentShell(vault, useCallback((entry) => leaveThen(() => setNav((s) => pushEntry(s, entry))), []));
  const [ai, aiHost] = useMobileAiHosted(vault, () => commandNotePath(nav));
  const startupSnapshot = loadMobileStartupSnapshot(vault?.vaultId ?? (boot.kind === "opening" ? boot.vaultId : null));
  const [shellHydrated, setShellHydrated] = useState(false);
  useEffect(() => {
    if (!vault || !startupSnapshot) {
      setShellHydrated(false);
      return;
    }
    let settled = false;
    let settleTimer: number | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      requestAnimationFrame(() => setShellHydrated(true));
    };
    const snapshotIsNote = startupSnapshot.html.includes("m-page--note");
    const maxTimer = window.setTimeout(finish, snapshotIsNote ? 3000 : 2500);
    const poll = window.setInterval(() => {
      if (snapshotIsNote) {
        const noteEl =
          document.querySelector<HTMLElement>('[data-live-shell="1"] .m-page--note .cm-content') ??
          document.querySelector<HTMLElement>('[data-live-shell="1"] .m-page--note .pv-reader');
        const hasNote = Boolean(noteEl && noteEl.innerText.trim().length > 0);
        if (hasNote && settleTimer === null) {
          settleTimer = window.setTimeout(finish, 500);
        }
        return;
      }
      const col = document.querySelector<HTMLElement>('[data-live-shell="1"] .m-col');
      const hasContent = Boolean(col && col.innerText.trim().length > 20);
      if (hasContent && settleTimer === null) {
        settleTimer = window.setTimeout(finish, 350);
      }
    }, 100);
    return () => {
      settled = true;
      window.clearTimeout(maxTimer);
      window.clearInterval(poll);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [vault?.vaultId, Boolean(startupSnapshot)]);

  const showSnapshotOverlay = Boolean(startupSnapshot) && (!vault ? boot.kind === "opening" : !shellHydrated);

  if (!vault) {
    return (
      <>
        {showSnapshotOverlay && startupSnapshot && <StartupSnapshotOverlay snapshot={startupSnapshot} loading />}
        {!showSnapshotOverlay && <VaultBootSurface boot={boot} />}
      </>
    );
  }

  const top = navTop(nav);

  // push / pop / replace live together in services/navActions: `pop` is the
  // only asynchronous one, and that asymmetry is what #47 tripped over.
  const { push, pop, done, replace } = createNavActions(setNav, setBump);


  // What a tapped vault path becomes. Declared before `openNote` because that
  // one delegates to it — an attachment must never reach the note screen.
  const openAttachment = makeOpenAttachment(vault, (path) => push({ kind: "imageviewer", path }), () =>
    toast.warning(t("mobile.openAttachmentFailed")),
  );

  const openNote = (path: string) => {
    // Databases, images and attachments are routed by the feature (issue #55);
    // every path into the app comes through here, so this is the one gate.
    if (routeVaultPath(path, { openBase: (p) => push({ kind: "base", path: p }), openAttachment })) return;
    void vaultOps.noteOpened(vault, path); // real MRU (B2) + next cold start (T6)
    push({ kind: "note", path });
  };
  const openBase = (path: string) => {
    if (!isBaseConfigPath(path)) return openNote(path); // The one gate: only a .base is a database (review home-bookmark-chips-1).
    // Databases join the "Zuletzt" carousel too (mockup 1 shows one).
    void vaultOps.pushRecent(vault, path);
    push({ kind: "base", path });
  };

  /** The folder the user is looking at (capture + new-folder context). */
  const browseFolder = () => {
    return activeFolderPath(nav);
  };

  const capture = () => {
    // Context-aware (P3): capture into the folder the user is looking at, else
    // the configurable inbox (R3.6). `createNote` asks for the note's type.
    const folder = browseFolder() || getMobileSettings().inboxFolder;
    void vaultOps.createNote(vault, folder).then((path) => {
      // null = the template's questions were cancelled, so nothing was created.
      if (path) setNav((s) => pushCapturedNote(s, slots, path));
    });
  };

  const openDaily = (iso: string) => {
    // Push into the current context: back returns to Today/Calendar (R2).
    // Fresh dailies seed from the configured template (package I).
    void vaultOps.ensureDailyNote(vault, dayOfIso(iso)).then((daily) => {
      // null = the daily template's questions were cancelled, so no note exists.
      if (daily) openNote(daily.path);
    });
  };

  const runPendingIntents = (
    <PendingIntentRunner
      onCapture={() => leaveThen(capture)}
      onNewTask={() => void newInTab("task", "tasks", setNav)}
      onJournal={() => setJournalCapture({ text: "" })}
      onOpenCalendar={(focus) => leaveThen(() => setNav((n) => pushEntry(n, calendarEntry(focus))))}
      onOpenNote={(path) => leaveThen(() => openNote(path))}
      onOpenToday={() => leaveThen(() => openDaily(journalTodayKey()))}
      pendingShortcut={pendingShortcut}
      setPendingShortcut={setPendingShortcut}
      vault={vault}
    />
  );

  // Input surfaces hide the bar (see navigation.hidesTabBar): a tap on it
  // clears the overlay and would drop the unfinished work behind them.
  // The bar hides on surfaces that hold an unfinished input, because a tap on
  // it drops the overlay stack and the draft with it. A RAIL does not have that
  // problem — it is not under the thumb, and the leave guard asks either way —
  // so from medium the navigation stays where a wide window expects it (S14).
  const focusedSetup = isFocusedSetup(top, !!connectionRun?.pending.length);
  const barHidden = focusedSetup || (hidesTabBar(top) && windowClass === "compact");

  const finishOnboarding = (way: OnboardingWay) => {
    const done = () => {
      void markReleaseDialogSeen(); // the welcome screen IS the first run (H5)
      setReleaseDialog("none");
      setOnboarded(true);
      void updateMobileSettings({ onboarded: true });
    };
    if (way === "existing") {
      // "I already have a vault" (O8): the screen stays until a way in was
      // actually taken — a cancelled sheet or folder picker is not a start.
      void (async () => {
        const how = await chooseExistingVault();
        if (how === "folder" && !(await createVaultInPickedFolder())) return;
        if (how === null) return;
        done();
        if (how === "cloud") push({ kind: "cloudconnect", path: "files" });
      })().catch((e) => console.error("existing vault failed", e));
      return;
    }
    done();
    // Import (O8, as on the desktop's welcome): into the vault this boot made.
    if (way === "import") return void push({ kind: "importwizard", path: "" });
    if (way === "cloud") {
      // Cloud branch (2026-07-13): existing vault vs. a NEW vault in the cloud
      // (order: place -> template -> connection, matching the desktop splash).
      void (async () => {
        const choice = await mActions({ // first step of a fork (E20): nothing preselected
          title: t("mobile.onboardingCloud"),
          options: [
            { value: "existing", label: t("mobile.onboardingCloudExisting"), desc: t("mobile.onboardingCloudExistingDesc") },
            { value: "new", label: t("mobile.onboardingCloudNew"), desc: t("mobile.onboardingCloudNewDesc") },
          ],
        });
        if (choice === "existing") {
          push({ kind: "cloudconnect", path: "files" });
        } else if (choice === "new") {
          const pick = await pickVaultTemplate();
          if (pick === null) return;
          push({ kind: "cloudconnect", path: "files", createTemplateId: pick.id });
        }
      })();
      return;
    }
    // Local start: offer the shared structure templates (package I). Only a
    // vault this boot created gets the offer — the one-time onboarding also
    // shows once on existing installs, whose content must never gain folders.
    // A dismissed sheet is an empty vault, as before.
    void (async () => {
      if (!vault.claimTemplateCreation()) return;
      const def = (await pickVaultTemplate())?.def ?? null;
      // A failed attempt takes back what it wrote and is said, with a second try (third review of O8).
      const write = (track: TrackWrites) => scaffoldVaultTemplate({
        adapter: track(vault.belowChain),
        isNewVault: vault.freshlySeeded,
        template: def,
        vaultName: "Plainva",
        subfoldersHeading: t("indexMd.subfoldersHeading"),
      });
      const root = vault.containerRoot; // a freshly seeded vault is always a container
      const made = await writeWithRetry((onTakenBack) => (root ? writeNewVault(root, sandboxNewVaultPorts, write, { onTakenBack }) : write((a) => a)));
      if (!made) return;
      await applyTemplateSettings(def?.settings);
      await vault.indexer?.indexVaultFull("vault template");
      window.dispatchEvent(new CustomEvent("m-vault-changed"));
    })().catch((e) => console.error("template scaffold failed", e));
  };

  // Create a NEW vault on demand (Vaults section), 2026-07-13 order: place
  // (on this device / online) -> structure template -> destination. The online
  // branch hands the template to the connect screen; local continues here.
  const createVaultFlow = () => {
    void (async () => {
      const where = await chooseVaultPlace();
      if (where === null) return;
      if (where === "folder") { await createVaultInPickedFolder(); return; }
      const pick = await pickVaultTemplate();
      if (pick === null) return;
      if (where === "online") {
        push({ kind: "cloudconnect", path: "files", createTemplateId: pick.id });
        return;
      }
      const { value: rawName, cancelled } = await mPrompt({
        title: t("mobile.vaultCreate"),
        message: t("mobile.vaultCreateName"),
      });
      const name = rawName?.trim();
      if (cancelled || !name) return;
      const def = pick.def;
      if (!(await createLocalVault(name, def))) return;
      const nv = await getMobileVault();
      if (def) {
        await applyTemplateSettings(def.settings);
        await nv.indexer?.indexVaultFull("vault template");
      }
      window.dispatchEvent(new CustomEvent("m-vault-changed"));
    })().catch((e) => console.error("create vault failed", e));
  };

  const quickNewFolder = () => {
    setQuickCreate(false);
    createFolderPrompt(vault, browseFolder(), t);
  };

  const quickNewFromTemplate = (item: { path: string; title: string }) => {
    void newNoteFromTemplate(vault, t, item, browseFolder() || getMobileSettings().inboxFolder).then((p) => {
      if (p) setNav((s) => pushCapturedNote(s, slots, p));
    });
  };

  // Create a fresh template (parity gap template-authoring); the prompt and
  // the shared rule live in services/templatePrompt.
  const quickCreateTemplate = () => {
    void createTemplatePrompt(vault, t).then((created) => {
      if (created) setNav((s) => pushCapturedNote(s, slots, created));
    });
  };

  // New database (R4.5): name prompt, stored in the folder the user is
  // looking at, one table view sourced on that folder (shared serializer).
  const quickNewDatabase = () => {
    setQuickCreate(false);
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("mobile.newDatabase"),
        message: t("mobile.newDatabasePrompt"),
      });
      const name = value?.trim().replace(/[\\/]/g, "-");
      if (cancelled || !name) return;
      const path = await createDatabase(vault, browseFolder(), name, t("database.viewTable"));
      // Mini wizard (E3): a fresh database opens straight into configure.
      push({ kind: "base", path, configOpen: true });
    })();
  };

  // What this shell can do, from the shared registry (S15). The list is built
  // per render because availability is a question, not a constant — a
  // note-scoped command must not linger after the note closes.
  /**
   * "New …" in the catalog's vocabulary (Design-Runde E4) — the FAB and the
   * palette read the same handlers, so both offer the same things in the same
   * groups and order as the desktop. A term and a task are made where they
   * live: the tab opens and takes the request.
   */
  const newHandlers: NewHandlers = {
    note: capture,
    noteFromTemplate: () => setFromTemplate(true),
    daily: () => openDaily(journalTodayKey()),
    journal: () => setJournalCapture({ text: "" }),
    folder: quickNewFolder,
    base: quickNewDatabase,
    event: () => void newInTab("event", "today", setNav),
    task: () => void newInTab("task", "tasks", setNav),
  };
  const openTab = (id: TabScreenId) => () => setNav((st) => tapTab(st, id));
  const commands = buildMobileCommands({
    newNote: capture,
    newFromTemplate: () => setFromTemplate(true),
    newFolder: quickNewFolder,
    newDatabase: quickNewDatabase,
    openDaily: () => openDaily(journalTodayKey()),
    newEvent: newHandlers.event,
    newTask: newHandlers.task,
    newJournalEntry: newHandlers.journal,
    // The areas of the bar, each by its tab — Today among them, as the desktop's "Open Today" (plan C5).
    openJournal: openTab("journal"), openToday: openTab("today"), openGraph: openTab("graph"), openTasks: openTab("tasks"), openCalendar: openTab("calendar"), openMail: openTab("mail"),
    openSearch: () => push({ kind: "search", path: "" }),
    openFindReplace: () => push({ kind: "findreplace", path: "" }),
    openSettings: () => push({ kind: "settings", path: "" }),
    switchVault: () => push({ kind: "vaults", path: "" }),
    refreshVault: () => setBump((n) => n + 1),
    // Six the phone served on a screen of its own and the palette now reaches
    // too: each leads to that screen or runs the function its row runs.
    newTemplate: quickCreateTemplate,
    openComments: openTab("comments"),
    openImport: () => push({ kind: "importwizard", path: "" }),
    backupNow: () => void backupVaultNow(vault, archiveName),
    rebuildIndex: () => void rebuildVaultIndex(vault),
    updateIndexes: () => push({ kind: "overviews", path: "" }),
    activeNote: () => commandNotePath(nav),
    openAi: ai.palette.openAi, runAiSkill: ai.palette.runAiSkill, aiSkills: ai.palette.aiSkills,
  });

  const routeCtx = {
    vault, vaultName, bump, push, pop, done, replace, setNav,
    openNote, openBase, openDaily, createVaultFlow, quickNewDatabase,
    openAttachment,
    captureNote: capture,
    captureJournal: (text = "") => setJournalCapture({ text }),
    commands,
    barLayout, onBarLayout,
  };

  const hasFab = onboarded && showsCaptureFab(top, nav.activeTab); // the strip: reservesFabStrip
  return (
    <>
    {showSnapshotOverlay && startupSnapshot && <StartupSnapshotOverlay snapshot={startupSnapshot} loading />}
    <ShellProviders index={vault.queryService ?? null} embeddings={ai.embeddings} gists={ai.gists}>
    <div
      data-live-shell="1"
      className={`m-app${isKeyboardOpen ? " is-keyboard-open" : ""}${onboarded && reservesFabStrip(top, nav.activeTab) ? " has-fab" : ""}`}
      style={showSnapshotOverlay ? { opacity: 0, pointerEvents: "none" } : undefined}
    >
      {runPendingIntents}
      <AreaBoundary area="shell:shareInbox" size="quiet"><ShareInbox key={vault.vaultId} vault={vault} vaultName={vaultName} onChooseVault={() => push({ kind: "vaults", path: "" })} onUnlock={() => push({ kind: "settingsArea", path: "security" })} onImported={(path) => setNav(state => pushCapturedNote(state, slots, path))} /></AreaBoundary>
      <AreaBoundary area="shell:indexNotice" size="quiet"><IndexBuildNotice vaultId={vault.vaultId} indexClosed={vault.indexClosed} failure={vault.indexDatabaseFailure} onRebuild={rebuildActiveIndexDatabase} /></AreaBoundary>
      {!onboarded && <AreaBoundary area="shell:onboarding" placeClassName="m-onboarding"><OnboardingChoice onChoose={finishOnboarding} /></AreaBoundary>}

      <AdaptiveLayout activeTab={nav.activeTab} ctx={routeCtx} nav={nav} top={top} twoColumn={twoColumn} suppressMotion={showSnapshotOverlay} />

      {/* Capture floats above the bar on tab roots and folder screens only. */}
      {hasFab && (
        <AreaBoundary area="shell:fab" placeClassName="m-fab-float m-fab-float--above-tabs" size="icon"><FabMenu
          icon={<Plus size={ICON.touch} />}
          items={newEntries(t, newHandlers).flatMap((g) =>
            g.items.map((it) => ({ icon: <it.icon size={ICON.head} />, label: it.label, group: g.id, onClick: it.run })),
          )}
          label={t("mobile.quickCreate")}
          onOpenChange={setQuickCreate}
          open={quickCreate}
        /></AreaBoundary>
      )}

      {!barHidden && (
        <AreaBoundary area="shell:navbar" placeClassName="m-tabbar" size="strip"><NavBar
          activeTab={barMark(nav, slots).tab}
          areasActive={barMark(nav, slots).areas}
          areasOpen={areasOpen}
          navCollapsed={navCollapsed}
          onOpenAreas={() => setAreasOpen(true)}
          onOpenSettings={() => leaveThen(() => setNav((st) => pushEntry({ ...st, overlay: [] }, { kind: "settings", path: "" })))}
          onPick={(id) => void tabTapped(id, setNav)}
          onToggleNav={splitPossible ? toggleNav : undefined}
          tabs={slots}
        /></AreaBoundary>
      )}

      <AreaBoundary area="sheet:startup" size="dialog"><StartupSheets
        onOpenOkf={() => leaveThen(() => setNav((s) => pushEntry({ ...s, overlay: [] }, { kind: "okfconversion", path: "" })))}
        onReleaseSeen={() => setReleaseDialog("none")}
        releaseDialog={releaseDialog}
        showRelease={onboarded}
        vault={vault}
      /></AreaBoundary>

      {areasOpen && (
        <AreaBoundary area="sheet:areas" size="dialog" exit={{ label: t("common.close"), onExit: () => setAreasOpen(false) }}><AreasSheet
          active={currentArea(nav)}
          order={withoutAiArea(barLayout, ai.enabled)}
          onArrange={() => {
            setAreasOpen(false);
            // Straight to the setting that arranges the bar — noticing "this
            // should be in the bar" and fixing it is one tap apart.
            leaveThen(() => setNav((s) => pushEntry({ ...s, overlay: [] }, { kind: "more", path: "" })));
          }}
          onClose={() => setAreasOpen(false)}
          onPick={(id) => {
            setAreasOpen(false);
            haptics.light();
            // In the bar → switch tabs. Outside it → push the screen as an
            // overlay, so back returns to where the user came from.
            leaveThen(() => setNav((s) =>
              slots.includes(id)
                ? tapTab(s, id)
                : pushEntry({ ...s, overlay: [] }, SCREEN_ENTRY[id])
            ));
          }}
        /></AreaBoundary>
      )}
      <PendingConnectFolderPick />
      {journalCapture && (
        <AreaBoundary area="sheet:journalCapture" size="dialog" exit={{ label: t("common.close"), onExit: () => setJournalCapture(null) }}><JournalCaptureSheet
          initialText={journalCapture.text}
          onClose={() => setJournalCapture(null)}
          onSwitchToTask={(text) => void newInTab("task", "tasks", setNav, text).then((went) => { if (went) { setJournalCapture(null); toast.info(t("journal.handoverTask")); } })}
          vault={vault}
        /></AreaBoundary>
      )}
      {aiHost}<AreaBoundary area="sheet:ai" size="dialog"><MobileAiShell ai={ai} {...aiShellRoutes({ ai, vault, openNote, push, setNav, commands, aiInBar: slots.includes("ai") })} /></AreaBoundary>
      {fromTemplate && (
        <AreaBoundary area="sheet:template" size="dialog" exit={{ label: t("common.close"), onExit: () => setFromTemplate(false) }}><TemplatePickSheet
          onClose={() => setFromTemplate(false)}
          onPick={quickNewFromTemplate}
          onCreate={quickCreateTemplate}
          title={t("mobile.newFromTemplate")}
          vault={vault}
        /></AreaBoundary>
      )}
    </div>
    </ShellProviders>
    </>
  );
}

/** Executes parked package-J intents once the vault closures exist (hook-rule safe). */
