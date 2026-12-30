/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import { test, expect, testNow } from './fixtures/clockedTest';

/**
 * Calendar tab E2E (PIM stage 2c): open the view from the ribbon, see cached
 * events on the month grid, select a day, and turn an event into a meeting
 * note on disk. The pim_* tables are answered by the SQL mock; the worker
 * cycle degrades gracefully (no keychain credentials in the mock -> the pull
 * is skipped, the cache rows still render).
 */

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => console.log('PAGE ERROR:', err.message));
  await page.addInitScript(() => {
    (window as any).mockFs = {
      '/test-vault': { isDir: true },
      '/test-vault/.plainva': { isDir: true },
      '/test-vault/Todo.md': '# Todo\nSome note content.',
    };
    const fs = (window as any).mockFs;
    const noteRows = () =>
      Object.keys(fs)
        .filter((p) => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p) && !p.includes('/.plainva/'))
        .map((p) => {
          const rel = p.replace('/test-vault/', '');
          const isMd = /\.md$/i.test(rel);
          return { path: rel, title: rel.split('/').pop()!.replace(/\.(md|base)$/i, ''), mode: isMd ? 'obsidian' : 'attachment', mtime_local: 1000, ctime: 500 };
        });

    // Deterministic pim fixture around "today" (the calendar opens on the
    // current month, so today's cell is always in view).
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const todayKey = dayKey(now);
    (window as any).__todayKey = todayKey;
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    const pimEvents = () =>
      (window as any).__pimAccounts?.length === 0
        ? []
        : [
            {
              account_id: 'acc1', cal_id: 'cal1', uid: 'ev-standup', title: 'Standup',
              start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 0).getTime(),
              end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 11, 0).getTime(),
              start_date: null, end_date: null, all_day: 0, location: 'Raum 5', description: 'Kurzes Standup',
              attendees: JSON.stringify(['a@example.org']), status: 'confirmed', etag: 'e1',
              series_master: null, recurrence: null, href: null, color: '#039be5',
              rsvps: JSON.stringify([
                { name: 'Chef', email: 'chef@example.org', status: 'accepted', organizer: true },
                { name: 'Ich', email: 'me@example.org', status: 'needsAction', self: true },
              ]),
              // Opt-in for the link test (E25): an Outlook description with a
              // Safe Link and the provider's own join link.
              ...((window as any).__pimLinks ?? {}),
            },
            {
              account_id: 'acc1', cal_id: 'cal1', uid: 'ev-holiday', title: 'Feiertag',
              start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
              end_ts: tomorrow.getTime(),
              start_date: todayKey, end_date: dayKey(tomorrow), all_day: 1, location: null, description: null,
              attendees: null, status: null, etag: 'e2', series_master: null, recurrence: null, href: null,
            },
            // A NINE-day trip in the FOLLOWING month (S5). Nine days cross a week
            // boundary whatever weekday they start on, so the clipped-and-continued
            // case is deterministic; the next month keeps it clear of every
            // assertion that counts what is on today.
            {
              account_id: 'acc1', cal_id: 'cal1', uid: 'ev-trip', title: 'Konferenz Hamburg',
              start_ts: new Date(now.getFullYear(), now.getMonth() + 1, 3).getTime(),
              end_ts: new Date(now.getFullYear(), now.getMonth() + 1, 12).getTime(),
              start_date: dayKey(new Date(now.getFullYear(), now.getMonth() + 1, 3)),
              end_date: dayKey(new Date(now.getFullYear(), now.getMonth() + 1, 12)),
              all_day: 1, location: null, description: null,
              attendees: null, status: null, etag: 'e9', series_master: null, recurrence: null, href: null,
            },
            // A recurring-series instance on today (stage 4 scope dialog)…
            {
              account_id: 'acc1', cal_id: 'cal1', uid: 'ev-series#inst1', title: 'Wochenmeeting',
              start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 14, 0).getTime(),
              end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 15, 0).getTime(),
              start_date: null, end_date: null, all_day: 0, location: null, description: null,
              attendees: null, status: 'confirmed', etag: 'e3', series_master: 'ev-series', recurrence: null,
              href: 'https://dav.example.org/series.ics',
            },
            // …and its master row (recurrence set -> excluded from the grid).
            {
              account_id: 'acc1', cal_id: 'cal1', uid: 'ev-series', title: 'Wochenmeeting',
              start_ts: new Date(now.getFullYear(), now.getMonth(), 1, 14, 0).getTime(),
              end_ts: new Date(now.getFullYear(), now.getMonth(), 1, 15, 0).getTime(),
              start_date: null, end_date: null, all_day: 0, location: null, description: null,
              attendees: null, status: 'confirmed', etag: 'e-master', series_master: null,
              recurrence: 'RRULE:FREQ=WEEKLY', href: 'https://dav.example.org/series.ics',
            },
            // Opt-in extra rows for the state test (F7/F8), so every other test
            // keeps exactly the fixture it was written against.
            ...((window as any).__pimStates
              ? [
                  {
                    account_id: 'acc1', cal_id: 'cal1', uid: 'ev-off', title: 'Abgesagtes Meeting',
                    start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 16, 0).getTime(),
                    end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0).getTime(),
                    start_date: null, end_date: null, all_day: 0, location: null, description: null,
                    attendees: null, status: 'cancelled', etag: 'e-off', series_master: null,
                    recurrence: null, href: null, color: '#e5533d',
                  },
                  {
                    account_id: 'acc1', cal_id: 'cal1', uid: 'ev-maybe', title: 'Vielleicht-Termin',
                    start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 18, 0).getTime(),
                    end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 19, 0).getTime(),
                    start_date: null, end_date: null, all_day: 0, location: null, description: null,
                    attendees: null, status: 'tentative', etag: 'e-maybe', series_master: null,
                    recurrence: null, href: null, color: '#039be5',
                  },
                ]
              : []),
            // Opt-in: five more all-day entries on today, which with "Feiertag"
            // makes six — one more than the all-day row shows on its own (E8).
            ...((window as any).__pimAllDay
              ? ['Urlaub', 'Kalenderwoche', 'Messe', 'Geburtstag', 'Abgabe'].map((title, i) => ({
                  account_id: 'acc1', cal_id: 'cal1', uid: `ev-allday-${i}`, title,
                  start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(),
                  end_ts: tomorrow.getTime(),
                  start_date: todayKey, end_date: dayKey(tomorrow), all_day: 1, location: null, description: null,
                  attendees: null, status: null, etag: `e-ad-${i}`, series_master: null, recurrence: null, href: null,
                }))
              : []),
            // Opt-in (K3): an event and its blocker in the second calendar.
            ...((window as any).__pimBlockers
              ? [
                  {
                    account_id: 'acc1', cal_id: 'cal1', uid: 'ev-board', title: 'Vorstandssitzung',
                    start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 16, 0).getTime(),
                    end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0).getTime(),
                    start_date: null, end_date: null, all_day: 0, location: null, description: null,
                    attendees: null, status: 'confirmed', etag: 'e-board', series_master: null, recurrence: null, href: null,
                  },
                  {
                    account_id: 'acc1', cal_id: 'cal2', uid: 'ev-board-block', title: 'Beschäftigt',
                    start_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 16, 0).getTime(),
                    end_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 17, 0).getTime(),
                    start_date: null, end_date: null, all_day: 0, location: null, description: null,
                    attendees: null, status: 'confirmed', etag: 'e-block', series_master: null, recurrence: null, href: null,
                    block_of: 'ev-board',
                  },
                ]
              : []),
          ];

    (window as any).__TAURI_INTERNALS__ = {
      plugins: { path: { sep: '/' } },
      transformCallback: (_cb: any) => 1,
      invoke: async (cmd: string, args: any, options: any) => {
        // Opt-in (issue 119, R2): a CalDAV server inside the page, behind the
        // HTTP plugin, and the account's sign-in for it. See `installCalDav`.
        const dav = (window as any).__caldavFake;
        if (dav) {
          if (cmd === 'keychain_get' && /acc1/.test(String(args?.key ?? ''))) return JSON.stringify({ kind: 'caldav', url: 'https://dav.test/cal/', user: 'tester', pass: 'fixture-only' });
          if (cmd === 'plugin:http|fetch') {
            const cfg = args.clientConfig;
            const body = cfg.data ? new TextDecoder().decode(new Uint8Array(cfg.data)) : '';
            const answer = dav.handle(String(cfg.method ?? 'GET'), String(cfg.url), cfg.headers ?? [], body);
            const rid = ++dav.nextRid;
            dav.responses.set(rid, { ...answer, url: cfg.url, read: false });
            return rid;
          }
          if (cmd === 'plugin:http|fetch_send') {
            const r = dav.responses.get(args.rid);
            return { status: r.status, statusText: '', url: r.url, headers: r.headers, rid: args.rid };
          }
          if (cmd === 'plugin:http|fetch_read_body') {
            const r = dav.responses.get(args.rid);
            if (r.read) return [1];
            r.read = true;
            return [...new TextEncoder().encode(r.body), 0];
          }
          if (cmd === 'plugin:http|fetch_cancel' || cmd === 'plugin:http|fetch_cancel_body') return null;
        }
        if (cmd === 'plugin:path|normalize') {
          let p = args.path.replace(/\\/g, '/');
          while (p.includes('//')) p = p.replace('//', '/');
          return p;
        }
        if (cmd === 'plugin:path|join') return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
        if (cmd === 'plugin:store|load') return 1;
        // The version the marker above is compared against. Without it the
        // command falls through to `null` and every start looks like an update.
        if (cmd === 'plugin:app|version') return '9.9.9';
        if (cmd === 'plugin:store|get') {
          if (String(args.key).startsWith('dailyNotesFolder_') && (window as any).__dailySettings) return [(window as any).__dailySettings.folder, true];
          if (String(args.key).startsWith('dailyNotesFormat_') && (window as any).__dailySettings) return [(window as any).__dailySettings.format, true];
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
          // Standard task database (calendar task overlay): a test opts in via fs.__taskDb.
          if (String(args.key || '').startsWith('taskDatabase_')) return fs.__taskDb ? [fs.__taskDb, true] : [null, false];
          // Meeting-note template (plan Befunde 24.09., E24): a test opts in via fs.__meetingTemplate.
          if (String(args.key || '').startsWith('meetingNoteTemplate_')) return fs.__meetingTemplate ? [fs.__meetingTemplate, true] : [null, false];
          if (String(args.key || '').startsWith('cloudAccounts_')) return [[{ id: 'ca1', family: 'webdav', label: 'Testkonto', services: { calendar: { pimAccountId: 'a1' } } }], true];
          // Reminder switches (E3): a test opts in via fs.__reminders = { remindCheckboxes: true, ... }.
          const reminderKey = String(args.key || '').match(/^(remindEvents|remindTasks|remindCheckboxes)_/)?.[1];
          if (reminderKey && fs.__reminders?.[reminderKey] !== undefined) return [fs.__reminders[reminderKey], true];
          if (String(args.key || '').startsWith('mailAccounts_')) return [[{ id: 'm1', label: 'me@example.org', host: 'imap.example.org', port: 993, user: 'me@example.org', smtpHost: 'smtp.example.org', smtpPort: 587 }], true];
          return [null, false];
        }
        if (cmd === 'plugin:store|set') { ((window as any).__storeSets ??= []).push([args?.key, args?.value]); return null; }
        if (cmd === 'plugin:store|save') return null;
        // What the system browser was asked to open (E25).
        if (cmd === 'plugin:opener|open_url') { ((window as any).__opened ??= []).push(args?.url); return null; }
        if (cmd === 'plugin:dialog|ask' || cmd === 'plugin:dialog|confirm') return true;
        if (cmd === 'plugin:dialog|message') return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
          const q = String(args.query);
          // PIM cache tables (order matters: listEvents joins pim_calendars).
          if (q.includes('FROM pim_events')) {
            // listBlockersOf (K3): the rows that name one of the ids as their event.
            if (q.includes('e.block_of IN')) {
              const ids = (args.values ?? []).map(String);
              return pimEvents().filter((e: any) => e.block_of && ids.includes(e.block_of));
            }
            // findEventsByUid (K3): an event by its id alone, with its occurrences.
            if (q.includes('e.series_master = ?')) {
              const uid = String(args.values?.[0] ?? '');
              return pimEvents().filter((e: any) => e.uid === uid || e.series_master === uid);
            }
            // getEventByUid (queryOne travels as a normal select; first row wins).
            if (q.includes('e.uid = ?')) {
              const uid = String(args.values?.[2] ?? '');
              const hit = pimEvents().find((e: any) => e.uid === uid);
              return hit ? [hit] : [];
            }
            // The grid query excludes series masters (`recurrence IS NULL`).
            return pimEvents().filter((e: any) => !e.recurrence);
          }
          // listSyncProblems (K1): what is not being synced. Opt-in rows; read
          // on every call, so a test can clear them and watch the view re-read.
          if (q.includes('FROM pim_state s JOIN pim_accounts')) return (window as any).__pimProblems ?? [];
          // getScopeState: an account's last failure, opt-in (the settings' account note).
          if (q.includes('FROM pim_state WHERE account_id = ?')) {
            const error = (window as any).__pimScopeError;
            return error && args.values?.[1] === 'account' ? [{ cursor: null, last_sync_ts: null, last_error: error, last_error_kind: 'transient', auth_revision: null }] : [];
          }
          if (q.includes('FROM pim_accounts')) {
            const custom = (window as any).__pimAccounts;
            if (custom) return custom;
            return [{ id: 'acc1', provider: 'caldav', label: 'Testkonto', config: '{}', enabled: 1 }];
          }
          if (q.includes('FROM pim_calendars')) {
            if ((window as any).__pimAccounts?.length === 0) return [];
            const cals = [{ account_id: 'acc1', cal_id: 'cal1', name: 'Privat', color: '#2a9d8f', selected: 1, read_only: 0 }];
            // Opt-in second calendar: the reminder filter only appears with more
            // than one, while other tests rely on there being exactly one writable.
            if ((window as any).__twoCalendars) cals.push({ account_id: 'acc1', cal_id: 'cal2', name: 'Arbeit', color: '#e76f51', selected: 1, read_only: 0 });
            return cals;
          }
          if (q.includes('FROM pim_tasklists') || q.includes('FROM pim_tasks')) return [];
          // listTasks: the task table's rows are none here, so every note comes with its text (db/noteTasks.ts).
          if (q.includes('SELECT path, title, content FROM fts_notes') || q.includes('LEFT JOIN note_tasks t')) {
            return noteRows()
              .filter((r) => r.mode !== 'attachment')
              .map((r) => ({ path: r.path, title: r.title, content: fs['/test-vault/' + r.path] }));
          }
          if (q.includes('FROM files WHERE is_deleted = 0')) return noteRows();
          if (q.includes("WHERE path LIKE '%.base'")) {
            return Object.keys(fs)
              .filter((p) => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p) && p.endsWith('.base'))
              .map((p) => ({ path: p.replace('/test-vault/', ''), title: null }));
          }
          // queryDatabaseFiles(): folder-scoped rows + a bulk properties fetch
          // (the calendar task overlay reads the standard task database here).
          if (q.includes('FROM files f')) {
            const pattern = String(args.values?.[0] ?? '');
            const prefix = pattern.replace(/%$/, '');
            return noteRows()
              .filter((r) => r.mode !== 'attachment' && (!prefix || r.path.startsWith(prefix)))
              .map((r) => ({ id: r.path, path: r.path, title: r.title, mtime_local: r.mtime_local, size_bytes: 1 }));
          }
          if (q.includes('FROM properties')) {
            const out: any[] = [];
            for (const rel of (args.values ?? []) as string[]) {
              const content = String(fs['/test-vault/' + rel] ?? '');
              const fm = content.match(/^---\n([\s\S]*?)\n---/);
              if (!fm) continue;
              for (const line of fm[1].split('\n')) {
                const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.+)$/);
                if (kv) out.push({ file_id: rel, key: kv[1], value: kv[2].replace(/^"|"$/g, ''), type: 'text' });
              }
            }
            return out;
          }
          if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
            return noteRows().map((r) => ({ path: r.path, title: r.title, mode: r.mode === 'obsidian' ? 'note' : r.mode }));
          }
          if (q.includes('SELECT path, title FROM files')) {
            return noteRows().filter((r) => r.mode !== 'attachment' && !r.path.endsWith('.base')).map((r) => ({ path: r.path, title: r.title }));
          }
          if (q.includes('SELECT path FROM files')) return noteRows().map((r) => ({ path: r.path }));
          return [];
        }
        if (cmd === 'plugin:sql|select_one') {
          const q = String(args.query);
          // getEventByUid (series "all events" resolves the master row).
          if (q.includes('FROM pim_events')) {
            const uid = String(args.values?.[2] ?? '');
            return pimEvents().find((e: any) => e.uid === uid) ?? null;
          }
          return null;
        }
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
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : args?.path || '';
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const content = fs[p];
          if (content === undefined || content.isDir) throw new Error('File not found');
          return Array.from(new TextEncoder().encode(content));
        }
        if (cmd === 'register_write_root') return 'mock-root:' + String(args.path).replace(/\/$/, '');
        if (cmd === 'write_file_atomic') {
          const root = String(args.rootId).replace(/^mock-root:/, '');
          const rel = String(args.relPath).replace(/^\/+/, '');
          const p = root ? root + '/' + rel : rel;
          fs[p] = args.encoding === 'base64' ? atob(String(args.contents)) : String(args.contents);
          return null;
        }
        if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : args?.path || '';
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const str = cmd === 'plugin:fs|write_text_file' ? new TextDecoder().decode(new Uint8Array(args)) : new TextDecoder().decode(new Uint8Array(args.data || args));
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
  });
});

