import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { code, Facts, styles } from "../../desktop/src/test-sourceFacts";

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
 * apps/desktop/src/test-sourceFacts.ts.
 */
const M = (rel: string, alone = false): Facts => code(`apps/mobile/src/${rel}`, { alone });
/** The facts of one node of a file the facts were read from. */
function sub(f: Facts, node: ts.Node): Facts {
  const root = f.roots.find((r) => r.file === node.getSourceFile()) ?? f.roots[0];
  return new Facts([{ rel: root.rel, file: root.file, node }]);
}
/** The useState pairs of a file whose initial value answers the test (by its code). */
function statesInitialised(f: Facts, test: (init: string) => boolean): Array<{ value: string; setter: string }> {
  return f.declarations().flatMap((d) => {
    const decl = d.at.node as ts.VariableDeclaration;
    if (!ts.isArrayBindingPattern(decl.name) || !d.init.calls("useState") || !test(d.init.text)) return [];
    const [v, s] = decl.name.elements;
    return v && s && ts.isBindingElement(v) && ts.isBindingElement(s) && ts.isIdentifier(v.name) && ts.isIdentifier(s.name) ? [{ value: v.name.text, setter: s.name.text }] : [];
  });
}
const LANGS = ["en", "de", "fr", "es", "it", "nl", "pl", "pt-BR", "ja", "zh-CN"] as const;

