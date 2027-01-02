import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { NOTE_BUDGET, overBudgetInlineRanges, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { NOTE_FORMS, readAsItIs } from "../scripts/perf/note-budget.ts";
import { sweep } from "./sweep.ts";

const CORE = new URL("..", import.meta.url).pathname;

/**
 * Notes that ran a reader of the phone out of 128 MB, each read again by the
 * index and the note source in a process of its own under that heap
 * (`scripts/perf/note-budget.ts --child`).
 */

afterAll(() => setNoteBudget(NOTE_BUDGET));

const underHeap = (note: string, units: number, parses: readonly string[] = ["index", "tree"]) => {
  for (const parse of parses) {
    const run = spawnSync(process.execPath, ["--max-old-space-size=128", "--import", "tsx", "scripts/perf/note-budget.ts", "--child", note, String(units), "1", parse, "bounded"], { cwd: CORE, encoding: "utf8", timeout: 240_000 });
    expect(run.status, `${parse}: ${(run.stderr ?? "").slice(-300)}`).toBe(0);
    expect(run.stdout).toMatch(/^ok \d+/m);
  }
};

describe("notes the performance workflow's hunt found", () => {
  // 2026-11-26, each of which ran the phone's index out of 128 MB while pieces were read with the definitions of the
  // note behind them: `:12`, `:27` and `:13` paragraphs of references and blocks of definitions, `gen:382803:4` a
  // definition beside a paragraph of megabytes.
  for (const note of ["gen:936455:12", "gen:936455:27", "gen:936455:13", "gen:382803:4"]) {
    (note === "gen:936455:12" ? it : sweep)(`${note} is read by the phone's index and note source under 128 MB`, () => {
      expect.hasAssertions();
      underHeap(note, 0);
    }, 300_000);
  }
});

describe("notes the edge search found", () => {
  // 2026-11-27, the performance workflow at the head of round four of L14: list items with a fence each, left by a line
  // with a link, between paragraphs. The line that left the item was weighed as code, and the phone's index ran out of
  // 128 MB at the edge (3 264 units, 0.25 MB). `edge:100305:52`: footnotes, definitions and forty linked items behind
  // a fence indented by one, where the scan holds the blocks together and its fence ran apart from the parser's — the
  // items were weighed as code (784 units, 1.5 MB). `edge:995678:2` (the daily run of 2026-12-23): list items opened
  // by a fence, a second fence in each, a fence from the margin between them — the lines of code weighed their
  // characters alone, not the item and the levels they stand in, and the index ran out of 128 MB within the budget
  // (4 969 units, 0.27 MB). At its edge now, and at the size the search found.
  for (const [note, found] of [["edge:353572:59", 3_264], ["edge:100305:52", 784], ["edge:995678:2", 4_969]] as const) {
    it(`${note} is read by the phone's index and note source under 128 MB`, () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const most = readAsItIs(note);
      expect(most).toBeGreaterThan(0);
      underHeap(note, most);
      underHeap(note, found);
    }, 600_000);
  }
});

describe("a note a review found", () => {
  // Review of `index-speicher-listen-mit-zaeunen` (2026-12-27), F1: a fence on the line of a footnote's label, its code
  // indented into the footnote. The label weighed no level, so neither did the code, and at 4 485 units (0.44 MB) the
  // note was read whole and ran the phone's index and note source out of 128 MB. At its edge now, and at that size.
  it("a fence on a footnote's label is read by the phone's index and note source under 128 MB", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const most = readAsItIs("footnoteFence");
    expect(most).toBeGreaterThan(0);
    underHeap("footnoteFence", most);
    underHeap("footnoteFence", 4_485);
  }, 600_000);

  // The same review, round two: a fence indented by three at the top weighed no block there then, and at a head that
  // took the level of its blanks away it weighed less than `main`: at 13 155 units (0.98 MB) the note was read whole
  // and ran the phone's index and note source out of 128 MB. At its edge now, and at that size.
  it("a fence indented by three at the top is read by the phone's index and note source under 128 MB", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const most = readAsItIs("fenceIndentedThree");
    expect(most).toBeGreaterThan(0);
    underHeap("fenceIndentedThree", most);
    underHeap("fenceIndentedThree", 13_155);
  }, 600_000);

  // `index-gewicht-eingerueckt-oben` (2027-01-02): a fence indented by one at the top weighed no block, at `main` too,
  // and at 13 223 units (0.97 MB, its edge there) the note was read whole and ran the phone's index and note source out
  // of 128 MB. It begins a block now, as a fence at the margin does. At its edge now, and at that size.
  it("a fence indented by one at the top is read by the phone's index and note source under 128 MB", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const most = readAsItIs("fenceIndentedOne");
    expect(most).toBeGreaterThan(0);
    underHeap("fenceIndentedOne", most);
    underHeap("fenceIndentedOne", 13_223);
  }, 600_000);
});

