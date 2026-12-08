import { test, expect, type Page } from './fixtures/clockedTest';
import { installTodayVault } from './fixtures/todayVault';

/**
 * "Today" on the desktop (plan C5), built after mockup M10 (maintainer, 2026-12-01): the rail opens the day as a
 * tab; a ruled head over two columns parted by a rule, flat lines, no cards. Everything on it is reachable from the
 * keyboard. The page runs on the test clock: Wednesday, 2026-11-11, 10:30, Europe/Berlin.
 *
 * With TODAY_SHOTS set to a folder, the spec also writes the view at 1280×800 and 1920×1080, light and dark, and
 * the rail at the window's least height — the pictures that are held against M10.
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

const fileOf = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { mockFs: Record<string, string> }).mockFs[p], path);

test('the rail opens the day as a tab, drawn as one stream (design D)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const view = await openToday(page);
  await expect(page.locator('[data-pv-tab]', { hasText: 'Today' }).first()).toBeVisible();
  await expect(view.getByTestId('today-kicker')).toHaveText('Today');
  await expect(view.getByTestId('today-date')).toHaveText('Wednesday, November 11');
  await expect(view.getByTestId('today-new')).toHaveText('Entry');
  // The week of the day, the shown one pressed.
  await expect(view.getByTestId('today-week').locator('button')).toHaveCount(7);
  await expect(view.getByTestId('today-week').locator('button[aria-pressed="true"]')).toHaveAttribute('data-day', '2026-11-11');
  // One stream: all day first, then the clock; at 10:30 the place of now after what began before it.
  const list = view.getByTestId('today-stream-list-list');
  const kinds = await list.locator(':scope > li').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset.testid));
  expect(kinds).toEqual(['today-event', 'journal-entry', 'today-event', 'journal-entry', 'day-stream-now', 'today-task-row', 'today-event']);
  await expect(list.getByTestId('today-event')).toHaveText([/^All day\s*Conference day/, /^09:00\s*Weekly review\s*until/, /^14:00\s*Week planning/]);
  await expect(list.getByTestId('journal-entry')).toHaveText([/08:40\s*Checked the offer/, /10:15\s*Sorted the screenshots/]);
  await expect(list.getByTestId('today-task-row')).toHaveText([/12:00\s*Send the draft to Anke\s*Task · due/]);
  await expect(list.getByTestId('day-stream-now').getByTestId('today-capture-input')).toBeVisible();
  // What is past steps back; an all-day appointment of the day does not.
  await expect(list.getByTestId('journal-entry').first()).toHaveAttribute('data-phase', 'past');
  await expect(list.getByTestId('today-event').first()).toHaveAttribute('data-phase', 'allDay');
  expect(await list.getByTestId('today-event').first().locator('.pv-daystream-body').evaluate((el) => getComputedStyle(el).opacity)).toBe('1');
  // Beside it what has no set time, the late task with its date in the warning tone.
  const side = view.getByTestId('today-side');
  await expect(side.getByTestId('today-task-row')).toHaveText([/Prepare the old-tech topic\s*since Nov 9/]);
  await expect(side.getByTestId('today-task-row')).toHaveAttribute('data-overdue', 'true');
  await expect(side.getByTestId('today-daily')).toHaveText('Daily note');
  await expect(side.getByTestId('today-daily-open')).toBeVisible();
  await expect(side.getByTestId('today-edited')).toHaveText(['Roadmap']);
  // The stream and the column beside it share one type size (review of the first state, point 3).
  const titleSize = await list.getByTestId('journal-entry').first().locator('.pv-daystream-title').evaluate((el) => getComputedStyle(el).fontSize);
  const sideSize = await side.getByTestId('today-task-row').locator('.pv-dayline-title').evaluate((el) => getComputedStyle(el).fontSize);
  expect(titleSize).toBe(sideSize);
  // At rest the capture line is only its field.
  await expect(view.getByTestId('today-capture')).toHaveAttribute('data-resting', 'true');
  await expect(view.getByTestId('today-capture-task')).toHaveCount(0);
  // Two zones at this width, side by side.
  const stream = await view.getByTestId('today-stream').boundingBox();
  const aside = await side.boundingBox();
  expect(aside!.x).toBeGreaterThan(stream!.x + stream!.width - 2);
  expect(Math.abs(aside!.y - stream!.y)).toBeLessThan(2);
});

test('a narrow pane puts the column without a time under the stream', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 800 });
  const view = await openToday(page);
  const stream = await view.getByTestId('today-stream').boundingBox();
  const side = await view.getByTestId('today-side').boundingBox();
  expect(side!.y).toBeGreaterThanOrEqual(stream!.y + stream!.height - 2);
  expect(Math.abs(side!.x - stream!.x)).toBeLessThan(2);
});

test('a tick writes the checkbox in its note, and the arrows move the day', async ({ page }) => {
  const view = await openToday(page);
  const send = view.getByTestId('today-task-row').filter({ hasText: 'Send the draft' });
  await send.getByTestId('today-task-toggle').click();
  await expect.poll(() => fileOf(page, '/test-vault/Projects/Plan.md')).toMatch(/- \[x\] Send the draft to Anke/);
  await view.getByTestId('today-next').click();
  await expect(view).toHaveAttribute('data-day', '2026-11-12');
  await expect(view.getByTestId('today-task-row')).toHaveText([/Book the train/]);
  await expect(view.getByTestId('today-daily-create')).toBeVisible();
  // Another day: no place of now, the capture line under the last line.
  await expect(view.getByTestId('day-stream-now')).toHaveCount(0);
  await expect(view.getByTestId('day-stream-write').getByTestId('today-capture-input')).toBeVisible();
});

test('the date picker marks the days with a daily note and brings today back', async ({ page }) => {
  const view = await openToday(page);
  await view.getByTestId('today-next').click();
  await view.getByTestId('today-next').click();
  await expect(view).toHaveAttribute('data-day', '2026-11-13');
  await view.getByTestId('today-jump').click();
  const picker = page.getByTestId('today-jump-picker');
  await expect(picker).toBeVisible();
  await expect(picker.locator('[data-day="2026-11-11"]')).toHaveClass(/has-mark/);
  await expect(picker.locator('[data-day="2026-11-12"]')).not.toHaveClass(/has-mark/);
  await page.getByTestId('today-jump-grid-today').click();
  await expect(view).toHaveAttribute('data-day', '2026-11-11');
});

test('every action on the surface is reachable from the keyboard', async ({ page }) => {
  const view = await openToday(page);
  // The date picker: open it from its button and close it again.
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
  // A task line's menu by Shift+F10, and an edited note's.
  const late = view.getByTestId('today-task-row').filter({ hasText: 'old-tech' });
  await late.focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByTestId('today-ctx-due')).toBeVisible();
  await page.keyboard.press('Escape');
  await view.getByTestId('today-edited').first().focus();
  await page.keyboard.press('Shift+F10');
  await expect(page.getByTestId('today-file-delete')).toBeVisible();
  await page.keyboard.press('Escape');
  // "Entry" puts the cursor into the capture line; Enter writes the entry into the day's daily note.
  await view.getByTestId('today-new').focus();
  await page.keyboard.press('Enter');
  await expect(view.getByTestId('today-capture-input')).toBeFocused();
  await page.keyboard.type('Called the printer');
  await page.keyboard.press('Enter');
  await expect.poll(() => fileOf(page, '/test-vault/Journal/2026-11-11.md')).toMatch(/- \d\d:\d\d Called the printer/);
  await expect(view.getByTestId('journal-entry')).toHaveCount(3);
  // Enter on a task line opens the task in its note.
  await late.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-pv-tab]', { hasText: 'Plan' }).first()).toBeVisible();
});

test('the capture line opens with the focus, its parts follow the field in the tab order, and leaving it empty folds it', async ({ page }) => {
  const view = await openToday(page);
  const line = view.getByTestId('today-capture');
  // At rest the field is one line high, as in M10.
  const restingBox = await view.getByTestId('today-capture-input').boundingBox();
  expect(restingBox!.height).toBeLessThan(44);
  // M10 draws the field without a resize grip (c5 review, round 3, H-6).
  expect(await view.getByTestId('today-capture-input').evaluate((el) => getComputedStyle(el).resize)).toBe('none');
  await view.getByTestId('today-capture-input').focus();
  await expect(line).not.toHaveAttribute('data-resting', 'true');
  await expect(view.getByTestId('today-capture-target')).toContainText('2026-11-11');
  // The field kept its place and its height as the line opened (nothing moves under the pointer).
  expect(await view.getByTestId('today-capture-input').boundingBox()).toEqual(restingBox);
  // Tab moves from the field through the parts that appeared, in order; the line stays open on each.
  await page.keyboard.press('Tab');
  await expect(view.getByTestId('today-capture-task')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(view.getByTestId('voice-memo-start')).toBeFocused();
  await expect(line).not.toHaveAttribute('data-resting', 'true');
  // Every part has a name.
  for (const id of ['today-capture-task', 'voice-memo-start', 'today-capture-handover']) {
    const name = await view.getByTestId(id).evaluate((el) => el.getAttribute('aria-label') || el.textContent?.trim() || '');
    expect(name, id).not.toBe('');
  }
  await view.getByTestId('today-prev').focus();
  await expect(line).toHaveAttribute('data-resting', 'true');
});

test('folding the empty line away swallows no click on what stands under it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const view = await openToday(page);
  await view.getByTestId('today-capture-input').focus();
  await expect(view.getByTestId('today-capture-task')).toBeVisible();
  // Where "Open" of the daily note stands while the line is open — the pointer goes down and up right there.
  const open = await view.getByTestId('today-daily-open').boundingBox();
  const x = open!.x + open!.width / 2;
  const y = open!.y + open!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('[data-pv-tab]', { hasText: '2026-11-11' }).first()).toBeVisible({ timeout: 15000 });
});

test('an appointment opens the calendar on its day with its preview — the second of a series its own', async ({ page }) => {
  const view = await openToday(page);
  await view.getByTestId('today-event').filter({ hasText: 'Week planning' }).click();
  await expect(page.getByTestId('event-peek')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('event-peek')).toContainText('Week planning');
  await page.keyboard.press('Escape');
  await page.locator('[data-pv-tab]', { hasText: 'Today' }).first().click();
  await view.getByTestId('today-next').click();
  await expect(view.getByTestId('today-event')).toHaveText([/^18:00\s*Evening run/, /^20:00\s*Evening run/]);
  await view.getByTestId('today-event').nth(1).click();
  await expect(page.getByTestId('event-peek')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('event-peek')).toContainText('20:00');
});

test('"New event" starts the calendar\'s quick create on the shown day at 09:00', async ({ page }) => {
  const view = await openToday(page);
  await view.getByTestId('today-next').click();
  await expect(view).toHaveAttribute('data-day', '2026-11-12');
  await view.getByTestId('today-new-event').click();
  const quick = page.getByTestId('calendar-quick-create');
  await expect(quick).toBeVisible({ timeout: 15000 });
  await expect(quick).toContainText(/Nov(ember)? 12|12 Nov/);
  await expect(quick).toContainText(/9:00/);
});

test('at the window\'s least height the rail keeps Settings in reach, the areas scroll', async ({ page }) => {
  // 452 px: the least window height (520) with two areas more than this vault shows — the AI button and Mail.
  await page.setViewportSize({ width: 1280, height: 452 });
  await openToday(page);
  const settings = await page.getByTestId('ribbon-settings').boundingBox();
  expect(settings!.y + settings!.height).toBeLessThanOrEqual(452);
  await page.getByTestId('ribbon-settings').click({ trial: true });
  const areas = page.getByTestId('ribbon-areas');
  // Areas scrolled away below say so; the first button's focus ring has room above it inside the column.
  await expect(page.getByTestId('ribbon-more-below')).toBeVisible();
  const first = await areas.locator('button').first().boundingBox();
  expect(first!.y - (await areas.boundingBox())!.y).toBeGreaterThanOrEqual(3);
  const arrange = page.getByTestId('ribbon-arrange');
  await arrange.scrollIntoViewIfNeeded();
  await expect(page.getByTestId('ribbon-more-above')).toBeVisible();
  const box = await arrange.boundingBox();
  const host = await areas.boundingBox();
  expect(box!.y + box!.height).toBeLessThanOrEqual(host!.y + host!.height + 1);
  const dir = process.env.TODAY_SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/rail-1280x452.png` });
});

async function wear(page: Page, theme: { name: string; mode: string; variant: string | null }) {
  await page.evaluate((t) => {
    const root = document.documentElement;
    root.setAttribute('data-theme-name', t.name);
    root.setAttribute('data-theme', t.mode);
    if (t.variant) root.setAttribute('data-theme-variant', t.variant);
    else root.removeAttribute('data-theme-variant');
  }, theme);
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the view at 1280×800, ${scheme}, with the capture line open`, async ({ page }) => {
    const dir = process.env.TODAY_SHOTS;
    test.skip(!dir, 'pictures only on request (TODAY_SHOTS)');
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    const view = await openToday(page);
    await view.getByTestId('today-capture-input').focus();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/today-1280x800-${scheme}-focus.png` });
  });
}

for (const theme of [{ name: 'lcars', mode: 'dark', variant: 'make-it-so' }, { name: 'win95', mode: 'light', variant: null }]) {
  test(`the view at 1280×800 in ${theme.name}`, async ({ page }) => {
    const dir = process.env.TODAY_SHOTS;
    test.skip(!dir, 'pictures only on request (TODAY_SHOTS)');
    await page.setViewportSize({ width: 1280, height: 800 });
    await openToday(page);
    await wear(page, theme);
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/today-1280x800-${theme.name}.png` });
  });
}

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

for (const scheme of ['light', 'dark'] as const) {
  test(`an empty day at 1280×800, ${scheme}`, async ({ page }) => {
    const dir = process.env.TODAY_SHOTS;
    test.skip(!dir, 'pictures only on request (TODAY_SHOTS)');
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    const view = await openToday(page);
    // Three days on: the vault has nothing on that day.
    for (let i = 0; i < 3; i++) await view.getByTestId('today-next').click();
    await expect(view.getByTestId('today-stream-empty')).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${dir}/today-1280x800-${scheme}-empty.png` });
  });
}
