import {
  baseByRef,
  createDeletionMemberLookup,
  isBasePath,
  loadBaseInfos,
  normBasePath,
  type BaseDataDeps,
  type BaseInfo,
} from "./baseMembership";

export type { IncomingRelationRef } from "./baseMembership";
export { isBasePath } from "./baseMembership";
import { noteDisplayName } from "../lib/noteTitle";
import { stripPropertyFilters } from "./filterExpr";
import { isWholeVaultFolder, parseDatabaseSourceFilter, unappliedFilterConditions } from "@plainva/core";

/**
 * Cascade-deletion plan (plan Kaskadenloeschung 2026-07-19): one precomputed
 * "deletion plan" feeds ONE dialog that shows what hangs off a delete —
 * elements assigned via relations (recursively, across bases), the rows of a
 * deleted `.base`, and linked databases with their own two-step card.
 *
 * Semantics (maintainer-approved):
 *  - "Assigned" = an incoming FRONTMATTER property link (`links.property_key`);
 *    body links never count and are never touched.
 *  - The cascade walks incoming property links level by level (cycle-safe,
 *    across database boundaries). Depth 1 = directly assigned, >1 = sub-element.
 *  - "Shared" elements — the SAME property also points at a target that is NOT
 *    part of the deletion — are excluded by default (badge in the dialog).
 *  - Base membership = the data source without per-view filters
 *    (`stripPropertyFilters`); rows that are also members of ANOTHER base are
 *    excluded by default. The rows of a deleted base start CHECKED only when
 *    that membership is exact and narrows the vault (`membershipNarrowsVault`);
 *    otherwise the group starts unchecked and only the `.base` file goes.
 *  - Linked databases (relation columns targeting a deleted base, or reverse
 *    columns of it) get their own named card with two steps: assigned elements
 *    only, or the whole database (file + every member). Both default OFF.
 *
 * Everything here is pure/injected (DeletionPlanDeps) so desktop and mobile
 * share one implementation and the unit suite runs on fake deps.
 */

/** The data surface a plan needs — shared with the note database context. */
export type DeletionPlanDeps = BaseDataDeps;

export interface CascadeElement {
  path: string;
  title: string;
  /** BFS depth: 1 = directly assigned to a primary target, >1 = sub-element. */
  depth: number;
  /** Property key through which the element entered the cascade. */
  viaKey: string;
  /** Display names of surviving targets the same key still points at ("shared"). */
  sharedWith: string[];
  /** Labels of OTHER bases this row also belongs to (base-deletion case). */
  alsoMemberOf: string[];
}

export type CascadeGroupKind = "assigned" | "dbItems" | "linkedAssigned" | "linkedAll";

export interface CascadeGroup {
  kind: CascadeGroupKind;
  /** Base file path the group belongs to ("" for the generic assigned group). */
  basePath: string;
  /** Display label of that base (file stem; "" for the generic group). */
  baseLabel: string;
  items: CascadeElement[];
  /** linkedAssigned/linkedAll: total member count of the linked base. */
  baseTotal?: number;
  /** linkedAll only: the linked `.base` file itself (deleted with the group). */
  linkedBaseFile?: string;
  defaultChecked: boolean;
}

export interface IncomingEdge {
  source: string;
  target: string;
  propertyKey: string;
}

export interface DeletionPlan {
  primary: { path: string; title: string; kind: "note" | "base" }[];
  groups: CascadeGroup[];
  /** Every incoming property-link edge seen while planning — reference cleanup
   * derives from it AFTER the user's selection is known. */
  incomingEdges: IncomingEdge[];
  /** `.base` files among the primary targets (silent tidy-ups hook on these). */
  affectedBases: string[];
  /**
   * Notes in this plan that carry a `plainva.events` anchor — an entry that was
   * put in the calendar (S19). Plainva NEVER deletes someone's appointment as a
   * side effect of deleting a note: the dialog says the appointments stay, and
   * the host fills this so it can say it. Absent = nothing scheduled.
   */
  linkedEventPaths?: string[];
}

