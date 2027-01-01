import { afterEach, describe, expect, it } from "vitest";
import { realSqlite } from "../helpers/realSqlite.js";
import { SyncQueue } from "../../src/sync/SyncQueue.js";
import type { IDatabaseAdapter } from "../../src/db/IDatabaseAdapter.js";
import type { SyncOperation } from "../../src/sync/ISyncTarget.js";

/**
 * What the queue keeps for deletions and moves of abgleich-eigene-notiz-verloren,
 * one rule at a time, where the chain oracles of the third review could not
 * tell a broken rule from a sound one (its mutants `TAKENANYID`,
 * `CLEARNOOWED`, `CLEARNOMARK`, `CLEARNOMOVED`).
 */

const open: IDatabaseAdapter[] = [];
afterEach(async () => { while (open.length > 0) await open.pop()!.close(); });
async function queue() {
  const db = await realSqlite();
  open.push(db);
  return { db, q: new SyncQueue(db) };
}
async function op(db: IDatabaseAdapter, id: number): Promise<SyncOperation> {
  return (await db.queryOne<SyncOperation>(`SELECT * FROM offline_queue WHERE id = ?`, [id]))!;
}
async function insert(db: IDatabaseAdapter, row: { file_path: string; operation: string; new_path?: string; remote_known?: number | null }): Promise<number> {
  await db.execute(
    `INSERT INTO offline_queue (file_path, operation, new_path, queued_at, remote_known) VALUES (?, ?, ?, ?, ?)`,
    [row.file_path, row.operation, row.new_path ?? null, 1, row.remote_known ?? null]
  );
  return (await db.queryOne<{ id: number }>(`SELECT MAX(id) AS id FROM offline_queue`))!.id;
}

describe("a move onto a name after a move (`unknownFileMovedOntoLater`)", () => {
  it("counts only a move queued after it, of a file the remote never had from here", async () => {
    const { db, q } = await queue();
    // Queued before the move that is pushed: a new note moved onto b.md, and
    // moved on again. Its move does not say what lies at b.md once the later
    // move has gone there.
    await insert(db, { file_path: "n.md", operation: "rename", new_path: "b.md", remote_known: 0 });
    await insert(db, { file_path: "b.md", operation: "rename", new_path: "m.md", remote_known: 0 });
    const pushed = await insert(db, { file_path: "a.md", operation: "rename", new_path: "b.md", remote_known: 1 });
    expect(await q.unknownFileMovedOntoLater(await op(db, pushed), "b.md")).toBe(false);
    // Queued after it, the same move counts.
    await insert(db, { file_path: "b.md", operation: "rename", new_path: "c.md", remote_known: 1 });
    await insert(db, { file_path: "n2.md", operation: "rename", new_path: "b.md", remote_known: 0 });
    expect(await q.unknownFileMovedOntoLater(await op(db, pushed), "b.md")).toBe(true);
  });
});

describe("clearing the queue (`clearAll`)", () => {
  it("drops what deletions kept with it: the marked rows, the rows that gave way, the versions moved over", async () => {
    const { db, q } = await queue();
    const deletion = await insert(db, { file_path: "k.md", operation: "delete", remote_known: 1 });
    await db.execute(`INSERT INTO sync_state (path, base_sha256, base_etag, owed_delete_id) VALUES ('k.md', 'h', 'e1', ?)`, [deletion]);
    await db.execute(`INSERT INTO owed_rows (delete_id, base_etag, base_sha256, moved_onto) VALUES (?, 'e0', 'h0', 1)`, [deletion]);
    await db.execute(`INSERT INTO moved_over (path, base_etag, base_sha256) VALUES ('x.md', 'e2', 'h2')`);
    await q.clearAll();
    expect(await db.query(`SELECT id FROM offline_queue`)).toEqual([]);
    expect(await db.query(`SELECT delete_id FROM owed_rows`)).toEqual([]);
    expect(await db.query(`SELECT path FROM moved_over`)).toEqual([]);
    // The row itself stays: it describes the copy this device synced.
    expect(await db.query(`SELECT path, base_etag, owed_delete_id FROM sync_state`)).toEqual([{ path: "k.md", base_etag: "e1", owed_delete_id: null }]);
    expect(await q.movedOver("x.md")).toBeNull();
  });
});
