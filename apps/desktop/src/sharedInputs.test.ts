import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

  // The entry the hooks run (review daily-icon-nachzug-2-2, S1, S2, F4): `node scripts/shared-inputs.mjs <ref>` in a
  // repository, started as a child process from folders whose names a URL spells otherwise, and through a link.
  describe("the hooks' entry", () => {
    const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" } });
    /** A repository with the list and its script, a guard committed, at `<tmp>/<name>/repo`. */
    function repo(name: string): { root: string; dir: string } {
      const root = mkdtempSync(join(tmpdir(), "shared-inputs-"));
      const dir = join(root, name, "repo");
      mkdirSync(join(dir, "scripts", "guards"), { recursive: true });
      for (const f of ["shared-inputs.mjs", "shared-inputs.json"]) copyFileSync(join(ROOT, "scripts", f), join(dir, "scripts", f));
      writeFileSync(join(dir, "scripts", "guards", "x.mjs"), "export const x = 1;\n");
      git(dir, "init", "-q");
      git(dir, "add", "-A");
      git(dir, "commit", "-q", "-m", "base");
      return { root, dir };
    }
    const run = (dir: string, script = join(dir, "scripts", "shared-inputs.mjs")) => execFileSync(process.execPath, [script, "HEAD"], { cwd: dir, encoding: "utf8" });

    it("chooses the packages from folders with a space, an umlaut and a percent sign, and through a link (S1)", () => {
      for (const name of ["with space", "umlaut-ä", "pct%41"]) {
        const { root, dir } = repo(name);
        try {
          writeFileSync(join(dir, "scripts", "guards", "x.mjs"), "export const x = 2;\n");
          expect(run(dir), name).toBe("--filter=desktop --filter=mobile");
          const link = join(root, "linked");
          symlinkSync(dir, link);
          expect(run(link, join(link, "scripts", "shared-inputs.mjs")), `${name} through a link`).toBe("--filter=desktop --filter=mobile");
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    });

    it("names both paths of a move out of a pattern (S2)", () => {
      const { root, dir } = repo("move");
      try {
        git(dir, "mv", "scripts/guards/x.mjs", "scripts/x.mjs");
        expect(run(dir)).toBe("--filter=desktop --filter=mobile");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

    it("is what both hooks run, and every turbo run of theirs takes its filters (F4)", () => {
      for (const [hook, ref] of [["pre-commit", "HEAD"], ["pre-push", "origin/main"]] as const) {
        const text = readFileSync(join(ROOT, ".husky", hook), "utf8");
        const code = text.split("\n").filter((line) => !line.trimStart().startsWith("#"));
        expect(code.some((line) => line.trim() === `shared=$(node scripts/shared-inputs.mjs ${ref})`), `${hook} asks the list`).toBe(true);
        const runs = code.join("\n").split(/&&|\n/).filter((part) => part.includes("turbo run"));
        expect(runs.length, `${hook} runs turbo`).toBeGreaterThan(0);
        for (const part of runs) expect(part, `${hook}: ${part.trim()}`).toContain("$shared");
      }
    });
  });
});

