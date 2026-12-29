import { serializeBaseConfig } from "./baseFormat";
import type { BaseColumn, BaseConfig, BaseSortRule, BaseView } from "./baseConfigTypes";
import type { ViewsChange } from "./viewLineage";

/**
 * The changes to a database's views, as both shells make them (R16): add,
 * rename, duplicate, remove and move a view; its columns, widths, summaries,
 * sort, filters, grouping, type, and the keys a type of view keeps for
 * itself. A config goes in; the next config, what the change did to the list
 * of views, the view the screen shows next and the text the file is written
 * as come out. No vault, no React, no state: the screens hand the result to
 * `writeBaseConfigChange`, which sets it on the file as it lies there.
 *
 * Nothing here changes the config handed in: every result is a new object
 * that shares what it did not change.
 *
 * The two shells still choose differently where they always did, and say so
 * by what they pass: the desktop works on a database without views as if it
 * held one view of the type it shows (`fallback`), the phone on the views the
 * file holds; the desktop clamps a stale view index (`activeIn`), the phone
 * hands its own.
 */

/** A change to the views of a database. */
export interface ViewEdit {
  /** The config after the change. */
  readonly config: BaseConfig;
  /** What the change did to the list of views, where it added, removed or moved one (`viewLineage`). */
  readonly change?: ViewsChange;
  /** The view the screen shows after the change. */
  readonly active: number;
  /** The text the file is written as where nobody else changed it: `serializeBaseConfig(config)`. */
  readonly text: string;
}

class Edit implements ViewEdit {
  private written: string | undefined;
  constructor(
    readonly config: BaseConfig,
    readonly active: number,
    readonly change?: ViewsChange,
  ) {}
  get text(): string {
    return (this.written ??= serializeBaseConfig(this.config));
  }
}

/** Where a database has no view, the one the screen shows in its place (the desktop: one of the type it shows). */
export interface ViewEditOptions {
  fallback?: BaseView;
}

/** A key set to `undefined` in a patch is removed from the view. */
export type ViewPatch = { readonly [K in keyof BaseView]?: BaseView[K] | undefined };

/** The views of a database; with a `fallback`, a database without views holds that one. */
export function viewsOf(config: BaseConfig, fallback?: BaseView): BaseView[] {
  const views = Array.isArray(config?.views) ? config.views : [];
  return views.length === 0 && fallback ? [fallback] : views;
}

/** A view index the database holds: `active`, kept within its views. */
export function activeIn(config: BaseConfig, active: number, fallback?: BaseView): number {
  return Math.max(0, Math.min(active, viewsOf(config, fallback).length - 1));
}

const withViews = (config: BaseConfig, views: BaseView[]): BaseConfig => ({ ...config, views });

/** The view with `patch` applied: a key set to `undefined` goes. */
export function patchedView(view: BaseView, patch: ViewPatch): BaseView {
  const next: BaseView = { ...view };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** A new view at `at` (default: the end); the screen shows it. */
export function addView(config: BaseConfig, view: BaseView, { fallback, at }: ViewEditOptions & { at?: number } = {}): ViewEdit {
  const views = [...viewsOf(config, fallback)];
  const place = at ?? views.length;
  views.splice(place, 0, view);
  return new Edit(withViews(config, views), place, { add: place });
}

/** The view at `index` under a new name; a name of only spaces takes the name away (the serializer gives one). */
export function renameView(config: BaseConfig, index: number, name: string, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => ({ ...v, name: name.trim() || undefined }), options);
}

/** A copy of the view at `index` under `name`, right after it; the screen shows the copy. */
export function duplicateView(config: BaseConfig, index: number, name: string, { fallback }: ViewEditOptions = {}): ViewEdit {
  const views = viewsOf(config, fallback);
  const copy = JSON.parse(JSON.stringify(views[index] ?? {})) as BaseView;
  copy.name = name;
  const next = [...views];
  next.splice(index + 1, 0, copy);
  return new Edit(withViews(config, next), index + 1, { add: index + 1 });
}

