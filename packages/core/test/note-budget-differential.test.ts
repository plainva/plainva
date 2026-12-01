import { afterAll, describe, expect, it } from "vitest";
import { NOTE_BUDGET, PIECE_SHARE, overBudgetInlineRanges, readAsTextParts, setNoteBudget, setPieceShare, type BoundedRange } from "../src/inlineParseBudget.ts";
import { parseMarkdownAst } from "../src/markdown-parser.ts";
import { extractLinksAndTags } from "../src/ast-scanner.ts";
import { readNoteLinks, renameNoteLinks } from "../src/linkRewrite.ts";
import { analyzeNoteSource } from "../src/noteSource.ts";
import { extractFrontmatter } from "../src/metadata-extractor.ts";
import { BLOCKS, noteOfBlocks, REVIEW_BLOCKS, ROUND_SEVEN_BLOCKS } from "../scripts/perf/noteBlocks.ts";
import { sweep } from "./sweep.ts";

/**
 * Small notes of building blocks, each read with budgets that make part of it
 * formatted, part read in pieces and part not read at all — every block a
 * piece of its own, and 15, 30, 50, 70 and 90 percent of the note's weight —
 * against the same note read whole (the yardstick of the review of L14,
 * 2026-11-26, round two):
 *
 * 1. every link read (its places, target, kind, whether it stands in a label
 *    or a table) is the note read whole's;
 * 2. every link of the note read whole is read so, or stands where nothing
 *    is read (`NoteLinks.unread`);
 * 3. a rename is the note read whole's byte for byte, except where nothing is
 *    read, where the note's own text stays;
 * 4. the tags, the headings, the block ids and the properties are the note
 *    read whole's, both ways: one more is a finding, and so is one fewer,
 *    unless it stands where nothing is read (review of L14, 2026-12-01: a
 *    heading in a list item lost most of a journal's links and tags, and no
 *    part was said to be unread).
 *
 * Blocks are joined by blank lines, and in every third note by line ends
 * alone, so that a block read as text stands right beside the next.
 *
 * The blocks are those a reading in parts may read otherwise than the note
 * whole: references and the definitions they need in every kind of block,
 * labels over lines and in quotes, `[ ^x]`, references in a link's text, wiki
 * links in a reference's text, definitions over three lines and over 4 096
 * characters, a note that begins indented — in every one of the sixteen
 * wrappings of CRLF, a properties block, a byte order mark and an unclosed
 * `---`.
 */

afterAll(() => {
  setNoteBudget(NOTE_BUDGET);
  setPieceShare(PIECE_SHARE);
});

const SECONDS = 1000;
const POOL = [...BLOCKS, ...REVIEW_BLOCKS, ...ROUND_SEVEN_BLOCKS];
const RENAMES = new Map([
  ["x.md", "y.md"],
  ["A", "B"],
  ["Target", "Tbrget"],
  ["Target.md", "Tbrget.md"],
  ["def.md", "deg.md"],
]);

