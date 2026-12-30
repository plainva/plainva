/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { test, expect, type Page, testNow } from './fixtures/clockedTest';
import { pickCompletion } from './completion';

// E2E of the `.base` database viewer (plan Base-Erweiterungen W7): table with
// property filter + sort rules, pointer-driven board card drag, and the
// creation wizard. The Tauri mock extends the smoke-test mock with enough SQL
// answers (files list incl. folder LIKE filters, bulk properties) for
// queryDatabaseFiles to return real rows.

test.beforeEach(async ({ page }) => {
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  await page.addInitScript(() => {
    const boardYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.status:',
      '    plainva:',
      '      input: select',
      '      options:',
      '        - value: active',
      '        - value: paused',
      'views:',
      '  - type: table',
      '    name: Board',
      '    order:',
      '      - file.name',
      '      - note.status',
      '    plainva:',
      '      render: board',
      '      groupBy: status',
      '',
    ].join('\n');

    // Swimlanes (issue #83, P6): the same board with a second axis — the
    // `kunde` relation — so Alpha sits in lane ACME, Gamma in Nirgendwo, Beta
    // in "No value".
    const laneBoardYaml = boardYaml
      .replace("    name: Board", "    name: LaneBoard")
      .replace("      groupBy: status", "      groupBy: status\n      boardLaneBy: kunde");

    const multiViewYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.status',
      '  - type: list',
      '    name: Liste',
      '    order:',
      '      - file.name',
      '      - note.status',
      '',
    ].join('\n');
    // Eight views over the same rows (plan Befunde 2026-09-24, E18): the
    // search row must look the same whether a database has two views or eight.
    const eightViewsYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'views:',
      ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [
        '  - type: table',
        `    name: Ansicht ${n}`,
        '    order:',
        '      - file.name',
      ]),
      '',
    ].join('\n');
    // The calendar entry must fall into the CURRENT month (the view opens on
    // today) — the fixture date is computed, not hardcoded.
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const now = new Date();
    const calDate = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-15`;
    // S20: an entry that SPANS (15th to 17th) and one that carries a TIME —
    // without both, week and day would render but prove nothing.
    const calSpanStart = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-15`;
    const calEnd = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-17`;
    const calTimed = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-16T14:30`;
    const calYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.status:',
      '    plainva:',
      '      input: select',
      '      options:',
      '        - value: active',
      '        - value: paused',
      'views:',
      '  - type: table',
      '    name: Kalender',
      '    order:',
      '      - file.name',
      '      - note.status',
      '      - note.date',
      '    plainva:',
      '      render: calendar',
      '      dateField: date',
      '      endField: end',
      '',
    ].join('\n');

    // S21: a timeline with start, end AND a colour column — a bar one can take
    // hold of only exists when the view has both ends.
    const tlYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.status:',
      '    plainva:',
      '      input: select',
      '      options:',
      '        - value: active',
      '        - value: paused',
      'views:',
      '  - type: table',
      '    name: Zeitleiste',
      '    order:',
      '      - file.name',
      '      - note.status',
      '    plainva:',
      '      render: timeline',
      '      dateField: date',
      '      endField: end',
      '      colorBy: status',
      '',
    ].join('\n');

    // Relations fixtures (Gesamtplan Base-Relationen P12): a Kunden target base,
    // a `kunde` relation (limit 1) on the Cockpit, a reverse column on Kunden,
    // and a self-relation Tasks base with sub-items.
    const cockpitYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.kunde:',
      '    plainva:',
      '      input: relation',
      '      relationBase: Kundenkartei.base',
      '      relationLimit: one',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.status',
      '      - note.prio',
      '      - note.kunde',
      '',
    ].join('\n');
    const kundenYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Kunden"',
      'properties:',
      '  note.projekte:',
      '    plainva:',
      '      reverseOf:',
      '        base: Cockpit.base',
      '        property: kunde',
      // A rollup over that reverse column: how many of the customer's projects
      // are not done yet (plan Projektwerkzeug S1-S3).
      '  note.offen:',
      '    plainva:',
      '      rollup:',
      '        through: projekte',
      '        of: status',
      '        fn: countWhere',
      '        where:',
      '          op: "!="',
      '          value: done',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.projekte',
      '      - note.offen',
      // Obsidian's own column footer over the rollup column (S5).
      '    summaries:',
      '      note.offen: Sum',
      '',
    ].join('\n');
    const relBoardYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.kunde:',
      '    plainva:',
      '      input: relation',
      '      relationBase: Kundenkartei.base',
      '      relationLimit: one',
      'views:',
      '  - type: table',
      '    name: KundenBoard',
      '    order:',
      '      - file.name',
      '    plainva:',
      '      render: board',
      '      groupBy: kunde',
      '',
    ].join('\n');
    const tasksYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'properties:',
      '  note.parent:',
      '    plainva:',
      '      input: relation',
      '      relationBase: Tasks.base',
      '      relationLimit: one',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.status',
      '    plainva:',
      '      subItemsProperty: parent',
      '',
    ].join('\n');

    // New-item flow fixtures (plan Base-Neu P6): a base with several folder
    // sources (choice dialog), one without any source (setup dialog) and a
    // template folder for the "Neu" dropdown.
    const multiSrcYaml = [
      'filters:',
      '  or:',
      '    - file.folder == "Projekte"',
      '    - file.folder == "Kunden"',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '',
    ].join('\n');
    const noSrcYaml = [
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '',
    ].join('\n');

    // Template-database fixture (Gesamtplan DB-Vorlagen 2026-07-04): only a
    // plain folder source (Obsidian-evaluable). The folder's managed index.md
    // must still not appear as a row — the query layer drops OKF reserved names.
    const excludeYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Vorgaenge"',
      'properties:',
      '  note.status:',
      '    plainva:',
      '      input: status',
      '      options:',
      '        - value: Offen',
      '        - value: Erledigt',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.status',
      '',
    ].join('\n');

    // Pinboard fixture (plan Pinboard P3): a Keep-style view over a Zettel
    // folder; card bodies come from the fts_notes mock below.
    const pinboardYaml = [
      'filters:',
      '  and:',
      '    - file.folder == "Zettel"',
      'properties:',
      '  note.frist:',
      '    input: date',
      'views:',
      '  - type: table',
      '    name: Pinnwand',
      '    order:',
      '      - file.name',
      '      - note.frist',
      '    plainva:',
      '      render: pinboard',
      '',
    ].join('\n');

    (window as any).mockFs = {
      '/test-vault': { isDir: true },
      '/test-vault/.plainva': { isDir: true },
      '/test-vault/Projekte': { isDir: true },
      '/test-vault/Zettel': { isDir: true },
      '/test-vault/Zettel/Einkauf.md': '---\nplainva:\n  header_color: "#c94f4f"\n---\n- [ ] Milch\n- [x] Brot\n',
      '/test-vault/Zettel/Idee.md': '# Solaranlage\n\nDach **pruefen** lassen\n',
      '/test-vault/Zettel/Notiz.md': 'Nur Text\n',
      '/test-vault/Pinnwand.base': pinboardYaml,
      '/test-vault/Kunden': { isDir: true },
      '/test-vault/Templates': { isDir: true },
      '/test-vault/Templates/Projektvorlage.md': '---\ntype: Projekt\nstatus: entwurf\n---\n\n# {{title}}\n\nStart: {{date}}\n',
      '/test-vault/MultiSrc.base': multiSrcYaml,
      '/test-vault/NoSrc.base': noSrcYaml,
      '/test-vault/Projekte/Alpha.md': '---\nstatus: active\nprio: 2\nkunde: "[[ACME]]"\n---\n# Alpha\n\nSee [[Beta]] and [[Tasks.base]]\n',
      '/test-vault/Projekte/Beta.md': '---\nstatus: paused\nprio: 1\nparent: "[[Alpha]]"\nblockedBy:\n  - uid: "[[Gamma]]"\n    reltype: FINISHTOSTART\n---\n# Beta',
      // Gamma carries two checkboxes: the board card's checklist (issue #83, P4).
      '/test-vault/Projekte/Gamma.md': '---\nstatus: active\nprio: 3\nkunde: "[[Nirgendwo]]"\n---\n# Gamma\n\n- [ ] Eins\n- [x] Zwei\n',
      '/test-vault/Kunden/ACME.md': '---\nbranche: tech\n---\n# ACME',
      '/test-vault/Kunden/Globex.md': '---\nbranche: energie\n---\n# Globex',
      '/test-vault/Cockpit.base': cockpitYaml,
      '/test-vault/Board.base': boardYaml,
      '/test-vault/LaneBoard.base': laneBoardYaml,
      '/test-vault/MultiView.base': multiViewYaml,
      '/test-vault/EightViews.base': eightViewsYaml,
      '/test-vault/Cal.base': calYaml,
      '/test-vault/Zeit.base': tlYaml,
      '/test-vault/Kundenkartei.base': kundenYaml,
      '/test-vault/RelBoard.base': relBoardYaml,
      '/test-vault/Tasks.base': tasksYaml,
      '/test-vault/Vorgaenge': { isDir: true },
      '/test-vault/Vorgaenge/index.md': '<!-- plainva:index generated -->\n# Vorgaenge\n',
      '/test-vault/Vorgaenge/Vorgang A.md': '---\nstatus: Offen\n---\n# Vorgang A',
      '/test-vault/Vorgaenge/Vorgang B.md': '---\nstatus: Erledigt\n---\n# Vorgang B',
      '/test-vault/Ablauf.base': excludeYaml,
    };

    const dbFiles = [
      { id: '1', path: 'Projekte/Alpha.md', title: 'Alpha', mtime_local: 1750000000000, size_bytes: 10 },
      { id: '2', path: 'Projekte/Beta.md', title: 'Beta', mtime_local: 1750000001000, size_bytes: 10 },
      { id: '3', path: 'Projekte/Gamma.md', title: 'Gamma', mtime_local: 1750000002000, size_bytes: 10 },
      { id: '4', path: 'Kunden/ACME.md', title: 'ACME', mtime_local: 1750000003000, size_bytes: 10 },
      { id: '5', path: 'Kunden/Globex.md', title: 'Globex', mtime_local: 1750000004000, size_bytes: 10 },
      { id: '6', path: 'Vorgaenge/index.md', title: 'index', mtime_local: 1750000005000, size_bytes: 10 },
      { id: '7', path: 'Vorgaenge/Vorgang A.md', title: 'Vorgang A', mtime_local: 1750000006000, size_bytes: 10 },
      { id: '8', path: 'Vorgaenge/Vorgang B.md', title: 'Vorgang B', mtime_local: 1750000007000, size_bytes: 10 },
      { id: '9', path: 'Zettel/Einkauf.md', title: 'Einkauf', mtime_local: 1750000008000, size_bytes: 10 },
      { id: '10', path: 'Zettel/Idee.md', title: 'Idee', mtime_local: 1750000009000, size_bytes: 10 },
      { id: '11', path: 'Zettel/Notiz.md', title: 'Notiz', mtime_local: 1750000010000, size_bytes: 10 },
    ];
    const dbProps: Record<string, { key: string; value: string; type: string }[]> = {
      '1': [{ key: 'status', value: 'active', type: 'text' }, { key: 'prio', value: '2', type: 'number' }, { key: 'tags', value: '["typ/tagebuch","thema/psyche"]', type: 'list' }, { key: 'date', value: calDate, type: 'text' }, { key: 'kunde', value: '[[ACME]]', type: 'text' }],
      '2': [{ key: 'status', value: 'paused', type: 'text' }, { key: 'prio', value: '1', type: 'number' }, { key: 'tags', value: '["typ/tagebuch"]', type: 'list' }, { key: 'parent', value: '[[Alpha]]', type: 'text' }, { key: 'date', value: calTimed, type: 'text' }, { key: 'blockedBy', value: '[{"uid":"[[Gamma]]","reltype":"FINISHTOSTART"}]', type: 'list' }],
      '3': [{ key: 'status', value: 'active', type: 'text' }, { key: 'prio', value: '3', type: 'number' }, { key: 'tags', value: '["thema/psyche"]', type: 'list' }, { key: 'kunde', value: '[[Nirgendwo]]', type: 'text' }, { key: 'date', value: calSpanStart, type: 'text' }, { key: 'end', value: calEnd, type: 'text' }],
      '4': [{ key: 'branche', value: 'tech', type: 'text' }],
      '5': [{ key: 'branche', value: 'energie', type: 'text' }],
      '7': [{ key: 'status', value: 'Offen', type: 'text' }],
      '8': [{ key: 'status', value: 'Erledigt', type: 'text' }],
      '9': [{ key: 'frist', value: '2026-08-01', type: 'text' }],
    };
    // A test adds rows of its own from an init script of its own, which runs after this one.
    (window as any).__dbFiles = dbFiles;
    (window as any).__dbProps = dbProps;
    dbProps['1'].push({ key: 'plainva', value: '{"header_color":"#ABC","icon":"lucide:pin"}', type: 'object' });
    dbProps['2'].push({ key: 'plainva', value: '{"header_color":"#2a7f7b","icon":"lucide:future-icon"}', type: 'object' });
    // Property-scoped link rows (links.property_key) backing reverse columns.
    const dbLinks = [
      { source_path: 'Projekte/Alpha.md', source_title: 'Alpha', target_path: 'ACME', property_key: 'kunde' },
      { source_path: 'Projekte/Beta.md', source_title: 'Beta', target_path: 'Alpha', property_key: 'parent' },
    ];
    (window as any).__dbLinks = dbLinks;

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
        if (cmd === 'plugin:path|join') return args.paths.join('/').replace(/\\/g, '/').replace(/\/+/g, '/');
        if (cmd === 'plugin:store|load') return 1;
        // The version the marker above is compared against. Without it the
        // command falls through to `null` and every start looks like an update.
        if (cmd === 'plugin:app|version') return '9.9.9';
        if (cmd === 'plugin:store|get') {
          // A test sets a setting of its own before the app starts (`addInitScript`).
          const own = (window as any).__storeOverrides;
          if (own && Object.prototype.hasOwnProperty.call(own, args.key)) return [own[args.key], true];
          if (args.key === 'lastVaultPath') return ['/test-vault', true];
          if (args.key === 'recentVaults') return [['/test-vault'], true];
          // The splash is the default entry since 2026-07-04 — the suite keeps
          // the old auto-open behavior via the (now opt-in) setting.
          if (args.key === 'autoOpenLastVault') return [true, true];
          // Stage D remounts `App` when the shown vault arrives, which is when
          // the release dialog finally gets a vault to render over. A marker
          // equal to the running version means "already seen" - this suite
          // tests the app, not its first five seconds (onboarding.spec covers
          // those on purpose).
          if (args.key === 'whatsNewSeenVersion') return ['9.9.9', true];
          // The one-time OKF explainer (P12) must not block the scenarios.
          if (String(args.key || '').startsWith('okfPromptDismissed_')) return [true, true];
          if (String(args.key || '').startsWith('backupZipEnabled_')) return [false, true];
          return [null, false];
        }
        if (cmd === 'plugin:store|set' || cmd === 'plugin:store|save') return null;
        if (cmd === 'plugin:sql|load') return args.db;
        if (cmd === 'plugin:sql|execute') return [0, 0];
        if (cmd === 'plugin:sql|select') {
          const query: string = args.query || '';
          const values: any[] = args.values || [];
          // The link rule's corpus (VaultQueryService.linkTargets): the indexed
          // notes with their titles, and every other file of the vault — a
          // database, an attachment — under its file name, as the indexer
          // registers them. A click on a link, the reverse columns, the
          // rollups and the relation writes are all resolved against these
          // rows in JavaScript; there is no lookup in SQL to answer any more.
          if (query.includes('FROM files WHERE is_deleted IS NULL OR is_deleted = 0')) {
            const others = Object.keys(fs)
              .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/\.md$/i.test(p) && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p))
              .map(p => p.replace('/test-vault/', ''));
            return [
              ...dbFiles.map(f => ({ path: f.path, title: f.title, mode: 'obsidian' })),
              ...others.map(path => ({ path, title: path.split('/').pop()!, mode: 'attachment' })),
            ];
          }
          if (query.includes('SELECT path, title, mode FROM files')) {
            return Object.keys(fs)
              .filter(p => !fs[p].isDir && p.startsWith('/test-vault/') && !/(^|\/)(\.plainva|\.git|node_modules|\.obsidian|\.trash|\.smart-env|\.stfolder)/.test(p))
              .map(p => ({ path: p.replace('/test-vault/', ''), title: p.replace('/test-vault/', ''), mode: 'note' }));
          }
          // `[[` completion (editorTriggers): notes by title or path, attachments after.
          if (query.includes('AS is_attachment FROM files')) {
            const term = String(values[0] ?? '').replace(/%/g, '').toLowerCase();
            return dbFiles
              .filter(f => f.title.toLowerCase().includes(term) || f.path.toLowerCase().includes(term))
              .slice(0, 12)
              .map(f => ({ path: f.path, title: f.title, is_attachment: 0 }));
          }
          if (query.includes('SELECT DISTINCT path FROM files')) {
            // getAllFolders derives the folder list from these paths (wizard dropdowns).
            return dbFiles.map(f => ({ path: f.path }));
          }
          // listNotes (note pickers, broken-link detection) and the resolver corpus
          // (reverse enrichment, relation writes) — P12.
          if (query.includes('SELECT path, title FROM files')) {
            return dbFiles.map(f => ({ path: f.path, title: f.title }));
          }
          if (query.includes(`SELECT path FROM files WHERE mode != 'attachment'`)) {
            return dbFiles.map(f => ({ path: f.path }));
          }
          // The backlinks' link rows (`ORDER BY f.path COLLATE NOCASE …`): this
          // fixture keeps no body links, so a note has no backlinks.
          if (query.includes('COLLATE NOCASE')) return [];
          // Property-scoped reverse lookup (links.property_key), P3.
          if (query.includes('l.property_key = ?')) {
            return dbLinks.filter(l => l.property_key === values[0]).map(l => ({ ...l }));
          }
          // Pinboard path sweep (P5): the base list for sweepPinboardRefs.
          if (query.includes(`WHERE path LIKE '%.base'`)) {
            return Object.keys(fs)
              .filter(p => !fs[p].isDir && p.endsWith('.base'))
              .map(p => ({ path: p.replace('/test-vault/', '') }));
          }
          // Pinboard card data (plan Pinboard P2/P3): body from the FTS mirror
          // (read LIVE from mockFs so checkbox writes show up on re-query),
          // ctime from the files table, tags via the file join.
          // Since index format 9 read from each file to its search row by number.
          if (query.includes('FROM fts_notes WHERE path IN') || query.includes('JOIN fts_notes n ON n.rowid')) {
            return values
              .map((v: any) => {
                const c = fs['/test-vault/' + v];
                return typeof c === 'string' ? { path: v, content: c } : null;
              })
              .filter(Boolean);
          }
          if (query.includes('SELECT path, ctime FROM files WHERE path IN')) {
            return values
              .map((v: any) => {
                const hit = dbFiles.find(f => f.path === v);
                return hit ? { path: v, ctime: hit.mtime_local } : null;
              })
              .filter(Boolean);
          }
          if (query.includes('JOIN files f ON f.id = t.file_id')) {
            const zettelTags: Record<string, string[]> = {
              'Zettel/Einkauf.md': ['einkauf'],
              'Zettel/Notiz.md': ['einkauf', 'ideen'],
            };
            const out: any[] = [];
            for (const v of values) {
              const path = query.includes("t.file_id IN") ? dbFiles.find((f) => f.id === String(v))?.path : String(v);
              if (path) for (const tg of zettelTags[path] ?? []) out.push({ path, tag: tg });
            }
            return out;
          }
          if (query.includes('FROM tags')) {
            return [{ tag: 'projekt', count: 2 }];
          }
          if (query.includes('FROM files f')) {
            const prefixes = values
              .filter((v: any) => typeof v === 'string' && v.endsWith('%'))
              .map((v: string) => v.slice(0, -1));
            let rows = dbFiles;
            if (prefixes.length > 0) {
              // OR-combined folder sources produce "LIKE ? OR LIKE ?" (P7).
              rows = query.includes(' OR ')
                ? dbFiles.filter(f => prefixes.some(p => f.path.startsWith(p)))
                : dbFiles.filter(f => prefixes.every(p => f.path.startsWith(p)));
            }
            return rows.map(r => ({ ...r }));
          }
          // Rollup enrichment (plan Projektwerkzeug S2): one joined load of the
          // LINKED notes' properties, keyed by path.
          if (query.includes('LEFT JOIN properties')) {
            const out: any[] = [];
            for (const v of values) {
              const f = dbFiles.find(x => x.path === String(v));
              if (!f) continue;
              const props = dbProps[f.id] || [];
              if (props.length === 0) {
                out.push({ path: f.path, title: f.title, mtime_local: f.mtime_local, size_bytes: f.size_bytes, key: null, value: null, type: null });
                continue;
              }
              for (const pr of props) {
                out.push({ path: f.path, title: f.title, mtime_local: f.mtime_local, size_bytes: f.size_bytes, ...pr });
              }
            }
            return out;
          }
          if (query.includes('FROM properties')) {
            // Two callers, two key shapes: the base viewer passes file IDs,
            // getFileProperties joins on files.path. Accept both so a query by
            // path does not silently come back empty.
            const out: any[] = [];
            for (const v of values) {
              const key = String(v);
              const id = dbFiles.some(f => f.id === key) ? key : (dbFiles.find(f => f.path === key)?.id ?? key);
              for (const p of dbProps[id] || []) out.push({ file_id: id, ...p });
            }
            return out;
          }
          return [];
        }
        if (cmd === 'plugin:fs|exists') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          // An empty file is there: '' is a file's text, not its absence.
          return fs[p] !== undefined;
        }
        if (cmd === 'plugin:fs|stat') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          const file = fs[p];
          if (file === undefined) throw new Error('File not found');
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
          // Lets a test read back what really landed on disk.
          (window as any).__writtenFiles = { ...((window as any).__writtenFiles ?? {}), [p.replace('/test-vault/', '')]: fs[p] };
          // Quick-captured Zettel join the query rows (pinboard P4): the files
          // list is otherwise static, so a fresh note would never render.
          const relVault = p.replace('/test-vault/', '');
          if (relVault.startsWith('Zettel/') && relVault.endsWith('.md') && !dbFiles.some(f => f.path === relVault)) {
            dbFiles.push({ id: 'z' + dbFiles.length, path: relVault, title: relVault.split('/').pop()!.replace(/\.md$/i, ''), mtime_local: 1750000020000, size_bytes: 10 });
          }
          return null;
        }
        if (cmd === 'plugin:fs|write_text_file' || cmd === 'plugin:fs|write_file') {
          const rawPath = options?.headers?.path ? decodeURIComponent(options.headers.path) : (args?.path || '');
          const p = rawPath.endsWith('/') ? rawPath.slice(0, -1) : rawPath;
          const str = cmd === 'plugin:fs|write_text_file'
            ? new TextDecoder().decode(new Uint8Array(args))
            : new TextDecoder().decode(new Uint8Array(args.data || args));
          fs[p] = str;
          return null;
        }
        if (cmd === 'plugin:fs|mkdir') {
          const p = args.path.endsWith('/') ? args.path.slice(0, -1) : args.path;
          fs[p] = { isDir: true };
          return null;
        }
        if (cmd === 'plugin:fs|rename') {
          const from = String(args.oldPath).replace(/\/$/, '');
          const to = String(args.newPath).replace(/\/$/, '');
          if (fs[from] !== undefined) {
            fs[to] = fs[from];
            delete fs[from];
          }
          const relFrom = from.replace('/test-vault/', '');
          const relTo = to.replace('/test-vault/', '');
          const row = dbFiles.find(f => f.path === relFrom);
          if (row) {
            row.path = relTo;
            row.title = relTo.split('/').pop()!.replace(/\.md$/i, '');
          }
          return null;
        }
        if (cmd === 'move_to_trash') {
          const p = String(args.path).replace(/\/$/, '');
          delete fs[p];
          const at = dbFiles.findIndex(f => f.path === p.replace('/test-vault/', ''));
          if (at >= 0) dbFiles.splice(at, 1);
          return null;
        }
        if (cmd === 'plugin:fs|watch') return 1;
        if (cmd === 'plugin:fs|unwatch') return null;
        return null;
      },
    };
  });
});

