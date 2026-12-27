/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';

/**
 * Which row an action on one message acts at (plan `mail-einzelaktion-epoche`,
 * review round 1, H1 and H2). A search hit read before the server renumbered
 * the folder carries the number of another message now: reading the folder
 * again must not make the hit act, or open, as that other message. And the
 * open message acts at the epoch it was read under, also where no list on
 * screen holds its row any more.
 */

const NOW = Date.UTC(2026, 11, 21, 9, 0, 0);
const row = (uid: number, subject: string, uidValidity: number, ago = 0) =>
  ({ uidValidity, hasAttachments: false, uid, subject, from: 'Anna <anna@example.org>', dateTs: NOW - ago, seen: true, messageId: `${uid}.${uidValidity}@x` });
const WRITES = ['mail_set_seen', 'mail_set_flagged', 'mail_set_junk', 'mail_move_message', 'mail_delete_message', 'mail_bulk_action'];

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await installMailMock(page);
});

async function openMail(page: any) {
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
}

test('a search hit read before a renumbering never acts or opens as the message its number names now', async ({ page }) => {
  await page.addInitScript((a) => {
    const w = window as any;
    w.__envelopes = [a];
    w.__searchHits = [a];
    w.__messages = { 2: { subject: 'Angebot A', text: 'Rumpf A', html: '<p>Rumpf A</p>' } };
  }, row(2, 'Angebot A', 5));
  await openMail(page);
  const rows = page.getByTestId('mail-envelope');
  await page.getByTestId('mail-search').fill('Angebot');
  await page.getByTestId('mail-search').press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Angebot A');

  // The server numbers the folder anew: number 2 is another message now.
  await page.evaluate((b) => {
    const w = window as any;
    w.__uidValidity = 6;
    w.__envelopes = [b];
    w.__messages = { 2: { subject: 'Andere Mail', text: 'Rumpf B', html: '<p>Rumpf B</p>' } };
    w.__epochCalls = [];
  }, row(2, 'Andere Mail', 6));
  // The folder is read again while the search stands ("Refresh now").
  await page.getByTestId('mail-refresh').click();
  await expect.poll(() => page.evaluate(() => ((window as any).__listAnswered ?? []).length)).toBeGreaterThan(1);

  // The hit of the old numbering has left: "please reload" led somewhere.
  await expect(page.getByTestId('mail-search')).toHaveValue('Angebot');
  await expect(rows.filter({ hasText: 'Angebot A' })).toHaveCount(0);
  // Whatever stands there opens as itself, never as the other message.
  if ((await rows.count()) > 0) await rows.first().click();
  await page.waitForTimeout(300);
  await expect(page.getByText('Rumpf B')).toHaveCount(0);
  const calls = await page.evaluate(() => (window as any).__epochCalls ?? []);
  expect(calls.filter((c: any) => c.uidValidity === 6 && ['mail_fetch_message', ...WRITES].includes(c.cmd))).toEqual([]);
});

test('the open message acts at the epoch it was read under: an open message read before a renumbering is closed by the reread', async ({ page }) => {
  await page.addInitScript((a) => {
    const w = window as any;
    w.__envelopes = [a];
    w.__messages = { 2: { subject: 'Angebot A', text: 'Rumpf A', html: '<p>Rumpf A</p>' } };
  }, row(2, 'Angebot A', 5));
  await openMail(page);
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Angebot A');

  await page.evaluate((b) => {
    const w = window as any;
    w.__uidValidity = 6;
    w.__envelopes = [b];
    w.__messages = { 2: { subject: 'Andere Mail', text: 'Rumpf B', html: '<p>Rumpf B</p>' } };
    w.__epochCalls = [];
  }, row(2, 'Andere Mail', 6));
  await page.getByTestId('mail-refresh').click();
  await expect(page.getByTestId('mail-envelope').first()).toContainText('Andere Mail');
  // The reader no longer stands on a number that names another message.
  await expect(page.getByTestId('mail-subject')).toHaveCount(0);
  const calls = await page.evaluate(() => (window as any).__epochCalls ?? []);
  expect(calls.filter((c: any) => WRITES.includes(c.cmd))).toEqual([]);
});

