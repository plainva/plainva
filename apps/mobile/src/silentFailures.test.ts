import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, Facts, valueOf, type CallFact, type Located } from "@plainva/ui/testing/sourceFacts";

/**
 * Four silent failures (S20).
 *
 * Each of these did exactly what it was told and said nothing about it. The
 * shape they share is a branch that returns — an `if` guard, a missing
 * `.catch`, a condition on the wrong thing — where the user is left believing
 * the action landed.
 *
 * The assertions read the SOURCE on purpose. Three of the four are about a
 * question being asked, a promise being caught, or a branch not being taken;
 * a test with mocks would assert against its own mocks and stay green while
 * the branch quietly returns in the app.
 *
 * They read it from the syntax tree (stability plan R18): a place is found by
 * its contract — the function by the call it makes or by its declared name,
 * an element by what it shows — and asked there, so a line break, a renamed
 * local or a handler written as a function declaration does not decide the
 * answer. "The write says its failure" is asked as: where a throw of the call
 * lands (a `try`'s `catch`, a chained `.catch`), that handler says it.
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));
const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
const M = "apps/mobile/src/";
const file = (rel: string) => code(M + rel);

/* ----------------------------------------------------------- questions -- */

const factsAt = (l: Pick<Located, "rel" | "file">, node: ts.Node) => new Facts([{ rel: l.rel, file: l.file, node }]);
const whereOf = (l: Pick<Located, "rel" | "file">, node: ts.Node) => `${l.rel}:${l.file.getLineAndCharacterOfPosition(node.getStart(l.file)).line + 1}`;
const bare = (n: ts.Node): ts.Node => {
  while ((ts.isParenthesizedExpression(n) || ts.isAwaitExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isVoidExpression(n) || ts.isJsxExpression(n)) && (n as ts.ParenthesizedExpression).expression) n = (n as ts.ParenthesizedExpression).expression;
  return n;
};

/** The one function a file declares under that name: `const x = …`, `function x`, a method or member `x`. */
function fn(f: Facts, name: string): Facts {
  const isFn = (n: ts.Node | undefined): boolean => {
    if (!n) return false;
    const b = bare(n);
    return ts.isArrowFunction(b) || ts.isFunctionExpression(b) || (ts.isCallExpression(b) && HOOK.test(factsAt(f.roots[0], b.expression).text) && b.arguments.some((a) => isFn(a)));
  };
  const declared: Located[] = f.declarations().filter((d) => d.name === name && (ts.isFunctionDeclaration(d.at.node) || (ts.isVariableDeclaration(d.at.node) && isFn(d.at.node.initializer)))).map((d) => d.at);
  // A declared function first; a method or member (`async keepOnDevice() {}`) where nothing is declared under the name.
  const hits: Located[] = declared.length > 0 ? declared : f.propertiesOf(name).filter((p) => ts.isMethodDeclaration(p.node) || isFn(p.value));
  if (hits.length !== 1) throw new Error(`${f.files.join(", ")}: expected one function "${name}", found ${hits.length} ${hits.map((h) => h.where).join(", ")}`);
  return hits[0].inside();
}

/** The innermost function of a file that makes the call — the place a rule about that call stands in. */
function fnCalling(f: Facts, callee: string): Facts {
  const all = f.functionsWhere((x) => x.calls(callee));
  const inner = all.filter((a) => !all.some((b) => b !== a && b.roots[0].node.pos >= a.roots[0].node.pos && b.roots[0].node.end <= a.roots[0].node.end));
  if (inner.length !== 1) throw new Error(`${f.files.join(", ")}: expected one function calling ${callee}, found ${inner.length} ${inner.map((h) => h.where).join(", ")}`);
  return inner[0];
}

/** A hook that keeps the function it is handed (`useCallback(fn)`): `const x = useCallback(fn)` declares the function x. */
const HOOK = /^use[A-Z]\w*$/;

/** A function handed to one of these is called later, by someone else: its throw does not reject the call. */
const DEFERRED = /^(use[A-Z]\w*|setTimeout|setInterval|requestAnimationFrame|queueMicrotask|addEventListener|on[A-Z]\w*)$/;

/**
 * Where a throw of the call lands: the `catch` of a `try` around it, the
 * handler of a `.catch` (or a `.then`'s second argument) chained on it — also
 * past a callback or an immediately called function it stands in, whose throw
 * rejects that call. Null when it leaves its function: thrown on.
 */