// The file tree hides the .base extension (Base-UX2 P7) — bases are addressed
// by their bare display name, scoped to the file tree to avoid collisions with
// the editor title and the "recently opened" strip above the tree.
async function openBase(page: Page, name: string) {
  const entry = page.getByTestId('file-tree').getByText(name, { exact: true });
  await expect(entry).toBeVisible({ timeout: 10000 });
  await entry.click();
}

// Config redesign 2026-07-18: the panel shows one AREA per tab. Reach a
// non-default area (view is the default) by clicking its icon tab.
const CFG_TAB = {
  view: /^(Ansicht|View)$/,
  columns: /^(Eigenschaften|Properties)$/,
  filter: /^Filter$/,
  sort: /^(Sortierung|Sort)$/,
  source: /^(Datenquelle|Data source)$/,
} as const;
async function configTab(page: Page, area: keyof typeof CFG_TAB) {
  await page.locator('.base-config-panel').getByRole('tab', { name: CFG_TAB[area] }).click();
}

// The database context line is the first child of the document pane, so with a
// zero top margin its chips sat exactly on the toolbar's bottom rule and read
// as colliding with it.
test('The database context line keeps clear of the toolbar rule above it', async ({ page }) => {
  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Projekte"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Projekte"]').click();
  await aside.locator('[data-tree-path="Projekte/Beta.md"]').click();

  const bar = page.getByTestId('note-db-bar');
  await expect(bar).toBeVisible({ timeout: 10000 });
  const toolbar = (await page.getByTestId('editor-toolbar').first().boundingBox())!;
  const chip = (await bar.locator('.pv-dbbar-chip').first().boundingBox())!;
  expect(chip.y, 'the chip overlaps the toolbar rule')
    .toBeGreaterThanOrEqual(toolbar.y + toolbar.height + 4);
});

// --- The sidebar's "Databases" section (plan Befunde 2026-10-06, R3) --------
// It used to be an entry inspector: every column of the view with an editor —
// and for most notes that was the same values the properties section showed
// directly below, in another form (decision E1, variant A). It now shows what
// only the database knows: membership, position, and the columns it COMPUTES.
// A column that is a property of the note is named in one line, not repeated.
const openTreeNote = async (page: Page, folder: string, note: string) => {
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator(`[data-tree-path="${folder}"]`)).toBeVisible({ timeout: 10000 });
  await aside.locator(`[data-tree-path="${folder}"]`).click();
  await aside.locator(`[data-tree-path="${folder}/${note}.md"]`).click();
};

test('Database section: a property column is named once, not repeated, and the pager steps to the neighbour', async ({ page }) => {
  await page.goto('/');
  await openTreeNote(page, 'Projekte', 'Beta');

  const right = page.locator('aside[aria-label="Right Sidebar"]');
  // Sidebar sections remember their open state per device; a fresh profile
  // starts them collapsed, so the section has to be opened first.
  await right.getByRole('button', { name: /Datenbanken|Databases/ }).click();
  const block = right.getByTestId('db-membership').first();
  await expect(block).toBeVisible({ timeout: 10000 });

  // Beta's `status: paused` is a property of the note: it stands under
  // Properties and nowhere in this section. The section says where it went.
  await expect(right.getByTestId('db-membership').filter({ hasText: 'paused' })).toHaveCount(0);
  await expect(right.getByTestId('db-under-properties').first()).toContainText(/Status/);
  // No editor of any kind is left in the section.
  await expect(right.locator('.pv-dbinsp input, .pv-dbinsp textarea, .pv-dbinsp select')).toHaveCount(0);

  // Position in the view, and a step to the neighbour.
  const pos = right.locator('.pv-dbinsp-pos').first();
  await expect(pos).toHaveText(/[0-9]+ . [0-9]+/);
  const before = await pos.innerText();
  await right.getByRole('button', { name: /Nächster Eintrag|Next entry/i }).first().click();
  await expect(right.locator('.pv-dbinsp-pos').first()).not.toHaveText(before);
});

test('Database section: the computed columns of the database are rows of the one row grammar', async ({ page }) => {
  await page.goto('/');
  // ACME is a row of the customer database, which computes two columns for it:
  // `projekte` (the notes whose `kunde` points here) and `offen` (a rollup over
  // those). Neither stands in ACME's file.
  await openTreeNote(page, 'Kunden', 'ACME');

  const right = page.locator('aside[aria-label="Right Sidebar"]');
  await right.getByRole('button', { name: /Datenbanken|Databases/ }).click();
  const reverse = right.locator('[data-testid="db-computed"][data-column="projekte"]');
  const rollup = right.locator('[data-testid="db-computed"][data-column="offen"]');
  await expect(reverse).toBeVisible({ timeout: 10000 });
  await expect(reverse).toContainText('Alpha');
  await expect(rollup).toContainText('1');
  // The same four-part row as a property: icon, name, value, edge.
  for (const row of [reverse, rollup]) {
    await expect(row).toHaveClass(/pv-prow/);
    await expect(row.locator('> .pv-prow-icon, > .pv-prow-name, > .pv-prow-value, > .pv-prow-edge')).toHaveCount(4);
  }
  // `file.name` is the note's own title: not a row here.
  await expect(right.locator('[data-testid="db-computed"][data-column="file.name"]')).toHaveCount(0);
});

// --- The right column's mechanics (plan Befunde 2026-10-06, R1/R2, section 6)
// The same note used to show two layouts depending on whether the panel
// happened to scroll: the step was measured on the CONTENT box, which a
// scrollbar narrows by 11 px. And a collapsed section's heading sat 8 px
// further in than an expanded one's. Both are pinned here at the three widths
// the plan names: 250 (the old default), 300 (the new one) and 340.
const longTag = 'typ/ein-sehr-langer-schlagwortname-der-in-keine-zeile-passt';
const longText = 'Ein Wert, der deutlich länger ist als die Spalte breit und deshalb umbrechen muss, statt abgeschnitten zu werden.';

for (const [width, step] of [[250, 'compact'], [300, 'comfortable'], [340, 'comfortable']] as const) {
  test(`Right column at ${width}px: one step with and without scrollbar, the heads stay put, no value is cut`, async ({ page }) => {
    await page.addInitScript(([w, tag, text]) => {
      localStorage.setItem('plainva-right-sidebar-width', String(w));
      // A width somebody dragged — otherwise a stored 250 is read as the old
      // default and replaced by the new one.
      localStorage.setItem('plainva-right-sidebar-width-chosen', '1');
      for (const id of ['calendar', 'journal', 'outline', 'graph', 'databases', 'backlinks', 'properties']) {
        localStorage.setItem(`plainva-right-panel-open-${id}`, 'false');
      }
      (window as any).mockFs['/test-vault/Projekte/Beta.md'] = [
        '---', 'type: Note', 'status: paused', 'prio: 1', `tags:\n  - ${tag}\n  - kurz`, 'date: 2026-09-24',
        `beschreibung: "${text}"`, 'erledigt: false', 'parent: "[[Alpha]]"', '---', '# Beta', '',
      ].join('\n');
    }, [width, longTag, longText] as const);
    // A short window, so that opening the sections is certain to make the
    // panel scroll.
    await page.setViewportSize({ width: 1280, height: 560 });
    await page.goto('/');
    await openTreeNote(page, 'Projekte', 'Beta');

    const root = page.locator('.pv-side-right');
    await expect(root).toHaveAttribute('data-side-step', step, { timeout: 10000 });
    await expect(root.locator('.pv-side-section-header', { hasText: /Eigenschaften|Properties/ })).toBeVisible({ timeout: 10000 });

    const measure = () => root.evaluate((el) => {
      const heads: Record<string, { title: number; count: number; left: number }> = {};
      for (const head of el.querySelectorAll<HTMLElement>('.pv-side-section-header')) {
        const title = head.querySelector<HTMLElement>('.pv-side-section-title')!;
        const count = head.querySelector<HTMLElement>('.pv-side-section-count')!;
        heads[title.textContent ?? ''] = {
          title: Math.round(title.getBoundingClientRect().left),
          count: Math.round(count.getBoundingClientRect().right),
          left: Math.round(head.getBoundingClientRect().left),
        };
      }
      return {
        step: el.getAttribute('data-side-step'),
        scrolls: el.scrollHeight > el.clientHeight + 1,
        contentWidth: el.clientWidth,
        heads,
      };
    });

    // 1) Everything collapsed: the panel does not scroll.
    const collapsed = await measure();
    expect(collapsed.scrolls, 'the collapsed panel must fit the window').toBe(false);
    expect(Object.keys(collapsed.heads).length).toBeGreaterThanOrEqual(3);

    // 2) Sections open: it scrolls.
    await root.getByRole('button', { name: /Datenbanken|Databases/ }).click();
    await root.getByRole('button', { name: /Eigenschaften|Properties/ }).click();
    await expect(root.locator('.pv-props .pv-prow').first()).toBeVisible({ timeout: 10000 });
    await expect(root.getByTestId('db-membership').first()).toBeVisible({ timeout: 10000 });
    const open = await measure();
    expect(open.scrolls, 'the open panel must scroll, or this test proves nothing').toBe(true);

    // The step is the column's: a scrollbar cannot change it, and the rows are
    // laid out in the same width either way.
    expect(open.step).toBe(collapsed.step);
    expect(open.contentWidth).toBe(collapsed.contentWidth);
    // Every head — title and count slot — stands where it stood collapsed.
    for (const [name, at] of Object.entries(collapsed.heads)) {
      expect(open.heads[name], `the head "${name}" moved when sections opened`).toEqual(at);
    }

    // Name beside the value in the comfortable step, above it below — for every
    // row of the column at once, the database section's included.
    const stacked = await root.evaluate((el) => [...el.querySelectorAll<HTMLElement>('.pv-prow')].map((row) => {
      const name = row.querySelector<HTMLElement>(':scope > .pv-prow-name')!.getBoundingClientRect();
      const value = row.querySelector<HTMLElement>(':scope > .pv-prow-value')!.getBoundingClientRect();
      return value.top >= name.bottom - 1;
    }));
    expect(stacked.length).toBeGreaterThan(5);
    expect(new Set(stacked).size, 'rows of one column in two layouts').toBe(1);
    expect(stacked[0]).toBe(step !== 'comfortable');

    // Every value of the properties starts at the same left edge.
    const valueEdges = await root.evaluate((el) => [...el.querySelectorAll<HTMLElement>('.pv-props .pv-prow > .pv-prow-value')].map((value) => {
      const style = getComputedStyle(value);
      return Math.round(value.getBoundingClientRect().left + parseFloat(style.paddingLeft));
    }));
    expect(new Set(valueEdges).size, `value edges: ${valueEdges.join(', ')}`).toBe(1);

    // Nothing is cut without saying so: what is wider than its box and hides
    // the rest must draw an ellipsis, and the column never scrolls sideways.
    const cut = await root.evaluate((el) => {
      const out: string[] = [];
      if (el.scrollWidth > el.clientWidth + 1) {
        // Name what sticks out, innermost first — "it scrolls" alone sends
        // whoever reads this hunting.
        const edge = el.getBoundingClientRect().left + el.clientLeft + el.clientWidth;
        const over = [...el.querySelectorAll<HTMLElement>('*')].filter((node) => node.getBoundingClientRect().right > edge + 1);
        const inner = over.filter((node) => !over.some((other) => other !== node && node.contains(other)));
        out.push(`the column scrolls sideways: ${inner.slice(0, 5).map((node) => `${node.tagName.toLowerCase()}.${String(node.className)}`).join(' | ')}`);
      }
      for (const node of el.querySelectorAll<HTMLElement>('.pv-prow *, .pv-prow-line *, .pv-prow-group *, .pv-side-section-header *')) {
        const style = getComputedStyle(node);
        if (style.opacity === '0' || style.display === 'none' || node.clientWidth === 0) continue;
        if (node.scrollWidth <= node.clientWidth + 1) continue;
        if (style.overflowX !== 'hidden' && style.overflowX !== 'clip') continue;
        if (style.textOverflow === 'ellipsis') continue;
        out.push(`${node.tagName.toLowerCase()}.${node.className} "${(node.textContent || (node as HTMLInputElement).value || '').slice(0, 30)}"`);
      }
      return out;
    });
    expect(cut, `cut without an ellipsis:\n${cut.join('\n')}`).toEqual([]);

    // The long tag: one chip, shortened with an ellipsis, the whole name in its
    // tooltip. The long text: all of it on screen, over several lines.
    const chip = root.locator('.pv-props .pv-chip', { hasText: 'schlagwortname' });
    await expect(chip).toHaveAttribute('data-tip', longTag);
    const label = chip.locator('.pv-chip-text');
    expect(await label.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
    expect(await label.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    const chipBox = (await chip.boundingBox())!;
    const rowBox = (await root.locator('.pv-prow[data-prop="tags"] > .pv-prow-value').boundingBox())!;
    expect(chipBox.x + chipBox.width).toBeLessThanOrEqual(rowBox.x + rowBox.width + 1);

    const text = root.locator('.pv-prow[data-prop="beschreibung"] > .pv-prow-value textarea');
    await expect(text).toHaveValue(longText);
    expect(await text.evaluate((el) => el.scrollHeight <= el.clientHeight + 1 && el.clientHeight > 30), 'the text field shows every line').toBe(true);

    // The date in its long form (the year written out, a weekday), not two
    // letters of it.
    const date = root.locator('.pv-prow[data-prop="date"] .pv-prow-date');
    await expect(date).toContainText('2026');
    expect(await date.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  });
}

test('Right column: a fresh window opens at 300px, a stored old default follows, a dragged width stays', async ({ page }) => {
  // Decision E2. The old default (250) was written back on every start, so it
  // is stored in every existing window without anyone having chosen it.
  const seeds: Array<[Record<string, string>, number]> = [
    [{}, 300],
    [{ 'plainva-right-sidebar-width': '250' }, 300],
    [{ 'plainva-right-sidebar-width': '250', 'plainva-right-sidebar-width-chosen': '1' }, 250],
    [{ 'plainva-right-sidebar-width': '410' }, 410],
  ];
  for (const [seed, expected] of seeds) {
    // Init scripts add up over the loop and run in order; each one clears the
    // two keys first, so the last one registered is the state of this load.
    await page.addInitScript((entries) => {
      for (const key of ['plainva-right-sidebar-width', 'plainva-right-sidebar-width-chosen']) localStorage.removeItem(key);
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }, seed);
    await page.goto('/');
    const aside = page.locator('aside[aria-label="Right Sidebar"]');
    await expect(aside).toBeVisible({ timeout: 10000 });
    expect(Math.round((await aside.boundingBox())!.width), JSON.stringify(seed)).toBe(expected);
  }
});

test('Base table: rows render, filter row narrows, sort rule flips order', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();
  await expect(table.getByText('Beta')).toBeVisible();
  await expect(table.getByText('Gamma')).toBeVisible();

  // Open the config panel.
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();

  // Add a sort rule (defaults to the first free column = file.name, ASC) and
  // flip its direction — the first data row becomes Gamma.
  await configTab(page, 'sort');
  await page.getByRole('button', { name: /Sortierung hinzufügen|Add sort/ }).click();
  await expect(table.locator('tbody tr').first()).toContainText('Alpha');
  await page.getByRole('button', { name: /Aufsteigend|Ascending/ }).click();
  await expect(table.locator('tbody tr').first()).toContainText('Gamma');

  // Add a property filter status == active via the draft row.
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'active', exact: true }).click();

  await expect(table.getByText('Beta')).not.toBeVisible();
  await expect(table.getByText('Alpha')).toBeVisible();
  await expect(table.getByText('Gamma')).toBeVisible();
});

test('metadata filters remain editable from an empty condition and preserve unknown icons', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: /^(Farbstreifen|Header color)$/ }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: '#aabbcc', exact: true }).click();
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  await expect(page.locator('table tbody')).toContainText('Alpha');
  await page.getByRole('button', { name: /Filter bearbeiten|Edit filter/ }).click();
  const row = page.locator('.base-cfg-filterrow').first();
  await row.getByRole('button', { name: /Filteroperator|Filter operator/ }).click();
  await page.getByRole('option', { name: /^(ist leer|is empty)$/ }).click();
  await expect(page.locator('table tbody')).toContainText('Gamma');
  await row.getByRole('button', { name: /Filteroperator|Filter operator/ }).click();
  await page.getByRole('option', { name: /^(ist|is)$/ }).click();
  await row.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: '#2a7f7b', exact: true }).click();
  await expect(page.locator('table tbody')).toContainText('Beta');
  await row.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Icon', exact: true }).click();
  await row.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'lucide:future-icon', exact: true }).click();
  await expect(page.locator('table tbody tr')).toHaveCount(1);
  const yaml = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(yaml).toContain('note.plainva.icon == "lucide:future-icon"');
});

// Maintainer report 2026-07-03: filtering tags "is typ/tagebuch" emptied the view
// although every row carried the tag (the predicate stringified the list), and the
// value dropdown then degraded to a text input because its options were derived
// from the (now empty) filtered rows instead of the source.
// Issue #34: "Creating a new entry … doesn't allow you to choose a name or
// rename it or delete it, other than by renaming or deleting the linked file."
// No base view had a row menu, and the peek hides the editor's ⋮.
test('Base table: right-clicking a row renames the entry and carries its heading', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();
  await table.locator('tbody tr').filter({ hasText: 'Alpha' }).click({ button: 'right' });

  await page.getByRole('menuitem', { name: /Umbenennen|Rename/ }).click();
  const dlg = page.getByRole('dialog', { name: /Umbenennen|Rename/ });
  await expect(dlg).toBeVisible();
  const input = dlg.getByRole('textbox');
  await expect(input).toHaveValue('Alpha');
  await input.fill('Fencing quote');
  await dlg.getByRole('button', { name: /Confirm|Bestätigen/ }).click();

  // The rename runs write → move → reindex, so poll the disk rather than
  // reading it once (a single read raced the move under full-suite load).
  await expect
    .poll(() =>
      page.evaluate(() => '/test-vault/Projekte/Alpha.md' in (window as any).mockFs),
    )
    .toBe(false);
  // The heading mirrored the file name, so it travels with it — otherwise the
  // note would still call itself "Alpha" in its own text.
  const renamed = await page.evaluate(
    () => (window as any).mockFs['/test-vault/Projekte/Fencing quote.md'] as string,
  );
  expect(renamed).toContain('# Fencing quote');
});

test('Base filter on a list property: "is" matches membership and the value dropdown survives', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();

  // Add the filter tags == typ/tagebuch via the config panel's draft row.
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await expect(page.getByRole('option', { name: /^Tags · (whole note|ganze Notiz)$/ })).toBeVisible();
  await page.getByRole('option', { name: /^Tags · (property|Eigenschaft)$/ }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'typ/tagebuch', exact: true }).click();

  // Rows carrying the tag stay; only the untagged row disappears.
  await expect(table.getByText('Gamma')).not.toBeVisible();
  await expect(table.getByText('Alpha')).toBeVisible();
  await expect(table.getByText('Beta')).toBeVisible();

  // Committed rules render as chip sentences (config redesign P4); click the
  // chip to re-open its editor. The value editor is still a dropdown and still
  // offers the full source vocabulary (not just the surviving values).
  await page.locator('.base-cfg-chipsentence').first().click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await expect(page.getByRole('option', { name: 'thema/psyche', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
});

test('Base board: pointer drag moves a card and writes the frontmatter', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');

  // Wait for the two group columns and the card.
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  const pausedHeader = page.getByText('paused', { exact: true }).first();
  await expect(pausedHeader).toBeVisible();

  const cardBox = (await card.boundingBox())!;
  const targetBox = (await pausedHeader.boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.up();

  // The drop wrote the new group value into the note's frontmatter.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('status: paused');
});

test('Base board: a card whose note refuses the write goes back to its column and says why', async ({ page }) => {
  await page.goto('/');
  // A block at the top of the note that is a YAML list: nothing a property can
  // be written into. The index still lists the note under "active".
  const refused = '---\n- a\n- list\n---\n# Alpha\n';
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Projekte/Alpha.md'] = text; }, refused);
  await openBase(page, 'Board');

  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  const pausedHeader = page.getByText('paused', { exact: true }).first();
  await expect(pausedHeader).toBeVisible();
  await expect(page.getByTestId('board-col-count-active')).toHaveText('2');
  await expect(page.getByTestId('board-col-count-paused')).toHaveText('1');

  const cardBox = (await card.boundingBox())!;
  const targetBox = (await pausedHeader.boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.up();

  // One sentence says why (the card used to stay in the new column, and the
  // failure went to the console), …
  await expect(
    page.locator('.pv-toast--error', { hasText: /Property could not be saved|Eigenschaft konnte nicht gespeichert werden/ }),
  ).toHaveCount(1);
  // … the card is back in the column the note puts it in, …
  await expect(page.getByTestId('board-col-count-active')).toHaveText('2');
  await expect(page.getByTestId('board-col-count-paused')).toHaveText('1');
  // … and the note is what it was, byte for byte.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'])).toBe(refused);
});

test('Base board: dragging a column header reorders the group options (report 2026-07-07)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');

  const activeHeader = page.getByText('active', { exact: true }).first();
  const pausedHeader = page.getByText('paused', { exact: true }).first();
  await expect(activeHeader).toBeVisible({ timeout: 10000 });
  await expect(pausedHeader).toBeVisible();

  // Options start [active, paused]; drag the "paused" header left onto "active".
  const from = (await pausedHeader.boundingBox())!;
  const to = (await activeHeader.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 3 }); // arm the drag
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();

  // The select options were reordered in the .base (dropdowns everywhere follow).
  await expect
    .poll(async () => {
      const y = (await page.evaluate(() => (window as any).mockFs['/test-vault/Board.base'])) as string;
      return y.indexOf('value: paused') < y.indexOf('value: active');
    })
    .toBe(true);
});

