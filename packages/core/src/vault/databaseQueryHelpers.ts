/**
 * Pure helpers for `.base` database queries (plan Base-Erweiterungen, W2):
 * property-filter predicates over the in-memory result rows and a stable
 * multi-rule sort. Kept free of DB access so they are unit-testable and the
 * query service stays thin.
 *
 * Filter strings are the Obsidian-style expressions Plainva reads and writes:
 *   prop == "value"     prop != "value"     contains(prop, "value")
 *   prop > "value"      prop < "value"      prop >= "value"     prop <= "value"
 * Values are double-quoted with `\"` escaping. Comparison is numeric when both
 * sides are numbers, otherwise lexicographic — ISO dates compare correctly
 * either way.
 *
 * LIST row values (frontmatter tags, aliases, multiselect) use membership
 * semantics: `prop == "v"` is true when the list CONTAINS v exactly, `!=` when
 * it does not. Stringifying the array (the old behavior) could never match —
 * `tags == "x"` on ["x","y"] compared "x,y" with "x" and filtered every row out.
 */

import { databaseFilterValue, normalizeDatabaseFilterValue } from "./databaseMetadata.js";
import { readFilterComparison } from "./filterComparison.js";

export type DatabaseRow = Record<string, any>;

const QUOTED = /"((?:[^"\\]|\\.)*)"/.source;

function unescapeValue(raw: string): string {
  return raw.replace(/\\(.)/g, "$1");
}

/** True for the folder/tag source conditions that the SQL layer already applied. */
export function isSourceFilter(filter: string): boolean {
  return parseDatabaseSourceFilter(filter) !== null;
}

/**
 * True when a folder source names the whole vault: `"/"`, or `""` — the vault
 * root, which holds every folder. One rule for the SQL pushdown and the
 * in-memory evaluator, so a source means the same wherever it is applied.
 */
export function isWholeVaultFolder(folder: string): boolean {
  return folder === "" || folder === "/";
}

