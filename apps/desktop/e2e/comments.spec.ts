/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import { test, expect, type Page } from './fixtures/clockedTest';

/**
 * Comments and suggestions in a vault WITHOUT an encrypted workspace
 * (Nachschaerfung, N5) - the first end-to-end run the feature ever had.
 *
 * The mock file system below is the smoke spec's, byte for byte: a plain
 * vault, one note, no keyfile, no sync. Everything the column does here goes
 * through the real store: the bundle lands in `.plainva/sync/` as this
 * device's own file, a rename leaves a move marker, a second device's file
 * dropped into the folder is read on the next "changed" signal, and a broken
 * file is set aside rather than overwritten.
 *
 * Until N0 the desktop never showed the column in a plain vault at all
 * (finding 2026-09-07): the first test is that finding, turned into a guard.
 */

test.beforeEach(async ({ page }) => {
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  await page.addInitScript(() => {
    /** The version the app reports here; the seen-marker matches it. */
    (window as any).__E2E_APP_VERSION = '9.9.9';
    // Simple in-memory file system mock
    (window as any).mockFs = {
      '/test-vault': { isDir: true },
      '/test-vault/.plainva': { isDir: true },
      '/test-vault/Welcome.md': "# Hello\nWelcome to the mock vault!"
    };

    (window as any).__TAURI_INTERNALS__ = {
      plugins: {
        path: { sep: '/' }
      },
      transformCallback: (callback: any) => {
        // Return a dummy channel id
        return 1;
      },
      invoke: async (cmd: string, args: any, options: any) => {
        const fs = (window as any).mockFs;
        
        // --- PATH PLUGIN ---
        if (cmd === 'plugin:path|normalize') {
          // crude normalize mock
          let p = args.path.replace(/\\/g, '/');
          while (p.includes('//')) p = p.replace('//', '/');
          return p;
        }
        if (cmd === 'plugin:path|join') {
          return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
        }
        
        // --- STORE PLUGIN ---
        if (cmd === 'plugin:store|load') return 1;
        if (cmd === 'plugin:store|get') {
          if (args.key === 'lastVaultPath') return ["/test-vault", true];
          if (args.key === 'recentVaults') return [["/test-vault"], true];
          // The splash is the default entry since 2026-07-04 — the suite keeps
          // the old auto-open behavior via the (now opt-in) setting.
          if (args.key === 'autoOpenLastVault') return [true, true];
          // The OKF offer must not interfere with the scenarios. It is a toast
          // now rather than the dialog that used to open by itself (P4.1) —
          // `__E2E_OKF_OFFER` lets the one test that WANTS it turn it back on.
          if (String(args.key || '').startsWith('okfPromptDismissed_')) {
            return [(window as any).__E2E_OKF_OFFER ? null : true, true];
          }
          // Neither must the release dialogs: a marker equal to the running
          // version means "already seen". Both are covered on purpose in
          // onboarding.spec.ts — this suite tests the app, not its first
          // five seconds. (Before the StrictMode fix they never appeared at
          // all, which is why no mock needed this.)
          if (args.key === 'whatsNewSeenVersion') return [(window as any).__E2E_APP_VERSION, true];
          if (String(args.key || '').startsWith('backupZipEnabled_')) return [false, true];
          // Everything else comes from a real in-memory store, so a test can
          // seed a setting AND a feature can persist one. Before this the mock
          // answered every unknown key with "unset" and swallowed every write,
          // which made round-trips through the settings surface untestable.
          const store = ((window as any).__E2E_STORE_SEED ??= {});
          if (Object.prototype.hasOwnProperty.call(store, args.key)) return [store[args.key], true];
          return [null, false];
        }
        if (cmd === 'plugin:app|version') return (window as any).__E2E_APP_VERSION;
        if (cmd === 'plugin:store|set') {
          ((window as any).__E2E_STORE_SEED ??= {})[args.key] = args.value;
          return null;
        }
        if (cmd === 'plugin:store|save') return null;

        // --- DIALOG PLUGIN --- plugin-dialog v2 routes ask()/confirm() through
        // the message command and compares the pressed button label ('Yes'/'Ok').
        if (cmd === 'plugin:dialog|ask') return true;
        if (cmd === 'plugin:dialog|confirm') return true;
        if (cmd === 'plugin:dialog|message') {
          return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
        }
        
        // --- SQL PLUGIN ---
        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
           const q = String(args.query);
           // listBases(): inline `LIKE '%.base'` with no bind values — must
           // come before the generic LIKE branch (whose empty needle would
           // return EVERY file as a database).
           if (q.includes("WHERE path LIKE '%.base'")) {
             return Object.keys(fs)
               .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p) && p.endsWith('.base'))
               .map(p => ({ path: p.replace('/test-vault/', ''), title: null }));
           }
           // Wiki-link resolution needs no branch of its own: the app reads the
           // link rule's corpus (`SELECT path, title, mode FROM files WHERE
           // is_deleted …`, VaultQueryService.linkTargets) and resolves in
           // JavaScript — the rows come from the path/title/mode branch below,
           // so a link to a file of the mock vault opens it and any other
           // offers to create the note.
           // Conflict lookup of the sync-error dialog (P3.11): LIKE over paths.
           if (q.includes('WHERE path LIKE')) {
             const pattern = String(args.values?.[0] ?? '');
             const needle = pattern.replace(/%/g, '');
             return Object.keys(fs)
               .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p) && p.includes(needle))
               .map(p => ({ path: p.replace('/test-vault/', '') }));
           }
           // The tree listing and the index.md generator queries share one
           // row shape (path/title/mode) derived from the mock fs.
           if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
             const result = Object.keys(fs)
               .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p))
               .map(p => {
                 const relativePath = p.replace('/test-vault/', '');
                 const isNote = /\.(md|base)$/i.test(relativePath);
                 // Title mirrors the real indexer: basename without extension.
                 return { path: relativePath, title: relativePath.split('/').pop()!.replace(/\.md$/i, ''), mode: isNote ? 'note' : 'attachment' };
               });
             return result;
           }
           // The vault-wide search (findInVault) and the tag rename read the
           // FTS table: every note with its content, straight from the mock fs.
           if (q.includes('FROM fts_notes')) {
             return Object.keys(fs)
               .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && /\.md$/i.test(p) && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p))
               .map(p => {
                 const rel = p.replace('/test-vault/', '');
                 return { path: rel, title: rel.split('/').pop()!.replace(/\.md$/i, ''), content: typeof fs[p] === 'string' ? fs[p] : '' };
               });
           }
           return [];
        }
        
        // --- FS PLUGIN ---
        // Checked native reads use the same files as the plugin fixture.
        if (cmd === "checked_path_exists" || cmd === "checked_read_text_file" || cmd === "checked_read_dir") {
          const root = String(args.rootId).replace(/^mock-root:/, "").replace(/\/$/, "");
          const rel = String(args.relPath).replace(/^\/+/, "");
          const path = rel ? `${root}/${rel}` : root;
          const present = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|exists", { path });
          if (cmd === "checked_path_exists") return present;
          if (!present) return null;
          if (cmd === "checked_read_dir") {
            const entries = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|read_dir", { path });
            return entries.map((entry: any) => ({ name: entry.name, isDirectory: !!entry.isDirectory, isFile: entry.isFile ?? (!entry.isDirectory && !entry.isSymlink), isSymlink: !!entry.isSymlink }));
          }
          const bytes = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|read_text_file", { path });
          return typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
        }
        if (cmd === 'plugin:fs|exists') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          return !!fs[p];
        }
        if (cmd === 'plugin:fs|stat') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const file = fs[p];
          if (!file) throw new Error("File not found");
          return { isDir: !!file.isDir, isFile: !file.isDir, mtime: Date.now(), size: typeof file === 'string' ? file.length : 0 };
        }
        if (cmd === 'plugin:fs|read_dir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const entries: Record<string, {name: string, isDirectory: boolean, isFile: boolean, isSymlink: boolean}> = {};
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
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || "");
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const content = fs[p];
          if (content === undefined || content.isDir) throw new Error("File not found");
          
          return Array.from(new TextEncoder().encode(content));
        }
        if (cmd === 'register_write_root') {
          // Atomic-write root handle (hardening P2): the mock id carries the path.
          return 'mock-root:' + String(args.path).replace(/\/$/, '');
        }
        if (cmd === 'write_file_atomic') {
          const root = String(args.rootId).replace(/^mock-root:/, '');
          const rel = String(args.relPath).replace(/^\/+/, '');
          const p = root ? root + '/' + rel : rel;
          // As on a disk: the folders on the way are there afterwards. Without them a listing of the folder a file
          // was just written into found nothing — the version history never saw the snapshot it had taken a
          // moment before, which is what "is this note already kept?" asks (AI harness P5-7).
          const parts = rel.split('/');
          for (let depth = 1; depth < parts.length; depth++) {
            const dir = (root ? root + '/' : '') + parts.slice(0, depth).join('/');
            if (fs[dir] === undefined) fs[dir] = { isDir: true };
          }
          fs[p] = args.encoding === 'base64' ? atob(String(args.contents)) : String(args.contents);
          return null;
        }
        if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || "");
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
        if (cmd === 'plugin:fs|mkdir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          fs[p] = { isDir: true };
          return null;
        }
        if (cmd === 'plugin:fs|watch') return 1;
        if (cmd === 'plugin:fs|unwatch') return null;
        if (cmd === 'plugin:fs|remove' || cmd === 'move_to_trash') {
          const raw = (args?.path ?? args?.paths?.[0] ?? '') as string;
          const p = raw.endsWith('/') ? raw.slice(0, -1) : raw;
          for (const key of Object.keys(fs)) {
            if (key === p || key.startsWith(p + '/')) delete fs[key];
          }
          return null;
        }
        if (cmd === 'plugin:fs|rename') {
          const from = (args.oldPath as string).replace(/\/$/, '');
          const to = (args.newPath as string).replace(/\/$/, '');
          for (const key of Object.keys(fs)) {
            if (key === from || key.startsWith(from + '/')) {
              fs[to + key.slice(from.length)] = fs[key];
              delete fs[key];
            }
          }
          return null;
        }

        return null;
      }
    };
  });
});

