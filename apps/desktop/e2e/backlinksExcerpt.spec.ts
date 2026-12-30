/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installMenuVault } from './fixtures/menuVault';

/**
 * A backlink's place with its surroundings (issue #239), in Chromium and,
 * through playwright.webkit.config.ts, in WebKit: under the linking note the
 * place shows the line before, its own line with the link marked, and the
 * line after — plain text, nothing of the note changed.
 */
const ALPHA = [
  '---',
  'status: active',
  '---',
  '# Alpha',
  '',
  'We met on Monday about the launch.',
  'The plan lives in [[Welcome|the welcome note]] for now.',
  'It ships next week.',
  '',
  'Unrelated closing line.',
  '',
].join('\n');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installMenuVault);
  await page.addInitScript((alpha) => {
    (window as any).mockFs['/test-vault/Projekte/Alpha.md'] = alpha;
    (window as any).mockBacklinks = [{
      source_path: 'Projekte/Alpha.md', source_title: 'Alpha', source_mtime: 1750000000000,
      target_path: 'Welcome', link_type: 'wikilink', anchor: null, line_number: 7, property_key: null,
    }];
  }, ALPHA);
  await page.setViewportSize({ width: 1400, height: 900 });
});

test('a backlink shows the line before and after its place, the link marked, the note unchanged', async ({ page }) => {
  await page.goto('/');
  const entry = page.getByTestId('file-tree').getByText('Welcome', { exact: true });
  await expect(entry).toBeVisible({ timeout: 20000 });
  await entry.click();
  await expect(page.locator('.cm-content').getByText('Hello.')).toBeVisible();

  // The section stands folded in the right column; its head names the count.
  const head = page.getByRole('button', { name: /^Backlinks\s*1$/ });
  await expect(head).toBeVisible({ timeout: 15000 });
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
  const place = page.getByTestId('backlink-place');
  await expect(place).toHaveCount(1, { timeout: 15000 });
  await expect(place).toContainText('Alpha');
  const lines = place.getByTestId('backlink-excerpt-line');
  await expect(lines).toHaveText([
    'We met on Monday about the launch.',
    'The plan lives in [[Welcome|the welcome note]] for now.',
    'It ships next week.',
  ]);
  await expect(lines.nth(1)).toHaveAttribute('data-own', 'true');
  await expect(place.getByTestId('backlink-mark')).toHaveText(['[[Welcome|the welcome note]]']);
  // The mark is drawn in the link colour, not in the muted text around it.
  const [mark, text] = await place.evaluate((el) => {
    const m = el.querySelector('[data-testid="backlink-mark"]')!;
    return [getComputedStyle(m).color, getComputedStyle(m.parentElement!).color];
  });
  expect(mark).not.toBe(text);
  // Nothing of the linking note was written.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'])).toBe(ALPHA);
});
