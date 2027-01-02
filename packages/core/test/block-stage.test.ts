import { spawnSync } from "node:child_process";
import { preprocess } from "micromark";
import { describe, expect, it } from "vitest";
import { definitionFailsOnItsLine, LINE_BLOCK_START, LINE_PIECE_START, LINE_TOP_BEGINS, lineStartsOf, readNoteBlocks, sameLine, type LineState } from "../src/blockStage.ts";
import { parserFor } from "../src/blockStageParsers.ts";
import { mixedNote, NOTE, READER, rng, windowsAgainstWhole } from "../scripts/perf/blockStageNotes.ts";
import { parseMarkdownTree } from "../src/markdown-parser.ts";
import { forgetScans, NOTE_BUDGET, overBudgetInlineRanges, setNoteBudget } from "../src/inlineParseBudget.ts";
import { NOTE_FORMS } from "../scripts/perf/note-budget.ts";
import { noteOf } from "../scripts/perf/noteJudge.ts";
import { shapeTable } from "../scripts/perf/table-budget.ts";
import { sweep } from "./sweep.ts";

/**
 * The block stage reads a note in windows, which it cuts and opens again by
 * rules of its own (`blockStage.ts`). Those rules are the one thing there that
 * is not the parser: each is held to the note read in one window. For random
 * notes — every block of the budget's tests and of the review's comparison,
 * in containers drawn freely one into the other (a quote in an item in a
 * quote, a footnote with a list, fences and HTML at every depth, tabs, lazy
 * lines anywhere; `blockStageNotes.ts`) — the windows give the same leaves,
 * the same item starts and the same facts of every line as the whole note.
 * The windows are kept to a few lines, so that each note is cut hundreds of
 * times, and to the product's on the forms of the budget's calibration. The
 * performance workflow searches on with a new seed each run
 * (`block-stage-search.ts`).
 */

