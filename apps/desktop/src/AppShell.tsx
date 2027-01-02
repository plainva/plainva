import { useWindowBookmarks } from "./hooks/useWindowBookmarks";
import { usePathChangeFollow } from "./hooks/usePathChangeFollow";
import { useTabTransferSource, useTabTransferTarget } from "./hooks/useTabTransfer";
import { useReturnedCaptures } from "./hooks/useReturnedCaptures";
import { COMPARISON_PREFIX } from "./services/comparisonWindow";
import { PATH_RENAMED_EVENT, type FileMovedDetail } from "./services/fileMoved";
const ComparisonWindow = deferredPart(() => import("./components/ComparisonWindow").then((m) => m.ComparisonWindow));
import { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef, useSyncExternalStore, Fragment, type MouseEvent as ReactMouseEvent, type CSSProperties, Suspense } from "react";
import { useTranslation } from "react-i18next";
import { applyIndexChanges } from "./services/fileActions";
import { onTrayJournal, onTrayNewTask } from "./services/background";
import { copyDesktopNoteLink, hasNoteLink, useDesktopNoteLinks } from "./services/noteLinkReceiver";
import { onWorkspaceClosedChange, workspaceClosedHere } from "./services/workspaceSecurity/workspaceClosed";
import { openAttachmentExternally } from "./services/openAttachment";
import { useVault } from "./contexts/VaultContext";
// Rarely-shown surfaces load lazily (P2.9): none of these are needed to
// paint the first frame, and each becomes its own chunk that only ever
// downloads when the user opens it.
import type { CompareSubject } from "./components/CompareModal";
const CompareModal = deferredPart(() => import("./components/CompareModal").then((m) => m.CompareModal));
const DeletedFilesModal = deferredPart(() => import("./components/DeletedFilesModal").then((m) => m.DeletedFilesModal));
const ImageViewer = deferredPart(() => import("./components/ImageViewer").then((m) => m.ImageViewer));
import { RecentSearchesPopover } from "./components/RecentSearchesPopover";
import { VaultSwitcher } from "./components/VaultSwitcher";
import type { ShellCapabilities } from "./shellCapabilities";
import { AreaBoundary, dateOfDayKey, EmptyState, FirstNotePrompt, GRAPH_TRAIL_EVENT, ICON, IconButton, isBaseConfigPath, isImagePath, journalToday, noteDisplayName, RECENTS_MAX, parkTreeReveal, rememberSearch, SearchField, ShortcutHints, useStableHandler, useVaultEmptiness } from "@plainva/ui";
import { aiModule, AiSessionContext, LocalModelsProvider, reportingTo } from "@plainva/ui";
import { createIndexAutoUpdater, notifyFileOps, updateAllManagedIndexes, type FileOp } from "./services/indexMdAutoUpdate";
import { FileTree } from "./components/FileTree";
import { DatabasesList } from "./components/DatabasesList";
import { LeftPinnedSections } from "./components/LeftPinnedSections";
import { LeftSidebarTabs } from "./components/LeftSidebarTabs";
import { RIGHT_SIDEBAR_CHOSEN_KEY, RIGHT_SIDEBAR_WIDTH_KEY, rightSidebarWidthFrom, useSidebarStep } from "./lib/sidebarStep";
const Editor = deferredPart(() => import('./components/Editor').then((m) => m.Editor));
const VaultGraphView = deferredPart(() => import('./components/graph/VaultGraphView').then((m) => m.VaultGraphView));
const TasksView = deferredPart(() => import('./components/tasks/TasksView').then((m) => m.TasksView));
const CalendarView = deferredPart(() => import('./components/pimcal/CalendarView').then((m) => m.CalendarView));
// The series expansion for "Try again" on a lost new event: loaded with the calendar's code, never with the start (issue 119).
const loadSeriesExpansion = () => loadPart(() => import("./services/pim/seriesExpansion")).then((m) => m.expandEventDraft);
const MailView = deferredPart(() => import('./components/mail/MailView').then((m) => m.MailView));
const CommentsOverview = deferredPart(() => import('./components/comments/CommentsOverview').then((m) => m.CommentsOverview));
const JournalView = deferredPart(() => import('./components/journal/JournalView').then((m) => m.JournalView));
const TodayView = deferredPart(() => import('./components/today/TodayView').then((m) => m.TodayView));
const AiTabView = deferredPart(() => import('./components/ai/AiTabView').then((m) => m.AiTabView));
const AiCompanion = deferredPart(() => import('./components/ai/AiCompanion').then((m) => m.AiCompanion));
const McpPairing = deferredPart(() => import('./components/ai/McpPairing').then((m) => m.McpPairing));
const McpPlanDialog = deferredPart(() => import('./components/ai/McpPlanDialog').then((m) => m.McpPlanDialog));
const LearnDialogs = deferredPart(() => import('./components/ai/LearnDialogs').then((m) => m.LearnDialogs));
const VaultFindReplaceModal = deferredPart(() => import('./components/VaultFindReplaceModal').then((m) => m.VaultFindReplaceModal));
import { todayRequests } from './components/today/todayRequests';
const JournalCaptureDialog = deferredPart(() => import('./components/journal/JournalCaptureDialog').then((m) => m.JournalCaptureDialog));
import { GRAPH_TAB_PATH, TASKS_TAB_PATH, CALENDAR_TAB_PATH, MAIL_TAB_PATH, COMMENTS_TAB_PATH, JOURNAL_TAB_PATH, TODAY_TAB_PATH, AI_TAB_PATH, isVirtualPath, tabAreaName } from "./components/graph/virtualPaths";
// The AI (performance plan L5): its host and its surfaces load once the AI was asked for, never with the start.
const AiSelectionMenu = deferredPart(() => import("./components/ai/AiSelectionButton").then((m) => m.AiSelectionMenu));
const DesktopAiHost = deferredPart(() => import("./components/ai/DesktopAiHost").then((m) => m.DesktopAiHost));
const ActiveSearchModeSwitch = deferredAiPart("ActiveSearchModeSwitch");
import { AiCommandSourceLink } from "./components/ai/aiCommandSource";
import { DESKTOP_AI_ABSENT, sameAiReport } from "./components/ai/aiAbsent";
import type { DesktopAiReport } from "./components/ai/DesktopAiHost";
import { startDesktopAiIfOn, useDesktopAiRequested } from "./services/ai/desktopAiLoader";
import { commentLockState, requestCalendarDay, requestCommentJump, type CommentNotificationNote } from "@plainva/ui";
// A database opens in a tab of its own: its viewer loads with the first one (performance plan L5).
const BaseViewer = deferredPart(() => import("./components/BaseViewer").then((m) => m.BaseViewer), { prefetch: true });
import { CascadeDeleteHost } from "./components/CascadeDeleteHost";
import { requestCascadeDelete } from "./services/cascadeDelete";
import { QuickSwitcher } from "./components/QuickSwitcher";
import { TemplatePickerModal } from "./components/TemplatePickerModal";
import { TitleBar } from "./components/TitleBar";
import { AppRibbon } from "./components/AppRibbon";
import { StatusBar } from "./components/StatusBar";
import { RightSidebar } from "./components/RightSidebar";
import { DropdownMenu } from "./components/DropdownMenu";
import { PaneTabStrip } from "./components/PaneTabStrip";
import { TabContextMenu } from "./components/TabContextMenu";
import { useActiveDrag } from "./components/tabStrip";
import { usePaneLayout } from "./hooks/usePaneLayout";
import { listExistingDailyNotes, resolveActiveDailyNoteDate } from "./services/dailyNotes";
import { useDailyNoteAction } from "./hooks/useDailyNoteAction";
import { useFirstPullPending } from "./services/syncStatusStore";
import { activeDocument } from "./services/activeDocument";
import { TagTree } from "./components/TagTree";
import { appConfirm } from "./services/appDialogs";
import { getConfiguredNoteType, buildNewNoteContent } from "./services/newNote";
import { markFreshNote, useCreatedEventWatch, wikiTargetToPath } from "@plainva/ui";
import { getAskBeforeCreateLink } from "./services/linkCreatePrompt";
import { errorText, toast } from "@plainva/ui";
import { requestSaveFlush } from "./services/saveFlush";
import { Button } from "@plainva/ui";
import { CommandPalette } from "./components/CommandPalette";
import { appliedTheme, buildAppCommands, newEntries, newHandlersOf, requestNew } from "@plainva/ui";
import { toggleLightDark } from "./services/theme";
import { Plus, ChevronsDownUp, ChevronsUpDown, FileText, FolderTree, RefreshCw, ArrowUpDown, X } from "lucide-react";
import { nextFolderSort, readStoredFolderSort, writeStoredFolderSort, type FolderSort, type FolderSortKey,
  SEARCH_SORT_KEYS, listSortLabelKey, nextSearchSort, readStoredSearchSort, writeStoredSearchSort, type SearchSort, type SearchSortKey } from "@plainva/ui";
import { useDebouncedValue } from "@plainva/ui";
import { stripFrontmatter, frontmatterToAddress } from "@plainva/ui";
const ShortcutsModal = deferredPart(() => import("./components/ShortcutsModal").then((m) => m.ShortcutsModal));
import {
  openOrFocusContent,
  openPresetWindow,
  openFullWindow,
} from "./services/windowManager";
import { currentWindowParams, isOwnerWindow, windowStateKey } from "./services/windowContext";
import { detectMac } from "./components/WindowControls";
import { useJournalEntryStands, useQuickCaptureSink } from "./hooks/useJournal";
import { useDayBoundary } from "./hooks/useDayBoundary";
import "./App.css";
import { newNoteOpensInNewTab } from "./services/newNoteTab";
import { useVaultLabels, vaultLabel } from "./services/vaultNames";
import { deferredAiPart, deferredPart, prefetchDeferredParts } from "./lib/deferredParts";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * The recents service is loaded on demand, never at App's module init.
 *
 * Importing it statically put it in the chunk that initialises alongside
 * VaultContext, and rolldown then emitted an interop call there that ran
 * before the chunk it referenced — the production bundle died on startup
 * while dev and all unit tests stayed green (the shape of `ec0b8b64`). Every
 * use here is already async, so nothing is lost by asking for it late.
 */
const recentsModule = () => loadPart(() => import("./services/recents"));

