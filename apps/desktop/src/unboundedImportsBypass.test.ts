import { parseSync } from "vite";
import { describe, expect, it } from "vitest";
import { unboundedImports } from "../../../scripts/vite/unboundedImports.mjs";

/** Review B1b round 3: forms the guard's reader counts as bounded (0) although the wait has no end. */
const count = (code: string, file = "a.ts") => unboundedImports(code, file, parseSync as never).length;

describe("(review of B1b, round 3) guard bypasses", () => {
  it("lists what the reader counts", () => {
    expect.hasAssertions();
    const forms: Record<string, string> = {
      plainAwait: 'const m = await import("./x");',
      nestedInsideLoadPart: 'const a = await loadPart(async () => { void import("./b").then((m) => m.run()); return import("./a"); });',
      helperDefinedInsideLoadPart: 'let later; await loadPart(async () => { later = () => import("./b"); return import("./a"); }); await later();',
      ownFunctionNamedLoadPart: 'const loadPart = (f) => f();\nconst m = await loadPart(() => import("./x"));',
      memberCallee: 'const m = await anything.loadPart(() => import("./x"));',
      infiniteTimeout: 'const m = await loadPart(() => import("./x"), { timeoutMs: Infinity });',
      importMetaGlob: 'const loaders = import.meta.glob("./locales/*.json");\nawait loaders["./locales/de.json"]();',
      newFunction: 'const m = await new Function("return import(\'./x\')")();',
      loadPartArgNotTheLoad: 'await loadPart(() => Promise.resolve(1), { extra: import("./x") });',
    };
    const out = Object.fromEntries(Object.entries(forms).map(([k, v]) => [k, count(v)]));
    process.stdout.write(`PROBE guard-bypass: ${JSON.stringify(out)}\n`);
    expect(out.plainAwait).toBe(1);
    // Each form that does not bound is counted (review of B1b, round 3); a load hidden in a string is no code to read.
    expect(out.nestedInsideLoadPart).toBe(1);
    expect(out.helperDefinedInsideLoadPart).toBe(1);
    expect(out.ownFunctionNamedLoadPart).toBe(1);
    expect(out.memberCallee).toBe(1);
    expect(out.infiniteTimeout).toBe(1);
    expect(out.importMetaGlob).toBe(1);
    expect(out.loadPartArgNotTheLoad).toBe(1);
  });
});
