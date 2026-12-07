/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';
import { installStabilityVault } from './fixtures/stabilityVault';

/**
 * An open table cell when its note changes from outside (issue 118 follow-up
 * `zelle-neuzeichnen`, 07.12.2026). The text typed into an open cell is not
 * in the note until the cell is left, so the note counts as unchanged: the
 * editor takes the outside version in ("realign", Editor.tsx
 * handleExternalUpdate → applyExternalText), the table is drawn anew, and the
 * field with what was typed went with it, silently. The real way in: the file
 * is written from outside and the watcher's `plainva-external-update` names
 * it — the event the sync and the watcher for other programs send.
 *
 * What must hold (`carryOver` in LivePreviewPlugin.ts): the same cell of the
 * table drawn now opens again with what was typed, the caret and the
 * selection, and the editing goes on; a cell changed from outside is never
 * overwritten unless the person says so (Enter); where the field cannot have
 * the focus back, what was typed is written into an unchanged cell; and
 * nothing is ever written from the positions of a table that is gone.
 */
// The desktop shell at a desktop size: the WebKit job's phone-sized window
// would put the sidebar over the note (the engine is what that job is for).
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

const NOTE = '# Cells\n\nIntro line\n\n| Ware | Preis |\n| --- | --- |\n| Brot | 3 |\n| Milch | 2 |\n\nEnde\n';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installStabilityVault);
  await page.addInitScript((raw) => { (window as any).mockFs['/test-vault/Cells.md'] = raw; }, NOTE);
});

/** The note's text as the editor holds it. */
const editorText = (page: Page) => page.evaluate(() => (document.querySelector('.cm-content') as any).cmTile.root.view.state.doc.toString() as string);

/** Opens Cells.md, opens the cell "Brot" and types into it (nothing left yet). */
async function typeIntoCell(page: Page) {
  await page.goto('/');
  await expect(page.getByText('Cells', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Cells', { exact: true }).click();
  const cell = page.locator('.cm-md-table tbody td').first();
  await expect(cell).toHaveText('Brot', { timeout: 10000 });
  await cell.click();
  const field = page.locator('textarea.cm-md-table-input');
  await expect(field).toBeFocused();
  await page.keyboard.type('Vollkornbrot');
  expect(await editorText(page)).toBe(NOTE);
  return field;
}

/** The file written from outside, and the watcher saying so. */
async function writeFromOutside(page: Page, text: string) {
  await page.evaluate((next) => {
    (window as any).mockFs['/test-vault/Cells.md'] = next;
    window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Cells.md' } }));
  }, text);
}

const row = (cell: string) => `| ${cell} | 3 |`;
const field = (page: Page) => page.locator('textarea.cm-md-table-input');

test('a change above the table from outside: the cell opens again and the editing goes on', async ({ page }) => {
  await typeIntoCell(page);
  const outside = 'Sync line from another device\n' + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page), { message: 'the outside line arrives' }).toBe(outside);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe('Vollkornbrot');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('desktop-case1-reopened.png') });
  await page.keyboard.type(' hell');
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(outside.replace(row('Brot'), row('Vollkornbrot hell')));
});

test('a change to another cell of the table from outside: both stand once the cell is left', async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE.replace('| Milch | 2 |', '| Milch | 5 |');
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page), { message: 'both changes stand' }).toBe(outside.replace(row('Brot'), row('Vollkornbrot')));
});

test('caret and selection come back where they were', async ({ page }) => {
  await typeIntoCell(page);
  await field(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await writeFromOutside(page, 'Sync line\n' + NOTE);
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([2, 5]);
});

test('two outside changes right after each other: the cell is still open, and Enter writes', async ({ page }) => {
  await typeIntoCell(page);
  const first = 'Sync line one\n' + NOTE;
  const second = 'Sync line two\n' + first;
  await writeFromOutside(page, first);
  await writeFromOutside(page, second);
  await expect.poll(() => editorText(page)).toBe(second);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(second.replace(row('Brot'), row('Vollkornbrot')));
});

test('the very cell changed from outside: the field keeps the own text, Escape keeps what came from outside', async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE.replace(row('Brot'), row('Roggenbrot'));
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe('Vollkornbrot');
  // The notice of the mockup (case 2, column C), approved 07.12.: no button.
  await expect(page.getByText('This cell was changed elsewhere. Your text is still in the field.')).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('desktop-case2-changed-elsewhere.png') });
  await page.keyboard.press('Escape');
  await expect(field(page)).toHaveCount(0);
  await page.waitForTimeout(300);
  expect(await editorText(page)).toBe(outside);
});