async function openVault(page: any) {
  await page.goto('/');
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
}

/**
 * A CalDAV server in the page (issue 119, R2). It keeps the objects it is sent
 * and checks `If-Match` like a real one. With `rewrite` it behaves as iCloud
 * is suspected to: the PUT answer names an etag, and the server rewrites the
 * object right after - with an etag of its own and a property of its own.
 * Collection requests (discovery, pulls) get an empty multistatus.
 */
async function installCalDav(page: any, options: { rewrite: boolean }) {
  await page.addInitScript((opts: { rewrite: boolean }) => {
    const objects = new Map<string, { ics: string; etag: string }>();
    const calls: Array<{ method: string; url: string; ifMatch?: string; status: number }> = [];
    let n = 0;
    const header = (headers: Array<[string, string]>, name: string) => headers.find(([k]) => k.toLowerCase() === name)?.[1];
    const answer = (call: { method: string; url: string; ifMatch?: string }, status: number, headers: Array<[string, string]> = [], body = '') => {
      calls.push({ ...call, status });
      return { status, headers, body };
    };
    (window as any).__caldavFake = {
      objects,
      calls,
      responses: new Map(),
      nextRid: 0,
      handle(method: string, url: string, headers: Array<[string, string]>, body: string) {
        const call = { method, url, ifMatch: header(headers, 'if-match') };
        if (!url.endsWith('.ics')) {
          return { status: 207, headers: [['content-type', 'application/xml']], body: '<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"/>' };
        }
        const obj = objects.get(url);
        if (method === 'PUT') {
          if (call.ifMatch && obj?.etag !== call.ifMatch) return answer(call, 412);
          const etag = `"v${++n}"`;
          objects.set(url, opts.rewrite
            ? { ics: body.split('END:VEVENT').join('X-APPLE-TRAVEL-ADVISORY-BEHAVIOR:AUTOMATIC\r\nEND:VEVENT'), etag: `"v${n}-icloud"` }
            : { ics: body, etag });
          return answer(call, obj ? 204 : 201, [['etag', etag]]);
        }
        if (!obj) return answer(call, 404);
        if (method === 'GET') return answer(call, 200, [['etag', obj.etag], ['content-type', 'text/calendar']], obj.ics);
        if (method === 'DELETE') {
          if (call.ifMatch && obj.etag !== call.ifMatch) return answer(call, 412);
          objects.delete(url);
          return answer(call, 204);
        }
        return answer(call, 405);
      },
    };
  }, options);
}

/** Creates an event through the day pane's "+" and waits for it on screen. */
async function createEventToday(page: any, title: string) {
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await page.getByTestId('calendar-new-event').click();
  await page.getByTestId('event-title').fill(title);
  await page.getByTestId('event-save').click();
  const shown = page.getByTestId('calendar-timed-event').filter({ hasText: title });
  await expect(shown).toBeVisible();
  // Written: the server holds it.
  await expect.poll(() => page.evaluate(() => (window as any).__caldavFake.objects.size)).toBe(1);
  return shown;
}

async function deleteFromContextMenu(page: any, shown: any) {
  await shown.click({ button: 'right' });
  await page.getByTestId('ctx-delete').click();
  const confirm = page.getByRole('dialog').filter({ hasText: /Termin löschen|Delete event/ });
  await confirm.getByRole('button', { name: /Bestätigen|Confirm/ }).click();
}

test('an event the server rewrote after saving is deleted on the first try (issue 119, R2)', async ({ page }) => {
  await installCalDav(page, { rewrite: true });
  await openVault(page);
  const shown = await createEventToday(page, 'iCloud-Termin');
  await deleteFromContextMenu(page, shown);

  await expect.poll(() => page.evaluate(() => (window as any).__caldavFake.objects.size)).toBe(0);
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'iCloud-Termin' })).toHaveCount(0);
  // The refused guard was looked at, not reported: one read, one retry.
  const objectCalls = await page.evaluate(() => (window as any).__caldavFake.calls.filter((c: any) => c.method !== 'PUT').map((c: any) => [c.method, c.ifMatch ?? null, c.status]));
  expect(objectCalls).toEqual([
    ['DELETE', '"v1"', 412],
    ['GET', null, 200],
    ['DELETE', '"v1-icloud"', 204],
  ]);
  await expect(page.locator('.pv-toast').filter({ hasText: /extern geändert|changed remotely/ })).toHaveCount(0);
  await expect(page.getByRole('dialog').filter({ hasText: /Trotzdem löschen|Delete it anyway/ })).toHaveCount(0);
});

test('an event edited a moment ago is deleted with the etag of that edit (issue 119, R2)', async ({ page }) => {
  await installCalDav(page, { rewrite: false });
  await openVault(page);
  const shown = await createEventToday(page, 'Frisch bearbeitet');
  // A colour from the context menu is a write of its own: GET, then PUT.
  await shown.click({ button: 'right' });
  await page.getByTestId('ctx-colors').locator('[data-testid^="ctx-color-#"]').first().click();
  await expect.poll(() => page.evaluate(() => (window as any).__caldavFake.calls.filter((c: any) => c.method === 'PUT').length)).toBe(2);
  await deleteFromContextMenu(page, shown);

  await expect.poll(() => page.evaluate(() => (window as any).__caldavFake.objects.size)).toBe(0);
  // Sent with the etag the colour write was answered with - no refusal at all.
  const deletes = await page.evaluate(() => (window as any).__caldavFake.calls.filter((c: any) => c.method === 'DELETE').map((c: any) => [c.ifMatch ?? null, c.status]));
  expect(deletes).toEqual([['"v2"', 204]]);
});

test('an event changed elsewhere asks before it is deleted anyway (issue 119, R2)', async ({ page }) => {
  await installCalDav(page, { rewrite: false });
  await openVault(page);
  const shown = await createEventToday(page, 'Anderswo geändert');
  // Somebody else renames it on the server.
  await page.evaluate(() => {
    const dav = (window as any).__caldavFake;
    const [url, obj] = [...dav.objects.entries()][0];
    dav.objects.set(url, { ics: obj.ics.replace('SUMMARY:Anderswo geändert', 'SUMMARY:Umbenannt'), etag: '"elsewhere"' });
  });
  await deleteFromContextMenu(page, shown);
  const ask = page.getByRole('dialog').filter({ hasText: /Trotzdem löschen|Delete it anyway/ });
  await expect(ask).toBeVisible();
  // Nothing deleted yet; the answer deletes the state the server named.
  expect(await page.evaluate(() => (window as any).__caldavFake.objects.size)).toBe(1);
  await ask.getByRole('button', { name: /Löschen|Delete/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__caldavFake.objects.size)).toBe(0);
  const last = await page.evaluate(() => (window as any).__caldavFake.calls.filter((c: any) => c.method === 'DELETE').pop());
  expect(last.ifMatch).toBe('"elsewhere"');
});

