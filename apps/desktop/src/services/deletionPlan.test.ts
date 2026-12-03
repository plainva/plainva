import { describe, it, expect } from "vitest";
import {
  buildDeletionPlan,
  cleanupRefsFor,
  effectiveGroupChecked,
  groupId,
  initialSelection,
  planNeedsDialog,
  selectedPaths,
  serializeBaseConfig,
  type DeletionPlanDeps,
} from "@plainva/ui";

/**
 * Cascade deletion plan kernel (plan Kaskadenloeschung P1): BFS over incoming
 * property links, shared/multi-membership defaults, linked-database two-step
 * groups. Runs on fake deps; `.base` configs go through the REAL
 * serialize/parse roundtrip so the column contract stays honest.
 */

interface Edge {
  source: string;
  title?: string;
  target: string;
  key: string;
}

function makeDeps(opts: {
  bases: Record<string, unknown>; // path -> in-memory config (serialized on read)
  membersByFolder: Record<string, Array<{ path: string; title?: string }>>;
  edges: Edge[];
  outgoing?: Record<string, string[]>; // `${source} ${key}` -> resolved targets
}): DeletionPlanDeps {
  return {
    async getIncomingRelationRefs(targetPaths) {
      const map = new Map<string, { path: string; title: string; propertyKey: string }[]>();
      for (const t of targetPaths) {
        const refs = opts.edges
          .filter((e) => e.target === t)
          .map((e) => ({ path: e.source, title: e.title ?? e.source, propertyKey: e.key }));
        if (refs.length > 0) map.set(t, refs);
      }
      return map;
    },
    async getOutgoingRelationTargets(sourcePath, propertyKey) {
      return opts.outgoing?.[`${sourcePath} ${propertyKey}`] ?? [];
    },
    async queryDatabaseFiles(config: any) {
      const clause: unknown = config?.filters?.and?.[0];
      const m = typeof clause === "string" ? clause.match(/file\.folder\s*==\s*"([^"]+)"/) : null;
      return m ? (opts.membersByFolder[m[1]] ?? []) : [];
    },
    async listBaseFilePaths() {
      return Object.keys(opts.bases);
    },
    async readTextFile(path) {
      const cfg = opts.bases[path];
      if (!cfg) throw new Error(`no base at ${path}`);
      return serializeBaseConfig(cfg);
    },
  };
}

const projectsBase = {
  columns: { status: { input: "select" } },
  views: [{ type: "table", name: "Alle" }],
  filters: { and: ['file.folder == "Projekte"'] },
};

const tasksBase = {
  columns: {
    projekt: { input: "relation", relationBase: "Projekte.base" },
    parent: { input: "relation", relationBase: "Aufgaben.base" },
  },
  views: [{ type: "table", name: "Alle" }],
  filters: { and: ['file.folder == "Aufgaben"'] },
};

