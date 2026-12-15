import { afterEach, describe, expect, it } from "vitest";
import { judgeNote, noteOf } from "../scripts/perf/noteJudge.ts";
import { NOTE_BUDGET, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { planBlockLink } from "../src/noteSource.ts";

afterEach(() => setNoteBudget(NOTE_BUDGET));

describe("the reading view beside a block it reads as text", () => {
  it("reads a call whose definition stands in that block as the note read whole does (the judge's notes)", () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-4: `[^c]:` stood in a block the reading view read as text, `- [ ] [^c] …` beside it
    // read `[^c]` as text, and the item's paragraph began four characters later than in the note read whole — 24
    // findings of the judge in 30 000 notes. The reading view takes the definitions of such a block along
    // (`boundMarkdownInRanges`, `definitions`).
    const notes = [[70, 1882], [70, 2020], [70, 3409], [74, 1935], [75, 55], [75, 939], [76, 2982], [76, 64], [77, 1246], [77, 233]] as const;
    for (const [seed, k] of notes) {
      expect(judgeNote(noteOf(seed, k), undefined, true).filter((finding) => finding.includes("READER")), `seed ${seed} note ${k}`).toEqual([]);
    }
  }, 300_000);
});

describe("copying a link to a heading whose text a definition may change", () => {
  it("refuses where the heading is read as written, and names it as the note reads it elsewhere", () => {
    expect.hasAssertions();
    // Review of L14, round nine, F-5: the heading was listed as written (`text[^1] #t2`), and "copy link" put that
    // text into the link where `main` put the heading as it reads.
    // A heading in an item of a list read in pieces, its footnote's definition outside the piece: listed as written.
    const heavy = (n: number) => Array.from({ length: n }, (_, i) => `- item ${i} #t${i % 9} and [x](X${i}.md)`).join("\n");
    const note = `# Top\n\n${heavy(3_000)}\n- ## Plan text[^1] #t2\n${heavy(3_000)}\n\n[^1]: A footnote.\n`;
    const at = note.indexOf("- ## Plan");
    setNoteBudget(NOTE_BUDGET);
    expect(readAsTextParts(note).pieces.some((piece) => piece.from <= at && at < piece.to), "the heading stands in a piece").toBe(true);
    expect(planBlockLink(note, at)).toEqual({ kind: "refused", reason: "unsupported" });
    expect(planBlockLink(note, note.indexOf("# Top"))).toEqual({ kind: "heading", text: "Top" });
    setNoteBudget(Number.MAX_SAFE_INTEGER);
    expect(planBlockLink(note, at), "read whole").toEqual({ kind: "heading", text: "Plan text #t2" });
  }, 120_000);
});