test('month day-pane time grid; event -> meeting note on disk', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();

  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await expect(page.getByTestId('calendar-month-title')).not.toBeEmpty();

  // Today's month cell carries both fixture events (title snippets rendered).
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  const todayCell = page.getByTestId(`calendar-day-${todayKey}`);
  await expect(todayCell).toContainText('Standup');
  await expect(todayCell).toContainText('Feiertag');

  // The virtual view lands in the recents strip with its localized name + icon.
  const recentRow = page
    .getByTestId('recents-section')
    .getByRole('button', { name: /^(Calendar|Kalender)$/ });
  await expect(recentRow).toBeVisible();
  await expect(recentRow.locator('svg.lucide-calendar-range')).toBeVisible();

  // Select today -> the day pane is a time grid: all-day strip + a timed block.
  // The date number is the stable target: the cell's event rows are clickable
  // objects now, so a centre click would open a dialog instead (issue #34).
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  const dayPane = page.getByTestId('calendar-day-pane');
  await expect(dayPane.getByTestId('calendar-timegrid')).toBeVisible();
  await expect(page.getByTestId('calendar-allday-event').filter({ hasText: 'Feiertag' })).toBeVisible();
  const standup = page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' });
  await expect(standup).toBeVisible();

  // Click the event -> the PREVIEW (S2), which carries the "Meeting-Notiz"
  // action itself: writing a note about a meeting is not editing the meeting.
  await standup.click();
  await expect(page.getByTestId('event-peek')).toBeVisible();
  await page.getByTestId('event-peek-note').click();
  const notePath = `/test-vault/Meetings/${todayKey} Standup.md`;
  await expect.poll(() => page.evaluate((p: string) => (window as any).mockFs[p], notePath)).toBeTruthy();
  const noteContent = await page.evaluate((p: string) => (window as any).mockFs[p], notePath);
  expect(noteContent).toContain('uid: ev-standup');
  expect(noteContent).toContain('type: Meeting');
  expect(noteContent).toContain(`date: ${todayKey}`);
  expect(noteContent).toContain('# Standup');
  await expect(page.locator('.cm-content').getByText('Standup').first()).toBeVisible();

  // The SAME event again reuses the note (no duplicate sibling).
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-edit').click();
  await page.getByTestId('event-meeting-note').click();
  await expect
    .poll(() => page.evaluate((p: string) => Boolean((window as any).mockFs[p]), `/test-vault/Meetings/${todayKey} Standup 2.md`))
    .toBe(false);
});

test('meeting note from the vault meeting-note template, anchor written after it (E24)', async ({ page }) => {
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Templates'] = { isDir: true };
    fs['/test-vault/Templates/Meeting.md'] = [
      '---',
      'plainva:',
      '  pim:',
      '    uid: not-this-event',
      '---',
      '## {{title}} in {{location}}',
      'Leitung: {{organizer}}',
      '{{attendees:list}}',
      '',
    ].join('\n');
    fs.__meetingTemplate = 'Meeting.md';
  });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-note').click();
  const notePath = `/test-vault/Meetings/${todayKey} Standup.md`;
  await expect.poll(() => page.evaluate((p: string) => (window as any).mockFs[p], notePath)).toBeTruthy();
  const note = await page.evaluate((p: string) => (window as any).mockFs[p], notePath);
  expect(note).toContain('## Standup in Raum 5');
  expect(note).toContain('Leitung: Chef');
  expect(note).toContain('- a@example.org');
  // The template's own anchor did not survive: the note points at ITS event.
  expect(note).toContain('uid: ev-standup');
  expect(note).not.toContain('not-this-event');
  expect(note).toContain(`date: ${todayKey}`);
});

test('event preview: a Safe Link shows its target and opens itself; Join opens the meeting (E25)', async ({ page }) => {
  const teams = 'https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0';
  const safe =
    'https://nam12.safelinks.protection.outlook.com/?url=' +
    encodeURIComponent('https://contoso.sharepoint.com/sites/Planung/Q4.docx') +
    '&data=05%7C02%7C%7Cc0ffee&reserved=0';
  await page.addInitScript(({ safe, teams }) => {
    (window as any).__pimLinks = { description: `Microsoft Teams meeting\nDocuments: ${safe}`, meeting_url: teams };
  }, { safe, teams });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  const body = page.getByTestId('event-peek-body');
  await expect(body).toBeVisible();
  const chip = body.locator('a.pv-evtdesc__link');
  await expect(chip).toHaveText('contoso.sharepoint.com');
  await expect(chip).toHaveAttribute('href', safe);
  await expect(body.locator('.pv-evtdesc__via')).toHaveText(/Safe Links/);
  await expect(body).not.toContainText('safelinks');
  await chip.click();
  // The organisation's check is not skipped: what opens is the Safe Link itself.
  await expect.poll(() => page.evaluate(() => (window as any).__opened ?? [])).toEqual([safe]);
  const join = page.getByTestId('event-join');
  await expect(join).toHaveText(/(Join|Teilnehmen) · Teams/);
  await join.click();
  await expect.poll(() => page.evaluate(() => (window as any).__opened ?? [])).toEqual([safe, teams]);
});

test('event preview without an online meeting has no Join button (E25)', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await expect(page.getByTestId('event-peek-body')).toContainText('Kurzes Standup');
  await expect(page.getByTestId('event-join')).toHaveCount(0);
});

test('right-click an event opens the quick-action context menu (edit/colour/RSVP)', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  // Day view renders today's timed events as blocks.
  await page.getByTestId('calendar-mode-day').click();
  const standup = page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' });
  await expect(standup).toBeVisible();
  await standup.click({ button: 'right' });
  // The context menu mirrors the ⋮ actions + inline quick-sets.
  await expect(page.getByTestId('ctx-edit')).toBeVisible();
  await expect(page.getByTestId('ctx-meeting-note')).toBeVisible();
  await expect(page.getByTestId('ctx-delete')).toBeVisible();
  // Colour swatch row (writable event) + RSVP (ev-standup carries a self invitee).
  await expect(page.getByTestId('ctx-colors')).toBeVisible();
  await expect(page.getByTestId('ctx-rsvp-accept')).toBeVisible();
  // Only one writable calendar in the fixture -> no "block in other calendars" item.
  await expect(page.getByTestId('ctx-block')).toHaveCount(0);
  // Choosing "edit" opens the full dialog.
  await page.getByTestId('ctx-edit').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();
});

test('mail-client E6: an event can be emailed as an iCal invite', async ({ page }) => {
  await openVault(page);
  await page.evaluate(() => {
    (window as any).__composed = null;
    window.addEventListener('plainva-compose-mail', (e) => { (window as any).__composed = (e as CustomEvent).detail; });
  });
  await page.getByTestId('ribbon-calendar').click();
  // The dense agenda opens the edit dialog on click; "email as invite" lives in
  // that dialog's ⋮ actions menu.
  await page.getByTestId('calendar-mode-agenda').click();
  await expect(page.getByTestId('calendar-agenda')).toBeVisible();
  await page.getByTestId('calendar-agenda').getByTestId('calendar-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();
  await page.getByTestId('event-actions-menu').click();
  await page.getByTestId('event-email-invite').click();

  await expect.poll(() => page.evaluate(() => (window as any).__composed ?? null)).toBeTruthy();
  const c = await page.evaluate(() => (window as any).__composed);
  expect(c.to).toContain('a@example.org');
  expect(c.attachments[0].name).toBe('invite.ics');
  expect(c.attachments[0].mime).toContain('text/calendar');
  const ics = await page.evaluate((b64: string) => decodeURIComponent(escape(atob(b64))), c.attachments[0].contentBase64);
  expect(ics).toContain('METHOD:REQUEST');
  expect(ics).toContain('SUMMARY:Standup');
  expect(ics).toContain('ORGANIZER:mailto:me@example.org');
  // The compose dialog opens globally with the invite attachment chip.
  await expect(page.getByTestId('draft-attachments')).toContainText('invite.ics');
});

test('event dialog: create validation + provider-error surface, edit prefill, delete confirm', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();

  // The day-pane "+" opens the create dialog (mock calendar is writable).
  await page.getByTestId('calendar-new-event').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();

  // Empty title -> inline validation, dialog stays open.
  await page.getByTestId('event-save').click();
  await expect(page.getByTestId('event-error')).toBeVisible();

  // With a title the dialog closes with the save and the event is on its way
  // (issue 119). No mock credentials -> the provider layer refuses, the event
  // is taken back, and the refusal is said once with the way to try again —
  // instead of pretending success, and instead of holding the dialog open
  // until a provider has answered.
  await page.getByTestId('event-title').fill('Neuer Test-Termin');
  await page.getByTestId('event-save').click();
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  const refused = page.locator('.pv-toast--error').filter({ hasText: /nicht gespeichert|was not saved/ });
  await expect(refused).toBeVisible();
  await expect(refused.locator('.pv-toast-action')).toHaveText(/Erneut versuchen|Try again/);
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Neuer Test-Termin' })).toHaveCount(0);
  // Trying again makes the same attempt: refused again, said again.
  await refused.locator('.pv-toast-action').click();
  await expect(page.locator('.pv-toast--error').filter({ hasText: /nicht gespeichert|was not saved/ })).toBeVisible();
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Neuer Test-Termin' })).toHaveCount(0);

  // Clicking the timed block opens the edit dialog prefilled with its values.
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('event-title')).toHaveValue('Standup');
  await expect(page.getByTestId('event-start-time')).toHaveValue('10:00');
  await expect(page.getByTestId('event-end-time')).toHaveValue('11:00');
  await expect(page.getByTestId('event-location')).toHaveValue('Raum 5');
  await expect(page.getByTestId('event-description')).toContainText('Kurzes Standup');
  // The event's own colour preselects its swatch, and the dialog offers the palette.
  await expect(page.getByTestId('event-color-#039be5')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('event-color-#d50000').click();
  await expect(page.getByTestId('event-color-#d50000')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('event-color-#039be5')).toHaveAttribute('aria-pressed', 'false');

  // RSVP back-channel: attendees with their status, plus the own accept/decline
  // buttons (the user is an invited attendee). No provider in the mock, so a
  // response surfaces the "unsupported" error inline instead of pretending.
  await expect(page.getByTestId('event-attendees')).toContainText('Chef');
  await expect(page.getByTestId('event-attendees')).toContainText('Ich');
  await expect(page.getByTestId('rsvp-accept')).toBeVisible();
  await page.getByTestId('rsvp-decline').click();
  await expect(page.getByTestId('event-error')).toBeVisible();

  // Delete from the dialog (via the ⋮ actions menu) -> danger confirm naming the event; cancel keeps it.
  await page.getByTestId('event-actions-menu').click();
  await page.getByTestId('event-delete').click();
  const confirm = page.getByRole('dialog').filter({ hasText: /Termin löschen|Delete event/ });
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('Standup');
  await confirm.getByRole('button', { name: /Abbrechen|Cancel/ }).click();
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' })).toBeVisible();
});

test('series instance: the preview names the series; editing routes through the scope dialog', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();

  const seriesBlock = page.getByTestId('calendar-timed-event').filter({ hasText: 'Wochenmeeting' });
  // The block carries the recurrence badge.
  await expect(seriesBlock.locator('svg.lucide-repeat')).toBeVisible();

  // S2: a click OPENS THE PREVIEW — no scope question, because nothing is being
  // changed yet. The series is named instead of questioned.
  await seriesBlock.click();
  await expect(page.getByTestId('event-peek')).toBeVisible();
  await expect(page.getByTestId('series-scope')).toHaveCount(0);
  await expect(page.getByTestId('event-peek-series')).toContainText(/Serientermin|Recurring/);
  await expect(page.getByTestId('event-peek-title')).toHaveText('Wochenmeeting');
  // The rule lives on the master, which the grid query excludes — the preview
  // fetches it, so "weekly" has to appear without the master being in the list.
  await expect(page.getByTestId('event-peek-series')).toContainText(/Wöchentlich|Weekly/);

  // S3: editing opens the OCCURRENCE without any question — the form prefills
  // from the instance (14:00), not from the master.
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('series-scope')).toHaveCount(0);
  await expect(page.getByTestId('event-title')).toHaveValue('Wochenmeeting');
  await expect(page.getByTestId('event-start-time')).toHaveValue('14:00');

  // Saving it UNCHANGED asks nothing and writes nothing. The mock has no
  // credentials, so an attempted write is refused and says so in a toast (see
  // the "provider-error surface" test) — a close WITHOUT that toast is the
  // proof that no provider call was made at all.
  await page.getByTestId('event-save').click();
  await expect(page.getByTestId('series-scope')).toHaveCount(0);
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  await expect(page.getByTestId('event-error')).toHaveCount(0);
  await expect(page.locator('.pv-toast--error')).toHaveCount(0);

  // A CHANGED time asks — and the question names the change.
  await seriesBlock.click();
  await page.getByTestId('event-peek-edit').click();
  await page.getByTestId('event-start-time').fill('14:15');
  await page.getByTestId('event-save').click();
  await expect(page.getByTestId('series-scope')).toBeVisible();
  await expect(page.getByTestId('series-scope-changes')).toContainText('14:00–15:00');
  await expect(page.getByTestId('series-scope-changes')).toContainText('14:15–15:00');
  await page.getByTestId('series-scope-this').click();
  await expect(page.getByTestId('series-scope')).toHaveCount(0);
});

