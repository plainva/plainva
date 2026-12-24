/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';

// D1 of the data-safety plan of 2026-11-06, on the desktop: a vault on a
// share without a trash. A deletion snapshots every file that goes before it
// deletes for good; where that fails too (a full disk), it asks "Delete
// without a backup?" — "Cancel" keeps the item, only "Delete anyway" deletes.
// The mock is the backup suite's (backup.spec.ts), with a trash that refuses
// and snapshots that fail on demand.

test.beforeEach(async ({ page }) => {
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  await page.addInitScript(() => {
    (window as any).mockFs = {
      '/test-vault': { isDir: true },
      '/test-vault/.plainva': { isDir: true },
      '/test-vault/.plainva/backups': { isDir: true },
      '/test-vault/Doc.md': '# Doc\n\nThe text of the doc.',
      '/test-vault/Welcome.md': '# Hello\nWelcome to the mock vault!',
      '/test-vault/Archiv': { isDir: true },
      '/test-vault/Archiv/R-0412.md': '# R-0412',
      '/test-vault/Archiv/Scan.md': '# Scan',
    };
    // Enough other notes that deleting the folder is no "large deletion" with a prompt of its own.
    (window as any).mockFs['/test-vault/Notes'] = { isDir: true };
    for (let i = 0; i < 20; i++) (window as any).mockFs['/test-vault/Notes/N' + i + '.md'] = '# N' + i;
    // The share the vault lies on: no trash (`move_to_trash` below), and
    // while this is set, no snapshot can be written either — a full disk.
    (window as any).__backupsFail = false;
    (window as any).__zipCalls = [];
    (window as any).__zipShouldFail = false;

    (window as any).__TAURI_INTERNALS__ = {
      plugins: { path: { sep: '/' } },
      transformCallback: () => 1,
      invoke: async (cmd: string, args: any, options: any) => {
        const fs = (window as any).mockFs;

        if (cmd === 'plugin:path|normalize') {
          let p = args.path.replace(/\\/g, '/');
          while (p.includes('//')) p = p.replace('//', '/');
          return p;
        }
        if (cmd === 'plugin:path|join') {
          return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
        }
        if (cmd === 'plugin:path|resolve_directory') {
          return '/appdata';
        }

        if (cmd === 'plugin:store|load') return 1;
        // The version the marker above is compared against. Without it the
        // command falls through to `null` and every start looks like an update.
        if (cmd === 'plugin:app|version') return '9.9.9';
        if (cmd === 'plugin:store|get') {
          if (args.key === 'lastVaultPath') return ['/test-vault', true];
          if (args.key === 'recentVaults') return [['/test-vault'], true];
          if (args.key === 'autoOpenLastVault') return [true, true];
          // Stage D remounts `App` when the shown vault arrives, which is when
          // the release dialog finally gets a vault to render over. A marker
          // equal to the running version means "already seen" - this suite
          // tests the app, not its first five seconds (onboarding.spec covers
          // those on purpose).
          if (args.key === 'whatsNewSeenVersion') return ['9.9.9', true];
          if (String(args.key || '').startsWith('okfPromptDismissed_')) return [true, true];
          return [null, false];
        }
        if (cmd === 'plugin:store|set') return null;
        if (cmd === 'plugin:store|save') return null;

        // The save dialog of the vault export answers with the path a test set.
        if (cmd === 'plugin:dialog|save') {
          (window as any).__saveArgs = args;
          return (window as any).__savePath ?? null;
        }
        if (cmd === 'plugin:dialog|ask') return true;
        if (cmd === 'plugin:dialog|confirm') return true;
        if (cmd === 'plugin:dialog|message') {
          return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
        }

        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
          const q = String(args.query);
          if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
            return Object.keys(fs)
              .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p) && !p.startsWith('/test-vault/.plainva'))
              .map(p => {
                const relativePath = p.replace('/test-vault/', '');
                const isNote = /\.(md|base)$/i.test(relativePath);
                return { path: relativePath, title: relativePath.split('/').pop()!.replace(/\.md$/i, ''), mode: isNote ? 'note' : 'attachment' };
              });
          }
          return [];
        }

        if (cmd === 'create_vault_zip') {
          (window as any).__zipCalls.push(args);
          await new Promise(r => setTimeout(r, 400));
          if ((window as any).__zipShouldFail) throw new Error('Zielordner nicht erreichbar');
          return { zip_path: args.destPath, file_count: 2, total_bytes: 42, skipped: [] };
        }
        if (cmd === 'move_to_trash') {
          throw new Error('the network share has no recycle bin');
        }

        if (cmd === 'plugin:fs|exists') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          return !!fs[p];
        }
        if (cmd === 'plugin:fs|stat') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const file = fs[p];
          if (!file) throw new Error('File not found');
          // Both spellings: the backup adapter asks the file's kind before a deletion (D1).
          return { isDir: !!file.isDir, isFile: !file.isDir, isDirectory: !!file.isDir, isSymlink: false, mtime: Date.now(), size: typeof file === 'string' ? file.length : 0 };
        }
        if (cmd === 'plugin:fs|read_dir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const entries: Record<string, { name: string; isDirectory: boolean; isFile: boolean; isSymlink: boolean }> = {};
          for (const path of Object.keys(fs)) {
            if (path !== p && path.startsWith(p + '/')) {
              const relative = path.substring(p.length + 1);
              const name = relative.split('/')[0];
              if (!entries[name]) {
                const childPath = `${p}/${name}`;
                const isDir = !!fs[childPath]?.isDir;
                entries[name] = { name, isDirectory: isDir, isFile: !isDir, isSymlink: false };
              }
            }
          }
          return Object.values(entries);
        }
        if (cmd === 'plugin:fs|read_text_file' || cmd === 'plugin:fs|read_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || '');
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const content = fs[p];
          if (content === undefined || content.isDir) throw new Error('File not found');
          return Array.from(new TextEncoder().encode(content));
        }
        if (cmd === 'register_write_root') {
          // Atomic-write root handle (hardening P2): the mock id carries the path.
          return 'mock-root:' + String(args.path).replace(/\/$/, '');
        }
        if (cmd === 'write_file_atomic') {
          const root = String(args.rootId).replace(/^mock-root:/, '');
          const rel = String(args.relPath).replace(/^\/+/, '');
          if ((window as any).__backupsFail && rel.startsWith('.plainva/backups/')) throw new Error('No space left on device (os error 28)');
          const p = root ? root + '/' + rel : rel;
          // The draft journal refuses to keep anything (a full app-data disk).
          if ((window as any).__journalFails && root.includes('/drafts')) throw new Error('No space left on device (os error 28)');
          // A save that fails (a locked file), or one that takes its time.
          if ((window as any).__writeFails === p) throw new Error('Permission denied (os error 13)');
          const delay = (window as any).__writeDelayMs ?? 0;
          if (delay && !rel.startsWith('.plainva/')) await new Promise((r) => setTimeout(r, delay));
          fs[p] = args.encoding === 'base64' ? atob(String(args.contents)) : String(args.contents);
          return null;
        }
        if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || '');
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          let str: string;
          if (cmd === 'plugin:fs|write_text_file') {
            str = new TextDecoder().decode(new Uint8Array(args));
          } else {
            str = new TextDecoder().decode(new Uint8Array(args.data || args));
          }
          fs[p] = str;
          return null;
        }
        if (cmd === 'plugin:fs|remove') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          for (const key of Object.keys(fs)) {
            if (key === p || key.startsWith(p + '/')) delete fs[key];
          }
          return null;
        }
        if (cmd === 'plugin:fs|mkdir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          fs[p] = { isDir: true };
          return null;
        }
        if (cmd === 'plugin:fs|rename') {
          const oldP = args.oldPath.endsWith('/') ? args.oldPath.slice(0, -1) : args.oldPath;
          const newP = args.newPath.endsWith('/') ? args.newPath.slice(0, -1) : args.newPath;
          for (const key of Object.keys(fs)) {
            if (key === oldP || key.startsWith(oldP + '/')) {
              const target = newP + key.substring(oldP.length);
              fs[target] = fs[key];
              delete fs[key];
            }
          }
          return null;
        }
        if (cmd === 'plugin:fs|watch') return 1;
        if (cmd === 'plugin:fs|unwatch') return null;
        if (cmd === 'plugin:opener|open_path' || cmd === 'plugin:opener|open_url') return null;

        return null;
      },
    };
  });
});


