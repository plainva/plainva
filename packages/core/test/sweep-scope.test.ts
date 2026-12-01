import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Sweeps (`sweep.ts`) are left out only where the commit and push hooks set
 * `PLAINVA_TEST_SCOPE=hook`. CI runs every test: a workflow that set the
 * scope would leave the sweeps out of the required check "Checks", and a
 * cached run of the hooks must never come back as the result of a full run —
 * the scope is part of the key turbo caches the `test` task by.
 */
const ROOT = new URL("../../../", import.meta.url).pathname;

describe("the scope of the hooks' tests", () => {
  it("is set by no workflow, so CI runs every sweep", () => {
    expect.hasAssertions();
    const workflows = readdirSync(`${ROOT}.github/workflows`).filter((name) => /\.ya?ml$/.test(name));
    expect(workflows.length).toBeGreaterThan(0);
    expect(workflows.filter((name) => readFileSync(`${ROOT}.github/workflows/${name}`, "utf8").includes("PLAINVA_TEST_SCOPE"))).toEqual([]);
  });

  it("is set by the commit and the push hook and keys turbo's cache of the tests", () => {
    expect.hasAssertions();
    for (const hook of ["pre-commit", "pre-push"]) expect(readFileSync(`${ROOT}.husky/${hook}`, "utf8"), hook).toMatch(/PLAINVA_TEST_SCOPE=hook pnpm turbo run test /);
    const turbo = JSON.parse(readFileSync(`${ROOT}turbo.json`, "utf8")) as { tasks: Record<string, { env?: string[] }> };
    expect(turbo.tasks.test.env ?? []).toContain("PLAINVA_TEST_SCOPE");
  });
});