export interface CascadeSelection {
  /** groupId -> checked. Missing entries fall back to the group default. */
  groups: Record<string, boolean>;
  /** Per-element opt-out (starts with shared/multi-membership elements). */
  excluded: Set<string>;
  cleanupRefs: boolean;
}

const normPath = normBasePath;

/** A source condition string that the query applies AND that leaves part of the vault out. */
function isNarrowingSource(filter: unknown): boolean {
  if (typeof filter !== "string") return false;
  const source = parseDatabaseSourceFilter(filter);
  if (!source) return false;
  return source.kind === "tag" || !isWholeVaultFolder(source.value);
}

/**
 * True when a filter node is something other than a condition string or an
 * and/or/not group of them (e.g. a legacy `{ field, value }` object): the
 * evaluator treats it as neutral and the membership strips it, so the file
 * says more than the membership follows.
 */
function hasForeignNode(node: unknown): boolean {
  if (typeof node === "string") return false;
  if (!node || typeof node !== "object" || Array.isArray(node)) return true;
  const keys = Object.keys(node);
  if (keys.length === 0 || keys.some((k) => k !== "and" && k !== "or" && k !== "not")) return true;
  for (const key of keys) {
    const list: unknown = (node as Record<string, unknown>)[key];
    if (list == null) continue;
    for (const child of Array.isArray(list) ? list : [list]) if (hasForeignNode(child)) return true;
  }
  return false;
}

/**
 * True when a source condition (folder or tag form) sits anywhere inside a
 * filter node. `stripPropertyFilters` drops every non-string entry, so a
 * source inside a nested group (under and/or/not) never reaches the
 * membership: the database shows less (or other notes) than the membership
 * would pre-select.
 */
function holdsSourceCondition(node: unknown): boolean {
  if (typeof node === "string") return parseDatabaseSourceFilter(node) !== null;
  if (!node || typeof node !== "object" || Array.isArray(node)) return false;
  for (const key of ["and", "or", "not"] as const) {
    const list: unknown = (node as Record<string, unknown>)[key];
    if (list == null) continue;
    for (const child of Array.isArray(list) ? list : [list]) if (holdsSourceCondition(child)) return true;
  }
  return false;
}

/**
 * True when the membership a base's rows come from (the source as
 * `createDeletionMemberLookup` queries it, after `stripPropertyFilters`) is exactly
 * what the file says AND leaves part of the vault out. Only then may the
 * base's own rows start checked in the deletion dialog.
 *
 * Anything else starts unchecked: no filters, only property filters, a folder
 * source over the whole vault, a form the query does not apply anywhere in the
 * tree (Obsidian's `file.inFolder("…")`, an expression, under `or` and `not`
 * too — being neutral, such a condition lets MORE notes in than the file
 * means), a `not` at the top or a filters value that is not an and/or object
 * (the query does not read those), a source condition inside a nested group
 * (the membership strips groups, so it would not follow it), or a config that
 * is not an object. A misread source must never put the whole vault up for
 * deletion by default.
 */
export function membershipNarrowsVault(config: unknown): boolean {
  if (!config || typeof config !== "object" || Array.isArray(config)) return false;
  const filters: unknown = (config as { filters?: unknown }).filters;
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) return false;
  // Every key the query reads is `and`/`or`; anything else would be ignored, not applied.
  for (const key of Object.keys(filters)) {
    if (key !== "and" && key !== "or") return false;
  }
  const and: unknown = (filters as { and?: unknown }).and;
  const or: unknown = (filters as { or?: unknown }).or;
  if ((and != null && !Array.isArray(and)) || (or != null && !Array.isArray(or))) return false;
  // Whole tree as written, before the property filters are stripped: a
  // condition the evaluator cannot apply means the file says something the
  // membership does not follow.
  if (unappliedFilterConditions(filters).length > 0 || hasForeignNode(filters)) return false;
  // Checked on the config as read (`parseBaseConfig` may lift a trailing
  // pure-source or-group to the top level, where it is applied).
  for (const list of [and, or]) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) if (typeof entry !== "string" && holdsSourceCondition(entry)) return false;
  }
  const stripped: any = stripPropertyFilters(config);
  const andList: unknown[] = Array.isArray(stripped?.filters?.and) ? stripped.filters.and : [];
  const orList: unknown[] = Array.isArray(stripped?.filters?.or) ? stripped.filters.or : [];
  if (andList.some(isNarrowingSource)) return true;
  return orList.length > 0 && orList.every(isNarrowingSource);
}