const mockFile = (page: Page, path: string) =>
  page.evaluate((p) => (window as any).mockFs[p] as string | undefined, path);
const snapshotsOf = (page: Page, prefix: string) =>
  page.evaluate((p) => Object.keys((window as any).mockFs).filter((k) => k.startsWith(p)), prefix);

async function openVault(page: Page) {
  await page.goto('/');
  await expect(page.getByTestId('file-tree').getByText('Welcome', { exact: true })).toBeVisible({ timeout: 10000 });
}

async function deleteViaTree(page: Page, name: string) {
  await page.getByTestId('file-tree').getByText(name, { exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^(Löschen|Delete)$/ }).click();
  // The ordinary confirmation of a deletion comes first, as always.
  await page.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();
}

test('with the trash refused, the file is snapshotted and deleted for good — nobody is asked', async ({ page }) => {
  await openVault(page);
  await deleteViaTree(page, 'Welcome');
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
  expect(await snapshotsOf(page, '/test-vault/.plainva/backups/Welcome.md.')).toHaveLength(1);
  await expect(page.getByText(/Delete without a backup\?|Ohne Sicherung löschen\?/)).toHaveCount(0);
});

test('where the snapshot fails too, it asks; "Cancel" keeps the file, "Delete anyway" deletes it', async ({ page }, testInfo) => {
  await openVault(page);
  await page.evaluate(() => { (window as any).__backupsFail = true; });
  await deleteViaTree(page, 'Welcome');

  const question = page.getByRole('dialog').filter({ hasText: /Delete without a backup\?|Ohne Sicherung löschen\?/ });
  await expect(question).toBeVisible();
  await expect(question).toContainText('Welcome.md');
  await expect(question).toContainText(/network drive|Netzlaufwerk/);
  // Cancel is the preselected answer.
  await expect(question.getByRole('button', { name: /^(Cancel|Abbrechen)$/ })).toBeFocused();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('delete-without-backup-desktop.png') });
  await question.getByRole('button', { name: /^(Cancel|Abbrechen)$/ }).click();
  await expect(question).toHaveCount(0);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBeTruthy();

  await deleteViaTree(page, 'Welcome');
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: /^(Delete anyway|Trotzdem löschen)$/ }).click();
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
});

