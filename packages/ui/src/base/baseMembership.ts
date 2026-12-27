import { parseBaseConfig } from "./baseFormat";
import { stripPropertyFilters } from "./filterExpr";
import { noteDisplayName } from "../lib/noteTitle";

/**
 * Which notes belong to which `.base`, and how the bases relate to each other.
 *
 * Extracted from `deletionPlan.ts` (2026-07-25) because the note's database
 * context (plan P4) needs exactly the same answers: membership is the data
 * source WITHOUT the per-view filters — a note is a member of the database, not
 * of one of its views — and the relation/reverse columns are what tie two
 * databases together. Sharing the implementation keeps the two features from
 * drifting into two different notions of "belongs to".
 */

export interface IncomingRelationRef {
  path: string;
  title: string;
  propertyKey: string;
}

export interface BaseDataDeps {
  /** Incoming frontmatter-property links for the given targets (any key). */
  getIncomingRelationRefs(targetPaths: string[]): Promise<Map<string, IncomingRelationRef[]>>;
  /** Resolved outgoing targets of one property on one note (link index order). */
  getOutgoingRelationTargets(sourcePath: string, propertyKey: string): Promise<string[]>;
  /**
   * Base-view query (the shells pass VaultQueryService.queryDatabaseFiles
   * THROUGH — rows keep their `file.*` fields and property values). Membership
   * reads only path and title; the entry inspector needs the values, so a
   * shell must not normalize them away.
   */
  queryDatabaseFiles(config: unknown): Promise<Array<Record<string, unknown>>>;
  listBaseFilePaths(): Promise<string[]>;
  readTextFile(path: string): Promise<string>;
}

export interface BaseInfo {
  path: string;
  label: string;
  config: unknown;
  /** Every declared column key (typed or not) — used to group candidates. */
  columnKeys: Set<string>;
  /** Owning relation columns: key + raw relationBase reference (may be bare). */
  relations: { key: string; relationBase: string | null }[];
  /** Raw base references my computed reverse columns point at. */
  reverseTargets: string[];
  /**
   * Per-view "sub-items" property, i.e. the owning column of the SELF relation
   * that builds the parent/child tree. First view that declares one wins — the
   * hierarchy is a property of the database, not of a view.
   */
  subItemsProperty: string | null;
  /** View names in file order (for "belongs to X, view Y"). */
  viewNames: string[];
}