test('event preview: a click reads, it does not edit — and carries every action', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();

  // A click opens the preview, NOT the form: the edit fields must not be there.
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await expect(page.getByTestId('event-peek')).toBeVisible();
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  await expect(page.getByTestId('event-peek-title')).toHaveText('Standup');
  await expect(page.getByTestId('event-peek-when')).not.toBeEmpty();

  // It does not dim the app — the calendar stays readable beside it (the
  // FloatingWindow contract), and the grid is still there.
  await expect(page.getByTestId('calendar-day-pane')).toBeVisible();

  // Every action of the context menu is reachable from the ⋮.
  await page.getByTestId('event-peek-more').click();
  await expect(page.getByTestId('ctx-edit')).toBeVisible();
  await expect(page.getByTestId('ctx-meeting-note')).toBeVisible();
  await expect(page.getByTestId('ctx-email-invite')).toBeVisible();
  await expect(page.getByTestId('ctx-delete')).toBeVisible();
  await page.keyboard.press('Escape');

  // Escape closes the window; the edit button is the deliberate way into the form.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('event-peek')).toHaveCount(0);
  await page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('event-title')).toHaveValue('Standup');
});

test('quick-create: clicking an empty slot opens the popover; "more options" -> full dialog', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-day').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  const col = page.getByTestId(`calendar-timecol-${todayKey}`);
  await expect(col).toBeVisible();

  // Click an empty area near the top (early hours have no fixture events) ->
  // the quick-create popover appears.
  await col.click({ position: { x: 40, y: 90 } });
  await expect(page.getByTestId('calendar-quick-create')).toBeVisible();
  await page.getByTestId('calendar-quick-title').fill('Kaffeepause');

  // "More options" carries the draft into the full editor.
  await page.getByTestId('calendar-quick-more').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();
  await expect(page.getByTestId('event-title')).toHaveValue('Kaffeepause');
});

test('an existing event can be dragged to reschedule and resized; a tiny drag stays a click', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-day').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  const col = page.getByTestId(`calendar-timecol-${todayKey}`);
  await expect(col).toBeVisible();
  const block = col.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' });
  await block.scrollIntoViewIfNeeded();
  // The block carries the event's OWN colour (#039be5), not the calendar's.
  // It arrives as --evt-color since the state classes decide whether that colour
  // fills, hatches or only outlines (F7/F8) — this fixture's Standup is an
  // unanswered invitation, so it outlines. The contract pinned here is which
  // colour wins, independent of the fill mode.
  await expect(block).toHaveCSS('--evt-color', '#039be5');
  await expect(block).toHaveCSS('box-shadow', /rgb\(3, 155, 229\)/);
  // Hover FIRST: that waits for the element to be stable and actionable, so the
  // box read afterwards cannot be stale. On a slow CI runner the old order
  // (measure, then move) could press the mouse next to the block — no drag, no
  // write, no toast, and the test failed on all three attempts (run 30533118598).
  // The now line spans the whole column at the current minute. It is decoration
  // and must let pointers through, or an event happening RIGHT NOW cannot be
  // clicked or dragged — which is also how this test failed on CI at 10:11 UTC
  // with a fixture event at 10:00.
  await expect(page.getByTestId('calendar-now-line')).toHaveCSS('pointer-events', 'none');
  await block.hover({ position: { x: 20, y: 8 } });
  const box = await block.boundingBox();
  expect(box).not.toBeNull();
  if (!box) return;

  // Drag the body down ~2 hours -> reschedule. The mock has no provider, so the
  // write attempt surfaces an error toast; the block is treated as a drag, NOT a
  // click, so the edit dialog stays closed.
  await page.mouse.move(box.x + box.width / 2, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 8 + 44, { steps: 4 });
  await page.mouse.move(box.x + box.width / 2, box.y + 8 + 92, { steps: 4 });
  await page.mouse.up();
  await expect(page.locator('.pv-toast--error').first()).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);

  // Drag the bottom-edge resize handle down -> another reschedule write attempt.
  const handle = block.getByTestId('calendar-event-resize');
  const hbox = await handle.boundingBox();
  expect(hbox).not.toBeNull();
  if (hbox) {
    await page.mouse.move(hbox.x + hbox.width / 2, hbox.y + hbox.height / 2);
    await page.mouse.down();
    await page.mouse.move(hbox.x + hbox.width / 2, hbox.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('.pv-toast--error').first()).toBeVisible({ timeout: 15000 });
    await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  }

  // A tiny drag (below the snap threshold) is still a click -> the dialog opens.
  const box2 = await block.boundingBox();
  if (box2) {
    await page.mouse.move(box2.x + box2.width / 2, box2.y + 8);
    await page.mouse.down();
    await page.mouse.move(box2.x + box2.width / 2, box2.y + 10, { steps: 2 });
    await page.mouse.up();
  }
  // A tiny drag is still a click — and a click now opens the preview (S2).
  await expect(page.getByTestId('event-peek-title')).toHaveText('Standup');
});

test('blockers: the chain mark, a dragged blocker asks before it is written, a deletion asks about them (K3)', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    (window as any).__twoCalendars = true;
    (window as any).__pimBlockers = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-day').click();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  const col = page.getByTestId(`calendar-timecol-${todayKey}`);
  await expect(col).toBeVisible();
  const chain = /Verknüpfter Kalenderblock|Linked calendar block/;
  const blocker = col.getByTestId('calendar-timed-event').filter({ hasText: /Beschäftigt/ });
  const board = col.getByTestId('calendar-timed-event').filter({ hasText: 'Vorstandssitzung' });
  await blocker.scrollIntoViewIfNeeded();

  // The mark: on the blocker and on the event that has one, on nothing else.
  await expect(blocker.getByLabel(chain)).toHaveCount(1);
  await expect(board.getByLabel(chain)).toHaveCount(1);
  await expect(col.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).getByLabel(chain)).toHaveCount(0);

  // Drag the blocker up an hour. It asks before anything is written — and
  // stays where it was dropped while the question is open.
  await blocker.hover({ position: { x: 12, y: 8 } });
  const before = await blocker.boundingBox();
  expect(before).not.toBeNull();
  if (!before) return;
  const dragUp = async () => {
    const box = (await blocker.boundingBox())!;
    await page.mouse.move(box.x + 12, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 12, box.y + 8 - 22, { steps: 4 });
    await page.mouse.move(box.x + 12, box.y + 8 - 46, { steps: 4 });
    await page.mouse.up();
  };
  await dragUp();
  const ask = page.getByTestId('blocker-ask');
  await expect(ask).toBeVisible();
  await expect(ask).toContainText('Vorstandssitzung');
  await expect(ask).toContainText('Arbeit');
  await expect(ask).toContainText('Privat');
  await expect(ask).not.toContainText('{{');
  // Preselected: the answer that changes nothing the user did not touch.
  await expect(page.getByTestId('blocker-ask-only')).toBeChecked();
  await expect(page.getByTestId('blocker-ask-source')).not.toBeChecked();
  await expect.poll(async () => (await blocker.boundingBox())?.y ?? 0).toBeLessThan(before.y - 20);
  // The event has not moved: the question is still open.
  expect(Math.abs(((await board.boundingBox())?.y ?? 0) - before.y)).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath('blocker-question.png') });

  // Cancel: nothing was written, the blocker is back where the cache has it.
  await page.getByRole('dialog').getByRole('button', { name: /Abbrechen|Cancel/ }).click();
  await expect(ask).toHaveCount(0);
  await expect.poll(async () => Math.abs(((await blocker.boundingBox())?.y ?? 0) - before.y)).toBeLessThan(2);
  await expect(page.locator('.pv-toast--error')).toHaveCount(0);

  // Again, and this time "the event": the write goes to the EVENT, so it moves
  // with its blocker at once — and, with no provider in the mock, is refused
  // and both are taken back.
  await dragUp();
  await expect(ask).toBeVisible();
  await page.getByTestId('blocker-ask-source').check();
  await page.getByTestId('blocker-ask-confirm').click();
  await expect(ask).toHaveCount(0);
  const refused = page.locator('.pv-toast--error').filter({ hasText: /nicht gespeichert|was not saved/ });
  await expect(refused).toBeVisible({ timeout: 15000 });
  await expect.poll(async () => Math.abs(((await blocker.boundingBox())?.y ?? 0) - before.y)).toBeLessThan(2);
  await expect.poll(async () => Math.abs(((await board.boundingBox())?.y ?? 0) - before.y)).toBeLessThan(2);

  // The preview says what the mark means.
  await board.click();
  await expect(page.getByTestId('event-peek-linked')).toHaveText(chain);
  // Deleting an event that has blockers asks about them, ticked.
  await page.getByTestId('event-peek-more').click();
  await page.getByTestId('ctx-delete').click();
  const del = page.getByTestId('delete-blockers');
  await expect(del).toBeVisible();
  await expect(del).toContainText('Vorstandssitzung');
  await expect(del).toContainText('(1)');
  await expect(del).toContainText('Arbeit');
  await expect(page.getByTestId('delete-blockers-also')).toBeChecked();
  await page.screenshot({ path: testInfo.outputPath('blocker-delete-question.png') });
  await page.getByRole('dialog').getByRole('button', { name: /Abbrechen|Cancel/ }).click();
  await expect(del).toHaveCount(0);
  await expect(board).toBeVisible();
  await expect(blocker).toBeVisible();
});

const CAL_TASK_DB_YAML = `properties:
  note.status:
    plainva:
      input: status
      options:
        - value: Offen
        - value: In Arbeit
        - value: Erledigt
  note.frist:
    plainva:
      input: date
views:
  - type: table
    name: Tabelle
    order:
      - file.name
      - note.status
      - note.frist
filters:
  and:
    - file.folder == "Aufgaben"
`;

test('the calendar optionally overlays due tasks from the standard task database', async ({ page }) => {
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Aufgaben'] = { isDir: true };
    fs['/test-vault/Aufgaben.base'] = yaml;
    fs.__taskDb = 'Aufgaben.base';
    fs['/test-vault/Aufgaben/Steuer.md'] = `---\nstatus: Offen\nfrist: ${today}\n---\n# Steuer\n`;
  }, CAL_TASK_DB_YAML);
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();

  // Off by default: the due task is not shown on the grid.
  await expect(page.getByTestId('calendar-task').filter({ hasText: 'Steuer' })).toHaveCount(0);

  // Toggle tasks on -> the due task appears in today's day-pane strip.
  await page.getByTestId('calendar-toggle-tasks').click();
  await expect(page.getByTestId('calendar-task').filter({ hasText: 'Steuer' })).toBeVisible();

  // The preference persists across a reload (device-local, like the graph pins).
  await page.reload();
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-task').filter({ hasText: 'Steuer' })).toBeVisible();
});

test('the calendar checkbox ticks a task off, without opening the note (issue #34)', async ({ page }) => {
  // Wave 4: the checkbox was drawn but did nothing — every click opened the note.
  // It writes through the same path the Tasks overview uses, so a mirrored
  // provider task cannot drift depending on WHERE it was ticked off.
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Aufgaben'] = { isDir: true };
    fs['/test-vault/Aufgaben.base'] = yaml;
    fs.__taskDb = 'Aufgaben.base';
    fs['/test-vault/Aufgaben/Steuer.md'] = `---\nstatus: Offen\nfrist: ${today}\n---\n# Steuer\n`;
  }, CAL_TASK_DB_YAML);
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await page.getByTestId('calendar-toggle-tasks').click();

  const row = page.getByTestId('calendar-task').filter({ hasText: 'Steuer' });
  await expect(row).toBeVisible();
  await row.getByTestId('calendar-task-checkbox').click();

  // The note is marked done on disk — the status column follows the convention
  // (last option = done).
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Aufgaben/Steuer.md'] as string), {
      timeout: 10000,
    })
    .toContain('status: Erledigt');

  // The click stayed on the checkbox: no note was opened alongside it.
  await expect(page.locator('.cm-content')).toHaveCount(0);
});

