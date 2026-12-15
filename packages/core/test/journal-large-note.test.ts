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

    // Named limits: the block stage cannot tell whether the heading is the journal's. The journal says so and writes
    // nothing, where the budget off would write: a definition in a quote in a list's item, and a setext heading whose
    // first line, lazy in the note, opens a list read alone and whose text holds emphasis.
    it("says it cannot read the journal, and writes nothing, where it cannot tell", () => {
      expect.hasAssertions();
      setNoteBudget(1);
      for (const raw of ["- > [journal]:\n  > /x\n\n## [Journal]\n\n- 09:00 a\n" + pad, "      x\n  -\t\n  *Journal*\n---\n\n- 09:00 a\n" + pad]) {
        expect(parseJournal(raw)).toEqual({ heading: null, entries: [], unread: true });
        expect(insertJournalEntry(raw, { time: "23:59", text: "kurz" })).toEqual({ ok: false, reason: "unread" });
        expect(removeJournalEntry(raw, { line: 6, source: ["- 09:00 a"] })).toEqual({ ok: false, reason: "unread" });
      }
    });
  });
});

