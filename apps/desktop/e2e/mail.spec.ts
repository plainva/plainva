/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import { test, expect } from './fixtures/clockedTest';

/**
 * Mail-capture tab E2E (PIM stage 5): envelope list from the mocked read-only
 * IMAP commands, the sandboxed viewer (remote content blocked, attachment
 * chip), and "Als Notiz ablegen" writing the anchored Email note to disk.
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

    const NOW = Date.now();
    const mailAccount = { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org', smtpHost: 'smtp.example.org', smtpPort: 587 };
    // Second account with DIFFERENT folder names (the account-switch race).
    const mailAccount2 = { id: 'm2', label: 'zweit@example.net', host: 'imap.example.net', port: 993, user: 'zweit@example.net', smtpHost: 'smtp.example.net', smtpPort: 587 };
    const envelopes = [
      { uidValidity: 5, hasAttachments: true, uid: 2, subject: 'Rechnung Q3', from: 'Anna Beispiel <anna@example.org>', dateTs: NOW, seen: false, messageId: 'a@x' },
      { uidValidity: 5, hasAttachments: false, uid: 1, subject: 'Newsletter Juli', from: 'News <news@example.org>', dateTs: NOW - 86400000, seen: true, messageId: 'n@news' },
    ];
    /**
     * Conversation fixture (P9.3), only served when a test asks for it: the
     * shared list above carries the assertions of half this file, so the
     * grouping test brings its own chain rather than changing everyone's counts.
     * The reply in the middle lives in SENT — that is what makes the thread
     * cross a folder boundary.
     */
    const threadReply = { uidValidity: 5, hasAttachments: false, uid: 3, subject: 'Re: Rechnung Q3', from: 'Anna Beispiel <anna@example.org>', dateTs: NOW + 7200000, seen: false, messageId: 'c@x', inReplyTo: 'b@x', references: 'a@x b@x' };
    const sentEnvelopes = [
      { uidValidity: 5, hasAttachments: false, uid: 91, subject: 'Re: Rechnung Q3', from: 'Marco <marco@example.org>', dateTs: NOW + 3600000, seen: true, messageId: 'b@x', inReplyTo: 'a@x', references: 'a@x' },
      // Answers a mail older than the loaded page: it belongs to NO thread on
      // screen and must not become an inbox row (report 2026-07-30).
      { uidValidity: 5, hasAttachments: false, uid: 92, subject: 'Re: Rechnung 2019', from: 'Marco <marco@example.org>', dateTs: NOW - 99999999, seen: true, messageId: 'z@x', inReplyTo: 'ancient@x', references: 'ancient@x' },
    ];
    const fullMessage = {
      uid: 2,
      subject: 'Rechnung Q3',
      from: 'Anna Beispiel <anna@example.org>',
      to: 'marco@example.org',
      dateTs: NOW,
      text: 'Hallo,\n\nanbei die Rechnung.\n',
      html: '<p>Hallo,</p><p>anbei die <b>Rechnung</b>.</p><img src="https://tracker.example.org/pixel.gif" width="1" height="1">',
      attachments: [{ index: 0, name: 'rechnung.pdf', mime: 'application/pdf', size: 20480 }],
    };

    (window as any).__TAURI_INTERNALS__ = {
      plugins: { path: { sep: '/' } },
      transformCallback: (_cb: any) => 1,
      invoke: async (cmd: string, args: any, options: any) => {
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
          if (args.key === 'lastVaultPath') return ['/test-vault', true];
          // A test that switches vaults names a second one to switch to.
          if (args.key === 'recentVaults') return [(window as any).__recentVaults ?? ['/test-vault'], true];
          if (args.key === 'autoOpenLastVault') return [true, true];
          // Stage D remounts `App` when the shown vault arrives, which is when
          // the release dialog finally gets a vault to render over. A marker
          // equal to the running version means "already seen" - this suite
          // tests the app, not its first five seconds (onboarding.spec covers
          // those on purpose).
          if (args.key === 'whatsNewSeenVersion') return ['9.9.9', true];
          if (String(args.key || '').startsWith('okfPromptDismissed_')) return [true, true];
          if (String(args.key || '').startsWith('backupZipEnabled_')) return [false, true];
          // "Always load remote images" (plan Befunde 06.10., M2) — off unless a test turns it on.
          if (String(args.key || '').startsWith('mailRemoteImages_')) return [(window as any).__remoteAlways === true, (window as any).__remoteAlways === true];
          if (String(args.key || '').startsWith('mailRules_')) return [(window as any).__mailRules ?? null, !!(window as any).__mailRules];
          // The default mailbox (finding 2026-11-06, M1): what a test seeds, or what the page wrote.
          if (String(args.key || '').startsWith('defaultMailAccount_')) return [(window as any).__defaultMailAccount ?? null, !!(window as any).__defaultMailAccount];
          if (String(args.key || '').startsWith('mailAccounts_')) {
            if ((window as any).__noMailAccounts) return [null, false];
            // A test can supply its own mailboxes (e.g. with a signature/aliases).
            if ((window as any).__mailAccountsOverride) return [(window as any).__mailAccountsOverride, true];
            return [(window as any).__twoMailAccounts ? [mailAccount, mailAccount2] : [mailAccount], true];
          }
          return [null, false];
        }
        if (cmd === 'plugin:store|set' && String(args.key || '').startsWith('defaultMailAccount_')) {
          (window as any).__defaultMailAccount = args.value;
          return null;
        }
        if (cmd === 'plugin:store|set' || cmd === 'plugin:store|save') return null;
        if (cmd === 'keychain_get') {
          // A mailbox this device never signed in to: the slot is simply absent,
          // which is what the settings sync leaves behind (sign-ins never travel).
          if ((window as any).__noMailPassword && String(args.key || '').startsWith('mail_m1_')) return null;
          // A Microsoft mailbox carries a refresh token instead of a password.
          if (String(args.key || '').startsWith('mail_ms_')) return JSON.stringify({ refreshToken: 'rt' });
          if (String(args.key || '').startsWith('mail_m1_') || String(args.key || '').startsWith('mail_m2_')) return JSON.stringify({ pass: 'app-pw' });
          return null;
        }
        if (cmd === 'mail_check_login') {
          // Who was asked for their folders, and who has answered: a test can
          // tell an answer that came and was turned away from one that never came.
          const user = String(args.user || '');
          ((window as any).__loginAsked ||= []).push(user);
          const folders = await (async () => {
            // The second account localizes its folders (a Graph mailbox) and
            // answers slowly — a stale request would have time to land first.
            if (user.includes('zweit')) {
              // A test can make it slower still (`__secondFolderDelay`).
              await new Promise((r) => setTimeout(r, (window as any).__secondFolderDelay ?? 250));
              // Opt-in, like the junk folder below: a trash folder under the
              // name THIS mailbox gives it — not the first one's "Trash".
              return (window as any).__secondTrash
                ? [{ name: 'Archiv' }, { name: 'Posteingang', role: 'inbox' }, { name: 'Papierkorb', role: 'trash' }]
                : [{ name: 'Archiv' }, { name: 'Posteingang', role: 'inbox' }];
            }
            // The first mailbox answers at once, unless a test says otherwise
            // (`__firstFolderDelay`, read when the question comes).
            if ((window as any).__firstFolderDelay) await new Promise((r) => setTimeout(r, (window as any).__firstFolderDelay));
            // Opt-in so the folder-count assertions of the other tests stand:
            // most accounts here have NO junk folder, which is its own case.
            return (window as any).__withJunk
              ? [{ name: 'INBOX' }, { name: 'Entwürfe' }, { name: 'Sent' }, { name: 'Trash' }, { name: 'Junk' }]
              : [{ name: 'INBOX' }, { name: 'Entwürfe' }, { name: 'Sent' }, { name: 'Trash' }];
          })();
          ((window as any).__loginAnswered ||= []).push(user);
          return folders;
        }
        if (cmd === 'mail_sieve_get') {
          // The active script, plus what the server announces it can do. The
          // capability list decides which rules may go server-side at all.
          return [
            'plainva',
            (window as any).__sieveScript ?? '',
            (window as any).__sieveCaps ?? ['fileinto', 'imap4flags', 'vacation', 'body'],
          ];
        }
        if (cmd === 'mail_sieve_put') {
          (window as any).__sievePut = { name: args.name, body: args.body };
          return null;
        }
        if (cmd === 'mail_release_sessions') {
          // P7.2: the pooled IMAP session is handed back on account switch and
          // when mail is left — the mock only records WHO was released.
          ((window as any).__released ||= []).push(args.user ?? null);
          return null;
        }
        if (cmd === 'mail_bulk_action') {
          ((window as any).__bulkCalls ||= []).push({ user: args.user, mailbox: args.mailbox, uids: args.uids, action: args.action });
          return args.uids.map((uid: number) => {
            if ((window as any).__bulkFailUid === uid) return { uid, status: 'failed', reason: 'rejected' };
            if (args.action.kind === 'seen') {
              (window as any).__setSeen = { user: args.user, mailbox: args.mailbox, uid, seen: args.action.value };
              ((window as any).__seenBoxes ??= []).push(args.mailbox);
              ((window as any).__seenCalls ||= []).push({ user: args.user, mailbox: args.mailbox, uid });
            }
            if (args.action.kind === 'move') (window as any).__moved = { user: args.user, mailbox: args.mailbox, uid, target: args.action.target };
            return { uid, status: 'done' };
          });
        }
        if (cmd === 'mail_set_seen') {
          (window as any).__setSeen = { user: args.user, mailbox: args.mailbox, uid: args.uid, seen: args.seen };
          // Which folders were actually asked — a thread spans them.
          ((window as any).__seenBoxes ??= []).push(args.mailbox);
          ((window as any).__seenCalls ||= []).push({ user: args.user, mailbox: args.mailbox, uid: args.uid });
          return null;
        }
        if (cmd === 'mail_move_message') {
          // The uid must be a NUMBER here: the Rust command takes u32, and a
          // composite row id reached it as null (reported live 2026-07-30).
          if (typeof args.uid !== 'number') throw new Error("invalid args 'uid' for command 'mail_move_message'");
          (window as any).__moved = { user: args.user, mailbox: args.mailbox, uid: args.uid, target: args.target };
          return null;
        }
        if (cmd === 'mail_set_junk') {
          ((window as any).__junk ||= []).push({ mailbox: args.mailbox, uid: args.uid, junk: args.junk });
          // A server that refuses custom keywords — the ordinary case the
          // interface has to stay honest about.
          if ((window as any).__refuseJunkFlag) throw new Error('BAD Invalid system flag');
          return null;
        }
        if (cmd === 'mail_create_mailbox') {
          (window as any).__createdMailbox = args.name;
          return null;
        }
        if (cmd === 'mail_search') {
          const q = String(args.query || '').toLowerCase();
          return envelopes.filter((e) => e.subject.toLowerCase().includes(q)).map((e) => e.uid);
        }
        if (cmd === 'mail_search_envelopes') {
          // Server-side search returns the matching ENVELOPES (not just ids),
          // so hits outside the loaded page still show (P2).
          const q = String(args.query || '').toLowerCase();
          // A search can take its time (`__slowSearch`), and says when it has
          // been answered, so a test can act while one is on its way.
          if ((window as any).__slowSearch) await new Promise((r) => setTimeout(r, (window as any).__slowSearch));
          (window as any).__searchAnswered = ((window as any).__searchAnswered ?? 0) + 1;
          return envelopes.filter((e) => e.subject.toLowerCase().includes(q));
        }
        if (cmd === 'mail_list_flagged_envelopes') {
          // The flagged list of a folder: its first message, starred. Slow on
          // request (`__slowFlagged`), like the search.
          if ((window as any).__slowFlagged) await new Promise((r) => setTimeout(r, (window as any).__slowFlagged));
          (window as any).__flaggedAnswered = ((window as any).__flaggedAnswered ?? 0) + 1;
          return [{ ...envelopes[0], flagged: true }];
        }
        if (cmd === 'mail_append_draft') {
          (window as any).__appendedDraft = { mailbox: args.mailbox, to: args.to, subject: args.subject, text: args.text, html: args.html, attachments: args.attachments };
          return null;
        }
        // The files of a message: all of them in one call (a forward brings
        // them along), or the one the reader saves. The bytes are the test's
        // (`__attachmentFiles`, by index); a test can let the call take its
        // time (`__slowAttachments`) or fail a number of times first.
        if (cmd === 'mail_fetch_attachments' || cmd === 'mail_fetch_attachment') {
          const files: Record<number, string> = (window as any).__attachmentFiles ?? { 0: btoa('%PDF-1.7 Rechnung Q3') };
          const asked: number[] = cmd === 'mail_fetch_attachments' ? args.indexes : [args.index];
          ((window as any).__attachmentFetches ||= []).push({ cmd, mailbox: args.mailbox, uid: args.uid, indexes: asked });
          if ((window as any).__slowAttachments) await new Promise((r) => setTimeout(r, (window as any).__slowAttachments));
          if (((window as any).__attachmentFailures ?? 0) > 0) {
            (window as any).__attachmentFailures--;
            throw new Error('fetch failed: connection reset');
          }
          if (cmd === 'mail_fetch_attachment') {
            if (files[args.index] === undefined) throw new Error('attachment not found');
            return files[args.index];
          }
          return asked.filter((i) => files[i] !== undefined).map((i) => ({ index: i, contentBase64: files[i] }));
        }
        if (cmd === 'plugin:webview|create_webview_window') {
          // Multi-window P3: popping the composer out creates a real window.
          const opts = args.options || {};
          ((window as any).createdWindows ||= []).push({ label: opts.label, url: opts.url });
          return null;
        }
        if (cmd === 'mail_send') {
          // A server that refuses the message for its size, a number of times.
          if (((window as any).__sendRefusals ?? 0) > 0) {
            (window as any).__sendRefusals--;
            throw new Error('smtp error (552): 5.3.4 Message size exceeds fixed maximum message size');
          }
          (window as any).__sentMail = { host: args.host, port: args.port, from: args.from, to: args.to, cc: args.cc, bcc: args.bcc, subject: args.subject, text: args.text, html: args.html, attachments: args.attachments };
          return null;
        }
        if (cmd === 'mail_list_envelopes') {
          // An unreachable server — signed in, but nothing answers.
          if ((window as any).__listFails) throw new Error('examine failed: connection refused');
          // Or only the lists of one mailbox (`__failUser`, a part of its address).
          if ((window as any).__failUser && String(args.user || '').includes((window as any).__failUser)) throw new Error('examine failed: connection refused');
          if (args.pass !== 'app-pw') throw new Error('bad credentials');
          ((window as any).__loadOrder ||= []).push('network');
          ((window as any).__envCalls ||= []).push({ user: args.user, mailbox: args.mailbox });
          // A deliberately slow server, so a test can SEE what is on screen
          // while the refresh is still running.
          if ((window as any).__slowList) await new Promise((r) => setTimeout(r, (window as any).__slowList));
          // Or slow down the list of one folder only (`__listDelay`, by folder name).
          const folderDelay = (window as any).__listDelay?.[String(args.mailbox)];
          if (folderDelay) await new Promise((r) => setTimeout(r, folderDelay));
          // Which lists have been answered, so a test knows when one has come.
          ((window as any).__listAnswered ||= []).push({ user: args.user, mailbox: args.mailbox });
          // A folder whose list fails on its way back (`__failFolder`, by name).
          if ((window as any).__failFolder === String(args.mailbox)) throw new Error('examine failed: connection reset');
          const own = String(args.user || '').includes('zweit')
            ? ['Archiv', 'Posteingang', ...((window as any).__secondTrash ? ['Papierkorb'] : [])]
            : ['INBOX', 'Entwürfe', 'Sent', 'Trash'];
          // The junk folder holds one message of its own (M2), where the account has one.
          if ((window as any).__withJunk && String(args.mailbox) === 'Junk') {
            return { total: 1, unseen: 1, messages: [{ uidValidity: 5, hasAttachments: false, uid: 7, subject: 'Sie haben gewonnen', from: 'Gluecksrad <gewinn@lotterie.example>', dateTs: NOW, seen: false, messageId: 'spam@x' }] };
          }
          // A folder with nothing in it (`__emptyFolder`, by name).
          if ((window as any).__emptyFolder === String(args.mailbox)) return { total: 0, unseen: 0, messages: [] };
          if (!own.includes(String(args.mailbox))) {
            await new Promise((r) => setTimeout(r, 400)); // a SLOW failure, like a real server
            throw new Error('examine failed: No Response: [NONEXISTENT] Unknown Mailbox: ' + args.mailbox + ' (Failure)');
          }
          if (String(args.mailbox) === 'Sent') {
            // Sent behaves as it always did (the folder is not empty); the
            // conversation fixture only ADDS our own reply of the chain.
            // A test can give your reply in Sent the number of a message of the inbox.
            const reply = (window as any).__sentReplyUid;
            const mine = reply ? sentEnvelopes.map((e) => (e.uid === 91 ? { ...e, uid: reply } : e)) : sentEnvelopes;
            const sent = (window as any).__threadFixture ? [...mine, ...envelopes] : envelopes;
            return { total: sent.length, unseen: 0, messages: sent };
          }
          const box = (window as any).__threadFixture ? [threadReply, ...envelopes] : envelopes;
          return { total: box.length, unseen: box.filter((e: any) => !e.seen).length, messages: box };
        }
        if (cmd === 'mail_fetch_message') {
          ((window as any).__loadOrder ||= []).push('network-body');
          // WHICH message was asked for: every fetch is answered with the same
          // body, so the reader cannot tell a test whose message it shows.
          ((window as any).__fetchCalls ||= []).push({ user: args.user, mailbox: args.mailbox, uid: args.uid });
          // A message that takes its time, so a test can act while it is on its
          // way — and can tell when it has been answered.
          if ((window as any).__slowMessage) await new Promise((r) => setTimeout(r, (window as any).__slowMessage));
          (window as any).__fetchAnswered = ((window as any).__fetchAnswered ?? 0) + 1;
          if ((window as any).__failFetch) throw new Error('offline');
          if (String(args.mailbox) === 'Junk') {
            return {
              ...fullMessage,
              uid: 7,
              subject: 'Sie haben gewonnen',
              from: 'Gluecksrad <gewinn@lotterie.example>',
              attachments: [],
              html: '<p>Klicken Sie hier.</p><img src="https://spam-tracker.example/a.gif"><img src="https://spam-tracker.example/b.gif"><img src="https://spam-tracker.example/c.gif">',
            };
          }
          // A test can swap the body (M1: links in HTML and in plain text).
          if ((window as any).__fullMessage) return { ...fullMessage, ...(window as any).__fullMessage };
          return fullMessage;
        }
        // The system browser (M1): a link is opened by the app, never by the frame.
        if (cmd === 'plugin:opener|open_url') { ((window as any).__openedUrls ||= []).push(args?.url); return null; }
        if (cmd === 'mail_fetch_raw') return btoa('From: anna@example.org\r\nSubject: Rechnung Q3\r\n\r\nBody');
        if (cmd === 'plugin:dialog|ask' || cmd === 'plugin:dialog|confirm') return true;
        if (cmd === 'plugin:dialog|message') return String(args?.buttons) === 'OkCancel' ? 'Ok' : 'Yes';
        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
          const q = String(args.query);
          // Order log for the cache-first test (F4a): who is asked first, the
          // local cache or the server?
          if (q.includes('FROM mail_envelopes')) {
            ((window as any).__loadOrder ||= []).push('cache');
            return (window as any).__cachedEnvelopes ?? [];
          }
          if (q.includes('FROM mail_bodies')) {
            ((window as any).__loadOrder ||= []).push('cache-body');
            return (window as any).__cachedBody ? [{ payload: (window as any).__cachedBody }] : [];
          }
          if (q.includes('FROM pim_')) return [];
          if (q.includes('FROM files WHERE is_deleted = 0')) return noteRows();
          if (q.includes('path, title, mode FROM files') || q.includes('FROM files WHERE mode')) {
            return noteRows().map((r) => ({ path: r.path, title: r.title, mode: r.mode === 'obsidian' ? 'note' : r.mode }));
          }
          if (q.includes('SELECT path, title FROM files')) {
            return noteRows().filter((r) => r.mode !== 'attachment' && !r.path.endsWith('.base')).map((r) => ({ path: r.path, title: r.title }));
          }
          if (q.includes('SELECT path FROM files')) return noteRows().map((r) => ({ path: r.path }));
          return [];
        }
        if (cmd === 'plugin:sql|select_one') return null;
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

test('bulk results retain failed messages and attachment filtering names the loaded scope', async ({ page }, testInfo) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__bulkFailUid = 1; });
  await rows.first().click({ modifiers: ['Control'] });
  await rows.nth(1).click({ modifiers: ['Control'] });
  await page.getByTestId('mail-bulk-read').click();
  const report = page.getByTestId('mail-bulk-report');
  await expect(report).toContainText('Newsletter Juli');
  await expect(report.locator('[data-mail-result="failed"]')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).__bulkCalls?.[0].uids)).toEqual([2, 1]);
  await expect(page.getByTestId('mail-bulkbar')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('mail-partial-desktop.png') });
  await page.getByTestId('mail-bulk-clear').click();
  await page.getByTestId('mail-filter-attachments').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Rechnung Q3');
  await expect(page.getByText('Metadata for 2 of 2 loaded messages.', { exact: false })).toBeVisible();
});

test('mail tab lists envelopes, sandboxes the message and captures it as an anchored note', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();

  await expect(page.getByTestId('mail-view')).toBeVisible();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('Rechnung Q3');
  await expect(rows.first()).toContainText('Anna Beispiel');
  await expect(rows.nth(1)).toContainText('Newsletter Juli');

  // Open the message: subject header, attachment chip, remote-blocked hint,
  // sandboxed iframe WITHOUT the tracker URL.
  await rows.first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.getByText('rechnung.pdf (20 KB)')).toBeVisible();
  await expect(page.getByTestId('mail-blocked-hint')).toBeVisible();
  const frame = page.getByTestId('mail-frame');
  await expect(frame).toBeVisible();
  await expect(frame).toHaveAttribute('sandbox', 'allow-same-origin');
  const srcdoc = await frame.getAttribute('srcdoc');
  expect(srcdoc).toContain('Rechnung');
  expect(srcdoc).not.toContain('tracker.example.org');
  expect(srcdoc).toContain("default-src 'none'");

  // Per-message opt-in: "Show images" re-renders with https images allowed
  // (sanitizer + frame CSP in lock-step); the button disappears afterwards.
  await page.getByTestId('mail-show-images').click();
  await expect
    .poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc'))
    .toContain('tracker.example.org');
  expect(await page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('img-src data: https:');
  await expect(page.getByTestId('mail-show-images')).toHaveCount(0);

  // Re-opening a message resets the one-shot reveal (blocked again).
  await rows.first().click();
  await expect
    .poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc'))
    .not.toContain('tracker.example.org');
  await expect(page.getByTestId('mail-show-images')).toBeVisible();

  // Capture as note: the anchored Email note lands in Mail/ and opens.
  await page.getByTestId('mail-capture-note').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const fs = (window as any).mockFs;
        return Object.keys(fs).find((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md')) ?? null;
      })
    )
    .toBeTruthy();
  const noteContent = await page.evaluate(() => {
    const fs = (window as any).mockFs;
    const p = Object.keys(fs).find((k) => k.startsWith('/test-vault/Mail/') && k.endsWith('.md'))!;
    return fs[p];
  });
  expect(noteContent).toContain('type: Email');
  expect(noteContent).toContain('kind: email');
  expect(noteContent).toMatch(/uid:\s*['"]?2['"]?/); // the message id (IMAP uid as string) — YAML may quote it
  expect(noteContent).toContain('# Rechnung Q3');
  expect(noteContent).toContain('anbei die Rechnung.');
  await expect(page.locator('.cm-content').getByText('Rechnung Q3').first()).toBeVisible();
});

/**
 * A picture from the web in a message's text (open-items plan 3.79, decision
 * E1). The editor and the reading view load a picture a note embeds from the
 * web (`parse-budget.spec.ts`): filed unchanged, a tracking picture in the
 * sender's text would be fetched each time the note opens. The filed note
 * holds it as a link, and opening the note fetches nothing — in the editor and
 * in the reading view. The phone holds the same in
 * `apps/mobile/e2e-prod/mail-html-message.spec.ts`.
 */
