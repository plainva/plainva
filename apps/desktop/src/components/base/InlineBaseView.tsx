import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowDown, ArrowUp, Check, Code2, Database, Maximize2, Plus, SlidersHorizontal, Trash2, X } from "lucide-react";
import * as yaml from "yaml";
import { resolveInlineBaseFilters, updateFrontmatterString } from "@plainva/core";
import {
  BASE_COL_WIDTH_DEFAULT,
  chipClass,
  clampBaseColWidth,
  combineFilters,
  FloatingWindow,
  ICON,
  noteDisplayName,
  parseBaseConfig,
  parseWikiLinkValue,
  PropertyTypeIcon,
  serializeBaseConfig,
  setViewWidth,
  toPropId,
  type BaseConfig,
} from "@plainva/ui";
import { useVault } from "../../contexts/VaultContext";
import { CustomDatePicker } from "../DatePicker";

type InlineColType = "auto" | "text" | "select" | "tags" | "date" | "datetime" | "number" | "checkbox";

function readPropertyTypes(raw: unknown, cfg?: BaseConfig | null): Record<string, InlineColType> {
  const out: Record<string, InlineColType> = {};
  const recordType = (k: string, rawType: unknown) => {
    const t = typeof rawType === "string" ? rawType.toLowerCase() : "";
    if (t === "text" || t === "select" || t === "tags" || t === "date" || t === "datetime" || t === "number" || t === "checkbox") {
      const bare = k.replace(/^note\./, "");
      out[k] = t;
      out[bare] = t;
      out[`note.${bare}`] = t;
    }
  };
  if (cfg?.columns && !Array.isArray(cfg.columns)) {
    for (const [k, v] of Object.entries(cfg.columns)) {
      if (v && typeof v === "object") {
        recordType(k, (v as { input?: string; type?: string }).input ?? (v as { type?: string }).type);
      }
    }
  }
  if (raw && typeof raw === "object") {
    const props = (raw as { properties?: Record<string, { type?: string; input?: string }> }).properties;
    if (props && typeof props === "object") {
      for (const [k, v] of Object.entries(props)) {
        if (v && typeof v === "object") recordType(k, v.type ?? v.input);
      }
    }
  }
  return out;
}

export interface InlineBaseViewProps {
  /** Raw YAML text inside the ```base fenced block. */
  source: string;
  /** Vault-relative path of the host note containing the block (for `this.*` filters). */
  hostPath?: string;
  /** Opens a clicked note link. */
  onOpenPath?: (path: string, newTab: boolean) => void;
  /** Switches to editing the raw YAML fence (live editor). */
  onEditQuery?: (line: number | null) => void;
  /** Applies an atomic edit to the editor's markdown text (live editor). */
  changeNote?: (change: (text: string) => string | null) => boolean;
  /** True when already rendered inside the floating window (hides the expand button). */
  inWindow?: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?$/;

function isDateColumnName(col: string): boolean {
  return /(date|datum|due|fällig|faellig|deadline|termin|start|end|created|updated)/i.test(col);
}

/** Parse YAML frontmatter from a markdown note's text. */
function extractFrontmatter(markdown: string): Record<string, unknown> {
  const m = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!m) return {};
  try {
    const parsed = yaml.parse(m[1]);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** Extract `displayName` entries from raw Obsidian `properties:` mapping. */
function readDisplayNames(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const props = (raw as { properties?: unknown }).properties;
  if (!props || typeof props !== "object" || Array.isArray(props)) return out;
  for (const [id, spec] of Object.entries(props as Record<string, unknown>)) {
    if (spec && typeof spec === "object" && typeof (spec as { displayName?: unknown }).displayName === "string") {
      const bare = id.replace(/^note\./, "");
      out[id] = (spec as { displayName: string }).displayName;
      out[bare] = (spec as { displayName: string }).displayName;
    }
  }
  return out;
}

/** Determine the columns to display for a view. */
function columnsForView(
  view: { order?: unknown[] } | undefined,
  raw: unknown,
  rows: Array<Record<string, unknown>>,
): string[] {
  if (Array.isArray(view?.order) && view.order.length > 0) {
    return view.order.map((c) => String(c).replace(/^note\./, "")).filter(Boolean);
  }
  const props = (raw as { properties?: unknown } | null)?.properties;
  if (props && typeof props === "object" && !Array.isArray(props)) {
    const keys = Object.keys(props as Record<string, unknown>).map((k) => k.replace(/^note\./, "")).filter(Boolean);
    if (keys.length > 0) return keys;
  }
  const sample = rows[0];
  if (!sample) return ["file.name"];
  const extra = Object.keys(sample).filter((k) => !k.startsWith("file.") && k !== "path" && k !== "id" && k !== "title");
  return ["file.name", ...extra.slice(0, 6)];
}

function cellRawValue(row: Record<string, unknown>, col: string): unknown {
  if (col === "file.name") return row["file.name"] ?? row.title ?? noteDisplayName(String(row["file.path"] ?? row.path ?? ""));
  if (col in row) return row[col];
  if (`note.${col}` in row) return row[`note.${col}`];
  return undefined;
}

/** Replace the exact matching ```base block body inside a markdown note. */
function replaceInlineBaseBlock(markdown: string, oldSource: string, newSource: string): string | null {
  const norm = (s: string) => s.replace(/\r\n/g, "\n").replace(/\n$/, "");
  const target = norm(oldSource);
  // Plain fenced ```base block
  const re = /(```base[^\n]*\r?\n)([\s\S]*?)(\r?\n```)/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(markdown)) !== null) {
    if (norm(match[2]) === target) {
      const eol = match[1].includes("\r\n") ? "\r\n" : "\n";
      const nextBody = norm(newSource).replace(/\n/g, eol);
      return markdown.slice(0, match.index) + match[1] + nextBody + match[3] + markdown.slice(match.index + match[0].length);
    }
  }
  // Blockquote-prefixed (> ```base) block
  const bqRe = /(^[ \t]*(?:>[ \t]?)+```base[^\n]*\r?\n)([\s\S]*?)(\r?\n[ \t]*(?:>[ \t]?)+```)/gm;
  while ((match = bqRe.exec(markdown)) !== null) {
    const prefixMatch = /^([ \t]*>[ \t]*)/.exec(match[1]);
    const prefix = prefixMatch ? prefixMatch[1] : "> ";
    const stripped = match[2]
      .split(/\r?\n/)
      .map((l) => (l.startsWith(prefix) ? l.slice(prefix.length) : l.replace(/^[ \t]*>[ \t]?/, "")))
      .join("\n");
    if (norm(stripped) === target) {
      const eol = match[1].includes("\r\n") ? "\r\n" : "\n";
      const nextBody = norm(newSource)
        .split("\n")
        .map((l) => `${prefix}${l}`)
        .join(eol);
      return markdown.slice(0, match.index) + match[1] + nextBody + match[3] + markdown.slice(match.index + match[0].length);
    }
  }
  return null;
}