interface CascadeResult {
  /** path -> candidate (excluding the seeds themselves). */
  candidates: Map<string, { title: string; depth: number; viaKey: string }>;
  edges: IncomingEdge[];
}

/** Level-by-level BFS over incoming property links (cycle-safe, cross-base). */
async function computeCascade(deps: DeletionPlanDeps, seeds: string[]): Promise<CascadeResult> {
  const candidates = new Map<string, { title: string; depth: number; viaKey: string }>();
  const edges: IncomingEdge[] = [];
  const visited = new Set(seeds);
  let frontier = [...new Set(seeds)];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const map = await deps.getIncomingRelationRefs(frontier);
    const next: string[] = [];
    for (const target of frontier) {
      for (const ref of map.get(target) ?? []) {
        edges.push({ source: ref.path, target, propertyKey: ref.propertyKey });
        if (visited.has(ref.path)) continue;
        visited.add(ref.path);
        candidates.set(ref.path, { title: ref.title, depth, viaKey: ref.propertyKey });
        next.push(ref.path);
      }
    }
    frontier = next;
  }
  return { candidates, edges };
}

/**
 * Builds the deletion plan for a set of target files (notes and/or `.base`
 * files; folders are the caller's business and never reach the plan). Bulk
 * targets aggregate into one plan: one dbItems group per deleted base, one
 * assigned/linked group per source base.
 */
