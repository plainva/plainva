import type { IDatabaseAdapter } from "@plainva/core";
import type { MailEnvelope, MailMessage } from "./types";
import { formatMessageIds, threadFields } from "./threading";

/**
 * Offline reading for mail (mail feinplan, cache stage; lifted to the shared
 * seam for the desktop in issue #34 wave 3).
 *
 * Deliberately a CACHE, never a source of truth: the server always wins, and
 * nothing here is ever the only copy of anything. A phone loses signal in a
 * lift and a laptop opens its mail before the network is up; the point is that
 * the list you just looked at is still there, not that the app becomes an
 * offline mail store.
 *
 * It lives in the vault's index database, next to the other per-vault caches,
 * so removing a vault removes its mail cache with it. Both shells pass their
 * own `IDatabaseAdapter` — the SQL is identical, which is the whole reason this
 * is one file instead of two.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS mail_envelopes (
     account TEXT NOT NULL,
     mailbox TEXT NOT NULL,
     id TEXT NOT NULL,
     subject TEXT NOT NULL,
     sender TEXT NOT NULL,
     date_ts INTEGER NOT NULL,
     seen INTEGER NOT NULL,
     flagged INTEGER NOT NULL,
     preview TEXT NOT NULL DEFAULT '',
     thread_id TEXT NOT NULL DEFAULT '',
     message_id TEXT NOT NULL DEFAULT '',
     in_reply_to TEXT NOT NULL DEFAULT '',
     refs TEXT NOT NULL DEFAULT '',
     cached_at INTEGER NOT NULL,
     uid_validity INTEGER,
     PRIMARY KEY (account, mailbox, id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_mail_env_box ON mail_envelopes (account, mailbox, date_ts DESC)`,
  `CREATE TABLE IF NOT EXISTS mail_bodies (
     account TEXT NOT NULL,
     mailbox TEXT NOT NULL,
     id TEXT NOT NULL,
     payload TEXT NOT NULL,
     cached_at INTEGER NOT NULL,
     PRIMARY KEY (account, mailbox, id)
   )`,
];

/**
 * Columns added after the table shipped. CREATE TABLE IF NOT EXISTS leaves an
 * existing table alone, so a new column needs its own ALTER — which fails once
 * it is there, hence the swallowed error. Writing the migration this way keeps
 * the schema above readable as "what the table looks like now".
 */
const ADDED_COLUMNS = [
  // Third list line, added with device report B3 (2026-07-26).
  `ALTER TABLE mail_envelopes ADD COLUMN preview TEXT NOT NULL DEFAULT ''`,
  // Thread identity, added with findings P9.1 (2026-07-30). A cached row from
  // before this keeps empty strings, which read as "unknown" rather than as
  // "belongs to no conversation" — the next refresh fills them in. `refs`, not
  // `references`: that is a reserved word in SQLite's foreign-key syntax.
  `ALTER TABLE mail_envelopes ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE mail_envelopes ADD COLUMN message_id TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE mail_envelopes ADD COLUMN in_reply_to TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE mail_envelopes ADD COLUMN refs TEXT NOT NULL DEFAULT ''`,
  // The epoch an IMAP UID was read under (plan `mail-einzelaktion-epoche`,
  // 2026-12-21). Nullable and without a default on purpose: `NULL` is a row
  // cached before the column, whose epoch nobody knows; `0` is "the server
  // names none". A writer of 0.9.3 (after a downgrade) leaves it out: a row it
  // inserts gets `NULL`, which is true; a row it updates keeps the value it
  // had. After a renumbering only that writer saw, that value is the old
  // epoch: an action on the row then names an epoch the server no longer has
  // and is refused (`MAIL_MAILBOX_CHANGED`), it never reaches another message.
  `ALTER TABLE mail_envelopes ADD COLUMN uid_validity INTEGER`,
];

/** Bodies are the big rows; keep the most recent ones only. */
const MAX_BODIES = 200;

/**
 * The form of a stored message body (Sammelplan § 3.83). A body is a message as
 * a READER made it — its text, its HTML, its file list — and a stored one keeps
 * that reading when the reader changes: after the text of an HTML-only mail and
 * of an 8-bit mail were read anew (`284fe3f6`), a message stored before showed
 * its old text, and an answer, a forward or a note written before the next
 * fetch (or without a network) quoted it. A body of another form is a miss, and
 * the next fetch stores it again. Raise this whenever a reader in either shell
 * reads a message differently. Form 1 was the bare message, without a mark.
 *
 * Not raised for a field that is only ADDED and whose absence has a safe
 * reading (the mailboxes `fromList`/`toList`/`replyToList`, 2026-12-19): raising makes every
 * stored body a miss, and a mail read once could no longer be opened without a
 * network. Both readers fetch an opened message anew whenever there is one and
 * store it again (MailView.tsx, MailMessageScreen.tsx), so a body gets the
 * field at its next reading online; until then the absence is read the safe
 * way (`storedMailboxes`, `senderMailboxes` in mailOut.ts).
 */
