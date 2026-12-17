import { describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { convertDueColumnToDateTime, setDbTaskPriority, writeReverseColumnChange } from "@plainva/ui";

/**
 * A database config is written only into a `.base` (home-bookmark-chips-nachzug, 3; review home-bookmark-chips-1):
 * the phone's lists once opened a picture, a PDF or a CSV on the database screen, and its view actions wrote a
 * config over the file. The view change, the reverse column of a relation, the task database's due and priority
 * columns and the pinboard sweep change a database's file through ONE helper, `updateBaseConfigText`
 * (packages/ui/src/base/baseConfigChange.ts), which refuses any other file with `BaseConfigChangeRefusedError`
 * ("notADatabase") before reading or writing.
 *
 * The guard reads the syntax tree of both shells and the shared packages (the rule of c0-r18: never the source
 * text):
 *  - every config text comes from `serializeBaseConfig`, and every place that calls it is named in SERIALIZERS with
 *    why — the helper, a writer that runs `assertBaseConfigPath` on the same path first, or a maker of a NEW `.base`
 *    under a name it builds itself — with the number of calls (review home-bookmark-chips-nachzug-2-1, F1). A new
 *    writer, whatever its way to the file (`vaultOps.update`, `vaultOps.save`, `replaceVaultText`, a text held in a
 *    variable, a change made elsewhere), serializes somewhere, and that place is red until it is named;
 *  - `serializeBaseConfig` is only called by its name: an alias, a destructured or dynamic key, `.call`, a re-export
 *    under another name or a hand-over as a value outside SERIALIZERS is red;
 *  - a text update (`updateVaultText`, `updateTextFile`) whose change serializes a config is red outside the helper;
 *  - a place named for its check makes `assertBaseConfigPath` on the very path it writes, before it writes;
 *  - a `.base` is told by `isBaseConfigPath`, in no case-sensitive spelling: `endsWith`, `lastIndexOf`, a regex
 *    without the i flag (inline, in a variable, `new RegExp`), `extname`/`split().pop()`/`slice()` compared, an
 *    `includes` of a list or a `switch` on such a value; a lower-cased value (directly, through a variable or a
 *    function of the file) and a name the code built itself with `.base` are no test.
 * Named limits, not read: a config written as YAML some other way than `serializeBaseConfig`; a lower-casing done
 * in another file; a constant ending imported from another file.
 */

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/core/src", "packages/ui/src"];
const HELPER = "packages/ui/src/base/baseConfigChange.ts";
const DEFINITION = "packages/ui/src/base/baseFormat.ts";
const CHECKED = "assertBaseConfigPath first";

/**
 * Every place that serializes a database config, with its calls (and hand-overs as a value) and why it may.
 * A place is `file#function` (the named function, const or method it sits in).
 */
const SERIALIZERS: Record<string, { calls: number; values?: number; why: string }> = {
  "packages/ui/src/base/baseConfigChange.ts#rebaseBaseConfigText": { calls: 3, why: "the helper: rebases a change onto the file as it lies, written through updateBaseConfigText" },
  "packages/ui/src/base/baseConfigChange.ts#unchanged": { calls: 1, why: "the helper: the text of a change where the file is what the screen showed" },
  "packages/ui/src/base/baseConfigChange.ts#known": { calls: 1, why: "the helper: the text a config was read from" },
  "packages/ui/src/base/baseConfigChange.ts#answer": { calls: 1, why: "the helper: the text writeBaseConfigChange writes after assertBaseConfigPath" },
  "packages/ui/src/base/baseRelations.ts#writeReverseColumnChange": { calls: 1, why: "inside updateBaseConfigText's change" },
  "packages/ui/src/lib/taskDueColumn.ts#convertDueColumnToDateTime": { calls: 1, why: "inside updateBaseConfigText's change" },
  "packages/ui/src/lib/taskPriorityWrite.ts#setDbTaskPriority": { calls: 1, why: "inside updateBaseConfigText's change" },
  "packages/ui/src/base/pinboardSweep.ts#retargeted": { calls: 1, why: "the change handed to updateBaseConfigText" },
  "packages/ui/src/base/baseViewEdits.ts#text": { calls: 1, why: "the text of a view change, written through writeBaseConfigChange" },
  "apps/mobile/src/services/baseOps.ts#saveBaseConfig": { calls: 1, why: `the phone's whole save of a database: ${CHECKED}` },
  "apps/desktop/src/components/BaseViewer.tsx#restoreHere": { calls: 1, why: `the desktop's 'Save here again': ${CHECKED}` },
  "apps/desktop/src/components/BaseViewer.tsx#saveConfig": { calls: 1, why: "compares; the write goes through writeBaseConfigChange" },
  "apps/mobile/src/services/baseOps.ts#createDatabase": { calls: 1, why: "a NEW database: `${name}.base` built here" },
  "apps/desktop/src/components/FileTree.tsx#handleWizardCreate": { calls: 1, why: "a NEW database from the creation wizard: its name ends in .base (isBase)" },
  "packages/ui/src/services/inlineBase.ts#createInlineBase": { calls: 1, why: "a NEW database: `${safe}.base` built here" },
  "packages/ui/src/lib/taskDatabase.ts#buildTaskDbFile": { calls: 1, why: "a NEW task database: its path is built with .base" },
  "packages/ui/src/vaultTemplates/scaffold.ts#planVaultScaffold": { calls: 1, why: "a NEW vault's databases, under the template's .base names" },
  "packages/ui/src/vaultTemplates/starterFiles.ts#expectedStarterFiles": { calls: 1, why: "compares a vault's starter files with the template, writes nothing" },
  "apps/desktop/src/components/import/ImportWizardModal.tsx#buildOptions": { calls: 1, why: "the importer writes NEW databases under .base names it builds" },
  "apps/mobile/src/screens/ImportWizardScreen.tsx#buildOptions": { calls: 0, values: 1, why: "the importer writes NEW databases under .base names it builds" },
};

function sources(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "__fixtures__") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sources(path, out);
    else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

const calleeName = (call: ts.CallExpression): string | null => {
  const e = call.expression;
  if (ts.isIdentifier(e)) return e.text;
  if (ts.isPropertyAccessExpression(e)) return e.name.text;
  return null;
};

function serializes(node: ts.Node): boolean {
  let found = false;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (ts.isCallExpression(n) && calleeName(n) === "serializeBaseConfig") found = true;
    else ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

/** The named function a place sits in: the declaration, the const or property it is assigned to, or the method. */
function enclosing(node: ts.Node): { name: string; fn: ts.Node | null } {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n)) && n.name && ts.isIdentifier(n.name)) return { name: n.name.text, fn: n };
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) return { name: n.parent.name.text, fn: n };
  }
  return { name: "(top level)", fn: null };
}

