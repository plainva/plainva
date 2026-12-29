import { useEffect, useState } from "react";
import { SheetGrip } from "../../components/SheetGrip";
import { ChoiceMark } from "../../components/ChoiceMark";
import { useTranslation } from "react-i18next";
import { AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Copy, Folder, Hash, Layers, MoveHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { mActions, mConfirm, mPrompt, mSelect, mTargets } from "../../services/mobileDialogs";
import { useSettingsState } from "../../hooks/useSettingsState";
import { listPimAccounts, pimTaskListRuntime } from "../../services/pim/pimService";
import { FolderPickerSheet } from "../../components/FolderPickerSheet";
import { AreaBoundary, ColumnSummarySelect, useFilterRuleDraft, type ViewsChange } from "@plainva/ui";
import { addView as addViewEdit, BASE_COL_WIDTH_MAX, BASE_COL_WIDTH_MIN, clampBaseColWidth, duplicateView as duplicateViewEdit, moveView as moveViewEdit, moveViewSortRule, patchAllViews, removeView as removeViewEdit, renameView as renameViewEdit, setViewFilters, setViewOrder, setViewWidth, updateView, type ViewEdit } from "@plainva/ui";
import { baseFilterCatalog, baseFilterKind, baseFilterOperators, baseFilterOpLabels, MetadataFilterValue, Select, stripPropertyFilters, type BaseFilterField } from "@plainva/ui";
import type { MobileVault } from "../../services/vaultService";
import { addFilterRules, useAiModule, inferColumnType, type BaseAi } from "@plainva/ui";
import { deferredAiPart } from "../../lib/deferredParts";
import { addContextFilter, addGroupWithRule, addRuleToGroup, addTopFilterRule, parsePropertyFilter, parseSourceClause, resolveTaskCompletionModel, resolveTaskListName, resolveTaskListTarget, taskListPickerOptions, BASE_CONFIG_AREAS, baseConfigArea, baseViewTypeMeta, offeredViewTypes, buildSourceClause, buildUIFilterModel, Button, Chip, columnsForBaseSelector, type FilterEntryRef, type FilterOp, getContextFilters, groupTemplatesForBase, ICON, IconButton, isSourceCondition, isValidNewPropertyName, moveTopFilterEntries, enableSubItemsConfig, GroupCard, noteDisplayName, Row, RowList, toast, type PropertyFilterRule, removeContextFilter, removeFilterEntry, removeGroupRule, SectionLabel, serializePropertyFilter, setGroupLogic, Switch, TextInput, type UIGroupItem, updateGroupRule, updateTopFilterRule } from "@plainva/ui";
import { loadScopedTemplates } from "../../services/templateAssignment";

// A filter in words needs the harness: drawn once the AI is loaded, nothing before (review of L5, 2026-11-25).
const FilterInWords = deferredAiPart("FilterInWords");

/**
 * Per-view configuration sheet (R4.4, E6 "desktop-oriented"): view management
 * (add/rename/delete/type), visible columns + order, sort rules, simple
 * property filter rules (AND list; nested groups from the desktop are kept
 * untouched), board grouping and calendar/timeline date fields. Every change
 * goes through the caller's mutate() which serializes via the shared
 * baseFormat contract.
 */

/**
 * The view types come from the SHARED catalog since S22 — the phone used to
 * carry its own list of seven, which is exactly how `graph` ended up being a
 * type the phone could render but never choose.
 */
/**
 * Which of them the vault offers: with "Allow Plainva extensions for .base
 * files" off, only the types Obsidian knows — the desktop's rule
 * (`offeredViewTypes`). Read per render: the switch is a setting.
 */
const viewTypes = (extendedEnabled: boolean) => offeredViewTypes(extendedEnabled).map((v) => v.type);
/**
 * Authoring vocabulary for fresh properties. `relation` joined it in S21, when
 * the phone gained the three controls a relation actually needs; leaving it out
 * would mean a new relation still had to start on the desktop.
 */
const NEW_PROPERTY_TYPES = [
  "text",
  "number",
  "checkbox",
  "date",
  "datetime",
  "select",
  "status",
  "multiselect",
  "list",
  "tags",
  "relation",
  "url",
  "email",
  "phone",
] as const;
const DATE_FORMATS = ["default", "long", "iso", "relative"] as const;

export function BaseConfigSheet({
  basePath,
  config,
  viewIndex,
  columnsPool,
  columnLabel,
  vault,
  onMutate,
  onSelectView,
  onEditProperty,
  onCreateColumn,
  onClose,
  ai,
}: {
  /**
   * Creates a column a view needs — a date for a calendar or timeline, a
   * selection for a board — and writes it (empty) into the shown notes, as
   * the desktop's dialog for a missing field does (Sammelplan § 3.71 no. 1).
   * Offered beside the columns there are: "Day from the file name" alone is
   * no property of the notes. The screen asks for its name.
   */
  onCreateColumn?: (kind: "date" | "select") => void;
  /**
   * The assistant at this database (plan KI-Harness P5-4): a filter from a
   * sentence on top of the filter list. Absent while the AI is off on this
   * device.
   */
  ai?: BaseAi | null;
  /** The base's own path — a sub-items relation points at itself. */
  basePath: string;
  config: any;
  viewIndex: number;
  /** Every known property (schema + observed), bare names without file.*. */
  columnsPool: string[];
  columnLabel: (col: string) => string;
  vault: MobileVault;
  /** Clone-mutate-save: the callback owns persistence + re-query. */
  /** `change`: what the mutation does to the list of views (one added, removed or moved); without it, it keeps them where they are. */
  onMutate: (mutate: (cfg: any) => void, change?: ViewsChange) => void;
  onSelectView: (idx: number) => void;
  /** Opens the property schema sheet (E3). */
  onEditProperty: (col: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // The vault's "Allow Plainva extensions for .base files" (Sammelplan § 3.169 Nr. 3).
  const { settings } = useSettingsState();
  const views: any[] = Array.isArray(config?.views) ? config.views : [];
  const view = views[viewIndex] ?? {};
  const [newFilterCol, setNewFilterCol] = useState("");
  const [filterRows, setFilterRows] = useState<Record<string, unknown>[]>([]);
  useEffect(() => {
    let alive = true;
    if (!vault.queryService) return;
    vault.queryService.queryDatabaseFiles(stripPropertyFilters(config), { includeFilterMetadata: true })
      .then((rows) => { if (alive) setFilterRows(rows); })
      .catch(() => { if (alive) setFilterRows([]); });
    return () => { alive = false; };
  }, [config, vault.queryService]);
  const filterFields = baseFilterCatalog(
    [...columnsPool, ...filterRows.flatMap((row) => Object.keys(row).filter((key) => !key.startsWith("file.") && key !== "plainva"))],
    columnLabel, t, view.pinboardFilterBy,
  );
  const filterColumns = filterFields.map((field) => field.column);
  const filterLabel = (column: string) => filterFields.find((field) => field.column === column)?.label ?? columnLabel(column);
  // What a sentence may filter by (plan KI-Harness P5-4): the property columns, each with its kind — the declared
  // one, or what its values say where none is declared — and its choices. Built only while the assistant is offered.
  // The harness is loaded whenever the assistant is offered (`useBaseAi`): its schema reader is asked of it, and the
  // panel draws again when it arrives.
  const loadedAi = useAiModule();
  const aiHarness = ai ? loadedAi : null;
  const filterWordsColumns = aiHarness
    ? aiHarness.filterSchemaOf(
        filterFields.filter((field) => field.kind === "property").map((field) => field.column),
        columnLabel,
        (column) => {
          const schema = config?.columns?.[column];
          return schema?.input ? schema : { ...schema, input: inferColumnType(filterRows, column) };
        },
      )
    : [];

  // ── "This note" filters (S23) ─────────────────────────────────────────────
  // Any wiki-link-storing property can carry one — not just relations to the
  // host's base, which is what the automatic embed scope covers.
  const contextFilters = getContextFilters(config);
  const wikiLinkColumns = Object.entries((config?.columns ?? {}) as Record<string, any>)
    .filter(([, c]) => c && typeof c === "object" && (c.input === "relation" || c.input === "link" || c.reverseOf))
    .map(([k]) => k);

  // ── New entries: storage folder + template (S23) ──────────────────────────
  const newItemFolder: string = typeof config?.newItemFolder === "string" ? config.newItemFolder : "";
  const newItemTemplate: string = typeof config?.newItemTemplate === "string" ? config.newItemTemplate : "";
  const [pickItemFolder, setPickItemFolder] = useState(false);
  /**
   * The provider list row's state (C4, S17): `null` = do not show the row at
   * all (not a task database, or no account offers a list), `""` = shown with
   * nothing chosen, otherwise the chosen list's name. Resolved through the
   * shared rule, so a list that has since disappeared reads as "none" rather
   * than showing a raw stored key — the calendar picker's finding from July.
   */
  const [taskListName, setTaskListName] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      const rt = pimTaskListRuntime();
      // Same gate as the desktop: a task list belongs to a TASK database.
      if (!rt || !resolveTaskCompletionModel(config)) {
        if (alive) setTaskListName(null);
        return;
      }
      const [accounts, lists] = await Promise.all([rt.listAccounts(), rt.listTaskLists()]);
      const enabled = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
      const usable = (lists as ReadonlyArray<{ id: string; accountId: string; name?: string }>).filter((l) =>
        enabled.has(l.accountId)
      );
      if (!alive) return;
      setTaskListName(usable.length === 0 ? null : (resolveTaskListName(config, usable) ?? ""));
    })();
    return () => {
      alive = false;
    };
  }, [config]);
  const pickTemplate = () => {
    void (async () => {
      const { items } = await loadScopedTemplates(vault);
      const groups = groupTemplatesForBase(items, basePath, newItemTemplate || null);
      const ordered = [...groups.forBase, ...groups.others];
      const picked = await mSelect({
        title: t("database.templatesSection"),
        options: [
          { value: "", label: t("database.noTemplate") },
          ...ordered.map((tp) => ({ value: tp.path, label: tp.title })),
        ],
        value: newItemTemplate,
      });
      if (picked === null) return;
      onMutate((cfg) => {
        if (picked) cfg.newItemTemplate = picked;
        else delete cfg.newItemTemplate;
      });
    })();
  };

  /**
   * The provider list this database's new tasks also go to (C4, S17). The row
   * only appears where the desktop shows it too: a task database, with an
   * account that actually offers a list — a picker over nothing is not a
   * choice. The rule that reads the stored key is the shared one, so a list
   * that is gone reads as "none" here and at creation time alike.
   */
  const pickTaskList = () => {
    void (async () => {
      const rt = pimTaskListRuntime();
      if (!rt) return;
      const [accounts, lists] = await Promise.all([rt.listAccounts(), rt.listTaskLists()]);
      const enabled = new Set(accounts.filter((a) => a.enabled !== false).map((a) => a.id));
      const usable = (lists as ReadonlyArray<{ id: string; accountId: string; name?: string }>).filter((l) =>
        enabled.has(l.accountId)
      );
      const labels = new Map(
        (await listPimAccounts()).map((a) => [a.id, a.label?.trim() || a.provider] as const)
      );
      // The ring sits on the list in force (E20), resolved by the SAME rule the
      // creation path and the desktop's row ask: a stored key whose list is
      // gone marks "stays a note", which is exactly what would happen.
      const inForce = resolveTaskListTarget(config, usable);
      const picked = await mSelect({
        title: t("tasks.alsoCreateIn"),
        value: inForce ? `${inForce.accountId} ${inForce.listId}` : "",
        options: [
          { value: "", label: t("tasks.noProviderList") },
          ...taskListPickerOptions(
            usable.map((l) => ({ id: l.id, name: l.name ?? l.id, accountId: l.accountId })),
            labels,
            new Set(usable.map((l) => l.accountId)).size > 1
          ),
        ],
      });
      if (picked === null) return;
      onMutate((cfg) => {
        if (picked) cfg.taskList = picked;
        else delete cfg.taskList;
      });
    })();
  };

  // ── Sub-items (S22) ───────────────────────────────────────────────────────
  // The nesting key is per view, the column pair is database-wide — turning it
  // on therefore writes both, exactly as the desktop does through the shared
  // `enableSubItemsConfig`.
  const subItemsProperty: string | null =
    typeof view.subItemsProperty === "string" && view.subItemsProperty ? view.subItemsProperty : null;
  const selfRelationColumns: string[] = Object.entries((config?.columns ?? {}) as Record<string, any>)
    .filter(([, c]) => c && typeof c === "object" && c.input === "relation" && !c.reverseOf && c.relationBase === basePath)
    .map(([k]) => k);
  const enableSubItems = () =>
    onMutate((cfg) => {
      const { config: withCols, parentProperty } = enableSubItemsConfig(cfg, basePath, {
        parentItem: t("database.parentItem"),
        subItems: t("database.subItems"),
      });
      // The key changes on ALL views: the hierarchy is a property of the
      // database, not of one way of looking at it (desktop rule).
      Object.assign(cfg, patchAllViews(withCols, { subItemsProperty: parentProperty }, viewIndex).config);
    });
  const setSubItemsProperty = (col: string | null) =>
    applyViewEdit((cfg) => patchAllViews(cfg, { subItemsProperty: col || undefined }, viewIndex));
  // Pre-selected top logic while the view has no filter yet (desktop pattern).
  const [emptyLogic, setEmptyLogic] = useState<"all" | "any">("all");
  // Data-source editing (R3.7): folder/tag clauses in filters.and/or —
  // identical contract to the desktop's source editor (base-global).
  const [pickSourceFolder, setPickSourceFolder] = useState<"and" | "or" | null>(null);
  // Master-detail (config redesign P6): null = the area master list, otherwise
  // the open detail area. "views" is the mobile-only view-management area (the
  // desktop keeps that in the view tab strip); the rest mirror the desktop tabs.
  const [activeArea, setActiveArea] = useState<string | null>(null);

  const sourceList = (logic: "and" | "or"): any[] =>
    Array.isArray(config?.filters?.[logic]) ? config.filters[logic] : [];
  const sourcesOf = (logic: "and" | "or") =>
    sourceList(logic)
      .map((clause, idx) => ({ clause, idx }))
      .filter((c): c is { clause: string; idx: number } => isSourceCondition(c.clause));

  const addSource = (logic: "and" | "or", clause: string) =>
    onMutate((cfg) => {
      if (!cfg.filters) cfg.filters = {};
      if (!Array.isArray(cfg.filters[logic])) cfg.filters[logic] = [];
      if (!cfg.filters[logic].includes(clause)) cfg.filters[logic].push(clause);
    });

  const removeSourceAt = (logic: "and" | "or", idx: number) =>
    onMutate((cfg) => {
      cfg.filters[logic].splice(idx, 1);
    });

  const addTagSource = (logic: "and" | "or") => {
    void (async () => {
      const rows = vault.queryService ? await vault.queryService.getAllTags() : [];
      const tags = rows.map((r: { tag: string }) => r.tag);
      if (tags.length === 0) return;
      // The tag a new source clause will name: the target of "add" (E20).
      const picked = await mTargets({
        title: t("database.tag"),
        options: tags.map((tag: string) => ({ value: tag, label: `#${tag}` })),
      });
      if (picked !== null) addSource(logic, buildSourceClause("tag", picked));
    })();
  };

  const viewTypeLabel = (type: string) => t(baseViewTypeMeta(type).labelKey);

  const order: string[] = Array.isArray(view.order)
    ? view.order.map((c: string) => c.replace(/^note\./, ""))
    : [];
  const shown = order.filter((c) => !c.startsWith("file."));
  const hidden = columnsPool.filter((c) => !shown.includes(c));

  /**
   * A view change made by the shared view edits (R16), applied to the
   * screen's working copy; answers what it did (`null`: nothing to do).
   */
  const applyViewEdit = (make: (cfg: any) => ViewEdit | null): ViewEdit | null => {
    const edit = make(config);
    if (!edit) return null;
    onMutate((cfg) => {
      const made = make(cfg);
      if (made) Object.assign(cfg, made.config);
    }, edit.change);
    return edit;
  };
  /** The active view as `fn` changes a copy of it (nothing where the database holds no view there). */
  const mutateView = (fn: (v: any) => void) =>
    applyViewEdit((cfg) => updateView(cfg, viewIndex, (v) => {
      const copy = JSON.parse(JSON.stringify(v));
      fn(copy);
      return copy;
    }));

  const setOrder = (next: string[]) => applyViewEdit((cfg) => setViewOrder(cfg, viewIndex, ["file.name", ...next]));
  const resizeColumn = async (col: string) => {
    const label = col === "file.name" ? t("database.colFileName") : columnLabel(col);
    const current = typeof view.widths?.[col] === "number" ? String(view.widths[col]) : "";
    const answer = await mPrompt({
      title: `${t("database.resizeColumn")} — ${label}`,
      initial: current,
      placeholder: t("database.columnWidthPrompt"),
    });
    if (answer.cancelled) return;
    const trimmed = answer.value.trim();
    if (!trimmed) {
      applyViewEdit((cfg) => setViewWidth(cfg, viewIndex, col, null));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    applyViewEdit((cfg) => setViewWidth(cfg, viewIndex, col, Math.max(BASE_COL_WIDTH_MIN, Math.min(BASE_COL_WIDTH_MAX, clampBaseColWidth(parsed)))));
  };

  const moveColumn = (col: string, delta: -1 | 1) => {
    const idx = shown.indexOf(col);
    const to = idx + delta;
    if (idx < 0 || to < 0 || to >= shown.length) return;
    const next = [...shown];
    next.splice(idx, 1);
    next.splice(to, 0, col);
    setOrder(next);
  };

  const sortRules: Array<{ property: string; direction: string }> = Array.isArray(view.sort)
    ? view.sort
    : [];
  // The shared query sorts file.* columns too (desktop parity, E2).
  const sortableColumns = ["file.name", "file.mtime", "file.size", ...columnsPool];
  const sortLabel = (col: string) =>
    col === "file.name"
      ? t("database.colFileName")
      : col === "file.mtime"
        ? t("database.colModified")
        : col === "file.size"
          ? t("database.colSize")
          : columnLabel(col.replace(/^note\./, ""));
  const moveSortRule = (idx: number, delta: -1 | 1) => {
    const to = idx + delta;
    if (to < 0 || to >= sortRules.length) return;
    applyViewEdit((cfg) => moveViewSortRule(cfg, viewIndex, idx, to));
  };

  const filterModel = buildUIFilterModel(view);
  const filterLogic: "all" | "any" = filterModel.hasEntries ? filterModel.topLogic : emptyLogic;
  const setFilterLogic = (to: "all" | "any") => {
    if (filterModel.hasEntries) {
      applyViewEdit((cfg) => setViewFilters(cfg, viewIndex, (v) => moveTopFilterEntries(v, to)));
    } else setEmptyLogic(to);
  };
  const simpleRules = filterModel.entries.filter((e) => e.kind === "rule") as Array<{
    kind: "rule";
    ref: FilterEntryRef;
    rule: PropertyFilterRule;
  }>;
  const groupEntries = filterModel.entries.filter((e) => e.kind === "group") as Array<{
    kind: "group";
    ref: FilterEntryRef;
    logic: "all" | "any";
    items: UIGroupItem[];
  }>;
  const leftoverEntries = filterModel.entries.filter(
    (e) => e.kind === "rawString" || e.kind === "opaque",
  );

  const addGroup = () => {
    void (async () => {
      const col = await mTargets({
        title: t("database.filterGroup"),
        options: filterFields.map((field) => ({ value: field.column, label: field.label })),
      });
      if (col === null) return;
      applyViewEdit((cfg) =>
        setViewFilters(cfg, viewIndex, (v) =>
          addGroupWithRule(v, "all", serializePropertyFilter({ column: col, op: "notEmpty", value: "" }), filterLogic),
        ),
      );
    })();
  };

  const addView = () => {
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("database.addView"),
        message: t("database.renameViewPrompt"),
      });
      const name = value?.trim();
      if (cancelled || !name) return;
      const edit = applyViewEdit((cfg) => addViewEdit(cfg, { type: "table", name, order: ["file.name", ...shown.map((c) => c)] }));
      if (edit) onSelectView(edit.active);
    })();
  };

  const renameView = () => {
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("database.renameView"),
        message: t("database.renameViewPrompt"),
        initial: String(view.name ?? ""),
      });
      const name = value?.trim();
      if (cancelled || !name) return;
      applyViewEdit((cfg) => renameViewEdit(cfg, viewIndex, name));
    })();
  };

  // Desktop parity (E2): duplicate inserts a deep copy right after the
  // source view and selects it; reorder moves the view within the file.
  const duplicateView = () => {
    const name = `${String(view.name || viewTypeLabel(view.type ?? "table"))} ${t("database.copySuffix")}`;
    const edit = applyViewEdit((cfg) => duplicateViewEdit(cfg, viewIndex, name));
    if (edit) onSelectView(edit.active);
  };

  const moveView = (idx: number, delta: -1 | 1) => {
    const edit = applyViewEdit((cfg) => moveViewEdit(cfg, idx, idx + delta, viewIndex));
    if (edit && edit.active !== viewIndex) onSelectView(edit.active);
  };

  const deleteView = () => {
    if (views.length <= 1) return;
    void (async () => {
      const ok = await mConfirm({
        title: t("database.deleteView"),
        message: String(view.name ?? ""),
        danger: true,
        confirmLabel: t("common.delete"),
      });
      if (!ok) return;
      const edit = applyViewEdit((cfg) => removeViewEdit(cfg, viewIndex, viewIndex));
      if (edit) onSelectView(edit.active);
    })();
  };

  // New property (E3): name prompt → type pick → schema + active view order.
  const addProperty = () => {
    void (async () => {
      const { value, cancelled } = await mPrompt({
        title: t("properties.addProperty"),
        message: t("properties.namePlaceholder"),
      });
      const name = value?.trim();
      if (cancelled || !name) return;
      if (!isValidNewPropertyName(name, columnsPool, "")) {
        toast.error(t("properties.renameInvalid"));
        return;
      }
      // A step of "new property": nothing is in force yet, so nothing is
      // preselected (E20) — the list is what to create.
      const type = await mActions({
        title: t("properties.chooseType"),
        options: NEW_PROPERTY_TYPES.map((tp) => ({ value: tp, label: t(`properties.type_${tp}`) })),
      });
      if (type === null) return;
      onMutate((cfg) => {
        if (!cfg.columns || Array.isArray(cfg.columns)) cfg.columns = {};
        cfg.columns[name] = { input: type };
        const v = cfg.views[viewIndex];
        if (v) {
          if (!Array.isArray(v.order)) v.order = ["file.name"];
          if (!v.order.includes(name)) v.order.push(name);
        }
      });
    })();
  };

  // View-specific selectors offer only the property types they can display
  // (maintainer 2026-07-18), via the shared helper so desktop + mobile agree.
  // The active value is always kept so an existing config never silently drops.
  const getColInput = (c: string): string | undefined => config?.columns?.[c]?.input;
  const dateColumns = columnsForBaseSelector("dateField", columnsPool, getColInput, { current: view.dateField });
  const endColumns = columnsForBaseSelector("dateField", columnsPool.filter((c) => c !== view.dateField), getColInput, { current: view.endField });
  const colorColumns = columnsForBaseSelector("boardGroup", columnsPool, getColInput, { current: view.colorBy });
  const groupColumns = columnsForBaseSelector("boardGroup", columnsPool, getColInput, { current: view.groupBy });
  const coverColumns = columnsForBaseSelector("galleryCover", columnsPool, getColInput, { current: view.coverImage });

  // Master list (config redesign P6): "views" (mobile-only view management)
  // first, then the five config areas from the shared catalog. Each row shows a
  // live one-glance summary.
  const filterCount = simpleRules.length + groupEntries.length + leftoverEntries.length;
  const sourceCount = sourcesOf("and").length + sourcesOf("or").length;
  const masterAreas: { id: string; icon: typeof Layers; labelKey: string; summary: string }[] = [
    { id: "views", icon: Layers, labelKey: "database.viewOptions", summary: String(views.length) },
    ...BASE_CONFIG_AREAS.map((a) => ({
      id: a.id,
      icon: a.icon,
      labelKey: a.labelKey,
      summary:
        a.id === "view" ? viewTypeLabel(view.type ?? "table")
          : a.id === "columns" ? String(shown.length)
            : a.id === "filter" ? (filterCount > 0 ? String(filterCount) : "—")
              : a.id === "sort" ? (sortRules.length > 0 ? String(sortRules.length) : "—")
                : sourceCount > 0 ? String(sourceCount) : "—",
    })),
  ];
  const detailLabel =
    activeArea === "views" ? t("database.viewOptions") : t(baseConfigArea(activeArea ?? "")?.labelKey ?? "database.configure");

  return (
    <div className="m-sheet-backdrop" onClick={onClose}>
      <div className="pv-sheet m-sheet m-sheet--config" onClick={(e) => e.stopPropagation()}>
        <SheetGrip onClose={onClose} />

        {activeArea === null && (
          <>
            <p className="m-sheet-title">{t("database.configure")}</p>
            {masterAreas.map((a) => {
              const AreaIcon = a.icon;
              return (
                <button className="m-row m-row--split" key={a.id} onClick={() => setActiveArea(a.id)}>
                  <span className="m-row-main m-row--static"><AreaIcon size={ICON.head} /><span>{t(a.labelKey)}</span></span>
                  <span className="m-cfg-summary">{a.summary}</span>
                  <ChevronRight size={ICON.head} />
                </button>
              );
            })}
          </>
        )}

        {activeArea !== null && (
          <div className="m-cfg-detailhead">
            <IconButton label={t("editor.back")} onClick={() => setActiveArea(null)}><ChevronLeft size={ICON.head} /></IconButton>
            <span className="m-sheet-title" style={{ margin: 0 }}>{detailLabel}</span>
          </div>
        )}

        {/* Data source (base-global, desktop contract: filters.and/or) */}
        {activeArea === "source" && (
        <>
        <SectionLabel className="m-sectionlabel--inset">{t("database.sourceConfig")}</SectionLabel>
        {sourcesOf("and").length + sourcesOf("or").length === 0 && (
          <p className="m-hint">{t("database.noSources")}</p>
        )}
        {(["and", "or"] as const).map((logic) =>
          sourcesOf(logic).length === 0 ? null : (
            <div key={logic}>
              <p className="m-hint">
                {t(logic === "and" ? "database.matchAll" : "database.matchAny")}
              </p>
              {sourcesOf(logic).map(({ clause, idx }) => {
                const parsed = parseSourceClause(clause);
                const label = parsed?.type === "tag" ? t("database.tag") : t("database.folder");
                let display = parsed?.value ?? clause;
                if (parsed?.type === "tag" && !display.startsWith("#")) display = `#${display}`;
                if (parsed?.type === "folder" && display === "/") display = `/ (${t("database.rootFolder")})`;
                return (
                  <div className="m-row m-row--split" key={`${logic}-${idx}`}>
                    <span className="m-row-main m-row--static">
                      {parsed?.type === "tag" ? <Hash size={ICON.head} /> : <Folder size={ICON.head} />}
                      <span>
                        {label}: {display}
                      </span>
                    </span>
                    <IconButton label={t("common.delete")} onClick={() => removeSourceAt(logic, idx)}>
                      <X size={ICON.head} />
                    </IconButton>
                  </div>
                );
              })}
            </div>
          ),
        )}
        {/* One add set (defaults to AND — the common case; existing OR sources
            from the desktop still show above and stay deletable). */}
        <div className="m-config-actions">
          <Button variant="ghost" size="sm" onClick={() => setPickSourceFolder("and")}>
            + {t("database.folder")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => addTagSource("and")}>
            + {t("database.tag")}
          </Button>
        </div>

        {/* New entries (S23): where they are stored and which template seeds
            them. Both are database-wide settings the phone could READ but never
            set — a database created here kept asking the folder dialog. */}
        <SectionLabel className="m-sectionlabel--inset">{t("database.newItem")}</SectionLabel>
        <button className="m-row m-row--split" onClick={() => setPickItemFolder(true)}>
          <span className="m-peeklabel">{t("database.changeNewItemFolder")}</span>
          <span className="m-peekvalue">{newItemFolder || t("database.storageFolderUnset")}</span>
        </button>
        <button className="m-row m-row--split" onClick={pickTemplate}>
          <span className="m-peeklabel">{t("database.templatesSection")}</span>
          <span className="m-peekvalue">
            {newItemTemplate ? noteDisplayName(newItemTemplate.split("/").pop() ?? "") : t("database.noTemplate")}
          </span>
        </button>
        {taskListName !== null && (
          <button className="m-row m-row--split" onClick={pickTaskList}>
            <span className="m-peeklabel">{t("tasks.alsoCreateIn")}</span>
            <span className="m-peekvalue">{taskListName || t("tasks.noProviderList")}</span>
          </button>
        )}

        {/* Sub-items (S22): structure, not presentation — it creates a
            self-relation column pair in the database, so it sits with the data
            source exactly as it does on the desktop. */}
        <SectionLabel className="m-sectionlabel--inset">{t("database.subItems")}</SectionLabel>
        <div className="m-row m-row--split">
          <span className="m-peeklabel">{t("database.enableSubItems")}</span>
          <Switch
            checked={!!subItemsProperty}
            label={t("database.enableSubItems")}
            onChange={(on) => (on ? enableSubItems() : setSubItemsProperty(null))}
          />
        </div>
        {subItemsProperty && selfRelationColumns.length > 1 && (
          <div className="m-turninto">
            {selfRelationColumns.map((c) => (
              <Chip key={c} selected={subItemsProperty === c} onClick={() => setSubItemsProperty(c)}>
                {columnLabel(c)}
              </Chip>
            ))}
          </div>
        )}
        <p className="m-hint">{t("database.subItemsHint")}</p>
        </>
        )}

        {/* Views — mobile-only view management (desktop: view tab strip).
            A view is a place to go, not a value (E20): the one on screen is
            the row's `current` state, the others carry no mark. It was a ring
            list, and no ring stood outside this sheet's own file. */}
        {activeArea === "views" && (
        <>
        <GroupCard>
          <RowList>
            {views.map((v, i) => (
              <Row
                controls
                current={i === viewIndex}
                data-testid="cfg-view-row"
                key={`${v.name ?? ""}-${i}`}
                title={v.name || viewTypeLabel(v.type ?? "table")}
                onClick={() => onSelectView(i)}
                end={
                  <>
                    <IconButton label={t("block.moveUp")} disabled={i === 0} onClick={() => moveView(i, -1)}>
                      <ArrowUp size={ICON.head} />
                    </IconButton>
                    <IconButton
                      label={t("block.moveDown")}
                      disabled={i === views.length - 1}
                      onClick={() => moveView(i, 1)}
                    >
                      <ArrowDown size={ICON.head} />
                    </IconButton>
                  </>
                }
              />
            ))}
          </RowList>
        </GroupCard>
        <button className="m-row" onClick={addView}>
          <Plus size={ICON.head} />
          <span>{t("database.addView")}</span>
        </button>
        <div className="m-config-actions">
          <Button variant="ghost" size="sm" onClick={renameView}>
            {t("database.renameView")}
          </Button>
          <Button variant="ghost" size="sm" onClick={duplicateView}>
            <Copy size={ICON.meta} /> {t("database.duplicateView")}
          </Button>
          {views.length > 1 && (
            <Button variant="danger" size="sm" onClick={deleteView}>
              {t("database.deleteView")}
            </Button>
          )}
        </div>
        </>
        )}

        {/* View — type + type-specific options + date format */}
        {activeArea === "view" && (
        <>
        <SectionLabel className="m-sectionlabel--inset">{t("database.viewType")}</SectionLabel>
        <div className="m-turninto">
          {viewTypes(settings.extendedDatabases).map((type) => (
            <Chip
              selected={(view.type ?? "table") === type}
              key={type}
              onClick={() =>
                mutateView((v) => {
                  v.type = type;
                })
              }
            >
              {viewTypeLabel(type)}
            </Chip>
          ))}
        </div>

        {/* Board grouping / calendar+timeline date fields */}
        {view.type === "board" && (
          <>
            <SectionLabel className="m-sectionlabel--inset">{t("database.groupBy")}</SectionLabel>
            <div className="m-turninto">
              {groupColumns.map((c) => (
                <Chip
                  selected={view.groupBy === c}
                  key={c}
                  onClick={() =>
                    mutateView((v) => {
                      v.groupBy = c;
                    })
                  }
                >
                  {columnLabel(c)}
                </Chip>
              ))}
              {onCreateColumn && (
                <Chip onClick={() => onCreateColumn("select")} testId="base-create-group-column">
                  + {t("database.createNewField")}
                </Chip>
              )}
            </div>
            {/* Swimlanes (issue #83): the second axis, never the column property. */}
            <SectionLabel className="m-sectionlabel--inset">{t("database.laneBy")}</SectionLabel>
            <div className="m-turninto">
              <Chip
                selected={!view.boardLaneBy}
                onClick={() =>
                  mutateView((v) => {
                    delete v.boardLaneBy;
                  })
                }
              >
                {t("database.laneNone")}
              </Chip>
              {groupColumns.filter((c) => c !== view.groupBy).map((c) => (
                <Chip
                  selected={view.boardLaneBy === c}
                  key={c}
                  onClick={() =>
                    mutateView((v) => {
                      v.boardLaneBy = c;
                    })
                  }
                >
                  {columnLabel(c)}
                </Chip>
              ))}
            </div>
            {/* Column color mode (E1, WP3 parity): chip only vs. whole list. */}
            <SectionLabel className="m-sectionlabel--inset">{t("database.boardColor")}</SectionLabel>
            <div className="m-turninto">
              {(["chip", "column"] as const).map((mode) => (
                <Chip
                  selected={(view.boardColorMode === "column" ? "column" : "chip") === mode}
                  key={mode}
                  onClick={() =>
                    mutateView((v) => {
                      if (mode === "column") v.boardColorMode = "column";
                      else delete v.boardColorMode;
                    })
                  }
                >
                  {t(mode === "column" ? "database.boardColorColumn" : "database.boardColorChip")}
                </Chip>
              ))}
            </div>
            {/* WIP limits (issue #83): one row per option of the grouping column;
                a tap asks for the number, empty clears. The board header shows
                `n/limit` and turns to the warning tone once exceeded. */}
            {view.groupBy && Array.isArray(config?.columns?.[view.groupBy]?.options) && config.columns[view.groupBy].options.length > 0 && (
              <>
                <SectionLabel className="m-sectionlabel--inset">{t("database.wipLimit")}</SectionLabel>
                <GroupCard>
                  <RowList>
                    {config.columns[view.groupBy].options.map((o: any) => {
                      const key = String(typeof o === "string" ? o : (o?.value ?? ""));
                      if (!key) return null;
                      const limit = (view.boardWipLimits as Record<string, number> | undefined)?.[key];
                      return (
                        <Row
                          key={key}
                          title={key}
                          end={<span className="m-prop-val">{limit != null ? String(limit) : t("database.wipLimitNone")}</span>}
                          data-testid={`cfg-wip-${key}`}
                          onClick={() => {
                            void (async () => {
                              const res = await mPrompt({ title: t("database.wipLimit"), message: t("database.wipLimitHint"), initial: limit != null ? String(limit) : "" });
                              if (res.cancelled) return;
                              const n = Number(res.value.trim());
                              mutateView((v) => {
                                const next = { ...((v.boardWipLimits as Record<string, number> | undefined) ?? {}) };
                                if (res.value.trim() === "" || !Number.isInteger(n) || n <= 0) delete next[key];
                                else next[key] = n;
                                if (Object.keys(next).length > 0) v.boardWipLimits = next;
                                else delete v.boardWipLimits;
                              });
                            })();
                          }}
                        />
                      );
                    })}
                  </RowList>
                </GroupCard>
              </>
            )}
          </>
        )}
        {(view.type === "calendar" || view.type === "timeline") && (
          <>
            <SectionLabel className="m-sectionlabel--inset">{t("database.dateField")}</SectionLabel>
            <div className="m-turninto">
              {dateColumns.length === 0 && (
                <span className="m-sectionlabel m-sectionlabel--inset" style={{ fontWeight: 400, textTransform: "none" }}>{t("database.noDateColumn")}</span>
              )}
              {dateColumns.map((c) => (
                <Chip
                  selected={view.dateField === c}
                  key={c}
                  onClick={() =>
                    mutateView((v) => {
                      v.dateField = c;
                    })
                  }
                >
                  {columnLabel(c)}
                </Chip>
              ))}
              {onCreateColumn && (
                <Chip onClick={() => onCreateColumn("date")} testId="base-create-date-column">
                  + {t("database.createNewField")}
                </Chip>
              )}
            </div>
            {view.type === "timeline" && (
              <>
                <SectionLabel className="m-sectionlabel--inset">{t("database.endDateField")}</SectionLabel>
                <div className="m-turninto">
                  <Chip
                    selected={!view.endField}
                    onClick={() =>
                      mutateView((v) => {
                        delete v.endField;
                      })
                    }
                  >
                    {t("database.noEndDate")}
                  </Chip>
                  {endColumns.map((c) => (
                    <Chip
                      selected={view.endField === c}
                      key={c}
                      onClick={() =>
                        mutateView((v) => {
                          v.endField = c;
                        })
                      }
                    >
                      {columnLabel(c)}
                    </Chip>
                  ))}
                </div>
              </>
            )}
            {(view.type === "timeline" || view.type === "board") && (
              <>
                {/* Colour by property (S21b): the same field the desktop
                    timeline reads, written into the same `colorBy` key. Since
                    2026-09-19 a BOARD reads it too, for its cards - under its
                    own label, because a board has a column colour as well. */}
                <SectionLabel className="m-sectionlabel--inset">{t(view.type === "board" ? "database.boardCardColorField" : "database.colorField")}</SectionLabel>
                <div className="m-turninto">
                  <Chip
                    selected={!view.colorBy}
                    onClick={() =>
                      mutateView((v) => {
                        delete v.colorBy;
                      })
                    }
                  >
                    {t("database.noColorField")}
                  </Chip>
                  {colorColumns.map((c) => (
                    <Chip
                      selected={view.colorBy === c}
                      key={c}
                      data-testid={`base-cfg-color-${c}`}
                      onClick={() =>
                        mutateView((v) => {
                          v.colorBy = c;
                        })
                      }
                    >
                      {columnLabel(c)}
                    </Chip>
                  ))}
                </div>
                {view.type === "board" && <p className="m-hint">{t("database.boardCardColorHint")}</p>}
              </>
            )}
          </>
        )}
        {view.type === "gallery" && (
          <>
            {/* Cover image column (E3, desktop views[i].coverImage contract) */}
            <SectionLabel className="m-sectionlabel--inset">{t("database.coverImage")}</SectionLabel>
            <div className="m-turninto">
              <Chip
                selected={!view.coverImage}
                onClick={() =>
                  mutateView((v) => {
                    delete v.coverImage;
                  })
                }
              >
                {t("database.noCover")}
              </Chip>
              {coverColumns.map((c) => (
                <Chip
                  selected={view.coverImage === c}
                  key={c}
                  onClick={() =>
                    mutateView((v) => {
                      v.coverImage = c;
                    })
                  }
                >
                  {columnLabel(c)}
                </Chip>
              ))}
            </div>
          </>
        )}
        {dateColumns.length > 0 && (
          <>
            {/* Per-view date format (E3, desktop views[i].dateFormat contract) */}
            <SectionLabel className="m-sectionlabel--inset">{t("database.dateFormat")}</SectionLabel>
            <div className="m-turninto">
              {DATE_FORMATS.map((fmt) => (
                <Chip
                  selected={(view.dateFormat ?? "default") === fmt}
                  key={fmt}
                  onClick={() =>
                    mutateView((v) => {
                      if (fmt === "default") delete v.dateFormat;
                      else v.dateFormat = fmt;
                    })
                  }
                >
                  {t(
                    fmt === "default"
                      ? "database.dateFormatDefault"
                      : fmt === "long"
                        ? "database.dateFormatLong"
                        : fmt === "iso"
                          ? "database.dateFormatIso"
                          : "database.dateFormatRelative",
                  )}
                </Chip>
              ))}
            </div>
          </>
        )}

        </>
        )}

        {/* Columns (E3: pencil opens the schema sheet, + adds a property) */}
        {activeArea === "columns" && (
        <>
        <SectionLabel className="m-sectionlabel--inset">{t("database.properties")}</SectionLabel>
        <p className="m-hint">{t("database.summaryHint")}</p>
        <div className="m-cfg-property">
          <div className="m-row m-row--split">
            <span className="m-row-main">{t("database.colFileName")}</span>
            {(view.type === "table" || !view.type) && (
              <IconButton
                label={t("database.resizeColumn")}
                onClick={() => { void resizeColumn("file.name"); }}
              >
                <MoveHorizontal size={ICON.head} />
              </IconButton>
            )}
          </div>
          <div className="m-cfg-property-summary">
            <span>{t("database.summary")}</span>
            <ColumnSummarySelect
              columnLabel={t("database.colFileName")}
              value={view.summaries?.["file.name"] ?? ""}
              onChange={(value) => mutateView((v) => {
                const summaries = { ...(v.summaries ?? {}) };
                if (value) summaries["file.name"] = value;
                else delete summaries["file.name"];
                if (Object.keys(summaries).length) v.summaries = summaries;
                else delete v.summaries;
              })}
            />
          </div>
        </div>
        {shown.map((c, idx) => (
          <div className="m-cfg-property" key={c}>
          <div className="m-row m-row--split">
            <button
              className="m-row-main"
              onClick={() => setOrder(shown.filter((x) => x !== c))}
            >
              <span>{columnLabel(c)}</span>
              <ChoiceMark multiple on />
            </button>
            <IconButton
              label={t("properties.editColumn", { column: columnLabel(c) })}
              onClick={() => onEditProperty(c)}
            >
              <Pencil size={ICON.head} />
            </IconButton>
            {(view.type === "table" || !view.type) && (
              <IconButton
                label={t("database.resizeColumn")}
                onClick={() => { void resizeColumn(c); }}
              >
                <MoveHorizontal size={ICON.head} />
              </IconButton>
            )}
            <IconButton label={t("block.moveUp")} disabled={idx === 0} onClick={() => moveColumn(c, -1)}>
              <ArrowUp size={ICON.head} />
            </IconButton>
            <IconButton
              label={t("block.moveDown")}
              disabled={idx === shown.length - 1}
              onClick={() => moveColumn(c, 1)}
            >
              <ArrowDown size={ICON.head} />
            </IconButton>
          </div>
          <div className="m-cfg-property-summary">
            <span>{t("database.summary")}</span>
            <ColumnSummarySelect
              columnLabel={columnLabel(c)}
              value={view.summaries?.[c] ?? ""}
              onChange={(value) => mutateView((v) => {
                const summaries = { ...(v.summaries ?? {}) };
                if (value) summaries[c] = value;
                else delete summaries[c];
                if (Object.keys(summaries).length) v.summaries = summaries;
                else delete v.summaries;
              })}
            />
          </div>
          </div>
        ))}
        {hidden.map((c) => (
          <div className="m-row m-row--split" key={c}>
            <button className="m-row-main" onClick={() => setOrder([...shown, c])}>
              <span>{columnLabel(c)}</span>
              <ChoiceMark multiple on={false} />
            </button>
            <IconButton
              label={t("properties.editColumn", { column: columnLabel(c) })}
              onClick={() => onEditProperty(c)}
            >
              <Pencil size={ICON.head} />
            </IconButton>
          </div>
        ))}
        <button className="m-row" onClick={addProperty}>
          <Plus size={ICON.head} />
          <span>{t("properties.addProperty")}</span>
        </button>
        </>
        )}

        {/* Sort (E2: priorities reorder, file.* columns join the pool) */}
        {activeArea === "sort" && (
        <>
        {sortRules.map((rule, idx) => (
          <div className="m-row m-row--split" key={`${rule.property}-${idx}`}>
            <button
              className="m-row-main"
              onClick={() =>
                mutateView((v) => {
                  v.sort[idx].direction = rule.direction === "DESC" ? "ASC" : "DESC";
                })
              }
            >
              <ArrowUpDown size={ICON.head} />
              <span>
                {sortLabel(rule.property)} · {rule.direction === "DESC" ? "↓" : "↑"}
              </span>
            </button>
            <IconButton label={t("block.moveUp")} disabled={idx === 0} onClick={() => moveSortRule(idx, -1)}>
              <ArrowUp size={ICON.head} />
            </IconButton>
            <IconButton
              label={t("block.moveDown")}
              disabled={idx === sortRules.length - 1}
              onClick={() => moveSortRule(idx, 1)}
            >
              <ArrowDown size={ICON.head} />
            </IconButton>
            <IconButton
              label={t("database.deleteView")}
              onClick={() =>
                mutateView((v) => {
                  v.sort.splice(idx, 1);
                })
              }
            >
              <X size={ICON.head} />
            </IconButton>
          </div>
        ))}
        <div className="m-turninto">
          {sortableColumns
            .filter(
              (c) =>
                !sortRules.some(
                  (r) => r.property === c || r.property.replace(/^note\./, "") === c,
                ),
            )
            .map((c) => (
              <Chip
                key={c}
                onClick={() =>
                  mutateView((v) => {
                    if (!Array.isArray(v.sort)) v.sort = [];
                    v.sort.push({ property: c, direction: "ASC" });
                  })
                }
              >
                + {sortLabel(c)}
              </Chip>
            ))}
        </div>
        </>
        )}

        {/* Property filters on THIS view (desktop per-view contract, E2:
            top logic toggle + Notion-style groups + raw leftovers). */}
        {activeArea === "filter" && (
        <>
        <p className="m-sectionlabel m-sectionlabel--inset">
          {t("database.filterPerViewHint")}
        </p>

        {/* A filter from a sentence (plan KI-Harness P5-4), the desktop's
            twin: the rules it would be are shown first, and only "Apply"
            adds them to this view. */}
        {ai && (
          <div className="m-filterwords">
            <FilterInWords
              ai={ai}
              columns={filterWordsColumns}
              rows={filterRows}
              onApply={(rules, logic) =>
                mutateView((v) => {
                  Object.assign(v, addFilterRules(v, rules, logic, filterLogic));
                })
              }
            />
          </div>
        )}

        {/* "This note" (S23): a self-reference filter for an EMBEDDED database
            — the project note lists its own tasks. Stored plainva-side, so
            Obsidian and the standalone view show every row. */}
        {wikiLinkColumns.length > 0 && (
          <>
            <SectionLabel className="m-sectionlabel--inset">{t("database.filterThisNote")}</SectionLabel>
            {wikiLinkColumns.map((c) => (
              <div className="m-row m-row--split" key={c}>
                <span className="m-peeklabel">{filterLabel(c)}</span>
                <Switch
                  checked={contextFilters.includes(c)}
                  label={`${filterLabel(c)} — ${t("database.filterThisNote")}`}
                  onChange={(on) =>
                    onMutate((cfg) => Object.assign(cfg, on ? addContextFilter(cfg, c) : removeContextFilter(cfg, c)))
                  }
                />
              </div>
            ))}
            <p className="m-hint">{t("database.filterThisNoteTip")}</p>
          </>
        )}
        <div className="m-turninto">
          {(["all", "any"] as const).map((logic) => (
            <Chip selected={filterLogic === logic} key={logic} onClick={() => setFilterLogic(logic)}>
              {t(logic === "all" ? "database.filterMatchAll" : "database.filterMatchAny")}
            </Chip>
          ))}
        </div>
        {simpleRules.map((entry, idx) => (
          <FilterRuleRow
            columnLabel={filterLabel}
            fields={filterFields}
            rows={filterRows}
            key={idx}
            onChange={(rule) =>
              onMutate((cfg) => {
                const v = cfg.views[viewIndex];
                Object.assign(v, updateTopFilterRule(v, entry.ref, serializePropertyFilter(rule)));
              })
            }
            onRemove={() =>
              onMutate((cfg) => {
                const v = cfg.views[viewIndex];
                Object.assign(v, removeFilterEntry(v, entry.ref));
              })
            }
            rule={entry.rule}
          />
        ))}
        {groupEntries.map((group, gi) => (
          <div className="m-filtergroup" key={`group-${gi}`}>
            <div className="m-filterrule-head">
              <span className="m-filterrule-col">{t("database.filterGroup")}</span>
              <span className="m-headactions">
                {(["all", "any"] as const).map((logic) => (
                  <Chip
                    selected={group.logic === logic}
                    key={logic}
                    onClick={() =>
                      onMutate((cfg) => {
                        const v = cfg.views[viewIndex];
                        Object.assign(v, setGroupLogic(v, group.ref, logic));
                      })
                    }
                  >
                    {t(logic === "all" ? "database.filterMatchAll" : "database.filterMatchAny")}
                  </Chip>
                ))}
                <IconButton
                  label={t("common.delete")}
                  onClick={() =>
                    onMutate((cfg) => {
                      const v = cfg.views[viewIndex];
                      Object.assign(v, removeFilterEntry(v, group.ref));
                    })
                  }
                >
                  <Trash2 size={ICON.head} />
                </IconButton>
              </span>
            </div>
            {group.items.map((item, ii) =>
              item.rule ? (
                <FilterRuleRow
                  columnLabel={filterLabel}
            fields={filterFields}
            rows={filterRows}
                  key={ii}
                  onChange={(rule) =>
                    onMutate((cfg) => {
                      const v = cfg.views[viewIndex];
                      Object.assign(
                        v,
                        updateGroupRule(v, group.ref, item.idx, serializePropertyFilter(rule)),
                      );
                    })
                  }
                  onRemove={() =>
                    onMutate((cfg) => {
                      const v = cfg.views[viewIndex];
                      Object.assign(v, removeGroupRule(v, group.ref, item.idx));
                    })
                  }
                  rule={item.rule}
                />
              ) : (
                <RawFilterRow
                  key={ii}
                  onRemove={() =>
                    onMutate((cfg) => {
                      const v = cfg.views[viewIndex];
                      Object.assign(v, removeGroupRule(v, group.ref, item.idx));
                    })
                  }
                  raw={item.raw}
                  notApplied={item.applied ? null : t("database.filterNotApplied")}
                />
              ),
            )}
            <div className="m-turninto">
              {filterColumns.map((c) => (
                <Chip
                  key={c}
                  onClick={() =>
                    onMutate((cfg) => {
                      const v = cfg.views[viewIndex];
                      Object.assign(
                        v,
                        addRuleToGroup(
                          v,
                          group.ref,
                          serializePropertyFilter({ column: c, op: "notEmpty", value: "" }),
                        ),
                      );
                    })
                  }
                >
                  + {filterLabel(c)}
                </Chip>
              ))}
            </div>
          </div>
        ))}
        {leftoverEntries.map((entry, idx) => (
          <RawFilterRow
            key={`raw-${idx}`}
            onRemove={() =>
              onMutate((cfg) => {
                const v = cfg.views[viewIndex];
                Object.assign(v, removeFilterEntry(v, entry.ref));
              })
            }
            raw={entry.kind === "rawString" ? entry.raw : JSON.stringify(entry.raw)}
            notApplied={
              entry.kind === "rawString"
                ? entry.applied ? null : t("database.filterNotApplied")
                : entry.unapplied.length > 0
                  ? t("database.filterPartlyNotApplied", { conditions: entry.unapplied.join(", ") })
                  : null
            }
          />
        ))}
        <div className="m-turninto">
          {filterColumns.map((c) => (
            <Chip
              selected={newFilterCol === c}
              key={c}
              onClick={() => {
                setNewFilterCol("");
                onMutate((cfg) => {
                  const v = cfg.views[viewIndex];
                  Object.assign(
                    v,
                    addTopFilterRule(
                      v,
                      serializePropertyFilter({ column: c, op: "notEmpty", value: "" }),
                      filterLogic,
                    ),
                  );
                });
              }}
            >
              + {filterLabel(c)}
            </Chip>
          ))}
          {filterColumns.length > 0 && (
            <Button variant="ghost" size="sm" onClick={addGroup}>
              + {t("database.filterGroup")}
            </Button>
          )}
        </div>
          </>
        )}
      </div>

      {pickSourceFolder && (
        <AreaBoundary area="sheet:folderPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setPickSourceFolder(null) }}>
        <FolderPickerSheet
          onClose={() => setPickSourceFolder(null)}
          onPick={(path) => {
            // The desktop stores the vault root as "/".
            addSource(pickSourceFolder, buildSourceClause("folder", path || "/"));
          }}
          title={t("database.folder")}
          vault={vault}
        />
        </AreaBoundary>
      )}
      {pickItemFolder && (
        <AreaBoundary area="sheet:folderPicker" size="dialog" exit={{ label: t("common.close"), onExit: () => setPickItemFolder(false) }}>
        <FolderPickerSheet
          onClose={() => setPickItemFolder(false)}
          onPick={(path) => {
            setPickItemFolder(false);
            onMutate((cfg) => {
              if (path) cfg.newItemFolder = path;
              else delete cfg.newItemFolder;
            });
          }}
          title={t("database.newItemFolderTitle")}
          vault={vault}
        />
        </AreaBoundary>
      )}
    </div>
  );
}