function failureOf(at: Pick<Located, "rel" | "file" | "node">): Facts | null {
  let n: ts.Node = at.node;
  for (let p: ts.Node | undefined = n.parent; p; n = p, p = p.parent) {
    if (ts.isPropertyAccessExpression(p) && p.expression === n && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      const handler = p.name.text === "catch" ? p.parent.arguments[0] : p.name.text === "then" ? p.parent.arguments[1] : undefined;
      if (handler) return factsAt(at, handler);
      continue;
    }
    if (ts.isTryStatement(p) && p.tryBlock === n && p.catchClause) return factsAt(at, p.catchClause.block);
    if (ts.isFunctionLike(p)) {
      let q: ts.Node = p;
      while (q.parent && ts.isParenthesizedExpression(q.parent)) q = q.parent;
      const call = q.parent;
      if (!call || !ts.isCallExpression(call)) return null;
      const callee = bare(call.expression);
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
      if (call.expression !== q && (!call.arguments.includes(q as ts.Expression) || DEFERRED.test(name))) return null;
      p = call;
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
    const v = bare(p.value);
    return ts.isIdentifier(v) && whole.declarations().some((d) => d.name === v.text && d.init.calls("errorText"));
  });
}

/** The `toast.error` calls of a scope that say the sentence, with `field` carrying the reason through `errorText`. */
const sayings = (scope: Facts, key: string, field?: string) =>
  scope.callsOf("toast.error").filter((c) => c.inside().translations(key).some((tc) => field === undefined || carries(tc, field)));

const PROPERTY_WRITE = ["mobile.propertyWriteFailed", "message"] as const;
const saysPropertyWrite = (scope: Facts) => sayings(scope, ...PROPERTY_WRITE).length > 0;

/** `toast.error(… e.message …)`: the error's own words where `errorText` words it. */
function bareMessages(scope: Facts): string[] {
  return scope.callsOf("toast.error").filter((c) => {
    let hit = false;
    const visit = (n: ts.Node) => {
      if (ts.isPropertyAccessExpression(n) && n.name.text === "message") hit = true;
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "String") hit = true;
      ts.forEachChild(n, visit);
    };
    c.args.forEach(visit);
    return hit;
  }).map((c) => c.where);
}

/** Whether a function catches anything: a `catch` block or a `.catch(…)`. */
const catches = (scope: Facts) => handlersIn(scope).length > 0;

/** The statement right after the one the node stands in, in the same block. */
function nextStatement(at: Pick<Located, "node">): ts.Statement | undefined {
  let s: ts.Node = at.node;
  while (s.parent && !ts.isBlock(s.parent) && !ts.isSourceFile(s.parent)) s = s.parent;
  const block = s.parent as ts.Block | undefined;
  if (!block) return undefined;
  const i = block.statements.indexOf(s as ts.Statement);
  return block.statements[i + 1];
}
const isReturnOf = (s: ts.Statement | undefined, value?: null | boolean) =>
  !!s && ts.isReturnStatement(s) && (value === undefined ? !s.expression : !!s.expression && (value === null ? s.expression.kind === ts.SyntaxKind.NullKeyword : value ? s.expression.kind === ts.SyntaxKind.TrueKeyword : s.expression.kind === ts.SyntaxKind.FalseKeyword));
/** Whether the scope returns that literal anywhere. */
function returns(scope: Facts, value: null | boolean): boolean {
  let hit = false;
  for (const r of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isReturnStatement(n) && isReturnOf(n, value)) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return hit;
}

/** The locals a call's result is bound to in a scope (`const x = await call(…)`). */
const resultOf = (scope: Facts, callee: string) => scope.bindings(callee);

/** Whether the call's outcome is handed to the sayer: `sayer(await call(…), …)` or `sayer(<binding>…, …)`. */
function outcomeSaidBy(scope: Facts, callee: string, sayer: string, part?: string): boolean {
  const bound = resultOf(scope, callee);
  return scope.callsOf(sayer).some((c) => {
    const a = c.args[0];
    if (!a) return false;
    const arg = factsAt(c, a);
    if (part === undefined && arg.calls(callee)) return true;
    const b = bare(a);
    if (part === undefined) return ts.isIdentifier(b) && bound.includes(b.text);
    return ts.isPropertyAccessExpression(b) && b.name.text === part && ts.isIdentifier(b.expression) && bound.includes(b.expression.text);
  }) && scope.callsOf(sayer).every((c) => c.args.length >= 2 && factsAt(c, c.args[1]).uses("toast"));
}


/** Whether a condition, as it holds there, says "the row is a database entry" (`row.source === "database"` holds, or `!==` does not). */
function onDatabaseEntry(test: Facts, holds: boolean): boolean | undefined {
  const t = bare(test.roots[0].node);
  if (!ts.isBinaryExpression(t) || !test.uses("source") || !test.saysExactly("database")) return undefined;
  const op = t.operatorToken.kind;
  if (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken) return holds;
  if (op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken) return !holds;
  return undefined;
}

