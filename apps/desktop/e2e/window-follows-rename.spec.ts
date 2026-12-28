/* eslint-disable @typescript-eslint/no-explicit-any */
import { test, expect, type Page } from './fixtures/clockedTest';

/**
 * A window follows a rename made anywhere in the vault (issue #209).
 *
 * The page is an auxiliary window (`?win=aux…`) with a stub owner behind the
 * event plugin, as in aux-shell.spec.ts. The owner's chain tells every window
 * of a move that landed (`path-changed`); the stub sends that broadcast the
 * way the real owner does. What the fixture cannot show: two real OS windows
 * at once, and the central window's side of the same broadcast — those are
 * held by the unit tests of the editor and the tab strips.
 */

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  page.on('console', (msg) => { if (msg.type() === 'error' || msg.type() === 'warning') console.log('PAGE ' + msg.type().toUpperCase() + ':', msg.text().slice(0, 300)); });
  await page.addInitScript(() => {
    (window as any).mockFs = {
      '/test-vault': { isDir: true },
      '/test-vault/.plainva': { isDir: true },
      '/test-vault/Doc.md': '# Doc\n\naktuelle Fassung',
      '/test-vault/Welcome.md': '# Hello\nWelcome to the mock vault!',
    };
    /** What the stub owner was asked over the bus, in order. */
    (window as any).__rpc = [] as Array<{ kind: string; args: any }>;

    // --- the event plugin, with a stub owner behind it -----------------------
    const callbacks = new Map<number, (e: unknown) => void>();
    const listeners = new Map<string, number>();
    /** Every handler of the bus's broadcast event: each `onBroadcast` listens on its own. */
    const broadcastHandlers: number[] = [];
    let nextId = 0;
    /** The stub owner's broadcast to this window, as the real owner's chain sends it (`path-changed`). */
    // Numbered as the real owner numbers what it tells (`stampPathChange`): the
    // window tells the changes in this order (second review, F8).
    let told = 0;
    /** As a window opened after the owner had told `k` changes (first review of the follow-up, H1). */
    (window as any).__skipTold = (k: number) => { told += k; };
    (window as any).__countAsked = 0;
    /** What the stub owner told, by number: it judges a write across a gap in a window's record as the owner does (`pathUntouchedSince`). */
    const toldLog: Array<{ n: number; change: any }> = [];
    (window as any).__toldLog = toldLog;
    /** Second review of the follow-up: sends a change under an explicit number, as a swapped or late delivery would come. */
    (window as any).__sendN = (n: number, change: unknown) => {
      told = Math.max(told, n);
      toldLog.push({ n, change });
      for (const id of broadcastHandlers) callbacks.get(id)?.({ event: 'pv:broadcast', id: 0, payload: { from: 'main', channel: 'path-changed', vaultPath: '/test-vault', payload: { change, n, epoch: 'stub-owner' } } });
    };
    /** The stub owner's count says `told` when it handles the question; its reply waits `__countDelay` ms. */
    (window as any).__countDelay = 0;
    (window as any).__countEpoch = 'stub-owner';
    (window as any).__countLog = [] as number[];
    const broadcast = (channel: string, payload: any) => {
      if (channel === 'path-changed') {
        payload = { ...payload, n: ++told, epoch: 'stub-owner' };
        toldLog.push({ n: payload.n, change: payload.change });
      }
      for (const id of broadcastHandlers) callbacks.get(id)?.({ event: 'pv:broadcast', id: 0, payload: { from: 'main', channel, vaultPath: '/test-vault', payload } });
    };
    /**
     * Moves a file twice as the owner's chain would, and says both - the
     * second first, as the bus may deliver two broadcasts of one window
     * (Tauri runs every emit as its own task; second review, F8).
     */
    (window as any).__moveTwiceToldSwapped = (from: string, between: string, to: string) => {
      const fs = (window as any).mockFs;
      fs['/test-vault/' + to] = fs['/test-vault/' + from];
      delete fs['/test-vault/' + from];
      const first = ++told, second = ++told;
      const send = (n: number, change: unknown) => {
        for (const id of broadcastHandlers) callbacks.get(id)?.({ event: 'pv:broadcast', id: 0, payload: { from: 'main', channel: 'path-changed', vaultPath: '/test-vault', payload: { change, n, epoch: 'stub-owner' } } });
      };
      send(second, { kind: 'moved', from: between, to });
      send(first, { kind: 'moved', from, to: between });
    };
    /** Says a move the stub already made (late word from the owner). */
    (window as any).__tell = (from: string, to: string) => broadcast('path-changed', { change: { kind: 'moved', from, to } });
    (window as any).__broadcastOther = (channel: string, payload: unknown) => {
      for (const id of broadcastHandlers) callbacks.get(id)?.({ event: 'pv:broadcast', id: 0, payload: { from: 'main', channel, vaultPath: '/other-vault', payload } });
    };
    /** Moves a file of the mock vault, as another window's rename would, and says so when asked to. */
    (window as any).__move = (from: string, to: string, tell: boolean) => {
      const fs = (window as any).mockFs;
      fs['/test-vault/' + to] = fs['/test-vault/' + from];
      delete fs['/test-vault/' + from];
      if (tell) broadcast('path-changed', { change: { kind: 'moved', from, to } });
    };
    /** Whether the stub owner says the moves it makes itself (the real one always does). */
    (window as any).__tellOwnRenames = true;
    (window as any).__holdSaves = false;
    (window as any).__releaseSaves = [] as Array<() => void>;
    /** Removes a file of the mock vault, as another window's deletion would, and says so. */
    (window as any).__remove = (path: string) => {
      delete (window as any).mockFs['/test-vault/' + path];
      broadcast('path-changed', { change: { kind: 'removed', path } });
    };
    const answer = (kind: string, args: any): unknown => {
      const fs = (window as any).mockFs;
      const abs = (p: string) => (String(p).startsWith('/') ? String(p) : '/test-vault/' + String(p));
      if (kind === 'write') {
        fs[abs(args.path)] = String(args.content);
        return null;
      }
      // The owner's chain refuses an editor save into a path that is gone (issue #110): never recreated.
      if (kind === 'editor-write') {
        if (fs[abs(args.path)] === undefined && args.baseText !== null) throw new Error('File not found: ' + args.path);
        fs[abs(args.path)] = String(args.content);
        return { stored: String(args.content), session: null };
      }
      if (kind === 'rename') {
        (window as any).__move(args.from, args.to, (window as any).__tellOwnRenames);
        return null;
      }
      // Where the owner's count stands; an owner that does not answer (`__noCount`) leaves the window to wait.
      if (kind === 'path-change-count') {
        (window as any).__countAsked += 1;
        if ((window as any).__noCount) throw new Error('unknown request: path-change-count');
        (window as any).__countLog.push(told);
        return { epoch: (window as any).__countEpoch, n: told };
      }
      if (kind === 'path-untouched-since') {
        (window as any).__untouchedAsked = ((window as any).__untouchedAsked ?? 0) + 1;
        if (args.epoch !== 'stub-owner' || args.n > told) return false;
        const touches = (c: any) => c.kind === 'removed'
          ? args.path === c.path || args.path.startsWith(c.path + '/')
          : args.path === c.from || args.path.startsWith(c.from + '/') || args.path === c.to || args.path.startsWith(c.to + '/');
        return !toldLog.some((e) => e.n > args.n && touches(e.change));
      }
      if (kind === 'reveal-in-tree') return { where: 'owner' };
      if (kind === 'open-content') return { where: 'caller' };
      if (kind === 'focus-content') return false;
      if (kind === 'workspace-status') return null;
      if (kind === 'bookmarks-list' || kind === 'rename-bookmarks') return [];
      return null;
    };

    // `unlisten` goes through the event plugin's own internals, not invoke.
    (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
    (window as any).__TAURI_INTERNALS__ = {
      plugins: { path: { sep: '/' } },
      // `getCurrentWindow()` reads its label from here — the bus transport
      // needs it before anything else in a client window.
      metadata: { currentWindow: { label: 'aux-1' }, currentWebview: { label: 'aux-1', windowLabel: 'aux-1' } },
      transformCallback: (cb: (e: unknown) => void) => {
        nextId += 1;
        callbacks.set(nextId, cb);
        return nextId;
      },
      invoke: async (cmd: string, args: any, options: any) => {
        const fs = (window as any).mockFs;

        if (cmd === 'plugin:event|listen') {
          listeners.set(String(args.event), Number(args.handler));
          if (String(args.event) === 'pv:broadcast') broadcastHandlers.push(Number(args.handler));
          return Number(args.handler);
        }
        if (cmd === 'plugin:event|unlisten') return null;
        if (cmd === 'plugin:event|emit_to' || cmd === 'plugin:event|emit') {
          if (String(args.event) === 'pv:rpc') {
            const env = args.payload;
            (window as any).__rpc.push({ kind: env.kind, args: env.args });
            // An editor save can be held at the owner (`__holdSaves`): the move then lands while it is on its way.
            const held = env.kind === 'editor-write' && (window as any).__holdSaves ? new Promise<void>((resolve) => { (window as any).__releaseSaves.push(resolve); })
              : env.kind === 'path-change-count' && (window as any).__countDelay > 0 ? new Promise<void>((resolve) => setTimeout(resolve, (window as any).__countDelay)) : Promise.resolve();
            void held.then(() => {
              let reply: any;
              try { reply = { id: env.id, ok: true, value: answer(env.kind, env.args) }; }
              catch (e) { reply = { id: env.id, ok: false, error: e instanceof Error ? e.message : String(e) }; }
              const id = listeners.get('pv:rpc-reply');
              const cb = id ? callbacks.get(id) : undefined;
              if (cb) setTimeout(() => cb({ event: 'pv:rpc-reply', id: 0, payload: reply }), 0);
            });
          }
          return null;
        }
        if (String(cmd).startsWith('plugin:window|')) return null;

        if (cmd === 'plugin:path|normalize') {
          let p = args.path.replace(/\\/g, '/');
          while (p.includes('//')) p = p.replace('//', '/');
          return p;
        }
        if (cmd === 'plugin:path|join') return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
        if (cmd === 'plugin:path|resolve_directory') return '/appdata';

        if (cmd === 'plugin:store|load') return 1;
        if (cmd === 'plugin:app|version') return '9.9.9';
        if (cmd === 'plugin:store|get') {
          if (args.key === 'whatsNewSeenVersion') return ['9.9.9', true];
          return [null, false];
        }
        if (cmd === 'plugin:store|set' || cmd === 'plugin:store|save') return null;

        if (cmd === 'plugin:dialog|ask' || cmd === 'plugin:dialog|confirm') return true;
        if (cmd === 'plugin:dialog|message') return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';

        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
          const q = String(args.query);
          if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
            return Object.keys(fs)
              .filter((p) => !fs[p].isDir && p.startsWith('/test-vault/') && !p.startsWith('/test-vault/.plainva'))
              .map((p) => {
                const rel = p.replace('/test-vault/', '');
                return { path: rel, title: rel.split('/').pop()!.replace(/\.md$/i, ''), mode: 'note' };
              });
          }
          return [];
        }
        if (cmd === 'plugin:sql|select_one') return null;
        if (cmd === "register_write_root") return "mock-root:" + String(args.path).replace(/\/$/, "");

        if (cmd === 'plugin:fs|exists') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          return !!fs[p];
        }
        if (cmd === 'plugin:fs|stat') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const file = fs[p];
          if (!file) throw new Error('File not found');
          return { isDir: !!file.isDir, isFile: !file.isDir, mtime: Date.now(), size: typeof file === 'string' ? file.length : 0 };
        }
        if (cmd === 'plugin:fs|read_dir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const entries: Record<string, { name: string; isDirectory: boolean; isFile: boolean; isSymlink: boolean }> = {};
          for (const path of Object.keys(fs)) {
            if (path !== p && path.startsWith(p + '/')) {
              const name = path.substring(p.length + 1).split('/')[0];
              if (!entries[name]) {
                const isDir = !!fs[`${p}/${name}`]?.isDir;
                entries[name] = { name, isDirectory: isDir, isFile: !isDir, isSymlink: false };
              }
            }
          }
          return Object.values(entries);
        }
        if (cmd === 'plugin:fs|read_text_file' || cmd === 'plugin:fs|read_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || '');
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const content = fs[p];
          if (content === undefined || content.isDir) throw new Error('File not found');
          return Array.from(new TextEncoder().encode(content));
        }
        // A client window never writes locally — every save goes over the bus
        // to the stub owner above. Should one slip through, it fails loudly.
        if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file' || cmd === 'write_file_atomic') {
          throw new Error('a client window wrote locally: ' + cmd);
        }
        if (cmd === 'plugin:fs|watch') return 1;
        if (cmd === 'plugin:fs|unwatch') return null;

        return null;
      },
    };
  });
});

