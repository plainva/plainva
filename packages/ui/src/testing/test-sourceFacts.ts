import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * What a source file DOES, read from its syntax tree rather than from its
 * spelling (stability plan R18, finding S17). A test helper: no shipped module
 * imports it (`apps/desktop/src/test-sourceFacts.test.ts` fails the commit
 * otherwise), and it lives in `packages/ui` so that a change to it runs the
 * guards of BOTH shells in the local hooks (both apps depend on this package).
 *
 * The wiring guards of both shells used to hold a surface to its rules with
 * regular expressions over the file's text. Each rule is worth keeping, but
 * each pin also broke on a change that kept the rule: a line break inside a
 * call, two props in another order, a local renamed. So the guards ask
 * questions instead:
 *
 * - `code(file).calls("openCreate")` — is the function called, however the
 *   call is laid out, aliased (`import { x as y }`, `const { x: y } = …`),
 *   reached by a computed member (`a["openCreate"](…)`) or by `.call`/`.apply`?
 * - `code(file).renders("NoteContextSheet", { docked: true })` — is the
 *   element drawn with that attribute, in whatever order its props stand, as
 *   JSX or `createElement`, with props spread from an object literal or from a
 *   constant of the same file?
 * - `code(file).property("repeatTouched", true)` — is an object written with
 *   that member (`name: v`, shorthand, method, `["name"]: v`)?
 * - `code(file).uses("smtpHost")` — does the code reach the name under ANY
 *   spelling: identifier, property name, `obj["smtpHost"]`, an object key, a
 *   destructured binding, a string that IS the name? A word in the code the
 *   tree cannot explain (in a regular expression, say) throws rather than
 *   answering "no".
 * - `conditionsOf(node)` — under which tests does this node run: branches of
 *   `?:`, `if`, `&&`, `||`, an early `return`, and through a local helper or
 *   variable used in one place.
 *
 * WHERE a question is asked is part of the rule (review R18-1, S-1). `code(file)`
 * asks THAT file alone. A guard that held a place inside a file finds the place
 * first by its contract — an element by its test id, a function by the call it
 * makes — and asks `inside()` it. `code(file, { parts: true })` widens a
 * question to the file and its own parts (relative imports nothing else
 * imports) for the few rules whose inventory names a move into a part as
 * harmless; it refuses a shell (`App.tsx`, `routes.tsx`, `AppShell.tsx`) and
 * any file with more than `MAX_PARTS` parts, where the answer could come from
 * anywhere.
 *
 * Names in a question are the CONTRACT a rule is about — a shared function,
 * a prop of a component, a test id, a translation key, a class — never a local
 * variable of the file under test.
 *
 * Values are compared by value (`valueOf`): `'x'`, `"x"` and `` `x` `` are the
 * same string, a local `const KEY = "x"` in the same file is "x" too.
 *
 * Known limits, each held by a self-test so a change is seen:
 * - A function handed on as a value (`arr.forEach(fn)`, `onClick={fn}`) is no
 *   call of `fn`.
 * - Props spread from anything but an object literal or a same-file constant
 *   object (`{...props}`) are unknown: not present.
 * - A translation key built at run time (`t(\`a.${b}\`)`, `t(keys[i])`) and
 *   `<Trans i18nKey>` are no translation of a fixed key.
 * - Parts follow relative imports within one source root only: a part lifted
 *   into another package (`@plainva/ui`) is no part of the surface.
 * - CSS: a selector is matched literally (`:is(.a, .b)` is not `.a`); values
 *   are not computed (`var()`, `calc()` stay text).
 * - Direction (review R18-2): `conditionals()` resolves a LEADING `!` and
 *   `!==`/`!=` (the branches swap), and `||`/`??` run their right side in
 *   `else`. A negation INSIDE a compound test (`a && !b`) stays in the test:
 *   a question about one part asks `conditionsOf`, which reads the parts of a
 *   holding `&&` and of a failing `||` with their own direction (a failing
 *   `&&` says nothing about each part and is kept whole). `conditionsOf`
 *   reads an inequality as written (`holds` is about `a !== b`).
 * - `uses(name)`: a string that holds the name as a word COUNTS as a use (it may
 *   reach the name at run time: `pick(s, "account.smtpHost")`), except a
 *   translation key, a JSX attribute value, a module specifier and text shown
 *   on screen. A key built at run time (`"smtp" + "Host"`) is not seen.
 */

export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");

/**
 * What a value in a question may be: a literal, a pattern, or "present".
 * `true` means "present, whatever the value" — the VALUE true is `"true"`
 * (a bare JSX flag `<X docked />` is the value true). `false` is the value
 * false. Both are held by self-tests ("matchers: true is presence, …").
 */
export type Matcher = string | number | RegExp | boolean | ((text: string) => boolean);

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

/** The node's code without comments and with all whitespace runs as one space. */
/**
 * A text as a regular expression that matches exactly that text: every
 * character a pattern reads as syntax is escaped, the backslash included.
 * Not `-`: outside a class it is no syntax, and under the `u` flag `\-`
 * outside a class is an error. For a guard that builds a pattern from a name,
 * a class or a selector.
 */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

export function normalize(node: ts.Node, file: ts.SourceFile): string {
  let text: string;
  try {
    text = printer.printNode(ts.EmitHint.Unspecified, node, file);
  } catch {
    text = node.getText(file);
  }
  // A chain laid over several lines prints as `a() .b`; the dot binds tight.
  return text.replace(/\s+/g, " ").replace(/ (\??\.)(?=[A-Za-z_$#])/g, "$1").trim();
}

/** `x`, `(x)`, `x as T`, `x!`, `x satisfies T` → x. */
function bare(node: ts.Node): ts.Node {
  let n = node;
  while (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) || ts.isTypeAssertionExpression(n)) n = n.expression;
  return n;
}

/** Per file: `const NAME = <initializer>` declared once in the file. */
const constTables = new WeakMap<ts.SourceFile, Map<string, ts.Expression | null>>();
function constsOf(file: ts.SourceFile): Map<string, ts.Expression | null> {
  let table = constTables.get(file);
  if (table) return table;
  const t = new Map<string, ts.Expression | null>();
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isVariableDeclarationList(n.parent) && n.parent.flags & ts.NodeFlags.Const) {
      // Declared twice (shadowed in two scopes): not one value.
      t.set(n.name.text, t.has(n.name.text) ? null : n.initializer);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  constTables.set(file, (table = t));
  return table;
}

/** A local constant followed to its initializer (same file, declared once), up to three steps. */
function resolveConst(node: ts.Node, file: ts.SourceFile): ts.Node {
  let n = bare(node);
  for (let i = 0; i < 3 && ts.isIdentifier(n); i++) {
    const init = constsOf(file).get(n.text);
    if (!init) break;
    n = bare(init);
  }
  return n;
}

/** The literal value of a node (string, number, boolean), following same-file constants; else undefined. */
export function literalOf(node: ts.Node | undefined, file?: ts.SourceFile): string | number | boolean | undefined {
  if (!node) return undefined;
  let n = ts.isJsxExpression(node) ? node.expression : node;
  if (!n) return undefined;
  n = file ? resolveConst(n, file) : bare(n);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isNumericLiteral(n)) return Number(n.text);
  if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.MinusToken && ts.isNumericLiteral(n.operand)) return -Number(n.operand.text);
  if (n.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (n.kind === ts.SyntaxKind.FalseKeyword) return false;
  return undefined;
}

/**
 * A node's value for a comparison: a literal's value (string, number, boolean —
 * whatever its quotes, following same-file constants), else its normalized code.
 * Use this instead of `node.getText()`: the quotes are no part of a rule.
 */
export function valueOf(node: ts.Node, file: ts.SourceFile = node.getSourceFile()): string | number | boolean {
  const lit = literalOf(node, file);
  if (lit !== undefined) return lit;
  return normalize(ts.isJsxExpression(node) && node.expression ? node.expression : node, file);
}

/** Whether a value node answers a matcher: literals by their value, everything else by its normalized code. */
function matches(matcher: Matcher, node: ts.Node | undefined, file: ts.SourceFile): boolean {
  if (matcher === true) return true;
  if (!node) return false;
  const literal = literalOf(node, file);
  const inner = ts.isJsxExpression(node) && node.expression ? node.expression : node;
  const code = () => normalize(inner, file);
  if (typeof matcher === "number" || matcher === false) return literal === matcher;
  // A same-file constant (an object, a call) is also read as what it holds.
  const resolved = resolveConst(inner, file);
  const held = () => (resolved === bare(inner) ? undefined : normalize(resolved, file));
  const texts = literal !== undefined ? [String(literal), code()] : [code(), held()].filter((x): x is string => x !== undefined);
  if (typeof matcher === "string") return texts.includes(matcher);
  if (matcher instanceof RegExp) return texts.some((t) => matcher.test(t));
  return texts.some((t) => matcher(t));
}

/** The last name of a callee or tag: `foo`, `a.b.foo`, `a?.foo`, `a["foo"]`, `foo<T>`. */
function lastName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) {
    const lit = literalOf(node.argumentExpression);
    return typeof lit === "string" ? lit : undefined;
  }
  if (ts.isJsxNamespacedName(node)) return node.name.text;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return lastName(node.expression);
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  return undefined;
}

