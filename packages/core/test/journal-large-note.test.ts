import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { analyzeNoteOutline, bracketsOnlyInWikiLinks, readNoteOutline } from "../src/noteSource.ts";
import { renameNoteLinks } from "../src/linkRewrite.ts";
import { insertJournalEntry, parseJournal, removeJournalEntry, replaceJournalEntry, restoreJournalEntry, setJournalEntryTask, toggleJournalTask } from "../src/journal.ts";
import { DESKTOP_NOTE_BUDGET, INLINE_PARSE_BUDGET, NOTE_BUDGET, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { rng } from "../scripts/perf/blockStageNotes.ts";
import { journalNote } from "./journalNotes.ts";
import { within } from "./helpers/timeBudget.ts";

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
  /**
   * Where the budget off and the budget give another result: `said` where the budget refuses because the journal is
   * not known (`unread`), the rest in `otherwise` — a write or a reading the budget off does not give, never allowed.
   */
  function compare(raw: string, r: number): { said: number; otherwise: string[] } {
    setNoteBudget(OFF);
    const whole = everything(raw, rng(r));
    setNoteBudget(1);
    const bounded = everything(raw, rng(r));
    let said = 0;
    const otherwise: string[] = [];
    bounded.forEach((result, i) => {
      const text = JSON.stringify(result);
      if (text === JSON.stringify(whole[i])) return;
      if (text === JSON.stringify(i === 0 ? { heading: null, entries: [], unread: true } : { ok: false, reason: "unread" })) said++;
      else otherwise.push(`#${i}: ${text.slice(0, 300)}\n off ${JSON.stringify(whole[i]).slice(0, 300)}`);
    });
    return { said, otherwise };
  }

  /**
   * Whether a note may read a heading otherwise with a definition than alone: a heading of its tree holds a `[` and a
   * `]:` stands in the note. Elsewhere the journal reads every note as with the budget off.
   */
  const definitionMayChangeAHeading = (raw: string): boolean => {
    if (!raw.includes("]:")) return false;
    setNoteBudget(OFF);
    return analyzeNoteOutline(raw).some((node) => node.type === "heading" && raw.slice(node.from, node.to).includes("["));
  };

  it("reads and writes every note as with the budget off, or says it cannot where a definition may change a heading", () => {
    expect.hasAssertions();
    const found: string[] = [];
    const saidElsewhere: string[] = [];
    let overBudget = 0;
    for (let k = 0; k < 200 && found.length < 3; k++) {
      const raw = overTheGate(rng(9000 + k));
      const { said, otherwise } = compare(raw, k);
      setNoteBudget(1);
      if (readAsTextParts(raw).ranges.some((range) => range.block)) overBudget++;
      if (otherwise.length > 0) found.push(`note ${k}: ${JSON.stringify(raw)}\n${otherwise.join("\n")}`);
      if (said > 0 && !definitionMayChangeAHeading(raw)) saidElsewhere.push(`note ${k}: ${JSON.stringify(raw)}`);
    }
    expect(found).toEqual([]);
    // Where no definition may change a heading, the journal refuses nothing the budget off writes.
    expect(saidElsewhere).toEqual([]);
    // The oracle holds the block stage's reading, not the tree's again.
    expect(overBudget).toBeGreaterThan(180);
  }, 300_000);

  it("writes where the budget off writes behind a paragraph whose definitions run across the block stage's windows", () => {
    expect.hasAssertions();
    // A paragraph cut by a window was read again from its first line alone: where that line alone stands otherwise in
    // the run of its definitions and its text, the windows read a heading the note does not have, or none where it has
    // one — and the heading ended the journal's section there (seed 609601 of the block stage search, 2026-12-26).
    // Over its budget the entry went under the heading, past `09:00`, or into the next section.
    const definitions = Array.from({ length: 1_500 }, (_, i) => `[d${i}]: T${i}.md`).join("\n");
    const title = Array.from({ length: 1_500 }, (_, i) => `q ${i}`).join("\n");
    const DAYS: Record<string, string> = {
      "a definition over two lines in front of them": `## Journal\n\n[multi\nline]: d.md\n${definitions}\n-\n\n- 09:00 later\n\n## Other\n\ntext\n`,
      "a definition and text in front of them": `## Journal\n\n- 08:00 first\n\n[a]: b\ntext\n${definitions}\n-\n\n- 09:00 later\n\n## Other\n\ntext\n`,
      // A definition whose title runs over the window's cut (F1 of the review of `blockstufe-fenster-609601`): read
      // again from the paragraph's first line, the windows read a heading, and the entry went behind the first.
      "a definition over two lines whose title runs over 1 500 lines": `## Journal\n\n- 08:00 first\n\n[multi\nline]: d.md\n"${title}"\n-\n\n- 09:00 later\n\n## Other\n\ntext\n`,
      "a destination on the next line and a title over 1 500 lines": `## Journal\n\n- 08:00 first\n\n[first]:\n  d.md\n"${title}"\n-\n\n- 09:00 later\n\n## Other\n\ntext\n`,
    };
    for (const [day, raw] of Object.entries(DAYS)) {
      setNoteBudget(OFF);
      const whole = [parseJournal(raw).entries.map((entry) => entry.source), insertJournalEntry(raw, { time: "10:00", text: "neu" })];
      setNoteBudget(1);
      expect([parseJournal(raw).entries.map((entry) => entry.source), insertJournalEntry(raw, { time: "10:00", text: "neu" })], day).toEqual(whole);
      expect(whole[1], day).toMatchObject({ ok: true });
    }
  }, 120_000);

  it("reads the text of a heading whose first line begins with U+FEFF as with the budget off", () => {
    expect.hasAssertions();
    // A heading read alone began its text with the character, which the parser took for a byte order mark and left
    // out: over the budget the journal's heading read `Journal`, with the budget off `\uFEFFJournal` (F6 of the review
    // of `blockstufe-fenster-609601`, seed 990202 of its journal oracle, note 48).
    const found: string[] = [];
    for (const heading of ["\uFEFFJournal\n===", "\uFEFFJournal [[x]]\n---", "\uFEFFJour\nnal\n==="]) {
      // Long enough that a budget can read it (`overTheGate`).
      const raw = `# Tag\n\n- 08:00 a\n\n${"Ein Absatz mit [[Link]] und etwas Text.\n\n".repeat(200)}${heading}\n\n- 09:00 first\n\ntext [[A]]\n`;
      setNoteBudget(OFF);
      const whole = [parseJournal(raw, { heading: "\uFEFFJournal" }), analyzeNoteOutline(raw).filter((node) => node.type === "heading").map((node) => node.text)];
      setNoteBudget(1);
      const over = [parseJournal(raw, { heading: "\uFEFFJournal" }), readNoteOutline(raw).nodes.filter((node) => node.type === "heading").map((node) => node.text)];
      if (JSON.stringify(over) !== JSON.stringify(whole)) found.push(`${JSON.stringify(heading)}: ${JSON.stringify(over)} against ${JSON.stringify(whole)}`);
    }
    expect(found).toEqual([]);
  });

  it("knows a heading whose first line begins with U+FEFF, and whose every `[` stands in a wiki link, in a note that may define", () => {
    expect.hasAssertions();
    // The wiki links of such a heading were looked for one place off, behind the character the parse was given a line
    // in front of, and the heading was not known where the note held a `]:` (F3 of the first review of
    // `blockstufe-definition-ueber-schnitt`: 16 of 132 notes refused, where main wrote as with the budget off).
    const found: string[] = [];
    for (const heading of ["\uFEFFJournal [[x]]\n===", "\uFEFF[[Journal]]\n===", "\uFEFFJournal [[x]]\n---"])
      for (const name of ["\uFEFFJournal x", "\uFEFFJournal", "Journal"]) {
        const raw = `# Tag\n\n- 08:00 a\n\n${"Ein Absatz mit [[Link]] und etwas Text.\n\n".repeat(200)}${heading}\n\n- 09:00 first\n\n[ref]: https://example.org\n`;
        setNoteBudget(OFF);
        const whole = [parseJournal(raw, { heading: name }), insertJournalEntry(raw, { time: "23:59", text: "kurz", heading: name })];
        setNoteBudget(1);
        const over = [parseJournal(raw, { heading: name }), insertJournalEntry(raw, { time: "23:59", text: "kurz", heading: name })];
        if (JSON.stringify(over) !== JSON.stringify(whole)) found.push(`${JSON.stringify(heading)} as ${JSON.stringify(name)}: ${JSON.stringify(over).slice(0, 160)}`);
        const own = readNoteOutline(raw).nodes.filter((node) => node.type === "heading" && (node.text ?? "").includes("Journal"));
        if (own.length !== 1 || own[0].uncertain) found.push(`${JSON.stringify(heading)}: ${JSON.stringify(own).slice(0, 160)}`);
      }
    expect(found).toEqual([]);
  });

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

    // Where the note may hold a definition (a `]:` anywhere), a heading with a `[` may read otherwise in the note than
    // alone, and which definitions the note holds the block stage does not work out: each round of review found labels
    // it matched otherwise than the parser (round one H1, a definition in a container; round two G1 to G3, escapes,
    // case folding as micromark folds, a label over lines of a quote, a label `^a b` that is no footnote's). Where such a
    // heading may name the journal, the journal says it cannot read it and writes nothing — never a second heading.
    it("says it cannot read the journal where a definition may change a heading that may name it", () => {
      expect.hasAssertions();
      const forms = [
        "> [journal]:\n> /x\n\n## [Journal]\n\n- 09:00 a\n",
        "- [journal]:\n  /x\n\n## [Journal]\n\n- 09:00 a\n",
        "## [Journal]\n\n> x\n> [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## [Journal]\n\n- 09:00 a\n\n> Zitat\n> [journal]: /x\n",
        "## [Journal]\n\n[^a]: [journal]: /x\n\n## Journal\n\n- 09:00 a\n",
        "## Journal [^1]\n\n- 09:00 a\n\n[^1]: Fußnote\n",
        "## [^1] Journal\n\n- 09:00 a\n\n- [^1]: Fußnote\n",
        "## Journal [^1]\n\n- 09:00 a\n\n```\n[^1]: Code\n```\n",
        "> [journal]:\n>\t/x\n\n## [Journal]\n\n- 09:00 a\n",
        // Round two: G1 (a label as micromark folds and decodes it), G2 (a label over two lines of a quote), G3 (`^a b`
        // is a reference's label, no footnote's).
        "## [Journal][ss]\n\n- 09:00 a\n\n[ß]: /x\n",
        "## [Journal][a\\*b]\n\n- 09:00 a\n\n[a\\*b]: /x\n",
        "## [Journal][a&amp;b]\n\n- 09:00 a\n\n[a&amp;b]: /x\n",
        "## [Journal][jour\\]nal]\n\n- 09:00 a\n\n[jour\\]nal]: /x\n",
        "## [Journal][jour nal]\n\n- 09:00 a\n\n> [jour\n> nal]: /x\n",
        "## [Journal][^a b]\n\n- 09:00 a\n\n[^a b]: /x\n",
        // Letters beyond the journal's: the heading is not the journal alone, and may be with a definition.
        "## [Journal][j]\n\n- 09:00 a\n\n[j]: /x\n",
      ];
      for (const form of forms) {
        const raw = form + pad;
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        expect([form, parseJournal(raw)]).toEqual([form, { heading: null, entries: [], unread: true }]);
        expect([form, insertJournalEntry(raw, { time: "23:59", text: "kurz" })]).toEqual([form, { ok: false, reason: "unread" }]);
        // The budget off writes there: what is refused is a write, never a reading of no journal.
        setNoteBudget(OFF);
        expect([form, insertJournalEntry(raw, { time: "23:59", text: "kurz" }).ok]).toEqual([form, true]);
      }
      // By the heading's lines as written, not by its reading alone: with `[x]` defined, `[Log][x](1)` reads `Log(1)` —
      // letters the heading alone (`[Log]x`) does not read.
      const log = "## [Log][x](1)\n\n- 09:00 a\n\n[x]: /u\n" + pad;
      setNoteBudget(OFF);
      expect(parseJournal(log, { heading: "Log(1)" }).entries).toHaveLength(1);
      setNoteBudget(1);
      expect(parseJournal(log, { heading: "Log(1)" })).toEqual({ heading: null, entries: [], unread: true });
      expect(insertJournalEntry(log, { time: "23:59", text: "kurz", heading: "Log(1)" })).toEqual({ ok: false, reason: "unread" });
    });

    it("may name the journal by every heading the comparison of headings takes, a heading of its own too", () => {
      expect.hasAssertions();
      // [heading of the journal, note]: with the budget off the journal is read under the first heading, which reads
      // as the journal only with its definition; over the budget it is refused.
      const cases: [string, string][] = [
        // Case, blanks and the heading's edges, as `sameHeading` folds them.
        ["Journal", "##   [JOUR][j]nal   \n\n- 09:00 a\n\n[j]: /u\n"],
        ["  journal ", "## [Journal][j]\n\n- 09:00 a\n\n[j]: /u\n"],
        // A final sigma: lower case of a whole text writes `Σ` in front of `[` as `ς`, of `ΑΣx` as `σ`.
        ["ΑΣx", "## ΑΣ[x][y]\n\n- 09:00 a\n\n[y]: /u\n"],
        // A mark behind a link joins the link's last letter only in the reading.
        ["\u00e9", "## [e][y]\u0301\n\n- 09:00 a\n\n[y]: /u\n"],
        // A name of the setting that ends in a final sigma: `ς` folds as `σ`, as the heading's `Σ` alone does (F4).
        ["\u03b1\u03c2", "## [\u0391\u03a3][y]\n\n- 09:00 a\n\n[y]: /u\n"],
        // Headings of their own: short, with characters besides letters, with a `[` of their own.
        ["Log", "## [Log][x]\n\n- 09:00 a\n\n[x]: /u\n"],
        ["Tagebuch & Notizen", "## [Tagebuch][t] & Notizen\n\n- 09:00 a\n\n[t]: /u\n"],
        ["[Log]", "## \\[[Log][x]\\]\n\n- 09:00 a\n\n[x]: /u\n"],
        // A setext heading: the `[` stands in its first line; the `]:` far from it, in a block of code.
        ["Journal", "[Jour][n]nal\n===\n\n- 09:00 a\n\n```\n[n]: /u\n```\n\n[n]: /u\n"],
      ];
      for (const [heading, form] of cases) {
        const raw = form + pad;
        setNoteBudget(OFF);
        expect([form, parseJournal(raw, { heading }).entries.map((entry) => entry.text)]).toEqual([form, ["a"]]);
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        expect([form, parseJournal(raw, { heading })]).toEqual([form, { heading: null, entries: [], unread: true }]);
        expect([form, insertJournalEntry(raw, { time: "23:59", text: "kurz", heading })]).toEqual([form, { ok: false, reason: "unread" }]);
      }
    });

    it("reads a heading with a `[` where no `]:` of the note may end a label, or its every `[` stands in a wiki link", () => {
      expect.hasAssertions();
      // F1 of the third review of journal-eintrag-sehr-gross: the rule refused every heading with a `[` in a note with
      // any `]:`, a wiki link followed by a colon too, where the heading reads the same whatever the note defines.
      const read: string[] = [
        // `]]:` defines nothing: a label ends at its first `]` and holds no other (`mayEndADefinitionLabel`).
        "## [Journal] notes\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n- [[Plan]]: done\n",
        "## [Journal] notes\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\nsee [[Plan]]:\n",
        "## [Journal] notes\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n\\\\]]: x\n",
        // A heading whose every `[` stands in a wiki link reads alone as in the note, whatever the note defines.
        "## [[Journal]]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
        "## [[Jour]]nal [[x]]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[jour]: /u\n[x]: /u\n",
        "## ![[Journal]]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
        "Journal [[a]]\n===\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[a]: /u\n",
        // Behind a `---` that nothing closes, read alone behind one of its own: the wiki link's places are the heading's
        // once that lead is taken off (review of journal-verweigerung-enger, T3).
        "---\n## [[Journal]]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
      ];
      const refused: string[] = [
        // Behind an odd number of backslashes the first `]` is the label's, and `]:` may end it.
        "## [Journal] notes\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[a\\]]: /u\n",
        // A `[` outside a wiki link may open a label a definition makes a link.
        "## [[Jour]][x]nal\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[x]: /u\n",
        "## \\[[Journal]]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
        "## [[Journal\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[jour]: /u\n",
        // Every `]:` of the note is weighed, not its first only: a `]]:` in front of a definition defines nothing, the
        // definition behind it does (review of journal-verweigerung-enger, T1).
        "[[x]]: y\n\n## [Journal]\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
        // Only a wiki link holds a `[` safe: one in an emphasis still opens a label (T2).
        "## *[Journal]*\n\n- 08:00 x\n\n## Journal\n\n- 09:00 a\n\n[journal]: /u\n",
      ];
      for (const form of [...read, ...refused]) {
        const raw = form + pad;
        setNoteBudget(OFF);
        const wanted = [parseJournal(raw), insertJournalEntry(raw, { time: "23:59", text: "kurz" })];
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        const got = [parseJournal(raw), insertJournalEntry(raw, { time: "23:59", text: "kurz" })];
        if (read.includes(form)) expect([form, got]).toEqual([form, wanted]);
        else expect([form, got]).toEqual([form, [{ heading: null, entries: [], unread: true }, { ok: false, reason: "unread" }]]);
      }
    });

    it("weighs any `]:` of the note, in a block of code or a comment too, and a setext heading by all its lines", () => {
      expect.hasAssertions();
      const forms = [
        "## [Journal][j]\n\n- 09:00 a\n\n```\n[j]: /u\n```\n",
        "## [Journal][j]\n\n- 09:00 a\n\n<!-- [j]: /u -->\n",
        "## [Journal][j]\n\n- 09:00 a\n\n    [j]: /u\n",
        // Not a definition (`y z` is no title): the line and `Journal` are one setext heading, which is not the journal.
        "[foo]: /x y z\nJournal\n===\n\n- 09:00 a\n\n[foo]: /x\n",
        // A definition in front of a setext heading `Journal`.
        "[foo]: /x \"y\"\nJournal\n===\n\n- 09:00 a\n",
      ];
      for (const form of forms) {
        const raw = form + pad;
        setNoteBudget(OFF);
        const wanted = [parseJournal(raw), insertJournalEntry(raw, { time: "23:59", text: "kurz" })];
        setNoteBudget(1);
        const got = [parseJournal(raw), insertJournalEntry(raw, { time: "23:59", text: "kurz" })];
        expect([form, got]).toEqual([form, [{ heading: null, entries: [], unread: true }, { ok: false, reason: "unread" }]]);
        expect([form, wanted[1]]).toEqual([form, expect.objectContaining({ ok: true })]);
      }
    });

    it("reads a note as the note does where no heading holds a `[` or no `]:` stands in it", () => {
      expect.hasAssertions();
      const forms = [
        "## [Journal]\n\n- 09:00 a\n\n## Journal\n\n- 10:00 b\n",
        "## Journal\n\n- 09:00 a\n\n[journal]: /x\n\n> [^1]: Fußnote\n",
        "## Termine [^1]\n\nText\n\n## Journal\n\n- 09:00 a\n\n[^1]: Fußnote\n",
        // A heading of inline syntax without a `[` reads alone as in the note, whatever the note defines.
        "## *Journal*\n\n- 09:00 a\n\n[^1]: Fußnote\n\n[journal]: /x\n",
        // An entry that ends in a footnote's definition with nothing in it ends with its label, as in the note (oracle of
        // round two, seed 25638 of the container generator).
        "## Journal\n\n* 08:15 c\n\n  - x\n    [^1]: \n/x\n\n- 08:15 b\n",
        "## Journal\n\n- 08:15 c\n  [^1]:\n\nx\n",
        "## Journal\n\n- 08:15 c\n  > [^1]:\n- 09:00 b\n",
        "## Journal\n\n> - 08:15 c\n>   [^1]: [^2]:\n- 09:00 b\n",
        // An item's content four blanks behind its marker: the next marker three blanks in begins the next item.
        "## Journal\n\n-    09:00 a\n   - 10:00 b\n",
        "## Journal\n\n\t- 09:00 tab\n- 10:00 b\n",
      ];
      for (const form of forms) {
        const raw = form + pad;
        setNoteBudget(OFF);
        const whole = everything(raw, rng(1));
        setNoteBudget(1);
        expect(readAsTextParts(raw).ranges.some((range) => range.block)).toBe(true);
        expect([form, everything(raw, rng(1))]).toEqual([form, whole]);
        expect([form, parseJournal(raw).unread]).toEqual([form, undefined]);
      }
    });

    // Round two, G4: a line behind an entry's last leaf holds a container's syntax; one in another form than a quote's
    // markers or a footnote's empty definition with a plain label (`[^1\]]:`, a label with a no-break space, a label
    // longer than the plain form's 500 characters) is not known, and where the entry ends is not either.
    it("says it cannot read the journal where an entry ends in a line of containers it does not know", () => {
      expect.hasAssertions();
      setNoteBudget(1);
      for (const form of ["## Journal\n\n- 08:15 c\n  [^1\\]]:\n- 09:00 d\n", "## Journal\n\n- 08:15 c\n  [^a\u00a0b]:\n- 09:00 d\n", "## Journal\n\n- 08:15 c\n  [^a\\b]:\n", `## Journal\n\n- 08:15 c\n  [^${"a".repeat(600)}]:\n- 09:00 d\n`]) {
        const raw = form + pad;
        expect([form, parseJournal(raw)]).toEqual([form, { heading: null, entries: [], unread: true }]);
        expect([form, removeJournalEntry(raw, { line: 2, source: ["- 08:15 c"] })]).toEqual([form, { ok: false, reason: "unread" }]);
      }
    });

    // The forms of round two's review (`fixtures/journal-review-forms.json`: the classes of H1, G1 to G4, F1 and the
    // notes of its oracle), behind and in front of prose: every read and write as with the budget off, or refused
    // because the journal is not known — never written otherwise, never read otherwise without saying so.
    it("never writes otherwise than the budget off over the review's forms", () => {
      expect.hasAssertions();
      const forms = JSON.parse(readFileSync(new URL("./fixtures/journal-review-forms.json", import.meta.url), "utf8")) as Record<string, string>;
      const prose = "Ein Satz mit einigen Worten, wie man ihn schreibt.\n\n".repeat(200);
      const otherwise: string[] = [];
      for (const [name, form] of Object.entries(forms)) {
        for (const raw of [form + "\n\n" + prose, prose + form]) {
          setNoteBudget(OFF);
          const whole = everything(raw, rng(5));
          setNoteBudget(1);
          const bounded = everything(raw, rng(5));
          bounded.forEach((result, i) => {
            if (JSON.stringify(result) === JSON.stringify(whole[i])) return;
            const said = i === 0 ? JSON.stringify(result) === JSON.stringify({ heading: null, entries: [], unread: true }) : JSON.stringify(result) === JSON.stringify({ ok: false, reason: "unread" });
            if (!said) otherwise.push(`${name} #${i}: ${JSON.stringify(result).slice(0, 200)} / off ${JSON.stringify(whole[i]).slice(0, 200)}`);
          });
        }
      }
      expect(otherwise).toEqual([]);
    }, 300_000);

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

  describe("a paragraph the block stage cannot read on through", () => {
    // H1 of the first review of `blockstufe-definition-ueber-schnitt`: where the block stage gave up at a long paragraph
    // that begins with `[`, the budget read the note's rest as text but as no block read as text, and the outline was
    // the tree's: without the headings behind the paragraph and without `unreadFrom`. The journal took its section for
    // one that ran to the note's end and wrote a new entry there, behind another heading, and where the paragraph stood
    // in front of the journal it showed the day empty; neither said anything. Each consumer now writes what it writes
    // with the budget off, or nothing and says so.
    const rep = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
    const prose = (i: number) => `line ${i} of a hard wrapped paragraph with a dozen words or so in it`;
    const SHAPES: Record<string, (n: number) => string> = {
      "lines of a log": (n) => rep(n, (i) => `[INFO]: request ${i} served in ${i % 97} ms`),
      "prose behind a definition with an open title": (n) => `[a]: b "an open quote\n${rep(n, prose)}`,
      "prose behind a link whose text wraps": (n) => `[a link whose text\nwraps](https://example.org) and then\n${rep(n, prose)}`,
    };
    const FRAMES: Record<string, (p: string) => string> = {
      "in the journal": (p) => `# Tag\n\n## Journal\n\n- 08:00 first [[Old]]\n\n${p}\n\n- 09:00 later [[Old]]\n\n## Other\n\ntext [[Old]]\n`,
      "in front of the journal": (p) => `# Tag\n\n${p}\n\n## Journal\n\n- 08:00 first [[Old]]\n- 09:00 later [[Old]]\n\n## Other\n\ntext [[Old]]\n`,
      "in front of the journal, the note's last section": (p) => `# Tag\n\n## Notes\n\n${p}\n\n## Journal\n\n- 08:00 first [[Old]]\n- 09:00 later [[Old]]\n`,
    };
    // [shape, lines at the shell's budget, whether the stage reads it to its end]: the lines of a log are proven text on
    // their own lines (F1 of the review) and read on; the two others hold what no window proves.
    const check = (budget: number, cases: [string, number, boolean][]) => {
      const found: string[] = [];
      for (const [shape, lines, readsOn] of cases)
        for (const [frame, make] of Object.entries(FRAMES)) {
          const raw = make(SHAPES[shape](lines));
          setNoteBudget(budget);
          const journal = parseJournal(raw);
          const insert = insertJournalEntry(raw, { time: "10:00", text: "neu" });
          const rename = renameNoteLinks(raw, new Map([["Old", "New"]]));
          const got = { unread: journal.unread ?? false, entries: journal.entries.map((entry) => entry.text), insert: insert.ok ? insert.content : insert.reason };
          const want = readsOn
            ? { unread: false, entries: ["first [[Old]]", "later [[Old]]"], insert: raw.replace("- 09:00 later [[Old]]\n", "- 09:00 later [[Old]]\n- 10:00 neu\n") }
            : { unread: true, entries: [], insert: "unread" };
          if (JSON.stringify(got) !== JSON.stringify(want)) found.push(`${shape}, ${frame}: ${JSON.stringify(got).slice(0, 200)}`);
          // A rename writes a link as with the budget off, or leaves it and counts it: never otherwise.
          const links = raw.split("[[Old]]").length - 1;
          if (rename.content.replaceAll("[[New]]", "[[Old]]") !== raw || rename.renamed + rename.unplaced !== links || (readsOn && rename.renamed !== links)) found.push(`${shape}, ${frame}: renamed ${rename.renamed}, unplaced ${rename.unplaced}`);
        }
      return found;
    };

    it("writes an entry where it writes it with the budget off, or writes none and says so, on the phone", () => {
      expect.hasAssertions();
      expect(check(NOTE_BUDGET, [["lines of a log", 20_000, true], ["prose behind a definition with an open title", 10_000, false], ["prose behind a link whose text wraps", 10_000, false]])).toEqual([]);
    }, 120_000);

    it("writes an entry where it writes it with the budget off, or writes none and says so, on the desktop", () => {
      expect.hasAssertions();
      expect(check(DESKTOP_NOTE_BUDGET, [["lines of a log", 80_000, true], ["prose behind a definition with an open title", 37_000, false], ["prose behind a link whose text wraps", 37_000, false]])).toEqual([]);
    }, 300_000);

    it("reads the outline of such a note as far as the block stage read it, and says where it stopped", () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const raw = FRAMES["in the journal"](SHAPES["prose behind a definition with an open title"](10_000));
      const outline = readNoteOutline(raw);
      const stop = raw.indexOf("[a]: b");
      expect(outline.unreadFrom).toBe(stop);
      expect(outline.nodes.filter((node) => node.type === "heading").map((node) => node.text)).toEqual(["Tag", "Journal"]);
      expect(outline.nodes.every((node) => node.to <= stop)).toBe(true);
    }, 120_000);
  });

  describe("whether every `[` of a heading stands in a wiki link", () => {
    type Heading = Parameters<typeof bracketsOnlyInWikiLinks>[1];
    // A heading's tree with a wiki link at each `[[…]]` of `source`, in the order given (`order`), placed `lead` on.
    const headingOf = (source: string, lead = 0, order = (links: Heading[]) => links): Heading => {
      const links: Heading[] = [];
      for (const match of source.matchAll(/\[\[[^\]]*\]\]/g)) {
        links.push({ type: "wikiLink", position: { start: { offset: match.index + lead }, end: { offset: match.index + match[0].length + lead } } });
      }
      return { type: "heading", children: order(links) };
    };

    it("finds each `[` its link, or none, wherever the links stand in the tree", () => {
      expect.hasAssertions();
      const cases: [string, boolean][] = [
        ["[[a]]", true],
        ["[[a]] b [[c]]", true],
        ["[x] [[a]]", false],
        ["[[a]] [x] [[b]]", false],
        ["[[a]] [x]", false],
        ["[[a]][x]", false],
        ["x [[a]]", true],
      ];
      for (const [source, only] of cases) {
        expect([source, bracketsOnlyInWikiLinks(source, headingOf(source), 0)]).toEqual([source, only]);
        expect([source, bracketsOnlyInWikiLinks(source, headingOf(source, 5), 5)]).toEqual([source, only]);
        expect([source, bracketsOnlyInWikiLinks(source, headingOf(source, 0, (links) => links.reverse()), 0)]).toEqual([source, only]);
      }
    });

    it("is linear in the wiki links of a heading", () => {
      expect.hasAssertions();
      // T4 of the first review of journal-verweigerung-enger: a search through every link for each `[` took a time that
      // grew with the square of a heading's links — 60 000 of them took seconds; one pass takes milliseconds.
      const source = "[[a]] ".repeat(60_000);
      const heading = headingOf(source);
      // The search through every link took 19.6 s here, far beyond the budget on any core (`within` grows it at most 16 times).
      expect(within(500, () => bracketsOnlyInWikiLinks(source, heading, 0))).toBe(true);
    });
  });
});
