import { test, expect } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';
import type { Locator, Page } from '@playwright/test';

/**
 * The mail list's head draws a line under search and "Refresh"; the row under
 * it (the filters, or the selection bar while messages are selected) keeps its
 * buttons off that line. They sat ON it (finding of the maintainer, 2026-12-07,
 * desktop 0.9.1: "the icons stick to the dividing line"). Measured, not
 * looked at: the distance from the line's lower edge to the top of every
 * button in the row, in Chromium and in WebKit (playwright.webkit.config.ts).
 */

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

/** The smallest distance anything in the row keeps from the line above it. */
async function gapBelowLine(head: Locator, row: Locator): Promise<number> {
  const line = await head.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { bottom: r.bottom, width: parseFloat(getComputedStyle(el).borderBottomWidth) };
  });
  expect(line.width, 'the head draws a line').toBeGreaterThanOrEqual(1);
  const tops = await row.locator('button').evaluateAll((buttons) =>
    buttons.filter((b) => b.getBoundingClientRect().height > 0).map((b) => b.getBoundingClientRect().top),
  );
  expect(tops.length, 'the row shows buttons').toBeGreaterThan(0);
  return Math.min(...tops) - line.bottom;
}

async function openMail(page: Page, twoAccounts = false) {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await installMailMock(page);
  if (twoAccounts) await page.addInitScript(() => { (window as Window & { __twoMailAccounts?: boolean }).__twoMailAccounts = true; });
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-envelope').first()).toBeVisible();
}

const head = (page: Page) => page.locator('.pv-mail-listhead');

test('the filter buttons keep their distance from the line of the list head', async ({ page }, info) => {
  await openMail(page);
  await page.locator('.pv-mail-list').screenshot({ path: info.outputPath('mail-list-head.png') });
  expect(await gapBelowLine(head(page), page.getByTestId('mail-filters'))).toBeGreaterThanOrEqual(6);
});

test('the selection bar keeps its distance from the line of the list head', async ({ page }, info) => {
  await openMail(page);
  const rows = page.getByTestId('mail-envelope');
  await rows.first().click({ modifiers: ['Control'] });
  await rows.nth(1).click({ modifiers: ['Control'] });
  const bar = page.getByTestId('mail-bulkbar');
  await expect(bar).toBeVisible();
  await page.locator('.pv-mail-list').screenshot({ path: info.outputPath('mail-list-head-selection.png') });
  expect(await gapBelowLine(head(page), bar)).toBeGreaterThanOrEqual(6);
});

test('in "All inboxes" the filter buttons keep their distance from the line too', async ({ page }, info) => {
  await openMail(page, true);
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  await page.locator('.pv-mail-list').screenshot({ path: info.outputPath('mail-list-head-all-inboxes.png') });
  expect(await gapBelowLine(head(page), page.getByTestId('mail-filters'))).toBeGreaterThanOrEqual(6);
});
