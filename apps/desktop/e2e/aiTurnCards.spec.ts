/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';
import { installMailMock } from './fixtures/mailMock';

/**
 * The conversation as cards on the desktop (plan KI-Gespräch, package 1; mockup KI_Gespraech_2026-12-07, direction 2),
 * in Chromium and in WebKit (`playwright.webkit.config.ts`): in the right column the user's message and the answer are
 * cards with a head, the steps stand in one line, the source a chip, and Copy at the answer, at a code block and under
 * a table each put their own text on the clipboard and show a check. The phone's twin:
 * apps/mobile/e2e-prod/ai-cards.spec.ts.
 *
 * The app runs on the shared Tauri mock of `fixtures/mailMock.ts` (the one `mailFieldsOrder.spec.ts` runs both engines
 * on), with the AI's settings seeded in its store; the provider stands in at the app's `ai_http` command (as the
 * conversation tests of `smoke.spec.ts` do); the
 * clipboard is the page's own, read back through a stand-in for `navigator.clipboard.writeText` — the same in both
 * engines, which grant the real one differently.
 */

test.use({ viewport: { width: 1400, height: 900 }, hasTouch: false });

const sse = (events: Array<[string, unknown]>) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
const says = (text: string) => sse([
  ['message_start', { type: 'message_start', message: { usage: { input_tokens: 40 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }],
  ['message_stop', { type: 'message_stop' }],
]);
/** A turn that reads the note whole before it answers. */
const reads = (path: string) => sse([
  ['message_start', { type: 'message_start', message: { usage: { input_tokens: 40 } } }],
  ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'r1', name: 'read_note', input: {} } }],
  ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ path }) } }],
  ['content_block_stop', { type: 'content_block_stop', index: 0 }],
  ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
  ['message_stop', { type: 'message_stop' }],
]);

const TABLE = '| Page | Open |\n|---|---:|\n| Start | 2 |\n| Prices | 1 |';
const ANSWER = `## Status\n\nThree feature pages instead of six; see [[Website relaunch]].\n\n\`\`\`js\nconst hero = "Your notes, plain Markdown.";\n\`\`\`\n\n${TABLE}`;

/** A provider that fails with a server error: the request arrived and was turned down (a failure card, never "nothing was sent"). */
const FAILS = 'HTTP500';

async function withAi(page: Page, script: string[]) {
  await installMailMock(page);
  await page.addInitScript(({ script }) => {
    const store: Record<string, unknown> = { ai: { enabled: true, providers: ['anthropic'], profiles: { balanced: { providerId: 'anthropic', model: 'm-1' } } } };
    (window as any).mockFs['/test-vault/Website relaunch.md'] = '# Website relaunch\n\nThe new site explains what Plainva is, with real screenshots.\n\n- Three feature pages instead of six\n- Screenshots are missing\n';
    const copied: string[] = [];
    (window as any).__copied = copied;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text: string) => void copied.push(text) } });
    const orig = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'ai_key_present') return true;
      if (cmd === 'plugin:store|get' && Object.prototype.hasOwnProperty.call(store, args.key)) return [store[args.key], true];
      if (cmd === 'plugin:store|set' && String(args.key).startsWith('ai')) {
        store[args.key] = args.value;
        return null;
      }
      if (cmd === 'ai_http') {
        const text = script.shift();
        const send = (chunk: unknown) => args.onEvent.onmessage(chunk);
        if (text === undefined) send({ type: 'failed', code: 'network', message: 'offline' });
        // As the native egress says a status that is no success (ai_egress.rs, `AiChunk::HttpError`): one chunk, never a stream.
        else if (text === 'HTTP500') send({ type: 'httpError', status: 500, body: '{"error":{"message":"internal error"}}' });
        else { send({ type: 'open', status: 200 }); send({ type: 'data', text }); send({ type: 'done' }); }
        return null;
      }
      return orig(cmd, args, options);
    };
  }, { script });
}
const copied = (page: Page) => page.evaluate(() => ((window as any).__copied as string[]).at(-1) ?? null);

