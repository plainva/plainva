import { test, expect, testNow, type Page } from './fixtures/clockedTest';
import { installTodayVault } from './fixtures/todayVault';

/**
 * The capture line of Today keeps the focus over an entry (review of the day stream, round 1, H2 and F14). It runs in
 * Chromium (playwright.config.ts) and in WebKit (playwright.webkit.config.ts), the engine of the macOS and Linux app:
 * there a field that is disabled while it writes, or an element that is moved in the DOM, loses the focus — the next
 * entry then lost its first letters (main) or went nowhere (the first build of the day stream).
 */
async function openToday(page: Page) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(installTodayVault);
  await page.goto('/');
  await expect(page.getByTestId('file-tree').getByText('Ideas', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-today').click();
  const view = page.getByTestId('today-view');
  await expect(view).toBeVisible({ timeout: 15000 });
  return view;
}

const fileOf = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { mockFs: Record<string, string> }).mockFs[p], path);

test('two entries one after the other, minutes after Today was opened: both land whole (review of the day stream, round 1, H2 and F14)', async ({ page }) => {
  // The page on Playwright's clock from the test clock's moment (10:30), so the minutes can be moved on.
  await page.clock.install({ time: testNow() });
  const view = await openToday(page);
  await page.clock.fastForward('03:00');
  const field = view.getByTestId('today-capture-input');
  await field.focus();
  await page.keyboard.type('Erster Eintrag');
  await page.keyboard.press('Enter');
  // Typed straight on, without clicking back: the field kept the focus and loses no letter.
  await page.keyboard.type('Zweiter');
  await page.keyboard.press('Enter');
  await expect.poll(() => fileOf(page, '/test-vault/Journal/2026-11-11.md')).toMatch(/- 10:33 Erster Eintrag\n- 10:33 Zweiter\n/);
  await expect(field).toBeFocused();
  // Both stand before the line to write in, at their time.
  const list = view.getByTestId('today-stream-list-list');
  const order = await list.locator(':scope > li').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.testid === 'day-stream-now' ? 'NOW' : (r.textContent ?? '').replace(/\s+/g, ' ').trim()));
  expect(order.indexOf('NOW')).toBeGreaterThan(order.findIndex((t) => t.includes('Zweiter')));
});

