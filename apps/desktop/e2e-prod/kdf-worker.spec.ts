import { readdirSync } from 'node:fs';
import { scryptSync } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { test, expect } from '../e2e/fixtures/clockedTest';

/**
 * The key derivation worker of the production bundle loads in the browser and derives the key a passphrase unlock
 * derives (2026-12-28: the shells' worker builds resolve a package entry's named imports to their modules since
 * `packageBarrels()` runs there too, and this file went from 482 KB to 30 KB). `deriveKekOffThread` falls back to the
 * main thread whenever the worker fails, so a broken worker would only show as a frozen window while unlocking: this
 * talks to the built file alone, without that fallback. A worker that answers with an error fails the test, as one
 * that does not load, does not answer, or derives another key. The key it must derive comes from Node's own scrypt,
 * not from the code under test.
 */
const ASSETS = fileURLToPath(new URL('../dist/assets/', import.meta.url));
const PARAMS = { algo: 'scrypt', N: 1 << 16, r: 8, p: 1 } as const;
const PASSPHRASE = 'Korrekt Pferd Batterie Heftklammer';
const SALT = Array.from({ length: 16 }, (_, i) => i * 7);

test('the key derivation worker of the production bundle loads and derives the key', async ({ page }) => {
  test.setTimeout(120_000);
  const workers = readdirSync(ASSETS).filter((file) => /^kdf\.worker.*\.js$/.test(file));
  expect(workers, 'one worker file in the bundle').toHaveLength(1);
  await page.route('**/__worker_probe', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('/__worker_probe');
  const reply = await page.evaluate(
    async ({ url, passphrase, salt, params }) =>
      await new Promise<unknown>((resolve) => {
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
        worker.postMessage({ id: 5, passphrase, salt, params });
      }),
    { url: `/assets/${workers[0]}`, passphrase: PASSPHRASE, salt: SALT, params: PARAMS },
  );
  const expected = [...scryptSync(Buffer.from(PASSPHRASE.normalize('NFC'), 'utf8'), Buffer.from(SALT), 32, { N: PARAMS.N, r: PARAMS.r, p: PARAMS.p, maxmem: 256 * 1024 * 1024 })];
  expect(reply).toEqual({ id: 5, ok: true, kek: expected });
});
