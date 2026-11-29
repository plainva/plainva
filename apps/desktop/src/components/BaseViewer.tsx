import { trimEndChars, trimChars, checkedContentPath } from "@plainva/core";
import { reportVisible, reportingTo } from "@plainva/ui";
import { BaseSearchField, boardOrderAfterMove, IconButton, PinboardCache, reorderShown, searchableCellText, baseSearchMetadata, baseSearchRevision, filterRowsBySearch, noteColorOfRow, pinboardCache, useBaseSearch, withNoteColor } from "@plainva/ui";
import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { applyIndexChanges, duplicateFile, reindexAfterRename, renameInitialName, renameToName } from "../services/fileActions";
import { applyTemplateInteractive } from "../services/templateInteractive";
import { useTranslation } from "react-i18next";
import { BaseExportDialog, handTemplateCaretAcrossRename } from "@plainva/ui";
import { saveBaseExport } from "../services/exportBase";
import { useVault } from "../contexts/VaultContext";
import { Database, Trash2,
  Pencil, Bookmark, MoreVertical, Search, SlidersHorizontal, RefreshCw, ArrowLeft, ArrowRight, MessageSquare, Download, Palette, Check, X, FileText, Sparkles } from "lucide-react";
import { PLAINVA_NAMESPACE_KEY, updateVaultText } from "@plainva/core";
import { type WorkspaceCommentRecord } from "@plainva/core/workspace";
import { AreaBoundary, deletePropertyFromConfig, EmptyState, ICON, renamePropertyInConfig, Modal, MenuSurface, MenuItem, MenuLabel, MenuSeparator, SelectionBar, useRowSelection, checkboxSelectionMode, bulkSetProperty, fillMissingProperty, notesMissingProperty, convertDateColumns, convertDateValue, dateInputSwitch, dateSwitchLosesTime, renamePropertyAcrossNotes, removePropertyAcrossNotes, renameRefusedText, notesCarryingProperty, computedFieldKind, isLargeBulkChange, BULK_SETTABLE_INPUTS } from "@plainva/ui";
import { BaseConfigChangeRefusedError, composeLineage, lineageBetween, type ViewLineage, type ViewsChange, buildPropertyCommentCells, errorText, findPropertyCommentThread, parseBaseConfig, propertyAliasResolver, requestCommentJump, serializeBaseConfig, loadBaseConfigText, useStableHandler, writeBaseConfigChange } from "@plainva/ui";
import { buildProposedCells, decideProposedCells, listProposedCells, proposalColumns, proposedBy, proposedCellComments, proposedOutcomeWords, ProposedValuesBar, readTextShape, withProposedValue, type ProposedCell } from "@plainva/ui";
import { FillPlanBody, FillProgressBanner, inferColumnType, useAiModule, useAiSession, useBaseAi, type FillPlan } from "@plainva/ui";
import type { FillColumn } from "@plainva/ui/ai";
import { Button, calendarPickerOptions, dueModelOf, resolveTaskCompletionModel, resolveTaskListTarget, splitTaskListKey, taskListPickerOptions, createEntryEvent, dayKey, noteDisplayName, parseDueValue, windowAround, writableCalendarsOf, type CalendarCursor, type TimelineWindow } from "@plainva/ui";
import { newWriteAction, withWriteAttempt } from "../services/pim/remotePimTarget";
import {
  applyRelationWrite,
  enableSubItemsConfig,
  findReverseColumn,
  removeReverseColumnFromConfig,
  resolveNewItemTarget,
  retargetReverseColumns,
  writeReverseColumnChange,
} from "@plainva/ui";
import {
  baseStemOf,
  collectPrefillValues,
  getTemplateFolder,
  listTemplatesScoped,
  nextItemName,
  relationPrefill,
} from "../services/newItemFlow";
import { planPinboardEntry, pinboardDraftLedger, pinboardLabelProperty, viewPrefill, type PinboardDraft, type PinboardEntryFiles, type PinboardEntryResult } from "@plainva/ui";
import { desktopDraftFiles } from "../services/pinboardDrafts";
import { addTemplateForAssignment, finalizeItemContent, parkTemplateCaret, removeTemplateForAssignment, templateAsNewNote, templateCaretInNote } from "@plainva/ui";
import { getConfiguredNoteType } from "../services/newNote";
import { ruleTemplateFor } from "../services/newNoteTemplate";
import { notifyFileOps } from "../services/indexMdAutoUpdate";
import { resolveGoverningBase } from "../services/baseSchema";
import { detectEmbedScopeRelations, computeScopePaths, computeContextScope, buildContextScopeRelation, getContextFilters, buildEmbedScopeOptions, type EmbedScopeRelation } from "@plainva/ui";
import { writeRelationLink } from "../services/graphRelationTargets";
import { assertFileStillThere, isFileNotFound, moveItemName, sayRewriteOutcome, toast } from "@plainva/ui";
import { requestSaveFlush } from "../services/saveFlush";
import { requestCascadeDelete } from "../services/cascadeDelete";
import { appConfirm, appPrompt } from "../services/appDialogs";
import { NewItemButton, NewItemFolderDialog } from "./base/NewItemButton";
import type { ReverseIntent } from "./ColumnSchemaEditor";
import { activeDocument } from "../services/activeDocument";
import { getSettingsStore } from "../services/settingsStore";
import { SHOW_COMPATIBILITY_WARNING_KEY, extendedDatabasesKey } from "../contexts/VaultContext";
import { CompatibilityWarningDialog } from "./CompatibilityWarningDialog";
import { MissingRequirementDialog } from "./MissingRequirementDialog";
import { ColorPopover } from "./ColorPopover";
import { SplitButton, type SplitDirection } from "./SplitButton";
import { ColumnSchemaEditor, DeletePropertyDialog } from "./ColumnSchemaEditor";
import { FILE_DAY } from "@plainva/ui";
import { BasePeekModal, type PeekCaret } from "./BasePeekModal";
import { MissingFileView } from "./MissingFileView";
import { useOpenFileLookup } from "./useOpenFileLookup";
import { PinboardEntryModal } from "./base/PinboardEntryModal";
import { ensureViews as ensureViewsShared, defaultViewName, viewLabel, columnLabel, EXTENDED_TYPES } from "./base/baseViewerShared";
import { getLastActiveView, setLastActiveView, resolveViewIndex, viewStateName, getExpandedSubItems, setExpandedSubItems, getCollapsedLanes, setCollapsedLanes } from "../services/baseViewState";
import { applyNewItemFolder, stripPropertyFilters, combineFilters } from "@plainva/ui";
import { baseNeedsRefresh } from "./base/baseRefreshScope";
import { useBaseCells } from "./base/useBaseCells";
import { BaseViewTabs } from "./base/BaseViewTabs";
import { useNarrowHead } from "./base/baseHeadWidth";
import { BaseConfigPanel } from "./base/BaseConfigPanel";
import { detectMac } from "./WindowControls";

// Platform-aware toggle modifier (⌘ on macOS, Ctrl elsewhere) — detected once.
const IS_MAC = detectMac();
/** No proposed values: one map for every database that has none, so nothing re-renders over an empty answer. */
const NO_PROPOSED_CELLS: ReadonlyMap<string, ReadonlyMap<string, ProposedCell>> = new Map();
import { BulkSetPopover, type BulkSetColumn } from "./base/BulkSetPopover";
import { BaseTableView } from "./base/BaseTableView";
import { BaseListView } from "./base/BaseListView";
import { BasePinboardView } from "./base/BasePinboardView";
import { BaseGalleryView } from "./base/BaseGalleryView";
import { BaseBoardView } from "./base/BaseBoardView";
import { BaseCalendarView } from "./base/BaseCalendarView";
import { BaseTimelineView } from "./base/BaseTimelineView";
import { BaseGraphView } from "./base/BaseGraphView";
import { loadPart } from "@plainva/ui/partLoad";

/**
 * A change of a column that did not happen — a note cannot take the new name,
 * the question was declined, the database could not be saved. Whoever asked
 * has been told by then; this only ends what would have followed the change:
 * the notes, the other database of a relation.
 */
class ColumnChangeNotDone extends Error {}

