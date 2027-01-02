import type { DeletionConfirmation } from "../vault/IVaultAdapter.js";
import { IDatabaseAdapter, type SqlStatements } from "../db/IDatabaseAdapter.js";
import { REMOTE_KNOWN_IF_OWN_UPLOAD, SyncOperation } from "./ISyncTarget.js";
import { isTwinSpelling } from "./pathIdentity.js";
import { readIndexedRow, type IndexedRowStamp } from "../vault/indexedRowStamp.js";
import { EDITED_AT_SQL } from "../vault/editedAt.js";
import type { OwedStructure } from "../vault/owedQueueEntries.js";
import { outsideWorkspaceNamespaceSql } from "../workspace/path.js";
import { keptErrorText } from "../parseErrorText.js";

function containsPath(parent: string, path: string): boolean {
  return path === parent || path.startsWith(parent + "/");
}

function overlaps(a: string, b: string): boolean {
  return containsPath(a, b) || containsPath(b, a);
}

function endpoints(op: SyncOperation): string[] {
  return op.new_path ? [op.file_path, op.new_path] : [op.file_path];
}

/**
 * Whether this device knew a version of `path` at the remote when it queues a
 * deletion or a move of it (`SyncOperation.remote_known`, loeschen-ohne-basis):
 * a base on its sync row, or — a folder has no row of its own — on a row
 * below it. Asked before the queue moves any row: every later move of the
 * file takes its row along at once, so by the push the row may stand under
 * another name. Byte for byte: `substr`, not LIKE, which folds ASCII letter
 * case.
 *
 * 1: known. 0: not. `REMOTE_KNOWN_IF_OWN_UPLOAD` (moves only): no base, but
 * uploads of this device whose answers never came (`pending_push_sha`) —
 * proof of nothing: an upload may never have reached the remote, and another
 * device may hold a file of that name there. The engine compares the
 * remote's bytes with those uploads (`uploads`) before it moves anything
 * (umbenennen-nach-gescheitertem-hochladen, 2026-12-25); a deletion asks the
 * remote's bytes in any case (`SyncEngine.deleteWhereOnlyTheMarkerMoved`) and
 * records 0.
 *
 * One row with a base answers it (`LIMIT 1`); only a move without one reads
 * the uploads, and at most `MAX_OWN_UPLOADS` of them: a folder holding more
 * records none, and its move goes as one the remote never had from here —
 * duplicates where the uploads did arrive, never another device's note
 * moved. A proof of that size would cost a download each.
 */
async function knownAtRemote(sql: SqlStatements, path: string, withUpload: boolean): Promise<{ known: number; uploads: string | null }> {
  const prefix = `${path}/`;
  const based = await sql.queryOne<{ known: number }>(
    `SELECT 1 AS known FROM sync_state
     WHERE (path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY)
       AND (base_sha256 IS NOT NULL OR base_etag IS NOT NULL)
     LIMIT 1`,
    [path, prefix, prefix]
  );
  if (based) return { known: 1, uploads: null };
  if (!withUpload) return { known: 0, uploads: null };
  const rows = await sql.query<{ path: string; pending_push_sha: string }>(
    `SELECT path, pending_push_sha FROM sync_state
     WHERE (path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY)
       AND pending_push_sha IS NOT NULL
     LIMIT ?`,
    [path, prefix, prefix, MAX_OWN_UPLOADS + 1]
  );
  if (rows.length === 0) return { known: 0, uploads: null };
  if (rows.length > MAX_OWN_UPLOADS) return { known: REMOTE_KNOWN_IF_OWN_UPLOAD, uploads: null };
  // No prototype: a name such as `__proto__` is a key like any other.
  const uploads: Record<string, string> = Object.create(null);
  for (const row of rows) uploads[row.path === path ? "" : row.path.substring(prefix.length)] = row.pending_push_sha;
  return { known: REMOTE_KNOWN_IF_OWN_UPLOAD, uploads: JSON.stringify(uploads) };
}

/**
 * Whether the deletion with this id still waits in the queue: a mark of one
 * that left it unresolved (discarded for a restore, the queue cleared) marks
 * nothing any more.
 */
async function deletionWaits(sql: SqlStatements, id: number | null): Promise<boolean> {
  if (id == null) return false;
  return !!(await sql.queryOne(`SELECT id FROM offline_queue WHERE id = ? AND operation = 'delete'`, [id]));
}

/**
 * The row at `path` gives way to the row of a file moved there (the arriving
 * row describes the file that lies there now). Where a deletion still waiting
 * had marked it, that deletion still means the copy it describes at the
 * remote: what it expects of that copy is kept for it (`owed_rows`,
 * `owedRowOf`), never taken from the row that arrived, which describes
 * another note (abgleich-eigene-notiz-verloren, seed 99 of the reviewer's
 * oracle: the deletion was refused as changed elsewhere and the note came
 * back).
 *
 * `movedOnto`: the arriving row is that of a file this device moved onto the
 * name, which then holds the name here while the deletion waits
 * (`SyncQueue.markSynced`, `moved_over`). Never for a row still to be
 * compared with the remote copy (`SyncState.recheck`): the remote copy may be
 * the only original, and nothing this device did since may replace it
 * unasked. A move onto the name then meets it as any other device's file,
 * as it did before `moved_over`, whichever deletion the mark belongs to: one
 * nobody confirmed never goes out (`SyncEngine`), and one confirmed in the
 * app may have meant another note written there meanwhile, never the copy
 * nobody compared (recheck-zeile-nach-ausweichen, U3).
 *
 * Named limit (family A): a row that no deletion marked gives way without
 * owing one. Where a note went without the app and another took its name
 * before the app noticed, the vanished note's copy stays at the remote; a
 * later deletion or move at the name expects the arriving note's version, is
 * refused, and the original comes back once (nothing is lost; the user
 * deletes it again). Main deleted it there unconditionally, the path that
 * deletes another device's notes elsewhere (review 2, H1). Over seeds 1–2400
 * ×4 it comes back in 85 of 9 600 chains without the app and 55 of 9 600
 * with marked rows; chains 7, 181, 200, 554, 1090, 1705, 1974, 2168
 * (`FAMILY_A` in `chains-outside-the-app.test.ts` and
 * `chains-marked-rows.test.ts`;
 * `docs/engineering/Sync_Retry_And_Recovery.md`).
 */
async function giveWay(sql: SqlStatements, path: string, movedOnto = false): Promise<void> {
  const row = await sql.queryOne<{ owed_delete_id: number | null; base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null; recheck: number | null }>(
    `SELECT owed_delete_id, base_etag, base_sha256, pending_push_sha, recheck FROM sync_state WHERE path = ? COLLATE BINARY`,
    [path]
  );
  if (row?.owed_delete_id != null && (await deletionWaits(sql, row.owed_delete_id))) {
    await sql.execute(
      `INSERT OR REPLACE INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha, moved_onto) VALUES (?, ?, ?, ?, ?)`,
      [row.owed_delete_id, row.base_etag, row.base_sha256, row.pending_push_sha, movedOnto && !row.recheck ? 1 : 0]
    );
  }
  await sql.execute(`DELETE FROM sync_state WHERE path = ? COLLATE BINARY`, [path]);
}

/**
 * The moves queued after the move of a file `op` that retires
 * (`replaceRefusedRename`) whose source is its destination `to` — or the end
 * of such a move in turn — and that went as known (`remote_known` 1, or not
 * recorded) go as moves of what this device did not know at the remote
 * (`remote_known` 0): their knowledge came from the rows of the move that
 * never arrived. Only where that move went as known itself: one that knew
 * nothing there carried no knowledge on, and the rows a later move found
 * were another file's. A move resting on the bytes of this device's uploads
 * (`REMOTE_KNOWN_IF_OWN_UPLOAD`) keeps its proof, which the engine checks
 * against the remote before it moves anything (an upload of this device whose
 * answer never came may lie at the destination: nachzug F3, seed 92). A name
 * stops counting once a move of another file ends there: what lies there then
 * is that file. Byte for byte, as everywhere in the queue.
 *
 * Except where the file's moves from `to` lead back onto the retired move's
 * source while each would go down, and the remote holds other bytes than
 * the file's own at `to` (`holdsOtherBytes`: the move never arrived): the
 * remote still has the file at the source, under the row that came back
 * with it. The moves from `to` back to the source moved nothing there and
 * go; the moves on from the source go as they were queued (review 4, F1).
 */