const AUX_URL = '/?win=aux&vault=%2Ftest-vault&content=Doc.md&label=aux-1';

/** Opens the auxiliary window; `toldBefore`: the owner told that many changes before it, a window opened late (first review of the follow-up, H1). */
async function openAuxNote(page: Page, toldBefore = 0, countDelay = 0) {
  if (toldBefore || countDelay) {
    await page.addInitScript(([k, d]) => { (window as any).__skipTold(k); (window as any).__countDelay = d; }, [toldBefore, countDelay] as const);
  }
  await page.goto(AUX_URL);
  await expect(page.getByTestId('aux-titlebar')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.cm-content').first()).toContainText('aktuelle Fassung', { timeout: 15000 });
}

const rpc = (page: Page) => page.evaluate(() => (window as any).__rpc as Array<{ kind: string; args: any }>);
const file = (page: Page, path: string) => page.evaluate((p) => (window as any).mockFs['/test-vault/' + p] as string | undefined, path);
const movedOutside = /Moved outside Plainva|Außerhalb von Plainva verschoben/;

test('a rename in another window takes this window\'s tab along, with the text typed here', async ({ page }) => {
  await openAuxNote(page);
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' getippt');
  // Another window renames the note before this one saved: the owner says so.
  await page.evaluate(() => (window as any).__move('Doc.md', 'Doc 2027.md', true));

  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc 2027', { timeout: 10000 });
  await expect.poll(() => file(page, 'Doc 2027.md'), { timeout: 10000 }).toContain('getippt');
  // Never a save at the old place, never a second note there.
  expect(await file(page, 'Doc.md')).toBeUndefined();
  expect((await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === 'Doc.md' && String(r.args.content).includes('getippt'))).toEqual([]);
  await expect(page.locator('.cm-content').first()).toContainText('getippt');
  await expect(page.getByText(movedOutside)).toHaveCount(0);
});