/** Anchored source recognition: a quoted property value is never SQL syntax. */
export function parseDatabaseSourceFilter(filter: string): { kind: "folder" | "tag"; value: string } | null {
  const folder = filter.match(SOURCE_FOLDER_EQ_RE) ?? filter.match(SOURCE_IN_FOLDER_RE);
  if (folder) return { kind: "folder", value: unescapeValue(folder[1]) };
  const tag = filter.match(SOURCE_TAG_RE);
  return tag ? { kind: "tag", value: unescapeValue(tag[1]).replace(/^#/, "") } : null;
}

function rowValue(row: DatabaseRow, col: string): any {
  return databaseFilterValue(row, col);
}

/** Ordered comparison used by > < >= <=; numeric when both sides are numeric. */
function compareOrdered(rowVal: any, filterVal: string): number | null {
  if (rowVal === undefined || rowVal === null || rowVal === "") return null;
  const a = Number(rowVal);
  const b = Number(filterVal);
  if (!Number.isNaN(a) && !Number.isNaN(b) && String(rowVal).trim() !== "" && filterVal.trim() !== "") {
    return a === b ? 0 : a < b ? -1 : 1;
  }
  const sa = String(rowVal);
  return sa === filterVal ? 0 : sa < filterVal ? -1 : 1;
}

/**
 * Build a row predicate for one property-filter expression. Returns null for
 * source conditions (handled in SQL) and for anything unparseable (nested
 * Obsidian filter objects arrive as non-strings and are ignored upstream).
 */
/** Empty in the filter sense: unset, null, empty string or an empty list. */
function isEmptyValue(rowVal: any): boolean {
  return rowVal === undefined || rowVal === null || rowVal === "" || (Array.isArray(rowVal) && rowVal.length === 0);
}

export function buildPropertyPredicate(filter: string): ((row: DatabaseRow) => boolean) | null {
  if (typeof filter !== "string" || isSourceFilter(filter)) return null;

  // Native list membership / emptiness, especially file.tags. Unlike hasTag,
  // this matches the complete tag, without implicitly including descendants.
  const methodContains = filter.match(new RegExp(`^(!?)([\\w.]+)\\.contains\\(${QUOTED}\\)$`));
  if (methodContains) {
    const [, negated, column, raw] = methodContains;
    const value = normalizeDatabaseFilterValue(column, unescapeValue(raw));
    const hit = (row: DatabaseRow) => {
      const values = rowValue(row, column);
      return Array.isArray(values)
        ? values.some((v) => normalizeDatabaseFilterValue(column, String(v)) === value)
        : typeof values === "string" && values.includes(value);
    };
    return negated ? (row) => !hit(row) : hit;
  }
  const methodEmpty = filter.match(/^(!?)([\w.]+)\.isEmpty\(\)$/);
  if (methodEmpty) return (row) => methodEmpty[1]
    ? !isEmptyValue(rowValue(row, methodEmpty[2])) : isEmptyValue(rowValue(row, methodEmpty[2]));

  const containsMatch = filter.match(new RegExp(`^(!?)contains\\((.+?),\\s*${QUOTED}\\)$`));
  if (containsMatch) {
    const negated = containsMatch[1] === "!";
    const col = containsMatch[2].trim();
    const val = normalizeDatabaseFilterValue(col, unescapeValue(containsMatch[3]));
    const hit = (row: DatabaseRow) => {
      const rowVal = rowValue(row, col);
      if (rowVal === undefined || rowVal === null) return false;
      if (Array.isArray(rowVal)) return rowVal.some((v) => col === "file.tags"
        ? normalizeDatabaseFilterValue(col, String(v)) === val
        : String(v).includes(val));
      return String(rowVal).includes(val);
    };
    return negated ? (row) => !hit(row) : hit;
  }

  // Order matters: >= and <= must match before > and <. The shared reader
  // (plan Befunde 24.09., E6) keeps that order, in one pass.
  const cmpMatch = readFilterComparison(filter);
  if (cmpMatch) {
    const col = cmpMatch.column.trim();
    const op = cmpMatch.op;
    const val = normalizeDatabaseFilterValue(col, unescapeValue(cmpMatch.value));
    // Empty comparisons are the is-empty operators (P11): `col == ""` matches
    // unset/null/empty-list values too — the old string-equality never could.
    if (val === "" && op === "==") return (row) => isEmptyValue(rowValue(row, col));
    if (val === "" && op === "!=") return (row) => !isEmptyValue(rowValue(row, col));
    if (op === "==") return (row) => {
      const rowVal = rowValue(row, col);
      if (rowVal === undefined || rowVal === null) return false;
      if (Array.isArray(rowVal)) return rowVal.some((v) => String(v) === val);
      return String(rowVal) === val;
    };
    if (op === "!=") return (row) => {
      const rowVal = rowValue(row, col);
      if (rowVal === undefined || rowVal === null) return true;
      if (Array.isArray(rowVal)) return !rowVal.some((v) => String(v) === val);
      return String(rowVal) !== val;
    };
    return (row) => {
      const c = compareOrdered(rowValue(row, col), val);
      if (c === null) return false;
      if (op === ">") return c > 0;
      if (op === "<") return c < 0;
      if (op === ">=") return c >= 0;
      return c <= 0;
    };
  }

  return null;
}

// --- Recursive filter-node evaluation (plan Base-Filtergruppen P7) ----------
// A `.base` filters tree is arbitrarily nested {and/or/not} groups over
// condition strings. The UI edits one group level; files (especially
// Obsidian-authored ones) may nest deeper — previously such groups were
// preserved but IGNORED by the query. This evaluator applies them correctly.

const SOURCE_FOLDER_EQ_RE = new RegExp(`^file\\.folder\\s*==\\s*${QUOTED}$`);
const SOURCE_IN_FOLDER_RE = new RegExp(`^file\\.inFolder\\(${QUOTED}\\)$`);
const SOURCE_TAG_RE = new RegExp(`^file\\.hasTag\\(${QUOTED}\\)$`);

export interface FilterEvalContext {
  /** True when the row's note carries the (un-prefixed) tag. Only consulted
   * for `file.hasTag` conditions that were not applied in SQL. */
  hasTag: (row: DatabaseRow, tag: string) => boolean;
}

/** True when a `file.hasTag` condition occurs anywhere in the node tree —
 * the caller then has to provide real tag data in the eval context. */
export function filterNeedsTags(node: any): boolean {
  if (typeof node === "string") return /file\.(?:hasTag\(|tags\b)/.test(node);
  if (!node || typeof node !== "object") return false;
  for (const key of ["and", "or", "not"] as const) {
    const list = (node as any)[key];
    const items = Array.isArray(list) ? list : list != null ? [list] : [];
    if (items.some(filterNeedsTags)) return true;
  }
  return false;
}

/**
 * Build a row predicate for one filter node (condition string or nested
 * {and/or/not} group). Returns null for nodes that cannot be evaluated
 * (unparseable expressions, empty groups) — a null child is NEUTRAL: dropped
 * from its parent group, and a group of only-neutral children is itself
 * neutral. Source conditions (folder/tag) evaluate in memory here; `not` uses
 * Obsidian semantics (none of the children may match).
 */
export function buildFilterNodePredicate(
  node: any,
  ctx: FilterEvalContext
): ((row: DatabaseRow) => boolean) | null {
  if (typeof node === "string") {
    const folder = node.match(SOURCE_FOLDER_EQ_RE) ?? node.match(SOURCE_IN_FOLDER_RE);
    if (folder) {
      const value = unescapeValue(folder[1]);
      if (isWholeVaultFolder(value)) return () => true;
      // Same Unicode mismatch the SQL pushdown answers by querying both forms
      // (96a0766e): macOS indexes vault paths decomposed while a `.base` keeps
      // the visually identical folder name composed. This evaluator runs for
      // nested filter groups and mixed or-lists, so without the fold a base
      // that works flat silently returns nothing once a group is added. Here
      // the whole path is in hand, so fold BOTH sides to one canonical form —
      // that also covers a path whose segments are mixed, which the SQL
      // clause's two fixed variants cannot express.
      const prefix = (value.endsWith("/") ? value : value + "/").normalize("NFC");
      return (row) => String(row["file.path"] ?? "").normalize("NFC").startsWith(prefix);
    }
    const tag = node.match(SOURCE_TAG_RE);
    if (tag) {
      let value = unescapeValue(tag[1]);
      if (value.startsWith("#")) value = value.substring(1);
      return (row) => ctx.hasTag(row, value);
    }
    // buildPropertyPredicate nulls out source conditions itself, so exotic
    // source spellings that miss the anchored patterns stay neutral (ignored),
    // exactly like before.
    return buildPropertyPredicate(node);
  }
  if (!node || typeof node !== "object" || Array.isArray(node)) return null;
  // Obsidian's form has exactly one of and/or/not; evaluate leniently — when
  // several appear side by side (invalid legacy), all of them must hold.
  const parts: Array<(row: DatabaseRow) => boolean> = [];
  for (const key of ["and", "or", "not"] as const) {
    const list = (node as any)[key];
    if (list == null) continue;
    const items = Array.isArray(list) ? list : [list];
    const preds = items
      .map((child: any) => buildFilterNodePredicate(child, ctx))
      .filter((p): p is (row: DatabaseRow) => boolean => !!p);
    if (preds.length === 0) continue;
    if (key === "and") parts.push((row) => preds.every((p) => p(row)));
    else if (key === "or") parts.push((row) => preds.some((p) => p(row)));
    else parts.push((row) => !preds.some((p) => p(row)));
  }
  if (parts.length === 0) return null;
  if (parts.length === 1) return parts[0];
  return (row) => parts.every((p) => p(row));
}

/**
 * The condition strings inside a filter node that the evaluator cannot apply
 * (a form it does not read: `price > 2`, `file.inFolder(…)`, `a && b`, …).
 * They stay in the file and, being neutral, let more rows through than the
 * filter says — so every surface that shows a filter names them as not
 * applied. Empty when everything in the node is applied.
 */
export function unappliedFilterConditions(node: any): string[] {
  if (typeof node === "string") {
    if (!node.trim()) return [];
    return buildFilterNodePredicate(node, { hasTag: () => false }) ? [] : [node];
  }
  if (!node || typeof node !== "object" || Array.isArray(node)) return [];
  const out: string[] = [];
  for (const key of ["and", "or", "not"] as const) {
    const list = (node as any)[key];
    if (list == null) continue;
    for (const child of Array.isArray(list) ? list : [list]) out.push(...unappliedFilterConditions(child));
  }
  return out;
}

/**
 * Escape a string for embedding inside double-quoted Obsidian filter literals.
 */
function escapeFilterLiteral(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function hostPropertyValue(hostRow: DatabaseRow | null | undefined, prop: string): unknown {
  if (!hostRow) return undefined;
  const bare = prop.replace(/^note\./, "");
  if (bare in hostRow) return hostRow[bare];
  if (`note.${bare}` in hostRow) return hostRow[`note.${bare}`];
  return databaseFilterValue(hostRow, bare);
}

function hostValueToString(val: unknown): string {
  if (val === undefined || val === null) return "";
  if (Array.isArray(val)) return val.map((v) => String(v ?? "")).filter(Boolean).join(",");
  return String(val);
}

const NEVER_MATCH_FILTER = '__plainva_no_match__ == "__1__"';

/**
 * Resolve Obsidian inline-base `this.<prop>` expressions against the host
 * note's properties before running `queryDatabaseFiles`.
 *
 * Handles the common inline-base patterns:
 *  - `this.Paket` (truthy / non-empty check on host note)
 *  - `!this.Paket` (empty check on host note)
 *  - `Paket.toString().contains(this.Paket.toString())` (and `!` negated)
 *  - `contains(Paket, this.Paket)` (and `!` negated)
 *  - `Paket == this.Paket` / `Paket != this.Paket`
 */
export function resolveInlineBaseFilters(node: any, hostRow: DatabaseRow | null | undefined): any {
  if (typeof node === "string") {
    const trimmed = node.trim();

    // Standalone truthiness: `this.Prop` or `!this.Prop`
    const truthyMatch = trimmed.match(/^(!?)this\.([\w.\-\u00C0-\u024F]+)$/);
    if (truthyMatch) {
      const negated = truthyMatch[1] === "!";
      const val = hostPropertyValue(hostRow, truthyMatch[2]);
      const ok = !isEmptyValue(val) && val !== false;
      const matched = negated ? !ok : ok;
      // Matched -> drop (always true), unmatched -> impossible predicate.
      return matched ? null : NEVER_MATCH_FILTER;
    }

    // `Col.toString().contains(this.Prop.toString())` (optional `!` and optional `.toString()`)
    const methodThisContains = trimmed.match(/^(!?)([\w.\-\u00C0-\u024F]+)(?:\.toString\(\))?\.contains\(this\.([\w.\-\u00C0-\u024F]+)(?:\.toString\(\))?\)$/);
    if (methodThisContains) {
      const negated = methodThisContains[1] === "!";
      const col = methodThisContains[2];
      const hostStr = hostValueToString(hostPropertyValue(hostRow, methodThisContains[3]));
      if (!hostStr) return negated ? null : NEVER_MATCH_FILTER;
      return `${negated ? "!" : ""}contains(${col}, "${escapeFilterLiteral(hostStr)}")`;
    }

    // `contains(Col, this.Prop)` (optional `!` and optional `.toString()`)
    const fnThisContains = trimmed.match(/^(!?)contains\((.+?),\s*this\.([\w.\-\u00C0-\u024F]+)(?:\.toString\(\))?\)$/);
    if (fnThisContains) {
      const negated = fnThisContains[1] === "!";
      const col = fnThisContains[2].trim();
      const hostStr = hostValueToString(hostPropertyValue(hostRow, fnThisContains[3]));
      if (!hostStr) return negated ? null : NEVER_MATCH_FILTER;
      return `${negated ? "!" : ""}contains(${col}, "${escapeFilterLiteral(hostStr)}")`;
    }

    // `Col == this.Prop` / `Col != this.Prop`
    const cmpThis = trimmed.match(/^([\w.\-\u00C0-\u024F]+)(?:\.toString\(\))?\s*(==|!=|>=|<=|>|<)\s*this\.([\w.\-\u00C0-\u024F]+)(?:\.toString\(\))?$/);
    if (cmpThis) {
      const col = cmpThis[1];
      const op = cmpThis[2];
      const hostStr = hostValueToString(hostPropertyValue(hostRow, cmpThis[3]));
      return `${col} ${op} "${escapeFilterLiteral(hostStr)}"`;
    }

    return node;
  }

  if (!node || typeof node !== "object" || Array.isArray(node)) return node;
  const out: Record<string, any> = {};
  for (const key of Object.keys(node)) {
    if (key === "and" || key === "or" || key === "not") {
      const raw = node[key];
      const list = Array.isArray(raw) ? raw : [raw];
      const resolved = list
        .map((child) => resolveInlineBaseFilters(child, hostRow))
        .filter((child) => child !== null && child !== undefined);
      if (resolved.length > 0) out[key] = resolved;
    } else {
      out[key] = node[key];
    }
  }
  return out;
}

export interface SortRule {
  property: string;
  direction: "ASC" | "DESC";
}

/** Normalize the view's raw sort array (property/field, note. prefixes) to SortRule[]. */
export function normalizeSortRules(raw: any): SortRule[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((s: any) => s && typeof s === "object" && (s.property ?? s.field))
    .map((s: any) => ({
      property: String(s.property ?? s.field),
      direction: String(s.direction ?? "ASC").toUpperCase() === "DESC" ? "DESC" : "ASC",
    }));
}

/**
 * Stable multi-rule sort over the result rows (all rules apply, first rule has
 * the highest priority; missing values sort last regardless of direction).
 */
export function applySortRules(rows: DatabaseRow[], rules: SortRule[]): DatabaseRow[] {
  if (rules.length === 0) return rows;
  const compare = (a: DatabaseRow, b: DatabaseRow): number => {
    for (const rule of rules) {
      const key = rule.property.replace(/^note\./, "");
      const va = rowValue(a, key);
      const vb = rowValue(b, key);
      const aMissing = va === undefined || va === null || va === "";
      const bMissing = vb === undefined || vb === null || vb === "";
      if (aMissing && bMissing) continue;
      if (aMissing) return 1;
      if (bMissing) return -1;
      let c: number;
      if (typeof va === "number" && typeof vb === "number") c = va === vb ? 0 : va < vb ? -1 : 1;
      else c = String(va) === String(vb) ? 0 : String(va) < String(vb) ? -1 : 1;
      if (c !== 0) return rule.direction === "ASC" ? c : -c;
    }
    return 0;
  };
  // Array.prototype.sort is stable per spec; a decorated index keeps that explicit.
  return rows
    .map((row, i) => ({ row, i }))
    .sort((x, y) => compare(x.row, y.row) || x.i - y.i)
    .map((x) => x.row);
}
