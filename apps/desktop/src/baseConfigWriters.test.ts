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
 *  - a text update (`updateVaultText`) whose change writes `serializeBaseConfig` — inline, or through a function of
 *    the same file it names — is red outside the helper;
 *  - a whole write (`writeTextFile`) of `serializeBaseConfig(…)` stands only in the places named in WHOLE_WRITES
 *    with why: each either makes a NEW `.base` under a name it builds itself, or runs `assertBaseConfigPath` first.
 * What it does not see, said plainly: a config serialized into a variable of another name first and written later
 * (`taskDatabase`'s `content`, the vault templates' scaffold — both make new files under a `.base` name they build).
 */

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..", "..", "..");
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/core/src", "packages/ui/src"];
const HELPER = "packages/ui/src/base/baseConfigChange.ts";
const WHOLE_WRITES: Record<string, string> = {
  "apps/mobile/src/services/baseOps.ts#saveBaseConfig": "the phone's whole save of a database: assertBaseConfigPath first",
  "apps/mobile/src/services/baseOps.ts#createDatabase": "a NEW database: `${name}.base` built here",
  "apps/desktop/src/components/BaseViewer.tsx#restoreHere": "the desktop's 'Save here again': assertBaseConfigPath first",
  "apps/desktop/src/components/FileTree.tsx#handleWizardCreate": "a NEW database from the creation wizard: its name ends in .base (isBase)",
  "packages/ui/src/services/inlineBase.ts#createInlineBase": "a NEW database: `${safe}.base` built here",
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

/** The named function a place sits in: the declaration, the const it is assigned to, or the method. */
function enclosing(node: ts.Node): { name: string; fn: ts.Node | null } {
  for (let n: ts.Node | undefined = node.parent; n; n = n.parent) {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && ts.isIdentifier(n.name)) return { name: n.name.text, fn: n };
    if ((ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name)) return { name: n.parent.name.text, fn: n };
  }
  return { name: "(top level)", fn: null };
}

/** Whether `assertBaseConfigPath` is called in the same function before this place (review round 2, mutant U3). */
function checkedBefore(node: ts.Node, fn: ts.Node | null): boolean {
  if (!fn) return false;
  let found = false;
  const visit = (n: ts.Node) => {
    if (found || n.getStart() >= node.getStart()) return;
    if (ts.isCallExpression(n) && calleeName(n) === "assertBaseConfigPath") found = true;
    else ts.forEachChild(n, visit);
  };
  visit(fn);
  return found;
}

type Findings = { updates: string[]; wholes: string[]; unchecked: string[]; caseSensitive: string[]; seenUpdates: number };