test('a folder names the files it could not keep', async ({ page }, testInfo) => {
  await openVault(page);
  await page.evaluate(() => { (window as any).__backupsFail = true; });
  await deleteViaTree(page, 'Archiv');

  const question = page.getByRole('dialog').filter({ hasText: /Delete without a backup\?|Ohne Sicherung löschen\?/ });
  await expect(question).toBeVisible();
  await expect(question).toContainText('Archiv/R-0412.md');
  await expect(question).toContainText('Archiv/Scan.md');
  await expect(question).toContainText(/2 of the 2 files|2 der 2 Dateien/);
  // The photo after the dialog's fade-in, not during it.
  if (process.env.PLAINVA_EVIDENCE) { await page.waitForTimeout(600); await page.screenshot({ path: testInfo.outputPath('delete-folder-without-backup-desktop.png') }); }
  await question.getByRole('button', { name: /^(Cancel|Abbrechen)$/ }).click();
  expect(await mockFile(page, '/test-vault/Archiv/Scan.md')).toBeTruthy();
});

// Issue #209, maintainer 2026-12-21 ("save first"): deleting a note in this
// window while its tab holds unsaved text saves that text first, then deletes;
// the last text is in the snapshot the deletion keeps (and the trash, where
// there is one), and the tab closes. A clean tab closes as before.
const tabLabels = (page: Page) => page.locator('.tabstrip-label').allTextContents();
const snapshotTexts = (page: Page, prefix: string) =>
  page.evaluate((p) => Object.entries((window as any).mockFs).filter(([k]) => k.startsWith(p)).map(([, v]) => String(v)), prefix);

async function typeIntoWelcome(page: Page, text: string) {
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('Welcome to the mock vault');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
  return editor;
}

