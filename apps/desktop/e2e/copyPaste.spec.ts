/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';
import { installStabilityVault } from './fixtures/stabilityVault';

/**
 * Copy, cut, drag and paste in the live preview give back the Markdown
 * (issue #209), in a real engine: Chromium (WebView2, Android's WebView) and
 * WebKit (WKWebView on the Mac and the iPhone, WebKitGTK). The keyboard's copy
 * and paste go through the engine's own clipboard events; the text and HTML
 * the engine carries are the ones a web view carries.
 *
 * Before: a passage copied in the live preview and pasted in Plainva came back
 * as readable text — headings, links, tasks and indents gone — and a passage
 * dragged within a note was moved as that text.
 */
test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false });

const NOTE = [
  '# Plan',
  '',
  '## Steps **now**',
  '',
  '- [ ] Call [[Anna|her]]',
  '  - Sub point with ==mark==',
  '    1. deeper',
  '- [x] Done',
  '',
  '| A | B |',
  '| --- | --- |',
  '| 1 | [[Two]] |',
  '',
  'Text with a note[^1].',
  '',
  '[^1]: The note.',
  '',
  'END',
  '',
].join('\n');
const PASSAGE_END = NOTE.indexOf('\nEND');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installStabilityVault);
  await page.addInitScript((raw) => {
    (window as any).mockFs['/test-vault/Copy.md'] = raw;
    (window as any).mockFs['/test-vault/Target.md'] = 'Target\n';
  }, NOTE);
});

const view = (page: Page) => page.evaluate(() => (document.querySelector('.cm-content') as any).cmTile.root.view.state.doc.toString() as string);

async function openNote(page: Page, name: string) {
  await page.getByText(name, { exact: true }).first().click();
  await expect(page.locator('.cm-content')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('.cm-content')).toHaveAttribute('data-pv-live-preview', 'true');
}

async function select(page: Page, from: number, to: number) {
  await page.locator('.cm-content').click();
  await page.evaluate(([a, b]) => {
    const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
    v.focus();
    v.dispatch({ selection: { anchor: a, head: b } });
  }, [from, to]);
}

async function caretAt(page: Page, at: number | 'end') {
  await page.evaluate((pos) => {
    const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
    v.focus();
    const p = pos === 'end' ? v.state.doc.length : pos;
    v.dispatch({ selection: { anchor: p } });
  }, at);
}

test('copy in one note, paste in another: the Markdown, character for character', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await expect(page.getByText('Copy', { exact: true }).first()).toBeVisible({ timeout: 10000 });
  await openNote(page, 'Copy');
  await select(page, 0, PASSAGE_END);
  await page.keyboard.press('ControlOrMeta+c');
  await openNote(page, 'Target');
  await expect.poll(() => view(page)).toBe('Target\n');
  await caretAt(page, 'end');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => view(page)).toBe('Target\n' + NOTE.slice(0, PASSAGE_END));
});

test('a selection that begins and ends inside a line, cut and pasted back', async ({ page }) => {
  await page.goto('/');
  await openNote(page, 'Copy');
  const from = NOTE.indexOf('Call') + 2;
  const to = NOTE.indexOf('deeper') + 3;
  await select(page, from, to);
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(() => view(page)).toBe(NOTE.slice(0, from) + NOTE.slice(to));
  await caretAt(page, from);
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => view(page)).toBe(NOTE);
});

test('the clipboard of another program pastes as its text', async ({ page }) => {
  await page.goto('/');
  await openNote(page, 'Copy');
  await select(page, 0, PASSAGE_END);
  await page.keyboard.press('ControlOrMeta+c');
  await caretAt(page, 'end');
  // Another program writes the clipboard: an HTML that names no copy of Plainva.
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.setData('text/plain', 'From elsewhere');
    data.setData('text/html', '<h1>From elsewhere</h1>');
    document.querySelector('.cm-content')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect.poll(() => view(page)).toBe(NOTE + 'From elsewhere');
});

