import { describe, expect, it } from "vitest";
import ts from "typescript";
import { code, Facts, literalOf, type CallFact, type Located } from "@plainva/ui/testing/sourceFacts";
import { shippedSources } from "./test-sourceTree";

/**
 * A property that did not reach its note through the shared property writers
 * is never silent (finding 2026-10-09).
 *
 * A database cell and the properties panel of the desktop showed the new value
 * and wrote it afterwards; when the write failed, the failure went to the
 * console and the value stayed on screen. Three loops over many notes logged
 * each note they could not write and then showed every row as changed. On the
 * phone a ticked checkbox, a carried card and a dragged bar had no `.catch`.
 * All of them had the same shape: a call of `writeNoteProperty` or of what it
 * is built on, and nothing that tells the user when it throws.
 *
 * So every such call is listed here, with what stands behind it. A new caller
 * turns this red until it is entered with its way of saying so — the phone's
 * `silentFailures.test.ts` holds the same line for its own screens.
 *
 * The surgical helpers (`setFrontmatterPath` and its siblings) have many more
 * callers — tasks, the pinboard, a note's icon and colour, a property renamed
 * across notes, the calendar anchors. They are listed in the second half of
 * this file (finding 2026-10-12), by the function a call stands in.
 *
 * The assertions read the source on purpose (see there): what is checked is
 * that a branch exists, and a mock would assert against itself. They read it
 * from the syntax tree (stability plan R18): "what stands behind a call" is
 * where a throw of the call lands — the `catch` of a `try` around it, a
 * `.catch` chained on it, past a callback, an immediately called function or a
 * local helper it stands in — and a place is a function found by its declared
 * name (or by the call it makes), not a stretch of text of a fixed length. A
 * line break, a renamed local or a handler written as a function declaration
 * does not decide the answer.
 */

const SHELLS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];

/** The functions a property reaches a note through, and where a call of each is looked for. */
const WRITERS: Record<string, string[]> = {
  writeNoteProperty: SHELLS,
  // What `writeNoteProperty` is built on: a note's text with one column set.
  // Called directly where a property is one part of a larger change of a note.
  withNoteProperty: SHELLS,
  updateFrontmatterString: SHELLS,
  bulkSetProperty: SHELLS,
  rewriteNoteProperties: SHELLS,
  // The two loops built on it (Sammelplan § 3.71 no. 1 and 2): a property
  // filled in where it is missing, a date column's values converted.
  fillMissingProperty: SHELLS,
  convertDateColumns: SHELLS,
  // The phone's wrapper around `writeNoteProperty`. The desktop's cell hook has
  // a function of the same name; that one answers a boolean and never throws.
  commitCellValue: ["apps/mobile/src"],
  // The phone's wrapper around `bulkSetProperty`: the same note files as a
  // cell, one note at a time (finding 2026-10-09, `vaultChainWrites.test.ts`).
  commitBulkValue: ["apps/mobile/src"],
  // The phone's wrappers around the two loops above.
  fillBaseProperty: ["apps/mobile/src"],
  convertBaseDateColumn: ["apps/mobile/src"],
};

/* ----------------------------------------------------------- questions -- */

const factsAt = (l: Pick<Located, "rel" | "file">, node: ts.Node) => new Facts([{ rel: l.rel, file: l.file, node }]);
const NO_FACTS = new Facts([]);
const bare = (n: ts.Node): ts.Node => {
  while ((ts.isParenthesizedExpression(n) || ts.isAwaitExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isVoidExpression(n) || ts.isJsxExpression(n)) && (n as ts.ParenthesizedExpression).expression) n = (n as ts.ParenthesizedExpression).expression;
  return n;
};
const isFnNode = (n: ts.Node | undefined): n is ts.ArrowFunction | ts.FunctionExpression => !!n && (ts.isArrowFunction(n) || ts.isFunctionExpression(n));
/** Every node of a scope that answers the test, in source order. */
function nodesIn<T extends ts.Node>(scope: Facts, test: (n: ts.Node) => n is T): Array<{ rel: string; file: ts.SourceFile; node: T }> {
  const out: Array<{ rel: string; file: ts.SourceFile; node: T }> = [];
  for (const r of scope.roots) {
    const visit = (n: ts.Node) => {
      if (test(n)) out.push({ rel: r.rel, file: r.file, node: n });
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return out;
}
const lineOf = (l: { rel: string; file: ts.SourceFile; node: ts.Node }) => `${l.rel}:${l.file.getLineAndCharacterOfPosition(l.node.getStart(l.file)).line + 1}`;

/** The one function a file declares under that name: `const x = …`, `function x`, a method or member `x`. */
function fnLocated(f: Facts, name: string): Located {
  const isFn = (n: ts.Node | undefined): boolean => {
    if (!n) return false;
    const b = bare(n);
    return isFnNode(b) || (ts.isCallExpression(b) && HOOK.test(factsAt(f.roots[0], b.expression).text) && b.arguments.some((a) => isFn(a)));
  };
  const declared: Located[] = f.declarations().filter((d) => d.name === name && (ts.isFunctionDeclaration(d.at.node) || (ts.isVariableDeclaration(d.at.node) && isFn(d.at.node.initializer)))).map((d) => d.at);
  // A declared function first; a method or member (`async keepOnDevice() {}`) where nothing is declared under the name.
  const hits: Located[] = declared.length > 0 ? declared : f.propertiesOf(name).filter((p) => ts.isMethodDeclaration(p.node) || isFn(p.value));
  if (hits.length !== 1) throw new Error(`${f.files.join(", ")}: expected one function "${name}", found ${hits.length} ${hits.map((h) => h.where).join(", ")}`);
  return hits[0];
}
const fn = (f: Facts, name: string): Facts => fnLocated(f, name).inside();

/** The innermost function of a file that makes the call. */
function fnCalling(f: Facts, callee: string): Facts {
  const all = f.functionsWhere((x) => x.calls(callee));
  const inner = all.filter((a) => !all.some((b) => b !== a && b.roots[0].node.pos >= a.roots[0].node.pos && b.roots[0].node.end <= a.roots[0].node.end));
  if (inner.length !== 1) throw new Error(`${f.files.join(", ")}: expected one function calling ${callee}, found ${inner.length} ${inner.map((h) => h.where).join(", ")}`);
  return inner[0];
}

/** The function node a declaration stands for (`const x = useCallback(fn)` → fn). */
function ownFunctions(decl: ts.Node | undefined): Set<ts.Node> {
  const out = new Set<ts.Node>();
  if (!decl) return out;
  if (ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) out.add(decl);
  const init = ts.isVariableDeclaration(decl) || ts.isPropertyAssignment(decl) ? decl.initializer : undefined;
  if (init) {
    const b = bare(init);
    if (isFnNode(b)) out.add(b);
    if (ts.isCallExpression(b) && ts.isIdentifier(b.expression) && HOOK.test(b.expression.text)) for (const a of b.arguments) if (isFnNode(bare(a))) out.add(bare(a));
  }
  return out;
}

/** A hook that keeps the function it is handed (`useCallback(fn)`): `const x = useCallback(fn)` declares the function x. */
const HOOK = /^use[A-Z]\w*$/;

/** A function handed to one of these is called later, by someone else: its throw does not reject the call. */
const DEFERRED = /^(use[A-Z]\w*|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|addEventListener|on[A-Z]\w*)$/;

/**
 * Where a throw of the call lands: the `catch` of a `try` around it, the
 * handler of a `.catch` (or a `.then`'s second argument) chained on it — also
 * past a callback or an immediately called function it stands in, whose throw
 * rejects that call, and past a local helper (a `const` function inside a
 * function), through every place it is used. Null when it leaves its
 * function — or `stop`, the function of the place asked about: thrown on.
 */
function failureOf(at: Pick<Located, "rel" | "file" | "node">, stop?: ts.Node, depth = 3): Facts | null {
  const own = ownFunctions(stop);
  let n: ts.Node = at.node;
  for (let p: ts.Node | undefined = n.parent; p; n = p, p = p.parent) {
    if (ts.isPropertyAccessExpression(p) && p.expression === n && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      const handler = p.name.text === "catch" ? p.parent.arguments[0] : p.name.text === "then" ? p.parent.arguments[1] : undefined;
      if (handler) return factsAt(at, handler);
      continue;
    }
    if (ts.isTryStatement(p) && p.tryBlock === n && p.catchClause) return factsAt(at, p.catchClause.block);
    if (ts.isFunctionLike(p)) {
      if (own.has(p)) return null;
      let q: ts.Node = p;
      while (q.parent && ts.isParenthesizedExpression(q.parent)) q = q.parent;
      const parent = q.parent;
      // A local helper (`const h = () => …` or `function h() {}` inside a function): where each of its uses lands, if all land.
      const helper = parent && ts.isVariableDeclaration(parent) && parent.initializer === q && ts.isIdentifier(parent.name) ? parent : ts.isFunctionDeclaration(p) && p.name ? p : undefined;
      if (helper && helper.name && ts.isIdentifier(helper.name) && depth > 0) {
        let up: ts.Node | undefined = helper.parent;
        while (up && !ts.isFunctionLike(up) && !ts.isSourceFile(up)) up = up.parent;
        if (!up || ts.isSourceFile(up)) return null;
        const name = helper.name.text;
        const helperName = helper.name;
        const uses: ts.Identifier[] = [];
        const visit = (x: ts.Node) => {
          const member = !!x.parent && ((ts.isPropertyAccessExpression(x.parent) && x.parent.name === x) || (ts.isPropertyAssignment(x.parent) && x.parent.name === x) || ts.isBindingElement(x.parent) || ts.isPropertySignature(x.parent));
          if (ts.isIdentifier(x) && x.text === name && x !== helperName && !member) uses.push(x);
          ts.forEachChild(x, visit);
        };
        visit(up);
        const landed = uses.map((u) => failureOf({ rel: at.rel, file: at.file, node: u }, stop, depth - 1));
        return uses.length > 0 && landed.every((h) => h !== null) ? landed[0] : null;
      }
      if (!parent || !ts.isCallExpression(parent)) return null;
      const callee = bare(parent.expression);
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (parent.expression !== q && (!parent.arguments.includes(q as ts.Expression) || DEFERRED.test(name))) return null;
      p = parent;
    }
  }
  return null;
}

/** Every failure handler in a scope: each `catch` block and each `.catch(…)` handler. */
function handlersIn(scope: Facts): Facts[] {
  const out: Facts[] = [];
  for (const r of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isCatchClause(n)) out.push(factsAt(r, n.block));
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "catch" && n.arguments[0]) out.push(factsAt(r, n.arguments[0]));
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return out;
}

/** Whether a translation's options carry `field`, worded through `errorText` (directly, or a local set from it). */
function carries(tc: CallFact, field: string): boolean {
  const options = tc.args[1];
  if (!options) return false;
  const whole = factsAt(tc, tc.file);
  return factsAt(tc, options).propertiesOf(field).some((p) => {
    if (factsAt(p, p.value).calls("errorText")) return true;
    const v = bare(ts.isShorthandPropertyAssignment(p.node) ? p.node.name : p.value);
    return ts.isIdentifier(v) && whole.declarations().some((d) => d.name === v.text && d.init.calls("errorText"));
  });
}

/** The `toast.error` calls of a scope that say the sentence, with `field` carrying the reason through `errorText`. */
const sayings = (scope: Facts, key: string, field?: string) =>
  scope.callsOf("toast.error").filter((c) => c.inside().translations(key).some((tc) => field === undefined || carries(tc, field)));
/** The sentence of a property write: `mobile.propertyWriteFailed` with the reason as `errorText` reads it. */
const saysPropertyWrite = (scope: Facts) => sayings(scope, "mobile.propertyWriteFailed", "message").length > 0;
/** One count for a loop over many notes: said directly, or by the one rule of both shells (`sayRewriteOutcome`, decision E20). */
const counts = (scope: Facts) => scope.translates("database.bulkSetPartial") || scope.calls("sayRewriteOutcome");

/** `toast.error(… e.message …)` or `toast.error(String(e))`: the error's own words where `errorText` words it. */
function bareMessages(scope: Facts): string[] {
  return scope
    .callsOf("toast.error")
    .filter((c) => c.args.some((a) => nodesIn(factsAt(c, a), (n): n is ts.Node => (ts.isPropertyAccessExpression(n) && n.name.text === "message") || (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String")).length > 0))
    .map((c) => c.where);
}

/** The statement right after the one the node stands in, in the same block. */
function nextStatement(at: Pick<Located, "node">): ts.Statement | undefined {
  let s: ts.Node = at.node;
  while (s.parent && !ts.isBlock(s.parent) && !ts.isSourceFile(s.parent)) s = s.parent;
  const block = s.parent as ts.Block | undefined;
  if (!block) return undefined;
  return block.statements[block.statements.indexOf(s as ts.Statement) + 1];
}
const isLiteral = (n: ts.Node | undefined, value: null | boolean) => !!n && bare(n).kind === (value === null ? ts.SyntaxKind.NullKeyword : value ? ts.SyntaxKind.TrueKeyword : ts.SyntaxKind.FalseKeyword);
const isReturnOf = (s: ts.Statement | undefined, value?: null | boolean) => !!s && ts.isReturnStatement(s) && (value === undefined ? !s.expression : isLiteral(s.expression, value));
/** Whether the scope returns that literal anywhere. */
const returns = (scope: Facts, value: null | boolean) => nodesIn(scope, ts.isReturnStatement).some((r) => isLiteral(r.node.expression, value));
/** Whether the scope returns a plain local (`return content;`). */
const returnsLocal = (scope: Facts) => nodesIn(scope, ts.isReturnStatement).some((r) => !!r.node.expression && ts.isIdentifier(bare(r.node.expression)));
/** Whether the scope returns a local the call's result is bound to. */
const returnsResultOf = (scope: Facts, callee: string) => {
  const bound = scope.declarations().filter((d) => d.init.calls(callee)).map((d) => d.name);
  return nodesIn(scope, ts.isReturnStatement).some((r) => !!r.node.expression && ts.isIdentifier(bare(r.node.expression)) && bound.includes((bare(r.node.expression) as ts.Identifier).text));
};
/** Whether a call's value is what its function returns (`return call(…)`, an arrow's body), awaited or not. */
function returned(at: Pick<Located, "node">): boolean {
  let n: ts.Node = at.node;
  while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) n = n.parent;
  return !!n.parent && (ts.isReturnStatement(n.parent) || (ts.isArrowFunction(n.parent) && n.parent.body === n));
}
/** Assignments `x = <literal>` in a scope (`anchored = false`). */
const assignsLiteral = (scope: Facts, value: boolean) => nodesIn(scope, ts.isBinaryExpression).some((b) => b.node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isLiteral(b.node.right, value));
/** Counters a scope counts up (`x += …`, `x++`), by their code. */
const countersIn = (scope: Facts) =>
  nodesIn(scope, (n): n is ts.Node => (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) || ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && n.operator === ts.SyntaxKind.PlusPlusToken)).map((x) =>
    ts.isBinaryExpression(x.node) ? x.node.left : (x.node as ts.PostfixUnaryExpression).operand,
  );
/** Whether a catch block is left empty on purpose (nothing in it at all). */
const isEmptyBlock = (h: Facts) => h.roots.every((r) => ts.isBlock(r.node) && r.node.statements.length === 0);
/** Whether the argument (first by default) of the call is a value built by `builder` — inline or as a local set from it. */
function builtFrom(scope: Facts, call: CallFact, builder: string, index = 0): boolean {
  const a = call.args[index];
  if (!a) return false;
  if (factsAt(call, a).calls(builder)) return true;
  const b = bare(a);
  return ts.isIdentifier(b) && scope.declarations().some((d) => d.name === b.text && d.init.calls(builder));
}
/** Whether a call's result is handed to the sayer: `sayer(await call(…), …)`, `sayer(<binding>, …)` or `sayer(<binding>.<part>, …)`. */
function handedTo(scope: Facts, callee: string, sayer: string, part?: string): boolean {
  const bound = scope.bindings(callee);
  return scope.callsOf(sayer).some((c) => {
    const a = c.args[0];
    if (!a) return false;
    const b = bare(a);
    if (part === undefined) return factsAt(c, a).calls(callee) || (ts.isIdentifier(b) && bound.includes(b.text));
    return ts.isPropertyAccessExpression(b) && b.name.text === part && ts.isIdentifier(b.expression) && bound.includes(b.expression.text);
  });
}
/** The call that a function node is handed to as an argument. */
function callHandedTo(fnNode: ts.Node): ts.CallExpression | undefined {
  let q: ts.Node = fnNode;
  while (q.parent && ts.isParenthesizedExpression(q.parent)) q = q.parent;
  return q.parent && ts.isCallExpression(q.parent) && q.parent.arguments.includes(q as ts.Expression) ? q.parent : undefined;
}
/** The innermost function a node stands in. */
function functionAround(node: ts.Node): ts.Node | undefined {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) if (ts.isFunctionLike(n)) return n;
  return undefined;
}
/** Whether the call stands in a callback handed to a function of the same file that says a refused write itself. */
function handedToSayer(file: Facts, call: CallFact, also?: (outer: ts.CallExpression) => boolean, hook?: { name: string; file: string }): boolean {
  // The mutation may be nested in callbacks of its own (`applyTaskStatusOption(raw, …, (c, p, v) => setFrontmatterPath(…))`).
  for (let around = functionAround(call.node); around; around = functionAround(around)) {
    const outer = callHandedTo(around);
    if (!outer || !ts.isIdentifier(outer.expression)) continue;
    const name = outer.expression.text;
    let sayer: Facts;
    try {
      // A function of the file, or a field of the shared hook the file takes its row actions from.
      sayer = hook && file.fieldNames(hook.name, name).includes(name) ? fn(code(hook.file), name) : fn(file, name);
    } catch {
      continue;
    }
    if (handlersIn(sayer).some(saysPropertyWrite)) return !also || also(outer);
  }
  return false;
}

/* ---------------------------------------------------- calls of writers -- */

let shippedList: { rel: string; text: string }[] | null = null;
const shipped = () => (shippedList ??= shippedSources(SHELLS).map(({ rel, text }) => ({ rel, text })));

/** Every call of a function in the shipped code, by file (any spelling: alias, member, `.call`), within the given roots. */
function callsIn(name: string, roots: readonly string[] = SHELLS): Map<string, CallFact[]> {
  const found = new Map<string, CallFact[]>();
  for (const { rel, text } of shipped()) {
    if (!roots.some((root) => rel.startsWith(`${root}/`)) || !text.includes(name)) continue;
    const calls = code(rel).callsOf(name);
    if (calls.length > 0) found.set(rel, calls);
  }
  return found;
}

interface CallContext {
  call: CallFact;
  /** Where a throw of the call lands, or null (thrown on). */
  handler: Facts | null;
  /** The function the call stands in (its declaration). */
  home: Facts;
}
type Claim<C> = readonly [rule: string, test: (c: C) => boolean];

/** The innermost named function around a node: a declared function, a `const x = …` function, a method or member. */
function homeOf(at: Pick<Located, "rel" | "file" | "node">): Facts {
  for (let n: ts.Node | undefined = at.node.parent; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) return factsAt(at, n);
    if ((ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n)) && ownFunctions(n).size > 0) return factsAt(at, n);
  }
  return factsAt(at, at.file);
}

