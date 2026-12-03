import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { code, Facts, type CallFact, type Located } from "@plainva/ui/testing/sourceFacts";
import { REPO, shippedSources } from "./test-sourceTree";

/**
 * A write the user started is never answered by the console alone
 * (Sammelplan § 3.63 no. 1, § 3.134 nos. 2 and 3, § 3.135 no. 3, § 3.87
 * nos. 1, 2 and 5; plan Fehlerbereinigung, P11).
 *
 * A database created in the editor or in the settings, a ticked checkbox, a
 * new entry and a new template of a database, an overview adopted, a
 * database saved, a task moved into its database: when the vault refused the
 * write — an open conflict, a workspace role without write access, a folder
 * that could not be made — the failure went to the console, came back as
 * `null` and was taken for "nothing to do", or stood on screen as the raw
 * English of the vault ("File or directory already exists: …"). Each of them
 * says now, in both shells, what could not be done and why: a sentence of its
 * own (`writeFailed.*`) and the reason as `errorText` reads it, which turns
 * the vault's own refusals into the user's words.
 *
 * The `silentPropertyWrites.test.ts` guard holds the same line for the
 * property writers. This one lists the creators and the handlers of this
 * package: every call of a watched function in both shells, with the sentence
 * that must stand behind it, and nothing that answers a failure with `null`.
 * The assertions read the source on purpose: what is checked is that a branch
 * exists, and a mock would assert against itself.
 *
 * Read from the syntax tree (stability plan R18): "behind a call" is where a
 * throw of the call lands — the `catch` of a `try` around it, a `.catch`
 * chained on it, past a callback or an immediately called function it stands
 * in — and a handler is found by its declared name, not by the text it
 * begins with. A line break, a renamed local or a handler written as a
 * function declaration does not decide the answer.
 */

const SHELLS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];

/** The functions a user-started write goes through, and the sentence their failure gets. */
const WATCHED = ["createInlineBase", "createTaskDatabase", "createNewTemplate", "saveNoteAsTemplate", "createTemplateIn", "createTemplateForBase", "saveNoteAsTemplateIn", "createBaseItem", "promoteTask", "adoptFileAsIndex"];

/* ----------------------------------------------------------- questions -- */

const factsAt = (l: Pick<Located, "rel" | "file">, node: ts.Node) => new Facts([{ rel: l.rel, file: l.file, node }]);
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