export function AppShell({ capabilities, children }: { capabilities: ShellCapabilities; children?: React.ReactNode }) {
  const { t } = useTranslation();
  const drag = useActiveDrag();
  const { vaultPath, selectVault, syncWorker, vaultAdapter, indexer, triggerFileTreeUpdate, fileTreeVersion, queryService, pimRuntime, refreshVault, rebuildIndex, listWorkspaceComments, listWorkspaceMembers, listAllWorkspaceComments, listAllPublicationComments, listOwnedPaths, getCommentSelfId, getCommentStoreState, workspaceSecurityStatus, discardLocalFork } = useVault();
  // The vault's name as the app shows it (its own, else its folder's): the files header and the overviews' heading.
  const vaultNameOf = useVaultLabels([vaultPath]);
  // Identity of this window, not a capability: it is a fact about where the
  // code runs (null in the central window), and every per-window store keys off
  // it — panes, tabs, expanded folders (plan § 5.5).
  const windowLabel = currentWindowParams().label;
  /** Spins the tree-header refresh button while a reconcile is running (P1). */
  const [refreshing, setRefreshing] = useState(false);

  // Ribbon gating (cloud-accounts split, mockup screen 6): the calendar/mail
  // actions exist only while an account carries the service. The registry is
  // reconciled here on vault boot, so migrated setups gate correctly without
  // ever opening the new settings area.
  const [cloudServices, setCloudServices] = useState<{ calendar: boolean; mail: boolean }>({ calendar: false, mail: false });
  useEffect(() => {
    if (!vaultPath) {
      setCloudServices({ calendar: false, mail: false });
      return;
    }
    let alive = true;
    const refresh = () => {
      void loadPart(() => import("./services/cloudAccounts"))
        .then((m) => m.refreshCloudAccounts(vaultPath, pimRuntime ?? null))
        .then(async (records) => {
          if (!alive) return;
          const { hasCloudService } = await loadPart(async () => {
            const { hasCloudService } = await import("@plainva/ui");
            return { hasCloudService };
          });
          setCloudServices({ calendar: hasCloudService(records, "calendar"), mail: hasCloudService(records, "mail") });
        })
        .catch(() => undefined);
    };
    // Empty calendar rows that only duplicate another of the same Nextcloud go
    // first, once per vault and runtime (GitHub issue 174), so the cards never show them.
    const runtime = pimRuntime;
    void (runtime
      ? loadPart(() => import("./services/pim/pimAccounts")).then((m) => m.foldEmptyCalendarDuplicates(runtime, vaultPath)).catch((e) => console.error("[cloudAccounts] empty duplicates", e))
      : Promise.resolve()
    ).then(() => { if (alive) refresh(); });
    window.addEventListener("plainva-cloud-accounts-changed", refresh);
    window.addEventListener("plainva-credentials-saved", refresh);
    return () => {
      alive = false;
      window.removeEventListener("plainva-cloud-accounts-changed", refresh);
      window.removeEventListener("plainva-credentials-saved", refresh);
    };
  }, [vaultPath, pimRuntime]);
  // A created event the calendar still draws from its overlay is settled here,
  // with the vault - not in a view (issue 119): by the cache whatever range
  // is shown, and by asking the provider when no sync lists it. In every
  // window; an auxiliary window asks through the central one. The overlay
  // goes when the vault is left, not when the runtime is made anew.
  useCreatedEventWatch(vaultPath, pimRuntime, loadSeriesExpansion);
  // One mailbox stored several times under one id folds back into one row
  // when the vault opens (finding 2026-11-06, M2; the phone does the same in
  // its vault boot).
  useEffect(() => {
    if (!vaultPath) return;
    void loadPart(() => import("@plainva/ui/mail")).then((m) => m.healMailAccounts(vaultPath)).catch(() => undefined);
  }, [vaultPath]);
  // Sync status is NOT read here (2026-07-06 fix): the worker flips
  // idle→syncing→idle every 15 s poll, and a real network cycle (Dropbox/…)
  // outlasts the anti-flicker delay, so the display value genuinely changes
  // twice per tick. Subscribing at the App top level therefore re-rendered the
  // WHOLE tree every 15 s — remounting the read-mode Mermaid diagram (flicker)
  // and churning the live editor around the caret (misplaced cursor), both
  // sync-only because a local vault has no worker. The two surfaces that
  // actually show sync state — the switcher cloud/error icon and the error
  // dialog — subscribe themselves as leaves (SyncSwitcherIcon / SyncErrorDialog
  // below), so a status flip re-renders only that icon, never the editor.
  // Version history + deleted-files recovery (Gesamtplan Backups &
  // Versionierung, P5/P6), opened via window events from the file tree,
  // tab context menu and the settings section.
  // Both open the ONE comparison surface (feedback round 2026-09-01, P2):
  // the version history with its timeline, or a sync-conflict copy. The
  // conflict entry is fired from the editor's conflict banner, the tree's
  // .CONFLICT context entry and the sync-error dialog's conflict rows.
  const [compareTarget, setCompareTarget] = useState<CompareSubject | null>(null);
  const [showDeletedFiles, setShowDeletedFiles] = useState(false);
  useEffect(() => {
    const onShowVersions = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string; orphan?: boolean } | undefined;
      if (detail?.path) setCompareTarget({ kind: "version", path: detail.path, orphan: detail.orphan });
    };
    const onShowDeleted = () => setShowDeletedFiles(true);
    const onResolveConflict = (e: Event) => {
      const detail = (e as CustomEvent).detail as { path?: string } | undefined;
      if (detail?.path) setCompareTarget({ kind: "conflict", conflictPath: detail.path });
    };
    // A local fork from the Security page (C36): the same window, the same exits.
    const onCompareFork = (e: Event) => {
      const detail = (e as CustomEvent).detail as { forkId?: string; originalPath?: string; forkPath?: string } | undefined;
      if (detail?.forkId && detail.originalPath && detail.forkPath) setCompareTarget({ kind: "fork", forkId: detail.forkId, originalPath: detail.originalPath, forkPath: detail.forkPath });
    };
    window.addEventListener("plainva-show-version-history", onShowVersions);
    window.addEventListener("plainva-show-deleted-files", onShowDeleted);
    window.addEventListener("plainva-resolve-conflict", onResolveConflict);
    window.addEventListener("plainva-compare-fork", onCompareFork);
    return () => {
      window.removeEventListener("plainva-show-version-history", onShowVersions);
      window.removeEventListener("plainva-show-deleted-files", onShowDeleted);
      window.removeEventListener("plainva-resolve-conflict", onResolveConflict);
      window.removeEventListener("plainva-compare-fork", onCompareFork);
    };
  }, []);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showQuickSwitcher, setShowQuickSwitcher] = useState(false);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showFindReplace, setShowFindReplace] = useState(false);
  // The journal capture (plan Journal, J4). `null` = closed; the text is what a kind switch brought along.
  // `date` is the day the entry goes to — the sidebar's pen captures into the
  // day the sidebar is about, not blindly into today (finding 2026-09-22).
  const [journalCapture, setJournalCapture] = useState<{ text: string; date?: Date } | null>(null);
  // An entry of Today's capture line whose write failed after the line was gone comes back here, in the capture
  // dialog with its text, its kind and its day — never lost (follow-up review of the day stream, FA).
  const journalEntryStands = useJournalEntryStands();
  const returnedCapture = useReturnedCaptures(vaultPath, journalEntryStands);
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showVaultMenu, setShowVaultMenu] = useState(false);
  // A client window follows the owner's vault (plan E7): it shows WHICH vault it
  // is looking at, but the switcher that would change it for the whole process
  // is not offered there at all.
  const [leftSidebarTab, setLeftSidebarTab] = useState<"files" | "tags" | "databases">("files");
  // Whether any tree folder is expanded — drives the collapse/expand-all
  // toggle in the sidebar tab row (E3 2026-07-09; reported by the FileTree).
  const [treeHasExpanded, setTreeHasExpanded] = useState(false);
  const [leftQuery, setLeftQuery] = useState("");
  // Input state stays immediate (controlled field, X button); the consumers
  // (file search, tag filter, bookmark filter) get the debounced value so
  // typing does not fire one FTS query per keystroke (plan Suche P3).
  const leftQueryDebounced = useDebouncedValue(leftQuery, 150);
  const leftSearchRef = useRef<HTMLInputElement>(null);
  // Recent searches (parity with the phone since 4ec8cd76): offered while the field is
  // focused and empty. Remembering happens on blur, not per keystroke — every
  // prefix on the way to a word would otherwise eat the five slots.
  const [leftSearchFocused, setLeftSearchFocused] = useState(false);
  const [recentSearchTick, setRecentSearchTick] = useState(0);
  const leftSearchWrapRef = useRef<HTMLDivElement>(null);
  const rememberLeftQuery = useStableHandler((q: string) => {
    if (!vaultPath || q.trim().length < 2) return;
    void rememberSearch(vaultPath, q).then(() => setRecentSearchTick((n) => n + 1)).catch(() => {});
  });
  const clearLeftQuery = () => {
    rememberLeftQuery(leftQuery);
    setLeftQuery("");
    leftSearchRef.current?.focus();
  };
  const [showNewMenu, setShowNewMenu] = useState(false);
  // Folder sort (feedback round 2026-09-01, P11): the same three keys and the
  // same device-local memory as the phone's folder view. Title A–Z is the
  // default the tree always had; the choice is remembered per device.
  const [treeSort, setTreeSort] = useState<FolderSort>(() => readStoredFolderSort());
  const [showSortMenu, setShowSortMenu] = useState(false);
  const sortBtnRef = useRef<HTMLButtonElement>(null);
  const chooseTreeSort = (key: FolderSortKey) => {
    setTreeSort((current) => {
      const next = nextFolderSort(current, key);
      writeStoredFolderSort(next);
      return next;
    });
  };
  // While a query is active the same button orders the HITS (finding
  // 2026-09-19): one control next to the search field, and it means whatever
  // the list below it currently is. Remembered per device, like the tree's.
  const [searchSort, setSearchSort] = useState<SearchSort>(() => readStoredSearchSort());
  /** The files view with a query in the field: the list below the button is search hits, not the tree. */
  const searching = leftSidebarTab === "files" && leftQueryDebounced.trim() !== "";
  /** The modifier the shortcut hints print — what is on this keyboard. */
  const modKey = detectMac() ? "⌘" : "Ctrl";
  const chooseSearchSort = (key: SearchSortKey) => {
    setSearchSort((current) => {
      const next = nextSearchSort(current, key);
      writeStoredSearchSort(next);
      return next;
    });
  };
  const [quickSwitcherNewTab, setQuickSwitcherNewTab] = useState(false);
  /** Set while the switcher picks a note for the AI context instead of opening it. */
  // What the quick switcher picks a note for, when the AI asked it to (plan KI-Harness P9-3): to pin it, or as an example of the writing style.
  const [aiPick, setAiPick] = useState<"pin" | "style" | null>(null);
  const newBtnRef = useRef<HTMLButtonElement>(null);
  const [recentPaths, setRecentPaths] = useState<string[]>([]);
  // What was opened while the strip of this vault was still being read: the
  // read (its own file, the device id first — E7) can end after a quick first
  // open, and must not take that open back off the strip.
  const openedWhileLoadingRecents = useRef<string[] | null>(null);
  const { bookmarks, toggleBookmark, moveBookmark } = useWindowBookmarks(vaultAdapter, vaultPath);
  // The two sides need different floors (plan P3): on the left a narrow strip
  // still works — file names simply truncate — while on the right no section is
  // usable below 200 px. The calendar, the property rows and the graph all need
  // real room.
  const SIDEBAR_MIN_LEFT = 150;
  const SIDEBAR_MIN_RIGHT = 200;
  const SIDEBAR_MAX = 600;
  // Sidebar geometry is WINDOW state, not vault state: each window keeps its
  // own (multi-window C4, § 5.5), the central one keeps the unscoped key.
  const readSidebarWidth = (key: string, min: number) => {
    const v = Number(localStorage.getItem(windowStateKey(key)));
    // A width stored below the new floor is lifted rather than discarded.
    return v >= min && v <= SIDEBAR_MAX ? v : Math.max(min, 250);
  };
  const [leftSidebarWidth, setLeftSidebarWidth] = useState<number>(() => readSidebarWidth("plainva-left-sidebar-width", SIDEBAR_MIN_LEFT));
  // The right panel's default is 300 px (decision E2, 2026-10-06); a width that
  // was dragged is kept. `rightSidebarWidthFrom` tells the two apart.
  const [rightSidebarWidth, setRightSidebarWidth] = useState<number>(() => rightSidebarWidthFrom(
    localStorage.getItem(windowStateKey(RIGHT_SIDEBAR_WIDTH_KEY)),
    localStorage.getItem(windowStateKey(RIGHT_SIDEBAR_CHOSEN_KEY)) === "1",
    SIDEBAR_MIN_RIGHT,
    SIDEBAR_MAX,
  ));
  // The left panel degrades in the same named steps as the right one. Measured
  // on the element rather than derived from `leftSidebarWidth`, so a collapsed
  // panel or a future non-drag resize reaches the same answer.
  const { step: leftStep, ref: leftAsideRef } = useSidebarStep();
  // Collapsible sidebars (plan Designsprache P6/L1): toggled via title-bar
  // buttons and Mod+Alt+B / Mod+Alt+R (Mod+B stays bold in the editor).
  const [leftCollapsed, setLeftCollapsed] = useState(() => localStorage.getItem(windowStateKey("plainva-left-sidebar-collapsed")) === "1");
  const [rightCollapsed, setRightCollapsed] = useState(() => {
    const global = localStorage.getItem(windowStateKey("plainva-right-sidebar-collapsed"));
    if (global !== null) return global === "1";
    // One-time migration from the former per-view model: the note/editor
    // preference is the only one with meaningful contextual content.
    // The legacy key is the central window's alone — a second window did not
    // exist when it was written, and reading it here would seed every new
    // window from a preference somebody set years ago in another one.
    const legacyEditor = localStorage.getItem("plainva-right-collapsed-editor");
    if (legacyEditor !== null) {
      localStorage.setItem(windowStateKey("plainva-right-sidebar-collapsed"), legacyEditor);
      return legacyEditor === "1";
    }
    return false;
  });
  // The user's sidebar choice is global. Full-surface/non-note tabs temporarily
  // close it because their context panels have no useful active document; that
  // temporary state must not overwrite what comes back for the next note.
  const tabKindOf = (p: string | null): "editor" | "base" | "graph" | "tasks" | "calendar" | "mail" | "comments" | "journal" | "today" | "ai" =>
    p === GRAPH_TAB_PATH ? "graph" : p === TASKS_TAB_PATH ? "tasks" : p === CALENDAR_TAB_PATH ? "calendar" : p === MAIL_TAB_PATH ? "mail" : p === COMMENTS_TAB_PATH ? "comments" : p === JOURNAL_TAB_PATH ? "journal" : p === TODAY_TAB_PATH ? "today" : p === AI_TAB_PATH ? "ai" : p?.toLowerCase().endsWith(".base") ? "base" : "editor";
  const rightCollapsedFor = (kind: "editor" | "base" | "graph" | "tasks" | "calendar" | "mail" | "comments" | "journal" | "today" | "ai"): boolean => {
    if (kind !== "editor") return true;
    return localStorage.getItem(windowStateKey("plainva-right-sidebar-collapsed")) === "1";
  };
  // Focus mode (P7.4): one command collapses BOTH sidebars; invoking it again
  // restores the layout from before. Transient — nothing is persisted.
  const [focusReturn, setFocusReturn] = useState<{ left: boolean; right: boolean } | null>(null);
  const [tabMenu, setTabMenu] = useState<{ paneIndex: number; tabIndex: number; x: number; y: number } | null>(null);

  // Panes/tabs/active-file layout + per-vault persistence live in usePaneLayout (plan D1);
  // App only wires the returned operations to the UI. Opening a path is tracked as a recent
  // file; a fresh split pane asks us to open the quick switcher so the user picks a document.
  const validatePath = useCallback(async (p: string) => {
    try { return vaultAdapter ? await vaultAdapter.exists(p) : false; } catch { return false; }
  }, [vaultAdapter]);
  const {
    layout, layoutReady, adoptTransferredTab, splitRatio, activePane, activePath, isSplit, activeSplitDirection,
    openTab, openInFocusedPane, focusOrOpenVirtual, openInOtherPane, openPathInSplit, navigateTab, selectTab, closeTab, closeTabsBulk, toggleTabPinned, closeTabsByPrefix, closeDeletedTabs,
    renameTabPrefix, focusPane, splitEditor, splitEditorWithTab, moveTabTo, setSplitRatio, normalizeNow,
  } = usePaneLayout({
    vaultPath,
    validatePath,
    // The strip updates at once and the file follows (C12/S20): the shared
    // contract owns the grammar, the click must not wait for a write.
    onOpenPath: (p) => {
      setRecentPaths((prev) => [p, ...prev.filter((x) => x !== p)].slice(0, RECENTS_MAX));
      openedWhileLoadingRecents.current?.unshift(p);
      if (vaultAdapter) void recentsModule().then((m) => m.pushRecent(vaultAdapter, p)).catch(() => undefined);
    },
    // (P7.2 continues below the hook: the per-kind right-sidebar apply effect
    // needs activePath, which this hook provides.)
    onRequestPick: () => { setQuickSwitcherNewTab(false); setShowQuickSwitcher(true); },
    // An attachment goes to the OS, which knows what a PDF is and Plainva does
    // not (issue #55). The only case that stays visible in Plainva is failure —
    // and then the message names the file and the reason, because "could not be
    // opened" alone leaves the user with nothing to do.
    openExternally: (p) => {
      if (!vaultPath) return;
      void openAttachmentExternally(vaultPath, p, t, vaultAdapter);
    },
    // Client windows ask the owner before drawing anything (multi-window C1);
    // the central window holds the registry and answers for itself.
    routeOpen: capabilities.routeOpen,
    // Panes and tabs belong to THIS window (P4/E4). The label is the scope: a
    // restored window comes back under its stored name, so its layout comes
    // back with it. The central window passes nothing and keeps the historic
    // key.
    layoutScope: windowLabel,
  });
  // A note Plainva moved where no tab strip is at hand (the overview manager's
  // adoption): the tabs follow it, as after a rename in the file tree.
  useEffect(() => {
    const onRenamed = (e: Event) => {
      const detail = (e as CustomEvent<FileMovedDetail>).detail;
      if (detail && detail.vaultPath === vaultPath) renameTabPrefix(detail.from, detail.to);
    };
    window.addEventListener(PATH_RENAMED_EVENT, onRenamed);
    return () => window.removeEventListener(PATH_RENAMED_EVENT, onRenamed);
  }, [vaultPath, renameTabPrefix]);
  // A move, rename or removal anywhere in the vault, asked for in this window
  // or another, reaches this window's tabs (issue #209).
  usePathChangeFollow(vaultPath, renameTabPrefix, closeDeletedTabs);
  useTabTransferTarget(vaultPath, vaultAdapter, layoutReady, !windowLabel, adoptTransferredTab);
  const tabTransfer = useTabTransferSource(vaultPath, windowLabel ?? null, layout, selectTab, closeTab, vaultAdapter);

  // The workspace phase is a value, not a reader: a lock or an unlock changes it
  // and registers the answers anew, so a cycle never asks a stale phase.
  const workspacePhase = workspaceSecurityStatus?.phase ?? null;

  /**
   * Remark notifications (Stufe F, F2).
   *
   * Registered here because this is the one place that can answer all of it at
   * once: what the vault holds, who this device is, and where a click should
   * land. The notifier owns no state beyond its ledger - it wakes on the
   * sideband cycle's event and asks these functions.
   */
  useEffect(() => {
    if (!vaultPath) return;
    let disposer: (() => void) | undefined;
    let released = false;
    void loadPart(() => import("./services/commentNotifier")).then(({ setCommentNotifierDeps, startCommentNotifier }) => {
      if (released) return;
      setCommentNotifierDeps({
        vaultPath,
        // Locked: the cycle reads nothing, writes nothing and says nothing
        // (plan Befunde 24.09., E7). The store knows whether it can read
        // (a locked workspace, a sealed older history); the phase knows a
        // workspace that is not active yet or any more.
        lockState: async () => commentLockState(
          await getCommentStoreState().catch(() => null),
          workspacePhase !== null && workspacePhase !== "active",
        ),
        listNotes: async () => {
          // Two sources, one list. A guest remark is reported on every level
          // (§4), so it travels as its own entry with `source: "publication"`
          // rather than being merged into the note's own thread - they come
          // from outside the vault and cannot be answered from this side.
          const [own, guests] = await Promise.all([listAllWorkspaceComments(), listAllPublicationComments()]);
          const notes: CommentNotificationNote[] = [...own].map(([path, comments]) => ({ path, comments }));
          for (const [path, entries] of guests) {
            for (const entry of entries) {
              notes.push({
                path,
                comments: [entry.comment],
                source: "publication" as const,
                publicationName: entry.publicationName,
              });
            }
          }
          return notes;
        },
        listNames: async () =>
          new Map((await listWorkspaceMembers()).map((m) => [m.memberId, m.displayName])),
        identity: async () => ({ memberId: await getCommentSelfId(), deviceId: null }),
        ownedPaths: () => listOwnedPaths(),
        openComment: ({ path, commentId }) => {
          // The request is parked BEFORE the tab opens, so a note that mounts
          // fresh finds it already waiting rather than racing the event.
          requestCommentJump({ path, commentId });
          openTab(0, path, false);
        },
        openOverview: () => openTab(0, COMMENTS_TAB_PATH, false),
        // A window in the foreground has the column; a system notification for
        // something already on screen is noise (FB5).
        isForeground: () => document.visibilityState === "visible" && document.hasFocus(),
      });
      disposer = startCommentNotifier();
    });
    return () => {
      released = true;
      disposer?.();
      // Only this vault's answers: the next vault's shell may have registered already.
      void loadPart(() => import("./services/commentNotifier")).then(({ releaseCommentNotifierDeps }) => releaseCommentNotifierDeps(vaultPath));
    };
  }, [vaultPath, workspacePhase, getCommentStoreState, listAllWorkspaceComments, listAllPublicationComments, listOwnedPaths, listWorkspaceMembers, getCommentSelfId, openTab]);

  // Apply either the global note preference or a contextless temporary close.
  const activeTabKind = tabKindOf(activePath);
  useEffect(() => {
    setRightCollapsed(rightCollapsedFor(activeTabKind));
  }, [activeTabKind]);

  // The conversation docked in the right column (plan Oberfläche O7) shows the column while it is open, whatever the
  // column's own state: hiding the column then puts the conversation away — a waiting question stays open (review O7,
  // R3) — and the column keeps the user's own choice.
  const aiDockRef = useRef<{ open: boolean; close: () => void }>({ open: false, close: () => undefined });
  const toggleRightSidebar = useCallback(() => {
    if (aiDockRef.current.open) {
      aiDockRef.current.close();
      if (!rightCollapsed) {
        if (activeTabKind === "editor") localStorage.setItem(windowStateKey("plainva-right-sidebar-collapsed"), "1");
        setRightCollapsed(true);
      }
      return;
    }
    setRightCollapsed((c) => {
      const next = !c;
      if (activeTabKind === "editor") localStorage.setItem(windowStateKey("plainva-right-sidebar-collapsed"), next ? "1" : "0");
      return next;
    });
  }, [activeTabKind, rightCollapsed]);

  const toggleFocusMode = useCallback(() => {
    if (aiDockRef.current.open) aiDockRef.current.close();
    if (!leftCollapsed || !rightCollapsed) {
      setFocusReturn({ left: leftCollapsed, right: rightCollapsed });
      setLeftCollapsed(true);
      setRightCollapsed(true);
    } else {
      const prev = focusReturn ?? { left: false, right: false };
      setLeftCollapsed(prev.left);
      setRightCollapsed(prev.right);
      setFocusReturn(null);
    }
  }, [leftCollapsed, rightCollapsed, focusReturn]);

  // --- Keyboard-shortcut handlers -------------------------------------------
  // Stable identities (useStableHandler) so the single global keydown listener
  // never re-subscribes; each reads the latest render's layout/active state.
  const closedTabsRef = useRef<string[]>([]);
  // Mirrors the stack's depth so the tab menu can grey out "reopen closed tab"
  // without reading the ref during render.
  const [closedTabCount, setClosedTabCount] = useState(0);
  // Records a closed tab's path so Mod+Shift+T can reopen it (wired through the
  // tab strips + Mod+W; bulk closes via closeTabsByPrefix are left untracked).
  const trackClose = useStableHandler((paneIndex: number, index: number) => {
    const tab = layout.panes[paneIndex]?.tabs[index];
    const path = tab?.history[tab.historyIndex];
    if (path) {
      closedTabsRef.current.push(path);
      if (closedTabsRef.current.length > 25) closedTabsRef.current.shift();
      setClosedTabCount(closedTabsRef.current.length);
    }
    closeTab(paneIndex, index);
  });
  const closeActiveTab = useStableHandler(() => {
    if (activePane) trackClose(layout.activePaneIndex, activePane.activeIndex);
  });
  /**
   * Move a note or database into its own window (multi-window P1).
   *
   * A MOVE, not a copy: content is open once app-wide, so the tab that held it
   * closes as the window opens. It is tracked as a close, which means Mod+Shift+T
   * brings it back into a tab — the way out of a popout without hunting for the
   * window.
   */
  const openInNewWindow = useStableHandler((path: string) => {
    if (!vaultPath) return;
    // A client asks the owner to create the window — only the central window may
    // (its capability withholds window creation from the others). The answer is
    // never "caller" for a pop-out, so the local tab always goes.
    if (capabilities.routeOpen) {
      capabilities.routeOpen(path, () => {}, { newWindow: true });
      closeTabsByPrefix(path);
      return;
    }
    void (async () => {
      try {
        const result = await openOrFocusContent({ vaultPath, path, newWindow: true });
        if (result.where === "focused") closeTabsByPrefix(path);
      } catch (e: any) {
        toast.error(t("dialogs.errorTitle", { defaultValue: "Fehler" }) + ": " + errorText(e));
      }
    })();
  });
  /**
   * Open a singleton view — graph, tasks, calendar, mail (multi-window P2).
   *
   * `focusOrOpenVirtual` dedups across the PANES of this window; once a view
   * can also live in its own window, that is no longer the whole picture. The
   * owner asks itself first: if a window already shows the view, it comes
   * forward, and only otherwise does a tab open here. Without this the ribbon
   * would quietly build a second calendar next to the one on screen.
   */
  // `then` runs once this window shows the view — after the question, when one was asked; `onKeep` instead when the
  // person keeps what leaving would have taken, or another window shows the view (c5 review, round 3, rule 4).
  const openView = useStableHandler((path: string, then?: () => void, onKeep?: () => void) => {
    if (!vaultPath) {
      focusOrOpenVirtual(path, then, onKeep);
      return;
    }
    // A client cannot read the registry, so it asks. Since the loosening of
    // 2026-08-23 the answer for a view is usually "you draw it" — graph, tasks,
    // calendar and mail may exist more than once — but the question still has
    // to be asked: the owner is the one that knows.
    if (capabilities.routeOpen) {
      capabilities.routeOpen(path, () => focusOrOpenVirtual(path, then, onKeep), { onElsewhere: onKeep });
      return;
    }
    void (async () => {
      try {
        const result = await openOrFocusContent({ vaultPath, path });
        if (result.where !== "focused") focusOrOpenVirtual(path, then, onKeep);
        else onKeep?.();
      } catch (e) {
        // No window registry (browser/test): the tab is the honest fallback.
        console.warn("[App] could not route the view request", e);
        focusOrOpenVirtual(path, then, onKeep);
      }
    })();
  });

  // The AI's trail (plan KI-Harness P2b-5) shows in this window's graph: the trail waits in this window, so the view opens here.
  useEffect(() => {
    const onTrail = () => focusOrOpenVirtual(GRAPH_TAB_PATH);
    window.addEventListener(GRAPH_TRAIL_EVENT, onTrail);
    return () => window.removeEventListener(GRAPH_TRAIL_EVENT, onTrail);
  }, [focusOrOpenVirtual]);

  // Whether the encrypted workspace is open on this device, told by its keys and followed as they change (round 11).
  const workspaceClosed = useSyncExternalStore(onWorkspaceClosedChange, () => workspaceClosedHere(vaultPath, workspaceSecurityStatus));
  // The AI harness (plan KI-Harness P1a): one session of the central window; the companion, the AI tab and the
  // palette all show and drive it. Its host loads when the switch is on, or when a surface of the AI asks for it
  // (performance plan L5); until then the shell reads an AI that is off.
  const aiRequested = useDesktopAiRequested();
  useEffect(() => {
    // The AI was started with the window (main.tsx) when its switch is on; asking again does nothing twice.
    void startDesktopAiIfOn().catch(reportingTo("ai:start"));
    // What is likely to open soon loads while the window idles, so its first use does not wait (performance plan L5).
    return prefetchDeferredParts();
  }, []);
  const [aiReport, setAiReport] = useState<DesktopAiReport>(DESKTOP_AI_ABSENT);
  const takeAiReport = useCallback((next: DesktopAiReport) => setAiReport((current) => (sameAiReport(current, next) ? current : next)), []);
  const aiInput = {
    vaultPath,
    vaultAdapter,
    queryService,
    encrypted: workspaceSecurityStatus !== null,
    closed: workspaceClosed,
    closedNow: () => workspaceClosedHere(vaultPath, workspaceSecurityStatus),
    activePath,
    layout,
    openView,
    openNote: (path: string) => openInFocusedPane(path),
    renameTabPrefix,
  };
  const { ai, embeddings, gists } = aiReport;
  useLayoutEffect(() => {
    aiDockRef.current = { open: ai.dockOpen, close: ai.stowDock };
  });
  const rightShown = !rightCollapsed || ai.dockOpen;
  // The global key handler binds these two, not the whole (per-render) object.
  const { enabled: aiEnabled, toggleCompanion: toggleAiCompanion } = ai;
  // The AI's shortcut while its switch is on but the AI is still loading (performance plan L5): kept, and carried out
  // the moment the AI is there — not lost to the moment of the load.
  const aiLoading = aiRequested && !ai.session;
  const aiToggleWaiting = useRef(false);
  useEffect(() => {
    if (!aiEnabled || !aiToggleWaiting.current) return;
    aiToggleWaiting.current = false;
    toggleAiCompanion();
  }, [aiEnabled, toggleAiCompanion]);
  // What waits for a decision in the AI (plan KI-Oberflächen K11): the ribbon's AI button carries it.
  const aiWaiting = aiReport.waiting;
  const aiAttention = aiReport.attention;

  /**
   * The communications window: mail beside the calendar (multi-window P4, E4).
   *
   * A preset, not a window type — it only seeds the split of an ordinary
   * auxiliary window, so closing a pane or adding a tab afterwards works like
   * everywhere else and the combination stays the user's to change.
   */
  const openCommsWindow = useStableHandler(() => {
    if (!vaultPath) return;
    void (async () => {
      try {
        await openPresetWindow({
          vaultPath,
          preset: "mail-calendar",
          // The taskbar entry names the window, not the command that opened it.
          title: t("window.commsTitle"),
        });
      } catch (e: any) {
        toast.error(t("dialogs.errorTitle", { defaultValue: "Fehler" }) + ": " + errorText(e));
      }
    })();
  });

  /**
   * A second full window: the same shell again, on another monitor (stage C).
   *
   * Not deduplicated, unlike content: a window is a WORKPLACE, and having two
   * of them is the point. What stays deduplicated is what they SHOW.
   */
  const openSecondWindow = useStableHandler((target?: string) => {
    const forVault = target ?? vaultPath;
    if (!forVault) return;
    void (async () => {
      try {
        await openFullWindow({ vaultPath: forVault });
      } catch (e: any) {
        toast.error(t("dialogs.errorTitle", { defaultValue: "Fehler" }) + ": " + errorText(e));
      }
    })();
  });

  /**
   * Opens ANOTHER vault in a window of its own (stage D).
   *
   * The owner creates the window itself; a client asks, because creating one is
   * owner-only by capability. Both doors end in the same `openFullWindow`.
   */
  const openVaultInWindow = useStableHandler((path: string) => {
    if (capabilities.openVaultWindow) {
      capabilities.openVaultWindow(path);
      return;
    }
    openSecondWindow(path);
  });

  // Asked for from another window (the client has no permission to create one).
  useEffect(() => {
    if (capabilities.deferToOwner) return;
    // The detail names the vault when the request came from a window looking at
    // a different one (stage D); without it, this window's own vault.
    const onOpen = (e: Event) => openSecondWindow((e as CustomEvent<{ vaultPath?: string }>).detail?.vaultPath);
    window.addEventListener("plainva-open-full-window", onOpen);
    return () => window.removeEventListener("plainva-open-full-window", onOpen);
  }, [capabilities, openSecondWindow]);

  const reopenClosedTab = useStableHandler(() => {
    const path = closedTabsRef.current.pop();
    setClosedTabCount(closedTabsRef.current.length);
    if (path) openInFocusedPane(path, true);
  });
  const cycleTab = useStableHandler((dir: number) => {
    const pane = activePane;
    if (!pane || pane.tabs.length < 2) return;
    const n = pane.tabs.length;
    selectTab(layout.activePaneIndex, (pane.activeIndex + dir + n) % n);
  });
  const goToTab = useStableHandler((index: number) => {
    const pane = activePane;
    if (!pane) return;
    const n = pane.tabs.length;
    const i = index < 0 ? n - 1 : index;
    if (i >= 0 && i < n) selectTab(layout.activePaneIndex, i);
  });
  const navBack = useStableHandler(() => navigateTab(layout.activePaneIndex, -1));
  const navForward = useStableHandler(() => navigateTab(layout.activePaneIndex, 1));
  const openNewTabPrompt = useStableHandler(() => { setQuickSwitcherNewTab(true); setShowQuickSwitcher(true); });
  // A note picked as an example of the writing style (plan KI-Harness P9-3): why one was not taken is said; a taken one stands in the memory view.
  const pickStyleExample = useStableHandler((path: string) => {
    void ai.session?.addStyleExample(path).then((outcome) => {
      // A session exists, so the harness is loaded.
      const refused = aiModule()?.styleOutcomeText(t, outcome);
      if (refused) toast.error(refused);
    });
  });
  // An empty vault lands on ONE prompt instead of "nothing is open" (O8).
  // Read again on tree moves only while it can still be empty (O8).
  const vaultStart = useVaultEmptiness(vaultAdapter, fileTreeVersion, useFirstPullPending(vaultPath));
  const dispatchNewNote = useStableHandler(() => window.dispatchEvent(new CustomEvent("plainva-new-item", { detail: { kind: "file" } })));
  const toggleReadEdit = useStableHandler(() => window.dispatchEvent(new CustomEvent("plainva-toggle-view-mode", { detail: { axis: "read" } })));
  const toggleSourceMode = useStableHandler(() => window.dispatchEvent(new CustomEvent("plainva-toggle-view-mode", { detail: { axis: "source" } })));
  const renameActiveNote = useStableHandler(() => {
    if (activePath && !isVirtualPath(activePath)) window.dispatchEvent(new CustomEvent("plainva-rename-active"));
  });
  const flushSave = useStableHandler(() => {
    if (activePath && !isVirtualPath(activePath)) {
      void requestSaveFlush(activePath, vaultPath ?? undefined)
        .then(() => toast.info(t("shortcuts.savedToast")))
        .catch((error) => toast.error(t("editor.saveFailed") + ": " + (errorText(error))));
    }
  });

  // Load recent paths (C12/S20: the shared `.plainva/recents.json` contract,
  // migrating the old localStorage list on first read). Writes happen at the
  // two mutation sites, so there is no save effect mirroring state to disk.
  useEffect(() => {
    let cancelled = false;
    if (!vaultPath || !vaultAdapter) {
      setRecentPaths([]);
      return;
    }
    const opened: string[] = [];
    openedWhileLoadingRecents.current = opened;
    const settle = (paths: string[]) => {
      if (cancelled) return;
      if (openedWhileLoadingRecents.current === opened) openedWhileLoadingRecents.current = null;
      const front = [...new Set(opened)];
      setRecentPaths([...front, ...paths.filter((p) => !front.includes(p))].slice(0, RECENTS_MAX));
    };
    void recentsModule().then((m) => m.loadRecents(vaultAdapter, vaultPath))
      .then(settle)
      .catch(() => settle([]));
    return () => {
      cancelled = true;
      if (openedWhileLoadingRecents.current === opened) openedWhileLoadingRecents.current = null;
    };
  }, [vaultPath, vaultAdapter]);

  // index.md auto-update (plan UI-UX P11): file operations report themselves
  // via "plainva-file-ops" AFTER their reindex; managed listings of the
  // affected folders refresh debounced. Loop-free: index.md writes are
  // reserved-name paths and never queue again.
  useEffect(() => {
    if (!vaultAdapter || !queryService) return;
    const updater = createIndexAutoUpdater({
      adapter: vaultAdapter,
      queryService,
      vaultName: () => (vaultPath ? vaultLabel(vaultPath) : "Vault"),
      subfoldersHeading: () => t("indexMd.subfoldersHeading"),
      onWritten: (indexPath) => {
        triggerFileTreeUpdate();
        window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path: indexPath } }));
      },
    });
    const onOps = (e: Event) => {
      const ops = (e as CustomEvent).detail?.ops as FileOp[] | undefined;
      if (Array.isArray(ops) && ops.length > 0) updater.notify(ops);
    };
    window.addEventListener("plainva-file-ops", onOps);
    return () => {
      window.removeEventListener("plainva-file-ops", onOps);
      updater.dispose();
    };
    // t/triggerFileTreeUpdate change identity per render — remounting here
    // would dispose pending debounced refreshes; the mount-time closures work.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultAdapter, queryService, vaultPath]);

  /**
   * The vault-wide runs, handed to the central window when this is not it
   * (multi-window C2).
   *
   * They are gated HERE rather than at each button because they have four
   * entry points between them — ribbon, palette, tree context menu, settings —
   * and all of them already travel as an event. One listener therefore covers
   * every present and future dispatcher; `plainva-backup-now` gets a listener
   * only in a client, because in the central window the scheduler owns it.
   */
  useEffect(() => {
    const defer = capabilities.deferToOwner;
    if (!defer) return;
    const onIndexes = () => defer("update-indexes");
    const onBackup = () => defer("backup");
    // Opening a window is one of them: the client capability deliberately does
    // not carry `create-webview-window` — only the central window opens windows
    // (P0), so from here the command asks it to.
    const onNewWindow = () => defer("new-window");
    window.addEventListener("plainva-update-all-indexes", onIndexes);
    window.addEventListener("plainva-backup-now", onBackup);
    window.addEventListener("plainva-open-full-window", onNewWindow);
    return () => {
      window.removeEventListener("plainva-update-all-indexes", onIndexes);
      window.removeEventListener("plainva-backup-now", onBackup);
      window.removeEventListener("plainva-open-full-window", onNewWindow);
    };
  }, [capabilities]);

  // The vault switcher, asked for from another window: it lives in this
  // window's sidebar, so the request only has to open it.
  useEffect(() => {
    if (capabilities.deferToOwner) return;
    const onSwitch = () => setShowVaultMenu(true);
    window.addEventListener("plainva-open-vault-switcher", onSwitch);
    return () => window.removeEventListener("plainva-open-vault-switcher", onSwitch);
  }, [capabilities]);

  // "Alle index.md aktualisieren" (root context menu + settings, P11).
  useEffect(() => {
    if (!vaultAdapter || !queryService) return;
    if (capabilities.deferToOwner) return; // handed over above
    const onUpdateAll = () => {
      void (async () => {
        try {
          const result = await updateAllManagedIndexes({
            adapter: vaultAdapter,
            queryService,
            vaultName: () => (vaultPath ? vaultLabel(vaultPath) : "Vault"),
            subfoldersHeading: () => t("indexMd.subfoldersHeading"),
          });
          // Only the regenerated index.md files changed — reindex just those (Issue #9).
          if (indexer) await applyIndexChanges(indexer, { added: result.updated });
          triggerFileTreeUpdate();
          for (const p of result.updated) {
            window.dispatchEvent(new CustomEvent("plainva-external-update", { detail: { path: p } }));
          }
          toast.success(t("indexMd.updateAllResult", { updated: result.updated.length, skipped: result.skippedNoMarker }));
        } catch (e) {
          console.error("[App] updating all index.md failed", e);
        }
      })();
    };
    window.addEventListener("plainva-update-all-indexes", onUpdateAll);
    return () => window.removeEventListener("plainva-update-all-indexes", onUpdateAll);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultAdapter, queryService, vaultPath, indexer, capabilities]);

  const handleDeleteFile = async (path: string) => {
    if (!vaultAdapter) return;
    // The cascade host owns the whole flow (plan Kaskadenloeschung): slim
    // confirmation when nothing hangs off the file, the cascade dialog for
    // relation targets and `.base` files, execution, reindex and the tab/
    // bookmark cleanup via handleCascadeDeleted.
    await requestCascadeDelete({ paths: [path] });
  };

  // Central after-delete cleanup for every cascade deletion (tree, editor ⋮,
  // pinboard, graph…): close affected tabs. Bookmarks remain as visibly missing targets until
  // the user removes them; an external deletion follows the same rule.
  const handleCascadeDeleted = useStableHandler((paths: string[]) => {
    for (const p of paths) closeDeletedTabs(p);

  });

  // Drag the divider between the two panes to change their size ratio (the hook clamps
  // the value and persists it as part of the per-vault layout).
  const startPaneResize = (e: ReactMouseEvent) => {
    e.preventDefault();
    const mainEl = (e.currentTarget as HTMLElement).parentElement;
    const vertical = layout.direction === "vertical";
    const onMove = (ev: MouseEvent) => {
      if (!mainEl) return;
      const r = mainEl.getBoundingClientRect();
      const ratio = vertical ? (ev.clientX - r.left) / r.width : (ev.clientY - r.top) / r.height;
      setSplitRatio(ratio);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = vertical ? "col-resize" : "row-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  useEffect(() => {
    (window as any).selectVault = selectVault;
    return () => {
      delete (window as any).selectVault;
    };
  }, [selectVault]);


  // Slash command "insert template" (mobile round 3): the shared plugin
  // fires this event; it opens the same picker as Mod+Alt+T / the palette.
  useEffect(() => {
    const open = () => setShowTemplatePicker(true);
    window.addEventListener("plainva-open-template-picker", open);
    return () => window.removeEventListener("plainva-open-template-picker", open);
  }, []);

  useEffect(() => {
    if (!vaultPath) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && !e.altKey && e.key === "o") {
        // Mod+K is now "insert link" in the editor; the switcher keeps Mod+O.
        e.preventDefault();
        setShowQuickSwitcher(true);
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setShowCommandPalette(true);
      } else if (mod && e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        setShowTemplatePicker(true);
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        // New tab (report #10) — never replace the currently open file.
        openView(GRAPH_TAB_PATH);
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        // Vault-wide find & replace (B6); the in-editor panel keeps Mod+F.
        e.preventDefault();
        setShowFindReplace(true);
      } else if (mod && e.altKey && e.key.toLowerCase() === "v") {
        // Split shortcuts use Mod+Alt+<letter> like the template shortcut. V/S avoid
        // AltGr-produced characters on German keyboards and the macOS Cmd+Alt+H "Hide
        // others" reservation. V = side by side (vertical), S = stacked (horizontal).
        e.preventDefault();
        splitEditor("vertical");
      } else if (mod && e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        splitEditor("horizontal");
      } else if (mod && e.altKey && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setLeftCollapsed((c) => !c);
      } else if (mod && e.altKey && e.key.toLowerCase() === "r") {
        e.preventDefault();
        toggleRightSidebar();
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "n") {
        // New note in the tree-selected folder (issue #13).
        e.preventDefault();
        dispatchNewNote();
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "e") {
        // Toggle reading ↔ editing (issue #13; Mod+E is Obsidian's standard,
        // Mod+R is reserved as the reload guard).
        e.preventDefault();
        toggleReadEdit();
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "e") {
        // Toggle live preview ↔ Markdown source.
        e.preventDefault();
        toggleSourceMode();
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "t") {
        // New tab: pick the note to open in a fresh tab.
        e.preventDefault();
        openNewTabPrompt();
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        reopenClosedTab();
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "w") {
        e.preventDefault();
        closeActiveTab();
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j" && !aiEnabled && aiLoading) {
        e.preventDefault();
        aiToggleWaiting.current = true;
      } else if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "j" && aiEnabled) {
        // Ask AI: the companion over the work (plan KI-Harness §19.1, dress A).
        e.preventDefault();
        toggleAiCompanion();
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "j") {
        // Journal entry: one line into today's daily note (plan Journal, J4).
        e.preventDefault();
        setJournalCapture((open) => open ?? { text: "" });
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "d") {
        // Today's daily note (a dedicated listener owns the daily-note helper).
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("plainva-open-daily-today"));
      } else if (mod && e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
        // Command-palette alias for VS Code muscle memory (Mod+P also works).
        e.preventDefault();
        setShowCommandPalette(true);
      } else if (mod && e.altKey && !e.shiftKey && e.key === "ArrowLeft") {
        e.preventDefault();
        navBack();
      } else if (mod && e.altKey && !e.shiftKey && e.key === "ArrowRight") {
        e.preventDefault();
        navForward();
      } else if (e.ctrlKey && !e.metaKey && e.key === "Tab") {
        // Cycle tabs — Ctrl(+Shift)+Tab on every OS (browser convention).
        e.preventDefault();
        cycleTab(e.shiftKey ? -1 : 1);
      } else if (mod && !e.altKey && !e.shiftKey && e.key >= "1" && e.key <= "9") {
        // Jump to tab 1–8; 9 = last tab.
        e.preventDefault();
        goToTab(e.key === "9" ? -1 : Number(e.key) - 1);
      } else if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        // Autosave flush + confirmation, so Mod+S does not feel like a no-op.
        e.preventDefault();
        flushSave();
      } else if (e.key === "F2" && !mod && !e.altKey) {
        // Rename the active note (skip while typing in a form field).
        const tag = document.activeElement?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA") {
          e.preventDefault();
          renameActiveNote();
        }
      } else if (mod && !e.altKey && (e.key === "+" || e.key === "=")) {
        // UI zoom (issue #5 a11y follow-up). "=" covers US layouts where the
        // plus sign shares the key; Tauri ships with browser zoom hotkeys
        // disabled, so these are free.
        e.preventDefault();
        void loadPart(() => import("./services/uiZoom")).then(({ adjustUiZoom }) => adjustUiZoom(1)).catch(() => {});
      } else if (mod && !e.altKey && e.key === "-") {
        e.preventDefault();
        void loadPart(() => import("./services/uiZoom")).then(({ adjustUiZoom }) => adjustUiZoom(-1)).catch(() => {});
      } else if (mod && !e.altKey && !e.shiftKey && e.key === "0") {
        e.preventDefault();
        void loadPart(() => import("./services/uiZoom")).then(({ setStoredUiZoom, DEFAULT_UI_ZOOM }) => setStoredUiZoom(DEFAULT_UI_ZOOM)).catch(() => {});
      } else if (mod && e.key === ",") {
        e.preventDefault();
        capabilities.openSettings();
      } else if (e.key === "F1") {
        e.preventDefault();
        setShowShortcuts(true);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [vaultPath, splitEditor, openView, toggleRightSidebar, dispatchNewNote, toggleReadEdit, toggleSourceMode, openNewTabPrompt, reopenClosedTab, closeActiveTab, navBack, navForward, cycleTab, goToTab, flushSave, renameActiveNote, capabilities, aiEnabled, aiLoading, toggleAiCompanion]);

  // Draft-journal retention (P2.4): prune crash-recovery snapshots older
  // than the retention window once per vault open (best-effort).
  useEffect(() => {
    if (!vaultPath) return;
    void loadPart(() => import("./services/draftJournal")).then(({ pruneDrafts }) => pruneDrafts(vaultPath)).catch(() => {});
  }, [vaultPath]);

  // "Reveal in file tree" (editor ⋮, folder links, templates folder) must be
  // able to un-collapse the left sidebar and switch to the files tab — the
  // tree itself may be unmounted when the event fires; it then consumes the
  // parked path on mount (lib/treeReveal).
  useEffect(() => {
    const onReveal = () => {
      setLeftCollapsed(false);
      setLeftSidebarTab("files");
    };
    window.addEventListener("plainva-reveal-folder", onReveal);
    return () => window.removeEventListener("plainva-reveal-folder", onReveal);
  }, []);

  // A tag clicked in a note (finding 2026-09-19) opens the tag pane on it. The
  // pane is unmounted while another sidebar tab shows, so the tag travels as a
  // prop; the nonce makes a second click on the same tag select it again.
  const [focusTag, setFocusTag] = useState<{ tag: string; nonce: number } | null>(null);
  useEffect(() => {
    const onOpenTag = (e: Event) => {
      const tag = ((e as CustomEvent).detail as { tag?: string } | undefined)?.tag;
      if (!tag) return;
      setLeftCollapsed(false);
      setLeftSidebarTab("tags");
      setFocusTag((prev) => ({ tag, nonce: (prev?.nonce ?? 0) + 1 }));
    };
    window.addEventListener("plainva-open-tag", onOpenTag);
    return () => window.removeEventListener("plainva-open-tag", onOpenTag);
  }, []);

  // "Open properties" (the stale-note banner, OKF v0.2 plan P3a) must be able
  // to un-collapse the right sidebar; the sidebar itself expands the section.
  useEffect(() => {
    const onReveal = () => setRightCollapsed(false);
    window.addEventListener("plainva-reveal-properties", onReveal);
    return () => window.removeEventListener("plainva-reveal-properties", onReveal);
  }, []);

  // Clicking a link to a not-yet-created note (unresolved wiki link) creates it
  // (maintainer 2026-07-18, Obsidian parity). The editor / read view resolve the
  // target and, on a miss, dispatch here — App owns the vault write + index +
  // open. Default: create immediately; the per-user "ask first" setting confirms.
  useEffect(() => {
    const onCreate = (e: Event) => {
      const d = (e as CustomEvent).detail as { target: string; hostPath?: string; newTab?: boolean; path?: string; title?: string };
      if (!d?.target || !vaultAdapter) return;
      void (async () => {
        // The opener names the place where its rule will find the note; the
        // wiki rule's reading of the target is for a sender that does not.
        const { path, title } = d.path && d.title ? { path: d.path, title: d.title } : wikiTargetToPath(d.target, d.hostPath);
        if (!title) return;
        try {
          if (await vaultAdapter.exists(path)) { openInFocusedPane(path, !!d.newTab); return; }
          if (await getAskBeforeCreateLink()) {
            const ok = await appConfirm({
              title: t("dialogs.createNoteFromLinkTitle", { defaultValue: "Notiz anlegen?" }),
              message: t("dialogs.createNoteFromLinkMsg", { title, defaultValue: "„{{title}}“ existiert noch nicht. Jetzt anlegen?" }),
              confirmLabel: t("dialogs.createNoteFromLinkConfirm", { defaultValue: "Anlegen" }),
            });
            if (!ok) return;
          }
          const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
          if (folder && !(await vaultAdapter.exists(folder))) await vaultAdapter.createDir(folder);
          const noteType = await getConfiguredNoteType(vaultPath ?? "");
          await vaultAdapter.writeTextFile(path, buildNewNoteContent(noteType, title));
          if (indexer) await applyIndexChanges(indexer, { added: [path] });
          triggerFileTreeUpdate();
          notifyFileOps([{ type: "create", path }]);
          markFreshNote(path);
          openInFocusedPane(path, newNoteOpensInNewTab(!!d.newTab));
        } catch (err: any) {
          toast.error(t("dialogs.createErrorMsg", { error: errorText(err) }));
        }
      })();
    };
    window.addEventListener("plainva-create-note-from-link", onCreate);
    return () => window.removeEventListener("plainva-create-note-from-link", onCreate);
  }, [vaultAdapter, indexer, vaultPath, openInFocusedPane, triggerFileTreeUpdate, t]);

  /**
   * The dedup mirror (multi-window P1).
   *
   * "Is this open somewhere?" is a question about the whole app, and half the
   * answer lives in this window's React state. Mirroring it into the window
   * manager on every layout change is the cheap half of the deal — the routing
   * decision itself stays in one place.
   */
  useEffect(() => {
    const paths: string[] = [];
    for (const pane of layout.panes) {
      for (const tab of pane.tabs) {
        const p = tab.history[tab.historyIndex];
        if (p) paths.push(p);
      }
    }
    capabilities.reportOpenContents?.(paths, activePath ?? null);
  }, [layout, activePath, capabilities]);

  // Popout requests from the editor ⋮ and the peek header. They announce rather
  // than act, because only this window can open the window AND close the tab.
  useEffect(() => {
    const onPopout = (e: Event) => {
      const path = (e as CustomEvent).detail?.path as string | undefined;
      if (path) openInNewWindow(path);
    };
    // An auxiliary window asked for content the central window already holds:
    // the owner brings itself forward (bus side) and shows the tab (here).
    const onShow = (e: Event) => {
      const path = (e as CustomEvent).detail?.path as string | undefined;
      if (path) openInFocusedPane(path, false);
    };
    window.addEventListener("plainva-open-in-new-window", onPopout);
    window.addEventListener("plainva-window-show-content", onShow);
    return () => {
      window.removeEventListener("plainva-open-in-new-window", onPopout);
      window.removeEventListener("plainva-window-show-content", onShow);
    };
  }, [openInNewWindow, openInFocusedPane]);

  // Persist user-chosen sidebar widths.
  useEffect(() => { localStorage.setItem(windowStateKey("plainva-left-sidebar-width"), String(leftSidebarWidth)); }, [leftSidebarWidth]);
  useEffect(() => { localStorage.setItem(windowStateKey("plainva-left-sidebar-collapsed"), leftCollapsed ? "1" : "0"); }, [leftCollapsed]);

  // Drag-to-resize for the left/right sidebars (clamped to SIDEBAR_MIN..MAX).
  const startSidebarResize = (side: "left" | "right") => (e: ReactMouseEvent) => {
    e.preventDefault();
    const onMove = (ev: MouseEvent) => {
      const raw = side === "left" ? ev.clientX : window.innerWidth - ev.clientX;
      const min = side === "left" ? SIDEBAR_MIN_LEFT : SIDEBAR_MIN_RIGHT;
      const w = Math.max(min, Math.min(SIDEBAR_MAX, raw));
      if (side === "left") setLeftSidebarWidth(w);
      else {
        setRightSidebarWidth(w);
        // Stored by the drag, not by an effect on every start: only then is a
        // stored width a choice, and a new default can ever reach a window
        // whose panel nobody touched.
        localStorage.setItem(windowStateKey(RIGHT_SIDEBAR_WIDTH_KEY), String(w));
        localStorage.setItem(windowStateKey(RIGHT_SIDEBAR_CHOSEN_KEY), "1");
      }
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const sidebarResizeHandleStyle: CSSProperties = {
    width: "5px", flexShrink: 0, cursor: "col-resize", background: "transparent", alignSelf: "stretch",
  };

  /**
   * "New note / folder / database" is answered by the FILE TREE, which is only
   * mounted on the Files tab and not at all while the sidebar is collapsed. Sent
   * from anywhere else the event used to vanish without a trace (plan § 7.1).
   *
   * So the request is parked and the sidebar is put into a state that can answer
   * it; the effect below fires once the tree is actually there. Child effects run
   * before parent effects, so its listener is registered by then.
   */
  const [pendingNewItem, setPendingNewItem] = useState<"file" | "folder" | "base" | null>(null);
  const requestNewItem = (kind: "file" | "folder" | "base") => {
    if (leftCollapsed) setLeftCollapsed(false);
    if (leftSidebarTab !== "files") setLeftSidebarTab("files");
    setPendingNewItem(kind);
  };

  useEffect(() => {
    if (!pendingNewItem || leftCollapsed || leftSidebarTab !== "files") return;
    window.dispatchEvent(new CustomEvent("plainva-new-item", { detail: { kind: pendingNewItem } }));
    setPendingNewItem(null);
  }, [pendingNewItem, leftCollapsed, leftSidebarTab]);

  /** The placeholder says WHAT is being searched — three tabs, three answers. */
  const searchPlaceholderKey =
    leftSidebarTab === "tags" ? "sidebar.searchTags"
    : leftSidebarTab === "databases" ? "sidebar.searchDatabases"
    : "sidebar.searchNotes";

  // Calendar click: open the daily note for the picked date, creating it from
  // the template if it doesn't exist yet.
  const handleOpenDailyNote = useDailyNoteAction(openInFocusedPane);

  /**
   * A click on a day of the sidebar calendar. While no account carries the
   * calendar service — the rule that takes the calendar off the action rail —
   * the calendar tab can only say "No calendar service active", so the day's
   * daily note opens instead, what the right-click menu's "Daily note" does
   * (Rückmeldung 2026-12-28 no. 10, issue #222). With the service: the
   * calendar on that day, as before. The menu's "Open calendar" stays.
   */
  const pickCalendarDay = useStableHandler((date: Date, dayKey: string) => {
    if (!cloudServices.calendar) {
      void handleOpenDailyNote(date);
      return;
    }
    openView(CALENDAR_TAB_PATH, () => requestCalendarDay(dayKey));
  });

  /**
   * "+ → Tageseintrag" and the palette: today's note, same path as the calendar.
   *
   * `journalToday()` — not `new Date()`: with a day boundary set, the note that
   * is "today" at 01:30 is yesterday's (plan Journal-Erweiterungen, X1/X2).
   */
  const openTodayDailyNote = () => handleOpenDailyNote(journalToday());

  /**
   * What "New …" can make from this shell, in the catalog's vocabulary — read
   * by the sidebar's ＋ menu and the palette's create group alike. A term and a
   * task are made where they live: the view opens and takes the request.
   */
  const newHandlers = newHandlersOf({
    newItem: (kind, opts) =>
      opts?.fromTemplate
        ? window.dispatchEvent(new CustomEvent("plainva-new-item", { detail: { kind, ...opts } }))
        : requestNewItem(kind),
    openDailyNote: openTodayDailyNote,
    newEvent: cloudServices.calendar ? () => { openView(CALENDAR_TAB_PATH, () => requestNew("event")); } : undefined,
    newTask: () => { openView(TASKS_TAB_PATH, () => requestNew("task")); },
    newJournalEntry: () => setJournalCapture({ text: "" }),
  });

  // "New task" in the tray menu (plan Aufgaben-Oberflaeche, B6): the backend has
  // already brought the window up; this opens the tasks view with the capture
  // field focused — the same request the ribbon and the palette make.
  const trayNewTask = useStableHandler(() => { openView(TASKS_TAB_PATH, () => requestNew("task")); });
  // The capture has two kinds. A task is made where tasks live: the tasks view takes what was typed, and a sentence
  // says why the view changed. The Today view (plan C5) opens an appointment where its preview and editor live — the
  // calendar, on its day — and "New event" there on its day. One definition for both windows (todayRequests): each
  // request is parked once the switch is decided (c5 review, round 3, rule 4).
  const today = useMemo(() => todayRequests((path, then, onKeep) => openView(path, then, onKeep), () => toast.info(t("journal.handoverTask"))), [openView, t]);
  const handoverToTasks = today.handoverTask;
  const openCalendarEvent = today.openEvent;
  const newEventOnDay = today.newEventOnDay;
  // "Journal entry" next to it (plan Journal, J4) opens the capture dialog.
  const trayJournal = useStableHandler(() => setJournalCapture((open) => open ?? { text: "" }));
  useEffect(() => {
    const offs: Array<() => void> = [];
    let gone = false;
    for (const subscribe of [onTrayNewTask(trayNewTask), onTrayJournal(trayJournal)]) {
      void subscribe.then((unsubscribe) => {
        if (gone) unsubscribe();
        else offs.push(unsubscribe);
      });
    }
    return () => {
      gone = true;
      offs.forEach((off) => off());
    };
  }, [trayNewTask, trayJournal]);

  // The global quick capture (plan Journal, J7, opt-in): while a vault is open
  // this shell takes what the capture window hands over, and the shortcut that
  // was switched on in an earlier session is registered again. Off is the
  // default — then nothing is registered and the plugin is not even loaded.
  useQuickCaptureSink();
  // Note links (F2, ADR 0037): from the system and clicked anywhere in the app.
  const { recentVaults, openVault } = useVault();
  useDesktopNoteLinks({ vaultPath, recentVaults, openVault, queryService, vaultAdapter, openNote: (path) => openInFocusedPane(path, false) });
  // This vault's day boundary, published once for every way into the journal (X2).
  useDayBoundary();
  useEffect(() => {
    if (!isOwnerWindow()) return;
    void loadPart(() => import("./services/quickCapture")).then(({ initQuickCapture }) => initQuickCapture()).catch(() => undefined);
  }, []);

  // Mod+Shift+D dispatches an event (the global keydown handler cannot depend on
  // the non-memoized daily helper); this stable wrapper opens today's note.
  const openDailyTodayStable = useStableHandler(() => { void openTodayDailyNote(); });
  useEffect(() => {
    const h = () => openDailyTodayStable();
    window.addEventListener("plainva-open-daily-today", h);
    return () => window.removeEventListener("plainva-open-daily-today", h);
  }, [openDailyTodayStable]);

  // Which of the given calendar days already have a daily note (for the dots).
  const loadMarkedDates = useCallback(async (dates: Date[]) => {
    if (!vaultPath || !vaultAdapter) return new Set<string>();
    return listExistingDailyNotes(dates, { vaultPath, adapter: vaultAdapter });
  }, [vaultPath, vaultAdapter]);

  // The date of the currently open daily note (if the active file is one), so the
  // calendar can highlight it with precedence over "today". Recomputed when the
  // open file or vault changes; daily-note settings changes are rare enough that
  // reopening the note re-derives it.
  const [activeDailyDate, setActiveDailyDate] = useState<Date | null>(null);
  useEffect(() => {
    let active = true;
    resolveActiveDailyNoteDate(activePath, vaultPath ?? "")
      .then((d) => { if (active) setActiveDailyDate(d); })
      .catch(() => { if (active) setActiveDailyDate(null); });
    return () => { active = false; };
  }, [activePath, vaultPath]);

  // The Editor publishes markdown documents to the shared channel; here we cover
  // the `.base` viewer and the no-file case so the status bar/properties reflect them.
  // (The active pane's BaseViewer refines meta.entries once its rows are loaded — plan D4.)
  useEffect(() => {
    if (!activePath) activeDocument.clear();
    // Virtual tabs (calendar/mail/graph/tasks) are not vault files, so the
    // Editor never publishes for them — without this the status bar would keep
    // showing the LAST markdown/base file's stale word count. Publish a
    // "virtual" doc so the status bar shows the tab name (and the view fills in
    // a live info line). The label is derived from the path by the status bar.
    else if (isVirtualPath(activePath)) activeDocument.set({ path: activePath, content: "", kind: "virtual", meta: {} });
    else if (isBaseConfigPath(activePath)) activeDocument.set({ path: activePath, content: "", kind: "base", meta: {} });
  }, [activePath]);
  const showVerticalPreview = drag.splitPreview === "vertical";
  const showHorizontalPreview = drag.splitPreview === "horizontal";

  // The palette's commands, built when they are asked for: by the palette while it is open, and by the assistant,
  // whose `run_command` runs what this list holds and nothing of its own (plan KI-Harness P4-4).
  const buildPaletteCommands = () =>
    buildAppCommands({
      newItem: (kind, opts) => window.dispatchEvent(new CustomEvent("plainva-new-item", { detail: { kind, ...opts } })),
      openDailyNote: () => { void handleOpenDailyNote(journalToday()); },
      newEvent: newHandlers.event,
      newTask: newHandlers.task,
      newJournalEntry: newHandlers.journal,
      openQuickSwitcher: () => { setQuickSwitcherNewTab(false); setShowQuickSwitcher(true); },
      openTemplatePicker: () => setShowTemplatePicker(true),
      openGraph: () => openView(GRAPH_TAB_PATH),
      openTasks: () => openView(TASKS_TAB_PATH),
      openCalendar: () => openView(CALENDAR_TAB_PATH),
      openMail: () => openView(MAIL_TAB_PATH),
      openComments: () => openView(COMMENTS_TAB_PATH),
      openJournal: () => openView(JOURNAL_TAB_PATH),
      openToday: () => openView(TODAY_TAB_PATH),
      openAi: ai.enabled ? ai.openCompanion : undefined,
      runAiSkill: ai.enabled ? ai.runSkill : undefined,
      aiSkills: ai.enabled ? ai.skills : undefined,
      openCommsWindow: vaultPath ? openCommsWindow : undefined,
      // Dispatched rather than called, so a client window travels the
      // listener above instead of needing a capability it does not have.
      openSecondWindow: vaultPath
        ? () => window.dispatchEvent(new CustomEvent("plainva-open-full-window"))
        : undefined,
      // Opens the vault line's menu: the switch and the new window sit
      // side by side there, and the palette is the door that does not
      // depend on the sidebar being visible.
      openVaultWindow: vaultPath ? () => setShowVaultMenu(true) : undefined,
      split: splitEditor,
      toggleLeftSidebar: () => setLeftCollapsed((c) => !c),
      toggleRightSidebar: () => toggleRightSidebar(),
      toggleFocusMode,
      toggleReadEdit,
      toggleSourceMode,
      renameActive: renameActiveNote,
      closeActiveTab,
      reopenClosedTab,
      openImport: () => capabilities.openImport(),
      toggleTheme: () => { void toggleLightDark(); },
      // The stored theme, not <html> — "My theme" may be previewing a mood (E22).
      themeTogglePinned: () => appliedTheme().pinned,
      openSettings: () => capabilities.openSettings(),
      openShortcuts: () => setShowShortcuts(true),
      openFindReplace: () => setShowFindReplace(true),
      activePath: () => activePath,
      showVersionHistory: (path) => setCompareTarget({ kind: "version", path }),
      backupNow: () => window.dispatchEvent(new CustomEvent("plainva-backup-now")),
      updateAllIndexes: () => window.dispatchEvent(new CustomEvent("plainva-update-all-indexes")),
      refreshVault: () => { void refreshVault(); },
      rebuildIndex: () => { void rebuildIndex(); },
      switchVault: () => capabilities.closeVault?.(),
      printActive: () => window.dispatchEvent(new CustomEvent("plainva-print-active")),
      hasActiveNote: () => activeDocument.get().kind === "markdown",
      exportActiveMarkdown: () => {
        const p = activePath;
        if (!p || !vaultAdapter) return;
        void loadPart(() => import("./services/exportNote"))
          .then(({ exportNoteAsMarkdown }) =>
            // The export asks how annotations should travel, and only when
            // the note has any (D10). The source is passed as functions so
            // the lazy chunk never reaches into the vault context itself.
            exportNoteAsMarkdown(vaultAdapter, p, {
              listComments: (path) => listWorkspaceComments(path),
              listNames: async () =>
                new Map((await listWorkspaceMembers()).map((m) => [m.memberId, m.displayName])),
            }),
          )
          .catch((e) => { console.error("[App] markdown export failed", e); toast.error(t("editor.exportFailed")); });
      },
      createTemplate: () => {
        if (!vaultAdapter || !vaultPath) return;
        void loadPart(() => import("./services/templateActions"))
          .then(async ({ createNewTemplate }) => {
            const path = await createNewTemplate(vaultAdapter, vaultPath, t("database.newTemplateName", "Neue Vorlage"));
            if (indexer) applyIndexChanges(indexer, { added: [path] }).then(() => triggerFileTreeUpdate()).catch(() => {});
            markFreshNote(path);
            openInFocusedPane(path, true);
          })
          .catch((e) => {
            // Said with its reason (Sammelplan § 3.134 no. 3), as the database menu and the phone say it.
            console.error("[App] creating a template failed", e);
            toast.error(t("writeFailed.newTemplate", { reason: errorText(e) }));
          });
      },
      saveActiveAsTemplate: () => {
        const p = activePath;
        if (!p || !vaultAdapter || !vaultPath) return;
        void loadPart(() => import("./services/templateActions"))
          .then(async ({ saveNoteAsTemplate }) => {
            const saved = await saveNoteAsTemplate(vaultAdapter, vaultPath, p);
            if (indexer) applyIndexChanges(indexer, { added: [saved] }).then(() => triggerFileTreeUpdate()).catch(() => {});
            toast.info(t("editor.templateSaved", { name: saved.split("/").pop() ?? saved }));
          })
          .catch((e) => {
            console.error("[App] saving note as template failed", e);
            toast.error(t("writeFailed.newTemplate", { reason: errorText(e) }));
          });
      },
      // Mail-raus (stage 6): three SMTP-free ways out of the vault.
      copyNoteAsEmail: () => {
        const p = activePath;
        if (!p || !vaultAdapter) return;
        void (async () => {
          try {
            const content = await vaultAdapter.readTextFile(p);
            const { noteToClipboardFlavors } = await loadPart(async () => {
              const { noteToClipboardFlavors } = await import("@plainva/ui/mail");
              return { noteToClipboardFlavors };
            });
            const flavors = noteToClipboardFlavors(stripFrontmatter(content));
            await navigator.clipboard.write([
              new ClipboardItem({
                "text/html": new Blob([flavors.html], { type: "text/html" }),
                "text/plain": new Blob([flavors.text], { type: "text/plain" }),
              }),
            ]);
            toast.info(t("mail.copied", { defaultValue: "Formatierter Text kopiert — im Mail-Programm einfügen." }));
          } catch (e) {
            console.error("[App] copy as email failed", e);
          }
        })();
      },
      sendNoteViaMailto: () => {
        const p = activePath;
        if (!p || !vaultAdapter) return;
        void (async () => {
          try {
            const content = await vaultAdapter.readTextFile(p);
            const [{ buildMailtoUrl }, { markdownToPlainText }, { openExternalUrl: openUrl }] = await Promise.all([
              loadPart(() => import("@plainva/ui/mail")),
              loadPart(() => import("@plainva/ui")),
              loadPart(() => import("./services/openExternal")),
            ]);
            const title = (p.split("/").pop() ?? "").replace(/\.md$/i, "");
            const res = buildMailtoUrl(title, markdownToPlainText(stripFrontmatter(content)), frontmatterToAddress(content) ?? "");
            if (res.truncated) toast.info(t("mail.mailtoTruncated", { defaultValue: "Der Text wurde für mailto gekürzt." }));
            await openUrl(res.url);
          } catch (e) {
            console.error("[App] mailto failed", e);
          }
        })();
      },
      saveNoteAsMailDraft: () => {
        const p = activePath;
        if (!p || !vaultAdapter) return;
        void (async () => {
          try {
            const content = await vaultAdapter.readTextFile(p);
            const title = (p.split("/").pop() ?? "").replace(/\.md$/i, "");
            // The composer is hosted beside this shell (MailComposeHost), so
            // the palette asks for it the way the editor and the mail view do.
            const { noteMailPrefill } = await loadPart(async () => {
              const { noteMailPrefill } = await import("@plainva/ui/mail");
              return { noteMailPrefill };
            });
            const { to, from } = noteMailPrefill(content);
            window.dispatchEvent(new CustomEvent("plainva-compose-mail", {
              detail: { subject: title, markdown: stripFrontmatter(content), to, fromAddress: from },
            }));
          } catch (e) {
            console.error("[App] draft prefill failed", e);
          }
        })();
      },
    });
  // The assistant asks outside a render: it gets the list as the last render built it.
  const paletteCommands = useStableHandler(buildPaletteCommands);

  return (
    <AiSessionContext.Provider value={ai.session}>
    <LocalModelsProvider embeddings={embeddings} gists={gists}>
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh', width: '100vw', overflow: 'hidden', background: 'var(--bg-primary)' }}>
      <AreaBoundary area="shell:titlebar" size="strip">
      <TitleBar
        tabs={isSplit ? [] : activePane.tabs.map((tb) => tb.history[tb.historyIndex])}
        pinnedTabs={isSplit ? [] : activePane.tabs.map((tb) => tb.pinned === true)}
        activeIndex={activePane.activeIndex}
        onSelectTab={(i) => selectTab(layout.activePaneIndex, i)}
        onCloseTab={(i) => trackClose(layout.activePaneIndex, i)}
        onNewTab={() => { setQuickSwitcherNewTab(true); setShowQuickSwitcher(true); }}
        onTabContextMenu={(i, x, y) => setTabMenu({ paneIndex: layout.activePaneIndex, tabIndex: i, x, y })}
        leftWidth={leftCollapsed ? 0 : leftSidebarWidth}
        paneIndex={layout.activePaneIndex}
        onMoveTab={moveTabTo}
        onSplitWithTab={splitEditorWithTab}
        leftCollapsed={leftCollapsed}
        rightCollapsed={!rightShown}
        onToggleLeftSidebar={() => setLeftCollapsed((c) => !c)}
        onToggleRightSidebar={toggleRightSidebar}
      />
      </AreaBoundary>
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
      <AreaBoundary area="shell:ribbon" size="icon">
      <AppRibbon
        onNewNote={() => requestNewItem("file")}
        onNewFolder={() => requestNewItem("folder")}
        onNewBase={() => requestNewItem("base")}
        onQuickSwitcher={() => { setQuickSwitcherNewTab(false); setShowQuickSwitcher(true); }}
        onDailyNote={() => { void handleOpenDailyNote(journalToday()); }}
        onOpenGraph={() => openView(GRAPH_TAB_PATH)}
        onOpenTasks={() => openView(TASKS_TAB_PATH)}
        onOpenCalendar={cloudServices.calendar ? () => openView(CALENDAR_TAB_PATH) : undefined}
        onOpenMail={cloudServices.mail ? () => openView(MAIL_TAB_PATH) : undefined}
        onOpenComments={() => openView(COMMENTS_TAB_PATH)}
        onOpenJournal={() => openView(JOURNAL_TAB_PATH)}
        onOpenToday={() => openView(TODAY_TAB_PATH)}
        onOpenAi={ai.enabled ? ai.openCompanion : undefined}
        aiWaiting={aiWaiting}
        aiAttention={aiAttention}
        onOpenViewInNewWindow={(p) => openInNewWindow(p)}
        onCommandPalette={() => setShowCommandPalette(true)}
        onShortcuts={() => setShowShortcuts(true)}
        onSettings={() => capabilities.openSettings()}
      />
      </AreaBoundary>
      {!leftCollapsed && (
      <aside
        ref={leftAsideRef}
        aria-label="Left Sidebar"
        className="pv-side-left"
        // Same three named steps as the right panel: the head, the tabs and the
        // tree rows tighten at the SAME two widths, so "narrow sidebar" means
        // one thing across the app instead of one thing per surface.
        data-side-step={leftStep}
        style={{ width: `${leftSidebarWidth}px`, flexShrink: 0, borderRight: '1px solid var(--border-color-light)', background: 'var(--bg-secondary)', display: 'flex', flexDirection: 'column', minWidth: 0 }}
      >
        {/* Search + "+" on one row (plan P5): the full-width green button cost a
            whole chrome row for something reachable seven other ways, so it is
            an icon beside the search field and always opens its menu. */}
        <div style={{ padding: 'var(--side-head-pad) var(--side-head-pad) var(--space-1)', display: 'flex', alignItems: 'center', gap: 'var(--space-1)', minWidth: 0 }}>
          <div ref={leftSearchWrapRef} data-testid="left-search" style={{ flex: 1, minWidth: 0 }}>
          <SearchField
            ref={leftSearchRef}
            form
            value={leftQuery}
            onFocus={() => setLeftSearchFocused(true)}
            onBlur={() => { setLeftSearchFocused(false); rememberLeftQuery(leftQuery); }}
            onValueChange={(v) => { if (v === '' && leftQuery !== '') clearLeftQuery(); else setLeftQuery(v); }}
            placeholder={t(searchPlaceholderKey, { defaultValue: t('fileTree.search') })}
            aria-label={t(searchPlaceholderKey, { defaultValue: t('fileTree.search') })}
            clearLabel={t('sidebar.clearSearch')}
            style={{ width: '100%', minWidth: 0 }}
          />
          <AreaBoundary area="menu:recentSearches" size="quiet">
          <RecentSearchesPopover
            vaultPath={vaultPath ?? ''}
            anchorRef={leftSearchWrapRef}
            open={leftSearchFocused && leftQuery === ''}
            reloadKey={recentSearchTick}
            onPick={(q) => { setLeftQuery(q); leftSearchRef.current?.focus(); }}
            onClose={() => setLeftSearchFocused(false)}
          />
          </AreaBoundary>
          </div>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <button
              ref={sortBtnRef}
              aria-haspopup="menu"
              aria-expanded={showSortMenu}
              aria-label={t('browse.sortBy')}
              data-tip={t('browse.sortBy')}
              data-testid="sidebar-sort"
              onClick={() => setShowSortMenu((s) => !s)}
              className={`pv-btn pv-btn--ghost${(searching ? searchSort.key !== 'relevance' : treeSort.key !== 'title') ? ' is-active' : ''}`}
              style={{ width: 34, height: 34, padding: 0 }}
            >
              <ArrowUpDown size={ICON.ui} />
            </button>
            <AreaBoundary area="menu:sort" size="dialog" resetKey={showSortMenu ? "open" : "closed"} exit={{ label: t("common.close"), onExit: () => setShowSortMenu(false) }}>{() => (
            <DropdownMenu
              open={showSortMenu}
              anchorRef={sortBtnRef}
              onClose={() => setShowSortMenu(false)}
              ariaLabel={t('browse.sortBy')}
              items={searching
                ? SEARCH_SORT_KEYS.map((key) => ({
                    id: `search-sort-${key}`,
                    label: t(listSortLabelKey(key)),
                    // Relevance has no direction; the others say which way they run.
                    hint: searchSort.key === key && key !== 'relevance' ? t(searchSort.dir === 'asc' ? 'browse.sortAsc' : 'browse.sortDesc') : undefined,
                    active: searchSort.key === key,
                    onSelect: () => chooseSearchSort(key),
                  }))
                : (['title', 'modified', 'created'] as const).map((key) => ({
                    id: `sort-${key}`,
                    label: t(key === 'title' ? 'browse.sortTitle' : key === 'modified' ? 'browse.sortModified' : 'browse.sortCreated'),
                    hint: treeSort.key === key ? t(treeSort.dir === 'asc' ? 'browse.sortAsc' : 'browse.sortDesc') : undefined,
                    onSelect: () => chooseTreeSort(key),
                  }))}
            />
            )}</AreaBoundary>
          </div>
          <div style={{ position: 'relative', flexShrink: 0 }}>
            <div style={{ display: 'flex' }}>
              <button
                ref={newBtnRef}
                aria-haspopup="menu"
                aria-expanded={showNewMenu}
                aria-label={t('sidebar.new', { defaultValue: 'Neu' })}
                data-tip={t('sidebar.new', { defaultValue: 'Neu' })}
                data-testid="sidebar-new"
                onClick={() => setShowNewMenu((s) => !s)}
                className="pv-btn pv-btn--primary"
                style={{ width: 34, height: 34, padding: 0 }}
              >
                <Plus size={ICON.ui} />
              </button>
            </div>
            <AreaBoundary area="menu:new" size="dialog" resetKey={showNewMenu ? "open" : "closed"} exit={{ label: t("common.close"), onExit: () => setShowNewMenu(false) }}>{() => (
            <DropdownMenu
              open={showNewMenu}
              anchorRef={newBtnRef}
              onClose={() => setShowNewMenu(false)}
              ariaLabel={t('sidebar.new', { defaultValue: 'Neu' })}
              // The one "New …" catalog (Design-Runde E4): the same entries, in
              // the same groups and order, as the palette's create group, the
              // ribbon and the phone's FAB. A hairline between the groups.
              items={newEntries(t, newHandlers).flatMap((g, gi) => [
                ...(gi > 0 ? (['separator'] as const) : []),
                ...g.items.map((it) => ({
                  id: it.id,
                  label: it.label,
                  icon: <it.icon size={ICON.ui} />,
                  hint: it.id === 'daily' ? t('sidebar.today', { defaultValue: 'heute' }) : undefined,
                  onSelect: it.run,
                })),
              ])}
            />
            )}</AreaBoundary>
          </div>
        </div>
        {/* "Recently opened" and Bookmarks sit ABOVE the view switch, so they
            stay put whichever view is showing. They used to live inside the
            Files branch, which meant switching to Tags or Databases hid the two
            lists a person navigates by — and moved the switch itself down the
            sidebar, away from the tree it switches (device report 2026-08-15,
            point 9). */}
        {/* While a search runs the column belongs to the hits (finding
            2026-09-22): these two lists may take 38 vh EACH, so the first hit
            could sit three quarters of a sidebar below the field one typed
            into. They come back unchanged when the field is emptied — the
            user's own open/closed state is never touched. */}
        {vaultPath && !searching && (
          <AreaBoundary area="sidebar:pinned" size="section">
          <LeftPinnedSections
            vaultPath={vaultPath}
            recentPaths={recentPaths}
            bookmarks={bookmarks}
            activePath={activePath}
            onOpen={openInFocusedPane}
            query={leftQueryDebounced}
            onOpenNewTab={(p) => openInFocusedPane(p, true)}
            onOpenInSplit={openPathInSplit}
            isBookmarked={(p, type = "file") => bookmarks.some((b) => b.type === type && b.path === p)}
            onToggleBookmarkPath={toggleBookmark}
            onMoveBookmark={moveBookmark}
            onForgetRecent={(p) => {
              setRecentPaths((prev) => prev.filter((x) => x !== p));
              if (vaultAdapter) void recentsModule().then((m) => m.forgetRecent(vaultAdapter, p)).catch(() => undefined);
            }}
          />
          </AreaBoundary>
        )}
        {/* View switch (Files / Tags / Databases), directly above the tree it
            switches. There is no separate Bookmarks tab — bookmarks are one of
            the pinned sections above. The tree collapse/expand-all toggle lives
            in the file-tree heading below. Which tabs show and in which order
            is the shared bar model. */}
        {searching ? (
          <div className="pv-resulthead" data-testid="left-result-head">
            <span>{t("sidebar.hitsFor", { q: leftQueryDebounced.trim() })}</span>
            <ActiveSearchModeSwitch onChange={(mode) => void ai.session?.updateSettings((s) => ({ ...s, searchMode: mode }))} />
            <IconButton label={t("sidebar.endSearch")} onClick={clearLeftQuery} data-testid="left-result-clear">
              <X size={ICON.ui} />
            </IconButton>
          </div>
        ) : (
          <AreaBoundary area="sidebar:tabs" size="strip"><LeftSidebarTabs vaultPath={vaultPath} active={leftSidebarTab} onSelect={setLeftSidebarTab} /></AreaBoundary>
        )}
        <div style={{ flex: 1, overflow: 'hidden' }}>
          {leftSidebarTab === "files" ? (
            <div style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px 2px" }}>
                <FolderTree size={ICON.ui} style={{ flexShrink: 0, color: "var(--text-muted)" }} aria-hidden />
                <span style={{ flex: 1, minWidth: 0, fontSize: "var(--text-xs)", textTransform: "uppercase", letterSpacing: "0.5px", color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {vaultPath ? vaultNameOf(vaultPath) : ""}
                </span>
                <button
                  className="pv-iconbtn"
                  aria-label={t('refresh.action', { defaultValue: 'Vault neu einlesen' })}
                  data-tip={t('refresh.action', { defaultValue: 'Vault neu einlesen' })}
                  data-testid="tree-refresh"
                  disabled={refreshing}
                  onClick={() => {
                    setRefreshing(true);
                    void refreshVault().catch(() => {}).finally(() => setRefreshing(false));
                  }}
                >
                  <RefreshCw size={ICON.ui} className={refreshing ? 'spin-animation' : undefined} />
                </button>
                <button
                  className="pv-iconbtn"
                  aria-label={treeHasExpanded ? t('sidebar.collapseAll') : t('sidebar.expandAll')}
                  data-tip={treeHasExpanded ? t('sidebar.collapseAll') : t('sidebar.expandAll')}
                  onClick={() => window.dispatchEvent(new CustomEvent('plainva-tree-toggle-all'))}
                >
                  {treeHasExpanded ? <ChevronsDownUp size={ICON.ui} /> : <ChevronsUpDown size={ICON.ui} />}
                </button>
              </div>
              <div data-testid="file-tree" style={{ flex: 1, minHeight: 0 }}>
                <AreaBoundary area="sidebar:files" size="section">
                <FileTree
                  activePath={activePath}
                  onSelect={openInFocusedPane}
                  onExpandedStateChange={setTreeHasExpanded}
                  onCloseTabsByPrefix={closeDeletedTabs}
                  onRenameTabPrefix={renameTabPrefix}
                  externalQuery={leftQueryDebounced}
                  sort={treeSort}
                  searchSort={searchSort}
                  onOpenInSplit={openPathInSplit}
                  isBookmarked={(p, type = "file") => bookmarks.some((b) => b.type === type && b.path === p)}
                  onToggleBookmarkPath={toggleBookmark}
                />
                </AreaBoundary>
              </div>
            </div>
          ) : leftSidebarTab === "tags" ? (
            <AreaBoundary area="sidebar:tags" size="section">
            <TagTree onSelectPath={openInFocusedPane} filter={leftQueryDebounced} focusTag={focusTag} />
            </AreaBoundary>
          ) : (
            <div className="custom-scrollbar" style={{ overflowY: 'auto', height: '100%', padding: '0.5rem' }}>
              <AreaBoundary area="sidebar:databases" size="section">
              <DatabasesList
                query={leftQueryDebounced}
                activePath={activePath}
                onOpen={openInFocusedPane}
                onCreate={() => requestNewItem('base')}
              />
              </AreaBoundary>
            </div>
          )}
        </div>
        <div style={{ padding: '0.5rem', borderTop: '1px solid var(--border-color-light)', display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
          {/* The one sidebar surface that differs between windows (C6). */}
          <AreaBoundary area="sidebar:vaultSwitcher" size="strip">
          <VaultSwitcher
            vaultPath={vaultPath}
            syncWorker={syncWorker}
            recentVaults={capabilities.recentVaults}
            openVault={capabilities.openVault}
            closeVault={capabilities.closeVault}
            openVaultWindow={openVaultInWindow}
            onSyncError={capabilities.openSyncError}
            open={showVaultMenu}
            onOpenChange={setShowVaultMenu}
          />
          </AreaBoundary>
        </div>
      </aside>
      )}
      {!leftCollapsed && (
        <div onMouseDown={startSidebarResize("left")} style={sidebarResizeHandleStyle} aria-hidden="true" data-tip={t("sidebar.resize")} />
      )}
      {/* Document surface (plan Designsprache P12): panes float as cards on the
          chrome background instead of butting squarely against the sidebars. */}
      <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: layout.direction === 'vertical' ? 'row' : 'column', background: 'var(--canvas-bg)', position: 'relative', padding: 'var(--space-2)', gap: isSplit ? 0 : undefined }}>
        <h1 style={{ position: "absolute", width: 1, height: 1, padding: 0, margin: -1, overflow: "hidden", clip: "rect(0, 0, 0, 0)", whiteSpace: "nowrap", borderWidth: 0 }}>Plainva Desktop</h1>
        
        {showVerticalPreview && (
          <div style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: '50%', background: 'var(--accent-color)', opacity: 0.15, pointerEvents: 'none', zIndex: 'var(--z-popover)', borderLeft: '2px solid var(--accent-color)' }} />
        )}
        {showHorizontalPreview && (
          <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: '50%', background: 'var(--accent-color)', opacity: 0.15, pointerEvents: 'none', zIndex: 'var(--z-popover)', borderTop: '2px solid var(--accent-color)' }} />
        )}

        {layout.panes.map((pane, i) => {
          const tab = pane.activeIndex >= 0 && pane.activeIndex < pane.tabs.length ? pane.tabs[pane.activeIndex] : null;
          const isActivePane = i === layout.activePaneIndex;
          const basis = i === 0 ? `${splitRatio * 100}%` : `${(1 - splitRatio) * 100}%`;
          return (
            <Fragment key={i}>
              {i > 0 && (
                <div
                  onMouseDown={startPaneResize}
                  aria-hidden="true"
                  style={{ flex: '0 0 8px', cursor: layout.direction === 'vertical' ? 'col-resize' : 'row-resize', background: 'transparent' }}
                />
              )}
              <section
                aria-label={t("editor.pane", { defaultValue: "Editor-Bereich" })}
                onMouseDownCapture={() => focusPane(i)}
                style={{
                  ...(isSplit ? { flexGrow: 0, flexShrink: 1, flexBasis: basis } : { flex: 1 }),
                  minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', position: 'relative',
                  background: 'var(--bg-primary)', borderRadius: 'var(--radius-lg)', overflow: 'hidden',
                  boxShadow: 'var(--shadow-1)',
                  // Active-pane cue while split: an accent-tinted card border
                  // instead of the old hard 2px outline (P12).
                  border: `1px solid ${isSplit && isActivePane ? 'color-mix(in srgb, var(--accent-color) 55%, var(--border-color))' : 'var(--border-color-light)'}`,
                }}
              >
                {isSplit && (
                  <AreaBoundary area="pane:tabStrip" size="strip">
                  <PaneTabStrip
                    paneIndex={i}
                    tabs={pane.tabs.map((tb) => tb.history[tb.historyIndex])}
                    pinnedTabs={pane.tabs.map((tb) => tb.pinned === true)}
                    activeIndex={pane.activeIndex}
                    onSelect={(idx) => selectTab(i, idx)}
                    onClose={(idx) => trackClose(i, idx)}
                    onContextMenu={(idx, x, y) => setTabMenu({ paneIndex: i, tabIndex: idx, x, y })}
                    onMoveTab={moveTabTo}
                    onSplitWithTab={splitEditorWithTab}
                  />
                  </AreaBoundary>
                )}
                <div data-pane-body={i} style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
                  {pane.tabs.length > 0 ? (
                    pane.tabs.map((tb, tabIdx) => {
                      const path = tb.history[tb.historyIndex];
                      const isTabActive = tabIdx === pane.activeIndex;
                      if (!path) return null;
                      return (
                        <div
                          key={`${tabIdx}:${path}`}
                          style={{
                            display: isTabActive ? "flex" : "none",
                            flex: 1,
                            minHeight: 0,
                            minWidth: 0,
                            flexDirection: "column",
                          }}
                        >
                    <AreaBoundary area={tabAreaName(path)} resetKey={path} exit={{ label: t("tabMenu.close"), onExit: () => trackClose(i, tabIdx) }}>{() => (
                    path === GRAPH_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <VaultGraphView
                          onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)}
                          onOpenInSplit={(p) => openInOtherPane(i, p)}
                          onToggleBookmark={toggleBookmark}
                        />
                      </Suspense>
                    ) : path === TASKS_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <TasksView onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)} onRenamed={isOwnerWindow() ? renameTabPrefix : undefined} />
                      </Suspense>
                    ) : path === CALENDAR_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <CalendarView onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)} isActivePane={isActivePane} />
                      </Suspense>
                    ) : path === MAIL_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <MailView onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)} isActivePane={isActivePane} />
                      </Suspense>
                    ) : path.startsWith(COMPARISON_PREFIX) ? (
                      <Suspense fallback={null}><ComparisonWindow key={path} path={path} onClose={() => closeTab(i, pane.activeIndex)} /></Suspense>
                    ) : path === JOURNAL_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <JournalView
                          onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)}
                          onHandoverTask={handoverToTasks}
                        />
                      </Suspense>
                    ) : path === TODAY_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <TodayView
                          onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)}
                          onOpenInSplit={(p) => openInOtherPane(i, p)}
                          onOpenDaily={(d) => void handleOpenDailyNote(d)}
                          onOpenEvent={openCalendarEvent}
                          onOpenJournal={() => openView(JOURNAL_TAB_PATH)}
                          onNewEvent={cloudServices.calendar ? newEventOnDay : undefined}
                          onHandoverTask={handoverToTasks}
                        />
                      </Suspense>
                    ) : path === AI_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <AiTabView
                          activeNote={ai.activeNote}
                          onOpenNote={ai.openNoteTarget}
                          onOpenUrl={ai.openUrl}
                          onOpenSettings={() => capabilities.openSettings({ area: "ai" })}
                          onPickNote={() => { setAiPick("pin"); setShowQuickSwitcher(true); }}
                          onPickStyleExample={() => { setAiPick("style"); setShowQuickSwitcher(true); }}
                          onOpenPath={(p) => openTab(i, p, true)}
                        />
                      </Suspense>
                    ) : path === COMMENTS_TAB_PATH ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <CommentsOverview onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)} />
                      </Suspense>
                    ) : isImagePath(path) ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <ImageViewer
                          key={path}
                          path={path}
                          onOpenPath={(p, newTab) => openTab(i, p, newTab ?? false)}
                          isBookmarked={bookmarks.some((b) => b.type === "file" && b.path === path)}
                          onToggleBookmark={() => toggleBookmark(path)}
                          onDelete={() => handleDeleteFile(path)}
                          onCloseTab={() => trackClose(i, pane.activeIndex)}
                          onRenamed={renameTabPrefix}
                          onSplit={splitEditor}
                          activeSplitDirection={activeSplitDirection}
                        />
                      </Suspense>
                    ) : isBaseConfigPath(path) ? (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                      <BaseViewer
                        key={path}
                        activePath={path}
                        onOpenPath={(p, newTab) => openTab(i, p, newTab)}
                        onOpenInSplit={(p) => openInOtherPane(i, p)}
                        onNavigateBack={() => navigateTab(i, -1)}
                        onNavigateForward={() => navigateTab(i, 1)}
                        canGoBack={tab ? tab.historyIndex > 0 : false}
                        canGoForward={tab ? tab.historyIndex < tab.history.length - 1 : false}
                        isBookmarked={bookmarks.some((b) => b.type === "file" && b.path === path)}
                        onToggleBookmark={() => toggleBookmark(path)}
                        onDelete={() => handleDeleteFile(path)}
                        onCloseTab={() => trackClose(i, pane.activeIndex)}
                        onRenamed={renameTabPrefix}
                        onSplit={splitEditor}
                        activeSplitDirection={activeSplitDirection}
                        isActivePane={isActivePane}
                      />
                      </Suspense>
                    ) : (
                      <Suspense fallback={<div style={{ padding: "2rem", color: "var(--text-muted)" }}>{t("splash.initializing", "Lade...")}</div>}>
                        <Editor
                          key={path}
                          activePath={path}
                          onOpenPath={(p, newTab) => openTab(i, p, newTab)}
                          onNavigateBack={() => navigateTab(i, -1)}
                          onNavigateForward={() => navigateTab(i, 1)}
                          canGoBack={tab ? tab.historyIndex > 0 : false}
                          canGoForward={tab ? tab.historyIndex < tab.history.length - 1 : false}
                          isBookmarked={bookmarks.some((b) => b.type === "file" && b.path === path)}
                          onToggleBookmark={() => toggleBookmark(path)}
                          onDelete={() => handleDeleteFile(path)}
                          onCloseTab={() => trackClose(i, pane.activeIndex)}
                          onRenamed={renameTabPrefix}
                          onSplit={splitEditor}
                          activeSplitDirection={activeSplitDirection}
                          isActivePane={isActivePane}
                        />
                      </Suspense>
                    )
                    )}</AreaBoundary>
                        </div>
                      );
                    })
                  ) : (
                    // Empty pane (plan Designsprache P6/L7, finding
                    // 2026-09-22): the app's own empty state, with ONE action —
                    // three buttons of equal weight made the reader choose
                    // before they had read the sentence. What they had open
                    // last is a list, not a button, because it names things.
                    <div className="pv-emptypane" style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      {vaultStart !== "content" ? (
                        // The vault holds nothing yet (O8, T11): the one
                        // thing to do is the first note — the same prompt as
                        // the phone's Home, from the same component.
                        <FirstNotePrompt fetching={vaultStart === "fetching"} onCreate={() => { focusPane(i); dispatchNewNote(); }} />
                      ) : (
                      <EmptyState
                        icon={<FileText size={ICON.empty} />}
                        title={t("editor.emptyPaneTitle")}
                        action={
                          <Button
                            variant="primary"
                            onClick={() => { focusPane(i); setQuickSwitcherNewTab(false); setShowQuickSwitcher(true); }}
                          >
                            {t("editor.openFile", { defaultValue: "Datei öffnen" })}
                          </Button>
                        }
                      >
                        {t("editor.emptyPaneBody")}
                        {recentPaths.length > 0 && (
                          <span className="pv-emptypane-recent">
                            <b>{t("sidebar.recent")}</b>
                            {recentPaths.slice(0, 5).map((p) => (
                              <button key={p} type="button" className="pv-rowhover" onClick={() => { focusPane(i); openInFocusedPane(p); }} data-testid="emptypane-recent">
                                <FileText size={ICON.meta} aria-hidden />
                                {noteDisplayName(p)}
                              </button>
                            ))}
                          </span>
                        )}
                        <span className="pv-emptypane-keys">
                          <ShortcutHints
                            hints={[
                              { keys: [modKey, "O"], label: t("editor.openFile", { defaultValue: "Datei öffnen" }) },
                              { keys: [modKey, "N"], label: t("common.newNote", { defaultValue: "Neue Notiz" }) },
                              { keys: [modKey, "Shift", "D"], label: t("sidebar.newDaily", { defaultValue: "Tagesnotiz" }) },
                            ]}
                          />
                        </span>
                      </EmptyState>
                      )}
                    </div>
                  )}
                </div>
              </section>
            </Fragment>
          );
        })}
      </main>

      {rightShown && (
        <div onMouseDown={startSidebarResize("right")} style={sidebarResizeHandleStyle} aria-hidden="true" data-tip={t("sidebar.resize")} />
      )}
      {rightShown && (
      <aside aria-label="Right Sidebar" style={{ width: `${rightSidebarWidth}px`, flexShrink: 0, borderLeft: '1px solid var(--border-color-light)', background: 'var(--bg-secondary)' }}>
        <AreaBoundary area="sidebar:right" size="section">
        <RightSidebar
          activePath={activePath}
          onOpenPath={openInFocusedPane}
          onOpenPathInSplit={(path) => openPathInSplit(path, "vertical")}
          onSelectDate={handleOpenDailyNote}
          onOpenCalendarDay={(dayKey) => openView(CALENDAR_TAB_PATH, () => requestCalendarDay(dayKey))}
          onPickCalendarDay={pickCalendarDay}
          onOpenJournal={() => openView(JOURNAL_TAB_PATH)}
          onCaptureJournal={(date) => setJournalCapture({ text: "", date: date ?? undefined })}
          loadMarkedDates={loadMarkedDates}
          activeDailyDate={activeDailyDate}
          refreshToken={fileTreeVersion}
          ai={
            ai.enabled
              ? {
                  activeNote: ai.activeNote,
                  onNewConversation: () => void (ai.session && aiModule()?.startAiConversation(ai.session, t)),
                  onOpenNote: ai.openNoteTarget,
                  onOpenCreated: (path) => openInFocusedPane(path, true),
                  onOpenUrl: ai.openUrl,
                  onOpenSettings: () => capabilities.openSettings({ area: "ai" }),
                  open: ai.dockOpen,
                  // The head of the column's "AI" section opens the conversation there, whatever this device chose for
                  // the AI's own command: the column is where the person clicked.
                  onOpen: ai.openInDock,
                  onClose: ai.closeCompanion,
                  onPopOut: ai.popOut,
                  onOpenAsTab: ai.openAsTab,
                  onPickNote: () => {
                    setAiPick("pin");
                    setShowQuickSwitcher(true);
                  },
                }
              : null
          }
        />
        </AreaBoundary>
      </aside>
      )}
      </div>

      {/* No clock here. The shell is shared, so everything it MOUNTS runs in
          every window — and since stage D it does not even run for every open
          vault, because only the vault a window SHOWS renders a shell. The
          reminder scheduler therefore lives in the runtime (VaultContext), one
          per open vault, where neither a second window nor a window looking
          elsewhere can double it or drop it. */}
      <AreaBoundary area="shell:statusbar" size="strip"><StatusBar /></AreaBoundary>

      {/* Lazy modal chunks (P2.9): mounted conditionally, so the Suspense
          fallback is never visible longer than the chunk download. */}
      <Suspense fallback={null}>
        {/* Every dialog and overlay of the shell is an area of its own
            (stability plan R3): one that fails is replaced by a dialog that
            says so, and the shell behind it stays. */}
        {compareTarget && (
          <AreaBoundary area="dialog:compare" size="dialog" exit={{ label: t("common.close"), onExit: () => setCompareTarget(null) }}>
          <CompareModal
            subject={compareTarget}
            onClose={() => setCompareTarget(null)}
            onResolved={(outcome) => {
              setCompareTarget(null);
              closeTabsByPrefix(outcome.conflictPath);
              // The fork record follows its file (C36); the governance card re-reads.
              if (outcome.forkId) void discardLocalFork(outcome.forkId).catch(console.error);
              // The open editor of the file heard of the answer from the
              // comparison itself, whichever it was (§ 3.86 no. 7).
              void (async () => {
                if (indexer) {
                  for (const p of outcome.touched) await indexer.indexPath(p).catch(console.error);
                }
                triggerFileTreeUpdate(outcome.touched);
              })();
            }}
          />
          </AreaBoundary>
        )}
        {showDeletedFiles && <AreaBoundary area="dialog:deletedFiles" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowDeletedFiles(false) }}><DeletedFilesModal onClose={() => setShowDeletedFiles(false)} /></AreaBoundary>}
      </Suspense>
      <AiCommandSourceLink sourceRef={ai.commandSourceRef} build={paletteCommands} />
      {aiRequested && (
        <Suspense fallback={null}>
          <AreaBoundary area="host:ai" size="quiet"><DesktopAiHost input={aiInput} onReport={takeAiReport} /></AreaBoundary>
        </Suspense>
      )}
      {showCommandPalette && (
        <AreaBoundary area="dialog:commandPalette" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowCommandPalette(false) }}>{() => (
        <CommandPalette
          onClose={() => setShowCommandPalette(false)}
          commands={buildPaletteCommands()}
        />
        )}</AreaBoundary>
      )}
      <Suspense fallback={null}>
        {showShortcuts && <AreaBoundary area="dialog:shortcuts" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowShortcuts(false) }}><ShortcutsModal onClose={() => setShowShortcuts(false)} /></AreaBoundary>}
        {ai.enabled && (
          <Suspense fallback={null}>
            <AreaBoundary area="dialog:mcpPairing" size="dialog"><McpPairing /></AreaBoundary>
            <AreaBoundary area="dialog:mcpPlan" size="dialog"><McpPlanDialog /></AreaBoundary>
            <AreaBoundary area="dialog:learn" size="dialog"><LearnDialogs onOpenPath={(path) => openInFocusedPane(path, true)} /></AreaBoundary>
          </Suspense>
        )}
        {/* The menu of the selection toolbar's AI button, once for every editor: beside the toolbar, which goes when the menu takes the focus (Befunde 06.11., B9). */}
        {ai.enabled && <AreaBoundary area="menu:aiSelection" size="quiet"><AiSelectionMenu /></AreaBoundary>}
        {ai.companionOpen && (
          <Suspense fallback={null}>
            <AreaBoundary area="window:aiCompanion" size="dialog" exit={{ label: t("common.close"), onExit: ai.closeCompanion }}>
            <AiCompanion
              activeNote={ai.activeNote}
              onClose={ai.closeCompanion}
              onDock={ai.dock}
              onOpenAsTab={ai.openAsTab}
              onOpenNote={ai.openNoteTarget}
              onOpenCreated={(path) => openInFocusedPane(path, true)}
              onOpenUrl={ai.openUrl}
              onOpenSettings={() => capabilities.openSettings({ area: "ai" })}
              onPickNote={() => { setAiPick("pin"); setShowQuickSwitcher(true); }}
            />
            </AreaBoundary>
          </Suspense>
        )}
        {showFindReplace && (
          <Suspense fallback={null}>
            <AreaBoundary area="dialog:findReplace" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowFindReplace(false) }}>
            <VaultFindReplaceModal onClose={() => setShowFindReplace(false)} onOpenPath={openInFocusedPane} />
            </AreaBoundary>
          </Suspense>
        )}
        {!journalCapture && returnedCapture.current && (
          <Suspense fallback={null}>
            <AreaBoundary area="dialog:journalCapture" size="dialog" exit={{ label: t("common.close"), onExit: returnedCapture.done }}>
            <JournalCaptureDialog
              key={returnedCapture.current.id}
              initialText={returnedCapture.current.text}
              initialTask={returnedCapture.current.task}
              initialAt={new Date(returnedCapture.current.at)}
              ownedEntry={{ id: returnedCapture.current.id, vaultPath: returnedCapture.current.vaultPath }}
              date={dateOfDayKey(returnedCapture.current.dayKey)}
              onClose={returnedCapture.done}
              // Handed to the tasks view, it stays kept until the view took it; if it comes back, the dialog shows it
              // again with its day, kind and minute. Meanwhile the next entry may show (review of nachzug-5a, F7).
              onHandoverTask={(text) => { const handed = returnedCapture.handOff(); handoverToTasks(text, { done: handed.done, kept: () => handed.kept(text) }); }}
            />
            </AreaBoundary>
          </Suspense>
        )}
        {journalCapture && (
          <Suspense fallback={null}>
            <AreaBoundary area="dialog:journalCapture" size="dialog" exit={{ label: t("common.close"), onExit: () => setJournalCapture(null) }}>
            <JournalCaptureDialog
              initialText={journalCapture.text}
              date={journalCapture.date}
              onClose={() => setJournalCapture(null)}
              onHandoverTask={(text) => { setJournalCapture(null); handoverToTasks(text, { kept: () => setJournalCapture({ text }) }); }}
            />
            </AreaBoundary>
          </Suspense>
        )}
      </Suspense>
      <AreaBoundary area="dialog:cascadeDelete" size="dialog"><CascadeDeleteHost onDeleted={handleCascadeDeleted} /></AreaBoundary>
      <AreaBoundary area="dialog:quickSwitcher" size="dialog" resetKey={showQuickSwitcher ? "open" : "closed"} exit={showQuickSwitcher ? { label: t("common.close"), onExit: () => { setShowQuickSwitcher(false); setQuickSwitcherNewTab(false); setAiPick(null); } } : null}>
      <QuickSwitcher
        isOpen={showQuickSwitcher}
        onClose={() => { setShowQuickSwitcher(false); setQuickSwitcherNewTab(false); setAiPick(null); normalizeNow(); }}
        onOpenPath={(p) => { if (aiPick === "pin") void ai.session?.pin(p); else if (aiPick === "style") pickStyleExample(p); else openInFocusedPane(p, quickSwitcherNewTab); }}
        recentPaths={recentPaths}
      />
      </AreaBoundary>
      {tabMenu && <AreaBoundary area="menu:tab" size="dialog" exit={{ label: t("common.close"), onExit: () => setTabMenu(null) }}>{() => {
        // Everything the tab menu needs about the RIGHT-CLICKED tab (not the
        // active one — they differ whenever you right-click a background tab).
        const pane = layout.panes[tabMenu.paneIndex];
        const tab = pane?.tabs[tabMenu.tabIndex];
        const tabPath = tab ? tab.history[tab.historyIndex] : null;
        const isFile = !!tabPath && !isVirtualPath(tabPath);
        const isPinned = tab?.pinned === true;
        // "Left" is dead on the first tab, "right" on the last — shown disabled
        // rather than hidden, so the menu keeps a stable shape.
        const hasUnpinnedLeft = !!pane && pane.tabs.slice(0, tabMenu.tabIndex).some((tb) => !tb.pinned);
        const hasUnpinnedRight = !!pane && pane.tabs.slice(tabMenu.tabIndex + 1).some((tb) => !tb.pinned);
        return (
          <TabContextMenu
            x={tabMenu.x}
            y={tabMenu.y}
            onSplitVertical={() => splitEditorWithTab("vertical", tabMenu.paneIndex, tabMenu.tabIndex)}
            onSplitHorizontal={() => splitEditorWithTab("horizontal", tabMenu.paneIndex, tabMenu.tabIndex)}
            activeDirection={activeSplitDirection}
            onCloseTab={() => trackClose(tabMenu.paneIndex, tabMenu.tabIndex)}
            onClose={() => setTabMenu(null)}
            pinned={isPinned}
            onTogglePin={() => toggleTabPinned(tabMenu.paneIndex, tabMenu.tabIndex)}
            onReload={isFile ? () => window.dispatchEvent(new CustomEvent("plainva-reload-file", { detail: { path: tabPath } })) : undefined}
            onRevealInTree={isFile ? () => { parkTreeReveal(tabPath!); window.dispatchEvent(new CustomEvent("plainva-reveal-folder", { detail: { path: tabPath } })); } : undefined}
            onCopyPath={isFile ? () => { void navigator.clipboard.writeText(tabPath!).then(() => toast.success(t("fileTree.pathCopied", { defaultValue: "Pfad kopiert" }))); } : undefined}
            onCopyLink={isFile && hasNoteLink(tabPath!) ? () => copyDesktopNoteLink(vaultPath, tabPath!) : undefined}
            onRename={isFile ? () => { selectTab(tabMenu.paneIndex, tabMenu.tabIndex); window.dispatchEvent(new CustomEvent("plainva-rename-active")); } : undefined}
            onToggleBookmark={isFile ? () => toggleBookmark(tabPath!) : undefined}
            isBookmarked={isFile ? bookmarks.some((b) => b.type === "file" && b.path === tabPath) : false}
            onReopenClosed={() => reopenClosedTab()}
            canReopenClosed={closedTabCount > 0}
            onCloseOthers={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "others")}
            onCloseLeft={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "left")}
            onCloseRight={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "right")}
            onCloseAll={() => closeTabsBulk(tabMenu.paneIndex, tabMenu.tabIndex, "all")}
            canCloseLeft={hasUnpinnedLeft}
            canCloseRight={hasUnpinnedRight}
            onShowVersionHistory={isFile ? () => window.dispatchEvent(new CustomEvent("plainva-show-version-history", { detail: { path: tabPath } })) : undefined}
            // Not gated on `isFile`: a view is content too, and the calendar
            // was the one people most wanted on the second monitor (maintainer
            // finding 2026-08-23). Everything else in this menu stays file-only
            // because a view has no path to rename, bookmark or reveal.
            onOpenInNewWindow={tabPath ? () => openInNewWindow(tabPath) : undefined}
            onReturnToMain={windowLabel && tabPath ? () => { void tabTransfer.start(tabMenu.paneIndex, tabMenu.tabIndex); } : undefined}
          />
        );
      }}</AreaBoundary>}
      <AreaBoundary area="dialog:templatePicker" size="dialog" resetKey={showTemplatePicker ? "open" : "closed"} exit={showTemplatePicker ? { label: t("common.close"), onExit: () => setShowTemplatePicker(false) } : null}>
      <TemplatePickerModal isOpen={showTemplatePicker} onClose={() => setShowTemplatePicker(false)} />
      </AreaBoundary>
      {children}
      <AreaBoundary area="dialog:tabTransfer" size="dialog">{tabTransfer.modal}</AreaBoundary>
    </div>
    </LocalModelsProvider>
    </AiSessionContext.Provider>
  );
}