describe("the block stage: windows against the note read whole", () => {
  for (const lines of [2, 3, 5, 8]) {
    it(`gives the leaves and line facts of the whole note, in windows of ${lines} lines`, () => {
      expect.hasAssertions();
      const r = rng(4242 + lines);
      const found: string[] = [];
      for (let k = 0; k < 150; k++) {
        const text = mixedNote(r);
        const diff = windowsAgainstWhole(text, r() < 0.25 ? READER : NOTE, { lines, cost: Number.POSITIVE_INFINITY });
        if (diff) found.push(`note ${k}: ${diff}`);
      }
      expect(found.slice(0, 3)).toEqual([]);
    }, 300_000);
  }

  // The structures no window holds, which `main` reads no further either: a single line of hundreds of kilobytes, a
  // paragraph whose every line is lazy across dozens of quote levels (`blockStage.ts`, and the review's answer to the
  // draft of 29.11.).
  const NAMED = new Set(["quotedepth", "sentences", "xwords"]);
  /** A form's note of 2 500 units, or as many as stay under 1.5 MB: read in one window, a note of dense tables holds gigabytes. */
  const sized = (make: (n: number) => string): string => {
    let n = 2_500;
    let text = `---\ntitle: T\n---\n\n# Title\n\n${make(n)}\n`;
    while (text.length > 1_500_000 && n > 10) text = `---\ntitle: T\n---\n\n# Title\n\n${make((n = Math.floor(n / 2)))}\n`;
    return text;
  };

  sweep("gives them in the product's windows, on the forms of the budget's calibration, and reads every form to its end", () => {
    expect.hasAssertions();
    const found: string[] = [];
    // The product's windows, and windows held to a twentieth of what they may hold: replays then run through many
    // windows of a list item, a footnote and a quote, and a rule that loses what it opened ends the reading early.
    for (const cost of [undefined, 1_600_000]) {
      for (const [form, make] of Object.entries(NOTE_FORMS)) {
        const text = sized(make);
        const diff = windowsAgainstWhole(text, NOTE, { cost, mayEnd: NAMED.has(form) });
        if (diff) found.push(`${form} (${cost ?? "product"}): ${diff}`);
      }
    }
    expect(found).toEqual([]);
  }, 900_000);

  sweep("reads a line of thousands of words as written, whatever it stands in and however it begins", () => {
    expect.hasAssertions();
    // Under a bound the stage reads the blanks of such a line as `x` (`quietFrom`); the note read in one window without
    // a bound reads them as written. Every start a block hangs on, in every container, and the lines around it.
    const words = (n: number) => Array.from({ length: n }, (_, i) => (i % 97 === 0 ? "[[A]]" : i % 89 === 0 ? "a|b" : "word")).join(" ");
    const long = words(2_500);
    const starts = ["", "- ", "* ", "1. ", "12) ", "- [ ] ", "> ", "> > ", "> - ", "- > ", "    ", "  ", "\t", "# ", "### ", "###### ", "> ###### ", "#nospace ", "```js ", "~~~ ", "| ", "a | ", "|x| ", "*em* ", "**", "_ _ ", "- - ", "= ", "-- x ", "1.x ", "-x ", "\\[ ", "& ", "<", "<div ", "[^1]: ", "[d]: ", "[[A]] "];
    const after = ["", "  ", "\t", " |", " ---", " ```", " -->", " </pre>", " ?>", " ]]>"];
    const around = ["para [[A]]", "- item", "> quote", "```", "| a | b |\n|---|---|", "<!--", "<pre>", "    code", "", "---", "===", "|---|---|", "1. one\n   ```"];
    const r = rng(2525);
    const found: string[] = [];
    for (let k = 0; k < 400; k++) {
      const pick = <T,>(list: readonly T[]) => list[Math.floor(r() * list.length)];
      // Lines a block hangs on as a whole: a thematic break and a delimiter row of thousands, an open tag of thousands of
      // attributes, a header row whose last cell ends in blanks.
      const specials = [`${"_ ".repeat(2_500)}`, `| ${"h | ".repeat(2_500)}\n| ${"--- | ".repeat(2_500)}`, `<x${' a="1"'.repeat(2_500)}>`, `| ${long} |   \n|---|`, `> | ${long} |  \n> |---|`];
      const line = r() < 0.25 ? pick(specials) : `${pick(starts)}${long}${pick(after)}`;
      const text = `# T\n\n${pick(around)}\n${r() < 0.5 ? "\n" : ""}${line}\n${r() < 0.5 ? "\n" : ""}${pick(around)}\n${pick(around)}\n\n${mixedNote(r)}\n`;
      const diff = windowsAgainstWhole(text, r() < 0.25 ? READER : NOTE, { lines: 3 + Math.floor(r() * 6), cost: 32_000_000 });
      if (diff) found.push(`note ${k}: ${JSON.stringify(text.slice(0, 120))}: ${diff}`);
    }
    expect(found.slice(0, 3)).toEqual([]);
  }, 600_000);

  it("takes a line that opens a quote while a paragraph is open for interrupting, where containers end within the line before", () => {
    expect.hasAssertions();
    // The performance workflow's search (seed 485553, note 900): `> 4.` ends the items and quotes of `> * 1. > 1.`
    // within its own line, and the line behind it goes on with every container of `> 4.` and opens a quote while its
    // paragraph is open — the parser reads `5. item` there as text. Those containers were taken to end on the line
    // behind, which then counted as not interrupting, and a cut there was replayed behind a blank line, as a list.
    const note = "# T\n\n1. > * 1. > 1. item\n   >      > 2. item\n   >      > 3. item\n     > 4. item\n" + Array.from({ length: 5 }, (_, i) => `   >      > ${i + 5}. item`).join("\n") + "\n\nafter\n";
    const found: string[] = [];
    for (const reading of [NOTE, READER]) for (const lines of [2, 3, 5, 8, 13]) {
      const diff = windowsAgainstWhole(note, reading, { lines, cost: Number.POSITIVE_INFINITY });
      if (diff) found.push(`windows of ${lines}: ${diff}`);
    }
    expect(found).toEqual([]);
  });

  it("keeps the setext heading around a paragraph of definitions that a window carries on", () => {
    expect.hasAssertions();
    // The performance workflow's search (seed 596478, note 5118): a paragraph of definitions cut in a window, its
    // underline in the next. That window reads a paragraph and the setext heading around it, both from the replay's
    // start; only the paragraph was kept, and the heading was lost.
    const found: string[] = [];
    for (const text of ["a\n\n[x][d0]\n\n[d0]: T0.md\n[d1]: T1.md\n[d2]: T2.md\n[d3]: T3.md\nHeading\n---", "a\n\n[d0]: T0.md\n[d1]: T1.md\n[d2]: T2.md\nHeading\n===\n\nb\n", "> x\n>\n> one\n> two\n> three\n> four\n> ---\n"]) {
      for (const lines of [2, 3, 4, 5]) {
        const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
        if (diff) found.push(`${JSON.stringify(text.slice(0, 20))}, windows of ${lines}: ${diff}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("cuts at no line that begins with U+FEFF", () => {
    expect.hasAssertions();
    // A byte order mark inside a note is a character of its line; read from there, the parser takes it for a mark and
    // drops it, and `  - | a |` is an item there and text in the note (the search of the windows, 2026-11-30).
    const notes = [
      "# T\n\n1. one\n   ```js\n   x\n   ```\n\n\uFEFF  - | a | b |\n    |---|---|\n    | p0 | c |\n    | p1 | d |\n\nafter\n",
      "para [[A]]\n- item\n\n\uFEFF-\t1. > [d]:\n   > <x.md>\n\t   >\n\t   > [t][d] [[A]]\n\n\nTerm\n",
      "a\n\n\uFEFF  - x\n    - y\n    - z\n\nb\n",
      "a\n\n\uFEFF> q\n> r\n> s\n\nb\n",
    ];
    const found: string[] = [];
    for (const text of notes) for (const reading of [NOTE, READER]) for (const lines of [2, 3, 4, 5]) {
      const diff = windowsAgainstWhole(text, reading, { lines, cost: Number.POSITIVE_INFINITY });
      if (diff) found.push(`${JSON.stringify(text.slice(0, 16))}, windows of ${lines}: ${diff}`);
    }
    expect(found).toEqual([]);
  });

  it("opens an item begun on an empty line again as empty", () => {
    expect.hasAssertions();
    // Its content on the next lines, at the column its marker sets: opened again with a word behind the marker, the
    // item's column is another, and every cut behind it was turned down.
    const lines = (prefix: string) => Array.from({ length: 12 }, (_, i) => `${prefix}line ${i} [[A]]`).join("\n");
    const notes = [`# T\n\n-   \n${lines("  ")}\n\nafter`, `# T\n\n1.  \t\n${lines("   ")}\n\nafter`, `# T\n\n-\n${lines("  ")}\n\nafter`, `# T\n\n1.\n${lines("   ")}\n\nafter`, `# T\n\n> -\n${lines(">   ")}\n\nafter`, `# T\n\n- a\n-\n${lines("  ")}\n- b\n\nafter`, `# T\n\n-\n\n${lines("  ")}\n\nafter`];
    const found: string[] = [];
    for (const text of notes) for (const lines of [2, 3, 4, 5]) {
      const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
      if (diff) found.push(`${JSON.stringify(text.slice(5, 20))}, windows of ${lines}: ${diff}`);
    }
    expect(found).toEqual([]);
  });

  it("reads a table six items and quotes deep to its end, in the product's windows", () => {
    expect.hasAssertions();
    // The table budget's hunt of seed 956860: a note of one table whose header line opens its items and quotes in turn
    // (`> - > - > - | h |`). Its quotes counted to the first list marker only, no line of it was cut, and the window
    // reached its bound: the whole note was read as written.
    for (const [name, rows] of [["gen:956860:11", 961], ["gen:956860:30", 58], ["gen:956860:100", 1796]] as const) {
      const text = shapeTable(name, rows);
      expect(readNoteBlocks(text, lineStartsOf(text), NOTE, {}).readTo, name).toBe(text.length);
      expect(windowsAgainstWhole(text, NOTE, {}), name).toBeNull();
    }
  }, 300_000);

  it("never throws where a replay its check let through reads otherwise in the next window, and reads the note as read whole", () => {
    expect.hasAssertions();
    // The review of 2026-12-01 (S-3): definitions with their titles on the next lines, a setext heading under them, at
    // the end of a window behind a long stretch without a place to cut. The check read the replay up to the end of the
    // window it cut; the next window read further, the replay read otherwise there, and the stage threw — every reader
    // of the note, and the index's whole pass. The window that cut is read again without the cut.
    const unit = (k: number) => `[d${k}]: <D ${k}.md> "t"\n  E${k}.md\n  'title'\nUse [ref][d${k}] and [e${k}] [[L${k}]]\nSetext ${k + 1} [[L${k + 1}]]\n  ---`;
    const leaves = (blocks: { leaves: Int32Array; count: number }) => Array.from(blocks.leaves.subarray(0, 3 * blocks.count)).join(",");
    const notes: string[] = [];
    for (const reps of [1, 3]) for (let pad = 960; pad <= 1010; pad++) for (const sep of ["\n", "\n\n"]) {
      notes.push(`${Array.from({ length: pad }, (_, i) => `pad ${i}`).join("\n")}\n\n${Array.from({ length: reps }, (_, k) => unit(44574 + 2 * k)).join(sep)}\n\nend [[Last]]\n\n| a | b |\n|---|---|\n| 1 | [[InTable]] |\n`);
    }
    for (let pad = 1; pad <= 40; pad += 3) {
      const heavy = Array.from({ length: pad }, (_, i) => `p${i} ${"word ".repeat(2_000)}`).join("\n\n");
      notes.push(`${heavy}\n\n${unit(44574)}\n\n${heavy}\n`);
    }
    const found: string[] = [];
    for (const text of notes) {
      const starts = lineStartsOf(text);
      const whole = readNoteBlocks(text, starts, NOTE, { lines: starts.length + 1, cost: Number.POSITIVE_INFINITY });
      try {
        const read = readNoteBlocks(text, starts, NOTE, {});
        if (read.readTo !== text.length || leaves(read) !== leaves(whole)) found.push(`${text.length}: read to ${read.readTo}, leaves ${leaves(read) === leaves(whole) ? "same" : "differ"}`);
      } catch (error) {
        found.push(`${text.length}: threw ${(error as Error).message}`);
      }
    }
    expect(notes.length).toBe(218);
    expect(found).toEqual([]);
  }, 300_000);

  it("reads on behind a pasted picture of megabytes, in a paragraph, an item, a quote and the properties", () => {
    expect.hasAssertions();
    // The review of 2026-12-01 (S-2): a line without a blank cost 64 bytes a character; a picture of 0.5 MB filled a
    // window alone, the window found no cut and could not grow, and the rest of the note was not read — on top of the
    // note, its properties with it. `main` reads such a picture of 58 MB under 128 MB. A character costs what the stage
    // holds for it, and a window without a cut grows up to what a reading of the note may hold.
    const picture = (n: number) => `![](data:image/png;base64,${"iVBORw0KGgoAAAANSUhEUgAA".repeat(Math.ceil(n / 24)).slice(0, n)})`;
    const diary = Array.from({ length: 300 }, (_, i) => `Day ${i}: met [[Person ${i % 40}]] about #day${i % 7}.`).join("\n\n");
    const found: string[] = [];
    for (const size of [600_000, 1_500_000, 4_000_000]) {
      const notes = {
        paragraph: `# T\n\n${diary}\n\n${picture(size)}\n\n${diary}\n`,
        item: `# T\n\n${diary}\n\n- ${picture(size)}\n- after [[A]]\n\n${diary}\n`,
        quote: `# T\n\n${diary}\n\n> ${picture(size)}\n> after [[A]]\n\n${diary}\n`,
        "under the properties": `---\ntitle: Trip\ntags: [travel]\n---\n${picture(size)}\n\n${diary}\n`,
        "a property": `---\ntitle: Trip\ncover: "data:image/png;base64,${"A".repeat(size)}"\n---\n\n${diary}\n`,
      };
      for (const [where, text] of Object.entries(notes)) {
        // Each window that meets the picture reads on behind it and cuts there: no window reads it again and grows.
        const stats = { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
        const read = readNoteBlocks(text, lineStartsOf(text), NOTE, { stats });
        if (read.readTo !== text.length) found.push(`${where}, ${size}: read to ${read.readTo} of ${text.length}`);
        if (stats.regrows > 0) found.push(`${where}, ${size}: ${stats.regrows} windows grew around the picture`);
        const diff = windowsAgainstWhole(text, NOTE, {});
        if (diff) found.push(`${where}, ${size}: ${diff.slice(0, 200)}`);
      }
    }
    expect(found).toEqual([]);
  }, 300_000);

  it("ends the reading in front of a table's header row of more cells than a reading holds, a named limit", () => {
    expect.hasAssertions();
    // The table parser makes a token of every cell of a line it asks to be a header row: a row of `a|` of 0.36 MB ran
    // one window out of 128 MB (2026-12-01). Its pipes weigh as words; the reading ends in front of such a row, and the
    // note says the rest is not read. (The note's parse with the note's budget off reads such a row as text up to
    // 25 MB: a limit of the block stage, named in `Note_Budget_Readings.md`.)
    const text = `# T\n\npara [[A]]\n\n|${"a|".repeat(250_000)}\n|---|\n\nafter [[B]]\n`;
    const read = readNoteBlocks(text, lineStartsOf(text), NOTE, {});
    const row = text.indexOf("|a|");
    expect(read.readTo).toBeGreaterThan(text.indexOf("para [[A]]"));
    expect(read.readTo).toBeLessThanOrEqual(row);
  });

  it("reads on behind a line that a reading holds alone and a window of the product's does not", () => {
    expect.hasAssertions();
    // A line of 232 KB of words between short paragraphs and lists (the performance workflow's note `gen:936455:27`):
    // a window that began on it held that line alone, had no line to be cut at, and the reading ended in front of it —
    // the rest of the note one part, read as text.
    for (const words of ["x ".repeat(116_000)]) for (const around of ["para [[A]]", "[[[[[[[[", "- item [[B]]\n  - [x] done", "> quote [[C]]"]) {
      const text = `# T\n\n${around}\n\n${words}\n\n${around}\n\n${around}\n\n${words}\n${around}\n\nlast [[D]]\n`;
      const read = readNoteBlocks(text, lineStartsOf(text), NOTE, {});
      expect(read.readTo, around).toBe(text.length);
      expect(windowsAgainstWhole(text, NOTE, {}), around).toBeNull();
    }
  }, 300_000);
});

describe("the block stage's bound of work", () => {
  const rows = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  // Fenced code and HTML blocks whose lines carry more quote markers than the quotes open across them: the parser opens
  // no container in such a leaf, the markers are its text. The note of the hunt (`<pre>` above a quoted table of
  // thousands of rows, 422 KB) had no line the stage would cut at: its reading ended in front of the HTML block, and
  // the window, held by what one reading may hold, was grown again and again to the same line — without end
  // (review of L14, 2026-12-01: the commit's hook ran 95 minutes on it).
  const CASES: Record<string, string> = {
    "an HTML block of quoted table rows": `# T\n\n<pre>\n\n* > | a | b | c |\n  > |---|---|---|\n${rows(20_000, (i) => `  > | ${i} | [[n${i}]] | some words |`)}\n\nend [[Last]]\n`,
    "fenced code of quoted lines": `# T\n\n\`\`\`\n${rows(20_000, (i) => `> > line ${i} [[N${i}]] and some more words`)}\n\`\`\`\n\nend\n`,
    "an HTML block in a quote, its lines quoted deeper": `# T\n\n> <div>\n${rows(20_000, (i) => `> > > x ${i} [[N${i}]] and some more words`)}\n\nend\n`,
  };
  // Each weighs more than one reading may hold (3.5 times a window's most): a window reads none of them whole.
  const fresh = () => ({ windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 });

  for (const [name, text] of Object.entries(CASES)) {
    it(`reads ${name} to its end in windows, as the note read whole, each line a few times`, () => {
      expect.hasAssertions();
      const n = lineStartsOf(text).length;
      for (const [reading, lines] of [[NOTE, 3], [READER, 6]] as const) {
        const stats = fresh();
        expect(windowsAgainstWhole(text, reading, { lines, cost: 32_000_000, stats }), `${lines}`).toBeNull();
        // Counted, not timed: the lines of every window read, each reading counted.
        expect({ exhausted: stats.exhausted, few: stats.lines <= 16 * (n + lines) }, `${lines}`).toEqual({ exhausted: 0, few: true });
      }
    }, 300_000);
  }

  /** Every reading's parsers: with and without tables, with and without a properties block (`parserFor`'s keys). */
  const stageParsers = () => [false, true].flatMap((tables) => [false, true].map((properties) => parserFor({ tables, properties }, true)));
  /** The labels the stage's parsers hold between documents. */
  const labelsHeldByStageParsers = () => {
    let definitions = 0;
    let footnotes = 0;
    for (const parser of stageParsers()) {
      definitions += parser.defined.length;
      footnotes += parser.gfmFootnotes?.length ?? 0;
    }
    return { definitions, footnotes };
  };

  it("counts the labels every parser of the stage holds, where a document left them", () => {
    expect.hasAssertions();
    // The two tests below hold the stage to no label between documents, by this count: a count that missed a list or a
    // parser would hold nothing. Each parser is handed a document the stage does not let go, and the count sees it.
    expect(labelsHeldByStageParsers()).toEqual({ definitions: 0, footnotes: 0 });
    const held: { definitions: number; footnotes: number }[] = [];
    for (const parser of stageParsers()) {
      // Not a definition without GFM: a destination with more than a title behind it.
      const pre = preprocess();
      parser.document().write(pre("[^a]: a footnote\n\n[d]: /u\n\n[^b]: another one\n", undefined, true));
      held.push(labelsHeldByStageParsers());
    }
    // The definitions are read in every reading, the footnotes where GFM reads (tables): each parser adds its own.
    expect(held).toEqual([
      { definitions: 1, footnotes: 0 },
      { definitions: 2, footnotes: 0 },
      { definitions: 3, footnotes: 2 },
      { definitions: 4, footnotes: 4 },
    ]);
    // A window read lets its parser's labels go; the others' it does not touch.
    readNoteBlocks("para\n", lineStartsOf("para\n"), { tables: true, properties: true }, { lines: 50 });
    expect(labelsHeldByStageParsers()).toEqual({ definitions: 3, footnotes: 2 });
    for (const reading of [false, true].flatMap((tables) => [false, true].map((properties) => ({ tables, properties })))) {
      readNoteBlocks("para\n", lineStartsOf("para\n"), reading, { lines: 50 });
    }
    expect(labelsHeldByStageParsers()).toEqual({ definitions: 0, footnotes: 0 });
  });

  it("holds no footnote label or definition of a window read, so a note's footnotes cost no later window", () => {
    expect.hasAssertions();
    // The stage's parsers live as long as the module. GFM enters each footnote label in `parser.gfmFootnotes` and
    // searches the list at every definition; it was never set back, and the list grew over every window, scan and note
    // of the session — 17 % of a scan of the hunt's note of 80 MB (seed 822017, 2026-12-17).
    const footnotes = Array.from({ length: 2_000 }, (_, i) => `[^n${i}]: note ${i}\n\n[l${i}]: /u${i}\n`).join("\n");
    const plain = Array.from({ length: 200 }, (_, i) => `para ${i}\n`).join("\n");
    for (const reading of [NOTE, READER]) {
      readNoteBlocks(footnotes, lineStartsOf(footnotes), reading, { lines: 50 });
      // Let go as each window is read: a note's labels outlive none of its windows.
      expect(labelsHeldByStageParsers()).toEqual({ definitions: 0, footnotes: 0 });
      readNoteBlocks(plain, lineStartsOf(plain), reading, { lines: 50 });
      expect(labelsHeldByStageParsers()).toEqual({ definitions: 0, footnotes: 0 });
    }
    // And the windows read the footnotes' note as it reads whole.
    expect(windowsAgainstWhole(footnotes, NOTE, { lines: 7, cost: 32_000_000 })).toBeNull();
  });

  it("holds no footnote label of a scan of an earlier note either", () => {
    expect.hasAssertions();
    const footnotes = Array.from({ length: 500 }, (_, i) => `[^s${i}]: note ${i}\n`).join("\n");
    try {
      setNoteBudget(1);
      forgetScans();
      overBudgetInlineRanges(footnotes);
      forgetScans();
      overBudgetInlineRanges("# T\n\nplain\n\nmore plain\n");
      expect(labelsHeldByStageParsers()).toEqual({ definitions: 0, footnotes: 0 });
    } finally {
      setNoteBudget(NOTE_BUDGET);
      forgetScans();
    }
  });

  it("reads footnote definitions at window edges, over lines, indented, twice and around their calls as the note read whole", () => {
    expect.hasAssertions();
    // The labels are let go as each window is read (`readWindow`), the lazy lines set back before each (`parserFor`):
    // the blocks must not change. A label decides a call `[^a]` in the inline stage only, which the stage does not run,
    // so no reading here can tell a label held from one let go — the counts above hold that. A lazy line held over from
    // an earlier window changes what a window reads, and this test turns red without the setting back.
    const pieces = [
      (i: number) => `[^a${i}]: one line ${i}`,
      (i: number) => `[^b${i}]: first line\n    goes on\n\n    a paragraph of the footnote ${i}`,
      (i: number) => `  [^c${i}]: indented ${i}`,
      (i: number) => `- item\n\n  [^d${i}]: in an item ${i}`,
      (i: number) => `> [^e${i}]: in a quote ${i}\n> goes on`,
      (i: number) => `[^dup]: first ${i}\n[^dup]: second\n[^DUP]: third`,
      (i: number) => `a call [^f${i}] before its definition\n\n[^f${i}]: defined\n\nand after [^f${i}]`,
      (i: number) => `[^g${i}]:\n    code-like after an empty label line ${i}`,
      (i: number) => `para ${i}\n[^h${i}]: not at a paragraph's start`,
      (i: number) => `[^i${i}]: a definition\n===\n`,
      // Lazy lines, and what a line read as lazy may not begin: the stage sets the parser's lazy lines back before
      // each window, and a line one window read as lazy is none in the next.
      (i: number) => `[^j${i}]: a footnote ${i}\nlazy behind it`,
      (i: number) => `> [^k${i}]: in a quote\nlazy behind it ${i}`,
      (i: number) => `- [^m${i}]: in an item\nlazy ${i}\n\n      indented in the footnote`,
      (i: number) => `\n    indented code ${i}\n`,
      (i: number) => `> quote ${i}\n<div>\nhtml ${i}\n</div>`,
      (i: number) => `para ${i}\n---`,
    ];
    const found: string[] = [];
    const r = rng(822017);
    for (let note = 0; note < 40; note++) {
      const parts: string[] = [];
      for (let k = 0; k < 30; k++) parts.push(pieces[Math.floor(r() * pieces.length)](k), ["\n", "\n\n", "\n\n\n"][Math.floor(r() * 3)]);
      const text = `# T\n\n${parts.join("")}\nend\n`;
      for (const reading of [NOTE, READER]) for (const lines of [2, 3, 4, 5, 7, 11]) {
        const diff = windowsAgainstWhole(text, reading, { lines, cost: 32_000_000 });
        if (diff) found.push(`${note} ${lines}: ${diff.slice(0, 200)}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("reads the blanks of a line a definition may stand on as written, under a bound as in the note read whole", () => {
    expect.hasAssertions();
    // Read as `x`, the blanks of `[d]: [[A]] word …` made a definition of a line that is none — its destination followed
    // by more than a title —, and the paragraph lost its underline: a heading whole, two paragraphs in windows (seed
    // 2525, note 301 of the test above). A label may span lines, and the destination stand on the line behind.
    const words = Array.from({ length: 2_500 }, () => "word").join(" ");
    const forms = [`[d]: [[A]] ${words}`, `[label\nover]: [[A]] ${words}`, `[d]:\n[[A]] ${words}`, `[d]:\nhttp://x.org ${words}`, `- [d]: x ${words}`, `> [d]: x ${words}`];
    const found: string[] = [];
    for (const form of forms) for (const under of ["===", "---"]) for (const lines of [2, 3, 5]) for (const end of ["\n", "\r\n"]) {
      // With CRLF the line in front of a destination ends in `]:` and `\r`: read as `x`, its blanks made it none.
      const text = `# T\n\npara [[P]]\n\n${form}\n${under}\n\nafter [[B]]\n`.replace(/\n/g, end);
      const diff = windowsAgainstWhole(text, NOTE, { lines, cost: 32_000_000 });
      if (diff) found.push(`${JSON.stringify(form.slice(0, 20))} ${under} ${lines}: ${diff.slice(0, 200)}`);
    }
    expect(found).toEqual([]);
  });

  it("ends the reading where the leaf open across a line no window holds begins, not within it", () => {
    expect.hasAssertions();
    // A paragraph cut into windows by its replay, then a line too long for any window: what is read ends in front of the
    // paragraph — its blocks are not known from within it on — not at the window's start inside it.
    const para = Array.from({ length: 12 }, (_, i) => `words ${i} [[L${i}]]`).join("\n");
    const text = `# T\n\n${para}\n${"x".repeat(50_000)}\nmore\n\nafter [[Z]]\n`;
    for (const lines of [2, 3, 5]) {
      const stats = fresh();
      const read = readNoteBlocks(text, lineStartsOf(text), NOTE, { lines, cost: 20_000, stats });
      expect({ readTo: read.readTo, replays: stats.replays > 0 }, `${lines}`).toEqual({ readTo: text.indexOf("words"), replays: true });
    }
  });

  it("grows a window over its most where a leaf holds no cut, up to what one reading may hold", () => {
    expect.hasAssertions();
    // A table of 300 rows weighs more than a window's most of 20 000 and less than what one reading may hold: a window
    // that may not grow over its most finds no cut in it and gives up in front of the table.
    const table = `| a | b |\n|---|---|\n${Array.from({ length: 300 }, (_, i) => `| line ${i} [[L${i}]] #t${i % 9} | c |`).join("\n")}\n\nafter\n`;
    expect(windowsAgainstWhole(table, NOTE, { lines: 8, cost: 20_000 })).toBeNull();
  });

  it("grows a window held by what one reading may hold no more than its lines double up to the note's, and ends there", () => {
    expect.hasAssertions();
    // With a most of 10 000 bytes a window of the HTML block reaches what one reading may hold (3.5 times its most)
    // within a few lines, and no line of it can be cut at: the window grows while growing reads further, then the stage
    // gives up there — the rest of the note unread, its blocks unknown — instead of reading the same window again.
    const text = CASES["an HTML block of quoted table rows"];
    const n = lineStartsOf(text).length;
    for (const lines of [3, 6, 1_000]) {
      const stats = fresh();
      const read = readNoteBlocks(text, lineStartsOf(text), NOTE, { lines, cost: 10_000, stats });
      expect(read.readTo, `${lines}`).toBeLessThan(text.length);
      expect({ exhausted: stats.exhausted, regrows: stats.regrows <= Math.ceil(Math.log2(n / lines)) + 1, lines: stats.lines <= 16 * (n + lines) }, `${lines}`).toEqual({ exhausted: 0, regrows: true, lines: true });
    }
  });
});

describe("a leaf whose kind its end decides", () => {
  // A definition and the paragraph under it are one leaf for the parser, and an underline at its end makes the
  // paragraph a heading: no cut within reads as the note. The stage read the window before again with the next cut
  // back, cut by cut, a window of lines each time, until its bound of work ended the reading at the note's start: a note
  // of 21 KB read nothing, `main` all of it (review of L14, round seven: 128.6 lines read a line). Now the windows
  // that began within such a leaf are read again from the one it begins in, which grows over the whole leaf.
  const lines = (p: number) => Array.from({ length: p }, (_, i) => `line ${i} [[L${i}]] #t${i % 9}`).join("\n");
  const FORMS: Record<string, (p: number) => string> = {
    "a definition, a paragraph, `---`": (p) => `[d1]: D1.md\n${lines(p)}\n---\n\nafter [[Z]]\n`,
    "a definition with a title, a paragraph, `===`": (p) => `[d1]: <D1.md> "t"\n${lines(p)}\n===\n\nafter [[Z]]\n`,
    "a heading, a definition, a paragraph, `---`, a heading": (p) => `# Notes\n\n[home]: https://example.org\n${lines(p)}\n---\n\n## Next\n\nmore [[Z]]\n`,
    "a definition, a blank line, a paragraph, `---`": (p) => `[d1]: D1.md\n\n${lines(p)}\n---\n\nafter [[Z]]\n`,
    "a footnote, a paragraph, `---`": (p) => `[^1]: a footnote\n${lines(p)}\n---\n\nafter [[Z]]\n`,
    "a paragraph above a table's delimiter row": (p) => `[d1]: D1.md\n${lines(p)}\n|---|---|\n| c | d |\n\nafter [[Z]]\n`,
    "a quoted definition, paragraph and `---`": (p) => `> [d1]: D1.md\n${lines(p).split("\n").map((l) => `> ${l}`).join("\n")}\n> ---\n\nafter [[Z]]\n`,
    "a definition, paragraph and `---` in an item": (p) => `- [d1]: D1.md\n${lines(p).split("\n").map((l) => `  ${l}`).join("\n")}\n  ---\n\nafter [[Z]]\n`,
  };
  const fresh = () => ({ windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 });
  const read = (p: number, windows: readonly number[]) => {
    const found: string[] = [];
    for (const [name, form] of Object.entries(FORMS)) {
      const text = form(p);
      const n = lineStartsOf(text).length;
      for (const lines of windows) {
        const stats = fresh();
        const window = lines === 0 ? { stats } : { lines, cost: Number.POSITIVE_INFINITY, stats };
        const diff = windowsAgainstWhole(text, NOTE, window);
        // Counted: a few lines read a line, in the product's windows and in small ones.
        const most = lines === 0 ? 6 : 10;
        if (diff || stats.exhausted || stats.lines > most * n) found.push(`${name} ${p} lines, windows of ${lines || "the product"}: ${diff ?? ""} read ${stats.lines} of ${n}`);
      }
    }
    return found;
  };

  it("reads it as the note read whole, each line a few times, in the product's windows and in small ones", () => {
    expect.hasAssertions();
    expect(read(1_000, [0, 2, 3, 8, 21])).toEqual([]);
  }, 300_000);

  it("reads it within the bound of work at 20 000 lines in the product's windows", () => {
    expect.hasAssertions();
    expect(read(20_000, [0])).toEqual([]);
  }, 300_000);

  sweep("reads it within the bound of work at 20 000 lines in small windows", () => {
    expect.hasAssertions();
    expect(read(20_000, [2, 8])).toEqual([]);
  }, 600_000);
});

describe("a line the parser marks lazy", () => {
  // Behind an empty quote line the parser marks the next line lazy, though nothing it goes on with is open; the mark
  // changes how it reads the lines below (`>` and then `      code`: the next line's list holds a fence in the note, a
  // paragraph alone). Such a line indented as code begins no block and no piece; the heading behind a quote begins
  // both (review of L14, round seven).
  // Where a reading may begin; where a block of the note begins (`LINE_TOP_BEGINS`) is its own question, below.
  const facts = (text: string) => Array.from(readNoteBlocks(text, lineStartsOf(text), NOTE).lineFacts, (fact) => fact & ~LINE_TOP_BEGINS);

  it("begins nothing where read alone the lines below it read otherwise", () => {
    expect.hasAssertions();
    for (const text of [">\n      code [[NotA]]\n1. [^c]: 10) ```\n    \t   >> > [[NotA]]\n\nDay [[P]]\n", ">\n    code\n- 10) ```\n      [[NotA]] inside\n- 15:00 Met [[X]]\n", ">\n    code?\n10) - ###\n\n        after [[RealLink]] #real\n\nDay [[P]]\n"]) {
      expect(facts(text)[1], JSON.stringify(text.slice(0, 20))).toBe(0);
    }
  });

  it("counts the blank behind a quote's marker as the marker's, not as indent, where a lazy line may begin code", () => {
    expect.hasAssertions();
    // `>    x` behind an empty inner quote: behind `>` and its blank three blanks are left, no indented code, and the
    // line may begin a piece. Counted with the marker's blank it was four, and the line began none (mutation R8M-05 of
    // the review lived).
    expect(facts("> >\n>    x [[A]]\n- y\n")[1]).toBe(LINE_PIECE_START);
  });

  it("begins a block and a piece where it reads alone as in the note: a heading right behind a quote or an item", () => {
    expect.hasAssertions();
    for (const text of ["> quote [[A]]\n# Heading\n> quote [[B]]\n", "- item [[A]]\n## Heading\n- item [[B]]\n", ">\nplain text [[A]]\n\nmore\n"]) {
      expect(facts(text)[1], JSON.stringify(text.slice(0, 20))).toBe(LINE_BLOCK_START | LINE_PIECE_START);
    }
  });

  it("begins no piece where it stands in a quote the parser holds open that its own markers do not open", () => {
    expect.hasAssertions();
    // A line the parser marks lazy that begins a block of its own: the parser holds the quote of the line before open
    // across it and puts the block in it (`> a`, then `</pre>`: html in the quote). The block ends with the quote; read
    // alone from the line, it runs on and takes `[[B]]` (review of L14, round eight: seven notes worse than before).
    for (const text of ["> a\n</pre>\n[[B]]\n", "> > a\n> </pre>\n> [[B]]\n", "> > | a 3 | [[NotA]] |\n> </pre>\n>     <![CDATA[\n> [[NotA]]\n"]) {
      expect(facts(text)[1] & LINE_PIECE_START, JSON.stringify(text.slice(0, 20))).toBe(0);
    }
  });
});

describe("a paragraph the parser begins in the content of the line before", () => {
  // Behind a definition the parser reads `-` and the line behind it as a paragraph: an empty item does not begin
  // there. Read alone from `-`, it is an empty item and its next line indented code: `[[NotA]]` was missing and a
  // rename left it (round eight). Behind a heading a paragraph begins alone as it does in the note.
  // Where a reading may begin; where a block of the note begins (`LINE_TOP_BEGINS`) is its own question, below.
  const facts = (text: string) => Array.from(readNoteBlocks(text, lineStartsOf(text), NOTE).lineFacts, (fact) => fact & ~LINE_TOP_BEGINS);

  it("begins no block and no piece where its first line read alone begins something else", () => {
    expect.hasAssertions();
    for (const text of ["[d]: D.md\n-\n      code? [[NotA]]\n", "[d]: D.md\n-\ntext [[A]]\n", "[d]: D.md\n+\n      code? [[NotA]]\n"]) {
      expect(facts(text)[1], JSON.stringify(text.slice(0, 20))).toBe(0);
    }
    // A lazy `| lone |` behind a table in a footnote is no table's header in the note: a paragraph, with `-` a heading.
    // Read alone with its next line `| --- |` it is a table, and the heading was missing (seed 56, note 3723).
    expect(facts("[^f]: | a |\n    | - |\n    | b |\n| lone |\n| --- |\n-\nafter [[A]]\n")[3]).toBe(0);
  });

  it("gives a paragraph the same facts in windows that do not reach its underline as read whole", () => {
    expect.hasAssertions();
    // Behind an unclosed `---` the parser opens no containers: `1.` and the lines behind it are a setext heading read
    // whole, a paragraph in a window that ends before its underline (seed 56, note 2564; a search in the CI).
    const text = noteOf(56, 2564);
    for (const lines of [3, 4, 5]) expect(windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY }), String(lines)).toBeNull();
  });

  it("begins both where it reads alone as in the note", () => {
    expect.hasAssertions();
    for (const text of ["# H\ntext [[A]]\n", "```\ncode\n```\ntext [[A]]\n", "<div>\n\ntext\n"]) {
      const lines = facts(text);
      expect(lines[lines.length - 2] & LINE_PIECE_START, JSON.stringify(text.slice(0, 20))).toBe(LINE_PIECE_START);
    }
  });
});

describe("a line that names the block in front of it", () => {
  // What such a line means depends on the block in front of it: a block id alone (`^id`, Obsidian's rule in
  // `noteSource.ts`), a setext underline, a table's delimiter row, a paragraph's next line. A reading that begins there,
  // or ends in front of it, does not hold that block: the id named nothing, and "copy block link" wrote a second one
  // whose first then named an empty paragraph (review of L14, round eight). None of them begins a block or a piece.
  // Where a reading may begin; where a block of the note begins (`LINE_TOP_BEGINS`) is its own question, below.
  const facts = (text: string) => Array.from(readNoteBlocks(text, lineStartsOf(text), NOTE).lineFacts, (fact) => fact & ~LINE_TOP_BEGINS);
  const lineOf = (text: string, line: string) => text.slice(0, text.indexOf(line)).split("\n").length - 1;

  it("begins nothing at a block id alone, behind a table, a quote, a callout, a list and a heading, with a blank line or none", () => {
    expect.hasAssertions();
    const blocks = ["| a | b |\n|---|---|\n| [[R]] | v |", "> quoted [[Q]]", "> [!tip] Title\n> body [[C]]", "- item [[I]]\n- item two", "# Heading", "a paragraph [[P]]"];
    for (const block of blocks) {
      for (const behind of ["\n\n", "\n"]) {
        for (const id of ["^tid", "  ^tid  ", "> ^tid"]) {
          const text = `${block}${behind}${id}\n- next [[N]]\n\nafter [[A]]\n`;
          const at = lineOf(text, id);
          expect(facts(text)[at], JSON.stringify(text)).toBe(0);
        }
      }
    }
  });

  it("begins nothing at a setext underline, a table's delimiter row or a paragraph's next line", () => {
    expect.hasAssertions();
    for (const [text, line] of [["Title [[A]]\n===\n\nmore\n", "==="], ["| a | b |\n|---|---|\n| c | d |\n", "|---|"], ["first [[A]]\nnext [[B]]\n\nmore\n", "next"]] as const) {
      expect(facts(text)[lineOf(text, line)], JSON.stringify(text)).toBe(0);
    }
  });

  it("still begins both at a line that only looks like an id", () => {
    expect.hasAssertions();
    for (const line of ["^ id", "^-id", "^id more", "x ^id"]) {
      const text = `# H\n\n${line}\n\nmore\n`;
      expect(facts(text)[lineOf(text, line)] & LINE_BLOCK_START, JSON.stringify(text)).toBe(LINE_BLOCK_START);
    }
  });
});

describe("where a block of the note's top level begins", () => {
  // A list right behind a paragraph begins a block where no reading may begin (the line interrupts the paragraph), and
  // a line that is only a block id begins one behind a blank line. The pieces of such a list went on with the paragraph
  // in front of it, and an id behind the list named both (review of L14, round ten; `ReadPiece.continues`).
  const facts = (text: string) => Array.from(readNoteBlocks(text, lineStartsOf(text), NOTE).lineFacts);
  const lineOf = (text: string, line: string) => text.slice(0, text.indexOf(line)).split("\n").length - 1;

  it("is every line nothing stands open across that is not blank, whether a reading may begin there or not", () => {
    expect.hasAssertions();
    const cases: Array<[string, string, boolean]> = [
      ["intro words\n- item 0 [[A]]\n- item 1 [[B]]\n", "- item 0", true],
      ["intro words\n- item 0 [[A]]\n- item 1 [[B]]\n", "- item 1", false],
      ["intro words\n1. item 0 [[A]]\n2. item 1 [[B]]\n", "1. item 0", true],
      ["before\n\n^pid\n- item 0 [[A]]\n", "^pid", true],
      ["before\n\n^pid\n- item 0 [[A]]\n", "- item 0", true],
      ["a paragraph [[P]]\n^tid\n", "^tid", false],
      ["> quote [[A]]\n> more [[B]]\n", "> more", false],
      ["> quote [[A]]\nlazy [[B]]\n", "lazy", false],
      ["```\ncode\n```\nafter [[A]]\n", "code", false],
      ["```\ncode\n```\nafter [[A]]\n", "after", true],
      ["text [[A]]\n\nmore [[B]]\n", "more", true],
    ];
    for (const [text, line, begins] of cases) {
      expect((facts(text)[lineOf(text, line)] & LINE_TOP_BEGINS) !== 0, `${JSON.stringify(text)} at ${line}`).toBe(begins);
    }
    // No blank line begins a block.
    expect(facts("text [[A]]\n\nmore [[B]]\n")[1] & LINE_TOP_BEGINS).toBe(0);
  });

  it("holds every line a reading may begin on as a block (`LINE_BLOCK_START`)", () => {
    expect.hasAssertions();
    for (const seed of [11, 21, 56]) {
      const text = noteOf(seed, 3);
      const lines = facts(text);
      const starts = lineStartsOf(text);
      for (let index = 0; index < lines.length; index++) {
        const blank = text.slice(starts[index], index + 1 < starts.length ? starts[index + 1] : text.length).trim() === "";
        if (lines[index] & LINE_BLOCK_START && !blank) expect(lines[index] & LINE_TOP_BEGINS, `seed ${seed} line ${index}`).toBe(LINE_TOP_BEGINS);
      }
    }
  });
});

describe("a note that begins with two byte order marks", () => {
  // The parser skips one mark; a second one behind it is a character of the note. The block stage read its windows
  // from behind the first mark, and the parser skipped the second one there as well: every place of the window was one
  // short, and the stage held blocks open the parser had ended. No line of the note began a block of the top level, and
  // a piece began on a line whose blanks read alone make code — a link in it was missing and a rename left it (review of
  // L14, round ten: the judge, seed 87, note 2293).
  const B = "\uFEFF";
  const facts = (text: string) => Array.from(readNoteBlocks(text, lineStartsOf(text), NOTE).lineFacts);

  it("begins the blocks of the top level where the note read whole begins them, as with one mark", () => {
    expect.hasAssertions();
    const body = "\tbom code [[A]]\n<span>x</span>\n\n\n[^c]: - 1. y\n\n- item [[I]]\n    > q [[Q]]\n\n\t> ![[E]] and more\n\n> quote [[R]]\n";
    for (const text of [`${B}${B}${body}`, `${B}${B}${B}${body}`]) {
      const starts = lineStartsOf(text);
      const lineOfPlace = (at: number) => {
        let line = 0;
        while (line + 1 < starts.length && starts[line + 1] <= at) line++;
        return line;
      };
      const tops = new Set((parseMarkdownTree(text) as { children: Array<{ position: { start: { offset: number } } }> }).children.map((node) => lineOfPlace(node.position.start.offset)));
      const lines = facts(text);
      for (let index = 0; index < starts.length; index++) {
        expect((lines[index] & LINE_TOP_BEGINS) !== 0, `${JSON.stringify(text.slice(0, 3))} line ${index}`).toBe(tops.has(index));
      }
    }
  });
});

describe("definitions above the text a setext underline makes a heading", () => {
  // The parser keeps the definitions' content beside the heading, from its start: read whole it ends behind the last
  // definition, in windows that do not hold the underline elsewhere or nowhere (seed 270747 of the block stage search
  // in the CI, note 14309, windows of 5 lines). The heading holds its lines: no such leaf is kept, whole or in windows.
  const unit = "[bar]:\n  def.md\n  \"title\"\n[d1]: <D 1.md> \"t\"\n  E1.md\n  'title'\nUse [ref][d1] and [e1] [[L1]]\nSetext [[L2]]\n  ---\n\nafter [[A]]\n";

  it("reads them alike in windows of every size as read whole", () => {
    expect.hasAssertions();
    for (let before = 0; before < 6; before++) {
      const text = Array.from({ length: before }, (_, i) => `line ${i} [[P${i}]]\n\n`).join("") + unit;
      for (const lines of [2, 3, 4, 5, 8, 13]) expect(windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY }), `${before} ${lines}`).toBeNull();
    }
  });
});

describe("a paragraph read again from its first line in the run of its definitions", () => {
  // A paragraph open across a cut is read again from its first line alone. Where that line alone stands otherwise in
  // the run of the paragraph's definitions and its text than the line before the cut did, the windows behind it read
  // them otherwise, and an underline at the end makes a heading of them that the note does not have, or none where it
  // has one (seed 609601 of the block stage search in the CI, note 13671, windows of 8 lines: a definition over two
  // lines, `[multi` alone is none). The check of a cut compares the definitions read behind it.
  const definitions = (n: number) => Array.from({ length: n }, (_, i) => `[d${i}]: T${i}.md`).join("\n");
  const FORMS: Record<string, (n: number) => string> = {
    "a definition over two lines, definitions, `-`": (n) => `[multi\nline]: def.md\n${definitions(n)}\n-\n\nafter [[A]]\n`,
    "a definition over two lines, definitions, `===`": (n) => `[multi\nline]: def.md\n${definitions(n)}\n===\n\nafter [[A]]\n`,
    "a definition whose destination is on the next line, definitions, `-`": (n) => `[first]:\n  def.md\n${definitions(n)}\n-\n\nafter [[A]]\n`,
    "a definition, text, definitions, `-`": (n) => `[a]: b\ntext [[T]]\n${definitions(n)}\n-\n\nafter [[A]]\n`,
    "a definition, text, definitions, `===`": (n) => `[a]: b\ntext [[T]]\n${definitions(n)}\n===\n\nafter [[A]]\n`,
    "a definition, a title on the next line, definitions, `-`": (n) => `[a]: b\n'title'\n${definitions(n)}\n-\n\nafter [[A]]\n`,
    "the same in a quote": (n) => `> [multi\n> line]: def.md\n${definitions(n).split("\n").map((line) => `> ${line}`).join("\n")}\n> -\n\nafter [[A]]\n`,
    "the same in an item": (n) => `- [a]: b\n  text [[T]]\n${definitions(n).split("\n").map((line) => `  ${line}`).join("\n")}\n  -\n\nafter [[A]]\n`,
  };

  it("reads them as the note read whole, in windows of every size", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const [name, form] of Object.entries(FORMS)) {
      for (const n of [3, 12, 40]) {
        for (let before = 0; before < 3; before++) {
          const text = Array.from({ length: before }, (_, i) => `line ${i} [[P${i}]]\n\n`).join("") + form(n);
          for (const lines of [2, 3, 5, 8, 13]) {
            const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
            if (diff) found.push(`${name}, ${n} definitions, ${before} before, windows of ${lines}: ${diff}`);
          }
        }
      }
    }
    expect(found).toEqual([]);
  }, 120_000);

  it("reads the note the search found as read whole", () => {
    expect.hasAssertions();
    const r = rng(609601);
    let text = "";
    let reading = NOTE;
    let lines = 0;
    for (let k = 0; k <= 13671; k++) {
      text = mixedNote(r);
      reading = r() < 0.25 ? READER : NOTE;
      lines = [2, 3, 5, 8, 13][Math.floor(r() * 5)];
    }
    expect([lines, reading]).toEqual([8, NOTE]);
    expect(windowsAgainstWhole(text, reading, { lines, cost: Number.POSITIVE_INFINITY })).toBeNull();
  }, 60_000);

  it("reads them in the product's windows as read whole, a run of definitions longer than a window", () => {
    expect.hasAssertions();
    for (const [name, form] of Object.entries(FORMS)) expect(windowsAgainstWhole(form(1_500), NOTE, {}), name).toBeNull();
  }, 120_000);
});

describe("a definition a window's cut stands within", () => {
  // A definition over several lines — its label, its destination on the next line, its title — is decided only where
  // it ends: a title of ten thousand lines makes one definition if it closes and text if it does not. A paragraph cut
  // within one was read again from its first line alone, which stands elsewhere than the cut in the definition; the
  // check of the cut read to the window's end only, and where the window did not reach the definition's end, both
  // read it alike, and the next window read a setext heading the note does not have (F1 of the review of
  // `blockstufe-fenster-609601`: 2 352 of 277 992 readings of its form search, at `main` and the head alike). Such a
  // paragraph is now cut only where the window proves where it stands, and read again with a line of that state.
  const rep = (n: number, line: (i: number) => string) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
  const HEADS: Record<string, string> = {
    "a label over two lines": "[multi\nline]: def.md",
    "a label over three lines": "[multi\nline\nmore]: def.md",
    "a destination on the next line": "[first]:\n  def.md",
    "a title on the third line": "[a]:\n  b\n  \"title\"",
    "a title over three lines": "[a]: b \"t\nu\nv\"",
    "a title never closed": "[a]: b \"never closed",
  };
  const RUNS: Record<string, (n: number) => string> = {
    "a title of n lines": (n) => `"${rep(n, (i) => `q ${i}`)}"`,
    "a title in parentheses": (n) => `(${rep(n, (i) => `p ${i}`)})`,
    "a definition with a long title": (n) => `[t]: x "${rep(n, (i) => `title line ${i}`)}"`,
    "a long label": (n) => `[${rep(n, (i) => `label${i}`)}]: x`,
  };
  const BOXES: Record<string, [string, string]> = { "": ["", ""], "in a quote": ["> ", "> "], "in an item": ["- ", "  "] };
  const form = (head: string, run: string, tail: string, [first, rest]: [string, string]) =>
    `${[head, run, tail].join("\n").split("\n").map((line, i) => (i === 0 ? first : rest) + line).join("\n")}\n\nafter [[A]]\n\n## Next\n\n- 09:00 x\n`;

  it("reads every form of it as the note read whole, in windows of every size", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const [h, head] of Object.entries(HEADS))
      for (const [r, run] of Object.entries(RUNS))
        for (const n of [3, 12])
          for (const tail of ["-", "===", "---"])
            for (const [b, box] of Object.entries(BOXES)) {
              const text = form(head, run(n), tail, box);
              for (const lines of [2, 3, 5, 8, 13]) {
                const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
                if (diff) found.push(`${h}, ${r} (${n}), ${tail} ${b}, windows of ${lines}: ${diff.slice(0, 160)}`);
              }
            }
    expect(found).toEqual([]);
  }, 300_000);

  it("reads the smallest note of the review as read whole", () => {
    expect.hasAssertions();
    const text = `[multi\nline]: def.md\n"${rep(6, (i) => `q ${i}`)}"\n-\n\nafter [[A]]\n`;
    for (const lines of [3, 8]) expect(windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY }), `${lines}`).toBeNull();
  });

  it("reads a title longer than a window in the product's windows as read whole", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const head of ["[multi\nline]: def.md", "[first]:\n  def.md"]) {
      for (const tail of ["-", "==="]) {
        const diff = windowsAgainstWhole(`${head}\n"${rep(1_500, (i) => `q ${i}`)}"\n${tail}\n\nafter [[A]]\n`, NOTE, {});
        if (diff) found.push(`${head.split("\n")[0]} ${tail}: ${diff.slice(0, 160)}`);
      }
    }
    expect(found).toEqual([]);
  }, 120_000);

  it("cuts between definitions and in text behind them, where nothing of a definition stands open", () => {
    expect.hasAssertions();
    // A paragraph whose first line alone is no definition, then a long run of definitions (F2 of the review): read
    // again from that line, the run behind a cut was text, so no cut held, and the reading gave up at the paragraph's
    // start (100 000 lines on the phone). Cut between two definitions, read again behind one, it reads on.
    const defs = rep(2_000, (i) => `[d${i}]: T${i}.md`);
    const found: string[] = [];
    for (const [name, text] of Object.entries({
      "a label over two lines, definitions": `[multi\nline]: x.md\n${defs}\n\nafter [[A]]\n`,
      "a definition, text, definitions": `[a]: b\ntext\n${defs}\n-\n\nafter [[A]]\n`,
      "definitions, text": `[multi\nline]: x.md\n${defs}\n${rep(2_000, (i) => `text ${i}`)}\n-\n\nafter [[A]]\n`,
    })) {
      const stats = { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
      const diff = windowsAgainstWhole(text, NOTE, { lines: 100, cost: Number.POSITIVE_INFINITY, stats });
      if (diff) found.push(`${name}: ${diff.slice(0, 160)}`);
      // Every window is cut: none grows over the paragraph.
      if (stats.regrows > 0) found.push(`${name}: ${stats.regrows} windows grew`);
    }
    expect(found).toEqual([]);
  }, 120_000);

  it("reads text behind definitions as text where a later line could close a label its first line opens", () => {
    expect.hasAssertions();
    // Behind definitions the paragraph's text is text whatever follows; its first line `[multi` read again would open a
    // label that `l4]: x` closes in the next window — a definition, and a heading under it the note does not have.
    const found: string[] = [];
    for (const mid of ["line]: d.md\ntext", "text", "line]: d.md\n[c]: e\ntext"])
      for (const n of [2, 5, 12])
        for (const close of ["]: x", "]: x \"t\"", "]:\n  x"])
          for (const tail of ["-", "==="])
            for (const lines of [2, 3, 5, 8]) {
              const text = `[multi\n${mid}\n${rep(n, (i) => `l${i}`)}${close}\n${tail}\n\nafter [[A]]\n`;
              const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
              if (diff) found.push(`${JSON.stringify(mid)}, ${n}, ${JSON.stringify(close)} ${tail}, windows of ${lines}: ${diff.slice(0, 160)}`);
            }
    expect(found).toEqual([]);
  }, 120_000);

  it("reads a title in single quotes behind a definition, and a label with an escaped `]`, as the note read whole", () => {
    expect.hasAssertions();
    // A title may open with `'` as with `"` or `(` (F5 of the first review, mutant N14b); a `\]` holds a label open
    // over the line, where a later line may close it (mutant N15).
    const found: string[] = [];
    const forms: Record<string, (n: number) => string> = {
      "a title in single quotes": (n) => `[a]: b\n'${rep(n, (i) => `q ${i}`)}'`,
      "a title in single quotes behind two definitions": (n) => `[a]: b\n[c]: d\n'${rep(n, (i) => `q ${i}`)}'`,
      "a label with an escaped bracket": (n) => `[mu\\]lti\n${rep(n, (i) => `l${i}`)}]: x`,
      "a label with an escaped bracket behind a definition": (n) => `[a]: b\n[mu\\]lti\n${rep(n, (i) => `l${i}`)}]: x`,
    };
    for (const [name, make] of Object.entries(forms))
      for (const n of [3, 12])
        for (const tail of ["-", "==="])
          for (const lines of [2, 3, 5, 8]) {
            const diff = windowsAgainstWhole(`${make(n)}\n${tail}\n\nafter [[A]]\n`, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
            if (diff) found.push(`${name} (${n}) ${tail}, windows of ${lines}: ${diff.slice(0, 160)}`);
          }
    expect(found).toEqual([]);
  }, 120_000);

  it("reads a line behind whose label and destination stands what no definition holds as text, and no other", () => {
    expect.hasAssertions();
    // A line of a log, `[INFO]: request 1 served`, is no definition whatever follows: behind the destination `request`
    // stands `1`, neither a title nor the line's end (F1 of the first review). Lines whose end the parser decides by
    // rules of their own stay unproven: a title, a footnote's label, `<…>`, parentheses, a backslash, a line's end.
    const found: string[] = [];
    const firsts = [
      "[INFO]: request 0 served in 3 ms",
      "[10:00:00]: job done",
      "[a]: b c",
      "[a]:b c",
      "[a]: b\tc",
      "[a]: b \"t",
      "[a]: b 't' x",
      "[a]: b (t",
      "[a]: b 't",
      "[a]: <b c> \"t",
      "[a]: <b> 't",
      "[^a]: b c",
      "[a]: <b> c",
      "[a]: <b c",
      "[a]: b(c) d",
      "[a]: b(c d",
      "[a]: b\\ c",
      "[a]:",
      // The destination on the next line, a title open behind it that closes far behind the window.
      "[a]:\nb \"t",
      "[a]:\n  b 't",
      "[a]: b",
      "[a]: b ",
      "[a]:\tb\t",
    ];
    for (const first of firsts)
      for (const behind of ["", "[c]: d\n"])
        for (const n of [3, 12])
          for (const run of [(i: number) => `[LOG]: line ${i} of it`, (i: number) => `"title ${i}`, (i: number) => `text ${i}`])
            // A title that opens on the first line may close on the last, far behind a window.
            for (const tail of ["-", "===", "\"closed\"\n-", "close\"\n-", "close'\n-", "close)\n-"])
              for (const lines of [2, 3, 5]) {
                const text = `${behind}${first}\n${rep(n, run)}\n${tail}\n\nafter [[A]]\n`;
                const diff = windowsAgainstWhole(text, NOTE, { lines, cost: Number.POSITIVE_INFINITY });
                if (diff) found.push(`${JSON.stringify(text.slice(0, 60))}, windows of ${lines}: ${diff.slice(0, 160)}`);
              }
    expect(found).toEqual([]);
  }, 300_000);

  it("reads a paragraph of 20 000 lines of a log to its end at the phone's cost", () => {
    expect.hasAssertions();
    // At 19 039 such lines the stage gave up at the paragraph's start (H1 of the first review): every cut was refused.
    // A line whose label no `:` follows fails on its line as well; read whole, such a paragraph ends near 60 000 lines.
    for (const [lines, line] of [[20_000, (i: number) => `[INFO]: request ${i} served in ${i % 97} ms`], [60_000, (i: number) => `[INFO] request ${i} served`]] as const) {
      const text = `# Tag\n\n${rep(lines, line)}\n\n## Journal\n\n- 09:00 x\n`;
      const read = readNoteBlocks(text, lineStartsOf(text), NOTE);
      expect([line(0), read.readTo]).toEqual([line(0), text.length]);
    }
  }, 120_000);

  it("reads a paragraph of 100 000 definitions behind a label over two lines to its end at the phone's cost", () => {
    expect.hasAssertions();
    const text = `[multi\nline]: x.md\n${rep(100_000, (i) => `[d${i}]: T${i}.md`)}\n\nafter [[A]]\n`;
    const read = readNoteBlocks(text, lineStartsOf(text), NOTE);
    expect([read.readTo, read.count]).toEqual([text.length, 2]);
  }, 120_000);
});