/**
 * What a name stands for where it is used: the nearest declaration in an enclosing block, function or file, and the
 * values assigned to it there (review nachzug-2-1, F3: one table per file mixed two `const text` of two functions).
 */
function lookup(name: string, from: ts.Node): { decl: ts.Node | null; values: ts.Node[] } {
  for (let n: ts.Node | undefined = from.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && n.parameters.some((p) => ts.isIdentifier(p.name) && p.name.text === name)) return { decl: n, values: [] };
    const statements = ts.isBlock(n) || ts.isSourceFile(n) || ts.isModuleBlock(n) || ts.isCaseClause(n) ? n.statements : null;
    if (!statements) continue;
    for (const st of statements) {
      if (ts.isFunctionDeclaration(st) && st.name?.text === name) return { decl: st, values: [st] };
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || d.name.text !== name) continue;
        const values: ts.Node[] = d.initializer ? [d.initializer] : [];
        // `let text; text = serializeBaseConfig(c)`: the later assignments in the same scope.
        const assigned = (m: ts.Node) => {
          if (ts.isBinaryExpression(m) && m.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(m.left) && m.left.text === name) values.push(m.right);
          ts.forEachChild(m, assigned);
        };
        assigned(n);
        return { decl: d, values };
      }
    }
  }
  return { decl: null, values: [] };
}

