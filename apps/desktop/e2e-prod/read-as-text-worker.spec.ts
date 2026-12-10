import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../e2e/fixtures/clockedTest';

/**
 * The editor's scan worker of the production bundle loads in the browser and answers (review of L14, round nine,
 * F-2). Built with the client's conditions alone it had failed as it loaded (`document is not defined`), and every
 * scan fell back to the editor's thread without a word; `workerBundles.test.ts` builds it as each shell does and runs
 * it on a thread of Node, this runs the shell's own build in its browser. A worker that answers with an error fails
 * the test, as one that does not load or does not answer.
 */
const ASSETS = fileURLToPath(new URL('../dist/assets/', import.meta.url));

test("the editor's scan worker of the production bundle loads and answers", async ({ page }) => {
  test.setTimeout(120_000);
  const workers = readdirSync(ASSETS).filter((file) => /^readAsTextWorker.*\.js$/.test(file));
  expect(workers, 'one worker file in the bundle').toHaveLength(1);
  await page.route('**/__worker_probe', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/__worker_probe');
  const reply = await page.evaluate(async (url) => {
    const text = `# Title\n\n${Array.from({ length: 20000 }, (_, i) => `- [ ] item ${i} [[Note ${i}]]`).join('\n')}\n`;
    return await new Promise<unknown>((resolve) => {
      const worker = new Worker(url, { type: 'module' });
      const timer = setTimeout(() => resolve({ failed: 'no answer in 60 s' }), 60_000);
      worker.onerror = (event) => {
        clearTimeout(timer);
        resolve({ failed: String((event as ErrorEvent).message || 'error') });
      };
      worker.onmessage = (event) => {
        clearTimeout(timer);
        resolve(event.data);
      };
      // The phone's budget (`NOTE_BUDGET`), a quarter of the desktop's: the note is over it, and its blocks are read as text.
      worker.postMessage({ id: 7, text, budget: 25_710_000 });
    });
  }, `/assets/${workers[0]}`);
  expect(reply).toMatchObject({ id: 7 });
  expect(reply).not.toHaveProperty('error');
  expect((reply as { ranges: unknown[] }).ranges.length).toBeGreaterThan(0);
});