/** This device's own bundle in the mock, found by its shape - the id is minted at runtime. */
const ownFile = (page: Page) => page.evaluate(() => Object.keys((window as any).mockFs).find((p) => /^\/test-vault\/\.plainva\/sync\/comments\.[^.]+\.json$/.test(p) && !p.includes('.broken-') && !p.endsWith('/comments.phone.json')) as string);

async function openWelcome(page: Page) {
  // The sideband folder exists in a real vault; the mock only knows files, and
  // a listing of a folder that "does not exist" is empty - which would hide
  // every foreign file from the store.
  await page.addInitScript(() => { (window as any).mockFs['/test-vault/.plainva/sync'] = { isDir: true }; });
  await page.goto('/');
  await expect(page.getByText('Welcome', { exact: true })).toBeVisible({ timeout: 15000 });
  await page.getByText('Welcome', { exact: true }).click();
  await expect(page.getByText('Welcome to the mock vault!')).toBeVisible();
}

async function openColumn(page: Page) {
  const toggle = page.getByTestId('editor-comments-toggle');
  await expect(toggle, 'the comments toggle exists in a plain vault (N0)').toBeVisible({ timeout: 10000 });
  const column = page.locator('aside.pv-comment-column');
  if (!(await column.isVisible())) await toggle.click();
  await expect(column).toBeVisible();
  return column;
}