for (const scheme of ['light', 'dark'] as const) {
  test(`the conversation as cards in the column, ${scheme}: heads, steps line, source chip, Copy at answer, code and table`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await withAi(page, [reads('Website relaunch.md'), says(ANSWER)]);
    await page.goto('/');
    await expect(page.getByText('Website relaunch', { exact: true })).toBeVisible({ timeout: 20000 });
    await page.getByText('Website relaunch', { exact: true }).click();
    await expect(page.locator('.cm-content').first()).toContainText('Three feature pages');
    await page.keyboard.press('Control+j');
    const dock = page.getByTestId('ai-dock');
    await dock.getByTestId('ai-input').fill('Summarize this note and tell me what is next.');
    await dock.getByTestId('ai-send').click();
    await dock.getByTestId('ai-consent-send').click();
    const card = dock.getByTestId('ai-answer-card').last();
    await expect(card.getByText('Three feature pages instead of six', { exact: false })).toBeVisible();

    await expect(dock.getByTestId('ai-user-card').locator('.pv-ai-cardhead')).toContainText(/You|Du/);
    await expect(card.locator('.pv-ai-cardhead')).toContainText(/Plainva AI|Plainva KI/);
    await expect(card.getByTestId('ai-steps-line')).toHaveText(/1 note read|1 Notiz gelesen/);
    await expect(card.getByTestId('ai-source')).toHaveText(['Website relaunch']);
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath(`ai-cards-column-${scheme}.png`), animations: 'disabled' });

    await card.getByTestId('ai-copy').click();
    expect(await copied(page)).toBe(ANSWER);
    await expect(card.getByTestId('ai-copy')).toHaveAttribute('data-copied', 'true');
    await card.getByTestId('ai-code-copy').click();
    expect(await copied(page)).toBe('const hero = "Your notes, plain Markdown.";');
    await card.getByTestId('ai-table-copy').click();
    expect(await copied(page)).toBe(TABLE);
    // The column the delimiter row aligns right stands right.
    const align = await card.getByTestId('ai-table').locator('td').nth(1).evaluate((td) => getComputedStyle(td).textAlign);
    expect(align).toBe('right');
    // The steps line opens to the list of steps.
    await card.getByTestId('ai-steps-line').click();
    await expect(card.locator('.pv-ai-step')).toHaveCount(1);
  });
}

/** Every bundled theme in each of its modes, and LCARS in each of its variants (themeRegistry.ts). */
const THEMES: Array<{ name: string; mode: 'light' | 'dark'; variant?: string }> = [
  ...['petrol', 'nord', 'solarized', 'gruvbox', 'catppuccin', 'paper', 'sepia', 'forest', 'high-contrast'].flatMap((name) => (['light', 'dark'] as const).map((mode) => ({ name, mode }))),
  ...['midnight', 'phosphor-green', 'phosphor-amber'].map((name) => ({ name, mode: 'dark' as const })),
  { name: 'win95', mode: 'light' },
  ...['make-it-so', 'live-long', 'engage', 'resistance', 'tea', 'fascinating', 'space-frontier', 'hailing', 'beam-me-up', 'darmok', 'qapla', 'four-lights', 'red-alert'].map((variant) => ({ name: 'lcars', mode: 'dark' as const, variant })),
];

/**
 * The contrast of an element's text against what it stands on, as WCAG 2 counts it: its colour and every background
 * up the tree composited by their alpha, from the page's own white or black.
 */
async function contrasts(page: Page, selectors: Record<string, string>): Promise<Record<string, number | null>> {
  return page.evaluate((selectors) => {
    // Any colour syntax the engine returns (rgb(), color(srgb …), oklab() of a color-mix) as sRGB bytes, by the engine itself.
    const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    const rgba = (value: string): [number, number, number, number] => {
      ink.clearRect(0, 0, 1, 1);
      ink.fillStyle = 'rgba(0, 0, 0, 0)';
      ink.fillStyle = value;
      ink.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ink.getImageData(0, 0, 1, 1).data;
      // getImageData gives the colour itself (not premultiplied) and its alpha.
      return [r!, g!, b!, a! / 255];
    };
    const over = (top: number[], below: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + below[i]! * (1 - top[3]!));
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const out: Record<string, number | null> = {};
    for (const [name, selector] of Object.entries(selectors)) {
      const el = document.querySelector(selector);
      if (!el) { out[name] = null; continue; }
      const layers: number[][] = [];
      for (let node: Element | null = el; node; node = node.parentElement) layers.push(rgba(getComputedStyle(node).backgroundColor));
      let bg = document.documentElement.getAttribute('data-theme') === 'dark' ? [0, 0, 0] : [255, 255, 255];
      for (const layer of layers.reverse()) bg = over(layer, bg);
      const fg = over(rgba(getComputedStyle(el).color), bg);
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      out[name] = Math.round(((hi! + 0.05) / (lo! + 0.05)) * 100) / 100;
    }
    return out;
  }, selectors);
}