test('the very cell changed from outside: Enter writes the own text on purpose', async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE.replace(row('Brot'), row('Roggenbrot'));
  await writeFromOutside(page, outside);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(NOTE.replace(row('Brot'), row('Vollkornbrot')));
});

test('a table removed from outside gets nothing written from the positions it had', async ({ page }) => {
  await typeIntoCell(page);
  const outside = '# Cells\n\nIntro line\n\nThe table moved to another note.\n\nEnde\n';
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toHaveCount(0);
  // Case 3 of the mockup: what was typed stays within reach until closed.
  await expect(page.getByText('The table cell you were typing in no longer exists. Your text was not added: “Vollkornbrot”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('desktop-case3-gone.png') });
  await page.waitForTimeout(500);
  expect(await editorText(page)).toBe(outside);
});

test('a change below the table leaves the open cell open, and Enter writes it', async ({ page }) => {
  await typeIntoCell(page);
  const outside = NOTE + 'Appended from outside\n';
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(outside.replace(row('Brot'), row('Vollkornbrot')));
});

/** A platform where a field cannot take the focus without a touch (as iOS may). */
const focusDoesNotHold = (page: Page) => page.evaluate(() => { HTMLTextAreaElement.prototype.focus = function () {}; });

test('where the cell cannot have the focus back, what was typed is written into the unchanged cell', async ({ page }) => {
  await typeIntoCell(page);
  await focusDoesNotHold(page);
  const outside = 'Sync line from another device\n' + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside.replace(row('Brot'), row('Vollkornbrot')));
  await expect(field(page)).toHaveCount(0);
});

test('where the cell cannot have the focus back and was changed from outside, nothing is written over it', async ({ page }) => {
  await typeIntoCell(page);
  await focusDoesNotHold(page);
  const outside = NOTE.replace(row('Brot'), row('Roggenbrot'));
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field(page)).toHaveCount(0);
  await expect(page.getByText('A table cell you were typing in was changed elsewhere. Your text was not added: “Vollkornbrot”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('desktop-fallback-changed-elsewhere.png') });
  await page.waitForTimeout(500);
  expect(await editorText(page)).toBe(outside);
});

// Named limits (`carryOver`): the field drawn anew is a new element.
test('limit: the undo of the field starts again after the cell opened again', async ({ page }) => {
  await typeIntoCell(page);
  await writeFromOutside(page, 'Sync line\n' + NOTE);
  await expect(field(page)).toBeFocused();
  // What the field held before is not on its undo stack any more.
  await field(page).evaluate(() => document.execCommand('undo'));
  expect(await field(page).inputValue()).toBe('Vollkornbrot');
});

test('limit: a composition under way when the cell is drawn anew comes back as plain text', async ({ page }) => {
  await typeIntoCell(page);
  await field(page).evaluate((el: HTMLTextAreaElement) => {
    el.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
    el.setRangeText('か', el.value.length, el.value.length, 'end');
  });
  await writeFromOutside(page, 'Sync line\n' + NOTE);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe('Vollkornbrotか');
});

test('a note with typing not yet saved: the outside change goes beside it, the open cell stays open', async ({ page }) => {
  // The note is unsaved (its save fails here, so it stays so): an outside
  // change meets a draft that differs, the draft is kept and the other
  // version is preserved beside it ("preserve-conflict", Editor.tsx); the
  // editor's text does not change, the table is not drawn anew.
  await page.goto('/');
  await expect(page.getByText('Cells', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.getByText('Cells', { exact: true }).click();
  await expect(page.locator('.cm-md-table tbody td').first()).toHaveText('Brot', { timeout: 10000 });
  await page.evaluate(() => {
    const w = window as any;
    const invoke = w.__TAURI_INTERNALS__.invoke;
    w.__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'write_file_atomic' && String(args?.relPath ?? '').endsWith('Cells.md')) throw new Error('the disk refuses');
      return invoke(cmd, args, options);
    };
  });
  await page.locator('.cm-line', { hasText: 'Intro line' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  const draft = NOTE.replace('Intro line', 'Intro line typed');
  await expect.poll(() => editorText(page)).toBe(draft);
  const cell = page.locator('.cm-md-table tbody td').first();
  await cell.click();
  await expect(field(page)).toBeFocused();
  await page.keyboard.type('Vollkornbrot');
  await writeFromOutside(page, 'Sync line from another device\n' + NOTE);
  await page.waitForTimeout(800);
  await expect(field(page)).toBeFocused();
  expect(await field(page).inputValue()).toBe('Vollkornbrot');
  expect(await editorText(page)).toBe(draft);
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(draft.replace(row('Brot'), row('Vollkornbrot')));
});