/** The first remark asks once how it should be signed; the answer lands in the settings (finding 2026-09-09). */
async function answerNamePrompt(page: Page) {
  const input = page.getByPlaceholder(/^(Your name|Dein Name)$/);
  if (await input.isVisible({ timeout: 1500 }).catch(() => false)) {
    await input.fill('Marco');
    await input.press('Enter');
  }
}

async function postComment(page: Page, column: ReturnType<Page['locator']>, text: string) {
  const box = column.locator('.pv-comment-compose--new textarea');
  await box.fill(text);
  await column.locator('.pv-comment-compose--new button', { hasText: /Send|Senden/ }).click();
  await answerNamePrompt(page);
  await expect(column.locator('.pv-comment-card__body', { hasText: text })).toBeVisible();
}

test('a plain vault has the column: a comment is written, answered and resolved, and lands in this device\'s own file', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);
  await postComment(page, column, 'so far so good');

  // On disk, in the sideband folder, as ONE file for this device (N2).
  const own = await ownFile(page);
  expect(own, 'the bundle is this device\'s own file').toMatch(/comments\.[^.]+\.json$/);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), own);
  expect(Object.values(bundle.comments).map((c: any) => c.body)).toEqual(['so far so good']);
  expect(Object.values(bundle.comments).map((c: any) => c.path)).toEqual(['Welcome.md']);
  // The name the prompt took is in the bundle for the other devices; this
  // device's own card says "you" (finding 2026-09-09).
  expect(Object.values(bundle.authors).map((a: any) => a.name)).toEqual(['Marco']);
  await expect(column.locator('.pv-comment-card__name').first()).toHaveText(/^(You|Du)$/);
  // The legacy single file is never written again.
  const legacy = await page.evaluate(() => (window as any).mockFs['/test-vault/.plainva/sync/comments.json']);
  expect(legacy).toBeUndefined();

  // A reply joins the thread, resolving closes it (the card leaves the "open" filter).
  const card = column.locator('.pv-comment-card').first();
  await card.hover();
  await card.getByRole('button', { name: /Reply|Antworten/ }).click();
  const replyBox = column.locator('.pv-comment-compose textarea').last();
  await replyBox.fill('and one more thing');
  await column.locator('.pv-comment-compose button', { hasText: /Send|Senden/ }).last().click();
  await expect(column.locator('.pv-comment-card__body', { hasText: 'and one more thing' })).toBeVisible();
  await card.hover();
  await card.getByRole('button', { name: /^(Resolve|Erledigen)$/ }).first().click();
  await expect(column.locator('.pv-comment-card__body', { hasText: 'so far so good' })).toHaveCount(0);
});