async function unknownAfterRetiredMove(sql: SqlStatements, op: SyncOperation, to: string, atDestination: string | null): Promise<void> {
  if (op.remote_known != null && op.remote_known !== 1) return;
  const later = await sql.query<{ id: number; file_path: string; new_path: string | null; remote_known: number | null }>(
    `SELECT id, file_path, new_path, remote_known FROM offline_queue WHERE operation = 'rename' AND id > ? ORDER BY id`, [op.id]
  );
  let unknown = [to];
  const named = new Set([to]);
  // Where the file lies here now: the end of its moves from `to`.
  let end = to;
  const downgrade: number[] = [];
  // The file's moves from `to` on, while each would go down and none rests
  // on an upload of this device (`chainIntact`, from a destination proven
  // not to hold the file): where one of them brings it back onto the
  // retired move's source, the remote never saw any of them.
  const chain: number[] = [];
  let chainIntact = atDestination != null && await holdsOtherBytes(sql, later, to, atDestination);
  const back: number[] = [];
  const within = (path: string, name: string) => path === name || path.startsWith(name + "/");
  for (const move of later) {
    if (!move.new_path) continue;
    const ofTheFile = move.file_path === end;
    if (ofTheFile) {
      end = move.new_path;
      chain.push(move.id);
      if (move.remote_known != null && move.remote_known !== 1) chainIntact = false;
      if (chainIntact && end === op.file_path && !within(op.file_path, to) && !within(to, op.file_path)) {
        // Back where the remote holds the file from here, under the row that
        // came back with it: the moves from the retired move's destination
        // to here moved nothing at the remote (the remote never had the file
        // there), and the moves from here on are moves of a file the remote
        // has, as they were queued. Left to go as moves of an unknown file,
        // the copy at the source stayed at the remote and came back here
        // beside the moved file (review 4, F1, form L2 at all four
        // providers: k2 → r1 onto a file another device had just written,
        // r1 → k2, k2 → r2).
        // Once: the moves after it are real moves at the remote.
        back.push(...chain);
        for (const id of chain) {
          const at = downgrade.indexOf(id);
          if (at >= 0) downgrade.splice(at, 1);
        }
        chainIntact = false;
        unknown = unknown.filter((name) => !named.has(name));
        continue;
      }
    }
    if (unknown.includes(move.file_path)) {
      named.add(move.new_path);
      if (move.remote_known != null && move.remote_known !== 1) continue;
      downgrade.push(move.id);
      unknown.push(move.new_path);
    } else {
      unknown = unknown.filter((name) => !within(name, move.new_path!));
    }
  }
  // The move of a folder: its rows lie below one of its names. A folder's
  // later moves meet what lies in it at the remote by its files' own rows;
  // gone as unknown, they were rebuilt from this device's copies, which
  // another device's file there then ended (chains 41003 and 508 of the
  // second review's oracles).
  for (const name of named) {
    if (await sql.queryOne(`SELECT path FROM sync_state WHERE substr(path, 1, length(?)) = ? COLLATE BINARY LIMIT 1`, [name + "/", name + "/"])) return;
  }
  for (const id of back) {
    await sql.execute(`DELETE FROM offline_queue WHERE id = ?`, [id]);
  }
  for (const id of downgrade) {
    await sql.execute(`UPDATE offline_queue SET remote_known = 0, own_uploads = NULL WHERE id = ?`, [id]);
  }
  if (back.length > 0) return;
  if (downgrade.length === 0 || end === op.file_path) return;
  // The row that moved on with the file describes the copy at the retired
  // move's source, the only one the remote has of it from here: never one at
  // the name the file now lies at. Left there, the upload of that name
  // expected that copy's marker, met nothing or another device's file there,
  // and the reconcile took the file for one deleted at the remote and removed
  // it here (chains 40883, 40045, 40413, 40582 and 40831 of the third
  // review's oracles). The row keeps no base: the file goes up as one of its
  // own, expecting no file, and is compared with what lies there. The copy at
  // the source stays at the remote and comes here as any file of the remote:
  // deleted beside the upload, it went where the upload did not arrive, and
  // a later change here took the only copy of the note (chain 20289), and a
  // note gone without the app may have left the row to a new file of its
  // name, whose source copy is the gone one's only original (chains 50116
  // and 50190).
  const row = await sql.queryOne<{ base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null; owed_delete_id: number | null }>(
    `SELECT base_etag, base_sha256, pending_push_sha, owed_delete_id FROM sync_state WHERE path = ? COLLATE BINARY AND (base_etag IS NOT NULL OR base_sha256 IS NOT NULL)`, [end]
  );
  if (!row) return;
  // A deletion of the file queued since, marked on the row, keeps what it
  // expects (`owed_rows`): the copy at the source, never at that name —
  // without it, it went with no condition and took another device's note
  // there (chain 1056 of the marked rows' oracle).
  if (row.owed_delete_id != null) {
    await sql.execute(
      `INSERT OR REPLACE INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha) VALUES (?, ?, ?, ?)`,
      [row.owed_delete_id, row.base_etag, row.base_sha256, row.pending_push_sha]
    );
    await sql.execute(`UPDATE sync_state SET owed_delete_id = NULL WHERE path = ? COLLATE BINARY`, [end]);
  }
  await sql.execute(
    `UPDATE sync_state SET base_etag = NULL, base_sha256 = NULL, base_text = NULL, remote_etag = NULL, remote_id = NULL WHERE path = ? COLLATE BINARY`, [end]
  );
}

/**
 * Whether the destination of a retired move holds bytes other than the
 * file's own (`atDestination`, read from the remote when the move was
 * refused): those of the row at the end of the file's later moves, as this
 * device last synced or sent it. Only then did the move never arrive. Where
 * it went out before and its answer was lost, the remote holds the file at
 * the destination and nothing at its source, or another device's note there
 * (chains 40754 and 40864 of the third review's oracles: moved on from the
 * source as the moves of a file the remote has, the moves took that note
 * along). A row without a hash proves nothing, and neither does one still
 * to be compared with the remote copy (`recheck`): it may have gone to a new
 * file of the name, and the copy at the source is then a gone note's only
 * original (chain 50306 of the third review's oracles: the new file went up
 * over it; chains 50116 and 50190).
 */
async function holdsOtherBytes(
  sql: SqlStatements, later: ReadonlyArray<{ file_path: string; new_path: string | null }>, to: string, atDestination: string
): Promise<boolean> {
  let end = to;
  for (const move of later) if (move.new_path && move.file_path === end) end = move.new_path;
  const row = await sql.queryOne<{ base_sha256: string | null; pending_push_sha: string | null; recheck: number | null }>(
    `SELECT base_sha256, pending_push_sha, recheck FROM sync_state WHERE path = ? COLLATE BINARY`, [end]
  );
  if (!row || row.recheck) return false;
  const own = [row.base_sha256, row.pending_push_sha].filter((sha): sha is string => !!sha);
  return own.length > 0 && !own.includes(atDestination);
}

/** Drops what discarded deletions had kept (`giveWay`). */
async function dropOrphanedOwedRows(sql: SqlStatements): Promise<void> {
  await sql.execute(`DELETE FROM owed_rows WHERE delete_id NOT IN (SELECT id FROM offline_queue WHERE operation = 'delete')`);
}

/**
 * A deletion just queued (`id`, of `path`) marks the note it means: the row
 * at exactly its path, where that row describes a copy at the remote (a base)
 * — in the same transaction (abgleich-eigene-notiz-verloren). The mark moves
 * with the row, wherever later moves take it (`queueRename`), and a move of
 * the row carries it too; whether the row still describes a copy at the
 * remote is decided when the deletion goes or is dropped
 * (`resolveOwedIn`).
 *
 * Only that row, at that moment: a row that comes under the name later is
 * another note's, which this deletion never meant (review 1, H1), and a
 * folder's deletion marks nothing — each of its files has a deletion of its
 * own, and the folder's never takes a file's version as its condition (H2–H4).
 *
 * A row marked by an earlier deletion still waiting keeps that mark: the
 * earlier one was queued while the row described the remote copy, and this
 * one is queued on what that one leaves. This one then waits on it
 * (`offline_queue.owed_delete_id`): gone, it no longer knows the path at the
 * remote (H5).
 */
async function markDeletedRow(sql: SqlStatements, id: number, path: string): Promise<void> {
  const row = await sql.queryOne<{ owed_delete_id: number | null }>(
    `SELECT owed_delete_id FROM sync_state
     WHERE path = ? COLLATE BINARY AND (base_sha256 IS NOT NULL OR base_etag IS NOT NULL)`,
    [path]
  );
  if (!row) return;
  if (row.owed_delete_id !== id && (await deletionWaits(sql, row.owed_delete_id))) {
    await sql.execute(`UPDATE offline_queue SET owed_delete_id = ? WHERE id = ?`, [row.owed_delete_id, id]);
    return;
  }
  await sql.execute(`UPDATE sync_state SET owed_delete_id = ? WHERE path = ? COLLATE BINARY`, [id, path]);
}

/**
 * The mark a move of the file at `path` carries (`queueRename`): the one its
 * row bears, where that deletion still waits. A row without one that has
 * come to describe this device's copy at that path at the remote while a
 * deletion of the path waited — an upload of a new note there went through
 * (the reconcile uploads a file without a base) — is marked now with the
 * last such deletion: what happens to that copy is decided there too, and a
 * move would otherwise move another device's version that deletion found
 * there. Not a row a waiting move brought under the name (review 1, H1):
 * that one describes another note, still at its old name at the remote.
 */
async function markOfMovedFile(sql: SqlStatements, path: string): Promise<number | null> {
  const row = await sql.queryOne<{ owed_delete_id: number | null }>(
    `SELECT owed_delete_id FROM sync_state
     WHERE path = ? COLLATE BINARY AND (base_sha256 IS NOT NULL OR base_etag IS NOT NULL)`,
    [path]
  );
  if (!row) return null;
  if (await deletionWaits(sql, row.owed_delete_id)) return row.owed_delete_id;
  const deletion = await lastDeletionOf(sql, path);
  if (deletion == null) return null;
  // Its copy was replaced by an upload of a new note under the name
  // (`uploadReplacedDeleted`): this row describes that new note.
  if (await sql.queryOne(`SELECT 1 FROM owed_rows WHERE delete_id = ?`, [deletion])) return null;
  const broughtHere = await sql.queryOne(
    `SELECT id FROM offline_queue
     WHERE operation = 'rename' AND id > ?
       AND (new_path = ? COLLATE BINARY OR substr(?, 1, length(new_path) + 1) = new_path || '/' COLLATE BINARY)
     LIMIT 1`,
    [deletion, path, path]
  );
  if (broughtHere) return null;
  await sql.execute(`UPDATE sync_state SET owed_delete_id = ? WHERE path = ? COLLATE BINARY`, [deletion, path]);
  return deletion;
}