export async function buildDeletionPlan(deps: DeletionPlanDeps, targetPaths: string[]): Promise<DeletionPlan> {
  const targets = [...new Set(targetPaths.map(normPath))];
  const baseTargets = targets.filter(isBasePath);
  const noteTargets = targets.filter((p) => !isBasePath(p));

  const bases = baseTargets.length > 0 || noteTargets.length > 0 ? await loadBaseInfos(deps) : [];
  const membersOf = createDeletionMemberLookup(deps);

  const groups: CascadeGroup[] = [];
  const grouped = new Set<string>(); // every element lands in exactly one group
  const primary: DeletionPlan["primary"] = [];
  const deletedBaseInfos: BaseInfo[] = [];

  // 1. Primary card entries.
  for (const p of targets) {
    primary.push({ path: p, title: noteDisplayName(p), kind: isBasePath(p) ? "base" : "note" });
  }

  // 2. Own rows of each deleted base (membership without per-view filters).
  //    Rows that are also members of another (surviving) base are excluded by
  //    default — tag-source bases especially can span the whole vault.
  const seedSet = new Set<string>(noteTargets);
  for (const basePath of baseTargets) {
    const info = bases.find((b) => b.path === normPath(basePath));
    if (!info) continue;
    deletedBaseInfos.push(info);
    const { rows } = await membersOf(info);
    const items: CascadeElement[] = [];
    for (const row of rows) {
      if (grouped.has(row.path) || targets.includes(row.path)) continue;
      const alsoMemberOf: string[] = [];
      for (const other of bases) {
        if (other.path === info.path || baseTargets.some((bt) => normPath(bt) === other.path)) continue;
        if ((await membersOf(other)).set.has(row.path)) alsoMemberOf.push(other.label);
      }
      items.push({ path: row.path, title: row.title, depth: 0, viaKey: "", sharedWith: [], alsoMemberOf });
      grouped.add(row.path);
      seedSet.add(row.path);
    }
    groups.push({
      kind: "dbItems",
      basePath: info.path,
      baseLabel: info.label,
      items,
      // Pre-checked only for an exact source that narrows the vault: a source
      // the query does not read (or none) makes every note a "row".
      defaultChecked: membershipNarrowsVault(info.config),
    });
  }

  // 3. Cascade over incoming property links from every note that would go
  //    (explicit note targets + the deleted bases' rows).
  const { candidates, edges } = await computeCascade(deps, [...seedSet]);

  // "Shared" detection: the same property still points at a surviving target.
  const potentialDeletes = new Set<string>([...seedSet, ...targets, ...candidates.keys()]);
  const elementFor = async (path: string, c: { title: string; depth: number; viaKey: string }): Promise<CascadeElement> => {
    let sharedWith: string[];
    try {
      const outgoing = await deps.getOutgoingRelationTargets(path, c.viaKey);
      sharedWith = outgoing.filter((t) => !potentialDeletes.has(normPath(t))).map((t) => noteDisplayName(t));
    } catch {
      sharedWith = [];
    }
    return { path, title: c.title, depth: c.depth, viaKey: c.viaKey, sharedWith, alsoMemberOf: [] };
  };

  // 4. Group the candidates by their owning base: the base that declares the
  //    column they entered through AND counts them as a member. Falls back to
  //    one generic "assigned" group.
  const byGroup = new Map<string, { base: BaseInfo | null; items: CascadeElement[] }>();
  for (const [path, c] of candidates) {
    if (grouped.has(path)) continue;
    let owner: BaseInfo | null = null;
    for (const b of bases) {
      if (!b.columnKeys.has(c.viaKey)) continue;
      if ((await membersOf(b)).set.has(path)) {
        owner = b;
        break;
      }
    }
    const key = owner ? owner.path : "";
    const bucket = byGroup.get(key) ?? { base: owner, items: [] };
    bucket.items.push(await elementFor(path, c));
    byGroup.set(key, bucket);
    grouped.add(path);
  }

  const linkedBaseGroups = new Map<string, CascadeGroup>();
  for (const [key, bucket] of byGroup) {
    bucket.items.sort((a, b) => a.depth - b.depth || a.title.localeCompare(b.title));
    const isLinkedToDeletedBase =
      baseTargets.length > 0 && bucket.base !== null && !baseTargets.some((bt) => normPath(bt) === bucket.base?.path);
    const group: CascadeGroup = {
      kind: isLinkedToDeletedBase ? "linkedAssigned" : "assigned",
      basePath: key,
      baseLabel: bucket.base?.label ?? "",
      items: bucket.items,
      baseTotal: bucket.base ? (await membersOf(bucket.base)).set.size : undefined,
      // Element case: directly assigned elements are pre-checked (the question
      // the dialog asks); anything belonging to a LINKED base defaults OFF.
      defaultChecked: !isLinkedToDeletedBase,
    };
    groups.push(group);
    if (isLinkedToDeletedBase && bucket.base) linkedBaseGroups.set(bucket.base.path, group);
  }

  // 5. Whole-database step for every base linked to a deleted base (relation
  //    columns targeting it, or reverse columns of it) — default OFF, explicit.
  if (deletedBaseInfos.length > 0) {
    const linked = new Map<string, BaseInfo>();
    for (const b of bases) {
      if (deletedBaseInfos.some((d) => d.path === b.path)) continue;
      const pointsAtDeleted = b.relations.some((r) => {
        const target = baseByRef(bases, r.relationBase);
        return target != null && deletedBaseInfos.some((d) => d.path === target.path);
      });
      const reverseOfDeleted = deletedBaseInfos.some((d) =>
        d.reverseTargets.some((ref) => baseByRef(bases, ref)?.path === b.path)
      );
      const deletedReversesToMe = b.reverseTargets.some((ref) => {
        const target = baseByRef(bases, ref);
        return target != null && deletedBaseInfos.some((d) => d.path === target.path);
      });
      if (pointsAtDeleted || reverseOfDeleted || deletedReversesToMe) linked.set(b.path, b);
    }
    for (const b of linked.values()) {
      const { rows, set } = await membersOf(b);
      const items: CascadeElement[] = [];
      for (const row of rows) {
        if (grouped.has(row.path) || targets.includes(row.path)) continue;
        items.push({ path: row.path, title: row.title, depth: 0, viaKey: "", sharedWith: [], alsoMemberOf: [] });
        grouped.add(row.path);
      }
      if (!linkedBaseGroups.has(b.path)) {
        // No assigned elements — still offer the two-step card (step 1 empty).
        linkedBaseGroups.set(b.path, {
          kind: "linkedAssigned",
          basePath: b.path,
          baseLabel: b.label,
          items: [],
          baseTotal: set.size,
          defaultChecked: false,
        });
        groups.push(linkedBaseGroups.get(b.path)!);
      }
      groups.push({
        kind: "linkedAll",
        basePath: b.path,
        baseLabel: b.label,
        items,
        baseTotal: set.size,
        linkedBaseFile: b.path,
        defaultChecked: false,
      });
    }
  }

  // Stable order: dbItems first, then assigned, then linked pairs by label.
  const rank: Record<CascadeGroupKind, number> = { dbItems: 0, assigned: 1, linkedAssigned: 2, linkedAll: 3 };
  groups.sort((a, b) => rank[a.kind] - rank[b.kind] || a.baseLabel.localeCompare(b.baseLabel));

  return { primary, groups, incomingEdges: edges, affectedBases: baseTargets.map(normPath) };
}