describe("the check's comparison of a line", () => {
  it("tells two readings of a line apart that differ in its laziness alone, or in any one thing that stands across it", () => {
    expect.hasAssertions();
    // The gap laziness holds: an item opened again as deep, its content at another column — alike in every count of
    // what stands across the line, the line part of the item in one reading and a lazy line of its paragraph in the
    // other. No note found it (2 000 searched, review of L14, 2026-12-01): the comparison is held here, by hand.
    const state: LineState = { leaves: [], quotes: 1, lists: 1, footnotes: 0, markers: 1, itemOfOpen: true, listBeginsHere: false, paragraphBefore: false, opensContainer: false, closesContainer: false };
    const read = (over: Partial<LineState> = {}, lazy = false, behindCode = false) => ({ state: { ...state, ...over }, lazy, behindCode });
    expect(sameLine(read(), read())).toBe(true);
    expect(sameLine(read({}, true), read())).toBe(false);
    expect(sameLine(read({}, false, true), read())).toBe(false);
    const changed: Array<Partial<LineState>> = [{ quotes: 2 }, { lists: 2 }, { footnotes: 1 }, { markers: 0 }, { itemOfOpen: false }, { listBeginsHere: true }, { paragraphBefore: true }, { opensContainer: true }, { closesContainer: true }];
    for (const over of changed) expect(sameLine(read(over), read()), JSON.stringify(over)).toBe(false);
  });
});

