import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Every access to vault content on the desktop goes through the registered, canonical root (`checked_fs.rs`, wrapped
 * in `adapters/checkedFilesystem.ts`), never through an absolute path built in the web view. Windows reads a path
 * that is not verbatim by its own rules: a name that ends in a dot or a space names its neighbour without them, and
 * a read, a write, a rename, a removal or the trash reached `a.md` for `a.md.` (proof on windows-latest).
 * The opener (open, reveal) goes through the Windows Shell, which reads names the same way; only
 * `services/vaultOpener.ts` hands it a vault path, and it refuses such a name first.
 *
 * So the fs and opener plugins are used only by the files named here, each with what it reaches and why that is no
 * vault content. A new use names itself here or goes through the vault adapter.
 */
const SRC = resolve(__dirname);

const FS_ALLOWED: Record<string, string> = {
  "adapters/TauriVaultAdapter.ts": "the vault folder itself (exists, mkdir, stat of this.rootPath), before a root id exists; held below",
  "components/Editor.tsx": "a picture outside the vault, by its absolute path, and the file dialog's pick for an inserted image; inside the vault the read goes through the adapter",
  "components/ContextMenuHost.tsx": "\"Save image as\": the save dialog's target",
  "components/graph/VaultGraphView.tsx": "the graph export: the save dialog's target",
  "components/import/ImportWizardModal.tsx": "the import source the person picked (read only); what is imported is written through the adapter",
  "components/mail/MailDraftModal.tsx": "a mail attachment the file dialog picked (read only)",
  "components/security/SecuritySharingPage.tsx": "recovery files: read from and written to the dialog's pick",
  "components/security/WorkspaceSetupWizard.tsx": "the recovery package: the save dialog's target",
  "components/SettingsModal.tsx": "exports to the save dialog's target, and the backup destination folder",
  "components/SplashScreen.tsx": "whether a recent vault's folder still exists, before it is opened",
  "services/ai/desktopAi.ts": "the assistant's own files in the app's data folder",
  "services/ai/skillImport.ts": "a skill package the person picked (read only)",
  "services/clientVault.ts": "a fixed file under .plainva (no name from the vault)",
  "services/commentFaults.ts": "the diagnostics export: the save dialog's target",
  "services/commentOperationJournal.ts": "the comment journal in the app's data folder",
  "services/commentOperationLegacy.ts": "the former comment journal in the app's data folder",
  "services/draftJournal.ts": "the draft journal in the app's data folder",
  "services/exportBase.ts": "a database export: the save dialog's target",
  "services/exportNote.ts": "a note export: the save dialog's target",
  "services/importArchive.ts": "an archive to import and its temporary extraction (read only), outside the vault",
  "services/indexDatabase.ts": "the index database in the app's data folder, and the former .plainva/vault.db (a fixed name)",
  "services/newVaultFolderDisk.ts": "a new vault's folder, before it is a vault",
  "services/okfJournal.ts": "the journal in the app's data folder",
  "services/tourVault.ts": "whether the tour vault's folder exists, before it is opened",
  "services/vaultForget.ts": "a forgotten vault's set-aside index files (fixed names)",
  "services/vaultTemplates/index.ts": "the bundled vault templates (read only)",
  "services/vaultZipBackup.ts": "the backup destination folder (outside the vault); the archive itself is made natively from the canonical root",
};

const OPENER_ALLOWED: Record<string, string> = {
  "services/vaultOpener.ts": "the one place that opens or reveals a vault item; it refuses a name the Shell reads as another item",
  "services/openExternal.ts": "web links (openUrl), no file",
  "components/SettingsModal.tsx": "the backup destination folder, outside the vault",
};

function* sources(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "node_modules" && name !== "e2e") yield* sources(path);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !/\.d\.ts$/.test(name)) yield path;
  }
}

/** Every source file of the desktop's web view, by its path under `src/`. */
function tree(): Map<string, string> {
  const files = new Map<string, string>();
  for (const file of sources(SRC)) files.set(relative(SRC, file).replace(/\\/g, "/"), readFileSync(file, "utf8"));
  return files;
}

