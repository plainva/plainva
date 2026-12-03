// Translation between the property-filter ROWS of the config panel and the
// Obsidian-style expression strings stored in a `.base` (plan Base-Erweiterungen,
// W2/P4). The evaluation lives in @plainva/core (databaseQueryHelpers); this is
// only the UI's parse/serialize layer, so both sides must agree on the grammar:
//   col == "v"   col != "v"   contains(col, "v")   !contains(col, "v")
//   col > "v"  < >= <=
// "empty"/"notEmpty" are UI aliases for `col == ""` / `col != ""` (the stored
// string stays plain Obsidian syntax) — relation filters use them (P11).

import { DATABASE_METADATA, normalizeDatabaseFilterValue, parseDatabaseSourceFilter, readFilterComparison, unappliedFilterConditions } from "@plainva/core";
import type { BaseFilterEntry, BaseFilterGroup } from "./baseConfigTypes";

/** Whatever carries filters: a config (file-level) or a view (its own). */
export interface Filtered {
  filters?: BaseFilterGroup;
}

/** A config or view after a filter mutator: it carries filters (the mutator made them where there were none). */
export type WithFilters<C> = C & { filters: BaseFilterGroup };

export type FilterOp = "==" | "!=" | "contains" | "notContains" | ">" | "<" | ">=" | "<=" | "empty" | "notEmpty";

export interface PropertyFilterRule {
  column: string;
  op: FilterOp;
  value: string;
}

const QUOTED = /"((?:[^"\\]|\\.)*)"/.source;

export function isSourceCondition(filter: unknown): boolean {
  return typeof filter === "string" && parseDatabaseSourceFilter(filter) !== null;
}