describe("buildDeletionPlan — element case", () => {
  const deps = makeDeps({
    bases: { "Projekte.base": projectsBase, "Aufgaben.base": tasksBase },
    membersByFolder: {
      Projekte: [{ path: "Projekte/A.md", title: "A" }, { path: "Projekte/B.md", title: "B" }],
      Aufgaben: [
        { path: "Aufgaben/T1.md", title: "T1" },
        { path: "Aufgaben/T2.md", title: "T2" },
        { path: "Aufgaben/U1.md", title: "U1" },
      ],
    },
    edges: [
      { source: "Aufgaben/T1.md", title: "T1", target: "Projekte/A.md", key: "projekt" },
      { source: "Aufgaben/T2.md", title: "T2", target: "Projekte/A.md", key: "projekt" },
      { source: "Aufgaben/U1.md", title: "U1", target: "Aufgaben/T1.md", key: "parent" },
    ],
    outgoing: {
      "Aufgaben/T1.md projekt": ["Projekte/A.md"],
      "Aufgaben/T2.md projekt": ["Projekte/A.md", "Projekte/B.md"], // shared with B
      "Aufgaben/U1.md parent": ["Aufgaben/T1.md"],
    },
  });

  it("collects assigned elements recursively, grouped by their owning base", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte/A.md"]);
    expect(plan.primary).toEqual([{ path: "Projekte/A.md", title: "A", kind: "note" }]);
    expect(plan.groups).toHaveLength(1);
    const g = plan.groups[0];
    expect(g.kind).toBe("assigned");
    expect(g.baseLabel).toBe("Aufgaben");
    expect(g.defaultChecked).toBe(true);
    expect(g.items.map((i) => [i.path, i.depth])).toEqual([
      ["Aufgaben/T1.md", 1],
      ["Aufgaben/T2.md", 1],
      ["Aufgaben/U1.md", 2],
    ]);
    expect(planNeedsDialog(plan)).toBe(true);
  });

  it("marks shared elements (same key still points at a survivor) and excludes them initially", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte/A.md"]);
    const items = plan.groups[0].items;
    expect(items.find((i) => i.path === "Aufgaben/T2.md")?.sharedWith).toEqual(["B"]);
    expect(items.find((i) => i.path === "Aufgaben/T1.md")?.sharedWith).toEqual([]);

    const sel = initialSelection(plan);
    expect(sel.excluded.has("Aufgaben/T2.md")).toBe(true);
    const paths = selectedPaths(plan, sel);
    expect(paths.sort()).toEqual(["Aufgaben/T1.md", "Aufgaben/U1.md", "Projekte/A.md"]);
  });

  it("derives cleanup refs from surviving sources onto deleted targets", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte/A.md"]);
    const sel = initialSelection(plan);
    const refs = cleanupRefsFor(plan, new Set(selectedPaths(plan, sel)));
    // T2 survives (shared) but points at deleted A -> exactly one cleanup ref.
    expect(refs).toEqual([{ source: "Aufgaben/T2.md", target: "Projekte/A.md", propertyKey: "projekt" }]);
  });

  it("survives relation cycles", async () => {
    const cyclic = makeDeps({
      bases: { "Aufgaben.base": tasksBase },
      membersByFolder: { Aufgaben: [{ path: "Aufgaben/X.md" }, { path: "Aufgaben/Y.md" }] },
      edges: [
        { source: "Aufgaben/Y.md", target: "Aufgaben/X.md", key: "parent" },
        { source: "Aufgaben/X.md", target: "Aufgaben/Y.md", key: "parent" },
      ],
    });
    const plan = await buildDeletionPlan(cyclic, ["Aufgaben/X.md"]);
    expect(plan.groups[0].items.map((i) => i.path)).toEqual(["Aufgaben/Y.md"]);
  });

  it("keeps plain notes without incoming relations on the slim flow", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte/B.md"]);
    expect(plan.groups).toEqual([]);
    expect(planNeedsDialog(plan)).toBe(false);
  });
});

