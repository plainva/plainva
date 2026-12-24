import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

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

const SRC = join(__dirname);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/**
 * How a file reaches the modal, read from its imports, not from the text of
 * an element (review of 2026-12-21, F4): `names` are the local names a static
 * import binds (`{ SyncFolderPickerModal as Picker }` included); `other` says
 * the file reaches it some other way (a dynamic import, a re-export, a
 * namespace), where no element of a known name can be read.
 */
function importsOf(text: string): { names: string[]; other: boolean } {
  const names: string[] = [];
  let other = false;
  const from = /(import|export)\s+(type\s+)?([^;]*?)\s+from\s+["']([^"']*\/SyncFolderPickerModal)["']/g;
  for (const m of text.matchAll(from)) {
    if (m[2]) continue;
    const clause = m[3];
    if (m[1] === "export" || /\*/.test(clause)) { other = true; continue; }
    const braces = /\{([^}]*)\}/.exec(clause);
    for (const part of (braces?.[1] ?? "").split(",")) {
      const binding = /^\s*(?:type\s+)?SyncFolderPickerModal(?:\s+as\s+(\w+))?\s*$/.exec(part);
      if (binding && !/^\s*type\s/.test(part)) names.push(binding[1] ?? "SyncFolderPickerModal");
    }
  }
  if (/import\(\s*["'][^"']*\/SyncFolderPickerModal["']\s*\)/.test(text)) other = true;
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

  it("finds a caller by its import, under another name too, and reads a sourceKey of undefined as none (self-test)", () => {
    const renamed = `import { SyncFolderPickerModal as Picker } from "./SyncFolderPickerModal";\nconst a = <Picker sourceKey={undefined} listFolders={f} />;`;
    expect(importsOf(renamed)).toEqual({ names: ["Picker"], other: false });
    expect(elementsOf(renamed)).toHaveLength(1);
    expect(SOURCE_KEY.test(elementsOf(renamed)[0])).toBe(false);
    expect(SOURCE_KEY.test(`<Picker sourceKey={vaultPath} />`)).toBe(true);
    expect(importsOf(`const M = lazy(() => import("../SyncFolderPickerModal"));`).other).toBe(true);
    expect(importsOf(`export { SyncFolderPickerModal } from "./SyncFolderPickerModal";`).other).toBe(true);
    expect(importsOf(`import type { SyncFolderPickerModal } from "./SyncFolderPickerModal";`)).toEqual({ names: [], other: false });
  });

  it("reads an element up to its own end (self-test)", () => {
    const text = `a <SyncFolderPickerModal listFolders={(p) => f(p, { x: 1 })} onSelect={() => {}} /> b <SyncFolderPickerModal sourceKey={k} />`;
    const found = elements(text);
    expect(found).toHaveLength(2);
    expect(found[0]).not.toContain("sourceKey");
    expect(found[1]).toContain("sourceKey");
  });
});