/* --------------------------------------------------------------- rules -- */

describe("renewing recovery asks before it invalidates", () => {
  it("asks, and stops when the answer is no", () => {
    // The tap used to rotate straight away. Renewing makes the recovery file
    // the user is holding worthless — if the share sheet is then dismissed,
    // they have no working recovery at all.
    const renew = fnCalling(file("screens/SecurityAreaScreen.tsx"), "rotateMobileWorkspaceRecovery");
    const answers = renew.declarations().filter((d) => ts.isAwaitExpression(d.init.roots[0].node) && d.init.calls("mConfirm"));
    expect(answers.length, `renewRecovery must await the question before it rotates — ${renew.where}`).toBeGreaterThan(0);
    const rotate = renew.callsOf("rotateMobileWorkspaceRecovery")[0];
    const gated = renew.conditionsOf(rotate).some((c) => c.holds && answers.some((a) => c.test.uses(a.name)));
    expect(gated, `a declined question must stop the rotation — ${rotate.where}`).toBe(true);
  });

  it("the question names the consequence, in every language", () => {
    for (const lang of LANGS) {
      const d = dict(lang);
      expect(d.workspaceSecurity?.renewConfirmTitle, `${lang} lacks the question`).toBeTruthy();
      expect(d.workspaceSecurity?.renewConfirmBody, `${lang} lacks the consequence`).toBeTruthy();
    }
  });
});

describe("the composer without a mailbox says so", () => {
  const composer = () => file("screens/MailComposeScreen.tsx");
  const emptyState = () => {
    const hits = composer().elementsOf("EmptyState").filter((e) => e.inside().translates("mail.noAccounts"));
    expect(hits.length, `the composer draws one empty state saying mail.noAccounts — ${composer().where}`).toBe(1);
    return hits[0];
  };

  it("shows the empty state instead of a form that cannot send", () => {
    // Reachable from a note ("send as mail") with no account at all: the form
    // rendered, and send() returned wordlessly on `if (!vaultId || !account)`.
    const el = emptyState();
    const onEmpty = composer().conditionsOf(el).some((c) => c.holds && c.test.uses("length"));
    expect(onEmpty, `the empty state stands where the account list is empty — ${el.where}`).toBe(true);
    const action = el.attr("action")?.initializer;
    expect(!!action && factsAt(el, action).uses("onOpenAccounts"), `an empty state without a way out is a dead end — ${el.where}`).toBe(true);
  });

  it("waits for the account list before claiming there is none", () => {
    // Without the flag the empty state flashes on every open, because the
    // list arrives one tick later.
    const el = emptyState();
    const gates = composer().gatesOf("EmptyState").filter((g) => composer().conditionsOf(el).some((c) => c.holds && c.test.uses(g.value)));
    expect(gates.length, `the empty state waits on a flag of its own — ${el.where}`).toBeGreaterThan(0);
    expect(gates.some((g) => composer().callsOf(g.setter).some((c) => !!c.args[0] && bare(c.args[0]).kind === ts.SyntaxKind.TrueKeyword)), `the flag is set once the list is there — ${composer().where}`).toBe(true);
  });

  it("is wired to the accounts screen", () => {
    const routes = code(M + "routes.tsx");
    const composers = routes.elementsOf("MailComposeScreen");
    expect(composers.length, `routes.tsx draws the composer — ${routes.where}`).toBeGreaterThan(0);
    for (const el of composers) {
      const to = el.attr("onOpenAccounts")?.initializer;
      const pushes = !!to && factsAt(el, to).callsOf(/(^|\.)push$/).some((c) => !!c.args[0] && factsAt(c, c.args[0]).property("kind", "mailaccounts"));
      expect(pushes, `the composer's way out leads to the accounts screen — ${el.where}`).toBe(true);
    }
  });
});