test('Base board: a column dragged while the head search hides another keeps the hidden column in its place (0.8.4 to 0.8.7)', async ({ page }) => {
  // A text board remembers its columns under boardColumnOrder; the board
  // wrote the shown columns only, and the order of a column the search hid
  // was gone. The shown ones take the places shown ones held now.
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Textboard.base'] = [
      'filters:', '  and:', '    - file.folder == "Projekte"',
      'views:', '  - type: table', '    name: Textboard', '    order:', '      - file.name', '      - note.status',
      '    plainva:', '      render: board', '      groupBy: status',
      '      boardColumnOrder:', '        - active', '        - done', '        - paused', '',
    ].join('\n');
    fs['/test-vault/Projekte/Alpha.md'] = '---\nstatus: active\n---\n# Alpha\n\nSonderfall.\n';
    fs['/test-vault/Projekte/Beta.md'] = '---\nstatus: paused\n---\n# Beta\n\nSonderfall.\n';
    fs['/test-vault/Projekte/Gamma.md'] = '---\nstatus: done\n---\n# Gamma\n';
    (window as any).__dbProps['3'][0] = { key: 'status', value: 'done', type: 'text' };
  });
  await page.goto('/');
  await openBase(page, 'Textboard');
  const header = (name: string) => page.getByText(name, { exact: true }).first();
  await expect(header('done')).toBeVisible({ timeout: 10000 });
  await page.getByTestId('base-search-toggle').click();
  await page.getByTestId('base-search').locator('input').fill('Sonderfall');
  await expect(header('done')).toHaveCount(0);
  const from = (await header('paused').boundingBox())!;
  const to = (await header('active').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  const columns = async () => orderOf(String(await page.evaluate(() => (window as any).mockFs['/test-vault/Textboard.base'])), 'boardColumnOrder');
  // "No value" closes every board, as at main.
  await expect.poll(columns).toEqual(['paused', 'done', 'active', '__UNGROUPED__']);
});

test('Base board: a column the head search hides and that was never saved stays before "No value" after a column drag (B17)', async ({ page }) => {
  // "done" was never saved: it stood after the saved columns and before "No
  // value". A drag with the search hiding it wrote the shown columns with
  // "No value" among them, and "done" fell behind "No value".
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Textboard.base'] = [
      'filters:', '  and:', '    - file.folder == "Projekte"',
      'views:', '  - type: table', '    name: Textboard', '    order:', '      - file.name', '      - note.status',
      '    plainva:', '      render: board', '      groupBy: status',
      '      boardColumnOrder:', '        - active', '        - paused', '',
    ].join('\n');
    fs['/test-vault/Projekte/Alpha.md'] = '---\nstatus: active\n---\n# Alpha\n\nSonderfall.\n';
    fs['/test-vault/Projekte/Beta.md'] = '---\nstatus: paused\n---\n# Beta\n\nSonderfall.\n';
    fs['/test-vault/Projekte/Gamma.md'] = '---\nstatus: done\n---\n# Gamma\n';
    (window as any).__dbProps['3'][0] = { key: 'status', value: 'done', type: 'text' };
  });
  await page.goto('/');
  await openBase(page, 'Textboard');
  const header = (name: string) => page.getByText(name, { exact: true }).first();
  await expect(header('done')).toBeVisible({ timeout: 10000 });
  await page.getByTestId('base-search-toggle').click();
  await page.getByTestId('base-search').locator('input').fill('Sonderfall');
  await expect(header('done')).toHaveCount(0);
  const from = (await header('paused').boundingBox())!;
  const to = (await header('active').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  const columns = async () => orderOf(String(await page.evaluate(() => (window as any).mockFs['/test-vault/Textboard.base'])), 'boardColumnOrder');
  await expect.poll(columns).toEqual(['paused', 'active', 'done', '__UNGROUPED__']);
});

test('Base board: a column drag keeps what another device changed in another view of the file meanwhile (B20)', async ({ page }) => {
  // The database wrote the copy of the whole .base it loaded on opening: a
  // view another device changed after that came back as it was.
  const lines = (sortLines: string[]) => [
    'filters:', '  and:', '    - file.folder == "Projekte"',
    'views:', '  - type: table', '    name: Textboard', '    order:', '      - file.name', '      - note.status',
    '    plainva:', '      render: board', '      groupBy: status',
    '      boardColumnOrder:', '        - active', '        - done', '        - paused',
    '  - type: table', '    name: Liste', '    order:', '      - file.name', ...sortLines, '',
  ].join('\n');
  await page.addInitScript((text) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Textboard.base'] = text;
    fs['/test-vault/Projekte/Alpha.md'] = '---\nstatus: active\n---\n# Alpha\n';
    fs['/test-vault/Projekte/Beta.md'] = '---\nstatus: paused\n---\n# Beta\n';
    fs['/test-vault/Projekte/Gamma.md'] = '---\nstatus: done\n---\n# Gamma\n';
    (window as any).__dbProps['3'][0] = { key: 'status', value: 'done', type: 'text' };
  }, lines([]));
  await page.goto('/');
  await openBase(page, 'Textboard');
  const header = (name: string) => page.getByText(name, { exact: true }).first();
  await expect(header('done')).toBeVisible({ timeout: 10000 });
  // Another device sorts "Liste"; the file changes under the open database.
  const sorted = lines(['    sort:', '      - property: file.name', '        direction: DESC']);
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Textboard.base'] = text; }, sorted);
  const from = (await header('paused').boundingBox())!;
  const to = (await header('active').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 8, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 });
  await page.mouse.up();
  const file = async () => String(await page.evaluate(() => (window as any).mockFs['/test-vault/Textboard.base']));
  // The board's list only: the next view follows it in this file.
  const saved = async () => orderOf((await file()).split('  - type: table\n    name: Liste')[0], 'boardColumnOrder');
  await expect.poll(saved).toEqual(['paused', 'active', 'done', '__UNGROUPED__']);
  expect(await file()).toContain('direction: DESC');
});

test('Base: a database file emptied elsewhere reads as a database without views, and a view added then lands (B20)', async ({ page }) => {
  // The screen kept the database it showed before the file was emptied, and
  // measured every change against views the file no longer held: each one was
  // refused, until the database was opened again.
  const text = [
    'views:', '  - type: table', '    name: Textboard', '    order:', '      - file.name', '      - note.status',
    '    plainva:', '      render: board', '      groupBy: status', '',
  ].join('\n');
  await page.addInitScript((t) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Textboard.base'] = t;
    fs['/test-vault/Projekte/Alpha.md'] = '---\nstatus: active\n---\n# Alpha\n';
  }, text);
  await page.goto('/');
  await openBase(page, 'Textboard');
  const head = page.locator('.base-view-tab', { hasText: 'Textboard' });
  await expect(head).toBeVisible({ timeout: 10000 });
  // Another program empties the file; the watcher reports it.
  await page.evaluate(() => {
    (window as any).mockFs['/test-vault/Textboard.base'] = '';
    window.dispatchEvent(new CustomEvent('plainva-external-update', { detail: { path: 'Textboard.base', vaultPath: '/test-vault' } }));
  });
  // The database shows what the file holds now: no view called "Textboard".
  await expect(head).toHaveCount(0);
  await page.locator('button.base-view-add').click();
  await page.getByText(/^\s*(Galerie|Gallery)\s*$/).first().click();
  const file = async () => String(await page.evaluate(() => (window as any).mockFs['/test-vault/Textboard.base']));
  await expect.poll(file).toContain('type: cards');
  expect(await file()).not.toContain('name: Textboard');
});

test('Base board: color mode "column" tints the whole column and persists (WP3)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  await expect(page.getByText('active', { exact: true }).first()).toBeVisible({ timeout: 10000 });

  // The "active" column div is the header's parent; read its inline style.
  const colStyle = () =>
    page.evaluate(() => {
      const header = document.querySelector('[data-testid="board-col-header-active"]');
      return (header?.parentElement as HTMLElement | null)?.getAttribute('style') ?? '';
    });
  // Starts neutral (chip mode is the default).
  expect(await colStyle()).toContain('var(--bg-secondary)');

  // Open the config panel and switch the column color to "whole list".
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await page.getByRole('button', { name: /^(Spaltenfarbe|Column color)$/ }).click();
  await page.getByRole('option', { name: /^(Ganze Liste|Whole list)$/ }).click();

  // The .base persists boardColorMode: column under the view's plainva namespace.
  await expect
    .poll(async () => {
      const y = (await page.evaluate(() => (window as any).mockFs['/test-vault/Board.base'])) as string;
      return typeof y === 'string' && y.includes('boardColorMode: column');
    })
    .toBe(true);

  // The whole column is now tinted with a chip palette token.
  await expect.poll(colStyle).toContain('var(--chip-');
});

test('Base wizard: new database via source step, live match count, created file opens', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('aside').getByText('Cockpit', { exact: true })).toBeVisible({ timeout: 10000 });

  // Trigger "new database" via the same window event the sidebar menu uses,
  // then name it in the inline (autofocused) input.
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-new-item', { detail: { kind: 'base' } })));
  const nameField = page.getByPlaceholder(/Base-Name|Base name/);
  await nameField.fill('Neu');
  await nameField.press('Enter');

  // The wizard opens; no file exists yet.
  await expect(page.getByText(/Neue Datenbank|New database/).first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Neu.base'])).toBeUndefined();

  // Pick the folder via the BROWSABLE picker (2026-07-17): it walks the live
  // file system, so the click descends into "Projekte" and the footer button
  // confirms it — the probe query then reports the matching notes.
  await page.getByRole('button', { name: /Ordner auswählen…|Choose folder…/ }).click();
  await page.locator('.pv-modal').getByText('Projekte', { exact: true }).click();
  await page.getByRole('button', { name: /Diesen Ordner verwenden|Use this folder/ }).click();
  await expect(page.getByText(/3 (Notizen|notes)/)).toBeVisible();

  // The found properties are preselected; create the database.
  await expect(page.getByText('status', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: /Datenbank erstellen|Create database/ }).click();

  await expect.poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Neu.base'])).toContain('file.folder == "Projekte"');
  // The new base opened in the viewer and shows the matching rows (link chips
  // may repeat a file name, hence .first()).
  await expect(page.locator('table').getByText('Alpha').first()).toBeVisible();
});

test('File tree shows bases without the .base extension (P7)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('aside').getByText('Cockpit', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.locator('aside').getByText('Cockpit.base', { exact: true })).toHaveCount(0);
});

test('Base table: a single click starts inline editing and saves (P3)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  const row = page.locator('tr', { hasText: 'Alpha' });
  await row.getByText('active', { exact: true }).click();
  // The row now also carries the selection checkbox — say which field is meant.
  // Since issue 118 a text cell is edited in a field that grows with its text.
  const input = row.locator('td:not(.pv-selcol) textarea');
  await expect(input).toBeVisible();
  await input.fill('review');
  await input.press('Enter');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('status: review');
});

test('Base table: a long text cell is edited at its full height, and stays one value (issue 118)', async ({ page }) => {
  const LONG = 'A long value that wraps over several lines while it is read and has to stay just as readable while it is being changed in the table';
  await page.goto('/');
  await openBase(page, 'Cockpit');
  const row = page.locator('tr', { hasText: 'Alpha' });
  await row.getByText('active', { exact: true }).click();
  const field = row.locator('td:not(.pv-selcol) textarea');
  await expect(field).toBeFocused();
  const oneLine = (await field.boundingBox())!.height;

  // Typed text wraps at the cell's width and the field grows with it — no
  // scrolling inside the field, no single line cut off at its edge.
  await field.fill(LONG);
  await expect.poll(async () => (await field.boundingBox())!.height).toBeGreaterThan(oneLine * 1.8);
  expect(await field.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);

  // A pasted paragraph stays ONE value: its line break becomes a space.
  await field.fill('first line\nsecond line');
  await expect(field).toHaveValue('first line second line');

  // Escape discards; Enter saves, as it always did.
  await field.press('Escape');
  await expect(row.locator('td:not(.pv-selcol) textarea')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'] as string)).toContain('status: active');
  await row.getByText('active', { exact: true }).click();
  await row.locator('td:not(.pv-selcol) textarea').fill(LONG);
  await row.locator('td:not(.pv-selcol) textarea').press('Enter');
  // The frontmatter writer folds a long plain scalar at 80 columns (valid YAML,
  // one value); read it back the way a YAML reader does.
  await expect
    .poll(async () => (await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'] as string)).replace(/\s+/g, ' '))
    .toContain(`status: ${LONG}`);
});

/**
 * A board card takes the NOTE's colour (finding 2026-09-19: "colour the whole
 * card, like on the pinboard"). The handbook says a note's colour "applies
 * everywhere the note appears"; the board drew every card on the plain ground.
 * The fixture's first two notes carry `plainva.header_color`, the third none.
 */
test('Base board: a card is tinted with the note colour, and "Color" in its menu writes it', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  await expect(page.getByTestId('base-row').first()).toBeVisible({ timeout: 10000 });

  // "#ABC" in the frontmatter reads as #aabbcc - the same normalisation the database filter applies.
  const tinted = page.locator('[data-testid="base-row"][data-card-color="#aabbcc"]');
  await expect(tinted).toHaveCount(1);
  expect(await tinted.getAttribute('style')).toContain('color-mix(in srgb, #aabbcc calc(var(--pinboard-tint, 16) * 1%), var(--bg-primary))');
  const plain = page.locator('[data-testid="base-row"]:not([data-card-color])').first();
  await expect(plain).toBeVisible();
  expect(await plain.getAttribute('style')).toContain('background: var(--bg-primary)');

  // The entry menu offers the colour where the colour shows; picking one writes plainva.header_color.
  const title = (await plain.locator('[data-tip]').first().getAttribute('data-tip'))!;
  await plain.click({ button: 'right' });
  await page.getByTestId('base-entry-color').click();
  await page.locator('.pv-popover button[aria-label]').first().click();
  await expect
    .poll(async () => {
      const files = (await page.evaluate(() => (window as any).mockFs)) as Record<string, unknown>;
      const path = Object.keys(files).find((p) => p.endsWith(`/${title}.md`));
      return typeof files[path ?? ''] === 'string' && (files[path!] as string).includes('header_color');
    })
    .toBe(true);
});

/**
 * One search field for EVERY view (finding 2026-09-19). Only the pinboard had
 * one; it now sits in the header all views share and narrows the rows before
 * any view sees them. Same field, same hook - the pinboard's.
 */
test('Base: the header search narrows the board by name and by what it groups by, counts the hits and clears with Escape', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  const cards = page.getByTestId('base-row');
  await expect(cards.first()).toBeVisible({ timeout: 10000 });
  const total = await cards.count();
  expect(total).toBeGreaterThan(1);

  // The field is a row UNDER the head now, opened by the magnifier beside
  // "Configure" — so its place never depends on how many views a database has
  // (finding 2026-09-22).
  const toggle = page.getByTestId('base-search-toggle');
  const headBox = await page.getByTestId('base-search-toggle').boundingBox();
  await toggle.click();
  const field = page.getByTestId('base-search').locator('input');
  const rowBox = await page.getByTestId('base-search').boundingBox();
  expect(rowBox!.y).toBeGreaterThan(headBox!.y);
  await field.fill('alpha');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Alpha');
  await expect(page.getByTestId('base-search-count')).toHaveText(new RegExp(`^1 (of|von) ${total}$`));

  // What the board groups by is on screen as the column head, so it matches too - not only the name.
  await field.fill('paused');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Beta');

  // Escape clears, and the field stays where it is.
  await field.press('Escape');
  await expect(field).toHaveValue('');
  await expect(cards).toHaveCount(total);
  await expect(page.getByTestId('base-search-count')).toHaveCount(0);

  // Closing takes the filter with it: a query nobody can see is how a list
  // comes to look broken.
  await field.fill('alpha');
  await expect(cards).toHaveCount(1);
  await toggle.click();
  await expect(page.getByTestId('base-search')).toHaveCount(0);
  await expect(cards).toHaveCount(total);
});

/**
 * The field GROWS with its row (plan Befunde 2026-09-24, E18). The row had the
 * right place and no width: the input fell back to the browser's 20
 * characters, about 155px, and cut its own placeholder in a 1700px window.
 * Measured on the FIELD, not the row, with two views and with eight — the row
 * must not care how many views sit above it.
 */
for (const [base, views] of [['MultiView', 2], ['EightViews', 8]] as const) {
  test(`Base: the search field grows with its row, the counter ends the row, a second Escape closes it (${views} views)`, async ({ page }) => {
    await page.goto('/');
    await openBase(page, base);
    await expect(page.locator('table').getByText('Alpha')).toBeVisible({ timeout: 10000 });

    await page.getByTestId('base-search-toggle').click();
    const row = page.getByTestId('base-search');
    const field = row.locator('.pv-searchfield');
    const input = row.locator('input');
    await expect(input).toBeFocused();

    const rem = await page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
    const fieldBox = (await field.boundingBox())!;
    const rowBox = (await row.boundingBox())!;
    expect(fieldBox.width, 'at least 16rem').toBeGreaterThanOrEqual(16 * rem - 1);
    expect(fieldBox.width, 'at most 40rem').toBeLessThanOrEqual(40 * rem + 1);
    // Room to spare in this window: it takes all 40rem rather than a sliver.
    expect(fieldBox.width).toBeGreaterThan(Math.min(40 * rem, rowBox.width * 0.5) - 1);
    // The placeholder is readable in full.
    expect(
      await input.evaluate((el: HTMLInputElement) => {
        const ctx = document.createElement('canvas').getContext('2d')!;
        const cs = getComputedStyle(el);
        ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
        return ctx.measureText(el.placeholder).width <= el.clientWidth;
      }),
    ).toBe(true);

    // The row carries the mockup's ground and line.
    const colors = await row.evaluate((el) => {
      const probe = document.createElement('div');
      probe.style.background = 'var(--bg-secondary)';
      probe.style.borderColor = 'var(--border-color)';
      document.body.appendChild(probe);
      const want = { bg: getComputedStyle(probe).backgroundColor, line: getComputedStyle(probe).borderTopColor };
      probe.remove();
      const cs = getComputedStyle(el);
      return { bg: cs.backgroundColor, line: cs.borderBottomColor, want };
    });
    expect(colors.bg).toBe(colors.want.bg);
    expect(colors.line).toBe(colors.want.line);

    // The counter stands at the END of the row, not glued to the field.
    await input.fill('a');
    const count = page.getByTestId('base-search-count');
    await expect(count).toBeVisible();
    const countBox = (await count.boundingBox())!;
    const padRight = parseFloat(await row.evaluate((el) => getComputedStyle(el).paddingRight));
    expect(Math.abs(countBox.x + countBox.width - (rowBox.x + rowBox.width - padRight))).toBeLessThan(2);
    expect(countBox.x).toBeGreaterThan(fieldBox.x + fieldBox.width);

    // Escape clears first, the second one closes the row and returns the focus.
    await input.press('Escape');
    await expect(input).toHaveValue('');
    await expect(row).toBeVisible();
    await input.press('Escape');
    await expect(row).toHaveCount(0);
    await expect(page.getByTestId('base-search-toggle')).toBeFocused();
  });
}

test('Base board: swimlanes — a row per lane value, a drop on a cell writes column and lane (issue #83)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'LaneBoard');

  // Three lanes: ACME (Alpha), Nirgendwo (Gamma), no value (Beta), each with the
  // active/paused columns of the board.
  const acme = page.getByTestId('board-lane-ACME');
  await expect(acme).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('board-lane-Nirgendwo')).toBeVisible();
  await expect(page.getByTestId('board-lane-__UNGROUPED__')).toBeVisible();
  await expect(acme.getByText('Alpha', { exact: true })).toBeVisible();
  await expect(page.getByTestId('board-lane-__UNGROUPED__').getByText('Beta', { exact: true })).toBeVisible();

  // Fold a lane away: its columns disappear, the header stays.
  await page.getByTestId('board-lane-toggle-__UNGROUPED__').click();
  await expect(page.getByTestId('board-lane-__UNGROUPED__').getByText('Beta', { exact: true })).toHaveCount(0);
  await page.getByTestId('board-lane-toggle-__UNGROUPED__').click();
  await expect(page.getByTestId('board-lane-__UNGROUPED__').getByText('Beta', { exact: true })).toBeVisible();

  // Drag Alpha (ACME / active) onto the paused column of the Nirgendwo lane.
  const card = acme.getByText('Alpha', { exact: true });
  const target = page.getByTestId('board-col-header-paused-Nirgendwo');
  await expect(target).toBeVisible();
  const cardBox = (await card.boundingBox())!;
  const targetBox = (await target.boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.up();

  // Both properties changed — the column's and the lane's, the lane as a link.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('status: paused');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('kunde: "[[Nirgendwo]]"');
});

test('Base board: the card checklist ticks a note task and adds one (issue #83, P4)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');

  // Gamma carries two checkboxes; the card counts them from the index.
  const card = page.getByTestId('base-row').filter({ hasText: 'Gamma' });
  const progress = card.getByTestId('board-card-progress');
  await expect(progress).toContainText('1/2', { timeout: 10000 });
  await progress.click();
  await expect(card.getByTestId('board-card-task-0')).not.toBeChecked();

  // A tick writes exactly its line — and the card underneath does not open.
  await card.getByTestId('board-card-task-0').click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Gamma.md']))
    .toContain('- [x] Eins');
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);

  // A new sub-task lands after the last checkbox of the note.
  await card.getByTestId('board-card-task-add').fill('Drei');
  await card.getByTestId('board-card-task-add').press('Enter');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Gamma.md']))
    .toContain('- [x] Zwei\n- [ ] Drei');
  await expect(progress).toContainText('2/3');
});

test('Base board: a WIP limit shows n/limit in the column head and marks the excess (issue #83, P5)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');

  // Two active cards; the count is the entry for the limit.
  const count = page.getByTestId('board-col-count-active');
  await expect(count).toHaveText('2', { timeout: 10000 });
  await count.click();
  const input = page.getByTestId('board-col-limit-active');
  await expect(input).toBeVisible();
  await input.fill('1');
  await input.press('Enter');

  // "2/1", marked as over — and it reached the .base file.
  await expect(count).toHaveText('2/1');
  await expect(count).toHaveAttribute('data-over', 'true');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Board.base']))
    .toContain('boardWipLimits');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Board.base']))
    .toContain('active: 1');
});

test('Board: clicking a card opens the peek window; maximize opens a tab (P5)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.click();

  const peek = page.locator('.pv-peek-card');
  await expect(peek).toBeVisible();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Alpha');
  // The full editor loads lazily inside the peek.
  await expect(peek.locator('.cm-editor')).toBeVisible({ timeout: 15000 });

  // Close via X, reopen, then maximize into a regular tab (the base tab stays).
  await peek.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);
  await card.click();
  await page.locator('.pv-peek-actions').getByRole('button', { name: /Als Tab öffnen|Open as tab/ }).click();
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);
  await expect(page.locator('main .cm-editor').first()).toBeVisible({ timeout: 15000 });
});

