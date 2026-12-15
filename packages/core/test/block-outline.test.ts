import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NOTE_BUDGET, setNoteBudget } from "../src/inlineParseBudget.ts";
import { analyzeNoteOutline, blockNoteOutline, readNoteOutline, type NoteOutlineNode } from "../src/noteSource.ts";
import { mixedNote, rng } from "../scripts/perf/blockStageNotes.ts";
import { journalNote } from "./journalNotes.ts";

/**
 * The journal reads a note's outline from the parser's block stage where the note's budget reads blocks as text
 * (`readNoteOutline`, finding journal-eintrag-sehr-gross, 2026-12-15). Within the budget it reads the tree, as it
 * always did; this file holds the two to each other over notes of every kind, read both ways: every heading with its
 * level and text, every list with the first and last line of each item, in order, the other blocks between them as
 * runs. That is what the journal takes from an outline (`journal.ts`, `parseSection`).
 */

const lineOf = (raw: string, at: number): number => {
  let line = 1;
  for (let i = 0; i < at && i < raw.length; i++) {
    const code = raw.charCodeAt(i);
    if (code === 0x0a || (code === 0x0d && raw.charCodeAt(i + 1) !== 0x0a)) line++;
  }
  return line;
};

/** What the journal reads of an outline: headings and lists in full, the blocks between them as one run each. */
function journalView(raw: string, nodes: readonly NoteOutlineNode[]): string[] {
  const view: string[] = [];
  const last = (node: { from: number; to: number }) => lineOf(raw, Math.max(node.from, node.to - 1));
  for (const node of nodes) {
    if (node.type === "heading") view.push(`heading ${node.line} to ${last(node)} h${node.level} ${JSON.stringify(node.uncertain ? `? ${node.text}` : node.alternative === undefined ? node.text : `${node.text} | ${node.alternative}`)}`);
    else if (node.type === "list") view.push(`list ${node.line}: ${(node.items ?? []).map((item) => `${item.line}-${last(item)}`).join(" ")}`);
    else if (view[view.length - 1] !== "block") view.push("block");
  }
  return view;
}

/**
 * Whether the block stage's outline reads as the tree's: alike line for line, but where a heading of the block stage
 * carries two readings (`NoteOutlineNode.alternative`), the tree's text is one of them — the journal takes such a
 * heading as its own only where both readings agree (`journal.ts`).
 */
function sameReading(tree: string[], blocks: string[]): boolean {
  if (tree.length !== blocks.length) return false;
  return tree.every((line, i) => {
    if (line === blocks[i]) return true;
    const t = /^(heading .* h\d) (".*")$/.exec(line);
    // A heading whose text is not known: the journal takes it for no heading whose letters its lines do not hold.
    const unsure = /^(heading .* h\d) "\? (.*)"$/.exec(blocks[i]);
    if (t && unsure && t[1] === unsure[1]) {
      const letters = (value: string) => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
      return letters(JSON.parse(`"${unsure[2]}"`)).includes(letters(JSON.parse(t[2]) as string));
    }
    const b = /^(heading .* h\d) "(.*) \| (.*)"$/.exec(blocks[i]);
    if (!t || !b || t[1] !== b[1]) return false;
    const text = JSON.parse(t[2]) as string;
    return [JSON.parse(`"${b[2]}"`), JSON.parse(`"${b[3]}"`)].includes(text);
  });
}

describe("the outline from the block stage reads what the tree reads", () => {
  // The tree the outline is held to is the whole note's, as `v0.9.2` read every note: with the budget off.
  beforeEach(() => setNoteBudget(Number.MAX_SAFE_INTEGER));
  afterEach(() => setNoteBudget(NOTE_BUDGET));
  it("over daily notes as people write them", () => {
    expect.hasAssertions();
    const r = rng(20261215);
    const found: string[] = [];
    for (let k = 0; k < 1500 && found.length < 3; k++) {
      const raw = journalNote(r);
      const tree = journalView(raw, analyzeNoteOutline(raw));
      const blocks = journalView(raw, blockNoteOutline(raw).nodes);
      if (!sameReading(tree, blocks)) found.push(`${JSON.stringify(raw)}\n tree   ${JSON.stringify(tree)}\n blocks ${JSON.stringify(blocks)}`);
    }
    expect(found).toEqual([]);
  }, 300_000);

  it("over notes with containers drawn one into the other", () => {
    expect.hasAssertions();
    const r = rng(77);
    const found: string[] = [];
    for (let k = 0; k < 400 && found.length < 3; k++) {
      const raw = mixedNote(r);
      const tree = journalView(raw, analyzeNoteOutline(raw));
      const blocks = journalView(raw, blockNoteOutline(raw).nodes);
      if (!sameReading(tree, blocks)) found.push(`${JSON.stringify(raw.slice(0, 2000))}\n tree   ${JSON.stringify(tree)}\n blocks ${JSON.stringify(blocks)}`);
    }
    expect(found).toEqual([]);
  }, 300_000);

  it("reads a note within its budget from its tree", () => {
    expect.hasAssertions();
    setNoteBudget(NOTE_BUDGET);
    const raw = "# Tag\n\n## Journal\n\n- 09:00 a\n";
    expect(readNoteOutline(raw).nodes).toEqual(analyzeNoteOutline(raw));
  });
});