describe("a property change that fails, says it failed", () => {
  const sheet = () => file("components/NoteContextSheet.tsx");

  it("catches the write", () => {
    const writes = sheet().callsOf("commitCellValue");
    expect(writes.length, `the sheet writes properties through commitCellValue — ${sheet().where}`).toBeGreaterThan(0);
    for (const w of writes) {
      const handler = failureOf(w);
      expect(!!handler && saysPropertyWrite(handler), `a property write of the sheet must say its failure (mobile.propertyWriteFailed with errorText) — ${w.where}`).toBe(true);
    }
  });

  it("does not offer editing where the workspace forbids writing", () => {
    // Read-only and comment-only membership: the editor opened, the write
    // failed at the adapter, and the old value stayed on screen.
    const s = sheet();
    let defaulted = false;
    const visit = (n: ts.Node) => {
      if (ts.isBindingElement(n) && ts.isIdentifier(n.name) && n.name.text === "canWrite" && !!n.initializer && n.initializer.kind === ts.SyntaxKind.TrueKeyword) defaulted = true;
      ts.forEachChild(n, visit);
    };
    visit(s.roots[0].file);
    expect(defaulted, `canWrite is a prop that defaults to true — ${s.where}`).toBe(true);
    const editable = s.propertiesOf("editable");
    expect(editable.length > 0 && editable.every((p) => s.dependsOn(p.value, "canWrite")), `rows must be static without the write right — ${editable.map((p) => p.where).join(", ") || s.where}`).toBe(true);
    const adders = s.elementsOf("button").filter((b) => b.inside().translates("editor.addProperty"));
    expect(adders.length, `the sheet offers to add a property — ${s.where}`).toBeGreaterThan(0);
    for (const b of adders) expect(s.conditionsOf(b).some((c) => c.holds && c.test.uses("canWrite")), `adding a property must be gated too — ${b.where}`).toBe(true);
    // Counted per SURFACE, not as a total: D5 added a third consumer of the same
    // right (the comments sheet, which hides "accept suggestion" without it), and
    // a bare total would have read that as a regression. What must not drift is
    // that BOTH property surfaces - the sheet and the docked column - are told.
    const note = file("screens/NoteScreen.tsx");
    const told = note.elementsOf("NoteContextSheet");
    const reachesWriteRight = (l: Located, node: ts.Node, depth = 3): boolean => {
      const f = factsAt(l, node);
      if (f.mentions("content.write")) return true;
      const b = bare(node);
      return depth > 0 && ts.isIdentifier(b) && note.declarations().some((d) => d.name === b.text && reachesWriteRight(l, d.init.roots[0].node, depth - 1));
    };
    expect(told.map((el) => el.where), "both the sheet and the docked column are drawn").toHaveLength(2);
    for (const el of told) {
      const right = el.attr("canWrite")?.initializer;
      expect(!!right && reachesWriteRight(el, right), `both the sheet and the docked column must be told the workspace's write right (content.write) — ${el.where}`).toBe(true);
    }
  });

  it("names the failure in every language", () => {
    for (const lang of LANGS) {
      const v = dict(lang).mobile?.propertyWriteFailed;
      expect(v, `${lang} lacks mobile.propertyWriteFailed`).toBeTruthy();
      expect(v, `${lang} must carry the reason`).toContain("{{message}}");
    }
  });
});

describe("a database cell that cannot be written, says so", () => {
  const screen = () => file("screens/base/BaseScreen.tsx");
  /** BaseScreen's one cell write: the function that calls commitCellValue, and the name it is declared under. */
  const cellWrite = () => {
    const writer = fnCalling(screen(), "commitCellValue");
    const decl = writer.roots[0].node;
    const named = screen()
      .declarations()
      .filter((d) => d.at.node.pos <= decl.pos && decl.end <= d.at.node.end && d.init.calls("commitCellValue"))
      .sort((a, b) => b.at.node.pos - a.at.node.pos)[0];
    expect(named, `BaseScreen lost its one cell write — ${screen().where}`).toBeDefined();
    return { writer, name: named!.name };
  };

  it("writes every cell through the one function that catches", () => {
    // The checkbox in the table, a card carried to another column and a bar's
    // edge in the timeline each called `commitCellValue` with a bare `.then()`
    // or none at all: a refused write — a properties block that is no YAML map,
    // a read-only membership — was an unhandled rejection and nothing on screen.
    const calls = screen().callsOf("commitCellValue");
    expect(calls.map((c) => c.where), "a cell is written past the one cell write").toHaveLength(1);
    const { writer } = cellWrite();
    const call = calls[0];
    expect(ts.isAwaitExpression(call.node.parent), `the cell write awaits commitCellValue — ${call.where}`).toBe(true);
    const handler = failureOf(call);
    expect(!!handler && saysPropertyWrite(handler), `a refused cell write says mobile.propertyWriteFailed with errorText — ${call.where}`).toBe(true);
    expect(!!handler && returns(handler, false), `the caller has to learn that nothing was written (return false) — ${writer.where}`).toBe(true);
  });

  it("does not announce a retry that nothing makes", () => {
    // `mobile.saveRetry` is the editor's sentence — its saver does try again.
    // The cell editor said it too, and a refused write is never tried again.
    const { name } = cellWrite();
    const callers = screen().functionsWhere((f) => f.calls(name));
    expect(callers.length, `the cell write has callers — ${screen().where}`).toBeGreaterThan(0);
    const bad = callers.filter((f) => f.mentions("mobile.saveRetry")).map((f) => f.where);
    expect(bad, "a cell write must not announce a retry (mobile.saveRetry)").toEqual([]);
  });

  it("queries the rows anew only after a write that landed", () => {
    // The screen shows the index's rows, not the value being written: left
    // alone after a failure, the cell goes on showing what the note says.
    const { name } = cellWrite();
    const writes = screen().callsOf(name);
    expect(writes.length, `BaseScreen writes cells through its cell write — ${screen().where}`).toBeGreaterThan(0);
    const bad: string[] = [];
    let chained = 0;
    for (const w of writes) {
      const p = w.node.parent;
      if (ts.isPropertyAccessExpression(p) && p.name.text === "then" && ts.isCallExpression(p.parent)) {
        chained++;
        const cb = p.parent.arguments[0];
        const param = cb && (ts.isArrowFunction(cb) || ts.isFunctionExpression(cb)) && cb.parameters[0] && ts.isIdentifier(cb.parameters[0].name) ? cb.parameters[0].name.text : undefined;
        const requeries = cb ? factsAt(w, cb).callsOf("requery") : [];
        if (!param || requeries.length === 0 || !requeries.every((r) => screen().conditionsOf(r).some((c) => c.holds && c.test.uses(param)))) bad.push(`${w.where}: re-queries without asking whether the write landed`);
      } else if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) bad.push(`${w.where}: nobody reads whether the write landed`);
    }
    expect(chained, `the cell writes re-query after a landed write — ${screen().where}`).toBeGreaterThan(0);
    expect(bad, "a cell write re-queries only after a write that landed").toEqual([]);
  });
});

