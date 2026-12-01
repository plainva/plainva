import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { realSqlite } from "./helpers/realSqlite.js";
import { MemoryVaultAdapter } from "./helpers/memoryVault.js";
import { steppingClock } from "./helpers/taskListing.js";
import { initializeSchema } from "../src/db/Schema.js";
import { noteHasUnreadPart, notesWithUnreadParts } from "../src/db/noteUnread.js";
import { budgetReadingFailed, forgetNoteBlocks, overBudgetInlineRanges, readAsTextParts, SMALLEST_UNREAD_CHARS } from "../src/inlineParseBudget.js";
import { parseMarkdownAst } from "../src/markdown-parser.js";
import { extractLinksAndTags } from "../src/ast-scanner.js";
import { analyzeNoteSource } from "../src/noteSource.js";
import { notReadForLinks, readNoteLinks, renameNoteLinks } from "../src/linkRewrite.js";
import { VaultIndexer } from "../src/vault/VaultIndexer.js";

/**
 * An inner error of the note budget's reading — the block stage, the scan —
 * is a fault of the budget, not of the note: no reader of the note throws for
 * it, and no reader of another note is touched. The note is read whole as
 * text, as one part not read (`failedReading` in `inlineParseBudget.ts`): the
 * editor and the reading view show it so with their notice, a rename counts
 * and reports what in it looks like a link, and the index keeps it as a note
 * it could not parse — its text searchable, no links, a row in the table of
 * notes with a part not read — and goes on with the others. The fault is
 * injected: the block stage throws for the notes that carry a mark.
 */

const MARK = "BUDGET-FAULT-MARK";
vi.mock("../src/blockStage.ts", async (original) => {
  const stage = await original<typeof import("../src/blockStage.ts")>();
  return {
    ...stage,
    readNoteBlocks: (text: string, ...rest: Parameters<typeof stage.readNoteBlocks> extends [string, ...infer R] ? R : never) => {
      if (text.includes(MARK)) throw new Error("an injected fault of the block stage");
      return stage.readNoteBlocks(text, ...rest);
    },
  };
});

beforeEach(() => {
  expect.hasAssertions();
  forgetNoteBlocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** A note the budget's reading reaches (a table), large enough for a part not read to count, with links and a tag. */
const faulty = `# Faulty\n\n${MARK}\n\n| a | b |\n|---|---|\n| [[A]] | c |\n\n${Array.from({ length: 300 }, (_, i) => `Line ${i} names [[A]] and #tag${i}.`).join("\n\n")}\n`;
/** The same without the mark. */
const sound = faulty.replace(MARK, "fine");

describe("an inner error of the budget's reading", () => {
  it("is held by the budget's reading itself: the whole note one part read as text, unread", () => {
    expect(faulty.length).toBeGreaterThan(SMALLEST_UNREAD_CHARS);
    expect(overBudgetInlineRanges(faulty)).toEqual([{ from: 0, to: faulty.length, block: true }]);
    expect(budgetReadingFailed(faulty)).toBe(true);
    expect(readAsTextParts(faulty)).toEqual({ ranges: [{ from: 0, to: faulty.length, block: true }], pieces: [], unread: [{ from: 0, to: faulty.length }] });
    // A note read without the fault is read as before, and is no failed one.
    expect(readAsTextParts(sound).unread).toEqual([]);
    expect(budgetReadingFailed(sound)).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });

  it("leaves every reader of the note its fixed result, and none throws", () => {
    // The parse: one paragraph of text, no link or tag read from it.
    const ast = parseMarkdownAst(faulty, { preserveObsidianSyntax: true });
    const { links, tags } = extractLinksAndTags(ast, faulty);
    expect(links).toEqual([]);
    expect(tags).toEqual([]);
    // The note source: no heading, no block id.
    expect(analyzeNoteSource(faulty)).toEqual({ headings: [], blocks: [] });
    // The links a rename reads: none placed; what looks like one is not read.
    expect(readNoteLinks(faulty).links).toEqual([]);
    expect(notReadForLinks(faulty)).toEqual([{ from: 0, to: faulty.length }]);
    // A rename writes nothing into the note and reports every link to the renamed note it leaves.
    const renamed = renameNoteLinks(faulty, new Map([["A", "B"]]));
    expect(renamed.content).toBe(faulty);
    expect(renamed.renamed).toBe(0);
    expect(renamed.unplaced).toBe(301);
    expect(noteHasUnreadPart(faulty)).toBe(true);
  });

  it("keeps the note in the index as one it could not parse, and indexes the other 32", async () => {
    const files = new MemoryVaultAdapter(1_000);
    await files.writeTextFile("Faulty.md", faulty);
    await files.writeTextFile("Sound.md", sound);
    for (let i = 0; i < 31; i++) await files.writeTextFile(`N${i}.md`, `# N${i}\n\nnote ${i} [[A]] #n${i}\n`);
    const db = await realSqlite();
    await initializeSchema(db);
    await new VaultIndexer(files, db, { monotonicNow: steppingClock() }).indexVaultFull();
    const rows = await db.query<{ path: string; title: string }>("SELECT path, title FROM files ORDER BY path");
    expect(rows.length).toBe(33);
    const linksOf = async (path: string) => Number((await db.queryOne<{ n: number }>("SELECT count(*) AS n FROM links l JOIN files f ON f.id = l.source_id WHERE f.path = ?", [path]))?.n ?? 0);
    // The other 32 as they are: 31 small notes with one link, and the sound copy with all of its own.
    for (let i = 0; i < 31; i++) expect(await linksOf(`N${i}.md`)).toBe(1);
    expect(await linksOf("Sound.md")).toBe(301);
    // The one as `main` keeps a note it could not parse: its row titled by its name, no link, no tag, its text searchable.
    expect(rows.find((row) => row.path === "Faulty.md")?.title).toBe("Faulty.md");
    expect(await linksOf("Faulty.md")).toBe(0);
    expect(Number((await db.queryOne<{ n: number }>("SELECT count(*) AS n FROM tags t JOIN files f ON f.id = t.file_id WHERE f.path = 'Faulty.md'"))?.n ?? 0)).toBe(0);
    expect(Number((await db.queryOne<{ n: number }>(`SELECT count(*) AS n FROM fts_notes WHERE content LIKE '%${MARK}%'`))?.n ?? 0)).toBe(1);
    // A rename reads it: the table names it as a note with a part not read.
    expect((await notesWithUnreadParts(db)).paths).toContain("Faulty.md");
  });
});
