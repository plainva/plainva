import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/**
 * No editor's document is replaced whole (finding 2026-12-20, strand
 * `e2e-wackler-entwurf-wiederherstellen`): a change `{ from: 0, to: ….length,
 * insert }` moves CodeMirror's scroll anchor to the document's start, and the
 * view jumps to the top of the note. A text that replaces the document goes
 * through `replaceDocument` (or `docChangeTo`) in
 * `packages/ui/src/components/replaceDocument.ts`, which replaces only the
 * stretch that differs.
 *
 * Read from the syntax tree of both shells and the shared UI package: every
 * object under a `changes` key with `from: 0`, a `to` that reads a `length`
 * and an `insert` is red.
 */

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const DIRS = ["apps/desktop/src", "apps/mobile/src", "packages/ui/src"];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== "node_modules") out.push(...files(path));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(path);
  }
  return out;
}

function property(node: ts.ObjectLiteralExpression, name: string): ts.Expression | null {
  for (const p of node.properties) {
    if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === name) return p.initializer;
  }
  return null;
}

function readsLength(expression: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(expression) && expression.name.text === "length";
}

function wholeReplaces(change: ts.Expression): boolean {
  if (!ts.isObjectLiteralExpression(change)) return false;
  const from = property(change, "from"), to = property(change, "to");
  return !!from && ts.isNumericLiteral(from) && from.text === "0" && !!to && readsLength(to) && !!property(change, "insert");
}

function findings(): string[] {
  const out: string[] = [];
  for (const dir of DIRS) {
    for (const file of files(join(ROOT, dir))) {
      const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
      const visit = (node: ts.Node) => {
        if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "changes") {
          const value = ts.isParenthesizedExpression(node.initializer) ? node.initializer.expression : node.initializer;
          const candidates = ts.isArrayLiteralExpression(value) ? value.elements : ts.isConditionalExpression(value) ? [value.whenTrue, value.whenFalse] : [value];
          if (candidates.some(wholeReplaces)) {
            const { line } = source.getLineAndCharacterOfPosition(node.getStart());
            out.push(`${relative(ROOT, file)}:${line + 1}`);
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
  }
  return out;
}

describe("no editor's document is replaced whole", () => {
  it("finds none in both shells and the shared UI package", () => {
    expect(findings()).toEqual([]);
  });

  it("would see one", () => {
    const source = ts.createSourceFile("x.ts", "view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } });", ts.ScriptTarget.Latest, true);
    let seen = false;
    const visit = (node: ts.Node) => {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name) && node.name.text === "changes" && wholeReplaces(node.initializer)) seen = true;
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(seen).toBe(true);
  });
});