describe("buildDeletionPlan — base case", () => {
  const deps = makeDeps({
    bases: { "Projekte.base": projectsBase, "Aufgaben.base": tasksBase },
    membersByFolder: {
      Projekte: [{ path: "Projekte/P1.md", title: "P1" }, { path: "Projekte/P2.md", title: "P2" }],
      Aufgaben: [{ path: "Aufgaben/T1.md", title: "T1" }, { path: "Aufgaben/T3.md", title: "T3" }],
    },
    edges: [{ source: "Aufgaben/T1.md", title: "T1", target: "Projekte/P1.md", key: "projekt" }],
    outgoing: { "Aufgaben/T1.md projekt": ["Projekte/P1.md"] },
  });

  it("offers own rows (checked) plus a two-step card per linked base (both off)", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte.base"]);
    expect(plan.primary).toEqual([{ path: "Projekte.base", title: "Projekte", kind: "base" }]);
    expect(plan.affectedBases).toEqual(["Projekte.base"]);

    const kinds = plan.groups.map((g) => g.kind);
    expect(kinds).toEqual(["dbItems", "linkedAssigned", "linkedAll"]);

    const [db, linkedAssigned, linkedAll] = plan.groups;
    expect(db.items.map((i) => i.path)).toEqual(["Projekte/P1.md", "Projekte/P2.md"]);
    expect(db.defaultChecked).toBe(true);

    expect(linkedAssigned.baseLabel).toBe("Aufgaben");
    expect(linkedAssigned.defaultChecked).toBe(false);
    expect(linkedAssigned.items.map((i) => i.path)).toEqual(["Aufgaben/T1.md"]);
    expect(linkedAssigned.baseTotal).toBe(2);

    expect(linkedAll.linkedBaseFile).toBe("Aufgaben.base");
    expect(linkedAll.items.map((i) => i.path)).toEqual(["Aufgaben/T3.md"]);
    expect(linkedAll.defaultChecked).toBe(false);
  });

  it("selects step-wise: default keeps the linked base untouched; step 2 implies step 1", async () => {
    const plan = await buildDeletionPlan(deps, ["Projekte.base"]);
    const sel = initialSelection(plan);
    expect(selectedPaths(plan, sel).sort()).toEqual(["Projekte.base", "Projekte/P1.md", "Projekte/P2.md"]);

    const linkedAssigned = plan.groups.find((g) => g.kind === "linkedAssigned")!;
    const linkedAll = plan.groups.find((g) => g.kind === "linkedAll")!;
    expect(effectiveGroupChecked(plan, sel, linkedAssigned)).toBe(false);

    sel.groups[groupId(linkedAll)] = true;
    expect(effectiveGroupChecked(plan, sel, linkedAssigned)).toBe(true);
    expect(selectedPaths(plan, sel).sort()).toEqual([
      "Aufgaben.base",
      "Aufgaben/T1.md",
      "Aufgaben/T3.md",
      "Projekte.base",
      "Projekte/P1.md",
      "Projekte/P2.md",
    ]);
  });

  it("excludes rows that are also members of another base by default", async () => {
    const overlapping = makeDeps({
      bases: {
        "Projekte.base": projectsBase,
        "Archiv.base": {
          columns: {},
          views: [{ type: "table", name: "Alle" }],
          filters: { and: ['file.folder == "Projekte"'] }, // same folder → full overlap
        },
      },
      membersByFolder: { Projekte: [{ path: "Projekte/P1.md", title: "P1" }] },
      edges: [],
    });
    const plan = await buildDeletionPlan(overlapping, ["Projekte.base"]);
    const db = plan.groups.find((g) => g.kind === "dbItems")!;
    expect(db.items[0].alsoMemberOf).toEqual(["Archiv"]);
    const sel = initialSelection(plan);
    expect(sel.excluded.has("Projekte/P1.md")).toBe(true);
    expect(selectedPaths(plan, sel)).toEqual(["Projekte.base"]);
  });

  it("still shows the dialog for a linked base without assigned elements", async () => {
    const noEdges = makeDeps({
      bases: { "Projekte.base": projectsBase, "Aufgaben.base": tasksBase },
      membersByFolder: { Projekte: [], Aufgaben: [] },
      edges: [],
    });
    const plan = await buildDeletionPlan(noEdges, ["Projekte.base"]);
    expect(plan.groups.some((g) => g.kind === "linkedAll")).toBe(true);
    expect(planNeedsDialog(plan)).toBe(true);
  });
});

/**
 * Safety net (2026-12-03): the rows of a deleted base start checked only when
 * the base's membership is exact and narrows the vault. A source the query
 * does not apply (Obsidian's `file.inFolder("…")`) is neutral, so the
 * membership is the whole vault — pre-checking it would put every note up for
 * deletion by default.
 */
