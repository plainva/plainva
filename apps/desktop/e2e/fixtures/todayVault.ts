/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The vault of today.spec.ts (plan C5): one day — the test clock's Wednesday,
 * 2026-11-11 — with what the Today view puts together. A calendar account with
 * an all-day conference, a stand-up and a review (and a series that runs twice on Thursday); a note with a checkbox due
 * today, one late from Monday, one due tomorrow and one finished today; the
 * day's daily note with two journal entries; a roadmap edited this morning.
 *
 * Self-contained on purpose — it is handed to `page.addInitScript`, which
 * serialises the function and runs it in the page before the app loads, so it
 * may not reach for anything outside its own body.
 */
export function installTodayVault(): void {
  const fs: Record<string, any> = {
    '/test-vault': { isDir: true },
    '/test-vault/.plainva': { isDir: true },
    '/test-vault/Journal': { isDir: true },
    '/test-vault/Journal/2026-11-11.md': '# Wednesday\n\n## Journal\n\n- 08:40 Checked the offer for Müller\n- 10:15 Sorted the screenshots for the start page\n',
    '/test-vault/Projects': { isDir: true },
    '/test-vault/Projects/Plan.md': '# Plan\n\n- [ ] Send the draft to Anke 📅 2026-11-11 12:00\n- [ ] Prepare the old-tech topic 📅 2026-11-09\n- [ ] Book the train 📅 2026-11-12\n- [x] Order paper 📅 2026-11-11 ✅ 2026-11-11\n',
    '/test-vault/Projects/Roadmap.md': '# Roadmap\n\nQ1.\n',
    '/test-vault/Ideas.md': '# Ideas\n\nSome.\n',
  };
  (window as any).mockFs = fs;
  const hidden = /(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/;
  const noteRows = () =>
    Object.keys(fs)
      .filter((p) => !fs[p].isDir && p.startsWith('/test-vault/') && !hidden.test(p))
      .map((p) => {
        const rel = p.replace('/test-vault/', '');
        return { path: rel, title: rel.split('/').pop()!.replace(/\.(md|base)$/i, ''), mode: /\.md$/i.test(rel) ? 'obsidian' : 'attachment', mtime_local: 1000, ctime: 500 };
      });
  const at = (d: number, h: number, m = 0) => new Date(2026, 10, d, h, m).getTime();
  // When each note was last edited — the edit log of the day reads it.
  const edited: Record<string, number> = {
    'Journal/2026-11-11.md': at(11, 8, 40),
    'Projects/Roadmap.md': at(11, 9, 15),
    'Projects/Plan.md': at(10, 17),
    'Ideas.md': at(9, 12),
  };
  const ev = (uid: string, title: string, start: number, end: number, allDay = false, location: string | null = null) => ({
    account_id: 'acc1', cal_id: 'cal1', uid, title, start_ts: start, end_ts: end,
    start_date: allDay ? '2026-11-11' : null, end_date: allDay ? '2026-11-12' : null, all_day: allDay ? 1 : 0,
    location, description: null, attendees: null, status: 'confirmed', etag: `e-${uid}`, series_master: null, recurrence: null, href: null, color: '#039be5',
  });
  const events = [
    ev('ev-conf', 'Conference day', at(11, 0), at(12, 0), true),
    ev('ev-standup', 'Weekly review', at(11, 9), at(11, 9, 30), false, 'Room 2'),
    ev('ev-plan', 'Week planning', at(11, 14), at(11, 15)),
    // Two occurrences of one series on Thursday: each opens its own preview.
    ev('ev-series', 'Evening run', at(12, 18), at(12, 19)),
    ev('ev-series', 'Evening run', at(12, 20), at(12, 21)),
  ];
  (window as any).__todayEvents = events;

  const clean = (p: string) => (p.endsWith('/') ? p.slice(0, -1) : p);
  (window as any).__TAURI_INTERNALS__ = {
    plugins: { path: { sep: '/' } },
    transformCallback: () => 1,
    invoke: async (cmd: string, args: any, options: any) => {
      if (cmd === 'plugin:path|normalize') {
        let p = args.path.replace(/\\/g, '/');
        while (p.includes('//')) p = p.replace('//', '/');
        return p;
      }
      if (cmd === 'plugin:path|join') return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
      if (cmd === 'plugin:store|load') return 1;
      if (cmd === 'plugin:app|version') return '9.9.9';
      if (cmd === 'plugin:store|get') {
        const key = String(args.key || '');
        if (key === 'lastVaultPath') return ['/test-vault', true];
        if (key === 'recentVaults') return [['/test-vault'], true];
        if (key === 'autoOpenLastVault') return [true, true];
        if (key === 'whatsNewSeenVersion') return ['9.9.9', true];
        if (key.startsWith('okfPromptDismissed_')) return [true, true];
        if (key.startsWith('backupZipEnabled_')) return [false, true];
        if (key.startsWith('dailyNotesFolder_')) return ['Journal', true];
        if (key.startsWith('dailyNotesFormat_')) return ['YYYY-MM-DD', true];
        if (key.startsWith('cloudAccounts_')) return [[{ id: 'ca1', family: 'webdav', label: 'Testkonto', services: { calendar: { pimAccountId: 'acc1' } } }], true];
        if (key === 'theme' && (window as any).__theme) return [(window as any).__theme, true];
        return [null, false];
      }
      if (cmd === 'plugin:store|set' || cmd === 'plugin:store|save') return null;
      if (cmd === 'plugin:dialog|ask' || cmd === 'plugin:dialog|confirm') return true;
      if (cmd === 'plugin:dialog|message') return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
      if (cmd === 'plugin:sql|load') return args.db;
      if (cmd === 'plugin:sql|execute') return [0, 0];
      if (cmd === 'plugin:sql|select') {
        const q = String(args.query);
        if (q.includes('FROM pim_events')) {
          const [from, to] = (args.values ?? []).slice(-2).map(Number);
          return events.filter((e) => Number.isFinite(from) && Number.isFinite(to) ? e.end_ts > from && e.start_ts < to : true);
        }
        if (q.includes('FROM pim_state')) return [];
        if (q.includes('FROM pim_accounts')) return [{ id: 'acc1', provider: 'caldav', label: 'Testkonto', config: '{}', enabled: 1 }];
        if (q.includes('FROM pim_calendars')) return [{ account_id: 'acc1', cal_id: 'cal1', name: 'Privat', color: '#2a9d8f', selected: 1, read_only: 0 }];
        if (q.includes('FROM pim_tasklists') || q.includes('FROM pim_tasks')) return [];
        // The edit log of a day (`listNotesModifiedBetween`).
        if (q.includes('AS edited_at')) {
          const [from, to] = (args.values ?? []).map(Number);
          return Object.entries(edited)
            .filter(([path, ms]) => fs['/test-vault/' + path] !== undefined && ms >= from && ms < to)
            .sort((a, b) => b[1] - a[1])
            .map(([path, ms]) => ({ path, title: path.split('/').pop()!.replace(/\.md$/, ''), edited_at: ms }));
        }
        // listTasks: the task table's rows are none here, so every note comes with its text (db/noteTasks.ts).
        if (q.includes('SELECT path, title, content FROM fts_notes') || q.includes('LEFT JOIN note_tasks t')) {
          return noteRows().filter((r) => r.mode !== 'attachment').map((r) => ({ path: r.path, title: r.title, content: fs['/test-vault/' + r.path] }));
        }
        if (q.includes('FROM files WHERE is_deleted = 0')) return noteRows();
        if (q.includes("WHERE path LIKE '%.base'")) return [];
        if (q.includes('FROM files f')) return [];
        if (q.includes('FROM properties')) return [];
        if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
          return noteRows().map((r) => ({ path: r.path, title: r.title, mode: r.mode === 'obsidian' ? 'note' : r.mode }));
        }
        if (q.includes('SELECT path, title FROM files')) return noteRows().map((r) => ({ path: r.path, title: r.title }));
        if (q.includes('SELECT path FROM files')) return noteRows().map((r) => ({ path: r.path }));
        return [];
      }
      if (cmd === 'plugin:sql|select_one') {
        const q = String(args.query);
        if (q.includes('FROM pim_events')) {
          const uid = String(args.values?.[2] ?? '');
          return events.find((e) => e.uid === uid) ?? null;
        }
        return null;
      }
      if (cmd === 'register_write_root') return 'mock-root:' + String(args.path).replace(/\/$/, '');
      if (cmd === 'checked_path_exists' || cmd === 'checked_read_text_file' || cmd === 'checked_read_dir') {
        const root = String(args.rootId).replace(/^mock-root:/, '').replace(/\/$/, '');
        const rel = String(args.relPath).replace(/^\/+/, '');
        const path = rel ? `${root}/${rel}` : root;
        const present = await (window as any).__TAURI_INTERNALS__.invoke('plugin:fs|exists', { path });
        if (cmd === 'checked_path_exists') return present;
        if (!present) return null;
        if (cmd === 'checked_read_dir') {
          const entries = await (window as any).__TAURI_INTERNALS__.invoke('plugin:fs|read_dir', { path });
          return entries.map((entry: any) => ({ name: entry.name, isDirectory: !!entry.isDirectory, isFile: entry.isFile ?? (!entry.isDirectory && !entry.isSymlink), isSymlink: !!entry.isSymlink }));
        }
        const bytes = await (window as any).__TAURI_INTERNALS__.invoke('plugin:fs|read_text_file', { path });
        return typeof bytes === 'string' ? bytes : new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
      }
      if (cmd === 'plugin:fs|exists') return !!fs[clean(args.path)];
      if (cmd === 'plugin:fs|stat') {
        const file = fs[clean(args.path)];
        if (!file) throw new Error('File not found');
        return { isDir: !!file.isDir, isFile: !file.isDir, mtime: at(11, 8), size: typeof file === 'string' ? file.length : 0 };
      }
      if (cmd === 'plugin:fs|read_dir') {
        const p = clean(args.path);
        const entries: Record<string, any> = {};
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
        const content = fs[clean(options?.headers?.path ? decodeURIComponent(options.headers.path) : args?.path || '')];
        if (content === undefined || content.isDir) throw new Error('File not found');
        return Array.from(new TextEncoder().encode(content));
      }
      if (cmd === 'write_file_atomic') {
        const root = String(args.rootId).replace(/^mock-root:/, '');
        const rel = String(args.relPath).replace(/^\/+/, '');
        fs[root ? `${root}/${rel}` : rel] = args.encoding === 'base64' ? atob(String(args.contents)) : String(args.contents);
        return null;
      }
      if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
        const p = clean(options?.headers?.path ? decodeURIComponent(options.headers.path) : args?.path || '');
        fs[p] = new TextDecoder().decode(new Uint8Array(cmd === 'plugin:fs|write_text_file' ? args : args.data || args));
        return null;
      }
      if (cmd === 'plugin:fs|mkdir') {
        fs[clean(args.path)] = { isDir: true };
        return null;
      }
      if (cmd === 'plugin:fs|watch') return 1;
      if (cmd === 'plugin:fs|unwatch') return null;
      return null;
    },
  };
}
