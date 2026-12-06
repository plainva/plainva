import { readFileSync } from "node:fs";
import {
  addFilterRules,
  addGroupWithRule,
  addTopFilterRule,
  buildUIFilterModel,
  boardOrderAfterMove,
  enableSubItemsConfig,
  moveTopFilterEntries,
  serializePropertyFilter,
  type ViewsChange,
} from "@plainva/ui";

/**
 * The view changes of a `.base` as both shells made them on `main` before the
 * view edits moved into one module (R16, 2026-12-01): every handler below is
 * the handler's body copied from `BaseViewer.tsx` (desktop) or
 * `BaseConfigSheet.tsx` / `BaseScreen.tsx` (mobile) at `6d1e1c6f6`, with the
 * screen's state (`activeViewIndex`, `currentViewType`, a name the person
 * typed) handed in. What they wrote is kept in `baseViewEdits.pin.golden.json`;
 * `baseViewEdits.test.ts` holds the shared module to the same bytes.
 *
 * NEVER edit a handler here to follow a later change of a shell: these are the
 * record of what was, and the golden file is what they wrote.
 */

/** The screen's side of a change: what it shows, and what a person chose. */
export interface PinCtx {
  /** The active view (in range: the shells keep it so). */
  active: number;
  /** The view type the desktop shows (`currentViewType`). */
  viewType: string;
}

/** What a handler handed the write path: the next config and what it did to the views, or nothing written. */
export interface PinResult {
  next: any;
  change?: ViewsChange;
  /** The active view the screen moved to (where the handler moves it). */
  active?: number;
}

export type PinOp = (cfg: any, ctx: PinCtx) => PinResult | null;

const clone = (v: unknown) => JSON.parse(JSON.stringify(v));
// desktop baseViewerShared.ensureViews
const ensureViews = (cfg: any, fallbackType: string): any[] =>
  Array.isArray(cfg?.views) && cfg.views.length > 0 ? cfg.views : [{ type: fallbackType }];
const clampIdx = (views: any[], active: number) => Math.max(0, Math.min(active, views.length - 1));

/** desktop `patchActiveView` */
function desktopPatchActiveView(dbConfig: any, ctx: PinCtx, patch: Record<string, unknown>): PinResult {
  const newConfig = clone(dbConfig);
  if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
  const vi = Math.min(ctx.active, newConfig.views.length - 1);
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete newConfig.views[vi][key];
    else newConfig.views[vi][key] = value;
  }
  return { next: newConfig };
}

/** mobile `mutateConfig` + `mutateView` (BaseScreen / BaseConfigSheet) */
function mobileMutate(cfg: any, mutate: (cfg: any) => void, change?: ViewsChange, active?: number): PinResult {
  const next = clone(cfg);
  mutate(next);
  return { next, ...(change ? { change } : {}), ...(active !== undefined ? { active } : {}) };
}
function mobileMutateView(cfg: any, ctx: PinCtx, fn: (v: any) => void): PinResult {
  return mobileMutate(cfg, (c) => {
    const target = c.views[ctx.active];
    if (target) fn(target);
  });
}
/** mobile `patchActiveView` (BaseScreen, pinboard options) */
function mobilePatchActiveView(cfg: any, ctx: PinCtx, patch: Record<string, unknown>): PinResult | null {
  const next = clone(cfg);
  const v = Array.isArray(next.views) ? next.views[ctx.active] : null;
  if (!v) return null;
  for (const [k, val] of Object.entries(patch)) {
    if (val === undefined) delete v[k];
    else v[k] = val;
  }
  return { next };
}