/** The view at `index` removed; `null` where it is the last view (a database keeps one). */
export function removeView(config: BaseConfig, index: number, active: number, { fallback }: ViewEditOptions = {}): ViewEdit | null {
  const views = viewsOf(config, fallback);
  if (views.length <= 1) return null;
  const next = views.filter((_, i) => i !== index);
  const shown = Math.max(0, Math.min(active >= index ? active - 1 : active, next.length - 1));
  return new Edit(withViews(config, next), shown, { remove: index });
}

/** The view at `from` moved to `to`; the screen keeps showing its view. `null` where nothing moves. */
export function moveView(config: BaseConfig, from: number, to: number, active: number, { fallback }: ViewEditOptions = {}): ViewEdit | null {
  const views = [...viewsOf(config, fallback)];
  if (from === to || to < 0 || to >= views.length || from < 0 || from >= views.length) return null;
  const [moved] = views.splice(from, 1);
  views.splice(to, 0, moved);
  const shown = active === from ? to : from < active && to >= active ? active - 1 : from > active && to <= active ? active + 1 : active;
  return new Edit(withViews(config, views), shown, { move: [from, to] });
}

/**
 * The view at `index` as `fn` makes it. Where the database holds no view
 * there, nothing changes (the screen still writes what it shows).
 */
export function updateView(config: BaseConfig, index: number, fn: (view: BaseView) => BaseView, { fallback }: ViewEditOptions = {}): ViewEdit {
  const views = viewsOf(config, fallback);
  const target = views[index];
  if (!target) return new Edit(withViews(config, views), index);
  const next = [...views];
  next[index] = fn(target);
  return new Edit(withViews(config, next), index);
}

/** The view at `index` with `patch` applied (a key set to `undefined` goes). */
export function patchView(config: BaseConfig, index: number, patch: ViewPatch, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => patchedView(v, patch), options);
}

/** Every view with `patch` applied — a key of the database, not of one view (the sub-items property). */
export function patchAllViews(config: BaseConfig, patch: ViewPatch, active: number, { fallback }: ViewEditOptions = {}): ViewEdit {
  if (!Array.isArray(config?.views) && !fallback) return new Edit(config, active);
  return new Edit(withViews(config, viewsOf(config, fallback).map((v) => patchedView(v, patch))), active);
}

// ── What a view shows ──────────────────────────────────────────────────────

/** The view's columns, in order. */
export function setViewOrder(config: BaseConfig, index: number, order: string[], options: ViewEditOptions = {}): ViewEdit {
  return patchView(config, index, { order }, options);
}

/** Bounds for user-chosen table column widths (pixels), shared by desktop and mobile. */
export const BASE_COL_WIDTH_MIN = 60;
export const BASE_COL_WIDTH_MAX = 800;
export const BASE_COL_WIDTH_DEFAULT = 180;

/** Clamp a column width to the shared bounds as an integer pixel value. */
export function clampBaseColWidth(width: number): number {
  return Math.max(BASE_COL_WIDTH_MIN, Math.min(BASE_COL_WIDTH_MAX, Math.round(width)));
}

/** One column's width, beside the widths the view keeps (`null` removes it; the last one takes `widths` along). */
export function setViewWidth(config: BaseConfig, index: number, column: string, width: number | null, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => {
    const view: BaseView = { ...v };
    const widths: Record<string, number> = v.widths && typeof v.widths === "object" ? { ...v.widths } : {};
    if (width === null || !Number.isFinite(width)) delete widths[column];
    else widths[column] = clampBaseColWidth(width);
    if (Object.keys(widths).length > 0) view.widths = widths;
    else delete view.widths;
    return view;
  }, options);
}