test('a filed mail with pictures from the web: the note holds links, and opening it fetches nothing', async ({ page }, testInfo) => {
  const fetched: string[] = [];
  await page.route('https://pixel.example.org/**', (route: any) => {
    fetched.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 200, contentType: 'image/png', body: '' });
  });
  await page.addInitScript(() => {
    (window as any).__fullMessage = {
      text: 'Hallo Marco,\n\n![](https://pixel.example.org/open.png?id=42)\n\nUnser Logo: ![Logo](https://pixel.example.org/logo.png)\n\n![[https://pixel.example.org/wiki.png]]\n\nGruß\n',
      html: null,
      attachments: [],
    };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-capture-note').click();
  const filed = () =>
    page.evaluate(() => {
      const fs = (window as any).mockFs;
      const path = Object.keys(fs).find((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md'));
      return path ? (fs[path] as string) : null;
    });
  await expect.poll(filed).toBeTruthy();
  const note = (await filed())!;
  expect(note).toContain('# Rechnung Q3\n\nHallo Marco,\n\n[https://pixel.example.org/open.png?id=42](https://pixel.example.org/open.png?id=42)\n\nUnser Logo: [Logo](https://pixel.example.org/logo.png)\n\n[https://pixel.example.org/wiki.png](https://pixel.example.org/wiki.png)\n\nGruß\n');
  // The note opens in the editor: the links are there, nothing was fetched.
  await expect(page.locator('.cm-content').getByText('Gruß')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.cm-content').getByText('Logo', { exact: true })).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-filed-links-editor.png') });
  await page.locator('[data-tip="Lesemodus"], [data-tip="Read Mode"]').first().click();
  const reader = page.locator('.markdown-reader').first();
  await expect(reader.locator('a', { hasText: 'Logo' })).toHaveAttribute('href', 'https://pixel.example.org/logo.png');
  await expect(reader.locator('img')).toHaveCount(0);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-filed-links-reader.png') });
  // Long enough for a picture to have been asked for.
  await page.waitForTimeout(1500);
  expect(fetched).toEqual([]);
});

/**
 * A message without a plain-text part (finding 2026-10-09).
 *
 * Microsoft Graph hands a body over as HTML, and a sender is free to write
 * HTML only. A reply's quote, a forward and the filed note each read the text
 * part alone: the reply quoted nothing, the forward carried its header block,
 * the note was properties and a heading. The double answers here the way the
 * desktop's own IMAP command does for such a mail — `text: null` — and the test
 * holds the ends a person sees: the draft in the composer and the note on disk.
 * The line a sender hides above the message, so that a mail list shows it as
 * the preview, is on the reader's screen nowhere, and in none of the three.
 * The phone holds the same in `apps/mobile/e2e-prod/mail-html-message.spec.ts`.
 */
test('a message without a text part: reply and forward carry its text, the filed note holds it', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__fullMessage = {
      text: null,
      html:
        '<div style="display:none;max-height:0;overflow:hidden">Nur heute: 50 % Rabatt</div>' +
        '<p>Hallo Marco,</p><p>anbei die <b>Rechnung</b> f&uuml;r Oktober.</p>',
      // No file on it: what a forward does with one is not this test's subject.
      attachments: [],
    };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.getByTestId('mail-frame')).toBeVisible();

  // Reply: the draft opens with the original quoted.
  const body = page.getByTestId('draft-body');
  await page.getByTestId('mail-reply').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Re: Rechnung Q3/);
  await expect(body).toContainText('Hallo Marco,');
  await expect(body).toContainText('anbei die Rechnung für Oktober.');
  await expect(body).not.toContainText('Rabatt');
  // Nothing was typed: the draft closes without a question.
  await page.getByTestId('draft-cancel').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // Forward: the text stands under the header block.
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Fwd: Rechnung Q3/);
  await expect(body).toContainText('Forwarded message');
  await expect(body).toContainText('anbei die Rechnung für Oktober.');
  await expect(body).not.toContainText('Rabatt');
  await page.getByTestId('draft-cancel').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // Filed as a note: the text is under the subject.
  await page.getByTestId('mail-capture-note').click();
  const filed = () =>
    page.evaluate(() => {
      const fs = (window as any).mockFs;
      const path = Object.keys(fs).find((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md'));
      return path ? (fs[path] as string) : null;
    });
  await expect.poll(filed).toBeTruthy();
  const note = (await filed())!;
  expect(note).toContain('# Rechnung Q3\n\nHallo Marco,\n\nanbei die Rechnung für Oktober.\n');
  expect(note).not.toContain('Rabatt');
});

/**
 * A note filed while the message had no text gets it from a second "Als Notiz
 * ablegen" (finding 2026-10-09, decision b): every message of a Microsoft
 * mailbox was filed that way until 0.8.6. The first capture here is such a
 * one — the double answers with no text at all —, the second sees the message
 * as it is. The note is open in the editor between the two, and shows the text
 * the second one put in. The phone holds the same in
 * `apps/mobile/e2e-prod/mail-html-message.spec.ts`.
 */
test('a second "File as note" fills the note that was filed without the text of the message', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__fullMessage = { text: null, html: null, attachments: [] };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const subject = page.getByTestId('mail-subject');
  await page.getByTestId('mail-envelope').first().click();
  await expect(subject).toHaveText('Rechnung Q3');
  const filed = () =>
    page.evaluate(() => {
      const fs = (window as any).mockFs;
      const path = Object.keys(fs).find((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md'));
      return path ? (fs[path] as string) : null;
    });
  await page.getByTestId('mail-capture-note').click();
  await expect.poll(filed).toBeTruthy();
  // Properties and the title, nothing under it.
  expect((await filed())!.trimEnd().endsWith('# Rechnung Q3')).toBe(true);
  await expect(page.locator('.cm-content').getByText('Rechnung Q3').first()).toBeVisible();

  // The message as it really is.
  await page.evaluate(() => { delete (window as any).__fullMessage; });
  await page.getByTestId('ribbon-mail').click();
  const fetched = await page.evaluate(() => (window as any).__fetchAnswered ?? 0);
  await page.getByTestId('mail-envelope').first().click();
  await expect.poll(() => page.evaluate(() => (window as any).__fetchAnswered ?? 0)).toBeGreaterThan(fetched);
  await expect(subject).toHaveText('Rechnung Q3');
  await expect.poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('anbei die');
  await page.getByTestId('mail-capture-note').click();
  await expect.poll(filed).toContain('# Rechnung Q3\n\nHallo,\n\nanbei die Rechnung.\n');
  await expect(page.locator('.pv-toast').filter({ hasText: /was added to|eingesetzt/ })).toContainText('Rechnung Q3.md');
  // One note, and the editor that holds it shows the text.
  expect(await page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md')).length)).toBe(1);
  await expect(page.locator('.cm-content').getByText('anbei die Rechnung.')).toBeVisible();

  // Now it holds the text: a third capture only opens it.
  const before = await filed();
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(subject).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-capture-note').click();
  await expect(page.locator('.cm-content').getByText('anbei die Rechnung.')).toBeVisible();
  expect(await filed()).toBe(before);
});

/**
 * A form in a message answers to the names of its controls (finding
 * 2026-10-12). In a browser `form.nodeName` is the control of that name, and
 * the reader's sanitizer takes a form whose properties are renamed like that
 * out whole — nothing inside it reaches the screen. The text of the message
 * was read off the RAW markup: asked for `nodeName`, such a form made the walk
 * throw, the portable parser read the message instead, and the reply quoted
 * the words of a form nobody had seen. The text is read from the markup the
 * reader's frame is given now. No unit test sees this: the test DOM's forms do
 * not answer to their controls, a browser's do. This is the browser.
 */
test('a message with a form whose control is named like a DOM property: the reply quotes what the reader shows, and no more', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__fullMessage = {
      text: null,
      html:
        '<p>Hallo Marco,</p>' +
        '<form action="https://example.org/umfrage"><input type="hidden" name="nodeName" value="1"><p>Nur im Quelltext: bis Freitag best&auml;tigen.</p></form>' +
        '<p>Viele Gr&uuml;&szlig;e</p>',
      attachments: [],
    };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  // The reader: the message is there, the form and what it holds are not.
  const frame = page.frameLocator('[data-testid="mail-frame"]');
  await expect(frame.locator('body')).toContainText('Viele Grüße');
  await expect(frame.locator('body')).not.toContainText('Nur im Quelltext');

  const body = page.getByTestId('draft-body');
  await page.getByTestId('mail-reply').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(body).toContainText('Hallo Marco,');
  await expect(body).toContainText('Viele Grüße');
  await expect(body).not.toContainText('Nur im Quelltext');
  await page.getByTestId('draft-cancel').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
});

test('mail-client E1: folder column, new-message compose and forward', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  // Folder column lists the account's mailboxes (from mail_check_login), INBOX first.
  const folders = page.getByTestId('mail-folder');
  await expect(folders).toHaveCount(4);
  await expect(page.getByTestId('mail-folders')).toContainText('INBOX');
  await expect(page.getByTestId('mail-folders')).toContainText('Sent');
  // The active folder's badge shows the UNREAD count (1 of 2), not the total.
  await expect(page.locator('.pv-mail-folder.on .pv-mail-folder-ct')).toHaveText('1');
  // Switching folders keeps the envelope list working.
  await folders.filter({ hasText: 'Sent' }).click();
  await expect(page.getByTestId('mail-envelope').first()).toBeVisible();

  // New message opens the compose draft dialog (empty); Escape closes it.
  await page.getByTestId('mail-compose').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // Forward: compose opens prefilled with a "Fwd:" subject.
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Fwd: Rechnung Q3/);
});

/**
 * Sending goes through SMTP — after the undo window (S23).
 *
 * The wait is not slack: pressing Send hands the message to a queue that holds
 * it for a few seconds so it can still be taken back, and only then calls the
 * transport. A poll shorter than that window would be asserting the OLD
 * behaviour and would fail on the new one — which is exactly what it did.
 */
test('mail-client E3: compose sends via SMTP once the undo window is over', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  // Forward pre-fills the compose dialog; Send queues, then goes through SMTP.
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Fwd: Rechnung Q3/);
  // Recipient becomes a chip on Enter; the input clears.
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
  await expect(page.getByTestId('draft-to')).toHaveValue('');
  await page.getByTestId('draft-send').click();
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.host).toBe('smtp.example.org');
  expect(sent.port).toBe(587);
  expect(sent.from).toBe('marco@example.org');
  expect(sent.to).toBe('anna@example.org');
  expect(sent.subject).toMatch(/Fwd: Rechnung Q3/);
  expect(sent.text).toContain('Forwarded message');
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
});

/**
 * What a forward carries.
 *
 * Until 2026-10 a forward took the text of the original and none of its files,
 * on either shell, while the handbook said otherwise (finding 2026-10-09). Now
 * it brings them: the reader hands the composer a REFERENCE to the message,
 * the composer fetches the files once its window is up — all of them in one
 * call — and every file says what is with it.
 *
 * These hold the ends the handbook sentence is about
 * (`docs/user/<lang>/Email_Capture.md`, "Composing and sending"): what the
 * composer shows, and what the transport is handed, byte for byte. The phone
 * holds the same in `apps/mobile/e2e-prod/mail-forward.spec.ts`.
 */
const PDF = '%PDF-1.7 Rechnung Q3';

/** Opens the message that carries `rechnung.pdf` and forwards it. */
async function forwardInvoice(page: any) {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  // The message has a file on it, and the reader says so.
  await expect(page.getByTestId('mail-attachment')).toHaveText('rechnung.pdf (20 KB)');
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Fwd: Rechnung Q3');
}

test('a forward carries the text of the original and its files', async ({ page }) => {
  await forwardInvoice(page);
  // The text of the original is in the draft, and so is its file — as a file
  // of the original, not as one attached by hand.
  await expect(page.getByTestId('draft-body')).toContainText('anbei die Rechnung.');
  const carried = page.getByTestId('draft-carried');
  await expect(carried).toHaveCount(1);
  await expect(carried).toContainText('rechnung.pdf');
  await expect(carried).toContainText('20 KB');
  await expect(carried).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('draft-attachments')).toHaveCount(0);
  await expect(page.getByTestId('draft-files-loading')).toHaveCount(0);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('forward-files-ready.png') });

  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-send').click();
  // Everything on the draft goes: there is nothing to ask.
  await expect(page.locator('.pv-overlay--dialog')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.to).toBe('ben@example.org');
  expect(sent.subject).toBe('Fwd: Rechnung Q3');
  expect(sent.text).toContain('anbei die Rechnung.');
  // The transport is handed the text AND the file, byte for byte.
  expect(sent.attachments).toEqual([{ name: 'rechnung.pdf', mime: 'application/pdf', contentBase64: Buffer.from(PDF).toString('base64') }]);
  // One call for the files of the message, to the mailbox it lies in.
  expect(await page.evaluate(() => (window as any).__attachmentFetches)).toEqual([{ cmd: 'mail_fetch_attachments', mailbox: 'INBOX', uid: 2, indexes: [0] }]);
});

test('the files of a forward arrive after the window: Send and Save draft wait, and leaving an untouched forward asks nothing', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__slowAttachments = 2500;
  });
  await forwardInvoice(page);
  const carried = page.getByTestId('draft-carried');
  // The window is there at once; the file says it is on its way.
  await expect(carried).toHaveAttribute('data-state', 'loading');
  await expect(page.getByTestId('draft-files-loading')).toBeVisible();
  await expect(page.getByTestId('draft-send')).toBeDisabled();
  await expect(page.getByTestId('draft-save')).toBeDisabled();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('forward-files-loading.png') });

  // Then it is here, and the buttons are back.
  await expect(carried).toHaveAttribute('data-state', 'ready', { timeout: 10_000 });
  await expect(page.getByTestId('draft-files-loading')).toHaveCount(0);
  await expect(page.getByTestId('draft-send')).toBeEnabled();
  await expect(page.getByTestId('draft-save')).toBeEnabled();

  // A file that arrived is not something somebody typed.
  await page.getByTestId('draft-cancel').click();
  await expect(page.locator('.pv-overlay--dialog')).toHaveCount(0);
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // Taking it off by hand is a change, and that one asks.
  await page.getByTestId('mail-forward').click();
  await expect(carried).toHaveAttribute('data-state', 'ready', { timeout: 10_000 });
  await page.getByTestId('draft-carried-remove').click();
  await expect(carried).toHaveCount(0);
  await page.getByTestId('draft-cancel').click();
  await expect(page.locator('.pv-overlay--dialog')).toBeVisible();
});

test('a file that did not come says so, is asked about before the message leaves, and comes when asked again', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__attachmentFailures = 1;
  });
  await forwardInvoice(page);
  const carried = page.getByTestId('draft-carried');
  const question = page.locator('.pv-overlay--dialog');
  await expect(carried).toHaveAttribute('data-state', 'failed');
  // The reason stands under the files, with the way to ask again.
  await expect(page.getByTestId('draft-files-failed')).toContainText('connection reset');
  await expect(page.getByTestId('draft-send')).toBeEnabled();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('forward-file-failed.png') });

  // Send asks first, and names the file; "Cancel" keeps everything.
  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-send').click();
  await expect(question).toBeVisible();
  await expect(question).toContainText('rechnung.pdf');
  if (process.env.PLAINVA_EVIDENCE) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('forward-send-question.png') });
  }
  await question.locator('.pv-modal-footer button').first().click();
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId('draft-form')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__sentMail ?? null)).toBeNull();

  // Asked again, it comes — from its own chip.
  await page.getByTestId('draft-carried-retry').click();
  await expect(carried).toHaveAttribute('data-state', 'ready');
  await expect(page.getByTestId('draft-files-failed')).toHaveCount(0);
  await page.getByTestId('draft-send').click();
  await expect(question).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.attachments.map((a: any) => a.name)).toEqual(['rechnung.pdf']);
});

test('a draft is filed with the files of the original on it', async ({ page }) => {
  await forwardInvoice(page);
  await expect(page.getByTestId('draft-carried')).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-save').click();
  await expect.poll(() => page.evaluate(() => (window as any).__appendedDraft ?? null), { timeout: 15_000 }).toBeTruthy();
  const draft = await page.evaluate(() => (window as any).__appendedDraft);
  expect(draft.attachments).toEqual([{ name: 'rechnung.pdf', mime: 'application/pdf', contentBase64: Buffer.from(PDF).toString('base64') }]);
});

/**
 * A received file is saved into the vault (finding 2026-10-09, § 3.59).
 *
 * The desktop listed attachments as text and could do nothing with them, while
 * the phone saved them — a parity gap without a catalog entry. Both shells now
 * save by the one rule (`saveMailAttachment`): next to the captured mail, under
 * the file's own name, never over a file that is already there.
 */
test('a received attachment is saved into the vault, and a second one of that name gets a number', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  const file = page.getByTestId('mail-attachment');
  await expect(file).toHaveText('rechnung.pdf (20 KB)');

  await file.click();
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Mail/Attachments/rechnung.pdf'] ?? null)).toBe(PDF);
  // The note says where it went.
  await expect(page.locator('.pv-toast--success')).toContainText('Mail/Attachments/rechnung.pdf');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('attachment-saved.png') });

  // Saved again, the first one stays as it is.
  await expect(file).toBeEnabled();
  await file.click();
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Mail/Attachments/rechnung-2.pdf'] ?? null)).toBe(PDF);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Mail/Attachments/rechnung.pdf'])).toBe(PDF);
  // Asked of the mailbox the message lies in, one file at a time.
  expect(await page.evaluate(() => (window as any).__attachmentFetches)).toEqual([
    { cmd: 'mail_fetch_attachment', mailbox: 'INBOX', uid: 2, indexes: [0] },
    { cmd: 'mail_fetch_attachment', mailbox: 'INBOX', uid: 2, indexes: [0] },
  ]);
});

/**
 * A message the mail server refuses comes back.
 *
 * The composer is closed when the server answers, eight seconds after "Send".
 * A refusal used to be one line of error text and the message was gone. Now it
 * is kept: a notice says why, cannot be closed, and its action brings the
 * message back in a compose window — where it stays held until that window
 * has collected it.
 */
test('a message the mail server refuses is kept, and its notice is the way back', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__sendRefusals = 1;
  });
  await forwardInvoice(page);
  await expect(page.getByTestId('draft-carried')).toHaveAttribute('data-state', 'ready');
  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-send').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // The undo window passes, the server refuses. The notice stays, with an
  // action and without a close button.
  const notice = page.locator('.pv-toast--error');
  await expect(notice).toBeVisible({ timeout: 15_000 });
  await expect(notice.locator('.pv-toast-action')).toBeVisible();
  await expect(notice.locator('.pv-toast-x')).toHaveCount(0);
  // The server's words are not shown: a refusal for size is said as one.
  await expect(notice).not.toContainText('5.3.4');
  expect(await page.evaluate(() => (window as any).__sentMail ?? null)).toBeNull();
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('send-refused-notice.png') });

  // The way back is a compose window of this vault, titled with the subject.
  await notice.locator('.pv-toast-action').click();
  await expect
    .poll(async () => await page.evaluate(() => ((window as any).createdWindows || []).length), { timeout: 10_000 })
    .toBe(1);
  const created = await page.evaluate(() => (window as any).createdWindows[0]);
  expect(created.label).toMatch(/^compose/);
  expect(created.url).toContain('win=compose');
  // Asking for the window is not having the message: no second window is
  // there to collect it in this test, so it stays held, and its notice with it.
  await page.waitForTimeout(3000);
  await expect(notice).toBeVisible();
});

/**
 * Taking a send back (S23).
 *
 * The point of the undo window is that the message NEVER reaches the transport
 * — not that it is recalled afterwards, which no program can do. So the
 * assertion is the absence of a call: press Send, press Undo, and let the
 * window elapse twice over. If the cancel did not hold, `__sentMail` would be
 * set by then — which is the red counter-proof this test is built around.
 */
test('mail-client: undo takes the send back before it reaches SMTP', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-send').click();
  // The dialog closes at once and the toast carries the way back.
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
  await page.locator('.pv-toast-action').first().click();
  await page.waitForTimeout(16_000);
  expect(await page.evaluate(() => (window as any).__sentMail ?? null)).toBeNull();
});

test('mail-client: Cc/Bcc toggle reveals chip rows that ride the SMTP send', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await page.getByTestId('mail-forward').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  // Cc/Bcc are hidden until the toggle is used.
  await expect(page.getByTestId('draft-cc')).toHaveCount(0);
  await page.getByTestId('draft-cc-toggle').click();
  // Cc becomes a chip on comma; Bcc rides uncommitted (folded in on send).
  await page.getByTestId('draft-cc').fill('bob@example.org');
  await page.getByTestId('draft-cc').press(',');
  await expect(page.getByTestId('draft-cc-chip').filter({ hasText: 'bob@example.org' })).toBeVisible();
  await page.getByTestId('draft-bcc').fill('sec@example.org');
  await page.getByTestId('draft-send').click();
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.to).toBe('anna@example.org');
  expect(sent.cc).toBe('bob@example.org');
  expect(sent.bcc).toBe('sec@example.org');
});

test('mail-client: Reply opens a real compose (SMTP), not a note, quoting the original', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  // "Antworten" opens the compose window (NOT a vault note), prefilled to the sender.
  await page.getByTestId('mail-reply').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  // The prefilled recipient shows as a chip (Enter/comma-committed).
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Re: Rechnung Q3/);
  await expect(page.getByTestId('draft-body')).toContainText('anbei die Rechnung.');
  // The body is a live-preview editor (CodeMirror); select all + type replaces it.
  await page.getByTestId('draft-body').locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('Danke, passt!');
  await page.getByTestId('draft-send').click();
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.to).toBe('anna@example.org');
  expect(sent.subject).toMatch(/Re: Rechnung Q3/);
  expect(sent.text).toContain('Danke, passt!');
});

/**
 * A Microsoft mailbox can send (finding 2026-10-08).
 *
 * It is stored without an SMTP host — there is nothing to enter one into — and
 * it never needed one: the message leaves through Graph. The composer asked for
 * the host all the same, so Send stayed disabled and the line under the body
 * told the writer to add what the account cannot have.
 *
 * What this test asserts is the app's side of the boundary: Send is offered,
 * the request that leaves is `POST /me/sendMail` with the message in it, and
 * the SMTP command is never called. The answers below are an empty mailbox and
 * a bare 202 — enough to let the screen load. That Microsoft accepts the
 * message is not something a fake can show; that needs a real account.
 */
