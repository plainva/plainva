import { describe, expect, it } from "vitest";
import { lineStartsOf, readNoteBlocks } from "../src/blockStage.ts";
import { mixedNote, NOTE, READER, rng, windowsAgainstWhole } from "../scripts/perf/blockStageNotes.ts";
import { NOTE_FORMS } from "../scripts/perf/note-budget.ts";
import { shapeTable } from "../scripts/perf/table-budget.ts";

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

  it("gives them in the product's windows, on the forms of the budget's calibration, and reads every form to its end", () => {
    expect.hasAssertions();
    const found: string[] = [];
    // The product's windows, and windows held to a twentieth of what they may hold: replays then run through many
    // windows of a list item, a footnote and a quote, and a rule that loses what it opened ends the reading early.
    for (const cost of [undefined, 1_600_000]) {
      for (const [form, make] of Object.entries(NOTE_FORMS)) {
        const text = sized(make);
        const diff = windowsAgainstWhole(text, NOTE, cost === undefined ? {} : { cost });
        if (diff) found.push(`${form} (${cost ?? "product"}): ${diff}`);
        const readTo = readNoteBlocks(text, lineStartsOf(text), NOTE, cost === undefined ? {} : { cost }).readTo;
        if (readTo < text.length && !NAMED.has(form)) found.push(`${form} (${cost ?? "product"}): read to ${readTo} of ${text.length}`);
      }
    }
    expect(found).toEqual([]);
  }, 900_000);

  it("reads a line of thousands of words as written, whatever it stands in and however it begins", () => {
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
