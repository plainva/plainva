/**
 * The index's table of the notes that have a part not read for links
 * (`notReadForLinks`: what the parse budget leaves unread, and where a
 * definition a part does not see may change its brackets). A rename reads
 * every note that may name the renamed one there (`notesThatMayNameUnread`);
 * with this table it reads only the notes the index knows to have such a
 * part, instead of every note large enough to hold one.
 *
 * One row per note this build read, also for a note without such a part
 * (`unread` 0; a note too small to hold one is never read for it,
 * `SMALLEST_UNREAD_CHARS`): its absence is how a reader tells "not read by a
 * build that knows the table" from "no part not read".
 *
 * THE RULE, in one sentence: a row describes the text whose hash it carries,
 * read the way {@link UNREAD_READING} names under the note budget it names,
 * and counts for a `files` row only where its row number, its `sha256`, its
 * reading and its budget all match. Whether a note has such a part is a
 * function of its text and the note budget alone (the phone and the desktop
 * read with budgets of their own, `setNoteBudget`), so a row that matches is
 * right whatever wrote the `files` row.
 *
 * The table counts for a rename only where it holds a counting row for every
 * note large enough: until then — an index from before it, notes a build
 * without it wrote, rows of an older reading or of the other shell's budget —
 * the rename reads every such note, as it always did. The next full pass of
 * this build fills the rows in from the index's own text
 * ({@link fillNoteUnread}), without reading a file again.
 *
 * As for the task table (`noteTasks.ts`): the indexer writes the row in the
 * same statements as the `files` row and the full-text row, from the very
 * text it puts into `fts_notes`; a deleted `files` row takes its row with it
 * (the trigger `files_unread_go`, for any build, since it lives in the
 * database); the hash keeps a row a `REPLACE` by an older build left behind
 * from ever counting for another text.
 */
import type { BatchStatement, IDatabaseAdapter, SqlStatements } from "./IDatabaseAdapter.js";
import { currentNoteBudget, SMALLEST_UNREAD_CHARS } from "../inlineParseBudget.js";
import { notReadForLinks } from "../linkRewrite.js";
import { fullTextRowOf } from "./fullTextRows.js";
import { UNREAD_READING } from "./noteUnreadTable.js";

export { NOTE_UNREAD_GOES_WITH_ITS_FILE, NOTE_UNREAD_TABLE, UNREAD_READING } from "./noteUnreadTable.js";

/** Whether `content` has a part not read for links, under the note budget in force: what a rename would find. */
export function noteHasUnreadPart(content: string): boolean {
  if (content.length < SMALLEST_UNREAD_CHARS) return false;
  try {
    return notReadForLinks(content).length > 0;
  } catch (error) {
    // A note the budget could not read may have such a part: a rename reads it itself. The row is written either way —
    // in the index's catch of a note it could not parse as well, whose pass goes on with the other notes.
    console.warn("[noteUnread] could not read the note for its parts not read; a rename reads it", error);
    return true;
  }
}

/**
 * Writes the row of the note whose `files` row sits at the path — run after
 * that row is inserted, in the same statements (its number is looked up when
 * the statement runs). Parameters: sha256, budget, unread, path.
 */
export const INSERT_NOTE_UNREAD =
  `INSERT OR REPLACE INTO note_unread (file_rowid, sha256, reading, budget, unread)
   SELECT rowid, ?, ${UNREAD_READING}, ?, ? FROM files WHERE path = ?`;

/** The statement that writes a note's row, for the text it was read with. */
export function noteUnreadStatement(path: string, sha256: string | null, content: string): BatchStatement {
  return { sql: INSERT_NOTE_UNREAD, params: [sha256, currentNoteBudget(), noteHasUnreadPart(content) ? 1 : 0, path] };
}

/** A `files` row (alias) whose row in this table counts, as SQL (alias of that table: `u`; one parameter: the budget). */
const rowCounts = (file: string, unread: string): string =>
  `${unread}.file_rowid = ${file}.rowid AND ${unread}.sha256 IS ${file}.sha256 AND ${unread}.reading = ${UNREAD_READING} AND ${unread}.budget = ?`;

