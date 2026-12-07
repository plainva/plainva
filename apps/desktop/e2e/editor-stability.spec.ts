/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';
import { installStabilityVault } from './fixtures/stabilityVault';

// E2E for the editor-stability plan (Gesamtplan Editor-Stabilitaet 2026-07-05):
// the editor must stay visually still — table widgets and list indents survive
// typing, the save cycle (debounced save + re-index + context updates), an
// external no-op update and a right-click on a table cell. Before the fix,
// every React render reconfigured CodeMirror; the language reset re-parsed
// only the first ~3000 characters synchronously, so everything below that
// window collapsed and was rebuilt 100–500 ms later. The fixture therefore
// puts the table/list far beyond 3000 characters.

test.beforeEach(async ({ page }) => {
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', err => console.log('PAGE ERROR:', err.message));
  await page.addInitScript(installStabilityVault);
});

/** Opens Big.md, waits for the rendered table widget and arms a mutation
 *  counter: any REMOVAL of a table-widget node from the editor DOM counts.
 *  With the session host that count must stay 0 — the old reconfigure host
 *  rebuilt the widget DOM on every React render. */
async function openBigAndArm(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Big', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Big', { exact: true }).click();

  // CodeMirror virtualizes the viewport: the table (far below the 3000-char
  // boundary) only gets DOM once we scroll to the end of the document.
  const editor = page.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 10000 });
  await editor.click();
  await page.keyboard.press('Control+End');

  const table = page.locator('.cm-md-table');
  await expect(table).toBeVisible({ timeout: 10000 });

  await page.evaluate(() => {
    const w = window as any;
    w.__removedTableNodes = 0;
    const wrap = document.querySelector('.cm-md-table-wrap') as HTMLElement;
    wrap.dataset.pvMarker = '1';
    const scroller = document.querySelector('.cm-scroller')!;
    const mo = new MutationObserver(muts => {
      for (const m of muts) {
        m.removedNodes.forEach(n => {
          const el = n as HTMLElement;
          if (el.nodeType !== 1) return;
          if (el.classList?.contains('cm-md-table-wrap') || el.querySelector?.('.cm-md-table-wrap')) {
            w.__removedTableNodes++;
          }
        });
      }
    });
    mo.observe(scroller, { childList: true, subtree: true });
  });
}

const removedTableNodes = (page: Page) => page.evaluate(() => (window as any).__removedTableNodes as number);
const markerAlive = (page: Page) =>
  page.evaluate(() => document.querySelector('[data-pv-marker="1"]') !== null);
const scrollTop = (page: Page) =>
  page.evaluate(() => (document.querySelector('.cm-scroller') as HTMLElement).scrollTop);

