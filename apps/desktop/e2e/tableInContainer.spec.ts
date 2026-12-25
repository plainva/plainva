import { test, expect, type Page } from './fixtures/clockedTest';
import { installMenuVault } from './fixtures/menuVault';

// A table that stands in a quote, a callout or a list item (strand
// tabelle-im-container). What Markdown counts to the container — the `>` of
// a quote, the indentation of a list item, the marker on the table's first
// line — is never a cell: the table is drawn without it, a cell written and
// a row added through the table menu keep it before every line, byte for
// byte. Before, a quote's table stayed text, and a table behind a list marker
// showed the marker as its first head cell and left the item when written.

const NOTE = [
  '# Container',
  '',
  '> | Ware | Preis |',
  '> | --- | --- |',
  '> | Brot | 3 |',
  '',
  '> [!note] Liste',
  '> | Tag | Std |',
  '> | --- | --- |',
  '> | Mo | 8 |',
  '',
  '- Einkauf',
  '',
  '  | Laden | Weg |',
  '  | --- | --- |',
  '  | Markt | 5 |',
  '',
  '1. | Kopf | Wert |',
  '   | --- | --- |',
  '   | eins | 1 |',
  '',
  'The end.',
  '',
].join('\n');

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await page.addInitScript(installMenuVault);
  await page.addInitScript((note) => {
    (window as unknown as { mockFs: Record<string, unknown> }).mockFs['/test-vault/Container.md'] = note;
  }, NOTE);
  await page.setViewportSize({ width: 1400, height: 1000 });
});

async function openNote(page: Page) {
  await page.goto('/');
  const entry = page.getByTestId('file-tree').getByText('Container', { exact: true });
  await expect(entry).toBeVisible({ timeout: 20000 });
  await entry.click();
  await expect(page.locator('.cm-content').getByText('The end.')).toBeVisible();
  // The caret on the last line: every table shows as its widget.
  await page.locator('.cm-content').getByText('The end.').click();
}

const saved = (page: Page) => page.evaluate(() => (window as unknown as { mockFs: Record<string, string> }).mockFs['/test-vault/Container.md']);

test('a table in a quote, a callout and a list item is drawn without what belongs to its container', async ({ page }) => {
  await openNote(page);
  const tables = page.locator('.cm-content .cm-md-table');
  await expect(tables).toHaveCount(4);
  const heads = await tables.evaluateAll((els) => els.map((el) => [...el.querySelectorAll('thead th')].map((th) => th.textContent?.trim())));
  expect(heads).toEqual([['Ware', 'Preis'], ['Tag', 'Std'], ['Laden', 'Weg'], ['Kopf', 'Wert']]);
});

test('a cell written in a quote keeps the > before every line', async ({ page }) => {
  await openNote(page);
  const cell = page.locator('.cm-content .cm-md-table').first().locator('tbody td').nth(1);
  await cell.click();
  const field = cell.locator('textarea.cm-md-table-input');
  await expect(field).toBeFocused();
  await field.fill('4');
  await page.keyboard.press('Enter');
  await expect(field).toHaveCount(0);
  await expect.poll(() => saved(page), { timeout: 10000 }).toContain('> | Ware | Preis |\n> | --- | --- |\n> | Brot | 4 |\n\n> [!note]');
});

for (const [name, index, cellText, expected] of [
  ['a list item', 2, 'Markt', '- Einkauf\n\n  | Laden | Weg |\n  | --- | --- |\n  | Markt | 5 |\n  |  |  |\n\n1.'],
  ['a numbered item, the table on its marker line', 3, 'eins', '1. | Kopf | Wert |\n   | --- | --- |\n   | eins | 1 |\n   |  |  |\n\nThe end.'],
  ['a callout', 1, 'Mo', '> [!note] Liste\n> | Tag | Std |\n> | --- | --- |\n> | Mo | 8 |\n> |  |  |\n\n- Einkauf'],
] as const) {
  test(`a row added through the table menu in ${name} stays in it`, async ({ page }) => {
    await openNote(page);
    const cell = page.locator('.cm-content .cm-md-table').nth(index).locator('tbody td', { hasText: cellText });
    await cell.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^(Zeile unterhalb einfügen|Insert row below)$/ }).click();
    await expect.poll(() => saved(page), { timeout: 10000 }).toContain(expected);
  });
}

