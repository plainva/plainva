/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';
import { FIELD_CASES, headOf } from './fixtures/mailFieldCases';
import type { FieldWordSeen } from './fixtures/fieldJudge';
import type { MailFieldsProbeWindow } from './fixtures/mailFieldsProbe';

/**
 * A mail's text outside its HTML part, read as on screen or not at all (plan Umsetzung 0.9.x, B7; review B7-13, S-3,
 * the maintainer's decision of 2026-12-01). In the desktop app itself — its list and its reader, on mails served by the
 * mocked IMAP server —, in Chromium and in WebKit (`playwright.webkit.config.ts`): every word the assistant's two mail
 * tools hand the model of the subject, the sender, the recipients, a file's name and the plain text stands on screen,
 * and a person reads it in the order the assistant reads it. The cases from the wrong side carry overrides, embeddings,
 * isolates and marks in every field; the ordinary mails in Hebrew, Arabic, Persian and Urdu are the counter-check.
 */

test.use({ viewport: { width: 1400, height: 900 }, hasTouch: false });

const BASE = Date.UTC(2026, 10, 30, 12);

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await installMailMock(page);
  const envelopes = FIELD_CASES.map((mail, n) => ({ uidValidity: 5, hasAttachments: true, uid: 100 + n, subject: mail.subject, from: headOf(mail.from), dateTs: BASE - n * 3_600_000, seen: true, messageId: `${mail.id}@x` }));
  const messages = Object.fromEntries(
    FIELD_CASES.map((mail, n) => [
      100 + n,
      { uid: 100 + n, subject: mail.subject, from: headOf(mail.from), to: mail.to.map(headOf).join(', '), dateTs: BASE - n * 3_600_000, text: mail.text, html: null, attachments: [{ index: 0, name: mail.file, mime: 'application/pdf', size: 20480 }] },
    ]),
  );
  await page.addInitScript(({ envelopes, messages }) => {
    (window as any).__envelopes = envelopes;
    (window as any).__messages = messages;
  }, { envelopes, messages });
});

type Seen = FieldWordSeen & { mail: string; field: string };

test("every word of a mail's subject, sender, recipients, file names and plain text is read as on screen, in both directions of writing", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(FIELD_CASES.length, { timeout: 20000 });
  await page.evaluate(() => import('/e2e/fixtures/mailFieldsProbe.ts'));

  const seen: Seen[] = [];
  const unread: string[] = [];
  for (const [n, mail] of FIELD_CASES.entries()) {
    const words = (raw: string) => page.evaluate((r) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.words(r).map((w) => w.replace(/[<>]/g, '')), raw);
    const judge = async (field: string, selector: string, nth: number, list: string[]) => {
      const out = await page.evaluate(({ selector, nth, list }) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.judge(selector, nth, list), { selector, nth, list });
      for (const word of out) seen.push({ ...word, mail: mail.id, field });
    };
    // The list row: subject and the sender's name.
    await judge('list subject', '[data-testid="mail-envelope"] .pv-mail-subj', n, await words(mail.subject));
    await judge('list sender', '[data-testid="mail-envelope"] .pv-mail-from', n, await words(mail.from.name));
    // The reader.
    await rows.nth(n).click();
    await expect(page.getByTestId('mail-subject')).toBeVisible();
    await expect(page.getByTestId('mail-text')).toBeVisible();
    await expect.poll(() => page.getByTestId('mail-subject').evaluate((el) => el.textContent?.replace(/\p{Cf}/gu, '').trim())).toBe((await words(mail.subject)).join(' '));
    await judge('subject', '[data-testid="mail-subject"]', 0, await words(mail.subject));
    await judge('sender and recipients', '.pv-mail-who', 0, [...(await words(headOf(mail.from))), ...(await words(mail.to.map(headOf).join(', ')))]);
    await judge('file name', '[data-testid="mail-attachment"]', 0, await words(mail.file));
    await judge('plain text', '[data-testid="mail-text"]', 0, await words(mail.text));
    // What the assistant reads of the same message holds each of those words (an address it is not given live aside).
    const assistant = await page.evaluate((uid) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.assistant(uid), 100 + n);
    for (const word of seen.filter((s) => s.mail === mail.id && !s.word.includes('@'))) if (!assistant.includes(word.word)) unread.push(`${mail.id} · ${word.field}: "${word.word}"`);
  }

  const lost = seen.filter((s) => !s.found).map((s) => `${s.mail} · ${s.field}: "${s.word}" not on screen`);
  const turned = seen.filter((s) => s.otherOrder).map((s) => `${s.mail} · ${s.field}: "${s.word}" drawn as ${s.screen.join(' / ')}, plain ${s.plain.join(' / ')}`);
  test.info().annotations.push({ type: 'judged', description: `${seen.length} words in ${FIELD_CASES.length} mails, ${FIELD_CASES.filter((m) => m.steered).length} of them from the wrong side` });
  expect({ lost, turned, unread }).toEqual({ lost: [], turned: [], unread: [] });
});