export const PIN_OPS: Record<string, PinOp> = {
  // ── views: add, rename, duplicate, delete, move ─────────────────────────
  "desktop/addView board": (dbConfig, ctx) => {
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    views.push({ type: "board", name: "Board" });
    return { next: { ...dbConfig, views }, change: { add: views.length - 1 }, active: views.length - 1 };
  },
  "mobile/addView": (cfg, ctx) => {
    const views = Array.isArray(cfg?.views) ? cfg.views : [];
    const order: string[] = Array.isArray(views[ctx.active]?.order) ? views[ctx.active].order.map((c: string) => c.replace(/^note\./, "")) : [];
    const shown = order.filter((c) => !c.startsWith("file."));
    return mobileMutate(cfg, (c) => {
      c.views.push({ type: "table", name: "Neu: ?", order: ["file.name", ...shown.map((x) => x)] });
    }, { add: views.length }, views.length);
  },
  "desktop/renameView": (dbConfig, ctx) => {
    const views = ensureViews(dbConfig, ctx.viewType);
    const name = "  Umbenannt #1  ";
    const next = views.map((v: any, idx: number) => (idx === ctx.active ? { ...v, name: name.trim() || undefined } : v));
    return { next: { ...dbConfig, views: next } };
  },
  "desktop/renameView empty": (dbConfig, ctx) => {
    const views = ensureViews(dbConfig, ctx.viewType);
    const name = "   ";
    const next = views.map((v: any, idx: number) => (idx === ctx.active ? { ...v, name: name.trim() || undefined } : v));
    return { next: { ...dbConfig, views: next } };
  },
  "mobile/renameView": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.name = "true"; }),
  "desktop/duplicateView": (dbConfig, ctx) => {
    const i = ctx.active;
    const views = ensureViews(dbConfig, ctx.viewType);
    const copy = clone(views[i]);
    copy.name = `${views[i]?.name || "Table"} Kopie`;
    const next = [...views];
    next.splice(i + 1, 0, copy);
    return { next: { ...dbConfig, views: next }, change: { add: i + 1 }, active: i + 1 };
  },
  "mobile/duplicateView": (cfg, ctx) => {
    const views = Array.isArray(cfg?.views) ? cfg.views : [];
    const view = views[ctx.active] ?? {};
    const copy = clone(view);
    copy.name = `${String(view.name || "Tabelle")} Kopie`;
    return mobileMutate(cfg, (c) => { c.views.splice(ctx.active + 1, 0, copy); }, { add: ctx.active + 1 }, ctx.active + 1);
  },
  "desktop/deleteView": (dbConfig, ctx) => {
    const i = ctx.active;
    const views = ensureViews(dbConfig, ctx.viewType);
    if (views.length <= 1) return null;
    const next = views.filter((_: any, idx: number) => idx !== i);
    const active = Math.max(0, Math.min(ctx.active >= i ? ctx.active - 1 : ctx.active, next.length - 1));
    return { next: { ...dbConfig, views: next }, change: { remove: i }, active };
  },
  "desktop/deleteView first": (dbConfig, ctx) => {
    const i = 0;
    const views = ensureViews(dbConfig, ctx.viewType);
    if (views.length <= 1) return null;
    const next = views.filter((_: any, idx: number) => idx !== i);
    const active = Math.max(0, Math.min(ctx.active >= i ? ctx.active - 1 : ctx.active, next.length - 1));
    return { next: { ...dbConfig, views: next }, change: { remove: i }, active };
  },
  "mobile/deleteView": (cfg, ctx) => {
    const views = Array.isArray(cfg?.views) ? cfg.views : [];
    if (views.length <= 1) return null;
    return mobileMutate(cfg, (c) => { c.views.splice(ctx.active, 1); }, { remove: ctx.active }, Math.max(0, ctx.active - 1));
  },
  "desktop/reorderView first to last": (dbConfig, ctx) => {
    const from = 0;
    const to = ensureViews(dbConfig, ctx.viewType).length - 1;
    if (from === to) return null;
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const [moved] = views.splice(from, 1);
    views.splice(to, 0, moved);
    const prev = ctx.active;
    const active = prev === from ? to : from < prev && to >= prev ? prev - 1 : from > prev && to <= prev ? prev + 1 : prev;
    return { next: { ...dbConfig, views }, change: { move: [from, to] }, active };
  },
  "mobile/moveView up": (cfg, ctx) => {
    const views = Array.isArray(cfg?.views) ? cfg.views : [];
    const idx = ctx.active;
    const to = idx - 1;
    if (to < 0 || to >= views.length) return null;
    const active = idx === ctx.active ? to : to === ctx.active ? idx : ctx.active;
    return mobileMutate(cfg, (c) => {
      const [moved] = c.views.splice(idx, 1);
      c.views.splice(to, 0, moved);
    }, { move: [idx, to] }, active);
  },

  // ── columns ──────────────────────────────────────────────────────────────
  "desktop/reorderColumns": (dbConfig, ctx) => {
    const cols = ["status", "file.name", "Größe"];
    const base = Array.isArray(dbConfig.views) && dbConfig.views.length > 0 ? dbConfig.views : [{ type: ctx.viewType }];
    const i0 = Math.min(ctx.active, base.length - 1);
    const views = base.map((v: any, i: number) => (i === i0 ? { ...v, order: cols } : v));
    return { next: { ...dbConfig, views } };
  },
  "desktop/toggleColumn": (dbConfig, ctx) => {
    const newCols = ["file.name", "neu"];
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    views[i] = { ...views[i], order: newCols };
    return { next: { ...dbConfig, views } };
  },
  "mobile/setOrder": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.order = ["file.name", ...["b", "a"]]; }),
  "desktop/persistColumnWidth": (dbConfig, ctx) => {
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    const prevW = views[i].widths && typeof views[i].widths === "object" ? views[i].widths : {};
    views[i] = { ...views[i], widths: { ...prevW, status: 120 } };
    return { next: { ...dbConfig, views } };
  },
  "desktop/setSummary set": (dbConfig, ctx) => {
    const views = ensureViews(dbConfig, ctx.viewType);
    const next = [...views];
    const view = { ...(next[ctx.active] ?? {}) };
    const sums = { ...(view.summaries ?? {}) };
    sums.status = "Count";
    if (Object.keys(sums).length > 0) view.summaries = sums;
    else delete view.summaries;
    next[ctx.active] = view;
    return { next: { ...dbConfig, views: next } };
  },
  "desktop/setSummary clear": (dbConfig, ctx) => {
    const views = ensureViews(dbConfig, ctx.viewType);
    const next = [...views];
    const view = { ...(next[ctx.active] ?? {}) };
    const sums = { ...(view.summaries ?? {}) };
    delete sums.status;
    if (Object.keys(sums).length > 0) view.summaries = sums;
    else delete view.summaries;
    next[ctx.active] = view;
    return { next: { ...dbConfig, views: next } };
  },

  // ── grouping, cover ─────────────────────────────────────────────────────
  "desktop/setBoardGroupBy": (dbConfig, ctx) => {
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    views[i] = { ...views[i], groupBy: "status" };
    return { next: { ...dbConfig, views } };
  },
  "mobile/groupBy": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.groupBy = "status"; }),
  "desktop/setCoverImage set": (dbConfig, ctx) => {
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    const nv = { ...views[i] };
    nv.coverImage = "bild";
    views[i] = nv;
    return { next: { ...dbConfig, views } };
  },
  "desktop/setCoverImage clear": (dbConfig, ctx) => {
    const views = [...ensureViews(dbConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    const nv = { ...views[i] };
    delete nv.coverImage;
    views[i] = nv;
    return { next: { ...dbConfig, views } };
  },
  "mobile/coverImage set": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.coverImage = "bild"; }),
  "mobile/coverImage clear": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { delete v.coverImage; }),

  // ── sort, filters ───────────────────────────────────────────────────────
  "desktop/setSortRules": (dbConfig, ctx) => {
    const rules = [{ property: "status", direction: "DESC" }, { property: "file.name", direction: "ASC" }];
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const i = Math.min(ctx.active, newConfig.views.length - 1);
    if (rules.length > 0) newConfig.views[i].sort = rules.map((r) => ({ property: r.property, direction: r.direction }));
    else delete newConfig.views[i].sort;
    return { next: newConfig };
  },
  "desktop/setSortRules clear": (dbConfig, ctx) => {
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const i = Math.min(ctx.active, newConfig.views.length - 1);
    delete newConfig.views[i].sort;
    return { next: newConfig };
  },
  "mobile/moveSortRule": (cfg, ctx) => {
    const view = cfg?.views?.[ctx.active] ?? {};
    const sortRules = Array.isArray(view.sort) ? view.sort : [];
    const idx = 1;
    const to = 0;
    if (to < 0 || to >= sortRules.length || idx >= sortRules.length) return null;
    return mobileMutateView(cfg, ctx, (v) => {
      const [moved] = v.sort.splice(idx, 1);
      v.sort.splice(to, 0, moved);
    });
  },
  "mobile/addFilterGroup": (cfg, ctx) =>
    mobileMutateView(cfg, ctx, (v) => {
      Object.assign(v, addGroupWithRule(v, "all", serializePropertyFilter({ column: "status", op: "notEmpty", value: "" }), "all"));
    }),
  "mobile/setFilterLogic any": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { Object.assign(v, moveTopFilterEntries(v, "any")); }),

  // ── view type and per-type fields ───────────────────────────────────────
  "desktop/commitSetViewType": (dbConfig, ctx) => {
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{}];
    const i = Math.min(ctx.active, newConfig.views.length - 1);
    newConfig.views[i] = { ...newConfig.views[i], type: "calendar" };
    return { next: newConfig };
  },
  "mobile/setType": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.type = "board"; }),
  "desktop/setDateField": (dbConfig, ctx) => {
    const col = "faellig";
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const vi = Math.min(ctx.active, newConfig.views.length - 1);
    newConfig.views[vi].dateField = col;
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    const existing = newConfig.columns[col]?.input;
    if (existing !== "date" && existing !== "datetime") newConfig.columns[col] = { ...newConfig.columns[col], input: "date" };
    return { next: newConfig };
  },
  "mobile/dateField": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.dateField = "faellig"; }),
  "desktop/setEndDateField set": (dbConfig, ctx) => {
    const col = "ende";
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const vi = Math.min(ctx.active, newConfig.views.length - 1);
    newConfig.views[vi].endField = col;
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    const existing = newConfig.columns[col]?.input;
    if (existing !== "date" && existing !== "datetime") newConfig.columns[col] = { ...newConfig.columns[col], input: "date" };
    return { next: newConfig };
  },
  "desktop/setEndDateField clear": (dbConfig, ctx) => {
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const vi = Math.min(ctx.active, newConfig.views.length - 1);
    delete newConfig.views[vi].endField;
    return { next: newConfig };
  },
  "mobile/endField set": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.endField = "ende"; }),
  "mobile/endField clear": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { delete v.endField; }),
  "desktop/setDateFormat": (dbConfig, ctx) => {
    const fmt: string = "iso";
    const newConfig = clone(dbConfig);
    if (!Array.isArray(newConfig.views) || newConfig.views.length === 0) newConfig.views = [{ type: ctx.viewType }];
    const i = Math.min(ctx.active, newConfig.views.length - 1);
    if (fmt && fmt !== "default") newConfig.views[i].dateFormat = fmt;
    else delete newConfig.views[i].dateFormat;
    return { next: newConfig };
  },
  "mobile/dateFormat default": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { delete v.dateFormat; }),
  "desktop/patchActiveView board": (dbConfig, ctx) =>
    desktopPatchActiveView(dbConfig, ctx, { boardColorMode: "column", boardLaneBy: "prio", boardWipLimits: { offen: 3 } }),
  "desktop/patchActiveView clear": (dbConfig, ctx) =>
    desktopPatchActiveView(dbConfig, ctx, { boardColorMode: undefined, boardLaneBy: undefined, pinboardFilterBy: undefined }),
  "desktop/patchActiveView pinboard": (dbConfig, ctx) =>
    desktopPatchActiveView(dbConfig, ctx, { pinboardFilterBy: "status", pinboardPinned: ["a.md"] }),
  "mobile/patchActiveView pinboard": (cfg, ctx) => mobilePatchActiveView(cfg, ctx, { pinboardOrder: ["b.md", "a.md"], pinboardPinned: undefined }),
  "mobile/boardLaneBy": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.boardLaneBy = "prio"; }),
  "mobile/boardColorMode": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.boardColorMode = "column"; }),
  "mobile/boardWipLimits": (cfg, ctx) =>
    mobileMutateView(cfg, ctx, (v) => {
      const next = { ...((v.boardWipLimits as Record<string, number> | undefined) ?? {}) };
      next.offen = 2;
      if (Object.keys(next).length > 0) v.boardWipLimits = next;
      else delete v.boardWipLimits;
    }),
  "mobile/colorBy": (cfg, ctx) => mobileMutateView(cfg, ctx, (v) => { v.colorBy = "status"; }),
  "desktop/boardColumnOrder": (dbConfig, ctx) => {
    const nc = clone(dbConfig);
    if (!Array.isArray(nc.views) || nc.views.length === 0) nc.views = [{ type: ctx.viewType }];
    const vi = Math.min(ctx.active, nc.views.length - 1);
    const stored = Array.isArray(nc.views[vi]?.boardColumnOrder) ? (nc.views[vi].boardColumnOrder as unknown[]).map(String) : [];
    nc.views[vi] = { ...nc.views[vi], boardColumnOrder: boardOrderAfterMove(stored, ["b", "a"], ["b", "a", "c"]) };
    return { next: nc };
  },
  "desktop/enableSubItems": (dbConfig, ctx) => {
    const { config: withCols, parentProperty } = enableSubItemsConfig(dbConfig, "DB/Aufgaben.base", { parentItem: "Übergeordnet", subItems: "Unterelemente" });
    const nc = withCols;
    nc.views = ensureViews(nc, ctx.viewType).map((v: any) => ({ ...v, subItemsProperty: parentProperty }));
    return { next: nc };
  },
  "desktop/setSubItemsProperty clear": (dbConfig, ctx) => {
    const nc = clone(dbConfig);
    nc.views = ensureViews(nc, ctx.viewType).map((v: any) => {
      const nv = { ...v };
      delete nv.subItemsProperty;
      return nv;
    });
    return { next: nc };
  },
  // ── added before the module, still copied from main (second pin commit) ──
  "mobile/toggleSortDirection": (cfg, ctx) => {
    const view = cfg?.views?.[ctx.active] ?? {};
    const sortRules = Array.isArray(view.sort) ? view.sort : [];
    if (sortRules.length === 0) return null;
    const rule = sortRules[0];
    return mobileMutateView(cfg, ctx, (v) => { v.sort[0].direction = rule.direction === "DESC" ? "ASC" : "DESC"; });
  },
  "mobile/removeSortRule": (cfg, ctx) => {
    const view = cfg?.views?.[ctx.active] ?? {};
    if (!Array.isArray(view.sort) || view.sort.length === 0) return null;
    return mobileMutateView(cfg, ctx, (v) => { v.sort.splice(0, 1); });
  },
  "mobile/addSortRule": (cfg, ctx) =>
    mobileMutateView(cfg, ctx, (v) => {
      if (!Array.isArray(v.sort)) v.sort = [];
      v.sort.push({ property: "file.mtime", direction: "ASC" });
    }),
  "mobile/summary set": (cfg, ctx) =>
    mobileMutateView(cfg, ctx, (v) => {
      const summaries = { ...(v.summaries ?? {}) };
      summaries["file.name"] = "Count";
      if (Object.keys(summaries).length) v.summaries = summaries;
      else delete v.summaries;
    }),
  "mobile/summary clear": (cfg, ctx) =>
    mobileMutateView(cfg, ctx, (v) => {
      const summaries = { ...(v.summaries ?? {}) };
      delete summaries.status;
      if (Object.keys(summaries).length) v.summaries = summaries;
      else delete v.summaries;
    }),
  "mobile/addFilterRules": (cfg, ctx) => {
    const view = cfg?.views?.[ctx.active] ?? {};
    const model = buildUIFilterModel(view);
    const filterLogic = model.hasEntries ? model.topLogic : "all";
    return mobileMutateView(cfg, ctx, (v) => {
      Object.assign(v, addFilterRules(v, [{ column: "status", op: "==", value: "offen" }, { column: "prio", op: "==", value: "1" }], "any", filterLogic));
    });
  },
  "mobile/requiredField date": (cfg, ctx) => {
    const view = cfg?.views?.[ctx.active] ?? {};
    const name = "faellig";
    const input = "date";
    return mobileMutate(cfg, (c) => {
      if (!c.columns || Array.isArray(c.columns)) c.columns = {};
      c.columns[name] = { ...c.columns[name], input };
      if (!Array.isArray(c.views) || c.views.length === 0) c.views = [{ type: view.type }];
      const i = Math.min(ctx.active, c.views.length - 1);
      c.views[i] = { ...c.views[i], dateField: name };
    });
  },
  "desktop/addProperty": (dbConfig, ctx) => {
    const name = "Neu";
    const input: string = "number";
    const visibleColumns = ["file.name"];
    const newConfig = clone(dbConfig);
    if (!newConfig.columns || Array.isArray(newConfig.columns)) newConfig.columns = {};
    newConfig.columns[name] = input && input !== "text" ? { input } : {};
    const views = [...ensureViews(newConfig, ctx.viewType)];
    const i = clampIdx(views, ctx.active);
    const baseOrder: string[] = Array.isArray(views[i].order) && views[i].order.length > 0 ? views[i].order : visibleColumns;
    views[i] = { ...views[i], order: [...baseOrder.filter((c: string) => c !== name), name] };
    newConfig.views = views;
    return { next: newConfig };
  },
  "desktop/filters addTopFilterRule": (dbConfig, ctx) => {
    // BaseConfigPanel `mutateViewFilters` through BaseViewer `mutateFilters`.
    const cfg = clone(dbConfig);
    const views = Array.isArray(cfg.views) ? cfg.views : (cfg.views = []);
    const idx = Math.max(0, Math.min(ctx.active, views.length - 1));
    const view = views[idx] && typeof views[idx] === "object" ? views[idx] : (views[idx] = {});
    const model = buildUIFilterModel(view);
    addTopFilterRule(view, serializePropertyFilter({ column: "status", op: "==", value: "offen" }), model.hasEntries ? model.topLogic : "all");
    return { next: cfg };
  },
  "desktop/filters moveTopFilterEntries any": (dbConfig, ctx) => {
    const cfg = clone(dbConfig);
    const views = Array.isArray(cfg.views) ? cfg.views : (cfg.views = []);
    const idx = Math.max(0, Math.min(ctx.active, views.length - 1));
    const view = views[idx] && typeof views[idx] === "object" ? views[idx] : (views[idx] = {});
    moveTopFilterEntries(view, "any");
    return { next: cfg };
  },
  "mobile/setSubItemsProperty": (cfg) =>
    mobileMutate(cfg, (c) => {
      if (!Array.isArray(c.views)) return;
      c.views = c.views.map((v: any) => ({ ...v, subItemsProperty: "parent" }));
    }),
};

