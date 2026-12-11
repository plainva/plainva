import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain script of the performance workflow, without types
import { comparesWithItself, comparisonOf, inputsAmong, newestReleaseOf, noteBudgetInputs, referenceFor, referenceOf } from "../scripts/perf/note-budget-inputs.mjs";

/**
 * What the note budget check compares the app's readers with. On main it fetched `origin/main`, which is main
 * itself: the check compared a state with itself and turned red at one step of its ladder (2026-12-10, run
 * 48533518501: the tree reader, the same code on both sides, red at 5 of 9 forms).
 */
describe("the note budget check's reference", () => {
  const before = "04e3bfee0f8f1b9a4c2d0e6b7a1c3d5e7f9a0b1c";

  it("is on a push to main the state before the push, never main itself", () => {
    expect.hasAssertions();
    expect(referenceOf({ event: "push", ref: "refs/heads/main", before })).toBe(before);
    // A push that created the branch names no commit before it.
    expect(referenceOf({ event: "push", ref: "refs/heads/main", before: "0".repeat(40) })).toBe("origin/main");
  });

  it("is main on a branch, a pull request's base, the newest release in the daily run, and what was named by hand", () => {
    expect.hasAssertions();
    expect(referenceOf({ event: "push", ref: "refs/heads/feature/x", before })).toBe("origin/main");
    expect(referenceOf({ event: "pull_request", ref: "refs/pull/1/merge", prBase: before })).toBe(before);
    expect(referenceOf({ event: "schedule", ref: "refs/heads/main", newestRelease: "v0.9.2" })).toBe("v0.9.2");
    expect(referenceOf({ event: "workflow_dispatch", ref: "refs/heads/feature/x", given: "04e3bfee0" })).toBe("04e3bfee0");
    expect(referenceOf({ event: "workflow_dispatch", ref: "refs/heads/feature/x" })).toBe("origin/main");
  });

  it("compares wherever any budget input differs, the lockfile and the patches too, and a probe always", () => {
    expect.hasAssertions();
    const inputs = ["packages/core/src/parse/x.ts", "pnpm-lock.yaml", "patches/"];
    expect(comparesWithItself({ differing: [] })).toBe(true);
    expect(comparesWithItself({ differing: [], probe: "self" })).toBe(false);
    expect(inputsAmong(["pnpm-lock.yaml", "README.md"], inputs)).toEqual(["pnpm-lock.yaml"]);
    expect(inputsAmong(["patches/micromark@4.0.3-r2.patch"], inputs)).toEqual(["patches/micromark@4.0.3-r2.patch"]);
    expect(comparesWithItself({ differing: inputsAmong(["patches/micromark@4.0.3-r2.patch"], inputs) })).toBe(false);
    expect(inputsAmong(["apps/desktop/src/App.tsx"], inputs)).toEqual([]);
  });

  it("takes the newest release by version, without the phone's tags and pre-releases", () => {
    expect.hasAssertions();
    expect(newestReleaseOf(["v0.9.9", "v0.9.10", "mobile-v0.9.11", "v0.9.11-rc1", "v0.8.7", "live-2026-12-03"])).toBe("v0.9.10");
    expect(newestReleaseOf(["v0.10.0", "v0.9.10"])).toBe("v0.10.0");
    expect(newestReleaseOf(["mobile-v0.9.2"])).toBe("");
  });

  it("does not compare where only the dependencies differ, and says why: both sides bundle this state's node_modules", () => {
    expect.hasAssertions();
    expect(comparisonOf({ differing: ["pnpm-lock.yaml"] })).toEqual({ compare: false, why: expect.stringContaining("only dependencies differ") });
    expect(comparisonOf({ differing: ["pnpm-lock.yaml", "patches/micromark@4.0.3-r2.patch"] }).compare).toBe(false);
    expect(comparisonOf({ differing: ["pnpm-lock.yaml", "packages/core/src/parse/x.ts"] }).compare).toBe(true);
    expect(comparisonOf({ differing: [] })).toEqual({ compare: false, why: "no budget input differs" });
    expect(comparisonOf({ differing: ["pnpm-lock.yaml"], probe: "self" }).compare).toBe(true);
  });

  it("counts the measuring child among the budget inputs", () => {
    expect.hasAssertions();
    expect(noteBudgetInputs()).toContain("packages/core/scripts/perf/heapChild.ts");
  });

  const repository = (commits: string[], tags: string[] = [], differing: string[] = ["packages/core/src/parse/x.ts"]) => ({
    tags: () => tags,
    exists: (ref: string) => commits.includes(ref),
    sha: (ref: string) => `sha-of-${ref}`,
    differing: () => differing,
  });

  it("stops where a state named by hand is not in the clone, never comparing quietly with main", () => {
    expect.hasAssertions();
    expect(() => referenceFor({ EVENT: "workflow_dispatch", REF: "refs/heads/x", GIVEN: "deadbeef" }, repository(["origin/main"]))).toThrow(/check_base deadbeef is not a commit in this clone/);
    expect(referenceFor({ EVENT: "workflow_dispatch", REF: "refs/heads/x", GIVEN: "04e3bfee0" }, repository(["origin/main", "04e3bfee0"])).sha).toBe("sha-of-04e3bfee0");
  });

  it("falls back to main, said, where the state before a push is not in the clone", () => {
    expect.hasAssertions();
    const result = referenceFor({ EVENT: "push", REF: "refs/heads/main", BEFORE: "1234567" }, repository(["origin/main"]));
    expect(result.reference).toBe("origin/main");
    expect(result.said[0]).toMatch(/1234567 is not in this clone/);
  });

  it("takes in the daily run the newest release, never a pre-release, and does not compare dependencies alone", () => {
    expect.hasAssertions();
    const daily = { EVENT: "schedule", REF: "refs/heads/main" };
    expect(referenceFor(daily, repository(["origin/main", "v0.9.2", "v0.9.3-rc1"], ["v0.9.2", "v0.9.3-rc1", "mobile-v0.9.4"])).reference).toBe("v0.9.2");
    expect(newestReleaseOf(["v0.9.3-rc1"])).toBe("");
    const lock = referenceFor(daily, repository(["origin/main", "v0.9.2"], ["v0.9.2"], ["pnpm-lock.yaml"]));
    expect(lock.compare).toBe(false);
    expect(lock.said.at(-1)).toMatch(/does not compare with v0.9.2 .*only dependencies differ/);
  });

  it("does not compare by itself on a branch or in a pull request; on main, by hand and in the daily run it does (run rule A)", () => {
    expect.hasAssertions();
    const core = ["packages/core/scripts/perf/heapChild.ts"];
    const on = (env: Record<string, string>) => referenceFor(env, repository(["origin/main", "before1", "v0.9.2"], ["v0.9.2"], core));
    expect(on({ EVENT: "push", REF: "refs/heads/feature/x" })).toMatchObject({ compare: false, why: expect.stringContaining("runs with the landing on main") });
    expect(on({ EVENT: "pull_request", REF: "refs/pull/1/merge", PR_BASE: "before1" }).compare).toBe(false);
    expect(on({ EVENT: "push", REF: "refs/heads/main", BEFORE: "before1" })).toMatchObject({ compare: true, sha: "sha-of-before1" });
    expect(on({ EVENT: "workflow_dispatch", REF: "refs/heads/feature/x" }).compare).toBe(true);
    expect(on({ EVENT: "schedule", REF: "refs/heads/main" }).compare).toBe(true);
    // A probe by hand on a branch compares.
    expect(on({ EVENT: "workflow_dispatch", REF: "refs/heads/feature/x", PROBE: "self" }).compare).toBe(true);
  });
});
