import { spawnSync } from "node:child_process";
import { afterAll, describe, expect, it } from "vitest";
import { atBlockEdges, NOTE_BUDGET, PIECE_SHARE, READER_READING, readAsTextParts, setNoteBudget, setPieceShare } from "../src/inlineParseBudget.ts";
import { analyzeNoteSource } from "../src/noteSource.ts";
import { parseMarkdownAst } from "../src/markdown-parser.ts";
import { extractLinksAndTags } from "../src/ast-scanner.ts";
import { readNoteLinks, renameNoteLinks } from "../src/linkRewrite.ts";
import { DESK, judge, judgeNote, JUDGED_BUDGETS, noteOf, PHONE, withBudget, WHOLE, type Facts } from "../scripts/perf/noteJudge.ts";
import { sweep } from "./sweep.ts";

/**
 * Forms the review of L14 found in round seven, read by every reader under
 * the budgets and judged against the note read whole (`noteJudge.ts`): what
 * is not reported as a part not read is read as the note read whole reads it.
 */

afterAll(() => {
  setNoteBudget(NOTE_BUDGET);
  setPieceShare(PIECE_SHARE);
});

const PHONE_AND_DESK = [[PHONE, PIECE_SHARE, false], [DESK, PIECE_SHARE, false]] as const;
const SMALL = [[20_000, 0.5, true], [60_000, 0.5, false], [150_000, 0.05, true], [PHONE, 0.05, false]] as const;
const links = (text: string) => extractLinksAndTags(parseMarkdownAst(text, { preserveObsidianSyntax: true }), text);

describe("a note whose leaf's kind its end decides", () => {
  // A definition over a paragraph of a thousand lines with an underline below: one leaf for the parser. The note of
  // 21 KB was read as nothing on every shell, even without a budget; `main` reads all of its links.
  const lines = (p: number) => Array.from({ length: p }, (_, i) => `line ${i} [[L${i}]] #t${i % 9}`).join("\n");
  const FORMS: Array<[string, string]> = [
    ["a definition, 700 lines, `---`", `[d1]: D1.md\n${lines(700)}\n---\n\nafter [[Z]]\n`],
    ["a definition, 1 000 lines, `---`", `[d1]: D1.md\n${lines(1_000)}\n---\n\nafter [[Z]]\n`],
    ["a definition, 2 000 lines, `---`", `[d1]: D1.md\n${lines(2_000)}\n---\n\nafter [[Z]]\n`],
    ["a definition with a title, 1 000 lines, `===`", `[d1]: <D1.md> "t"\n${lines(1_000)}\n===\n\nafter [[Z]]\n`],
    ["a heading, a definition, 1 000 lines, `---`, a heading", `# Notes\n\n[home]: https://example.org\n${lines(1_000)}\n---\n\n## Next\n\nmore [[Z]]\n`],
    ["a definition, a blank line, 1 000 lines, `---`", `[d1]: D1.md\n\n${lines(1_000)}\n---\n\nafter [[Z]]\n`],
    ["a footnote, 1 000 lines, `---`", `[^1]: a footnote\n${lines(1_000)}\n---\n\nafter [[Z]]\n`],
  ];

  it("is read by every reader on the phone and the desktop as the note read whole, and renamed so", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const [name, text] of FORMS) {
      const all = withBudget(WHOLE, () => links(text).links.length);
      for (const [budget] of PHONE_AND_DESK) {
        const read = withBudget(budget, () => ({ links: links(text).links.length, unread: readAsTextParts(text).unread.length, renamed: renameNoteLinks(text, new Map([["Z", "Y"]])).renamed }));
        if (read.links !== all || read.unread !== 0 || read.renamed !== 1) found.push(`${name} at ${budget}: ${JSON.stringify(read)} of ${all} links`);
      }
      for (const finding of judgeNote(text, PHONE_AND_DESK, false)) found.push(`${name}: ${finding}`);
    }
    expect(found).toEqual([]);
  }, 300_000);
});

