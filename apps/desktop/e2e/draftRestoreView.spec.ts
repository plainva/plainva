/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';
import { installStabilityVault } from './fixtures/stabilityVault';

/**
 * "Restore draft" keeps the view where the reader is (finding 2026-12-20,
 * strand `e2e-wackler-entwurf-wiederherstellen`). The restore replaced the
 * whole document; unless the view stood exactly at the bottom of the note,
 * CodeMirror's scroll anchor fell to the document's start and the view jumped
 * to the top — the text was there, but not on screen. That made
 * `editor-stability.spec.ts` ("typing that never pauses …") red about once in
 * thirty runs, when the remembered scroll position came back a few pixels
 * above the end. Here the view is put above the end on purpose.
 *
 * Runs in Chromium and in WebKit (`playwright.webkit.config.ts`), on a desktop
 * window in both.
 */

test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installStabilityVault);
});

const TYPED = 'TYPED_INTO_THE_DRAFT_AT_THE_END';

const view = (page: Page) =>
  page.evaluate(() => {
    const sc = document.querySelector('.cm-scroller') as HTMLElement;
    const doc = (document.querySelector('.cm-content') as any).cmTile.root.view.state.doc.toString() as string;
    return { scrollTop: sc.scrollTop, bottomGap: sc.scrollHeight - sc.clientHeight - sc.scrollTop, doc };
  });

/** The scroll position once it holds still over three frames (no fixed wait). */
const settled = async (page: Page) => {
  let last = Number.NaN;
  await expect
    .poll(async () => {
      const now = await page.evaluate(
        () =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve((document.querySelector('.cm-scroller') as HTMLElement).scrollTop)))),
          ),
      );
      const still = now === last;
      last = now;
      return still;
    }, { timeout: 10000, intervals: [50] })
    .toBe(true);
  return view(page);
};

test('restoring a draft keeps the view where it stands, also above the end of the note', async ({ page }) => {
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
  await page.goto('/');
  const inTree = page.getByTestId('file-tree').getByText('Big', { exact: true });
  await expect(inTree).toBeVisible({ timeout: 10000 });
  await inTree.click();
  const editor = page.locator('.cm-content').first();
  await expect(editor).toBeVisible({ timeout: 10000 });
  await editor.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(`\n${TYPED}`, { delay: 20 });
  // Wait until the journal holds it, then end the app.
  await expect.poll(() => page.evaluate((typed) => Object.entries((window as any).mockFs).some(([path, text]) => path.startsWith('/app-data/drafts') && String(text).includes(typed)), TYPED), { timeout: 10000 }).toBe(true);
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    const drafts = Object.fromEntries(Object.entries(fs).filter(([path]) => path.startsWith('/app-data/drafts')));
    sessionStorage.setItem('plainva-e2e-drafts', JSON.stringify(drafts));
    sessionStorage.setItem('plainva-e2e-ended', '1');
  });
  await page.reload();
  await expect(inTree).toBeVisible({ timeout: 10000 });
  await inTree.click();
  const restore = page.getByRole('button', { name: 'Restore draft' });
  await expect(restore).toBeVisible({ timeout: 10000 });
  // The reader stands a little above the end of the note.
  await page.evaluate(() => {
    const sc = document.querySelector('.cm-scroller') as HTMLElement;
    sc.scrollTop = sc.scrollHeight - sc.clientHeight - 100;
  });
  const before = await settled(page);
  expect(before.bottomGap).toBeGreaterThan(50);
  await restore.click();
  await expect.poll(async () => (await view(page)).doc).toContain(TYPED);
  const after = await settled(page);
  // Where it stood, give or take the line that came: never the top of the note.
  expect(Math.abs(after.scrollTop - before.scrollTop)).toBeLessThan(80);
  await expect(editor).toContainText(TYPED);
});