/** One column's footer (`null` removes it; the last one removed takes `summaries` along). */
export function setViewSummary(config: BaseConfig, index: number, column: string, summary: string | null, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => {
    const view: BaseView = { ...v };
    const sums: Record<string, string> = { ...(view.summaries ?? {}) };
    if (summary) sums[column] = summary;
    else delete sums[column];
    if (Object.keys(sums).length > 0) view.summaries = sums;
    else delete view.summaries;
    return view;
  }, options);
}

/** The view's sort rules, highest priority first (none removes `sort`). */
export function setViewSort(config: BaseConfig, index: number, rules: ReadonlyArray<Pick<BaseSortRule, "property" | "direction">>, options: ViewEditOptions = {}): ViewEdit {
  return patchView(config, index, { sort: rules.length > 0 ? rules.map((r) => ({ property: r.property, direction: r.direction })) : undefined }, options);
}

/** One sort rule moved from `from` to `to`; the view as it is where either place holds none. */
export function moveViewSortRule(config: BaseConfig, index: number, from: number, to: number, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => {
    const sort = Array.isArray(v.sort) ? [...v.sort] : [];
    if (from < 0 || from >= sort.length || to < 0 || to >= sort.length) return v;
    const [moved] = sort.splice(from, 1);
    sort.splice(to, 0, moved);
    return { ...v, sort };
  }, options);
}

/**
 * The view's own filters as `fn` makes them (the filter helpers of
 * `filterExpr`, which change the object they are handed): `fn` gets a copy of
 * the view, never the view of the config handed in.
 */
export function setViewFilters(config: BaseConfig, index: number, fn: (view: BaseView) => Partial<BaseView> | void, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => {
    const copy = JSON.parse(JSON.stringify(v)) as BaseView;
    // `fn` first: a helper that changes the copy and answers nothing changed it all the same.
    const made = fn(copy);
    return { ...copy, ...(made ?? {}) };
  }, options);
}

/** The type the view shows as (table, board, calendar, …). */
export function setViewType(config: BaseConfig, index: number, type: string, options: ViewEditOptions = {}): ViewEdit {
  return patchView(config, index, { type }, options);
}

/** One board column's card limit (`null` or less than one removes it; the last one takes `boardWipLimits` along). */
export function setViewWipLimit(config: BaseConfig, index: number, column: string, limit: number | null, options: ViewEditOptions = {}): ViewEdit {
  return updateView(config, index, (v) => {
    const view: BaseView = { ...v };
    const limits: Record<string, number> = { ...(view.boardWipLimits ?? {}) };
    if (limit !== null && limit > 0) limits[column] = limit;
    else delete limits[column];
    if (Object.keys(limits).length > 0) view.boardWipLimits = limits;
    else delete view.boardWipLimits;
    return view;
  }, options);
}

/** The config with `column` a date column: a column that is not date or date & time becomes date (the calendar's and timeline's fields). */
export function withDateColumn(config: BaseConfig, column: string): BaseConfig {
  const columns = config.columns && !Array.isArray(config.columns) ? config.columns : {};
  const existing = columns[column]?.input;
  if (existing === "date" || existing === "datetime") return config.columns === columns ? config : { ...config, columns };
  return { ...config, columns: { ...columns, [column]: { ...columns[column], input: "date" } } };
}

/** The config with `column`'s schema as `fn` makes it from the one it has (a column a view now shows or groups by). */
export function withColumn(config: BaseConfig, column: string, fn: (current: BaseColumn | undefined) => BaseColumn): BaseConfig {
  const columns = config.columns && !Array.isArray(config.columns) ? config.columns : {};
  return { ...config, columns: { ...columns, [column]: fn(columns[column]) } };
}

/** The edit with its config changed by `fn` beside the views (a column the view's field needs). */
export function alsoConfig(edit: ViewEdit, fn: (config: BaseConfig) => BaseConfig): ViewEdit {
  return new Edit(fn(edit.config), edit.active, edit.change);
}
