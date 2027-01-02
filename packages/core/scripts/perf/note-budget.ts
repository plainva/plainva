/**
 * Where the note budget of the parse budget comes from (`NOTE_BUDGET`,
 * `DESKTOP_NOTE_BUDGET` and `noteLineCost` in `src/inlineParseBudget.ts`).
 *
 *   pnpm --filter @plainva/core perf:notes -- --calibrate [forms] --shell <name> [--out <file>] [--hint-factor <k>] [--safe-at <x>] [--child-ms <ms>]   # per form: where main runs out, where the budget begins (long)
 *   pnpm --filter @plainva/core perf:notes -- --check [--shell phone|desktop] [--group k/n] [--forms a,b]   # every form at its threshold and far over it (minutes)
 *   pnpm --filter @plainva/core perf:notes -- --hunt <n> [--shell <name>] [--seed <s>] [--minutes <m>]
 *   pnpm --filter @plainva/core perf:notes -- --linear [--shell <name>]   # the scan of the fixed forms of `LINEAR_FORMS` at eight times their units (seconds)
 *   pnpm --filter @plainva/core perf:notes -- --features <forms> <units>   # what a unit of each form weighs by each weight (for a fit)
 *
 * A shell (`noteBudgetShells.json`) is a heap, the readers it reads a note
 * with and its budget as a multiple of `NOTE_BUDGET`: the phone the index (the
 * parse, and the reading of its links and tags) and the note source (the
 * parse, its headings and block ids) under 128 MB; the desktop those and the
 * reading view as the core can run it (the note prepared, its own ranges and
 * the note's, GFM, the HTML tree) under 512 MB; the editor's own parse of the
 * whole note as a named limit. Each reader reads the note in a process of its
 * own whose V8 old space is capped at the heap.
 *
 * `--calibrate`: for each form (or the forms named), the most units the
 * shell's readers read with the note's budget off under the heap — the inline
 * and table budgets kept, as `main` reads: where it runs out of memory —,
 * searched from the last limit of the phone (times `--hint-factor`), beside
 * the most the shell's budget reads with no block as text (its threshold), and
 * the ratio of the two, one JSON line a form to `--out`. At 1 or more a note at
 * the threshold passes (the safe side); above 1 the budget reads a note as text
 * that `main` still reads formatted under the heap. `--safe-at <x>`: only
 * whether the readers read x times the threshold, for a form whose exact limit
 * does not bind the shell's budget. A reader slower than `--child-ms` counts
 * as one that does not read the note, apart from one that runs out of memory.
 * The weights are fitted with `--features` to bring every form to 1.13 or a
 * little more (`main`'s limit is measured to some 5 to 8 %) and the early side
 * as low as weights of countable parts allow, and held at three and ten times
 * over every form by `--check` (2026-11-25 on the phone: 1.14 to 2.82).
 *
 * `--check`: for each form of the shell, the note at its threshold times 1.05
 * — times its ratio for a form measured on its safe side alone — is read
 * formatted in three runs with the note's budget off (the branch's readers,
 * not `main`'s); on the phone each reader of the app reads the note at its
 * threshold under no more heap than the same reader of `main`'s core needs
 * and what the comparison cannot tell apart (`NOISE_MB`, from the probe `self`),
 * both bundled without tsx, on a ladder of 2 MB, under five seeds with their
 * jitter by the median (`SEEDS`; `heapSides.ts`, `PLAINVA_MAIN_CORE`;
 * `--probe self|plant` proves the comparison on `main` itself; what it needs
 * more at half the note is printed beside it); notes of three and of ten
 * times the threshold are read as the app reads them, and the scan with the
 * note's budget takes at most `SCAN_FACTOR` times the scan without it. Each
 * must pass under the heap — V8 close to the end of its heap varies, and a form
 * that passes in some runs and not in others is named —, and the ratio of
 * `main`'s limit to the threshold must stay between 1.0 and the measured ratio
 * plus 5 %, so that a change of the weights that reads a form as text earlier
 * than calibrated shows.
 *
 * `--hunt`: generated notes of a seed drawn anew (or given), blocks of every
 * kind mixed — prose, words, link literals, lists plain, linked, nested and
 * of tasks, quotes, headings, fenced code, small tables, blank lines or none
 * between them — from a tenth to five times the shell's budget, each read as
 * the app reads it under the shell's heap — the reading view up to 5 MB of note
 * at 128 MB, the index and the note parse up to 10 MB —, in time
 * (`HUNT_PARSE_MS`), and with a scan whose time grows with the note (the same
 * note eight times as long, at most twice the time a character). A note that does not pass
 * prints its seed and number.
 */
import { bundleSides, compareSides, dependencyFault, FINE_STEP_MB, NOISE_MB, noteFile, probeSides, type Probe, SEEDS, type Sides } from "./heapSides.ts";
import { checkGroups, type FormResult, resultsJson } from "./noteBudgetVerdict.ts";
import { growsLinearlyBy, judgedTimes, type JudgedTimes, timed } from "./scanTiming.ts";
import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as path from "node:path";
import { toHast } from "mdast-util-to-hast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { boundMarkdownInRanges, forgetNoteBlocks, forgetScans, NOTE_BUDGET, NOTE_READING, overBudgetInlineRanges, READER_READING, noteWeights, restoreBoundedTree, setNoteBudget, unitedRanges, withNoteWeights, type MarkdownReading, type NoteWeights } from "../../src/inlineParseBudget.js";
import { parseMarkdownAst } from "../../src/markdown-parser.js";
import { extractLinksAndTags } from "../../src/ast-scanner.js";
import { renameNoteLinks } from "../../src/linkRewrite.js";
import { BLOCKS } from "./noteBlocks.js";
import { analyzeNoteSource, prepareReaderSource } from "../../src/noteSource.js";
import { tablesNote } from "./many-tables.js";

export const HEAP_MB = 128;
/** The heap the parses run under, and the multiple of `NOTE_BUDGET` the app reads with (`--heap`, `--factor`). */
let heapMb = HEAP_MB;
/**
 * The readers the calibration and the check read a note with: a shell's own
 * (`--parses`). The phone reads with the index and the note parse (its read
 * mode is its editor); the desktop with those and the reading view.
 */
let shellParses: readonly string[] = ["index", "tree", "reader"];
let budgetFactor = Number(process.env.PLAINVA_NOTE_BUDGET_FACTOR ?? 1);
if (budgetFactor !== 1) setNoteBudget(NOTE_BUDGET * budgetFactor);
/**
 * How long a parse of the hunt may take: linear in the note, for a parse that grows faster than the note is what it
 * looks for. micromark reads 2 to 7 µs a character on the runner (a note of 6 MB in 25 to 43 s, which on `main`
 * runs out of 128 MB instead), and what a shell's budget reads formatted grows with the budget.
 */
const HUNT_PARSE_MS = 5_000;
const HUNT_PARSE_MS_PER_MB = 10_000;
/** What the hunt gives a slow note, and `main`'s reading of it, to compare their times; and `main`'s heap there. */
const HUNT_SLOW_MS = 900_000;
const HUNT_MAIN_HEAP_MB = 4_096;

/**
 * A line in the run's summary on GitHub (`GITHUB_STEP_SUMMARY`), where a note the hunt or the edge search found is
 * read without opening the log: its name, the seed it is drawn from, and why. The run stays red.
 */
function summary(line: string): void {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `- ${line}\n`);
}
/** The largest note `--check` reads: beyond it a note's text alone, read as one line of stand-ins, outgrows the heap (Performance_Notes.md). */
const FAR_CHARS = 10_000_000;
/**
 * The largest note the hunt reads in the reading view under the heap: the
 * reading view exists on the desktop only, and from about 6 MB of a mixed note
 * the copies of its text alone fill 128 MB there (the hunt of seed 823320,
 * 2026-11-19: three notes of 6.3 to 9.0 MB); the index and the note parse are
 * held up to `FAR_CHARS`.
 */
const READER_HELD_CHARS = 5_000_000;
const HERE = fileURLToPath(import.meta.url);
const CORE = path.resolve(path.dirname(HERE), "../..");

const W = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta", "theta", "iota", "kappa", "lambda", "mu"];
const words = (i: number, n: number) => Array.from({ length: n }, (_, k) => W[(i + k * 7) % W.length]).join(" ");

