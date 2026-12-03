/**
 * Where a source file spells "one day" as a number of milliseconds (c5 review, rounds 1 to 3): every expression whose
 * value is 86 400 000, folded from the syntax tree — number, string, BigInt and template literals; `+ - * / **`;
 * `Math.pow`, `Date.UTC`, `Number`, `parseInt`, `parseFloat`; parentheses; the file's own `const` names and small
 * functions (`hours(24)`); and the constants other files export under any name — renamed, re-exported, as a default,
 * through a namespace import. An expression is counted once, at the largest node that still has that value; a chain
 * of products (`days * 24 * HOUR`) or of sums (`start + HALF + HALF`) counts when its known parts make a day.
 *
 * Also the grid's own mistake (c5 review, rounds 2 and 3): an instant made of a DAY'S START plus minutes times 60 000
 * — wall-clock minutes laid on as elapsed time. Read from the syntax tree in every file, under any name, through a
 * helper function, over line breaks.
 *
 * Every file is parsed once. Used by `scripts/guards/dayArithmetic.mjs` (the desktop's and the phone's test). Kept
 * under `scripts/guards/` because only tests use it; no build reads it.
 */
export const DAY = 86_400_000;
const MINUTE = 60_000;

function walk(node, visit, parent = null) {
  if (!node || typeof node.type !== "string") return;
  visit(node, parent);
  for (const key in node) {
    if (key === "parent" || key === "type" || key === "start" || key === "end") continue;
    const value = node[key];
    if (value === null || typeof value !== "object") continue;
    if (Array.isArray(value)) {
      for (const child of value) if (child && typeof child === "object") walk(child, visit, node);
    } else if (typeof value.type === "string") walk(value, visit, node);
  }
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const asNumber = (v) => (typeof v === "number" ? v : null);

/** Folds an expression to a number or a string, or null. `env`: local, imported, namespaces, fns, params. */
function fold(node, env, depth = 0) {
  if (!node || depth > 12) return null;
  switch (node.type) {
    case "Literal":
    case "NumericLiteral":
    case "StringLiteral":
    case "BigIntLiteral":
      if (typeof node.value === "number" || typeof node.value === "string") return node.value;
      if (typeof node.bigint === "string") return Number(node.bigint);
      if (typeof node.value === "bigint") return Number(node.value);
      return null;
    case "TemplateLiteral": {
      let text = "";
      for (let i = 0; i < node.quasis.length; i++) {
        text += node.quasis[i].value?.cooked ?? node.quasis[i].value?.raw ?? "";
        if (i < node.expressions.length) {
          const v = fold(node.expressions[i], env, depth + 1);
          if (v === null) return null;
          text += String(v);
        }
      }
      return text;
    }
    case "Identifier":
      return env.params?.get(node.name) ?? env.local.get(node.name) ?? env.imported.get(node.name) ?? null;
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
      return fold(node.expression, env, depth + 1);
    case "UnaryExpression": {
      if (node.operator !== "-" && node.operator !== "+") return null;
      const v = num(fold(node.argument, env, depth + 1));
      return v === null ? null : node.operator === "-" ? -v : v;
    }
    case "BinaryExpression": {
      const a = fold(node.left, env, depth + 1);
      const b = fold(node.right, env, depth + 1);
      if (a === null || b === null) return null;
      if (node.operator === "+") return typeof a === "string" || typeof b === "string" ? String(a) + String(b) : a + b;
      const x = num(a);
      const y = num(b);
      if (x === null || y === null) return null;
      if (node.operator === "*") return x * y;
      if (node.operator === "/") return y === 0 ? null : x / y;
      if (node.operator === "-") return x - y;
      if (node.operator === "**") return x ** y;
      return null;
    }
    case "MemberExpression": {
      if (node.computed || node.object?.type !== "Identifier") return null;
      const prop = node.property?.name;
      if (env.namespaces.has(node.object.name)) return env.everywhere.get(prop) ?? null;
      return null;
    }
    case "CallExpression": {
      const callee = node.callee;
      const args = node.arguments ?? [];
      const vals = () => args.map((a) => fold(a, env, depth + 1));
      if (callee?.type === "Identifier") {
        if (callee.name === "Number" && args.length === 1) return num(fold(args[0], env, depth + 1));
        if ((callee.name === "parseInt" || callee.name === "parseFloat") && args.length >= 1) {
          const [s, radix] = vals();
          if (s === null) return null;
          const r = callee.name === "parseInt" ? parseInt(String(s), radix === undefined || radix === null ? 10 : Number(radix)) : parseFloat(String(s));
          return Number.isFinite(r) ? r : null;
        }
        const fn = env.fns.get(callee.name);
        if (fn && fn.params.length === args.length) {
          const values = vals();
          if (values.some((v) => v === null)) return null;
          const params = new Map(fn.params.map((p, i) => [p, values[i]]));
          return fold(fn.body, { ...env, params }, depth + 1);
        }
        return null;
      }
      if (callee?.type === "MemberExpression" && !callee.computed && callee.object?.type === "Identifier") {
        const owner = callee.object.name;
        const method = callee.property?.name;
        const values = vals().map(num);
        if (values.some((v) => v === null)) return null;
        if (owner === "Math" && method === "pow" && values.length === 2) return values[0] ** values[1];
        if (owner === "Date" && method === "UTC" && values.length >= 1) return Date.UTC(...values);
        if (owner === "Number" && (method === "parseInt" || method === "parseFloat") && values.length >= 1) return values[0];
      }
      return null;
    }
    default:
      return null;
  }
}

/** A small function of the file: `const f = (a, b) => expr`, `function f(a) { return expr; }`. */
function smallFunction(node) {
  const params = (node.params ?? []).map((p) => (p.type === "Identifier" ? p.name : null));
  if (params.some((p) => p === null)) return null;
  let body = node.body;
  if (body?.type === "BlockStatement" || body?.type === "FunctionBody") {
    const statements = body.body ?? body.statements ?? [];
    if (statements.length !== 1 || statements[0].type !== "ReturnStatement") return null;
    body = statements[0].argument;
  }
  return body ? { params, body } : null;
}

/** One file, parsed once: its constants, small functions, exports and imports. */
export function readFile(code, file, parseSync) {
  const program = parseSync(file, code).program;
  const local = new Map();
  const fns = new Map();
  const exported = new Map();
  const reexports = [];
  const imports = [];
  let defaultExport = null;
  const env = { local, imported: new Map(), namespaces: new Set(), fns, everywhere: new Map() };
  // One walk: the file's declarations and small functions; the constants are folded from the list (twice, so a
  // constant built from a later one is folded too).
  const declarators = [];
  walk(program, (node) => {
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && node.init) {
      if (node.init.type === "ArrowFunctionExpression" || node.init.type === "FunctionExpression") {
        const fn = smallFunction(node.init);
        if (fn) fns.set(node.id.name, fn);
      } else declarators.push(node);
    }
    if (node.type === "FunctionDeclaration" && node.id) {
      const fn = smallFunction(node);
      if (fn) fns.set(node.id.name, fn);
    }
  });
  for (let round = 0; round < 2; round++) {
    for (const node of declarators) {
      const value = asNumber(fold(node.init, env));
      if (value !== null) local.set(node.id.name, value);
    }
  }
  for (const st of program.body) {
    if (st.type === "ImportDeclaration") {
      for (const s of st.specifiers ?? []) {
        if (s.type === "ImportSpecifier") imports.push({ kind: "named", local: s.local.name, name: s.imported?.name ?? s.imported?.value, source: st.source.value });
        else if (s.type === "ImportDefaultSpecifier") imports.push({ kind: "default", local: s.local.name, source: st.source.value });
        else if (s.type === "ImportNamespaceSpecifier") imports.push({ kind: "namespace", local: s.local.name, source: st.source.value });
      }
    }
    if (st.type === "ExportNamedDeclaration") {
      if (st.declaration?.type === "VariableDeclaration") {
        for (const d of st.declaration.declarations) if (d.id?.type === "Identifier" && local.has(d.id.name)) exported.set(d.id.name, local.get(d.id.name));
      }
      for (const s of st.specifiers ?? []) {
        const from = s.local?.name ?? s.local?.value;
        const as = s.exported?.name ?? s.exported?.value;
        if (st.source) reexports.push({ from, as });
        else if (local.has(from)) exported.set(as, local.get(from));
      }
    }
    if (st.type === "ExportDefaultDeclaration") defaultExport = asNumber(fold(st.declaration, env));
  }
  return { program, code, file, local, fns, exported, reexports, imports, defaultExport };
}