test('deleting a note with unsaved text in this window saves it first: the snapshot holds the last text, and the tab closes', async ({ page }) => {
  await openVault(page);
  // Typed and deleted before the autosave can land.
  await typeIntoWelcome(page, ' ungespeichert');
  await deleteViaTree(page, 'Welcome');
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
  // The newest snapshot, the one the deletion made, holds the last text.
  const kept = await snapshotTexts(page, '/test-vault/.plainva/backups/Welcome.md.');
  expect(kept.at(-1)).toBe('# Hello\nWelcome to the mock vault! ungespeichert');
  await expect.poll(() => tabLabels(page)).not.toContain('Welcome');
  await expect(page.getByTestId('editor-vanished')).toHaveCount(0);
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
});

// The same for a folder: an open note in it with unsaved text is saved before
// the folder goes, and the deletion's snapshot of it holds the last text.
test('deleting a folder whose note holds unsaved text saves the note first: its snapshot holds the last text', async ({ page }) => {
  await openVault(page);
  const tree = page.getByTestId('file-tree');
  await tree.getByText('Archiv', { exact: true }).click();
  await tree.getByText('R-0412', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('R-0412');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' ungespeichert');
  await deleteViaTree(page, 'Archiv');
  await expect.poll(() => mockFile(page, '/test-vault/Archiv/R-0412.md')).toBeUndefined();
  const kept = await page.evaluate(() => Object.entries((window as any).mockFs)
    .filter(([k]) => k.startsWith('/test-vault/.plainva/backups/') && k.includes('R-0412.md.')).sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => String(v)));
  expect(kept.at(-1)).toBe('# R-0412 ungespeichert');
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Archiv/R-0412.md')).toBeUndefined();
});

// Point 4 of the coordinator: between the save and the deletion no second save
// may start that brings the note back — not the autosave of what is typed
// while the first save is on its way, not the tab's flush on closing, not a
// left save. Each write here takes 800 ms.
test('a slow save before the deletion, and typing on meanwhile: the note stays deleted, the snapshot holds what was saved', async ({ page }) => {
  await openVault(page);
  await typeIntoWelcome(page, ' ungespeichert');
  await page.evaluate(() => { (window as any).__writeDelayMs = 800; });
  await deleteViaTree(page, 'Welcome');
  await page.keyboard.type(' mehr');
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md'), { timeout: 10000 }).toBeUndefined();
  await page.waitForTimeout(4000);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
  expect((await snapshotTexts(page, '/test-vault/.plainva/backups/Welcome.md.')).join('\n')).toContain('ungespeichert');
});

test('when the save before the deletion fails, nothing is deleted, the tab keeps its text and the deletion says it failed', async ({ page }) => {
  await openVault(page);
  const editor = await typeIntoWelcome(page, ' ungespeichert');
  await page.evaluate(() => { (window as any).__writeFails = '/test-vault/Welcome.md'; });
  await deleteViaTree(page, 'Welcome');
  // A note goes through the cascade, which names what failed (dialogs.bulkErrorsMsg), as on the phone.
  await expect(page.getByText(/1 item\(s\) failed: Welcome|Bei 1 Element\(en\) ist ein Fehler aufgetreten: Welcome/)).toBeVisible({ timeout: 10000 });
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe('# Hello\nWelcome to the mock vault!');
  // The failed save may have kept the file as it was before its write; no
  // deletion snapshot came, and nothing holds the unsaved text but the tab.
  for (const kept of await snapshotTexts(page, '/test-vault/.plainva/backups/Welcome.md.')) expect(kept).toBe('# Hello\nWelcome to the mock vault!');
  expect(await tabLabels(page)).toContain('Welcome');
  await expect(editor).toContainText('ungespeichert');
});

/**
 * Deleted outside Plainva while the tab holds unsaved text (another app, the
 * sync of another device): the next save finds the file gone, and the tab
 * says so with its text kept.
 */
async function deleteOutside(page: Page, path: string) {
  await page.evaluate((p) => { delete (window as any).mockFs[p]; }, path);
}

