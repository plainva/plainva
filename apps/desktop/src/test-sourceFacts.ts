import { existsSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import ts from "typescript";
import { REPO, sourceFile, sourceTexts } from "./test-sourceTree";

/**
 * What a source file DOES, read from its syntax tree rather than from its
 * spelling (stability plan R18, finding S17).
 *
 * The wiring guards of both shells used to hold a surface to its rules with
 * regular expressions over the file's text: `/openCreate\(/`, `/<NoteContextSheet\b[^>]*\bdocked\b/`,
 * `/const weekStart = useWeekStartDay\(\)/`. Each of them is a rule worth
 * keeping — "the calendar writes through the shared rules", "the third column
 * IS the context sheet, docked" — but each also broke on a change that kept
 * the rule: a line break inside a call, two props in another order, a local
 * renamed, a sub-component moved into a file of its own. A guard that is red
 * for the harmless change and the real one alike teaches people to rewrite the
 * guard, and the next real one goes through with it.
 *
 * So the guards ask questions instead:
 *
 * - `code(file).calls("openCreate")` — is the function called (directly or as
 *   a method), however the call is laid out?
 * - `code(file).renders("NoteContextSheet", { docked: true })` — is the
 *   element drawn with that attribute, in whatever order its props stand?
 * - `code(file).property("repeatTouched", "true")` — is the object written
 *   with that member?
 * - `code(file).mentions("pim.seriesThis")` — does a string say it?
 *
 * A question is asked of the file AND of every module it imports relatively,
 * transitively, within its own source root ("the surface and what it is built
 * from"): a part moved out of a screen into a file next to it still answers
 * for the screen. `code(file, { alone: true })` asks the one file.
 *
 * Names in a question are the CONTRACT a rule is about — a shared function,
 * a prop of a component, a test id, a translation key, a class — never a local
 * variable of the file under test: those may be renamed freely, and a
 * question that names one is a pin again.
 *
 * `styles(file)` is the same for a stylesheet: the declarations of a
 * selector, merged over every rule that names it, in whatever order and
 * grouping they are written.
 */

/** What a value in a question may be: a literal, a pattern, or "present". */
export type Matcher = string | RegExp | true | ((text: string) => boolean);

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });

/** The node's code without comments and with all whitespace runs as one space. */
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

function literalOf(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isJsxExpression(node)) return literalOf(node.expression);
  if (ts.isParenthesizedExpression(node)) return literalOf(node.expression);
  return undefined;
}

/** Whether a value node answers a matcher: literals by their value, everything else by its normalized code. */
function matches(matcher: Matcher, node: ts.Node | undefined, file: ts.SourceFile): boolean {
  if (matcher === true) return true;
  if (!node) return false;
  const literal = literalOf(node);
  const inner = ts.isJsxExpression(node) && node.expression ? node.expression : node;
  const text = literal ?? normalize(inner, file);
  if (typeof matcher === "string") return text === matcher || normalize(inner, file) === matcher;
  if (matcher instanceof RegExp) return matcher.test(text) || (literal !== undefined && matcher.test(normalize(inner, file)));
  return matcher(text);
}

/** The last name of a callee or tag: `foo`, `a.b.foo`, `a?.foo`, `foo<T>`. */
function lastName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return literalOf(node.argumentExpression);
  if (ts.isJsxNamespacedName(node)) return node.name.text;
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node)) return lastName(node.expression);
  if (node.kind === ts.SyntaxKind.ThisKeyword) return "this";
  return undefined;
}

/** `a.b.c` for a property chain (without calls in between), else the last name. */
function dottedName(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) {
    const left = dottedName(node.expression);
    return left === undefined ? node.name.text : `${left}.${node.name.text}`;
  }
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node)) return dottedName(node.expression);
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

export interface Located {
  /** Repository-relative path of the file the node stands in. */
  rel: string;
  node: ts.Node;
  file: ts.SourceFile;
  /** The node's code, normalized (see `normalize`). */
  text: string;
  /** 1-based line, for messages. */
  line: number;
  /** The facts inside this node only. */
  inside(): Facts;
}