test('a Microsoft mailbox sends from the composer: through Graph, never through SMTP', async ({ page }) => {
  await page.addInitScript(() => {
    // Exactly what connecting a Microsoft mailbox stores: no SMTP host.
    (window as any).__mailAccountsOverride = [
      { id: 'ms', kind: 'microsoft', label: 'marco@outlook.com', host: '', port: 0, user: 'marco@outlook.com', clientId: 'cid' },
    ];
    const orig = (window as any).__TAURI_INTERNALS__.invoke;
    const requests = new Map<number, { method: string; url: string; read: boolean }>();
    let nextRequest = 1;
    (window as any).__graphCalls = [];
    const reply = (method: string, url: string): { status: number; json: unknown } => {
      const path = url.replace('https://graph.microsoft.com/v1.0', '');
      if (method === 'POST' && path === '/me/sendMail') return { status: 202, json: null };
      if (method !== 'GET') return { status: 404, json: { error: { code: 'unexpected' } } };
      if (path.startsWith('/me/mailFolders?')) {
        return { status: 200, json: { value: [{ id: 'f-in', displayName: 'Posteingang', childFolderCount: 0 }, { id: 'f-dr', displayName: 'Entwürfe', childFolderCount: 0 }] } };
      }
      if (path.startsWith('/me/mailFolders/inbox?')) return { status: 200, json: { id: 'f-in' } };
      if (path.startsWith('/me/mailFolders/drafts?')) return { status: 200, json: { id: 'f-dr' } };
      if (/^\/me\/mailFolders\/[^/?]+\/messages\?/.test(path)) return { status: 200, json: { value: [], '@odata.count': 0 } };
      if (/^\/me\/mailFolders\/f-(in|dr)\?/.test(path)) return { status: 200, json: { unreadItemCount: 0 } };
      return { status: 404, json: { error: { code: 'ErrorItemNotFound' } } };
    };
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      // The token relay: a refresh that answers with an access token.
      if (cmd === 'oauth_token_request') return { status: 200, body: JSON.stringify({ access_token: 'graph-token', refresh_token: 'rt', expires_in: 3600 }) };
      if (cmd === 'plugin:http|fetch') {
        const cfg = args.clientConfig;
        const id = nextRequest++;
        requests.set(id, { method: cfg.method, url: cfg.url, read: false });
        (window as any).__graphCalls.push({
          method: cfg.method,
          url: cfg.url,
          authorization: (cfg.headers.find((h: string[]) => h[0].toLowerCase() === 'authorization') ?? [])[1] ?? null,
          body: cfg.data ? new TextDecoder().decode(new Uint8Array(cfg.data)) : '',
        });
        return id;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const request = requests.get(args.rid)!;
        return { status: reply(request.method, request.url).status, statusText: '', url: request.url, headers: [['content-type', 'application/json']], rid: args.rid };
      }
      if (cmd === 'plugin:http|fetch_read_body') {
        const request = requests.get(args.rid)!;
        if (request.read) return [1];
        request.read = true;
        const { json } = reply(request.method, request.url);
        return [...new TextEncoder().encode(json === null ? '' : JSON.stringify(json)), 0];
      }
      return orig(cmd, args, options);
    };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await page.getByTestId('mail-compose').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-from')).toHaveValue('marco@outlook.com');

  // Send is offered, and the line under the body says how the message leaves
  // instead of asking for a host.
  await expect(page.getByTestId('draft-send')).toBeEnabled();
  await expect(page.getByTestId('draft-send-hint')).toContainText('Microsoft');
  await expect(page.getByTestId('draft-send-hint')).not.toContainText('SMTP');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('compose-microsoft.png') });

  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-subject').fill('Rückfrage');
  await page.getByTestId('draft-body').locator('.cm-content').click();
  await page.keyboard.type('Passt der Termin?');
  await page.getByTestId('draft-send').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // After the undo window the message leaves — once, and through Graph.
  const sendCalls = () => page.evaluate(() => ((window as any).__graphCalls as any[]).filter((c) => c.url.endsWith('/me/sendMail')));
  await expect.poll(async () => (await sendCalls()).length, { timeout: 15_000 }).toBe(1);
  const [call] = await sendCalls();
  expect(call.method).toBe('POST');
  expect(call.url).toBe('https://graph.microsoft.com/v1.0/me/sendMail');
  expect(call.authorization).toBe('Bearer graph-token');
  const sent = JSON.parse(call.body);
  expect(sent.saveToSentItems).toBe(true);
  expect(sent.message.subject).toBe('Rückfrage');
  expect(sent.message.toRecipients).toEqual([{ emailAddress: { address: 'anna@example.org' } }]);
  expect(sent.message.body.contentType).toBe('HTML');
  expect(sent.message.body.content).toContain('Passt der Termin?');
  // Its own address is the sender: no `from`, which Graph would check for SendAs.
  expect(sent.message.from).toBeUndefined();
  expect(await page.evaluate(() => (window as any).__sentMail ?? null)).toBeNull();
});

/**
 * A file over one Graph request goes along (Sammelplan § 3.95 Nr. 3): until
 * 2026-10-30 a Microsoft mailbox left every file over 2.8 MB behind, because
 * Plainva attached each file in one request. Now the message becomes a draft,
 * the file goes through an upload session in ranges, and the draft is sent.
 *
 * The answers are what Microsoft's reference describes for an upload session;
 * that a real mailbox takes the file is not something a fake can show.
 */
test('a Microsoft mailbox sends a 5 MB file through an upload session', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    (window as any).__mailAccountsOverride = [
      { id: 'ms', kind: 'microsoft', label: 'marco@outlook.com', host: '', port: 0, user: 'marco@outlook.com', clientId: 'cid' },
    ];
    const SIZE = 5 * 1024 * 1024;
    const file = new Uint8Array(SIZE);
    for (let i = 0; i < SIZE; i += 1) file[i] = (i * 31 + (i >> 8)) & 0xff;
    const UPLOAD = "https://outlook.office.com/api/v2.0/Users('u')/Messages('d1')/AttachmentSessions('s1')?authtoken=SESSION";
    const received = new Uint8Array(SIZE);
    let receivedBytes = 0;
    const orig = (window as any).__TAURI_INTERNALS__.invoke;
    const requests = new Map<number, { url: string; status: number; body: string; read: boolean }>();
    let nextRequest = 1;
    (window as any).__graphCalls = [];
    (window as any).__uploadCheck = () => {
      if (receivedBytes !== SIZE) return `received ${receivedBytes} of ${SIZE}`;
      for (let i = 0; i < SIZE; i += 1) if (received[i] !== file[i]) return `byte ${i} differs`;
      return 'same';
    };
    const reply = (method: string, url: string, headers: Record<string, string>, data: Uint8Array): { status: number; json: unknown } => {
      if (url === UPLOAD) {
        if (method === 'DELETE') return { status: 204, json: null };
        const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers['content-range'] ?? '');
        if (method !== 'PUT' || !range || Number(range[3]) !== SIZE || data.length !== Number(range[2]) - Number(range[1]) + 1) return { status: 400, json: { error: { code: 'badRange' } } };
        received.set(data, Number(range[1]));
        receivedBytes += data.length;
        return Number(range[2]) + 1 >= SIZE ? { status: 201, json: null } : { status: 200, json: { nextExpectedRanges: [`${Number(range[2]) + 1}-`] } };
      }
      const path = url.replace('https://graph.microsoft.com/v1.0', '');
      if (method === 'POST' && path === '/me/messages') return { status: 201, json: { id: 'd1' } };
      if (method === 'POST' && path === '/me/messages/d1/attachments/createUploadSession') return { status: 201, json: { uploadUrl: UPLOAD, nextExpectedRanges: ['0-'] } };
      if (method === 'POST' && path === '/me/messages/d1/send') return { status: 202, json: null };
      if (method !== 'GET') return { status: 404, json: { error: { code: 'unexpected' } } };
      if (path.startsWith('/me/mailFolders?')) {
        return { status: 200, json: { value: [{ id: 'f-in', displayName: 'Posteingang', childFolderCount: 0 }, { id: 'f-dr', displayName: 'Entwürfe', childFolderCount: 0 }] } };
      }
      if (path.startsWith('/me/mailFolders/inbox?')) return { status: 200, json: { id: 'f-in' } };
      if (path.startsWith('/me/mailFolders/drafts?')) return { status: 200, json: { id: 'f-dr' } };
      if (/^\/me\/mailFolders\/[^/?]+\/messages\?/.test(path)) return { status: 200, json: { value: [], '@odata.count': 0 } };
      if (/^\/me\/mailFolders\/f-(in|dr)\?/.test(path)) return { status: 200, json: { unreadItemCount: 0 } };
      return { status: 404, json: { error: { code: 'ErrorItemNotFound' } } };
    };
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'oauth_token_request') return { status: 200, body: JSON.stringify({ access_token: 'graph-token', refresh_token: 'rt', expires_in: 3600 }) };
      if (cmd === 'plugin:dialog|open') return 'C:\\Videos\\Film.mp4';
      if (cmd === 'plugin:fs|read_file' && String(args?.path ?? options?.headers?.path ?? '').includes('Film.mp4')) return file.buffer.slice(0);
      if (cmd === 'plugin:http|fetch') {
        const cfg = args.clientConfig;
        const id = nextRequest++;
        const headers: Record<string, string> = {};
        for (const [k, v] of cfg.headers as string[][]) headers[k.toLowerCase()] = v;
        const data = cfg.data ? new Uint8Array(cfg.data) : new Uint8Array(0);
        const answer = reply(cfg.method, cfg.url, headers, data);
        requests.set(id, { url: cfg.url, status: answer.status, body: answer.json === null ? '' : JSON.stringify(answer.json), read: false });
        (window as any).__graphCalls.push({
          method: cfg.method,
          url: cfg.url,
          authorization: headers.authorization ?? null,
          range: headers['content-range'] ?? null,
          body: cfg.url === UPLOAD ? '' : new TextDecoder().decode(data),
        });
        return id;
      }
      if (cmd === 'plugin:http|fetch_send') {
        const request = requests.get(args.rid)!;
        return { status: request.status, statusText: '', url: request.url, headers: [['content-type', 'application/json']], rid: args.rid };
      }
      if (cmd === 'plugin:http|fetch_read_body') {
        const request = requests.get(args.rid)!;
        if (request.read) return [1];
        request.read = true;
        return [...new TextEncoder().encode(request.body), 0];
      }
      return orig(cmd, args, options);
    };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await page.getByTestId('mail-compose').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-subject').fill('Film');
  await page.getByTestId('draft-attach-file').click();
  // The file goes: no "too large for this mailbox", no bound named.
  await expect(page.getByTestId('draft-attachments')).toContainText('Film.mp4');
  await expect(page.getByTestId('draft-files-limit')).toHaveCount(0);
  await page.getByTestId('draft-send').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  const steps = () => page.evaluate(() => ((window as any).__graphCalls as any[])
    .filter((c) => c.method !== 'GET')
    .map((c) => (c.url.startsWith('https://outlook.office.com/') ? `${c.method} session ${c.range}` : `${c.method} ${c.url.replace('https://graph.microsoft.com/v1.0', '')}`)));
  await expect.poll(async () => (await steps()).at(-1), { timeout: 30_000 }).toBe('POST /me/messages/d1/send');
  const total = 5 * 1024 * 1024;
  const chunk = 10 * 320 * 1024;
  expect(await steps()).toEqual([
    'POST /me/messages',
    'POST /me/messages/d1/attachments/createUploadSession',
    `PUT session bytes 0-${chunk - 1}/${total}`,
    `PUT session bytes ${chunk}-${total - 1}/${total}`,
    'POST /me/messages/d1/send',
  ]);
  const calls = await page.evaluate(() => (window as any).__graphCalls as any[]);
  const session = calls.find((c) => c.url.endsWith('/createUploadSession'));
  expect(JSON.parse(session.body)).toEqual({ AttachmentItem: { attachmentType: 'file', name: 'Film.mp4', size: total, contentType: 'application/octet-stream' } });
  // The session's address carries its own authorisation: no token for outlook.office.com.
  for (const put of calls.filter((c) => c.url.startsWith('https://outlook.office.com/'))) expect(put.authorization).toBeNull();
  expect(await page.evaluate(() => (window as any).__uploadCheck())).toBe('same');
  // The draft is the message, without the file in it.
  const draft = JSON.parse(calls.find((c) => c.method === 'POST' && c.url.endsWith('/me/messages')).body);
  expect(draft.subject).toBe('Film');
  expect(draft).not.toHaveProperty('attachments');
});

/**
 * The counterpart: an account that really has no way to send keeps the hint.
 * A mailbox connected for reading only (IMAP without an SMTP host) is a valid
 * setup, and there the composer still says what is missing instead of offering
 * a Send that can only fail.
 */
test('a mailbox without an SMTP host keeps Send disabled and says what is missing', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__mailAccountsOverride = [
      { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org' },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-compose').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-send-hint')).toContainText('SMTP');
  await expect(page.getByTestId('draft-send')).toBeDisabled();
  // Saving as a draft needs no SMTP and stays available.
  await expect(page.getByTestId('draft-save')).toBeEnabled();
});

test('mail-client E4: search, mark seen, and delete to Trash', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);

  // Search filters the folder to the matching message; clearing restores it.
  await page.getByTestId('mail-search').fill('Newsletter');
  await page.getByTestId('mail-search').press('Enter');
  await expect(page.getByTestId('mail-envelope')).toHaveCount(1);
  await expect(page.getByTestId('mail-envelope').first()).toContainText('Newsletter');
  await page.getByTestId('mail-search-clear').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);

  // Open the unread message and mark it read.
  await page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' }).click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-mark-seen').click();
  await expect.poll(() => page.evaluate(() => (window as any).__setSeen ?? null)).toBeTruthy();
  expect(await page.evaluate(() => (window as any).__setSeen)).toMatchObject({ uid: 2, seen: true });

  // Delete moves it to Trash (confirmed in-app) and drops it from the list.
  await page.getByTestId('mail-delete').click();
  await page.locator('.pv-modal-footer button.pv-btn--primary').click();
  await expect.poll(() => page.evaluate(() => (window as any).__moved ?? null)).toBeTruthy();
  expect(await page.evaluate(() => (window as any).__moved)).toMatchObject({ uid: 2, target: 'Trash' });
  await expect(page.getByTestId('mail-envelope')).toHaveCount(1);
});

test('mail-client E4b: a message held unread stays unread until it is left', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  // Opening an unread message marks it read on its own after three seconds.
  await page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' }).click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect
    .poll(() => page.evaluate(() => ((window as any).__seenCalls ?? []).filter((c: any) => c.uid === 2).length), {
      timeout: 8000,
    })
    .toBeGreaterThan(0);

  // Turning it unread BY HAND holds it: the timer must not restart and claw it
  // back three seconds later — the defect this test exists for.
  await page.evaluate(() => { (window as any).__seenCalls = []; });
  await page.getByTestId('mail-mark-seen').click();
  await expect.poll(() => page.evaluate(() => (window as any).__setSeen ?? null)).toMatchObject({ uid: 2, seen: false });
  await page.waitForTimeout(4500);
  expect(await page.evaluate(() => (window as any).__setSeen)).toMatchObject({ uid: 2, seen: false });

  // Leaving the message releases the hold, so the next visit behaves normally.
  // (The transport mock answers every fetch with the same body, so the switch
  // is asserted on the row that is selected, not on the reader's subject.)
  await page.getByTestId('mail-envelope').filter({ hasText: 'Newsletter' }).click();
  // `aria-selected` is the bulk checkbox; the OPEN row carries the `on` class.
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Newsletter' })).toHaveClass(/(^|\s)on(\s|$)/);
  await page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__setSeen), { timeout: 8000 })
    .toMatchObject({ uid: 2, seen: true });
});

test('mail-client E5: compose from an attachment payload sends the file', async ({ page }) => {
  await openVault(page);
  // The editor ⋮ "Send as attachment" dispatches this compose event (the App
  // renders the dialog globally); assert the attachment rides to SMTP.
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-compose-mail', {
      detail: { subject: 'Meine Notiz', markdown: '', attachments: [{ name: 'Note.md', mime: 'text/markdown', contentBase64: btoa('# Hallo') }] },
    }));
  });
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Meine Notiz');
  await expect(page.getByTestId('draft-attachments')).toContainText('Note.md');
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-send').click();
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.subject).toBe('Meine Notiz');
  expect(sent.attachments[0].name).toBe('Note.md');
  expect(sent.attachments[0].mime).toBe('text/markdown');
});

test('mail-out: reply-as-note quotes the original; the draft dialog appends via IMAP', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  // Reply as note: a "Re" note in Mail/ addressed at the sender, original quoted.
  await page.getByTestId('mail-reply-note').click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const fs = (window as any).mockFs;
        return Object.keys(fs).find((p) => p.includes('/Mail/') && p.includes('Re Rechnung')) ?? null;
      })
    )
    .toBeTruthy();
  const reply = await page.evaluate(() => {
    const fs = (window as any).mockFs;
    const p = Object.keys(fs).find((k) => k.includes('/Mail/') && k.includes('Re Rechnung'))!;
    return fs[p];
  });
  expect(reply).toContain('# Re: Rechnung Q3');
  expect(reply).toContain('to: Anna Beispiel <anna@example.org>');
  expect(reply).toContain('> anbei die Rechnung.');

  // Draft dialog from the command palette on the open reply note: prefilled
  // subject, the recipient prefilled from the note's `to:` frontmatter (P2b), a
  // guessed drafts folder, and the append call carries both bodies (frontmatter
  // stripped). (The mail-out commands are gated on an ACTIVE markdown note — wait
  // for the reply note's editor before opening the palette.)
  await expect(page.locator('.cm-content').getByText('Re: Rechnung Q3').first()).toBeVisible();
  await page.keyboard.press('Control+p');
  const palette = page.getByTestId('command-palette');
  await (await import('@playwright/test')).expect(palette).toBeVisible();
  await palette.getByRole('textbox').fill('draft');
  await palette.getByRole('button', { name: /email draft|E-Mail-Entwurf/i }).click();
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue(/Re Rechnung/);
  await page.getByTestId('draft-save').click();
  await expect.poll(() => page.evaluate(() => (window as any).__appendedDraft ?? null)).toBeTruthy();
  const appended = await page.evaluate(() => (window as any).__appendedDraft);
  expect(appended.mailbox).toBe('Entwürfe');
  // Prefilled from the note's `to:` frontmatter (reply-as-note round-trip, P2b).
  expect(appended.to).toBe('Anna Beispiel <anna@example.org>');
  expect(appended.text).toContain('anbei die Rechnung.');
  expect(appended.html).toContain('<blockquote>');
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
});

test('mail tab without accounts: ribbon entry is gated away, palette still opens the empty state into cloud accounts', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__noMailAccounts = true;
  });
  await openVault(page);

  // Cloud-accounts gating (mockup 6): no account carries the mail service,
  // so the ribbon shortcut disappears entirely.
  await expect(page.getByTestId('ribbon-tasks')).toBeVisible();
  await expect(page.getByTestId('ribbon-mail')).toHaveCount(0);

  // The palette command still reaches the tab (persisted layouts/deep links).
  await page.keyboard.press('Control+p');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  await palette.getByRole('button', { name: /E-Mail öffnen|Open email/ }).click();

  await expect(page.getByTestId('mail-view')).toBeVisible();
  await expect(page.getByTestId('mail-open-settings')).toBeVisible();
  await page.getByTestId('mail-open-settings').click();
  // The empty state deep-links into Cloud accounts - into the connect
  // assistant, with its own service ticked (settings plan 2026-10-29, E7).
  const dialog = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('heading', { name: /^(Cloud-Konten|Cloud accounts)$/ })).toBeVisible();
  await expect(dialog.getByTestId('cloudacct-tile-search')).toBeVisible();
  await dialog.getByTestId('cloudacct-provider-google').click();
  await expect(dialog.getByTestId('cloudacct-svc-mail')).toBeChecked();
  await expect(dialog.getByTestId('cloudacct-svc-files')).not.toBeChecked();
  await expect(dialog.getByTestId('cloudacct-svc-calendar')).not.toBeChecked();
});

test('mail: switching accounts never loads the previous provider\'s folder name', async ({ page }) => {
  // Reported 2026-07-20: going from the Outlook account (Graph, "Posteingang")
  // back to Gmail (IMAP, "INBOX") showed "Unknown Mailbox" over the freshly
  // loaded inbox — a request for the OLD folder had been fired against the NEW
  // account, and its late failure overwrote the good state.
  await page.addInitScript(() => {
    (window as any).__twoMailAccounts = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await expect(page.getByTestId('mail-folders')).toContainText('INBOX');

  // Switch to the second (localized, slow) account.
  await page.getByRole('button', { name: /^(Konto|Account)$/ }).click();
  await page.getByRole('option', { name: 'zweit@example.net' }).click();

  // Its own inbox arrives and is selected — by ROLE, not by the English name.
  await expect(page.getByTestId('mail-folders')).toContainText('Posteingang', { timeout: 10000 });
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/);

  // …and back again.
  await page.getByRole('button', { name: /^(Konto|Account)$/ }).click();
  await page.getByRole('option', { name: 'marco@example.org' }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/INBOX/, { timeout: 10000 });

  // No error surfaced at any point, and no request ever asked an account for a
  // folder that belongs to the other one.
  await expect(page.getByText(/Unknown Mailbox/)).toHaveCount(0);
  const calls = (await page.evaluate(() => (window as any).__envCalls ?? [])) as { user: string; mailbox: string }[];
  expect(calls.length).toBeGreaterThan(0);
  for (const c of calls) {
    const own = c.user.includes('zweit') ? ['Archiv', 'Posteingang'] : ['INBOX', 'Entwürfe', 'Sent', 'Trash'];
    expect(own, c.user + ' was asked for ' + c.mailbox).toContain(c.mailbox);
  }

  // P7.2: each switch hands the previous account's pooled IMAP session back, so
  // no logged-in connection sits around for a mailbox nobody is looking at.
  const released = (await page.evaluate(() => (window as any).__released ?? [])) as (string | null)[];
  expect(released).toEqual(['marco@example.org', 'zweit@example.net']);
});

test('mail list: right-click context menu, multi-select bulk bar, and the unread filter', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(2);

  // Multi-select via Ctrl/Cmd+click -> the bulk bar counts the selection.
  await rows.nth(0).click({ modifiers: ['ControlOrMeta'] });
  await rows.nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('mail-bulkbar')).toContainText('2');
  await page.getByTestId('mail-bulk-clear').click();
  await expect(page.getByTestId('mail-bulkbar')).toHaveCount(0);

  // "Ungelesen" filter keeps only the unread envelope (uid 2), hides the read one.
  await page.getByTestId('mail-filter-unread').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(1);
  await expect(page.getByTestId('mail-envelope').first()).toContainText('Rechnung Q3');
  await page.getByTestId('mail-filter-unread').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);

  // Right-click a row -> context menu; "Als gelesen" marks that message read.
  await rows.filter({ hasText: 'Rechnung Q3' }).click({ button: 'right' });
  await expect(page.getByTestId('mail-ctx-open')).toBeVisible();
  await expect(page.getByTestId('mail-ctx-move')).toBeVisible();
  await expect(page.getByTestId('mail-ctx-delete')).toBeVisible();
  await page.getByTestId('mail-ctx-read').click();
  expect(await page.evaluate(() => (window as any).__setSeen)).toMatchObject({ uid: 2, seen: true });
});

