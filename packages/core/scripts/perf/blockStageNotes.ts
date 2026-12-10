/**
 * Random notes for the block stage's measure (`blockStage.ts`): the windows it
 * reads a note in, against the note read in one window. Shared by its test
 * (`test/block-stage.test.ts`) and the search of the performance workflow
 * (`block-stage-search.ts`), which draws them with a new seed each run.
 */
import { lineStartsOf, readNoteBlocks, type BlockReading, type BlockStageStats, type NoteBlocks } from "../../src/blockStage.ts";
import { BLOCKS, REVIEW_BLOCKS, ROUND_SEVEN_BLOCKS } from "./noteBlocks.ts";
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
  // Items begun on an empty line, their content on the lines below (the class whose cuts the check turns down).
  ["-\n", "  "],
  ["1.\n", "   "],
  ["> -\n", ">   "],
  // Two footnote definitions on one line: they go on at four columns each, not at the width of their labels.
  ["[^n]: [^m]: ", "        "],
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
const POOL = [...BLOCKS, ...REVIEW_BLOCKS, ...ROUND_SEVEN_BLOCKS];

/** A note of blocks and short forms, in containers, glued by line ends and blank lines; now and then with properties, CRLF or a mark. */
export function mixedNote(r: () => number): string {
  const parts = Array.from({ length: 3 + Math.floor(r() * 14) }, () => {
    const block = r() < 0.75 ? POOL[Math.floor(r() * POOL.length)] : NOTE_FORMS[FORMS[Math.floor(r() * FORMS.length)]](1 + Math.floor(r() * 10));
    return contained(block, r() < 0.4 ? 0 : 1 + Math.floor(r() * 3), r);
  });
  let text = parts[0];
  for (const part of parts.slice(1)) text += (r() < 0.45 ? "\n\n" : r() < 0.5 ? "\n" : "\n\n\n") + part;
  const top = r();
  if (top < 0.1) text = `---\ntitle: T\n---\n${text}`;
  // Properties longer than a window, a value of them a long line without a blank.
  else if (top < 0.14) text = `---\n${Array.from({ length: 20 + Math.floor(r() * 60) }, (_, i) => `key${i}: value ${i}`).join("\n")}\ncover: "data:${"A".repeat(2000)}"\n---\n${text}`;
  // A `---` on top that a `---` far below closes.
  else if (top < 0.18) text = `---\n${text.replace(/^---$/gm, "***")}\n---\n\ntail [[T]]`;
  // A `---` that nothing closes: the parser reads no containers in the note behind it.
  else if (top < 0.23) text = `---\n${text.replace(/^---$/gm, "***")}`;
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
 * product's); the first difference in leaves, item starts or line facts, with
 * the text around it, or null — on both sides: a leaf only the whole note has
 * is a difference as one only the windows have. The windows read to the end
 * the whole note reads to: an earlier end is a difference, unless `mayEnd`
 * (the structures no window holds, named where they are tested), and then
 * only what they read is compared. An exception of the stage is a difference.
 * A cut the parser's own check turns down is none: the check is part of the
 * stage, and the stats count it (`window.stats`).
 */
export function windowsAgainstWhole(text: string, reading: BlockReading, window: { lines?: number; cost?: number; stats?: BlockStageStats; mayEnd?: boolean }): string | null {
  const starts = lineStartsOf(text);
  const whole = shape(readNoteBlocks(text, starts, reading, { lines: starts.length + 1, cost: Number.POSITIVE_INFINITY }));
  const stats: BlockStageStats = window.stats ?? { windows: 0, replays: 0, regrows: 0, rejected: 0, passes: 0, lines: 0, exhausted: 0 };
  let windows: ReturnType<typeof shape>;
  const exhausted = stats.exhausted;
  try {
    windows = shape(readNoteBlocks(text, starts, reading, { lines: window.lines, cost: window.cost, stats }));
  } catch (error) {
    return `the block stage threw: ${(error as Error).message}`;
  }
  // The stage's bound of work is no reading of the note: where it is reached, the loop made too little progress.
  if (stats.exhausted > exhausted) return `the block stage reached its bound of work at ${windows.readTo} (${stats.lines} lines read of ${starts.length})`;
  const near = (at: number) => JSON.stringify(text.slice(Math.max(0, at - 100), at + 100));
  if (windows.readTo < whole.readTo && !window.mayEnd) return `the windows read to ${windows.readTo} of ${whole.readTo}, near ${near(windows.readTo)}`;
  const upTo = Math.min(windows.readTo, whole.readTo);
  const a = whole.leaves.filter((leaf) => Number(leaf.split(":")[1]) < upTo);
  const b = new Set(windows.leaves);
  const onlyWhole = a.filter((leaf) => !b.has(leaf));
  const known = new Set(a);
  const onlyWindows = windows.leaves.filter((leaf) => !known.has(leaf) && Number(leaf.split(":")[1]) < upTo);
  if (onlyWhole.length || onlyWindows.length) {
    const at = Number((onlyWhole[0] ?? onlyWindows[0]).split(":")[1]);
    return `leaves only whole ${onlyWhole.slice(0, 3).join(" ")}, only in windows ${onlyWindows.slice(0, 3).join(" ")}, near ${near(at)}`;
  }
  // The facts of every line read, but the empty one behind a note's last line end: nothing begins there.
  for (let line = 0; line < starts.length && starts[line] < upTo && starts[line] < text.length; line++) {
    if (whole.facts[line] !== windows.facts[line]) return `line ${line}: facts ${whole.facts[line]} whole, ${windows.facts[line]} in windows, near ${near(starts[line])}`;
  }
  return null;
}