export interface CallFact extends Located {
  node: ts.CallExpression | ts.NewExpression;
  /** The callee as written, normalized: `foo`, `rowSel.toggle`. */
  callee: string;
  args: readonly ts.Expression[];
  /** Whether the call's arguments answer the matchers, position by position (`undefined` = any). */
  argsMatch(...matchers: Array<Matcher | undefined>): boolean;
}

export interface ElementFact extends Located {
  node: ts.JsxElement | ts.JsxSelfClosingElement;
  tag: string;
  /** Attribute names in source order (spreads are left out). */
  attrNames: readonly string[];
  attr(name: string): ts.JsxAttribute | undefined;
  /** Whether the attribute is present and its value answers the matcher. */
  has(name: string, value?: Matcher): boolean;
}

export interface PropertyFact extends Located {
  node: ts.PropertyAssignment | ts.ShorthandPropertyAssignment;
  name: string;
  value: ts.Node;
}

interface Index {
  calls: CallFact[];
  elements: ElementFact[];
  properties: PropertyFact[];
  /** Every string a literal, a template part or a JSX text holds. */
  strings: Array<{ value: string; at: Located }>;
  /** Every identifier and property name the code refers to. */
  names: Map<string, Located[]>;
}

/** The facts of a set of subtrees. */
export class Facts {
  private index?: Index;

  constructor(
    /** The roots the questions are asked of, with their files. */
    readonly roots: ReadonlyArray<{ rel: string; file: ts.SourceFile; node: ts.Node }>,
    /** The facts these are a part of (a file's, for an element or a branch): names bound there still count here. */
    readonly parent?: Facts,
  ) {}

  /** Repository-relative paths of the files these facts were read from. */
  get files(): string[] {
    return [...new Set(this.roots.map((r) => r.rel))];
  }

  /** The code of every root, normalized, joined by a blank line. For a shape no question covers. */
  get text(): string {
    return this.roots.map((r) => normalize(r.node, r.file)).join("\n\n");
  }

  private located<T extends object>(rel: string, file: ts.SourceFile, node: ts.Node, extra?: T): Located & T {
    let text: string | undefined;
    const fact = {
      rel,
      node,
      file,
      line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1,
      inside: () => new Facts([{ rel, file, node }], this),
      ...extra,
    };
    // Lazy: most facts are never printed.
    Object.defineProperty(fact, "text", { get: () => (text ??= normalize(node, file)), enumerable: true });
    return fact as unknown as Located & T;
  }

