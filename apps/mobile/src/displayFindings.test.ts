import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, Facts, literalOf, styles, valueOf } from "@plainva/ui/testing/sourceFacts";

/**
 * Three display and operation findings (S21).
 *
 * What they have in common is that each one looked finished: a button that is
 * visibly a delete but is announced as nothing, a `danger` field that colours
 * without separating, a filter whose result stays on screen after the question
 * it answered stopped applying, a count that is honestly computed and wrong.
 */

const SRC = fileURLToPath(new URL(".", import.meta.url));
const LOCALES = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
/**
 * A file of the phone and its own parts, as a syntax tree (stability plan R18:
 * the rules below name contracts — components, props, translation keys,
 * shared functions — never the locals of the file under test). See
 * packages/ui/src/testing/test-sourceFacts.ts.
 */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The facts of one node of a file the facts were read from. */
function sub(f: Facts, node: ts.Node): Facts {
  const root = f.roots.find((r) => r.file === node.getSourceFile()) ?? f.roots[0];
  return new Facts([{ rel: root.rel, file: root.file, node }]);
}
/** The useState pairs of a file whose initial value answers the test (the initializer's facts). */
function statesInitialised(f: Facts, test: (init: Facts) => boolean): Array<{ value: string; setter: string; where: string }> {
  return f.declarations().flatMap((d) => {
    const decl = d.at.node as ts.VariableDeclaration;
    if (!ts.isVariableDeclaration(decl) || !ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState") || !test(d.init)) return [];
    const [v, s] = decl.name.elements;
    return v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) ? [{ value: v.name.text, setter: s.name.text, where: d.at.where }] : [];
  });
}
/** Whether a node reads a member by that name: `x.name` or `x["name"]`. */
const readsMember = (n: ts.Node | undefined, name: string): boolean =>
  !!n && ((ts.isPropertyAccessExpression(n) && n.name.text === name) || (ts.isElementAccessExpression(n) && literalOf(n.argumentExpression) === name));
/** Whether a result of `callee()` is read for that member (`callee().field`, `callee()["field"]`). */
const readsFieldOf = (f: Facts, callee: string, field: string) => f.callsOf(callee).some((c) => readsMember(c.node.parent, field) && (c.node.parent as ts.PropertyAccessExpression).expression === c.node);
/** The key of an object member, by value (`a`, `"a"`, `["a"]`). */
const keyOf = (p: ts.ObjectLiteralElementLike): string | undefined => {
  const n = p.name;
  if (!n) return undefined;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isComputedPropertyName(n)) { const v = literalOf(n.expression); return typeof v === "string" ? v : undefined; }
  return undefined;
};
/** Whether a statement leaves: `return`, or a block that ends in one. */
const exits = (n: ts.Node): boolean => ts.isReturnStatement(n) || (ts.isBlock(n) && n.statements.length > 0 && exits(n.statements[n.statements.length - 1]));
/**
 * What a filter callback keeps by the `danger` flag: "plain" for `(x) => !x.danger`
 * (also `({ danger }) => !danger`), "danger" for `(x) => x.danger`, else undefined.
 */
function dangerRun(arg: ts.Node | undefined): "plain" | "danger" | undefined {
  if (!arg || !(ts.isArrowFunction(arg) || ts.isFunctionExpression(arg))) return undefined;
  let body: ts.Node = arg.body;
  if (ts.isBlock(body)) {
    const last = body.statements[body.statements.length - 1];
    if (body.statements.length !== 1 || !last || !ts.isReturnStatement(last) || !last.expression) return undefined;
    body = last.expression;
  }
  while (ts.isParenthesizedExpression(body)) body = body.expression;
  let negated = false;
  while (ts.isPrefixUnaryExpression(body) && body.operator === ts.SyntaxKind.ExclamationToken) {
    negated = !negated;
    body = body.operand;
    while (ts.isParenthesizedExpression(body)) body = body.expression;
  }
  const param = arg.parameters[0]?.name;
  const isFlag =
    (param && ts.isIdentifier(param) && readsMember(body, "danger") && valueOf((body as ts.PropertyAccessExpression).expression) === param.text) ||
    (param && ts.isObjectBindingPattern(param) && ts.isIdentifier(body) && param.elements.some((e) => ts.isIdentifier(e.name) && e.name.text === (body as ts.Identifier).text && ((e.propertyName && (ts.isIdentifier(e.propertyName) ? e.propertyName.text : literalOf(e.propertyName)) === "danger") || (!e.propertyName && e.name.text === "danger"))));
  if (!isFlag) return undefined;
  return negated ? "plain" : "danger";
}
const LANGS = ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"] as const;