test('Peek: the properties toggle reveals a scoped Properties column (plan P3)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.click();

  const peek = page.locator('.pv-peek-card');
  await expect(peek).toBeVisible();
  await expect(peek.locator('.cm-editor')).toBeVisible({ timeout: 15000 });

  // The Properties column is hidden by default; the toggle reveals it, bound to
  // the peek note via its own scoped document channel.
  await expect(peek.locator('.pv-peek-side')).toHaveCount(0);
  const toggle = peek.locator('.pv-peek-actions').getByRole('button', { name: /Eigenschaften|Properties/ });
  await toggle.click();
  await expect(peek.locator('.pv-peek-side')).toBeVisible();
  await toggle.click();
  await expect(peek.locator('.pv-peek-side')).toHaveCount(0);
});

test('Peek: back/forward navigates the peek history and greys out at the ends (plan P2)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.click();

  const peek = page.locator('.pv-peek-card');
  await expect(peek).toBeVisible();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Alpha');
  await expect(peek.locator('.cm-editor')).toBeVisible({ timeout: 15000 });

  const back = peek.locator('.pv-peek-nav button').first();
  const fwd = peek.locator('.pv-peek-nav button').last();
  // A fresh peek has nothing behind it — both buttons are disabled AND visibly
  // greyed (the reported bug: they must not look active when inactive).
  await expect(back).toBeDisabled();
  await expect(back).toHaveCSS('opacity', '0.4');
  await expect(fwd).toBeDisabled();
  await expect(fwd).toHaveCSS('opacity', '0.4');

  // Click the [[Beta]] wiki-link inside the peek editor: the peek navigates to Beta.
  await peek.locator('.cm-editor').getByText('Beta', { exact: true }).click();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Beta');
  await expect(back).toBeEnabled();
  await expect(back).toHaveCSS('opacity', '1');
  await expect(fwd).toBeDisabled();

  // Back returns to Alpha and forward becomes available.
  await back.click();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Alpha');
  await expect(back).toBeDisabled();
  await expect(fwd).toBeEnabled();

  // Forward returns to Beta.
  await fwd.click();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Beta');
});

test('Peek: a .base opened from inside the peek renders in-window and joins the history', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  await page.locator('[data-tip="Alpha"]').click();

  const peek = page.locator('.pv-peek-card');
  await expect(peek).toBeVisible();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Alpha');
  await expect(peek.locator('.cm-editor')).toBeVisible({ timeout: 15000 });
  const back = peek.locator('.pv-peek-nav button').first();
  await expect(back).toBeDisabled();

  // Click the [[Tasks.base]] link inside the peek: the base renders IN the peek
  // (not kicked out to a tab) and becomes part of the back history.
  await peek.locator('.cm-editor').getByText('Tasks.base', { exact: true }).click();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Tasks');
  await expect(peek.locator('.base-header-container')).toBeVisible({ timeout: 15000 });
  await expect(back).toBeEnabled();

  // Back returns to the note (the base was a real history entry).
  await back.click();
  await expect(peek.locator('.pv-peek-title')).toHaveText('Alpha');
  await expect(peek.locator('.cm-editor')).toBeVisible();
});

// The peek is a floating window: it stays open while the rest of the app is
// used, so a dialog can open beside it. Until 2026-10-09 the two shared a
// layer, and the window — portalled to the end of the body — lay over the
// dialog: here, where both are centered and the dialog is no larger than the
// window, the dialog was not to be seen at all, and a click into it landed in
// the note. The rules themselves (what a window opens, two windows, a window
// opened from a dialog) are asked of the primitives in floatingLayer.spec.ts;
// this is the app's own window and two of its own dialogs, in the default
// theme and in the two that redraw every surface.
for (const theme of [
  null,
  { name: 'lcars', mode: 'dark', variant: 'make-it-so' },
  { name: 'win95', mode: 'light', variant: null },
] as const) {
  test(`Peek (${theme?.name ?? 'default theme'}): a dialog and a palette opened beside the peek lie in front of it, and Escape closes them first`, async ({ page }) => {
    await page.goto('/');
    await openBase(page, 'Board');
    if (theme) {
      await page.evaluate((t) => {
        const root = document.documentElement;
        root.setAttribute('data-theme-name', t.name);
        root.setAttribute('data-theme', t.mode);
        if (t.variant) root.setAttribute('data-theme-variant', t.variant);
        else root.removeAttribute('data-theme-variant');
      }, theme);
    }
    await page.locator('[data-tip="Alpha"]').click();
    const peek = page.locator('.pv-peek-card');
    await expect(peek).toBeVisible();
    await expect(peek.locator('.cm-editor')).toBeVisible({ timeout: 15000 });

    // What lies at the centre of an element: the element, the peek, or neither.
    const atCentreOf = (testId: string) =>
      page.getByTestId(testId).evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top && (top === el || el.contains(top))) return 'the element';
        return top?.closest('.pv-peek-window') ? 'the floating window' : 'something else';
      });
    // The POINT is clicked, not the locator: whatever lies there takes the click.
    const clickCentreOf = async (testId: string) => {
      const box = (await page.getByTestId(testId).boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    };

    // F1 opens the shortcuts window — a dialog as wide as the peek.
    await page.keyboard.press('F1');
    await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
    if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ animations: 'disabled', path: test.info().outputPath(`peek-under-dialog-${theme?.name ?? 'default'}.png`) });
    expect(await atCentreOf('shortcuts-search')).toBe('the element');
    await clickCentreOf('shortcuts-search');
    await page.keyboard.type('F1');
    await expect(page.getByTestId('shortcuts-search')).toHaveValue('F1');
    // Escape belongs to the dialog — to its search field first, which it
    // clears, then to the dialog itself; the peek under it stays through both.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts-search')).toHaveValue('');
    await expect(page.getByTestId('shortcuts-modal')).toBeVisible();
    await expect(peek).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('shortcuts-modal')).toHaveCount(0);
    await expect(peek).toBeVisible();

    // The command palette is no Modal, but the same layer.
    await page.keyboard.press('Control+p');
    const palette = page.getByTestId('command-palette');
    await expect(palette).toBeVisible();
    const paletteInput = palette.locator('.pv-palette-input');
    const hit = await paletteInput.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return top === el ? 'the element' : top?.closest('.pv-peek-window') ? 'the floating window' : 'something else';
    });
    expect(hit).toBe('the element');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expect(peek).toBeVisible();

    // With nothing over it, Escape is the peek's again.
    await page.keyboard.press('Escape');
    await expect(page.locator('.pv-peek-card')).toHaveCount(0);
  });
}

test('Board: Ctrl+click on a card opens it in the split pane (P5)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Board');
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  await card.click({ modifiers: ['Control'] });

  await expect(page.locator('main section')).toHaveCount(2);
  await expect(page.locator('main section').nth(1).locator('.cm-editor')).toBeVisible({ timeout: 15000 });
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);
});

test('Calendar: entries show the enabled properties (P4)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cal');
  // The entry renders in the current month; the typed status chip sits below the name.
  await expect(page.locator('main').getByText('Alpha', { exact: true })).toBeVisible({ timeout: 10000 });
  await expect(page.locator('main').getByText('active', { exact: true })).toBeVisible();
});

test('Base view persistence: the last active view is restored (P6)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'MultiView');
  await expect(page.locator('.base-view-tab.active')).toContainText('Tabelle');
  await page.getByText('Liste', { exact: true }).click();
  await expect(page.locator('.base-view-tab.active')).toContainText('Liste');

  // Leave the base (open a note), then come back — the list view is restored.
  // (The mock indexes titles as full paths, hence the "Projekte/Alpha" label.)
  await page.locator('aside').getByText('Projekte', { exact: true }).click();
  await page.locator('aside').getByText('Projekte/Alpha', { exact: true }).click();
  await expect(page.locator('main .cm-editor').first()).toBeVisible({ timeout: 15000 });
  await openBase(page, 'MultiView');
  await expect(page.locator('.base-view-tab.active')).toContainText('Liste', { timeout: 10000 });
});

// Plan Per-View-Filter 2026-07-07: property filter rules are stored per view
// (views[i].filters), folder/tag sources stay global. A filter added in one view
// must not affect the other, and it must persist into the ACTIVE view only.
test('Base per-view filters: a filter applies only to the view it was added in', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'MultiView');
  await expect(page.locator('.base-view-tab.active')).toContainText('Tabelle');

  const table = page.locator('table');
  await expect(table.getByText('Alpha', { exact: true })).toBeVisible();
  await expect(table.getByText('Beta', { exact: true })).toBeVisible();
  await expect(table.getByText('Gamma', { exact: true })).toBeVisible();

  // Add a status == active filter in the Tabelle view (hides the paused Beta).
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'active', exact: true }).click();

  await expect(table.getByText('Beta', { exact: true })).not.toBeVisible();
  await expect(table.getByText('Alpha', { exact: true })).toBeVisible();
  await expect(table.getByText('Gamma', { exact: true })).toBeVisible();

  // The rule persists as a native per-view filter (Tabelle = views[0]); the file
  // level keeps only the folder source.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/MultiView.base']))
    .toContain('status == "active"');

  // Switch to the Liste view — the Tabelle filter does not apply there.
  await page.getByText('Liste', { exact: true }).click();
  await expect(page.locator('.base-view-tab.active')).toContainText('Liste');
  await expect(page.locator('main').getByRole('heading', { name: 'Beta', exact: true })).toBeVisible();
  await expect(page.locator('main').getByRole('heading', { name: 'Alpha', exact: true })).toBeVisible();

  // Back to Tabelle — the filter is still active there.
  await page.getByText('Tabelle', { exact: true }).click();
  await expect(page.locator('.base-view-tab.active')).toContainText('Tabelle');
  await expect(table.getByText('Beta', { exact: true })).not.toBeVisible();
  await expect(table.getByText('Alpha', { exact: true })).toBeVisible();
});

// Maintainer report 2026-07-07: filtering a column whose values are wiki-links
// but that has no `input: relation` schema showed the raw "[[ACME]]" as the
// dropdown label. Such a column is now recognized as a relation-by-data: the
// value editor uses the note dropdown (display-text labels + "Diese Notiz")
// and the operator defaults to membership. The stored value stays the full link.
test('Base filter value: a wiki-link column without a relation schema is treated as a relation', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'MultiView');

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  // `kunde` (Alpha -> [[ACME]]) has no schema entry in MultiView.
  await page.getByRole('option', { name: 'Kunde', exact: true }).click();

  // Picking a relation-by-data column switches the operator to membership
  // (the operator Select's accessible name is its aria-label, so assert its text).
  await expect(page.getByRole('button', { name: /Filteroperator|Filter operator/i })).toContainText(/enthält|contains/i);

  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  // Note dropdown: display-text label (never the raw wiki-link) + the "Diese Notiz" option.
  await expect(page.getByRole('option', { name: 'ACME', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: '[[ACME]]', exact: true })).toHaveCount(0);
  await expect(page.getByRole('option', { name: /Diese Notiz|This note/ })).toBeVisible();
});

test('Base: renaming a property updates the config and the note frontmatter', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: status|Property: status/ }).click();
  const dialog = page.getByRole('dialog', { name: /Eigenschaft: status|Property: status/ });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('zustand');
  await dialog.getByRole('button', { name: /Speichern|Save/ }).click();
  // The bulk rename asks via the in-app confirm (plan Designsprache P3;
  // window.confirm is gone — the old page.on('dialog') accept with it).
  await page.locator('.pv-modal-footer button.pv-btn--primary').click();

  // The frontmatter key moved in the notes and the .base references the new id.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('zustand: active');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'])).not.toContain('status:');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']))
    .toContain('note.zustand');
  // The table shows the renamed column with its values intact.
  await expect(page.locator('table').getByText('zustand')).toBeVisible();
  await expect(page.locator('table').getByText('active').first()).toBeVisible();
});

test('Base: renaming a property does not start where a note cannot take the new name', async ({ page }) => {
  await page.goto('/');
  // A block at the top of the note that is a YAML list: no key can be renamed
  // in it. The index still lists the note with its status, so the rename
  // would reach it — and used to leave it behind under a database already
  // renamed, with the failure in the console (finding 2026-10-09).
  const refused = '---\n- a\n- list\n---\n# Alpha\n';
  await page.evaluate((text) => { (window as any).mockFs['/test-vault/Projekte/Alpha.md'] = text; }, refused);
  const files = () => page.evaluate(() => ({
    base: (window as any).mockFs['/test-vault/Cockpit.base'] as string,
    alpha: (window as any).mockFs['/test-vault/Projekte/Alpha.md'] as string,
    beta: (window as any).mockFs['/test-vault/Projekte/Beta.md'] as string,
    gamma: (window as any).mockFs['/test-vault/Projekte/Gamma.md'] as string,
  }));
  const before = await files();
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: status|Property: status/ }).click();
  const dialog = page.getByRole('dialog', { name: /Eigenschaft: status|Property: status/ });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('zustand');
  await dialog.getByRole('button', { name: /Speichern|Save/ }).click();

  // One message says that nothing was renamed, and names the note that stands in the way.
  const said = page.locator('.pv-toast--error', { hasText: /was not renamed|wurde nicht umbenannt/ });
  await expect(said).toHaveCount(1);
  await expect(said).toContainText('Alpha');
  // Nothing was written: the database keeps the old name, and so do the notes
  // that could have followed — byte for byte.
  expect(await files()).toEqual(before);
  expect(before.alpha).toBe(refused);
  expect(before.base).toContain('note.status');
  await expect(page.locator('table').getByText('zustand')).toHaveCount(0);
});

test('Wizard: a brand-new EMPTY folder is pickable via the browsable picker; tag sources keep their dropdown (P8/F4)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('aside').getByText('Cockpit', { exact: true })).toBeVisible({ timeout: 10000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('plainva-new-item', { detail: { kind: 'base' } })));
  const nameField = page.getByPlaceholder(/Base-Name|Base name/);
  await nameField.fill('Zwei');
  await nameField.press('Enter');
  await expect(page.getByText(/Neue Datenbank|New database/).first()).toBeVisible();

  const wizard = page.getByTestId('base-create-wizard');
  // First source: the picker's "new folder" row creates an EMPTY folder and
  // descends into it — the maintainer's F4 case (the old index-backed dropdown
  // could never offer a folder without indexed files).
  await wizard.getByRole('button', { name: /Ordner auswählen…|Choose folder…/ }).click();
  const picker = page.locator('.pv-modal');
  await picker.getByPlaceholder(/Neuer Ordner|New folder/).fill('Leerbereich');
  await picker.getByRole('button', { name: /^(Anlegen|Create)$/ }).click();
  await picker.getByRole('button', { name: /Diesen Ordner verwenden|Use this folder/ }).click();
  expect(await page.evaluate(() => !!(window as any).mockFs['/test-vault/Leerbereich']?.isDir)).toBe(true);

  // The add row still offers the type select — switch to tag, add via dropdown.
  await wizard.getByRole('button', { name: /Quelle|Source/ }).click();
  await page.getByRole('option', { name: 'Tag', exact: true }).click();
  await wizard.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('option', { name: '#projekt', exact: true }).click();

  // Both conditions landed as rows — never a free-text fallback.
  await expect(wizard.getByText('Leerbereich', { exact: true })).toBeVisible();
  await expect(wizard.getByText('#projekt', { exact: true })).toBeVisible();

  // The wizard opens WITHOUT a BaseViewer (file tree / settings), and the
  // base-cfg-* rules used to be an inline <style> that only the viewer rendered
  // — so this dialog came up completely unstyled (maintainer report
  // 2026-07-27). Pin that its stylesheet is actually in effect here.
  const card = wizard.locator('.base-cfg-card').first();
  await expect(card).toBeVisible();
  expect(await card.evaluate((el) => getComputedStyle(el).borderTopWidth)).not.toBe('0px');

  await page.getByRole('button', { name: /Abbrechen|Cancel/ }).click();
});

// --- Relations (Gesamtplan Base-Relationen, P12) ---------------------------

test('Relation cell: picker scoped to the target base, limit 1 writes a scalar link', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.getByText('Beta')).toBeVisible();

  // Beta has no kunde yet — click its empty kunde cell (last column) to edit.
  const betaRow = table.locator('tbody tr', { hasText: 'Beta' });
  await betaRow.locator('td:not(.pv-selcol)').last().click();

  const editor = page.locator('.base-inline-editor');
  await expect(editor).toBeVisible();
  await editor.locator('input').fill('AC');
  await editor.getByRole('button', { name: 'ACME', exact: true }).click();

  // Limit 1: the pick replaced the value, closed the editor and wrote a SCALAR.
  await expect(editor).not.toBeVisible();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Beta.md']))
    .toContain('kunde: "[[ACME]]"');
});

test('Relation picker: creating a missing note lands in the target base source folder', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  const betaRow = table.locator('tbody tr', { hasText: 'Beta' });
  await betaRow.locator('td:not(.pv-selcol)').last().click();

  const editor = page.locator('.base-inline-editor');
  await expect(editor).toBeVisible();
  await editor.locator('input').fill('Delta');
  await editor.getByRole('button', { name: /Neue Notiz|Create new note/ }).click();

  // The note was created in the Kunden folder (the target base's source) and linked.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Kunden/Delta.md']))
    .toContain('type:');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Beta.md']))
    .toContain('[[Delta]]');
});

test('Broken relation chip renders muted and does not open a peek', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  // Gamma links to a note that does not exist.
  const broken = page.locator('.pv-chip-broken', { hasText: 'Nirgendwo' });
  await expect(broken).toBeVisible();
  await broken.click();
  await expect(page.locator('.pv-peek-card')).not.toBeVisible();
});

test('Show on target: the column editor writes the reverse column into the other base', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  // Open the kunde column editor from the config panel.
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  // Both the table header and the panel expose the editor button — scope to the panel.
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: kunde|Property: kunde/ }).click();

  const modal = page.locator('.pv-modal');
  await expect(modal).toBeVisible();
  // The fixture target already carries a reverse column for this relation —
  // the checkbox is PRE-FILLED from the target config. Unchecking removes it.
  await expect(modal.getByRole('checkbox')).toBeChecked();
  await modal.getByRole('checkbox').uncheck();
  await modal.getByRole('button', { name: /Speichern|Save/ }).click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Kundenkartei.base']))
    .not.toContain('reverseOf');

  // Re-open and check it again: a fresh reverse column is created in the
  // target, named after this base ("Cockpit").
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: kunde|Property: kunde/ }).click();
  await expect(modal).toBeVisible();
  await expect(modal.getByRole('checkbox')).not.toBeChecked();
  await modal.getByRole('checkbox').check();
  await modal.getByRole('button', { name: /Speichern|Save/ }).click();

  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Kundenkartei.base']))
    .toContain('note.Cockpit');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Kundenkartei.base'])).toContain('reverseOf');
});

test('Reverse column: shows linking notes and editing writes the counterpart frontmatter', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Kundenkartei');
  const originalGlobex = await page.evaluate(() => (window as any).mockFs['/test-vault/Kunden/Globex.md']);

  const table = page.locator('table');
  // The enrichment lists Alpha (kunde -> ACME) in ACME reverse cell.
  const acmeRow = table.locator('tbody tr', { hasText: 'ACME' });
  await expect(acmeRow.getByText('Alpha')).toBeVisible();

  // Add Beta to the Globex reverse cell — the OWNING property of Beta changes.
  const globexRow = table.locator('tbody tr', { hasText: 'Globex' });
  // Address the reverse column by POSITION IN THE ORDER, not as "the last cell":
  // the base now also carries a rollup, and the last cell is that one.
  await globexRow.locator('td:not(.pv-selcol)').nth(1).click();
  const editor = page.locator('.base-inline-editor');
  await expect(editor).toBeVisible();
  await editor.locator('input').fill('Bet');
  await editor.getByRole('button', { name: 'Beta', exact: true }).click();

  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Beta.md']))
    .toContain('kunde: "[[Globex]]"');
  // A reverse value is derived. Editing it must never add a list property to
  // the displayed note, even when its empty array would infer the list type.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Kunden/Globex.md'])).toBe(originalGlobex);
});

test('Sub-items: rows nest under their parent, expand state persists across reopen', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Tasks');

  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();
  await expect(table.getByText('Gamma')).toBeVisible();
  // Beta (parent: Alpha) starts collapsed under Alpha; the badge shows 1 child.
  await expect(table.getByText('Beta')).not.toBeVisible();
  await expect(table.locator('.base-subitem-badge')).toHaveText('1');

  await table.getByRole('button', { name: /Aufklappen|Expand/ }).click();
  await expect(table.getByText('Beta')).toBeVisible();

  // The expand state survives switching away and back (app-side persistence).
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await openBase(page, 'Tasks');
  await expect(page.locator('table').getByText('Beta')).toBeVisible();
  await page.locator('table').getByRole('button', { name: /Zuklappen|Collapse/ }).click();
  await expect(page.locator('table').getByText('Beta')).not.toBeVisible();
});

test('Board grouped by relation: columns per linked note, drag moves the link', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'RelBoard');

  // Columns mirror the linked notes (populated groups only); Alpha sits under
  // ACME, Gamma's dangling link provides the second column as the drop target.
  const alphaCard = page.locator('[data-tip="Alpha"]');
  await expect(alphaCard).toBeVisible({ timeout: 10000 });
  const targetHeader = page.getByText('Nirgendwo', { exact: true }).first();
  await expect(targetHeader).toBeVisible();

  const cardBox = (await alphaCard.boundingBox())!;
  const targetBox = (await targetHeader.boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.up();

  // Limit 1: the drag replaced the relation with the target column's link.
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']))
    .toContain('kunde: "[[Nirgendwo]]"');
});

test('New property of type Relation opens the column editor for the target setup', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  const panel = page.locator('.base-config-panel');
  await configTab(page, 'columns');
  await panel.getByRole('button', { name: /Neue Eigenschaft|New property/ }).click();
  await page.getByPlaceholder(/Name der Eigenschaft|Property name/).fill('verknuepft');
  await panel.getByRole('button', { name: /^(Typ|Type)$/ }).click();
  await page.getByRole('option', { name: 'Relation', exact: true }).click();
  await panel.getByRole('button', { name: /^(Hinzufügen|Add)$/ }).click();

  // The column editor opens right away so target base / cardinality / show-on
  // can be picked (maintainer feedback: Relation was unreachable from here).
  const modal = page.locator('.pv-modal');
  await expect(modal).toBeVisible();
  await expect(modal.getByText(/Ziel-Datenbank|Target database/)).toBeVisible();
  await expect(modal.getByText(/Kardinalität|Cardinality/)).toBeVisible();
});

test('Relation filter: note dropdown narrows by linked note', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Kunde', exact: true }).click();
  // Relation columns default to "enthält" with a note dropdown.
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'ACME', exact: true }).click();

  await expect(table.getByText('Beta')).not.toBeVisible();
  await expect(table.getByText('Gamma')).not.toBeVisible();
  await expect(table.getByText('Alpha')).toBeVisible();
});