  private build(): Index {
    const index: Index = { calls: [], elements: [], properties: [], strings: [], names: new Map() };
    for (const { rel, file, node: root } of this.roots) {
      const visit = (node: ts.Node) => {
        if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
          const args = [...(node.arguments ?? [])];
          const call = node;
          index.calls.push(
            this.located(rel, file, node, {
              get callee() {
                return normalize(call.expression, file);
              },
              args,
              argsMatch: (...ms: Array<Matcher | undefined>) => ms.every((m, i) => m === undefined || matches(m, args[i], file)),
            }) as unknown as CallFact,
          );
        }
        if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
          const opening = ts.isJsxElement(node) ? node.openingElement : node;
          const attrs = opening.attributes.properties.filter(ts.isJsxAttribute);
          const nameOf = (a: ts.JsxAttribute) => (ts.isIdentifier(a.name) ? a.name.text : `${a.name.namespace.text}:${a.name.name.text}`);
          const attr = (name: string) => attrs.find((a) => nameOf(a) === name);
          index.elements.push(
            this.located(rel, file, node, {
            tag: normalize(opening.tagName, file),
            attrNames: attrs.map(nameOf),
            attr,
            has: (name: string, value: Matcher = true) => {
              const a = attr(name);
              if (!a) return false;
              // `<X flag />` is `flag={true}`.
              if (!a.initializer) return value === true || value === "true" || (value instanceof RegExp && value.test("true"));
              return matches(value, a.initializer, file);
            },
            }) as unknown as ElementFact,
          );
        }
        if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
          const name = ts.isIdentifier(node.name) || ts.isStringLiteral(node.name) || ts.isNumericLiteral(node.name) ? node.name.text : normalize(node.name, file);
          index.properties.push(
            this.located(rel, file, node, { name, value: ts.isPropertyAssignment(node) ? node.initializer : node.name }) as unknown as PropertyFact,
          );
        }
        if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) index.strings.push({ value: node.text, at: this.located(rel, file, node) });
        else if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) index.strings.push({ value: node.text, at: this.located(rel, file, node) });
        else if (ts.isJsxText(node) && node.text.trim()) index.strings.push({ value: node.text.trim(), at: this.located(rel, file, node) });
        if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
          const list = index.names.get(node.text) ?? [];
          list.push(this.located(rel, file, node));
          index.names.set(node.text, list);
        }
        ts.forEachChild(node, visit);
      };
      visit(root);
    }
    return index;
  }

  private get idx(): Index {
    return (this.index ??= this.build());
  }

  /** Every call of a function or method by that name (`foo`, `a.foo`, or a pattern over the dotted callee). */
  callsOf(name: string | RegExp): CallFact[] {
    if (typeof name !== "string") return this.idx.calls.filter((c) => nameMatches(name, c.node.expression));
    // A name also answers through the locals it is bound to in these files
    // (`const { name: local } = …`, `import { name as local }`): a renamed alias
    // is still the same function.
    const [head, ...rest] = name.split(".");
    const tail = rest.length ? `.${rest.join(".")}` : "";
    const wanted = [name, ...this.aliasesOf(head).map((a) => `${a}${tail}`)];
    return this.idx.calls.filter((c) => wanted.some((w) => nameMatches(w, c.node.expression)));
  }

  /**
   * The locals a name is bound to anywhere in the files of these facts, under
   * another spelling: `const { name: local } = …` and `import { name as local }`.
   */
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

  /** Every element with that tag (`Foo`, `div`, `Foo.Bar`). */
  elementsOf(tag: string | RegExp): ElementFact[] {
    return this.idx.elements.filter((e) => (typeof tag === "string" ? e.tag === tag : tag.test(e.tag)));
  }

  /** Every element whose attributes answer the matchers, whatever its tag. */
  elementsWith(attrs: Record<string, Matcher>): ElementFact[] {
    return this.idx.elements.filter((e) => Object.entries(attrs).every(([k, v]) => e.has(k, v)));
  }

  /** Whether an element with that tag is drawn, with attributes that answer the matchers (in any order). */
  renders(tag: string | RegExp, attrs: Record<string, Matcher> = {}): boolean {
    return this.elementsOf(tag).some((e) => Object.entries(attrs).every(([k, v]) => e.has(k, v)));
  }

  /** Every object member by that name (`name: value` or shorthand `name`). */
  propertiesOf(name: string): PropertyFact[] {
    return this.idx.properties.filter((p) => p.name === name);
  }

  /** Whether an object is written with that member, its value answering the matcher. */
  property(name: string, value: Matcher = true): boolean {
    return this.propertiesOf(name).some((p) => matches(value, p.value, p.file));
  }

  /** Every place a string (literal, template part or JSX text) answers the matcher; a string matcher is a substring. */
  stringsWhere(m: string | RegExp): Located[] {
    return this.idx.strings
      .filter((s) => (typeof m === "string" ? s.value.includes(m) : m.test(s.value)))
      .map((s) => s.at);
  }

  /** Whether a string says it (a string matcher is a substring). */
  mentions(m: string | RegExp): boolean {
    return this.stringsWhere(m).length > 0;
  }

  /** Whether a string is exactly this value. */
  saysExactly(value: string): boolean {
    return this.idx.strings.some((s) => s.value === value);
  }

  /** Every place an identifier or property name is referred to. */
  usesOf(name: string): Located[] {
    return this.idx.names.get(name) ?? [];
  }

  /** Whether the code refers to that name at all (an identifier or a property). */
  uses(name: string): boolean {
    return this.usesOf(name).length > 0;
  }

  /** The facts of the subtrees that answer the predicate (e.g. one element and what it holds). */
  within(nodes: ReadonlyArray<Located>): Facts {
    return new Facts(nodes.map((n) => ({ rel: n.rel, file: n.file, node: n.node })), this);
  }

  /** The facts of each function (declaration, arrow, method) that answers the predicate. */
  functionsWhere(test: (f: Facts) => boolean): Facts[] {
    const out: Facts[] = [];
    for (const { rel, file, node: root } of this.roots) {
      const visit = (node: ts.Node) => {
        if (ts.isFunctionLike(node) && "body" in node && node.body) {
          const f = new Facts([{ rel, file, node }], this);
          if (test(f)) out.push(f);
        }
        ts.forEachChild(node, visit);
      };
      visit(root);
    }
    return out;
  }

  /** Every conditional (`?:`, `if`, `&&`/`||` guard) with its test and branches as facts. */
  conditionals(): Array<{ test: Facts; then: Facts; else: Facts | null; at: Located }> {
    const out: Array<{ test: Facts; then: Facts; else: Facts | null; at: Located }> = [];
    for (const { rel, file, node: root } of this.roots) {
      const one = (node: ts.Node) => new Facts([{ rel, file, node }], this);
      const visit = (node: ts.Node) => {
        if (ts.isConditionalExpression(node)) out.push({ test: one(node.condition), then: one(node.whenTrue), else: one(node.whenFalse), at: this.located(rel, file, node) });
        else if (ts.isIfStatement(node)) out.push({ test: one(node.expression), then: one(node.thenStatement), else: node.elseStatement ? one(node.elseStatement) : null, at: this.located(rel, file, node) });
        else if (ts.isBinaryExpression(node) && (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || node.operatorToken.kind === ts.SyntaxKind.BarBarToken || node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken))
          out.push({ test: one(node.left), then: one(node.right), else: null, at: this.located(rel, file, node) });
        ts.forEachChild(node, visit);
      };
      visit(root);
    }
    return out;
  }

  /** Every variable declared with an initializer, by the shape of that initializer. */
  declarations(): Array<{ name: string; init: Facts; at: Located }> {
    const out: Array<{ name: string; init: Facts; at: Located }> = [];
    for (const { rel, file, node: root } of this.roots) {
      const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && node.initializer) {
          out.push({ name: normalize(node.name, file), init: new Facts([{ rel, file, node: node.initializer }], this), at: this.located(rel, file, node) });
        }
        ts.forEachChild(node, visit);
      };
      visit(root);
    }
    return out;
  }

  /**
   * The local names a call's result is bound to, whatever the file calls them:
   * `const x = callee()` → x; `const { field: y } = callee()` → y for `field`;
   * `const [a, b] = callee()` → b for index 1. This is how a question reaches
   * "the selection the hook returned" without naming the variable.
   */
  bindings(callee: string, field?: string | number): string[] {
    const out: string[] = [];
    for (const { node: root } of this.roots) {
      const visit = (node: ts.Node) => {
        if (ts.isVariableDeclaration(node) && node.initializer) {
          let init: ts.Node = node.initializer;
          while (ts.isAwaitExpression(init) || ts.isParenthesizedExpression(init) || ts.isAsExpression(init) || ts.isNonNullExpression(init)) init = init.expression;
          if ((ts.isCallExpression(init) || ts.isNewExpression(init)) && nameMatches(callee, init.expression)) {
            const name = node.name;
            if (field === undefined && ts.isIdentifier(name)) out.push(name.text);
            else if (typeof field === "string" && ts.isObjectBindingPattern(name)) {
              for (const el of name.elements) {
                const key = el.propertyName ? (ts.isIdentifier(el.propertyName) || ts.isStringLiteral(el.propertyName) ? el.propertyName.text : undefined) : ts.isIdentifier(el.name) ? el.name.text : undefined;
                if (key === field && ts.isIdentifier(el.name)) out.push(el.name.text);
              }
            } else if (typeof field === "number" && ts.isArrayBindingPattern(name)) {
              const el = name.elements[field];
              if (el && ts.isBindingElement(el) && ts.isIdentifier(el.name)) out.push(el.name.text);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(root);
    }
    return out;
  }

  /**
   * What a caller names a field of a hook's (or any call's) result: the local a
   * destructuring binds it to (`const { swipeFor: s } = useRows()` → `s`) and
   * `kit.field` for a result kept whole (`const kit = useRows()` → `kit.swipeFor`).
   * The field is the hook's contract; the locals are the caller's own.
   */
  fieldNames(hook: string, field: string): string[] {
    const out = new Set<string>(this.bindings(hook, field));
    for (const kit of this.bindings(hook)) {
      out.add(`${kit}.${field}`);
      // `const { field: x } = kit` later on.
      for (const d of this.declarations()) {
        const decl = d.at.node as ts.VariableDeclaration;
        if (d.init.text !== kit || !ts.isObjectBindingPattern(decl.name)) continue;
        for (const el of decl.name.elements) {
          const key = el.propertyName ? el.propertyName.getText(d.at.file) : el.name.getText(d.at.file);
          if (key === field && ts.isIdentifier(el.name)) out.add(el.name.text);
        }
      }
    }
    return [...out];
  }

  /** Every call of a hook's field, by whatever name the caller gives it (see `fieldNames`). */
  fieldCalls(hook: string, field: string): CallFact[] {
    const names = new Set(this.fieldNames(hook, field));
    return this.idx.calls.filter((c) => names.has(c.callee));
  }

  /**
   * What a function hands out under a field name: the value of `field` in every
   * object literal it returns (a `return {…}` or an arrow's `({…})` body), with a
   * local followed to its initializer. This is the hook's side of the contract:
   * `return { onPointerUp: up }` and `return { onPointerUp }` answer alike.
   */
  returned(field: string): Facts[] {
    const out: Facts[] = [];
    const decls = this.declarations();
    for (const { rel, file, node: root } of this.roots) {
      const take = (obj: ts.ObjectLiteralExpression) => {
        for (const p of obj.properties) {
          if (!p.name || p.name.getText(file) !== field) continue;
          const value = ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : ts.isMethodDeclaration(p) ? p : undefined;
          if (!value) continue;
          if (ts.isIdentifier(value)) {
            const d = decls.find((x) => x.name === value.text);
            if (d) {
              out.push(d.init);
              continue;
            }
            // A function declaration by that name.
            let fn: ts.Node | undefined;
            ts.forEachChild(file, function find(n: ts.Node): void {
              if (!fn && ts.isFunctionDeclaration(n) && n.name?.text === value.text) fn = n;
              else ts.forEachChild(n, find);
            });
            if (fn) {
              out.push(new Facts([{ rel, file, node: fn }], this));
              continue;
            }
          }
          out.push(new Facts([{ rel, file, node: value }], this));
        }
      };
      const visit = (n: ts.Node) => {
        let e: ts.Node | undefined;
        if (ts.isReturnStatement(n) && n.expression) e = n.expression;
        else if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) e = n.body;
        while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e))) e = e.expression;
        if (e && ts.isObjectLiteralExpression(e)) take(e);
        // `return [state, { onPointerUp, … }]`: the object of a returned tuple.
        else if (e && ts.isArrayLiteralExpression(e)) for (const el of e.elements) if (ts.isObjectLiteralExpression(el)) take(el);
        ts.forEachChild(n, visit);
      };
      visit(root);
    }
    return out;
  }

  /**
   * The local names the translation function goes by in these files: `t`,
   * whatever `useTranslation()` hands out as `t`, an import of `t`, and a
   * parameter typed as a translate function (`TFunction`, `Translate…`, or a
   * `(key…) => string` signature). A question about a translation key goes
   * through these, never through the spelling `t`: renaming the local is
   * harmless.
   */
  translators(): Set<string> {
    if (this.translatorNames) return this.translatorNames;
    const names = new Set<string>();
    for (const r of new Map(this.roots.map((x) => [x.file, x])).values()) for (const n of translatorsOf(r.rel, r.file)) names.add(n);
    return (this.translatorNames = names);
  }
  private translatorNames?: Set<string>;

  /** Every translation call (`t(key, …)`, `i18n.t(key)`), with a first argument that answers the matcher when one is given. */
  translations(key?: Matcher): CallFact[] {
    const names = this.translators();
    return this.idx.calls.filter((c) => {
      const callee = c.node.expression;
      const isT = (ts.isIdentifier(callee) && names.has(callee.text)) || (ts.isPropertyAccessExpression(callee) && callee.name.text === "t");
      return isT && (key === undefined || c.argsMatch(key));
    });
  }

  /** Whether the code shows the translation key (`t("key")`), however its translate function is called locally. */
  translates(key: Matcher): boolean {
    return this.translations(key).length > 0;
  }

  /**
   * The state that decides whether an element is drawn: every
   * `const [value, setValue] = useState(…)` whose value is the test of a
   * conditional that draws the tag. Returns the pairs by their local names.
   */
  gatesOf(tag: string | RegExp): Array<{ value: string; setter: string }> {
    const pairs: Array<{ value: string; setter: string }> = [];
    for (const d of this.declarations()) {
      const decl = d.at.node as ts.VariableDeclaration;
      if (!ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState")) continue;
      const [v, s] = decl.name.elements;
      if (!v || !s || !ts.isBindingElement(v) || !ts.isBindingElement(s) || !ts.isIdentifier(v.name) || !ts.isIdentifier(s.name)) continue;
      pairs.push({ value: v.name.text, setter: s.name.text });
    }
    const conds = this.conditionals();
    return pairs.filter((p) => conds.some((c) => c.test.uses(p.value) && c.then.renders(tag)));
  }

  /**
   * Whether an expression depends on a name: it refers to it, or to a local
   * whose initializer does (followed through the declarations of these files).
   */
  dependsOn(node: ts.Node, name: string, depth = 4): boolean {
    const decls = this.declarations();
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
            for (const d of decls) {
              const dn = d.at.node as ts.VariableDeclaration;
              const names: string[] = [];
              const collect = (b: ts.BindingName) => {
                if (ts.isIdentifier(b)) names.push(b.text);
                else for (const e of b.elements) if (ts.isBindingElement(e)) collect(e.name);
              };
              collect(dn.name);
              if (names.includes(x.text) && refersTo(d.init.roots[0].node, left - 1)) {
                hit = true;
                return;
              }
            }
          }
        }
        ts.forEachChild(x, visit);
      };
      visit(n);
      return hit;
    };
    return refersTo(node, depth);
  }

  /** The numeric value a constant is declared with (`const NAME = 500`), or undefined. */
  constant(name: string): string | number | undefined {
    for (const d of this.declarations()) {
      if (d.name !== name) continue;
      const init = d.init.roots[0].node;
      if (ts.isNumericLiteral(init)) return Number(init.text);
      const lit = literalOf(init);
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
  table = new Map();
  const add = (name: string, local: string) => {
    if (name === local) return;
    const list = table!.get(name) ?? [];
    if (!list.includes(local)) list.push(local);
    table!.set(name, list);
  };
  const visit = (n: ts.Node) => {
    if (ts.isBindingElement(n) && n.propertyName && ts.isIdentifier(n.name)) add(n.propertyName.getText(file), n.name.text);
    if (ts.isImportSpecifier(n) && n.propertyName) add(n.propertyName.text, n.name.text);
    ts.forEachChild(n, visit);
  };
  visit(file);
  aliasTables.set(file, table);
  return table;
}

const translatorTables = new WeakMap<ts.SourceFile, Set<string>>();

/** Per file: the local names its translate function goes by (see `Facts.translators`). */
function translatorsOf(rel: string, file: ts.SourceFile): Set<string> {
  let names = translatorTables.get(file);
  if (names) return names;
  const whole = new Facts([{ rel, file, node: file }]);
  names = new Set<string>(["t", ...whole.bindings("useTranslation", "t"), ...whole.bindings("getFixedT")]);
  // `const tr = i18n.t.bind(i18n)` / `const tr = i18n.t`.
  for (const d of whole.declarations()) if (/^\w+(\.\w+)*\.t(\.bind\(.*\))?$/.test(d.init.text)) names.add(d.name);
  // Type aliases of a translate function (`type RowActionT = (key: string, …) => string`).
  const tTypes = new Set<string>();
  ts.forEachChild(file, (n) => {
    if (ts.isTypeAliasDeclaration(n) && /^(TFunction|Translate\w*)\b|^\(\s*\w+\s*:\s*string\b[^)]*\)\s*=>\s*string\b/.test(n.type.getText(file))) tTypes.add(n.name.text);
  });
  const found = names;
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
  translatorTables.set(file, names);
  return names;
}