/** Whether a value is lower-cased: directly, through a variable of its scope, or by a function of the file that does. */
function lowered(e: ts.Node, depth = 0): boolean {
  if (depth > 6) return false;
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) return lowered(e.expression, depth + 1);
  if (ts.isCallExpression(e)) {
    const name = calleeName(e);
    if (name === "toLowerCase" || name === "toLocaleLowerCase") return true;
    if (ts.isIdentifier(e.expression)) {
      const { decl } = lookup(e.expression.text, e);
      const body = decl && (ts.isFunctionDeclaration(decl) ? decl : ts.isVariableDeclaration(decl) ? decl.initializer : null);
      if (body && /toLowerCase|toLocaleLowerCase/.test(body.getText())) return true;
    }
    // extname(lower), lower.split(".").pop(), lower.slice(-5): the chain below the call.
    if (ts.isPropertyAccessExpression(e.expression) && lowered(e.expression.expression, depth + 1)) return true;
    if (e.arguments[0] && ["extname", "basename"].includes(name ?? "") && lowered(e.arguments[0], depth + 1)) return true;
    return false;
  }
  if (ts.isIdentifier(e)) return lookup(e.text, e).values.some((v) => lowered(v, depth + 1));
  return false;
}

/** A name the code made itself with a `.base` ending (`${stem}.base`, `stem + ".base"`): telling it is no test. */
function builtWithBase(e: ts.Node): boolean {
  if (ts.isIdentifier(e)) return lookup(e.text, e).values.some(builtWithBase);
  if (ts.isTemplateExpression(e)) return /\.base$/.test(e.templateSpans[e.templateSpans.length - 1]!.literal.text);
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) return ts.isStringLiteralLike(e.right) && e.right.text.endsWith(".base");
  return false;
}

/** A string's value: the literal, or the literal a constant of its scope holds. */
function stringOf(e: ts.Node | undefined): string | null {
  if (!e) return null;
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isIdentifier(e)) {
    const v = lookup(e.text, e).values;
    return v.length === 1 ? stringOf(v[0]) : null;
  }
  return null;
}

const BASE_ENDINGS = [".base", "base"];
/** A regex source that tells a `.base` ending: `\.base`, `[.]base`, `\.(base|canvas)`. */
const mentionsBase = (source: string) => /(\\\.|\[\.\])[^/]*\bbase\b/.test(source);
/** Calls whose result is a file's ending or last part. */
const ENDING_CALLS = ["extname", "pop", "slice", "substring", "substr", "at"];

type Findings = { updates: string[]; caseSensitive: string[]; seenUpdates: number; serials: Record<string, { calls: number; values: number }>; aliases: string[]; unchecked: string[] };
const empty = (): Findings => ({ updates: [], caseSensitive: [], seenUpdates: 0, serials: {}, aliases: [], unchecked: [] });