test('a checkbox from a note is on its due day in both calendars, without a task database, and its box ticks the line (TestFlight 136)', async ({ page }) => {
  // The calendars read the task database alone, so a Tasks-plugin line due
  // today was on the planner's Today and on no calendar. "Show tasks" needed a
  // task database to be offered at all.
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Haushalt.md'] = `# Haushalt\n\n- [ ] Drucker einrichten 📅 ${today}\n- [ ] Ohne Datum\n`;
    // A note that opts out of task aggregation: its box is nobody's to-do.
    fs['/test-vault/Vorlage.md'] = `---\nplainva:\n  tasks: false\n---\n# Vorlage\n\n- [ ] Vorlagenaufgabe 📅 ${today}\n`;
  });
  await openVault(page);
  const todayKey = await page.evaluate(() => (window as any).__todayKey);

  // The sidebar calendar's day menu lists it with the day's appointments.
  await page.getByTestId(`sidecal-day-${todayKey}`).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Drucker einrichten' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Vorlagenaufgabe' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await page.getByTestId('calendar-toggle-tasks').click();
  const row = page.getByTestId('calendar-task').filter({ hasText: 'Drucker einrichten' });
  await expect(row).toBeVisible();
  await expect(page.getByTestId('calendar-task').filter({ hasText: 'Vorlagenaufgabe' })).toHaveCount(0);

  // The box ticks the line in the note, with its completion date, and nothing else.
  await row.getByTestId('calendar-task-checkbox').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Haushalt.md'] as string), { timeout: 10000 })
    .toMatch(new RegExp(`^# Haushalt\\n\\n- \\[x\\] Drucker einrichten 📅 ${todayKey} ✅ ${todayKey}\\n- \\[ \\] Ohne Datum\\n$`));
  await expect(page.locator('.cm-content')).toHaveCount(0);
});

test('month grid: a task row opens its note (issue #34)', async ({ page }) => {
  // The rows used to be plain text inside the day button — the pointer promised
  // a jump that never came. Due date sits on a day without fixture events, so
  // the cell has a line left for the task.
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const quiet = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 3);
    const due = `${quiet.getFullYear()}-${pad(quiet.getMonth() + 1)}-${pad(quiet.getDate())}`;
    fs['/test-vault/Aufgaben'] = { isDir: true };
    fs['/test-vault/Aufgaben.base'] = yaml;
    fs.__taskDb = 'Aufgaben.base';
    fs['/test-vault/Aufgaben/Steuer.md'] = `---
status: Offen
frist: ${due}
---
# Steuer
`;
  }, CAL_TASK_DB_YAML);
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await page.getByTestId('calendar-toggle-tasks').click();

  const monthTask = page.getByTestId('calendar-month-task').filter({ hasText: 'Steuer' });
  await expect(monthTask).toBeVisible();
  await monthTask.click();
  await expect(page.locator('.cm-content').getByText('Steuer').first()).toBeVisible();
});

test('month grid: an event row opens its dialog, the free cell area opens the day', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);

  // The event row opens the edit dialog (same path as the time grid).
  await page.getByTestId('calendar-month-event').filter({ hasText: 'Standup' }).first().click();
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();
  await page.getByRole('dialog').filter({ has: page.getByTestId('event-edit-form') }).getByRole('button', { name: /Abbrechen|Cancel/ }).click();
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);

  // Clicking the cell itself still selects the day instead of an object.
  await page.getByTestId(`calendar-day-number-${todayKey}`).click();
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  await expect(page.getByTestId('calendar-day-pane')).toBeVisible();
});

test('view modes: month / day / 3-day / week are time grids, agenda is a list', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);

  // Month is the default: grid + day-pane time grid.
  await expect(page.getByTestId('calendar-grid')).toBeVisible();
  await expect(page.getByTestId('calendar-day-pane')).toBeVisible();

  // Day: a single-column time grid, no day pane, no month grid.
  await page.getByTestId('calendar-mode-day').click();
  await expect(page.getByTestId('calendar-timegrid')).toBeVisible();
  await expect(page.getByTestId('calendar-grid')).toHaveCount(0);
  await expect(page.getByTestId('calendar-day-pane')).toHaveCount(0);
  await expect(page.getByTestId(`calendar-timecol-${todayKey}`).getByTestId('calendar-timed-event').filter({ hasText: 'Standup' })).toBeVisible();

  // 3-day: still a time grid.
  await page.getByTestId('calendar-mode-3day').click();
  await expect(page.getByTestId('calendar-timegrid')).toBeVisible();

  // Week: 7 columns, no day pane, today's column carries the timed event ->
  // clicking it opens the edit dialog (single event -> no scope prompt).
  await page.getByTestId('calendar-mode-week').click();
  await expect(page.getByTestId('calendar-timegrid')).toBeVisible();
  await expect(page.getByTestId('calendar-day-pane')).toHaveCount(0);
  await page.getByTestId(`calendar-timecol-${todayKey}`).getByTestId('calendar-timed-event').filter({ hasText: 'Standup' }).click();
  await page.getByTestId('event-peek-edit').click();
  await expect(page.getByTestId('event-title')).toHaveValue('Standup');
  await page.getByRole('dialog').getByRole('button', { name: /Abbrechen|Cancel/ }).click();

  // Agenda: no time grid; a dense timeline (date rail + compact rows, actions
  // in the row's edit dialog).
  await page.getByTestId('calendar-mode-agenda').click();
  await expect(page.getByTestId('calendar-agenda')).toBeVisible();
  await expect(page.getByTestId('calendar-timegrid')).toHaveCount(0);
  await expect(page.getByTestId('agenda-day').first()).toBeVisible();
  await expect(page.getByTestId('calendar-agenda').getByTestId('calendar-event').filter({ hasText: 'Standup' })).toBeVisible();

  // The chosen view persists across a reload.
  await page.reload();
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-agenda')).toBeVisible();
});

test('with a calendar service a day of the sidebar calendar opens the calendar at that day (issue #222)', async ({ page }) => {
  await openVault(page);
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await expect(page.getByTestId('ribbon-calendar')).toBeVisible();
  await page.getByTestId(`sidecal-day-${todayKey}`).click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  // Nothing was created on the way: the calendar is the answer here.
  expect(await page.evaluate((key) => (window as any).mockFs['/test-vault/' + key + '.md'] ?? null, todayKey)).toBeNull();
});

test('without a calendar service a day of the sidebar calendar opens its daily note instead of the empty calendar (issue #222)', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pimAccounts = [];
  });
  await openVault(page);
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await expect(page.getByTestId('ribbon-calendar')).toHaveCount(0);
  await page.getByTestId(`sidecal-day-${todayKey}`).click();
  await expect.poll(() => page.evaluate((key) => (window as any).mockFs['/test-vault/' + key + '.md'] ?? null, todayKey)).toBeTruthy();
  await expect(page.getByTestId(`sidecal-day-${todayKey}`)).toHaveAttribute('aria-current', 'date');
  await expect(page.getByTestId('calendar-view')).toHaveCount(0);
  // The menu's "Open calendar" still opens the calendar, with its explanation.
  await page.getByTestId(`sidecal-day-${todayKey}`).click({ button: 'right' });
  await page.getByTestId('sidecal-menu-open').click();
  await expect(page.getByTestId('calendar-open-settings')).toBeVisible();
});

test('calendar tab without accounts: ribbon entry is gated away, palette still opens the empty state into cloud accounts', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pimAccounts = [];
  });
  await openVault(page);

  // Cloud-accounts gating (mockup 6): no account carries the calendar
  // service, so the ribbon shortcut disappears entirely.
  await expect(page.getByTestId('ribbon-tasks')).toBeVisible();
  await expect(page.getByTestId('ribbon-calendar')).toHaveCount(0);

  // The palette command still reaches the tab (persisted layouts/deep links).
  await page.keyboard.press('Control+p');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  await palette.getByRole('button', { name: /Kalender öffnen|Open calendar/ }).click();

  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await expect(page.getByTestId('calendar-open-settings')).toBeVisible();
  await page.getByTestId('calendar-open-settings').click();
  // The empty state deep-links into Cloud accounts - into the connect
  // assistant, with its own service ticked (settings plan 2026-10-29, E7).
  const dialog = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: /^(Cloud-Konten|Cloud accounts)$/ })).toBeVisible();
  await expect(dialog.getByTestId('cloudacct-tile-search')).toBeVisible();
  await dialog.getByTestId('cloudacct-provider-google').click();
  await expect(dialog.getByTestId('cloudacct-svc-calendar')).toBeChecked();
  await expect(dialog.getByTestId('cloudacct-svc-files')).not.toBeChecked();
  await expect(dialog.getByTestId('cloudacct-svc-mail')).not.toBeChecked();
});

test('a pinned note tab and the calendar tab both survive a restart (report 2026-07-29)', async ({ page }) => {
  await openVault(page);

  // Open the note, then pin its tab through the tab context menu.
  await page.getByText('Todo').first().click();
  const noteTab = page.getByRole('tab', { name: /Todo/ });
  await expect(noteTab).toBeVisible();
  await noteTab.click({ button: 'right' });
  await page.getByRole('menuitem', { name: /Tab anheften|Pin tab/ }).click();

  // A virtual view alongside it — this is the one that used to be dropped on
  // every restart, because asking the vault for "plainva://calendar" says no.
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Kalender|Calendar/ })).toBeVisible();

  await page.reload();
  await expect(page.getByText('Todo').first()).toBeVisible({ timeout: 20000 });

  // Both tabs came back, and the pin came back with its tab: the menu now
  // offers to REMOVE the pin.
  const restoredNoteTab = page.getByRole('tab', { name: /Todo/ });
  await expect(restoredNoteTab).toBeVisible();
  await expect(page.getByRole('tab', { name: /Kalender|Calendar/ })).toBeVisible();
  // A restored tab can become visible from the persisted shell before React
  // has attached the context-menu handler. Select it first and observe the
  // active state, which is the deterministic hydration boundary for the
  // secondary click below.
  await restoredNoteTab.click();
  await expect(restoredNoteTab).toHaveAttribute('aria-selected', 'true');
  await restoredNoteTab.click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: /Anheftung aufheben|Unpin tab/ })).toBeVisible();
});

/**
 * F7/F8: a cancelled appointment, an unanswered invitation and a tentative one
 * used to look EXACTLY like an event that is going ahead — the model carried
 * `status` and the own RSVP all along, no view read either. Now the fill decides
 * it: filled = confirmed, hatched = tentative, outline = cancelled or not yet
 * answered, plus a struck-through title when it is off and the state word in the
 * agenda, where there is room for it.
 */
test('event states: cancelled/unanswered outline, tentative hatches, agenda names them', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__pimStates = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);

  // --- time grid (day view) -------------------------------------------------
  await page.getByTestId('calendar-mode-day').click();
  const col = page.getByTestId(`calendar-timecol-${todayKey}`);

  // Standup: the fixture's own RSVP list says needsAction for "Ich" -> the
  // invitation is unanswered, so the block is an OUTLINE, not a fill.
  const unanswered = col.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' });
  await expect(unanswered).toHaveAttribute('data-state', 'unanswered');
  const unansweredStyle = await unanswered.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { bg: cs.backgroundColor, image: cs.backgroundImage, shadow: cs.boxShadow };
  });
  expect(unansweredStyle.bg).toBe('rgba(0, 0, 0, 0)');
  expect(unansweredStyle.shadow).toContain('inset');

  // Cancelled: outline AND a struck-through title.
  const off = col.getByTestId('calendar-timed-event').filter({ hasText: 'Abgesagtes Meeting' });
  await expect(off).toHaveAttribute('data-state', 'cancelled');
  const offStyle = await off.evaluate((el) => {
    const cs = getComputedStyle(el);
    const title = el.querySelector('.pv-evt-title') as HTMLElement;
    return { bg: cs.backgroundColor, shadow: cs.boxShadow, line: getComputedStyle(title).textDecorationLine };
  });
  expect(offStyle.bg).toBe('rgba(0, 0, 0, 0)');
  expect(offStyle.shadow).toContain('inset');
  expect(offStyle.line).toContain('line-through');

  // Tentative: still filled with its calendar colour, but hatched.
  const maybe = col.getByTestId('calendar-timed-event').filter({ hasText: 'Vielleicht-Termin' });
  await expect(maybe).toHaveAttribute('data-state', 'tentative');
  const maybeImage = await maybe.evaluate((el) => getComputedStyle(el).backgroundImage);
  expect(maybeImage).toContain('repeating-linear-gradient');

  // --- agenda: the same states, plus the word --------------------------------
  await page.getByTestId('calendar-mode-agenda').click();
  await expect(page.getByTestId('calendar-agenda')).toBeVisible();
  const offRow = page.getByTestId('calendar-agenda').getByTestId('calendar-event').filter({ hasText: 'Abgesagtes Meeting' });
  await expect(offRow).toHaveAttribute('data-state', 'cancelled');
  await expect(offRow.getByTestId('calendar-event-state')).toHaveText(/Abgesagt|Cancelled/i);
  // The mark next to the title is hollow, the title struck through.
  const rowLook = await offRow.evaluate((el) => {
    const mark = el.querySelector('.pv-evt-mark') as HTMLElement;
    const title = el.querySelector('.pv-evt-title') as HTMLElement;
    return { mark: getComputedStyle(mark).backgroundColor, shadow: getComputedStyle(mark).boxShadow, line: getComputedStyle(title).textDecorationLine };
  });
  expect(rowLook.mark).toBe('rgba(0, 0, 0, 0)');
  expect(rowLook.shadow).toContain('inset');
  expect(rowLook.line).toContain('line-through');

  // A confirmed event says nothing extra — the state word is for the exceptions.
  const weekly = page.getByTestId('calendar-agenda').getByTestId('calendar-event').filter({ hasText: 'Wochenmeeting' });
  await expect(weekly).toHaveAttribute('data-state', 'confirmed');
  await expect(weekly.getByTestId('calendar-event-state')).toHaveCount(0);
});


