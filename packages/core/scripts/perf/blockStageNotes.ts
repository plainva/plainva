/**
 * Random notes for the block stage's measure (`blockStage.ts`): the windows it
 * reads a note in, against the note read in one window. Shared by its test
 * (`test/block-stage.test.ts`) and the search of the performance workflow
 * (`block-stage-search.ts`), which draws them with a new seed each run.
 */
import { lineStartsOf, readNoteBlocks, type BlockReading, type BlockStageStats, type NoteBlocks } from "../../src/blockStage.ts";
import { BLOCKS, REVIEW_BLOCKS } from "./noteBlocks.ts";
import { NOTE_FORMS } from "./note-budget.ts";

export const NOTE: BlockReading = { tables: true, properties: true };
export const READER: BlockReading = { tables: true, properties: false };

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** The containers a block is put into: the first line's marker, and the marker of the lines after it. */
const CONTAINERS: ReadonlyArray<readonly [string, string]> = [
  ["> ", "> "],
  [">", ">"],
  ["> [!note]\n> ", "> "],
  ["- ", "  "],
  ["* ", "  "],
  ["1. ", "   "],
  ["2) ", "   "],
  ["-\t", "\t"],
  ["\t- ", "\t  "],
  ["[^n]: ", "    "],
  ["  - ", "    "],
  ["> - ", ">   "],
  ["- > ", "  > "],
  ["1. > ", "   > "],
  ["> 1. ", ">    "],
];

/** `block` in `depth` containers drawn at random, one into the other, each of its later lines lazy now and then. */
export function contained(block: string, depth: number, r: () => number): string {
  let out = block;
  for (let d = 0; d < depth; d++) {
    const [first, rest] = CONTAINERS[Math.floor(r() * CONTAINERS.length)];
    const lazy = r() < 0.3 ? 0.25 : 0;
    out = out
      .split("\n")
      .map((line, i) => (i === 0 ? first + line : r() < lazy ? line : line === "" && r() < 0.5 ? rest.trimEnd() : rest + line))
      .join("\n");
  }
  return out;
}

const FORMS = Object.keys(NOTE_FORMS);
/** Every block of the budget's tests and of the review's comparison. */
const POOL = [...BLOCKS, ...REVIEW_BLOCKS];

/** A note of blocks and short forms, in containers, glued by line ends and blank lines; now and then with properties, CRLF or a mark. */
export function mixedNote(r: () => number): string {
  const parts = Array.from({ length: 3 + Math.floor(r() * 14) }, () => {
    const block = r() < 0.75 ? POOL[Math.floor(r() * POOL.length)] : NOTE_FORMS[FORMS[Math.floor(r() * FORMS.length)]](1 + Math.floor(r() * 10));
    return contained(block, r() < 0.4 ? 0 : 1 + Math.floor(r() * 3), r);
  });
  let text = parts[0];
  for (const part of parts.slice(1)) text += (r() < 0.45 ? "\n\n" : r() < 0.5 ? "\n" : "\n\n\n") + part;
  if (r() < 0.1) text = `---\ntitle: T\n---\n${text}`;
  // A `---` that nothing closes: the parser reads no containers in the note behind it.
  else if (r() < 0.05) text = `---\n${text.replace(/^---$/gm, "***")}`;
  if (r() < 0.1) text = text.replace(/\n/g, "\r\n");
  if (r() < 0.05) text = `\uFEFF${text}`;
  return text;
}

/** The leaves and line facts of a reading, as compared. */
function shape(blocks: NoteBlocks): { leaves: string[]; facts: Uint8Array; readTo: number } {
  return { leaves: Array.from({ length: blocks.count }, (_, k) => Array.from(blocks.leaves.subarray(3 * k, 3 * k + 3)).join(":")), facts: blocks.lineFacts, readTo: blocks.readTo };
}

/**
 * Reads `text` in one window and in windows of `window` (a few lines, or the
 * product's); the first difference in leaves, item starts or line facts,
 * with the text around it, or null. Where the windows end the reading early
 * (`readTo`, a structure no window holds), only what they read is compared.
 * A cut the parser's own check did not take (`rejected`) is a difference as
 * well: every rule of the windows aims at cuts that pass it, and one that a
 * rule lets through to the check is a rule that is not exact.
 */
export function windowsAgainstWhole(text: string, reading: BlockReading, window: { lines?: number; cost?: number }): string | null {
  const starts = lineStartsOf(text);
  const whole = shape(readNoteBlocks(text, starts, reading, { lines: starts.length + 1, cost: Number.POSITIVE_INFINITY }));
  const stats: BlockStageStats = { windows: 0, replays: 0, regrows: 0, rejected: 0 };
  const windows = shape(readNoteBlocks(text, starts, reading, { ...window, stats }));
  const near = (at: number) => JSON.stringify(text.slice(Math.max(0, at - 100), at + 100));
  const upTo = windows.readTo;
  const a = whole.leaves.filter((leaf) => Number(leaf.split(":")[1]) < upTo);
  const b = new Set(windows.leaves);
  const onlyWhole = a.filter((leaf) => !b.has(leaf));
  const known = new Set(a);
  const onlyWindows = windows.leaves.filter((leaf) => !known.has(leaf) && Number(leaf.split(":")[2]) <= upTo);
  if (onlyWhole.length || onlyWindows.length) {
    const at = Number((onlyWhole[0] ?? onlyWindows[0]).split(":")[1]);
    return `leaves only whole ${onlyWhole.slice(0, 3).join(" ")}, only in windows ${onlyWindows.slice(0, 3).join(" ")}, near ${near(at)}`;
  }
  if (stats.rejected > 0) return `the check did not take ${stats.rejected} cuts`;
  for (let line = 0; line < starts.length && starts[line] < upTo; line++) {
    if (whole.facts[line] !== windows.facts[line]) return `line ${line}: facts ${whole.facts[line]} whole, ${windows.facts[line]} in windows, near ${near(starts[line])}`;
  }
  return null;
}
