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