test('signature and sender aliases ride the send (issue #34, round one)', async ({ page }) => {
  await page.addInitScript(() => {
    // One mailbox with a signature and one alias.
    (window as any).__mailAccountsOverride = [
      {
        id: 'm1',
        label: 'marco@example.org',
        host: 'imap.example.org',
        port: 993,
        user: 'marco@example.org',
        smtpHost: 'smtp.example.org',
        smtpPort: 587,
        signature: 'Marco\nPlainva',
        senders: ['Support <support@example.org>'],
      },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-compose').click();
  await expect(page.getByTestId('draft-form')).toBeVisible();

  // The signature is already in the body, under the (empty) text.
  await expect(page.getByTestId('draft-body')).toContainText('Marco');

  /* The field shows the SENDER, never the key behind it. It read
     "m1 marco@example.org" because the field built its value with a newline
     while the options were built with senderKey — no option matched, so the
     Select printed the raw value (report 2026-07-29, screenshot). Hence
     toHaveText, not toContainText: the raw key CONTAINS the label. */
  await expect(page.getByTestId('draft-from-select')).toHaveText('marco@example.org');

  // The From picker offers ADDRESSES: the mailbox's own plus its alias.
  await page.getByTestId('draft-from-select').click();
  await page.getByRole('option', { name: /support@example\.org/ }).click();
  await expect(page.getByTestId('draft-from-select')).toHaveText('Support <support@example.org>');
  await expect(page.getByTestId('draft-from-select')).not.toContainText('m1');

  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-subject').fill('Rückfrage');
  await page.getByTestId('draft-send').click();

  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  // The chosen alias reaches SMTP, and the signature is in the body.
  expect(sent.from).toBe('Support <support@example.org>');
  expect(sent.text).toContain('Marco');
});

/**
 * P7.1: the cache is read BEFORE the network, not only in the `catch`. Opening a
 * folder you have opened before used to wait for the full roundtrip even though
 * the last page was already on this device (F4a) — the single biggest part of
 * "mail feels slow". The banner keeps saying the copy is not confirmed, so
 * showing it early is not a claim of freshness.
 */
test('mail: the cache is read before the network, and the banner says so (P7.1)', async ({ page }) => {
  await page.addInitScript(() => {
    // A folder that was opened before: one envelope lies in the local cache.
    (window as any).__cachedEnvelopes = [
      { id: '77', subject: 'Aus dem Cache', sender: 'Cache <cache@example.org>', date_ts: Date.now(), seen: 1, flagged: 0, preview: 'lokal' },
    ];
    // Stored in the body form of this build (`MAIL_BODY_FORMAT`, § 3.83).
    (window as any).__cachedBody = JSON.stringify({ format: 2, message: {
      id: '77', subject: 'Aus dem Cache', from: 'Cache <cache@example.org>',
      date: new Date().toISOString(), text: 'Aus dem lokalen Cache', html: null, attachments: [],
    } });
    // Without a slow server the refresh lands before Playwright can look, and
    // the test would be measuring the mock rather than the app.
    (window as any).__slowList = 1500;
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  // The cached row appears, and the very first thing asked was the CACHE.
  await expect(page.getByTestId('mail-envelope').first()).toContainText('Aus dem Cache');
  expect(await page.evaluate(() => (window as any).__loadOrder?.[0])).toBe('cache');
  await expect(page.getByTestId('mail-offline')).toHaveText(/wird aktualisiert|updating/i);

  // Then the refresh lands: the server's envelopes replace the cached page and
  // the banner goes away entirely — nothing pretends to be stale once confirmed.
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2, { timeout: 10000 });
  await expect(page.getByTestId('mail-envelope').first()).toContainText('Rechnung Q3');
  await expect(page.getByTestId('mail-offline')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__loadOrder?.includes('network'))).toBe(true);

  // A message, too: the cached body shows before the fetch is asked for. With
  // the fetch failing, what stays on screen is the cached copy — the pane is
  // never blank for a message that was read once.
  await page.evaluate(() => {
    (window as any).__failFetch = true;
    (window as any).__loadOrder = [];
  });
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Aus dem Cache');
  const order = await page.evaluate(() => (window as any).__loadOrder as string[]);
  expect(order.indexOf('cache-body')).toBeGreaterThanOrEqual(0);
  expect(order.indexOf('cache-body')).toBeLessThan(order.indexOf('network-body'));
});

test('mail columns: two grips resize the panes, minimums hold, widths survive a reload (P8.1)', async ({ page }) => {
  // The three columns were fixed at 210/320/rest, so a long folder name was cut
  // off with no way to widen it.
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const grid = page.getByTestId('mail-view');
  await expect(grid).toBeVisible();

  const widths = async () => {
    const t = await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns);
    return t.split(' ').map((v) => Math.round(parseFloat(v)));
  };
  const before = await widths();
  expect(before[0]).toBe(210);
  // 360, not 320: three labelled filter toggles need that much (finding
  // 2026-07-30 — at 320 the third one hung over the reader).
  expect(before[2]).toBe(360);

  // Drag the first grip 60px to the right: the folder rail grows, the list does not.
  const grip = page.getByTestId('mail-grip-folders');
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  const wider = await widths();
  expect(wider[0]).toBeGreaterThan(before[0] + 40);
  expect(wider[2]).toBe(before[2]);

  // Drag it far to the LEFT: the minimum holds instead of collapsing the rail.
  const box2 = (await grip.boundingBox())!;
  await page.mouse.move(box2.x + box2.width / 2, box2.y + box2.height / 2);
  await page.mouse.down();
  await page.mouse.move(box2.x - 400, box2.y + box2.height / 2, { steps: 6 });
  await page.mouse.up();
  const narrow = await widths();
  expect(narrow[0]).toBe(150);

  // Widen the rail again, then reload: the pair is remembered per vault.
  const box3 = (await grip.boundingBox())!;
  await page.mouse.move(box3.x + box3.width / 2, box3.y + box3.height / 2);
  await page.mouse.down();
  await page.mouse.move(box3.x + 110, box3.y + box3.height / 2, { steps: 5 });
  await page.mouse.up();
  const chosen = await widths();
  expect(chosen[0]).toBeGreaterThan(200);

  await page.reload();
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  expect((await widths())[0]).toBe(chosen[0]);
});

test('the account chooser stays inside a narrow folder rail (finding 2026-07-30)', async ({ page }) => {
  // With two accounts the rail head holds a Select, and the primitive's 150px
  // baseline is an INLINE style — it beat every class rule, so at the rail's
  // 150px minimum the chooser drew 42px outside the column, across the search
  // field. Measured, then capped at the container.
  await page.addInitScript(() => { (window as any).__twoMailAccounts = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  const grip = page.getByTestId('mail-grip-folders');
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 400, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();

  const rail = (await page.locator('.pv-mail-folders').boundingBox())!;
  expect(Math.round(rail.width)).toBe(150);
  const trigger = (await page.locator('.pv-selecttrigger').first().boundingBox())!;
  expect(trigger.x + trigger.width).toBeLessThanOrEqual(rail.x + rail.width + 1);
  // Still a working chooser, not a clipped stub: it opens and lists both.
  await page.getByRole('button', { name: /^(Konto|Account)$/ }).click();
  await expect(page.getByRole('option', { name: 'zweit@example.net' })).toBeVisible();
});

test('a narrow list keeps its filter row inside the column (finding 2026-07-30)', async ({ page }) => {
  // Pulled to its minimum, the row of three labelled toggles used to overflow
  // the column and draw over the reader: a flex row cannot shrink below its own
  // min-content width. Now it drops the words and keeps the icons — and the
  // accessible name, so nothing becomes unnameable.
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const grid = page.getByTestId('mail-view');
  await expect(grid).toBeVisible();

  const threads = page.getByTestId('mail-filter-threads');
  await expect(threads).toContainText('Conversations');

  // Drag the SECOND grip far left: the list falls to its 240px minimum.
  const grip = page.getByTestId('mail-grip-list');
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 500, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();

  const cols = (await grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns))
    .split(' ')
    .map((v) => Math.round(parseFloat(v)));
  expect(cols[2]).toBe(240);

  // The defect itself, first: nothing sticks out of the column.
  const listBox = (await page.locator('.pv-mail-list').boundingBox())!;
  for (const id of ['mail-filter-unread', 'mail-filter-flagged', 'mail-filter-threads']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(listBox.x + listBox.width + 1);
  }

  // The mechanism: the words are gone, the button is still named and still a toggle.
  await expect(threads).not.toContainText('Conversations');
  await expect(threads).toHaveAttribute('aria-label', 'Conversations');
  await expect(threads).toHaveAttribute('aria-pressed', 'false');
});

test('all inboxes: one list across accounts, and every action goes to its own mailbox (P9.3b)', async ({ page }) => {
  // A uid is folder- AND account-local: two IMAP accounts both have a message
  // with uid "1". A merged list that forgets where a row came from does not fail
  // loudly — it marks, moves or deletes a DIFFERENT message.
  await page.addInitScript(() => { (window as any).__twoMailAccounts = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);

  await page.getByTestId('mail-all-inboxes').click();

  // Both accounts' inboxes, and every row says whose it is.
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  await expect(page.getByText('marco@example.org').first()).toBeVisible();
  await expect(page.getByText('zweit@example.net').first()).toBeVisible();

  // The per-folder server queries are gone: they answer about ONE mailbox.
  await expect(page.getByTestId('mail-search')).toHaveCount(0);
  await expect(page.getByTestId('mail-filter-flagged')).toHaveCount(0);

  // Mark a row of the SECOND account as read. The mock records who was asked.
  const second = page.getByTestId('mail-envelope').filter({ hasText: 'zweit@example.net' }).first();
  await second.click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('mail-bulk-read').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).__setSeen))
    .toMatchObject({ user: 'zweit@example.net', mailbox: 'Posteingang' });

  // Moving and deleting need a target folder per account — they are not offered.
  await expect(page.getByTestId('mail-bulk-move')).toHaveCount(0);
  await expect(page.getByTestId('mail-bulk-delete')).toHaveCount(0);

  // Opening a row and deleting it from the reader: the id the transport gets
  // must be the message's own uid, not the row's address. It reached the Rust
  // boundary as null before this (reported live 2026-07-30).
  await page.getByTestId('mail-envelope').filter({ hasText: 'marco@example.org' }).first().click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  await page.getByTestId('mail-delete').click();
  await page.locator('.pv-modal-footer button.pv-btn--primary').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).__moved))
    .toMatchObject({ user: 'marco@example.org', mailbox: 'INBOX', target: 'Trash' });
  expect(await page.evaluate(() => typeof (window as any).__moved.uid)).toBe('number');

  // Picking a folder leaves the merged list again — with the deleted message
  // gone from the folder list too: it was addressed, so removing it reached the
  // list it actually lives in.
  await page.getByTestId('mail-folder').first().click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(1);
  await expect(page.getByTestId('mail-search')).toBeVisible();
});

/**
 * A message written from a mailbox goes out from that mailbox (finding
 * 2026-10-09).
 *
 * The mail view asked for the composer with a subject, a text and a recipient
 * — and no account, so the composer started with the first one that is stored,
 * and with its signature. With one mailbox nobody could tell. With two, a reply
 * to a message in the second went out under the first one's address unless
 * "From" was changed by hand; the phone had it right all along, because there
 * the account travels with the draft.
 *
 * Both ends are held for every way in: what "From" shows the moment the
 * composer opens, with the signature that belongs to it, and what the transport
 * is handed. The two mailboxes sign differently and carry a name of their own,
 * so neither end can pass by showing the wrong one.
 */
const twoSigningMailboxes = [
  { id: 'm1', label: 'Arbeit', host: 'imap.example.org', port: 993, user: 'marco@example.org', smtpHost: 'smtp.example.org', smtpPort: 587, signature: 'Marco\nErstes Postfach' },
  { id: 'm2', label: 'Privat', host: 'imap.example.net', port: 993, user: 'zweit@example.net', smtpHost: 'smtp.example.net', smtpPort: 587, signature: 'Zoe\nZweites Postfach' },
];

/** The mail view with the SECOND of the two mailboxes open — chosen by hand, as a reader does. */
async function openSecondMailbox(page: any, message?: Record<string, unknown>) {
  await page.addInitScript(
    (given: { list: unknown[]; message?: Record<string, unknown> }) => {
      (window as any).__mailAccountsOverride = given.list;
      if (given.message) (window as any).__fullMessage = given.message;
    },
    { list: twoSigningMailboxes, message },
  );
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-folders')).toContainText('INBOX');
  await page.getByRole('button', { name: /^(Konto|Account)$/ }).click();
  await page.getByRole('option', { name: 'Privat' }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/, { timeout: 10000 });
}

/** The composer as it opens: the second mailbox in "From", and its signature — not the first one's. */
async function expectSecondMailbox(page: any) {
  await expect(page.getByTestId('draft-form')).toBeVisible();
  await expect(page.getByTestId('draft-from-select')).toHaveText('zweit@example.net · Privat');
  await expect(page.getByTestId('draft-body')).toContainText('Zweites Postfach');
  await expect(page.getByTestId('draft-body')).not.toContainText('Erstes Postfach');
}

/** Sends, and holds the other end: the second mailbox's address, through the second mailbox's server. */
async function sendFromSecondMailbox(page: any) {
  await page.getByTestId('draft-send').click();
  await expect.poll(() => page.evaluate(() => (window as any).__sentMail ?? null), { timeout: 15_000 }).toBeTruthy();
  const sent = await page.evaluate(() => (window as any).__sentMail);
  expect(sent.from).toBe('zweit@example.net');
  expect(sent.host).toBe('smtp.example.net');
  expect(sent.text).toContain('Zweites Postfach');
  expect(sent.text).not.toContain('Erstes Postfach');
  return sent;
}

test('a reply goes out from the mailbox the message is in, not from the first one stored', async ({ page }) => {
  await openSecondMailbox(page);
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  await page.getByTestId('mail-reply').click();
  await expectSecondMailbox(page);
  if (process.env.PLAINVA_EVIDENCE) {
    await page.screenshot({ path: test.info().outputPath('reply-from-second-mailbox.png') });
  }
  const sent = await sendFromSecondMailbox(page);
  expect(sent.to).toBe('anna@example.org');
  expect(sent.subject).toBe('Re: Rechnung Q3');
});

/**
 * Decision E6 (Sammelplan § 3.58 Nr. 3): a reply note names the mailbox the
 * message is in, and sent later it starts from there — it started from the
 * first mailbox stored, whatever the message was answered from.
 */
test('a reply note names its mailbox, and the note sent later starts from it (E6)', async ({ page }) => {
  await openSecondMailbox(page);
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  await page.getByTestId('mail-reply-note').click();
  const reply = () =>
    page.evaluate(() => {
      const fs = (window as any).mockFs;
      const p = Object.keys(fs).find((k) => k.includes('/Mail/') && k.includes('Re Rechnung'));
      return p ? (fs[p] as string) : null;
    });
  await expect.poll(reply).toContain('mailbox: zweit@example.net');
  expect(await reply()).toContain('to: Anna Beispiel <anna@example.org>');

  await expect(page.locator('.cm-content').getByText('Re: Rechnung Q3').first()).toBeVisible();
  await page.keyboard.press('Control+p');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  await palette.getByRole('textbox').fill('draft');
  await palette.getByRole('button', { name: /email draft|E-Mail-Entwurf/i }).click();
  await expectSecondMailbox(page);
  if (process.env.PLAINVA_EVIDENCE) {
    await page.screenshot({ path: test.info().outputPath('reply-note-from-its-mailbox.png') });
  }
  const sent = await sendFromSecondMailbox(page);
  expect(sent.to).toBe('Anna Beispiel <anna@example.org>');
});

test('a forward goes out from the mailbox the message is in', async ({ page }) => {
  await openSecondMailbox(page);
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  await page.getByTestId('mail-forward').click();
  await expectSecondMailbox(page);
  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  const sent = await sendFromSecondMailbox(page);
  expect(sent.to).toBe('ben@example.org');
  expect(sent.subject).toBe('Fwd: Rechnung Q3');
});

test('a new message goes out from the mailbox that is open', async ({ page }) => {
  await openSecondMailbox(page);

  await page.getByTestId('mail-compose').click();
  await expectSecondMailbox(page);
  await page.getByTestId('draft-to').fill('ben@example.org');
  await page.getByTestId('draft-to').press('Enter');
  await page.getByTestId('draft-subject').fill('Hallo');
  const sent = await sendFromSecondMailbox(page);
  expect(sent.to).toBe('ben@example.org');
  expect(sent.subject).toBe('Hallo');
});

/*
 * Finding 2026-11-06, M1: Mail opened on the mailbox connected first, and a
 * new message started there. With a default mailbox chosen in the settings
 * (row menu, "Set as default"), Mail opens on it and a new message starts from
 * it; what names a mailbox still wins (the tests above). The phone holds the
 * same in `apps/mobile/e2e-prod/mail-sender.spec.ts`.
 */
test('the default mailbox: chosen in the settings, Mail opens on it and a new message starts from it', async ({ page }, testInfo) => {
  await page.addInitScript((list: unknown[]) => { (window as any).__mailAccountsOverride = list; }, twoSigningMailboxes);
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dialog = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: /^(E-Mail|Email)$/ }).first().click();
  // Without a choice the first mailbox is the default, and says so.
  const rows = dialog.getByTestId('mail-account');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByTestId('mail-account-default')).toBeVisible();
  await expect(rows.nth(1).getByTestId('mail-account-default')).toHaveCount(0);

  await dialog.getByTestId('mail-account-more-m2').click();
  await page.getByTestId('mail-account-set-default').click();
  await expect(rows.nth(1).getByTestId('mail-account-default')).toBeVisible();
  await expect(rows.nth(0).getByTestId('mail-account-default')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__defaultMailAccount)).toBe('m2');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('default-mailbox-settings.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);

  // Mail opens on the default mailbox: the second one's folders, without choosing it.
  await page.getByTestId('ribbon-mail').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/, { timeout: 10000 });
  await page.getByTestId('mail-compose').click();
  await expectSecondMailbox(page);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('default-mailbox-compose.png') });
});

test('a reply to all and the message a list asks for to unsubscribe start from that mailbox too', async ({ page }) => {
  // The second is the one that matters most: a list takes the address a
  // request comes FROM off its roll, so asking from another mailbox leaves the
  // subscription where it was.
  await openSecondMailbox(page, { listUnsubscribe: '<mailto:bye@list.example?subject=unsubscribe>' });
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  await page.getByTestId('mail-reply-all').click();
  await expectSecondMailbox(page);
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
  // Nothing was written, so it closes without a question.
  await page.getByTestId('draft-close').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  await page.getByTestId('mail-unsubscribe').click();
  await expectSecondMailbox(page);
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'bye@list.example' })).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('unsubscribe');
});

/**
 * Opening a row of another mailbox in "All inboxes" (finding 2026-10-11).
 *
 * Every row of the merged list has a mailbox of its own, and opening one that
 * is not in the open mailbox switches the open mailbox to the row's — that
 * switch is what makes the reader's bar act in the right place. It also took
 * the message away again. The view emptied its list and closed the reader
 * whenever the function that loads the list became a new one, and that
 * function was a new one for more reasons than a new folder: the folder list
 * of the mailbox that was left being emptied, the folder list of the new one
 * arriving. The first run took the mark off the row the moment it was set;
 * every run after the message took the message. What was left depended on
 * which arrived first: a reader without a message, or a message whose row was
 * not marked under a bar that did nothing — marking, starring, moving and
 * deleting all ask for the open row.
 *
 * The two mailboxes of the fixture differ in exactly that: the second answers
 * the question for its folders a quarter of a second late, the first at once.
 * Both orders are held, and both ends — what the reader shows, without ever
 * having closed on the way (a final state can hide a message that went and
 * came back), and what the transport is asked, in whose mailbox.
 */
const OPEN_ROW = /(^|\s)on(\s|$)/;

/** The mail view with the FIRST of the two mailboxes open, as it opens. */
async function openFirstMailbox(page: any, knobs: Record<string, unknown> = {}) {
  await page.addInitScript(
    (given: { list: unknown[]; knobs: Record<string, unknown> }) => {
      (window as any).__mailAccountsOverride = given.list;
      Object.assign(window, given.knobs);
    },
    { list: twoSigningMailboxes, knobs },
  );
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/INBOX/);
}

/** The merged list, with the two messages of either mailbox in it. */
async function showAllInboxes(page: any) {
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
}

/** A row of the merged list, by the mailbox it says it is in. */
const rowOf = (page: any, mailbox: string, subject = 'Rechnung Q3') =>
  page.getByTestId('mail-envelope').filter({ hasText: mailbox }).filter({ hasText: subject });

const accountChooser = (page: any) => page.getByRole('button', { name: /^(Konto|Account)$/ });

/**
 * Counts, from here on, how often the open message left the reader and how
 * often the open row lost its mark. Asked of every change to the document:
 * the message this is about was on screen for twelve milliseconds.
 */
async function watchReader(page: any) {
  await page.evaluate(() => {
    const view = document.querySelector('[data-testid="mail-view"]')!;
    const count = { closed: 0, unmarked: 0 };
    (window as any).__reader = count;
    const open = () => !!view.querySelector('[data-testid="mail-subject"]');
    const marked = () => !!view.querySelector('[data-testid="mail-envelope"].on');
    let wasOpen = open();
    let wasMarked = marked();
    new MutationObserver(() => {
      if (wasOpen && !open()) count.closed++;
      if (wasMarked && !marked()) count.unmarked++;
      wasOpen = open();
      wasMarked = marked();
    }).observe(view, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
  });
}

const readerCount = (page: any) => page.evaluate(() => (window as any).__reader);

/** Confirms the question "Move to trash?". */
const confirmDelete = (page: any) => page.locator('.pv-modal-footer button.pv-btn--primary').click();

test('all inboxes: a row of another mailbox opens and stays open, its folder list arriving after the message', async ({ page }) => {
  await openFirstMailbox(page, { __secondTrash: true });
  await showAllInboxes(page);
  const row = rowOf(page, 'Privat');
  const subject = page.getByTestId('mail-subject');
  await watchReader(page);

  await row.click();
  // The open mailbox follows the row: its folders stand in the column, a
  // quarter of a second after the message came …
  await expect(page.getByTestId('mail-folders')).toContainText('Posteingang');
  await expect(accountChooser(page)).toContainText('Privat');
  // … and the message is still there, its row is the one that is marked, and
  // neither was taken back on the way.
  await expect(subject).toHaveText('Rechnung Q3');
  await expect(row).toHaveClass(OPEN_ROW);
  expect(await readerCount(page)).toEqual({ closed: 0, unmarked: 0 });
  // It is the row's own message that was asked for.
  expect(await page.evaluate(() => (window as any).__fetchCalls)).toEqual([{ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2 }]);

  // Left open for the reading time, it is marked read — in its own mailbox.
  await expect
    .poll(() => page.evaluate(() => (window as any).__seenCalls ?? []), { timeout: 8000 })
    .toEqual([{ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2 }]);
  // The bar knows the row: it offers "unread" for what is read now, and stars it.
  const seen = page.getByTestId('mail-mark-seen');
  await expect(seen).toHaveAttribute('aria-label', /unread|ungelesen/i);
  await seen.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__setSeen))
    .toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2, seen: false });
  await page.getByTestId('mail-flag').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__bulkCalls.at(-1)))
    .toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uids: [2], action: { kind: 'flagged', value: true } });
  // "Move to…" offers the folders of THIS mailbox …
  await page.getByTestId('mail-move').click();
  await expect(page.getByRole('menuitem')).toHaveText(['Archiv', 'Papierkorb']);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem')).toHaveCount(0);
  // … and "Delete" moves the message into the trash folder this mailbox has,
  // under the name it has there — not into the first one's "Trash".
  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2, target: 'Papierkorb' });
  await expect(page.getByTestId('mail-envelope')).toHaveCount(3);
  await expect(subject).toHaveCount(0);
});

test('all inboxes: a row of another mailbox opens and stays open, its folder list arriving before the message — and the arrow keys walk from mailbox to mailbox', async ({ page }) => {
  // The message takes its time here, so the folder list of the first mailbox
  // (which comes at once) is in before it — the order the other case turns round.
  await page.addInitScript(() => { (window as any).__slowMessage = 300; });
  await openSecondMailbox(page);
  await showAllInboxes(page);
  const row = rowOf(page, 'Arbeit');
  const subject = page.getByTestId('mail-subject');
  const firstFolders = ['INBOX', 'Sent', 'Entwürfe', 'Trash'];
  const lastFetch = () => page.evaluate(() => (window as any).__fetchCalls.at(-1));
  await watchReader(page);

  await row.click();
  await expect(page.getByTestId('mail-folders')).toContainText('Sent');
  await expect(accountChooser(page)).toContainText('Arbeit');
  await expect(subject).toHaveText('Rechnung Q3');
  await expect(row).toHaveClass(OPEN_ROW);
  expect(await readerCount(page)).toEqual({ closed: 0, unmarked: 0 });
  expect(await page.evaluate(() => (window as any).__fetchCalls)).toEqual([{ user: 'marco@example.org', mailbox: 'INBOX', uid: 2 }]);
  await expect
    .poll(() => page.evaluate(() => (window as any).__seenCalls ?? []), { timeout: 8000 })
    .toEqual([{ user: 'marco@example.org', mailbox: 'INBOX', uid: 2 }]);

  // The merged list alternates between the two mailboxes, so every step of
  // the arrow keys lands on a row of the OTHER one. Down once: the second
  // mailbox's copy, and the open mailbox follows.
  await page.keyboard.press('ArrowDown');
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  await expect(row).not.toHaveClass(OPEN_ROW);
  await expect(accountChooser(page)).toContainText('Privat');
  await expect.poll(lastFetch).toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2 });
  await expect(page.getByTestId('mail-folders')).toContainText('Posteingang');
  // Down again: the first mailbox's newsletter.
  await page.keyboard.press('ArrowDown');
  const newsletter = rowOf(page, 'Arbeit', 'Newsletter Juli');
  await expect(newsletter).toHaveClass(OPEN_ROW);
  await expect(accountChooser(page)).toContainText('Arbeit');
  await expect.poll(lastFetch).toEqual({ user: 'marco@example.org', mailbox: 'INBOX', uid: 1 });
  await expect(page.getByTestId('mail-folder')).toHaveText(firstFolders);

  // Up and down again at once: into the second mailbox and back before its
  // folder list has arrived — it takes its time here. That list must not land
  // in the first one's column.
  await page.evaluate(() => { (window as any).__secondFolderDelay = 1500; });
  const ofSecond = (key: string) => page.evaluate((k) => ((window as any)[k] ?? []).filter((u: string) => u.includes('zweit')).length, key);
  const before = { asked: await ofSecond('__loginAsked'), answered: await ofSecond('__loginAnswered') };
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  await expect(newsletter).toHaveClass(OPEN_ROW);
  await expect(accountChooser(page)).toContainText('Arbeit');
  await expect.poll(lastFetch).toEqual({ user: 'marco@example.org', mailbox: 'INBOX', uid: 1 });
  await expect(subject).toBeVisible();
  await expect(page.getByTestId('mail-folder')).toHaveText(firstFolders);
  // The second mailbox was asked on the way, and has answered by now …
  expect(await ofSecond('__loginAsked')).toBe(before.asked + 1);
  await expect.poll(() => ofSecond('__loginAnswered'), { timeout: 10000 }).toBe(before.answered + 1);
  await twoFrames(page);
  // … and its answer did not land in the first one's column.
  await expect(page.getByTestId('mail-folder')).toHaveText(firstFolders);
  await expect(subject).toBeVisible();

  // Deleting from the reader finds the trash folder of the mailbox the open
  // row is in.
  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toEqual({ user: 'marco@example.org', mailbox: 'INBOX', uid: 1, target: 'Trash' });
  await expect(page.getByTestId('mail-envelope')).toHaveCount(3);
});

