import type { RollupSpec } from "@plainva/core";

/**
 * The in-memory shape of a `.base` file, as `parseBaseConfig` makes it and
 * `serializeBaseConfig` writes it (`baseFormat.ts` is the one translation
 * layer between this shape and the file).
 *
 * Every object keeps the keys this module does not know: a view of a plugin,
 * a key of a newer Plainva, Obsidian's `formulas`. They are typed `unknown` —
 * whoever reads one checks what it is. The pristine copy of what the file
 * said rides on `_obsidian` (the whole file on the config, each view's own on
 * the view), so the serializer writes anew only what changed.
 *
 * The values Plainva reads are the values the file holds: a field the file
 * names (`dateField`, `groupBy`, …) is taken as written, so a hand-written
 * file can put another scalar there (`dateField: 2024`). The types say what
 * Plainva writes; a reader that must not trust a hand-written file checks.
 */

/** A value as YAML reads it (the core schema: no dates, no binary). */
export type YamlValue = string | number | boolean | null | YamlValue[] | YamlMap;
/** A YAML mapping; a key set to `undefined` is the same as a missing key. */
export interface YamlMap {
  [key: string]: YamlValue | undefined;
}

/** One entry of a filter list: a condition string, or a group of conditions. */
export type BaseFilterEntry = string | BaseFilterGroup;
/**
 * A filter group. In memory the file-level and view-level filters are the
 * flat pair the screens edit — all of `and`, and at least one of `or`; a
 * `not` group, and any other shape the file holds, is carried as it is.
 */
export interface BaseFilterGroup {
  and?: BaseFilterEntry[];
  or?: BaseFilterEntry[];
  not?: BaseFilterEntry[];
  [key: string]: unknown;
}

/** One curated option of a select/status/multiselect column. */
export interface BaseSelectOption {
  value: string;
  label?: string;
  /** A palette NAME (`chipPalette`), never a CSS colour. */
  color?: string;
  group?: string;
  [key: string]: unknown;
}

/** A column's Plainva schema (`properties[x].plainva` on disk), keyed by the bare property name. */
export interface BaseColumn {
  input?: string;
  ratingMax?: number;
  ratingGlyph?: string;
  options?: BaseSelectOption[];
  relationBase?: string;
  relationLimit?: "one";
  reverseOf?: { base: string; property: string };
  rollup?: RollupSpec;
  /** Former bare names, oldest first (the rename trail of property comments). */
  previousKeys?: string[];
  [key: string]: unknown;
}

/** One sort rule of a view; the rule order is the priority. */
export interface BaseSortRule {
  property: string;
  direction: "ASC" | "DESC" | string;
  [key: string]: unknown;
}

/** One view of a database, with bare property names and the Plainva render type in `type`. */
export interface BaseView {
  /** The Plainva render type: table, list, gallery, board, calendar, timeline, graph, pinboard. */
  type?: string;
  name?: string;
  order?: string[];
  sort?: BaseSortRule[];
  /** Column footer per bare column: the summary's name. */
  summaries?: Record<string, string>;
  filters?: BaseFilterGroup;
  dateField?: string;
  endField?: string;
  groupBy?: string;
  coverImage?: string;
  widths?: Record<string, number>;
  dateFormat?: string;
  subItemsProperty?: string;
  graphEdges?: string[];
  graphColorBy?: string;
  graphSizeBy?: string;
  graphShowExternal?: boolean;
  graphShowIncoming?: boolean;
  boardColumnOrder?: string[];
  boardColorMode?: "column";
  boardLaneBy?: string;
  boardWipLimits?: Record<string, number>;
  colorBy?: string;
  pinboardOrder?: string[];
  pinboardPinned?: string[];
  pinboardFilterBy?: string;
  /** The view as the file wrote it (`baseFormat`): its own keys follow it when views are moved, removed or copied. */
  _obsidian?: YamlMap;
  [key: string]: unknown;
}

/** A database as the screens hold it. */
export interface BaseConfig {
  /** The data source and the file-level conditions (folder/tag sources stay here). */
  filters?: BaseFilterGroup;
  columns: Record<string, BaseColumn>;
  views: BaseView[];
  /** The file as it was read (`baseFormat`); the serializer writes anew only what differs from it. */
  _obsidian: YamlMap;
  /** File-wide options, kept on the first view's `plainva` block on disk. */
  iconColor?: string;
  newItemFolder?: string;
  newItemTemplate?: string;
  taskList?: string;
  contextFilters?: string[];
  [key: string]: unknown;
}