test('a clean tab follows a rename in another window', async ({ page }) => {
  await openAuxNote(page);
  await page.evaluate(() => (window as any).__move('Doc.md', 'Doc 2027.md', true));
  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc 2027', { timeout: 10000 });
  await expect(page.locator('.cm-content').first()).toContainText('aktuelle Fassung');
  await expect(page.getByText(movedOutside)).toHaveCount(0);
});

test('the window\'s own rename retargets its tab, and is no move outside Plainva', async ({ page }) => {
  await openAuxNote(page);
  // The tab follows from the rename itself here, not from the owner's word.
  await page.evaluate(() => { (window as any).__tellOwnRenames = false; });
  await page.getByTestId('editor-menu-btn').click();
  await page.getByTestId('editor-menu-rename').click();
  const field = page.locator('.pv-modal input').first();
  await field.fill('Doc renamed');
  await field.press('Enter');

  await expect.poll(async () => (await rpc(page)).filter((r) => r.kind === 'rename').map((r) => r.args.to), { timeout: 10000 }).toEqual(['Doc renamed.md']);
  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc renamed', { timeout: 10000 });
  await page.waitForTimeout(1500);
  await expect(page.getByText(movedOutside)).toHaveCount(0);
});

/** Types at the end of the note. */
async function typeAtEnd(page: Page, text: string) {
  await page.locator('.cm-content').first().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(text);
}
const savesTo = async (page: Page, path: string, part: string) =>
  (await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === path && String(r.args.content).includes(part)).length;