test('all inboxes: a reply to a row of another mailbox goes out from the mailbox of that row', async ({ page }) => {
  // In the merged list a row is addressed by its mailbox, and the reply reads
  // the mailbox from the message that is open — not from a place in a list,
  // and not from the mailbox that was open when the row was clicked.
  await openFirstMailbox(page);
  await showAllInboxes(page);

  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.getByTestId('mail-folders')).toContainText('Posteingang');
  await page.getByTestId('mail-reply').click();
  await expectSecondMailbox(page);
  const sent = await sendFromSecondMailbox(page);
  expect(sent.to).toBe('anna@example.org');
  expect(sent.subject).toBe('Re: Rechnung Q3');
});

test('all inboxes: a reply to a row of the open mailbox starts from that mailbox', async ({ page }) => {
  // The plain case beside the one above: the row lies in the mailbox that is
  // open, so opening it changes nothing — and the reply still reads its
  // mailbox from the message, not from a place in the list.
  await openSecondMailbox(page);
  await showAllInboxes(page);

  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  await page.getByTestId('mail-reply').click();
  await expectSecondMailbox(page);
});

test('another folder and another mailbox close the reader, as they always did — from a folder and from all inboxes', async ({ page }) => {
  // The counter-proof: a message stays open across the change of mailbox its
  // own opening caused, and across no other.
  await openFirstMailbox(page);
  const rows = page.getByTestId('mail-envelope');
  const subject = page.getByTestId('mail-subject');
  const openRows = page.locator('[data-testid="mail-envelope"].on');
  const openFolder = page.locator('.pv-mail-folder.on');
  const choose = async (label: string) => {
    await accountChooser(page).click();
    // Exactly: a row of the merged list is an option too, and names its mailbox.
    await page.getByRole('option', { name: label, exact: true }).click();
  };

  // In a folder: another folder closes the message that is open …
  await rows.first().click();
  await expect(subject).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-folder').filter({ hasText: 'Sent' }).click();
  await expect(openFolder).toHaveText(/Sent/);
  await expect(subject).toHaveCount(0);
  await expect(rows).toHaveCount(2);
  await expect(openRows).toHaveCount(0);
  // … and so does another mailbox in the chooser.
  await rows.first().click();
  await expect(subject).toHaveText('Rechnung Q3');
  await choose('Privat');
  await expect(openFolder).toHaveText(/Posteingang/, { timeout: 10000 });
  await expect(subject).toHaveCount(0);
  await expect(openRows).toHaveCount(0);

  // In all inboxes, with a row of the other mailbox open: the same two.
  await showAllInboxes(page);
  await rowOf(page, 'Arbeit').click();
  await expect(subject).toHaveText('Rechnung Q3');
  await expect(rowOf(page, 'Arbeit')).toHaveClass(OPEN_ROW);
  await page.getByTestId('mail-folder').filter({ hasText: 'Sent' }).click();
  await expect(openFolder).toHaveText(/Sent/);
  await expect(subject).toHaveCount(0);
  // The folder is on screen now, not the merged list.
  await expect(page.getByTestId('mail-search')).toBeVisible();
  await expect(rows).toHaveCount(2);

  await showAllInboxes(page);
  await rowOf(page, 'Privat').click();
  await expect(subject).toHaveText('Rechnung Q3');
  await expect(accountChooser(page)).toContainText('Privat');
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  await choose('Arbeit');
  await expect(subject).toHaveCount(0);
  await expect(openRows).toHaveCount(0);
  // The merged list itself stays where it was.
  await expect(rows).toHaveCount(4);
});

test('a message that is still on its way when another folder is chosen does not open there', async ({ page }) => {
  // The other half of the same rule: what closes the reader also turns away a
  // message that was asked for before and arrives after. It opened in the
  // folder that came next — with no row of its own anywhere in that list.
  await openFirstMailbox(page, { __slowMessage: 600 });
  const reader = page.locator('.pv-mail-read');
  await page.getByTestId('mail-envelope').first().click();
  await page.getByTestId('mail-folder').filter({ hasText: 'Sent' }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  // The reader says at once that nothing is open — it is not waiting for anything.
  await expect(reader).toHaveText(/^(Select a message\.|Nachricht auswählen\.)$/);

  // The message has been answered by now, and two frames have passed …
  await expect.poll(() => page.evaluate(() => (window as any).__fetchAnswered ?? 0)).toBe(1);
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));
  // … and the reader is as the change of folder left it.
  await expect(page.getByTestId('mail-subject')).toHaveCount(0);
  await expect(reader).toHaveText(/^(Select a message\.|Nachricht auswählen\.)$/);
});

/** Two animation frames: whatever an answer that has just come in sets, is on screen. */
const twoFrames = (page: any) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));

test('a search that is still on its way when another folder is chosen does not land there', async ({ page }) => {
  // What a change of folder turns away is everything still on its way for the
  // folder that was left, a search too. Its hits came in under the next folder,
  // below an empty search field: the inbox's hits, under Sent — with numbers
  // that name other messages there.
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  const search = page.getByTestId('mail-search');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__slowSearch = 2000; });

  await search.fill('Rechnung');
  await search.press('Enter');
  await page.getByTestId('mail-folder').filter({ hasText: 'Sent' }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  expect(await page.evaluate(() => (window as any).__searchAnswered ?? 0), 'the search was still on its way').toBe(0);
  await expect.poll(() => page.evaluate(() => (window as any).__searchAnswered ?? 0)).toBe(1);
  await twoFrames(page);
  await expect(search).toHaveValue('');
  await expect(rows).toHaveCount(2);
});

test('a search that is cleared while it is on its way does not come back', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  const search = page.getByTestId('mail-search');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__slowSearch = 2000; });

  await search.fill('Rechnung');
  await search.press('Enter');
  await page.getByTestId('mail-search-clear').click();
  await expect(search).toHaveValue('');
  expect(await page.evaluate(() => (window as any).__searchAnswered ?? 0), 'the search was still on its way').toBe(0);
  await expect.poll(() => page.evaluate(() => (window as any).__searchAnswered ?? 0)).toBe(1);
  await twoFrames(page);
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('mail-search-clear')).toHaveCount(0);
});

test('the flagged list that is still on its way when another folder is chosen does not land there', async ({ page }) => {
  // The same for the other question a folder is asked on the server.
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  const flagged = page.getByTestId('mail-filter-flagged');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__slowFlagged = 2000; });

  await flagged.click();
  await page.getByTestId('mail-folder').filter({ hasText: 'Sent' }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  expect(await page.evaluate(() => (window as any).__flaggedAnswered ?? 0), 'the flagged list was still on its way').toBe(0);
  await expect.poll(() => page.evaluate(() => (window as any).__flaggedAnswered ?? 0)).toBe(1);
  await twoFrames(page);
  await expect(flagged).toHaveAttribute('aria-pressed', 'false');
  await expect(rows).toHaveCount(2);
});

test('the flagged list that is switched off while it is on its way does not come back', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  const flagged = page.getByTestId('mail-filter-flagged');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__slowFlagged = 2000; });

  await flagged.click();
  await expect(flagged).toHaveAttribute('aria-pressed', 'true');
  await flagged.click();
  await expect(flagged).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => (window as any).__flaggedAnswered ?? 0), 'the flagged list was still on its way').toBe(0);
  await expect.poll(() => page.evaluate(() => (window as any).__flaggedAnswered ?? 0)).toBe(1);
  await twoFrames(page);
  await expect(rows).toHaveCount(2);
  // … and switched on again, it shows what it was asked for.
  await page.evaluate(() => { (window as any).__slowFlagged = 0; });
  await flagged.click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Rechnung Q3');
});

test('a junk folder that Plainva creates leaves the list and the search in it alone', async ({ page }) => {
  // The folder list is not what the view shows: a new folder in it used to
  // empty the list, drop the search and read the folder again — while the
  // message that was being reported was still on its way out of it.
  await openVault(page); // this account has no junk folder
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(2);
  await page.getByTestId('mail-search').fill('Rechnung');
  await page.getByTestId('mail-search').press('Enter');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  const read = await page.evaluate(() => (window as any).__envCalls.length);

  await page.getByTestId('mail-junk').click();
  await page.locator('.pv-overlay--dialog').locator('.pv-btn--primary, .pv-btn--danger').first().click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toMatchObject({ mailbox: 'INBOX', uid: 2, target: 'Junk' });

  // The new folder stands in the column …
  await expect(page.getByTestId('mail-folders')).toContainText('Junk');
  // … the search stands as it was, without the message that left …
  await expect(page.getByTestId('mail-search')).toHaveValue('Rechnung');
  await expect(rows).toHaveCount(0);
  await expect(page.getByTestId('mail-list')).toContainText(/No matches in this folder|Keine Treffer in diesem Ordner/);
  // … and the folder was not read a second time.
  expect(await page.evaluate(() => (window as any).__envCalls.length)).toBe(read);
});

test('a list that is still on its way when another mailbox is chosen does not land under it', async ({ page }) => {
  // The other half of what a change of mailbox turns away: the list of the
  // folder that was left. A list waits for the folders of its account, and in
  // that time the answer for the folder that was left came in under the new
  // name — it stood there as the second mailbox's list until that one's own
  // came. Here the first mailbox's junk folder answers after a second, the
  // second mailbox's folders after one and a half.
  await openFirstMailbox(page, { __withJunk: true, __secondFolderDelay: 1500, __listDelay: { Junk: 1000, Posteingang: 600 } });
  const rows = page.getByTestId('mail-envelope');
  await page.getByTestId('mail-folder').filter({ hasText: 'Junk' }).click();
  await accountChooser(page).click();
  await page.getByRole('option', { name: 'Privat', exact: true }).click();
  await expect(accountChooser(page)).toContainText('Privat');
  // Watched from here on: a row that comes and goes again is gone again by
  // the time an assertion that waits has looked.
  await page.evaluate(() => {
    const view = document.querySelector('[data-testid="mail-view"]')!;
    (window as any).__sawJunkList = false;
    new MutationObserver(() => {
      const shown = [...view.querySelectorAll('[data-testid="mail-envelope"]')].some((row) => row.textContent?.includes('Sie haben gewonnen'));
      if (shown) (window as any).__sawJunkList = true;
    }).observe(view, { childList: true, subtree: true, characterData: true });
  });

  // The junk folder's answer is in …
  await expect
    .poll(() => page.evaluate(() => ((window as any).__listAnswered ?? []).some((a: any) => a.mailbox === 'Junk')))
    .toBe(true);
  // … the second mailbox's own list follows once its folders are in …
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/, { timeout: 10000 });
  await expect(rows).toHaveCount(2);
  // … and nothing of the junk folder stood under it on the way.
  expect(await page.evaluate(() => (window as any).__sawJunkList)).toBe(false);
  await expect(rows.filter({ hasText: 'Sie haben gewonnen' })).toHaveCount(0);
});

test('all inboxes: the list of the mailbox a row leads away from does not land under the next one', async ({ page }) => {
  // The same, reached by the arrow keys: a row of the first mailbox opens and
  // reads that mailbox's inbox behind the merged list; one step down is a row
  // of the second, whose folders are still on their way — and the first
  // inbox's list fails on its way back. Its error came in under the second
  // mailbox: in place of the merged list, and once that was off, over the
  // second mailbox's own folder until its list came.
  await openSecondMailbox(page);
  await showAllInboxes(page);
  await page.evaluate(() => Object.assign(window as any, { __listDelay: { INBOX: 3000 }, __failFolder: 'INBOX', __secondFolderDelay: 5000 }));
  const before = await page.evaluate(() => ({
    lists: ((window as any).__envCalls ?? []).length,
    answers: ((window as any).__listAnswered ?? []).length,
  }));
  await page.evaluate(() => {
    const view = document.querySelector('[data-testid="mail-view"]')!;
    (window as any).__sawListError = false;
    new MutationObserver(() => {
      if (view.querySelector('.pv-mail-hint--error')) (window as any).__sawListError = true;
    }).observe(view, { childList: true, subtree: true, characterData: true });
  });
  const answered = (mailbox: string) =>
    page.evaluate(([n, box]) => ((window as any).__listAnswered ?? []).slice(n as number).some((a: any) => a.mailbox === box), [before.answers, mailbox] as const);

  await rowOf(page, 'Arbeit').click();
  // The first mailbox's inbox is being read …
  await expect
    .poll(() => page.evaluate((n) => ((window as any).__envCalls ?? []).slice(n).some((c: any) => c.mailbox === 'INBOX'), before.lists), { intervals: [50] })
    .toBe(true);
  // … when the next row, the second mailbox's, is opened.
  await page.keyboard.press('ArrowDown');
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  // The first inbox's list has failed by now, and the merged list stands …
  await expect.poll(() => answered('INBOX')).toBe(true);
  await twoFrames(page);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  // … and off, before the second mailbox's own list has come, nothing of the
  // first stands there either.
  await page.getByTestId('mail-all-inboxes').click();
  await expect.poll(() => answered('Posteingang'), { timeout: 10000 }).toBe(true);
  await twoFrames(page);
  expect(await page.evaluate(() => (window as any).__sawListError)).toBe(false);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.locator('[data-testid="mail-envelope"].on')).toHaveCount(1);
});

test('all inboxes: back in a mailbox whose folders are asked for again, Move, Spam and Delete wait for them', async ({ page }) => {
  // A row of the first mailbox, one step to the second and back before the
  // second has answered: the folders of the first are asked for anew, and
  // until they are in, the list of a moment ago is not theirs to stand in for
  // — with an empty folder list, Delete found no trash folder and Spam offered
  // to create a junk folder on the server.
  await openFirstMailbox(page);
  await showAllInboxes(page);
  await page.evaluate(() => { (window as any).__secondFolderDelay = 4000; });
  await rowOf(page, 'Arbeit').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.getByTestId('mail-delete')).toBeEnabled();

  await page.keyboard.press('ArrowDown');
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  await page.evaluate(() => { (window as any).__firstFolderDelay = 4000; });
  await page.keyboard.press('ArrowUp');
  await expect(rowOf(page, 'Arbeit')).toHaveClass(OPEN_ROW);
  await expect(accountChooser(page)).toContainText('Arbeit');
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  for (const id of ['mail-move', 'mail-junk', 'mail-delete']) await expect(page.getByTestId(id)).toBeDisabled();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  await expect(page.locator('.pv-modal-footer')).toHaveCount(0);
  await expect(page.locator('.pv-toast')).toHaveCount(0);

  await expect(page.getByTestId('mail-folders')).toContainText('Trash', { timeout: 10000 });
  for (const id of ['mail-move', 'mail-junk', 'mail-delete']) await expect(page.getByTestId(id)).toBeEnabled();
  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toEqual({ user: 'marco@example.org', mailbox: 'INBOX', uid: 2, target: 'Trash' });
});

test('all inboxes: the open message keeps its row when the merged list is turned off and on', async ({ page }) => {
  // The merged list names a row by its address, a folder by its number.
  // Turned off with a message open, the folder had no row for it: none marked,
  // the read button saying the opposite of the truth, and the reading time
  // running out again after every write. The id changes form with the list.
  await openFirstMailbox(page);
  await showAllInboxes(page);
  const allInboxes = page.getByTestId('mail-all-inboxes');
  const openRows = page.locator('[data-testid="mail-envelope"].on');
  const seenWrites = () => page.evaluate(() => ((window as any).__seenCalls ?? []).length);
  const base = await seenWrites();
  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect(page.getByTestId('mail-folders')).toContainText('Posteingang');

  // Off: the second mailbox's inbox, with the message's row marked …
  await allInboxes.click();
  await expect(allInboxes).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  await expect(openRows).toHaveCount(1);
  await expect(openRows).toContainText('Rechnung Q3');
  // … read once — after the reading time, in the merged list or in the
  // folder, whichever it ran out in — and the bar says so.
  await expect.poll(seenWrites, { timeout: 8000 }).toBe(base + 1);
  expect(await page.evaluate(() => (window as any).__seenCalls.at(-1))).toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2 });
  await expect(page.getByTestId('mail-mark-seen')).toHaveAttribute('aria-label', /unread|ungelesen/i);
  // A loop would write again a reading time later.
  await page.waitForTimeout(4000);
  expect(await seenWrites()).toBe(base + 1);

  // On again: the merged row is the open one.
  await allInboxes.click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  await expect(rowOf(page, 'Privat')).toHaveClass(OPEN_ROW);
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
});

test('all inboxes: the folder a row leads into does not stand in for the merged list, nor does its error', async ({ page }) => {
  // Opening a row of another mailbox reads that mailbox's folder behind the
  // merged list. When that read failed, its error took the merged list's place.
  await openFirstMailbox(page);
  await showAllInboxes(page);
  await page.evaluate(() => { (window as any).__failFolder = 'Posteingang'; });
  const before = await page.evaluate(() => ((window as any).__listAnswered ?? []).length);
  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect
    .poll(() => page.evaluate((n) => ((window as any).__listAnswered ?? []).slice(n).some((a: any) => a.mailbox === 'Posteingang'), before))
    .toBe(true);
  await twoFrames(page);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  await expect(page.getByTestId('mail-list').locator('.pv-mail-hint--error')).toHaveCount(0);
  // Off, the folder's own error stands where it belongs.
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-list').locator('.pv-mail-hint--error')).toContainText('connection reset');
});

test('all inboxes: off before the folders of the mailbox a row led into are in, the list makes no claim yet', async ({ page }) => {
  // The folder's list waits for its account's folders; until they are in,
  // "No messages." would be a claim about a list nobody has read.
  await openFirstMailbox(page);
  await showAllInboxes(page);
  await page.evaluate(() => { (window as any).__secondFolderDelay = 3000; });
  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await page.evaluate(() => {
    const list = document.querySelector('[data-testid="mail-list"]')!;
    (window as any).__saidNoMessages = false;
    new MutationObserver(() => {
      if (/No messages\.|Keine Nachrichten\./.test(list.textContent ?? '')) (window as any).__saidNoMessages = true;
    }).observe(list, { childList: true, subtree: true, characterData: true });
  });
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2, { timeout: 10000 });
  expect(await page.evaluate(() => (window as any).__saidNoMessages)).toBe(false);
});

test('all inboxes: turning the merged list on and off turns away a flagged list on its way', async ({ page }) => {
  // The flagged list asks ONE folder. The merged list dropped its rows but not
  // its answer still on the way: it came in after the merged list was off
  // again, and the folder showed only its starred mail with the filter off.
  await openFirstMailbox(page);
  const rows = page.getByTestId('mail-envelope');
  const flagged = page.getByTestId('mail-filter-flagged');
  const allInboxes = page.getByTestId('mail-all-inboxes');
  await expect(rows).toHaveCount(2);
  await page.evaluate(() => { (window as any).__slowFlagged = 5000; });

  await flagged.click();
  await allInboxes.click();
  await expect(rows).toHaveCount(4);
  await allInboxes.click();
  await expect(allInboxes).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => (window as any).__flaggedAnswered ?? 0), 'the flagged list was still on its way').toBe(0);
  await expect.poll(() => page.evaluate(() => (window as any).__flaggedAnswered ?? 0), { timeout: 10000 }).toBe(1);
  await twoFrames(page);
  await expect(flagged).toHaveAttribute('aria-pressed', 'false');
  await expect(rows).toHaveCount(2);
});

test('conversations: the reading time does not mark a reply from Sent read in the folder the conversation stands in', async ({ page }) => {
  // A reply of yours, read along from Sent and opened where the conversation
  // stands, is not in the folder's list. Its read state was looked up there,
  // found nowhere and taken as unread: after the reading time the view marked
  // it read under its number in the OPEN folder — refused here, because that
  // folder has no message with this number; another message where it has one —
  // and again after every write.
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-thread-row').first().click();
  const fromSent = page.getByTestId('mail-thread-message').filter({ has: page.getByTestId('mail-thread-folder') });
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  // A reading time and a half later: nothing was marked, nothing refused.
  await page.waitForTimeout(4500);
  expect(await page.evaluate(() => (window as any).__seenCalls ?? [])).toEqual([]);
  expect(await page.evaluate(() => (window as any).__bulkCalls ?? [])).toEqual([]);
  await expect(page.getByTestId('mail-bulk-report')).toHaveCount(0);
});

test('conversations: a reply from Sent with the number of an unread message of the open folder is not marked read there', async ({ page }) => {
  // IMAP numbers each folder on its own, so your reply in Sent can carry the
  // number of an unread message in the inbox. Opened where the conversation
  // stands, the reading time found that inbox row by the number, read its
  // state off it — unread — and marked the INBOX message read: another message.
  await page.addInitScript(() => { (window as any).__threadFixture = true; (window as any).__sentReplyUid = 3; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-thread-row').first().click();
  const fromSent = page.getByTestId('mail-thread-message').filter({ has: page.getByTestId('mail-thread-folder') });
  await expect(fromSent).toHaveCount(1);
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__fetchCalls.at(-1))).toEqual({ user: 'marco@example.org', mailbox: 'Sent', uid: 3 });
  // A reading time and a half later, nothing in the inbox was marked.
  await page.waitForTimeout(4500);
  expect(await page.evaluate(() => (window as any).__seenCalls ?? [])).toEqual([]);
});

/**
 * One number in two folders (plan P1).
 *
 * IMAP numbers each folder on its own: your reply in Sent can carry the number
 * of a message in the inbox (`__sentReplyUid = 3` gives it the number of the
 * inbox's unread "Re: Rechnung Q3"). With conversations on, both stand in one
 * thread. Every row is named by its address — account, folder, number — so
 * what is done to the one in Sent reaches Sent, and the one in the inbox stays
 * as it was; and the other way round. The reader's bar, the row menu and the
 * selection named the open message by its bare number and acted in the folder
 * on screen: the inbox's message was marked, starred, moved or reported.
 */
async function openSharedNumberThread(page: any, knobs: Record<string, unknown> = {}) {
  await page.addInitScript((given: Record<string, unknown>) => {
    (window as any).__threadFixture = true;
    (window as any).__sentReplyUid = 3;
    Object.assign(window, given);
  }, knobs);
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-thread-row').first().click();
  const fromSent = page.getByTestId('mail-thread-message').filter({ has: page.getByTestId('mail-thread-folder') });
  // The inbox's "Re: Rechnung Q3" — number 3 there, unread; the newest of the thread.
  const inboxReply = page.getByTestId('mail-thread-message').filter({ hasNot: page.getByTestId('mail-thread-folder') }).last();
  await expect(fromSent).toHaveCount(1);
  await expect(inboxReply).not.toHaveClass(/(^|\s)read(\s|$)/);
  return { fromSent, inboxReply };
}

const lastBulk = (page: any) => page.evaluate(() => ((window as any).__bulkCalls ?? []).at(-1) ?? null);

test('one number in two folders: read, star and delete on the reply in Sent reach Sent, and leave the inbox message alone', async ({ page }) => {
  const { fromSent, inboxReply } = await openSharedNumberThread(page);
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__fetchCalls.at(-1))).toEqual({ user: 'marco@example.org', mailbox: 'Sent', uid: 3 });
  // Its row is the open one, and only it: the inbox's number 3 is another row.
  await expect(page.locator('[data-testid="mail-thread-message"].on')).toHaveCount(1);
  await expect(fromSent).toHaveClass(OPEN_ROW);

  // The reply is read, so the bar offers "unread" — read off ITS row, not the
  // inbox's unread number 3.
  const seen = page.getByTestId('mail-mark-seen');
  await expect(seen).toHaveAttribute('aria-label', /unread|ungelesen/i);
  await seen.click();
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'Sent', uids: [3], action: { kind: 'seen', value: false } });

  await page.getByTestId('mail-flag').click();
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'Sent', uids: [3], action: { kind: 'flagged', value: true } });
  expect((await page.evaluate(() => (window as any).__bulkCalls)).every((c: any) => c.mailbox === 'Sent')).toBe(true);

  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'Sent', uids: [3], action: { kind: 'move', target: 'Trash' } });
  // The reply has left the conversation; the inbox message with the same
  // number is still there, unread, and nothing was asked of the inbox.
  await expect(fromSent).toHaveCount(0);
  await expect(inboxReply).toBeVisible();
  await expect(inboxReply).not.toHaveClass(/(^|\s)read(\s|$)/);
  expect((await page.evaluate(() => (window as any).__bulkCalls)).filter((c: any) => c.mailbox === 'INBOX')).toEqual([]);
});