/** The forms of the calibration (2026-11-16): a note of `n` units each, behind a properties block and a heading. */
export const NOTE_FORMS: Record<string, (n: number) => string> = {
  prose: (n) => Array.from({ length: n }, (_, i) => words(i, 12)).join("\n"),
  xwords: (n) => "x ".repeat(n),
  xbrackets: (n) => "x]".repeat(n),
  paras: (n) => Array.from({ length: n }, (_, i) => words(i, 12)).join("\n\n"),
  emails: (n) => Array.from({ length: n }, (_, i) => `mail a${i}@b.cc and www.c${i}.de`).join("\n"),
  items: (n) => Array.from({ length: n }, (_, i) => `- item ${i}`).join("\n"),
  linked: (n) => Array.from({ length: n }, (_, i) => `- item ${i} [[Note ${i}]]`).join("\n"),
  tasks: (n) => Array.from({ length: n }, (_, i) => `- [ ] task ${i} due`).join("\n"),
  nested: (n) => Array.from({ length: n }, (_, i) => `${"  ".repeat(i % 6)}- item ${i}`).join("\n"),
  ordered: (n) => Array.from({ length: n }, (_, i) => `${i + 1}. item`).join("\n"),
  loose: (n) => Array.from({ length: n }, (_, i) => `- item ${i}`).join("\n\n"),
  quotes: (n) => Array.from({ length: n }, (_, i) => `> line ${i} of a quote`).join("\n"),
  quote3: (n) => Array.from({ length: n }, (_, i) => `> > > line ${i}`).join("\n"),
  headings: (n) => Array.from({ length: n }, (_, i) => `## Heading ${i}`).join("\n"),
  tables2: (n) => Array.from({ length: n }, (_, i) => `| a | b |\n|---|---|\n| ${i} | x |`).join("\n\n"),
  code: (n) => "```\n" + Array.from({ length: n }, (_, i) => `line ${i} of code`).join("\n") + "\n```",
  rules: (n) => Array.from({ length: n }, () => "---").join("\n\n"),
  links: (n) => Array.from({ length: n }, (_, i) => `see [[n${i}]] and [t](u${i})`).join("\n"),
  tagsl: (n) => Array.from({ length: n }, (_, i) => `#tag${i % 50} #a/b`).join("\n"),
  // Lines as people write them, syntax mixed (2026-11-16: the first calibration read a list of
  // 3 000 tasks with a link and emphasis as text, which the parses read without a budget up to 6 500).
  taskem: (n) => Array.from({ length: n }, (_, i) => `- [ ] task ${i} with [[link]] and *em*`).join("\n"),
  done: (n) => Array.from({ length: n }, (_, i) => `  - [x] done ${i} [[Project ${i % 40}]] 📅 2026-11-${String((i % 28) + 1).padStart(2, "0")}`).join("\n"),
  journal: (n) => Array.from({ length: n }, (_, i) => `- ${String(i % 24).padStart(2, "0")}:${String(i % 60).padStart(2, "0")} Met [[Person ${i % 30}]] about #meeting, *notes* here`).join("\n"),
  emphasis: (n) => Array.from({ length: n }, (_, i) => `Sentence ${i} with *some* **bold**, _it_, ~~old~~ and \`code\`.`).join("\n"),
  urls: (n) => Array.from({ length: n }, (_, i) => `Read [the doc](https://example.com/${i}) and https://x.org/${i} today.`).join("\n"),
  sentences: (n) => Array.from({ length: n }, (_, i) => `Sentence ${i} with a [[Link ${i}]], *some* **bold** and a snake_case_name.`).join(" "),
  callouts: (n) => Array.from({ length: n }, (_, i) => `> [!note] Title ${i}\n> a line with [[x]] and *y*`).join("\n\n"),
  footnotes: (n) => Array.from({ length: n }, (_, i) => `Text with a note[^${i}] and more.\n\n[^${i}]: The note ${i}.`).join("\n\n"),
  // Definitions alone and with the references to them (review of L14, 2026-11-26: 20 000 lines `[dN]: TN.md` ran the
  // index out of 128 MB, weighed as prose): link definitions in blocks of 2 000, footnote definitions, and paragraphs of
  // a hundred references each before the definitions they refer to.
  defs: (n) => Array.from({ length: Math.ceil(n / 2000) }, (_, b) => Array.from({ length: Math.min(2000, n - b * 2000) }, (_, i) => `[d${b * 2000 + i}]: T${b * 2000 + i}.md`).join("\n")).join("\n\n"),
  // A list under one item, as an outline is written: cut only at the items of its outermost list, which has one.
  outline: (n) => `- Outline\n${Array.from({ length: n }, (_, i) => `  - point ${i} [[Topic ${i % 50}]]`).join("\n")}`,
  footdefs: (n) => Array.from({ length: n }, (_, i) => `[^f${i}]: The note ${i}.`).join("\n"),
  // References by their label alone, `[d12]`, beside their definitions.
  sharedrefs: (n) => `${Array.from({ length: Math.ceil(n / 100) }, (_, b) => Array.from({ length: Math.min(100, n - b * 100) }, (_, i) => `see [d${b * 100 + i}]`).join(" ")).join("\n\n")}\n\n${Array.from({ length: n }, (_, i) => `[d${i}]: T${i}.md`).join("\n")}`,
  refsdefs: (n) => `${Array.from({ length: Math.ceil(n / 100) }, (_, b) => Array.from({ length: Math.min(100, n - b * 100) }, (_, i) => `[x][d${b * 100 + i}]`).join(" ")).join("\n\n")}\n\n${Array.from({ length: n }, (_, i) => `[d${i}]: T${i}.md`).join("\n")}`,
  embeds: (n) => Array.from({ length: n }, (_, i) => `![[image ${i}.png]] ![alt](pic${i}.jpg)`).join("\n"),
  html: (n) => Array.from({ length: n }, (_, i) => `<span class="a">text ${i}</span> and <b>bold</b>`).join("\n"),
  maths: (n) => Array.from({ length: n }, (_, i) => `where $x_${i}^2 + y$ holds and $\\frac{a}{b}$`).join("\n"),
  brackets: (n) => Array.from({ length: n }, () => "]".repeat(80)).join("\n\n"),
  // Paragraphs of one kind of inline syntax each, eighty characters: what a run of it weighs against a character of it alone.
  opens: (n) => Array.from({ length: n }, () => "[".repeat(80)).join("\n\n"),
  stars: (n) => Array.from({ length: n }, () => "*".repeat(80)).join("\n\n"),
  starred: (n) => Array.from({ length: n }, () => "*a".repeat(40)).join("\n\n"),
  images: (n) => Array.from({ length: n }, () => "![".repeat(40)).join("\n\n"),
  ticks: (n) => Array.from({ length: n }, () => "`a".repeat(40)).join("\n\n"),
  entities: (n) => Array.from({ length: n }, () => "&amp;".repeat(16)).join("\n\n"),
  escapes: (n) => Array.from({ length: n }, () => "\\*".repeat(40)).join("\n\n"),
  angles: (n) => Array.from({ length: n }, () => "<a".repeat(40)).join("\n\n"),
  densetables: (n) => Array.from({ length: n }, () => `| h |${" h |".repeat(15)}\n|${"---|".repeat(16)}\n${Array.from({ length: 50 }, () => `|${"a|".repeat(16)}`).join("\n")}`).join("\n\nSome prose between the tables.\n\n"),
  bigtables: (n) => Array.from({ length: n }, (_, t) => `| a | b | c |\n|---|---|---|\n${Array.from({ length: 1_200 }, (_, i) => `| ${i} | [[n${t}]] | some words |`).join("\n")}`).join("\n\nSome prose between the tables.\n\n"),
  // The performance script's note of many tables (`many-tables.ts`): 50 rows each, prose between them.
  manytables: (n) => tablesNote(n, 50),
  tables50: (n) => Array.from({ length: n }, (_, t) => `| a | b | c |\n|---|---|---|\n${Array.from({ length: 50 }, (_, i) => `| ${i} | [[n${t}]] | some words |`).join("\n")}`).join("\n\nSome prose between the tables.\n\n"),
  // A quote of one paragraph whose depth changes from line to line, as long mail threads are pasted (review of L14,
  // 2026-11-26): over the inline budget, such a paragraph keeps its markers, and the parser opens their quotes on every
  // line. One that changes its depth on every line, and one of eight levels of fifty lines each.
  quotedepth: (n) => Array.from({ length: n }, (_, i) => `${"> ".repeat(1 + (i % 60))}line ${i} [[A]]`).join("\n"),
  mailthread: (n) => Array.from({ length: n }, (_, i) => `${"> ".repeat(1 + Math.floor((i % 400) / 50))}On a day someone wrote line ${i} about [[A]] and more words`).join("\n"),
  // Short paragraphs, each with a link, a picture and a wiki link, as a blog export or minutes are written; references
  // with a destination behind them (`[t][lN](x.md)`), whose definitions are read as text — read without them, each is
  // text and a link —; and paragraphs full of brackets (review of L14, round three: all three ran the phone's index out
  // of 128 MB formatted).
  shortlinks: (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i} with a [link](https://example.org/${i}), an ![image](img${i % 50}.png) and [[Note ${i % 100}]].`).join("\n\n"),
  refslinked: (n) => `${Array.from({ length: Math.ceil(n / 50) }, (_, p) => Array.from({ length: Math.min(50, n - p * 50) }, (_, j) => `[t][l${p * 50 + j}](x.md)`).join(" ")).join("\n\n")}\n\n${Array.from({ length: n }, (_, i) => `- [l${i}]: T${i}.md "${"w ".repeat(30)}"`).join("\n")}`,
  bracketparas: (n) => `[^1]: x\n\n${Array.from({ length: n }, (_, i) => `p${i} [a][b c] [d [e]] ![f](g) [^1] [[A]] [h](i)`).join("\n\n")}`,  // One table whose rows carry links, addresses or mail addresses, read row by row over the table budget: what each
  // row's reading finds is held to the note's end (review of L14, round four: rows of three Markdown links ran the
  // phone's index out of 128 MB from about 27 000 rows, where the budget read the table as written up to 56 000).
  tablemd: (n) => tableOfRows(n, "[x](x.md) [x](x.md) [x](x.md)"),
  tablewiki: (n) => tableOfRows(n, "[[A]] [[A]] [[A]]"),
  tablewww: (n) => tableOfRows(n, "www.x.com www.x.com www.x.com"),
  tablemail: (n) => tableOfRows(n, "a@b.co a@b.co a@b.co"),
  // Rows of ten wiki links, and of twenty columns of one each (review of L14, round five: at the edge of the weights
  // fitted to three links a row, a rename ran the phone out of 128 MB, and the index as well for twenty columns).
  tablewiki10: (n) => tableOfRows(n, Array.from({ length: 10 }, () => "[[A]]").join(" ")),
  tablecols20: (n) => `|${" h |".repeat(20)}\n|${"---|".repeat(20)}\n${Array.from({ length: n }, (_, i) => `| p${i} [[A]] |${" [[A]] |".repeat(19)}`).join("\n")}`,
};

/** One table of `n` rows of two cells, the first with `cells` between a number and a word. */
function tableOfRows(n: number, cells: string): string {
  return `| a | b |\n|---|---|\n${Array.from({ length: n }, (_, i) => `| p${i} ${cells} end | z |`).join("\n")}`;
}

/**
 * The forms added after the hunt's notes `gen:<seed>:<k>` were first named: such a note is drawn from the forms before
 * them, so that a note the hunt once found stays the same note; the hunt draws from every form (`mix:<seed>:<k>`).
 */
const LATER_FORMS = new Set(["quotedepth", "mailthread", "shortlinks", "refslinked", "bracketparas", "tablemd", "tablewiki", "tablewww", "tablemail", "tablewiki10", "tablecols20"]);

const wrap = (body: string) => `---\ntitle: T\n---\n\n# Title\n\n${body}\n`;

/** The forms whose unit is a whole table. */
const TABLE_FORMS = new Set(["densetables", "bigtables", "manytables", "tables50"]);

/** A seeded generator (mulberry32). */
function random(...keys: number[]): () => number {
  let s = 0x9e3779b9;
  for (const k of keys) s = Math.imul(s ^ (k >>> 0), 0x85ebca6b) ^ (s >>> 13);
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The blocks of generated note `k` of `seed`, each its form and its size, in order, and what joins them: blocks of
 * every kind, mixed, drawn for the note as the hunt reads it. The note at a larger scale is drawn from the same
 * blocks (`generatedNote`).
 */
export function generatedBlocks(seed: number, k: number, every = false): { blocks: [kind: string, size: number][]; joiner: string } {
  const r = random(seed, k);
  const kinds = Object.keys(NOTE_FORMS).filter((kind) => every || !LATER_FORMS.has(kind));
  // From a tenth to five times the note's budget, at a weight of about 500 a line.
  const lines = Math.floor(((0.1 + r() * 4.9) * NOTE_BUDGET * budgetFactor) / 500);
  const blocks: [string, number][] = [];
  let made = 0;
  let chars = 0;
  while (made < lines) {
    const kind = kinds[Math.floor(r() * kinds.length)];
    // A unit of a table form is a whole table (of 50 or 1 200 rows): a few of them make a note of megabytes.
    const most = TABLE_FORMS.has(kind) ? 4 : r() < 0.1 ? 20_000 : 200;
    const size = 1 + Math.floor(r() * most);
    // At most the 10 MB the note's budget is measured for (`FAR_CHARS`).
    const length = generatedBlock(kind, size).length;
    if (chars + length > FAR_CHARS) break;
    blocks.push([kind, size]);
    chars += length + 2;
    made += size;
  }
  return { blocks, joiner: r() < 0.3 ? "\n" : "\n\n" };
}

/** A block of a generated note: `size` units of the form `kind` (twenty words a unit of `xwords` and `xbrackets`). */
function generatedBlock(kind: string, size: number): string {
  return kind === "xwords" || kind === "xbrackets" ? NOTE_FORMS[kind](size * 20) : NOTE_FORMS[kind](size);
}

/**
 * Generated note `k` of `seed` at `scale`: its blocks (`generatedBlocks`), each `scale` times as large, in the same
 * order and joined alike — the same note, `scale` times as long, for the scan's time (`scanIsLinear`). Until
 * 2026-12-29 a scale drew more blocks of the generator instead, up to `scale` times the lines and the 10 MB: the note
 * eight times as long was another note, of other forms, and as much longer as the 10 MB cut the note at one size and
 * not at the other — mix:474751:3, 8 645 961 characters and 79 897 911 (9.24 times) of 145 blocks and of 1 557, whose
 * scan took 3 714 ms and 63 062 ms in the daily run 52507457072. Measured again (2026-12-29), the scan was as fast on
 * v0.9.4 as on main, and the note's first 145 blocks and its other 1 412 scanned apart took within a ninth of the time
 * of the whole: no part of the scan grew faster than its note; the two notes differed.
 */
function generatedNote(seed: number, k: number, scale = 1, every = false): string {
  const { blocks, joiner } = generatedBlocks(seed, k, every);
  return wrap(blocks.map(([kind, size]) => generatedBlock(kind, size * scale)).join(joiner));
}

/**
 * Edge note `k` of `seed` (`--edge`): two to six building blocks of the tests that read notes against the same notes
 * read whole (`noteBlocks.ts`) and of the forms, drawn at random, as one unit, and that unit `n` times — the edge search
 * reads it at the most units the note's budget reads as they are, just under the budget.
 */
function edgeUnit(seed: number, k: number): string {
  const r = random(seed, k, 7);
  const forms = Object.keys(NOTE_FORMS).filter((form) => !TABLE_FORMS.has(form));
  const count = 2 + Math.floor(r() * 5);
  return Array.from({ length: count }, () => (r() < 0.75 ? BLOCKS[Math.floor(r() * BLOCKS.length)] : NOTE_FORMS[forms[Math.floor(r() * forms.length)]](1 + Math.floor(r() * 20)))).join("\n\n");
}

/**
 * Notes a review found, by name, apart from `NOTE_FORMS` (whose forms the gate measures and the generated notes draw
 * from): `footnoteFence` is a fence on the line of a footnote's label, its code indented into the footnote (review of
 * `index-speicher-listen-mit-zaeunen`, F1: the label weighed no level, and at 4 485 units, 0.44 MB, the note was
 * read whole and ran the phone's index out of 128 MB). `fenceIndentedThree` is a fence indented by three at the top (the
 * same review, round two: at a head that took the level of its blanks away it weighed no block either, and at
 * 13 155 units, 0.98 MB, the note was read whole and ran the phone's index and note source out of 128 MB).
 * `fenceIndentedOne` is a fence indented by one at the top (`index-gewicht-eingerueckt-oben`, 2027-01-02: it weighed
 * no block, 1 938 a unit against 3 298 at the margin, and at 13 223 units, 0.97 MB, the note was read whole and ran the
 * phone's index and note source out of 128 MB).
 */
export const FOUND_FORMS: Record<string, (n: number) => string> = {
  footnoteFence: (n) => Array.from({ length: n }, (_, i) => `[^f${i}]: \`\`\`\n    x${i} = foo(${i})\n    y${i} = bar(x${i})\n    print(y${i})\n    \`\`\`\n\nRef[^f${i}].`).join("\n\n"),
  fenceIndentedOne: (n) => Array.from({ length: n }, (_, i) => ` \`\`\`\n x${i} = foo(${i})\n y${i} = bar(x${i})\n print(y${i})\n \`\`\``).join("\n\n"),
  fenceIndentedThree: (n) => Array.from({ length: n }, (_, i) => `   \`\`\`\n   x${i} = foo(${i})\n   y${i} = bar(x${i})\n   print(y${i})\n   \`\`\``).join("\n\n"),
};

/** A form's note, a generated one as `gen:<seed>:<k>` (the forms before `LATER_FORMS`) or `mix:<seed>:<k>` (every form), or an edge note `edge:<seed>:<k>` of `n` units. */
export function noteOf(name: string, n: number, scale = 1): string {
  if (name.startsWith("edge:")) {
    const [, seed, k] = name.split(":");
    const unit = edgeUnit(Number(seed), Number(k));
    return wrap(Array.from({ length: n }, () => unit).join("\n\n"));
  }
  if (name.startsWith("gen:") || name.startsWith("mix:")) {
    const [kind, seed, k] = name.split(":");
    return generatedNote(Number(seed), Number(k), scale, kind === "mix");
  }
  return wrap((Object.hasOwn(FOUND_FORMS, name) ? FOUND_FORMS[name] : NOTE_FORMS[name])(n));
}

/** The reading with the note's budget off: the parse as `main` ran it before L14, the inline and the table budget kept. */
const WITHOUT_NOTES: MarkdownReading = { ...NOTE_READING, notes: false };
const READER_WITHOUT_NOTES: MarkdownReading = { ...READER_READING, notes: false };

/** The reading view as the core can run it (`boundReaderMarkdown` in packages/ui): its own ranges and the note's, the restore, the HTML tree. */
function boundedReader(text: string, notes = true): unknown {
  const source = prepareReaderSource(text);
  const own = overBudgetInlineRanges(source.text, undefined, notes ? READER_READING : READER_WITHOUT_NOTES);
  const theirs = overBudgetInlineRanges(text, undefined, notes ? NOTE_READING : WITHOUT_NOTES).map((range) => ({ ...range, from: source.toRendered(range.from), to: source.toRendered(range.to, "end") }));
  const bounded = boundMarkdownInRanges(source.text, unitedRanges(own, theirs.filter((range) => range.to > range.from)));
  const tree = unified().use(remarkParse).use(remarkGfm).parse(bounded.text);
  restoreBoundedTree(tree, bounded);
  toHast(tree as never);
  return tree;
}

/**
 * The readers as the app runs them: the index parses the note and reads its
 * links and tags, a block read as text in pieces (`extractLinksAndTags` with
 * the note); the note source parses it and reads its headings and block ids,
 * the same way (`analyzeNoteSource`); the reading view (`boundedReader`).
 */
const asTheAppReads = {
  index: (text: string) => {
    const ast = parseMarkdownAst(text, { preserveObsidianSyntax: true });
    extractLinksAndTags(ast, text);
  },
  tree: (text: string) => analyzeNoteSource(text),
  reader: (text: string) => boundedReader(text),
  // A rename of a name that stands in the building blocks: every link read, rewritten and read back.
  rename: (text: string) => renameNoteLinks(text, new Map([["Target", "Tbrget"], ["A", "B"]])),
};

/** The same readers with the note's budget off (`--calibrate`, the margin of `--check`): as `main` reads before L14. */
const withoutNoteBudget = {
  index: (text: string) => {
    const ast = parseMarkdownAst(text, { preserveObsidianSyntax: true, reading: WITHOUT_NOTES });
    extractLinksAndTags(ast);
  },
  tree: (text: string) => {
    setNoteBudget(Number.MAX_SAFE_INTEGER);
    analyzeNoteSource(text);
  },
  reader: (text: string) => boundedReader(text, false),
  rename: (text: string) => {
    setNoteBudget(Number.MAX_SAFE_INTEGER);
    renameNoteLinks(text, new Map([["Target", "Tbrget"], ["A", "B"]]));
  },
};

/**
 * The editor's own parse of a note, as both shells build their editor
 * (`editorSession.ts`): CodeMirror's Markdown with the app's syntax extensions,
 * its tree over the whole text. The note's budget does not change it — the
 * editor parses every note whole, as on `main` —, so it is measured for its
 * own limit, not for the budget's. What the live preview draws is built for
 * the lines in view only and is not measured.
 */
async function editorParse(text: string): Promise<void> {
  const ui = createRequire(path.resolve(path.dirname(HERE), "../../../ui/package.json"));
  const load = async (name: string) => import(pathToFileURL(ui.resolve(name)).href);
  const { EditorState } = await load("@codemirror/state");
  const { ensureSyntaxTree } = await load("@codemirror/language");
  const { markdown, markdownLanguage } = await load("@codemirror/lang-markdown");
  // The app's own syntax extensions, from the UI package (by their path: the core's type check does not read the UI's).
  const fromUi = async (file: string) => import(pathToFileURL(path.resolve(path.dirname(HERE), "../../../ui/src", file)).href);
  const { frontmatterBlock } = await fromUi("components/frontmatterBlockParser.ts");
  const { boundedInlineSyntax } = await fromUi("lib/boundedMarkdown.ts");
  const { wikiLinkInlineSyntax } = await fromUi("components/wikiLinkInline.ts");
  const state = EditorState.create({ doc: text, extensions: [markdown({ base: markdownLanguage, extensions: [frontmatterBlock, boundedInlineSyntax, wikiLinkInlineSyntax] })] });
  if (!ensureSyntaxTree(state, state.doc.length, 600_000)) throw new Error("the editor's parse did not finish");
}

/**
 * The index's and the tree's reading in its stages, each stage's end marked
 * with the heap V8 holds then (`stage <name> <ms> <used MB> <live MB>`): for the
 * diagnosis of what a reader holds at its peak (`least-heap-ab.ts --stages`,
 * with `--trace-gc`). `PLAINVA_HEAP_STAGES=live` collects the garbage at each
 * mark (`--expose-gc`) for what stays alive, which moves the peak itself.
 */
function stagedChild(text: string, parse: string, bounded: boolean): void {
  const live = process.env.PLAINVA_HEAP_STAGES === "live" && typeof globalThis.gc === "function";
  const mb = (bytes: number) => (bytes / 1048576).toFixed(1);
  const mark = (stage: string) => {
    const used = process.memoryUsage().heapUsed;
    if (live) globalThis.gc!();
    console.log(`stage ${stage} ${Math.round(performance.now())} ${mb(used)} ${live ? mb(process.memoryUsage().heapUsed) : "-"}`);
  };
  mark("note");
  const reading = bounded ? NOTE_READING : WITHOUT_NOTES;
  if (!bounded && parse === "tree") setNoteBudget(Number.MAX_SAFE_INTEGER);
  // The scan the parse begins with (`overBudgetInlineRanges`), alone: the parse reads it back from what it keeps.
  overBudgetInlineRanges(text, undefined, reading);
  mark("scan");
  if (parse === "index") {
    const ast = parseMarkdownAst(text, bounded ? { preserveObsidianSyntax: true } : { preserveObsidianSyntax: true, reading });
    mark("parse");
    if (bounded) extractLinksAndTags(ast, text);
    else extractLinksAndTags(ast);
    mark("facts");
  } else {
    analyzeNoteSource(text);
    mark("tree");
  }
  // What the scan keeps for the next reading of the same note.
  forgetNoteBlocks();
  mark("forgotten");
}

async function child(name: string, n: number, scale: number, parse: string, bounded: boolean): Promise<void> {
  const text = noteOf(name, n, scale);
  const started = performance.now();
  if (process.env.PLAINVA_HEAP_STAGES && (parse === "index" || parse === "tree")) {
    stagedChild(text, parse, bounded);
    console.log(`ok ${Math.round(performance.now() - started)}`);
    return;
  }
  if (parse === "editor") await editorParse(text);
  else if (bounded) asTheAppReads[parse as keyof typeof asTheAppReads](text);
  else withoutNoteBudget[parse as keyof typeof withoutNoteBudget](text);
  console.log(`ok ${Math.round(performance.now() - started)}`);
}

/** Whether all three parses read the note under the capped heap, each in a process of its own; the slowest's time. */
function passes(name: string, n: number, bounded: boolean, scale = 1, parses: readonly string[] = shellParses, limits: { heap?: number; ms?: number } = {}): { ok: boolean; slowest: number; why: string; late?: boolean } {
  let slowest = 0;
  for (const parse of parses) {
    const run = spawnSync(process.execPath, [`--max-old-space-size=${limits.heap ?? heapMb}`, "--import", "tsx", HERE, "--child", name, String(n), String(scale), parse, bounded ? "bounded" : "unbounded"], { cwd: CORE, encoding: "utf8", timeout: limits.ms ?? 300_000, env: { ...process.env, PLAINVA_NOTE_BUDGET_FACTOR: String(budgetFactor) } });
    const out = /^ok (\d+)/m.exec(run.stdout ?? "");
    // A reader stopped at five minutes ran out of time, not of memory (`late`).
    const late = run.status === null && (run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
    if (run.status !== 0 || !out) return { ok: false, slowest, late, why: `${parse}: ${/heap out of memory|Allocation failed/i.test(run.stderr ?? "") ? "out of memory" : late ? "over five minutes" : `exit ${run.status}`}` };
    slowest = Math.max(slowest, Number(out[1]));
  }
  return { ok: true, slowest, why: "" };
}

/**
 * The most units of a form the note's budget reads as they are: no block read
 * as text. A paragraph's or a table's own budget may read part of it as
 * written below that, as on `main`, which has them too.
 */
export function readAsItIs(form: string): number {
  const bounded = (n: number) => overBudgetInlineRanges(noteOf(form, n)).some((range) => range.block);
  let lo = 0;
  let hi = 64;
  while (!bounded(hi) && hi < 1 << 22) {
    lo = hi;
    hi *= 2;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (bounded(mid)) hi = mid;
    else lo = mid;
  }
  return lo;
}

/** The shells the note's budget is calibrated for, and what was measured for each (`noteBudgetShells.json`). */
interface ShellCalibration {
  /** The heap the shell's readers are held to, in MB. */
  heap: number;
  /** The readers the shell reads a note with (`asTheAppReads`). */
  parses: string[];
  /** The shell's note budget, a multiple of `NOTE_BUDGET` (`setNoteBudget` at its start). */
  factor: number;
  measured: string;
  /** Per form: `main`'s limit under the heap (the readers with the note's budget off), the threshold at the calibration, their ratio. */
  forms: Record<string, { main: number; branch: number; ratio: number; lowerBound?: boolean }>;
}
const SHELLS_FILE = path.join(path.dirname(HERE), "noteBudgetShells.json");
const shellsCalibrated = (): Record<string, ShellCalibration> => JSON.parse(readFileSync(SHELLS_FILE, "utf8")).shells as Record<string, ShellCalibration>;

/** The heaps the least heap of a reader is searched among (`leastHeap`). */
const HEAPS = [32, 48, 64, 96, 128, 192, 256, 384, 512];

/** The least heap of `HEAPS` up to the shell's that `parse` reads the note under, the note's budget on or off; 0 where none. */
function leastHeap(name: string, n: number, parse: string, bounded: boolean): number {
  const kept = heapMb;
  try {
    for (const heap of HEAPS.filter((mb) => mb <= kept)) {
      heapMb = heap;
      if (passes(name, n, bounded, 1, [parse]).ok) return heap;
    }
    return 0;
  } finally {
    heapMb = kept;
  }
}

/**
 * The check's step "no more than main" for one reader (`--check`, and the
 * diagnosis `least-heap-ab.ts` beside it): main's least heap among `HEAPS`
 * (the note's budget off), then the app's reader at the threshold under that
 * heap, at most five runs. `tries`: each run of the app's, and why it failed.
 */
export function noMoreThanMain(form: string, n: number, parse: string): { least: number; own: boolean; tries: string[] } {
  const least = leastHeap(form, n, parse, false);
  const kept = heapMb;
  heapMb = least;
  const tries: string[] = [];
  try {
    // Close to its heap's end V8 varies, and at the threshold the app's reader runs main's way (nothing is read as
    // text): no step more than main means it reads the note under main's least heap in one of five runs — one that
    // needed more would fail all five. (On the runner's Node, where main's reader passed five of five, the app's
    // passed two of five on the same path; locally both pass five of five.)
    for (let k = 0; k < 5 && least > 0; k++) {
      const run = passes(form, n, true, 1, [parse]);
      tries.push(run.ok ? "ok" : run.why);
      if (run.ok) break;
    }
  } finally {
    heapMb = kept;
  }
  return { least, own: tries.includes("ok"), tries };
}

/**
 * Whether the scan of the note's budget costs its note no more than the scan
 * without it, in time: the note far over its budget scanned with and without
 * the note's budget, each the fastest of three runs, measured again where that
 * does not pass (`judgedTimes`, `scanTiming.ts`).
 */
function scanTime(text: string): JudgedTimes {
  // Without the note's budget the scan is forced (an observer): under the bound of `mayReachABudget` it would not run at
  // all, and the note's weighing would be held to nothing. Each reads the parser's blocks anew (`forgetNoteBlocks`):
  // what is compared is the whole scan, the block stage in it, with the note's weighing and without.
  return judgedTimes(
    () =>
      timed(() => {
        forgetNoteBlocks();
        overBudgetInlineRanges(text);
      }),
    () =>
      timed(() => {
        forgetNoteBlocks();
        overBudgetInlineRanges(text, {}, WITHOUT_NOTES);
      }),
    scanWithinBudget,
    3,
  );
}
/** How much longer the scan with the note's budget may take than without it: the weighing reads every character once more. */
export const SCAN_FACTOR = 3;
export const SCAN_SLACK_MS = 30;
/** The scan's time with the note's budget against without it, as the check judges it (`scanTime`); its test imports it. */
export const scanWithinBudget = (withBudget: number, without: number) => withBudget <= SCAN_FACTOR * without + SCAN_SLACK_MS;

/** The shell named by `--shell` (the phone unless named): its heap, its readers and its note budget, for this run. */
export function useShell(args: string[]): { name: string; calibration: ShellCalibration } {
  const name = args.includes("--shell") ? args[args.indexOf("--shell") + 1] : "phone";
  const calibration = shellsCalibrated()[name];
  if (!calibration) throw new Error(`no shell ${name} in noteBudgetShells.json`);
  heapMb = calibration.heap;
  shellParses = calibration.parses;
  budgetFactor = calibration.factor;
  setNoteBudget(NOTE_BUDGET * budgetFactor);
  return { name, calibration };
}

/**
 * `main`'s core beside the branch (`PLAINVA_MAIN_CORE`, a `packages/core/src` of `main`), and both bundled once; with
 * `PLAINVA_MAIN_OWN_DEPS=1` with the reference's own installation (`modulesOf`, `heapSides.ts`).
 */
let sidesBuilt: Sides | null = null;
function mainSides(): Sides {
  const core = process.env.PLAINVA_MAIN_CORE;
  if (!core) throw new Error("the check compares with main: set PLAINVA_MAIN_CORE to a packages/core/src of main");
  if (!sidesBuilt) {
    sidesBuilt = bundleSides(core);
    const { libraries } = sidesBuilt;
    const fault = dependencyFault(sidesBuilt);
    console.log(`check    main's side: ${core}, ${sidesBuilt.ownDependencies ? "with its own dependencies" : "with this state's dependencies (a change of the lockfile or the patches is not compared)"} (${sidesBuilt.mainModules?.join(", ")})`);
    // What each bundle took, as esbuild resolved it: the libraries' folders do not lie in the same installation, and
    // micromark's version and patch say which state each side reads with.
    console.log(`check    libraries: app ${libraries?.app.roots.length} (${libraries?.app.micromark ?? "no micromark"}), main ${libraries?.main.roots.length} (${libraries?.main.micromark ?? "no micromark"})${fault ? `; NOT COMPARED: ${fault}` : ""}`);
  }
  return sidesBuilt;
}

/** What the results say of the libraries (`FormResult.dependencies`): each side's micromark, and a fault (`dependencyFault`). */
export function dependenciesOf(sides: Sides): { app: string | null; main: string | null; fault: string | null } {
  return { app: sides.libraries?.app.micromark ?? null, main: sides.libraries?.main.micromark ?? null, fault: dependencyFault(sides) };
}

/**
 * One reader of the comparison with `main` (`--check`): where the reference's own installation was demanded and the
 * libraries say the dependencies would be compared with themselves (`dependencyFault`), nothing is measured and the
 * fault goes into the reader's result, which the verdict holds as missing, never green; else `measure` runs once.
 * Each of the two is a safeguard of its own (review of the memory gate's fourth part, round two, G1: either alone
 * switched off passed every test before).
 */
export function readerOfComparison<T>(sides: Sides, measure: () => T): { measured: T | null; dependencies: ReturnType<typeof dependenciesOf> } {
  const dependencies = dependenciesOf(sides);
  if (dependencies.fault) return { measured: null, dependencies };
  return { measured: measure(), dependencies };
}

/** The safe side's first runs, and the runs more where one of them fails (`safeRuns`). */
export const SAFE_RUNS = 3;
export const SAFE_MORE = 6;

/**
 * The safe side's verdict (`--check`, the note at its threshold times its margin with the budget off, each run a
 * process of its own): `run` reads it once. Three runs; where one fails, six more: a failure that comes again is red
 * (the form lies within V8's spread of its edge), one alone in nine is named and fails nothing. Until 2026-12-15 one
 * failed run of three was red, and V8, which collects when its threads come to it, failed a form far from its edge:
 * `code` on the phone, Node 24, 1 of 3 at 68 359 where its tree reader read to 78 694 in every run (main, run
 * 49499804126); `entities` (phone, Node 22) and `sentences` (desktop, Node 22) alike, 3 form checks since
 * 2026-12-09 (of some 750). Under the comparison's flags (`measureFlags`) the runs would be the same every time, but
 * they move the edge itself: four forms of the phone, at their margin in every run without them, failed under them.
 */
export function safeRuns(run: () => { ok: boolean; why: string }, first = SAFE_RUNS, more = SAFE_MORE): { ok: boolean; why: string; runs: number; failed: number } {
  const runs = Array.from({ length: first }, run);
  if (runs.filter((r) => !r.ok).length === 1) runs.push(...Array.from({ length: more }, run));
  const failed = runs.filter((r) => !r.ok);
  if (failed.length === 0) return { ok: true, why: "", runs: runs.length, failed: 0 };
  const why = `${failed.length} of ${runs.length} runs ${failed[0].why}`;
  if (failed.length === runs.length) return { ok: false, why: failed[0].why, runs: runs.length, failed: failed.length };
  return { ok: failed.length <= 1, why: failed.length === 1 ? `${why}, not again: named` : `${why}, the form varies`, runs: runs.length, failed: failed.length };
}

/**
 * Where the check reads a form on its safe side (`--check`, "at it x …, budget off"), and whether its threshold still
 * holds the ratio to `main`'s limit it was calibrated with. A form whose limit was searched (`ratio` is where `main`
 * ran out) is read at its threshold times 1.05, and its ratio may move up to 5 % over the calibrated one. A form
 * measured on its safe side alone (`lowerBound`: `main` read the note at `ratio` times the threshold, its limit lies
 * somewhere over it) is read at `ratio` times its threshold in every check, on the point the calibration measured:
 * on the desktop (47 of 58 forms) this is the only check of memory at the threshold — the desktop does not compare
 * with `main` —, and a reader that needs a few per cent more there is red at it. `sentences` on the desktop, Node 22,
 * lies close to its edge there (1 of 3 runs failed on a faster runner, run 48759906138): `safeRuns` reads it again
 * rather than a smaller margin, which let a reader up to some 7 % worse pass on every desktop form (review of the
 * memory gate's fourth part, round one, H1: the coordination chose the stricter way, 2026-12-17).
 */
export function safeSide({ n, main, ratio, lowerBound }: { n: number; main: number; ratio: number; lowerBound?: boolean }): { margin: number; inRatio: boolean } {
  const now = main / Math.max(1, n);
  if (lowerBound) return { margin: ratio, inRatio: now >= 1 };
  return { margin: 1.05, inRatio: now >= 1 && now <= ratio * 1.05 };
}

/**
 * Whether the check reads a reader at half the note as well: where it needs more than `main` and `NOISE_MB` at the
 * threshold — an excess, red or yellow; at half it shows whether that grows with the note —, and by hand with
 * `--double`. Printed, no verdict. Until 2026-12-15 every reader was read at half: 12 of the 59 minutes of
 * `tablecols20` on Node 24 (run 49494771950), where no reader showed an excess.
 */
export function measuresHalf(moreAtThreshold: number, double: boolean): boolean {
  // An infinite more (only `main` reads the note) is an excess as well.
  return double || !(moreAtThreshold <= NOISE_MB);
}

function check(args: string[]): boolean {
  const { name, calibration } = useShell(args);
  // `--probe self|plant`: the check's comparison with `main` proven on itself (`probeSides`): `self` must pass, `plant`
  // must fail. Only where the comparison runs: the phone.
  const probe = args.includes("--probe") ? (args[args.indexOf("--probe") + 1] as Probe) : null;
  if (probe && !["self", "plant", "blind"].includes(probe)) throw new Error(`no probe ${probe}: self, plant or blind`);
  if (probe && heapMb > HEAP_MB) {
    console.log(`check    ${name}: the probe ${probe} compares nothing here (no comparison with main over ${HEAP_MB} MB)`);
    return true;
  }
  const compared = () => (probe ? probeSides(mainSides(), probe) : mainSides());
  const only = args.includes("--forms") ? args[args.indexOf("--forms") + 1].split(",") : null;
  // A form named that the calibration does not know measures nothing: an error, never a check that passes.
  const unknownForms = (only ?? []).filter((form) => !(form in calibration.forms));
  if (unknownForms.length) throw new Error(`no form ${unknownForms.join(", ")} in the ${name}'s calibration (noteBudgetShells.json)`);
  // `--group k/n`: the k-th of n parts of the forms (the performance workflow runs them side by side): a form that takes a
  // group's time alone has one of its own, the others go round (`checkGroups`, `noteBudgetVerdict.ts`).
  const [part, parts] = args.includes("--group") ? args[args.indexOf("--group") + 1].split("/").map(Number) : [1, 1];
  const groups = checkGroups(Object.keys(calibration.forms), parts);
  const forms = Object.entries(calibration.forms).filter(([form]) => (!only || only.includes(form)) && groups.get(form) === part);
  let all = true;
  // `--results <file>`: what each reader needs more than `main` at the threshold, written for the verdict over Node
  // versions (`noteBudgetVerdict.ts`): an excess fails this job no more, it is judged there with the other version's.
  // `--plant`: beside it, what the probe plant needs more there — where it is not seen, the form is unchecked.
  const resultsFile = args.includes("--results") ? args[args.indexOf("--results") + 1] : null;
  const plant = args.includes("--plant") && !probe;
  // `--no-compare`: no budget input differs from the state the check would compare with (`note-budget-inputs.mjs
  // --reference`): the comparison is not run, the absolute checks are (review of the memory gate, round one, F3).
  const compare = !args.includes("--no-compare");
  if (!compare && (probe || resultsFile)) throw new Error("--no-compare compares nothing: no probe, no --results");
  // Why not (`NOT_COMPARED`, the workflow's job "Note budget inputs changed"): no budget input differs, or on a branch
  // the run rule. Said once, in the head line; until 2026-12-15 each form's line said "no budget input differs",
  // also where the reason was the run rule.
  const notCompared = compare ? "" : `; not compared: ${process.env.NOT_COMPARED || "--no-compare"}`;
  const results: FormResult[] = [];
  const node = process.versions.node.split(".")[0];
  console.log(`check    ${name}: note budget ${NOTE_BUDGET * budgetFactor}, ${heapMb} MB, ${shellParses.join(" ")}; ${forms.length} forms${probe ? `; probe ${probe}` : ""}; Node ${node}${SEEDS.length === 5 ? "" : `; ${SEEDS.length} seeds`}${plant ? "; plant beside each form" : ""}${notCompared}`);
  for (const [form, { main, ratio, lowerBound }] of forms) {
    const n = readAsItIs(form);
    // The safe side, stable rather than close: the note at its threshold times 1.05, read formatted with the note's
    // budget off (the branch's readers, not `main`'s), passes in three runs, each a process of its own, and a failure
    // does not come again in six more (`safeRuns`); a form measured on its safe side alone at its calibrated ratio
    // (`safeSide`).
    const { margin, inRatio } = safeSide({ n, main, ratio, lowerBound });
    // How long each part took, in seconds, at the end of the form's line: what a group's time is spent on.
    const took: string[] = [];
    let since = performance.now();
    const lap = (part: string) => {
      took.push(`${part} ${Math.round((performance.now() - since) / 1000)}`);
      since = performance.now();
    };
    const at1 = safeRuns(() => passes(form, Math.ceil(n * margin), false));
    lap("safe");
    // No more need than `main` beyond what the comparison resolves: each reader of the app reads the note at its
    // threshold under no more heap than the same reader of `main`'s core and `NOISE_MB` — both bundled without tsx, on
    // a ladder of 2 MB around the edge, under five seeds with their jitter, by the median (`SEEDS`, `heapSides.ts`).
    // What it needs more at half the note is printed beside it where it shows an excess at the threshold, no verdict:
    // under the threshold it is noise (`measuresHalf`).
    // Where memory is short: on the phone's 128 MB.
    const more: string[] = [];
    const needs: string[] = [];
    if (heapMb <= HEAP_MB && compare) {
      const half = Math.max(1, Math.floor(n / 2));
      const file = noteFile(mainSides(), `${form}-${n}`, noteOf(form, n));
      const halfFile = noteFile(mainSides(), `${form}-${half}`, noteOf(form, half));
      // `--double` (by hand): the note at twice its threshold as well, a third point of what grows with the note
      // (coordination, 2026-12-07: two points do not show that it does not grow). Printed, each seed with it, no verdict.
      const doubleFile = args.includes("--double") ? noteFile(mainSides(), `${form}-${2 * n}`, noteOf(form, 2 * n)) : null;
      for (const parse of shellParses) {
        // Where the reference's own installation was demanded and a side's libraries say the dependencies would be
        // compared with themselves, nothing is measured: the reader is missing in the verdict, never green.
        // Each side under every seed, by the median (`SEEDS`, `measureFlags` and `jitterKb` in `heapSides.ts`).
        const { measured, dependencies } = readerOfComparison(mainSides(), () => compareSides(compared(), file, name, parse, heapMb, FINE_STEP_MB, NOISE_MB, undefined, plant));
        if (!measured) {
          results.push({ node, shell: name, form, parse, more: null, plantMore: null, probe, dependencies });
          more.push(`${parse} not compared (${dependencies.fault})`);
          continue;
        }
        const sides = measured;
        lap(`${parse} it`);
        // At half the note only where it tells something (`measuresHalf`).
        const atHalf = measuresHalf(sides.more, doubleFile !== null) ? compareSides(compared(), halfFile, name, parse, heapMb, FINE_STEP_MB, NOISE_MB) : null;
        if (atHalf) lap(`${parse} half`);
        const atDouble = doubleFile ? compareSides(compared(), doubleFile, name, parse, heapMb, FINE_STEP_MB, NOISE_MB) : null;
        if (atDouble) lap(`${parse} double`);
        const seeds = (c: typeof sides) => `app ${c.app.join(",")}, main ${c.main.join(",")}`;
        needs.push(`${parse} ${sides.appMedian}/${sides.mainMedian} (more ${sides.more}), at half ${atHalf ? `${atHalf.appMedian}/${atHalf.mainMedian} (more ${atHalf.more})` : `not measured (no excess at it)`}` + (atDouble && atHalf ? `, at double ${atDouble.appMedian}/${atDouble.mainMedian} (more ${atDouble.more}) [half ${seeds(atHalf)}; it ${seeds(sides)}; double ${seeds(atDouble)}]` : ""));
        if (sides.plant) needs.push(`${parse} plant ${sides.plant.appMedian}/${sides.plant.mainMedian} (more ${sides.plant.more}${sides.plant.noMore ? ", NOT SEEN: unchecked" : ""}) [plant ${sides.plant.app.join(",")}]`);
        results.push({ node, shell: name, form, parse, more: sides.more, plantMore: sides.plant ? sides.plant.more : null, plantApp: sides.plant?.appMedian, plantMain: sides.plant?.mainMedian, probe, app: sides.appMedian, main: sides.mainMedian, dependencies });
        if (!sides.noMore) more.push(`${parse} needs ${sides.appMedian} MB, main ${sides.mainMedian} and ${NOISE_MB} (app ${sides.app.join(",")}, main ${sides.main.join(",")}; at half more ${atHalf?.more})`);
      }
    }
    // Three and ten times as large, at most the 10 MB the note's budget is measured for.
    const within = (factor: number) => Math.max(n, Math.min(n * factor, Math.floor((n * FAR_CHARS) / Math.max(1, noteOf(form, n).length))));
    // Over the budget the check holds memory: a reader that takes longer than five minutes there is named, as main's
    // parser is as slow on such a note (the desktop's reading view of tens of thousands of footnotes), and fails nothing.
    const over = passes(form, within(3), true);
    lap("3x");
    const far = passes(form, within(10), true);
    lap("10x");
    const held = (run: { ok: boolean; late?: boolean }) => run.ok || run.late === true;
    const now = main / Math.max(1, n);
    // The scan's time far over the budget, with the note's budget against without it.
    const scan = scanTime(noteOf(form, within(10)));
    const scanOk = scan.ok;
    lap("scan");
    // With `--results` an excess over `main` is judged over both Node versions (`noteBudgetVerdict.ts`), not here.
    const ok = at1.ok && (resultsFile !== null || more.length === 0) && held(over) && held(far) && inRatio && scanOk;
    all &&= ok;
    console.log(
      `         ${form.padEnd(11)} formatted up to ${String(n).padStart(7)}   main ${String(main).padStart(7)}   ratio ${now.toFixed(2)} (calibrated ${ratio.toFixed(2)})${inRatio ? "" : " FAIL"}` +
        `   at it x ${margin}, budget off ${at1.ok ? (at1.failed ? `pass (${at1.why})` : "pass 3/3") : `FAIL (${at1.why})`}   at it ${more.length ? `FAIL (${more.join(", ")})` : !compare ? "(not compared)" : heapMb <= HEAP_MB ? `no more than main and ${NOISE_MB} MB (MB app/main: ${needs.join("; ")})` : "(need not measured)"}` +
        `   at 3 x ${over.ok ? "pass" : `${over.late ? "TIME" : "FAIL"} (${over.why})`}   at 10 x ${far.ok ? "pass" : `${far.late ? "TIME" : "FAIL"} (${far.why})`}` +
        `   scan ${Math.round(scan.a)} / ${Math.round(scan.b)} ms${scan.runs > 3 ? ` (fastest of ${scan.runs})` : ""}${scanOk ? "" : " FAIL"}   took s: ${took.join(", ")}`,
    );
    // After each form, whatever its absolute checks said: a group stopped at its time keeps what it measured, and only
    // the forms it did not reach are missing in the verdict (`noteBudgetVerdict.ts`). Infinite and NaN as strings:
    // JSON.stringify would write null (`resultsJson`).
    if (resultsFile) {
      mkdirSync(path.dirname(resultsFile), { recursive: true });
      writeFileSync(resultsFile, resultsJson(results));
    }
  }
  if (resultsFile && !forms.length) {
    mkdirSync(path.dirname(resultsFile), { recursive: true });
    writeFileSync(resultsFile, resultsJson(results));
  }
  console.log(`check    ${all ? "every form passes" : "FAILED"}${resultsFile ? " (the comparison with main is judged over Node versions)" : ""}`);
  return all;
}

/** The most units of a form the three parses read without the budget under the capped heap, searched from `from` up. */
/** One reader on one note in a process of its own under the capped heap, the others beside it (`passesTogether`). */
function readerRun(name: string, n: number, parse: string, bounded: boolean): Promise<boolean> {
  return readerOutcome(name, n, parse, bounded).then((outcome) => outcome === "ok");
}

/** How one reader on one note ends: it read the note, ran out of memory, took longer than `childMs`, or ended otherwise. */
function readerOutcome(name: string, n: number, parse: string, bounded: boolean): Promise<"ok" | "memory" | "time" | "exit"> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${heapMb}`, "--import", "tsx", HERE, "--child", name, String(n), "1", parse, bounded ? "bounded" : "unbounded"], { cwd: CORE, env: { ...process.env, PLAINVA_NOTE_BUDGET_FACTOR: String(budgetFactor) } });
    let out = "";
    let err = "";
    let late = false;
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (err = (err + chunk).slice(-2000)));
    // A reader slower than this counts as one that does not read the note (`--child-ms`): under 512 MB a paragraph of
    // 100 000 lines takes micromark minutes (its text initializer merges in the square of the lines).
    const timer = setTimeout(() => {
      late = true;
      child.kill("SIGKILL");
    }, childMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0 && /^ok \d+/m.test(out)) resolve("ok");
      else if (late) resolve("time");
      else resolve(/heap out of memory|Allocation failed/i.test(err) ? "memory" : "exit");
    });
  });
}

/** How long a reader of the calibration may take before it counts as one that does not read the note (`--child-ms`). */
let childMs = 300_000;

/** Whether every reader of the shell reads the note under the heap: the readers side by side, each its own process. */
async function passesTogether(name: string, n: number, bounded: boolean): Promise<boolean> {
  return (await Promise.all(shellParses.map((parse) => readerRun(name, n, parse, bounded)))).every(Boolean);
}

/**
 * The most units of a form the shell's readers read without the note's budget
 * under the capped heap: from `hint` (the limit of an earlier calibration,
 * scaled to this heap) a bracket of a quarter at a time up or down, then
 * halved to within 2 %; without a hint from `from` up, doubling.
 */
async function readUnbounded(form: string, from: number, hint?: number): Promise<number> {
  const far = (n: number) => noteOf(form, n).length > FAR_CHARS;
  let lo: number;
  let hi: number;
  if (hint) {
    const start = Math.max(1, Math.round(hint));
    if (await passesTogether(form, start, false)) {
      lo = start;
      hi = Math.ceil(start * 1.25);
      while (await passesTogether(form, hi, false)) {
        lo = hi;
        if (far(hi)) return hi;
        hi = Math.ceil(hi * 1.25);
      }
    } else {
      hi = start;
      lo = Math.max(1, Math.floor(start / 1.25));
      while (!(await passesTogether(form, lo, false))) {
        hi = lo;
        if (lo === 1) return 0;
        lo = Math.max(1, Math.floor(lo / 1.25));
      }
    }
  } else {
    lo = Math.max(1, Math.floor(from / 2));
    // Where `main` does not read even half the threshold (definitions weighed as prose, 2026-11-26), downwards.
    while (!(await passesTogether(form, lo, false))) {
      if (lo === 1) return 0;
      lo = Math.max(1, Math.floor(lo / 2));
    }
    hi = lo * 2;
    while (await passesTogether(form, hi, false)) {
      lo = hi;
      hi *= 2;
      if (far(hi)) return hi;
    }
  }
  // To within 2 %.
  while (hi - lo > Math.max(1, Math.floor(lo / 50))) {
    const mid = (lo + hi) >> 1;
    if (await passesTogether(form, mid, false)) lo = mid;
    else hi = mid;
  }
  return lo;
}

/**
 * `--features <forms> <units>`: what a unit of each form weighs by each of the
 * note's weights — the note weighed with that weight 1 and every other 0 —,
 * and by its characters alone (every weight 0), as JSON lines: the parts a
 * fit of the weights against `--calibrate`'s limits reads.
 */
function features(args: string[]): void {
  const at = args.indexOf("--features");
  const forms = args[at + 1].split(",");
  const units = args[at + 2].split(",").map(Number);
  const zero = Object.fromEntries(Object.keys(noteWeights()).map((key) => [key, 0])) as Partial<NoteWeights>;
  forms.forEach((form, f) => {
    const n = units[f] ?? units[0];
    const text = noteOf(form, n);
    const total = (weights: Partial<NoteWeights>) => withNoteWeights(weights, () => {
      let found = 0;
      overBudgetInlineRanges(text, { note: (value) => (found = value) });
      return found;
    });
    const base = total(zero);
    const parts: Record<string, number> = { chars: base / n };
    for (const key of Object.keys(zero)) parts[key] = (total({ ...zero, [key]: 1 }) - base) / n;
    console.log(JSON.stringify({ form, n, parts }));
  });
}

async function calibrate(args: string[]): Promise<void> {
  const { name } = useShell(args);
  // Where to begin each form's search: the phone's limits of the last calibration, times `--hint-factor`.
  const hints = shellsCalibrated().phone.forms;
  const hintFactor = args.includes("--hint-factor") ? Number(args[args.indexOf("--hint-factor") + 1]) : 1;
  if (args.includes("--child-ms")) childMs = Number(args[args.indexOf("--child-ms") + 1]);
  // `--safe-at <x>`: no search, only whether the readers read the note at x times its threshold with the note's budget
  // off — the safe side of a form whose exact limit does not bind the shell's budget.
  const safeAt = args.includes("--safe-at") ? Number(args[args.indexOf("--safe-at") + 1]) : 0;
  const named = args[args.indexOf("--calibrate") + 1];
  const forms = named && !named.startsWith("--") ? named.split(",") : Object.keys(NOTE_FORMS);
  const out = args.includes("--out") ? args[args.indexOf("--out") + 1] : null;
  console.log(`calibrate ${name}: note budget ${NOTE_BUDGET * budgetFactor}, ${heapMb} MB, ${shellParses.join(" ")}; ${forms.length} forms (units: lines, items, blocks or tables of the form)`);
  for (const form of forms) {
    const budget = readAsItIs(form);
    if (safeAt) {
      const at = Math.ceil(budget * safeAt);
      const outcomes = await Promise.all(shellParses.map((parse) => readerOutcome(form, at, parse, false)));
      const ok = outcomes.every((outcome) => outcome === "ok");
      console.log(`         ${form.padEnd(10)} read as it is up to ${String(budget).padStart(7)}   without the note budget at ${safeAt} times that, ${at}: ${ok ? "pass" : `FAIL (${shellParses.map((parse, i) => `${parse} ${outcomes[i]}`).join(", ")})`}`);
      if (out) appendFileSync(out, `${JSON.stringify({ shell: name, form, main: at, branch: budget, ratio: safeAt, lowerBound: true, outcomes: Object.fromEntries(shellParses.map((parse, i) => [parse, outcomes[i]])) })}\n`);
      continue;
    }
    const main = await readUnbounded(form, budget, hints[form] ? hints[form].main * hintFactor : undefined);
    const ratio = budget > 0 ? main / budget : Infinity;
    console.log(`         ${form.padEnd(10)} read as it is up to ${String(budget).padStart(7)}   without the note budget up to ${String(main).padStart(7)}   ratio ${ratio.toFixed(2)}`);
    if (out) appendFileSync(out, `${JSON.stringify({ shell: name, form, main, branch: budget, ratio: Math.round(ratio * 100) / 100 })}\n`);
  }
}

/** One run of the scan over `text`, in ms: each run a first scan — what a scan keeps for the next would make the second a reading back (`forgetScans`). */
const scanRun = (text: string) => () =>
  timed(() => {
    forgetScans();
    overBudgetInlineRanges(text);
  });

/**
 * Whether the scan's time grows with the note and not faster: `small` and `large`, each the fastest of its runs of
 * `measure`, measured again where the first do not pass (`judgedTimes`, `scanTiming.ts`), judged at the ratio of their
 * lengths (`growsLinearlyBy`). `null` where it does, else what it took. `measure` is the scan's run, a seam for tests.
 */
export function scanGrowsLinearly(small: string, large: string, measure: (text: string) => () => number = scanRun, heard?: (times: { a: number; b: number; ratio: number; bound: number; runs: number }) => void): string | null {
  const ratio = large.length / small.length;
  const judged = judgedTimes(measure(small), measure(large), growsLinearlyBy(ratio));
  heard?.({ a: judged.a, b: judged.b, ratio, bound: 2 * ratio * judged.a + 200, runs: judged.runs });
  return judged.ok ? null : `the scan took ${Math.round(judged.a)} ms and ${Math.round(judged.b)} ms at eight times the size (${ratio.toFixed(2)} times the characters; the fastest of ${judged.runs} runs each)`;
}

/**
 * Whether the scan of generated note `name` grows with the note and not faster: the note and the same note eight times
 * as long (`generatedNote`: its blocks, each eight times as large), judged at the ratio of their lengths
 * (`scanGrowsLinearly`): the same blocks eight times as large are a little more than eight times as long where a
 * form's numbers gain a digit.
 */
export function scanIsLinear(name: string, measure?: (text: string) => () => number): string | null {
  return scanGrowsLinearly(noteOf(name, 0), noteOf(name, 0, 8), measure);
}

/**
 * The fixed forms whose scan the search times besides its drawn notes (`--linear`), each at its units and at eight
 * times them (`scanGrowsLinearly`): a cost of the scan that grows with the square of a form is found only where it
 * carries the time at eight times the size, and a drawn note holds a form in what amount the draw gives it. The
 * footnote labels the block stage's parsers kept over every window until 2026-12-17 (`blockStageParsers.ts`) grew
 * with the distinct labels a scan reads: `footnotes` has one label a unit. At that state (c5da1ebdd), at 10 000 units
 * on the phone's budget, the scan took 595 ms and 20 767 ms at 8.39 times the length, twice its bound of 10 186 ms, in
 * 173 s of runs; fixed, 411 ms and 3 162 ms in 7 s (measured 2026-12-29; at 5 000 units the old state was found by
 * a third over its bound, at 2 000 not at all). Run on the phone, whose budget reads the form at a quarter of the
 * desktop's size: the stage and its parsers are the same in both shells.
 */
export const LINEAR_FORMS: Readonly<Record<string, number>> = { footnotes: 10_000 };

/** `--linear`: the fixed forms of `LINEAR_FORMS` judged as the hunt judges its notes; a form that does not pass fails the run. */
export function linearForms(args: string[], env: NodeJS.ProcessEnv = process.env, forms: Readonly<Record<string, number>> = LINEAR_FORMS, measure?: (text: string) => () => number): boolean {
  const { name: shell } = useShell(args);
  let ok = true;
  for (const [form, n] of Object.entries(forms)) {
    const small = noteOf(form, n);
    // The times also where they pass: how far under its bound the form is on the runner, which scatters more.
    let times = "";
    const why = scanGrowsLinearly(small, noteOf(form, 8 * n), measure, (t) => (times = `${Math.round(t.a)} ms and ${Math.round(t.b)} ms at ${t.ratio.toFixed(2)} times the length, bound ${Math.round(t.bound)} ms, the fastest of ${t.runs} runs each`));
    console.log(`linear   ${shell}: ${form} at ${n} units (${small.length} chars): ${why ?? `the scan grows with the note (${times})`}`);
    if (why) {
      ok = false;
      // The run's summary from `env`, as the searches' verdict (`reportNoteSearch`): a unit test writes none.
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `- linear ${shell}: \`${form}\` at ${n} units (${small.length} chars): ${why}\n`);
      if (env.GITHUB_ACTIONS) console.log(`::error title=Note budget search (${shell})::${form} at ${n} units: ${why}`);
    }
  }
  return ok;
}