export function normBasePath(p: unknown): string {
  return String(p ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
}

export function isBasePath(path: string): boolean {
  return /\.base$/i.test(path);
}

export function baseLabelOf(path: string): string {
  return (path.split(/[/\\]/).pop() ?? path).replace(/\.base$/i, "");
}

export async function loadBaseInfos(deps: BaseDataDeps): Promise<BaseInfo[]> {
  const out: BaseInfo[] = [];
  for (const path of await deps.listBaseFilePaths()) {
    try {
      const config = parseBaseConfig(await deps.readTextFile(path));
      const columns = config.columns ?? {};
      const relations: BaseInfo["relations"] = [];
      const reverseTargets: string[] = [];
      for (const [key, col] of Object.entries(columns)) {
        if (!col || typeof col !== "object") continue;
        if (col.input === "relation" || col.relationBase) {
          relations.push({ key, relationBase: typeof col.relationBase === "string" ? col.relationBase : null });
        }
        if (col.reverseOf && typeof col.reverseOf.base === "string") {
          reverseTargets.push(col.reverseOf.base);
        }
      }
      const views = Array.isArray(config.views) ? config.views : [];
      const subItemsProperty =
        views.map((v) => (typeof v?.subItemsProperty === "string" ? v.subItemsProperty : "")).find(Boolean) || null;
      out.push({
        path: normBasePath(path),
        label: baseLabelOf(path),
        config,
        columnKeys: new Set(Object.keys(columns)),
        relations,
        reverseTargets,
        subItemsProperty,
        viewNames: views.map((v) => String(v?.name ?? "")).filter(Boolean),
      });
    } catch {
      /* unparseable base: it cannot contribute anything */
    }
  }
  return out;
}

/** Resolves a raw base reference (bare name or path) against the loaded bases. */
export function baseByRef(bases: BaseInfo[], ref: string | null): BaseInfo | null {
  if (!ref) return null;
  const norm = normBasePath(ref).toLowerCase();
  const bare = norm.replace(/\.base$/i, "");
  for (const b of bases) {
    const p = b.path.toLowerCase();
    if (p === norm || p === `${norm}.base`) return b;
    if (b.label.toLowerCase() === bare && !bare.includes("/")) return b;
  }
  return null;
}

export interface BaseMembers {
  set: Set<string>;
  rows: Array<{ path: string; title: string }>;
}

/** Answers whether a note is a member of a base, and which notes are, once per base. */
export type MemberLookup = (base: BaseInfo) => Promise<BaseMembers>;

/** The query a membership runs: the data source without the views' property filters. */
function databaseScope(config: unknown): unknown {
  return stripPropertyFilters(config);
}

/** A cached lookup that runs the query `scopeOf` makes of each base. */
function memberLookup(deps: BaseDataDeps, scopeOf: (config: unknown) => unknown): MemberLookup {
  const cache = new Map<string, BaseMembers>();
  return async (base: BaseInfo) => {
    const cached = cache.get(base.path);
    if (cached) return cached;
    let rows: Array<{ path: string; title: string }>;
    try {
      rows = (await deps.queryDatabaseFiles(scopeOf(base.config))).map((r) => {
        const path = normBasePath(r["file.path"] ?? r.path);
        const title = r["file.name"] ?? r.title;
        return { path, title: (title == null ? "" : String(title)) || noteDisplayName(path) };
      });
    } catch {
      rows = [];
    }
    const entry: BaseMembers = { set: new Set(rows.map((r) => r.path)), rows };
    cache.set(base.path, entry);
    return entry;
  };
}

/**
 * Which notes a cascade deletion counts as a database's own rows (and where
 * else a row is a member): the data source WITHOUT the per-view property
 * filters — a note belongs to the DATABASE, not to whichever view happens to
 * show it. This is what decides what may be deleted along with a database;
 * the note's database bar has its own lookup (`createDisplayMemberLookup`),
 * so a change to what the bar shows never changes what is deleted (R16).
 */
export function createDeletionMemberLookup(deps: BaseDataDeps): MemberLookup {
  return memberLookup(deps, databaseScope);
}

function hasAnyFilter(node: unknown): boolean {
  if (typeof node === "string") return node.trim().length > 0;
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  for (const key of ["and", "or", "not"] as const) {
    const val = (node as Record<string, unknown>)[key];
    if (Array.isArray(val) && val.some(hasAnyFilter)) return true;
    if (typeof val === "string" && val.trim().length > 0) return true;
    if (val && typeof val === "object" && hasAnyFilter(val)) return true;
  }
  return false;
}

/**
 * Which databases a note is shown as a member of: the note's database bar
 * and section (`buildNoteDatabaseContext`) and the database that governs a
 * note's properties on the phone.
 *
 * Unlike `createDeletionMemberLookup`, this keeps ALL top-level filters
 * (including property filters and `file.inFolder(...)`) and excludes bases
 * with no filters at all — so a note only shows databases whose rules it
 * actually matches.
 */
export function createDisplayMemberLookup(deps: BaseDataDeps): MemberLookup {
  const cache = new Map<string, BaseMembers>();
  return async (base: BaseInfo) => {
    const cached = cache.get(base.path);
    if (cached) return cached;
    const cfg = base.config as { filters?: unknown } | null;
    if (!hasAnyFilter(cfg?.filters)) {
      const empty: BaseMembers = { set: new Set(), rows: [] };
      cache.set(base.path, empty);
      return empty;
    }
    let rows: Array<{ path: string; title: string }>;
    try {
      rows = (await deps.queryDatabaseFiles(base.config)).map((r) => {
        const path = normBasePath(r["file.path"] ?? r.path);
        const title = r["file.name"] ?? r.title;
        return { path, title: (title == null ? "" : String(title)) || noteDisplayName(path) };
      });
    } catch {
      rows = [];
    }
    const entry: BaseMembers = { set: new Set(rows.map((r) => r.path)), rows };
    cache.set(base.path, entry);
    return entry;
  };
}
