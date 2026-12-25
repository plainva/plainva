/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';

/**
 * A folder read again keeps its length and the place in it (review of the
 * mail fetch follow-up, round 1, N4 `mail-neulesen-scrollstelle`, way C): two
 * pages loaded below the first, mail arriving above and going on both sides
 * of the place, "Refresh now"; the list is then the folder as it now stands,
 * as long as before, the row read last stands where it stood, and "Load more"
 * goes on below it without a gap or a row twice.
 */

const NOW = Date.UTC(2026, 11, 21, 9, 0, 0);
const mail = (uid: number) => ({ uidValidity: 5, hasAttachments: false, uid, subject: `Mail ${uid}`, from: 'Anna <anna@example.org>', dateTs: NOW - (2000 - uid) * 60_000, seen: true, messageId: `${uid}@x` });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await installMailMock(page);
});

const uids = (page: any) =>
  page.getByTestId('mail-envelope').evaluateAll((rows: HTMLElement[]) => rows.map((row) => Number(/(\d+)$/.exec(row.getAttribute('data-nav-id') ?? '')?.[1])));

/** The first row in view of the list, and how far its top lies from the list's top. */
const place = (page: any) =>
  page.getByTestId('mail-list').evaluate((list: HTMLElement) => {
    const top = list.getBoundingClientRect().top;
    for (const row of list.querySelectorAll<HTMLElement>('[data-testid="mail-envelope"]')) {
      const box = row.getBoundingClientRect();
      if (box.bottom > top) return { id: row.getAttribute('data-nav-id'), offset: Math.round(box.top - top) };
    }
    return null;
  });

test('a folder read again keeps its length and its place, and "Load more" goes on without a gap', async ({ page }) => {
  // 160 mails, newest first: uid 1999 down to 1840.
  const folder = Array.from({ length: 160 }, (_, i) => mail(1999 - i));
  await page.addInitScript((rows) => { (window as any).__pagedInbox = rows; }, folder);
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(50);
  const more = page.getByRole('button', { name: /Mehr laden|Load more/ });
  await more.click();
  await expect(rows).toHaveCount(100);
  await more.click();
  await expect(rows).toHaveCount(150);

  // Down the list, to mail 1890 (index 109).
  await page.getByTestId('mail-list').evaluate((list: HTMLElement) => {
    const row = list.querySelectorAll<HTMLElement>('[data-testid="mail-envelope"]')[109];
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  });
  const before = await place(page);
  expect(before?.id).toMatch(/\D1890$/);

  // Meanwhile: a new mail on top, 1995 gone above the place, 1850 gone below it.
  await page.evaluate(() => {
    const w = window as any;
    const rows = w.__pagedInbox.filter((m: any) => m.uid !== 1995 && m.uid !== 1850);
    w.__pagedInbox = [{ ...rows[0], uid: 2500, subject: 'Neu angekommen', messageId: 'new@x', dateTs: rows[0].dateTs + 60_000 }, ...rows];
    w.__pageAsks = [];
  });
  await page.getByTestId('mail-refresh').click();
  await expect.poll(() => page.evaluate(() => (window as any).__pageAsks)).toEqual([{ offset: 0, limit: 150, beforeUid: null }]);
  await expect(page.getByText('Neu angekommen')).toHaveCount(1);

  // The folder as it now stands, as long as before; the place at its row.
  const served = await page.evaluate(() => (window as any).__pagedInbox.map((m: any) => m.uid));
  await expect.poll(() => uids(page)).toEqual(served.slice(0, 150));
  const after = await place(page);
  expect(after?.id).toBe(before?.id);
  expect(Math.abs((after?.offset ?? 99) - (before?.offset ?? 0))).toBeLessThanOrEqual(1);

  // "Load more" below the last row: the rest, once each.
  await more.click();
  await expect.poll(() => uids(page)).toEqual(served);
  expect((await page.evaluate(() => (window as any).__pageAsks)).at(-1)).toEqual({ offset: 150, limit: 50, beforeUid: served[149] });
});

test('a folder renumbered since (new UIDVALIDITY) keeps no row of its old numbering', async ({ page }) => {
  const folder = Array.from({ length: 160 }, (_, i) => mail(1999 - i));
  await page.addInitScript((rows) => { (window as any).__pagedInbox = rows; }, folder);
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(50);
  const more = page.getByRole('button', { name: /Mehr laden|Load more/ });
  await more.click();
  await expect(rows).toHaveCount(100);

  // The server numbers the folder anew from 1, under a new epoch; one mail is gone.
  await page.evaluate(() => {
    const w = window as any;
    const kept = w.__pagedInbox.filter((m: any) => m.uid !== 1990);
    w.__pagedInbox = kept.map((m: any, i: number) => ({ ...m, uid: kept.length - i, uidValidity: 6 }));
  });
  await page.getByTestId('mail-refresh').click();
  const served = await page.evaluate(() => (window as any).__pagedInbox.map((m: any) => m.uid));
  await expect.poll(() => uids(page)).toEqual(served.slice(0, 100));
  await more.click();
  await expect.poll(() => uids(page)).toEqual(served.slice(0, 150));
});

test('"Load more" goes once nothing lies below the list, though mail arrived above it since', async ({ page }) => {
  // 70 mails: 50 on the first page, 20 below them.
  const folder = Array.from({ length: 70 }, (_, i) => mail(1999 - i));
  await page.addInitScript((rows) => { (window as any).__pagedInbox = rows; }, folder);
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(50);
  // Twenty arrive above the list: the folder counts 90 now, the list will show 70.
  await page.evaluate(() => {
    const w = window as any;
    const top = w.__pagedInbox[0];
    w.__pagedInbox = [...Array.from({ length: 20 }, (_, i) => ({ ...top, uid: 3000 - i, subject: `New ${i}`, messageId: `new${i}@x`, dateTs: top.dateTs + (20 - i) * 60_000 })), ...w.__pagedInbox];
  });
  const more = page.getByRole('button', { name: /Mehr laden|Load more/ });
  await more.click();
  await expect(rows).toHaveCount(70);
  await expect(more).toHaveCount(0);
});
