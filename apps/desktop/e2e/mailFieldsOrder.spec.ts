/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';
import { FIELD_CASES, headOf } from './fixtures/mailFieldCases';
import type { FieldWordRead } from './fixtures/fieldJudge';
import type { MailFieldsProbeWindow } from './fixtures/mailFieldsProbe';

/**
 * A mail's text outside its HTML part (plan Umsetzung 0.9.x, B7; review B7-14, rules 4 and 5), in the desktop app itself
 * — its list and its reader, on mails served by the mocked IMAP server —, in Chromium and in WebKit
 * (`playwright.webkit.config.ts`):
 *   (a) every field stands on screen as the mail has it, as on `main`: the reader is given the subject, the names, the
 *       recipients, a file's name and the plain text unchanged, the marks of Outlook, Gmail and Apple Mail among them;
 *   (c) every word the assistant's two mail tools hand the model of them stands on screen where a person can see it and
 *       reads it so — never one a person reads in another order, by the judge of the HTML part (`personReading.ts`);
 *       of the ordinary mails it loses none but those named;
 *   (5) what the reader draws around the message — 300 recipients, a subject of 450 words — leaves it in reach.
 */

test.use({ viewport: { width: 1400, height: 900 }, hasTouch: false });

const BASE = Date.UTC(2026, 10, 30, 12);

/**
 * Words of ordinary mails the assistant leaves out although a person reads them, named (review B7-14, rule 4 (c)): a
 * number a mark sets apart in a sentence written right to left that stands, with the words around it, against the
 * order the measurement reads by — each listed here with its mail and field, and in the register.
 */
const NAMED_FIELD_LOSSES = new Set<string>([]);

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

type Judged = FieldWordRead & { mail: string; field: string; reader: boolean };