const ADAPTER = "adapters/TauriVaultAdapter.ts";
const ROOT_ONLY = ["exists", "mkdir", "stat"];

function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/ \/\/ .*$/gm, "");
}

/**
 * What breaks the rule, file by file: a use of a plugin by a file not named above; a call of a plugin command by
 * its name (`invoke("plugin:fs|…")`), which no import shows; a re-export of a plugin, which would hand it on to
 * any file; in the vault adapter, anything of the fs plugin but `exists`, `mkdir` and `stat` of its root folder —
 * every import line, a namespace import and a dynamic import included; and a path built in the web view handed
 * to the trash. Pure over the sources, so the forms a review found are held below as fixed cases.
 */
function findings(files: ReadonlyMap<string, string>): string[] {
  const out: string[] = [];
  for (const [file, text] of files) {
    for (const [plugin, allowed] of [["@tauri-apps/plugin-fs", FS_ALLOWED], ["@tauri-apps/plugin-opener", OPENER_ALLOWED]] as const) {
      if ((text.includes(`"${plugin}"`) || text.includes(`'${plugin}'`)) && !(file in allowed)) out.push(`${file}: uses ${plugin} and is not named`);
      if (new RegExp(`export\\s*(?:\\*|\\{[^}]*\\}|\\*\\s*as\\s+\\w+)\\s*from\\s*["']${plugin}["']`).test(text)) out.push(`${file}: re-exports ${plugin}`);
    }
    for (const plugin of ["fs", "opener"]) if (new RegExp(`["'\`]plugin:${plugin}\\|`).test(text)) out.push(`${file}: calls plugin:${plugin} by name`);
    if (/["']move_to_trash["']/.test(text)) out.push(`${file}: hands a web-view path to the trash`);
  }
  const adapter = withoutComments(files.get(ADAPTER) ?? "");
  const imports = [...adapter.matchAll(/import\s+([^;]*?)\s+from\s*["']@tauri-apps\/plugin-fs["']/g)].map((m) => m[1]!.trim());
  const named: string[] = [];
  for (const clause of imports) {
    const braces = /^\{([^}]*)\}$/.exec(clause);
    if (!braces) out.push(`${ADAPTER}: imports the fs plugin as ${clause}`);
    else named.push(...braces[1]!.split(",").map((name) => name.trim()).filter(Boolean));
  }
  for (const name of named) if (!ROOT_ONLY.includes(name)) out.push(`${ADAPTER}: imports ${name} of the fs plugin`);
  if (/import\s*\(\s*["']@tauri-apps\/plugin-fs["']\s*\)/.test(adapter)) out.push(`${ADAPTER}: imports the fs plugin at run time`);
  const calls = [...adapter.matchAll(/(?<!async )(?<![.\w])(exists|mkdir|stat)\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
  for (const call of calls) if (!/^(exists|mkdir|stat)\(this\.rootPath(, \{ recursive: true \})?\)$/.test(call)) out.push(`${ADAPTER}: ${call}`);
  return out;
}

function using(files: ReadonlyMap<string, string>, plugin: string): string[] {
  return [...files].filter(([, text]) => text.includes(`"${plugin}"`) || text.includes(`'${plugin}'`)).map(([file]) => file).sort();
}

/** The sources with one change: `old` replaced by `next` in `file` (appended where `old` is null). */
function changed(files: ReadonlyMap<string, string>, edits: ReadonlyArray<readonly [string, string | null, string]>): Map<string, string> {
  const next = new Map(files);
  for (const [file, old, text] of edits) {
    const before = next.get(file);
    if (before === undefined) throw new Error(`no source ${file}`);
    if (old === null) next.set(file, before + text);
    else {
      if (before.split(old).length !== 2) throw new Error(`the anchor in ${file} is gone: ${old}`);
      next.set(file, before.replace(old, text));
    }
  }
  return next;
}

const HARD = "      await checkedRemove(rootId, raw, recursive);\n    } catch (hardErr) {";
const IMPORT_LINE = 'import { stat, mkdir, exists } from "@tauri-apps/plugin-fs";\n';
const SYNC_IMPORT = 'import { invoke } from "@tauri-apps/api/core";\n';

describe("the vault's files are reached through its canonical root only", () => {
  const files = tree();

  it("names every file that uses the fs plugin, and no file it does not use", () => {
    expect.hasAssertions();
    expect(using(files, "@tauri-apps/plugin-fs")).toEqual(Object.keys(FS_ALLOWED).sort());
  });

  it("names every file that uses the opener plugin, and no file it does not use", () => {
    expect.hasAssertions();
    expect(using(files, "@tauri-apps/plugin-opener")).toEqual(Object.keys(OPENER_ALLOWED).sort());
  });

  it("the sources as they are break no rule, and the vault adapter uses the fs plugin for its root folder only", () => {
    expect.hasAssertions();
    expect(findings(files)).toEqual([]);
    const adapter = withoutComments(files.get(ADAPTER)!);
    expect([...adapter.matchAll(/(?<!async )(?<![.\w])(exists|mkdir|stat)\(this\.rootPath/g)].length).toBeGreaterThan(0);
  });

  // The forms an independent review of this guard tried (nine mutants; these six went unseen before), as fixed cases.
  for (const [what, edits] of [
    ["a second import line in the adapter, and remove(absPath)", [[ADAPTER, IMPORT_LINE, IMPORT_LINE + 'import { remove } from "@tauri-apps/plugin-fs";\n'], [ADAPTER, HARD, "      await remove(await this.getAbsolutePath(raw), { recursive });\n    } catch (hardErr) {"]]],
    ["a dynamic import in the adapter", [[ADAPTER, HARD, '      const { remove } = await import("@tauri-apps/plugin-fs");\n      await remove(await this.getAbsolutePath(raw), { recursive });\n    } catch (hardErr) {']]],
    ["a re-export through a named file, used elsewhere", [["services/clientVault.ts", null, 'export { remove as zzFsRemove } from "@tauri-apps/plugin-fs";\n'], ["services/syncUpload.ts", SYNC_IMPORT, SYNC_IMPORT + 'import { zzFsRemove } from "./clientVault";\nexport const zzRm = (p: string) => zzFsRemove(p);\n']]],
    ["invoke(\"plugin:fs|remove\") by name", [["services/syncUpload.ts", SYNC_IMPORT, SYNC_IMPORT + 'export const zzRm = (path: string) => invoke("plugin:fs|remove", { path });\n']]],
    ["invoke(\"plugin:opener|open_path\") by name", [["services/syncUpload.ts", SYNC_IMPORT, SYNC_IMPORT + 'export const zzOpen = (path: string) => invoke("plugin:opener|open_path", { path });\n']]],
    ["a namespace import in the adapter, and fsx.remove", [[ADAPTER, IMPORT_LINE, IMPORT_LINE + 'import * as fsx from "@tauri-apps/plugin-fs";\n'], [ADAPTER, HARD, "      await fsx.remove(await this.getAbsolutePath(raw), { recursive });\n    } catch (hardErr) {"]]],
    ["a new file that imports the fs plugin", [["services/syncUpload.ts", SYNC_IMPORT, SYNC_IMPORT + 'import { remove } from "@tauri-apps/plugin-fs";\nexport const zzRm = remove;\n']]],
    ["the adapter's stat of an item by its absolute path", [[ADAPTER, "const entryStat = await this.missingAfter(path, raw, () => checkedStat(rootId, raw));", "const entryStat = await this.missingAfter(path, raw, async () => stat(await this.getAbsolutePath(raw)));"]]],
    ["the trash by a web-view path", [["services/syncUpload.ts", SYNC_IMPORT, SYNC_IMPORT + 'export const zzRm = (path: string) => invoke("move_to_trash", { path });\n']]],
  ] as const) {
    it(`sees ${what}`, () => {
      expect.hasAssertions();
      expect(findings(changed(files, edits))).not.toEqual([]);
    });
  }
});