test('a renamed note keeps its remarks (N1)', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);
  await postComment(page, column, 'follows the rename');

  // Rename through the tree: right-click, "Rename", type, Enter.
  await page.getByTestId('file-tree').getByText('Welcome', { exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Rename|Umbenennen/ }).click();
  const input = page.locator('form input.pv-field--compact');
  await expect(input).toBeVisible();
  await input.fill('Roadmap');
  await input.press('Enter');
  await expect(page.getByTestId('file-tree').getByText('Roadmap', { exact: true })).toBeVisible({ timeout: 10000 });

  // The marker is in the bundle, and the column of the renamed note lists the remark.
  const own = await ownFile(page);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), own);
  const moves = Object.values(bundle.moves ?? {}) as any[];
  expect(moves.map((m) => [m.from, m.to])).toEqual([['Welcome.md', 'Roadmap.md']]);
  await page.getByTestId('file-tree').getByText('Roadmap', { exact: true }).click();
  const after = await openColumn(page);
  await expect(after.locator('.pv-comment-card__body', { hasText: 'follows the rename' })).toBeVisible({ timeout: 10000 });
});

test('another device\'s file dropped into the folder is read on the next signal, and never written (N2)', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);
  await postComment(page, column, 'mine');

  const phoneFile = JSON.stringify({
    format: 'plainva-comments', version: 1, updatedAt: '2026-09-07T10:00:00Z',
    comments: { ['ab'.repeat(16)]: { commentId: 'ab'.repeat(16), path: 'Welcome.md', parentCommentId: null, resolvedCommentId: null, suggestionOutcome: null, authorDeviceId: 'phone', body: 'from the phone', anchor: null, suggestion: null, createdAt: '2026-09-07T10:00:00Z' } },
    authors: { phone: { name: 'Phone', updatedAt: '2026-09-07T10:00:00Z' } },
  });
  await page.evaluate((text) => {
    (window as any).mockFs['/test-vault/.plainva/sync/comments.phone.json'] = text;
    // What the watcher or the sync cycle would say: every note, re-read.
    window.dispatchEvent(new CustomEvent('plainva-workspace-comments-changed', { detail: { path: '*' } }));
  }, phoneFile);
  await expect(column.locator('.pv-comment-card__body', { hasText: 'from the phone' })).toBeVisible({ timeout: 10000 });
  await expect(column.locator('.pv-comment-card', { hasText: 'from the phone' })).toContainText('Phone');

  // Posting here writes only this device's file; the phone's stays byte for byte.
  await postComment(page, column, 'mine again');
  const untouched = await page.evaluate(() => (window as any).mockFs['/test-vault/.plainva/sync/comments.phone.json']);
  expect(untouched).toBe(phoneFile);
});

test('a broken own file is set aside and reported, never overwritten (N3)', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);
  await postComment(page, column, 'before the damage');
  const own = await ownFile(page);

  await page.evaluate((path) => {
    (window as any).mockFs[path] = '{ this is not json';
    window.dispatchEvent(new CustomEvent('plainva-workspace-comments-changed', { detail: { path: '*' } }));
  }, own);
  // The column explains what happened, with the reason.
  await expect(page.locator('.pv-toast, [role="status"], [role="alert"]').filter({ hasText: /could not be read|konnte nicht gelesen werden/ }).first()).toBeVisible({ timeout: 10000 });
  const files = await page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => p.includes('/.plainva/sync/comments.')));
  const aside = files.find((p) => p.includes('.broken-'));
  expect(aside, 'the broken file was set aside').toBeTruthy();
  const bytes = await page.evaluate((path) => (window as any).mockFs[path], aside!);
  expect(bytes).toBe('{ this is not json');
  // ...and this device keeps writing, into a fresh file.
  await postComment(page, column, 'after the damage');
  const fresh = await ownFile(page);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), fresh);
  expect(Object.values(bundle.comments).map((c: any) => c.body)).toEqual(['after the damage']);
});

/**
 * The band in a NARROW pane (finding 2026-09-19). It was one row built for a
 * wide window: on the phone — and in a narrow editor pane or an auxiliary
 * window here — the sentence was squeezed to a few characters and the note
 * field slid over it. The band now knows its own width: narrow, it takes two
 * rows and the short send label; wide, it is the single row it always was.
 */