test('one number in two folders: the inbox message is acted on in the inbox, and the reply in Sent stays', async ({ page }) => {
  const { fromSent, inboxReply } = await openSharedNumberThread(page);
  await inboxReply.click({ button: 'right' });
  await page.getByTestId('mail-ctx-read').click();
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'INBOX', uids: [3], action: { kind: 'seen', value: true } });
  await inboxReply.click({ button: 'right' });
  await page.getByTestId('mail-ctx-move').click();
  await page.getByRole('menuitem', { name: /Entwürfe/ }).click();
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'INBOX', uids: [3], action: { kind: 'move' } });
  await expect(fromSent).toHaveCount(1);
  expect((await page.evaluate(() => (window as any).__bulkCalls)).filter((c: any) => c.mailbox === 'Sent')).toEqual([]);
});

test('one number in two folders: Move from the bar and Spam take the reply out of Sent', async ({ page }) => {
  const { fromSent } = await openSharedNumberThread(page, { __withJunk: true });
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  await page.getByTestId('mail-junk').click();
  await expect.poll(() => page.evaluate(() => (window as any).__moved ?? null)).toEqual({ user: 'marco@example.org', mailbox: 'Sent', uid: 3, target: 'Junk' });
  expect(await page.evaluate(() => (window as any).__junk)).toEqual([{ mailbox: 'Sent', uid: 3, junk: true }]);
});

test('one number in two folders: Move from the reader moves the reply out of Sent', async ({ page }) => {
  const { fromSent } = await openSharedNumberThread(page);
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  await page.getByTestId('mail-move').click();
  // Sent is where it lies — not offered; the inbox is.
  await expect(page.getByRole('menuitem', { name: /^Sent$/ })).toHaveCount(0);
  await page.getByRole('menuitem', { name: /^INBOX$/ }).click();
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'Sent', uids: [3], action: { kind: 'move', target: 'INBOX' } });
});

test('a conversation in the trash: Delete on your reply from Sent moves it to the trash, it is not deleted for good', async ({ page }) => {
  // In the trash, Delete removes for good — what lies in the trash. Your reply
  // read along from Sent does not: it was offered "Delete permanently" and
  // deleted at its address in Sent, past the trash (open-items plan 3.137 no. 1).
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.locator('[data-testid="mail-folder"][data-tip="Trash"]').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Trash/);
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-thread-row').first().click();
  const fromSent = page.getByTestId('mail-thread-message').filter({ has: page.getByTestId('mail-thread-folder') });
  await fromSent.click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  await expect(page.getByTestId('mail-delete')).toHaveAttribute('aria-label', /^(Delete|Löschen)$/);
  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect.poll(() => lastBulk(page)).toMatchObject({ mailbox: 'Sent', uids: [91], action: { kind: 'move', target: 'Trash' } });
  // A message that lies in the trash is still deleted for good from there.
  const inTrash = page.getByTestId('mail-thread-message').filter({ hasNot: page.getByTestId('mail-thread-folder') }).first();
  await inTrash.click();
  await expect(page.getByTestId('mail-delete')).toHaveAttribute('aria-label', /permanently|Endgültig/i);
});

test('all inboxes with conversations: picked rows are read where they lie, in each mailbox', async ({ page }) => {
  // The selection id put the OPEN account in front of a row's address — an
  // address inside an address. Marking read sent nothing and reported the
  // row as unconfirmed under the first mailbox (open-items plan 3.110 no. 1).
  await openFirstMailbox(page);
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-all-inboxes').click();
  const unread = page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' });
  await expect(unread).toHaveCount(2);
  await unread.nth(0).click({ modifiers: ['ControlOrMeta'] });
  await unread.nth(1).click({ modifiers: ['ControlOrMeta'] });
  await page.getByTestId('mail-bulk-read').click();
  await expect.poll(() => page.evaluate(() => ((window as any).__bulkCalls ?? []).map((c: any) => `${c.user}|${c.mailbox}|${c.uids.join(',')}`).sort()))
    .toEqual(['marco@example.org|INBOX|2', 'zweit@example.net|Posteingang|2']);
  await expect(page.getByTestId('mail-bulk-report')).toHaveCount(0);
});

test('all inboxes: a row put aside leaves the merged list and its own folder, and nothing else', async ({ page }) => {
  // Snoozing in the merged list noted the OPEN mailbox and the folder behind
  // the list, under the merged row's id: the row stayed, behind a notice that
  // it was put aside (open-items plan 3.137 no. 5).
  await openFirstMailbox(page, { __secondTrash: true });
  await showAllInboxes(page);
  await rowOf(page, 'Privat').click({ button: 'right' });
  await page.getByTestId('mail-ctx-snooze').click();
  await page.getByTestId('mail-snooze-laterToday').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(3);
  await expect(rowOf(page, 'Privat')).toHaveCount(0);
  await expect(rowOf(page, 'Arbeit')).toHaveCount(1);
  // In its own folder it is put aside too; the first mailbox's number 2 is not.
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' })).toHaveCount(1);
  await accountChooser(page).click();
  await page.getByRole('option', { name: 'Privat', exact: true }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(1);
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' })).toHaveCount(0);
});

test('all inboxes: Undo on the notice of a snooze brings the row back, in the merged list and in its own folder', async ({ page }) => {
  // Decision E17: snooze is offered in "All inboxes", put aside where the row
  // lies - and a snooze by mistake is taken back from its notice, as a move to
  // the trash is.
  await openFirstMailbox(page, { __secondTrash: true });
  await showAllInboxes(page);
  await rowOf(page, 'Privat').click({ button: 'right' });
  await page.getByTestId('mail-ctx-snooze').click();
  await page.getByTestId('mail-snooze-laterToday').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(3);
  await expect(page.getByTestId('mail-filter-snoozed')).toHaveCount(1);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('all-inboxes-snooze-notice.png') });
  await page.locator('.pv-toast').filter({ hasText: /Snoozed until|Zurückgestellt bis/ }).locator('.pv-toast-action').click();
  await expect(page.getByTestId('mail-envelope')).toHaveCount(4);
  await expect(rowOf(page, 'Privat')).toHaveCount(1);
  // Nothing is put aside any more: the way to the snoozed messages goes too.
  await expect(page.getByTestId('mail-filter-snoozed')).toHaveCount(0);
  // And in its own folder it is there.
  await page.getByTestId('mail-all-inboxes').click();
  await accountChooser(page).click();
  await page.getByRole('option', { name: 'Privat', exact: true }).click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Posteingang/);
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' })).toHaveCount(1);
});

test('a folder with no messages says so — again after another folder, and after a refresh', async ({ page }) => {
  // "No messages." waits for the list of the folder that is shown; once that
  // list is in, it must come, every time.
  await page.addInitScript(() => { (window as any).__emptyFolder = 'Trash'; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const rows = page.getByTestId('mail-envelope');
  const list = page.getByTestId('mail-list');
  const folder = (name: string) => page.locator(`[data-testid="mail-folder"][data-tip="${name}"]`);
  const empty = /No messages\.|Keine Nachrichten\./;
  await expect(rows).toHaveCount(2);

  await folder('Trash').click();
  await expect(list).toContainText(empty);
  await folder('INBOX').click();
  await expect(rows).toHaveCount(2);
  await expect(list).not.toContainText(empty);
  await folder('Trash').click();
  await expect(list).toContainText(empty);
  const read = await page.evaluate(() => ((window as any).__envCalls ?? []).length);
  await page.getByTestId('mail-refresh').click();
  await expect.poll(() => page.evaluate(() => ((window as any).__envCalls ?? []).length)).toBeGreaterThan(read);
  await twoFrames(page);
  await expect(list).toContainText(empty);
});

test('all inboxes: the line naming a mailbox it could not reach goes with the merged list', async ({ page }) => {
  // The merged list names a mailbox it could not reach. Left for a folder, that
  // line stood on over the folder's own list.
  await openFirstMailbox(page, { __failUser: 'zweit' });
  await page.getByTestId('mail-all-inboxes').click();
  await expect(page.getByTestId('mail-unified-error')).toHaveCount(1);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  await page.locator('[data-testid="mail-folder"][data-tip="Sent"]').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  await expect(page.getByTestId('mail-unified-error')).toHaveCount(0);
});

test('all inboxes: the line saying the merged list is being read goes with it', async ({ page }) => {
  // The merged list says it is being read. Left for a folder while it still
  // was, that line stood on over the folder's own list until the merged read
  // had ended.
  await openFirstMailbox(page, { __listDelay: { Posteingang: 8000 } });
  await page.getByTestId('mail-all-inboxes').click();
  const reading = page.locator('p.pv-mail-hint', { hasText: /Refreshing…|Aktualisiere…/ });
  await expect(reading).toBeVisible();
  await page.locator('[data-testid="mail-folder"][data-tip="Sent"]').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(2);
  // Well before the merged read ends.
  await expect(reading).toHaveCount(0, { timeout: 2000 });
});

test('all inboxes: the status bar names the merged list, and none of the counts of the folder behind it', async ({ page }) => {
  // The status bar names what is shown. With "All inboxes" on it went on
  // naming the folder behind the merged list, with that folder's counts — as
  // if they were the list's. (The phone's mailbox line shows no count there.)
  await openFirstMailbox(page);
  const bar = page.locator('footer[aria-label]');
  await expect(bar).toContainText(/· \d+ (messages|Nachrichten)/);
  await showAllInboxes(page);
  await expect(bar).toContainText(/All inboxes|Alle Posteingänge/);
  await expect(bar).not.toContainText(/· \d+ (messages|Nachrichten|unread|ungelesen)/);
});

test('all inboxes: rows picked in the merged list are let go when it is left for the folder behind it', async ({ page }) => {
  // Picked in the merged list, rows carry their addresses. Left by a click on
  // the folder that stood behind it — a click that shows no other folder, so
  // nothing else lets the pick go — "2 selected" stood over a folder in which
  // no row was marked, and the bar acted on the other mailbox's message.
  await openFirstMailbox(page);
  await showAllInboxes(page);
  const rows = page.getByTestId('mail-envelope');
  await rows.nth(0).click({ modifiers: ['ControlOrMeta'] });
  await rows.nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('mail-bulkbar')).toBeVisible();
  await page.locator('[data-testid="mail-folder"][data-tip="INBOX"]').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/INBOX/);
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId('mail-bulkbar')).toHaveCount(0);
});

test('conversations: Open in the menu of a message from Sent opens it in Sent, where the bar acts on it', async ({ page }) => {
  // The row menu names a message of a conversation by its address, as the
  // merged list does, and opens it where it lives: the view follows into Sent.
  // The reader used to close again on the way; and read where the conversation
  // stands instead, the bar acts in the inbox on a number from Sent.
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  await page.getByTestId('mail-thread-row').first().click();
  const fromSent = page.getByTestId('mail-thread-message').filter({ has: page.getByTestId('mail-thread-folder') });
  await expect(fromSent).toHaveCount(1);
  await watchReader(page);

  await fromSent.click({ button: 'right' });
  await page.getByTestId('mail-ctx-open').click();
  await expect(page.locator('.pv-mail-folder.on')).toHaveText(/Sent/);
  await expect(page.getByTestId('mail-subject')).toBeVisible();
  expect(await page.evaluate(() => (window as any).__fetchCalls.at(-1))).toEqual({ user: 'marco@example.org', mailbox: 'Sent', uid: 91 });
  // Its row in Sent is the open one, and the reader never closed on the way …
  const thread = page.getByTestId('mail-thread-row').filter({ hasText: 'Rechnung Q3' });
  if ((await thread.getAttribute('aria-expanded')) !== 'true') await thread.click();
  // In Sent it is a row of the folder on screen (no folder tag): your reply, by its sender.
  await expect(page.getByTestId('mail-thread-message').filter({ hasText: 'Marco' })).toHaveClass(OPEN_ROW);
  expect((await readerCount(page)).closed).toBe(0);
  // … and the bar acts on it there: the reply is read, so it offers "unread".
  const seen = page.getByTestId('mail-mark-seen');
  await expect(seen).toHaveAttribute('aria-label', /unread|ungelesen/i);
  await seen.click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__setSeen ?? null))
    .toEqual({ user: 'marco@example.org', mailbox: 'Sent', uid: 91, seen: false });
});

test("all inboxes: Move, Spam and Delete wait for the folders of the row's mailbox", async ({ page }) => {
  // Each of the three goes to a folder that every account names differently.
  // Until the second mailbox has said which folders it has, there is no trash
  // folder to name, and the folders of the first one are the wrong place to
  // look — the buttons wait, and so does the Delete key.
  await openFirstMailbox(page, { __secondTrash: true });
  await showAllInboxes(page);
  await page.evaluate(() => { (window as any).__secondFolderDelay = 4000; });
  await rowOf(page, 'Privat').click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  for (const id of ['mail-move', 'mail-junk', 'mail-delete']) await expect(page.getByTestId(id)).toBeDisabled();
  await page.keyboard.press('Delete');
  await page.waitForTimeout(300);
  await expect(page.locator('.pv-modal-footer')).toHaveCount(0);
  await expect(page.locator('.pv-toast')).toHaveCount(0);

  // The folders are in: the trash folder is the second mailbox's own.
  await expect(page.getByTestId('mail-folders')).toContainText('Papierkorb', { timeout: 10000 });
  for (const id of ['mail-move', 'mail-junk', 'mail-delete']) await expect(page.getByTestId(id)).toBeEnabled();
  await page.getByTestId('mail-delete').click();
  await confirmDelete(page);
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 2, target: 'Papierkorb' });
});

test('all inboxes: local rules act in the mailbox a row leads to with the folders of that mailbox', async ({ page }) => {
  // Opening a row of another mailbox reads that mailbox's folder behind the
  // merged list, and local rules run over what was read. A rule that deletes
  // needs the trash folder of the account it acts in — not the one of the
  // mailbox that was open a moment ago, and not "none" because the folder
  // list has not arrived yet.
  await openFirstMailbox(page, { __secondTrash: true });
  await showAllInboxes(page);
  // The rule is made after the first mailbox was read: it has seen none of this.
  await page.evaluate(() => {
    (window as any).__moved = undefined;
    (window as any).__mailRules = [
      { id: 'r1', name: 'Newsletter', enabled: true, match: 'all', conditions: [{ field: 'subject', op: 'contains', value: 'Newsletter' }], actions: [{ kind: 'trash' }] },
    ];
  });

  await rowOf(page, 'Privat').click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__moved ?? null))
    .toEqual({ user: 'zweit@example.net', mailbox: 'Posteingang', uid: 1, target: 'Papierkorb' });
});

test('signature: the field fills the settings row and is draggable in height only', async ({ page }) => {
  // Reported twice (2026-07-30): the box stayed at its content width. The
  // control column of a settings row is a centring flex row, so a control that
  // does not set its own width shrinks — measured here rather than eyeballed.
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-open-sync-settings', { detail: { area: 'mail' } })));
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.locator('.pv-navlink', { hasText: /^(E-Mail|Email)$/ }).click();
  // Sender and signature live on the mail page of the mailbox's account (plan "Verbinden", V3).
  await page.getByTestId('mail-account-settings-m1').click();
  const editor = page.locator('.pv-mail-cmpeditor').first();
  await expect(editor).toBeVisible();

  // As wide as the row's content box — measured, because "looks full width"
  // was wrong twice.
  const w = await editor.evaluate((el) => {
    const row = el.closest('.pv-setrow') as HTMLElement;
    const cs = getComputedStyle(row);
    return {
      editor: el.getBoundingClientRect().width,
      content: row.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    };
  });
  expect(Math.round(w.editor)).toBe(Math.round(w.content));

  // A height grip, never a width one — sideways would leave the column.
  expect(await editor.evaluate((el) => getComputedStyle(el).resize)).toBe('vertical');

  // The "/" menu must not be clipped by that box (reported 2026-07-30). A
  // clipped element still reports its full rect, so the mechanism is what gets
  // pinned: positioned against the viewport, and inside it.
  await editor.locator('.cm-content').click();
  await page.keyboard.type('/');
  const menu = page.getByTestId('compose-slash-menu');
  await expect(menu).toBeVisible();
  expect(await menu.evaluate((el) => getComputedStyle(el).position)).toBe('fixed');
  const fits = await menu.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  });
  expect(fits).toBe(true);
});

test('conversations: a modifier-click still selects, and each message keeps its own folder', async ({ page }) => {
  // Turning conversations on took multi-select away — the rows there are
  // threads, and only the flat rows carried the modifier click (reported live
  // 2026-07-30). A thread spans folders, so a selected message has to keep its
  // origin or a Sent reply gets marked in INBOX.
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  const thread = page.getByTestId('mail-thread-row').first();
  await expect(thread).toBeVisible();

  // The whole conversation in one modifier-click: three messages, not one row.
  await thread.click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('mail-bulkbar')).toContainText('3');
  await expect(thread).toHaveAttribute('aria-selected', 'true');
  // ...and it did not unfold: the modifier means "pick", not "open".
  await expect(thread).toHaveAttribute('aria-expanded', 'false');

  // Marking them read reaches the folder each message actually lives in.
  await page.getByTestId('mail-bulk-read').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).__seenBoxes ?? []))
    .toEqual(expect.arrayContaining(['INBOX', 'Sent']));

  // A single message inside the thread can be picked on its own.
  await thread.click();
  await page.getByTestId('mail-thread-message').nth(1).click({ modifiers: ['ControlOrMeta'] });
  await expect(page.getByTestId('mail-bulkbar')).toContainText('1');
});

test('conversations group a thread across two folders and remember the switch', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await expect(page.getByTestId('mail-envelope').first()).toBeVisible();

  // Off by default: today's flat list, one row per message.
  await expect(page.getByTestId('mail-thread-row')).toHaveCount(0);
  await expect(page.getByTestId('mail-envelope')).toHaveCount(3);
  // The stray Sent reply is not part of this folder in either mode.
  await expect(page.getByText('Rechnung 2019')).toHaveCount(0);

  await page.getByTestId('mail-filter-threads').click();

  // One row now stands for the conversation, and its count includes the reply
  // that lives in Sent — the whole point of reading that folder along.
  const thread = page.getByTestId('mail-thread-row').first();
  await expect(thread).toBeVisible();
  await expect(page.getByTestId('mail-thread-count').first()).toHaveText('3');
  // ...and the Sent message that belongs to NO thread on screen stays out: the
  // read-along folder completes conversations, it never adds rows to this one
  // (report 2026-07-30). One conversation, and the newsletter as a plain row.
  await expect(page.getByTestId('mail-thread-row')).toHaveCount(1);
  await expect(page.getByText('Rechnung 2019')).toHaveCount(0);
  await expect(thread).toContainText('Rechnung Q3');
  // Both sides of the exchange are named, oldest first.
  await expect(thread).toContainText('Anna Beispiel');
  await expect(thread).toContainText('Marco');

  // Unfolded, every message says where it lives when that is not this folder.
  await thread.click();
  await expect(page.getByTestId('mail-thread-message')).toHaveCount(3);
  await expect(page.getByTestId('mail-thread-folder')).toHaveText('Sent');

  // Opening a message of the thread fetches it against ITS folder: an IMAP uid
  // is folder-local, so the wrong mailbox would open the wrong message.
  await page.getByTestId('mail-thread-message').nth(1).click();
  await expect(page.getByTestId('mail-subject')).toBeVisible();

  // The switch is remembered per vault: still on after a reload.
  await page.reload();
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-thread-row').first()).toBeVisible();
  await expect(page.getByTestId('mail-filter-threads')).toHaveAttribute('aria-pressed', 'true');
});


test('spam: the keyword goes first, the move follows, and the message says which of the two happened', async ({ page }) => {
  // Two things happen and only one is guaranteed to mean anything. The order is
  // not cosmetic: after the move the message carries a NEW uid in the target
  // mailbox, so marking afterwards would mark nothing.
  await page.addInitScript(() => { (window as any).__withJunk = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();

  await expect(page.getByTestId('mail-junk')).toHaveAttribute('aria-label', 'Spam');
  await page.getByTestId('mail-junk').click();

  await expect.poll(async () => await page.evaluate(() => (window as any).__junk ?? [])).toHaveLength(1);
  const junk = await page.evaluate(() => (window as any).__junk[0]);
  expect(junk).toMatchObject({ mailbox: 'INBOX', junk: true });
  const moved = await page.evaluate(() => (window as any).__moved);
  expect(moved).toMatchObject({ mailbox: 'INBOX', target: 'Junk' });
  // The keyword stuck here, so the confirmation may say so.
  await expect(page.locator('.pv-toast').last()).toContainText('as spam');
});

test('spam: a server that refuses the keyword still gets the message moved, and is not called trained', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__withJunk = true; (window as any).__refuseJunkFlag = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await page.getByTestId('mail-junk').click();

  // Moved anyway — the keyword is decoration, the move is the action.
  await expect.poll(async () => await page.evaluate(() => (window as any).__moved ?? null)).toMatchObject({ target: 'Junk' });
  await expect(page.locator('.pv-toast').last()).toContainText('Moved');
  await expect(page.locator('.pv-toast').last()).toContainText('no spam marking');
});

test('spam: without a junk folder Plainva offers to create one instead of inventing a name', async ({ page }) => {
  await openVault(page); // this account has no junk folder
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await page.getByTestId('mail-junk').click();

  const dialog = page.locator('.pv-overlay--dialog');
  await expect(dialog).toContainText('spam folder');
  // The honest sentence belongs where the decision is made, not in a footnote.
  await expect(dialog).toContainText('does not necessarily train the filter');
  await dialog.locator('.pv-btn--primary, .pv-btn--danger').first().click();

  await expect.poll(async () => await page.evaluate(() => (window as any).__createdMailbox ?? null)).toBe('Junk');
  await expect.poll(async () => await page.evaluate(() => (window as any).__moved ?? null)).toMatchObject({ target: 'Junk' });
});

test('out-of-office: offered only where it survives the machine being switched off', async ({ page }) => {
  // A plain IMAP mailbox has no server-side auto-reply. A switch here would be
  // a promise that breaks the moment the lid closes, so there is none — and the
  // card says why instead of staying silent.
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();

  await expect(dlg.getByTestId('vacation-unsupported')).toBeVisible();
  await expect(dlg.getByTestId('vacation-unsupported')).toContainText(/server-side|serverseitige/i);
  await expect(dlg.getByTestId('vacation-enabled')).toHaveCount(0);
});

test('out-of-office: with a Sieve server the form appears and names where the notice lives', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__mailAccountsOverride = [
      {
        id: 'm1',
        label: 'marco@example.org',
        host: 'imap.example.org',
        port: 993,
        user: 'marco@example.org',
        sieveHost: 'sieve.example.org',
      },
    ];
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();

  await expect(dlg.getByTestId('vacation-enabled')).toBeVisible();
  await expect(dlg.getByTestId('vacation-message')).toBeVisible();
  // The sentence that makes the feature honest: it keeps answering without us —
  // one state line since the settings plan of 2026-10-29 (B3) …
  const where = dlg.getByTestId('vacation-where');
  await expect(where).toContainText(/Plainva is closed|Plainva geschlossen/i);
  // … and WHICH server, and that it never claims the whole script, behind its info.
  await dlg.getByRole('button', { name: /^(Mehr zu Abwesenheitsnotiz|More about Out-of-office notice)$/ }).click();
  const info = dlg.locator('.pv-infotip-panel');
  await expect(info).toContainText('sieve.example.org');
  await expect(info).toContainText(/hand-written|von Hand/i);
  await expect(info).not.toContainText('{{');
  await page.keyboard.press('Escape');
});