export function groupId(group: Pick<CascadeGroup, "kind" | "basePath">): string {
  return `${group.kind}\n${group.basePath}`;
}

/** Initial dialog selection: group defaults + shared/multi-membership opt-outs. */
export function initialSelection(plan: DeletionPlan): CascadeSelection {
  const groups: Record<string, boolean> = {};
  const excluded = new Set<string>();
  for (const g of plan.groups) {
    groups[groupId(g)] = g.defaultChecked;
    for (const item of g.items) {
      if (item.sharedWith.length > 0 || item.alsoMemberOf.length > 0) excluded.add(item.path);
    }
  }
  return { groups, excluded, cleanupRefs: true };
}

/** linkedAll implies linkedAssigned of the same base (step 2 covers step 1). */
export function effectiveGroupChecked(plan: DeletionPlan, sel: CascadeSelection, group: CascadeGroup): boolean {
  const own = sel.groups[groupId(group)] ?? group.defaultChecked;
  if (own) return true;
  if (group.kind === "linkedAssigned") {
    const all = plan.groups.find((g) => g.kind === "linkedAll" && g.basePath === group.basePath);
    if (all) return sel.groups[groupId(all)] ?? all.defaultChecked;
  }
  return false;
}

/** The final set of file paths the current selection would delete. */
export function selectedPaths(plan: DeletionPlan, sel: CascadeSelection): string[] {
  const out = new Set<string>(plan.primary.map((p) => p.path));
  for (const g of plan.groups) {
    if (!effectiveGroupChecked(plan, sel, g)) continue;
    for (const item of g.items) {
      if (!sel.excluded.has(item.path)) out.add(item.path);
    }
    if (g.kind === "linkedAll" && g.linkedBaseFile) out.add(g.linkedBaseFile);
  }
  return [...out];
}

/** Property references from SURVIVING notes onto deleted paths (cleanup set). */
export function cleanupRefsFor(plan: DeletionPlan, selected: ReadonlySet<string>): IncomingEdge[] {
  const seen = new Set<string>();
  const out: IncomingEdge[] = [];
  for (const e of plan.incomingEdges) {
    if (!selected.has(e.target) || selected.has(e.source)) continue;
    const key = `${e.source}\n${e.propertyKey}\n${e.target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(e);
  }
  return out;
}

/**
 * True when the delete deserves the cascade dialog: anything would cascade or
 * a linked database exists. Plain notes without incoming relations (and bases
 * without rows/links) keep the existing slim confirmation flow.
 */
export function planNeedsDialog(plan: DeletionPlan): boolean {
  return plan.groups.some((g) => g.items.length > 0 || g.kind === "linkedAll");
}