describe("a line the parser marks lazy, indented as code", () => {
  // Behind an empty container line a line indented by four or more is lazy for the parser: it begins no indented
  // code there. A piece begun on it read it as code alone: `[[NotA]]` in code was a link, a rename wrote into the
  // code, or a link and a tag behind it were missing without a word.
  const pad = (unit: string) => {
    let text = unit;
    for (let i = 0; text.length < 5_200; i++) text += `\n\nDay ${i}: met [[P${i % 7}]] #day about *it* and [link](Q${i}.md).`;
    return text;
  };
  const UNITS = [
    ">\n      code [[NotA]]\n1. [^c]: 10) ```\n    \t   >> > [[NotA]]",
    ">\n    code?\n+ 10) 1. - -     \uFEFF    bom code [[NotA]]",
    ">\r    code?\r10) - ###\r\r        after [[L1310028]]",
    ">\n  \tindented\n10) >\n\n\t>   > word [[L1310015]]",
    ">\n    code\n- 10) ```\n      [[NotA]] inside",
    ">\n    code?\n10) - ###\n\n        after [[RealLink]] #real",
  ];

  it("begins no piece: every reader reads the note as the note read whole, under small budgets and the phone's", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const unit of UNITS) for (const finding of judgeNote(pad(unit), SMALL, false)) found.push(`${JSON.stringify(unit.slice(0, 30))}: ${finding}`);
    expect(found).toEqual([]);
  }, 300_000);

  const journal = (n: number) => Array.from({ length: n }, (_, i) => `- ${String(i % 24).padStart(2, "0")}:00 Met [[Person ${i % 30}]] about #meeting, *notes* here`);
  /** The unit at each of `around` places before and behind the first `bounds` piece boundaries of a journal at the phone's budget. */
  const placements = (unit: string, bounds: number, around: number) => {
    const items = journal(6_000);
    const base = items.join("\n") + "\n";
    const parts = withBudget(PHONE, () => readAsTextParts(base));
    const lineOf = (at: number) => base.slice(0, at).split("\n").length - 1;
    const found: string[] = [];
    let placed = 0;
    for (const bound of parts.pieces.map((piece) => lineOf(piece.from)).filter((line) => line > 0).slice(0, bounds)) {
      for (let d = -around; d <= around; d++) {
        const text = [...items.slice(0, bound + d), unit, ...items.slice(bound + d)].join("\n") + "\n";
        placed++;
        for (const finding of judgeNote(text, [[PHONE, PIECE_SHARE, false]], false)) found.push(`${bound + d}: ${finding}`);
      }
    }
    return { placed, found };
  };

  it("begins no piece at the phone's piece boundaries of a journal", () => {
    expect.hasAssertions();
    const { placed, found } = placements(UNITS[4], 1, 3);
    expect(placed).toBe(7);
    expect(found).toEqual([]);
  }, 300_000);

  sweep("begins no piece at 21 places around the phone's piece boundaries of a journal, and at 7 in two more forms", () => {
    expect.hasAssertions();
    for (const [unit, bounds, count] of [[UNITS[4], 3, 21], [UNITS[5], 1, 7], [UNITS[1], 1, 7]] as const) {
      const { placed, found } = placements(unit, bounds, 3);
      expect(placed).toBe(count);
      expect(found).toEqual([]);
    }
  }, 900_000);
});