describe("no unnamed button does something destructive", () => {
  it("the cleanup rows use IconButton, which requires the label", () => {
    // Both were `<Button>` with nothing but an icon inside: a screen reader
    // announces an unnamed button, and one of them deletes a note.
    const screen = M("screens/CleanupScreen.tsx");
    // The label is the translation of that key, however the translate function is called locally.
    const labelled = (key: string) => screen.elementsOf("IconButton").some((e) => { const label = e.attr("label")?.initializer; return !!label && sub(screen, label).translates(key); });
    expect(labelled("common.delete"), `the delete row is an IconButton labelled common.delete — ${screen.where}`).toBe(true);
    expect(labelled("graph.createTarget"), `the create row is an IconButton labelled graph.createTarget — ${screen.where}`).toBe(true);
    // No Button whose only content is an icon: it would be announced as nothing.
    const iconOnly = screen.elementsOf("Button").filter((b) => {
      if (!ts.isJsxElement(b.node)) return false;
      const kids = b.node.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
      return kids.length > 0 && kids.every((c) => {
        if (!ts.isJsxSelfClosingElement(c) && !ts.isJsxElement(c)) return false;
        const tag = (ts.isJsxElement(c) ? c.openingElement : c).tagName;
        return ts.isIdentifier(tag) && (tag.text === "Trash2" || tag.text === "Plus");
      });
    });
    expect(iconOnly.map((b) => `${b.where}: Button with only an icon`), "no icon-only Button may remain in the cleanup screen: it is announced as nothing").toEqual([]);
  });

  it("names the second action in every language", () => {
    for (const lang of LANGS) {
      expect(dict(lang).graph?.createTarget, `${lang} lacks graph.createTarget`).toBeTruthy();
    }
  });
});