/** One file's findings, from its text: the scan below reads every file this way, the probes read made-up code. */
function readSource(file: string, code: string, acc: Findings = empty()): Findings {
  const { updates, caseSensitive, aliases, unchecked } = acc;
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lineOf = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  // Imported under another name (`import { updateVaultText as uvt }`): read as what it is (review nachzug-1, N1).
  const imported = new Map<string, string>();
  for (const st of sf.statements) {
    const bindings = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamedImports(bindings)) for (const el of bindings.elements) if (el.propertyName) imported.set(el.name.text, el.propertyName.text);
  }
  /** The function a change argument stands for: inline, by name in its scope, or what a factory of its scope returns. */
  const changeBody = (arg: ts.Node): ts.Node | undefined => {
    if (ts.isIdentifier(arg)) {
      const { decl, values } = lookup(arg.text, arg);
      return values.find((v) => serializes(v)) ?? values[0] ?? decl ?? undefined;
    }
    if (ts.isCallExpression(arg) && ts.isIdentifier(arg.expression)) return lookup(arg.expression.text, arg).decl ?? arg;
    return arg;
  };
  const written = (arg: ts.Node): boolean => serializes(arg) || (ts.isIdentifier(arg) && lookup(arg.text, arg).values.some((v) => serializes(v)));
  const count = (n: ts.Node, kind: "calls" | "values") => {
    const place = `${file}#${enclosing(n).name}`;
    const s = (acc.serials[place] ??= { calls: 0, values: 0 });
    s[kind]++;
  };
  /** Where a regex value is used to tell (`.test`, `.exec`, `match`, `search`), not to trim (`.replace`). */
  const tells = (r: ts.Node, seen = new Set<string>()): boolean => {
    const up = r.parent;
    if (ts.isPropertyAccessExpression(up) && up.expression === r) return ["test", "exec"].includes(up.name.text);
    if (ts.isCallExpression(up) && up.arguments[0] === r && ts.isPropertyAccessExpression(up.expression)) return ["match", "search"].includes(up.expression.name.text);
    // Held in a variable first (F2): told wherever that variable is.
    if (ts.isVariableDeclaration(up) && ts.isIdentifier(up.name) && up.initializer === r && !seen.has(up.name.text)) {
      const name = up.name.text;
      seen.add(name);
      let told = false;
      const uses = (m: ts.Node) => {
        if (told) return;
        if (ts.isIdentifier(m) && m.text === name && m !== up.name && tells(m, seen)) told = true;
        else ts.forEachChild(m, uses);
      };
      uses(sf);
      return told;
    }
    return false;
  };
  const visit = (n: ts.Node) => {
    // ---- serializeBaseConfig: called by its name, counted per place (F1) ----
    if (ts.isIdentifier(n) && n.text === "serializeBaseConfig") {
      const up = n.parent;
      if (ts.isImportSpecifier(up) || ts.isExportSpecifier(up)) {
        if (up.propertyName && up.propertyName.getText(sf) !== up.name.getText(sf)) aliases.push(`${lineOf(n)} renamed`);
      } else if (ts.isFunctionDeclaration(up) && up.name === n && file === DEFINITION) {
        // its definition
      } else if (ts.isBindingElement(up)) aliases.push(`${lineOf(n)} destructured`);
      else if (ts.isCallExpression(up) && up.expression === n) count(n, "calls");
      else if (ts.isPropertyAccessExpression(up) && up.name === n && ts.isCallExpression(up.parent) && up.parent.expression === up) count(n, "calls");
      else if (ts.isPropertyAccessExpression(up) && up.expression === n) aliases.push(`${lineOf(n)} .${up.name.text}`);
      else count(n, "values");
    }
    if (ts.isStringLiteralLike(n) && n.text === "serializeBaseConfig" && !ts.isImportDeclaration(n.parent) && !ts.isExportDeclaration(n.parent)) aliases.push(`${lineOf(n)} by its name as a string`);

    // ---- every case-sensitive spelling of "ends in .base" (N1, F2) ----
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral && tells(n)) {
      const text = n.getText(sf);
      const flags = text.slice(text.lastIndexOf("/") + 1);
      if (mentionsBase(text) && !flags.includes("i")) caseSensitive.push(lineOf(n));
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "RegExp") {
      const source = stringOf(n.arguments?.[0]);
      const flags = stringOf(n.arguments?.[1]) ?? "";
      if (source && mentionsBase(source) && !flags.includes("i") && tells(n)) caseSensitive.push(lineOf(n));
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(n.operatorToken.kind)) {
      for (const [lit, other] of [[n.left, n.right], [n.right, n.left]] as const) {
        const value = stringOf(lit);
        if (!value || !BASE_ENDINGS.includes(value) || !ts.isCallExpression(other)) continue;
        if (ENDING_CALLS.includes(calleeName(other) ?? "") && !lowered(other)) caseSensitive.push(lineOf(n));
      }
    }
    if (ts.isSwitchStatement(n) && ts.isCallExpression(n.expression) && ENDING_CALLS.includes(calleeName(n.expression) ?? "") && !lowered(n.expression)) {
      if (n.caseBlock.clauses.some((c) => ts.isCaseClause(c) && BASE_ENDINGS.includes(stringOf(c.expression) ?? ""))) caseSensitive.push(lineOf(n));
    }
    if (ts.isCallExpression(n)) {
      const raw = calleeName(n);
      const name = (raw && imported.get(raw)) ?? raw;
      const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
      // The vault's text update, and a file layer's own `updateTextFile(path, change)` (N1).
      const changeAt = name === "updateVaultText" ? 2 : name === "updateTextFile" ? 1 : -1;
      if (changeAt >= 0 && n.arguments.length > changeAt) {
        const body = changeBody(n.arguments[changeAt]!);
        if (body && serializes(body) && file !== HELPER) updates.push(`${file}:${line}`);
      }
      // The helper's callers, read the same way: the guard sees what it is meant to see.
      if (name === "updateBaseConfigText" && n.arguments.length >= 3) {
        const body = changeBody(n.arguments[2]!);
        if (body && serializes(body)) acc.seenUpdates++;
      }
      // A whole write of a config text: by a place named for its check, the check is on the same path, before (F1).
      if (["writeTextFile", "save", "replaceVaultText"].includes(name ?? "") && n.arguments.length >= 2) {
        const pathArg = name === "save" ? n.arguments[1] : n.arguments[0];
        const textArg = name === "save" ? n.arguments[2] : n.arguments[1];
        if (pathArg && textArg && written(textArg)) {
          const at = enclosing(n);
          const path = pathArg.getText(sf);
          let checked = false;
          const look = (m: ts.Node) => {
            if (checked || m.getStart() >= n.getStart()) return;
            if (ts.isCallExpression(m) && calleeName(m) === "assertBaseConfigPath" && m.arguments[0]?.getText(sf) === path) checked = true;
            else ts.forEachChild(m, look);
          };
          if (at.fn) look(at.fn);
          if (!checked) unchecked.push(`${file}#${at.name}`);
        }
      }
      // `x.endsWith(".base")`, `x.lastIndexOf(".base")` on a value not lower-cased and not built with .base by the code.
      const receiver = ts.isPropertyAccessExpression(n.expression) ? n.expression.expression : null;
      const ending = stringOf(n.arguments[0]);
      if (receiver && ending && ["endsWith", "lastIndexOf", "indexOf"].includes(name ?? "")) {
        const wanted = name === "endsWith" ? BASE_ENDINGS : [".base"];
        if (wanted.includes(ending) && !lowered(receiver) && !builtWithBase(receiver)) caseSensitive.push(`${file}:${line}`);
      }
      // `[".base", …].includes(extname(p))`: a list of endings asked about a value not lower-cased.
      if (receiver && name === "includes" && n.arguments[0] && ts.isCallExpression(n.arguments[0]) && ENDING_CALLS.includes(calleeName(n.arguments[0]) ?? "") && !lowered(n.arguments[0])) {
        const list = ts.isIdentifier(receiver) ? lookup(receiver.text, receiver).values[0] : receiver;
        if (list && ts.isArrayLiteralExpression(list) && list.elements.some((el) => BASE_ENDINGS.includes(stringOf(el) ?? ""))) caseSensitive.push(`${file}:${line}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return acc;
}

function read(): Findings {
  const acc = empty();
  for (const dir of DIRS) {
    for (const path of sources(join(ROOT, dir))) {
      const file = relative(ROOT, path).split("\\").join("/");
      const code = readFileSync(path, "utf8");
      if (!code.includes("serializeBaseConfig") && !code.includes("base")) continue;
      readSource(file, code, acc);
    }
  }
  return acc;
}

describe("database configs are written only into a .base", () => {
  const { updates, seenUpdates, caseSensitive, serials, aliases, unchecked } = read();

  it("changes a database's file through updateBaseConfigText alone", () => {
    // The reverse column, the due column, the priority column and the pinboard sweep, each with its change inline or named.
    expect(seenUpdates, "the guard reads the helper's callers").toBeGreaterThanOrEqual(4);
    expect(updates, "an updateVaultText that writes serializeBaseConfig outside updateBaseConfigText").toEqual([]);
  });

  it("tells a database by its name in one spelling, whatever the case", () => {
    expect(caseSensitive, "a case-sensitive .base test; use isBaseConfigPath").toEqual([]);
  });

  it("serializes a config only in the places named, each as often as named", () => {
    const seen = Object.fromEntries(Object.entries(serials).map(([place, s]) => [place, s]));
    const named = Object.fromEntries(Object.entries(SERIALIZERS).map(([place, s]) => [place, { calls: s.calls, values: s.values ?? 0 }]));
    expect(seen, "a place that serializes a database config: name it in SERIALIZERS with why, or write through updateBaseConfigText").toEqual(named);
    expect(aliases, "serializeBaseConfig is called by its name only").toEqual([]);
  });

  it("makes the check on the very path a place named for it writes, before it writes", () => {
    const mustCheck = Object.entries(SERIALIZERS).filter(([, s]) => s.why.includes(CHECKED)).map(([place]) => place);
    expect(mustCheck.length).toBeGreaterThan(0);
    expect(unchecked.filter((place) => mustCheck.includes(place)), "a whole write that lost its assertBaseConfigPath").toEqual([]);
    // Every other whole write of a config is a maker of a NEW .base.
    const makers = Object.entries(SERIALIZERS).filter(([, s]) => s.why.includes("NEW")).map(([place]) => place);
    expect([...new Set(unchecked)].filter((place) => !makers.includes(place)), "a whole write of a config that neither checks nor makes a new .base").toEqual([]);
  });

  // The phone's one gate (review round 2, mutant U5): every list now classifies its rows, so no caller hands openBase
  // anything but a .base and no test of behaviour can reach the gate; it stays, and this holds it in place.
  it("keeps the phone's openBase gate: its first statement turns any other file to openNote", () => {
    const file = "apps/mobile/src/App.tsx";
    const sf = ts.createSourceFile(file, readFileSync(join(ROOT, file), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    let first: ts.Statement | undefined;
    const visit = (n: ts.Node) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === "openBase" && n.initializer && ts.isArrowFunction(n.initializer) && ts.isBlock(n.initializer.body)) first = n.initializer.body.statements[0];
      ts.forEachChild(n, visit);
    };
    visit(sf);
    expect(first && ts.isIfStatement(first)).toBe(true);
    const gate = first as ts.IfStatement;
    expect(gate.expression.getText(sf)).toBe("!isBaseConfigPath(path)");
    expect(gate.thenStatement.getText(sf)).toMatch(/openNote\(path\)/);
  });
});

// Each way a review round got past the guard, as made-up code the reader must flag (nachzug-1 N1; nachzug-2-1 F1–F3).
describe("the guard's reading", () => {
  const probe = (code: string) => readSource("probe.ts", code);
  const placesOf = (code: string) => Object.keys(probe(code).serials);
  it("sees a text update under another name, from a factory, and a file layer's own updateTextFile", () => {
    expect(probe('import { updateVaultText as uvt } from "@plainva/core"; uvt(f, p, (t) => serializeBaseConfig(c));').updates).toHaveLength(1);
    expect(probe('function make() { return (t) => serializeBaseConfig(c); } updateVaultText(f, p, make());').updates).toHaveLength(1);
    expect(probe('files.updateTextFile(p, (t) => serializeBaseConfig(c));').updates).toHaveLength(1);
    expect(probe('updateVaultText(f, p, (t) => withNoteProperty(t));').updates).toHaveLength(0);
  });

  it("counts every new serializing place, whatever way it writes (F1: W07, W08, W09, W12, W14)", () => {
    const cases: Record<string, string> = {
      W07: 'async function addIt() { await vaultOps.update(v, p, (t) => serializeBaseConfig(c)); }',
      W08: 'async function addIt() { await vaultOps.save(v, p, serializeBaseConfig(c)); }',
      W09: 'export const change = (t) => serializeBaseConfig(c);',
      W12: 'async function addIt() { await replaceVaultText(f, p, async () => serializeBaseConfig(c)); }',
      W14: 'async function addIt() { let text; text = serializeBaseConfig(c); await a.writeTextFile(p, text); }',
    };
    for (const [id, code] of Object.entries(cases)) expect(placesOf(code), id).toHaveLength(1);
  });

  it("allows serializeBaseConfig only by its name (F1: W04, W05, W06, W10, W11, W16)", () => {
    const cases: Record<string, string> = {
      W04: 'import * as ui from "@plainva/ui"; ui["serializeBaseConfig"](c);',
      W05: 'export { serializeBaseConfig as ser } from "./baseFormat";',
      W06: 'import { serializeBaseConfig as ser } from "@plainva/ui"; ser(c);',
      W10: 'const ser = serializeBaseConfig;',
      W11: 'serializeBaseConfig.call(null, c);',
      W16: 'import * as ui from "@plainva/ui"; const { serializeBaseConfig: ser } = ui;',
    };
    for (const [id, code] of Object.entries(cases)) {
      const r = probe(code);
      expect(r.aliases.length + Object.values(r.serials).reduce((n, s) => n + s.values, 0), id).toBeGreaterThan(0);
    }
    expect(probe('import { serializeBaseConfig } from "@plainva/ui"; serializeBaseConfig(c);').aliases).toEqual([]);
  });

  it("checks a whole write against the path it writes, each write of a place (F1)", () => {
    const checked = 'async function save(p, q) { assertBaseConfigPath(p); await a.writeTextFile(p, serializeBaseConfig(c)); }';
    expect(probe(checked).unchecked).toEqual([]);
    // The check is on another path; a second write of the same place without its own check.
    expect(probe('async function save(p, q) { assertBaseConfigPath(q); await a.writeTextFile(p, serializeBaseConfig(c)); }').unchecked).toEqual(["probe.ts#save"]);
    expect(probe('async function save(p, q) { assertBaseConfigPath(p); await a.writeTextFile(p, serializeBaseConfig(c)); await a.writeTextFile(q, serializeBaseConfig(c)); }').unchecked).toEqual(["probe.ts#save"]);
    expect(probe('async function save(p) { assertBaseConfigPath(p); await vaultOps.save(v, p, serializeBaseConfig(c)); }').unchecked).toEqual([]);
  });

  it("sees every case-sensitive spelling of the .base test (F2)", () => {
    for (const code of [
      'const x = /\\.base$/.test(p);',
      'const x = extname(p) === ".base";',
      'const x = p.split(".").pop() === "base";',
      'const x = p.slice(-5) === ".base";',
      'const x = p.endsWith(".base");',
      'const x = p.match(/\\.base$/);',
      'const RE = /\\.base$/; const x = RE.test(p);',
      'const x = new RegExp("\\\\.base$").test(p);',
      'const BASE_EXT = ".base"; const x = p.endsWith(BASE_EXT);',
      'const x = p.lastIndexOf(".base") === p.length - 5;',
      'const x = [".base", ".canvas"].includes(extname(p));',
      'switch (extname(p)) { case ".base": open(); }',
      'const x = /\\.(base|canvas)$/.test(p);',
      'const x = /[.]base$/.test(p);',
    ])
      expect(probe(code).caseSensitive, code).toHaveLength(1);
  });

  it("raises no alarm at a lower-cased value or a name the code built itself (F3)", () => {
    for (const code of [
      'const x = /\\.base$/i.test(p);',
      'const x = p.replace(/\\.base$/, "");',
      'const x = extname(p).toLowerCase() === ".base";',
      'const x = p.toLowerCase().endsWith(".base");',
      'const x = kind === "base";',
      'function f(p) { const lower = p.toLowerCase(); return lower.endsWith(".base"); }',
      'function lc(s) { return s.toLowerCase(); } const x = lc(p).endsWith(".base");',
      'function f(stem) { const name = `${stem}.base`; return name.endsWith(".base"); }',
      'const x = new RegExp("\\\\.base$", "i").test(p);',
      'switch (extname(p).toLowerCase()) { case ".base": open(); }',
    ])
      expect(probe(code).caseSensitive, code).toHaveLength(0);
  });

  it("reads a name in its own scope, so a second `const text` elsewhere neither raises nor hides a write (F3c)", () => {
    const code = [
      "function makeBase() { const text = serializeBaseConfig(c); return text; }",
      "async function writeNoteText(notePath) { const text = noteBody(); await a.writeTextFile(notePath, text); }",
    ].join("\n");
    expect(probe(code).unchecked).toEqual([]);
    const hidden = [
      "function other() { const text = noteBody(); return text; }",
      "async function saveIt(p) { const text = serializeBaseConfig(c); await a.writeTextFile(p, text); }",
    ].join("\n");
    expect(probe(hidden).unchecked).toEqual(["probe.ts#saveIt"]);
  });
});

/**
 * The writers that change another database's file, each with a target that is no database: the file stays byte for
 * byte, and the refusal reaches the caller, which says it (BaseViewer and PropertyEditSheet through sayRelationWrite,
 * the task views through toast.error(errorText(e)), the due-time offer through its toast).
 */
describe("a writer handed a file that is no database", () => {
  const csv = "\uFEFFa,b\r\n1,2\r\n";
  const files = () => {
    const disk: Record<string, string> = { "Tasks.csv": csv };
    return {
      disk,
      adapter: {
        readTextFile: vi.fn(async (p: string) => disk[p] ?? ""),
        writeTextFile: vi.fn(async (p: string, t: string) => {
          disk[p] = t;
        }),
        writeNote: vi.fn(async () => {}),
      },
    };
  };
  const refused = { name: "BaseConfigChangeRefusedError", reason: "notADatabase" };

  it("the reverse column of a relation", async () => {
    const { disk, adapter } = files();
    await expect(writeReverseColumnChange(adapter, "Tasks.csv", (cfg) => ({ ...cfg, columns: { x: {} } }))).rejects.toMatchObject(refused);
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    expect(disk["Tasks.csv"]).toBe(csv);
  });

  it("the task database's due column", async () => {
    const { disk, adapter } = files();
    await expect(convertDueColumnToDateTime(adapter, "Tasks.csv")).rejects.toMatchObject(refused);
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    expect(disk["Tasks.csv"]).toBe(csv);
  });

  it("the task database's priority column", async () => {
    const { disk, adapter } = files();
    await expect(setDbTaskPriority(adapter, "Tasks.csv", "Tasks/One.md", 1, { key: "priority", options: ["High", "Medium", "Low"] })).rejects.toMatchObject(refused);
    // Refused before anything is read (N10).
    expect(adapter.readTextFile).not.toHaveBeenCalled();
    expect(adapter.writeTextFile).not.toHaveBeenCalled();
    expect(adapter.writeNote).not.toHaveBeenCalled();
    expect(disk["Tasks.csv"]).toBe(csv);
  });
});