// --- New-item flow (plan Base-Neu P6) ---------------------------------------

test('Base "Neu": a single folder source stores the item there and opens the peek', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();

  // Name = "{base stem} {count+1}", straight into the peek window.
  await expect(page.locator('.pv-peek-title')).toContainText('Cockpit_4');
  const file = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']);
  expect(file).toContain('type:');
  expect(file).not.toContain('okf_version:'); // OKF v0.2: the bundle version lives in the root index.md only
  expect(file).toContain('# Cockpit_4'); // template-less items start with an H1 (UI-UX P6)
});

// Sammelplan § 3.136 Nr. 2: "+ Entry" took the database's template or none,
// so an entry in a folder with a rule began with a heading; the phone and every
// other way to a new note apply the folder and type rules.
test('Base "Neu": without a template of the database, the folder rule and then the type rule decide', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Templates'] = { isDir: true };
    (window as any).mockFs['/test-vault/Templates/Projekt.md'] = '---\ntype: Projekt\n---\n\n# {{title}}\n\nAus der Ordnerregel\n';
    const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));
    (window as any).__storeOverrides = {
      [`folderTemplates_${b64('/test-vault')}`]: [{ folder: 'Projekte', template: 'Projekt.md' }],
    };
  });
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();
  await expect(page.locator('.pv-peek-title')).toContainText('Cockpit_4');
  const file = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']);
  expect(file).toContain('type: Projekt');
  expect(file).toContain('# Cockpit_4');
  expect(file).toContain('Aus der Ordnerregel');
});

test('Base "Neu": a type rule gives an entry its template where no folder rule reaches', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Templates'] = { isDir: true };
    (window as any).mockFs['/test-vault/Templates/Standard.md'] = '---\nquelle: Typregel\n---\n\n# {{title}}\n\nAus der Typregel\n';
    const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));
    (window as any).__storeOverrides = {
      [`typeTemplates_${b64('/test-vault')}`]: [{ type: 'Note', template: 'Standard.md' }],
    };
  });
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();
  await expect(page.locator('.pv-peek-title')).toContainText('Cockpit_4');
  const file = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']);
  expect(file).toContain('Aus der Typregel');
});

test('Base "Neu": several folder sources ask once and persist the choice in the .base', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'MultiSrc');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();
  const dialog = page.getByRole('dialog', { name: /Ablage-Ordner|Storage folder/ });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio').nth(1).check(); // Kunden
  await dialog.getByRole('button', { name: /Festlegen|Set folder/ }).click();

  await expect(page.locator('.pv-peek-title')).toContainText('MultiSrc_6');
  const base = await page.evaluate(() => (window as any).mockFs['/test-vault/MultiSrc.base']);
  expect(base).toContain('newItemFolder: Kunden');
  const file = await page.evaluate(() => (window as any).mockFs['/test-vault/Kunden/MultiSrc_6.md']);
  expect(file).toContain('type:');

  // Second click: the persisted folder is used without asking again, and the
  // name counts past the existing file.
  await page.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();
  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();
  await expect(page.getByRole('dialog', { name: /Ablage-Ordner|Storage folder/ })).not.toBeVisible();
  await expect(page.locator('.pv-peek-title')).toContainText('MultiSrc_7');
  const second = await page.evaluate(() => (window as any).mockFs['/test-vault/Kunden/MultiSrc_7.md']);
  expect(second).toContain('type:');
});

test('Base "Neu": without any source the setup dialog creates the folder and adds it as source', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'NoSrc');

  await page.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]').click();
  const dialog = page.getByRole('dialog', { name: /Ablage-Ordner|Storage folder/ });
  await expect(dialog).toBeVisible();
  // Plain text input since the browsable picker replaced the index-backed
  // datalist (2026-07-17) — locate it by its aria-label.
  await dialog.getByRole('textbox', { name: /Ablage-Ordner|Storage folder/ }).fill('Ablage');
  await dialog.getByRole('button', { name: /Festlegen|Set folder/ }).click();

  await expect(page.locator('.pv-peek-title')).toContainText('NoSrc');
  const base = await page.evaluate(() => (window as any).mockFs['/test-vault/NoSrc.base']);
  expect(base).toContain('file.folder == "Ablage"');
  expect(base).toContain('newItemFolder: Ablage');
  const folder = await page.evaluate(() => (window as any).mockFs['/test-vault/Ablage']);
  expect(folder && folder.isDir).toBeTruthy();
});

test('Base "Neu" templates: create with a template once and set it as default', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  const chevron = page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ });
  await chevron.click();
  // Open dropdown adds the popover into .pv-splitbtn: the chevron must
  // KEEP its half-pill shape (regression: :last-child lost to the popover div).
  await expect(chevron).toHaveCSS('border-top-left-radius', '0px');
  await expect(chevron).toHaveCSS('border-bottom-left-radius', '0px');
  // The template is not assigned to this base, so it sits behind the expander
  // (plan Vorlagen-Datenbank-Zuordnung, decision E2).
  await page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ }).click();
  await page.getByRole('button', { name: 'Projektvorlage', exact: true }).click();

  await expect(page.locator('.pv-peek-title')).toContainText('Cockpit_4');
  const file = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']);
  expect(file).toContain('type: Projekt'); // template frontmatter wins over the OKF default
  expect(file).toContain('# Cockpit_4'); // {{title}} interpolated
  expect(file).not.toContain('okf_version:'); // OKF v0.2: notes never carry the bundle version

  // Star = base default template, persisted under views[0].plainva.
  await page.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();
  await page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ }).click();
  await page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ }).click();
  await page.getByRole('button', { name: /Als Standard setzen|Set as default/ }).last().click();
  const base = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(base).toContain('newItemTemplate');
  expect(base).toContain('Projektvorlage.md');

  // D1: as the base's DEFAULT template it moves into the primary group of the
  // still-open menu — and the expander disappears because nothing else is left.
  await expect(page.getByRole('button', { name: 'Projektvorlage', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ })).toHaveCount(0);
});

// The caret a template leaves in a new entry (`{{cursor}}`, finding
// 2026-10-12). "Entry" opens the note in the peek window, whose editor is
// never the active pane — and only the active pane asked for the caret. It was
// not applied in the window, stayed parked, and the tab that showed the entry
// later took it: a place counted when the note was written. `zweck` is a key
// no database of this vault knows, so it is a plain text property.
const CURSOR_TEMPLATE = '---\ntype: Projekt\nzweck: Angebot\n---\n\n# {{title}}\n\nZiel: {{cursor}} (bis Freitag)\n\n- [ ] erste Aufgabe\n';
const cursorEntry = (page: Page) => page.evaluate(() => String((window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']));
async function newEntryFromCursorTemplate(page: Page) {
  await page.goto('/');
  await page.evaluate((template) => { (window as any).mockFs['/test-vault/Templates/Projektvorlage.md'] = template; }, CURSOR_TEMPLATE);
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ }).click();
  await page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ }).click();
  await page.getByRole('button', { name: 'Projektvorlage', exact: true }).click();
  const peek = page.locator('.pv-peek-card');
  await expect(peek.locator('.pv-peek-title')).toContainText('Cockpit_4');
  await expect(peek.locator('.cm-content')).toContainText('(bis Freitag)', { timeout: 15000 });
  return peek;
}
/** An editor takes a parked caret in the effect that follows its load: two frames on, whatever it was handed has been applied. */
const twoFrames = (page: Page) => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));

test('Base "Neu": the peek window takes the keyboard at the caret of a template, and the place holds while a property is filled in', async ({ page }) => {
  const peek = await newEntryFromCursorTemplate(page);
  const text = peek.locator('.cm-content');
  /** The page's caret stands in the line the template names (CodeMirror puts it there an event after the focus). */
  const caretInActiveLine = () => page.evaluate(() => {
    const node = document.getSelection()?.focusNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return !!element?.closest('.pv-peek-card .cm-activeLine');
  });

  // Placed: the line the caret is on is the one the template names …
  await expect(peek.locator('.cm-activeLine')).toHaveText(/^Ziel:\s+\(bis Freitag\)$/);
  // … and the window took the keyboard there (decision E5 of the bug-clearing
  // plan): a template that says where the writing starts is written there at
  // once, as on the phone. It used to stay on "+ Entry" behind the window.
  await expect(text).toBeFocused();
  await expect.poll(caretInActiveLine).toBe(true);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ animations: 'disabled', path: test.info().outputPath('peek-template-caret.png') });
  await page.keyboard.type('Angebot');
  await expect(peek.locator('.cm-activeLine')).toHaveText(/^Ziel: Angebot \(bis Freitag\)$/);

  // A property is filled in. The block in front of the text grows, and the
  // place is the editor's — it moves along.
  await peek.locator('.pv-peek-actions').getByRole('button', { name: /Eigenschaften|Properties/ }).click();
  const zweck = peek.locator('.pv-peek-side .pv-property-text textarea');
  await expect(zweck).toHaveValue('Angebot');
  await zweck.fill('Angebot für die Erweiterung, bis zur Freigabe durch das Team');
  await zweck.press('Enter');
  await expect.poll(() => cursorEntry(page)).toContain('zweck: Angebot für die Erweiterung, bis zur Freigabe durch das Team\n');

  // Back in the text without a place being chosen — what Tab does —, the
  // writing goes on where it stopped.
  await text.focus();
  await expect(text).toBeFocused();
  await expect.poll(caretInActiveLine).toBe(true);
  await page.keyboard.type(' schreiben');
  await expect(peek.locator('.cm-activeLine')).toHaveText(/^Ziel: Angebot schreiben \(bis Freitag\)$/);
  await expect.poll(() => cursorEntry(page)).toContain('\nZiel: Angebot schreiben (bis Freitag)\n');
});

test('Base "Neu": opened as a tab from the peek window, a new entry goes on where the window\'s caret is — not at the place of the moment it was created', async ({ page }) => {
  const peek = await newEntryFromCursorTemplate(page);

  // The heading grows in the window: a place counted when the note was
  // written now points into it, fifteen characters in front of the template's.
  await peek.locator('.cm-line', { hasText: 'Cockpit_4' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' für den Kunden');
  await expect.poll(() => cursorEntry(page)).toContain('# Cockpit_4 für den Kunden\n');

  await peek.locator('.pv-peek-actions').getByRole('button', { name: /Als Tab öffnen|Open as tab/ }).click();
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);
  const tab = page.locator('main .cm-content').first();
  await expect(tab).toContainText('(bis Freitag)', { timeout: 15000 });
  await twoFrames(page);

  // The tab takes the place the window's caret had, with the keyboard: the
  // writing goes on at the end of the heading.
  await expect(tab).toBeFocused();
  await page.keyboard.type('!');
  await expect.poll(() => cursorEntry(page)).toContain('# Cockpit_4 für den Kunden!\n');
});

test('Base "Neu": renamed in its peek window, a new entry stays open for writing and keeps its caret (Sammelplan 3.140 no. 1)', async ({ page }) => {
  // "Read mode" as the default view: a note made a minute ago still opens to
  // be written in - the mark hung on the old name, so the renamed entry came
  // back for reading, without a caret and without a way to switch in the window.
  await page.addInitScript(() => { (window as any).__storeOverrides = { ...((window as any).__storeOverrides ?? {}), defaultViewMode: 'read' }; });
  const peek = await newEntryFromCursorTemplate(page);
  await expect(peek.locator('.cm-content')).toBeFocused();
  await page.keyboard.type('Angebot');
  await expect.poll(() => cursorEntry(page)).toContain('\nZiel: Angebot (bis Freitag)\n');

  // The title is one of the two things the window opens for.
  await peek.locator('.pv-peek-title').dblclick();
  const dlg = page.getByRole('dialog', { name: /Umbenennen|Rename/ });
  await expect(dlg).toBeVisible();
  await dlg.getByRole('textbox').fill('Kundenprojekt');
  await dlg.getByRole('button', { name: /Confirm|Bestätigen/ }).click();
  const renamed = () => page.evaluate(() => String((window as any).mockFs['/test-vault/Projekte/Kundenprojekt.md']));
  await expect.poll(renamed).toContain('# Kundenprojekt\n');
  await expect(peek.locator('.pv-peek-title')).toContainText('Kundenprojekt');

  // A new editor shows the new name: written in, with the keyboard where the
  // writing stopped - behind a heading that grew by four letters.
  const text = peek.locator('.cm-content');
  await expect(text).toContainText('(bis Freitag)', { timeout: 15000 });
  await expect(text).toBeFocused();
  await expect(peek.locator('.cm-activeLine')).toHaveText(/^Ziel: Angebot \(bis Freitag\)$/);
  await page.keyboard.type(' schreiben');
  await expect.poll(renamed).toContain('\nZiel: Angebot schreiben (bis Freitag)\n');
});

// What a database's template is resolved WITH (Sammelplan § 3.97). The view
// gave "+ Entry" and the pinboard's New entry the vault's name and nothing
// else: `{{daily}}` stayed text, `{{weekday:…}}` counted from Monday whatever
// "Week starts on" says, and "+ Entry" filled the answered text a second time,
// so a placeholder written as text (`\{{date}}`) became a date. Sunday,
// 2026-10-11, with the week starting on Sunday: its Monday is the 12th.
const CONTEXT_TEMPLATE = '---\ntype: Projekt\n---\n\n# {{title}}\n\nTag: {{daily}} · Montag: {{weekday:monday}} · Platzhalter: \\{{date}}\n';
const CONTEXT_FILLED = 'Tag: [[2026-10-11]] · Montag: 2026-10-12 · Platzhalter: {{date}}\n';
async function onSundayWeekStartingSunday(page: Page) {
  await page.clock.setFixedTime(new Date(2026, 9, 11, 9, 30));
  await page.addInitScript(() => { (window as any).__storeOverrides = { calendarWeekStart: 'sunday' }; });
}

test('Base "Neu": a template gets the daily note and the week start, and is filled once (Sammelplan 3.97)', async ({ page }) => {
  await onSundayWeekStartingSunday(page);
  await page.goto('/');
  await page.evaluate((template) => { (window as any).mockFs['/test-vault/Templates/Projektvorlage.md'] = template; }, CONTEXT_TEMPLATE);
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ }).click();
  await page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ }).click();
  await page.getByRole('button', { name: 'Projektvorlage', exact: true }).click();
  await expect(page.locator('.pv-peek-card .pv-peek-title')).toContainText('Cockpit_4');
  await expect.poll(() => cursorEntry(page)).toContain(CONTEXT_FILLED);
});

test('pinboard: New entry from the board\'s template gets the daily note and the week start (Sammelplan 3.97)', async ({ page }) => {
  await onSundayWeekStartingSunday(page);
  await page.goto('/');
  await page.evaluate((template) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Templates/Zettelvorlage.md'] = template;
    // The board's default template, where "Set as default" keeps it: in its first view.
    fs['/test-vault/Pinnwand.base'] = String(fs['/test-vault/Pinnwand.base']).replace('      render: pinboard', '      render: pinboard\n      newItemTemplate: Templates/Zettelvorlage.md');
  }, CONTEXT_TEMPLATE);
  await openBase(page, 'Pinnwand');
  await expect(page.locator('[data-pinboard-card]')).toHaveCount(3);
  await page.getByTestId('base-new-entry').click();
  await expect(page.getByTestId('pinboard-entry')).toBeVisible();
  await expect.poll(() => zettelDrafts(page)).toHaveLength(1);
  const [draft] = await zettelDrafts(page);
  await expect.poll(() => page.evaluate((p) => String((window as any).mockFs[p]), draft)).toContain(CONTEXT_FILLED);
});

test('Base "Neu": a new entry whose peek window was closed opens later without a caret from the moment it was created', async ({ page }) => {
  const peek = await newEntryFromCursorTemplate(page);
  // The window's editor has loaded the entry and had its turn at the caret.
  await twoFrames(page);
  await peek.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);

  // Later the entry is opened from the file tree, like any note.
  await openTreeNote(page, 'Projekte', 'Cockpit_4');
  const tab = page.locator('main .cm-content').first();
  await expect(tab).toContainText('(bis Freitag)', { timeout: 15000 });
  await twoFrames(page);

  // Nothing was left for it: the text has not taken the keyboard, and the
  // caret is not on the template's line.
  await expect(tab).not.toBeFocused();
  await expect(page.locator('main .cm-activeLine').filter({ hasText: 'Ziel:' })).toHaveCount(0);
});

test('Template-database assignment: quick-assign regroups the menu, entries never inherit templateFor, new templates auto-assign', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  const chevron = page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ });
  await chevron.click();
  // Unassigned template: empty-state hint, row only behind the expander.
  await expect(page.getByText(/Noch keine Vorlage dieser Datenbank zugeordnet|No template assigned to this database yet/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Projektvorlage', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /Alle Vorlagen anzeigen \(1\)|Show all templates \(1\)/ }).click();
  await expect(page.getByRole('button', { name: 'Projektvorlage', exact: true })).toBeVisible();

  // Quick-assign (plan D3) writes plainva.templateFor into the template file…
  await page.getByRole('button', { name: /Dieser Datenbank zuordnen|Assign to this database/ }).click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Templates/Projektvorlage.md']))
    .toContain('[[Cockpit.base]]');
  // …and the reloaded menu shows the row in the primary group, expander gone.
  await expect(page.getByText(/Noch keine Vorlage dieser Datenbank zugeordnet|No template assigned to this database yet/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Projektvorlage', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /Alle Vorlagen anzeigen|Show all templates/ })).toHaveCount(0);

  // An entry created from the assigned template must NOT inherit templateFor.
  await page.getByRole('button', { name: 'Projektvorlage', exact: true }).click();
  await expect(page.locator('.pv-peek-title')).toContainText('Cockpit_4');
  const item = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Cockpit_4.md']);
  expect(item).toContain('type: Projekt');
  expect(item).not.toContain('templateFor');
  await page.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();

  // "Create new template" from this base starts assigned to it (plan P3).
  await page.getByRole('button', { name: /Vorlagen und Ablage-Ordner|Templates and storage folder/ }).click();
  await page.getByRole('button', { name: /Neue Vorlage erstellen|Create new template/ }).click();
  await expect
    .poll(async () =>
      await page.evaluate(() =>
        Object.keys((window as any).mockFs).some(
          (k) => k.startsWith('/test-vault/Templates/') && !k.includes('Projektvorlage')
        )
      )
    )
    .toBe(true);
  const newTpl = await page.evaluate(() => {
    const key = Object.keys((window as any).mockFs).find(
      (k) => k.startsWith('/test-vault/Templates/') && !k.includes('Projektvorlage')
    );
    return key ? (window as any).mockFs[key] : '';
  });
  expect(newTpl).toContain('templateFor');
  expect(newTpl).toContain('[[Cockpit.base]]');
});

// --- Filter groups (plan Base-Neu P10) --------------------------------------

test('Base filter groups: OR group narrows, switches logic and persists single-rooted', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');

  // Draft group with status == active -> Beta (paused) disappears.
  await page.getByRole('button', { name: /Gruppe hinzufügen|Add group/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).last().click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).last().click();
  await page.getByRole('option', { name: 'active', exact: true }).click();
  await expect(table.getByText('Beta')).not.toBeVisible();
  await expect(table.getByText('Alpha')).toBeVisible();

  // Switch the committed group to "Beliebige" and add prio == 1 as a second rule.
  const group = page.locator('.base-cfg-filtergroup');
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: /Beliebige|Any/ }).click();
  await group.getByRole('button', { name: /Regel hinzufügen|Add rule/ }).click();
  await group.getByRole('button', { name: /Filterspalte|Filter column/ }).last().click();
  await page.getByRole('option', { name: 'Prio', exact: true }).click();
  // prio derives value options from the source rows -> a picker, not free text.
  await group.getByRole('button', { name: /^(Wert|Value)/ }).last().click();
  await page.getByRole('option', { name: '1', exact: true }).click();

  // (status == active) OR (prio == 1): Beta (prio 1) returns, all three visible.
  await expect(table.getByText('Beta')).toBeVisible();
  await expect(table.getByText('Alpha')).toBeVisible();
  await expect(table.getByText('Gamma')).toBeVisible();

  // Persisted single-rooted: the or-group lives INSIDE the and-list.
  const base = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(base).toContain('or:');
  expect(base).toContain('status == "active"');
  expect(base).toContain('prio == "1"');
  expect(base.indexOf('file.folder == "Projekte"')).toBeLessThan(base.indexOf('or:'));
});

// --- Delete property (plan Base-Neu P11/P12) --------------------------------

test('Delete property: column vanishes everywhere and the frontmatter is cleaned (checkbox default ON)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  // Scoped to the config panel — the table column header offers the same button.
  await page.getByRole('complementary', { name: /Konfigurieren|Configure/ })
    .getByRole('button', { name: /^(Eigenschaft|Property): status$/ }).click();
  await page.getByRole('button', { name: /Eigenschaft löschen|Delete property/ }).click();

  const dialog = page.getByRole('dialog', { name: /Eigenschaft löschen|Delete property/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toBeChecked(); // maintainer default: ON
  await dialog.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();

  // Column gone from the table, schema/order gone from the file, frontmatter cleaned.
  await expect(table.locator('th', { hasText: 'status' })).not.toBeVisible();
  const base = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(base).not.toContain('note.status');
  const alpha = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']);
  expect(alpha).not.toContain('status: active');
  expect(alpha).toContain('prio: 2'); // untouched siblings survive
});

test('Delete relation property: the reverse column in the target base goes along', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  const table = page.locator('table');
  await expect(table.getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  await page.getByRole('complementary', { name: /Konfigurieren|Configure/ })
    .getByRole('button', { name: /^(Eigenschaft|Property): kunde$/ }).click();
  await page.getByRole('button', { name: /Eigenschaft löschen|Delete property/ }).click();

  const dialog = page.getByRole('dialog', { name: /Eigenschaft löschen|Delete property/ });
  // The dialog announces the reverse column that will be removed along.
  await expect(dialog.getByText(/projekte/)).toBeVisible();
  await dialog.getByRole('button', { name: /^(Löschen|Delete)$/ }).click();

  await expect(table.locator('th', { hasText: 'kunde' })).not.toBeVisible();
  const cockpit = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(cockpit).not.toContain('note.kunde');
  const target = await page.evaluate(() => (window as any).mockFs['/test-vault/Kundenkartei.base']);
  expect(target).not.toContain('note.projekte');
  const alpha = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']);
  expect(alpha).not.toContain('kunde:');
});

// --- Properties list: drag-reorder rewrites the view's column order (UI-UX P3) ---
test('Konfigurieren: dragging a property row reorders the table columns and persists', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  const grips = page.locator('[aria-label="Eigenschaft verschieben (ziehen)"], [aria-label="Reorder property (drag)"]');
  await expect(grips.first()).toBeVisible();
  expect(await grips.count()).toBeGreaterThan(1);

  const before = await page.locator('table th').allInnerTexts();
  const srcBox = await grips.nth(1).boundingBox();
  const dstBox = await grips.nth(0).boundingBox();
  expect(srcBox && dstBox).toBeTruthy();
  await page.mouse.move(srcBox!.x + srcBox!.width / 2, srcBox!.y + srcBox!.height / 2);
  await page.mouse.down();
  await page.mouse.move(dstBox!.x + dstBox!.width / 2, dstBox!.y + dstBox!.height / 2, { steps: 8 });
  await page.mouse.up();

  await expect
    .poll(async () => await page.locator('table th').allInnerTexts())
    .not.toEqual(before);
  // The new order is persisted into the .base (views[i].order).
  const cockpit = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(String(cockpit)).toContain('order:');
});