export function hunt(args: string[], env: NodeJS.ProcessEnv = process.env): NoteSearchOutcome {
  const at = (flag: string, fallback: number) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : fallback);
  const count = at("--hunt", 40);
  const minutes = at("--minutes", 20);
  const seed = at("--seed", Date.now() % 1_000_000);
  // The shell's heap, readers and budget (`--shell`, the phone unless named); the notes are drawn to its budget.
  const { name: shell } = useShell(args);
  const started = performance.now();
  const failed: string[] = [];
  let tried = 0;
  console.log(`hunt     ${shell}: ${count} generated notes, seed ${seed}, at most ${minutes} min; note budget ${NOTE_BUDGET * budgetFactor}, ${heapMb} MB, ${shellParses.join(" ")}`);
  for (let k = 0; k < count && performance.now() - started < minutes * 60_000; k++) {
    const name = `mix:${seed}:${k}`;
    // The reading view exists on the desktop only; under 128 MB it is held up to 5 MB of note (`READER_HELD_CHARS`), under a larger heap in proportion.
    const parses = noteOf(name, 0).length > (READER_HELD_CHARS * heapMb) / HEAP_MB ? shellParses.filter((parse) => parse !== "reader") : shellParses;
    const run = passes(name, 0, true, 1, parses);
    tried++;
    // The time of a parse grows with what a shell's budget reads formatted: at four times the phone's, the desktop reads
    // notes of 10 MB formatted that took the phone's readers no more than the phone's budget — on main as long.
    const most = (HUNT_PARSE_MS + (HUNT_PARSE_MS_PER_MB * noteOf(name, 0).length) / 1e6) * budgetFactor;
    let why = !run.ok ? run.why : run.slowest > most ? `a parse took ${run.slowest} ms, more than ${Math.round(most)}` : scanIsLinear(name);
    // Slow, not short of memory: the rule is a time at most three times `main`'s for the same note (Performance_Notes.md,
    // "Time"), where `main` reads it at all — under no cap of the shell's heap (4 GB), and both given a quarter of an hour.
    if (why && (run.late || (run.ok && run.slowest > most))) {
      const long = { ms: HUNT_SLOW_MS };
      const own = run.late ? passes(name, 0, true, 1, parses, long) : run;
      const main = passes(name, 0, false, 1, parses, { ...long, heap: HUNT_MAIN_HEAP_MB });
      // `main` past the half hour, the note read: `main` is the slower.
      if (own.ok && (main.ok ? own.slowest <= 3 * main.slowest : main.late === true)) {
        console.log(`slow     ${name} (${noteOf(name, 0).length} chars): ${own.slowest} ms, main ${main.ok ? `${main.slowest} ms` : `over ${HUNT_SLOW_MS / 60_000} min`} under ${HUNT_MAIN_HEAP_MB} MB — within three times`);
        why = "";
      } else why = `${why}; ${own.ok ? `${own.slowest} ms` : own.why} against main ${main.ok ? `${main.slowest} ms` : main.why} under ${HUNT_MAIN_HEAP_MB} MB`;
    }
    if (why) {
      failed.push(name);
      console.log(`FAIL     ${name} (${noteOf(name, 0).length} chars): ${why}`);
      summary(`hunt ${shell}, seed ${seed}: \`${name}\` (${noteOf(name, 0).length} chars): ${why}`);
    }
  }
  const verdict = noteSearchVerdict({ search: "hunt", shell, asked: count, reached: tried, failed, seconds: Math.round((performance.now() - started) / 1000), minutes });
  console.log(verdict.line);
  reportNoteSearch(verdict, env);
  return verdict.outcome;
}

