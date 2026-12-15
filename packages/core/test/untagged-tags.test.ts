import { afterEach, describe, expect, it } from "vitest";
import { extractLinksAndTags } from "../src/ast-scanner.ts";
import { NOTE_BUDGET, readAsTextParts, setNoteBudget } from "../src/inlineParseBudget.ts";
import { readNoteLinks } from "../src/linkRewrite.ts";
import { parseMarkdownAst } from "../src/markdown-parser.ts";

/**
 * Tags in a paragraph that asks the parser for a label (`[^1]`, `[WIP]`, `[!tip]`), in a note its budget reads in
 * pieces. The index takes such a tag only where it reads alike under every definition (`fixedTag`); every other one
 * stands in a part reported unread (`DefinitionReach.unfixed`), never missing without a word. Review of L14, round
 * nine, SP-A: `#to_do`, `#_t` and a tag behind `\*` or `\[` were missing on the phone — 3 035 of 6 000 in the callouts
 * of the smallest form, none at all in a list with a footnote's call — and nothing was reported. The table of that
 * report, form by form and spelling by spelling: as many tags as the note read whole, or each missing one reported.
 */

afterEach(() => setNoteBudget(NOTE_BUDGET));

const spellings = ["t", "to_do", "_t", "__t", "t_x", "a-b", "p/q", "grün"];
const forms: Record<string, (n: number, tag: (i: number) => string) => string> = {
  "callout, tag in front of a link": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `> [!tip] Title ${i}\n> body ${i} #${tag(i)} and [x](X${i}.md)`).join("\n\n")}\n\n[^1]: A footnote.\n`,
  "callout with a footnote's call": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `> [!note] Day ${i}\n> did it #${tag(i)} see[^1] and [[W]]`).join("\n\n")}\n\n[^1]: A footnote.\n`,
  "item with a bracketed word": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- [WIP] item ${i} #${tag(i)} see [[W]]`).join("\n")}\n\n[^1]: A footnote.\n`,
  "item with a footnote's call": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- item ${i} #${tag(i)} see the note[^1] and [[W]]`).join("\n")}\n\n[^1]: A footnote.\n`,
  "item behind an escape": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- \\* item ${i} #${tag(i)} and [x](X${i}.md) [^1]`).join("\n")}\n\n[^1]: A footnote.\n`,
  "item behind an escaped bracket": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- met \\[[P${i}]] about #${tag(i)} [^1]`).join("\n")}\n\n[^1]: A footnote.\n`,
  "item behind a character reference": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- Tom &amp; Jerry ${i} #${tag(i)} [^1]`).join("\n")}\n\n[^1]: A footnote.\n`,
  // A named reference the placing does not know: the tag's place is not found, and the stretch of its text is reported.
  "item behind a reference not placed": (n, tag) => `Intro.[^1]\n\n${Array.from({ length: n }, (_, i) => `- wait&hellip; ${i} #${tag(i)} [^1]`).join("\n")}\n\n[^1]: A footnote.\n`,
};

const tagsOf = (note: string) => extractLinksAndTags(parseMarkdownAst(note, { preserveObsidianSyntax: true }), note).tags.map((tag) => tag.name);

/** What of one spelling's tags the note's budget reads, against the note read whole, and how many of the missing it reports. */
function judged(note: string, budget: number, spelling: string): { whole: number; read: number; reported: number; pieces: number } {
  setNoteBudget(Number.MAX_SAFE_INTEGER);
  const whole = tagsOf(note).length;
  setNoteBudget(budget);
  const read = tagsOf(note).length;
  const unread = readNoteLinks(note).unread;
  let reported = 0;
  for (let i = note.indexOf(`#${spelling}`); i >= 0; i = note.indexOf(`#${spelling}`, i + 1)) if (unread.some((range) => range.from <= i && i < range.to)) reported++;
  return { whole, read, reported, pieces: readAsTextParts(note).pieces.length };
}

describe("tags beside a bracket that asks for a label, in a note read in pieces", () => {
  it("are as many as the note read whole, or each missing one stands in a part reported unread", () => {
    expect.hasAssertions();
    // A tenth of the phone's budget: the notes of 600 blocks read in pieces as those of 6 000 do on the phone.
    for (const [name, form] of Object.entries(forms)) {
      for (const spelling of spellings) {
        const note = form(600, (i) => `${spelling}${i % 9}`);
        const { whole, read, reported, pieces } = judged(note, NOTE_BUDGET / 10, spelling);
        const where = `${name}, #${spelling}: whole ${whole}, read ${read}, reported ${reported}`;
        expect(pieces, `${where}: read in pieces`).toBeGreaterThan(0);
        expect(whole, where).toBe(600);
        expect(read >= whole || reported >= whole - read, where).toBe(true);
      }
    }
  }, 300_000);

  it("takes a tag with a `_` within its name, and one behind an escape, where the note read whole does (the phone, 6 000 callouts)", () => {
    expect.hasAssertions();
    for (const spelling of ["to_do", "p/q"]) {
      const note = forms["callout, tag in front of a link"](6_000, (i) => `${spelling}${i % 9}`);
      const { whole, read } = judged(note, NOTE_BUDGET, spelling);
      expect({ whole, read }, spelling).toEqual({ whole: 6_000, read: 6_000 });
    }
    const escaped = forms["item behind an escape"](6_000, (i) => `t${i % 9}`);
    expect(judged(escaped, NOTE_BUDGET, "t")).toMatchObject({ whole: 6_000, read: 6_000 });
  }, 300_000);
});