test('Column editor: grouped type picker with the panel vocabulary; OKF system fields locked (P7)', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Typed.base'] = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'views:',
      '  - type: table',
      '    name: Tabelle',
      '    order:',
      '      - file.name',
      '      - note.status',
      '      - note.type',
      '',
    ].join('\n');
  });
  await page.goto('/');
  await openBase(page, 'Typed');
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');

  // Normal property: the grouped picker (same menu as the markdown panel)
  // offers the extended vocabulary — tags/contact types and relation, no link.
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: status|Property: status/ }).click();
  const dialog = page.getByRole('dialog', { name: /Eigenschaft: status|Property: status/ });
  await dialog.getByRole('button', { name: /Feldtyp|Field type/ }).click();
  const menu = page.locator('.pv-type-menu');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Tags', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: /Telefon|Phone/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Relation', exact: true })).toBeVisible();
  // Picking the current type closes the popover (it would otherwise cover the
  // dialog's action row), then leave without saving.
  await menu.getByRole('button', { name: 'Text', exact: true }).click();
  await dialog.getByRole('button', { name: /Abbrechen|Cancel/ }).click();

  // OKF system field `type`: name and field type locked, delete not offered.
  await page.locator('.base-config-panel').getByRole('button', { name: /Eigenschaft: type|Property: type/ }).click();
  const sys = page.getByRole('dialog', { name: /Eigenschaft: type|Property: type/ });
  await expect(sys.getByRole('textbox', { name: 'Name' })).toBeDisabled();
  await expect(sys.getByRole('button', { name: /Feldtyp|Field type/ })).toBeDisabled();
  await expect(sys.getByRole('button', { name: /Eigenschaft löschen|Delete property/ })).toHaveCount(0);
});

// --- Template databases (Gesamtplan DB-Vorlagen 2026-07-04) ------------------

test('Template DB excludes the source folder index.md from the view', async ({ page }) => {
  await page.goto('/');
  // The base file is named distinctly from its source folder to avoid a
  // sidebar name collision (folder "Vorgaenge" vs. base "Ablauf").
  await openBase(page, 'Ablauf');

  const table = page.locator('table');
  await expect(table.getByText('Vorgang A')).toBeVisible({ timeout: 10000 });
  await expect(table.getByText('Vorgang B')).toBeVisible();

  // The folder's managed index.md is dropped by the query layer (OKF reserved
  // name), NOT by a filter — so it must not be a row even though the base has
  // only a plain folder source.
  await expect(table.getByText('index', { exact: true })).toHaveCount(0);
  await expect(table.locator('tbody tr')).toHaveCount(2);
});

test('pinboard: a pin while the head search narrows the board keeps every card of the view in its lists (0.8.4 to 0.8.7)', async ({ page }) => {
  // The board drew what the search let through, and a pin wrote its lists
  // healed to those cards: every other card's place left the .base, and the
  // sync carried it on. It heals against every card of the view now.
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Pinnwand.base'] = String(fs['/test-vault/Pinnwand.base']).replace('      render: pinboard', '      render: pinboard\n      pinboardOrder:\n        - "Zettel/Notiz.md"\n        - "Zettel/Einkauf.md"\n        - "Zettel/Weg.md"');
  });
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  await page.getByTestId('base-search-toggle').click();
  await page.getByTestId('base-search').locator('input').fill('Solaranlage');
  await expect(cards).toHaveCount(1);
  const idee = cards.filter({ hasText: 'Solaranlage' });
  await idee.hover();
  await idee.getByRole('button', { name: /Anpinnen|Pin/ }).click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']))
    .toContain('pinboardPinned');
  const written = String(await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']));
  expect(written).toContain('Zettel/Idee.md');
  // The cards the search hid keep their places; the path whose file is gone goes, as before.
  expect(written).toContain('Zettel/Notiz.md');
  expect(written).toContain('Zettel/Einkauf.md');
  expect(written).not.toContain('Zettel/Weg.md');
});

const pinboardFile = (page: Page) => page.evaluate(() => String((window as any).mockFs['/test-vault/Pinnwand.base']));
const orderOf = (yaml: string, list: string) => {
  // The entries of one YAML list of the view, in their order.
  const at = yaml.indexOf(`${list}:`);
  if (at < 0) return [] as string[];
  const out: string[] = [];
  for (const line of yaml.slice(at).split('\n').slice(1)) {
    const m = line.match(/^\s+- "?([^"]+)"?$/);
    if (!m) break;
    out.push(m[1]);
  }
  return out;
};

test('pinboard: a drag while the head search narrows the board keeps the hidden cards in their places (0.8.4 to 0.8.7)', async ({ page }) => {
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Zettel/Notiz.md'] = 'Nur Text zur Solaranlage\n';
    fs['/test-vault/Pinnwand.base'] = String(fs['/test-vault/Pinnwand.base']).replace('      render: pinboard', '      render: pinboard\n      pinboardOrder:\n        - "Zettel/Idee.md"\n        - "Zettel/Einkauf.md"\n        - "Zettel/Notiz.md"');
  });
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  await page.getByTestId('base-search-toggle').click();
  await page.getByTestId('base-search').locator('input').fill('Solaranlage');
  await expect(cards).toHaveCount(2);
  // Notiz is dragged onto the upper half of Idee: it goes before it.
  const from = (await cards.filter({ hasText: 'Nur Text' }).boundingBox())!;
  const to = (await cards.filter({ hasText: 'Dach' }).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 3 });
  await page.mouse.move(to.x + to.width / 2, to.y + 4, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => orderOf(await pinboardFile(page), 'pinboardOrder')).toEqual(['Zettel/Notiz.md', 'Zettel/Idee.md', 'Zettel/Einkauf.md']);
});

test('pinboard: a pin in a board embedded with "This note" keeps the cards outside the scope in their lists (0.8.7)', async ({ page }) => {
  // An embedded board shows the cards that link to its host note; a pin
  // healed its lists to those and took every other card's place out of the
  // .base. It heals against every card of the view now.
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Hosts'] = { isDir: true };
    fs['/test-vault/Hosts/Haus.md'] = '# Haus\n\n![[Pinnwand.base]]\n';
    fs['/test-vault/Pinnwand.base'] = String(fs['/test-vault/Pinnwand.base']).replace('      render: pinboard', '      render: pinboard\n      contextFilters:\n        - projekt\n      pinboardOrder:\n        - "Zettel/Notiz.md"\n        - "Zettel/Einkauf.md"\n        - "Zettel/Idee.md"');
    (window as any).__dbFiles.push({ id: 'h1', path: 'Hosts/Haus.md', title: 'Haus', mtime_local: 1750000030000, size_bytes: 10 });
    (window as any).__dbLinks.push({ source_path: 'Zettel/Idee.md', source_title: 'Idee', target_path: 'Haus', property_key: 'projekt' });
  });
  await page.goto('/');
  await openTreeNote(page, 'Hosts', 'Haus');
  const embed = page.locator('main .cm-note-embed').first();
  const cards = embed.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(1, { timeout: 15000 });
  const idee = cards.filter({ hasText: 'Solaranlage' });
  await idee.hover();
  await idee.getByRole('button', { name: /Anpinnen|Pin/ }).click();
  await expect.poll(async () => orderOf(await pinboardFile(page), 'pinboardPinned')).toEqual(['Zettel/Idee.md']);
  expect(orderOf(await pinboardFile(page), 'pinboardOrder')).toEqual(['Zettel/Notiz.md', 'Zettel/Einkauf.md']);
});

test('pinboard: cards render note bodies; checkbox and pin write back to the files', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');

  // All three Zettel render as cards; the body is RENDERED markdown (bold),
  // a leading H1 becomes the card title (dedupe) and stays out of the body.
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: 'Solaranlage' }).locator('strong', { hasText: 'pruefen' })).toBeVisible();

  // The note's plainva.header_color tints its card (E7) — computed background
  // differs from an untinted card.
  const einkauf = cards.filter({ hasText: 'Milch' });
  const tinted = await einkauf.evaluate((el) => getComputedStyle(el).backgroundColor);
  const plain = await cards.filter({ hasText: 'Nur Text' }).evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(tinted).not.toBe(plain);

  // Enabled view properties render on the card (maintainer 2026-07-17): the
  // view's order ticks note.frist (a date), so the card shows the labelled
  // formatted value; cards without the property show no property block.
  await expect(einkauf.locator('[data-pinboard-props]')).toContainText('Frist');
  await expect(einkauf.locator('[data-pinboard-props]')).toContainText('2026');
  await expect(cards.filter({ hasText: 'Nur Text' }).locator('[data-pinboard-props]')).toHaveCount(0);

  // Checkbox toggle writes [x] into the note through the adapter chain and the
  // board re-renders from the fresh FTS content (plainva-note-saved channel).
  await einkauf.locator('input[type="checkbox"]').first().click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Einkauf.md']))
    .toContain('- [x] Milch');

  // Pin via the hover control: the card moves into the pinned section and the
  // arrangement persists into the .base file (views[i].plainva.pinboardPinned).
  const idee = cards.filter({ hasText: 'Solaranlage' });
  await idee.hover();
  await idee.getByRole('button', { name: /Anpinnen|Pin/ }).click();
  await expect(page.getByText(/^(Angepinnt|Pinned)$/)).toBeVisible();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']))
    .toContain('pinboardPinned');
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']))
    .toContain('Zettel/Idee.md');
});

// Sammelplan 3.87 Nr. 4: a card is drawn from what was read before; a tick
// named its box by the place alone, so a note that moved on underneath got
// whatever line stood at that place now.
test('pinboard: a card drawn before its note changed ticks its own line or none, never the one now at its place', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const einkauf = page.locator('[data-pinboard-card]').filter({ hasText: 'Milch' });
  const boxes = einkauf.locator('input[type="checkbox"]');
  await expect(boxes).toHaveCount(2);

  // Another program puts a line on top of the list; the card still shows "Milch" first.
  await page.evaluate(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Zettel/Einkauf.md'] = fs['/test-vault/Zettel/Einkauf.md'].replace('- [ ] Milch', '- [ ] Eier\n- [ ] Milch');
  });
  await expect(boxes.first()).not.toBeChecked();
  await boxes.first().click();

  // That place names "Eier" now: nothing is ticked, and the card says so. (It
  // is then drawn anew from the index; this fixture's index keeps the old
  // revision, so the card itself stays as it was here.)
  const told = page.getByText(/^(Die Notiz hat sich geändert — Liste aktualisiert\.|The note changed — list refreshed\.)$/);
  await expect(told).toBeVisible();
  const unchanged = '- [ ] Eier\n- [ ] Milch\n- [x] Brot';
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Einkauf.md'] as string)).toContain(unchanged);
  await einkauf.screenshot({ path: test.info().outputPath('stale-card-refused.png') });

  // The same for the second box: its place is "Milch" now, which the card does not show there.
  await boxes.nth(1).click();
  await expect(told.first()).toBeVisible();
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Einkauf.md'] as string)).toContain(unchanged);
});

test('pinboard: renaming a note in the tree retargets its pinned arrangement in the .base (P5 sweep)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);

  // Pin the Idee card so the arrangement carries its path.
  const idee = cards.filter({ hasText: 'Solaranlage' });
  await idee.hover();
  await idee.getByRole('button', { name: /Anpinnen|Pin/ }).click();
  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']))
    .toContain('Zettel/Idee.md');

  // Rename the note through the file tree (inline rename) — the shared
  // renameFileWithLinkUpdates sweep must rewrite the pinboard path.
  const tree = page.getByTestId('file-tree');
  await tree.getByText('Zettel', { exact: true }).click();
  // The mock index titles carry the relative path, so the row reads "Zettel/Idee".
  // The menu closes on any scroll of the page, by its contract (Menu.tsx), and
  // the tree is still taking in the pin's write here. Twice in CI the open
  // menu went from under the click and the test ran into its 30 s (Sammelplan
  // § 3.25, cause not proven — the CI keeps the trace of such an attempt now).
  // A menu that closed before its entry was pressed is opened again; what is
  // tested is the rename and the arrangement, not this timing.
  await expect(async () => {
    await tree.getByText(/(^|\/)Idee$/).click({ button: 'right' });
    await page.getByText(/^(Umbenennen|Rename)$/).click({ timeout: 2_000 });
  }).toPass();
  const field = tree.locator('input');
  await expect(field).toBeVisible();
  await field.fill('Idee Neu');
  await field.press('Enter');

  await expect
    .poll(async () => await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']))
    .toContain('Zettel/Idee Neu.md');
  const baseText = await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']);
  expect(baseText).not.toContain('Zettel/Idee.md');
  await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Idee Neu.md'] !== undefined);
});

test('pinboard: chip bar filters by tags (AND, session-local)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);

  // Tag chips with counts; clicking #ideen narrows to the one carrying it.
  await expect(page.locator('[data-pinboard-chip="einkauf"]')).toContainText('2');
  await page.locator('[data-pinboard-chip="ideen"]').click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Nur Text');
  // The selection is session-local: nothing was written to the .base file.
  const baseText = await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand.base']);
  expect(baseText).not.toContain('ideen');
  await page.locator('[data-pinboard-chip="ideen"]').click();
  await expect(cards).toHaveCount(3);
});

// --- Pinboard "New entry" (plan Befunde 2026-09-24, E14–E16) ---------------
// "Entry" on a pinboard opens a window with a title and the REAL editor. The
// draft is a file from the first moment (in the base's folder, timestamp
// name); the window only ends it: Save keeps, closing keeps what was typed and
// takes back an empty draft, Discard asks.

const TIMESTAMP_DRAFT = /^\/test-vault\/Zettel\/\d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.\d{2}( \d+)?\.md$/;
const zettelDrafts = (page: Page) =>
  page.evaluate((re) => Object.keys((window as any).mockFs).filter((p) => new RegExp(re).test(p)), TIMESTAMP_DRAFT.source);

test('pinboard: "Entry" opens New entry with the real editor — completion, slash menu, live view — and the title becomes file name and heading', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  // The capture card and its "+" row are gone (E14).
  await expect(page.getByTestId('pinboard-capture-row')).toHaveCount(0);

  await page.getByTestId('base-new-entry').click();
  const dlg = page.getByTestId('pinboard-entry');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Zettel/');
  // The draft exists before a word is typed — its card stays hidden behind the window.
  await expect.poll(() => zettelDrafts(page)).toHaveLength(1);
  const [draft] = await zettelDrafts(page);
  await expect(cards).toHaveCount(3);
  await expect(dlg.getByTestId('pinboard-entry-title')).toBeFocused();

  // Title, then Enter moves on into the text — the real editor.
  await dlg.getByTestId('pinboard-entry-title').fill('Einkauf Samstag');
  await dlg.getByTestId('pinboard-entry-title').press('Enter');
  const content = dlg.locator('.cm-content');
  await expect(content).toBeFocused();
  await page.keyboard.type('**Olivenöl** für ');
  // `[[` completes against the vault, as in every note.
  await page.keyboard.type('[[Ide');
  const completion = page.locator('.cm-tooltip-autocomplete');
  await expect(completion).toBeVisible();
  await expect(completion.locator('li[role="option"]').first()).toContainText('Idee');
  // A click, not Enter: the menu ignores keys for its first 75 ms (CodeMirror's
  // interactionDelay), and a click also proves the menu is reachable above the
  // window's overlay.
  await pickCompletion(page, 'Idee');
  await page.keyboard.press('Enter');
  // The slash menu opens inside the window too.
  await page.keyboard.type('/');
  await expect(completion).toBeVisible();
  await page.keyboard.press('Escape');
  // The Escape closed the menu, not the window.
  await expect(dlg).toBeVisible();
  await page.keyboard.press('Backspace');
  await page.keyboard.type('- [ ] Rosmarin');
  // The selection bar works inside the window as well.
  await page.keyboard.press('Control+Shift+ArrowLeft');
  const selBar = dlg.locator('.pv-seltoolbar');
  await expect(selBar).toBeVisible();
  await selBar.getByRole('button', { name: /^(Bold|Fett)$/ }).click();
  await expect(content.locator('.cm-line', { hasText: 'Rosmarin' })).toContainText('**Rosmarin**');
  // Live view: the line the caret left renders its bold; its markers are hidden.
  const boldLine = content.locator('.cm-line', { hasText: 'Olivenöl' });
  await expect(boldLine).toContainText('Olivenöl für');
  await expect(boldLine).not.toContainText('**');

  // Ctrl+Enter saves — it does not toggle the task line the caret is on.
  await page.keyboard.press('Control+Enter');
  await expect(dlg).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Einkauf Samstag.md']))
    .toContain('**Olivenöl** für [[Idee');
  const saved = await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Einkauf Samstag.md']);
  expect(saved).toContain('type:');
  expect(saved).toContain('# Einkauf Samstag\n');
  expect(saved.match(/# Einkauf Samstag/g)).toHaveLength(1);
  expect(saved).toContain('[[Idee]]');
  expect(saved).toContain('- [ ] **Rosmarin**');
  // The draft travelled as a rename, it did not stay behind.
  expect(await page.evaluate((p) => (window as any).mockFs[p], draft)).toBeUndefined();
  await expect(cards).toHaveCount(4);
});

test('pinboard: New entry — an empty window leaves nothing, no title keeps the timestamp name, Discard asks and removes', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  const dlg = page.getByTestId('pinboard-entry');

  // Escape on an EMPTY window takes the own draft back — nothing is created.
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await expect.poll(() => zettelDrafts(page)).toHaveLength(1);
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => zettelDrafts(page)).toHaveLength(0);
  await expect(cards).toHaveCount(3);

  // Without a title the file keeps its timestamp name and gets no heading.
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await dlg.locator('.cm-content').click();
  await page.keyboard.type('Nur Body ohne Titel');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => zettelDrafts(page)).toHaveLength(1);
  const [kept] = await zettelDrafts(page);
  await expect.poll(() => page.evaluate((p) => (window as any).mockFs[p], kept)).toContain('Nur Body ohne Titel');
  expect(await page.evaluate((p) => (window as any).mockFs[p], kept)).not.toContain('# ');
  await expect(cards).toHaveCount(4);

  // Closing a window with text keeps the text (Escape never discards content).
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await dlg.locator('.cm-content').click();
  await page.keyboard.type('Bleibt stehen');
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect.poll(async () => (await zettelDrafts(page)).length).toBe(2);
  await expect(cards).toHaveCount(5);

  // Discard with content asks — and only a confirmed Discard removes it.
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await dlg.locator('.cm-content').click();
  await page.keyboard.type('Weg damit');
  await expect.poll(async () => (await zettelDrafts(page)).length).toBe(3);
  await dlg.getByTestId('pinboard-entry-discard').click();
  const confirm = page.getByRole('dialog', { name: /Eintrag verwerfen|Discard this entry/ });
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button', { name: /^(Abbrechen|Cancel)$/ }).click();
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('pinboard-entry-discard').click();
  await confirm.getByRole('button', { name: /^(Verwerfen|Discard)$/ }).click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(async () => (await zettelDrafts(page)).length).toBe(2);
  await expect(cards).toHaveCount(5);
});

test('pinboard: Enter in the title before the editor has loaded still moves on to the text', async ({ page }) => {
  // The editor is loaded lazily. Hold its module back so the Enter certainly
  // comes first — it used to be lost, and the focus stayed in the title.
  await page.route(/\/(src\/components\/Editor\.tsx|assets\/Editor-[^/]*\.js)(\?|$)/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  await expect(page.locator('[data-pinboard-card]')).toHaveCount(3);
  await page.getByTestId('base-new-entry').click();
  const dlg = page.getByTestId('pinboard-entry');
  await expect(dlg).toBeVisible();
  await expect(dlg.locator('.cm-content')).toHaveCount(0);
  await dlg.getByTestId('pinboard-entry-title').fill('Vorab');
  await dlg.getByTestId('pinboard-entry-title').press('Enter');
  await expect(dlg.locator('.cm-content')).toBeFocused({ timeout: 15000 });
  await page.keyboard.type('Danach im Text');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Vorab.md']))
    .toContain('Danach im Text');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Vorab.md'])).toContain('# Vorab\n');
});

test('pinboard: New entry - the first click into a long draft puts the caret where it lands and does not scroll away (Sammelplan 3.140 no. 2)', async ({ page }) => {
  // A template longer than the window, with its cursor at the end: the window
  // set that place when the text got the focus - and a click focuses the text
  // BEFORE CodeMirror sets the caret to the click, so the view scrolled to the
  // end while the caret went to the click.
  const lines = Array.from({ length: 80 }, (_, i) => `Zeile ${i + 1}`).join('\n');
  await page.goto('/');
  await page.evaluate((template) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Templates/Langvorlage.md'] = template;
    fs['/test-vault/Pinnwand.base'] = String(fs['/test-vault/Pinnwand.base']).replace('      render: pinboard', '      render: pinboard\n      newItemTemplate: Templates/Langvorlage.md');
  }, `${lines}\n\nEnde: {{cursor}}\n`);
  await openBase(page, 'Pinnwand');
  await expect(page.locator('[data-pinboard-card]')).toHaveCount(3);
  await page.getByTestId('base-new-entry').click();
  const dlg = page.getByTestId('pinboard-entry');
  await expect(dlg).toBeVisible();
  const content = dlg.locator('.cm-content');
  await expect(content).toContainText('Zeile 3', { timeout: 15000 });
  await expect(content).not.toBeFocused();

  const third = dlg.locator('.cm-line', { hasText: /^Zeile 3$/ });
  await third.click();
  await expect(content).toBeFocused();
  await expect(dlg.locator('.cm-activeLine')).toHaveText('Zeile 3');
  // Two frames for any scroll the focus asked for: the line clicked is still in view.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(null)))));
  const scroller = dlg.locator('.cm-scroller');
  const [box, view] = await Promise.all([third.boundingBox(), scroller.boundingBox()]);
  expect(box!.y).toBeGreaterThanOrEqual(view!.y - 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(view!.y + view!.height + 1);
  await page.keyboard.type('!');
  await expect(dlg.locator('.cm-activeLine')).toHaveText('Zeile 3!');

  // From the title, the keyboard still enters at the template's place.
  await dlg.getByTestId('pinboard-entry-title').fill('Lang');
  await dlg.getByTestId('pinboard-entry-title').press('Enter');
  await expect(content).toBeFocused();
});

test('pinboard: a right-click into the filter field of a card\'s label menu opens no menu over it (Sammelplan 3.141 no. 2)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  await cards.first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Labels$/ }).click();
  const labels = page.getByRole('menu', { name: /^Labels$/ });
  await expect(labels).toBeVisible();
  const filter = labels.getByRole('textbox', { name: /Label suchen|Search labels/ });
  await expect(filter).toBeFocused();
  await filter.fill('ide');

  // The app's text menu used to open over the label menu here, and a press on
  // its entries closed the label menu under it as a press beside it.
  await filter.click({ button: 'right' });
  await expect(page.getByRole('menu', { name: /^(Kontextmenü|Context menu)$/ })).toHaveCount(0);
  await expect(labels).toBeVisible();
  await expect(filter).toBeFocused();
  await expect(filter).toHaveValue('ide');
});