/**
 * The row a deletion marked (`owedRowOf`): its path where it still is a sync
 * row, null where it gave way at its path (`giveWay`).
 */
export type OwedRow = { path: string | null; base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null };

/** The id of the deletion of this path queued last (just inserted, in the same transaction). */
async function lastDeletionOf(sql: SqlStatements, path: string): Promise<number | null> {
  return (await sql.queryOne<{ id: number | null }>(
    `SELECT max(id) AS id FROM offline_queue WHERE operation = 'delete' AND file_path = ? COLLATE BINARY`,
    [path]
  ))?.id ?? null;
}

/**
 * The deletion with this id is done with (abgleich-eigene-notiz-verloren):
 * whether the remote copy the row marked with it describes is `gone` — the
 * deletion removed it, or the remote refused it because another device
 * replaced that copy — or still there, the deletion dropped unsent. Gone:
 * the row goes; a move or a later deletion that waits on it (marked with it)
 * no longer knows its source at the remote (`remote_known` 0: a move finds
 * the source missing and uploads the file at its new name; a deletion takes
 * only this device's bytes). Still there: they carry it as before; only the
 * marks go. In the transaction that retires the deletion (`markSynced`).
 */
async function resolveOwedIn(sql: SqlStatements, id: number, gone: boolean): Promise<void> {
  if (gone) {
    await sql.execute(`DELETE FROM sync_state WHERE owed_delete_id = ?`, [id]);
    await sql.execute(`UPDATE offline_queue SET remote_known = 0 WHERE owed_delete_id = ? AND operation IN ('rename', 'delete')`, [id]);
  } else {
    await sql.execute(`UPDATE sync_state SET owed_delete_id = NULL WHERE owed_delete_id = ?`, [id]);
  }
  await sql.execute(`UPDATE offline_queue SET owed_delete_id = NULL WHERE owed_delete_id = ?`, [id]);
  await sql.execute(`DELETE FROM owed_rows WHERE delete_id = ?`, [id]);
}

/**
 * `owed_rows.moved_onto` for the version an upload put at a deletion's name
 * when it carried the bytes of the new file written there
 * (`SyncQueue.uploadWentForDeletion`).
 */
const UPLOAD_OF_THE_NEW_FILE = 2;

/** The most uploads a move records to prove (`knownAtRemote`); each costs a download when it goes. */
export const MAX_OWN_UPLOADS = 100;

/**
 * Manages the offline queue and basic synchronization state.
 */
/**
 * The start of `last_error` for a write the remote refused again and again
 * (Sammelplan § 3.103): it needs a person, and a newer write of the same file
 * supersedes it (`queueWrite`).
 */
export const REMOTE_REFUSAL = "Refused by the remote:";

export class SyncQueue {
  /** Entries owed to this queue for changes already on disk (`QueueingVaultAdapter`, D4). */
  private readonly owed = new Set<OwedStructure>();

  constructor(
    private readonly db: IDatabaseAdapter
  ) {}

  /**
   * Lets the queue answer for entries owed to it (Datensicherheit D4): a
   * deletion or rename whose entry failed after the change was on disk waits
   * in the chain for its next attempt, in no table yet — and a pull that did
   * not know of it brought the file back from the remote. The structural
   * questions below count it (`hasPendingStructuralOp`,
   * `getPendingStructuralPaths`). `QueueingVaultAdapter` tells the queue it
   * feeds when it is made. Returns what detaches it.
   */
  consultOwedEntries(owed: OwedStructure): () => void {
    this.owed.add(owed);
    return () => { this.owed.delete(owed); };
  }

  /**
   * Queues a write operation.
   * This is called AFTER the file was written locally.
   */
  /**
   * `supersedeRefused`: whether this write takes the place of one the remote
   * kept refusing (default). The sync's own reconcile passes false: it only
   * queues again what is already waiting, and would otherwise lift a write
   * that needs a person every cycle.
   */
  async queueWrite(path: string, options?: { force?: boolean; supersedeRefused?: boolean }): Promise<void> {
    await this.db.transaction(async (tx) => {
      // Coalesce: a newer write supersedes earlier still-pending writes of the same
      // file, so the queue does not grow unbounded with redundant full-content rows
      // during local editing. Skip coalescing when a structural op (rename/delete)
      // for the same file is already queued, since then the relative order of
      // operations must be preserved.
      const structural = await tx.queryOne<{ id: number }>(
        `SELECT id FROM offline_queue
         WHERE file_path = ? AND operation IN ('rename', 'delete')
         LIMIT 1`,
        [path]
      );
      if (!structural) {
        // A write the remote kept refusing (`REMOTE_REFUSAL`) is superseded
        // like any pending one: the newer write carries the newer content and
        // asks the remote afresh — the answer to a held deletion ("keep it
        // here"), the next edit. Left in place, it blocked them.
        await tx.execute(
          `DELETE FROM offline_queue
           WHERE file_path = ? AND operation = 'write'
             AND (COALESCE(requires_manual_intervention, 0) = 0 OR (? = 1 AND last_error LIKE ?))`,
          [path, options?.supersedeRefused === false ? 0 : 1, `${REMOTE_REFUSAL}%`]
        );
      }

      // Add to offline_queue
      await tx.execute(
        `INSERT INTO offline_queue (file_path, operation, queued_at, force) VALUES (?, ?, ?, ?)`,
        [path, "write", Date.now(), options?.force ? 1 : 0]
      );

      // Update sync_state in files table
      await tx.execute(
        `UPDATE files SET sync_state = 'local_ahead' WHERE path = ?`,
        [path]
      );
    });
  }

  /**
   * A scan may repeat the same missing-file observation. A new confirmed
   * filesystem deletion always gets its own identity; writes/creates/moves
   * since an older delete also start a new generation.
   */
  async queueDelete(path: string, confirmation?: DeletionConfirmation): Promise<void> {
    await this.queueDeletePaths([path], confirmation);
  }

  /**
   * One successful recursive delete records its actual children atomically.
   * The deepest paths are queued first: a folder goes only while the remote
   * holds no file in it (F44), so its deletion waits behind its files' (the
   * queue holds an operation behind an earlier one that overlaps it).
   */
  async queueDeletePaths(paths: ReadonlyArray<string>, confirmation?: DeletionConfirmation): Promise<void> {
    const at = Date.now();
    const depth = (path: string) => path.split("/").length;
    const deepestFirst = [...new Set(paths)].sort((x, y) => depth(y) - depth(x));
    await this.db.transaction(async (tx) => {
      for (const path of deepestFirst) {
        if (!confirmation?.confirmed) {
          const existing = await tx.queryOne<{ id: number }>(
            `SELECT id FROM offline_queue WHERE file_path = ? AND operation = 'delete' ORDER BY id DESC LIMIT 1`,
            [path]
          );
          if (existing) {
            const later = await tx.query<SyncOperation>(
              `SELECT * FROM offline_queue WHERE id > ? AND operation IN ('write', 'mkdir', 'rename')`,
              [existing.id]
            );
            if (!later.some((op) => endpoints(op).some((p) => overlaps(p, path)))) continue;
          }
        }
        await tx.execute(
          `INSERT INTO offline_queue (file_path, operation, queued_at, delete_confirmed_at, remote_known) VALUES (?, ?, ?, ?, ?)`,
          [path, "delete", at, confirmation?.confirmed ? at : null, (await knownAtRemote(tx, path, false)).known]
        );
        const queued = await lastDeletionOf(tx, path);
        if (queued != null) await markDeletedRow(tx, queued, path);
        await tx.execute(
          `UPDATE files SET sync_state = 'local_ahead', is_deleted = 1 WHERE path = ?`,
          [path]
        );
      }
      // Queued (or queued already): the index's mark that it was owed goes (R22).
      for (const path of new Set(paths)) await tx.execute(`DELETE FROM index_removed WHERE path = ?`, [path]);
    });
  }

  async getPendingDeleteOperations(): Promise<SyncOperation[]> {
    return this.db.query<SyncOperation>(`SELECT * FROM offline_queue WHERE operation = 'delete' ORDER BY id`);
  }

  async markDeletesJournaled(ids: ReadonlyArray<number>): Promise<void> {
    await this.db.transaction(async (tx) => {
      for (const id of ids) {
        await tx.execute(`UPDATE offline_queue SET delete_journaled = 1 WHERE id = ? AND operation = 'delete'`, [id]);
      }
    });
  }

