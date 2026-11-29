import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { unboundedImports } from "../../../scripts/vite/unboundedImports.mjs";

/**
 * Every dynamic import of the shells and the shared UI goes through `loadPart` (review of B1b, rounds 1 and 2): the
 * wait has an end (`PART_LOAD_TIMEOUT_MS`), and a failure is a `PartLoadError` that `errorText` and the boundaries
 * say in the app's words — never the browser's sentence, never a step that waits for ever. That holds for a save, a
 * send and a deletion as much as for a surface.
 *
 * Read with the build's parser (`scripts/vite/unboundedImports.mjs`): every `import(…)` in any form — awaited,
 * `.then(…)`, in `Promise.all([…])`, behind a helper, after `void` — counts, unless it is an argument of `loadPart`,
 * `lazyPart`, `preloadLazyPart`, `deferredPart` or `deferredAiPart`. `typeof import(…)` is a type, no import.
 *
 * The exceptions are named here, each with its kind and why. The kind `write` is not allowed: a write never waits on
 * a load without an end.
 */
const ROOT = resolve(__dirname, "../../..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src", "packages/core/src"];

type Kind = "read" | "node" | "write";
const EXCEPTIONS: Record<string, { count: number; kind: Kind; why: string }> = {
  "packages/core/src/vault/VaultQueryService.ts :: ./LinkResolver.js": {
    count: 3,
    kind: "read",
    why: "the core has no UI and no loadPart; the link resolution of a query is a read, and the shell that runs the query bounds the step",
  },
  "packages/core/src/vault/LocalVaultAdapter.ts :: node:fs": {
    count: 1,
    kind: "node",
    why: "the Node adapter of the tests and tools; it is in no app bundle",
  },
};

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "e2e") yield* sources(path);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) yield path;
  }
}

const count = (code: string, file = "a.ts") => unboundedImports(code, file, parseSync as never).length;

describe("every dynamic import goes through loadPart", () => {
  it("counts every form of import(), and only an argument of a bounding call is bounded", () => {
    expect.hasAssertions();
    expect(count('const m = await import("./x");')).toBe(1);
    expect(count('const p = import("./x").then((m) => m.a);\nawait p;')).toBe(1);
    expect(count('const [a, b] = await Promise.all([import("./a"), import("./b")]);')).toBe(2);
    expect(count('const load = () => import("./x");\nawait load();')).toBe(1);
    expect(count('void import("./x").then((m) => m.run());')).toBe(1);
    expect(count('const a = await loadPart(() => import("./a")), b = await import("./b");')).toBe(1);
    expect(count('const m = await loadPart(() => import("./x"));')).toBe(0);
    expect(count('const f = await loadPart(async () => {\n  const { f } = await import("@plainva/ui");\n  return { f };\n});')).toBe(0);
    expect(count('const Part = deferredPart(() => import("./P").then((m) => m.P));', "a.tsx")).toBe(0);
    expect(count('let m: typeof import("./x") | null = null;')).toBe(0);
    expect(count('// await import("./x")\nconst a = 1;')).toBe(0);
  });

  it("finds no dynamic import outside loadPart but the named exceptions, and no exception is a write", () => {
    expect.hasAssertions();
    const found: Record<string, number> = {};
    for (const dir of DIRS) {
      for (const file of sources(join(ROOT, dir))) {
        for (const imp of unboundedImports(readFileSync(file, "utf8"), file, parseSync as never)) {
          const key = `${relative(ROOT, file).split("\\").join("/")} :: ${imp.spec ?? "(computed)"}`;
          found[key] = (found[key] ?? 0) + 1;
        }
      }
    }
    const unnamed = Object.entries(found).filter(([key, n]) => n > (EXCEPTIONS[key]?.count ?? 0)).map(([key, n]) => `${key} (${n})`);
    const stale = Object.entries(EXCEPTIONS).filter(([key, e]) => (found[key] ?? 0) < e.count).map(([key]) => key);
    expect(unnamed, "a dynamic import outside loadPart — wrap it: loadPart(() => import(…))").toEqual([]);
    expect(stale, "an exception that no longer stands — lower or drop it").toEqual([]);
    expect(Object.entries(EXCEPTIONS).filter(([, e]) => e.kind === "write").map(([key]) => key)).toEqual([]);
  });
});