test('selection formatting stays inside a narrow desktop window and preserves its range', async ({ page }) => {
  const source = '# Selection\n\nSome words before the selected Zielwort';
  await page.setViewportSize({ width: 640, height: 720 });
  await page.addInitScript(raw => { (window as any).mockFs['/test-vault/Selection.md'] = raw; }, source);
  await page.goto('/');
  await page.getByText('Selection', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  await editor.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Shift+ArrowLeft');
  const toolbar = page.locator('.pv-seltoolbar');
  await expect(toolbar).toBeVisible();
  expect(await toolbar.evaluate(el => {
    const rect = el.getBoundingClientRect();
    return rect.x >= 0 && rect.right <= innerWidth && rect.y >= 0 && rect.bottom <= innerHeight
      && el.scrollWidth <= el.clientWidth;
  })).toBe(true);
  await toolbar.getByRole('button').first().click();
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Selection.md']))
    .toBe(source.replace('Zielwort', '**Zielwort**'));
});

test('live preview: [/] and [-] are boxes too - in progress completes on a click, cancelled reopens (E12)', async ({ page }) => {
  const source = '# States\n\n- [ ] open one\n- [/] being worked on\n- [-] dropped\n\nEnd\n';
  await page.addInitScript(raw => { (window as any).mockFs['/test-vault/States.md'] = raw; }, source);
  await page.goto('/');
  await page.getByText('States', { exact: true }).click();
  const boxes = page.locator('input.cm-md-task');
  await expect(boxes).toHaveCount(3);
  const progress = page.locator('input.cm-md-task[data-task-state="progress"]');
  const cancelled = page.locator('input.cm-md-task[data-task-state="cancelled"]');
  // The native dash for "in progress"; a closed, muted line for "cancelled".
  expect(await progress.evaluate((el: HTMLInputElement) => el.indeterminate)).toBe(true);
  expect(await cancelled.evaluate((el: HTMLInputElement) => el.checked)).toBe(true);
  await expect(page.locator('.cm-content .cm-md-task-done')).toHaveText(['dropped']);
  // The marker itself is not shown while the caret is elsewhere.
  await expect(page.locator('.cm-content .cm-line', { hasText: 'being worked on' })).not.toContainText('[/]');

  const saved = () => page.evaluate(() => (window as any).mockFs['/test-vault/States.md'] as string);
  await progress.click();
  await expect.poll(saved).toContain('- [x] being worked on');
  await cancelled.click();
  await expect.poll(saved).toContain('- [ ] dropped');
  // Nothing else moved: the open task is still the first box and still open.
  expect(await saved()).toContain('- [ ] open one');
});

test('live Tasks checkbox supports keyboard completion and one-step undo', async ({ page }) => {
  const source = '# Keyboard\n\n- [ ] Weekly review 🆔 keyboard-1 🔁 every week 📅 2026-09-14\n\nEnd\n';
  await page.addInitScript(raw => { (window as any).mockFs['/test-vault/Keyboard.md'] = raw; }, source);
  await page.goto('/');
  await page.getByText('Keyboard', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  const checkbox = page.locator('input.cm-md-task');
  await expect(checkbox).toHaveCount(1);
  await checkbox.focus();
  await page.keyboard.press('Space');
  const saved = () => page.evaluate(() => (window as any).mockFs['/test-vault/Keyboard.md'] as string);
  await expect.poll(saved).toContain('📅 2026-09-21');
  await expect.poll(saved).toContain('- [x] Weekly review');
  expect((await saved()).match(/🆔 /g)).toHaveLength(2);
  await editor.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(saved).toBe(source);
  await editor.click();
  await page.keyboard.press('Control+Home');
  await expect(checkbox).toHaveCount(1);
  await checkbox.click();
  await expect.poll(saved).toContain('📅 2026-09-21');
  expect((await saved()).match(/🆔 /g)).toHaveLength(2);
});

test('live mode renders KaTeX + mermaid in place; clicking flips to source (Nachfass P3.4)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Math', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Math', { exact: true }).click();

  const editor = page.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 10000 });

  // Real KaTeX renders the inline formula and the $$ block (2 widgets); the
  // lazy chunks may take a moment on a cold dev server.
  await expect(page.locator('.pv-math-widget .katex')).toHaveCount(2, { timeout: 20000 });
  // Real mermaid renders the fence into an SVG.
  const mermaid = page.locator('.pv-mermaid-live');
  await expect(mermaid.locator('svg')).toBeVisible({ timeout: 30000 });
  // The raw fence marker is hidden while rendered.
  await expect(editor).not.toContainText('```mermaid');

  // Clicking the diagram puts the caret inside the fence -> raw source shows.
  await mermaid.click();
  await expect(editor).toContainText('```mermaid');
  await expect(page.locator('.pv-mermaid-live')).toHaveCount(0);
});

// Finding 2026-10-25: a mermaid fence inside a callout stayed source in the
// live preview (every line of it starts with the quote's `>`); the reading
// view drew it. Both draw it now, and the diagram keeps the callout's card.
test('a mermaid fence in a callout is drawn in the live preview and in read mode', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Callout', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Callout', { exact: true }).click();

  const editor = page.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 10000 });
  const live = page.locator('.pv-mermaid-live');
  await expect(live.locator('svg')).toBeVisible({ timeout: 30000 });
  await expect(live).toHaveClass(/cm-callout/);
  await expect(editor).not.toContainText('```mermaid');

  await page.locator('[data-tip="Lesemodus"], [data-tip="Read Mode"]').first().click();
  const reader = page.locator('.markdown-reader').first();
  // The diagram's own svg, not the callout's icon.
  await expect(reader.locator('.pv-reader-callout svg[aria-roledescription]').first()).toBeVisible({ timeout: 30000 });
});

