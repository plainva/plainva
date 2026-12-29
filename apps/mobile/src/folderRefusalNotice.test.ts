import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { folderRefusal } from "./services/pickedRoot";
import type { MobileSyncProvider } from "./services/syncSlot";

/**
 * A folder the connect form may not bind is said, never passed over in
 * silence (second review of 2026-12-28, follow-up 10): the desktop throws
 * `cloudAccounts.folderAddressRefused` from `OnlineVaultSetup` and
 * `cloudAccountsActions`, so the phone's `connectAt` shows the same message
 * before it returns.
 */
const SRC = dirname(fileURLToPath(import.meta.url));
const KEY = "cloudAccounts.folderAddressRefused";
const dav = (url: string): MobileSyncProvider => ({ provider: "webdav", creds: { url, user: "u", pass: "p" } }) as MobileSyncProvider;

/** The body of `const connectAt = (…) => { … }` in the connect form. */
function connectAtBody(): ts.Block {
  const text = readFileSync(join(SRC, "AddVaultScreen.tsx"), "utf8");
  const file = ts.createSourceFile("AddVaultScreen.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let body: ts.Block | null = null;
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === "connectAt"
      && node.initializer && ts.isArrowFunction(node.initializer) && ts.isBlock(node.initializer.body)) {
      body = node.initializer.body;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  expect(body, "connectAt in AddVaultScreen.tsx").not.toBeNull();
  return body!;
}

describe("a folder the connect form refuses", () => {
  it("names the desktop's message for every refusal, and none for a bindable folder", () => {
    const root = dav("https://cloud.example.com/remote.php/dav/files/u/");
    for (const folder of ["", ".", "..", "a/.."]) expect(folderRefusal(root, folder), folder).toBe(KEY);
    expect(folderRefusal(root, "Plainva/vault")).toBeNull();
    const desktop = [
      readFileSync(join(SRC, "..", "..", "desktop", "src", "components", "OnlineVaultSetup.tsx"), "utf8"),
      readFileSync(join(SRC, "..", "..", "desktop", "src", "services", "cloudAccountsActions.ts"), "utf8"),
    ];
    for (const text of desktop) expect(text).toContain(`"${KEY}"`);
    const locales = join(SRC, "..", "..", "..", "packages", "ui", "src", "locales");
    const files = readdirSync(locales).filter((name) => name.endsWith(".json"));
    expect(files).toHaveLength(10);
    for (const name of files) {
      const json = JSON.parse(readFileSync(join(locales, name), "utf8")) as { cloudAccounts?: Record<string, unknown> };
      expect(typeof json.cloudAccounts?.folderAddressRefused, name).toBe("string");
    }
  });

  it("shows the message in connectAt before it returns, and stops nowhere without it", () => {
    const body = connectAtBody();
    const guards = body.statements.filter((s): s is ts.IfStatement => ts.isIfStatement(s));
    const refusal = guards.find((s) => /\brefused\b/.test(s.expression.getText()));
    expect(refusal, "an if on the refusal").toBeDefined();
    const then = refusal!.thenStatement.getText();
    expect(then).toMatch(/setError\(\s*new Error\(\s*t\(\s*refused\s*\)\s*\)\s*\)/);
    expect(then.indexOf("setError")).toBeLessThan(then.indexOf("return"));
    const declared = body.statements.find((s) => ts.isVariableStatement(s) && /\brefused\s*=\s*folderRefusal\(\s*p\s*,\s*folder\s*\)/.test(s.getText()));
    expect(declared, "refused = folderRefusal(p, folder)").toBeDefined();
    // No other early return before the bind: a guard without the message would be the silent stop again.
    for (const guard of guards) {
      if (guard === refusal) continue;
      expect(guard.thenStatement.getText(), guard.getText()).not.toMatch(/\breturn\b/);
    }
  });
});