test('dragging a passage within the note moves its Markdown', async ({ page }) => {
  await page.goto('/');
  await openNote(page, 'Copy');
  const from = NOTE.indexOf('## Steps');
  const to = NOTE.indexOf('\n', from);
  await select(page, from, to);
  // The engine's own drag events, with its own data transfer: what CodeMirror reads on a drop.
  const moved = await page.evaluate(([a, b]) => {
    const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
    const data = new DataTransfer();
    const start = v.coordsAtPos(a + 3)!;
    const endLine = v.state.doc.lineAt(v.state.doc.length - 1);
    const drop = v.coordsAtPos(endLine.from)!;
    const target = v.domAtPos(a + 3).node.parentElement;
    target.dispatchEvent(new DragEvent('dragstart', { dataTransfer: data, bubbles: true, cancelable: true, clientX: start.left, clientY: start.top + 2 }));
    v.contentDOM.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true, clientX: drop.left, clientY: drop.top + 2 }));
    return { html: data.getData('text/html').startsWith('<div data-plainva-copy='), endLineFrom: endLine.from, b };
  }, [from, to]);
  expect(moved.html).toBe(true);
  const passage = NOTE.slice(from, to);
  await expect.poll(() => view(page)).toBe((NOTE.slice(0, from) + NOTE.slice(to)).replace('END', passage + 'END'));
});

/** The menu's part (`codeMirrorSelectAll`) is there: from now on the menu's copy is the editor's own (`Editor.tsx`). */
const menuPartLoaded = (page: import('@playwright/test').Page) => expect(page.locator('html[data-pv-editor-menu="ready"]')).toHaveCount(1);

test('copy and paste from the app\'s own menu keep the Markdown too', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'the menu reads the clipboard through the clipboard API, which Playwright grants only in Chromium');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await openNote(page, 'Copy');
  await select(page, 0, PASSAGE_END);
  // A right click on selected text keeps the selection: the menu copies what is selected.
  await page.locator('.cm-line').first().getByText('Plan').click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => { const r = (document.querySelector('.cm-content') as any).cmTile.root.view.state.selection.main; return [r.from, r.to]; })).toEqual([0, PASSAGE_END]);
  // Until the menu's part is there, the menu copies the text it shows inside the click (review 4 of #209, F-G: WebKit
  // copies nothing after an awaited import). This test is about the editor's own copy: it waits for the part.
  await menuPartLoaded(page);
  await page.getByRole('menuitem', { name: /^(Copy|Kopieren)$/ }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).not.toBe('');
  await openNote(page, 'Target');
  await expect.poll(() => view(page)).toBe('Target\n');
  await caretAt(page, 'end');
  await page.locator('.cm-line').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^(Paste|Einfügen)$/ }).click();
  await expect.poll(() => view(page)).toBe('Target\n' + NOTE.slice(0, PASSAGE_END));
});

test('a copy from the app\'s own menu, pasted with the keyboard, keeps the Markdown (review 4 of #209)', async ({ page }) => {
  // In every engine, WebKit too: the menu's copy runs the editor's own copy inside the click, and the keyboard's paste
  // carries the formats in its event. (The menu's paste reads through the clipboard API, which Playwright grants in
  // Chromium alone: the test above.)
  await page.goto('/');
  await openNote(page, 'Copy');
  await select(page, 0, PASSAGE_END);
  await page.locator('.cm-line').first().getByText('Plan').click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => { const r = (document.querySelector('.cm-content') as any).cmTile.root.view.state.selection.main; return [r.from, r.to]; })).toEqual([0, PASSAGE_END]);
  await menuPartLoaded(page);
  await page.getByRole('menuitem', { name: /^(Copy|Kopieren)$/ }).click();
  await caretAt(page, 'end');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => view(page)).toBe(NOTE + NOTE.slice(0, PASSAGE_END));
});