// A field carried with its table when the note changes from outside
// (`carryOver`, zelle-neuzeichnen): the cell is found again in the table
// read with its container, so the `>` stays before every line.
const editorText = (page: Page) => page.evaluate(() => (document.querySelector('.cm-content') as unknown as { cmTile: { root: { view: { state: { doc: { toString(): string } } } } } }).cmTile.root.view.state.doc.toString());

async function typeIntoQuoteCell(page: Page) {
  await openNote(page);
  const cell = page.locator('.cm-content .cm-md-table').first().locator('tbody td').first();
  await expect(cell).toHaveText('Brot');
  await cell.click();
  const field = page.locator('textarea.cm-md-table-input');
  await expect(field).toBeFocused();
  await page.keyboard.type('Vollkornbrot');
  return field;
}

async function writeFromOutside(page: Page, text: string) {
  await page.evaluate((next) => {
    (window as unknown as { mockFs: Record<string, string> }).mockFs['/test-vault/Container.md'] = next;
    window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Container.md' } }));
  }, text);
}

test('a cell in a quote, its note changed from outside: the field opens again, and Enter writes it with the > kept', async ({ page }) => {
  const field = await typeIntoQuoteCell(page);
  const outside = 'Sync line from another device\n' + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside);
  await expect(field).toBeFocused();
  expect(await field.inputValue()).toBe('Vollkornbrot');
  await page.keyboard.press('Enter');
  await expect.poll(() => editorText(page)).toBe(outside.replace('> | Brot | 3 |', '> | Vollkornbrot | 3 |'));
});

test('a cell in a quote that cannot have the focus back: what was typed is written into it, the > kept', async ({ page }) => {
  const field = await typeIntoQuoteCell(page);
  await page.evaluate(() => { HTMLTextAreaElement.prototype.focus = function () {}; });
  const outside = 'Sync line from another device\n' + NOTE;
  await writeFromOutside(page, outside);
  await expect.poll(() => editorText(page)).toBe(outside.replace('> | Brot | 3 |', '> | Vollkornbrot | 3 |'));
  await expect(field).toHaveCount(0);
});

// A table in a list item with a line right below it (strand
// tabellenende-wie-markdown, F7): a text line is one more row of the table, as
// to Markdown; a line Markdown reads as an HTML block (`<br>`) ends the table
// before it. The table is drawn, and a row added or a column deleted writes it
// as Markdown reads it, the item's indentation kept.
const FOLLOW = (below: string) => ['# Folge', '', '- Einkauf', '', '  | Laden | Weg |', '  | --- | --- |', '  | Markt | 5 |', below, '', 'The end.', ''].join('\n');

for (const [below, rows, added, deleted] of [
  ['  Notiz dazu', [['Markt', '5'], ['Notiz dazu', '']], '  | Markt | 5 |\n  |  |  |\n  Notiz dazu\n', '  | Laden |\n  | --- |\n  | Markt |\n  |  |\n  | Notiz dazu |\n\nThe end.'],
  ['  <br>', [['Markt', '5']], '  | Markt | 5 |\n  |  |  |\n  <br>\n', '  | Laden |\n  | --- |\n  | Markt |\n  |  |\n  <br>\n'],
] as const) {
  test(`a table in a list item with ${JSON.stringify(below.trim())} right below: drawn as Markdown reads it, written so`, async ({ page }) => {
    await page.addInitScript((note) => {
      (window as unknown as { mockFs: Record<string, unknown> }).mockFs['/test-vault/Folge.md'] = note;
    }, FOLLOW(below));
    await page.goto('/');
    const entry = page.getByTestId('file-tree').getByText('Folge', { exact: true });
    await expect(entry).toBeVisible({ timeout: 20000 });
    await entry.click();
    await page.locator('.cm-content').getByText('The end.').click();
    const table = page.locator('.cm-content .cm-md-table');
    await expect(table).toHaveCount(1);
    const body = await table.locator('tbody tr').evaluateAll((trs) => trs.map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent?.trim())));
    expect(body).toEqual(rows);
    const file = () => page.evaluate(() => (window as unknown as { mockFs: Record<string, string> }).mockFs['/test-vault/Folge.md']);
    await table.locator('tbody td', { hasText: 'Markt' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^(Zeile unterhalb einfügen|Insert row below)$/ }).click();
    await expect.poll(file, { timeout: 10000 }).toContain(added);
    await page.locator('.cm-content').getByText('The end.').click();
    await page.locator('.cm-content .cm-md-table tbody td', { hasText: /^5$/ }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /^(Spalte löschen|Delete column)$/ }).click();
    await expect.poll(file, { timeout: 10000 }).toContain(deleted);
  });
}