// Orchestrator of the `.base` database viewer (structurally split per plan C3):
// owns the file/config/query state and all .base config mutations, and wires the
// split-out pieces together — view tabs, docked config panel, the six views
// (table/list/gallery/board/calendar/timeline) and the shared cell layer.
export function BaseViewer({
  activePath,
  onOpenPath,
  onOpenInSplit,
  onOpenEntry,
  onNavigateBack,
  onNavigateForward,
  canGoBack,
  canGoForward,
  isBookmarked,
  onToggleBookmark,
  onDelete,
  onSplit,
  activeSplitDirection,
  isActivePane = true,
  embedded = false,
  hostPath,
  onRenamed,
  onCloseTab,
}: {
  activePath: string;
  onOpenPath?: (path: string, newTab: boolean) => void;
  /** Open a note in the neighboring pane (Base-UX2 P5: Ctrl+click, peek action, card drop). */
  onOpenInSplit?: (path: string) => void;
  /** When set, an entry click routes here instead of opening this base's own
   * peek — used when this base is itself rendered inside a floating peek, so
   * entries (and `.base` targets) navigate that peek's history. */
  onOpenEntry?: (path: string) => void;
  /** Tab history back/forward (only when opened as its own tab, not embedded). */
  onNavigateBack?: () => void;
  onNavigateForward?: () => void;
  canGoBack?: boolean;
  canGoForward?: boolean;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
  onDelete?: () => void;
  onSplit?: (direction: SplitDirection) => void;
  activeSplitDirection?: SplitDirection;
  isActivePane?: boolean;
  /** True when rendered inside a markdown page (`![[x.base]]`), not as its own tab. */
  embedded?: boolean;
  /** Path of the note this base is embedded in — enables auto-scoping the rows
   * to the host element when the two bases are related (embedScope). */
  hostPath?: string;
  /** Tab retargeting: the tab follows its file when it was moved outside Plainva (issue 110). */
  onRenamed?: (from: string, to: string) => void;
  /** Closes this tab — the missing-file state's one action (never the delete flow). */
  onCloseTab?: () => void;
}) {
  const { t } = useTranslation();
  const { vaultAdapter, queryService, vaultPath, indexer, triggerFileTreeUpdate, fileTreeVersion, fileTreeVersionPaths, pimRuntime, listAllWorkspaceComments, listWorkspaceMembers, getWorkspaceCapabilities, commentOperations, workspaceSecurityStatus } = useVault();
  const cache = useMemo(() => queryService ? pinboardCache(queryService) : null, [queryService]);
  const cacheKey = `${activePath}#${hostPath ?? ""}`;
  const snapshot = useMemo(() => cache?.base<{ config: any; rows: any[]; viewIndex: number }>(cacheKey), [cache, cacheKey]);
  const [content, setContent] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(!snapshot);

  // The database file moved or vanished outside Plainva (issue 110, E9): the
  // tab looks for it by the content hash the index stored and follows a
  // proven move — with bookmarks and pinboard places — or asks "Moved?", or
  // shows the missing state. A config change that found its file gone waits
  // here (`pendingConfig`: the config shown before the first change that waits,
  // and the config now, and which view of the one is which of the other) and
  // goes with the file once it is found, set on the file as it lies there
  // (B20); it never recreates the file at its old place unless the reader says so.
  const [pendingConfig, setPendingConfig] = useState<{ shown: any; next: any; lineage?: ViewLineage } | null>(null);
  const missing = useOpenFileLookup(activePath, {
    enabled: !embedded,
    onRenamed,
    onOpenPath,
    carry: async (to) => {
      if (pendingConfig === null || !vaultAdapter) return true;
      try {
        await assertFileStillThere(vaultAdapter, to);
        await writeBaseConfigChange(vaultAdapter, to, pendingConfig.shown, pendingConfig.next, { lineage: pendingConfig.lineage });
        if (indexer) await applyIndexChanges(indexer, { added: [to] }).catch(() => {});
        return true;
      } catch (e) {
        console.error("[BaseViewer] carrying the database change to the moved file failed", e);
        toast.error(t("editor.saveFailed"));
        return false;
      }
    },
  });
  const { look: lookForFile, remember: rememberFile } = missing;

  // Reload the config when THIS .base changes on disk (sync, watcher, or the
  // cross-file "Auf Ziel anzeigen" write from another viewer). The content
  // comparison keeps our own saves from bouncing back as a reload.
  const contentRef = useRef("");
  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => { contentRef.current = content; }, [content]);
  useEffect(() => {
    const onExternal = (e: Event) => {
      const path = (e as CustomEvent).detail?.path;
      if (path !== activePath || !vaultAdapter) return;
      vaultAdapter
        .readTextFile(activePath)
        .then((text) => { if (text !== contentRef.current) setReloadTick((n) => n + 1); })
        .catch(() => { /* gone: useOpenFileLookup hears the same update and looks for the file */ });
    };
    window.addEventListener("plainva-external-update", onExternal);
    return () => window.removeEventListener("plainva-external-update", onExternal);
  }, [activePath, vaultAdapter]);

  const [dbData, setDbData] = useState<any[]>(() => snapshot?.rows ?? []);

  // --- Embedded-base auto-scoping (embedScope) --------------------------------
  // When this base is embedded inside a database element (hostPath) and relates
  // to that element's base, its rows are scoped to the host — runtime only, never
  // written to the .base; composes with the saved filters and feeds the new-item
  // prefill. `scopeSelection` is a relation index or "off" (session, per embed).
  const [scopeRelations, setScopeRelations] = useState<EmbedScopeRelation[]>([]);
  const [scopeSelection, setScopeSelection] = useState<string>("0");
  const [scopePaths, setScopePaths] = useState<Set<string> | null>(null);
  // Bumped after an in-embed mutation (new item) to force a local refresh — a
  // live-preview embed lives in a detached React root whose VaultContext (and
  // thus fileTreeVersion) is frozen, so the usual re-query never reaches it.
  const [refreshTick, setRefreshTick] = useState(0);
  const [dbConfig, setDbConfig] = useState<any>(() => snapshot?.config ?? null);
  // Explicit "Diese Notiz" self-reference filters (plainva-side, base-global).
  const contextFilters = useMemo(() => getContextFilters(dbConfig), [dbConfig]);

  // Column management
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => snapshot?.config?.views?.[snapshot.viewIndex]?.order?.map((c: string) => c.replace(/^note\./, "")) ?? ["file.name"]);

  // Every property the views can offer: keys present in the query data, columns
  // declared in the .base schema (a fresh property may not exist in any file yet
  // — decision F1: schema-only until a value is set) and columns referenced by a
  // view's order.
  const availableColumns = useMemo(() => {
    const keys = new Set<string>();
    // The `plainva` frontmatter namespace (doc icon, header color, pim anchor…)
    // is an object managed via its own editor UI — never a base property; hide
    // it from the config list, mirroring PropertiesSection's markdown panel.
    // `file.day` is the one `file.` key a view may CHOOSE (plan
     // Journal-Erweiterungen, X8): a calendar places rows by it. The rest are
     // shown by the table and never configured.
    dbData.forEach((row) => Object.keys(row).forEach((k) => { if (!k.startsWith("file.") && k !== PLAINVA_NAMESPACE_KEY) keys.add(k); }));
    if (dbData.some((row) => row[FILE_DAY] !== undefined)) keys.add(FILE_DAY);
    if (dbConfig?.columns && !Array.isArray(dbConfig.columns)) {
      Object.keys(dbConfig.columns).forEach((k) => { if (!k.startsWith("file.") && k !== PLAINVA_NAMESPACE_KEY) keys.add(k); });
    }
    (Array.isArray(dbConfig?.views) ? dbConfig.views : []).forEach((v: any) => {
      (Array.isArray(v?.order) ? v.order : []).forEach((c: any) => {
        const bare = String(c).replace(/^note\./, "");
        if (!bare.startsWith("file.") && bare !== PLAINVA_NAMESPACE_KEY) keys.add(bare);
      });
    });
    return Array.from(keys);
  }, [dbData, dbConfig]);

  // Coverage of every property across the loaded rows (in how many entries it is
  // set) — drives the x/y badge in the config panel; properties present in every
  // row form the default column set of a fresh view.
  const columnCoverage = useMemo(() => {
    const counts: Record<string, number> = {};
    dbData.forEach((row) => Object.keys(row).forEach((k) => { counts[k] = (counts[k] || 0) + 1; }));
    return { counts, total: dbData.length };
  }, [dbData]);
  const commonColumns = useMemo(
    () => Object.keys(columnCoverage.counts).filter((k) => columnCoverage.counts[k] === columnCoverage.total && !k.startsWith("file.") && k !== PLAINVA_NAMESPACE_KEY),
    [columnCoverage]
  );
  // Single docked, view-adaptive config panel (points 2-4) replaces the
  // header Filter/Sort/Columns dropdowns and the inline view-option bars.
  const [showConfigPanel, setShowConfigPanel] = useState(false);
  const [showExport, setShowExport] = useState(false);

  // Rows matching the SOURCE conditions only (property filters stripped). The
  // filter value dropdowns in the config panel derive their options from these,
  // not from the filtered dbData — otherwise a self-filtering column offers only
  // its own active value, or nothing at all once a filter matches zero rows.
  const [filterSourceRows, setFilterSourceRows] = useState<any[] | null>(null);
  useEffect(() => {
    if (!showConfigPanel || !queryService || !dbConfig) {
      setFilterSourceRows(null);
      return;
    }
    let alive = true;
    queryService
      .queryDatabaseFiles(stripPropertyFilters(dbConfig), { includeFilterMetadata: true })
      .then((rows) => { if (alive) setFilterSourceRows(rows); })
      .catch(() => { if (alive) setFilterSourceRows(null); });
    return () => { alive = false; };
  }, [showConfigPanel, dbConfig, queryService]);

  // Notion-style multiple views (point 5): the .base `views[]` array with an active
  // index. The active view drives the rendered layout, visible columns, sort and
  // layout options. The component is remounted per file (key=activePath); the load
  // effect restores the last active view of this file (P6, app-side state).
  const [activeViewIndex, setActiveViewIndex] = useState(() => snapshot?.viewIndex ?? 0);
  // Set when the load effect restores a non-zero view index: it already applies
  // the view's layout and queries its data, so the index-sync effect must skip
  // that programmatic change once.
  const suppressViewSyncRef = useRef(false);

  // Views, Filters, Sorts UI
  const [currentViewType, setCurrentViewType] = useState<string>(() => snapshot?.config?.views?.[snapshot.viewIndex]?.type ?? "table");
  // On a pinboard "Entry" opens the "New entry" window — a title and the real
  // editor — instead of minting a `{Base}_{n}` note (plan Befunde 2026-09-24,
  // E14). The draft behind the window is a real file from the first moment.
  const [entryDraft, setEntryDraft] = useState<PinboardDraft | null>(null);

  const [showHeaderMenu, setShowHeaderMenu] = useState(false);
  const headerMenuBtnRef = useRef<HTMLButtonElement>(null);
  const closeHeaderMenu = useCallback(() => setShowHeaderMenu(false), []);
  // The head measures itself instead of being a size container: its menus and
  // popovers are placed by the window (see baseHeadWidth.ts).
  const { narrow: narrowHead, ref: headRef } = useNarrowHead();
  // Color picker for the database icon (P7): anchored under the header icon.
  const [iconColorPicker, setIconColorPicker] = useState<{ x: number; y: number } | null>(null);
  /** The colour picker of one board CARD (finding 2026-09-19) - the pinboard's, opened from the entry menu. */
  const [cardColorPicker, setCardColorPicker] = useState<{ path: string; x: number; y: number; value: string | null } | null>(null);

  // Settings & Warning
  const [extendedDbEnabled, setExtendedDbEnabled] = useState(true);
  const [showCompatWarning, setShowCompatWarning] = useState(true);
  const [pendingViewType, setPendingViewType] = useState<string | null>(null);
  const [boardGroupBy, setBoardGroupBy] = useState<string | null>(null);
  const [missingReqCheck, setMissingReqCheck] = useState<{ viewName: string; requiredType: string; targetViewType: string; } | null>(null);

  const [coverImageProperty, setCoverImageProperty] = useState<string | null>(null);
  // Calendar/timeline navigation (per-view browsing of the displayed period). The
  // state lives here — not in the view components — so switching views does not
  // reset the browsing position.
  // ONE cursor for the calendar view (S20): a period and an anchor DAY, not a
  // period and a month — switching from month to week then shows the week that
  // contains the day one was looking at.
  const [calCursor, setCalCursor] = useState<CalendarCursor>(() => ({ range: "month", day: dayKey(new Date()) }));
  // The timeline window (S21): a scale and a first day, so a scale change keeps
  // the stretch of time one is looking at instead of jumping to today.
  const [timelineWindow, setTimelineWindow] = useState<TimelineWindow>(() => windowAround(dayKey(new Date()), "threeWeeks"));

  // --- Opening notes from a base (Base-UX2 P5) ---
  // Default: a floating peek window. Ctrl/Cmd+click: the neighboring pane.
  // When this base lives inside a floating peek (onOpenEntry), entries navigate
  // that peek's history instead — including `.base` targets, which the peek can
  // now render. Standalone, a `.base` target opens as a regular tab.
  const [peekPath, setPeekPath] = useState<string | null>(null);
  const requestOpen = (path: string, ev?: { ctrlKey?: boolean; metaKey?: boolean }) => {
    if (ev && (ev.ctrlKey || ev.metaKey) && onOpenInSplit) {
      onOpenInSplit(path);
      return;
    }
    if (onOpenEntry) {
      onOpenEntry(path);
      return;
    }
    if (/\.base$/i.test(path)) {
      onOpenPath?.(path, false);
      return;
    }
    setPeekPath(path);
  };

  // Entry actions (issue #34): until now a database could only open notes —
  // renaming or deleting an entry meant hunting it down in the file tree, and
  // the peek deliberately hides the editor's ⋮. The menu travels with the cells
  // so every view offers it through one plumbing point.
  // `col` is set when the right-click landed on a CELL: the menu then offers a
  // remark on that property (finding 2026-09-04). `canComment` arrives a tick
  // later - the right depends on the entry, and probing it is a lookup plus a
  // pure evaluation, so the item appears rather than lying about being there.
  const [rowMenu, setRowMenu] = useState<{ path: string; at: { x: number; y: number }; col?: string; canComment?: boolean } | null>(null);

  /** Rename an entry from the row menu or the peek. Carries a mirrored H1 (the
   *  state a fresh `{Base}_{n}` entry is in) so the note is not called Task_1 in
   *  its own text after the tree already shows the new name. */
  const renameEntry = useCallback(async (path: string, caret?: PeekCaret) => {
    if (!vaultAdapter) return;
    const current = renameInitialName(path, false);
    const next = await appPrompt({
      title: t("common.rename"),
      initial: current,
      confirmLabel: t("common.confirm"),
    });
    if (next === null || next.trim() === current) return;
    // The entry may be open with unsaved text: it lands first, or nothing
    // moves (issue 113, V3).
    try {
      await requestSaveFlush(path, vaultPath ?? undefined);
    } catch (e) {
      toast.error(t("dialogs.moveBlockedUnsaved", { name: moveItemName(path), error: errorText(e) }));
      return;
    }
    const result = await renameToName({
      adapter: vaultAdapter,
      queryService: queryService ?? null,
      oldPath: path,
      newName: next,
      isFolder: false,
      carryHeading: true,
    });
    if (!result.ok) {
      toast.error(result.reason === "already-exists" ? t("dialogs.alreadyExistsMsg") : t("dialogs.invalidNameMsg"));
      return;
    }
    let followUpError = result.followUpError;
    if (indexer) {
      await reindexAfterRename(indexer, { oldPath: path, newPath: result.newPath, isFolder: false, changedPaths: result.changedPaths })
        .catch((e) => { followUpError ??= errorText(e); });
    }
    triggerFileTreeUpdate();
    // The window shows the entry under its new name in a new editor: the mark
    // "just made" moves along (`notifyFileOps`), and the place the window's
    // editor held is parked for the new one, counted in the note as the rename
    // left it - with the heading it carried (Sammelplan § 3.140 Nr. 1).
    notifyFileOps([{ type: "move", from: path, to: result.newPath }]);
    if (caret && peekPath === path) {
      const renamed = await vaultAdapter.readTextFile(result.newPath).catch(() => null);
      if (renamed !== null) handTemplateCaretAcrossRename(result.newPath, caret.doc, caret.selection, renamed);
    }
    if (peekPath === path) setPeekPath(result.newPath);
    if (followUpError) toast.warning(t("dialogs.movedWithFollowUpError", { name: moveItemName(result.newPath), error: followUpError }));
    else if (result.linkUpdateFailed) toast.warning(t("dialogs.renameLinksFailed"));
  }, [vaultAdapter, vaultPath, queryService, indexer, triggerFileTreeUpdate, peekPath, t]);

  /**
   * A note's colour, set from a board card (finding 2026-09-19). The same
   * write the pinboard and the note's header make - `plainva.header_color` -
   * so the colour chosen here is the one every other surface shows.
   */
  const setEntryColor = useCallback(async (path: string, hex: string | null) => {
    if (!vaultAdapter) return;
    let changed: boolean;
    try {
      changed = (await updateVaultText(vaultAdapter, path, (fresh) => withNoteColor(fresh, hex))).changed;
    } catch (e) {
      // Through `errorText` (finding 2026-10-12): the bare message of a block
      // that is no YAML quotes the note's own line.
      toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      return;
    }
    if (!changed) return;
    // The note holds the colour by now: an index that lags behind is no failed write.
    if (indexer) await applyIndexChanges(indexer, { added: [path] }).catch((e) => console.error("[BaseViewer] re-indexing a card's colour failed", path, e));
    triggerFileTreeUpdate();
  }, [vaultAdapter, indexer, triggerFileTreeUpdate, t]);

  const duplicateEntry = useCallback(async (path: string) => {
    if (!vaultAdapter) return;
    try {
      const copy = await duplicateFile(vaultAdapter, path, t("fileTree.copySuffix"));
      if (indexer) await applyIndexChanges(indexer, { added: [copy] });
      triggerFileTreeUpdate();
    } catch (e) {
      toast.error(errorText(e));
    }
  }, [vaultAdapter, indexer, triggerFileTreeUpdate, t]);

  /** Deleting runs through the shared cascade flow so relation targets and the
   *  large-deletion prompts behave exactly as everywhere else. */
  const deleteEntry = useCallback(async (path: string) => {
    const deleted = await requestCascadeDelete({ paths: [path] });
    if (deleted && peekPath === path) setPeekPath(null);
  }, [peekPath]);


  // Open property comments of the notes this database shows (Stufe E, E2).
  // ONE vault-wide read per open: the records live outside the vault, so no file
  // event announces them - a write anywhere in the app raises the window event
  // instead, and a short debounce keeps a burst of replies to a single reload.
  const [noteComments, setNoteComments] = useState<Map<string, WorkspaceCommentRecord[]>>(() => new Map());
  // Who signed a proposed value, by author id: the names the comments keep. An app's id alone is a row of random letters.
  const [commentAuthors, setCommentAuthors] = useState<ReadonlyMap<string, string>>(() => new Map());
  const loadComments = useStableHandler(() => listAllWorkspaceComments());
  const loadCommentAuthors = useStableHandler(() => listWorkspaceMembers());
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      loadComments()
        .then((map) => { if (alive) setNoteComments(map); })
        .catch(() => { if (alive) setNoteComments(new Map()); });
      loadCommentAuthors()
        .then((members) => { if (alive) setCommentAuthors(new Map(members.map((member) => [member.memberId, member.displayName]))); })
        .catch(() => undefined);
    };
    load();
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    window.addEventListener("plainva-workspace-comments-changed", onChanged);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener("plainva-workspace-comments-changed", onChanged); };
  }, [loadComments, loadCommentAuthors, vaultPath]);

  // The values somebody proposes for the entries this database shows (plan
  // KI-Harness P5-4), read from the same comments: per entry and column, the
  // open suggestion that proposes this column's property. Only where the view
  // shows a CELL for it (`proposalColumns`): a calendar or a pinboard shows
  // entries, and what the line above the rows counts is what the reader sees.
  const proposedColumns = useMemo(() => {
    const active = dbConfig?.views?.[activeViewIndex];
    const laneBy = typeof active?.boardLaneBy === "string" ? active.boardLaneBy : null;
    return proposalColumns(currentViewType, visibleColumns, dbConfig?.columns, { groupBy: boardGroupBy, laneBy, cover: coverImageProperty });
  }, [currentViewType, visibleColumns, dbConfig, activeViewIndex, boardGroupBy, coverImageProperty]);
  const proposedCells = useMemo(() => {
    if (noteComments.size === 0 || proposedColumns.length === 0) return NO_PROPOSED_CELLS;
    const rowsByPath = new Map<string, any>();
    for (const row of dbData) { const p = row?.['file.path']; if (typeof p === 'string') rowsByPath.set(p, row); }
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [path, comments] of noteComments) { if (rowsByPath.has(path)) entries.push({ path, comments }); }
    if (entries.length === 0) return NO_PROPOSED_CELLS;
    return buildProposedCells(entries, (path) => rowsByPath.get(path), proposedColumns);
  }, [noteComments, dbData, proposedColumns]);

  // A comment anchors on the note's BARE frontmatter key; this database answers
  // with the column that carries it today, following a rename through the
  // `previousKeys` trail the same way the note's own panel does. Only columns
  // this view actually shows can take a dot - an orphan has no cell to sit in.
  // A proposal the cell SHOWS is not counted among its remarks as well.
  const commentedProperties = useMemo(() => {
    if (noteComments.size === 0 || visibleColumns.length === 0) return new Map<string, Map<string, number>>();
    const rendered = new Set(visibleColumns);
    const shown = new Set<string>();
    for (const row of dbData) { const p = row?.['file.path']; if (typeof p === 'string') shown.add(p); }
    const inCells = proposedCellComments(proposedCells);
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [path, comments] of noteComments) { if (shown.has(path)) entries.push({ path, comments: inCells.size > 0 ? comments.filter((c) => !inCells.has(c.commentId)) : comments }); }
    if (entries.length === 0) return new Map<string, Map<string, number>>();
    const aliasOf = propertyAliasResolver(dbConfig?.columns ? [{ columns: dbConfig.columns }] : []);
    return buildPropertyCommentCells(entries, (key) => rendered.has(key), aliasOf);
  }, [noteComments, dbData, visibleColumns, dbConfig, proposedCells]);

  /**
   * The two ways from a database into a remark (finding 2026-09-04).
   *
   * Both end in the same place: the note is opened and the request is parked
   * for the editor that gets it - the shared jump the overview and the
   * notifications already use. The database knows the entry and the column;
   * what a comment column looks like is none of its business.
   */
  const openPropertyComments = (path: string, col: string) => {
    const commentId = findPropertyCommentThread(noteComments.get(path) ?? [], col, propertyAliasResolver(dbConfig?.columns ? [{ columns: dbConfig.columns }] : []));
    requestCommentJump(commentId ? { path, commentId } : { path, property: col });
    requestOpen(path);
  };

  const composePropertyComment = (path: string, col: string) => {
    // The COLUMN is what the person pointed at; the anchor is written on the
    // note's own key, which the editor resolves from it.
    requestCommentJump({ path, property: col });
    requestOpen(path);
  };

  /**
   * Deciding about proposed values from the database (plan KI-Harness P5-4).
   *
   * A proposed value is a suggestion at its note, so it is decided by the
   * operation the note's margin runs - one decision per note, with its backup,
   * its version and its place in the sync. The database only starts it: the
   * editor's pending keystrokes land first, and the note is read the way the
   * operation itself reads it. Many notes at once ask first, like every bulk
   * change of a database.
   */
  // `canWrite`/`canComment`: what this device may do with the entry's note — accepting writes the note, declining
  // writes a remark, exactly as in the note's own margin. Asked BEFORE the menu opens, so it opens with the answers
  // it really offers and the keyboard lands on the first of them.
  const [proposedMenu, setProposedMenu] = useState<{ cell: ProposedCell; at: { x: number; y: number }; canWrite: boolean; canComment: boolean } | null>(null);
  const [proposedBusy, setProposedBusy] = useState(false);
  const openProposedMenu = useStableHandler((cell: ProposedCell, anchor: HTMLElement) => {
    const box = anchor.getBoundingClientRect();
    const at = { x: box.left, y: box.bottom + 4 };
    void getWorkspaceCapabilities(cell.path)
      .then((caps) => setProposedMenu({ cell, at, canWrite: caps === null || caps.includes("content.write"), canComment: caps === null || caps.includes("comment.create") }))
      // Nobody can say what is allowed: the way to the note stays, the two answers do not.
      .catch(() => setProposedMenu({ cell, at, canWrite: false, canComment: false }));
  });
  const decideProposed = useStableHandler(async (list: readonly ProposedCell[], outcome: "applied" | "declined") => {
    if (!commentOperations || !vaultAdapter || list.length === 0 || proposedBusy) return;
    const notes = new Set(list.map((cell) => cell.path)).size;
    if (outcome === "applied" && isLargeBulkChange(notes, dbData.length)) {
      const ok = await appConfirm({ title: t("database.proposedAcceptAllTitle"), message: t("database.proposedAcceptAllMsg", { count: list.length, notes }), kind: "warning" });
      if (!ok) return;
    }
    setProposedBusy(true);
    try {
      const result = await decideProposedCells({
        service: commentOperations,
        current: async (path) => {
          await requestSaveFlush(path, vaultPath ?? undefined);
          try { return readTextShape(await vaultAdapter.readTextFile(path)).text; } catch { return null; }
        },
      }, list, outcome);
      if (outcome === "applied" && result.decided.length > 0) {
        // The cell says it at once; the index and the comments follow with their own events.
        const accepted = new Map<string, ProposedCell[]>();
        for (const cell of result.decided) accepted.set(cell.path, [...(accepted.get(cell.path) ?? []), cell]);
        setDbData((prev) => prev.map((row) => (accepted.get(row?.['file.path']) ?? []).reduce(withProposedValue, row)));
      }
      const words = proposedOutcomeWords(t, outcome, result, list.length);
      if (words.done) toast.success(words.done);
      if (words.failed) toast.error(words.failed);
    } finally {
      setProposedBusy(false);
    }
  });
  const openProposedInNote = (cell: ProposedCell) => {
    requestCommentJump({ path: cell.path, commentId: cell.comment.commentId });
    requestOpen(cell.path);
  };

  // Shared cell layer (typed display + inline editing), used by every view.
  const cells = useBaseCells({
    dbConfig,
    dbData,
    setDbData,
    onOpenNote: requestOpen,
    onRowContextMenu: (path, ev, col) => {
      ev.preventDefault();
      ev.stopPropagation();
      const commentable = col && !col.startsWith("file.") && col !== "okf_version" ? col : undefined;
      setRowMenu({ path, at: { x: ev.clientX, y: ev.clientY }, col: commentable });
      if (!commentable) return;
      void getWorkspaceCapabilities(path)
        .then((caps) => setRowMenu((menu) => (menu && menu.path === path && menu.col === commentable ? { ...menu, canComment: caps?.includes("comment.create") === true } : menu)))
        .catch(() => setRowMenu((menu) => (menu && menu.path === path ? { ...menu, canComment: false } : menu)));
    },
    dateFormat: dbConfig?.views?.[activeViewIndex]?.dateFormat ?? "default",
    commentedProperties,
    onOpenPropertyComments: openPropertyComments,
    proposedCells,
    // Where this window cannot decide a suggestion, a proposed value is shown and not offered.
    onOpenProposedCell: commentOperations ? openProposedMenu : undefined,
  });

  // Register this base's row count so a markdown page that embeds it can show the
  // aggregated entry count in its status bar (#1); clean up on unmount / path
  // change. Runs for embedded AND directly-opened bases.
  useEffect(() => {
    const shown = scopePaths ? dbData.filter((r) => scopePaths.has(r["file.path"])).length : dbData.length;
    activeDocument.setBaseEntryCount(activePath, shown);
    return () => activeDocument.clearBaseEntryCount(activePath);
  }, [activePath, dbData, scopePaths]);

  // Only a directly-opened base drives the shared document channel so the status
  // bar shows "N Einträge" (plan D4). An embedded base must NOT overwrite the host
  // page's markdown word/char/block stats (#1). Only the focused pane publishes,
  // mirroring the Editor, so two panes never fight over it.
  useEffect(() => {
    if (embedded || !isActivePane) return;
    activeDocument.set({ path: activePath, content: "", kind: "base", meta: { entries: dbData.length } });
  }, [embedded, isActivePane, activePath, dbData.length]);

  // Per-column schema authoring (input type, options/colors/groups, relation target).
  const [editingColumn, setEditingColumn] = useState<string | null>(null);
  const [baseFiles, setBaseFiles] = useState<string[]>([]);
  const openColumnEditor = async (col: string) => {
    setEditingColumn(col);
    if (queryService) {
      try {
        setBaseFiles(await queryService.listBaseFilePaths());
      } catch (e) {
        console.warn("[BaseViewer] listing .base files for the column editor failed", e);
      }
    }
  };

  // --- Multiple views (Notion-style, point 5) ---
  const ensureViews = (cfg: any): any[] => ensureViewsShared(cfg, currentViewType);
  const clampIdx = (views: any[]) => Math.max(0, Math.min(activeViewIndex, views.length - 1));

  // The query reads views[0] for sort and config.filters for filtering, so hand
  // it the active view AND merge that view's per-view property filters with the
  // file-level sources (folder/tag) — combineFilters AND-joins both.
  const queryForActiveView = async (cfg: any, idx: number): Promise<any[]> => {
    if (!queryService) return [];
    const views = Array.isArray(cfg?.views) ? cfg.views : [];
    const active = views[idx] || views[0] || {};
    const merged = { ...cfg, filters: combineFilters(cfg?.filters, active?.filters), views: [active] };
    const data = await loadPart(() => import("../services/perfMetrics")).then(({ perfMeasure }) =>
      perfMeasure("base query", () => queryService.queryDatabaseFiles(merged))
    );
    if (data.length <= 4000) cache?.rememberBase(cacheKey, { config: cfg, rows: data, viewIndex: idx });
    return data;
  };

  // Re-query when the index changes (P9): counterpart edits — reverse-column
  // writes, external note changes, sync — land here after the watcher/re-index
  // bumps fileTreeVersion. Skipped while a cell editor is open so an in-flight
  // edit never gets reset under the user's cursor.
  useEffect(() => {
    if (!dbConfig || !queryService || cells.editingCell) return;
    // File-only bumps carry their paths (P2.7): a save that cannot affect this
    // database (outside its folder sources, no tag/relation columns) skips the
    // full re-query instead of reloading rows + reverse relations every time.
    if (!baseNeedsRefresh(dbConfig, fileTreeVersionPaths)) return;
    let alive = true;
    queryForActiveView(dbConfig, activeViewIndex)
      .then((data) => { if (alive) setDbData(data); })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileTreeVersion]);

  // Forced local re-query after an in-embed mutation (new item). Unconditional
  // (no baseNeedsRefresh gate) because a detached-root embed never sees the
  // fileTreeVersion bump; the scope effect below also depends on refreshTick.
  useEffect(() => {
    if (refreshTick === 0 || !dbConfig || !queryService || cells.editingCell) return;
    let alive = true;
    queryForActiveView(dbConfig, activeViewIndex).then((d) => { if (alive) setDbData(d); }).catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshTick]);

  // Body-refresh channel (plan Pinboard P2): the pinboard is the first view
  // that renders note BODIES, and pure prose edits deliberately skip the
  // fileTreeVersion bump (fix C, 2026-07-08) — without this listener a card
  // would show stale text after "click → peek → edit → close". The editor
  // dispatches plainva-note-saved after re-indexing; re-query (debounced) when
  // the saved path can affect this base. Sync/external edits already arrive
  // through the fileTreeVersionPaths effect above.
  useEffect(() => {
    const isPinboard = (dbConfig?.views?.[activeViewIndex]?.type ?? dbConfig?.views?.[0]?.type) === "pinboard";
    if (!isPinboard || !dbConfig || !queryService) return;
    let timer: number | null = null;
    const onSaved = (e: Event) => {
      const path = (e as CustomEvent).detail?.path;
      if (typeof path !== "string" || !baseNeedsRefresh(dbConfig, [path])) return;
      if (timer != null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        setRefreshTick((t) => t + 1);
      }, 250);
    };
    window.addEventListener("plainva-note-saved", onSaved);
    return () => {
      window.removeEventListener("plainva-note-saved", onSaved);
      if (timer != null) window.clearTimeout(timer);
    };
  }, [dbConfig, activeViewIndex, queryService]);

  // Detect which relations connect the embedded base to the host element's base
  // (both directions). resolveGoverningBase runs the host's base query (cached).
  useEffect(() => {
    if (!embedded || !hostPath || !dbConfig || !queryService || !vaultAdapter) {
      setScopeRelations([]);
      return;
    }
    let alive = true;
    (async () => {
      const hostBase = await resolveGoverningBase(hostPath, queryService, vaultAdapter);
      if (!alive) return;
      if (!hostBase) { setScopeRelations([]); return; }
      const rels = detectEmbedScopeRelations({
        hostBasePath: hostBase.basePath,
        hostColumns: hostBase.columns,
        embeddedBasePath: activePath,
        embeddedColumns: (dbConfig.columns ?? {}) as Record<string, any>,
        labelOf: (key) => columnLabel(key, t, dbConfig),
      });
      if (alive) setScopeRelations(rels);
    })().catch(() => { if (alive) setScopeRelations([]); });
    return () => { alive = false; };
  }, [embedded, hostPath, activePath, dbConfig, queryService, vaultAdapter, fileTreeVersion, t]);

  // Default to the first relation; reset when host or embedded base changes.
  useEffect(() => { setScopeSelection("0"); }, [hostPath, activePath]);

  // Compute the in-scope path set (link-index based). Explicit "Diese Notiz"
  // filters (contextFilters) win over auto-detection (E3) and AND-combine.
  useEffect(() => {
    if (!queryService || !hostPath || scopeSelection === "off") { setScopePaths(null); return; }
    let alive = true;
    const subtreeOf = (rel: EmbedScopeRelation) =>
      rel.selfRelation && (dbConfig?.views?.[activeViewIndex]?.subItemsProperty ?? null) === rel.column;
    if (contextFilters.length > 0) {
      const rels = contextFilters.map((prop) =>
        buildContextScopeRelation((dbConfig?.columns ?? {}) as Record<string, any>, prop, activePath, (k) => columnLabel(k, t, dbConfig))
      );
      computeContextScope(queryService, hostPath, rels, new Set(rels.filter(subtreeOf).map((r) => r.column)))
        .then((set) => { if (alive) setScopePaths(set); })
        .catch(() => { if (alive) setScopePaths(null); });
      return () => { alive = false; };
    }
    const idx = Number(scopeSelection);
    const relation = Number.isInteger(idx) ? scopeRelations[idx] : undefined;
    if (!relation) { setScopePaths(null); return; }
    computeScopePaths(queryService, hostPath, relation, { subtree: subtreeOf(relation) })
      .then((set) => { if (alive) setScopePaths(set); })
      .catch(() => { if (alive) setScopePaths(null); });
    return () => { alive = false; };
  }, [contextFilters, scopeRelations, scopeSelection, hostPath, queryService, fileTreeVersion, activeViewIndex, dbConfig, activePath, refreshTick, t]);

  // The relation currently driving the scope (chip highlight + new-item link).
  // Explicit context filters take precedence; the first "down" one drives the
  // new-item auto-link.
  const activeScopeRelation: EmbedScopeRelation | null =
    !(embedded && hostPath && scopeSelection !== "off")
      ? null
      : contextFilters.length > 0
        ? contextFilters
            .map((prop) => buildContextScopeRelation((dbConfig?.columns ?? {}) as Record<string, any>, prop, activePath, (k) => columnLabel(k, t, dbConfig)))
            .find((r) => r.direction === "down") ?? null
        : scopeRelations[Number(scopeSelection)] ?? null;
  const hostTitle = hostPath ? (hostPath.split("/").pop() || hostPath).replace(/\.md$/i, "") : "";

  // Embed scope control, surfaced as a "Diese Notiz" row in the config panel's
  // Filter section (no separate header pill). Only when embedded in a related
  // element; runtime-only, never written to the .base.
  const embedScope =
    embedded && hostPath && (contextFilters.length > 0 || scopeRelations.length > 0)
      ? {
          selection: scopeSelection,
          onChange: setScopeSelection,
          options: buildEmbedScopeOptions(contextFilters.length > 0, scopeRelations, hostTitle, {
            thisNote: t("database.filterThisNote", "Diese Notiz"),
            showAll: t("database.embedScopeOff", "Alle anzeigen"),
          }),
        }
      : undefined;

  // Rows actually displayed: the query result intersected with the scope set
  // (AND with the base's saved filters). Editing/backfill/filter dropdowns keep
  // using the full dbData; only the rendered views + count use the scoped set.
  const scopeRows = useMemo(
    () => (scopePaths ? dbData.filter((r) => scopePaths.has(r["file.path"])) : dbData),
    [dbData, scopePaths]
  );

  // The search of the database (finding 2026-09-19). Only the pinboard had one,
  // although nothing about it was the pinboard's. It sits in the header every
  // view shares and narrows the rows BEFORE any view sees them - so table,
  // list, gallery, board, calendar, timeline and graph get it at once, along
  // with the selection and the export, and no view grows a search of its own.
  // The pinboard is no longer an exception (finding 2026-09-22): it kept a
  // field of its own inside the content, which made "where is the search?"
  // depend on which view was open, and cost the place where a note is made.
  // Kept per database for the session in the pinboard's cache; never written
  // into the .base file.
  const fallbackSearchCache = useMemo(() => new PinboardCache(), []);
  const searchCache = cache ?? fallbackSearchCache;
  const baseSearchKey = `${cacheKey}#search`;
  const [baseSearchText, setBaseSearchText] = useState(() => searchCache.session(baseSearchKey).search);
  useEffect(() => { searchCache.updateSession(baseSearchKey, { search: baseSearchText }); }, [searchCache, baseSearchKey, baseSearchText]);
  const searchPaths = useMemo(() => scopeRows.map((r: any) => String(r["file.path"])), [scopeRows]);
  const bareColumn = (col: string) => (col.startsWith("note.") ? col.slice(5) : col);
  // What a board GROUPS by is on screen as the column head, so a reader types it
  // ("paused") although it is no visible column of the card.
  const searchColumns = useMemo(() => {
    const lane = dbConfig?.views?.[activeViewIndex]?.boardLaneBy;
    const structural = currentViewType === "board" ? [boardGroupBy, typeof lane === "string" ? lane : null] : [];
    return [...new Set([...visibleColumns, ...structural.filter((c): c is string => !!c)])];
  }, [visibleColumns, currentViewType, boardGroupBy, dbConfig, activeViewIndex]);
  const searchMetadata = useMemo(
    () => baseSearchMetadata(scopeRows, searchColumns, (row, col) => { const raw = row[col] ?? row[bareColumn(col)]; return searchableCellText(raw, cells.formatValueForDisplay(raw, col).displayVal); }),
    [scopeRows, searchColumns, cells]
  );
  const searchRevision = useMemo(() => baseSearchRevision(scopeRows), [scopeRows]);
  const baseSearch = useBaseSearch(queryService, searchPaths, baseSearchText, searchMetadata, searchCache, baseSearchKey, searchRevision);
  const scopedData = useMemo(() => filterRowsBySearch(scopeRows, baseSearch.matches), [scopeRows, baseSearch.matches]);
  // The field is a row UNDER the head, opened by the magnifier beside
  // "Configure" — so its place never depends on how many views a database
  // has, which is what made it wander (finding 2026-09-22). A query that
  // survived the session keeps the row open, or nobody would see the filter
  // that is narrowing the rows.
  const [searchOpen, setSearchOpen] = useState(() => baseSearchText.trim() !== "");
  const searchToggleRef = useRef<HTMLButtonElement>(null);

  // What "all" means for the line above the rows (plan KI-Harness P5-4): the
  // proposed values of the entries and columns this view shows right now -
  // narrowed by the search and the scope like the rows themselves.
  const proposedShown = useMemo(
    () => (proposedCells.size === 0 ? [] : listProposedCells(proposedCells, scopedData.map((r: any) => String(r["file.path"])), proposedColumns)),
    [proposedCells, scopedData, proposedColumns]
  );

  // The assistant at this database (plan KI-Harness P5-4): a column filled
  // with proposed values, and a filter from a sentence. Absent while the AI is
  // off on this device — no door of it is drawn then.
  const baseAi = useBaseAi(useAiSession(), activePath, { sealed: workspaceSecurityStatus !== null });
  const aiOffered = baseAi !== null;
  // The harness is loaded once the assistant is offered: which columns a run fills is asked of it (review of L5).
  const aiHarness = useAiModule();
  // Which columns a run can fill: a property with words for values — nothing
  // computed, no relation, none of Plainva's own names. Where the database
  // declares no kind, the column's own values say it.
  const fillColumns = useMemo(() => {
    const out = new Map<string, FillColumn>();
    if (!aiOffered || !aiHarness) return out;
    const schemas = dbConfig?.columns && !Array.isArray(dbConfig.columns) ? (dbConfig.columns as Record<string, any>) : {};
    for (const col of new Set([...visibleColumns, ...availableColumns])) {
      const schema = schemas[col];
      const column = aiHarness.fillColumnOf(col.replace(/^note\./, ""), columnLabel(col, t, dbConfig), schema, schema?.input ? undefined : inferColumnType(dbData, col));
      if (column) out.set(col, column);
    }
    return out;
  }, [aiOffered, aiHarness, dbConfig, visibleColumns, availableColumns, dbData, t]);
  const fillColumnKeys = useMemo(() => new Set(fillColumns.keys()), [fillColumns]);
  const [fillPlan, setFillPlan] = useState<{ column: FillColumn; plan: FillPlan } | null>(null);
  const openFillPlan = useStableHandler((col: string) => {
    const column = fillColumns.get(col);
    if (!column || !aiHarness) return;
    // An entry a value already waits for is not asked again: a second run must not lay a second value beside the
    // first. Asked of the comments themselves — the column need not be one this view draws a cell for.
    const rowsByPath = new Map<string, any>();
    for (const row of dbData) { const p = row?.['file.path']; if (typeof p === 'string') rowsByPath.set(p, row); }
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [path, comments] of noteComments) { if (rowsByPath.has(path)) entries.push({ path, comments }); }
    const waiting = new Set(entries.length > 0 ? buildProposedCells(entries, (path) => rowsByPath.get(path), [col]).keys() : []);
    setFillPlan({ column, plan: aiHarness.fillRows(scopedData, col, waiting) });
  });

  // Selecting several rows (plan Mehrfachauswahl, P3). The reset key is the
  // file AND the view: switching views is switching what "these rows" means,
  // so a selection carried across would act on rows nobody is looking at.
  // The row list is memoized — a fresh array on every render would re-run the
  // hook's prune effect on every keystroke.
  const selRows = useMemo(
    () => scopedData.map((r: any) => ({ path: String(r["file.path"]) })),
    [scopedData]
  );
  const rowSel = useRowSelection(`${activePath}#${activeViewIndex}`, selRows);
  const selectionApi = useMemo(() => ({
    selected: rowSel.selection,
    allSelected: selRows.length > 0 && rowSel.selection.size === selRows.length,
    onToggleAll: () => rowSel.toggleAll(selRows),
    // The only thing that calls this is the row CHECKBOX (table and list), so
    // the gesture is a switch's: plain click toggles, Shift spans. Read as an
    // Explorer click it re-selected a ticked row instead of unticking it
    // (finding 2026-09-03); `clickSelectionMode` stays the row-click reading
    // for surfaces that have row clicks.
    onClick: (path: string, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) =>
      rowSel.click(path, selRows, checkboxSelectionMode(e, IS_MAC)),
  }), [rowSel, selRows]);


  /**
   * Setting one column across the selection (P5).
   *
   * The threshold question is the SAME one deleting asks (E5): a write that
   * touches a fifth of the vault deserves a second look even though it is not
   * destructive — a wrong column on 300 notes is a long evening either way.
   */
  const [bulkSetOpen, setBulkSetOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState<{ done: number; total: number } | null>(null);
  const bulkCancelRef = useRef(false);
  const bulkAnchorRef = useRef<HTMLButtonElement>(null);

  const bulkColumns: BulkSetColumn[] = useMemo(() => {
    const out: BulkSetColumn[] = [];
    for (const col of visibleColumns) {
      if (col.startsWith("file.")) continue;
      if (cells.isReverseColumn(col)) continue;
      const input = cells.getColumnInput(col) ?? "text";
      if (!BULK_SETTABLE_INPUTS.has(input)) continue;
      out.push({
        key: col,
        label: cells.columnLabel(col),
        input,
        options: cells.getColumnOptions(col).map((o: any) => (typeof o === "string" ? o : String(o?.value ?? o?.name ?? ""))).filter(Boolean),
      });
    }
    return out;
  }, [visibleColumns, cells]);

  const applyBulkSet = useCallback(async (column: string, value: unknown) => {
    if (!vaultAdapter) return;
    const paths = [...rowSel.selection];
    if (paths.length === 0) return;
    setBulkSetOpen(false);

    if (isLargeBulkChange(paths.length, dbData.length)) {
      const ok = await appConfirm({
        title: t("database.bulkSetConfirmTitle", { defaultValue: "Wert für viele Einträge setzen" }),
        message: t("database.bulkSetConfirmMsg", {
          count: paths.length,
          column: cells.columnLabel(column),
          value: value === "" || value == null ? t("database.bulkSetClear") : String(value),
        }),
        kind: "warning",
      });
      if (!ok) return;
    }

    bulkCancelRef.current = false;
    setBulkBusy({ done: 0, total: paths.length });
    const result = await bulkSetProperty(vaultAdapter, paths, column, value, {
      onProgress: (done, total) => setBulkBusy({ done, total }),
      isCancelled: () => bulkCancelRef.current,
    });
    setBulkBusy(null);

    // Reflect the writes in memory, then re-index ONCE — not per file.
    if (result.written.length > 0) {
      const done = new Set(result.written);
      setDbData((prev) => prev.map((r) => (done.has(String(r["file.path"])) ? { ...r, [column]: value } : r)));
      if (indexer) {
        for (const p of result.written) await indexer.indexPath(p).catch(reportingTo("index:bulk-write"));
        triggerFileTreeUpdate(result.written);
      }
    }
    if (result.failed.length > 0 || result.skipped.length > 0) {
      sayRewriteOutcome(result, toast);
    } else if (result.cancelled) {
      toast.info(t("database.bulkSetCancelled", { done: result.written.length }));
    } else {
      rowSel.clear();
    }
  }, [vaultAdapter, rowSel, dbData.length, cells, indexer, triggerFileTreeUpdate, setDbData, t]);

  /** Deleting a whole selection: the same cascade flow, one prompt (P4). */
  const deleteSelection = useCallback(async () => {
    const paths = [...rowSel.selection];
    if (paths.length === 0) return;
    const deleted = await requestCascadeDelete({ paths });
    if (deleted) {
      rowSel.clear();
      if (peekPath && paths.includes(peekPath)) setPeekPath(null);
    }
  }, [rowSel, peekPath]);

  // Delete removes the selection — the shortcut every list has. It stays out
  // of the way of typing: a cell editor, a text field or a content-editable
  // owns the key while it has focus.
  useEffect(() => {
    if (rowSel.selection.size === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Delete") return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      void deleteSelection();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rowSel.selection.size, deleteSelection]);

  const addView = (type: string) => {
    if (!dbConfig) return;
    const views = [...ensureViews(dbConfig)];
    views.push({ type, name: defaultViewName(t, type) });
    setActiveViewIndex(views.length - 1);
    void saveConfig({ ...dbConfig, views }, { views: { add: views.length - 1 } });
  };
  // The name comes from the inline rename input in the view tabs — native
  // window.prompt is unreliable in WebView2 (plan W6).
  const renameView = (i: number, name: string) => {
    if (!dbConfig) return;
    const views = ensureViews(dbConfig);
    const next = views.map((v: any, idx: number) => (idx === i ? { ...v, name: name.trim() || undefined } : v));
    void saveConfig({ ...dbConfig, views: next });
  };
  const duplicateView = (i: number) => {
    if (!dbConfig) return;
    const views = ensureViews(dbConfig);
    const copy = JSON.parse(JSON.stringify(views[i]));
    copy.name = `${viewLabel(t, views[i])} ${t("database.copySuffix", "Kopie")}`;
    const next = [...views];
    next.splice(i + 1, 0, copy);
    setActiveViewIndex(i + 1);
    void saveConfig({ ...dbConfig, views: next }, { views: { add: i + 1 } });
  };
  /** Set or clear a column footer on the ACTIVE view (Obsidian-native). */
  const setSummary = (col: string, name: string | null) => {
    if (!dbConfig) return;
    const views = ensureViews(dbConfig);
    const next = [...views];
    const view = { ...(next[activeViewIndex] ?? {}) };
    const sums = { ...(view.summaries ?? {}) };
    if (name) sums[col] = name;
    else delete sums[col];
    if (Object.keys(sums).length > 0) view.summaries = sums;
    else delete view.summaries;
    next[activeViewIndex] = view;
    void saveConfig({ ...dbConfig, views: next });
  };
  const deleteView = (i: number) => {
    if (!dbConfig) return;
    const views = ensureViews(dbConfig);
    if (views.length <= 1) return; // always keep at least one view
    const next = views.filter((_: any, idx: number) => idx !== i);
    setActiveViewIndex((prev) => Math.max(0, Math.min(prev >= i ? prev - 1 : prev, next.length - 1)));
    void saveConfig({ ...dbConfig, views: next }, { views: { remove: i } });
  };
  const reorderView = (from: number, to: number) => {
    if (from === to || !dbConfig) return;
    const views = [...ensureViews(dbConfig)];
    const [moved] = views.splice(from, 1);
    views.splice(to, 0, moved);
    setActiveViewIndex((prev) => {
      if (prev === from) return to;
      if (from < prev && to >= prev) return prev - 1;
      if (from > prev && to <= prev) return prev + 1;
      return prev;
    });
    void saveConfig({ ...dbConfig, views }, { views: { move: [from, to] } });
  };

  // --- Table column order/width persistence (views[i].order / views[i].widths) ---
  const colWidths = (): Record<string, number> => {
    const w = dbConfig?.views?.[activeViewIndex]?.widths;
    return w && typeof w === "object" ? w : {};
  };
  const reorderColumns = (cols: string[]) => {
    setVisibleColumns(cols);
    if (dbConfig) {
      const base = Array.isArray(dbConfig.views) && dbConfig.views.length > 0 ? dbConfig.views : [{ type: currentViewType }];
      const i0 = Math.min(activeViewIndex, base.length - 1);
      const views = base.map((v: any, i: number) => (i === i0 ? { ...v, order: cols } : v));
      void saveConfig({ ...dbConfig, views });
    }
  };
  const persistColumnWidth = (col: string, finalW: number) => {
    if (!dbConfig) return;
    const views = [...ensureViews(dbConfig)];
    const i = clampIdx(views);
    const prevW = views[i].widths && typeof views[i].widths === "object" ? views[i].widths : {};
    views[i] = { ...views[i], widths: { ...prevW, [col]: finalW } };
    void saveConfig({ ...dbConfig, views });
  };

  // Persist board grouping / gallery cover per view (point 3) so they survive reloads.
  const setBoardGroupByPersisted = (col: string) => {
    setBoardGroupBy(col);
    if (!dbConfig) return;
    const views = [...ensureViews(dbConfig)];
    const i = clampIdx(views);
    views[i] = { ...views[i], groupBy: col };
    void saveConfig({ ...dbConfig, views });
  };
  const setCoverImagePersisted = (col: string | null) => {
    setCoverImageProperty(col);
    if (!dbConfig) return;
    const views = [...ensureViews(dbConfig)];
    const i = clampIdx(views);
    const nv = { ...views[i] };
    if (col) nv.coverImage = col;
    else delete nv.coverImage;
    views[i] = nv;
    void saveConfig({ ...dbConfig, views });
  };

  /** The layout a view keeps beside the database's config - its type, its columns, its grouping, its cover - as the config says it. */
  const showViewLayout = (config: any, index: number): boolean => {
    const view = config?.views?.[index];
    if (!view) return false;
    setCurrentViewType(view.type || "table");
    const savedOrder: string[] = Array.isArray(view.order) ? view.order : [];
    setVisibleColumns(savedOrder.length > 0 ? savedOrder.map((c: string) => c.replace(/^note\./, "")) : ["file.name", ...commonColumns]);
    setBoardGroupBy(view.groupBy ?? null);
    setCoverImageProperty(view.coverImage ?? null);
    return true;
  };
  /** Counts the saves of the config: a failed save puts the view's layout back only if none came after it. */
  const saveTurn = useRef(0);

  // Switching the active view re-derives its layout/columns and re-queries so the data
  // is sorted by that view. Runs on index change only — local column edits (same index)
  // must not be clobbered. The first run (mount) is handled by the load effect.
  const didMountViewSync = useRef(false);
  useEffect(() => {
    if (!didMountViewSync.current) { didMountViewSync.current = true; return; }
    if (suppressViewSyncRef.current) { suppressViewSyncRef.current = false; return; }
    if (!showViewLayout(dbConfig, activeViewIndex)) return;
    if (queryService) queryForActiveView(dbConfig, activeViewIndex).then((d) => setDbData(d)).catch(console.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeViewIndex]);

  useEffect(() => {
    if (!boardGroupBy && availableColumns.length > 0 && dbConfig?.columns) {
      // Find a column that is explicitly of type 'select'
      const selectCols = availableColumns.filter(c => dbConfig.columns[c]?.input === "select");
      if (selectCols.length > 0) {
        setBoardGroupBy(selectCols.find(c => c.toLowerCase() === "status") || selectCols[0]);
      }
    }
  }, [availableColumns, boardGroupBy, dbConfig]);

  // --- Property filters (plan Base-Filtergruppen P9): the panel edits top
  // rules and one level of groups through pure filterExpr mutators; this host
  // only clones, applies and saves. Source conditions are never touched.
  const mutateFilters = (mutate: (cfg: any) => any) => {
    if (!dbConfig) return;
    void saveConfig(mutate(JSON.parse(JSON.stringify(dbConfig))));
  };

  // --- New items (plan Base-Neu P4/P5, Notion model) -----------------------
  // The header's "Neu" button creates a note in the base's storage folder
  // (persisted as `newItemFolder`); without a resolvable folder the dialog
  // decides first. Name: "{base stem} {count+1}", counted past collisions.
  const [newItemBusy, setNewItemBusy] = useState(false);
  // pendingTemplate: undefined = only change the setting (no item afterwards);
  // string|null = create an item with that template (null = without) once the
  // folder is confirmed. `pendingEntry`: what waits is a pinboard entry.
  const [folderDialog, setFolderDialog] = useState<null | {
    mode: "setup" | "choice";
    pendingTemplate: string | null | undefined;
    pendingEntry?: boolean;
  }>(null);

  /**
   * What a new item inherits from the VIEW it is created in (plan Befunde
   * 2026-09-24, E16): the view's `==` rules, typed by the column, and its tag
   * rules. The desktop used to read `config.filters.and` alone — which, since
   * property filters moved into the views, holds nothing but the sources, so
   * an entry made in a filtered view vanished from it the moment it existed.
   * The legacy global rules still count for a config nobody migrated.
   */
  const viewInheritance = (cfg: any) => {
    const fromView = viewPrefill(cfg, activeViewIndex, cells.getColumnInput);
    return { props: { ...collectPrefillValues(cfg, cells.getColumnInput), ...fromView.props }, tags: fromView.tags };
  };

  /** Punkt 4: an item made inside an auto-scoped embed links DOWN to the host note. */
  const scopePrefills = async (): Promise<Record<string, unknown>> => {
    const scopeRel = activeScopeRelation;
    if (scopeRel && hostPath && queryService && scopeRel.direction === "down") {
      const allPaths = (await queryService.listNotes()).map((n) => n.path);
      return relationPrefill(hostPath, allPaths, scopeRel);
    }
    return {};
  };

  /**
   * Upward scope: the owning link lives on the host — link it to the new
   * target, appending for unlimited and setting an empty limit-one slot; a
   * full limit-one slot is left untouched (no silent reassign). Whether the
   * slot is full is decided in the write itself, from the note's text: asked
   * of the index, a host the index was behind on — or whose block it does
   * not take — lost the link it carried (Sammelplan § 3.134 Nr. 1).
   */
  const linkHostTo = async (path: string): Promise<boolean> => {
    const scopeRel = activeScopeRelation;
    if (!(scopeRel && scopeRel.direction === "up" && scopeRel.hostProperty && hostPath && queryService && vaultAdapter)) return false;
    let linked: string | null;
    try {
      linked = await writeRelationLink(vaultAdapter, queryService, hostPath, path, scopeRel.hostProperty, scopeRel.limitOne, { keepTaken: true });
    } catch (e) {
      // The entry exists; what did not reach its note is the link in the host
      // (finding 2026-10-12). Thrown on, it ended "new entry" in a catch that
      // only logs: the note was written and never shown, and nothing was said.
      console.error("[BaseViewer] linking the new entry to its host failed", e);
      toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      return false;
    }
    if (linked === null) {
      toast.info(t("database.embedLinkSkipped", { defaultValue: "Nicht verknüpft — bereits zugeordnet.", host: hostTitle }));
      return false;
    }
    return true;
  };

  const doCreateItem = async (cfg: any, folder: string, inheritTags: string[], template: string | null) => {
    if (!vaultAdapter || !vaultPath) return;
    setNewItemBusy(true);
    try {
      const dir = trimEndChars(folder, "/");
      const name = await nextItemName(baseStemOf(activePath), dbData.length, (n) =>
        vaultAdapter.exists((dir ? dir + "/" : "") + n + ".md").catch(() => false)
      );
      const path = (dir ? dir + "/" : "") + name + ".md";
      const noteType = await getConfiguredNoteType(vaultPath);
      // The database's own template, or the one picked in its menu; without
      // one, the folder and type rules every new note follows — as on the
      // phone (Sammelplan § 3.136 Nr. 2).
      template ??= await ruleTemplateFor(vaultPath, vaultAdapter, dir, noteType);
      let templateText: string | null = null;
      if (template) {
        try {
          templateText = await vaultAdapter.readTextFile(await checkedContentPath(template, (f) => vaultAdapter.listDir(f, false)));
        } catch (e) {
          console.warn("[BaseViewer] reading the template failed — creating without it", template, e);
        }
      }
      const inherited = viewInheritance(cfg);
      const tags = [...inheritTags];
      for (const tag of inherited.tags) if (!tags.includes(tag)) tags.push(tag);
      const prefills = { ...inherited.props, ...(await scopePrefills()) };
      // A template with questions asks them once, here, before the file is
      // written (plan Vorlagen-Engine P3 / decision E3). A template WITHOUT
      // questions never opens a dialog — "+ entry" stays a single click.
      let made: { content: string; caret: number | null } | null = null;
      if (templateText !== null) {
        const answered = await applyTemplateInteractive(
          templateText,
          { title: name, now: new Date(), folder: path.split("/").slice(0, -1).join("/"), vaultPath },
          t("database.templateAnswersTitle", { defaultValue: "Angaben für die Vorlage" })
        );
        if (!answered) return; // cancelled → no entry is created at all
        // The answered template becomes a note in the builder every note from
        // a template passes, as on the phone — and it is filled once. It went
        // through the filler of the ways without questions a second time,
        // which turned a `\{{date}}` that was meant as text into a date
        // (Sammelplan § 3.97).
        made = templateAsNewNote(answered, noteType);
      }
      const content = finalizeItemContent(made?.content ?? `# ${name}\n`, noteType, tags, prefills);
      await vaultAdapter.writeTextFile(path, content);
      // `{{cursor}}` is measured in the builder's note; the written file carries
      // the view's prefills in its header in front of the template's text.
      parkTemplateCaret(path, content, made === null || made.caret === null ? null : templateCaretInNote(made.content, content, made.caret));
      await linkHostTo(path);
      // Reindex the new note (and the host note if its relation was written) —
      // no full-vault scan per new entry (Issue #9).
      if (indexer) applyIndexChanges(indexer, { added: hostPath ? [path, hostPath] : [path] }).then(() => {
        triggerFileTreeUpdate();
        notifyFileOps([{ type: "create", path }]);
        // Detached-root embeds don't see the fileTreeVersion bump — refresh locally.
        setRefreshTick((n) => n + 1);
      }).catch(() => {});
      // Straight into the peek window (maintainer decision) so title and
      // properties can be filled in immediately.
      setPeekPath(path);
    } catch (e) {
      // Said with its reason (Sammelplan § 3.134 no. 3): the button came free and nothing else happened.
      console.error("[BaseViewer] creating a new base item failed", e);
      toast.error(t("writeFailed.newEntry", { reason: errorText(e) }));
    } finally {
      setNewItemBusy(false);
    }
  };

  const createNewItem = async (template: string | null) => {
    if (!dbConfig || !vaultAdapter || newItemBusy) return;
    const target = resolveNewItemTarget(dbConfig);
    if (!target.folder) {
      setFolderDialog({ mode: target.pending === "choice" ? "choice" : "setup", pendingTemplate: template });
      return;
    }
    await doCreateItem(dbConfig, target.folder, target.inheritTags, template);
  };

  // --- A new pinboard entry (plan Befunde 2026-09-24, E14–E16) ---------------
  // One shared core (`planPinboardEntry`/`finalizePinboardEntry`) for both
  // shells; this shell supplies its normal file paths: the adapter chain for
  // writes, the link-safe rename (a move on every other device), the trash.
  const entryFiles = useMemo<PinboardEntryFiles | null>(() => {
    if (!vaultAdapter) return null;
    return {
      // exists, readBytes and remove: the person's own draft, with nothing
      // typed into it (or a confirmed discard), goes into the trash like
      // every other delete — never silently gone.
      ...desktopDraftFiles(vaultAdapter, indexer ?? null),
      read: (p) => vaultAdapter.readTextFile(p),
      write: (p, text) => vaultAdapter.writeTextFile(p, text),
      update: (p, change) => updateVaultText(vaultAdapter, p, change),
      rename: async (p, stem) => {
        const result = await renameToName({ adapter: vaultAdapter, queryService: queryService ?? null, oldPath: p, newName: stem, isFolder: false });
        if (!result.ok) throw new Error(result.reason);
        let followUpError = result.followUpError;
        if (indexer) {
          await reindexAfterRename(indexer, { oldPath: p, newPath: result.newPath, isFolder: false, changedPaths: result.changedPaths })
            .catch((e) => { followUpError ??= errorText(e); });
        }
        notifyFileOps([{ type: "move", from: p, to: result.newPath }]);
        if (followUpError) toast.warning(t("dialogs.movedWithFollowUpError", { name: moveItemName(result.newPath), error: followUpError }));
        else if (result.linkUpdateFailed) toast.warning(t("dialogs.renameLinksFailed"));
        return result.newPath;
      },
    };
  }, [vaultAdapter, queryService, indexer, t]);
  // This device's record of open drafts (E15): what a closed or killed app
  // left behind is finished before the next entry is planned.
  const draftLedger = useMemo(() => (vaultPath ? pinboardDraftLedger(vaultPath) : undefined), [vaultPath]);

  /**
   * Opens "New entry": the draft is written into the target folder NOW (an
   * editor needs a file — images land beside the note), with the template's
   * body (its questions first), the board's active labels and the view's
   * filters. Without a decided folder the folder question comes first, on
   * this shell and on the phone alike.
   */
  const openPinboardEntry = async (template: string | null, cfg: any = dbConfig, answeredFolder?: string) => {
    if (!cfg || !vaultAdapter || !vaultPath || !entryFiles || newItemBusy || entryDraft) return;
    setNewItemBusy(true);
    try {
      const view = cfg?.views?.[activeViewIndex] ?? {};
      const viewKey = `${cacheKey}#${viewStateName(cfg?.views?.[activeViewIndex], activeViewIndex)}`;
      const plan = await planPinboardEntry(entryFiles, {
        config: cfg,
        viewIndex: activeViewIndex,
        activeLabels: cache?.session(viewKey).labels ?? [],
        labelProperty: pinboardLabelProperty(view),
        folder: answeredFolder,
        noteType: await getConfiguredNoteType(vaultPath),
        now: new Date(),
        extraPrefills: await scopePrefills(),
        getInput: cells.getColumnInput,
        ledger: draftLedger,
        template: template
          ? async ({ title, folder }) => {
              let raw: string;
              try {
                raw = await vaultAdapter.readTextFile(await checkedContentPath(template, (f) => vaultAdapter.listDir(f, false)));
              } catch (e) {
                console.warn("[BaseViewer] reading the template failed — the entry starts empty", template, e);
                return undefined;
              }
              const answered = await applyTemplateInteractive(
                raw,
                { title, now: new Date(), folder, vaultPath },
                t("database.templateAnswersTitle", { defaultValue: "Angaben für die Vorlage" }),
              );
              return answered ? { text: answered.text, caret: answered.cursor } : null;
            }
          : undefined,
      });
      if (plan.status === "ask-folder") {
        setFolderDialog({ mode: plan.mode, pendingTemplate: template, pendingEntry: true });
        return;
      }
      if (plan.status !== "ready") return; // the template's questions were cancelled
      const draft = plan.draft;
      if (indexer) await applyIndexChanges(indexer, { added: [draft.path] }).catch(() => {});
      notifyFileOps([{ type: "create", path: draft.path }]);
      setEntryDraft(draft);
    } catch (e) {
      console.error("[BaseViewer] opening a new pinboard entry failed", e);
      toast.error(errorText(e));
    } finally {
      setNewItemBusy(false);
    }
  };

  /** The entry window closed: refresh, link the host, say so when the name was taken. */
  const onPinboardEntryDone = (result: PinboardEntryResult) => {
    setEntryDraft(null);
    const path = result.outcome === "kept" ? result.path : null;
    void (async () => {
      // `linkHostTo` says so itself when the host note refuses the link.
      const hostLinked = path
        ? await linkHostTo(path).catch((e) => {
            console.error("[BaseViewer] linking the new entry to its host failed", e);
            return false;
          })
        : false;
      if (indexer && path) await applyIndexChanges(indexer, { added: hostLinked && hostPath ? [path, hostPath] : [path] }).catch(() => {});
      if (path) window.dispatchEvent(new CustomEvent("plainva-note-saved", { detail: { path } }));
      triggerFileTreeUpdate();
      // Detached-root embeds don't see the fileTreeVersion bump — refresh locally.
      setRefreshTick((n) => n + 1);
    })();
    if (result.renameFailed) toast.warning(t("pinboard.entryRenameFailed"));
  };

  const confirmFolderDialog = async (folder: string) => {
    const dlg = folderDialog;
    if (!dlg || !dbConfig || !vaultAdapter) return;
    setFolderDialog(null);
    const clean = trimChars(folder, "/").trim();
    if (!clean) return;
    // The folder must exist before a note can land in it; an already existing
    // folder counts as success (same contract as the source editor).
    try {
      await vaultAdapter.createDir(clean);
    } catch {
      if (!(await vaultAdapter.exists(clean).catch(() => false))) {
        // Said, as the phone says it (finding 2026-10-21): the dialog closed
        // and nothing happened.
        console.error("[BaseViewer] creating the storage folder failed", clean);
        toast.error(t("database.createFolderFailed"));
        return;
      }
    }
    // The one shared rule (Build-91 feedback, P2): the folder becomes the
    // source when the base had none, a tag-sourced base keeps its tags.
    const nc = applyNewItemFolder(dbConfig, clean, dlg.mode);
    if (!nc) return;
    if (!(await saveConfig(nc))) return;
    if (dlg.pendingEntry && dlg.pendingTemplate !== undefined) {
      await openPinboardEntry(dlg.pendingTemplate, nc, clean);
      return;
    }
    if (dlg.pendingTemplate !== undefined) {
      await doCreateItem(nc, clean, resolveNewItemTarget(nc).inheritTags, dlg.pendingTemplate);
    }
  };

  const setDefaultTemplate = (path: string | null) => {
    if (!dbConfig) return;
    const nc = JSON.parse(JSON.stringify(dbConfig));
    if (path) nc.newItemTemplate = path;
    else delete nc.newItemTemplate;
    void saveConfig(nc);
  };

  // Stable identity: the dropdown re-loads the list each time it opens. The
  // scoped variant reads each template's plainva.templateFor so the menu can
  // group by assignment (plan Vorlagen-Datenbank-Zuordnung P2).
  const loadTemplatesForMenu = useCallback(async () => {
    if (!vaultPath) return { folder: "Templates", items: [] };
    const folder = await getTemplateFolder(vaultPath);
    if (!vaultAdapter) return { folder, items: [] };
    return { folder, items: await listTemplatesScoped(vaultAdapter, folder) };
  }, [vaultAdapter, vaultPath]);

  // Quick-assign toggle in the dropdown (plan D3): writes/removes ONE wiki
  // link in the template's plainva.templateFor — same data the "target
  // databases" dialog on the template edits.
  const toggleTemplateAssignment = useCallback(
    async (templatePath: string, assign: boolean) => {
      if (!vaultAdapter) return;
      try {
        // What the link is written as is asked first; the change itself runs on the template's text alone.
        const paths = assign && queryService
          ? (await queryService.db.query<{ path: string }>(`SELECT path FROM files`)).map((r) => r.path)
          : [];
        const update = await updateVaultText(vaultAdapter, templatePath, (content) => {
          const result = assign ? addTemplateForAssignment(content, activePath, paths) : removeTemplateForAssignment(content, activePath);
          return result.changed ? result.content : null;
        });
        if (!update.changed) return;
        if (indexer) await applyIndexChanges(indexer, { added: [templatePath] }).catch(() => {});
      } catch (e) {
        // Said, not only logged (finding 2026-10-12). The menu reads the
        // templates again after this, so it shows what the template holds.
        console.error("[BaseViewer] toggling template assignment failed", e);
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      }
    },
    [vaultAdapter, queryService, indexer, activePath, t]
  );

  // "Neue Vorlage erstellen": a fresh OKF note in the vault's template folder,
  // opened as a regular tab for editing (not the peek — templates are edited,
  // not filled in). Created from THIS database, it starts assigned to it (P3).
  const createTemplate = async () => {
    if (!vaultAdapter || !vaultPath) return;
    try {
      const { createNewTemplate } = await loadPart(() => import("../services/templateActions"));
      const rows = queryService
        ? await queryService.db.query<{ path: string }>(`SELECT path FROM files`)
        : [];
      const path = await createNewTemplate(vaultAdapter, vaultPath, t("database.newTemplateName", "Neue Vorlage"), {
        basePath: activePath,
        allFilePaths: rows.map((r) => r.path),
      });
      if (indexer) applyIndexChanges(indexer, { added: [path] }).then(() => triggerFileTreeUpdate()).catch(() => {});
      onOpenPath?.(path, true);
    } catch (e) {
      // Said with its reason (Sammelplan § 3.134 no. 3), as the phone says it.
      console.error("[BaseViewer] creating a template failed", e);
      toast.error(t("writeFailed.newTemplate", { reason: errorText(e) }));
    }
  };

  // Add a new property as a schema-only column (decision F1): it becomes a
  // column of the active view immediately, but no note is written until a cell
  // value is actually set.
  const addProperty = (rawName: string, input: string) => {
    const name = rawName.trim();
    if (!name || !dbConfig) return;
    if (name.startsWith("file.") || name.startsWith("formula.") || availableColumns.includes(name)) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    newConfig.columns[name] = input && input !== "text" ? { input } : {};
    const views = [...ensureViews(newConfig)];
    const i = clampIdx(views);
    const baseOrder: string[] = Array.isArray(views[i].order) && views[i].order.length > 0 ? views[i].order : visibleColumns;
    views[i] = { ...views[i], order: [...baseOrder.filter((c: string) => c !== name), name] };
    newConfig.views = views;
    setVisibleColumns((prev) => (prev.includes(name) ? prev : [...prev, name]));
    void saveConfig(newConfig);
    // A fresh relation needs its target/cardinality/show-on right away — open
    // the column editor for it (Notion opens the relation config on create too).
    if (input === "relation") setEditingColumn(name);
  };

  useEffect(() => {
    let isMounted = true;
    getSettingsStore().then(store => {
      if (!isMounted) return;
      void store.get<boolean>(SHOW_COMPATIBILITY_WARNING_KEY).then(show => {
        if (show !== undefined && show !== null) setShowCompatWarning(show);
      });
      if (vaultPath) {
        void store.get<boolean>(extendedDatabasesKey(vaultPath)).then(ext => {
          if (ext !== undefined && ext !== null) setExtendedDbEnabled(ext);
        });
      }
    }).catch(console.error);
    return () => { isMounted = false; };
  }, [vaultPath]);

  useEffect(() => {
    if (!vaultAdapter || !activePath) return;

    let isMounted = true;
    setIsLoading(!snapshot);
    setError(null);

    vaultAdapter.readTextFile(activePath)
      .then(async text => {
        if (!isMounted) return;
        setContent(text);
        // What the index knows about this file now, for when it vanishes
        // while open: by then the watcher has removed the row (issue 110).
        rememberFile();

        // Reconcile the recorded local hash with the content we just loaded (the Editor
        // does the same on open). Without this, a stale local_sha256 from an earlier
        // session makes the next saveConfig look like an external modification and spawns
        // a spurious .CONFLICT on every edit of this .base file.
        if (vaultAdapter.acknowledgeExternalUpdate) {
          await vaultAdapter.acknowledgeExternalUpdate(activePath).catch(console.error);
        }

        // An empty file is a database without views, as the phone reads it:
        // what was shown before it was emptied is no base for a change (B20 —
        // every change would be measured against views the file lost).
        if (!text) {
          setDbConfig(loadBaseConfigText(text));
          setDbData([]);
        }
        if (text && queryService) {
          try {
            // Per-view filters: distribute any legacy file-level property rules
            // into each view in-memory (idempotent). config.filters keeps only
            // folder/tag sources; the per-view form persists on the next save.
            const config = loadBaseConfigText(text);
            setDbConfig(config);
            // Restore the last active view of this file (P6). Embedded bases keep
            // their own explicit view; the sync effect skips this programmatic
            // index change because everything below already applies the view.
            const storedView = embedded ? null : getLastActiveView(vaultPath, activePath);
            const initialViewIndex = resolveViewIndex(config.views, storedView);
            if (initialViewIndex !== 0) {
              suppressViewSyncRef.current = true;
              setActiveViewIndex(initialViewIndex);
            }
            const data = await queryForActiveView(config, initialViewIndex);
            if (isMounted) {
              setDbData(data);

              // Determine columns dynamically
              const allKeys = new Set<string>();
              const keyCounts: Record<string, number> = {};
              data.forEach(row => {
                Object.keys(row).forEach(k => {
                  allKeys.add(k);
                  keyCounts[k] = (keyCounts[k] || 0) + 1;
                });
              });

              const totalRows = data.length;
              const common = Array.from(allKeys).filter(k => keyCounts[k] === totalRows && !k.startsWith('file.'));

              const view = config.views?.[initialViewIndex] ?? config.views?.[0];
              if (view) {
                setCurrentViewType(view.type || "table");
                const savedOrder = view.order || [];
                if (savedOrder.length > 0) {
                  setVisibleColumns(savedOrder.map((c: string) => c.replace(/^note\./, '')));
                } else {
                  setVisibleColumns(['file.name', ...common]);
                }
                if (view.groupBy != null) setBoardGroupBy(view.groupBy);
                if (view.coverImage != null) setCoverImageProperty(view.coverImage);
              } else {
                setVisibleColumns(['file.name', ...common]);
              }
            }
          } catch (e: any) {
            console.error("Failed to parse or query base database:", e);
            // errorText, not e.message: a failure from the Tauri boundary is a
            // bare string, and `.message` on it renders as nothing at all.
            if (isMounted) setError(t("database.failedRender", "Failed to render database: {{message}}", { message: errorText(e) }));
          }
        }

        if (isMounted) setIsLoading(false);
      })
      .catch(e => {
        if (isMounted) {
          setError(e.message || t("database.failedLoad", "Failed to load base file"));
          setIsLoading(false);
          // Moved or deleted outside Plainva? Looked for before the error
          // stands (issue 110, E9); a file that is there after all keeps it.
          lookForFile();
        }
      });

    return () => { isMounted = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultAdapter, queryService, activePath, t, reloadTick]);

  // Remember the active view per file (P6) — app-side, never written to the .base.
  useEffect(() => {
    if (embedded || !dbConfig?.views?.length) return;
    const idx = Math.max(0, Math.min(activeViewIndex, dbConfig.views.length - 1));
    setLastActiveView(vaultPath, activePath, viewStateName(dbConfig.views[idx], idx));
  }, [embedded, vaultPath, activePath, activeViewIndex, dbConfig]);

  // Answers whether the database was written. A write that fails is said
  // (finding 2026-10-12): it went to the console, the phone announced a retry
  // that nothing makes, and the views went on showing a database no file held —
  // so they go back to the database they showed, unless something else changed
  // it since. `park: false` is for a change other files follow (a property
  // renamed or removed across the notes, a relation's other database): it is
  // not kept for a file that has moved, because what follows it would not wait.
  // `views` says what the change did to the list of views (added, removed or
  // moved one); a change that says nothing kept them where they were.
  const saveConfig = async (newConfig: any, { park = true, shown, views: viewsChange }: { park?: boolean; shown?: any; views?: ViewsChange } = {}): Promise<boolean> => {
    if (!vaultAdapter) return false;
    const newText = serializeBaseConfig(newConfig);
    // What `newConfig` was made from: the database as shown, unless the caller read the file anew.
    const shownConfig = shown ?? dbConfig;
    const lineage = lineageBetween(shownConfig, newConfig, viewsChange);
    const shownText = content;
    const save = ++saveTurn.current;
    let saved = newConfig;
    let savedViewIndex = activeViewIndex;
    try {
      // Optimistic UI update to prevent stuck screens
      setContent(newText);
      setDbConfig(newConfig);

      // Never to a place the file has left (issue 110, E9): a database moved
      // or deleted outside Plainva would come back here as a duplicate or a
      // deletion undone.
      await assertFileStillThere(vaultAdapter, activePath);
      // Onto the file as it lies there (finding B20): what this view changed
      // against the config it showed is set on the file's current config, so a
      // change another device or window made meanwhile stays.
      const written = await writeBaseConfigChange(vaultAdapter, activePath, shownConfig, newConfig, { lineage });
      if (written.config !== newConfig) {
        setDbConfig((shown: any) => (shown === newConfig ? written.config : shown));
        setContent((shown) => (shown === newText ? written.update.text : shown));
        saved = written.config;
        // The active view follows its view, not its place: the file may have moved, added or removed views.
        const placeOf = (i: number) => (written.placeOf[i] >= 0 ? written.placeOf[i] : i);
        savedViewIndex = placeOf(activeViewIndex);
        setActiveViewIndex((i) => placeOf(i));
      }
    } catch (e: any) {
      const moved = isFileNotFound(e) && !embedded;
      if (moved && park) {
        // The change stays here and goes with the file once it is found —
        // measured from what was shown before the first change that waits.
        setPendingConfig((waiting) => ({
          shown: waiting ? waiting.shown : shownConfig,
          next: newConfig,
          lineage: waiting ? composeLineage(waiting.lineage, lineage) : lineage,
        }));
        lookForFile();
        return false;
      }
      setDbConfig((shown: any) => (shown === newConfig ? shownConfig : shown));
      setContent((shown) => (shown === newText ? shownText : shown));
      // What the caller set ahead of the save - the columns shown, the view
      // type, the grouping, the cover - goes back with it, unless a later
      // save changed the view since (Sammelplan 3.71 no. 5): it stayed, and
      // the next save that landed wrote it along.
      if (save === saveTurn.current && shownConfig) showViewLayout(shownConfig, activeViewIndex);
      if (moved) lookForFile();
      // The view it changed is gone from the file: what the file holds now is shown.
      if (e instanceof BaseConfigChangeRefusedError) setReloadTick((n) => n + 1);
      console.error("Failed to save database config", e);
      // With its reason (Sammelplan 3.87 no. 1): an open conflict is named as one.
      toast.error(t("writeFailed.databaseSave", { reason: errorText(e) }));
      return false;
    }
    setPendingConfig(null);
    if (indexer) void applyIndexChanges(indexer, { added: [activePath] }).then(rememberFile, () => {});

    // Re-query with new config. The database is written by now: a query that
    // fails is no failed save.
    if (queryService) {
      try {
        const data = await queryForActiveView(saved, savedViewIndex);
        setDbData(data);
      } catch (e) {
        console.error("Failed to query the database after saving its config", e);
      }
    }
    return true;
  };

  /** "Save here again": the reader brings the database back where it was, with the waiting change. */
  const restoreHere = async () => {
    if (!vaultAdapter || pendingConfig === null) return;
    try {
      // The plain write where the file is gone, on purpose: the config save
      // refuses to recreate a vanished file; this is the reader saying it
      // should. Where a file stands there again, the change goes onto it as
      // it lies there (B20).
      if (await vaultAdapter.exists(activePath)) await writeBaseConfigChange(vaultAdapter, activePath, pendingConfig.shown, pendingConfig.next, { lineage: pendingConfig.lineage });
      else await vaultAdapter.writeTextFile(activePath, serializeBaseConfig(pendingConfig.next));
      if (indexer) await applyIndexChanges(indexer, { added: [activePath] }).catch(() => {});
    } catch (e) {
      console.error("[BaseViewer] saving the database back failed", e);
      toast.error(t("editor.saveFailed"));
      return;
    }
    setPendingConfig(null);
    missing.clear();
    triggerFileTreeUpdate();
    setReloadTick((n) => n + 1);
  };

  const toggleColumn = (col: string) => {
    let newCols;
    if (visibleColumns.includes(col)) {
      newCols = visibleColumns.filter(c => c !== col);
    } else {
      newCols = [...visibleColumns, col];
    }
    setVisibleColumns(newCols);

    if (dbConfig) {
      const views = [...ensureViews(dbConfig)];
      const i = clampIdx(views);
      views[i] = { ...views[i], order: newCols };
      void saveConfig({ ...dbConfig, views });
    }
  };

  const setViewType = (type: string) => {
    // Every Plainva-only view type (board/calendar/timeline/graph/pinboard)
    // serializes as `type: table` + `plainva.render`, so it must show the
    // Obsidian-compatibility hint — not just board/calendar/timeline
    // (maintainer 2026-07-18: the hint was missing for graph and pinboard).
    if (EXTENDED_TYPES.includes(type)) {
      if (!extendedDbEnabled) return;

      let missingType = null;
      let viewDisplayName = "";
      if (type === "board") {
        // Groupable: select columns AND owning relations (P11, Notion board-by-relation).
        const hasSelectField = dbConfig?.columns && !Array.isArray(dbConfig.columns) &&
          Object.values(dbConfig.columns).some((c: any) => c.input === "select" || ((c.input === "relation" || c.input === "link") && !c.reverseOf));
        if (!hasSelectField) {
          const statusCol = availableColumns.find(c => c.toLowerCase() === "status");
          if (statusCol) {
            void applyRequirement(statusCol, false, "select", type);
            return;
          }
          missingType = "select";
          viewDisplayName = t("database.viewBoard", "Board");
        }
      } else if (type === "calendar" || type === "timeline") {
        // A configured date field (persisted as views[0].dateField) counts even if the
        // column itself is not typed yet — otherwise the dialog re-prompts on every switch.
        const hasDate = !!getDateProperty();
        if (!hasDate) {
          const dateCol = availableColumns.find(c => ["date", "datum", "created", "deadline", "start"].includes(c.toLowerCase()));
          if (dateCol) {
            void applyRequirement(dateCol, false, "date", type);
            return;
          }
          missingType = "date";
          viewDisplayName = type === "calendar" ? "Calendar" : "Timeline";
        }
      }

      if (missingType) {
        setMissingReqCheck({ viewName: viewDisplayName, requiredType: missingType, targetViewType: type });
        return;
      }

      if (showCompatWarning) {
        setPendingViewType(type);
        return;
      }
    }
    commitSetViewType(type);
  };

  // What the loops over many notes say when some could not be written: one
  // message with both counts. Each of them used to log the note to the console
  // and then show every row as changed (finding 2026-10-09).
  // A note that was gone when its turn came is skipped, not failed (decision E20).
  const reportRewrite = (result: { written: string[]; failed: { path: string; message: string }[]; skipped: string[] }, what: string) => {
    for (const failure of result.failed) console.error(what, failure.path, failure.message);
    sayRewriteOutcome(result, toast);
  };

  // Writes a property (empty) into the notes that lack it and answers which
  // ones got it. A note that turns out to hold a value there — the index was
  // behind — keeps it.
  // The loop is the phone's too (`fillMissingProperty`).
  const fillPropertyIn = async (adapter: NonNullable<typeof vaultAdapter>, paths: string[], col: string): Promise<string[]> => {
    const result = await fillMissingProperty(adapter, paths, col);
    reportRewrite(result, "Failed to add property to file");
    return result.written;
  };

  const applyRequirement = async (selectedColumn: string, isNew: boolean, requiredType: string, targetViewType: string, dateInput?: "date" | "datetime") => {
    const newConfig = dbConfig ? JSON.parse(JSON.stringify(dbConfig)) : {};
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};

    const resolvedInput = requiredType.includes("date") ? (dateInput || "date") : "select";
    newConfig.columns[selectedColumn] = {
      ...newConfig.columns[selectedColumn],
      input: resolvedInput
    };

    // Persist the chosen field as the active date field for calendar/timeline so it is
    // remembered in the .base and does not have to be re-selected every time.
    if (targetViewType === "calendar" || targetViewType === "timeline") {
      if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: targetViewType }];
      const i = Math.min(activeViewIndex, newConfig.views.length - 1);
      newConfig.views[i] = { ...newConfig.views[i], dateField: selectedColumn };
    }

    if (isNew) {
      // Update all markdown files to include the new property
      if (vaultAdapter) {
        // Run asynchronously so we don't block the UI
        setTimeout(() => {
          void fillPropertyIn(vaultAdapter, notesMissingProperty(dbData, selectedColumn), selectedColumn);
        }, 0);
      }
    }

    if (targetViewType === "board") {
      setBoardGroupBy(selectedColumn);
    }

    if (showCompatWarning) {
      await saveConfig(newConfig);
      setPendingViewType(targetViewType);
    } else {
      commitSetViewType(targetViewType, newConfig);
    }
  };

  const handleMissingRequirementConfirm = async (selectedColumn: string, isNew: boolean, dateType?: "date" | "datetime") => {
    if (!missingReqCheck) return;
    const req = missingReqCheck;
    setMissingReqCheck(null); // Prevent double clicks
    await applyRequirement(selectedColumn, isNew, req.requiredType, req.targetViewType, dateType);
  };

  const commitSetViewType = (type: string, overrideConfig?: any) => {
    setCurrentViewType(type);
    const configToUse = overrideConfig || dbConfig;
    if (configToUse) {
      const newConfig = JSON.parse(JSON.stringify(configToUse));
      if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{}];
      const i = Math.min(activeViewIndex, newConfig.views.length - 1);
      newConfig.views[i] = { ...newConfig.views[i], type };
      void saveConfig(newConfig);
    }
  };

  // --- Sort rules (rows in the config panel, plan W2/P9). The rule order IS the
  // priority; all rules feed the query's stable multi-level sort. ---
  const currentSortRules = (): { property: string; direction: "ASC" | "DESC" }[] => {
    const raw = dbConfig?.views?.[activeViewIndex]?.sort;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((s: any) => s && typeof s === "object" && (s.property ?? s.field))
      .map((s: any) => ({ property: String(s.property ?? s.field), direction: s.direction === "DESC" ? "DESC" as const : "ASC" as const }));
  };

  const setSortRules = (rules: { property: string; direction: "ASC" | "DESC" }[]) => {
    if (!dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: currentViewType }];
    const i = Math.min(activeViewIndex, newConfig.views.length - 1);
    if (rules.length > 0) newConfig.views[i].sort = rules.map((r) => ({ property: r.property, direction: r.direction }));
    else delete newConfig.views[i].sort;
    void saveConfig(newConfig);
  };

  // Table header sort: clicking a header makes that column the PRIMARY rule and
  // toggles its direction; the remaining rules keep their relative order.
  const getSortState = (col: string): "ASC" | "DESC" | null => {
    const s = dbConfig?.views?.[activeViewIndex]?.sort?.[0];
    const p = s ? (s.property ?? s.field) : null;
    if (p !== col) return null;
    return s.direction === "DESC" ? "DESC" : "ASC";
  };
  const toggleHeaderSort = (col: string) => {
    if (!dbConfig) return;
    const dir = getSortState(col) === "ASC" ? "DESC" : "ASC";
    const rest = currentSortRules().filter((r) => r.property !== col);
    setSortRules([{ property: col, direction: dir }, ...rest]);
  };

  // Explicit bulk materialization of a schema-only property (decision F1): the
  // user confirms, then the property is written (empty) into every shown note
  // that lacks it. Never triggered implicitly.
  const materializeColumn = async (col: string) => {
    if (!vaultAdapter) return;
    const missing = notesMissingProperty(dbData, col);
    if (missing.length === 0) return;
    const ok = await appConfirm({
      title: t("common.confirm", { defaultValue: "Bestätigen" }),
      message: t("database.confirmFillMissing", "Die Eigenschaft \"{{column}}\" wird (leer) in {{count}} Dateien eingetragen. Fortfahren?", { column: col, count: missing.length }),
      kind: "warning",
    });
    if (!ok) return;
    const written = new Set(await fillPropertyIn(vaultAdapter, missing, col));
    // Reflect the new (empty) values right away — the re-index lags the writes.
    // Only in the notes that got one: the others still lack the property.
    setDbData((prev) => prev.map((r) => (r[col] === undefined && written.has(String(r["file.path"])) ? { ...r, [col]: "" } : r)));
  };

  // Rename a property from this base (Base-UX2 follow-up): move every config
  // reference to the new name AND rename the frontmatter key in all notes the
  // SOURCE matches (property filters stripped — hidden rows must not keep the
  // stale key). The key rename is surgical, so position/comments survive.
  // While the files are being rewritten, a blocking progress overlay shows the
  // counter — and prevents a second rename from interleaving with the first
  // (two concurrent loops over the same files would lose updates).
  //
  // Checked first (finding 2026-10-09, `renamePropertyAcrossNotes`): where a
  // note cannot take the new name, nothing starts — the question is not asked,
  // the database keeps its name, no note is written — and one message names
  // the notes. Each note that failed used to be logged to the console while
  // every row was shown as renamed, under a database already rewritten. A
  // write that fails during the run is counted, as the other loops count.
  // Answers whether the property carries its new name now.
  const [renameProgress, setRenameProgress] = useState<{ oldName: string; newName: string; done: number; total: number } | null>(null);
  const renameBusyRef = useRef(false);
  const renameColumn = async (oldName: string, newName: string, schema: any): Promise<boolean> => {
    if (!vaultAdapter || !dbConfig || renameBusyRef.current) return false;
    // A computed column — the links back of a relation, whose values live in
    // OTHER notes' owning property, or a rollup over one — is stored in no
    // note: only this config changes; no note is touched, no confirm/progress
    // needed. A rollup went through the notes (finding 2026-10-21): the index
    // fills it on every row, so every note was asked and could stop it.
    const computed = dbConfig.columns && !Array.isArray(dbConfig.columns) ? computedFieldKind(oldName, dbConfig.columns[oldName]) : null;
    if (computed === "reverse" || computed === "rollup") {
      if (!(await saveConfig(renamePropertyInConfig(dbConfig, oldName, newName, schema)))) return false;
      setDbData((prev) => prev.map((r) => {
        if (r[oldName] === undefined) return r;
        const nr = { ...r, [newName]: r[oldName] };
        delete nr[oldName];
        return nr;
      }));
      setVisibleColumns((prev) => prev.map((c) => (c === oldName ? newName : c)));
      return true;
    }
    renameBusyRef.current = true;
    try {
      const affected = await notesCarryingProperty(queryService, dbConfig, oldName, dbData);
      // A self-relation's reverse column lives in THIS base (e.g. sub-items),
      // so retarget its reverseOf pointer here too — the sibling-base loop
      // below skips activePath. renamePropertyInConfig already carried the
      // view's subItemsProperty across, so the nesting keeps working.
      let renamed = renamePropertyInConfig(dbConfig, oldName, newName, schema);
      renamed = retargetReverseColumns(renamed, activePath, oldName, newName) ?? renamed;
      const outcome = await renamePropertyAcrossNotes({
        adapter: vaultAdapter,
        paths: affected,
        oldName,
        newName,
        confirm: affected.length === 0 ? undefined : () => appConfirm({
          title: t("common.confirm", { defaultValue: "Bestätigen" }),
          message: t("database.confirmRenameProperty", "Die Eigenschaft \"{{old}}\" wird in {{count}} Dateien in \"{{new}}\" umbenannt. Fortfahren?", { old: oldName, new: newName, count: affected.length }),
          kind: "warning",
        }),
        saveConfig: async () => {
          setRenameProgress({ oldName, newName, done: 0, total: affected.length });
          // A database that could not be saved has said so; its notes stay.
          if (!(await saveConfig(renamed, { park: false }))) throw new ColumnChangeNotDone();
        },
        onProgress: (done, total) => setRenameProgress({ oldName, newName, done, total }),
      });
      if (outcome.status === "refused") {
        toast.error(renameRefusedText(oldName, outcome.refused));
        return false;
      }
      if (outcome.status === "cancelled") return false;
      reportRewrite(outcome.result, "Failed to rename property in");
      // Reflect immediately — the re-index lags the file writes. Only in the
      // notes that were renamed: another one still holds what it held.
      const written = new Set(outcome.result.written);
      setDbData((prev) => prev.map((r) => {
        if (r[oldName] === undefined || !written.has(String(r["file.path"]))) return r;
        const nr = { ...r, [newName]: r[oldName] };
        delete nr[oldName];
        return nr;
      }));
      setVisibleColumns((prev) => prev.map((c) => (c === oldName ? newName : c)));
      if (boardGroupBy === oldName) setBoardGroupBy(newName);
      if (coverImageProperty === oldName) setCoverImageProperty(newName);
      // Repair reverseOf pointers in sibling bases: their computed reverse
      // columns must follow the owning property's new name (P8).
      if (queryService) {
        try {
          const basePaths = await queryService.listBaseFilePaths();
          for (const p of basePaths) {
            if (p === activePath) continue;
            await writeReverseColumnChange(vaultAdapter, p, (cfg) =>
              retargetReverseColumns(cfg, activePath, oldName, newName)
            );
          }
        } catch (e) {
          // The column is renamed here; a sibling database still points at the old
          // name, and its reverse column stays empty until it is repaired.
          reportVisible("base:reverse-rename", e, t("writeFailed.databaseSave", { reason: errorText(e) }));
        }
      }
      return true;
    } catch (e) {
      if (e instanceof ColumnChangeNotDone) return false;
      throw e;
    } finally {
      renameBusyRef.current = false;
      setRenameProgress(null);
    }
  };

  // --- Delete property (plan Base-Neu P11/P12) -----------------------------
  // The column editor's "Eigenschaft löschen" opens a confirmation: the config
  // is cleaned everywhere (schema, views, filters, raw entry), an owning
  // relation takes its reverse column in the target base along, and the
  // checkbox (default ON) also strips the frontmatter key from the source's
  // notes — same scope, busy-latch and progress pattern as the rename.
  const [deleteColumnAsk, setDeleteColumnAsk] = useState<null | {
    column: string;
    affected: number;
    isReverse: boolean;
    reverseInTarget: { base: string; name: string } | null;
  }>(null);
  const [deleteProgress, setDeleteProgress] = useState<{ column: string; done: number; total: number } | null>(null);

  const openDeleteColumn = async (column: string) => {
    if (!dbConfig || !vaultAdapter) return;
    const schema = dbConfig.columns && !Array.isArray(dbConfig.columns) ? dbConfig.columns[column] : undefined;
    const isReverse = !!schema?.reverseOf;
    const affected = isReverse ? 0 : (await notesCarryingProperty(queryService, dbConfig, column, dbData)).length;
    let reverseInTarget: { base: string; name: string } | null = null;
    if (!isReverse && schema?.input === "relation" && schema.relationBase) {
      try {
        const targetCfg = schema.relationBase === activePath
          ? dbConfig
          : parseBaseConfig(await vaultAdapter.readTextFile(schema.relationBase));
        const revName = findReverseColumn(targetCfg, activePath, column);
        if (revName) reverseInTarget = { base: schema.relationBase, name: revName };
      } catch {
        /* target unreadable — nothing to clean there */
      }
    }
    setDeleteColumnAsk({ column, affected, isReverse, reverseInTarget });
  };

  const performDeleteColumn = async (ask: NonNullable<typeof deleteColumnAsk>, cleanupFrontmatter: boolean) => {
    if (!dbConfig || !vaultAdapter || renameBusyRef.current) return;
    const { column } = ask;
    setDeleteColumnAsk(null);
    renameBusyRef.current = true; // shared latch: rename and delete both rewrite many files
    try {
      // 1. This base's config; a self-target reverse column folds into the same save.
      let nc = deletePropertyFromConfig(dbConfig, column);
      if (ask.reverseInTarget && ask.reverseInTarget.base === activePath) {
        nc = removeReverseColumnFromConfig(nc, ask.reverseInTarget.name);
      }
      // A database that could not be saved keeps the column, and so do its
      // notes: the values were taken out of them all the same (finding
      // 2026-10-21), and after a reload the column came back empty.
      if (!(await saveConfig(nc, { park: false }))) return;
      // 2. Reverse column in ANOTHER base via the single cross-file writer.
      if (ask.reverseInTarget && ask.reverseInTarget.base !== activePath) {
        try {
          await writeReverseColumnChange(vaultAdapter, ask.reverseInTarget.base, (cfg) => {
            const rev = findReverseColumn(cfg, activePath, column);
            return rev ? removeReverseColumnFromConfig(cfg, rev) : null;
          });
        } catch (e) {
          // The column is gone here and the person was told the reverse column goes
          // with it: the other database keeps it, so this is said.
          reportVisible("base:reverse-delete", e, t("writeFailed.databaseSave", { reason: errorText(e) }));
        }
      }
      // 3. Frontmatter cleanup over the source scope (checkbox, default ON).
      //    Not checked first, unlike the rename: a note that cannot be written
      //    keeps a key this database no longer shows, and that is no reason to
      //    keep the column. One message counts them (finding 2026-10-09: each
      //    was logged to the console, and every row was shown as cleaned).
      const kept = new Set<string>();
      if (cleanupFrontmatter && !ask.isReverse) {
        const affected = await notesCarryingProperty(queryService, dbConfig, column, dbData);
        setDeleteProgress({ column, done: 0, total: affected.length });
        const result = await removePropertyAcrossNotes(vaultAdapter, affected, column, {
          onProgress: (done, total) => setDeleteProgress({ column, done, total }),
        });
        reportRewrite(result, "Failed to remove property from");
        for (const failure of result.failed) kept.add(failure.path);
      }
      // 4. Reflect immediately — the re-index lags the writes. A note that
      //    could not be written still holds the property; so does its row.
      setDbData((prev) => prev.map((r) => {
        if (r[column] === undefined || kept.has(String(r["file.path"]))) return r;
        const nr = { ...r };
        delete nr[column];
        return nr;
      }));
      setVisibleColumns((prev) => prev.filter((c) => c !== column));
      if (boardGroupBy === column) setBoardGroupBy(null);
      if (coverImageProperty === column) setCoverImageProperty(null);
    } finally {
      renameBusyRef.current = false;
      setDeleteProgress(null);
    }
  };

  // "Auf Ziel anzeigen" (P8, Notion "Show on related database"): create/remove
  // the computed reverse column in the TARGET base. A self-target folds into
  // the config we are about to save (one write); other bases go through the
  // single cross-file writer, whose plainva-external-update event reloads any
  // open viewer of that file.
  const handleColumnEditorSave = async (column: string, s: any, newName?: string, reverseIntent?: ReverseIntent) => {
    if (!vaultAdapter || !dbConfig) return;
    // A switch between "Date only" and "Date & time" rewrites the values, as
    // in the view settings of a calendar (Sammelplan § 3.71 no. 2): the notes
    // are converted under the name they carry now, before the column is saved.
    // A declined question saves nothing.
    const dateSwitch = dateInputSwitch(cells.getColumnInput(column), s?.input);
    let notConverted: Set<string> | null = null;
    if (dateSwitch) {
      notConverted = await convertDateColumnsOf([column], dateSwitch);
      if (notConverted === null) return;
    }
    // The two-file orchestration is SHARED (S21) so the phone writes the same
    // pair — which file, in which order, and the self-relation case where the
    // reverse column has to travel with the owning save.
    const write = {
      basePath: activePath,
      property: newName ?? column,
      relationBase: s?.relationBase as string | undefined,
      reverseIntent,
    };
    let ok: boolean;
    try {
      ok = await applyRelationWrite(vaultAdapter, write, async (foldIntoOwn) => {
        if (newName) {
          // A rename that did not happen — a note cannot take the new name,
          // the question was declined, the database could not be saved — ends
          // the save here: the reverse column would otherwise be written into
          // the target base under a name this property does not carry.
          if (!(await renameColumn(column, newName, s))) throw new ColumnChangeNotDone();
          if (foldIntoOwn) {
            // renameColumn already saved — fold into the freshly written file.
            const cfg = loadBaseConfigText(await vaultAdapter.readTextFile(activePath));
            await saveConfig(foldIntoOwn(cfg), { shown: cfg });
          }
          return;
        }
        let nc = { ...dbConfig };
        if (!nc.columns || Array.isArray(nc.columns)) nc.columns = {};
        nc.columns = { ...nc.columns, [column]: s };
        if (foldIntoOwn) nc = foldIntoOwn(nc);
        // The other database of a relation follows this one: not written for
        // a database whose own save did not land.
        if (!(await saveConfig(nc, { park: !reverseIntent }))) throw new ColumnChangeNotDone();
      });
    } catch (e) {
      if (e instanceof ColumnChangeNotDone) return;
      throw e;
    }
    if (!ok) console.error("[BaseViewer] applying the reverse column to the target base failed", s?.relationBase);
    if (dateSwitch && notConverted && !newName) showConvertedDates([column], dateSwitch, notConverted);
  };

  // --- Sub-items (P10, Notion model) ---------------------------------------
  // Expanded rows per file, app-side (like the active view); default collapsed.
  const [expandedSubItems, setExpandedSubItemsState] = useState<Set<string>>(new Set());
  useEffect(() => {
    setExpandedSubItemsState(new Set(getExpandedSubItems(vaultPath, activePath)));
  }, [vaultPath, activePath]);
  const toggleSubItemExpand = (path: string) => {
    setExpandedSubItemsState((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      setExpandedSubItems(vaultPath, activePath, [...next]);
      return next;
    });
  };

  // Sub-items is a database-level structure (a self-relation), not a per-view
  // toggle (maintainer 2026-07-18): derive the parent column from the WHOLE
  // config (any view that designates one) so the config toggle reads correctly
  // in every view type. Only table views render the nesting.
  const dbSubItemsParent: string | null =
    (dbConfig?.views ?? [])
      .map((v: any) => (typeof v?.subItemsProperty === "string" && v.subItemsProperty ? v.subItemsProperty : null))
      .find((p: string | null): p is string => !!p) ?? null;

  // The switch's ON path: reuse an existing self-relation as the parent
  // property (or create `parent`, limit 1), ensure the computed reverse column
  // exists, and designate it on EVERY view — one saveConfig, like Notion's
  // one-click setup. Database-global so any table view nests by it.
  const enableSubItems = () => {
    if (!dbConfig) return;
    // Auto-created columns keep stable, portable keys (`parent` / `subitems`)
    // and get a localized, paired header via displayName — no raw "parent" key
    // leaks into the header any more (naming fix).
    const { config: withCols, parentProperty } = enableSubItemsConfig(dbConfig, activePath, {
      parentItem: t("database.parentItem", "Übergeordnetes Element"),
      subItems: t("database.subItems", "Unterelemente"),
    });
    const nc = withCols;
    nc.views = ensureViews(nc).map((v: any) => ({ ...v, subItemsProperty: parentProperty }));
    void saveConfig(nc);
  };

  // OFF / property switch: the view key changes on ALL views (database-global,
  // maintainer 2026-07-18) — columns stay (removing them fully goes through the
  // regular column mechanisms, see the panel hint).
  const setSubItemsProperty = (col: string | null) => {
    if (!dbConfig) return;
    const nc = JSON.parse(JSON.stringify(dbConfig));
    nc.views = ensureViews(nc).map((v: any) => {
      const nv = { ...v };
      if (col) nv.subItemsProperty = col;
      else delete nv.subItemsProperty;
      return nv;
    });
    void saveConfig(nc);
  };

  // Per-view date display format (plan W2/P12, decision F2): default | long | iso | relative.
  const setDateFormat = (fmt: string) => {
    if (!dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: currentViewType }];
    const i = Math.min(activeViewIndex, newConfig.views.length - 1);
    if (fmt && fmt !== "default") newConfig.views[i].dateFormat = fmt;
    else delete newConfig.views[i].dateFormat;
    void saveConfig(newConfig);
  };

  // The name comes from the board's inline input (plan W6, no window.prompt).
  const handleAddBoardGroup = (rawName: string) => {
    const name = rawName.trim();
    if (!name || !boardGroupBy || !dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    if (!newConfig.columns[boardGroupBy]) newConfig.columns[boardGroupBy] = { input: "select", options: [] };
    if (!Array.isArray(newConfig.columns[boardGroupBy].options)) newConfig.columns[boardGroupBy].options = [];
    const optArray = newConfig.columns[boardGroupBy].options;
    if (!optArray.some((o: any) => o.label === name || o.value === name)) {
      optArray.push({ value: name });
      void saveConfig(newConfig);
    }
  };

  // Reorder board columns (report 2026-07-07): select/status/multiselect boards
  // reorder the group property's options (so dropdowns everywhere follow —
  // maintainer choice); relation/text boards remember a per-view layout under
  // views[i].plainva.boardColumnOrder instead.
  const handleReorderBoardColumns = (orderedKeys: string[], wholeOrder?: string[]) => {
    if (!boardGroupBy || !dbConfig) return;
    const nc = JSON.parse(JSON.stringify(dbConfig));
    const col = nc.columns && !Array.isArray(nc.columns) ? nc.columns[boardGroupBy] : undefined;
    const optKey = (o: any) => o?.label || o?.value || String(o);
    const isOptionCol = col && ["select", "status", "multiselect"].includes(col.input) && Array.isArray(col.options) && col.options.length > 0;
    // `orderedKeys` are the columns the board shows: the search in the head of
    // a database or a chip hides groups without matching cards, and those keep
    // their places (`reorderShown`) — the board used to write the shown ones
    // only, and the hidden groups' order was gone (since 0.8.4).
    if (isOptionCol) {
      const byKey = new Map<string, any>(col.options.map((o: any) => [optKey(o), o]));
      const keys = reorderShown(col.options.map(optKey), orderedKeys.filter((k) => byKey.has(k)));
      nc.columns[boardGroupBy] = { ...col, options: keys.map((k) => byKey.get(k)) };
    } else {
      if (!Array.isArray(nc.views) || nc.views.length === 0) nc.views = [{ type: currentViewType }];
      const vi = Math.min(activeViewIndex, nc.views.length - 1);
      const stored = Array.isArray(nc.views[vi]?.boardColumnOrder) ? (nc.views[vi].boardColumnOrder as unknown[]).map(String) : [];
      // A column hidden by the search that was never saved stays where it stood (B17).
      nc.views[vi] = { ...nc.views[vi], boardColumnOrder: boardOrderAfterMove(stored, orderedKeys, wholeOrder) };
    }
    void saveConfig(nc);
  };

  // ── Putting an entry in the calendar (S19, plan P9b) ─────────────────────
  const [scheduleTarget, setScheduleTarget] = useState<string | null>(null);
  // One open dialog is one action of the person (A15): choosing a calendar
  // again after "it may still land" does not add the entry twice from another
  // window; opening the dialog again is a new action.
  const scheduleAction = useRef(newWriteAction("entry-event"));
  const [calendarTargets, setCalendarTargets] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    let alive = true;
    if (!pimRuntime || !vaultPath) return;
    void (async () => {
      try {
        const [accounts, calendars] = await Promise.all([
          pimRuntime.cache.listAccounts(),
          pimRuntime.cache.listCalendars(),
        ]);
        const enabled = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
        // The same rule every calendar picker uses: visibility is not a write
        // permission, only read-only and the account's state gate it.
        const writable = writableCalendarsOf(calendars, enabled);
        const labels = new Map(accounts.map((a) => [a.id, a.label ?? a.id]));
        if (!alive) return;
        setCalendarTargets(calendarPickerOptions(writable, labels, accounts.length > 1));
      } catch {
        if (alive) setCalendarTargets([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [pimRuntime, vaultPath]);

  // ── Which provider list a task created here also goes to (C4, S15) ───────
  // Same shape as the calendar targets above and for the same reason: the
  // account name is only worth showing when there is more than one account.
  // Read-only does not exist for task lists, so the only gate is the account's
  // enabled state.
  const [taskListTargets, setTaskListTargets] = useState<{ value: string; label: string }[]>([]);

  useEffect(() => {
    let alive = true;
    if (!pimRuntime || !vaultPath) return;
    void (async () => {
      try {
        const [accounts, lists] = await Promise.all([
          pimRuntime.cache.listAccounts(),
          pimRuntime.cache.listTaskLists(),
        ]);
        const enabled = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
        const labels = new Map(accounts.map((a) => [a.id, a.label ?? a.id]));
        if (!alive) return;
        setTaskListTargets(
          taskListPickerOptions(lists.filter((l) => enabled.has(l.accountId)), labels, accounts.length > 1),
        );
      } catch {
        if (alive) setTaskListTargets([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [pimRuntime, vaultPath]);

  /** The entry's own date, as its view names it. Null when it has none — then
   * there is nothing to schedule and the action is not offered. */
  const entryDateOf = (path: string): { day: string; minutes?: number; field: string } | null => {
    const field = getDateProperty();
    if (!field) return null;
    const row = dbData.find((r: any) => r["file.path"] === path);
    const parsed = row ? parseDueValue(row[field]) : null;
    return parsed ? { day: parsed.day, ...(parsed.minutes !== undefined ? { minutes: parsed.minutes } : {}), field } : null;
  };

  const scheduleEntry = async (path: string, calendarKey: string) => {
    const when = entryDateOf(path);
    if (!when || !vaultAdapter || !pimRuntime) return;
    const accountId = calendarKey.split(" ")[0] ?? "";
    const accounts = await pimRuntime.cache.listAccounts();
    const account = accounts.find((a) => a.id === accountId);
    const provider = account ? withWriteAttempt(await pimRuntime.buildTarget(account), scheduleAction.current) : null;
    if (!provider) throw new Error(t("pim.eventWriteFailed", { defaultValue: "Speichern beim Anbieter fehlgeschlagen." }));
    const allPaths = queryService ? (await queryService.listNotes()).map((n) => n.path) : [path];
    const res = await createEntryEvent({
      adapter: vaultAdapter,
      createEvent: (_key, draft) => provider.createEvent(calendarKey.split(" ").slice(1).join(" "), draft),
      calendarKey,
      notePath: path,
      title: noteDisplayName(path),
      day: when.day,
      minutes: when.minutes,
      dateField: when.field,
      allPaths,
    });
    setScheduleTarget(null);
    // The appointment exists either way — a failed anchor is a warning, never
    // a claim that nothing happened.
    toast.info(
      res.anchored
        ? t("pim.entryScheduled", { defaultValue: "Im Kalender eingetragen." })
        : t("pim.blockNotAnchored", { defaultValue: "Termin angelegt — die Notiz konnte nicht verknüpft werden." })
    );
    if (indexer) await applyIndexChanges(indexer, { added: [path] }).catch(() => undefined);
    triggerFileTreeUpdate([path]);
    void pimRuntime.worker.triggerImmediate().catch(() => undefined);
  };

  const getDateProperty = (): string | null => {
    // The explicitly chosen field (persisted in the .base view config) wins.
    const view = dbConfig?.views?.[activeViewIndex];
    if (view?.dateField) return view.dateField;
    // Fallback: first column explicitly typed as date/datetime.
    if (dbConfig?.columns && !Array.isArray(dbConfig.columns)) {
      const dateCol = Object.entries(dbConfig.columns).find(([, v]: [string, any]) => v.input === "date" || v.input === "datetime");
      if (dateCol) return dateCol[0];
    }
    return null;
  };

  const getEndDateProperty = (): string | null => dbConfig?.views?.[activeViewIndex]?.endField || null;
  /** Column whose value colours a timeline bar (S21) — same slot as the board's
   * grouping, so one value keeps one colour across the database. */
  const getColorProperty = (): string | null => dbConfig?.views?.[activeViewIndex]?.colorBy || null;

  // Database-icon tint (P7): kept in-memory as `config.iconColor`, persisted by
  // serializeBaseConfig under views[0].plainva.fileIconColor (Obsidian-safe).
  const baseIconColor: string | undefined = typeof dbConfig?.iconColor === "string" ? dbConfig.iconColor : undefined;
  const setBaseIconColor = async (color: string | null) => {
    setIconColorPicker(null);
    if (!dbConfig) return;
    const newConfig = { ...dbConfig };
    if (color) newConfig.iconColor = color;
    else delete newConfig.iconColor;
    await saveConfig(newConfig);
    // The tree and tab strips read the tint via useDocumentIcons — refresh them.
    triggerFileTreeUpdate();
  };

  // The date-field controls live in the config panel now; open it automatically
  // when a calendar/timeline view has no date field yet so the user can pick one.
  useEffect(() => {
    if ((currentViewType === "calendar" || currentViewType === "timeline") && !getDateProperty()) {
      setShowConfigPanel(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentViewType, dbConfig]);

  // Persist the active date field for calendar/timeline in the .base view config.
  const setDateField = (col: string) => {
    if (!dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: currentViewType }];
    const vi = Math.min(activeViewIndex, newConfig.views.length - 1);
    newConfig.views[vi].dateField = col;
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    const existing = newConfig.columns[col]?.input;
    if (existing !== "date" && existing !== "datetime") {
      newConfig.columns[col] = { ...newConfig.columns[col], input: "date" };
    }
    void saveConfig(newConfig);
  };

  // Switch the active date field(s) between date-only and date & time. Switching the
  // type also converts the stored values in the notes so data and type stay
  // consistent: date -> datetime appends a default time of 12:00; datetime -> date drops
  // the time (after the user confirms, since that loses information). The rule
  // and the loop are shared with the column editor and the phone's property
  // sheet (`convertDateColumns`).
  const setDateFieldType = async (inputType: "date" | "datetime") => {
    const field = getDateProperty();
    if (!field || !dbConfig) return;
    const currentType = cells.getColumnInput(field) === "datetime" ? "datetime" : "date";
    if (currentType === inputType) return;

    const endField = getEndDateProperty();
    const fields = [field, endField].filter((f): f is string => !!f);
    const converted = await convertDateColumnsOf(fields, inputType);
    if (converted === null) {
      // Snap the (controlled) select back to the current type.
      setDbConfig({ ...dbConfig });
      return;
    }

    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    for (const f of fields) {
      newConfig.columns[f] = { ...newConfig.columns[f], input: inputType };
    }
    await saveConfig(newConfig);
    showConvertedDates(fields, inputType, converted);
  };

  // A date column switched between "Date only" and "Date & time" (Sammelplan
  // § 3.71 no. 2): asks before a time is dropped, then rewrites the values in
  // every note of the database's sources that carries one of the fields.
  // Answers the notes that could not be written, or null where the question
  // was declined — then nothing changes, the type neither.
  const convertDateColumnsOf = async (fields: string[], inputType: "date" | "datetime"): Promise<Set<string> | null> => {
    if (dateSwitchLosesTime(inputType)) {
      const ok = await appConfirm({
        title: t("common.confirm", { defaultValue: "Bestätigen" }),
        message: t("database.confirmDropTime", "Beim Wechsel auf \"Nur Datum\" gehen die Uhrzeiten der ausgewählten Felder verloren. Fortfahren?"),
        kind: "warning",
      });
      if (!ok) return null;
    }
    const notConverted = new Set<string>();
    if (vaultAdapter) {
      const paths = new Set<string>();
      for (const f of fields) for (const p of await notesCarryingProperty(queryService, dbConfig, f, dbData)) paths.add(p);
      // Each value under the key the note carries it, in any casing: a note
      // with `Frist:` under the column `frist` was left as it was (3.144 no. 3).
      const result = await convertDateColumns(vaultAdapter, [...paths], fields, inputType);
      reportRewrite(result, "Failed to convert date field type in");
      for (const failure of result.failed) notConverted.add(failure.path);
    }
    return notConverted;
  };

  // The DB re-index lags the file writes; reflect the converted values right
  // away — except in a note that could not be written: its row keeps what
  // the note says.
  const showConvertedDates = (fields: string[], inputType: "date" | "datetime", notConverted: Set<string>) => {
    setDbData(prev => prev.map(row => {
      if (notConverted.has(String(row['file.path']))) return row;
      const updated = { ...row };
      for (const f of fields) updated[f] = convertDateValue(updated[f], inputType);
      return updated;
    }));
  };

  // Optional end-date field for the timeline (empty string clears it).
  const setEndDateField = (col: string) => {
    if (!dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: currentViewType }];
    const vi = Math.min(activeViewIndex, newConfig.views.length - 1);
    if (col) {
      newConfig.views[vi].endField = col;
      if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
      const existing = newConfig.columns[col]?.input;
      if (existing !== "date" && existing !== "datetime") {
        newConfig.columns[col] = { ...newConfig.columns[col], input: "date" };
      }
    } else {
      delete newConfig.views[vi].endField;
    }
    void saveConfig(newConfig);
  };

  // Per-view options (graph P8, board color mode WP3): keys live on the active
  // view's plainva namespace; a patch clones the config and persists through
  // saveConfig. `undefined` deletes a key so defaults stay unwritten.
  const patchActiveView = (patch: Record<string, unknown>) => {
    if (!dbConfig) return;
    const newConfig = JSON.parse(JSON.stringify(dbConfig));
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: currentViewType }];
    const vi = Math.min(activeViewIndex, newConfig.views.length - 1);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete newConfig.views[vi][key];
      else newConfig.views[vi][key] = value;
    }
    void saveConfig(newConfig);
  };

  // Collapsed swimlanes (issue #83, P6): per file, app-side like the active view.
  const [collapsedLanes, setCollapsedLanesState] = useState<Set<string>>(new Set());
  useEffect(() => {
    setCollapsedLanesState(new Set(getCollapsedLanes(vaultPath, activePath)));
  }, [vaultPath, activePath]);
  const toggleLane = (laneKey: string) => {
    setCollapsedLanesState((prev) => {
      const next = new Set(prev);
      if (next.has(laneKey)) next.delete(laneKey);
      else next.add(laneKey);
      setCollapsedLanes(vaultPath, activePath, [...next]);
      return next;
    });
  };

  // WIP limits (issue #83): one map per view, a column's entry set or removed;
  // an empty map leaves the file byte-identical (baseFormat elides it).
  const setBoardWipLimit = (groupKey: string, limit: number | null) => {
    const current = { ...((dbConfig?.views?.[activeViewIndex]?.boardWipLimits ?? {}) as Record<string, number>) };
    if (limit == null) delete current[groupKey];
    else current[groupKey] = limit;
    patchActiveView({ boardWipLimits: Object.keys(current).length > 0 ? current : undefined });
  };

  const columnKeysByKind = (predicate: (col: any) => boolean): string[] =>
    Object.entries((dbConfig?.columns ?? {}) as Record<string, any>)
      .filter(([, col]) => col && typeof col === "object" && predicate(col))
      .map(([key]) => key);

  // The draft behind an open "New entry" window is a real file and joins the
  // rows at once; its card stays hidden until the window has closed (E15).
  const shownData = entryDraft ? scopedData.filter((row) => row["file.path"] !== entryDraft.path) : scopedData;
  const defaultTemplate = typeof dbConfig?.newItemTemplate === "string" && dbConfig.newItemTemplate ? dbConfig.newItemTemplate : null;

  const renderViewContent = () => {
    // The empty view offers the one action this surface can keep (S18, the
    // desktop half of the mobile empty-state duty). Five views each carried
    // their own bare copy of this sentence and the list view had none at all —
    // a database with no entries rendered a blank canvas. The table keeps its
    // own in-table row on purpose: the header line IS the schema, and reading
    // the columns is worth more there than a button that sits two rows above.
    // On a pinboard the same button opens "New entry" (plan Befunde
    // 2026-09-24, E14): an empty board used to show this state INSTEAD of the
    // board, and the board's own capture was out of reach.
    if (shownData.length === 0 && currentViewType !== "table" && currentViewType !== "graph") {
      return (
        <EmptyState
          icon={<Database size={ICON.empty} />}
          action={
            <Button variant="primary" onClick={() => { if (currentViewType === "pinboard") void openPinboardEntry(defaultTemplate); else void createNewItem(null); }} data-testid="base-empty-new">
              {t("database.newItem", "Eintrag")}
            </Button>
          }
        >
          {t("database.emptyView", { defaultValue: "Keine Einträge in dieser Ansicht." })}
        </EmptyState>
      );
    }
    if (currentViewType === "list") return <BaseListView dbData={scopedData} visibleColumns={visibleColumns} cells={cells} onOpenNote={requestOpen} selection={selectionApi} />;
    if (currentViewType === "pinboard")
      return (
        <BasePinboardView
          key={`${cacheKey}#${viewStateName(dbConfig?.views?.[activeViewIndex], activeViewIndex)}`}
          viewKey={`${cacheKey}#${viewStateName(dbConfig?.views?.[activeViewIndex], activeViewIndex)}`}
          dbData={shownData}
          viewRows={dbData}
          dbConfig={dbConfig}
          activeView={dbConfig?.views?.[activeViewIndex] ?? {}}
          visibleColumns={visibleColumns}
          cells={cells}
          onPatchView={patchActiveView}
          onOpenNote={requestOpen}
          onOpenInSplit={onOpenInSplit}
          embedded={embedded}
        />
      );
    if (currentViewType === "graph")
      return (
        <BaseGraphView
          dbData={scopedData}
          dbConfig={dbConfig}
          activeView={dbConfig?.views?.[activeViewIndex] ?? {}}
          relationKeys={columnKeysByKind((c) => c.input === "relation" || !!c.relationBase)}
          selectKeys={columnKeysByKind((c) => c.input === "select" || c.input === "status" || c.input === "multiselect")}
          numberKeys={columnKeysByKind((c) => c.input === "number")}
          onOpenNote={requestOpen}
          onDropToSplit={onOpenInSplit}
          onPatchView={patchActiveView}
        />
      );
    // One overdue rule for every view (issues #83/#84): the database's own
    // completion model decides whether a date can be overdue at all.
    const dueModel = dueModelOf(dbConfig);
    if (currentViewType === "gallery") return <BaseGalleryView dbData={scopedData} visibleColumns={visibleColumns} coverImageProperty={coverImageProperty} cells={cells} dueModel={dueModel} onOpenNote={requestOpen} onDropToSplit={onOpenInSplit} />;
    if (currentViewType === "board") return <BaseBoardView dbData={scopedData} dbConfig={dbConfig} visibleColumns={visibleColumns} boardGroupBy={boardGroupBy} boardColumnOrder={dbConfig?.views?.[activeViewIndex]?.boardColumnOrder} boardColorMode={dbConfig?.views?.[activeViewIndex]?.boardColorMode === "column" ? "column" : "chip"} boardWipLimits={dbConfig?.views?.[activeViewIndex]?.boardWipLimits} boardLaneBy={typeof dbConfig?.views?.[activeViewIndex]?.boardLaneBy === "string" && dbConfig.views[activeViewIndex].boardLaneBy !== boardGroupBy ? dbConfig.views[activeViewIndex].boardLaneBy : null} cardColorBy={getColorProperty()} collapsedLanes={collapsedLanes} onToggleLane={toggleLane} cells={cells} dueModel={dueModel} onOpenNote={requestOpen} onDropToSplit={onOpenInSplit} onAddGroup={handleAddBoardGroup} onReorderColumns={handleReorderBoardColumns} viewRows={dbData} onSetWipLimit={setBoardWipLimit} />;
    if (currentViewType === "calendar") return <BaseCalendarView dbData={scopedData} dateProp={getDateProperty()} endProp={getEndDateProperty()} cursor={calCursor} setCursor={setCalCursor} visibleColumns={visibleColumns} cells={cells} dueModel={dueModel} onOpenNote={requestOpen} onDropToSplit={onOpenInSplit} />;
    if (currentViewType === "timeline") return <BaseTimelineView dbData={scopedData} dateProp={getDateProperty()} endProp={getEndDateProperty()} timelineWindow={timelineWindow} setTimelineWindow={setTimelineWindow} colorProp={getColorProperty()} columns={dbConfig?.columns ?? {}} visibleColumns={visibleColumns} cells={cells} dueModel={dueModel} onOpenNote={requestOpen} onDropToSplit={onOpenInSplit} />;
    return (
      <BaseTableView
        dbData={scopedData}
        visibleColumns={visibleColumns}
        colWidths={colWidths()}
        cells={cells}
        getSortState={getSortState}
        onToggleHeaderSort={toggleHeaderSort}
        onReorderColumns={reorderColumns}
        onPersistColumnWidth={persistColumnWidth}
        onOpenColumnEditor={openColumnEditor}
        onToggleColumn={toggleColumn}
        fillColumns={baseAi?.canFill ? fillColumnKeys : undefined}
        onFillColumn={baseAi?.canFill ? openFillPlan : undefined}
        summaries={dbConfig?.views?.[activeViewIndex]?.summaries}
        selection={selectionApi}
        subItems={currentViewType === "table" && dbSubItemsParent ? { property: dbSubItemsParent, expandedKeys: expandedSubItems, onToggleExpand: toggleSubItemExpand } : undefined}
      />
    );
  };

  if (missing.lookup) {
    // The file is not where the tab says (issue 110, E9): the same states as
    // a note's — nothing of the database is offered while it is looked for.
    return (
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'auto', background: 'var(--bg-primary)' }}>
        <MissingFileView
          path={activePath}
          lookup={missing.lookup}
          keepsChanges={pendingConfig !== null}
          onPick={missing.pick}
          onRestore={pendingConfig !== null ? () => { void restoreHere(); } : undefined}
          onCloseTab={onCloseTab}
          testIdPrefix="base"
        />
      </div>
    );
  }

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', background: 'var(--bg-primary)' }}>
      {/* Header */}
      <div ref={headRef} data-narrow={narrowHead ? "" : undefined} className="base-header-container pv-appbar pv-appbar--wrap">
        {/* While rows are selected, the strip REPLACES the toolbar rather than
            stacking on top of it: a second row would push the very rows a
            person is reading down by its own height, and a selection is what
            the surface is about while it exists. */}
        {rowSel.selection.size > 0 ? (
        <SelectionBar
          count={rowSel.selection.size}
          label={t("database.selectedCount", { count: rowSel.selection.size, defaultValue: "{{count}} ausgewählt" })}
          clearLabel={t("database.clearSelection", { defaultValue: "Auswahl aufheben" })}
          onClear={rowSel.clear}
          testId="base-selbar"
          clearTestId="base-sel-clear"
        >
          {bulkBusy ? (
            // Determinate, because the person knows how many rows they picked —
            // a spinner would tell them nothing they cannot already count.
            <>
              <span className="pv-selbar-progress" data-testid="base-bulk-progress">
                {t("database.bulkSetProgress", { done: bulkBusy.done, total: bulkBusy.total })}
              </span>
              <Button variant="ghost" onClick={() => { bulkCancelRef.current = true; }} data-testid="base-bulk-cancel">
                {t("common.cancel")}
              </Button>
            </>
          ) : (
            <>
              <Button
                ref={bulkAnchorRef}
                variant="ghost"
                icon={<Pencil size={ICON.ui} />}
                disabled={bulkColumns.length === 0}
                onClick={() => setBulkSetOpen((v) => !v)}
                data-testid="base-sel-setvalue"
              >
                {t("database.bulkSetOpen", { defaultValue: "Wert setzen…" })}
              </Button>
              <Button
                variant="ghost"
                icon={<Trash2 size={ICON.ui} />}
                onClick={() => { void deleteSelection(); }}
                data-testid="base-sel-delete"
              >
                {t("common.delete", { defaultValue: "Löschen" })}
              </Button>
            </>
          )}
        </SelectionBar>
        ) : (
        <>
        {/* Tab history back/forward (mirrors the Editor's nav row); only when
            opened as its own tab (not embedded in a markdown page). */}
        {onNavigateBack && (
          <div style={{ display: "flex", alignItems: "center", gap: "0.15rem", flexShrink: 0 }}>
            <button
              type="button"
              onClick={onNavigateBack}
              disabled={!canGoBack}
              aria-label={t("editor.back")}
              data-tip={t("editor.back")}
              className="pv-iconbtn"
            >
              <ArrowLeft size={ICON.ui} />
            </button>
            <button
              type="button"
              onClick={onNavigateForward}
              disabled={!canGoForward}
              aria-label={t("editor.forward")}
              data-tip={t("editor.forward")}
              className="pv-iconbtn"
            >
              <ArrowRight size={ICON.ui} />
            </button>
          </div>
        )}

        {/* The file name lives in the tab now (point 8). The DB marker doubles as
            the icon-color button (P7): the tint mirrors into tree and tabs. */}
        <button
          onClick={(e) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setIconColorPicker({ x: r.left, y: r.bottom + 4 });
          }}
          aria-label={t("database.iconColor", "Icon-Farbe der Datenbank")}
          data-tip={t("database.iconColor", "Icon-Farbe der Datenbank")}
          className="pv-iconbtn"
        >
          <Database size={ICON.head} color={baseIconColor || "var(--accent-color)"} />
        </button>

        {/* "Neu" sits top-left with a small gap before the view tabs;
            "Konfigurieren" lives on the right next to the split/menu controls
            (maintainer layout 2026-07-04). */}
        <NewItemButton
          t={t}
          disabled={!dbConfig || !!error}
          busy={newItemBusy}
          basePath={activePath}
          currentFolder={dbConfig ? resolveNewItemTarget(dbConfig).folder : null}
          defaultTemplate={defaultTemplate}
          loadTemplates={loadTemplatesForMenu}
          onToggleAssign={toggleTemplateAssignment}
          onCreate={(tpl) => {
            // A pinboard opens "New entry" for EVERY choice — the default
            // template and one picked from the menu alike (E14/E16); the other
            // views keep "Entry -> peek".
            if (currentViewType === "pinboard") void openPinboardEntry(tpl);
            else void createNewItem(tpl);
          }}
          onSetDefaultTemplate={setDefaultTemplate}
          onCreateTemplate={() => { void createTemplate(); }}
          onChangeFolder={() => {
            if (!dbConfig) return;
            const target = resolveNewItemTarget(dbConfig);
            setFolderDialog({ mode: target.folderSources.length > 0 ? "choice" : "setup", pendingTemplate: undefined });
          }}
          onOpenTemplatesFolder={() => {
            void (async () => {
              if (!vaultPath) return;
              const folder = await getTemplateFolder(vaultPath);
              // Reveal (and expand) the template folder in the file tree so the
              // user can edit/rename/delete templates there.
              window.dispatchEvent(new CustomEvent("plainva-reveal-folder", { detail: { path: folder } }));
            })();
          }}
        />
        <div style={{ width: "0.25rem" }} aria-hidden="true" />

        <BaseViewTabs
          views={ensureViews(dbConfig)}
          activeViewIndex={activeViewIndex}
          extendedDbEnabled={extendedDbEnabled}
          onSelect={setActiveViewIndex}
          onReorder={reorderView}
          onAdd={addView}
          onRename={renameView}
          onDuplicate={duplicateView}
          onDelete={deleteView}
        />

        <div style={{ marginLeft: "auto" }} />
        {/* One search for every view (finding 2026-09-19), at one place
            (finding 2026-09-22): the magnifier sits with the head's actions and
            opens a row underneath. Closing it clears the query — a filter
            nobody can see is how a list comes to look broken. */}
        <IconButton
          ref={searchToggleRef}
          label={t("database.searchToggle")}
          active={searchOpen}
          onClick={() => { setSearchOpen((open) => { if (open) setBaseSearchText(""); return !open; }); }}
          data-testid="base-search-toggle"
        >
          <Search size={ICON.ui} />
        </IconButton>

        {/* Scope moved into the config panel's Filter section as a "Diese Notiz"
            row (maintainer 2026-07-07: unify the embed scope with the filter
            mechanism instead of a separate header pill). */}

        {/* View options live in a single docked, view-adaptive config panel (points 2-4). */}
        <button
          onClick={() => setShowConfigPanel((s) => !s)}
          aria-label={t("database.configure", "Konfigurieren")}
          data-tip={t("database.configure", "Konfigurieren")}
          className="pv-btn pv-btn--secondary pv-btn--sm"
          style={showConfigPanel ? { background: "var(--accent-container)", color: "var(--on-accent-container)" } : undefined}
        >
          <SlidersHorizontal size={ICON.ui} /><span className="base-toolbar-label">{t("database.configure", "Konfigurieren")}</span>
        </button>
        <SplitButton onSplit={onSplit} activeDirection={activeSplitDirection} />
        <div style={{ marginLeft: "0.5rem" }}>
          <button
            ref={headerMenuBtnRef}
            onClick={() => setShowHeaderMenu(!showHeaderMenu)}
            data-tip={t("editor.menu", { defaultValue: "Menu" })}
            aria-label={t("editor.menu", { defaultValue: "Menu" })}
            aria-haspopup="menu"
            aria-expanded={showHeaderMenu}
            className="pv-iconbtn"
          >
            <MoreVertical size={ICON.ui} />
          </button>
          {/* The menu primitive, as the editor's ⋮ menu is. Drawn by hand, with
              an element laid over the page to catch the press beside it, this
              menu did not close on Escape, and not on a press into a note
              preview either: the catcher lay under the floating windows. */}
          <MenuSurface
            open={showHeaderMenu}
            onClose={closeHeaderMenu}
            anchorRef={headerMenuBtnRef}
            align="right"
            minWidth={170}
            ariaLabel={t("editor.menu", { defaultValue: "Menu" })}
          >
            <MenuItem icon={<Bookmark size={ICON.ui} fill={isBookmarked ? "currentColor" : "none"} />} onSelect={() => onToggleBookmark?.()}>
              {isBookmarked ? t("editor.removeBookmark", { defaultValue: "Lesezeichen entfernen" }) : t("editor.addBookmark", { defaultValue: "Lesezeichen hinzufügen" })}
            </MenuItem>
            <MenuSeparator />
            <MenuItem
              icon={<Download size={ICON.ui} />}
              disabled={!dbConfig || isLoading || !!error}
              onSelect={() => setShowExport(true)}
            >
              {t("database.exportTitle")}
            </MenuItem>
            <MenuSeparator />
            <MenuItem danger icon={<Trash2 size={ICON.ui} />} onSelect={() => onDelete?.()}>
              {t("editor.delete", { defaultValue: "Löschen" })}
            </MenuItem>
          </MenuSurface>
        </div>
        </>
        )}
      </div>
      {searchOpen && (
        <div className="pv-basesearch-row" data-testid="base-search">
          <BaseSearchField
            value={baseSearchText}
            onChange={setBaseSearchText}
            busy={baseSearch.busy}
            autoFocus
            placeholder={t("database.searchPlaceholder")}
            // The second Escape closes the row and hands the focus back to
            // the magnifier that opened it (E18).
            onEscapeWhenEmpty={() => { setSearchOpen(false); searchToggleRef.current?.focus(); }}
          >
            {baseSearchText.trim() !== "" && (
              <span className="pv-basesearch-count" data-testid="base-search-count">
                {t("database.searchCount", { n: scopedData.length, total: scopeRows.length })}
              </span>
            )}
          </BaseSearchField>
        </div>
      )}

      {/* Values somebody proposes for what this view shows (plan KI-Harness
          P5-4): how many, and the two buttons that decide them all. */}
      {commentOperations && !isLoading && !error && (
        <ProposedValuesBar
          count={proposedShown.length}
          busy={proposedBusy}
          onAcceptAll={() => void decideProposed(proposedShown, "applied")}
          onDeclineAll={() => void decideProposed(proposedShown, "declined")}
        />
      )}

      {/* A run that fills a column of this database (plan KI-Harness P5-4):
          how far it is, and the way to end it. The values it proposes appear
          in their cells as they are laid down. */}
      {baseAi?.fill && <FillProgressBanner fill={baseAi.fill} onStop={baseAi.stopFill} />}

      {fillPlan && baseAi && (
        <Modal
          onClose={() => setFillPlan(null)}
          title={t("database.fill.title", { column: fillPlan.column.label })}
          icon={<Sparkles size={ICON.head} />}
          size="sm"
          testId="base-fill-dialog"
          footer={
            <>
              <Button variant="ghost" onClick={() => setFillPlan(null)}>{t("common.cancel")}</Button>
              <Button
                variant="primary"
                disabled={fillPlan.plan.missing === 0 || !baseAi.model || baseAi.busy}
                onClick={() => {
                  const { column, plan } = fillPlan;
                  setFillPlan(null);
                  void baseAi.startFill(column, plan.rows);
                }}
                data-testid="base-fill-start"
              >
                {t("database.fill.start")}
              </Button>
            </>
          }
        >
          <FillPlanBody column={fillPlan.column} plan={fillPlan.plan} model={baseAi.model} />
        </Modal>
      )}

      {bulkSetOpen && rowSel.selection.size > 0 && (
        <BulkSetPopover
          anchorRef={bulkAnchorRef}
          columns={bulkColumns}
          count={rowSel.selection.size}
          onApply={(col, val) => { void applyBulkSet(col, val); }}
          onClose={() => setBulkSetOpen(false)}
        />
      )}

      <div style={{ flex: 1, display: 'flex', overflow: 'hidden', position: 'relative' }}>
        <div style={{ flex: 1, padding: '1rem', overflowY: 'auto', position: 'relative' }}>
          {isLoading ? (
            <div style={{ color: 'var(--text-muted)' }}>{t("common.loading", "Loading...")}</div>
          ) : error ? (
            <div style={{ color: 'var(--error-text)' }}>{error}</div>
          ) : (
            <div style={{ background: 'var(--bg-primary)', borderRadius: "var(--radius-sm)", border: '1px solid var(--border-color)', boxShadow: 'var(--shadow-1)', overflow: 'hidden' }}>
              {/* The view is an area of its own (stability plan R3): the head with its
                  view tabs stays, and another view can be picked. */}
              {content ? <AreaBoundary area={`base:${currentViewType || "table"}`} resetKey={`${activeViewIndex}:${currentViewType}`}>{() => renderViewContent()}</AreaBoundary> : <div style={{ padding: '1rem', color: 'var(--text-muted)' }}>{t("database.emptyConfig", "Empty database configuration.")}</div>}
            </div>
          )}
        </div>
        {showExport && dbConfig && <BaseExportDialog config={dbConfig} viewIndex={activeViewIndex} rows={scopedData}
          onExport={file => saveBaseExport(activePath, file)} onClose={() => setShowExport(false)} />}
        {showConfigPanel && !isLoading && !error && (
          <BaseConfigPanel
            currentViewType={currentViewType}
            extendedDbEnabled={extendedDbEnabled}
            dbConfig={dbConfig}
            activeViewIndex={activeViewIndex}
            embedScope={embedScope}
            visibleColumns={visibleColumns}
            availableColumns={availableColumns}
            columnCoverage={columnCoverage}
            cells={cells}
            filterValueRows={filterSourceRows ?? dbData}
            onReorderColumns={reorderColumns}
            boardGroupBy={boardGroupBy}
            coverImageProperty={coverImageProperty}
            dateProp={getDateProperty()}
            endProp={getEndDateProperty()}
            dateFormat={dbConfig?.views?.[activeViewIndex]?.dateFormat ?? "default"}
            sortRules={currentSortRules()}
            onClose={() => setShowConfigPanel(false)}
            onSetViewType={setViewType}
            onToggleColumn={toggleColumn}
            onOpenColumnEditor={openColumnEditor}
            summaries={dbConfig?.views?.[activeViewIndex]?.summaries}
            onSetSummary={setSummary}
            onSaveConfig={saveConfig}
            onMutateFilters={mutateFilters}
            ai={baseAi}
            fillColumns={baseAi?.canFill ? fillColumnKeys : undefined}
            onFillColumn={baseAi?.canFill ? openFillPlan : undefined}
            onSetSortRules={setSortRules}
            onAddProperty={addProperty}
            onSetBoardGroupBy={setBoardGroupByPersisted}
            boardColorMode={dbConfig?.views?.[activeViewIndex]?.boardColorMode === "column" ? "column" : "chip"}
            onSetBoardColorMode={(m) => patchActiveView({ boardColorMode: m === "column" ? "column" : undefined })}
            boardWipLimits={dbConfig?.views?.[activeViewIndex]?.boardWipLimits}
            onSetBoardWipLimit={setBoardWipLimit}
            boardLaneBy={typeof dbConfig?.views?.[activeViewIndex]?.boardLaneBy === "string" ? dbConfig.views[activeViewIndex].boardLaneBy : null}
            onSetBoardLaneBy={(col) => patchActiveView({ boardLaneBy: col || undefined })}
            pinboardFilterBy={typeof dbConfig?.views?.[activeViewIndex]?.pinboardFilterBy === "string" ? dbConfig.views[activeViewIndex].pinboardFilterBy : "tags"}
            onSetPinboardFilterBy={(src) => patchActiveView({ pinboardFilterBy: src === "tags" ? undefined : src })}
            onSetCoverImage={setCoverImagePersisted}
            onSetDateField={setDateField}
            onSetDateFieldType={setDateFieldType}
            onSetEndDateField={setEndDateField}
            colorProp={getColorProperty()}
            onSetColorField={(col) => patchActiveView({ colorBy: col || undefined })}
            onSetDateFormat={setDateFormat}
            subItemsProperty={dbSubItemsParent}
            onEnableSubItems={enableSubItems}
            onSetSubItemsProperty={setSubItemsProperty}
            taskListChoice={taskListTargets.length > 0 && resolveTaskCompletionModel(dbConfig) ? {
              // The SAME rule the creation path asks (S16): a stored key whose
              // list is gone resolves to nothing, so the row shows "stays a
              // note" instead of a raw `<account> <id>` string for a list that
              // no longer exists — and it shows exactly what would happen.
              value: resolveTaskListTarget(dbConfig, taskListTargets.map((o) => {
                const parts = splitTaskListKey(o.value);
                return { id: parts?.listId ?? "", accountId: parts?.accountId ?? "" };
              })) ? String(dbConfig.taskList) : "",
              options: taskListTargets,
              onChange: (value) => {
                const nc = { ...dbConfig };
                if (value) nc.taskList = value;
                else delete nc.taskList;
                void saveConfig(nc);
              },
            } : undefined}
          />
        )}
      </div>

      {renameProgress && (
        <Modal
          onClose={() => {}}
          closeOnOverlay={false}
          hideClose
          title={t("database.renamingProperty", "Eigenschaft wird umbenannt…")}
          icon={<RefreshCw size={ICON.head} color="var(--accent-color)" className="spin-animation" />}
          size="sm"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
            <div style={{ fontSize: "var(--text-md)", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
              {t("database.renamingProgress", "\"{{old}}\" → \"{{new}}\" · {{done}} von {{total}} Dateien", { old: renameProgress.oldName, new: renameProgress.newName, done: renameProgress.done, total: renameProgress.total })}
            </div>
            <div style={{ height: 6, borderRadius: "var(--radius-xs)", background: "var(--bg-secondary)", overflow: "hidden" }}>
              <div style={{ height: "100%", background: "var(--accent-color)", transition: "width var(--dur-1) var(--ease-1)", width: `${renameProgress.total > 0 ? Math.round((renameProgress.done / renameProgress.total) * 100) : 100}%` }} />
            </div>
          </div>
        </Modal>
      )}
      {peekPath && (
        <BasePeekModal
          path={peekPath}
          onClose={() => setPeekPath(null)}
          onMaximize={(p) => { onOpenPath?.(p, true); setPeekPath(null); }}
          onOpenSplit={onOpenInSplit ? (p) => { onOpenInSplit(p); setPeekPath(null); } : undefined}
          onRename={(p, caret) => void renameEntry(p, caret)}
          onDelete={(p) => void deleteEntry(p)}
        />
      )}
      {entryDraft && entryFiles && (
        <PinboardEntryModal
          key={entryDraft.path}
          draft={entryDraft}
          files={entryFiles}
          vaultPath={vaultPath}
          ledger={draftLedger}
          onDone={onPinboardEntryDone}
        />
      )}
      {scheduleTarget && (
        <Modal
          onClose={() => setScheduleTarget(null)}
          title={t("pim.scheduleEntry", { defaultValue: "In Kalender eintragen" })}
          size="sm"
        >
          <p style={{ margin: 0, color: "var(--text-muted)", fontSize: "var(--text-sm)" }}>
            {t("pim.scheduleEntryHint", {
              defaultValue: "Der Termin übernimmt das Datum des Eintrags und bleibt mit ihm verknüpft.",
            })}
          </p>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", marginTop: "var(--space-3)" }}>
            {calendarTargets.map((c) => (
              <Button
                key={c.value}
                variant="secondary"
                data-testid={`schedule-into-${c.value}`}
                onClick={() => {
                  const p = scheduleTarget;
                  void scheduleEntry(p, c.value).catch((e) => toast.error(errorText(e)));
                }}
              >
                {c.label}
              </Button>
            ))}
          </div>
        </Modal>
      )}
      {rowMenu && (
        <MenuSurface open at={rowMenu.at} onClose={() => setRowMenu(null)} ariaLabel={t("database.entryActions")}>
          {rowMenu.col && rowMenu.canComment && (
            <>
              <MenuLabel>{cells.columnLabel(rowMenu.col)}</MenuLabel>
              <MenuItem onSelect={() => { const m = rowMenu; setRowMenu(null); composePropertyComment(m.path, m.col!); }} data-testid="base-comment-property">
                <MessageSquare size={ICON.meta} /> {t("comments.commentOnProperty")}
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuLabel>{t("database.entry")}</MenuLabel>
          <MenuItem onSelect={() => { const p = rowMenu.path; setRowMenu(null); requestOpen(p); }}>
            {t("database.entryOpen")}
          </MenuItem>
          {onOpenInSplit && (
            <MenuItem onSelect={() => { const p = rowMenu.path; setRowMenu(null); onOpenInSplit(p); }}>
              {t("database.entryOpenSplit")}
            </MenuItem>
          )}
          <MenuSeparator />
          {/* Put the entry in the calendar for real (S19). Only offered when the
              entry HAS a date and a writable calendar exists — an item that
              cannot do anything is worse than an absent one. */}
          {calendarTargets.length > 0 && entryDateOf(rowMenu.path) ? (
            <MenuItem onSelect={() => { const p = rowMenu.path; setRowMenu(null); scheduleAction.current = newWriteAction("entry-event"); setScheduleTarget(p); }}>
              {t("pim.scheduleEntry", { defaultValue: "In Kalender eintragen" })}
            </MenuItem>
          ) : null}
          {/* A board card takes the note's colour (finding 2026-09-19); this is
              where it is set - the same picker and the same `plainva.header_color`
              as the note's header and its pinboard card. Offered where the
              colour shows. */}
          {currentViewType === "board" && (
            <MenuItem data-testid="base-entry-color" onSelect={() => { const m = rowMenu; setRowMenu(null); setCardColorPicker({ path: m.path, x: m.at.x, y: m.at.y, value: noteColorOfRow(dbData.find((row) => row["file.path"] === m.path) ?? {}) }); }}>
              <Palette size={ICON.meta} /> {t("pinboard.color")}
            </MenuItem>
          )}
          <MenuItem onSelect={() => { const p = rowMenu.path; setRowMenu(null); void renameEntry(p); }}>
            {t("database.entryRename")}
          </MenuItem>
          <MenuItem onSelect={() => { const p = rowMenu.path; setRowMenu(null); void duplicateEntry(p); }}>
            {t("database.entryDuplicate")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem danger onSelect={() => { const p = rowMenu.path; setRowMenu(null); void deleteEntry(p); }}>
            {t("database.entryDelete")}
          </MenuItem>
        </MenuSurface>
      )}
      {/* A proposed value, decided where it stands (plan KI-Harness P5-4): who
          proposed it, the two answers, and the way to its note - where the
          suggestion lives, with everything else of its round. */}
      {proposedMenu && (
        <MenuSurface open at={proposedMenu.at} onClose={() => setProposedMenu(null)} ariaLabel={t("database.proposedLabel")}>
          <MenuLabel>{proposedBy(t, proposedMenu.cell.comment, commentAuthors)}</MenuLabel>
          <MenuItem icon={<Check size={ICON.meta} />} disabled={proposedBusy || !proposedMenu.canWrite} onSelect={() => { const cell = proposedMenu.cell; setProposedMenu(null); void decideProposed([cell], "applied"); }} data-testid="base-proposed-accept">
            {t("comments.suggestionApply")}
          </MenuItem>
          <MenuItem icon={<X size={ICON.meta} />} disabled={proposedBusy || !proposedMenu.canComment} onSelect={() => { const cell = proposedMenu.cell; setProposedMenu(null); void decideProposed([cell], "declined"); }} data-testid="base-proposed-decline">
            {t("comments.suggestionDecline")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={<FileText size={ICON.meta} />} onSelect={() => { const cell = proposedMenu.cell; setProposedMenu(null); openProposedInNote(cell); }} data-testid="base-proposed-open">
            {t("database.proposedOpenNote")}
          </MenuItem>
        </MenuSurface>
      )}
      {cardColorPicker && (
        <ColorPopover
          x={cardColorPicker.x}
          y={cardColorPicker.y}
          value={cardColorPicker.value}
          onSelect={(c, { close }) => { const target = cardColorPicker; if (close) setCardColorPicker(null); else setCardColorPicker({ ...target, value: c }); void setEntryColor(target.path, c); }}
          onRemove={() => { const target = cardColorPicker; setCardColorPicker(null); void setEntryColor(target.path, null); }}
          onClose={() => setCardColorPicker(null)}
        />
      )}
      {iconColorPicker && (
        <ColorPopover
          x={iconColorPicker.x}
          y={iconColorPicker.y}
          value={baseIconColor}
          onSelect={(c, { close }) => { void setBaseIconColor(c); if (close) setIconColorPicker(null); }}
          onRemove={() => { void setBaseIconColor(null); }}
          onClose={() => setIconColorPicker(null)}
        />
      )}
      {folderDialog && dbConfig && (() => {
        const target = resolveNewItemTarget(dbConfig);
        return (
          <NewItemFolderDialog
            t={t}
            mode={folderDialog.mode}
            folderSources={target.folderSources}
            current={typeof dbConfig.newItemFolder === "string" && dbConfig.newItemFolder ? dbConfig.newItemFolder : target.folder}
            hasTagSources={target.inheritTags.length > 0}
            onConfirm={(folder) => { void confirmFolderDialog(folder); }}
            onCancel={() => setFolderDialog(null)}
          />
        );
      })()}
      {pendingViewType && (
        <CompatibilityWarningDialog
          featureName={
            pendingViewType === "board" ? t("database.viewBoard", "Board") :
            pendingViewType === "calendar" ? t("database.viewCalendar", "Kalender") :
            pendingViewType === "timeline" ? t("database.viewTimeline", "Zeitachse") :
            pendingViewType === "graph" ? t("database.viewGraph", "Graph") :
            pendingViewType === "pinboard" ? t("database.viewPinboard", "Pinnwand") :
            pendingViewType
          }
          onConfirm={() => {
            commitSetViewType(pendingViewType);
            setPendingViewType(null);
          }}
          onCancel={() => setPendingViewType(null)}
        />
      )}
      {missingReqCheck && (
        <MissingRequirementDialog
          viewName={missingReqCheck.viewName}
          requiredType={missingReqCheck.requiredType}
          availableColumns={availableColumns}
          onConfirm={handleMissingRequirementConfirm}
          onCancel={() => setMissingReqCheck(null)}
        />
      )}
      {editingColumn && (
        <ColumnSchemaEditor
          column={editingColumn}
          schema={(dbConfig?.columns && !Array.isArray(dbConfig.columns) ? dbConfig.columns[editingColumn] : undefined) || {}}
          baseFiles={baseFiles}
          currentBasePath={activePath}
          existingColumns={availableColumns}
          rows={dbData}
          missingCount={notesMissingProperty(dbData, editingColumn).length}
          onFillMissing={() => { void materializeColumn(editingColumn); }}
          allColumns={dbConfig?.columns && !Array.isArray(dbConfig.columns) ? dbConfig.columns : undefined}
          loadBaseConfig={vaultAdapter ? async (p) => parseBaseConfig(await vaultAdapter.readTextFile(p)) : undefined}
          previewRollup={queryService ? async (spec) => {
            // Runs the edited rollup down the REAL query path, so the preview
            // cannot show something the saved column would not compute.
            const cfg = { ...dbConfig, columns: { ...(dbConfig?.columns ?? {}), __rollupPreview: { rollup: spec } } };
            const rows = await queryForActiveView(cfg, activeViewIndex);
            return rows.slice(0, 3).map((r) => ({ label: String(r["file.name"] ?? ""), value: r.__rollupPreview }));
          } : undefined}
          onSave={(s, newName, reverseIntent) => { void handleColumnEditorSave(editingColumn, s, newName, reverseIntent); }}
          onDelete={() => { void openDeleteColumn(editingColumn); }}
          onClose={() => setEditingColumn(null)}
          t={t}
        />
      )}
      {deleteColumnAsk && (
        <DeletePropertyDialog
          column={deleteColumnAsk.column}
          affected={deleteColumnAsk.affected}
          isReverse={deleteColumnAsk.isReverse}
          reverseInTarget={deleteColumnAsk.reverseInTarget}
          onConfirm={(cleanup) => { void performDeleteColumn(deleteColumnAsk, cleanup); }}
          onCancel={() => setDeleteColumnAsk(null)}
          t={t}
        />
      )}
      {deleteProgress && (
        <Modal
          onClose={() => {}}
          closeOnOverlay={false}
          hideClose
          title={t("database.deletingProperty", "Eigenschaft wird entfernt…")}
          icon={<RefreshCw size={ICON.head} color="var(--accent-color)" className="spin-animation" />}
          size="sm"
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "0.6rem" }}>
            <div style={{ fontSize: "var(--text-md)", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
              {t("database.deletingProgress", "\"{{column}}\" · {{done}} von {{total}} Dateien", { column: deleteProgress.column, done: deleteProgress.done, total: deleteProgress.total })}
            </div>
            <div style={{ height: 6, borderRadius: "var(--radius-xs)", background: "var(--bg-secondary)", overflow: "hidden" }}>
              <div style={{ height: "100%", background: "var(--accent-color)", transition: "width var(--dur-1) var(--ease-1)", width: `${deleteProgress.total > 0 ? Math.round((deleteProgress.done / deleteProgress.total) * 100) : 100}%` }} />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
