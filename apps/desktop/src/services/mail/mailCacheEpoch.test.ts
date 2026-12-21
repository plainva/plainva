import { beforeEach, describe, expect, it } from "vitest";
import type { IDatabaseAdapter } from "@plainva/core";
import {
  cacheEnvelopes,
  cachedEnvelopes,
  cacheMessage,
  cachedMessage,
  resetMailCache,
  restoreCachedMail,
  snapshotCachedMail,
  type MailEnvelope,
  type MailMessage,
} from "@plainva/ui/mail";

/**
 * The epoch in the offline copy (plan `mail-einzelaktion-epoche`), against a
 * real SQLite: `mail_envelopes` gains a nullable `uid_validity` — `NULL` is a
 * row cached before the column, whose epoch nobody knows; `0` is "the server
 * names none". The 0.9.3 statements must keep running against it, because a
 * device may open the same index with the release before.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { DatabaseSync } = (await import("node:sqlite")) as any;

class NodeSqliteAdapter implements IDatabaseAdapter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  constructor(private db: any) {}
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.db.prepare(sql).run(...(params as never[]));
  }
  async query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...(params as never[])) as T[];
  }
  async queryOne<T = unknown>(sql: string, params: unknown[] = []): Promise<T | null> {
    return (this.db.prepare(sql).all(...(params as never[])) as T[])[0] ?? null;
  }
  async transaction<T>(fn: (adapter: IDatabaseAdapter) => Promise<T>): Promise<T> {
    return fn(this);
  }
  async initialize(): Promise<void> {}
  async close(): Promise<void> {
    this.db.close();
  }
}

/** The table as 0.9.3 created it, and the statements 0.9.3 runs on it (v0.9.3:packages/ui/src/mail/mailCache.ts). */
const SCHEMA_093 = `CREATE TABLE mail_envelopes (
  account TEXT NOT NULL, mailbox TEXT NOT NULL, id TEXT NOT NULL, subject TEXT NOT NULL, sender TEXT NOT NULL,
  date_ts INTEGER NOT NULL, seen INTEGER NOT NULL, flagged INTEGER NOT NULL, preview TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '', message_id TEXT NOT NULL DEFAULT '', in_reply_to TEXT NOT NULL DEFAULT '',
  refs TEXT NOT NULL DEFAULT '', cached_at INTEGER NOT NULL, PRIMARY KEY (account, mailbox, id))`;
const INSERT_093 = `INSERT INTO mail_envelopes (account, mailbox, id, subject, sender, date_ts, seen, flagged, preview,
                                   thread_id, message_id, in_reply_to, refs, cached_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account, mailbox, id) DO UPDATE SET
         subject = excluded.subject, sender = excluded.sender, date_ts = excluded.date_ts,
         seen = excluded.seen, flagged = excluded.flagged, preview = excluded.preview,
         thread_id = excluded.thread_id, message_id = excluded.message_id,
         in_reply_to = excluded.in_reply_to, refs = excluded.refs,
         cached_at = excluded.cached_at`;
const SELECT_093 = `SELECT id, subject, sender, date_ts, seen, flagged, preview, thread_id, message_id, in_reply_to, refs
     FROM mail_envelopes
     WHERE account = ? AND mailbox = ? ORDER BY date_ts DESC LIMIT ?`;
const row093 = (id: string, dateTs: number) => ["acc", "INBOX", id, `Subject ${id}`, "Ada <ada@example.com>", dateTs, 0, 0, "", "", `${id}@x`, "", "", 1];

const envelope = (id: string, uidValidity?: number): MailEnvelope => ({
  id, subject: `Subject ${id}`, from: "Ada <ada@example.com>", dateTs: Number(id), seen: false, flagged: false, messageId: `${id}@x`,
  ...(uidValidity !== undefined ? { uidValidity } : {}),
});

const message = (id: string, uidValidity?: number): MailMessage => ({
  id, subject: `Subject ${id}`, from: "Ada <ada@example.com>", to: "me@example.com", dateTs: 1, text: `Body ${id}`, attachments: [],
  ...(uidValidity !== undefined ? { uidValidity } : {}),
}) as unknown as MailMessage;