test('a multi-day event is one bar with one label, cut at the week boundary', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-month').click();
  // The trip lives in the following month, clear of everything that is on today.
  await page.getByTestId('calendar-next').click();

  const bars = page.getByTestId('calendar-month-span');
  // Nine days always cross at least one week boundary, so there is more than
  // one bar — but only the first carries the title. Repeating it in every week
  // is the "chain" this replaces.
  await expect(bars).not.toHaveCount(0);
  const labelled = bars.filter({ hasText: 'Konferenz Hamburg' });
  await expect(labelled).toHaveCount(1);
  await expect(await bars.count()).toBeGreaterThan(1);

  // The continuation is cut straight and says nothing.
  const continued = bars.filter({ has: page.locator('[data-clipped-start="1"]') }).or(page.locator('[data-testid="calendar-month-span"][data-clipped-start="1"]'));
  await expect(continued.first()).toBeVisible();
  await expect(continued.first()).toHaveText('');

  // And it is NOT also drawn as a chip in each cell it passes through.
  await expect(page.getByTestId('calendar-month-event').filter({ hasText: 'Konferenz Hamburg' })).toHaveCount(0);

  // One bar is one click target: it opens the preview, not nine separate ones.
  await labelled.click();
  await expect(page.getByTestId('event-peek')).toBeVisible();
  await expect(page.getByTestId('event-peek-title')).toHaveText('Konferenz Hamburg');
  await page.keyboard.press('Escape');

  // The same helper drives the all-day strip of the week view, where the bar
  // spans the columns of the days it covers instead of appearing once per day.
  await page.getByTestId('calendar-mode-week').click();
  const strip = page.getByTestId('calendar-allday-span');
  // Switching the view snaps back to the current week, so walk forward to the
  // trip. Bounded, because a loop that never ends is not a test.
  for (let i = 0; i < 8 && (await strip.count()) === 0; i++) await page.getByTestId('calendar-next').click();
  await expect(strip.first()).toBeVisible();
  // Same contract as the month row: one label, cut edges say "continues".
  await expect(strip.filter({ hasText: 'Konferenz Hamburg' })).toHaveCount(1);
});

test('a task with a time stands in the day grid; one without stays in the all-day strip', async ({ page }) => {
  // The due column is a `datetime`, so the note may carry a clock. It always
  // did — the loader cut it off after ten characters, and a task due at 12:00
  // sat in the all-day strip claiming to last all day.
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Aufgaben'] = { isDir: true };
    fs['/test-vault/Aufgaben.base'] = yaml.replace('input: date', 'input: datetime');
    fs.__taskDb = 'Aufgaben.base';
    fs['/test-vault/Aufgaben/Entwurf.md'] = `---\nstatus: Offen\nfrist: ${today}T12:00\n---\n# Entwurf an Anke schicken\n`;
    fs['/test-vault/Aufgaben/Belege.md'] = `---\nstatus: Offen\nfrist: ${today}\n---\n# Reisekosten einreichen\n`;
  }, CAL_TASK_DB_YAML);
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-day').click();
  await page.getByTestId('calendar-toggle-tasks').click();

  // The timed one is IN the day, at its hour.
  const timed = page.getByTestId('calendar-timed-task').filter({ hasText: 'Entwurf' });
  await expect(timed).toHaveCount(1);
  await expect(timed).toContainText('12:00');
  // The day-granular one is where a day-granular due date belongs.
  await expect(page.getByTestId('calendar-task').filter({ hasText: 'Belege' })).toBeVisible();
  await expect(page.getByTestId('calendar-timed-task').filter({ hasText: 'Belege' })).toHaveCount(0);

  // Ticking it off from the grid takes the shared path: the note is written,
  // and the click does NOT open it.
  await timed.getByTestId('calendar-task-checkbox').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Aufgaben/Entwurf.md'] as string), { timeout: 10000 })
    .toContain('status: Erledigt');
  // The click stayed on the checkbox — no note opened alongside it.
  await expect(page.locator('.cm-content')).toHaveCount(0);
});

test('reminder settings: rows appear, the condition is stated, the calendar filter is offered', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__twoCalendars = true;
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: /^(Kalender|Calendar)$/ }).click();

  const card = dlg.getByRole('group', { name: /Erinnerungen|Reminders/ });
  await expect(card).toBeVisible();
  // Off by default: one row, nothing else — the settings do not describe a
  // machinery that is not running.
  // Three switches from the start (P3/E3, and E3 of 30.10. for checkboxes):
  // appointments, due tasks and checkboxes with a time stand side by side.
  await expect(card.getByRole('switch')).toHaveCount(3);

  await card.getByRole('switch').first().click();
  // Mockup order: lead time, all-day, due tasks, calendar filter.
  await expect(card.getByTestId('reminder-lead')).toBeVisible();
  await expect(card.getByTestId('reminder-allday')).toBeVisible();
  await expect(card.getByRole('switch')).toHaveCount(3);
  await expect(card.getByTestId('reminder-calendars').getByRole('checkbox')).toHaveCount(2);
  // The all-day label names a time of day, so its placeholder must be filled.
  await expect(card.getByTestId('reminder-allday')).not.toContainText('{{');
  // The condition, in the settings rather than in fine print.
  await expect(card).toContainText(/solange Plainva läuft|while Plainva is running/);
});

test('checkboxes with a time: their own switch per vault, off by default, with the way to write the time behind the info (E3)', async ({ page }, testInfo) => {
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(Kalender|Calendar)$/ }).click();
  const card = dlg.getByRole('group', { name: /Erinnerungen|Reminders/ });
  const toggle = card.getByTestId('reminder-checkboxes');
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  // Off: the task lead belongs to no switch that is on, so it is not offered.
  await expect(card.getByTestId('reminder-task-timed-lead')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  // Stored per vault (the key carries the vault), and the lead of a task with a
  // time now applies — to a checkbox with one as well.
  await expect.poll(() => page.evaluate(() => ((window as any).__storeSets ?? []).filter(([k]: [string]) => String(k).startsWith('remindCheckboxes_')).map(([, v]: [string, unknown]) => v))).toEqual([true]);
  await expect(card.getByTestId('reminder-task-timed-lead')).toBeVisible();
  // The info names the spelling the reminder reads.
  await card.getByRole('button', { name: /^(Mehr zu Checkboxen mit Uhrzeit|More about Checkboxes with a time)$/ }).click();
  await expect(page.locator('.pv-infotip-panel')).toContainText('📅 2026-11-02 14:30');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('checkbox-reminders-switch.png') });
});

test('a checkbox with a due time is announced at its time, and the notice opens the note at its line (E3)', async ({ page }) => {
  // The clock is the page's own: the scheduler waits 20 s after the vault opens
  // and arms a reminder up to six minutes ahead — both are jumped over.
  await page.clock.install({ time: new Date(2026, 10, 2, 9, 0, 0) });
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs.__reminders = { remindCheckboxes: true };
    fs['/test-vault/Haushalt.md'] = '# Haushalt\n\n- [ ] Müll rausbringen\n- [ ] Bob anrufen 📅 2026-11-02 09:03\n- [ ] Steuer 📅 2026-11-02\n';
    // The system's notifications: granted, and recorded instead of shown.
    const shown: Array<{ title: string; body?: string }> = ((window as any).__notified = []);
    class FakeNotification {
      static permission = 'granted';
      static requestPermission = async () => 'granted';
      constructor(title: string, options?: { body?: string }) { shown.push({ title, body: options?.body }); }
      addEventListener() {}
      close() {}
    }
    Object.defineProperty(window, 'Notification', { configurable: true, writable: true, value: FakeNotification });
  });
  await openVault(page);
  await page.clock.fastForward('00:30');
  // The plan runs and arms the box due at 09:03; nothing is announced yet.
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => (window as any).__notified.length)).toBe(0);
  await page.clock.fastForward('03:00');
  await expect.poll(() => page.evaluate(() => (window as any).__notified.map((n: { title: string }) => n.title)), { timeout: 10_000 }).toEqual(['Bob anrufen']);
  // Nothing was written into the note for it.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Haushalt.md'])).not.toContain('⏰');
  // The notice beside it opens the note, at the line.
  await page.locator('.pv-toast-action', { hasText: /Aufgabe öffnen|Open task/ }).click();
  await expect(page.locator('.cm-content')).toContainText('Bob anrufen', { timeout: 10_000 });
});

// --- S18: database views shown in the calendar (plan P9a) ----------------

const PROJECT_BASE_YAML = `properties:
  note.meilenstein:
    displayName: Meilenstein
views:
  - type: table
    name: Tabelle
    order:
      - file.name
  - type: calendar
    name: Meilensteine
    dateField: meilenstein
    order:
      - file.name
filters:
  and:
    - file.folder == "Projekte"
`;

test('a database view can be shown in the calendar, stays recognisable as a note, and drags to another day', async ({ page }) => {
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Projekte'] = { isDir: true };
    fs['/test-vault/Projekte.base'] = yaml;
    fs['/test-vault/Projekte/Release.md'] = `---\nmeilenstein: ${today}\n---\n# Release\n`;
    // An entry WITH a time must sit in the day, not in the all-day strip (S6's
    // lesson, applied to database entries).
    fs['/test-vault/Projekte/Abnahme.md'] = `---\nmeilenstein: ${today}T14:30\n---\n# Abnahme\n`;
  }, PROJECT_BASE_YAML);
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();

  // The bar offers the calendar view — and only that one: the table view of the
  // same database has nothing to place.
  const bar = page.getByTestId('calendar-overlay-bar');
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button')).toHaveCount(1);
  const chip = page.getByTestId('calendar-overlay-Projekte.base#Meilensteine');
  await expect(chip).toContainText('Meilensteine');

  // Off by default; switching it on puts the entry in the picture.
  await expect(page.getByTestId('calendar-overlay-entry')).toHaveCount(0);
  await chip.click();
  const entry = page.getByTestId('calendar-overlay-entry').filter({ hasText: 'Release' }).first();
  await expect(entry).toBeVisible();

  // Recognisable as a note, not disguised as an appointment: the dashed edge is
  // the whole point of the target image, so it is pinned rather than described.
  await expect(entry).toHaveClass(/pv-overlay-entry/);
  const style = await entry.evaluate((el) => getComputedStyle(el).borderLeftStyle);
  expect(style).toBe('dashed');
  // An entry with a time is placed IN the day, not claimed to last all day.
  const timed = page.getByTestId('calendar-overlay-entry').filter({ hasText: 'Abnahme' }).first();
  await expect(timed).toBeVisible();
  expect(await timed.evaluate((el) => getComputedStyle(el).position)).toBe('absolute');
  if (process.env.PLAINVA_SHOT) await page.screenshot({ path: process.env.PLAINVA_SHOT, fullPage: false });

  // Dragging it onto another day writes the date column of ITS database — the
  // same write the table's cell editor performs.
  const now = testNow();
  const other = new Date(now.getFullYear(), now.getMonth(), now.getDate() === 20 ? 21 : 20);
  const pad = (n: number) => String(n).padStart(2, '0');
  const otherKey = `${other.getFullYear()}-${pad(other.getMonth() + 1)}-${pad(other.getDate())}`;
  await entry.dragTo(page.getByTestId(`calendar-day-${otherKey}`).first());
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Release.md'] as string), { timeout: 10000 })
    .toContain(`meilenstein: ${otherKey}`);
});

// --- S18: real appointments as a backdrop in a database's calendar view -----

test('a database calendar view can show real appointments in the background (plan P9a)', async ({ page }) => {
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    fs['/test-vault/Planungsordner'] = { isDir: true };
    fs['/test-vault/Planung.base'] = [
      'filters:',
      '  and:',
      '    - file.folder == "Planungsordner"',
      'views:',
      '  - type: calendar',
      '    name: Plan',
      '    dateField: wann',
      '    order:',
      '      - file.name',
      '',
    ].join('\n');
    fs['/test-vault/Planungsordner/Kickoff.md'] = `---\nwann: ${today}\n---\n# Kickoff\n`;
  });
  await openVault(page);
  await page.getByText('Planung', { exact: true }).click();

  // Off by default — planning surfaces stay about their own rows until asked.
  await expect(page.getByTestId('base-event-backdrop')).toHaveCount(0);
  await page.getByTestId('base-toggle-events').click();

  // The day now says what it already holds — as a quiet line, never as a row of
  // this database.
  const backdrop = page.getByTestId('base-event-backdrop').first();
  await expect(backdrop).toBeVisible();
  await expect(backdrop).not.toHaveAttribute('data-testid', 'base-row');
});