describe("a line the parser marks lazy that begins a block in the quote it holds open", () => {
  // `> a`, then `</pre>`: the parser holds the quote open across the line and puts the html in it, which ends with the
  // quote. A piece begun on the line read the html on into the lines behind it: a link, an embed, a heading went
  // missing without a word (review of L14, round eight: seven generated notes worse than the head before).
  const pad = (unit: string) => {
    let text = unit;
    for (let i = 0; text.length < 5_200; i++) text += `\n\nDay ${i}: met [[P${i % 7}]] #day about *it* and [link](Q${i}.md).`;
    return text;
  };
  const quoted = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}| a ${i} | [[NotA]] |`).join("\n");
  const UNITS = [`${quoted("> > ", 13)}\n> </pre>\n>     <![CDATA[\n> [[NotA]]\n>\n>     ]]>`];

  it("begins no piece there: every reader reads the note as the note read whole, under small budgets and the phone's", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const unit of UNITS) for (const finding of judgeNote(pad(unit), SMALL, false)) found.push(`${JSON.stringify(unit.slice(0, 30))}: ${finding}`);
    expect(found).toEqual([]);
  }, 300_000);

  it("reads the seven generated notes of round eight as the note read whole", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const [seed, k] of [[52, 2706], [52, 306], [52, 3429], [53, 1044], [53, 3440], [55, 591], [56, 32]] as const) {
      for (const finding of judgeNote(noteOf(seed, k), JUDGED_BUDGETS, false)) found.push(`${seed}:${k}: ${finding}`);
    }
    expect(found).toEqual([]);
  }, 300_000);
});

describe("tags on the next line of an item with brackets", () => {
  // A tag is read on the line the parser leaves its markers and indent out of; a definition anywhere in the note made
  // the index read none of them on the phone (0 of 6 000), and no part was said to be unread.
  const FORMS = [
    (i: number) => `- Meeting ${i} [see notes]\n  follow up #project${i % 20}`,
    (i: number) => `- Item ${i} with [a link][ref]\n  and #tag${i % 9}`,
    (i: number) => `- [ ] task ${i} [ctx]\n  #todo${i % 5}`,
  ];
  const note = (form: (i: number) => string, n: number) => Array.from({ length: n }, (_, i) => form(i)).join("\n") + `\n\n[ref]: https://example.org\n`;

  it("are read on the phone and the desktop as in the note read whole, with a definition in the note", () => {
    expect.hasAssertions();
    for (const form of FORMS) {
      const text = note(form, 1_500);
      for (const budget of [PHONE, DESK]) expect(withBudget(budget, () => links(text).tags.length), `${form(0)} ${budget}`).toBe(1_500);
    }
  }, 300_000);

  it("are read so where the note's lines end in CRLF or CR", () => {
    expect.hasAssertions();
    // The node keeps the note's line ends as written: a line counted and ended at LF alone kept a CR at its end and
    // never met the note's line, and every such tag was left out (round eight: tags missing in notes written on Windows).
    // Read in pieces (the small budgets): a piece that does not see the note's definition reads its tags by their place.
    // The last form: the tag on a middle line of its text, where a line ended at LF alone kept the CR of CRLF.
    for (const form of [...FORMS, (i: number) => `- Meeting ${i} [see notes]\n  follow up #project${i % 20}\n  and more`]) {
      for (const end of ["\r\n", "\r"]) {
        const text = note(form, 1_500).replace(/\n/g, end);
        for (const [budget, share, flag] of SMALL) {
          expect(withBudget(budget, () => links(text).tags.length, [share, flag]), `${JSON.stringify(end)} ${form(0)} ${budget}`).toBe(1_500);
        }
      }
    }
  }, 300_000);

  sweep("are read on the phone as in the note read whole in a journal of 6 000 items", () => {
    expect.hasAssertions();
    for (const form of FORMS) {
      const text = note(form, 6_000);
      expect(withBudget(PHONE, () => ({ tags: links(text).tags.length, unread: readAsTextParts(text).unread.length })), form(0)).toEqual({ tags: 6_000, unread: 0 });
    }
  }, 900_000);
});

describe("what the reading view adopts of the note's budget", () => {
  // The index reads `[^c]: x` as a definition and a paragraph, the reading view as a footnote that holds an HTML
  // block on over the blank line. A block of the note's budget that ended with the index's paragraph ended inside
  // that HTML block: read alone from there, its rest was indented code (round eight, 615 notes of the reading view).
  it("moves a block read as text out to the reading view's block edges, and only ever makes it larger", () => {
    expect.hasAssertions();
    const text = "[^c]: x\n    <pre>\n    a [[A]]\n\n    # nothead\n</script>\n\nafter [[B]]\n";
    const to = text.indexOf("\n\n");
    const script = text.indexOf("</script>") + "</script>".length;
    expect(atBlockEdges(text, [{ from: 0, to, block: true }], READER_READING)).toEqual([{ from: 0, to: script, block: true }]);
    const after = text.indexOf("after");
    expect(atBlockEdges(text, [{ from: after, to: text.length - 1, block: true }], READER_READING)).toEqual([{ from: after, to: text.length - 1, block: true }]);
    expect(atBlockEdges(text, [{ from: 8, to: 20 }], READER_READING)).toEqual([{ from: 8, to: 20 }]);
  });

  it("moves a block read as text back to the line behind a blank line where a block begins", () => {
    expect.hasAssertions();
    // The index's block begins on a paragraph's second line, where the reading view's grammar begins no block: its
    // stand-in would go on with the line in front of it. The block begins where that paragraph begins (round eight's
    // correction, its front half; mutation R8M-13 of the review lived).
    const text = "intro [[I]]\n\npara one [[A]]\npara two [[B]]\n\nafter [[C]]\n";
    const second = text.indexOf("para two");
    const end = text.indexOf("\n\nafter");
    expect(atBlockEdges(text, [{ from: second, to: end, block: true }], READER_READING)).toEqual([{ from: text.indexOf("para one"), to: end, block: true }]);
  });

  it("reads the notes found in round eight's sample as the note read whole, the reading view with them", () => {
    expect.hasAssertions();
    const found: string[] = [];
    for (const [seed, k] of [[52, 62], [52, 189], [52, 252], [53, 157], [53, 312], [51, 1218], [57, 3103], [54, 2421], [61, 9]] as const) {
      for (const finding of judgeNote(noteOf(seed, k), JUDGED_BUDGETS, true)) found.push(`${seed}:${k}: ${finding}`);
    }
    expect(found).toEqual([]);
  }, 300_000);
});