describe("a write that fails is said for what it is", () => {
  // Three kinds of the same silence (finding 2026-10-09, read on 2026-10-12):
  // "retrying in the background" where nothing retries, the bare message of an
  // error where `errorText` words it — for a properties block that is no YAML
  // that message is the parser's quote of the note's own line —, and a loop
  // that swallowed whatever a note threw. The desktop's
  // `silentPropertyWrites.test.ts` lists every such call of both shells; what
  // stands here are the phone's own sentences.

  it("the context graph does not announce a retry after a link it could not write", () => {
    const accept = fnCalling(file("components/ContextGraph.tsx"), "appendWikiLink");
    const write = accept.callsOf("appendWikiLink")[0];
    const handler = failureOf(write);
    expect(!!handler && sayings(handler, "graph.cleanupActionFailed").length > 0, `a link that could not be written says graph.cleanupActionFailed — ${write.where}`).toBe(true);
    expect(accept.mentions("mobile.saveRetry"), `nothing retries a link: no mobile.saveRetry — ${accept.where}`).toBe(false);
  });

  it("the database screen does not announce a retry for its own file or for a folder", () => {
    const screen = file("screens/base/BaseScreen.tsx");
    expect(screen.stringsWhere("mobile.saveRetry").map((s) => s.where), "the database screen announces no retry (mobile.saveRetry)").toEqual([]);
    expect(screen.uses("saveRetry"), `the database screen reaches no saveRetry — ${screen.where}`).toBe(false);
    const persist = fn(screen, "persistConfig");
    const save = persist.callsOf("saveBaseConfig")[0];
    const failed = failureOf(save);
    expect(!!failed && sayings(failed, "writeFailed.databaseSave", "reason").length > 0, `a database not saved says writeFailed.databaseSave with its reason — ${save.where}`).toBe(true);
    const folder = fnCalling(screen, "vaultOps.createFolder");
    const create = folder.callsOf("vaultOps.createFolder")[0];
    const refused = failureOf(create);
    const said = refused ? sayings(refused, "database.createFolderFailed") : [];
    expect(said.length > 0 && said.every((c) => isReturnOf(nextStatement(c), null)), `a folder not created says database.createFolderFailed and stops (return null) — ${create.where}`).toBe(true);
  });

  it("the tasks screen says a refused write in the sentence of a property write, not in the error's own words", () => {
    // The write of a task note is the shared row hook's since E1 (2026-10-24).
    const places = [fn(file("components/useTaskRowActions.tsx"), "writeDbNote"), fn(file("screens/TasksScreen.tsx"), "setNoteExcluded"), fn(file("screens/TasksScreen.tsx"), "toggleDbRow")];
    for (const place of places) {
      expect(handlersIn(place).some(saysPropertyWrite), `a refused write says mobile.propertyWriteFailed with errorText — ${place.where}`).toBe(true);
      expect(bareMessages(place), `a refused write is said in errorText's words, not the error's own — ${place.where}`).toEqual([]);
    }
  });

  it("hiding every template at once counts the notes it could not write", () => {
    const hide = fn(file("screens/TasksScreen.tsx"), "hideAllTemplates");
    const counters = new Set<string>();
    for (const h of handlersIn(hide)) for (const r of h.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && ts.isIdentifier(n.left)) counters.add(n.left.text);
        if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && n.operator === ts.SyntaxKind.PlusPlusToken && ts.isIdentifier(n.operand)) counters.add(n.operand.text);
        ts.forEachChild(n, visit);
      };
      visit(r.node);
    }
    expect(counters.size, `a template that cannot be written is counted — ${hide.where}`).toBeGreaterThan(0);
    const told = sayings(hide, "database.bulkSetPartial").filter((c) => c.inside().translations("database.bulkSetPartial").some((tc) => !!tc.args[1] && [...counters].some((k) => factsAt(tc, tc.args[1]).propertiesOf("failed").some((p) => factsAt(p, p.value).uses(k)))));
    expect(told.length > 0 && told.every((c) => hide.conditionsOf(c).some((x) => x.holds && [...counters].some((k) => x.test.uses(k)))), `the count is said (database.bulkSetPartial) when a note failed — ${hide.where}`).toBe(true);
  });

  it("a tick from a notification or in the calendar says why it did not land", () => {
    const intent = fn(code(M + "services/reminderActions.ts"), "runReminderIntent");
    expect(handlersIn(intent).some(saysPropertyWrite), `a tick from a notification says mobile.propertyWriteFailed with errorText — ${intent.where}`).toBe(true);
    const calendar = fn(file("screens/PimCalendarScreen.tsx"), "toggleTask");
    const tick = calendar.callsOf("tickPhoneDueTask")[0];
    expect(tick, `the calendar ticks through tickPhoneDueTask — ${calendar.where}`).toBeDefined();
    const handler = failureOf(tick);
    // A database entry's tick gets the sentence of a property write; a checkbox in a note says its reason.
    const onDatabase = (c: CallFact, entry: boolean) => calendar.conditionsOf(c).some((x) => onDatabaseEntry(x.test, x.holds) === entry);
    expect(!!handler && sayings(handler, ...PROPERTY_WRITE).some((c) => onDatabase(c, true)), `a database entry's tick says mobile.propertyWriteFailed — ${tick.where}`).toBe(true);
    expect(!!handler && sayings(handler, "writeFailed.checkbox", "reason").some((c) => onDatabase(c, false)), `a checkbox's tick says writeFailed.checkbox with its reason — ${tick.where}`).toBe(true);
    expect(bareMessages(calendar), `a refused tick is said in errorText's words — ${calendar.where}`).toEqual([]);
  });

  it("the pinboard says a refused colour or label through errorText", () => {
    const board = file("screens/base/PinboardView.tsx");
    for (const name of ["pickColor", "editLabels"]) {
      const place = fn(board, name);
      expect(handlersIn(place).some(saysPropertyWrite), `a refused write says mobile.propertyWriteFailed with errorText — ${place.where}`).toBe(true);
    }
    expect(bareMessages(fn(board, "pickColor")), "a refused colour is not said as String(e)").toEqual([]);
  });

  it("a property renamed or removed from the sheet waits for what happened and says it", () => {
    const sheet = file("screens/base/PropertyEditSheet.tsx");
    const rename = fnCalling(sheet, "renameBaseProperty");
    const outcome = resultOf(rename, "renameBaseProperty");
    expect(outcome.length, `the rename waits for its outcome — ${rename.where}`).toBeGreaterThan(0);
    // A refusal leaves the sheet open on the property as it is.
    const refusal = rename.callsOf("toast.error").filter((c) => c.inside().callsOf("renameRefusedText").some((r) => !!r.args[1] && outcome.some((o) => factsAt(r, r.args[1]).uses(o)) && factsAt(r, r.args[1]).uses("refused")));
    expect(refusal.length > 0 && refusal.every((c) => isReturnOf(nextStatement(c))), `a refusal names the notes (renameRefusedText) and stops — ${rename.where}`).toBe(true);
    // The one rule of both shells (`sayRewriteOutcome`): a count of what failed, a vanished note as skipped (decision E20).
    expect(outcomeSaidBy(rename, "renameBaseProperty", "sayRewriteOutcome", "result"), `the rename's result is said by sayRewriteOutcome — ${rename.where}`).toBe(true);
    const remove = fnCalling(sheet, "deleteBaseProperty");
    expect(outcomeSaidBy(remove, "deleteBaseProperty", "sayRewriteOutcome"), `the removal's result is said by sayRewriteOutcome — ${remove.where}`).toBe(true);
    // Neither loop of the service swallows a note any more.
    const ops = code(M + "services/baseOps.ts");
    for (const name of ["renameBaseProperty", "deleteBaseProperty"]) {
      const f = fn(ops, name);
      expect(catches(f), `${name} hands every failure on, it catches none — ${f.where}`).toBe(false);
    }
  });

  it("a property filled in, a date column switched and a reverse cell edited say what failed", () => {
    // Sammelplan § 3.71 no. 1–3: each loop goes on past a note it cannot
    // write, and the screen says the count — never a quiet rejection.
    const sheet = file("screens/base/PropertyEditSheet.tsx");
    const fill = fnCalling(sheet, "fillBaseProperty");
    expect(outcomeSaidBy(fill, "fillBaseProperty", "sayRewriteOutcome"), `the fill's result is said by sayRewriteOutcome — ${fill.where}`).toBe(true);
    const fillCall = fill.callsOf("fillBaseProperty")[0];
    expect(saysPropertyWrite(failureOf(fillCall) ?? new Facts([])), `a failed fill says mobile.propertyWriteFailed with errorText — ${fillCall.where}`).toBe(true);
    const type = fnCalling(sheet, "convertBaseDateColumn");
    const convert = type.callsOf("convertBaseDateColumn")[0];
    expect(type.conditionsOf(convert).some((c) => !c.holds && c.test.calls("dateSwitchLosesTime") && c.test.calls("mConfirm")), `a time is dropped only after a question — ${convert.where}`).toBe(true);
    expect(outcomeSaidBy(type, "convertBaseDateColumn", "sayRewriteOutcome"), `the switch's result is said by sayRewriteOutcome — ${type.where}`).toBe(true);
    const screen = file("screens/base/BaseScreen.tsx");
    const reverse = fnCalling(screen, "editReverseCell");
    const edit = reverse.callsOf("editReverseCell")[0];
    const outcome = resultOf(reverse, "editReverseCell");
    const said = reverse.callsOf("sayReverseRelationOutcome").filter((c) => !!c.args[0] && outcome.some((o) => factsAt(c, c.args[0]).uses(o)) && reverse.conditionsOf(c).some((x) => x.holds && outcome.some((o) => x.test.uses(o))));
    expect(said.length, `a reverse edit's outcome is said when there is one — ${reverse.where}`).toBeGreaterThan(0);
    expect(saysPropertyWrite(failureOf(edit) ?? new Facts([])), `a failed reverse edit says mobile.propertyWriteFailed with errorText — ${edit.where}`).toBe(true);
    const create = fn(screen, "createViewColumn");
    const filled = create.callsOf("fillBaseProperty").filter((c) => c.args.some((a) => factsAt(c, a).calls("notesMissingProperty")));
    expect(filled.length > 0 && outcomeSaidBy(create, "fillBaseProperty", "sayRewriteOutcome"), `a new column filled in says its count — ${create.where}`).toBe(true);
    // The service hands every count back; none of its loops catches.
    const ops = code(M + "services/baseOps.ts");
    for (const name of ["fillBaseProperty", "convertBaseDateColumn", "editReverseCell"]) {
      const f = fn(ops, name);
      expect(catches(f), `${name} hands every failure on, it catches none — ${f.where}`).toBe(false);
    }
  });

  it("a property of one note renamed in its sheet says a refusal and changes nothing then", () => {
    // Sammelplan § 3.173 no. 2: a taken name, a block that is no map — said
    // with the reason, and neither the type nor the sheet move on.
    const sheet = file("components/NoteContextSheet.tsx");
    const rename = fnCalling(sheet, "renameNoteProperty");
    const call = rename.callsOf("renameNoteProperty")[0];
    const handler = failureOf(call);
    const said = handler ? sayings(handler, ...PROPERTY_WRITE) : [];
    expect(said.length > 0 && said.every((c) => isReturnOf(nextStatement(c))), `a refused rename says mobile.propertyWriteFailed and stops there — ${call.where}`).toBe(true);
    const f = fn(code(M + "services/baseOps.ts"), "renameNoteProperty");
    expect(catches(f), `renameNoteProperty hands every failure on — ${f.where}`).toBe(false);
    for (const lang of LANGS) expect(dict(lang).properties?.renameInNoteHint, `${lang} lacks properties.renameInNoteHint`).toBeTruthy();
  });

  it("the sentences exist in every language", () => {
    for (const lang of LANGS) {
      const d = dict(lang);
      expect(d.database?.renamePropertyRefused, `${lang} lacks database.renamePropertyRefused`).toContain("{{notes}}");
      expect(d.database?.bulkSetPartial, `${lang} lacks database.bulkSetPartial`).toContain("{{failed}}");
      expect(d.database?.createFolderFailed, `${lang} lacks database.createFolderFailed`).toBeTruthy();
      expect(d.inputRejected?.propertyNameTaken, `${lang} lacks inputRejected.propertyNameTaken`).toBeTruthy();
      expect(d.graph?.cleanupActionFailed, `${lang} lacks graph.cleanupActionFailed`).toBeTruthy();
      expect(d.editor?.saveFailed, `${lang} lacks editor.saveFailed`).toBeTruthy();
    }
  });
});

