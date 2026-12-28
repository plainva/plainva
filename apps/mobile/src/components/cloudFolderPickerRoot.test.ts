import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * What the root of a cloud is is said by each caller of
 * `CloudFolderPickerSheet`, as its desktop twin says it (review of 2026-12-21,
 * B4; review of 2026-12-24, F-1): the root of an S3 bucket or a WebDAV share
 * is a pick (`allowRoot`); at the root of a OneDrive, Drive or Dropbox an
 * empty folder binds the default folder, so their pickers pass
 * `rootDefault={defaultCloudFolderName(…)}` and the button names it. The
 * sheet's own default for the root is "no".
 */
const ROOT: Record<string, { allowRoot: string | null; rootDefault: string | null; twin: string }> = {
  "AddVaultScreen.tsx": {
    allowRoot: "allowRoot={rootIsPickable(pickFor)}",
    rootDefault: null,
    twin: "OnlineVaultSetup for S3 and WebDAV: the connect form only ever connects those two here (OAuth goes by the redirect); a Nextcloud files root is no pick (issue #231)",
  },
  "screens/AccountServiceScreen.tsx": {
    allowRoot: 'allowRoot={folderPick.stored.provider === "s3"}',
    rootDefault: "rootDefault={defaultCloudFolderName(folderPick.stored.provider)}",
    twin: 'AccountServicePage: allowRoot={provider === "s3"}, rootDefault={defaultCloudFolderName(provider)}',
  },
  "components/PendingConnectFolderPick.tsx": {
    allowRoot: null,
    rootDefault: 'rootDefault={defaultCloudFolderName(getPendingConnect()?.provider ?? "")}',
    twin: "OnlineVaultSetup and CloudAccountsWizard for Drive, OneDrive, Dropbox: a connection run is OAuth",
  },
};

const SRC = join(__dirname, "..");
const SHEET_MODULE = /(^|\/)CloudFolderPickerSheet(\.tsx?|\.js)?$/;

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/**
 * The callers, found by their import as the TypeScript parser reads it, not
 * by the text of an element (review of 2026-12-24, M14): the local names a
 * value import binds, and whether the file reaches the sheet another way
 * (dynamic import, re-export, namespace or default import).
 */
function importsOf(text: string): { names: string[]; other: boolean } {
  const names: string[] = [];
  let other = false;
  const file = ts.createSourceFile("caller.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const named = (node: ts.Expression | undefined): boolean =>
    !!node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && SHEET_MODULE.test(node.text);
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && named(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause && !clause.isTypeOnly) {
        if (clause.name) other = true;
        const bindings = clause.namedBindings;
        if (bindings && ts.isNamespaceImport(bindings)) other = true;
        if (bindings && ts.isNamedImports(bindings)) {
          for (const element of bindings.elements) {
            if (element.isTypeOnly) continue;
            if ((element.propertyName ?? element.name).text === "CloudFolderPickerSheet") names.push(element.name.text);
          }
        }
      }
    } else if (ts.isExportDeclaration(node) && named(node.moduleSpecifier)) {
      if (!node.isTypeOnly) other = true;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [first] = node.arguments;
      if (first && (named(first) || /CloudFolderPickerSheet/.test(first.getText(file)))) other = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { names, other };
}

/** The text of each element of the sheet in a file, under whatever name its import binds. */
function elementsOf(text: string): string[] {
  const { names } = importsOf(text);
  const file = ts.createSourceFile("caller.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && names.includes(node.tagName.getText(file))) {
      out.push(node.getText(file));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

/** The text of one attribute of an element, or null. */
function attribute(element: string, name: string): string | null {
  const file = ts.createSourceFile("element.tsx", element, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found: string | null = null;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && node.name.getText(file) === name) found = node.getText(file);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("the callers of CloudFolderPickerSheet and the root", () => {
  const files = sources(SRC)
    .map((path) => ({ file: relative(SRC, path).split("\\").join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ file }) => file !== "components/CloudFolderPickerSheet.tsx");
  const callers = files.filter(({ text }) => importsOf(text).names.length > 0);

  it("reach it only by a static import and render it", () => {
    for (const { file, text } of files) {
      const { names, other } = importsOf(text);
      expect(other, `${file}: reaches CloudFolderPickerSheet other than by a static import`).toBe(false);
      if (names.length > 0) expect(elementsOf(text).length, `${file}: imports CloudFolderPickerSheet and renders none`).toBeGreaterThan(0);
    }
  });

  it("are each in the list, with their desktop twin", () => {
    expect(callers.map((c) => c.file).sort()).toEqual(Object.keys(ROOT).sort());
  });

  it("each say of the root what the desktop twin says, and no more", () => {
    for (const { file, text } of callers) {
      for (const element of elementsOf(text)) {
        expect(attribute(element, "allowRoot"), `${file} allowRoot (desktop: ${ROOT[file].twin})`).toBe(ROOT[file].allowRoot);
        expect(attribute(element, "rootDefault"), `${file} rootDefault (desktop: ${ROOT[file].twin})`).toBe(ROOT[file].rootDefault);
      }
    }
  });

  it("finds a caller under another name, with the extension, after an import without a semicolon (self-test)", () => {
    const text = `import { a } from "./a"\nimport { CloudFolderPickerSheet as Sheet } from "./CloudFolderPickerSheet.tsx"\nconst x = <Sheet allowRoot rootDefault={d("x")} onPick={() => {}} />;`;
    expect(importsOf(text)).toEqual({ names: ["Sheet"], other: false });
    const [element] = elementsOf(text);
    expect(attribute(element, "allowRoot")).toBe("allowRoot");
    expect(attribute(element, "rootDefault")).toBe('rootDefault={d("x")}');
    expect(importsOf("const M = lazy(() => import(`./CloudFolderPickerSheet`));").other).toBe(true);
    expect(importsOf(`export { CloudFolderPickerSheet } from "./CloudFolderPickerSheet";`).other).toBe(true);
    expect(importsOf(`import type { CloudFolderPickerSheet } from "./CloudFolderPickerSheet";`)).toEqual({ names: [], other: false });
  });
});
