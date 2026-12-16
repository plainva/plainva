import { afterEach, describe, expect, it } from "vitest";
import { insertJournalEntry, parseJournal, removeJournalEntry, replaceJournalEntry, restoreJournalEntry, setJournalEntryTask, toggleJournalTask } from "../src/journal.ts";
import { DESKTOP_NOTE_BUDGET, INLINE_PARSE_BUDGET, NOTE_BUDGET, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { rng } from "../scripts/perf/blockStageNotes.ts";
import { journalNote } from "./journalNotes.ts";

/**
 * The size of a note alone never keeps the journal from what it did before the note's budget (finding
 * journal-eintrag-sehr-gross, 2026-12-15): over its budget the note's tree held the journal's list, at times its
 * heading, as a paragraph of text, and every write was refused, every day read as empty. The oracle is the journal
 * with the budget off — the whole tree, as `v0.9.2` read every note —: with a budget so small that the journal reads
 * every note from the block stage (`readNoteOutline`), every read and every write gives the same, byte for byte.
 */

afterEach(() => setNoteBudget(NOTE_BUDGET));

const OFF = Number.MAX_SAFE_INTEGER;

/**
 * A daily note long enough that a budget can read some of it as text (`mayReachABudget` lets a note shorter than the
 * root of `INLINE_PARSE_BUDGET`, or than `NOTE_SCAN_FROM`, through whatever the budget): daily notes one behind the other.
 */
function overTheGate(r: () => number): string {
  let raw = journalNote(r);
  while (raw.length <= Math.max(Math.sqrt(INLINE_PARSE_BUDGET), 5_000) + 1) raw += `\n\n${journalNote(r)}`;
  return raw;
}

/** Every read and write of the journal over `raw`, as one record. */
function everything(raw: string, r: () => number): unknown[] {
  const out: unknown[] = [];
  const journal = parseJournal(raw);
  out.push(journal);
  out.push(insertJournalEntry(raw, { time: "23:59", text: "kurz" }));
  out.push(insertJournalEntry(raw, { time: "07:30", text: "zwei\nZeilen", task: "open" }));
  out.push(insertJournalEntry(raw, { time: "12:00", text: "anderswo", heading: "Notizen" }));
  out.push(restoreJournalEntry(raw, { source: ["- 00:30 zurück"], seconds: 1800 }));
  for (const entry of journal.entries.slice(0, 4)) {
    out.push(replaceJournalEntry(raw, entry, { text: "neu", time: r() < 0.5 ? undefined : "08:15" }));
    out.push(setJournalEntryTask(raw, entry, r() < 0.5 ? "open" : null));
    out.push(toggleJournalTask(raw, entry));
    out.push(removeJournalEntry(raw, entry));
  }
  return out;
}

describe("the journal of a note over its budget", () => {
  it("reads and writes every note as with the budget off", () => {
    expect.hasAssertions();
    const found: string[] = [];
    let overBudget = 0;
    for (let k = 0; k < 200 && found.length < 3; k++) {
      const raw = overTheGate(rng(9000 + k));
      setNoteBudget(OFF);
      const whole = JSON.stringify(everything(raw, rng(k)));
      setNoteBudget(1);
      if (readAsTextParts(raw).ranges.some((range) => range.block)) overBudget++;
      const bounded = JSON.stringify(everything(raw, rng(k)));
      if (whole !== bounded) found.push(`note ${k}: ${JSON.stringify(raw)}\n off ${whole.slice(0, 600)}\n on  ${bounded.slice(0, 600)}`);
    }
    expect(found).toEqual([]);
    // The oracle holds the block stage's reading, not the tree's again.
    expect(overBudget).toBeGreaterThan(180);
  }, 300_000);

  const hhmm = (i: number) => `${String(Math.floor(i / 60) % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}`;
  const DAYS: Record<string, (n: number) => string> = {
    "prose above the journal": (n) => "# Tag\n\n" + "Ein Satz mit einigen Worten, wie man ihn schreibt.\n\n".repeat(n) + "## Journal\n\n- 09:00 first\n",
    "entries alone": (n) => "# Tag\n\n## Journal\n\n" + Array.from({ length: n }, (_, i) => `- ${hhmm(i)} Eintrag ${i} mit etwas Text\n`).join(""),
    "entries with a wiki link": (n) => "# Tag\n\n## Journal\n\n" + Array.from({ length: n }, (_, i) => `- ${hhmm(i)} Gespräch mit [[Person ${i % 50}]]\n`).join(""),
    "a long section below": (n) => "# Tag\n\n## Journal\n\n- 09:00 first\n\n## Notizen\n\n" + "Ein Satz mit einigen Worten, wie man ihn schreibt.\n\n".repeat(n),
    "lines of code spans": (n) => "# Tag\n\n" + "`a` `b` `c` `d` `e` `f` `g` `h`\n\n".repeat(n) + "## Journal\n\n- 09:00 first\n",
    "many short headings": (n) => "# Tag\n\n## Journal\n\n- 09:00 first\n\n## Abschnitt\n\nText\n\n" + "### a\n\n".repeat(n),
  };

  for (const [shell, budget] of [["phone", NOTE_BUDGET], ["desktop", DESKTOP_NOTE_BUDGET]] as const) {
    for (const [day, make] of Object.entries(DAYS)) {
      it(`takes a short entry into a daily note of ${day} past the ${shell}'s budget, where the budget off puts it`, () => {
        expect.hasAssertions();
        // Past the edge the budget measured on 2026-12-15 (6 190 paragraphs, 5 137 entries, 8 383 headings on the phone).
        const raw = make(budget === NOTE_BUDGET ? 12_000 : 40_000);
        setNoteBudget(OFF);
        const whole = insertJournalEntry(raw, { time: "23:59", text: "kurz" });
        const entries = parseJournal(raw).entries.length;
        setNoteBudget(budget);
        expect(insertJournalEntry(raw, { time: "23:59", text: "kurz" })).toEqual(whole);
        expect(parseJournal(raw).entries.length).toBe(entries);
        expect(whole.ok).toBe(true);
      }, 120_000);
    }
  }

  it("takes an entry of two million characters into a small daily note on the phone", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const result = insertJournalEntry("# Tag\n\n## Journal\n\n- 09:00 first\n", { time: "10:00", text: "Absatz ".repeat(300_000) });
    expect(result.ok && result.content.endsWith(`- 10:00 ${"Absatz ".repeat(300_000).trimEnd()}\n`)).toBe(true);
  }, 120_000);

  describe("where a heading's text turns on what only the whole note reads", () => {
    const pad = "\n\n" + "Ein Satz mit einigen Worten, wie man ihn schreibt.\n\n".repeat(200);
    const everyWay = (raw: string) => [parseJournal(raw), insertJournalEntry(raw, { time: "23:59", text: "kurz" })];

    it("reads a reference definition of several lines in a quote or a list's item as the note does", () => {
      expect.hasAssertions();
      for (const raw of ["> [journal]:\n> /x\n\n## [Journal]\n\n- 09:00 a\n" + pad, "- [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 a\n" + pad]) {
        setNoteBudget(OFF);
        const whole = everyWay(raw);
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        expect(everyWay(raw)).toEqual(whole);
        expect(parseJournal(raw).heading?.text).toBe("Journal");
      }
    });

    // Review of journal-eintrag-sehr-gross, round one, H1: a line `[label]:` of a paragraph in a container, read alone
    // with the container's markers, opens a container of its own and reads as a definition, which in the note it is
    // not; `## [Journal]` read as the journal, and the entry went under it. And a footnote's call in a heading, which
    // the note reads as nothing where the footnote's definition stands elsewhere.
    it("reads a heading as the note does where a definition elsewhere may change it", () => {
      expect.hasAssertions();
      const forms = [
        "## [Journal]\n\n> x\n> [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n- 09:00 a\n\n> Zitat\n> [journal]: /x\n",
        "## [Journal]\n\n- > x\n  > [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n> - x\n>   [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n- 09:00 b\n\n> - 09:00 im zitat\n> [journal]:\n> /x\n",
        "## [Journal]\n\n- > [journal]:\n  > /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n> - [journal]:\n>   /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n[^a]: [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n[^a]: x\n    [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n[^a]: [journal]:\n    /x\n\n## Journal\n\n- 09:00 a\n",
        "## Journal [^1]\n\n- 09:00 a\n\n[^1]: Fußnote\n",
        "## [^1] Journal\n\n- 09:00 a\n\n- [^1]: Fußnote\n",
        "## Journal [^1]\n\n- 09:00 a\n\nText\n[^1]: Fußnote\n",
        "## Journal [^1]\n\n- 09:00 a\n\n```\n[^1]: Code\n```\n",
        "## [^1] [Journal]\n\n- 09:00 a\n\n[^1]: Fußnote\n\n[journal]: /x\n",
        // A definition in a quote on its first line, whatever its next line holds.
        "## [Journal]\n\n> [journal]: /x\n===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n> [journal]: /x\n>\tmehr\n\n## Journal\n\n- 09:00 a\n",
        // A footnote's lines go on four columns in; a quote's marker takes one blank behind it.
        "## [Journal]\n\n[^abc]: [journal]:\n    ===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n> [journal]:\n>    ===\n\n## Journal\n\n- 09:00 a\n",
        // Tabs in containers, counted in columns as CommonMark counts them (round one, F1a).
        "> [journal]:\n>\t/x\n\n## [Journal]\n\n- 09:00 a\n",
        "## [Journal]\n\n\t- 09:00 tab\n[journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n-\t[journal]:\n\t/x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n>\t[journal]:\n>\t===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n> [journal]:\n>\t   ===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n-\t[journal]:\n  \t===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n\t-\t> [journal]:\n\t \t> /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n1.\t[journal]:\n   \t/x\n\n## Journal\n\n- 09:00 a\n",
        // An entry that ends in a footnote's definition with nothing in it ends with its label, as in the note (oracle of
        // round two, seed 25638 of the container generator).
        "## Journal\n\n* 08:15 c\n\n  - x\n    [^1]: \n/x\n\n- 08:15 b\n",
        "## Journal\n\n- 08:15 c\n  [^1]:\n\nx\n",
        "## Journal\n\n- 08:15 c\n  > [^1]:\n- 09:00 b\n",
        "## Journal\n\n> - 08:15 c\n>   [^1]: [^2]:\n- 09:00 b\n",
        // An item's content four blanks behind its marker: the next marker three blanks in begins the next item.
        "## Journal\n\n-    09:00 a\n   - 10:00 b\n",
      ];
      for (const form of forms) {
        const raw = form + pad;
        setNoteBudget(OFF);
        const whole = everyWay(raw);
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        expect([form, everyWay(raw)]).toEqual([form, whole]);
      }
    });

    // Named limits: the block stage cannot tell whether the heading is the journal's. The journal says so and writes
    // nothing, where the budget off would write: a definition whose next line, lazy in the note, would end a heading
    // read alone; a definition in a later paragraph of a list's item (its container is not known from its line); a
    // label that reads as no definition alone, in a paragraph that is not known; a definition in a paragraph that read
    // alone is no paragraph (its first line opens another block); and a setext heading whose
    // first line, lazy in the note, opens a list read alone and whose text holds emphasis or a character reference.
    it("says it cannot read the journal, and writes nothing, where it cannot tell", () => {
      expect.hasAssertions();
      setNoteBudget(1);
      const forms = [
        "## [Journal]\n\n- [journal]:\n===\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n- a\n\n  [journal]:\n  /x\n\n## Journal\n\n- 09:00 a\n",
        "      x\n  -\t\n  *Journal*\n---\n\n- 09:00 a\n",
        "      x\n  -\t\n  Jour&#110;al\n---\n\n## Journal\n\n- 09:00 a\n",
        "      x\n  -\t\n  [Jour](u)nal\n---\n\n## Journal\n\n- 09:00 a\n",
        "## Journal [ ]\n\n- 09:00 a\n\n- b\n\n  [ ]:\n  x\n",
        // A paragraph whose first line `- ` (behind indented code, its text in the note) opens a list read alone
        // (oracle of round two, seed 24579 of the container generator).
        "## [Journal][j]\n\n    code\n- \n[j]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal][j]\n   > ===\n   >  \n   >     - 09:00 e\n> - \n  > [j]: /x\n\t[journal]:  /x\n\n## Journal\n\n- 09:00 a\n",
      ];
      for (const form of forms) {
        const raw = form + pad;
        expect([form, parseJournal(raw)]).toEqual([form, { heading: null, entries: [], unread: true }]);
        expect([form, insertJournalEntry(raw, { time: "23:59", text: "kurz" })]).toEqual([form, { ok: false, reason: "unread" }]);
        expect([form, removeJournalEntry(raw, { line: 6, source: ["- 09:00 a"] })]).toEqual([form, { ok: false, reason: "unread" }]);
      }
    });

    // Round one, F1b: an `&` that is no character reference adds no letter to any reading of the heading, and a heading
    // whose letters are not the journal's in their order is none of its readings.
    it("reads the journal where a heading it cannot read has neither the journal's letters nor a character reference", () => {
      expect.hasAssertions();
      for (const form of ["      x\n  -\t\n  a & b\n---\n\n## Journal\n\n- 09:00 a\n", "      x\n  -\t\n  *Notizen*\n---\n\n## Journal\n\n- 09:00 a\n"]) {
        const raw = form + pad;
        setNoteBudget(OFF);
        const whole = everyWay(raw);
        setNoteBudget(1);
        expect(parseJournal(raw).entries).toHaveLength(1);
        expect([form, everyWay(raw)]).toEqual([form, whole]);
      }
    });

    // Round one, F5: a write is read again before it is given back. Where the note crosses its budget with the write
    // and its journal is then not known, the write says so — and a written entry is the one at its own line, not one
    // like it elsewhere.
    it("gives a write back only where the note, read again, holds the entry at its line", () => {
      expect.hasAssertions();
      const raw = "      x\n  -\t\n  *Journal*\n---\n\n## Journal\n\n- 09:00 a\n" + pad;
      const entry = { time: "23:59", text: "Ein langer Eintrag. ".repeat(100).trim() };
      setNoteBudget(OFF);
      const written = insertJournalEntry(raw, entry);
      if (!written.ok) throw new Error("the budget off writes");
      const over = (text: string) => readAsTextParts(text).ranges.some((range) => range.block);
      // The smallest budget the note stays within; with the entry the note is over it.
      let lo = 1;
      let hi = 1 << 30;
      setNoteBudget(hi);
      expect(over(raw)).toBe(false);
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        setNoteBudget(mid);
        if (over(raw)) lo = mid + 1;
        else hi = mid;
      }
      setNoteBudget(lo);
      expect([over(raw), over(written.content)]).toEqual([false, true]);
      expect(parseJournal(raw).entries).toHaveLength(1);
      expect(insertJournalEntry(raw, entry)).toEqual({ ok: false, reason: "unread" });

      setNoteBudget(1);
      const twice = "## Journal\n\n- 09:00 a\n- 10:00 b\n" + pad;
      const restored = restoreJournalEntry(twice, { source: ["- 09:00 a"], seconds: 9 * 3600 + 30 });
      expect(restored.ok && [restored.entry.line, restored.content.split("\n").slice(2, 6)]).toEqual([3, ["- 09:00 a", "- 09:00 a", "- 10:00 b", ""]]);
    });
  });
});