describe("saving with .eml saves the .eml", () => {
  const screen = () => file("screens/MailMessageScreen.tsx");
  // The decision lives in the shared core since open-items plan 3.77 — the
  // desktop calls it too (`addEmlToMailNote`, `mailCaptureNotice`), and
  // `apps/desktop/src/services/mail/mailCapture.test.ts` holds its behaviour.
  const shared = () => code("packages/ui/src/mail/mailCapture.ts");

  it("decides on the raw copy, not on whether the note is new", () => {
    // `mode === "eml" && res.created` skipped the whole point of the action
    // the second time a message was captured — and the toast said only that
    // the note already existed.
    const adds = screen().callsOf("addEmlToMailNote");
    expect(adds.length, `the message screen adds the raw copy through addEmlToMailNote — ${screen().where}`).toBeGreaterThan(0);
    for (const add of adds) {
      const conditions = screen().conditionsOf(add);
      expect(conditions.some((c) => c.holds && c.test.saysExactly("eml")), `the raw copy is added in the .eml mode — ${add.where}`).toBe(true);
      expect(conditions.filter((c) => c.test.uses("created")).map((c) => c.at.where), "the .eml must not hang on whether the note was created").toEqual([]);
      expect(ts.isAwaitExpression(add.node.parent), `the raw copy is awaited — ${add.where}`).toBe(true);
      const options = add.args[0] ? factsAt(add, add.args[0]) : null;
      expect(!!options && ["adapter", "message", "note"].every((k) => options.propertiesOf(k).length > 0), `the raw copy is added to the captured note — ${add.where}`).toBe(true);
    }
    // Read by the shared linear reader since plan Befunde 24.09., E6 (was an
    // inline `[[….eml]]` pattern, quadratic on a run of "[").
    const linked = fn(shared(), "addEmlToMailNote");
    const stops: string[] = [];
    for (const r of linked.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isReturnStatement(n) && n.expression && ts.isObjectLiteralExpression(bare(n.expression))) {
          const obj = factsAt(r, n.expression);
          if (obj.propertiesOf("added").some((p) => bare(p.value).kind === ts.SyntaxKind.FalseKeyword) && obj.propertiesOf("emlPath").some((p) => bare(p.value).kind === ts.SyntaxKind.NullKeyword) && linked.conditionsOf({ rel: r.rel, file: r.file, node: n }).some((c) => c.holds && c.test.calls("hasEmlWikiLink"))) stops.push(whereOf(r, n));
        }
        ts.forEachChild(n, visit);
      };
      visit(r.node);
    }
    expect(stops.length, `an already linked raw copy must not be written twice — ${linked.where}`).toBeGreaterThan(0);
  });

  it("says that the raw copy was added", () => {
    const notices = screen().translations().filter((tc) => !!tc.args[0] && ts.isCallExpression(bare(tc.args[0])) && factsAt(tc, tc.args[0]).callsOf("mailCaptureNotice").some((n) => !!n.args[1] && ts.isPropertyAccessExpression(bare(n.args[1])) && (bare(n.args[1]) as ts.PropertyAccessExpression).name.text === "added"));
    expect(notices.length, `the notice says whether the raw copy was added (mailCaptureNotice) — ${screen().where}`).toBeGreaterThan(0);
    expect(shared().saysExactly("mail.emlAdded"), `the shared notice has a sentence for an added raw copy — ${shared().where}`).toBe(true);
    for (const lang of LANGS) {
      expect(dict(lang).mail?.emlAdded, `${lang} lacks mail.emlAdded`).toBeTruthy();
    }
  });
});

const LANGS = ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"] as const;

function dict(lang: string): {
  workspaceSecurity?: Record<string, string>;
  mobile?: Record<string, string>;
  mail?: Record<string, string>;
  database?: Record<string, string>;
  inputRejected?: Record<string, string>;
  properties?: Record<string, string>;
  graph?: Record<string, string>;
  editor?: Record<string, string>;
} {
  return JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as never;
}

// Keep valueOf in reach for value comparisons (no raw getText in this guard).
void valueOf;