/** Every constant the sources export, by name, with re-exports under another name followed; and default exports by file. */
export function exportedConstants(read) {
  const everywhere = new Map();
  const defaults = new Map();
  for (const r of read) {
    for (const [name, value] of r.exported) everywhere.set(name, value);
    if (r.defaultExport !== null) defaults.set(r.file, r.defaultExport);
  }
  for (let round = 0; round < 4; round++) {
    for (const r of read) for (const { from, as } of r.reexports) if (everywhere.has(from) && !everywhere.has(as)) everywhere.set(as, everywhere.get(from));
  }
  return { everywhere, defaults };
}

function resolveRelative(file, source) {
  if (!source.startsWith(".")) return [];
  const parts = file.split("/").slice(0, -1);
  for (const seg of source.split("/")) {
    if (seg === "..") parts.pop();
    else if (seg !== ".") parts.push(seg);
  }
  const base = parts.join("/");
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`];
}

const DAY_START_CALLS = new Set(["localDayStart", "startOfDayMs"]);
const DAY_START_TEXT = /day_?start/i;

/**
 * Counts the spellings of a day in one read file, and finds the grid's mistake (a day's start plus minutes · 60 000).
 * `exports` is what `exportedConstants` gathered from all sources.
 */
export function dayConstants(r, exports) {
  const { program, code, local, fns } = r;
  const imported = new Map();
  const namespaces = new Set();
  for (const imp of r.imports) {
    if (imp.kind === "named" && exports.everywhere.has(imp.name)) imported.set(imp.local, exports.everywhere.get(imp.name));
    if (imp.kind === "namespace") namespaces.add(imp.local);
    if (imp.kind === "default") {
      const hit = resolveRelative(r.file, imp.source).find((c) => exports.defaults.has(c));
      if (hit) imported.set(imp.local, exports.defaults.get(hit));
    }
  }
  const env = { local, imported, namespaces, fns, everywhere: exports.everywhere };
  const memo = new WeakMap();
  const value = (n) => {
    if (memo.has(n)) return memo.get(n);
    const v = asNumber(fold(n, env));
    memo.set(n, v);
    return v;
  };
  let count = 0;
  const lines = [];
  const lineOf = (n) => code.slice(0, n.start).split("\n").length;
  const unwrap = (n) => (n?.type === "ParenthesizedExpression" ? unwrap(n.expression) : n);
  const chain = (n, op) => {
    const out = [];
    const go = (m, sign) => {
      const u = unwrap(m);
      if (u.type === "BinaryExpression" && (u.operator === op || (op === "+" && u.operator === "-"))) {
        go(u.left, sign);
        go(u.right, u.operator === "-" ? -sign : sign);
      } else out.push({ node: u, sign });
    };
    go(n, 1);
    return out;
  };
  const isTop = (node, parent, op) => {
    const ops = op === "+" ? ["+", "-"] : ["*"];
    if (node.type !== "BinaryExpression" || !ops.includes(node.operator)) return false;
    return !(parent?.type === "BinaryExpression" && ops.includes(parent.operator)) && !(parent?.type === "ParenthesizedExpression");
  };
  const grid = [];
  // Helpers of the file that add a parameter's minutes to another parameter (`(s, m) => s + m * 60_000`).
  const minuteAdders = new Map();
  for (const [name, fn] of fns) {
    const body = unwrap(fn.body);
    if (body?.type !== "BinaryExpression" || body.operator !== "+") continue;
    const terms = chain(body, "+").map((t) => t.node);
    const base = terms.findIndex((t) => t.type === "Identifier" && fn.params.includes(t.name));
    const minutes = terms.some((t) => t.type === "BinaryExpression" && t.operator === "*" && chain(t, "*").some((f) => value(f.node) === MINUTE) && chain(t, "*").some((f) => value(f.node) === null));
    if (base >= 0 && minutes) minuteAdders.set(name, fn.params.indexOf(terms[base].name));
  }
  // Which names stand for a day's start, by scope: a parameter of the enclosing function shadows a name of the same
  // spelling elsewhere in the file (round 3: `startMs` of one function is not the `startMs` of another).
  const scopes = [{ params: new Set(), decls: new Map() }];
  const lookup = (name) => {
    for (let i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i].params.has(name)) return null;
      if (scopes[i].decls.has(name)) return scopes[i].decls.get(name);
    }
    return null;
  };
  const dayStartish = (n) => {
    const u = unwrap(n);
    const text = code.slice(u.start, u.end);
    if (DAY_START_TEXT.test(text)) return true;
    if (u.type === "CallExpression" && u.callee?.type === "Identifier" && DAY_START_CALLS.has(u.callee.name)) return true;
    if (u.type === "Identifier") return lookup(u.name)?.some((i) => DAY_START_TEXT.test(code.slice(i.start, i.end))) ?? false;
    return false;
  };
  const isFunction = (n) => n.type === "FunctionDeclaration" || n.type === "FunctionExpression" || n.type === "ArrowFunctionExpression";
  const walkScoped = (node, visit, parent = null) => {
    if (!node || typeof node.type !== "string") return;
    const fn = isFunction(node);
    if (fn) scopes.push({ params: new Set((node.params ?? []).filter((p) => p.type === "Identifier").map((p) => p.name)), decls: new Map() });
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && node.init) {
      const top = scopes[scopes.length - 1];
      top.decls.set(node.id.name, [...(top.decls.get(node.id.name) ?? []), node.init]);
    }
    visit(node, parent);
    for (const key in node) {
      if (key === "parent" || key === "type" || key === "start" || key === "end") continue;
      const value = node[key];
      if (value === null || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const child of value) if (child && typeof child === "object") walkScoped(child, visit, node);
      } else if (typeof value.type === "string") walkScoped(value, visit, node);
    }
    if (fn) scopes.pop();
  };

  walkScoped(program, (node, parent) => {
    // A declaration's name is no use of the constant; its initializer is.
    if (parent?.type === "VariableDeclarator" && parent.id === node) return;
    if (parent?.type === "ImportSpecifier" || parent?.type === "ExportSpecifier" || parent?.type === "ImportDefaultSpecifier" || parent?.type === "ImportNamespaceSpecifier") return;
    if ((parent?.type === "Property" || parent?.type === "ObjectProperty") && parent.key === node && !parent.computed) return;
    if (parent?.type === "MemberExpression" && parent.property === node && !parent.computed) return;
    // The grid's mistake: a day's start plus minutes · 60 000, as a sum or through a helper.
    if (isTop(node, parent, "+") && node.operator === "+") {
      const terms = chain(node, "+").map((t) => t.node);
      const minutes = terms.some((t) => t.type === "BinaryExpression" && t.operator === "*" && chain(t, "*").some((f) => value(f.node) === MINUTE) && chain(t, "*").some((f) => value(f.node) === null));
      if (minutes && terms.some((t) => !(t.type === "BinaryExpression" && t.operator === "*") && dayStartish(t))) grid.push(lineOf(node));
    }
    if (node.type === "CallExpression" && node.callee?.type === "Identifier" && minuteAdders.has(node.callee.name)) {
      const arg = node.arguments?.[minuteAdders.get(node.callee.name)];
      if (arg && dayStartish(arg)) grid.push(lineOf(node));
    }
    if (!/Literal|Identifier|BinaryExpression|ParenthesizedExpression|UnaryExpression|TSAsExpression|MemberExpression|CallExpression/.test(node.type)) return;
    const whole = value(node);
    // A chain of products counts when its known factors make one day: `days * 24 * 60 * 60 * 1000` parses as
    // `(((days * 24) * 60) * 60) * 1000`, where no single node is one day; so does `HOUR * (days * 24)`.
    if (isTop(node, parent, "*") && whole !== DAY) {
      const factors = chain(node, "*").map((f) => f.node);
      const known = factors.map(value).filter((v) => v !== null);
      // The literals alone may make the day where the whole is n days (`WINDOW_DAYS * 1440 * 60_000`).
      const literals = factors.filter((f) => /Literal/.test(f.type)).map(value).filter((v) => v !== null);
      const product = (values) => values.reduce((a, b) => a * b, 1);
      // Unless one known factor is a day on its own: that one is counted where it stands.
      if (known.length > 1 && !known.includes(DAY) && (product(known) === DAY || (literals.length > 1 && product(literals) === DAY))) {
        count += 1;
        lines.push(lineOf(node));
        return;
      }
    }
    // A chain of sums counts when its known terms make one day: `start + HALF + HALF`, `t + 12 * HOUR + 12 * HOUR`.
    if (isTop(node, parent, "+") && whole !== DAY) {
      const terms = chain(node, "+").map(({ node: n, sign }) => ({ v: value(n), sign }));
      const known = terms.filter((t) => t.v !== null);
      if (known.length > 1 && !known.some((t) => Math.abs(t.v) === DAY) && known.reduce((s, t) => s + t.sign * t.v, 0) === DAY) {
        count += 1;
        lines.push(lineOf(node));
        return;
      }
    }
    if (whole !== DAY) return;
    if (parent && value(parent) === DAY) return;
    count += 1;
    lines.push(lineOf(node));
  });
  return { count, lines, grid };
}