interface SortDraft {
  property: string;
  direction: "ASC" | "DESC";
}

export const InlineBaseView: React.FC<InlineBaseViewProps> = ({
  source,
  hostPath,
  onOpenPath,
  onEditQuery,
  changeNote,
  inWindow = false,
}) => {
  const { t } = useTranslation();
  const { vaultAdapter, queryService, fileTreeVersion, triggerFileTreeUpdate } = useVault();
  const [viewIndex, setViewIndex] = useState(0);
  const [showSource, setShowSource] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showWindow, setShowWindow] = useState(false);
  const [editingCell, setEditingCell] = useState<{ path: string; col: string; kind: "date" | "datetime" | "number" | "text"; draft: string } | null>(null);
  const [activeSource, setActiveSource] = useState(source);
  const [rows, setRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    setActiveSource(source);
  }, [source]);

  const parsed = useMemo(() => {
    try {
      const cfg = parseBaseConfig(activeSource);
      const rawObs = (cfg as { _obsidian?: unknown })._obsidian;
      return { cfg, raw: rawObs ?? cfg, error: null as string | null };
    } catch (e) {
      return { cfg: null, raw: null, error: e instanceof Error ? e.message : String(e) };
    }
  }, [activeSource]);

  const views = useMemo(
    () => (Array.isArray(parsed.cfg?.views) ? parsed.cfg.views : []),
    [parsed.cfg],
  );
  const safeViewIndex = views.length > 0 ? Math.min(viewIndex, views.length - 1) : 0;
  const activeView = views[safeViewIndex] as {
    name?: string;
    type?: string;
    filters?: unknown;
    order?: unknown[];
    widths?: Record<string, number>;
    sort?: Array<{ property?: string; field?: string; direction?: string }>;
  } | undefined;
  const displayNames = useMemo(() => readDisplayNames(parsed.raw), [parsed.raw]);
  const propTypes = useMemo(() => readPropertyTypes(parsed.raw, parsed.cfg), [parsed.raw, parsed.cfg]);
  const colWidths = useMemo<Record<string, number>>(
    () => (activeView?.widths && typeof activeView.widths === "object" ? activeView.widths : {}),
    [activeView],
  );
  const thEls = React.useRef<Record<string, HTMLElement | null>>({});
  const colEls = React.useRef<Record<string, HTMLTableColElement | null>>({});
  const tableEl = React.useRef<HTMLTableElement | null>(null);
  const colResizeRef = React.useRef<{ col: string; startX: number; startW: number; startTotal: number } | null>(null);

  // Config panel draft state
  const [draftName, setDraftName] = useState("");
  const [draftColumns, setDraftColumns] = useState<Array<{ key: string; visible: boolean; displayName: string; type: InlineColType }>>([]);
  const [draftFilters, setDraftFilters] = useState<string[]>([]);
  const [draftFilterInput, setDraftFilterInput] = useState("");
  const [draftSorts, setDraftSorts] = useState<SortDraft[]>([]);
  const [draftNewCol, setDraftNewCol] = useState("");

  // Populate draft whenever config panel opens or active view changes
  useEffect(() => {
    if (!showConfig || !parsed.cfg) return;
    setSaveError(null);
    setDraftName(activeView?.name ?? "");

    const currentCols = columnsForView(activeView, parsed.raw, rows);
    const seen = new Set(currentCols);
    const knownExtras = new Set<string>(["file.name"]);
    for (const r of rows.slice(0, 20)) {
      for (const k of Object.keys(r)) {
        if (!k.startsWith("file.") && k !== "path" && k !== "id" && k !== "title") knownExtras.add(k);
      }
    }
    const entries: Array<{ key: string; visible: boolean; displayName: string; type: InlineColType }> = currentCols.map((key) => ({
      key,
      visible: true,
      displayName: displayNames[key] ?? displayNames[`note.${key}`] ?? "",
      type: propTypes[key] ?? propTypes[`note.${key}`] ?? "auto",
    }));
    for (const key of knownExtras) {
      if (!seen.has(key)) {
        entries.push({
          key,
          visible: false,
          displayName: displayNames[key] ?? displayNames[`note.${key}`] ?? "",
          type: propTypes[key] ?? propTypes[`note.${key}`] ?? "auto",
        });
      }
    }
    setDraftColumns(entries);

    const rawAnd = Array.isArray((parsed.cfg.filters as { and?: unknown[] } | undefined)?.and)
      ? ((parsed.cfg.filters as { and: unknown[] }).and).filter((x): x is string => typeof x === "string")
      : [];
    setDraftFilters(rawAnd);

    const rawSort = Array.isArray(activeView?.sort) ? activeView.sort : [];
    setDraftSorts(
      rawSort
        .map((s) => ({
          property: String(s.property ?? s.field ?? "").replace(/^note\./, ""),
          direction: String(s.direction ?? "ASC").toUpperCase() === "DESC" ? "DESC" as const : "ASC" as const,
        }))
        .filter((s) => s.property),
    );
  }, [showConfig, safeViewIndex]);

  useEffect(() => {
    let cancelled = false;
    if (!parsed.cfg || !queryService) {
      setRows([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setQueryError(null);
    void (async () => {
      try {
        let hostRow: Record<string, unknown> | null = null;
        if (hostPath && vaultAdapter) {
          try {
            const text = await vaultAdapter.readTextFile(hostPath);
            hostRow = {
              ...extractFrontmatter(text),
              "file.path": hostPath,
              "file.name": noteDisplayName(hostPath),
            };
          } catch {
            hostRow = null;
          }
        }
        const combined = combineFilters(parsed.cfg.filters, activeView?.filters);
        const resolvedFilters = resolveInlineBaseFilters(combined, hostRow);
        const queryConfig = {
          ...parsed.cfg,
          filters: resolvedFilters,
          views: activeView ? [activeView] : [],
        };
        const result = await queryService.queryDatabaseFiles(queryConfig);
        if (!cancelled) {
          setRows(result as Array<Record<string, unknown>>);
          setLoading(false);
        }
      } catch (e) {
        if (!cancelled) {
          setQueryError(e instanceof Error ? e.message : String(e));
          setRows([]);
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [parsed.cfg, activeView, hostPath, vaultAdapter, queryService, fileTreeVersion]);

  const columns = useMemo(
    () => columnsForView(activeView, parsed.raw, rows),
    [activeView, parsed.raw, rows],
  );

  const hasExplicitWidths = columns.some((c) => typeof colWidths[c] === "number" && Number.isFinite(colWidths[c]));
  const totalWidth = hasExplicitWidths
    ? columns.reduce((sum, c) => sum + (typeof colWidths[c] === "number" ? clampBaseColWidth(colWidths[c]) : BASE_COL_WIDTH_DEFAULT), 0)
    : undefined;

  const persistInlineConfig = async (nextCfg: BaseConfig) => {
    const nextYaml = serializeBaseConfig(nextCfg).replace(/\n$/, "");
    if (changeNote) {
      const changed = changeNote((md) => replaceInlineBaseBlock(md, activeSource, nextYaml));
      if (!changed) {
        setSaveError(t("database.inlineBaseSaveNotFound", { defaultValue: "Inline-Base-Block konnte im Dokument nicht gefunden werden." }));
        return false;
      }
    } else if (hostPath && vaultAdapter) {
      const md = await vaultAdapter.readTextFile(hostPath);
      const updated = replaceInlineBaseBlock(md, activeSource, nextYaml);
      if (updated === null) {
        setSaveError(t("database.inlineBaseSaveNotFound", { defaultValue: "Inline-Base-Block konnte in der Datei nicht gefunden werden." }));
        return false;
      }
      await vaultAdapter.writeTextFile(hostPath, updated);
    }
    setActiveSource(nextYaml);
    return true;
  };

  const beginColResize = (e: React.PointerEvent, col: string) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const startW = Math.round(
      thEls.current[col]?.getBoundingClientRect().width || colWidths[col] || BASE_COL_WIDTH_DEFAULT,
    );
    let startTotal = 0;
    for (const c of columns) {
      const w = Math.round(
        thEls.current[c]?.getBoundingClientRect().width || colWidths[c] || BASE_COL_WIDTH_DEFAULT,
      );
      const cEl = colEls.current[c];
      if (cEl) cEl.style.width = `${w}px`;
      startTotal += w;
    }
    if (tableEl.current) {
      tableEl.current.style.tableLayout = "fixed";
      tableEl.current.style.width = `${startTotal}px`;
      tableEl.current.style.minWidth = "100%";
    }
    colResizeRef.current = { col, startX: e.clientX, startW, startTotal };
  };

  const moveColResize = (e: React.PointerEvent) => {
    const st = colResizeRef.current;
    if (!st) return;
    e.preventDefault();
    e.stopPropagation();
    const nextW = clampBaseColWidth(st.startW + (e.clientX - st.startX));
    const cEl = colEls.current[st.col];
    if (cEl) cEl.style.width = `${nextW}px`;
    if (tableEl.current) tableEl.current.style.width = `${st.startTotal + (nextW - st.startW)}px`;
  };

  const endColResize = (e: React.PointerEvent) => {
    const st = colResizeRef.current;
    if (!st) return;
    e.preventDefault();
    e.stopPropagation();
    colResizeRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
    if (!parsed.cfg) return;
    const finalW = clampBaseColWidth(st.startW + (e.clientX - st.startX));
    const nextCfg = setViewWidth(parsed.cfg, safeViewIndex, st.col, finalW, {
      fallback: { type: activeView?.type ?? "table" },
    }).config;
    void persistInlineConfig(nextCfg);
  };

  const cancelColResize = (e: React.PointerEvent) => {
    const st = colResizeRef.current;
    if (!st) return;
    colResizeRef.current = null;
    try { (e.currentTarget as Element).releasePointerCapture?.(e.pointerId); } catch { /* not captured */ }
    const cEl = colEls.current[st.col];
    if (cEl) cEl.style.width = `${st.startW}px`;
    if (tableEl.current) tableEl.current.style.width = `${st.startTotal}px`;
  };

  const resetColWidth = (col: string) => {
    if (!parsed.cfg) return;
    const nextCfg = setViewWidth(parsed.cfg, safeViewIndex, col, null, {
      fallback: { type: activeView?.type ?? "table" },
    }).config;
    void persistInlineConfig(nextCfg);
  };

  const openNote = (path: string, newTab: boolean) => {
    if (onOpenPath) onOpenPath(path, newTab);
  };

  const applyConfig = async () => {
    if (!parsed.cfg) return;
    setSaveError(null);
    const nextCfg: BaseConfig = JSON.parse(JSON.stringify(parsed.cfg));
    const nextObs: Record<string, unknown> =
      nextCfg._obsidian && typeof nextCfg._obsidian === "object" && !Array.isArray(nextCfg._obsidian)
        ? { ...(nextCfg._obsidian as Record<string, unknown>) }
        : {};

    // Update properties displayName map
    const obsProps: Record<string, Record<string, unknown>> =
      nextObs.properties && typeof nextObs.properties === "object" && !Array.isArray(nextObs.properties)
        ? { ...(nextObs.properties as Record<string, Record<string, unknown>>) }
        : {};
    const orderedVisible = draftColumns.filter((c) => c.visible).map((c) => toPropId(c.key));
    for (const col of draftColumns) {
      const id = toPropId(col.key);
      const prev = obsProps[id] && typeof obsProps[id] === "object" ? { ...obsProps[id] } : {};
      const trimmed = col.displayName.trim();
      if (trimmed) prev.displayName = trimmed;
      else delete prev.displayName;
      if (col.type && col.type !== "auto") prev.type = col.type;
      else delete prev.type;
      if (Object.keys(prev).length > 0) obsProps[id] = prev;
      else if (col.visible) obsProps[id] = {};
    }
    nextObs.properties = obsProps;
    nextCfg._obsidian = nextObs as BaseConfig["_obsidian"];

    // Update top-level string `and` filters while preserving any non-string group objects
    const existingAnd = Array.isArray(nextCfg.filters?.and) ? nextCfg.filters.and : [];
    const nonStrings = existingAnd.filter((x) => typeof x !== "string");
    nextCfg.filters = {
      ...(nextCfg.filters ?? {}),
      and: [...draftFilters.map((f) => f.trim()).filter(Boolean), ...nonStrings],
    };

    // Update active view
    const nextViews = Array.isArray(nextCfg.views) && nextCfg.views.length > 0
      ? [...nextCfg.views]
      : [{ type: "table", name: draftName.trim() || "Tabelle" }];
    const curView = { ...(nextViews[safeViewIndex] ?? { type: "table" }) };
    if (draftName.trim()) curView.name = draftName.trim();
    curView.order = orderedVisible.length > 0 ? orderedVisible : ["file.name"];
    curView.sort = draftSorts
      .filter((s) => s.property.trim())
      .map((s) => ({ property: toPropId(s.property.trim()), direction: s.direction }));
    nextViews[safeViewIndex] = curView;
    nextCfg.views = nextViews;

    // Write back into the markdown note
    try {
      const ok = await persistInlineConfig(nextCfg);
      if (ok) setShowConfig(false);
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  const moveColumn = (idx: number, dir: -1 | 1) => {
    setDraftColumns((prev) => {
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const saveCellValue = async (rowPath: string, col: string, nextValue: unknown) => {
    if (!vaultAdapter || !rowPath || col.startsWith("file.")) return;
    try {
      const text = await vaultAdapter.readTextFile(rowPath);
      const propKey = col.replace(/^note\./, "");
      const updated = updateFrontmatterString(text, { [propKey]: nextValue });
      await vaultAdapter.writeTextFile(rowPath, updated);
      setRows((prev) =>
        prev.map((r) => {
          const p = String(r["file.path"] ?? r.path ?? "");
          if (p !== rowPath) return r;
          return { ...r, [propKey]: nextValue, [`note.${propKey}`]: nextValue };
        }),
      );
      triggerFileTreeUpdate?.();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : String(e));
    }
  };

  const beginEditCell = (row: Record<string, unknown>, col: string) => {
    if (col.startsWith("file.")) return;
    const rowPath = String(row["file.path"] ?? row.path ?? "");
    if (!rowPath) return;
    const val = cellRawValue(row, col);
    const colType = propTypes[col] ?? propTypes[`note.${col}`] ?? "auto";
    if (colType === "checkbox" || typeof val === "boolean") {
      void saveCellValue(rowPath, col, !val);
      return;
    }
    const str = val === undefined || val === null ? "" : Array.isArray(val) ? val.map(String).join(", ") : String(val);
    let kind: "date" | "datetime" | "number" | "text" = "text";
    if (colType === "datetime" || ISO_DATETIME_RE.test(str.trim())) kind = "datetime";
    else if (colType === "date" || ISO_DATE_RE.test(str.trim()) || (str === "" && isDateColumnName(col))) kind = "date";
    else if (colType === "number" || typeof val === "number") kind = "number";
    const draft = kind === "datetime" ? str.trim().replace(" ", "T").slice(0, 16) : str;
    setEditingCell({ path: rowPath, col, kind, draft });
  };

  const commitEditCell = (overrideDraft?: string) => {
    if (!editingCell) return;
    const { path, col, kind } = editingCell;
    const raw = (overrideDraft ?? editingCell.draft).trim();
    setEditingCell(null);
    let nextVal: unknown = raw === "" ? null : raw;
    if (kind === "number" && raw !== "") {
      const n = Number(raw);
      nextVal = Number.isFinite(n) ? n : raw;
    }
    void saveCellValue(path, col, nextVal);
  };

  const renderCell = (row: Record<string, unknown>, col: string) => {
    const val = cellRawValue(row, col);
    const rowPath = String(row["file.path"] ?? row.path ?? "");
    if (col === "file.name") {
      const title = String(val ?? noteDisplayName(rowPath));
      return (
        <button
          type="button"
          className="pv-inline-base-link"
          onClick={(e) => {
            e.stopPropagation();
            if (rowPath) openNote(rowPath, e.metaKey || e.ctrlKey);
          }}
        >
          {title}
        </button>
      );
    }
    const editable = Boolean(vaultAdapter && rowPath && !col.startsWith("file."));
    if (editingCell && editingCell.path === rowPath && editingCell.col === col) {
      // Use Plainva's fixed-position CustomDatePicker instead of native <input type="date">:
      // on macOS WKWebView clicking the native popup fires blur and unmounts the editor.
      if (editingCell.kind === "date" || editingCell.kind === "datetime") {
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <CustomDatePicker
              value={editingCell.draft}
              includeTime={editingCell.kind === "datetime"}
              autoOpen
              onChange={(v) => {
                setEditingCell(null);
                void saveCellValue(rowPath, col, v || null);
              }}
              onClose={() => setEditingCell(null)}
            />
          </div>
        );
      }
      return (
        <input
          type={editingCell.kind}
          className="pv-inline-base-input pv-inline-base-celledit"
          autoFocus
          value={editingCell.draft}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const v = e.target.value;
            setEditingCell((cur) => (cur ? { ...cur, draft: v } : null));
          }}
          onBlur={() => commitEditCell()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitEditCell();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setEditingCell(null);
            }
          }}
        />
      );
    }
    const colType = propTypes[col] ?? propTypes[`note.${col}`] ?? "auto";
    if ((colType === "checkbox" || typeof val === "boolean") && editable) {
      return (
        <input
          type="checkbox"
          checked={Boolean(val)}
          onClick={(e) => e.stopPropagation()}
          onChange={() => void saveCellValue(rowPath, col, !val)}
          aria-label={col}
        />
      );
    }
    if (val === undefined || val === null || val === "") {
      return editable ? (
        <button
          type="button"
          className="pv-inline-base-empty pv-inline-base-cellbtn"
          onClick={(e) => { e.stopPropagation(); beginEditCell(row, col); }}
          title={t("common.edit", { defaultValue: "Bearbeiten" })}
        >
          —
        </button>
      ) : (
        <span className="pv-inline-base-empty">—</span>
      );
    }
    const showAsChips = colType === "select" || colType === "tags";
    const items = Array.isArray(val) ? val : [val];
    return (
      <span
        className={editable ? "pv-inline-base-cellvals is-editable" : "pv-inline-base-cellvals"}
        onClick={editable ? (e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          e.stopPropagation();
          beginEditCell(row, col);
        } : undefined}
      >
        {items.map((item, i) => {
          const str = String(item ?? "");
          const wiki = parseWikiLinkValue(str);
          if (wiki) {
            return (
              <button
                key={`${i}-${str}`}
                type="button"
                className={`${chipClass(wiki.display)} pv-inline-base-chip`}
                onClick={async (e) => {
                  e.stopPropagation();
                  const resolved = queryService
                    ? await queryService.resolveNotePath(wiki.target, hostPath)
                    : null;
                  openNote(resolved ?? wiki.target, e.metaKey || e.ctrlKey);
                }}
              >
                {wiki.display}
              </button>
            );
          }
          if (showAsChips || items.length > 1) {
            return <span key={`${i}-${str}`} className={`${chipClass(str)} pv-inline-base-chip`}>{str}</span>;
          }
          return <span key={`${i}-${str}`}>{str}</span>;
        })}
      </span>
    );
  };

  if (parsed.error) {
    return (
      <div className="pv-inline-base pv-inline-base--error" data-testid="inline-base-error">
        <div className="pv-inline-base-head">
          <Database size={ICON.meta} aria-hidden />
          <span>{t("database.inlineBaseError", { defaultValue: "Inline-Base konnte nicht gelesen werden" })}</span>
          {onEditQuery && (
            <button type="button" className="pv-inline-base-action" onClick={() => onEditQuery(null)}>
              <Code2 size={ICON.meta} aria-hidden />
            </button>
          )}
        </div>
        <pre className="pv-inline-base-pre">{parsed.error}</pre>
      </div>
    );
  }

  return (
    <div className="pv-inline-base" data-testid="inline-base-view">
      <div className="pv-inline-base-head">
        <Database size={ICON.meta} aria-hidden />
        <div className="pv-inline-base-tabs">
          {views.length > 0 ? views.map((v, i) => (
            <button
              key={`${v.name ?? "view"}-${i}`}
              type="button"
              className={i === safeViewIndex ? "pv-inline-base-tab is-active" : "pv-inline-base-tab"}
              onClick={() => setViewIndex(i)}
            >
              {v.name || t("database.viewTable", { defaultValue: "Tabelle" })}
            </button>
          )) : (
            <span className="pv-inline-base-tab is-active">{t("database.viewTable", { defaultValue: "Tabelle" })}</span>
          )}
        </div>
        <span className="pv-inline-base-count">{loading ? "…" : rows.length}</span>
        <button
          type="button"
          className={showConfig ? "pv-inline-base-action pv-inline-base-cfgbtn is-active" : "pv-inline-base-action pv-inline-base-cfgbtn"}
          aria-expanded={showConfig}
          aria-label={t("database.configure", "Konfigurieren")}
          data-testid="inline-base-configure"
          onClick={() => { setShowConfig((v) => !v); setShowSource(false); }}
        >
          <SlidersHorizontal size={ICON.meta} aria-hidden />
          <span>{t("database.configure", "Konfigurieren")}</span>
        </button>
        {!inWindow && (
          <button
            type="button"
            className="pv-inline-base-action"
            data-testid="inline-base-open-window"
            title={t("database.openInWindow", { defaultValue: "In Fenster öffnen" })}
            aria-label={t("database.openInWindow", { defaultValue: "In Fenster öffnen" })}
            onClick={() => setShowWindow(true)}
          >
            <Maximize2 size={ICON.meta} aria-hidden />
          </button>
        )}
        <button
          type="button"
          className="pv-inline-base-action"
          title={onEditQuery ? t("database.editYaml", { defaultValue: "YAML bearbeiten" }) : t("database.toggleYaml", { defaultValue: "YAML anzeigen" })}
          onClick={() => (onEditQuery ? onEditQuery(null) : setShowSource((v) => !v))}
        >
          <Code2 size={ICON.meta} aria-hidden />
        </button>
      </div>

      {showConfig && (
        <div className="pv-inline-base-config" data-testid="inline-base-config">
          <div className="pv-inline-base-cfg-row">
            <label className="pv-inline-base-cfg-label">{t("database.viewName", { defaultValue: "Ansicht" })}</label>
            <input
              type="text"
              className="pv-inline-base-input"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
            />
          </div>

          <div className="pv-inline-base-cfg-section">
            <div className="pv-inline-base-cfg-label">{t("database.columns", { defaultValue: "Spalten" })}</div>
            <div className="pv-inline-base-cfg-list">
              {draftColumns.map((col, idx) => (
                <div key={col.key} className="pv-inline-base-cfg-col">
                  <input
                    type="checkbox"
                    checked={col.visible}
                    onChange={() => setDraftColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, visible: !c.visible } : c)))}
                  />
                  <code className="pv-inline-base-colkey">{col.key}</code>
                  <input
                    type="text"
                    className="pv-inline-base-input"
                    placeholder={t("database.displayName", { defaultValue: "Anzeigename" })}
                    value={col.displayName}
                    onChange={(e) => setDraftColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, displayName: e.target.value } : c)))}
                  />
                  <select
                    className="pv-inline-base-input"
                    aria-label={t("database.columnType", { defaultValue: "Darstellung" })}
                    value={col.type}
                    onChange={(e) => setDraftColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, type: e.target.value as InlineColType } : c)))}
                    style={{ maxWidth: 118 }}
                  >
                    <option value="auto">Auto</option>
                    <option value="text">Text</option>
                    <option value="select">Chip / Auswahl</option>
                    <option value="tags">Tags</option>
                    <option value="date">Datum</option>
                    <option value="datetime">Datum &amp; Zeit</option>
                    <option value="number">Zahl</option>
                    <option value="checkbox">Checkbox</option>
                  </select>
                  <button type="button" className="pv-inline-base-action" onClick={() => moveColumn(idx, -1)} disabled={idx === 0} aria-label="Up">
                    <ArrowUp size={ICON.meta} aria-hidden />
                  </button>
                  <button type="button" className="pv-inline-base-action" onClick={() => moveColumn(idx, 1)} disabled={idx === draftColumns.length - 1} aria-label="Down">
                    <ArrowDown size={ICON.meta} aria-hidden />
                  </button>
                </div>
              ))}
              <div className="pv-inline-base-cfg-add">
                <input
                  type="text"
                  className="pv-inline-base-input"
                  placeholder={t("database.addColumnPlaceholder", { defaultValue: "Property hinzufügen (z. B. Status)" })}
                  value={draftNewCol}
                  onChange={(e) => setDraftNewCol(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && draftNewCol.trim()) {
                      const key = draftNewCol.trim().replace(/^note\./, "");
                      setDraftColumns((prev) => (prev.some((c) => c.key === key) ? prev : [...prev, { key, visible: true, displayName: "", type: "auto" }]));
                      setDraftNewCol("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="pv-inline-base-action"
                  onClick={() => {
                    const key = draftNewCol.trim().replace(/^note\./, "");
                    if (!key) return;
                    setDraftColumns((prev) => (prev.some((c) => c.key === key) ? prev : [...prev, { key, visible: true, displayName: "", type: "auto" }]));
                    setDraftNewCol("");
                  }}
                >
                  <Plus size={ICON.meta} aria-hidden />
                </button>
              </div>
            </div>
          </div>

          <div className="pv-inline-base-cfg-section">
            <div className="pv-inline-base-cfg-label">{t("database.filters", { defaultValue: "Filter (AND)" })}</div>
            <div className="pv-inline-base-cfg-list">
              {draftFilters.map((f, idx) => (
                <div key={`${idx}`} className="pv-inline-base-cfg-filter">
                  <input
                    type="text"
                    className="pv-inline-base-input"
                    value={f}
                    onChange={(e) => setDraftFilters((prev) => prev.map((x, i) => (i === idx ? e.target.value : x)))}
                  />
                  <button
                    type="button"
                    className="pv-inline-base-action"
                    onClick={() => setDraftFilters((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove filter"
                  >
                    <Trash2 size={ICON.meta} aria-hidden />
                  </button>
                </div>
              ))}
              <div className="pv-inline-base-cfg-add">
                <input
                  type="text"
                  className="pv-inline-base-input"
                  placeholder='file.inFolder("...")'
                  value={draftFilterInput}
                  onChange={(e) => setDraftFilterInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && draftFilterInput.trim()) {
                      setDraftFilters((prev) => [...prev, draftFilterInput.trim()]);
                      setDraftFilterInput("");
                    }
                  }}
                />
                <button
                  type="button"
                  className="pv-inline-base-action"
                  onClick={() => {
                    if (!draftFilterInput.trim()) return;
                    setDraftFilters((prev) => [...prev, draftFilterInput.trim()]);
                    setDraftFilterInput("");
                  }}
                >
                  <Plus size={ICON.meta} aria-hidden />
                </button>
              </div>
            </div>
          </div>

          <div className="pv-inline-base-cfg-section">
            <div className="pv-inline-base-cfg-label">{t("database.sort", { defaultValue: "Sortierung" })}</div>
            <div className="pv-inline-base-cfg-list">
              {draftSorts.map((s, idx) => (
                <div key={idx} className="pv-inline-base-cfg-filter">
                  <input
                    type="text"
                    className="pv-inline-base-input"
                    placeholder="file.name"
                    value={s.property}
                    onChange={(e) => setDraftSorts((prev) => prev.map((x, i) => (i === idx ? { ...x, property: e.target.value } : x)))}
                  />
                  <button
                    type="button"
                    className="pv-inline-base-btn"
                    onClick={() => setDraftSorts((prev) => prev.map((x, i) => (i === idx ? { ...x, direction: x.direction === "ASC" ? "DESC" : "ASC" } : x)))}
                  >
                    {s.direction}
                  </button>
                  <button
                    type="button"
                    className="pv-inline-base-action"
                    onClick={() => setDraftSorts((prev) => prev.filter((_, i) => i !== idx))}
                    aria-label="Remove sort"
                  >
                    <Trash2 size={ICON.meta} aria-hidden />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="pv-inline-base-btn"
                onClick={() => setDraftSorts((prev) => [...prev, { property: "file.name", direction: "ASC" }])}
              >
                <Plus size={ICON.meta} aria-hidden />
                <span>{t("database.addSort", { defaultValue: "Sortierung hinzufügen" })}</span>
              </button>
            </div>
          </div>

          {saveError && <div className="pv-inline-base-status" role="alert">{saveError}</div>}

          <div className="pv-inline-base-cfg-footer">
            <button type="button" className="pv-inline-base-btn" onClick={() => setShowConfig(false)}>
              <X size={ICON.meta} aria-hidden />
              <span>{t("common.cancel", { defaultValue: "Abbrechen" })}</span>
            </button>
            <button type="button" className="pv-inline-base-btn is-primary" onClick={() => { void applyConfig(); }}>
              <Check size={ICON.meta} aria-hidden />
              <span>{t("common.save", { defaultValue: "Speichern" })}</span>
            </button>
          </div>
        </div>
      )}

      {showSource ? (
        <pre className="pv-inline-base-pre">{activeSource}</pre>
      ) : queryError ? (
        <div className="pv-inline-base-status" role="status">{queryError}</div>
      ) : loading ? (
        <div className="pv-inline-base-status">{t("editor.loading")}</div>
      ) : rows.length === 0 ? (
        <div className="pv-inline-base-status">{t("database.noResults", { defaultValue: "Keine Einträge gefunden" })}</div>
      ) : (
        <div className="pv-inline-base-tablewrap">
          <table
            ref={tableEl}
            className={hasExplicitWidths ? "pv-inline-base-table is-fixed" : "pv-inline-base-table"}
            style={totalWidth ? { width: `${totalWidth}px` } : undefined}
          >
            <colgroup>
              {columns.map((col) => (
                <col
                  key={col}
                  ref={(el) => { colEls.current[col] = el; }}
                  style={typeof colWidths[col] === "number" ? { width: `${clampBaseColWidth(colWidths[col])}px` } : undefined}
                />
              ))}
            </colgroup>
            <thead>
              <tr>
                {columns.map((col) => (
                  <th key={col} ref={(el) => { thEls.current[col] = el; }}>
                    <span className="pv-inline-base-th-label" style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                      <PropertyTypeIcon type={propTypes[col] ?? propTypes[`note.${col}`]} col={col} size={ICON.meta} />
                      <span>{displayNames[col] ?? displayNames[`note.${col}`] ?? (col === "file.name" ? t("database.colFileName", { defaultValue: "Name" }) : col)}</span>
                    </span>
                    <span
                      className="pv-inline-base-resizer"
                      role="separator"
                      aria-orientation="vertical"
                      aria-label={t("database.resizeColumn", { defaultValue: "Spaltenbreite ändern" })}
                      onPointerDown={(e) => beginColResize(e, col)}
                      onPointerMove={moveColResize}
                      onPointerUp={endColResize}
                      onPointerCancel={cancelColResize}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => { e.stopPropagation(); resetColWidth(col); }}
                    />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => {
                const path = String(row["file.path"] ?? row.path ?? rIdx);
                return (
                  <tr key={path}>
                    {columns.map((col) => {
                      const canEdit = Boolean(vaultAdapter && path && !col.startsWith("file."));
                      const isEditing = editingCell?.path === path && editingCell?.col === col;
                      return (
                        <td
                          key={col}
                          className={canEdit && !isEditing ? "pv-inline-base-td-editable" : undefined}
                          onClick={canEdit && !isEditing ? (e) => {
                            if ((e.target as HTMLElement).closest("button, input, a")) return;
                            e.stopPropagation();
                            beginEditCell(row, col);
                          } : undefined}
                        >
                          {renderCell(row, col)}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {showWindow && (
        <FloatingWindow
          persistKey="inline-base"
          defaultWidth={920}
          defaultHeight={620}
          ariaLabel={activeView?.name || t("database.viewTable", { defaultValue: "Inline-Base" })}
          onEscape={() => setShowWindow(false)}
          head={
            <>
              <Database size={ICON.ui} aria-hidden />
              <span className="pv-peek-title">
                {activeView?.name || t("database.viewTable", { defaultValue: "Inline-Base" })}
              </span>
              <div className="pv-peek-actions">
                <button
                  type="button"
                  className="pv-peek-btn"
                  onClick={() => setShowWindow(false)}
                  aria-label={t("common.close", { defaultValue: "Schließen" })}
                >
                  <X size={ICON.ui} />
                </button>
              </div>
            </>
          }
        >
          <div className="pv-inline-base-window-body">
            <InlineBaseView
              source={activeSource}
              hostPath={hostPath}
              onOpenPath={onOpenPath}
              changeNote={changeNote}
              inWindow
            />
          </div>
        </FloatingWindow>
      )}
    </div>
  );
};