/** The innermost named function around a node: a declared function, a `const x = …` function, a method or member. */
function homeOf(at: Pick<Located, "rel" | "file" | "node">): Facts {
  for (let n: ts.Node | undefined = at.node.parent; n; n = n.parent) {
    if (ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) return factsAt(at, n);
    if ((ts.isVariableDeclaration(n) || ts.isPropertyAssignment(n)) && n.initializer && (ts.isArrowFunction(bare(n.initializer)) || ts.isFunctionExpression(bare(n.initializer)) || ts.isCallExpression(bare(n.initializer)))) {
      const init = bare(n.initializer);
      if (!ts.isCallExpression(init) || (ts.isIdentifier(init.expression) && HOOK.test(init.expression.text) && init.arguments.some((a) => ts.isArrowFunction(a) || ts.isFunctionExpression(a)))) return factsAt(at, n);
    }
  }
  return factsAt(at, at.file);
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

/** Whether a translation's options carry one of `fields`, worded through `errorText` (directly, or a local set from it). */
function carries(tc: CallFact, fields: readonly string[]): boolean {
  const options = tc.args[1];
  if (!options) return false;
  const whole = factsAt(tc, tc.file);
  return fields.some((field) =>
    factsAt(tc, options).propertiesOf(field).some((p) => {
      if (factsAt(p, p.value).calls("errorText")) return true;
      const v = bare(ts.isShorthandPropertyAssignment(p.node) ? p.node.name : p.value);
      return ts.isIdentifier(v) && whole.declarations().some((d) => d.name === v.text && d.init.calls("errorText"));
    }),
  );
}

/** A `writeFailed.<key>` sentence with its reason (`reason` or `keptReason`, through `errorText`). */
const sentence = (key: string) => (scope: Facts) => scope.translations(`writeFailed.${key}`).some((tc) => carries(tc, ["reason", "keptReason"]));

/** Whether a call's value is what its function returns (`return call(…)`, an arrow's body), awaited or not. */
function returned(at: Pick<Located, "node">): boolean {
  let n: ts.Node = at.node;
  while (n.parent && (ts.isAwaitExpression(n.parent) || ts.isParenthesizedExpression(n.parent))) n = n.parent;
  return !!n.parent && (ts.isReturnStatement(n.parent) || (ts.isArrowFunction(n.parent) && n.parent.body === n));
}

/** Whether the scope returns a local the call's result is bound to. */
function returnsResultOf(scope: Facts, callee: string): boolean {
  const bound = scope.bindings(callee);
  let hit = false;
  for (const r of scope.roots) {
    const visit = (n: ts.Node) => {
      if (ts.isReturnStatement(n) && n.expression && ts.isIdentifier(bare(n.expression)) && bound.includes((bare(n.expression) as ts.Identifier).text)) hit = true;
      ts.forEachChild(n, visit);
    };
    visit(r.node);
  }
  return hit;
}

/* --------------------------------------------------------------- sites -- */

interface SiteContext {
  call: CallFact;
  /** Where a throw of the call lands, or null. */
  handler: Facts | null;
  /** The named function the call stands in. */
  home: Facts;
}
type Claim = readonly [rule: string, test: (c: SiteContext) => boolean];

interface Site {
  file: string;
  writer: string;
  calls: number;
  /** How a failure of this call reaches the user. */
  how: string;
  /** What must hold for each call. */
  claims: Claim[];
}

/** The failure of the call lands in a handler that says the sentence with its reason. */
const said = (key: string): Claim => [`a failure is said as writeFailed.${key} with its reason (errorText)`, (c) => !!c.handler && sentence(key)(c.handler)];
/** The failure is thrown on to the caller: no handler between the call and its function's caller, and the result handed back. */
const thrownOn = (how: "returned" | "bound"): Claim => [
  "the failure is thrown on to the caller, and the result handed back",
  (c) => c.handler === null && (how === "returned" ? returned(c.call) : returnsResultOf(c.home, c.call.callee.split(".").pop()!)),
];

const SITES: Site[] = [
  // ── A database created in the editor or in the settings (§ 3.63 no. 1) ──
  { file: "apps/desktop/src/components/Editor.tsx", writer: "createInlineBase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  { file: "apps/mobile/src/EditorHost.tsx", writer: "createInlineBase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  { file: "apps/desktop/src/components/SettingsModal.tsx", writer: "createTaskDatabase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  { file: "apps/mobile/src/screens/SettingsAreaScreens.tsx", writer: "createTaskDatabase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  // The task database made from the hint of the task capture (plan Rückmeldungen 2026-11-05, E1).
  { file: "apps/desktop/src/services/taskDatabaseCreate.ts", writer: "createTaskDatabase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  { file: "apps/mobile/src/services/taskDatabaseCreate.ts", writer: "createTaskDatabase", calls: 1, how: "the sentence of a new database, with its reason", claims: [said("newDatabase")] },
  // ── A new template (§ 3.134 no. 3) ──
  { file: "apps/desktop/src/AppShell.tsx", writer: "createNewTemplate", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  { file: "apps/desktop/src/components/BaseViewer.tsx", writer: "createNewTemplate", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  { file: "apps/desktop/src/AppShell.tsx", writer: "saveNoteAsTemplate", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  { file: "apps/desktop/src/services/templateActions.ts", writer: "createTemplateIn", calls: 1, how: "thrown on to createNewTemplate's callers, listed above", claims: [thrownOn("returned")] },
  { file: "apps/desktop/src/services/templateActions.ts", writer: "saveNoteAsTemplateIn", calls: 1, how: "thrown on to saveNoteAsTemplate's caller, listed above", claims: [thrownOn("returned")] },
  { file: "apps/mobile/src/services/templateAssignment.ts", writer: "createTemplateIn", calls: 1, how: "thrown on to createTemplateForBase's caller, listed below", claims: [thrownOn("bound")] },
  { file: "apps/mobile/src/screens/base/BaseScreen.tsx", writer: "createTemplateForBase", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  { file: "apps/mobile/src/services/templatePrompt.ts", writer: "createTemplateIn", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  { file: "apps/mobile/src/screens/NoteScreen.tsx", writer: "saveNoteAsTemplateIn", calls: 1, how: "the sentence of a new template, with its reason", claims: [said("newTemplate")] },
  // ── A new entry of a database (§ 3.134 no. 3; the desktop's is checked below) ──
  { file: "apps/mobile/src/screens/base/BaseScreen.tsx", writer: "createBaseItem", calls: 2, how: "the sentence of a new entry, with its reason", claims: [said("newEntry")] },
  // ── A task moved into its database (§ 3.87 no. 5) ──
  ...(["apps/desktop/src/components/tasks/TasksView.tsx", "apps/mobile/src/components/useTaskRowActions.tsx"] as const).map((file): Site => ({
    file, writer: "promoteTask", calls: 1,
    how: "a kept checkbox is said; a failure gets the sentence of a move, with its reason",
    claims: [
      ["a checkbox that stayed beside the new note is said (writeFailed.promotedCheckboxKept)", (c) => c.home.translates("writeFailed.promotedCheckboxKept")],
      ["a checkbox that could not be ticked is said with its reason (writeFailed.checkbox)", (c) => sentence("checkbox")(c.home)],
      said("promote"),
    ],
  })),
  // ── An overview adopted (§ 3.135 no. 3) ──
  { file: "apps/desktop/src/components/IndexMdModal.tsx", writer: "adoptFileAsIndex", calls: 1, how: "a result line with the sentence of an adoption and its reason", claims: [said("adopt")] },
  {
    file: "apps/mobile/src/screens/OverviewsScreen.tsx", writer: "adoptFileAsIndex", calls: 1, how: "the sentence of an adoption and its reason, through the run's failure text",
    claims: [[
      "the adoption runs as work whose failure text is writeFailed.adopt with the reason the run hands it",
      (c) => {
        // The work is the first argument of a run; the second words its failure from the reason it is handed.
        for (let n: ts.Node | undefined = c.call.node.parent; n; n = n.parent) {
          if (!ts.isCallExpression(n) || !n.arguments[0] || n.arguments[0].pos > c.call.node.pos || n.arguments[0].end < c.call.node.end) continue;
          const words = n.arguments[1] && bare(n.arguments[1]);
          if (!words || !(ts.isArrowFunction(words) || ts.isFunctionExpression(words)) || !words.parameters[0] || !ts.isIdentifier(words.parameters[0].name)) return false;
          const param = words.parameters[0].name.text;
          return factsAt(c.call, words).translations("writeFailed.adopt").some((tc) => !!tc.args[1] && factsAt(tc, tc.args[1]).propertiesOf("reason").some((p) => factsAt(p, p.value).uses(param)));
        }
        return false;
      },
    ]],
  },
];

/* ------------------------------------------------------------ the calls -- */

let shippedList: { rel: string; text: string }[] | null = null;
const shipped = () => (shippedList ??= shippedSources(SHELLS).map(({ rel, text }) => ({ rel, text })));

/** Every call of a watched creator in the shipped code of both shells, by file (any spelling: alias, member, `.call`). */
function callsOf(writer: string): Map<string, CallFact[]> {
  const found = new Map<string, CallFact[]>();
  for (const { rel, text } of shipped()) {
    if (!text.includes(writer)) continue;
    const calls = code(rel).callsOf(writer);
    if (calls.length > 0) found.set(rel, calls);
  }
  return found;
}

describe("a write the user started is never answered by the console alone", () => {
  it("knows every call of a watched creator in both shells", () => {
    const seen: string[] = [];
    for (const writer of WATCHED) for (const [file, calls] of callsOf(writer)) seen.push(`${file} — ${writer} ×${calls.length}`);
    expect(
      seen.sort(),
      "A watched creator is called somewhere this guard does not know (or no longer where it says). Enter the call in SITES " +
        "with the sentence its failure gets — a writeFailed.* sentence with its reason through errorText.",
    ).toEqual(SITES.map((site) => `${site.file} — ${site.writer} ×${site.calls}`).sort());
  });

  it.each(SITES)("$file — $writer: $how", (site) => {
    const calls = callsOf(site.writer).get(site.file) ?? [];
    expect(calls.length, `the call is gone — see the first test (${site.file})`).toBe(site.calls);
    for (const call of calls) {
      const context: SiteContext = { call, handler: failureOf(call), home: homeOf(call) };
      for (const [rule, test] of site.claims) expect(test(context), `${site.writer}(…): ${rule} — ${call.where}`).toBe(true);
    }
  });

  it("the shared creators throw their reason instead of answering null", () => {
    const actions = code("packages/ui/src/lib/templateActions.ts");
    const nullable: string[] = [];
    for (const r of actions.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName) && n.typeName.text === "Promise" && n.typeArguments?.some((a) => ts.isUnionTypeNode(a) && a.types.some((u) => ts.isLiteralTypeNode(u) && u.literal.kind === ts.SyntaxKind.NullKeyword)))
          nullable.push(`${r.rel}:${r.file.getLineAndCharacterOfPosition(n.getStart(r.file)).line + 1}`);
        ts.forEachChild(n, visit);
      };
      visit(r.node);
    }
    expect(nullable, "a shared creator answers a failure by throwing its reason, never as Promise<… | null>").toEqual([]);
    const ensure = fn(actions, "ensureFolder");
    let rethrows = false;
    for (const r of ensure.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isCatchClause(n) && n.variableDeclaration && ts.isIdentifier(n.variableDeclaration.name)) {
          const name = n.variableDeclaration.name.text;
          const inner = (x: ts.Node): void => {
            if (ts.isThrowStatement(x) && ts.isIdentifier(bare(x.expression)) && (bare(x.expression) as ts.Identifier).text === name) rethrows = true;
            ts.forEachChild(x, inner);
          };
          inner(n.block);
        }
        ts.forEachChild(n, visit);
      };
      visit(r.node);
    }
    expect(rethrows, `a folder that could not be made throws its reason on — ${ensure.where}`).toBe(true);
  });

  it("the handlers of this package say what failed, with its reason, in both shells", () => {
    const handles = (file: string, name: string, key: string) => {
      const place = fn(code(file), name);
      expect(handlersIn(place).some(sentence(key)), `a failure in ${name} is said as writeFailed.${key} with its reason — ${place.where}`).toBe(true);
      return place;
    };
    // A checkbox ticked in the task list, on a pinboard card, in the calendar (§ 3.134 no. 2).
    handles("apps/desktop/src/components/tasks/TasksView.tsx", "mutateCheckbox", "checkbox");
    handles("apps/mobile/src/screens/TasksScreen.tsx", "mutateCheckbox", "checkbox");
    handles("apps/desktop/src/components/base/BasePinboardView.tsx", "handleToggleTask", "checkbox");
    handles("apps/mobile/src/screens/base/PinboardView.tsx", "handleToggleTask", "checkbox");
    handles("apps/desktop/src/components/pimcal/CalendarView.tsx", "toggleTaskFromCalendar", "checkbox");
    handles("apps/mobile/src/screens/PimCalendarScreen.tsx", "toggleTask", "checkbox");
    // The desktop's new entry and new template of a database (§ 3.134 no. 3).
    handles("apps/desktop/src/components/BaseViewer.tsx", "doCreateItem", "newEntry");
    // A database that could not be saved names its reason (§ 3.87 no. 1) …
    const save = handles("apps/desktop/src/components/BaseViewer.tsx", "saveConfig", "databaseSave");
    handles("apps/mobile/src/screens/base/BaseScreen.tsx", "persistConfig", "databaseSave");
    // … and the desktop puts back what the caller set ahead of the save (§ 3.71 no. 5), when no later save came since.
    const back = handlersIn(save).flatMap((h) => h.callsOf("showViewLayout")).filter((c) => save.conditionsOf(c).some((x) => x.holds && x.test.uses("current")));
    expect(back.length, `a failed save shows the view it showed before, unless a later save came — ${save.where}`).toBeGreaterThan(0);
    // An overview written again from its note or its folder.
    handles("apps/desktop/src/components/Editor.tsx", "refreshManagedIndex", "overview");
    handles("apps/mobile/src/screens/NoteScreen.tsx", "refreshManagedIndex", "overview");
    handles("apps/mobile/src/services/indexOverviews.ts", "generateOverviewForFolder", "overview");
    // A remark refused by an open conflict is named as one (§ 3.87 no. 2).
    const view = code("packages/ui/src/lib/commentActionView.ts");
    const named: string[] = [];
    for (const r of view.roots) {
      const visit = (n: ts.Node) => {
        if (ts.isReturnStatement(n) && n.expression && ts.isStringLiteralLike(bare(n.expression)) && (bare(n.expression) as ts.StringLiteral).text === "writeFailed.openConflict" && view.conditionsOf({ rel: r.rel, file: r.file, node: n }).some((c) => c.holds && c.test.calls("refusedByOpenConflict"))) named.push("x");
        ts.forEachChild(n, visit);
      };
      visit(r.node);
    }
    expect(named.length, `an open conflict is named as writeFailed.openConflict — ${view.where}`).toBeGreaterThan(0);
  });

  it("the desktop does not offer an adoption the vault refuses (§ 3.135 no. 3)", () => {
    const modal = code("apps/desktop/src/components/IndexMdModal.tsx");
    const offers = modal.callsOf(/(^|\.)candidates\.map$/);
    expect(offers.length, `the dialog lists the candidates of a folder — ${modal.where}`).toBeGreaterThan(0);
    for (const offer of offers) expect(modal.conditionsOf(offer).some((c) => !c.holds && c.test.uses("hasIndex")), `candidates are offered only where the folder has no overview — ${offer.where}`).toBe(true);
  });

  it("the sentences exist in every language, each with its reason", () => {
    const LANGS = ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"];
    for (const lang of LANGS) {
      const bundle = JSON.parse(readFileSync(join(REPO, "packages", "ui", "src", "locales", `${lang}.json`), "utf8")) as { writeFailed?: Record<string, string> };
      const sentences = bundle.writeFailed ?? {};
      for (const key of ["checkbox", "newEntry", "newTemplate", "newDatabase", "databaseSave", "overview", "adopt", "promote"]) {
        expect(sentences[key], `${lang} lacks writeFailed.${key}`).toContain("{{reason}}");
      }
      for (const key of ["permission", "exists", "notFound"]) expect(sentences[key], `${lang} lacks writeFailed.${key}`).toContain("{{name}}");
      expect(sentences.openConflict, `${lang} lacks writeFailed.openConflict`).toBeTruthy();
      expect(sentences.promotedCheckboxKept, `${lang} lacks writeFailed.promotedCheckboxKept`).toContain("{{name}}");
      expect(sentences.rewriteSkipped, `${lang} lacks writeFailed.rewriteSkipped`).toContain("{{count}}");
    }
  });
});