interface Site {
  file: string;
  writer: string;
  calls: number;
  /** How a failure of this call reaches the user. */
  how: string;
  /** What must hold for each call. */
  claims: Array<Claim<CallContext>>;
}

const SAID: Claim<CallContext> = ["a failure is said as mobile.propertyWriteFailed with errorText", (c) => !!c.handler && saysPropertyWrite(c.handler)];
const RETURNS_FALSE: Claim<CallContext> = ["the caller is told that nothing was written (return false)", (c) => !!c.handler && returns(c.handler, false)];
const COUNTED: Claim<CallContext> = ["one message counts the notes written and the notes that failed", (c) => handedTo(c.home, c.call.callee.split(".").pop()!, "sayRewriteOutcome") || c.home.translates("database.bulkSetPartial")];
const THROWN_RETURNED: Claim<CallContext> = ["the failure is thrown on, and the call's value handed back", (c) => c.handler === null && returned(c.call)];
const THROWN_BOUND: Claim<CallContext> = ["the failure is thrown on, and the result handed back", (c) => c.handler === null && returnsResultOf(c.home, c.call.callee.split(".").pop()!)];
const SAID_BY_OUTCOME: Claim<CallContext> = [
  "the outcome is said by sayRewriteOutcome",
  (c) => c.home.callsOf("sayRewriteOutcome").some((s) => !!s.args[0] && s.args[0].pos <= c.call.node.pos && c.call.node.end <= s.args[0].end && !!s.args[1] && factsAt(s, s.args[1]).uses("toast")),
];
const COLLECTED: Claim<CallContext> = [
  "a note that fails is collected in failed with its path and message",
  (c) => !!c.handler && c.handler.callsOf(/(^|\.)failed\.push$/).some((p) => !!p.args[0] && factsAt(p, p.args[0]).propertiesOf("path").length > 0 && factsAt(p, p.args[0]).propertiesOf("message").length > 0),
];

const SITES: Site[] = [
  // ── Desktop ──────────────────────────────────────────────────────────────
  {
    file: "apps/desktop/src/components/base/useBaseCells.tsx", writer: "writeNoteProperty", calls: 1,
    how: "a message, the cell takes the note's value back, and the caller is told",
    claims: [SAID, ["the cell takes the value back the note had", (c) => !!c.handler && nodesIn(c.handler, ts.isBinaryExpression).some((b) => b.node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isElementAccessExpression(b.node.left) && factsAt(b, b.node.right).uses("value") && c.handler!.conditionsOf(b).some((x) => x.holds && x.test.uses("had")))], RETURNS_FALSE],
  },
  {
    file: "apps/desktop/src/components/PropertiesSection.tsx", writer: "updateFrontmatterString", calls: 1,
    how: "a message, the panel keeps what the note says, and the handler is told",
    claims: [SAID, ["the refusal is counted for the panel (setRefusals)", (c) => !!c.handler && c.handler.calls("setRefusals")], RETURNS_FALSE],
  },
  { file: "apps/desktop/src/components/BaseViewer.tsx", writer: "bulkSetProperty", calls: 1, how: "one message that counts the notes written and the notes that failed", claims: [COUNTED] },
  {
    file: "apps/desktop/src/components/BaseViewer.tsx", writer: "fillMissingProperty", calls: 1,
    how: "one message that counts the notes written and the notes that failed",
    claims: [["the result is reported (reportRewrite)", (c) => handedTo(c.home, "fillMissingProperty", "reportRewrite")]],
  },
  {
    file: "apps/desktop/src/components/BaseViewer.tsx", writer: "convertDateColumns", calls: 1,
    how: "one message that counts the notes written and the notes that failed; a row that could not be written keeps its value",
    claims: [
      ["the result is reported (reportRewrite)", (c) => handedTo(c.home, "convertDateColumns", "reportRewrite")],
      ["every note that failed is kept back from the rows", (c) => {
        const bound = c.home.bindings("convertDateColumns");
        return nodesIn(c.home, ts.isForOfStatement).some((f) => {
          const over = bare(f.node.expression);
          return ts.isPropertyAccessExpression(over) && over.name.text === "failed" && ts.isIdentifier(over.expression) && bound.includes(over.expression.text) && factsAt(f, f.node.statement).callsOf(/(^|\.)add$/).some((a) => !!a.args[0] && factsAt(a, a.args[0]).uses("path"));
        });
      }],
    ],
  },
  { file: "apps/desktop/src/components/journal/JournalView.tsx", writer: "writeNoteProperty", calls: 1, how: "a message; the rating is drawn from the note and never shown ahead of it", claims: [SAID] },
  {
    file: "apps/desktop/src/components/pimcal/CalendarView.tsx", writer: "writeNoteProperty", calls: 1,
    how: "a message, and the entry goes back to its day",
    claims: [SAID, ["the entry goes back to the day it had", (c) => !!c.handler && c.handler.propertiesOf("day").some((p) => { const v = bare(p.value); return ts.isPropertyAccessExpression(v) && v.name.text === "day"; })]],
  },
  {
    file: "packages/ui/src/pim/entryEventSync.ts", writer: "withNoteProperty", calls: 1,
    // Decided, not forgotten: this runs after every calendar cycle without
    // anyone asking for it, and a note that cannot follow its appointment
    // fails again on the next one — a message per cycle would never stop. The
    // anchor is kept, so the move is tried again once the note can be written.
    how: "no message — a background reconcile: collected in errors for the caller, tried again every cycle",
    claims: [["the failure is collected in the run's errors", (c) => !!c.handler && c.handler.calls(/(^|\.)errors\.push$/)]],
  },
  // ── Phone ────────────────────────────────────────────────────────────────
  {
    file: "apps/mobile/src/services/baseOps.ts", writer: "writeNoteProperty", calls: 1,
    how: "thrown on to the caller of commitCellValue, which is listed below",
    claims: [["the failure is thrown on, after which the sync is asked for", (c) => c.handler === null && c.home.calls("syncSoon") && handlersIn(c.home).length === 0]],
  },
  { file: "apps/mobile/src/screens/base/BaseScreen.tsx", writer: "commitCellValue", calls: 1, how: "a message, and the caller is told; the rows are queried anew only after a write that landed", claims: [SAID, RETURNS_FALSE] },
  { file: "apps/mobile/src/components/NoteContextSheet.tsx", writer: "commitCellValue", calls: 3, how: "a message; the sheet reads the note again only after a write that landed", claims: [SAID] },
  { file: "apps/mobile/src/services/baseOps.ts", writer: "bulkSetProperty", calls: 1, how: "handed back to the caller of commitBulkValue, which is listed below: the notes written and the notes that failed", claims: [THROWN_BOUND] },
  { file: "apps/mobile/src/screens/base/BaseScreen.tsx", writer: "commitBulkValue", calls: 1, how: "one message that counts the notes written and the notes that failed", claims: [COUNTED] },
  { file: "apps/mobile/src/services/baseOps.ts", writer: "fillMissingProperty", calls: 1, how: "handed back to the caller of fillBaseProperty, which is listed below: the notes written and the notes that failed", claims: [THROWN_BOUND] },
  { file: "apps/mobile/src/services/baseOps.ts", writer: "convertDateColumns", calls: 1, how: "handed back to the caller of convertBaseDateColumn, which is listed below: the notes written and the notes that failed", claims: [THROWN_BOUND] },
  { file: "apps/mobile/src/screens/base/PropertyEditSheet.tsx", writer: "fillBaseProperty", calls: 1, how: "one message that counts the notes written and the notes that failed, or the reason of an error", claims: [SAID_BY_OUTCOME, SAID] },
  { file: "apps/mobile/src/screens/base/BaseScreen.tsx", writer: "fillBaseProperty", calls: 1, how: "one message that counts the notes written and the notes that failed, or the reason of an error", claims: [SAID_BY_OUTCOME, SAID] },
  { file: "apps/mobile/src/screens/base/PropertyEditSheet.tsx", writer: "convertBaseDateColumn", calls: 1, how: "one message that counts the notes written and the notes that failed, or the reason of an error; the type is set after it", claims: [SAID_BY_OUTCOME, SAID] },
  { file: "apps/mobile/src/screens/JournalScreen.tsx", writer: "writeNoteProperty", calls: 1, how: "a message; the rating is drawn from the note and never shown ahead of it", claims: [SAID] },
  // ── Shared ───────────────────────────────────────────────────────────────
  { file: "packages/ui/src/base/bulkSetProperty.ts", writer: "writeNoteProperty", calls: 1, how: "collected per note in failed, which every caller above counts", claims: [COLLECTED] },
  { file: "packages/ui/src/base/bulkSetProperty.ts", writer: "updateFrontmatterString", calls: 1, how: "collected per note in failed, which every caller above counts", claims: [COLLECTED] },
  { file: "packages/ui/src/base/columnFill.ts", writer: "rewriteNoteProperties", calls: 1, how: "handed back to the caller of fillMissingProperty, which is listed above: the notes written and the notes that failed", claims: [THROWN_RETURNED] },
  { file: "packages/ui/src/base/dateColumnType.ts", writer: "rewriteNoteProperties", calls: 1, how: "handed back to the caller of convertDateColumns, which is listed above: the notes written and the notes that failed", claims: [THROWN_RETURNED] },
  // Inside the change `writeNoteProperty` hands the vault's chain: what it throws for the note is the caller's.
  { file: "packages/ui/src/base/writeProperty.ts", writer: "updateFrontmatterString", calls: 1, how: "thrown on to the caller of writeNoteProperty, which is listed above", claims: [THROWN_RETURNED] },
  // The change itself: `writeNoteProperty` is this one call, handed to the vault's chain.
  { file: "packages/ui/src/base/writeProperty.ts", writer: "withNoteProperty", calls: 1, how: "thrown on to the caller of writeNoteProperty, which is listed above — its one change", claims: [THROWN_RETURNED] },
];

