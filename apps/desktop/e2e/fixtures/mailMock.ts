/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars */
import type { Page } from '@playwright/test';

/**
 * The desktop app with two IMAP mailboxes behind mocked Tauri commands (moved out of `mail.spec.ts` unchanged, so that
 * `mailFieldsOrder.spec.ts` shows its mails in the same app). A test steers it through `window.__…` switches; the list
 * of the inbox is `__envelopes` where a test gives one.
 */
export async function installMailMock(page: Page): Promise<void> {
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
      uidValidity: 5,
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
        // Every action on one message takes the epoch its number was read
        // under, as the Rust commands do (`uid_validity: u32`, plan
        // `mail-einzelaktion-epoche`): without it Tauri refuses the call. A
        // test renumbers the folder with `__uidValidity`; then the command is
        // refused, touching nothing, as the server would.
        if (['mail_fetch_message', 'mail_fetch_raw', 'mail_fetch_attachment', 'mail_fetch_attachments', 'mail_set_seen', 'mail_set_flagged', 'mail_set_junk', 'mail_move_message', 'mail_delete_message', 'mail_bulk_action'].includes(cmd)) {
          if (typeof args.uidValidity !== 'number') throw new Error(`invalid args 'uidValidity' for command '${cmd}'`);
          ((window as any).__epochCalls ||= []).push({ cmd, mailbox: args.mailbox, uidValidity: args.uidValidity });
          const epoch = (window as any).__uidValidity ?? 5;
          if (args.uidValidity !== epoch) {
            if (cmd === 'mail_bulk_action') return args.uids.map((uid: number) => ({ uid, status: 'failed', reason: 'changed' }));
            throw new Error('MAIL_MAILBOX_CHANGED');
          }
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
          // A test lets the move of one message fail (`__moveFailUid`), as a server refusing it.
          if ((window as any).__moveFailUid === args.uid) throw new Error('NO [CANNOT] the move was refused');
          (window as any).__moved = { user: args.user, mailbox: args.mailbox, uid: args.uid, target: args.target };
          ((window as any).__movedUids ||= []).push(args.uid);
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
          // Or the hits a test names (`__searchHits`): mail older than the page,
          // or read before the folder was renumbered.
          if ((window as any).__searchHits) return (window as any).__searchHits;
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
          // A folder of more than one page (`__pagedInbox`, newest first): paged as the server
          // pages, by offset or below a UID, so "Load more" and a read again ask for what they need.
          // A test changes the array between two reads; every ask is kept in `__pageAsks`.
          const paged = (window as any).__pagedInbox;
          if (paged && String(args.mailbox) === 'INBOX') {
            ((window as any).__pageAsks ||= []).push({ offset: args.offset, limit: args.limit, beforeUid: args.beforeUid ?? null });
            const below = args.beforeUid ? paged.filter((e: any) => e.uid < args.beforeUid) : paged.slice(args.offset ?? 0);
            // `ended` as the Rust command says it: no more lay below than were asked for.
            return { total: paged.length, unseen: 0, messages: below.slice(0, args.limit ?? 50), ended: below.length <= (args.limit ?? 50) };
          }
          const inbox = (window as any).__envelopes ?? envelopes;
          const box = (window as any).__threadFixture ? [threadReply, ...inbox] : inbox;
          return { total: box.length, unseen: box.filter((e: any) => !e.seen).length, messages: box, ended: true };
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
          // Or one message per number (`__messages`, by uid).
          if ((window as any).__messages?.[args.uid]) return { ...fullMessage, ...(window as any).__messages[args.uid] };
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
}