// Issue #209, second review: the tab that stays after a deletion never writes
// into ANOTHER note that came to lie under the name meanwhile — not by the
// autosave while typing goes on, not by an autosave still due at the
// deletion, not by closing the tab. Only "Save here again" writes.
const FOREIGN = '# Fremd\n\nA different note under the same name.';
const besideWelcome = (page: Page) =>
  page.evaluate(() => Object.keys((window as any).mockFs).filter((k) => k.startsWith('/test-vault/') && !k.startsWith('/test-vault/.plainva/') && k.includes('Welcome') && k !== '/test-vault/Welcome.md'));

test('a kept tab of a note deleted outside never writes into a new note of the same name while typing goes on', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('Welcome to the mock vault');
  await editor.click();
  await page.keyboard.press('Control+End');
  await deleteOutside(page, '/test-vault/Welcome.md');
  await page.keyboard.type(' ungespeichert');
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });
  // Another note arrives under the name (made elsewhere, or by the sync).
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Welcome.md'] = text; }, FOREIGN);
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' weiter');
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  expect(await besideWelcome(page)).toEqual([]);
  await expect(editor).toContainText('ungespeichert weiter');
});

/** Welcome is deleted outside, typing finds it gone and the "file is gone" card shows; then another note arrives under the name. */
async function deletedWithForeignNewcomer(page: Page) {
  await openVault(page);
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('Welcome to the mock vault');
  await editor.click();
  await page.keyboard.press('Control+End');
  await deleteOutside(page, '/test-vault/Welcome.md');
  await page.keyboard.type(' ungespeichert');
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });
  // No sync runs here and the chain told nothing: removed outside Plainva (Fassung B).
  await expect(page.getByTestId('editor-vanished')).toContainText(/This file was removed outside Plainva\.|Diese Datei wurde außerhalb von Plainva entfernt\./);
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Welcome.md'] = text; }, FOREIGN);
  // Closing the tab after this writes nothing either (checked where it ends).
  return editor;
}

test('a kept tab of a deleted note takes no conflict copy of a new note that arrives under its name from elsewhere', async ({ page }) => {
  const editor = await deletedWithForeignNewcomer(page);
  // The sync, the assistant or the journal wrote it: the editor hears of it.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Welcome.md', vaultPath: '/test-vault' } })));
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  expect(await besideWelcome(page)).toEqual([]);
  await expect(editor).toContainText('ungespeichert');
  await expect(page.getByTestId('editor-vanished')).toBeVisible();
  await page.locator('.pv-tab-close').first().click();
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  expect(await besideWelcome(page)).toEqual([]);
});

