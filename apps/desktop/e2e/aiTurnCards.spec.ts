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