test('typing + save cycle far below the init-parse window keeps the view still', async ({ page }) => {
  await openBigAndArm(page);

  // Caret onto the trailing END line (below the >3000-char boundary, next to
  // table and list) and type — every keystroke used to trigger a reconfigure.
  const editor = page.locator('.cm-content').first();
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' still', { delay: 40 });

  // Let the full save pipeline run: 1 s save debounce + re-index +
  // triggerFileTreeUpdate + isSaving toggles + 150 ms content sync.
  await page.waitForTimeout(2600);

  expect(await removedTableNodes(page)).toBe(0);
  expect(await markerAlive(page)).toBe(true);

  // The list indent decorations must be in place the whole time (same values
  // the smoke suite asserts: (depth + 0.5) * 1.5em at 16px).
  const topLine = page.locator('.cm-line').filter({ hasText: 'oben' }).first();
  const nestedLine = page.locator('.cm-line').filter({ hasText: 'verschachtelt' }).first();
  await expect(topLine).toHaveCSS('padding-left', '36px');
  await expect(nestedLine).toHaveCSS('padding-left', '60px');
});

test('a file from a classic Mac shows its lines; the first save turns its line ends and says so once', async ({ page }) => {
  // Every line ends in a carriage return of its own. The editor has always
  // split there; the save wrote "\n" over every line end without a word.
  const source = ['# Classic', '', 'First line', 'Second line', ''].join('\r');
  await page.addInitScript(raw => { (window as any).mockFs['/test-vault/Classic.md'] = raw; }, source);
  await page.goto('/');
  await page.getByText('Classic', { exact: true }).click();
  const editor = page.locator('.cm-content').first();
  // Two lines, not one long one.
  await expect(editor.locator('.cm-line', { hasText: 'First line' })).toHaveText('First line');
  await expect(editor.locator('.cm-line', { hasText: 'Second line' })).toHaveText('Second line');
  const saved = () => page.evaluate(() => (window as any).mockFs['/test-vault/Classic.md'] as string);
  expect(await saved()).toBe(source);

  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('Third line');
  await expect.poll(saved).toBe('# Classic\n\nFirst line\nSecond line\nThird line');
  // One notice: the file's name and the line end it has now.
  const notice = page.locator('.pv-toast--info', { hasText: 'Classic.md' });
  await expect(notice).toHaveCount(1);
  await expect(notice).toContainText('LF');

  // The next save meets a file with "\n": nothing is turned, nothing is said
  // again. (The first notice may have gone by now; a second one must not come.)
  await page.keyboard.type('!');
  await expect.poll(saved).toBe('# Classic\n\nFirst line\nSecond line\nThird line!');
  await page.waitForTimeout(900);
  expect(await page.locator('.pv-toast--info', { hasText: 'Classic.md' }).count()).toBeLessThanOrEqual(1);
});

test('an identical external update is a complete no-op', async ({ page }) => {
  await openBigAndArm(page);

  const before = await scrollTop(page);
  // The watcher/sync path fires this event; the file content is unchanged, so
  // the editor must not dispatch anything (minimalDocChange returns null).
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Big.md' } }));
  });
  await page.waitForTimeout(400);

  expect(await removedTableNodes(page)).toBe(0);
  expect(await markerAlive(page)).toBe(true);
  expect(await scrollTop(page)).toBe(before);
});