describe("the block stage's reading of a line of thousands of words", () => {
  it("holds little more than the line itself where it reads the line's blanks as `x`", () => {
    expect.hasAssertions();
    // Its blanks stood in for by a pattern, a line of words of 8.8 MB took the stage 111 MB more than the note itself,
    // and a note of sentences on one line ran the desktop's index out of 512 MB (performance workflow, 2026-12-01).
    // Through the line's character codes it takes a few MB: under 64 MB the stage reads such a note to its end.
    const script = [
      `import { lineStartsOf, readNoteBlocks } from "./src/blockStage.ts";`,
      `const body = Array.from({ length: 400000 }, (_, i) => "word" + (i % 10) + " plain text here").join(" ");`,
      `const text = "---\\ntitle: T\\n---\\n\\n# Title\\n\\n" + body + "\\n";`,
      `const read = readNoteBlocks(text, lineStartsOf(text), { tables: true, properties: true }, { cost: 128_000_000 });`,
      `console.log(read.readTo === text.length ? "read" : "ended at " + read.readTo);`,
    ].join("\n");
    const run = spawnSync(process.execPath, ["--max-old-space-size=64", "--import", "tsx", "--input-type=module", "-e", script], { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", timeout: 120_000 });
    expect({ status: run.status, out: run.stdout.trim() }, run.stderr.slice(-400)).toEqual({ status: 0, out: "read" });
  }, 180_000);
});

describe("a definition the stage proves to fail on its own line (`definitionFailsOnItsLine`)", () => {
  // Second review of `blockstufe-definition-ueber-schnitt` (follow-up 2): five mutants of the proof each claimed
  // definitions fail that the parser reads (a footnote's label, a destination at the line's end, a tab or a CR not
  // read as such, a character the proof leaves to the parser) — 151 to 13 517 false proofs in 160 000 lines of the
  // reviewer's oracle — and no test held them, as the stage asks the proof only at lines its window read as text.
  // The oracle here: lines around `]:` in containers, behind definitions and with lines behind them; wherever the
  // proof says the definition fails, the note read whole holds no definition and no footnote's definition at that `[`.
  it("never says a definition fails where the note read whole holds one, in 12 000 lines from a fixed seed", () => {
    expect.hasAssertions();
    const r = rng(20_270_102);
    const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
    const some = (parts: readonly string[], most: number) => Array.from({ length: Math.floor(r() * (most + 1)) }, () => pick(parts)).join("");
    const LABEL = ["a", "b", "INFO", "10:00", " ", "\t", "\\", "\\]", "\\[", "[", "]", "^", "&amp;", "&#93;", "\u00a0", "\ufeff", "*", "`", "!", "<", ">", "(", ")", '"', "'", "é"];
    const BLANKS = ["", " ", "  ", "\t", " \t", "\u00a0", "   "];
    const DEST = ["b", "c", "x.md", "<", ">", "<b>", "<b c>", "(", ")", "()", "\\", "\\(", '"', "'", "\u00a0", "&amp;", "&quot;", "\u0001", "\u007f", "\u000b", "\u000c", "%20", "*", "_", "`", "[", "]", ":", "é", "\ufeff", "request"];
    const REST = ["", "c", "1", "served", '"t"', '"t', "'t'", "'t", "(t)", "(t", '"', "'", "(", ")", "\\", "<", ">", "[", "]", ":", " x", "&quot;t&quot;", "\u000c", "\u0001", "*t*", "`t`", 'x "t"', '"t" x', "'t' x", "(t) x", "\ufeff"];
    const EOL = ["\n", "\n", "\n", "\r\n", "\r", ""];
    const NEXT = ["", "", '"t"', "'t'", "(t)", '"open', "'open", "(open", "b", "  c", 'x.md "t"', "===", "-", "---", "[c]: d", "text", "]: x", "c]: d", ": x", "> q", "- i", '"t" x', "  'u'", "<b>", "\\]: x"];
    const BOXES: ReadonlyArray<readonly [string, string]> = [["", ""], ["", ""], ["> ", "> "], [">", ">"], ["- ", "  "], ["1. ", "   "], ["> - ", ">   "], ["- > ", "  > "], ["   ", "   "], ["  ", ""], ["\t", ""]];
    const BEFORE = ["", "", "[z]: y\n", '[z]: y "t"\n', "# H\n\n", "text\n\n", "[z]:\n  y\n", "\ufeff"];
    const line = () => {
      const label = some(LABEL, 5);
      const v = r();
      const close = v < 0.75 ? "]:" : v < 0.85 ? "]" : v < 0.92 ? "] :" : "";
      const dest = some(DEST, 3);
      const rest = some(REST, 2);
      const shape = r();
      if (shape < 0.15) return `[${label}${close}${pick(BLANKS)}${rest}`;
      if (shape < 0.3) return `[${label}${close}${pick(BLANKS)}${dest}`;
      return `[${label}${close}${pick(BLANKS)}${dest}${pick(BLANKS)}${rest}`;
    };
    const definedAt = (node: { type: string; position?: { start: { offset?: number } }; children?: unknown[] }, at: number): boolean =>
      ((node.type === "definition" || node.type === "footnoteDefinition") && node.position?.start.offset === at) ||
      ((node.children ?? []) as (typeof node)[]).some((child) => definedAt(child, at));
    let lines = 0;
    let claims = 0;
    const wrong: string[] = [];
    setNoteBudget(Number.MAX_SAFE_INTEGER);
    try {
      while (lines < 12_000) {
        const [first, rest] = pick(BOXES);
        const eol = pick(EOL);
        const end = eol === "" ? "\n" : eol;
        const next = Array.from({ length: Math.floor(r() * 3) }, () => pick(NEXT));
        const before = pick(BEFORE).replace(/\n/g, end);
        const body = [first + line(), ...next.map((x) => (x === "" ? "" : rest + x))].join(end) + (r() < 0.5 ? `${eol}${eol}after` : "");
        const text = before + body;
        const at = before.length + first.length;
        if (text.charCodeAt(at) !== 0x5b) continue;
        lines++;
        if (!definitionFailsOnItsLine(text, at)) continue;
        claims++;
        if (definedAt(parseMarkdownTree(text) as never, at) && wrong.length < 5) wrong.push(JSON.stringify(text));
      }
    } finally {
      setNoteBudget(NOTE_BUDGET);
    }
    expect(wrong).toEqual([]);
    // It proves something: about a third of the lines (the reviewer's oracle: 1 328 840 claims in 4 260 530 lines).
    expect(claims).toBeGreaterThan(2_500);
  }, 120_000);
});