describe("a property write through the shared writers is never silent", () => {
  it("knows every call of a property writer in both shells", () => {
    const seen: string[] = [];
    for (const writer of Object.keys(WRITERS)) for (const [file, calls] of callsIn(writer, WRITERS[writer])) seen.push(`${file} — ${writer} ×${calls.length}`);
    const listed = SITES.map((site) => `${site.file} — ${site.writer} ×${site.calls}`);
    expect(
      seen.sort(),
      "A property writer is called somewhere this guard does not know (or no longer where it says). " +
        "Enter the call in SITES with how its failure reaches the user: a message through the toast store " +
        "and the value shown taken back to the note's, a count for a loop over many notes — or the reason " +
        "why it stays quiet.",
    ).toEqual(listed.sort());
  });

  it.each(SITES)("$file — $writer: $how", (site) => {
    const calls = callsIn(site.writer, WRITERS[site.writer]).get(site.file) ?? [];
    expect(calls.length, `the call is gone — see the first test (${site.file})`).toBe(site.calls);
    for (const call of calls) {
      const home = homeOf(call);
      const context: CallContext = { call, handler: failureOf(call, home.roots[0].node), home };
      for (const [rule, test] of site.claims) expect(test(context), `${site.writer}(…): ${rule} — ${call.where}`).toBe(true);
    }
  });

  it("the loops of the desktop's database count what they could not write", () => {
    // One rule of both shells (`sayRewriteOutcome`): the count of what failed, and a vanished note as skipped (decision E20).
    const report = fnLocated(code("apps/desktop/src/components/BaseViewer.tsx"), "reportRewrite");
    const decl = report.node;
    const fnNode = [...ownFunctions(decl)][0];
    const first = fnNode && ts.isFunctionLike(fnNode) && fnNode.parameters[0] && ts.isIdentifier(fnNode.parameters[0].name) ? fnNode.parameters[0].name.text : undefined;
    const said = report.inside().callsOf("sayRewriteOutcome").filter((c) => !!first && !!c.args[0] && ts.isIdentifier(bare(c.args[0])) && (bare(c.args[0]) as ts.Identifier).text === first && !!c.args[1] && factsAt(c, c.args[1]).uses("toast"));
    expect(said.length, `reportRewrite hands what it is given to sayRewriteOutcome — ${report.where}`).toBeGreaterThan(0);
  });

  it("could not read is not has none: a whole set of properties starts from writableProperties", () => {
    // `updateFrontmatterString` removes what the set it is handed does not
    // name. A set built from a reader that failed is empty, and a note with an
    // empty `tags:` lost every other property that way.
    const bad: string[] = [];
    const found = callsIn("updateFrontmatterString", WRITERS.updateFrontmatterString);
    expect(found.size, "the guard finds the calls of updateFrontmatterString it is about").toBeGreaterThan(0);
    for (const [, calls] of found) {
      for (const call of calls) {
        const home = homeOf(call);
        if (!home.callsOf("writableProperties").some((w) => w.node.pos < call.node.pos)) bad.push(call.where);
      }
    }
    expect(bad, "updateFrontmatterString is handed a set without asking writableProperties first").toEqual([]);
  });
});

// ════════════════════════════════════════════════════════════════════════════
// The surgical helpers (finding 2026-10-12)
// ════════════════════════════════════════════════════════════════════════════

/**
 * `setFrontmatterPath` and its siblings touch ONE key of a note's properties
 * block and throw where the block cannot be written — it is no YAML map, its
 * YAML cannot be read, a rename meets a key that is already there. Their
 * callers had the same shape as those of `writeNoteProperty`, in three kinds:
 * the error went to the console (a note's icon and colour, a property renamed
 * or removed across notes), it left as an unhandled rejection (a reverse
 * relation edited in its cell), or the bare message was shown — which, for
 * YAML that cannot be parsed, is the parser's quote of the note's own line
 * (the pinboard, the phone's task list).
 *
 * A call is listed by the PLACE it stands in: a file and the function there
 * (by its declared name, or by the call it makes), an element, or the whole
 * file. A call belongs to the innermost listed place around it. For each
 * place: which of the watched functions it calls, how often, and how a
 * failure reaches the user.
 *
 * Watched are the four helpers and every function a place names in
 * `passesOn` — one that does not catch, so that its callers have to. Their
 * calls are listed the same way, until a place says the failure, counts it,
 * or carries the reason why it stays quiet.
 */
const SURGICAL = ["setFrontmatterPath", "deleteFrontmatterPath", "renameFrontmatterKey", "upsertFrontmatterKeys"];

interface PlaceContext {
  /** The facts of the place. */
  s: Facts;
  /** The whole file. */
  file: Facts;
  /** The watched calls that belong to this place. */
  watched: CallFact[];
  /** The node the place is (a declaration, an element, the file). */
  node: ts.Node;
}

interface Stretch {
  file: string;
  /** The place: a function by its declared name, `call:<name>` for the innermost function making that call, `<Tag` for the one element, "" for the whole file. */
  at: string;
  /** Its calls of the watched functions. */
  calls: Record<string, number>;
  /** How a failure of these calls reaches the user — or why it need not. */
  how: string;
  /** What must hold at the place. */
  claims?: Array<Claim<PlaceContext>>;
  /** Functions that hand the failure on to their callers: every call of them is listed in turn. */
  passesOn?: string[];
}

/** Where a throw of each watched call of the place lands. */
const landings = (c: PlaceContext) => c.watched.map((w) => failureOf(w, c.node));
/** Every watched call of the place lands in a handler that answers the test. */
const handled = (rule: string, test: (h: Facts) => boolean): Claim<PlaceContext> => [rule, (c) => c.watched.length > 0 && landings(c).every((h) => !!h && test(h))];
/** The sentence of a property write: behind every watched call, or (without one) in a handler of the place. */
const P_SAID: Claim<PlaceContext> = [
  "a failure is said as mobile.propertyWriteFailed with errorText",
  (c) => (c.watched.length > 0 ? landings(c).every((h) => !!h && saysPropertyWrite(h)) : handlersIn(c.s).some(saysPropertyWrite)),
];
const P_COUNTED: Claim<PlaceContext> = ["one message counts the notes written and the notes that failed", (c) => counts(c.s)];
const THROWN_ON: Claim<PlaceContext> = ["every failure is thrown on to the caller: no catch between a watched call and the caller", (c) => c.watched.length > 0 && landings(c).every((h) => h === null)];
const NO_BARE: Claim<PlaceContext> = ["a failure is said in errorText's words, not as String(e) or e.message", (c) => bareMessages(c.s).length === 0];
const P_REPEAT: Claim<PlaceContext> = ["a successor that failed has its own sentence (tasks.repeatFailed)", (c) => c.s.translates("tasks.repeatFailed")];
const BUILT = (builder: string): Claim<PlaceContext> => [`a NEW note: the text written is built by ${builder} in the place`, (c) => c.watched.length > 0 && c.watched.every((w) => builtFrom(c.s, w, builder))];
const RETURNS_NULL_ON_FAILURE = handled("a note that cannot take it answers null", (h) => returns(h, null));
const RETURNS_TEXT_ON_FAILURE = handled("a block that cannot be written leaves the text as it is (return of the text)", returnsLocal);
const ANCHORED_FALSE = handled("the note that could not be linked answers anchored: false", (h) => assignsLiteral(h, false));
const SWALLOWED_ON_PURPOSE = handled("the draft's own block: what cannot be taken out stays (an empty catch)", isEmptyBlock);
/** Whether a condition, as it holds there, says "the row is a database entry" (`row.source === "database"` holds, or `!==` does not). */
function onDatabaseEntry(test: Facts, holds: boolean): boolean | undefined {
  const t = bare(test.roots[0].node);
  if (!ts.isBinaryExpression(t) || !test.uses("source") || !test.saysExactly("database")) return undefined;
  const op = t.operatorToken.kind;
  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return holds;
  if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) return !holds;
  return undefined;
}
/** The tick on a day surface of the phone: a database entry's tick gets the sentence of a property write, a checkbox in a note says its reason. */
const TICK_SAID: Claim<PlaceContext> = [
  "a database entry's tick says mobile.propertyWriteFailed, a checkbox's says writeFailed.checkbox, each with errorText",
  (c) =>
    c.watched.length > 0 &&
    landings(c).every((h) => {
      if (!h) return false;
      const onDatabase = (x: CallFact, entry: boolean) => c.file.conditionsOf(x).some((k) => onDatabaseEntry(k.test, k.holds) === entry);
      return sayings(h, "mobile.propertyWriteFailed", "message").some((x) => onDatabase(x, true)) && sayings(h, "writeFailed.checkbox", "reason").some((x) => onDatabase(x, false));
    }),
];
/** The watched calls stand in the mutation handed to the place's write of a task note, which says it. */
const IN_SAYING_WRITE = (inner?: string, hook?: { name: string; file: string }): Claim<PlaceContext> => [
  `inside the mutation handed to the write of a task note, which says it${inner ? ` (through ${inner})` : ""}`,
  (c) => c.watched.length > 0 && c.watched.every((w) => handedToSayer(c.file, w, inner ? (outer) => factsAt(w, outer).calls(inner) : undefined, hook)),
];
const HANDED_TO = (re: RegExp, rule: string): Claim<PlaceContext> => [
  rule,
  (c) => c.watched.length > 0 && c.watched.every((w) => {
    const around = functionAround(w.node);
    const outer = around && callHandedTo(around);
    return !!outer && re.test(factsAt(w, outer.expression).text) && landings(c).every((h) => h === null);
  }),
];
/** A refusal of a rename names the notes and stops. */
const REFUSAL_STOPS = (callee: string, value?: boolean): Claim<PlaceContext> => [
  "a refusal names the notes (renameRefusedText) and stops before anything else",
  (c) => {
    const outcome = c.s.bindings(callee);
    const said = c.s.callsOf("toast.error").filter((t) => t.inside().callsOf("renameRefusedText").some((r) => !!r.args[1] && factsAt(r, r.args[1]).uses("refused") && outcome.some((o) => factsAt(r, r.args[1]).uses(o))));
    return said.length > 0 && said.every((t) => isReturnOf(nextStatement(t), value));
  },
];
/** Rows change only where the outcome names the note. */
const ROWS_BY_OUTCOME: Claim<PlaceContext> = [
  "only the rows of the notes the outcome names change",
  (c) => c.s.conditionals().some((k) => k.test.callsOf(/(^|\.)has$/).some((h) => !!h.args[0] && factsAt(h, h.args[0]).mentions("file.path"))),
];
/** The result of a call is reported through `reportRewrite`. */
const REPORTED = (callee: string, part?: string): Claim<PlaceContext> => [`the result is reported (reportRewrite)`, (c) => handedTo(c.s, callee, "reportRewrite", part)];
/** A `const failed = taskDueFailureText(…)`, said when there is one. */
const DUE_SAID: Claim<PlaceContext> = [
  "what taskDueFailureText words is said when there is something",
  (c) => {
    const bound = c.s.bindings("taskDueFailureText");
    return c.s.callsOf("toast.error").some((t) => !!t.args[0] && ts.isIdentifier(bare(t.args[0])) && bound.includes((bare(t.args[0]) as ts.Identifier).text) && c.s.conditionsOf(t).some((k) => k.holds && bound.some((b) => k.test.uses(b))));
  },
];
/** The outcome of a move of due dates goes to the shared `announceTaskDue`. */
const SAID_BY_ANNOUNCE: Claim<PlaceContext> = ["the outcome is said by announceTaskDue", (c) => c.s.callsOf("announceTaskDue").some((t) => t.args.length === 3)];
/** The handler of one call answers with an object holding that flag. */
const callAnswers = (callee: string, flag: string): Claim<PlaceContext> => [
  `a failure of ${callee} is answered as ${flag}: true`,
  (c) => {
    const calls = c.s.callsOf(callee);
    return calls.length > 0 && calls.every((x) => {
      const h = failureOf(x, c.node);
      return !!h && nodesIn(h, ts.isReturnStatement).some((r) => !!r.node.expression && factsAt(r, r.node.expression).propertiesOf(flag).some((p) => isLiteral(p.value, true)));
    });
  },
];