/* ---------------------------------------------------------------- plan Kalender, Anker-Links, Dependabot 2026-09-10 (P2): the title is the date jump */

test('the title opens the date jump picker: a picked day lands, the keyboard reaches it, the week is a band', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  const title = page.getByTestId('calendar-month-title');
  const before = (await title.textContent())!.trim();

  // Click: the picker opens under the title with the selected day focused —
  // the ONE Tab stop of the grid.
  await title.click();
  const picker = page.getByTestId('calendar-jump-picker');
  await expect(picker).toBeVisible();
  await expect(page.locator('.pv-datejump-day[tabindex="0"]')).toBeFocused();

  // Next year, March, the 3rd: the month grid follows and the day is selected.
  const year = testNow().getFullYear() + 1;
  await page.getByTestId('calendar-jump-next-year').click();
  await page.getByTestId('calendar-jump-month-2').click();
  await page.getByTestId(`calendar-jump-day-${year}-03-03`).click();
  await page.getByTestId('calendar-jump-go').click();
  await expect(picker).toHaveCount(0);
  await expect(title).not.toHaveText(before);
  await expect(title).toContainText(String(year));
  await expect(page.getByTestId(`calendar-day-${year}-03-03`)).toBeVisible();

  // Keyboard: Tab from the previous-period arrow lands on the title, Enter
  // opens, Escape closes and hands the focus back.
  await page.getByTestId('calendar-prev').focus();
  await page.keyboard.press('Tab');
  await expect(title).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('calendar-jump-picker')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('calendar-jump-picker')).toHaveCount(0);
  await expect(title).toBeFocused();

  // Week view: the shown week is a band of seven; "Today" brings today's week back.
  await page.getByTestId('calendar-mode-week').click();
  await title.click();
  await expect(page.locator('.pv-datejump-day.in-band')).toHaveCount(7);
  await page.getByTestId('calendar-jump-today').click();
  await expect(page.getByTestId('calendar-jump-picker')).toHaveCount(0);
  await expect(page.getByTestId(`calendar-timecol-${todayKey}`)).toBeVisible();
});

test('a horizontal wheel over the calendar pages once per gesture (plan Kalender 2026-09-10, P4)', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  const title = page.getByTestId('calendar-month-title');
  const before = (await title.textContent())!.trim();

  const grid = page.getByTestId('calendar-grid');
  const box = (await grid.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

  // A trackpad swipe arrives as a burst: the first event pages, the rest of
  // the same swipe is quiet.
  await page.mouse.wheel(120, 0);
  await page.mouse.wheel(120, 0);
  await expect(title).not.toHaveText(before);
  const after = (await title.textContent())!.trim();
  await page.waitForTimeout(450);
  await page.mouse.wheel(-120, 0);
  await expect(title).toHaveText(before);
  expect(after).not.toBe(before);

  // A mostly vertical wheel is scrolling, never paging.
  await page.mouse.wheel(10, 200);
  await expect(title).toHaveText(before);
});


test('daily-note marks follow the configured path and open or create the selected note', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-09-14T12:00:00'));
  await openVault(page);
  await page.evaluate(() => {
    (window as any).__dailySettings = { folder: 'Journal', format: 'YY.MM.DD' };
    (window as any).mockFs['/test-vault/Journal'] = { isDir: true };
    (window as any).mockFs['/test-vault/Journal/26.10.20.md'] = '# Daily note preserved\nExisting content';
  });
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-month-title').click();
  await page.getByTestId('calendar-jump-month-9').click();
  const day = page.getByTestId('calendar-jump-day-2026-10-20');
  await expect(day).toHaveClass(/has-mark/);
  await day.click();
  await expect(page.getByTestId('calendar-jump-daily-note')).toHaveText(/Tagesnotiz öffnen|Open daily note/);
  expect(await page.getByTestId('calendar-jump').evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('daily-note-picker-300.png') });
  await page.getByTestId('calendar-jump-daily-note').click();
  await expect(page.getByRole('tab', { name: /26.10.20/ })).toHaveAttribute('aria-selected', 'true');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Journal/26.10.20.md'])).toContain('Existing content');
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-month-title').click();
  await page.getByTestId('calendar-jump-month-9').click();
  await page.getByTestId('calendar-jump-day-2026-10-21').click();
  await expect(page.getByTestId('calendar-jump-daily-note')).toHaveText(/Tagesnotiz anlegen|Create daily note/);
  await page.getByTestId('calendar-jump-daily-note').click();
  await expect(page.getByRole('tab', { name: /26.10.21/ })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Journal/26.10.21.md'])).toBeTruthy();
});

test('an account that is not being synced says so above the calendar, and the events stay', async ({ page }, testInfo) => {
  // Plan Befunde 2026-10-06, K1. The account's last attempt failed at 10:42
  // today; what the cache holds is still shown, and the line names the
  // account, the time and the reason.
  await page.addInitScript(() => {
    const now = new Date();
    (window as any).__pimProblems = [
      {
        account_id: 'acc1', scope: 'account',
        last_sync_ts: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 10, 42).getTime(),
        last_error: 'error sending request for url (https://dav.example.org/calendars/me/)',
        last_error_kind: 'transient', label: 'Testkonto', provider: 'caldav',
      },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();

  const notice = page.getByTestId('calendar-sync-notice');
  await expect(notice).toBeVisible();
  const line = notice.getByTestId('calendar-sync-line');
  await expect(line).toHaveCount(1);
  await expect(line).toContainText('Testkonto');
  await expect(line).toContainText('10:42');
  // The reason in words, never the address the request went to.
  await expect(line).not.toContainText('dav.example.org');
  await expect(line).not.toContainText('{{');
  // A failed cycle is said by this line alone (Sammelplan § 3.43): the bar
  // above it carried a chip "Sync error" beside it, which the phone never had.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-pim-status', { detail: { status: 'error', message: 'Testkonto: offline' } })));
  await expect(line).toContainText('Testkonto');
  await expect(page.getByTestId('calendar-view').getByText(/^(Sync-Fehler|Sync error)$/)).toHaveCount(0);

  // The events are still there: the month cell, and the grid of today.
  const todayKey = await page.evaluate(() => (window as any).__todayKey);
  await expect(page.getByTestId(`calendar-day-${todayKey}`)).toContainText('Standup');
  await page.getByTestId('calendar-mode-day').click();
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' })).toBeVisible();
  await expect(notice).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('calendar-sync-notice.png') });

  // "Try again" asks for a cycle. This one writes nothing (the mock has no
  // sign-in to pull with) — and the view reads the cache again all the same,
  // which is how it learns that the account is fine now. Before K1 only a
  // cycle that WROTE made the calendar look again.
  await page.evaluate(() => { (window as any).__pimProblems = []; });
  await notice.getByTestId('calendar-sync-retry').click();
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' })).toBeVisible();
});

test('a calendar account that fails says who failed in the settings, as on the phone', async ({ page }, testInfo) => {
  // Finding 2026-10-30: the phone showed the sentence and the raw code as two
  // loose lines; both shells now draw one note — the sender in bold, the
  // sentence, the failure's own words small — with the actions that help.
  await page.addInitScript(() => {
    (window as any).__pimScopeError = 'error sending request for url (https://dav.example.org/calendars/me/)';
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('button', { name: /^(Kalender|Calendar)$/ }).click();

  const note = dlg.getByTestId('pim-account-error-acc1');
  await expect(note).toBeVisible();
  await expect(note.locator('strong')).toHaveText(/^(Keine Verbindung|No connection)$/);
  await expect(note).toContainText(/Das Konto war nicht erreichbar|could not be reached/);
  await expect(note.locator('code')).toHaveText('error sending request for url (https://dav.example.org/calendars/me/)');
  await expect(dlg.getByTestId('pim-retry-acc1')).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) {
    await note.scrollIntoViewIfNeeded();
    for (const mode of ['light', 'dark']) {
      await page.evaluate((m) => document.documentElement.setAttribute('data-theme', m), mode);
      await page.screenshot({ path: testInfo.outputPath(`calendar-account-error-${mode}.png`) });
    }
  }
});

test('the calendar reads again when its window comes back, without a cycle', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await expect(page.getByTestId('calendar-view')).toBeVisible();
  await expect(page.getByTestId('calendar-sync-notice')).toHaveCount(0);

  // Something changed in the cache while the window was away…
  await page.evaluate(() => {
    (window as any).__pimProblems = [
      { account_id: 'acc1', scope: 'account', last_sync_ts: null, last_error: 'invalid_grant', last_error_kind: 'fatal', label: 'Testkonto', provider: 'caldav' },
    ];
    window.dispatchEvent(new Event('focus'));
  });
  // …and coming back is enough to see it. Never synced: no time is invented.
  const line = page.getByTestId('calendar-sync-line');
  await expect(line).toContainText('Testkonto');
  await expect(line).not.toContainText('{{');
});