/** The nearest ancestor of a node (the node itself included) that answers the test. */
export function enclosing(node: ts.Node, test: (n: ts.Node) => boolean): ts.Node | undefined {
  for (let n: ts.Node | undefined = node; n; n = n.parent) if (test(n)) return n;
  return undefined;
}

const parsed = new Map<string, ts.SourceFile>();

function parse(rel: string): ts.SourceFile {
  let file = parsed.get(rel);
  if (!file) {
    const kind = rel.endsWith(".tsx") ? ts.ScriptKind.TSX : rel.endsWith(".ts") || rel.endsWith(".mts") ? ts.ScriptKind.TS : ts.ScriptKind.JS;
    file = ts.createSourceFile(rel, sourceFile(rel), ts.ScriptTarget.Latest, true, kind);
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

function resolveRelative(from: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, "");
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`]) {
    if (/\.tsx?$/.test(candidate) && existsSync(join(REPO, candidate))) return candidate;
  }
  return undefined;
}

/** The relative imports of a file (static, re-exports and `import()`), resolved. */
export function relativeImports(rel: string): string[] {
  const file = parse(rel);
  const out = new Set<string>();
  const add = (spec: string) => {
    const hit = resolveRelative(rel, spec);
    if (hit) out.add(hit);
  };
  const visit = (node: ts.Node) => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      // A type-only import brings no code with it.
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      if (!typeOnly) add(node.moduleSpecifier.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
      add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return [...out];
}

const importersCache = new Map<string, Map<string, Set<string>>>();

/** Who imports whom within a source root: module -> the modules importing it (tests left out). */
function importersIn(root: string): Map<string, Set<string>> {
  let map = importersCache.get(root);
  if (map) return map;
  map = new Map();
  for (const { rel } of sourceTexts([root], "shipped")) {
    for (const dep of relativeImports(rel)) {
      if (!map.has(dep)) map.set(dep, new Set());
      map.get(dep)!.add(rel);
    }
  }
  importersCache.set(root, map);
  return map;
}

/**
 * The file and its own parts: every module it imports relatively that nothing
 * outside the file and its parts imports, transitively, within its source root.
 * A component moved out of a screen into a file of its own is such a part; a
 * helper the whole shell shares is not, and does not answer for the screen.
 */
export function closureOf(rel: string): string[] {
  const root = rootOf(rel);
  const importers = importersIn(root);
  const own = new Set<string>([rel]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const member of [...own]) {
      for (const dep of relativeImports(member)) {
        if (own.has(dep) || IS_TEST.test(dep) || !dep.startsWith(`${root}/`)) continue;
        const by = importers.get(dep) ?? new Set<string>();
        if ([...by].every((i) => own.has(i))) {
          own.add(dep);
          grew = true;
        }
      }
    }
  }
  return [...own];
}

export interface CodeOptions {
  /** Ask the named files only, not what they import. */
  alone?: boolean;
}

/**
 * The facts of one or more files (repository-relative), with what they import
 * relatively unless `alone` is set.
 */
export function code(rels: string | readonly string[], options: CodeOptions = {}): Facts {
  const list = typeof rels === "string" ? [rels] : [...rels];
  const files = new Set<string>();
  for (const rel of list) for (const f of options.alone ? [rel] : closureOf(rel)) files.add(f);
  return new Facts([...files].map((rel) => {
    const file = parse(rel);
    return { rel, file, node: file };
  }));
}

/** The facts of a code snippet — for a guard's test of its own question. */
export function snippet(text: string, kind: "ts" | "tsx" = "tsx"): Facts {
  const file = ts.createSourceFile(`snippet.${kind}`, text, ts.ScriptTarget.Latest, true, kind === "tsx" ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  return new Facts([{ rel: `snippet.${kind}`, file, node: file }]);
}

/* ------------------------------------------------------------------ CSS -- */

export interface CssRule {
  /** The selectors of the rule's list, each with its whitespace collapsed. */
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
  // Keep line breaks so line numbers stay true.
  return text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " "));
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

/** A rule body without the rules nested in it (`&:hover { … }`): only its own declarations stay. */
function withoutNestedRules(body: string): string {
  let out = "";
  let statement = "";
  let depth = 0;
  for (const ch of body) {
    if (depth > 0) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      continue;
    }
    if (ch === "{") {
      // The text since the last `;` was the nested rule's selector, not a declaration.
      statement = "";
      depth = 1;
      continue;
    }
    statement += ch;
    if (ch === ";") {
      out += statement;
      statement = "";
    }
  }
  return out + statement;
}

export function parseCss(text: string): CssRule[] {
  const src = stripCssComments(text);
  const rules: CssRule[] = [];
  const lineAt = (i: number) => src.slice(0, i).split("\n").length;
  // Returns the index after the block's closing brace.
  function block(from: number, at: string[]): number {
    let i = from;
    let preludeStart = i;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        const q = ch;
        i++;
        while (i < src.length && src[i] !== q) i += src[i] === "\\" ? 2 : 1;
        i++;
        continue;
      }
      if (ch === "}") return i + 1;
      if (ch === ";") {
        // A statement at-rule (`@import …;`) or a stray declaration at this level.
        preludeStart = i + 1;
        i++;
        continue;
      }
      if (ch === "{") {
        const prelude = collapse(src.slice(preludeStart, i));
        if (prelude.startsWith("@")) {
          i = block(i + 1, [...at, prelude]);
        } else {
          // A rule body: declarations, possibly with nested rules.
          let depth = 1;
          let j = i + 1;
          while (j < src.length && depth > 0) {
            if (src[j] === "{") depth++;
            else if (src[j] === "}") depth--;
            j++;
          }
          const body = src.slice(i + 1, j - 1);
          const flat = withoutNestedRules(body);
          const decls = splitTop(flat, ";")
            .map((d) => d.trim())
            .filter(Boolean)
            .map((d) => {
              const colon = d.indexOf(":");
              if (colon < 0) return null;
              const prop = d.slice(0, colon).trim();
              return [prop.startsWith("--") ? prop : prop.toLowerCase(), collapse(d.slice(colon + 1))] as const;
            })
            .filter((d): d is readonly [string, string] => d !== null);
          rules.push({
            selectors: splitTop(prelude, ",").map(collapse).filter(Boolean),
            decls,
            at,
            line: lineAt(preludeStart + (src.slice(preludeStart, i).length - src.slice(preludeStart, i).trimStart().length)),
            body,
          });
          i = j;
        }
        preludeStart = i;
        continue;
      }
      i++;
    }
    return i;
  }
  block(0, []);
  return rules;
}

export interface StyleFacts {
  rules: readonly CssRule[];
  /** Every rule whose selector list holds the selector (whitespace-insensitive), optionally inside an at-rule that answers `at`. */
  rulesFor(selector: string, at?: RegExp | null): CssRule[];
  /** The value of a property for the selector, the last declaration winning (top level unless `at` is given). */
  decl(selector: string, prop: string, at?: RegExp | null): string | undefined;
  /** Whether the selector exists at all, anywhere. */
  has(selector: string): boolean;
}

const styleCache = new Map<string, StyleFacts>();

/** The rules of a stylesheet (repository-relative path), or of a CSS text with `fromText`. */
export function styles(rel: string, fromText?: string): StyleFacts {
  const cached = fromText === undefined ? styleCache.get(rel) : undefined;
  if (cached) return cached;
  const rules = parseCss(fromText ?? sourceFile(rel));
  const want = (s: string) => collapse(s);
  const inAt = (r: CssRule, at: RegExp | null | undefined) =>
    at === undefined ? r.at.length === 0 : at === null ? true : r.at.some((a) => at.test(a));
  const facts: StyleFacts = {
    rules,
    rulesFor: (selector, at) => rules.filter((r) => r.selectors.includes(want(selector)) && inAt(r, at)),
    decl: (selector, prop, at) => {
      let value: string | undefined;
      for (const r of facts.rulesFor(selector, at)) for (const [p, v] of r.decls) if (p === prop) value = v;
      return value;
    },
    has: (selector) => rules.some((r) => r.selectors.includes(want(selector))),
  };
  if (fromText === undefined) styleCache.set(rel, facts);
  return facts;
}