test('the move lands while this window\'s save is on its way: the text is under the new name once, never under the old', async ({ page }) => {
  await openAuxNote(page);
  await page.evaluate(() => { (window as any).__holdSaves = true; });
  await typeAtEnd(page, ' unterwegs');
  // The autosave goes out and waits at the owner.
  await expect.poll(() => savesTo(page, 'Doc.md', 'unterwegs'), { timeout: 10000 }).toBe(1);
  // The owner's lock lets the save land first, then the rename moves the file with it.
  await page.evaluate(() => {
    (window as any).__holdSaves = false;
    for (const release of (window as any).__releaseSaves.splice(0)) release();
  });
  await expect.poll(() => file(page, 'Doc.md'), { timeout: 10000 }).toContain('unterwegs');
  await page.evaluate(() => (window as any).__move('Doc.md', 'Doc 2027.md', true));

  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc 2027', { timeout: 10000 });
  expect(await file(page, 'Doc.md')).toBeUndefined();
  expect((await file(page, 'Doc 2027.md'))?.split('unterwegs').length).toBe(2);
  await expect(page.getByText(movedOutside)).toHaveCount(0);
});

test('a save refused after the move does not lose the text: it lands under the new name once the move is heard', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' danach');
  // The move lands, unheard for now: the autosave goes to the old place and is refused.
  await page.evaluate(() => (window as any).__move('Doc.md', 'Doc 2027.md', false));
  await expect.poll(() => savesTo(page, 'Doc.md', 'danach'), { timeout: 10000 }).toBeGreaterThan(0);
  expect(await file(page, 'Doc.md')).toBeUndefined();
  // Now the owner's word arrives.
  await page.evaluate(() => (window as any).__tell('Doc.md', 'Doc 2027.md'));
  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc 2027', { timeout: 10000 });
  await expect.poll(() => file(page, 'Doc 2027.md'), { timeout: 10000 }).toContain('danach');
  expect(await file(page, 'Doc.md')).toBeUndefined();
  expect((await file(page, 'Doc 2027.md'))?.split('danach').length).toBe(2);
});