describe("a rename of a note whose part not read holds many link-shaped targets", () => {
  // Review of L14, round four (the pure forms at the edge): a rename read the destinations of a part not read in one
  // parse beside the note's tree. A destination written as it is read needs no parse; one with a character reference
  // does (`x&#46;md` is `x.md`). A quote of one paragraph of such links, one line over the edge where it is not read,
  // ran the rename out of 128 MB in one parse; read two hundred at a time, it is renamed — and ten times as long.
  const line = (i: number) => `p${i} [x](x&#46;md) [x](x&#46;md) [x](x&#46;md) end`;
  const quote = (n: number) => `# Note\n\n${Array.from({ length: n }, (_, i) => `> ${line(i)}`).join("\n")}\n`;
  /** The quote one line over the edge where it is not read (the edge moves with the weights). */
  const overTheEdge = (): number => {
    setNoteBudget(NOTE_BUDGET);
    const unread = (n: number) => readAsTextParts(quote(n)).unread.length > 0;
    let lo = 1;
    let hi = 64;
    while (!unread(hi)) [lo, hi] = [hi, hi * 2];
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (unread(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  it("is renamed under 128 MB, and says what it left there", () => {
    expect.hasAssertions();
    const edge = overTheEdge();
    for (const n of [edge, 10 * edge]) {
      const note = quote(n);
      expect(readAsTextParts(note).unread.length, "a part is not read").toBeGreaterThan(0);
      const code = `const lr = await import(${JSON.stringify(new URL("../src/linkRewrite.ts", import.meta.url).pathname)}); let text = ""; for await (const chunk of process.stdin) text += chunk; const r = lr.renameNoteLinks(text, new Map([["x.md", "y.md"]])); console.log("ok " + r.renamed + " " + r.unplaced);`;
      const run = spawnSync(process.execPath, ["--max-old-space-size=128", "--import", "tsx", "--input-type=module", "-e", code], { cwd: CORE, encoding: "utf8", timeout: 240_000, input: note });
      expect(run.status, (run.stderr ?? "").slice(-300)).toBe(0);
      // Every link of the part not read is counted as left: three a line.
      expect(run.stdout).toMatch(new RegExp(`^ok \\d+ ${3 * n}$`, "m"));
    }
  }, 600_000);
});

/**
 * A quote of one paragraph whose depth changes from line to line (review of
 * L14, 2026-11-26): over the inline budget it was weighed by its characters
 * alone, but such a stretch keeps its markers and the parser opens their
 * quotes on every line. The weight fell as the note grew — 10 000 lines 200 M,
 * read as text; 20 000 lines 9.7 M, read formatted, and the index ran out of
 * 128 MB (on `main` as well: there is no note budget there).
 */
describe("a quote whose depth changes from line to line", () => {
  for (const [form, lines] of [["quotedepth", 20_000], ["mailthread", 40_000]] as const) {
    it(`${form}: weighs more as it grows, is read as text over the budget, and read under 128 MB`, () => {
      expect.hasAssertions();
      setNoteBudget(NOTE_BUDGET);
      const weight = (n: number) => {
        let total = 0;
        overBudgetInlineRanges(NOTE_FORMS[form](n), { note: (value) => (total = value) });
        return total;
      };
      expect(weight(lines), "twice the lines").toBeGreaterThan(weight(lines / 2));
      expect(weight(lines)).toBeGreaterThan(NOTE_BUDGET);
      expect(overBudgetInlineRanges(NOTE_FORMS[form](lines)).some((range) => range.block), "read as text").toBe(true);
      underHeap(form, lines);
    }, 300_000);
  }
});