test('the suggestion band wraps in a narrow pane and stays one row in a wide one', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await openWelcome(page);
  await page.getByTestId('editor-suggest-mode').click();
  const band = page.getByTestId('suggest-band');
  await expect(band).toBeVisible();
  const measure = () => band.evaluate((el) => {
    const box = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
    return {
      width: el.getBoundingClientRect().width,
      overflow: el.scrollWidth - el.clientWidth,
      text: box('.pv-suggest-band__text'),
      note: box('.pv-suggest-band__note'),
      send: box('.pv-suggest-band__send'),
      short: getComputedStyle(el.querySelector('.pv-suggest-band__short')!).display !== 'none',
      long: getComputedStyle(el.querySelector('.pv-suggest-band__long')!).display !== 'none',
    };
  });

  const wide = await measure();
  expect(wide.width).toBeGreaterThan(640);
  expect(wide.long && !wide.short, 'a wide band carries the long send label').toBe(true);
  expect(Math.abs(wide.note.top - wide.send.top), 'wide: note field and send button share the one row').toBeLessThan(12);

  await page.setViewportSize({ width: 1000, height: 900 });
  await expect.poll(async () => (await measure()).short).toBe(true);
  const narrow = await measure();
  expect(narrow.width).toBeLessThanOrEqual(640);
  expect(narrow.overflow, 'the band must not overflow sideways').toBeLessThanOrEqual(0);
  expect(narrow.text.width, 'the sentence keeps a readable column').toBeGreaterThan(140);
  expect(narrow.send.top, 'send rides on the first row').toBeLessThan(narrow.text.bottom);
  expect(narrow.note.top, 'the note field takes the second row').toBeGreaterThanOrEqual(narrow.text.bottom - 1);
  expect(narrow.long, 'a narrow band drops the long label').toBe(false);

  // Narrower still (both sidebars open in a small window leave the pane under
  // 200 px): more rows, but never an overflow and never one part over another.
  await page.setViewportSize({ width: 760, height: 900 });
  await expect.poll(async () => (await measure()).width).toBeLessThan(260);
  const tiny = await measure();
  expect(tiny.overflow).toBeLessThanOrEqual(0);
  expect(tiny.send.top).toBeGreaterThanOrEqual(tiny.text.bottom - 1);
  expect(tiny.note.top).toBeGreaterThanOrEqual(tiny.send.bottom - 1);
});

test('a suggestion round is sent from the editor, accepted in the column, and the note changes exactly once (N5)', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);

  // Suggest mode: typing changes a COPY; the band counts the changed blocks.
  await page.getByTestId('editor-suggest-mode').click();
  await expect(page.getByTestId('suggest-band')).toBeVisible();
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' plus');
  const send = page.getByTestId('suggest-send');
  await expect(send).toBeEnabled({ timeout: 10000 });
  // The file itself is untouched while the mode is on.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toBe("# Hello\nWelcome to the mock vault!");
  await send.click();
  await answerNamePrompt(page);
  await expect(page.getByTestId('suggest-band')).toHaveCount(0);

  // The round lands under "Suggestions"; accepting writes the passage.
  await page.getByTestId('comment-kind-suggestions').click();
  const card = column.locator('.pv-comment-card').first();
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.hover();
  await card.getByRole('button', { name: /^(Accept|Übernehmen)$/ }).first().click();
  await expect.poll(async () => page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md']), { timeout: 10000 }).toContain('Welcome to the mock vault! plus');

  // ...as one ordinary change: exactly one version was kept, and the
  // proposal is closed as applied in this device's own file.
  const backups = await page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => p.startsWith('/test-vault/.plainva/backups/') && p.includes('Welcome')));
  expect(backups, 'one snapshot for the one write').toHaveLength(1);
  const own = await ownFile(page);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), own);
  const records = Object.values(bundle.comments) as any[];
  expect(records.filter((r) => r.suggestion).map((r) => r.suggestion.replacement)).toEqual([expect.stringContaining('plus')]);
  expect(records.filter((r) => r.resolvedCommentId).map((r) => r.suggestionOutcome)).toEqual(['applied']);
});

async function seedProposal(page: Page, conflicting = false) {
  const column = await openColumn(page);
  await page.evaluate((conflict) => {
    const fs = (window as any).mockFs;
    const text = fs['/test-vault/Welcome.md'] as string;
    const from = text.indexOf('vault');
    const at = '2026-09-09T10:00:00.000Z';
    const proposal = { commentId: 'ab'.repeat(16), path: 'Welcome.md', parentCommentId: null, resolvedCommentId: null,
      suggestionOutcome: null, authorDeviceId: 'phone', body: 'Proposal for review',
      anchor: { markerId: '7f3a', quote: 'vault', before: text.slice(0, from), after: text.slice(from + 5), approximateOffset: from },
      suggestion: { replacement: 'garden' }, createdAt: at };
    const comments: Record<string, unknown> = { [proposal.commentId]: proposal };
    if (conflict) for (const [id, outcome] of [['ac'.repeat(16), 'applied'], ['ad'.repeat(16), 'declined']]) {
      comments[id] = { ...proposal, commentId: id, body: '', anchor: null, suggestion: null, resolvedCommentId: proposal.commentId, suggestionOutcome: outcome };
    }
    fs['/test-vault/.plainva/sync/comments.phone.json'] = JSON.stringify({ format: 'plainva-comments', version: 1,
      updatedAt: at, comments, authors: { phone: { name: 'Phone', updatedAt: at } } });
    window.dispatchEvent(new CustomEvent('plainva-workspace-comments-changed', { detail: { path: '*' } }));
  }, conflicting);
  await page.getByTestId('comment-kind-suggestions').click();
  await expect(column.getByText('Proposal for review', { exact: true })).toBeVisible();
  return column;
}