  /** Coalesce repeated creates only while no intervening delete/move starts a new generation. */
  async queueMkdir(path: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const existing = await tx.queryOne<{ id: number }>(
        `SELECT id FROM offline_queue WHERE file_path = ? AND operation = 'mkdir' ORDER BY id DESC LIMIT 1`,
        [path]
      );
      if (existing) {
        const later = await tx.query<SyncOperation>(
          `SELECT * FROM offline_queue WHERE id > ? AND operation IN ('delete', 'rename')`, [existing.id]
        );
        if (!later.some((op) => endpoints(op).some((p) => overlaps(p, path)))) return;
      }
      await tx.execute(
        `INSERT INTO offline_queue (file_path, operation, queued_at) VALUES (?, ?, ?)`,
        [path, "mkdir", Date.now()]
      );
    });
  }

  async queueRename(oldPath: string, newPath: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const oldPrefix = oldPath + "/";
      const newPrefix = newPath + "/";
      const oldLen = oldPath.length;

      // Structural operations describe remote history: never rewrite their
      // original source or destination. The MOVE must precede writes of the
      // local content now living at its destination.
      // Asked before step 4 moves the rows (`knownAtRemote`).
      const { known, uploads } = await knownAtRemote(tx, oldPath, true);
      // A file whose row a waiting deletion marked: the move carries the mark
      // (`resolveOwedIn`). A folder's move carries none; its rows keep theirs.
      const owed = await markOfMovedFile(tx, oldPath);
      await tx.execute(
        `INSERT INTO offline_queue (file_path, operation, new_path, queued_at, remote_known, own_uploads, owed_delete_id) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [oldPath, "rename", newPath, Date.now(), known, uploads, owed]
      );

      const writes = await tx.query<{ id: number; file_path: string }>(
        `SELECT id, file_path FROM offline_queue WHERE operation = 'write' ORDER BY id`
      );
      for (const op of writes) {
        if (!containsPath(oldPath, op.file_path)) continue;
        const path = op.file_path === oldPath ? newPath : newPrefix + op.file_path.substring(oldPrefix.length);
        // New identity also protects against an upload already in flight: its
        // completion/retry refers to the retired ID, never this follow-up write.
        // Preserve age, forced encryption and unresolved failure information.
        await tx.execute(
          `INSERT INTO offline_queue
            (file_path, operation, content, queued_at, retry_count, next_retry_at,
             priority, last_error, requires_manual_intervention, force)
           SELECT ?, operation, content, queued_at, retry_count, next_retry_at,
                  priority, last_error, requires_manual_intervention, force
           FROM offline_queue WHERE id = ?`,
          [path, op.id]
        );
        await tx.execute(`DELETE FROM offline_queue WHERE id = ?`, [op.id]);
      }

      // 3. Update files table: exact match AND all children (if it was a folder)
      // Setting mtime_local = 0 forces the indexer to re-read the file to update title/FTS properly.
      // Literal, case-sensitive prefix matching. SQL length counts characters
      // consistently with substr, including names containing non-BMP symbols.
      const files = await tx.query<{path: string}>(
        `SELECT path FROM files WHERE path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY`,
        [oldPath, oldPrefix, oldPrefix]
      );

      for (const f of files) {
        const p = f.path;
        let updatedPath = newPath;
        if (p !== oldPath) {
          updatedPath = newPath + p.substring(oldLen);
        }
        // An index pass may have read the file at its new path already — the
        // watcher's event for the destination came first (stability plan R22).
        // Moving the old row onto it failed on `files.path`'s UNIQUE, and the
        // rename was never queued: the remote kept the file at its old path, and
        // the next pass reported that one deleted. The row at the destination
        // describes the file that lies there; the old one goes, and the
        // destination is read again (its row may be older than the move).
        const taken = await tx.queryOne<{ id: string }>(`SELECT id FROM files WHERE path = ? COLLATE BINARY`, [updatedPath]);
        if (taken) {
          await tx.execute(`DELETE FROM files WHERE path = ? COLLATE BINARY`, [p]);
          await tx.execute(
            `UPDATE files SET sync_state = 'local_ahead', mtime_local = 0 WHERE path = ? COLLATE BINARY`,
            [updatedPath]
          );
          continue;
        }
        await tx.execute(
          `UPDATE files SET path = ?, sync_state = 'local_ahead', mtime_local = 0 WHERE path = ?`,
          [updatedPath, p]
        );
      }

      // 4. Move sync_state the same way — it is keyed by path just like `files`.
      // Everything keyed by a path moves when the path moves; leaving this behind
      // stranded the merge base (base_sha256/base_text) under the old key, so the
      // new path looked like a brand-new file to the indexer, which recorded
      // local content with NO base. The next divergence then had no common
      // ancestor to merge against and was preserved as a .CONFLICT copy instead
      // (issue #48). Same literal prefix as step 3.
      const states = await tx.query<{path: string}>(
        `SELECT path FROM sync_state WHERE path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY`,
        [oldPath, oldPrefix, oldPrefix]
      );

      for (const s of states) {
        const p = s.path;
        const updatedPath = p === oldPath ? newPath : newPath + p.substring(oldLen);
        // A row can already sit at the target: a file deleted there earlier keeps
        // its state on purpose (the remote delete must still be pushed). The row
        // arriving with the rename is the one that describes this file, so it wins.
        await giveWay(tx, updatedPath, true);
        await tx.execute(`UPDATE sync_state SET path = ? WHERE path = ?`, [updatedPath, p]);
      }
    });
  }

  /**
   * A MOVE the remote refused because its destination exists — another
   * device created a file of that name meanwhile (Fehlerliste 0.9.0 A1). The
   * move cannot happen there without replacing that file, so it is carried
   * out as what it is for the remote: the old name goes, the new name gets
   * this device's content.
   *
   * In one transaction: the sync rows that moved with the rename
   * (`queueRename`) go back to their old paths — the version this device saw
   * there is what each deletion expects, so an old copy the other device
   * changed meanwhile comes back instead of going. Each old file gets a
   * DELETE (confirmed: the person moved the file away), each new one a write
   * without a row, which expects no file at its name and is refused there; the
   * reconcile then compares the two new files as two devices' new files.
   * The old folder is not deleted: what is left of it once its files have
   * gone is the other device's, or empty — and an empty folder this device
   * no longer has goes the way of any such folder (`seenFolders`). The MOVE
   * itself retires.
   */
  async replaceRefusedRename(
    op: SyncOperation,
    proven?: ReadonlyMap<string, string> | null,
    here?: (path: string) => Promise<boolean>,
    atDestination?: string | null
  ): Promise<void> {
    if (op.operation !== "rename" || !op.new_path) return;
    const from = op.file_path, to = op.new_path;
    const at = Date.now();
    await this.db.transaction(async (tx) => {
      const moved = await tx.query<{ path: string; base_etag: string | null; pending_push_sha: string | null }>(
        `SELECT path, base_etag, pending_push_sha FROM sync_state WHERE path = ? COLLATE BINARY OR substr(path, 1, length(?)) = ? COLLATE BINARY`,
        [to, to + "/", to + "/"]
      );
      const pairs = moved.map(({ path, base_etag, pending_push_sha }) => ({
        newPath: path,
        oldPath: path === to ? from : from + path.substring(to.length),
        known: base_etag ? 1 : pending_push_sha ? 0 : null,
      }));
      // Only this device's own files go at the old name, each on the version
      // it saw last (F44): never the folder, which may hold another device's
      // files, and not a file it never saw on the remote. An old name that
      // has a row of its own again is another file and stays.
      //
      // A file whose only claim there is an upload without answer goes as one
      // the remote never had from here (`remote_known` 0): what lies there is
      // deleted only where it holds the bytes of that upload
      // (`SyncEngine.deleteWhereOnlyTheMarkerMoved`), and another device's
      // note stays (umbenennen-nach-gescheitertem-hochladen-nachzug, F2).
      // A deletion queued at a new name after this move marked the moved
      // file's row there: what it expects describes the copy at the OLD name,
      // which the refused move never brought to the new one. Where a later
      // move onto the new name parked that row (`giveWay`, `movedOnto`), the
      // deletion never meant a version of the remote at the new name, and
      // nothing of it may later count as what lies there (`moved_over`;
      // seeds 9, 397, 614 of the reviewer's oracle: another device's note at
      // the new name was replaced, or deleted, as if it were the moved one).
      for (const { newPath } of pairs) {
        await tx.execute(
          `UPDATE owed_rows SET moved_onto = 0 WHERE delete_id IN (SELECT id FROM offline_queue WHERE operation = 'delete' AND file_path = ? COLLATE BINARY AND id > ?)`,
          [newPath, op.id]
        );
      }
      const deletions: { path: string; known: number }[] = [];
      // A file lies at the old name here again (a later move brought it
      // back): that name is not this move's to delete.
      const livesHere = async (path: string) => (await here?.(path)) ?? false;
      for (const { newPath, oldPath, known } of pairs) {
        // A deletion queued at the new name after the move keeps what it
        // expects of the copy there (`owed_rows`), and the row, moved back to
        // the old name, describes the copy there, which the deletion queued
        // below at that name marks as its own. Left marked, the row made the
        // deletion at the old name wait on the one at the new name: that one
        // went on nothing there (the remote had refused the move) and
        // settled the copy as gone, and the deletion at the old name expected
        // nothing there — the note came back (seed 540).
        const row = await tx.queryOne<{ owed_delete_id: number | null; base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null }>(
          `SELECT owed_delete_id, base_etag, base_sha256, pending_push_sha FROM sync_state WHERE path = ? COLLATE BINARY`, [newPath]
        );
        const over = await tx.queryOne<{ base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null }>(
          `SELECT base_etag, base_sha256, pending_push_sha FROM moved_over WHERE path = ? COLLATE BINARY`, [newPath]
        );
        if (row?.owed_delete_id != null && row.owed_delete_id > op.id && (await tx.queryOne(
          `SELECT id FROM offline_queue WHERE id = ? AND operation = 'delete' AND file_path = ? COLLATE BINARY`, [row.owed_delete_id, newPath]
        ))) {
          // Where this device had deleted the remote's version at the new
          // name before it moved the file there (`moved_over`), that version
          // still lies there — the move never arrived — and is the copy at
          // that name the later deletion removes; the moved file's row
          // describes a copy the remote never had there (seed 752 of the
          // reviewer's oracle: the deletion expected the moved file's version
          // and the deleted note came back).
          const meant = over ?? row;
          await tx.execute(
            `INSERT OR REPLACE INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha) VALUES (?, ?, ?, ?)`,
            [row.owed_delete_id, meant.base_etag, meant.base_sha256, meant.pending_push_sha]
          );
          await tx.execute(`UPDATE sync_state SET owed_delete_id = NULL WHERE path = ? COLLATE BINARY`, [newPath]);
        }
        const taken = await tx.queryOne<{ path: string }>(`SELECT path FROM sync_state WHERE path = ? COLLATE BINARY`, [oldPath]);
        if (taken) {
          await giveWay(tx, newPath);
          continue;
        }
        await tx.execute(`UPDATE sync_state SET path = ? WHERE path = ? COLLATE BINARY`, [oldPath, newPath]);
        if (known === 1 || (known === 0 && !(await livesHere(oldPath)))) deletions.push({ path: oldPath, known });
      }
      // The remote's files at the old name this device proved its own before
      // the move (`proven`, by the bytes of its uploads without answer) go
      // too, also where their rows have moved on with later moves of the file
      // and none came back above: each on a row that names that upload, so
      // the deletion takes only those bytes (nachzug, F2).
      for (const [path, sha] of proven ?? []) {
        if (deletions.some((d) => d.path === path) || await livesHere(path)) continue;
        if (await tx.queryOne(`SELECT path FROM sync_state WHERE path = ? COLLATE BINARY`, [path])) continue;
        await tx.execute(`INSERT INTO sync_state (path, pending_push_sha) VALUES (?, ?)`, [path, sha]);
        deletions.push({ path, known: 0 });
      }
      deletions.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
      for (const { path, known } of deletions) {
        // Each one this device saw there or sent there (`known` above).
        await tx.execute(
          `INSERT INTO offline_queue (file_path, operation, queued_at, delete_confirmed_at, remote_known) VALUES (?, 'delete', ?, ?, ?)`,
          [path, at, at, known]
        );
        const queued = await lastDeletionOf(tx, path);
        if (queued != null) await markDeletedRow(tx, queued, path);
      }
      for (const { newPath } of pairs) {
        // The version this device deleted at the new name before moving the
        // file there (`moved_over`) stays recorded by name, and never becomes
        // a row of the moved file: the upload of the new name expects its
        // marker, and the reconcile lets this device's file replace it only
        // while the remote shows exactly that marker
        // (`SyncWorker.replacesOwnDeletedVersion`). Its hash as the moved
        // file's base made a file with the deleted version's bytes count as
        // unchanged here, and where the deletion had arrived without its
        // answer and another device had written the name since, that
        // device's version replaced it here with no conflict copy (review 3,
        // N2, chain 50475: the note was lost on the remote and here).
        const queued = await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? AND operation = 'write' AND id > ? LIMIT 1`,
          [newPath, op.id]
        );
        if (!queued) await tx.execute(`INSERT INTO offline_queue (file_path, operation, queued_at) VALUES (?, 'write', ?)`, [newPath, at]);
      }
      // Moves queued after this one out of its destination knew the remote
      // there only through this move's rows (`knownAtRemote`, asked when each
      // was queued): the remote never got the file there from this device —
      // it holds another device's file there, or nothing. Each such move goes
      // as one of a file the remote never had from here, and so does every
      // move on from where it ended, until a file this device knows is moved
      // onto that name. Left as known, a later move carried no condition and
      // moved another device's note that lay at its source — and an upload
      // after it replaced that note (review 3, N1, chain 40354: the note was
      // lost on the remote and on both devices; and the chains of rank 3).
      // Only for the move of a file (`unknownAfterRetiredMove`).
      await unknownAfterRetiredMove(tx, op, to, atDestination ?? null);
      await tx.execute(`DELETE FROM offline_queue WHERE id = ?`, [op.id]);
    });
  }

  /**
   * Enqueues write operations for all local files that aren't already queued.
   */
  async enqueueAllLocalFiles(): Promise<void> {
    await this.db.transaction(async (tx) => {
      const files = await tx.query<{ path: string }>(`SELECT path FROM files WHERE path NOT LIKE '.plainva%' AND ${outsideWorkspaceNamespaceSql("path")}`);
      for (const row of files) {
        // Only enqueue if not already queued
        const existing = await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? LIMIT 1`,
          [row.path]
        );
        if (!existing) {
          await tx.execute(
            `INSERT INTO offline_queue (file_path, operation, queued_at) VALUES (?, ?, ?)`,
            [row.path, "write", Date.now()]
          );
          await tx.execute(
            `UPDATE files SET sync_state = 'local_ahead' WHERE path = ?`,
            [row.path]
          );
        }
      }
    });
  }

  /**
   * Content-E2E migration sweep (settings-sync plan §3.5): force-enqueues a write
   * for EVERY local file so the (wrapping) worker re-uploads it as ciphertext,
   * even files already in sync. `force = 1` makes SyncEngine.processQueue bypass
   * the "already in sync, skip" shortcut and the optimistic-concurrency guard, so
   * the plaintext-unchanged file is still pushed. A file that already has a
   * pending structural op (rename/delete) is left alone (that op wins); a pending
   * plain write is upgraded to a forced write. `.plainva`/`.CONFLICT` are
   * device-local and never encrypted. Returns the number of files queued/upgraded.
   */
  async enqueueAllForReencrypt(): Promise<number> {
    let n = 0;
    await this.db.transaction(async (tx) => {
      const files = await tx.query<{ path: string }>(
        `SELECT path FROM files WHERE path NOT LIKE '.plainva%' AND path NOT LIKE '%.CONFLICT%' AND ${outsideWorkspaceNamespaceSql("path")}`
      );
      for (const row of files) {
        const structural = await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? AND operation IN ('rename', 'delete') LIMIT 1`,
          [row.path]
        );
        if (structural) continue;
        const pendingWrite = await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? AND operation = 'write' LIMIT 1`,
          [row.path]
        );
        if (pendingWrite) {
          await tx.execute(
            `UPDATE offline_queue SET force = 1 WHERE file_path = ? AND operation = 'write'`,
            [row.path]
          );
        } else {
          await tx.execute(
            `INSERT INTO offline_queue (file_path, operation, queued_at, force) VALUES (?, 'write', ?, 1)`,
            [row.path, Date.now()]
          );
          await tx.execute(
            `UPDATE files SET sync_state = 'local_ahead' WHERE path = ?`,
            [row.path]
          );
        }
        n++;
      }
    });
    return n;
  }

  /** Snapshot used by the E2E lifecycle gate. Strict/plain may only be
   * published when every forced sweep write has completed and no queued item
   * is blocked for manual intervention. */
  async getEncryptionSweepStatus(): Promise<{ forcedPending: number; pending: number; failed: number; manual: number }> {
    const row = await this.db.queryOne<{ forced_pending: number; pending: number; failed: number; manual: number }>(
      `SELECT
         COALESCE(SUM(CASE WHEN force = 1 THEN 1 ELSE 0 END), 0) AS forced_pending,
         COUNT(*) AS pending,
         COALESCE(SUM(CASE WHEN retry_count > 0 OR last_error IS NOT NULL THEN 1 ELSE 0 END), 0) AS failed,
         COALESCE(SUM(CASE WHEN requires_manual_intervention = 1 THEN 1 ELSE 0 END), 0) AS manual
       FROM offline_queue`
    );
    return {
      forcedPending: Number(row?.forced_pending ?? 0),
      pending: Number(row?.pending ?? 0),
      failed: Number(row?.failed ?? 0),
      manual: Number(row?.manual ?? 0),
    };
  }

  /**
   * What the index holds for `path`: the stamp of its row, or null where the
   * index holds no row for it. The worker asks before it removes a file to
   * mirror a remote deletion — the index will report THAT row gone, or nothing
   * at all (`OwnDeletionRegister`).
   */
  async indexedRow(path: string): Promise<IndexedRowStamp | null> {
    return readIndexedRow(this.db, path);
  }

  /**
   * Whether any operation would be pushed now: not held for a person, and
   * not waiting for a later retry. A WebDAV cycle on the vault folder's tag
   * alone writes nothing, so such an operation sends the cycle to a full
   * listing first (plan L7b, finding S-1 of 2026-11-27).
   */
  async hasOperationDue(now: number = Date.now()): Promise<boolean> {
    const row = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM offline_queue WHERE COALESCE(requires_manual_intervention, 0) = 0 AND COALESCE(next_retry_at, 0) <= ? LIMIT 1`,
      [now]
    );
    return !!row;
  }

  /**
   * Whether the given path currently has any queued operation (matched as either the
   * source path or a rename target).
   */
  async hasPendingOperation(path: string): Promise<boolean> {
    const row = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM offline_queue WHERE file_path = ? OR new_path = ? LIMIT 1`,
      [path, path]
    );
    return !!row;
  }

  /** Whether a move queued after the move `op` moves its file on from its destination. */
  async movesOnFrom(op: SyncOperation): Promise<boolean> {
    if (op.operation !== "rename" || !op.new_path) return false;
    return !!(await this.db.queryOne<{ id: number }>(
      `SELECT id FROM offline_queue WHERE operation = 'rename' AND id > ? AND file_path = ? COLLATE BINARY LIMIT 1`,
      [op.id, op.new_path]
    ));
  }

  /**
   * Whether the path has a queued DELETE or RENAME (a *structural* op), as opposed to a
   * plain write. The sync worker must still short-circuit reconcile for a pending
   * delete/rename — re-downloading and rewriting a file the user is deleting or renaming
   * would resurrect it. A pending WRITE deliberately does NOT short-circuit reconcile: a
   * concurrent remote change must be merged/preserved, not silently clobbered by the
   * queued local push (data loss). See SyncWorker.runCycle.
   */
  async hasPendingStructuralOp(path: string): Promise<boolean> {
    // One still owed by the chain counts: it is on its way here (D4).
    for (const owed of this.owed) if (owed.hasOwedStructuralOp(path)) return true;
    const row = await this.db.queryOne<{ id: number }>(
      `SELECT id FROM offline_queue
       WHERE (file_path = ? OR new_path = ?
          OR substr(?, 1, length(file_path) + 1) = file_path || '/'
          OR substr(?, 1, length(new_path) + 1) = new_path || '/')
         AND operation IN ('rename', 'delete')
       LIMIT 1`,
      [path, path, path, path]
    );
    return !!row;
  }

  /** Paths of all queued DELETE operations (regardless of backoff/manual-intervention state). */
  /**
   * Moves a deletion to the end of the queue, as it is: the person's
   * confirmation stays with it (`delete_confirmed_at`), so the guard against
   * mass deletions still counts it as confirmed (F44), and so does what this
   * device knew of the path at the remote (`remote_known`), which uploads of
   * its own it may take there (`own_uploads`), whether its journal entry is
   * written (`delete_journaled`), and the earlier deletion it waits on
   * (`owed_delete_id`). Taken from the row as the queue holds it, not from
   * `op`: what was read for the push may be older. Without them the
   * deletion went on as one that waited on nothing (review B8).
   */
  async requeueDeletionBehind(op: SyncOperation): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO offline_queue (file_path, operation, queued_at, delete_confirmed_at, remote_known, own_uploads, owed_delete_id, delete_journaled)
         SELECT file_path, 'delete', ?, delete_confirmed_at, remote_known, own_uploads, owed_delete_id, delete_journaled FROM offline_queue WHERE id = ? AND operation = 'delete'`,
        [Date.now(), op.id]
      );
      await tx.execute(`DELETE FROM offline_queue WHERE id = ?`, [op.id]);
      // The rows and moves marked with the deletion follow it to its new id.
      const renewed = await lastDeletionOf(tx, op.file_path);
      if (renewed != null) {
        await tx.execute(`UPDATE sync_state SET owed_delete_id = ? WHERE owed_delete_id = ?`, [renewed, op.id]);
        await tx.execute(`UPDATE offline_queue SET owed_delete_id = ? WHERE owed_delete_id = ?`, [renewed, op.id]);
        await tx.execute(`UPDATE owed_rows SET delete_id = ? WHERE delete_id = ?`, [renewed, op.id]);
      }
    });
  }

  /** What the queue records now of an operation's knowledge of its path at the remote, and the mark it waits on. */
  /**
   * An upload at `path` is about to go out, its journal entry not yet written
   * (`setPendingPushSha`), its bytes read from `contentAt` on. Where the row
   * there bears the mark of a deletion queued before then, the upload is of a
   * note made under the name after the deletion — also where the upload was
   * queued before it, and only took the new note's bytes along (seed 392 of
   * the reviewer's oracle: the deletion went on those bytes and took the new
   * note at the remote): the row is about to describe that note,
   * never the one the deletion meant (review 1, item 1). What the deletion
   * expects of its copy is kept for it as it stands now (`owed_rows`) — the
   * base, and the journal of an upload of that copy whose answer never came —
   * and the row loses the mark, so neither the deletion nor a later move
   * takes the new note's version or journal as the deletion's (seed 752 of
   * the reviewer's oracle: the deletion went on the new note's bytes and
   * took it at the remote; seed 2682: the new note's journal replaced the
   * one of the copy the deletion meant, which then lay at the remote
   * unrecognised and came back).
   */
  async uploadReplacedDeleted(path: string, contentAt: number): Promise<void> {
    await this.db.transaction(async (tx) => {
      const row = await tx.queryOne<{ owed_delete_id: number | null; base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null }>(
        `SELECT owed_delete_id, base_etag, base_sha256, pending_push_sha FROM sync_state WHERE path = ? COLLATE BINARY`,
        [path]
      );
      if (row?.owed_delete_id == null) return;
      const deletion = await tx.queryOne<{ queued_at: number }>(
        `SELECT queued_at FROM offline_queue WHERE id = ? AND operation = 'delete'`, [row.owed_delete_id]
      );
      if (!deletion || deletion.queued_at > contentAt) return;
      await tx.execute(
        `INSERT OR REPLACE INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha) VALUES (?, ?, ?, ?)`,
        [row.owed_delete_id, row.base_etag, row.base_sha256, row.pending_push_sha]
      );
      await tx.execute(`UPDATE sync_state SET owed_delete_id = NULL WHERE path = ? COLLATE BINARY`, [path]);
    });
  }

  /**
   * Forgets the row at the path of a deletion that went. Where a deletion
   * still waiting marked that row (a later deletion queued over it, or a move
   * refused and replaced by a deletion), the row is what that one expects of
   * the copy it means: it is kept for it (`giveWay`), never dropped, or that
   * deletion goes unconditionally (seed 993 of the reviewer's oracle: it took
   * another device's note at its name).
   */
  async forgetRowAt(path: string): Promise<void> {
    await this.db.transaction(async (tx) => giveWay(tx, path));
  }

  /**
   * What this device expected of the version at `path` it deleted while it
   * moved another file onto that name (`moved_over`), or null.
   */
  async movedOver(path: string): Promise<{ base_etag: string | null; base_sha256: string | null; pending_push_sha: string | null } | null> {
    return (await this.db.queryOne(`SELECT base_etag, base_sha256, pending_push_sha FROM moved_over WHERE path = ? COLLATE BINARY`, [path])) ?? null;
  }

  /**
   * The deletion of `path` queued after the upload `id`, if any, and whether
   * a move after that deletion brought another file's row under the name.
   * Such an upload reads, when it goes, the bytes of the file that came to
   * the name after its note was deleted: moved there, or a new note written
   * there (seeds 29 and 678 of the review oracle).
   */
  async deletionAfterUpload(id: number, path: string): Promise<{ id: number; brought: boolean } | null> {
    const row = await this.db.queryOne<{ id: number; brought: number; based: number; known: number | null }>(
      `SELECT d.id AS id, d.remote_known AS known,
              EXISTS (SELECT 1 FROM offline_queue m WHERE m.id > d.id AND m.operation = 'rename'
                AND (m.new_path = d.file_path COLLATE BINARY OR substr(d.file_path, 1, length(m.new_path) + 1) = m.new_path || '/' COLLATE BINARY)) AS brought,
              EXISTS (SELECT 1 FROM sync_state s WHERE s.path = d.file_path COLLATE BINARY AND (s.base_etag IS NOT NULL OR s.base_sha256 IS NOT NULL)) AS based
         FROM offline_queue d WHERE d.id > ? AND d.operation = 'delete' AND d.file_path = ? COLLATE BINARY ORDER BY d.id LIMIT 1`,
      [id, path]
    );
    // A file moved there that has no version at the remote yet (its row
    // knows none): the upload carried that file's own bytes, its first
    // version there, and is recorded for it as any upload. And a note
    // written there after the deletion of one the remote never had: the
    // upload is the one that carries the new note (`uploadReplacedDeleted`;
    // seed 392 of the review oracle: dropped, the new note went up twice).
    if (!row || (row.brought ? !row.based : row.known !== 1)) return null;
    return { id: row.id, brought: !!row.brought };
  }

  /**
   * Whether a file the remote does not know of (`remote_known` other than 1)
   * is moved onto `path` after `op` was queued — a move still queued behind
   * it that ends there. What lies at that name once `op` went is then no
   * version of that file (`SyncEngine`, after a move).
   */
  async unknownFileMovedOntoLater(op: SyncOperation, path: string): Promise<boolean> {
    return (await this.db.queryOne(
      `SELECT id FROM offline_queue WHERE operation = 'rename' AND new_path = ? COLLATE BINARY AND id > ? AND COALESCE(remote_known, 0) <> 1 LIMIT 1`,
      [path, op.id]
    )) != null;
  }

  /**
   * An upload of `path` went that a deletion of the name queued after it
   * overtook (`deletionAfterUpload`): it put the bytes of the file that has
   * come to the name since at the remote, replacing the version that
   * deletion meant. Where a move after the deletion brought another file's
   * row under the name, the deletion removes exactly the upload's version
   * now (`owed_rows`), and that row is left as it is — it is what the move
   * brings, and a later upload or deletion of that file expects it (seed
   * 678: the upload's version took its place, the move brought another, and
   * the file's deletion was refused). Otherwise — a new note written at the
   * name after the deletion of one the remote had — the upload carried that
   * note's bytes, and its row records them as any upload (the caller), no
   * longer marked for the deletion: should the note still be at the name
   * when the deletion goes, the deletion stays here, and the note's version
   * at the remote is the upload's (seed 595). The deletion expects that
   * version (`owed_rows`, `moved_onto` 2), behind a move of the note that is
   * yet to go (`uploadWaitsForMove`).
   */
  async uploadWentForDeletion(deleteId: number, path: string, brought: boolean, etag: string | null, sha256: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(`UPDATE sync_state SET owed_delete_id = NULL WHERE path = ? COLLATE BINARY AND owed_delete_id = ?`, [path, deleteId]);
      await tx.execute(
        `INSERT INTO owed_rows (delete_id, base_etag, base_sha256, pending_push_sha, moved_onto) VALUES (?, ?, ?, NULL, ?)
         ON CONFLICT(delete_id) DO UPDATE SET base_etag = excluded.base_etag, base_sha256 = excluded.base_sha256, pending_push_sha = NULL, moved_onto = excluded.moved_onto`,
        [deleteId, etag, sha256, brought ? 0 : UPLOAD_OF_THE_NEW_FILE]
      );
      if (brought) await tx.execute(`UPDATE sync_state SET pending_push_sha = NULL WHERE path = ? COLLATE BINARY`, [path]);
    });
  }

  /**
   * Whether the version the deletion `deleteId` of `path` expects is the one
   * an upload of the file that came to the name put there
   * (`uploadWentForDeletion`), a file of this device holds it still, and a
   * move of that name queued after the deletion is yet to go: the move takes
   * that version along, and the deletion waits behind it. Removed first, it
   * was the moved file's only copy (seed 2421 of the review oracle); once
   * the move went, nothing of it lies at the name, and where the remote
   * refused it, the deletion removes the upload there (seed 29).
   */
  async uploadWaitsForMove(deleteId: number, path: string): Promise<boolean> {
    return !!(await this.db.queryOne(
      `SELECT 1 FROM owed_rows o JOIN sync_state s ON s.base_etag = o.base_etag AND s.base_sha256 = o.base_sha256
        WHERE o.delete_id = ? AND o.moved_onto = ${UPLOAD_OF_THE_NEW_FILE}
          AND EXISTS (SELECT 1 FROM offline_queue m WHERE m.id > o.delete_id AND m.operation = 'rename'
            AND (m.file_path = ? COLLATE BINARY OR substr(?, 1, length(m.file_path) + 1) = m.file_path || '/' COLLATE BINARY))
        LIMIT 1`,
      [deleteId, path, path]
    ));
  }

  /** A push changed the remote at these names: what `moved_over` recorded of them no longer holds. */
  async forgetMovedOver(...paths: string[]): Promise<void> {
    await this.db.execute(`DELETE FROM moved_over WHERE path IN (${paths.map(() => "?").join(", ")})`, paths);
  }

  async knowledgeOf(id: number): Promise<Pick<SyncOperation, "remote_known" | "owed_delete_id">> {
    const row = await this.db.queryOne<{ remote_known: number | null; owed_delete_id: number | null }>(
      `SELECT remote_known, owed_delete_id FROM offline_queue WHERE id = ?`,
      [id]
    );
    return row ? { remote_known: row.remote_known, owed_delete_id: row.owed_delete_id } : {};
  }

  /**
   * What the deletion with this id is meant to remove where no row is left at
   * its path: the version the one row marked with it describes (its remote
   * marker and its bytes), or null where none or several are marked.
   */
  async owedRowOf(id: number): Promise<OwedRow | null> {
    const rows = await this.db.query<OwedRow>(
      `SELECT path, base_etag, base_sha256, pending_push_sha FROM sync_state WHERE owed_delete_id = ?
       UNION ALL
       SELECT NULL AS path, base_etag, base_sha256, pending_push_sha FROM owed_rows WHERE delete_id = ?
       LIMIT 2`,
      [id, id]
    );
    return rows.length === 1 ? rows[0]! : null;
  }

  async getPendingDeletePaths(): Promise<string[]> {
    const rows = await this.db.query<{ file_path: string }>(
      `SELECT file_path FROM offline_queue WHERE operation = 'delete'`
    );
    return rows.map((r) => r.file_path);
  }

  /**
   * Paths with a queued DELETE or RENAME (P3.3): the pull's download
   * prefetcher must not even START a speculative download for a file the user
   * is deleting/renaming — reconcile skips them anyway (no resurrection).
   */
  async getPendingStructuralPaths(): Promise<string[]> {
    const rows = await this.db.query<{ file_path: string; new_path: string | null }>(
      `SELECT file_path, new_path FROM offline_queue WHERE operation IN ('delete', 'rename')`
    );
    return [
      ...rows.flatMap((r) => r.new_path ? [r.file_path, r.new_path] : [r.file_path]),
      // And the ones still owed by the chain (D4).
      ...[...this.owed].flatMap((owed) => owed.owedStructuralPaths()),
    ];
  }

  /**
   * Read-only queue snapshot for the UI (P3.4 "queue visibility"): total
   * count plus the oldest `limit` operations — including backed-off and
   * manual-intervention entries, which is exactly what a user debugging a
   * stuck sync needs to see.
   */
  async listAllPending(
    limit: number
  ): Promise<{ total: number; items: Array<{ operation: string; file_path: string; retry_count: number }> }> {
    const totalRow = await this.db.query<{ n: number }>(`SELECT COUNT(*) as n FROM offline_queue`);
    const items = await this.db.query<{ operation: string; file_path: string; retry_count: number }>(
      `SELECT operation, file_path, COALESCE(retry_count, 0) as retry_count
         FROM offline_queue ORDER BY queued_at ASC, id ASC LIMIT ?`,
      [limit]
    );
    return { total: totalRow[0]?.n ?? 0, items };
  }

  /**
   * Discards the selected DELETE operations (all when no IDs are supplied). Used by the
   * mass-deletion guard's "restore from remote" choice: the caller additionally
   * clears the paths' sync_state so the next full listing re-downloads the files
   * (the reconcile skips paths whose recorded remote_etag still matches).
   */
  /**
   * The held mass deletion's "restore": drops the selected DELETEs and the sync
   * rows of their paths in ONE transaction (stability plan R22, review B1). They
   * used to go in two steps, the sync rows one by one; an app that ended in
   * between, or one statement that failed, left sync rows of files that are
   * not on disk and not queued — for exactly the files the user had chosen to
   * restore. Returns the paths.
   */
  async discardDeletesForRestore(ids: ReadonlySet<number>): Promise<string[]> {
    return this.db.transaction(async (tx) => {
      const rows = (await tx.query<SyncOperation>(`SELECT * FROM offline_queue WHERE operation = 'delete' ORDER BY id`))
        .filter((op) => ids.has(op.id));
      for (const row of rows) await tx.execute(`DELETE FROM offline_queue WHERE id = ? AND operation = 'delete'`, [row.id]);
      await dropOrphanedOwedRows(tx);
      const paths = [...new Set(rows.map((row) => row.file_path))];
      for (const path of paths) await tx.execute(`DELETE FROM sync_state WHERE path = ?`, [path]);
      return paths;
    });
  }

  async discardPendingDeletes(ids?: ReadonlySet<number>): Promise<string[]> {
    if (ids) {
      const rows = (await this.getPendingDeleteOperations()).filter((op) => ids.has(op.id));
      await this.db.transaction(async (tx) => {
        for (const row of rows) await tx.execute(`DELETE FROM offline_queue WHERE id = ? AND operation = 'delete'`, [row.id]);
        await dropOrphanedOwedRows(tx);
      });
      return [...new Set(rows.map((row) => row.file_path))];
    }
    const paths = await this.getPendingDeletePaths();
    if (paths.length > 0) {
      await this.db.execute(`DELETE FROM offline_queue WHERE operation = 'delete'`);
      await dropOrphanedOwedRows(this.db);
    }
    return paths;
  }

  /**
   * Drops every queued operation of exactly `path` (byte for byte). For a twin
   * spelling resolved from the collision card (nameTwins.ts): its held write
   * would otherwise be rewritten to the composed identity once the twin is
   * gone, and push the composed file for nothing.
   */
  async discardOperationsOf(path: string): Promise<void> {
    await this.db.execute(`DELETE FROM offline_queue WHERE file_path = ? OR new_path = ?`, [path, path]);
  }

  /**
   * Enqueues write operations only for local files the remote has NOT confirmed yet
   * (no `remote_etag` in sync_state) and that aren't already queued. Run once after the
   * first successful pull so a fresh index (e.g. after the DB was rebuilt) does not
   * blindly re-push EVERY file over a possibly-newer remote — the pull's reconcile
   * establishes the base for files that exist remotely, and only genuinely local-only
   * files are pushed. `.plainva`/`.CONFLICT` are excluded (device-local).
   *
   * Also every row marked `local_ahead` with nothing queued: a change the
   * index found that never reached the queue (performance plan L4). The index
   * writes a foreign change's new hash and that mark in one transaction and
   * tells the host afterwards; an app ended in between left the change known
   * to nobody - the next scan finds the file as it indexed it. A row is
   * `local_ahead` only while a change of it is owed to the remote: queueing
   * sets it, `markSynced` takes it off once nothing is queued for the path.
   */
  async enqueueLocalOnlyFiles(): Promise<void> {
    await this.db.transaction(async (tx) => {
      const files = await tx.query<{ path: string }>(
        `SELECT f.path FROM files f
         LEFT JOIN sync_state s ON s.path = f.path
         WHERE f.path NOT LIKE '.plainva%'
           AND f.path NOT LIKE '%.CONFLICT%'
           AND ${outsideWorkspaceNamespaceSql("f.path")}
           AND (s.path IS NULL OR s.remote_etag IS NULL OR f.sync_state = 'local_ahead')`
      );
      for (const row of files) {
        // A twin spelling (ADR 0016) is reported by the sync, never uploaded.
        if (isTwinSpelling(row.path)) continue;
        const existing = await tx.queryOne<{ id: number }>(
          `SELECT id FROM offline_queue WHERE file_path = ? LIMIT 1`,
          [row.path]
        );
        if (!existing) {
          await tx.execute(
            `INSERT INTO offline_queue (file_path, operation, queued_at) VALUES (?, ?, ?)`,
            [row.path, "write", Date.now()]
          );
          await tx.execute(
            `UPDATE files SET sync_state = 'local_ahead' WHERE path = ?`,
            [row.path]
          );
        }
      }
    });
  }

  /**
   * Structural operations gate both endpoints and their descendants. A backed
   * off/manual operation remains a dependency. IDs preserve enqueue order even
   * across clock changes; mtime only prioritizes independent ready operations.
   */
  async getPendingOperations(now: number = Date.now()): Promise<SyncOperation[]> {
    const rows = await this.db.query<SyncOperation & { requires_manual_intervention?: number | null; _mtime?: number | null; _edited?: number | null }>(
      `SELECT offline_queue.*, f.mtime_local AS _mtime, ${EDITED_AT_SQL} AS _edited
         FROM offline_queue
         LEFT JOIN files f ON f.path = offline_queue.file_path
         LEFT JOIN sync_state s ON s.path = offline_queue.file_path
        ORDER BY offline_queue.id ASC`
    );
    // When the file was edited goes along with a write: the targets that can
    // keep it give the remote copy that time instead of the upload's, so the
    // next device to download it sees when it was edited (Sammelplan § 3.164).
    for (const row of rows) {
      const edited = Number(row._edited ?? 0);
      if (row.operation === "write" && edited > 0) row.localModifiedAt = edited;
    }
    const ordered = [...rows].sort((a, b) => a.id - b.id);
    const renames = ordered.filter((op) => op.operation === "rename" && op.new_path);
    const structures = ordered.filter((op) => op.operation !== "write");
    const followsRename = (write: SyncOperation, rename: SyncOperation): boolean =>
      !!rename.new_path && containsPath(rename.new_path, write.file_path)
      && (write.id > rename.id || !structures.some((between) =>
        between.id > write.id && between.id < rename.id
        && endpoints(between).some((p) => overlaps(p, write.file_path))));
    const earlierStructures: SyncOperation[] = [];
    const earlierWrites = new Set<string>();
    const earlierWriteOps: SyncOperation[] = [];
    const eligible: typeof rows = [];
    for (const op of ordered) {
      let blocked: boolean;
      if (op.operation === "write") {
        // Old versions rewrote writes in place BEFORE inserting the MOVE.
        // Such persisted rows must also wait for their destination's MOVE.
        blocked = earlierWrites.has(op.file_path)
          || earlierStructures.some((prior) => endpoints(prior).some((p) => overlaps(p, op.file_path)))
          || renames.some((rename) => followsRename(op, rename));
        earlierWrites.add(op.file_path);
        earlierWriteOps.push(op);
      } else {
        blocked = earlierStructures.some((prior) => endpoints(prior).some((p) => endpoints(op).some((q) => overlaps(p, q))))
          || earlierWriteOps.some((write) =>
            !(op.operation === "rename" && followsRename(write, op))
            && endpoints(op).some((q) => overlaps(write.file_path, q)));
        earlierStructures.push(op);
      }
      if (!blocked && !op.requires_manual_intervention && !(op.next_retry_at > now)) eligible.push(op);
    }
    eligible.sort((a, b) => ((b._mtime ?? 0) - (a._mtime ?? 0)) || a.id - b.id);
    if (rows.length > 0) {
      console.log(`[SyncQueue] ${eligible.length} eligible / ${rows.length} queued op(s)`);
    }
    return eligible;
  }

  /**
   * Clears the "blocked" markers (manual-intervention flag and backoff timer) from
   * every queued operation so they become immediately eligible again. Used to
   * recover ops that got stuck after repeated failures (e.g. while push was broken)
   * and to power a manual "retry sync now" action.
   */
  /**
   * Drops every pending operation - when the vault's file sync starts against
   * another folder than the one the queue was made for: pushed there, the queue
   * would act on that folder (third review of plan "Verbinden", finding 1).
   */
  async clearAll(): Promise<void> {
    // In one transaction: a queue cleared without its marks left them to
    // speak for deletions that no longer exist.
    await this.db.transaction(async (tx) => {
      await tx.execute("DELETE FROM offline_queue");
      await tx.execute("UPDATE sync_state SET owed_delete_id = NULL WHERE owed_delete_id IS NOT NULL");
      await tx.execute("DELETE FROM owed_rows");
      await tx.execute("DELETE FROM moved_over");
    });
  }

  async resetStuckOperations(): Promise<void> {
    await this.db.execute(
      `UPDATE offline_queue
       SET requires_manual_intervention = 0, retry_count = 0, next_retry_at = 0, last_error = NULL`
    );
  }

  /**
   * Leaves an operation queued for the next pass without counting a failed
   * attempt (Sammelplan § 3.103): nothing went wrong — the remote moved since
   * this device last looked, and the next cycle's reconcile runs before the
   * push. Due at once; only the worker's cycle pushes, after its pull. (The
   * engine counts refusals in a row itself and hands a write that keeps being
   * refused to a person.)
   */
  async deferToReconcile(queueId: number, reason: string): Promise<void> {
    await this.db.execute(
      `UPDATE offline_queue SET next_retry_at = 0, last_error = ? WHERE id = ?`,
      [keptErrorText(reason), queueId]
    );
  }

  async incrementRetry(queueId: number, nextRetryAt: number, lastError?: string): Promise<void> {
    await this.db.execute(
      `UPDATE offline_queue
       SET retry_count = retry_count + 1, next_retry_at = ?, last_error = ?
       WHERE id = ?`,
      [nextRetryAt, keptErrorText(lastError) || null, queueId]
    );
  }

  async markRequiresManualIntervention(queueId: number, lastError?: string): Promise<void> {
    await this.db.execute(
      `UPDATE offline_queue
       SET retry_count = retry_count + 1,
           requires_manual_intervention = 1,
           last_error = ?,
           next_retry_at = 0
       WHERE id = ?`,
      [keptErrorText(lastError) || null, queueId]
    );
  }

  /**
   * Removes an operation from the queue once successfully synced.
   */
  /**
   * `owed`, for a deletion: whether the copy its marked row describes is gone
   * or still there (`resolveOwedIn`), settled in the same transaction — a
   * stop between the two left the mark behind, and the note's later move
   * moved a copy no longer there (review 1, crash window).
   */
  async markSynced(queueId: number, originalPath: string, syncedPath: string = originalPath, owed?: "gone" | "there"): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(`DELETE FROM offline_queue WHERE id = ?`, [queueId]);
      // A deletion that settled as "the name is still here" because this
      // device moved another file onto the name (`giveWay`, `movedOnto`): the
      // remote's version it meant still lies there until the move arrives.
      // What the deletion expected of it is kept by name (`moved_over`), so
      // the move — refused there as a MOVE onto an existing file, or carried
      // out as an upload — and any later deletion at the name replace or
      // remove exactly that version, never another device's (seeds 752, 803,
      // 1040, 406, 1633, 1699, 1796 of the reviewer's oracle: the deleted
      // note came back). Only with a marker: a condition on bytes alone
      // replaces unconditionally (`expectedRemoteOf`). And never the version
      // a file of this device holds: one version of the remote is one copy,
      // and a deletion that expected it at this name had followed that
      // file's row there through a move the remote never made (seed 614: the
      // deletion was queued at the old name of a refused move).
      if (owed === "there") {
        await tx.execute(
          `INSERT OR REPLACE INTO moved_over (path, base_etag, base_sha256, pending_push_sha)
           SELECT ?, o.base_etag, o.base_sha256, o.pending_push_sha FROM owed_rows o WHERE o.delete_id = ? AND o.moved_onto = 1 AND o.base_etag IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM sync_state s WHERE s.base_etag = o.base_etag)`,
          [originalPath, queueId]
        );
      }
      if (owed) await resolveOwedIn(tx, queueId, owed === "gone");
      
      const pending = await tx.queryOne(
        `SELECT id FROM offline_queue
         WHERE file_path = ? OR file_path = ? OR new_path = ?
         LIMIT 1`,
        [originalPath, syncedPath, syncedPath]
      );
      if (!pending) {
        await tx.execute(`UPDATE files SET sync_state = 'synced' WHERE path = ?`, [syncedPath]);
      }
    });
  }
}