function FilterRuleRow({
  rule: storedRule,
  columnLabel,
  fields,
  rows,
  onChange: onCommit,
  onRemove,
}: {
  rule: PropertyFilterRule;
  columnLabel: (col: string) => string;
  fields: readonly BaseFilterField[];
  rows: ReadonlyArray<Record<string, unknown>>;
  onChange: (rule: PropertyFilterRule) => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const [rule, onChange] = useFilterRuleDraft(storedRule, onCommit);
  const needsValue = rule.op !== "empty" && rule.op !== "notEmpty";
  const kind = fields.find((field) => field.column === rule.column)?.kind ?? baseFilterKind(rule.column);
  const labels = baseFilterOpLabels(t);
  const operators = baseFilterOperators(kind) ?? Object.keys(labels) as FilterOp[];
  if (!operators.includes(rule.op)) operators.unshift(rule.op);
  return (
    <div className="m-filterrule">
      <div className="m-filterrule-head">
        <Select
          ariaLabel={t("database.filterColumn")}
          value={rule.column}
          minWidth={0}
          options={[
            ...fields.map((field) => ({ value: field.column, label: field.label })),
            ...(!fields.some((field) => field.column === rule.column) ? [{ value: rule.column, label: columnLabel(rule.column) }] : []),
          ]}
          onChange={(column) => onChange({ column, op: "notEmpty", value: "" })}
        />
        <IconButton label={t("database.deleteView")} onClick={onRemove}>
          <Trash2 size={ICON.head} />
        </IconButton>
      </div>
      <div className="m-turninto">
        {operators.map((op) => (
          <Chip
            selected={rule.op === op}
            key={op}
            onClick={() => onChange({ ...rule, op, value: needsValue ? rule.value : "" })}
          >
            {labels[op]}
          </Chip>
        ))}
      </div>
      {needsValue && kind !== "property" && <MetadataFilterValue column={rule.column} rows={rows} value={rule.value} onChange={(value) => onChange({ ...rule, value })} />}
      {needsValue && kind === "property" && (
        <TextInput
          key={`${rule.column}:${rule.value}`}
          aria-label={t("database.filterValue")}
          defaultValue={rule.value}
          onBlur={(e) => {
            if (e.target.value !== rule.value) onChange({ ...rule, value: e.target.value });
          }}
          placeholder={t("database.selectValue")}
        />
      )}
    </div>
  );
}

/**
 * Filter entry the mobile editor cannot parse: shown verbatim, removable —
 * and, when the query cannot apply it either, saying so visibly (it stays in
 * the file but filters nothing).
 */
function RawFilterRow({ raw, notApplied, onRemove }: { raw: string; notApplied: string | null; onRemove: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="m-row m-row--split">
      <div className="m-row-main m-row--static m-rawfilter-cell">
        <div className="m-rawfilter">{raw}</div>
        {notApplied && (
          <div className="m-rawfilter-note" data-testid="filter-not-applied">
            <AlertTriangle size={ICON.meta} aria-hidden="true" />
            <span>{notApplied}</span>
          </div>
        )}
      </div>
      <IconButton label={t("common.delete")} onClick={onRemove}>
        <X size={ICON.head} />
      </IconButton>
    </div>
  );
}

/** Serializable check reused by the parent for validation. */
export function isSimpleRule(clause: string): boolean {
  return parsePropertyFilter(clause) !== null;
}