describe("no unnamed button does something destructive", () => {
  it("the cleanup rows use IconButton, which requires the label", () => {
    // Both were `<Button>` with nothing but an icon inside: a screen reader
    // announces an unnamed button, and one of them deletes a note.
    const screen = M("screens/CleanupScreen.tsx");
    // The label is the translation of that key, however the translate function is called locally.
    const labelled = (key: string) => screen.elementsOf("IconButton").some((e) => { const label = e.attr("label")?.initializer; return !!label && sub(screen, label).translates(key); });
    expect(labelled("common.delete")).toBe(true);
    expect(labelled("graph.createTarget")).toBe(true);
    // No Button whose only content is an icon: it would be announced as nothing.
    const iconOnly = screen.elementsOf("Button").filter((b) => {
      if (!ts.isJsxElement(b.node)) return false;
      const kids = b.node.children.filter((c) => !(ts.isJsxText(c) && c.containsOnlyTriviaWhiteSpaces));
      return kids.length > 0 && kids.every((c) => (ts.isJsxSelfClosingElement(c) || ts.isJsxElement(c)) && /^(Trash2|Plus)$/.test((ts.isJsxElement(c) ? c.openingElement : c).tagName.getText()));
    });
    expect(iconOnly.map((b) => `${b.rel}:${b.line}`), "no icon-only Button may remain in this file").toEqual([]);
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
    const run = (negated: boolean) =>
      sheet.callsOf("filter").filter((c) => !!c.args[0] && new RegExp(`=> ${negated ? "!" : ""}\\w+\\.danger$`).test(sub(sheet, c.args[0]).text));
    const plain = run(true);
    const danger = run(false);
    expect(plain.length).toBeGreaterThan(0);
    expect(danger.length).toBeGreaterThan(0);
    expect(Math.min(...plain.map((c) => c.node.pos))).toBeLessThan(Math.min(...danger.map((c) => c.node.pos)));
    expect(sheet.elementsWith({ "data-sheet-sep": true }).length).toBeGreaterThan(0);
  });

  it("the table sheet no longer interleaves its three deletions", () => {
    // "Delete row" used to sit between "row below" and "column left".
    const rows = M("components/TableMenuSheet.tsx");
    // The entries in the order they are listed.
    const actions = rows
      .propertiesOf("action")
      .filter((p) => ts.isStringLiteral(p.value) || (ts.isAsExpression(p.value) && ts.isStringLiteral(p.value.expression)))
      .sort((a, b) => a.node.pos - b.node.pos)
      .map((p) => (ts.isAsExpression(p.value) ? (p.value.expression as ts.StringLiteral).text : (p.value as ts.StringLiteral).text));
    const firstDanger = actions.findIndex((a) => a.endsWith("-delete"));
    expect(firstDanger, "the table sheet must still offer its deletions").toBeGreaterThan(-1);
    expect(
      actions.slice(firstDanger).every((a) => a.endsWith("-delete")),
      `deletions must be one group at the end, got ${actions.join(", ")}`,
    ).toBe(true);
    expect(rows.elementsWith({ "data-sheet-sep": true }).length).toBeGreaterThan(0);
  });

  it("a selection list can mark a destructive option at all", () => {
    // `mSelect` had no notion of danger, so the pinboard's "Delete" read
    // exactly like its "Colour".
    // The option type has an optional `danger` flag…
    const dialogs = M("services/mobileDialogs.ts", true);
    const flag = dialogs.roots.some((r) => {
      let hit = false;
      const visit = (n: ts.Node) => {
        if (ts.isPropertySignature(n) && n.name.getText(r.file) === "danger" && !!n.questionToken && n.type?.kind === ts.SyntaxKind.BooleanKeyword) hit = true;
        ts.forEachChild(n, visit);
      };
      visit(r.node);
      return hit;
    });
    expect(flag).toBe(true);
    // …the dialog host paints a flagged option in the danger tone…
    const host = M("components/MobileDialogHost.tsx");
    expect(host.conditionals().some((c) => /\.danger$/.test(c.test.text) && c.then.saysExactly("m-danger"))).toBe(true);
    // …and the pinboard flags its "Delete".
    const pinboard = M("screens/base/PinboardView.tsx");
    const flagged = pinboard.propertiesOf("value").filter((p) => ts.isStringLiteral(p.value) && p.value.text === "delete" && ts.isObjectLiteralExpression(p.node.parent) && p.node.parent.properties.some((q) => q.name?.getText(p.file) === "danger" && ts.isPropertyAssignment(q) && q.initializer.kind === ts.SyntaxKind.TrueKeyword));
    expect(flagged.length).toBeGreaterThan(0);
  });

  it("the separator is defined once, from tokens", () => {
    expect(styles("apps/mobile/src/mobile.css").decl("[data-sheet-sep]", "border-top")).toBe("1px solid var(--border-color)");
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
    expect(flagged.length, "the flagged rows are a state of the screen").toBeGreaterThan(0);
    // Leaving the filter: a step that counts the question on (a ref's counter)
    // and drops its rows — whatever it is called.
    const counters = new Set<string>();
    const leaving = mail.declarations().filter((d) => {
      let bumped: string | undefined;
      const visit = (n: ts.Node) => {
        if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && n.operator === ts.SyntaxKind.PlusPlusToken && /\.current$/.test(n.operand.getText())) bumped = n.operand.getText();
        ts.forEachChild(n, visit);
      };
      visit(d.init.roots[0].node);
      const drops = flagged.some((s) => d.init.calls(s, "null"));
      if (bumped && drops && ts.isArrowFunction(d.init.roots[0].node)) counters.add(bumped);
      return !!bumped && drops && ts.isArrowFunction(d.init.roots[0].node);
    });
    expect(leaving.length, "leaving the filter drops its rows and turns its answer away").toBeGreaterThan(0);
    // Only the newest question may answer: the answer is written under a test
    // against that same counter.
    const guarded = mail.conditionals().some((c) => [...counters].some((k) => new RegExp(`=== ${k.replace(/\./g, "\\.")}$|^${k.replace(/\./g, "\\.")} ===`).test(c.test.text)) && flagged.some((s) => c.then.callsOf(s).some((call) => !!call.args[0] && sub(mail, call.args[0]).calls("addressRows"))));
    expect(guarded, "only the newest question may answer").toBe(true);
    // Every switch of folder, account and mode drops it: the states that hold
    // them are the remembered mail place and the remembered "all inboxes".
    const leave = leaving.map((d) => d.name);
    for (const [what, isState] of [
      ["folder", (init: string) => /rememberedMailPlace\(\)\.mailbox/.test(init)],
      ["account", (init: string) => /rememberedMailPlace\(\)\.accountId/.test(init)],
      ["all inboxes", (init: string) => /rememberedUnified\(\)/.test(init)],
    ] as const) {
      const [state] = statesInitialised(mail, isState);
      expect(state, `the ${what} is no longer a remembered state`).toBeTruthy();
      // A step that switches it (to a value, not back to nothing) also leaves the filter.
      const switches = mail.functionsWhere((f) => f.callsOf(state.setter).some((c) => !!c.args[0] && c.args[0].kind !== ts.SyntaxKind.NullKeyword && c.args[0].kind !== ts.SyntaxKind.FalseKeyword));
      const innermost = switches.filter((f) => !switches.some((g) => g !== f && f.roots[0].node.pos <= g.roots[0].node.pos && g.roots[0].node.end <= f.roots[0].node.end));
      expect(innermost.length, `switching ${what} must drop the filter`).toBeGreaterThan(0);
      expect(innermost.some((f) => leave.some((l) => f.calls(l))), `switching ${what} must drop the filter`).toBe(true);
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
      const init = d.init.roots[0].node;
      return ts.isConditionalExpression(init) && sub(svc, init.whenTrue).calls("countNotesPerSubfolder") && init.whenFalse.kind === ts.SyntaxKind.NullKeyword && sub(svc, init.condition).uses("queryService");
    });
    expect(deep.length).toBeGreaterThan(0);
    // The row's count: the index's number when it answered, else the shallow count.
    const counted = svc.conditionals().some(
      (c) => deep.some((d) => c.test.text === d.name) && /\.get\(.+\) \?\? 0\)?$/.test(c.then.text) && !!c.else && ts.isAwaitExpression(c.else.roots[0].node),
    );
    expect(counted).toBe(true);
  });
});