test('the heads of the cards read in every theme, and headings stand above the text (review ki-chat-1-turn-1, rules 2 and 3)', async ({ page }) => {
  test.setTimeout(180_000);
  await withAi(page, [reads('Website relaunch.md'), says(`### Next\n\nThe text under it.\n\n## Status\n\nMore text.`), FAILS]);
  await page.goto('/');
  await expect(page.getByText('Website relaunch', { exact: true })).toBeVisible({ timeout: 20000 });
  await page.getByText('Website relaunch', { exact: true }).click();
  await page.keyboard.press('Control+j');
  const dock = page.getByTestId('ai-dock');
  await dock.getByTestId('ai-input').fill('What is next?');
  await dock.getByTestId('ai-send').click();
  await dock.getByTestId('ai-consent-send').click();
  const card = dock.getByTestId('ai-answer-card').last();
  await expect(card.getByText('The text under it.')).toBeVisible();
  // No heading is smaller than the text it heads.
  const sizes = await card.evaluate((el) => {
    const px = (sel: string) => parseFloat(getComputedStyle(el.querySelector(sel)!).fontSize);
    return { text: px('.pv-ai-answer p:not(.pv-ai-heading)'), lg: px('.pv-ai-heading--lg'), md: px('.pv-ai-heading--md') };
  });
  expect(sizes.md).toBeGreaterThan(sizes.text);
  expect(sizes.lg).toBeGreaterThan(sizes.md);
  // A second question the provider turns down: a failure card with its sender.
  await dock.getByTestId('ai-input').fill('And the prices?');
  await dock.getByTestId('ai-send').click();
  const consent = dock.getByTestId('ai-consent-send');
  if (await consent.isVisible({ timeout: 2000 }).catch(() => false)) await consent.click();
  await expect(dock.getByTestId('ai-error-card')).toBeVisible();
  const heads = {
    user: '[data-testid="ai-dock"] .pv-ai-card--user > .pv-ai-cardhead',
    answer: '[data-testid="ai-dock"] .pv-ai-card--answer > .pv-ai-cardhead',
    steps: '[data-testid="ai-dock"] .pv-ai-stepsline',
    error: '[data-testid="ai-dock"] .pv-ai-card--error > .pv-ai-cardhead',
  };
  // Colours are read as they stand, not halfway through a button's fade from the theme before.
  await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; }' });
  const table: string[] = [];
  const below: string[] = [];
  for (const theme of THEMES) {
    await page.evaluate(({ name, mode, variant }) => {
      const root = document.documentElement;
      root.setAttribute('data-theme-name', name);
      root.setAttribute('data-theme', mode);
      if (variant) root.setAttribute('data-theme-variant', variant);
      else root.removeAttribute('data-theme-variant');
    }, theme);
    const measured = await contrasts(page, heads);
    const label = `${theme.name}${theme.variant ? `/${theme.variant}` : ''} ${theme.mode}`;
    // The user card's ink as sRGB, so a list of what each theme draws can be read beside its ratio.
    const userInk = await page.evaluate((selector) => {
      const ink = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
      ink.fillStyle = getComputedStyle(document.querySelector(selector)!).color;
      ink.fillRect(0, 0, 1, 1);
      return `#${[...ink.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
    }, heads.user);
    table.push(`${label}: ${Object.entries(measured).map(([k, v]) => `${k} ${v}`).join(', ')}, user ink ${userInk}`);
    for (const [k, v] of Object.entries(measured)) if (v === null || v < 4.5) below.push(`${label} ${k} ${v}`);
  }
  await test.info().attach('card-head-contrast.txt', { body: table.join('\n'), contentType: 'text/plain' });
  if (process.env.PLAINVA_EVIDENCE) console.log(table.join('\n'));
  expect(below).toEqual([]);
});
