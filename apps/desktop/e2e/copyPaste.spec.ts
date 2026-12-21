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

test('copy and paste from the app\'s own menu keep the Markdown too', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'the menu reads the clipboard through the clipboard API, which Playwright grants only in Chromium');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  await openNote(page, 'Copy');
  await select(page, 0, PASSAGE_END);
  // A right click on selected text keeps the selection: the menu copies what is selected.
  await page.locator('.cm-line').first().getByText('Plan').click({ button: 'right' });
  await expect.poll(() => page.evaluate(() => { const r = (document.querySelector('.cm-content') as any).cmTile.root.view.state.selection.main; return [r.from, r.to]; })).toEqual([0, PASSAGE_END]);
  await page.getByRole('menuitem', { name: /^(Copy|Kopieren)$/ }).click();
  await openNote(page, 'Target');
  await caretAt(page, 'end');
  await page.locator('.cm-line').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^(Paste|Einfügen)$/ }).click();
  await expect.poll(() => view(page)).toBe('Target\n' + NOTE.slice(0, PASSAGE_END));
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
