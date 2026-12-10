import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SWEEPS } from "./sweep.ts";
// @ts-expect-error a plain script of the CI, without types
import { GROUPS, groupArgs } from "../scripts/test-group.mjs";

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

const TEST = new URL(".", import.meta.url).pathname;

describe("the register of the sweeps", () => {
  const files = readdirSync(TEST).filter((name) => /\.ts$/.test(name) && name !== "sweep.ts" && readFileSync(`${TEST}${name}`, "utf8").includes('from "./sweep.ts"'));

  it("names every file with a sweep, and only such files, each sweep with its reason", () => {
    expect.hasAssertions();
    expect(files.length).toBeGreaterThan(10);
    const named = new Set(Object.keys(SWEEPS).map((key) => key.split("::")[0]));
    expect(files.filter((name) => name !== "sweep-scope.test.ts" && !named.has(name))).toEqual([]);
    expect([...named].filter((name) => !files.includes(name))).toEqual([]);
    for (const [key, entry] of Object.entries(SWEEPS)) {
      const [file, title] = key.split("::");
      expect(readFileSync(`${TEST}${file}`, "utf8").includes(title), key).toBe(true);
      expect(entry.why.length, key).toBeGreaterThan(10);
    }
  });

  it("gives every sweep a test of its rule the hooks run", () => {
    expect.hasAssertions();
    for (const [key, { hook }] of Object.entries(SWEEPS)) {
      const [file, title] = hook;
      expect(readFileSync(`${TEST}${file}`, "utf8").includes(title), `${key}: ${file} ${title}`).toBe(true);
      // The hook's test is no sweep itself.
      expect(Object.keys(SWEEPS).some((other) => other === `${file}::${title}`), key).toBe(false);
    }
  });

  it("is used in the core's tests alone", () => {
    expect.hasAssertions();
    const outside: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = `${dir}/${name}`;
        if (name === "node_modules" || name === "dist" || name.startsWith(".")) continue;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx|mjs)$/.test(name) && /from "[^"]*\/sweep(\.ts)?"/.test(readFileSync(path, "utf8"))) outside.push(path);
      }
    };
    for (const root of ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src", "packages/core/scripts"]) if (existsSync(`${ROOT}${root}`)) walk(`${ROOT}${root}`);
    expect(outside).toEqual([]);
  });
});

describe("the groups the CI runs the core's tests in", () => {
  it("name files that exist, each in one group, and leave the rest to the group of the rest", () => {
    expect.hasAssertions();
    const listed = Object.values(GROUPS as Record<string, string[]>).flat();
    expect(listed.filter((file) => !existsSync(new URL(`../${file}`, import.meta.url)))).toEqual([]);
    expect(new Set(listed).size).toBe(listed.length);
    expect(groupArgs("rest").filter((arg: string) => arg !== "--exclude")).toEqual(listed);
    const workflow = readFileSync(`${ROOT}.github/workflows/ci.yml`, "utf8");
    for (const group of [...Object.keys(GROUPS), "rest"]) expect(workflow, group).toContain(`scripts/test-group.mjs ${group}`);
  });
});