// Second review of the follow-up, point 1: a new note under the name is often
// empty, and the old one was often saved empty too — word for word the same.
// Even then nothing of the kept tab goes into it. Point 2: opening the name
// brings the kept tab forward (`openInPane`), and neither typing there,
// leaving the note in that tab (`leftNoteSaves.ts`) nor closing it writes.
test('a note saved empty, deleted outside with unsaved text, then made anew empty under its name: the kept tab writes nothing into the new one', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('Welcome to the mock vault');
  await editor.click();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Delete');
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md'), { timeout: 10000 }).toBe('');
  await deleteOutside(page, '/test-vault/Welcome.md');
  await page.keyboard.type('ungespeichert');
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });

  // A new note under the name, empty as the old one was saved — then the
  // name is opened from the tree.
  const made = '';
  await page.evaluate(() => { (window as any).mockFs['/test-vault/Welcome.md'] = ''; });
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click();

  // The name brings the kept tab forward, its text and its question with it.
  expect((await tabLabels(page)).filter((label) => label === 'Welcome')).toHaveLength(1);
  await expect(page.getByTestId('editor-vanished')).toBeVisible();
  await expect(editor).toContainText('ungespeichert');
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' weiter');
  await page.waitForTimeout(2500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(made);

  // Leaving the note in that tab: no save goes on beside the pane.
  await page.getByTestId('file-tree').getByText('Doc', { exact: true }).click();
  await expect(page.locator('.cm-content').first()).toContainText('The text of the doc.');
  await page.waitForTimeout(3500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(made);
  await page.locator('.pv-tab-close').first().click();
  await page.waitForTimeout(1500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(made);
  expect(await besideWelcome(page)).toEqual([]);
});

test('closing the window writes nothing of a kept tab into a new note under its name', async ({ page }) => {
  await deletedWithForeignNewcomer(page);
  // What the window does before it goes (`beforeLeaving.ts`): every surface flushes what it owes.
  const flushed = await page.evaluate(async () => {
    const owed: Promise<unknown>[] = [];
    window.dispatchEvent(new CustomEvent('plainva-before-leaving', { detail: { waitUntil: (work: Promise<unknown>) => { owed.push(work); } } }));
    await Promise.allSettled(owed);
    return owed.length;
  });
  expect(flushed).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  expect(await besideWelcome(page)).toEqual([]);
});

test('a save of another note under the name leaves the kept tab of the deleted one asking', async ({ page }) => {
  await deletedWithForeignNewcomer(page);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-note-saved', { detail: { path: 'Welcome.md', vaultPath: '/test-vault' } })));
  await page.waitForTimeout(1000);
  await expect(page.getByTestId('editor-vanished')).toBeVisible();
});

// Issue #209, maintainer 2026-12-21 ("card with button"): where another file
// lies at the old place, the card says so and offers it instead of "Save here
// again"; the button closes the tab and opens that file, whose banner offers
// the kept text; nothing is written without the reader's click.
const OCCUPIED = /Another file now has this name\. Your unsaved changes are kept here\.|Unter diesem Namen liegt jetzt eine andere Datei\. Deine ungespeicherten Änderungen bleiben hier erhalten\./;
const tellChanged = (page: Page) =>
  page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Welcome.md', vaultPath: '/test-vault' } })));

test('"Save here again" never writes over another file that came to lie under the name: the card says so and offers it; freed again, it writes', async ({ page }) => {
  const editor = await deletedWithForeignNewcomer(page);
  const card = page.getByTestId('editor-vanished');
  // Not yet heard of: the click finds the place taken and the card says so.
  if (await page.getByTestId('editor-vanished-restore').count()) await page.getByTestId('editor-vanished-restore').click();
  await expect(card).toContainText(OCCUPIED);
  await expect(page.getByTestId('editor-vanished-open-other')).toBeVisible();
  await expect(page.getByTestId('editor-vanished-restore')).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  // The other file goes again: the card goes back to its sentence and "Save here again".
  await page.evaluate(() => { delete (window as any).mockFs['/test-vault/Welcome.md']; });
  await tellChanged(page);
  await expect(card).not.toContainText(OCCUPIED);
  await expect(card).toContainText(/This file was removed outside Plainva\.|Diese Datei wurde außerhalb von Plainva entfernt\./);
  await page.getByTestId('editor-vanished-restore').click();
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md')).toContain('ungespeichert');
  await expect(card).toHaveCount(0);
  await expect(editor).toContainText('ungespeichert');
});

test('"Open the other file" closes the kept tab and opens the file there now, which offers the kept text in its banner and stays byte for byte as it was', async ({ page }) => {
  await deletedWithForeignNewcomer(page);
  await tellChanged(page);
  await expect(page.getByTestId('editor-vanished')).toContainText(OCCUPIED);
  await page.getByTestId('editor-vanished-open-other').click();
  await expect(page.getByTestId('editor-vanished')).toHaveCount(0);
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('A different note under the same name.');
  await expect(editor).not.toContainText('ungespeichert');
  await expect(page.getByText(/Found an unsaved draft|Nicht gespeicherter Entwurf gefunden/)).toBeVisible({ timeout: 10000 });
  expect((await tabLabels(page)).filter((label) => label === 'Welcome')).toHaveLength(1);
  // Nothing of the closed tab waits to be saved at the path — no flush on
  // closing, no save tried again beside the pane (leftNoteSaves.ts) — and
  // after longer than its first tries take, the file is still as it was.
  expect(await page.evaluate(async () => {
    const { hasLeftNoteSave } = await import('/src/services/leftNoteSaves.ts');
    const { pendingWritePaths } = await import('/src/services/pendingWrites.ts');
    return hasLeftNoteSave('/test-vault', 'Welcome.md') || pendingWritePaths('/test-vault').includes('Welcome.md');
  })).toBe(false);
  await page.waitForTimeout(5000);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
  expect(await besideWelcome(page)).toEqual([]);
});

test('"Open the other file" keeps the tab when the draft journal cannot hold the text, and says so', async ({ page }) => {
  const editor = await deletedWithForeignNewcomer(page);
  await tellChanged(page);
  await expect(page.getByTestId('editor-vanished')).toContainText(OCCUPIED);
  await page.evaluate(() => { (window as any).__journalFails = true; });
  await page.getByTestId('editor-vanished-open-other').click();
  await expect(page.getByText(/^(Your changes could not be kept as a draft\. The note stays open\.|Deine Änderungen konnten nicht als Entwurf abgelegt werden\. Die Notiz bleibt geöffnet\.)$/)).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('editor-vanished')).toContainText(OCCUPIED);
  await expect(editor).toContainText('ungespeichert');
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBe(FOREIGN);
});

