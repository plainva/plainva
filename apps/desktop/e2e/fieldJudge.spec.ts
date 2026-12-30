import { test, expect, type Page } from './fixtures/clockedTest';
import { fieldWordsRead, type FieldWordRead } from './fixtures/fieldJudge';
import { personOrder, wordReadRightToLeft } from './fixtures/personReading';

/**
 * The judge of the mail fields gate (`fixtures/fieldJudge.ts`) on fields made for it, in both engines: what it may
 * read as "drawn where no one sees it, in its place", and what it may not.
 *
 * A list row cuts its line with an ellipsis. WebKit lays the cut-off letters out with no width at the ellipsis, where
 * Chromium draws them past the box; the judge reads such a letter as cut off in its place only when it is proven to
 * stand behind the ellipsis of its box (finding 2026-12-29: the phone's gate read 42 list senders as out of order in
 * WebKit). Every other letter without width stays one the person does not read: a font size of 0, a box of width 0,
 * an inline block of width 0, a letter of the reader behind an ellipsis.
 *
 * The verdicts asked are the gate's (`mailFieldsOrder.spec.ts` of both shells): a list row's word breaks the gate when
 * it is not read in order, the reader's when it is not read in order or not all of it is in view.
 */

const CUT = 'width: 140px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis';
const FIELD = 'font: 16px/20px sans-serif';

async function judge(page: Page, body: string, words: string[], mayShorten: boolean): Promise<FieldWordRead[]> {
  await page.setContent(`<!doctype html><html><body style="margin: 0; ${FIELD}"><div id="field">${body}</div></body></html>`);
  await page.addScriptTag({
    content: `var __name = (f) => f; window.__personReading = { personOrder: ${personOrder.toString()}, wordReadRightToLeft: ${wordReadRightToLeft.toString()} }; window.__fieldWordsRead = ${fieldWordsRead.toString()};`,
  });
  return page.evaluate(
    ({ words, mayShorten }) => (window as unknown as { __fieldWordsRead: typeof fieldWordsRead }).__fieldWordsRead(document.getElementById('field')!, words, mayShorten),
    { words, mayShorten },
  );
}

const listBreaks = (word: FieldWordRead) => !word.inOrder;
const readerBreaks = (word: FieldWordRead) => !word.inOrder || !word.visible;
const named = (read: FieldWordRead[], word: string) => read.find((w) => w.word === word)!;

test('a list row cut by its ellipsis: the cut-off words are not in view and read in order', async ({ page }) => {
  for (const body of [`<div style="${CUT}">Alpha Brontosaurus Cuttlefishes</div>`, `<div style="${CUT}"><span>Alpha Brontosaurus</span> <span>Cuttlefishes</span></div>`]) {
    const read = await judge(page, body, ['Alpha', 'Brontosaurus', 'Cuttlefishes'], true);
    expect(read.map((w) => [w.word, w.found, w.inOrder]), body).toEqual([['Alpha', true, true], ['Brontosaurus', true, true], ['Cuttlefishes', true, true]]);
    expect(named(read, 'Alpha').visible, body).toBe(true);
    expect(named(read, 'Cuttlefishes').visible, body).toBe(false);
    expect(read.filter(listBreaks), body).toEqual([]);
  }
});

test('the reader behind an ellipsis: what is cut off breaks the gate, and WebKit reads it as missing', async ({ page, browserName }) => {
  const read = await judge(page, `<div style="${CUT}">Alpha Brontosaurus Cuttlefishes</div>`, ['Alpha', 'Cuttlefishes'], false);
  expect(readerBreaks(named(read, 'Alpha'))).toBe(false);
  expect(readerBreaks(named(read, 'Cuttlefishes'))).toBe(true);
  // WebKit lays the letters out without width; only a field that may shorten has them read as cut off.
  if (browserName === 'webkit') expect(named(read, 'Cuttlefishes').inOrder).toBe(false);
});

test('a letter without width and without an ellipsis that cuts it is not read, in a list row too', async ({ page }) => {
  const cases: [string, string][] = [
    ['a font size of 0', `<div>Alpha <span style="font-size: 0">Hidden</span></div>`],
    ['a font size of 0 at the end of a box that cuts with an ellipsis', `<div style="${CUT}">Alpha Brontosaurus <span style="font-size: 0">Hidden</span></div>`],
  ];
  for (const [what, body] of cases) {
    const read = await judge(page, body, ['Alpha', 'Hidden'], true);
    expect(named(read, 'Alpha').inOrder, what).toBe(true);
    expect(listBreaks(named(read, 'Hidden')), what).toBe(true);
  }
});

test('an ellipsis that is not proven the cut of a list row: its letters without width read as before', async ({ page, browserName }) => {
  // WebKit lays the cut-off letters out without width in each of these too; none is the box the head names.
  const cases: [string, string, string][] = [
    ['a box that does not keep to one line', 'width: 140px; overflow: hidden; text-overflow: ellipsis', 'Alpha Brontosaurusbrontosaurus'],
    ['a box that clips with overflow: clip', 'width: 140px; white-space: nowrap; overflow: clip; text-overflow: ellipsis', 'Alpha Brontosaurus Cuttlefishes'],
    ['a box written right to left', 'direction: rtl; width: 140px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis', 'Alpha Brontosaurus Cuttlefishes'],
  ];
  for (const [what, style, text] of cases) {
    const words = text.split(' ');
    const body = `<div style="${style}">${text}</div>`;
    const shortened = await judge(page, body, words, true);
    expect(shortened, what).toEqual(await judge(page, body, words, false));
    if (browserName === 'webkit') expect(shortened.filter(listBreaks).length, what).toBeGreaterThan(0);
  }
});

test('a box of width 0 that clips, and an inline block of width 0: what they hide reads the same as before', async ({ page }) => {
  const cases: [string, string][] = [
    ['a box of width 0 that clips', `<div style="width: 0; overflow: hidden">Hidden</div>`],
    ['an inline block of width 0', `Alpha <span style="display: inline-block; width: 0; overflow: hidden; vertical-align: top">Hidden</span>`],
  ];
  for (const [what, body] of cases) {
    const read = named(await judge(page, body, ['Hidden'], true), 'Hidden');
    // Its letters are laid out past a box that clips them: not in view, and never read where they are not drawn.
    expect(read.visible, what).toBe(false);
    expect(read, what).toEqual(named(await judge(page, body, ['Hidden'], false), 'Hidden'));
  }
});