test('rules: a local rule files a fetched message, and the card says what "local" means', async ({ page }) => {
  // The honest label is the point: a rule that only runs while Plainva is open
  // must say so, or someone relies on a filter that is not running while their
  // laptop is shut.
  await page.addInitScript(() => {
    (window as any).__withJunk = true;
    (window as any).__mailRules = [
      {
        id: 'r1',
        name: 'Newsletter',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'subject', op: 'contains', value: 'Rechnung' }],
        actions: [{ kind: 'moveTo', mailbox: 'Junk' }],
      },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();

  // The rule acted on what was fetched — the matching row left the folder.
  await expect.poll(async () => await page.evaluate(() => (window as any).__moved ?? null)).toMatchObject({ target: 'Junk' });
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' })).toHaveCount(0);

  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();
  const where = dlg.getByTestId('rules-where');
  await expect(where).toContainText(/only while Plainva is open|solange Plainva offen/i);
  await expect(where).toContainText(/fetched|abgerufen/i);
  await expect(where).not.toContainText('{{');
});

test('rules: a rule that reads the body says it cannot run from the overview', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__mailRules = [
      { id: 'r1', name: 'Body', enabled: true, match: 'all', conditions: [{ field: 'body', op: 'contains', value: 'x' }], actions: [{ kind: 'flag' }] },
    ];
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();
  await expect(dlg.getByTestId('rules-body-note')).toContainText(/open the message|öffnest/i);
});

test('rules: storing them with the provider writes the rule AND keeps a hand-written script', async ({ page }) => {
  // Two things have to survive one upload: what the user wrote by hand, and
  // the out-of-office notice that shares Plainva's section. Composing either
  // half on its own would delete the other.
  await page.addInitScript(() => {
    (window as any).__withJunk = true;
    (window as any).__sieveScript = 'require ["fileinto"];\nif header :contains "from" "chef" { fileinto "Wichtig"; }\n';
    (window as any).__mailAccountsOverride = [
      { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org', sieveHost: 'sieve.mailbox.org' },
    ];
    (window as any).__mailRules = [
      {
        id: 'r1',
        name: 'Newsletter',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'from', op: 'contains', value: 'newsletter@' }],
        actions: [{ kind: 'moveTo', mailbox: 'Lesen' }],
      },
    ];
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();

  // With a Sieve server the state line says the rules run here until they are
  // stored there; the info says they then outlive a closed Plainva — and on
  // WHICH server, or "runs on the server" would not be believable.
  await expect(dlg.getByTestId('rules-where')).toContainText(/store the rules|beim Anbieter hinterlegst/i);
  await dlg.getByRole('button', { name: /^(Mehr zu Regeln|More about Rules)$/ }).click();
  await expect(dlg.locator('.pv-infotip-panel')).toContainText(/Plainva is closed|Plainva geschlossen/i);
  await expect(dlg.locator('.pv-infotip-panel')).toContainText('sieve.mailbox.org');
  await page.keyboard.press('Escape');

  await dlg.getByTestId('rules-publish').click();
  const put = await expect
    .poll(() => page.evaluate(() => (window as any).__sievePut ?? null))
    .not.toBeNull()
    .then(() => page.evaluate(() => (window as any).__sievePut as { name: string; body: string }));

  expect(put.name).toBe('plainva');
  expect(put.body).toContain('newsletter@');
  // The user's own rule is still there, byte for byte.
  expect(put.body).toContain('if header :contains "from" "chef" { fileinto "Wichtig"; }');
  // require comes once, before anything else.
  expect(put.body.match(/^require .*$/gm)).toHaveLength(2); // theirs, and Plainva's inside its section
});

test('rules: one the server cannot express stays local and is named', async ({ page }) => {
  // Uploading it would make the server reject the script as a WHOLE — taking
  // the out-of-office notice down with the rule that caused it.
  await page.addInitScript(() => {
    (window as any).__sieveCaps = ['fileinto'];
    (window as any).__mailAccountsOverride = [
      { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org', sieveHost: 'sieve.example.org' },
    ];
    (window as any).__mailRules = [
      { id: 'r1', name: 'Text', enabled: true, match: 'all', conditions: [{ field: 'body', op: 'contains', value: 'Rechnung' }], actions: [{ kind: 'flag' }] },
    ];
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();

  await dlg.getByTestId('rules-publish').click();
  await expect(dlg.getByTestId('rules-skipped')).toContainText(/stay local|bleiben lokal/i);
  const put = await page.evaluate(() => (window as any).__sievePut as { body: string });
  expect(put.body).not.toContain('body :text');
});

test('rules: a Microsoft mailbox is offered the server-side path and says so', async ({ page }) => {
  // What this test can honestly assert is the visible part: the card offers
  // storing with the provider and names Microsoft. The request itself goes
  // through the Tauri HTTP plugin, and a fake faithful enough to carry an OAuth
  // refresh plus three Graph calls would be a fake whose fidelity nothing here
  // can check — a green test on a wrong fake is worse than none. The
  // translation is pinned by unit tests; the round trip needs a real account.
  await page.addInitScript(() => {
    (window as any).__mailAccountsOverride = [
      { id: 'ms', kind: 'microsoft', label: 'marco@outlook.com', host: '', port: 0, user: 'marco@outlook.com' },
    ];
    (window as any).__mailRules = [
      {
        id: 'r1',
        name: 'Newsletter',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'from', op: 'contains', value: 'newsletter@' }],
        actions: [{ kind: 'moveTo', mailbox: 'Lesen' }],
      },
    ];
  });
  await openVault(page);
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();

  await expect(dlg.getByTestId('rules-where')).toContainText(/Plainva is closed|Plainva geschlossen/i);
  // It never claims to own the mailbox's other rules — said behind the info.
  await dlg.getByRole('button', { name: /^(Mehr zu Regeln|More about Rules)$/ }).click();
  await expect(dlg.locator('.pv-infotip-panel')).toContainText(/created itself|selbst angelegt/i);
  await page.keyboard.press('Escape');
  await expect(dlg.getByTestId('rules-publish')).toBeVisible();
});

test('rules: filing as a note runs on a fetched message, and twice gives one note', async ({ page }) => {
  // The action no mail program has. It writes into the VAULT, so it can only
  // run where Plainva is — and running it twice must not leave two notes.
  await page.addInitScript(() => {
    (window as any).__mailRules = [
      {
        id: 'r1',
        name: 'Rechnungen ablegen',
        enabled: true,
        match: 'all',
        conditions: [{ field: 'subject', op: 'contains', value: 'Rechnung' }],
        actions: [{ kind: 'capture' }],
      },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();

  const noteCount = () =>
    page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => p.startsWith('/test-vault/Mail/') && p.endsWith('.md')).length);

  await expect.poll(noteCount).toBe(1);
  // The message stays where it is: filing a copy is not a move.
  await expect(page.getByTestId('mail-envelope').filter({ hasText: 'Rechnung Q3' })).toHaveCount(1);

  // Coming back to the folder runs the rules again over the same message.
  await page.evaluate(() => ((window as any).__seenReset = true));
  await page.reload();
  await page.getByTestId('ribbon-mail').click();
  await expect.poll(noteCount).toBe(1);

  // And the card says why this rule never reaches the provider.
  await page.keyboard.press('Control+,');
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await dlg.getByRole('button', { name: /^(E-Mail|Email)$/ }).click();
  await expect(dlg.getByTestId('rules-local-action')).toContainText(/only in Plainva|nur in Plainva/i);
});

test('mail list: a mailbox never signed in HERE offers the sign-in instead of a raw error', async ({ page }) => {
  // The situation that started the accounts plan: account metadata travels with
  // the settings sync, sign-ins deliberately never do. The list then failed with
  // `missing mail credentials` in red text, and the one control that fixes it
  // lived in the settings — the surface the user is not on.
  await page.addInitScript(() => {
    (window as any).__noMailPassword = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  // Named, and with the fix attached.
  const offer = page.getByTestId('mail-signin-offer');
  await expect(offer).toBeVisible();
  await expect(page.getByText(/ist auf diesem Gerät nicht angemeldet|is not signed in on this device/i)).toBeVisible();

  // The provider's own words survive — below the advice, not as the headline.
  await expect(page.getByTestId('mail-signin-reason')).toContainText('missing mail credentials');

  // And the button lands where the password can actually be typed: the mail
  // settings page, on the row that carries the field.
  await offer.click();
  const dlg = page.getByRole('dialog', { name: /Einstellungen|Settings/ });
  await expect(dlg.getByTestId('mail-signin-open')).toBeVisible();
});

test('mail list: an unreachable server keeps its own message — no sign-in offer', async ({ page }) => {
  // The counter-proof of the rule above: a credential IS present, so the failure
  // is not a sign-in problem. Dressing every error up as "not signed in" would
  // send the user to type a password that was never the issue.
  await page.addInitScript(() => {
    (window as any).__listFails = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();

  await expect(page.getByText(/connection refused/)).toBeVisible();
  await expect(page.getByTestId('mail-signin-offer')).toHaveCount(0);
});

test('multi-window P3: the composer pops out into its own window, losing nothing', async ({ page }) => {
  await openVault(page);
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-compose-mail', {
      detail: { subject: 'Quartalszahlen', markdown: 'Text' },
    }));
  });
  await expect(page.getByTestId('draft-form')).toBeVisible();

  // Typed, NOT confirmed with Enter: the state a writer is in the moment they
  // decide the floating window is too small.
  await page.getByTestId('draft-to').fill('anna@example.org');
  await page.getByTestId('draft-popout').click();

  // A compose window came up — and the floating one is gone, because two
  // composers on one draft would be two drafts.
  await expect
    .poll(async () => await page.evaluate(() => ((window as any).createdWindows || []).length), { timeout: 10_000 })
    .toBe(1);
  const created = await page.evaluate(() => (window as any).createdWindows[0]);
  expect(created.label).toMatch(/^compose-/);
  expect(created.url).toContain('win=compose');
  // NOT the content query an aux window carries: a draft is not vault content.
  expect(created.url).not.toContain('content=');
  await expect(page.getByTestId('draft-form')).toHaveCount(0);
});

/**
 * The vault does not leave the window over a changed draft without the
 * question (finding 2026-10-09).
 *
 * The composer floats beside the vault menu, and a draft belongs to the vault
 * it was written in — its mailboxes are that vault's. Switching to another
 * vault or closing this one tears down everything that stands on it, so both
 * took the message along without a word. They ask now, with the composer's own
 * question; "Cancel" leaves vault and composer as they are, and a composer
 * nobody wrote in is no reason to ask.
 */
test('switching or closing the vault asks before it takes a changed draft along, and only then', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__recentVaults = ['/test-vault', '/second-vault'];
    const fs = (window as any).mockFs;
    fs['/second-vault'] = { isDir: true };
    fs['/second-vault/.plainva'] = { isDir: true };
    fs['/second-vault/Zweite.md'] = '# Zweite';
  });
  await openVault(page);

  const form = page.getByTestId('draft-form');
  const question = page.locator('.pv-overlay--dialog');
  const answer = question.locator('.pv-modal-footer button');
  const vaultLine = (name: string) => page.getByRole('button', { name, exact: true });
  const vaultMenu = page.locator('.pv-menu');
  const compose = (subject: string) =>
    page.evaluate((s) => {
      window.dispatchEvent(new CustomEvent('plainva-compose-mail', { detail: { subject: s, markdown: '', to: 'anna@example.org' } }));
    }, subject);
  /** Opens the vault line's menu and takes one of its entries. */
  const fromVaultMenu = async (current: string, entry: RegExp) => {
    await vaultLine(current).click();
    await vaultMenu.getByRole('menuitem', { name: entry }).click();
  };
  const SWITCH = /^(Vault wechseln|Switch Vault)$/;

  await compose('Angebot');
  await expect(form).toBeVisible();
  await page.getByTestId('draft-subject').fill('Angebot, zweite Fassung');

  // Another vault: the question comes first, and nothing has changed yet.
  await fromVaultMenu('test-vault', /second-vault/);
  await expect(question).toBeVisible();
  await expect(form).toBeVisible();
  await expect(vaultLine('test-vault')).toBeVisible();
  if (process.env.PLAINVA_EVIDENCE) {
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('vault-switch-discard-question.png') });
  }
  await answer.first().click();
  await expect(question).toHaveCount(0);
  await expect(vaultLine('test-vault')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Angebot, zweite Fassung');

  // Closing the vault ("Switch vault" leads back to the chooser): the same.
  await fromVaultMenu('test-vault', SWITCH);
  await expect(question).toBeVisible();
  await answer.first().click();
  await expect(question).toHaveCount(0);
  await expect(vaultLine('test-vault')).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Angebot, zweite Fassung');

  // "Discard" is the answer that lets the vault go, and the draft with it.
  await fromVaultMenu('test-vault', /second-vault/);
  await answer.last().click();
  await expect(vaultLine('second-vault')).toBeVisible({ timeout: 20000 });
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);

  // A composer nobody wrote in: the switch does not ask.
  await compose('Unberührt');
  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
  await fromVaultMenu('second-vault', /test-vault/);
  await expect(vaultLine('test-vault')).toBeVisible({ timeout: 20000 });
  await expect(question).toHaveCount(0);
  await expect(form).toHaveCount(0);

  // And no composer at all: closing the vault leads straight to the chooser.
  await fromVaultMenu('test-vault', SWITCH);
  await expect(page.getByRole('heading', { name: /Willkommen bei Plainva|Welcome to Plainva/ })).toBeVisible({ timeout: 20000 });
  await expect(question).toHaveCount(0);
});

/**
 * The composer outlives its vault being loaded again (finding 2026-10-09).
 *
 * The loading screen stands in place of the whole shell whenever the vault is
 * reloaded — "Rebuild the index", but also saved credentials (a changed
 * password, a different sync interval), locking or unlocking a workspace. The
 * composer was part of that shell and went with it, without a word; and unlike
 * a vault switch, most of these cannot be asked about first. So it does not
 * ask: it is hosted beside the shell, waits while the vault loads, and stands
 * there again with everything typed.
 */
test('the composer outlives the vault being loaded again: rebuilding the index, saved credentials', async ({ page }) => {
  await openVault(page);
  const form = page.getByTestId('draft-form');
  const question = page.locator('.pv-overlay--dialog');
  const tree = page.getByTestId('file-tree');
  /** Marks the shell that is on screen now: a rebuilt shell does not carry the mark. */
  const markShell = () => tree.evaluate((el) => el.setAttribute('data-shell-before', '1'));
  const shellBefore = page.locator('[data-shell-before]');

  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-compose-mail', { detail: { subject: 'Angebot', markdown: '', to: 'anna@example.org' } }));
  });
  await expect(form).toBeVisible();
  await page.getByTestId('draft-subject').fill('Bleibt stehen');

  // The palette is opened from the note, not from the composer's own field.
  await tree.getByText('Todo').first().click();
  await expect(page.locator('.cm-content').getByText('Some note content.').first()).toBeVisible();
  await page.locator('.cm-content').filter({ hasText: 'Some note content.' }).first().focus();
  await markShell();
  await page.keyboard.press('Control+p');
  const palette = page.getByTestId('command-palette');
  await expect(palette).toBeVisible();
  // The entry is triggered on the element, not by a pointer at its place: where
  // the composer overlaps the palette's list it lies in front of it and would
  // take the click. Which of the two is in front is not this test's question.
  await palette.getByRole('button', { name: /Index vollständig neu aufbauen|Rebuild the index from scratch/ }).dispatchEvent('click');

  // The shell was taken down and built again — that is what used to take the
  // composer along …
  await expect(page.getByText(/Index vollständig neu aufgebaut\.|Index rebuilt from scratch\./).first()).toBeVisible({ timeout: 20000 });
  await expect(shellBefore).toHaveCount(0);
  await expect(tree).toBeVisible();
  // … and the composer stands there with what was typed. Nobody was asked.
  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Bleibt stehen');
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
  await expect(question).toHaveCount(0);

  // The reload nobody thinks of as one: credentials were saved. It cannot be
  // asked about — they are saved by then — and loads the whole vault again.
  await markShell();
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-credentials-saved', { detail: { isNewConnection: false } }));
  });
  await expect(shellBefore).toHaveCount(0, { timeout: 20000 });
  await expect(tree.getByText('Todo').first()).toBeVisible({ timeout: 20000 });
  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Bleibt stehen');
  await expect(question).toHaveCount(0);

  // It is still the same draft: changed, so leaving it asks.
  await page.getByTestId('draft-close').click();
  await expect(question).toBeVisible();
  await question.locator('.pv-modal-footer button').last().click();
  await expect(form).toHaveCount(0);
});

/**
 * Leaving the composer (finding 2026-10-09).
 *
 * Escape, the close button and "Cancel" dropped whatever stood in the composer
 * without a word, while the phone asked. All three ask now — when the draft
 * was changed against what the composer opened with, and only then.
 *
 * "Only then" is half of the test: a reply opens with a recipient, a quoted
 * original and the account's signature, none of it written by anyone, and it
 * runs through the real editor, which hands a body back the moment the composer
 * signs it. A measure that takes any of that for typing asks on every reply —
 * the question would be answered without reading within a day.
 */
test('the composer asks before a changed draft is discarded, and only then', async ({ page }) => {
  await page.addInitScript(() => {
    // A mailbox that signs its mail.
    (window as any).__mailAccountsOverride = [
      { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org', smtpHost: 'smtp.example.org', smtpPort: 587, signature: 'Marco\nPlainva' },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');

  const form = page.getByTestId('draft-form');
  const question = page.locator('.pv-overlay--dialog');
  const answer = question.locator('.pv-modal-footer button');
  const reply = async () => {
    await page.getByTestId('mail-reply').click();
    await expect(form).toBeVisible();
    await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'anna@example.org' })).toBeVisible();
    // The signature has landed, above the quoted original.
    await expect(page.getByTestId('draft-body')).toContainText('Marco');
    await expect(page.getByTestId('draft-body')).toContainText('anbei die Rechnung.');
  };

  // Untouched: each of the three ways out closes it, and none of them asks.
  const waysOut = [
    () => page.keyboard.press('Escape'),
    () => page.getByTestId('draft-close').click(),
    () => page.getByTestId('draft-cancel').click(),
  ];
  for (const leave of waysOut) {
    await reply();
    await leave();
    await expect(form).toHaveCount(0);
    await expect(question).toHaveCount(0);
  }

  // Changed: the same three ask, and "Cancel" in the question leaves the
  // composer standing with what was typed.
  await reply();
  await page.getByTestId('draft-body').locator('.cm-content').click();
  await page.keyboard.type('Danke, passt!');
  for (const leave of waysOut) {
    await leave();
    await expect(question).toBeVisible();
    await expect(form).toBeVisible();
    if (process.env.PLAINVA_EVIDENCE) {
      // The dialog fades in; a picture taken at once shows it half there.
      await page.waitForTimeout(400);
      await page.screenshot({ path: test.info().outputPath('compose-discard-question.png') });
    }
    await answer.first().click();
    await expect(question).toHaveCount(0);
    await expect(form).toBeVisible();
    await expect(page.getByTestId('draft-body')).toContainText('Danke, passt!');
  }

  // Escape belongs to the question while it stands: it answers "Cancel"
  // instead of closing the composer underneath or asking a second time.
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId('draft-body')).toContainText('Danke, passt!');

  // And it belongs to what is open INSIDE the composer before it is the
  // composer's: the command menu closes, and nothing asks about the message.
  // The floating window used to take the key first — in the capture phase —
  // so this Escape closed the composer with everything in it.
  await page.getByTestId('draft-body').locator('.cm-content').click();
  await page.keyboard.type(' /');
  const commands = page.getByTestId('compose-slash-menu');
  await expect(commands).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(commands).toHaveCount(0);
  await expect(question).toHaveCount(0);
  await expect(form).toBeVisible();

  // "Discard" is the one answer that lets it go.
  await page.getByTestId('draft-close').click();
  await answer.last().click();
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);
});

/**
 * What a draft ARRIVES with is not unsaved work, and filing it is not leaving
 * it (finding 2026-10-09). A note sent as an attachment opens the composer
 * with the file already on it: closing that composer untouched loses nothing.
 * Taking the file off by hand is a change. And "Save as draft" closes a changed
 * composer without the question — the message is in the mailbox, not gone.
 */
test('the composer: a file the draft arrived with is not unsaved work, a filed draft is not a discarded one', async ({ page }) => {
  await openVault(page);
  const form = page.getByTestId('draft-form');
  const question = page.locator('.pv-overlay--dialog');
  const sendNoteAsAttachment = () =>
    page.evaluate(() => {
      window.dispatchEvent(new CustomEvent('plainva-compose-mail', {
        detail: { subject: 'Meine Notiz', markdown: '', to: 'anna@example.org', attachments: [{ name: 'Note.md', mime: 'text/markdown', contentBase64: btoa('# Hallo') }] },
      }));
    });

  await sendNoteAsAttachment();
  await expect(page.getByTestId('draft-attachments')).toContainText('Note.md');
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);

  await sendNoteAsAttachment();
  await page.getByTestId('draft-attach-remove').click();
  await expect(page.getByTestId('draft-attachments')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(question).toBeVisible();
  await question.locator('.pv-modal-footer button').first().click();
  await expect(form).toBeVisible();

  // Filing the changed draft: no question, and it reaches the mailbox.
  await page.getByTestId('draft-save').click();
  await expect.poll(() => page.evaluate(() => (window as any).__appendedDraft ?? null)).toBeTruthy();
  await expect(form).toHaveCount(0);
  await expect(question).toHaveCount(0);
});

/**
 * The composer is a floating window to work beside — it must survive the tab
 * it was opened from (finding 2026-10-09). The mail view rendered a composer
 * of its own, so opening a note to look something up unmounted the view and
 * the written message with it: no Escape, no close button, no question. The
 * draft now lives with the window's shell.
 */
test('the composer outlives the mail tab it was opened from', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await expect(page.getByTestId('mail-view')).toBeVisible();
  await page.getByTestId('mail-compose').click();
  const form = page.getByTestId('draft-form');
  await expect(form).toBeVisible();
  await page.getByTestId('draft-subject').fill('Nicht verlieren');

  // Look something up: the note replaces the mail view.
  await page.getByTestId('file-tree').getByText('Todo').first().click();
  await expect(page.locator('.cm-content').getByText('Some note content.').first()).toBeVisible();
  await expect(page.getByTestId('mail-view')).toHaveCount(0);

  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Nicht verlieren');

  // Working beside it: an Escape pressed in the note is the note's. It neither
  // closes the composer nor asks about a message nobody was thinking of. (The
  // caret is put into the note without a click: the composer floats over the
  // middle of the pane, and a click there would land in the composer.)
  await page.locator('.cm-content').filter({ hasText: 'Some note content.' }).first().focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('.pv-overlay--dialog')).toHaveCount(0);
  await expect(form).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Nicht verlieren');
});

/**
 * Asking for another message while the composer is open (finding 2026-10-09).
 *
 * The composer floats beside the mail view, so "Reply" to a second message is
 * one click away while the first reply is still open — and that click did
 * nothing: its host took the new draft, the composer kept showing the old one,
 * and nothing said why. The same held for "New message", "Forward" and a note
 * sent by mail. Now a composer nobody wrote in is replaced by the new draft,
 * where it stands; a changed one is asked about first, and both answers do what
 * they say.
 */
