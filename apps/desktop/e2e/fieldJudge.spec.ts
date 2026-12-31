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

/** The judge on a field whose root is an element inside the body (`root`), as a gate hands it a row's part. */
async function judgeIn(page: Page, body: string, words: string[], root: string): Promise<FieldWordRead[]> {
  await judge(page, body, [], true);
  return page.evaluate(
    ({ words, root }) => (window as unknown as { __fieldWordsRead: typeof fieldWordsRead }).__fieldWordsRead(document.querySelector(root)!, words, true),
    { words, root },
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

// A word squeezed to no width: its letters are laid out with height and no width, as WebKit lays out cut-off letters.
const SQUEEZED = 'display: inline-block; transform: scaleX(0)';

test('a letter without width counts as cut off only behind the ellipsis of a row that is cut, on its line (review telefon-e2e-webkit-1, H1 and F1)', async ({ page, browserName }) => {
  // Each case breaks the list gate, and each one through one condition of the judge: without that condition it would
  // read the word as cut off in its place (the mutants of the review, one per condition).
  const cases: [string, string, string[], string, ('chromium' | 'webkit')[]][] = [
    ['a row outside the window, the word before the cut; the box shows no letter (H1, K15c)', `<div style="margin-left: 2000px; ${CUT}"><span style="${SQUEEZED}">Hidden</span> Alpha Brontosaurus Cuttlefishes</div>`, ['Hidden', 'Alpha'], 'Hidden', ['chromium', 'webkit']],
    ['a row cut only by an empty block after the word: no letter stands behind the ellipsis (H1, K16i)', `<div style="${CUT}">Alpha <span style="${SQUEEZED}">Hidden</span><span style="display: inline-block; width: 400px"></span></div>`, ['Alpha', 'Hidden'], 'Hidden', ['chromium', 'webkit']],
    ['a nowrap row with a line break: the word on the second line, at the place of the ellipsis (H1, K22b)', `<div style="${CUT}">Alpha Brontosaurus Cuttlefishes<br><span style="margin-left: 135px; ${SQUEEZED}">Hidden</span></div>`, ['Cuttlefishes', 'Hidden'], 'Hidden', ['chromium', 'webkit']],
    ['a row that is not cut, the word near its right edge (scrollWidth > clientWidth)', `<div style="${CUT}">Alpha <span style="margin-left: 70px; ${SQUEEZED}">Hi</span></div>`, ['Alpha', 'Hi'], 'Hi', ['chromium', 'webkit']],
    ['a box written right to left (direction: ltr)', `<div style="direction: rtl; ${CUT}"><span dir="ltr">Alpha Brontosaurus Cuttlefishes <span style="${SQUEEZED}">Hi</span></span></div>`, ['Alpha', 'Hi'], 'Hi', ['chromium', 'webkit']],
    ['an inner box with an ellipsis that does not cut, inside a row that does (only the nearest such box)', `<div style="${CUT}">Alpha <span style="display: inline-block; width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: normal; vertical-align: top">Brontosaurusbrontosaurus</span></div>`, ['Alpha', 'Brontosaurusbrontosaurus'], 'Brontosaurusbrontosaurus', ['webkit']],
    ['the field inside the box that cuts (the box above the field is not looked at)', `<div style="${CUT}"><span id="inner">Alpha Brontosaurus Cuttlefishes</span></div>`, ['Alpha', 'Brontosaurus', 'Cuttlefishes'], 'Cuttlefishes', ['webkit']],
    ['the word first in the text, laid at the ellipsis (after the last shown letter in the text)', `<div style="position: relative; ${CUT}"><span style="position: absolute; left: 136px; top: 0; ${SQUEEZED}">Zed</span> Alpha Brontosaurus Cuttlefishes</div>`, ['Zed'], 'Zed', ['chromium', 'webkit']],
    ['the word last in the text, laid left of the last shown letter (after it along the line)', `<div style="position: relative; ${CUT}">Alpha Brontosaurus Cuttlefishes <span style="position: absolute; left: 115px; top: 0; ${SQUEEZED}">Zed</span></div>`, ['Zed'], 'Zed', ['chromium']],
    ['the word last in the text, at the ellipsis but below the line (on the line of the last shown letter)', `<div style="position: relative; ${CUT}">Alpha Brontosaurus Cuttlefishes <span style="position: absolute; left: 136px; top: 12px; ${SQUEEZED}">Zed</span></div>`, ['Zed'], 'Zed', ['chromium', 'webkit']],
  ];
  for (const [what, body, words, breaks, engines] of cases) {
    if (!engines.includes(browserName as 'chromium' | 'webkit')) continue;
    const root = body.includes('id="inner"') ? '#inner' : undefined;
    const read = root ? await judgeIn(page, body, words, root) : await judge(page, body, words, true);
    expect(listBreaks(named(read, breaks)), what).toBe(true);
  }
});

test('two rows cut in one field: each row\'s letters behind its own ellipsis read in order (only letters inside the box)', async ({ page, browserName }) => {
  const read = await judge(page, `<div><div style="${CUT}">Alpha Brontosaurus Cuttlefishes</div><div style="${CUT}">Dino</div></div>`, ['Cuttlefishes', 'Dino'], true);
  expect(read.filter(listBreaks)).toEqual([]);
  // WebKit lays the first row's cut-off letters out without width; the second row's letter is not the first row's last.
  if (browserName === 'webkit') expect(named(await judge(page, `<div><div style="${CUT}">Alpha Brontosaurus Cuttlefishes</div><div style="${CUT}">Dino</div></div>`, ['Cuttlefishes'], false), 'Cuttlefishes').inOrder).toBe(false);
});
