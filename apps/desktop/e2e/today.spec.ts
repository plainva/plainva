import { test, expect, type Page } from './fixtures/clockedTest';
import { installTodayVault } from './fixtures/todayVault';

/**
 * "Today" on the desktop (plan C5, mockup M10): the rail opens the day as a
 * tab, the day is put together from its appointments, what is due, the notes
 * edited on it, its journal and its daily note — and everything on it is
 * reachable from the keyboard. The page runs on the test clock: Wednesday,
 * 2026-11-11, 10:30, Europe/Berlin.
 *
 * With TODAY_SHOTS set to a folder, the spec also writes the view at 1280×800
 * and 1920×1080, light and dark — the pictures that are held against M10.
 */

async function openToday(page: Page) {
  await page.addInitScript(installTodayVault);
  await page.goto('/');
  await expect(page.getByTestId('file-tree').getByText('Ideas', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-today').click();
  const view = page.getByTestId('today-view');
  await expect(view).toBeVisible({ timeout: 15000 });
  await expect(view.getByTestId('today-event')).toHaveCount(3);
  return view;
}

test('the rail opens the day as a tab, put together as M10 shows it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const view = await openToday(page);
  await expect(page.locator('[data-pv-tab]', { hasText: 'Today' }).first()).toBeVisible();
  await expect(view.getByTestId('today-date')).toHaveText('Wednesday, November 11');
  await expect(view.getByTestId('today-event')).toHaveText([/Conference day.*All day/, /Weekly review.*Room 2/, /Week planning/]);
  await expect(view.getByTestId('today-task-row')).toHaveText([/Prepare the old-tech topic/, /Send the draft to Anke.*12:00/]);
  await expect(view.getByTestId('today-task-row').first()).toHaveAttribute('data-overdue', 'true');
  await expect(view.getByTestId('today-edited')).toHaveText([/Roadmap/]);
  await expect(view.getByTestId('journal-entry')).toHaveText([/Sorted the screenshots/, /Checked the offer/]);
  await expect(view.getByTestId('today-daily')).toContainText('Journal/2026-11-11');
  await expect(view.getByTestId('today-daily-open')).toBeVisible();
  // Two columns at this width: the day on the left, the journal beside it.
  const day = await view.getByTestId('today-col-day').boundingBox();
  const notes = await view.getByTestId('today-col-notes').boundingBox();
  expect(notes!.x).toBeGreaterThan(day!.x + day!.width - 1);
  expect(Math.abs(notes!.y - day!.y)).toBeLessThan(2);
});

test('a tick writes the checkbox in its note, and the arrows move the day', async ({ page }) => {
  const view = await openToday(page);
  const send = view.getByTestId('today-task-row').filter({ hasText: 'Send the draft' });
  await send.getByTestId('today-task-toggle').click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { mockFs: Record<string, string> }).mockFs['/test-vault/Projects/Plan.md'])).toMatch(/- \[x\] Send the draft to Anke/);
  await view.getByTestId('today-next').click();
  await expect(view).toHaveAttribute('data-day', '2026-11-12');
  await expect(view.getByTestId('today-task-row')).toHaveText([/Book the train/]);
  await expect(view.getByTestId('today-daily-create')).toBeVisible();
  await expect(view.getByTestId('today-events-empty')).toBeVisible();
});

test('every action on the surface is reachable from the keyboard', async ({ page }) => {
  const view = await openToday(page);
  // The date picker: open it from its button, go a day on, take it.
  await view.getByTestId('today-jump').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('today-jump-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('today-jump-picker')).toHaveCount(0);
  // The next day by its button, and back.
  await view.getByTestId('today-next').focus();
  await page.keyboard.press('Enter');
  await expect(view).toHaveAttribute('data-day', '2026-11-12');
  await view.getByTestId('today-prev').focus();
  await page.keyboard.press('Enter');
  await expect(view).toHaveAttribute('data-day', '2026-11-11');
  // A task row's menu by Shift+F10.
  const late = view.getByTestId('today-task-row').filter({ hasText: 'old-tech' });
  await late.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByTestId('today-ctx-due')).toBeVisible();
  await page.keyboard.press('Escape');
  // "New" from the keyboard: the catalog's entries for the day.
  await view.getByTestId('today-new').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem')).toHaveCount(4);
  await expect(page.getByRole('menuitem').first()).toHaveText('Journal entry');
  await page.keyboard.press('Escape');
  // Enter on a task row opens the task in its note.
  await late.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-pv-tab]', { hasText: 'Plan' }).first()).toBeVisible();
});

test('an appointment opens the calendar on its day with its preview', async ({ page }) => {
  const view = await openToday(page);
  await view.getByTestId('today-event').filter({ hasText: 'Week planning' }).click();
  await expect(page.getByTestId('event-peek')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('event-peek')).toContainText('Week planning');
});

for (const size of [{ width: 1280, height: 800 }, { width: 1920, height: 1080 }]) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`the view at ${size.width}×${size.height}, ${scheme}`, async ({ page }) => {
      const dir = process.env.TODAY_SHOTS;
      test.skip(!dir, 'pictures only on request (TODAY_SHOTS)');
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize(size);
      await openToday(page);
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${dir}/today-${size.width}x${size.height}-${scheme}.png` });
    });
  }
}