test('inactive headings sit flush; links unfold under the keyboard caret (2026-07-06)', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Links', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Links', { exact: true }).click();

  const editor = page.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 10000 });

  // Park the caret on the trailing ENDE line — heading + link line inactive.
  await page.locator('.cm-line').filter({ hasText: 'ENDE' }).first().click();

  // The "# " mark is hidden INCLUDING its space: no phantom indent.
  // (textContent via evaluate — toHaveText would normalize the leading space away.)
  const heading = page.locator('.cm-line').filter({ hasText: 'Kopf' }).first();
  expect(await heading.evaluate((el) => el.textContent)).toBe('Kopf');

  // The wiki-link syntax is folded away on the inactive line.
  const linkLine = page.locator('.cm-line').filter({ hasText: 'Welcome' }).first();
  expect(await linkLine.evaluate((el) => el.textContent)).toBe('Link Welcome hier.');

  // Caret to the START of the link line, then arrow INTO the link — a
  // selection change WITHOUT a line change. The old plugin only rebuilt on
  // line changes, so the raw syntax never appeared under the keyboard caret.
  await linkLine.click({ position: { x: 2, y: 4 } });
  await page.keyboard.press('Home');
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  expect(await linkLine.evaluate((el) => el.textContent)).toBe('Link [[Welcome]] hier.');

  // Leaving the link (End of line, past the trailing text) folds it again.
  await page.keyboard.press('End');
  expect(await linkLine.evaluate((el) => el.textContent)).toBe('Link Welcome hier.');
});

test('block menu opened near the bottom edge stays fully on screen', async ({ page }) => {
  await openBigAndArm(page);

  // The block handle dispatches exactly this event; y sits at the very
  // bottom, where the old fixed "innerHeight - 380" clamp cut the menu off.
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-open-block-menu', {
      detail: { from: 0, x: 200, y: window.innerHeight - 30 },
    }));
  });

  const menu = page.getByRole('menu', { name: /Block actions|Block-Aktionen/ });
  await expect(menu).toBeVisible();
  const box = (await menu.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
  // The last (danger) item is actually reachable.
  await expect(menu.getByRole('menuitem', { name: /Delete block|Block löschen/ })).toBeVisible();
});

test('right-click on a table cell opens the menu without moving the view', async ({ page }) => {
  await openBigAndArm(page);

  const cell = page.locator('.cm-md-table td').first();
  await cell.scrollIntoViewIfNeeded();
  const before = await scrollTop(page);

  await cell.click({ button: 'right' });
  // The table context menu opens (Editor.tsx listens for the widget's event).
  await expect(page.getByText(/Zeile oberhalb einfügen|Insert row above/).first()).toBeVisible();

  // Opening the menu re-renders the Editor component — the session host must
  // keep the widget DOM and the scroll position untouched.
  const after = await scrollTop(page);
  expect(Math.abs(after - before)).toBeLessThanOrEqual(1);
  expect(await removedTableNodes(page)).toBe(0);
  expect(await markerAlive(page)).toBe(true);
});

/** Hold the actual native write boundary, leaving the mounted React editor,
 * its coordinator, journal and error handling in the normal application. */
async function holdBigSave(page: Page, fail = false) {
  await page.evaluate((reject) => {
    const w = window as any;
    const original = w.__TAURI_INTERNALS__.invoke;
    let held = false;
    w.__saveEntered = false;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'plugin:path|resolve_directory') return '/app-data';
      if (cmd === 'write_file_atomic' && args.relPath === 'Big.md' && !held) {
        held = true; w.__saveEntered = true;
        await new Promise<void>(resolve => { w.__releaseSave = resolve; });
        if (reject) throw new Error('held-note-write-failed');
      }
      return original(cmd, args, options);
    };
  }, fail);
}
test('a delayed save does not mark later typing as saved and the next save keeps it', async ({ page }) => {
  await openBigAndArm(page);
  await holdBigSave(page);
  await page.keyboard.type('\nFIRST_PENDING');
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).__saveEntered)).toBe(true);
  await page.keyboard.type('\nNEWER_PENDING');
  await page.waitForTimeout(1400);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Big.md'])).not.toContain('FIRST_PENDING');
  await page.evaluate(() => (window as any).__releaseSave());
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Big.md'])).toContain('NEWER_PENDING');
  await expect(page.locator('.cm-content').first()).toContainText('NEWER_PENDING');
});