/**
 * The edge search: what the note's budget reads formatted parses under the shell's heap. For each edge note
 * (`edge:<seed>:<k>`, building blocks of every kind drawn at random), the most units the budget reads as they are —
 * just under the budget, no block read as text — read by every reader of the shell and a rename, each in a process of
 * its own under the shell's heap. A note that runs out of memory there is one the budget weighs lighter than its
 * parse is; the weight of what the budget reads formatted must be an upper bound of what its parse holds.
 */
export function edge(args: string[], env: NodeJS.ProcessEnv = process.env): NoteSearchOutcome {
  const at = (flag: string, fallback: number) => (args.includes(flag) ? Number(args[args.indexOf(flag) + 1]) : fallback);
  const count = at("--edge", 40);
  const minutes = at("--minutes", 20);
  const seed = at("--seed", Date.now() % 1_000_000);
  const { name: shell } = useShell(args);
  const parses = [...shellParses, "rename"];
  const started = performance.now();
  const failed: string[] = [];
  let tried = 0;
  console.log(`edge     ${shell}: ${count} edge notes, seed ${seed}, at most ${minutes} min; note budget ${NOTE_BUDGET * budgetFactor}, ${heapMb} MB, ${parses.join(" ")}`);
  let reached = 0;
  for (let k = 0; k < count && performance.now() - started < minutes * 60_000; k++) {
    reached++;
    const name = `edge:${seed}:${k}`;
    const n = readAsItIs(name);
    const chars = noteOf(name, n).length;
    // A unit the budget never reads as text below the 10 MB it is measured for is no edge.
    if (n === 0 || chars > FAR_CHARS) continue;
    const readers = chars > (READER_HELD_CHARS * heapMb) / HEAP_MB ? parses.filter((parse) => parse !== "reader") : parses;
    const run = passes(name, n, true, 1, readers);
    tried++;
    if (!run.ok) {
      failed.push(`${name}:${n}`);
      console.log(`FAIL     ${name} at ${n} units (${chars} chars): ${run.why}`);
      summary(`edge ${shell}, seed ${seed}: \`${name}\` at ${n} units (${chars} chars): ${run.why}`);
    }
  }
  const verdict = noteSearchVerdict({ search: "edge", shell, asked: count, reached, tried, failed, seconds: Math.round((performance.now() - started) / 1000), minutes });
  console.log(verdict.line);
  reportNoteSearch(verdict, env);
  return verdict.outcome;
}