export const MAIL_BODY_FORMAT = 2;

interface StoredBody {
  format: number;
  message: MailMessage;
}

export interface MailCacheSnapshot {
  version: 1;
  account: string;
  envelopes: Array<{
    account: string;
    mailbox: string;
    id: string;
    subject: string;
    sender: string;
    date_ts: number;
    seen: number;
    flagged: number;
    preview: string;
    thread_id: string;
    message_id: string;
    in_reply_to: string;
    refs: string;
    cached_at: number;
    /** Absent in a snapshot taken before the column (restored as unknown). */
    uid_validity?: number | null;
  }>;
  bodies: Array<{
    account: string;
    mailbox: string;
    id: string;
    payload: string;
    cached_at: number;
  }>;
}

let ready: WeakSet<object> = new WeakSet();
/**
 * Connections that may not write. An auxiliary window attaches the index
 * READ-ONLY (its capability withholds `sql:allow-execute`), so the CREATE TABLE
 * below throws there. The cache is a convenience -- an offline copy of a mailbox
 * -- and must never be the reason a mailbox cannot be shown: it switches itself
 * off instead, exactly as if no database had been handed in.
 *
 * Found the hard way (maintainer finding 2026-08-23): the throw travelled out of
 * a caller that reads the cache BEFORE fetching, so the message list stayed
 * empty with no error at all, while the folder tree -- which never touches the
 * cache -- looked perfectly healthy.
 */
const readOnly: WeakSet<object> = new WeakSet();

async function ensure(db: IDatabaseAdapter | null | undefined): Promise<boolean> {
  if (!db) return false;
  if (ready.has(db as object)) return true;
  if (readOnly.has(db as object)) return false;
  try {
    for (const stmt of SCHEMA) await db.execute(stmt);
  } catch (e) {
    readOnly.add(db as object);
    console.warn("[mailCache] no offline copy on this connection (read-only)", e);
    return false;
  }
  for (const stmt of ADDED_COLUMNS) {
    await db.execute(stmt).catch(() => undefined); // already present
  }
  ready.add(db as object);
  return true;
}

/** Forgets the memo of which databases are prepared (vault switch). */
export function resetMailCache(): void {
  ready = new WeakSet();
}

export async function cacheEnvelopes(
  db: IDatabaseAdapter | null | undefined,
  account: string,
  mailbox: string,
  rows: MailEnvelope[],
  opts?: {
    /**
     * Treat `rows` as the NEWEST page of this mailbox, complete down to its
     * oldest entry — which lets the cache drop what the server no longer lists.
     *
     * Only the caller knows this. The write is an upsert, so without it nothing
     * ever leaves: a deleted message kept its cached row for good and reappeared
     * at the top of the list on every open, until the refresh landed and pushed
     * it away again (finding 2026-07-30). Never pass this for a conversation or
     * a unified list — those pull messages from other folders and accounts, so
     * "missing from the page" would not mean "gone from the folder".
     */
    newestPage?: boolean;
  }
): Promise<void> {
  if (!db || !(await ensure(db)) || rows.length === 0) return;
  const now = Date.now();
  for (const m of rows) {
    await db.execute(
      `INSERT INTO mail_envelopes (account, mailbox, id, subject, sender, date_ts, seen, flagged, preview,
                                   thread_id, message_id, in_reply_to, refs, cached_at, uid_validity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account, mailbox, id) DO UPDATE SET
         subject = excluded.subject, sender = excluded.sender, date_ts = excluded.date_ts,
         seen = excluded.seen, flagged = excluded.flagged, preview = excluded.preview,
         thread_id = excluded.thread_id, message_id = excluded.message_id,
         in_reply_to = excluded.in_reply_to, refs = excluded.refs,
         cached_at = excluded.cached_at, uid_validity = excluded.uid_validity`,
      [
        account,
        mailbox,
        m.id,
        m.subject,
        m.from,
        m.dateTs,
        m.seen ? 1 : 0,
        m.flagged ? 1 : 0,
        m.preview ?? "",
        m.threadId ?? "",
        m.messageId ?? "",
        m.inReplyTo ?? "",
        // Stored in the header's own form, so one parser reads it back.
        formatMessageIds(m.references),
        now,
        // A row read now names its epoch; one without (Graph) stays unknown.
        Number.isInteger(m.uidValidity) ? m.uidValidity! : null,
      ]
    );
  }
  if (opts?.newestPage) await pruneToPage(db, account, mailbox, rows);
}

