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

function using(plugin: string): string[] {
  const out: string[] = [];
  for (const file of sources(SRC)) {
    if (readFileSync(file, "utf8").includes(`"${plugin}"`) || readFileSync(file, "utf8").includes(`'${plugin}'`)) {
      out.push(relative(SRC, file).replace(/\\/g, "/"));
    }
  }
  return out.sort();
}

describe("the vault's files are reached through its canonical root only", () => {
  it("names every file that uses the fs plugin, and no file it does not use", () => {
    expect.hasAssertions();
    expect(using("@tauri-apps/plugin-fs")).toEqual(Object.keys(FS_ALLOWED).sort());
  });

  it("names every file that uses the opener plugin, and no file it does not use", () => {
    expect.hasAssertions();
    expect(using("@tauri-apps/plugin-opener")).toEqual(Object.keys(OPENER_ALLOWED).sort());
  });

  it("the vault adapter uses the fs plugin for its root folder only", () => {
    expect.hasAssertions();
    const text = readFileSync(join(SRC, "adapters/TauriVaultAdapter.ts"), "utf8");
    const imported = /import \{([^}]*)\} from "@tauri-apps\/plugin-fs"/.exec(text);
    expect(imported?.[1].split(",").map((name) => name.trim()).filter(Boolean).sort()).toEqual(["exists", "mkdir", "stat"]);
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/ \/\/ .*$/gm, "");
    const calls = [...code.matchAll(/(?<!async )(?<![.\w])(exists|mkdir|stat)\(([^)]*)\)/g)].map((m) => `${m[1]}(${m[2]})`);
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) expect(call, call).toMatch(/^(exists|mkdir|stat)\(this\.rootPath(, \{ recursive: true \})?\)$/);
  });

  it("nothing hands a path the web view built to the trash", () => {
    expect.hasAssertions();
    for (const file of sources(SRC)) {
      expect(readFileSync(file, "utf8"), relative(SRC, file)).not.toMatch(/["']move_to_trash["']/);
    }
  });
});