describe("what a definition outside a piece may change in a heading", () => {
  // A heading read in a piece over a place a definition outside it may change (`[^c]`: a footnote's call in the note,
  // text in the piece) is listed as the piece reads it — as written — and its place is reported unread. Until round
  // eight it was left out, and the outline, a jump and an embed of its section lost it without a word (seed 51, note
  // 1218; seed 57, note 3103).
  it("lists every heading of the note read whole at its place, as written where a definition outside may change it", () => {
    expect.hasAssertions();
    const missing: string[] = [];
    for (const [seed, k] of [[51, 1218], [57, 3103]] as const) {
      const note = noteOf(seed, k);
      const whole = withBudget(WHOLE, () => analyzeNoteSource(note).headings);
      for (const [budget, share, alone] of JUDGED_BUDGETS) {
        const read = withBudget(budget, () => analyzeNoteSource(note).headings, [share, alone]);
        const unread = withBudget(budget, () => readNoteLinks(note).unread, [share, alone]);
        for (const heading of whole) {
          // Over a part reported unread a heading may be missing (the budget did not read it) or read as written.
          if (unread.some((part) => part.from < heading.to && heading.from < part.to)) continue;
          const listed = read.find((each) => each.from === heading.from && each.level === heading.level);
          if (!listed) missing.push(`${seed}:${k} under ${budget}: ${JSON.stringify(heading.text)} missing`);
          else if (listed.text !== heading.text) missing.push(`${seed}:${k} under ${budget}: ${JSON.stringify(listed.text)} for ${JSON.stringify(heading.text)} with no part reported unread`);
        }
      }
    }
    expect(missing).toEqual([]);
  }, 120_000);

  it("lets the judge find a heading missing where a part reported unread stands anywhere in it", () => {
    expect.hasAssertions();
    const facts = (headings: string[], unread: Facts["unread"] = [], ends: Record<string, number> = {}): Facts => ({ index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings, headingEnds: ends, blockIds: [], unread, ranges: [], reader: [], readerRanges: [], pieces: 0, blocks: 0, editorUnread: [] });
    const note = "x".repeat(100);
    expect(judge(note, facts([], [{ from: 20, to: 24 }]), facts(["10:1:A [c]"], [], { "10:1:A [c]": 30 }))).toEqual([]);
    expect(judge(note, facts([], [{ from: 40, to: 44 }]), facts(["10:1:A [c]"], [], { "10:1:A [c]": 30 }))).toEqual(["SILENT-MISSING-HEADING 10:1:A [c]"]);
  });

  it("lets a heading listed as written stand over a part reported unread, and only there", () => {
    expect.hasAssertions();
    const facts = (headings: string[], unread: Facts["unread"] = [], ends: Record<string, number> = {}): Facts => ({ index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings, headingEnds: ends, blockIds: [], unread, ranges: [], reader: [], readerRanges: [], pieces: 0, blocks: 0, editorUnread: [] });
    const note = "x".repeat(100);
    const whole = facts(["10:1:A"], [], { "10:1:A": 30 });
    expect(judge(note, facts(["10:1:A [^c]"], [{ from: 20, to: 24 }], { "10:1:A [^c]": 30 }), whole)).toEqual([]);
    expect(judge(note, facts(["10:1:A [^c]"], [{ from: 40, to: 44 }], { "10:1:A [^c]": 30 }), whole)).toEqual(["EXTRA-HEADING 10:1:A [^c] 1/0", "SILENT-MISSING-HEADING 10:1:A"]);
  });
});

describe("the judge's block ids and the places reported unread", () => {
  // A block id is read where its `^id` stands. A list whose first item a piece holds, its id on a line the budget left
  // unread, is reported there, wherever the list begins: the judge named it missing silently (round ten, seeds 80 to 87,
  // 17 notes under 60 000), with the id in a part the notice names.
  const facts = (blockIds: string[], unread: Facts["unread"] = [], markers: Record<string, number> = {}): Facts => ({ index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings: [], blockIds, blockIdMarkers: markers, unread, ranges: [], reader: [], readerRanges: [], pieces: 0, blocks: 0, editorUnread: [] });
  const note = `${"x".repeat(50)} ^r1${"y".repeat(50)}`;

  it("lets an id be missing where its marker stands in a part reported unread, and only there", () => {
    expect.hasAssertions();
    const whole = facts(["0:r1"], [], { "0:r1": 50 });
    expect(judge(note, facts([], [{ from: 45, to: 60 }]), whole)).toEqual([]);
    expect(judge(note, facts([], [{ from: 55, to: 60 }]), whole)).toEqual(["SILENT-MISSING-BLOCKID 0:r1"]);
  });
});