/** `a.b.c` for a property chain (`a["b"].c` alike, without calls in between), else the last name. */
function dottedName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const name = lastName(node);
    if (name === undefined) return undefined;
    const left = dottedName(node.expression);
    return left === undefined ? name : `${left}.${name}`;
  }
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return dottedName(node.expression);
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  return lastName(node);
}

/** A name in a question: `foo` is the last name; `a.foo` must end the dotted chain. */
function nameMatches(wanted: string | RegExp, node: ts.Node): boolean {
  if (wanted instanceof RegExp) {
    const dotted = dottedName(node);
    return dotted !== undefined && wanted.test(dotted);
  }
  if (!wanted.includes(".")) return lastName(node) === wanted;
  const dotted = dottedName(node);
  return dotted !== undefined && (dotted === wanted || dotted.endsWith(`.${wanted}`));
}

/** `{ a: 1 }`, `{ ["a"]: 1 }`, `{ "a": 1 }`, `{ a }`, `{ a() {} }` → "a". */
function memberName(name: ts.PropertyName | undefined, file: ts.SourceFile): string | undefined {
  if (!name) return undefined;
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name) || ts.isPrivateIdentifier(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  if (ts.isComputedPropertyName(name)) {
    const lit = literalOf(name.expression, file);
    return lit === undefined ? normalize(name, file) : String(lit);
  }
  return undefined;
}

export interface Located {
  /** Repository-relative path of the file the node stands in. */
  rel: string;
  node: ts.Node;
  file: ts.SourceFile;
  /** The node's code, normalized (see `normalize`). */
  text: string;
  /** 1-based line, for messages. */
  line: number;
  /** `rel:line`, for messages. */
  where: string;
  /** The facts inside this node only. */
  inside(): Facts;
}

export interface CallFact extends Located {
  node: ts.CallExpression | ts.NewExpression;
  /** The expression called: `foo`, `rowSel.toggle`; for `f.call(this, x)` it is `f`. */
  target: ts.Expression;
  /** The callee as written, normalized: `foo`, `rowSel.toggle`. */
  callee: string;
  /** The arguments (for `.call` without the `this`, for `.apply` the array literal's items). */
  args: readonly ts.Expression[];
  /** Whether the call's arguments answer the matchers, position by position (`undefined` = any). */
  argsMatch(...matchers: Array<Matcher | undefined>): boolean;
}

/** An attribute of an element: a JSX attribute or a member of `createElement`'s props / a spread object. */
export interface AttrFact {
  name: string;
  /** The value node; undefined for a bare JSX flag (`<X flag />`, i.e. `true`). */
  initializer?: ts.Node;
}

export interface ElementFact extends Located {
  node: ts.JsxElement | ts.JsxSelfClosingElement | ts.CallExpression;
  tag: string;
  /** Attribute names in source order (members of spread object literals and same-file constant objects included). */
  attrNames: readonly string[];
  attr(name: string): AttrFact | undefined;
  /** Whether the attribute is present and its value answers the matcher (a value that is a same-file constant is followed). */
  has(name: string, value?: Matcher): boolean;
}

export interface PropertyFact extends Located {
  node: ts.PropertyAssignment | ts.ShorthandPropertyAssignment | ts.MethodDeclaration | ts.GetAccessorDeclaration;
  name: string;
  value: ts.Node;
}

/**
 * A branch point, read WITH its direction (review R18-2): `test` is the
 * condition with every leading `!` (and parentheses) taken off, `negated` says
 * whether the code tested its opposite (an odd number of `!`, or `!==`/`!=`),
 * and `then`/`else` are what runs when the UNNEGATED test holds / fails.
 * `!x ? a : b` is `x ? b : a`; `!x && a()` runs `a()` in `else`; `x || a()`
 * and `x ?? a()` run `a()` in `else`. A missing branch is `else: null`, or a
 * `then` with no roots (it answers every question with "not there").
 */
export interface ConditionalFact {
  test: Facts;
  negated: boolean;
  then: Facts;
  else: Facts | null;
  at: Located;
}

export interface DeclarationFact {
  /** The declared name (a binding pattern as normalized code). */
  name: string;
  /** The initializer; for a function declaration the function itself. */
  init: Facts;
  at: Located;
}

export interface ConditionFact {
  /** The test as written, without a leading `!` (that is in `holds`). */
  test: Facts;
  /**
   * Whether the test, as written (`a !== b` included), is true where the node
   * runs. Unlike `conditionals()`, an inequality is not turned around here:
   * `if (shown !== undefined) x()` runs `x` where `shown !== undefined` holds.
   */
  holds: boolean;
  at: Located;
}

/** Per file, built once: every fact of the file in source order (pre-order, so sorted by `pos`). */
interface FileIndex {
  rel: string;
  file: ts.SourceFile;
  calls: CallFact[];
  elements: ElementFact[];
  properties: PropertyFact[];
  strings: Array<{ value: string; at: Located }>;
  /** Every place a name is reached: identifier, property name, string literal that is exactly a name. */
  names: Map<string, Located[]>;
  conditionals: ConditionalFact[];
  declarations: DeclarationFact[];
  functions: Located[];
}

const fileIndexes = new WeakMap<ts.SourceFile, FileIndex>();

function locate(rel: string, file: ts.SourceFile, node: ts.Node): Located {
  let text: string | undefined;
  let line: number | undefined;
  const fact = {
    rel,
    node,
    file,
    inside: () => new Facts([{ rel, file, node }]),
  };
  // Lazy: most facts are never printed.
  Object.defineProperty(fact, "text", { get: () => (text ??= normalize(node, file)), enumerable: true });
  Object.defineProperty(fact, "line", { get: () => (line ??= file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1), enumerable: true });
  Object.defineProperty(fact, "where", { get: () => `${rel}:${(fact as unknown as Located).line}`, enumerable: true });
  return fact as unknown as Located;
}

const isCreateElement = (call: ts.CallExpression) => lastName(call.expression) === "createElement" && call.arguments.length >= 1;