function escapeValue(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function unescapeValue(v: string): string {
  return v.replace(/\\(.)/g, "$1");
}

/** Parse a stored filter string into an editable rule; null when it is a source
 * condition or an expression this UI cannot edit (kept verbatim in the file). */
export function parsePropertyFilter(filter: unknown): PropertyFilterRule | null {
  if (typeof filter !== "string" || isSourceCondition(filter)) return null;

  const methodContains = filter.match(new RegExp(`^(!?)([\\w.]+)\\.contains\\(${QUOTED}\\)$`));
  if (methodContains) return { column: methodContains[2], op: methodContains[1] ? "notContains" : "contains", value: unescapeValue(methodContains[3]) };
  const methodEmpty = filter.match(/^(!?)([\w.]+)\.isEmpty\(\)$/);
  if (methodEmpty) return { column: methodEmpty[2], op: methodEmpty[1] ? "notEmpty" : "empty", value: "" };

  const notContains = filter.match(new RegExp(`^!contains\\((.+?),\\s*${QUOTED}\\)$`));
  if (notContains) return { column: notContains[1].trim(), op: "notContains", value: unescapeValue(notContains[2]) };

  const contains = filter.match(new RegExp(`^contains\\((.+?),\\s*${QUOTED}\\)$`));
  if (contains) return { column: contains[1].trim(), op: "contains", value: unescapeValue(contains[2]) };

  // The core's reader (plan Befunde 24.09., E6): the evaluation reads the
  // same grammar, in one pass.
  const cmp = readFilterComparison(filter);
  if (cmp) {
    const column = cmp.column.trim();
    const value = unescapeValue(cmp.value);
    // Empty comparisons surface as the dedicated is-empty operators in the UI.
    if (value === "" && cmp.op === "==") return { column, op: "empty", value: "" };
    if (value === "" && cmp.op === "!=") return { column, op: "notEmpty", value: "" };
    return { column, op: cmp.op, value };
  }

  return null;
}

export function serializePropertyFilter(rule: PropertyFilterRule): string {
  if (rule.column === DATABASE_METADATA.tags) {
    if (rule.op === "empty") return "file.tags.isEmpty()";
    if (rule.op === "notEmpty") return "!file.tags.isEmpty()";
    if (["contains", "notContains", "==", "!="].includes(rule.op)) {
      const negated = rule.op === "notContains" || rule.op === "!=";
      return `${negated ? "!" : ""}file.tags.contains("${escapeValue(normalizeDatabaseFilterValue(rule.column, rule.value))}")`;
    }
  }
  if (rule.op === "empty") return `${rule.column} == ""`;
  if (rule.op === "notEmpty") return `${rule.column} != ""`;
  const value = escapeValue(normalizeDatabaseFilterValue(rule.column, rule.value));
  if (rule.op === "contains") return `contains(${rule.column}, "${value}")`;
  if (rule.op === "notContains") return `!contains(${rule.column}, "${value}")`;
  return `${rule.column} ${rule.op} "${value}"`;
}

/**
 * Deep-cloned config with all property filters removed (folder/tag source
 * conditions kept). Querying with this yields the rows of the SOURCE, which is
 * what the filter value dropdowns must offer — deriving them from the already
 * filtered rows collapses a self-filtering column (e.g. `status is final`) to
 * its own active value, or to nothing when the filter matches zero rows.
 */
export function stripPropertyFilters<T>(config: T): T {
  const cfg = JSON.parse(JSON.stringify(config ?? null)) as Filtered | null;
  const filters = cfg?.filters;
  if (filters) {
    for (const logic of ["and", "or"] as const) {
      const list = filters[logic];
      if (Array.isArray(list)) filters[logic] = list.filter((f) => isSourceCondition(f));
    }
  }
  return cfg as T;
}

// --- Notion-style filter groups (plan Base-Filtergruppen P9) ----------------
// The property-filter area of the config panel edits a TOP logic (all/any)
// over loose rules and ONE level of {and}/{or} group objects living as
// entries of filters.and / filters.or. Deeper or foreign structures render as
// non-editable (but deletable) entries and are still applied by the query.

export type FilterListName = "and" | "or";

export interface FilterEntryRef {
  list: FilterListName;
  idx: number;
}

export interface UIGroupItem {
  idx: number;
  raw: string;
  rule: PropertyFilterRule | null;
  /** False when the query cannot apply this condition (it stays in the file, but filters nothing). */
  applied: boolean;
}

export type UIFilterEntry =
  | { kind: "rule"; ref: FilterEntryRef; raw: string; rule: PropertyFilterRule }
  | { kind: "rawString"; ref: FilterEntryRef; raw: string; applied: boolean }
  | { kind: "group"; ref: FilterEntryRef; logic: "all" | "any"; items: UIGroupItem[] }
  // `unapplied`: the conditions inside that the query cannot apply.
  | { kind: "opaque"; ref: FilterEntryRef; raw: BaseFilterEntry; unapplied: string[] };

export interface UIFilterModel {
  topLogic: "all" | "any";
  hasEntries: boolean;
  entries: UIFilterEntry[];
}

function groupKeyOf(entry: unknown): "and" | "or" | null {
  if (entry == null || typeof entry !== "object" || Array.isArray(entry)) return null;
  const keys = Object.keys(entry);
  if (keys.length !== 1 || (keys[0] !== "and" && keys[0] !== "or")) return null;
  return keys[0] as "and" | "or";
}

/** Editable group: exactly one and/or key whose items are all non-source strings. */
export function isEditableGroup(entry: unknown): boolean {
  const items = groupItems(entry);
  return items !== null && items.every((x) => typeof x === "string" && !isSourceCondition(x));
}

/** The entries of a one-key and/or group (`null` for anything else, or a group whose key holds no list). */
function groupItems(entry: unknown): BaseFilterEntry[] | null {
  const key = groupKeyOf(entry);
  const items = key ? (entry as BaseFilterGroup)[key] : undefined;
  return Array.isArray(items) ? items : null;
}

/** Derive the panel's filter model from the in-memory config. Source
 * conditions are the source editor's territory and never appear here. */
export function buildUIFilterModel(config: Filtered | null | undefined): UIFilterModel {
  const entries: UIFilterEntry[] = [];
  let anyInOr = false;
  for (const list of ["and", "or"] as const) {
    const given = config?.filters?.[list];
    const arr: BaseFilterEntry[] = Array.isArray(given) ? given : [];
    arr.forEach((f, idx) => {
      if (typeof f === "string") {
        if (isSourceCondition(f)) return;
        const rule = parsePropertyFilter(f);
        entries.push(
          rule
            ? { kind: "rule", ref: { list, idx }, raw: f, rule }
            : { kind: "rawString", ref: { list, idx }, raw: f, applied: unappliedFilterConditions(f).length === 0 }
        );
      } else if (isEditableGroup(f)) {
        const key = groupKeyOf(f)!;
        entries.push({
          kind: "group",
          ref: { list, idx },
          logic: key === "and" ? "all" : "any",
          items: (groupItems(f) as string[]).map((raw, i) => ({
            idx: i,
            raw,
            rule: parsePropertyFilter(raw),
            applied: unappliedFilterConditions(raw).length === 0,
          })),
        });
      } else {
        entries.push({ kind: "opaque", ref: { list, idx }, raw: f, unapplied: unappliedFilterConditions(f) });
      }
      if (list === "or") anyInOr = true;
    });
  }
  return { topLogic: anyInOr ? "any" : "all", hasEntries: entries.length > 0, entries };
}

// The mutators below work IN PLACE on a caller-provided config copy and
// return it (the BaseViewer clones before, saves after). Refs come from the
// model built off the same config revision.

function listOf(config: Filtered, list: FilterListName): BaseFilterEntry[] {
  if (!config.filters) config.filters = {};
  const filters = config.filters;
  const items = filters[list];
  if (Array.isArray(items)) return items;
  return (filters[list] = []);
}

const topList = (topLogic: "all" | "any"): FilterListName => (topLogic === "any" ? "or" : "and");

/** Append a loose rule at top level, respecting the top logic. */
export function addTopFilterRule<C extends Filtered>(config: C, ruleStr: string, topLogic: "all" | "any"): WithFilters<C> {
  listOf(config, topList(topLogic)).push(ruleStr);
  return config as WithFilters<C>;
}

/**
 * Adds rules that belong together (a filter in words, plan KI-Harness P5-4):
 * loose at top level where their logic is the top's — or where there is only
 * one of them —, and as one group otherwise, so "any of these" stays that
 * beside filters that all have to hold.
 */
export function addFilterRules<C extends Filtered>(config: C, rules: readonly PropertyFilterRule[], logic: "all" | "any", topLogic: "all" | "any"): C & Filtered {
  // No rules: the config as it was, without filters where it had none.
  const strings = rules.map(serializePropertyFilter);
  if (strings.length === 0) return config;
  if (strings.length === 1 || logic === topLogic) listOf(config, topList(topLogic)).push(...strings);
  else listOf(config, topList(topLogic)).push({ [logic === "any" ? "or" : "and"]: strings });
  return config;
}

/** Create a group with its first rule (empty groups never reach the file). */
export function addGroupWithRule<C extends Filtered>(config: C, groupLogic: "all" | "any", ruleStr: string, topLogic: "all" | "any"): WithFilters<C> {
  listOf(config, topList(topLogic)).push({ [groupLogic === "any" ? "or" : "and"]: [ruleStr] });
  return config as WithFilters<C>;
}

export function addRuleToGroup<C extends Filtered>(config: C, ref: FilterEntryRef, ruleStr: string): WithFilters<C> {
  // A group whose key holds no list throws here, as it always did: the model never offers it.
  const entry = listOf(config, ref.list)[ref.idx];
  const key = groupKeyOf(entry);
  if (key) ((entry as BaseFilterGroup)[key] as BaseFilterEntry[]).push(ruleStr);
  return config as WithFilters<C>;
}

export function updateTopFilterRule<C extends Filtered>(config: C, ref: FilterEntryRef, ruleStr: string): WithFilters<C> {
  const arr = listOf(config, ref.list);
  if (ref.idx >= 0 && ref.idx < arr.length) arr[ref.idx] = ruleStr;
  return config as WithFilters<C>;
}

export function updateGroupRule<C extends Filtered>(config: C, ref: FilterEntryRef, itemIdx: number, ruleStr: string): WithFilters<C> {
  const entry = listOf(config, ref.list)[ref.idx];
  const key = groupKeyOf(entry);
  const items = key ? ((entry as BaseFilterGroup)[key] as BaseFilterEntry[]) : null;
  if (items && itemIdx >= 0 && itemIdx < items.length) items[itemIdx] = ruleStr;
  return config as WithFilters<C>;
}

/** Remove a whole top-level entry (rule, group or opaque object). */
export function removeFilterEntry<C extends Filtered>(config: C, ref: FilterEntryRef): WithFilters<C> {
  const arr = listOf(config, ref.list);
  if (ref.idx >= 0 && ref.idx < arr.length) arr.splice(ref.idx, 1);
  return config as WithFilters<C>;
}

/** Remove one rule inside a group; the group disappears with its last rule. */
export function removeGroupRule<C extends Filtered>(config: C, ref: FilterEntryRef, itemIdx: number): WithFilters<C> {
  const arr = listOf(config, ref.list);
  const entry = arr[ref.idx];
  const key = groupKeyOf(entry);
  if (!key) return config as WithFilters<C>;
  const items = (entry as BaseFilterGroup)[key] as BaseFilterEntry[];
  if (itemIdx >= 0 && itemIdx < items.length) items.splice(itemIdx, 1);
  if (items.length === 0) arr.splice(ref.idx, 1);
  return config as WithFilters<C>;
}

export function setGroupLogic<C extends Filtered>(config: C, ref: FilterEntryRef, logic: "all" | "any"): WithFilters<C> {
  const arr = listOf(config, ref.list);
  const entry = arr[ref.idx];
  const key = groupKeyOf(entry);
  const nextKey = logic === "any" ? "or" : "and";
  if (key && key !== nextKey) arr[ref.idx] = { [nextKey]: (entry as BaseFilterGroup)[key] };
  return config as WithFilters<C>;
}

/** Toggle the TOP logic: move every non-source entry (strings AND group
 * objects) between the and/or lists; source conditions stay put. */
export function moveTopFilterEntries<C extends Filtered>(config: C, to: "all" | "any"): WithFilters<C> {
  const target = topList(to);
  const from: FilterListName = target === "and" ? "or" : "and";
  const src = listOf(config, from);
  const stay: BaseFilterEntry[] = [];
  const moved: BaseFilterEntry[] = [];
  for (const f of src) {
    if (typeof f === "string" && isSourceCondition(f)) stay.push(f);
    else moved.push(f);
  }
  if (moved.length === 0) return config as WithFilters<C>;
  (config.filters as BaseFilterGroup)[from] = stay;
  listOf(config, target).push(...moved);
  return config as WithFilters<C>;
}

// --- Source conditions (folder/tag), shared by the source editor and the
// creation wizard. Same expressions the SQL layer of the query service reads. ---

export interface SourceClause {
  type: "folder" | "tag";
  value: string;
}

export function buildSourceClause(type: "folder" | "tag", value: string): string {
  return type === "folder" ? `file.folder == "${escapeValue(value)}"` : `file.hasTag("${escapeValue(value)}")`;
}

export function parseSourceClause(clause: unknown): SourceClause | null {
  if (typeof clause !== "string") return null;
  const folder = clause.match(new RegExp(`^file\\.folder\\s*==\\s*${QUOTED}$`));
  if (folder) return { type: "folder", value: unescapeValue(folder[1]) };
  const tag = clause.match(new RegExp(`^file\\.hasTag\\(${QUOTED}\\)$`));
  if (tag) return { type: "tag", value: unescapeValue(tag[1]) };
  return null;
}

// --- Per-view filters (plan Per-View-Filter 2026-07-07) ---------------------
// Property filter rules live in views[i].filters; folder/tag SOURCES stay in
// the file-level filters. These helpers merge them for the query and migrate
// existing global property rules into every view.

/** AND-combine two in-memory filter objects ({and,or}) into one {and:[...]}. */
export function combineFilters(a: unknown, b: unknown): { and: BaseFilterEntry[] } {
  const list: BaseFilterEntry[] = [];
  for (const given of [a, b]) {
    if (!given || typeof given !== "object") continue;
    const f = given as BaseFilterGroup;
    if (Array.isArray(f.and)) list.push(...f.and);
    if (Array.isArray(f.or) && f.or.length > 0) list.push({ or: f.or });
  }
  return { and: list };
}

/** A config after `migrateFiltersToPerView`: its views carry their own filters. */
export type Migrated<C> = C & Filtered & { views?: Filtered[] };

/**
 * Move the file-level PROPERTY filter rules into every view (AND-combined),
 * leaving only folder/tag SOURCES at the file level. Idempotent — a config whose
 * file-level filters are already sources-only comes back unchanged. Sources are
 * never moved; group objects count as property rules.
 */
export function migrateFiltersToPerView<C extends object>(config: C): Migrated<C> {
  const nc = JSON.parse(JSON.stringify(config ?? {})) as Migrated<C>;
  const gf = nc.filters;
  if (!gf || typeof gf !== "object") return nc;
  const sources: { and: BaseFilterEntry[]; or: BaseFilterEntry[] } = { and: [], or: [] };
  const props: { and: BaseFilterEntry[]; or: BaseFilterEntry[] } = { and: [], or: [] };
  for (const list of ["and", "or"] as const) {
    const given = gf[list];
    for (const f of Array.isArray(given) ? given : []) {
      (isSourceCondition(f) ? sources : props)[list].push(f);
    }
  }
  if (props.and.length === 0 && props.or.length === 0) return nc; // already per-view
  const views: unknown[] = Array.isArray(nc.views) ? nc.views : [];
  for (const v of views) {
    if (v && typeof v === "object") (v as Filtered).filters = combineFilters((v as Filtered).filters, props);
  }
  const fileFilters: BaseFilterGroup = {};
  if (sources.and.length > 0) fileFilters.and = sources.and;
  if (sources.or.length > 0) fileFilters.or = sources.or;
  nc.filters = fileFilters;
  return nc;
}
