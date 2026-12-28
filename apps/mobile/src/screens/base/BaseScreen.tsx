import { usePimTick } from "../../hooks/usePimTick";
import { activeIn, BASE_COL_WIDTH_DEFAULT, clampBaseColWidth, patchView, setViewOrder, setViewSort, setViewSummary, setViewWidth, withColumn, type ViewPatch } from "@plainva/ui";
import { BaseConfigChangeRefusedError, composeLineage, lineageBetween, readContentBinary, reportingTo, type ViewLineage, type ViewsChange, formatDate } from "@plainva/ui";
import { AreaBoundary, baseDateProperty, clampRating, clampRatingMax, DEFAULT_RATING_GLYPH, FILE_DAY, isReadOnlyDateColumn, pinboardCache } from "@plainva/ui";
import { useCallback, useEffect, useMemo, useState, useRef, useSyncExternalStore, type ReactNode } from "react";
import { SheetGrip } from "../../components/SheetGrip";
import { usePageSwipe } from "../../lib/usePageSwipe";
import { useTranslation } from "react-i18next";
import {
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  FilePlus2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Database,
  Download,
  GanttChart,
  LayoutGrid,
  List,
  Plus,
  Settings2,
  StickyNote,
  Table,
  Waypoints,
  Copy,
  ExternalLink,
  PanelRight,
  Pencil,
  Trash2,
  MoreHorizontal,
  CheckSquare,
  MessageSquare,
  FileX,
  X, Search } from "lucide-react";
import { listShownPimEvents } from "../../services/pim/pimService";
import { parseWikiLinkValue, buildPropertyCommentCells, buildSubItemsTree, Button, capitalizeFirst, Chip, dueModelOf, groupRowsByLane, propertyAliasResolver, eventDayKeys, EmptyState, Fab, formatDateValue, ICON, rowDueTone, IconButton, inferType, toPropId, orderBoardGroups, SectionLabel, Segmented, splitMultiValue, splitOverflow, type SubItemNode, UNGROUPED_KEY } from "@plainva/ui";
import { haptics } from "../../services/haptics";
import { getPlatformServices, hasInlineLinks, InlineTextLinks } from "@plainva/ui";
import { openLink } from "../../services/openLink";
import { createTemplateForBase } from "../../services/templateAssignment";
import { BaseTemplatesSheet } from "./BaseTemplatesSheet";
import { isValidNewPropertyName, notesMissingProperty, sayReverseRelationOutcome, sayRewriteOutcome, toast } from "@plainva/ui";
import { buildWikiTargetSet, wikiTargetPath, type WikiTargetSet } from "@plainva/ui";
import { BaseExportDialog } from "@plainva/ui";
import { shareVaultText } from "../../services/shareFile";
import { applyNewItemFolder, newItemFolderMode, resolveNewItemTarget, suggestNewItemFolder } from "@plainva/ui";
import { getLastActiveView, resolveViewIndex, setLastActiveView, viewStateName } from "@plainva/ui";
import { errorText, isFileNotFound, pinboardLabelProperty, useStableHandler } from "@plainva/ui";
import {
  commitBulkValue,
  commitCellValue,
  createBaseItem,
  editReverseCell,
  fillBaseProperty,
  loadBase,
  planMobilePinboardEntry,
  queryView,
  saveBaseConfig,
  type LoadedBase,
} from "../../services/baseOps";
import { reloadActiveMobileVault, reportMoveFailure, vaultOps, type MobileVault } from "../../services/vaultService";
import { syncSoon } from "../../services/syncService";
import { MissingFileState } from "../../components/MissingFileState";
import { useOpenFileLookup } from "../useOpenFileLookup";
import { canCommentOnNote, listAllMobileComments, listMobileCommentAuthors, noteWorkspaceCapabilities } from "../../services/mobileComments";
import { wikiLinkParts } from "@plainva/core";
import { type WorkspaceCommentRecord } from "@plainva/core/workspace";
import { boardDropValue } from "./boardDrag";
import { MobileBaseGraph } from "./MobileBaseGraph";
import { PinboardView } from "./PinboardView";
import type { PinboardEntryRef } from "./pinboardEntryRef";
import { CardChecklist } from "./CardChecklist";
import { CellEditSheet, type CellEditTarget } from "./CellEditSheet";
import { PropertyEditSheet } from "./PropertyEditSheet";
import { BaseConfigSheet } from "./BaseConfigSheet";
import { ColumnSummaryRow } from "@plainva/ui";
import { isoOf } from "../../lib/dates";
import { usePullToRefresh } from "../../lib/usePullToRefresh";
import { buildMonthCells, useRowSelection, isLargeBulkChange, BULK_SETTABLE_INPUTS, findPropertyCommentThread, requestCommentJump } from "@plainva/ui";
import { buildProposedCells, decideProposedCells, flushPendingSave, listProposedCells, proposalColumns, proposedBy, proposedCellComments, proposedCellView, proposedOutcomeWords, ProposedValueChip, ProposedValuesBar, type ProposedCell, type ProposedColumn } from "@plainva/ui";
import { fillPlanLines, FillProgressBanner, inferColumnType, useAiModule, useBaseAi } from "@plainva/ui";
import type { FillColumn } from "@plainva/ui/ai";
import { useMobileAiSession } from "../../services/ai/mobileAiLoader";
import { mobileCommentOperations } from "../../services/commentOperations";
import { AppBar } from "../../components/AppBar";
import { LONG_PRESS_MS } from "../../lib/useLongPress";
import { holdGestureEnd, holdMoved } from "../../lib/holdGesture";
import { RowActionSheet } from "../../components/RowActionSheet";
import { confirmDeleteFile, confirmDeleteFiles } from "../../lib/deleteFile";
import { deleteSelectedFiles } from "../../lib/deleteSelection";
import { mActions, mConfirm, mPrompt, mSelect, mTargets } from "../../services/mobileDialogs";
import { getWindowClass, subscribeWindowClass } from "../../services/windowClass";
import { calendarPickerOptions, createEntryEvent, parseDueValue, writableCalendarsOf } from "@plainva/ui";
import {
  barFor,
  isMilestone,
  chipPaletteIndex,
  chipClass,
  BaseSearchField,
  baseSearchMetadata,
  baseSearchRevision,
  filterRowsBySearch,
  plainCellText,
  useBaseSearch,
  cardColorOf,
  noteCardTint,
  type CardColorProperty,
  compareByTime,
  compareRows,
  dayKey,
  dayPartOf,
  edgeDrag,
  entryDayKeys,
  rangeRows,
  stepCursor,
  stepWindow,
  timeLabel,
  DateJumpPicker,
  useWeekStartDay,
  layoutSpanningEvents,
  windowAround,
  windowDays,
  type CalendarCursor,
  type TimelineWindow,
} from "@plainva/ui";
import { createPimEvent, listPimAccounts, listPimCalendars } from "../../services/pim/pimService";
import { buildEntryPeek } from "./entryPeek";
import { EntryPeekSheet } from "./EntryPeekSheet";
import { ChoiceMark } from "../../components/ChoiceMark";
import { loadPart } from "@plainva/ui/partLoad";

type Row = Record<string, any>;

/** Sentinel for the overflow pill — never a view index, so it cannot collide. */
const MORE_VIEWS = "more-views";
const MORE_SCALES = "more-scales";
/** No proposed values: one map for every database that has none, so nothing re-renders over an empty answer. */
const NO_PROPOSED_CELLS: ReadonlyMap<string, ReadonlyMap<string, ProposedCell>> = new Map();
/** How many properties a card of the gallery names. */
const CARD_PROPERTIES = 3;

/**
 * Full .base experience on mobile (R4, E5 "all views"): table/list/cards/
 * board/calendar/timeline render natively over the shared core query;
 * cells edit through typed sheets, the view configures desktop-style and
 * every write goes through the shared serialize contract + sync chain.
 * `graph` (canvas engine, desktop-only for now) falls back to the table.
 */
const VIEW_ICON: Record<string, typeof Table> = {
  table: Table,
  list: List,
  cards: LayoutGrid,
  board: Columns3,
  calendar: CalendarDays,
  timeline: GanttChart,
  graph: Waypoints,
  pinboard: StickyNote,
};

/** Sequences asynchronous queries without coupling the token to render state. */
class QueryEpoch {
  private value = 0;
  next() { return ++this.value; }
  matches(value: number) { return value === this.value; }
}

