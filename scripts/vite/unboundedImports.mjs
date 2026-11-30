/**
 * The dynamic loads of a source file that do not go through `loadPart` (package B1b, reviews of rounds 2 and 3):
 * every `import(…)` expression in any form — awaited, `.then(…)`, inside `Promise.all([…])`, behind a helper, after
 * `void` — and every `import.meta.glob(…)` that is not `eager`, read with the parser the build uses.
 *
 * An `import(…)` is bounded only when the function it stands in — itself, not a function nested inside — is the first
 * argument of a call of `loadPart`, `lazyPart`, `preloadLazyPart`, `deferredPart` or `deferredAiPart`, called by that
 * bare name (not as a property of something else), in a file that does not define a function of that name itself, and
 * without a `timeoutMs` that never ends. `typeof import(…)` is a type and no import at all. Used by the guard
 * (`apps/desktop/src/awaitedImports.test.ts`) and by the rewrite that brought the shells' imports under `loadPart`.
 */
export const BOUNDING_CALLS = new Set(["loadPart", "lazyPart", "preloadLazyPart", "deferredPart", "deferredAiPart"]);

const FUNCTION_TYPES = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);

/** Whether a bounding call's options end its wait (no `timeoutMs` of `Infinity` or of a value that is not a number). */
function endsItsWait(call) {
  const options = call.arguments?.[1];
  if (!options || options.type !== "ObjectExpression") return options === undefined;
  for (const property of options.properties) {
    if (property.type !== "Property" || property.key?.name !== "timeoutMs") continue;
    const value = property.value;
    if (value.type === "Literal" && typeof value.value === "number" && Number.isFinite(value.value)) continue;
    return false;
  }
  return true;
}

/** The names this file defines itself (a function or a binding), which then bound nothing. */
function ownNames(program) {
  const names = new Set();
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "FunctionDeclaration" && node.id?.name) names.add(node.id.name);
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier") names.add(node.id.name);
    for (const key of Object.keys(node)) {
      const value = node[key];
      if (Array.isArray(value)) value.forEach((child) => child && typeof child === "object" && visit(child));
      else if (value && typeof value === "object" && typeof value.type === "string") visit(value);
    }
  };
  visit(program);
  return names;
}

/** Nodes an import may stand in and still be what its function hands back: `.then(…)`, `await`, parentheses. */
const CHAIN = new Set(["CallExpression", "MemberExpression", "AwaitExpression", "ChainExpression", "ParenthesizedExpression"]);

/**
 * Whether the import is what its function hands back (the path from the function's body down to the import): the
 * body itself or a `return` of it, through `.then(…)` and `await`; or `const { … } = await import(…)` as a statement
 * of the body, the form the build points at the defining module (the function then returns what it took).
 */
function onTheWayOut(path) {
  if (path.length === 0) return true;
  const [first, ...rest] = path;
  if (first.type !== "BlockStatement") return path.every((node) => CHAIN.has(node.type));
  const [statement, ...inner] = rest;
  if (!statement) return false;
  if (statement.type === "ReturnStatement") return inner.every((node) => CHAIN.has(node.type));
  if (statement.type === "VariableDeclaration") {
    const [declarator, ...value] = inner;
    return declarator?.type === "VariableDeclarator" && value.length === 1 && value[0].type === "AwaitExpression";
  }
  return false;
}

const isImportMetaGlob = (node) =>
  node.type === "CallExpression" &&
  node.callee?.type === "MemberExpression" &&
  node.callee.property?.name === "glob" &&
  node.callee.object?.type === "MetaProperty";

const eager = (call) => call.arguments?.[1]?.type === "ObjectExpression" && call.arguments[1].properties.some((p) => p.key?.name === "eager" && p.value?.value === true);

/**
 * @param {string} code
 * @param {string} file the path (its extension picks ts or tsx)
 * @param {(file: string, code: string, options: object) => { program: object }} parseSync Vite's parser (the caller
 *   has it: `import { parseSync } from "vite"`; this folder does not resolve Vite)
 * @returns {{ start: number; end: number; spec: string | null; parents: object[] }[]} each unbounded load
 */
export function unboundedImports(code, file, parseSync) {
  const { program } = parseSync(file, code, { lang: file.endsWith(".tsx") ? "tsx" : "ts" });
  const own = ownNames(program);
  const found = [];
  const stack = [];
  const bounded = () => {
    // The function the import stands in, and the call that function is handed to.
    for (let i = stack.length - 1; i >= 0; i--) {
      if (!FUNCTION_TYPES.has(stack[i].type)) continue;
      const fn = stack[i];
      const call = stack[i - 1];
      return Boolean(
        onTheWayOut(stack.slice(i + 1)) &&
        call &&
          call.type === "CallExpression" &&
          call.arguments?.[0] === fn &&
          call.callee?.type === "Identifier" &&
          BOUNDING_CALLS.has(call.callee.name) &&
          !own.has(call.callee.name) &&
          endsItsWait(call),
      );
    }
    return false;
  };
  const visit = (node) => {
    if (!node || typeof node.type !== "string") return;
    if (node.type === "ImportExpression" && !bounded()) {
      found.push({ start: node.start, end: node.end, spec: node.source?.type === "Literal" && typeof node.source.value === "string" ? node.source.value : null, parents: [...stack] });
    }
    if (isImportMetaGlob(node) && !eager(node)) {
      const pattern = node.arguments?.[0];
      found.push({ start: node.start, end: node.end, spec: `glob:${pattern?.type === "Literal" ? pattern.value : "?"}`, parents: [...stack] });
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
