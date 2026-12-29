import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

/**
 * Every place that renders `SyncFolderPickerModal` says what it lists
 * (`sourceKey`), or stands below with its reason (review of 2026-12-20,
 * ordner-waehler-nachzug, F3). The modal reads `listFolders` through a ref
 * and starts again at the root only when `sourceKey` changes (finding
 * 2026-12-19): a caller without it keeps walking in the old source after its
 * source changed under the open picker.
 */
const WITHOUT_SOURCE_KEY: Record<string, string> = {
  "components/OnlineVaultSetup.tsx":
    "the picker is built for one connection: the form behind it is not reachable while it is open, so its source cannot change",
};

/**
 * A picker that lists the vault (or the device) says the one sentence of
 * `folderListFailureText` for a level it cannot read, as the phone does
 * (review of 2026-12-20, F2; the fifth caller was found in review on
 * 2026-12-21). A cloud picker keeps the provider's reason and stands here.
 */
const PROVIDER_REASON: Record<string, string> = {
  "components/OnlineVaultSetup.tsx": "lists the provider being connected: its reason (signed out, no permission) says what to do",
  "components/settings/CloudAccountsWizard.tsx": "lists a cloud account's folders: the provider's reason says what to do",
  "components/settings/AccountServicePage.tsx": "lists the stored provider of a vault: the provider's reason says what to do",
};

/**
 * What each caller says of the root, word for word (second review of
 * 2026-12-24, F-D): a cloud picker names the default folder of exactly the
 * provider it lists, `allowRoot` only where the root is a folder of its own
 * (S3, WebDAV), and a new caller is listed here before it can pass. The
 * phone's guard holds its callers the same way
 * (`apps/mobile/src/components/cloudFolderPickerRoot.test.ts`).
 */
type RootSays = { allowRoot: string | null; rootDefault: string | null };
/**
 * A file with pickers that say different things of the root lists them in
 * the order they stand (issue #231: the wizard's picker below a Nextcloud
 * files root offers neither the root nor a default folder - the root is the
 * whole drive).
 */
const ROOT: Record<string, RootSays | RootSays[]> = {
  "components/security/WorkspaceGovernanceDialog.tsx": { allowRoot: null, rootDefault: null },
  "components/base/NewItemButton.tsx": { allowRoot: null, rootDefault: null },
  "components/base/SourceConditionEditor.tsx": { allowRoot: "allowRoot", rootDefault: null },
  "components/FileTree.tsx": { allowRoot: "allowRoot", rootDefault: null },
  "components/SettingsModal.tsx": { allowRoot: "allowRoot", rootDefault: null },
  "components/settings/CloudAccountsWizard.tsx": [
    { allowRoot: null, rootDefault: null },
    {
      allowRoot: 'allowRoot={result.filesProvider === "s3"}',
      rootDefault: "rootDefault={defaultCloudFolderName(result.filesProvider)}",
    },
  ],
  "components/settings/AccountServicePage.tsx": {
    allowRoot: 'allowRoot={provider === "s3"}',
    rootDefault: "rootDefault={defaultCloudFolderName(provider)}",
  },
  "components/OnlineVaultSetup.tsx": {
    allowRoot: 'allowRoot={pickProvider === "s3" || (pickProvider === "webdav" && !rootNeedsFolder)}',
    rootDefault: 'rootDefault={defaultCloudFolderName(pickProvider ?? "")}',
  },
};