test('Spam in the reader moves the open message after the search that listed it was cleared', async ({ page }) => {
  // A hit in older mail: the folder's page does not hold it.
  await page.addInitScript(({ newer, older }) => {
    const w = window as any;
    w.__withJunk = true;
    w.__envelopes = [newer];
    w.__searchHits = [older];
    w.__messages = { 2: { subject: 'Alte Rechnung', text: 'alt', html: '<p>alt</p>' } };
  }, { newer: row(10, 'Neu', 5), older: row(2, 'Alte Rechnung', 5, 400 * 86_400_000) });
  await openMail(page);
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(1);
  await page.getByTestId('mail-search').fill('Rechnung');
  await page.getByTestId('mail-search').press('Enter');
  await expect(rows.first()).toContainText('Alte Rechnung');
  await rows.first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Alte Rechnung');

  // The search is cleared; the reader stays on the message.
  await page.getByTestId('mail-search-clear').click();
  await expect(rows).toHaveCount(1);
  await expect(page.getByTestId('mail-subject')).toHaveText('Alte Rechnung');
  await expect(page.getByTestId('mail-folders')).toContainText('Junk', { timeout: 10000 });

  await page.getByTestId('mail-junk').click();
  const dialog = page.locator('.pv-overlay--dialog').locator('.pv-btn--primary, .pv-btn--danger');
  if (await dialog.count()) await dialog.first().click();
  await expect.poll(() => page.evaluate(() => (window as any).__moved ?? null)).toMatchObject({ mailbox: 'INBOX', uid: 2, target: 'Junk' });
  const calls = await page.evaluate(() => (window as any).__epochCalls ?? []);
  expect(calls.filter((c: any) => c.cmd === 'mail_move_message').map((c: any) => c.uidValidity)).toEqual([5]);
});

// Review round 2, H3 and B4: a selection is an address WITH the epoch it was
// ticked under. After a renumbering the ticked row leaves the screen and the
// selection with it, and nothing acts at the message that took its number.
for (const where of ['search', 'folder'] as const) {
  test(`a row ticked in the ${where} before a renumbering leaves the selection when the folder is read again`, async ({ page }) => {
    await page.addInitScript((a) => {
      const w = window as any;
      w.__envelopes = [a];
      w.__searchHits = [a];
      w.__messages = { 5: { subject: 'Angebot A', text: 'Rumpf A', html: '<p>Rumpf A</p>' } };
    }, row(5, 'Angebot A', 1));
    await openMail(page);
    const rows = page.getByTestId('mail-envelope');
    if (where === 'search') {
      await page.getByTestId('mail-search').fill('Angebot');
      await page.getByTestId('mail-search').press('Enter');
    }
    await expect(rows).toHaveCount(1);
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await expect(page.getByTestId('mail-bulkbar')).toBeVisible();

    await page.evaluate((b) => {
      const w = window as any;
      w.__uidValidity = 2;
      w.__envelopes = [b];
      w.__messages = { 5: { subject: 'Andere Mail', text: 'Rumpf B', html: '<p>Rumpf B</p>' } };
      w.__epochCalls = [];
    }, row(5, 'Andere Mail', 2));
    await page.getByTestId('mail-refresh').click();
    await expect.poll(() => page.evaluate(() => ((window as any).__listAnswered ?? []).length)).toBeGreaterThan(1);
    if (where === 'folder') await expect(rows.first()).toContainText('Andere Mail');
    else await expect(rows.filter({ hasText: 'Angebot A' })).toHaveCount(0);

    // Nothing stands picked: the bar is gone, and no row carries the tick over to B.
    await expect(page.getByTestId('mail-bulkbar')).toHaveCount(0);
    await expect(page.locator('[data-testid="mail-envelope"][aria-selected="true"]')).toHaveCount(0);
    if (where === 'search') await page.getByTestId('mail-search-clear').click();
    await expect(rows.first()).toContainText('Andere Mail');
    await expect(page.locator('[data-testid="mail-envelope"][aria-selected="true"]')).toHaveCount(0);
    await page.getByTestId('mail-list').focus().catch(() => {});
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    const calls = await page.evaluate(() => (window as any).__epochCalls ?? []);
    expect(calls.filter((c: any) => WRITES.includes(c.cmd))).toEqual([]);
  });
}