test('a failed comment update keeps the confirmed text and retries only the markers after later typing', async ({ page }) => {
  await openWelcome(page);
  const column = await seedProposal(page);
  await page.evaluate(() => {
    const w = window as any; const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__failComment = true;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'write_file_atomic' && /comments\.[^/]+\.json$/.test(args.relPath) && w.__failComment) throw new Error('comment write unavailable');
      return invoke(cmd, args, options);
    };
  });
  await column.getByRole('button', { name: /^(Accept|Übernehmen)$/ }).click();
  const pending = page.getByTestId('comment-operation-status');
  await expect(pending).toHaveAttribute('data-phase', 'markers-pending');
  await expect(page.locator('.cm-content').first()).toContainText('garden');
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Later writing.');
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('garden! Later writing.');
  await page.evaluate(() => { (window as any).__failComment = false; });
  await pending.getByRole('button', { name: /Try again|Erneut versuchen/ }).click();
  await expect(pending).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('garden! Later writing.');
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), await ownFile(page));
  const decision = (Object.values(bundle.comments) as any[]).find((c) => c.resolvedCommentId);
  expect(decision.suggestionOutcome).toBe('applied');
  expect(decision.decisionProof.operationId).toMatch(/^[a-f0-9]{32}$/);
});

test('typing while a proposal write is delayed retains both the proposal and the new input', async ({ page }) => {
  await openWelcome(page);
  const column = await seedProposal(page);
  await page.evaluate(() => {
    const w = window as any; const invoke = w.__TAURI_INTERNALS__.invoke;
    let first = true;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (first && cmd === 'write_file_atomic' && args.relPath === 'Welcome.md') {
        first = false; w.__noteWaiting = true;
        await new Promise<void>((resolve) => { w.__releaseNote = resolve; });
      }
      return invoke(cmd, args, options);
    };
  });
  await column.getByRole('button', { name: /^(Accept|Übernehmen)$/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__noteWaiting)).toBe(true);
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' Typed during the write.');
  await page.keyboard.press('Control+s');
  await page.evaluate(() => (window as any).__releaseNote());
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('garden! Typed during the write.');
  await expect(page.locator('.cm-content').first()).toContainText('garden! Typed during the write.');
  expect(await page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => p.includes('.CONFLICT-')))).toEqual([]);
});

test('a late marker failure after navigation never restores the old note over the new editor', async ({ page }) => {
  await page.addInitScript(() => { (window as any).mockFs['/test-vault/Other.md'] = '# Other\nKeep this note.'; });
  await openWelcome(page);
  const column = await seedProposal(page);
  await page.evaluate(() => {
    const w = window as any; const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'write_file_atomic' && /comments\.[^/]+\.json$/.test(args.relPath)) {
        w.__markerWaiting = true;
        await new Promise<void>((_resolve, reject) => { w.__rejectMarker = () => reject(new Error('marker write failed')); });
      }
      return invoke(cmd, args, options);
    };
  });
  await column.getByRole('button', { name: /^(Accept|Übernehmen)$/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__markerWaiting)).toBe(true);
  await page.getByText('Other', { exact: true }).first().click();
  await expect(page.locator('.cm-content').first()).toContainText('Keep this note.');
  await page.evaluate(() => (window as any).__rejectMarker());
  await expect(page.locator('.cm-content').first()).toContainText('Keep this note.');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Other.md'])).toBe('# Other\nKeep this note.');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('garden');
});