/** The notes a rename asks of this table: present, Markdown, and large enough to hold a part not read. */
const LARGE_NOTES = `(f.is_deleted IS NULL OR f.is_deleted = 0) AND (f.size_bytes IS NULL OR f.size_bytes >= ${SMALLEST_UNREAD_CHARS}) AND lower(f.path) LIKE '%.md'`;

/**
 * The notes a rename reads for what their parts not read name: those the
 * table knows to have such a part — where it holds a counting row for every
 * note large enough to hold one; otherwise every such note, as before the
 * table. `known` says which of the two it was.
 */
export async function notesWithUnreadParts(db: IDatabaseAdapter): Promise<{ paths: string[]; known: boolean }> {
  const budget = currentNoteBudget();
  const rows = await db.query<{ path: string; counts: number | null; unread: number | null }>(
    `SELECT f.path AS path, u.file_rowid IS NOT NULL AS counts, u.unread AS unread
     FROM files f LEFT JOIN note_unread u ON ${rowCounts("f", "u")}
     WHERE ${LARGE_NOTES}`,
    [budget],
  );
  const known = rows.every((row) => Number(row.counts) === 1);
  const paths = rows.filter((row) => !known || Number(row.unread) !== 0).map((row) => String(row.path)).filter((path) => path !== "");
  return { paths, known };
}

/**
 * Fills in the rows a large note lacks — written by a build that does not
 * know the table, by none yet, read another way (an older
 * {@link UNREAD_READING}) or under another budget — from the index's own text
 * of that note: no file is read. In slices of `slice` notes, each its own
 * short write; a slice is written only for the text it read (the hash in the
 * statement), so a note saved meanwhile keeps the row its save wrote. Returns
 * how many notes it filled.
 */
export async function fillNoteUnread(
  db: SqlStatements,
  options: { slice?: number; signal?: AbortSignal; write?: (statements: BatchStatement[]) => Promise<void> } = {},
): Promise<number> {
  const slice = options.slice ?? 50;
  const write = options.write ?? (async (statements: BatchStatement[]) => {
    if (db.runBatch) await db.runBatch(statements);
    else for (const s of statements) await db.execute(s.sql, (s.params ?? []) as unknown[]);
  });
  const budget = currentNoteBudget();
  let filled = 0;
  const missing = await db.query<{ id: number }>(
    `SELECT f.rowid AS id FROM files f
     WHERE f.mode IS NOT 'attachment' AND ${LARGE_NOTES}
       AND NOT EXISTS (SELECT 1 FROM note_unread u WHERE ${rowCounts("f", "u")})
     ORDER BY f.rowid`,
    [budget],
  );
  for (let i = 0; i < missing.length; i += slice) {
    options.signal?.throwIfAborted();
    const ids = missing.slice(i, i + slice).map((row) => Number(row?.id)).filter(Number.isInteger);
    if (ids.length === 0) continue;
    const marks = ids.map(() => "?").join(",");
    const rows = await db.query<{ id: number; sha256: string | null; content: string | null }>(
      `SELECT f.rowid AS id, f.sha256 AS sha256, n.content AS content
       FROM files f JOIN fts_notes n ON n.rowid = ${fullTextRowOf("f")} AND n.path = f.path
       WHERE f.rowid IN (${marks})`,
      ids,
    );
    options.signal?.throwIfAborted();
    const statements: BatchStatement[] = [];
    for (const row of rows) {
      if (!Number.isInteger(Number(row?.id))) continue;
      const content = String(row.content ?? "");
      statements.push({
        sql: `INSERT OR REPLACE INTO note_unread (file_rowid, sha256, reading, budget, unread)
              SELECT rowid, sha256, ${UNREAD_READING}, ?, ? FROM files WHERE rowid = ? AND sha256 IS ?`,
        params: [budget, noteHasUnreadPart(content) ? 1 : 0, row.id, row.sha256],
      });
    }
    if (statements.length) await write(statements);
    filled += statements.length;
  }
  return filled;
}
