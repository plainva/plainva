import { describe, expect, it, vi } from "vitest";
import type { BaseDataDeps, BaseInfo } from "@plainva/ui";

/**
 * Display and deletion each have their own membership lookup (R16), so the
 * overhaul of the note's database bar (C2) can change what is SHOWN without
 * changing what a cascade deletion takes along. Each caller is held to its
 * own lookup: the module is replaced by one that records who asked.
 */

const asked: string[] = [];

vi.mock("../../../../../packages/ui/src/base/baseMembership", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../../../packages/ui/src/base/baseMembership")>();
  const recording = (who: string, make: typeof real.createDisplayMemberLookup) => (deps: BaseDataDeps) => {
    const lookup = make(deps);
    return (base: BaseInfo) => {
      asked.push(who);
      return lookup(base);
    };
  };
  return {
    ...real,
    createDisplayMemberLookup: recording("display", real.createDisplayMemberLookup),
    createDeletionMemberLookup: recording("deletion", real.createDeletionMemberLookup),
  };
});

const { buildDeletionPlan, buildNoteDatabaseContext, createDeletionMemberLookup, createDisplayMemberLookup } = await import("@plainva/ui");

const BASE = "filters:\n  and:\n    - file.folder == \"Projekte\"\n    - status == \"offen\"\nviews:\n  - type: table\n    name: Alle\n    filters:\n      and:\n        - prio > 1\n";

function deps(queries: unknown[]): BaseDataDeps {
  return {
    listBaseFilePaths: async () => ["DB/Projekte.base"],
    readTextFile: async () => BASE,
    getIncomingRelationRefs: async () => new Map(),
    getOutgoingRelationTargets: async () => [],
    queryDatabaseFiles: async (config) => {
      queries.push(config);
      return [
        { "file.path": "Projekte/A.md", "file.name": "A" },
        { path: "./Projekte\\B.md", title: "" },
      ];
    },
  };
}

const info = (config: unknown): BaseInfo => ({
  path: "DB/Projekte.base",
  label: "Projekte",
  config,
  columnKeys: new Set(),
  relations: [],
  reverseTargets: [],
  subItemsProperty: null,
  viewNames: ["Alle"],
});

const config = { filters: { and: ['file.folder == "Projekte"', 'status == "offen"'] }, views: [{ name: "Alle", filters: { and: ["prio > 1"] } }] };

describe("membership lookups (R16)", () => {
  it("the deletion's: the data source without the property filters, cached per base", async () => {
    expect.hasAssertions();
    const queries: unknown[] = [];
    const lookup = createDeletionMemberLookup(deps(queries));
    const members = await lookup(info(config));
    expect(queries).toEqual([{ filters: { and: ['file.folder == "Projekte"'] }, views: [{ name: "Alle", filters: { and: ["prio > 1"] } }] }]);
    expect(members.rows).toEqual([
      { path: "Projekte/A.md", title: "A" },
      { path: "Projekte/B.md", title: "B" },
    ]);
    expect([...members.set]).toEqual(["Projekte/A.md", "Projekte/B.md"]);
    expect(await lookup(info(config))).toBe(members);
    expect(queries).toHaveLength(1);
    // The config handed in is left as it was.
    expect(config.filters.and).toHaveLength(2);
  });

  it("the display's: the same rule today, a lookup and a cache of its own", async () => {
    expect.hasAssertions();
    const queries: unknown[] = [];
    const d = deps(queries);
    const shown = await createDisplayMemberLookup(d)(info(config));
    const deleted = await createDeletionMemberLookup(d)(info(config));
    expect(queries).toHaveLength(2);
    expect(queries[0]).toEqual(queries[1]);
    expect(shown.rows).toEqual(deleted.rows);
    expect(shown).not.toBe(deleted);
  });

  it("a failing query is no member", async () => {
    expect.hasAssertions();
    const failing: BaseDataDeps = { ...deps([]), queryDatabaseFiles: async () => { throw new Error("index gone"); } };
    expect((await createDisplayMemberLookup(failing)(info(config))).rows).toEqual([]);
    expect((await createDeletionMemberLookup(failing)(info(config))).rows).toEqual([]);
  });

  it("the cascade deletion asks only the deletion's lookup, the note's database bar only the display's", async () => {
    expect.hasAssertions();
    asked.length = 0;
    const plan = await buildDeletionPlan(deps([]), ["DB/Projekte.base"]);
    expect(plan.groups.find((g) => g.kind === "dbItems")?.items.map((i) => i.path)).toEqual(["Projekte/A.md", "Projekte/B.md"]);
    expect(new Set(asked)).toEqual(new Set(["deletion"]));
    asked.length = 0;
    const ctx = await buildNoteDatabaseContext(deps([]), "Projekte/A.md");
    expect(ctx.memberships.map((m) => m.basePath)).toEqual(["DB/Projekte.base"]);
    expect(new Set(asked)).toEqual(new Set(["display"]));
  });
});