describe("destructive entries in a sheet are separated, not only coloured", () => {
  it("the shared row sheet puts them last and behind a hairline", () => {
    // Colour tells you what a row is once you have read it; the gap is what
    // stops the thumb on the way there. Structural, so a caller cannot place a
    // destructive entry in the middle by accident.
    const sheet = M("components/RowActionSheet.tsx");
    // The entries are drawn as two runs: the plain ones, then the dangerous ones.
    const filters = sheet.callsOf("filter");
    const plain = filters.filter((c) => dangerRun(c.args[0]) === "plain");
    const danger = filters.filter((c) => dangerRun(c.args[0]) === "danger");
    expect(plain.length, `the sheet draws the plain entries as a run of their own (filter on !danger) — ${sheet.where}`).toBeGreaterThan(0);
    expect(danger.length, `the sheet draws the destructive entries as a run of their own (filter on danger) — ${sheet.where}`).toBeGreaterThan(0);
    expect(Math.min(...plain.map((c) => c.node.pos)) < Math.min(...danger.map((c) => c.node.pos)), `the destructive run comes last — ${danger[0].where}`).toBe(true);
    expect(sheet.elementsWith({ "data-sheet-sep": true }).length, `the destructive run stands behind a hairline (data-sheet-sep) — ${sheet.where}`).toBeGreaterThan(0);
  });

  it("the table sheet no longer interleaves its three deletions", () => {
    // "Delete row" used to sit between "row below" and "column left".
    const rows = M("components/TableMenuSheet.tsx");
    // Each list of entries (the outermost array literal around entries with an `action`), in source order.
    const lists = new Map<ts.Node, string[]>();
    for (const p of rows.propertiesOf("action").sort((a, b) => a.node.pos - b.node.pos)) {
      const value = literalOf(p.value, p.file);
      if (typeof value !== "string") continue;
      let list: ts.Node | undefined;
      for (let n: ts.Node | undefined = p.node.parent; n; n = n.parent) if (ts.isArrayLiteralExpression(n)) list = n;
      if (!list) continue;
      lists.set(list, [...(lists.get(list) ?? []), value]);
    }
    expect(lists.size, `the table sheet lists its entries — ${rows.where}`).toBeGreaterThan(0);
    const deleting = [...lists.values()].filter((actions) => actions.some((a) => a.endsWith("-delete")));
    expect(deleting.length, `the table sheet must still offer its deletions — ${rows.where}`).toBeGreaterThan(0);
    for (const actions of deleting) {
      const firstDanger = actions.findIndex((a) => a.endsWith("-delete"));
      expect(actions.slice(firstDanger).every((a) => a.endsWith("-delete")), `deletions must be one group at the end, got ${actions.join(", ")} — ${rows.where}`).toBe(true);
    }
    expect(rows.elementsWith({ "data-sheet-sep": true }).length, `the deletions stand behind a hairline (data-sheet-sep) — ${rows.where}`).toBeGreaterThan(0);
  });

  it("a selection list can mark a destructive option at all", () => {
    // `mSelect` had no notion of danger, so the pinboard's "Delete" read
    // exactly like its "Colour".
    // The option type has an optional `danger` flag…
    const dialogs = M("services/mobileDialogs.ts", true);
    const flag = dialogs.roots.some((r) => {
      let hit = false;
      const visit = (n: ts.Node) => {
        if (ts.isPropertySignature(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && n.name.text === "danger" && !!n.questionToken && n.type?.kind === ts.SyntaxKind.BooleanKeyword) hit = true;
        ts.forEachChild(n, visit);
      };
      visit(r.node);
      return hit;
    });
    expect(flag, `an option of a selection list can be marked danger?: boolean — ${dialogs.where}`).toBe(true);
    // …the dialog host paints a flagged option in the danger tone…
    const host = M("components/MobileDialogHost.tsx");
    expect(host.conditionals().some((c) => readsMember(c.test.roots[0].node, "danger") && c.then.saysExactly("m-danger")), `the dialog host paints a flagged option with m-danger — ${host.where}`).toBe(true);
    // …and the pinboard flags its "Delete".
    const pinboard = M("screens/base/PinboardView.tsx");
    const flagged = pinboard.propertiesOf("value").filter((p) => literalOf(p.value, p.file) === "delete" && ts.isObjectLiteralExpression(p.node.parent) && p.node.parent.properties.some((q) => keyOf(q) === "danger" && ts.isPropertyAssignment(q) && literalOf(q.initializer, p.file) === true));
    expect(flagged.length, `the pinboard's "delete" option is marked danger: true — ${pinboard.where}`).toBeGreaterThan(0);
  });

  it("the separator is defined once, from tokens", () => {
    expect(styles("apps/mobile/src/mobile.css").decl("[data-sheet-sep]", "border-top"), `the sheet separator draws a hairline from the border token — ${styles("apps/mobile/src/mobile.css").where("[data-sheet-sep]", "border-top")}`).toBe("1px solid var(--border-color)");
  });
});

describe("the flagged filter does not outlive its question", () => {
  it("falls away on every switch of folder, account and mode — with its answer still on the way", () => {
    // The filter is a SERVER answer about one mailbox. Left standing across a
    // switch it showed the previous folder's starred mail under the new
    // folder's name — and "all inboxes", by the code's own reasoning, has no
    // mailbox for it to be true of. Dropping the rows was not enough: an
    // answer still on its way came in after the switch and did the same.
    const mail = M("screens/MailListScreen.tsx");
    // The flagged rows: the state the server's answer (`addressRows(…)`) is written into.
    const setters = mail.bindings("useState", 1);
    const flagged = setters.filter((s) => mail.callsOf(s).some((c) => !!c.args[0] && sub(mail, c.args[0]).calls("addressRows")));
    expect(flagged.length, `the flagged rows are a state of the screen fed by addressRows — ${mail.where}`).toBeGreaterThan(0);
    // Leaving the filter: a local arrow that counts the question on (a ref's
    // `.current`) and drops its rows — whatever it is called.
    const counters = new Set<string>();
    const leaving = mail.declarations().filter((d) => {
      const node = d.init.roots[0].node;
      if (!ts.isArrowFunction(node)) return false;
      let bumped: string | undefined;
      const visit = (n: ts.Node) => {
        if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && n.operator === ts.SyntaxKind.PlusPlusToken && readsMember(n.operand, "current")) bumped = String(valueOf(n.operand));
        ts.forEachChild(n, visit);
      };
      visit(node);
      const drops = flagged.some((s) => d.init.callsOf(s).some((c) => c.args[0]?.kind === ts.SyntaxKind.NullKeyword));
      if (bumped && drops) counters.add(bumped);
      return !!bumped && drops;
    });
    expect(leaving.length, `leaving the filter is a step that counts the question on and drops its rows — ${mail.where}`).toBeGreaterThan(0);
    // Only the newest question may answer: the answer is written under a test
    // against that same counter.
    // The flagged rows proper: the state the leaving step drops (other lists are fed by addressRows too).
    const dropped = flagged.filter((s) => leaving.some((d) => d.init.callsOf(s).some((c) => c.args[0]?.kind === ts.SyntaxKind.NullKeyword)));
    const answers = dropped.flatMap((s) => mail.callsOf(s).filter((c) => !!c.args[0] && sub(mail, c.args[0]).calls("addressRows")));
    expect(answers.length, `the server's answer is written into the flagged rows (addressRows) — ${mail.where}`).toBeGreaterThan(0);
    const againstCounter = (t: Facts) => {
      const n = t.roots[0].node;
      return ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(n.operatorToken.kind) && [n.left, n.right].some((side) => counters.has(String(valueOf(side))));
    };
    const unguarded = answers.filter((a) => !mail.conditionsOf(a).some((c) => c.holds && againstCounter(c.test)));
    expect(unguarded.map((a) => `${a.where}: ${a.text.slice(0, 80)}`), "only the newest question may answer: the flagged rows are written only under a test against the question's counter").toEqual([]);
    // Every switch of folder, account and mode drops it: the states that hold
    // them are the remembered mail place and the remembered "all inboxes".
    const leave = leaving.map((d) => d.name);
    for (const [what, isState] of [
      ["folder", (init: Facts) => readsFieldOf(init, "rememberedMailPlace", "mailbox")],
      ["account", (init: Facts) => readsFieldOf(init, "rememberedMailPlace", "accountId")],
      ["all inboxes", (init: Facts) => init.calls("rememberedUnified")],
    ] as const) {
      const [state] = statesInitialised(mail, isState);
      expect(state, `the ${what} is a remembered state of the screen — ${mail.where}`).toBeTruthy();
      // A step that switches it (to a value, not back to nothing) also leaves the filter.
      const switches = mail.functionsWhere((f) => f.callsOf(state.setter).some((c) => !!c.args[0] && c.args[0].kind !== ts.SyntaxKind.NullKeyword && c.args[0].kind !== ts.SyntaxKind.FalseKeyword));
      const innermost = switches.filter((f) => !switches.some((g) => g !== f && f.roots[0].node.pos <= g.roots[0].node.pos && g.roots[0].node.end <= f.roots[0].node.end));
      expect(innermost.length, `a step switches the ${what} (${state.setter}) — ${state.where}`).toBeGreaterThan(0);
      // As the old pin: a switch to a value leaves the filter (a restore at start-up, say, has no filter to leave).
      expect(innermost.some((f) => leave.some((l) => f.calls(l))), `switching the ${what} (${state.setter}) must leave the flagged filter (${leave.join(", ")}) — ${innermost.map((f) => f.where).join(", ")}`).toBe(true);
    }
  });
});