function random(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function weightOf(note: string): number {
  let total = 0;
  setNoteBudget(Number.MAX_SAFE_INTEGER);
  overBudgetInlineRanges(note, { note: (value) => (total = value) });
  return total;
}

const inAny = (ranges: readonly BoundedRange[], at: number) => ranges.some((range) => range.from <= at && at < range.to);
const meets = (ranges: readonly BoundedRange[], from: number, to: number) => ranges.some((range) => range.from < Math.max(to, from + 1) && from < range.to);

function facts(note: string) {
  const read = readNoteLinks(note);
  const ast = parseMarkdownAst(note, { preserveObsidianSyntax: true });
  const source = analyzeNoteSource(note);
  const properties = extractFrontmatter(ast);
  return {
    unread: read.unread,
    links: read.links.map((link) => ({ at: link.start, key: `${link.type} ${link.target} ${link.start}-${link.end} ${link.targetStart}-${link.targetEnd} label=${link.inLabel} table=${link.inTable}` })),
    renamed: renameNoteLinks(note, RENAMES).content,
    tags: extractLinksAndTags(ast, note).tags.map((tag) => tag.name),
    // A heading's text may hold a place nothing is read in (a reference whose definition the piece did not see): it is
    // the note read whole's wherever its range meets none.
    headings: source.headings.map((heading) => ({ at: heading.from, to: heading.to, key: `${heading.level} ${heading.text} ${heading.from}-${heading.to}` })),
    blockIds: source.blocks.map((block) => ({ at: block.markerFrom, to: block.markerTo, key: `${block.id} ${block.from}-${block.to} ${block.markerFrom}` })),
    properties: JSON.stringify(properties.success ? properties.data : null),
  };
}

/** Whether `#name` stands in a part nothing is read in: a tag there may be missing. */
const tagUnread = (note: string, unread: readonly BoundedRange[], name: string) => {
  for (let at = note.indexOf(`#${name}`); at >= 0; at = note.indexOf(`#${name}`, at + 1)) if (inAny(unread, at)) return true;
  return false;
};

/** What the reading at the budget `mode` holds that the note read whole does not: one line a finding. */
function findings(note: string, mode: string): { found: string[]; parts: { pieces: number; unread: number } } {
  setNoteBudget(Number.MAX_SAFE_INTEGER);
  const whole = facts(note);
  if (mode === "apart") {
    setPieceShare(1e12, true);
    setNoteBudget(1);
  } else setNoteBudget(Math.max(1, Math.floor(weightOf(note) * Number(mode))));
  try {
    const head = facts(note);
    const parts = readAsTextParts(note);
    const found: string[] = [];
    const wholeKeys = new Set(whole.links.map((link) => link.key));
    const headKeys = new Set(head.links.map((link) => link.key));
    for (const link of head.links) if (!wholeKeys.has(link.key)) found.push(`a link the note read whole does not have: ${link.key}`);
    for (const link of whole.links) if (!headKeys.has(link.key) && !inAny(head.unread, link.at)) found.push(`a link lost without a word: ${link.key}`);
    if (head.renamed.length !== note.length) found.push("the rename changed the note's length");
    else
      for (let i = 0; i < note.length; i++)
        if (head.renamed[i] !== (inAny(head.unread, i) ? note[i] : whole.renamed[i])) {
          found.push(`the rename differs at ${i}: ${JSON.stringify(head.renamed.slice(Math.max(0, i - 20), i + 30))} for ${JSON.stringify(whole.renamed.slice(Math.max(0, i - 20), i + 30))}`);
          break;
        }
    const left = [...whole.tags];
    for (const tag of head.tags) {
      const at = left.indexOf(tag);
      if (at < 0) found.push(`a tag the note read whole does not have: ${tag}`);
      else left.splice(at, 1);
    }
    for (const tag of left) if (!tagUnread(note, head.unread, tag)) found.push(`a tag lost without a word: ${tag}`);
    for (const kind of ["headings", "blockIds"] as const) {
      const wholeKeys = new Set(whole[kind].map((fact) => fact.key));
      const headKeys = new Set(head[kind].map((fact) => fact.key));
      for (const fact of head[kind]) if (!wholeKeys.has(fact.key) && !meets(head.unread, fact.at, fact.to)) found.push(`${kind}: one the note read whole does not have: ${fact.key}`);
      for (const fact of whole[kind]) if (!headKeys.has(fact.key) && !meets(head.unread, fact.at, fact.to)) found.push(`${kind}: one lost without a word: ${fact.key}`);
    }
    if (head.properties !== whole.properties && !inAny(head.unread, 0)) found.push(`the properties differ: ${head.properties.slice(0, 120)} for ${whole.properties.slice(0, 120)}`);
    return { found, parts: { pieces: parts.pieces.length, unread: head.unread.length } };
  } finally {
    setPieceShare(PIECE_SHARE);
    setNoteBudget(NOTE_BUDGET);
  }
}

describe("a note of building blocks read in parts against the note read whole", () => {
  // Seeds 7 and 11 of 160 notes each are sweeps; seed 5 of 32 notes, every wrapping twice, holds the rule in the hooks.
  for (const [seed, trials, test] of [[7, 160, sweep], [11, 160, sweep], [5, 32, it]] as const) {
    test(`reads what it reads as the note read whole, and says where it does not (seed ${seed})`, () => {
      expect.hasAssertions();
      const covered = { readings: 0, pieces: 0, unread: 0 };
      const wrappings = new Set<number>();
      for (let trial = 0; trial < trials; trial++) {
        const r = random(seed * 100_003 + trial);
        const blocks = Array.from({ length: 2 + Math.floor(r() * 9) }, () => POOL[Math.floor(r() * POOL.length)]);
        const wrap = trial % 16;
        wrappings.add(wrap);
        const note = noteOfBlocks(trial % 3 === 2 ? [blocks.join("\n")] : blocks, wrap);
        for (const mode of ["apart", "0.15", "0.3", "0.5", "0.7", "0.9"]) {
          const { found, parts } = findings(note, mode);
          covered.readings++;
          if (parts.pieces > 0) covered.pieces++;
          if (parts.unread > 0) covered.unread++;
          expect(found, `trial ${trial}, wrapping ${wrap}, budget ${mode}: ${JSON.stringify(blocks).slice(0, 600)}`).toEqual([]);
        }
      }
      // Every wrapping, and readings with pieces and with parts not read among them.
      expect(wrappings.size).toBe(16);
      expect(covered.pieces).toBeGreaterThan(covered.readings / 4);
      expect(covered.unread).toBeGreaterThan(covered.readings / 4);
    }, 600 * SECONDS);
  }
});