test('the all-day row shows five rows, counts the rest and opens for all days', async ({ page }, testInfo) => {
  // Plan Befunde 2026-10-06, K2 (E8). Six all-day entries today: four and a
  // count where a fixed 84 px used to cut the fourth in half behind a
  // scrollbar nobody saw.
  await page.addInitScript(() => {
    (window as any).__pimAllDay = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-calendar').click();
  await page.getByTestId('calendar-mode-week').click();

  const strip = page.getByTestId('calendar-allday-strip');
  await expect(strip).toBeVisible();
  const entries = strip.getByTestId('calendar-allday-event');
  await expect(entries).toHaveCount(4);
  const more = strip.getByTestId('calendar-allday-more');
  await expect(more).toHaveCount(1);
  await expect(more).toContainText('2');
  await expect(more).not.toContainText('{{');
  // Nothing is hidden behind a scrollbar: the row is as tall as its content.
  expect(await strip.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  const closedHeight = (await strip.boundingBox())!.height;
  await page.screenshot({ path: testInfo.outputPath('allday-row-closed.png') });

  // One click opens the row — every entry, and the way back in the same place.
  await more.click();
  await expect(entries).toHaveCount(6);
  await expect(strip.getByTestId('calendar-allday-more')).toHaveCount(0);
  const less = strip.getByTestId('calendar-allday-less');
  await expect(less).toHaveCount(1);
  expect((await strip.boundingBox())!.height).toBeGreaterThan(closedHeight);
  await page.screenshot({ path: testInfo.outputPath('allday-row-open.png') });
  expect(await strip.evaluate((el) => el.scrollHeight <= el.clientHeight + 1)).toBe(true);
  // The grid under it is still there to scroll and click.
  await expect(page.getByTestId('calendar-timed-event').filter({ hasText: 'Standup' })).toBeVisible();

  await less.click();
  await expect(entries).toHaveCount(4);
  await expect(strip.getByTestId('calendar-allday-more')).toContainText('2');

  // A day with five entries or fewer has no count at all.
  await page.getByTestId('calendar-next').click();
  await expect(page.getByTestId('calendar-allday-more')).toHaveCount(0);
});

// An e-mail and an appointment the assistant drafted (AI harness P5-6). Both
// are things that would leave the vault, so the assistant makes neither: each
// waits as a draft on this device, names every address it would go to, and
// opens in the app's own composer and event editor. The draft stays in the
// list until the mail is really out or the calendar took the appointment — a
// composer that is closed, a send that is taken back and a calendar that
// refuses all leave it where it was. (This suite's fixture has a mailbox and a
// calendar that takes appointments; its provider layer has no credentials, so
// a save is refused — which is the branch shown here.)
test('AI drafts an e-mail and an appointment: both wait as drafts, open in the composer and the event editor, and stay until the mail is out', async ({ page }) => {
  test.setTimeout(90_000);
  const sse = (events: Array<[string, unknown]>) => events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('');
  const says = (text: string) => sse([
    ['message_start', { type: 'message_start', message: { usage: { input_tokens: 40 } } }],
    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }],
    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 5 } }],
    ['message_stop', { type: 'message_stop' }],
  ]);
  // A found tool is called through the conversation's dispatcher.
  const calls = (...list: Array<[id: string, name: string, args: unknown]>) => sse([
    ['message_start', { type: 'message_start', message: { usage: { input_tokens: 40 } } }],
    ...list.flatMap(([id, name, args], index): Array<[string, unknown]> => [
      ['content_block_start', { type: 'content_block_start', index, content_block: { type: 'tool_use', id, name: 'call_tool', input: {} } }],
      ['content_block_delta', { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ name, args }) } }],
      ['content_block_stop', { type: 'content_block_stop', index }],
    ]),
    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } }],
    ['message_stop', { type: 'message_stop' }],
  ]);
  const BODY = 'Hello Ms Okafor,\n\nthe 14th is fixed. We start at nine in Studio 2.\n\nBest regards';
  const script = [
    calls(
      ['c1', 'draft_mail', { to: ['a.okafor@example.org'], cc: ['tom@example.org'], subject: 'Re: Shooting day', body: BODY }],
      ['c2', 'draft_event', { title: 'Shooting day', day: '2026-11-14', start: '09:00', end: '17:00', location: 'Studio 2', attendees: ['tom@example.org'] }],
    ),
    says('I drafted the reply and the appointment. Both wait for you.'),
  ];
  await page.addInitScript(({ script }) => {
    (window as any).__aiRequests = [];
    (window as any).__mailSends = [];
    const orig = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'plugin:store|get' && args?.key === 'ai') return [{ enabled: true, providers: ['anthropic'], profiles: { balanced: { providerId: 'anthropic', model: 'm-1' } } }, true];
      if (cmd === 'plugin:path|resolve_directory') return '/appdata';
      if (cmd === 'ai_key_present') return true;
      if (cmd === 'ai_http') {
        (window as any).__aiRequests.push(JSON.stringify(args.request.body));
        const text = script.shift();
        const send = (chunk: unknown) => args.onEvent.onmessage(chunk);
        if (text === undefined) send({ type: 'failed', code: 'network', message: 'offline' });
        else { send({ type: 'open', status: 200 }); send({ type: 'data', text }); send({ type: 'done' }); }
        return null;
      }
      // The mailbox of this suite's fixture, signed in on this device, with the folders a composer asks for.
      if (cmd === 'keychain_get' && String(args?.key || '').startsWith('mail_m1_')) return JSON.stringify({ pass: 'app-pw' });
      if (cmd === 'mail_check_login') return [{ name: 'INBOX' }, { name: 'Drafts' }, { name: 'Sent' }, { name: 'Trash' }];
      if (cmd === 'mail_send') {
        (window as any).__mailSends.push({ to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, text: args.text });
        return null;
      }
      return orig(cmd, args, options);
    };
  }, { script });

  await openVault(page);
  const requests = () => page.evaluate(() => (window as any).__aiRequests as string[]);
  const sends = () => page.evaluate(() => (window as any).__mailSends as Array<{ to: string; cc: string; bcc: string; subject: string; text: string }>);
  const draftsFile = async () => {
    const stored = await page.evaluate(() => Object.entries((window as any).mockFs as Record<string, unknown>).filter(([path, value]) => typeof value === 'string' && path.endsWith('/drafts.json')).map(([path, value]) => ({ path, text: String(value) })));
    return stored.length === 1 ? { path: stored[0].path, ...JSON.parse(stored[0].text) } : null;
  };

  await page.keyboard.press('Control+j');
  const companion = page.getByTestId('ai-dock');
  await companion.getByTestId('ai-input').fill('Tell Ms Okafor and tom@example.org that the 14th is fixed, and put the shooting day into my calendar.');
  await companion.getByTestId('ai-send').click();
  await companion.getByTestId('ai-consent-send').click();
  await expect(companion.getByText('I drafted the reply and the appointment.')).toBeVisible();

  // 1. The conversation was told what such a draft is, and read back that nothing was sent or saved — and that one
  //    address is not from the reader's own words.
  const sent = await requests();
  expect(sent[0]).toContain("a draft for the user's mail or calendar, where one is connected (an e-mail or an appointment)");
  expect(sent[0]).not.toContain('"name":"draft_mail"');
  expect(sent[1]).toContain('Nothing was sent or saved.');
  expect(sent[1]).toContain("One address is not from the user's own words");

  // 2. Nothing left the device, and nothing opened by itself.
  expect(await sends()).toEqual([]);
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  const waiting = (await draftsFile())!;
  expect(waiting.path.startsWith('/test-vault/')).toBe(false);
  expect(waiting.drafts).toMatchObject([
    { title: 'Re: Shooting day', author: { id: 'plainva-ai/m-1' }, body: { kind: 'mail', to: ['a.okafor@example.org'], cc: ['tom@example.org'], bcc: [], unnamed: ['a.okafor@example.org'] } },
    { title: 'Shooting day', body: { kind: 'event', allDay: false, day: '2026-11-14', start: '09:00', end: '17:00', location: 'Studio 2', attendees: ['tom@example.org'], unnamed: [] } },
  ]);

  // 3. A card per draft: every address it would go to, and a word about the one the reader did not write.
  const mailCard = companion.locator('[data-testid="ai-draft"][data-kind="mail"]');
  const eventCard = companion.locator('[data-testid="ai-draft"][data-kind="event"]');
  await expect(mailCard.getByTestId('ai-draft-title')).toHaveText('Re: Shooting day');
  await expect(mailCard.getByTestId('ai-draft-to')).toHaveText('a.okafor@example.org');
  await expect(mailCard.getByTestId('ai-draft-cc')).toHaveText('tom@example.org');
  await expect(mailCard.getByTestId('ai-draft-bcc')).toHaveCount(0);
  await expect(mailCard.getByTestId('ai-draft-unnamed')).toContainText('a.okafor@example.org');
  await expect(mailCard.getByTestId('ai-draft-create')).toHaveText(/Open in Mail/);
  await expect(eventCard.getByTestId('ai-draft-title')).toHaveText('Shooting day');
  await expect(eventCard.getByTestId('ai-draft-when')).toContainText('09:00');
  await expect(eventCard.getByTestId('ai-draft-where')).toHaveText('Studio 2');
  await expect(eventCard.getByTestId('ai-draft-attendees')).toHaveText('tom@example.org');
  // Tom's address the reader wrote: no warning on the appointment.
  await expect(eventCard.getByTestId('ai-draft-unnamed')).toHaveCount(0);
  await expect(eventCard.getByTestId('ai-draft-create')).toHaveText(/Open in Calendar/);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('ai-pim-drafts-desktop.png') });

  // 4. "Open in Mail" opens the app's own composer with every recipient in sight. Nothing was sent by that, and the
  //    draft still waits: a composer that is closed loses nothing.
  await mailCard.getByTestId('ai-draft-create').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-to-chip')).toHaveText(/a\.okafor@example\.org/);
  await expect(page.getByTestId('draft-cc-chip')).toHaveText(/tom@example\.org/);
  await expect(page.getByTestId('draft-subject')).toHaveValue('Re: Shooting day');
  await expect(page.getByTestId('draft-body')).toContainText('the 14th is fixed');
  await expect(page.getByTestId('draft-error')).toHaveCount(0);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('ai-pim-composer-desktop.png') });
  await expect(mailCard).toHaveCount(1);
  // Asked for again while it is open with this mail, it opens again in its place: a composer nobody wrote in gives
  // way, as it does for every request to write a mail, and a changed one would be asked about first
  // (services/mail/composeHost.ts). (The floating composer lies over the card here; a reader would have moved it
  // aside — the button is pressed where it is.)
  await mailCard.getByTestId('ai-draft-create').evaluate((button) => (button as HTMLElement).click());
  await expect(page.getByTestId('draft-form')).toHaveCount(1);
  await expect(page.getByTestId('draft-subject')).toHaveValue('Re: Shooting day');
  await expect(page.locator('.pv-overlay--dialog')).toHaveCount(0);
  await page.locator('.pv-mail-winfoot').getByRole('button', { name: /Cancel|Abbrechen/ }).click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
  await expect(mailCard).toHaveCount(1);
  expect(await sends()).toEqual([]);

  // 5. Sent from the composer, the mail goes after its undo window — and only then does the draft leave the list.
  await mailCard.getByTestId('ai-draft-create').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await page.getByTestId('draft-send').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
  // Queued, and it could still be taken back: the draft is still the reader's.
  expect(await sends()).toEqual([]);
  await expect(mailCard).toHaveCount(1);
  await expect.poll(async () => (await sends()).length, { timeout: 20_000 }).toBe(1);
  expect((await sends())[0]).toMatchObject({ to: 'a.okafor@example.org', cc: 'tom@example.org', subject: 'Re: Shooting day' });
  expect((await sends())[0].text).toContain('the 14th is fixed');
  await expect(mailCard).toHaveCount(0);
  await expect(companion.locator('[data-testid="ai-draft-done"][data-outcome="sent"]')).toContainText('Re: Shooting day');
  expect(((await draftsFile())!.done as Array<{ title: string; outcome: string }>).map((entry) => [entry.title, entry.outcome])).toEqual([['Re: Shooting day', 'sent']]);

  // 6. "Open in Calendar" leads to the calendar, where the event editor opens with what was drafted. Nothing is saved
  //    by that; saved from there, this fixture's provider refuses — and the draft is still in the list.
  await eventCard.getByTestId('ai-draft-create').click();
  await expect(page.getByTestId('event-edit-form')).toBeVisible();
  // The editor is a dialog of the calendar; the docked conversation lies under it in the column and stays (plan
  // Oberfläche O7) — only the floating window, which is drawn above dialogs, makes room.
  await expect(companion).toBeVisible();
  await expect(page.getByTestId('event-title')).toHaveValue('Shooting day');
  await expect(page.getByTestId('event-start-time')).toHaveValue('09:00');
  await expect(page.getByTestId('event-end-time')).toHaveValue('17:00');
  await expect(page.getByTestId('event-location')).toHaveValue('Studio 2');
  await expect(page.getByTestId('event-attendee-chip')).toHaveText(/tom@example\.org/);
  await expect(page.getByTestId('event-notify-attendees')).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('ai-pim-event-desktop.png') });
  const waitingTitles = async () => ((await draftsFile())!.drafts as Array<{ title: string }>).map((draft) => draft.title);
  expect(await waitingTitles()).toEqual(['Shooting day']);
  await page.getByTestId('event-save').click();
  await expect(page.getByTestId('event-edit-form')).toHaveCount(0);
  await expect(page.locator('.pv-toast--error').filter({ hasText: /nicht gespeichert|was not saved/ })).toBeVisible();
  expect(await waitingTitles()).toEqual(['Shooting day']);
  // Still in the column, the same conversation — and the card where it was.
  await expect(companion.getByText('I drafted the reply and the appointment.')).toBeVisible();
  await expect(eventCard).toHaveCount(1);
  // No model was asked for any of it.
  expect(await requests()).toHaveLength(2);
});

// Finding X4 (review 2026-11-10): the axis said "14:00" while the events said
// "02:00 PM" — the axis was written by hand in 24 hours, the events in the app
// language's default. Both now follow the device's hour cycle.
for (const [locale, twelve] of [['en-US', true], ['de-DE', false]] as const) {
  test.describe(`a ${twelve ? '12' : '24'}-hour device (${locale})`, () => {
    test.use({ locale, deviceHourCycle: twelve ? 'h12' : 'h23' });
    // The interface stays English on both devices: the hour cycle is the
    // device's (here the browser's, pinned by the fixture), never the language's. An English
    // interface on a 24-hour device is where "02:00 PM" stood beside "14:00".
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'language', { get: () => 'en-US' }));
    });
    test('the calendar writes its axis and its events in one clock', async ({ page }, testInfo) => {
      await openVault(page);
      await page.getByTestId('ribbon-calendar').click();
      await page.getByTestId('calendar-mode-day').click();
      // The hour labels of the axis, by what they say: an hour of 24 or of 12.
      await expect(page.getByTestId('calendar-timegrid').first()).toBeVisible();
      const labels = await page.evaluate(() => [...document.querySelectorAll('[data-testid="calendar-timegrid"] div')]
        .filter((el) => el.children.length === 0)
        .map((el) => (el.textContent ?? '').trim())
        .filter((text) => /^(\d{1,2}:00|\d{1,2}\s?(AM|PM))$/.test(text)));
      expect(labels.length).toBeGreaterThan(20);
      expect(labels.every((l) => /AM|PM/.test(l) === twelve), labels.slice(0, 4).join(', ')).toBe(true);
      if (!twelve) expect(labels).toContain('14:00');
      if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath(`calendar-day-${locale}.png`) });
      await page.getByTestId('calendar-mode-agenda').click();
      const standup = page.getByTestId('calendar-agenda').getByTestId('calendar-event').filter({ hasText: 'Standup' });
      await expect(standup).toBeVisible();
      const text = (await standup.textContent()) ?? '';
      expect(/AM|PM/.test(text), text).toBe(twelve);
      if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath(`calendar-agenda-${locale}.png`) });
    });
  });
}
