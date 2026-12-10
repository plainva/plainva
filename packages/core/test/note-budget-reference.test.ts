import { describe, expect, it } from "vitest";
// @ts-expect-error -- a plain script of the performance workflow, without types
import { comparesWithItself, inputsAmong, newestReleaseOf, referenceOf } from "../scripts/perf/note-budget-inputs.mjs";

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
});