describe("the judge's reading view over a place the link reader reports unread", () => {
  // The reading view's notice names what `readAsTextParts` reports, not the places the link reader reports for a
  // definition elsewhere (`definitionReach.ts`). A node of the view that begins there is compared: one missing or extra
  // there is a difference the view does not name (round ten; the view now reads those definitions as read whole).
  const facts = (reader: string[], unread: Facts["unread"] = []): Facts => ({ index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings: [], blockIds: [], unread, ranges: [], reader, readerRanges: [], pieces: 0, blocks: 0, editorUnread: [] });
  const note = "x".repeat(100);
  const there = [{ from: 10, to: 18 }];

  it("names a node read whole there and missing under the budget, one extra there, and a pair moved there", () => {
    expect.hasAssertions();
    expect(judge(note, facts([], there), facts(["paragraph:10:60"]))).toEqual(["READER-MISSING paragraph:10:60"]);
    expect(judge(note, facts(["paragraph:14:60"], there), facts([]))).toEqual(["READER-EXTRA paragraph:14:60"]);
    expect(judge(note, facts(["paragraph:14:60"], there), facts(["paragraph:10:60"]))).toEqual(["READER-MISSING paragraph:10:60", "READER-EXTRA paragraph:14:60"]);
  });
});

describe("the judge's comparison of the reading view", () => {
  // A node the view draws up to a part it reads as text — an item, a quote, a code block whose rest the budget reads
  // as text — is compared up to where that part begins: read whole the node runs on, under the budget its rest is the
  // part. It was not compared read whole and counted as extra under the budget (round eight).
  const facts = (reader: string[], readerRanges: Facts["readerRanges"] = []): Facts => ({ index: [], tags: [], props: "", links: [], renamed: "", renamedCount: 0, unplaced: 0, headings: [], blockIds: [], unread: [], ranges: [], reader, readerRanges, pieces: 0, blocks: 0, editorUnread: [] });
  const note = `${"x".repeat(107)}\n\n${"y".repeat(200)}`;
  const part = [{ from: 109, to: 309 }];

  it("takes a node drawn up to a part read as text for the node read whole, cut where the part begins", () => {
    expect.hasAssertions();
    expect(judge(note, facts(["listItem:80:107", "code:90:107"], part), facts(["listItem:80:250", "code:90:250"]))).toEqual([]);
    // A node that ends behind the blanks of its last line ends where they begin: an HTML block in an item whose next
    // item begins behind a blank line.
    expect(judge(note, facts(["html:80:107"]), facts(["html:80:109"]))).toEqual([]);
  });

  it("names a node that ends elsewhere, one missing, and one extra", () => {
    expect.hasAssertions();
    expect(judge(note, facts(["listItem:80:100"], part), facts(["listItem:80:250"]))).toEqual(["READER-MISSING listItem:80:107", "READER-EXTRA listItem:80:100"]);
    expect(judge(note, facts([], part), facts(["listItem:80:250"]))).toEqual(["READER-MISSING listItem:80:107"]);
    expect(judge(note, facts(["blockquote:10:50"], part), facts([]))).toEqual(["READER-EXTRA blockquote:10:50"]);
    // What begins in the part is not compared.
    expect(judge(note, facts([], part), facts(["paragraph:120:200"]))).toEqual([]);
  });
});

describe("the gate of the review, at a fixed seed", () => {
  // The judge the reports are gated by (`noteJudgeRun.ts`; thousands by hand in the performance workflow, form `judge` of `least_heap_jobs`): a part of it
  // with a fixed seed, the block stage in windows of 2 to 21 lines and every reader under four budgets.
  sweep("judges notes 0 to 40 of seed 61 without a finding", () => {
    expect.hasAssertions();
    const run = spawnSync(process.execPath, ["--import", "tsx", "scripts/perf/noteJudgeRun.ts", "--seed", "61", "--from", "0", "--to", "40"], { cwd: new URL("..", import.meta.url).pathname, encoding: "utf8", timeout: 900_000 });
    expect(run.stdout.split("\n").filter((line) => line.startsWith("seed=") || line.startsWith("DONE")).join("\n")).toMatch(/^DONE seed=61 notes 0\.\.39 \(40\) findings=0 /);
    expect(run.status).toBe(0);
  }, 900_000);
});