test('pinboard: New entry takes over the ACTIVE label as a removable chip', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Pinnwand');
  const cards = page.locator('[data-pinboard-card]');
  await expect(cards).toHaveCount(3);
  await page.locator('[data-pinboard-chip="einkauf"]').click();
  await expect(cards).toHaveCount(2);

  const dlg = page.getByTestId('pinboard-entry');
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await expect(dlg.getByTestId('pinboard-entry-chip')).toHaveText(['#einkauf']);
  await dlg.getByTestId('pinboard-entry-title').fill('Milch');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Milch.md']))
    .toMatch(/tags:\n\s+- einkauf/);

  // A chip taken off before saving does not reach the note.
  await page.getByTestId('base-new-entry').click();
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('pinboard-entry-chip').getByRole('button').click();
  await expect(dlg.getByTestId('pinboard-entry-chip')).toHaveCount(0);
  await dlg.getByTestId('pinboard-entry-title').fill('Ohne Label');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Ohne Label.md'])).toContain('# Ohne Label');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Ohne Label.md'])).not.toContain('einkauf');
});

test('pinboard: a slash command in New entry reaches the entry, not the note behind it', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Pinnwand-Notiz.md'] = '# Pinnwand-Notiz\n\nHost text\n\n![[Pinnwand.base]]\n';
  });
  await page.goto('/');
  // The host note is open in an editor underneath.
  await page.getByTestId('file-tree').getByText('Pinnwand-Notiz', { exact: true }).click();
  const embed = page.locator('.cm-note-embed').filter({ has: page.locator('[data-pinboard-card]') });
  await expect(embed.locator('[data-pinboard-card]')).toHaveCount(3, { timeout: 15000 });

  // "Entry" inside the EMBEDDED board opens the same window (it used to do nothing).
  await embed.getByTestId('base-new-entry').click();
  const dlg = page.getByTestId('pinboard-entry');
  await expect(dlg).toBeVisible();
  await dlg.getByTestId('pinboard-entry-title').fill('Aus der Notiz');
  await dlg.getByTestId('pinboard-entry-title').press('Enter');
  await page.keyboard.type('/icon');
  await pickCompletion(page, /Dokument-Icon|Document icon/);
  // The picker opens over the entry and takes the keyboard.
  const picker = page.getByTestId('emoji-picker');
  await expect(picker).toBeVisible();
  await expect(picker.getByTestId('picker-search')).toBeFocused();
  await page.keyboard.type('rocket');
  await picker.locator('button[aria-label="rocket"]').first().click();
  await expect.poll(async () => {
    const drafts = await zettelDrafts(page);
    return drafts.length === 1 ? page.evaluate((p) => (window as any).mockFs[p], drafts[0]) : '';
  }).toContain('icon:');
  // The host note did not get the icon.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand-Notiz.md'])).not.toContain('icon:');

  await dlg.locator('.cm-content').click();
  await page.keyboard.type('Aus dem Editor');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Aus der Notiz.md'])).toContain('# Aus der Notiz');
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/Aus der Notiz.md'])).toContain('Aus dem Editor');
  const host = await page.evaluate(() => (window as any).mockFs['/test-vault/Pinnwand-Notiz.md']);
  expect(host).not.toContain('icon:');
  expect(host).not.toContain('Aus dem Editor');
});

test('pinboard: an EMPTY pinboard offers New entry in its empty state', async ({ page }) => {
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Leer'] = { isDir: true };
    fs['/test-vault/LeerePinnwand.base'] = [
      'filters:',
      '  and:',
      '    - file.folder == "Leer"',
      'views:',
      '  - type: table',
      '    name: Pinnwand',
      '    plainva:',
      '      render: pinboard',
      '',
    ].join('\n');
  });
  await page.goto('/');
  await openBase(page, 'LeerePinnwand');
  const empty = page.getByTestId('base-empty-new');
  await expect(empty).toBeVisible();
  await empty.click();
  const dlg = page.getByTestId('pinboard-entry');
  await expect(dlg).toBeVisible();
  await expect(dlg).toContainText('Leer/');
  await dlg.getByTestId('pinboard-entry-title').fill('Erster Zettel');
  await dlg.getByTestId('pinboard-entry-save').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Leer/Erster Zettel.md'])).toContain('# Erster Zettel');
});

test('pinboard: what an app that went away left of an entry is finished at the next start — unchanged goes, changed stays (E15)', async ({ page }) => {
  // The state an app leaves when it is closed or killed with two entries open:
  // both drafts on record, one untouched, one typed into before the end.
  const written = '---\ntype: Note\ntags:\n  - zettel\n---\n';
  const sha256 = createHash('sha256').update(written).digest('hex');
  await page.addInitScript(({ written, sha256 }) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Zettel/2026-09-23 18.00.00.md'] = written;
    fs['/test-vault/Zettel/2026-09-23 18.05.00.md'] = written + 'Kaffee\n';
    fs['/test-vault/Zettel/2026-09-23 18.10.00.md'] = written;
    for (const path of ['Zettel/2026-09-23 18.00.00.md', 'Zettel/2026-09-23 18.05.00.md', 'Zettel/Weg.md']) {
      localStorage.setItem(`plainva-pinboard-draft:/test-vault:${path}`, JSON.stringify({ path, sha256, at: 1 }));
    }
  }, { written, sha256 });
  await page.goto('/');
  await expect(page.getByTestId('file-tree')).toBeVisible({ timeout: 15000 });
  // The untouched draft went the way closing its window would have taken it.
  await expect.poll(() => page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/2026-09-23 18.00.00.md'])).toBeUndefined();
  // What was typed into stays; a file nobody put on record is never touched,
  // even with the same bytes; and the record is empty afterwards.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/2026-09-23 18.05.00.md'])).toContain('Kaffee');
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Zettel/2026-09-23 18.10.00.md'])).toBe(written);
  await expect
    .poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('plainva-pinboard-draft:'))))
    .toEqual([]);
});


// --- Config redesign 2026-07-18 (variant C): reiter panel ---
test('Config reiter: tabs switch areas; view-type tile grid; filter shows a chip sentence', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  const panel = page.locator('.base-config-panel');
  await expect(panel).toBeVisible();

  // The area tabs are an icon-only segmented control (maintainer 2026-07-18):
  // no visible label text, but each tab keeps an accessible name.
  await expect(panel.locator('.base-cfg-tab').first()).toHaveText('');
  await expect(panel.getByRole('tab', { name: /^(Ansicht|View)$/ })).toBeVisible();

  // The panel opens on the VIEW area: the view-type tile grid (icon tiles for
  // all view types) is shown, with the current type (Table) marked active.
  const tiles = panel.locator('.base-cfg-typetile');
  await expect(tiles).toHaveCount(8);
  await expect(panel.locator('.base-cfg-typetile.active')).toHaveText(/Tabelle|Table/);
  await expect(panel.getByRole('radio', { name: /^(Board)$/ })).toBeVisible();

  // The Columns tab shows the visible/hidden split (not the view tiles).
  await configTab(page, 'columns');
  await expect(tiles).toHaveCount(0);
  await expect(panel.getByText(/^(Sichtbar|Visible)$/)).toBeVisible();

  // The Filter tab: a committed rule renders as a readable chip sentence.
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: /^(Wert|Value)/ }).click();
  await page.getByRole('option', { name: 'active', exact: true }).click();
  const chip = panel.locator('.base-cfg-chipsentence').first();
  await expect(chip).toBeVisible();
  await expect(chip).toContainText(/Status/);
  await expect(chip).toContainText('active');
});

test('Sub-items lives in the data-source tab for every view type; graph shows the compat hint', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();

  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  const panel = page.locator('.base-config-panel');
  await expect(panel).toBeVisible();

  // Sub-items is a database-STRUCTURE control (a self-relation), so it lives in
  // the data-source tab — and shows for every view type, not just the table
  // (maintainer 2026-07-18). Table view first:
  await configTab(page, 'source');
  await expect(panel.getByText(/^(Unterelemente|Sub-items)$/).first()).toBeVisible();

  // Switch the view type to List, then back to the data-source tab: the
  // sub-items control must still be there (it is not table-gated any more).
  await configTab(page, 'view');
  await panel.getByRole('radio', { name: /^(Liste|List)$/ }).click();
  await configTab(page, 'source');
  await expect(panel.getByText(/^(Unterelemente|Sub-items)$/).first()).toBeVisible();

  // Every Plainva-only view type shows the Obsidian-compatibility hint, incl.
  // graph (previously only board/calendar/timeline warned).
  await configTab(page, 'view');
  await panel.getByRole('radio', { name: /^(Graph)$/ }).click();
  await expect(page.getByRole('button', { name: /Trotzdem verwenden|Use anyway/ })).toBeVisible();
});

// --- Plan 2026-07-25 P4: a note opened on its own says which database it is in ---

test('Database context: opening an entry directly shows its databases and its parent', async ({ page }) => {
  // The gap this closes: reached from the tree, from search or through a link,
  // a database entry looked like any loose note — nothing said it was a row in
  // a database, let alone which one or under which parent.
  await page.goto('/');
  await expect(page.getByText('Projekte', { exact: true })).toBeVisible({ timeout: 10000 });

  // Reached through the file tree — i.e. WITHOUT any database on screen, which
  // is exactly the situation the bar is there for.
  await page.getByText('Projekte', { exact: true }).click();
  await page.locator('[data-tree-path="Projekte/Beta.md"]').click();

  const bar = page.getByTestId('note-db-bar');
  await expect(bar).toBeVisible({ timeout: 10000 });

  // Beta sits in several databases over the Projekte folder — all of them are
  // named (E6: no silent truncation), and the chip opens the database.
  await expect(bar.getByRole('button', { name: /Cockpit/ })).toBeVisible();
  await expect(bar.getByRole('button', { name: /Tasks/ })).toBeVisible();

  // Tasks.base declares sub-items via `parent`, and Beta's parent is Alpha —
  // so the trail reads Alpha › Beta rather than just naming the database.
  await expect(bar.getByRole('button', { name: /^Alpha$/ })).toBeVisible();
  await expect(bar).toContainText('Beta');

  await bar.getByRole('button', { name: /Cockpit/ }).click();
  await expect(page.getByRole('tab').filter({ hasText: 'Cockpit' })).toBeVisible();
});

test('the calendar view has three periods, and a spanning entry is one bar (S20)', async ({ page }) => {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const now = testNow();
  const dayKey = (d: number) => `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(d)}`;

  // The fixture puts its entries on the 15th to the 17th of the CURRENT month, and
  // the week assertion below reads the column of the 16th. That only holds while
  // today falls in the same week as the 16th — so this test was green for a few
  // days a month and red for the rest: on 2026-08-18 the 16th (a Sunday) had moved
  // into the previous week and its column was not rendered at all. Pinning the
  // browser clock to the 16th makes month, week and day deterministic without
  // touching what is asserted. Same class of defect as the frozen clock in
  // taskCompletion.test.ts.
  await page.clock.setFixedTime(new Date(now.getFullYear(), now.getMonth(), 16, 12, 0, 0));

  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Cal.base"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Cal.base"]').click();

  // The month is the default. The spanning entry (15th to 17th) is drawn as a
  // BAR — once per week row it touches, clipped at the edge, never as a chip on
  // each of its days. Whether that is one bar or two depends on where the week
  // boundary falls this month, which is exactly what "clipped, not repeated"
  // means; what must hold is that the days it covers carry no entry chip.
  await expect(page.getByTestId('base-span-bar').first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('base-span-bar').first()).toContainText('Gamma');
  await expect(page.getByTestId(`base-day-${dayKey(16)}`).getByText('Gamma')).toHaveCount(0);

  // Week: the timed entry shows its clock time — a date column that carries one
  // must not lose it just because the cell is small.
  await page.getByTestId('base-range-week').click();
  await expect(page.getByTestId(`base-day-${dayKey(16)}`)).toContainText('14:30');

  // Day: exactly one column.
  await page.getByTestId('base-range-day').click();
  await expect(page.getByTestId(/^base-day-/)).toHaveCount(1);

  await page.getByTestId('base-range-month').click();
  await expect(page.getByTestId('base-span-bar').first()).toBeVisible();
});

test('a column footer sums the column it is configured on, and leaves the others blank', async ({ page }) => {
  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Kundenkartei.base"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Kundenkartei.base"]').click();
  await expect(page.getByRole('table')).toBeVisible({ timeout: 10000 });

  // ACME has one open project, Globex none — the footer says 1 (S5).
  const foot = page.getByTestId('base-summary');
  await expect(foot).toBeVisible();
  const cells = foot.locator('td:not(.pv-selcol)');
  await expect(cells.nth(2)).toHaveText(/1$/);
  // A column without a summary stays empty rather than borrowing a number.
  await expect(cells.nth(0)).toHaveText('');
  await expect(cells.nth(1)).toHaveText('');
});

test('property names stay readable above summaries and a foreign formula survives other edits', async ({ page }) => {
  const label = 'A long property name with enough words to wrap across several lines';
  await page.addInitScript(({ label }) => {
    (window as any).mockFs['/test-vault/Cockpit.base'] = `filters:\n  and:\n    - file.folder == "Projekte"\nproperties:\n  note.prio:\n    displayName: ${label}\n    plainva:\n      input: number\nsummaries:\n  MyFormula: values.mean().round(3)\nviews:\n  - type: table\n    name: Tabelle\n    order: [file.name, note.prio, note.status]\n    summaries:\n      note.prio: MyFormula\n`;
  }, { label });
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'columns');
  const row = page.locator('.base-cfg-colrow').filter({ has: page.locator('.base-cfg-colname', { hasText: label }) });
  for (const width of [1280, 850]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(row.locator('.base-cfg-colname')).toHaveText(label);
    const layout = await row.evaluate(el => {
      const name = el.querySelector('.base-cfg-colname') as HTMLElement;
      const summary = el.querySelector('.base-cfg-colsummary') as HTMLElement;
      return { nameFits: name.scrollWidth <= name.clientWidth + 1, below: summary.getBoundingClientRect().top >= name.getBoundingClientRect().bottom };
    });
    expect(layout).toEqual({ nameFits: true, below: true });
    await expect(row.getByRole('button', { name: /Zusammenfassung für|Summary for/ })).toContainText('MyFormula');
  }
  const nameRow = page.locator('.base-cfg-colrow').filter({ has: page.locator('.base-cfg-colname', { hasText: /^Name$/ }) });
  await nameRow.getByRole('button', { name: /Zusammenfassung für|Summary for/ }).click();
  await page.getByRole('option', { name: /^(Filled|Gefüllt)$/ }).click();
  await expect(page.getByTestId('base-summary')).toContainText('3');
  const yaml = await page.evaluate(() => (window as any).mockFs['/test-vault/Cockpit.base']);
  expect(yaml).toContain('note.prio: MyFormula');
  expect(yaml).toContain('MyFormula: values.mean().round(3)');
});

test('the timeline draws milestones as diamonds and dependencies as arrows', async ({ page }) => {
  // The fixture puts Alpha/Beta/Gamma on the 15th to the 17th of the CURRENT
  // month, while the timeline shows a 21-day window that `windowAround` starts
  // at today MINUS 7 days. So the 15th drops out of view the moment today
  // passes the 22nd: this case was green on 2026-08-22 and red on the 23rd
  // without a line of code changing. Pinning the browser clock to the 16th
  // keeps the whole fixture in the window without touching what is asserted.
  // Same class as the pinned clock in the calendar-periods case above.
  const pinned = testNow();
  await page.clock.setFixedTime(new Date(pinned.getFullYear(), pinned.getMonth(), 16, 12, 0, 0));
  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Zeit.base"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Zeit.base"]').click();

  // Alpha and Beta have a date and NO end — a moment, not a span. They render
  // as diamonds; Gamma, which has both, stays a bar (plan Projektwerkzeug S7).
  await expect(page.locator('[data-testid="tl-milestone"][data-path="Projekte/Alpha.md"]')).toBeVisible({ timeout: 10000 });
  await expect(page.locator('[data-testid="tl-milestone"][data-path="Projekte/Beta.md"]')).toBeVisible();
  await expect(page.locator('[data-testid="tl-bar"][data-path="Projekte/Gamma.md"]')).toBeVisible();
  // A bar and a diamond are different shapes, not the same shape twice.
  await expect(page.locator('[data-testid="tl-bar"][data-path="Projekte/Alpha.md"]')).toHaveCount(0);

  // Beta waits for Gamma (`blockedBy` in its frontmatter): one arrow, drawn in
  // the overlay above the rows (S9).
  const deps = page.getByTestId('tl-deps');
  await expect(deps).toBeVisible();
  const arrow = deps.locator('path[marker-end]');
  await expect(arrow).toHaveCount(1);

  // The arrow has to END on Beta's row, not merely exist. The first draft
  // derived the vertical position from a constant row height and from a grid
  // that included the day header — the line landed a whole row too high, and
  // an assertion that only counted arrows called that green.
  const arrowEndY = await arrow.evaluate((el) => {
    const svg = el.closest('svg')!.getBoundingClientRect();
    const b = (el as SVGGraphicsElement).getBoundingClientRect();
    // `M x1 y1 H mid V y2 H x2` — the last segment runs at y2, the bottom or
    // top edge of the box depending on direction. Take the end point directly.
    const path = el as SVGPathElement;
    const p = path.getPointAtLength(path.getTotalLength());
    return { y: p.y + svg.top, boxTop: b.top };
  });
  const betaBox = await page.locator('[data-testid="tl-milestone"][data-path="Projekte/Beta.md"]').boundingBox();
  expect(betaBox).not.toBeNull();
  const betaCentre = betaBox!.y + betaBox!.height / 2;
  expect(Math.abs(arrowEndY.y - betaCentre)).toBeLessThan(12);
});

