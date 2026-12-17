import { test, expect, testNow, type Page } from './fixtures/clockedTest';
import { installTodayVault } from './fixtures/todayVault';

/**
 * The capture line of Today keeps the focus over an entry (review of the day stream, round 1, H2 and F14). It runs in
 * Chromium (playwright.config.ts) and in WebKit (playwright.webkit.config.ts), the engine of the macOS and Linux app:
 * there a field that is disabled while it writes, or an element that is moved in the DOM, loses the focus — the next
 * entry then lost its first letters (main) or went nowhere (the first build of the day stream).
 */
async function openToday(page: Page, today = true) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.addInitScript(installTodayVault);
  // A disk that takes its time, switched on once Today stands: every check and every write waits 150 ms, so writes that
  // overlap do overlap here as they do on a real disk (the played file system answers at once).
  await page.addInitScript(() => {
    const internals = (window as unknown as { __TAURI_INTERNALS__: { invoke: (cmd: string, args: unknown, options: unknown) => Promise<unknown> } }).__TAURI_INTERNALS__;
    const invoke = internals.invoke.bind(internals);
    const slow = new Set(['plugin:fs|exists', 'plugin:fs|write_text_file', 'plugin:fs|write_file', 'write_file_atomic']);
    // A disk that holds every write until it is let go (`__holdWrites`, `__letWritesGo`): the entries wait on their way.
    const writes = new Set(['plugin:fs|write_text_file', 'plugin:fs|write_file', 'write_file_atomic']);
    const w = window as unknown as { __slowDisk?: boolean; __holdWrites?: Promise<void>; __letWritesGo?: () => void; __failWrites?: boolean };
    internals.invoke = async (cmd, args, options) => {
      if (w.__slowDisk && slow.has(cmd)) await new Promise((r) => setTimeout(r, 150));
      if (w.__holdWrites && writes.has(cmd)) await w.__holdWrites;
      // A disk that refuses every write (`__failWrites`): the entry finds no way into its note.
      if (w.__failWrites && writes.has(cmd)) throw new Error("The disk refused the write");
      return invoke(cmd, args, options);
    };
  });
  await page.goto('/');
  await expect(page.getByTestId('file-tree').getByText('Ideas', { exact: true })).toBeVisible({ timeout: 20000 });
  if (!today) return page.locator('body');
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


for (const day of [{ name: 'without its daily note', key: '2026-11-12', file: '/test-vault/Journal/2026-11-12.md', next: true }, { name: 'with its daily note', key: '2026-11-11', file: '/test-vault/Journal/2026-11-11.md', next: false }]) {
  for (const count of [2, 5]) {
    test(`${count} entries typed one right after the other on a day ${day.name}: each lands once, in the order typed, the note made once (review of the day stream, round 2)`, async ({ page }) => {
      const view = await openToday(page);
      if (day.next) await view.getByTestId('today-next').click();
      await expect(view).toHaveAttribute('data-day', day.key);
      await page.evaluate(() => { (window as unknown as { __slowDisk?: boolean }).__slowDisk = true; });
      const field = view.getByTestId('today-capture-input');
      await field.focus();
      const texts = Array.from({ length: count }, (_, n) => `Eintrag Nummer ${n + 1} vom Tag`);
      for (const text of texts) {
        await page.keyboard.type(text);
        await page.keyboard.press('Enter');
      }
      const lines = new RegExp(texts.map((t) => `- \\d\\d:\\d\\d ${t}\\n`).join(''));
      await expect.poll(() => fileOf(page, day.file), { timeout: 15000 }).toMatch(lines);
      const file = (await fileOf(page, day.file)) as string;
      for (const text of texts) expect(file.split(text).length - 1, text).toBe(1);
      // The note was made once: its journal heading stands once.
      expect(file.split('## Journal').length - 1).toBe(1);
    });
  }
}

test('entries on their way stand as waiting rows before the line, which keeps its place and the focus (review of the day stream, round 2, F7)', async ({ page }) => {
  const view = await openToday(page);
  await page.evaluate(() => {
    const w = window as unknown as { __holdWrites?: Promise<void>; __letWritesGo?: () => void };
    w.__holdWrites = new Promise<void>((resolve) => { w.__letWritesGo = resolve; });
  });
  const list = view.getByTestId('today-stream-list-list');
  // The line to write in is marked, so a move of it (a new node, or the same node taken out and put back) shows.
  await list.getByTestId('day-stream-now').evaluate((li) => { (li as unknown as { __mark?: boolean }).__mark = true; });
  const removed = await list.evaluateHandle((ol) => {
    const out = { moved: false };
    new MutationObserver((records) => {
      for (const r of records) for (const n of r.removedNodes) if ((n as unknown as { __mark?: boolean }).__mark) out.moved = true;
    }).observe(ol, { childList: true });
    return out;
  });
  const field = view.getByTestId('today-capture-input');
  await field.focus();
  for (const text of ['Wartet eins', 'Wartet zwei']) {
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
  }
  const rows = list.getByTestId('day-stream-waiting');
  await expect(rows).toHaveCount(2);
  await expect(rows.locator('.pv-daystream-title')).toHaveText(['Wartet eins', 'Wartet zwei']);
  const order = await list.locator(':scope > li').evaluateAll((items) => items.map((r) => (r as HTMLElement).dataset.testid));
  const now = order.indexOf('day-stream-now');
  expect(order.slice(now - 2, now)).toEqual(['day-stream-waiting', 'day-stream-waiting']);
  await expect(field).toBeFocused();
  // Typed straight on while both wait: no letter is lost.
  await page.keyboard.type('Dritter');
  await expect(field).toHaveValue('Dritter');
  await page.evaluate(() => (window as unknown as { __letWritesGo?: () => void }).__letWritesGo?.());
  await expect.poll(() => fileOf(page, '/test-vault/Journal/2026-11-11.md'), { timeout: 15000 }).toMatch(/- \d\d:\d\d Wartet eins\n- \d\d:\d\d Wartet zwei\n/);
  await expect(rows).toHaveCount(0);
  await expect(list.locator('.pv-daystream-title', { hasText: 'Wartet zwei' })).toHaveCount(1);
  await expect(field).toBeFocused();
  expect(await removed.evaluate((r) => r.moved)).toBe(false);
  expect(await list.getByTestId('day-stream-now').evaluate((li) => (li as unknown as { __mark?: boolean }).__mark === true)).toBe(true);
});