test('conflicting decisions require a comparison and an explicit current-text confirmation', async ({ page }) => {
  await openWelcome(page);
  const column = await seedProposal(page, true);
  await expect(column).toContainText(/Conflicting decisions|Widersprüchliche Entscheidungen/);
  await expect(column.getByRole('button', { name: /^(Accept|Übernehmen)$/ })).toHaveCount(0);
  await column.getByRole('button', { name: /Review decision|Entscheidung prüfen/ }).click();
  const comparison = page.getByTestId('comment-decision-review');
  await expect(comparison).toContainText('Welcome to the mock vault!');
  await comparison.getByRole('button', { name: /Confirm as applied|Als übernommen bestätigen/ }).click();
  await expect(comparison).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toBe('# Hello\nWelcome to the mock vault!');
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), await ownFile(page));
  const decision = (Object.values(bundle.comments) as any[]).find((c) => c.resolvedCommentId);
  expect(decision.decisionProof.supersedes.sort()).toEqual(['ac'.repeat(16), 'ad'.repeat(16)]);
  await page.evaluate(() => {
    const fs = (window as any).mockFs; const p = '/test-vault/.plainva/sync/comments.phone.json'; const b = JSON.parse(fs[p]);
    const id = 'ae'.repeat(16); b.comments[id] = { ...b.comments['ad'.repeat(16)], commentId: id, createdAt: '2026-09-09T11:00:00.000Z' };
    fs[p] = JSON.stringify(b);
    window.dispatchEvent(new CustomEvent('plainva-workspace-comments-changed', { detail: { path: '*' } }));
  });
  await expect(column).toContainText(/Conflicting decisions|Widersprüchliche Entscheidungen/);
});

test('a failed prepared journal prevents the note write and retries with the same identity', async ({ page }) => {
  await openWelcome(page);
  const column = await seedProposal(page);
  await page.evaluate(() => {
    const w = window as any; const invoke = w.__TAURI_INTERNALS__.invoke; w.__preparedIds = [];
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'write_file_atomic' && String(args.rootId).includes('comment-operations')) {
        const operation = JSON.parse(args.contents);
        if (operation.phase === 'prepared') {
          w.__preparedIds.push(operation.operationId);
          if (w.__preparedIds.length === 1) throw new Error('journal unavailable');
        }
      }
      return invoke(cmd, args, options);
    };
  });
  const accept = column.getByRole('button', { name: /^(Accept|Übernehmen)$/ });
  await accept.click();
  await expect.poll(() => page.evaluate(() => (window as any).__preparedIds.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toBe('# Hello\nWelcome to the mock vault!');
  await accept.click();
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('garden');
  expect(await page.evaluate(() => new Set((window as any).__preparedIds).size)).toBe(1);
});


test('a partially sent round retries the original blocks and preserves further changes to its copy', async ({ page }) => {
  await openWelcome(page);
  const column = await openColumn(page);
  await page.getByTestId('editor-suggest-mode').click();
  await expect(page.getByTestId('suggest-band')).toBeVisible();
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('End');
  await page.keyboard.type(' first');
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' second');
  await page.evaluate(() => {
    const w = window as any; const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__roundIds = []; w.__failRound = true;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'write_file_atomic' && /comments\.[^/]+\.json$/.test(args.relPath)) {
        const records = Object.values(JSON.parse(args.contents).comments) as any[];
        const proposals = records.filter((r) => r.suggestion);
        if (proposals.length >= 2) {
          w.__roundIds.push(proposals.map((r) => r.commentId).sort());
          if (w.__failRound) throw new Error('second block unavailable');
        }
      }
      return invoke(cmd, args, options);
    };
  });
  await page.getByTestId('suggest-send').click();
  await answerNamePrompt(page);
  const pending = page.getByTestId('comment-operation-status');
  await expect(pending).toHaveAttribute('data-phase', 'markers-pending');
  await expect(page.getByTestId('suggest-band')).toBeVisible();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' further unsent');
  await page.evaluate(() => { (window as any).__failRound = false; });
  await pending.getByRole('button', { name: /Try again|Erneut versuchen/ }).click();
  await expect(pending).toHaveCount(0);
  await expect(page.getByTestId('suggest-band')).toBeVisible();
  await expect(editor).toContainText('further unsent');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toBe('# Hello\nWelcome to the mock vault!');
  const ids = await page.evaluate(() => (window as any).__roundIds);
  expect(ids.length).toBeGreaterThanOrEqual(2);
  expect(ids.every((set: string[]) => JSON.stringify(set) === JSON.stringify(ids[0]))).toBe(true);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), await ownFile(page));
  expect((Object.values(bundle.comments) as any[]).filter((r) => r.suggestion)).toHaveLength(2);
});

test('a comment being written asks before another note takes its pane, and before its tab closes (data-safety D5)', async ({ page }, testInfo) => {
  await page.addInitScript(() => { (window as any).mockFs['/test-vault/Other.md'] = '# Other\nA second note.'; });
  await openWelcome(page);
  const column = await openColumn(page);
  await column.locator('.pv-comment-compose--new textarea').fill('Budget has to be settled with Anna first');

  // Another note from the file tree replaces the tab: the question comes first.
  await page.getByText('Other', { exact: true }).first().click();
  const dialog = page.getByRole('dialog').filter({ hasText: /Discard comment|Kommentar verwerfen/ });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(/Welcome/);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('comment-discard-question.png') });

  // "Keep writing": still the first note, the draft untouched.
  await dialog.getByRole('button', { name: /Keep writing|Weiter schreiben/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('Welcome to the mock vault!')).toBeVisible();
  await expect(column.locator('.pv-comment-compose--new textarea')).toHaveValue('Budget has to be settled with Anna first');

  // Closing the tab asks the same question.
  await page.keyboard.press('Control+w');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /Keep writing|Weiter schreiben/ }).click();
  await expect(page.getByText('Welcome to the mock vault!')).toBeVisible();

  // "Discard": the other note opens.
  await page.getByText('Other', { exact: true }).first().click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^(Discard|Verwerfen)$/ }).click();
  await expect(page.getByText('A second note.')).toBeVisible();
});