/** The text of one attribute of an element, or null. */
function attribute(element: string, name: string): string | null {
  const file = ts.createSourceFile("element.tsx", element.endsWith("/>") || element.endsWith(">") ? element : `${element}>`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let found: string | null = null;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxAttribute(node) && node.name.getText(file) === name) found = node.getText(file);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const SRC = join(__dirname);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/**
 * How a file reaches the modal, read from its imports by the TypeScript
 * parser, not from the text of an element (review of 2026-12-21, F4) nor by a
 * pattern over the text (review of 2026-12-24, M12: a pattern missed an
 * import with its extension, one in backticks, and grabbed the wrong line
 * after an import without a semicolon): `names` are the local names a value
 * import binds (`{ SyncFolderPickerModal as Picker }` included); `other` says
 * the file reaches it some other way (a dynamic import, a re-export, a
 * namespace or default import), where no element of a known name can be read.
 */
const MODAL_MODULE = /(^|\/)SyncFolderPickerModal(\.tsx?|\.js)?$/;

function importsOf(text: string): { names: string[]; other: boolean } {
  const names: string[] = [];
  let other = false;
  const file = ts.createSourceFile("caller.tsx", text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const named = (node: ts.Expression | undefined): boolean =>
    !!node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && MODAL_MODULE.test(node.text);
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
            if ((element.propertyName ?? element.name).text === "SyncFolderPickerModal") names.push(element.name.text);
          }
        }
      }
    } else if (ts.isExportDeclaration(node) && named(node.moduleSpecifier)) {
      if (!node.isTypeOnly) other = true;
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      // A dynamic import of the modal, by a string, by backticks, or built from parts that name it.
      const [first] = node.arguments;
      if (first && (named(first) || /SyncFolderPickerModal/.test(first.getText(file)))) other = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { names, other };
}

/** The props of each `<Name …>` element, up to its end. */
function elements(text: string, name = "SyncFolderPickerModal"): string[] {
  const out: string[] = [];
  const open = `<${name}`;
  let at = text.indexOf(open);
  while (at >= 0) {
    let depth = 0;
    let end = at;
    for (; end < text.length; end += 1) {
      const c = text[end];
      if (c === "{") depth += 1;
      else if (c === "}") depth -= 1;
      else if (depth === 0 && c === ">" && end > at) break;
    }
    out.push(text.slice(at, end + 1));
    at = text.indexOf(open, end);
  }
  return out;
}

/** Every element of the modal in a file, under whatever name its import binds. */
function elementsOf(text: string): string[] {
  return importsOf(text).names.flatMap((name) => elements(text, name));
}

/** A `sourceKey` that is there and says something: `sourceKey={undefined}` keys nothing. */
const SOURCE_KEY = /\bsourceKey=(?!\{\s*(?:undefined|void 0)\s*\})/;