describe("a folder row counts what the chevron leads to", () => {
  it("asks the index instead of listing one level", () => {
    const svc = M("services/vaultService.ts");
    // The index's answer for every subfolder at once — asked only where there
    // is an index; before the first scan there is none, and a shallow count
    // still beats showing nothing.
    const deep = svc.declarations().filter((d) => {
      let init = d.init.roots[0].node;
      while (ts.isParenthesizedExpression(init)) init = init.expression;
      return ts.isConditionalExpression(init) && sub(svc, init.whenTrue).calls("countNotesPerSubfolder") && init.whenFalse.kind === ts.SyntaxKind.NullKeyword && sub(svc, init.condition).uses("queryService");
    });
    expect(deep.length, `the deep count is asked of the index only where there is one (queryService ? countNotesPerSubfolder : null) — ${svc.where}`).toBeGreaterThan(0);
    // The row's count: the index's number when it answered, else the shallow count.
    const names = deep.map((d) => d.name);
    const counted = svc.conditionals().some((c) => {
      const test = c.test.roots[0].node;
      if (!ts.isIdentifier(test) || !names.includes(test.text) || !c.else || c.then.roots.length === 0) return false;
      let then = c.then.roots[0].node;
      while (ts.isParenthesizedExpression(then)) then = then.expression;
      const fromIndex = ts.isBinaryExpression(then) && then.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken && literalOf(then.right) === 0 && sub(svc, then.left).callsOf(`${test.text}.get`).length > 0;
      return fromIndex && ts.isAwaitExpression(c.else.roots[0].node);
    });
    expect(counted, `a folder row counts the index's number (deep.get(…) ?? 0), else awaits the shallow count — ${deep[0].at.where}`).toBe(true);
  });
});