function dict(lang: string): { graph?: Record<string, string> } {
  return JSON.parse(readFileSync(join(LOCALES, `${lang}.json`), "utf8")) as never;
}

describe("a failed version snapshot is not just a console line (finding 2026-08-19)", () => {
  it("reports it on screen, throttled", () => {
    const svc = M("services/vaultService.ts");
    // The file is saved either way — but the safety net silently is not there,
    // and on a phone a console line is nobody. Whatever the reporter is called:
    const reporters = svc.propertiesOf("onBackupError").map((p) => p.value).filter(ts.isIdentifier).map((id) => id.text);
    expect(reporters.length, "the backup failure is handed to a reporter").toBeGreaterThan(0);
    const fn = (name: string) => {
      for (const r of svc.roots) {
        let found: ts.Node | undefined;
        const visit = (n: ts.Node) => {
          if (ts.isFunctionDeclaration(n) && n.name?.text === name) found = n;
          ts.forEachChild(n, visit);
        };
        visit(r.node);
        if (found) return sub(svc, found);
      }
      const d = svc.declarations().find((x) => x.name === name);
      return d?.init;
    };
    for (const name of new Set(reporters)) {
      const body = fn(name);
      expect(body, `${name} is a function of the service`).toBeTruthy();
      expect(body!.callsOf("toast.warning").some((c) => !!c.args[0] && sub(svc, c.args[0]).translates("backup.snapshotFailed"))).toBe(true);
      // Throttled, or a full disk turns every keystroke into a toast: it returns
      // early while less than an interval (a module constant) has passed.
      const throttled = body!.conditionals().some((c) => /<|>/.test(c.test.text) && ts.isReturnStatement(c.then.roots[0].node));
      expect(throttled, `${name} must be throttled`).toBe(true);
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