describe("the epoch in the offline copy", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let raw: any;
  let db: NodeSqliteAdapter;
  beforeEach(() => {
    resetMailCache();
    raw = new DatabaseSync(":memory:");
    db = new NodeSqliteAdapter(raw);
  });

  it("adds the column to a 0.9.3 table on open, and keeps an old row's epoch unknown", async () => {
    raw.exec(SCHEMA_093);
    raw.prepare(INSERT_093).run(...row093("5", 5));
    const listed = await cachedEnvelopes(db, "acc", "INBOX", 50);
    const columns = raw.prepare("PRAGMA table_info(mail_envelopes)").all().map((c: { name: string }) => c.name);
    expect(columns).toContain("uid_validity");
    expect(raw.prepare("SELECT uid_validity FROM mail_envelopes WHERE id = '5'").get().uid_validity).toBeNull();
    expect(listed).toHaveLength(1);
    expect(listed[0]).not.toHaveProperty("uidValidity");
  });

  it("still runs the 0.9.3 statements against the new table", async () => {
    // The release before opens the same index: its upsert and its read must work.
    await cacheEnvelopes(db, "acc", "INBOX", [envelope("7", 42)]);
    expect(() => raw.prepare(INSERT_093).run(...row093("8", 8))).not.toThrow();
    expect(() => raw.prepare(INSERT_093).run(...row093("7", 7))).not.toThrow();
    expect(raw.prepare(SELECT_093).all("acc", "INBOX", 50).map((r: { id: string }) => r.id)).toEqual(["8", "7"]);
    // A row 0.9.3 wrote is one of unknown epoch; one it rewrote keeps the epoch
    // the new release stored — a stale one can only refuse, never act elsewhere.
    expect(raw.prepare("SELECT id, uid_validity FROM mail_envelopes ORDER BY id").all().map((r: { id: string; uid_validity: number | null }) => [r.id, r.uid_validity])).toEqual([["7", 42], ["8", null]]);
  });

  it("stores the epoch a row was read under, 0 included, and none for a row that names none", async () => {
    await cacheEnvelopes(db, "acc", "INBOX", [envelope("3", 42), envelope("2", 0), envelope("1")]);
    const listed = await cachedEnvelopes(db, "acc", "INBOX", 50);
    expect(listed.map((e) => [e.id, e.uidValidity])).toEqual([["3", 42], ["2", 0], ["1", undefined]]);
  });

  it("does not show a stored copy read under another epoch than the row's", async () => {
    await cacheMessage(db, "acc", "INBOX", message("7", 42));
    expect((await cachedMessage(db, "acc", "INBOX", "7", 42))?.text).toBe("Body 7");
    // The same number in a renumbered folder is another message.
    expect(await cachedMessage(db, "acc", "INBOX", "7", 43)).toBeNull();
    // Without a row epoch the copy is shown as before (offline display as on 0.9.3).
    expect((await cachedMessage(db, "acc", "INBOX", "7"))?.text).toBe("Body 7");
  });

  it("shows a copy stored without an epoch as before, whatever the row says (a named limit)", async () => {
    await cacheMessage(db, "acc", "INBOX", message("7"));
    expect((await cachedMessage(db, "acc", "INBOX", "7", 43))?.text).toBe("Body 7");
  });

  it("keeps the epoch through a snapshot and its restore, and restores an old snapshot as unknown", async () => {
    await cacheEnvelopes(db, "acc", "INBOX", [envelope("7", 42)]);
    const snapshot = await snapshotCachedMail(db, "acc");
    expect(snapshot.envelopes[0]?.uid_validity).toBe(42);
    await restoreCachedMail(db, snapshot);
    expect((await cachedEnvelopes(db, "acc", "INBOX", 50))[0]?.uidValidity).toBe(42);
    const { uid_validity: _gone, ...old } = snapshot.envelopes[0]!;
    await restoreCachedMail(db, { ...snapshot, envelopes: [old] });
    expect((await cachedEnvelopes(db, "acc", "INBOX", 50))[0]).not.toHaveProperty("uidValidity");
  });
});
