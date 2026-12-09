import { afterAll, describe, expect, it } from "vitest";
import { DESKTOP_NOTE_BUDGET, extractLinksAndTags, NOTE_BUDGET, parseMarkdownAst, readAsTextParts, readNoteLinks, renameTagInText, setNoteBudget, updateVaultText, VaultIndexer, VaultQueryService } from "@plainva/core";
import { renameTagAcrossVault } from "@plainva/ui";
import { realSqlite } from "../../../packages/core/test/helpers/realSqlite";
import { MemoryVaultAdapter } from "../../../packages/core/test/helpers/memoryVault";

/**
 * Renaming a tag across the vault, and a note over its budget (review of L14,
 * round eight: in callouts with a tag in front of a Markdown link, a note with
 * one footnote anywhere lost most of its tags in the index on the phone, 3 275
 * of 6 000 at 319 KB; the review asked whether a rename then passed the note
 * over). The rename picks its notes by their text as written
 * (`findNotesWithTag`, `contentHasTag`), not by the tags the index read, and
 * rewrites the text: it renames the tag in such a note, also where it stands
 * only in a part not read — as `main` does. Both shells rename through the one
 * function, each with its own budget.
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

/** The callouts of the review's smallest form: a tag in front of a link in each body, and one footnote in the note. */
const callouts = (count: number) => `Intro.[^1]\n\n${Array.from({ length: count }, (_, i) => `> [!tip] Title ${i}\n> body ${i} #t${i % 9} and [x](X${i}.md)`).join("\n\n")}\n\n[^1]: A footnote.\n`;

/** A quote of one paragraph, too heavy for a piece and not cut: not read, on either shell. */
const quoteList = (lines: number) => Array.from({ length: lines }, (_, i) => `> quoted ${i} [[Other ${i % 7}]] words`).join("\n");

async function renamed(files: MemoryVaultAdapter, from: string, to: string) {
  const db = await realSqlite();
  await new VaultIndexer(files, db).indexVaultFull();
  const queryService = new VaultQueryService(db);
  const result = await renameTagAcrossVault(
    {
      findNotesWithTag: (tag) => queryService.findNotesWithTag(tag),
      readTextFile: (path) => files.readTextFile(path),
      writeTextFile: (path, text) => files.writeTextFile(path, text),
      updateTextFile: (path, change) => updateVaultText(files, path, change),
      rename: renameTagInText,
    },
    from,
    to,
  );
  return { result };
}

// The callouts over the desktop's budget are 24 000, 1.3 MB: the same rename through the same function, at four times
// the length — 231 s of a unit job, past `main`'s longest (review of L14, round nine). The parser reads such a note in
// 30 s here and in 97 s on `main` (one reading, 2026-12-07). The phone's budget holds the callouts; both budgets hold a
// tag that stands only in a part not read.
describe("a tag renamed across the vault on the phone, in callouts", () => {
  it("renames the tag in every callout of a note over its budget with a footnote", async () => {
    expect.hasAssertions();
    // An eighth of the phone's budget and of its 6 000 callouts: the phone's own form is held by the core's
    // `untagged-tags.test.ts`, the rename's way through both shells' function here (review of L14, round ten).
    const count = 750;
    setNoteBudget(NOTE_BUDGET / 8);
    const note = callouts(count);
    expect(readAsTextParts(note).ranges.some((range) => range.block), "the note is read in parts").toBe(true);
    const files = new MemoryVaultAdapter(1_000);
    await files.writeTextFile("Callouts.md", note);
    // The index reads every tag of the callouts, as the note read whole.
    expect(extractLinksAndTags(parseMarkdownAst(note, { preserveObsidianSyntax: true }), note).tags.length).toBe(count);
    const { result } = await renamed(files, "t3", "done");
    expect(result).toEqual({ notes: 1, failed: 0 });
    const after = await files.readTextFile("Callouts.md");
    expect(after).not.toMatch(/#t3\b/);
    expect(after.match(/#done\b/g)?.length).toBe(Math.ceil((count - 3) / 9));
  }, 300_000);
});

for (const [shell, budget] of [["phone", NOTE_BUDGET], ["desktop", DESKTOP_NOTE_BUDGET]] as const) {
  describe(`a tag renamed across the vault on the ${shell}`, () => {
    it("renames a tag that stands only in a part not read, as main does", async () => {
      expect.hasAssertions();
      setNoteBudget(budget);
      let lines = 2_000;
      const noteOf = (n: number) => `# Big\n\nintro\n\n${quoteList(n).replace("quoted 7 ", "quoted 7 #zork ")}\n`;
      while (readAsTextParts(noteOf(lines)).unread.length === 0) lines *= 2;
      const big = noteOf(lines);
      const at = big.indexOf("#zork");
      expect(readNoteLinks(big).unread.some((range) => range.from <= at && at < range.to), "the tag stands in a part not read").toBe(true);
      const files = new MemoryVaultAdapter(1_000);
      await files.writeTextFile("Big.md", big);
      await files.writeTextFile("Small.md", "a #zork here\n");
      const { result } = await renamed(files, "zork", "zap");
      expect(result).toEqual({ notes: 2, failed: 0 });
      expect(await files.readTextFile("Big.md")).toBe(big.replace("#zork", "#zap"));
      expect(await files.readTextFile("Small.md")).toBe("a #zap here\n");
    }, 300_000);
  });
}