/** What a note search found: every note asked for read and passed, a note that failed, or no verdict. */
export type NoteSearchOutcome = "pass" | "fail" | "no-verdict";

/**
 * The verdict of a note search (`--hunt`, `--edge`). A note that failed is a finding, however many were read. Without
 * one, the search passes only if it came to every note it was asked for: a note the minutes ran out before was never
 * read, and a note not read is never a pass — a missing number is never green (as for the table search,
 * `huntVerdict` in table-budget.ts; review of tabellen-suche-nachzug, 2026-12-24: the edge search said "every note
 * passes" after 15 of 40 notes). The edge search skips a note that is no edge (the budget never reads a block of it
 * as text below 10 MB): it came to that note, and there was nothing to read. The line names how many were read of how
 * many, and says that the time did not suffice — no finding at a note, and the run is not green either.
 */
export function noteSearchVerdict(run: { search: "hunt" | "edge"; shell: string; asked: number; reached: number; tried?: number; failed: string[]; seconds: number; minutes: number }): { outcome: NoteSearchOutcome; line: string; title: string } {
  const what = run.search === "edge" ? "edge notes" : "notes";
  const skipped = run.tried !== undefined && run.tried < run.reached ? `, ${run.reached - run.tried} no edge` : "";
  const read = `${run.search.padEnd(8)} ${run.reached} of ${run.asked} ${what} read in ${run.seconds} s${skipped}`;
  const name = `Note budget ${run.search === "edge" ? "edge search" : "search"} (${run.shell})`;
  if (run.failed.length > 0) {
    return { outcome: "fail", title: `${name}: a note failed`, line: `${read}: ${run.failed.length} FAILED (${run.failed.join(", ")})` };
  }
  if (run.reached < run.asked) {
    return {
      outcome: "no-verdict",
      title: `${name}: no verdict, the time ran out`,
      line: `${read}: NO VERDICT — ${run.minutes} min did not suffice to read every note (${run.asked - run.reached} never read); no note failed, and this is no finding at a note, but the run is not green`,
    };
  }
  return { outcome: "pass", title: `${name}: every note passes`, line: `${read}: every note passes` };
}