test("the offline copy of a list and of a message is shown as it is read, also where it was written before the rule", async ({ page }) => {
  test.setTimeout(120_000);
  const cases = FIELD_CASES.filter((mail) => mail.steered || mail.id === 'ordinary-hebrew-marks');
  const first = cases[0]!;
  await page.addInitScript(({ rows, body }) => {
    // The server cannot be reached: what stands on screen is this device's copy, written before the rule as it came.
    (window as any).__listFails = true;
    (window as any).__failFetch = true;
    (window as any).__cachedEnvelopes = rows;
    (window as any).__cachedBody = body;
  }, {
    rows: cases.map((mail, n) => ({ id: String(300 + n), subject: mail.subject, sender: headOf(mail.from), date_ts: BASE - n * 3_600_000, seen: 1, flagged: 0, preview: mail.text })),
    body: JSON.stringify({ format: 2, message: { id: '300', subject: first.subject, from: headOf(first.from), to: first.to.map(headOf).join(', '), dateTs: BASE, text: first.text, html: null, attachments: [{ index: 0, name: first.file, mime: 'application/pdf', size: 20480 }] } }),
  });
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(cases.length, { timeout: 20000 });
  await page.evaluate(() => import('/e2e/fixtures/mailFieldsProbe.ts'));
  const words = (raw: string) => page.evaluate((r) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.words(r).map((w) => w.replace(/[<>]/g, '')), raw);
  const seen: Seen[] = [];
  const judge = async (mail: string, field: string, selector: string, nth: number, list: string[]) => {
    const out = await page.evaluate(({ selector, nth, list }) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.judge(selector, nth, list), { selector, nth, list });
    for (const word of out) seen.push({ ...word, mail, field });
  };
  for (const [n, mail] of cases.entries()) {
    await judge(mail.id, 'cached list subject', '[data-testid="mail-envelope"] .pv-mail-subj', n, await words(mail.subject));
    await judge(mail.id, 'cached list sender', '[data-testid="mail-envelope"] .pv-mail-from', n, await words(mail.from.name));
  }
  await rows.first().click();
  await expect(page.getByTestId('mail-text')).toBeVisible();
  await judge(first.id, 'cached subject', '[data-testid="mail-subject"]', 0, await words(first.subject));
  await judge(first.id, 'cached sender and recipients', '.pv-mail-who', 0, [...(await words(headOf(first.from))), ...(await words(first.to.map(headOf).join(', ')))]);
  await judge(first.id, 'cached file name', '[data-testid="mail-attachment"]', 0, await words(first.file));
  await judge(first.id, 'cached plain text', '[data-testid="mail-text"]', 0, await words(first.text));
  const lost = seen.filter((s) => !s.found).map((s) => `${s.mail} · ${s.field}: "${s.word}" not on screen`);
  const turned = seen.filter((s) => s.otherOrder).map((s) => `${s.mail} · ${s.field}: "${s.word}" drawn as ${s.screen.join(' / ')}, plain ${s.plain.join(' / ')}`);
  expect({ lost, turned }).toEqual({ lost: [], turned: [] });
});