test('another message is asked for while the composer is open: an untouched draft is replaced, a changed one is asked about first', async ({ page }) => {
  await page.addInitScript(() => {
    // A mailbox that signs its mail: the signature is the composer's doing and
    // must not make a draft count as written.
    (window as any).__mailAccountsOverride = [
      { id: 'm1', label: 'marco@example.org', host: 'imap.example.org', port: 993, user: 'marco@example.org', smtpHost: 'smtp.example.org', smtpPort: 587, signature: 'Marco\nPlainva' },
    ];
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();

  const form = page.getByTestId('draft-form');
  const composer = page.locator('.pv-mail-window');
  const subject = page.getByTestId('draft-subject');
  const body = page.getByTestId('draft-body');
  const recipient = (address: string) => page.getByTestId('draft-to-chip').filter({ hasText: address });
  const question = page.locator('.pv-overlay--dialog');
  const answer = question.locator('.pv-modal-footer button');

  // Message A, and the reply to it.
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await page.getByTestId('mail-reply').click();
  await expect(subject).toHaveValue('Re: Rechnung Q3');
  await expect(recipient('anna@example.org')).toBeVisible();
  await expect(body).toContainText('anbei die Rechnung.');
  await expect(body).toContainText('Marco');

  // Put aside the way a person does it who wants to read another message: made
  // small by its corner, moved by its head. It opens over the middle of the
  // window, on top of the list.
  const openedAt = (await composer.boundingBox())!;
  const view = page.viewportSize()!;
  const grip = (await composer.locator('.pv-peek-resize').boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  // Up and to the left as far as the window lets it: it stops at its smallest.
  await page.mouse.move(openedAt.x + 20, openedAt.y + 20, { steps: 6 });
  await page.mouse.up();
  const head = (await composer.locator('.pv-peek-head').boundingBox())!;
  await page.mouse.move(head.x + 60, head.y + head.height / 2);
  await page.mouse.down();
  // Into the bottom right corner; the window stops at the edge.
  await page.mouse.move(view.width - 20, view.height - 20, { steps: 6 });
  await page.mouse.up();
  const place = (await composer.boundingBox())!;
  // Small, and in the corner: off the list and off the reader's buttons.
  expect(place.width).toBeLessThan(openedAt.width);
  expect(place.x).toBeGreaterThan(openedAt.x);
  expect(place.y).toBeGreaterThan(openedAt.y);

  // Message B, and "Reply" again. Nothing was written into the first reply, so
  // nothing is asked: the composer shows the new draft, all of it.
  await page.evaluate(() => {
    (window as any).__fullMessage = { uid: 1, subject: 'Newsletter Juli', from: 'News <news@example.org>', text: 'Neues im Juli.\n', html: null, attachments: [] };
  });
  await page.getByTestId('mail-envelope').nth(1).click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Newsletter Juli');
  await page.getByTestId('mail-reply').click();
  await expect(subject).toHaveValue('Re: Newsletter Juli');
  await expect(question).toHaveCount(0);
  await expect(form).toHaveCount(1);
  await expect(recipient('news@example.org')).toBeVisible();
  await expect(recipient('anna@example.org')).toHaveCount(0);
  await expect(body).toContainText('Neues im Juli.');
  await expect(body).toContainText('Marco');
  await expect(body).not.toContainText('anbei die Rechnung.');
  // A new composer, in the place and at the size the old one was left in.
  await expect.poll(() => composer.boundingBox()).toEqual(place);

  // Written in. "New message" now asks first, and "Cancel" leaves the reply
  // standing with what was typed.
  await body.locator('.cm-content').click();
  await page.keyboard.type('Bitte abmelden.');
  await page.getByTestId('mail-compose').click();
  await expect(question).toBeVisible();
  await expect(subject).toHaveValue('Re: Newsletter Juli');
  if (process.env.PLAINVA_EVIDENCE) {
    // The dialog fades in; a picture taken at once shows it half there.
    await page.waitForTimeout(400);
    await page.screenshot({ path: test.info().outputPath('compose-second-request-question.png') });
  }
  await answer.first().click();
  await expect(question).toHaveCount(0);
  await expect(subject).toHaveValue('Re: Newsletter Juli');
  await expect(body).toContainText('Bitte abmelden.');

  // A note sent as an attachment — the editor's request, from the note beside
  // the composer. Asked again; "Discard" opens the new draft with its file.
  await page.evaluate(() => {
    window.dispatchEvent(new CustomEvent('plainva-compose-mail', {
      detail: { subject: 'Meine Notiz', markdown: '', to: 'ben@example.org', attachments: [{ name: 'Note.md', mime: 'text/markdown', contentBase64: btoa('# Hallo') }] },
    }));
  });
  await expect(question).toBeVisible();
  await expect(subject).toHaveValue('Re: Newsletter Juli');
  await answer.last().click();
  await expect(question).toHaveCount(0);
  await expect(subject).toHaveValue('Meine Notiz');
  await expect(recipient('ben@example.org')).toBeVisible();
  await expect(recipient('news@example.org')).toHaveCount(0);
  await expect(page.getByTestId('draft-attachments')).toContainText('Note.md');
  await expect(body).not.toContainText('Bitte abmelden.');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: test.info().outputPath('compose-second-request-replaced.png') });

  // Untouched again — the file came with the draft. "Forward" replaces it
  // without a word, and nothing of the note's message stays behind.
  await page.getByTestId('mail-forward').click();
  await expect(subject).toHaveValue('Fwd: Newsletter Juli');
  await expect(question).toHaveCount(0);
  await expect(form).toHaveCount(1);
  await expect(page.getByTestId('draft-to-chip')).toHaveCount(0);
  await expect(page.getByTestId('draft-attachments')).toHaveCount(0);
  await expect(body).toContainText('Neues im Juli.');
});

test('conversations: the arrow keys read INTO a folded conversation instead of stopping on it', async ({ page }) => {
  // Reported 2026-09-07: with conversations on, Up/Down landed on a folded
  // conversation's header and opened nothing — from the reader's point of view
  // the conversation was skipped. Arriving now unfolds it and picks its last
  // message going up (first going down); Left still folds.
  await page.addInitScript(() => { (window as any).__threadFixture = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-filter-threads').click();
  const thread = page.getByTestId('mail-thread-row').first();
  await expect(thread).toBeVisible();
  await expect(thread).toHaveAttribute('aria-expanded', 'false');

  // Start on the plain row below the conversation (the newsletter).
  const newsletter = page.getByTestId('mail-envelope').filter({ hasText: 'Newsletter Juli' });
  await newsletter.click();
  await expect(newsletter).toBeFocused();

  // Up: the conversation opens and its LAST message has the focus and the reader.
  await page.keyboard.press('ArrowUp');
  await expect(thread).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('mail-thread-message')).toHaveCount(3);
  await expect(page.getByTestId('mail-thread-message').nth(2)).toBeFocused();
  await expect(page.getByTestId('mail-thread-message').nth(2)).toHaveClass(/\bon\b/);

  // Up again walks the messages; Left folds and lands on the header.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('mail-thread-message').nth(1)).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(thread).toHaveAttribute('aria-expanded', 'false');
  await expect(thread).toBeFocused();

  // Down from the folded header reads on: open again, first message.
  await page.keyboard.press('ArrowDown');
  await expect(thread).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('mail-thread-message').nth(0)).toBeFocused();
});

/**
 * Where a link leads (plan Befunde 06.10., M1). The message stands in a frame
 * without scripts; until now the app only caught the click there — no hover,
 * no focus, nothing that said where a link goes before it was followed.
 */
const SAFE_TARGET = 'https://nordlicht.example/kunden/rechnungen/2026-10';
const SAFE_LINK = 'https://nam12.safelinks.protection.outlook.com/?url=' + encodeURIComponent(SAFE_TARGET) + '&data=05%7C02&reserved=0';

/** Moves the real pointer onto an element inside the message frame. The parent
 *  may read the frame's document (same origin, no scripts), so the position
 *  comes from there. */
async function hoverInFrame(page: any, selector: string) {
  const frame = page.getByTestId('mail-frame');
  const box = await frame.boundingBox();
  const rect = await frame.evaluate((el: HTMLIFrameElement, sel: string) => {
    const target = el.contentDocument!.querySelector(sel)!;
    const r = target.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
  const at = { x: box.x + rect.x, y: box.y + rect.y };
  await page.mouse.move(at.x, at.y);
  return at;
}

test('a link in a message shows where it leads, on hover and on keyboard focus', async ({ page }, testInfo) => {
  await page.addInitScript(({ safe }) => {
    (window as any).__fullMessage = {
      html:
        '<p>Ihre Rechnung liegt bereit.</p>' +
        '<p><a id="plain" href="https://nordlicht.example/kunden/rechnungen/2026-10?ref=mail">Rechnung ansehen</a></p>' +
        '<p><a id="safe" href="' + safe + '">Rechnung ansehen</a></p>' +
        '<p><a id="odd" href="https://nordlicht-rechnung.example/login">https://nordlicht.example/rechnung</a></p>',
    };
  }, { safe: SAFE_LINK });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-frame')).toBeVisible();
  await expect.poll(() => page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => !!el.contentDocument?.querySelector('#plain'))).toBe(true);

  // Nothing is pointed at: no bar.
  const bar = page.getByTestId('mail-link-target');
  await expect(bar).toHaveCount(0);

  // Hover: the destination, its host singled out.
  await hoverInFrame(page, '#plain');
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId('link-target-host')).toHaveText('nordlicht.example');
  await expect(bar.getByTestId('link-target-url')).toHaveText('https://nordlicht.example/kunden/rechnungen/2026-10?ref=mail');
  await expect(bar).not.toHaveAttribute('data-warn', '');
  // It sits in the bottom-left corner of the READING AREA, not in the app's status bar.
  const wrap = await page.locator('.pv-mail-bodywrap').boundingBox();
  const barBox = await bar.boundingBox();
  expect(Math.abs(barBox!.x - wrap!.x)).toBeLessThan(2);
  expect(Math.abs(barBox!.y + barBox!.height - (wrap!.y + wrap!.height))).toBeLessThan(2);
  await page.screenshot({ path: testInfo.outputPath('mail-link-bar.png') });

  // The pointer leaves the link: the bar goes.
  await page.mouse.move(5, 5);
  await expect(bar).toHaveCount(0);

  // Keyboard focus shows it as well — a Safe Link names its real target.
  await page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => (el.contentDocument!.querySelector('#safe') as HTMLElement).focus());
  await expect(bar).toBeVisible();
  await expect(bar.getByTestId('link-target-host')).toHaveText('nordlicht.example');
  await expect(bar.getByTestId('link-target-url')).toHaveText(SAFE_TARGET);
  await expect(bar.getByTestId('link-target-safelinks')).toHaveText('via Microsoft Safe Links');
  await page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => (el.contentDocument!.querySelector('#safe') as HTMLElement).blur());
  await expect(bar).toHaveCount(0);

  // The visible text names another host than the link leads to: warning tone.
  await hoverInFrame(page, '#odd');
  await expect(bar).toHaveAttribute('data-warn', '');
  await expect(bar.getByTestId('link-target-host')).toHaveText('nordlicht-rechnung.example');
  await expect(bar.getByTestId('link-target-mismatch')).toHaveText('the text names a different address');
  await expect(bar).toContainText('Leads to:');
  await page.screenshot({ path: testInfo.outputPath('mail-link-bar-warning.png') });

  // What OPENS is the address as written — the Safe Link itself, not its target.
  await page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => (el.contentDocument!.querySelector('#safe') as HTMLElement).click());
  await expect.poll(() => page.evaluate(() => (window as any).__openedUrls ?? [])).toEqual([SAFE_LINK]);

  // A right click offers what the phone offers behind a hold: open, or copy the address.
  const at = await hoverInFrame(page, '#plain');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.getByTestId('mail-link-copy')).toHaveText('Copy address');
  await expect(page.getByTestId('mail-link-open')).toHaveText('Open in browser');
  await page.getByTestId('mail-link-open').click();
  await expect(page.getByTestId('mail-link-open')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).__openedUrls ?? []))
    .toEqual([SAFE_LINK, 'https://nordlicht.example/kunden/rechnungen/2026-10?ref=mail']);
});

test('a plain-text message has links, with the same bar', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).__fullMessage = { html: null, text: 'Hallo,\n\ndie Rechnung: https://nordlicht.example/r?id=1.\n<b>kein Markup</b>\n' };
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();

  const text = page.getByTestId('mail-text');
  // The text is unchanged, character for character — and never read as HTML.
  expect(await text.evaluate((el: HTMLElement) => el.textContent)).toBe('Hallo,\n\ndie Rechnung: https://nordlicht.example/r?id=1.\n<b>kein Markup</b>\n');
  await expect(text.locator('b')).toHaveCount(0);
  const link = text.locator('a.pv-maillink');
  await expect(link).toHaveCount(1);
  await expect(link).toHaveText('https://nordlicht.example/r?id=1');

  await link.hover();
  const bar = page.getByTestId('mail-link-target');
  await expect(bar.getByTestId('link-target-host')).toHaveText('nordlicht.example');
  await page.mouse.move(5, 5);
  await expect(bar).toHaveCount(0);
  await link.focus();
  await expect(bar).toBeVisible();

  await link.click();
  await expect.poll(() => page.evaluate(() => (window as any).__openedUrls ?? [])).toEqual(['https://nordlicht.example/r?id=1']);
  // The app did not navigate away.
  await expect(page.getByTestId('mail-view')).toBeVisible();
});

/**
 * A long plain-text mail in the text view (open-items plan 3.76). Over IMAP
 * the desktop's command reported every plain-text mail with HTML that
 * mail-parser made out of the text, so the reader showed it in the frame: no
 * links, and a run of blanks fell together. The command reports `html: null`
 * for it now (`a_plain_text_message_has_no_html` in `mail_imap.rs`), which is
 * the shape the double answers with here: what the text view does with a long
 * real mail — its lines, indents and a table of blanks, a long address.
 */
test('a long plain-text mail keeps its lines, its blanks and its links in the text view', async ({ page }, testInfo) => {
  const text =
    'Hallo Marco,\n\nhier die Zahlen für das dritte Quartal, wie besprochen:\n\n' +
    '  Monat      Umsatz     Kosten\n  Juli       12.400      8.100\n  August     11.900      7.950\n  September  13.250      8.420\n\n' +
    'Die ausführliche Fassung liegt unter https://nordlicht.example/kunden/berichte/2026/q3/umsatz-und-kosten-ausfuehrlich?format=pdf&ref=mail-2026-10 bereit.\n\n' +
    'Eine sehr lange Zeile ohne Umbruch, damit man sieht, wie der Text an der Breite des Lesebereichs umbricht und nicht seitlich aus dem Fenster läuft, auch wenn der Absender keinen einzigen Zeilenumbruch gesetzt hat.\n\n' +
    '> Zitat aus der letzten Mail:\n> Bitte bis Freitag.\n\nViele Grüße\nAnna\n-- \nAnna Beispiel · buchhaltung@nordlicht.example\n';
  await page.addInitScript((body: string) => {
    (window as any).__fullMessage = { html: null, text: body, attachments: [] };
  }, text);
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  const view = page.getByTestId('mail-text');
  await expect(view).toBeVisible();
  await expect(page.getByTestId('mail-frame')).toHaveCount(0);
  expect(await view.evaluate((el: HTMLElement) => el.textContent)).toBe(text);
  // Blanks stay blanks, lines stay lines.
  expect(await view.evaluate((el: HTMLElement) => getComputedStyle(el).whiteSpace)).toBe('pre-wrap');
  // A web address is a link; a mail address in a plain text is not, on either shell.
  await expect(view.locator('a.pv-maillink')).toHaveCount(1);
  // The long line breaks at the width of the reading area: nothing runs out sideways.
  expect(await view.evaluate((el: HTMLElement) => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-plain-text-long.png') });
});

/**
 * A mail address in a message opens Plainva's composer (open-items plan
 * 3.82), from the mailbox the message lies in, with recipient, subject and
 * text from the link — the phone has done it so since M1. The desktop handed
 * it to the system's mail program. The phone holds the same in
 * `apps/mobile/e2e-prod/mail.spec.ts`.
 */
test('a mail address in a message of the second mailbox opens the composer from that mailbox', async ({ page }, testInfo) => {
  await openSecondMailbox(page, {
    html: '<p>Fragen an die <a id="mail" href="mailto:buchhaltung@nordlicht.example?subject=Frage%20zu%20Q3&amp;body=Hallo%20Buchhaltung">Buchhaltung</a>.</p>',
    text: null,
  });
  await page.getByTestId('mail-envelope').first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Rechnung Q3');
  await expect.poll(() => page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => !!el.contentDocument?.querySelector('#mail'))).toBe(true);

  // A click: the composer, addressed — not the system's mail program.
  await page.getByTestId('mail-frame').evaluate((el: HTMLIFrameElement) => (el.contentDocument!.querySelector('#mail') as HTMLElement).click());
  await expectSecondMailbox(page);
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'buchhaltung@nordlicht.example' })).toBeVisible();
  await expect(page.getByTestId('draft-subject')).toHaveValue('Frage zu Q3');
  await expect(page.getByTestId('draft-body')).toContainText('Hallo Buchhaltung');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-mailto-composer.png') });
  expect(await page.evaluate(() => (window as any).__openedUrls ?? [])).toEqual([]);
  await page.getByTestId('draft-close').click();
  await expect(page.getByTestId('draft-form')).toHaveCount(0);

  // The link's own menu names it as the phone does, and goes the same way.
  const at = await hoverInFrame(page, '#mail');
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(page.getByTestId('mail-link-open')).toHaveText('New message');
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-mailto-menu.png') });
  await page.getByTestId('mail-link-open').click();
  await expectSecondMailbox(page);
  await expect(page.getByTestId('draft-to-chip').filter({ hasText: 'buchhaltung@nordlicht.example' })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__openedUrls ?? [])).toEqual([]);
});

/**
 * "+ .eml" on a message filed before (open-items plan 3.77): the desktop
 * fetched and stored the raw copy only when the note was new in the same
 * step; a note that was there opened without it, without a word. One rule for
 * both shells now (`addEmlToMailNote`); the phone holds the same in
 * `apps/mobile/e2e-prod/mail.spec.ts`.
 */
test('"+ .eml" gives a note filed before its raw copy, once', async ({ page }) => {
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  const subject = page.getByTestId('mail-subject');
  const open = async () => {
    await page.getByTestId('ribbon-mail').click();
    await page.getByTestId('mail-envelope').first().click();
    await expect(subject).toHaveText('Rechnung Q3');
  };
  const files = (ending: string) =>
    page.evaluate((end: string) => Object.keys((window as any).mockFs).filter((p) => p.startsWith('/test-vault/Mail/') && p.endsWith(end)).sort(), ending);
  await page.getByTestId('mail-envelope').first().click();
  await expect(subject).toHaveText('Rechnung Q3');

  // Filed without the raw copy first.
  await page.getByTestId('mail-capture-note').click();
  await expect.poll(() => files('.md')).toHaveLength(1);
  const [note] = await files('.md');
  await expect(page.locator('.cm-content').getByText('Rechnung Q3').first()).toBeVisible();

  // "+ .eml" now: the note that is there gets the raw copy, and the editor that holds it shows the link.
  await open();
  await page.getByTestId('mail-capture-eml').click();
  await expect.poll(() => files('.eml')).toHaveLength(1);
  const [eml] = await files('.eml');
  const link = `[[${eml.slice('/test-vault/'.length)}]]`;
  await expect.poll(() => page.evaluate((p: string) => (window as any).mockFs[p] as string, note)).toContain(link);
  await expect(page.locator('.pv-toast').filter({ hasText: /Raw copy added|Rohkopie/ })).toHaveCount(1);
  expect(await files('.md')).toEqual([note]);

  // Once: a second "+ .eml" adds nothing and says the note is there.
  await open();
  await page.getByTestId('mail-capture-eml').click();
  await expect(page.locator('.pv-toast').filter({ hasText: /already exists|schon eine Notiz/ })).toHaveCount(1);
  expect(await files('.eml')).toEqual([eml]);
  expect((await page.evaluate((p: string) => (window as any).mockFs[p] as string, note)).split(link)).toHaveLength(2);
});

test('spam: "always load remote images" does not reach into the junk folder, and the release holds for one view', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    (window as any).__withJunk = true;
    (window as any).__remoteAlways = true;
  });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();

  // In the inbox the setting does what it says: the pictures load, nothing to release.
  await page.getByTestId('mail-envelope').first().click();
  await expect.poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('tracker.example.org');
  await expect(page.getByTestId('mail-show-images')).toHaveCount(0);

  // The junk folder: the same setting, and nothing loads.
  await page.locator('.pv-mail-folder-label', { hasText: 'Junk' }).click();
  const rows = page.getByTestId('mail-envelope');
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  await expect(page.getByTestId('mail-subject')).toHaveText('Sie haben gewonnen');
  await expect.poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('Klicken Sie hier');
  expect(await page.getByTestId('mail-frame').getAttribute('srcdoc')).not.toContain('spam-tracker.example');
  expect(await page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('img-src data:;');

  // The hint names the reason and counts what it held back.
  const hint = page.getByTestId('mail-blocked-hint');
  await expect(hint).toHaveAttribute('data-junk', '');
  await expect(hint).toContainText('In the spam folder Plainva loads no remote images, even if they are otherwise always loaded. 3 blocked.');
  await expect(page.getByTestId('mail-show-images')).toHaveText('Show for this message');
  await page.screenshot({ path: testInfo.outputPath('mail-junk-images.png') });

  // The release applies to this view ...
  await page.getByTestId('mail-show-images').click();
  await expect.poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc')).toContain('spam-tracker.example');
  await expect(page.getByTestId('mail-show-images')).toHaveCount(0);

  // ... and only once: opening the message again blocks them again.
  await rows.first().click();
  await expect.poll(() => page.getByTestId('mail-frame').getAttribute('srcdoc')).not.toContain('spam-tracker.example');
  await expect(page.getByTestId('mail-show-images')).toBeVisible();
  await expect(hint).toHaveAttribute('data-junk', '');
});

test('remote images outside the junk folder keep the plain hint', async ({ page }) => {
  await page.addInitScript(() => { (window as any).__withJunk = true; });
  await openVault(page);
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  const hint = page.getByTestId('mail-blocked-hint');
  await expect(hint).toBeVisible();
  await expect(hint).not.toHaveAttribute('data-junk', '');
  await expect(hint).toContainText('Remote content blocked (1)');
  await expect(page.getByTestId('mail-show-images')).toHaveText('Show images');
});

// Finding X4 (review 2026-11-10): the mail list said "01:39 PM" beside a
// reader head that said "1:39 PM" — two spellings of one clock time on one
// screen. Both go through the one formatter now.
for (const [locale, twelve] of [['en-US', true], ['de-DE', false]] as const) {
  test.describe(`mail on a ${twelve ? '12' : '24'}-hour device (${locale})`, () => {
    test.use({ locale, deviceHourCycle: twelve ? 'h12' : 'h23' });
    // The interface stays English on both devices: the hour cycle is the
    // device's (its 12/24-hour setting, pinned here), never the language's. An English
    // interface on a 24-hour device is where "02:00 PM" stood beside "14:00".
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(navigator, 'language', { get: () => 'en-US' }));
    });
    test('the list and the reader write a clock time the same way', async ({ page }, testInfo) => {
      await openVault(page);
      await page.getByTestId('ribbon-mail').click();
      const row = page.getByTestId('mail-envelope').first();
      await expect(row).toBeVisible();
      await row.click();
      const head = page.locator('.pv-mail-rdate');
      await expect(head).toBeVisible();
      const clock = /\d{1,2}:\d{2}(\s?[AP]M)?/;
      const inList = clock.exec((await row.textContent()) ?? '')?.[0];
      const inHead = clock.exec((await head.textContent()) ?? '')?.[0];
      expect(inList, 'the list shows the time of a message of today').toBeTruthy();
      expect(inList).toBe(inHead);
      expect(/[AP]M/.test(inList!)).toBe(twelve);
      if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath(`mail-clock-${locale}.png`) });
    });
  });
}

// Finding X3 (review 2026-11-10): in the dark design every HTML mail was a
// white sheet, also one that sets no colours of its own — which reads in the
// theme's colours like a plain-text mail. A mail with its own colours keeps the
// white sheet (unit test mailCanvas.test.ts).
test('a mail without colours of its own reads on the dark canvas in the dark design', async ({ page }, testInfo) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await openVault(page);
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await page.getByTestId('ribbon-mail').click();
  await page.getByTestId('mail-envelope').first().click();
  const frame = page.getByTestId('mail-frame');
  await expect(frame).toBeVisible();
  const look = () => frame.evaluate((el: HTMLIFrameElement) => {
    const body = el.contentDocument?.body;
    return body ? { bg: getComputedStyle(body).backgroundColor, fg: getComputedStyle(body).color } : { bg: '', fg: '' };
  });
  const lum = (rgb: string) => {
    const [r, g, b] = (rgb.match(/\d+/g) ?? ['255', '255', '255']).map(Number);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  await expect.poll(async () => lum((await look()).bg)).toBeLessThan(80);
  expect(lum((await look()).fg)).toBeGreaterThan(150);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-dark-canvas.png') });
  // The theme switched back: the frame follows.
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await expect.poll(async () => lum((await look()).bg)).toBeGreaterThan(200);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('mail-light-canvas.png') });
});
