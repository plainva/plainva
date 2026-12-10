/**
 * The table of the notes with a part not read for links, as the schema
 * creates it (`noteUnread.ts` reads and writes it): apart from its readers,
 * so that the schema does not load the parser.
 */

/**
 * The way this build tells whether a note has a part not read for links.
 * Raise it with every change to what `notReadForLinks` finds for the same
 * text and budget: the note's budget (its weights, its cuts, the block
 * stage), the paragraph and table budgets, or what a part's reading leaves
 * open. Rows of another reading no longer count; the next full pass reads them
 * anew. A test holds the answer for a fixed corpus against this number
 * (`note-unread-table.test.ts`).
 */
export const UNREAD_READING = 1;

export const NOTE_UNREAD_TABLE = `CREATE TABLE IF NOT EXISTS note_unread (
      file_rowid INTEGER PRIMARY KEY,
      sha256     TEXT,
      reading    INTEGER NOT NULL DEFAULT 0,
      budget     INTEGER NOT NULL DEFAULT 0,
      unread     INTEGER NOT NULL DEFAULT 1
    )`;

export const NOTE_UNREAD_GOES_WITH_ITS_FILE = `CREATE TRIGGER IF NOT EXISTS files_unread_go AFTER DELETE ON files BEGIN
       DELETE FROM note_unread WHERE file_rowid = OLD.rowid;
     END`;
