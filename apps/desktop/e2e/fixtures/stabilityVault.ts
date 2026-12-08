/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The vault of the editor-stability suite (Gesamtplan Editor-Stabilitaet
 * 2026-07-05): `Big.md` with its table and list far beyond the first 3000
 * characters, and the notes the other cases open. Moved here unchanged so
 * that tableCellRedraw.spec.ts runs on the same vault (issue 118 follow-up,
 * 07.12.2026). Self-contained on purpose: `page.addInitScript` serialises it
 * and runs it in the page before the app loads.
 */
export function installStabilityVault(): void {
  const filler = Array.from(
    { length: 60 },
    (_, i) => `Zeile ${i} mit genug Fuelltext, damit die Notiz weit ueber die 3000-Zeichen-Grenze des synchronen Init-Parsers hinauswaechst.`
  ).join('\n');
  const big = [
    '# Big',
    '',
    filler,
    '',
    '| Spalte A | Spalte B |',
    '| --- | --- |',
    '| Wert 1 | Wert 2 |',
    '| Wert 3 | [[Welcome]] |',
    '',
    '- oben',
    '  - verschachtelt',
    '',
    'ENDE',
    '',
  ].join('\n');

  const math = [
    '# Math',
    '',
    'Inline $E=mc^2$ Formel.',
    '',
    '$$',
    'x^2 + y^2 = z^2',
    '$$',
    '',
    '```mermaid',
    'graph TD; A-->B;',
    '```',
    '',
    'ENDE',
    '',
  ].join('\n');

  const links = [
    '# Kopf',
    '',
    'Text davor.',
    '',
    'Link [[Welcome]] hier.',
    '',
    'ENDE',
    '',
  ].join('\n');

  (window as any).mockFs = {
    '/test-vault': { isDir: true },
    '/test-vault/.plainva': { isDir: true },
    '/test-vault/Welcome.md': '# Hello\nWelcome to the mock vault!',
    '/test-vault/Big.md': big,
    '/test-vault/Math.md': math,
    '/test-vault/Callout.md': ['# Callout', '', '> [!info] Flow', '> ```mermaid', '> graph TD; A-->B;', '> ```', '', 'ENDE', ''].join(String.fromCharCode(10)),
    '/test-vault/Links.md': links,
  };

  (window as any).__TAURI_INTERNALS__ = {
    plugins: { path: { sep: '/' } },
    transformCallback: () => 1,
    invoke: async (cmd: string, args: any, options: any) => {
      const fs = (window as any).mockFs;

      if (cmd === 'plugin:path|normalize') {
        let p = args.path.replace(/\\/g, '/');
        while (p.includes('//')) p = p.replace('//', '/');
        return p;
      }
      if (cmd === 'plugin:path|join') {
        return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
      }

      if (cmd === 'plugin:store|load') return 1;
      // The version the marker above is compared against. Without it the
      // command falls through to `null` and every start looks like an update.
      if (cmd === 'plugin:app|version') return '9.9.9';
      if (cmd === 'plugin:store|get') {
        if (args.key === 'lastVaultPath') return ['/test-vault', true];
        if (args.key === 'recentVaults') return [['/test-vault'], true];
        if (args.key === 'autoOpenLastVault') return [true, true];
        // Stage D remounts `App` when the shown vault arrives, which is when
        // the release dialog finally gets a vault to render over. A marker
        // equal to the running version means "already seen" - this suite
        // tests the app, not its first five seconds (onboarding.spec covers
        // those on purpose).
        if (args.key === 'whatsNewSeenVersion') return ['9.9.9', true];
        if (String(args.key || '').startsWith('okfPromptDismissed_')) return [true, true];
        if (String(args.key || '').startsWith('backupZipEnabled_')) return [false, true];
        return [null, false];
      }
      if (cmd === 'plugin:store|set') return null;
      if (cmd === 'plugin:store|save') return null;

      if (cmd === 'plugin:dialog|ask') return true;
      if (cmd === 'plugin:dialog|confirm') return true;
      if (cmd === 'plugin:dialog|message') {
        return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
      }

      if (cmd === 'plugin:sql|load') return args.db;
      if (cmd === 'plugin:sql|execute') return [0, 0];
      if (cmd === 'plugin:sql|select') {
        const q = String(args.query);
        if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
          return Object.keys(fs)
            .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p))
            .map(p => {
              const relativePath = p.replace('/test-vault/', '');
              const isNote = /\.(md|base)$/i.test(relativePath);
              return { path: relativePath, title: relativePath.split('/').pop()!.replace(/\.md$/i, ''), mode: isNote ? 'note' : 'attachment' };
            });
        }
        return [];
      }
      // Checked native reads use the same files as the plugin fixture.
      if (cmd === "checked_path_exists" || cmd === "checked_read_text_file" || cmd === "checked_read_dir") {
        const root = String(args.rootId).replace(/^mock-root:/, "").replace(/\/$/, "");
        const rel = String(args.relPath).replace(/^\/+/, "");
        const path = rel ? `${root}/${rel}` : root;
        const present = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|exists", { path });
        if (cmd === "checked_path_exists") return present;
        if (!present) return null;
        if (cmd === "checked_read_dir") {
          const entries = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|read_dir", { path });
          return entries.map((entry: any) => ({ name: entry.name, isDirectory: !!entry.isDirectory, isFile: entry.isFile ?? (!entry.isDirectory && !entry.isSymlink), isSymlink: !!entry.isSymlink }));
        }
        const bytes = await (window as any).__TAURI_INTERNALS__.invoke("plugin:fs|read_text_file", { path });
        return typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
      }

      if (cmd === 'plugin:fs|exists') {
        const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
        return !!fs[p];
      }
      if (cmd === 'plugin:fs|stat') {
        const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
        const file = fs[p];
        if (!file) throw new Error('File not found');
        // eslint-disable-next-line plainva/no-real-clock-in-tests -- runs in the page (installStabilityVault is handed to addInitScript), on the page clock
        return { isDir: !!file.isDir, isFile: !file.isDir, mtime: Date.now(), size: typeof file === 'string' ? file.length : 0 };
      }
      if (cmd === 'plugin:fs|read_dir') {
        const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
        const entries: Record<string, { name: string; isDirectory: boolean; isFile: boolean; isSymlink: boolean }> = {};
        for (const path of Object.keys(fs)) {
          if (path !== p && path.startsWith(p + '/')) {
            const relative = path.substring(p.length + 1);
            const name = relative.split('/')[0];
            if (!entries[name]) {
              const childPath = `${p}/${name}`;
              const isDir = !!fs[childPath]?.isDir;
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
      if (cmd === 'register_write_root') {
        // Atomic-write root handle (hardening P2): the mock id carries the path.
        return 'mock-root:' + String(args.path).replace(/\/$/, '');
      }
      if (cmd === 'write_file_atomic') {
        const root = String(args.rootId).replace(/^mock-root:/, '');
        const rel = String(args.relPath).replace(/^\/+/, '');
        const p = root ? root + '/' + rel : rel;
        fs[p] = args.encoding === 'base64' ? atob(String(args.contents)) : String(args.contents);
        return null;
      }
      if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
        const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || '');
        const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
        let str: string;
        if (cmd === 'plugin:fs|write_text_file') {
          str = new TextDecoder().decode(new Uint8Array(args));
        } else {
          str = new TextDecoder().decode(new Uint8Array(args.data || args));
        }
        fs[p] = str;
        return null;
      }
      if (cmd === 'plugin:fs|mkdir') {
        const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
        fs[p] = { isDir: true };
        return null;
      }
      if (cmd === 'plugin:fs|watch') return 1;
      if (cmd === 'plugin:fs|unwatch') return null;

      return null;
    },
  };
}
