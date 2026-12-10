import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain script of the performance workflow, without types
import { comparesWithItself, referenceOf } from "../scripts/perf/note-budget-inputs.mjs";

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

  it("is not judged where it has the core of the state measured, unless a probe compares a state with itself on purpose", () => {
    expect.hasAssertions();
    expect(comparesWithItself({ referenceCore: "abc", headCore: "abc" })).toBe(true);
    expect(comparesWithItself({ referenceCore: "abc", headCore: "abd" })).toBe(false);
    expect(comparesWithItself({ referenceCore: "abc", headCore: "abc", probe: "self" })).toBe(false);
  });
});
