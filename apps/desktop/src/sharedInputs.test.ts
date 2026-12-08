import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { matcher, packagesFor, sharedInputs } from "../../../scripts/shared-inputs.mjs";

/**
 * Files outside every package that a package's tasks read — the guards, the test clock, the shared vitest setup, the
 * Vite helpers — are one list, scripts/shared-inputs.json (review daily-icon-nachzug-2-1, H1 and F5). Before it, a
 * change to one of them chose no package in the hooks and changed no task's hash, so a cached green could stand for
 * a changed guard. This holds the list, the packages' turbo.json inputs and what the packages really import together.
 */
const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../..");
const PACKAGES: Record<string, string> = { "@plainva/core": "packages/core", desktop: "apps/desktop", mobile: "apps/mobile", "@plainva/ui": "packages/ui" };
const inputs = sharedInputs() as Record<string, string[]>;

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (["node_modules", "dist", "build", "target", "gen", "test-results", "playwright-report", "android", "ios", "src-tauri"].includes(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files(path, out);
    else if (/\.(ts|tsx|mts|mjs|js)$/.test(name) && !name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

describe("shared inputs", () => {
  it("are the inputs of each package's test, typecheck and build", () => {
    for (const [pkg, dir] of Object.entries(PACKAGES)) {
      const wanted = Object.entries(inputs).filter(([, ps]) => ps.includes(pkg)).map(([p]) => `$TURBO_ROOT$/${p}`);
      if (wanted.length === 0) continue;
      const turbo = JSON.parse(readFileSync(join(ROOT, dir, "turbo.json"), "utf8")) as { tasks: Record<string, { inputs: string[] }> };
      for (const task of ["test", "typecheck", "build"]) expect(turbo.tasks[task]?.inputs, `${dir} ${task}`).toEqual(["$TURBO_DEFAULT$", ...wanted]);
    }
  });

  it("cover every file under the root scripts/ a package imports or names in its configuration", () => {
    const missing: string[] = [];
    for (const [pkg, dir] of Object.entries(PACKAGES)) {
      for (const path of files(join(ROOT, dir))) {
        for (const m of readFileSync(path, "utf8").matchAll(/["'`]((?:\.\.\/)+scripts\/[A-Za-z0-9_./-]+)["'`]/g)) {
          const target = relative(ROOT, resolve(dirname(path), m[1]!)).split("\\").join("/");
          if (!target.startsWith("scripts/")) continue; // the package's own scripts/
          const covering = Object.entries(inputs).filter(([p]) => matcher(p).test(target));
          if (!covering.some(([, ps]) => ps.includes(pkg))) missing.push(`${pkg}: ${target} (${relative(ROOT, path)})`);
        }
      }
    }
    expect(missing, "add it to scripts/shared-inputs.json and the package's turbo.json").toEqual([]);
  });

  it("choose the packages a change names", () => {
    expect(packagesFor(["scripts/guards/dayIcons.mjs"])).toEqual(["desktop", "mobile"]);
    expect(packagesFor(["scripts/test-clock.mjs"])).toEqual(["@plainva/core", "desktop", "mobile"]);
    expect(packagesFor(["scripts/measure-performance.mjs"])).toEqual([]);
    expect(packagesFor(["scripts/vite/startChunk.mjs", "scripts/build-info.d.mts"])).toEqual(["desktop", "mobile"]);
  });
});