/**
 * "Send again" of a thread's turn answers in the thread (plan ki-erneut-senden-in-den-faden, decision "A, in den
 * Faden"): the first answer to "@AI" fails, "Send again" in the AI column answers, and the reply is posted into the
 * same thread under the assistant's name — once — while the card says so. The phone's twin:
 * apps/mobile/e2e-prod/ai-thread-send-again.spec.ts.
 */
const aiSays = (text: string) => [
  ['message_start', { type: 'message_start', message: { usage: { input_tokens: 40 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }],
  ['message_stop', { type: 'message_stop' }],
].map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');

test('"Send again" of a thread\'s answer posts it into the thread, and the card says so', async ({ page }) => {
  await page.addInitScript(({ answer }) => {
    const seed = ((window as any).__E2E_STORE_SEED ??= {});
    seed.ai = { enabled: true, providers: ['anthropic'], profiles: { balanced: { providerId: 'anthropic', model: 'm-1' } } };
    // The first request fails at the network, the second answers.
    const script: (string | null)[] = [null, answer];
    (window as any).__aiRequests = 0;
    const orig = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'ai_key_present') return true;
      if (cmd === 'ai_http') {
        (window as any).__aiRequests += 1;
        const text = script.shift();
        const send = (chunk: unknown) => args.onEvent.onmessage(chunk);
        if (!text) send({ type: 'failed', code: 'network', message: 'offline' });
        else { send({ type: 'open', status: 200 }); send({ type: 'data', text }); send({ type: 'done' }); }
        return null;
      }
      return orig(cmd, args, options);
    };
  }, { answer: aiSays('It renews every year.') });
  await openWelcome(page);
  const column = await openColumn(page);
  await postComment(page, column, '@AI does this renew?');
  // The send overview of the first send to a cloud: the user lets it go.
  const overview = page.getByRole('region', { name: /^(Send to Anthropic\?|An Anthropic senden\?)$/ });
  await overview.getByRole('button', { name: /^(Send|Senden)$/ }).click();
  // The first answer failed: nothing in the thread, and the column says why.
  // The toast says that the conversation can send it again (plan ki-erneut-senden-in-den-faden).
  await expect(page.getByText(/^(The AI could not answer\. You can send it again in the AI conversation\.|Die KI konnte nicht antworten\. Im KI-Gespräch kannst Du es erneut senden\.)$/)).toBeVisible({ timeout: 15000 });
  await expect(column.locator('.pv-comment-card__body', { hasText: 'It renews every year.' })).toHaveCount(0);

  // "Send again" in the AI column, at the failed turn.
  // The column opened with the send overview; where it did not, Ctrl+J opens it.
  const dock = page.getByTestId('ai-dock');
  if (!(await dock.isVisible())) await page.keyboard.press('Control+j');
  await dock.getByTestId('ai-notice-send-again').click();
  // Should "Send again" ask once more what goes, the user lets it go again.
  const again = overview.getByRole('button', { name: /^(Send|Senden)$/ });
  if (await again.isVisible({ timeout: 2000 }).catch(() => false)) await again.click();
  await expect(dock.getByTestId('ai-answer-card').filter({ hasText: 'It renews every year.' })).toBeVisible();
  await expect(dock.getByTestId('ai-delivery')).toHaveText(/^(Also posted to the comment thread\.|Auch in den Kommentar-Faden geschrieben\.)$/);

  // The reply stands in the thread, once, under the assistant's name — in this device's own file too.
  await expect(column.locator('.pv-comment-card__body', { hasText: 'It renews every year.' })).toHaveCount(1);
  const own = await ownFile(page);
  const bundle = await page.evaluate((path) => JSON.parse((window as any).mockFs[path]), own);
  const remarks = Object.values(bundle.comments) as any[];
  const question = remarks.find((c) => c.body === '@AI does this renew?');
  const reply = remarks.find((c) => c.body === 'It renews every year.');
  expect(reply?.parentCommentId).toBe(question?.commentId);
  expect(remarks.filter((c) => c.body === 'It renews every year.')).toHaveLength(1);
  expect(await page.evaluate(() => (window as any).__aiRequests)).toBe(2);
});
