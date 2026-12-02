/**
 * Where a source file spells "one day" as a number of milliseconds (c5 review, rounds 1 and 2): every expression whose
 * value — folded from number literals, `+ - * /`, parentheses and `const` names, the file's own and those it imports
 * under any name — is 86 400 000, in any spelling (`86_400_000`, `864e5`, `24 * 60 * 60 * 1000`, `1440 * 60_000`,
 * `24 * 3600e3`, `24 * HOUR`, `DAY_MS` imported as something else). An expression is counted once, at the largest
 * node that still has that value. Read with the parser the build uses. Used by `apps/desktop/src/dayArithmetic.test.ts`.
 */
export const DAY = 86_400_000;

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => child && typeof child === "object" && walk(child, visit, node));
    else if (value && typeof value === "object" && typeof value.type === "string") walk(value, visit, node);
  }
}

/** The `const NAME = <number>` of a file, folded, and the names it exports. */
export function constantsOf(code, file, parseSync) {
  const program = parseSync(file, code).program;
  const local = new Map();
  const exported = new Map();
  // Twice, so a constant built from a later one is folded too.
  for (let round = 0; round < 2; round++) {
    walk(program, (node) => {
      if (node.type !== "VariableDeclarator" || node.id?.type !== "Identifier" || !node.init) return;
      const value = fold(node.init, local, new Map());
      if (value === null) return;
      local.set(node.id.name, value);
    });
  }
  walk(program, (node) => {
    if (node.type !== "ExportNamedDeclaration" || node.declaration?.type !== "VariableDeclaration") return;
    for (const d of node.declaration.declarations) if (d.id?.type === "Identifier" && local.has(d.id.name)) exported.set(d.id.name, local.get(d.id.name));
  });
  return { local, exported };
}

function fold(node, local, imported) {
  if (!node) return null;
  switch (node.type) {
    case "Literal":
    case "NumericLiteral":
      return typeof node.value === "number" ? node.value : null;
    case "Identifier":
      return local.get(node.name) ?? imported.get(node.name) ?? null;
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
      return fold(node.expression, local, imported);
    case "UnaryExpression":
      if (node.operator !== "-" && node.operator !== "+") return null;
      {
        const v = fold(node.argument, local, imported);
        return v === null ? null : node.operator === "-" ? -v : v;
      }
    case "BinaryExpression": {
      const a = fold(node.left, local, imported);
      const b = fold(node.right, local, imported);
      if (a === null || b === null) return null;
      if (node.operator === "*") return a * b;
      if (node.operator === "/") return b === 0 ? null : a / b;
      if (node.operator === "+") return a + b;
      if (node.operator === "-") return a - b;
      return null;
    }
    default:
      return null;
  }
}

/**
 * How many times a file spells one day in milliseconds. `exportedEverywhere` maps an exported constant's name to its
 * value across the scanned sources, so an import under another name is folded too.
 */
export function dayConstants(code, file, parseSync, exportedEverywhere) {
  const program = parseSync(file, code).program;
  const { local } = constantsOf(code, file, parseSync);
  const imported = new Map();
  walk(program, (node) => {
    if (node.type !== "ImportDeclaration") return;
    for (const s of node.specifiers ?? []) {
      if (s.type !== "ImportSpecifier") continue;
      const name = s.imported?.name ?? s.imported?.value;
      if (exportedEverywhere.has(name)) imported.set(s.local.name, exportedEverywhere.get(name));
    }
  });
  let count = 0;
  const lines = [];
  walk(program, (node, parent) => {
    // A declaration's name is no use of the constant; its initializer is.
    if (parent?.type === "VariableDeclarator" && parent.id === node) return;
    if (parent?.type === "ImportSpecifier" || parent?.type === "ExportSpecifier") return;
    if (parent?.type === "Property" && parent.key === node && !parent.computed) return;
    if (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) return;
    if (!/Literal|Identifier|BinaryExpression|ParenthesizedExpression|UnaryExpression|TSAsExpression/.test(node.type)) return;
    // A chain of products counts when its known factors make one day: `days * 24 * 60 * 60 * 1000` parses as
    // `(((days * 24) * 60) * 60) * 1000`, where no single node is one day.
    const isChainTop = node.type === "BinaryExpression" && node.operator === "*" && !(parent?.type === "BinaryExpression" && parent.operator === "*");
    if (isChainTop && fold(node, local, imported) !== DAY) {
      const factors = [];
      const flatten = (n) => (n.type === "BinaryExpression" && n.operator === "*" ? (flatten(n.left), flatten(n.right)) : factors.push(n));
      flatten(node);
      const known = factors.map((f) => fold(f, local, imported)).filter((v) => v !== null);
      // The literals alone may make the day where the whole is n days (`WINDOW_DAYS * 1440 * 60_000`).
      const literals = factors.filter((f) => f.type === "Literal" || f.type === "NumericLiteral").map((f) => f.value);
      const product = (values) => values.reduce((a, b) => a * b, 1);
      // Unless one known factor is a day on its own: that one is counted where it stands.
      if (known.length > 1 && !known.includes(DAY) && (product(known) === DAY || (literals.length > 1 && product(literals) === DAY))) {
        count += 1;
        lines.push(code.slice(0, node.start).split("\n").length);
        return;
      }
    }
    if (fold(node, local, imported) !== DAY) return;
    if (parent && fold(parent, local, imported) === DAY) return;
    count += 1;
    lines.push(code.slice(0, node.start).split("\n").length);
  });
  return { count, lines };
}