test('two renames in a row, and back again, carry the text to where the note is in the end', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' zweimal');
  await page.evaluate(() => {
    (window as any).__move('Doc.md', 'B.md', true);
    (window as any).__move('B.md', 'C.md', true);
  });
  await expect(page.getByTestId('aux-titlebar')).toContainText('C', { timeout: 10000 });
  await expect.poll(() => file(page, 'C.md'), { timeout: 10000 }).toContain('zweimal');
  for (const gone of ['Doc.md', 'B.md']) expect(await file(page, gone)).toBeUndefined();

  await typeAtEnd(page, ' zurueck');
  await page.evaluate(() => {
    (window as any).__move('C.md', 'Doc.md', true);
  });
  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc', { timeout: 10000 });
  await expect.poll(() => file(page, 'Doc.md'), { timeout: 10000 }).toContain('zurueck');
  for (const gone of ['B.md', 'C.md']) expect(await file(page, gone)).toBeUndefined();
  expect((await file(page, 'Doc.md'))?.split('zweimal').length).toBe(2);
  // The journal entry under each old name is settled, not left behind to be offered again.
  const clears = (await rpc(page)).filter((r) => r.kind === 'draft-clear').map((r) => r.args.notePath);
  expect(clears).toEqual(expect.arrayContaining(['Doc.md', 'C.md']));
});

test('two renames told swapped: the tab and its text follow them in the order they landed (second review, F8)', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' vertauscht');
  // Doc to Zwischen, then Zwischen to Ende; the second word arrives first.
  await page.evaluate(() => (window as any).__moveTwiceToldSwapped('Doc.md', 'Zwischen.md', 'Ende.md'));
  await expect(page.getByTestId('aux-titlebar')).toContainText('Ende', { timeout: 10000 });
  await expect.poll(() => file(page, 'Ende.md'), { timeout: 10000 }).toContain('vertauscht');
  for (const gone of ['Doc.md', 'Zwischen.md']) expect(await file(page, gone)).toBeUndefined();
});

test('a note deleted in another window keeps the text typed here and says the file is gone, recreating nothing', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' behalten');
  await page.evaluate(() => (window as any).__remove('Doc.md'));
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });
  // Deleted through Plainva, in another window: the card says "deleted" (Fassung B).
  await expect(page.getByTestId('editor-vanished')).toContainText(/This file was deleted\. Your unsaved changes are kept here\.|Diese Datei wurde gelöscht\. Deine ungespeicherten Änderungen bleiben hier erhalten\./);
  await expect(page.locator('.cm-content').first()).toContainText('behalten');
  await page.waitForTimeout(2500);
  expect(await file(page, 'Doc.md')).toBeUndefined();
});

test('another vault\'s move is nothing to this window', async ({ page }) => {
  await openAuxNote(page);
  // The same name moves in another vault; this vault's file stays.
  await page.evaluate(() => (window as any).__broadcastOther('path-changed', { change: { kind: 'moved', from: 'Doc.md', to: 'Elsewhere.md' }, n: 1, epoch: 'stub-owner' }));
  await page.waitForTimeout(1500);
  await expect(page.getByTestId('aux-titlebar')).toContainText('Doc');
  await expect(page.getByTestId('aux-titlebar')).not.toContainText('Elsewhere');
});

test('an older move of another note away from the name is never where the text goes (first review, H1)', async ({ page }) => {
  await openAuxNote(page);
  // R lives at "Notiz.md" and moves away to "Alt.md"; this window hears it.
  await page.evaluate(() => {
    (window as any).mockFs['/test-vault/Notiz.md'] = 'R text, never this window\'s\n';
    (window as any).__move('Notiz.md', 'Alt.md', true);
  });
  await page.waitForTimeout(500);
  // Then this window's note, with unsaved text, is renamed onto the freed name.
  await typeAtEnd(page, ' meins');
  await page.evaluate(() => (window as any).__move('Doc.md', 'Notiz.md', true));

  await expect(page.getByTestId('aux-titlebar')).toContainText('Notiz', { timeout: 10000 });
  await expect.poll(() => file(page, 'Notiz.md'), { timeout: 10000 }).toContain('meins');
  // R is untouched, and nothing was written to it.
  expect(await file(page, 'Alt.md')).toBe('R text, never this window\'s\n');
  expect((await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === 'Alt.md')).toEqual([]);
  await expect(page.getByTestId('aux-titlebar')).not.toContainText('Alt');
});