const set = "setFrontmatterPath";
const del = "deleteFrontmatterPath";
const upsert = "upsertFrontmatterKeys";

const STRETCHES: Stretch[] = [
  // ── Shared: a property renamed or removed across the notes of a database ──
  {
    file: "packages/ui/src/base/noteRewrite.ts", at: "rewriteNoteTexts", calls: {},
    how: "the loop: collected per note in failed, and the next note is tried",
    claims: [["a note that fails is collected in failed with its reason", (c) => handlersIn(c.s).some((h) => h.callsOf(/(^|\.)failed\.push$/).some((p) => !!p.args[0] && factsAt(p, p.args[0]).propertiesOf("path").length > 0 && factsAt(p, p.args[0]).propertiesOf("message").some((m) => factsAt(m, m.value).calls("reasonOf"))))]],
  },
  {
    file: "packages/ui/src/base/noteRewrite.ts", at: "renamePropertyAcrossNotes", calls: { renameFrontmatterKey: 1 },
    how: "asked of every note first: a note that refuses stops the rename before anything is written; a write that fails later is counted — both are answered to the caller",
    claims: [
      ["a note that refuses stops the rename: return { status: \"refused\" } when the check found one", (c) => {
        const refused = c.s.bindings("refusedNoteRewrites");
        return nodesIn(c.s, ts.isReturnStatement).some((r) => !!r.node.expression && factsAt(r, r.node.expression).property("status", "refused") && c.s.conditionsOf(r).some((k) => k.holds && refused.some((x) => k.test.uses(x))));
      }],
      ["the database is saved before the notes are written, and the count is answered", (c) => {
        const save = c.s.callsOf(/(^|\.)saveConfig$/);
        const rewrite = c.s.callsOf("rewriteNoteTexts");
        return save.length > 0 && rewrite.length > 0 && save.every((x) => ts.isAwaitExpression(x.node.parent)) && rewrite.every((r) => save.some((x) => x.node.pos < r.node.pos)) &&
          nodesIn(c.s, ts.isReturnStatement).some((r) => !!r.node.expression && factsAt(r, r.node.expression).property("status", "renamed") && factsAt(r, r.node.expression).propertiesOf("result").some((p) => factsAt(p, p.value).calls("rewriteNoteTexts")));
      }],
    ],
    passesOn: ["renamePropertyAcrossNotes"],
  },
  {
    file: "packages/ui/src/base/noteRewrite.ts", at: "removePropertyAcrossNotes", calls: { [del]: 1 },
    how: "not asked first: collected per note in failed, which the caller counts",
    claims: [["the removal runs through the loop that collects failures (rewriteNoteTexts)", (c) => c.s.callsOf("rewriteNoteTexts").some((x) => returned(x))]],
    passesOn: ["removePropertyAcrossNotes"],
  },
  {
    file: "apps/desktop/src/components/BaseViewer.tsx", at: "renameColumn", calls: { renamePropertyAcrossNotes: 1 },
    how: "a refusal names the notes and nothing is written; a failed write is counted; only the notes that were renamed are shown as renamed",
    claims: [REFUSAL_STOPS("renamePropertyAcrossNotes", false), REPORTED("renamePropertyAcrossNotes", "result"), ROWS_BY_OUTCOME],
  },
  {
    file: "apps/desktop/src/components/BaseViewer.tsx", at: "performDeleteColumn", calls: { removePropertyAcrossNotes: 1 },
    how: "one message that counts the notes cleaned and the notes that failed; a note that failed keeps the property in its row",
    claims: [REPORTED("removePropertyAcrossNotes"), ROWS_BY_OUTCOME],
  },
  {
    file: "apps/mobile/src/services/baseOps.ts", at: "renameBaseProperty", calls: { renamePropertyAcrossNotes: 1 },
    how: "answered to the caller of renameBaseProperty, which is listed below",
    claims: [THROWN_ON, ["the outcome is handed back", (c) => returnsResultOf(c.s, "renamePropertyAcrossNotes")]], passesOn: ["renameBaseProperty"],
  },
  {
    file: "apps/mobile/src/services/baseOps.ts", at: "deleteBaseProperty", calls: { removePropertyAcrossNotes: 1 },
    how: "answered to the caller of deleteBaseProperty, which is listed below",
    claims: [THROWN_ON, ["the result is handed back", (c) => returnsResultOf(c.s, "removePropertyAcrossNotes")]], passesOn: ["deleteBaseProperty"],
  },
  {
    file: "apps/mobile/src/screens/base/PropertyEditSheet.tsx", at: "rename", calls: { renameBaseProperty: 1 },
    how: "a refusal names the notes and the sheet stays open; a failed write is counted; an error of the database is said",
    claims: [REFUSAL_STOPS("renameBaseProperty"), P_COUNTED, P_SAID],
  },
  {
    file: "apps/mobile/src/screens/base/PropertyEditSheet.tsx", at: "remove", calls: { deleteBaseProperty: 1 },
    how: "one message that counts the notes cleaned and the notes that failed; an error of the database is said",
    claims: [P_COUNTED, P_SAID],
  },

  // ── A property of one note renamed, in the panel of either shell ─────────
  {
    file: "packages/ui/src/lib/notePropertyEdit.ts", at: "renamedNoteProperty", calls: { renameFrontmatterKey: 1 },
    how: "thrown on to the two panels' writes, listed next — a taken name and a rename that finds no entry of the name as well",
    claims: [
      THROWN_ON,
      ["a taken name and a rename that changed nothing throw a FrontmatterSurgicalError", (c) => {
        const throws = nodesIn(c.s, ts.isThrowStatement).filter((t) => ts.isNewExpression(bare(t.node.expression)) && factsAt(t, t.node.expression).text.startsWith("new FrontmatterSurgicalError"));
        const renamed = c.s.bindings("renameFrontmatterKey");
        return throws.length >= 2 && throws.some((t) => c.s.conditionsOf(t).some((k) => k.holds && renamed.some((r) => k.test.uses(r))));
      }],
    ],
    passesOn: ["renamedNoteProperty"],
  },
  {
    file: "apps/mobile/src/services/baseOps.ts", at: "renameNoteProperty", calls: { renamedNoteProperty: 1 },
    how: "thrown on to the caller of renameNoteProperty, listed next", claims: [THROWN_ON], passesOn: ["renameNoteProperty"],
  },
  {
    file: "apps/mobile/src/components/NoteContextSheet.tsx", at: "renameProp", calls: { renameNoteProperty: 1 },
    how: "a message with the reason; the sheet reads the note again only after a rename that landed",
    claims: [
      P_SAID,
      ["after a refusal nothing moves on: the handler returns, and the type follows only after the try", (c) => c.watched.every((w) => {
        const h = failureOf(w, c.node);
        const tryStmt = h && h.roots[0].node.parent && ts.isCatchClause(h.roots[0].node.parent) ? h.roots[0].node.parent.parent : undefined;
        const after = tryStmt && nextStatement({ node: tryStmt.getChildAt(0) });
        return !!h && nodesIn(h, ts.isReturnStatement).length > 0 && !!tryStmt && !!after && factsAt(c.s.roots[0], after).calls("renamePropertyType");
      })],
    ],
  },
  {
    file: "apps/desktop/src/components/PropertiesSection.tsx", at: "commit", calls: { renamedNoteProperty: 1 },
    how: "the panel's one write, beside the set's (SITES): a message, the panel keeps what the note says, and the handler is told",
    claims: [P_SAID, handled("the refusal is counted for the panel (setRefusals)", (h) => h.calls("setRefusals")), handled("the handler is told (return false)", (h) => returns(h, false))],
  },

  // ── A note's icon and colour ─────────────────────────────────────────────
  {
    file: "packages/ui/src/lib/notePropertyEdit.ts", at: "editedNoteProperties", calls: {},
    how: "a message, and nothing is handed to the editor: icon and colour are drawn from the text, which did not change",
    claims: [P_SAID, ["nothing is handed on after a refusal (return null)", (c) => handlersIn(c.s).some((h) => returns(h, null))]],
  },
  { file: "packages/ui/src/lib/notePropertyEdit.ts", at: "withNoteIcon", calls: { [set]: 2, [del]: 2 }, how: "thrown on to the caller of withNoteIcon", claims: [THROWN_ON], passesOn: ["withNoteIcon"] },
  { file: "packages/ui/src/lib/noteCardTint.ts", at: "withNoteColor", calls: { [set]: 1, [del]: 1 }, how: "thrown on to the caller of withNoteColor", claims: [THROWN_ON], passesOn: ["withNoteColor"] },
  ...(["apps/desktop/src/components/Editor.tsx", "apps/mobile/src/EditorHost.tsx"] as const).map((file): Stretch => ({
    file, at: "", calls: file.includes("desktop") ? { withNoteIcon: 3, withNoteColor: 2 } : { withNoteIcon: 2, withNoteColor: 2 },
    how: "every change goes through the editor's one applier, and that through editedNoteProperties, which says it",
    claims: [[
      "every icon and colour change is handed to a function of the file that applies it only when editedNoteProperties answered",
      (c) => c.watched.length > 0 && c.watched.every((w) => {
        const around = functionAround(w.node);
        const outer = around && callHandedTo(around);
        if (!outer || !ts.isIdentifier(outer.expression)) return false;
        let applier: Facts;
        try {
          applier = fn(c.file, outer.expression.text);
        } catch {
          return false;
        }
        const next = applier.bindings("editedNoteProperties");
        // Every call handed the answer runs only where it is no null (`next !== null` holds, or `next === null` returned before).
        const notNull = (k: { test: Facts; holds: boolean }) => {
          const t = bare(k.test.roots[0].node);
          if (ts.isIdentifier(t)) return next.includes(t.text) && k.holds;
          if (!ts.isBinaryExpression(t) || !next.some((n) => k.test.uses(n)) || (t.right.kind !== ts.SyntaxKind.NullKeyword && t.left.kind !== ts.SyntaxKind.NullKeyword)) return false;
          const op = t.operatorToken.kind;
          return op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken ? k.holds : (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) && !k.holds;
        };
        const handed = applier.callsOf(/./).filter((x) => x.args.some((a) => next.some((n) => factsAt(x, a).uses(n))));
        return next.length > 0 && handed.length > 0 && handed.every((x) => applier.conditionsOf(x).some(notNull));
      }),
    ]],
  })),
  { file: "apps/desktop/src/components/BaseViewer.tsx", at: "setEntryColor", calls: { withNoteColor: 1 }, how: "a message; a board card is drawn from the note, so it keeps the colour the note has", claims: [P_SAID] },
  { file: "apps/desktop/src/components/base/BasePinboardView.tsx", at: "handleSetColor", calls: { withNoteColor: 1 }, how: "a message; the card is drawn from the note", claims: [P_SAID, NO_BARE] },
  { file: "apps/mobile/src/screens/base/PinboardView.tsx", at: "pickColor", calls: { withNoteColor: 1 }, how: "a message; the card is drawn from the note", claims: [P_SAID, NO_BARE] },

  // ── The pinboard's labels ────────────────────────────────────────────────
  {
    file: "apps/desktop/src/components/base/BasePinboardView.tsx", at: "toggleLabel", calls: { [set]: 1, [del]: 1 },
    how: "a message, and the open popover learns of a tag only once it is in the note",
    claims: [
      P_SAID,
      NO_BARE,
      ["the popover is told the labels from the text the write read, after the write", (c) => {
        const update = c.s.bindings("updateVaultText");
        const writes = c.s.callsOf("updateVaultText");
        return update.length > 0 && nodesIn(c.s, ts.isPropertyAccessExpression).some((p) => p.node.name.text === "before" && ts.isIdentifier(p.node.expression) && update.includes(p.node.expression.text) && writes.every((w) => w.node.end < p.node.pos));
      }],
    ],
  },
  { file: "apps/mobile/src/screens/base/PinboardView.tsx", at: "editLabels", calls: { [set]: 1, [del]: 1 }, how: "a message; the labels on the card come from the index, which heard of no write", claims: [P_SAID, NO_BARE] },

  // ── Tasks ────────────────────────────────────────────────────────────────
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "writeDbNote", calls: {}, how: "the desktop's write of a task note — a status, a priority, a repeat rule: a message with the reason", claims: [P_SAID] },
  { file: "apps/mobile/src/components/useTaskRowActions.tsx", at: "writeDbNote", calls: {}, how: "the phone's write of a task note: a message with the reason as errorText reads it, not the bare one", claims: [P_SAID, NO_BARE] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "setDbRowStatus", calls: { [set]: 1 }, how: "inside the mutation handed to writeDbNote, which says it", claims: [IN_SAYING_WRITE("applyTaskStatusOption")] },
  { file: "apps/mobile/src/screens/TasksScreen.tsx", at: "pickDbStatus", calls: { [set]: 1 }, how: "inside the mutation handed to writeDbNote, which says it", claims: [IN_SAYING_WRITE("applyTaskStatusOption", { name: "useTaskRowActions", file: "apps/mobile/src/components/useTaskRowActions.tsx" })] },
  {
    file: "packages/ui/src/lib/taskPriorityWrite.ts", at: "setDbTaskPriority", calls: { [set]: 1, [del]: 1 },
    how: "inside the mutation handed to the shell's write of a task note (deps.writeNote); both shells hand it their writeDbNote",
    claims: [HANDED_TO(/(^|\.)writeNote$/, "the mutation is handed to the shell's write of a task note (deps.writeNote), uncaught")], passesOn: ["setDbTaskPriority"],
  },
  ...([["apps/desktop/src/components/tasks/TasksView.tsx", "applyPriority"], ["apps/mobile/src/components/useTaskRowActions.tsx", "pickPriority"]] as const).map(([file, at]): Stretch => ({
    file, at, calls: { setDbTaskPriority: 1 },
    how: "the note through writeDbNote, which says it; the database's own file through the catch here",
    claims: [
      ["the shell's write of a task note, which says a refusal, is handed in as writeNote", (c) => c.s.propertiesOf("writeNote").some((p) => {
        const v = bare(ts.isShorthandPropertyAssignment(p.node) ? p.node.name : p.value);
        if (!ts.isIdentifier(v)) return false;
        try {
          return handlersIn(fn(c.file, v.text)).some(saysPropertyWrite);
        } catch {
          return false;
        }
      })],
      handled("the database's own file: a failure is said through errorText", (h) => h.callsOf("toast.error").some((t) => !!t.args[0] && factsAt(t, t.args[0]).calls("errorText"))),
    ],
  })),
  {
    file: "apps/desktop/src/components/today/TodayView.tsx", at: "setPriority", calls: { setDbTaskPriority: 1 },
    how: "the note's write (writeTaskNote throws) and the database's own file both land in the catch here, which says it with the reason",
    claims: [
      ["the note's write is handed in as writeNote and goes through writeTaskNote, which throws into this catch", (c) => c.s.propertiesOf("writeNote").some((p) => factsAt(p, ts.isShorthandPropertyAssignment(p.node) ? p.node.name : p.value).calls("writeTaskNote"))],
      P_SAID,
    ],
  },
  { file: "packages/ui/src/lib/taskRecurrence.ts", at: "writeRepeatRule", calls: { [set]: 1, [del]: 1 }, how: "thrown on to the caller of writeRepeatRule", claims: [THROWN_ON], passesOn: ["writeRepeatRule"] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "<RepeatTaskModal", calls: { writeRepeatRule: 1 }, how: "inside the mutation handed to writeDbNote, which says it", claims: [IN_SAYING_WRITE()] },
  { file: "apps/mobile/src/components/useTaskRowActions.tsx", at: "<RepeatTaskSheet", calls: { writeRepeatRule: 1 }, how: "inside the mutation handed to writeDbNote, which says it", claims: [IN_SAYING_WRITE()] },
  { file: "packages/ui/src/lib/taskPromotion.ts", at: "prepareTaskNote", calls: { writeRepeatRule: 1 }, how: "a NEW note for a task, its block the app's or a template's: thrown on to the task's creation, which both shells answer with writeFailed.promote and its reason" },
  { file: "packages/ui/src/lib/taskList.ts", at: "setNoteTaskExclusion", calls: { [set]: 1, [del]: 1 }, how: "thrown on to the caller of setNoteTaskExclusion", claims: [THROWN_ON], passesOn: ["setNoteTaskExclusion"] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "writeNoteExcluded", calls: { setNoteTaskExclusion: 1 }, how: "thrown on to its two gestures, listed next", claims: [THROWN_ON], passesOn: ["writeNoteExcluded"] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "setNoteExcluded", calls: { writeNoteExcluded: 1 }, how: "one note hidden or shown again: a message", claims: [P_SAID] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "hideAllTemplates", calls: { writeNoteExcluded: 1 }, how: "every template hidden at once: one message that counts", claims: [P_COUNTED] },
  { file: "apps/mobile/src/screens/TasksScreen.tsx", at: "writeNoteExcluded", calls: { setNoteTaskExclusion: 1 }, how: "thrown on to its two gestures, listed next", claims: [THROWN_ON], passesOn: ["writeNoteExcluded"] },
  { file: "apps/mobile/src/screens/TasksScreen.tsx", at: "setNoteExcluded", calls: { writeNoteExcluded: 1 }, how: "one note hidden or shown again: a message", claims: [P_SAID, NO_BARE] },
  { file: "apps/mobile/src/screens/TasksScreen.tsx", at: "hideAllTemplates", calls: { writeNoteExcluded: 1 }, how: "every template hidden at once: one message that counts", claims: [P_COUNTED] },
  { file: "packages/ui/src/lib/templateKeys.ts", at: "withoutTemplateKeys", calls: { [del]: 2 }, how: "thrown on to the change of the note it is handed to, listed next", claims: [THROWN_ON], passesOn: ["withoutTemplateKeys"] },
  {
    file: "packages/ui/src/hooks/useTemplateKeyCleanup.ts", at: "remove", calls: { withoutTemplateKeys: 1 },
    how: "keys taken out of the picked notes (open-items plan 3.136 no. 1): a note that cannot be written is counted, and the notice of both shells says the count (database.bulkSetPartial)",
    claims: [handled("a note that cannot be written is counted", (h) => countersIn(h).length > 0)],
  },
  {
    file: "packages/ui/src/lib/taskDueWrite.ts", at: "applyTaskDueChanges", calls: { [set]: 1, [del]: 1 },
    how: "collected in failed, with how many tasks were to move — not in skipped, whose sentence is \"changed in the meantime\": only a note that is gone is skipped",
    claims: [handled("only a note that is gone is skipped; any other failure is collected in failed with its reason and its count of tasks", (h) => {
      // The condition is the question "is the note gone" itself, nothing beside it.
      const gone = (x: { rel: string; file: ts.SourceFile; node: ts.Node }, holds: boolean) => h.conditionsOf(x).some((k) => { const t = bare(k.test.roots[0].node); return k.holds === holds && ts.isCallExpression(t) && k.test.calls("isFileNotFound"); });
      const skipped = nodesIn(h, ts.isBinaryExpression).filter((b) => b.node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && ts.isPropertyAccessExpression(b.node.left) && b.node.left.name.text === "skipped");
      const failed = h.callsOf(/(^|\.)failed\.push$/).filter((p) => !!p.args[0] && ["path", "tasks"].every((k) => factsAt(p, p.args[0]).propertiesOf(k).length > 0) && factsAt(p, p.args[0]).propertiesOf("message").some((m) => factsAt(m, m.value).calls("reasonOf")));
      return skipped.length > 0 && skipped.every((s) => gone(s, true)) && failed.length > 0 && failed.every((f) => gone(f, false));
    })],
  },
  {
    file: "packages/ui/src/lib/taskDueWrite.ts", at: "taskDueFailureText", calls: {},
    how: "the words for failed: the sentence of a property write for one task, one count for a section",
    claims: [
      ["one task: the sentence of a property write with errorText", (c) => c.s.translations("mobile.propertyWriteFailed").some((tc) => carries(tc, "message"))],
      P_COUNTED,
    ],
  },
  { file: "packages/ui/src/lib/taskDueWrite.ts", at: "announceTaskDue", calls: {}, how: "both shells say what taskDueFailureText words, in their task views and on Today", claims: [DUE_SAID] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "moveDue", calls: {}, how: "the desktop's task view says it through announceTaskDue", claims: [SAID_BY_ANNOUNCE] },
  { file: "apps/desktop/src/components/today/TodayView.tsx", at: "pickDue", calls: {}, how: "Today on the desktop says it through announceTaskDue", claims: [SAID_BY_ANNOUNCE] },
  {
    file: "packages/ui/src/lib/taskRecurrence.ts", at: "writeNextOccurrenceNote", calls: { [set]: 3, [del]: 3 },
    how: "thrown on to whoever ticks the task off: the tick has landed by then, and the failure is answered as spawnFailed",
    passesOn: ["writeNextOccurrenceNote"],
  },
  {
    file: "apps/desktop/src/services/taskCompletion.ts", at: "toggleTaskDone", calls: {},
    how: "the tick of the desktop, behind the task's own gate",
    claims: [["the tick runs as toggleTaskDoneLocked with what it was given", (c) => c.s.callsOf("toggleTaskDoneLocked").some((x) => x.args.length === 3)]], passesOn: ["toggleTaskDone"],
  },
  {
    file: "apps/desktop/src/services/taskCompletion.ts", at: "toggleTaskDoneLocked", calls: { [set]: 1, spawnNextOccurrence: 1 },
    how: "the completion is thrown on to the caller of toggleTaskDone; a successor that could not be written is answered as spawnFailed",
    claims: [callAnswers("spawnNextOccurrence", "spawnFailed"), ["the completion itself is thrown on", (c) => c.s.callsOf(set).every((x) => failureOf(x, c.node) === null)]],
  },
  { file: "apps/desktop/src/services/taskCompletion.ts", at: "spawnNextOccurrence", calls: { [set]: 2, [del]: 1, writeNextOccurrenceNote: 1 }, how: "thrown on to toggleTaskDoneLocked, listed above", claims: [THROWN_ON], passesOn: ["spawnNextOccurrence"] },
  { file: "apps/desktop/src/components/tasks/TasksView.tsx", at: "toggleDbRowDone", calls: { toggleTaskDone: 1 }, how: "a message with the reason; a successor that failed has its own sentence", claims: [P_SAID, P_REPEAT] },
  { file: "apps/desktop/src/components/today/TodayView.tsx", at: "tick", calls: { toggleTaskDone: 1 }, how: "a message with the reason, as in the task view; a successor that failed has its own sentence", claims: [P_SAID, P_REPEAT] },
  {
    file: "apps/desktop/src/components/pimcal/CalendarView.tsx", at: "toggleTaskFromCalendar", calls: { toggleTaskDone: 1 },
    how: "a message with the reason, and the row goes back to what the note says",
    claims: [P_SAID, handled("the row goes back to the task's done and state", (h) => ["done", "state"].every((k) => h.propertiesOf(k).some((p) => { const v = bare(p.value); return ts.isPropertyAccessExpression(v) && v.name.text === k; }))), P_REPEAT],
  },
  {
    file: "apps/mobile/src/services/taskCompletionAction.ts", at: "setTaskDoneLocked", calls: { [set]: 3, writeNextOccurrenceNote: 1 },
    how: "the completion is thrown on to the caller of setTaskDone; a successor that could not be written is answered as spawnFailed",
    claims: [callAnswers("writeNextOccurrenceNote", "spawnFailed")], passesOn: ["setTaskDone"],
  },
  { file: "apps/mobile/src/screens/TasksScreen.tsx", at: "toggleDbRow", calls: { setTaskDone: 1 }, how: "a message with the reason as errorText reads it; a successor that failed has its own sentence", claims: [P_SAID, NO_BARE, P_REPEAT] },
  {
    // One tick for both kinds of task on the phone's day surfaces (TestFlight
    // 136): a database entry through setTaskDone, a checkbox through its note.
    file: "apps/mobile/src/services/dueTasks.ts", at: "tickPhoneDueTask", calls: { setTaskDone: 1 },
    how: "thrown on to the caller of tickPhoneDueTask", claims: [THROWN_ON], passesOn: ["tickPhoneDueTask"],
  },
  { file: "apps/mobile/src/screens/PimCalendarScreen.tsx", at: "toggleTask", calls: { tickPhoneDueTask: 1 }, how: "a tick in the phone's calendar: a message with the reason as errorText reads it; a successor that failed has its own sentence", claims: [TICK_SAID, NO_BARE, P_REPEAT] },
  { file: "apps/mobile/src/screens/TodayScreen.tsx", at: "tick", calls: { tickPhoneDueTask: 1 }, how: "a tick on the Today screen: a message with the reason as errorText reads it; a successor that failed has its own sentence", claims: [TICK_SAID, NO_BARE, P_REPEAT] },
  { file: "apps/mobile/src/services/reminderActions.ts", at: "runReminderIntent", calls: { setTaskDone: 1 }, how: "a tick from a notification: a message with the reason", claims: [P_SAID] },
  {
    file: "apps/mobile/src/services/widgetService.ts", at: "redeemWidgetActions", calls: { setTaskDone: 1 },
    // Decided there, not forgotten: a tick made on the home screen is redeemed
    // when the app comes back, and a dialogue about a tap someone made
    // yesterday helps nobody. The task is still open in the next snapshot.
    how: "no message — a home-screen tick redeemed later: the task falls out of the count and stays open in the widget",
    claims: [["a tick counts only when it changed the note", (c) => c.watched.length > 0 && c.watched.every((w) => {
      for (let n: ts.Node | undefined = w.node.parent; n; n = n.parent) if (ts.isIfStatement(n)) return n.expression.pos <= w.node.pos && w.node.end <= n.expression.end && factsAt(w, n.expression).uses("changed") && countersIn(factsAt(w, n.thenStatement)).length > 0;
      return false;
    })]],
  },

  // ── Relations ────────────────────────────────────────────────────────────
  { file: "packages/ui/src/base/relationLinks.ts", at: "addRelationLink", calls: { [upsert]: 2 }, how: "thrown on to the caller of addRelationLink", claims: [THROWN_ON], passesOn: ["addRelationLink"] },
  { file: "packages/ui/src/base/relationLinks.ts", at: "removeRelationLinksToNote", calls: { removeRelationLinksToNoteShared: 1 }, how: "thrown on to the caller of removeRelationLinksToNote", claims: [THROWN_ON], passesOn: ["removeRelationLinksToNote"] },
  { file: "packages/ui/src/base/relationCleanup.ts", at: "removeRelationLinksToNoteShared", calls: { [del]: 1, [upsert]: 1 }, how: "thrown on to the caller of removeRelationLinksToNoteShared", claims: [THROWN_ON], passesOn: ["removeRelationLinksToNoteShared"] },
  {
    file: "packages/ui/src/base/relationLinks.ts", at: "editReverseRelation", calls: { addRelationLink: 1, removeRelationLinksToNote: 1 },
    how: "each counterpart note is a write of its own: one that fails is collected and the next is tried; what the cell shows leaves it out",
    claims: [
      handled("each failure is collected with the error it threw", (h) => {
        const block = h.roots[0].node;
        const clause = block.parent && ts.isCatchClause(block.parent) ? block.parent : undefined;
        const v = clause?.variableDeclaration && ts.isIdentifier(clause.variableDeclaration.name) ? clause.variableDeclaration.name.text : undefined;
        return !!v && h.callsOf(/./).some((x) => x.args.some((a) => ts.isIdentifier(bare(a)) && (bare(a) as ts.Identifier).text === v));
      }),
      ["what the cell shows is set from the notes that were written", (c) => nodesIn(c.s, ts.isBinaryExpression).some((b) => b.node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(b.node.left) && b.node.left.name.text === "shown")],
    ],
    passesOn: ["editReverseRelation"],
  },
  {
    file: "apps/desktop/src/components/base/useBaseCells.tsx", at: "commitReverseCellValue", calls: { editReverseRelation: 1 },
    how: "one that fails is said (several are counted), and the cell shows what the notes hold",
    claims: [
      ["the outcome is said (sayReverseRelationOutcome)", (c) => c.s.callsOf("sayReverseRelationOutcome").some((x) => !!x.args[0] && c.s.bindings("editReverseRelation").some((o) => factsAt(x, x.args[0]).uses(o)) && !!x.args[1] && factsAt(x, x.args[1]).uses("toast"))],
      ["the edited row shows what the outcome says the notes hold", (c) => {
        const shown = c.s.fieldNames("editReverseRelation", "shown");
        return shown.length > 0 && nodesIn(c.s, ts.isObjectLiteralExpression).some((o) => o.node.properties.some((p) => ts.isPropertyAssignment(p) && ts.isComputedPropertyName(p.name) && ts.isIdentifier(bare(p.initializer)) && shown.includes((bare(p.initializer) as ts.Identifier).text)));
      }],
    ],
  },
  { file: "apps/mobile/src/services/baseOps.ts", at: "editReverseCell", calls: { editReverseRelation: 1 }, how: "handed back to the caller of editReverseCell", claims: [THROWN_ON], passesOn: ["editReverseCell"] },
  {
    file: "apps/mobile/src/screens/base/BaseScreen.tsx", at: "commitReverseCell", calls: { editReverseCell: 1 },
    how: "one that fails is said (several are counted), an error with its reason, and the rows are queried anew",
    claims: [
      ["the outcome is said when there is one (sayReverseRelationOutcome)", (c) => {
        const outcome = c.s.bindings("editReverseCell");
        return c.s.callsOf("sayReverseRelationOutcome").some((x) => !!x.args[0] && outcome.some((o) => factsAt(x, x.args[0]).uses(o)) && c.s.conditionsOf(x).some((k) => k.holds && outcome.some((o) => k.test.uses(o))));
      }],
      P_SAID,
      ["the rows are queried anew", (c) => c.s.calls("requery")],
    ],
  },
  { file: "apps/desktop/src/services/cascadeDelete.ts", at: "executeDeletionPlan", calls: { removeRelationLinksToNote: 1 }, how: "collected in errors, which the deletion's host says", claims: [handled("the note that failed is collected in errors", (h) => h.calls(/(^|\.)errors\.push$/))] },
  { file: "apps/mobile/src/services/cascadeDelete.ts", at: "executeMobileCascade", calls: { removeRelationLinksToNoteShared: 1 }, how: "collected in errors, which the deletion's confirmation says (F6)", claims: [handled("the note that failed is collected in errors", (h) => h.calls(/(^|\.)errors\.push$/))] },
  { file: "packages/ui/src/services/graphRelationTargets.ts", at: "removeRelationLink", calls: { [upsert]: 1 }, how: "thrown on to the caller of removeRelationLink", claims: [THROWN_ON], passesOn: ["removeRelationLink"] },
  { file: "packages/ui/src/services/graphRelationTargets.ts", at: "writeRelationLink", calls: { [upsert]: 2 }, how: "thrown on to the caller of writeRelationLink", claims: [THROWN_ON], passesOn: ["writeRelationLink"] },
  { file: "apps/desktop/src/components/graph/VaultGraphView.tsx", at: "removeEdgeRelation", calls: { removeRelationLink: 1 }, how: "a message with the reason", claims: [P_SAID] },
  { file: "apps/desktop/src/components/graph/GraphMapMenus.tsx", at: "linkAsRelation", calls: { writeRelationLink: 1 }, how: "a message with the reason", claims: [P_SAID] },
  { file: "apps/mobile/src/screens/GraphScreen.tsx", at: "removeEdgeRelation", calls: { removeRelationLink: 1 }, how: "a message with the reason as errorText reads it", claims: [P_SAID] },
  {
    file: "apps/mobile/src/screens/GraphScreen.tsx", at: "runConnect", calls: { writeRelationLink: 1 },
    how: "a message with the reason as errorText reads it, and no \"link created\" behind it",
    claims: [P_SAID, handled("nothing goes on after the message (return)", (h) => sayings(h, "mobile.propertyWriteFailed", "message").every((t) => isReturnOf(nextStatement(t))))],
  },
  {
    file: "apps/desktop/src/components/BaseViewer.tsx", at: "linkHostTo", calls: { writeRelationLink: 1 },
    how: "a message, and the new entry is shown all the same: what did not reach its note is the link in the host",
    claims: [P_SAID, handled("the caller learns that the link is missing (return false)", (h) => returns(h, false)), ["a link that landed answers true", (c) => returns(c.s, true)]],
  },
  { file: "apps/desktop/src/components/base/useBaseCells.tsx", at: "createRelationTarget", calls: { [upsert]: 1 }, how: "a NEW note for a relation target: the block is the app's own, built in the line before", claims: [BUILT("buildNewNoteContent")] },

  // ── Templates ────────────────────────────────────────────────────────────
  {
    file: "packages/ui/src/base/templateFiles.ts", at: "addTemplateForAssignment", calls: { [set]: 1 },
    how: "thrown on to the caller of addTemplateForAssignment — \"nothing changed\" is the answer of a template that is assigned already",
    claims: [THROWN_ON], passesOn: ["addTemplateForAssignment"],
  },
  {
    file: "packages/ui/src/base/templateFiles.ts", at: "removeTemplateForAssignment", calls: { [set]: 1, [del]: 1 },
    how: "cannot be refused: reached only for a block that was read as a YAML map holding the assignment",
    claims: [["the writes run only where the assignment was read from the block", (c) => {
      const raw = c.s.bindings("rawTemplateForOf");
      return c.watched.length > 0 && c.watched.every((w) => c.s.conditionsOf(w).some((k) => k.holds && raw.some((r) => k.test.uses(r))));
    }]],
  },
  { file: "apps/desktop/src/components/BaseViewer.tsx", at: "toggleTemplateAssignment", calls: { addTemplateForAssignment: 1 }, how: "a message; the menu reads the templates again and shows what they hold", claims: [P_SAID] },
  { file: "apps/desktop/src/components/TemplateTargetsModal.tsx", at: "add", calls: { addTemplateForAssignment: 1 }, how: "a message; the chips are drawn from the text that was written", claims: [P_SAID] },
  { file: "apps/mobile/src/services/templateAssignment.ts", at: "setTemplateAssignment", calls: { addTemplateForAssignment: 1 }, how: "thrown on to the caller of setTemplateAssignment", claims: [THROWN_ON], passesOn: ["setTemplateAssignment"] },
  { file: "apps/mobile/src/screens/base/BaseTemplatesSheet.tsx", at: "toggleAssign", calls: { setTemplateAssignment: 1 }, how: "a message; the sheet reads the templates again and shows what they hold", claims: [P_SAID] },
  { file: "apps/mobile/src/screens/base/TemplateTargetsSheet.tsx", at: "change", calls: { setTemplateAssignment: 1 }, how: "a message; the chips are drawn from the template as it lies there", claims: [P_SAID] },
  { file: "packages/ui/src/lib/templateActions.ts", at: "createTemplateIn", calls: { [set]: 1, addTemplateForAssignment: 1 }, how: "a NEW template: the block is the app's own, built in the same statement", claims: [BUILT("buildNewNoteContent")] },
  {
    file: "packages/ui/src/lib/templateActions.ts", at: "saveNoteAsTemplateIn", calls: { [set]: 1 },
    how: "a COPY of a note as a template: where the note's block cannot be written the copy is verbatim — the template is made, without its opt-out of the task list",
    claims: [handled("the copy falls back to the note as it was read", (h) => nodesIn(h, ts.isBinaryExpression).some((b) => b.node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(b.node.left) && ts.isIdentifier(bare(b.node.right))))],
  },
  // Moved here from templateFiles.ts with the one place that takes a template's own keys out (finding 2026-10-11).
  { file: "packages/ui/src/lib/newNoteContent.ts", at: "withoutTemplateOnlyKeys", calls: { [del]: 1 }, how: "a NEW note from a template: an entry that cannot be taken out where it stands stays, the other keys go — the note is made", claims: [SWALLOWED_ON_PURPOSE] },
  {
    file: "packages/ui/src/base/templateFiles.ts", at: "retargetTemplateForMoves", calls: { [set]: 1 },
    how: "the sweep behind a database's rename or move (3.71 no. 4): a template that could not be written is answered in failed, and the rename or move says that not every link could be updated",
    claims: [
      handled("a template that could not be written (and is not gone) is collected in failed", (h) => h.callsOf(/(^|\.)failed\.push$/).some((p) => h.conditionsOf(p).some((k) => !k.holds && k.test.calls("isFileNotFound")))),
      ["failed is answered to the caller", (c) => nodesIn(c.s, ts.isReturnStatement).some((r) => !!r.node.expression && factsAt(r, r.node.expression).propertiesOf("failed").length > 0)],
    ],
  },
  {
    file: "apps/desktop/src/services/fileActions.ts", at: "call:retargetTemplateForInFolder", calls: {},
    how: "the rename reports what the sweep could not write",
    claims: [["a sweep with failures marks the rename's links as not all updated", (c) => {
      // The local read in the test is the one the sweep's call declared (the nearest declaration of that name before it).
      const fromSweep = (k: { test: Facts }) => nodesIn(k.test, ts.isIdentifier).some((id) => {
        const decls = c.s.declarations().filter((d) => d.name === id.node.text && d.at.node.pos < id.node.pos).sort((a, b) => b.at.node.pos - a.at.node.pos);
        return decls.length > 0 && decls[0].init.calls("retargetTemplateForInFolder");
      });
      return nodesIn(c.s, ts.isBinaryExpression).some((b) => b.node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isLiteral(b.node.right, true) && c.s.conditionsOf(b).some((k) => k.holds && k.test.uses("failed") && fromSweep(k)));
    }]],
  },

  // ── New notes the app builds, and what runs without a gesture ────────────
  { file: "packages/ui/src/base/pinboardEntry.ts", at: "applyPinboardEntryTitle", calls: { [set]: 1 }, how: "the entry's own draft, made a moment ago: a template's block that cannot be written keeps its title key — the heading carries the title", claims: [SWALLOWED_ON_PURPOSE] },
  { file: "packages/ui/src/base/pinboardEntry.ts", at: "removePinboardEntryChips", calls: { [set]: 1, [del]: 2 }, how: "the entry's own draft: in a template's block that cannot be written a chip stays — nothing is guessed", claims: [handled("in a block that cannot be written a chip stays (an empty catch)", isEmptyBlock)] },
  { file: "packages/ui/src/lib/newItemContent.ts", at: "finalizeItemContent", calls: { [upsert]: 1 }, how: "a NEW entry: a template's block that cannot be written is taken as it stands — the entry is made", claims: [RETURNS_TEXT_ON_FAILURE] },
  { file: "packages/ui/src/mail/mailCapture.ts", at: "buildEmailNoteContent", calls: { [upsert]: 2 }, how: "a NEW note for a captured mail: the block is the app's own (buildNewNoteContent)", claims: [BUILT("buildNewNoteContent")] },
  { file: "packages/ui/src/mail/mailOut.ts", at: "buildReplyNoteContent", calls: { [upsert]: 1 }, how: "a NEW note for a reply: the block is the app's own (buildNewNoteContent)", claims: [BUILT("buildNewNoteContent")] },
  { file: "packages/ui/src/vaultTemplates/scaffold.ts", at: "buildTemplateNoteContent", calls: { [upsert]: 1 }, how: "a NEW note of a vault template: its text is the app's own" },
  { file: "packages/ui/src/pim/meetingNote.ts", at: "withEventFields", calls: { [set]: 1, [upsert]: 2 }, how: "a NEW meeting note from a template: one whose block cannot carry the anchor answers null, and the built-in note is written instead", claims: [RETURNS_NULL_ON_FAILURE] },
  { file: "packages/ui/src/pim/meetingNote.ts", at: "buildMeetingNoteContent", calls: { [upsert]: 1 }, how: "a NEW meeting note: the block is the app's own (buildNewNoteContent)", claims: [BUILT("buildNewNoteContent")] },
  {
    file: "packages/ui/src/pim/taskSync.ts", at: "createTaskNote", calls: { [set]: 2 }, how: "no message — the provider sync, a NEW note for a mirrored task: one that cannot carry its anchor is not written",
    claims: [["the write of the anchor (plainva.pim) answers null where the block cannot carry it", (c) => {
      const anchor = c.watched.filter((w) => !!w.args[1] && factsAt(w, w.args[1]).saysExactly("pim"));
      return anchor.length > 0 && anchor.every((w) => { const h = failureOf(w, c.node); return !!h && returns(h, null); });
    }]],
  },
  { file: "packages/ui/src/pim/taskSync.ts", at: "markRecurringAtProvider", calls: { [set]: 1 }, how: "no message — the provider sync: a label that cannot be written must not cost the edit it rides on", claims: [RETURNS_TEXT_ON_FAILURE] },
  { file: "packages/ui/src/pim/taskSync.ts", at: "upgradeAnchorIfStale", calls: { [set]: 1 }, how: "no message — the provider sync: an anchor's upgrade rides on a write that happens anyway and waits for the next one", claims: [RETURNS_TEXT_ON_FAILURE] },
  {
    file: "packages/ui/src/pim/taskSync.ts", at: "applyFieldsToNote", calls: { [set]: 1, [del]: 1, [upsert]: 1 },
    // Runs in every sync cycle without anyone asking: a note that cannot take
    // the provider's date differs from it again on the next cycle. A message
    // per cycle would never stop.
    how: "no message — the provider sync, a background reconcile: the title still follows, the fields are tried again every cycle",
    claims: [handled("a block that cannot take the fields is caught here", () => true)],
  },
  { file: "packages/ui/src/pim/entryEventSync.ts", at: "runEntryEventSync", calls: { [set]: 1, [del]: 1 }, how: "no message — a background reconcile: collected in errors for the caller, tried again every cycle", claims: [handled("the failure is collected in the run's errors", (h) => h.calls(/(^|\.)errors\.push$/))] },
  { file: "packages/ui/src/pim/taskTimeBlock.ts", at: "createTaskTimeBlock", calls: { [set]: 1 }, how: "answers anchored: false — the event exists; both shells say that the note could not be linked", claims: [ANCHORED_FALSE] },
  { file: "packages/ui/src/pim/entryEvent.ts", at: "createEntryEvent", calls: { [set]: 1 }, how: "answers anchored: false — the appointment exists; both shells say that the note could not be linked", claims: [ANCHORED_FALSE] },
  { file: "packages/ui/src/pim/providerTask.ts", at: "createProviderTask", calls: { [set]: 1 }, how: "answers anchored: false — the task exists at the provider; both shells say that the note could not be linked", claims: [ANCHORED_FALSE] },

  // ── The assistant's writers (AI harness) ────────────────────────────────
  { file: "packages/ui/src/ai/aiCapture.ts", at: "captureNote", calls: { [upsert]: 1 }, how: "a NEW note an answer is kept as: the block is the app's own, built a few lines before", claims: [BUILT("buildNewNoteContent")] },
  { file: "packages/ui/src/ai/aiCapture.ts", at: "withInheritedRules", calls: { [set]: 1 }, how: "thrown on to the caller of withInheritedRules: the text of a NEW note, kept or drafted", claims: [THROWN_ON], passesOn: ["withInheritedRules"] },
  {
    file: "packages/ui/src/ai/aiSession.ts", at: "call:withInheritedRules", calls: { withInheritedRules: 1 },
    how: "a NEW note an answer is kept as, its block the app's own (captureNote): a failure leaves the keeping, which answers it as failed",
    claims: [handled("a failure answers the keeping as refused \"failed\"", (h) => nodesIn(h, ts.isReturnStatement).some((r) => !!r.node.expression && factsAt(r, r.node.expression).calls("refused", "failed")))],
  },
  {
    file: "packages/ui/src/ai/aiWrites.ts", at: "draftedNoteContent", calls: { [upsert]: 1, withInheritedRules: 1 },
    how: "a NEW note the assistant drafted, its block the app's own and built in the line before: thrown on to the draft's creation, which the assistant answers as failed",
    claims: [["a NEW note: the block written is built by buildNewNoteContent", (c) => c.s.callsOf(upsert).every((w) => builtFrom(c.s, w, "buildNewNoteContent"))]],
  },
  { file: "packages/ui/src/ai/aiWrites.ts", at: "namedNoteContent", calls: { [upsert]: 1 }, how: "a NEW note in the words of the writer that named it (an agent): a block that cannot be written is thrown on to the draft's creation, which the assistant answers as failed — the note is not made" },
  {
    file: "packages/ui/src/ai/aiWrites.ts", at: "draftedEntryContent", calls: { [upsert]: 1, withInheritedRules: 1 },
    how: "a NEW entry of a database, its block the builder's (no template) and built in the line before: thrown on to the draft's creation, which the assistant answers as failed",
    claims: [["a NEW entry: the block written is built by buildNewItemContent without a template", (c) => c.s.callsOf(upsert).every((w) => builtFrom(c.s, w, "buildNewItemContent")) && c.s.callsOf("buildNewItemContent").some((b) => !!b.args[0] && factsAt(b, b.args[0]).propertiesOf("templateText").some((p) => isLiteral(p.value, null)))]],
  },
  { file: "packages/ui/src/ai/acpFiles.ts", at: "acpNewNoteContent", calls: { [upsert]: 1 }, how: "an agent's NEW note, tried as the write is planned: a block it cannot write refuses the write as unreadable, and the agent is told" },
  { file: "packages/ui/src/ai/aiVaultHost.ts", at: "withCloudDenied", calls: { [set]: 1 }, how: "thrown on to the caller of withCloudDenied", claims: [THROWN_ON], passesOn: ["withCloudDenied"] },
  { file: "packages/ui/src/ai/aiVaultHost.ts", at: "withNoteRule", calls: { [set]: 1, [del]: 1 }, how: "thrown on to the caller of withNoteRule", claims: [THROWN_ON], passesOn: ["withNoteRule"] },
  ...([
    ["apps/desktop/src/services/ai/desktopAi.ts", "keepOnDevice", "withCloudDenied", "\"keep on this device\" from the context lens: the session answers a failure as false, and the lens says ai.lens.keepLocalFailed"],
    ["apps/mobile/src/services/ai/mobileAi.ts", "keepOnDevice", "withCloudDenied", "\"keep on this device\" from the context lens: the session answers a failure as false, and the lens says ai.lens.keepLocalFailed"],
    ["apps/desktop/src/services/ai/desktopAi.ts", "setRule", "withNoteRule", "a rule of the note, after the user's yes to the plan: a failure is the plan's step failing, which the conversation answers as failed"],
    ["apps/mobile/src/services/ai/mobileAiWrites.ts", "setRule", "withNoteRule", "a rule of the note, after the user's yes to the plan: a failure is the plan's step failing, which the conversation answers as failed"],
  ] as const).map(([file, at, writer, how]): Stretch => ({
    file, at, calls: { [writer]: 1 }, how,
    claims: [HANDED_TO(/(^|\.)(updateVaultText|update)$/, "the change is handed to the vault's update, and its failure thrown on to the session")],
  })),
];