test('the timeline is a row per entry, and dragging an edge writes the end (S21)', async ({ page }) => {
  // The fixture puts Alpha/Beta/Gamma on the 15th to the 17th of the CURRENT
  // month, while the timeline shows a 21-day window that `windowAround` starts
  // at today MINUS 7 days. So the 15th drops out of view the moment today
  // passes the 22nd: this case was green on 2026-08-22 and red on the 23rd
  // without a line of code changing. Pinning the browser clock to the 16th
  // keeps the whole fixture in the window without touching what is asserted.
  // Same class as the pinned clock in the calendar-periods case above.
  const pinned = testNow();
  await page.clock.setFixedTime(new Date(pinned.getFullYear(), pinned.getMonth(), 16, 12, 0, 0));
  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Zeit.base"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Zeit.base"]').click();

  // A bar per entry, and a today line across all of them.
  const bars = page.getByTestId('tl-bar');
  await expect(bars.first()).toBeVisible({ timeout: 10000 });
  await expect(page.getByTestId('tl-today-line')).toBeVisible();

  // The colour follows the status column: the bar takes a PALETTE slot rather
  // than the accent. (Which slot two different values land on is the palette's
  // business — asserting they differ would be asserting a hash.)
  const gamma = page.locator('[data-testid="tl-bar"][data-path="Projekte/Gamma.md"]');
  await expect(gamma).toHaveAttribute('style', /--chip-\d+-bg/);

  // Drag Gamma's right edge two days further and the END column is written —
  // the whole point of the step.
  const handle = gamma.getByTestId('tl-handle-end');
  // Three weeks are wider than the window — scrolling to the handle first is
  // both what a user does and what proves the column arithmetic survives a
  // horizontal scroll.
  await handle.scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 112, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();

  const pad2 = (n: number) => String(n).padStart(2, '0');
  const now = testNow();
  const expected = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-19`;
  await expect
    .poll(async () => await page.evaluate(() => (window as any).__writtenFiles?.['Projekte/Gamma.md'] ?? ''), { timeout: 8000 })
    .toContain(expected);
});

test('database export keeps the current result table and requires an explicit values choice for unsupported columns', async ({ page }, testInfo) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');
  await expect(page.locator('table').getByText('Alpha')).toBeVisible();
  await page.evaluate(() => {
    const original = (window as any).__TAURI_INTERNALS__.invoke;
    (window as any).__TAURI_INTERNALS__.invoke = async (cmd: string, args: any, options: any) => {
      if (cmd === 'plugin:dialog|save') return '/exports/Result.base';
      if (cmd === 'plugin:fs|write_text_file') {
        const target = options?.headers?.path ? decodeURIComponent(options.headers.path) : args?.path;
        if (target === '/exports/Result.base') {
          (window as any).__baseExport = new TextDecoder().decode(new Uint8Array(args)); return null;
        }
      }
      return original(cmd, args, options);
    };
  });
  const openExport = async () => {
    await page.locator('.base-header-container').getByRole('button', { name: /Menü|Menu/ }).click();
    await page.getByRole('menuitem', { name: /Tabelle exportieren|Export table/ }).click();
    return page.getByTestId('base-export-dialog');
  };
  const dialog = await openExport();
  await expect(dialog).toContainText(/Ergebniszeilen: 3|Result rows: 3/);
  await expect(dialog.getByRole('button', { name: /Formeln|Formulas/ })).toBeEnabled();
  await dialog.getByRole('button', { name: /Formeln|Formulas/ }).click();
  await expect(dialog).toBeHidden();
  const formulaFile = await page.evaluate(() => (window as any).__baseExport);
  expect(formulaFile).toContain('Projekte/Alpha.md');
  expect(formulaFile).toContain('Projekte/Beta.md');
  expect(formulaFile).toContain('Projekte/Gamma.md');
  await openBase(page, 'Kundenkartei');
  const unsupported = await openExport();
  await expect(unsupported.getByRole('button', { name: /Formeln|Formulas/ })).toBeDisabled();
  await expect(unsupported).toContainText(/Rückbeziehungen|Reverse relations/);
  await unsupported.evaluate(async el => {
    await Promise.all([...el.getAnimations({ subtree: true }), ...el.parentElement!.getAnimations()].map(animation => animation.finished.catch(() => {})));
  });
  await page.screenshot({ path: testInfo.outputPath('base-export.png') });
  await unsupported.getByRole('button', { name: /Werte|Values/ }).click();
  await expect(unsupported).toBeHidden();
  const csv = await page.evaluate(() => (window as any).__baseExport);
  expect(csv).toContain('"file.path"');
  expect(csv).toContain('"1"');
  expect(csv).toContain('"0"');
  await expect(page.locator('table').getByText('ACME')).toBeVisible();
});

test('a rollup column shows the computed value and refuses to be edited', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Kundenkartei');
  await expect(page.locator('table').getByText('ACME')).toBeVisible();

  // ACME has one project (Alpha, status "active"), Globex has none. The rollup
  // counts the linked projects that are not done.
  const acmeRow = page.locator('table tbody tr').filter({ hasText: 'ACME' });
  const globexRow = page.locator('table tbody tr').filter({ hasText: 'Globex' });
  await expect(acmeRow.locator('td:not(.pv-selcol)').nth(2)).toHaveText('1');
  // Nothing linked is a real zero here — count measures notes, not values.
  await expect(globexRow.locator('td:not(.pv-selcol)').nth(2)).toHaveText('0');

  // Double-clicking a derived cell must not open an editor: the number does not
  // live in this note, so there is nothing here to type into.
  await acmeRow.locator('td:not(.pv-selcol)').nth(2).dblclick();
  await expect(acmeRow.locator('td:not(.pv-selcol)').nth(2).locator('input, textarea')).toHaveCount(0);
  await expect(acmeRow.locator('td:not(.pv-selcol)').nth(2)).toHaveText('1');
});

// S18: an empty view offers the one action the surface can keep. Five views
// each carried a bare sentence and the list view had none at all — a database
// with no matching entries rendered a blank canvas next to a "+ Eintrag"
// button the empty state never mentioned.
test('Base empty view: the sentence carries the create action (S18)', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'MultiView');
  await page.getByText('Liste', { exact: true }).click();
  await expect(page.locator('.base-view-tab.active')).toContainText('Liste');

  // Filter the list down to nothing: every row HAS a status, so "is empty"
  // matches none. (A free-text value would need the value combobox to accept
  // an unknown entry — the operator is the shorter honest route to zero rows.)
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');
  await page.getByRole('button', { name: /Filter hinzufügen|Add filter/ }).click();
  await page.getByRole('button', { name: /Filterspalte|Filter column/ }).click();
  await page.getByRole('option', { name: 'Status', exact: true }).click();
  await page.getByRole('button', { name: /Filteroperator|Filter operator/ }).click();
  await page.getByRole('option', { name: /^(ist leer|is empty)$/ }).click();

  // Scoped by its action: since the Design-Runde (E3) every empty list in the
  // window says so through the same primitive, so the bare class matches the
  // sidebar's empty bookmarks as well.
  const empty = page.locator('.pv-empty', { has: page.getByTestId('base-empty-new') });
  await expect(empty).toBeVisible({ timeout: 10000 });
  await expect(empty.getByTestId('base-empty-new')).toBeVisible();
});

// Plan Mehrfachauswahl (2026-08-19): the click in a database view was already
// spoken for — a cell click opens the inline editor, a list title opens the
// note — so selecting several rows needed a surface of its own.
test('Base table: the checkbox column selects rows and the bar replaces the toolbar', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  const table = page.locator('table');
  await expect(table.locator('tbody tr')).toHaveCount(3);
  // Nothing selected: the ordinary toolbar is there, the bar is not.
  await expect(page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ })).toBeVisible();
  await expect(page.getByTestId('base-selbar')).toHaveCount(0);

  await page.getByTestId('base-select-row').first().click();

  // The bar took the toolbar's place — it did not stack under it.
  await expect(page.getByTestId('base-selbar')).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ })).toHaveCount(0);
  await expect(page.getByTestId('base-selbar')).toContainText(/1/);
  await expect(page.locator('tr.is-selected')).toHaveCount(1);

  // Shift extends from the anchor: three rows, one gesture.
  await page.getByTestId('base-select-row').nth(2).click({ modifiers: ['Shift'] });
  await expect(page.locator('tr.is-selected')).toHaveCount(3);

  // A click on a TICKED box unticks it (finding 2026-09-03). Read as an
  // Explorer click it re-selected the row and the tick never came off.
  await page.getByTestId('base-select-row').nth(1).click();
  await expect(page.locator('tr.is-selected')).toHaveCount(2);
  await expect(page.getByTestId('base-select-row').nth(1)).not.toBeChecked();
  await page.getByTestId('base-select-row').nth(1).click();
  await expect(page.locator('tr.is-selected')).toHaveCount(3);

  // The header box clears when everything is already picked.
  await page.getByTestId('base-select-all').click();
  await expect(page.locator('tr.is-selected')).toHaveCount(0);
  await expect(page.getByTestId('base-selbar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ })).toBeVisible();
});

test('Base table: a selection sets one property on every picked row', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  await page.getByTestId('base-select-all').click();
  await expect(page.locator('tr.is-selected')).toHaveCount(3);

  await page.getByTestId('base-sel-setvalue').click();
  const pop = page.getByTestId('base-bulkset');
  await expect(pop).toBeVisible();

  // Both footer buttons lie INSIDE the panel (finding 2026-09-03): the panel
  // used to inherit a 300px ceiling, and a right-aligned footer wider than that
  // spilled to the left, cutting "Abbrechen" off where no scroll could reach it.
  const panelBox = await pop.boundingBox();
  const applyBox = await pop.getByTestId('base-bulkset-apply').boundingBox();
  const cancelBox = await pop.getByRole('button', { name: /^(Abbrechen|Cancel)$/ }).boundingBox();
  for (const box of [applyBox, cancelBox]) {
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(panelBox!.x - 0.5);
    expect(box!.x + box!.width).toBeLessThanOrEqual(panelBox!.x + panelBox!.width + 0.5);
  }

  // Pick the status column and type a value (this fixture's status column is
  // untyped, so the popover offers a text field rather than an option list).
  await pop.getByTestId('base-bulkset-column').click();
  await page.getByRole('option', { name: /^Status$/ }).click();
  await pop.getByTestId('base-bulkset-value').fill('archiviert');
  await pop.getByTestId('base-bulkset-apply').click();

  // Every row of the view is picked, so the threshold question appears — the
  // same second look deleting asks (E5). Confirming it is part of the flow.
  await page.getByRole('button', { name: /^(OK|Bestätigen|Confirm)$/ }).click();

  // It reached the FILES — the only thing that really counts.
  for (const name of ['Alpha', 'Beta', 'Gamma']) {
    await expect
      .poll(async () => await page.evaluate((n) => (window as any).mockFs[`/test-vault/Projekte/${n}.md`], name), { timeout: 10000 })
      .toContain('status: archiviert');
  }
});

test('Base list: the card checkbox selects without opening the note', async ({ page }) => {
  await page.goto('/');
  await openBase(page, 'Cockpit');

  // Switch this view to the list type.
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'view');
  await page.locator('.base-config-panel').getByRole('radio', { name: /^(Liste|List)$/ }).click();
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();

  const cards = page.getByTestId('base-row');
  await expect(cards.first()).toBeVisible();

  await cards.first().getByTestId('base-select-row').click();
  await expect(page.getByTestId('base-selbar')).toBeVisible();
  // The peek did NOT open: the checkbox is its own target, not the title.
  await expect(page.locator('.pv-peek-card')).toHaveCount(0);
});

test('the calendar view title opens the date jump picker, and a picked day is shown (plan Kalender 2026-09-10)', async ({ page }) => {
  await page.goto('/');
  const aside = page.locator('aside[aria-label="Left Sidebar"]');
  await expect(aside.locator('[data-tree-path="Cal.base"]')).toBeVisible({ timeout: 10000 });
  await aside.locator('[data-tree-path="Cal.base"]').click();

  const title = page.getByTestId('base-cal-title');
  await expect(title).toBeVisible({ timeout: 10000 });
  const before = (await title.textContent())!.trim();
  await title.click();
  await expect(page.getByTestId('base-cal-jump-picker')).toBeVisible();

  const year = testNow().getFullYear() + 1;
  await page.getByTestId('base-cal-jump-next-year').click();
  await page.getByTestId('base-cal-jump-month-2').click();
  await page.getByTestId(`base-cal-jump-day-${year}-03-03`).click();
  await expect(page.getByTestId('base-cal-jump-picker')).toHaveCount(0);
  await expect(title).not.toHaveText(before);
  await expect(page.getByTestId(`base-day-${year}-03-03`)).toBeVisible();
});

/*
 * A new entry of a database embedded in a note links itself into its host —
 * and never replaces a link the host carries (Sammelplan § 3.134 Nr. 1, fixed
 * in App 752717010). The desktop asked the INDEX whether the host's
 * single-value slot was taken; where the index was behind the note, or did
 * not take its block at all (an empty `tags:`), it said "empty" and the link
 * was replaced without a word. Here the index knows both hosts and none of
 * their links: one host whose slot is empty gets the new entry, the other
 * keeps the link it carries.
 *
 * Its own pair of databases, so the host's database is the only one that
 * claims the host's folder — an embedded database scopes itself to its host
 * only where one database governs the host.
 */
test('Embedded database: a new entry fills the host\'s empty single link, and never replaces one the index does not know of (§ 3.134)', async ({ page }) => {
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Auftraege'] = { isDir: true };
    fs['/test-vault/Firmen'] = { isDir: true };
    fs['/test-vault/Auftraege.base'] = [
      'filters:', '  and:', '    - file.folder == "Auftraege"',
      'properties:', '  note.firma:', '    plainva:', '      input: relation', '      relationBase: Firmen.base', '      relationLimit: one',
      'views:', '  - type: table', '    name: Tabelle', '    order:', '      - file.name', '      - note.firma', '',
    ].join('\n');
    fs['/test-vault/Firmen.base'] = [
      'filters:', '  and:', '    - file.folder == "Firmen"',
      'properties:', '  note.auftraege:', '    plainva:', '      reverseOf:', '        base: Auftraege.base', '        property: firma',
      'views:', '  - type: table', '    name: Tabelle', '    order:', '      - file.name', '      - note.auftraege', '',
    ].join('\n');
    fs['/test-vault/Firmen/Initech.md'] = '# Initech\n';
    // Its link stands in a block the index did not take (the empty `tags:`).
    fs['/test-vault/Auftraege/Taken.md'] = '---\nfirma: "[[Initech]]"\ntags:\n---\n# Taken\n\n![[Firmen.base]]\n';
    fs['/test-vault/Auftraege/Open.md'] = '---\nstatus: offen\n---\n# Open\n\n![[Firmen.base]]\n';
    (window as any).__dbFiles.push(
      { id: 'a1', path: 'Auftraege/Taken.md', title: 'Taken', mtime_local: 1750000020000, size_bytes: 10 },
      { id: 'a2', path: 'Auftraege/Open.md', title: 'Open', mtime_local: 1750000021000, size_bytes: 10 },
      { id: 'f1', path: 'Firmen/Initech.md', title: 'Initech', mtime_local: 1750000022000, size_bytes: 10 },
    );
    (window as any).__dbProps['a2'] = [{ key: 'status', value: 'offen', type: 'text' }];
  });
  await page.goto('/');
  const create = (embed: ReturnType<Page['locator']>) => embed.locator('[data-tip="Neues Element anlegen"], [data-tip="Create a new item"]');
  const file = (path: string) => page.evaluate((p) => (window as any).mockFs[`/test-vault/${p}`] as string | undefined, path);
  const firmen = async () => (await page.evaluate(() => Object.keys((window as any).mockFs)))
    .filter((p) => p.startsWith('/test-vault/Firmen/') && p !== '/test-vault/Firmen/Initech.md');

  // The host with an empty slot: the new entry is linked into it.
  await openTreeNote(page, 'Auftraege', 'Open');
  const embed = page.locator('main .cm-note-embed').first();
  await expect(create(embed)).toBeVisible({ timeout: 15000 });
  await create(embed).click();
  await expect.poll(firmen).toHaveLength(1);
  const [first] = await firmen();
  const firstName = first.split('/').pop()!.replace(/\.md$/, '');
  await expect.poll(async () => (await file('Auftraege/Open.md'))?.split('\n').find((line) => line.startsWith('firma:'))).toContain(`[[${firstName}]]`);
  await page.locator('.pv-peek-actions').getByRole('button', { name: /Schließen|Close/ }).click();

  // The host whose link the index does not know: it keeps it, and says why nothing was linked.
  await page.locator('aside[aria-label="Left Sidebar"] [data-tree-path="Auftraege/Taken.md"]').click();
  await expect(page.locator('main .cm-content').first()).toContainText('Taken');
  await expect(create(embed)).toBeVisible({ timeout: 15000 });
  await create(embed).click();
  await expect.poll(firmen).toHaveLength(2);
  await expect(page.locator('.pv-toast', { hasText: /Nicht verknüpft|Not linked/ })).toBeVisible();
  expect(await file('Auftraege/Taken.md')).toBe('---\nfirma: "[[Initech]]"\ntags:\n---\n# Taken\n\n![[Firmen.base]]\n');
});

// --- Findings of the .base reference (03.11.) --------------------------------
// A condition Plainva cannot read stays in the file but filters nothing; the
// panel showed it as written and said nothing. And deleting a view handed its
// native keys (`limit`) to the next view, which lost its own (`image`).
test('An unreadable filter is marked as not applied; deleting a view leaves the other its own keys', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Rawfilter.base'] = [
      'filters:',
      '  and:',
      '    - file.folder == "Projekte"',
      'views:',
      '  - type: table',
      '    name: Erste',
      '    limit: 7',
      '    order:',
      '      - file.name',
      '      - note.status',
      '    filters:',
      '      and:',
      `        - 'status == "active"'`,
      '        - prio > 2',
      '        - and:',
      `            - 'status == "active"'`,
      '            - or:',
      `                - 'a && b'`,
      `                - 'prio == "1"'`,
      '  - type: cards',
      '    name: Zweite',
      '    image: note.cover',
      '    cardSize: 180',
      '',
    ].join('\n');
  });
  await page.goto('/');
  await openBase(page, 'Rawfilter');
  await page.getByRole('button', { name: /^(Konfigurieren|Configure)$/ }).click();
  await configTab(page, 'filter');

  const notes = page.locator('.base-config-panel').getByTestId('filter-not-applied');
  await expect(notes).toHaveCount(2);
  await expect(notes.nth(0)).toHaveText(/Nicht angewendet: Plainva kann diese Bedingung nicht lesen|Not applied: Plainva cannot read this condition/);
  await expect(notes.nth(1)).toHaveText(/(Nicht angewendet, weil Plainva sie nicht lesen kann|Not applied, because Plainva cannot read it): a && b/);
  if (process.env.PLAINVA_EVIDENCE) await page.screenshot({ path: testInfo.outputPath('desktop-filter-not-applied.png') });

  // Delete the first (active) view from its tab menu.
  await page.locator('.base-view-tabs').getByRole('button', { name: /^(Ansichts-Optionen|View options)$/ }).click();
  await page.getByRole('menuitem', { name: /^(Löschen|Delete)$/ }).click();
  const base = () => page.evaluate(() => String((window as any).mockFs['/test-vault/Rawfilter.base']));
  await expect.poll(base).not.toContain('name: Erste');
  const written = await base();
  expect(written).toContain('name: Zweite');
  expect(written).toContain('image: note.cover');
  expect(written).toContain('cardSize: 180');
  expect(written).toContain('type: cards');
  expect(written).not.toContain('limit: 7');
});

// A computed column is never edited and never written (review 2026-12-29,
// F6): a formula cell and a rollup cell open no editor on a click or a double
// click, the note keeps every byte, and a selection does not offer either
// column to set. The phone's twin: apps/mobile/e2e-prod/base-computed-columns.spec.ts.
test('Base table: formula and rollup cells open no editor and a selection does not offer them', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Formeln.base'] = [
      'filters:', '  and:', '    - file.folder == "Projekte"', 'formulas:', "  doppelt: 'prio * 2'",
      'views:', '  - type: table', '    name: Tabelle', '    order:', '      - file.name', '      - note.prio', '      - formula.doppelt', '',
    ].join('\n');
  });
  await page.goto('/');
  const note = (path: string) => page.evaluate((p) => (window as any).mockFs[p], path);

  for (const [base, row, cell, path] of [
    ['Formeln', 'Alpha', 2, '/test-vault/Projekte/Alpha.md'],
    ['Kundenkartei', 'ACME', 2, '/test-vault/Kunden/ACME.md'],
  ] as const) {
    await openBase(page, base);
    const tr = page.locator('table tbody tr').filter({ hasText: row }).first();
    await expect(tr).toBeVisible();
    const before = await note(path);
    const td = tr.locator('td:not(.pv-selcol)').nth(cell);
    const editor = page.locator('.base-inline-editor').or(td.locator('input:not([type=checkbox]), textarea'));
    await td.click();
    await page.waitForTimeout(300);
    await expect(editor).toHaveCount(0);
    await td.dblclick();
    await page.waitForTimeout(300);
    await expect(editor).toHaveCount(0);
    expect(await note(path)).toBe(before);

    await page.getByTestId('base-select-all').click();
    const setValue = page.getByTestId('base-sel-setvalue');
    if (base === 'Kundenkartei') {
      // Nothing here can be set: a reverse relation and a rollup
      // (isComputedCellColumn keeps the rollup out of the selection).
      await expect(setValue).toBeDisabled();
    } else {
      await setValue.click();
      const pop = page.getByTestId('base-bulkset');
      await pop.getByTestId('base-bulkset-column').click();
      const options = (await page.getByRole('option').allInnerTexts()).map((t) => t.trim());
      expect(options, 'the plain property is offered').toContain('Prio');
      expect(options.some((t) => /doppelt/i.test(t)), options.join(' | ')).toBe(false);
      await page.keyboard.press('Escape');
    }
    await page.keyboard.press('Escape');
  }
});

test('Base table: an untyped [[link]] to a missing note is a text link, and a click creates and opens the note (review 2026-12-28)', async ({ page }) => {
  // A column without a type draws its value as text with live links; a link
  // to a note that does not exist creates it, as a link in a note does. The
  // phone does the same (apps/mobile/e2e-prod/base-reference-chips.spec.ts).
  await page.addInitScript(() => {
    const fs = (window as any).mockFs;
    fs['/test-vault/Lose.base'] = [
      'filters:', '  and:', '    - file.folder == "Projekte"',
      'views:', '  - type: table', '    name: Lose', '    order:', '      - file.name', '      - note.kunde', '',
    ].join('\n');
  });
  await page.goto('/');
  await openBase(page, 'Lose');
  const row = page.locator('tr', { hasText: 'Gamma' });
  const link = row.locator('.pv-web-link', { hasText: 'Nirgendwo' });
  await expect(link).toBeVisible({ timeout: 10000 });
  await expect(row.locator('.pv-chip')).toHaveCount(0);
  await link.click();
  await expect
    .poll(async () => await page.evaluate(() => Object.keys((window as any).mockFs).filter((p) => /\/Nirgendwo\.md$/.test(p))))
    .toHaveLength(1);
  // Nothing was written into the row's own note.
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Gamma.md'])).toBe('---\nstatus: active\nprio: 3\nkunde: "[[Nirgendwo]]"\n---\n# Gamma\n\n- [ ] Eins\n- [x] Zwei\n');
});

test('Base list: an entry shows the view\'s columns in their order, a file property among them, each with its label (review 2026-12-29, F5)', async ({ page }) => {
  // The desktop half of apps/mobile/e2e-prod/base-list-columns.spec.ts: the
  // list draws every column of the view's order below the title, label over
  // value, and nothing outside the order (Alpha also carries `kunde`).
  await page.addInitScript(() => {
    (window as any).mockFs['/test-vault/Listing.base'] = [
      'filters:', '  and:', '    - file.folder == "Projekte"',
      'views:', '  - type: list', '    name: Listing', '    order:', '      - file.name', '      - note.status', '      - file.size', '      - note.prio', '',
    ].join('\n');
  });
  await page.goto('/');
  await openBase(page, 'Listing');
  const entry = page.locator('h3', { hasText: /^Alpha$/ }).locator('xpath=../..');
  await expect(entry).toBeVisible({ timeout: 10000 });
  const fields = entry.locator(':scope > div:nth-child(2) > div');
  await expect(fields.locator(':scope > span:first-child')).toHaveText([/^status$/i, /^(size|größe)$/i, /^prio$/i]);
  await expect(fields.nth(0).locator(':scope > span:last-child')).toContainText('active');
  await expect(fields.nth(2).locator(':scope > span:last-child')).toContainText('2');
  await expect(fields.nth(1).locator(':scope > span:last-child')).not.toHaveText('');
});

// The drags write too: a board grouped by a rollup writes nothing, the card
// stays where the note puts it (review 2026-12-29, F6 follow-up). A timeline
// placed by a rollup's date writes through the same handleCellSave; this
// fixture's index cannot compute a date rollup, so that case is in
// useBaseCells.computed.test.tsx. The phone's twins: base-computed-columns.spec.ts.
const rollupViewsYaml = (view: string[]) => [
  'filters:', '  and:', '    - file.folder == "Projekte"',
  'properties:',
  '  note.kunde:', '    plainva:', '      input: relation', '      relationBase: Kundenkartei.base', '      relationLimit: one',
  '  note.anzahl:', '    plainva:', '      rollup:', '        through: kunde', '        of: seit', '        fn: count',
  '  note.kseit:', '    plainva:', '      rollup:', '        through: kunde', '        of: seit', '        fn: earliest',
  '  note.ende:', '    plainva:', '      input: date',
  'views:', '  - type: table', '    name: Tabelle', '    order:', '      - file.name', '      - note.anzahl', '      - note.kseit', '      - note.ende',
  '    plainva:', ...view.map((l) => `      ${l}`), '',
].join('\n');

test('Base board grouped by a rollup: a card carried to another column goes back and the note is not written', async ({ page }) => {
  await page.addInitScript((yaml) => {
    const fs = (window as any).mockFs;
    fs['/test-vault/RollupBoard.base'] = yaml;
    fs['/test-vault/Kunden/ACME.md'] = '---\nbranche: tech\nseit: 2026-11-09\n---\n# ACME';
  }, rollupViewsYaml(['render: board', 'groupBy: anzahl']));
  await page.goto('/');
  await openBase(page, 'RollupBoard');
  const before = await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md']);
  const card = page.locator('[data-tip="Alpha"]');
  await expect(card).toBeVisible({ timeout: 10000 });
  const one = page.getByTestId('board-col-count-1');
  const zero = page.getByTestId('board-col-count-0');
  await expect(one).toHaveText('1');
  const zeroBefore = await zero.innerText();
  const target = page.getByTestId('board-col-header-0');
  const cardBox = (await card.boundingBox())!;
  const targetBox = (await target.boundingBox())!;
  await page.mouse.move(cardBox.x + cardBox.width / 2, cardBox.y + cardBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + targetBox.height / 2, { steps: 10 });
  await page.mouse.up();
  await page.waitForTimeout(1000);
  await expect(one).toHaveText('1');
  await expect(zero).toHaveText(zeroBefore);
  expect(await page.evaluate(() => (window as any).mockFs['/test-vault/Projekte/Alpha.md'])).toBe(before);
});