test('a selection made with the mouse from the visible start of a heading shows the heading\'s marks, and the copy is what is selected (review 1, F9; review 2, H3)', async ({ page }) => {
  await page.goto('/');
  await openNote(page, 'Copy');
  const heading = NOTE.indexOf('## Steps');
  const deeper = NOTE.indexOf('deeper') + 'deeper'.length;
  await caretAt(page, NOTE.indexOf('END'));
  // The live preview hides `## ` while the caret is elsewhere: the person starts on the "S" they see.
  const [start, end] = await page.evaluate(([a, b]) => {
    const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
    const s = v.coordsAtPos(a + 3)!;
    const e = v.coordsAtPos(b)!;
    return [{ x: s.left + 1, y: (s.top + s.bottom) / 2 }, { x: e.right, y: (e.top + e.bottom) / 2 }];
  }, [heading, deeper]);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move((start.x + end.x) / 2, (start.y + end.y) / 2, { steps: 5 });
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  // While editing, the lines the selection touches show their marks: the person sees `## ` outside the selection.
  const shown = await page.evaluate((a) => {
    const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
    const line = v.domAtPos(a).node;
    const el = (line.nodeType === 1 ? line : line.parentElement).closest('.cm-line');
    return { text: el.textContent as string, from: v.state.selection.main.from as number };
  }, heading);
  expect(shown.text.startsWith('## Steps')).toBe(true);
  expect(shown.from).toBe(heading + 3);
  await page.keyboard.press('ControlOrMeta+c');
  await caretAt(page, 'end');
  await page.keyboard.press('ControlOrMeta+v');
  const pasted = (await view(page)).slice(NOTE.length);
  expect(pasted).toBe(NOTE.slice(heading + 3, deeper));
});

/**
 * A cut or copy without a selection takes the caret's whole line (CodeMirror's rule), in a real engine (review 4:
 * in jsdom a flush of the editor's input observer moved the caret, and the line taken was one higher). The caret is
 * set by a click into the text the person sees, as they do; the test then checks it stands in that line, so a click
 * the live preview takes elsewhere fails here and does not pass as a cut of another line.
 */
const LINES = [
  'Lines',
  '',
  '- first item',
  '- middle item',
  '- last item',
  '',
  '| Name | Value |',
  '| --- | --- |',
  '| alpha | one |',
  '| beta | two |',
  '',
  '> [!note] Callout title',
  '> callout body line',
  '> callout second line',
  '',
  'END',
  '',
].join('\n');

const caretLine = (page: Page) => page.evaluate(() => {
  const v = (document.querySelector('.cm-content') as any).cmTile.root.view;
  const r = v.state.selection.main;
  return { empty: r.empty as boolean, line: v.state.doc.lineAt(r.head).text as string };
});

async function openLines(page: Page) {
  await page.addInitScript((raw) => { (window as any).mockFs['/test-vault/Lines.md'] = raw; }, LINES);
  await page.goto('/');
  await openNote(page, 'Lines');
  await expect.poll(() => view(page)).toBe(LINES);
}

/** Clicks into the visible text `text` of the note, then waits until the caret stands, empty, in `line`. */
async function clickInto(page: Page, text: string, line: string) {
  await page.locator('.cm-content').getByText(text, { exact: false }).first().click();
  await expect.poll(() => caretLine(page)).toEqual({ empty: true, line });
}

// Not a row of a table: the live preview draws a table as a grid, and a click into a cell edits that cell in the
// grid's own field, never the note's line as source (the note's caret stays where it was; measured in Chromium and
// WebKit, 25.12.). A cut there is a cut in a field, not a line-wise cut of the editor.
for (const [name, text, line] of [
  ['a list item in the middle of a list', 'middle item', '- middle item'],
  ['a line in a callout', 'callout body line', '> callout body line'],
] as const) {
  test(`a cut without a selection in ${name} takes exactly that line, and a paste in the same place gives it back (review 4)`, async ({ page }) => {
    await openLines(page);
    await clickInto(page, text, line);
    await page.keyboard.press('ControlOrMeta+x');
    await expect.poll(() => view(page)).toBe(LINES.replace(`${line}\n`, ''));
    await page.keyboard.press('ControlOrMeta+v');
    await expect.poll(() => view(page)).toBe(LINES);
  });
}

test('a copy without a selection takes the caret\'s line, and pastes it as a line elsewhere (review 4)', async ({ page }) => {
  await openLines(page);
  await clickInto(page, 'last item', '- last item');
  await page.keyboard.press('ControlOrMeta+c');
  await expect.poll(() => view(page)).toBe(LINES);
  await caretAt(page, LINES.indexOf('END') + 1);
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => view(page)).toBe(LINES.replace('END', '- last item\nEND'));
});
