import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { realSqlite } from "./helpers/realSqlite.js";
import { MemoryVaultAdapter } from "./helpers/memoryVault.js";
import { steppingClock } from "./helpers/taskListing.js";
import { initializeSchema } from "../src/db/Schema.js";
import { fillNoteUnread, noteHasUnreadPart, notesWithUnreadParts, UNREAD_READING } from "../src/db/noteUnread.js";
import { NOTE_BUDGET, SMALLEST_UNREAD_CHARS, setNoteBudget } from "../src/inlineParseBudget.js";
import { notReadForLinks } from "../src/linkRewrite.js";
import { notesThatMayNameUnread } from "../src/vault/unreadNamings.js";
import { VaultIndexer } from "../src/vault/VaultIndexer.js";
import type { IDatabaseAdapter } from "../src/db/IDatabaseAdapter.js";
import { initializeSchema as initializeSchemaV090 } from "./fixtures/v090/Schema.js";
import { VaultIndexer as VaultIndexerV090 } from "./fixtures/v090/VaultIndexer.js";

/**
 * The index's table of the notes with a part not read for links
 * (db/noteUnread.ts): a rename reads only the notes it names — where it holds
 * a counting row for every note large enough to hold such a part; otherwise
 * every such note, as before it. Held against the reading a rename makes of
 * each note (`notReadForLinks`), through saves, deletions, another budget, an
 * older reading, and a vault the frozen indexer and schema of 0.9.0
 * (`fixtures/v090/`) indexed and wrote to.
 *
 * The note budget is a twentieth of the phone's here, so that a note with a
 * part not read is a few kilobytes; the rows name the budget they were read
 * under, and the table answers for the budget in force.
 */

const BUDGET = Math.floor(NOTE_BUDGET / 20);
beforeEach(() => {
  expect.hasAssertions();
  setNoteBudget(BUDGET);
});
afterEach(() => setNoteBudget(NOTE_BUDGET));

/** A quote of one paragraph too heavy for a piece of the note's budget: not read, under {@link BUDGET}. */
const unreadNote = (seed: number) => `# Big ${seed}\n\nintro\n\n${Array.from({ length: 400 }, (_, i) => `> quoted ${i} [[Other ${(i + seed) % 7}]] words`).join("\n")}\n`;
/** As large, every part read: paragraphs apart. */
const readNote = (seed: number) => `# Long ${seed}\n\n${Array.from({ length: 300 }, (_, i) => `Line ${i} links [[Other ${(i + seed) % 7}]].`).join("\n\n")}\n`;

async function vault(): Promise<MemoryVaultAdapter> {
  const files = new MemoryVaultAdapter(1_000);
  for (let i = 0; i < 4; i++) await files.writeTextFile(`Unread/${i}.md`, unreadNote(i));
  for (let i = 0; i < 6; i++) await files.writeTextFile(`Read/${i}.md`, readNote(i));
  for (let i = 0; i < 10; i++) await files.writeTextFile(`Small/${i}.md`, `small ${i} [[Other ${i}]]\n`);
  return files;
}

/** Every large note a rename would find a part not read in, from its text — the reading the table stands for. */
async function byReading(db: IDatabaseAdapter, files: MemoryVaultAdapter): Promise<string[]> {
  const rows = await db.query<{ path: string }>(`SELECT path FROM files WHERE lower(path) LIKE '%.md' AND (size_bytes IS NULL OR size_bytes >= ?) ORDER BY path`, [SMALLEST_UNREAD_CHARS]);
  const out: string[] = [];
  for (const { path } of rows) if (notReadForLinks(await files.readTextFile(path)).length > 0) out.push(path);
  return out;
}
const large = async (db: IDatabaseAdapter) =>
  (await db.query<{ path: string }>(`SELECT path FROM files WHERE lower(path) LIKE '%.md' AND (size_bytes IS NULL OR size_bytes >= ?) ORDER BY path`, [SMALLEST_UNREAD_CHARS])).map((row) => row.path);