/**
 * The verdict where the overview of a run shows it: a line in the job's summary (`GITHUB_STEP_SUMMARY`) and, for a run
 * that is not green, an annotation whose title says which of the two it is (both end the job red).
 */
export function reportNoteSearch(verdict: { outcome: NoteSearchOutcome; line: string; title: string }, env: NodeJS.ProcessEnv = process.env): void {
  const said = verdict.line.replace(/^\S+\s+/, "");
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `**${verdict.title}**\n\n${said}\n\n`);
  const data = (text: string) => text.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const property = (text: string) => data(text).replace(/:/g, "%3A").replace(/,/g, "%2C");
  if (env.GITHUB_ACTIONS && verdict.outcome !== "pass") console.log(`::error title=${property(verdict.title)}::${data(said)}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  if (flag("--parses")) shellParses = flag("--parses")!.split(",");
  if (flag("--heap") && !args.includes("--check") && !args.includes("--calibrate")) heapMb = Number(flag("--heap"));
  if (args[0] === "--child") await child(args[1], Number(args[2]), Number(args[3]), args[4], args[5] === "bounded");
  else if (args.includes("--calibrate")) await calibrate(args);
  else if (args.includes("--features")) features(args);
  else if (args.includes("--linear")) {
    if (!linearForms(args)) process.exitCode = 1;
  } else if (args.includes("--edge") || args.includes("--hunt")) {
    // A note that failed fails the run (1); a search the minutes cut short has no verdict (2), never a pass.
    const outcome = args.includes("--edge") ? edge(args) : hunt(args);
    if (outcome !== "pass") process.exitCode = outcome === "fail" ? 1 : 2;
  } else if (!check(args)) process.exitCode = 1;
}