test('deleting a clean note closes its tab, as before', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('file-tree').getByText('Doc', { exact: true }).click();
  await expect(page.locator('.cm-content').first()).toContainText('The text of the doc.');
  await deleteViaTree(page, 'Doc');
  await expect.poll(() => mockFile(page, '/test-vault/Doc.md')).toBeUndefined();
  await expect.poll(() => tabLabels(page)).not.toContain('Doc');
  await expect(page.getByTestId('editor-vanished')).toHaveCount(0);
});

// A tab with a card no longer holds the file at its path. When the note that
// came under the name moves on, by the sync here, nothing of the kept text goes
// after it, and the card stays at the old path (first review of the deletion, F1).
test('a kept tab, a new note under the name and a sync move of it: nothing of the kept text goes into the moved note', async ({ page }) => {
  await deletedWithForeignNewcomer(page);
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Moved.md'] = fs['/test-vault/Welcome.md'];
    delete fs['/test-vault/Welcome.md'];
    window.dispatchEvent(new CustomEvent('plainva-file-moved', { detail: { from: 'Welcome.md', to: 'Moved.md', vaultPath: '/test-vault' } }));
  });
  await page.waitForTimeout(3000);
  expect(await mockFile(page, '/test-vault/Moved.md')).toBe(FOREIGN);
  expect(await mockFile(page, '/test-vault/Welcome.md')).toBeUndefined();
  await expect(page.getByTestId('editor-vanished')).toBeVisible();
  await expect(page.locator('.cm-content').first()).toContainText('ungespeichert');
});

// A tab with a card holds its text in the tab and the journal; the folder
// around it is still deleted, as on the phone (first review of the deletion, F2).
test('a folder holding a kept tab of a note deleted outside can still be deleted', async ({ page }) => {
  await openVault(page);
  const tree = page.getByTestId('file-tree');
  await tree.getByText('Archiv', { exact: true }).click();
  await tree.getByText('R-0412', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('R-0412');
  await editor.click();
  await page.keyboard.press('Control+End');
  await deleteOutside(page, '/test-vault/Archiv/R-0412.md');
  await page.keyboard.type(' ungespeichert');
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });
  await deleteViaTree(page, 'Archiv');
  await expect.poll(() => mockFile(page, '/test-vault/Archiv/Scan.md'), { timeout: 10000 }).toBeUndefined();
  await expect(page.getByText(/could not be deleted|konnte nicht gelöscht/)).toHaveCount(0);
  // Nothing was written back under the folder either.
  await page.waitForTimeout(2000);
  expect(await mockFile(page, '/test-vault/Archiv/R-0412.md')).toBeUndefined();
});

// A kept tab hears of a change to the other file under its name: nothing of
// that file comes here, not its line ends either. Freed again, "Save here
// again" writes the note as it was, with its own LF (first review of the
// deletion, F4).
test('a kept tab takes nothing of another file under its name: "Save here again" writes with the note\'s own line ends', async ({ page }) => {
  await deletedWithForeignNewcomer(page);
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Welcome.md'] = text.replace(/\n/g, '\r\n'); }, FOREIGN);
  await tellChanged(page);
  await page.waitForTimeout(1000);
  await page.evaluate(() => { delete (window as any).mockFs['/test-vault/Welcome.md']; });
  await tellChanged(page);
  await page.getByTestId('editor-vanished-restore').click();
  await expect.poll(() => mockFile(page, '/test-vault/Welcome.md')).toContain('ungespeichert');
  expect(await mockFile(page, '/test-vault/Welcome.md')).not.toContain('\r');
});