describe("buildDeletionPlan — rows of a deleted base start checked only for an exact, narrowing source", () => {
  const vault = [
    { path: "Projekte/P1.md", tags: ["x"] },
    { path: "Projekte/P2.md", tags: [] as string[] },
    { path: "Journal/J1.md", tags: ["x"] },
    { path: "Inbox.md", tags: [] as string[] },
  ];

  /** Applies the source conditions the way the query does: and-list all, or-list any, other strings neutral. */
  function sourceHolds(filter: unknown, note: { path: string; tags: string[] }): boolean | null {
    if (typeof filter !== "string") return null;
    const folder = filter.match(/^file\.folder\s*==\s*"([^"]*)"$/);
    if (folder) return folder[1] === "" || folder[1] === "/" || note.path.startsWith(`${folder[1]}/`);
    const tag = filter.match(/^file\.hasTag\("#?([^"]*)"\)$/);
    if (tag) return note.tags.includes(tag[1]);
    return null;
  }

  /** `raw`: the file text as written (entries the serializer would drop, e.g. `null`, stay in it). */
  function depsFor(filters: unknown, opts: { raw?: string; notes?: typeof vault } = {}): DeletionPlanDeps {
    const config = { columns: {}, views: [{ type: "table", name: "Alle" }], ...(filters === undefined ? {} : { filters }) };
    const notes = opts.notes ?? vault;
    return {
      async getIncomingRelationRefs() {
        return new Map();
      },
      async getOutgoingRelationTargets() {
        return [];
      },
      async queryDatabaseFiles(cfg: any) {
        const and: unknown[] = Array.isArray(cfg?.filters?.and) ? cfg.filters.and : [];
        const or: unknown[] = Array.isArray(cfg?.filters?.or) ? cfg.filters.or : [];
        return notes
          .filter((n) => and.every((f) => sourceHolds(f, n) !== false))
          .filter((n) => {
            const applied = or.map((f) => sourceHolds(f, n)).filter((v): v is boolean => v !== null);
            return applied.length === 0 || applied.some(Boolean);
          })
          .map((n) => ({ "file.path": n.path, "file.name": n.path.split("/").pop()!.replace(/\.md$/, "") }));
      },
      async listBaseFilePaths() {
        return ["Db.base"];
      },
      async readTextFile() {
        return opts.raw ?? serializeBaseConfig(config);
      },
    };
  }

  async function verdict(filters: unknown, opts: { raw?: string; notes?: typeof vault } = {}) {
    const plan = await buildDeletionPlan(depsFor(filters, opts), ["Db.base"]);
    const db = plan.groups.find((g) => g.kind === "dbItems")!;
    const sel = initialSelection(plan);
    return {
      rows: db.items.map((i) => i.path).sort(),
      defaultChecked: db.defaultChecked,
      initiallyChecked: sel.groups[groupId(db)],
      selected: selectedPaths(plan, sel).sort(),
      needsDialog: planNeedsDialog(plan),
    };
  }

  const allNotes = vault.map((n) => n.path).sort();

  async function expectOff(filters: unknown, rows: string[] = allNotes, opts: { raw?: string; notes?: typeof vault } = {}) {
    const v = await verdict(filters, opts);
    expect(v.rows).toEqual(rows);
    expect(v.defaultChecked).toBe(false);
    expect(v.initiallyChecked).toBe(false);
    // Deleting with the pre-selection takes the `.base` file and nothing else.
    expect(v.selected).toEqual(["Db.base"]);
    // The rows are still offered: one checkmark deletes them on purpose.
    expect(v.needsDialog).toBe(rows.length > 0);
  }

  it("(a) Obsidian's file.inFolder: unchecked; without incoming links, deleting with the pre-selection takes only the .base", async () => {
    await expectOff({ and: ['file.inFolder("Projekte")'] });
  });

  it("(b) no filters at all: unchecked", async () => {
    await expectOff(undefined);
    await expectOff({});
  });

  it("(c) only a property filter: unchecked", async () => {
    await expectOff({ and: ['status == "done"'] });
  });

  it("(d) file.folder == X: checked as before", async () => {
    const v = await verdict({ and: ['file.folder == "Projekte"'] });
    expect(v.rows).toEqual(["Projekte/P1.md", "Projekte/P2.md"]);
    expect(v.defaultChecked).toBe(true);
    expect(v.initiallyChecked).toBe(true);
    expect(v.selected).toEqual(["Db.base", "Projekte/P1.md", "Projekte/P2.md"]);
  });

  it("(d') file.folder == X with a property filter beside it: checked, membership ignores the property", async () => {
    const v = await verdict({ and: ['file.folder == "Projekte"', 'status == "done"'] });
    expect(v.defaultChecked).toBe(true);
    expect(v.selected).toEqual(["Db.base", "Projekte/P1.md", "Projekte/P2.md"]);
  });

  it("(e) file.hasTag(x): checked as before", async () => {
    const v = await verdict({ and: ['file.hasTag("x")'] });
    expect(v.rows).toEqual(["Journal/J1.md", "Projekte/P1.md"]);
    expect(v.defaultChecked).toBe(true);
    expect(v.initiallyChecked).toBe(true);
    expect(v.selected).toEqual(["Db.base", "Journal/J1.md", "Projekte/P1.md"]);
  });

  it("(e') an or-list of narrowing sources: checked", async () => {
    const v = await verdict({ or: ['file.folder == "Projekte"', 'file.hasTag("x")'] });
    expect(v.defaultChecked).toBe(true);
    expect(v.selected).toEqual(["Db.base", "Journal/J1.md", "Projekte/P1.md", "Projekte/P2.md"]);
  });

  it("(f) a folder source over the whole vault (\"/\" and \"\"): unchecked", async () => {
    await expectOff({ and: ['file.folder == "/"'] });
    await expectOff({ and: ['file.folder == ""'] });
    await expectOff({ or: ['file.folder == "Projekte"', 'file.folder == "/"'] });
  });

  it("(g) a narrowing source plus a condition the query does not apply: unchecked", async () => {
    await expectOff({ and: ['file.folder == "Projekte"', 'file.inFolder("Projekte/Alt")'] }, [
      "Projekte/P1.md",
      "Projekte/P2.md",
    ]);
    await expectOff({ and: ['file.folder == "Projekte"', "price > 2 && price < 5"] }, ["Projekte/P1.md", "Projekte/P2.md"]);
  });

  it("(h) an unapplied condition under or and under not: unchecked", async () => {
    const projekte = ["Projekte/P1.md", "Projekte/P2.md"];
    await expectOff({ and: ['file.folder == "Projekte"', { or: ['status == "a"', 'file.inFolder("Journal")'] }] }, projekte);
    await expectOff({ and: ['file.folder == "Projekte"', { not: ['file.inFolder("Projekte/Alt")'] }] }, projekte);
    await expectOff({ or: ['file.folder == "Projekte"', 'file.inFolder("Journal")'] }, projekte);
    // A `not` beside the and-list (the reader keeps it as a nested group).
    await expectOff({ and: ['file.folder == "Projekte"'], not: ['file.inFolder("Projekte/Alt")'] }, projekte);
    // A pure `not` root: the query reads no and/or list, so nothing narrows.
    await expectOff({ not: ['file.hasTag("x")'] });
  });

  /** The vault with a sub-folder the nested-group cases leave out. */
  const withAlt = [...vault, { path: "Projekte/Alt/A1.md", tags: [] as string[] }];

  it("(i) a source inside a nested group (under not): unchecked — the membership strips groups", async () => {
    // The database leaves Projekte/Alt out; the membership would pre-select A1.
    await expectOff(
      { and: ['file.folder == "Projekte"', { not: ['file.folder == "Projekte/Alt"'] }] },
      ["Projekte/Alt/A1.md", "Projekte/P1.md", "Projekte/P2.md"],
      { notes: withAlt }
    );
  });

  it("(j) sources in nested or-groups: unchecked, also after the reader lifts the tag group to the top", async () => {
    // Read back as and: [{or: [Projekte, Archiv]}], or: ['file.hasTag("x")']: the membership is the tag alone and
    // takes in Journal/J1.md, which the database does not show.
    await expectOff(
      { and: [{ or: ['file.folder == "Projekte"', 'file.folder == "Archiv"'] }, { or: ['file.hasTag("x")'] }] },
      ["Journal/J1.md", "Projekte/P1.md"]
    );
  });

  it("(k) a nested group of applied property conditions only: checked as before", async () => {
    const v = await verdict({ and: ['file.folder == "Projekte"', { or: ['status == "a"', 'status == "b"'] }] });
    expect(v.defaultChecked).toBe(true);
    expect(v.initiallyChecked).toBe(true);
    expect(v.selected).toEqual(["Db.base", "Projekte/P1.md", "Projekte/P2.md"]);
  });

  const rawBase = (entry: string) =>
    ["views:", "  - type: table", "    name: Alle", "filters:", "  and:", "    - 'file.folder == \"Projekte\"'", entry, ""].join("\n");

  it("(l) a legacy { field, value } entry beside a narrowing source: unchecked", async () => {
    const raw = rawBase("    - field: file.folder\n      value: Projekte/Alt");
    await expectOff(undefined, ["Projekte/P1.md", "Projekte/P2.md"], { raw });
  });

  it("(m) a null entry beside a narrowing source: unchecked", async () => {
    await expectOff(undefined, ["Projekte/P1.md", "Projekte/P2.md"], { raw: rawBase("    - null") });
  });

  it("keeps the other-database exclusion as it was", async () => {
    const plan = await buildDeletionPlan(
      {
        ...depsFor({ and: ['file.folder == "Projekte"'] }),
        async listBaseFilePaths() {
          return ["Db.base", "Other.base"];
        },
        // Both bases hold the same folder: every row is also a row of the other one.
        async readTextFile() {
          return serializeBaseConfig({ columns: {}, views: [{ type: "table", name: "Alle" }], filters: { and: ['file.folder == "Projekte"'] } });
        },
      },
      ["Db.base"]
    );
    const db = plan.groups.find((g) => g.kind === "dbItems")!;
    expect(db.defaultChecked).toBe(true);
    expect(db.items.every((i) => i.alsoMemberOf.includes("Other"))).toBe(true);
    expect(selectedPaths(plan, initialSelection(plan))).toEqual(["Db.base"]);
  });
});