// Review round 3: a row ticked in the folder and then hidden by a search that
// does not show it still acts, as in 0.9.3 — at the address and epoch it was
// ticked under, never at another row's. Numbered anew since, the server
// refuses it, and the report names it by its subject.
for (const renumbered of [false, true]) {
  test(`a row ticked in the folder, then hidden by a search, acts at its own epoch${renumbered ? ': renumbered since, nothing is done' : ''}`, async ({ page }) => {
    await page.addInitScript(({ a, c }) => {
      const w = window as any;
      w.__uidValidity = 1;
      w.__envelopes = [a];
      w.__searchHits = [c];
    }, { a: row(5, 'Angebot A', 1), c: row(7, 'Treffer C', 1) });
    await openMail(page);
    const rows = page.getByTestId('mail-envelope');
    await expect(rows).toHaveCount(1);
    await rows.first().click({ modifiers: ['ControlOrMeta'] });
    await expect(page.getByTestId('mail-bulkbar')).toBeVisible();
    await page.getByTestId('mail-search').fill('Treffer');
    await page.getByTestId('mail-search').press('Enter');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Treffer C');
    await expect(page.getByTestId('mail-bulkbar')).toBeVisible();

    await page.evaluate((r) => {
      const w = window as any;
      if (r) w.__uidValidity = 2;
      w.__epochCalls = [];
      w.__seenCalls = [];
    }, renumbered);
    await page.getByTestId('mail-bulkbar').getByRole('button', { name: /Mark as (un)?read/ }).first().click();
    await expect.poll(() => page.evaluate(() => ((window as any).__epochCalls ?? []).filter((c: any) => c.cmd === 'mail_bulk_action').length)).toBeGreaterThan(0);
    const calls = await page.evaluate(() => (window as any).__epochCalls ?? []);
    // Out at the picked row's own epoch, never at another one.
    expect(calls.filter((c: any) => WRITES.includes(c.cmd)).map((c: any) => [c.cmd, c.uidValidity])).toEqual([['mail_bulk_action', 1]]);
    const seen = await page.evaluate(() => (window as any).__seenCalls ?? []);
    if (renumbered) {
      expect(seen).toEqual([]);
      await expect(page.getByTestId('mail-bulk-report')).toContainText('Angebot A');
    } else {
      expect(seen.map((s: any) => [s.mailbox, s.uid])).toEqual([['INBOX', 5]]);
    }
  });
}

// Plan `mail-aktion-nach-fehler`, B3: Spam on three picked rows, and the move of
// the second fails. The first lies in the junk folder now and leaves the list;
// the second and the third were not moved, stay in the list and stay picked.
test('Spam on a pick whose second move fails: the moved row leaves the list, the rest stays picked', async ({ page }) => {
  await page.addInitScript((list) => {
    const w = window as any;
    w.__withJunk = true;
    w.__envelopes = list;
    w.__moveFailUid = 8;
  }, [row(9, 'Erste', 5, 0), row(8, 'Zweite', 5, 60_000), row(7, 'Dritte', 5, 120_000)]);
  await openMail(page);
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(3);
  for (const n of [0, 1, 2]) await rows.nth(n).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('mail-bulkbar')).toBeVisible();
  await page.getByTestId('mail-bulkbar').getByRole('button', { name: 'Spam' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__movedUids ?? [])).toEqual([9]);
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: 'Erste' })).toHaveCount(0);
  await expect(page.locator('[data-testid="mail-envelope"][aria-selected="true"]')).toHaveCount(2);
  await expect(page.getByTestId('mail-bulkbar')).toBeVisible();
  // The bar counts the selection itself: the moved row is not picked unseen (review `mail-aktion-nach-fehler-1`, F2).
  await expect(page.getByTestId('mail-bulkbar')).toContainText(/\b2\b/);
  await expect(page.getByTestId('mail-bulkbar')).not.toContainText(/\b3\b/);
  await expect(page.locator('.pv-toast').last()).toContainText('refused');
});