/** The watched functions: the four helpers and whatever a place hands a failure on through. */
const WATCHED = [...new Set([...SURGICAL, ...STRETCHES.flatMap((s) => s.passesOn ?? [])])];

/** The node of a listed place in its file. */
const placeCache = new Map<Stretch, ts.Node>();
function placeOf(s: Stretch): ts.Node {
  const hit = placeCache.get(s);
  if (hit) return hit;
  const f = code(s.file);
  let node: ts.Node;
  if (s.at === "") node = f.roots[0].node;
  else if (s.at.startsWith("<")) {
    const els = f.elementsOf(s.at.slice(1));
    if (els.length !== 1) throw new Error(`${s.file}: expected one <${s.at.slice(1)}>, found ${els.length}`);
    node = els[0].node;
  } else if (s.at.startsWith("call:")) node = fnCalling(f, s.at.slice(5)).roots[0].node;
  else node = fnLocated(f, s.at).node;
  placeCache.set(s, node);
  return node;
}

interface WatchedCall { call: CallFact; name: string; place: Stretch | null }

/** Every call of a watched function in the shipped code: where it stands and which listed place it belongs to (the innermost). */
let watchedList: WatchedCall[] | null = null;
function watchedCalls(): WatchedCall[] {
  if (watchedList) return watchedList;
  const out: WatchedCall[] = [];
  for (const name of WATCHED) {
    for (const [rel, calls] of callsIn(name)) {
      // A place that cannot be found fails its own test; its calls count as unlisted here.
      const places = STRETCHES.filter((s) => s.file === rel).flatMap((s) => {
        try {
          return [{ s, node: placeOf(s) }];
        } catch {
          return [];
        }
      });
      for (const call of calls) {
        const around = places.filter((p) => p.node.pos <= call.node.pos && call.node.end <= p.node.end).sort((a, b) => b.node.pos - a.node.pos || a.node.end - b.node.end);
        out.push({ call, name, place: around[0]?.s ?? null });
      }
    }
  }
  return (watchedList = out);
}