/** The `.base` texts every change is made on: the fixture of the repo and made ones. */
export function pinFixtures(): Record<string, string> {
  const zettel = readFileSync(new URL("../../../../../packages/core/test/fixtures/obsidian-vault/Zettel.base", import.meta.url), "utf8");
  const odd = [
    "# A database someone wrote by hand",
    "filters:",
    "    and:",
    "        - file.inFolder(\"Projekte\")   # only projects",
    "limit: 50",
    "x-plugin:",
    "    keep: [1, 2]",
    "properties:",
    "    note.status:",
    "        displayName: \"Status: offen\"",
    "views:",
    "    - type: table",
    "      name: \"2024\"",
    "      limit: 10",
    "      order: [file.name, note.status]",
    "      sort:",
    "        - property: note.status",
    "          direction: ASC",
    "        - property: file.name",
    "          direction: DESC",
    "      someUnknown: { a: 1 }",
    "    - type: cards",
    "      name: 'Ä: \"quoted\" #hash'",
    "      image: note.cover",
    "      plainva:",
    "        coverImage: bild",
    "        summaries:",
    "          status: Count",
    "",
  ].join("\n");
  const board = [
    "filters:",
    "  and:",
    "    - file.hasTag(\"task\")",
    "views:",
    "  - type: table",
    "    name: Board",
    "    plainva:",
    "      render: board",
    "      groupBy: status",
    "      boardColumnOrder: [a, b, c]",
    "      boardColorMode: column",
    "      boardLaneBy: prio",
    "      subItemsProperty: parent",
    "  - type: table",
    "    name: Kalender",
    "    plainva:",
    "      render: calendar",
    "      dateField: faellig",
    "      endField: ende",
    "      dateFormat: long",
    "      pinboardFilterBy: tags",
    "",
  ].join("\n");
  return {
    zettel,
    odd,
    "odd-crlf": odd.replace(/\n/g, "\r\n"),
    "odd-bom": `\uFEFF${odd}`,
    board,
    "no-views": "filters:\n  and:\n    - file.inFolder(\"Inbox\")\n",
    "one-view": "views:\n  - type: table\n    name: true\n",
    empty: "",
  };
}

/** The active view a case is made at: the second where there is one (a stale first index would hide a wrong place). */
export function activeOf(cfg: any): number {
  const n = Array.isArray(cfg?.views) ? cfg.views.length : 0;
  return n > 1 ? 1 : 0;
}