test('renamed on, but another note\'s text waits at the end of the trail: nothing is written, the text stays here (first review, H1)', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' bleibt');
  await page.evaluate(() => {
    (window as any).__move('Doc.md', 'B.md', true);
    (window as any).__move('B.md', 'C.md', true);
    (window as any).mockFs['/test-vault/C.md'] = 'another note\n';
  });
  await expect(page.getByText(/could not be saved|konnte nicht gespeichert werden|Speichern fehlgeschlagen|Save failed/i).first()).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(1500);
  expect(await file(page, 'C.md')).toBe('another note\n');
  expect((await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === 'C.md')).toEqual([]);
  await expect(page.locator('.cm-content').first()).toContainText('bleibt');
  // Its journal entry is not settled.
  expect((await rpc(page)).filter((r) => r.kind === 'draft-clear')).toEqual([]);
});

// Deleted in another window, a new note made there under the name and renamed
// on: nothing of the text kept here goes into it, and the card stays at the
// old path (first review of the deletion, F1).
test('a kept tab of a note deleted in another window carries nothing into a new note of the name renamed there', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' behalten');
  await page.evaluate(() => (window as any).__remove('Doc.md'));
  await expect(page.getByTestId('editor-vanished')).toBeVisible({ timeout: 10000 });
  await page.evaluate(() => { (window as any).mockFs['/test-vault/Doc.md'] = '# Fremd\n\nneue Notiz'; });
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).__move('Doc.md', 'Neu.md', true));
  await page.waitForTimeout(3000);
  expect(await file(page, 'Neu.md')).toBe('# Fremd\n\nneue Notiz');
  expect((await rpc(page)).filter((r) => r.kind === 'editor-write')).toEqual([]);
  await expect(page.getByTestId('editor-vanished')).toBeVisible();
  await expect(page.locator('.cm-content').first()).toContainText('behalten');
});

/**
 * A window opened after the owner had told changes (first review of the
 * follow-up, H1): its count starts where the owner's stands, not at 1. Its
 * first change used to wait 1.5 s for changes it was never going to hear, and
 * meanwhile its autosave wrote at the old name, where another note lay now.
 */
async function renameAndRecreate(page: Page) {
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Archiv.md'] = fs['/test-vault/Doc.md'];
    fs['/test-vault/Doc.md'] = '# Doc\n\nneue Notiz';
    (window as any).__tell('Doc.md', 'Archiv.md');
  });
  await page.waitForTimeout(3000);
}

for (const [name, skip, answers] of [
  ['opened after the owner told changes', 4, true],
  ['opened after the owner told changes, and the owner does not say its count', 4, false],
  ['opened before any change', 0, true],
] as const) {
  test(`renamed away and a new note made under the old name, window ${name}: the typed text stays with its note`, async ({ page }) => {
    const failedSaves: string[] = [];
    page.on('console', (m) => { if (m.text().includes('Failed to save file')) failedSaves.push(m.text()); });
    if (!answers) await page.addInitScript(() => { (window as any).__noCount = true; });
    await openAuxNote(page, skip);
    await renameAndRecreate(page);
    expect(await file(page, 'Doc.md')).toBe('# Doc\n\nneue Notiz');
    expect(await file(page, 'Archiv.md')).toContain('getippt');
    expect((await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === 'Doc.md')).toEqual([]);
    // The save waited for the change instead of failing at the old name.
    await expect(page.getByText(/Save failed!|Speichern fehlgeschlagen/)).toHaveCount(0);
    expect(failedSaves).toEqual([]);
    // Asked once, when it began to listen (second review of the follow-up, H1).
    expect(await page.evaluate(() => (window as any).__countAsked)).toBe(1);
  });
}

test('renamed away with nothing new under the old name, in a window opened after the owner told changes: the typed text is carried to the new name by itself', async ({ page }) => {
  await openAuxNote(page, 4);
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Archiv.md'] = fs['/test-vault/Doc.md'];
    delete fs['/test-vault/Doc.md'];
    (window as any).__tell('Doc.md', 'Archiv.md');
  });
  await expect.poll(() => file(page, 'Archiv.md'), { timeout: 10000 }).toContain('getippt');
  expect(await file(page, 'Doc.md')).toBeUndefined();
  await expect(page.getByTestId('aux-titlebar')).toContainText('Archiv');
});

// ---------------------------------------------------------------------------
// Second review of the follow-up: the reviewer's cases, taken over.

/** Doc goes to Archiv in the owner, a new note takes the name Doc. */
const moveAwayAndRecreate = (page: Page) => page.evaluate(() => {
  const fs = (window as any).mockFs;
  fs['/test-vault/Archiv.md'] = fs['/test-vault/Doc.md'];
  fs['/test-vault/Doc.md'] = '# Doc\n\nneue Notiz';
});