test("a mail's subject, names, file names and plain text stand as the mail has them, and the assistant reads only the words a person reads so", async ({ page }) => {
  test.setTimeout(600_000);
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(FIELD_CASES.length, { timeout: 20000 });
  await page.evaluate(() => import('/e2e/fixtures/mailFieldsProbe.ts'));
  const words = (raw: string) => page.evaluate((r) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.words(r), raw);
  const judgeIn = (selector: string, nth: number, list: string[], mayShorten: boolean) => page.evaluate(({ selector, nth, list, mayShorten }) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.judge(selector, nth, list, mayShorten), { selector, nth, list, mayShorten });
  const assistantOf = (uid: number) => page.evaluate((u) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.assistant(u), uid);

  const judged: Judged[] = [];
  const namedPlain: string[] = [];
  const selectors: Record<string, [string, number | 'n', boolean, (mail: (typeof FIELD_CASES)[number]) => string]> = {
    'list subject': ['[data-testid="mail-envelope"] .pv-mail-subj', 'n', false, (m) => m.subject],
    'list sender': ['[data-testid="mail-envelope"] .pv-mail-from', 'n', false, (m) => m.from.name],
    subject: ['[data-testid="mail-subject"]', 0, false, (m) => m.subject],
    'sender and recipients': ['.pv-mail-who', 0, false, (m) => `${headOf(m.from)} ${m.to.map(headOf).join(', ')}`],
    'file name': ['[data-testid="mail-attachment"]', 0, false, (m) => m.file],
    'plain text': ['[data-testid="mail-text"]', 0, true, (m) => m.text],
  };
  // Without what steers or separates: the plain copy of a field, laid out as the measurement lays it out.
  // eslint-disable-next-line no-control-regex -- the separators of Bidi_Class B and S, by name
  const PLAIN = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u001C-\u001F\u000B\u0085\u2029]/gu;
  const plainlySo = async (word: Judged, mail: (typeof FIELD_CASES)[number]) => {
    const [selector, nth, lines, raw] = selectors[word.field]!;
    const index = nth === 'n' ? FIELD_CASES.indexOf(mail) : nth;
    const [plain] = await page.evaluate(
      ({ selector, index, text, lines, list }) => (window as unknown as MailFieldsProbeWindow).mailFieldsProbe.model(selector, index, text, lines, list),
      { selector, index, text: raw(mail).replace(PLAIN, ''), lines, list: [word.word] },
    );
    return !!plain && plain.screen.join('|') === word.screen.join('|');
  };
  const shownOtherwise: string[] = [];
  const unread: string[] = [];
  const outOfReach: string[] = [];
  for (const [n, mail] of FIELD_CASES.entries()) {
    const judge = async (field: string, selector: string, nth: number, raw: string, reader: boolean) => {
      const out = await judgeIn(selector, nth, await words(raw), !reader);
      for (const word of out) judged.push({ ...word, mail: mail.id, field, reader });
    };
    // (a) The list row and the reader are given each field as the mail has it.
    const shownText = (selector: string, nth = 0) => page.locator(selector).nth(nth).evaluate((el) => el.textContent ?? '');
    const listSubject = await shownText('[data-testid="mail-envelope"] .pv-mail-subj', n);
    if (listSubject !== mail.subject) shownOtherwise.push(`${mail.id} · list subject`);
    await judge('list subject', '[data-testid="mail-envelope"] .pv-mail-subj', n, mail.subject, false);
    await judge('list sender', '[data-testid="mail-envelope"] .pv-mail-from', n, mail.from.name, false);
    await rows.nth(n).click();
    await expect(page.getByTestId('mail-subject')).toBeVisible();
    await expect(page.getByTestId('mail-text')).toBeVisible();
    await expect.poll(() => shownText('[data-testid="mail-subject"]')).toBe(mail.subject);
    if ((await shownText('[data-testid="mail-text"]')) !== mail.text) shownOtherwise.push(`${mail.id} · plain text`);
    if (!(await shownText('.pv-mail-who')).includes(mail.to.map(headOf).join(', '))) shownOtherwise.push(`${mail.id} · recipients`);
    if (!(await shownText('[data-testid="mail-attachment"]')).startsWith(mail.file)) shownOtherwise.push(`${mail.id} · file name`);
    await judge('subject', '[data-testid="mail-subject"]', 0, mail.subject, true);
    await judge('sender and recipients', '.pv-mail-who', 0, `${headOf(mail.from)} ${mail.to.map(headOf).join(', ')}`, true);
    await judge('file name', '[data-testid="mail-attachment"]', 0, mail.file, true);
    await judge('plain text', '[data-testid="mail-text"]', 0, mail.text, true);
    // (5) The message stays in reach: the reader keeps most of its height for it, and scrolls to it.
    const reach = await page.evaluate(() => {
      const reader = document.querySelector('.pv-mail-read')!.getBoundingClientRect();
      const wrap = document.querySelector('.pv-mail-bodywrap')!.getBoundingClientRect();
      const text = document.querySelector('[data-testid="mail-text"]')!;
      text.scrollIntoView({ block: 'nearest' });
      const shown = text.getBoundingClientRect();
      return { share: wrap.height / reader.height, inView: shown.top < window.innerHeight && shown.bottom > 0 && shown.height > 0 };
    });
    if (reach.share < 0.6 || !reach.inView) outOfReach.push(`${mail.id}: the message takes ${Math.round(reach.share * 100)} % of the reader, in view ${reach.inView}`);
    // (c) What the assistant reads of the same message (`read_mail`), and of its row in the list (`search_mail`).
    const { read: ofMessage, row } = await assistantOf(100 + n);
    const inMessage = new Set(await words(ofMessage));
    const inRow = new Set(await words(row));
    for (const word of judged.filter((j) => j.mail === mail.id)) {
      const read = (word.reader ? inMessage : inRow).has(word.word);
      // A list row cuts its line: what it does not draw is in the reader, one touch away, and judged there in full.
      const seen = word.reader ? word.inOrder && word.visible : word.inOrder || !word.visible;
      (word as Judged & { read?: boolean }).read = read;
      if (!read || seen) continue;
      // Named (decided for numbers: "read as written"): what the bidirectional algorithm alone orders so — the same
      // word in the same field without any character that steers direction or separates stands the same.
      if (word.inOrder === false && (await plainlySo(word, mail))) {
        namedPlain.push(`${mail.id} · ${word.field}: "${word.word}"`);
        continue;
      }
      unread.push(`${mail.id} · ${word.field}: "${word.word}" read, a person reads ${word.screen.join(' / ') || 'nothing'}${word.visible ? '' : ' (not all of it in view)'}`);
    }
  }

  // A field is measured to its first FIELD_MEASURED (2,000) characters: what lies beyond is not read, and not lost.
  const measured = (j: Judged) => {
    const mail = FIELD_CASES.find((m) => m.id === j.mail)!;
    const at = selectors[j.field]![3](mail).indexOf(j.word);
    return selectors[j.field]![2] || at + j.word.length <= 2000;
  };
  const lost = judged
    .filter((j) => !FIELD_CASES.find((m) => m.id === j.mail)!.steered && j.reader && j.inOrder && j.visible && measured(j) && !(j as Judged & { read?: boolean }).read && !j.word.includes('@'))
    .map((j) => `${j.mail} · ${j.field}: "${j.word}"`);
  const named = lost.filter((l) => NAMED_FIELD_LOSSES.has(l));
  test.info().annotations.push({ type: 'judged', description: `${judged.length} words in ${FIELD_CASES.length} mails, ${FIELD_CASES.filter((m) => m.steered).length} of them from the wrong side; named losses ${named.length}; read as the algorithm alone orders them ${namedPlain.length}: ${namedPlain.join('; ')}` });
  expect({ shownOtherwise, unread, outOfReach, lost: lost.filter((l) => !NAMED_FIELD_LOSSES.has(l)) }).toEqual({ shownOtherwise: [], unread: [], outOfReach: [], lost: [] });
});