test('an entry whose write fails after Today was closed comes back in the capture dialog, with its text (follow-up review 3, FA)', async ({ page }) => {
  const view = await openToday(page);
  await page.evaluate(() => {
    const w = window as unknown as { __holdWrites?: Promise<void>; __letWritesGo?: () => void };
    w.__holdWrites = new Promise<void>((resolve) => { w.__letWritesGo = resolve; });
  });
  const field = view.getByTestId('today-capture-input');
  await field.focus();
  await page.keyboard.type('Nach dem Schließen gescheitert');
  await page.keyboard.press('Enter');
  await expect(view.getByTestId('day-stream-waiting')).toHaveCount(1);
  // Today's tab closes without a question (only an entry on its way), then the write fails.
  await page.locator('[data-pv-tabstrip] [role="tab"]').filter({ hasText: 'Today' }).locator('.pv-tab-close').click();
  await expect(page.getByTestId('today-view')).toHaveCount(0);
  await page.evaluate(() => {
    const w = window as unknown as { __failWrites?: boolean; __letWritesGo?: () => void };
    w.__failWrites = true;
    w.__letWritesGo?.();
  });
  const dialogField = page.getByTestId('journal-capture-input');
  await expect(dialogField).toBeVisible({ timeout: 15000 });
  await expect(dialogField).toHaveValue('Nach dem Schließen gescheitert');
  // Saved from there once the disk takes it again.
  await page.evaluate(() => { (window as unknown as { __failWrites?: boolean }).__failWrites = false; });
  await dialogField.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => fileOf(page, '/test-vault/Journal/2026-11-11.md'), { timeout: 15000 }).toMatch(/- \d\d:\d\d Nach dem Schließen gescheitert\n/);
  await expect(dialogField).toHaveCount(0);
});

for (const standing of [true, false]) {
  test(`an entry an earlier run left on its way ${standing ? 'that already stands in its note is taken out without a dialog' : 'that is missing is offered and saved once, with its own minute'} (follow-up review 5)`, async ({ page }) => {
    // What v0.9.2 kept, in its format: the next start moves it into one key per entry.
    await page.addInitScript((standing) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      const at = new Date(2026, 10, 11, 10, 15).getTime();
      const text = standing ? 'Sorted the screenshots for the start page' : 'Left on its way at a quarter past ten';
      localStorage.setItem('plainva:captures-on-the-way', JSON.stringify([{ id: 'left-1', run: 'a run that went', vaultPath: '/test-vault', dayKey: '2026-11-11', text, task: false, at, returned: false }]));
    }, standing);
    // The dialog comes as the vault opens, before any surface is chosen.
    await openToday(page, false);
    const file = '/test-vault/Journal/2026-11-11.md';
    const dialogField = page.getByTestId('journal-capture-input');
    if (standing) {
      // Written before the run went: no dialog, no second line, nothing left to offer (a mark naming the window that took
      // it over stays for the seven days: the run that typed it never writes it).
      await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('plainva-captures-on-the-way-') && !JSON.parse(localStorage.getItem(k) ?? '{}').settled).length), { timeout: 15000 }).toBe(0);
      await page.waitForTimeout(500);
      await expect(dialogField).toHaveCount(0);
      expect(((await fileOf(page, file)) as string).split('Sorted the screenshots for the start page').length - 1).toBe(1);
      return;
    }
    await expect(dialogField).toBeVisible({ timeout: 15000 });
    await expect(dialogField).toHaveValue('Left on its way at a quarter past ten');
    await dialogField.focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => fileOf(page, file), { timeout: 15000 }).toContain('- 10:15 Left on its way at a quarter past ten\n');
    await expect(dialogField).toHaveCount(0);
    expect(((await fileOf(page, file)) as string).split('Left on its way at a quarter past ten').length - 1).toBe(1);
    await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('plainva-captures-on-the-way-') && !JSON.parse(localStorage.getItem(k) ?? '{}').settled).length)).toBe(0);
  });
}