function dict(lang: string): { graph?: Record<string, string> } {
  return JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as never;
}

describe("a failed version snapshot is not just a console line (finding 2026-08-19)", () => {
  it("reports it on screen, throttled", () => {
    const svc = M("services/vaultService.ts");
    // The file is saved either way — but the safety net silently is not there,
    // and on a phone a console line is nobody. Every set of version options
    // (an object whose `policy` is built on the default retention) hands its
    // failures to a reporter.
    const versionOptions = svc.propertiesOf("policy").filter((p) => sub(svc, p.value).uses("DEFAULT_BACKUP_RETENTION") && ts.isObjectLiteralExpression(p.node.parent));
    expect(versionOptions.length, `the service builds version options — ${svc.where}`).toBeGreaterThan(0);
    const unreported = versionOptions.filter((p) => !(p.node.parent as ts.ObjectLiteralExpression).properties.some((q) => keyOf(q) === "onBackupError"));
    expect(unreported.map((p) => p.where), "every set of version options hands a failed snapshot to a reporter (onBackupError)").toEqual([]);
    const reporters = svc.propertiesOf("onBackupError").map((p) => p.value).filter(ts.isIdentifier).map((id) => id.text);
    expect(reporters.length, `the backup failure is handed to a named reporter — ${svc.where}`).toBeGreaterThan(0);
    for (const name of new Set(reporters)) {
      const decl = svc.declarations().find((x) => x.name === name);
      expect(decl, `${name} is a function of the service — ${svc.where}`).toBeTruthy();
      const body = decl!.init;
      expect(body.callsOf("toast.warning").some((c) => !!c.args[0] && sub(svc, c.args[0]).translates("backup.snapshotFailed")), `${name} shows backup.snapshotFailed as a warning — ${decl!.at.where}`).toBe(true);
      // Throttled, or a full disk turns every keystroke into a toast: it returns
      // early while less than an interval has passed.
      const compares = (t: Facts) => {
        const n = t.roots[0].node;
        return ts.isBinaryExpression(n) && [ts.SyntaxKind.LessThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.GreaterThanEqualsToken].includes(n.operatorToken.kind);
      };
      const throttled = body.conditionals().some((c) => compares(c.test) && (c.then.roots.length > 0 && exits(c.then.roots[0].node)));
      expect(throttled, `${name} returns early while less than an interval has passed — ${decl!.at.where}`).toBe(true);
    }
  });

  it("the message exists in every language", () => {
    for (const lang of LANGS) {
      const locale = JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8"));
      expect(locale.backup?.snapshotFailed, lang).toBeTruthy();
      expect(locale.backup.snapshotFailed, lang).toContain("{{path}}");
    }
  });
});