const answer = async (db: IDatabaseAdapter) => {
  const { paths, known } = await notesWithUnreadParts(db);
  return { paths: [...paths].sort(), known };
};
const count = async (db: IDatabaseAdapter, sql: string) => Number((await db.queryOne<{ n: number }>(sql))?.n ?? 0);

describe("the table of notes with a part not read", () => {
  it("names the notes a rename finds a part not read in, and no other, once this build indexed the vault", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchema(db);
    await new VaultIndexer(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    const want = await byReading(db, files);
    expect(want).toEqual(["Unread/0.md", "Unread/1.md", "Unread/2.md", "Unread/3.md"]);
    expect((await large(db)).length).toBe(10);
    expect(await answer(db)).toEqual({ paths: want, known: true });
    expect([...(await notesThatMayNameUnread(db))].sort()).toEqual(want);
  });

  it("follows saves and deletions; a note saved into a part not read is named, one saved out of it is not", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchema(db);
    const indexer = new VaultIndexer(files, db, { monotonicNow: steppingClock() });
    await indexer.indexVaultFull();
    await files.writeTextFile("Read/0.md", unreadNote(9));
    await indexer.indexPath("Read/0.md");
    await files.writeTextFile("Unread/0.md", readNote(9));
    await indexer.indexPath("Unread/0.md");
    await files.deleteItem("Unread/1.md");
    await indexer.indexPath("Unread/1.md");
    expect(await count(db, `SELECT count(*) AS n FROM note_unread u WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.rowid = u.file_rowid)`)).toBe(0);
    const want = await byReading(db, files);
    expect(want).toEqual(["Read/0.md", "Unread/2.md", "Unread/3.md"]);
    expect(await answer(db)).toEqual({ paths: want, known: true });
  });

  it("counts for the budget it was read under: under another, every large note until the next pass fills it in", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchema(db);
    const indexer = new VaultIndexer(files, db, { monotonicNow: steppingClock() });
    await indexer.indexVaultFull();
    setNoteBudget(NOTE_BUDGET);
    expect(await answer(db)).toEqual({ paths: await large(db), known: false });
    await indexer.indexVaultFull();
    // At the phone's budget no note of these has a part not read.
    expect(await byReading(db, files)).toEqual([]);
    expect(await answer(db)).toEqual({ paths: [], known: true });
  });

  it("counts a row only for the reading it was made by", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchema(db);
    const indexer = new VaultIndexer(files, db, { monotonicNow: steppingClock() });
    await indexer.indexVaultFull();
    await db.execute(`UPDATE note_unread SET reading = ${UNREAD_READING - 1} WHERE file_rowid = (SELECT rowid FROM files WHERE path = 'Read/3.md')`);
    expect(await answer(db)).toEqual({ paths: await large(db), known: false });
    expect(await fillNoteUnread(db)).toBe(1);
    expect(await answer(db)).toEqual({ paths: await byReading(db, files), known: true });
  });

  it("reads every large note of a vault the indexer of 0.9.0 indexed, until a pass of this build fills the table in", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchemaV090(db);
    await new VaultIndexerV090(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    // This build opens it: the table is there and empty.
    await initializeSchema(db);
    expect(await count(db, `SELECT count(*) AS n FROM note_unread`)).toBe(0);
    expect(await answer(db)).toEqual({ paths: await large(db), known: false });
    expect([...(await notesThatMayNameUnread(db))].sort()).toEqual(await large(db));
    await new VaultIndexer(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    expect(await answer(db)).toEqual({ paths: await byReading(db, files), known: true });
  });

  it("reads every large note again where 0.9.0 saved one meanwhile: its row no longer carries the note's hash", async () => {
    const files = await vault();
    const db = await realSqlite();
    await initializeSchema(db);
    await new VaultIndexer(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    expect((await answer(db)).known).toBe(true);
    // The downgrade: 0.9.0 opens the database with the table in it, and saves a note into a part not read.
    await initializeSchemaV090(db);
    const older = new VaultIndexerV090(files, db, { monotonicNow: steppingClock() });
    await files.writeTextFile("Read/2.md", unreadNote(5));
    await older.indexPath("Read/2.md");
    await files.deleteItem("Unread/3.md");
    await older.indexPath("Unread/3.md");
    expect(await count(db, `SELECT count(*) AS n FROM note_unread u WHERE NOT EXISTS (SELECT 1 FROM files f WHERE f.rowid = u.file_rowid)`)).toBe(0);
    // Back on this build: the saved note has no counting row, so every large note is read.
    await initializeSchema(db);
    const answered = await answer(db);
    expect(answered).toEqual({ paths: await large(db), known: false });
    expect(answered.paths).toContain("Read/2.md");
    await new VaultIndexer(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    expect(await answer(db)).toEqual({ paths: await byReading(db, files), known: true });
    expect((await answer(db)).paths).toContain("Read/2.md");
  });
});

describe("the reading the table's rows are made by (`UNREAD_READING`)", () => {
  // The answer for a fixed corpus, by its hash, under the number it belongs to. A change to what `notReadForLinks`
  // finds — the note's budget, its cuts, the block stage, the paragraph and table budgets — made without raising the
  // number would leave every unchanged note with the answer of before: a rename would skip a note with a part not
  // read. Change the reading, raise `UNREAD_READING`, record the new hash under it (never change one a release carried).
  const READINGS: Record<number, string> = {
    1: "6342c63903ed5acb84dcb2651735e76e1b2b480800df2a564cd724a0901c15b3",
    // The block stage proves more cuts in a paragraph that begins with `[`, and gives up at others it read through
    // before (blockstufe-definition-ueber-schnitt): the corpus reads alike. No note was found whose answer differs
    // between the two (the second review; the follow-up: 30 generated notes of 3 000 to 23 000 lines of definitions,
    // logs, footnotes and links at the phone's budget, and 20 000 to 30 000 lines of a log, the form the stage gave up
    // at, at both budgets), and the number is raised all the same, as the rule above says: the stage reads otherwise
    // (at 19 039 lines of a log it read nothing of them before), and a row kept across that is an answer no one
    // checked. It costs one pass: each large note is read once more.
    2: "6342c63903ed5acb84dcb2651735e76e1b2b480800df2a564cd724a0901c15b3",
  };
  it("gives the answer recorded for its number", () => {
    const corpus: string[] = [];
    for (let i = 0; i < 6; i++) corpus.push(unreadNote(i), readNote(i));
    for (const lines of [120, 200, 300, 400, 600]) {
      corpus.push(`# Q\n\n${Array.from({ length: lines }, (_, i) => `> q ${i} [x](y.md) [[Z]] word word`).join("\n")}\n`);
      corpus.push(`# L\n\n${Array.from({ length: lines }, (_, i) => `- item ${i} [[Z ${i % 5}]]\nlazy line ${i}`).join("\n")}\n`);
      corpus.push(`# F\n\n${Array.from({ length: lines }, (_, i) => `[^${i}]: foot ${i} [[Z]] [r]`).join("\n")}\n\n[r]: Z.md\n`);
      corpus.push(`# T\n\n| a | b |\n|---|---|\n${Array.from({ length: lines }, (_, i) => `| [[Z ${i}]] | [x](y.md) ${"w ".repeat(20)} |`).join("\n")}\n`);
    }
    const answers = corpus.map((text) => (noteHasUnreadPart(text) ? 1 : 0));
    expect(answers.some((a) => a === 1) && answers.some((a) => a === 0)).toBe(true);
    const hash = createHash("sha256").update(answers.join("")).digest("hex");
    expect(hash).toBe(READINGS[UNREAD_READING]);
  });
});