const label = (file: string, at: string, name: string, count: number) => `${file} @ ${at || "(whole file)"} — ${name} ×${count}`;

describe("a property write through the surgical helpers is never silent", () => {
  it("knows every call of a surgical helper, and of what hands its failure on, in both shells", () => {
    const counted = new Map<string, number>();
    for (const w of watchedCalls()) {
      const key = JSON.stringify([w.call.rel, w.place ? w.place.at : null, w.name]);
      counted.set(key, (counted.get(key) ?? 0) + 1);
    }
    const seen = [...counted].map(([key, count]) => {
      const [file, at, name] = JSON.parse(key) as [string, string | null, string];
      return at === null ? `${file} @ NO LISTED PLACE — ${name} ×${count}` : label(file, at, name, count);
    });
    const listed = STRETCHES.flatMap((s) => Object.entries(s.calls).map(([name, count]) => label(s.file, s.at, name, count)));
    expect(
      seen.sort(),
      "A surgical helper — or a function that hands its failure on — is called somewhere this guard does not know " +
        "(or no longer where it says). Enter the call in STRETCHES with how its failure reaches the user: the " +
        "sentence of a property write through the toast store and nothing shown that the note does not hold, one " +
        "count for a loop over many notes — or the reason why it stays quiet.",
    ).toEqual(listed.sort());
  });

  it("names a function in a place's calls only if it is watched", () => {
    for (const s of STRETCHES) for (const name of Object.keys(s.calls)) expect(WATCHED, `${s.file} @ ${s.at}: ${name} is not watched`).toContain(name);
  });

  it.each(STRETCHES)("$file @ $at: $how", (s) => {
    const node = placeOf(s);
    const file = code(s.file);
    const c: PlaceContext = { s: factsAt(file.roots[0], node), file, watched: watchedCalls().filter((w) => w.place === s).map((w) => w.call), node };
    const where = `${s.file}:${file.roots[0].file.getLineAndCharacterOfPosition(node.getStart(file.roots[0].file)).line + 1}`;
    expect(c.watched.length, `${s.at || "(whole file)"}: the watched calls listed for the place stand in it — ${where}`).toBe(Object.values(s.calls).reduce((a, b) => a + b, 0));
    for (const [rule, test] of s.claims ?? []) expect(test(c), `${s.at || "(whole file)"}: ${rule} — ${where}`).toBe(true);
  });

  it("\"retrying in the background\" is said only by the saver that retries", () => {
    // `mobile.saveRetry` is the phone editor's sentence: its saver does try
    // again. The context graph said it after a link it could not write, the
    // database screen after a `.base` it could not save and after a folder it
    // could not create — and nothing retried any of them (finding 2026-10-09).
    const sayers = shipped().filter((f) => f.text.includes("saveRetry") && code(f.rel).mentions("mobile.saveRetry")).map((f) => f.rel);
    expect(sayers, "only the phone editor's saver announces a retry").toEqual(["apps/mobile/src/services/vaultService.ts"]);
  });

  it("a database that could not be saved is said in both shells", () => {
    // The desktop wrote it to the console and went on to rename the notes of a
    // database that still carried the old name; the phone announced a retry.
    const viewer = code("apps/desktop/src/components/BaseViewer.tsx");
    const save = fn(viewer, "saveConfig");
    const write = save.callsOf("writeBaseConfigChange");
    expect(write.length, `saveConfig writes through writeBaseConfigChange — ${save.where}`).toBeGreaterThan(0);
    for (const w of write) {
      const h = failureOf(w);
      const said = h ? sayings(h, "writeFailed.databaseSave", "reason") : [];
      expect(said.length > 0 && said.every((t) => isReturnOf(nextStatement(t), false)) && !!h && h.calls("console.error"), `a database not saved is logged, said as writeFailed.databaseSave with its reason, and answered false — ${w.where}`).toBe(true);
      // The change goes onto the file as it lies there (B20 of the 0.9.0 defect list), and nothing else that can fail stands in the try after it.
      let tryStmt: ts.Node | undefined = w.node;
      while (tryStmt && !(ts.isTryStatement(tryStmt) && tryStmt.tryBlock.pos <= w.node.pos && w.node.end <= tryStmt.tryBlock.end)) tryStmt = tryStmt.parent;
      const after = tryStmt && ts.isTryStatement(tryStmt) ? tryStmt.tryBlock.statements.filter((st) => st.pos > w.node.end) : [];
      expect(after.flatMap((st) => nodesIn(factsAt(w, st), ts.isAwaitExpression).map(lineOf)), "a query that fails behind a save that landed is no failed save: nothing awaited after the write in its try").toEqual([]);
      // The view goes back to the database it showed, and a change other files
      // follow is not kept for a file that has moved (finding 2026-10-21).
      expect(!!h && ["setDbConfig", "setContent"].every((setter) => h.callsOf(setter).some((x) => !!x.args[0] && isFnNode(bare(x.args[0])))), `a failed save puts back the database and the text it showed — ${w.where}`).toBe(true);
      expect(!!h && h.conditionals().some((k) => k.test.uses("park")), `a moved file parks the change only where the caller allows it (park) — ${w.where}`).toBe(true);
    }
    // What other files follow waits for the save's answer: the notes a property
    // is taken out of (they were cleaned while the database kept the column),
    // the notes of a rename, the other database of a relation.
    const guarded = viewer.callsOf("saveConfig").filter((x) => {
      let n: ts.Node = x.node;
      while (n.parent && !ts.isIfStatement(n.parent)) n = n.parent;
      const stmt = n.parent;
      return !!stmt && ts.isIfStatement(stmt) && stmt.expression.pos <= x.node.pos && x.node.end <= stmt.expression.end && ts.isPrefixUnaryExpression(bare(stmt.expression)) && (ts.isReturnStatement(stmt.thenStatement) || ts.isThrowStatement(stmt.thenStatement));
    });
    expect(guarded.length, `at least five changes wait for the save's answer and stop when it failed — ${viewer.where}`).toBeGreaterThanOrEqual(5);
    expect(guarded.filter((x) => !!x.args[1] && factsAt(x, x.args[1]).propertiesOf("park").some((p) => isLiteral(p.value, false))).length, "a rename and a relation do not park their save").toBeGreaterThanOrEqual(2);
    expect(guarded.some((x) => !!x.args[1] && factsAt(x, x.args[1]).propertiesOf("park").some((p) => ts.isPrefixUnaryExpression(bare(p.value)))), "a column change parks only when no reverse column follows").toBe(true);
    expect(guarded.some((x) => !!x.args[0] && factsAt(x, x.args[0]).calls("renamePropertyInConfig")), "a computed column's rename waits for its save").toBe(true);
    expect(guarded.some((x) => !!x.args[0] && ts.isIdentifier(bare(x.args[0])) && viewer.declarations().some((d) => d.name === (bare(x.args[0]) as ts.Identifier).text && d.init.calls("applyNewItemFolder") && d.at.node.pos < x.node.pos && x.node.pos - d.at.node.pos < 400)), "the storage folder's new entry waits for the save").toBe(true);
    // A computed column is renamed in the database alone: the index fills it on every row.
    // The branch that is taken FOR a reverse or rollup column (the test is
    // "kind === reverse || kind === rollup", in either order, read with its
    // direction) renames in the config: the old pin held exactly that `if`.
    const isOneOf = (node: ts.Node, values: string[]): boolean => {
      const parts: ts.Node[] = [];
      const flat = (n: ts.Node) => {
        const b = bare(n);
        if (ts.isBinaryExpression(b) && b.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
          flat(b.left);
          flat(b.right);
        } else parts.push(b);
      };
      flat(node);
      const seen = parts.map((x) => (ts.isBinaryExpression(x) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(x.operatorToken.kind) ? [literalOf(x.left), literalOf(x.right)].find((v) => typeof v === "string") : undefined));
      return seen.length === values.length && values.every((v) => seen.includes(v));
    };
    const computedRename = viewer.conditionals().filter((k) => !k.negated && isOneOf(k.test.roots[0].node, ["reverse", "rollup"]) && k.then.calls("renamePropertyInConfig"));
    expect(computedRename.map((k) => k.at.where), `a reverse or rollup column is renamed in the database alone (if (kind === "reverse" || kind === "rollup") { …renamePropertyInConfig… }) — ${viewer.where}`).not.toHaveLength(0);
    const phone = code("apps/mobile/src/screens/base/BaseScreen.tsx");
    const persist = fn(phone, "persistConfig");
    const saves = persist.callsOf("saveBaseConfig");
    expect(saves.length, `persistConfig saves through saveBaseConfig — ${persist.where}`).toBeGreaterThan(0);
    for (const s of saves) {
      const h = failureOf(s);
      expect(!!h && sayings(h, "writeFailed.databaseSave", "reason").length > 0, `a database not saved is said with its reason — ${s.where}`).toBe(true);
      // The phone puts its screen back as well, and makes no entry for a database it did not save.
      expect(!!h && h.callsOf("setLoaded").some((x) => h.conditionsOf(x).some((k) => k.holds && k.test.uses("shown"))), `a failed save shows the database it showed — ${s.where}`).toBe(true);
    }
    const persists = phone.callsOf("persistConfig");
    expect(persists.filter((x) => x.args.length < 2).map((x) => x.where), "a save of the phone's database without what it showed").toEqual([]);
    expect(persists.some((x) => {
      let n: ts.Node = x.node;
      while (n.parent && !ts.isIfStatement(n.parent)) n = n.parent;
      const stmt = n.parent;
      return !!stmt && ts.isIfStatement(stmt) && stmt.expression.pos <= x.node.pos && x.node.end <= stmt.expression.end && isReturnOf(stmt.thenStatement as ts.Statement, null);
    }), `a new entry is made only for a database that was saved — ${phone.where}`).toBe(true);
  });

  it("who is told that a note could not be linked, says so", () => {
    // `createTaskTimeBlock`, `createEntryEvent` and `createProviderTask` answer
    // `anchored: false` instead of throwing: what was asked for exists by then.
    const readers = shipped()
      .filter((f) => f.text.includes("anchored"))
      .filter((f) => nodesIn(code(f.rel), ts.isPropertyAccessExpression).some((p) => p.node.name.text === "anchored"))
      .map((f) => f.rel);
    expect(readers.sort()).toEqual([
      "apps/desktop/src/components/BaseViewer.tsx",
      "apps/desktop/src/components/tasks/TasksView.tsx",
      "apps/mobile/src/components/useTaskRowActions.tsx",
      "apps/mobile/src/screens/base/BaseScreen.tsx",
      "packages/ui/src/pim/taskToProvider.ts",
    ]);
    for (const rel of readers) {
      const f = code(rel);
      expect(f.translates("pim.blockNotAnchored") || f.translates("tasks.providerAnchorFailed") || f.saysExactly("notAnchored") || f.mentions("pim.blockNotAnchored") || f.mentions("tasks.providerAnchorFailed"), `${rel} reads anchored and never says it — ${f.where}`).toBe(true);
    }
  });
});

void NO_FACTS;