describe("the callers of SyncFolderPickerModal", () => {
  const files = sources(SRC)
    .map((path) => ({ file: relative(SRC, path).split("\\").join("/"), text: readFileSync(path, "utf8") }))
    .filter(({ file }) => file !== "components/SyncFolderPickerModal.tsx");
  const callers = files.filter(({ text }) => importsOf(text).names.length > 0);

  it("are found at all", () => {
    expect(callers.length).toBeGreaterThan(5);
  });

  it("reach it only by a static import and render it as an element", () => {
    for (const { file, text } of files) {
      const { names, other } = importsOf(text);
      expect(other, `${file}: reaches SyncFolderPickerModal other than by a static import; its elements cannot be read here`).toBe(false);
      if (names.length > 0) expect(elementsOf(text).length, `${file}: imports SyncFolderPickerModal and renders no element of it`).toBeGreaterThan(0);
    }
  });

  it("each pass sourceKey, or stand in the list with a reason", () => {
    for (const { file, text } of callers) {
      for (const element of elementsOf(text)) {
        if (SOURCE_KEY.test(element)) continue;
        expect(WITHOUT_SOURCE_KEY[file], `${file}: a SyncFolderPickerModal without sourceKey and without a reason`).toBeTruthy();
      }
    }
  });

  it("list no file that passes it after all, or is gone", () => {
    for (const file of Object.keys(WITHOUT_SOURCE_KEY)) {
      const caller = callers.find((c) => c.file === file);
      expect(caller, `${file} renders no picker any more`).toBeTruthy();
      expect(elementsOf(caller!.text).some((e) => !SOURCE_KEY.test(e)), `${file} passes sourceKey now: take it out of the list`).toBe(true);
    }
  });

  it("each pass listErrorText, or list a provider and stand in the list with a reason", () => {
    for (const { file, text } of callers) {
      for (const element of elementsOf(text)) {
        if (/\blistErrorText=\{folderListFailureText\}/.test(element)) continue;
        expect(PROVIDER_REASON[file], `${file}: a SyncFolderPickerModal of the vault without listErrorText={folderListFailureText}`).toBeTruthy();
      }
    }
    for (const file of Object.keys(PROVIDER_REASON)) {
      const caller = callers.find((c) => c.file === file);
      expect(caller, `${file} renders no picker any more`).toBeTruthy();
      expect(elementsOf(caller!.text).some((e) => !/\blistErrorText=/.test(e)), `${file} passes listErrorText now: take it out of the list`).toBe(true);
    }
  });

  it("give each cloud picker the default folder of its root, so no OneDrive, Drive or Dropbox root is a pick of its own", () => {
    // Review of 2026-12-24, F-1 (d), and its second round, F-D: at the root
    // of those three an empty folder binds the default folder, named through
    // `defaultCloudFolderName` of the provider listed; each caller says of
    // the root exactly what stands here, and a new one is listed first.
    expect(callers.map((c) => c.file).sort(), "every caller says here what it says of the root").toEqual(Object.keys(ROOT).sort());
    for (const { file, text } of callers) {
      const found = elementsOf(text);
      const says = ROOT[file]!;
      if (Array.isArray(says)) expect(found.length, `${file}: one entry per picker`).toBe(says.length);
      found.forEach((element, i) => {
        const said = Array.isArray(says) ? says[i]! : says;
        expect(attribute(element, "allowRoot"), `${file} allowRoot`).toBe(said.allowRoot);
        expect(attribute(element, "rootDefault"), `${file} rootDefault`).toBe(said.rootDefault);
      });
    }
    // A cloud picker is one that keeps the provider's reason: each names its default folder.
    for (const file of Object.keys(PROVIDER_REASON)) {
      expect([ROOT[file] ?? []].flat().some((said) => /^rootDefault=\{defaultCloudFolderName\(/.test(said.rootDefault ?? "")), file).toBe(true);
    }
  });

  it("finds a caller by its import, under another name too, and reads a sourceKey of undefined as none (self-test)", () => {
    const renamed = `import { SyncFolderPickerModal as Picker } from "./SyncFolderPickerModal";\nconst a = <Picker sourceKey={undefined} listFolders={f} />;`;
    expect(importsOf(renamed)).toEqual({ names: ["Picker"], other: false });
    expect(elementsOf(renamed)).toHaveLength(1);
    expect(SOURCE_KEY.test(elementsOf(renamed)[0])).toBe(false);
    expect(SOURCE_KEY.test(`<Picker sourceKey={vaultPath} />`)).toBe(true);
    expect(importsOf(`const M = lazy(() => import("../SyncFolderPickerModal"));`).other).toBe(true);
    expect(importsOf(`export { SyncFolderPickerModal } from "./SyncFolderPickerModal";`).other).toBe(true);
    expect(importsOf(`import type { SyncFolderPickerModal } from "./SyncFolderPickerModal";`)).toEqual({ names: [], other: false });
    // M12 of the review of 2026-12-24: with the extension, in backticks, and after an import without a semicolon.
    expect(importsOf(`import { SyncFolderPickerModal } from "./SyncFolderPickerModal.tsx";`).names).toEqual(["SyncFolderPickerModal"]);
    expect(importsOf("const M = import(`./SyncFolderPickerModal.tsx`);").other).toBe(true);
    expect(importsOf(`import { a } from "./a"\nimport { SyncFolderPickerModal as Picker } from "./SyncFolderPickerModal"\n`)).toEqual({ names: ["Picker"], other: false });
    expect(importsOf(`import Picker from "./SyncFolderPickerModal";`).other).toBe(true);
  });

  it("reads an element up to its own end (self-test)", () => {
    const text = `a <SyncFolderPickerModal listFolders={(p) => f(p, { x: 1 })} onSelect={() => {}} /> b <SyncFolderPickerModal sourceKey={k} />`;
    const found = elements(text);
    expect(found).toHaveLength(2);
    expect(found[0]).not.toContain("sourceKey");
    expect(found[1]).toContain("sourceKey");
  });
});
