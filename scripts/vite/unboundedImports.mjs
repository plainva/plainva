/**
 * The dynamic imports of a source file that do not go through `loadPart` (package B1b, review round 2, M-2): every
 * `import(…)` expression, in any form — awaited, `.then(…)`, inside `Promise.all([…])`, behind a helper, after
 * `void` —, read with the parser the build uses. One stands bounded when it is an argument, at any depth, of a call
 * of `loadPart`, `lazyPart`, `preloadLazyPart`, `deferredPart` or `deferredAiPart`; `typeof import(…)` is a type
 * and no import at all. Used by the guard (`apps/desktop/src/awaitedImports.test.ts`) and by the rewrite that brought
 * the shells' imports under `loadPart`.
 */
export const BOUNDING_CALLS = new Set(["loadPart", "lazyPart", "preloadLazyPart", "deferredPart", "deferredAiPart"]);

function calleeName(node) {
  const callee = node.callee;
  if (!callee) return null;
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property?.type === "Identifier") return callee.property.name;
  return null;
}

/**
 * @param {string} code
 * @param {string} file the path (its extension picks ts or tsx)
 * @param {(file: string, code: string, options: object) => { program: object }} parseSync Vite's parser (the caller
 *   has it: `import { parseSync } from "vite"`; this folder does not resolve Vite)
 * @returns {{ start: number; end: number; spec: string | null; parents: object[] }[]} each unbounded import
 */
export function unboundedImports(code, file, parseSync) {
  const { program } = parseSync(file, code, { lang: file.endsWith(".tsx") ? "tsx" : "ts" });
  const found = [];
  const stack = [];
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "ImportExpression") {
      const bounded = stack.some((parent) => parent.type === "CallExpression" && BOUNDING_CALLS.has(calleeName(parent)) && parent !== node);
      if (!bounded) found.push({ start: node.start, end: node.end, spec: node.source?.type === "Literal" && typeof node.source.value === "string" ? node.source.value : null, parents: [...stack] });
    }
    stack.push(node);
    for (const key of Object.keys(node)) {
      if (key === "type" || key === "start" || key === "end") continue;
      const value = node[key];
      if (Array.isArray(value)) value.forEach((child) => child && typeof child === "object" && visit(child));
      else if (value && typeof value === "object" && typeof value.type === "string") visit(value);
    }
    stack.pop();
  };
  visit(program);
  return found;
}