test('a failed old save does not alter the next mounted note or its save status', async ({ page }) => {
  await openBigAndArm(page);
  await holdBigSave(page, true);
  await page.keyboard.type('\nOLD_NOTE_DRAFT');
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).__saveEntered)).toBe(true);
  await page.getByText('Welcome', { exact: true }).first().click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toContainText('Welcome to the mock vault!');
  await editor.click(); await page.keyboard.press('Control+End'); await page.keyboard.type('\nNEW_NOTE_INPUT');
  await page.evaluate(() => (window as any).__releaseSave());
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Welcome.md'])).toContain('NEW_NOTE_INPUT');
  await expect(editor).toContainText('NEW_NOTE_INPUT');
  await expect(editor).not.toContainText('OLD_NOTE_DRAFT');
  // The original note was either retried successfully on close or its own
  // session journal retains it; it never lands in the newly opened note.
  await expect.poll(() => page.evaluate(() => Object.values((window as any).mockFs).some(
    (value: any) => typeof value === 'string' && value.includes('OLD_NOTE_DRAFT')))).toBe(true);
});

/**
 * The draft journal keeps continuous typing (stability plan R6): typing that
 * never pauses, an app that ends before any save landed — the next start
 * offers the text. Until 2026-11-11 the desktop's snapshot waited for a 400-ms
 * pause and the note's save for a 1-s one: the moment the typing stopped,
 * neither had happened, and an end of the app right then lost all of it.
 * The "end" is a reload with the note's own write held forever; what the
 * journal wrote under the app's data survives it, as files on a disk would.
 */
test('typing that never pauses survives the app ending before its save: the next start offers it', async ({ page }) => {
  // Two starts of the app and 2.4 s of typing.
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const w = window as any;
    const original = w.__TAURI_INTERNALS__.invoke;
    const kept = sessionStorage.getItem('plainva-e2e-drafts');
    if (kept) Object.assign(w.mockFs, JSON.parse(kept));
    const firstRun = !sessionStorage.getItem('plainva-e2e-ended');
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'plugin:path|resolve_directory') return '/app-data';
      // The first run never gets its note written: the app ends first.
      if (firstRun && cmd === 'write_file_atomic' && args.relPath === 'Big.md') return new Promise(() => {});
      return original(cmd, args, options);
    };
  });
  await openBigAndArm(page);
  // A key every 60 ms for 2.4 s: never a pause of 400 ms.
  await page.keyboard.type('\nNEVER_PAUSED_TYPING_KEPT_BY_THE_JOURNAL', { delay: 60 });
  // The app ends right now, the moment the typing stops.
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    const drafts = Object.fromEntries(Object.entries(fs).filter(([path]) => path.startsWith('/app-data/drafts')));
    sessionStorage.setItem('plainva-e2e-drafts', JSON.stringify(drafts));
    sessionStorage.setItem('plainva-e2e-ended', '1');
  });
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Big.md'])).not.toContain('NEVER_PAUSED');
  await page.reload();
  // The tab of the note comes back with the window; the tree's entry opens it either way.
  const inTree = page.getByTestId('file-tree').getByText('Big', { exact: true });
  await expect(inTree).toBeVisible({ timeout: 10000 });
  await inTree.click();
  const restore = page.getByRole('button', { name: 'Restore draft' });
  await expect(restore).toBeVisible({ timeout: 10000 });
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('draft-after-end-desktop.png') });
  await restore.click();
  // At most the last 400 ms of the typing may be missing.
  await expect(page.locator('.cm-content').first()).toContainText('NEVER_PAUSED_TYPING_KEPT_BY_THE');
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Big.md']), { timeout: 10000 }).toContain('NEVER_PAUSED_TYPING_KEPT_BY_THE');
});

/**
 * Typing, then a change from outside while the save waits: the existing
 * resolution still appears (stability plan R6, the save step both shells
 * share). The disk changes another line; the editor's text and the other
 * program's both end up in the file.
 */
test('typing, then a change from outside: both are in the file after the save', async ({ page }) => {
  await openBigAndArm(page);
  await page.keyboard.type('\nTYPED_HERE');
  // Another program changes the first line before the save comes.
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Big.md'] = String(fs['/test-vault/Big.md']).replace('# Big', '# Big CHANGED_OUTSIDE');
  });
  await page.keyboard.press('Control+s');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Big.md']), { timeout: 10000 }).toContain('TYPED_HERE');
  const disk = await page.evaluate(() => String((window as any).mockFs['/test-vault/Big.md']));
  expect(disk).toContain('CHANGED_OUTSIDE');
  expect(disk).toContain('TYPED_HERE');
});