/** One file's findings, from its text: the scan below reads every file this way, the probes read made-up code. */
function readSource(file: string, code: string, acc: Findings = { updates: [], wholes: [], unchecked: [], caseSensitive: [], seenUpdates: 0 }): Findings {
  const { updates, wholes, unchecked, caseSensitive } = acc;
  const sf = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  // Functions of this file by name, so a change handed over by name is read where it is written.
  const named = new Map<string, ts.Node>();
  const collect = (n: ts.Node) => {
    if (ts.isFunctionDeclaration(n) && n.name) named.set(n.name.text, n);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) named.set(n.name.text, n.initializer);
    ts.forEachChild(n, collect);
  };
  collect(sf);
  // Imported under another name (`import { updateVaultText as uvt }`): read as what it is (review nachzug-1, N1).
  const imported = new Map<string, string>();
  for (const st of sf.statements) {
    const bindings = ts.isImportDeclaration(st) ? st.importClause?.namedBindings : undefined;
    if (bindings && ts.isNamedImports(bindings)) for (const el of bindings.elements) if (el.propertyName) imported.set(el.name.text, el.propertyName.text);
  }
  // Values of this file by name, so a text handed over in a variable is read where it is made.
  const values = new Map<string, ts.Node>();
  const collectValues = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) values.set(n.name.text, n.initializer);
    ts.forEachChild(n, collectValues);
  };
  collectValues(sf);
  /** The function a change argument stands for: inline, by name, or what a factory named here returns. */
  const changeBody = (arg: ts.Node): ts.Node | undefined => {
    if (ts.isIdentifier(arg)) return named.get(arg.text) ?? values.get(arg.text);
    if (ts.isCallExpression(arg)) {
      const made = ts.isIdentifier(arg.expression) ? named.get(arg.expression.text) : undefined;
      return made ?? arg;
    }
    return arg;
  };
  const written = (arg: ts.Node): boolean => serializes(arg) || (ts.isIdentifier(arg) && !!values.get(arg.text) && serializes(values.get(arg.text)!));
  const visit = (n: ts.Node) => {
    // Every other spelling of "ends in .base" (N1): a regex without the i flag, extname, split(".").pop(), slice(-5).
    // A regex that TELLS (`.test`, `.exec`, `match`, `search`) — not one that trims a name Plainva built itself.
    const tells = (r: ts.Node) => {
      const up = r.parent;
      if (ts.isPropertyAccessExpression(up) && up.expression === r) return ["test", "exec"].includes(up.name.text);
      return ts.isCallExpression(up) && up.arguments[0] === r && ts.isPropertyAccessExpression(up.expression) && ["match", "search"].includes(up.expression.name.text);
    };
    if (n.kind === ts.SyntaxKind.RegularExpressionLiteral && tells(n)) {
      const text = n.getText(sf);
      const flags = text.slice(text.lastIndexOf("/") + 1);
      if (/\\\.base(\$|\\b)/.test(text) && !flags.includes("i")) caseSensitive.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
    }
    if (ts.isBinaryExpression(n) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken].includes(n.operatorToken.kind)) {
      for (const [lit, other] of [[n.left, n.right], [n.right, n.left]] as const) {
        if (!ts.isStringLiteralLike(lit) || ![".base", "base"].includes(lit.text) || !ts.isCallExpression(other)) continue;
        const via = calleeName(other);
        const lowered = ts.isPropertyAccessExpression(other.expression) && ts.isCallExpression(other.expression.expression) && calleeName(other.expression.expression) === "toLowerCase";
        if (["extname", "pop", "slice", "substring", "substr", "at"].includes(via ?? "") && !lowered) caseSensitive.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
      }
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
      if (name === "writeTextFile" && n.arguments.length >= 2 && written(n.arguments[1]!)) {
        const at = enclosing(n);
        wholes.push(`${file}#${at.name}`);
        if (!checkedBefore(n, at.fn)) unchecked.push(`${file}#${at.name}`);
      }
      // `x.endsWith(".base")` on a path not lower-cased first: Foo.BASE was a database on the phone and in an embed,
      // a text in the desktop's tab and side pane (home-bookmark-chips-nachzug, 6). One spelling: isBaseConfigPath.
      const receiver = ts.isPropertyAccessExpression(n.expression) ? n.expression.expression : null;
      const lowered = receiver && ts.isCallExpression(receiver) && calleeName(receiver) === "toLowerCase";
      if (name === "endsWith" && !lowered && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0]) && [".base", "base"].includes(n.arguments[0].text)) caseSensitive.push(`${file}:${line}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return acc;
}

function read(): Findings {
  const acc: Findings = { updates: [], wholes: [], unchecked: [], caseSensitive: [], seenUpdates: 0 };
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
  const { updates, wholes, unchecked, seenUpdates, caseSensitive } = read();

  it("changes a database's file through updateBaseConfigText alone", () => {
    // The reverse column, the due column, the priority column and the pinboard sweep, each with its change inline or named.
    expect(seenUpdates, "the guard reads the helper's callers").toBeGreaterThanOrEqual(4);
    expect(updates, "an updateVaultText that writes serializeBaseConfig outside updateBaseConfigText").toEqual([]);
  });

  it("tells a database by its name in one spelling, whatever the case", () => {
    expect(caseSensitive, "a case-sensitive endsWith('.base'); use isBaseConfigPath").toEqual([]);
  });

  it("writes a whole config only where a new .base is made or the path was checked", () => {
    expect([...new Set(wholes)].sort()).toEqual(Object.keys(WHOLE_WRITES).sort());
    // A place whose reason is the check must still make it, before the write.
    const mustCheck = Object.entries(WHOLE_WRITES).filter(([, why]) => why.includes("assertBaseConfigPath first")).map(([place]) => place);
    expect(mustCheck.length).toBeGreaterThan(0);
    expect(mustCheck.filter((place) => unchecked.includes(place)), "a whole write that lost its assertBaseConfigPath").toEqual([]);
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

// Each way the first review round (nachzug-1, N1) got past the guard, as made-up code the reader must flag.
describe("the guard's reading", () => {
  const probe = (code: string) => readSource("probe.ts", code);
  it("sees a text update under another name, from a factory, and a file layer's own updateTextFile", () => {
    expect(probe('import { updateVaultText as uvt } from "@plainva/core"; uvt(f, p, (t) => serializeBaseConfig(c));').updates).toHaveLength(1);
    expect(probe('function make() { return (t) => serializeBaseConfig(c); } updateVaultText(f, p, make());').updates).toHaveLength(1);
    expect(probe('files.updateTextFile(p, (t) => serializeBaseConfig(c));').updates).toHaveLength(1);
    expect(probe('updateVaultText(f, p, (t) => withNoteProperty(t));').updates).toHaveLength(0);
  });
  it("sees a whole write of a config held in a variable first", () => {
    expect(probe('async function w() { const text = serializeBaseConfig(c); await a.writeTextFile(p, text); }').wholes).toEqual(["probe.ts#w"]);
  });
  it("sees every case-sensitive spelling of the .base test", () => {
    for (const code of ['const x = /\\.base$/.test(p);', 'const x = extname(p) === ".base";', 'const x = p.split(".").pop() === "base";', 'const x = p.slice(-5) === ".base";', 'const x = p.endsWith(".base");', 'const x = p.match(/\\.base$/);'])
      expect(probe(code).caseSensitive, code).toHaveLength(1);
    for (const code of ['const x = /\\.base$/i.test(p);', 'const x = p.replace(/\\.base$/, "");', 'const x = extname(p).toLowerCase() === ".base";', 'const x = p.toLowerCase().endsWith(".base");', 'const x = kind === "base";'])
      expect(probe(code).caseSensitive, code).toHaveLength(0);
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