export function BaseScreen({
  vault,
  path,
  onBack,
  onOpenNote,
  onNewPinboardEntry,
  initialConfigOpen,
  onRenamed,
}: {
  vault: MobileVault;
  path: string;
  onBack: () => void;
  /** The screen follows its database when it was moved outside Plainva (issue 110). */
  onRenamed?: (to: string) => void;
  onOpenNote: (path: string) => void;
  /**
   * Opens the "New entry" page for a draft the pinboard just created (plan
   * Befunde 2026-09-24, E17) — a page of its own, not a sheet: the keyboard
   * and the formatting bar need the room.
   */
  onNewPinboardEntry: (entry: PinboardEntryRef) => void;
  /** Fresh databases open with the configure sheet up (E3 mini wizard). */
  initialConfigOpen?: boolean;
}) {
  const { t, i18n: i18nInstance } = useTranslation();
  const title = path.split("/").pop()!.replace(/\.base$/i, "");
  const cache = useMemo(() => pinboardCache(vault.queryService ?? vault.files), [vault.queryService, vault.files]);
  const snapshot = useMemo(() => cache.base<{ loaded: LoadedBase; rows: Row[]; viewIndex: number }>(path), [cache, path]);
  const [loaded, setLoaded] = useState<LoadedBase | null>(() => snapshot?.loaded ?? null);
  const [viewIndex, setViewIndex] = useState(() => snapshot?.viewIndex ?? 0);
  const [allRows, setRows] = useState<Row[] | null>(() => snapshot?.rows ?? null);
  // The database file moved or vanished outside Plainva (issue 110, E9): the
  // screen looks for it by the content hash the index stored and follows a
  // proven move — with bookmarks and pinboard places — or asks "Moved?", or
  // shows the missing state. A config change that found its file gone waits
  // here and goes with the file once it is found; it never recreates the
  // file at its old place unless the reader says so. `loadFailed` without a
  // lookup: the file is there but could not be read — the screen used to
  // show an empty database then, whose next change would have overwritten it.
  // What waits: the config shown before the first change that waits, and the config now (B20).
  // With which view of the one is which of the other (`viewLineage.ts`).
  const [pendingConfig, setPendingConfig] = useState<{ shown: any; next: any; lineage?: ViewLineage } | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const missing = useOpenFileLookup(vault, path, {
    onRenamed,
    carry: async (to) => {
      if (pendingConfig === null) return true;
      try {
        await saveBaseConfig(vault, to, pendingConfig.next, { shown: pendingConfig.shown, lineage: pendingConfig.lineage });
        return true;
      } catch (e) {
        console.error("[BaseScreen] carrying the database change to the moved file failed", e);
        toast.error(t("editor.saveFailed"));
        return false;
      }
    },
  });
  const { look: lookForFile, remember: rememberFile } = missing;
  // The search of the database (finding 2026-09-19). Only the pinboard had one,
  // although nothing about it was the pinboard's. It narrows the rows at the
  // SOURCE — everything below reads `rows` — so table, list, cards, board,
  // calendar, timeline and graph get it at once, together with the selection
  // and the summaries, and no view grows a search of its own. The pinboard
  // keeps its own field (it composes with the label chips), so this one steps
  // aside there. Kept per database for the session; never written to the file.
  const searchKey = `${path}#search`;
  const [searchText, setSearchText] = useState(() => cache.session(searchKey).search);
  const [searchOpen, setSearchOpen] = useState(() => cache.session(searchKey).search.trim() !== "");
  useEffect(() => { cache.updateSession(searchKey, { search: searchText }); }, [cache, searchKey, searchText]);
  const searchView = loaded?.config?.views?.[viewIndex];
  const searchColumns = useMemo<string[]>(() => {
    const bare = (c: unknown) => String(c).replace(/^note\./, "");
    const shown = Array.isArray(searchView?.order) ? searchView.order.map(bare) : [];
    // What a board GROUPS by is on screen as the column head, so a reader types
    // it ("paused") although it is no column of the card. A board without a
    // saved group falls back to "status", as the board itself does.
    const structural = searchView?.type === "board" ? [searchView.groupBy ?? "status", searchView.boardLaneBy].filter((c): c is string => typeof c === "string" && c !== "").map(bare) : [];
    return [...new Set([...shown, ...structural])];
  }, [searchView]);
  const searchPaths = useMemo(() => (allRows ?? []).map((r) => String(r["file.path"] ?? "")), [allRows]);
  const searchMetadata = useMemo(() => baseSearchMetadata(allRows ?? [], searchColumns, (row, col) => plainCellText(row[col])), [allRows, searchColumns]);
  const searchRevision = useMemo(() => baseSearchRevision(allRows ?? []), [allRows]);
  const baseSearch = useBaseSearch(vault.queryService, searchPaths, searchText, searchMetadata, cache, searchKey, searchRevision);
  const rows = useMemo(
    () => (allRows === null ? null : filterRowsBySearch(allRows, baseSearch.matches)),
    [allRows, baseSearch.matches]
  );
  const [queryEpoch] = useState(() => new QueryEpoch());
  useEffect(() => () => { queryEpoch.next(); }, [vault, path, queryEpoch]);
  const [cellEdit, setCellEdit] = useState<CellEditTarget | null>(null);
  const [cellEditCanComment, setCellEditCanComment] = useState(false);
  const [cellEditCanWrite, setCellEditCanWrite] = useState(false);
  const [showConfig, setShowConfig] = useState(!!initialConfigOpen);
  /** The Templates sheet: the templates of this database first, one entry from any of them, the assignment. */
  const [showTemplates, setShowTemplates] = useState(false);
  const [showExport, setShowExport] = useState(false);
  const [propEdit, setPropEdit] = useState<string | null>(null);
  /** Long-press target (S20): the entry menu, shared by every view. */
  const [rowMenu, setRowMenu] = useState<{ path: string; title: string } | null>(null);
  /** The peeked entry, by path — the model is rebuilt from the live rows. */
  const [peekPath, setPeekPath] = useState<string | null>(null);
  /**
   * Selecting several entries (plan Mehrfachauswahl, P3). Held rather than
   * clicked: on a phone a tap is already taken — it opens the note or the cell
   * editor. Hold opens the row sheet, and "select several" is its first NAMED
   * entry (the rule from 2026-08-13: a gesture nobody can see is not a feature).
   */
  const selRows = useMemo(
    () => (rows ?? []).map((r) => ({ path: String(r["file.path"] ?? "") })),
    [rows]
  );
  const rowSel = useRowSelection(`${path}#${viewIndex}`, selRows);
  /** Expanded sub-item rows (S22) — app-side, default collapsed like desktop. */
  const [expandedSubItems, setExpandedSubItems] = useState<ReadonlySet<string>>(() => new Set());
  const toggleSubItemExpand = (p: string) =>
    setExpandedSubItems((prev) => {
      const next = new Set(prev);
      if (next.has(p)) next.delete(p);
      else next.add(p);
      return next;
    });
  // One cursor for the calendar (S21b, mirroring S20): a period and an anchor
  // DAY. The month stays the entry point — on 375 px it is the only period that
  // shows a shape at a glance; week and day are lists, because seven columns of
  // content are unreadable at that width.
  const [calCursor, setCalCursor] = useState<CalendarCursor>(() => ({ range: "month", day: dayKey(new Date()) }));
  const calMonth = useMemo(() => new Date(`${calCursor.day}T00:00:00`), [calCursor.day]);
  const [tlWindow, setTlWindow] = useState<TimelineWindow>(() => windowAround(dayKey(new Date()), "threeWeeks"));

  // The same week start the calendar area uses — a database calendar that
  // begins on a different day than the calendar next to it would be two
  // truths about the same week.
  const weekStart = useWeekStartDay();
  // The date jump sheet behind the calendar view's title (plan Kalender
  // 2026-09-10, P3) — the same picker as the calendar area's.
  const [calJumpOpen, setCalJumpOpen] = useState(false);
  // A horizontal drag on the calendar view pages the period (P4) — the same
  // step the head's arrows take.
  const [calSwipe, calSwipeHandlers] = usePageSwipe((dir) => setCalCursor((c) => stepCursor(c, dir)));
  // Real appointments behind the calendar view (S18b). Device-local: a way of
  // looking, not part of the database.
  const [showEvents, setShowEvents] = useState(false);
  const [eventBackdrop, setEventBackdrop] = useState<Map<string, { count: number }>>(new Map());
  // A sync or a write on its way changes the backdrop, as on the desktop (issue 119):
  // the phone's runtime sends `m-pim-changed` for both.
  const pimTick = usePimTick();
  useEffect(() => {
    let alive = true;
    if (!showEvents) {
      setEventBackdrop(new Map());
      return;
    }
    const from = new Date(calMonth.getFullYear(), calMonth.getMonth(), 1).getTime();
    const to = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1).getTime();
    void listShownPimEvents(from, to)
      .then((rows) => {
        if (!alive) return;
        const map = new Map<string, { count: number }>();
        for (const row of rows) {
          // A span counts on every day it covers — the question is "what else
          // is on this day".
          for (const key of eventDayKeys(row)) map.set(key, { count: (map.get(key)?.count ?? 0) + 1 });
        }
        setEventBackdrop(map);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [showEvents, calMonth, pimTick]);
  const config = loaded?.config;
  // One overdue rule for every view, the desktop's too (issues #83/#84): only a
  // database with a completion model can have overdue rows, and a done row
  // never is one. Computed once per config, read by cards, board, calendar
  // and timeline below.
  const dueModel = useMemo(() => dueModelOf(config), [config]);
  // Memoized so downstream memo/callback deps stay referentially stable
  // (react-hooks lint since the pinboard's patchActiveView joined, P6).
  const windowClass = useSyncExternalStore(subscribeWindowClass, getWindowClass);
  const views: any[] = useMemo(() => (Array.isArray(config?.views) ? config.views : []), [config]);
  // Remember the view by name whenever it changes (P6) — app-side, never in the file.
  useEffect(() => {
    if (!loaded || views.length === 0) return;
    setLastActiveView(vault.vaultId, path, viewStateName(views[viewIndex], viewIndex));
  }, [loaded, views, viewIndex, vault.vaultId, path]);
  const view: any = useMemo(() => views[viewIndex] ?? {}, [views, viewIndex]);
  /* Measured at 375 px: three pills already fill the row and the fourth was
     clipped, so a phone shows two and the menu. A wider window has the space
     for more and folds later. */
  /* The period selector shares its row with the navigation, which leaves it
     about a label and a half at 375 px — measured, "Quartal" was being cut to
     "Q". So the phone shows the CURRENT period and folds the rest: a switcher
     that reads as a dropdown is still a switcher, a label cut to one letter is
     not a label. */
  const scaleSlots = useMemo(() => {
    const options = [
      { value: "week", label: t("database.scaleWeek"), testId: "base-tl-week" },
      { value: "threeWeeks", label: t("database.scaleThreeWeeks"), testId: "base-tl-3w" },
      { value: "quarter", label: t("database.scaleQuarter"), testId: "base-tl-quarter" },
    ];
    return splitOverflow(options, windowClass === "compact" ? 2 : 6, (o) => o.value === tlWindow.scale);
  }, [t, windowClass, tlWindow.scale]);
  const viewSlots = useMemo(
    () =>
      splitOverflow(
        views.map((v, index) => ({ view: v, index })),
        windowClass === "compact" ? 3 : 6,
        (entry) => entry.index === viewIndex,
      ),
    [views, viewIndex, windowClass],
  );
  // Pull-to-refresh re-queries through the m-vault-changed listener below.
  // Off on the graph view: its page is a non-scrolling flex column and the
  // canvas owns one-finger drags (pan), so PTR would otherwise fire on a pan.
  const ptrRef = useRef<HTMLDivElement>(null);
  const [resizingCol, setResizingCol] = useState<string | null>(null);
  const tableElRef = useRef<HTMLTableElement | null>(null);
  const colElsRef = useRef<Record<string, HTMLTableColElement | null>>({});
  const thElsRef = useRef<Record<string, HTMLElement | null>>({});
  const colResizeRef = useRef<{ col: string; startX: number; startW: number; startTotal: number } | null>(null);
  const ptrIndicator = usePullToRefresh(
    ptrRef,
    undefined,
    String(view.plainva?.render ?? view.type ?? "table") !== "graph",
  );

  useEffect(() => {
    let stale = false;
    setLoaded(snapshot?.loaded ?? null);
    setRows(snapshot?.rows ?? null);
    setViewIndex(snapshot?.viewIndex ?? 0);
    setLoadFailed(false);
    void loadBase(vault, path)
      .then((l) => {
        if (stale) return;
        setLoaded(l);
        rememberFile();
        // The view this database was last left on (P6, Build-91 feedback) —
        // by name, the desktop's rule; a restored session lands on the
        // pinboard, not on view 0.
        setViewIndex(resolveViewIndex(l.config?.views, getLastActiveView(vault.vaultId, path)));
      })
      .catch(() => {
        if (stale) return;
        // Moved or deleted outside Plainva? Looked for (issue 110, E9). Never
        // an empty stand-in: its next change would write it over the file.
        setLoadFailed(true);
        lookForFile();
      });
    return () => {
      stale = true;
    };
  }, [vault, path]); // eslint-disable-line react-hooks/exhaustive-deps

  const requery = useCallback(
    (cfg: any, idx: number) => {
      const epoch = queryEpoch.next();
      void queryView(vault, cfg, idx)
        .then((next) => {
          if (!queryEpoch.matches(epoch)) return;
          setRows(next);
          if (next.length <= 4000) cache.rememberBase(path, { loaded: { config: cfg, stem: title }, rows: next, viewIndex: idx });
        })
        .catch(() => { if (queryEpoch.matches(epoch)) toast.warning(t("pinboard.loadFailed")); });
    },
    [vault, cache, path, title, t, queryEpoch],
  );

  // One property write of this screen. Answers whether the value reached the
  // note, and says so when it did not: three of the four ways to write a cell
  // here had no `.catch`, and the fourth announced a retry that nothing makes
  // (finding 2026-10-09). The rows come from the index and are queried anew
  // only after a write that landed, so a cell goes on showing the note's value.
  const writeCell = useCallback(
    async (notePath: string, col: string, value: unknown): Promise<boolean> => {
      try {
        await commitCellValue(vault, notePath, col, value);
        return true;
      } catch (e) {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
        return false;
      }
    },
    [vault, t],
  );

  useEffect(() => {
    if (!config) return;
    requery(config, viewIndex);
  }, [config, viewIndex, requery]);

  // External updates (sync pull, counterpart edits) land here.
  useEffect(() => {
    const onChanged = () => {
      if (config) requery(config, viewIndex);
    };
    window.addEventListener("m-vault-changed", onChanged);
    return () => window.removeEventListener("m-vault-changed", onChanged);
  }, [config, viewIndex, requery]);

  /**
   * Writes the config of this database — never to a place its file has left
   * (issue 110, E9): the change then waits and goes with the file once found.
   * Answers whether it was written; `shown` is the config the screen showed
   * before `next`, `change` what the change did to its list of views.
   */
  const persistConfig = useStableHandler(async (next: any, shown?: any, change?: ViewsChange): Promise<boolean> => {
    const lineage = shown !== undefined ? lineageBetween(shown, next, change) : undefined;
    try {
      // Onto the file as it lies there (finding B20): only what changed against
      // the config shown is set, a change made elsewhere meanwhile stays — and
      // is shown from now on.
      const saved = await saveBaseConfig(vault, path, next, { shown, lineage });
      if (saved.config !== next) {
        setLoaded((now) => (now && now.config === next ? { ...now, config: saved.config } : now));
        // The active view follows its view, not its place: the file may have moved, added or removed views.
        setViewIndex((i) => (saved.placeOf[i] >= 0 ? saved.placeOf[i] : i));
      }
      setPendingConfig(null);
      rememberFile();
      return true;
    } catch (e) {
      if (isFileNotFound(e)) {
        // Measured from what was shown before the first change that waits.
        setPendingConfig((waiting) => ({ shown: waiting ? waiting.shown : shown, next, lineage: waiting ? composeLineage(waiting.lineage, lineage) : lineage }));
        lookForFile();
        return false;
      }
      // The database was not written, and nothing writes it again (finding
      // 2026-10-09): "retrying in the background" is the editor's sentence,
      // whose saver does retry. The screen goes back to the database it
      // showed, unless something else changed it since — as the desktop
      // does (finding 2026-10-21): it went on showing a config no file held,
      // and the next change made here wrote it along.
      if (shown !== undefined) setLoaded((now) => (now && now.config === next ? { ...now, config: shown } : now));
      // The view it changed is gone from the file: what the file holds now is shown.
      if (e instanceof BaseConfigChangeRefusedError) void loadBase(vault, path).then(setLoaded, () => {});
      // With its reason, as the desktop says it (Sammelplan § 3.87 no. 1): an open conflict is named as one.
      toast.error(t("writeFailed.databaseSave", { reason: errorText(e) }));
      return false;
    }
  });
  /** "Save here again": the reader brings the database back where it was, with the waiting change. */
  const restoreHere = useStableHandler(async (): Promise<void> => {
    if (pendingConfig === null) return;
    let saved: { config: any; placeOf: number[] };
    try {
      saved = await saveBaseConfig(vault, path, pendingConfig.next, { recreate: true, shown: pendingConfig.shown, lineage: pendingConfig.lineage });
    } catch (e) {
      console.error("[BaseScreen] saving the database back failed", e);
      toast.error(t("editor.saveFailed"));
      return;
    }
    setLoaded({ config: saved.config, stem: title });
    // The active view follows its view onto the file that stands there again (B20).
    setViewIndex((i) => (saved.placeOf[i] >= 0 ? saved.placeOf[i] : i));
    setPendingConfig(null);
    setLoadFailed(false);
    missing.clear();
    rememberFile();
    window.dispatchEvent(new CustomEvent("m-vault-changed"));
  });

  /** Clone-mutate-save-requery — the single write path for config changes; `change` says what it did to the list of views. */
  const mutateConfig = (mutate: (cfg: any) => void, change?: ViewsChange) => {
    if (!loaded) return;
    const next = JSON.parse(JSON.stringify(loaded.config));
    mutate(next);
    setLoaded({ ...loaded, config: next });
    void persistConfig(next, loaded.config, change);
  };

  /**
   * The one question a database without a storage folder needs answered
   * (Build-91 feedback, P2): where do new entries go? A tag-sourced base has
   * no folder of its own; this used to open the whole configuration sheet in
   * silence and write nothing, the tester's text left in the form. The
   * desktop asks exactly this — the answer is persisted in the base, the
   * folder is created, and the caller carries on with what it was doing.
   * Resolves to the updated config and folder, or null when cancelled.
   */
  const askStorageFolder = useCallback(async (): Promise<{ config: any; folder: string } | null> => {
    if (!loaded) return null;
    const target = resolveNewItemTarget(loaded.config);
    const mode = newItemFolderMode(target) ?? "setup";
    const hint =
      mode === "choice"
        ? t("database.newItemFolderChoiceHint")
        : target.inheritTags.length > 0
          ? t("database.newItemFolderSetupTagHint")
          : t("database.newItemFolderSetupHint");
    const answer = await mPrompt({
      title: t("database.newItemFolderTitle"),
      message: hint,
      initial: suggestNewItemFolder(path, loaded.config, target),
      placeholder: t("database.newItemFolderPlaceholder"),
    });
    if (answer.cancelled) return null;
    const next = applyNewItemFolder(loaded.config, answer.value, mode);
    if (!next) return null;
    const folder: string = next.newItemFolder;
    // The folder must exist before a note can land in it; an already
    // existing folder counts as success (same contract as the desktop).
    try {
      await vaultOps.createFolder(vault, folder);
    } catch {
      if (!(await vault.files.exists(folder).catch(() => false))) {
        // The folder was not created and nothing tries again: the desktop's
        // sentence for it, not the editor's "retrying" (finding 2026-10-09).
        toast.error(t("database.createFolderFailed"));
        return null;
      }
    }
    setLoaded({ ...loaded, config: next });
    // No entry for a database that was not saved — as on the desktop.
    if (!(await persistConfig(next, loaded.config))) return null;
    return { config: next, folder };
  }, [loaded, path, vault, t, persistConfig]);

  const columnsPool = useMemo(() => {
    const set = new Set<string>(Object.keys(config?.columns ?? {}).filter((key) => key !== "plainva"));
    for (const r of rows ?? []) {
      for (const k of Object.keys(r)) if (!k.startsWith("file.") && k !== "plainva") set.add(k);
    }
    // `file.day` is the one `file.` key a view may CHOOSE: a calendar places
    // rows by it (plan Journal-Erweiterungen, X8).
    if ((rows ?? []).some((r) => r[FILE_DAY] !== undefined)) set.add(FILE_DAY);
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [config, rows]);

  /**
   * A column a view needs (Sammelplan § 3.71 no. 1): a date for a calendar
   * or timeline, a selection for a board — the desktop's dialog for a
   * missing field, in the phone's questions. The new property is
   * written (empty) into the shown notes first, then the view takes it, so
   * the rows queried for the saved view already carry it. What failed is
   * counted; the column is created either way.
   */
  const createViewColumn = (kind: "date" | "select") => {
    void (async () => {
      const { value, cancelled } = await mPrompt({ title: t("database.createNewField"), placeholder: t("database.newFieldName") });
      const name = value.trim();
      if (cancelled || !name) return;
      if (!isValidNewPropertyName(name, columnsPool, "")) {
        toast.error(t("properties.renameInvalid"));
        return;
      }
      let input = "select";
      if (kind === "date") {
        const picked = await mSelect({
          title: t("database.dateFieldFormatLabel"),
          options: [
            { value: "date", label: t("database.typeDateOnly") },
            { value: "datetime", label: t("database.typeDateTime") },
          ],
          value: "date",
        });
        if (picked === null) return;
        input = picked;
      }
      try {
        sayRewriteOutcome(await fillBaseProperty(vault, notesMissingProperty(rows ?? [], name), name), toast);
      } catch (e) {
        toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
      }
      mutateConfig((cfg) => {
        // Through the shared view edits (R16): a database without views gets one of the type shown.
        const fallback = { type: view.type };
        const withCol = withColumn(cfg, name, (col) => ({ ...col, input }));
        Object.assign(cfg, patchView(withCol, activeIn(withCol, viewIndex, fallback), { [kind === "date" ? "dateField" : "groupBy"]: name }, { fallback }).config);
      });
    })();
  };

  // What a board groups its cards by: the view's own choice, else the select
  // column called "status", else the first select column. Decided here, once,
  // for the board itself and for everything that has to name the same
  // property — the drag, and the values proposed for it (plan KI-Harness P5-4).
  const boardGroupBy: string | null = useMemo(() => {
    const isSelect = (col: string) => String(config?.columns?.[col]?.input ?? "") === "select";
    return view.groupBy ?? columnsPool.find((c) => isSelect(c) && c.toLowerCase() === "status") ?? columnsPool.find(isSelect) ?? null;
  }, [view, config, columnsPool]);

  const columnLabel = useCallback(
    (col: string): string => {
      if (col === "file.tasks") return t("database.colChecklist");
      if (col === FILE_DAY) return t("database.colDay");
      const display = config?._obsidian?.properties?.[toPropId(col)]?.displayName;
      return typeof display === "string" && display.trim() ? display : capitalizeFirst(col);
    },
    [config, t],
  );

  const orderedColumns: string[] = useMemo(
    () =>
      (Array.isArray(view.order) ? view.order : [])
        .map((key: string) => key.replace(/^note\./, ""))
        .filter((key: string) => key !== "file.name" && !key.startsWith("file.")),
    [view],
  );

  // Open property comments of the notes this database shows (Stufe E, E2).
  // ONE read of the bundle per open - it holds them all anyway; a write on any
  // screen raises the same window event the comments overview listens to.
  const [noteComments, setNoteComments] = useState<Map<string, WorkspaceCommentRecord[]>>(() => new Map());
  // Who signed a proposed value, by author id: the names the comments keep. An app's id alone is a row of random letters.
  const [commentAuthors, setCommentAuthors] = useState<ReadonlyMap<string, string>>(() => new Map());
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () => {
      listAllMobileComments(vault)
        .then((map) => { if (alive) setNoteComments(map); })
        .catch(() => { if (alive) setNoteComments(new Map()); });
      listMobileCommentAuthors(vault)
        .then((names) => { if (alive) setCommentAuthors(names); })
        .catch(() => undefined);
    };
    load();
    const onChanged = () => { clearTimeout(timer); timer = setTimeout(load, 150); };
    window.addEventListener("plainva-workspace-comments-changed", onChanged);
    return () => { alive = false; clearTimeout(timer); window.removeEventListener("plainva-workspace-comments-changed", onChanged); };
  }, [vault]);

  // The values somebody proposes for the entries this database shows (plan
  // KI-Harness P5-4), read from the same comments — the desktop's twin: per
  // entry and column, the open suggestion that proposes this column's
  // property. Only where this view shows a CELL for it (`proposalColumns`):
  // the phone's list shows all visible columns per entry and its cards three, a
  // calendar none — and what the line above the rows counts is what the
  // reader sees.
  const proposedColumns = useMemo(() => {
    const kind = String(view.plainva?.render ?? view.type ?? "table");
    const render = kind === "cards" || kind === "card" ? "gallery" : kind;
    const shown = render === "gallery" ? orderedColumns.slice(0, CARD_PROPERTIES) : orderedColumns;
    const laneBy = typeof view.boardLaneBy === "string" && view.boardLaneBy ? view.boardLaneBy : null;
    return proposalColumns(render, shown, config?.columns, { groupBy: boardGroupBy, laneBy });
  }, [view, orderedColumns, config, boardGroupBy]);
  const proposedCells = useMemo(() => {
    if (noteComments.size === 0 || proposedColumns.length === 0 || !rows) return NO_PROPOSED_CELLS;
    const rowsByPath = new Map(rows.map((r) => [String(r["file.path"] ?? ""), r]));
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [path, comments] of noteComments) { if (rowsByPath.has(path)) entries.push({ path, comments }); }
    if (entries.length === 0) return NO_PROPOSED_CELLS;
    return buildProposedCells(entries, (path) => rowsByPath.get(path), proposedColumns);
  }, [noteComments, rows, proposedColumns]);

  // The anchor names the note's BARE frontmatter key; this database answers with
  // the column carrying it today, following a rename the same way the note's own
  // context sheet does. Only columns this view shows can take a dot. A proposal
  // the cell SHOWS is not counted among its remarks as well.
  const commentedProperties = useMemo(() => {
    if (noteComments.size === 0 || orderedColumns.length === 0 || !rows) return new Map<string, Map<string, number>>();
    const rendered = new Set(orderedColumns);
    const shown = new Set(rows.map((r) => String(r["file.path"] ?? "")));
    const inCells = proposedCellComments(proposedCells);
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [path, comments] of noteComments) { if (shown.has(path)) entries.push({ path, comments: inCells.size > 0 ? comments.filter((c) => !inCells.has(c.commentId)) : comments }); }
    if (entries.length === 0) return new Map<string, Map<string, number>>();
    const aliasOf = propertyAliasResolver(config?.columns ? [{ columns: config.columns }] : []);
    return buildPropertyCommentCells(entries, (key) => rendered.has(key), aliasOf);
  }, [noteComments, rows, orderedColumns, config, proposedCells]);

  /** What "all" means for the line above the rows: the proposed values of the entries and columns this view shows. */
  const proposedShown = useMemo(
    () => (proposedCells.size === 0 || !rows ? [] : listProposedCells(proposedCells, rows.map((r) => String(r["file.path"] ?? "")), proposedColumns)),
    [proposedCells, rows, proposedColumns],
  );

  // The assistant at this database (plan KI-Harness P5-4), the desktop's
  // twin: a column filled with proposed values, and a filter from a sentence.
  // Absent while the AI is off on this device — no door of it is drawn then.
  // The session as the loader holds it: a database never makes it, so it loads nothing of the AI while the AI is
  // off (review of L5, 2026-11-25) — the desktop's database reads the shell's session the same way.
  const baseAi = useBaseAi(useMobileAiSession(), path, { sealed: vault.workspaceRuntime !== null });
  const aiHarness = useAiModule();
  /** The column as a run fills it; null for one no run takes, and while filling is not offered here. */
  const fillColumnFor = (col: string): FillColumn | null => {
    if (!baseAi?.canFill || !rows || !aiHarness) return null;
    const schema = config?.columns?.[col];
    return aiHarness.fillColumnOf(col, columnLabel(col), schema, schema?.input ? undefined : inferColumnType(rows, col));
  };
  // The plan first, as a question: how many entries, that each note is read on its own, that nothing is written.
  const askFill = useStableHandler(async (col: string) => {
    const column = fillColumnFor(col);
    if (!column || !baseAi || !rows || !aiHarness) return;
    // An entry a value already waits for is not asked again: a second run must not lay a second value beside the first.
    const rowsByPath = new Map(rows.map((r) => [String(r["file.path"] ?? ""), r]));
    const entries: { path: string; comments: readonly WorkspaceCommentRecord[] }[] = [];
    for (const [notePath, comments] of noteComments) { if (rowsByPath.has(notePath)) entries.push({ path: notePath, comments }); }
    const waiting = new Set(entries.length > 0 ? buildProposedCells(entries, (notePath) => rowsByPath.get(notePath), [col]).keys() : []);
    const plan = aiHarness.fillRows(rows, col, waiting);
    const lines = fillPlanLines(t, plan, baseAi.model);
    if (plan.missing === 0) {
      toast.info(lines[0]!);
      return;
    }
    if (!baseAi.model) {
      toast.error(t("database.fill.refused.no-model"));
      return;
    }
    const start = await mConfirm({ title: t("database.fill.title", { column: column.label }), message: lines.join("\n\n"), confirmLabel: t("database.fill.start") });
    if (start) void baseAi.startFill(column, plan.rows);
  });

  /**
   * The comment count on a cell. A SPAN, never a button: it rides inside the
   * <button> of a card property as often as inside a table cell, and a button
   * in a button is invalid HTML that kills the inner control (issue #34).
   */
  /**
   * The two ways from a database into a remark (finding 2026-09-04), the
   * desktop's twin: the dot opens the entry ON its thread, the cell sheet
   * starts one on that property. Both park the shared jump and let the note
   * screen do the rest - it owns the sheet, this screen owns the table.
   */
  const openPropertyComments = (path: string, col: string) => {
    const commentId = findPropertyCommentThread(noteComments.get(path) ?? [], col, propertyAliasResolver(config?.columns ? [{ columns: config.columns }] : []));
    requestCommentJump(commentId ? { path, commentId } : { path, property: col });
    onOpenNote(path);
  };

  const composePropertyComment = (path: string, col: string) => {
    requestCommentJump({ path, property: col });
    onOpenNote(path);
  };

  const commentDot = (path: string, col: string) => {
    const count = commentedProperties.get(path)?.get(col) ?? 0;
    if (count === 0) return null;
    return (
      <button
        type="button"
        className="m-prop-comments"
        data-testid={`cell-comments-${col}`}
        aria-label={t("comments.commentThreadCount", { count })}
        onClick={(e) => { e.stopPropagation(); openPropertyComments(path, col); }}
      >
        <MessageSquare size={ICON.meta} />
        {count}
      </button>
    );
  };

  const rowTitle = (r: Row) => String(r["file.name"] ?? "");
  const rowPath = (r: Row) => String(r["file.path"] ?? "");
  /**
   * While a selection exists the tap belongs to it — the same rule the file
   * browser follows. Opening a note mid-selection would drop the person out of
   * what they were building.
   */
  const openOrSelect = (p: string) => {
    if (rowSel.active) rowSel.toggle(p);
    else onOpenNote(p);
  };

  /**
   * Column input type: the schema wins; untyped columns infer from the
   * tapped value (desktop parity — a bare `done: false` edits as a checkbox,
   * a bare wiki-link column as a relation, not as free text).
   */
  const columnInput = (col: string, sample?: unknown): string => {
    const schema = config?.columns?.[col]?.input;
    if (schema) return String(schema);
    if (sample !== undefined && sample !== null) {
      const inferred = inferType(sample, col);
      if (inferred === "link") return "relation";
      return inferred;
    }
    return "text";
  };
  const isReverse = (col: string) => !!config?.columns?.[col]?.reverseOf;
  /** The view's sub-items key (S22) — absent means a flat table. */
  const subItemsProperty: string | null =
    typeof view.subItemsProperty === "string" && view.subItemsProperty ? view.subItemsProperty : null;

  const cellText = (v: unknown): string => {
    if (v == null) return "";
    if (v === true) return "☑";
    if (v === false) return "☐";
    if (Array.isArray(v)) return v.map((x) => cellText(x)).join(", ");
    const s = String(v);
    const wiki = parseWikiLinkValue(s);
    return wiki ? wiki.display : s;
  };

  /** Cell display honoring the per-view date format (E3, desktop contract). */
  const displayCell = (col: string, v: unknown): string => {
    if (v == null || v === "") return "";
    const input = columnInput(col, v);
    if (input === "date" || input === "datetime") {
      const fmt = (view.dateFormat ?? "default") as "default" | "long" | "iso" | "relative";
      return formatDateValue(String(v), input === "datetime", i18nInstance.language, fmt);
    }
    // A rating reads as its marks even where the cell is text: the number
    // alone would say nothing about the scale (plan Journal-Erweiterungen, E5).
    if (input === "rating") {
      const max = clampRatingMax(config?.columns?.[col]?.ratingMax);
      const glyph = String(config?.columns?.[col]?.ratingGlyph ?? DEFAULT_RATING_GLYPH);
      const on = clampRating(v, max);
      return `${glyph.repeat(on)}${"·".repeat(Math.max(0, max - on))}`;
    }
    return cellText(v);
  };

  /**
   * Free text of a cell when it carries a link (parity `base-cell-text-links`):
   * `[[wiki|alias]]`, `[label](target)` or a bare `https://…`. Absent while
   * rows are being selected (taps toggle selection) and for dedicated `url`
   * columns, whose entire value is the address and whose tap opens the cell
   * sheet (for editing and its guarded "Open" action).
   */
  const inlineLinkText = (col: string, v: unknown): string | null => {
    if (rowSel.active || isReverse(col)) return null;
    const input = columnInput(col, v);
    if (input !== "text") return null;
    const raw = typeof v === "string" ? v : Array.isArray(v) ? v.map(String).join(", ") : null;
    return raw && hasInlineLinks(raw) ? raw : null;
  };

  /**
   * A free-text cell with its links alive (parity `base-cell-text-links`): a tap
   * on a wiki link, a Markdown link or a web address follows it; a tap on any
   * other word is the cell's and opens its editor, as before.
   */
  const cellContent = (r: Row, col: string): ReactNode => {
    const val = r[col];
    const raw = inlineLinkText(col, val);
    if (raw) {
      return (
        <InlineTextLinks
          text={raw}
          onOpenLink={(target, kind) => void openLink({ text: target, kind, sourcePath: rowPath(r) }, { vault, onOpenNote })}
          onOpenExternal={(url) => void getPlatformServices().openExternal(url).catch(() => undefined)}
        />
      );
    }
    if (val != null && val !== "") {
      const input = columnInput(col, val);
      const fromPath = rowPath(r);
      const renderWikiChip = (item: string, idx: number) => {
        const parsed = parseWikiLinkValue(item);
        const target = parsed?.target ?? item.replace(/^\[\[/, "").replace(/\]\]$/, "");
        const display = parsed?.display ?? target;
        const broken = linkLookup != null && !wikiTargetPath(target, linkLookup, fromPath);
        return (
          <span
            key={idx}
            role={rowSel.active ? undefined : "button"}
            tabIndex={rowSel.active ? undefined : 0}
            className={broken ? "pv-chip pv-chip-broken" : chipClass(display)}
            onClick={rowSel.active ? undefined : (e) => {
              e.stopPropagation();
              void openLink({ text: target, kind: "wiki", sourcePath: fromPath }, { vault, onOpenNote });
            }}
            onKeyDown={rowSel.active ? undefined : (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                void openLink({ text: target, kind: "wiki", sourcePath: fromPath }, { vault, onOpenNote });
              }
            }}
          >
            <span className="pv-chip-text">{display}</span>
          </span>
        );
      };
      if (input === "relation" || input === "link" || isReverse(col)) {
        const arr = (Array.isArray(val) ? val : [val]).map((x) => String(x).trim()).filter(Boolean);
        if (arr.length > 0) return <span className="pv-chips">{arr.map(renderWikiChip)}</span>;
      }
      if (input === "select" || input === "status" || input === "multiselect") {
        const arr = splitMultiValue(val);
        const options: any[] = Array.isArray(config?.columns?.[col]?.options) ? config.columns[col].options : [];
        if (arr.length > 0) {
          return (
            <span className="pv-chips">
              {arr.map((item, idx) => {
                const meta = options.find((o) => String(o?.value) === item);
                const label = meta?.label ? String(meta.label) : item;
                return (
                  <span key={idx} className={chipClass(label, meta?.color)}>
                    <span className="pv-chip-text">{label}</span>
                  </span>
                );
              })}
            </span>
          );
        }
      }
      if (Array.isArray(val) && input !== "text") {
        const items = val.map((x) => String(x)).filter((s) => s.trim() !== "");
        const isTags = input === "tags" || /(^|\.)tags$/.test(col);
        if (items.length > 0) {
          return (
            <span className="pv-chips">
              {items.map((item, idx) => {
                if (parseWikiLinkValue(item)) return renderWikiChip(item, idx);
                return (
                  <span key={idx} className={isTags ? chipClass(item) : "pv-chip pv-chip-0"}>
                    <span className="pv-chip-text">{item}</span>
                  </span>
                );
              })}
            </span>
          );
        }
      }
    }
    return displayCell(col, val);
  };

  const openCellEditor = (r: Row, col: string) => {
    if (col.startsWith("file.")) return;
    // A computed reverse column lives in the counterpart notes (Sammelplan
    // § 3.71 no. 3): its cell is the relation's picker over the notes of the
    // database the links come from, and a pick writes the OTHER note's owning
    // property — the desktop's cell does the same. A tap used to open the
    // first linked note; the entry's sheet and the note itself still lead there.
    if (isReverse(col)) {
      const rev = config?.columns?.[col]?.reverseOf;
      setCellEditCanComment(false);
      setCellEditCanWrite(false);
      setCellEdit({
        notePath: rowPath(r),
        col,
        input: "relation",
        value: r[col],
        options: [],
        relationBase: typeof rev?.base === "string" ? rev.base : undefined,
      });
      return;
    }
    const input = columnInput(col, r[col]);
    // Checkboxes toggle in place (no sheet) — unless a value is proposed for
    // this one: then the cell leads to its sheet like every other, because that
    // is where a proposal is decided (plan KI-Harness P5-4).
    if (input === "checkbox" && !proposedCells.get(rowPath(r))?.has(col)) {
      const next = !(r[col] === true);
      void writeCell(rowPath(r), col, next).then((written) => { if (written) requery(config, viewIndex); });
      return;
    }
    // May this device remark on the entry? Asked when the sheet opens, not per
    // render: it is a lookup plus a policy evaluation, and the answer decides
    // whether the sheet offers the action at all (finding 2026-09-04).
    setCellEditCanComment(false);
    void canCommentOnNote(vault, rowPath(r)).then(setCellEditCanComment).catch(() => setCellEditCanComment(false));
    // …and may it write the entry's note? Only asked where a value is proposed
    // for this cell: accepting it writes the note (plan KI-Harness P5-4).
    setCellEditCanWrite(false);
    if (proposedCells.get(rowPath(r))?.has(col)) {
      void noteWorkspaceCapabilities(vault, rowPath(r))
        .then((caps) => setCellEditCanWrite(caps === null || caps.includes("content.write")))
        .catch(() => setCellEditCanWrite(false));
    }
    setCellEdit({
      notePath: rowPath(r),
      col,
      input,
      value: r[col],
      options: config?.columns?.[col]?.options ?? [],
      curated: config?.columns?.[col]?.options !== undefined,
      relationBase: config?.columns?.[col]?.relationBase,
      relationLimit: config?.columns?.[col]?.relationLimit,
    });
  };

  const commitCell = (value: unknown) => {
    const target = cellEdit;
    setCellEdit(null);
    if (!target) return;
    if (isReverse(target.col)) {
      void commitReverseCell(target, value);
      return;
    }
    void writeCell(target.notePath, target.col, value).then((written) => { if (written) requery(config, viewIndex); });
  };

  // Each counterpart note is a write of its own (`editReverseRelation`): one
  // that fails is said, several are counted, and the rows are queried anew,
  // so the cell shows what the notes hold.
  const commitReverseCell = async (target: CellEditTarget, value: unknown) => {
    const rev = config?.columns?.[target.col]?.reverseOf;
    if (!rev || typeof rev.property !== "string") return;
    const listOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === "" ? [] : [String(v)]);
    try {
      const outcome = await editReverseCell(vault, target.notePath, { base: typeof rev.base === "string" ? rev.base : undefined, property: rev.property }, listOf(target.value), listOf(value));
      if (outcome) sayReverseRelationOutcome(outcome, toast);
    } catch (e) {
      toast.error(t("mobile.propertyWriteFailed", { message: errorText(e) }));
    }
    requery(config, viewIndex);
  };

  // ── Proposed values (plan KI-Harness P5-4) ──────────────────────────────
  // A proposed value is a suggestion at its note. The database shows it in
  // its cell and decides it through the operation the note's own sheet runs —
  // one decision per note, with its backup, its version and its place in the
  // sync. Many notes at once ask first, like every bulk change of a database.
  /** How a column writes its values, for the words of a proposed one. */
  const proposedColumn = (col: string): ProposedColumn => ({
    label: columnLabel(col),
    input: config?.columns?.[col]?.input,
    options: config?.columns?.[col]?.options,
    dateFormat: view.dateFormat,
    language: i18nInstance.language,
  });
  /**
   * The proposed value of a cell. A label, never a button: the cell around it
   * is what opens — its sheet carries the proposal on top —, and a button in
   * the button of a card's property would be no control at all (issue #34).
   */
  const proposedChip = (r: Row, col: string) => {
    const cell = proposedCells.get(rowPath(r))?.get(col);
    return cell ? <ProposedValueChip cell={cell} className={displayCell(col, r[col]) ? "m-prop-proposed" : undefined} column={proposedColumn(col)} current={r[col]} /> : null;
  };
  const [proposedBusy, setProposedBusy] = useState(false);
  const decideProposed = useStableHandler(async (list: readonly ProposedCell[], outcome: "applied" | "declined") => {
    if (list.length === 0 || proposedBusy) return;
    const notes = new Set(list.map((cell) => cell.path)).size;
    if (outcome === "applied" && isLargeBulkChange(notes, (allRows ?? rows ?? []).length)) {
      const sure = await mConfirm({ title: t("database.proposedAcceptAllTitle"), message: t("database.proposedAcceptAllMsg", { count: list.length, notes }), confirmLabel: t("comments.suggestApplyAll") });
      if (!sure) return;
    }
    setProposedBusy(true);
    try {
      const result = await decideProposedCells(
        {
          service: mobileCommentOperations(vault),
          // The editor's pending keystrokes land first: the decision is made against the note as it is.
          current: async (notePath) => {
            await flushPendingSave(notePath);
            return vault.files.readTextFile(notePath).catch(() => null);
          },
        },
        list,
        outcome,
      );
      if (result.decided.length > 0) requery(config, viewIndex);
      const words = proposedOutcomeWords(t, outcome, result, list.length);
      if (words.done) toast.success(words.done);
      if (words.failed) toast.error(words.failed);
    } finally {
      setProposedBusy(false);
    }
  });

  // ── Entry actions (S20; desktop parity with issue #34) ──────────────────
  // Until now a database could only OPEN a note: renaming or deleting an entry
  // meant leaving the base, finding the file and coming back. The menu hangs on
  // one delegated listener so every view offers the same actions — a hold means
  // the same thing on a table row, a card and a timeline entry.
  const renameEntry = useCallback(
    async (p: string, current: string) => {
      const answer = await mPrompt({ title: t("common.rename"), initial: current });
      const next = answer.value.trim();
      if (answer.cancelled || next === "" || next === current) return;
      try {
        const newPath = await vaultOps.rename(vault, p, next);
        setPeekPath((cur) => (cur === p ? newPath : cur));
        requery(config, viewIndex);
      } catch (e) {
        reportMoveFailure(e);
      }
    },
    [vault, config, viewIndex, requery, t],
  );

  const duplicateEntry = useCallback(
    async (p: string) => {
      try {
        await vaultOps.duplicateNote(vault, p);
        requery(config, viewIndex);
      } catch (e) {
        toast.error(errorText(e));
      }
    },
    [vault, config, viewIndex, requery],
  );

  const deleteEntry = useCallback(
    async (p: string, title: string) => {
      // The shared cascade flow: an entry can be a relation target, and the
      // large-deletion prompts must behave as they do everywhere else.
      const done = await confirmDeleteFile(vault, p, title, t).catch((e: unknown) => {
        toast.error(errorText(e));
        return false;
      });
      if (done) {
        setPeekPath((cur) => (cur === p ? null : cur));
        requery(config, viewIndex);
      }
    },
    [vault, config, viewIndex, requery, t],
  );

  /**
   * Setting one property across the selection (P5, E4).
   *
   * Two sheets, not a form: pick the property, then give it a value with the
   * editor its type already has. The execution is the SHARED one — same
   * loop, same partial-failure report, same threshold question as the
   * desktop, because a slow write on a phone is the same slow write. What it
   * writes through is the phone's (`commitBulkValue`): each note the way a
   * single cell is written, with its version, its conflict check and its
   * place in the sync queue.
   */
  const [bulkBusy, setBulkBusy] = useState<{ done: number; total: number } | null>(null);
  const bulkCancelRef = useRef(false);

  const bulkSetFlow = useCallback(async () => {
    const paths = [...rowSel.selection];
    if (paths.length === 0 || !rows) return;

    const picked = rows.filter((r) => rowSel.selection.has(rowPath(r)));
    const sampleOf = (c: string) => (picked.find((r) => r[c] != null && r[c] !== "") ?? rows.find((r) => r[c] != null && r[c] !== ""))?.[c];
    const settable = orderedColumns.filter(
      (c) => !c.startsWith("file.") && !isReverse(c) && (BULK_SETTABLE_INPUTS.has(columnInput(c, sampleOf(c))) || ["list", "tags", "multiselect", "url"].includes(columnInput(c, sampleOf(c))))
    );
    if (settable.length === 0) {
      toast.info(t("database.bulkSetNoColumns"));
      return;
    }

    // The column is the TARGET of the bulk edit, not a value (E20).
    const col = await mTargets({
      title: t("database.bulkSetTitle", { count: paths.length }),
      options: settable.map((c) => {
        // "currently mixed" is worth saying: it is the difference between
        // "you are about to change nothing" and "you are about to flatten
        // eleven different values into one".
        const vals = new Set(picked.map((r) => displayCell(c, r[c])));
        return {
          value: c,
          label: columnLabel(c),
          desc: vals.size > 1 ? t("database.bulkSetMixed") : [...vals][0] || undefined,
        };
      }),
    });
    if (!col) return;

    const input = columnInput(col, sampleOf(col));
    const options: string[] = (config?.columns?.[col]?.options ?? []).map((o: any) =>
      typeof o === "string" ? o : String(o?.value ?? o?.name ?? "")
    ).filter(Boolean);

    let value: unknown;
    if (input === "checkbox") {
      const pick = await mSelect({
        title: columnLabel(col),
        options: [
          { value: "true", label: "☑" },
          { value: "false", label: "☐" },
          { value: "", label: t("database.bulkSetClear") },
        ],
      });
      if (pick === null) return;
      value = pick === "" ? "" : pick === "true";
    } else if ((input === "select" || input === "status") && options.length > 0) {
      const pick = await mSelect({
        title: columnLabel(col),
        options: [{ value: "", label: t("database.bulkSetClear") }, ...options.map((o) => ({ value: o, label: o }))],
      });
      if (pick === null) return;
      value = pick;
    } else {
      const isList = input === "list" || input === "tags" || input === "multiselect";
      const res = await mPrompt({
        title: columnLabel(col),
        placeholder: isList
          ? t("database.bulkSetListPlaceholder", { defaultValue: "Kommagetrennte Werte (leer = entfernen)" })
          : t("database.bulkSetClear"),
      });
      if (res.cancelled) return;
      if (isList) {
        const items = res.value.split(",").map((s) => s.trim()).filter(Boolean);
        value = items.length > 0 ? items : "";
      } else {
        value = input === "number" && res.value.trim() !== "" && Number.isFinite(Number(res.value))
          ? Number(res.value)
          : res.value;
      }
    }

    if (isLargeBulkChange(paths.length, (allRows ?? rows).length)) {
      const sure = await mConfirm({
        title: t("database.bulkSetConfirmTitle"),
        message: t("database.bulkSetConfirmMsg", {
          count: paths.length,
          column: columnLabel(col),
          value: value === "" || value == null ? t("database.bulkSetClear") : String(value),
        }),
        confirmLabel: t("database.bulkSetOpen"),
      });
      if (!sure) return;
    }

    bulkCancelRef.current = false;
    setBulkBusy({ done: 0, total: paths.length });
    const result = await commitBulkValue(vault, paths, col, value, {
      onProgress: (done, total) => setBulkBusy({ done, total }),
      isCancelled: () => bulkCancelRef.current,
    });
    setBulkBusy(null);

    if (result.failed.length > 0 || result.skipped.length > 0) {
      sayRewriteOutcome(result, toast);
    } else if (result.cancelled) {
      toast.info(t("database.bulkSetCancelled", { done: result.written.length }));
    } else {
      rowSel.clear();
    }
    if (result.written.length > 0) requery(config, viewIndex);
  }, [rowSel, rows, orderedColumns, config, viewIndex, requery, vault, t]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Deleting the whole selection — one prompt, the same cascade flow (P4). */
  const deleteSelection = useCallback(async () => {
    const paths = [...rowSel.selection];
    // After an error too, the view asks again what is still there.
    await deleteSelectedFiles(paths, {
      confirm: () => confirmDeleteFiles(vault, paths, t),
      refresh: () => requery(config, viewIndex),
      onDeleted: (deleted) => {
        rowSel.clear();
        setPeekPath((cur) => (cur && deleted.includes(cur) ? null : cur));
      },
      onError: (e) => toast.error(errorText(e)),
    });
  }, [rowSel, vault, config, viewIndex, requery, t]);

  // On a pinboard the FAB opens the "New entry" page — a title and the real
  // editor (plan Befunde 2026-09-24, E14/E17) — instead of minting a
  // `{Base}_{n}` note. The draft is created first, in the board's folder, with
  // the board's ACTIVE labels and the view's filters: the phone used to drop
  // the labels, and a note captured under a label filter vanished at once.
  const newPinboardEntry = async (templateOverride?: string | null) => {
    if (!config) return;
    const viewKey = `${path}#${viewStateName(view, viewIndex)}`;
    const opts = { viewIndex, activeLabels: cache.session(viewKey).labels, labelProperty: pinboardLabelProperty(view), ...(templateOverride !== undefined ? { templateOverride } : {}) };
    try {
      let plan = await planMobilePinboardEntry(vault, config, opts);
      if (plan.status === "ask-folder") {
        // No folder decided, or several sources: the one question, then on.
        const asked = await askStorageFolder();
        if (!asked) return;
        plan = await planMobilePinboardEntry(vault, asked.config, { ...opts, folder: asked.folder });
      }
      if (plan.status === "ready") onNewPinboardEntry({ draft: plan.draft, base: path });
    } catch (e) {
      toast.error(errorText(e));
    }
  };
  /** `templateOverride`: the Templates sheet's choice for this one entry (undefined = the database's default, null = none). */
  const newItem = (templateOverride?: string | null) => {
    if (!config) return;
    if (effectiveRender === "pinboard") {
      void newPinboardEntry(templateOverride);
      return;
    }
    void (async () => {
      let made = await createBaseItem(vault, path, config, allRows?.length ?? 0, viewIndex, undefined, templateOverride);
      if (made.status === "ask-folder") {
        // No folder decided, or several: ask the one question, then carry on
        // (P2). Cancelled template questions end here — they are not a folder
        // question.
        const asked = await askStorageFolder();
        if (!asked) return;
        made = await createBaseItem(vault, path, asked.config, allRows?.length ?? 0, viewIndex, asked.folder, templateOverride);
      }
      if (made.status === "created") onOpenNote(made.path);
      // The sentence of a new entry and its reason, as the desktop says it (Sammelplan § 3.134 no. 3).
    })().catch((e) => toast.error(t("writeFailed.newEntry", { reason: errorText(e) })));
  };

  // Pinboard view options (plan Pinboard P6): patch the active view
  // (pinboardOrder/pinboardPinned), keep the in-memory config in sync and
  // persist through the shared serialize contract. `undefined` deletes a key.
  const patchActiveView = useCallback(
    (patch: Record<string, unknown>) => {
      if (!config || !loaded) return;
      if (!Array.isArray(config.views) || !config.views[viewIndex]) return;
      // Through the shared view edits (R16).
      const next = patchView(config, viewIndex, patch as ViewPatch).config;
      setLoaded({ config: next, stem: loaded.stem });
      void persistConfig(next, config);
    },
    [config, loaded, viewIndex, persistConfig],
  );

  /**
   * Which column a calendar places its rows by. ONE rule for both shells since
   * plan Journal-Erweiterungen X8 - this used to be the phone's own copy, which
   * is why `file.day` would have had to be taught to two places and would have
   * reached one.
   */
  const dateProp = useMemo(() => {
    return baseDateProperty(view, config?.columns as Record<string, { input?: string }> | undefined);
  }, [view, config]);
  const endProp = view.endField ? String(view.endField) : null;
  /** Colour by property (S21b) — the same field the desktop timeline reads. */
  const colorProp = view.colorBy ? String(view.colorBy) : null;

  // ── Putting an entry in the calendar (S19, plan P9b) ────────────────────
  /** The entry's own date, as its view names it. Without one there is nothing
   * to schedule, and the action is not offered. */
  const entryDateOf = useCallback(
    (p: string): { day: string; minutes?: number; field: string } | null => {
      if (!dateProp) return null;
      const row = (rows ?? []).find((r) => rowPath(r) === p);
      const parsed = row ? parseDueValue((row as Record<string, unknown>)[dateProp]) : null;
      return parsed
        ? { day: parsed.day, ...(parsed.minutes !== undefined ? { minutes: parsed.minutes } : {}), field: dateProp }
        : null;
    },
    [dateProp, rows],
  );

  const scheduleEntry = useCallback(
    async (p: string, title: string) => {
      const when = entryDateOf(p);
      if (!when || !vault) return;
      const calendars = await listPimCalendars();
      const accounts = await listPimAccounts();
      const enabled = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
      const writable = writableCalendarsOf(calendars, enabled);
      if (writable.length === 0) {
        toast.error(t("pim.noWritableCalendar"));
        return;
      }
      const labels = new Map(accounts.map((a) => [a.id, a.label ?? a.id]));
      const options = calendarPickerOptions(writable, labels, accounts.length > 1);
      const calendarKey = options.length === 1
        ? options[0]!.value
        : await mTargets({ title: t("pim.scheduleEntry"), options });
      if (!calendarKey) return;
      try {
        const res = await createEntryEvent({
          // The anchor is a write to the entry's note like any other: through
          // the vault's chain, never the storage below it (finding 2026-10-09).
          adapter: vault.files,
          // The phone writes through the shared rules in `createPimEvent`; the
          // uid comes back on the row it wrote.
          createEvent: async (key, draft) => {
            const out = await createPimEvent(key, draft);
            const uid = out.rows[0]?.uid;
            if (!uid) throw new Error("the provider returned no event id");
            return { uid };
          },
          calendarKey,
          notePath: p,
          title,
          day: when.day,
          minutes: when.minutes,
          dateField: when.field,
          allPaths: (await vault.queryService?.listNotes())?.map((n: { path: string }) => n.path) ?? [p],
        });
        // The appointment exists either way — a failed anchor is a warning, not
        // a claim that nothing happened.
        toast.info(res.anchored ? t("pim.entryScheduled") : t("pim.blockNotAnchored"));
        await vault.reindexPaths([p]).catch(reportingTo("index:paths"));
        if (res.anchored) syncSoon();
        if (loaded) requery(loaded.config, viewIndex);
      } catch (e) {
        toast.error(e instanceof Error ? errorText(e) : t("pim.eventWriteFailed"));
      }
    },
    [entryDateOf, vault, t, loaded, requery, viewIndex],
  );

  const render = String(view.plainva?.render ?? view.type ?? "table");
  // Package F: the graph view renders natively over the shared engine now;
  // it needs the resolved vault graph (relation edges) from the core service.
  const [vaultGraph, setVaultGraph] = useState<any | null>(null);
  useEffect(() => {
    if (render !== "graph" || !vault.queryService) return;
    let stale = false;
    void loadPart(() => import("@plainva/core")).then(({ GraphService }) =>
      new GraphService(vault.queryService!.db).loadGraph().then((g) => {
        if (!stale) setVaultGraph(g);
      }),
    );
    return () => {
      stale = true;
    };
  }, [render, vault, rows]);
  const effectiveRender = render === "graph" ? (vaultGraph ? "graph" : "table") : render === "cards" || render === "card" ? "gallery" : render;

  // Gallery cover images (E3, desktop views[i].coverImage contract): the
  // cover column's value resolves to a vault file and loads as a blob URL.
  const coverCol =
    effectiveRender === "gallery" && view.coverImage ? String(view.coverImage) : null;

  // The link rule's lookup over the vault, for the two places of this screen
  // that have to know WHICH file a stored link means for many rows at once: a
  // table that nests rows under their parent, and the gallery's covers. Read
  // once per load of the rows — asked row by row, sixty covers were sixty
  // reads of the index's file list. It is kept with the rows it was read for:
  // `undefined` until the read for the rows on screen has answered, `null`
  // where there is none (no index, or the read failed).
  const needsLinkLookup = !!subItemsProperty || !!coverCol;
  const [linkState, setLinkState] = useState<{ rows: Row[]; lookup: WikiTargetSet | null } | null>(null);
  useEffect(() => {
    const qs = vault.queryService;
    if (!needsLinkLookup || !qs || !allRows) return;
    let stale = false;
    void qs.linkTargets().then((files) => {
      if (!stale) setLinkState({ rows: allRows, lookup: buildWikiTargetSet(files) });
    }).catch(() => {
      if (!stale) setLinkState({ rows: allRows, lookup: null });
    });
    return () => {
      stale = true;
    };
  }, [vault, allRows, needsLinkLookup]);
  const linkLookup: WikiTargetSet | null | undefined = !vault.queryService ? null : linkState && linkState.rows === allRows ? linkState.lookup : undefined;

  const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
  const coverUrlsRef = useRef<string[]>([]);
  useEffect(() => {
    if (!coverCol || !rows || rows.length === 0) {
      coverUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      coverUrlsRef.current = [];
      setCoverUrls({});
      return;
    }
    // The lookup of this load answers for every row; until it is there, wait
    // rather than load the covers twice.
    if (linkLookup === undefined) return;
    let stale = false;
    const created: string[] = [];
    const MIME: Record<string, string> = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      svg: "image/svg+xml",
      bmp: "image/bmp",
      avif: "image/avif",
    };
    void (async () => {
      const next: Record<string, string> = {};
      for (const r of rows.slice(0, 60)) {
        const raw = r[coverCol];
        const first = Array.isArray(raw) ? raw[0] : raw;
        if (!first) continue;
        let rel = String(first)
          .trim()
          .replace(/^!?\[\[/, "")
          .replace(/\]\]$/, "");
        // In front of the bar and of the backslash of `\|` (Sammelplan § 3.133 Nr. 1).
        rel = rel.slice(0, wikiLinkParts(rel).headEnd);
        if (!rel) continue;
        try {
          if (!(await vault.files.exists(rel))) {
            const resolved = linkLookup ? wikiTargetPath(rel, linkLookup, rowPath(r)) : await vaultOps.resolveWikiTarget(vault, rel, rowPath(r), "wiki");
            if (!resolved) continue;
            rel = resolved;
          }
          const ext = rel.split(".").pop()?.toLowerCase() ?? "";
          if (!(ext in MIME)) continue;
          const bin = await readContentBinary(vault.adapter, rel);
          const url = URL.createObjectURL(new Blob([bin as BlobPart], { type: MIME[ext] }));
          created.push(url);
          next[rowPath(r)] = url;
        } catch {
          /* not an image or unreadable — the card just shows no cover */
        }
      }
      if (stale) {
        created.forEach((u) => URL.revokeObjectURL(u));
        return;
      }
      coverUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      coverUrlsRef.current = created;
      setCoverUrls(next);
    })();
    return () => {
      stale = true;
    };
  }, [coverCol, rows, vault, linkLookup]);
  useEffect(
    () => () => {
      coverUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    },
    [],
  );

  /* ---------------- renderers ---------------- */

  /** Whether a date column's value is overdue for this row (the shared rule). */
  const isDueCell = (col: string, r: Row): boolean => {
    const input = columnInput(col, r[col]);
    if (input !== "date" && input !== "datetime") return false;
    return rowDueTone(r, dueModel, r[col]) === "due";
  };

  const propLine = (r: Row, cols: string[], max: number) =>
    cols.slice(0, max).map((c) => {
      // A card names the properties that say something — and one that says
      // nothing yet where a value is proposed for it (plan KI-Harness P5-4).
      if (!displayCell(c, r[c]) && !proposedCells.get(rowPath(r))?.has(c)) return null;
      const body = (
        <>
          <span className="m-prop-key">{columnLabel(c)}</span>{" "}
          {isDueCell(c, r) ? <span className="m-taskdue m-taskdue--due">{displayCell(c, r[c])}</span> : cellContent(r, c)}
          {proposedChip(r, c)}
          {commentDot(rowPath(r), c)}
        </>
      );
      if (inlineLinkText(c, r[c])) {
        return (
          <div
            className="pv-card pv-card--flat m-basecard-prop"
            key={c}
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              openCellEditor(r, c);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                openCellEditor(r, c);
              }
            }}
          >
            {body}
          </div>
        );
      }
      return (
        <button
          className="pv-card pv-card--flat m-basecard-prop"
          key={c}
          onClick={(e) => {
            e.stopPropagation();
            openCellEditor(r, c);
          }}
        >
          {body}
        </button>
      );
    });

  // One delegated hold listener for every row-shaped view (table/list/cards/
  // calendar/timeline). The board and the pinboard keep their own, because a
  // hold there already means "drag" — they open the same menu from their own
  // gesture instead of competing for it.
  //
  // That sentence was the intent, and for the board it was not the code: a
  // board card carries `data-row-path` like every row and sits inside this
  // listener's container, so a hold on it ran BOTH timers - this one opened
  // the menu under the finger while the board's armed the move, and the card
  // could then be carried around behind its own menu (TestFlight 2026-09-25:
  // "menu and moving collide"). A card on the board is left to the board.
  const rowsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rowsRef.current;
    if (!el) return;
    const d = { timer: null as number | null, x: 0, y: 0 };
    const clear = () => {
      if (d.timer !== null) window.clearTimeout(d.timer);
      d.timer = null;
    };
    const onDown = (e: PointerEvent) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>("[data-row-path]");
      const rp = row?.dataset.rowPath;
      if (!rp) return;
      if (row!.closest("[data-hold-owner]")) return;
      const title = row!.dataset.rowTitle ?? rp;
      d.x = e.clientX;
      d.y = e.clientY;
      d.timer = window.setTimeout(() => {
        d.timer = null;
        // A hold can start a native text selection in the WebView; clear it so
        // the sheet does not open over marked text.
        window.getSelection?.()?.removeAllRanges();
        haptics.medium();
        setRowMenu({ path: rp, title });
      }, LONG_PRESS_MS);
    };
    const onMove = (e: PointerEvent) => {
      // Movement before the hold fires is a scroll — give the gesture back.
      if (d.timer !== null && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) clear();
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", clear);
    el.addEventListener("pointercancel", clear);
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", clear);
      el.removeEventListener("pointercancel", clear);
      clear();
    };
  }, []);

  const renderTable = () => {
    // Sub-items (S22): when the view names a parent property, the rows nest
    // through the SHARED tree — same cycle guard, same "parent outside the
    // result set is a top-level row" rule the desktop applies.
    const nodes: SubItemNode<Row>[] = subItemsProperty
      ? buildSubItemsTree(rows!, {
          keyOf: (r) => rowPath(r),
          titleOf: (r) => rowTitle(r),
          parentRefOf: (r) => r[subItemsProperty],
          expandedKeys: expandedSubItems,
          // A row nests under the note its parent link LEADS to — the answer a
          // tap on the chip gives. Until the lookup is there (or without an
          // index), the rows of the result stand in for the vault.
          resolveRef: linkLookup ? (fromPath, target) => wikiTargetPath(target, linkLookup, fromPath) : undefined,
        })
      : rows!.map((row) => ({ row, depth: 0, hasChildren: false, childCount: 0, isExpanded: false }));
    const colWidths: Record<string, number> =
      view?.widths && typeof view.widths === "object" ? (view.widths as Record<string, number>) : {};
    const tableCols = ["file.name", ...orderedColumns];
    const hasExplicitWidths = tableCols.some((c) => typeof colWidths[c] === "number" && Number.isFinite(colWidths[c]));
    const SEL_COL_WIDTH = 44; // matches --touch-sm
    const totalWidth = hasExplicitWidths
      ? SEL_COL_WIDTH +
        tableCols.reduce((sum, c) => sum + (typeof colWidths[c] === "number" ? clampBaseColWidth(colWidths[c]) : BASE_COL_WIDTH_DEFAULT), 0)
      : undefined;
    const saveColumnWidth = (col: string, width: number | null) => {
      if (!config || !loaded) return;
      const next = setViewWidth(config, viewIndex, col, width).config;
      setLoaded({ config: next, stem: loaded.stem });
      void persistConfig(next, config);
    };
    const beginColResize = (e: React.PointerEvent, col: string) => {
      e.preventDefault();
      e.stopPropagation();
      (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      const startW = Math.round(
        thElsRef.current[col]?.getBoundingClientRect().width || colWidths[col] || BASE_COL_WIDTH_DEFAULT,
      );
      let startTotal = SEL_COL_WIDTH;
      for (const c of tableCols) {
        const w = Math.round(
          thElsRef.current[c]?.getBoundingClientRect().width || colWidths[c] || BASE_COL_WIDTH_DEFAULT,
        );
        const cEl = colElsRef.current[c];
        if (cEl) cEl.style.width = `${w}px`;
        startTotal += w;
      }
      if (tableElRef.current) {
        tableElRef.current.style.tableLayout = "fixed";
        tableElRef.current.style.width = `${startTotal}px`;
        tableElRef.current.style.minWidth = "100%";
      }
      colResizeRef.current = { col, startX: e.clientX, startW, startTotal };
    };
    const moveColResize = (e: React.PointerEvent) => {
      const st = colResizeRef.current;
      if (!st) return;
      e.preventDefault();
      e.stopPropagation();
      const nextW = clampBaseColWidth(st.startW + (e.clientX - st.startX));
      const cEl = colElsRef.current[st.col];
      if (cEl) cEl.style.width = `${nextW}px`;
      if (tableElRef.current) tableElRef.current.style.width = `${st.startTotal + (nextW - st.startW)}px`;
    };
    const endColResize = (e: React.PointerEvent) => {
      const st = colResizeRef.current;
      if (!st) return;
      e.preventDefault();
      e.stopPropagation();
      colResizeRef.current = null;
      try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
      const finalW = clampBaseColWidth(st.startW + (e.clientX - st.startX));
      saveColumnWidth(st.col, finalW);
    };
    const cancelColResize = (e: React.PointerEvent) => {
      const st = colResizeRef.current;
      if (!st) return;
      colResizeRef.current = null;
      try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
      const cEl = colElsRef.current[st.col];
      if (cEl) cEl.style.width = `${st.startW}px`;
      if (tableElRef.current) tableElRef.current.style.width = `${st.startTotal}px`;
    };
    const openColumnMenu = async (col: string) => {
      if (resizingCol === col) {
        setResizingCol(null);
        return;
      }
      if (!config || !loaded) return;
      const label = col === "file.name" ? t("database.colFileName") : columnLabel(col);
      const colIdx = tableCols.indexOf(col);
      const curSort = Array.isArray(config?.views?.[viewIndex]?.sort) ? config.views[viewIndex].sort : [];
      const normCol = col.replace(/^note\./, "");
      const isSortedByCol = curSort.some((s: any) => String(s?.property ?? s?.field ?? "").replace(/^note\./, "") === normCol);
      const curOrder = tableCols.slice();
      const options = [
        { value: "sort-asc", label: t("database.sortAsc", { defaultValue: "Aufsteigend sortieren (A–Z)" }) },
        { value: "sort-desc", label: t("database.sortDesc", { defaultValue: "Absteigend sortieren (Z–A)" }) },
        ...(isSortedByCol ? [{ value: "sort-clear", label: t("database.sortClear", { defaultValue: "Sortierung entfernen" }) }] : []),
        ...(colIdx > 0 ? [{ value: "move-left", label: t("database.moveColumnLeft", { defaultValue: "Nach links verschieben" }) }] : []),
        ...(colIdx >= 0 && colIdx < curOrder.length - 1 ? [{ value: "move-right", label: t("database.moveColumnRight", { defaultValue: "Nach rechts verschieben" }) }] : []),
        ...(col !== "file.name" && curOrder.length > 1 ? [{ value: "hide", label: t("database.hideColumn", { defaultValue: "Spalte ausblenden" }) }] : []),
        ...(col !== "file.name" && !col.startsWith("file.") ? [
          { value: "property", label: t("database.editProperty", { defaultValue: "Eigenschaft bearbeiten…" }) },
        ] : []),
        { value: "summary", label: t("database.columnSummary", { defaultValue: "Zusammenfassung (Summary)" }) },
        { value: "resize", label: t("database.resizeColumn") },
        ...(typeof colWidths[col] === "number" ? [{ value: "reset", label: t("database.columnWidthReset") }] : []),
      ];
      const pick = await mActions({ title: label, options });
      if (pick === "resize") {
        setResizingCol(col);
      } else if (pick === "reset") {
        setResizingCol(null);
        saveColumnWidth(col, null);
      } else if (pick === "sort-asc" || pick === "sort-desc") {
        const dir = pick === "sort-asc" ? "ASC" : "DESC";
        const next = setViewSort(config, viewIndex, [{ property: col, direction: dir }]).config;
        setLoaded({ config: next, stem: loaded.stem });
        void persistConfig(next, config);
      } else if (pick === "sort-clear") {
        const next = setViewSort(config, viewIndex, []).config;
        setLoaded({ config: next, stem: loaded.stem });
        void persistConfig(next, config);
      } else if (pick === "move-left" && colIdx > 0) {
        const reordered = curOrder.slice();
        [reordered[colIdx - 1], reordered[colIdx]] = [reordered[colIdx], reordered[colIdx - 1]];
        const next = setViewOrder(config, viewIndex, reordered).config;
        setLoaded({ config: next, stem: loaded.stem });
        void persistConfig(next, config);
      } else if (pick === "move-right" && colIdx >= 0 && colIdx < curOrder.length - 1) {
        const reordered = curOrder.slice();
        [reordered[colIdx], reordered[colIdx + 1]] = [reordered[colIdx + 1], reordered[colIdx]];
        const next = setViewOrder(config, viewIndex, reordered).config;
        setLoaded({ config: next, stem: loaded.stem });
        void persistConfig(next, config);
      } else if (pick === "hide" && col !== "file.name" && curOrder.length > 1) {
        const filtered = curOrder.filter((c) => c !== col);
        const next = setViewOrder(config, viewIndex, filtered).config;
        setLoaded({ config: next, stem: loaded.stem });
        void persistConfig(next, config);
      } else if (pick === "property" && !col.startsWith("file.")) {
        setPropEdit(col);
      } else if (pick === "summary") {
        const chosen = await mSelect({
          title: t("database.columnSummary", { defaultValue: "Zusammenfassung (Summary)" }),
          options: [
            { value: "none", label: t("common.none", { defaultValue: "Keine" }) },
            { value: "count", label: t("database.summaryCount", { defaultValue: "Anzahl" }) },
            { value: "sum", label: t("database.summarySum", { defaultValue: "Summe" }) },
            { value: "avg", label: t("database.summaryAvg", { defaultValue: "Durchschnitt" }) },
            { value: "min", label: t("database.summaryMin", { defaultValue: "Minimum" }) },
            { value: "max", label: t("database.summaryMax", { defaultValue: "Maximum" }) },
          ],
        });
        if (chosen) {
          const next = setViewSummary(config, viewIndex, col, chosen === "none" ? null : chosen).config;
          setLoaded({ config: next, stem: loaded.stem });
          void persistConfig(next, config);
        }
      }
    };
    const renderHeaderCell = (col: string, label: string) => {
      const isResizing = resizingCol === col;
      return (
        <th
          key={col}
          ref={(el) => { thElsRef.current[col] = el; }}
          className={isResizing ? "is-resizing" : undefined}
          onClick={() => { void openColumnMenu(col); }}
        >
          <span className="m-basetable-th-label">{label}</span>
          {isResizing && (
            <span
              className="m-basetable-resize-handle"
              role="separator"
              aria-orientation="vertical"
              aria-label={t("database.resizeColumn")}
              data-testid={`base-resize-handle-${col}`}
              onPointerDown={(e) => beginColResize(e, col)}
              onPointerMove={moveColResize}
              onPointerUp={endColResize}
              onPointerCancel={cancelColResize}
              onClick={(e) => e.stopPropagation()}
            />
          )}
        </th>
      );
    };
    const allSelected = selRows.length > 0 && selRows.every((r) => rowSel.selection.has(r.path));
    return (
    <div className="m-basetable-wrap">
      <table
        ref={tableElRef}
        className={hasExplicitWidths ? "m-basetable m-basetable--fixed" : "m-basetable"}
        style={totalWidth ? { width: `${totalWidth}px` } : undefined}
      >
        <colgroup>
          <col className="m-basetable-selcol" />
          {tableCols.map((c) => (
            <col
              key={c}
              ref={(el) => { colElsRef.current[c] = el; }}
              style={
                typeof colWidths[c] === "number"
                  ? { width: clampBaseColWidth(colWidths[c]) }
                  : hasExplicitWidths
                    ? { width: BASE_COL_WIDTH_DEFAULT }
                    : undefined
              }
            />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th
              className="m-selcell"
              role="button"
              tabIndex={0}
              aria-label={t("database.selectAllRows", { defaultValue: "Alle Zeilen auswählen" })}
              onClick={() => rowSel.toggleAll(selRows)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  rowSel.toggleAll(selRows);
                }
              }}
              data-testid="base-select-all"
            >
              <ChoiceMark multiple on={allSelected} />
            </th>
            {renderHeaderCell("file.name", t("mobile.baseName"))}
            {orderedColumns.map((c) => renderHeaderCell(c, columnLabel(c)))}
          </tr>
        </thead>
        <tbody>
          {nodes.map((n) => {
            const r = n.row;
            return (
            <tr data-row-path={rowPath(r)} data-row-title={rowTitle(r)} key={rowPath(r)}>
              <td className="m-selcell" onClick={() => rowSel.toggle(rowPath(r))}>
                <ChoiceMark multiple on={rowSel.selection.has(rowPath(r))} />
              </td>
              <td onClick={() => openOrSelect(rowPath(r))} style={n.depth > 0 ? { paddingLeft: `calc(var(--pad-cell) + ${n.depth} * var(--space-4))` } : undefined}>
                {n.hasChildren && (
                  <IconButton
                    label={t("database.subItemsCountTooltip", { count: n.childCount })}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSubItemExpand(rowPath(r));
                    }}
                  >
                    {n.isExpanded ? <ChevronDown size={ICON.meta} /> : <ChevronRight size={ICON.meta} />}
                  </IconButton>
                )}
                {rowTitle(r)}
              </td>
              {orderedColumns.map((c) => (
                <td key={c} onClick={() => (rowSel.active ? rowSel.toggle(rowPath(r)) : openCellEditor(r, c))}>
                  {cellContent(r, c)}
                  {proposedChip(r, c)}
                  {commentDot(rowPath(r), c)}
                </td>
              ))}
            </tr>
            );
          })}
        </tbody>
        <ColumnSummaryRow rows={rows!} columns={["file.name", ...orderedColumns]} summaries={view?.summaries} selection />
      </table>
    </div>
    );
  };

  const renderList = () => (
    <>
      {rows!.map((r) => {
        const extraCols = orderedColumns.slice(1);
        const hasExtras = extraCols.some((c) => Boolean(displayCell(c, r[c])) || Boolean(proposedCells.get(rowPath(r))?.has(c)));
        return (
          <div className="m-baselist-item" data-row-path={rowPath(r)} data-row-title={rowTitle(r)} key={rowPath(r)}>
            <div className="m-row m-row--split">
              <button className="m-row-main" onClick={() => openOrSelect(rowPath(r))}>
                {rowSel.active && <ChoiceMark multiple on={rowSel.selection.has(rowPath(r))} />}
                <span>{rowTitle(r)}</span>
              </button>
              {orderedColumns[0] && (inlineLinkText(orderedColumns[0], r[orderedColumns[0]]) ? (
                <span
                  className="pv-chip"
                  role="button"
                  tabIndex={0}
                  onClick={() => openCellEditor(r, orderedColumns[0])}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openCellEditor(r, orderedColumns[0]);
                    }
                  }}
                >
                  {cellContent(r, orderedColumns[0])}
                  {proposedChip(r, orderedColumns[0])}
                  {commentDot(rowPath(r), orderedColumns[0])}
                </span>
              ) : (
                <Chip onClick={() => (rowSel.active ? rowSel.toggle(rowPath(r)) : openCellEditor(r, orderedColumns[0]))}>
                  {displayCell(orderedColumns[0], r[orderedColumns[0]]) || (proposedCells.get(rowPath(r))?.has(orderedColumns[0]) ? "" : "—")}
                  {proposedChip(r, orderedColumns[0])}
                  {commentDot(rowPath(r), orderedColumns[0])}
                </Chip>
              ))}
            </div>
            {hasExtras && (
              <div className="m-baselist-props">
                {propLine(r, extraCols, extraCols.length)}
              </div>
            )}
          </div>
        );
      })}
    </>
  );

  const renderCards = () => (
    <div className="pv-card pv-card--flat m-basecards">
      {rows!.map((r) => (
        <div className="pv-card pv-card--flat m-basecard" data-row-path={rowPath(r)} data-row-title={rowTitle(r)} key={rowPath(r)}>
          {coverUrls[rowPath(r)] && (
            <img alt="" className="pv-card pv-card--flat m-basecard-cover" src={coverUrls[rowPath(r)]} />
          )}
          <button className="pv-card pv-card--flat m-basecard-title" onClick={() => openOrSelect(rowPath(r))}>
            {rowSel.active && <ChoiceMark multiple on={rowSel.selection.has(rowPath(r))} />}
            {rowTitle(r)}
          </button>
          {propLine(r, orderedColumns, CARD_PROPERTIES)}
        </div>
      ))}
    </div>
  );

  // Board card drag (E1, desktop parity): long-press arms, moving carries a
  // ghost, dropping on another column rewrites the groupBy value through the
  // same commit path as the cell editor. One delegated listener set on the
  // board container — cards stay scrollable until the press arms.
  // What the gesture means when the finger lifts is decided by
  // `holdGestureEnd`, not by where it lifts (TestFlight 2026-09-25).
  const boardRef = useRef<HTMLDivElement>(null);
  // Folded swimlanes (issue #83, P6) — a way of looking, kept for the screen.
  const [collapsedLanes, setCollapsedLanes] = useState<Set<string>>(() => new Set());
  const [boardDrag, setBoardDrag] = useState<{
    path: string;
    fromKey: string;
    title: string;
    x: number;
    y: number;
    overKey: string | null;
    /** The finger has left its place: from here on this is a move, never the menu. */
    moved: boolean;
  } | null>(null);
  const dragRef = useRef<{ armed: boolean; moved: boolean; timer: ReturnType<typeof setTimeout> | null; startX: number; startY: number }>(
    { armed: false, moved: false, timer: null, startX: 0, startY: 0 },
  );
  const boardDragRef = useRef(boardDrag);
  useEffect(() => {
    boardDragRef.current = boardDrag;
  }, [boardDrag]);

  useEffect(() => {
    const el = boardRef.current;
    if (!el || view.type !== "board" || !boardGroupBy || !rows) return;
    const d = dragRef.current;
    const clear = () => {
      if (d.timer) clearTimeout(d.timer);
      d.timer = null;
      d.armed = false;
      d.moved = false;
      setBoardDrag(null);
    };
    const onDown = (e: PointerEvent) => {
      const card = (e.target as HTMLElement).closest<HTMLElement>(".m-basecard");
      if (!card || !card.dataset.rowPath) return;
      d.startX = e.clientX;
      d.startY = e.clientY;
      d.moved = false;
      const payload = {
        path: card.dataset.rowPath,
        fromKey: card.dataset.groupKey ?? UNGROUPED_KEY,
        title: card.dataset.rowTitle ?? "",
      };
      d.timer = setTimeout(() => {
        d.armed = true;
        haptics.medium();
        setBoardDrag({ ...payload, x: d.startX, y: d.startY, overKey: null, moved: false });
      }, LONG_PRESS_MS);
    };
    const onMove = (e: PointerEvent) => {
      if (!d.armed) {
        // Real movement before the arm = a scroll; give the gesture back.
        if (d.timer && holdMoved(d.startX, d.startY, e.clientX, e.clientY)) {
          clearTimeout(d.timer);
          d.timer = null;
        }
        return;
      }
      // A finger that merely trembles on the card is still holding it.
      if (!d.moved && !holdMoved(d.startX, d.startY, e.clientX, e.clientY)) return;
      d.moved = true;
      const colEl = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>("[data-board-key]");
      setBoardDrag((prev) =>
        prev ? { ...prev, x: e.clientX, y: e.clientY, overKey: colEl?.dataset.boardKey ?? null, moved: true } : prev,
      );
      // Auto-scroll the horizontal board near its edges.
      const rect = el.getBoundingClientRect();
      if (e.clientX < rect.left + 48) el.scrollLeft -= 12;
      else if (e.clientX > rect.right - 48) el.scrollLeft += 12;
    };
    const onTouchMove = (e: TouchEvent) => {
      // Own the gesture once armed; before that the board scrolls normally.
      if (d.armed && e.cancelable) e.preventDefault();
    };
    const end = (cancelled: boolean) => {
      const drag = boardDragRef.current;
      const outcome = holdGestureEnd({ armed: d.armed, moved: d.moved, cancelled });
      if (outcome === "move" && drag && drag.overKey && drag.overKey !== drag.fromKey) {
        const row = rows.find((r) => rowPath(r) === drag.path);
        if (row) {
          const next = boardDropValue(row[boardGroupBy], drag.fromKey, drag.overKey);
          haptics.light();
          void writeCell(drag.path, boardGroupBy, next).then((written) => { if (written) requery(config, viewIndex); });
        }
      } else if (outcome === "menu" && drag) {
        // Held and released in place: the same entry menu the other views
        // open on a hold (S20). A card that was carried and let go over no
        // column - a gap, a lane heading, past the edge - stays where it was
        // and opens nothing.
        setRowMenu({ path: drag.path, title: drag.title });
      }
      clear();
    };
    const onUp = () => end(false);
    const onCancel = () => end(true);
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onCancel);
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      el.removeEventListener("pointerdown", onDown);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.removeEventListener("pointercancel", onCancel);
      el.removeEventListener("touchmove", onTouchMove);
      clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, boardGroupBy, view.type, config, viewIndex, vault]);

  const renderBoard = () => {
    const groupBy = boardGroupBy;
    if (!groupBy) return renderTable();
    // Swimlanes (issue #83, P6): the lanes stack; each holds its own column
    // strip. A card's lane changes through its lane chip (the cell editor),
    // the drag inside a strip changes the column as it always did.
    // A copy, not the state array itself: the compiler lint treats a state
    // value handed to a function as a possible mutation; the helpers only read.
    const all: Row[] = [...(rows ?? [])];
    const laneBy: string | null = typeof view.boardLaneBy === "string" && view.boardLaneBy && view.boardLaneBy !== groupBy ? view.boardLaneBy : null;
    const laneOptionOrder: string[] = laneBy ? ((config?.columns?.[laneBy]?.options ?? []) as any[]).map((o: any) => String(o?.value ?? o)) : [];
    const lanes: Array<{ key: string | null; rows: Row[] }> = laneBy ? groupRowsByLane(all, laneBy, laneOptionOrder) : [{ key: null, rows: all }];
    const bucket = (source: Row[]) => {
    const groups = new Map<string, Row[]>();
    for (const r of source) {
      const raw = r[groupBy];
      const keys =
        raw == null || raw === ""
          ? [UNGROUPED_KEY]
          : Array.isArray(raw)
            ? raw.map(String)
            : splitMultiValue(String(raw));
      for (const k of keys.length ? keys : [UNGROUPED_KEY]) {
        const key = k === UNGROUPED_KEY ? k : cellText(k);
        const list = groups.get(key) ?? [];
        list.push(r);
        groups.set(key, list);
      }
    }
    const optionMeta0: any[] = config?.columns?.[groupBy]?.options ?? [];
    for (const o of optionMeta0.map((x: any) => String(x.value))) if (!groups.has(o)) groups.set(o, []);
    return groups;
    };
    const groups = bucket(all);
    const optionMeta: any[] = config?.columns?.[groupBy]?.options ?? [];
    const options = optionMeta.map((o: any) => String(o.value));
    const orderKeys = orderBoardGroups([...groups.keys()], {
      optionOrder: options.length ? options : undefined,
      savedOrder: Array.isArray(view.boardColumnOrder) ? view.boardColumnOrder : undefined,
    });
    // Column color mode (E1, WP3 parity): "column" tints the whole list with
    // the option's chip palette color; only option-backed group columns tint.
    const colorMode: "chip" | "column" = view.boardColorMode === "column" ? "column" : "chip";
    const groupInput = columnInput(groupBy);
    const tintable =
      colorMode === "column" && (groupInput === "select" || groupInput === "status" || groupInput === "multiselect");
    const tintFor = (key: string): string | undefined => {
      if (!tintable || key === UNGROUPED_KEY) return undefined;
      const opt = optionMeta.find((o: any) => String(o.value) === key);
      return `var(--chip-${chipPaletteIndex(key, opt?.color)}-bg)`;
    };
    const dotFor = (key: string): string | undefined => {
      if (key === UNGROUPED_KEY) return undefined;
      if (groupInput !== "select" && groupInput !== "status" && groupInput !== "multiselect") return undefined;
      const opt = optionMeta.find((o: any) => String(o.value) === key);
      return `var(--chip-${chipPaletteIndex(key, opt?.color)}-fg)`;
    };
    const tintForChip = (key: string): string | undefined => {
      const opt = optionMeta.find((o: any) => String(o.value) === key);
      return `var(--chip-${chipPaletteIndex(key, opt?.color)}-bg)`;
    };
    // The colour of a CARD (finding 2026-09-19: "the whole card, like on the
    // pinboard"): the note's own colour first, then the option colour of the
    // view's colour-by property — the shared rule and the shared tint formula
    // the desktop board and both pinboards use.
    const cardColorBy: CardColorProperty | null = view.colorBy
      ? { key: String(view.colorBy), options: Array.isArray(config?.columns?.[String(view.colorBy)]?.options) ? config.columns[String(view.colorBy)].options : undefined }
      : null;
    const cardTint = (r: Record<string, unknown>): string | undefined => {
      const color = cardColorOf(r, cardColorBy);
      return color ? noteCardTint(color, "var(--bg-primary)") : undefined;
    };
    const boardMiniChips = (r: Record<string, unknown>, group: string) => {
      const others = orderedColumns.filter((c: string) => c !== group);
      const chips = others
        .slice(0, 2)
        .map((c: string) => ({ c, text: displayCell(c, r[c]), due: isDueCell(c, r as Row) }))
        .filter((x: { c: string; text: string; due: boolean }) => x.text);
      // A value proposed for a property of this card (plan KI-Harness P5-4) is
      // named here whichever column it is, and — unlike the values beside it,
      // which a card only shows — it is a button: a tap leads to the cell's
      // sheet, where the proposal is decided, as from every other view.
      const proposed = others.flatMap((c: string) => {
        const cell = proposedCells.get(rowPath(r))?.get(c);
        return cell ? [cell] : [];
      });
      if (chips.length === 0 && proposed.length === 0) return null;
      return (
        <span className="pv-card pv-card--flat m-basecard-mini">
          {chips.map((x: { c: string; text: string; due: boolean }) => (
            <Chip size="sm" tone={x.due ? "warning" : "muted"} key={x.c}>
              {x.text.length > 16 ? `${x.text.slice(0, 16)}…` : x.text}
              {commentDot(rowPath(r), x.c)}
            </Chip>
          ))}
          {proposed.map((cell) => (
            <ProposedValueChip cell={cell} column={proposedColumn(cell.column)} current={r[cell.column]} key={`proposed-${cell.column}`} onOpen={() => openCellEditor(r as Row, cell.column)} size="md" />
          ))}
        </span>
      );
    };
    const renderStrip = (laneKey: string | null, laneRows: Row[]) => {
      const laneGroups = laneKey === null ? groups : bucket(laneRows);
      return (
      <div className="m-board">
        {orderKeys.map((key) => {
          const tint = tintFor(key);
          const cards = laneGroups.get(key) ?? [];
          return (
            <div
              className={`m-board-col${boardDrag?.overKey === key && boardDrag.fromKey !== key ? " is-over" : ""}`}
              data-board-key={key}
              key={key}
              style={tint ? { background: tint } : undefined}
            >
              <p className="m-board-head">
                {/* The same head as the desktop's (finding 2026-09-19, E4): the
                    group's value as its coloured chip. It used to be a dot and a
                    plain label here — two idioms for one colour. On a tinted
                    column the chip would stand on its own colour, so the label
                    stays plain there. */}
                {dotFor(key) && !tint
                  ? <span className={chipClass(key, optionMeta.find((o: any) => String(o.value) === key)?.color)} data-testid="board-col-chip">{key}</span>
                  : key === UNGROUPED_KEY ? t("database.noEndDate") : key}
                {(() => {
                  // WIP limit (issue #83): `n/limit`, warning tone once exceeded —
                  // the same reading as the desktop header; set in the config sheet.
                  const count = cards.length;
                  const limit = (view.boardWipLimits as Record<string, number> | undefined)?.[key];
                  const over = limit != null && count > limit;
                  return (
                    <span className={over ? "m-board-count is-over" : "m-board-count"} data-testid={`board-col-count-${key}`} data-over={over ? "true" : undefined} aria-label={over ? t("database.wipLimitOver", { count, limit }) : undefined}>
                      · {limit != null ? `${count}/${limit}` : count}
                    </span>
                  );
                })()}
              </p>
              {cards.map((r) => (
                <div
                  className={`pv-card pv-card--flat m-basecard${boardDrag?.path === rowPath(r) ? " is-dragging" : ""}`}
                  data-group-key={key}
                  data-row-path={rowPath(r)}
                  data-row-title={rowTitle(r)}
                  data-card-color={cardColorOf(r, cardColorBy) ?? undefined}
                  style={cardTint(r) ? { background: cardTint(r) } : undefined}
                  key={laneKey === null ? rowPath(r) : `${laneKey}\u0000${rowPath(r)}`}
                >
                  <button className="pv-card pv-card--flat m-basecard-title" onClick={() => onOpenNote(rowPath(r))}>
                    {rowTitle(r)}
                  </button>
                  <Chip
                    onClick={() => openCellEditor(r, groupBy)}
                    style={
                      dotFor(key) && key !== UNGROUPED_KEY
                        ? { background: tintForChip(key), color: "var(--text-main)" }
                        : undefined
                    }
                  >
                    {cellText(r[groupBy]) || "—"}
                    {proposedChip(r, groupBy)}
                    {commentDot(rowPath(r), groupBy)}
                  </Chip>
                  {laneBy && (
                    /* The lane chip: the card's second axis, and the way to move
                       it to another lane on a phone (E6) — the cell editor. */
                    <Chip onClick={() => openCellEditor(r, laneBy)} data-testid="board-lane-chip">
                      {cellText(r[laneBy]) || t("database.boardUngrouped")}
                      {proposedChip(r, laneBy)}
                    </Chip>
                  )}
                  <CardChecklist vault={vault} path={rowPath(r)} progress={r["file.tasks"]} onChanged={() => requery(config, viewIndex)} />
                  {boardMiniChips(r, groupBy)}
                </div>
              ))}
            </div>
          );
        })}
      </div>
      );
    };
    return (
      <div className={laneBy ? "m-board-lanes" : "m-board-host"} ref={boardRef} data-hold-owner="board">
        {laneBy
          ? lanes.map((lane) => {
              const laneKey = lane.key!;
              const collapsed = collapsedLanes.has(laneKey);
              return (
                <section className="m-board-lane" data-testid={`board-lane-${laneKey}`} data-collapsed={collapsed ? "true" : undefined} key={laneKey}>
                  <button
                    type="button"
                    className="m-board-lanehead"
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? t("database.laneExpand") : t("database.laneCollapse")}
                    data-testid={`board-lane-toggle-${laneKey}`}
                    onClick={() => setCollapsedLanes((prev) => { const next = new Set(prev); if (next.has(laneKey)) next.delete(laneKey); else next.add(laneKey); return next; })}
                  >
                    {collapsed ? <ChevronRight size={ICON.ui} /> : <ChevronDown size={ICON.ui} />}
                    <span>{laneKey === UNGROUPED_KEY ? t("database.boardUngrouped") : laneKey}</span>
                    <span className="m-board-count">· {lane.rows.length}</span>
                  </button>
                  {!collapsed && renderStrip(laneKey, lane.rows)}
                </section>
              );
            })
          : renderStrip(null, all)}
        {boardDrag?.moved && (
          <div aria-hidden className="m-board-ghost" style={{ left: boardDrag.x, top: boardDrag.y }}>
            {boardDrag.title}
          </div>
        )}
      </div>
    );
  };

  const renderCalendar = () => {
    if (!dateProp) return renderTable();
    const cells = buildMonthCells(calMonth);
    const month = calMonth.getMonth();
    const todayIso = isoOf(new Date());
    const anchor = new Date(`${calCursor.day}T00:00:00`);
    const monthLabel =
      calCursor.range === "day"
        ? formatDate(anchor, "long", { language: i18nInstance.language })
        : formatDate(calCursor.range === "month" ? calMonth : anchor, "monthYear", { language: i18nInstance.language });
    const weekday = { format: (at: Date | number) => formatDate(at, "weekday", { language: i18nInstance.language }) };
    const byDay = (iso: string) =>
      rows!.filter((r) => r[dateProp] != null && String(r[dateProp]).startsWith(iso));
    return (
      <>
        <div className="m-cal-head">
          <button
            type="button"
            className="m-cal-month m-cal-month--btn"
            data-testid="base-cal-title"
            aria-haspopup="dialog"
            aria-expanded={calJumpOpen}
            onClick={() => setCalJumpOpen(true)}
          >
            <span>{monthLabel}</span>
            <ChevronDown size={ICON.meta} aria-hidden="true" />
          </button>
          <span className="m-headactions">
            <IconButton
              label={t("calendar.prevMonth")}
              data-testid="base-cal-prev"
              onClick={() => setCalCursor((c) => stepCursor(c, -1))}
            >
              <ChevronLeft size={ICON.head} />
            </IconButton>
            <button
              className="m-cal-today"
              onClick={() => setCalCursor((c) => ({ ...c, day: dayKey(new Date()) }))}
            >
              {t("calendar.today")}
            </button>
            <IconButton
              label={t("calendar.nextMonth")}
              data-testid="base-cal-next"
              onClick={() => setCalCursor((c) => stepCursor(c, 1))}
            >
              <ChevronRight size={ICON.head} />
            </IconButton>
            {/* Real appointments as a backdrop (S18b, the other direction):
                planning inside a database is easier when the day says what it
                already holds. Off by default and device-local — a way of
                looking, not part of the view's configuration. */}
            <IconButton
              label={t("database.showEvents", { defaultValue: "Termine im Hintergrund" })}
              aria-pressed={showEvents}
              data-testid="base-toggle-events"
              onClick={() => setShowEvents((v) => !v)}
            >
              <CalendarRange size={ICON.head} style={{ color: showEvents ? "var(--accent-color)" : undefined }} />
            </IconButton>
          </span>
        </div>
        {/* The month is a GRID, week and day are lists. Seven columns of content
            are unreadable at 375 px — so the periods below the month trade the
            shape for the content, which is what one came for at that zoom. */}
        <Segmented
          ariaLabel={t("database.rangeMonth")}
          options={[
            { value: "month", label: t("database.rangeMonth"), testId: "base-cal-month" },
            { value: "week", label: t("database.rangeWeek"), testId: "base-cal-week" },
            { value: "day", label: t("database.rangeDay"), testId: "base-cal-day" },
          ]}
          value={calCursor.range}
          onChange={(v) => setCalCursor((c) => ({ ...c, range: v as CalendarCursor["range"] }))}
        />
        <div
          className={`m-pager${calSwipe.settling ? " is-settling" : ""}`}
          data-testid="base-cal-pager"
          style={{ transform: calSwipe.offset ? `translateX(${calSwipe.offset}px)` : undefined }}
          {...calSwipeHandlers}
        >
        {calCursor.range === "month" ? (
          <div className="m-cal-grid">
            {cells.slice(0, 7).map((d) => (
              <span className="m-cal-wd" key={`wd-${d.getDay()}`}>
                {weekday.format(d)}
              </span>
            ))}
            {cells.map((d) => {
              const iso = isoOf(d);
              const dayRows = byDay(iso);
              const classes = [
                "m-cal-day",
                d.getMonth() === month ? "" : "is-outside",
                iso === todayIso ? "is-today" : "",
                dayRows.length > 0 ? "has-daily" : "",
              ]
                .filter(Boolean)
                .join(" ");
              return (
                <button
                  className={classes}
                  key={iso}
                  onClick={() => {
                    if (dayRows.length === 1) onOpenNote(rowPath(dayRows[0]));
                    else if (dayRows.length > 1) setDaySheet({ iso, rows: dayRows });
                  }}
                >
                  <span>{d.getDate()}</span>
                  <span className="m-cal-dot" />
                  {showEvents && (eventBackdrop.get(iso)?.count ?? 0) > 0 ? (
                    <span className="m-cal-backdrop" data-testid="base-event-backdrop">
                      {eventBackdrop.get(iso)!.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="m-basecal-list" data-testid="base-cal-list">
            {rangeRows(calCursor, weekStart)[0]!.filter((d): d is string => !!d).map((day) => {
              const layout = layoutSpanningEvents([day], dateProp && endProp ? rows! : [], {
                keysOf: (r: Row) => entryDayKeys(r[dateProp], endProp ? r[endProp] : undefined),
              });
              const bars = layout.bars;
              const dayRows = byDay(day)
                .filter((r) => !layout.spanned.has(r))
                .sort((a, b) => compareByTime(a[dateProp], b[dateProp]));
              const label = formatDate(new Date(`${day}T00:00:00`), "weekdayDayMonthLong", { language: i18nInstance.language });
              return (
                <div className="m-basecal-day" data-day={day} key={day}>
                  <SectionLabel className={day === todayIso ? "m-basecal-label is-today" : "m-basecal-label"}>
                    {label}
                  </SectionLabel>
                  {bars.map((b) => (
                    <button
                      className="m-basecal-span"
                      data-testid="base-cal-span"
                      key={`s-${rowPath(b.event)}`}
                      onClick={() => onOpenNote(rowPath(b.event))}
                    >
                      <span className="m-basecal-bar" aria-hidden />
                      <span className={rowDueTone(b.event, dueModel, endProp ? (b.event[endProp] ?? b.event[dateProp]) : b.event[dateProp]) === "due" ? "m-taskdue--due" : undefined}>{rowTitle(b.event)}</span>
                    </button>
                  ))}
                  {dayRows.map((r) => {
                    const time = timeLabel(r[dateProp], i18nInstance.language);
                    return (
                      <button
                        className="m-row m-basecal-entry"
                        data-row-path={rowPath(r)}
                        data-row-title={rowTitle(r)}
                        key={rowPath(r)}
                        onClick={() => onOpenNote(rowPath(r))}
                      >
                        {/* Time BEFORE the title, and NEXT to it — one reads a
                            column of times down the left edge and the names
                            beside them. `m-row--split` would push the two to
                            opposite edges of the display, which is the grammar
                            for "row plus action", not for "when plus what". */}
                        {time ? <span className="m-basecal-time">{time}</span> : null}
                        <span className={rowDueTone(r, dueModel, r[dateProp]) === "due" ? "m-basecal-title m-taskdue--due" : "m-basecal-title"}>{rowTitle(r)}</span>
                      </button>
                    );
                  })}
                  {bars.length === 0 && dayRows.length === 0 ? <p className="m-hint">—</p> : null}
                </div>
              );
            })}
          </div>
        )}
        </div>
        {/* A legend, and it says so. It was the bare frontmatter key under the
            grid — "Faellig", capitalised by the label helper and surrounded by
            nothing — which reads as a stray word rather than as the answer to
            "why is this entry on this day". */}
        <p className="m-hint">
          {t("database.calendarLegend", {
            field: columnLabel(dateProp),
            defaultValue: "Entries sit on their {{field}} date",
          })}
        </p>
      </>
    );
  };

  const [daySheet, setDaySheet] = useState<{ iso: string; rows: Row[] } | null>(null);

  // ── Timeline: a row per entry, a bar per row (S21b) ───────────────────────
  // Same shape as the desktop, same shared model. What differs is only HOW one
  // takes hold of an edge: there a mouse, here a finger — and a finger needs
  // `touch-action: none` on the handle, or the browser claims the drag for the
  // list's own scrolling before the first move arrives. That is the defect
  // Round 3 found in the swipe row; the touch guard next to this proves it did
  // not come back.
  const tlRef = useRef<HTMLDivElement | null>(null);
  const [tlDrag, setTlDrag] = useState<{ path: string; mode: "start" | "end"; col: number } | null>(null);
  const tlDragRef = useRef(tlDrag);
  useEffect(() => {
    tlDragRef.current = tlDrag;
  }, [tlDrag]);

  const TL_NAME_COL = 116;
  const tlDayWidth = tlWindow.scale === "week" ? 40 : tlWindow.scale === "threeWeeks" ? 22 : 12;

  /**
   * The edge gesture.
   *
   * The handle does NOT capture the pointer: with capture every further move
   * goes to the handle itself, and the row underneath — which knows which
   * column the finger is over — never hears the drag. Window listeners are the
   * project's answer (`useCardPointerDrag` does the same), and they also let
   * the finger leave the bar, which on a 375 px screen it always does.
   */
  const endTlDrag = useCallback(
    async (commit: boolean) => {
      const d = tlDragRef.current;
      setTlDrag(null);
      // A bar placed by `file.day` cannot be dragged: its date is the file's
      // NAME (plan Journal-Erweiterungen, X8).
      if (!d || !commit || !dateProp || isReadOnlyDateColumn(dateProp)) return;
      const row = rows?.find((r) => rowPath(r) === d.path);
      if (!row) return;
      const days = windowDays(tlWindow);
      const toDay = days[d.col];
      if (!toDay) return;
      const patch = edgeDrag({
        edge: d.mode,
        toDay,
        currentStart: row[dateProp],
        currentEnd: endProp ? row[endProp] : undefined,
        hasEnd: !!endProp,
      });
      // A start that did not reach the note is not followed by the end.
      const startWritten = patch.start ? await writeCell(d.path, dateProp, patch.start) : true;
      const endWritten = startWritten && patch.end && endProp ? await writeCell(d.path, endProp, patch.end) : false;
      if ((patch.start && startWritten) || endWritten) {
        haptics.medium();
        await requery(config, viewIndex);
      }
    },
    [dateProp, endProp, rows, tlWindow, vault, config, viewIndex], // eslint-disable-line react-hooks/exhaustive-deps
  );

  useEffect(() => {
    if (!tlDrag) return;
    const el = tlRef.current;
    const width = tlWindow.scale === "week" ? 40 : tlWindow.scale === "threeWeeks" ? 22 : 12;
    const total = windowDays(tlWindow).length;
    const colOf = (clientX: number) => {
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const x = clientX - rect.left + el.scrollLeft - TL_NAME_COL;
      return Math.max(0, Math.min(total - 1, Math.floor(x / width)));
    };
    const move = (e: PointerEvent) => {
      e.preventDefault();
      const col = colOf(e.clientX);
      setTlDrag((d) => (d && d.col !== col ? { ...d, col } : d));
    };
    const up = () => void endTlDrag(true);
    const cancel = () => void endTlDrag(false);
    globalThis.addEventListener("pointermove", move, { passive: false });
    globalThis.addEventListener("pointerup", up);
    globalThis.addEventListener("pointercancel", cancel);
    return () => {
      globalThis.removeEventListener("pointermove", move);
      globalThis.removeEventListener("pointerup", up);
      globalThis.removeEventListener("pointercancel", cancel);
    };
  }, [tlDrag, tlWindow, endTlDrag]);

  const renderTimeline = () => {
    if (!dateProp) return renderTable();
    const days = windowDays(tlWindow);
    const todayKey = dayKey(new Date());
    const todayCol = days.indexOf(todayKey);

    const dated = rows!
      .filter((r) => dayPartOf(r[dateProp]))
      .sort((a, b) =>
        compareRows(
          { start: a[dateProp], end: endProp ? a[endProp] : undefined, name: rowTitle(a) },
          { start: b[dateProp], end: endProp ? b[endProp] : undefined, name: rowTitle(b) }
        )
      );
    const undated = rows!.filter((r) => !dayPartOf(r[dateProp]));

    // Which column a touch point is over. Measured against the grid AND its
    // horizontal scroll, so the arithmetic survives a scrolled window — the
    // usual case on a phone.
    const colAt = (clientX: number): number => {
      const el = tlRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const x = clientX - rect.left + el.scrollLeft - TL_NAME_COL;
      return Math.max(0, Math.min(days.length - 1, Math.floor(x / tlDayWidth)));
    };

    const previewBar = (r: Row) => {
      const bar = barFor(r[dateProp], endProp ? r[endProp] : undefined, days);
      const d = tlDrag;
      if (!bar || !d || d.path !== rowPath(r)) return bar;
      if (d.mode === "end") return { ...bar, endCol: Math.max(bar.startCol, d.col), clippedEnd: false };
      return { ...bar, startCol: Math.min(bar.endCol, d.col), clippedStart: false };
    };

    const barTone = (r: Row): { bg: string; fg: string } => {
      // Overdue beats the colour column — the same rule as the desktop bar.
      if (rowDueTone(r, dueModel, endProp ? (r[endProp] ?? r[dateProp]) : r[dateProp]) === "due") {
        return { bg: "var(--warning-bg)", fg: "var(--warning-text)" };
      }
      if (!colorProp) return { bg: "var(--accent-container)", fg: "var(--on-accent-container)" };
      const raw = r[colorProp];
      const value = Array.isArray(raw) ? String(raw[0] ?? "") : String(raw ?? "");
      if (!value) return { bg: "var(--surface-container)", fg: "var(--text-muted)" };
      const opts = (config?.columns?.[colorProp]?.options ?? []) as { value?: string; label?: string; color?: string }[];
      const opt = opts.find((o) => o?.value === value || (o?.label || String(o)) === value);
      const idx = chipPaletteIndex(value, opt?.color);
      return { bg: `var(--chip-${idx}-bg)`, fg: `var(--chip-${idx}-fg)` };
    };

    const beginDrag = (r: Row, mode: "start" | "end", clientX: number) => {
      haptics.selection();
      setTlDrag({ path: rowPath(r), mode, col: colAt(clientX) });
    };

    return (
      <>
        <div className="m-tl-bar">
          {/* Same fold as the view switcher above (E4). This row carries the
              period selector AND the navigation, so at 375 px "Quartal" was cut
              to "Q" — a label that has stopped being a word. */}
          <Segmented
            ariaLabel={t("database.scaleWeek")}
            options={[
              ...scaleSlots.visible.map((o) => ({ value: o.value, label: o.label, testId: o.testId })),
              ...(scaleSlots.overflow.length > 0
                ? [{ value: MORE_SCALES, icon: <MoreHorizontal size={ICON.ui} />, label: `+${scaleSlots.overflow.length}` }]
                : []),
            ]}
            value={tlWindow.scale}
            onChange={(v) => {
              if (v !== MORE_SCALES) {
                setTlWindow(() => windowAround(days[Math.floor(days.length / 3)] ?? todayKey, v as TimelineWindow["scale"]));
                return;
              }
              void (async () => {
                const picked = await mSelect({
                  title: t("database.scaleWeek"),
                  options: scaleSlots.overflow.map((o) => ({ value: o.value, label: o.label })),
                  value: tlWindow.scale,
                });
                if (picked !== null) {
                  setTlWindow(() => windowAround(days[Math.floor(days.length / 3)] ?? todayKey, picked as TimelineWindow["scale"]));
                }
              })();
            }}
          />
          <span className="m-headactions">
            <IconButton label={t("calendar.prevMonth")} data-testid="base-tl-prev" onClick={() => setTlWindow((w) => stepWindow(w, -1))}>
              <ChevronLeft size={ICON.head} />
            </IconButton>
            <button className="m-cal-today" onClick={() => setTlWindow((w) => windowAround(todayKey, w.scale))}>
              {t("calendar.today")}
            </button>
            <IconButton label={t("calendar.nextMonth")} data-testid="base-tl-next" onClick={() => setTlWindow((w) => stepWindow(w, 1))}>
              <ChevronRight size={ICON.head} />
            </IconButton>
          </span>
        </div>
        <div className="m-tl" data-testid="base-timeline" ref={tlRef}>
          <div className="m-tl-grid" style={{ width: TL_NAME_COL + days.length * tlDayWidth }}>
            <div className="m-tl-head">
              <span className="m-tl-name" style={{ width: TL_NAME_COL }} />
              {days.map((d, i) => (
                <span
                  className={`m-tl-day${d === todayKey ? " is-today" : ""}`}
                  key={d}
                  style={{ left: TL_NAME_COL + i * tlDayWidth, width: tlDayWidth }}
                >
                  {d.slice(8)}
                </span>
              ))}
            </div>
            {todayCol >= 0 && (
              <span className="m-tl-today" aria-hidden style={{ left: TL_NAME_COL + todayCol * tlDayWidth + tlDayWidth / 2 }} />
            )}
            {dated.map((r) => {
              const bar = previewBar(r);
              const tone = barTone(r);
              return (
                <div className="m-tl-row" data-row-path={rowPath(r)} data-row-title={rowTitle(r)} key={rowPath(r)}>
                  <button className="m-tl-name" style={{ width: TL_NAME_COL }} onClick={() => onOpenNote(rowPath(r))}>
                    {rowTitle(r)}
                  </button>
                  {bar && isMilestone(r[dateProp], endProp ? r[endProp] : undefined) ? (
                    // A moment, not a span — and nothing to drag by an edge.
                    <span
                      className="m-tl-milestone"
                      data-testid="base-tl-milestone"
                      style={{
                        left: TL_NAME_COL + bar.startCol * tlDayWidth + tlDayWidth / 2,
                        background: tone.bg,
                        borderColor: tone.fg,
                      }}
                    />
                  ) : bar && (
                    <span
                      className="m-tl-barwrap"
                      data-testid="base-tl-bar"
                      style={{
                        left: TL_NAME_COL + bar.startCol * tlDayWidth,
                        width: (bar.endCol - bar.startCol + 1) * tlDayWidth,
                        background: tone.bg,
                        color: tone.fg,
                      }}
                    >
                      {!bar.clippedStart && (
                        <span
                          className="m-tl-handle m-tl-handle--start"
                          data-testid="base-tl-handle-start"
                          data-row-path={rowPath(r)}
                          role="button"
                          aria-label={t("database.dragStart")}
                          onPointerDown={(e) => beginDrag(r, "start", e.clientX)}
                        />
                      )}
                      {!bar.clippedEnd && endProp && (
                        <span
                          className="m-tl-handle m-tl-handle--end"
                          data-testid="base-tl-handle-end"
                          data-row-path={rowPath(r)}
                          role="button"
                          aria-label={t("database.dragEnd")}
                          onPointerDown={(e) => beginDrag(r, "end", e.clientX)}
                        />
                      )}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
        {undated.length > 0 && (
          <>
            <SectionLabel>{t("database.noEndDate")}</SectionLabel>
            {undated.map((r) => (
              <button className="m-row" data-row-path={rowPath(r)} data-row-title={rowTitle(r)} key={rowPath(r)} onClick={() => onOpenNote(rowPath(r))}>
                <span>{rowTitle(r)}</span>
              </button>
            ))}
          </>
        )}
      </>
    );
  };

  if (missing.lookup || loadFailed) {
    // The file is not where the screen says (issue 110, E9), or could not be
    // read: nothing of the database is offered — no "+", no settings.
    return (
      <div className="m-page">
        <AppBar onBack={onBack} title={title} />
        {missing.lookup ? (
          <MissingFileState
            keepsChanges={pendingConfig !== null}
            lookup={missing.lookup}
            onBack={onBack}
            onPick={missing.pick}
            onRestore={pendingConfig !== null ? () => { void restoreHere(); } : undefined}
            testIdPrefix="base"
          />
        ) : (
          <EmptyState
            action={
              <Button data-testid="base-missing-back" onClick={onBack} variant="tonal">
                {t("common.back")}
              </Button>
            }
            icon={<FileX size={ICON.touch} />}
          >
            {t("database.failedLoad")}
          </EmptyState>
        )}
      </div>
    );
  }

  return (
    <div className={`m-page${effectiveRender === "graph" ? " m-page--basegraph" : ""}`} ref={ptrRef}>
      <Fab
        className="m-fab-float m-fab-float--above-tabs m-fab-float--pill"
        icon={<Plus size={ICON.head} />}
        label={t("database.newItem", { defaultValue: "+" })}
        onClick={() => newItem()}
      />
      <AppBar
        onBack={onBack}
        title={title}
        actions={<>
          {/* One search for every view, the pinboard included (finding
              2026-09-22): its own field inside the content made the place of
              the search depend on which view was open. */}
          <IconButton label={t("database.searchToggle")} active={searchOpen} data-testid="base-search-toggle" onClick={() => setSearchOpen((open) => { if (open) setSearchText(""); return !open; })}>
            <Search size={ICON.touch} />
          </IconButton>
          <IconButton label={t("database.exportTitle")} disabled={!config || rows == null} onClick={() => setShowExport(true)}>
            <Download size={ICON.touch} />
          </IconButton>
          <IconButton label={t("database.templatesSection")} data-testid="base-templates" disabled={!config} onClick={() => setShowTemplates(true)}>
            <FilePlus2 size={ICON.touch} />
          </IconButton>
          <IconButton label={t("database.configure")} onClick={() => setShowConfig(true)}>
            <Settings2 size={ICON.touch} />
          </IconButton>
        </>}
      />
      {ptrIndicator}

      {searchOpen && (
        <div className="m-basesearch" data-testid="base-search">
          <BaseSearchField value={searchText} onChange={setSearchText} busy={baseSearch.busy} placeholder={t("database.searchPlaceholder")} autoFocus onEscapeWhenEmpty={() => setSearchOpen(false)}>
            {searchText.trim() !== "" && (
              <span className="m-badge-muted" data-testid="base-search-count">{t("database.searchCount", { n: rows?.length ?? 0, total: allRows?.length ?? 0 })}</span>
            )}
          </BaseSearchField>
        </div>
      )}

      {render === "graph" && !vaultGraph && <p className="m-hint">{t("mobile.baseGraphFallback")}</p>}

      {views.length > 1 && (
        /* The surplus goes into a menu (E4). With four views the row clipped
           its FIRST pill, and the fourth one — often the one in use — was
           unreadable without a swipe nobody knows is there. Three fit on a
           phone; what does not, keeps its full name in the sheet. The active
           view is always among the visible ones, and the order never changes,
           so a pill does not move just because it was chosen. */
        <Segmented
          ariaLabel={t("database.views")}
          options={[
            ...viewSlots.visible.map(({ view: v, index: i }) => {
              const render = (v.plainva as { render?: string } | undefined)?.render;
              const Icon = VIEW_ICON[render ?? String(v.type ?? "table")] ?? Table;
              return {
                value: String(i),
                icon: <Icon size={ICON.ui} />,
                label: v.name || v.type || String(i + 1),
              };
            }),
            ...(viewSlots.overflow.length > 0
              ? [
                  {
                    value: MORE_VIEWS,
                    icon: <MoreHorizontal size={ICON.ui} />,
                    label: `+${viewSlots.overflow.length}`,
                  },
                ]
              : []),
          ]}
          value={String(viewIndex)}
          onChange={(v) => {
            if (v !== MORE_VIEWS) {
              setViewIndex(Number(v));
              return;
            }
            void (async () => {
              // The views beyond the strip are PLACES (E20): no ring, the
              // one on screen is marked as current. Every ring here was empty.
              const picked = await mTargets({
                title: t("database.views"),
                options: viewSlots.overflow.map(({ view, index }) => ({
                  value: String(index),
                  label: view.name || view.type || String(index + 1),
                })),
                current: String(viewIndex),
              });
              if (picked !== null) setViewIndex(Number(picked));
            })();
          }}
        />
      )}

      {/* Values somebody proposes for what this view shows (plan KI-Harness
          P5-4): how many, and the two buttons that decide them all. */}
      <ProposedValuesBar
        busy={proposedBusy}
        count={proposedShown.length}
        onAcceptAll={() => void decideProposed(proposedShown, "applied")}
        onDeclineAll={() => void decideProposed(proposedShown, "declined")}
      />

      {/* A run that fills a column of this database (plan KI-Harness P5-4):
          how far it is, and the way to end it. */}
      {baseAi?.fill && <FillProgressBanner fill={baseAi.fill} onStop={baseAi.stopFill} />}

      <div ref={rowsRef} className="m-baserows">
      {/* The view is an area of its own (stability plan R3): the bar with its
          views stays, and another view can be picked. */}
      <AreaBoundary area={`base:${effectiveRender}`} resetKey={`${viewIndex}:${effectiveRender}`}>{() => (
      rows === null ? null : !vault.queryService ? (
        /* NOT "coming in a later step": databases are shipped, this vault's
           search index simply is not there yet — a `.base` is a QUERY, and the
           query service is what the failed index build takes with it (N7). */
        <EmptyState
          action={
            <Button data-testid="base-needs-index-retry" onClick={() => void reloadActiveMobileVault()} variant="tonal">
              {t("sync.retryNow")}
            </Button>
          }
          icon={<Database size={ICON.head} />}
        >
          {t("mobile.needsIndex")}
        </EmptyState>
      ) : effectiveRender === "pinboard" && (allRows?.length ?? 0) > 0 ? (
        // Before the empty check: a board whose search matches nothing says so
        // itself, under its chip bar. A board with no entries at all takes the
        // empty state below, whose action opens "New entry" like the FAB — the
        // desktop's empty board does the same (plan Befunde 2026-09-24, E14);
        // the capture row that used to stand there is gone.
        <PinboardView
          key={`${path}#${viewStateName(view, viewIndex)}`}
          viewKey={`${path}#${viewStateName(view, viewIndex)}`}
          vault={vault}
          config={config}
          view={view}
          rows={rows}
          viewRows={allRows}
          propCols={orderedColumns}
          columnLabel={columnLabel}
          displayCell={displayCell}
          headSearch={searchText}
          isDateCol={(col) => { const input = columnInput(col); return input === "date" || input === "datetime"; }}
          onEditProp={openCellEditor}
          onOpenNote={onOpenNote}
          onMutated={() => requery(config, viewIndex)}
          onPatchView={patchActiveView}
        />
      ) : rows.length === 0 ? (
        /* The one action a database view can offer is the row it is missing —
           the same flow the "+" in the bar runs (N7). */
        <EmptyState
          action={
            <Button data-testid="base-empty-new" onClick={() => newItem()} variant="tonal">
              {t("database.newItem")}
            </Button>
          }
          icon={<Database size={ICON.head} />}
        >
          {t("mobile.baseEmpty")}
        </EmptyState>
      ) : effectiveRender === "graph" ? (
        <MobileBaseGraph
          adapter={vault.files}
          columnLabel={columnLabel}
          graph={vaultGraph}
          onOpenNote={onOpenNote}
          rows={rows}
          // Same pin context as the desktop: `.base` path plus view name, so
          // one database keeps one arrangement per view across both shells.
          seed={`base:${path}#${view?.name ?? ""}`}
          view={view}
        />
      ) : effectiveRender === "gallery" ? (
        renderCards()
      ) : effectiveRender === "list" ? (
        renderList()
      ) : effectiveRender === "board" ? (
        renderBoard()
      ) : effectiveRender === "calendar" ? (
        renderCalendar()
      ) : effectiveRender === "timeline" ? (
        renderTimeline()
      ) : (
        renderTable()
      )
      )}</AreaBoundary>
      </div>

      {calJumpOpen && (
        <div className="m-sheet-backdrop" onClick={() => setCalJumpOpen(false)}>
          <div className="pv-sheet m-sheet" data-testid="base-cal-jump-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setCalJumpOpen(false)} />
            <p className="m-sheet-title">{t("calendar.jumpToDate")}</p>
            <DateJumpPicker
              value={calCursor.day}
              weekStart={weekStart}
              size="sheet"
              onPick={(key) => { setCalCursor((c) => ({ ...c, day: key })); setCalJumpOpen(false); }}
              onToday={() => { setCalCursor((c) => ({ ...c, day: dayKey(new Date()) })); setCalJumpOpen(false); }}
              onClose={() => setCalJumpOpen(false)}
              testId="base-cal-jump"
            />
          </div>
        </div>
      )}
      {daySheet && (
        <div className="m-sheet-backdrop" onClick={() => setDaySheet(null)}>
          <div className="pv-sheet m-sheet" onClick={(e) => e.stopPropagation()}>
            <SheetGrip onClose={() => setDaySheet(null)} />
            <p className="m-sheet-title">{daySheet.iso}</p>
            {daySheet.rows.map((r) => (
              <button
                className="m-row"
                data-row-path={rowPath(r)}
                data-row-title={rowTitle(r)}
                key={rowPath(r)}
                onClick={() => {
                  setDaySheet(null);
                  onOpenNote(rowPath(r));
                }}
              >
                <span>{rowTitle(r)}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* The selection strip, same shape the file browser and the mail list
          use. It sits above the tab bar for the duration of the selection. */}
      {rowSel.active && (
        <div className="m-selectbar" data-testid="base-selectbar">
          <span>{t("mobile.selectedCount", { n: rowSel.selection.size })}</span>
          <span className="m-headactions">
            {bulkBusy ? (
              <>
                <span>{t("database.bulkSetProgress", { done: bulkBusy.done, total: bulkBusy.total })}</span>
                <IconButton label={t("common.cancel")} onClick={() => { bulkCancelRef.current = true; }}>
                  <X size={ICON.head} />
                </IconButton>
              </>
            ) : (
              <>
            <IconButton label={t("database.bulkSetOpen")} onClick={() => { void bulkSetFlow(); }} data-testid="base-sel-setvalue">
              <Pencil size={ICON.head} />
            </IconButton>
            <IconButton label={t("common.delete")} onClick={() => { void deleteSelection(); }}>
              <Trash2 size={ICON.head} />
            </IconButton>
            <IconButton label={t("common.cancel")} onClick={rowSel.clear}>
              <X size={ICON.head} />
            </IconButton>
              </>
            )}
          </span>
        </div>
      )}

      {rowMenu && (
        <AreaBoundary area="sheet:rowAction" size="dialog" exit={{ label: t("common.close"), onExit: () => setRowMenu(null) }}>
        <RowActionSheet
          title={rowMenu.title}
          onClose={() => setRowMenu(null)}
          actions={[
            // First, because it is the one action that changes what the LIST
            // does rather than what this row does (S22 rule).
            {
              icon: <CheckSquare size={ICON.head} />,
              label: t("mobile.selectMany"),
              testId: "base-sheet-select-many",
              onClick: () => { const m = rowMenu; setRowMenu(null); rowSel.toggle(m.path); },
            },
            { icon: <ExternalLink size={ICON.head} />, label: t("database.entryOpen"), onClick: () => { const m = rowMenu; setRowMenu(null); onOpenNote(m.path); } },
            { icon: <PanelRight size={ICON.head} />, label: t("rightPanel.properties"), onClick: () => { const m = rowMenu; setRowMenu(null); setPeekPath(m.path); } },
            { icon: <Pencil size={ICON.head} />, label: t("database.entryRename"), onClick: () => { const m = rowMenu; setRowMenu(null); void renameEntry(m.path, m.title); } },
            { icon: <Copy size={ICON.head} />, label: t("database.entryDuplicate"), onClick: () => { const m = rowMenu; setRowMenu(null); void duplicateEntry(m.path); } },
            ...(entryDateOf(rowMenu.path)
              ? [{
                  icon: <CalendarPlus size={ICON.head} />,
                  label: t("pim.scheduleEntry"),
                  onClick: () => { const m = rowMenu; setRowMenu(null); void scheduleEntry(m.path, m.title); },
                }]
              : []),
            { icon: <Trash2 size={ICON.head} />, label: t("database.entryDelete"), danger: true, onClick: () => { const m = rowMenu; setRowMenu(null); void deleteEntry(m.path, m.title); } },
          ]}
        />
        </AreaBoundary>
      )}

      {peekPath && rows && (() => {
        const peek = buildEntryPeek(rows, orderedColumns, peekPath);
        // The row can vanish under an open sheet (deleted, filtered out) — then
        // there is nothing honest left to show.
        if (!peek) return null;
        return (
          <AreaBoundary area="sheet:entryPeek" size="dialog" exit={{ label: t("common.close"), onExit: () => setPeekPath(null) }}>
          <EntryPeekSheet
            peek={peek}
            columnLabel={columnLabel}
            displayCell={displayCell}
            isEditable={(col) => !col.startsWith("file.")}
            onEdit={(col) => {
              const row = rows.find((r) => rowPath(r) === peek.path);
              if (row) openCellEditor(row, col);
            }}
            onStep={setPeekPath}
            onOpen={() => { setPeekPath(null); onOpenNote(peek.path); }}
            onClose={() => setPeekPath(null)}
          />
          </AreaBoundary>
        );
      })()}

      {cellEdit && (() => {
        // A value proposed for this cell stands on top of its sheet (plan KI-Harness P5-4).
        const proposed = proposedCells.get(cellEdit.notePath)?.get(cellEdit.col);
        const decide = (outcome: "applied" | "declined") => {
          setCellEdit(null);
          if (proposed) void decideProposed([proposed], outcome);
        };
        const fillable = fillColumnFor(cellEdit.col);
        return (
          <AreaBoundary area="sheet:cellEdit" size="dialog" resetKey={`${vault.vaultId}:${cellEdit.notePath}:${cellEdit.col}`} exit={{ label: t("common.close"), onExit: () => setCellEdit(null) }}>
          <CellEditSheet key={`${vault.vaultId}:${cellEdit.notePath}:${cellEdit.col}`}
            fill={fillable ? { label: fillable.label, onStart: () => { const c = cellEdit; setCellEdit(null); void askFill(c.col); } } : undefined}
            onClose={() => setCellEdit(null)}
            onCommentProperty={cellEditCanComment ? () => { const c = cellEdit; setCellEdit(null); composePropertyComment(c.notePath, c.col); } : undefined}
            onCommit={commitCell}
            onOpenNote={onOpenNote}
            proposal={proposed ? {
              by: proposedBy(t, proposed.comment, commentAuthors),
              view: proposedCellView(proposed, cellEdit.value, proposedColumn(cellEdit.col)),
              canAccept: cellEditCanWrite,
              canDecline: cellEditCanComment,
              busy: proposedBusy,
              onAccept: () => decide("applied"),
              onDecline: () => decide("declined"),
              onOpenNote: () => {
                const c = cellEdit;
                setCellEdit(null);
                requestCommentJump({ path: c.notePath, commentId: proposed.comment.commentId });
                onOpenNote(c.notePath);
              },
            } : undefined}
            rows={rows ?? []}
            target={cellEdit}
            vault={vault}
          />
          </AreaBoundary>
        );
      })()}

      {showExport && config && rows && <BaseExportDialog config={config} viewIndex={viewIndex} rows={rows}
        onExport={async file => {
          const stem = (path.split("/").pop() ?? "Database").replace(/\.base$/i, "");
          await shareVaultText(`${stem}-export.${file.extension}`, file.text, file.mime);
          return true;
        }} onClose={() => setShowExport(false)} />}
      {showTemplates && config && (
        <AreaBoundary area="sheet:baseTemplates" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowTemplates(false) }}>
          <BaseTemplatesSheet
            basePath={path}
            defaultTemplate={typeof config.newItemTemplate === "string" && config.newItemTemplate ? config.newItemTemplate : null}
            onClose={() => setShowTemplates(false)}
            onCreate={(templatePath) => newItem(templatePath)}
            onCreateTemplate={() => {
              void createTemplateForBase(vault, path, t("database.newTemplateName"))
                .then((created) => onOpenNote(created))
                .catch((e) => toast.error(t("writeFailed.newTemplate", { reason: errorText(e) })));
            }}
            onSetDefault={(templatePath) => mutateConfig((cfg) => { if (templatePath) cfg.newItemTemplate = templatePath; else delete cfg.newItemTemplate; })}
            vault={vault}
          />
        </AreaBoundary>
      )}
      {showConfig && config && (
        <AreaBoundary area="sheet:baseConfig" size="dialog" exit={{ label: t("common.close"), onExit: () => setShowConfig(false) }}>
        <BaseConfigSheet
          basePath={path}
          columnLabel={columnLabel}
          columnsPool={columnsPool}
          config={config}
          onClose={() => setShowConfig(false)}
          ai={baseAi}
          onEditProperty={setPropEdit}
          onCreateColumn={createViewColumn}
          onMutate={mutateConfig}
          onSelectView={setViewIndex}
          vault={vault}
          viewIndex={viewIndex}
        />
        </AreaBoundary>
      )}

      {propEdit && config && (
        <AreaBoundary area="sheet:propertyEdit" size="dialog" exit={{ label: t("common.close"), onExit: () => setPropEdit(null) }}>
        <PropertyEditSheet
          basePath={path}
          column={propEdit}
          columnLabel={columnLabel}
          config={config}
          fill={(() => {
            const fillable = fillColumnFor(propEdit);
            // The plan is a question above the database: the property's sheet and the configuration step aside for it.
            return fillable ? { label: fillable.label, onStart: () => { const col = propEdit; setPropEdit(null); setShowConfig(false); void askFill(col); } } : undefined;
          })()}
          onClose={() => setPropEdit(null)}
          onMutate={mutateConfig}
          onReload={() => {
            void loadBase(vault, path).then(setLoaded);
          }}
          rows={rows ?? []}
          vault={vault}
        />
        </AreaBoundary>
      )}
    </div>
  );
}