async function expectWithItsNote(page: Page) {
  expect(await file(page, 'Doc.md')).toBe('# Doc\n\nneue Notiz');
  expect(await file(page, 'Archiv.md')).toContain('getippt');
  expect((await rpc(page)).filter((r) => r.kind === 'editor-write' && r.args.path === 'Doc.md')).toEqual([]);
}

for (const [name, delay, epoch] of [
  ['the count answered after 800 ms', 800, 'stub-owner'],
  ['the count answered after 2500 ms, past the wait', 2500, 'stub-owner'],
  ['the count answered under another epoch (owner changed meanwhile)', 0, 'other-owner'],
] as const) {
  test(`changes the window never hears, ${name}: the typed text stays with its note`, async ({ page }) => {
    await openAuxNote(page);
    await page.evaluate(([d, e]) => { (window as any).__countDelay = d; (window as any).__countEpoch = e; }, [delay, epoch] as const);
    await page.evaluate(() => (window as any).__skipTold(4));
    await typeAtEnd(page, ' getippt');
    await moveAwayAndRecreate(page);
    await page.evaluate(() => (window as any).__sendN(5, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' }));
    await page.waitForTimeout(4000);
    await expectWithItsNote(page);
  });
}

test('more changes between question and answer: the typed text stays with its note', async ({ page }) => {
  await openAuxNote(page);
  await page.evaluate(() => { (window as any).__countDelay = 400; (window as any).__skipTold(4); });
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => (window as any).__sendN(5, { kind: 'moved', from: 'X.md', to: 'Y.md' }));
  await page.waitForTimeout(100);
  await moveAwayAndRecreate(page);
  await page.evaluate(() => (window as any).__sendN(6, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' }));
  await page.waitForTimeout(4000);
  await expectWithItsNote(page);
});

/**
 * The first change a window hears came before an earlier one (swapped on the
 * bus), and the earlier one comes after the count's answer: told, in order,
 * never dropped as late (second review of the follow-up, H1).
 */
for (const [name, skip, first, second] of [
  ['changes it never hears (n=6 first, n=5 after it)', 4, 6, 5],
  ['window listening from the start (n=2 first, n=1 after it)', 0, 2, 1],
] as const) {
  test(`a change below the first one heard, coming after the answer, ${name}: the typed text stays with its note`, async ({ page }) => {
    await openAuxNote(page);
    await page.evaluate((k) => (window as any).__skipTold(k), skip);
    await typeAtEnd(page, ' getippt');
    await page.evaluate((n) => (window as any).__sendN(n, { kind: 'moved', from: 'X.md', to: 'Y.md' }), first);
    await page.waitForTimeout(150);
    await moveAwayAndRecreate(page);
    await page.evaluate((n) => (window as any).__sendN(n, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' }), second);
    await page.waitForTimeout(4000);
    await expectWithItsNote(page);
  });
}

test('opened late, the owner answers 6 while n=6 is heard, n=5 comes after the answer: told, the typed text stays with its note (second review of the follow-up, H1)', async ({ page }) => {
  await openAuxNote(page, 4, 2500);
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => (window as any).__sendN(6, { kind: 'moved', from: 'X.md', to: 'Y.md' }));
  // The answer counts n=6 already.
  await expect.poll(() => page.evaluate(() => (window as any).__countLog as number[]), { timeout: 10000 }).toEqual([6]);
  await page.waitForTimeout(150);
  // Saved at Doc.md before the move is fine: from the move on, nothing may go there.
  const before = (await rpc(page)).length;
  await moveAwayAndRecreate(page);
  await page.evaluate(() => (window as any).__sendN(5, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' }));
  await page.waitForTimeout(4000);
  expect(await file(page, 'Doc.md')).toBe('# Doc\n\nneue Notiz');
  expect(await file(page, 'Archiv.md')).toContain('getippt');
  expect((await rpc(page)).slice(before).filter((r) => r.kind === 'editor-write' && r.args.path === 'Doc.md')).toEqual([]);
});

test('a run released together: Doc -> Archiv -> Final, new notes under Doc and Archiv: the text lands in Final only', async ({ page }) => {
  await openAuxNote(page);
  await page.evaluate(() => { (window as any).__countDelay = 200; (window as any).__skipTold(4); });
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Final.md'] = fs['/test-vault/Doc.md'];
    fs['/test-vault/Doc.md'] = '# Doc\n\nneue Notiz';
    fs['/test-vault/Archiv.md'] = '# Archiv\n\nandere Notiz';
    (window as any).__sendN(6, { kind: 'moved', from: 'Archiv.md', to: 'Final.md' });
    (window as any).__sendN(5, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' });
  });
  await page.waitForTimeout(4000);
  expect(await file(page, 'Doc.md')).toBe('# Doc\n\nneue Notiz');
  expect(await file(page, 'Archiv.md')).toBe('# Archiv\n\nandere Notiz');
  expect(await file(page, 'Final.md')).toContain('getippt');
});

test('a run filling a hole: Doc -> Archiv -> Final, a new note under Archiv: the text lands in Final only', async ({ page }) => {
  await openAuxNote(page);
  await typeAtEnd(page, ' getippt');
  await page.evaluate(() => {
    (window as any).__sendN(1, { kind: 'moved', from: 'X.md', to: 'Y.md' });
    const fs = (window as any).mockFs;
    fs['/test-vault/Final.md'] = fs['/test-vault/Doc.md'];
    delete fs['/test-vault/Doc.md'];
    fs['/test-vault/Archiv.md'] = '# Archiv\n\nandere Notiz';
    (window as any).__sendN(3, { kind: 'moved', from: 'Archiv.md', to: 'Final.md' });
    (window as any).__sendN(2, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' });
  });
  await page.waitForTimeout(4000);
  expect(await file(page, 'Archiv.md')).toBe('# Archiv\n\nandere Notiz');
  expect(await file(page, 'Final.md')).toContain('getippt');
});

test('a save across a gap of a note no change touched goes out, once the owner says so (second review of the follow-up, F-A)', async ({ page }) => {
  const failedSaves: string[] = [];
  page.on('console', (m) => { if (m.text().includes('Failed to save file')) failedSaves.push(m.text()); });
  await openAuxNote(page);
  await typeAtEnd(page, ' getippt');
  // n=1 and n=3 of another note heard, n=2 never comes: a gap after the wait.
  await page.evaluate(() => {
    (window as any).__sendN(1, { kind: 'moved', from: 'X.md', to: 'Y.md' });
    (window as any).__sendN(3, { kind: 'moved', from: 'P.md', to: 'Q.md' });
  });
  await expect.poll(() => file(page, 'Doc.md'), { timeout: 10000 }).toContain('getippt');
  await expect(page.getByText(/Save failed!|Speichern fehlgeschlagen/)).toHaveCount(0);
  expect(failedSaves).toEqual([]);
});

/**
 * The wait of a hole counts from when it is the first hole (third review of
 * the follow-up, H2). n=2 never comes, or comes at 1.4 s; 1.48 s after n=3 the
 * owner renames Doc away (n=4), makes a new Doc and tells an unrelated n=5;
 * the bus hands 5 over before 4, 4 comes 30 ms (or 300 ms) later. The wait
 * that began with n=3 must not give up n=4 too.
 */
for (const [name, lag] of [['4 comes 30 ms after 5, 2 never', 30], ['4 comes 300 ms after 5, 2 filled late at 1.4 s', 300]] as const) {
  test(`a change on its way is not given up when the wait of an earlier hole ends: ${name}: the typed text stays with its note (third review of the follow-up, H2)`, async ({ page }) => {
    await openAuxNote(page);
    await typeAtEnd(page, ' getippt');
    await page.waitForTimeout(1200);
    const before = (await rpc(page)).length;
    await page.evaluate((l) => new Promise<void>((done) => {
      const w = window as any;
      w.__sendN(1, { kind: 'moved', from: 'X1.md', to: 'Y1.md' });
      w.__sendN(3, { kind: 'moved', from: 'X3.md', to: 'Y3.md' });
      const start = l === 30 ? 1480 : 1200;
      if (l !== 30) setTimeout(() => w.__sendN(2, { kind: 'moved', from: 'X2.md', to: 'Y2.md' }), 1400);
      setTimeout(() => {
        const fs = w.mockFs;
        fs['/test-vault/Archiv.md'] = fs['/test-vault/Doc.md'];
        fs['/test-vault/Doc.md'] = '# Doc\n\nneue Notiz';
        w.__sendN(5, { kind: 'moved', from: 'X5.md', to: 'Y5.md' });
        setTimeout(() => { w.__sendN(4, { kind: 'moved', from: 'Doc.md', to: 'Archiv.md' }); done(); }, l);
      }, start);
    }), lag);
    await typeAtEnd(page, ' mehr');
    await page.waitForTimeout(4000);
    expect(await file(page, 'Doc.md')).toBe('# Doc\n\nneue Notiz');
    expect(await file(page, 'Archiv.md')).toContain('getippt');
    expect((await rpc(page)).slice(before).filter((r) => r.kind === 'editor-write' && r.args.path === 'Doc.md')).toEqual([]);
  });
}