function indexFile(rel: string, file: ts.SourceFile): FileIndex {
  const cached = fileIndexes.get(file);
  if (cached) return cached;
  const index: FileIndex = { rel, file, calls: [], elements: [], properties: [], strings: [], names: new Map(), conditionals: [], declarations: [], functions: [] };
  const one = (node: ts.Node) => new Facts([{ rel, file, node }]);
  /** A branch point with its direction: leading `!` and `!==`/`!=` resolved, the branches swapped to match. */
  const branch = (cond: ts.Expression, whenTrue: ts.Node | undefined, whenFalse: ts.Node | undefined, at: ts.Node) => {
    let test: ts.Expression = cond;
    let negated = false;
    for (;;) {
      if (ts.isParenthesizedExpression(test)) test = test.expression;
      else if (ts.isPrefixUnaryExpression(test) && test.operator === ts.SyntaxKind.ExclamationToken) {
        test = test.operand;
        negated = !negated;
      } else break;
    }
    if (ts.isBinaryExpression(test) && [ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(test.operatorToken.kind)) negated = !negated;
    const [yes, no] = negated ? [whenFalse, whenTrue] : [whenTrue, whenFalse];
    index.conditionals.push({ test: one(test), negated, then: yes ? one(yes) : new Facts([]), else: no ? one(no) : null, at: locate(rel, file, at) });
  };
  const addName = (name: string, node: ts.Node) => {
    const list = index.names.get(name) ?? [];
    list.push(locate(rel, file, node));
    index.names.set(name, list);
  };
  const call = (node: ts.CallExpression | ts.NewExpression, target: ts.Expression, args: readonly ts.Expression[]) => {
    const fact = locate(rel, file, node) as CallFact;
    Object.assign(fact, {
      target,
      args,
      argsMatch: (...ms: Array<Matcher | undefined>) => ms.every((m, i) => m === undefined || matches(m, args[i], file)),
    });
    Object.defineProperty(fact, "callee", { get: () => normalize(target, file), enumerable: true });
    index.calls.push(fact);
  };
  /** The members of an object literal (or a same-file constant object), spreads of such flattened. */
  const membersOf = (obj: ts.Node, depth = 0): AttrFact[] => {
    const o = resolveConst(obj, file);
    if (!ts.isObjectLiteralExpression(o) || depth > 3) return [];
    const out: AttrFact[] = [];
    for (const p of o.properties) {
      if (ts.isSpreadAssignment(p)) out.push(...membersOf(p.expression, depth + 1));
      else if (ts.isPropertyAssignment(p)) out.push({ name: memberName(p.name, file) ?? "", initializer: p.initializer });
      else if (ts.isShorthandPropertyAssignment(p)) out.push({ name: p.name.text, initializer: p.name });
      else if (ts.isMethodDeclaration(p)) out.push({ name: memberName(p.name, file) ?? "", initializer: p });
    }
    return out;
  };
  const element = (node: ElementFact["node"], tag: string, attrs: AttrFact[]) => {
    // A later attribute of the same name wins, as in React.
    const attr = (name: string) => [...attrs].reverse().find((a) => a.name === name);
    const fact = locate(rel, file, node) as ElementFact;
    Object.assign(fact, {
      tag,
      attrNames: attrs.map((a) => a.name),
      attr,
      has: (name: string, value: Matcher = true) => {
        const a = attr(name);
        if (!a) return false;
        // `<X flag />` is `flag={true}`.
        if (!a.initializer) return value === true || value === "true" || (value instanceof RegExp && value.test("true")) || (typeof value === "function" && value("true"));
        return matches(value, a.initializer, file);
      },
    });
    index.elements.push(fact);
  };
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      const args = [...(node.arguments ?? [])];
      call(node, node.expression, args);
      // `f.call(self, a)` / `f.apply(self, [a])` call `f`.
      const e = node.expression;
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(e) && (e.name.text === "call" || e.name.text === "apply")) {
        const rest = e.name.text === "call" ? args.slice(1) : args[1] && ts.isArrayLiteralExpression(bare(args[1])) ? [...(bare(args[1]) as ts.ArrayLiteralExpression).elements] : [];
        call(node, e.expression, rest);
      }
      if (ts.isCallExpression(node) && isCreateElement(node)) {
        const head = bare(node.arguments[0]);
        const tag = ts.isStringLiteral(head) ? head.text : normalize(head, file);
        element(node, tag, node.arguments[1] ? membersOf(node.arguments[1]) : []);
      }
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const attrs: AttrFact[] = [];
      for (const a of opening.attributes.properties) {
        if (ts.isJsxAttribute(a)) attrs.push({ name: ts.isIdentifier(a.name) ? a.name.text : `${a.name.namespace.text}:${a.name.name.text}`, initializer: a.initializer });
        else if (a.expression) attrs.push(...membersOf(a.expression));
      }
      element(node, normalize(opening.tagName, file), attrs);
    }
    if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ((ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) && ts.isObjectLiteralExpression(node.parent))) {
      const name = memberName(node.name, file) ?? normalize(node.name, file);
      const value = ts.isPropertyAssignment(node) ? node.initializer : ts.isShorthandPropertyAssignment(node) ? node.name : node;
      const fact = locate(rel, file, node) as PropertyFact;
      Object.assign(fact, { name, value });
      index.properties.push(fact);
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      index.strings.push({ value: node.text, at: locate(rel, file, node) });
      // A string that IS a name reaches it (`obj["name"]`, `{ ["name"]: v }`, `get(o, "name")`).
      if (/^[A-Za-z_$][\w$]*$/.test(node.text)) addName(node.text, node);
    } else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) index.strings.push({ value: node.text, at: locate(rel, file, node) });
    else if (ts.isJsxText(node) && node.text.trim()) index.strings.push({ value: node.text.trim(), at: locate(rel, file, node) });
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) addName(node.text, node);
    if (ts.isConditionalExpression(node)) branch(node.condition, node.whenTrue, node.whenFalse, node);
    else if (ts.isIfStatement(node)) branch(node.expression, node.thenStatement, node.elseStatement, node);
    else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) branch(node.left, node.right, undefined, node);
    else if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind)) branch(node.left, undefined, node.right, node);
    if (ts.isVariableDeclaration(node) && node.initializer) index.declarations.push({ name: normalize(node.name, file), init: one(node.initializer), at: locate(rel, file, node) });
    else if (ts.isFunctionDeclaration(node) && node.name && node.body) index.declarations.push({ name: node.name.text, init: one(node), at: locate(rel, file, node) });
    if (ts.isFunctionLike(node) && "body" in node && node.body) index.functions.push(locate(rel, file, node));
    ts.forEachChild(node, visit);
  };
  visit(file);
  fileIndexes.set(file, index);
  return index;
}

/** The comment ranges of a file (never scanned inside JSX text). */
const commentTables = new WeakMap<ts.SourceFile, Array<[number, number]>>();
function commentsOf(file: ts.SourceFile): Array<[number, number]> {
  let out = commentTables.get(file);
  if (out) return out;
  const seen = new Set<number>();
  const list: Array<[number, number]> = [];
  const text = file.text;
  const take = (ranges: ts.CommentRange[] | undefined) => {
    for (const r of ranges ?? []) if (!seen.has(r.pos)) {
      seen.add(r.pos);
      list.push([r.pos, r.end]);
    }
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) return;
    take(ts.getLeadingCommentRanges(text, node.pos));
    take(ts.getTrailingCommentRanges(text, node.end));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  commentTables.set(file, (out = list));
  return out;
}

/**
 * Where a name stands in a file's code in a form the tree does not explain (a
 * regular expression, say): positions, per file and name, computed once.
 */
const unexplainedTables = new WeakMap<ts.SourceFile, Map<string, number[]>>();
/**
 * The strings that hold the name as a word and may reach it at run time (review
 * R18-2, P18): a path a getter follows (`pick(s, "account.smtpHost")`), a key
 * built into a template. Not counted: a string that IS the name (that is a name
 * already), a translation key (`account.smtpHost` handed to `t`), a JSX attribute value
 * (a test id, a class), a module specifier, and text shown on screen.
 */
