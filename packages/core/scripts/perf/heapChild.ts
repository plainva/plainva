/**
 * One reader of a note file under the process's heap, as one side reads it:
 * `app` the branch's readers with the shell's note budget, `main` the readers
 * of the core of `main` (`heapSides.ts` bundles this file twice, `CORE`
 * resolved to each side's sources: no tsx in the heap). Prints `ok <ms>`, and
 * with `STAGES=1` what the heap holds after each stage.
 *
 *     node --max-old-space-size=<mb> <bundle>.mjs <file> <app|main> <phone|desktop> <index|tree|reader|rename>
 */
import { readFileSync } from "node:fs";
// The side's core, by the bundle's alias.
// @ts-expect-error resolved by the bundle's alias (`heapSides.ts`)
import * as ib from "CORE/inlineParseBudget.ts";
// @ts-expect-error resolved by the bundle's alias (`heapSides.ts`)
import * as mp from "CORE/markdown-parser.ts";
// @ts-expect-error resolved by the bundle's alias (`heapSides.ts`)
import * as as from "CORE/ast-scanner.ts";
// @ts-expect-error resolved by the bundle's alias (`heapSides.ts`)
import * as lr from "CORE/linkRewrite.ts";
// @ts-expect-error resolved by the bundle's alias (`heapSides.ts`)
import * as ns from "CORE/noteSource.ts";
import { unified } from "unified";
import remarkParse from "remark-parse";
import remarkGfm from "remark-gfm";
import { toHast } from "mdast-util-to-hast";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;
const [file, side, shell, reader] = process.argv.slice(2);
const text = readFileSync(file, "utf8");
// The probe `plant` of the check (`heapSides.ts`, `probeSides`): MB held from the start through the reading, as doubles
// in the heap — in the measuring child, not in the readers. And the jitter of the seed (`jitterKb`), on both sides.
const plantMb = Number(process.env.HEAP_PLANT_MB ?? 0);
const jitterKb = Number(process.env.HEAP_JITTER_KB ?? 0);
(globalThis as Loose).__jitter = jitterKb > 0 ? new Array(jitterKb * 128).fill(0.5) : null;
(globalThis as Loose).__planted = plantMb > 0 ? new Array(plantMb * 131072).fill(0.5) : null;
const I = ib as Loose;
if (I.setNoteBudget) I.setNoteBudget(shell === "desktop" ? I.DESKTOP_NOTE_BUDGET : I.NOTE_BUDGET);
const stages: string[] = [];
const mark = (stage: string) => {
  if (process.env.STAGES) stages.push(`${stage}:${(process.memoryUsage().heapUsed / 1048576).toFixed(1)}`);
};
const started = performance.now();
mark("note");
if (reader === "index") {
  if (process.env.STAGES && I.overBudgetInlineRanges) {
    I.overBudgetInlineRanges(text);
    mark("scan");
  }
  const ast = (mp as Loose).parseMarkdownAst(text, { preserveObsidianSyntax: true });
  mark("parse");
  if (side === "app") (as as Loose).extractLinksAndTags(ast, text);
  else (as as Loose).extractLinksAndTags(ast);
  mark("facts");
} else if (reader === "tree") {
  (ns as Loose).analyzeNoteSource(text);
  mark("tree");
} else if (reader === "rename") {
  (lr as Loose).renameNoteLinks(text, new Map([["Target", "Tbrget"], ["A", "B"]]));
} else if (reader === "reader") {
  // As MarkdownReader.tsx reads a note on each side: the rendered source bounded by its own reading and the note's.
  const source = (ns as Loose).prepareReaderSource(text);
  // The app's ranges as its reading view takes them (`readerRanges`); main's as its view took them.
  const bounded = I.readerRanges
    ? I.boundMarkdownInRanges(source.text, I.readerRanges(source.text, { original: text, toRendered: (offset: number, edge?: string) => source.toRendered(offset, edge) }))
    : I.boundMarkdownInRanges(source.text, I.unitedRanges(I.overBudgetInlineRanges(source.text, undefined, I.READER_READING), I.overBudgetInlineRanges(text).map((r: Loose) => ({ ...r, from: source.toRendered(r.from), to: source.toRendered(r.to, "end") })).filter((r: Loose) => r.to > r.from)));
  mark("scan");
  const tree = unified().use(remarkParse).use(remarkGfm).parse(bounded.text);
  I.restoreBoundedTree(tree, side === "app" ? bounded : bounded.ranges);
  mark("parse");
  toHast(tree as never);
  mark("hast");
} else {
  throw new Error(`no reader ${reader}`);
}
console.log(`ok ${Math.round(performance.now() - started)}${stages.length ? ` ${stages.join(" ")}` : ""}${(globalThis as Loose).__planted ? ` planted ${(globalThis as Loose).__planted.length * 8}` : ""}`);