/**
 * Drops cached rows the page proves are gone.
 *
 * The window is everything at least as new as the page's oldest entry: within
 * it the page is complete, so anything the cache still holds there was deleted
 * or moved away. Older messages are outside what this page can testify to and
 * stay untouched — a "load more" further down must not be read as a statement
 * about the top of the folder.
 */
async function pruneToPage(db: IDatabaseAdapter, account: string, mailbox: string, rows: MailEnvelope[]): Promise<void> {
  const ids = rows.map((r) => r.id);
  let oldest = rows[0].dateTs;
  for (const r of rows) if (r.dateTs < oldest) oldest = r.dateTs;
  const keep = ids.map(() => "?").join(",");
  const stale = await db.query<{ id: string }>(
    `SELECT id FROM mail_envelopes
      WHERE account = ? AND mailbox = ? AND date_ts >= ? AND id NOT IN (${keep})`,
    [account, mailbox, oldest, ...ids]
  );
  if (stale.length === 0) return;
  await forgetCachedMessages(db, account, mailbox, stale.map((s) => s.id));
}

/**
 * Removes single messages from the cache — the local half of the same job.
 *
 * Deleting or moving a message here is a fact this device already knows, so the
 * cached row goes with it instead of waiting for the next refresh to notice.
 * The window prune above covers what OTHER devices did; this covers what you
 * just did.
 */
export async function forgetCachedMessages(
  db: IDatabaseAdapter | null | undefined,
  account: string,
  mailbox: string,
  ids: readonly string[]
): Promise<void> {
  if (!db || ids.length === 0 || !(await ensure(db))) return;
  const list = ids.map(() => "?").join(",");
  for (const table of ["mail_envelopes", "mail_bodies"]) {
    await db.execute(`DELETE FROM ${table} WHERE account = ? AND mailbox = ? AND id IN (${list})`, [account, mailbox, ...ids]);
  }
}

export async function cachedEnvelopes(
  db: IDatabaseAdapter | null | undefined,
  account: string,
  mailbox: string,
  limit: number
): Promise<MailEnvelope[]> {
  if (!db || !(await ensure(db))) return [];
  const rows = await db.query<{
    id: string;
    subject: string;
    sender: string;
    date_ts: number;
    seen: number;
    flagged: number;
    preview: string | null;
    thread_id: string | null;
    message_id: string | null;
    in_reply_to: string | null;
    refs: string | null;
    uid_validity: number | null;
  }>(
    `SELECT id, subject, sender, date_ts, seen, flagged, preview, thread_id, message_id, in_reply_to, refs, uid_validity
     FROM mail_envelopes
     WHERE account = ? AND mailbox = ? ORDER BY date_ts DESC LIMIT ?`,
    [account, mailbox, limit]
  );
  return rows.map((r) => ({
    id: r.id,
    subject: r.subject,
    from: r.sender,
    dateTs: r.date_ts,
    seen: r.seen === 1,
    flagged: r.flagged === 1,
    preview: r.preview ?? "",
    // A row cached before the column carries none: it is shown, never acted on by itself (`mailRef`).
    ...(r.uid_validity !== null && r.uid_validity !== undefined ? { uidValidity: r.uid_validity } : {}),
    // Same normaliser as the live path, so a cached conversation groups exactly
    // like a fetched one — an offline list that grouped differently would be a
    // worse lie than no grouping at all.
    ...threadFields({ threadId: r.thread_id, messageId: r.message_id, inReplyTo: r.in_reply_to, references: r.refs }),
  }));
}

export async function cacheMessage(
  db: IDatabaseAdapter | null | undefined,
  account: string,
  mailbox: string,
  message: MailMessage
): Promise<void> {
  if (!db || !(await ensure(db))) return;
  await db.execute(
    `INSERT INTO mail_bodies (account, mailbox, id, payload, cached_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(account, mailbox, id) DO UPDATE SET payload = excluded.payload, cached_at = excluded.cached_at`,
    [account, mailbox, message.id, JSON.stringify({ format: MAIL_BODY_FORMAT, message } satisfies StoredBody), Date.now()]
  );
  // Bounded on write rather than on a timer: a cache that only ever grows is
  // the same bug as no cache at all, just slower to notice.
  await db.execute(
    `DELETE FROM mail_bodies WHERE rowid NOT IN
       (SELECT rowid FROM mail_bodies ORDER BY cached_at DESC LIMIT ?)`,
    [MAX_BODIES]
  );
}

/**
 * The stored copy of a message. `uidValidity` is the epoch of the row it is
 * shown under, where that row knows one: a copy read under another epoch is
 * another message with the same number and is not shown there (plan
 * `mail-einzelaktion-epoche`). A copy without an epoch (stored before it was
 * kept, or a Graph message) is shown as before.
 */