function reachingStrings(rel: string, index: FileIndex, name: string): Array<{ at: Located }> {
  const word = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`);
  const out: Array<{ at: Located }> = [];
  let translators: Set<string> | undefined;
  for (const s of index.strings) {
    if (s.value === name || !word.test(s.value)) continue;
    const node = s.at.node;
    if (ts.isJsxText(node)) continue;
    let p: ts.Node = node.parent;
    while (p && (ts.isParenthesizedExpression(p) || ts.isTemplateSpan(p) || ts.isTemplateExpression(p) || ts.isJsxExpression(p))) p = p.parent;
    if (!p) continue;
    if (ts.isJsxAttribute(p) || ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) continue;
    if (ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword) continue;
    if (ts.isCallExpression(p) && p.arguments[0] && (p.arguments[0] === node || p.arguments[0].pos <= node.pos && node.end <= p.arguments[0].end)) {
      translators ??= translatorsOf(rel, index.file);
      const callee = lastName(p.expression);
      if (callee && translators.has(callee)) continue;
    }
    out.push({ at: s.at });
  }
  return out;
}

function unexplained(index: FileIndex, name: string): number[] {
  let table = unexplainedTables.get(index.file);
  if (!table) unexplainedTables.set(index.file, (table = new Map()));
  const hit = table.get(name);
  if (hit) return hit;
  const text = index.file.text;
  const comments = commentsOf(index.file);
  const word = new RegExp(`(?<![\\w$])${escapeRegExp(name)}(?![\\w$])`, "g");
  // Spans that explain a word: identifiers and strings by that name, any
  // string holding it (a string that REACHES the name is counted as a use by
  // `usesOf`, see `reachingStrings`), and comments.
  const spans: Array<[number, number]> = [...comments];
  for (const at of index.names.get(name) ?? []) spans.push([at.node.getStart(index.file), at.node.end]);
  for (const s of index.strings) if (s.value.includes(name)) spans.push([s.at.node.getStart(index.file), s.at.node.end]);
  const literals = (n: ts.Node) => {
    if (ts.isRegularExpressionLiteral(n) && n.text.includes(name)) spans.push([n.getStart(index.file), n.end]);
    ts.forEachChild(n, literals);
  };
  if (text.includes(name)) literals(index.file);
  const out: number[] = [];
  for (const m of text.matchAll(word)) {
    const at = m.index ?? 0;
    if (!spans.some(([s, e]) => s <= at && at < e)) out.push(at);
  }
  // A regular expression is code the questions cannot read: name it.
  const regexHits: number[] = [];
  const regex = (n: ts.Node) => {
    if (ts.isRegularExpressionLiteral(n) && word.test(n.text)) regexHits.push(n.getStart(index.file));
    word.lastIndex = 0;
    ts.forEachChild(n, regex);
  };
  if (text.includes(name)) regex(index.file);
  const all = [...out, ...regexHits].sort((a, b) => a - b);
  table.set(name, all);
  return all;
}

/** Entries of a pre-ordered list whose node lies within the root. */
function within<T extends { node: ts.Node } | { at: Located }>(list: readonly T[], root: ts.Node, file: ts.SourceFile): T[] {
  if (root === file) return list as T[];
  const nodeOf = (x: T) => ("node" in x ? x.node : x.at.node);
  // Pre-order: `pos` never decreases. Find the first entry at or after the root.
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (nodeOf(list[mid]).pos < root.pos) lo = mid + 1;
    else hi = mid;
  }
  const out: T[] = [];
  for (let i = lo; i < list.length; i++) {
    const n = nodeOf(list[i]);
    if (n.pos >= root.end) break;
    if (n.end <= root.end && n.pos >= root.pos && isWithin(n, root)) out.push(list[i]);
  }
  return out;
}

function isWithin(node: ts.Node, root: ts.Node): boolean {
  for (let n: ts.Node | undefined = node; n; n = n.parent) if (n === root) return true;
  return false;
}

/** The facts of a set of subtrees. */
export class Facts {
  private cache = new Map<string, unknown>();

  constructor(
    /** The roots the questions are asked of, with their files. */
    readonly roots: ReadonlyArray<{ rel: string; file: ts.SourceFile; node: ts.Node }>,
  ) {}

  /** Repository-relative paths of the files these facts were read from. */
  get files(): string[] {
    return [...new Set(this.roots.map((r) => r.rel))];
  }

  /** `rel:line` of each root, for messages. */
  get where(): string {
    return this.roots.map((r) => `${r.rel}:${r.file.getLineAndCharacterOfPosition(r.node.getStart(r.file)).line + 1}`).join(", ");
  }

  /** The code of every root, normalized, joined by a blank line. For a shape no question covers. */
  get text(): string {
    return this.memo("text", () => this.roots.map((r) => normalize(r.node, r.file)).join("\n\n"));
  }

  private memo<T>(key: string, make: () => T): T {
    if (ASKED) for (const r of this.roots) noteAsked(r.rel);
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const value = make();
    this.cache.set(key, value);
    return value;
  }

  private slice<K extends "calls" | "elements" | "properties" | "strings" | "conditionals" | "declarations" | "functions">(key: K): FileIndex[K] {
    return this.memo(`slice:${key}`, () => {
      const out: unknown[] = [];
      for (const r of this.roots) out.push(...within(indexFile(r.rel, r.file)[key] as never[], r.node, r.file));
      return out as FileIndex[K];
    });
  }

  /** Every call of a function or method by that name (`foo`, `a.foo`, or a pattern over the dotted callee). */
  callsOf(name: string | RegExp): CallFact[] {
    if (typeof name !== "string") return this.slice("calls").filter((c) => nameMatches(name, c.target));
    // A name also answers through the locals it is bound to in these files
    // (`const { name: local } = …`, `import { name as local }`).
    const [head, ...rest] = name.split(".");
    const tail = rest.length ? `.${rest.join(".")}` : "";
    const wanted = [name, ...this.aliasesOf(head).map((a) => `${a}${tail}`)];
    return this.slice("calls").filter((c) => wanted.some((w) => nameMatches(w, c.target)));
  }

  /** The locals a name is bound to anywhere in the files of these facts, under another spelling. */
  aliasesOf(name: string): string[] {
    const out = new Set<string>();
    for (const file of new Set(this.roots.map((r) => r.file))) for (const local of aliasTable(file).get(name) ?? []) out.add(local);
    return [...out];
  }

  /** Whether the function is called; with matchers, with arguments that answer them. */
  calls(name: string | RegExp, ...args: Array<Matcher | undefined>): boolean {
    return this.callsOf(name).some((c) => c.argsMatch(...args));
  }

  /** How often the function is called (with arguments that answer the matchers). */
  callCount(name: string | RegExp, ...args: Array<Matcher | undefined>): number {
    return this.callsOf(name).filter((c) => c.argsMatch(...args)).length;
  }

  /** Every element with that tag (`Foo`, `div`, `Foo.Bar`), JSX or `createElement`. */
  elementsOf(tag: string | RegExp): ElementFact[] {
    return this.slice("elements").filter((e) => (typeof tag === "string" ? e.tag === tag : tag.test(e.tag)));
  }

  /** Every element whose attributes answer the matchers, whatever its tag. */
  elementsWith(attrs: Record<string, Matcher>): ElementFact[] {
    return this.slice("elements").filter((e) => Object.entries(attrs).every(([k, v]) => e.has(k, v)));
  }

  /** The one element that answers the matchers (a test id, say) — throws when there is none or several. */
  element(attrs: Record<string, Matcher>, tag?: string | RegExp): ElementFact {
    const hits = (tag === undefined ? this.slice("elements") : this.elementsOf(tag)).filter((e) => Object.entries(attrs).every(([k, v]) => e.has(k, v)));
    if (hits.length !== 1) throw new Error(`${this.files.join(", ")}: expected one element with ${JSON.stringify(attrs, (_k, v) => (v instanceof RegExp ? String(v) : v))}, found ${hits.length}${hits.length ? ` (${hits.map((h) => h.where).join(", ")})` : ""}`);
    return hits[0];
  }

  /** Whether an element with that tag is drawn, with attributes that answer the matchers (in any order). */
  renders(tag: string | RegExp, attrs: Record<string, Matcher> = {}): boolean {
    return this.elementsOf(tag).some((e) => Object.entries(attrs).every(([k, v]) => e.has(k, v)));
  }

  /** Every object member by that name (`name: value`, shorthand, method, `["name"]: value`). */
  propertiesOf(name: string): PropertyFact[] {
    return this.slice("properties").filter((p) => p.name === name);
  }

  /** Whether an object is written with that member, its value answering the matcher. */
  property(name: string, value: Matcher = true): boolean {
    return this.propertiesOf(name).some((p) => matches(value, p.value, p.file));
  }

  /** Every place a string (literal, template part or JSX text) answers the matcher; a string matcher is a substring. */
  stringsWhere(m: string | RegExp): Located[] {
    return this.slice("strings")
      .filter((s) => (typeof m === "string" ? s.value.includes(m) : m.test(s.value)))
      .map((s) => s.at);
  }

  /** Whether a string says it (a string matcher is a substring). */
  mentions(m: string | RegExp): boolean {
    return this.stringsWhere(m).length > 0;
  }

  /** Whether a string is exactly this value. */
  saysExactly(value: string): boolean {
    return this.slice("strings").some((s) => s.value === value);
  }

  /**
   * Every place the code reaches a name: an identifier, a property name, a
   * string that is exactly the name (`obj["name"]`, `{ ["name"]: v }`). Throws
   * when the name stands in these files in a form the tree does not explain
   * (in a regular expression, say): a question must not answer "no" for code
   * it cannot read.
   */
  usesOf(name: string): Located[] {
    return this.memo(`uses:${name}`, () => {
      const out: Located[] = [];
      // Only an identifier-shaped name can be reached; anything else (a binding pattern's code) is no name.
      if (!/^[A-Za-z_$#][\w$]*$/.test(name)) return out;
      for (const r of this.roots) {
        const index = indexFile(r.rel, r.file);
        const odd = unexplained(index, name).filter((pos) => r.node === r.file || (r.node.getStart(r.file) <= pos && pos < r.node.end));
        if (odd.length) {
          const { line } = r.file.getLineAndCharacterOfPosition(odd[0]);
          throw new Error(`${r.rel}:${line + 1}: "${name}" stands in the code in a form the syntax questions cannot read (${r.file.text.split("\n")[line].trim().slice(0, 120)})`);
        }
        out.push(...within(index.names.get(name) ?? [], r.node, r.file));
        out.push(...within(reachingStrings(r.rel, index, name), r.node, r.file).map((x) => x.at));
      }
      return out;
    });
  }

  /** Whether the code reaches that name at all (see `usesOf`). */
  uses(name: string): boolean {
    return this.usesOf(name).length > 0;
  }

  /** The facts of the given nodes' subtrees. */
  within(nodes: ReadonlyArray<Pick<Located, "rel" | "file" | "node">>): Facts {
    return new Facts(nodes.map((n) => ({ rel: n.rel, file: n.file, node: n.node })));
  }

  /** The facts of each function (declaration, arrow, method) that answers the predicate. */
  functionsWhere(test: (f: Facts) => boolean): Facts[] {
    return this.slice("functions")
      .map((f) => f.inside())
      .filter(test);
  }

  /** Every conditional (`?:`, `if`, `&&`/`||`/`??` guard) with its test and branches as facts. */
  conditionals(): ConditionalFact[] {
    return this.slice("conditionals");
  }

  /** Every variable declared with an initializer, and every named function declaration. */
  declarations(): DeclarationFact[] {
    return this.slice("declarations");
  }

  /**
   * The local names a call's result is bound to, whatever the file calls them:
   * `const x = callee()` → x; `const { field: y } = callee()` → y for `field`;
   * `const [a, b] = callee()` → b for index 1.
   */
  bindings(callee: string, field?: string | number): string[] {
    return this.memo(`bindings:${callee}:${field}`, () => {
      const out: string[] = [];
      for (const d of this.declarations()) {
        const node = d.at.node;
        if (!ts.isVariableDeclaration(node) || !node.initializer) continue;
        let init: ts.Node = node.initializer;
        while (ts.isAwaitExpression(init) || ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
        if (!(ts.isCallExpression(init) || ts.isNewExpression(init)) || !nameMatches(callee, init.expression)) continue;
        const name = node.name;
        if (field === undefined && ts.isIdentifier(name)) out.push(name.text);
        else if (typeof field === "string" && ts.isObjectBindingPattern(name)) {
          for (const el of name.elements) {
            const key = el.propertyName ? memberName(el.propertyName, d.at.file) : ts.isIdentifier(el.name) ? el.name.text : undefined;
            if (key === field && ts.isIdentifier(el.name)) out.push(el.name.text);
          }
        } else if (typeof field === "number" && ts.isArrayBindingPattern(name)) {
          const el = name.elements[field];
          if (el && ts.isBindingElement(el) && ts.isIdentifier(el.name)) out.push(el.name.text);
        }
      }
      return out;
    });
  }

  /**
   * What a caller names a field of a hook's (or any call's) result: the local a
   * destructuring binds it to (`const { swipeFor: s } = useRows()` → `s`),
   * `kit.field` for a result kept whole, and `const { field: x } = kit` later on.
   */
  fieldNames(hook: string, field: string): string[] {
    return this.memo(`fieldNames:${hook}:${field}`, () => {
      const out = new Set<string>(this.bindings(hook, field));
      for (const kit of this.bindings(hook)) {
        out.add(`${kit}.${field}`);
        for (const d of this.declarations()) {
          const decl = d.at.node;
          if (!ts.isVariableDeclaration(decl) || !decl.initializer || !ts.isObjectBindingPattern(decl.name)) continue;
          const init = bare(decl.initializer);
          if (!ts.isIdentifier(init) || init.text !== kit) continue;
          for (const el of decl.name.elements) {
            const key = el.propertyName ? memberName(el.propertyName, d.at.file) : ts.isIdentifier(el.name) ? el.name.text : undefined;
            if (key === field && ts.isIdentifier(el.name)) out.add(el.name.text);
          }
        }
      }
      return [...out];
    });
  }

  /** Every call of a hook's field, by whatever name the caller gives it (see `fieldNames`). */
  fieldCalls(hook: string, field: string): CallFact[] {
    const names = new Set(this.fieldNames(hook, field));
    return this.slice("calls").filter((c) => {
      const d = dottedName(c.target);
      return d !== undefined && names.has(d);
    });
  }

  /**
   * What a function hands out under a field name: the value of `field` in every
   * object literal it returns (a `return {…}`, an arrow's `({…})` body, an
   * object in a returned tuple), a local followed to its initializer.
   */
  returned(field: string): Facts[] {
    return this.memo(`returned:${field}`, () => {
      const out: Facts[] = [];
      for (const { rel, file, node: root } of this.roots) {
        const decls = indexFile(rel, file).declarations;
        const take = (obj: ts.ObjectLiteralExpression) => {
          for (const p of obj.properties) {
            if (ts.isSpreadAssignment(p) || memberName(p.name, file) !== field) continue;
            const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : ts.isMethodDeclaration(p) ? p : undefined;
            if (!value) continue;
            const v = bare(value);
            if (ts.isIdentifier(v)) {
              const d = decls.find((x) => x.name === v.text);
              if (d) {
                out.push(d.init);
                continue;
              }
            }
            out.push(new Facts([{ rel, file, node: value }]));
          }
        };
        const visit = (n: ts.Node) => {
          let e: ts.Node | undefined;
          if (ts.isReturnStatement(n) && n.expression) e = n.expression;
          else if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) e = n.body;
          if (e) e = bare(e);
          if (e && ts.isObjectLiteralExpression(e)) take(e);
          else if (e && ts.isArrayLiteralExpression(e)) for (const el of e.elements) if (ts.isObjectLiteralExpression(el)) take(el);
          ts.forEachChild(n, visit);
        };
        visit(root);
      }
      return out;
    });
  }

  /**
   * The local names the translation function goes by in these files: `t`,
   * whatever `useTranslation()` hands out as `t`, an import of `t`, a binding
   * of `i18n.t`, and a parameter typed as a translate function (`TFunction`,
   * `Translate…`, a type alias of a `(key) => string` signature).
   */
  translators(): Set<string> {
    return this.memo("translators", () => {
      const names = new Set<string>();
      for (const r of new Map(this.roots.map((x) => [x.file, x])).values()) for (const n of translatorsOf(r.rel, r.file)) names.add(n);
      return names;
    });
  }

  /** Every translation call (`t(key, …)`, `i18n.t(key)`), with a first argument that answers the matcher (a same-file constant key is followed). */
  translations(key?: Matcher): CallFact[] {
    const names = this.translators();
    return this.slice("calls").filter((c) => {
      const callee = c.target;
      const isT = (ts.isIdentifier(callee) && names.has(callee.text)) || (ts.isPropertyAccessExpression(callee) && callee.name.text === "t");
      return isT && (key === undefined || c.argsMatch(key));
    });
  }

  /** Whether the code shows the translation key, however its translate function is called locally. */
  translates(key: Matcher): boolean {
    return this.translations(key).length > 0;
  }

  /**
   * The conditions under which a node runs, innermost first: each test with
   * whether it holds there. Reads `?:`, `if`/`else`, `&&`, `||`, an earlier
   * `if (test) return;` in the same block, `!` (into `holds`), and continues
   * from the one place a local helper function or a local variable holding the
   * node is used.
   */
  conditionsOf(at: Pick<Located, "rel" | "file" | "node">): ConditionFact[] {
    const { rel, file } = at;
    const out: ConditionFact[] = [];
    const push = (test: ts.Expression, holds: boolean): void => {
      let t = bare(test);
      let h = holds;
      while (ts.isPrefixUnaryExpression(t) && t.operator === ts.SyntaxKind.ExclamationToken) {
        t = bare(t.operand);
        h = !h;
      }
      // A conjunction that holds holds in each part; a disjunction that fails
      // fails in each part: read the parts with their own direction.
      if (ts.isBinaryExpression(t) && ((h && t.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) || (!h && t.operatorToken.kind === ts.SyntaxKind.BarBarToken))) {
        push(t.left, h);
        push(t.right, h);
        return;
      }
      out.push({ test: new Facts([{ rel, file, node: t }]), holds: h, at: locate(rel, file, test) });
    };
    const exits = (s: ts.Statement): boolean => {
      if (ts.isReturnStatement(s) || ts.isThrowStatement(s) || ts.isContinueStatement(s) || ts.isBreakStatement(s)) return true;
      if (ts.isBlock(s)) return s.statements.length > 0 && exits(s.statements[s.statements.length - 1]);
      return false;
    };
    const seen = new Set<ts.Node>();
    let child: ts.Node = at.node;
    for (let n: ts.Node | undefined = at.node.parent; n; child = n, n = n.parent) {
      if (ts.isConditionalExpression(n)) {
        if (child === n.whenTrue) push(n.condition, true);
        else if (child === n.whenFalse) push(n.condition, false);
      } else if (ts.isIfStatement(n)) {
        if (child === n.thenStatement) push(n.expression, true);
        else if (child === n.elseStatement) push(n.expression, false);
      } else if (ts.isBinaryExpression(n) && child === n.right) {
        if (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) push(n.left, true);
        else if (n.operatorToken.kind === ts.SyntaxKind.BarBarToken) push(n.left, false);
      } else if (ts.isBlock(n) || ts.isSourceFile(n) || ts.isCaseClause(n) || ts.isDefaultClause(n)) {
        const statements = n.statements as ts.NodeArray<ts.Statement>;
        if (statements.includes(child as ts.Statement)) for (const s of statements) {
          if (s === child) break;
          if (ts.isIfStatement(s) && !s.elseStatement && exits(s.thenStatement)) push(s.expression, false);
          else if (ts.isIfStatement(s) && s.elseStatement && exits(s.elseStatement) && !exits(s.thenStatement)) push(s.expression, true);
        }
      }
      // Leaving a local helper or a local variable: continue where it is used, if that is one place.
      let named: ts.Identifier | undefined;
      if ((ts.isFunctionDeclaration(n) && n.name) || (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name))) named = n.name as ts.Identifier;
      if (named && !seen.has(n)) {
        seen.add(n);
        const uses = (indexFile(rel, file).names.get(named.text) ?? []).filter((u) => u.node !== named && ts.isIdentifier(u.node));
        if (uses.length === 1) {
          // The loop's step moves on from the place of use.
          n = uses[0].node;
          continue;
        }
      }
    }
    return out;
  }

  /**
   * The state that decides whether an element is drawn: every
   * `const [value, setValue] = useState(…)` whose value is the test of a
   * conditional that draws the tag. Returns the pairs by their local names.
   */
  gatesOf(tag: string | RegExp): Array<{ value: string; setter: string }> {
    return this.memo(`gatesOf:${String(tag)}`, () => {
      const pairs: Array<{ value: string; setter: string }> = [];
      for (const d of this.declarations()) {
        const decl = d.at.node;
        if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState")) continue;
        const [v, s] = decl.name.elements;
        if (!v || !s || !ts.isBindingElement(v) || !ts.isBindingElement(s) || !ts.isIdentifier(v.name) || !ts.isIdentifier(s.name)) continue;
        pairs.push({ value: v.name.text, setter: s.name.text });
      }
      if (!pairs.length) return pairs;
      const drawn = this.conditionals().filter((c) => c.then.renders(tag));
      return pairs.filter((p) => drawn.some((c) => c.test.uses(p.value)));
    });
  }

  /**
   * Whether an expression depends on a name: it refers to it, or to a local
   * whose initializer does (followed through the declarations of these files).
   */
  dependsOn(node: ts.Node, name: string, depth = 4): boolean {
    const byName = this.memo("declsByName", () => {
      const m = new Map<string, DeclarationFact[]>();
      for (const d of this.declarations()) {
        const names: string[] = [];
        const collect = (b: ts.Node) => {
          if (ts.isIdentifier(b)) names.push(b.text);
          else if (ts.isObjectBindingPattern(b) || ts.isArrayBindingPattern(b)) for (const e of b.elements) if (ts.isBindingElement(e)) collect(e.name);
        };
        const dn = d.at.node;
        collect(ts.isVariableDeclaration(dn) ? dn.name : ts.isFunctionDeclaration(dn) && dn.name ? dn.name : dn);
        for (const n of names) m.set(n, [...(m.get(n) ?? []), d]);
      }
      return m;
    });
    const seen = new Set<string>();
    const refersTo = (n: ts.Node, left: number): boolean => {
      let hit = false;
      const visit = (x: ts.Node) => {
        if (hit) return;
        if (ts.isIdentifier(x)) {
          if (x.text === name) {
            hit = true;
            return;
          }
          if (left > 0 && !seen.has(x.text)) {
            seen.add(x.text);
            for (const d of byName.get(x.text) ?? []) {
              if (refersTo(d.init.roots[0].node, left - 1)) {
                hit = true;
                return;
              }
            }
          }
        } else if ((ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) && x.text === name && ts.isElementAccessExpression(x.parent)) {
          hit = true;
          return;
        }
        ts.forEachChild(x, visit);
      };
      visit(n);
      return hit;
    };
    return refersTo(node, depth);
  }

  /** The value a constant is declared with (`const NAME = 500` → 500), its code when it is no literal, or undefined. */
  constant(name: string): string | number | boolean | undefined {
    for (const d of this.declarations()) {
      if (d.name !== name) continue;
      const lit = literalOf(d.init.roots[0].node, d.at.file);
      if (lit !== undefined) return lit;
      return d.init.text;
    }
    return undefined;
  }
}

const aliasTables = new WeakMap<ts.SourceFile, Map<string, string[]>>();

/** Per file: name -> the locals it is bound to under another spelling (`{ name: local }`, `import { name as local }`). */
function aliasTable(file: ts.SourceFile): Map<string, string[]> {
  let table = aliasTables.get(file);
  if (table) return table;
  const t = new Map<string, string[]>();
  const add = (name: string | undefined, local: string) => {
    if (name === undefined || name === local) return;
    const list = t.get(name) ?? [];
    if (!list.includes(local)) list.push(local);
    t.set(name, list);
  };
  const visit = (n: ts.Node) => {
    if (ts.isBindingElement(n) && n.propertyName && ts.isIdentifier(n.name)) add(memberName(n.propertyName, file), n.name.text);
    if (ts.isImportSpecifier(n) && n.propertyName) add(n.propertyName.text, n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(file);
  aliasTables.set(file, (table = t));
  return table;
}

const translatorTables = new WeakMap<ts.SourceFile, Set<string>>();

/** Per file: the local names its translate function goes by (see `Facts.translators`). */
function translatorsOf(rel: string, file: ts.SourceFile): Set<string> {
  let names = translatorTables.get(file);
  if (names) return names;
  const whole = new Facts([{ rel, file, node: file }]);
  const found = new Set<string>(["t", ...whole.bindings("useTranslation", "t"), ...whole.bindings("getFixedT")]);
  // `const tr = i18n.t.bind(i18n)` / `const tr = i18n.t`.
  for (const d of whole.declarations()) if (ts.isVariableDeclaration(d.at.node) && /^\w+(\.\w+)*\.t(\.bind\(.*\))?$/.test(d.init.text)) found.add(d.name);
  // Type aliases of a translate function (`type RowActionT = (key: string, …) => string`).
  const tTypes = new Set<string>();
  ts.forEachChild(file, (n) => {
    if (ts.isTypeAliasDeclaration(n) && /^(TFunction|Translate\w*)\b|^\(\s*\w+\s*:\s*string\b[^)]*\)\s*=>\s*string\b/.test(n.type.getText(file))) tTypes.add(n.name.text);
  });
  const visit = (n: ts.Node) => {
    if (ts.isImportSpecifier(n) && (n.propertyName ?? n.name).text === "t") found.add(n.name.text);
    if ((ts.isParameter(n) || ts.isPropertySignature(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name)) {
      const type = "type" in n && n.type ? n.type.getText(file) : "";
      if (/^(TFunction|Translate\w*|typeof t)\b/.test(type) || tTypes.has(type) || /^\(\s*(key|k|_|s)\b[^)]*\)\s*=>\s*string/.test(type)) found.add(n.name.text);
      // `{ t: tr }` out of a props object or `useTranslation()`.
      if (ts.isBindingElement(n) && n.propertyName && ts.isIdentifier(n.propertyName) && n.propertyName.text === "t") found.add(n.name.text);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  translatorTables.set(file, (names = found));
  return names;
}

/** The nearest ancestor of a node (the node itself included) that answers the test. */
export function enclosing(node: ts.Node, test: (n: ts.Node) => boolean): ts.Node | undefined {
  for (let n: ts.Node | undefined = node; n; n = n.parent) if (test(n)) return n;
  return undefined;
}

/* --------------------------------------------------------------- files -- */

const texts = new Map<string, string>();

/** A repository file's text, read once per process. A missing file throws. */
export function sourceFile(rel: string): string {
  let text = texts.get(rel);
  if (text === undefined) {
    text = readFileSync(join(REPO, rel), "utf8");
    texts.set(rel, text);
  }
  return text;
}

const parsed = new Map<string, ts.SourceFile>();

function scriptKind(rel: string): ts.ScriptKind {
  return rel.endsWith(".tsx") ? ts.ScriptKind.TSX : rel.endsWith(".ts") || rel.endsWith(".mts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
}

function parse(rel: string): ts.SourceFile {
  let file = parsed.get(rel);
  if (!file) {
    file = ts.createSourceFile(rel, sourceFile(rel), ts.ScriptTarget.Latest, true, scriptKind(rel));
    parsed.set(rel, file);
  }
  return file;
}

/** The source root a file belongs to (`apps/mobile/src`, `packages/ui/src`). */
function rootOf(rel: string): string {
  const m = /^((?:apps|packages)\/[^/]+\/src)\//.exec(rel);
  return m ? m[1] : dirname(rel);
}

const IS_TEST = /\.(test|spec)\.tsx?$/;

/** The shipped TypeScript files under a source root (no tests, no `test-*` helpers). */
export function shippedFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    let entries: string[];
    try {
      entries = readdirSync(join(REPO, dir));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry === "node_modules" || entry === "dist" || entry === "target" || entry.startsWith(".")) continue;
      const rel = `${dir}/${entry}`;
      if (statSync(join(REPO, rel)).isDirectory()) walk(rel);
      else if (/\.tsx?$/.test(entry) && !IS_TEST.test(entry) && !/\.d\.ts$/.test(entry) && !entry.startsWith("test-")) out.push(rel);
    }
  };
  walk(root);
  return out.sort();
}

/** Resolve a relative module specifier against a file (`./x` → `x.ts(x)` or `x/index.ts(x)`). */
export function resolveRelative(from: string, spec: string, exists: (rel: string) => boolean = (r) => existsSync(join(REPO, r))): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, "");
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (/\.tsx?$/.test(candidate) && exists(candidate)) return candidate;
  }
  return undefined;
}

/** The module specifiers a file's text imports: static (not type-only), re-exports and `import()`. */
export function importSpecifiers(text: string, rel = "x.tsx"): string[] {
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, scriptKind(rel));
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      // A type-only import brings no code with it.
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      if (!typeOnly) out.push(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      out.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

const importsCache = new Map<string, string[]>();

/** The relative imports of a repository file, resolved. */
export function relativeImports(rel: string): string[] {
  let hit = importsCache.get(rel);
  if (!hit) {
    hit = [...new Set(importSpecifiers(sourceFile(rel), rel).map((s) => resolveRelative(rel, s)).filter((x): x is string => !!x))];
    importsCache.set(rel, hit);
  }
  return hit;
}

const importersCache = new Map<string, Map<string, Set<string>>>();

/** Who imports whom within a source root: module -> the shipped modules importing it. */
function importersIn(root: string): Map<string, Set<string>> {
  let map = importersCache.get(root);
  if (map) return map;
  map = new Map();
  for (const rel of shippedFiles(root)) {
    for (const dep of relativeImports(rel)) {
      if (!map.has(dep)) map.set(dep, new Set());
      map.get(dep)!.add(rel);
    }
  }
  importersCache.set(root, map);
  return map;
}

/**
 * The file and its own parts over a given import graph: every module it
 * imports within the root that nothing outside the file and its parts imports,
 * transitively. Exposed with the graph as a parameter for the self-test.
 */
export function closureIn(rel: string, root: string, importsOf: (r: string) => string[], importersOf: (r: string) => ReadonlySet<string> | undefined): string[] {
  const own = new Set<string>([rel]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const member of [...own]) {
      for (const dep of importsOf(member)) {
        if (own.has(dep) || IS_TEST.test(dep) || !dep.startsWith(`${root}/`)) continue;
        const by = importersOf(dep) ?? new Set<string>();
        if ([...by].every((i) => own.has(i))) {
          own.add(dep);
          grew = true;
        }
      }
    }
  }
  return [...own];
}

/** A repository file and its own parts (see `closureIn`). */
export function closureOf(rel: string): string[] {
  const root = rootOf(rel);
  const importers = importersIn(root);
  return closureIn(rel, root, relativeImports, (r) => importers.get(r));
}

/** The shells: they import nearly everything, so "the shell and its parts" would answer from anywhere. */
export const SHELLS: readonly string[] = ["apps/mobile/src/App.tsx", "apps/mobile/src/routes.tsx", "apps/desktop/src/AppShell.tsx", "apps/desktop/src/App.tsx"];

/** The most parts a question may be widened to: past that the answer could come from anywhere in the surface. */
export const MAX_PARTS = 12;

export interface CodeOptions {
  /** Kept for readability at call sites: a question asks the file alone unless `parts` is set. */
  alone?: boolean;
  /**
   * Ask the file AND its own parts — only for a rule whose inventory names a
   * move into a part as harmless. Refused for a shell and above `MAX_PARTS`.
   */
  parts?: boolean;
}

/**
 * Evidence only: with `PLAINVA_FACTS_LOG=<path>`, every (test file, test,
 * product file) a question reads is appended to that file once, so the
 * per-file vacancy run knows which tests ask which file.
 */
const ASKED: Set<string> | undefined = process.env.PLAINVA_FACTS_LOG ? new Set() : undefined;
function noteAsked(rel: string): void {
  type Task = { name: string; suite?: Task; file?: Task };
  let t = (globalThis as unknown as { __vitest_worker__?: { current?: Task } }).__vitest_worker__?.current;
  const file = t?.file?.name ?? "?";
  const names: string[] = [];
  for (; t && t.file !== t; t = t.suite) if (t.name) names.unshift(t.name);
  const line = `${file}\t${names.join(" ") || "(module)"}\t${rel}\n`;
  if (ASKED!.has(line)) return;
  ASKED!.add(line);
  appendFileSync(process.env.PLAINVA_FACTS_LOG!, line);
}

/** Files left out of every question, for the per-file vacancy run of the evidence (`PLAINVA_FACTS_DROP=a,b`). */
const DROPPED = new Set((process.env.PLAINVA_FACTS_DROP ?? "").split(",").filter(Boolean));

const codeCache = new Map<string, Facts>();

/** The facts of one or more files (repository-relative): each file alone, or with its own parts (`parts: true`). */
export function code(rels: string | readonly string[], options: CodeOptions = {}): Facts {
  const list = typeof rels === "string" ? [rels] : [...rels];
  const key = `${options.parts ? "P" : "A"}|${list.join("|")}`;
  const hit = codeCache.get(key);
  if (hit) return hit;
  const files = new Set<string>();
  for (const rel of list) {
    if (!options.parts) {
      files.add(rel);
      continue;
    }
    if (SHELLS.includes(rel)) throw new Error(`${rel} is a shell: ask it alone (code(file)), or find the place by its contract first`);
    const own = closureOf(rel);
    if (own.length > MAX_PARTS + 1) throw new Error(`${rel} has ${own.length - 1} own parts (more than ${MAX_PARTS}): find the place by its contract and ask it alone`);
    for (const f of own) files.add(f);
  }
  const facts = new Facts(
    [...files]
      .filter((rel) => {
        if (!DROPPED.has(rel)) return true;
        sourceFile(rel); // a missing file still throws
        return false;
      })
      .map((rel) => {
        const file = parse(rel);
        return { rel, file, node: file };
      }),
  );
  codeCache.set(key, facts);
  return facts;
}

/** The facts of a code snippet — for a guard's test of its own question. */
export function snippet(text: string, kind: "ts" | "tsx" = "tsx"): Facts {
  const rel = `snippet.${kind}`;
  const file = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, kind === "tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return new Facts([{ rel, file, node: file }]);
}

/* ------------------------------------------------------------------ CSS -- */

export interface CssRule {
  /** The selectors of the rule's list, each with its whitespace collapsed (nesting resolved: `&` replaced, else a descendant). */
  selectors: readonly string[];
  /** The declarations in source order: [property, value]. Custom properties keep their case. */
  decls: ReadonlyArray<readonly [string, string]>;
  /** The at-rules the rule stands in, outermost first, normalized (`@media (min-width: 600px)`). */
  at: readonly string[];
  /** 1-based line of the rule's selector. */
  line: number;
  /** The body as written, comments removed. */
  body: string;
}

function stripCssComments(text: string): string {
  // Keep line breaks so line numbers stay true; a comment inside a string is no comment.
  let out = "";
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop - 1;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Split at a separator outside parentheses, brackets and strings. */
function splitTop(text: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === sep && depth === 0) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }
  out.push(text.slice(start));
  return out;
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** A nested selector list resolved against its parents (`&` replaced, else a descendant). */
function nestSelectors(parents: readonly string[] | null, prelude: string): string[] {
  const own = splitTop(prelude, ",").map(collapse).filter(Boolean);
  if (!parents) return own;
  return parents.flatMap((p) => own.map((s) => (s.includes("&") ? s.replace(/&/g, p) : `${p} ${s}`)));
}

export function parseCss(text: string): CssRule[] {
  const src = stripCssComments(text);
  const rules: CssRule[] = [];
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  const declOf = (statement: string): readonly [string, string] | null => {
    const d = statement.trim();
    const colon = d.indexOf(":");
    if (!d || colon < 0) return null;
    const prop = d.slice(0, colon).trim();
    return [prop.startsWith("--") ? prop : prop.toLowerCase(), collapse(d.slice(colon + 1))] as const;
  };
  /** Parse a block's content from `from`; returns the index after its closing brace. */
  function block(from: number, selectors: string[] | null, at: string[], bodyStart: number, ruleLine: number): number {
    let i = from;
    let stmt = i;
    let depth = 0;
    let quote: string | null = null;
    const decls: Array<readonly [string, string]> = [];
    const close = (end: number) => {
      if (selectors) {
        const tail = declOf(src.slice(stmt, end));
        if (tail) decls.push(tail);
        rules.push({ selectors, decls, at, line: ruleLine, body: src.slice(bodyStart, end) });
      }
    };
    while (i < src.length) {
      const ch = src[i];
      if (quote) {
        if (ch === "\\") i++;
        else if (ch === quote) quote = null;
        i++;
        continue;
      }
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "[") depth++;
      else if (ch === ")" || ch === "]") depth--;
      else if (depth === 0 && ch === "}") {
        close(i);
        return i + 1;
      } else if (depth === 0 && ch === ";") {
        if (selectors) {
          const d = declOf(src.slice(stmt, i));
          if (d) decls.push(d);
        }
        stmt = i + 1;
      } else if (depth === 0 && ch === "{") {
        const raw = src.slice(stmt, i);
        const prelude = collapse(raw);
        const line = lineAt(stmt + (raw.length - raw.trimStart().length));
        i = prelude.startsWith("@") ? block(i + 1, selectors, [...at, prelude], i + 1, line) : block(i + 1, nestSelectors(selectors, prelude), at, i + 1, line);
        stmt = i;
        continue;
      }
      i++;
    }
    close(i);
    return i;
  }
  block(0, null, [], 0, 1);
  // A rule is pushed when it closes; nested ones close first. Source order is the order rules START in.
  return rules.sort((a, b) => a.line - b.line);
}

/** Properties where one is the shorthand of the other (`border-top` / `border-top-width`, `overflow` / `overflow-x`). */
const NOT_A_LONGHAND = /radius|^border-(collapse|spacing|image)|^flex-(direction|wrap|flow)$|^overflow-(wrap|anchor|clip-margin)$|^outline-offset$|^font-(feature|variation|kerning|optical|palette|synthesis|size-adjust)/;
function sameFamily(a: string, b: string): boolean {
  if (a === b || a.startsWith("-") || b.startsWith("-")) return a === b;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return long.startsWith(`${short}-`) && !NOT_A_LONGHAND.test(long);
}

export interface StyleFacts {
  rules: readonly CssRule[];
  /** Every rule whose selector list holds the selector (whitespace-insensitive), optionally inside an at-rule that answers `at`. */
  rulesFor(selector: string, at?: RegExp | null): CssRule[];
  /**
   * The value of a property for the selector (top level unless `at` is given):
   * the declaration that wins — the last one, unless an earlier one is
   * `!important` and the later is not. A shorthand or longhand of the property
   * that wins instead is answered as `"prop: value"` (so `border-top-width: 0`
   * after `border-top: 1px solid` is no longer `1px solid`).
   */
  decl(selector: string, prop: string, at?: RegExp | null): string | undefined;
  /** Whether the selector exists at all, anywhere. */
  has(selector: string): boolean;
  /**
   * `file:line` for a message: the rule whose declaration of the property wins
   * (as `decl` reads it), else the last rule for the selector, else the file
   * with "no rule for <selector>".
   */
  where(selector: string, prop?: string, at?: RegExp | null): string;
}

const styleCache = new Map<string, StyleFacts>();

/** The rules of a stylesheet (repository-relative path), or of a CSS text with `fromText`. */
export function styles(rel: string, fromText?: string): StyleFacts {
  const cached = fromText === undefined ? styleCache.get(rel) : undefined;
  if (cached) return cached;
  if (fromText === undefined && DROPPED.has(rel)) sourceFile(rel);
  const rules = fromText === undefined && DROPPED.has(rel) ? [] : parseCss(fromText ?? sourceFile(rel));
  const want = (s: string) => collapse(s);
  const inAt = (r: CssRule, at: RegExp | null | undefined) => (at === undefined ? r.at.length === 0 : at === null ? true : r.at.some((a) => at.test(a)));
  const facts: StyleFacts = {
    rules,
    rulesFor: (selector, at) => rules.filter((r) => r.selectors.includes(want(selector)) && inAt(r, at)),
    decl: (selector, prop, at) => {
      const win = winning(selector, prop, at);
      if (!win) return undefined;
      return win.p === prop ? win.v : `${win.p}: ${win.v}`;
    },
    has: (selector) => rules.some((r) => r.selectors.includes(want(selector))),
    where: (selector, prop, at) => {
      const name = rel;
      const win = prop === undefined ? undefined : winning(selector, prop, at);
      const rule = win?.rule ?? facts.rulesFor(selector, at === undefined ? null : at).pop();
      return rule ? `${name}:${rule.line}` : `${name} (no rule for ${selector})`;
    },
  };
  function winning(selector: string, prop: string, at: RegExp | null | undefined) {
    let win: { p: string; v: string; important: boolean; rule: CssRule } | undefined;
    for (const r of facts.rulesFor(selector, at)) {
      for (const [p, v] of r.decls) {
        if (!sameFamily(p, prop)) continue;
        const important = /!\s*important\s*$/i.test(v);
        if (!win || important || !win.important) win = { p, v, important, rule: r };
      }
    }
    return win;
  }
  if (fromText === undefined) styleCache.set(rel, facts);
  return facts;
}