export async function cachedMessage(
  db: IDatabaseAdapter | null | undefined,
  account: string,
  mailbox: string,
  id: string,
  uidValidity?: number
): Promise<MailMessage | null> {
  if (!db || !(await ensure(db))) return null;
  const rows = await db.query<{ payload: string }>(
    `SELECT payload FROM mail_bodies WHERE account = ? AND mailbox = ? AND id = ?`,
    [account, mailbox, id]
  );
  if (rows.length === 0) return null;
  try {
    const stored = JSON.parse(rows[0].payload) as Partial<StoredBody> | null;
    // Another form - an older reader's reading - is a miss like a corrupt row.
    if (stored?.format !== MAIL_BODY_FORMAT || !stored.message) return null;
    const kept = stored.message.uidValidity;
    if (uidValidity !== undefined && Number.isInteger(kept) && kept !== uidValidity) return null;
    return stored.message;
  } catch {
    return null; // a corrupt row is a cache miss, never an error
  }
}

/**
 * Whether this device ever showed a message list of the account: cached
 * envelopes exist only after a fetch that worked. `null` when there is no
 * writable cache to ask (no database, a read-only window) — which proves
 * nothing either way, so callers must not read it as "never".
 */
export async function hasCachedMail(db: IDatabaseAdapter | null | undefined, account: string): Promise<boolean | null> {
  if (!db || !(await ensure(db))) return null;
  try {
    const row = await db.queryOne<{ one: number }>(`SELECT 1 AS one FROM mail_envelopes WHERE account = ? LIMIT 1`, [account]);
    return row !== null;
  } catch {
    return null;
  }
}

/** Drops everything cached for an account (used when it is removed). */
export async function forgetCachedMail(db: IDatabaseAdapter | null | undefined, account: string): Promise<void> {
  if (!db || !(await ensure(db))) return;
  await db.execute(`DELETE FROM mail_envelopes WHERE account = ?`, [account]);
  await db.execute(`DELETE FROM mail_bodies WHERE account = ?`, [account]);
}

/**
 * Device-local rollback material for a confirmed account repair. It can
 * contain cached message text, so callers must keep it out of shared settings,
 * diagnostics and logs.
 */
export async function snapshotCachedMail(
  db: IDatabaseAdapter | null | undefined,
  account: string,
): Promise<MailCacheSnapshot> {
  if (!db || !(await ensure(db))) return { version: 1, account, envelopes: [], bodies: [] };
  const envelopes = await db.query<MailCacheSnapshot["envelopes"][number]>(
    `SELECT account, mailbox, id, subject, sender, date_ts, seen, flagged, preview,
            thread_id, message_id, in_reply_to, refs, cached_at, uid_validity
       FROM mail_envelopes WHERE account = ?`,
    [account],
  );
  const bodies = await db.query<MailCacheSnapshot["bodies"][number]>(
    `SELECT account, mailbox, id, payload, cached_at FROM mail_bodies WHERE account = ?`,
    [account],
  );
  return { version: 1, account, envelopes, bodies };
}

/** Restores a mail-cache snapshot exactly after an interrupted cleanup. */
export async function restoreCachedMail(
  db: IDatabaseAdapter | null | undefined,
  snapshot: MailCacheSnapshot,
): Promise<void> {
  if (!db || !(await ensure(db))) return;
  if (snapshot.version !== 1) throw new Error("unsupported-mail-cache-snapshot");
  await db.transaction(async (tx) => {
    await tx.execute(`DELETE FROM mail_envelopes WHERE account = ?`, [snapshot.account]);
    await tx.execute(`DELETE FROM mail_bodies WHERE account = ?`, [snapshot.account]);
    for (const row of snapshot.envelopes) {
      await tx.execute(
        `INSERT OR REPLACE INTO mail_envelopes
           (account, mailbox, id, subject, sender, date_ts, seen, flagged, preview,
            thread_id, message_id, in_reply_to, refs, cached_at, uid_validity)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.account, row.mailbox, row.id, row.subject, row.sender, row.date_ts,
          row.seen, row.flagged, row.preview, row.thread_id, row.message_id,
          row.in_reply_to, row.refs, row.cached_at, row.uid_validity ?? null,
        ],
      );
    }
    for (const row of snapshot.bodies) {
      await tx.execute(
        `INSERT OR REPLACE INTO mail_bodies (account, mailbox, id, payload, cached_at)
         VALUES (?, ?, ?, ?, ?)`,
        [row.account, row.mailbox, row.id, row.payload, row.cached_at],
      );
    }
  });
}
